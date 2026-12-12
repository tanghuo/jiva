import { Cable, Image, Workflow, Sparkles, SquareTerminal } from 'lucide-react';

const icons = { 'codex-cli': SquareTerminal, 'grok-build': Sparkles, 'codex-direct': Cable, 'comfyui-qwen': Workflow };
const shortLabels = { 'codex-cli': 'Codex', 'grok-build': 'Grok', 'codex-direct': '直连', 'comfyui-qwen': 'Qwen' };

export default function WorkbenchImageEngine({ engine, label = engine, iconOnly = false, compact = false }) {
  const Icon = icons[engine] || Image;
  return <span className="workbench-image-engine" data-engine={engine}
    role={iconOnly ? 'img' : undefined} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined}>
    <Icon size={14} aria-hidden="true" />{!iconOnly && (compact ? <>
      <span className="engine-full-name">{label}</span><span className="engine-short-name">{shortLabels[engine] || label}</span>
    </> : label)}
  </span>;
}
