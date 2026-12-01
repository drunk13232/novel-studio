"""Cross-volume chapter behavior through the authenticated application routes."""
from hashlib import sha256
import shutil

import pytest

from app.domain.planning import ChapterCard, Volume
from app.projects.service import write_yaml
from tests.test_projects import ENGINE, create, setup


LEFT = 'volume_' + '1' * 32
RIGHT = 'volume_' + '2' * 32


def call(client, method, url, expected=200, **kwargs):
    response = client.request(method, url, **kwargs)
    assert response.status_code == expected, response.text
    return response.json()


@pytest.fixture
def novel(setup):
    client, registry, _ = setup
    project = create(client, title='跨卷身份隔离作品')['id']
    root = registry.workspace(project).root
    for number, id in enumerate((LEFT, RIGHT), 1):
        write_yaml(root / f'outlines/volumes/{id}.yaml',
                   Volume(id=id, number=number, title=f'卷 {number}').model_dump())
    return client, registry, project, root, '/api/projects/' + project


def plan_action(client, url, **changes):
    board = call(client, 'GET', url + '/planning')
    return call(client, 'POST', url + '/planning/actions',
                json={**changes, 'etags': board['etags'], 'confirm': True})


def first_cards(client, url):
    for volume in (LEFT, RIGHT):
        plan_action(client, url, action='add', volume_id=volume)
    cards = call(client, 'GET', url + '/planning')['chapters']
    return [next(card for card in cards if card['volume'] == volume) for volume in (LEFT, RIGHT)]


def test_two_volume_first_chapters_have_independent_documents_and_anchors(novel):
    client, _, project, root, url = novel
    cards = first_cards(client, url)
    assert [c['number'] for c in cards] == [1, 1]
    first = call(client, 'POST', url + '/studio/drafts', 201,
                 json={'number': 1, 'volume_id': LEFT, 'title': '潮标'})
    second = call(client, 'POST', url + '/studio/drafts', 201,
                  json={'chapter_id': cards[1]['id'], 'volume_id': RIGHT, 'title': '灯火'})
    assert first['path'] != second['path']

    for draft, card, content in zip((first, second), cards, ('潮标仍在岸上。', '灯火从窗后亮起。')):
        saved = call(client, 'PUT', url + '/files/content', json={
            'path': draft['path'], 'etag': draft['etag'], 'content': content})
        found = call(client, 'GET', url + '/chapter-identities/resolve', params={'path': draft['path']})
        assert (found['chapter_id'], found['volume_id'], found['display_number']) == (card['id'], card['volume'], 1)
        assert call(client, 'GET', url + '/files/content', params={'path': draft['path']})['content'] == content
        anchor = call(client, 'POST', url + '/knowledge/anchors', json={
            'path': draft['path'], 'document_revision': saved['etag'], 'start': 0, 'end': len(content),
            'selected_text': content, 'target_type': 'chapter', 'target_id': card['id'],
            'etag': '', 'confirm': True})
        assert anchor['chapter_id'] == card['id']

    rows = call(client, 'GET', url + '/studio')['chapters']
    assert [(r['chapter_id'], r['display_number'], r['path']) for r in rows] == [
        (cards[0]['id'], 1, first['path']), (cards[1]['id'], 1, second['path'])]
    catalog = call(client, 'GET', url + '/book')['chapters']
    assert [r['id'] for r in catalog] == [c['id'] for c in cards]
    assert [r['draft'] for r in catalog] == [first['path'], second['path']]


def test_insert_reorder_and_move_keep_document_binding(novel):
    client, _, _, root, url = novel
    left, right = first_cards(client, url)
    scene={'id':'scene-stable-1','order':1,'purpose':'认出旧潮标'}
    plan_action(client,url,action='save',volume_id=LEFT,chapter_id=left['id'],card={**left,'scenes':[scene]})
    draft = call(client, 'POST', url + '/studio/drafts', 201,
                 json={'number': 1, 'volume_id': LEFT, 'title': '潮标'})
    before = (root / draft['path']).read_bytes()
    start=draft['content'].index('潮标')
    anchor=call(client,'POST',url+'/knowledge/anchors',json={
        'path':draft['path'],'document_revision':draft['etag'],'start':start,'end':start+2,
        'selected_text':'潮标','target_type':'chapter','target_id':left['id'],'etag':'','confirm':True})
    plan_action(client, url, action='add', volume_id=LEFT, before_chapter_id=left['id'])
    rows = call(client, 'GET', url + '/planning')['chapters']
    inserted = next(c for c in rows if c['id'] not in {left['id'], right['id']})
    resolution = call(client, 'GET', url + '/chapter-identities/resolve', params={'chapter_id': left['id']})
    assert resolution['display_number'] == 2 and resolution['storage_number'] == 1
    plan_action(client, url, action='reorder', volume_id=LEFT, chapter_ids=[left['id'], inserted['id']],
                confirm_written=True)
    plan_action(client, url, action='move', volume_id=LEFT, chapter_id=left['id'], target_volume=RIGHT,
                before_chapter_id=right['id'], confirm_written=True)
    after = call(client, 'GET', url + '/chapter-identities/resolve', params={'path': draft['path']})
    assert after['chapter_id'] == left['id'] and after['volume_id'] == RIGHT
    assert after['display_number'] == 1 and after['reading_order'] == 2
    assert after['storage_number'] == resolution['storage_number']
    assert (root / draft['path']).read_bytes() == before
    moved=call(client,'GET',url+'/planning/chapter/'+left['id'])['value']
    assert moved['volume']==RIGHT and moved['scenes'][0]['id']==scene['id']
    anchors=call(client,'GET',url+'/knowledge/anchors',params={'path':draft['path']})
    assert any(row['id']==anchor['id'] and row['chapter_id']==left['id'] and row['located'] for row in anchors)
    call(client, 'GET', url + '/chapter-identities/resolve', 409,
         params={'chapter_id': right['id'], 'path': draft['path']})


def test_legacy_ambiguity_is_read_only_until_author_binds_exact_storage(novel):
    client, _, _, root, url = novel
    cards = []
    for i, volume in enumerate((LEFT, RIGHT), 4):
        card = ChapterCard(id='chapter_' + str(i) * 32, number=1, order=1, volume=volume).model_dump()
        write_yaml(root / f"outlines/chapters/{card['id']}.yaml", card)
        cards.append(card)
    relative = 'chapters/chapter-1/draft.md'
    manuscript = root / relative
    manuscript.parent.mkdir(parents=True, exist_ok=True)
    original = ('\ufeff第1章 潮标\r\n\r\n潮位回落。\n灯亮了。\r\n').encode('utf8')
    manuscript.write_bytes(original)
    def snapshots():
        return {p.relative_to(root).as_posix(): sha256(p.read_bytes()).hexdigest()
                for p in root.rglob('*') if p.is_file()}
    before = snapshots()
    preview = call(client, 'GET', url + '/chapter-identities')
    assert snapshots() == before
    conflict, = preview['conflicts']
    assert conflict['storage_number'] == 1
    assert set(conflict['chapter_ids']) == {card['id'] for card in cards}
    call(client, 'GET', url + '/chapter-identities/resolve', 409, params={'path': relative})
    call(client, 'POST', url + '/chapter-identities/migrate', 409,
         json={'etag': preview['etag'], 'bindings': {}, 'confirm': True})

    migrated = call(client, 'POST', url + '/chapter-identities/migrate',
                    json={'etag': preview['etag'], 'bindings': {cards[1]['id']: 1}, 'confirm': True})
    assert migrated['changed'] and not migrated['conflicts']
    assert manuscript.read_bytes() == original
    got = call(client, 'GET', url + '/chapter-identities/resolve', params={'path': relative})
    assert got['chapter_id'] == cards[1]['id']
    repeated = call(client, 'POST', url + '/chapter-identities/migrate',
                    json={'etag': migrated['etag'], 'bindings': {cards[1]['id']: 1}, 'confirm': True})
    assert not repeated['changed'] and repeated['etag'] == migrated['etag']
    after = snapshots()
    assert all(after[name] == digest for name, digest in before.items())
    assert set(after) - set(before) == {'metadata/chapter-identities.json'}


def test_search_and_writer_follow_reading_order_when_storage_order_differs(novel):
    from types import SimpleNamespace
    from app.workbuddy.protocol import Evidence,ReadChapter
    client, registry, project, _, url = novel
    shutil.copytree(ENGINE/'scripts',registry.engine/'scripts',ignore=shutil.ignore_patterns('__pycache__'))
    left,right=first_cards(client,url)
    first=call(client,'POST',url+'/studio/drafts',201,
               json={'chapter_id':left['id'],'title':'纵向回声'})
    other=call(client,'POST',url+'/studio/drafts',201,
               json={'chapter_id':right['id'],'title':'横向回声'})
    for doc,text in ((first,'潮声回响在岸边。'),(other,'潮声回响在桥下。')):
        call(client,'PUT',url+'/files/content',json={'path':doc['path'],'etag':doc['etag'],'content':text})
    plan_action(client,url,action='move',volume_id=RIGHT,chapter_id=right['id'],target_volume=LEFT,
                before_chapter_id=left['id'],confirm_written=True)
    scoped=call(client,'GET',url+'/studio-tools/search',params={'q':'潮声回响','volume':LEFT,'chapter':right['id']})
    assert {(hit['chapter_id'],hit['path'],hit['reading_order'],hit['display_number']) for hit in scoped} == {
        (right['id'],other['path'],1,1)}
    doc=call(client,'GET',url+'/files/content',params={'path':first['path']})
    choices={'path':doc['path'],'revision':doc['etag'],'queries':['潮声回响']}
    built=call(client,'POST',url+'/writing-assist/context',json=choices)
    assert built['packet']['reading_order']==2 and built['packet']['storage_number']==1
    assert any(source['path']==other['path'] for source in built['packet']['sources'])
    later=call(client,'GET',url+'/files/content',params={'path':other['path']})
    call(client,'POST',url+'/writing-assist/context',409,json={
        'path':later['path'],'revision':later['etag'],'previous_paths':[first['path']]})
    connector=client.app.state.workbuddy
    editor=SimpleNamespace(path=later['path'],revision=later['etag'],dirty=False,saving=False)
    received,_=connector.read_chapter(project,editor,ReadChapter(chapter_id=left['id']),None)
    assert received['chapter_id']==left['id'] and received['path']==first['path']
    references=connector.evidence(project,editor,Evidence(query='潮声回响'),None)
    assert references['through_reading_order']==1
    assert {r['chapter_id'] for r in references['passages']}=={right['id']}


def test_backup_restore_preserves_chapter_bindings_and_exact_manuscript_bytes(novel):
    from app.library.data import DataCenter
    client,registry,project,root,url=novel
    left,right=first_cards(client,url)
    draft=call(client,'POST',url+'/studio/drafts',201,json={'chapter_id':right['id'],'title':'旧稿'})
    original='\ufeff第一章\r\n\r\n声响。\n风过。\r\n'.encode('utf8')
    (root/draft['path']).write_bytes(original)
    imported=call(client,'POST',url+'/data/import-text',json={'chapter_id':right['id'],'content':'该卷的另一份稿。'})
    assert imported['chapter_id']==right['id'] and imported['storage_number']==2
    call(client,'POST',url+'/data/import-text',409,json={'chapter_id':right['id'],'chapter':1,'content':'错误混用'})
    data=DataCenter(registry,registry.engine/'test-backup-settings.json')
    record=data.backup(project,images=False,private_history=False)
    from pathlib import Path
    staged=data.stage(Path(record['path']).read_bytes())
    restored=data.restore(staged['token'],expected_hash=staged['sha256'])
    restored_root=registry.workspace(restored['project_id']).root
    restored_url='/api/projects/'+restored['project_id']
    assert (restored_root/draft['path']).read_bytes()==original
    assert (restored_root/'metadata/chapter-identities.json').read_bytes()==(root/'metadata/chapter-identities.json').read_bytes()
    matches=call(client,'GET',restored_url+'/chapter-identities/resolve',params={'path':draft['path']})
    assert matches['chapter_id']==right['id'] and matches['volume_id']==RIGHT
    assert data.restore(staged['token'],'history',project,expected_hash=staged['sha256'],chapter_id=right['id'])['imported_versions']==2
    assert (root/draft['path']).read_bytes()==original
