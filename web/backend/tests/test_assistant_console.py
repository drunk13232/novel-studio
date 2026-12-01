from types import SimpleNamespace
import pytest
from pydantic import ValidationError
from app.assistant.actions import Actions,TOOLS
from app.assistant.models import WritingTool,AssistantSettings
from app.assistant.local_commands import exact_action
from app.ai.controls import RequestControls
from app.errors import ConsoleError

def test_console_writing_tool_has_no_write_or_arbitrary_path():
    assert TOOLS['open_writing_tool'].level==1
    assert TOOLS['open_writing_tool'].scope=='project'
    for data in [{'tool':'shell'},{'tool':'director','path':'elsewhere'},{'tool':'director','approve':True}]:
        with pytest.raises(ValidationError):WritingTool.model_validate(data)

def test_exact_console_navigation_never_interprets_writing_as_local():
    assert exact_action('打开创作指挥台')==('open_writing_tool',{'tool':'director'})
    assert exact_action('帮我打开修订候选')==('open_writing_tool',{'tool':'candidates'})
    assert exact_action('打开创作指挥台，然后写一章') is None
    assert exact_action('不要打开参考范围') is None

def action_fixture():
    calls=[]
    a=Actions.__new__(Actions)
    def doc(project,path):
        assert project=='demo'
        if path!='chapters/chapter-2/draft.md':raise ConsoleError('Invalid manuscript',403)
        return {'path':path}
    a.registry=SimpleNamespace(get=lambda p:{'id':p})
    a.app=SimpleNamespace(state=SimpleNamespace(studio_tools=SimpleNamespace(doc=doc)))
    s=SimpleNamespace(project='demo',context=SimpleNamespace(path='chapters/chapter-2/draft.md'),front=lambda n,b:calls.append((n,b)) or {'ok':True,'panel':b.get('tool')})
    return a,s,calls

def test_console_open_uses_current_manuscript_and_real_frontend_receipt():
    a,s,calls=action_fixture()
    assert a.execute(s,'open_writing_tool',{'tool':'director'})=={'ok':True,'panel':'director'}
    assert calls==[('open_writing_tool',{'tool':'director','path':'chapters/chapter-2/draft.md'})]

@pytest.mark.parametrize('path',['','../other/secret.md','settings/canon-contract.yaml'])
def test_console_rejects_missing_or_non_manuscript_target(path):
    a,s,calls=action_fixture();s.context.path=path
    with pytest.raises(ConsoleError):a.execute(s,'open_writing_tool',{'tool':'director'})
    assert not calls

def test_review_uses_author_model_and_parameters_not_tool_model():
    a,s,calls=action_fixture()
    s.settings=AssistantSettings();s.persona='assistant';s.request_model='codex::selected'
    s.center=SimpleNamespace(settings=lambda *a:s.settings)
    s.ai_controls=RequestControls(model='codex::selected',parameters={'reasoning_effort':'low'})
    a.execute(s,'start_literary_review',{'path':s.context.path,'model':'other::model','ai_controls':{'model':'other::model','parameters':{'temperature':1.5}}})
    sent=calls[0][1]
    assert sent['model']=='codex::selected'
    assert sent['ai_controls']['model']=='codex::selected'
    assert sent['ai_controls']['parameters']=={'reasoning_effort':'low'}

def test_review_history_keeps_validated_pointer_not_tool_content(tmp_path):
    from app.assistant.conversations import Conversations
    storage=Conversations(tmp_path)
    review='review_'+'a'*32
    s=SimpleNamespace(settings=AssistantSettings(),chat_digest=None,ended=True,cancelled=False,pending=None,
      steps=[{'tool':'start_literary_review','status':'已完成','result':{'review_id':review,'private_text':'DO_NOT_COPY'}}],
      id='turn',chat_at='2026-11-07',instruction='Check chapter',output='Submitted',execution_task=None,
      chat_status='SUCCEEDED',provider=None,model=None,chat_project='demo',persona='assistant',chat_model='codex')
    storage.put(s)
    row=Conversations(tmp_path).page('demo','assistant','codex')['rows'][0]
    assert row['steps']==[{'tool':'start_literary_review','status':'已完成','review_id':review}]
    s.steps[0]['result']['review_id']='../../other/report'
    s.chat_digest=None;storage.put(s)
    assert 'review_id' not in storage.page('demo','assistant','codex')['rows'][0]['steps'][0]
