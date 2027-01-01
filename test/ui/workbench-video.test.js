import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer, chromium, fetch } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { defaultOrganizationConfig } from '../../src/shared/domain/organization.js';

test('image result generates a configurable Grok video, plays it, and recovers an interrupted delivery', { timeout: 40000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-workbench-video-'));
  const previousHome = process.env.GROK_HOME;
  let app, browser;
  t.after(async () => {
    await browser?.close(); await app?.close();
    if (previousHome === undefined) delete process.env.GROK_HOME; else process.env.GROK_HOME = previousHome;
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  process.env.GROK_HOME = root;
  const config = defaultOrganizationConfig(), executable = path.join(root, 'fixture.mjs');
  config.imageGeneration.grokBuild.executable = executable;
  const sample = new URL('../fixtures/sample.mp4', import.meta.url);
  await copyFile(new URL('../fixtures/grok-build.txt', import.meta.url), executable);
  await copyFile(sample, path.join(root, 'sample.mp4'));
  await writeFile(path.join(root, 'organization.json'), JSON.stringify(config));
  const start = () => createServer({ port: 0, dataDir: root, agentApplicationToolsEnabled: false });
  app = await start();
  function api(route, value) {
    return fetch(new URL('/api/agent' + route, app.url), value === undefined ? {} :
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  }
  async function json(route, value) {
    const response = await api(route, value);
    assert.ok(response.ok, response.ok ? undefined : await response.text());
    return response.json();
  }
  const session = await json('/sessions/image', { engine: 'grok-build' }), sessionRoute = '/sessions/' + session.id;
  async function until(select) {
    for (let tries = 0; tries < 200; tries++) {
      const result = select(await json(sessionRoute));
      if (result) return result;
      await delay(35);
    }
    assert.fail('Expected session state was not reached');
  }
  await json(sessionRoute + '/turns', { text: '一棵树', requestKey: randomUUID() });
  const source = await until(detail => detail.artifacts.find(a => a.type === 'image'));
  const route = `/artifacts/${source.id}/video?sessionId=${session.id}`;
  const input = { duration: 10, resolution: '720p', prompt: '慢慢拉远', operationId: randomUUID() };
  assert.equal((await api(route, { ...input, duration: 5 })).status, 400);
  assert.equal((await api(route, { ...input, resolution: '1080p' })).status, 400);
  const other = await json('/sessions/image', { engine: 'grok-build' });
  assert.equal((await api(`/artifacts/${source.id}/video?sessionId=${other.id}`, input)).status, 404);

  let posted = input;
  const executablePath = resolveBrowserPath();
  await t.test('dialog submits the selected duration, resolution and motion', { skip: !executablePath }, async () => {
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    await stubWorkbenchModels(page);
    await page.goto(app.url + '#workbench?session=' + session.id);
    await page.getByRole('button', { name: '生成视频', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '生成视频' });
    assert.equal(await dialog.getByLabel(/动作提示词/).inputValue(), '');
    assert.equal(await dialog.getByLabel('时长').inputValue(), '6');
    assert.equal(await dialog.getByLabel('分辨率').inputValue(), '480p');
    await dialog.getByLabel('时长').selectOption('10');
    await dialog.getByLabel('分辨率').selectOption('720p');
    await dialog.getByLabel(/动作提示词/).fill(input.prompt);
    const submission = page.waitForRequest(request => request.url().includes('/artifacts/' + source.id + '/video?'));
    await dialog.getByRole('button', { name: '开始生成' }).click();
    posted = (await submission).postDataJSON();
    assert.deepEqual({ ...posted, operationId: input.operationId }, input);
    const video = page.getByLabel('生成视频预览');
    await video.waitFor();
    await video.evaluate(async node => { node.muted = true; await node.play(); });
    assert.ok(await video.evaluate(node => node.videoWidth > 0 && node.duration > 0));
    await browser.close(); browser = null;
  });
  const [first, repeated] = await Promise.all([json(route, posted), json(route, posted)]);
  assert.equal(first.taskId, repeated.taskId);
  assert.equal((await api(route, { ...posted, resolution: '480p' })).status, 409);
  const video = await until(detail => detail.artifacts.find(a => a.type === 'video'));
  assert.deepEqual([video.metadata.sourceArtifactId, video.metadata.duration, video.metadata.resolution], [source.id, 10, '720p']);
  const observed = JSON.parse(await readFile(path.join(root, 'observed.json'), 'utf8'));
  const args = JSON.parse(observed.request.slice(observed.request.indexOf('\n') + 1));
  assert.equal(observed.args[observed.args.indexOf('--tools') + 1], 'image_to_video');
  assert.deepEqual([args.duration, args.resolution_name, args.prompt], [10, '720p', input.prompt]);
  assert.ok(path.isAbsolute(args.image));
  const detail = await json(sessionRoute);
  assert.deepEqual(detail.draft.attachments, [source.id]);
  assert.equal(detail.tasks.filter(task => task.kind === 'video.generate').length, 1);
  const content = '/artifacts/' + video.id + '/content?sessionId=';
  assert.equal((await api(content + other.id)).status, 404);
  const range = await fetch(new URL('/api/agent' + content + session.id, app.url), { headers: { range: 'bytes=4-11' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), (await readFile(sample)).subarray(4, 12));
  assert.ok((await json('/artifacts/' + video.id + '/wiki?sessionId=' + session.id, {})).elementId);

  const interrupted = await json(route, { duration: 6, resolution: '480p', prompt: 'interrupt-after-output', operationId: randomUUID() });
  await until(d => d.tasks.find(task => task.id === interrupted.taskId && task.state === 'unknown'));
  const log = await readFile(path.join(root, 'observed.json'), 'utf8');
  await app.close(); app = await start();
  const recovered = await json('/tasks/' + interrupted.taskId + '/reconcile?sessionId=' + session.id, { requestKey: randomUUID() });
  assert.equal(recovered.state, 'succeeded');
  assert.equal((await json(sessionRoute)).artifacts.filter(a => a.type === 'video').length, 2);
  assert.equal(await readFile(path.join(root, 'observed.json'), 'utf8'), log);

  await t.test('editing a saved video uses that version, while its first frame recalls the latest submission', { skip: !executablePath }, async () => {
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    await stubWorkbenchModels(page);
    const submissions = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().includes('/video?')) submissions.push(request);
    });
    await page.goto(app.url + '#workbench?session=' + session.id);
    const original = page.locator('figure').filter({ has: page.getByText(input.prompt, { exact: true }) });
    const edit = original.getByRole('button', { name: '修改提示词' });
    const fromImage = page.getByRole('button', { name: '生成视频', exact: true });
    const dialog = page.getByRole('dialog', { name: '生成视频' });
    const motion = dialog.getByLabel(/动作提示词/);
    async function checkOptions(prompt, duration, resolution, imageId = source.id) {
      assert.equal(await motion.inputValue(), prompt);
      assert.equal(await dialog.getByLabel('时长').inputValue(), String(duration));
      assert.equal(await dialog.getByLabel('分辨率').inputValue(), resolution);
      const frame = await dialog.getByAltText('视频首帧').getAttribute('src');
      assert.equal(frame, `/api/agent/artifacts/${imageId}/content?sessionId=${session.id}`);
    }
    await fromImage.click();
    await checkOptions('interrupt-after-output', 6, '480p');
    await motion.fill('取消这次修改');
    await dialog.getByRole('button', { name: '取消' }).click();
    await edit.click();
    await checkOptions(input.prompt, 10, '720p');
    assert.equal(submissions.length, 0);
    const addition = '，树叶随风摆动。远处有缓缓飘过的白云，镜头向右平移，最后停在树梢的一片新叶上。';
    await page.keyboard.insertText(addition);
    const revised = input.prompt + addition;
    assert.equal(await motion.inputValue(), revised);
    await dialog.getByRole('button', { name: '开始生成' }).click();
    await page.locator('figcaption').getByText(revised, { exact: true }).waitFor();
    assert.equal(submissions.length, 1);
    assert.equal(new URL(submissions[0].url()).pathname, `/api/agent/artifacts/${source.id}/video`);
    const next = submissions[0].postDataJSON();
    assert.notEqual(next.operationId, posted.operationId);
    assert.deepEqual({ ...next, operationId: input.operationId }, { ...input, prompt: revised });
    await page.reload();
    await page.setViewportSize({ width: 390, height: 844 });
    await fromImage.click();
    await checkOptions(revised, 10, '720p');
    await page.keyboard.press('Escape');
    await edit.click();
    await checkOptions(input.prompt, 10, '720p');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByLabel('生成视频预览').count(), 3);
    const caption = page.locator('figcaption').filter({ hasText: revised });
    assert.ok(await caption.evaluate(node => node.scrollWidth <= node.clientWidth));

    await json(sessionRoute + '/turns', { text: '一朵花', requestKey: randomUUID() });
    const flower = await until(d => d.artifacts.find(a => a.type === 'image' && a.id !== source.id));
    await page.locator(`[data-turn-id="${flower.turnId}"]`).getByRole('button', { name: '生成视频', exact: true }).click();
    await checkOptions('', 6, '480p', flower.id);
    await page.keyboard.press('Escape');
    assert.equal(submissions.length, 1);
  });
});
