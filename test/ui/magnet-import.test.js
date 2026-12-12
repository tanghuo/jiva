import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import { chromium, createServer } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { initDb } from '../../src/server/data/sqlite.js';
import { createMagnetImportRepository } from '../../src/server/data/magnetImportRepository.js';
import { torrentMagnet } from '../../src/server/assets/torrentMagnet.js';

const browserPath = resolveBrowserPath();
test('dismissed magnet reminders survive reload and restart until pending tasks change', { timeout: 60000, skip: !browserPath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'magnet-notice-ui-'));
  const dataDir = path.join(root, 'data');
  await mkdir(dataDir);
  const db = initDb(path.join(dataDir, 'library.sqlite3'));
  const repo = createMagnetImportRepository(db), connection = repo.connect('123', 'Test');
  function pendingTask(hash) {
    const task = repo.create({ connectionId: connection.id, spaceId: 1, source: { hash: hash.repeat(40) } });
    return repo.save({ ...task, state: 'attention' });
  }
  const first = pendingTask('a');
  let app, context, page;
  t.after(async () => { await context?.close(); await app?.close(); db.close(); await rm(root, { recursive: true, force: true }); });
  async function start() {
    app = await createServer({ port: 0, dataDir });
    context = await chromium.launchPersistentContext(path.join(root, 'profile'), { executablePath: browserPath, headless: true });
    page = await context.newPage();
    await stubWorkbenchModels(page);
  }
  async function afterPoll(navigate) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/magnet-imports');
    await navigate();
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  await start();
  await page.goto(app.url);
  const notice = () => page.getByLabel('磁力导入通知');
  await notice().getByRole('button', { name: '收起' }).click();
  await afterPoll(() => page.reload());
  assert.equal(await notice().count(), 0);
  await context.close();
  await app.close();
  repo.save({ ...first, cacheBytes: 42 });
  await start();
  await afterPoll(() => page.goto(app.url));
  assert.equal(await notice().count(), 0);
  // A retry can return to the same state between two polls.
  const retry = repo.save({ ...repo.get(first.id), state: 'queued' });
  repo.save({ ...retry, state: 'attention' });
  await page.reload();
  await notice().getByText('1 个磁力导入任务待确认或待处理').waitFor();
  await notice().getByRole('button', { name: '收起' }).click();
  pendingTask('b');
  await notice().getByText('2 个磁力导入任务待确认或待处理').waitFor({ timeout: 20000 });
});

test('unknown submission can be explicitly resubmitted from its original task', { timeout: 60000, skip: !browserPath }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'magnet-resubmit-ui-'));
  const db = initDb(path.join(dataDir, 'library.sqlite3'));
  const repo = createMagnetImportRepository(db), connection = repo.connect('123', 'Test');
  const source = { original: `magnet:?xt=urn:btih:${'a'.repeat(40)}`, hash: 'a'.repeat(40), magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}` };
  const run = repo.create({ connectionId: connection.id, spaceId: 1, source });
  repo.save({ ...run, accountId: '123', state: 'attention', submitIntent: true, errorCode: 'SUBMISSION_UNKNOWN' });
  db.close();
  let submissions = 0;
  const app = await createServer({ port: 0, dataDir, importAdapter: { available: async () => true, async call(_account, action, _fields, options) {
    if (action === 'tasks') {
      if (!submissions) assert.equal(options.fresh, true);
      return submissions ? [{ info_hash: source.hash, status: 1 }] : [];
    }
    assert.equal(action, 'submit'); submissions++; return [source.hash];
  } } });
  let browser;
  t.after(async () => { await browser?.close(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage(); await stubWorkbenchModels(page);
  await page.goto(`${app.url}#imports?task=${run.id}`);
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: '重新提交到 115', exact: true }).click();
  assert.equal(submissions, 0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '重新提交到 115', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.magnet-task-detail')?.innerText.includes('远端等待'));
  assert.equal(submissions, 1);
  assert.equal(await page.getByRole('button', { name: '重新提交到 115', exact: true }).count(), 0);
});
test('expired task offers login beside the error and opens the QR connection panel', { timeout: 60000, skip: !browserPath }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'magnet-login-ui-'));
  const db = initDb(path.join(dataDir, 'library.sqlite3'));
  const repo = createMagnetImportRepository(db), connection = repo.connect('123', 'Test 115');
  const run = repo.create({ connectionId: connection.id, spaceId: 1, source: { original: 'magnet:test', hash: 'a'.repeat(40), magnet: 'magnet:test' } });
  repo.save({ ...run, accountId: '123', state: 'attention', stage: 'wait', remoteName: 'My download.zip', remoteStatus: '排队中', errorCode: 'AUTH_REQUIRED', error: '115 登录失效，请用原账号重新登录' });
  repo.event(run.id, { type: 'remote_failed', stage: 'submit', action: 'submit', code: '115_TIMEOUT' });
  db.close();
  let logins = 0;
  const adapter = {
    available: async () => true,
    loginStart: async () => { logins++; return { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', expires: Date.now() + 240000, image: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=' }; },
    loginPoll: async () => ({ status: 'waiting' }),
  };
  const app = await createServer({ port: 0, dataDir, importAdapter: adapter });
  let browser;
  t.after(async () => { await browser?.close(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage(); await stubWorkbenchModels(page);
  await page.goto(`${app.url}#imports?task=${run.id}`);
  await page.getByRole('button', { name: '重新登录 115', exact: true }).click();
  await page.getByRole('button', { name: '扫码登录 / 重新登录', exact: true }).click();
  await page.getByAltText('使用 115 手机 App 扫码登录').waitFor();
  assert.equal(logins, 1);
  assert.match(await page.getByLabel('任务详情', { exact: true }).innerText(), /上次 115 状态：排队中/);
  assert.match(await page.getByLabel('任务详情', { exact: true }).innerText(), /115 任务名：My download.zip/);
  assert.match(await page.getByLabel('导入任务列表', { exact: true }).innerText(), /My download.zip/);
  await page.getByText('来源与处理记录', { exact: true }).click();
  assert.match(await page.locator('.magnet-event-log').innerText(), /115_TIMEOUT/);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('link', { name: '导出完整日志' }).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), `magnet-import-${run.id}-logs.json`);
});
test('torrent files paste from Wiki, choose, drop and native clipboard visibly fill the magnet form', { timeout: 60000, skip: !browserPath }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'torrent-input-ui-'));
  const app = await createServer({ port: 0, dataDir });
  let browser;
  t.after(async () => { await browser?.close(); await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage(); await stubWorkbenchModels(page);
  const body = 'd4:infod6:lengthi1e4:name1:xee', magnet = torrentMagnet(Buffer.from(body));
  await page.goto(app.url + '#wiki');
  await page.getByRole('button', { name: '添加内容', exact: true }).waitFor();
  await page.evaluate(value => { const transfer = new DataTransfer(); transfer.items.add(new File([value], 'example.torrent')); document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer })); }, body);
  await page.waitForURL('**/#imports');
  await page.getByRole('status').filter({ hasText: '已识别磁力' }).waitFor();
  assert.equal(await page.getByLabel('磁力链接', { exact: true }).inputValue(), magnet);
  await page.getByLabel('种子文件', { exact: true }).setInputFiles({ name: 'bad.torrent', mimeType: 'application/x-bittorrent', buffer: Buffer.from('bad') });
  await page.getByRole('alert').filter({ hasText: '种子文件无效' }).waitFor();
  await page.getByLabel('种子文件', { exact: true }).setInputFiles({ name: 'ok.torrent', mimeType: 'application/x-bittorrent', buffer: Buffer.from(body) });
  await page.getByRole('status').filter({ hasText: '已识别磁力' }).waitFor();
  await page.getByLabel('磁力链接', { exact: true }).fill('');
  await page.evaluate(value => { const transfer = new DataTransfer(); transfer.items.add(new File([value], 'drop.torrent')); document.querySelector('.magnet-imports').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })); }, body);
  await page.waitForFunction(m => document.querySelector('.magnet-create textarea')?.value === m, magnet);
  const nativeMagnet = 'magnet:?xt=urn:btih:' + 'b'.repeat(40);
  await page.route('**/api/magnet-imports/clipboard-torrent', route => route.fulfill({ json: { input: { magnet: nativeMagnet } } }));
  await page.evaluate(() => document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() })));
  await page.waitForFunction(m => document.querySelector('.magnet-create textarea')?.value === m, nativeMagnet);
});
test('magnet task survives navigation, previews and confirms into its fixed space', { timeout: 60000, skip: !browserPath }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'magnet-ui-'));
  const png = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#456789' } }).png().toBuffer();
  const adapter = {
    available: async () => true,
    async call(_account, action, f) {
      if (action === 'tasks') return [{ info_hash: 'a'.repeat(40), status: 2, file_id: '1' }];
      if (action === 'stat') return { FileID: '1', Name: 'UI sample', IsDirectory: true };
      if (action === 'list') return [{ FileID: '2', ParentID: '1', Name: 'test.png', Size: png.length }];
      if (action === 'download') { await mkdir(f.root, { recursive: true }); await writeFile(path.join(f.root, f.target), png); return {}; }
      throw Error('Unexpected call');
    },
  };
  const app = await createServer({ port: 0, dataDir, importAdapter: adapter, importLimits: { freeBytes: 0 } });
  const db = initDb(path.join(dataDir, 'library.sqlite3')); createMagnetImportRepository(db).connect('123', 'Test 115'); db.close();
  let browser;
  t.after(async () => { await browser?.close(); await app.close(); assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir())); await rm(dataDir, { recursive: true, force: true }); });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await stubWorkbenchModels(page);
  await page.goto(`${app.url}#imports`);
  await page.getByLabel('磁力链接', { exact: true }).fill(`magnet:?xt=urn:btih:${'a'.repeat(40)}`);
  await page.getByRole('button', { name: '创建导入任务', exact: true }).click();
  await page.getByRole('heading', { name: '任务 #1 · 待确认', exact: true }).waitFor({ timeout: 15000 });
  await page.getByLabel('标题', { exact: true }).fill('Confirmed title');
  await page.reload();
  await page.goto(app.url + '#wiki');
  await page.getByRole('button', { name: /^通知(?:，|$)/ }).click();
  const notice = page.getByRole('dialog', { name: '通知', exact: true });
  await notice.getByRole('button', { name: /确认图集导入/ }).click();
  await page.waitForURL('**/#imports?task=1');
  await page.getByLabel('标题', { exact: true }).fill('Confirmed title');
  await page.screenshot({ path: path.resolve('.local/magnet-import-ui.png'), fullPage: true });
  await page.getByRole('button', { name: '确认导入所选图集', exact: true }).click();
  await page.getByRole('heading', { name: '任务 #1 · 已完成', exact: true }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: /^通知(?:，|$)/ }).click();
  await notice.getByText('没有未读通知').waitFor();
  await notice.getByRole('button', { name: '关闭通知' }).click();
  await page.getByRole('button', { name: /打开图集 #/ }).click();
  await page.getByRole('button', { name: '图集信息', exact: true }).click();
  await page.getByRole('link', { name: '导入来源 · 任务 #1', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});
