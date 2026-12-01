"""The existing Cijian site, with reader state owned by this desktop workspace."""
import json
import os
import re
import threading
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

from app.errors import ConsoleError
from .api import limited
from .storage import digest, safe, write_bytes

PREFIX = '/api/studio/writing-knowledge'
PAGE = PREFIX + '/page'
MAX_PROGRESS = 2_000_000
MAX_PAGE = 20_000_000
EMPTY = {'schemaVersion': 1, 'saved': [], 'read': [], 'notes': {}}
ID = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}\Z')
DATA = re.compile(r'<script type="application/json" id="kb-data">(.*?)</script>', re.S)


def validate_progress(value):
    if not isinstance(value, dict) or type(value.get('schemaVersion')) is not int or value['schemaVersion'] != 1:
        raise ConsoleError('词间阅读记录格式不正确', 422)
    result = {'schemaVersion': 1}
    for key in ('saved', 'read'):
        rows = value.get(key)
        if not isinstance(rows, list) or len(rows) > 20_000 or any(not isinstance(x, str) or not ID.fullmatch(x) for x in rows):
            raise ConsoleError('词间阅读记录条目不正确', 422)
        result[key] = list(dict.fromkeys(rows))
    notes = value.get('notes')
    if not isinstance(notes, dict) or len(notes) > 20_000 or any(
        not ID.fullmatch(key) or not isinstance(text, str) or len(text) > 30_000 for key, text in notes.items()
    ):
        raise ConsoleError('词间练习笔记格式或长度不正确', 422)
    result['notes'] = notes
    return result


def script_json(value):
    return json.dumps(value, ensure_ascii=True).replace('<', '\\u003c').replace('>', '\\u003e').replace('&', '\\u0026')


# An opaque-origin frame cannot access the app, its APIs or browser credentials.
# The parent accepts only reader-state messages from its own iframe WindowProxy.
BRIDGE = r"""<script>
(() => {
  const initial = __INITIAL__;
  const key = 'cijian.reader.v1';
  const origin = new URL(document.URL).origin;
  let current = JSON.stringify(initial.progress);
  const send = (type, extra = {}) => parent.postMessage({channel:'cijian-reader-v1', type, ...extra}, origin);
  window.cijianReaderStorage = {
    getItem(name) { return name === key ? current : null; },
    setItem(name, value) {
      if (name !== key || value === current) return;
      const progress = JSON.parse(value);
      current = value;
      send('change', {progress});
    }
  };
  send('init', {etag:initial.etag});
  let failed = false;
  window.addEventListener('DOMContentLoaded', () => { if (!failed) send('ready'); });
  window.addEventListener('error', () => { failed = true; send('error'); });
})();
</script>"""


class WritingKnowledge:
    def __init__(self, workspace: Path, personal: Path, root: Path | None = None):
        self.root = Path(root or os.environ.get('NOVEL_KNOWLEDGE_ROOT') or workspace.parent / 'novel-knowledge').absolute()
        self.personal = personal
        self.lock = threading.RLock()

    def source(self):
        page = safe(self.root, 'index.html')
        if self.root.is_symlink() or self.root.is_junction():
            raise ConsoleError('词间知识库目录不能是链接', 403)
        if not page.is_file():
            raise ConsoleError('未找到词间知识库，请恢复原知识库目录后重试。', 404)
        with page.open('rb') as stream:
            raw = stream.read(MAX_PAGE + 1)
        if len(raw) > MAX_PAGE:
            raise ConsoleError('词间知识库页面超过大小限制', 413)
        try:
            html = raw.decode('utf-8-sig')
            match = DATA.search(html)
            data = json.loads(match.group(1)) if match else None
            library = data['library']
            if not all(isinstance(library[k], list) for k in ('articles', 'sources', 'issues')):
                raise ValueError('Invalid library')
            if 'window.cijianReaderStorage' not in html or '<head>' not in html:
                raise ValueError('Reader bridge unavailable')
        except (ValueError, KeyError, TypeError) as error:
            raise ConsoleError('词间页面尚未构建或版本不兼容，请重新构建知识库后重试。', 422) from error
        return html, library, digest(raw)

    def status(self):
        try:
            _, library, revision = self.source()
            return {'available': True, 'articles': len(library['articles']), 'sources': len(library['sources']),
                    'days': len(library['issues']), 'latest_date': max((day['date'] for day in library['issues']), default=''),
                    'revision': revision, 'page_url': PAGE}
        except (ConsoleError, OSError) as error:
            return {'available': False, 'reason': str(error), 'source_path': str(self.root / 'index.html')}

    def progress(self):
        path = safe(self.personal, 'writing-knowledge/reader.json')
        if not path.exists():
            return {'progress': dict(EMPTY), 'etag': 'missing'}
        with path.open('rb') as stream:
            raw = stream.read(MAX_PROGRESS + 1)
        try:
            if len(raw) > MAX_PROGRESS:
                raise ValueError('Too large')
            value = validate_progress(json.loads(raw.decode('utf-8-sig')))
        except (ValueError, UnicodeError, ConsoleError) as error:
            raise ConsoleError('客户端阅读记录无法读取，原文件已保留，请从导出备份恢复。', 422) from error
        return {'progress': value, 'etag': digest(raw)}

    def save(self, value):
        if not isinstance(value, dict):
            raise ConsoleError('词间阅读记录格式不正确', 422)
        progress = validate_progress(value.get('progress'))
        raw = json.dumps(progress, ensure_ascii=False, indent=2).encode('utf-8')
        if len(raw) > MAX_PROGRESS:
            raise ConsoleError('词间阅读记录超过大小限制，请导出备份。', 413)
        with self.lock:
            previous = self.progress()
            if value.get('etag') != previous['etag']:
                raise ConsoleError('阅读记录已在其他窗口更新。请先导出当前记录，再重新打开并导入合并。', 409)
            path = safe(self.personal, 'writing-knowledge/reader.json')
            write_bytes(path, raw)
        return {'etag': digest(raw)}

    def page(self):
        html, _, _ = self.source()
        bridge = BRIDGE.replace('__INITIAL__', script_json(self.progress()))
        return HTMLResponse(html.replace('<head>', '<head>' + bridge, 1), headers={
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox",
        })


def writing_knowledge_routes(service):
    router = APIRouter(prefix=PREFIX)

    @router.get('')
    def status():
        return service.status()

    @router.get('/page')
    def page():
        return service.page()

    @router.get('/progress')
    def progress():
        return service.progress()

    @router.put('/progress')
    async def save(request: Request):
        try:
            value = json.loads(await limited(request, MAX_PROGRESS))
        except (ValueError, UnicodeError) as error:
            raise ConsoleError('词间阅读记录格式不正确', 422) from error
        return service.save(value)

    return router
