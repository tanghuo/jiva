import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { createServer, fetch } from '../helpers/authenticatedServer.js';

test('Grok image turns follow saved references across edits, retries and restart', { timeout: 30000 }, async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-grok-image-turns-'));
  const calls = [], images = [];
  const releaseFirst = Promise.withResolvers();
  let batchCalls = 0, holdRedraws = false;
  let app;
  t.after(async () => {
    releaseFirst.resolve();
    await app?.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const start = () => createServer({
    port: 0, dataDir, agentCodexWorkbenchEnabled: false, agentApplicationToolsEnabled: false,
    openWorkbenchEngine() { assert.fail('Image turns must dispatch directly to the image executor'); },
    workbenchImageExecutor: { async generate(input, { onDispatch, signal, workspace }) {
      calls.push(await Promise.all(input.referencePaths.map(file => readFile(file))));
      onDispatch({ sessionId: randomUUID() });
      if (input.prompt === '生成白猫' && holdRedraws && ++batchCalls !== 1) await delay(30000, null, { signal });
      if (input.prompt === '生成白猫' && holdRedraws) await releaseFirst.promise;
      if (input.prompt === '等待取消') await delay(30000, null, { signal });
      if (input.prompt === '已暂存的结果') {
        await writeFile(path.join(workspace, 'result.bin'), images[0]);
        throw new Error('模拟结果已暂存、轮次尚未完成');
      }
      const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: { r: calls.length, g: 128, b: 0 } } }).png().toBuffer();
      images.push(bytes);
      return { bytes };
    } },
  });
  app = await start();
  async function api(route, value) {
    const response = await fetch(new URL('/api/agent' + route, app.url), value === undefined ? {} :
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    assert.ok(response.ok, response.ok ? undefined : await response.text());
    return response.json();
  }
  const session = await api('/sessions/image', { engine: 'grok-build' });
  const route = '/sessions/' + session.id;
  async function waitFor(check) {
    for (let i = 0; i < 200; i++) {
      const detail = await api(route);
      if (check(detail)) return detail;
      await delay(25);
    }
    assert.fail('Image turn did not reach expected state');
  }
  async function complete(text, artifactIds) {
    const input = { text, artifactIds, requestKey: randomUUID() };
    const turn = await api(route + '/turns', input);
    const detail = await waitFor(d => d.turns.find(t => t.id === turn.id)?.state === 'completed');
    const artifact = detail.artifacts.find(a => a.turnId === turn.id);
    assert.deepEqual(detail.draft.attachments, [artifact.id]);
    assert.equal((await api(route + '/turns', input)).id, turn.id);
    assert.equal(detail.tasks.filter(t => t.turnId === turn.id).length, 1);
    return artifact;
  }
  const first = await complete('生成白猫');
  await complete('背景改为蓝色');
  await app.close();
  app = await start();
  await complete('加一条红围巾');
  await complete('从第一张开始改', [first.id]);
  await complete('重新画风景', []);
  assert.deepEqual(calls, [[], [images[0]], [images[1]], [images[0]], []]);
  const turn = await api(route + '/turns', { text: '等待取消', requestKey: randomUUID() });
  await waitFor(d => d.tasks.some(task => task.turnId === turn.id && task.state === 'running'));
  assert.equal((await api('/turns/' + turn.id + '/cancel', {})).state, 'unknown');
  assert.equal((await api(route)).tasks.find(task => task.turnId === turn.id).state, 'unknown');
  const interrupted = await api(route + '/turns', { text: '已暂存的结果', requestKey: randomUUID() });
  const unknown = await waitFor(d => d.turns.find(t => t.id === interrupted.id)?.state === 'unknown');
  const task = unknown.tasks.find(t => t.turnId === interrupted.id);
  const callCount = calls.length;
  await app.close();
  app = await start();
  await api('/tasks/' + task.id + '/reconcile?sessionId=' + session.id, { requestKey: randomUUID() });
  const recovered = await api(route);
  const retrieved = recovered.artifacts.find(a => a.turnId === interrupted.id);
  assert.equal(recovered.turns.at(-1).state, 'completed');
  assert.deepEqual(recovered.draft.attachments, [retrieved.id]);
  assert.equal(calls.length, callCount);
  holdRedraws = true;
  const { turns } = await api(route + '/image-redraws', { sourceTurnId: first.turnId, count: 4, requestKey: randomUUID() });
  const batchTasks = detail => detail.tasks.filter(task => turns.some(turn => task.turnId === turn.id));
  await waitFor(detail => batchTasks(detail).filter(task => task.state === 'running').length === 2);
  assert.equal(batchCalls, 2);
  releaseFirst.resolve();
  const partial = await waitFor(detail => batchTasks(detail).some(task => task.state === 'succeeded') && batchTasks(detail).filter(task => task.state === 'running').length === 2);
  assert.equal(partial.session.state, 'running');
  const finishedId = batchTasks(partial).find(task => task.state === 'succeeded').turnId;
  const stopped = await api('/turns/' + finishedId + '/cancel', {});
  assert.equal(stopped.state, 'completed');
  const final = await api(route);
  assert.equal(final.session.state, 'needs_attention');
  assert.deepEqual(batchTasks(final).map(task => task.state).sort(), ['cancelled', 'succeeded', 'unknown', 'unknown']);
  assert.ok(final.artifacts.some(artifact => artifact.turnId === stopped.id));
  assert.equal(batchCalls, 3);
});
