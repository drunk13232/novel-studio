/** Hold a real save receipt beyond the recovery debounce. Check both stores, not just the status bar. */
import assert from 'node:assert/strict';
import {writingFixture} from './writing-fixture.mjs';

const scenario = process.argv.find(s => s.startsWith('--scenario='))?.split('=')[1] || 'same';
assert(['same','newer','other-window','device','refused'].includes(scenario));

await writingFixture('autosave-' + scenario, async fixture => {
  const {report,page,origin,content,copies,draft,cacheKey,configure,open,editor,disk,remote,local,put} = fixture;
  const saved = '码头的时钟停在两点。', later = '另外一只表还走着。';
  await configure({autosave:true, autosave_delay:800});
  const original = await disk();
  assert.equal(await remote(), null);
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  let started;
  const pending = new Promise(resolve => {started = resolve;});
  const operations = report.operations = [];
  let callbackFailure;
  let external, saves = 0;
  await page.route('**/api/projects/**', async route => {
    try {
      const request = route.request(), url = request.url().split('?')[0];
      const method = request.method();
      if (method === 'GET' || ![origin+content, origin+copies].includes(url)) return route.fallback();
      const op = {kind:url.endsWith('/recovery')?'recovery':'content', method};
      operations.push(op);
      if (op.kind === 'content') {
        saves++;
        const response = await route.fetch();
        op.status = response.status();
        if (saves === 1) {started(); await gate;}
        return route.fulfill({response});
      }
      assert.match(request.headers()['if-match'] || '', /^"(?:missing|[a-f0-9]{64})"$/);
      if (method === 'DELETE' && !external) {
        if (scenario === 'refused') {
          op.status = 503;
          return route.fulfill({status:503,json:{detail:'isolated cleanup refused'}});
        }
        if (scenario === 'device' || scenario === 'other-window') {
          external = {path:draft,etag:original.etag,content:original.content+'\n'+later};
          if (scenario === 'other-window') await put(copies,external);
          else await page.evaluate(([key,value]) => localStorage.setItem(key,JSON.stringify(value)), [cacheKey,external]);
        }
      }
      const response = await route.fetch();
      op.status = response.status();
      return route.fulfill({response});
    } catch (error) {
      callbackFailure = error;
      await route.abort().catch(() => {});
    }
  });
  await open();
  await editor.click({position:{x:10,y:10}});
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(saved);
  const waitUntil = async check => {
    const end = Date.now()+12000;
    while (Date.now()<end) {
      if (callbackFailure) throw callbackFailure;
      if (await check()) return;
      await page.waitForTimeout(50);
    }
    throw new Error('No progress. ' + JSON.stringify(operations));
  };
  const primary = page.waitForRequest(req=>req.url()===origin+content && req.method()==='PUT');
  try {
    await primary;
    await Promise.race([pending, page.waitForTimeout(8000).then(() => {
      if (operations[0]?.status !== 200) throw new Error('The held write failed');
    })]);
    assert((await disk()).content.includes(saved));
    assert((await local()).content.includes(saved));
    await page.waitForTimeout(600);
    if (scenario === 'newer') {
      await page.keyboard.insertText(later);
      await waitUntil(async () => (await local())?.content.includes(later));
    }
  } finally {
    release();
  }
  await waitUntil(async () => {
    const target = scenario === 'newer' ? 2 : 1;
    return saves >= target && (await page.locator('.document-status').innerText()).includes('已保存');
  });
  await page.waitForTimeout(550);
  if (callbackFailure) throw callbackFailure;
  const result = await disk(), device = await local(), workspace = await remote();
  const cleanups = operations.filter(o => o.method === 'DELETE');
  report.deviceRemains = !!device;
  report.workspaceRemains = !!workspace;
  assert.equal(result.content, original.content + saved + (scenario === 'newer' ? later : ''));
  assert.equal(saves, scenario === 'newer' ? 2 : 1);
  report.checks.push('The exact confirmed text is on disk, with no replayed save.');
  if (scenario === 'other-window') {
    assert.equal(workspace?.content,external.content);
    assert.deepEqual(cleanups.map(o=>o.status),[412]);
    assert(device?.content.includes(saved));
  } else if (scenario === 'refused') {
    assert(device?.content.includes(saved));
    assert.deepEqual(cleanups.map(o=>o.status),[503]);
  } else {
    assert.equal(workspace,null);
    assert.deepEqual(cleanups.map(o=>o.status),[200]);
    assert.deepEqual(device,scenario === 'device' ? external : null);
  }
  report.checks.push('Conditional cleanup preserves concurrent drafts and keeps local protection after an unacknowledged cleanup.');
});
