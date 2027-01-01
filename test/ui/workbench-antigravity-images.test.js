import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer, chromium } from '../helpers/authenticatedServer.js';
import { installImageAcp } from '../helpers/antigravityImage.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';

const executablePath = resolveBrowserPath();
test('Gemini in the image picker connects on demand and carries the generated image into the next edit', { skip: !executablePath, timeout: 30000 }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-gemini-ui-'));
  let app, browser, loginRequests = 0;
  await installImageAcp(t, dataDir);
  t.after(async () => {
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir()));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  app = await createServer({ port: 0, dataDir, agentCodexWorkbenchEnabled: true });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(6000);
  await stubWorkbenchModels(page);
  await page.route('**/api/agent/engines/antigravity-acp/models', route => route.fulfill({
    status: 401, json: { error: '请连接账号', code: 'AUTH_REQUIRED' },
  }));
  await page.route('**/api/agent/engines/antigravity-acp/connect', route => {
    loginRequests++;
    return route.fulfill({ json: { models: [{ id: 'authorized', label: 'Authorized' }], defaultModel: 'authorized' } });
  });
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  const picker = page.getByRole('group', { name: '生图引擎' });
  await picker.getByRole('button', { name: 'Gemini', exact: true }).click();
  await page.getByText(/使用 Antigravity 账号额度/).waitFor();
  const prompt = page.getByLabel('任务内容');
  await prompt.fill('海上日出');
  const connect = page.getByRole('button', { name: '连接 Antigravity 账号' });
  await connect.waitFor();
  const send = page.getByRole('button', { name: '生成图片', exact: true });
  assert.equal(await send.isDisabled(), true);
  assert.equal(loginRequests, 0);
  await connect.click();
  await connect.waitFor({ state: 'hidden' });
  assert.equal(loginRequests, 1);
  assert.equal(await prompt.inputValue(), '海上日出');
  await send.click();
  const images = page.getByRole('button', { name: '查看生成图片', exact: true });
  await images.first().waitFor();
  await page.locator('.workbench-topbar-title').getByText('Gemini', { exact: true }).waitFor();
  await page.getByRole('button', { name: /^参考图 \d+ ×$/ }).waitFor();
  await prompt.fill('改成夕阳');
  await page.getByRole('button', { name: '修改图片', exact: true }).click();
  await images.nth(1).waitFor();
  assert.equal(loginRequests, 1);
});
