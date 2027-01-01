import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { createServer, fetch } from '../helpers/authenticatedServer.js';
import { installImageAcp } from '../helpers/antigravityImage.js';

async function setup(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-gemini-'));
  const bytes = await installImageAcp(t, dataDir);
  const app = await createServer({ port: 0, dataDir, agentCodexWorkbenchEnabled: false, agentApplicationToolsEnabled: false,
    openWorkbenchEngine() { assert.fail('Unexpected chat'); }, workbenchImageExecutor: { generate() { assert.fail('Unexpected Grok'); } } });
  t.after(async () => {
    await app.close();
    assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir()));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const url = route => new URL('/api/agent' + route, app.url);
  async function api(route, body, status) {
    const res = await fetch(url(route), body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const value = await res.json();
    assert.ok(status ? res.status === status : res.ok, JSON.stringify(value));
    return value;
  }
  const engine = 'antigravity-image';
  assert.ok((await api('/status')).imageEngines.some(item => item.id === engine && item.label === 'Gemini'));
  const session = await api('/sessions/image', { engine });
  const route = '/sessions/' + session.id;
  async function waitForState(state, count = 1) {
    let detail;
    for (let i = 0; i < 250; i++) {
      detail = await api(route);
      if (detail.turns.slice(-count).every(turn => turn.state === state)
          && (state !== 'running' || detail.tasks[0].data.progress === 'Gemini 正在生成图片')) return detail;
      await delay(20);
    }
    assert.fail(JSON.stringify(detail.turns.at(-1)));
  }
  async function submit(text, state = 'completed', artifactIds) {
    const input = { text, requestKey: randomUUID(), artifactIds };
    const turn = await api(route + '/turns', input);
    assert.equal((await api(route + '/turns', input)).id, turn.id);
    return waitForState(state);
  }
  const inputFor = async task => JSON.parse(await readFile(path.join(dataDir, 'agent-task-workspaces', String(task.attemptId), 'input.json'), 'utf8'));
  return { api, url, session, route, submit, inputFor, waitForState, bytes };
}

test('Gemini image conversations use one scoped ACP permission, ordered references, isolated redraws and the results gallery', async t => {
  const { api, url, session, route, submit, inputFor, waitForState, bytes } = await setup(t);
  const first = await submit('画一艘帆船');
  const original = first.artifacts[0].id;
  assert.deepEqual(first.draft.attachments, [original]);
  assert.deepEqual(first.tasks[0].executor.settings, {});
  assert.deepEqual(await inputFor(first.tasks[0]), { imageRequest: '画一艘帆船', images: [] });
  const receipt = await api('/artifacts/' + original + '/wiki?sessionId=' + session.id, {});
  const element = await (await fetch(new URL('/api/elements/' + receipt.elementId, url(route)))).json();
  assert.equal(element.image.mimeType, 'image/jpeg');
  assert.match(element.image.originalName, /\.jpeg$/);
  const second = await submit('帆改为蓝色');
  assert.deepEqual((await inputFor(second.tasks[0])).images, [bytes.toString('base64')]);
  const extra = await sharp(bytes).resize(6).png().toBuffer();
  const res = await fetch(url(route + '/attachments'), { method: 'POST', headers: { 'content-type': 'image/png', 'x-attachment-name': 'small.png' }, body: extra });
  const ref = (await res.json()).id;
  const third = await submit('合成', 'completed', [ref, original]);
  const expected = { imageRequest: '合成', images: [extra.toString('base64'), bytes.toString('base64')] };
  assert.deepEqual(await inputFor(third.tasks[0]), expected);
  await api(route + '/turns', { text: '过多', requestKey: randomUUID(), artifactIds: Array(6).fill(original) }, 400);
  const redraw = { sourceTurnId: third.turns.at(-1).id, count: 2, requestKey: randomUUID() };
  const batch = await api(route + '/image-redraws', redraw);
  const detail = await waitForState('completed', 2);
  assert.equal(batch.turns.length, 2);
  for (const task of detail.tasks.slice(0, 2)) assert.deepEqual(await inputFor(task), expected);
  const gallery = await api('/image-results');
  assert.equal(gallery.results.length, 5);
  assert.ok(gallery.results.every(item => item.sessionId === session.id && item.engine === session.engine));
});

test('Gemini rejects unrelated tools, ignores external paths, preserves completed images and never reissues an interrupted request', async t => {
  const { submit, api, session, waitForState } = await setup(t);
  assert.match((await submit('deny', 'failed')).turns.at(-1).data.error, /已拒绝执行/);
  assert.match((await submit('failed', 'failed')).turns.at(-1).data.error, /工具执行失败/);
  const interrupted = await submit('interrupted', 'unknown');
  assert.equal(interrupted.artifacts.length, 0);
  assert.doesNotMatch(JSON.stringify(interrupted), /private-provider-message/);
  const error = await api('/tasks/' + interrupted.tasks[0].id + '/reconcile?sessionId=' + session.id, { requestKey: randomUUID() }, 409);
  assert.match(JSON.stringify(error), /本机没有收到完整图片/);
  const saved = await submit('lost-reply');
  assert.equal(saved.artifacts.length, 1);
  assert.equal((await submit('no-reply')).artifacts.length, 2);
  const hanging = await submit('hang', 'running', []);
  await api('/turns/' + hanging.turns.at(-1).id + '/cancel', {});
  const stopped = await waitForState('unknown');
  assert.equal(stopped.tasks.length, 6);
  assert.equal(stopped.artifacts.length, 2);
});
