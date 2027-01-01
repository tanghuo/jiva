import { Cable, ChevronDown, Image, MessagesSquare, Workflow, Sparkle, Sparkles, SquareTerminal } from 'lucide-react';
import { imageReferenceLimit } from '../../../../shared/domain/agentWorkbench/attachments.js';
import { Button } from '../../ui/Button.jsx';
import { PromptModelSelect } from './WorkbenchPromptRefiner.jsx';

const icons = { 'codex-cli': SquareTerminal, 'grok-build': Sparkles, 'codex-direct': Cable, 'antigravity-image': Sparkle, 'comfyui-qwen': Workflow };
const shortLabels = { 'codex-cli': 'Codex', 'grok-build': 'Grok', 'codex-direct': '直连', 'comfyui-qwen': 'Qwen' };

export function imageEngineOptions(engines, count, redraw = false) {
  return engines.map(({ id, label }) => {
    const limit = imageReferenceLimit(id);
    const reason = count > limit ? `最多 ${limit} 张参考图` : redraw && !count && id === 'comfyui-qwen' ? '需要参考图' : '';
    return { id, label, disabled: !!reason, reason, title: reason ? `${label} ${reason}` : label };
  });
}

export function ImageEngineSelect({ label, options, engine, onChange, disabled, compact }) {
  return <select aria-label={label} title={label} value={engine} disabled={disabled} onChange={event => onChange(event.target.value)}>
    {!options.some(option => option.id === engine) && <option disabled value={engine}>引擎不可用</option>}
    {options.map(({ id, label, disabled, title, reason }) => {
      const text = reason ? `${label}（${reason}）` : label;
      return <option key={id} value={id} disabled={disabled} title={title} label={text}>{!compact && text}</option>;
    })}
  </select>;
}

export function ImageConversationModels({ engine, options, onEngine, models, activeModel, disabled }) {
  const label = options.find(item => item.id === engine)?.label ?? engine;
  const choice = activeModel ?? models.preference.choice;
  const model = choice ?? models.defaultModel;
  const provider = models.engines.find(item => item.id === model?.engine);
  const name = model?.model || provider?.model || `${provider?.label ?? '工作台'} 默认模型`;
  return <div className="workbench-image-models">
    <label className="workbench-model-chip" title={`生图引擎 · ${label}`}>
      <WorkbenchImageEngine engine={engine} label={label} /><ChevronDown size={13} />
      <ImageEngineSelect label="生图引擎" engine={engine} options={options} onChange={onEngine} disabled={disabled} compact />
    </label>
    <label className="workbench-model-chip" title={`对话模型 · ${name}，用于优化提示词、反推和对比`}>
      <MessagesSquare size={14} /><span>{name}</span><ChevronDown size={13} />
      <PromptModelSelect label="对话模型" models={models} choice={choice} setPreference={models.preference.setPreference} disabled={disabled} />
    </label>
  </div>;
}

export function GeminiImageHint({ account, connect, busy }) {
  return <small className="workbench-muted">
    使用 Antigravity 账号额度。每次发送允许一次原生生图，最多 {imageReferenceLimit('antigravity-image')} 张参考图。
    {account?.authRequired && <>
      <Button type="button" size="sm" disabled={busy || account.loading} onClick={connect}>
        {account.connecting ? '等待浏览器授权…' : '连接 Antigravity 账号'}
      </Button>
      {account.error && <span role="alert">{account.error}</span>}
    </>}
  </small>;
}

export default function WorkbenchImageEngine({ engine, label = engine, iconOnly = false, compact = false }) {
  const Icon = icons[engine] || Image;
  return <span className="workbench-image-engine" data-engine={engine}
    role={iconOnly ? 'img' : undefined} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined}>
    <Icon size={14} aria-hidden="true" />{!iconOnly && (compact ? <>
      <span className="engine-full-name">{label}</span><span className="engine-short-name">{shortLabels[engine] || label}</span>
    </> : label)}
  </span>;
}
