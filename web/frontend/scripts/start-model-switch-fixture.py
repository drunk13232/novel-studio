"""Public demo plus an explicit local model stub; never reads personal data or calls a remote model."""
import argparse, asyncio, json, os, shutil, sys
from pathlib import Path
from threading import Timer,Thread

ROOT=Path(__file__).resolve().parents[3]
parser=argparse.ArgumentParser()
parser.add_argument('--directory',required=True)
parser.add_argument('--port',type=int,default=19478)
args=parser.parse_args()
directory=Path(args.directory).resolve()
if not directory.is_relative_to(ROOT/'desktop/build') or directory.exists():
    raise SystemExit('Use a new isolated directory under desktop/build')
directory.mkdir(parents=True)
workspace=directory/'workspace'
shutil.copytree(ROOT/'desktop/preview-template',workspace)
os.environ.update(NOVEL_WORKSPACE=str(workspace),NOVEL_STUDIO_HOME=str(directory/'app-data'),NOVEL_STUDIO_DATA=str(directory/'app-data/workspaces'),NOVEL_PORT=str(args.port),NOVEL_DEMO='1',CODEX_HOME=str(directory/'empty-codex'))
sys.path.insert(0,str(ROOT/'web/backend'));sys.path.insert(0,str(ROOT/'scripts'))
from app.config import Settings
from app.main import create_app
from app.ai.models import Provider,Model,Parameters,Secret
from fastapi import Request,FastAPI,HTTPException
app=create_app(Settings(workspace=workspace,port=args.port,static_dir=ROOT/'web/frontend/dist'))
stub=FastAPI()
project=next((workspace/'projects').glob('novel_*')).name
url='http://127.0.0.1:'+str(args.port)
ai=app.state.ai_center
for id,title,base,key in [('shared','共享 Key 测试接口','/v1','ISOLATED_SHARED_KEY'),('other','另一测试接口','/other-v1','ISOLATED_OTHER_KEY')]:
    ai.put(Provider(provider_id=id,display_name=title,base_url='http://127.0.0.1:'+str(args.port+1)+base,default_model='fixture-a',available_models=[Model(id='fixture-a',display_name='测试模型 A',capabilities={'tools':False,'reasoning':True,'temperature':True},reasoning_levels=['low','high'],parameters=Parameters(temperature=.2,streaming=False))]))
    ai.secret(id,Secret(key=key,session_only=True))
requests=[]

@stub.get('/v1/models')
@stub.get('/other-v1/models')
def models():
    return {'object':'list','data':[{'id':id,'object':'model','created':1,'owned_by':'isolated-fixture'} for id in ['fixture-a','fixture-b','fixture-c']]}

@stub.post('/v1/chat/completions')
@stub.post('/other-v1/chat/completions')
async def reply(request:Request):
    body=await request.json()
    other=request.url.path.startswith('/other-v1')
    expected='ISOLATED_OTHER_KEY' if other else 'ISOLATED_SHARED_KEY'
    requests.append({'model':body['model'],'provider':'other' if other else 'shared','key_matches':request.headers.get('authorization')=='Bearer '+expected,'parameters':{k:v for k,v in body.items() if k not in {'messages','tools'}},'has_prior_discussion':'HOLD_FIRST' in json.dumps(body.get('messages',[]))})
    if not requests[-1]['key_matches']:raise HTTPException(401,'Isolated fixture authentication mismatch')
    if len(requests)==1:await asyncio.sleep(2)
    return {'id':'chat-fixture','object':'chat.completion','created':1,'model':body['model'],'choices':[{'index':0,'message':{'role':'assistant','content':'仅本地测试回复：'+body['model']},'finish_reason':'stop'}],'usage':{'prompt_tokens':12,'completion_tokens':6,'total_tokens':18}}

@app.get('/api/test-model-requests')
def recorded():return {'requests':requests}

import uvicorn
server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=args.port,log_level='warning'))
stub_server=uvicorn.Server(uvicorn.Config(stub,host='127.0.0.1',port=args.port+1,log_level='warning'))
@app.post('/api/test-fixture-exit')
def stop():
    Timer(.3,lambda:setattr(server,'should_exit',True)).start()
    Timer(.3,lambda:setattr(stub_server,'should_exit',True)).start()
    return {'ok':True}

(directory/'config.json').write_text(json.dumps({'fixture':'public-demo-local-model-stub','project':project,'path':'chapters/chapter-2/draft.md','url':url,'root':str(directory)},ensure_ascii=False),'utf8')
print(str(directory/'config.json'),flush=True)
Thread(target=stub_server.run,daemon=True).start()
server.run()
