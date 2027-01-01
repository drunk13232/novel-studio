"""Exercise the desktop HTTP boundary against the disposable demo, including legacy data."""
import json

import pytest

from test_save_search import writing  # noqa: F401  (shared isolated fixture)


@pytest.fixture
def shelf(writing):
    client, api, root, tools = writing
    path = 'chapters/chapter-2/draft.md'
    file = root / path
    file.write_bytes(('# 夜航\r\n\r\n' + '海' * 48 + '🚢钟声落在潮水里🍂' + '风' * 48).encode())
    doc = client.get(api + '/files/content', params={'path': path}).raise_for_status().json()
    body = doc['content'].replace('\r\n', '\n')
    start = len(body[:body.index('钟')].encode('utf-16-le')) // 2
    mark = dict(path=path, revision=doc['etag'], exact='钟声落在潮水里🍂', start=start, text='夜航')
    return client, api + '/experience/reading', root / 'metadata/studio/reading.json', mark, file


def test_bookmark_preserves_utf16_context_modes_and_duplicate_click(shelf):
    client, url, store, mark, file = shelf
    before = file.read_bytes()
    endpoint = url + '/bookmarks'
    first = client.post(endpoint, json=mark).raise_for_status().json()
    assert first['created']
    item = first['item']
    assert item['start'] == mark['start'] and item['end'] == mark['start'] + 9
    assert item['prefix'] == '海' * 31 + '🚢' and item['suffix'] == '风' * 32
    assert item['chapter_id'] and item['stamp'] and not item['reading']
    original = store.read_bytes()
    assert client.post(endpoint, json=mark).json() == {'created': False, 'item': item}
    assert store.read_bytes() == original
    cursor = client.post(endpoint, json={**mark, 'exact': ''}).raise_for_status().json()['item']
    assert cursor['end'] == cursor['start'] == mark['start']
    assert cursor['suffix'].startswith(mark['exact'])
    reader = client.post(endpoint, json={**mark, 'reading': True, 'ratio': .74}).raise_for_status().json()['item']
    assert reader['reading'] and reader['id'] != item['id']
    assert client.get(endpoint).json() == {'items': [item, cursor, reader]}
    assert file.read_bytes() == before


def test_rejected_positions_never_create_or_change_the_shelf(shelf):
    client, url, store, mark, file = shelf
    for changes in [
        {'start': mark['start'] - 1, 'exact': ''}, {'start': 10**12, 'exact': ''},
        {'exact': '错位'}, {'revision': 'expired'}, {'path': '../outside.md'}, {'chapter_id': 'other'},
        {'exact': '海' * 201}, {'start': -1}, {'ratio': 2}, {'start': 1.1},
    ]:
        response = client.post(url + '/bookmarks', json={**mark, **changes})
        assert response.status_code in {403, 404, 409, 422}, changes
        assert not store.exists()
    file.write_bytes(file.read_bytes() + b'\n')
    assert client.post(url + '/bookmarks', json=mark).status_code == 409
    assert not store.exists()


def test_label_trash_restore_protect_newer_edits_and_legacy_fields(shelf):
    client, url, store, mark, file = shelf
    snapshot = client.get(url).json()
    old = client.post(url, json={**mark, 'kind': 'bookmark', 'etag': snapshot['etag']}).raise_for_status().json()
    row = json.loads(store.read_bytes())
    row['bookmarks'][0].pop('chapter_id', None)
    row['bookmarks'][0]['extra'] = {'later': 1}
    row.update(notes=[{'id': 'n1', 'text': '作者便笺'}], todos=[{'id': 't1'}], extension={'later': True})
    store.write_text(json.dumps(row), 'utf8')
    bookmark, = client.get(url + '/bookmarks').json()['items']
    endpoint = url + '/bookmarks/' + bookmark['id']
    request = dict(action='label', label='  灯灭之前  ', stamp=bookmark['stamp'])
    result = client.patch(endpoint, json=request).raise_for_status().json()['item']
    assert result['label'] == '灯灭之前' and result['stamp'] != bookmark['stamp']
    renamed = store.read_bytes()
    assert client.patch(endpoint, json={**request, 'action': 'trash'}).status_code == 409
    assert client.patch(endpoint, json={**request, 'stamp': result['stamp'], 'label': 'x' * 81}).status_code == 422
    assert client.post(url, json={'kind': 'note', 'etag': old['etag'], 'text': '旧窗口'}).status_code == 409
    assert store.read_bytes() == renamed
    removed = client.patch(endpoint, json={'action': 'trash', 'stamp': result['stamp']}).json()['item']
    assert removed['trashed'] and removed['stamp'] != result['stamp']
    restored = client.patch(endpoint, json={'action': 'restore', 'stamp': removed['stamp']}).json()['item']
    assert not restored['trashed'] and restored['label'] == '灯灭之前'
    assert client.patch(endpoint, json={'action': 'label', 'stamp': restored['stamp'], 'label': ''}).json()['item']['label'] == ''
    saved = json.loads(store.read_bytes())
    for k in ['notes', 'todos', 'extension']:
        assert saved[k] == row[k]
    assert saved['bookmarks'][0]['extra'] == {'later': 1}
    assert 'stamp' not in saved['bookmarks'][0] and 'etag' not in saved


def test_progress_is_small_compare_and_set_and_independent_of_notes_or_bookmarks(shelf):
    client, url, store, mark, file = shelf
    notes = [{'id': f'n{i}', 'text': '万里潮声' * 220} for i in range(55)]
    store.parent.mkdir(exist_ok=True, parents=True)
    store.write_text(json.dumps({'notes': notes, 'progress': {}, 'bookmarks': []}), 'utf8')
    progress = url + '/progress'
    params = {'path': mark['path']}
    empty = client.get(progress, params=params).raise_for_status().json()
    assert empty['entry'] is None and 'stamp' in empty
    item = client.post(url + '/bookmarks', json=mark).json()['item']
    body = {**params, 'stamp': empty['stamp'], 'revision': mark['revision'], 'ratio': .625}
    reply = client.put(progress, json=body).raise_for_status()
    assert len(reply.content) < 1800 and reply.json()['entry']['ratio'] == .625
    assert reply.json()['entry']['chapter_id'] == item['chapter_id']
    new = client.get(progress, params=params)
    assert len(new.content) < 1800 and new.json() == reply.json()
    assert len(client.get(url + '/bookmarks').content) < 2100
    latest = store.read_bytes()
    assert client.put(progress, json={**body, 'ratio': .42}).status_code == 409
    assert client.put(progress, json={**body, 'stamp': new.json()['stamp'], 'revision': 'expired'}).status_code == 409
    assert store.read_bytes() == latest
    endpoint = url + '/bookmarks/' + item['id']
    assert client.patch(endpoint, json={'action': 'label', 'stamp': item['stamp'], 'label': '潮汐'}).status_code == 200
    assert client.put(progress, json={**body, 'stamp': new.json()['stamp'], 'ratio': 0}).status_code == 200
    saved = json.loads(store.read_bytes())
    assert saved['notes'] == notes and saved['bookmarks'][0]['label'] == '潮汐'
    assert saved['last_read'] == saved['progress'][mark['path']] and saved['last_read']['ratio'] == 0


def test_broken_shelf_is_not_silently_overwritten(shelf):
    client, url, store, mark, _ = shelf
    store.parent.mkdir(exist_ok=True, parents=True)
    for data in [b'', b'{', b'null', b'{"notes":{}}', b'{"progress":[]}', b'{"bookmarks":[null]}',
                 b'{"bookmarks":[{"label":1}]}', b'{"last_read":[]}']:
        store.write_bytes(data)
        assert client.get(url).status_code == 422
        assert client.post(url + '/bookmarks', json=mark).status_code == 422
        assert store.read_bytes() == data


def test_notes_keep_their_own_version_and_protect_workbench_edits(shelf):
    client, url, store, mark, _ = shelf
    notes = url + '/notes'
    assert client.get(notes).json() == {'items': [], 'last_read': None}
    for row in [{'text': '  '}, {'text': 'a', 'character': 'foreign'}, {'text': 'a', 'path': '../bad'}]:
        assert client.post(notes, json=row).status_code in {403, 404, 409, 422}
        assert not store.exists()
    entry = client.post(notes, json={'path': mark['path'], 'text': '前后呼应'}).raise_for_status().json()['item']
    assert entry['chapter_id'] and entry['stamp']
    assert client.post(url + '/bookmarks', json=mark).status_code == 200
    api = notes + '/' + entry['id']
    removed = client.patch(api, json={'action': 'trash', 'stamp': entry['stamp']}).raise_for_status().json()['item']
    assert removed['trashed']
    restored = client.patch(api, json={'action': 'restore', 'stamp': removed['stamp']}).raise_for_status().json()['item']
    assert not restored['trashed']
    row = json.loads(store.read_bytes())
    row['notes'][0].update(text='另一窗口的修改', schedule={'time': 'later'})
    store.write_text(json.dumps(row), 'utf8')
    latest = store.read_bytes()
    assert client.patch(api, json={'action': 'trash', 'stamp': restored['stamp']}).status_code == 409
    assert store.read_bytes() == latest
    assert client.get(notes).json()['items'][0]['text'] == '另一窗口的修改'
    assert client.get(url).json()['bookmarks'][0]['exact'] == mark['exact']


def test_sidebar_does_not_fetch_other_chapters_notes(shelf):
    client, url, store, mark, _ = shelf
    notes = url + '/notes'
    for path, text in [('', '全书便笺'), (mark['path'], '本章便笺'), ('chapters/chapter-1/final.md', '其他章节')]:
        assert client.post(notes, json={'path': path, 'text': text}).status_code == 200
    before = store.read_bytes()
    def listing(params):
        return [note['text'] for note in client.get(notes, params=params).raise_for_status().json()['items']]
    assert listing({'path': ''}) == ['全书便笺']
    assert listing({'path': mark['path']}) == ['全书便笺', '本章便笺']
    assert listing({}) == ['全书便笺', '本章便笺', '其他章节']
    assert store.read_bytes() == before


def test_edit_and_pin_preserve_original_links_and_unrelated_data(shelf):
    client, url, store, mark, file = shelf
    manuscript = file.read_bytes()
    notes = url + '/notes'
    first = client.post(notes, json={'path': mark['path'], 'text': '灯塔'}).json()['item']
    raw = json.loads(store.read_bytes())
    raw['notes'][0].update(character='prior-id', custom={'keep': 1})
    store.write_text(json.dumps(raw), 'utf8')
    original = client.get(notes).json()['items'][0]
    path = notes + '/' + first['id']
    second = client.post(notes, json={'text': '另一条'}).json()['item']
    pinned = client.patch(path, json={'action': 'pin', 'stamp': original['stamp']}).raise_for_status().json()['item']
    assert pinned['pinned']
    text = '  灯塔🛶\n补一段对话  '
    edited = client.patch(path, json={'action': 'edit', 'stamp': pinned['stamp'], 'text': text}).raise_for_status().json()['item']
    assert edited['text'] == text and edited['pinned']
    for key in ('id', 'path', 'chapter_id', 'character', 'at', 'custom'):
        assert edited[key] == original[key]
    assert client.get(notes).json()['items'] == [edited, second]
    before = store.read_bytes()
    assert client.patch(path, json={'action': 'edit', 'stamp': pinned['stamp'], 'text': '旧改动'}).status_code == 409
    assert client.patch(path, json={'action': 'unpin', 'stamp': pinned['stamp']}).status_code == 409
    assert store.read_bytes() == before
    unpinned = client.patch(path, json={'action': 'unpin', 'stamp': edited['stamp']}).json()['item']
    assert not unpinned['pinned'] and unpinned['text'] == text
    assert file.read_bytes() == manuscript


def test_note_rejects_invalid_edits_or_updates_in_recycle_bin(shelf):
    client, url, store, mark, file = shelf
    notes = url + '/notes'
    entry = client.post(notes, json={'text': '原话'}).json()['item']
    path = notes + '/' + entry['id']
    before = store.read_bytes()
    for bad in [{}, {'text': ' \n\t '}, {'text': '字' * 4001}, {'text': '新', 'path': mark['path']}]:
        assert client.patch(path, json={'action': 'edit', 'stamp': entry['stamp'], **bad}).status_code == 422
    assert client.patch(path, json={'action': 'pin', 'stamp': entry['stamp'], 'text': '越界'}).status_code == 422
    assert store.read_bytes() == before
    removed = client.patch(path, json={'action': 'trash', 'stamp': entry['stamp']}).json()['item']
    before = store.read_bytes()
    for body in [{'action': 'edit', 'text': '改写'}, {'action': 'pin'}, {'action': 'unpin'}]:
        assert client.patch(path, json={**body, 'stamp': removed['stamp']}).status_code == 409
    assert store.read_bytes() == before
    restored = client.patch(path, json={'action': 'restore', 'stamp': removed['stamp']}).json()['item']
    assert not restored['trashed'] and restored['text'] == '原话'


def test_note_copy_checks_chapter_identity_without_overwriting_either_edit(shelf):
    client, url, store, mark, _ = shelf
    notes = url + '/notes'
    entry = client.post(notes, json={'text': '原话', 'path': mark['path']}).json()['item']
    before = store.read_bytes()
    copy = {'text': '改稿', 'path': mark['path']}
    assert client.post(notes, json={**copy, 'chapter_id': 'different'}).status_code == 409
    assert client.post(notes, json={**copy, 'path': '', 'chapter_id': entry['chapter_id']}).status_code == 422
    assert store.read_bytes() == before
    added = client.post(notes, json={**copy, 'chapter_id': entry['chapter_id']}).raise_for_status().json()['item']
    assert added['id'] != entry['id'] and added['chapter_id'] == entry['chapter_id']
    assert client.get(notes).json()['items'] == [entry, added]


def test_note_pages_keep_legacy_order_but_only_return_twenty_rows(shelf):
    client, url, store, mark, file = shelf
    items = [{'id': str(i), 'text': f'第{i}条' + '海风' * 60, 'path': mark['path'] if i % 2 else ''}
             for i in range(63)]
    for i in (2, 18, 41):
        items[i]['pinned'] = True
    items[62]['trashed'] = True
    items[60]['path'] = 'chapters/chapter-1/draft.md'
    row = {'notes': items, 'todos': [{'text': '不能误传'}], 'progress': {}, 'bookmarks': [],
           'last_read': {'path': mark['path'], 'ratio': .4}}
    store.parent.mkdir(exist_ok=True, parents=True)
    store.write_text(json.dumps(row, ensure_ascii=False), 'utf8')
    before = store.read_bytes(), file.read_bytes()
    def find(**body):
        return client.post(url + '/notes/search', json=body).raise_for_status().json()
    one = find(path=mark['path'])
    assert (one['total'], one['matched'], one['page'], one['pages']) == (61, 61, 1, 4)
    assert one['last_read'] == row['last_read'] and not set(one).intersection({'todos', 'bookmarks', 'progress'})
    assert len(one['items']) == 20 and [i['id'] for i in one['items'][:4]] == ['41', '18', '2', '61']
    last = find(path=mark['path'], page=99)
    assert len(last['items']) == 1 and last['page'] == 4 and last['items'][0]['id'] == '0'
    assert find(path=mark['path'], locate_id='0')['items'] == last['items']
    assert find(path='', pinned_only=True)['matched'] == 2
    assert find(trash=True)['items'][0]['id'] == '62'
    assert find(path=mark['path'], query='第６０条')['matched'] == 0
    found = find(query='第６０条　海风')
    assert found['page'] == found['pages'] == found['matched'] == 1
    assert found['items'][0]['id'] == '60'
    # A watched note can move off the current page while edited, but cannot escape chapter scope.
    assert find(page=2, watch_id='41')['watched']['id'] == '41'
    assert find(path=mark['path'], watch_id='60')['watched'] is None
    assert find(watch_id='62')['watched'] is None
    old = client.get(url + '/notes').json()['items']
    assert len(old) == len(items) and old[60]['stamp'] == found['items'][0]['stamp']
    assert (store.read_bytes(), file.read_bytes()) == before
    for bad in ({'page': -1}, {'page': True}, {'query': 'x' * 513}, {'trash': 'false'}, {'size': 2000}):
        assert client.post(url + '/notes/search', json=bad).status_code == 422


def test_note_pages_combine_localized_links_tags_passages_and_content(shelf):
    client, url, store, mark, _ = shelf
    notes = url + '/notes'
    entry = client.post(notes, json={'path': mark['path'], 'text': '改成 ＦＯＧ',
                                     'passage': {k: mark[k] for k in ['revision', 'start', 'exact']}}).raise_for_status().json()['item']
    row = json.loads(store.read_bytes())
    row['notes'][0].update(character='person', tags=['结尾'])
    row['notes'].append({'id': 'other', 'text': '没有摘录', 'path': '', 'character': 'person'})
    store.write_text(json.dumps(row), 'utf8')
    before = store.read_bytes()
    labels = {'chapters': {mark['path']: {'chapter_id': entry['chapter_id'], 'caption': '海上 第三卷 夜航'}},
              'characters': {'person': '许知'}}
    def search(**body):
        return client.post(notes + '/search', json={**labels, **body}).raise_for_status().json()
    result = search(query='许知 夜航 Ｆog 结尾 钟声')
    assert result['matched'] == 1 and result['items'][0]['id'] == entry['id']
    assert search(query='许知', quoted_only=True)['matched'] == 1
    assert search(query='许知')['matched'] == 2
    labels['chapters'][mark['path']]['chapter_id'] = 'different'
    assert search(query='夜航')['matched'] == 0
    assert store.read_bytes() == before


def test_passage_note_checks_identity_and_never_writes_a_bookmark_or_manuscript(shelf):
    client, url, store, mark, file = shelf
    notes = url + '/notes'
    body = {'path': mark['path'], 'text': '第一处的提醒',
            'passage': {k: mark[k] for k in ['revision', 'start', 'exact']}}
    manuscript = file.read_bytes()
    for invalid, status in [({'start': mark['start'] - 1}, 422), ({'revision': 'other'}, 409),
                            ({'exact': '错误'}, 409), ({'exact': '   '}, 422), ({'exact': '字' * 2001}, 422),
                            ({'start': -1}, 422), ({'start': True}, 422), ({'prefix': '伪造'}, 422)]:
        result = client.post(notes, json={**body, 'passage': {**body['passage'], **invalid}})
        assert result.status_code == status
    assert client.post(notes, json={**body, 'path': ''}).status_code == 422
    assert client.post(notes, json={**body, 'chapter_id': 'different'}).status_code == 409
    assert not store.exists()
    note = client.post(notes, json=body).raise_for_status().json()['item']
    ref = note['passage']
    assert ref['revision'] == mark['revision'] and ref['start'] == mark['start'] and ref['exact'] == mark['exact']
    assert ref['prefix'] == '海' * 31 + '🚢' and ref['suffix'] == '风' * 32 and ref['end'] == ref['start'] + 9
    endpoint = notes + '/' + note['id']
    for action in [{'action': 'edit', 'text': '核查潮位'}, {'action': 'pin'}, {'action': 'trash'}, {'action': 'restore'}]:
        note = client.patch(endpoint, json={**action, 'stamp': note['stamp']}).raise_for_status().json()['item']
        assert note['passage'] == ref
    row = client.get(url).json()
    assert not row['bookmarks'] and not row['progress'] and 'last_read' not in row
    assert len(row['notes']) == 1 and file.read_bytes() == manuscript
    before = store.read_bytes()
    file.write_bytes(b'!'+manuscript)
    assert client.post(notes, json=body).status_code == 409
    assert store.read_bytes() == before


def test_relink_passage_requires_fresh_note_and_fresh_manuscript(shelf):
    client, url, store, mark, file = shelf
    notes = url + '/notes'
    note = client.post(notes, json={'path': mark['path'], 'text': '把这里留到后面写'}).json()['item']
    endpoint = notes + '/' + note['id']
    body = {'action': 'link_passage', 'path': mark['path'], 'chapter_id': note['chapter_id'], 'stamp': note['stamp'],
            'passage': {k: mark[k] for k in ['revision', 'start', 'exact']}}
    before = store.read_bytes()
    for bad in ({'chapter_id': 'different'}, {'path': 'chapters/chapter-1/final.md'}, {'stamp': 'stale'}):
        assert client.patch(endpoint, json={**body, **bad}).status_code == 409
    assert store.read_bytes() == before
    one = client.patch(endpoint, json=body).raise_for_status().json()['item']
    assert one['passage']['exact'] == mark['exact'] and one['text'] == note['text']
    before = store.read_bytes()
    assert client.patch(endpoint, json=body).status_code == 409
    assert store.read_bytes() == before
    two = client.patch(endpoint, json={**body, 'stamp': one['stamp'], 'passage': {**body['passage'], 'exact': '钟声'}}).json()['item']
    assert two['passage']['exact'] == '钟声' and two['chapter_id'] == one['chapter_id']
    assert client.patch(endpoint, json={'action': 'unlink_passage', 'stamp': one['stamp']}).status_code == 409
    three = client.patch(endpoint, json={'action': 'unlink_passage', 'stamp': two['stamp']}).json()['item']
    assert 'passage' not in three and three['path'] == note['path'] and three['text'] == note['text']
    file.write_bytes(file.read_bytes()+b'\n')
    before = store.read_bytes()
    assert client.patch(endpoint, json={**body, 'stamp': three['stamp']}).status_code == 409
    assert store.read_bytes() == before


def test_note_search_is_authenticated_and_reads_during_a_write_lease(writing):
    from app.tasks.lease import acquire, release

    client, api, root, _ = writing
    notes = api + '/experience/reading/notes'
    find = notes + '/search'
    stored = root / 'metadata/studio/reading.json'
    note = client.post(notes, json={'text': '灯船'}).raise_for_status().json()['item']
    assert client.post(find, json={}, headers={'X-Novel-Request': ''}).status_code == 403
    assert client.post(find, json={}, headers={'Origin': 'https://untrusted.invalid'}).status_code == 403
    original = stored.read_bytes()
    lease = acquire(root.parents[1], 'studio-data.lock')
    try:
        assert client.post(find, json={'query': '船'}).raise_for_status().json()['items'] == [note]
        assert client.post(notes, json={'text': '再试'}).status_code == 409
        assert client.patch(notes + '/' + note['id'], json={'action': 'trash', 'stamp': note['stamp']}).status_code == 409
        assert stored.read_bytes() == original
    finally:
        release(lease)
    assert client.post(notes, json={'text': '再试'}).status_code == 200


def test_passage_links_survive_workbench_edits_and_reject_an_unconfirmed_move(shelf):
    client, url, store, mark, _ = shelf
    entries = url.removesuffix('/experience/reading') + '/workbench/entries'
    notes = url + '/notes'
    old = client.post(notes, json={'path': mark['path'], 'text': '初稿',
                                   'passage': {k: mark[k] for k in ['revision', 'start', 'exact']}}).json()['item']
    etag = client.get(entries).json()['etag']
    edit = {'kind': 'inspiration', 'id': old['id'], 'path': mark['path'], 'etag': etag,
            'text': '从灵感页修订', 'tags': ['渡口']}
    row = client.post(entries, json=edit).raise_for_status().json()
    found = client.post(notes + '/search', json={'query': '渡口 钟声'}).json()['items']
    assert len(found) == 1 and found[0]['passage'] == old['passage'] and found[0]['stamp'] != old['stamp']
    before = store.read_bytes()
    assert client.post(entries, json={**edit, 'path': '', 'etag': row['etag']}).status_code == 409
    assert store.read_bytes() == before


def test_search_verifies_content_even_if_size_and_mtime_are_unchanged(shelf):
    import os

    client, url, store, _, _ = shelf
    notes = url + '/notes'
    client.post(notes, json={'text': '红灯'}).raise_for_status()
    def page():
        return client.post(notes + '/search', json={'query': '红灯'}).raise_for_status().json()
    assert page()['matched'] == 1
    previous = store.stat()
    store.write_bytes(store.read_bytes().replace('红灯'.encode(), '绿灯'.encode()))
    os.utime(store, ns=(previous.st_atime_ns, previous.st_mtime_ns))
    assert store.stat().st_size == previous.st_size
    assert page()['matched'] == 0
    before = store.read_bytes()
    store.write_bytes(b'{"notes": [')
    assert client.post(notes + '/search', json={}).status_code == 422
    store.write_bytes(before)
    assert page()['matched'] == 0


def test_cached_page_never_mutates_saved_items_and_rejects_malformed_passages(shelf):
    client, url, store, mark, manuscript = shelf
    notes = url + '/notes'
    item = client.post(notes, json={'path': mark['path'], 'text': '不要改变原文',
                                    'passage': {k: mark[k] for k in ['revision', 'start', 'exact']}}).json()['item']
    data = store.read_bytes()
    text = manuscript.read_bytes()
    def find(**kwargs):
        return client.post(notes + '/search', json=kwargs)
    assert find(query='原文').json()['items'] == [item]
    assert find(quoted_only=True).json()['items'] == [item]
    assert client.get(notes).json()['items'] == [item]
    assert store.read_bytes() == data
    for bad in [{'end': 3}, {'exact': None}, {'start': 'x'}, {'prefix': ['invalid']}, {'unknown': 1}]:
        broken = json.loads(data)
        broken['notes'][0]['passage'].update(bad)
        store.write_text(json.dumps(broken), 'utf8')
        before = store.read_bytes()
        assert find().status_code == 422
        assert client.post(notes, json={'text': '不应写入'}).status_code == 422
        assert store.read_bytes() == before
    store.write_bytes(data)
    assert find().json()['items'] == [item]
    store.unlink()
    assert find().json()['items'] == []
    assert not store.exists() and manuscript.read_bytes() == text


def test_note_tags_and_status_share_the_inspiration_record(shelf):
    client, url, store, mark, file = shelf
    before = file.read_bytes()
    notes = url + '/notes'
    entries = url.split('/experience/')[0] + '/workbench/entries'
    item = client.post(notes, json={
        'text': '接住尾声', 'path': mark['path'], 'tags': ['  伏笔 ', 'Ａ线', 'a线', '伏笔'],
        'passage': {k: mark[k] for k in ('revision', 'start', 'exact')},
    }).raise_for_status().json()['item']
    assert item['tags'] == ['伏笔', 'Ａ线']
    endpoint = notes + '/' + item['id']
    action = dict(action='status', status='IN_PROGRESS', stamp=item['stamp'])
    changed = client.patch(endpoint, json=action).raise_for_status().json()['item']
    assert changed['status'] == 'IN_PROGRESS' and changed['passage'] == item['passage']
    assert client.patch(endpoint, json=action).status_code == 409
    updated = client.patch(endpoint, json=dict(action='edit', text='接住尾声', stamp=changed['stamp'],
                                               tags=['人物', '海 风'])).raise_for_status().json()['item']
    work = client.get(entries).raise_for_status().json()
    record = next(n for n in work['notes'] if n['id'] == item['id'])
    assert record['tags'] == ['人物', '海 风'] and record['status'] == 'IN_PROGRESS'
    assert record['passage'] == item['passage'] and not work.get('todos')
    text_only = client.patch(endpoint, json=dict(action='edit', text='新尾声', stamp=updated['stamp'])).json()['item']
    assert text_only['tags'] == record['tags'] and text_only['status'] == 'IN_PROGRESS'
    done = client.patch(endpoint, json=dict(action='status', status='DONE', stamp=text_only['stamp'])).json()['item']
    assert done['text'] == '新尾声' and done['status'] == 'DONE'
    clear = client.patch(endpoint, json=dict(action='edit', text=done['text'], tags=[], stamp=done['stamp'])).json()['item']
    assert clear['tags'] == [] and clear['status'] == 'DONE' and clear['passage'] == item['passage']
    assert file.read_bytes() == before


def test_note_facets_are_scoped_and_include_legacy_open_rows(shelf):
    client, url, store, mark, file = shelf
    notes = url + '/notes'
    one = client.post(notes, json={'text': '海风'}).json()['item']
    row = json.loads(store.read_bytes())
    row['notes'] += [dict(id=f'v{n}', text='海风', at='2025', path=mark['path'], tags=['Ａ线', 'a线'],
                          status='IN_PROGRESS' if n % 2 else 'DONE') for n in range(45)]
    row['notes'] += [dict(id='trash', text='海风', trashed=True, tags=['回收']),
                     dict(id='other', text='海风', path='other', tags=['别章']),
                     dict(id='long', text='海风', path=mark['path'], tags=['a线之外'], status='ARCHIVED'),
                     dict(id='filtered', text='其他', tags=['其他'])]
    store.write_text(json.dumps(row, ensure_ascii=False), 'utf8')
    before = store.read_bytes()
    def find(**kw):
        return client.post(notes + '/search', json={'path': mark['path'], 'query': '海风', **kw}).raise_for_status().json()
    all_notes = find()
    assert all_notes['matched'] == 47 and len(all_notes['items']) == 20
    assert all_notes['facets']['states'] == {'OPEN': 1, 'IN_PROGRESS': 22, 'DONE': 23, 'ARCHIVED': 1}
    assert all_notes['facets']['untagged'] == 1
    assert [v['count'] for v in all_notes['facets']['tags']] == [45, 1]
    done = find(tag='a线', status='DONE', page=99, watch_id=one['id'])
    assert done['page'] == 2 and done['matched'] == 23 and len(done['items']) == 3
    assert done['watched']['id'] == one['id'] and done['facets']['states'] == {'IN_PROGRESS': 22, 'DONE': 23}
    assert find(tag='A线', status='IN_PROGRESS')['matched'] == 22
    assert find(untagged=True)['items'] == [one] and find(status='OPEN')['items'] == [one]
    assert find(trash=True)['facets']['tags'] == [{'name': '回收', 'count': 1}]
    assert store.read_bytes() == before


def test_invalid_note_organization_never_writes_or_revives_trash(shelf):
    client, url, store, mark, file = shelf
    notes = url + '/notes'
    item = client.post(notes, json={'text': '归档'}).json()['item']
    endpoint = notes + '/' + item['id']
    before = store.read_bytes()
    for tags in [['x'] * 21, [' '], ['a\nb'], ['p' * 81], [7]]:
        assert client.post(notes, json={'text': '标签', 'tags': tags}).status_code == 422
        assert client.patch(endpoint, json=dict(action='edit', text='标签', stamp=item['stamp'], tags=tags)).status_code == 422
    assert client.patch(endpoint, json=dict(action='status', status='DELETE', stamp=item['stamp'])).status_code == 422
    assert client.post(notes + '/search', json={'status': 'INVALID'}).status_code == 422
    assert client.post(notes + '/search', json={'tag': 'foo', 'untagged': True}).status_code == 422
    assert store.read_bytes() == before
    trash = client.patch(endpoint, json=dict(action='trash', stamp=item['stamp'])).json()['item']
    snapshot = store.read_bytes()
    assert client.patch(endpoint, json=dict(action='status', status='DONE', stamp=trash['stamp'])).status_code == 409
    assert store.read_bytes() == snapshot


def test_reader_can_resume_by_offset_without_saving_an_excerpt(shelf):
    client, url, store, mark, file = shelf
    before = file.read_bytes()
    progress = url + '/progress'
    params = {'path': mark['path']}
    empty = client.get(progress, params=params).json()
    body = dict(**params, revision=mark['revision'], stamp=empty['stamp'], ratio=.426, anchor=mark['start'])
    result = client.put(progress, json=body).raise_for_status().json()
    assert result['entry']['anchor'] == mark['start']
    assert {'prefix', 'suffix', 'exact', 'text'}.isdisjoint(result['entry'])
    assert client.get(progress, params=params).json() == result
    assert client.get(url).json()['last_read'] == result['entry']
    assert '钟声' not in store.read_text('utf8')
    snapshot = store.read_bytes()
    assert client.put(progress, json=body).status_code == 409
    for anchor in [mark['start'] - 1, -1, 2 ** 31, 88888, True, 1.5]:
        invalid = {**body, 'stamp': result['stamp'], 'anchor': anchor}
        assert client.put(progress, json=invalid).status_code == 422
    assert store.read_bytes() == snapshot
    # The previous app sends only a ratio. It must replace both coordinates as a unit.
    old = {**body, 'stamp': result['stamp'], 'ratio': .274}
    old.pop('anchor')
    ratio = client.put(progress, json=old).raise_for_status().json()['entry']
    assert 'anchor' not in ratio and ratio['ratio'] == .274
    assert file.read_bytes() == before


def test_reader_position_refuses_another_chapter_or_a_new_revision(shelf):
    client, url, store, mark, file = shelf
    progress = url + '/progress'
    empty = client.get(progress, params={'path': mark['path']}).json()
    body = dict(path=mark['path'], stamp=empty['stamp'], revision=mark['revision'], anchor=mark['start'], ratio=.41)
    for delta in [{'chapter_id': 'wrong-chapter'}, {'revision': 'earlier'}]:
        response = client.put(progress, json={**body, **delta})
        assert response.status_code == 409 and 'READING_REVISION' in response.text
    assert not store.exists()


def test_delayed_reader_flush_keeps_the_newer_chapter_as_last_read(shelf):
    client, url, store, mark, file = shelf
    endpoint = url + '/progress'
    old = client.get(endpoint, params={'path': mark['path']}).json()
    new = {'path': 'other', 'chapter_id': 'chapter-other', 'ratio': .51}
    store.parent.mkdir(parents=True, exist_ok=True)
    store.write_text(json.dumps({'notes': [], 'progress': {'other': new}, 'last_read': new}), 'utf8')
    data = dict(path=mark['path'], stamp=old['stamp'], revision=mark['revision'], anchor=mark['start'],
                ratio=.41, background=True)
    item = client.put(endpoint, json=data).raise_for_status().json()['entry']
    row = client.get(url).json()
    assert row['progress'][mark['path']] == item and row['last_read'] == new
    assert row['progress']['other'] == new


def test_reader_annotation_positions_survive_repetition_and_never_guess_after_changes(shelf):
    client, url, store, mark, file = shelf
    api = url.removesuffix('/experience/reading')
    endpoint = api + '/studio-tools/annotations'
    params = {'path': mark['path']}
    phrase = '前' * 42 + '🌊灯塔🚢' + '后' * 42
    text = '# 标题\n\n' + phrase + '\n\n' + phrase
    file.write_bytes(text.replace('\n', '\r\n').encode())
    doc = client.get(api + '/files/content', params=params).json()
    at = len(text[:text.rindex('灯塔')].encode('utf-16-le')) // 2
    quote = '灯塔🚢'
    target = {'selector': [{'type': 'TextPositionSelector', 'start': at, 'end': at + 4},
                           {'type': 'TextQuoteSelector', 'exact': quote}]}
    body = dict(**params, document_revision=doc['etag'], annotation={'target': target},
                comment='回收伏笔', tags=['检查'], audience='AUTHOR')
    note = client.post(endpoint, json=body).raise_for_status().json()
    assert client.get(endpoint, params=params).json() == []
    def load():
        rows = client.get(endpoint, params={**params, 'author': True}).json()
        assert len(rows) == 1
        return rows[0]
    assert load()['located']['start'] == at
    file.write_bytes(('多补一行。\n' + text).encode())
    assert load()['located'] is None
    file.write_bytes(('🌊多补一行。\n' + phrase).encode())
    assert load()['located']['start'] == len(('🌊多补一行。\n' + '前' * 42 + '🌊').encode('utf-16-le')) // 2
    data = dict(**body, etag=note['etag'], resolved=True)
    entry = endpoint + '/' + note['id']
    assert client.put(entry, json=data).status_code == 200
    conflict = client.put(entry, json=data)
    assert conflict.status_code == 409 and conflict.json()['code'] == 'READING_CONFLICT'
    stale = client.post(endpoint, json=body)
    assert stale.status_code == 409 and stale.json()['code'] == 'READING_REVISION'
    assert load()['resolved'] and not client.get(endpoint, params=params).json()
    assert client.put(endpoint + '/' + '0' * 32, json=data).status_code == 409


def test_reader_annotation_rejects_incomplete_or_past_end_selectors(shelf):
    client, url, store, mark, file = shelf
    path = mark['path']
    endpoint = url.removesuffix('/experience/reading') + '/studio-tools/annotations'
    text = file.read_text('utf8')
    pos = {'type': 'TextPositionSelector', 'start': 0, 'end': len(text) + 999}
    quote = {'type': 'TextQuoteSelector', 'exact': text}
    for target in [None, [1], {'selector': [None]}, {'selector': [pos, quote]}, {'selector': [pos, pos, quote]}]:
        body = dict(path=path, document_revision=mark['revision'], annotation={'target': target}, comment='不应保存')
        assert client.post(endpoint, json=body).status_code == 422
    assert client.get(endpoint, params={'path': path, 'author': True}).json() == []
