"""Focused guard tests. Semantic reports below are MOCK fixtures, not real AI evidence."""
import copy,json,asyncio
import httpx,pytest
from test_writing_assist import service,context,approve
from app.ai.controls import ControlSave,RequestControls
from app.ai.models import Model,Parameters,Provider,SettingsUpdate
from app.creative.state_bridge import Source,Stage,Commit,status,start,commit
from app.creative.writing import ConfirmReport,ContextChoice,FactReview
from app.tasks.router import core_workflow
from app.errors import ConsoleError

def prepared(service):
 s,p,root=service;c=context(service);path=c['choice']['path'];revision=c['choice']['revision'];w=core_workflow(s.registry.engine)
 reviews={}
 for kind in w.REVIEW_KINDS:
  rel=f'reviews/chapter-2/mock-{kind}.yaml';w.y.write(root/rel,{'body_sha256':revision,'result':'PASS','coverage':'SEMANTIC_REVIEW','reviewer':'MOCK_STRUCTURAL_FIXTURE_NOT_REAL_AI','reviewed_rules':['fixture guard'],'findings_resolved':True});reviews[kind]=rel
 witness=w.final_witness(root,path,2,reviews);w.y.write(root/'reviews/chapter-2/final.yaml',witness)
 from model import MEMORY_KEYS,ITEM,VIEW
 actor=c['packet']['pov'];item=copy.deepcopy(ITEM);item.update(name='隔离测试钥匙',holder=actor,status='已交还',writer_view=[{**VIEW,'text':'测试钥匙已经交还江予。','visibility':'PUBLIC','since_chapter':2,'story_time':'2041-10-03T19:20:00+08:00'}]);evidence='江予把信放进柜子。'
 observations={k:[] for k in MEMORY_KEYS};observations['operations']=[{'file':'items.yaml','pointer':'/items/FIXTURE_KEY','before':None,'after':item,'evidence':evidence}]
 extraction=w.extract(root,witness,observations);v=w.propose(root,witness,extraction,'chapter-2-fixture');w.y.write(root/'state/proposed/chapter-2-fixture.review.yaml',{'result':'PASS','coverage':'SEMANTIC_DIFF_REVIEW','reviewer':'MOCK_STRUCTURAL_FIXTURE_NOT_REAL_AI','proposal_sha256':w.digest(v),'verified_operations':['items.yaml/items/FIXTURE_KEY'],'extraction_complete':True});w.validate_proposal(root,v)
 return s,p,root,c,w,v

def test_confirmed_exact_diff_commit_and_next_context_item(service):
 s,p,root,c,w,v=prepared(service);st=status(s,p,c['choice']['path'],c['choice']['revision']);assert st['proposals'][0]['valid']
 b=Commit(path=c['choice']['path'],revision=c['choice']['revision'],proposal_id=v['proposal_id'],proposal_sha256=w.digest(v),base_sha256=v['base_sha256'])
 with pytest.raises(ConsoleError,match='明确确认'):commit(s,p,b)
 b.confirm=True;out=commit(s,p,b);assert out['action']=='COMMITTED' and out['workflow']['current_chapter']==2
 assert commit(s,p,b)['action']=='ALREADY_COMMITTED'
 path='chapters/chapter-3/draft.txt';(root/path).parent.mkdir(parents=True,exist_ok=True);(root/path).write_text('江予打开门。','utf8');doc=s.tools.doc(p,path)
 following=s.preview(p,ContextChoice(path=path,revision=doc['etag'],pov=c['packet']['pov']))
 assert '测试钥匙已经交还' in json.dumps(following['packet'],ensure_ascii=False)
 assert (root/'reviews/chapter-2/author-state-commit-chapter-2-fixture.json').is_file()

def test_commit_rejects_stale_body_changed_proposal_and_missing_review(service):
 s,p,root,c,w,v=prepared(service);b=Commit(path=c['choice']['path'],revision=c['choice']['revision'],proposal_id=v['proposal_id'],proposal_sha256='0'*64,base_sha256=v['base_sha256'],confirm=True)
 with pytest.raises(ConsoleError,match='确认对象'):commit(s,p,b)
 b.proposal_sha256=w.digest(v);(root/'state/proposed/chapter-2-fixture.review.yaml').unlink()
 with pytest.raises(ConsoleError):commit(s,p,b)
 assert w.load_state(root)['current-story-state.yaml']['project']['current_chapter']==1
 (root/c['choice']['path']).write_text('不同正文。','utf8')
 with pytest.raises(ConsoleError):commit(s,p,b)

def test_unconfirmed_fact_or_counterfactual_has_no_state_authority(service):
 s,p,root=service;c=context(service);w=core_workflow(s.registry.engine);before=w.digest(w.load_state(root))
 with pytest.raises(ConsoleError):start(s,p,Stage(path=c['choice']['path'],revision=c['choice']['revision'],stage='memory'))
 assert w.digest(w.load_state(root))==before
 assert status(s,p,c['choice']['path'],c['choice']['revision'])['proposals']==[]

@pytest.fixture
def state_model(service,monkeypatch):
 """The real compatibility adapter runs against a synthetic SDK transport."""
 from openai import OpenAI
 s,p,root=service
 models=['default-denied','global-checker','project-checker','explicit-checker']
 s.center.put(Provider(provider_id='route-fixture',display_name='MOCK stage routing',
  base_url='http://127.0.0.1:12345/v1',available_models=[
   Model(id=id,parameters=Parameters(streaming=False,timeout=15)) for id in models]))
 s.center.update(SettingsUpdate(default='route-fixture::default-denied',
  routes={'fact_extract':'route-fixture::global-checker'},
  projects={p:{'fact_extract':'route-fixture::project-checker'}}))
 s.center.put_controls(ControlSave(scope='global',value={'context':{'budget':120000}}))
 calls=[]
 failures=[]
 w=core_workflow(s.registry.engine)
 def handler(request):
  request_body=json.loads(request.content)
  call={'model':request_body['model'],'prompt':request_body['messages'][0]['content']}
  calls.append(call)
  if call['model']=='default-denied' or failures and failures[0]=='missing':
   if failures:failures.pop(0)
   return httpx.Response(404,json={'error':{'code':'model_not_found','message':'Missing model fixture'}})
  if failures and failures[0]=='timeout':
   failures.pop(0)
   raise httpx.ReadTimeout('fixture timeout',request=request)
  prompt=call['prompt']
  payload=json.JSONDecoder().raw_decode(prompt.split('\nINPUT:\n',1)[1])[0]
  if 'Perform the five actual semantic reviews' in prompt:
   result={'reviews':[{'kind':kind,'result':'PASS','reviewed_rules':['MOCK route fixture'],'findings':[]}
                      for kind in w.REVIEW_KINDS]}
  elif 'author_state_time' in payload:
   previous=w.load_state(root)['current-story-state.yaml']['project']['story_date']
   result={'operations':[{'file':'current-story-state.yaml','pointer':'/project/story_date',
           'before_json':json.dumps(previous),'after_json':json.dumps(payload['author_state_time']['value']),
           'evidence':'江予把信放进柜子。'}]}
  else:
   result={'result':'PASS','verified_operations':payload['operation_targets'],'extraction_complete':True,'findings':[]}
  filtered=bool(failures and failures[0]=='refused')
  if filtered:failures.pop(0)
  return httpx.Response(200,json={'id':'fixture','object':'chat.completion','created':1,
   'model':call['model']+'-served','choices':[{'index':0,'finish_reason':'content_filter' if filtered else 'stop',
   'message':{'role':'assistant','content':json.dumps(result,ensure_ascii=False)}}]})
 def client(provider,key,timeout):
  return OpenAI(api_key='LOCAL_TEST_KEY',base_url=provider.base_url,max_retries=0,
                http_client=httpx.Client(transport=httpx.MockTransport(handler)))
 monkeypatch.setattr('app.ai.provider.client',client)
 def reject_codex(adapter,prompt,emit,**kwargs):
  calls.append({'model':adapter.selected_ai['model'],'prompt':prompt})
  return {'status':'failed','error':'Unintended Codex selection in fixture','output':''}
 monkeypatch.setattr('app.codex.adapter.CodexAdapter.start_task',reject_codex)
 return calls,failures

def test_state_routes_freeze_configured_model_and_cover_workbuddy_handoff_and_local_commit(service,state_model):
 s,p,root=service;c=context(service);w=core_workflow(s.registry.engine);m=s.manager(p)
 path,revision=(c['choice'][key] for key in ('path','revision'))
 source={'path':path,'revision':revision}
 story_time='2041-10-03T19:30:00+08:00'
 initial=w.digest(w.load_state(root))
 calls,_=state_model
 async def check_stage(queued,stage):
  task=m.get(queued['id'])
  assert task.adapter.role=='CHECKER'
  assert task.request.options.read_only and task.private_text
  await asyncio.wait_for(task.runner,10)
  row=task.public()
  assert row['status']=='SUCCEEDED',row['error']
  assert row['result']['stage']==stage
  assert row['ai_metadata']['request_model']=='project-checker'
  assert row['ai_metadata']['observed_model']=='project-checker-served'
  assert row['ai_metadata']['provider_id']=='route-fixture'
  disk=json.loads((m.store.path(task.id)/'task.json').read_text('utf8'))
  assert disk['ai_metadata']['observed_model']=='project-checker-served'
  return row['result']
 async def run():
  async with m._serial:
   final=start(s,p,Stage(**source,stage='final'))
   old=s.center.settings()
   changed=old.model_copy(deep=True)
   changed.projects[p]['fact_extract']='route-fixture::global-checker'
   s.center.save(changed)
  await check_stage(final,'final')
  s.center.save(old)
  await check_stage(start(s,p,Stage(**source,stage='memory',story_time=story_time)),'memory')
  line='江予把信放进柜子。'
  observation={'category':'event','epistemic':'EXPLICIT','text':line,'quote':line,
               'actor':'','target':'','story_time':'','uncertainty':''}
  report,_=s.stage_workbuddy_facts(p,path,revision,[observation],[],'a'*64,lambda:None)
  report=s.facts(p,report['id'])
  report=s.review_facts(p,report['id'],FactReview(etag=report['etag'],items=[
   {'fact_id':'f0','decision':'accept','text':line,'epistemic':'EXPLICIT','location':0}]))
  memory=await check_stage(s.handoff(p,report['id'],ConfirmReport(
      etag=report['etag'],confirm=True,story_time=story_time)),'memory')
  assert 'AUTHOR_REVIEWED_NOT_STATE' in calls[-1]['prompt']
  proposal=memory['proposal_id']
  validated=await check_stage(start(s,p,Stage(**source,stage='validate',proposal_id=proposal)),'validate')
  assert validated['proposal_id']==proposal
  assert w.digest(w.load_state(root))==initial
  assert w.y.read(root/f'reviews/chapter-2/memory-{proposal}.yaml')['ai_metadata']['observed_model']=='project-checker-served'
  state=status(s,p,path,revision)
  reviewed=next(row for row in state['proposals'] if row['id']==proposal)
  committed=commit(s,p,Commit(**source,proposal_id=proposal,proposal_sha256=reviewed['proposal_sha256'],
                              base_sha256=reviewed['base_sha256'],confirm=True))
  assert committed['action']=='COMMITTED' and committed['workflow']['current_chapter']==2
  assert [call['model'] for call in calls]==['project-checker']*4
 asyncio.run(run())

@pytest.mark.parametrize(('failure','category'),[
 ('missing','MODEL_OR_ENDPOINT_NOT_FOUND'),('timeout','TIMEOUT'),('refused','INVALID_RESPONSE')])
def test_state_model_failure_writes_no_authority_and_explicit_retry_uses_that_model(service,state_model,failure,category):
 s,p,root=service;c=context(service);m=s.manager(p);w=core_workflow(s.registry.engine)
 source={key:c['choice'][key] for key in ('path','revision')}
 calls,failures=state_model
 failures.append(failure)
 before=w.digest(w.load_state(root))
 async def run():
  first=m.get(start(s,p,Stage(**source,stage='final'))['id'])
  await asyncio.wait_for(first.runner,10)
  assert first.status=='FAILED'
  assert first.error and first.public()['error_category']==category
  assert first.public()['ai_metadata']['request_model']=='project-checker'
  assert [call['model'] for call in calls]==['project-checker']
  assert not (root/'reviews/chapter-2/final.yaml').exists()
  assert not (root/'reviews/chapter-2/semantic-final-candidates.json').exists()
  assert not (root/'chapters/chapter-2/final.txt').exists()
  assert w.digest(w.load_state(root))==before
  retry=m.get(start(s,p,Stage(**source,stage='final',
                    ai_controls=RequestControls(model='route-fixture::explicit-checker')))['id'])
  await asyncio.wait_for(retry.runner,10)
  assert retry.status=='SUCCEEDED',retry.error
  assert retry.public()['ai_metadata']['observed_model']=='explicit-checker-served'
  assert [call['model'] for call in calls]==['project-checker','explicit-checker']
  assert first.public()['error_category']==category
  assert json.loads((m.store.path(first.id)/'task.json').read_text('utf8'))['error_category']==category
  assert w.digest(w.load_state(root))==before
 asyncio.run(run())

@pytest.mark.parametrize(('disabled','message'),[(True,'服务商已禁用'),(False,'模型已删除')])
def test_unavailable_state_route_is_rejected_before_enqueuing(service,state_model,disabled,message):
 s,p,root=service;c=context(service);m=s.manager(p)
 settings=s.center.settings();provider=settings.providers[0]
 if disabled:
  provider.enabled=False
 else:
  provider.available_models=[model for model in provider.available_models if model.id!='project-checker']
 s.center.save(settings)
 source={key:c['choice'][key] for key in ('path','revision')}
 async def run():
  with pytest.raises(ConsoleError,match=message):
   start(s,p,Stage(**source,stage='final'))
 asyncio.run(run())
 assert not m.tasks and not state_model[0]
 assert not (root/'reviews/chapter-2/final.yaml').exists()

def test_failed_memory_and_validate_leave_authoritative_state_and_retry_intact(service,state_model):
 s,p,root=service;c=context(service);m=s.manager(p);w=core_workflow(s.registry.engine)
 source={key:c['choice'][key] for key in ('path','revision')}
 time='2041-10-03T19:30:00+08:00'
 before=w.digest(w.load_state(root))
 calls,failures=state_model
 async def run_stage(stage,**values):
  task=m.get(start(s,p,Stage(**source,stage=stage,**values))['id'])
  await asyncio.wait_for(task.runner,10)
  return task
 async def run():
  assert (await run_stage('final')).status=='SUCCEEDED'
  final=(root/'reviews/chapter-2/final.yaml').read_bytes()
  failures.append('timeout')
  first=await run_stage('memory',story_time=time)
  assert first.status=='FAILED' and first.error_category=='TIMEOUT'
  assert not status(s,p,**source)['proposals']
  retried=await run_stage('memory',story_time=time)
  assert retried.status=='SUCCEEDED',retried.error
  id=retried.result['proposal_id']
  failures.append('missing')
  declined=await run_stage('validate',proposal_id=id)
  assert declined.status=='FAILED' and declined.error_category=='MODEL_OR_ENDPOINT_NOT_FOUND'
  row=status(s,p,**source)['proposals'][0]
  assert not row['valid'] and not row['committed']
  assert not (root/f'state/proposed/{id}.review.yaml').exists()
  assert not (root/f'state/proposed/{id}.validation.yaml').exists()
  b=Commit(**source,proposal_id=id,proposal_sha256=row['proposal_sha256'],
           base_sha256=row['base_sha256'],confirm=True)
  with pytest.raises(ConsoleError,match='未执行或已回滚'):
   commit(s,p,b)
  assert (root/'reviews/chapter-2/final.yaml').read_bytes()==final
  assert w.digest(w.load_state(root))==before
  assert len(calls)==4
 asyncio.run(run())

def test_inserted_chapter_commits_at_reading_order_and_locks_its_storage_slot(service,state_model):
 s,p,root=service;w=core_workflow(s.registry.engine);planner=s.tools.planning
 from app.domain.planning import ChapterCard,PlanAction
 from app.projects.service import write_yaml
 volume=planner.rows(p,'volume')[0]['id']
 original=planner.rows(p,'chapter')[0]
 original.update(number=2,order=2,volume=volume)
 write_yaml(root/f"outlines/chapters/{original['id']}.yaml",original)
 first=ChapterCard(id='chapter_'+'e'*32,number=1,order=1,volume=volume,title='前一章').model_dump()
 write_yaml(root/f"outlines/chapters/{first['id']}.yaml",first)
 before=planner.board(p)
 planner.manual(p,PlanAction(action='add',volume_id=volume,before_chapter_id=original['id'],
                            etags=before['etags'],confirm=True))
 index=planner.identities(p)
 inserted=next(c for c in index.chapters if c.chapter_id not in {first['id'],original['id']})
 assert inserted.storage_number==3 and inserted.reading_order==2
 path=f'{inserted.body_directory}/draft.txt'
 target=root/path;target.parent.mkdir(exist_ok=True)
 target.write_text('江予把信放进柜子。','utf8')
 ws=s.registry.workspace(p)
 revision=ws.content(path)['etag'];source={'path':path,'revision':revision}
 m=s.manager(p)
 async def run():
  for stage in ('final','memory','validate'):
   values={}
   if stage=='memory':values['story_time']='2041-10-03T19:30:00+08:00'
   if stage=='validate':values['proposal_id']=proposal_id
   task=m.get(start(s,p,Stage(**source,stage=stage,**values))['id'])
   await asyncio.wait_for(task.runner,10)
   assert task.status=='SUCCEEDED',task.error
   if stage=='memory':proposal_id=task.result['proposal_id']
  assert w.y.read(root/'reviews/chapter-3/final.yaml')['chapter']==2
  assert not (root/'reviews/chapter-2/final.yaml').exists()
  view=status(s,p,**source);proposal=view['proposals'][0]
  outcome=commit(s,p,Commit(**source,proposal_id=proposal_id,proposal_sha256=proposal['proposal_sha256'],
                            base_sha256=proposal['base_sha256'],confirm=True))
  assert outcome['workflow']['chapter_committed'] and outcome['workflow']['chapter']==2
  assert outcome['workflow']['storage_number']==3
 asyncio.run(run())
 previous=planner.identities(p).resolve(chapter_id=original['id'])
 previous_path=previous.canonical_body('draft')
 assert ws.content(previous_path)['editable'] and not ws.content(path)['editable']
 assert w.load_state(root)['current-story-state.yaml']['project']['current_chapter']==2
 from app.creative.narrative_memory import Query,inspect
 memory=inspect(s,p,Query(through_chapter=2,queries=['把信放进柜子']))
 assert any(hit['path']==path for hit in memory['evidence'])
 assert all(hit['path']!=previous_path for hit in memory['evidence'])

def test_local_compatible_provider_delegates_distinct_models_without_codex_impersonation(service):
 """MOCK protocol only: actual OpenAI SDK HTTP transport, synthetic responses."""
 from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
 import threading
 from app.ai.models import Provider,Model,Parameters
 from app.creative.director import Director,Create,Control,Plan,Step
 calls=[]
 plan=Plan(summary='本地协议夹具',steps=[Step(title='测试场景',instruction='保留合作边界。')],methods=['context'],method_application=['只用批准的参考包。'])
 class Handler(BaseHTTPRequestHandler):
  def log_message(self,*args):pass
  def do_POST(self):
   data=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(data)
   text=plan.model_dump_json() if data['model']=='fixture-planner' else '江予把门留着。'
   result={'id':'mock-response','object':'chat.completion','created':0,'model':data['model'],'choices':[{'index':0,'message':{'role':'assistant','content':text},'finish_reason':'stop'}],'usage':{'prompt_tokens':10,'completion_tokens':8,'total_tokens':18}}
   body=json.dumps(result).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
 s,p,root=service;c=context(service);approve(s,p,c)
 try:
  provider=Provider(provider_id='protocol-fixture',display_name='MOCK local transport',base_url=f'http://127.0.0.1:{server.server_port}/v1',available_models=[Model(id=id,parameters=Parameters(streaming=False,timeout=15)) for id in ['fixture-planner','fixture-writer']]);s.center.put(provider)
  d=Director(s,None)
  async def scenario():
   row=d.create(p,Create(path=c['choice']['path'],revision=c['choice']['revision'],context_id=c['id'],goal='协议检查，非真实模型质量。',mode='director',commander='protocol-fixture::fixture-planner',executor='protocol-fixture::fixture-writer',skills=['context']))
   for action in ['plan','run']:
    row=await d.control(p,row['id'],Control(etag=row['etag'],action=action,confirm_plan=True));await asyncio.wait_for(s.manager(p).get(row['active_task']).runner,30);row=d.get(p,row['id']);assert not row.get('last_error'),row.get('last_error')
   assert [v['model'] for v in calls]==['fixture-planner','fixture-writer']
   assert 'WriterView' in json.dumps(calls[1]) and row['draft']=='江予把门留着。'
   assert all(v['backend']=='llm' for v in row['usage'])
  asyncio.run(scenario())
 finally:server.shutdown();server.server_close();thread.join(2)

def test_explicit_proposal_id_does_not_depend_on_legacy_filename_discovery(service):
 s,p,root,c,w,v=prepared(service)
 from app.models.requests import TaskRequest,TaskOptions
 from app.tasks.router import TaskRouter
 v['proposal_id']='author-chosen-name';w.y.write(root/'state/proposed/author-chosen-name.yaml',v)
 router=TaskRouter(s.registry.workspace(p),s.registry.engine)
 prompt,read_only,_=router.build(TaskRequest(type='state_validate',chapter=2,options=TaskOptions(proposal_path='state/proposed/author-chosen-name.yaml')))
 assert 'author-chosen-name.yaml' in prompt
 with pytest.raises(ConsoleError,match='不属于选定章节'):router.build(TaskRequest(type='state_validate',chapter=3,options=TaskOptions(proposal_path='state/proposed/author-chosen-name.yaml')))

def test_state_array_append_rejects_negative_indices_without_source_mutation(service):
 s,p,root=service;w=core_workflow(s.registry.engine);initial=w.load_state(root);size=len(initial['timeline.yaml']['events']);old=copy.deepcopy(initial)
 row=copy.deepcopy(initial['timeline.yaml']['events'][0]);row['id']='FIXTURE_APPEND'
 updated=w.apply_operations(initial,[{'file':'timeline.yaml','pointer':'/events/'+str(size),'before':None,'after':row}])
 assert len(updated['timeline.yaml']['events'])==size+1 and initial==old
 with pytest.raises(ValueError):w.apply_operations(initial,[{'file':'timeline.yaml','pointer':'/events/-1','before':None,'after':row}])
 assert initial==old

def test_data_only_final_rejects_fabricated_semantic_evidence(service,monkeypatch):
 s,p,root=service;c=context(service)
 from app.creative.state_tasks import prepare
 class A:selected_ai={'backend':'MOCK_STRUCTURAL_FIXTURE_NOT_REAL_AI','model':'fixture'}
 monkeypatch.setattr('app.creative.state_tasks.adapter',lambda *a,**kw:A())
 captured={}
 class T:
  private_text=False
 def prepared(*args,**kw):captured.update(prompt=args[1],complete=args[5],kwargs=kw);return T()
 monkeypatch.setattr(s.manager(p),'prepared',prepared)
 prepare(s,p,c['choice']['path'],c['choice']['revision'],'final')
 assert 'novel-contract-checker' in captured['prompt'] and 'No tools' in captured['prompt']
 kinds=['contract','continuity','character','scene_plot','style']
 output={'reviews':[{'kind':k,'result':'PASS','reviewed_rules':['MOCK guard fixture'],'findings':[]} for k in kinds]}
 output['reviews'][0]['findings']=[{'priority':'STYLE ONLY','message':'mock','evidence':'不存在的原文'}]
 with pytest.raises(ConsoleError,match='引用不存在'):captured['complete'](json.dumps(output))
 assert not (root/'reviews/chapter-2/final.yaml').exists()

def test_memory_time_is_explicit_and_reviewed_observations_are_read_in_scope(service,monkeypatch):
 s,p,root,c,w,v=prepared(service)
 from app.creative.state_tasks import prepare
 from app.library.storage import write
 with pytest.raises(ConsoleError,match='作者明确填写'):prepare(s,p,c['choice']['path'],c['choice']['revision'],'memory')
 with pytest.raises(ConsoleError,match='不能早于'):prepare(s,p,c['choice']['path'],c['choice']['revision'],'memory',story_time='2041-10-02T01:00:00+08:00')
 class A:selected_ai={'backend':'MOCK_STRUCTURAL_FIXTURE_NOT_REAL_AI','model':'fixture'}
 monkeypatch.setattr('app.creative.state_tasks.adapter',lambda *a,**kw:A())
 captured={}
 class T:private_text=False
 def prepared_task(*args,**kw):captured['prompt']=args[1];return T()
 monkeypatch.setattr(s.manager(p),'prepared',prepared_task)
 rel='reviews/chapter-2/observations.json';write(root/rel,{'status':'AUTHOR_REVIEWED_NOT_STATE','facts':[]})
 prepare(s,p,c['choice']['path'],c['choice']['revision'],'memory',writing_report=rel,story_time='2041-10-03T19:30:00+08:00')
 assert 'EXPLICIT_AUTHOR_END_STATE_ANCHOR' in captured['prompt'] and 'AUTHOR_REVIEWED_NOT_STATE' in captured['prompt']
 assert 'locations.yaml /locations record keys' in captured['prompt']
 prepare(s,p,c['choice']['path'],c['choice']['revision'],'validate',proposal_id=v['proposal_id'])
 data=json.loads(captured['prompt'].rsplit('\nINPUT:\n',1)[-1])
 current=data['checker_view']['state']['current-story-state.yaml']
 assert data['engine_managed_after_values']=={
  'current-story-state.yaml/project/current_chapter':current['project']['current_chapter']+1,
  'current-story-state.yaml/revision':current['revision']+1,
 }

def test_committed_semantic_reports_cannot_be_overwritten(service):
 s,p,root,c,w,v=prepared(service)
 b=Commit(path=c['choice']['path'],revision=c['choice']['revision'],proposal_id=v['proposal_id'],proposal_sha256=w.digest(v),base_sha256=v['base_sha256'],confirm=True);commit(s,p,b)
 before={str(f):f.read_bytes() for f in (root/'reviews/chapter-2').rglob('*') if f.is_file()}
 with pytest.raises(ConsoleError,match='已提交'):start(s,p,Stage(path=c['choice']['path'],revision=c['choice']['revision'],stage='final'))
 from app.creative.state_tasks import prepare
 with pytest.raises(ConsoleError,match='已提交'):prepare(s,p,c['choice']['path'],c['choice']['revision'],'final')
 from app.tasks.router import TaskRouter
 availability=TaskRouter(s.registry.workspace(p),s.registry.engine).availability(2)
 assert not availability['final_check']['enabled'] and not availability['memory_extract']['enabled']
 assert before=={str(f):f.read_bytes() for f in (root/'reviews/chapter-2').rglob('*') if f.is_file()}
