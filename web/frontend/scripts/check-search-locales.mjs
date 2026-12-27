/** Real i18next requests and layout in the isolated public writing fixture. */
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {eventually, writingFixture} from './writing-fixture.mjs';

const locale=process.argv.find(s=>s.startsWith('--scenario='))?.split('=')[1] || 'ar';
assert(['ar','ja','en'].includes(locale));

await writingFixture('search-language-'+locale, async fixture=>{
  const {page,open,configure,put,content,disk,draft,report,capture}=fixture;
  const directory=new URL('../public/locales/'+locale+'/',import.meta.url);
  const installed=new Set(await readdir(directory));
  const strings=JSON.parse(await readFile(new URL('editor.json',directory),'utf8'));
  const term='信号灯';
  const current=await disk();
  const saved=await put(content,{path:draft,etag:current.etag,
    content:'# 第二章 灯下的回信\n\n'+('夜里，信号灯亮了。\n\n'.repeat(15))});
  const requests=report.requests=[];
  const failed=report.failed=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname.startsWith('/locales/'+locale+'/')) requests.push(url.pathname.split('/').at(-1));
  });
  page.on('response',response=>{
    const url=new URL(response.url());
    if(url.pathname.startsWith('/locales/') && response.status()>=400) failed.push(url.pathname);
  });
  await configure({ui_language:locale,nav_open:true});
  await page.setViewportSize({width:910,height:600});
  await open();
  await page.keyboard.press('Control+Shift+f');
  const field=page.getByLabel(strings.fullTextSearchTerm,{exact:true});
  await field.fill(term);
  await field.press('Enter');
  const results=page.locator('.search-hits button');
  await results.first().waitFor();
  assert.equal(await results.count(),8);
  const layout=await page.locator('.manuscript-search').evaluate(node=>({
    direction:document.documentElement.dir, language:document.documentElement.lang,
    client:node.clientWidth, scroll:node.scrollWidth
  }));
  report.layout=layout;
  assert.equal(layout.language,locale);
  assert.equal(layout.direction,locale==='ar'?'rtl':'ltr');
  assert(layout.scroll<=layout.client+1, JSON.stringify(layout));
  await page.getByRole('button',{name:strings.nextSearchPage,exact:true}).click();
  await eventually(async()=>await results.count()===7,'Page two should include all remaining hits');
  await capture('results');
  await results.first().click();
  await page.getByRole('button',{name:strings.nextSearchHit,exact:true}).click();
  await eventually(async()=>page.locator('.step-position').innerText().then(text=>
    text.includes(new Intl.NumberFormat(locale).format(10))),'The localized next-match control did not move');
  await capture('editor');
  assert.equal((await disk()).etag,saved.etag);
  assert(requests.includes('editor.json') && requests.includes('common.json'));
  assert.deepEqual(requests.filter(name=>!installed.has(name)),[],'Requested an unavailable optional translation');
  assert.deepEqual(failed,[]);
  report.checks.push('Real resources, localized controls, responsive search and navigation without a write.');
});
