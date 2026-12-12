import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveApprovalMode } from '../../src/renderer/src/features/agentWorkbench/saveApprovalMode.js';

const session = { id: 1, generation: 2, revision: 6, state: 'running', policy: { approvalMode: 'allow', readRoots: [] } };
const turn = { id: 3, state: 'running' };
const finished = { session: { ...session, revision: 7, state: 'ready' }, turns: [{ ...turn, state: 'completed' }] };
const conflict = Object.assign(new Error('conflict'), { code: 'STATE_CONFLICT' });

test('switching away from allow as the turn finishes uses the new revision once', async () => {
  const revisions = [];
  const result = await saveApprovalMode({
    session, turn, mode: 'auto', reload: async () => finished,
    save: async revision => {
      revisions.push(revision);
      if (revision === 6) throw conflict;
      return 'saved';
    },
  });
  assert.equal(result, 'saved');
  assert.deepEqual(revisions, [6, 7]);
});

test('a conflict never retries broader access or overwrites concurrent changes', async () => {
  const latest = finished.session;
  for (const changes of [
    { mode: 'allow' },
    { turn: null },
    { reload: async () => ({ ...finished, session: { ...latest, revision: 8 } }) },
    { reload: async () => ({ ...finished, session: { ...latest, policy: { ...latest.policy, readRoots: ['other'] } } }) },
    { reload: async () => ({ ...finished, turns: [{ id: 4, state: 'completed' }] }) },
    { reload: async () => ({ ...finished, turns: [{ ...turn, state: 'failed' }] }) },
  ]) {
    const revisions = [];
    await assert.rejects(saveApprovalMode({
      session, turn, mode: 'auto', reload: async () => finished, ...changes,
      save: async revision => { revisions.push(revision); throw conflict; },
    }), conflict);
    assert.deepEqual(revisions, [6]);
  }
});

test('a second conflict and unrelated failures surface without additional attempts', async () => {
  for (const error of [conflict, new Error('offline')]) {
    let attempts = 0;
    await assert.rejects(saveApprovalMode({
      session, turn, mode: 'ask', reload: async () => finished,
      save: async () => { attempts++; throw error; },
    }), error);
    assert.equal(attempts, error === conflict ? 2 : 1);
  }
});
