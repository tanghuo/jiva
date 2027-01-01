import { agentError } from '../../../shared/domain/agentWorkbench/contracts.js';

// The model reports categories, never descriptions to bake into a reusable prompt.
const details = {
  款式与剪裁: '服装版型、轮廓、开口位置、长度和覆盖范围',
  配色与图案: '各部位固有色、拼色分界与纹样位置',
  材质: '面料质感、厚薄和反光特征',
  穿法与层次: '衣物件数、穿着方式、开合状态与内外层顺序',
  鞋袜: '鞋袜的有无、款式、长度和配色',
  配饰: '配饰的有无、数量、形状和佩戴位置',
};
const areas = Object.keys(details);
const statuses = ['一致', '小差异', '不符', '不可见'];

// A garment can leak through a prop, lighting or pose description without a verb like “wear”.
const wardrobeCues = [
  /身穿|身着|穿着|一袭|一身[黑白红黄蓝绿粉紫灰]|头戴|佩戴|着装|穿搭|装束|服饰|服装|面料|[上下内外套泳西正工便]装(?!有|着|饰|置|配)/u,
  /衣(?!柜|架|店|橱|帽间)|[裙裤衫袍袖袜鞋靴]|[TtＴｔ]恤|帽子|外套|背心|抹胸|吊带|披肩|披风|斗篷|围巾|夹克|制服|礼服|校服|运动服|比基尼|胸罩|文胸|内搭/u,
  /领[口带结巾]|腰带|皮带|肩带|拉链|纽扣|蕾丝|薄纱|露[肩背腰脐]|低胸|开[衩叉]|赤[脚足膊]|裸[露身背肩足体]|[未没不]穿|光着/u,
  /配饰|首饰|发[饰夹箍卡带绳]|耳[环饰钉坠]|颈[圈饰链]|项[圈链]|手[链镯套]|戒指|胸针|眼镜|墨镜|面罩|面纱|口罩|丝巾|吊坠|腰封|头巾|蝴蝶结/u,
  /\b(?:wear(?:ing|s)?|dressed|outfit|clothes|clothing|costume|dress|shirt|uniform|coat|jacket|blouse|skirt|sweater|bikini|lingerie|underwear|pants|jeans|shorts|stockings|socks|shoes|boots|barefoot|nude|naked)\b/i,
];
export const mentionsOutfit = value => typeof value === 'string' && wardrobeCues.some(pattern => pattern.test(value));
export const outfitSource = '主角的服饰只取自角色设定图。目标图女主体的穿搭、颜色、材质、配饰、衣物有无、穿法和覆盖范围都不沿用。即使用衣着定位人物，也只用于定位，不写进主角描述。用身体部位、画面边缘和固定环境物体说明位置、接触、光影和裁切，不以衣物边缘为参照。';

// A clothing label such as “女式外套” does not identify a wearer.
const wearer = /[男女][人性子士生孩童郎]|姑娘|妇人|青年|少年|老人|人物|配角|路人|行人|他人|旁人|其他人|同伴|客人|服务员|工作人员|司机|队员|观众|另一[位人]|的那人/u;
export function unassignedOutfit(scene, phrases) {
  if (!Array.isArray(phrases)) return mentionsOutfit(scene);
  for (const phrase of phrases) {
    if (!mentionsOutfit(phrase) || phrase.length > 100 || /主角|主体|女主|她|自己|本人|[，。；！？,;!?\n]/u.test(phrase) ||
      !wearer.test(phrase)) continue;
    if (scene.indexOf(phrase) !== scene.lastIndexOf(phrase)) continue;
    scene = scene.replace(phrase, ' ');
  }
  return mentionsOutfit(scene);
}

export const outfitSchema = {
  type: 'object', additionalProperties: false, required: areas,
  properties: Object.fromEntries(areas.map(key => [key, { type: 'string', enum: statuses }])),
};

export function inspectOutfit(value) {
  if (areas.some(key => !statuses.includes(value?.[key])))
    throw agentError('INVALID_REVIEW', '优化模型没有完整返回服饰对比结果。', 502);
  const visible = areas.filter(key => value[key] !== '不可见');
  return { visible, mismatches: visible.filter(key => value[key] === '不符') };
}

export function preferOutfit(current, best) {
  if (!best.mismatches.length && current.mismatches.length) return false;
  // Cropping away a mismatched garment is not evidence that it was fixed.
  const fixes = (candidate, other) => candidate.mismatches.length < other.mismatches.length &&
    candidate.mismatches.every(key => other.mismatches.includes(key)) &&
    other.mismatches.every(key => candidate.visible.includes(key));
  if (fixes(current, best)) return true;
  if (fixes(best, current)) return false;
  if (best.mismatches.length && !current.mismatches.length) return false;
}

export function outfitCorrection({ mismatches }) {
  if (!mismatches.length) return null;
  const parts = mismatches.map(key => details[key]).join('、');
  return { focus: '主角服饰', detail: `逐项对照设定图复现主角的${parts}，仅呈现原构图中可见的部分。` };
}

export function safeOutfitNote({ focus, detail }) {
  if (focus !== '主角服饰') return !mentionsOutfit(detail);
  const mismatches = areas.filter(key => detail.includes(details[key]));
  return outfitCorrection({ mismatches })?.detail === detail;
}
