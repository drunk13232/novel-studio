import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
// Real component and React lifecycle; explicit local adapters, no browser or AI.
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'http://127.0.0.1/'});
for(const key of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement','HTMLAnchorElement','Event','MouseEvent'])Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),jsx=await import('react/jsx-runtime');
const strings=JSON.parse(await readFile(new URL('../public/locales/zh-CN/versions.json',import.meta.url),'utf8'));
const english=JSON.parse(await readFile(new URL('../public/locales/en/versions.json',import.meta.url),'utf8'));
const t=(key,values={})=>String(key.split(':')[1].split('.').reduce((v,k)=>v?.[k],strings)||values.defaultValue||key).replace(/{{(\w+)}}/g,(_,key)=>String(values[key]??''));
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),clone=structuredClone;
const mainId='version_'+'1'.repeat(32),path='chapters/chapter-1/draft.txt';
let server,rows,history=[],requests=[],opened=[],changed=[],dirty=false,checks=0,diffProps,failSave=false,deferSwitch=false,pendingSwitch,failRefreshAfterArchive=false,failNextRead=false,historyMetadata={},deferRecovery=false,pendingRecovery;
const states=new Map();
function reset(project,protectedMain=false){server={project_id:project,chapter_id:'chapter-fixture',main_path:path,requested_path:path,state_etag:hash(project),main_etag:hash('原正文'),main_editable:!protectedMain,canonical_current:true,canonical_id:mainId,last_switch:null,limits:{versions:30,text_bytes:2097152,total_bytes:25165824}};rows=[{id:mainId,name:'',description:'',content:'原正文',etag:hash('原正文'),canonical:true,archived:false,updated_at:'2026-10-25'}];history=[];states.set(project,{server,rows,history});}
function load(project){const stored=states.get(project);if(stored){server=stored.server;rows=stored.rows;history=stored.history;}else reset(project);}
function state(){return clone({...server,versions:rows.map(({content,...row})=>row)});}
function detail(id){const row=rows.find(v=>v.id===id);assert(row,'Version missing '+id);return clone({state:state(),version:row,main_content:rows.find(v=>v.canonical).content});}
function stamp(){server.state_etag=hash(rows);}
function empty(props){return React.createElement('p',{},props.text);}
function Unsaved(d,label){React.useEffect(()=>{dirty=d;},[d,label]);}
let downloadCount=0,downloadNames=[],downloadBlobs=[];const originalClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){downloadCount++;downloadNames.push(this.download);};URL.createObjectURL=blob=>{downloadBlobs.push(blob);return 'blob:local-check';};URL.revokeObjectURL=()=>{};
globalThis.__versionsCheck={React,jsx,t,base:p=>'/api/projects/'+p,date:v=>v||'—',useUnsavedChanges:Unsaved,ErrorNote:({text})=>text?React.createElement('p',{role:'alert'},text):null,Empty:empty,StudioDialog:({title,children})=>React.createElement('section',{role:'dialog'},React.createElement('h3',{},title),children),Diff:props=>{diffProps=props;return React.createElement('div',{'data-diff':'true'},props.original+' → '+props.modified);},api:async(url,body,method='GET')=>{
 const project=url.match(/\/projects\/([^/]+)/)[1];load(project);requests.push({url,body:clone(body),method});
 const id=url.match(/\/detail\/(version_[a-f0-9]+)/)?.[1];
 if(method==='GET'){if(failNextRead){failNextRead=false;throw Error('isolated follow-up GET failure');}if(url.includes('/recovery?')){const plan={required:!!server.recovery_required,can_recover:!!server.recovery_required,reason:server.recovery_required?'KNOWN_STATE':'NOT_NEEDED',operation_id:'a'.repeat(32),recovery_etag:'c'.repeat(64),main_path:path,state_etag:server.state_etag,main_etag:server.main_etag,original:rows.find(v=>v.canonical).content,modified:'事务前主稿'};if(deferRecovery)return new Promise(resolve=>{pendingRecovery=()=>resolve(plan);});return plan;}if(id)return detail(id);if(url.endsWith('/comparison?path='+encodeURIComponent(path))){const operation=history.find(v=>url.includes('/'+v.id+'/'));return {original:operation.before.find(v=>v.canonical).content,modified:operation.candidate.content,version_name:operation.candidate.name,review_only:!!operation.review_only};}if(url.includes('/operations'))return {state:state(),operations:clone(history),...historyMetadata};return state();}
 if(failSave)throw Object.assign(Error('isolated revision change'),{code:'VERSIONS_CHANGED'});
 if(url.endsWith('/recovery')){assert.equal(body.confirm,true);assert.equal(body.state_etag,server.state_etag);assert.equal(body.main_etag,server.main_etag);assert.equal(body.operation_id,'a'.repeat(32));assert.equal(body.recovery_etag,'c'.repeat(64));server.recovery_required=false;const main=rows.find(v=>v.canonical);main.content='事务前主稿';main.etag=hash(main);server.main_etag=main.etag;stamp();return {id:body.request_id,status:'RECOVERED',path,paths:[path],canonical_changed:true,requires_review:false,replayed:false};}
 if(url.endsWith('/switch')){
  assert.equal(body.confirm,true);assert.equal(body.state_etag,server.state_etag);assert.equal(body.main_etag,server.main_etag);assert.equal(body.version_etag,rows.find(v=>v.id===body.version_id).etag);
  const apply=()=>{const before=clone(rows),previous=rows.find(v=>v.canonical),target=rows.find(v=>v.id===body.version_id),revision=body.mode==='revision';const op={id:body.request_id,status:revision?'REVIEW_CANDIDATE':'APPLIED',target:path,created:false,review_only:revision,candidate:clone(target),before_name:previous.name,after_name:target.name,at:'2026-10-25',before};history.unshift(op);if(!revision){previous.canonical=false;target.canonical=true;server.canonical_id=target.id;server.main_etag=hash(target.content);server.last_switch=op.id;stamp();}return {id:op.id,status:op.status,path:op.target,paths:revision?[]:[op.target],canonical_changed:!revision,requires_review:revision,replayed:false};};
  if(deferSwitch)return new Promise(resolve=>{pendingSwitch=()=>resolve(apply());});return apply();
 }
 if(url.endsWith('/undo')){const id=url.match(/\/operations\/([^/]+)/)[1],op=history.find(v=>v.id===id);assert.equal(body.confirm,true);if(!op.review_only){rows.splice(0,rows.length,...clone(op.before));server.canonical_id=rows.find(v=>v.canonical).id;server.main_etag=hash(rows.find(v=>v.canonical).content);stamp();}op.status='UNDONE';return {id:body.request_id,status:'UNDONE',path,paths:[path],canonical_changed:!op.review_only,requires_review:false,replayed:false};}
 assert.equal(body.state_etag,server.state_etag);
 if(url.endsWith('/archive')){assert.equal(body.confirm,true);const id=url.match(/\/versions\/([^/]+)\//)[1];rows.find(v=>v.id===id).archived=body.archived;stamp();if(failRefreshAfterArchive){failRefreshAfterArchive=false;failNextRead=true;}return state();}
 let row;if(method==='POST'){row={id:'version_'+body.request_id,archived:false,canonical:false,updated_at:'2026-10-25'};rows.push(row);}else{row=rows.find(v=>v.id===url.split('/').at(-1));assert.equal(row.etag,body.version_etag);}
 row.name=body.name;row.description=body.description;row.content=body.content;row.etag=hash(row);stamp();return detail(row.id);
}};
async function component(name) {
let source=ts.transpileModule(await readFile(new URL('../src/'+name+'.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
source=source.replace(/^import \{([^}]+)\} from ['"]react\/jsx-runtime['"];$/gm,'const {$1}=globalThis.__versionsCheck.jsx;').replace(/\b(jsx|jsxs|Fragment) as (_?\w+)/g,'$1:$2')
 .replace(/^import \{([^}]+)\} from ['"]react['"];$/gm,'const {$1}=globalThis.__versionsCheck.React;')
 .replace(/^import \{([^}]+)\} from ['"]\.\/(?:api|library-shared|studio-dialog|version-comparison)['"];$/gm,'const {$1}=globalThis.__versionsCheck;')
 .replace(/^import \{[^}]+\} from ['"]\.\/i18n['"];$/gm,'const {t}=globalThis.__versionsCheck;const useUiTranslation=()=>{};')
 .replace(/^import ['"]\.\/chapter-versions\.css['"];$/gm,'')
 .replace("lazy(() => import('./selection-diff-editor'))","lazy(async()=>({default:globalThis.__versionsCheck.Diff}))");
return source;
}
const pairSource=await component('version-comparison');
assert(!/^import /m.test(pairSource));
globalThis.__versionsCheck.VersionComparison=(await import('data:text/javascript;base64,'+Buffer.from(pairSource).toString('base64'))).VersionComparison;
const source=await component('chapter-versions');
assert(!/^import /m.test(source));const {ChapterVersionsPanel}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
let root=createRoot(document.querySelector('#root'));const settle=()=>new Promise(resolve=>setImmediate(resolve));
const eq=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
const button=(text,scope=document)=>{const value=[...scope.querySelectorAll('button')].find(v=>v.textContent.includes(text));assert(value,'Missing button: '+text);return value;};
async function render(project='p',selectedPath=path){await act(async()=>{root.render(React.createElement(ChapterVersionsPanel,{project,path:selectedPath,onOpen:v=>opened.push(v),onChanged:v=>changed.push(v)}));await settle();});}
async function click(el){await act(async()=>{el.dispatchEvent(new MouseEvent('click',{bubbles:true}));await settle();});}
async function input(el,value){await act(async()=>{const type=el instanceof HTMLTextAreaElement?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(type.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));await settle();});}
const controls=()=>[...document.querySelectorAll('.chapter-versions-layout main input,.chapter-versions-layout main textarea')];
const writeCount=()=>requests.filter(v=>v.method!=='GET').length;
function walk(object,prefix=''){for(const[key,value]of Object.entries(object)){if(typeof value==='object')walk(value,prefix+key+'.');else{const other=(prefix+key).split('.').reduce((v,k)=>v?.[k],english);assert.equal(typeof other,'string',prefix+key);assert.deepEqual([...value.matchAll(/{{(\w+)}}/g)].map(v=>v[1]).sort(),[...other.matchAll(/{{(\w+)}}/g)].map(v=>v[1]).sort());checks++;}}}walk(strings);
await render();eq(document.querySelector('.chapter-versions-text').readOnly,true);eq(dirty,false);eq(writeCount(),0);eq(document.querySelector('[data-diff]'),null);
await click(button('复制主稿为新支线'));eq(controls()[2].value,'原正文');eq(controls()[2].readOnly,false);eq(dirty,true);eq(writeCount(),0);
const name=controls()[0];name.focus();for(const value of ['A','Al','Alt'])await input(name,value);eq(document.activeElement,name);eq(controls()[0],name);
await input(controls()[1],'角色作出另一选择');await input(controls()[2],'IF 原文不同');await click(button('保存新支线'));eq(writeCount(),1);eq(rows.length,2);eq(dirty,false);eq(server.canonical_id,mainId);eq(rows.find(v=>v.canonical).content,'原正文');
await click(button('版本对照'));eq(document.querySelector('[data-diff]').textContent,'原正文 → IF 原文不同');eq(diffProps.options.readOnly,true);eq(diffProps.options.originalEditable,false);eq(diffProps.options.renderSideBySide,true);await click(button('返回编辑'));
await click(button('确认切为主稿'));eq(writeCount(),1);assert(document.querySelector('[role=dialog]').textContent.includes('固定校验值'));checks++;await click(button('取消',document.querySelector('[role=dialog]')));eq(writeCount(),1);eq(server.canonical_id,mainId);
await click(button('确认切为主稿'));deferSwitch=true;await click(button('确认执行',document.querySelector('[role=dialog]')));eq(document.querySelector('.chapter-versions-receipt'),null);eq(server.canonical_id,mainId);eq(button('确认执行',document.querySelector('[role=dialog]')).disabled,true);await act(async()=>{pendingSwitch();await settle();});deferSwitch=false;eq(changed.length,1);assert(document.querySelector('.chapter-versions-receipt').textContent.includes('已真实切换主稿'));checks++;eq(server.canonical_id,rows[1].id);eq(dirty,false);
await click(button('撤销此次切换'));const beforeUndo=writeCount();eq(server.canonical_id,rows[1].id);await click(button('确认执行',document.querySelector('[role=dialog]')));eq(writeCount(),beforeUndo+1);eq(server.canonical_id,mainId);eq(changed.length,2);await click(button('查看切换快照 Diff'));eq(diffProps.original,'原正文');eq(diffProps.modified,'IF 原文不同');assert(document.body.textContent.includes('只读切换快照'));checks++;await click(button('返回编辑'));
await click(button('Alt',document.querySelector('.chapter-versions-list')));await input(controls()[2],'未保存的修改');eq(dirty,true);const beforeDiscard=writeCount();await click(button('主线',document.querySelector('.chapter-versions-list')));assert(document.querySelector('[role=dialog]').textContent.includes('未保存内容'));checks++;await click(button('取消',document.querySelector('[role=dialog]')));eq(controls()[2].value,'未保存的修改');await click(button('主线',document.querySelector('.chapter-versions-list')));await click(button('确认执行',document.querySelector('[role=dialog]')));eq(controls()[2].value,'原正文');eq(controls()[2].readOnly,true);eq(dirty,false);eq(writeCount(),beforeDiscard);
await click(button('Alt',document.querySelector('.chapter-versions-list')));await click(button('归档此支线'));const beforeArchive=writeCount();failRefreshAfterArchive=true;await click(button('确认执行',document.querySelector('[role=dialog]')));eq(writeCount(),beforeArchive+1);eq(controls()[2].readOnly,true);assert(document.body.textContent.includes('支线已归档，内容仍保留'));checks++;assert(document.body.textContent.includes('真实保存回执已收到'));checks++;eq(document.querySelector('[role=dialog]'),null);eq(document.querySelectorAll('.chapter-versions-list button').length,1);await click(document.querySelector('.chapter-versions-tools input'));eq(document.querySelectorAll('.chapter-versions-list button').length,2);await click(button('Alt',document.querySelector('.chapter-versions-list')));eq(controls()[2].readOnly,true);await click(button('恢复归档版本'));await click(button('确认执行',document.querySelector('[role=dialog]')));eq(controls()[2].readOnly,false);
await click(button('下载此版本草稿'));eq(downloadCount,1);await input(controls()[2],'编辑候选');eq(button('下载此版本草稿').disabled,true);failSave=true;await click(button('保存版本'));eq(controls()[2].value,'编辑候选');eq(dirty,true);assert(document.querySelector('[role=alert]').textContent.includes('过期输入'));checks++;failSave=false;const beforeUnsavedDownload=requests.length;await click(button('下载未保存输入'));eq(downloadCount,2);eq(requests.length,beforeUnsavedDownload);assert(downloadNames.at(-1).startsWith('unsaved-parallel-draft-'));checks++;assert((await downloadBlobs.at(-1).text()).includes('编辑候选'));checks++;eq(dirty,true);eq(controls()[2].value,'编辑候选');
await render('p2');eq(controls()[2].value,'原正文');eq(dirty,false);eq(document.querySelector('.chapter-versions-receipt'),null);eq(document.querySelector('[role=dialog]'),null);
reset('protected',true);await render('protected');await click(button('复制主稿为新支线'));await input(controls()[0],'受保护支线');await input(controls()[2],'另一条发展');await click(button('保存新支线'));const protectedBefore=writeCount();await click(button('保留为修订候选'));eq(writeCount(),protectedBefore);assert(document.querySelector('[role=dialog]').textContent.includes('不新增章节文件'));checks++;await click(button('确认执行',document.querySelector('[role=dialog]')));eq(requests.filter(v=>v.url.endsWith('/switch')).at(-1).body.mode,'revision');eq(server.canonical_id,mainId);assert(document.querySelector('.chapter-versions-receipt').textContent.includes('没有切换正式主线'));checks++;await click(button('查看候选 Diff'));eq(diffProps.original,'原正文');eq(diffProps.modified,'另一条发展');assert(document.body.textContent.includes('只读候选快照'));checks++;eq(changed.length,2);
// Honest damaged-history notice leaves valid records usable.
historyMetadata={unavailable:2,truncated:true};await render('p');assert(document.body.textContent.includes('有 2 条记录损坏'));checks++;assert(document.body.textContent.includes('最多扫描 1000'));checks++;eq(document.querySelectorAll('.chapter-versions-history article').length,1);historyMetadata={};
// Recovery is requested explicitly and cannot run merely by opening the panel.
reset('recovery');server.recovery_required=true;rows[0].content='事务中内容';stamp();const recoveryReads=requests.filter(v=>v.url.includes('/chapter-versions/recovery')).length;await render('recovery');eq(requests.filter(v=>v.url.includes('/chapter-versions/recovery')).length,recoveryReads);const writesBeforeRecovery=writeCount();await click(button('检查安全恢复方案'));eq(writeCount(),writesBeforeRecovery);assert(document.querySelector('.chapter-versions-recovery').textContent.includes('已核对主稿'));checks++;eq(diffProps.original,'事务中内容');eq(diffProps.modified,'事务前主稿');eq(diffProps.options.readOnly,true);
await click(button('审阅并确认恢复'));eq(writeCount(),writesBeforeRecovery);assert(document.querySelector('[role=dialog]').textContent.includes('仅撤回这一次'));checks++;await click(button('取消',document.querySelector('[role=dialog]')));eq(writeCount(),writesBeforeRecovery);await click(button('审阅并确认恢复'));await click(button('确认执行',document.querySelector('[role=dialog]')));eq(writeCount(),writesBeforeRecovery+1);eq(server.recovery_required,false);eq(controls()[2].value,'事务前主稿');assert(document.querySelector('.chapter-versions-receipt').textContent.includes('按确认恢复'));checks++;eq(document.querySelector('.chapter-versions-recovery'),null);
// A local unsaved branch is preserved while inspecting recovery; it blocks apply.
reset('dirty-recovery');server.recovery_required=true;rows.push({id:'version_'+'d'.repeat(32),name:'冲突支线',description:'',content:'磁盘支线',etag:hash('磁盘支线'),canonical:false,archived:false,updated_at:'2026-10-25'});stamp();await render('dirty-recovery');await click(button('冲突支线',document.querySelector('.chapter-versions-list')));await input(controls()[2],'必须保留的未保存支线');await click(button('检查安全恢复方案'));eq(button('审阅并确认恢复').disabled,true);eq(controls()[2].value,'必须保留的未保存支线');eq(dirty,true);const readsBeforeDownload=requests.length;await click(button('下载未保存输入'));eq(requests.length,readsBeforeDownload);assert((await downloadBlobs.at(-1).text()).includes('必须保留的未保存支线'));checks++;
// An old project's delayed recovery read cannot populate the newly selected one.
await render('recovery-late');server.recovery_required=true;await render('p2');await render('recovery-late');deferRecovery=true;await click(button('检查安全恢复方案'));await render('new-project');await act(async()=>{pendingRecovery();await settle();});deferRecovery=false;eq(document.querySelector('.chapter-versions-recovery'),null);eq(document.querySelector('[role=dialog]'),null);eq(controls()[2].value,'原正文');
// Compare a live editing buffer against any saved draft, including a previously
// archived one. No mutating API is reachable from either selector.
reset('pairs');
const extraRow=(digit,name,content,archived=false)=>({...rows[0],id:'version_'+digit.repeat(32),name,content,
  etag:hash([digit,name,content]),canonical:false,archived});
rows.push(extraRow('2','甲稿','另一个结局'),extraRow('3','乙稿','灯塔熄灭'),extraRow('4','乙稿','最早的结局',true));
stamp();
await render('pairs');
const pick=async(side,id)=>{
  await act(async()=>{
    const ctl=document.querySelector('select.version-'+side);
    assert(ctl);ctl.value=id;ctl.dispatchEvent(new Event('change',{bubbles:true}));await settle();
  });
};
const pairText=()=>document.querySelector('.version-comparison [data-diff]')?.textContent;
const pairWrites=writeCount();
await click(button('甲稿',document.querySelector('.chapter-versions-list')));
await input(controls()[2],'另一个结局🌊，还在写');
eq(dirty,true);
await click(button('版本对照'));
eq(pairText(),'原正文 → 另一个结局🌊，还在写');
eq(document.querySelector('.version-right').value,'@working');
eq(document.querySelectorAll('.version-left option').length,5);
eq(document.querySelectorAll('.chapter-versions-actions').length,0);
eq(document.querySelector('.version-left option:last-child').textContent.includes('已归档'),true);
await pick('left',rows[1].id);
eq(pairText(),'另一个结局 → 另一个结局🌊，还在写');
await pick('left',rows[2].id);
eq(pairText(),'灯塔熄灭 → 另一个结局🌊，还在写');
await pick('right',rows[3].id);
eq(pairText(),'灯塔熄灭 → 最早的结局');
eq(diffProps.options.ignoreTrimWhitespace,false);
const beforeSwap=requests.length;
await click(button('交换'));
eq(pairText(),'最早的结局 → 灯塔熄灭');
eq(requests.length,beforeSwap);
await pick('right',rows[3].id);
eq(document.querySelector('.version-equal').textContent,strings.identicalText);
await pick('right','@working');
failNextRead=true;
await pick('left',rows[2].id);
eq(pairText(),undefined);eq(document.querySelector('.version-compare-error').textContent.includes(strings.pairError),true);
await click(button('重试',document.querySelector('.version-comparison')));
eq(pairText(),'灯塔熄灭 → 另一个结局🌊，还在写');
server.main_etag=hash('已在另一窗口修改');
await pick('left',rows[3].id);
eq(pairText(),undefined);eq(document.querySelector('.version-compare-error').textContent.includes(strings.pairChanged),true);
await click(button('返回编辑'));
eq(controls()[2].value,'另一个结局🌊，还在写');eq(dirty,true);
eq(writeCount(),pairWrites);
eq(rows[1].content,'另一个结局');eq(server.canonical_id,mainId);
await act(()=>root.unmount());HTMLAnchorElement.prototype.click=originalClick;dom.window.close();delete globalThis.__versionsCheck;
console.log(`${checks} LOCAL PASS chapter version component and dictionary checks: pair comparisons, read-only main, no implicit writes, stable controlled input, draft CRUD/archive recovery, discard guards, lazy existing Diff, explicit immutable switch confirmation, real-receipt-only success, undo, errors preserving edits, project isolation and honest history-only protected-Final candidate outcome frozen comparison, normal switch snapshots, damaged-history coverage, successful archive receipts despite reload failure, local unsaved draft download, explicit recovery confirmation, dirty-input recovery guards and stale project response isolation. API/dialog/Diff are local adapters, not browser or desktop validation.`);
