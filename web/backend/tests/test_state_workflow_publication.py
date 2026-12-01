"""Formal manuscript and Final provenance through the application API.

Only the remote model transport is synthetic. The actual task, State, and
manuscript services operate on an isolated work of fiction.
"""
from hashlib import sha256
from io import BytesIO
import json
import shutil
from threading import Event
import time

from docx import Document
from fastapi.testclient import TestClient
import pytest

from app.config import Settings
from app.domain.characters import CharacterCanon
from app.domain.planning import Volume
from app.main import create_app
from app.projects.service import write_yaml
from app.tasks.router import core_workflow
from test_workflow_reliability import state_model
from test_writing_assist import ROOT
from tests.test_chapter_identity import LEFT, RIGHT, call, plan_action
from tests.test_projects import create


@pytest.fixture
def publication(tmp_path, monkeypatch):
    workspace = tmp_path / 'workspace'
    shutil.copytree(ROOT / 'desktop/preview-template', workspace)
    for relative in ('scripts', 'schemas'):
        shutil.copytree(ROOT / relative, workspace / relative, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns('__pycache__'))
    monkeypatch.setenv('NOVEL_WORKSPACE', str(workspace))
    monkeypatch.setenv('NOVEL_STUDIO_DATA', str(tmp_path / 'data/workspaces'))
    app = create_app(Settings(workspace=workspace))
    app.state.testing = True
    with TestClient(app) as client:
        client.headers['X-Novel-Request'] = client.get('/api/session').json()['request_token']
        project = create(client, title='成书与状态隔离作品')['id']
        root = app.state.registry.workspace(project).root
        write_yaml(root / f'outlines/volumes/{LEFT}.yaml', Volume(id=LEFT, number=1, title='北岸卷').model_dump())
        write_yaml(root / f'outlines/volumes/{RIGHT}.yaml', Volume(id=RIGHT, number=2, title='南岸卷').model_dump())
        url = '/api/projects/' + project
        for volume in (LEFT, LEFT, RIGHT):
            plan_action(client, url, action='add', volume_id=volume)
        cards = call(client, 'GET', url + '/planning')['chapters']
        assert [card['number'] for card in cards] == [1, 2, 1]
        yield client, app.state.writing_assist, project, root, url, cards


@pytest.fixture
def service(publication):
    _, writing, project, root, _, _ = publication
    return writing, project, root


def manuscript(client, url, card, body):
    doc = call(client, 'POST', url + '/studio/drafts', 201, json={'chapter_id': card['id']})
    doc = call(client, 'PUT', url + '/files/content',
               json={'path': doc['path'], 'etag': doc['etag'], 'content': body})
    return {'path': doc['path'], 'revision': doc['etag']}


def status(client, url, source):
    return call(client, 'GET', url + '/writing-assist/state-workflow', params=source)


def run_stage(client, url, source, stage, **options):
    started = call(client, 'POST', url + '/writing-assist/state-workflow/stage',
                   json={**source, 'stage': stage, **options})
    task = wait_task(client, url, started['id'])
    assert task['status'] == 'SUCCEEDED', task.get('error') or task
    return task['result']


def wait_task(client, url, task_id):
    task_url = f'{url}/tasks/{task_id}'
    until = time.monotonic() + 12
    while time.monotonic() < until:
        task = call(client, 'GET', task_url)
        if task['status'] not in {'QUEUED', 'PENDING', 'RUNNING'}:
            return task
        time.sleep(0.03)
    pytest.fail('State task did not finish: ' + task_id)


def prepare_commit(client, url, source, position):
    run_stage(client, url, source, 'final')
    memory = run_stage(client, url, source, 'memory', story_time=f'2041-10-0{position}T19:30:00+08:00')
    proposal_id = memory['proposal_id']
    run_stage(client, url, source, 'validate', proposal_id=proposal_id)
    pending = next(item for item in status(client, url, source)['proposals'] if item['id'] == proposal_id)
    assert pending['valid']
    return {
        **source, 'proposal_id': proposal_id, 'proposal_sha256': pending['proposal_sha256'],
        'base_sha256': pending['base_sha256'], 'confirm': True,
    }


def test_three_state_commits_are_the_default_source_of_txt_and_docx(publication, state_model, tmp_path):
    client, _, _, root, url, cards = publication
    bodies = ['江予把信放进柜子。' + suffix for suffix in ('北门留灯。', '纸条已经送达。', '南岸有人候船。')]
    sources = [manuscript(client, url, card, body) for card, body in zip(cards, bodies)]
    old_second = sources[1]
    second_revision = call(client, 'POST', url + '/studio/drafts', 201, json={
        'chapter_id': cards[1]['id'], 'source': old_second['path'], 'etag': old_second['revision']})
    bodies[1] += '作者选定了这份独立修订。'
    second_revision = call(client, 'PUT', url + '/files/content', json={
        'path': second_revision['path'], 'etag': second_revision['etag'], 'content': bodies[1]})
    sources[1] = {'path': second_revision['path'], 'revision': second_revision['etag']}
    for position, source in enumerate(sources, 1):
        confirmation = prepare_commit(client, url, source, position)
        committed = call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=confirmation)
        assert committed['action'] == 'COMMITTED' and committed['workflow']['current_chapter'] == position
        assert not call(client, 'GET', url + '/files/content', params={'path': source['path']})['editable']
    ledger = call(client, 'GET', url + '/files/content', params={'path': 'state/chapter-ledger.yaml'})
    assert all(sha256((root / source['path']).read_bytes()).hexdigest() in ledger['content'] for source in sources)

    catalog = call(client, 'GET', url + '/book')['chapters']
    assert [(r['id'], r['number'], r['status'], r['final']) for r in catalog] == [
        (cards[0]['id'], 1, 'FINAL', sources[0]['path']),
        (cards[1]['id'], 2, 'FINAL', sources[1]['path']),
        (cards[2]['id'], 1, 'FINAL', sources[2]['path']),
    ]
    assert [r['formal_version']['body_sha256'] for r in catalog] == [source['revision'] for source in sources]
    assert [r['formal_version']['state_revision'] for r in catalog] == [1, 2, 3]
    selection = {'cover': 'none'}
    preview = call(client, 'POST', url + '/book/preview', json=selection)
    assert preview['warnings'] == []
    assert [row['text'] for row in preview['chapters']] == bodies
    assert [row['volume_title'] for row in preview['chapters']] == ['北岸卷', '北岸卷', '南岸卷']
    for fmt in ('txt', 'docx'):
        receipt = call(client, 'POST', url + '/book/export', json={
            **selection, 'format': fmt, 'directory': str(tmp_path / 'exports'),
            'snapshot_sha256': preview['snapshot_sha256'],
        })
        response = client.get(receipt['download_url'])
        assert response.status_code == 200
        assert sha256(response.content).hexdigest() == receipt['sha256']
        assert receipt['snapshot_sha256'] == preview['snapshot_sha256']
        text = (response.content.decode('utf-8') if fmt == 'txt' else
                '\n'.join(p.text for p in Document(BytesIO(response.content)).paragraphs))
        positions = [text.rindex(token) for token in ('北岸卷', bodies[0], bodies[1], '南岸卷', bodies[2])]
        assert positions == sorted(positions)


def test_future_outline_edit_preserves_history_and_related_contract_requires_review(publication, state_model):
    client, _, _, root, url, cards = publication
    source = manuscript(client, url, cards[0], '江予把信放进柜子。北堤整夜关闭。')
    future = cards[2]
    marker = '后续章纲唯一目标字样 ABC619'
    plan_action(client, url, action='save', volume_id=RIGHT, chapter_id=future['id'],
                card={**future, 'chapter_goal': marker})
    contract_path = 'settings/canon-contract.yaml'
    character_path = 'characters/character_101.yaml'
    (root / 'characters').mkdir(exist_ok=True)
    character=CharacterCanon(id='character_101',name='江予',identity={'summary':'负责看守北堤。'}).model_dump()
    write_yaml(root / character_path, character)
    contract = {'schema_version': '0.1', 'hard': [
        {'id': 'gate_closed', 'statement': '北堤整夜关闭。', 'check': 'manual', 'writer_view': []}],
        'strong': [], 'soft': [], 'preferences': []}
    write_yaml(root / contract_path, contract)
    confirmation = prepare_commit(client, url, source, 1)
    committed = call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=confirmation)['workflow']
    assert committed['final']['valid']
    checks, _ = state_model
    model_prompt, = (check['prompt'] for check in checks if 'Perform the five actual semantic reviews' in check['prompt'])
    assert 'checker_view.writer_output is the full normalized BODY' in model_prompt
    checker = json.JSONDecoder().raw_decode(model_prompt.split('\nINPUT:\n', 1)[1])[0]['checker_view']
    assert marker not in json.dumps(checker, ensure_ascii=False)
    assert checker['writer_output'] == '江予把信放进柜子。北堤整夜关闭。'
    assert checker['canon']['hard'][0]['statement'] == '北堤整夜关闭。'

    plan_action(client, url, action='save', volume_id=RIGHT, chapter_id=future['id'],
                card={**future, 'chapter_goal': '后续章纲只改变灯火颜色。'})
    after_unrelated = status(client, url, source)
    assert after_unrelated['final']['valid']
    assert after_unrelated['final']['current_status'] == 'CURRENT'
    assert after_unrelated['final']['historical_status'] == 'VERIFIED'

    contract['hard'][0]['statement'] = '北堤在午夜打开。'
    write_yaml(root / contract_path, contract)
    after_related = status(client, url, source)
    assert after_related['final']['historical_status'] == 'VERIFIED'
    assert after_related['final']['current_status'] == 'REVIEW_REQUIRED'
    assert contract_path in after_related['final']['changed_sources']
    assert after_related['state_sha256'] == committed['state_sha256']

    frozen = call(client, 'GET', url + '/writing-assist/state-workflow/final-evidence', params=source)
    assert frozen['historical']['checker_input']['checker_view']['canon']['hard'][0]['statement'] == '北堤整夜关闭。'
    assert frozen['historical']['checker_input']['checker_view']['characters']['character_101']['identity']['summary'] == '负责看守北堤。'
    assert len(frozen['historical']['reports']) == 5
    assert frozen['current']['current_status'] == 'REVIEW_REQUIRED'
    assert frozen['current']['changed_sources'] == [contract_path]
    contract['hard'][0]['statement'] = '北堤整夜关闭。'
    write_yaml(root / contract_path, contract)
    character['identity']['summary']='调去看守南堤。'
    write_yaml(root / character_path, character)
    after_character = status(client, url, source)['final']
    assert after_character['historical_status'] == 'VERIFIED'
    assert after_character['current_status'] == 'REVIEW_REQUIRED' and after_character['changed_sources'] == [character_path]
    witness = frozen['historical']['witness']
    old_report = root / witness['reviews']['contract']['path']
    old_report.write_bytes(old_report.read_bytes() + b'\n# altered after commit\n')
    assert status(client, url, source)['final']['historical_status'] == 'DAMAGED'
    call(client, 'GET', url + '/writing-assist/state-workflow/final-evidence', 409, params=source)


def test_active_formal_and_working_revision_export_different_bytes(publication, state_model, tmp_path):
    client, _, _, root, url, cards = publication
    original = '江予把信放进柜子。有人在北门等他。'
    source = manuscript(client, url, cards[0], original)
    confirmation = prepare_commit(client, url, source, 1)
    workflow = call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=confirmation)['workflow']
    chapter_id = cards[0]['id']
    revision = call(client, 'POST', url + '/studio/drafts', 201,
                    json={'chapter_id': chapter_id, 'source': source['path'], 'etag': source['revision']})
    changed = '另存的工作稿把等待地点改为南门。'
    revision = call(client, 'PUT', url + '/files/content', json={
        'path': revision['path'], 'etag': revision['etag'], 'content': changed})
    catalog = next(row for row in call(client, 'GET', url + '/book')['chapters'] if row['id'] == chapter_id)
    choice = next(row['id'] for row in catalog['working_versions'] if row['path'] == revision['path'])
    formal = workflow['formal_version']['version_id']
    assert catalog['formal_version']['version_id'] == formal
    studio = next(row for row in call(client, 'GET', url + '/studio')['chapters'] if row['chapter_id'] == chapter_id)
    assert studio['final_path'] == source['path'] and studio['path'] == revision['path']
    assert studio['formal_version']['version_id'] == formal
    opts = {'chapters': [chapter_id], 'cover': 'none'}
    normal = call(client, 'POST', url + '/book/preview', json=opts)
    assert normal['chapters'][0]['text'] == original and normal['warnings'] == []
    trial = {**opts, 'versions': {chapter_id: choice}}
    call(client, 'POST', url + '/book/preview', 409, json=trial)
    trial['drafts'] = True
    preview = call(client, 'POST', url + '/book/preview', json=trial)
    assert preview['chapters'][0]['text'] == changed and preview['warnings']
    call(client, 'POST', url + '/book/preview', 409, json={
        'chapters': [cards[2]['id']], 'versions': {cards[2]['id']: formal}, 'cover': 'none'})
    call(client, 'PUT', url + '/files/content', json={
        'path': revision['path'], 'etag': revision['etag'], 'content': '试读确认后继续修改。'})
    error = call(client, 'POST', url + '/book/export', 409, json={
        **trial, 'directory': str(tmp_path / 'exports'), 'snapshot_sha256': preview['snapshot_sha256'],
        'confirm_warnings': True})
    assert error['code'] == 'BOOK_SNAPSHOT_STALE'
    assert not (tmp_path / 'exports').exists()

    # Simulate an external edit on the isolated live file, leaving the approved archive unchanged.
    (root / source['path']).write_text('外部程序误改了原文件。', encoding='utf-8')
    pinned = call(client, 'POST', url + '/book/preview', json={**opts, 'versions': {chapter_id: formal}})
    assert pinned['chapters'][0]['text'] == original
    assert pinned['snapshot_sha256'] == normal['snapshot_sha256']
    draft = manuscript(client, url, cards[1], '江予向码头走去。')
    context = call(client, 'POST', url + '/writing-assist/context', json=draft)
    earlier = next(item for item in context['sources'] if item['kind']=='chapter')
    assert earlier['revision'] == source['revision'] and original in earlier['text']
    assert 'STALE_SOURCE' not in context['warnings']


def test_failed_formal_commit_rolls_back_and_backup_restores_atomic_version(publication, state_model, monkeypatch):
    from pathlib import Path
    from app.library.data import DataCenter

    client, writing, project, root, url, cards = publication
    source = manuscript(client, url, cards[0], '江予把信放进柜子。这个版本必须可恢复。')
    confirmation = prepare_commit(client, url, source, 1)
    engine = core_workflow(writing.registry.engine)
    execute = engine.commit
    before = status(client, url, source)

    def interrupt_at_ledger(workspace, proposal, receipt):
        return execute(workspace, proposal, receipt, fail_after=len(engine.state_paths(workspace)))

    with monkeypatch.context() as patch:
        patch.setattr(engine, 'commit', interrupt_at_ledger)
        call(client, 'POST', url + '/writing-assist/state-workflow/commit', 409, json=confirmation)
    after = status(client, url, source)
    assert after['state_sha256'] == before['state_sha256'] and after['formal_version'] is None
    assert not (root / 'state/proposed/transaction.json').exists()
    accepted = call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=confirmation)
    retried = call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=confirmation)
    assert retried['action'] == 'ALREADY_COMMITTED'
    formal = accepted['workflow']['formal_version']
    assert retried['workflow']['formal_version'] == formal

    directory = writing.registry.engine / 'test-publication-settings.json'
    backups = DataCenter(writing.registry, directory)
    backup = backups.backup(project, images=False, private_history=False)
    staged = backups.stage(Path(backup['path']).read_bytes())
    restored = backups.restore(staged['token'], expected_hash=staged['sha256'])['project_id']
    assert restored != project
    restored_url = '/api/projects/' + restored
    opts = {'chapters': [cards[0]['id']], 'cover': 'none'}
    rebuilt = call(client, 'POST', restored_url + '/book/preview', json=opts)
    assert rebuilt['chapters'][0]['version_id'] == formal['version_id']
    assert rebuilt['chapters'][0]['document_revision'] == source['revision']
    assert status(client, restored_url, source)['final']['historical_status'] == 'VERIFIED'


def test_legacy_matching_commit_remains_readable_and_detects_wrong_bytes(publication, state_model):
    client, writing, _, root, url, cards = publication
    source = manuscript(client, url, cards[0], '江予把信放进柜子。旧版回执格式。')
    confirmation = prepare_commit(client, url, source, 1)
    call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=confirmation)
    engine = core_workflow(writing.registry.engine)
    ledger_file = root / 'state/chapter-ledger.yaml'
    proposal_file = root / 'state/proposed' / (confirmation['proposal_id'] + '.yaml')
    ledger, proposal = engine.y.read(ledger_file), engine.y.read(proposal_file)
    ledger['entries'][-1].pop('publication')
    final = proposal['final']
    for field in ('inputs', 'chapter_id', 'version_id'):
        final.pop(field)
    final['authority_sha256'] = engine.authority_digest(root)
    ledger['entries'][-1]['proposal_sha256'] = engine.digest(proposal)
    engine.y.write(proposal_file, proposal)
    engine.y.write(ledger_file, ledger)
    opts = {'chapters': [cards[0]['id']], 'cover': 'none'}
    frozen = call(client, 'POST', url + '/book/preview', json=opts)
    assert frozen['chapters'][0]['version_source'] == 'VERIFIED_LEGACY_COMMIT'
    assert frozen['chapters'][0]['document_revision'] == source['revision']
    history = status(client, url, source)['final']
    assert history['historical_status'] == 'VERIFIED' and history['current_status'] == 'UNKNOWN'

    (root / source['path']).write_text('与旧台账不一致的内容。', encoding='utf-8')
    rejected = call(client, 'POST', url + '/book/preview', 409, json=opts)
    assert rejected['code'] == 'FORMAL_VERSION_CONFLICT'


def test_final_does_not_publish_receipt_when_body_changes_during_model_call(publication, state_model, monkeypatch):
    from app.ai.provider import LLMProviderAdapter

    client, _, _, root, url, cards = publication
    source = manuscript(client, url, cards[0], '江予把信放进柜子。原审查对象。')
    started, release = Event(), Event()
    execute = LLMProviderAdapter.start_task

    def pause(adapter, prompt, emit, **kwargs):
        started.set()
        assert release.wait(8)
        return execute(adapter, prompt, emit, **kwargs)

    monkeypatch.setattr(LLMProviderAdapter, 'start_task', pause)
    task = call(client, 'POST', url + '/writing-assist/state-workflow/stage',
                json={**source, 'stage': 'final'})
    try:
        assert started.wait(8)
        saved = call(client, 'PUT', url + '/files/content', json={
            'path': source['path'], 'etag': source['revision'], 'content': '江予改变了主意。'})
    finally:
        release.set()
    outcome = wait_task(client, url, task['id'])
    assert outcome['status'] == 'FAILED' and '期间变化' in outcome['error']
    assert not (root / 'reviews/chapter-1/final.yaml').exists()
    workflow = status(client, url, {'path': saved['path'], 'revision': saved['etag']})
    assert not workflow['final']['present'] and workflow['current_chapter'] == 0
