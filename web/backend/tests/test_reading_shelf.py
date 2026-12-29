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
