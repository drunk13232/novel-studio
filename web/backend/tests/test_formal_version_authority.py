
"""Authority-bound planning and manuscript behavior through the application API."""
import json
from threading import Event

import httpx
from openai import OpenAI
import pytest

from test_state_workflow_publication import manuscript, prepare_commit, publication, service, state_model, wait_task
from test_historical_revision import cold_client
from tests.test_chapter_identity import LEFT, RIGHT, call, plan_action


def committed(client, url, card, number, text):
    source = manuscript(client, url, card, '江予把信放进柜子。' + text)
    receipt = prepare_commit(client, url, source, number)
    call(client, 'POST', url + '/writing-assist/state-workflow/commit', json=receipt)
    return source


def revised(client, url, card, source, text):
    draft = call(client, 'POST', url + '/studio/drafts', 201, json={
        'chapter_id': card['id'], 'source': source['path'], 'etag': source['revision'],
    })
    doc = call(client, 'PUT', url + '/files/content', json={
        'path': draft['path'], 'etag': draft['etag'], 'content': '江予把信放进柜子。' + text,
    })
    return {'path': doc['path'], 'revision': doc['etag']}


def book(client, url):
    return call(client, 'POST', url + '/book/preview', json={'cover': 'none'})


def signature(value):
    return [(row['id'], row['volume'], row['volume_title'], row['number'], row['title'],
             row['document_revision']) for row in value['chapters']]


@pytest.mark.parametrize('action', ['move', 'add', 'reorder', 'delete', 'save'])
def test_planning_preserves_formal_prefix_before_any_write(publication, state_model, action):
    client, _, _, root, url, cards = publication
    first = committed(client, url, cards[0], 1, '北岸开场。')
    second = committed(client, url, cards[1], 2, '北岸关门。')
    if action == 'delete':
        committed(client, url, cards[2], 3, '南岸有人候船。')
        plan_action(client, url, action='add', volume_id=RIGHT)
        third_card = call(client, 'GET', url + '/planning')['chapters'][-1]
    else:
        third_card = cards[2]
    next_source = manuscript(client, url, third_card, '江予把信放进柜子。等潮水回落。')
    author_revision = revised(client, url, cards[0], first, '开场改看门。他听见窗外脚步。')
    history_url = url + '/writing-assist/state-workflow/history/preview'
    assert call(client, 'POST', history_url, json=author_revision)['status'] == 'REVIEW'
    before_plan = call(client, 'GET', url + '/planning')
    before_book = signature(book(client, url))
    before_state = (root / 'state/chapter-ledger.yaml').read_bytes()
    before_binding = (root / 'metadata/chapter-identities.json').read_bytes()
    before_bodies = {s['path']: (root / s['path']).read_bytes() for s in (first, second, next_source)}
    changes = {
        'move': {'volume_id': LEFT, 'chapter_id': cards[1]['id'], 'target_volume': RIGHT},
        'add': {'volume_id': LEFT, 'before_chapter_id': cards[0]['id']},
        'reorder': {'volume_id': LEFT, 'chapter_ids': [cards[1]['id'], cards[0]['id']]},
        'delete': {'volume_id': RIGHT, 'chapter_id': cards[2]['id']},
        'save': {'volume_id': LEFT, 'chapter_id': cards[0]['id'], 'card': {**cards[0], 'title': '换了标题'}},
    }[action]
    refused = call(client, 'POST', url + '/planning/actions', 409, json={
        **changes, 'action': action, 'confirm': True, 'confirm_written': True, 'etags': before_plan['etags'],
    })
    assert refused['code'] == 'FORMAL_LAYOUT_CONFLICT'
    assert refused['params']['chapter_id'] in {row[0] for row in before_book}
    assert signature(book(client, url)) == before_book
    assert call(client, 'GET', url + '/planning')['etags'] == before_plan['etags']
    assert (root / 'state/chapter-ledger.yaml').read_bytes() == before_state
    assert (root / 'metadata/chapter-identities.json').read_bytes() == before_binding
    assert all((root / rel).read_bytes() == old for rel, old in before_bodies.items())
    scheduled = call(client, 'POST', url + '/writing-assist/state-workflow/stage',
                     json={**next_source, 'stage': 'final'})
    assert wait_task(client, url, scheduled['id'])['status'] == 'SUCCEEDED'
    assert call(client, 'POST', history_url, json=author_revision)['status'] == 'REVIEW'


def transport(request):
    raw = json.loads(request.content)
    prompt = raw['messages'][0]['content']
    data = json.JSONDecoder().raw_decode(prompt.split('\nINPUT:\n', 1)[1])[0]
    if 'Perform the five actual semantic reviews' in prompt:
        result = {'reviews': [{'kind': kind, 'result': 'PASS', 'reviewed_rules': ['isolated transport']}
                              for kind in ('contract', 'continuity', 'character', 'scene_plot', 'style')]}
    elif 'author_state_time' in data:
        previous = data['checker_view']['state']['current-story-state.yaml']['project']['story_date']
        result = {'operations': [{'file': 'current-story-state.yaml', 'pointer': '/project/story_date',
                                 'before_json': json.dumps(previous),
                                 'after_json': json.dumps(data['author_state_time']['value']),
                                 'evidence': '江予把信放进柜子。'}]}
    else:
        result = {'result': 'PASS', 'verified_operations': data['operation_targets'], 'extraction_complete': True}
    return httpx.Response(200, json={
        'id': 'current-version-transport', 'object': 'chat.completion', 'created': 1, 'model': raw['model'],
        'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant',
                                                                   'content': json.dumps(result)}}],
    })


def test_writer_and_keyword_search_follow_the_active_manuscript(publication, state_model, monkeypatch):
    client, writer, _, _, url, cards = publication
    old = '手抄水尺页记录五点四十分。'
    new = '手抄水尺页记录六点十分。'
    original = committed(client, url, cards[0], 1, old)
    following = manuscript(client, url, cards[1], '林汐把手贴在门上，等江予回来。')
    chosen = revised(client, url, cards[0], original, new)
    def visible(api=client):
        packet = call(api, 'POST', url + '/writing-assist/context',
                      json={**following, 'queries': ['手抄水尺页']})['packet']
        return [row for row in packet['sources'] if row['kind'] == 'chapter']
    assert any(old in row['text'] for row in visible())
    monkeypatch.setattr('app.ai.provider.client', lambda provider, key, timeout: OpenAI(
        api_key='LOCAL_FIXTURE', base_url=provider.base_url, max_retries=0,
        http_client=httpx.Client(transport=httpx.MockTransport(transport))))
    base = url + '/writing-assist/state-workflow/history'
    started = call(client, 'POST', base + '/preview', json=chosen)
    work = base + '/' + started['id']
    for stage in ('final', 'memory', 'validate'):
        if stage == 'validate':
            pending = call(client, 'GET', work)['next']['proposal']
            corrected = call(client, 'POST', work + '/correction', json={
                **chosen, 'proposal_id': pending['id'], 'proposal_sha256': pending['proposal_sha256'],
                'operations': pending['operations'], 'observations': pending['observations'],
                'reason': '隔离样本作者核对原稿的时间锚点。',
            })
            assert call(client, 'GET', work)['next']['proposal']['id'] == corrected['proposal_id']
        started = call(client, 'POST', work + '/stage', json={
            'stage': stage, 'confirm': True, 'story_time': '2041-10-01T19:30:00+08:00' if stage == 'memory' else '',
        })
        row = wait_task(client, url, started['id'])
        assert row['status'] == 'SUCCEEDED', row.get('error')
    ready = call(client, 'GET', work)
    call(client, 'POST', work + '/activate', json={'approval_sha256': ready['approval_sha256'], 'confirm': True})

    assert new in book(client, url)['chapters'][0]['text']
    sources = visible()
    assert len(sources) == 1 and old not in sources[0]['text'] and new in sources[0]['text']
    assert sources[0]['path'] == chosen['path'] and sources[0]['revision'] == chosen['revision']
    indexed = call(client, 'GET', url + '/studio-tools/search', params={'q': '手抄水尺页'})
    assert {hit['path'] for hit in indexed} == {chosen['path']}
    assert indexed[0]['version_source'] == 'STATE_COMMIT'
    with cold_client(writer) as cold:
        assert visible(cold) == sources
        indexed = call(cold, 'GET', url + '/studio-tools/search', params={'q': '手抄水尺页'})
        assert {hit['revision'] for hit in indexed} == {chosen['revision']}
    selected = call(client, 'POST', url + '/writing-assist/context',
                    json={**following, 'previous_paths': [original['path']]})['packet']['sources']
    historical = next(row for row in selected if row['kind'] == 'chapter' and old in row['text'])
    assert historical['basis'] == 'AUTHOR_SELECTED_HISTORICAL_NOT_ACTOR_KNOWLEDGE'

    active = call(client, 'GET', work)
    call(client, 'POST', work + '/revert', json={'approval_sha256': active['rollback_sha256'], 'confirm': True})
    again = visible()
    assert len(again) == 1 and old in again[0]['text'] and new not in again[0]['text']
    assert again[0]['path'] == original['path'] and again[0]['revision'] == original['revision']


def test_missing_card_uses_the_sealed_bibliographic_catalog(publication, state_model):
    client, _, _, root, url, cards = publication
    for position, card in enumerate(cards, 1):
        committed(client, url, card, position, f'隔离样本第 {position} 处。')
    before = signature(book(client, url))
    assert before[0][3] == before[2][3] == 1
    assert before[0][1:3] != before[2][1:3]
    card_file = root / 'outlines' / 'chapters' / (cards[2]['id'] + '.yaml')
    removed = card_file.with_suffix('.isolated-test')
    card_file.rename(removed)
    try:
        assert signature(book(client, url)) == before
    finally:
        removed.rename(card_file)


def test_inflight_history_stage_does_not_reuse_a_different_manuscript(publication, state_model, monkeypatch):
    client, _, _, root, url, cards = publication
    first = committed(client, url, cards[0], 1, '第一份原稿。')
    second = committed(client, url, cards[1], 2, '第二份原稿。')
    selected = revised(client, url, cards[0], first, '第一章改写。')
    downstream = revised(client, url, cards[1], second, '第二章独立改写。')
    entered = Event()
    resume = Event()

    def transport_held(request):
        if downstream['path'] in json.loads(request.content)['messages'][0]['content']:
            entered.set()
            assert resume.wait(12)
        return transport(request)

    monkeypatch.setattr('app.ai.provider.client', lambda provider, key, timeout: OpenAI(
        api_key='LOCAL_FIXTURE', base_url=provider.base_url, max_retries=0,
        http_client=httpx.Client(transport=httpx.MockTransport(transport_held))))
    base = url + '/writing-assist/state-workflow/history'
    work = base + '/' + call(client, 'POST', base + '/preview', json=selected)['id']
    for stage in ('final', 'memory', 'validate'):
        started = call(client, 'POST', work + '/stage', json={
            'stage': stage, 'confirm': True, 'story_time': '2041-10-01T20:00:00+08:00' if stage == 'memory' else '',
        })
        assert wait_task(client, url, started['id'])['status'] == 'SUCCEEDED'
    assert call(client, 'GET', work)['next']['chapter'] == 2
    before = (root / 'state/chapter-ledger.yaml').read_bytes()
    request = {'stage': 'final', 'confirm': True, 'source': downstream}
    job = call(client, 'POST', work + '/stage', json=request)
    try:
        assert entered.wait(8)
        assert call(client, 'POST', work + '/stage', json=request)['id'] == job['id']
        conflict = call(client, 'POST', work + '/stage', 409,
                        json={'stage': 'final', 'confirm': True, 'use_original': True})
        assert conflict['code'] == 'HISTORY_STAGE_REQUEST_CONFLICT'
        assert (root / 'state/chapter-ledger.yaml').read_bytes() == before
    finally:
        resume.set()
    assert wait_task(client, url, job['id'])['status'] == 'SUCCEEDED'
