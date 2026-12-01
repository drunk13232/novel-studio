import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile,writeFile,readdir,rename} from 'node:fs/promises';
import path from 'node:path';
const dir=path.resolve(process.argv[2]),cfg=JSON.parse(await readFile(path.join(dir,'config.json'),'utf8'));
assert.equal(cfg.fixture,'public-demo-only');
const url=process.argv[3]||cfg.url;
assert.equal(new URL(url).hostname,'127.0.0.1');
const A=JSON.parse(await readFile('web/frontend/public/locales/zh-CN/assistant.json','utf8'));
const report={checks:[],errors:[],external:[],responses:[],mode:url===cfg.url?'production':'development'};
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1366,height:768},locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
const page=await context.newPage();page.setDefaultTimeout(15000);
const pane=page.locator('.software-assistant'),input=pane.getByRole('textbox',{name:A.softwareAssistantInstruction,exact:true});
const btn=(name,scope=pane)=>scope.getByRole('button',{name,exact:true});
const tab=key=>pane.getByRole('tab',{name:A['consoleTab_'+key],exact:true});
const check=text=>{report.checks.push(text);console.log('PASS '+text)};
const original=await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8');
page.on('pageerror',e=>report.errors.push(String(e)));page.on('response',async r=>{if(r.status()>=400)report.responses.push({path:new URL(r.url()).pathname,status:r.status(),detail:(await r.text().catch(()=>'' )).slice(0,300)})});
await context.route('**/*',r=>{if(new URL(r.request().url()).origin!==new URL(url).origin){report.external.push(r.request().url());return r.abort()}return r.continue()});
await context.route('**/api/studio/codex/check',r=>r.fulfill({status:200,contentType:'application/json',body:'{"codex":false,"reason":"Isolated without AI"}'}));
async function eventually(fn){for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}assert.fail('Expected state not observed');}
async function quick(name){const q=pane.locator('.console-quick-section');if(!await q.evaluate(e=>e.open))await q.locator('summary').first().click();await btn(name).click();}
async function complete(){await pane.locator('.console-current-task .assistant-source[data-task-status="SUCCEEDED"]').first().waitFor();}
try{
 const session=await(await context.request.get(url+'/api/session')).json(),headers={'X-Novel-Request':session.request_token};
 for(const asset of ['themes/paper-grain.svg','themes/quiet-pages.svg','sounds/typewriter-soft.wav']){
  const response=await context.request.get(url+'/'+asset);assert(response.ok(),asset+' unavailable');assert.deepEqual(await response.body(),await readFile('web/frontend/public/'+asset));
 }
 assert.equal((await context.request.get(url+'/themes/.env')).status(),404);
 check('Theme textures and offline typing sound are served byte-for-byte from curated public resources');
 const prefs=await(await context.request.get(url+'/api/studio/preferences')).json();prefs.preferences.opening='home';prefs.preferences.appearance='moon';
 await context.request.put(url+'/api/studio/preferences',{headers,data:prefs.preferences});
 await page.goto(url,{waitUntil:'networkidle'});await page.locator('.bookshelf-return').first().click();await page.locator('.manuscript-editor .cm-content').waitFor();
 await page.locator('[data-studio-action="ai-console"]').click();await input.waitFor();await eventually(()=>input.evaluate(e=>document.activeElement===e));check('Opening the console focuses the instruction without an extra click');
 await input.fill('尚未发送的要求');
 await input.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true});assert(await pane.isVisible());check('Composition Escape does not dismiss the console');
 await page.keyboard.press('Escape');assert(!await pane.isVisible());assert(await page.locator('[data-studio-action="ai-console"]').evaluate(e=>document.activeElement===e));check('Escape closes the panel and returns focus to the launcher');
 await page.locator('[data-studio-action="ai-console"]').click();await eventually(()=>input.evaluate(e=>document.activeElement===e));assert.equal(await input.inputValue(),'尚未发送的要求');
 await tab('task').focus();await page.keyboard.press('End');assert.equal(await tab('settings').getAttribute('aria-selected'),'true');
 assert(!await pane.locator('footer').isVisible());const area=await pane.locator('.assistant-conversation').boundingBox();assert(area.height>300);
 const model=pane.locator('.ai-controls select').first();const selected=await model.inputValue();await pane.locator('.ai-controls').getByRole('button',{name:'高级控制',exact:true}).click();await page.locator('.ai-control-dialog').waitFor();await page.keyboard.press('Escape');await page.locator('.ai-control-dialog').waitFor({state:'hidden'});assert(await pane.isVisible());await tab('settings').focus();check('Escape dismisses the nested model dialog without closing the console');
 await page.screenshot({path:path.join(dir,'after-settings.png')});
 await page.keyboard.press('Home');assert.equal(await tab('task').getAttribute('aria-selected'),'true');
 await tab('settings').click();assert.equal(await model.inputValue(),selected);await tab('task').click();check('Model settings have their own readable scroll area and retain values across keyboard tab navigation');
 await tab('history').click();await pane.getByText(A.consoleHistoryEmpty,{exact:true}).waitFor();check('A new conversation has a useful history empty state');
 await tab('task').click();await quick(A.consoleStatus);await complete();assert((await pane.locator('.console-current-task .assistant-source').innerText()).includes(A.consoleState_executed));assert(!(await pane.locator('.console-current-task .assistant-source').innerText()).includes('SUCCEEDED'));check('A real Action is displayed with a human-readable verified status');
 await tab('tools').click();const filter=pane.getByRole('searchbox',{name:A.consoleToolSearch,exact:true});await filter.fill('open_writing_tool');await eventually(async()=>await pane.locator('.console-capability').count()===1);assert((await pane.locator('.console-capability').innerText()).includes('open_writing_tool'));await filter.fill('not-an-action-zzzz');await pane.getByText(A.consoleNoTools,{exact:true}).waitFor();check('Available actions are searchable from the actual registry, including empty matches');
 await tab('history').click();const search=pane.getByRole('searchbox',{name:A.consoleHistorySearch,exact:true});await search.fill('不存在的讨论-zzzz');await pane.getByText(A.consoleHistoryNoMatch,{exact:true}).waitFor();await btn(A.consoleClearSearch).click();await pane.locator('.console-history-row').first().waitFor();check('History search has a clear no-results recovery');
 await search.fill(A.consoleStatus);await eventually(async()=>await pane.locator('.console-history-row').count()===1);assert.equal(await pane.locator('.console-history-row').count(),1);await btn(A.consoleViewResult).first().click();await pane.locator('.console-current-task').waitFor();check('Search shows one result per task and opens the matching actual receipt');
 // Synthetic archive rows exercise pagination/search without any AI call or private data.
 const scopeDir=path.join(dir,'app-data/workspaces');let chatFile;
 for(const ns of await readdir(scopeDir)){const base=path.join(scopeDir,ns,'assistant-conversations');let index;try{index=JSON.parse(await readFile(path.join(base,'scopes.json'),'utf8'))}catch{continue}for(const [id,value] of Object.entries(index))if(value.project===cfg.project&&value.persona==='assistant'&&value.model==='codex-software')chatFile=path.join(base,id+'.json')}
 assert(chatFile,'Expected the real persisted conversation store');const stored=JSON.parse(await readFile(chatFile,'utf8'));
 const fake=(id,instruction)=>({id,at:'2025-01-01T00:00:00Z',instruction,output:'Synthetic archive fixture; no AI generation.',status:'SUCCEEDED',pending_confirmation:false,provider:'Synthetic history fixture',model:'Fixture',steps:[],ai_metadata:{}});
 const older=fake('synthetic-archive','历史长尾唯一档案'),padding=Array.from({length:45},(_,i)=>fake('synthetic-padding-'+i,'合成分页记录-'+i));
 await writeFile(chatFile+'.tmp',JSON.stringify([older,...padding,...stored]));await rename(chatFile+'.tmp',chatFile);
 await tab('history').click();await search.fill(older.instruction);await eventually(async()=>await pane.locator('.console-history-row[data-history-id="synthetic-archive"]').count()===1);
 await pane.locator('[data-history-id="synthetic-archive"]').getByRole('button',{name:A.consoleViewResult,exact:true}).click();await pane.locator('.console-current-task[data-session="synthetic-archive"]').waitFor();assert((await pane.locator('.assistant-reply').innerText()).includes(older.output));check('A synthetic historical record outside the recent page opens its saved result from search');

 await quick(A.consoleProofread);await pane.locator('.assistant-confirm').waitFor();await eventually(async()=>(await pane.locator('.console-current-task .assistant-source').innerText()).includes(A.consoleState_confirmation));const approvalSession=await pane.locator('.console-current-task').getAttribute('data-session');await eventually(async()=>{const state=await(await context.request.get(url+'/api/assistant/sessions/'+approvalSession)).json();return state.execution_status==='WAITING_CONFIRMATION'&&state.task.status==='SUCCEEDED'&&!state.task.error});
 await input.focus();await page.keyboard.press('Escape');assert(!await pane.isVisible());const pendingState=await(await context.request.get(url+'/api/assistant/sessions/'+approvalSession)).json();assert.equal(pendingState.execution_status,'WAITING_CONFIRMATION');
 await page.locator('[data-studio-action="ai-console"]').click();await pane.locator('.assistant-confirm').waitFor();
 await tab('history').click();const oldRow=pane.locator('.console-history-row[data-history-id="synthetic-archive"]');await oldRow.waitFor();await oldRow.getByRole('button',{name:A.consoleViewResult,exact:true}).click();await pane.locator('.console-active-banner').waitFor();assert(!await pane.locator('.assistant-confirm').isVisible());
 await btn(A.consoleShowActive).click();await pane.locator('.assistant-confirm').waitFor();check('Closing does not cancel a pending operation; past results and the current confirmation remain distinct');
await btn(A.rejectThisOperation).click();await eventually(async()=>(await pane.locator('.console-current-task .assistant-source').innerText()).includes(A.consoleState_rejected));assert.equal(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8'),original);check('Waiting and rejection statuses are honest, and rejecting leaves the manuscript unchanged');
 await quick(A.consoleProofread);await pane.locator('.assistant-confirm').waitFor();await btn(A.confirmThisOperation).click();await pane.locator('.assistant-child-task').waitFor();await eventually(async()=>await pane.locator('.assistant-child-task .assistant-source').getAttribute('data-task-status')==='SUCCEEDED');check('Confirmed proofreading produces a real local report in the new layout');
 await page.setViewportSize({width:1920,height:1080});await eventually(async()=>await page.locator('.studio').getAttribute('data-console-docked')==='true');
 const surface=await page.locator('.studio-primary').boundingBox(),side=await pane.boundingBox();assert(surface.x+surface.width<=side.x+2);
 await page.screenshot({path:path.join(dir,'after-wide.png')});check('On a wide logical viewport the console and manuscript have separate visible space');
 await btn(A.consoleFullView).click();await eventually(async()=>await page.locator('.studio').getAttribute('data-console-docked')==='false');assert((await pane.boundingBox()).width>900);await btn(A.consoleCompactView).click();
 await page.setViewportSize({width:900,height:650});await eventually(async()=>await page.locator('.studio').getAttribute('data-console-docked')==='false');let box=await pane.boundingBox();assert(box.x>=0&&box.x+box.width<=901);assert(await input.isVisible());
 await tab('settings').click();assert((await pane.locator('.assistant-conversation').boundingBox()).height>280);await tab('task').click();await page.screenshot({path:path.join(dir,'after-compact.png')});check('Expanded and compact layouts stay within bounds with independently scrollable controls');
 const root=page.locator('.studio');
 for(const [appearance,instruction] of [['moon','切换月白纸笺主题'],['mist','切换青岚书房主题'],['night','切换夜墨星河主题']]){
  await input.fill(instruction);const responsePromise=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/assistant/sessions');await btn(A.send).click();const response=await responsePromise;assert(response.ok(),await response.text());const themeTask=await response.json();
  await pane.locator('.console-current-task[data-session="'+themeTask.id+'"] .assistant-source[data-task-status="SUCCEEDED"]').waitFor();assert.equal(themeTask.model,'LOCAL_ACTION');
  await eventually(()=>page.evaluate(value=>document.documentElement.dataset.appearance===value,appearance));
  const saved=(await(await context.request.get(url+'/api/studio/preferences')).json()).preferences;assert.equal(saved.workspaces[cfg.project]?.appearance||saved.appearance,appearance);
  assert(await pane.isVisible());assert((await input.boundingBox()).height>40);
  if(appearance==='night'){const color=await pane.evaluate(e=>getComputedStyle(e).backgroundColor);assert(color.match(/\d+/g).slice(0,3).map(Number).reduce((a,b)=>a+b,0)<300,'Expected a genuinely dark console surface');}
 }

 check('Light, green and dark themes render the same controls without page errors');
 await page.setViewportSize({width:1920,height:1080});await root.evaluate(e=>{e.style.zoom='1.5';e.style.setProperty('--ui-scale','1.5');});await page.dispatchEvent('body','resize').catch(()=>{});
 await page.evaluate(()=>window.dispatchEvent(new Event('resize')));await eventually(async()=>await root.getAttribute('data-console-docked')==='false');box=await pane.boundingBox();assert(box.x>=0&&box.x+box.width<=1921);check('150% application scaling uses available logical width and does not force docking');
 await root.evaluate(e=>{e.style.zoom='1';e.style.setProperty('--ui-scale','1');e.dir='rtl'});await page.evaluate(()=>window.dispatchEvent(new Event('resize')));await eventually(async()=>{const b=await pane.boundingBox();return b.x<40});box=await pane.boundingBox();assert(box.x>=0&&box.x+box.width<=1921);await tab('task').focus();await page.keyboard.press('ArrowLeft');assert.equal(await tab('history').getAttribute('aria-selected'),'true');check('RTL positioning and reversed keyboard tab direction work');
 await root.evaluate(e=>{e.dir='ltr'});await page.evaluate(()=>window.dispatchEvent(new Event('resize')));await tab('task').click();await btn(A.closeSoftwareAssistant).click();
 const cm=page.locator('.manuscript-editor .cm-content[contenteditable=true]');await cm.click();await page.keyboard.press('Control+End');await page.keyboard.insertText('视觉优化隔离保存检查。');await page.keyboard.press('Control+s');await eventually(async()=>(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8')).includes('视觉优化隔离保存检查。'));await page.reload({waitUntil:'networkidle'});await page.locator('.bookshelf-return').first().click();await cm.waitFor();assert((await cm.innerText()).includes('视觉优化隔离保存检查。'));check('Ordinary editing, Ctrl+S and reopen work with the console closed and AI offline');
 const english=JSON.parse(await readFile('web/frontend/public/locales/en/assistant.json','utf8'));
 const englishPrefs=await(await context.request.get(url+'/api/studio/preferences')).json();englishPrefs.preferences.ui_language='en';await context.request.put(url+'/api/studio/preferences',{headers,data:englishPrefs.preferences});
 await page.reload({waitUntil:'networkidle'});await page.locator('.bookshelf-return').first().click();await cm.waitFor();await page.locator('[data-studio-action="ai-console"]').click();
 await pane.getByRole('tab',{name:english.consoleTab_settings,exact:true}).click();await pane.getByText(english.consoleSettingsHelp,{exact:true}).waitFor();await page.screenshot({path:path.join(dir,'after-english-night.png')});
 englishPrefs.preferences.ui_language='zh-CN';await context.request.put(url+'/api/studio/preferences',{headers,data:englishPrefs.preferences});check('English console controls and help resolve through the existing language system');

 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);assert.deepEqual(report.responses,[]);report.result='BROWSER_PASS';
}catch(e){report.result='FAIL';report.failure=String(e);report.visible=(await page.locator('body').innerText()).slice(-3500);await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});throw e}
finally{await writeFile(path.join(dir,'polish-ui.json'),JSON.stringify(report,null,2));await browser.close()}
