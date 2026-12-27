"""A rejected, exact-quoted attribution can be corrected without an edited manuscript."""
from copy import deepcopy
import json

import httpx
from openai import OpenAI

from model import ITEM
from test_historical_revision import A, B
from test_state_workflow_publication import call, manuscript, publication, service, state_model, wait_task
from app.domain.characters import CharacterCanon
from app.projects.service import write_yaml


QUOTE = '抽屉的木把手上露出一截蓝棉线。林禾探过手去，又停住了。'
END = '2041-10-01T19:30:00+08:00'


def test_author_replaces_an_attribution_and_a_diff_failure_without_touching_body(publication, state_model, monkeypatch):
    client, _, _, root, url, cards = publication
    for identity, name in ((A, '江予'), (B, '林禾')):
        write_yaml(root / f'characters/{identity}.yaml', CharacterCanon(id=identity, name=name).model_dump())
    source = manuscript(client, url, cards[0], QUOTE)
    item = {**deepcopy(ITEM), 'name': '蓝棉线', 'status': '挂在木把手上'}
    ledger_before = (root / 'state/chapter-ledger.yaml').read_bytes()
    body_before = (root / source['path']).read_bytes()
    requested = []

    def respond(request):
        raw = json.loads(request.content)
        prompt = raw['messages'][0]['content']
        data = json.JSONDecoder().raw_decode(prompt.split('\nINPUT:\n', 1)[1])[0]
        requested.append(data)
        if 'Perform the five actual semantic reviews' in prompt:
            result = {'reviews': [{'kind': kind, 'result': 'PASS', 'reviewed_rules': ['隔离语义传输']}
                                  for kind in ('contract', 'continuity', 'character', 'scene_plot', 'style')]}
        elif 'author_state_time' in data:
            previous = data['checker_view']['state']['current-story-state.yaml']['project']['story_date']
            result = {'operations': [{
                'file': 'current-story-state.yaml', 'pointer': '/project/story_date',
                'before_json': json.dumps(previous), 'after_json': json.dumps(END), 'evidence': QUOTE,
            }, {
                'file': 'items.yaml', 'pointer': '/items/BLUE_THREAD', 'before_json': 'null',
                'after_json': json.dumps({**item, 'status': '缠在林禾手上'}, ensure_ascii=False),
                'evidence': QUOTE,
            }]}
        else:
            corrected = data['proposal']['extraction']['operations'][1]['after'] == item
            result = {'result': 'PASS' if corrected else 'FAIL',
                      'verified_operations': data['operation_targets'] if corrected else [],
                      'extraction_complete': corrected,
                      'findings': [] if corrected else [{'priority': 'MUST FIX', 'message': '把手指木把手。', 'evidence': QUOTE}]}
        return httpx.Response(200, json={'id': 'author-correction-fixture', 'object': 'chat.completion',
            'created': 1, 'model': raw['model'], 'choices': [{'index': 0, 'finish_reason': 'stop',
                'message': {'role': 'assistant', 'content': json.dumps(result, ensure_ascii=False)}}]})

    monkeypatch.setattr('app.ai.provider.client', lambda provider, key, timeout: OpenAI(
        api_key='LOCAL_FIXTURE', base_url=provider.base_url, max_retries=0,
        http_client=httpx.Client(transport=httpx.MockTransport(respond))))

    workflow = url + '/writing-assist/state-workflow'

    def stage(name, **options):
        task = call(client, 'POST', workflow + '/stage', json={**source, 'stage': name, **options})
        return wait_task(client, url, task['id'])

    assert stage('final')['status'] == 'SUCCEEDED'
    memory = stage('memory', story_time=END)
    assert memory['status'] == 'SUCCEEDED', memory.get('error')
    original = memory['result']['proposal_id']
    assert stage('validate', proposal_id=original)['status'] == 'FAILED'
    rows = call(client, 'GET', workflow, params=source)['proposals']
    parent = next(row for row in rows if row['id'] == original)
    operations = deepcopy(parent['operations'])
    operations[1]['after'] = item
    correction = {**source, 'proposal_id': original, 'proposal_sha256': parent['proposal_sha256'],
                  'operations': operations, 'reason': '木把手属于抽屉，林禾没有触碰到棉线。'}
    corrected = call(client, 'POST', workflow + '/correction', json=correction)
    child = corrected['proposal_id']
    assert child != original
    assert call(client, 'POST', workflow + '/correction', json=correction) == corrected
    assert parent['review']['findings'][0]['evidence'] == QUOTE
    assert parent['review']['findings'][0]['message'] == '把手指木把手。'
    call(client, 'POST', workflow + '/correction', 409,
         json={**correction, 'proposal_sha256': '0' * 64})
    call(client, 'POST', workflow + '/correction', 422,
         json={**correction, 'operations': [{**operations[0], 'evidence': '正文没有这一句'}, operations[1]]})
    assert (root / source['path']).read_bytes() == body_before
    assert (root / 'state/chapter-ledger.yaml').read_bytes() == ledger_before
    rows = call(client, 'GET', workflow, params=source)['proposals']
    row = next(row for row in rows if row['id'] == child)
    receipt = {**source, 'proposal_id': child, 'proposal_sha256': row['proposal_sha256'],
               'base_sha256': row['base_sha256']}
    assert not row['valid']
    assert row['reason'] == '尚未生成状态 Diff 校验凭证，请先校验状态 Diff。'
    blocked = call(client, 'POST', workflow + '/commit', 409, json={**receipt, 'confirm': True})
    assert row['reason'] in blocked['detail']
    assert stage('validate', proposal_id=child)['status'] == 'SUCCEEDED'
    assert requested[-1]['proposal']['author_correction']['parent_proposal_sha256'] == parent['proposal_sha256']
    assert (root / 'state/chapter-ledger.yaml').read_bytes() == ledger_before
    call(client, 'POST', workflow + '/commit', 409, json={**receipt, 'confirm': False})
    committed = call(client, 'POST', workflow + '/commit', json={**receipt, 'confirm': True})
    assert committed['action'] == 'COMMITTED'
    assert call(client, 'POST', workflow + '/commit', json={**receipt, 'confirm': True})['action'] == 'ALREADY_COMMITTED'
    assert (root / source['path']).read_bytes() == body_before
