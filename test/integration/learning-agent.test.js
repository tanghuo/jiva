import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createLearningAgent } from '../../src/server/application/agentWorkbench/learningAgent.js';
import { learningModel } from '../../src/shared/domain/learning.js';

test('learning uses the shared engine, resumes committed native sessions and abandons failed native turns', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'jiva-native-learning-'));
  t.after(async () => { assert.equal(path.dirname(cwd), path.resolve(os.tmpdir())); assert.ok(path.basename(cwd).startsWith('jiva-native-learning-')); await rm(cwd, { recursive: true, force: true, maxRetries: 3 }); });
  const openings = [], schemas = [];
  let fail = false, closed = 0;
  const analyze = createLearningAgent({ cwd, openEngine: async (settings, options) => {
    assert.equal(settings.codexCli.model, learningModel);
    assert.equal(options.engine, 'codex-cli'); assert.equal(options.webSearch, true);
    assert.equal(options.restricted, undefined); assert.equal(options.approvalMode, 'ask');
    openings.push(options);
    return { sessionId: options.sessionId || `native-${openings.length}`,
      async prompt(_text, _delivery, _images, _files, structured) {
        schemas.push(structured.outputSchema);
        if (fail) throw new Error('connection lost after dispatch');
        await options.onEvent('tool.updated', { id: 'search', kind: 'webSearch', status: 'completed' });
        await options.onEvent('message.delta', { messageId: 'comment', phase: 'commentary', text: 'Searching...' });
        await options.onEvent('message.delta', { messageId: 'answer', phase: 'final_answer', text: '{"reply":' });
        await options.onEvent('message.completed', { messageId: 'answer', phase: 'final_answer', text: '{"reply":"lesson"}' });
        return { stopReason: 'end_turn' };
      }, async close() { closed++; },
    };
  } });
  const events = [], schema = { type: 'object' };
  const input = { config: { codexCli: { executable: 'existing-config' } }, elementId: 42, prompt: 'lesson', schema, model: learningModel, signal: AbortSignal.timeout(10000), onEvent: (...args) => events.push(args) };
  const first = await analyze({ ...input, requestId: 'first' });
  assert.equal(first.text, '{"reply":"lesson"}'); assert.equal(openings[0].sessionId, undefined);
  const second = await analyze({ ...input, requestId: 'second', agentSession: first.agentSession });
  assert.equal(openings[1].sessionId, first.agentSession.sessionId);
  fail = true;
  await assert.rejects(analyze({ ...input, requestId: 'failed', agentSession: second.agentSession }), /connection lost/);
  fail = false;
  await analyze({ ...input, requestId: 'recovered', agentSession: second.agentSession });
  assert.equal(openings[3].sessionId, undefined);
  await analyze({ ...input, elementId: 43, requestId: 'other-element', agentSession: second.agentSession });
  assert.equal(openings[4].sessionId, undefined);
  assert.equal(closed, 5); assert.ok(schemas.every(value => value === schema));
  assert.ok(events.some(([type, data]) => type === 'tool.updated' && data.kind === 'webSearch'));
});
