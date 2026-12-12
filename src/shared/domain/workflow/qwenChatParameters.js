import { configuredComfyuiWorkflow } from '../comfyui.js';
import { agentError } from '../agentWorkbench/contracts.js';

const controls = {
  KSampler: { steps: '步数', cfg: '提示词强度（CFG）', denoise: '降噪强度', sampler_name: '采样器', scheduler: '调度器', seed: '种子' },
  TextEncodeQwenImage21: { resolution: '参考图分辨率', negative_prompt: '负面提示词' },
  LoraLoaderModelOnly: { lora_name: 'LoRA 模型', strength_model: 'LoRA 强度' },
  UNETLoader: { unet_name: '扩散模型' }, CLIPLoader: { clip_name: '文本编码器' }, VAELoader: { vae_name: 'VAE' },
};
const invalid = message => agentError('INVALID_QWEN_PARAMETERS', message);

export function qwenParameterSchema(loaded) {
  const graph = configuredComfyuiWorkflow(loaded);
  const fields = [];
  for (const field of loaded.fields) {
    const node = graph[field.nodeId], type = node?.class_type;
    const label = controls[type]?.[field.input];
    if (typeof label !== 'string') continue;
    const key = type + ':' + field.nodeId + ':' + field.input;
    const group = type === 'KSampler' ? '采样' : type === 'TextEncodeQwenImage21' ? '参考图与提示词' : type === 'LoraLoaderModelOnly' ? 'LoRA #' + field.nodeId : '模型';
    if (field.input === 'seed') fields.push({ key: key + 'Mode', nodeId: field.nodeId, seedMode: true, group, label: '种子模式', type: 'COMBO', options: ['fixed', 'randomize'], value: node._meta?.seedControls?.seed?.mode || 'fixed' });
    fields.push({ ...field, key, group, label, ...(field.input === 'seed' && { max: Math.min(field.max ?? Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) }) });
  }
  const encoder = Object.entries(graph).find(([, node]) => node.class_type === 'TextEncodeQwenImage21');
  if (!encoder || !loaded.qwenOutputSizes?.length) return { fields };
  const [nodeId, node] = encoder, inputs = node.inputs;
  const source = Object.entries(graph).find(([, n]) => n.class_type === 'ComfySwitchNode' && n.inputs.on_false?.[0] === nodeId && n.inputs.on_false[1] === 2 && typeof n.inputs.switch === 'boolean');
  const latent = source && graph[source[1].inputs.on_true?.[0]]?.inputs;
  const mode = inputs.output_size;
  const current = source?.[1].inputs.switch && latent ? `${latent.width} × ${latent.height}`
    : inputs['output_size.size'] || (inputs['output_size.width'] ? `${inputs['output_size.width']} × ${inputs['output_size.height']}` : mode);
  return { fields, size: { nodeId, switchId: source?.[0], current, modes: loaded.qwenOutputSizes } };
}

// Only the scalar edits travel with a turn. Node types, connections and URLs come from the saved workflow.
export function normalizeQwenParameters(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 64 || JSON.stringify(value).length > 24000) throw invalid('生图参数格式无效');
  const normalized = {};
  for (const key of Object.keys(value).sort()) {
    const v = value[key];
    if (key === 'size') {
      if (!v || typeof v.mode !== 'string' || !v.mode || Array.isArray(v) || !Object.keys(v).every(k => ['mode', 'preset', 'width', 'height'].includes(k))
          || v.preset !== undefined && typeof v.preset !== 'string' || ['width', 'height'].some(k => v[k] !== undefined && !Number.isSafeInteger(v[k]))) throw invalid('输出尺寸格式无效');
      normalized.size = Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
      continue;
    }
    const parts = /^([\w-]+):([\w.:-]+):(\w+)$/.exec(key);
    if (!parts || !Object.hasOwn(controls, parts[1])) throw invalid('生图参数字段无效');
    const [, type, , input] = parts;
    if (type === 'KSampler' && input === 'seedMode') {
      if (!['fixed', 'randomize'].includes(v)) throw invalid('种子模式无效');
    } else if (!Object.hasOwn(controls[type], input) || !(typeof v === 'string' || Number.isFinite(v))) throw invalid('生图参数字段无效');
    normalized[key] = v;
  }
  return normalized;
}

export function validateQwenParameters(schema, edits) {
  for (const [key, value] of Object.entries(edits)) {
    if (key === 'size') {
      const mode = schema.size?.modes.find(m => m.name === value.mode);
      if (!mode) throw invalid('当前工作流没有这个输出画幅');
      const expected = mode.sizes ? ['mode', 'preset'] : mode.width ? ['mode', 'width', 'height'] : ['mode'];
      if (Object.keys(value).length !== expected.length || !expected.every(k => Object.hasOwn(value, k))) throw invalid('请重新选择输出尺寸');
      if (mode.sizes && !mode.sizes.includes(value.preset)) throw invalid('所选分辨率与画幅不匹配');
      if (mode.width) for (const k of ['width', 'height']) {
        const { min, max, step } = mode[k];
        if (!Number.isSafeInteger(value[k]) || value[k] < min || value[k] > max || (value[k] - min) % step) throw invalid(`输出宽高须在 ${min}–${max} 以内，步长为 ${step}`);
      }
      continue;
    }
    const f = schema.fields.find(field => field.key === key);
    if (!f) throw invalid('工作流中的参数已变化，请恢复默认并重新设置');
    const valid = f.type === 'COMBO' ? f.options.includes(value) : f.type === 'STRING' ? typeof value === 'string' && value.length <= 12000
      : Number.isFinite(value) && (f.type !== 'INT' || Number.isSafeInteger(value)) && !(value < f.min || value > f.max);
    if (!valid) throw invalid(`请检查「${f.label}」的值`);
  }
}

export function applyQwenParameters(loaded, edits) {
  if (!edits || !Object.keys(edits).length) return loaded;
  const schema = qwenParameterSchema(loaded);
  validateQwenParameters(schema, edits);
  const workflow = structuredClone(loaded.workflow);
  if (edits.size) {
    const { nodeId, switchId } = schema.size, inputs = workflow[nodeId].inputs;
    for (const k of Object.keys(inputs)) if (k.startsWith('output_size.')) delete inputs[k];
    inputs.output_size = edits.size.mode;
    if (edits.size.preset !== undefined) inputs['output_size.size'] = edits.size.preset;
    if (edits.size.width !== undefined) { inputs['output_size.width'] = edits.size.width; inputs['output_size.height'] = edits.size.height; }
    if (switchId) workflow[switchId].inputs.switch = false;
  }
  for (const field of schema.fields) {
    if (!Object.hasOwn(edits, field.key)) continue;
    if (!field.seedMode) workflow[field.nodeId].inputs[field.input] = edits[field.key];
    else {
      const node = workflow[field.nodeId];
      node._meta ||= {}; node._meta.seedControls ||= {};
      node._meta.seedControls.seed = { ...node._meta.seedControls.seed, mode: edits[field.key] };
    }
  }
  return { ...loaded, workflow };
}
