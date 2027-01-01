import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { BookOpen, BookmarkPlus, Check, Copy, Dices, Library, ScanLine, Shuffle, Sparkles } from 'lucide-react';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { Button } from '../../ui/Button.jsx';
import { defaultMixerChoices, mixerChoices, mixerGuidance, poolForChoices, promptRuleLimit, storyGuidance } from '../../../../shared/domain/agentWorkbench/promptMixer.js';
import { illustrationPresets, visualChoices } from '../../../../shared/domain/agentWorkbench/illustrationPresets.js';
import { agentText } from '../../../../shared/domain/agentWorkbench/contracts.js';
import { characterBinding, rebindCharacter } from '../../../../shared/domain/agentWorkbench/characterBinding.js';
import { referenceOrder, savePromptToLibrary } from './workbenchPromptMixerState.js';
import WorkbenchReversePrompt, { ReverseOptions } from './WorkbenchReversePrompt.jsx';
import WorkbenchReferenceImage from './WorkbenchReferenceImage.jsx';
import WorkbenchPromptLibrary from './WorkbenchPromptLibrary.jsx';

const modes = [
  { value: 'quick', label: '快速拼接', hint: '随机搭配已有情境与镜头', icon: Shuffle },
  { value: 'story', label: 'AI 原创', hint: '构思故事，定格一个瞬间', icon: BookOpen },
  { value: 'reverse', label: '参考图反推', hint: '看图写提示词，自动试画', icon: ScanLine },
];

function MixerDialog({ references, memory, state, previousPrompts, onClose, onUse, disabled, iteration: defaults }) {
  const { mode, pool, choices, rules, avoid, story, running, loaded, unread } = state;
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false), [saving, setSaving] = useState(false);
  const result = useRef(null);
  const isStory = mode === 'story';
  const isReverse = mode === 'reverse';
  const engine = state.autoIterate && defaults?.imageOptions?.some(option => !option.disabled && option.id === state.reverseEngine)
    ? state.reverseEngine : defaults?.engine;
  const iteration = defaults?.selectImageEngine ? defaults : { ...defaults, engine, sessionEngine: defaults?.engine,
    selectImageEngine: reverseEngine => memory.update({ reverseEngine }),
    needsLogin: engine === 'antigravity-image' && defaults?.account?.authRequired };
  const output = state[mode];
  let preview = isReverse && state.autoIterate ? undefined : output?.prompt;
  if (isReverse && preview) {
    const qwen = references.length > 0 && iteration.engine === 'comfyui-qwen';
    preview = output.referenceCount ? rebindCharacter(preview, references.length || output.referenceCount, qwen, output.referenceCount)
      : characterBinding(references.length, qwen) + preview;
  }
  const material = poolForChoices(pool, choices);
  const busy = !loaded || Boolean(running);

  useEffect(() => {
    const load = new AbortController();
    void memory.load(load.signal);
    return () => load.abort();
  }, [memory]);
  useEffect(() => {
    if (unread === mode) memory.update({ unread: null });
  }, [memory, mode, unread]);
  useEffect(() => {
    if (preview) result.current?.scrollIntoView({ block: 'nearest' });
  }, [preview]);

  function changeSettings(patch) {
    memory.update({ ...patch, quick: null });
    setCopied(''); setError('');
  }
  function generate(kind) {
    setCopied(''); setError('');
    void memory.generate(kind, references, previousPrompts, iteration);
  }
  function startReverse() {
    if (!state.autoIterate) return generate('reverse');
    onClose();
    void iteration.start({ target: state.reverseTarget, limit: state.rounds, rules: state.reverseRules, selection: iteration.selection,
      imageEngine: iteration.engine, guided: state.guided });
  }
  async function saveQuick() {
    if (saving) return;
    setSaving(true);
    try {
      await savePromptToLibrary(isReverse ? { ...output, prompt: preview, referenceCount: references.length || output.referenceCount } : output);
      if (memory.getSnapshot()[mode] === output) memory.update({ [mode]: { ...output, saved: true } });
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  }
  async function copy(text, target) {
    try { await navigator.clipboard.writeText(text); setCopied(target); }
    catch { setError('复制失败，请选中文字后复制。'); }
  }
  const generationRules = isStory
    ? [storyGuidance(choices, rules, references.length), avoid && '尽量避开本对话最近构思过的事件。', '分别给出标题、短故事和可直接使用的生图提示词。'].filter(Boolean).join('\n')
    : [mixerGuidance(choices, rules), '从情境与镜头素材中各抽一项，组合成单幅插画的生图提示词。', references.length > 0 && '随机选取一张参考图作为主角。', avoid && '优先抽取最近未用过的情境。'].filter(Boolean).join('\n');

  const libraryButton = <Button icon={Library} onClick={() => setLibraryOpen(true)}>生成器素材库</Button>;
  return <DialogFrame title="提示词生成器" closeLabel="关闭提示词生成器" onClose={onClose} className="workbench-prompt-mixer" size="wide"
    footer={<>
      {!isReverse && <Button className="prompt-mixer-copy-rules" size="sm" variant="ghost" icon={copied === 'rules' ? Check : Copy} disabled={!loaded} onClick={() => copy(generationRules, 'rules')}>{copied === 'rules' ? '已复制规则' : '复制生成规则'}</Button>}
      {isReverse && !running && <ReverseOptions iteration={iteration} memory={memory} state={state} />}
      {isReverse && !running && <Button variant={preview ? 'secondary' : 'primary'} icon={ScanLine}
        disabled={disabled || busy || !state.reverseTarget || (state.autoIterate && (!references.length || iteration.needsLogin))}
        onClick={startReverse}>{state.autoIterate ? '开始反推并优化' : '反推提示词'}</Button>}
      {isStory && !running && <Button variant={preview ? 'secondary' : 'primary'} icon={Sparkles} disabled={busy} onClick={() => generate('story')}>{story ? '再写一个故事' : '从零写一个故事'}</Button>}
      {mode === 'quick' && <Button variant={preview || running ? 'secondary' : 'primary'} icon={Shuffle} disabled={!loaded} onClick={() => {
        memory.draw(references, previousPrompts); setCopied('');
      }}>随机拼一条</Button>}
      {running && <Button variant="primary" onClick={onClose}>后台继续</Button>}
      {preview && <Button variant="primary" disabled={disabled} onClick={() => {
        try { onUse(preview); onClose(); } catch (failure) { setError(failure.message); }
      }}>填入草稿</Button>}
    </>}>
    <div className="prompt-mixer-modes" role="group" aria-label="生成方式">
      {modes.map(({ value, label, hint, icon: Icon }) => <button type="button" key={value} aria-label={label} aria-pressed={mode === value} disabled={!loaded} onClick={() => {
        if (mode !== value) { memory.update({ mode: value }); setCopied(''); setError(''); }
      }}><Icon size={19} aria-hidden="true" /><span><strong>{label}</strong><small>{hint}</small></span></button>)}
    </div>
    {!isReverse && <div className="prompt-mixer-presetbar">
      <label>创作预设<select aria-label="创作预设" disabled={!loaded} value={illustrationPresets.find(preset =>
        Object.entries(defaultMixerChoices).every(([key, fallback]) => choices[key] === (preset.choices[key] || fallback)))?.name || ''}
        onChange={event => {
          const preset = illustrationPresets.find(item => item.name === event.target.value);
          changeSettings({ choices: { ...defaultMixerChoices, ...preset?.choices } });
        }}>
        <option value="">自定义搭配</option>{illustrationPresets.map(item => <option key={item.name}>{item.name}</option>)}
      </select></label>
      {libraryButton}
    </div>}
    {references.length > 0 && <div className="prompt-mixer-references">
      <div><strong>角色参考图</strong><small>{isReverse ? '仅用于同一位主角' : isStory ? '由 AI 看图选角' : '随机选一位主角'}</small></div>
      <ol>{references.map((ref, index) => <li key={ref.key} title={ref.file?.name || ref.name || `参考图 ${index + 1}`}>
        <WorkbenchReferenceImage reference={ref} alt={`参考图 ${index + 1}`} /><span aria-hidden="true">{index + 1}</span>
      </li>)}</ol>
    </div>}
    {isReverse ? <WorkbenchReversePrompt memory={memory} state={state} setError={setError} engine={iteration.engine}
      chooseImages={iteration.chooseImages} chooseCharacters={iteration.chooseCharacters} references={references} /> : <>
    <div className="prompt-mixer-settings">
      {Object.entries(mixerChoices).map(([key, group]) => <fieldset key={key} disabled={!loaded}>
        <legend>{group.label}</legend><div>{Object.entries(group.items).map(([value, label]) => <label key={value}>
          <input type="radio" name={'mixer-' + key} checked={choices[key] === value} onChange={() => {
            changeSettings({ choices: { ...choices, [key]: value } });
          }} /><span>{label}</span></label>)}</div>
      </fieldset>)}
    </div>
    <div className="prompt-mixer-visuals">{Object.entries(visualChoices).map(([key, group]) => <label key={key}>
      {group.label}<select aria-label={group.label} disabled={!loaded} value={choices[key]} onChange={event => changeSettings({ choices: { ...choices, [key]: event.target.value } })}>
        {Object.entries(group.items).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
      </select></label>)}</div>
    <label className="prompt-mixer-extra">额外要求 <textarea rows={2} placeholder="例如：两人都想拿走桌上最后一张车票，用手部动作交代冲突。" value={rules} maxLength={promptRuleLimit} disabled={!loaded} onChange={event => {
      changeSettings({ rules: event.target.value });
    }} /></label>
    <div className="prompt-mixer-options">
      <label><input type="checkbox" checked={avoid} disabled={!loaded} onChange={event => {
        memory.update({ avoid: event.target.checked });
      }} />尽量避免重复本对话的情境</label>
    </div>
    {!isStory && <section className="prompt-mixer-materials" aria-label="拼接素材">
      <details><summary>{material.moments.length} 个情境 · {material.cameras.length} 个镜头</summary>
        <div className="prompt-mixer-list">{[['情境', material.moments], ['镜头', material.cameras]].map(([label, phrases]) => <div key={label}><strong>{label}</strong>
          <ul>{phrases.map((phrase, index) => <li key={index}>{phrase}</li>)}</ul></div>)}</div></details>
      <Button size="sm" icon={Sparkles} disabled={busy} busy={running === 'pool'} busyLabel="正在生成素材…" onClick={() => generate('pool')}>Agent 生成素材</Button>
    </section>}
    </>}
    {running && <div className="prompt-mixer-status"><small role="status">{running === 'reverse' ? '正在反推提示词，可以关闭窗口继续工作。' : running === 'pool' ? '正在等 Agent 返回，可以先用现有素材拼接。' : '正在按开始时的设置写故事，可以关闭窗口继续工作。'}</small><Button variant="ghost" size="sm" onClick={memory.cancel}>取消生成</Button></div>}
    {unread && unread !== mode && <Button size="sm" onClick={() => memory.update({ mode: unread })}>{state.error ? '查看生成错误' : unread === 'reverse' ? '查看反推结果' : unread === 'story' ? '查看原创结果' : '查看新素材'}</Button>}
    {preview && <section ref={result} className="prompt-mixer-result" aria-live="polite">
      {isStory && <><h3>{story.title}</h3><p className="prompt-mixer-story">{story.story}</p></>}
      <div className="prompt-mixer-result-heading"><strong>生图提示词</strong><div>
        {isStory ? <small>已存入素材库</small> : <Button variant="ghost" size="sm" icon={output.saved ? Check : BookmarkPlus} disabled={output.saved || saving} onClick={saveQuick}>{output.saved ? '已存入素材库' : '存入素材库'}</Button>}
        <Button variant="ghost" size="sm" icon={copied === 'prompt' ? Check : Copy} onClick={() => copy(preview, 'prompt')}>{copied === 'prompt' ? '已复制提示词' : '复制提示词'}</Button></div></div>
      <p aria-label={isReverse ? '反推结果' : isStory ? '原创提示词' : '拼接结果'}>{preview}</p>
      {isReverse ? references.length > 1 && <small>多张设定图均用于同一位主角。</small> :
        output.order === null ? <small>这条存档使用了 {output.referenceCount} 张参考图，请按当时的顺序添加角色图。</small> :
        output.order !== referenceOrder(references) && <small>草稿的参考图已变动，请按生成时的图号核对角色。</small>}
    </section>}
    {(error || state.error) && <p className="library-picker-error" role="alert">{error || state.error}</p>}
    {isReverse && <div className="reverse-library">{libraryButton}</div>}
    {libraryOpen && <WorkbenchPromptLibrary onClose={() => setLibraryOpen(false)} onRestore={item => {
      memory.restore(item); setLibraryOpen(false); setCopied(''); setError('');
    }} />}
  </DialogFrame>;
}

export default function WorkbenchPromptMixer({ references, memory, previousPrompts = [], textarea, setText, disabled, iteration }) {
  const [open, setOpen] = useState(false);
  const state = useSyncExternalStore(memory.subscribe, memory.getSnapshot);
  const statusId = useId();
  const status = state.running ? '后台生成中' : state.unread ? (state.error ? '生成失败' : '结果已就绪') : '';
  function insert(prompt) {
    const node = textarea.current;
    if (!node || node.disabled) throw new Error('草稿暂时无法编辑');
    const start = node.selectionStart, end = node.selectionEnd;
    const before = node.value.slice(0, start), after = node.value.slice(end);
    const left = before && !/\s$/.test(before) ? '\n' : '';
    const right = after && !/^\s/.test(after) ? '\n' : '';
    setText(agentText(before + left + prompt + right + after));
    requestAnimationFrame(() => {
      if (!node.isConnected) return;
      node.focus();
      const caret = start + left.length + prompt.length;
      node.setSelectionRange(caret, caret);
    });
  }
  return <>
    <button type="button" className="workbench-library-trigger" aria-label="提示词生成器" aria-describedby={status ? statusId : undefined}
      disabled={disabled && !status && !state.story && !state.quick} onClick={() => {
        if (state.unread || state.running) memory.update({ mode: state.unread || (state.running === 'pool' ? 'quick' : state.running) });
        setOpen(true);
      }}>
      <Dices size={16} />提示词生成器{status && <small id={statusId} role="status">{status}</small>}
    </button>
    {open && <MixerDialog references={references} memory={memory} state={state} previousPrompts={previousPrompts} onClose={() => setOpen(false)} onUse={insert} disabled={disabled} iteration={iteration} />}
  </>;
}
