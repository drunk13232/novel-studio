"""Historical revision through the real app, with a deterministic Checker transport."""
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys

import httpx
import pytest
from docx import Document
from fastapi.testclient import TestClient

from app.config import Settings
from app.domain.characters import CharacterCanon
from app.library.data import DataCenter
from app.main import create_app
from app.projects.service import write_yaml
from app.tasks.router import core_workflow
from model import CHARACTER, EVENT, FACT, FORESHADOW, ITEM, LOCATION, RECEIPT, RELATIONSHIP
from test_state_workflow_publication import (
    LEFT, RIGHT, call, manuscript, plan_action, prepare_commit, publication, service,
    state_model, wait_task,
)


BASE = '江予把信放进柜子。'
OLD = '江予把北闸的钥匙交给林汐。'
NEW = '江予把南闸的钥匙留在石龛。'
OLD_USE = '林汐用北闸钥匙开启闸门。'
NEW_USE = '林汐没有钥匙，只能等待江予。'
A, B = 'character_101', 'character_102'


def saved_revision(client, url, chapter, formal, text):
    row = call(client, 'POST', url + '/studio/drafts', 201, json={
        'chapter_id': chapter['id'], 'source': formal['path'], 'etag': formal['revision'],
    })
    document = call(client, 'PUT', url + '/files/content', json={
        'path': row['path'], 'etag': row['etag'], 'content': text,
    })
    return {'path': document['path'], 'revision': document['etag']}


@pytest.fixture
def harbor(publication, state_model, monkeypatch):
    from openai import OpenAI

    client, writer, _, root, url, _ = publication
    w = core_workflow(writer.registry.engine)
    for character, name in ((A, '江予'), (B, '林汐')):
        write_yaml(root / f'characters/{character}.yaml', CharacterCanon(id=character, name=name).model_dump())
        write_yaml(root / f'state/characters/{character}.yaml', {**deepcopy(CHARACTER), 'id': character, 'name': name})
    locations = {'locations': {id: {**deepcopy(LOCATION), 'name': name}
                               for id, name in (('N_GATE', '北闸'), ('S_GATE', '南闸'))}}
    write_yaml(root / 'state/locations.yaml', locations)
    for volume in (LEFT, RIGHT, RIGHT):
        plan_action(client, url, action='add', volume_id=volume)
    cards = call(client, 'GET', url + '/planning')['chapters']
    assert [c['number'] for c in cards] == [1, 2, 3, 1, 2, 3]
    for target, dependency, title in ((2, 1, '北闸开门'), (4, 2, '码头日记')):
        card = cards[target]
        plan_action(client, url, action='save', volume_id=LEFT if target < 3 else RIGHT, chapter_id=card['id'],
                    card={**card, 'title': title, 'depends_on': [cards[dependency]['id']]})
    plan_action(client, url, action='save', volume_id=LEFT, chapter_id=cards[1]['id'],
                card={**cards[1], 'title': '钥匙交接'})
    cards = call(client, 'GET', url + '/planning')['chapters']
    calls = []

    def respond(request):
        raw = json.loads(request.content)
        prompt = raw['messages'][0]['content']
        data = json.JSONDecoder().raw_decode(prompt.split('\nINPUT:\n', 1)[1])[0]
        chapter, view = data['chapter'], data['checker_view']
        body, state = view['writer_output'], view['state']
        old_key = state['items.yaml']['items'].get('GATE_KEY')
        if 'Perform the five actual semantic reviews' in prompt:
            failure = OLD_USE in body and (old_key or {}).get('holder') != B
            result = {'reviews': [{
                'kind': kind, 'result': 'FAIL' if failure and kind == 'continuity' else 'PASS',
                'reviewed_rules': ['合成传输检验与精确输入锚点'],
                'findings': [{'priority': 'MUST FIX', 'source': 'BODY', 'evidence': OLD_USE,
                              'message': '历史 State 没有把钥匙交给林汐。请核对钥匙取得过程。'}]
                            if failure and kind == 'continuity' else [],
            } for kind in w.REVIEW_KINDS]}
            stage = 'final'
        elif 'author_state_time' in data:
            as_of = data['author_state_time']['value']
            result = {'operations': []}

            def add(file, pointer, before, after, evidence):
                result['operations'].append({'file': file, 'pointer': pointer, 'before_json': json.dumps(before),
                                             'after_json': json.dumps(after), 'evidence': evidence})

            add('current-story-state.yaml', '/project/story_date',
                state['current-story-state.yaml']['project']['story_date'], as_of, BASE)
            if chapter == 2:
                north = OLD in body
                quote, gate, holder = (OLD, 'N_GATE', B) if north else (NEW, 'S_GATE', None)
                item = {**deepcopy(ITEM), 'name': '闸门钥匙', 'holder': holder, 'location': gate,
                        'status': '可开北闸' if north else '存于南闸'}
                add('items.yaml', '/items/GATE_KEY', None, item, quote)
                add(f'characters/{B}.yaml', '/status/location', None, gate, quote)
                if north:
                    add(f'characters/{B}.yaml', '/inventory', [], ['GATE_KEY'], quote)
                event = {**deepcopy(EVENT), 'id': 'DELIVERY', 'chapter': 2, 'story_time': as_of,
                         'location': gate, 'characters': [A, B] if north else [A],
                         'summary': quote, 'evidence': quote}
                add('timeline.yaml', '/events/0', None, event, quote)
                fact = {**deepcopy(FACT), 'canonical_truth': '钥匙的存放地点已经确定。',
                        'introduced_chapter': 2, 'known_by': [{**RECEIPT, 'character_id': B if north else A,
                            'acquired_chapter': 2, 'story_time': as_of, 'source_event': 'DELIVERY'}]}
                add('knowledge-state.yaml', '/facts/KEY_LOCATION', None, fact, quote)
                add(f'characters/{B if north else A}.yaml', '/knowledge/knows', [], ['KEY_LOCATION'], quote)
                add('relationships.yaml', '/relationships/LOCK_KEEPERS', None,
                    {**deepcopy(RELATIONSHIP), 'characters': [A, B], 'kind': '交托' if north else '尚未交托',
                     'last_updated_chapter': 2}, quote)
                add('foreshadowing.yaml', '/foreshadowing/GATE_SECRET', None,
                    {**deepcopy(FORESHADOW), 'title': '钥匙的去向', 'introduced_chapter': 2, 'setup': quote}, quote)
            if chapter == 3 and OLD_USE in body:
                add('items.yaml', '/items/GATE_KEY/status', '可开北闸', '北闸已打开', OLD_USE)
            stage = 'memory'
        else:
            result = {'result': 'PASS', 'verified_operations': data['operation_targets'],
                      'extraction_complete': True, 'findings': []}
            stage = 'validate'
        calls.append((chapter, stage, data))
        return httpx.Response(200, json={'id': 'historical-fixture', 'object': 'chat.completion',
            'created': 1, 'model': raw['model'] + '-deterministic', 'choices': [{'index': 0,
                'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': json.dumps(result, ensure_ascii=False)}}]})

    monkeypatch.setattr('app.ai.provider.client', lambda provider, key, timeout: OpenAI(
        api_key='LOCAL_FIXTURE', base_url=provider.base_url, max_retries=0,
        http_client=httpx.Client(transport=httpx.MockTransport(respond))))
    bodies = [BASE + part for part in ('谷仓降下帘子。', OLD, OLD_USE, '渡船收起缆绳。', '林汐把闸门的异响写进日记。', '远处的浪拍在石阶。')]
    sources = [manuscript(client, url, card, text) for card, text in zip(cards, bodies)]
    for i, source in enumerate(sources, 1):
        committed = call(client, 'POST', url + '/writing-assist/state-workflow/commit',
                         json=prepare_commit(client, url, source, i))
        assert committed['action'] == 'COMMITTED'
    calls.clear()
    yield client, writer, root, url, cards, bodies, sources, w, calls


def test_six_chapter_revision_previews_dependencies_rebuilds_and_activates(harbor, tmp_path, monkeypatch):
    client, writer, root, url, cards, bodies, sources, w, calls = harbor
    items = call(client, 'GET', url + '/knowledge')
    association = call(client, 'POST', url + '/knowledge/relations', json={
        'source_type': 'chapter', 'source_id': cards[5]['id'], 'target_type': 'chapter', 'target_id': cards[1]['id'],
        'relation_type': '钥匙修订影响后记', 'evidence': '作者记下第六章潮汐的先后关系。',
        'confirm': True, 'etag': items['associations']['etag'],
    })
    anchor = call(client, 'POST', url + '/knowledge/anchors', json={
        'path': sources[2]['path'], 'document_revision': sources[2]['revision'], 'start': len(BASE),
        'end': len(BASE + OLD_USE), 'selected_text': OLD_USE, 'target_type': 'item', 'target_id': 'GATE_KEY',
        'confirm': True, 'etag': '',
    })
    literature = call(client, 'GET', url + '/literary-core')
    call(client, 'POST', url + '/literary-core/records', json={
        'text': '潮汐与钥匙交接的因果需要复核。', 'details': {
            'kind': 'logic', 'title': '潮汐线', 'dependencies': [
                {'before': cards[1]['id'], 'after': cards[5]['id'], 'kind': 'causal', 'basis': '潮汐安排依赖作者记录的交接。'}]},
        'confirm': True, 'etag': literature['etag'],
    })

    before = w.load_state(root)
    original = call(client, 'POST', url + '/book/preview', json={'cover': 'none'})
    history = url + '/writing-assist/state-workflow/history'
    revision = saved_revision(client, url, cards[1], sources[1], BASE + NEW)
    session = call(client, 'POST', history + '/preview', json=revision)
    assert session['status'] == 'REVIEW' and not calls
    assert call(client, 'POST', history + '/preview', json=revision)['id'] == session['id']
    rows = {row['chapter']: row for row in session['chapters']}
    assert rows[1]['action'] == 'PRESERVED_PREFIX' and rows[1]['impact'] == 'UNRELATED'
    assert rows[3]['impact'] == 'POTENTIAL' and rows[5]['impact'] == 'POTENTIAL'
    assert any(e['kind'] == 'OUTLINE_DEPENDENCY' for e in rows[3]['evidence'])
    matched = next(e for e in rows[3]['evidence'] if e['kind'] == 'MANUSCRIPT_ANCHOR')
    assert (matched['quote'], matched['start'], matched['end'], matched['revision']) == (
        OLD_USE, anchor['start'], anchor['end'], sources[2]['revision'])
    assert any(e.get('link_id') == association['id'] for e in rows[6]['evidence'])
    assert any(e['kind'] == 'LITERARY_DEPENDENCY' for e in rows[6]['evidence'])
    assert {e['domain'] for e in rows[2]['evidence']} >= {
        'MANUSCRIPT', 'WORLD', 'CHARACTER', 'RELATIONSHIP', 'KNOWLEDGE', 'EVENT', 'FORESHADOWING'}
    base = f'{history}/{session["id"]}'

    def step(stage, replacement=None, outcome='SUCCEEDED'):
        current = call(client, 'GET', base)
        data = {'stage': stage, 'confirm': True}
        if stage == 'memory':
            data['story_time'] = current['next']['story_time']
        if replacement:
            data['source'] = replacement
        task = call(client, 'POST', base + '/stage', json=data)
        receipt = wait_task(client, url, task['id'])
        assert receipt['status'] == outcome, receipt.get('error') or receipt
        assert w.digest(w.load_state(root)) == w.digest(before)
        return call(client, 'GET', base)

    for stage in ('final', 'memory', 'validate'):
        session = step(stage)
    assert session['next']['chapter'] == 3
    assert session['chapters'][2]['impact'] == 'CONFIRMED_CONFLICT'
    assert any(row['pointer'] == '/items/GATE_KEY/status' for row in session['chapters'][2]['evidence'] if row['kind'] == 'PATCH_CONFLICT')
    failed = step('final', outcome='FAILED')
    assert failed['next']['review_failed'] and failed['next']['findings'][0]['evidence'] == OLD_USE
    replacement = saved_revision(client, url, cards[2], sources[2], BASE + NEW_USE)
    step('final', replacement=replacement)
    step('memory')
    session = step('validate')
    while session['status'] == 'REVIEW':
        session = step(session['next']['stage'])
    assert session['status'] == 'READY' and calls[0][0] == 2
    assert session['changes']['through_chapter'] == 6
    assert {'WORLD', 'EVENT', 'FORESHADOWING', 'RELATIONSHIP', 'KNOWLEDGE', 'CHARACTER'} <= {
        row['domain'] for row in session['changes']['rows']}
    assert all(c[0] != 1 for c in calls)
    assert call(client, 'POST', url + '/book/preview', json={'cover': 'none'})['snapshot_sha256'] == original['snapshot_sha256']
    approval = {'confirm': True, 'approval_sha256': session['approval_sha256']}
    call(client, 'POST', base + '/activate', 409, json={**approval, 'confirm': False})

    # State and formal text remain coherent with stale inputs and missing receipts.
    evidence_paths = [root / revision['path'], root / 'settings/canon-contract.yaml']
    change_bytes = [lambda original: original + '他又检查了一次。'.encode('utf-8'),
                    lambda original: original + b'\n# Canon changed after approval preview\n']
    for evidence_path, change in zip(evidence_paths, change_bytes):
        contents = evidence_path.read_bytes()
        try:
            evidence_path.write_bytes(change(contents))
            error = call(client, 'POST', base + '/activate', 409, json=approval)
            assert error['code'] == 'HISTORY_STALE'
            assert w.load_state(root) == before
        finally:
            evidence_path.write_bytes(contents)
    missing_id = before['chapter-ledger.yaml']['entries'][3]['proposal_id']
    missing = root / f'state/proposed/{missing_id}.yaml'
    disabled = missing.with_suffix('.isolated-test')
    missing.rename(disabled)
    try:
        missing_error = call(client, 'POST', history + '/preview', 409, json=revision)
        assert missing_error['code'] == 'HISTORY_EVIDENCE_UNAVAILABLE' and '第 4 章' in missing_error['detail']
        assert call(client, 'POST', url + '/book/preview', json={'cover': 'none'})['snapshot_sha256'] == original['snapshot_sha256']
    finally:
        disabled.rename(missing)

    # A late State failure restores every original YAML byte and never publishes the archive.
    raw_before = {key: (root / 'state' / key).read_bytes() for key in w.state_paths(root)}
    execute = w.replace_state
    with monkeypatch.context() as patch:
        patch.setattr(w, 'replace_state', lambda ws, updated, expected:
                      execute(ws, updated, expected, fail_after=len(w.state_paths(ws))))
        call(client, 'POST', base + '/activate', 409, json=approval)
    assert {key: (root / 'state' / key).read_bytes() for key in raw_before} == raw_before
    assert not (root / 'state/proposed/transaction.json').exists()
    call(client, 'POST', url + '/book/preview', 404, json={'edition_id': session['id'] + '-before'})

    # Kill an actual independent writer mid-install, then reopen the app and use the recovery API.
    with monkeypatch.context() as patch:
        patch.setattr(w, 'replace_state', crash_after_replacing_state_file)
        call(client, 'POST', base + '/activate', 409, json=approval)
    assert (root / 'state/proposed/transaction.json').is_file()
    with cold_client(writer) as cold:
        library = call(cold, 'GET', '/api/studio/library')
        project = next(row for row in library['projects'] if row['id'] == root.name)
        assert project['error_code'] == 'STATE_TRANSACTION_PENDING'
        assert call(cold, 'GET', url + '/data')['file_count'] > 0
        call(cold, 'POST', url + '/book/preview', 409, json={'cover': 'none'})
        blocked = call(cold, 'GET', url + '/writing-assist/state-workflow', 409, params=revision)
        assert blocked['code'] == 'STATE_TRANSACTION_PENDING'
        recovery = url + '/writing-assist/state-workflow/recovery'
        pending = call(cold, 'GET', recovery)['pending']
        assert pending['action'] == 'ROLL_BACK' and pending['state_revision'] == 6
        call(cold, 'POST', recovery, 409, json={'confirm': True, 'approval_sha256': '0' * 64})
        restore = {'confirm': True, 'approval_sha256': pending['sha256']}
        assert call(cold, 'POST', recovery, json=restore)['action'] == 'RECOVERED'
        assert call(cold, 'POST', recovery, json=restore)['action'] == 'ALREADY_RECOVERED'
        assert {key: (root / 'state' / key).read_bytes() for key in raw_before} == raw_before
        assert call(cold, 'POST', url + '/book/preview', json={'cover': 'none'})['snapshot_sha256'] == original['snapshot_sha256']
        assert call(cold, 'GET', base)['approval_sha256'] == session['approval_sha256']

    result = call(client, 'POST', base + '/activate', json=approval)
    assert result['action'] == 'ACTIVATED'
    assert call(client, 'POST', base + '/activate', json=approval)['action'] == 'ALREADY_ACTIVATED'
    after = w.load_state(root)
    assert after['chapter-ledger.yaml']['entries'][0] == before['chapter-ledger.yaml']['entries'][0]
    assert after['items.yaml']['items']['GATE_KEY']['location'] == 'S_GATE'
    assert after['knowledge-state.yaml']['facts']['KEY_LOCATION']['known_by'][0]['character_id'] == A
    assert after['timeline.yaml']['events'][0]['location'] == 'S_GATE'
    assert after['foreshadowing.yaml']['foreshadowing']['GATE_SECRET']['setup'] == NEW
    assert after['relationships.yaml']['relationships']['LOCK_KEEPERS']['kind'] == '尚未交托'
    assert after['current-story-state.yaml']['revision'] > before['current-story-state.yaml']['revision']
    latest = call(client, 'POST', url + '/book/preview', json={'cover': 'none'})
    assert [row['text'] for row in latest['chapters']] == [bodies[0], BASE + NEW, BASE + NEW_USE, *bodies[3:]]
    archived = call(client, 'POST', url + '/book/preview', json={'cover': 'none', 'edition_id': result['previous_edition_id']})
    assert [row['text'] for row in archived['chapters']] == bodies
    assert archived['edition_state_revision'] == 6
    for fmt in ('txt', 'docx'):
        output = call(client, 'POST', url + '/book/export', json={
            'cover': 'none', 'edition_id': result['previous_edition_id'], 'format': fmt,
            'directory': str(tmp_path / 'exports'), 'snapshot_sha256': archived['snapshot_sha256'],
        })
        receipt = client.get(output['download_url'])
        assert receipt.status_code == 200 and sha256(receipt.content).hexdigest() == output['sha256']
        text = receipt.content.decode('utf-8') if fmt == 'txt' else '\n'.join(
            para.text for para in Document(BytesIO(receipt.content)).paragraphs)
        assert all(body in text for body in bodies) and NEW not in text
    proof = f'{base}/evidence/{cards[1]["id"]}'
    old = call(client, 'GET', proof, params={'era': 'before'})
    new = call(client, 'GET', proof, params={'era': 'after'})
    assert old['proposal_id'] != new['proposal_id'] and len(new['reports']) == 5
    assert '-deterministic' in new['diff_review']['reviewer']
    with cold_client(writer) as cold:
        assert call(cold, 'GET', base)['status'] == 'ACTIVATED'
        assert call(cold, 'POST', url + '/book/preview', json={'cover': 'none'})['snapshot_sha256'] == latest['snapshot_sha256']
        for character, chapter, expected in ((A, 1, set()), (A, 2, {'KEY_LOCATION'}), (B, 6, set())):
            inspection = call(cold, 'POST', url + '/writing-assist/memory',
                              json={'through_chapter': chapter, 'character_id': character})
            assert inspection['audit']['history_status'] == 'VERIFIED_PROJECTION'
            assert {entry['fact_id'] for entry in inspection['knowledge']['known']} == expected

    data = DataCenter(writer.registry, writer.registry.engine / 'test-restore-history.json')
    backup = data.backup(root.name, images=False, private_history=False)
    staged = data.stage(Path(backup['path']).read_bytes())
    restored = data.restore(staged['token'], expected_hash=staged['sha256'])['project_id']
    copy_book = call(client, 'POST', '/api/projects/' + restored + '/book/preview',
                     json={'cover': 'none', 'edition_id': result['previous_edition_id']})
    assert restored != root.name and [row['text'] for row in copy_book['chapters']] == bodies

    # A next chapter committed against the new edition prevents destructive rollback.
    plan_action(client, url, action='add', volume_id=RIGHT)
    following = call(client, 'GET', url + '/planning')['chapters'][-1]
    draft = manuscript(client, url, following, BASE + '旧码头重新系上缆绳。')
    call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=prepare_commit(client, url, draft, 7))
    token = call(client, 'GET', base)['rollback_sha256']
    error = call(client, 'POST', base + '/revert', 409, json={'confirm': True, 'approval_sha256': token})
    assert error['code'] == 'HISTORY_DIVERGED'
    assert w.load_state(root)['current-story-state.yaml']['project']['current_chapter'] == 7


def cold_client(writer):
    from contextlib import contextmanager

    @contextmanager
    def open_cold():
        app = create_app(Settings(workspace=writer.registry.engine))
        app.state.testing = True
        with TestClient(app) as cold:
            cold.headers['X-Novel-Request'] = cold.get('/api/session').json()['request_token']
            yield cold

    return open_cold()


def crash_after_replacing_state_file(workspace, updated, expected):
    script = """
import json, os, sys
from pathlib import Path
import novel_workflow as w
real = os.replace
def crash(source, destination):
    real(source, destination)
    if Path(destination).name == 'current-story-state.yaml':
        os._exit(79)
w.os.replace = crash
w.replace_state(Path(sys.argv[1]), json.loads(sys.stdin.read()), sys.argv[2])
"""
    # The child interpreter starts without pytest's import paths.
    process = subprocess.run([sys.executable, '-c', script, str(Path(workspace).resolve()), expected],
                             cwd=Path(__file__).resolve().parents[3] / 'scripts',
                             input=json.dumps(updated, ensure_ascii=False).encode('utf-8'),
                             capture_output=True, timeout=15)
    assert process.returncode == 79, process.stderr
    raise OSError('Isolated State writer exited during the replacement')


def test_unchanged_review_scope_reuses_original_receipts_and_revert_checks_author_edits(harbor):
    client, _, root, url, cards, bodies, sources, w, calls = harbor
    before = w.load_state(root)
    history = url + '/writing-assist/state-workflow/history'
    review = saved_revision(client, url, cards[1], sources[1], bodies[1] + '江予清了清嗓子。')
    unrelated = saved_revision(client, url, cards[3], sources[3], bodies[3] + '一处独立试写。')
    plan_action(client, url, action='add', volume_id=RIGHT)
    future = call(client, 'GET', url + '/planning')['chapters'][-1]
    plan_action(client, url, action='save', volume_id=RIGHT, chapter_id=future['id'],
                card={**future, 'depends_on': [cards[1]['id']], 'title': '尚未提交的后记'})
    manuscript(client, url, future, BASE + '后记先留一段未定的正文。')
    session = call(client, 'POST', history + '/preview', json=review)
    upcoming = session['chapters'][-1]
    assert upcoming['chapter_id'] == future['id'] and upcoming['action'] == 'UNCOMMITTED'
    assert upcoming['impact'] == 'POTENTIAL' and upcoming['source']['revision']
    base = history + '/' + session['id']
    while session['status'] == 'REVIEW':
        next_ = session['next']
        options = {'stage': next_['stage'], 'confirm': True}
        if next_['stage'] == 'memory':
            options['story_time'] = next_['story_time']
        task = wait_task(client, url, call(client, 'POST', base + '/stage', json=options)['id'])
        assert task['status'] == 'SUCCEEDED', task.get('error')
        session = call(client, 'GET', base)
    assert session['status'] == 'READY'
    replayed = [row['chapter'] for row in session['chapters'] if row['action'] == 'REPLAYED']
    assert replayed == [4, 6] and all(chapter not in replayed for chapter, _, _ in calls)
    assert session['changes']['total'] == 0
    result = call(client, 'POST', base + '/activate', json={'confirm': True, 'approval_sha256': session['approval_sha256']})
    installed = w.load_state(root)
    for chapter in replayed:
        assert installed['chapter-ledger.yaml']['entries'][chapter - 1] == before['chapter-ledger.yaml']['entries'][chapter - 1]
    fingerprint = call(client, 'GET', base)['rollback_sha256']
    revert = {'confirm': True, 'approval_sha256': fingerprint}
    path = root / unrelated['path']
    original = path.read_bytes()
    edit = call(client, 'PUT', url + '/files/content', json={
        'path': unrelated['path'], 'etag': unrelated['revision'], 'content': '作者在生效后继续编辑。',
    })
    assert edit['etag'] != unrelated['revision']
    refusal = call(client, 'POST', base + '/revert', 409, json=revert)
    assert refusal['code'] == 'HISTORY_DIVERGED' and w.load_state(root) == installed
    path.write_bytes(original)
    assert call(client, 'POST', base + '/revert', json=revert)['action'] == 'REVERTED'
    assert call(client, 'POST', base + '/revert', json=revert)['action'] == 'ALREADY_REVERTED'
    restored = w.load_state(root)
    assert restored['chapter-ledger.yaml']['entries'] == before['chapter-ledger.yaml']['entries']
    assert restored['current-story-state.yaml']['revision'] > installed['current-story-state.yaml']['revision']
    default = call(client, 'POST', url + '/book/preview', json={'cover': 'none'})
    revised = call(client, 'POST', url + '/book/preview', json={'cover': 'none', 'edition_id': result['new_edition_id']})
    assert [row['text'] for row in default['chapters']] == bodies
    assert revised['chapters'][1]['text'].endswith('清了清嗓子。')
