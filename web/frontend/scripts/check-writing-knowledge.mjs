import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const audit=path.resolve(process.argv[2]),url=process.argv[3]||'http://127.0.0.1:8879';
assert(audit.endsWith('knowledge-integration-20261117'));
const library=JSON.parse(await fs.readFile(path.resolve('..','..','..','novel-knowledge/data/library.json'),'utf8'));
const result={kind:'ISOLATED_BROWSER_INTEGRATION',checks:[],errors:[]};
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN'});
let page=await context.newPage();
const base='/api/studio/writing-knowledge',note='客户端持久化验证：人物想守住承诺。\n</script><script>window.injected=true</script>';
const check=(name)=>result.checks.push({name,status:'PASS'});
const errors=page=>{page.on('pageerror',e=>result.errors.push(e.message));};errors(page);
const open=async()=>{
 await page.goto(url);await page.locator('[data-studio-action="writing-knowledge"]').click();
 const frame=page.frameLocator('.writing-knowledge-content iframe');
 await frame.locator('#navigation').waitFor();
 await page.locator('.writing-knowledge-content[aria-busy="false"]').waitFor();return frame;
};
const readProgress=async()=>{
 const response=await page.request.get(url+base+'/progress');assert(response.ok());return (await response.json()).progress;
};
const until=async(fn)=>{for(let i=0;i<80;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('Timed out waiting for persisted reader state');};
try{
 let frame=await open();
 assert.equal(await frame.locator('#nav-count').textContent(),String(library.articles.length));
 assert.equal(await page.locator('.writing-knowledge-content iframe').getAttribute('sandbox'),'allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox');
 assert.match(await page.locator('.writing-knowledge-toolbar').innerText(),new RegExp(library.articles.length+' 篇知识'));
 check('Client entry opens the real complete library in an opaque-origin frame');
 await frame.locator('#navigation [data-view="archive"]').click();
 assert.equal(await frame.locator('.archive-row').count(),library.issues.reduce((n,x)=>n+new Set([...x.added,...x.revised]).size,0));
 await frame.locator('#navigation [data-view="map"]').click();await frame.locator('#view-map').waitFor({state:'visible'});
 assert((await frame.locator('#view-map .map-node').count())>=library.categories.length);
 await frame.locator('#search').fill(library.articles[0].title);
 assert.equal(await frame.locator('#library-list .article-card').count(),1);
 check('Daily archive, topic map and search retain the original linked data');
 await frame.locator('#library-list [data-open]').first().click();
 const id=library.articles[0].id;
 if(await frame.locator('#reader-save').getAttribute('aria-pressed')==='false')await frame.locator('#reader-save').click();
 if(await frame.locator('#reader-read').getAttribute('aria-pressed')==='false')await frame.locator('#reader-read').click();
 await frame.locator('#reader-content textarea').fill(note);
 await until(async()=>{const p=await readProgress();return p.notes[id]===note&&p.saved.includes(id)&&p.read.includes(id);});
 assert.equal(await page.evaluate(()=>window.injected),undefined);
 assert(await frame.locator('#reader-content .related-links button').count());
 await frame.locator('#reader-content .related-links button').first().click();
 await frame.locator('#close-reader').click();
 await page.screenshot({path:path.join(audit,'client-library.png')});
 check('Bookmarks, read status and escaped exercise notes are saved to desktop data');
 await page.getByRole('button',{name:'关闭对话框',exact:true}).click();
 frame=await open();
 await frame.locator('#navigation [data-view="saved"]').click();
 await frame.locator(`#saved-list [data-open="${id}"]`).click();
 assert.equal(await frame.locator('#reader-content textarea').inputValue(),note);
 assert.equal(await frame.locator('#reader-read').getAttribute('aria-pressed'),'true');
 check('Close and reopen restore saved notes and read status');

 // Inject a transport failure only into this isolated test browser.
 await page.route('**/api/studio/writing-knowledge/progress',route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'验证用保存失败，数据未写入'})}):route.continue());
 await frame.locator('#reader-content textarea').fill(note+'\n未保存的输入');
 await page.locator('[data-reader-save-state="error"]').waitFor();
 await page.getByRole('button',{name:'关闭对话框',exact:true}).click();
 assert(await page.locator('.writing-knowledge-dialog').isVisible());
 assert.equal((await readProgress()).notes[id],note);
 await page.unroute('**/api/studio/writing-knowledge/progress');
 await page.getByRole('button',{name:'重试保存',exact:true}).click();
 await until(async()=>(await readProgress()).notes[id]===note+'\n未保存的输入');
 check('Save failure preserves the open editor and blocks closing until retry succeeds');

 await frame.locator('#close-reader').click();
 const downloaded=page.waitForEvent('download');await frame.locator('#export').click();
 const download=await downloaded;await download.saveAs(path.join(audit,'reader-export.json'));
 const exported=JSON.parse(await fs.readFile(path.join(audit,'reader-export.json'),'utf8'));
 assert(exported.saved.includes(id));assert.equal(exported.notes[id],note+'\n未保存的输入');
 const imported={schemaVersion:1,saved:[library.articles[1].id],read:[],notes:{[id]:'conflicting imported note',[library.articles[1].id]:'从原浏览器导入'}};
 await frame.locator('#import-file').setInputFiles({name:'reading.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
 await until(async()=>{const p=await readProgress();return p.notes[library.articles[1].id]==='从原浏览器导入';});
 assert.equal((await readProgress()).notes[id],exported.notes[id]);
 check('Export works inside the sandbox and import merges without overwriting existing notes');

 await page.getByRole('button',{name:'刷新知识库',exact:true}).click();
 await page.locator('.writing-knowledge-content[aria-busy="false"]').waitFor();
 frame=page.frameLocator('.writing-knowledge-content iframe');
 assert.equal(await frame.locator('#nav-count').textContent(),String(library.articles.length));
 await page.setViewportSize({width:850,height:700});
 assert(await frame.locator('#navigation').isVisible());
 const size=await page.locator('.writing-knowledge-dialog').boundingBox();assert(size.width<=850&&size.height<=700);
 await page.screenshot({path:path.join(audit,'client-library-narrow.png')});
 check('Refresh keeps saved state and the embedded layout fits the desktop minimum width');

 // A clean browser context has no localStorage; file-backed state must still load.
 const second=await browser.newContext({viewport:{width:1280,height:900},locale:'zh-CN'});
 page=await second.newPage();errors(page);frame=await open();
 await frame.locator('#navigation [data-view="saved"]').click();
 await frame.locator(`#saved-list [data-open="${id}"]`).click();
 assert.equal(await frame.locator('#reader-content textarea').inputValue(),exported.notes[id]);
 check('A fresh browser context restores records without relying on its localStorage');
 assert.deepEqual(result.errors,[]);result.status='PASS';
}catch(error){result.status='FAIL';result.failure=String(error);await page.screenshot({path:path.join(audit,'integration-failure.png')}).catch(()=>{});process.exitCode=1;}
finally{await browser.close();await fs.writeFile(path.join(audit,'browser-verification.json'),JSON.stringify(result,null,2));}
console.log(JSON.stringify(result,null,2));
