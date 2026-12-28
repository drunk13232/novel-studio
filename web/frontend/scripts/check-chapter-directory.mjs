/** Run on the same isolated, loopback-only writing fixture as check-manuscript-search.mjs. */
import assert from 'node:assert/strict';
import {eventually, root, writingFixture} from './writing-fixture.mjs';
import {editorStateReader} from './editor-state-reader.mjs';

const scenario = process.argv.find(v => v.startsWith('--scenario='))?.split('=')[1] || 'journey';
assert(['journey','dirty','leave','focus','composition','mirror','find'].includes(scenario));

await writingFixture('directory-' + scenario, async fixture => {
  const {page, report, project, draft, get, disk, content, copies, preferences, configure, open, capture} = fixture;
  const board = await get('/api/projects/' + project + '/studio');
  const here = board.chapters.find(c => c.path === draft);
  const target = board.chapters.find(c => c.path && c.path !== draft && c.volume_id === here.volume_id);
  const volume = board.volumes.find(v => v.id === target.volume_id);
  assert(target.title && target.chapter_id && volume);
  const source = await disk(), reference = await disk(target.path);
  const calls = report.calls = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if ([content, copies].includes(url.pathname)) {
      calls.push([url.pathname === content ? 'content' : 'recovery',req.method(),url.searchParams.get('path')]);
    }
  });
  const marker = '[LOCAL_UNSAVED_地点]';
  const read = await editorStateReader(page, root);
  const editor = page.locator('.manuscript-editor .cm-content').first();
  const nav = page.locator('.studio-nav');
  const box = nav.locator('.chapter-search');
  const dialog = page.locator('.chapter-finder-dialog');
  const search = dialog.locator('.chapter-search');
  const results = area => area.locator('.chapter-results');
  const highlighted = area => results(area).locator('[aria-selected=true]');
  const identity = async (area, chapter) => {
    await highlighted(area).waitFor();
    assert.equal(await highlighted(area).getAttribute('data-chapter-key'), chapter.chapter_id);
    assert.equal(await area.locator('.chapter-search').getAttribute('aria-activedescendant'),
      await highlighted(area).getAttribute('id'));
    assert(await highlighted(area).evaluate(node => {
      const a = node.getBoundingClientRect(), b = node.closest('[role=listbox]').getBoundingClientRect();
      return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    }));
  };
  await configure({recovery:false, nav_open:true, focus_mode:scenario === 'focus',
    closed_volumes:{[project]:[volume.id]}});
  await open();
  await page.waitForLoadState('networkidle');
  const original = await read();
  const reads = () => calls.filter(([,method]) => method === 'GET');
  const writes = () => calls.filter(([,method]) => method !== 'GET');
  const initial = reads().length;
  if (scenario === 'journey') {
    const heading = nav.locator('.volume-heading').filter({hasText:volume.title}).first();
    assert.equal(await heading.getAttribute('aria-expanded'),'false');
    await box.fill(target.title);
    await identity(nav,target);
    assert.equal(await results(nav).getByRole('option').count(),1);
    assert((await highlighted(nav).innerText()).includes(volume.title));
    await capture('collapsed');
    await box.press('Escape');
    assert.equal(await box.inputValue(),'');
    assert.equal(await heading.getAttribute('aria-expanded'),'false');
    await box.fill('没有这样的章节[.*]');
    await nav.locator('.chapter-search-empty').waitFor();
    await box.press('Enter');
    assert.equal(reads().length,initial);
    await nav.locator('.chapter-search-empty button').click();
    assert.equal(await box.inputValue(),'');
    await box.fill(volume.number + '/' + target.display_number);
    await identity(nav,target);
    await nav.locator('.chapter-expand').click();
    await search.waitFor();
    await identity(dialog,target);
    assert.equal(await search.inputValue(),await box.inputValue());
    assert.equal(reads().length,initial);
    await search.press('Enter');
    await dialog.waitFor({state:'hidden'});
    await nav.locator('.chapter-result[aria-current=page]').waitFor();
    await box.press('Escape');
    await heading.waitFor();
    assert.equal(await heading.getAttribute('aria-expanded'),'false');
    assert.equal(await heading.getAttribute('aria-current'),'page');
    assert.equal(reads().filter(([type,,p]) => type === 'content' && p === target.path).length,1);
    assert.equal(reads().filter(([type,,p]) => type === 'recovery' && p === target.path).length,1);
    await capture('opened');
    report.checks.push('Collapsed result visible. No load on search or empty Enter. One content and recovery pair for the chosen ID.');
  } else if (scenario === 'find') {
    assert(original.includes('周栖'));
    await editor.press('Control+f');
    const panel = page.locator('.manuscript-editor .cm-search');
    const find = panel.locator('input[name=search]');
    const replace = panel.locator('input[name=replace]');
    await find.fill('周栖');
    await find.press('Enter');
    await replace.fill('灯塔');
    const accepted = await replace.evaluate(input => {
      input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'灯'}));
      const result = input.dispatchEvent(new KeyboardEvent('keydown',{
        bubbles:true, cancelable:true, key:'Enter', keyCode:13, isComposing:true,
      }));
      input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'灯塔'}));
      return result;
    });
    assert.equal(await read(),original,'Accepting an IME candidate must not replace manuscript text');
    assert(accepted, 'The editor consumed the IME confirmation');
    await replace.press('Enter');
    await eventually(async () => (await read()) === original.replace('周栖','灯塔'), 'Replace the first match once');
    await capture('replace');
    await panel.locator('button[name=close]').click();
    await editor.press('Control+z');
    await eventually(async () => (await read()) === original, 'Undo must restore the entire draft');
    report.checks.push('Paste and Enter search immediately. IME confirmation is isolated from replacement and one Undo restores the text.');
  } else if (scenario === 'composition') {
    await box.fill(target.title);
    await identity(nav,target);
    const prevented = await box.evaluate(field => {
      field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'潮'}));
      const key = (key,options={}) => !field.dispatchEvent(new KeyboardEvent('keydown',
        {bubbles:true,cancelable:true,key,...options}));
      const cases = [key('Enter'), key('Escape',{isComposing:true}), key('Enter',{keyCode:229,ctrlKey:true})];
      field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'潮'}));
      return [...cases,key('Enter',{keyCode:229}),key('Enter',{isComposing:true})];
    });
    assert.deepEqual(prevented,[false,false,false,false,false]);
    assert.equal(await box.inputValue(),target.title);
    assert.equal(await page.locator('.pinned-reference').count(),0);
    assert.equal(reads().length,initial);
    assert.equal(await read(),original);
    await nav.locator('.chapter-expand').click();
    await identity(dialog,target);
    await search.evaluate(field => {
      field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'潮'}));
      field.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Escape'}));
      field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'潮'}));
    });
    assert(await dialog.isVisible(),'IME cancellation closed the chooser');
    await search.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(reads().length,initial);
    await box.press('Enter');
    await nav.locator('.chapter-result[aria-current=page]').waitFor();
    report.checks.push('Synthetic composing Enter, Escape, Ctrl+Enter and key 229 ignored. A later Enter opens the chapter.');
  } else {
    await editor.focus();
    await page.keyboard.insertText(marker);
    const dirty = await read();
    assert(dirty.includes(marker));
    await editor.press('Alt+o');
    await dialog.waitFor();
    await eventually(() => search.evaluate(node => document.activeElement === node), 'Missing dialog input focus');
    await identity(dialog,here);
    const compareCurrent = scenario === 'mirror';
    await search.fill(compareCurrent ? here.title : target.title);
    await identity(dialog,compareCurrent ? here : target);
    await capture('finder');
    assert.equal(reads().length,initial);
    if (scenario === 'focus') {
      assert.equal(await nav.count(),0);
      await search.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.equal(await nav.count(),0);
      assert.equal(await read(),dirty);
      await eventually(() => editor.evaluate(node => node.contains(document.activeElement)), 'Editor focus not restored');
      assert.equal(reads().length,initial);
      report.checks.push('Focus mode stays active, draft survives, and focus returns to the editor without opening files.');
    } else {
      if (scenario === 'dirty' || compareCurrent) {
        await search.press('Control+Enter');
        await dialog.waitFor({state:'hidden'});
        const side = page.locator('.pinned-reference');
        await side.locator('.cm-content').waitFor();
        assert.equal(await side.locator('.cm-content').getAttribute('contenteditable'),'false');
        assert((await side.innerText()).includes(compareCurrent ? here.title : target.title));
        if (compareCurrent) assert((await side.innerText()).includes(marker));
        assert.equal(await read(),dirty);
        assert.equal((await disk()).etag,source.etag);
        assert.equal(reads().filter(([type,,p]) => type === 'recovery' && p === target.path).length,0);
        await capture('compare');
        if (!compareCurrent) {
          await side.locator('header button').first().click();
          await side.waitFor({state:'hidden'});
        }
        await box.fill(target.title);
        await box.press('Enter');
      } else {
        await search.press('Enter');
      }
      const prompt = page.getByRole('button',{name:'继续编辑',exact:true});
      await prompt.waitFor();
      assert.equal(writes().length,0);
      assert.equal(await read(),dirty);
      await capture('guard');
      if (scenario === 'leave' || compareCurrent) {
        await page.getByRole('button',{name:'保存后离开',exact:true}).click();
        await prompt.waitFor({state:'hidden'});
        await eventually(() => reads().some(([type,,p]) => type === 'recovery' && p === target.path),
          'Save did not open the selected chapter');
        assert((await disk()).content.includes(marker));
        assert.equal(writes().filter(([type,method]) => type === 'content' && method === 'PUT').length,1);
        if (compareCurrent) {
          const side = page.locator('.pinned-reference');
          await nav.locator('.chapter-result[aria-current=page]').waitFor();
          await side.locator('.reference-mirror-note').waitFor({state:'hidden'});
          await side.locator('.cm-content').waitFor();
          await capture('after-save');
          assert((await side.innerText()).includes(marker),'The pinned copy reverted to the previous on-disk version');
          report.checks.push('A live mirror continues to show the saved text after switching the main editor.');
        }
        report.checks.push('Explicit save before switching writes the previous draft once and opens the intended path.');
      } else {
        await prompt.click();
        assert.equal(await read(),dirty);
        assert.equal(reads().filter(([type,,p]) => type === 'recovery' && p === target.path).length,0);
        report.checks.push('Compare opens a read-only reference without switching or saving. Cancel keeps the live document.');
      }
    }
  }
  if (scenario !== 'leave' && scenario !== 'mirror') {
    assert.deepEqual(writes(),[]);
    assert.equal((await disk()).etag, source.etag);
  }
  assert.equal((await disk(target.path)).etag,reference.etag);
  assert.deepEqual((await get(preferences)).preferences.closed_volumes[project],[volume.id]);
});
