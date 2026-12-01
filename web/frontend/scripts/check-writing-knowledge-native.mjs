import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const audit=path.resolve(process.argv[2]),endpoint=process.argv[3],mode=process.argv[4]||'write';
assert(audit.endsWith('knowledge-integration-20261117'));
const home=path.join(audit,'native');
const instance=JSON.parse(await fs.readFile(path.join(home,'instance.json'),'utf8'));
assert.equal(path.resolve(instance.workspace).toLowerCase(),path.join(home,'demo-workspace').toLowerCase());
const result={kind:'PACKAGED_WEBVIEW2_KNOWLEDGE',mode,checks:[],errors:[]};
let browser,page,owned=false;
try{
 browser=await chromium.connectOverCDP(endpoint);
 page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith(instance.url));assert(page);
 page.on('pageerror',e=>result.errors.push(e.message));
 const get=async url=>{const r=await page.request.get(new URL(url,instance.url).href);assert(r.ok(),await r.text());return r.json();};
 const prefs=await get('/api/studio/preferences');assert(prefs.demo_mode&&prefs.desktop);assert.equal(prefs.release.version,'2.25.9');owned=true;
 await page.locator('[data-studio-action="writing-knowledge"]').evaluate(e=>e.click());
 await page.locator('.writing-knowledge-content[aria-busy="false"]').waitFor();
 const frame=page.frameLocator('.writing-knowledge-content iframe');
 const metadata=await get('/api/studio/writing-knowledge');assert(metadata.available);
 assert.equal(await frame.locator('#nav-count').textContent(),String(metadata.articles));
 const title=await frame.locator('#featured [data-open]').first().textContent();
 const id=await frame.locator('#featured [data-open]').first().getAttribute('data-open');
 await frame.locator('#featured [data-open]').first().evaluate(e=>e.click());
 const note='打包客户端知识库验证；重启和端口变化后应保留。';
 if(mode==='write'){
  await frame.locator('#reader-content textarea').evaluate((element,value)=>{element.value=value;element.dispatchEvent(new Event('input',{bubbles:true}));},note);
  for(let i=0;i<80;i++){
   if((await get('/api/studio/writing-knowledge/progress')).progress.notes[id]===note)break;
   if(i===79)throw Error('Native persistence timed out');await new Promise(r=>setTimeout(r,100));
  }
  result.checks.push('Packaged WebView2 opens the real library and persists exercise notes');
 }else{
  assert.equal(await frame.locator('#reader-content textarea').inputValue(),note);
  result.checks.push('A restarted packaged client restores notes from the same isolated app data');
 }
 assert.equal(await page.evaluate(()=>!!window.pywebview?.api),true);
 result.article=title;result.article_count=metadata.articles;result.url=instance.url;
 await page.screenshot({path:path.join(audit,'native-knowledge-'+mode+'.png')});
 await frame.locator('#close-reader').evaluate(e=>e.click());
 await page.locator('.writing-knowledge-dialog .dialog-heading button').evaluate(e=>e.click());
 await page.locator('.writing-knowledge-dialog').waitFor({state:'detached'});
 const book=page.locator('.continue-writing').first();
 if(await book.count()){
  await book.evaluate(e=>e.click());
  await page.locator('.studio-nav').waitFor();
  await page.locator('[data-studio-action="writing-knowledge"]').evaluate(e=>e.click());
  await page.locator('.writing-knowledge-content[aria-busy="false"]').waitFor();
  result.checks.push('The same knowledge entry works from the demonstration writing workspace');
  await page.locator('.writing-knowledge-dialog .dialog-heading button').evaluate(e=>e.click());
 }
 assert.deepEqual(result.errors,[]);result.status='PASS';
}catch(error){result.status='FAIL';result.failure=String(error);process.exitCode=1;}
finally{
 if(owned&&page){try{result.exit=await page.evaluate(()=>window.pywebview.api.request_exit());}catch(error){result.exit_error=String(error);}}
 await fs.writeFile(path.join(audit,'native-verification-'+mode+'.json'),JSON.stringify(result,null,2));
 await browser?.close();
}
console.log(JSON.stringify(result,null,2));
