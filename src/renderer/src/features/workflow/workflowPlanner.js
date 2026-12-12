import { validateDefinition } from '../../../../shared/domain/workflow/contracts.js';
import { workflowTemplates, workflowNode, output } from '../../../../shared/domain/workflow/examples.js';
import { workflowSteps } from './workflowLabels.js';

/** Match a Chinese one-liner to a starter template and a short plan. */
export function planFromPrompt(prompt, adapters = {}, reviewBeforeSave) {
  const text = (prompt || '').trim();
  if (!text) return null;
  const templates = workflowTemplates(adapters);
  const rules = [
    { id: 'describe-images', words: ['反推', '生图', '提示词', '再生成'] },
    { id: 'one-shot', words: ['一句话', '生图并', '挑选', '出图'] },
    { id: 'caption-save', words: ['描述', '写描述', '看图写', '配文'] },
    { id: 'translate', words: ['翻译'] },
    { id: 'polish', words: ['润色', '改写', '校对'] },
  ];
  let best = null, score = 0;
  for (const rule of rules) {
    const hit = rule.words.filter((w) => text.includes(w)).length;
    if (hit > score) { score = hit; best = rule.id; }
  }
  if (!best) return null;
  const template = templates.find((t) => t.id === best);
  const definition = structuredClone(template.definition);
  const canAddReview = ['caption-save', 'polish'].includes(best);
  const review = reviewBeforeSave ?? (/确认|审核/.test(text) && !/(?:不需要|无需|不用|不要|跳过)(?:我|人工)?(?:确认|审核)/.test(text));
  if (canAddReview && review) {
    const body = definition.nodes.find((node) => node.type === 'foreach').config.body;
    const save = body.nodes.find((node) => node.type === 'library.save');
    const check = workflowNode('check', 'review', { valueType: 'text' }, { value: save.inputs.value }, { ...save.position });
    check.name = '确认并修改文字';
    save.position.x += 280;
    save.inputs.value = output(check.id);
    body.nodes.splice(body.nodes.indexOf(save), 0, check);
    for (const key of Object.keys(body.outputs)) body.outputs[key] = output(check.id);
  }
  if (best === 'translate') {
    const language = text.match(/(?:译成|译为|译到|翻成)\s*(日语|日文|英语|英文|中文|汉语|法语|德语|韩语|西班牙语)/)?.[1];
    const target = definition.nodes.find((node) => node.id === 'lang');
    if (language) target.config.default = language;
  }
  const report = validateDefinition(definition);
  const steps = workflowSteps(definition);
  return {
    template,
    canAddReview,
    review: canAddReview && review,
    definition,
    name: template.name,
    maxCalls: report.maxCalls,
    valid: report.valid,
    errors: report.errors,
    steps: steps.map((s) => ({ number: s.number, name: best === 'translate' && s.node.id === 'lang' ? `目标语言（${s.node.config.default}）` : s.name, type: s.node.type, depth: s.depth })),
  };
}
