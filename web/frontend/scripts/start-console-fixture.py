"""Isolated public-demo console integration server; never loads user projects."""
import os,sys,json,shutil,tempfile
from pathlib import Path
from threading import Timer
import argparse
ROOT=Path(__file__).resolve().parents[3]
parser=argparse.ArgumentParser()
parser.add_argument('--port',type=int,default=19477)
parser.add_argument('--name',default='fixture')
args=parser.parse_args()
assert 1024<=args.port<=65535
import re
assert re.fullmatch(r'fixture(?:-[a-z0-9]+)*',args.name)
A=Path(tempfile.gettempdir())/'novel-console-2254'/args.name
if A.exists():raise SystemExit('Use a new fixture; existing evidence is preserved')
W=A/'workspace';A.mkdir(parents=True)
shutil.copytree(ROOT/'desktop/preview-template',W)
os.environ.update(NOVEL_WORKSPACE=str(W),NOVEL_STUDIO_HOME=str(A/'app-data'),NOVEL_STUDIO_DATA=str(A/'app-data/workspaces'),NOVEL_PORT=str(args.port),NOVEL_DEMO='1',CODEX_HOME=str(A/'empty-codex'))
sys.path.insert(0,str(ROOT/'web/backend'));sys.path.insert(0,str(ROOT/'scripts'))
from app.config import Settings
from app.main import create_app
app=create_app(Settings(workspace=W,port=args.port,static_dir=ROOT/'web/frontend/dist'))
p=next((W/'projects').glob('novel_*')).name
path='chapters/chapter-2/draft.md';source=W/'projects'/p/path
source.write_text('第2章 海边的试写\n\n这是一段隔离测试文字，，只用于检查控制台。\n','utf8')
(A/'config.json').write_text(json.dumps({'fixture':'public-demo-only','project':p,'path':path,'url':'http://127.0.0.1:'+str(args.port),'root':str(A)},ensure_ascii=False),'utf8')
import uvicorn
server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=args.port,log_level='warning'))
@app.post('/api/test-fixture-exit')
def stop():
 Timer(.3,lambda:setattr(server,'should_exit',True)).start()
 return {'ok':True}
print(str(A/'config.json'),flush=True)
server.run()
