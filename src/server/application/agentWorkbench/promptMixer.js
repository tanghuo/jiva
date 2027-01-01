import { mkdtemp, readFile, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { agentError, agentText } from '../../../shared/domain/agentWorkbench/contracts.js';
import { maxWorkbenchAttachments } from '../../../shared/domain/agentWorkbench/attachments.js';
import { defaultMixerChoices, mixerGuidance, normalizeMixerChoices, promptRuleLimit, starterPromptPool, storyGuidance, validMixerChoices, validPromptPhrases } from '../../../shared/domain/agentWorkbench/promptMixer.js';
import { callRestrictedGrok, codexStructured } from '../executorsPort.js';
import { reversePrompt } from './reversePrompt.js';

const list = { type: 'array', items: { type: 'string' } };
const poolSchema = { type: 'object', properties: { moments: list, cameras: list }, required: ['moments', 'cameras'], additionalProperties: false };
const string = { type: 'string' };
const storySchema = { type: 'object', properties: { title: string, story: string, prompt: string }, required: ['title', 'story', 'prompt'], additionalProperties: false };
const refineSchema = { type: 'object', properties: { prompt: string, rationale: string }, required: ['prompt', 'rationale'], additionalProperties: false };

export function defaultPromptModel(config, selection) {
  const engine = selection?.engine ?? (config.chat?.engine === 'grok-build' ? 'grok-build' : 'codex-cli');
  const configured = engine === 'grok-build' ? config.chat?.grokBuild?.model || 'grok-4.6' : config.codexCli?.model || '';
  return { engine, model: selection?.model || configured };
}

export function promptModelSelection(value) {
  if (!['codex-cli', 'grok-build'].includes(value?.engine) || typeof value.model !== 'string' ||
    value.model.length > 120 || /[\r\n\0]/.test(value.model) || value.model !== value.model.trim())
    throw agentError('INVALID_MODEL', '请选择有效的优化模型。');
  return { engine: value.engine, model: value.model };
}

function refinementBrief(draft, referenceCount, direction) {
  return [
    '你是为摄影、插画和平面设计做审稿的美术指导。读懂原稿要观众先看到什么、感受到什么，再交付一条可以直接生图的提示词。',
    '保留原稿的主体、数量、关系、指定媒介、比例、排除项及画面中必须逐字出现的文字。沿用原稿语言，除非作者明确要求另一种语言。',
    direction
      ? `作者指定的优化方向（JSON 字符串）\n${JSON.stringify(direction)}\n本次只按这个方向修改相关表述，保留其余画面设定。优化理由要指出哪一处具体改动实现了这个方向。`
      : '自动判断优化方向，只补最影响这张图的一到三处可见决策。摄影可用光源方向和阴影交代体积，插画可用形状、线条和色块组织层次，海报可用留白和字级安排阅读顺序。按题材选用，保持视觉逻辑一致。',
    '在本次修改范围内，把抽象形容词落到画面上，省去泛用画质标签、无依据的器材参数和擅自添加的剧情。原稿已经达到目标时可以原样返回。',
    referenceCount ? `附有 ${referenceCount} 张参考图，顺序与原稿图号一致。按作者指定的分工分别取用各图的角色、姿势、风格或构图，只引用确实可见且与任务有关的特征。` : '本次没有附图，请以文字为依据。',
    '局部改图时，只描述指定改动及衔接所需的细节，其余部分沿用原图。例如只要换外套颜色，就保留原有衣褶和受光关系。',
    '提交前核对原稿中的硬性要求，删去与它们冲突的补充。只返回 JSON。prompt 仅放成品提示词。rationale 用中文一两句指出这次最重要的具体取舍，以及观众会看到什么效果。若保留原句，说明它已交代清楚什么。',
    `原稿（JSON 字符串）\n${JSON.stringify(draft)}`,
  ].join('\n');
}

function settings(input) {
  const { choices = defaultMixerChoices, rules = '' } = input || {};
  if (!validMixerChoices(choices) || typeof rules !== 'string' || rules.length > promptRuleLimit)
    throw agentError('INVALID_RULES', `创作选项或额外要求无效，要求最多 ${promptRuleLimit} 字。`);
  return { choices: normalizeMixerChoices(choices), rules: rules.trim() };
}

function promptReferences(references = []) {
  if (!Array.isArray(references) || references.length > maxWorkbenchAttachments ||
    references.some(value => typeof value !== 'string' || !value.length || value.length > 700000 || !/^[A-Za-z0-9+/]+=*$/.test(value)))
    throw agentError('INVALID_REFERENCES', '参考图无法读取，请重新选择。');
  return references;
}

const groupKey = ({ choices, rules }) => JSON.stringify([choices, rules]);
const fingerprint = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const reverseEntry = (prompt, rules, referenceCount) => ({ choices: defaultMixerChoices, rules, prompt, referenceCount, source: 'reverse' });
function uniquePhrases(values) {
  return [...new Set(values.map(value => value.trim().replace(/[。；，]+$/u, '')))].filter(Boolean);
}
export function createPromptMixer({ dataDir, cwd, executionConfig, refinementConfig, library, getRefinementDefault }) {
  const file = path.join(dataDir, 'image-prompt-pool.json');
  let imported;
  async function importLegacy() {
    if (library.hasLegacy()) return;
    let saved, info;
    try { [saved, info] = await Promise.all([readFile(file, 'utf8').then(JSON.parse), stat(file)]); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (!validPromptPhrases(saved?.moments) || !validPromptPhrases(saved?.cameras))
      throw agentError('INVALID_POOL', '旧版素材文件无法读取。', 422);
    const options = settings(saved);
    if (!saved.choices && options.rules === starterPromptPool.rules) options.rules = '';
    library.add('pool', { ...options, moments: saved.moments, cameras: saved.cameras }, groupKey(options), { legacy: true, time: Math.trunc(info.mtimeMs) });
  }
  function loadLegacy() {
    imported ??= importLegacy().catch(error => {
      if (error instanceof SyntaxError || ['INVALID_POOL', 'INVALID_RULES'].includes(error.code))
        return agentError('INVALID_POOL', '旧版素材文件无法读取，可重新生成一批素材。', 422);
      imported = null; throw error;
    });
    return imported;
  }
  function accumulated(pool) {
    const batches = library.poolGroup(groupKey(pool));
    return { choices: pool.choices, rules: pool.rules, moments: uniquePhrases(batches.flatMap(item => item.moments)),
      cameras: uniquePhrases(batches.flatMap(item => item.cameras)) };
  }
  async function run(prompt, schema, signal, workspace = cwd, images = [], selection) {
    const config = selection?.engine === 'codex-cli' ? refinementConfig() : executionConfig();
    const { engine, model } = selection ?? defaultPromptModel(config);
    signal.throwIfAborted();
    const result = engine === 'grok-build'
      ? await callRestrictedGrok({ settings: { ...config.chat?.grokBuild, model } }, { prompt, images, signal, workspace, onRequest() {} })
      : await codexStructured({ prompt, images, signal, config, cwd: workspace, schema, model: model || undefined });
    signal.throwIfAborted();
    try { return JSON.parse(result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
    catch { throw agentError('INVALID_RESULT', 'AI 返回的格式无法读取，请重试。', 502); }
  }
  async function runWithReferences(prompt, schema, references, signal, selection) {
    if (!references.length) return run(prompt, schema, signal, cwd, [], selection);
    const workspace = await mkdtemp(path.join(cwd, 'prompt-references-'));
    try {
      const images = [];
      for (const [index, encoded] of references.entries()) {
        signal.throwIfAborted();
        const target = path.join(workspace, `reference-${index + 1}.jpg`);
        const bytes = Buffer.from(encoded, 'base64');
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw agentError('INVALID_REFERENCES', '参考图格式有误。');
        try { await sharp(bytes, { limitInputPixels: 768 * 768 }).jpeg({ quality: 90 }).toFile(target); }
        catch { throw agentError('INVALID_REFERENCES', '参考图无法解码，请重新选择。'); }
        images.push(target);
      }
      return await run(prompt, schema, signal, workspace, images, selection);
    } finally { await rm(workspace, { recursive: true, force: true, maxRetries: 3 }); }
  }
  function selectModel(value) {
    return defaultPromptModel(executionConfig(), value === undefined ? getRefinementDefault() : promptModelSelection(value));
  }
  return {
    selectModel,
    withSavedPrompts(turns, runs) {
      if (!runs?.length) return turns;
      const byKey = new Map(runs.map(run => [run.key, run]));
      const hashes = new Map();
      for (const turn of turns) {
        const run = byKey.get(turn.input.iteration?.key);
        if (run) hashes.set(turn.id, fingerprint(reverseEntry(turn.input.text, run.rules, run.artifactIds.length)));
      }
      if (!hashes.size) return turns;
      const saved = library.savedFingerprints([...hashes.values()]);
      return turns.map(turn => saved.has(hashes.get(turn.id)) ? { ...turn, promptSaved: true } : turn);
    },
    compare: (input, signal) => reversePrompt(runWithReferences, input, signal),
    async reverse(input, signal) {
      const { rules } = settings(input);
      const referenceCount = input?.referenceCount ?? promptReferences(input?.references).length;
      const [target] = promptReferences([input?.target]);
      if (!Number.isInteger(referenceCount) || referenceCount < 0 || referenceCount > maxWorkbenchAttachments)
        throw agentError('INVALID_REFERENCES', '角色参考图数量无效。');
      return reversePrompt(runWithReferences, { referenceCount, target, rules, qwen: input.qwen === true, selection: selectModel(input.selection) }, signal);
    },
    async read() {
      const legacyError = await loadLegacy();
      const latest = library.latestPool();
      if (!latest && legacyError) throw legacyError;
      return latest ? accumulated(latest) : starterPromptPool;
    },
    async entries(params) {
      await loadLegacy();
      const kind = params.get('kind') || '', query = (params.get('q') || '').trim();
      const before = Number(params.get('before') ?? Number.MAX_SAFE_INTEGER);
      if (!['', 'pool', 'story', 'quick'].includes(kind) || !Number.isSafeInteger(before) || before < 0 || query.length > 120)
        throw agentError('INVALID_LIBRARY_QUERY', '素材库筛选条件无效。');
      return library.page(kind, query, before);
    },
    async saveQuick(input) {
      const options = settings(input);
      const { prompt, referenceCount = 0 } = input;
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4800 || !Number.isInteger(referenceCount) || referenceCount < 0 || referenceCount > maxWorkbenchAttachments)
        throw agentError('INVALID_PROMPT', '拼接提示词或参考图数量无效。');
      const data = input.source === 'reverse' ? reverseEntry(prompt.trim(), options.rules, referenceCount)
        : { ...options, prompt: prompt.trim(), referenceCount };
      library.add('quick', data, groupKey(data), { fingerprint: fingerprint(data) });
      return { saved: true };
    },
    async pool(input, signal) {
      const { choices, rules } = settings(input);
      await loadLegacy();
      const prior = accumulated({ choices, rules }).moments.slice(0, 12);
      const prompt = `编写可以自由组合的中文插画素材。moments 写 8 个不同的定格瞬间，每个都写出地点、道具和人物可见的动作，让人能从动作猜到刚才发生了什么。省略人物姓名和固定外貌。cameras 写 4 个符合镜头偏好的取景短句，每条都能搭配任一情境。各条结尾省略标点。仅返回含 moments、cameras 两个字符串数组的 JSON 对象。\n${mixerGuidance(choices, rules)}\n请补充不同于这些已有情境的新素材：${JSON.stringify(prior)}`;
      const value = await run(prompt, poolSchema, signal);
      if (!validPromptPhrases(value?.moments) || !validPromptPhrases(value?.cameras))
        throw agentError('INVALID_POOL', 'Agent 返回的素材格式有误，请重试。', 502);
      const pool = { rules, choices, moments: value.moments, cameras: value.cameras };
      signal.throwIfAborted();
      library.add('pool', pool, groupKey(pool));
      return accumulated(pool);
    },
    async refine(input, signal) {
      const draft = agentText(input?.draft);
      const { direction = '' } = input;
      if (typeof direction !== 'string' || direction.length > promptRuleLimit)
        throw agentError('INVALID_DIRECTION', `优化方向须为文字，最多 ${promptRuleLimit} 字。`);
      const references = promptReferences(input.references);
      const selection = selectModel(input.selection);
      const result = await runWithReferences(refinementBrief(draft, references.length, direction.trim()), refineSchema, references, signal, selection);
      if (typeof result?.prompt !== 'string' || !result.prompt.trim() || result.prompt.length > 12000 ||
        typeof result.rationale !== 'string' || !result.rationale.trim() || result.rationale.length > 1200)
        throw agentError('INVALID_REFINEMENT', 'AI 没有返回完整的提示词和优化理由，请重试。', 502);
      return { prompt: result.prompt.trim(), rationale: result.rationale.trim(), selection };
    },
    async story(input, signal) {
      const { choices, rules } = settings(input);
      const references = promptReferences(input?.references);
      const { recent = [] } = input || {};
      if (!Array.isArray(recent) || recent.length > 8 || recent.some(text => typeof text !== 'string' || text.length > 500))
        throw agentError('INVALID_HISTORY', '最近故事过长，请重试。');
      const prompt = [storyGuidance(choices, rules, references.length),
        recent.length && `下面是本对话最近的构思，换一个事件、场景或人物关系：\n${JSON.stringify(recent)}`,
        '仅返回 JSON。title 为短标题，story 用二到四句写出故事，prompt 是能直接交给生图模型的单幅插画提示词。'].filter(Boolean).join('\n');
      const result = await runWithReferences(prompt, storySchema, references, signal);
      for (const [key, max] of Object.entries({ title: 120, story: 1600, prompt: 4800 })) {
        if (typeof result?.[key] !== 'string' || !result[key].trim() || result[key].length > max)
          throw agentError('INVALID_STORY', 'AI 没有返回完整的故事与提示词，请重试。', 502);
      }
      const story = { title: result.title.trim(), story: result.story.trim(), prompt: result.prompt.trim() };
      signal.throwIfAborted();
      library.add('story', { choices, rules, ...story, referenceCount: references.length }, groupKey({ choices, rules }));
      return story;
    },
  };
}
