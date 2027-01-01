import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, BookmarkPlus, Check, ChevronDown, ChevronRight, Copy, LoaderCircle, ScanLine, Star } from 'lucide-react';
import { canContinueImageIteration } from '../../../../shared/domain/agentWorkbench/contracts.js';
import { Button } from '../../ui/Button.jsx';
import ContinueIteration from './ContinueIteration.jsx';
import { savePromptToLibrary } from './workbenchPromptMixerState.js';
import './workbenchImageIteration.css';

// A manual redraw remains in its original group. A run can also stop before
// generating its first image, so it has a position independent of its turns.
export function withImageIterations(groups, iterations) {
  const entries = iterations.map(run => ({ run, groups: [], position: run.afterTurnId || 0 }));
  const byKey = new Map(entries.map(entry => [entry.run.key, entry]));
  for (const group of groups) {
    const run = byKey.get(group[0].input.iteration?.key);
    if (run) run.groups.push(group);
    else entries.push({ group, position: group[0].id - 0.5 });
  }
  return entries.sort((a, b) => a.position - b.position);
}

export function IterationRound({ turn, run, onPromptMenu, reuse, children }) {
  const { round, fromRound, focus, recomposed, restartFocus } = turn.input.iteration;
  const guide = turn.input.imageGuide;
  const change = promptChange(turn.input.text, turn.input.iteration);
  const review = run.reviews.find(item => item.turnId === turn.id);
  const outfit = review?.outfit;
  return <>
    <div className="iteration-heading iteration-round-heading">
      <strong>第 {round} 轮</strong>
      {(fromRound || guide) && <div className="iteration-round-info">
        {fromRound && <span>{recomposed ? `基于第 ${fromRound} 轮，针对${focus}重写提示词`
          : restartFocus ? `沿用第 ${fromRound} 轮提示词，停用底图重画${restartFocus}`
          : focus ? `基于第 ${fromRound} 轮，细化${focus}` : `沿用第 ${fromRound} 轮提示词重新试画`}</span>}
        {guide && <span>{[guide.characterOnly && '仅角色图', guide.targetId && '目标图构图', guide.baseId && `第 ${guide.baseRound} 轮底图`].filter(Boolean).join(' · ')}</span>}
      </div>}
      {run.bestTurnId === turn.id && <span className="iteration-best">{outfit?.mismatches.length
        ? '服饰待修正' : <><Star size={14} fill="currentColor" />{run.state === 'running' ? '当前最佳' : 'Agent 推荐'}</>}</span>}
    </div>
    {children}
    {(change || review) && <div className="iteration-review">
      {change && <p className="iteration-change" onContextMenu={event => onPromptMenu(event, turn.input.text)}>
        <span>{change.label}</span><mark>{change.text}</mark>
      </p>}
      {review?.issues && <span className="iteration-check">{review.issues.length
        ? `主要偏差 · ${review.issues.map(issue => issue.focus).join('、')}` : '整体画面接近目标图'}</span>}
      {outfit && <span className="iteration-outfit" data-mismatch={outfit.mismatches.length > 0}>{outfit.mismatches.length
        ? `服饰不符 · ${outfit.mismatches.join('、')}`
        : outfit.visible.length ? '服饰核对 · 整体相符' : '服饰核对 · 画面中不可见'}</span>}
      {review && <p>{review.rationale}</p>}
    </div>}
    <IterationPrompt turn={turn} run={run} change={change} onPromptMenu={onPromptMenu}>{reuse}</IterationPrompt>
  </>;
}

function promptChange(prompt, { focus, replacement, recomposed }) {
  if (!focus || recomposed) return null;
  // Only appended corrections occupy the last line. A replacement can be mid-sentence.
  const start = replacement ? prompt.indexOf(replacement.detail) : prompt.lastIndexOf('\n') + 1;
  if (start < 0 || (!replacement && start === 0)) return null;
  const text = replacement?.detail ?? prompt.slice(start);
  return { start, text, label: replacement ? '本轮替换' : '本轮新增' };
}

function IterationPrompt({ turn, run, change, onPromptMenu, children }) {
  const promptId = useId();
  const [expanded, setExpanded] = useState(false);
  const [justSaved, setSaved] = useState(false), [saving, setSaving] = useState(false);
  const saved = turn.promptSaved || justSaved;
  const [copied, setCopied] = useState(false), [error, setError] = useState('');
  const prompt = turn.input.text;
  const copyLabel = copied ? '已复制提示词' : '复制提示词';
  const saveLabel = saved ? '提示词已存入素材库' : '提示词存入素材库';
  async function save() {
    setSaving(true);
    setError('');
    try {
      await savePromptToLibrary({ source: 'reverse', prompt, rules: run.rules, referenceCount: turn.input.artifactIds.length });
      setSaved(true);
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  }
  async function copy() {
    setError('');
    try { await navigator.clipboard.writeText(prompt); setCopied(true); }
    catch { setError('复制失败，请选中文字后复制。'); }
  }
  return <div className="iteration-prompt">
    <div className="iteration-toolbar">
      <div className="iteration-prompt-actions">
        <Button variant="ghost" size="sm" icon={expanded ? ChevronDown : ChevronRight} aria-expanded={expanded} aria-controls={promptId}
          onContextMenu={event => onPromptMenu(event, prompt)} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起提示词' : '展开提示词'}
        </Button>
        <Button variant="ghost" size="sm" icon={copied ? Check : Copy} title={copyLabel} aria-label={copyLabel} onClick={copy}>
          {copied ? '已复制' : '复制'}
        </Button>
        <Button variant="ghost" size="sm" icon={saved ? Check : BookmarkPlus} title={saveLabel} aria-label={saveLabel}
          busy={saving} disabled={saved} onClick={save}>{saved ? '已存入' : '存入素材库'}</Button>
      </div>
      {children}
    </div>
    <p id={promptId} hidden={!expanded} onContextMenu={event => onPromptMenu(event, prompt)}>
      {expanded && (change ? <>{prompt.slice(0, change.start)}<mark>{change.text}</mark>{prompt.slice(change.start + change.text.length)}</> : prompt)}
    </p>
    {expanded && turn.input.imageGuide && <details className="iteration-directive">
      <summary>本轮附加指令（复制和存入时不包含）</summary>
      <p>{turn.input.imageGuide.instruction}</p>
    </details>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

function IterationNavigation({ images, best, selectedRound, jump, summary }) {
  const bar = useRef(null);
  const [visible, setVisible] = useState([]);
  // The last round may share the viewport with the previous one even after a jump.
  const current = visible.includes(selectedRound) ? selectedRound : visible[0];
  useLayoutEffect(() => {
    const node = bar.current;
    const rounds = [...node.parentElement.querySelectorAll(':scope > [data-round]')];
    const ratios = new Map();
    // Ignore the part of a round concealed by the pinned thumbnails.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) ratios.set(entry.target, entry.intersectionRatio);
        else ratios.delete(entry.target);
      }
      const main = rounds.filter(round => ratios.get(round) >= 0.5);
      const inView = main.length ? main : rounds.filter(round => ratios.has(round));
      setVisible(inView.map(round => Number(round.dataset.round)));
    }, { root: node.closest('.workbench-scroll'), rootMargin: `-${node.offsetHeight}px 0px 0px`, threshold: [0, 0.5] });
    rounds.forEach(round => observer.observe(round));
    return () => observer.disconnect();
  }, [images.length]);
  useLayoutEffect(() => {
    const active = bar.current.querySelector('[aria-current]');
    if (!active) return;
    const strip = active.parentElement;
    // Scroll only the strip, never the conversation, when a new result arrives.
    if (active.offsetLeft < strip.scrollLeft || active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
    }
  }, [current]);
  function move(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = event.key === 'ArrowRight' ? event.currentTarget.nextElementSibling
      : event.key === 'ArrowLeft' ? event.currentTarget.previousElementSibling : null;
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    next.click();
  }
  return <nav ref={bar} className="iteration-nav" aria-label="切换反推轮次">
    <div className="iteration-gallery">
      {images.map(({ id, round, src }) => <button key={id} type="button" onClick={() => jump(round)} onKeyDown={move}
        aria-current={current === round ? 'location' : undefined} aria-label={`查看第 ${round} 轮图片和提示词`}
        title={`第 ${round} 轮${best?.id === id ? ' · 当前最佳' : ''}（← → 切换）`}>
        <img loading="lazy" src={src} alt="" /><span>{round}</span>
        {best?.id === id && <Star size={14} fill="currentColor" aria-hidden="true" />}
      </button>)}
    </div>
    <Button variant="ghost" size="sm" icon={ArrowDownToLine} onClick={() => summary.current.scrollIntoView({ block: 'end' })}>本组底部</Button>
  </nav>;
}

export default function WorkbenchImageIteration({ run, groups, artifacts, artifactUrl, onPreview, renderGroup, onContinue, drawing }) {
  const container = useRef(null);
  const summary = useRef(null);
  const [selectedRound, setSelectedRound] = useState(null);
  const batch = run.continuation?.key ?? run.key;
  const [foldedBatch, setFoldedBatch] = useState(null);
  const folded = foldedBatch === batch;
  const best = groups.find(([turn]) => turn.id === run.bestTurnId)?.[0];
  const images = groups.map(([turn]) => {
    const image = artifacts.find(item => item.turnId === turn.id && item.type === 'image');
    return image && { id: turn.id, round: turn.input.iteration.round, src: artifactUrl(image.id) };
  }).filter(Boolean);
  const pendingOutfit = run.reviews.find(item => item.turnId === run.bestTurnId)?.outfit?.mismatches.length > 0;
  const running = run.state === 'running', last = groups.at(-1)?.[0];
  const planning = best && run.continuation?.afterRound === last?.input.iteration.round;
  const status = running ? planning ? `正在复核第 ${best.input.iteration.round} 轮推荐图…`
    : !last ? run.source?.reusePrompt ? '正在准备新角色图…' : '正在反推提示词…' : last.state === 'completed' ? '正在对比成图…' : '正在试画…'
    : run.reason || ({ cancelled: '已停止', failed: '反推中断', unknown: '结果待核查' })[run.state];
  function jump(round) {
    setSelectedRound(round);
    setFoldedBatch(null);
    requestAnimationFrame(() => container.current?.querySelector(`[data-round="${round}"] [data-turn-id]`)?.scrollIntoView({ block: 'start' }));
  }
  function alternative(id, label) {
    const image = images.find(item => item.id === id);
    return image && <button type="button" className="text-button" onClick={() => jump(image.round)}>{label}第 {image.round} 轮</button>;
  }
  function reference(id, label) {
    const artifact = artifacts.find(item => item.id === id);
    return artifact && <button type="button" key={id} className="iteration-ref" onClick={() => onPreview(artifact)}>
      <img loading="lazy" src={artifactUrl(id)} alt={label} /><span>{label}</span>
    </button>;
  }
  return <section ref={container} className="image-iteration" aria-label="参考图反推" data-iteration={run.key}>
    <header className="iteration-heading">
      <strong><ScanLine size={17} />参考图反推</strong>
      {run.source && <small>{run.source.reusePrompt ? '已换角色图 · 沿用推荐构图' : '已换目标图 · 重新反推'}</small>}
      {run.artifactIds.map((id, index) => reference(id, run.artifactIds.length === 1 ? '角色图' : `角色图 ${index + 1}`))}
      {reference(run.targetId, '目标图')}
      {run.rules && <p>{run.rules}</p>}
    </header>
    {!!images.length && <IterationNavigation images={images} best={pendingOutfit ? null : best} selectedRound={selectedRound} jump={jump} summary={summary} />}
    {groups.map(group => {
      const [turn] = group;
      return <div key={turn.id} data-round={turn.input.iteration.round} hidden={folded && best?.id !== turn.id} role="group" aria-label={`反推第 ${turn.input.iteration.round} 轮`}>
        {renderGroup(group, run)}
      </div>;
    })}
    <footer ref={summary} className="iteration-summary">
      <div className="iteration-heading">
        <span role="status">{running && <LoaderCircle size={15} className="spin" />}{status} · {groups.length}/{run.limit} 轮</span>
        {best && <button type="button" className="text-button iteration-best" onClick={() => jump(best.input.iteration.round)}>
          {!pendingOutfit && <Star size={14} fill="currentColor" />}{pendingOutfit ? '暂选' : running ? '当前最佳' : '推荐'}第 {best.input.iteration.round} 轮
        </button>}
        {images.length > 1 && alternative(run.compositionTurnId, '构图最佳')}
        {images.length > 1 && alternative(run.characterTurnId, '角色最佳')}
        {!running && best && groups.length > 1 && <Button size="sm" variant="ghost" onClick={() => setFoldedBatch(folded ? null : batch)}>{folded ? '展开全部轮次' : pendingOutfit ? '只看暂选' : '只看推荐'}</Button>}
      </div>
      {run.error && run.error !== last?.data.error && <span role="alert">{run.error}</span>}
      {best && canContinueImageIteration(run) && <ContinueIteration key={batch} run={run} best={best} drawing={drawing} onContinue={onContinue} />}
    </footer>
  </section>;
}
