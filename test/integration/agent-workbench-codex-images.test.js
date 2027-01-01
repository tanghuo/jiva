import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { createServer, fetch } from '../helpers/authenticatedServer.js';
import { defaultOrganizationConfig } from '../../src/shared/domain/organization.js';
import { describeCodexWorkbench, openCodexWorkbench } from '../../src/agent/engines/codexWorkbench.js';

test('Codex compatibility follows live model, thread and tool responses regardless of release number', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-codex-version-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('jiva-codex-version-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const executable = path.join(root, 'codex.mjs');
  const base = await readFile(new URL('../fixtures/codex-workbench.txt', import.meta.url), 'utf8');
  const config = { codexCli: { executable, codexHome: root } };
  const options = { cwd: root, neutralCwd: root, signal: AbortSignal.timeout(20000), onExit() {} };
  const image = { ...options, restricted: true, imageConversation: true };
  const future = base.replace('jiva/0.159.0', 'jiva/99.0.0-preview.123 (Windows)');
  await writeFile(executable, future);
  const info = await describeCodexWorkbench(config, options);
  assert.equal(info.models[0].id, 'fixture-model');
  assert.equal(info.version, 'jiva/99.0.0-preview.123 (Windows)');
  const regular = await openCodexWorkbench(config, options);
  try { assert.equal(regular.capabilities.verified, true); } finally { await regular.close(); }

  await writeFile(executable, future.replace("model: 'fixture-model', displayName", "id: 'changed', displayName"));
  await assert.rejects(describeCodexWorkbench(config, options), /无效的模型列表/);
  await writeFile(executable, future);
  await assert.rejects(openCodexWorkbench(config, { ...image, sessionId: 'different-thread' }), /会话 ID/);
  for (const [source, reason] of [
    [base.replace('networkAccess: false', 'networkAccess: true'), /只读权限/],
    [future.replace('id: p.permissions', "id: 'wrong-profile'"), /生图工作区/],
    [future.replace('runtimeWorkspaceRoots: p.runtimeWorkspaceRoots', 'runtimeWorkspaceRoots: []'), /会话工作区/],
    [future.replace('mcp_servers: {}', 'mcp_servers: { external: { enabled: true } }'), /外部 MCP/],
    [future.replace('data: [], nextCursor', "data: [{ runtimeStatus: 'ready' }], nextCursor"), /MCP 目录/],
    [future.replace('mcp_servers: {}, features', 'mcp_servers: {}, features: { ...features, image_generation: undefined }'), /开启 image_generation/],
  ]) {
    await writeFile(executable, source);
    await assert.rejects(openCodexWorkbench(config, image), reason);
  }

  const changed = future.replace('let cwd, thread', 'let checked = false; let cwd, thread')
    .replace('return reply(value.id, { config:', 'if (p.cwd && checked) features.shell_tool = true; if (p.cwd) checked = true; return reply(value.id, { config:');
  await writeFile(executable, changed);
  const client = await openCodexWorkbench(config, image);
  let delivered = false;
  try {
    await assert.rejects(client.prompt('fixture', () => { delivered = true; }), /关闭 shell_tool/);
    assert.equal(delivered, false);
  } finally { await client.close(); }
});

test('Codex image conversations save inline results and resume editing the selected image after restart', { timeout: 25000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-codex-image-test-'));
  const dataDir = path.join(root, 'data');
  let app;
  t.after(async () => {
    await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('jiva-codex-image-test-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await mkdir(dataDir);
  const png = color => sharp({ create: { width: 12, height: 10, channels: 3, background: color } }).png().toBuffer();
  const [original, edited] = await Promise.all([png('red'), png('blue')]);
  const base = await readFile(new URL('../fixtures/codex-workbench.txt', import.meta.url), 'utf8');
  const rendezvous = path.join(root, 'parallel-redraws');
  const imageProtocol = `
    if (!p.permissions) throw new Error('Missing image permissions');
    if (p.model !== 'gpt-6.3-astra') throw new Error('Unexpected image turn model');
    async function finish(item) {
      notify('item/completed', { item });
      notify('item/completed', { item });
      notify('turn/completed', { turn: { id: turn, status: 'completed' } });
    }
    const item = { id: 'image-item', type: 'imageGeneration', status: 'completed' };
    if (text.startsWith('画一张红色圆形')) {
      if (resumed || p.input.length !== 1) throw new Error('Unexpected context');
      const folder = ${JSON.stringify(rendezvous)};
      if (existsSync(folder)) {
        await writeFile(path.join(folder, String(process.pid)), 'dispatched');
        const deadline = Date.now() + 5000;
        while ((await readdir(folder)).length < 2) {
          if (Date.now() > deadline) throw new Error('Second redraw was not dispatched in parallel');
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      return finish({ ...item, result: '${original.toString('base64')}' });
    }
    if (!resumed || p.input[1]?.type !== 'image' || !text.includes('num_last_images_to_include: 1')) throw new Error('Missing resumed image reference');
    if (p.input[1].url !== 'data:image/png;base64,${original.toString('base64')}') throw new Error('Wrong reference');
    const dir = path.join(cwd, 'generated_images');
    await mkdir(dir);
    const savedPath = path.join(dir, 'edited.png');
    await writeFile(savedPath, Buffer.from('${edited.toString('base64')}', 'base64'));
    return finish({ ...item, fileId: 'fixture-file', savedPath });`;
  const executable = path.join(root, 'codex.mjs');
  await writeFile(executable, base
    .replace('jiva/0.159.0', 'jiva/99.0.0-preview.123 (Windows)')
    .replace('import { writeFile }', "import { existsSync } from 'node:fs';\nimport { writeFile, mkdir, readdir }")
    .replace('let cwd, thread', 'let resumed = false; let cwd, thread')
    .replace('cwd = p.cwd;', "cwd = p.cwd; resumed = method === 'thread/resume'; if (p.model !== 'gpt-6.3-astra') throw new Error('Unexpected image thread model'); if (!process.argv.includes('default_permissions=\"' + p.permissions + '\"')) throw new Error('Invalid profile');")
    .replace(/  const file = path\.join\(cwd,[\s\S]*?\n}\r?\nreadline/, `${imageProtocol}\n}\nreadline`));
  const config = defaultOrganizationConfig();
  config.executor.codexCli = { executable, codexHome: root, model: null };
  await writeFile(path.join(dataDir, 'organization.json'), JSON.stringify(config));
  const start = () => createServer({ port: 0, dataDir });
  app = await start();

  const request = (route, init) => fetch(new URL('/api/agent' + route, app.url), init);
  async function json(route, init) {
    const response = await request(route, init);
    assert.equal(response.ok, true, response.ok ? undefined : await response.text());
    return response.json();
  }
  const post = (route, body) => json(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const session = await post('/sessions/image');
  const sessionRoute = `/sessions/${session.id}`;
  assert.equal(session.data.imageConversation, true);
  assert.equal(session.data.model, 'gpt-6.3-astra');
  assert.equal(session.data.restricted, true);
  assert.equal((await json(sessionRoute)).workspace.kind, 'scratch');

  async function turn(text, artifactIds = [], freshImageContext = false) {
    const submitted = await post(sessionRoute + '/turns', { text, requestKey: randomUUID(), artifactIds, freshImageContext });
    let detail;
    for (let i = 0; i < 100; i++) {
      detail = await json(sessionRoute);
      const state = detail.turns.find(item => item.id === submitted.id)?.state;
      if (state && !['queued', 'running', 'awaiting_approval', 'cancelling'].includes(state)) break;
      await delay(50);
    }
    assert.equal(detail.turns.find(item => item.id === submitted.id).state, 'completed');
    const artifacts = detail.artifacts.filter(item => item.turnId === submitted.id);
    assert.equal(artifacts.length, 1);
    return { detail, artifact: artifacts[0] };
  }
  const first = await turn('画一张红色圆形');
  assert.equal(first.detail.session.data.title, '画一张红色圆形');
  assert.equal(first.artifact.producer, 'codex-imagegen');
  await app.close();
  app = await start();
  assert.equal((await json(sessionRoute)).session.engineSessionId, first.detail.session.engineSessionId);
  const second = await turn('改成蓝色', [first.artifact.id]);
  assert.equal(second.detail.session.engineSessionId, first.detail.session.engineSessionId);
  const redraw = await turn('画一张红色圆形', [], true);
  assert.equal(redraw.detail.turns.length, 3);
  await mkdir(rendezvous);
  const { turns } = await post(sessionRoute + '/image-redraws', { sourceTurnId: first.artifact.turnId, count: 2, requestKey: randomUUID() });
  let batch;
  for (let i = 0; i < 150; i++) {
    batch = await json(sessionRoute);
    if (batch.session.state !== 'running') break;
    await delay(50);
  }
  assert.deepEqual(batch.turns.slice(-2).map(item => item.state), ['completed', 'completed']);
  assert.ok(turns.every(item => batch.artifacts.some(artifact => artifact.turnId === item.id)));
  assert.equal(batch.session.engineSessionId, redraw.detail.session.engineSessionId);
  for (const [artifact, bytes] of [[first.artifact, original], [second.artifact, edited]]) {
    const response = await request(`/artifacts/${artifact.id}/content?sessionId=${session.id}`);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
});
