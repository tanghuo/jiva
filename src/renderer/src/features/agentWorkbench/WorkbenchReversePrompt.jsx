import { useEffect, useRef } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { Button, IconButton } from '../../ui/Button.jsx';
import { attachmentEvents, attachmentError, attachmentKind, transferFiles, imageReferenceLimit } from './workbenchAttachments.js';
import { PromptModelSelect } from './WorkbenchPromptRefiner.jsx';
import WorkbenchReferenceImage from './WorkbenchReferenceImage.jsx';
import { ImageEngineSelect } from './WorkbenchImageEngine.jsx';
import { maxImageIterations, promptRuleLimit } from '../../../../shared/domain/agentWorkbench/promptMixer.js';

export function GuideOption({ engine, count, value, onChange, disabled }) {
  const slots = imageReferenceLimit(engine) - count;
  return <div className="iteration-guide-option">
    <label><input type="checkbox" disabled={disabled} checked={value} onChange={event => onChange(event.target.checked)} />画面参考</label>
    <small>{!value ? '生图引擎只接收角色图和提示词。'
      : slots <= 0 ? '角色图已占满参考位，本次只用角色图和提示词。'
        : slots === 1 ? '仅余一个参考位，生图引擎会按需接收目标图或同组底图。'
          : '生图引擎会接收目标图，后续可用同组成图作底图。复制和存入提示词时只保留可复用文字。'}</small>
  </div>;
}

export default function WorkbenchReversePrompt({ memory, state, chooseCharacters, chooseImages, references, setError, engine }) {
  const picker = useRef(null);
  const { reverseTarget, reverseRules, running } = state;
  function chooseTarget() {
    chooseImages({ imageAction: '选为目标图', remaining: 1, attachedIds: references.map(ref => ref.imageId).filter(Boolean),
      onLocal: () => picker.current.click(),
      onSelect: ([target]) => { memory.update({ reverseTarget: target, reverse: null, error: '' }); setError(''); } });
  }
  function receive(files) {
    if (running || !files.length) return;
    const error = files.length !== 1 || attachmentKind(files[0]) !== 'image'
      ? '请选择一张目标图片。' : attachmentError(files);
    setError(error || '');
    if (!error) memory.update({ reverseTarget: { file: files[0] }, reverse: null, error: '' });
  }
  // Focus can still be on the mode button or footer when the user pastes.
  useEffect(() => {
    const dialog = picker.current.closest('dialog');
    const paste = event => {
      const files = transferFiles(event.clipboardData);
      if (files.length) { event.preventDefault(); event.stopPropagation(); receive(files); }
    };
    dialog.addEventListener('paste', paste);
    return () => dialog.removeEventListener('paste', paste);
  }, [memory, running, setError]);
  return <>
    {!references.length && state.autoIterate && <div className="prompt-mixer-status"><small>自动试画需要角色参考图。只提取提示词可取消勾选自动生图。</small>
      <Button size="sm" onClick={chooseCharacters} disabled={!!running}>从内容库选角色图</Button></div>}
    <div className="reverse-target">
      <div className="prompt-mixer-result-heading"><strong>目标图片</strong>
        {reverseTarget && <IconButton label="移除目标图片" size="sm" icon={X} disabled={!!running}
          onClick={() => { memory.update({ reverseTarget: null, reverse: null, error: '' }); setError(''); }} />}</div>
      <input hidden type="file" ref={picker} aria-label="选择目标图片" accept="image/png,image/jpeg,image/webp" disabled={!!running}
        onChange={event => { receive([...event.target.files]); event.target.value = ''; }} />
      <button type="button" className="reverse-drop" disabled={!!running} onClick={chooseTarget} {...attachmentEvents(receive)}>
        {reverseTarget ? <WorkbenchReferenceImage reference={reverseTarget} alt="反推目标图" /> : <ImagePlus size={24} />}
        <span>{reverseTarget ? '点击从内容库更换，也可拖入或粘贴新图片' : '点击从内容库选目标图，也可从本地选择、拖入或粘贴'}</span>
      </button>
      <small>女主角的外观和整套服饰只取自角色设定图。目标图用于还原构图、人物关系与大小、透视和光影。</small>
    </div>
    {state.autoIterate && <GuideOption engine={engine} count={references.length} disabled={!!running}
      value={state.guided} onChange={guided => memory.update({ guided })} />}
    <label className="prompt-mixer-extra">额外要求（可选）
      <textarea value={reverseRules} maxLength={promptRuleLimit} disabled={!!running} rows={2}
        placeholder="例如，只替换左侧前景的女性，右侧两人保持原样"
        onChange={event => memory.update({ reverseRules: event.target.value, reverse: null })} />
    </label>
  </>;
}

export function IterationRoundSelect({ label, value, onChange, disabled }) {
  return <select aria-label={label} value={value} onChange={event => onChange(Number(event.target.value))} disabled={disabled}>
    {Array.from({ length: maxImageIterations }, (_, index) => <option key={index} value={index + 1}>{index + 1} 轮</option>)}
  </select>;
}

export function ReverseOptions({ iteration, state, memory }) {
  const { autoIterate, rounds, running } = state;
  const modelLabel = autoIterate ? '反推与对比模型' : '反推模型';
  return <>
    <div className="reverse-models">
      <label>{modelLabel}
        <PromptModelSelect label={modelLabel} models={iteration.refinerModels} choice={iteration.selection} setPreference={iteration.setPreference} />
      </label>
      {autoIterate && <label>生图引擎
        <ImageEngineSelect label="生图引擎" options={iteration.imageOptions} engine={iteration.engine} onChange={iteration.selectImageEngine} />
      </label>}
    </div>
    <div className="reverse-options">
      {autoIterate && iteration.label && <small>{iteration.sessionEngine === iteration.engine
        ? `${iteration.label} · 当前对话` : `仅本组试画使用所选引擎，当前对话默认仍用 ${iteration.label}。`}</small>}
      <div className="prompt-mixer-options">
        <label><input type="checkbox" disabled={!!running} checked={autoIterate}
          onChange={event => memory.update({ autoIterate: event.target.checked })} />自动生图并迭代优化</label>
        {autoIterate && <label>最多<IterationRoundSelect label="最多轮数" value={rounds} onChange={rounds => memory.update({ rounds })} /></label>}
      </div>
      <small>{autoIterate
        ? `最多生图 ${rounds} 次，达标即停。${rounds > 1 ? '核对或重写场景会额外读图。' : ''}可能消耗账号额度。`
        : '只反推一条提示词，不会生图。'}</small>
      {autoIterate && iteration.needsLogin && (iteration.connect
        ? <Button size="sm" onClick={iteration.connect} disabled={iteration.account.loading}>连接 Antigravity 账号</Button>
        : <span role="alert">请先在生图对话中连接 Antigravity 账号。</span>)}
    </div>
  </>;
}
