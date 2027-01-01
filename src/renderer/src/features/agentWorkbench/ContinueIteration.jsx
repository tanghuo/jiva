import { useRef, useState } from 'react';
import { ImagePlus, Images, Play, X } from 'lucide-react';
import { Button, IconButton } from '../../ui/Button.jsx';
import { attachmentError, attachmentEvents, attachmentKind, imageReferenceLimit } from './workbenchAttachments.js';
import { GeminiImageHint, ImageEngineSelect, imageEngineOptions } from './WorkbenchImageEngine.jsx';
import { GuideOption, IterationRoundSelect } from './WorkbenchReversePrompt.jsx';
import WorkbenchReferenceImage from './WorkbenchReferenceImage.jsx';

function ImageSlot({ label, value, remaining = 1, chooseImages, attachedIds, disabled, onChange, onError }) {
  const picker = useRef(null);
  const multiple = remaining > 1;
  function choose() {
    chooseImages({ imageAction: label, remaining, attachedIds, onLocal: () => picker.current.click(),
      onSelect: items => { onError(''); onChange(items); } });
  }
  function receive(files) {
    if (disabled || !files.length) return;
    if (!multiple && files.length !== 1) return onError('一次只能替换一张图片。');
    if (files.some(file => attachmentKind(file) !== 'image')) return onError('请选择图片。');
    const problem = attachmentError(files);
    if (problem) return onError(problem);
    onError('');
    onChange(files.map(file => ({ key: crypto.randomUUID(), file })));
  }
  return <>
    <input ref={picker} hidden type="file" multiple={multiple} disabled={disabled} aria-label={`选择图片以${label}`}
      accept="image/png,image/jpeg,image/webp" onChange={event => { receive([...event.target.files]); event.target.value = ''; }} />
    <button type="button" className="iteration-slot" disabled={disabled} title="从内容库选，也可拖入或粘贴图片" onClick={choose} {...attachmentEvents(receive)}>
      {value ? <WorkbenchReferenceImage reference={value} /> : <ImagePlus size={20} />}
      <span>{label}</span>
    </button>
  </>;
}

export default function ContinueIteration({ run, best, drawing, onContinue }) {
  const [limit, setLimit] = useState(run.continuation?.limit ?? run.limit);
  const [guided, setGuided] = useState(Boolean(run.guided));
  const [engineChoice, setEngineChoice] = useState(null);
  const imageEngine = engineChoice && engineChoice.defaultEngine === drawing.preferredEngine
    ? engineChoice.id : drawing.preferredEngine ?? run.imageEngine ?? drawing.engine;
  const [editing, setEditing] = useState(false), [error, setError] = useState('');
  const [target, setTarget] = useState(() => drawing.reference(run.targetId));
  const [references, setReferences] = useState(() => run.artifactIds.map(drawing.reference));
  const options = imageEngineOptions(drawing.engines, references.length);
  const max = imageReferenceLimit(imageEngine);
  const needsLogin = imageEngine === 'antigravity-image' && drawing.account?.authRequired;
  const blocked = !onContinue || needsLogin || !options.some(option => option.id === imageEngine && !option.disabled);
  const changed = target.file || references.length !== run.artifactIds.length || references.some((item, i) => item.key !== run.artifactIds[i]);
  const model = drawing.comparison?.model || (drawing.comparison?.engine === 'grok-build' ? 'Grok 默认模型' : 'Codex 默认模型');
  const slot = { disabled: !onContinue, onError: setError, chooseImages: drawing.chooseImages,
    attachedIds: [target, ...references].map(item => item.imageId).filter(Boolean) };
  function updateReferences(items) {
    if (items.length > max) return setError(`所选引擎最多支持 ${max} 张角色图。`);
    if (items.some(item => item.key === target.key)) return setError('目标图不能同时用作角色图。');
    setReferences(items);
    setError('');
  }
  function reset() {
    setTarget(drawing.reference(run.targetId));
    setReferences(run.artifactIds.map(drawing.reference));
    setEditing(false);
    setError('');
  }
  async function start() {
    setError('');
    try {
      await onContinue(run, { imageEngine, limit, target, references, guided });
      reset();
    } catch (failure) { setError(failure.message); }
  }
  return <div className="iteration-continue">
    <small>基于第 {best.input.iteration.round} 轮 · {model} 对比 · 达标即停，可能消耗账号额度。</small>
    <GuideOption engine={imageEngine} count={references.length} value={guided} onChange={setGuided} disabled={!onContinue} />
    {editing && <div role="group" aria-label="调整迭代图片" className="iteration-images">
      <ImageSlot {...slot} label="更换目标图" value={target} onChange={([item]) => setTarget(item)} />
      <div className="iteration-sheets">
        {references.map((item, i) => <div key={item.key}>
          <ImageSlot {...slot} label={`更换角色图 ${i + 1}`} value={item}
            onChange={([next]) => updateReferences(references.map(ref => ref === item ? next : ref))} />
          {references.length > 1 && <IconButton size="sm" icon={X} label={`移除角色图 ${i + 1}`} disabled={!onContinue}
            onClick={() => updateReferences(references.filter(ref => ref !== item))} />}
        </div>)}
        {references.length < max && <ImageSlot {...slot} label="添加角色图" remaining={max - references.length} onChange={items => updateReferences([...references, ...items])} />}
        {!!drawing.attachments.length && <Button size="sm" variant="ghost" disabled={!onContinue}
          onClick={() => updateReferences(drawing.attachments.map(drawing.reference))}>使用输入框参考图</Button>}
      </div>
      <small>{changed ? (target.file ? '将从新目标图重新反推。' : '沿用推荐提示词的构图，主角外观和服饰取自新角色图。') + '在本对话中单独比较，保留原有结果。'
        : '点击从内容库选图，也可从本地选择、拖入或粘贴。多张角色图应为同一位主角。'}</small>
    </div>}
    <Button size="sm" variant="ghost" icon={Images} aria-expanded={editing} disabled={!onContinue}
      onClick={editing ? reset : () => setEditing(true)}>{editing ? '取消换图' : '更换图片'}</Button>
    <ImageEngineSelect label="继续迭代生图引擎" engine={imageEngine} options={options} disabled={!onContinue}
      onChange={id => { setEngineChoice({ id, defaultEngine: drawing.preferredEngine }); setError(''); }} />
    <label>最多追加<IterationRoundSelect label="追加轮数" value={limit} onChange={setLimit} disabled={!onContinue} /></label>
    <Button size="sm" icon={Play} disabled={blocked} onClick={start}>继续迭代</Button>
    {needsLogin && <GeminiImageHint account={drawing.account} connect={drawing.connect} busy={!onContinue} />}
    {error && <span role="alert">{error}</span>}
  </div>;
}
