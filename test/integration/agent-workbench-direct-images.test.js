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

test('direct image sessions use the selected login, isolated turns and no agent process', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-direct-images-'));
  let app;
  const batchRequests = [];
  const releaseBatch = Promise.withResolvers();
  let holdRedraws = false;
  t.after(async () => { releaseBatch.resolve(); await app?.close(); await rm(dataDir, { recursive: true, force: true, maxRetries: 3 }); });
  const settings = defaultOrganizationConfig();
  settings.executor.codexCli.codexHome = dataDir;
  settings.executor.codexCli.model = 'test-model';
  await writeFile(path.join(dataDir, 'organization.json'), JSON.stringify(settings));
  const token = 'test.' + Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url') + '.signature';
  const authFile = path.join(dataDir, 'auth.json');
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
  const inputs = [];
  const completed = output => ({ type: 'response.completed', response: { output } });
  const rejections = [
    ['模型不匹配', 400, { error: { type: 'invalid_request_error', code: 'model_not_found',
      message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." } }, /HTTP 400.*model_not_found.*gpt-6\.3-astra/],
    ['参数错误', 422, { error: { code: 'invalid_value', param: 'input[0].content[1]', message: 'Invalid image ' + token + ' test-account data:image/png;base64,abcd' }, input: 'do-not-echo' }, /HTTP 422.*invalid_value.*input\[0\]\.content\[1\].*Invalid image/],
    ['请求错误', 400, { detail: 'Unsupported parameter: example' }, /HTTP 400.*Unsupported parameter: example/],
    ['网关错误', 400, '<html>do-not-echo</html>', /HTTP 400.*没有提供具体原因/],
    ['响应过大', 400, { error: { message: 'do-not-echo' + 'x'.repeat(70000) } }, /HTTP 400.*没有提供具体原因/],
  ];
  const explanations = [
    ['文字回复', [completed([{ type: 'message', content: [{ type: 'output_text', text: '请说明需要修改哪张图。' }] }])], /上游回复：请说明需要修改哪张图/],
    ['拒绝', [{ type: 'response.refusal.delta', delta: '无法' }, { type: 'response.refusal.delta', delta: '执行此请求。' }, completed([])], /上游拒绝.*无法执行此请求/],
    ['审核', [{ type: 'response.failed', response: { error: { code: 'content_policy_violation', message: 'Rejected by policy' } } }], /审核拦截.*content_policy_violation.*Rejected by policy/],
    ['工具出错', [completed([{ type: 'image_generation_call', status: 'failed', error: { code: 'invalid_input', message: 'Invalid reference image' } }])], /invalid_input.*Invalid reference image/],
    ['提前返回说明', [{ type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'output_text', text: '上游信息 ' + token }] } }, completed([])], /上游信息 \[REDACTED\]/],
    ['空回复', [completed([])], /接口未返回图片。 上游没有提供具体原因/],
  ];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://chatgpt.com/backend-api/codex/responses');
    assert.equal(options.headers.authorization, 'Bearer ' + token);
    assert.equal(options.headers['chatgpt-account-id'], 'test-account');
    assert.equal(options.headers.version, '0.177.1');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'gpt-6.3-astra');
    assert.equal(body.tool_choice, 'required');
    assert.deepEqual(body.tools.map(tool => tool.type), ['image_generation']);
    assert.equal(body.input.length, 1);
    const content = body.input[0].content;
    inputs.push(content);
    const prompt = content.at(-1).text;
    if (holdRedraws) {
      assert.equal(prompt, '画一只猫');
      assert.equal(content.length, 1);
      batchRequests.push(options.headers['x-client-request-id']);
      await releaseBatch.promise;
    }
    if (prompt === '额度') return new Response(null, { status: 429 });
    if (prompt === '中断') return new Response('data: [DONE]\n\n');
    const rejection = rejections.find(([name]) => name === prompt);
    if (rejection) {
      const [, status, data] = rejection;
      return typeof data === 'string' ? new Response(data, { status }) : Response.json(data, { status });
    }
    const explanation = explanations.find(([name]) => name === prompt);
    if (explanation) return new Response(explanation[1].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''));
    const event = { type: 'response.output_item.done', item: { type: 'image_generation_call', result: bytes.toString('base64') } };
    const frame = Buffer.from('event: image\r\ndata: ' + JSON.stringify(event) + '\r\n\r\n');
    return new Response(new ReadableStream({ start(controller) {
      for (let i = 0; i < frame.length; i += 11) controller.enqueue(frame.subarray(i, i + 11));
      controller.close();
    } }));
  });
  const start = () => createServer({ port: 0, dataDir, agentCodexWorkbenchEnabled: false, agentApplicationToolsEnabled: false,
    openWorkbenchEngine() { assert.fail('direct images opened an agent'); }, workbenchImageExecutor: { generate() { assert.fail('direct images invoked Grok'); } } });
  app = await start();
  async function api(route, body, expected = 200) {
    const res = await fetch(new URL('/api/agent' + route, app.url), body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const value = await res.json();
    assert.ok(expected === 200 ? res.ok : res.status === expected, JSON.stringify(value));
    return value;
  }
  assert.ok((await api('/status')).imageEngines.some(engine => engine.id === 'codex-direct'));
  const session = await api('/sessions/image', { engine: 'codex-direct' });
  assert.equal(session.data.model, 'gpt-6.3-astra');
  const route = '/sessions/' + session.id;
  async function submit(text, state, artifactIds) {
    const input = { text, artifactIds, requestKey: randomUUID() };
    const turn = await api(route + '/turns', input);
    for (let i = 0; i < 200; i++) {
      const detail = await api(route);
      if (detail.turns.at(-1).state === state) {
        assert.equal((await api(route + '/turns', input)).id, turn.id);
        assert.ok(!JSON.stringify(detail).includes(token));
        assert.ok(!JSON.stringify(detail).includes('refresh-secret'));
        return detail;
      }
      await delay(15);
    }
    assert.fail('Unexpected direct turn state: ' + (await api(route)).turns.at(-1).state);
  }
  await writeFile(authFile, JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'test-key' }));
  assert.match((await submit('登录', 'failed')).turns.at(-1).data.error, /ChatGPT 账号登录/);
  assert.equal(inputs.length, 0);
  await writeFile(authFile, JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: 'test-account', access_token: token, refresh_token: 'refresh-secret' } }));
  const first = await submit('画一只猫', 'completed');
  assert.deepEqual(first.draft.attachments, [first.artifacts[0].id]);
  await app.close();
  app = await start();
  await submit('改成白色', 'completed');
  await submit('画一座山', 'completed', []);
  assert.deepEqual(inputs.map(parts => parts.length), [1, 2, 1]);
  assert.equal(inputs[1][0].image_url, 'data:image/png;base64,' + bytes.toString('base64'));
  await api(route + '/turns', { text: '太多参考图', requestKey: randomUUID(), artifactIds: Array(6).fill(first.artifacts[0].id) }, 400);
  assert.match((await submit('额度', 'failed')).turns.at(-1).data.error, /额度/);
  const unknown = await submit('中断', 'unknown');
  const task = unknown.tasks.find(task => task.turnId === unknown.turns.at(-1).id);
  const error = await api('/tasks/' + task.id + '/reconcile?sessionId=' + session.id, { requestKey: randomUUID() }, 409);
  assert.match(JSON.stringify(error), /本机没有收到完整图片/);
  assert.equal(inputs.length, 5);
  const five = [], urls = [];
  for (const background of ['red', 'gold', 'green', 'blue', 'purple']) {
    const file = await sharp({ create: { width: 8, height: 8, channels: 3, background } }).png().toBuffer();
    const response = await fetch(new URL('/api/agent' + route + '/attachments', app.url), {
      method: 'POST', headers: { 'content-type': 'image/png', 'x-attachment-name': background + '.png' }, body: file,
    });
    assert.ok(response.ok);
    five.push((await response.json()).id);
    urls.push('data:image/png;base64,' + file.toString('base64'));
  }
  await submit('使用五张图', 'completed', five);
  assert.deepEqual(inputs.at(-1).filter(part => part.type === 'input_image').map(part => part.image_url), urls);
  for (const [prompt, , , expected] of rejections) {
    const previous = inputs.length;
    const detail = await submit(prompt, 'failed', five);
    assert.equal(inputs.length, previous + 1);
    assert.match(detail.turns.at(-1).data.error, expected);
    assert.doesNotMatch(JSON.stringify(detail), /test-account|do-not-echo|data:image\/png;base64,abcd|请检查配置的 Codex 模型/);
  }
  for (const [prompt, , expected] of explanations) {
    const detail = await submit(prompt, 'failed');
    assert.match(detail.turns.at(-1).data.error, expected);
  }
  holdRedraws = true;
  const input = { sourceTurnId: first.turns.at(-1).id, count: 2, requestKey: randomUUID() };
  const { turns } = await api(route + '/image-redraws', input);
  for (let i = 0; i < 250 && batchRequests.length < 2; i++) await delay(20);
  const pending = (await api(route)).turns.slice(-2);
  assert.equal(new Set(batchRequests).size, 2, JSON.stringify(pending.map(turn => ({ state: turn.state, error: turn.data.error }))));
  assert.deepEqual((await api(route + '/image-redraws', input)).turns.map(turn => turn.id), turns.map(turn => turn.id));
  await api(route + '/image-redraws', { ...input, count: 3 }, 409);
  releaseBatch.resolve();
  let detail;
  for (let i = 0; i < 100; i++) {
    detail = await api(route);
    if (detail.turns.slice(-2).every(turn => turn.state === 'completed')) break;
    await delay(15);
  }
  assert.equal(detail.session.state, 'ready');
  assert.deepEqual(detail.artifacts.filter(artifact => turns.some(turn => turn.id === artifact.turnId)).map(artifact => artifact.turnId).sort(), turns.map(turn => turn.id).sort());
  assert.equal(batchRequests.length, 2);
});
