import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createServer, chromium, fetch } from '../helpers/authenticatedServer.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';

const executablePath = resolveBrowserPath();
test('a background image result survives reopening, links to its turn and clears across views', { skip: !executablePath, timeout: 35000 }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-session-notifications-'));
  let app, browser;
  t.after(async () => {
    await browser?.close(); await app?.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#369' } }).png().toBuffer();
  app = await createServer({ port: 0, dataDir, workbenchImageExecutor: { async generate(_input, { onDispatch }) {
    onDispatch({ sessionId: 'fixture' }); return { bytes };
  } } });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(6000);
  await stubWorkbenchModels(page);
  await page.addInitScript(() => {
    window.desktopNotices = [];
    window.wikiDesktop = { notify: data => window.desktopNotices.push(data) };
  });
  await page.goto(app.url + '#wiki');
  const other = await browser.newPage({ viewport: { width: 390, height: 844 } });
  other.setDefaultTimeout(6000);
  await stubWorkbenchModels(other);
  await other.goto(app.url + '#workbench');
  await other.getByLabel('任务内容').waitFor();
  await page.bringToFront();
  const post = async (route, value) => {
    const response = await fetch(new URL('/api/agent' + route, app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    assert.ok(response.ok, response.ok ? undefined : await response.text());
    return response.json();
  };
  const session = await post('/sessions/image', { engine: 'grok-build' });
  const turn = await post(`/sessions/${session.id}/turns`, { text: '蓝色圆形', requestKey: 'background-image' });
  const badge = page.getByRole('button', { name: '通知，1 个未读会话' });
  await badge.waitFor();
  await other.getByRole('button', { name: '切换会话列表' }).click();
  await other.locator('.workbench-recent').getByLabel('未读结果').waitFor();
  await page.bringToFront();
  assert.equal(await page.evaluate(() => window.desktopNotices.length), 1);
  await page.getByRole('button', { name: '查看结果' }).waitFor();
  await page.reload();
  await badge.waitFor();
  assert.equal(await page.evaluate(() => window.desktopNotices.length), 0);
  await page.getByRole('link', { name: 'Agent 工作台' }).click();
  await page.locator('.workbench-recent').getByLabel('未读结果').waitFor();
  await badge.click();
  const dialog = page.getByRole('dialog', { name: '通知' });
  await dialog.getByRole('button', { name: '蓝色圆形 生图完成' }).click();
  await page.locator(`[data-turn-id="${turn.id}"]`).getByRole('button', { name: '查看生成图片' }).waitFor();
  await page.getByRole('button', { name: '通知', exact: true }).waitFor();
  await page.locator('.workbench-recent').getByLabel('未读结果').waitFor({ state: 'detached' });
  await page.reload();
  await page.getByRole('button', { name: '通知', exact: true }).click();
  await page.getByText('没有未读通知', { exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭通知' }).click();

  await other.goto(app.url + '#wiki');
  // Headless Chromium can report every page focused. Model a background window
  // containing the selected session, then restore focus without navigating.
  await page.evaluate(() => Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false }));
  const next = await post(`/sessions/${session.id}/turns`, { text: '再画一张', requestKey: 'next-image' });
  await page.locator(`[data-turn-id="${next.id}"]`).getByRole('button', { name: '查看生成图片' }).waitFor();
  await badge.waitFor();
  await other.getByRole('button', { name: '通知，1 个未读会话' }).click();
  await other.getByRole('dialog', { name: '通知' }).getByRole('button', { name: '蓝色圆形 生图完成' }).waitFor();
  await page.bringToFront();
  await page.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); });
  await page.getByRole('button', { name: '通知', exact: true }).waitFor();
  await other.getByText('没有未读通知', { exact: true }).waitFor();
});
