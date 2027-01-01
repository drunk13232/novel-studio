/** Integrated editor and reader check, restricted to the public demo fixture. */
import assert from 'node:assert/strict';
import {eventually, root, writingFixture} from './writing-fixture.mjs';
import {editorStateReader} from './editor-state-reader.mjs';

await writingFixture('reading-shelf', async fixture => {
  const {project, editor, page, get, disk, put, draft, content, configure, open, capture, report} = fixture;
  const read = await editorStateReader(page, root);
  const manuscript = await disk();
  const paragraphs = Array.from({length:300}, (_, i) => '第' + (i+1) + '段，船尾灯🛶，潮水在防波堤上留下一片白沫，远处的灯塔在海雾里忽明忽暗。');
  // Long lines reflow when the side pane opens. Keep the final paragraph
  // number inside the 32-character context saved for a collapsed caret.
  paragraphs[299] = '第300段，船尾灯🛶，潮水在防波堤上留下一片白沫。';
  const body = paragraphs.join('\n\n') + '\n';
  const prefix = '# 第二章 夜航\n\n';
  await put(content, {path:draft, etag:manuscript.etag, content:prefix + body});
  const before = await disk();
  const shelf = '/api/projects/' + project + '/experience/reading';
  const list = async () => (await get(shelf + '/bookmarks')).items;
  const writes = [], requests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === content && request.method() !== 'GET') writes.push(request.method());
    if (path.startsWith(shelf)) requests.push(path.slice(shelf.length));
  });
  await configure({nav_open:true});
  await open();
  assert.equal(await read(), body);
  const position = () => page.evaluate(async () => {
    const {EditorView} = await import('/__novel-test__/editor-view.mjs');
    const view = EditorView.findFromDOM(document.querySelector('.manuscript-editor .cm-editor'));
    const {head} = view.state.selection.main;
    const caret = view.coordsAtPos(head), bounds = view.scrollDOM.getBoundingClientRect();
    return {head, visible:!!caret && caret.top >= bounds.top-1 && caret.bottom <= bounds.bottom+1};
  });
  const dialog = page.locator('.bookmark-dialog');
  const query = dialog.locator('input[type=search]');
  async function find(text) {
    await page.keyboard.press('Alt+b');
    await query.waitFor();
    await query.fill(text);
    await dialog.locator('.bookmark-row').first().waitFor();
  }
  const menu = page.locator('.workspace-actions-menu');
  async function choose(label) {
    const button = menu.getByRole('button', {name:label, exact:true});
    if (!await button.isVisible()) await menu.locator('summary').first().click();
    await button.click();
  }

  await editor.press('Control+End');
  await editor.press('ArrowLeft');
  const {head} = await position();
  await page.keyboard.press('Control+F2');
  await eventually(async () => (await list()).some(item => item.start === prefix.length + head), 'saved actual UTF-16 caret');
  const mark = (await list()).find(item => item.start === prefix.length + head);
  assert.equal(mark.exact, '');
  assert.equal(mark.end, mark.start);
  await editor.press('Control+Home');
  await find('第300段');
  const row = dialog.locator('.bookmark-row').first();
  await row.getByTitle('书签名称').click();
  const label = dialog.locator('.bookmark-rename input');
  await label.fill('回到防波堤');
  await label.press('Enter');
  await row.getByText('回到防波堤').waitFor();
  await row.getByTitle('移入回收站').click();
  await row.waitFor({state:'hidden'});
  await dialog.locator('.bookmark-tabs button').last().click();
  await row.getByTitle('恢复').click();
  await row.waitFor({state:'hidden'});
  await dialog.locator('.bookmark-tabs button').first().click();
  await row.waitFor();
  await capture('restored');
  await query.press('Enter');
  await eventually(async () => {
    const current = await position();
    return current.head === head && current.visible;
  }, 'editor caret restored');
  report.checks.push('editor-caret', 'rename-trash-restore');

  const split = page.locator('.pinned-reference');
  const main = page.locator('.manuscript-editor .cm-scroller').first();
  const compare = async () => {
    await find('回到防波堤');
    await query.press('Control+Enter');
    await split.locator('.cm-content').first().waitFor();
    await eventually(async () => (await main.evaluate(el => el.clientWidth)) < fullWidth, 'draft reflowed');
  };
  const closeSplit = async () => {
    await split.locator('header button').first().click();
    await split.waitFor({state:'hidden'});
    await eventually(async () => (await main.evaluate(el => el.clientWidth)) === fullWidth, 'draft width restored');
  };
  const fullWidth = await main.evaluate(el => el.clientWidth);
  await compare();
  await eventually(async () => {
    const current = await position();
    return current.head === head && current.visible && await editor.evaluate(el => el.contains(document.activeElement));
  }, 'continue typing in the visible draft after opening a read-only comparison');
  await capture('compare-in-place');
  await closeSplit();
  await main.evaluate(el => {el.scrollTop = 0;});
  await eventually(async () => !(await position()).visible, 'author scrolled away from caret');
  await compare();
  const offscreen = await position();
  assert.equal(offscreen.head, head);
  assert(!offscreen.visible);
  assert((await main.evaluate(el => el.scrollTop)) < 2);
  assert.equal(await read(), body);
  await closeSplit();
  report.checks.push('comparison-keeps-visible-caret', 'comparison-respects-manual-scroll');

  await choose('阅读 / 批注');
  const reader = page.locator('.reader-layout');
  await reader.locator('article').first().waitFor();
  await reader.evaluate(el => {el.scrollTop = .71 * (el.scrollHeight - el.clientHeight);});
  await eventually(async () => {
    const value = await get(shelf + '/progress?path=' + encodeURIComponent(draft));
    return Math.abs((value.entry?.ratio ?? 0) - .71) < .01
      && Number.isInteger(value.entry?.anchor) && value.entry.anchor > body.length / 2;
  }, 'compact progress write');
  const seek = page.locator('.reader-seek');
  await eventually(async () => Math.abs(Number(await seek.inputValue()) - 710) < 10, 'reader scrubber shows progress');
  const notesToggle = page.locator('.reader-notes-toggle');
  for (const state of ['false', 'true']) {
    await notesToggle.click();
    assert.equal(await notesToggle.getAttribute('aria-pressed'), state);
    await eventually(async () => Math.abs(Number(await seek.inputValue()) - 710) < 20, 'sidebar reflow');
  }
  report.checks.push('reader-text-anchor', 'reader-scrubber', 'reader-notes-reflow');
  await page.keyboard.press('Control+F2');
  await eventually(async () => (await list()).some(item => item.reading), 'visible reader line bookmarked');
  const readerMark = (await list()).find(item => item.reading);
  assert(readerMark.exact && readerMark.start > body.length * .5);
  assert.equal((prefix + body).slice(readerMark.start, readerMark.end), readerMark.exact);
  await choose('返回编辑');
  await editor.waitFor();
  await find(readerMark.exact);
  await query.press('Enter');
  await eventually(() => page.evaluate(quote => {
    const range = [...(CSS.highlights.get('studio-bookmark') || [])][0];
    const rect = range?.getClientRects()[0];
    const area = document.querySelector('.reader-layout')?.getBoundingClientRect();
    return !!rect && !!area && range.toString() === quote && rect.top >= area.top && rect.bottom <= area.bottom;
  }, readerMark.exact), 'reader returned to the visible excerpt');
  await capture('reading');
  await choose('返回编辑');
  await editor.waitFor();
  await choose('写作便笺');
  const notes = page.locator('.writing-reference .writing-notes');
  const input = notes.locator('textarea');
  await input.fill('ＡＢＣ 返航时间');
  const tags = notes.locator('.note-tags');
  await tags.fill('伏笔，Ａ线、a线');
  await notes.getByRole('button', {name:'保存便笺', exact:true}).click();
  const card = notes.locator('article').filter({hasText:'返航时间'});
  await card.locator('.note-pin').click();
  await notes.locator('article[data-pinned="true"]').first().waitFor();
  await notes.locator('.note-query').fill('abc 返航');
  await eventually(async () => await notes.getAttribute('aria-busy') === 'false'
    && await card.locator('mark').count() >= 2, 'both normalized filters applied');
  assert.equal(await card.count(), 1);
  await card.locator('.note-edit').click();
  await input.fill('ＡＢＣ 返航时间改到清晨');
  await input.press('Control+Enter');
  await card.getByText('ＡＢＣ 返航时间改到清晨', {exact:true}).waitFor();
  const saved = (await get(shelf + '/notes')).items.filter(n => n.text === 'ＡＢＣ 返航时间改到清晨');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].path, draft);
  assert.equal(saved[0].pinned, true);
  assert.deepEqual(saved[0].tags, ['伏笔', 'Ａ线']);
  await card.locator('.note-tag-chip').first().click();
  await eventually(async () => await notes.getAttribute('aria-busy') === 'false'
    && await notes.locator('.notes-tag-filter').inputValue() === '#伏笔', 'exact tag filter');
  await notes.locator('.notes-state').selectOption('OPEN');
  await card.locator('.note-state').selectOption('DONE');
  await notes.locator('.note-empty').waitFor();
  await notes.locator('.notes-clear').click();
  await card.locator('.note-state:enabled').waitFor();
  assert.equal(await card.locator('.note-state').inputValue(), 'DONE');
  const entry = (await get(shelf + '/notes')).items.find(n => n.id === saved[0].id);
  assert.equal(entry.status, 'DONE');
  assert.deepEqual(entry.tags, saved[0].tags);
  assert.equal(entry.text, saved[0].text);
  report.checks.push('note-tags', 'note-state', 'note-facets');
  report.checks.push('note-edit', 'note-filter', 'note-pin', 'note-link-preserved');
  await capture('writing-notes');

  const marksBefore = await list();
  const excerpt = paragraphs[198] + '\n\n' + paragraphs[199];
  const start = body.indexOf(excerpt), end = start + excerpt.length;
  assert(start > 0);
  await page.evaluate(async ({start, end}) => {
    const {EditorView} = await import('/__novel-test__/editor-view.mjs');
    const view = EditorView.findFromDOM(document.querySelector('.manuscript-editor .cm-editor'));
    view.dispatch({selection:{anchor:start, head:end}, effects:EditorView.scrollIntoView(start, {y:'center'})});
    view.focus();
  }, {start, end});
  await page.locator('.selection-passage-action').waitFor();
  assert.equal(await page.locator('.selection-tools .ai-model-picker').count(), 0);
  await editor.press('Control+Alt+m');
  const passage = page.locator('.passage-dialog');
  await passage.waitFor();
  assert.equal(await passage.locator('blockquote').textContent(), excerpt);
  await passage.locator('textarea').fill('记下雾中的灯');
  await passage.locator('textarea').press('Control+Enter');
  await passage.waitFor({state:'hidden'});
  await notes.locator('.note-query').fill('１９９ 灯');
  await notes.locator('.notes-quoted').click();
  const linked = notes.locator('article').filter({hasText:'记下雾中的灯'});
  await linked.locator('blockquote mark').first().waitFor();
  const savedNote = (await get(shelf + '/notes')).items.find(item => item.text === '记下雾中的灯');
  assert.equal(savedNote.path, draft);
  assert.equal(savedNote.passage.start, prefix.length + start);
  assert.equal(savedNote.passage.end, prefix.length + end);
  assert.equal(savedNote.passage.exact, excerpt);
  await editor.press('Control+Home');
  await linked.locator('.passage-return').click();
  await eventually(async () => {
    const current = await position();
    return current.visible && current.head === end;
  }, 'returned to the saved passage inside the editor');
  await capture('passage-note');
  await linked.locator('.passage-unlink').click();
  await passage.locator('.primary').click();
  await linked.waitFor({state:'hidden'});
  const unlinked = (await get(shelf + '/notes')).items.find(item => item.id === savedNote.id);
  assert(!unlinked.passage);
  assert.equal(unlinked.text, savedNote.text);
  assert.equal(unlinked.path, savedNote.path);
  assert.deepEqual(await list(), marksBefore);
  assert(requests.includes('/notes/search'), 'the editor requests paged note results');
  report.checks.push('local-selection', 'passage-create', 'passage-filter', 'passage-return', 'passage-unlink');

  assert(!requests.includes(''), 'a reader scroll must never fetch the full shelf');
  assert.deepEqual(writes, []);
  assert.deepEqual(await disk(), before);
  report.checks.push('reader-excerpt', 'progress-only', 'no-manuscript-write');
});
