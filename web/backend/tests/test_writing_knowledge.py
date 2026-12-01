import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.errors import ConsoleError
from app.library.writing_knowledge import WritingKnowledge, PREFIX, PAGE


def page_source(root, title='知识库', count=1):
    root.mkdir(parents=True, exist_ok=True)
    data = {'library': {'articles': [{'id': 'example'}] * count, 'sources': [], 'issues': [{'date': '2026-11-17'}]}}
    (root/'index.html').write_text('<html><head><title>'+title+'</title></head><body>'
        '<script type="application/json" id="kb-data">'+json.dumps(data)+'</script>'
        '<script>window.cijianReaderStorage;</script></body></html>', encoding='utf-8')


@pytest.fixture
def client(tmp_path, monkeypatch):
    workspace = tmp_path/'engine'; workspace.mkdir()
    source = tmp_path/'novel-knowledge'; page_source(source)
    monkeypatch.setenv('NOVEL_WORKSPACE', str(workspace))
    monkeypatch.setenv('NOVEL_STUDIO_DATA', str(tmp_path/'app-data'))
    monkeypatch.setenv('NOVEL_KNOWLEDGE_ROOT', str(source))
    # app.main also creates its default application at import time. Keep that
    # application's registry in this disposable workspace, even if config was
    # imported before the environment overrides above.
    class IsolatedSettings(Settings):
        def __init__(self):
            super().__init__(workspace=workspace)
    monkeypatch.setattr('app.config.Settings', IsolatedSettings)
    from app.main import create_app
    app = create_app(Settings(workspace=workspace)); app.state.testing = True
    test = TestClient(app)
    test.headers['X-Novel-Request'] = test.get('/api/session').json()['request_token']
    return test, app.state.writing_knowledge, source


def progress(note='练习内容'):
    return {'schemaVersion': 1, 'saved': ['example'], 'read': ['example'], 'notes': {'example': note}}


def test_live_source_and_frame_boundaries(client):
    api, service, source = client
    before = (source/'index.html').read_bytes()
    first = api.get(PREFIX).json(); assert first['available'] and first['articles'] == 1
    response = api.get(PAGE); assert response.status_code == 200
    assert response.headers['X-Frame-Options'] == 'SAMEORIGIN'
    assert "frame-ancestors 'self'" in response.headers['Content-Security-Policy']
    assert "connect-src 'none'" in response.headers['Content-Security-Policy']
    assert 'allow-same-origin' not in response.headers['Content-Security-Policy']
    assert response.headers['Cache-Control'] == 'no-store'
    assert api.get('/api/session').headers['X-Frame-Options'] == 'DENY'
    assert (source/'index.html').read_bytes() == before
    assert not (service.personal/'writing-knowledge').exists()
    page_source(source, '下一版知识库', 2)
    current = api.get(PREFIX).json(); assert current['articles'] == 2 and current['revision'] != first['revision']
    assert '下一版知识库' in api.get(PAGE).text
    assert api.get(PREFIX+'/../data/library.json').status_code == 404


def test_persistence_conflict_and_script_escaping(client):
    api, service, source = client
    before = (source/'index.html').read_bytes()
    old = api.get(PREFIX+'/progress').json()
    content = progress('</script><script>window.injected=true</script>\u2028中文笔记')
    saved = api.put(PREFIX+'/progress', json={'etag': old['etag'], 'progress': content})
    assert saved.status_code == 200
    restored = WritingKnowledge(source.parent/'engine', service.personal, source).progress()
    assert restored['progress'] == content and restored['etag'] == saved.json()['etag']
    assert api.put(PREFIX+'/progress', json={'etag': old['etag'], 'progress': progress('stale')}).status_code == 409
    assert service.progress() == restored
    html = api.get(PAGE).text
    assert '</script><script>window.injected' not in html and '\\u003c/script' in html
    assert (source/'index.html').read_bytes() == before


def test_nonce_origin_validation_and_size_limits(client):
    api, service, _ = client
    body = {'etag': 'missing', 'progress': progress()}
    assert api.put(PREFIX+'/progress', json=body, headers={'X-Novel-Request': 'wrong'}).status_code == 403
    assert api.put(PREFIX+'/progress', json=body, headers={'Origin': 'null'}).status_code == 403
    assert api.get(PAGE, headers={'Origin': 'https://example.com'}).status_code == 403
    for invalid in [None, [], {'schemaVersion': 1}, progress('x' * 30_001), {**progress(), 'saved': ['../secret']}, {**progress(), 'schemaVersion': True}]:
        assert api.put(PREFIX+'/progress', json={'etag': 'missing', 'progress': invalid}).status_code == 422
    assert api.put(PREFIX+'/progress', content=b'x' * 2_000_001).status_code == 413
    assert service.progress()['etag'] == 'missing'


def test_failed_atomic_write_and_corrupt_record_are_preserved(client, monkeypatch):
    api, service, _ = client
    service.save({'etag': 'missing', 'progress': progress()})
    path = service.personal/'writing-knowledge/reader.json'; before = path.read_bytes()
    def fail(*args):
        raise OSError('controlled storage failure')
    monkeypatch.setattr('app.library.writing_knowledge.write_bytes', fail)
    with pytest.raises(OSError):
        service.save({'etag': service.progress()['etag'], 'progress': progress('new')})
    assert path.read_bytes() == before
    path.write_text('{damaged', encoding='utf-8')
    assert api.get(PREFIX+'/progress').status_code == 422
    assert api.get(PAGE).status_code == 422
    assert path.read_text('utf-8') == '{damaged'


def test_missing_or_old_source_has_actionable_status(client):
    api, service, source = client
    (source/'index.html').unlink()
    assert not api.get(PREFIX).json()['available']
    assert api.get(PAGE).status_code == 404
    (source/'index.html').write_text('<html>old page</html>', encoding='utf-8')
    assert not api.get(PREFIX).json()['available']
    assert api.get(PAGE).status_code == 422
