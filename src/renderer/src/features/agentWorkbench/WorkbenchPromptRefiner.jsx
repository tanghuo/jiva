import { useState, useSyncExternalStore } from 'react';
import { WandSparkles } from 'lucide-react';
import { Button } from '../../ui/Button.jsx';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { openSettings } from '../../openSettings.js';
import { promptRefinerOptions } from './useWorkbenchModels.js';
import { referenceOrder } from './workbenchPromptMixerState.js';
import { promptRuleLimit } from '../../../../shared/domain/agentWorkbench/promptMixer.js';

const preferenceKey = 'workbenchPromptRefinerModel';
const modelKey = (engine, model) => JSON.stringify({ engine, model });
const directions = [
  ['自然抓拍感', '通过人物的重心、视线和手部动作表现自然抓拍感，沿用原有场景与事件。'],
  ['构图与景别', '理清主体位置、取景范围和前后景关系，让观众一眼看到主体。'],
  ['光线与氛围', '围绕已有光源写清光从哪里来、落在哪里，以及明暗或色温怎样表现原有氛围。'],
  ['贴合参考图', '写清各张参考图负责的特征，突出原稿要求保留的人物、服装或构图。'],
  ['精简去重', '合并重复描述，保留具体要求，只精简措辞，不新增画面元素。'],
];

export function readRefinerPreference() {
  try {
    const choice = JSON.parse(localStorage.getItem(preferenceKey));
    if (choice && ['codex-cli', 'grok-build'].includes(choice.engine) && typeof choice.model === 'string')
      return choice;
  } catch { /* Storage can be unavailable. */ }
  return null;
}

export function useRefinerPreference(models) {
  const [preference, setPreference] = useState(readRefinerPreference);
  const choice = models?.engines.some(({ id }) => id === preference?.engine) ? preference : null;
  function remember(next) {
    setPreference(next);
    try {
      if (next) localStorage.setItem(preferenceKey, modelKey(next.engine, next.model));
      else localStorage.removeItem(preferenceKey);
    } catch { /* Keep the choice for this view. */ }
  }
  return { choice, setPreference: remember };
}

const defaultModelLabel = models => models.defaultModel?.model || (models.defaultModel?.engine === 'codex-cli' ? 'Codex 默认模型' : '工作台配置');
const engineDefaultLabel = engine => engine.label + ' 默认模型';

export function PromptModelSelect({ models, choice, setPreference, label, disabled, showSettings = false }) {
  function selectModel(event) {
    const value = event.target.value;
    if (value === 'settings') { openSettings('workbench'); return; }
    setPreference(value ? JSON.parse(value) : null);
  }
  return <select aria-label={label} disabled={disabled} value={choice ? modelKey(choice.engine, choice.model) : ''} onChange={selectModel}>
    <option value="">默认 · {defaultModelLabel(models)}</option>
    {models.engines.map(engine => {
      const listed = models.catalog[engine.id]?.models;
      const options = promptRefinerOptions(engine.id, listed);
      if (engine.model && !options.has(engine.model)) options.set(engine.model, engine.model);
      if (choice?.engine === engine.id && !options.has(choice.model)) options.set(choice.model, choice.model || engineDefaultLabel(engine));
      if (!listed?.length && !engine.model) options.set('', engineDefaultLabel(engine));
      return <optgroup key={engine.id} label={engine.label}>{Array.from(options, ([id, name]) =>
        <option key={id} value={modelKey(engine.id, id)}>{name}</option>)}</optgroup>;
    })}
    {showSettings && <option value="settings">设置默认优化模型…</option>}
  </select>;
}

export default function WorkbenchPromptRefiner({ models, choice, setPreference, memory, draft, references, textarea, setText, disabled }) {
  const [viewing, setViewing] = useState(null);
  const { refinement: review, refinementFocus, customDirection } = useSyncExternalStore(memory.subscribe, memory.getSnapshot);
  const direction = refinementFocus === 'custom' ? (customDirection.trim() || null) : refinementFocus;
  const canRefine = !disabled && Boolean(draft.trim()) && direction !== null;
  function refine() {
    if (!canRefine) return;
    const selection = choice || models.defaultModel;
    const label = selection?.model || (choice ? engineDefaultLabel(models.engines.find(item => item.id === choice.engine) ?? { label: choice.engine }) : defaultModelLabel(models));
    setViewing(null);
    void memory.refine(draft, references, choice ?? undefined, label, direction);
  }
  const changed = review && (review.draft !== draft || review.order !== referenceOrder(references)
    || review.direction !== direction);
  const pending = review?.status === 'running';
  function discard() {
    setViewing(null);
    memory.clearRefinement();
  }
  function apply() {
    const node = textarea.current;
    if (disabled || changed || !review?.result || !node || node.disabled || node.value !== review.draft) return;
    setText(review.result.prompt);
    discard();
    requestAnimationFrame(() => { if (node.isConnected) node.focus(); });
  }
  const failedCatalogs = models.engines.filter(engine => models.catalog[engine.id]?.error);
  return <>
    <label className="prompt-refine-option">优化方向
      <select aria-label="优化方向" value={refinementFocus} onChange={event => memory.update({ refinementFocus: event.target.value })}>
        <option value="">自动判断</option>
        {directions.map(([label, instruction]) => <option key={label} value={instruction}>{label}</option>)}
        <option value="custom">自定义方向</option>
      </select>
    </label>
    <label className="prompt-refine-option">优化模型
      <PromptModelSelect label="优化模型" models={models} choice={choice} setPreference={setPreference} disabled={disabled} showSettings />
    </label>
    {failedCatalogs.length > 0 && <Button size="sm" variant="ghost" title={failedCatalogs.map(engine => engine.label + ' · ' + models.catalog[engine.id].error).join('\n')}
      onClick={() => failedCatalogs.forEach(engine => models.load(engine.id, true))}>重读优化模型</Button>}
    <Button className="workbench-library-trigger" icon={WandSparkles} busy={pending} busyLabel="后台优化中…"
      disabled={!review && !canRefine} title={pending ? review.modelLabel : review ? undefined : !draft.trim() ? '先填写图片描述' : direction === null ? '先填写自定义优化方向' : undefined} onClick={review ? () => setViewing(review) : refine}>
      {review?.error ? '查看优化错误' : review?.result ? '查看优化建议' : '优化提示词'}
    </Button>
    {pending && <Button size="sm" variant="ghost" onClick={discard}>取消优化</Button>}
    {refinementFocus === 'custom' && <label className="prompt-refine-custom">自定义优化方向
      <textarea rows={2} maxLength={promptRuleLimit} value={customDirection}
        placeholder="例如：只调整人物的视线和握手机的动作，保留原来的景别和冷白灯光。"
        onChange={event => memory.update({ customDirection: event.target.value })} />
    </label>}
    {review && viewing === review && <DialogFrame title="优化提示词" closeLabel="关闭优化建议" onClose={() => setViewing(null)}
      className="workbench-prompt-mixer" size="wide" footer={<>
        <Button onClick={discard}>保留原稿</Button>
        {(review.error || changed) && <Button variant="primary" disabled={!canRefine} onClick={refine}>重新优化</Button>}
        {review.result && !changed && <Button variant="primary" disabled={disabled} onClick={apply}>采用提示词</Button>}
      </>}>
      <section className="prompt-refine-source"><strong>原稿</strong><p>{review.draft}</p></section>
      <section className="prompt-refine-source"><strong>本次优化方向</strong><p>{review.direction || '自动判断'}</p></section>
      <small>本次优化模型 · {review.modelLabel}</small>
      {review.error && <p className="library-picker-error" role="alert">{review.error}</p>}
      {review.result && <>
        <section className="prompt-mixer-result"><strong>建议提示词</strong><p>{review.result.prompt}</p></section>
        <section className="prompt-refine-source"><strong>优化理由</strong><p>{review.result.rationale}</p></section>
      </>}
      {changed && <p role="status">草稿、参考图或优化方向已变更，请按当前设置重新优化。</p>}
    </DialogFrame>}
  </>;
}
