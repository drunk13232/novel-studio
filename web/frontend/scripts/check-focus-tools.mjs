import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {JSDOM} from 'jsdom';

// Actual shipping runtime, React controls and CodeMirror in an in-memory DOM.
// Clocks and local API responses are deterministic test adapters. This is not
// browser, physical keyboard/audio, IME or Windows desktop acceptance.
const dataModule=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const transpile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const runtime=await import(dataModule(transpile(await readFile(new URL('../src/focus-runtime.ts',import.meta.url),'utf8'))));
let checks=0;
function equal(actual,expected,label){assert.deepEqual(actual,expected,label);checks++;}
const storageData=new Map();
const storage={getItem:key=>storageData.get(key)??null,setItem:(key,value)=>storageData.set(key,String(value))};
equal(runtime.loadFocusSettings(storage),runtime.focusDefaults,'All tools are opt-in by default');
const custom={...runtime.focusDefaults,typewriter:true,typingSound:true,typingVolume:0.7,focusMinutes:40,breakMinutes:9,wellbeing:true,sittingReminder:true,eyeReminder:true,sittingMinutes:90};
equal(runtime.saveFocusSettings(custom,storage),true);
equal(runtime.loadFocusSettings(storage),custom,'Independent options survive reload');
equal(runtime.normalizeFocusSettings({typingVolume:4,focusMinutes:-1,breakMinutes:999,sittingMinutes:'45',typewriter:'true'}),{...runtime.focusDefaults,typingVolume:1,focusMinutes:1,breakMinutes:60,sittingMinutes:45});
storageData.set(runtime.FOCUS_SETTINGS_KEY,'{bad');equal(runtime.loadFocusSettings(storage),runtime.focusDefaults);
equal(runtime.saveFocusSettings(custom,{setItem(){throw Error('quota');}}),false);
equal(runtime.clockText(59999),'1:00');equal(runtime.clockText(0),'0:00');
const timer=new runtime.CountdownClock();timer.start(60000,1000);timer.sample(16000);equal(timer.remainingMs,45000);equal(timer.elapsedMs,15000);
timer.pause(21000);timer.sample(300000);equal([timer.status,timer.remainingMs,timer.elapsedMs],['PAUSED',40000,20000]);
timer.resume(300000);timer.sample(339999);equal(timer.status,'RUNNING');timer.sample(340000);equal([timer.status,timer.remainingMs,timer.elapsedMs],['COMPLETE',0,60000]);timer.end();equal(timer.status,'IDLE');
const foreground={visible:true,focused:true,editorVisible:true},day='2041-10-03';
const healthOptions={sittingReminder:true,eyeReminder:true,sittingMinutes:45};
const health=new runtime.ForegroundActivityClock({day,activeMs:0});health.typing(0);health.sample(0,day,foreground,healthOptions);equal(health.sample(1000,day,foreground,healthOptions).addedMs,0,'Off means no tracking');
health.setEnabled(true);health.typing(2000);health.sample(2000,day,foreground,healthOptions);health.typing(2500);equal(health.sample(3000,day,foreground,healthOptions).addedMs,1000,'Frequent typing does not discard intervening active time');
health.typing(3500);equal(health.sample(4000,day,foreground,healthOptions).addedMs,1000);
equal(health.sample(200000,day,foreground,healthOptions).addedMs,59500,'Delayed ticks stop at the 60-second recent-input boundary');
equal(health.sample(201000,day,foreground,healthOptions).addedMs,0,'Idle time excluded');
health.sample(202000,day,{...foreground,visible:false},healthOptions);equal(health.sample(900000,day,{...foreground,visible:false},healthOptions).addedMs,0,'Hidden/minimized signal pauses accounting');
health.sample(901000,day,foreground,healthOptions);health.typing(901000);equal(health.sample(902000,day,foreground,healthOptions).addedMs,1000,'Returning continues only after actual input');
health.sample(903000,day,{...foreground,focused:false},healthOptions);equal(health.sample(904000,day,{...foreground,focused:false},healthOptions).addedMs,0,'Blur excluded');
health.sample(905000,day,{...foreground,editorVisible:false},healthOptions);equal(health.sample(906000,day,{...foreground,editorVisible:false},healthOptions).addedMs,0,'Other pages excluded');
const cycles=new runtime.ForegroundActivityClock({day,activeMs:0});cycles.setEnabled(true);cycles.typing(0);cycles.sample(0,day,foreground,healthOptions);const notices=[];
for(let second=1;second<=2700;second++){cycles.typing(second*1000);notices.push(...cycles.sample(second*1000,day,foreground,healthOptions).reminders.map(kind=>({kind,second})));}
equal(notices,[{kind:'eye',second:1200},{kind:'eye',second:2400},{kind:'sit',second:2700}],'One gentle notice per accumulated active cycle');
cycles.muted=true;const suppressed=[];for(let second=2701;second<=5400;second++){cycles.typing(second*1000);suppressed.push(...cycles.sample(second*1000,day,foreground,healthOptions).reminders);}equal(suppressed,[],'No more reminders for this run');
equal(cycles.snapshot.activeMs,5400000);cycles.rest();cycles.sample(5400000,day,foreground,healthOptions);equal(cycles.snapshot.activeMs,5400000,'A break resets cycles without deleting today’s count');
cycles.sample(5401000,'2041-10-04',foreground,healthOptions);equal(cycles.snapshot.activeMs,0,'New day starts at zero');
runtime.saveWellbeingToday({day,activeMs:2345},storage);equal(runtime.loadWellbeingToday(day,storage),{day,activeMs:2345});equal(runtime.loadWellbeingToday('2041-10-04',storage),{day:'2041-10-04',activeMs:0});

const dom=new JSDOM('<!doctype html><html><body><div id="tools"></div><div id="editor"></div></body></html>',{url:'http://127.0.0.1/',pretendToBeVisual:true});
let now=0,focused=true,visibility='visible',intervalSerial=0,rafSerial=0;
const intervals=new Map(),frames=new Map(),apiCalls=[],feedback=[],audioInstances=[];
const win=dom.window;
for(const key of ['window','Window','document','navigator','HTMLElement','Element','Node','Text','MutationObserver','Event','KeyboardEvent','MouseEvent','FocusEvent','CustomEvent','Range'])Object.defineProperty(globalThis,key,{configurable:true,value:key==='window'?win:win[key]});
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>now}});
globalThis.getComputedStyle=win.getComputedStyle.bind(win);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visibility});document.hasFocus=()=>focused;
win.setInterval=fn=>{const id=++intervalSerial;intervals.set(id,fn);return id;};win.clearInterval=id=>intervals.delete(id);
globalThis.requestAnimationFrame=win.requestAnimationFrame=fn=>{const id=++rafSerial;frames.set(id,fn);return id;};globalThis.cancelAnimationFrame=win.cancelAnimationFrame=id=>frames.delete(id);
const rectangle=()=>({x:0,y:0,left:0,top:0,right:700,bottom:400,width:700,height:400,toJSON(){return this;}});
win.Range.prototype.getBoundingClientRect=rectangle;win.Range.prototype.getClientRects=()=>[rectangle()];
class FakeAudio{constructor(source){this.source=source;this.volume=1;this.currentTime=0;this.playCount=0;this.pauseCount=0;audioInstances.push(this);}play(){this.playCount++;return Promise.resolve();}pause(){this.pauseCount++;}removeAttribute(){}load(){}}
globalThis.Audio=FakeAudio;
const {createElement,useState,act}=await import('react');const {createRoot}=await import('react-dom/client');
const {EditorView}=await import('@codemirror/view');const {Transaction}=await import('@codemirror/state');const {undo,redo}=await import('@codemirror/commands');
const strings=JSON.parse(await readFile(new URL('../public/locales/zh-CN/focus.json',import.meta.url),'utf8'));
function translate(key,options={}){const raw=strings[key.replace(/^focus:/,'')]||key;return raw.replace(/{{(\w+)}}/g,(_,name)=>String(options[name]??''));}
let deferredBoundary=null,deferredSummary=null,failBoundaries=0,failSummaries=0;
globalThis.__focusCheck={t:translate,useUiTranslation:()=>({i18n:{language:'zh-CN'},ready:true}),api:(url,body,method='GET')=>{apiCalls.push({url,body,method});if(url.endsWith('/focus-boundary')&&failBoundaries>0){failBoundaries--;return Promise.reject(Error('Fixture boundary read unavailable'));}if(url.endsWith('/focus-boundary'))return deferredBoundary?deferredBoundary.promise:Promise.resolve({project_id:url.split('/')[3],cursor:{event_count:apiCalls.length,fingerprint:'fixture-'+apiCalls.length},started_at:'2041-10-03T12:00:00+08:00',timezone:'UTC+08:00'});if(failSummaries>0){failSummaries--;return Promise.reject(Error('Fixture summary read unavailable'));}if(deferredSummary)return deferredSummary.promise;return Promise.resolve({project_id:url.split('/')[3],net_han:14,manual_han:10,ai_han:4,restore_han:0,unknown_han:0,save_count:2,recorded_until:'2041-10-03T12:01:00+08:00'});}};
const i18nStub=dataModule('export const t=globalThis.__focusCheck.t;export const useUiTranslation=globalThis.__focusCheck.useUiTranslation;');
const apiStub=dataModule('export const api=globalThis.__focusCheck.api;');
const runtimeUrl=dataModule(transpile(await readFile(new URL('../src/focus-runtime.ts',import.meta.url),'utf8')));
const localModules = new Map([['./i18n',i18nStub],['./api',apiStub],['./focus-runtime',runtimeUrl]]);
async function shippingURL(file){
 let source=transpile(await readFile(new URL('../src/'+file,import.meta.url),'utf8'));
 source=source.replace(/^import ['"].+\.css['"];?$/gm,'').replace(/import\.meta\.env\.BASE_URL/g,JSON.stringify('/'));
 source=source.replace(/(from\s*['"])([^'"]+)(['"])/g,(_,left,spec,right)=>left+(localModules.get(spec)??import.meta.resolve(spec))+right);
 return dataModule(source);
}
const shipping=async file=>import(await shippingURL(file));
localModules.set('./manuscript-find',await shippingURL('manuscript-find.ts'));
const {FocusTools}=await shipping('focus-tools.tsx');
const {default:WritingEditor,userTyped}=await shipping('writing-editor.tsx');
storageData.clear();window.addEventListener('studio-feedback',event=>feedback.push(event.detail));
let toolsRoot=createRoot(document.getElementById('tools'));
let options=null,project='focus_fixture',visible=true;
const flush=async()=>{await act(async()=>{await Promise.resolve();await new Promise(resolve=>setImmediate(resolve));});};
const renderTools=async()=>{await act(async()=>toolsRoot.render(createElement(FocusTools,{project,path:'chapters/chapter-1/draft.txt',visible,onEditorOptions:value=>{options=value;}})));await flush();};
function button(text){const found=[...document.querySelectorAll('#tools button')].find(el=>el.textContent===text);assert(found,'Missing button '+text);return found;}
async function click(text){await act(async()=>button(text).click());await flush();}
async function toggle(label){const node=[...document.querySelectorAll('#tools label')].find(el=>el.textContent.startsWith(label))?.querySelector('input[type=checkbox]');assert(node,'Missing checkbox '+label);await act(async()=>node.click());await flush();return node;}
function inputValue(node,value){Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set.call(node,String(value));node.dispatchEvent(new win.Event('input',{bubbles:true}));}
async function advance(ms){now+=ms;await act(async()=>{for(const callback of [...intervals.values()])callback();});await flush();}
async function animationFrames(){for(let round=0;round<3&&frames.size;round++){const pending=[...frames.values()];frames.clear();await act(async()=>{for(const callback of pending)callback(now);});}await flush();}
try{
 await renderTools();equal(apiCalls.length,0,'Mounting focus tools makes no backend request');equal(intervals.size,0,'All-off has no heartbeat');
 await toggle('打字机模式');equal(options.typewriter,true);await toggle('键盘打字音效');equal(options.typingSound,true);
 await click('试听');equal(audioInstances.filter(audio=>audio.playCount>0).length,1,'Bundled sound can be previewed through shipping audio controller');
 const volumeControl=document.querySelector('#tools input[type=range]');await act(async()=>inputValue(volumeControl,0.6));await flush();equal(options.typingVolume,0.6);equal(audioInstances.every(audio=>audio.volume===0.6),true,'Volume changes reach active preview voices immediately');await act(async()=>inputValue(volumeControl,0.25));await flush();
 const sounded=audioInstances.reduce((sum,audio)=>sum+audio.playCount,0);await toggle('键盘打字音效');equal(options.typingSound,false);equal(audioInstances.every(audio=>audio.pauseCount>0),true,'Disabling sound stops existing playback immediately');equal(audioInstances.reduce((sum,audio)=>sum+audio.playCount,0),sounded);
 await toggle('启用本地活动统计与提醒');equal(apiCalls.length,0,'Wellbeing settings never call backend');
 await act(async()=>window.dispatchEvent(new CustomEvent(runtime.EDITOR_ACTIVITY_EVENT,{detail:{project,path:'chapters/chapter-1/draft.txt'}})));await advance(1000);equal(apiCalls.length,0,'Wellbeing tick stays local');
 focused=false;await act(async()=>window.dispatchEvent(new win.Event('blur')));await flush();equal(intervals.size,0,'Blur pauses wellbeing heartbeat');await advance(600000);focused=true;await act(async()=>window.dispatchEvent(new win.Event('focus')));await flush();
 await click('本次不再提醒');equal(document.querySelector('#tools').textContent.includes('本次已静默'),true);
 await click('关闭全部辅助');equal(options,{typewriter:false,typingSound:false,typingVolume:0.25});equal(intervals.size,0);equal(apiCalls.length,0);
 // Real input controls retain focus and accept multi-digit values without remounting.
 const duration=document.querySelector('#tools input[type=number]');await act(async()=>duration.focus());await act(async()=>{inputValue(duration,'1');});await act(async()=>{inputValue(duration,'12');});equal(document.activeElement,duration);equal(duration.value,'12');await act(async()=>duration.blur());await flush();equal(runtime.loadFocusSettings(storage).focusMinutes,12);
 await act(async()=>duration.focus());await act(async()=>inputValue(duration,'1'));await act(async()=>duration.blur());await flush();equal(runtime.loadFocusSettings(storage).focusMinutes,1);
 await click('开始专注');equal(apiCalls.length,1);equal(apiCalls[0].method,'GET');equal(intervals.size,1);
 await advance(10000);await click('暂停');equal(intervals.size,0);const before=document.querySelector('.focus-countdown strong').textContent;await advance(100000);equal(document.querySelector('.focus-countdown strong').textContent,before,'Pause is stable across elapsed clock time');
 await click('继续');await advance(50000);equal(feedback.filter(row=>row.message===strings.focusComplete).length,1,'Expiry notice is emitted once');equal(apiCalls.length,3,'Start boundary + end boundary + one read-only summary');equal(apiCalls[2].method,'POST');assert(apiCalls[2].body.end_cursor);checks++;equal(document.querySelector('.focus-result').textContent.includes('净增 +14'),true);await advance(100000);equal(feedback.filter(row=>row.message===strings.focusComplete).length,1);
 await click('开始休息');await advance(300000);equal(feedback.filter(row=>row.message===strings.breakComplete).length,1);equal(apiCalls.length,3,'Breaks do not read project statistics');
 await click('开始专注');await advance(12000);await click('提前结束');equal(document.querySelector('.focus-countdown small').textContent,strings.notStarted);equal(apiCalls.length,6);equal(document.querySelector('.focus-result').textContent.includes('0:12'),true,'Early-end summary reports elapsed focus interval, not configured duration');
 deferredBoundary={};deferredBoundary.promise=new Promise(resolve=>{deferredBoundary.resolve=resolve;});await click('开始专注');await click('关闭全部辅助');await act(async()=>deferredBoundary.resolve({project_id:project,cursor:{event_count:10,fingerprint:'fixture'},started_at:'2041',timezone:'UTC'}));deferredBoundary=null;await flush();equal(intervals.size,0,'A late start response cannot restart a cancelled countdown');equal(document.querySelector('.focus-countdown small').textContent,strings.notStarted);
 visible=false;project=null;await renderTools();equal(document.querySelector('.focus-tools').hidden,true);await act(async()=>window.dispatchEvent(new CustomEvent(runtime.OPEN_FOCUS_TOOLS_EVENT)));await flush();equal(document.querySelector('.focus-tools').hidden,false,'Settings shortcut works outside the manuscript screen');equal(document.querySelector('details').open,true);equal(button(strings.startFocus).disabled,true,'No project means no focus-session data reads');
 // Actual CodeMirror extensions: presentation changes preserve the same view and undo.
 let editorValue='中文正文\n第二行',editorOptions={typewriter:false,typingSound:false,typingVolume:0.3},editable=true,changeCount=0,saveCount=0,compositions=[];
 const editorRoot=createRoot(document.getElementById('editor'));
 function EditorHarness(){const [value,setValue]=useState(editorValue);return createElement(WritingEditor,{documentKey:'fixture-editor',value,editable,theme:'light',...editorOptions,activityScope:{project:'fixture',path:'chapters/chapter-1/draft.txt'},onChange:next=>{editorValue=next;changeCount++;setValue(next);},onSave:()=>saveCount++,onSelection:()=>{},onComposition:state=>compositions.push(state),onReady:()=>{}});}
 const renderEditor=async()=>{await act(async()=>editorRoot.render(createElement(EditorHarness)));await animationFrames();};
 await renderEditor();let view=EditorView.findFromDOM(document.querySelector('.cm-editor'));assert(view);checks++;
 const idleState=view.state;
 await renderEditor();
 equal(view.state===idleState,true,'Refreshing parent callbacks must not reconfigure the editor');
 await act(async()=>view.dispatch({changes:{from:view.state.doc.length,insert:'新增'},selection:{anchor:view.state.doc.length+2},annotations:Transaction.userEvent.of('input.type')}));await animationFrames();const written=view.state.doc.toString();equal(written,'中文正文\n第二行新增');
 editorOptions={typewriter:true,typingSound:true,typingVolume:0.6};await renderEditor();equal(EditorView.findFromDOM(document.querySelector('.cm-editor')),view,'Switches do not recreate editor');equal(view.state.doc.toString(),written);
 let centered=0;const originalDispatch=view.dispatch.bind(view);view.dispatch=(...specifications)=>{for(const spec of specifications){const effects=spec?.effects?(Array.isArray(spec.effects)?spec.effects:[spec.effects]):[];centered+=effects.filter(effect=>effect.value?.y==='center').length;}originalDispatch(...specifications);};
 await act(async()=>{undo(view);});await animationFrames();equal(view.state.doc.toString(),'中文正文\n第二行','Undo remains intact after enabling typewriter and sound');await act(async()=>redo(view));await animationFrames();equal(view.state.doc.toString(),written);
 await act(async()=>view.dispatch({changes:{from:view.state.doc.length,insert:'。'},annotations:Transaction.userEvent.of('input.type')}));await animationFrames();equal(centered>0,true,'Actual input issues CodeMirror center-scroll effects');const centeredAfterTyping=centered;editorOptions={...editorOptions,typewriter:false,typingSound:false};await renderEditor();await act(async()=>view.dispatch({changes:{from:view.state.doc.length,insert:'新'},annotations:Transaction.userEvent.of('input.type')}));await animationFrames();equal(centered,centeredAfterTyping,'Typewriter switch takes effect immediately');
 equal(userTyped({docChanged:true,transactions:[{isUserEvent:type=>type==='undo'}]}),false);equal(userTyped({docChanged:true,transactions:[{isUserEvent:type=>type==='input'}]}),true);
 const audioBefore=audioInstances.reduce((sum,audio)=>sum+audio.playCount,0);await act(async()=>view.dispatch({changes:{from:0,insert:'编程恢复'}}));await animationFrames();equal(audioInstances.reduce((sum,audio)=>sum+audio.playCount,0),audioBefore,'Programmatic changes do not play typing sounds');
 await act(async()=>{view.contentDOM.dispatchEvent(new win.CompositionEvent('compositionstart',{bubbles:true}));view.inputState.composing=1;view.contentDOM.dispatchEvent(new win.KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true}));});equal(saveCount,0,'Save hotkey is suppressed during composition');view.inputState.composing=-1;await act(async()=>view.contentDOM.dispatchEvent(new win.CompositionEvent('compositionend',{bubbles:true})));await animationFrames();equal(compositions.slice(-2),[true,false],'IME state callbacks remain intact');
 editable=false;await renderEditor();const activity=[];window.addEventListener(runtime.EDITOR_ACTIVITY_EVENT,event=>activity.push(event.detail));await act(async()=>view.dispatch({changes:{from:0,insert:'只读模拟'},annotations:Transaction.userEvent.of('input.type')}));await animationFrames();equal(activity.length,0,'Read-only changes cannot count as editor typing');
 await act(async()=>editorRoot.unmount());
 await toggle('打字机模式');await toggle('键盘打字音效');const persisted=runtime.loadFocusSettings(storage),requestsBeforeReopen=apiCalls.length;await act(async()=>toolsRoot.unmount());equal(intervals.size,0,'Unmount cleans up local clocks');equal(runtime.loadFocusSettings(storage),persisted);toolsRoot=createRoot(document.getElementById('tools'));await renderTools();equal(options,{typewriter:true,typingSound:true,typingVolume:0.25},'Actual controls restore independent saved switches');equal(document.querySelector('.focus-countdown small').textContent,strings.notStarted,'Restart never resumes a countdown automatically');equal(apiCalls.length,requestsBeforeReopen,'Restoring preferences never requests statistics or AI');await act(async()=>toolsRoot.unmount());

 // Match Studio's shared div roots and stable sibling keys across
 // normal/bookshelf, Wizard and advanced early-return branches.
 const {Suspense}=await import('react');
 const shellContainer=document.createElement('div');shellContainer.id='shell-check';document.body.append(shellContainer);const shellRoot=createRoot(shellContainer);
 const shellButtons=text=>[...shellContainer.querySelectorAll('button')].find(node=>node.textContent===text);
 function ShellPattern({branch,book='focus_fixture'}){
  const isEditor=branch==='normal';
  const focusNode=createElement('div',{key:'global-focus-tools',className:'studio-focus-strip'},isEditor?createElement('span',null,'progress'):false,createElement(Suspense,{fallback:null},createElement(FocusTools,{project:book,path:'chapters/chapter-1/draft.txt',visible:isEditor})));
  const feedbackNode=createElement('div',{key:'global-feedback','data-feedback':true});
  if(branch==='wizard')return createElement('div',{className:'studio'},focusNode,feedbackNode,createElement(Suspense,{fallback:null},createElement('main',null,'Wizard')));
  if(branch==='advanced')return createElement('div',{className:'studio advanced-shell'},focusNode,feedbackNode,createElement('div',{className:'advanced-bar'},'Advanced'),createElement(Suspense,{fallback:null},createElement('main',null,'Legacy')));
  return createElement('div',{className:'studio'},feedbackNode,createElement('header',null,'Header'),false,focusNode,createElement('main',null,branch));
 }
 const shellRender=async(branch,book)=>{await act(async()=>shellRoot.render(createElement(ShellPattern,{branch,book})));await flush();};
 const initialRequests=apiCalls.length;await shellRender('normal');const retainedNode=shellContainer.querySelector('.focus-tools');await act(async()=>shellButtons(strings.startFocus).click());await flush();equal(apiCalls.length,initialRequests+1);
 await advance(5000);
 for(const branch of ['wizard','advanced','bookshelf','normal']){await shellRender(branch,branch==='bookshelf'?null:'focus_fixture');equal(shellContainer.querySelector('.focus-tools'),retainedNode,'Keyed focus component survives '+branch);equal(shellContainer.querySelector('.focus-countdown small').textContent,strings.running,'Running interval survives '+branch);equal(intervals.size,1);}
 equal(apiCalls.length,initialRequests+1,'Page switches never restart or duplicate a focus session');await shellRender('wizard');await advance(55000);equal(shellContainer.querySelector('.focus-countdown small').textContent,strings.completed,'Timer completes while Wizard is visible');equal(apiCalls.length,initialRequests+3);await shellRender('normal');equal(shellContainer.querySelector('.focus-tools'),retainedNode);equal(shellContainer.querySelector('.focus-result').textContent.includes('净增 +14'),true);await act(async()=>shellRoot.unmount());equal(intervals.size,0);shellContainer.remove();

 // Refined day-to-day controls and the expiry-before-tick race use the shipping
 // component; no browser or desktop is driven by this in-memory check.
 runtime.saveFocusSettings({...runtime.focusDefaults,focusMinutes:1,breakMinutes:1},storage);
 const refinedContainer=document.createElement('div');document.body.append(refinedContainer);const refinedRoot=createRoot(refinedContainer);
 await act(async()=>refinedRoot.render(createElement(FocusTools,{project:'focus_fixture',path:'chapters/chapter-1/draft.txt',visible:true})));await flush();
 const refinedButton=text=>{const node=[...refinedContainer.querySelectorAll('button')].find(el=>el.textContent===text);assert(node,'Missing refined button '+text);return node;};
 const refinedClick=async text=>{await act(async()=>refinedButton(text).click());await flush();};
 const refinedCheckbox=key=>{const node=[...refinedContainer.querySelectorAll('label')].find(el=>el.textContent.startsWith(strings[key]))?.querySelector('input[type=checkbox]');assert(node,'Missing refined checkbox '+key);return node;};
 const refinedToggle=async key=>{await act(async()=>refinedCheckbox(key).click());await flush();};
 const typeActivity=async()=>{await act(async()=>window.dispatchEvent(new CustomEvent(runtime.EDITOR_ACTIVITY_EVENT,{detail:{project:'focus_fixture',path:'chapters/chapter-1/draft.txt'}})));await flush();};
 const activityBefore=apiCalls.length;
 await refinedToggle('enableWellbeing');equal(refinedCheckbox('sittingReminder').checked,false,'Tracking does not silently opt in to movement reminders');equal(refinedCheckbox('eyeReminder').checked,false,'Tracking does not silently opt in to eye reminders');
 await refinedToggle('eyeReminder');await refinedToggle('enableWellbeing');await refinedToggle('enableWellbeing');equal(refinedCheckbox('eyeReminder').checked,true);equal(refinedCheckbox('sittingReminder').checked,false,'Independent reminder choices survive the master switch');
 equal(refinedContainer.querySelector('.focus-activity-state').textContent,strings.activityIDLE);await typeActivity();await advance(1000);equal(refinedContainer.querySelector('.focus-activity-state').textContent,strings.activityACTIVE);equal(refinedContainer.querySelector('.focus-next-reminders').textContent.includes('19:59'),true,'Next reminder describes remaining active time, not wall time');
 focused=false;await act(async()=>window.dispatchEvent(new win.Event('blur')));await flush();equal(refinedContainer.querySelector('.focus-activity-state').textContent,strings.activityBACKGROUND);const beforeBackground=refinedContainer.querySelector('.focus-local-clock').textContent;await advance(120000);focused=true;await act(async()=>window.dispatchEvent(new win.Event('focus')));await flush();equal(refinedContainer.querySelector('.focus-local-clock').textContent,beforeBackground);equal(refinedContainer.querySelector('.focus-activity-state').textContent,strings.activityIDLE);
 const focusBeforeReminder=document.activeElement;
 for(let minute=0;minute<20;minute++){await typeActivity();await advance(60000);}
 equal(document.activeElement,focusBeforeReminder,'Reminder expiry never steals keyboard focus');equal(refinedContainer.querySelector('[aria-label="'+strings.openReminder+'"]').textContent,strings.restReminder,'A pending reminder has a clear entry even with the panel closed');const beforeQuiet=feedback.length;await advance(10000);equal(feedback.length,beforeQuiet,'Ignoring a reminder never creates a per-tick barrage');
 await refinedClick(strings.restReminder);await animationFrames();equal(refinedContainer.querySelector('details').open,true);equal(document.activeElement,refinedContainer.querySelector('.focus-tools-panel'),'Explicitly opening a reminder gives keyboard access to its panel');
 await act(async()=>refinedContainer.querySelector('.focus-tools-panel').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));await flush();equal(refinedContainer.querySelector('details').open,false);equal(document.activeElement,refinedContainer.querySelector('summary'),'Escape returns focus to the available trigger');
 await refinedClick(strings.restReminder);await refinedClick(strings.muteForRun);equal(refinedContainer.textContent.includes(strings.mutedForRun),true);await refinedClick(strings.resumeReminders);equal(refinedContainer.textContent.includes(strings.mutedForRun),false,'Session mute can be undone without restarting');await refinedClick(strings.rested);equal(refinedContainer.querySelector('.focus-next-reminders').textContent.includes('20:00'),true,'Acknowledging a break resets reminder cycles');equal(apiCalls.length,activityBefore,'All reminder refinements remain local');
 await refinedToggle('enableWellbeing');
 let expiryNotices=feedback.filter(row=>row.message===strings.focusComplete).length;
 const expiryReads=apiCalls.length;await refinedClick(strings.startFocus);equal(refinedButton(strings.restoreDefaults).disabled,true);now+=60000;await refinedClick(strings.pause);equal(refinedContainer.querySelector('.focus-countdown small').textContent,strings.completed,'Pause after the deadline still completes the timer before the next tick');equal(feedback.filter(row=>row.message===strings.focusComplete).length,expiryNotices+1);equal(apiCalls.length,expiryReads+3,'The expiry race still produces exactly one closed-boundary summary');equal(intervals.size,0);equal(refinedContainer.querySelector('.focus-mini-countdown').textContent,strings.focusDoneBadge,'Completion stays discoverable after the transient toast');
 expiryNotices++;const endReads=apiCalls.length;await refinedClick(strings.startFocus);now+=60000;await refinedClick(strings.end);equal(refinedContainer.querySelector('.focus-countdown small').textContent,strings.completed,'End after the deadline is completion, not a misleading early-end state');equal(feedback.filter(row=>row.message===strings.focusComplete).length,expiryNotices+1);equal(apiCalls.length,endReads+3);
 await refinedToggle('typewriter');const beforeCancel=runtime.loadFocusSettings(storage);deferredBoundary={};deferredBoundary.promise=new Promise(resolve=>{deferredBoundary.resolve=resolve;});await refinedClick(strings.startFocus);await refinedClick(strings.cancelPreparation);equal(runtime.loadFocusSettings(storage),beforeCancel,'Cancelling preparation leaves unrelated aids intact');await act(async()=>deferredBoundary.resolve({project_id:'focus_fixture',cursor:{event_count:55,fingerprint:'late'},started_at:'2041',timezone:'UTC'}));deferredBoundary=null;await flush();equal(intervals.size,0);equal(refinedContainer.textContent.includes(strings.preparationCancelled),true);
 const todayBeforeDefaults=refinedContainer.querySelector('.focus-local-clock').textContent,defaultReads=apiCalls.length;await refinedClick(strings.restoreDefaults);equal(runtime.loadFocusSettings(storage),runtime.focusDefaults);equal(refinedContainer.querySelector('.focus-local-clock').textContent,todayBeforeDefaults,'Restore defaults never clears today’s activity');equal(refinedContainer.querySelector('input[type=number]').value,'25');equal(apiCalls.length,defaultReads);await act(async()=>refinedRoot.unmount());equal(intervals.size,0);refinedContainer.remove();
 // A rejected play promise arriving after mute must not surface a false error.
 let rejectPlayback;const originalAudio=globalThis.Audio;const playbackFailures=[];window.addEventListener(runtime.TYPING_AUDIO_EVENT,event=>playbackFailures.push(event.detail));
 globalThis.Audio=class extends FakeAudio{play(){return new Promise((_resolve,reject)=>{rejectPlayback=reject;});}};
 const pendingAudio=new runtime.TypingAudio('/sounds/typewriter-soft.wav');pendingAudio.configure(true,0.5);pendingAudio.play(now);pendingAudio.configure(false,0.5);rejectPlayback(Error('Playback aborted by deliberate mute'));await flush();equal(playbackFailures,[],'Late playback rejection after disabling sound is ignored');pendingAudio.dispose();globalThis.Audio=originalAudio;

 // Direct writing-bar actions operate with the settings popover closed and keep
 // the same actual CodeMirror view. The existing layout is a controlled callback.
 runtime.saveFocusSettings({...runtime.focusDefaults,focusMinutes:1,breakMinutes:1},storage);
 const directContainer=document.createElement('div');document.body.append(directContainer);const directRoot=createRoot(directContainer);const layoutChanges=[];let directOptions=null;
 function DirectControlsHarness(){
  const [layout,setLayout]=useState(false),[aids,setAids]=useState({typewriter:false,typingSound:false,typingVolume:0.25}),[value,setValue]=useState('隔离草稿');
  return createElement('div',null,createElement(FocusTools,{project:'focus_fixture',path:'chapters/chapter-1/draft.txt',visible:true,focusMode:layout,onFocusMode:enabled=>{layoutChanges.push(enabled);setLayout(enabled);},onEditorOptions:options=>{directOptions=options;setAids(options);}}),createElement(WritingEditor,{...aids,documentKey:'direct-controls-fixture',value,editable:true,theme:'light',activityScope:{project:'focus_fixture',path:'chapters/chapter-1/draft.txt'},onChange:setValue,onSave:()=>{},onSelection:()=>{},onComposition:()=>{},onReady:()=>{}}));
 }
 await act(async()=>directRoot.render(createElement(DirectControlsHarness)));await animationFrames();const directView=EditorView.findFromDOM(directContainer.querySelector('.cm-editor'));
 const quick=name=>{const node=directContainer.querySelector('[data-focus-action="'+name+'"]');assert(node,'Missing direct control '+name);return node;};
 const quickClick=async name=>{await act(async()=>quick(name).click());await flush();};
 const directReads=apiCalls.length;equal(directContainer.querySelector('.focus-tools-popover').open,false);
 await quickClick('layout');equal(layoutChanges,[true]);equal(quick('layout').getAttribute('aria-pressed'),'true');await quickClick('layout');equal(layoutChanges,[true,false]);equal(apiCalls.length,directReads,'The existing focus layout toggles locally through its controlled callback');
 await quickClick('typewriter');equal(directOptions.typewriter,true);equal(quick('typewriter').getAttribute('aria-pressed'),'true');await quickClick('typewriter');equal(directOptions.typewriter,false);
 await quickClick('sound');equal(directOptions.typingSound,true);const playbackBefore=audioInstances.reduce((sum,audio)=>sum+audio.playCount,0);now+=100;
 await act(async()=>directView.dispatch({changes:{from:directView.state.doc.length,insert:'新'},annotations:Transaction.userEvent.of('input.type')}));await animationFrames();equal(audioInstances.reduce((sum,audio)=>sum+audio.playCount,0)>playbackBefore,true,'Quick sound enable reaches actual editor input');
 const stopBefore=audioInstances.reduce((sum,audio)=>sum+audio.pauseCount,0);await quickClick('sound');equal(directOptions.typingSound,false);equal(audioInstances.reduce((sum,audio)=>sum+audio.pauseCount,0)>stopBefore,true,'Quick mute immediately stops editor playback');equal(directContainer.querySelector('.focus-tools-popover').open,false);equal(EditorView.findFromDOM(directContainer.querySelector('.cm-editor')),directView,'Quick toggles never replace the editor instance');equal(apiCalls.length,directReads,'Editing aids do not call the backend');
 let mouseDownAllowed;await act(async()=>{mouseDownAllowed=quick('typewriter').dispatchEvent(new win.MouseEvent('mousedown',{bubbles:true,cancelable:true}));});equal(mouseDownAllowed,false,'Pointer quick toggles suppress the default focus transfer without disabling keyboard access');
 await quickClick('timer');equal(apiCalls.length,directReads+1);equal(directContainer.querySelector('.focus-tools-popover').open,false,'Starting a timer needs no settings popup');await advance(10000);await quickClick('timer');equal(directContainer.querySelector('.focus-countdown small').textContent,strings.paused);equal(intervals.size,0);await advance(60000);equal(directContainer.querySelector('.focus-countdown strong').textContent,'0:50');await quickClick('timer');equal(directContainer.querySelector('.focus-countdown small').textContent,strings.running);await quickClick('end');equal(apiCalls.length,directReads+3);equal(directContainer.querySelector('.focus-tools-popover').open,false,'Pause, resume and end work directly in the writing bar');
 await quickClick('timer');await advance(60000);const completedReads=apiCalls.length;await quickClick('break');equal(directContainer.querySelector('.focus-countdown span').textContent,strings.breakPhase);equal(apiCalls.length,completedReads,'Starting a break from the completion bar makes no statistics request');await quickClick('end');
 // Enable only the chosen eye reminder via the grouped settings, then act on it
 // entirely from the closed writing bar. Snoozing advances by active time only.
 const directPopover=directContainer.querySelector('.focus-tools-popover');
 await act(async()=>{directPopover.open=true;directPopover.dispatchEvent(new win.Event('toggle'));});await flush();
 const directCheckbox=key=>[...directContainer.querySelectorAll('label')].find(label=>label.textContent.startsWith(strings[key]))?.querySelector('input[type=checkbox]');
 await act(async()=>directCheckbox('enableWellbeing').click());await flush();
 const reminderGroup=[...directContainer.querySelectorAll('.focus-config')].find(node=>node.querySelector('summary')?.textContent===strings.reminderSettings);equal(reminderGroup.open,false,'Low-frequency interval settings start collapsed');await act(async()=>{reminderGroup.open=true;directCheckbox('eyeReminder').click();});await flush();
 await act(async()=>{directPopover.open=false;directPopover.dispatchEvent(new win.Event('toggle'));});await flush();
 const directActivity=async()=>{await act(async()=>window.dispatchEvent(new CustomEvent(runtime.EDITOR_ACTIVITY_EVENT,{detail:{project:'focus_fixture',path:'chapters/chapter-1/draft.txt'}})));await flush();};
 const healthReads=apiCalls.length;for(let minute=0;minute<20;minute++){await directActivity();await advance(60000);}equal(quick('rested').textContent,strings.quickRested);equal(directPopover.open,false);
 await quickClick('postpone');equal(directContainer.querySelector('[data-focus-action="rested"]'),null);equal(directContainer.querySelector('.focus-deferred-chip').textContent.includes('5:00'),true);const postponedNotices=feedback.filter(row=>row.message===strings.eyeNotice).length;
 focused=false;await act(async()=>window.dispatchEvent(new win.Event('blur')));await flush();await advance(600000);focused=true;await act(async()=>window.dispatchEvent(new win.Event('focus')));await flush();equal(directContainer.querySelector('.focus-deferred-chip').textContent.includes('5:00'),true,'Background time does not consume a postponed active-time reminder');
 for(let minute=0;minute<5;minute++){await directActivity();await advance(60000);}equal(feedback.filter(row=>row.message===strings.eyeNotice).length,postponedNotices+1,'A postponed reminder fires once after the requested active interval');equal(directContainer.querySelector('.focus-next-reminders').textContent.includes('15:00'),true,'Postponement does not reset the regular eye cycle');const activeBeforeRest=directContainer.querySelector('.focus-local-clock').textContent;await quickClick('rested');equal(directContainer.querySelector('[data-focus-action="rested"]'),null);equal(directContainer.querySelector('.focus-next-reminders').textContent.includes('20:00'),true);equal(directContainer.querySelector('.focus-local-clock').textContent,activeBeforeRest,'Quick rest acknowledgement preserves today’s activity total');equal(apiCalls.length,healthReads,'Postpone and rest actions remain entirely local');equal(directPopover.open,false);
 await act(async()=>directRoot.unmount());equal(intervals.size,0);directContainer.remove();
 const deferredClock=new runtime.ForegroundActivityClock({day,activeMs:0});deferredClock.setEnabled(true);deferredClock.typing(0);deferredClock.sample(0,day,foreground,healthOptions);deferredClock.defer(['sit','eye']);deferredClock.clearDeferred('eye');deferredClock.clearDeferred('sit');equal(deferredClock.inspect(0,foreground,healthOptions).deferredRemainingMs,0,'Turning off each affected reminder cancels its pending postponement');deferredClock.defer(['eye']);deferredClock.setEnabled(false);equal(deferredClock.inspect(0,foreground,healthOptions).deferredRemainingMs,0,'The global off switch clears postponed reminders');

 // Explicit close works both from the editor and from the settings entry. A
 // failed summary can only retry the immutable original start/end request.
 runtime.saveFocusSettings({...runtime.focusDefaults,focusMinutes:1,breakMinutes:1},storage);
 const retryContainer=document.createElement('div'),returnButton=document.createElement('button');returnButton.textContent='Fixture settings entry';document.body.append(returnButton,retryContainer);const retryRoot=createRoot(retryContainer);let retryVisible=false,retryProject=null;
 const renderRetry=async()=>{await act(async()=>retryRoot.render(createElement(FocusTools,{project:retryProject,path:'chapters/chapter-1/draft.txt',visible:retryVisible})));await flush();};
 const retryAction=name=>{const result=retryContainer.querySelector('[data-focus-action="'+name+'"]');assert(result,'Missing retry fixture action '+name);return result;};
 const retryButton=label=>{const result=[...retryContainer.querySelectorAll('button')].find(node=>node.textContent===label);assert(result,'Missing retry fixture button '+label);return result;};
 const retryClick=async name=>{await act(async()=>retryAction(name).click());await flush();};
 const closeSettings=async()=>{await act(async()=>retryContainer.querySelector('[aria-label="'+strings.closePanel+'"]').click());await flush();};
 await renderRetry();const noReadCount=apiCalls.length;await act(async()=>{returnButton.focus();window.dispatchEvent(new CustomEvent(runtime.OPEN_FOCUS_TOOLS_EVENT));});await animationFrames();equal(document.activeElement,retryContainer.querySelector('.focus-tools-panel'));await closeSettings();equal(retryContainer.querySelector('.focus-tools').hidden,true);equal(document.activeElement,returnButton,'The explicit close button returns to an available external entry');equal(apiCalls.length,noReadCount,'Opening/closing global focus settings never reads statistics');await act(async()=>{returnButton.focus();window.dispatchEvent(new CustomEvent(runtime.OPEN_FOCUS_TOOLS_EVENT));});await flush();await closeSettings();await animationFrames();equal(document.activeElement,returnButton,'A queued open-focus callback cannot steal focus after explicit close');
 retryVisible=true;retryProject='focus_fixture';await renderRetry();await retryClick('timer');await act(async()=>window.dispatchEvent(new CustomEvent(runtime.OPEN_FOCUS_TOOLS_EVENT)));await animationFrames();const whileRunningReads=apiCalls.length;await closeSettings();equal(retryContainer.querySelector('.focus-tools-popover').open,false);equal(document.activeElement,retryContainer.querySelector('.focus-tools-popover>summary'));equal(retryContainer.querySelector('.focus-countdown small').textContent,strings.running,'Closing the panel leaves the allowed timer running');equal(apiCalls.length,whileRunningReads);
 failSummaries=1;await advance(10000);await retryClick('end');equal(retryContainer.querySelector('.focus-summary-failure').textContent.includes(strings.summaryRetryHelp),true);const originalSummary=apiCalls.filter(row=>row.url.endsWith('/focus-summary')).at(-1);const frozen=JSON.parse(JSON.stringify(originalSummary.body));equal(Object.isFrozen(originalSummary.body),true);equal(Object.isFrozen(originalSummary.body.cursor),true);equal(Object.isFrozen(originalSummary.body.end_cursor),true);
 retryProject='other_fixture';await renderRetry();const boundariesBeforeRetry=apiCalls.filter(row=>row.url.endsWith('/focus-boundary')).length,postsBeforeRetry=apiCalls.filter(row=>row.url.endsWith('/focus-summary')).length;deferredSummary={};deferredSummary.promise=new Promise(resolve=>{deferredSummary.resolve=resolve;});const sameRetryButton=retryButton(strings.retrySummary);await act(async()=>{sameRetryButton.click();sameRetryButton.click();});await flush();equal(apiCalls.filter(row=>row.url.endsWith('/focus-boundary')).length,boundariesBeforeRetry,'Retry never obtains a later end boundary');equal(apiCalls.filter(row=>row.url.endsWith('/focus-summary')).length,postsBeforeRetry+1,'Repeated retry clicks share one in-flight read');const retried=apiCalls.filter(row=>row.url.endsWith('/focus-summary')).at(-1);equal(retried.url,originalSummary.url,'Retry retains the original project after navigation');equal(retried.body,frozen,'Retry retains exactly the original cursor pair');await act(async()=>deferredSummary.resolve({project_id:'focus_fixture',net_han:14,manual_han:10,ai_han:4,restore_han:0,unknown_han:0,save_count:2,recorded_until:'2041-10-03T12:01:00+08:00'}));deferredSummary=null;await flush();equal(retryContainer.querySelector('.focus-result').textContent.includes('净增 +14'),true);equal(retryContainer.querySelector('.focus-tools-popover').open,false,'A successful retry does not reopen the settings panel');
 // An unavailable end boundary cannot be reconstructed by taking a new one.
 await retryClick('timer');failBoundaries=1;const noEndPosts=apiCalls.filter(row=>row.url.endsWith('/focus-summary')).length;await retryClick('end');equal(retryContainer.querySelector('.focus-summary-failure').textContent.includes(strings.summaryBoundsUnavailable),true);equal([...retryContainer.querySelectorAll('button')].some(node=>node.textContent===strings.retrySummary),false);equal(apiCalls.filter(row=>row.url.endsWith('/focus-summary')).length,noEndPosts);equal(retryContainer.querySelector('.focus-result'),null,'An unavailable interval is never displayed as zero or a fabricated result');
 // A cancelled/new session ignores late results from a previous frozen read.
 await retryClick('timer');failSummaries=1;await retryClick('end');deferredSummary={};deferredSummary.promise=new Promise(resolve=>{deferredSummary.resolve=resolve;});await act(async()=>retryButton(strings.retrySummary).click());await flush();await retryClick('timer');await act(async()=>deferredSummary.resolve({project_id:'other_fixture',net_han:999,manual_han:999,ai_han:0,restore_han:0,unknown_han:0,save_count:1,recorded_until:'2041'}));deferredSummary=null;await flush();equal(retryContainer.querySelector('.focus-result'),null,'A late previous summary cannot overwrite a new session');equal(retryContainer.querySelector('.focus-countdown small').textContent,strings.running);await retryClick('end');await act(async()=>retryRoot.unmount());retryContainer.remove();returnButton.remove();equal(intervals.size,0);
 const malformedClock=new runtime.ForegroundActivityClock({day,activeMs:0});malformedClock.setEnabled(true);malformedClock.typing(0);malformedClock.sample(0,day,foreground,{...healthOptions,sittingMinutes:0});for(const [index,invalid] of [0,-5,NaN].entries()){malformedClock.typing((index+1)*1000);const result=malformedClock.sample((index+1)*1000,day,foreground,{...healthOptions,sittingMinutes:invalid});equal(result.reminders,[]);equal(Number.isFinite(malformedClock.inspect((index+1)*1000,foreground,{sittingMinutes:invalid}).sittingRemainingMs),true,'Invalid intervals cannot cause modulo-zero/NaN cycles');}malformedClock.defer(['eye']);malformedClock.sample(4000,'2041-10-04',foreground,healthOptions);equal(malformedClock.inspect(4000,foreground,healthOptions).deferredRemainingMs,0,'A new local day clears previous-day postponed reminders');equal(malformedClock.snapshot.activeMs,0);
 const wav=await readFile(new URL('../public/sounds/typewriter-soft.wav',import.meta.url));equal(wav.subarray(0,4).toString(),'RIFF');equal(wav.subarray(8,12).toString(),'WAVE');equal(wav.length,1324);
 console.log(`${checks} LOCAL PASS focus/wellbeing runtime and in-memory React/CodeMirror assertions. No desktop/browser automation, real audio, physical IME or user project writes performed.`);
}finally{try{await act(async()=>toolsRoot.unmount());}catch{}dom.window.close();}
