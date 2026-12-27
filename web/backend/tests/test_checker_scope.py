"""Review projection and complete archived State through the normal Final endpoint."""
from copy import deepcopy
import json

from model import ITEM
from app.projects.service import write_yaml
from test_state_workflow_publication import (
    RIGHT, call, manuscript, plan_action, prepare_commit, publication, run_stage, service, state_model,
)


def test_scoped_final_archives_full_baseline_and_refuses_missing_dependency(publication, state_model, monkeypatch):
    client, _, _, root, url, cards = publication
    card = cards[2]
    plan_action(client, url, action='save', volume_id=RIGHT, chapter_id=card['id'],
                card={**card, 'depends_on': [cards[0]['id']]})
    for number, prior in enumerate(cards[:2], 1):
        source = manuscript(client, url, prior, f'江予把信放进柜子。保存第 {number} 份原始纸条。')
        call(client, 'POST', url + '/writing-assist/state-workflow/commit',
             json=prepare_commit(client, url, source, number))
    current = manuscript(client, url, card, '江予把信放进柜子。她开始核对纸条。')
    monkeypatch.setattr('app.creative.checker_scope.STATE_INLINE_LIMIT', 0)
    result = run_stage(client, url, current, 'final')
    assert result['checker_coverage']['mode'] == 'SCOPED_STATE'
    assert result['checker_coverage']['prior_chapter_count'] == 2
    sent = json.JSONDecoder().raw_decode(state_model[0][-1]['prompt'].split('\nINPUT:\n', 1)[1])[0]
    assert sent['prior_manuscript_evidence'][0]['chapter_id'] == cards[0]['id']
    assert '保存第 1 份原始纸条' in json.dumps(sent['prior_manuscript_evidence'], ensure_ascii=False)
    report = call(client, 'GET', url + '/writing-assist/state-workflow/final-evidence', params=current)
    saved = report['historical']['checker_input']
    assert len(saved['checker_view']['state']['chapter-ledger.yaml']['entries']) == 2
    assert saved['model_scope']['coverage'] == result['checker_coverage']
    assert saved['model_scope']['prompt_characters'] > len(current['path'])
    version = sent['prior_manuscript_evidence'][0]['version_id']
    evidence = root / 'history' / 'revisions' / version / 'content.txt'
    renamed = evidence.with_suffix('.isolated-absent')
    count = len(state_model[0])
    evidence.rename(renamed)
    try:
        rejected = call(client, 'POST', url + '/writing-assist/state-workflow/stage', 409,
                        json={**current, 'stage': 'final'})
        assert rejected['code'] == 'CHECKER_EVIDENCE_UNAVAILABLE'
        assert rejected['params']['chapter_id'] == cards[0]['id']
        assert len(state_model[0]) == count
    finally:
        renamed.rename(evidence)


def test_multibyte_baseline_uses_the_budget_estimator(publication, state_model):
    client, _, _, root, url, cards = publication
    extra='远处未用的背景记录' * 1250
    assert len(extra)<32000<len(extra.encode('utf8'))
    write_yaml(root/'state/items.yaml',{'items':{'UNRELATED':{
        **deepcopy(ITEM),'name':'档案背景资料','status':extra,
    }}})
    current=manuscript(client,url,cards[0],'江予把信放进柜子。')
    result=run_stage(client,url,current,'final')
    assert result['checker_coverage']['mode']=='SCOPED_STATE'
    sent=json.JSONDecoder().raw_decode(state_model[0][-1]['prompt'].split('\nINPUT:\n',1)[1])[0]
    assert 'UNRELATED' not in sent['checker_view']['state']['items.yaml']['items']
    receipt=call(client,'GET',url+'/writing-assist/state-workflow/final-evidence',params=current)
    assert receipt['historical']['checker_input']['checker_view']['state']['items.yaml']['items']['UNRELATED']['status']==extra
