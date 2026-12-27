/** Exercise the real editor, persisted preferences and manual save in the isolated demo. */
import assert from 'node:assert/strict';
import {editorStateReader} from './editor-state-reader.mjs';
import {eventually, root, writingFixture} from './writing-fixture.mjs';

const scenario = process.argv.find(s => s.startsWith('--scenario='))?.split('=')[1] || 'return';
assert(['return','continue','changed','invalid','receipt','history'].includes(scenario));

await writingFixture('writing-point-' + scenario, async fixture => {
  const {report,page,project,editor,open,content,draft,disk,put,get,preferences,configure,capture} = fixture;
  const read = await editorStateReader(page, root);
  const cursor = () => page.evaluate(async () => {
    const {EditorView} = await import('/__novel-test__/editor-view.mjs');
    const dom = document.querySelector('.manuscript-editor .cm-editor');
    const view = dom && EditorView.findFromDOM(dom);
    if (!view) return {};
    const {anchor,head} = view.state.selection.main;
    const scroller = view.scrollDOM.getBoundingClientRect(), coords = view.coordsAtPos(head);
    return {anchor, head, focused:view.hasFocus, visible:!!coords && coords.top >= scroller.top-1 && coords.bottom <= scroller.bottom+1};
  });
  const atPoint = async offset => {
    const pos = await cursor();
    return pos.head === offset && pos.anchor === offset && pos.visible && pos.focused;
  };
  const press = key => page.keyboard.press(key);
  const prefs = async () => (await get(preferences)).preferences;
  const editKey = project + ':edit:' + draft;
  const lastEdit = async () => (await prefs()).editor_positions[editKey];
  const button = page.getByRole('button', {name:'回到落笔处',exact:true});
  const back = page.getByRole('button', {name:'上一章',exact:true});
  const previous = 'chapters/chapter-1/final.md';
  const reads = report.opened = [];
  let saves = 0;
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname !== content) return;
    if (request.method() === 'PUT') saves++;
    if (request.method() === 'GET') reads.push(url.searchParams.get('path'));
  });
  const original = await disk();
  await configure({nav_open:true});
  await open();
  const body = await read();
  assert(body && original.content.replace(/\r\n/g,'\n').endsWith(body));
  await editor.click({position:{x:18,y:16}});
  await press('Control+End');
  assert.equal((await cursor()).head, body.length);
  const added = '她把信封翻了过来。𠀀🙂';
  await page.keyboard.insertText(added);
  const changed = body + added;
  await eventually(async () => await read() === changed, 'CJK and supplementary characters reach CodeMirror');
  const target = changed.length;
  await press('Control+Home');
  assert.equal((await cursor()).head, 0);
  if (scenario === 'return') {
    await press('Alt+j');
    await eventually(() => atPoint(target), 'Alt+J should restore the unsaved edit, not the last selection', 2200);
    assert.equal(saves, 0);
    assert.equal((await disk()).etag, original.etag);
    assert.equal(await lastEdit(), undefined);
    report.checks.push('Unsaved edit navigation is local, without a write or a persisted edit mark.');
    await press('Control+Home');
  }
  let finish, held = false;
  const gate = new Promise(resolve => {finish = resolve;});
  if (scenario === 'receipt') {
    await page.route('**/files/content', async route => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const response = await route.fetch();
      held = true;
      await gate;
      return route.fulfill({response});
    }, {times:1});
  }
  await press('Control+s');
  if (scenario === 'receipt') {
    try {
      await eventually(() => held, 'Did not intercept the first receipt');
      await page.keyboard.insertText('下一轮。');
      await press('Control+End');
      assert.equal(await lastEdit(), undefined);
    } finally {finish();}
  }
  await eventually(async () => (await lastEdit())?.head === target, 'Saved cursor should be the head captured for the submitted revision', 4500);
  const point = await lastEdit(), saved = await disk();
  assert.deepEqual(point, {anchor:target, head:target, top:0, revision:saved.etag});
  assert(saved.content.endsWith(added));
  assert.equal(saves, 1);
  if (scenario !== 'receipt') {
    await page.locator('.document-status.is-saved').waitFor();
    assert.equal(await page.locator('[data-sonner-toast]').filter({hasText:/^已保存$/}).count(), 0);
  }
  report.checks.push('A confirmed save stores path, checksum and UTF-16 head only.');
  if (scenario === 'receipt') {
    await press('Alt+j');
    await eventually(() => atPoint('下一轮。'.length), 'The late receipt must not consume the newer unsaved edit');
    await press('Control+s');
    await eventually(async () => (await lastEdit())?.head === '下一轮。'.length, 'Newer edit did not persist');
    assert.equal(saves, 2);
    assert.equal((await lastEdit()).revision, (await disk()).etag);
    report.checks.push('Out-of-date receipt does not overwrite the current live edit.');
    return;
  }
  if (scenario === 'history') {
    await press('Control+z');
    await eventually(async () => await read() === body, 'Undo should still work');
    const undo = (await cursor()).head;
    await press('Control+Home');
    await press('Alt+j');
    await eventually(() => atPoint(undo), 'Undo location was lost');
    await press('Control+y');
    await eventually(async () => await read() === changed, 'Redo should still work');
    await press('Control+Home');
    await press('Alt+j');
    await eventually(() => atPoint(target), 'Redo location was lost');
    report.checks.push('Moving does not destroy the CodeMirror undo or redo stacks.');
    return;
  }
  await back.click();
  await eventually(async () => reads.at(-1) === previous && await editor.isVisible() && !(await read()).includes(added), 'Did not open the earlier chapter');
  await eventually(async () => (await prefs()).last_files[project] === previous, 'Browsing preferences not flushed');
  if (scenario === 'return') {
    await page.setViewportSize({width:850,height:504});
    await button.waitFor();
    const bounds = await button.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 850 && bounds.y + bounds.height <= 505);
    await capture('earlier');
    await button.click();
    await eventually(() => atPoint(target), 'Click should restore the saved point from another chapter');
    assert.equal(await read(), changed);
    assert.equal(reads.at(-1), draft);
    await capture('restored');
    await press('Control+Home');
    await eventually(async () => (await prefs()).editor_positions[project+':'+draft]?.head === 0, 'Browsing cursor should persist separately');
    await page.reload({waitUntil:'domcontentloaded'});
    await editor.waitFor();
    await eventually(async () => (await cursor()).head === 0, 'Ordinary reload did not preserve browsing');
    await press('Alt+j');
    await eventually(() => atPoint(target), 'Restart lost the saved point');
    report.checks.push('A narrow-window click, normal startup and Alt+J preserve separate browsing and writing locations.');
  } else if (scenario === 'continue') {
    await put(preferences, {...await prefs(),opening:'home'});
    await page.reload({waitUntil:'domcontentloaded'});
    const before = reads.length;
    await page.getByRole('button',{name:/继续写作《/}).first().click();
    await eventually(() => atPoint(target), 'Continue writing should open the exact saved edit position');
    assert.deepEqual(reads.slice(before), [draft]);
    assert.equal(await read(), changed);
    report.checks.push('Continue writing enters the saved draft once with the caret visible.');
  } else if (scenario === 'changed') {
    const other = await put(content,{path:draft,etag:saved.etag,content:saved.content+'外部更新。'});
    await button.click();
    await eventually(async () => reads.at(-1) === draft && await editor.isVisible() && (await read()).endsWith('外部更新。'), 'The latest external text should open');
    await page.getByText(/正文已变化，原落笔位置/).first().waitFor();
    assert.notEqual((await cursor()).head, target);
    assert.equal((await disk()).etag, other.etag);
    report.checks.push('A changed revision opens without guessing the old offset or overwriting the external text.');
  } else {
    const existing = await prefs();
    const malicious = 'metadata/invalid.json';
    await put(preferences, {...existing, last_edited_files:{[project]:malicious},
      editor_positions:{...existing.editor_positions,[project+':edit:'+malicious]:point}});
    await page.reload({waitUntil:'domcontentloaded'});
    await editor.waitFor();
    await press('Alt+j');
    await page.waitForTimeout(320);
    assert(!reads.includes(malicious));
    assert.equal((await disk()).etag, saved.etag);
    report.checks.push('Invalid preferences cannot direct the editor to a non-manuscript file.');
  }
  assert.equal(saves, 1);
});
