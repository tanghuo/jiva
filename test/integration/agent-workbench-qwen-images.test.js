import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { createServer, fetch } from '../helpers/authenticatedServer.js';
import { defaultOrganizationConfig } from '../../src/shared/domain/organization.js';
import { qwenReferencePath } from '../../src/shared/domain/workflow/qwenMultiReference.js';

test('Qwen image chat maps six ordered inputs and recovers the original result without resubmitting', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jiva-qwen-chat-'));
  let app;
  const releaseHistory = Promise.withResolvers();
  let heldPrompt;
  t.after(async () => { releaseHistory.resolve(); await app?.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });
  const config = defaultOrganizationConfig();
  config.imageGeneration.comfyui.baseUrl = 'http://comfy.test:8188';
  await writeFile(path.join(dir, 'organization.json'), JSON.stringify(config));
  const graph = {
    text: { class_type: 'String', inputs: { value: 'template' } },
    encoder: { class_type: 'TextEncodeQwenImage21', inputs: { prompt: ['text', 0], output_size: '横屏', 'output_size.size': '1024 × 576' } },
    latent: { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512 } },
    source: { class_type: 'ComfySwitchNode', inputs: { switch: true, on_true: ['latent', 0], on_false: ['encoder', 2] } },
    sampler: { class_type: 'KSampler', inputs: { positive: ['encoder', 0], latent_image: ['source', 0], steps: 40, seed: 5 }, _meta: { seedControls: { seed: { mode: 'randomize' } } } },
    result: { class_type: 'SaveImage', inputs: { images: ['sampler', 0] } },
  };
  for (let i = 1; i <= 6; i++) {
    graph['ref' + i] = { class_type: i === 1 ? 'LoadImage' : 'Qwen21OptionalReferenceImage', inputs: { image: 'template.png', ...(i > 1 && { enabled: false }) } };
    graph.encoder.inputs['images.image_' + i] = ['ref' + i, 0];
  }
  const uploads = [], submissions = [];
  const result = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'gold' } }).png().toBuffer();
  let downloadAvailable = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).origin, config.imageGeneration.comfyui.baseUrl);
    const route = decodeURIComponent(new URL(url).pathname);
    if (route === '/userdata/workflows/' + qwenReferencePath) return Response.json(graph);
    if (route.startsWith('/object_info/')) {
      const type = route.split('/').at(-1);
      const dimension = ['INT', { min: 16, max: 16384, step: 16, default: 512 }];
      const required = {
        String: { value: ['STRING'] },
        KSampler: { seed: ['INT', { min: 0 }], steps: ['INT', { min: 1, max: 10000 }] },
        TextEncodeQwenImage21: { output_size: ['COMFY_DYNAMICCOMBO_V3', { options: [
          { key: '横屏', inputs: { required: { size: ['COMBO', { options: ['1024 × 576'] }] } } },
          { key: '自定义宽高', inputs: { required: { width: dimension, height: dimension } } },
        ] }] },
      }[type] || {};
      return Response.json({ [type]: { output_node: type === 'SaveImage', input: { required } } });
    }
    if (route === '/upload/image') {
      const file = options.body.get('image');
      uploads.push({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
      return Response.json({ name: file.name, type: 'input', subfolder: 'jiva' });
    }
    if (route === '/prompt') {
      const body = JSON.parse(options.body);
      submissions.push(body);
      if (submissions.length === 4) heldPrompt = body.prompt_id;
      return Response.json({ prompt_id: body.prompt_id });
    }
    if (route.startsWith('/history/')) {
      const id = route.split('/').at(-1);
      assert.ok(submissions.some(entry => entry.prompt_id === id));
      if (id === heldPrompt) await releaseHistory.promise;
      return Response.json({ [id]: { outputs: { result: { images: [{ filename: 'result.png', type: 'output' }] } } } });
    }
    if (route === '/view') return downloadAvailable ? new Response(result) : Response.json({ error: 'interrupted' }, { status: 503 });
    assert.fail(route);
  });
  app = await createServer({ port: 0, dataDir: dir, agentApplicationToolsEnabled: false, agentCodexWorkbenchEnabled: false });
  async function api(route, body, expected) {
    const res = await fetch(new URL('/api/agent' + route, app.url), body && {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const value = await res.json();
    assert.ok(expected ? res.status === expected : res.ok, JSON.stringify(value));
    return value;
  }
  const session = await api('/sessions/image', { engine: 'comfyui-qwen' });
  const route = '/sessions/' + session.id;
  const submit = (artifactIds, expected) => api(route + '/turns', { text: '参考 <image1>', artifactIds, requestKey: randomUUID() }, expected);
  await submit([], 400);
  await submit(Array(7).fill(1), 400);
  assert.equal((await api(route)).turns.length, 0);
  const ids = [], files = [];
  for (let i = 0; i < 6; i++) {
    const file = await sharp({ create: { width: 8 + i, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
    const res = await fetch(new URL('/api/agent' + route + '/attachments', app.url), { method: 'POST', headers: { 'content-type': 'image/png', 'x-attachment-name': i + '.png' }, body: file });
    assert.ok(res.ok);
    ids.push((await res.json()).id); files.push(file);
  }
  const schema = await api('/engines/comfyui-qwen/parameters');
  assert.equal(schema.size.current, '512 × 512');
  assert.deepEqual(schema.size.modes.map(m => m.name), ['横屏', '自定义宽高']);
  const edits = { 'KSampler:sampler:steps': 3, 'KSampler:sampler:seed': 123, 'KSampler:sampler:seedMode': 'fixed', size: { mode: '自定义宽高', width: 384, height: 512 } };
  const saved = await fetch(new URL('/api/agent' + route + '/draft', app.url), {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: 0, attachments: ids, text: '参考 <image1>', qwenParameters: edits }),
  });
  assert.ok(saved.ok);
  const draft = await saved.json();
  assert.deepEqual(draft.qwenParameters, edits);
  const turn = await api(route + '/turns', { text: draft.text, requestKey: draft.requestKey });
  assert.equal((await api(route + '/turns', { text: draft.text, requestKey: draft.requestKey, artifactIds: ids, qwenParameters: edits })).id, turn.id);
  async function waitForTurn(id, state) {
    for (let i = 0; i < 200; i++) {
      const detail = await api(route);
      if (detail.turns.find(item => item.id === id)?.state === state) return detail;
      await delay(20);
    }
    assert.fail(JSON.stringify((await api(route)).turns));
  }
  const unknown = await waitForTurn(turn.id, 'unknown');
  const sent = submissions[0].prompt;
  assert.equal(sent.text.inputs.value, '参考 <image1>');
  assert.equal(sent.sampler.inputs.steps, 3);
  assert.equal(sent.sampler.inputs.seed, 123);
  assert.equal(sent.source.inputs.switch, false);
  assert.equal(sent.encoder.inputs['output_size.width'], 384);
  assert.equal(sent.encoder.inputs['output_size.height'], 512);
  assert.ok(!Object.hasOwn(sent.encoder.inputs, 'output_size.size'));
  assert.deepEqual(uploads.map(file => file.bytes), files);
  uploads.forEach((file, i) => {
    const slot = sent['ref' + (i + 1)].inputs;
    assert.equal(slot.image, 'jiva/' + file.name);
    if (i) assert.equal(slot.enabled, true);
  });
  downloadAvailable = true;
  await api('/tasks/' + unknown.tasks[0].id + '/reconcile?sessionId=' + session.id, { requestKey: randomUUID() });
  assert.equal(submissions.length, 1);
  const recovered = await waitForTurn(turn.id, 'completed');
  assert.equal(recovered.draft.attachments.length, 1);
  const followup = await submit(undefined);
  await waitForTurn(followup.id, 'completed');
  assert.deepEqual(followup.input.artifactIds, recovered.draft.attachments);
  assert.deepEqual(uploads.at(-1).bytes, result);
  assert.deepEqual(followup.input.qwenParameters, edits);
  assert.equal(submissions.length, 2);
  const invalid = await api(route + '/turns', { text: '参数无效', requestKey: randomUUID(), artifactIds: ids, qwenParameters: { 'KSampler:sampler:steps': -10 } });
  await waitForTurn(invalid.id, 'failed');
  assert.equal(submissions.length, 2);
  const original = await api(route + '/turns', { text: '用原参数再抽', requestKey: randomUUID(), artifactIds: ids, qwenParameters: {} });
  await waitForTurn(original.id, 'completed');
  assert.equal(submissions[2].prompt.sampler.inputs.steps, 40);
  assert.equal(submissions[2].prompt.source.inputs.switch, true);
  assert.equal(submissions[2].prompt.encoder.inputs['output_size.size'], '1024 × 576');
  for (let i = 2; i <= 6; i++) assert.equal(submissions[1].prompt['ref' + i].inputs.enabled, false);
  const { turns } = await api(route + '/image-redraws', { sourceTurnId: turn.id, count: 2, requestKey: randomUUID() });
  for (let i = 0; i < 100 && !heldPrompt; i++) await delay(10);
  assert.equal(submissions.length, 4);
  await delay(100);
  assert.equal(submissions.length, 4);
  assert.equal((await api(route)).session.state, 'running');
  releaseHistory.resolve();
  await waitForTurn(turns[0].id, 'completed');
  const batch = await waitForTurn(turns[1].id, 'completed');
  assert.equal(batch.session.state, 'ready');
  assert.equal(submissions.length, 5);
  for (const { prompt } of submissions.slice(3)) {
    assert.equal(prompt.text.inputs.value, sent.text.inputs.value);
    assert.equal(prompt.sampler.inputs.seed, sent.sampler.inputs.seed);
    assert.equal(prompt.sampler.inputs.steps, sent.sampler.inputs.steps);
  }
});
