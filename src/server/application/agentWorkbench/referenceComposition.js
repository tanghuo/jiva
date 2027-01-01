import { agentError } from '../../../shared/domain/agentWorkbench/contracts.js';
import { preferOutfit } from './referenceOutfit.js';

const priorities = {
  镜头与构图: '横竖画幅和大致宽高比、景别、画面倾斜、主体落点、留白与主要裁切位置',
  人物关系: '人数、左右与前后、相对朝向、整体姿态、间距、主要接触和遮挡关系',
  人物大小: '各主要人物占画面的比例、相互大小和人与环境的尺度',
  透视: '机位高低、俯仰角、近大远小、空间纵深与主要线条的汇聚方向',
  光影: '主光方向、人物与背景的大块明暗、反差、冷暖和阴影走向',
};
export const compositionGuide = [
  '把主要注意力放在以下五项，按整幅画面判断。',
  ...Object.entries(priorities).map(([area, description]) => `${area}看${description}。`),
  '比例用画面中的参照物或大致分数表达，避免虚构精确参数。除非用户特别指定，不追究不影响整体的指尖位置、表情微差、零碎道具、衣褶、细小纹饰和局部高光。',
].join('\n');

const shotAreas = [...Object.keys(priorities), '场景与画风'];
export const qualityAreas = {
  人体结构: '肢体数量、关节方向、手脚连接、受力和比例自然准确。',
  画面自然度: '接触、遮挡与投影彼此吻合，人物和环境衔接自然，无穿模或拼接痕迹。',
  画面美感: '主次清晰，明暗层次协调，保持场景原有的质感，无突兀的渲染瑕疵。',
};
export const focusAreas = [...shotAreas, '主角外观', '额外要求', ...Object.keys(qualityAreas)];
const levels = ['接近', '小差异', '明显偏差', '严重偏差'];
export const compositionSchema = {
  type: 'object', additionalProperties: false, required: focusAreas,
  properties: Object.fromEntries(focusAreas.map(key => [key, { type: 'string', enum: levels }])),
};

// Major changes come first. For comparable deviations, prioritize the five aspects of the shot.
function priority(issue) {
  if (issue.level === '严重偏差') return 0;
  return Object.hasOwn(priorities, issue.focus) || issue.focus === '人体结构' ? 1 : 2;
}

export function compositionIssues(value, rules) {
  if (focusAreas.some(key => !levels.includes(value?.[key])))
    throw agentError('INVALID_REVIEW', '优化模型没有完整返回画面整体对比结果。', 502);
  return focusAreas.filter(key => (key !== '额外要求' || rules) && ['明显偏差', '严重偏差'].includes(value[key]))
    .map(focus => ({ focus, level: value[focus] }))
    .sort((a, b) => priority(a) - priority(b));
}

export function prioritizedSuggestions(issues, suggestions) {
  const tiers = new Map(issues.map(issue => [issue.focus, priority(issue)]));
  // Within the same tier preserve the reviewer's order of impact.
  return suggestions.filter(item => tiers.has(item?.focus)).sort((a, b) => tiers.get(a.focus) - tiers.get(b.focus));
}

export function preferTrial(current, best, modelChoice) {
  if (!best) return true;
  const outfitChoice = preferOutfit(current.outfit, best.outfit);
  if (outfitChoice !== undefined) return outfitChoice;
  for (const tier of [0, 1, 2]) {
    const count = trial => trial.issues.filter(issue => priority(issue) === tier).length;
    const difference = count(current) - count(best);
    if (difference) return difference < 0;
  }
  return modelChoice;
}

// Keep useful alternatives even when one of them cannot be recommended.
// Ties stay with the overall recommendation, then the earlier trial.
export function selectAlternatives(reviews, bestTurnId) {
  const best = reviews.find(item => item.turnId === bestTurnId);
  if (!best?.ratings) return {};
  const penalty = (review, key) => [0, 1, 5, 20][levels.indexOf(review.ratings[key])];
  const shot = review => shotAreas.reduce((sum, key) => sum + penalty(review, key), 0);
  const character = review => penalty(review, '主角外观') + penalty(review, '人体结构');
  let composition = best, identity = best;
  for (const item of reviews) {
    if (!item.ratings) continue;
    if (shot(item) < shot(composition)) composition = item;
    if (preferOutfit(item.outfit, identity.outfit) ?? (character(item) < character(identity))) identity = item;
  }
  return { compositionTurnId: composition.turnId, characterTurnId: identity.turnId };
}
