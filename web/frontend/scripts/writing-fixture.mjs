/** Shared driver for the project's isolated public demo, never an author's workspace. */
import assert from 'node:assert/strict';
import {readFile, realpath, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export async function eventually(check, message, timeout = 12000) {
  const until = Date.now() + timeout;
  do {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 60));
  } while (Date.now() < until);
  assert.fail(message);
}

export async function writingFixture(name, run) {
  assert.match(name, /^[a-z0-9-]+$/);
  assert(process.argv[2], 'An isolated start-director-fixture directory is required');
  const folder = await realpath(process.argv[2]);
  const relative = path.relative(await realpath(path.join(root, 'desktop/build')), folder);
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  const cfg = JSON.parse(await readFile(path.join(folder, 'config.json'), 'utf8'));
  assert.equal(cfg.fixture, 'public-demo-only');
  const {url:origin, project, path:draft} = cfg;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(project, /^novel_[a-f0-9]{32}$/);
  assert.equal(draft, 'chapters/chapter-2/draft.md');
  const report = {name, errors:[], outbound:[], checks:[]};
  const base = '/api/projects/' + project;
  const content = base + '/files/content', copies = base + '/studio/recovery';
  const preferences = '/api/studio/preferences';
  const browser = await chromium.launch({channel:'msedge', headless:true});
  let livePage;
  try {
    const context = await browser.newContext({
      viewport:{width:1366, height:768}, reducedMotion:'reduce', locale:'zh-CN', serviceWorkers:'block',
    });
    const page = await context.newPage();
    livePage = page;
    const get = async url => {
      const response = await context.request.get(origin + url);
      assert.equal(response.status(), 200, url);
      return response.json();
    };
    const settings = await get(preferences);
    assert.equal(settings.demo_mode, true);
    const expectedRoot = await realpath(path.join(folder, 'workspace'));
    assert.equal(await realpath((await get('/api/health')).workspace), expectedRoot);
    const token = (await get('/api/session')).request_token;
    const put = async (url, data, revision) => {
      const headers = {'X-Novel-Request':token};
      if (revision) headers['If-Match'] = '"' + revision + '"';
      const response = await context.request.put(origin + url, {data,headers});
      assert.equal(response.status(), 200, url);
      return response.json();
    };
    const configure = opts => put(preferences, {
      ...settings.preferences, ui_language:'zh-CN', opening:'last', last_project:project,
      last_files:{[project]:draft}, last_edited_files:{[project]:draft},
      recovery:true, autosave:false, workspaces:{}, editor_positions:{},
      ai_open:false, focus_mode:false, reading_mode:false, ...opts,
    });
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => report.errors.push(error.message));
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        report.outbound.push(url.origin);
        return route.abort();
      }
      if (url.pathname === '/api/studio/codex/check') return route.fulfill({status:503,json:{}});
      return route.continue();
    });
    const editor = page.locator('.manuscript-editor .cm-content');
    const open = async () => {
      await page.goto(origin, {waitUntil:'domcontentloaded'});
      await editor.waitFor();
    };
    const disk = (file=draft) => get(content + '?path=' + encodeURIComponent(file));
    const remote = () => get(copies + '?path=' + encodeURIComponent(draft));
    const cacheKey = 'novel-studio:recovery:' + project + ':' + draft;
    const local = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), cacheKey);
    const capture = async label => {
      assert.match(label, /^[a-z0-9-]+$/);
      await page.screenshot({path:path.join(folder, name + '-' + label + '.png'), animations:'disabled'});
    };
    await run({report, project, draft, page, origin, content, copies, editor, open, capture,
      disk, remote, local, cacheKey, configure, preferences, get, put});
    assert.deepEqual(report.outbound, []);
    assert.deepEqual(report.errors, []);
    report.result = 'BROWSER_PASS';
  } catch (error) {
    report.result = 'FAIL';
    report.failure = String(error).slice(0, 700);
    if (livePage?.url().startsWith(origin + '/')) {
      report.visible = await livePage.locator('body').innerText({timeout:2000}).then(s => s.slice(0,2400)).catch(()=>null);
      await livePage.screenshot({path:path.join(folder, name + '-failure.png'), timeout:3000}).catch(()=>{});
    }
    throw error;
  } finally {
    await browser.close();
    await writeFile(path.join(folder, name + '.json'), JSON.stringify(report,null,2));
  }
  console.log(JSON.stringify(report));
}
