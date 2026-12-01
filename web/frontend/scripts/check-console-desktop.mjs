import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const dir=path.resolve(process.argv[2]),endpoint=process.argv[3],verifyLayout=process.argv.includes('--layout');
const instance=JSON.parse(await readFile(path.join(dir,'instance.json'),'utf8'));
assert.equal(path.resolve(instance.workspace).toLowerCase(),path.join(dir,'demo-workspace').toLowerCase(),'Only an isolated demo window is allowed');
assert.equal(new URL(instance.url).hostname,'127.0.0.1');assert.equal(new URL(endpoint).hostname,'127.0.0.1');
const expected=JSON.parse(await readFile('desktop/version.json','utf8')).version;
const result={kind:'PACKAGED_EXE_API_AND_READ_ONLY_WEBVIEW',checks:[]};
let browser,page,verifiedDemo=false;
try{
 browser=await chromium.connectOverCDP(endpoint);
 page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith(instance.url));assert(page,'No owned app page');
 const get=url=>page.request.get(new URL(url,instance.url).href);
 const prefs=await(await get('/api/studio/preferences')).json();assert(prefs.demo_mode&&prefs.desktop);verifiedDemo=true;assert.equal(prefs.release.version,expected);
 await page.locator('[data-studio-action="ai-console"]').waitFor();
 result.window=await page.evaluate(()=>({title:document.title,console:document.querySelector('[data-studio-action="ai-console"]')?.textContent,books:document.querySelectorAll('.book-card').length,bridge:!!window.pywebview,cssMath:CSS.supports('width','calc(100vw / 1.5)')}));
 assert(result.window.bridge&&result.window.cssMath&&(verifyLayout||result.window.books>0));result.version=prefs.release.version;
 if(verifyLayout){
  await page.locator('.manuscript-editor .cm-content').waitFor();
  assert.equal(await page.locator('.studio-layout').getAttribute('data-nav-side'),'end');
  assert.equal(await page.locator('.desk-group').getAttribute('data-reference-position'),'bottom');
  const nav=await page.locator('.studio-nav').boundingBox(),main=await page.locator('.studio-center').boundingBox(),reference=await page.locator('.desk-reference-panel').boundingBox(),primary=await page.locator('.desk-primary').boundingBox();
  assert(nav.x>main.x);assert(reference.y>=primary.y+primary.height-3);
  assert.deepEqual(await page.locator('.navigation-primary [data-studio-page]').evaluateAll(rows=>rows.map(row=>row.dataset.studioPage)),['plans','write','world']);
  result.checks.push('Packaged WebView2 restores a real demonstration manuscript with right-side navigation, bottom references and chosen shortcuts');
  result.native_layout={nav,main,reference,primary};await page.screenshot({path:path.join(dir,'native-layout.png')});
 }else result.checks.push('Packaged WebView2 displays the real bookshelf and console launcher');
 for(const name of ['themes/paper-grain.svg','themes/quiet-pages.svg','sounds/typewriter-soft.wav']){
  const response=await get('/'+name);assert(response.ok(),name);assert.deepEqual(await response.body(),await readFile('web/frontend/public/'+name));
 }
 result.checks.push('Frozen backend serves theme and offline sound bytes correctly');
 const auth=await(await get('/api/session')).json(),headers={'X-Novel-Request':auth.request_token};
 const post=async(url,data)=>{const response=await page.request.post(new URL(url,instance.url).href,{headers,data});assert(response.ok(),await response.text());return response.json()};
 const idle=await post('/api/studio/speech/stop',{owner:'isolated-desktop-check'});assert.equal(idle.state,'STOPPED');result.checks.push('Idle speech stop returns without an ownership error');
 const project=(await readdir(path.join(instance.workspace,'projects'))).find(v=>/^novel_[0-9a-f]{32}$/.test(v));assert(project);
 const operation=await post('/api/assistant/actions',{persona:'assistant',model:'codex-software',instruction:'查看隔离演示作品状态',tool:'get_project_status',arguments:{},context:{project,page:'write',path:'chapters/chapter-2/draft.md'}});
 let receipt;
 for(let i=0;i<70;i++){
  receipt=await(await get('/api/assistant/sessions/'+operation.id)).json();
  if(receipt.task?.status==='SUCCEEDED')break;
  if(receipt.task?.status==='FAILED')throw Error('Packaged local action failed');
  await new Promise(r=>setTimeout(r,100));
 }
 assert.equal(receipt.task.status,'SUCCEEDED');assert(receipt.steps.some(s=>s.tool==='get_project_status'&&s.status==='已完成'));
 result.checks.push('Frozen Action Registry returns a real isolated project-status receipt');
 result.result='PACKAGED_STARTUP_AND_LOCAL_API_PASS';
}catch(e){result.result='FAIL';result.failure=String(e);throw e}
finally{
 if(verifiedDemo&&page){try{result.exit=await page.evaluate(async()=>await window.pywebview.api.request_exit())}catch(e){result.exit_error=String(e)}}
 await writeFile(path.join(dir,'desktop-verification.json'),JSON.stringify(result,null,2));
 await browser?.close();
}
console.log(JSON.stringify(result,null,2));
