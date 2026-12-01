import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const dir=path.resolve(process.argv[2]),cfg=JSON.parse(await readFile(path.join(dir,'config.json'),'utf8'));
assert.equal(cfg.fixture,'public-demo-local-model-stub');
const url=cfg.url;assert.equal(new URL(url).hostname,'127.0.0.1');
const report={kind:'HEADLESS_BROWSER_WITH_LOCAL_PROTOCOL_STUB',checks:[],errors:[],external:[]};
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
const page=await context.newPage();page.setDefaultTimeout(15000);
const pane=page.locator('.software-assistant'),picker=pane.getByRole('combobox',{name:'对话模型',exact:true}),input=pane.getByRole('textbox',{name:'软件助手指令',exact:true});
const check=message=>{report.checks.push(message);console.log('PASS '+message)};
const original=await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path));
page.on('pageerror',e=>report.errors.push(String(e)));
await context.route('**/*',r=>{if(new URL(r.request().url()).origin!==url){report.external.push(r.request().url());return r.abort()}return r.continue()});
await context.route('**/api/studio/codex/check',r=>r.fulfill({status:200,contentType:'application/json',body:'{"codex":false,"reason":"Local fixture only"}'}));
async function eventually(fn){for(let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}assert.fail('Expected state not observed')}
const get=async route=>{const r=await context.request.get(url+route);assert(r.ok(),await r.text());return r.json()};
async function open(){await page.goto(url,{waitUntil:'networkidle'});if(await page.locator('.bookshelf-return').first().isVisible())await page.locator('.bookshelf-return').first().click();await page.locator('.manuscript-editor .cm-content').waitFor();await page.locator('[data-studio-action="ai-console"]').click();await picker.waitFor();}
async function send(message){await input.fill(message);const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/assistant/sessions');await pane.getByRole('button',{name:'发送',exact:true}).click();const r=await response;assert(r.ok(),await r.text());const body=r.request().postDataJSON(),value=await r.json();return {body,value};}
async function complete(id){await eventually(async()=>{const s=await get('/api/assistant/sessions/'+id);if(s.task?.status==='FAILED')assert.fail(s.task.error||s.output);return s.task?.status==='SUCCEEDED'});}
try{
 const session=await get('/api/session'),headers={'X-Novel-Request':session.request_token};
 const prefs=await get('/api/studio/preferences');prefs.preferences.opening='home';prefs.preferences.ui_language='zh-CN';
 assert((await context.request.put(url+'/api/studio/preferences',{headers,data:prefs.preferences})).ok());
 const settingsRoute='/api/assistant/settings?'+new URLSearchParams({project:cfg.project,persona:'assistant'}),assistantSettings=await get(settingsRoute);
 assistantSettings.model='shared::fixture-a';assert((await context.request.put(url+settingsRoute,{headers,data:assistantSettings})).ok());
 await open();await eventually(async()=>!(await picker.isDisabled()));
 await eventually(async()=>await picker.inputValue()==='shared::fixture-a');
 assert.equal(await picker.locator('optgroup').count(),2);
 assert.equal(await pane.locator('.console-model-row').evaluate(e=>getComputedStyle(e).display),'grid');
 check('The conversation composer displays models grouped under their shared provider');
 await pane.getByRole('button',{name:'管理模型',exact:true}).click();const dialog=page.locator('.provider-model-dialog');await dialog.waitFor();
 await dialog.getByRole('combobox',{name:'使用的接口',exact:true}).selectOption('shared');
 await dialog.getByRole('button',{name:'读取模型列表',exact:true}).click();await dialog.getByRole('checkbox').nth(1).waitFor();
 assert.equal(await dialog.locator('.provider-model-results').evaluate(e=>getComputedStyle(e).display),'grid');
 await page.screenshot({path:path.join(dir,'conversation-model-manager.png')});
 await dialog.getByRole('textbox',{name:'批量添加模型 ID',exact:true}).fill('invalid model');
 await dialog.getByRole('button',{name:'添加这些模型',exact:true}).click();await dialog.getByRole('alert').waitFor();
 assert(await dialog.getByRole('checkbox').first().isDisabled());await dialog.getByRole('checkbox').nth(1).check();
 await dialog.getByRole('textbox',{name:'批量添加模型 ID',exact:true}).fill('fixture-b\nfixture-c\nfixture-c');
 await dialog.getByRole('button',{name:'添加这些模型',exact:true}).click();await dialog.waitFor({state:'hidden'});
 await eventually(async()=>await picker.locator('option[value="shared::fixture-c"]').count()===1);
 let settings=await get('/api/ai/settings');let shared=settings.providers.find(p=>p.provider_id==='shared');
 assert.deepEqual(shared.available_models.map(m=>m.id),['fixture-a','fixture-b','fixture-c']);assert(shared.credential_status.configured);assert.equal(shared.default_model,'fixture-a');assert.equal(shared.available_models[0].parameters.temperature,.2);
 check('Discovery and manual batch additions deduplicate models while preserving the existing key, default and parameters');
 await input.fill('保留尚未发送的输入');await picker.selectOption('shared::fixture-a');assert.equal(await input.inputValue(),'保留尚未发送的输入');
 await pane.getByRole('tab',{name:'模型与权限',exact:true}).click();const controls=pane.locator('.ai-controls');
 await eventually(async()=>await controls.getByRole('combobox',{name:'本轮具体模型',exact:true}).inputValue()==='shared::fixture-a');
 await controls.getByRole('combobox',{name:'思考强度',exact:true}).selectOption('high');await pane.getByRole('tab',{name:'当前任务',exact:true}).click();
 const first=await send('HOLD_FIRST：仅测试模型 A 的问答。');assert.equal(first.body.model,'shared::fixture-a');
 await eventually(async()=>(await get('/api/test-model-requests')).requests.length===1);
 await picker.selectOption('shared::fixture-b');await complete(first.value.id);
 let requests=(await get('/api/test-model-requests')).requests;
 assert.equal(requests[0].model,'fixture-a');assert(requests[0].key_matches);assert.equal(requests[0].parameters.reasoning_effort,'high');
 const second=await send('第二条消息用模型 B。');assert.equal(second.body.model,'shared::fixture-b');assert.equal(second.body.ai_controls.model,'shared::fixture-b');assert.deepEqual(second.body.ai_controls.parameters,{});await complete(second.value.id);
 requests=(await get('/api/test-model-requests')).requests;assert.equal(requests[1].model,'fixture-b');assert(requests[1].key_matches);assert(!('reasoning_effort' in requests[1].parameters));assert(requests[1].has_prior_discussion);
 check('Switching during a request leaves that request on A; the next message uses B with the same key and retained discussion, without A’s reasoning parameter');
 await eventually(async()=>await pane.getByRole('button',{name:'停止当前任务',exact:true}).count()===0);
 await page.screenshot({path:path.join(dir,'conversation-models-wide.png')});
 await open();await eventually(async()=>await picker.inputValue()==='shared::fixture-b');
 check('The chosen model persists across reloads');
 await picker.selectOption('other::fixture-a');const third=await send('检查另一个接口的同名模型。');await complete(third.value.id);
 requests=(await get('/api/test-model-requests')).requests;assert.equal(requests[2].provider,'other');assert(requests[2].key_matches);assert.equal(requests[2].model,'fixture-a');
 check('Identical model IDs on different providers route to the correct provider and its key');
 await picker.selectOption('shared::fixture-b');await eventually(async()=>(await get('/api/ai/controls?'+new URLSearchParams({project:cfg.project,feature:'assistant',session:'persona-assistant'}))).model==='shared::fixture-b');
 settings=await get('/api/ai/settings');shared=settings.providers.find(p=>p.provider_id==='shared');const {credential_status,agent_status,...updated}=shared;updated.available_models=updated.available_models.filter(m=>m.id!=='fixture-b');
 assert((await context.request.put(url+'/api/ai/providers',{headers,data:updated})).ok());await page.evaluate(()=>window.dispatchEvent(new Event('ai-settings-changed')));
 await input.fill('不可回退发送');await eventually(async()=>await pane.getByRole('button',{name:'发送',exact:true}).isDisabled());assert.equal(await picker.inputValue(),'shared::fixture-b');assert(!await picker.isDisabled());
 await picker.selectOption('shared::fixture-c');await eventually(async()=>!await pane.getByRole('button',{name:'发送',exact:true}).isDisabled());assert.equal(await input.inputValue(),'不可回退发送');
 check('A removed model blocks sending without silently changing providers; another model can be selected without losing input');
 await page.setViewportSize({width:720,height:650});const box=await picker.boundingBox();assert(box.width>100&&box.x>=0&&box.x+box.width<=720);await page.screenshot({path:path.join(dir,'conversation-models-compact.png')});
 await page.locator('.studio').evaluate(e=>e.dir='rtl');const rtl=await picker.boundingBox();assert(rtl.x>=0&&rtl.x+rtl.width<=720);
 check('The picker remains usable in compact and RTL layouts');
 assert.deepEqual(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path)),original);assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);assert.equal(requests.length,3);
 report.result='PASS';report.upstream_requests=requests;
}catch(e){report.result='FAIL';report.failure=String(e);report.visible=(await page.locator('body').innerText()).slice(-3500);await page.screenshot({path:path.join(dir,'model-failure.png')}).catch(()=>{});throw e}
finally{await writeFile(path.join(dir,'conversation-models-report.json'),JSON.stringify(report,null,2));await browser.close();}
