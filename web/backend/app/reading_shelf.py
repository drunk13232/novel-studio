"""Local reader positions, author notes and recoverable bookmarks on the existing shelf."""
import json
import threading
import uuid
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from app.errors import ConsoleError
from app.library.storage import digest, now, write


class ShelfRequest(BaseModel):
    """The original whole-shelf API remains usable by older desktop clients."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['note', 'bookmark', 'progress']
    path: str = ''
    character: str = ''
    text: str = Field(default='', max_length=4000)
    revision: str = ''
    exact: str = Field(default='', max_length=200)
    start: int = Field(default=0, ge=0)
    ratio: float = Field(default=0, ge=0, le=1)
    etag: str = ''


class Position(BaseModel):
    model_config = ConfigDict(extra='forbid')
    path: str = Field(min_length=1)
    chapter_id: str | None = None
    revision: str = Field(min_length=1)
    ratio: float = Field(ge=0, le=1)


class ProgressUpdate(Position):
    stamp: str


class BookmarkCreate(Position):
    ratio: float = Field(default=0, ge=0, le=1)
    text: str = Field(default='', max_length=4000)
    exact: str = Field(default='', max_length=200)
    start: int = Field(ge=0, strict=True)
    reading: bool = False


class BookmarkUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Literal['label', 'trash', 'restore']
    stamp: str
    label: str = Field(default='', max_length=80)


class NoteCreate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    text: str = Field(min_length=1, max_length=4000)
    path: str = ''
    chapter_id: str | None = None
    character: str = ''


class NoteUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Literal['pin', 'unpin', 'trash', 'restore']
    stamp: str


class NoteEdit(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Literal['edit']
    stamp: str
    text: str = Field(min_length=1, max_length=4000)


def _stamp(value):
    """Unrelated actions such as scrolling must not invalidate an edit to a single item."""
    return digest(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode())


def _marked(item):
    return {**item, 'stamp': _stamp(item)}


def _progress(entry):
    return {'entry': entry, 'stamp': _stamp(entry)}


def _conflict():
    raise ConsoleError('记录已变化，请刷新后再试', 409, code='READING_CONFLICT')


def _context(text: str, start: int, quote: str):
    # CodeMirror and the browser count UTF-16 units. Never silently round a split emoji.
    units = text.replace('\r\n', '\n').encode('utf-16-le')
    left = start * 2
    right = left + len(quote.encode('utf-16-le'))
    if right > len(units):
        raise ConsoleError('书签位置超出正文范围', 422, code='BOOKMARK_POSITION')
    try:
        actual = units[left:right].decode('utf-16-le')
        # Anchor boundaries must decode strictly. Only the outside ends of the two
        # small context windows can cut a code point and are safe to discard.
        if left and left < len(units) and 0xDC <= units[left + 1] <= 0xDF:
            raise ConsoleError('书签位置不完整', 422, code='BOOKMARK_POSITION')
        prefix = units[max(0, left - 128):left].decode('utf-16-le', errors='ignore')[-32:]
        suffix = units[right:right + 128].decode('utf-16-le', errors='ignore')[:32]
    except UnicodeDecodeError as exc:
        raise ConsoleError('书签位置不完整', 422, code='BOOKMARK_POSITION') from exc
    if actual != quote:
        raise ConsoleError('书签选区已变化', 409, code='BOOKMARK_POSITION')
    return {'start': start, 'end': right // 2, 'prefix': prefix, 'suffix': suffix, 'exact': quote}


class ReadingShelf:
    def __init__(self, tools):
        self.tools = tools
        self.lock = threading.RLock()

    def path(self, p):
        return self.tools.local(p, 'reading.json')

    def get(self, p):
        self.tools.registry.get(p)
        with self.lock:
            path = self.path(p)
            try:
                data = path.read_bytes()
            except FileNotFoundError:
                return {'notes': [], 'bookmarks': [], 'progress': {}, 'etag': digest(b'')}
            try:
                # The version and the parsed data must describe exactly the same bytes.
                row = json.loads(data.decode('utf-8-sig'))
                if not isinstance(row, dict):
                    raise ValueError
                for key in ('notes', 'bookmarks'):
                    items = row.setdefault(key, [])
                    if not isinstance(items, list) or not all(isinstance(v, dict) for v in items):
                        raise ValueError
                    for item in items:
                        if any(not isinstance(item.get(k, ''), str) for k in ('id', 'text', 'label', 'path', 'exact', 'prefix', 'suffix')):
                            raise ValueError
                progress = row.setdefault('progress', {})
                if row.get('last_read') is not None and not isinstance(row['last_read'], dict):
                    raise ValueError
                if not isinstance(progress, dict) or not all(isinstance(v, dict) for v in progress.values()):
                    raise ValueError
            except (ValueError, UnicodeError) as exc:
                raise ConsoleError('阅读记录损坏，请从历史恢复', 422, code='READING_INVALID') from exc
            return {**row, 'etag': digest(data)}

    def _store(self, p, row):
        row.pop('etag', None)
        write(self.path(p), row)

    def _position(self, p, ws, b):
        chapter_id, _, _ = self.tools.chapter(p, b.path)
        if isinstance(b, Position) and b.chapter_id and b.chapter_id != chapter_id:
            raise ConsoleError('章节已变化，无法确认位置', 409, code='READING_REVISION')
        doc = ws.content(b.path)
        if doc['etag'] != b.revision:
            raise ConsoleError('正文版本已变化，请重新确认位置', 409, code='READING_REVISION')
        entry = {'id': uuid.uuid4().hex, 'path': b.path, 'chapter_id': chapter_id,
                 'revision': b.revision, 'ratio': b.ratio, 'at': now()}
        if isinstance(b, (BookmarkCreate, ShelfRequest)):
            entry.update(_context(doc['content'], b.start, b.exact), text=b.text)
        if isinstance(b, BookmarkCreate):
            entry['reading'] = b.reading
        return entry

    def bookmarks(self, p):
        return {'items': [_marked(v) for v in self.get(p)['bookmarks']]}

    def add_bookmark(self, p, b):
        ws = self.tools.writable(p)
        with self.lock, ws._save_lock:
            row = self.get(p)
            entry = self._position(p, ws, b)
            for item in row['bookmarks']:
                if item.get('trashed') or bool(item.get('reading')) != entry['reading']:
                    continue
                if item.get('chapter_id', entry['chapter_id']) != entry['chapter_id']:
                    continue
                if all(item.get(k) == entry[k] for k in ('path', 'revision', 'start', 'exact')):
                    return {'item': _marked(item), 'created': False}
            row['bookmarks'].append(entry)
            self._store(p, row)
            return {'item': _marked(entry), 'created': True}

    def update_item(self, p, kind, key, b):
        ws = self.tools.writable(p)
        with self.lock, ws._save_lock:
            row = self.get(p)
            matches = [v for v in row[kind] if v.get('id') == key]
            if len(matches) != 1 or _stamp(matches[0]) != b.stamp:
                _conflict()
            item = matches[0]
            if item.get('trashed') and b.action not in ('restore', 'trash'):
                _conflict()
            if b.action == 'label':
                item['label'] = b.label.strip()
            elif b.action == 'edit':
                if not b.text.strip():
                    raise ConsoleError('请输入便笺', 422)
                # Editing the text never reassigns the chapter or character.
                item['text'] = b.text
            elif b.action in ('pin', 'unpin'):
                item['pinned'] = b.action == 'pin'
            elif b.action in ('trash', 'restore'):
                item['trashed'] = b.action == 'trash'
            else:
                raise ConsoleError('未知操作', 422)
            item['updated_at'] = now()
            self._store(p, row)
            return {'item': _marked(item)}

    def notes(self, p, path=None):
        row = self.get(p)
        # The writing sidebar also shows notes with no linked chapter.
        items = [_marked(v) for v in row['notes']
                 if path is None or not v.get('path') or v['path'] == path]
        return {'items': items, 'last_read': row.get('last_read')}

    def _note(self, p, b):
        if not b.text.strip():
            raise ConsoleError('请输入便笺', 422)
        expected = b.chapter_id if isinstance(b, NoteCreate) else None
        if expected and not b.path:
            raise ConsoleError('请选择正文', 422)
        if b.character and b.character not in {c['canonical']['id'] for c in self.tools.characters.list(p)}:
            raise ConsoleError('人物关联无法解析', 422)
        note = {'id': uuid.uuid4().hex, 'text': b.text, 'path': b.path,
                'character': b.character, 'at': now()}
        if b.path:
            chapter_id, _, _ = self.tools.chapter(p, b.path)
            if expected and chapter_id != expected:
                raise ConsoleError('章节已变化，无法确认位置', 409, code='READING_REVISION')
            self.tools.registry.workspace(p).content(b.path)
            note['chapter_id'] = chapter_id
        return note

    def add_note(self, p, b):
        ws = self.tools.writable(p)
        with self.lock, ws._save_lock:
            row = self.get(p)
            item = self._note(p, b)
            row['notes'].append(item)
            self._store(p, row)
            return {'item': _marked(item)}

    def progress(self, p, path):
        return _progress(self.get(p)['progress'].get(path))

    def save_progress(self, p, b):
        ws = self.tools.writable(p)
        with self.lock, ws._save_lock:
            row = self.get(p)
            previous = row['progress'].get(b.path)
            if _stamp(previous) != b.stamp:
                _conflict()
            entry = self._position(p, ws, b)
            row['progress'][b.path] = row['last_read'] = entry
            self._store(p, row)
            return _progress(entry)

    def save(self, p, b):
        ws = self.tools.writable(p)
        with self.lock, ws._save_lock:
            row = self.get(p)
            if b.etag != row['etag']:
                _conflict()
            if b.kind in {'bookmark', 'progress'}:
                if not b.path:
                    raise ConsoleError('请选择正文', 409)
                entry = self._position(p, ws, b)
                if b.kind == 'progress':
                    row['progress'][b.path] = row['last_read'] = entry
                else:
                    row['bookmarks'].append(entry)
            else:
                row['notes'].append(self._note(p, b))
            self._store(p, row)
            return self.get(p)

    def remove(self, p, id, etag):
        ws = self.tools.writable(p)
        with self.lock, ws._save_lock:
            row = self.get(p)
            if row['etag'] != etag:
                _conflict()
            for kind in ['notes', 'bookmarks']:
                for item in row[kind]:
                    if item.get('id') == id:
                        item['trashed'] = True
            self._store(p, row)
            return self.get(p)


def reading_routes(shelf):
    router = APIRouter(prefix='/reading')

    @router.get('')
    def reading(p: str):
        return shelf.get(p)

    @router.post('')
    def save(p: str, b: ShelfRequest):
        return shelf.save(p, b)

    @router.post('/{id}/trash')
    def trash(p: str, id: str, b: dict):
        return shelf.remove(p, id, b.get('etag', ''))

    @router.get('/bookmarks')
    def bookmarks(p: str):
        return shelf.bookmarks(p)

    @router.post('/bookmarks')
    def bookmark(p: str, b: BookmarkCreate):
        return shelf.add_bookmark(p, b)

    @router.patch('/bookmarks/{id}')
    def change(p: str, id: str, b: BookmarkUpdate):
        return shelf.update_item(p, 'bookmarks', id, b)

    @router.get('/notes')
    def notes(p: str, path: str | None = None):
        return shelf.notes(p, path)

    @router.post('/notes')
    def add_note(p: str, b: NoteCreate):
        return shelf.add_note(p, b)

    @router.patch('/notes/{id}')
    def change_note(p: str, id: str, b: NoteUpdate | NoteEdit):
        return shelf.update_item(p, 'notes', id, b)

    @router.get('/progress')
    def progress(p: str, path: str):
        return shelf.progress(p, path)

    @router.put('/progress')
    def save_progress(p: str, b: ProgressUpdate):
        return shelf.save_progress(p, b)

    return router
