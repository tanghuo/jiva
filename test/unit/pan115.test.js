import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { create115Adapter, run115Process } from '../../src/server/adapters/pan115.js';

async function setup(t, reply) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pan115-cache-'));
  await mkdir(path.join(dir, '.secrets/115'), { recursive: true });
  await writeFile(path.join(dir, '.secrets/115/123.dpapi'), 'encrypted-test-fixture');
  t.after(() => rm(dir, { recursive: true, force: true }));
  let now = 0;
  const calls = [];
  const adapter = create115Adapter({ dataDir: dir, now: () => now, processRunner: async (exe, _args, input) => {
    if (exe === 'powershell.exe') return JSON.stringify({ UID: 'fixture', CID: 'fixture', SEID: 'fixture' });
    const request = JSON.parse(input); calls.push(request.action);
    return JSON.stringify(reply(request));
  } });
  return { adapter, calls, advance(ms) { now += ms; } };
}

test('one account shares a bounded task snapshot; submission invalidates it', async t => {
  const h = await setup(t, ({ action }) => ({ ok: true, data: action === 'tasks' ? [{ info_hash: 'a', status: 0 }] : ['a'] }));
  const first = await h.adapter.call('123', 'tasks'); first[0].status = 2;
  assert.equal((await h.adapter.call('123', 'tasks'))[0].status, 0);
  assert.deepEqual(h.calls, ['tasks']);
  h.advance(30001); await h.adapter.call('123', 'tasks');
  await h.adapter.call('123', 'submit'); await h.adapter.call('123', 'tasks');
  assert.deepEqual(h.calls, ['tasks', 'tasks', 'submit', 'tasks']);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(h.adapter.call('123', 'tasks', {}, { signal: controller.signal }), e => e.name === 'AbortError');
});

test('task query diagnostics distinguish a live helper response from a cached snapshot', async t => {
  const h = await setup(t, () => ({ ok: true, data: [] }));
  const diagnostics = [], options = { onDiagnostic: entry => diagnostics.push(entry) };
  await h.adapter.call('123', 'tasks', {}, options);
  h.advance(5000);
  await h.adapter.call('123', 'tasks', {}, options);
  assert.deepEqual(diagnostics, [{ source: 'bridge' }, { source: 'cache', ageMs: 5000, cachedError: false }]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /UID|CID|SEID|fixture/);
});

test('explicit resubmission can bypass a cached empty task list', async t => {
  let data = [];
  const h = await setup(t, () => ({ ok: true, data }));
  await h.adapter.call('123', 'tasks');
  data = [{ info_hash: 'a'.repeat(40) }];
  assert.deepEqual(await h.adapter.call('123', 'tasks'), []);
  assert.deepEqual(await h.adapter.call('123', 'tasks', {}, { fresh: true }), data);
  assert.equal(h.calls.length, 2);
});

test('helper HTTP diagnostics retain numeric upstream evidence without raw response fields', async t => {
  const h = await setup(t, () => ({ ok: false, code: 'SUBMISSION_UNKNOWN_RECONCILE_FIRST', diagnostics: [{ operation: 'submit', httpStatus: 405, json: false, errno: 0, cookie: 'secret', body: 'secret' }] }));
  const events = [];
  await assert.rejects(h.adapter.call('123', 'submit', {}, { onDiagnostic: d => events.push(d) }));
  assert.ok(events.some(e => e.kind === 'http' && e.httpStatus === 405 && e.operation === 'submit'));
  assert.doesNotMatch(JSON.stringify(events), /secret|cookie|body/);
});

test('explicit upstream rejection includes its numeric code in the actionable error', async t => {
  const h = await setup(t, () => ({ ok: false, code: 'SUBMISSION_REJECTED', diagnostics: [{ operation: 'submit', httpStatus: 200, json: true, state: false, errno: 0, errcode: 10035 }] }));
  await assert.rejects(h.adapter.call('123', 'submit'), e => e.code === 'SUBMISSION_REJECTED' && e.statusCode === 409 && /10035/.test(e.message));
});

test('full upstream error body and helper error survive redaction and reach the displayed error', async t => {
  const explanation = '完整错误说明：当前操作无法执行，请先完成指定操作。'.repeat(300);
  const h = await setup(t, () => ({ ok: false, code: 'SUBMISSION_REJECTED', error: '底层错误：具体请求失败', diagnostics: [{ operation: 'submit', httpStatus: 200, json: true, state: false, errcode: 10035,
    errorResponse: { state: false, errcode: 10035, error_msg: explanation, error: '另一个说明', msg: '附加消息', token: 'must-hide-token', data: { detail: '保留附加错误字段', cookie: 'must-hide-cookie' } } }] }));
  const events = [];
  await assert.rejects(h.adapter.call('123', 'submit', {}, { onDiagnostic: d => events.push(d) }), e => {
    assert.ok(e.message.includes(explanation));
    assert.match(e.diagnostic.error, /底层错误：具体请求失败/);
    assert.equal(e.diagnostic.diagnostics[0].errorResponse.data.detail, '保留附加错误字段');
    assert.doesNotMatch(JSON.stringify(e.diagnostic), /must-hide/);
    return true;
  });
  assert.equal(events.find(e => e.kind === 'http').errorResponse.error_msg, explanation);
});

test('helper crashes retain stderr and stdout with known credentials redacted', async () => {
  await assert.rejects(run115Process(process.execPath, ['-e', 'process.stdout.write("unparseable failure");process.stderr.write("original crash stack: known-secret\\n");process.exit(2)'], JSON.stringify({ credential: { SEID: 'known-secret' } })), e => {
    assert.equal(e.exitCode, 2);
    assert.match(e.diagnostic.stderr, /original crash stack/);
    assert.match(e.diagnostic.stdout, /unparseable failure/);
    assert.doesNotMatch(JSON.stringify(e.diagnostic), /known-secret/);
    return true;
  });
});

test('gateway failures cool down and remain distinguishable from expired login', async t => {
  let code = 'REMOTE_BLOCKED';
  const h = await setup(t, () => ({ ok: false, code }));
  for (let i = 0; i < 3; i++) await assert.rejects(h.adapter.call('123', 'tasks'), e => e.code === 'REMOTE_BLOCKED' && e.statusCode === 409 && /405/.test(e.message));
  assert.equal(h.calls.length, 1);
  h.advance(60001); code = 'AUTH_REQUIRED';
  await assert.rejects(h.adapter.call('123', 'tasks'), e => e.code === 'AUTH_REQUIRED' && /重新扫码登录/.test(e.message));
  assert.equal(h.calls.length, 2);
});
