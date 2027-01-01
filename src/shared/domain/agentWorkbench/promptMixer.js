import { extraMoments, visualChoices } from './illustrationPresets.js';

export const promptRuleLimit = 1600;
export const maxImageIterations = 10;
export const mixerChoices = {
  genre: { label: '题材边界', items: { life: '现实日常', absurd: '荒诞幽默', drama: '写实电影', open: '奇幻与科幻', mystery: '悬疑推理', travel: '旅行见闻', stage: '舞台幕后', sport: '运动竞技' } },
  outfit: { label: '服装策略', items: { original: '保留原服装', role: '随场景换装', creative: '创意换装' } },
  framing: { label: '镜头距离', items: { subject: '人物主体', full: '全身展示', expression: '表情与互动', close: '局部特写', medium: '半身中景', wide: '环境远景' } },
};
export const defaultMixerChoices = { genre: 'life', outfit: 'original', framing: 'subject', style: 'auto', angle: 'auto', lens: 'auto', composition: 'auto', light: 'auto', palette: 'auto' };
export function validMixerChoices(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(mixerChoices).every(([key, group]) => typeof value[key] === 'string' && Object.hasOwn(group.items, value[key]))
    && Object.entries(visualChoices).every(([key, group]) => value[key] === undefined || (typeof value[key] === 'string' && Object.hasOwn(group.items, value[key])));
}
export function normalizeMixerChoices(value) {
  return Object.fromEntries(Object.entries(defaultMixerChoices).map(([key, fallback]) => [key, value?.[key] ?? fallback]));
}
const genreDirections = { life: '从真实生活中取材，自由构思', absurd: '在可信的日常生活中制造荒诞幽默', drama: '以写实电影的方式表现人物选择与冲突', open: '自由设定世界，允许奇幻或科幻', mystery: '让一个可见线索引出悬疑与发现', travel: '用旅途中的相遇和地方细节推动故事', stage: '捕捉舞台演出或后台协作中的转折', sport: '表现训练或比赛中的选择和身体动作' };
const outfitDirections = { original: '保留人物原有服装、配色与辨识特征', role: '根据身份、职业和场景搭配服装，保留人物辨识特征', creative: '围绕事件设计创意服装，保留人物辨识特征' };
const frameDirections = { subject: '人物主体优先，选择近景、中景或全身中景', full: '全身展示优先，从头到脚完整入镜', expression: '表情与互动优先，突出视线、神情和回应动作', close: '以特写聚焦一个能讲清事件的面部或手部细节', medium: '用半身中景交代人物上半身及手边动作', wide: '用环境远景交代人物与场所的尺度关系' };
function visualDirections(choices) {
  return Object.entries(visualChoices).map(([key, group]) => group.items[choices[key] || 'auto'][1]).filter(Boolean);
}
export function mixerGuidance(choices, extra = '') {
  return ['单幅插画', genreDirections[choices.genre], outfitDirections[choices.outfit], frameDirections[choices.framing], ...visualDirections(choices), extra.trim()].filter(Boolean).join('。');
}
export const storyBrief = '为一幅插画原创一个微型故事。让角色有一个具体目的，遇到一个变化，再用一个动作作出回应。选出故事里最值得画的瞬间。生图提示词用独立成段的中文写清人物、可见动作、场景、服装、光线和构图，让画师只读这一段就能画。';
export function storyGuidance(choices, rules, count) {
  const casting = count ? `按顺序阅读附带的 ${count} 张人物设定图，为这次故事挑选一位主角，剧情需要时可再选一位互动角色。提示词中标明每位角色的参考图序号和可见辨识特征，服装遵循所选策略。` : '自行设定人物，在提示词中写出其辨识特征。';
  return [storyBrief, casting, mixerGuidance(choices, rules)].join('\n');
}
export const starterPromptPool = {
  rules: '单幅插画，人物的服装和配色保持一致。',
  moments: [
    '在收摊前的旧书摊抽出一张明信片，迎着夕光辨认背面褪色的字',
    '在雨棚下伸手试雨，另一只手把刚买的花往怀里拢了拢',
    '在快打烊的面包店踮脚指向最后一块点心，玻璃柜上叠着两只手的倒影',
    '在晒衣场接住被风吹走的床单，隔着半透明的白布看见对面也伸来一只手',
    '在清晨的渡口蹲下来，用车票的硬纸边替一艘搁浅的玩具船拨开水草',
    '在自助洗衣店的折衣桌上把一只红袜子举到眼前，身后一排浅色衬衫都染上了粉红',
  ],
  cameras: ['平视中景，让手部动作和表情同时入镜', '从人物侧前方取中景，背景微微虚化', '略低机位的全身中景，借前景边缘框住人物', '三分构图，把人物视线所及的空间留在画面一侧'],
};
const builtInMoments = {
  life: starterPromptPool.moments,
  absurd: ['站在失物招领台前，试图从一排一模一样的雨伞中认出自己的那把', '在自助照相亭掀开帘子，发现先前一直端坐在里面的是一只鸽子', '在街头画展扶正一幅斜画，身旁整排观众跟着把头歪向另一边'],
  drama: ['在搬空的出租屋里，蹲下揭起门框上最后一段身高刻度', '在末班车合门前，把刚买的车票塞回送行人手中', '在旧戏院拆除前，独自坐到第一排，把一束花放在身旁空着的座位上'],
  open: ['在月面候车亭打开保温杯，一小团茶水带着倒映的地球飘出杯口', '在修伞摊替一朵漏雨的云补洞，手边的针线篮已经积了一汪水', '在星际失物处掀开绒布，一颗迷你行星正让桌上的回形针绕着它转'],
};
const builtInCameras = {
  subject: starterPromptPool.cameras,
  full: ['从头到脚完整入镜，以地面投影交代站位', '纵向全身构图，脚下留出少量空间', '平视全身镜头，轮廓与背景清晰分开'],
  expression: ['从视线的另一端取景，焦点落在眼睛和手上', '肩部以上近景，捕捉察觉变化时的神情', '侧面近景，同时交代视线与对方的反应'],
  close: ['极近特写，只留下指尖和关键道具', '让眼睛和脸颊细小的变化占满画面', '用浅景深突出衣褶或触碰处的细节'],
  medium: ['腰部以上中景，把动作和神情放在同一画幅', '从桌沿高度拍半身，让前臂形成自然的动作线', '平视半身中景，保留手边物件与侧面轮廓'],
  wide: ['以远景交代空间尺度，人物动作形成清晰剪影', '在开阔的横幅中保留人物与目的地之间的距离', '从远处取景，用重复的环境元素衬出人物位置'],
};
export function poolForChoices(saved, choices) {
  const sameGenre = saved.choices?.genre === choices.genre;
  const sameFraming = saved.choices?.framing === choices.framing;
  return {
    moments: sameGenre ? saved.moments : [...(builtInMoments[choices.genre] || []), ...extraMoments[choices.genre]],
    cameras: sameFraming ? saved.cameras : builtInCameras[choices.framing],
    choices: sameFraming ? saved.choices : undefined,
  };
}

export function validPromptPhrases(list) {
  return Array.isArray(list) && list.length > 0 && list.length <= 24
    && list.every(text => typeof text === 'string' && text.replace(/[\s。；，]+/gu, '') && text.length <= 300);
}

export function drawImagePrompt({ rules = '', moments, cameras, choices: poolChoices }, referenceCount, choices = defaultMixerChoices, recent = []) {
  const index = length => Math.floor(Math.random() * length);
  const unused = moments.filter(moment => !recent.some(text => text.includes(moment)));
  const candidates = unused.length ? unused : moments;
  const subject = referenceCount > 1 ? `本张画面只选参考图 ${index(referenceCount) + 1} 中的人物作为主角。`
    : referenceCount === 1 ? '以参考图中的人物为主角。' : '';
  const fixedCamera = (choices.angle || 'auto') !== 'auto' || (choices.composition || 'auto') !== 'auto';
  const matchedCamera = poolChoices?.angle === choices.angle && poolChoices?.composition === choices.composition;
  const camera = fixedCamera && !matchedCamera ? frameDirections[choices.framing] : cameras[index(cameras.length)];
  return [subject, candidates[index(candidates.length)], camera, outfitDirections[choices.outfit], ...visualDirections(choices), rules]
    .map(part => part.trim().replace(/[。；;，,]+$/u, '')).filter(Boolean).join('。') + '。';
}
