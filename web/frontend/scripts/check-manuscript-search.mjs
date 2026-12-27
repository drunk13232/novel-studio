/** Headless regression for search, using the isolated demo and its real local FTS index. */
import assert from 'node:assert/strict';
import {editorStateReader} from './editor-state-reader.mjs';
import {eventually,root,writingFixture} from './writing-fixture.mjs';

const scenario = process.argv.find(s=>s.startsWith('--scenario='))?.split('=')[1] || 'journey';
assert(['journey','stale','cancel','revision','scope','narrow','open-failed','limits',
  'deep','page-error','page-cancel','page-shrink','order','step','step-chapter',
  'step-stale','step-dirty','step-late','heading'].includes(scenario));

await writingFixture('search-' + scenario, async fixture => {
  const {page,editor,report,open,project,content,draft,configure,disk,put,get,capture} = fixture;
  const term=scenario==='step-chapter'?'门缝':scenario==='heading'?'灯下':'候船钟', other='白色邮票';
  const deep=['deep','page-error','page-cancel','page-shrink','order','step'].includes(scenario);
  const paragraphs=Array.from({length:deep?137:14}, (_,n) => '第'+(n+1)+'次。🙂'+term+'又响了。人们抬起头，船还在桥的另一边。');
  const body=paragraphs.join('\n\n')+'\n\n信封上有一张'+other+'。\n';
  const initial=await disk();
  const saved=await put(content,{path:draft,etag:initial.etag,content:'# 第二章 灯下的回信\n\n'+body});
  const read=await editorStateReader(page,root);
  const selected=()=>page.evaluate(async()=>{
    const {EditorView}=await import('/__novel-test__/editor-view.mjs');
    const dom=document.querySelector('.manuscript-editor .cm-editor');
    const view=dom && EditorView.findFromDOM(dom);
    if (!view) return null;
    const {from,to}=view.state.selection.main;
    return {from,to,text:view.state.sliceDoc(from,to)};
  });
  const studio='/api/projects/'+project+'/studio', endpoint='/api/projects/'+project+'/studio-tools/search';
  const queries=report.queries=[];
  const replies=report.replies=[];
  const failedSettings=report.failedSettings=[];
  page.on('response',r=>{
    const path=new URL(r.url()).pathname;
    if(path===endpoint)replies.push(r.status());
    if(path===fixture.preferences&&r.status()>=400)failedSettings.push(r.status());
  });
  let boardRequests=0, writes=0;
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname===endpoint)queries.push(Object.fromEntries(url.searchParams));
    if(url.pathname===studio)boardRequests++;
    if(url.pathname===content && request.method()==='PUT')writes++;
  });
  await configure({nav_open:true,...(scenario==='narrow'?{appearance:'night',theme:'dark'}:{})});
  await open();
  assert.equal(await read(),body);
  const atStart=boardRequests;
  await page.keyboard.press('Control+Shift+f');
  const input=page.getByLabel('全文检索词',{exact:true});
  const button=name=>page.getByRole('button',{name,exact:true});
  const search=button('搜索正文');
  const hits=page.locator('.search-hits > button');
  const termInput=async q=>{await input.fill(q);await input.press('Enter');};
  await input.waitFor();
  if(scenario==='heading'){
    const chapter=(await get(studio)).chapters.find(c=>c.path===draft);
    await page.getByLabel('全文搜索章',{exact:true}).selectOption(chapter.chapter_id);
    await termInput(term);
    await hits.first().click();
    await editor.waitFor();
    const mark=page.locator('.manuscript-heading h1 mark');
    await eventually(async()=>await mark.count()===1,'The match in the hidden file heading needs a visible highlight');
    assert.equal(await mark.innerText(),term);
    assert.equal((await selected()).text,'');
    await button('下一处命中').click();
    await eventually(async()=> (await selected())?.from===body.indexOf(term),'Heading did not step into the body');
    assert.equal(await mark.count(),0);
    await button('上一处命中').click();
    await eventually(async()=>await mark.count()===1,'Header match lost when stepping back');
    await capture('heading');
    await button('返回检索结果').click();
    await hits.first().waitFor();
    await termInput('第二章');
    await hits.first().click();
    await mark.waitFor();
    assert.equal(await mark.innerText(),'第二章');
    assert.equal(await read(),body);
    report.checks.push('The title, a hidden number in the source heading and a body match are distinguishable.');
  }else if(scenario==='step'||scenario.startsWith('step-')){
    await termInput(term);
    await hits.first().waitFor();
    const step=button('下一处命中'), back=button('上一处命中');
    const verify=async n=>{
      const start=body.indexOf(paragraphs[n-1])+paragraphs[n-1].indexOf(term);
      await eventually(async()=>{
        const value=await selected();
        return value?.from===start && value.text===term && value.to===start+term.length;
      },'Wrong editor selection at match '+n,8000);
      assert.equal(await page.locator('.selection-tools').count(),0);
    };
    if(scenario==='step'){
      const pageBox=page.getByLabel('跳转页码',{exact:true});
      await pageBox.fill('8');await pageBox.press('Enter');
      await hits.last().click();
      await verify(64);
      await step.click();
      await verify(65);
      await capture('after');
      await back.click();
      await verify(64);
      await button('返回检索结果').click();
      await hits.last().waitFor();
      await eventually(()=>hits.last().evaluate(el=>el.matches(':focus')),'Stepping lost the source result');
      assert.equal(await pageBox.inputValue(),'8');
      assert.equal(queries.at(-1).at_occurrence,'64');
      report.checks.push('Editor navigation crosses batch boundaries and returns to the latest match.');
    }else if(scenario==='step-chapter'){
      const first=await disk('chapters/chapter-1/final.md');
      await page.getByLabel('检索结果排序',{exact:true}).selectOption('reading');
      await eventually(async()=> (await hits.first().innerText()).includes('第 1 章'),'Reading order should start in the published chapter');
      await hits.first().click();
      await eventually(async()=> (await selected())?.text===term,'The published text was not located');
      assert(await back.isDisabled());
      await step.click();
      await verify(1);
      await back.click();
      await eventually(async()=> (await selected())?.text===term && (await read()).includes('晾信绳'),'Wrong return chapter');
      assert.equal((await disk(first.path)).etag,first.etag);
      report.checks.push('Reading-order steps move from a published chapter to a draft and back without writing.');
    }else{
      await hits.first().click();
      await verify(1);
      assert(await back.isDisabled());
      if(scenario==='step-stale'){
        const revised=await put(content,{path:draft,etag:saved.etag,content:saved.content.replace('第1次。','第壹次。')});
        await step.click();
        await page.getByText('文本位置已变化，请重新检索。',{exact:true}).first().waitFor();
        await verify(1);
        assert.equal((await disk()).etag,revised.etag);
        await button('返回检索结果').click();
        await hits.first().waitFor();
        assert((await hits.first().innerText()).includes('第壹次'));
        assert.equal(await page.locator('.search-hits button:focus').count(),0);
        report.checks.push('An externally changed source blocks a stale step and refreshes on return.');
      }else{
        let release,holding=false;
        if(scenario==='step-late'){
          const gate=new Promise(resolve=>{release=resolve;});
          await page.route('**/studio-tools/search?*',async route=>{
            const response=await route.fetch();
            holding=true;await gate;
            await route.fulfill({response});
          },{times:1});
          await step.click();
          await eventually(()=>holding,'The editor did not revalidate the active result');
        }
        try{
          await editor.focus();
          await page.keyboard.press('ArrowRight');
          await page.keyboard.insertText('未保存批注');
          await eventually(async()=> (await read()).includes('未保存批注'),'The edit was not accepted');
        }finally{release?.();}
        await page.waitForTimeout(280);
        assert(await step.isDisabled());
        assert((await read()).includes('未保存批注'));
        assert.equal(await page.locator('[role=dialog]').count(),0);
        report.checks.push('A local edit prevents a pending or new result jump from replacing unsaved text.');
      }
    }
  }else if(deep){
    await termInput(term);
    await hits.first().waitFor();
    const pageBox=page.getByLabel('跳转页码',{exact:true});
    const jump=async number=>{await pageBox.fill(String(number));await pageBox.press('Enter');};
    const atPage=async number=>eventually(async()=>await pageBox.inputValue()===String(number)
      && await hits.first().locator('.search-index').innerText()===String(1+8*(number-1)).padStart(2,'0'),
      'Wrong page '+number);
    assert.match(await page.locator('.search-summary').innerText(),/137/);
    assert.equal(await hits.count(),8);
    await jump(8);
    await atPage(8);
    assert.equal(queries.length,1,'Short jumps should use the current batch of results');
    if(scenario==='page-error'){
      await page.route('**/studio-tools/search?*',route=>route.fulfill({
        status:503,json:{detail:'这一页暂时不可用'}
      }),{times:1});
      await button('下一页').click();
      await page.locator('.manuscript-search [role=alert]').waitFor();
      await atPage(8);
      await button('重试').click();
      await atPage(9);
      assert.equal(await page.locator('.manuscript-search [role=alert]').count(),0);
      report.checks.push('A failed page keeps prior matches and retries the requested page.');
    }else if(scenario==='page-cancel'){
      let release,holding=false;
      const gate=new Promise(resolve=>{release=resolve;});
      await page.route('**/studio-tools/search?*',async route=>{
        const response=await route.fetch();
        holding=true;
        await gate;
        await route.fulfill({response});
      },{times:1});
      try{
        await button('下一页').click();
        await eventually(()=>holding,'Next page was never requested');
        await button('取消').click();
        await atPage(8);
        await termInput(other);
        await eventually(async()=>await hits.count()===1,'New search failed after cancelling pagination');
      }finally{release();}
      await page.waitForTimeout(220);
      assert.equal(await hits.count(),1);
      assert.equal(await hits.first().locator('mark').innerText(),other);
      report.checks.push('Cancelling pagination restores the previous page and rejects late matches.');
    }else if(scenario==='page-shrink'){
      await put(content,{path:draft,etag:saved.etag,content:'# 第二章 灯下的回信\n\n'+paragraphs.slice(0,10).join('\n\n')});
      await button('末页').click();
      await atPage(2);
      assert.equal(await hits.count(),2);
      assert.match(await page.locator('.search-summary').innerText(),/10/);
      report.checks.push('A shortened manuscript clamps a remote page to the new last page.');
    }else if(scenario==='order'){
      const ordering=page.getByLabel('检索结果排序',{exact:true});
      await ordering.selectOption('reading');
      await atPage(1);
      assert.equal(queries.at(-1).order,'reading');
      await hits.first().click();
      await editor.waitFor();
      await button('返回检索结果').click();
      await atPage(1);
      assert.equal(await ordering.inputValue(),'reading');
      assert.equal(queries.at(-1).order,'reading');
      report.checks.push('Selecting reading order restarts at the beginning and survives a return.');
    }else{
      await button('下一页').click();
      await atPage(9);
      await jump(16);
      await atPage(16);
      assert.equal(queries.length,2);
      await button('末页').click();
      await atPage(18);
      assert.equal(await hits.count(),1);
      assert.equal(await button('下一页').isDisabled(),true);
      await capture('last');
      await hits.first().click();
      await editor.waitFor();
      const from=body.lastIndexOf(term);
      await eventually(async()=> (await selected())?.from===from,'The last match did not open at its exact offset');
      assert.deepEqual(await selected(),{from,to:from+term.length,text:term});
      await page.keyboard.press('Alt+ArrowLeft');
      await atPage(18);
      await eventually(()=>hits.first().evaluate(el=>el.matches(':focus')),'Deep result lost focus on return');
      await button('首页').click();
      await atPage(1);
      assert.equal(await button('上一页').isDisabled(),true);
      assert.deepEqual(queries.map(q=>q.page),['1','9','18','18','1']);
      report.checks.push('All 137 matches, cross-batch navigation, deep selection, return focus and first page.');
    }
  }else if(scenario==='stale'||scenario==='cancel'){
    let release,holding=false,returned=false;
    const gate=new Promise(resolve=>{release=resolve;});
    await page.route('**/studio-tools/search?*',async route=>{
      const q=new URL(route.request().url()).searchParams.get('q');
      if(q!==term||holding)return route.fallback();
      const result=await route.fetch();
      holding=true;
      await gate;
      try{await route.fulfill({response:result});}finally{returned=true;}
    });
    await termInput(term);
    try{
      await eventually(()=>holding,'The delayed search never ran');
      if(scenario==='cancel'){
        await button('取消').click();
        assert.equal(await hits.count(),0);
        assert(await search.isEnabled());
      }else{
        await termInput(other);
        await hits.first().waitFor();
        assert((await hits.first().innerText()).includes(other));
      }
    }finally{release();}
    await eventually(()=>returned,'The first search did not release its response');
    await page.waitForTimeout(350);
    if(scenario==='stale'){
      assert.equal(await hits.count(),1,'An old request replaced the current matches');
      assert.equal(await input.inputValue(),other);
      assert((await hits.first().innerText()).includes(other));
      await input.fill('没有这句话');
      assert.equal(await hits.count(),0,'Editing the search term should hide previous hits');
      await search.click();
      await page.locator('.manuscript-search .search-empty').waitFor();
      report.checks.push('Editing, an empty response and a late reply never show an older query.');
    }else{
      assert.equal(await hits.count(),0);
      assert.equal(queries.length,1,'Clicking cancel must not resubmit the form');
      await page.route('**/studio-tools/search?*', route=>route.fulfill({status:503,json:{detail:'检索暂时不可用'}}), {times:1});
      await search.click();
      await page.locator('.manuscript-search [role=alert]').waitFor();
      assert.equal(await hits.count(),0);
      await search.click();
      await hits.first().waitFor();
      assert.equal(await page.locator('.manuscript-search [role=alert]').count(),0);
      report.checks.push('Cancellation, a service error and a retry keep the form usable.');
    }
  }else{
    const chapter=page.getByLabel('全文搜索章',{exact:true});
    const volume=page.getByLabel('全文搜索卷',{exact:true});
    if(scenario==='scope'){
      const board=await get(studio);
      const target=board.chapters.find(c=>c.path===draft);
      assert(target?.chapter_id);
      await volume.selectOption(target.volume_id);
      await chapter.selectOption(target.chapter_id);
      await termInput(other);
      await hits.first().waitFor();
      assert.deepEqual(queries[0],{q:other,volume:target.volume_id,chapter:target.chapter_id,order:'relevance',page:'1'});
      await volume.selectOption('');
      assert.equal(await chapter.inputValue(),'');
      assert.equal(await hits.count(),0);
      await chapter.selectOption(board.chapters.find(c=>c.path!==draft).chapter_id);
      await search.click();
      await page.locator('.manuscript-search .search-empty').waitFor();
      report.checks.push('The stable chapter id scopes results, and changing volume clears the chapter and stale matches.');
    }else if(scenario==='limits'){
      await termInput('𠀀'.repeat(201));
      await page.getByText('检索词最多 200 个字符。',{exact:true}).waitFor();
      assert.deepEqual(queries,[]);
      const valid='𠀀'.repeat(200);
      await termInput(valid);
      await page.locator('.manuscript-search .search-empty').waitFor();
      assert.equal(queries.at(-1).q,valid);
      assert.equal(await page.locator('.manuscript-search [role=alert]').count(),0);
      report.checks.push('The 200-character limit counts supplementary characters once and permits a valid retry.');
    }else{
      if(scenario==='narrow') await page.setViewportSize({width:850,height:504});
      await termInput(term);
      await hits.first().waitFor();
      if(scenario==='open-failed'){
        await page.route('**/files/content?*', route=>route.fulfill({
          status:404,json:{detail:'临时模拟文件不可用',code:'FILE_NOT_FOUND'}
        }),{times:1});
        await hits.first().click();
        await eventually(()=>queries.length===2,'An unavailable result must not strand the reader outside search',5200);
        await hits.first().waitFor();
        assert.equal(await input.inputValue(),term);
        assert.equal(await hits.count(),8);
        await hits.first().click();
        await editor.waitFor();
        await eventually(async()=> (await selected())?.text===term,'Retry did not open the passage');
        report.checks.push('A failed source read returns to refreshed results and permits a real retry.');
      }else if(scenario==='revision'){
        const external=await put(content,{path:draft,etag:saved.etag,content:saved.content+'\n外部批注。'});
        await hits.first().click();
        await editor.waitFor();
        await page.getByText('文本位置已变化，请重新检索。',{exact:true}).first().waitFor();
        assert((await read()).includes('外部批注。'));
        assert.equal((await selected()).text,'');
        assert.equal((await disk()).etag,external.etag);
        await button('返回检索结果').click();
        await hits.first().waitFor();
        assert.equal(queries.length,2);
        report.checks.push('Changed files open without selecting stale offsets and the result page refreshes.');
      }else{
        assert.equal(boardRequests,atStart,'Search must reuse the current table of contents');
        assert.equal(await hits.count(),8);
        assert.equal(await hits.locator('mark').count(),8);
        assert.equal(await hits.first().locator('mark').innerText(),term);
        await capture('hits');
        if(scenario==='narrow'){
          const rect=await page.locator('.manuscript-search').evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth}));
          assert(rect.scroll<=rect.client+1, JSON.stringify(rect));
        }
        await button('下一页').click();
        assert.equal(await hits.count(),6);
        await hits.nth(1).click();
        await editor.waitFor();
        await eventually(async()=> (await selected())?.text===term,'Result did not locate the exact text');
        const from=body.indexOf(paragraphs[9])+paragraphs[9].indexOf(term);
        assert.deepEqual(await selected(),{from,to:from+term.length,text:term});
        // A programmatic match is for reading. Opening the selection assistant
        // here shrinks the editor after CodeMirror has already scrolled to it.
        await page.waitForTimeout(500);
        await capture('located');
        assert.equal(await page.locator('.selection-tools').count(),0,
          'Opening a search result must not open the selection assistant');
        assert(await page.evaluate(()=>{
          const range=window.getSelection()?.getRangeAt(0).getBoundingClientRect();
          const view=document.querySelector('.manuscript-editor .cm-scroller')?.getBoundingClientRect();
          return range && view && range.height>0 && range.top>=view.top && range.bottom<=view.bottom;
        }),'The complete search match must be visible in the editor');
        if(scenario==='journey'){
          await page.keyboard.press('ArrowRight');
          await page.keyboard.press('Shift+ArrowLeft');
          await page.locator('.selection-tools:not(.empty)').waitFor({timeout:6000});
          assert.equal((await selected()).text,term.slice(-1));
        }
        if(scenario==='narrow')await button('返回检索结果').click();
        else await page.keyboard.press('Alt+ArrowLeft');
        await hits.first().waitFor();
        assert.equal(queries.length,2);
        assert.deepEqual(queries[1],{...queries[0],page:'2',at_path:draft,
          at_revision:saved.etag,at_occurrence:'10'});
        assert.equal(await hits.count(),6);
        await eventually(()=>hits.nth(1).evaluate(el=>el.matches(':focus')),'Return should focus the opened result');
        await capture('return');
        await button('上一页').click();
        assert.equal(await hits.count(),8);
        assert.equal(queries.length,2,'Paging should not rescan the book');
        report.checks.push('Pagination and highlighting preserve exact Unicode positions and the return shortcut restores page and focus.');
      }
    }
  }
  assert.equal(writes,0);
  assert.deepEqual(failedSettings,[],'Opening and leaving search must not disrupt preference writes');
  if(!['revision','page-shrink','step-stale'].includes(scenario))assert.equal((await disk()).etag,saved.etag);
});
