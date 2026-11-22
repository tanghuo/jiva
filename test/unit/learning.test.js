import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learningTopic, learningIntent, learningPrompt, learningModel, learningStudyResult } from '../../src/shared/domain/learning.js';
import { learningDecision, learningClarification } from '../helpers/learning.js';

test('tags cannot grant learning; only validated capability data drives the card', () => {
  const element = { kind: 'text', body: '我想学习 Adjust', tags: ['学习主题'] };
  assert.equal(learningTopic(element), null);
  const learning = learningIntent(learningDecision).learning;
  assert.equal(learning.model, learningModel);
  assert.ok(learning.steps.every(step => !step.done));
  learning.steps[0].done = true;
  assert.equal(learningTopic({ ...element, capabilities: { learning } }).completed, 1);
  assert.equal(learningTopic({ ...element, kind: 'image', capabilities: { learning } }), null);
  assert.match(learningPrompt('practice'), /先出题/);
});

test('invalid or incomplete model plans are rejected; negative intent needs a reason', () => {
  for (const value of [null, {}, { ...learningDecision, steps: [] }, { ...learningDecision, title: '' }, { ...learningDecision, accepted: 'true' }]) assert.throws(() => learningIntent(value), { statusCode: 502 });
  assert.deepEqual(learningIntent({ accepted: false, reason: '只是购物清单' }), { accepted: false, reason: '只是购物清单' });
});

test('learning intent can be accepted while the topic remains unresolved, with no speculative plan', () => {
  const result = learningIntent(learningClarification);
  assert.equal(result.accepted, true); assert.equal(result.learning.status, 'clarifying');
  assert.deepEqual(result.learning.steps, []); assert.equal(result.learning.goal, '');
  assert.match(result.learning.question, /英文单词/);
  for (const value of [{ ...learningClarification, question: '' }, { ...learningClarification, steps: ['未经确认的计划'] }, { ...learningDecision, question: '还需要回答吗？' }]) assert.throws(() => learningIntent(value), { statusCode: 502 });
});

test('teaching output requires both a reply and durable learning memory', () => {
  const value = { reply: '一个概念', memory: '尚未验证用户理解', next: '请用自己的话解释' };
  assert.deepEqual(learningStudyResult(value), value);
  for (const invalid of [null, {}, { ...value, memory: '' }, { ...value, reply: 'x'.repeat(12001) }]) assert.throws(() => learningStudyResult(invalid), { statusCode: 502 });
});
