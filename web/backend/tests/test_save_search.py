"""Opening the search tool reconciles the derived index. Saving never needs it."""
import asyncio
import hashlib
import json
import os
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.library.storage import database
from app.main import create_app
from app.workspace.request_order import LocalRequestOrder

DEMO = Path(__file__).resolve().parents[3] / 'desktop/preview-template'


def test_request_order_wakes_other_event_loops_after_cancelled_search():
    order = LocalRequestOrder()
    registered = threading.Event()

    async def search_in_other_loop():
        async def enter():
            asyncio.get_running_loop().call_soon(registered.set)
            await order.enter(exclusive=True)

        await asyncio.wait_for(enter(), timeout=6)
        order.leave()

    async def cancel_search():
        waiting = asyncio.create_task(order.enter(exclusive=True))
        await asyncio.sleep(0)
        assert not waiting.done()
        waiting.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiting

    asyncio.run(order.enter(exclusive=False))
    with ThreadPoolExecutor(max_workers=1) as pool:
        searching = pool.submit(asyncio.run, search_in_other_loop())
        try:
            assert registered.wait(3)
            # Another writer can still try the non-blocking file lease.
            asyncio.run(asyncio.wait_for(order.enter(exclusive=False), timeout=2))
            order.leave()
            asyncio.run(cancel_search())
            assert not searching.done()
        finally:
            order.leave()
        searching.result(timeout=8)
    asyncio.run(asyncio.wait_for(order.enter(exclusive=True), timeout=2))
    order.leave()


@pytest.fixture
def writing(tmp_path, monkeypatch):
    workspace = tmp_path / 'workspace'
    shutil.copytree(DEMO, workspace)
    for key, folder in [('NOVEL_STUDIO_DATA', 'data'), ('NOVEL_STUDIO_HOME', 'home'),
                        ('CODEX_HOME', 'empty'), ('NOVEL_KNOWLEDGE_ROOT', 'knowledge')]:
        monkeypatch.setenv(key, str(tmp_path / folder))
    monkeypatch.setenv('NOVEL_DEMO', '1')
    project = json.loads((workspace / 'demo-manifest.json').read_text('utf8'))['project']
    app = create_app(Settings(workspace=workspace))
    with TestClient(app, base_url='http://127.0.0.1') as client:
        client.headers['X-Novel-Request'] = client.get('/api/session').json()['request_token']
        yield client, f'/api/projects/{project}', workspace / 'projects' / project, app.state.studio_tools


def test_save_does_not_visit_other_chapters_and_search_sees_latest_revision(writing, monkeypatch):
    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    file = root / path
    calls = []
    index = tools.index

    def measured(*args, **kwargs):
        calls.append(args[0])
        return index(*args, **kwargs)

    monkeypatch.setattr(tools, 'index', measured)
    content = api + '/files/content'
    search = api + '/studio-tools/search'

    def find(phrase):
        return client.get(search, params={'q': phrase}).raise_for_status().json()

    def save(document, text):
        return client.put(content, json={'path': path, 'etag': document['etag'], 'content': text})

    before = client.get(content, params={'path': path}).raise_for_status().json()
    assert find('芦苇港寄存单') == []
    calls.clear()
    first = save(before, before['content'] + '芦苇港寄存单').raise_for_status().json()
    assert calls == []
    assert first['etag'] == hashlib.sha256(file.read_bytes()).hexdigest()
    assert save(before, '旧版本写入').status_code == 409
    assert calls == []
    assert [(hit['path'], hit['revision']) for hit in find('芦苇港寄存单')] == [(path, first['etag'])]
    assert len(calls) == 1
    calls.clear()
    second = save(first, before['content'] + '海风收件簿').raise_for_status().json()
    assert calls == []
    assert find('芦苇港寄存单') == []
    assert [hit['revision'] for hit in find('海风收件簿')] == [second['etag']]

    # Changes from outside the editor still need to be seen by readers.
    file.write_bytes((before['content'] + '渡口的铃铛').encode('utf8'))
    assert find('海风收件簿') == []
    assert [hit['path'] for hit in find('渡口的铃铛')] == [path]
    assert save(second, '覆盖外部修改').status_code == 409


def test_unavailable_search_index_cannot_hold_up_saving(writing, monkeypatch):
    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    file = root / path
    file.write_bytes('# 记事\r\n\r\n明天再来。\r\n'.encode('utf-8-sig'))
    content = api + '/files/content'
    doc = client.get(content, params={'path': path}).raise_for_status().json()
    calls = []

    def unavailable(*args):
        calls.append(args)
        raise OSError('Simulated unavailable index')

    monkeypatch.setattr(tools, 'index', unavailable)
    text = doc['content'] + '再来一次。\r\n'
    answer = client.put(content, json={'path': path, 'etag': doc['etag'], 'content': text})
    assert answer.status_code == 200
    assert file.read_bytes() == text.encode('utf-8-sig')
    assert answer.json()['etag'] == hashlib.sha256(file.read_bytes()).hexdigest()
    assert not calls


def test_search_repairs_duplicate_and_missing_derived_rows(writing):
    client, api, root, _ = writing
    path = 'chapters/chapter-2/draft.md'
    file = root / path
    file.write_bytes(('🙂字' * 4000).encode('utf8'))

    def hits():
        return client.get(api + '/studio-tools/search', params={'q': '🙂字'}).raise_for_status().json()

    expected = hits()
    assert [(hit['start'], hit['end']) for hit in expected] == [(3*i, 3*i+3) for i in range(10)]
    with database(root) as db:
        db.execute('INSERT INTO studio_body_fts SELECT * FROM studio_body_fts WHERE path=?', (path,))
    assert hits() == expected
    with database(root) as db:
        db.execute('DELETE FROM studio_body_fts WHERE path=?', (path,))
    assert hits() == expected
    file.unlink()
    assert hits() == []


def test_read_only_index_uses_one_ledger_for_multiple_drafts(writing, monkeypatch):
    client, api, root, tools = writing
    project = root.name
    ws = tools.registry.workspace(project)
    for number in range(3, 10):
        path = root / f'chapters/chapter-{number}/draft.md'
        path.parent.mkdir(exist_ok=True)
        path.write_bytes('七声风铃'.encode('utf8'))
    read = ws.content
    requests = []

    def observe(path, **kwargs):
        requests.append(path)
        result = read(path, **kwargs)
        if path.startswith('chapters/') and '七声风铃' in result['content']:
            assert result['editable'] is False
        return result

    monkeypatch.setattr(ws, 'content', observe)
    response = client.get(api + '/studio-tools/search', params={'q': '七声风铃'})
    assert len(response.raise_for_status().json()) == 7
    assert requests.count('state/chapter-ledger.yaml') == 1
    assert read('chapters/chapter-3/draft.md')['editable'] is True


def test_trigram_candidates_cannot_crowd_exact_matches_out_of_the_limit(writing):
    client, api, root, _ = writing
    for number in range(2, 105):
        path = root / f'chapters/chapter-{number}/draft.md'
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(b'Ann' if number == 2 else b'ann')
    endpoint = api + '/studio-tools/search'
    upper = client.get(endpoint, params={'q': 'Ann'}).raise_for_status().json()
    lower = client.get(endpoint, params={'q': 'ann'}).raise_for_status().json()
    assert [(hit['path'], hit['exact']) for hit in upper] == [('chapters/chapter-2/draft.md', 'Ann')]
    assert len(lower) == 100 and all(hit['exact'] == 'ann' for hit in lower)


def test_repeated_search_checks_fresh_metadata_without_resolving_every_unchanged_draft(writing, monkeypatch):
    client, api, root, tools = writing
    workspace = tools.registry.workspace(root.name)
    drafts = [f'chapters/chapter-{n}/draft.md' for n in range(11, 31)]
    for name in drafts:
        file = root / name
        file.parent.mkdir(parents=True)
        file.write_bytes('旧的信笺。'.encode())

    def find(q):
        hits = client.get(api + '/studio-tools/search', params={'q': q}).raise_for_status().json()
        return sorted(h['path'] for h in hits)

    assert find('旧的信笺') == sorted(drafts)

    def position(name):
        rows = client.get(api + '/studio-tools/search', params={'q': '旧的信笺'}).raise_for_status().json()
        return next(row['reading_order'] for row in rows if row['path'] == name)

    last = position(drafts[-1])
    checked = []
    resolve = workspace.resolve

    def record(name, **kwargs):
        if name in drafts:
            checked.append(name)
        return resolve(name, **kwargs)

    monkeypatch.setattr(workspace, 'resolve', record)
    assert find('旧的信笺') == sorted(drafts)
    assert checked == [], 'Unchanged files should only need the directory metadata on a repeat query'

    # An equally long edit outside the app must be visible immediately.
    changed = root / drafts[3]
    mtime = changed.stat().st_mtime_ns
    changed.write_bytes('新的信笺。'.encode())
    os.utime(changed, ns=(mtime, mtime + 2_000_000_000))
    assert find('新的信笺') == [drafts[3]]
    assert set(checked) == {drafts[3]}
    assert find('旧的信笺') == sorted(set(drafts) - {drafts[3]})
    checked.clear()
    renamed = changed.with_name('manual-letter.md')
    changed.rename(renamed)
    assert find('新的信笺') == [renamed.relative_to(root).as_posix()]
    renamed.unlink()
    assert find('新的信笺') == []
    assert position(drafts[-1]) == last - 1
    assert not checked


def test_fast_discovery_preserves_slot_evidence_and_ignores_unrelated_paths(tmp_path):
    from app.chapter_identity import storage_from_path
    from app.workspace.chapter_scan import scan_chapter_files
    from app.workspace.service import WorkspaceService

    paths = {
        'chapters/chapter_22/draft.md', 'chapters/16-draft.txt', 'chapters/31.md',
        'outlines/123/part/notes.yaml', 'reviews/chapter-70.md', 'state/proposed/51-revision.json',
        'chapters/chapter-11/final.txt', 'outlines/0021.yml',
    }
    ignored = {
        'chapters/chapter-23/.private.md', 'chapters/chapter-24/runtime/draft.md',
        'chapters/0.txt', 'chapters/chapter-113/image.png', 'chapters/chapter-123456/draft.txt',
        'reviews/notes/3.txt', 'state/current/15.md', 'docs/12.md', 'outlines/chapters/12.yaml',
    }
    for relative in paths | ignored:
        file = tmp_path / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(b'text')
    original = WorkspaceService(tmp_path).list_files(include_reviews=True)
    assert {row['path'] for row in original if storage_from_path(row['path'])} == paths
    assert set(scan_chapter_files(tmp_path)) == paths


@pytest.mark.skipif(os.name != 'nt', reason='Windows directory junction')
def test_search_skips_junction_and_evicts_previous_result(writing, tmp_path):
    import subprocess
    from app.workspace.chapter_scan import scan_chapter_files

    client, api, root, _ = writing
    directory = root / 'chapters/chapter-47'
    directory.mkdir()
    (directory / 'draft.md').write_bytes('门缝里的蓝鹊纸条'.encode())

    def search():
        return client.get(api + '/studio-tools/search', params={'q': '门缝里的蓝鹊'}).raise_for_status().json()

    assert len(search()) == 1
    outside = tmp_path / 'other'
    directory.rename(outside)
    subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command',
                    'New-Item -ItemType Junction -Path $env:NOVEL_TEST_LINK -Target $env:NOVEL_TEST_TARGET | Out-Null'],
                   env={**os.environ, 'NOVEL_TEST_LINK': str(directory), 'NOVEL_TEST_TARGET': str(outside)},
                   check=True, capture_output=True)
    try:
        assert directory.is_junction()
        assert 'chapters/chapter-47/draft.md' not in scan_chapter_files(root)
        assert search() == []
    finally:
        if directory.is_junction():
            directory.rmdir()


def test_search_given_an_existing_catalog_still_checks_for_new_file_contents(writing):
    _, _, root, tools = writing
    path = root / 'chapters/chapter-2/draft.md'
    index = tools.identity_index(root.name)
    path.write_bytes('窗台上有一支新笔。'.encode())
    assert len(tools.search(root.name, '新笔', identities=index)) == 1
    path.write_bytes('窗台上有一张信纸。'.encode())
    assert tools.search(root.name, '新笔', identities=index) == []
    assert len(tools.search(root.name, '一张信纸', identities=index)) == 1


def test_search_control_character_is_not_interpreted_as_fts_syntax(writing):
    client, api, _, _ = writing
    response = client.get(api + '/studio-tools/search', params={'q': 'Ann\x00'})
    assert response.raise_for_status().json() == []


def test_author_search_has_complete_counts_deep_pages_and_no_duplicates(writing):
    client, api, root, _ = writing
    endpoint = api + '/studio-tools/search'
    term = '钟🛶声'
    expected = []
    for n in range(2, 106):
        path = f'chapters/chapter-{n}/draft.md'
        file = root / path
        file.parent.mkdir(exist_ok=True)
        body = ('🌙' + term + '\n') * (25 if n == 2 else 1)
        file.write_bytes(b'\xef\xbb\xbf' + body.replace('\n', '\r\n').encode())
        expected.extend((path, 7 * index + 2) for index in range(body.count(term)))

    def search(page, **kwargs):
        params = dict(q=term, page=page, order='reading', **kwargs)
        return client.get(endpoint, params=params).raise_for_status().json()

    first, last = search(1), search(16)
    assert first['page_size'] == 8 and first['first_page'] == first['page'] == 1
    assert last['first_page'] == 9 and last['page'] == 16
    for result in (first, last):
        assert (result['total'], result['documents'], len(result['hits'])) == (128, 104, 64)
    hits = first['hits'] + last['hits']
    assert [(h['path'], h['start']) for h in hits] == expected
    assert all(h['end'] - h['start'] == 4 and h['exact'] == term for h in hits)
    one_chapter = search(4, chapter=hits[0]['chapter_id'])
    assert (one_chapter['total'], one_chapter['documents'], one_chapter['page']) == (25, 1, 4)
    assert one_chapter['hits'] == hits[:25]
    assert search(9999) == last
    assert search(3, volume='missing') == dict(
        page=1, page_size=8, first_page=1, total=0, documents=0, hits=[])
    # A saved change can shrink the final page while the writer is away.
    (root / expected[0][0]).write_bytes(b'')
    changed = search(16)
    assert (changed['total'], changed['documents'], changed['page']) == (103, 103, 13)
    assert changed['hits'][-1]['path'] == expected[-1][0]


def test_search_anchor_follows_the_same_occurrence_across_reordering_and_batches(writing):
    client, api, root, _ = writing
    term = '石桥信箱'
    draft = root / 'chapters/chapter-2/draft.md'
    draft.write_bytes((term + '。').encode() * 63)
    following = root / 'chapters/chapter-3/draft.md'
    following.parent.mkdir(exist_ok=True)
    following.write_bytes(('🌙' + term + '\n' + term).encode())
    url = api + '/studio-tools/search'

    def search(**extra):
        params = dict(q=term, page=1, order='reading', **extra)
        return client.get(url, params=params).raise_for_status().json()

    def focus(row):
        return row['hits'][row['selected'] - 1 - (row['first_page'] - 1) * row['page_size']]

    original = search()
    anchor = original['hits'][63]
    assert anchor['occurrence'] == 1 and anchor['start'] == 2
    cursor = dict(at_path=anchor['path'], at_revision=anchor['revision'], at_occurrence=anchor['occurrence'])
    previous = search(step=-1, **cursor)
    assert focus(previous) == original['hits'][62]
    following_hit = search(step=1, **cursor)
    assert following_hit['selected'] == 65 and following_hit['page'] == 9
    assert focus(following_hit)['occurrence'] == 2
    assert focus(following_hit)['start'] == 7
    draft.write_bytes((term + '。').encode() * 128)
    moved = search(**cursor)
    assert moved['selected'] == 129 and moved['page'] == 17
    assert focus(moved) == anchor

    # A different revision, a missing occurrence, or a changed scope must
    # never substitute a neighbouring result just because its ordinal fits.
    assert search(at_path=cursor['at_path'], at_revision=cursor['at_revision'], at_occurrence=3)['selected'] is None
    assert search(step=1, chapter=original['hits'][0]['chapter_id'], **cursor)['selected'] is None
    following.write_bytes(('稿件已改' + term).encode())
    assert search(step=-1, **cursor)['selected'] is None
    for invalid in [{'step': 1}, {'at_path': 'chapters/2.md'}, {**cursor, 'step': 2}, cursor]:
        assert client.get(url, params={'q': term, **invalid}).status_code == 422


def test_paged_results_are_bounded_even_for_frequent_punctuation(writing):
    client, api, root, _ = writing
    path = 'chapters/chapter-2/draft.md'
    (root / path).write_bytes(('🌙' + '。' * 100_001).encode())
    endpoint = api + '/studio-tools/search'
    legacy = client.get(endpoint, params={'q': '。。'}).raise_for_status().json()
    assert len(legacy) == 10
    first = client.get(endpoint, params={'q': '。。', 'page': 1}).raise_for_status().json()
    assert first['hits'][:10] == [dict(row, occurrence=n) for n, row in enumerate(legacy, 1)]
    assert all('occurrence' not in row for row in legacy)
    assert first['total'] == 50_000 and len(first['hits']) == 64
    last = client.get(endpoint, params={'q': '。。', 'page': 6250}).raise_for_status().json()
    assert len(last['hits']) == 16
    assert (last['hits'][-1]['start'], last['hits'][-1]['end']) == (100_000, 100_002)
    for invalid in [{'page': 0}, {'page': -1}, {'page': 'NaN'}, {'page': 1, 'order': 'unknown'}]:
        assert client.get(endpoint, params={'q': '。。', **invalid}).status_code == 422


@pytest.mark.parametrize('operation', ['preferences','manuscript','second-search'])
def test_local_index_read_yields_to_following_requests_without_false_busy(writing, monkeypatch, operation):
    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    prefs = '/api/studio/preferences'
    content = api + '/files/content'
    search = api + '/studio-tools/search'
    original = client.get(content, params={'path':path}).raise_for_status().json()
    preferences = client.get(prefs).raise_for_status().json()['preferences']
    preferences['font_size'] = 21
    started, release, submitted = threading.Event(), threading.Event(), threading.Event()
    index = tools.index

    def slow_first_read(*args, **kwargs):
        if not started.is_set():
            started.set()
            assert release.wait(10)
        return index(*args, **kwargs)

    def following_request():
        submitted.set()
        if operation == 'preferences':
            return client.put(prefs, json=preferences)
        if operation == 'manuscript':
            return client.put(content, json={'path':path, 'etag':original['etag'], 'content':'并发保存正文'})
        return client.get(search, params={'q':'新检索词'})

    monkeypatch.setattr(tools, 'index', slow_first_read)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(client.get, search, params={'q':'首次检索'})
        assert started.wait(8)
        try:
            next_request = pool.submit(following_request)
            assert submitted.wait(2)
            # Ordinary reads must remain available during index reconciliation.
            assert client.get(content, params={'path':path}).raise_for_status().json() == original
        finally:
            release.set()
        assert first.result().status_code == 200
        response = next_request.result()
        assert response.status_code == 200, response.text[:250]
    if operation == 'preferences':
        assert client.get(prefs).json()['preferences']['font_size'] == 21
    if operation == 'manuscript':
        assert (root / path).read_text('utf8') == '并发保存正文'


@pytest.mark.parametrize('first', ['manuscript', 'preferences'])
def test_delayed_preferences_and_local_edits_can_finish_together(writing, monkeypatch, first):
    from app import studio

    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    prefs = '/api/studio/preferences'
    content = api + '/files/content'
    recovery = api + '/studio/recovery'
    original = client.get(content, params={'path':path}).raise_for_status().json()
    draft = {'path':path, 'etag':original['etag'], 'content':'还在写的正文'}
    preferences = client.get(prefs).raise_for_status().json()['preferences']
    preferences['font_size'] = 21
    if first == 'manuscript':
        owner, method = tools.registry.workspace(root.name), 'save'
        initial, following = (content, draft), (prefs, preferences)
    else:
        owner, method = studio, 'atomic_json'
        initial, following = (prefs, preferences), (recovery, draft)
    save = getattr(owner, method)
    enter = LocalRequestOrder.enter
    started, release, arrived = threading.Event(), threading.Event(), threading.Event()

    def hold_first_write(*args, **kwargs):
        started.set()
        assert release.wait(10)
        return save(*args, **kwargs)

    async def observe_request(self, **kwargs):
        if started.is_set():
            # Signal once the second handler has tried entering, without a timer.
            asyncio.get_running_loop().call_soon(arrived.set)
        await enter(self, **kwargs)

    monkeypatch.setattr(owner, method, hold_first_write)
    monkeypatch.setattr(LocalRequestOrder, 'enter', observe_request)
    with ThreadPoolExecutor(max_workers=2) as pool:
        saving = pool.submit(client.put, initial[0], json=initial[1])
        try:
            assert started.wait(8)
            pending = pool.submit(client.put, following[0], json=following[1])
            assert arrived.wait(5)
            assert client.get('/api/session').status_code == 200
        finally:
            release.set()
        saving.result().raise_for_status()
        response = pending.result()
        assert response.status_code == 200, response.text[:250]
    assert client.get(prefs).json()['preferences']['font_size'] == 21
    if first == 'manuscript':
        assert (root / path).read_text('utf8') == draft['content']
    else:
        assert client.get(recovery, params={'path':path}).json()['content'] == draft['content']
        assert client.get(content, params={'path':path}).json() == original


def test_real_workspace_contention_remains_visible(writing):
    from app.library.storage import write_guard
    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    file = root / path
    before = file.read_bytes()
    with write_guard(tools.registry.engine):
        response = client.get(api + '/studio-tools/search', params={'q':'检索词'})
        assert response.status_code == 409
        assert response.json()['code'] == 'WORKSPACE_BUSY'
        save = client.put(api + '/files/content', json={'path':path, 'content':'不会落盘',
                                                        'etag':hashlib.sha256(before).hexdigest()})
        assert save.status_code == 409 and save.json()['code'] == 'WORKSPACE_BUSY'
        prefs = client.put('/api/studio/preferences', json={'font_size':21})
        assert prefs.status_code == 409 and prefs.json()['code'] == 'WORKSPACE_BUSY'
        assert file.read_bytes() == before


def test_search_after_an_in_flight_save_sees_the_committed_text(writing, monkeypatch):
    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    ws = tools.registry.workspace(root.name)
    original = ws.content(path)
    save = ws.save
    entered, release, requested = threading.Event(), threading.Event(), threading.Event()

    def slow_save(*args, **kwargs):
        entered.set()
        assert release.wait(10)
        return save(*args, **kwargs)

    def search():
        requested.set()
        return client.get(api + '/studio-tools/search', params={'q':'刚刚写完的句子'})

    monkeypatch.setattr(ws, 'save', slow_save)
    with ThreadPoolExecutor(max_workers=2) as pool:
        saving = pool.submit(client.put, api + '/files/content', json={
            'path':path, 'etag':original['etag'], 'content':'刚刚写完的句子。'})
        assert entered.wait(8)
        try:
            searching = pool.submit(search)
            assert requested.wait(2)
            assert client.get('/api/session').status_code == 200
        finally:
            release.set()
        revision = saving.result().raise_for_status().json()['etag']
        hits = searching.result().raise_for_status().json()
        assert [(h['path'],h['revision']) for h in hits] == [(path,revision)]


def test_cold_index_refills_reads_as_each_result_is_consumed(writing, monkeypatch):
    from app import manuscript_index

    client, api, root, _ = writing
    for n in range(21, 33):
        path = root / f'chapters/chapter-{n}/draft.md'
        path.parent.mkdir(exist_ok=True)
        path.write_bytes('红砖码头'.encode())

    issued, consumed = [], []
    pending = set()
    store = manuscript_index.ManuscriptIndex._store

    class ObservedPool(ThreadPoolExecutor):
        def submit(self, fn, path, **kwargs):
            future = super().submit(fn, path, **kwargs)
            issued.append(path)
            pending.add(future)
            assert len(pending) <= 4
            return future

    def record(self, update, future):
        store(self, update, future)
        if future is not None:
            pending.remove(future)
            consumed.append(len(issued))

    monkeypatch.setattr(manuscript_index, 'ThreadPoolExecutor', ObservedPool)
    monkeypatch.setattr(manuscript_index.ManuscriptIndex, '_store', record)
    hits = client.get(api + '/studio-tools/search', params={'q': '红砖码头'}).raise_for_status().json()
    assert len(hits) == 12 and not pending
    assert consumed[1] > consumed[0], 'A free slot should be refilled before the rest of a batch is consumed'
    # A serial fallback must still drain all files.
    monkeypatch.setattr(manuscript_index, 'MAX_DRAFT_READERS', 1)
    for n in range(21, 33):
        (root / f'chapters/chapter-{n}/draft.md').write_bytes('码头上的候鸟'.encode())
    hits = client.get(api + '/studio-tools/search', params={'q': '码头上的候鸟'}).raise_for_status().json()
    assert {hit['path'] for hit in hits} == {f'chapters/chapter-{n}/draft.md' for n in range(21, 33)}
    assert not pending


def test_cold_index_bounds_readers_and_detects_an_external_change(writing, monkeypatch):
    client, api, root, tools = writing
    ws = tools.registry.workspace(root.name)
    files = [root / f'chapters/chapter-{i}/draft.md' for i in range(10, 22)]
    for path in files:
        path.parent.mkdir(exist_ok=True)
        path.write_text('等待进港。', encoding='utf8')
    first = files[0].relative_to(root).as_posix()
    read = ws.content
    lock = threading.Lock()
    overlap = threading.Event()
    active = maximum = 0

    def observe(path, **kwargs):
        nonlocal active, maximum
        if not path.startswith('chapters/') or not kwargs.get('read_only'):
            return read(path, **kwargs)
        with lock:
            active += 1
            maximum = max(maximum, active)
            if maximum > 1:
                overlap.set()
        try:
            overlap.wait(1)
            doc = read(path, **kwargs)
            if path == first:
                files[0].write_text('风向忽然变了。', encoding='utf8')
            return doc
        finally:
            with lock:
                active -= 1

    monkeypatch.setattr(ws, 'content', observe)
    search = api + '/studio-tools/search'
    changed = client.get(search, params={'q':'等待进港'})
    assert changed.status_code == 409
    assert 2 <= maximum <= 4 and active == 0
    monkeypatch.setattr(ws, 'content', read)
    hits = client.get(search, params={'q':'等待进港'}).raise_for_status().json()
    assert len(hits) == 11 and not any(h['path'] == first for h in hits)
    fresh = client.get(search, params={'q':'风向忽然变了'}).raise_for_status().json()
    assert [hit['path'] for hit in fresh] == [first]
