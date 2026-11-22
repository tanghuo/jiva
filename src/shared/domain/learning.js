export const learningModel = 'gpt-6.1-sol';

// Capabilities are granted after intent validation, never by adding a tag.
export function learningTopic(element) {
  const learning = element?.kind === 'text' && element.capabilities?.learning;
  if (!learning) return null;
  return { status: 'ready', conversation: [], studyConversation: [], studyMemory: '', ...learning, completed: learning.steps.filter(step => step.done).length };
}

export const learningIntentSchema = {
  type: 'object', additionalProperties: false,
  required: ['accepted', 'reason', 'status', 'question', 'options', 'title', 'goal', 'steps', 'next'],
  properties: {
    accepted: { type: 'boolean' }, reason: { type: 'string' }, title: { type: 'string' }, goal: { type: 'string' },
    steps: { type: 'array', items: { type: 'string' } }, next: { type: 'string' },
    status: { type: 'string', enum: ['clarifying', 'ready'] }, question: { type: 'string' },
    options: { type: 'array', items: { type: 'string' } },
  },
};

export function learningIntent(value) {
  const fail = () => { throw Object.assign(new Error('学习意愿判断结果无效，请重试'), { statusCode: 502 }); };
  if (!value || typeof value.accepted !== 'boolean' || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 500) fail();
  if (!value.accepted) return { accepted: false, reason: value.reason.trim() };
  if (!['clarifying', 'ready'].includes(value.status) || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 100
      || typeof value.question !== 'string' || value.question.length > 800 || !Array.isArray(value.options) || value.options.length > 3
      || value.options.some(option => typeof option !== 'string' || !option.trim() || option.length > 200)) fail();
  if (value.status === 'clarifying') {
    if (!value.question.trim() || !Array.isArray(value.steps) || value.steps.length || value.goal !== '' || value.next !== '') fail();
    return { accepted: true, reason: value.reason.trim(), learning: { status: 'clarifying', title: value.title.trim(), goal: '', steps: [], next: '',
      question: value.question.trim(), options: value.options.map(option => option.trim()), model: learningModel } };
  }
  if (value.question || value.options.length) fail();
  if (['title', 'goal', 'next'].some(key => typeof value[key] !== 'string' || !value[key].trim() || value[key].length > (key === 'title' ? 100 : 1200))
      || !Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > 10
      || value.steps.some(step => typeof step !== 'string' || !step.trim() || step.length > 300)) fail();
  return { accepted: true, reason: value.reason.trim(), learning: { status: 'ready', question: '', options: [], title: value.title.trim(), goal: value.goal.trim(),
    next: value.next.trim(), steps: value.steps.map(text => ({ text: text.trim(), done: false })), model: learningModel } };
}

export const learningModes = { learn: '继续学习', practice: '做个练习', review: '回顾进度' };

export const learningStudySchema = {
  type: 'object', additionalProperties: false, required: ['reply', 'memory', 'next'],
  properties: { reply: { type: 'string' }, memory: { type: 'string' }, next: { type: 'string' } },
};

export function learningStudyResult(value) {
  if (!value || ['reply', 'memory', 'next'].some(key => typeof value[key] !== 'string' || !value[key].trim()
      || value[key].length > ({ reply: 12000, memory: 6000, next: 1200 })[key])) {
    throw Object.assign(new Error('学习回复无效，请重试；已有对话已保留'), { statusCode: 502 });
  }
  return { reply: value.reply.trim(), memory: value.memory.trim(), next: value.next.trim() };
}

export function learningPrompt(mode) {
  return {
    learn: '请继续讲解。根据我明确表达的基础和目标，讲清楚当前主题；尚未入门时从它是什么、解决什么问题开始。用一个具体例子解释涉及的术语和过程，先完成讲解，不要要求我先回答或做题。之前未回答的练习不阻止继续学习。',
    practice: '我现在想做练习。只考查已经讲解过的内容，提供清楚的背景、已知条件和一个明确问题；没有相关讲解时先补足必要知识。不要把选择学习方向或猜未教的术语当作练习。先出题，等我回答，再提供反馈和参考答案。',
    review: '请结合学习主题和已保存的学习记录，回顾已做的练习、仍未解决的问题和下一步。区分路径完成与有证据的掌握，不要凭聊天次数推断进步。',
  }[mode];
}

export const learningTeachingPolicy = `你是这张学习卡片内的导师，负责把内容教清楚，而不是用连续提问代替教学。
学习基础：未明确基础时按初学者讲解。用户要求入门、从头开始或表示不懂时，先解释对象是什么、解决什么问题，再给一个完整具体例子，逐步解释例子里的术语与过程；不要预设用户懂行业概念。每轮讲清一个相对完整的小主题，不用固定字数或一句定义草草带过。
讲解与练习分开：继续学习、点击主题默认是讲解，不要求用户先答题，也不强制每轮以问题收尾。讲完可简短提示下一步可继续听或主动做练习；不要把继续学习锁在未回答的旧问题上。只有用户明确要求练习、测验或主动提交作答时才进入出题或反馈；提问求助时先直接解释。
练习要求：只检查已教过且有足够信息回答的内容，条件完整、指代明确，一次一个问题。不要让初学者猜尚未介绍的概念、枚举未知行为、选择感兴趣的业务指标或替导师提供案例。用户答不出时补讲并举例，不连续反问。
记录边界：模型曾经输出讲解不等于用户已经学过、理解或完成；未作答也不等于薄弱点已确定。旧完成标记和旧练习不覆盖用户最新更正。next 记录接下来可讲的内容，只有用户主动练习时才记录待答题；不能给普通讲解制造必须作答的门槛。`;
