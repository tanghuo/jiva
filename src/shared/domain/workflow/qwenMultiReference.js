import { configuredComfyuiWorkflow, isOptionalComfyReference } from '../comfyui.js';
import { workflowNode, output } from './examples.js';

export const qwenReferenceName = 'Qwen_Image_2.1_多图参考_LoRA_INT8_FP8';
export const qwenReferencePath = qwenReferenceName + '.json';

export function qwenReferenceMapping(loaded) {
  const { workflow, outputNodeId, prompt } = loaded;
  const graph = configuredComfyuiWorkflow({ workflow, outputNodeId, prompt });
  const encoders = Object.values(graph).filter((node) => node.class_type === 'TextEncodeQwenImage21');
  const encoder = encoders[0];
  if (encoders.length !== 1 || encoder.inputs.prompt?.[0] !== prompt.nodeId || graph[outputNodeId].class_type !== 'SaveImage') {
    throw new Error('这张 ComfyUI 图的提示词或保存节点已更改，请在图片生成节点中检查映射。');
  }
  const imageInputs = Array.from({ length: 6 }, (_, index) => {
    const link = encoder.inputs[`images.image_${index + 1}`];
    const node = graph[link?.[0]];
    if (link?.[1] !== 0 || typeof node?.inputs.image !== 'string' || (index ? !isOptionalComfyReference(node) : node.class_type !== 'LoadImage')) {
      throw new Error(`无法识别 ComfyUI 图的第 ${index + 1} 个参考图入口，请检查原图连线。`);
    }
    return { nodeId: String(link[0]), input: 'image' };
  });
  return { workflowName: loaded.path, workflow, outputNodeId, prompt, imageInputs };
}

export function qwenReferenceDefinition(loaded) {
  const nodes = [
    workflowNode('references', 'element', { source: 'runtime', parameter: 'images', valueType: 'list<image>', required: true, allowEmpty: false, maxItems: 6 }, {}, { x: 0, y: 0 }),
    workflowNode('instructions', 'element', { source: 'runtime', parameter: 'prompt', valueType: 'text', required: true }, {}, { x: 0, y: 180 }),
    workflowNode('generate', 'image.generate', { adapterId: 'comfyui', adapterConfig: { ...qwenReferenceMapping(loaded), promptMode: 'input' } }, { images: output('references'), prompt: output('instructions') }, { x: 280, y: 50 }),
    workflowNode('review', 'review', { valueType: 'list<image>' }, { value: output('generate') }, { x: 560, y: 50 }),
    workflowNode('save', 'library.save', { valueType: 'list<image>', tags: ['工作流'], source: '工作流产物' }, { value: output('review') }, { x: 840, y: 50 }),
  ];
  const names = ['参考图（按图 1–6 排列）', '修改要求（可引用 <image1>、<image2> 等）', 'Qwen 多图参考生成', '挑选要保存的图片', '存进资料库'];
  nodes.forEach((node, index) => { node.name = names[index]; });
  return { schemaVersion: 1, nodes, outputs: {}, resultSteps: ['generate'] };
}
