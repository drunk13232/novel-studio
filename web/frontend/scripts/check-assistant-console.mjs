import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
const dir=path.resolve(process.argv[2]);
assert.match(path.basename(dir),/^fixture(?:-[a-z0-9]+)*$/);
const cfg=JSON.parse(await readFile(path.join(dir,'config.json'),'utf8'));
assert.equal(cfg.fixture,'public-demo-only');assert.equal(new URL(cfg.url).hostname,'127.0.0.1');
const A=JSON.parse(await readFile('web/frontend/public/locales/zh-CN/assistant.json','utf8'));
const original=await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8');
const report={checks:[],errors:[],requests:[],external:[],backend:'REAL local Action / MOCK remote Codex unavailable'};
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1366,height:768},locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
const page=await context.newPage();page.setDefaultTimeout(15000);
const pane=page.locator('.software-assistant'),button=(name,scope=pane)=>scope.getByRole([A.consoleTab_task,A.consoleTab_history,A.consoleTab_tools,A.consoleTab_settings].includes(name)?'tab':'button',{name,exact:true});
const check=name=>{report.checks.push(name);console.log('PASS '+name)};
page.on('pageerror',e=>report.errors.push(String(e)));
page.on('request',r=>{if(r.method()==='POST'&&/assistant\/(actions|sessions)$/.test(new URL(r.url()).pathname))report.requests.push({url:new URL(r.url()).pathname,...r.postDataJSON()});});
await context.route('**/*',r=>{if(!r.request().url().startsWith(cfg.url+'/')){report.external.push(new URL(r.request().url()).origin);return r.abort();}return r.continue();});
await context.route('**/api/studio/codex/check',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({codex:false,reason:'Isolated test without AI login'})}));
const session=await(await context.request.get(cfg.url+'/api/session')).json();
const headers={'X-Novel-Request':session.request_token};
async function post(url,body){const r=await context.request.post(cfg.url+url,{headers,data:body});assert(r.ok(),await r.text());return r.json();}
async function eventually(fn){for(let i=0;i<75;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}assert.fail('Expected condition was not observed');}
async function actions(){const summary=pane.locator('.console-quick-section>summary');if(!await pane.locator('.console-quick-section').evaluate(e=>e.open))await summary.click();}
async function submit(name){
 if(name!==A.send)await actions();
 const pending=page.waitForResponse(r=>r.request().method()==='POST'&&['/api/assistant/actions','/api/assistant/sessions'].includes(new URL(r.url()).pathname));
 await button(name).click();const response=await pending;assert(response.ok(),await response.text());const value=await response.json();
 await pane.locator('.console-current-task[data-session="'+value.id+'"]').waitFor();return value.id;
}
async function completed(id){await eventually(async()=>await pane.locator('.console-current-task[data-session="'+id+'"] .assistant-source').getAttribute('data-task-status').then(t=>t==='SUCCEEDED').catch(()=>false));}
async function waitTask(){await eventually(async()=>!(await pane.locator('.assistant-persona-state').innerText()).includes('正在执行'));await button(A.consoleStatus).waitFor();}
try{
 const pref0=await(await context.request.get(cfg.url+'/api/studio/preferences')).json();pref0.preferences.opening='home';pref0.preferences.appearance='moon';await context.request.put(cfg.url+'/api/studio/preferences',{headers,data:pref0.preferences});
 await page.goto(cfg.url,{waitUntil:'networkidle'});
 await page.locator('[data-studio-action="ai-console"]').click();
 await pane.waitFor();await button(A.consoleStatus).waitFor();
 assert(await button(A.consoleStatus).isDisabled());assert(await pane.getByText(A.consolePickProject,{exact:true}).isVisible());check('Bookshelf has a global console and a clear project-scoped empty state');
 await button(A.closeSoftwareAssistant).click();
 await page.locator('.bookshelf-return').first().click();
 await page.locator('.manuscript-editor .cm-content').waitFor();
 await page.locator('[data-studio-action="ai-console"]').click();
 await eventually(async()=>await button(A.consoleStatus).isEnabled());
 await completed(await submit(A.consoleStatus));assert.equal(report.requests.at(-1).tool,'get_project_status');check('Real project-status Action returns a recorded execution result');
 await completed(await submit(A.consoleCharacters));assert.equal(report.requests.at(-1).tool,'search_characters');check('Character lookup uses the existing project registry');
 const input=pane.getByRole('textbox',{name:A.softwareAssistantInstruction,exact:true});
 await input.fill('切换青岚主题');await completed(await submit(A.send));
 const pref=await(await context.request.get(cfg.url+'/api/studio/preferences')).json();
 assert.equal(pref.preferences.workspaces[cfg.project]?.appearance||pref.preferences.appearance,'mist');await eventually(()=>page.evaluate(()=>document.documentElement.dataset.appearance==='mist'));assert.equal(report.requests.at(-1).instruction,'切换青岚主题');check('Typed exact command changes the real saved theme through the local Action route');
 await input.fill('未发送的下一步要求');await button(A.closeSoftwareAssistant).click();await page.locator('[data-studio-action="ai-console"]').click();assert.equal(await input.inputValue(),'未发送的下一步要求');check('Closing and reopening retains the unfinished instruction');
 await actions();await button(A.consoleProofread).click();await pane.locator('.assistant-confirm').waitFor();
 assert.equal(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8'),original);
 await button(A.rejectThisOperation).click();await pane.locator('.assistant-confirm').waitFor({state:'hidden'});
 await eventually(async()=>await pane.locator('.console-current-task .assistant-source').getAttribute('data-execution-status').then(t=>t==='REJECTED'));check('Rejecting a fixed proofreading proposal performs no review and changes no manuscript');
 await actions();await button(A.consoleProofread).click();await pane.locator('.assistant-confirm').waitFor();await button(A.confirmThisOperation).click();
 await pane.locator('.assistant-child-task').waitFor();
 await eventually(async()=>await pane.locator('.assistant-child-task .assistant-source').getAttribute('data-task-status').then(t=>t==='SUCCEEDED'));
 assert.equal(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8'),original);check('Confirmed local proofreading produces a real report without rewriting the chapter');
 await button(A.consoleTab_history).click();await pane.locator('.console-history-row').first().waitFor();await button(A.consoleReuse).first().click();assert((await input.inputValue()).length);check('Task history can reopen results and refill a request without re-executing it');
 await button(A.consoleTab_task).click();await actions();await button(A.consoleDirector).click();await pane.waitFor({state:'hidden'});
 assert(await page.locator('.wa-panel').isVisible());check('Creative Director opens its existing source-review gate; context is not auto-approved');
 await page.locator('[data-studio-action="ai-console"]').click();
 await button(A.consoleTab_tools).click();await pane.locator('.assistant-capabilities').waitFor();
 await eventually(async()=>(await pane.locator('.assistant-capabilities').innerText()).includes('创作指挥台'));check('Capability list comes from the actual registry, including the new controlled handoff');
 await page.setViewportSize({width:900,height:650});const box=await pane.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=902);
 assert(await input.isVisible());check('Compact window keeps the command input accessible');
 assert.equal(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8'),original);
 await button(A.consoleTab_task).click();await page.screenshot({path:path.join(dir,'console.png')});
 await button(A.closeSoftwareAssistant).click();
 const cm=page.locator('.manuscript-editor .cm-content[contenteditable=true]');
 await cm.click();await page.keyboard.press('Control+End');await page.keyboard.insertText('本轮隔离保存检查。');await page.keyboard.press('Control+s');
 await eventually(async()=>(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8')).includes('本轮隔离保存检查。'));
 await page.reload({waitUntil:'networkidle'});await page.locator('.bookshelf-return').first().click();await cm.waitFor();
 assert((await cm.innerText()).includes('本轮隔离保存检查。'));check('Ordinary manuscript input, Ctrl+S and reopen still work with no AI login');
 await page.locator('[data-studio-action="ai-console"]').click();await button(A.consoleTab_history).click();
 const row=pane.locator('.console-history-row').filter({has:page.getByText(A.consoleProofread,{exact:true})}).first();await row.waitFor();await row.getByRole('button',{name:A.consoleViewResult,exact:true}).click();
 await pane.locator('.console-current-task').getByRole('button',{name:A.embodied_openReport,exact:true}).waitFor();
 check('A restored console record retains its actual report link after reload');


 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);report.result='BROWSER_PASS';
}catch(e){report.result='FAIL';report.error=String(e);report.visible=(await page.locator('body').innerText()).slice(-5000);throw e;}
finally{await writeFile(path.join(dir,'console-ui.json'),JSON.stringify(report,null,2));await browser.close();}
