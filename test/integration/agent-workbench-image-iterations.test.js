import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { fetch } from '../helpers/authenticatedServer.js';
import { imageIterationFixture, originalImagePrompt as original } from '../helpers/imageIterations.js';
import { initDb } from '../../src/server/data/sqlite.js';
import { createAgentWorkbenchRepository } from '../../src/server/data/agentWorkbenchRepository.js';

function imageApi(getApp) {
  return async function api(path, body, status = 200, method = 'POST') {
    const upload = Buffer.isBuffer(body);
    const response = await fetch(new URL('/api/agent' + path, getApp().url), body === undefined ? {} : { method,
      headers: { 'content-type': upload ? 'image/png' : 'application/json' }, body: upload ? body : JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
}

test('reverse runs keep the original character, pair prompts with images, compare, stop and never auto-save', { timeout: 60000 }, async t => {
  const fixture = await imageIterationFixture(t);
  let { app } = fixture;
  const { character, target, calls } = fixture;
  const api = imageApi(() => app);
  const create = () => api('/sessions/image', { engine: 'grok-build' });
  await api('/prompt-reverse', { target: 'abcd', referenceCount: -1 }, 400);
  await api('/prompt-reverse', { target: 'abcd', referenceCount: 9 }, 400);
  const session = await create(), path = '/sessions/' + session.id, runs = path + '/image-iterations';
  const a = (await api(path + '/attachments', character)).id, b = (await api(path + '/attachments', target)).id;
  const draft = await api(path + '/draft', { revision: (await api(path)).draft.revision, attachments: [a], text: '原来的草稿' }, 200, 'PUT');
  const input = { requestKey: randomUUID(), targetId: b, artifactIds: [a], rules: '指定模型', limit: 2, selection: { engine: 'codex-cli', model: 'choice' } };
  const waitFor = async check => {
    for (let i = 0; i < 250; i++) {
      const detail = await api(path);
      if (check(detail)) return detail;
      await delay(40);
    }
    assert.fail('iteration did not reach the expected state');
  };
  const idle = detail => detail.session.state === 'ready';
  await api(runs, { ...input, limit: 11 }, 400);
  await api(runs, { ...input, targetId: a }, 400);
  const other = await create();
  await api('/sessions/' + other.id + '/image-iterations', input, 404);
  await api(runs, input);
  await api(runs, input);
  await api(runs, { ...input, limit: 1 }, 409);
  await api(runs, { ...input, requestKey: randomUUID() }, 409);
  await api(path + '/turns', { requestKey: randomUUID(), text: '冲突' }, 409);
  const detail = await waitFor(idle);
  const [run] = detail.imageIterations;
  assert.equal(run.state, 'completed', JSON.stringify(run));
  assert.equal(run.bestTurnId, detail.turns[0].id);
  assert.equal(run.reviews.length, 2);
  assert.deepEqual(detail.draft, draft);
  const scale = original + '\n左侧前景的主角约占画面高度的四分之三。';
  const relative = original + '\n左侧前景的主角比右后方的男子大约一倍。';
  const lit = relative + '\n逆光从左后方照入，人物正面大面积落在阴影中。';
  assert.deepEqual(calls.map(call => call.prompt), [original, scale]);
  assert.deepEqual(run.reviews[0].issues.map(item => item.focus), ['人物大小', '光影']);
  for (const [index, turn] of detail.turns.entries()) {
    assert.deepEqual(calls[index].images, [character]);
    assert.deepEqual(turn.input.artifactIds, [a]);
    assert.equal(turn.input.text, calls[index].prompt);
    assert.equal(turn.id, run.reviews[index].turnId);
    assert.equal(detail.artifacts.find(item => item.turnId === turn.id).wikiReceipt, null);
  }
  assert.equal((await api('/prompt-library')).items.length, 0);
  await app.close();
  app = await fixture.start();
  assert.deepEqual((await api(runs, input)), run);
  assert.deepEqual((await api(path)).imageIterations, [run]);
  const launch = rules => api(runs, { ...input, rules, selection: undefined, requestKey: randomUUID(), limit: 4 });
  await launch('已满意');
  const satisfied = (await waitFor(idle)).imageIterations.at(-1);
  assert.equal(satisfied.reviews.length, 1);
  assert.equal(satisfied.reason, '已达到目标');
  assert.deepEqual(satisfied.reviews[0].issues, []);
  assert.deepEqual(satisfied.reviews[0].outfit.mismatches, []);
  const pending = await launch('等待取消');
  await waitFor(value => value.turns.length === 4 && value.turns.at(-1).state === 'completed');
  await api(runs + '/' + input.requestKey + '/cancel', {}, 409);
  const cancelled = await api(runs + '/' + pending.key + '/cancel', {});
  assert.equal(cancelled.state, 'cancelled');
  await launch('评估异常');
  const stopped = await waitFor(idle);
  assert.equal(stopped.imageIterations.at(-1).state, 'failed');
  assert.match(stopped.imageIterations.at(-1).error, /对比结果/);
  assert.equal(stopped.turns.length, 5);
  assert.equal(calls.length, 5);
  assert.deepEqual(stopped.draft, draft);
  await launch('反推异常');
  const initialFailure = await waitFor(idle);
  assert.equal(initialFailure.turns.length, 5);
  assert.match(initialFailure.imageIterations.at(-1).error, /完整提示词/);
  assert.equal(calls.length, 5);

  await launch('核对穿搭测试');
  const outfitRun = (await waitFor(idle)).imageIterations.at(-1);
  assert.equal(outfitRun.reason, '已达到目标');
  assert.equal(outfitRun.reviews.length, 2);
  assert.deepEqual(outfitRun.reviews[0].outfit.mismatches, ['款式与剪裁']);
  assert.deepEqual(outfitRun.reviews[1].outfit.mismatches, []);
  assert.equal(outfitRun.bestTurnId, outfitRun.reviews[1].turnId);
  assert.equal(calls.length, 7);
  assert.equal(calls[5].prompt, original);
  assert.ok(calls[6].prompt.startsWith(original));
  assert.match(calls[6].prompt, /逐项对照设定图复现主角的服装版型/);

  // Continue the original run after a restart and intervening runs. Round 2's rejected detail stays rejected.
  const more = { requestKey: randomUUID(), previousKey: run.key, limit: 1 };
  const resume = runs + '/' + run.key + '/continue';
  await api('/sessions/' + other.id + '/image-iterations/' + run.key + '/continue', more, 404);
  await api(runs + '/' + pending.key + '/continue', { ...more, previousKey: pending.key }, 409);
  for (const limit of [0, 11, 1.5]) await api(resume, { ...more, limit }, 400);
  await api(resume, more);
  await api(resume, more);
  await api(resume, { ...more, limit: 2 }, 409);
  await api(resume, { ...more, requestKey: randomUUID() }, 409);
  const continued = await waitFor(idle), updated = continued.imageIterations[0];
  assert.equal(updated.state, 'completed', JSON.stringify(updated));
  assert.equal(updated.limit, 3);
  assert.equal(updated.bestTurnId, continued.turns.at(-1).id);
  assert.deepEqual(updated.reviews.slice(0, 2), run.reviews);
  assert.deepEqual(updated.selection, input.selection);
  assert.deepEqual(continued.turns.at(-1).input.iteration, { key: run.key, round: 3, fromRound: 1, focus: '人物大小' });
  assert.deepEqual(continued.draft, draft);
  assert.deepEqual(calls[7], { prompt: relative, images: [character] });
  assert.deepEqual(await api(resume, more), updated);
  await api(resume, { ...more, requestKey: randomUUID() }, 409);
  assert.equal(calls.length, 8);

  await api(resume, { ...more, requestKey: randomUUID(), previousKey: more.requestKey });
  const fourth = (await waitFor(idle)).imageIterations[0];
  assert.equal(fourth.reviews.length, 4);
  assert.equal(fourth.bestTurnId, updated.bestTurnId);
  assert.equal(calls[8].prompt, lit);
  assert.equal((await api('/prompt-library')).items.length, 0);

  // A user-requested continuation always tries a new image, even after an early satisfied verdict.
  await api(runs + '/' + satisfied.key + '/continue', { ...more, previousKey: satisfied.key, requestKey: randomUUID() });
  const early = (await waitFor(idle)).imageIterations[1];
  assert.equal(early.limit, 2);
  assert.equal(early.reviews.length, 2);
  assert.equal(calls[9].prompt, original);

  await launch('追加时取消');
  const beforeStop = (await waitFor(idle)).imageIterations.at(-1);
  const stopPath = runs + '/' + beforeStop.key;
  await api(stopPath + '/continue', { ...more, previousKey: beforeStop.key, requestKey: randomUUID() });
  const stoppedMore = await api(stopPath + '/cancel', {});
  assert.equal(stoppedMore.state, 'cancelled');
  assert.equal(stoppedMore.bestTurnId, beforeStop.bestTurnId);
  assert.deepEqual(stoppedMore.reviews, beforeStop.reviews);
  assert.equal(calls.length, 14);

  const codex = await api('/sessions/image', { engine: 'codex-cli' });
  const route = '/sessions/' + codex.id;
  const refs = [(await api(route + '/attachments', character)).id];
  const targetId = (await api(route + '/attachments', target)).id;
  await api(route + '/image-iterations', { ...input, artifactIds: refs, targetId, limit: 5 });
  for (let i = 0; i < 200 && !idle(await api(route)); i++) await delay(40);
  const result = await api(route);
  assert.equal(result.imageIterations[0].state, 'completed', JSON.stringify(result.imageIterations));
  assert.deepEqual(fixture.codexCalls.map(call => call.text), [
    original, scale, relative, lit, relative,
  ]);
  assert.equal(result.imageIterations[0].reason, '已到设定轮数，推荐图仍有偏差 · 光影');
  assert.equal(result.imageIterations[0].bestTurnId, result.turns[2].id);
  assert.deepEqual(result.turns.map(turn => turn.input.iteration.fromRound), [undefined, 1, 1, 3, 3]);
  assert.deepEqual(result.turns.map(turn => turn.input.iteration.focus), [undefined, '人物大小', '人物大小', '光影', '']);
  assert.equal(result.session.engineSessionId, null);
  for (const [index, call] of fixture.codexCalls.entries()) {
    assert.equal(call.sessionId, null);
    assert.equal(call.text, result.turns[index].input.text);
    assert.deepEqual(call.images.map(item => Buffer.from(item.data, 'base64')), [character]);
  }
});

test('repair the strongest composition, then reuse the rewritten prompt with only the new character', { timeout: 45000 }, async t => {
  const fixture = await imageIterationFixture(t);
  let { app } = fixture;
  const { character, target, calls, codexCalls } = fixture;
  const api = imageApi(() => app);
  const { id } = await api('/sessions/image', { engine: 'grok-build' });
  const path = '/sessions/' + id, runs = path + '/image-iterations';
  const upload = async bytes => (await api(path + '/attachments', bytes)).id;
  const read = async () => {
    for (let i = 0; i < 250; i++) {
      const result = await api(path);
      if (result.session.state === 'ready') return result;
      await delay(40);
    }
    assert.fail('iteration timed out');
  };
  const sheet = await upload(character), targetId = await upload(target);
  const key = randomUUID(), start = { requestKey: key, targetId, artifactIds: [sheet], guided: true, rules: '构图分支测试', limit: 2 };
  await api(runs, { ...start, guided: 'true' }, 400);
  await api(runs, start);
  await api(runs, { ...start, guided: false }, 409);
  const initial = await read(), [first, second] = initial.turns, [run] = initial.imageIterations;
  assert.equal(run.state, 'completed', JSON.stringify(run));
  assert.equal(run.bestTurnId, first.id);
  assert.equal(run.characterTurnId, first.id);
  assert.equal(run.compositionTurnId, second.id);
  const scene = original.replace('左侧前景', '左侧前景，约占画高四分之三');
  assert.equal(second.input.text, scene);
  assert.equal(second.input.iteration.replacement.anchor, '左侧前景');
  assert.deepEqual(calls[0].images, [character, target]);
  assert.equal(calls[1].images.length, 3);
  assert.deepEqual(second.input.artifactIds, [sheet]);
  assert.equal(second.input.imageGuide.baseId, initial.artifacts.find(a => a.turnId === first.id).id);
  await app.close();
  app = await fixture.start();
  const resume = runs + '/' + key + '/continue';
  const more = { previousKey: key, requestKey: randomUUID(), guided: true, limit: 1 };
  await api(resume, more);
  await api(resume, { ...more, guided: false }, 409);
  const repaired = await read(), third = repaired.turns.at(-1);
  assert.equal(repaired.imageIterations[0].reason, '已达到目标');
  assert.equal(repaired.imageIterations[0].bestTurnId, third.id);
  assert.equal(third.input.iteration.fromRound, 2);
  assert.equal(third.input.iteration.focus, '主角服饰');
  assert.equal(third.input.imageGuide.baseId, initial.artifacts.find(a => a.turnId === second.id).id);
  assert.notDeepEqual(calls[2].images[2], calls[1].images[2]);
  assert.match(calls[2].prompt, /第 3 张是待修改的底图/);
  assert.ok(third.input.text.startsWith(scene + '\n逐项对照'));
  assert.doesNotMatch(third.input.text, /底图|构图参考|第 3 张/);
  const next = await sharp({ create: { width: 25, height: 25, channels: 3, background: '#15ab34' } }).png().toBuffer();
  const newSheet = await upload(next);
  await api(resume, { previousKey: more.requestKey, requestKey: randomUUID(), artifactIds: [newSheet],
    imageEngine: 'codex-cli', limit: 1, guided: true });
  const changed = await read(), last = changed.turns.at(-1);
  assert.equal(changed.imageIterations.length, 2);
  assert.equal(last.input.text, scene);
  assert.equal(last.input.imageGuide.baseId, undefined);
  assert.deepEqual(last.input.artifactIds, [newSheet]);
  assert.deepEqual(codexCalls[0].images.map(img => Buffer.from(img.data, 'base64')), [next, target]);
  assert.doesNotMatch(codexCalls[0].text, /逐项对照|待修改的底图/);
  assert.deepEqual(changed.imageIterations[0], repaired.imageIterations[0]);
  assert.equal((await api('/prompt-library')).items.length, 0);
});

test('two missed outfit corrections trigger a character-only render within the requested budget', { timeout: 30000 }, async t => {
  const { app, character, target, calls } = await imageIterationFixture(t);
  const api = imageApi(() => app);
  const { id } = await api('/sessions/image', { engine: 'grok-build' });
  const path = '/sessions/' + id;
  const sheet = (await api(path + '/attachments', character)).id;
  const targetId = (await api(path + '/attachments', target)).id;
  await api(path + '/image-iterations', { requestKey: randomUUID(), artifactIds: [sheet], targetId, rules: '反复穿搭偏差', limit: 4, guided: true });
  for (let i = 0; i < 300 && (await api(path)).session.state !== 'ready'; i++) await delay(40);
  const { imageIterations: [run], turns } = await api(path);
  assert.equal(run.reason, '已达到目标', JSON.stringify(run));
  assert.deepEqual(calls.map(item => item.images.length), [2, 3, 3, 1]);
  assert.deepEqual(calls[3].images, [character]);
  assert.equal(turns[3].input.iteration.restartFocus, '主角服饰');
  assert.equal(turns[3].input.text, turns[2].input.text);
  assert.doesNotMatch(calls[3].prompt, /第 2 张|底图|构图参考/);
  assert.equal(run.bestTurnId, turns[3].id);
});

test('switching engines and replacing images keeps one conversation, independent comparisons and the draft', { timeout: 45000 }, async t => {
  const { app, character, target, calls, codexCalls } = await imageIterationFixture(t);
  const api = imageApi(() => app);
  const session = await api('/sessions/image', { engine: 'codex-cli' });
  const path = '/sessions/' + session.id, runs = path + '/image-iterations';
  const ready = async () => {
    for (let i = 0; i < 250; i++) {
      const detail = await api(path);
      if (detail.session.state === 'ready') return detail;
      await delay(40);
    }
    assert.fail('drawing did not finish');
  };
  const upload = async bytes => (await api(path + '/attachments', bytes)).id;
  const sheet = await upload(character), scene = await upload(target);
  const draft = await api(path + '/draft', { revision: (await api(path)).draft.revision, attachments: [sheet], text: '保留的草稿' }, 200, 'PUT');
  const input = { requestKey: randomUUID(), artifactIds: [sheet], targetId: scene, limit: 2, imageEngine: 'grok-build' };
  await api(runs, { ...input, imageEngine: 'antigravity-acp' }, 400);
  await api(runs, input);
  const initial = await ready();
  assert.equal(initial.imageIterations[0].state, 'completed', JSON.stringify(initial.imageIterations));
  assert.equal(calls.length, 2);
  assert.equal(codexCalls.length, 0);
  assert.equal(initial.turns[0].input.imageEngine, 'grok-build');

  const resume = runs + '/' + input.requestKey + '/continue';
  const more = { previousKey: input.requestKey, requestKey: randomUUID(), imageEngine: 'codex-cli', limit: 1 };
  await api(resume, { ...more, artifactIds: [] }, 400);
  await api(resume, { ...more, targetId: sheet }, 400);
  await api(resume, { ...more, artifactIds: [999999] }, 404);
  await api(resume, { ...more, imageEngine: 'other' }, 400);
  await api(resume, more);
  await api(resume, more);
  await api(resume, { ...more, imageEngine: 'grok-build' }, 409);
  const continued = await ready();
  assert.equal(continued.imageIterations.length, 1);
  const [run] = continued.imageIterations;
  assert.equal(run.state, 'completed', JSON.stringify(run));
  assert.equal(run.reviews.length, 3);
  assert.equal(run.imageEngine, 'codex-cli');
  const winner = continued.turns.at(-1);
  assert.equal(run.bestTurnId, winner.id);
  assert.equal(codexCalls.length, 1);
  assert.equal(codexCalls[0].sessionId, null);
  assert.match(winner.input.text, /大约一倍/);

  const replacement = await upload(target);
  const change = { limit: 1, requestKey: randomUUID(), previousKey: more.requestKey, artifactIds: [replacement], imageEngine: 'grok-build' };
  await api(resume, { ...change, previousKey: run.key }, 409);
  await api(resume, change);
  await api(resume, change);
  await api(resume, { ...change, targetId: sheet }, 409);
  const replaced = await ready();
  assert.deepEqual(replaced.imageIterations[0], run);
  assert.equal(replaced.imageIterations.length, 2);
  const changed = replaced.imageIterations[1];
  assert.equal(changed.state, 'completed', JSON.stringify(changed));
  assert.equal(changed.targetId, scene);
  assert.equal(changed.reviews.length, 1);
  assert.equal(changed.bestTurnId, replaced.turns.at(-1).id);
  assert.deepEqual(calls[2], { prompt: winner.input.text, images: [target] });

  const targetChange = { requestKey: randomUUID(), previousKey: changed.key, limit: 1, targetId: sheet };
  await api(runs + '/' + changed.key + '/continue', targetChange);
  const fresh = await ready();
  assert.equal(fresh.imageIterations[2].state, 'completed');
  assert.equal(fresh.imageIterations[2].source.reusePrompt, false);
  assert.deepEqual(calls[3], { prompt: original, images: [target] });

  const redraw = path + '/image-redraws';
  const request = { sourceTurnId: winner.id, count: 2, requestKey: randomUUID(), imageEngine: 'grok-build' };
  await api(redraw, { ...request, imageEngine: 'fake' }, 400);
  await api(redraw, request);
  await api(redraw, request);
  await api(redraw, { ...request, imageEngine: 'codex-cli' }, 409);
  const redraws = await ready();
  assert.deepEqual(calls.slice(4), Array(2).fill({ prompt: winner.input.text, images: [character] }));
  assert.deepEqual(redraws.draft, draft);
  assert.equal(redraws.session.engine, 'codex-cli');
  assert.equal(redraws.session.engineSessionId, null);
  assert.equal((await api('/sessions')).sessions.length, 1);
  const gallery = (await api('/image-results')).results;
  assert.equal(gallery[0].engine, 'grok-build');
  assert.equal(gallery.find(item => item.turnId === winner.id).engine, 'codex-cli');
});

test('a plain redraw can try another engine without replacing the original Codex thread or adding a reference', async t => {
  const { app, calls, codexCalls } = await imageIterationFixture(t);
  const api = imageApi(() => app);
  const session = await api('/sessions/image', { engine: 'codex-cli' });
  const path = '/sessions/' + session.id;
  const wait = async () => {
    for (let i = 0; i < 200; i++) {
      const detail = await api(path);
      if (detail.session.state === 'ready') return detail;
      await delay(25);
    }
    assert.fail('image turn did not finish');
  };
  const input = { text: '平静的蓝色海面', requestKey: randomUUID() };
  const first = await api(path + '/turns', { ...input, imageGuide: { targetId: 12345, instruction: '伪造的附加说明' } });
  const before = await wait();
  assert.equal(before.turns[0].input.imageGuide, undefined);
  assert.equal(codexCalls[0].text, input.text);
  assert.deepEqual(codexCalls[0].images, []);
  assert.ok(before.session.engineSessionId);
  const redraw = { requestKey: randomUUID(), sourceTurnId: first.id, count: 1 };
  await api(path + '/image-redraws', { ...redraw, imageEngine: 'comfyui-qwen' }, 400);
  await api(path + '/image-redraws', { ...redraw, imageEngine: 'grok-build' });
  const after = await wait();
  assert.deepEqual(calls, [{ prompt: input.text, images: [] }]);
  assert.equal(after.turns.length, 2);
  assert.deepEqual(after.draft, before.draft);
  assert.equal(after.session.engineSessionId, before.session.engineSessionId);
  await api(path + '/turns', { text: '再加一只海鸥', requestKey: randomUUID() });
  await wait();
  assert.equal(codexCalls.length, 2);
  assert.equal(codexCalls[1].sessionId, before.session.engineSessionId);
});

test('image conversation defaults survive restart, respect draft revisions and leave the original provider intact', async t => {
  const fixture = await imageIterationFixture(t);
  let { app } = fixture;
  const api = imageApi(() => app);
  const first = await api('/sessions/image', { engine: 'codex-cli' });
  const second = await api('/sessions/image', { engine: 'codex-cli' });
  const route = '/sessions/' + first.id;
  const save = (input, status) => api(route + '/draft', input, status, 'PUT');
  const draft = { ...(await api(route)).draft, text: '测试切换引擎', attachments: [(await api(route + '/attachments', fixture.character)).id] };
  await save({ ...draft, imageEngine: 'antigravity-acp' }, 400);
  await save({ ...draft, promptModel: { engine: 'codex-direct', model: 'bad' } }, 400);
  const qwen = await save({ ...draft, imageEngine: 'comfyui-qwen', qwenParameters: { 'KSampler:sampler:steps': 8 } });
  assert.deepEqual(qwen.qwenParameters, { 'KSampler:sampler:steps': 8 });
  await save({ ...draft, imageEngine: 'grok-build' }, 409);
  const promptModel = { engine: 'codex-cli', model: 'gpt-6.3-astra' };
  const replacement = { ...qwen, imageEngine: 'grok-build', promptModel };
  await save(replacement, 400);
  const saved = await save({ ...replacement, qwenParameters: undefined });
  assert.notEqual(saved.requestKey, qwen.requestKey);
  assert.equal(saved.qwenParameters, undefined);
  await app.close();
  app = await fixture.start();
  const restored = await api(route);
  assert.deepEqual(restored.draft, saved);
  assert.equal(restored.session.engine, 'codex-cli');
  assert.equal((await api('/sessions/' + second.id)).draft.promptModel, undefined);
  assert.equal((await api('/sessions/' + second.id)).draft.imageEngine, undefined);
  const input = { text: saved.text, artifactIds: saved.attachments, requestKey: saved.requestKey, imageEngine: saved.imageEngine };
  await api(route + '/turns', { ...input, imageEngine: 'codex-cli' }, 409);
  await api(route + '/turns', input);
  for (let i = 0; i < 150 && (await api(route)).session.state !== 'ready'; i++) await delay(30);
  const result = await api(route);
  assert.equal(result.turns[0].state, 'completed');
  assert.equal(result.turns[0].input.imageEngine, 'grok-build');
  assert.equal(result.turns[0].input.qwenParameters, undefined);
  assert.equal(result.draft.text, '');
  assert.deepEqual(result.draft.promptModel, promptModel);
  assert.deepEqual(result.draft.attachments, [result.artifacts.find(item => item.turnId === result.turns[0].id).id]);
  assert.deepEqual(fixture.calls, [{ prompt: saved.text, images: [fixture.character] }]);
  const back = await save({ ...result.draft, imageEngine: 'comfyui-qwen', promptModel: null });
  assert.deepEqual(back.qwenParameters, qwen.qwenParameters);
  assert.equal(back.promptModel, null);
});

test('an older run adopts the displayed model once and keeps its last round if a restart interrupts planning', t => {
  const db = initDb(':memory:');
  t.after(() => db.close());
  const repo = createAgentWorkbenchRepository(db);
  const workspace = repo.createWorkspace({ kind: 'scratch', path: '.', userPath: '.', identity: 'fixture' });
  const { id } = repo.createSession({ workspaceId: workspace.id, engine: 'codex-cli', policy: {}, data: { imageConversation: true } });
  const key = randomUUID();
  const { run } = repo.beginImageIteration(id, key, { artifactIds: [1], targetId: 2, rules: '', limit: 5 });
  const first = repo.queueTurn(id, randomUUID(), { text: '原提示词', iteration: { key, round: 1 } });
  repo.finish(first.id, 'completed');
  repo.saveImageIteration(id, { ...run, state: 'completed', lastTurnId: first.id, bestTurnId: first.id });
  repo.finish(repo.queueTurn(id, randomUUID(), { text: '另一张图' }).id, 'completed');
  const selection = { engine: 'grok-build', model: 'chosen' };
  const more = { previousKey: key, requestKey: randomUUID(), limit: 10, selection };
  const next = repo.continueImageIteration(id, key, more);
  assert.equal(next.run.limit, 11);
  assert.deepEqual(next.run.selection, selection);
  repo.recover();
  const [stopped] = repo.detail(id).imageIterations;
  assert.equal(stopped.state, 'cancelled');
  assert.equal(stopped.lastTurnId, first.id);
  assert.equal(stopped.bestTurnId, first.id);
  assert.equal(repo.continueImageIteration(id, key, more).reused, true);
  assert.equal(repo.session(id).state, 'ready');
  const retry = repo.continueImageIteration(id, key, { previousKey: more.requestKey, requestKey: randomUUID(), limit: 2,
    selection: { engine: 'codex-cli', model: 'other' } });
  assert.deepEqual(retry.run.selection, selection);
  assert.equal(retry.run.limit, 3);
});

test('restart closes interrupted comparisons and reports dispatched trials without replaying them', t => {
  const db = initDb(':memory:');
  t.after(() => db.close());
  const repo = createAgentWorkbenchRepository(db);
  const workspace = repo.createWorkspace({ kind: 'scratch', path: '.', userPath: '.', identity: 'fixture' });
  for (const stage of ['before', 'generating', 'reviewing']) {
    const { id } = repo.createSession({ workspaceId: workspace.id, engine: 'codex-cli', policy: {}, data: { imageConversation: true } });
    const key = randomUUID(), input = { artifactIds: [1], targetId: 2, rules: '', limit: 4 };
    repo.beginImageIteration(id, key, input);
    if (stage !== 'before') {
      const turn = repo.startTurn(repo.queueTurn(id, randomUUID(), { text: '第一版', iteration: { key, round: 1 } }).id);
      repo.delivery(turn.id, turn.generation, 'attempted');
      if (stage === 'reviewing') repo.finish(turn.id, 'completed');
      assert.equal(repo.unreadResults(id).length, 0);
    }
    repo.recover();
    const detail = repo.detail(id);
    assert.equal(detail.session.state, stage === 'generating' ? 'needs_attention' : 'ready');
    assert.equal(detail.session.data.imageIterationKey, undefined);
    assert.equal(detail.imageIterations[0].state, stage === 'generating' ? 'unknown' : 'cancelled');
    assert.equal(repo.beginImageIteration(id, key, input).reused, true);
    assert.equal(detail.turns.length, stage === 'before' ? 0 : 1);
    if (stage === 'reviewing') assert.equal(detail.turns[0].state, 'completed');
  }
});
