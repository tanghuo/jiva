import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createServer, chromium, fetch } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { defaultOrganizationConfig } from '../../src/shared/domain/organization.js';

const executablePath = resolveBrowserPath();

test('a direct image opens a separate Grok draft and sends the selected original only on submit', { timeout: 35000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-image-handoff-'));
  let app, browser;
  t.after(async () => {
    await browser?.close(); await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const config = defaultOrganizationConfig();
  config.executor.codexCli.codexHome = root;
  await writeFile(path.join(root, 'organization.json'), JSON.stringify(config));
  const token = 'test.' + Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url') + '.signature';
  await writeFile(path.join(root, 'auth.json'), JSON.stringify({ tokens: { account_id: 'test-account', access_token: token } }));
  const original = await sharp({ create: { width: 240, height: 160, channels: 3, background: 'blue' } }).png().toBuffer();
  const reference = await sharp({ create: { width: 160, height: 240, channels: 3, background: 'green' } }).png().toBuffer();
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://chatgpt.com/backend-api/codex/responses');
    const event = { type: 'response.output_item.done', item: { type: 'image_generation_call', result: original.toString('base64') } };
    return new Response('data: ' + JSON.stringify(event) + '\n\n');
  });
  const grokInputs = [];
  app = await createServer({ port: 0, dataDir: root, workbenchImageExecutor: { async generate(input, { onDispatch }) {
    onDispatch({ sessionId: 'test-grok' });
    grokInputs.push({ prompt: input.prompt, images: await Promise.all(input.referencePaths.map(file => readFile(file))) });
    return { bytes: original };
  } } });
  const api = route => fetch(new URL('/api/agent' + route, app.url)).then(res => res.json());
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(6000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  await page.getByRole('button', { name: '直连生图' }).click();
  await page.getByLabel('选择附件文件').setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: reference });
  const prompt = page.getByLabel('任务内容');
  await prompt.fill('画一棵树');
  await page.getByRole('button', { name: '修改图片', exact: true }).click();
  const result = page.getByRole('button', { name: '查看生成图片' });
  await result.waitFor();
  const source = (await api('/sessions')).sessions[0];
  assert.equal(source.engine, 'codex-direct');
  await prompt.fill('直连会话里的草稿');
  const menu = page.getByRole('menu', { name: '会话图片菜单' });
  for (const thumbnail of [page.getByRole('button', { name: '查看参考图' }), result]) {
    await thumbnail.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '复制图片' }).waitFor();
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  }
  await result.click();
  const preview = page.getByRole('dialog', { name: '生成图片' });
  await preview.getByAltText('生成图片原图').click({ button: 'right' });
  await preview.getByRole('menuitem', { name: '用此图生图…' }).click();
  const engines = page.getByRole('group', { name: '生图引擎' });
  await engines.waitFor();
  assert.equal(await engines.getByRole('button', { name: 'Grok Build' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await prompt.inputValue(), '');
  await page.getByRole('button', { name: '移除参考图' }).locator('img').evaluate(image => image.decode());
  assert.equal((await api('/sessions')).sessions.length, 1);
  assert.deepEqual(grokInputs, []);
  await prompt.fill('改成水彩');
  await page.getByRole('button', { name: '修改图片', exact: true }).click();
  await result.waitFor();
  assert.deepEqual(grokInputs, [{ prompt: '改成水彩', images: [original] }]);
  const destination = (await api('/sessions')).sessions.find(session => session.id !== source.id);
  assert.equal(destination.engine, 'grok-build');
  const before = await api(`/sessions/${source.id}`), after = await api(`/sessions/${destination.id}`);
  assert.equal(before.draft.text, '直连会话里的草稿');
  assert.equal(before.turns.length, 1);
  assert.equal(after.turns.length, 1);
  assert.notDeepEqual(after.turns[0].input.artifactIds, before.draft.attachments);
});
