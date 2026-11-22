import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createServer, chromium } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';

const browserPath = resolveBrowserPath();
test('a late progress response cannot replace the subsequently selected import plan', { timeout: 30000, skip: !browserPath && 'Browser required' }, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reference-races-'));
  const app = await createServer({ port: 0, dataDir: dir });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  let releasePoll, releaseRun;
  const pollGate = new Promise(resolve => { releasePoll = resolve; });
  const runGate = new Promise(resolve => { releaseRun = resolve; });
  t.after(async () => {
    releasePoll(); releaseRun(); await browser.close(); await app.close();
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.ok(path.basename(dir).startsWith('reference-races-'));
    await rm(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  await stubWorkbenchModels(page);
  const plan = (id, title) => ({ id, title, directory: dir, spaceId: 1, metadata: { sourceRevision: title },
    items: [{ position: 0, sourceItemId: `${id}-front` }], groupCount: 1, imageCount: 1, completed: 0, failed: 0, skipped: 0, started: false });
  const first = plan(101, '计划甲'), second = plan(102, '计划乙');
  let pollStarted;
  const polled = new Promise(resolve => { pollStarted = resolve; });
  let pollFinished;
  const oldPollFinished = new Promise(resolve => { pollFinished = resolve; });
  await page.route('**/api/reference-imports**', async route => {
    const url = new URL(route.request().url());
    let response;
    if (url.pathname === '/api/reference-imports') response = { imports: [first, second].map(item => ({ ...item, total: 1 })) };
    else if (url.pathname.endsWith('/preview')) response = first;
    else if (url.pathname.endsWith('/continue')) { await runGate; response = { ...first, completed: 1, started: true, albumId: 11 }; }
    else if (url.pathname.endsWith('/101')) { pollStarted(); await pollGate; response = first; }
    else response = second;
    try { await route.fulfill({ json: response }); }
    finally { if (url.pathname.endsWith('/101')) pollFinished(); }
  });
  await page.goto(`${app.url}#wiki`);
  await page.locator('summary[aria-label="更多操作"]').click();
  await page.getByRole('button', { name: '导入参考图集', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入参考图集', exact: true });
  await dialog.getByLabel('本机仓库目录').fill(dir);
  await dialog.getByRole('button', { name: '检查与预览', exact: true }).click();
  await dialog.getByRole('button', { name: '确认导入', exact: true }).click();
  await polled;
  releaseRun();
  await dialog.getByRole('button', { name: '打开图集', exact: true }).waitFor();
  await dialog.getByRole('button', { name: /计划乙.*#102/ }).click();
  await dialog.getByText('来源版本：计划乙', { exact: true }).waitFor();
  releasePoll();
  await oldPollFinished;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await dialog.getByText('来源版本：计划乙', { exact: true }).count(), 1);
  assert.equal(await dialog.getByLabel('图集名称').inputValue(), '计划乙');
});
