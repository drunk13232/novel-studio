import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';

const dir = path.resolve(process.argv[2]);
const basePort = Number(process.argv[3] || 19514);
const stateTest = process.argv.includes('--state');
const executable = process.argv.slice(4).find(arg => arg !== '--state');
const exe = executable ? path.resolve(executable) : null;
const python = path.resolve('web/backend/.venv/Scripts/python.exe');
const report = {boundary: 'isolated editor UI + standard MCP client' + (stateTest ? ' + deterministic model fixture' : ''), checks: [], pageErrors: []};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const firstPage = text => Array.from(text).slice(0, 8000).join('');
const check = message => {report.checks.push(message); console.log('PASS ' + message);};
const locales = {};
for (const name of ['common', 'editor', 'navigation', 'reliability', 'writing']) {
  locales[name] = JSON.parse(await readFile('web/frontend/public/locales/zh-CN/' + name + '.json', 'utf8'));
}

let fixture, cfg, browser, page, bridge;
let taskId = 0;
const children = new Set();
function launch(command, args, options = {}) {
  const child = spawn(command, args, {windowsHide: true, ...options});
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}
async function eventually(fn) {
  for (let i = 0; i < 110; i++) {
    if (await fn()) return;
    await wait(120);
  }
  assert.fail('Expected state was not observed');
}
async function start(port, resume = false) {
  fixture = launch(python, ['-B', 'web/frontend/scripts/start-workbuddy-fixture.py', dir,
    '--port', String(port), ...(resume ? ['--resume'] : []), ...(stateTest ? ['--state'] : [])]);
  let failure = '';
  fixture.stderr.on('data', data => {failure = (failure + data).slice(-1800);});
  await eventually(async () => {
    if (fixture.exitCode !== null) assert.fail('Fixture exited: ' + failure);
    try {
      cfg = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
      if (cfg.fixture !== 'public-demo-workbuddy' || new URL(cfg.url).port !== String(port)) return false;
      return (await fetch(cfg.url + '/api/session')).ok;
    } catch {return false;}
  });
}
async function browserApi(route, method = 'GET', data) {
  const session = await (await fetch(cfg.url + '/api/session')).json();
  const response = await fetch(cfg.url + route, {
    method,
    headers: {'X-Novel-Request': session.request_token, 'Content-Type': 'application/json'},
    ...(data === undefined ? {} : {body: JSON.stringify(data)}),
  });
  const value = await response.json();
  assert(response.ok, JSON.stringify(value).slice(0, 700));
  return value;
}
async function stop() {
  if (fixture?.exitCode !== null) return;
  await browserApi('/api/test-fixture-exit', 'POST', {});
  await eventually(() => fixture.exitCode !== null);
}

async function startMcp(protocol = '2024-11-05', config) {
  const command = config?.command ?? (exe || python);
  const args = config?.args ?? [
    ...(exe ? [] : ['-B', 'desktop/launcher.py']), '--workbuddy-mcp', '--studio-data', cfg.profile,
  ];
  const worker = launch(command, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {...process.env, PYTHONDONTWRITEBYTECODE: '1', ...config?.env},
  });
  const replies = new Map();
  let workerError = '';
  worker.stderr.on('data', data => {workerError = (workerError + data).slice(-1600);});
  createInterface({input: worker.stdout}).on('line', line => {
    try {
      const message = JSON.parse(line);
      replies.get(message.id)?.(message);
    } catch (error) {report.pageErrors.push(String(error));}
  });
  worker.on('exit', () => {
    for (const reply of replies.values()) reply({error: {message: 'MCP worker exited: ' + workerError}});
  });
  function rpc(method, params) {
    const id = ++taskId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {replies.delete(id); reject(new Error(method + ' timed out'));}, 35000);
      replies.set(id, message => {
        clearTimeout(timer);
        replies.delete(id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      });
      worker.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
    });
  }
  const initialize = await rpc('initialize', {protocolVersion: protocol, capabilities: {},
    clientInfo: {name: 'NovelStudioIntegrationTest', version: '1.0'}});
  assert.equal(initialize.serverInfo.name, 'NovelStudioWorkBuddy');
  worker.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n');
  const {tools} = await rpc('tools/list', {});
  assert.deepEqual(tools.map(x => x.name), ['connection_status', 'read_chapter', 'read_selection', 'find_story_evidence',
    'propose_change', 'list_drafts', 'read_draft', 'list_projects', 'select_project', 'get_work_status',
    'read_outline', 'propose_state_update', 'get_state_proposal_status']);
  assert.equal(tools.find(x => x.name === 'propose_state_update').annotations.readOnlyHint, false);
  return {worker, async call(name, args = {}, allowed = true, retryBusy = allowed && name === 'propose_change') {
    const result = await rpc('tools/call', {name, arguments: args});
    const value = result.structuredContent ?? JSON.parse(result.content[0].text);
    if (retryBusy && result.isError && value.code === 'WORKSPACE_BUSY') {
      report.workspaceBusyRetries = (report.workspaceBusyRetries ?? 0) + 1;
      await wait(200);
      return this.call(name, args, allowed, false);
    }
    assert.equal(!!result.isError, !allowed, JSON.stringify(value).slice(0, 800));
    assert.equal(value.ok, allowed);
    return value;
  }};
}

const cm = () => page.locator('.manuscript-editor .cm-content[contenteditable=true]');
const panel = () => page.locator('.workbuddy-panel');
const dialog = () => page.locator('.diff-dialog');
const btn = (name, within = page) => within.getByRole('button', {name, exact: true});

async function openBook() {
  await page.goto(cfg.url, {waitUntil: 'domcontentloaded'});
  const entry = page.locator('.bookshelf-return').first();
  await Promise.race([entry.waitFor(), cm().waitFor()]);
  if (await entry.isVisible()) await entry.click();
  await cm().waitFor();
  const links = page.locator('.chapter-link');
  await links.nth(1).waitFor();
  if (!await links.nth(1).evaluate(el => el.classList.contains('selected'))) {
    await links.nth(1).click();
    await eventually(async () => (await cm().innerText()).includes(cfg.quote) || (await cm().innerText()).includes('岑宁'));
  }
}
async function openPanel() {
  await page.locator('[data-workbuddy-button]').click();
  await panel().waitFor();
}
async function selectFirstLine() {
  await cm().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
}
async function openCandidate(id) {
  await openPanel();
  await btn(locales.navigation.workbuddy_drafts, panel()).click();
  await panel().locator('[data-workbuddy-draft="' + id + '"]').getByRole('button').click();
  await dialog().waitFor();
  await dialog().locator('.diff-hunks[data-diff-ready="true"]').waitFor();
}
const inFixture = file => path.join(cfg.workspace, 'projects', cfg.project, file);
const content = async () => (await readFile(inFixture(cfg.path), 'utf8')).replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');

async function verifyState(context) {
  const {navigation: nav, reliability: state, writing, common} = locales;
  const stateDialog = () => page.locator('.state-review-dialog');
  const r = '/api/projects/' + cfg.project + '/writing-assist';
  const original = await readFile(inFixture(cfg.path));
  const stateFiles = ['chapter-ledger.yaml', 'current-story-state.yaml', 'timeline.yaml',
    'foreshadowing.yaml', 'knowledge-state.yaml', 'characters/' + cfg.actor + '.yaml'];
  const bytes = (id = cfg.project) => Promise.all(stateFiles.map(name => readFile(path.join(cfg.workspace, 'projects', id, 'state', name))));
  const before = await bytes();
  const otherBefore = await bytes(cfg.other);
  const catalog = await bridge.call('list_projects', {limit: 1});
  assert.equal(catalog.total, 2);
  assert.deepEqual(Object.keys(catalog.projects[0]).sort(), ['authorized', 'id', 'title']);
  assert.equal((await bridge.call('list_projects', {offset: catalog.next_offset})).projects.length, 1);
  await bridge.call('get_work_status', {}, false);
  await bridge.call('select_project', {project_id: cfg.project, confirm: true}, false);
  const first = await bridge.call('select_project', {project_id: cfg.other});
  assert.equal(first.status, 'PENDING_AUTHOR');
  await bridge.call('read_outline', {chapter: 2}, false);
  await page.goto(cfg.url, {waitUntil: 'domcontentloaded'});
  await openPanel();
  await btn(nav.workbuddy_rejectSelection, panel()).click();
  await eventually(async () => (await bridge.call('select_project', {request_id: first.request_id})).status === 'REJECTED');
  const selection = await bridge.call('select_project', {project_id: cfg.project});
  assert.equal((await bridge.call('select_project', {project_id: cfg.project})).request_id, selection.request_id);
  await btn(nav.workbuddy_openAndAuthorize, panel()).click();
  await panel().locator('[data-workbuddy-connected="true"]').waitFor();
  assert.equal((await bridge.call('select_project', {request_id: selection.request_id})).status, 'APPROVED');
  await btn(common.closeDialog, panel()).click();
  await cm().waitFor();
  if (!(await cm().innerText()).includes(cfg.event)) await page.locator('.chapter-link').nth(1).click();
  await eventually(async () => (await bridge.call('get_work_status')).current_chapter === 2);
  check('MCP can list both novels from the bookshelf, and scope switches only after author approval');

  const info = await bridge.call('get_work_status');
  assert.equal(info.current_chapter, 2);
  assert.equal(info.last_committed_chapter, 1);
  assert.equal(info.last_commit, null);
  assert.equal(info.open_foreshadowing, 1);
  assert.deepEqual(info.pending_drafts, {manuscript: 0, state_observations: 0, state_diffs: 0});
  const outline = await bridge.call('read_outline', {chapter: 2, scene_id: 'north-gate'});
  assert.equal(outline.outline.scenes[0].id, 'north-gate');
  assert.equal(outline.knowledge_boundary.pov, cfg.actor);
  assert.equal(outline.knowledge_boundary.committed_through_chapter, 1);
  assert.equal(outline.plan_status, 'PLAN_NOT_FACT');
  assert.match(outline.revision, /^[0-9a-f]{64}$/);
  assert.equal((await bridge.call('read_outline', {chapter_id: cfg.chapter3})).outline.status, 'PLANNED');
  await bridge.call('read_outline', {chapter: 2, audience: 'WRITER'}, false);
  const manuscript = await bridge.call('read_chapter');
  const writer = await browserApi(r + '/context', 'POST', {
    path: manuscript.path, revision: manuscript.revision, scene_id: 'north-gate', task: 'scene',
  });
  await bridge.call('read_outline', {chapter: 2, audience: 'WRITER', context_id: writer.id}, false);
  await browserApi(r + '/context/' + writer.id + '/approve', 'POST', {context_hash: writer.context_hash, confirm: true});
  const safe = await bridge.call('read_outline', {chapter: 2, audience: 'WRITER', context_id: writer.id});
  assert(safe.outline.some(row => row.id === 'scene-plan:north-gate'));
  assert(!JSON.stringify(safe).includes('AUTHOR_ONLY_PAYOFF'));
  check('Progress distinguishes editor and State, and outline reads include an unwritten chapter and the approved Writer boundary');

  const observe = category => ({category, text: cfg[category], quote: cfg[category],
    start_utf16: manuscript.text.indexOf(cfg[category]), epistemic: 'EXPLICIT',
    ...(category === 'knowledge' ? {actor: cfg.actor} : {})});
  const observations = ['event', 'clue', 'knowledge'].map(observe);
  observations.push({category: 'event', text: '守门人是否在灯下待核对', quote: cfg.belief, epistemic: 'BELIEF'});
  const body = {target: manuscript.target, observations};
  const denied = await bridge.call('propose_state_update', {...body, observations: [{...observations[0], quote: '不在保存稿中的句子'}]}, false);
  assert.equal(denied.code, 'WORKBUDDY_QUOTE_NOT_FOUND');
  await bridge.call('propose_state_update', {...body, observations: [{...observations[0], start_utf16: 0}]}, false);
  const proposal = await bridge.call('propose_state_update', body);
  assert.equal(proposal.stage, 'WAITING_AUTHOR_REVIEW');
  assert.equal(proposal.state_changed, false);
  assert.equal((await bridge.call('propose_state_update', body)).id, proposal.id);
  assert.equal((await bridge.call('get_work_status')).pending_drafts.state_observations, 1);
  assert.deepEqual(await bytes(), before);
  assert.deepEqual(await readFile(inFixture(cfg.path)), original);
  const receipt = () => bridge.call('get_state_proposal_status', {id: proposal.id});
  const waitStage = expected => eventually(async () => (await receipt()).stage === expected);
  check('MCP accepts version-bound event, clue, and knowledge evidence, rejects fabricated anchors and deduplicates retries');

  await openPanel();
  const candidate = panel().locator('[data-workbuddy-state="' + proposal.id + '"]');
  await candidate.waitFor();
  await page.screenshot({path: path.join(dir, 'workbuddy-inbox.png')});
  await candidate.getByRole('button').click();
  await stateDialog().locator('.state-observation').first().waitFor();
  const cards = stateDialog().locator('.state-observation');
  assert.equal(await cards.count(), 1);
  const chooseFact = stateDialog().getByLabel(state.chooseObservation, {exact: true});
  assert.equal(await chooseFact.locator('option').count(), 4);
  await btn(state.nextObservation, stateDialog()).click();
  assert(await cards.locator('blockquote').getByText(cfg.clue, {exact: true}).isVisible());
  await btn(state.previousObservation, stateDialog()).click();
  await page.screenshot({path: path.join(dir, 'state-evidence.png')});
  await page.setViewportSize({width: 375, height: 780});
  const bounds = await stateDialog().boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 375);
  const overflow = await stateDialog().evaluate(el => el.scrollWidth > el.clientWidth + 1);
  assert.equal(overflow, false);
  await page.keyboard.press('Tab');
  assert(await stateDialog().evaluate(el => el.contains(document.activeElement)));
  await page.screenshot({path: path.join(dir, 'state-compact.png')});
  await page.setViewportSize({width: 1460, height: 950});
  for (let i = 0; i < 3; i++) {
    await btn(state.observation_accept, cards).click();
    await btn(state.nextObservation, stateDialog()).click();
  }
  await btn(state.observation_reject, cards).click();
  await btn(writing.saveFactReview, stateDialog()).click();
  await waitStage('NEEDS_FINAL');
  assert.deepEqual(await bytes(), before);
  await btn(state.runFinalNow, stateDialog()).click();
  await waitStage('READY_FOR_MEMORY');
  const memory = btn(state.sendMemory, stateDialog());
  assert(await memory.isDisabled());
  await stateDialog().getByLabel(state.stateTime, {exact: true}).fill('2041-10-04T20:10:00+08:00');
  await memory.click();
  await waitStage('DIFF_PENDING');
  assert.deepEqual(await bytes(), before);
  const proposedDiff = await receipt();
  assert(proposedDiff.proposal_id);
  const changes = await browserApi(r + '/state-workflow?' + new URLSearchParams({
    path: cfg.path, revision: manuscript.revision, report_id: proposal.id,
  }));
  const diff = changes.proposals.find(row => row.id === proposedDiff.proposal_id);
  assert.equal(diff.observation_report_id, proposal.id);
  assert.equal(diff.operations.length, 5);
  check('The real author review, Final task, and Memory handoff produce a linked diff while official State stays unchanged');

  await btn(state.validateNow, stateDialog()).click();
  await waitStage('VALIDATED');
  assert.deepEqual(await bytes(), before);
  const commit = btn(state.commitNow, stateDialog());
  await commit.waitFor();
  assert(await commit.isDisabled());
  await page.screenshot({path: path.join(dir, 'state-diff.png')});
  await stateDialog().getByRole('checkbox', {name: state.confirmState, exact: true}).check();
  await commit.click();
  await waitStage('COMMITTED');
  const committed = await receipt();
  assert.equal(committed.commit_receipt.chapter, 2);
  const after = await bytes();
  assert(after[2].toString().includes('WB_FIXTURE_EVENT'));
  assert(after[3].toString().includes('DEVELOPING'));
  assert(after[4].toString().includes('WB_FIXTURE_FACT'));
  assert(after[5].toString().includes('WB_FIXTURE_FACT'));
  assert.deepEqual(await readFile(inFixture(cfg.path)), original);
  const finished = await bridge.call('get_work_status');
  assert.equal(finished.last_committed_chapter, 2);
  assert(finished.last_commit);
  assert.equal(finished.pending_drafts.state_diffs + finished.pending_drafts.state_observations, 0);
  check('Semantic validation leaves State unchanged until the author confirms; official State then records the event, clue advance, and synchronized knowledge');

  await page.close();
  await stop();
  await start(basePort + 1, true);
  page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.setDefaultTimeout(18000);
  await openBook();
  await eventually(async () => (await bridge.call('connection_status')).editor_connected);
  await waitStage('COMMITTED');
  const switchBook = await bridge.call('select_project', {project_id: cfg.other});
  assert.equal((await bridge.call('get_work_status')).project_id, cfg.project);
  await openPanel();
  await btn(nav.workbuddy_openAndAuthorize, panel()).click();
  await eventually(async () => (await bridge.call('select_project', {request_id: switchBook.request_id})).editor_connected);
  assert.equal((await bridge.call('get_work_status')).project_id, cfg.other);
  await bridge.call('read_chapter', {target: manuscript.target}, false);
  await bridge.call('get_state_proposal_status', {id: proposal.id}, false);
  assert.deepEqual(await bytes(cfg.other), otherBefore);
  await panel().locator('.workbuddy-access summary').click();
  await btn(nav.workbuddy_disable, panel()).click();
  await btn(nav.workbuddy_enable, panel()).waitFor();
  await bridge.call('get_work_status', {}, false);
  check('Commit receipts survive restart, old locations cannot cross a project switch, and revocation applies immediately');
}

try {
  await start(basePort);
  bridge = await startMcp();
  const current = await bridge.call('connection_status');
  assert(!current.authorized);
  await bridge.call('read_chapter', {}, false);
  const unauth = await fetch(cfg.url + '/api/workbuddy/call', {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: '{"tool":"connection_status","arguments":{}}'});
  assert.equal(unauth.status, 403);
  check('The MCP catalog loads and denies story access until the author connects an editor');

  const preferences = (await browserApi('/api/studio/preferences')).preferences;
  await browserApi('/api/studio/preferences', 'PUT', {...preferences, opening: 'home', autosave: false});
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({viewport: {width: 1460, height: 950}, locale: 'zh-CN', reducedMotion: 'reduce'});
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== cfg.url) return route.abort();
    if (route.request().url().endsWith('/api/studio/codex/check')) return route.fulfill({status: 503, body: '{}'});
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.setDefaultTimeout(18000);
  if (stateTest) {
    await verifyState(context);
    assert.deepEqual(report.pageErrors, []);
    report.result = 'PASS';
  } else {
  await openBook();
  await openPanel();
  await panel().locator('.workbuddy-access summary').click();
  const downloadPromise = page.waitForEvent('download');
  await panel().getByRole('link', {name: locales.navigation.workbuddy_mcpDownload}).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'novel-studio-mcp.json');
  const {mcpServers} = JSON.parse(await readFile(await download.path(), 'utf8'));
  const worker = mcpServers.novel_studio;
  assert.equal(worker.type, 'stdio');
  assert.equal(worker.args.at(-1), cfg.profile);
  const imported = await startMcp('2025-11-25', worker);
  await imported.call('read_chapter', {}, false);
  await btn('授权当前作品', panel()).click();
  await panel().locator('[data-workbuddy-connected="true"]').waitFor();
  assert.equal((await imported.call('read_chapter', {limit: 20})).path, cfg.path);
  check('The downloaded Qoder/ZCode JSON starts a worker and follows the current editor authorization');
  await btn(locales.common.closeDialog, panel()).click();

  const before = await content();
  const chapter = await bridge.call('read_chapter', {limit: 3000});
  assert.equal(chapter.path, cfg.path);
  assert.equal(chapter.source_kind, 'draft');
  assert.equal(chapter.source, 'saved_manuscript');
  assert(chapter.project_title && chapter.next_offset);
  let text = chapter.text, next = chapter.next_offset;
  while (next !== null) {
    const chunk = await bridge.call('read_chapter', {target: chapter.target, offset: next, limit: 3000});
    assert.equal(chunk.revision, chapter.revision);
    text += chunk.text;
    next = chunk.next_offset;
  }
  assert.equal(text, before);
  check('Saved chapter identity and all pages of long Chinese text match the real file');

  await selectFirstLine();
  const first = await bridge.call('read_selection');
  assert.equal(first.text, cfg.quote);
  await page.keyboard.press('End');
  await page.keyboard.insertText('未保存的作者修改');
  const dirty = await bridge.call('read_chapter');
  assert.equal(dirty.editor_has_unsaved_changes, true);
  assert.equal(dirty.text, firstPage(before));
  await bridge.call('read_selection', {}, false);
  await bridge.call('propose_change', {target: first.target, replacement: '并发期间不提交。'}, false);
  await page.keyboard.press('Control+z');
  assert.equal(await content(), before);
  check('Unsaved author edits stay in the editor and block new selection proposals');

  const evidence = await bridge.call('find_story_evidence', {query: '潮汐门'});
  const hit = evidence.passages.find(x => x.path === cfg.path);
  assert(hit && hit.revision === chapter.revision && before.slice(hit.start, hit.end) === hit.exact);
  const lore = await bridge.call('find_story_evidence', {query: '潮汐邮局', character: '周栖', target: first.target});
  assert(lore.confirmed_settings.some(x => x.name === '潮汐邮局' && x.revision && x.quote));
  assert(lore.characters.some(x => x.name === '周栖' && x.revision && x.as_of_committed_chapter <= 1));
  check('Chinese evidence points to the saved span, confirmed lore and prior-chapter character projection');

  await selectFirstLine();
  const captured = await bridge.call('read_selection');
  assert.equal(captured.text, cfg.quote);
  await page.locator('.chapter-link').first().click();
  await eventually(async () => (await bridge.call('read_chapter')).chapter === 1);
  const anchored = await bridge.call('find_story_evidence', {query: '潮汐门', target: captured.target});
  assert.equal(anchored.through_chapter, 2);
  assert(anchored.passages.some(hit => hit.path === cfg.path));
  const replacement = '岑宁压低声音：“潮汐门的事，我记得。”🌊';
  const request = {target: captured.target, replacement, note: '隔离验收的对白修改。'};
  const proposal = await bridge.call('propose_change', request);
  assert.equal(proposal.path, cfg.path);
  assert.equal(await content(), before);
  bridge.worker.stdin.end();
  bridge = await startMcp('2025-03-26');
  const replay = await bridge.call('propose_change', request);
  assert.equal(replay.id, proposal.id);
  assert(replay.replayed);
  assert.equal((await bridge.call('list_drafts')).total, 1);
  assert.equal((await bridge.call('read_draft', {id: proposal.id})).text, replacement);
  check('Switching chapters and reconnecting the MCP worker preserve target identity and deduplicate a retry');

  await openCandidate(proposal.id);
  const accept = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/decision'));
  await btn(locales.editor.acceptSelectedChanges, dialog()).click();
  const accepted = await accept;
  assert(accepted.ok(), await accepted.text());
  await dialog().waitFor({state: 'hidden'});
  const changed = before.replace(cfg.quote, replacement);
  assert.equal(await content(), changed);
  assert((await cm().innerText()).includes(replacement));
  assert.equal((await bridge.call('read_chapter')).text, firstPage(changed));
  assert.equal((await bridge.call('read_draft', {id: proposal.id})).status, 'ACCEPTED');
  const bytes = await readFile(inFixture(cfg.path));
  assert.deepEqual([...bytes.subarray(0, 3)], [239, 187, 191]);
  assert(!bytes.toString().replaceAll('\r\n', '').includes('\n'));
  check('Existing Diff acceptance updates the real editor and disk, retaining BOM and CRLF');

  const keepDisk = page.getByRole('button', {name: '保留磁盘版本', exact: true});
  if (await keepDisk.isVisible()) {
    await keepDisk.click();
    await keepDisk.waitFor({state: 'hidden'});
  }
  const historyButton = btn(locales.editor.history);
  if (!await historyButton.isVisible()) {
    const menu = page.locator('details.toolbar-more').filter({has: page.getByText(locales.editor.history, {exact: true})}).first();
    await menu.locator('summary').click();
  }
  await historyButton.click();
  const history = page.locator('.v12-history');
  await history.getByRole('button', {name: /作者接受局部 AI 候选/}).first().click();
  await btn(locales.common.restoreAsNewVersion, history).click();
  await eventually(async () => await content() === before);
  await eventually(async () => (await cm().innerText()).includes(cfg.quote));
  check('Existing version history restores the exact pre-acceptance text');

  await selectFirstLine();
  const again = await bridge.call('read_selection');
  const second = await bridge.call('propose_change', {target: again.target, replacement: '这是应当拒绝的候选。'});
  await openCandidate(second.id);
  await btn(locales.editor.rejectAll, dialog()).click();
  await dialog().waitFor({state: 'hidden'});
  assert.equal((await bridge.call('read_draft', {id: second.id})).status, 'REJECTED');
  assert.equal(await content(), before);
  check('Rejection is saved in the candidate record with no manuscript change');

  await selectFirstLine();
  const stale = await bridge.call('read_selection');
  const obsolete = await bridge.call('propose_change', {target: stale.target, replacement: '只在原始版本有效的建议。'});
  await page.keyboard.press('End');
  await page.keyboard.insertText('作者随后保存的文字。');
  const saved = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().includes('/files/content'));
  await page.keyboard.press('Control+s');
  assert((await saved).ok());
  const savedByAuthor = await content();
  assert(savedByAuthor.includes('作者随后保存的文字。'));
  await bridge.call('propose_change', {target: stale.target, replacement: '过期选段。'}, false);
  assert.equal(await content(), savedByAuthor);
  await openCandidate(obsolete.id);
  assert(await btn(locales.editor.acceptSelectedChanges, dialog()).isDisabled());
  await btn(locales.editor.closeRevisionPreview, dialog()).click();
  await dialog().waitFor({state: 'hidden'});
  assert.equal(await content(), savedByAuthor);
  check('A version conflict preserves new author text and blocks staging or adopting an obsolete write');

  const currentSaved = await bridge.call('read_chapter');
  const appendix = await imported.call('propose_change', {target: currentSaved.target, mode: 'append',
    replacement: '尚待审阅的续写。'});
  assert.equal(appendix.mode, 'append');
  assert.equal(await content(), savedByAuthor);

  await page.close();
  await stop();
  await bridge.call('connection_status', {}, false);
  await start(basePort + 1, true);
  page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(String(error)));
  page.setDefaultTimeout(18000);
  await openBook();
  await eventually(async () => (await bridge.call('connection_status')).editor_connected);
  assert.equal((await bridge.call('read_chapter')).text, firstPage(savedByAuthor));
  assert.equal((await bridge.call('read_draft', {id: appendix.id})).status, 'PROPOSED');
  await bridge.call('propose_change', {target: currentSaved.target, mode: 'append', replacement: '旧定位。'}, false);
  check('The same connector reattaches after server restart, preserves saved drafts and expires old targets');
  await openCandidate(appendix.id);
  const saveAppend = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/decision'));
  await btn(locales.editor.acceptSelectedChanges, dialog()).click();
  const appended = await saveAppend;
  assert(appended.ok(), await appended.text());
  await dialog().waitFor({state: 'hidden'});
  assert(await content() === savedByAuthor + '\n尚待审阅的续写。');
  assert.equal((await bridge.call('read_draft', {id: appendix.id})).status, 'ACCEPTED');
  check('A restarted editor can review and save a persisted continuation at the exact chapter end');

  await openPanel();
  await panel().locator('.workbuddy-access summary').click();
  await btn('撤销授权', panel()).click();
  await btn('授权当前作品', panel()).waitFor();
  await bridge.call('read_chapter', {}, false);
  check('Revoking the grant closes the live scope and denies subsequent reads');
  assert.deepEqual(report.pageErrors, []);
  report.result = 'PASS';
  }
} catch (error) {
  report.result = 'FAIL';
  report.error = String(error.stack || error);
  if (page && !page.isClosed()) report.visible = (await page.locator('body').innerText()).slice(-2600);
  if (page && !page.isClosed()) await page.screenshot({path: path.join(dir, 'failure.png')}).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  if (fixture?.exitCode === null) await stop().catch(() => fixture.kill());
  for (const child of children) child.stdin?.end();
  await writeFile(path.join(dir, 'workbuddy-verification.json'), JSON.stringify(report, null, 2));
}
