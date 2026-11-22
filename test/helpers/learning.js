import { learningIntent } from '../../src/shared/domain/learning.js';

export const learningDecision = {
  status: 'ready', question: '', options: [],
  accepted: true, reason: '作者明确希望学习 Adjust 归因和埋点', title: 'Adjust 归因与埋点',
  goal: '理解归因链路，设计事件表并验证事件上报。',
  steps: ['解释归因与事件的区别', '设计注册和购买事件', '接入 SDK 并验证一个事件'],
  next: '先确认学习基础，再了解归因和事件的区别。',
};
export const learningClarification = { accepted: true, reason: '有学习意愿，但学习对象有歧义', status: 'clarifying', title: '学习 adjust',
  question: '你指的是英文单词 adjust，还是 Adjust 移动归因工具？', options: ['英文单词', '移动归因工具'], goal: '', steps: [], next: '' };
export function createLearningTopic(wiki, options = {}) {
  const source = wiki.createText({ body: '我想学习 Adjust 的归因和埋点', tags: [], ...options });
  return wiki.enableLearning(source.id, source, learningIntent(learningDecision).learning);
}
