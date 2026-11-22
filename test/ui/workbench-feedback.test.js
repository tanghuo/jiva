import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { createServer, chromium, fetch } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';

const executablePath = resolveBrowserPath();

test('Grok image composer edits the visible reference, replaces it with history, and can clear it', { timeout: 35000, skip: !executablePath }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-grok-composer-'));
  const references = [], images = [], prompts = [];
  let browser, app;
  t.after(async () => {
    await browser?.close(); await app?.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  app = await createServer({ port: 0, dataDir, workbenchImageExecutor: { async generate(input, { onDispatch, onProgress }) {
    prompts.push(input.prompt);
    references.push(await Promise.all(input.referencePaths.map(file => readFile(file))));
    onDispatch({ sessionId: randomUUID() });
    if (input.prompt === '审核失败测试') {
      onProgress({ type: 'progress', message: 'Grok 正在编辑图片' });
      throw Object.assign(new Error('Grok 内容审核未通过，本轮未返回图片。'), { code: 'GROK_CONTENT_MODERATED', unknown: false });
    }
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: references.length, g: 0, b: 0 } } }).png().toBuffer();
    images.push(bytes);
    return { bytes };
  } } });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  const engines = page.getByRole('group', { name: '生图引擎' });
  assert.equal(await engines.getByRole('button', { name: 'Codex ImageGen' }).getAttribute('aria-pressed'), 'true');
  await engines.getByRole('button', { name: '直连生图' }).click();
  await page.getByText(/直接使用 Codex 的 ChatGPT 登录和额度/).waitFor();
  await page.getByRole('button', { name: '生成图片', exact: true }).waitFor();
  await engines.getByRole('button', { name: 'Codex ImageGen' }).click();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const controls = await Promise.all([page.getByRole('button', { name: '添加参考图', exact: true }), engines, page.getByRole('button', { name: '发送', exact: true })].map(control => control.boundingBox()));
    const centers = controls.map(box => box.y + box.height / 2);
    assert.ok(Math.max(...centers) - Math.min(...centers) < 2, `Image toolbar at ${width}px: ${JSON.stringify(controls)}`);
  }
  await engines.getByRole('button', { name: 'Grok Build' }).click();
  assert.equal(await engines.getByRole('button', { name: 'Grok Build' }).getAttribute('aria-pressed'), 'true');
  async function send(text, button, index) {
    await page.getByLabel('任务内容').fill(text);
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.getByRole('button', { name: '查看生成图片', exact: true }).nth(index).waitFor();
    await page.getByRole('button', { name: '修改图片', exact: true }).waitFor();
  }
  await send('画一棵树', '生成图片', 0);
  await send('加上积雪', '修改图片', 1);
  await page.reload();
  await send('改为黄昏', '修改图片', 2);
  await page.getByRole('button', { name: '改这张图' }).first().click();
  await send('从第一张加星星', '修改图片', 3);
  await page.locator('.workbench-composer').getByTitle('移除参考图').click();
  await send('画一条河', '生成图片', 4);
  assert.deepEqual(references, [[], [images[0]], [images[1]], [images[0]], []]);
  const turns = page.locator('.workbench-turn');
  const composer = page.locator('.workbench-composer');
  const text = page.getByLabel('任务内容');
  const anotherReference = await sharp({ create: { width: 12, height: 8, channels: 3, background: 'green' } }).png().toBuffer();
  await page.getByLabel('选择附件文件').setInputFiles({ name: 'color.png', mimeType: 'image/png', buffer: anotherReference });
  await send('保留第一张的构图，用第二张的颜色', '修改图片', 5);
  const source = turns.nth(5);
  const originalRefs = [images[4], anotherReference];
  assert.deepEqual(references[5], originalRefs);
  await text.fill('写到一半的提示词');
  await turns.first().getByRole('button', { name: '再抽一张', exact: true }).click();
  await turns.nth(6).getByRole('button', { name: '改这张图' }).waitFor();
  assert.equal(prompts[6], '画一棵树');
  assert.deepEqual(references[6], []);
  assert.equal(await text.inputValue(), '写到一半的提示词');
  await page.reload();
  await source.getByRole('button', { name: '再抽一张', exact: true }).click();
  await turns.nth(7).getByRole('button', { name: '改这张图' }).waitFor();
  assert.equal(prompts[7], prompts[5]);
  assert.deepEqual(references[7], originalRefs);
  const chips = composer.getByTitle('移除参考图');
  await source.getByRole('button', { name: '改一下再抽' }).click();
  assert.equal(await text.inputValue(), prompts[5]);
  assert.equal(await text.evaluate(el => el === document.activeElement), true);
  assert.equal(await chips.count(), 2);
  assert.equal(prompts.length, 8);
  await chips.first().click();
  await send('只保留配色参考', '修改图片', 8);
  assert.deepEqual(references[8], [anotherReference]);
  assert.deepEqual(references[5], originalRefs);
  await page.getByLabel('任务内容').fill('审核失败测试');
  await page.getByRole('button', { name: '修改图片', exact: true }).click();
  const rejected = page.locator('.workbench-turn').last();
  await rejected.getByRole('alert').filter({ hasText: 'Grok 内容审核未通过，本轮未返回图片。' }).waitFor();
  assert.equal(await rejected.locator('.workbench-turn-state').getAttribute('data-state'), 'failed');
  assert.doesNotMatch(await rejected.innerText(), /正在编辑|核查并取回|结果待核查/);
});

test('image workbench saves a conversation on first send and shows live progress', { timeout: 20000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wiki-workbench-image-progress-'));
  const [connect, accept, generate, save, finish] = Array.from({ length: 5 }, () => Promise.withResolvers());
  let app, browser;
  t.after(async () => {
    for (const step of [connect, accept, generate, save, finish]) step.resolve();
    await browser?.close(); await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('wiki-workbench-image-progress-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#369' } }).png().toBuffer();
  app = await createServer({ port: 0, dataDir: root, async openWorkbenchEngine(_settings, callbacks) {
    assert.equal(callbacks.imageConversation, true);
    await connect.promise;
    return { sessionId: 'image-progress', version: 'test', capabilities: {}, cancel() {}, async close() {}, async prompt(_text, delivery, images) {
      assert.equal(images.length, 1);
      delivery('attempted');
      await accept.promise;
      await callbacks.onEvent('engine.turn_started', {});
      await generate.promise;
      const tool = { id: 'image-tool', kind: 'imageGeneration', title: 'Codex ImageGen' };
      await callbacks.onEvent('tool.updated', { ...tool, status: 'running' });
      await save.promise;
      await callbacks.onEvent('tool.updated', { ...tool, status: 'running', imageStage: 'saving' });
      await finish.promise;
      await callbacks.onEvent('image.generated', { itemId: tool.id, bytes });
      await callbacks.onEvent('tool.updated', { ...tool, status: 'completed' });
      return { stopReason: 'end_turn' };
    } };
  } });
  const api = (route, options) => fetch(new URL('/api/agent' + route, app.url), options).then(response => response.json());
  const legacy = await api('/sessions/image', { method: 'POST' });
  assert.equal((await api(`/sessions/${legacy.id}`)).session.id, legacy.id);
  assert.deepEqual((await api('/sessions')).sessions, []);
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6000);
  let creationRequests = 0;
  page.on('request', req => { if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/agent/sessions/image') creationRequests++; });
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '切换会话列表', exact: true }).click();
  await page.getByRole('button', { name: '新建生图对话', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isDisabled(), true);
  await page.getByLabel('任务内容').fill('画一张蓝色圆形');
  await page.getByLabel('选择附件文件').setInputFiles({ name: 'shape.png', mimeType: 'image/png', buffer: bytes });
  await page.getByRole('button', { name: '移除参考图', exact: true }).waitFor();
  const thumbnail = page.getByRole('button', { name: '移除参考图', exact: true }).locator('img');
  await thumbnail.evaluate(image => image.decode());
  await page.evaluate(() => { location.hash = '#wiki'; });
  await page.getByRole('main', { name: 'Agent 工作台' }).waitFor({ state: 'hidden' });
  await page.evaluate(() => { location.hash = '#workbench'; });
  await page.getByRole('button', { name: '切换会话列表', exact: true }).click();
  await page.getByRole('button', { name: '新建生图对话', exact: true }).click();
  await thumbnail.evaluate(image => image.decode());
  assert.equal(creationRequests, 0);
  assert.deepEqual((await api('/sessions')).sessions, []);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const progress = page.locator('.workbench-image-progress');
  const status = page.locator('.workbench-turn-state');
  for (const [label, next] of [
    ['正在连接 Codex', connect], ['正在等待 Codex 接收请求', accept], ['Codex 正在处理请求', generate],
    ['ImageGen 正在生成图片', save], ['正在保存图片', finish],
  ]) {
    await status.getByText(label, { exact: true }).waitFor();
    assert.equal(await progress.isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    next.resolve();
  }
  await page.getByRole('button', { name: '查看生成图片', exact: true }).waitFor();
  await progress.waitFor({ state: 'detached' });
  assert.equal(creationRequests, 1);
  assert.deepEqual((await api('/sessions')).sessions.map(session => session.data.title), ['画一张蓝色圆形']);
  const turn = page.locator('.workbench-turn').first();
  const saved = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/draft') && res.ok());
  await turn.getByRole('button', { name: '改一下再抽' }).click();
  await saved;
  await page.reload();
  await page.getByText('本次再抽只使用输入框里的提示词和参考图。').waitFor();
  assert.equal(await page.getByLabel('任务内容').inputValue(), '画一张蓝色圆形');
  assert.equal(await page.locator('.workbench-composer').getByTitle('移除参考图').count(), 1);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.locator('.workbench-turn').nth(1).getByRole('button', { name: '改这张图' }).waitFor();
  const detail = await api(`/sessions/${(await api('/sessions')).sessions[0].id}`);
  assert.equal(detail.turns[1].input.freshImageContext, true);
  assert.equal(detail.draft.freshImageContext, false);
});

test('workbench keeps recent feedback visible between tool calls and collapses finished history', { timeout: 30000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wiki-workbench-feedback-'));
  const toolDone = Promise.withResolvers(), finish = Promise.withResolvers();
  let app, browser;
  t.after(async () => {
    toolDone.resolve(); finish.resolve(); await browser?.close(); await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('wiki-workbench-feedback-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  app = await createServer({ port: 0, dataDir: root, agentWorkbenchEnabled: true, async openWorkbenchEngine(_settings, callbacks) {
    return { sessionId: 'feedback', version: 'test', capabilities: {}, cancel() {}, async close() {}, async prompt(_text, delivery) {
      delivery('attempted');
      await callbacks.onEvent('message.delta', { text: '我先检查模型选择的保存方式，再调整首次进入时的默认值。' });
      for (const [i, title] of ['读取项目说明', '读取本地偏好'].entries()) {
        await callbacks.onEvent('tool.updated', { id: `read-${i}`, title, status: 'completed' });
      }
      await callbacks.onEvent('tool.updated', { id: 'search', title: 'Search tools: "approval permission_mode remember"', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'Found configuration tools' } }] });
      await callbacks.onEvent('tool.updated', { id: 'cmd', kind: 'commandExecution', title: 'Execute `rg -n -i "手动审批|自动审批|permission_mode|approvalMode" --glob "!node_modules/**" --glob "!dist/**" . | Select-Object -First 80`', status: 'running' });
      await callbacks.onEvent('command.completed', { toolCallId: 'cmd', commandId: randomUUID(), output: 'rg : 无法将 rg 识别为 cmdlet、函数、脚本文件或可运行程序的名称。', exitCode: 1 });
      await callbacks.onEvent('tool.updated', { id: 'cmd', status: 'completed' });
      await callbacks.onEvent('tool.updated', { id: 'edit', title: '更新模型选择逻辑', status: 'running' });
      await toolDone.promise;
      await callbacks.onEvent('tool.updated', { id: 'edit', status: 'completed' });
      await finish.promise;
      await callbacks.onEvent('message.delta', { text: '已完成，首次进入会沿用上一次选择的模型。' });
      return { stopReason: 'end_turn' };
    } };
  } });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(8000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByLabel('任务内容').fill('第一次进来的默认模型，改成之前选择的最后一次啊');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const status = page.locator('.workbench-turn-state');
  await page.locator('.workbench-activity-spinner').waitFor();
  await page.getByText('有操作失败，Agent 正在继续处理', { exact: true }).waitFor();
  assert.match(await page.locator('.workbench-execution-warning').innerText(), /无法将 rg/);
  assert.match(await status.innerText(), /更新模型选择逻辑.*已用时/s);
  assert.equal(await page.locator('.workbench-activity-line').count(), 3);
  const failed = page.locator('.workbench-operation-title').filter({ hasText: '运行命令 · rg -n' });
  assert.match(await failed.innerText(), /手动审批.*自动审批/);
  assert.equal(await page.locator('.workbench-operation[data-latest]').count(), 1);
  assert.match(await page.locator('.workbench-operation[data-latest]').innerText(), /更新模型选择逻辑.*最新/s);
  assert.equal(await page.getByText('工具详情', { exact: true }).count(), 0);
  assert.equal(await page.locator('.workbench-operation-state').filter({ hasText: '完成' }).count(), 0);
  assert.equal(await page.locator('.workbench-operation-detail').count(), 0);
  await failed.click();
  const failedOperation = page.locator('.workbench-operation[data-status="failed"]');
  await failedOperation.locator('.workbench-command-output').waitFor();
  assert.match(await failedOperation.innerText(), /失败[\s\S]*Execute[\s\S]*退出码 1[\s\S]*无法将 rg/);
  assert.equal(await failedOperation.locator('details').count(), 0);
  assert.equal(await failedOperation.getByRole('button', { name: '读取完整输出' }).count(), 0);
  assert.equal(await page.locator('.workbench-execution').getAttribute('open'), '');
  await mkdir('.local/workbench-ui', { recursive: true });
  await page.screenshot({ path: '.local/workbench-ui/compact-feedback-expanded.png' });
  await failed.click();
  await failedOperation.locator('.workbench-operation-detail').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '查看全部 5 项操作' }).click();
  assert.equal(await page.locator('.workbench-activity-line').count(), 5);
  await page.getByRole('button', { name: '只看最近操作' }).click();
  await mkdir('.local/workbench-ui', { recursive: true });
  await page.screenshot({ path: '.local/workbench-ui/compact-feedback-desktop.png' });
  toolDone.resolve();
  await page.getByText('正在继续处理', { exact: true }).waitFor();
  assert.equal(await page.locator('.workbench-last-operation').count(), 0);
  assert.match(await page.locator('.workbench-elapsed').innerText(), /^本轮已用时 /);
  assert.equal(await page.locator('.workbench-execution').getAttribute('open'), '');
  assert.equal(await page.locator('.workbench-activity-line').count(), 3);
  assert.equal(await page.locator('.workbench-activity-spinner').count(), 0);
  const elapsed = await page.locator('.workbench-elapsed').innerText();
  await page.waitForFunction(previous => document.querySelector('.workbench-elapsed').textContent !== previous, elapsed);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: '.local/workbench-ui/compact-feedback-mobile.png' });
  finish.resolve();
  await page.getByRole('button', { name: '发送', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.workbench-execution')?.open === false);
  assert.match(await page.locator('.workbench-process-toggle').innerText(), /过程含 1 项失败/);
  await page.locator('.workbench-process-toggle').click();
  await page.locator('.workbench-execution > summary').click();
  assert.equal(await page.locator('.workbench-activity-line').count(), 5);
});
