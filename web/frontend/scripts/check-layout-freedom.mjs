import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const dir=path.resolve(process.argv[2]),cfg=JSON.parse(await readFile(path.join(dir,'config.json'),'utf8'));
assert.equal(cfg.fixture,'public-demo-only');const url=cfg.url;assert.equal(new URL(url).hostname,'127.0.0.1');
const I=JSON.parse(await readFile('web/frontend/public/locales/zh-CN/interaction.json','utf8'));
const A=JSON.parse(await readFile('web/frontend/public/locales/zh-CN/assistant.json','utf8'));
const report={checks:[],errors:[],external:[],http:[],expectedHttp:[]};
const browser=await chromium.launch({channel:'msedge',headless:true}),context=await browser.newContext({viewport:{width:1920,height:1080},locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'}),page=await context.newPage();
page.setDefaultTimeout(15000);const cm=page.locator('.manuscript-editor .cm-content[contenteditable=true]'),pane=page.locator('.software-assistant'),dialog=page.locator('.workspace-customizer');
const btn=(name,scope=dialog)=>scope.getByRole('button',{name,exact:true}),text=k=>I[k];
const check=x=>{report.checks.push(x);console.log('PASS '+x)};
page.on('pageerror',e=>report.errors.push(String(e)));page.on('response',r=>{if(r.status()>=400)report.http.push([new URL(r.url()).pathname,r.status()])});
await context.route('**/*',r=>{if(new URL(r.request().url()).origin!==new URL(url).origin){report.external.push(r.request().url());return r.abort()}return r.continue()});
await context.route('**/api/studio/codex/check',r=>r.fulfill({status:200,contentType:'application/json',body:'{"codex":false,"reason":"Isolated without AI"}'}));
async function eventually(fn){for(let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}assert.fail('Expected state not observed')}
async function pref(){return (await(await context.request.get(url+'/api/studio/preferences')).json()).preferences}
async function customize(){await page.locator('.workspace-layout-menu>summary').click();await page.locator('.layout-customize-entry').click();await dialog.waitFor()}
async function sameEditor(){assert(await cm.evaluate(e=>e===window.__retainedEditor),'Editor remounted during arrangement')}
// CodeMirror renders only the viewport; its text buffer is the undo assertion target.
const editorText=()=>cm.evaluate(el=>el.cmTile.root.view.state.doc.toString());
try{
 const session=await(await context.request.get(url+'/api/session')).json(),headers={'X-Novel-Request':session.request_token},prefs=await pref();prefs.opening='home';prefs.ui_language='zh-CN';prefs.autosave=false;
 assert((await context.request.put(url+'/api/studio/preferences',{headers,data:prefs})).ok());
 await page.goto(url,{waitUntil:'networkidle'});await page.locator('.bookshelf-return').first().click();await cm.waitFor();const original=await editorText();
 await cm.evaluate(e=>window.__retainedEditor=e);await cm.click();await page.keyboard.press('Control+End');await page.keyboard.insertText('布局切换期间保留的隔离输入。');const edited=await editorText();
 await customize();await dialog.getByLabel(text('navigationPosition'),{exact:true}).selectOption('end');await dialog.getByLabel(text('referencePosition'),{exact:true}).selectOption('bottom');
 await dialog.getByRole('checkbox',{name:text('showReference'),exact:true}).check();await dialog.getByLabel(text('consolePosition'),{exact:true}).selectOption('start');await dialog.getByLabel(text('consoleDisplay'),{exact:true}).selectOption('overlay');await dialog.getByRole('spinbutton',{name:text('consoleWidth'),exact:true}).fill('620');
 await sameEditor();assert.equal(await editorText(),edited);check('Panel placement and width preserve the live editor and unsaved manuscript');
 await dialog.getByLabel(text('addQuickTool'),{exact:true}).selectOption('plans');
 let tools=await dialog.locator('[data-quick-tool]').evaluateAll(e=>e.map(x=>x.dataset.quickTool));assert.equal(tools.at(-1),'plans');
 const planned=dialog.locator('[data-quick-tool="plans"]');await planned.getByRole('button').nth(0).click();tools=await dialog.locator('[data-quick-tool]').evaluateAll(e=>e.map(x=>x.dataset.quickTool));assert.equal(tools.at(-2),'plans');
 await dialog.locator('[data-quick-tool="world"]').getByRole('button').last().click();const expected=await dialog.locator('[data-quick-tool]').evaluateAll(e=>e.map(x=>x.dataset.quickTool));
 await dialog.getByRole('textbox',{name:text('layoutName'),exact:true}).fill('资料核对');await btn(text('saveNamedLayout')).click();const saved=dialog.locator('.workspace-saved-layout').first();await saved.waitFor();await saved.getByRole('button',{name:text('renameLayout'),exact:true}).click();await saved.getByRole('textbox',{name:text('renameLayout'),exact:true}).fill('写作与资料');await saved.getByRole('button',{name:'保存',exact:true}).click();await saved.getByText('写作与资料',{exact:true}).waitFor();check('Quick shortcuts can be added, removed and ordered; named layouts can be created and renamed');
 await btn(text('doneCustomizing')).click();let nav=await page.locator('.studio-nav').boundingBox(),center=await page.locator('.studio-center').boundingBox();assert(nav.x>center.x);const primary=await page.locator('.desk-primary').boundingBox(),reference=await page.locator('.desk-reference-panel').boundingBox();assert(reference.y>=primary.y+primary.height-3);
 assert.deepEqual(await page.locator('.navigation-primary [data-studio-page]').evaluateAll(e=>e.map(x=>x.dataset.studioPage)),expected);
 await cm.focus();await page.keyboard.press('Control+z');assert.equal(await editorText(),original);await sameEditor();check('Navigation moves to the other side, references move below, shortcut order is applied and editor undo survives');
 await page.locator('.desk-separator').focus();await page.keyboard.press('ArrowUp');await sameEditor();check('The existing split separator remains keyboard-resizable vertically');
 await eventually(async()=>{const p=await pref();return p.workspaces[cfg.project]?.saved_layouts?.[0]?.name==='写作与资料'&&p.workspaces[cfg.project]?.view?.console_width===620});
 await page.locator('[data-studio-action="ai-console"]').click();await pane.waitFor();const input=pane.getByRole('textbox',{name:A.softwareAssistantInstruction,exact:true});await input.fill('尚未发送的要求');assert.equal(await pane.getAttribute('data-side'),'start');assert.equal(await page.locator('.studio').getAttribute('data-console-docked'),'false');assert((await pane.boundingBox()).x<40);
 await pane.getByRole('separator',{name:A.consoleResizeConsole,exact:true}).focus();await page.keyboard.press('ArrowRight');await eventually(async()=>await pane.getByRole('separator').getAttribute('aria-valuenow')==='630');
 await pane.locator('.console-placement>summary').click();await pane.getByLabel(A.consoleConsoleDisplay,{exact:true}).selectOption('auto');await eventually(async()=>await page.locator('.studio').getAttribute('data-console-docked')==='true');let surface=await page.locator('.studio-primary').boundingBox(),consoleBox=await pane.boundingBox();assert(surface.x>=consoleBox.x+consoleBox.width-2);
 await pane.getByLabel(A.consoleConsoleSide,{exact:true}).selectOption('end');await eventually(async()=>{const surface=await page.locator('.studio-primary').boundingBox(),box=await pane.boundingBox();return surface.x+surface.width<=box.x+2});assert.equal(await input.inputValue(),'尚未发送的要求');check('Console side, overlay/docking and keyboard width changes work without losing the input');
 await pane.locator('.console-placement>summary').click();await pane.getByRole('button',{name:A.closeSoftwareAssistant,exact:true}).click();
 const beforeNav=await page.locator('.studio-nav').boundingBox(),resizer=await page.locator('.studio-nav>.panel-resizer').boundingBox();await page.mouse.move(resizer.x+resizer.width/2,resizer.y+80);await page.mouse.down();await page.mouse.move(resizer.x-30,resizer.y+80,{steps:6});await page.mouse.up();assert((await page.locator('.studio-nav').boundingBox()).width>beforeNav.width+20);check('Dragging the navigation boundary follows its changed side');
 await customize();await dialog.getByLabel(text('navigationPosition'),{exact:true}).selectOption('start');await dialog.getByLabel(text('referencePosition'),{exact:true}).selectOption('end');await dialog.locator('.workspace-saved-layout').first().getByRole('button',{name:text('applySavedLayout'),exact:true}).click();assert.equal(await dialog.getByLabel(text('navigationPosition'),{exact:true}).inputValue(),'end');assert.equal(await dialog.getByLabel(text('referencePosition'),{exact:true}).inputValue(),'bottom');
 await dialog.getByRole('spinbutton',{name:text('navigationWidth'),exact:true}).fill('290');await dialog.locator('.workspace-saved-layout').first().getByRole('button',{name:text('updateSavedLayout'),exact:true}).click();await btn(text('doneCustomizing')).click();await sameEditor();check('Saved layouts restore the same arrangement; an explicit update records new geometry without replacing content');
 await cm.click();await page.keyboard.press('Control+End');await page.keyboard.insertText('保存后的布局检查。');await page.keyboard.press('Control+s');
 await eventually(async()=>(await readFile(path.join(dir,'workspace/projects',cfg.project,cfg.path),'utf8')).includes('保存后的布局检查。'));
 await eventually(async()=>(await pref()).workspaces[cfg.project]?.saved_layouts?.[0]?.view?.nav_width===290);
 await page.reload({waitUntil:'networkidle'});await page.locator('.bookshelf-return').first().click();await cm.waitFor();assert((await editorText()).includes('保存后的布局检查。'));
 assert.equal(await page.locator('.studio-layout').getAttribute('data-nav-side'),'end');assert.equal(await page.locator('.desk-group').getAttribute('data-reference-position'),'bottom');assert.deepEqual(await page.locator('.navigation-primary [data-studio-page]').evaluateAll(e=>e.map(x=>x.dataset.studioPage)),expected);check('Reload restores per-novel placement, shortcut order, named layouts and saved manuscript while AI is unavailable');
 await customize();await btn(text('resetQuickTools')).click();await btn(text('doneCustomizing')).click();assert.deepEqual(await page.locator('.navigation-primary [data-studio-page]').evaluateAll(e=>e.map(x=>x.dataset.studioPage)),['write','outline','characters','world','references']);
 await customize();const layout=dialog.locator('.workspace-saved-layout').first();await layout.getByRole('button',{name:'删除',exact:true}).click();await layout.getByRole('button',{name:text('confirmDeleteLayout'),exact:true}).click();await dialog.locator('.workspace-saved-layout').waitFor({state:'hidden'});await btn(text('doneCustomizing')).click();check('Default shortcuts restore and deleting a layout removes only that layout');
 await page.setViewportSize({width:900,height:650});await customize();assert((await dialog.boundingBox()).x>=0);assert(await btn(text('doneCustomizing')).isVisible());await btn(text('doneCustomizing')).click();await page.locator('[data-studio-action="ai-console"]').click();let box=await pane.boundingBox();assert(box.x>=0&&box.x+box.width<=901);assert.equal(await page.locator('.studio').getAttribute('data-console-docked'),'false');await pane.getByRole('button',{name:A.closeSoftwareAssistant,exact:true}).click();
 await page.setViewportSize({width:1920,height:1080});const root=page.locator('.studio');await root.evaluate(e=>{e.dir='rtl';e.style.zoom='1.5';e.style.setProperty('--ui-scale','1.5')});await page.evaluate(()=>window.dispatchEvent(new Event('resize')));await customize();box=await dialog.boundingBox();assert(box.x>=0&&box.x+box.width<=1921);await btn(text('doneCustomizing')).click();await page.locator('[data-studio-action="ai-console"]').click();box=await pane.boundingBox();assert(box.x>=0&&box.x+box.width<=1921);assert.equal(await page.locator('.studio').getAttribute('data-console-docked'),'false');check('Compact and 150% application-scaled RTL layouts stay in bounds; compact consoles overlay');
 await pane.getByRole('button',{name:A.closeSoftwareAssistant,exact:true}).click();await root.evaluate(e=>{e.dir='ltr';e.style.zoom='1';e.style.setProperty('--ui-scale','1')});await page.evaluate(()=>window.dispatchEvent(new Event('resize')));
 await page.locator('[data-studio-action=settings]').click();
 const settings=page.locator('.settings-center');
 await settings.locator('.settings-nav-links > button').first().click();
 await settings.locator('.language-settings > select').selectOption('en');
 await eventually(async()=>(await pref()).ui_language==='en');
 await settings.locator('.dialog-heading > button').click();
 await customize();await dialog.getByText('Panel placement and size',{exact:true}).waitFor();
 check('English controls resolve through the existing i18next language system');
 await page.route('**/api/studio/preferences',route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:'{"error":"Isolated save failure"}'}):route.continue(),{times:1});
 await dialog.getByRole('spinbutton',{name:'Navigation width (px)',exact:true}).fill('300');
 await dialog.getByRole('button',{name:'Retry saving layout',exact:true}).waitFor();
 assert(report.http.some(([route,status])=>route==='/api/studio/preferences'&&status===503));report.expectedHttp.push(['/api/studio/preferences',503]);report.http=report.http.filter(([route,status])=>route!=='/api/studio/preferences'||status!==503);
 await dialog.getByRole('button',{name:'Retry saving layout',exact:true}).click();
 await eventually(async()=>(await pref()).workspaces[cfg.project]?.view?.nav_width===300);
 await dialog.getByRole('button',{name:'Retry saving layout',exact:true}).waitFor({state:'hidden'});
 check('A real isolated preferences-save failure is shown inside the dialog and an explicit retry persists the layout');
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);assert.deepEqual(report.http,[]);report.result='BROWSER_PASS';
 await page.screenshot({path:path.join(dir,'layout-freedom.png')});
}catch(e){report.result='FAIL';report.failure=String(e);report.visible=(await page.locator('body').innerText()).slice(-3500);await page.screenshot({path:path.join(dir,'layout-failure.png')}).catch(()=>{});throw e}
finally{await writeFile(path.join(dir,'layout-ui.json'),JSON.stringify(report,null,2));await browser.close()}
