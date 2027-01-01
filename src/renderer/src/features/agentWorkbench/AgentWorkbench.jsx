import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus, Square, ArrowUp, ArrowDown, ShieldCheck, Folder, FolderOpen, PanelLeft, Monitor, ChevronRight, ChevronDown, Check, CircleAlert, LoaderCircle, FileText, ImagePlus, Copy, BookPlus } from 'lucide-react';
import { apiUrl, request } from '../../api.js';
import { copyImageToClipboard } from '../../copyImage.js';
import ContextMenu from '../../ui/ContextMenu.jsx';
import WorkbenchMarkdown from '../../Markdown.jsx';
import WorkbenchImagePreview from './WorkbenchImagePreview.jsx';
import WorkbenchImageEngine, { GeminiImageHint, ImageConversationModels, imageEngineOptions } from './WorkbenchImageEngine.jsx';
import WorkbenchRedraw from './WorkbenchRedraw.jsx';
import WorkbenchImageTimeline from './WorkbenchImageTimeline.jsx';
import WorkbenchImageIteration, { IterationRound, withImageIterations } from './WorkbenchImageIteration.jsx';
import WorkbenchFilePreview from './WorkbenchFilePreview.jsx';
import AgentShell from '../../ui/AgentShell.jsx';
import './workbench.css';
import './workbenchSurface.css';
import WorkbenchModelPicker from './WorkbenchModelPicker.jsx';
import QwenChatParameters from './QwenChatParameters.jsx';
import WorkbenchStart, { CreateContent } from './WorkbenchStart.jsx';
import WorkbenchLibraryPicker from './WorkbenchLibraryPicker.jsx';
import { useRefinerPreference } from './WorkbenchPromptRefiner.jsx';
import { createPromptMixerMemory } from './workbenchPromptMixerState.js';
import WorkbenchSessionSearch from './WorkbenchSessionSearch.jsx';
import WorkbenchRecentSessions from './WorkbenchRecentSessions.jsx';
import UnreadResultDot from './UnreadResultDot.jsx';
import WorkbenchApprovalPicker from './WorkbenchApprovalPicker.jsx';
import WorkbenchChanges from './WorkbenchChanges.jsx';
import useWorkbenchDraft from './useWorkbenchDraft.js';
import useWorkbenchModels from './useWorkbenchModels.js';
import { preferredModel, rememberedModel, rememberModel } from './workbenchModelMemory.js';
import { rememberedApprovalMode, rememberApprovalMode, hasRememberedApprovalMode } from './workbenchApprovalMemory.js';
import { saveApprovalMode } from './saveApprovalMode.js';
import { preferredProject, rememberedProject, rememberProject } from './workbenchProjectMemory.js';
import { usesImageTask } from '../../../../shared/domain/agentWorkbench/contracts.js';
import { rebindCharacter } from '../../../../shared/domain/agentWorkbench/characterBinding.js';
import useWorkbenchTextarea from './useWorkbenchTextarea.js';
import WorkbenchResults, { CommandOutput } from './WorkbenchResults.jsx';
import WorkbenchReasoning from './WorkbenchReasoning.jsx';
import { maxWorkbenchAttachments, imageReferenceLimit, attachmentError, attachmentKind, attachmentEvents, attachmentHeaders, libraryImageReference, readReferenceImage } from './workbenchAttachments.js';

import { workbenchTimeline } from '../../../../shared/domain/agentWorkbench/events.js';
import { activityTitle, commandState, imageTurnStatus } from './workbenchActivity.js';
import { applySessionNotice, applySessionNotices } from './sessionList.js';
import { notifyDesktop } from './useSessionNotifications.js';
import useVisibleResult, { resultElement } from './useVisibleResult.js';
import { Button, IconButton } from '../../ui/Button.jsx';
import { Toast } from '../../ui/Toast.jsx';

const base = '/api/agent';
const post = (route, value = {}) => request(base + route, { method: 'POST', body: JSON.stringify(value) });
const uploadAttachment = (id, file) => request(`${base}/sessions/${id}/attachments`, { method: 'POST', headers: attachmentHeaders(file), body: file });
const labels = { ready: '就绪', running: '执行中', queued: '排队中', awaiting_approval: '等待审批', cancelling: '正在停止', completed: '完成', failed: '失败', cancelled: '已停止', unknown: '结果待核查', needs_attention: '需要核查' };
const active = state => ['queued', 'running', 'awaiting_approval', 'cancelling'].includes(state);
function SessionStatus({ state }) {
  if (!active(state)) return null;
  if (state === 'running' || state === 'cancelling') return <span className="workbench-session-spinner" role="img" aria-label={labels[state]} title={labels[state]} />;
  return <span className="workbench-session-status">{labels[state]}</span>;
}
const projectLabel = workspace => !workspace || workspace.kind === 'scratch' ? '不在项目中工作' : workspace.name || workspace.path.split(/[\\/]/).filter(Boolean).at(-1);
const OPEN_PROJECTS_KEY = 'workbenchOpenProjects';
const EXPANDED_THREADS_KEY = 'workbenchExpandedThreads';
function readStoredSet(key) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed);
    }
  } catch {}
  return null;
}
function writeStoredSet(key, set) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {}
}

function Approval({ approval, decide, busy }) {
  const op = approval.operation;
  if (op.provider === 'Antigravity') return <section className="workbench-approval" aria-label="待审批操作">
    <h3><ShieldCheck size={18} />Antigravity 原生审批</h3><p>{op.title}</p>
    {!!op.locations?.length && <p className="workbench-path">{op.locations.map(item => item.path).join('\n')}</p>}
    <pre>{JSON.stringify(op.input, null, 2)}</pre>
    {(op.content || []).map((item, index) => item.type === 'diff' ? <div key={index}><p className="workbench-path">{item.path}</p><pre>{item.oldText || ''}</pre><pre>{item.newText || ''}</pre></div> : item.type === 'content' && item.content?.type === 'text' ? <pre key={index}>{item.content.text}</pre> : null)}
    <p className="workbench-muted">仅允许本次原生操作，不创建长期允许规则；不限时等待，停止任务后失效。</p>
    <div className="workbench-actions"><button disabled={busy} onClick={() => decide(approval, 'reject')}>拒绝</button><button disabled={busy} onClick={() => decide(approval, 'allow')}>允许一次</button></div>
  </section>;
  if (op.kind.startsWith('native.')) return <section className="workbench-approval" aria-label="待审批操作"><h3><ShieldCheck size={18} />{op.kind === 'native.file' ? '修改文件 · Codex 原生审批' : '运行命令 · Codex 原生审批'}</h3>{op.kind === 'native.file' ? op.changes.map((change, index) => <div key={index}><p className="workbench-path">{change.path}{change.kind?.move_path && ` → ${change.kind.move_path}`}</p><pre>{change.diff}</pre></div>) : <><pre>{op.command}</pre><p className="workbench-path">工作目录：{op.cwd}</p></>}<p>{op.reason}</p><p>本次原生操作；不创建长期规则。Codex 可读取全盘，安全读取可能无需审批。</p><div className="workbench-actions"><button disabled={busy} onClick={() => decide(approval, 'reject')}>拒绝</button><button disabled={busy} onClick={() => decide(approval, 'allow')}>允许一次</button></div></section>;
  return <section className="workbench-approval" aria-label="待审批操作">
    <h3><ShieldCheck size={18} />{op.kind === 'file.write' ? '写入文件' : op.kind === 'command' ? '运行命令' : '引擎权限请求'}</h3>
    {op.kind === 'file.write' ? <><p className="workbench-path">{op.path}</p><details open><summary>查看修改</summary><div className="workbench-diff"><pre aria-label="修改前">{op.before || '（新建文件）'}</pre><pre aria-label="修改后">{op.after}</pre></div></details></> : op.kind === 'command' ? <><p className="workbench-path">{op.program}</p><pre>{op.args?.join('\n')}</pre><p>工作目录：{op.cwd}</p>{op.environment?.length > 0 && <p>环境：{op.environment.map(entry => `${entry.name}=${entry.value}`).join(' · ')}</p>}<p>{op.warning}</p></> : <><p>{op.title || op.tool}</p><pre>{JSON.stringify(op.input, null, 2)}</pre><p>此授权不能替代文件或命令宿主的审批。</p></>}
    <p className="workbench-muted">{approval.expiresAt > 0 ? `本次有效，${new Date(approval.expiresAt).toLocaleTimeString()} 到期。` : '本次有效，不限时等待处理；停止任务后失效。'}</p>
    <div className="workbench-actions"><button disabled={busy} onClick={() => decide(approval, 'reject')}>拒绝</button><button disabled={busy} onClick={() => decide(approval, 'allow')}>允许一次</button></div>
  </section>;
}
function ExecutionEvent({ item, turnId, latest = false }) {
  const [open, setOpen] = useState(false);
  const value = item.data;
  if (item.type === 'plan.updated') return <ol>{(value.entries || []).map((entry, index) => <li key={index}>{entry.content} · {({ pending: '待执行', in_progress: '执行中', completed: '完成' })[entry.status] || entry.status}</li>)}</ol>;
  const output = item.type === 'command.output' ? value : item.output?.data;
  const state = item.type === 'command.output' ? commandState(value) : value.status || 'unknown';
  const title = item.type === 'command.output' ? activityTitle({ ...value, kind: 'commandExecution' }) : activityTitle(value);
  const text = (value.content || []).filter(item => item.type === 'content' && item.content?.type === 'text').map(item => item.content.text).join('\n');
  const line = <>{active(state) ? <LoaderCircle size={14} className="workbench-activity-spinner" /> : state === 'completed' ? <Check size={14} /> : <CircleAlert size={14} />}<span className="workbench-operation-title">{title}</span>{state !== 'completed' && <span className="workbench-operation-state">{labels[state] || '状态未知'}</span>}<ChevronRight size={13} className="workbench-operation-chevron" /></>;
  return <details className="workbench-operation" data-status={state} data-latest={latest || undefined} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary className="workbench-activity-line" title={title} aria-label={`${title} · ${labels[state] || '状态未知'}`}>{line}{latest && <span className="workbench-operation-latest">最新</span>}</summary>
    {open && <div className="workbench-operation-detail">
      {value.title && <pre aria-label="调用内容">{value.title}</pre>}
      {text && <pre aria-label="调用详情">{text}</pre>}
      {value.error && <p>{value.error}</p>}
      {output && <CommandOutput turnId={turnId} value={output} inline />}
      {!value.title && !text && !output && <p>暂无详细记录。</p>}
    </div>}
  </details>;
}
function operationFailureReason(item) {
  if (!item) return '';
  if (item.data.error) return item.data.error;
  const output = item.output?.data.output || item.data.output || (item.data.content || []).map(block => block.type === 'content' && block.content?.type === 'text' ? block.content.text : '').join('\n');
  const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return (lines.find(line => /error|exception|not found|denied|错误|失败|拒绝|无法/i.test(line)) || lines[0] || '').slice(0, 300);
}
function ExecutionGroup({ group, turnId, live }) {
  const running = live || group.items.some(item => item.type === 'tool.updated' && active(item.data.status));
  const [expanded, setExpanded] = useState(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setExpanded(null); }, [running]);
  const tools = group.items.filter(item => item.type === 'tool.updated');
  const current = tools.findLast(item => active(item.data.status));
  const failures = group.items.filter(item => (item.type === 'command.output' ? commandState(item.data) : item.data.status) === 'failed');
  const failureReason = failures.map(operationFailureReason).find(Boolean);
  // Keep unfinished operations and the current plan visible even during parallel work.
  const recent = group.items.filter((item, index) => index >= group.items.length - 3 || item.type === 'plan.updated' || item.type === 'tool.updated' && active(item.data.status));
  const visible = running && !showAll ? recent : group.items;
  const hidden = group.items.length - visible.length;
  const latest = live ? group.items.findLast(item => item.type !== 'plan.updated') : null;
  return <><details className="workbench-execution" open={expanded ?? running} onToggle={event => {
    if (event.target !== event.currentTarget) return;
    if (event.currentTarget.open !== (expanded ?? running)) setExpanded(event.currentTarget.open);
  }}><summary><ChevronRight size={14} /><span>{running ? current ? '正在执行' : '最近操作' : '执行过程'}</span><span className="workbench-activity-count">{tools.length || group.items.filter(item => item.type === 'command.output').length} 次操作</span>{failures.length > 0 && <span className="workbench-failure-count">{failures.length} 项失败</span>}</summary>
    <div className="workbench-activity-list">
      {visible.map(item => <div className="workbench-event" data-status={item.data.status} key={item.seq}><ExecutionEvent item={item} turnId={turnId} latest={item === latest} /></div>)}
      {hidden > 0 && <button type="button" className="workbench-earlier-activity" onClick={() => setShowAll(true)}>查看全部 {group.items.length} 项操作</button>}
      {running && showAll && group.items.length > recent.length && <button type="button" className="workbench-earlier-activity" onClick={() => setShowAll(false)}>只看最近操作</button>}
    </div>
  </details>{failures.length > 0 && <div className="workbench-execution-warning" role="status"><CircleAlert size={14} /><div><span>有操作失败{live ? '，Agent 正在继续处理' : ''}</span>{failureReason && <p>{failureReason.slice(0, 300)}</p>}<button type="button" onClick={() => { setExpanded(true); setShowAll(true); }}>查看失败记录</button></div></div>}</>;
}
function turnDuration(turn, now = Date.now()) {
  const end = active(turn.state) ? now : turn.finishedAt;
  if (!Number.isFinite(end) || !Number.isFinite(turn.createdAt)) return '';
  const elapsed = Math.max(0, Math.floor((end - turn.createdAt) / 1000));
  return elapsed < 60 ? `${elapsed} 秒` : `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒`;
}
function TurnStatus({ turn, groups, events, imageConversation }) {
  const [now, setNow] = useState(Date.now);
  const running = active(turn.state);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const duration = turnDuration(turn, now);
  const tools = groups.flatMap(group => group.items).filter(item => item.type === 'tool.updated');
  const current = tools.findLast(item => active(item.data.status));
  const thinking = groups.at(-1)?.items[0].type === 'reasoning.delta';
  let description = labels[turn.state] || turn.state;
  if (turn.state === 'running') {
    if (imageConversation) description = imageTurnStatus(turn, events, tools);
    else if (current) description = activityTitle(current.data);
    else if (thinking) description = '模型思考中';
    else description = tools.length ? '正在继续处理' : '正在等待引擎响应';
  }
  return <div className="workbench-turn-state" data-state={turn.state} data-image={imageConversation || undefined} role={running && !imageConversation ? 'status' : undefined}>
    <span className="workbench-status-label" role={running && imageConversation ? 'status' : undefined}>{running && !imageConversation && <span className="workbench-working-dot" aria-hidden="true" />}{description}</span>
    {running && duration && <span className="workbench-elapsed">本轮已用时 {duration}</span>}
    {running && imageConversation && <span className="workbench-image-progress" aria-hidden="true" />}
    {turn.state === 'unknown' && <span>{imageConversation ? '请先核对本轮的图片结果，再决定是否重试。' : '不会自动重发，请先核对文件和命令结果。'}</span>}
  </div>;
}
function FileReference({ artifact, id, href, onPreview }) {
  const filename = artifact?.metadata.filename || `附件-${id}.txt`;
  const extension = /\.([^.]+)$/.exec(filename)?.[1].toUpperCase() || '文件';
  const bytes = artifact?.byteSize;
  const size = !Number.isFinite(bytes) ? '' : bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  const pdf = artifact?.mimeType === 'application/pdf' || /\.pdf$/i.test(filename);
  return <button type="button" className="workbench-file-reference" title={`预览 ${filename}`} aria-label={`预览附件 ${filename}`} onClick={() => onPreview({ filename, href, pdf })}>
    <FileText size={20} aria-hidden="true" />
    <span className="workbench-file-info"><span className="workbench-file-name">{artifact?.metadata.filename || '文字参考'}</span><span className="workbench-file-meta">{[extension, size].filter(Boolean).join(' · ')}</span></span>
  </button>;
}
function ProcessFold({ turn, groups }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const pin = useRef(null);
  const label = `用时 ${turnDuration(turn)}`.trim();
  const failures = groups.flatMap(group => group.items).filter(item => (item.type === 'command.output' ? commandState(item.data) : item.data.status) === 'failed').length;
  useLayoutEffect(() => {
    const top = pin.current;
    const button = root.current?.querySelector('.workbench-process-toggle');
    const scroller = root.current?.closest('.workbench-scroll');
    if (top == null || !button || !scroller) return;
    let frame = 0;
    const started = performance.now();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const adjust = () => {
      const delta = button.getBoundingClientRect().top - top;
      if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
    };
    adjust();
    if (reduce) return;
    const tick = () => {
      adjust();
      if (performance.now() - started < 320) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return <div className="workbench-process" data-open={open ? '' : undefined} ref={root}>
    <button type="button" className="workbench-process-toggle" aria-expanded={open} onClick={event => { pin.current = event.currentTarget.getBoundingClientRect().top; setOpen(value => !value); }}><span>{label}</span>{failures > 0 && <span className="workbench-failure-count">过程含 {failures} 项失败</span>}<ChevronRight size={14} /></button>
    <div className="workbench-process-rule" aria-hidden="true" />
    <div className="workbench-process-body"><div className="workbench-process-body-inner"><RawTurnGroups groups={groups} turn={turn} /></div></div>
  </div>;
}
function ProcessDetails({ groups, turn }) {
  const [open, setOpen] = useState(false);
  const items = groups.flatMap(group => group.items);
  const tools = items.filter(item => item.type === 'tool.updated' || item.type === 'command.output');
  const failures = tools.filter(item => (item.type === 'command.output' ? commandState(item.data) : item.data.status) === 'failed');
  const reason = operationFailureReason(failures.at(-1));
  return <div className="workbench-process-section">
    <details className="workbench-process-details" open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
      <summary><ChevronRight size={14} /><span>处理过程</span>{tools.length > 0 && <span>{tools.length} 次操作</span>}{failures.length > 0 && <span className="workbench-failure-count">{failures.length} 项失败</span>}</summary>
      <RawTurnGroups groups={groups} turn={turn} />
    </details>
    {!open && failures.length > 0 && <div className="workbench-execution-warning" role="status"><CircleAlert size={14} /><div><span>{failures.length} 项操作失败{active(turn.state) ? '，任务仍在进行' : ''}</span>{reason && <p>{reason.slice(0, 300)}</p>}<button type="button" onClick={() => setOpen(true)}>查看失败记录</button></div></div>}
  </div>;
}
function TurnGroups({ groups, turn }) {
  const sections = [];
  for (const group of groups) {
    const process = group.activity || group.items[0].type === 'reasoning.delta';
    const previous = sections.at(-1);
    if (process && previous?.process) previous.groups.push(group);
    else sections.push({ process, groups: [group] });
  }
  return sections.map(section => section.process && section.groups.some(group => group.items[0].type === 'reasoning.delta')
    ? <ProcessDetails groups={section.groups} turn={turn} key={section.groups[0].key} />
    : <RawTurnGroups groups={section.groups} turn={turn} key={section.groups[0].key} />);
}
function RawTurnGroups({ groups, turn }) {
  const lastActivity = groups.findLastIndex(group => group.activity);
  return groups.map((group, index) => group.activity ? <ExecutionGroup group={group} turnId={turn.id} live={active(turn.state) && index === lastActivity} key={group.key} /> : group.items[0].type === 'reasoning.delta' ? <WorkbenchReasoning item={group.items[0]} live={turn.state === 'running' && index === groups.length - 1} key={group.key} /> : <div className="workbench-event assistant" data-phase={group.items[0].data.phase} key={group.key}>{group.items[0].type === 'message.delta' ? <WorkbenchMarkdown>{group.items[0].data.text}</WorkbenchMarkdown> : <p role="alert">{group.items[0].data.error}</p>}</div>);
}
function groupImageTurns(turns) {
  const groupsByTurn = new Map();
  const groups = [];
  for (const turn of turns) {
    // Redraw request keys persist the source turn, including for existing conversations.
    const sourceId = turn.input.redraw?.sourceTurnId ?? /^redraw-(\d+)-after-\d+$/.exec(turn.requestKey)?.[1];
    let group = groupsByTurn.get(Number(sourceId));
    if (!group || !turn.input.redraw && group[0].input.text !== turn.input.text) {
      group = [];
      groups.push(group);
    }
    group.push(turn);
    groupsByTurn.set(turn.id, group);
  }
  return groups;
}
function nearBottom(view) {
  return view.scrollHeight - view.scrollTop - view.clientHeight < 80;
}

function ConversationScroll({ scroll, follows, onJump, children }) {
  const content = useRef(null);
  const [showJump, setShowJump] = useState(false);
  useLayoutEffect(() => {
    const view = scroll.current;
    // Images, Markdown and composer resizing can change the distance without a scroll event.
    const observer = new ResizeObserver(() => setShowJump(!nearBottom(view)));
    observer.observe(view);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [scroll]);

  function jumpToBottom() {
    onJump();
    follows.current = true;
    scroll.current.scrollTop = scroll.current.scrollHeight;
    setShowJump(false);
  }

  return <div className="workbench-history">
    <div className="workbench-scroll" ref={scroll} onScroll={event => {
      follows.current = nearBottom(event.currentTarget);
      setShowJump(!follows.current);
    }}>
      <div ref={content}>{children}</div>
    </div>
    {showJump && <IconButton className="workbench-jump-bottom" icon={ArrowDown} label="回到底部" onClick={jumpToBottom} />}
  </div>;
}

function Timeline({ turns, iterations, events, artifacts, sessionId, imageConversation, drawing, reuseDisabled, redraw, editRedraw, copyImageInput, busy, renderResults, onImageMenu, onPromptMenu, continueIteration }) {
  const [preview, setPreview] = useState(null);
  const [filePreview, setFilePreview] = useState(null);
  const artifactUrl = id => apiUrl(`${base}/artifacts/${id}/content?sessionId=${sessionId}`);
  const turnGroups = imageConversation ? groupImageTurns(turns) : turns.map(turn => [turn]);
  const imageOrder = new Map();
  if (imageConversation) {
    for (const artifact of artifacts) {
      if (artifact.type === 'image' && artifact.turnId) imageOrder.set(artifact.turnId, Math.min(imageOrder.get(artifact.turnId) ?? Infinity, artifact.id));
    }
  }
  const sessionBusy = turns.some(turn => active(turn.state));
  function renderOutput(turn, hasInput = true) {
    const groups = workbenchTimeline(events, turn);
    // Once a reply is done, keep that reply visible and fold the earlier thoughts and tool calls.
    const answerAt = active(turn.state) ? -1 : groups.findLastIndex(group => !group.activity && group.items[0].type === 'message.delta');
    const folded = answerAt > 0;
    const showConversation = hasInput || turn.state !== 'completed' || !imageOrder.has(turn.id);
    return <>
      {showConversation && <>
        {folded && <ProcessFold turn={turn} groups={groups.slice(0, answerAt)} />}
        <TurnGroups groups={folded ? groups.slice(answerAt) : groups} turn={turn} />
      </>}
      {turn.data?.imageTaskId && turn.state === 'failed' && turn.data.error && <p role="alert">{turn.data.error}</p>}
      {renderResults(turn, !imageConversation && turn.state === 'completed' && answerAt >= 0)}
      <TurnStatus turn={turn} groups={groups} events={events} imageConversation={imageConversation} />
      <WorkbenchChanges turn={turn} sessionBusy={sessionBusy} revision={events.filter(event => event.turnId === turn.id && ['file.changed', 'file.native_diff', 'engine.diff', 'workspace.changed'].includes(event.type)).at(-1)?.seq || 0} />
    </>;
  }
  function renderGroup([turn, ...redraws], run) {
    const generating = active(turn.state) || redraws.some(attempt => active(attempt.state));
    const latest = redraws.at(-1) ?? turn;
    const reuse = imageConversation && (!generating || copyImageInput) && <WorkbenchRedraw turn={turn} latest={latest} drawing={drawing}
      generating={generating} busy={busy} disabled={reuseDisabled} redraw={redraw} edit={editRedraw} copy={copyImageInput} />;
    redraws.sort((a, b) => (imageOrder.get(a.id) ?? Infinity) - (imageOrder.get(b.id) ?? Infinity) || a.id - b.id);
    return <section className="workbench-turn" key={turn.id}>
      <div data-turn-id={turn.id}>
        {run ? <IterationRound turn={turn} run={run} onPromptMenu={onPromptMenu} reuse={reuse}>
          {renderOutput(turn)}
        </IterationRound> : <>
          <div className="workbench-message user">
            {!!turn.input.artifactIds?.length && <div className="workbench-message-references">{turn.input.artifactIds.map(id => {
              const artifact = artifacts.find(item => item.id === id);
              return artifact?.type !== 'image' ? <FileReference key={id} artifact={artifact} id={id} href={artifactUrl(id)} onPreview={setFilePreview} /> : <button type="button" key={id} aria-label="查看参考图" onContextMenu={event => onImageMenu(event, artifact)} onClick={() => setPreview(artifact)}><img loading="lazy" src={artifactUrl(id)} alt="本轮参考图" /></button>;
            })}</div>}
            <p onContextMenu={imageConversation ? event => onPromptMenu(event, turn.input.text) : undefined}>{turn.input.text}</p>
          </div>
          {reuse}
          {renderOutput(turn)}
        </>}
      </div>
      {redraws.map((attempt, index) => {
        const changed = attempt.input.text !== turn.input.text || attempt.input.imageGuide?.instruction !== turn.input.imageGuide?.instruction;
        const prompt = changed && <details><summary>本次再抽提示词</summary>
          {attempt.input.imageGuide && <p className="iteration-directive">{attempt.input.imageGuide.instruction}</p>}
          <p onContextMenu={event => onPromptMenu(event, attempt.input.text)}>{attempt.input.text}</p>
        </details>;
        return <div key={attempt.id} data-turn-id={attempt.id}>
          {run ? <div className="iteration-redraw-label">第 {turn.input.iteration.round} 轮 · 再抽第 {index + 1} 张</div> : prompt}
          {renderOutput(attempt, changed)}
          {run && prompt}
        </div>;
      })}
    </section>;
  }
  return <div className="workbench-timeline" aria-label="执行时间线">
    {iterations?.length ? withImageIterations(turnGroups, iterations).map(({ group, run, groups }) => run
      ? <WorkbenchImageIteration key={run.key} run={run} groups={groups} artifacts={artifacts} artifactUrl={artifactUrl}
          drawing={drawing} onPreview={setPreview} renderGroup={renderGroup} onContinue={reuseDisabled ? null : continueIteration} />
      : renderGroup(group)) : turnGroups.map(group => renderGroup(group))}
    {preview && <WorkbenchImagePreview title="参考图" closeLabel="关闭参考图" src={artifactUrl(preview.id)} alt="本轮参考图" dimensions={preview.metadata} onContextMenu={event => onImageMenu(event, preview)} onClose={() => setPreview(null)} />}
    {filePreview && <WorkbenchFilePreview file={filePreview} onClose={() => setFilePreview(null)} />}
  </div>;
}
export default function AgentWorkbench({ spaces, currentSpace, onSaved, onCreateContent, onOpen, sessionStream, unread }) {
  const spaceId = currentSpace?.id;
  const [status, setStatus] = useState(null), [sessions, setSessions] = useState([]), [projects, setProjects] = useState([]), [openProjects, setOpenProjects] = useState(() => readStoredSet(OPEN_PROJECTS_KEY) || new Set()), [expandedThreads, setExpandedThreads] = useState(() => readStoredSet(EXPANDED_THREADS_KEY) || new Set()), [selected, setSelected] = useState(null), [detail, setDetail] = useState(null), [events, setEvents] = useState([]);
  const [settings, setSettings] = useState(() => {
    const project = rememberedProject();
    return { kind: project?.kind === 'project' ? 'project' : 'scratch', projectId: project?.kind === 'project' ? project.projectId : null, projectPath: project?.kind === 'project' ? project.projectPath : '', projectName: project?.kind === 'project' ? project.projectName : '', engine: 'grok-build', model: preferredModel('grok-build'), nativeReadAccepted: false, effort: 'medium', approvalMode: rememberedApprovalMode('grok-build') };
  });
  const modelPinned = useRef(Boolean(rememberedModel('grok-build')));
  const projectPinned = useRef(false);
  const [startMode, setStartMode] = useState('chat');
  const lastImageDraft = useRef('image');
  const [contextMenu, setContextMenu] = useState(null);
  const [savedPrompt, setSavedPrompt] = useState(null);
  useEffect(() => {
    if (!savedPrompt) return;
    const timer = setTimeout(() => setSavedPrompt(null), 4000);
    return () => clearTimeout(timer);
  }, [savedPrompt]);
  const [searchTarget, setSearchTarget] = useState(null);
  const [newDrafts, setNewDrafts] = useState({ chat: { text: '', files: [] }, image: { text: '', files: [] } });
  const newDraft = newDrafts[startMode];
  const mixerMemories = useRef(new Map());
  const mixerKey = selected || newDraft?.mixerKey || startMode;
  if (!mixerMemories.current.has(mixerKey)) mixerMemories.current.set(mixerKey, createPromptMixerMemory());
  const mixerMemory = mixerMemories.current.get(mixerKey);
  const imageEngines = status?.imageEngines || [];
  const imageEngineLabel = id => imageEngines.find(engine => engine.id === id)?.label || id;
  const imageEngine = newDraft.engine || newDrafts.image.engine || imageEngines[0]?.id;
  const { catalog: modelCatalog, load: loadEngineModels, connectAntigravity: connectAntigravityAccount } = useWorkbenchModels(status?.engines, status?.agentWorkbenchEnabled);
  const refinerCodex = useWorkbenchModels(status?.engines.filter(engine => engine.id === 'codex-cli'),
    status?.separateRefinerCli && status.agentWorkbenchEnabled, true);
  const refinerCatalog = { engines: (status?.engines || []).filter(({ id }) => id === 'codex-cli' || id === 'grok-build'),
    catalog: status?.separateRefinerCli ? { ...modelCatalog, 'codex-cli': refinerCodex.catalog['codex-cli'] } : modelCatalog,
    defaultModel: status?.promptRefinerDefault,
    load: (engine, retry) => status?.separateRefinerCli && engine === 'codex-cli' ? refinerCodex.load(engine, retry) : loadEngineModels(engine, retry) };
  const refinerModels = { ...refinerCatalog, preference: useRefinerPreference(refinerCatalog) };
  const models = modelCatalog[settings.engine]?.models || [];
  useEffect(() => {
    const value = modelCatalog[settings.engine];
    if (value?.models?.length) setSettings(previous => {
      if (previous.engine !== settings.engine) return previous;
      const sessionModel = sessions.find(session => session.purpose !== 'workflow' && !session.data.imageConversation && session.engine === settings.engine)?.data?.model || '';
      const model = preferredModel(settings.engine, { current: modelPinned.current || !sessionModel ? previous.model : '', models: value.models, sessionModel, defaultModel: value.defaultModel });
      return model === previous.model ? previous : { ...previous, model };
    });
  }, [modelCatalog, settings.engine]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [railOpen, setRailOpen] = useState(false);
  const [sessionsCollapsed, setSessionsCollapsed] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 900px)').matches);
  const railButton = useRef(null);
  const newChatButton = useRef(null);
  const showSessions = narrow ? railOpen : !sessionsCollapsed;
  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)');
    const update = () => { setNarrow(media.matches); setRailOpen(false); };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!railOpen) return;
    newChatButton.current?.focus({ preventScroll: true });
    const dismiss = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      setRailOpen(false);
      railButton.current?.focus();
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [railOpen]);
  const imageLibrary = useRef(null);
  const fileInput = useRef(null), scroll = useRef(null), follows = useRef(true), sending = useRef(false), detailLoad = useRef(0), sessionTitle = useRef('任务'), sessionNotices = useRef(new Map());
  sessionTitle.current = detail?.session?.data?.title || '任务';
  const editor = useWorkbenchDraft(selected, setError), draft = editor.value?.text || '';
  const { ref: textarea, element: promptElement, focus: focusTextarea } = useWorkbenchTextarea(draft);
  const change = value => {
    if (typeof value.model === 'string' && value.model) modelPinned.current = true;
    if ('kind' in value || 'projectId' in value) projectPinned.current = true;
    setSettings(previous => {
      const next = { ...previous, ...value };
      if ('kind' in value || 'projectId' in value) rememberProject(next);
      if (typeof value.approvalMode === 'string') rememberApprovalMode(value.engine || previous.engine, value.approvalMode);
      return next;
    });
  };
  function rememberSession(session) {
    if (!session || !Number.isFinite(session.id) || !Number.isFinite(session.revision)) return;
    const previous = sessionNotices.current.get(session.id);
    if (!previous || session.revision >= previous.revision) sessionNotices.current.set(session.id, session);
  }
  function applyDetail(value) {
    if (!value?.session) return;
    if (value.draft) editor.hydrate(value.session.id, value.draft);
    rememberSession(value.session);
    setDetail(current => current?.session.id === value.session.id && current.session.revision > value.session.revision ? current : value);
    setSessions(previous => previous.map(session => session.id === value.session.id && session.revision > value.session.revision ? session : session.id === value.session.id ? value.session : session));
  }
  const refresh = async () => {
    const [state, list, saved] = await Promise.all([request(base + '/status'), request(base + '/sessions'), request(base + '/workspaces')]);
    setStatus(state); setSessions(applySessionNotices(list.sessions, sessionNotices.current)); setProjects(saved.projects);
    if (readStoredSet(OPEN_PROJECTS_KEY) === null && saved.projects?.length) {
      const initial = new Set(saved.projects.map(item => item.id));
      setOpenProjects(initial);
      writeStoredSet(OPEN_PROJECTS_KEY, initial);
    }
    setSettings(previous => {
      const sessionModel = list.sessions.find(session => session.purpose !== 'workflow' && !session.data.imageConversation && session.engine === previous.engine)?.data?.model || '';
      const project = projectPinned.current ? null : preferredProject(saved.projects, list.sessions);
      const next = { ...previous, ...(project || {}), model: preferredModel(previous.engine, { current: modelPinned.current || !sessionModel ? previous.model : '', sessionModel, defaultModel: state.engines.find(value => value.id === previous.engine)?.model || '' }) };
      if (!hasRememberedApprovalMode(previous.engine)) {
        const prior = list.sessions.find(session => session.purpose !== 'workflow' && !session.data.imageConversation && session.engine === previous.engine && ['ask', 'auto', 'allow'].includes(session.policy?.approvalMode));
        if (prior) { rememberApprovalMode(previous.engine, prior.policy.approvalMode); next.approvalMode = prior.policy.approvalMode; }
      }
      return next;
    });
  };
  useEffect(() => {
    let current = 0;
    async function readStatus(event) {
      const sequence = ++current;
      try {
        const next = event.detail || await request(base + '/status');
        if (sequence === current) setStatus(next);
      } catch (failure) { if (sequence === current) setError(failure.message); }
    }
    window.addEventListener('jiva-workbench-settings-changed', readStatus);
    // Another local window can save defaults while this workbench is in the background.
    window.addEventListener('focus', readStatus);
    return () => {
      current++;
      window.removeEventListener('jiva-workbench-settings-changed', readStatus);
      window.removeEventListener('focus', readStatus);
    };
  }, []);
  function choose(id, mode = 'chat', turnId = null) {
    let nextMode = mode;
    if (mode === 'image') {
      const pending = [lastImageDraft.current, 'copy', 'reference'].find(key => newDrafts[key]?.files.length || newDrafts[key]?.text.trim());
      nextMode = pending || 'image';
    }
    if (nextMode !== 'chat') lastImageDraft.current = nextMode;
    setContextMenu(null);
    setSelected(id);
    setStartMode(nextMode);
    setRailOpen(false); setError('');
    setSearchTarget(turnId ? { sessionId: id, turnId } : null);
    follows.current = !turnId;
    if (!id && mode === 'chat') setSettings(previous => ({ ...previous, model: preferredModel(previous.engine, { current: modelPinned.current ? previous.model : '', models: modelCatalog[previous.engine]?.models || [], sessionModel: sessions.find(session => session.purpose !== 'workflow' && !session.data.imageConversation && session.engine === previous.engine)?.data?.model || '', defaultModel: modelCatalog[previous.engine]?.defaultModel || previous.model }) }));
    if (mode !== 'reference' && (!window.location.hash || window.location.hash.startsWith('#workbench'))) window.history.replaceState(window.history.state, '', id ? `#workbench?session=${id}` : '#workbench');
  }
  function updateNewDraft(patch) {
    setNewDrafts(current => ({ ...current, [startMode]: { ...current[startMode], ...patch } }));
  }
  function addPendingAttachments(files) {
    if (busy) { setError('请等待当前操作完成后再添加附件'); return; }
    if (startMode !== 'chat') {
      if (files.some(file => attachmentKind(file) !== 'image')) { setError('生图对话只接受图片附件'); return; }
      const limit = imageReferenceLimit(imageEngine);
      if (newDraft.files.length + files.length > limit) { setError(`参考图最多 ${limit} 张`); return; }
    }
    const problem = attachmentError(files, newDraft.files.length);
    if (problem) { setError(problem); return; }
    setError('');
    updateNewDraft({ files: [...newDraft.files, ...files.map(file => ({ key: crypto.randomUUID(), file }))] });
  }
  function removePendingAttachment(key) {
    updateNewDraft({ files: newDraft.files.filter(value => value.key !== key) });
  }
  function addPendingLibraryImages(images, added) {
    updateNewDraft({ files: [...newDraft.files, ...images.map(libraryImageReference)] });
    images.forEach(added);
  }
  useEffect(() => {
    refresh().catch(error => setError(error.message));
    const linked = () => {
      if (!window.location.hash.startsWith('#workbench')) return;
      const query = new URLSearchParams(window.location.hash.split('?')[1]);
      const artifactId = Number(query.get('referenceArtifact')), sourceSession = Number(query.get('sourceSession'));
      if (Number.isSafeInteger(artifactId) && artifactId > 0 && Number.isSafeInteger(sourceSession) && sourceSession > 0) {
        const original = `${base}/artifacts/${artifactId}/content?sessionId=${sourceSession}`;
        setNewDrafts(current => ({ ...current, reference: { mixerKey: original, text: '', engine: 'grok-build', files: [{ key: original, original, artifactId }] } }));
        choose(null, 'reference');
        return;
      }
      const imageId = Number(query.get('referenceImage')), spaceId = Number(query.get('spaceId'));
      if (Number.isSafeInteger(imageId) && imageId > 0 && Number.isSafeInteger(spaceId) && spaceId > 0) {
        const original = `/api/elements/${imageId}/image?spaceId=${spaceId}`;
        setNewDrafts(current => ({ ...current, reference: { mixerKey: original, text: '', files: [{ key: original, original, imageId }] } }));
        choose(null, 'reference');
        return;
      }
      const id = Number(query.get('session'));
      choose(id > 0 ? id : null);
      const turnId = Number(query.get('turn'));
      if (id > 0 && Number.isSafeInteger(turnId) && turnId > 0) {
        follows.current = false;
        setSearchTarget({ sessionId: id, turnId, result: true });
      }
    };
    linked(); window.addEventListener('hashchange', linked); return () => window.removeEventListener('hashchange', linked);
  }, []);
  useEffect(() => {
    setDetail(null); setEvents([]);
    if (!selected) return;
    let stopped = false, baselineReady = false, baseline = 0, maxSeen = 0;
    const load = () => {
      const token = ++detailLoad.current;
      return request(`${base}/sessions/${selected}`).then(value => {
        if (!stopped && token === detailLoad.current) {
          applyDetail(value);
          // The first snapshot is history. Later events past this cursor are new.
          if (!baselineReady) { baselineReady = true; baseline = Math.max(Number(value.session.seq) || 0, maxSeen); }
        }
      }).catch(error => { if (!stopped && token === detailLoad.current) setError(error.message); });
    };
    load(); const timer = setInterval(load, 1000);
    const stream = new EventSource(apiUrl(`${base}/sessions/${selected}/events?after=0`));
    stream.onmessage = event => { try {
      const item = JSON.parse(event.data);
      if (stopped) return;
      setEvents(previous => previous.some(e => e.seq === item.seq) ? previous : [...previous, item]);
      if (['turn.finished', 'artifact.created'].includes(item.type) || item.type.startsWith('iteration.')) void load();
      maxSeen = Math.max(maxSeen, item.seq || 0);
      if (!baselineReady || !(item.seq > baseline)) return;
      baseline = item.seq;
      if (item.type === 'approval.requested') notifyDesktop(selected, sessionTitle.current, '需要你的批准');
    } catch { if (!stopped) setError('事件格式无效，请刷新会话'); } };
    return () => { stopped = true; clearInterval(timer); stream.close(); };
  }, [selected]);
  useEffect(() => {
    if (!sessionStream) return;
    const receive = event => {
      try {
        const notice = JSON.parse(event.data);
        rememberSession(notice);
        setSessions(previous => applySessionNotice(previous, notice));
      } catch { /* a malformed frame must not blank the sidebar */ }
    };
    sessionStream.addEventListener('message', receive);
    return () => sessionStream.removeEventListener('message', receive);
  }, [sessionStream]);
  useEffect(() => {
    if (!status || !unread.size) return;
    // A different window can finish a session created after this sidebar loaded.
    const listed = new Set(sessions.map(session => session.id));
    const oldest = sessions.length >= 200 ? sessions.at(-1).id : 0;
    if (![...unread.keys()].some(id => id > oldest && !listed.has(id))) return;
    const controller = new AbortController();
    request(base + '/sessions', { signal: controller.signal }).then(list => {
      if (!controller.signal.aborted) setSessions(applySessionNotices(list.sessions, sessionNotices.current));
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [unread, status]);
  useLayoutEffect(() => {
    if (!searchTarget || detail?.session.id !== searchTarget.sessionId) return;
    // Earlier turns acquire their height as event history is replayed.
    if (!events.some(event => event.turnId === searchTarget.turnId && (!searchTarget.result || event.type === 'turn.finished'))) return;
    const turn = scroll.current?.querySelector(`[data-turn-id="${searchTarget.turnId}"]`);
    if (turn) {
      follows.current = false;
      if (searchTarget.result) {
        const run = detail.imageIterations?.find(item => item.lastTurnId === searchTarget.turnId && item.key === unread.get(selected)?.iterationKey);
        const summary = run && turn.closest('.image-iteration')?.querySelector('.iteration-summary');
        (summary || resultElement(turn)).scrollIntoView({ block: 'center' });
      }
      else turn.scrollIntoView({ block: 'start' });
      setSearchTarget(null);
    }
  }, [searchTarget, detail?.session.id, detail?.turns, events, unread, selected]);
  useEffect(() => { if (!searchTarget && follows.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [events, detail?.turns.length, selected, searchTarget]);
  const unreadResult = unread.get(selected);
  useVisibleResult(scroll, unreadResult, detail, unreadResult && status?.agentWorkbenchEnabled && !railOpen &&
    (detail?.session.data.imageConversation || events.some(event => event.seq === unreadResult.seq)));
  async function runBusyAction(fn) {
    if (sending.current) throw new Error('请等待当前操作完成');
    sending.current = true; setBusy(true); setError('');
    try { await fn(); } finally { sending.current = false; setBusy(false); }
  }
  async function action(fn) {
    if (!sending.current) await runBusyAction(fn).catch(error => setError(error.message));
  }
  function setSessionPlacement(id, placement, onSaved, onError = setError) {
    return runBusyAction(async () => {
      const list = await request(`${base}/sessions/${id}/placement`, { method: 'PUT', body: JSON.stringify({ placement }) });
      setSessions(applySessionNotices(list.sessions, sessionNotices.current));
      if (placement === 'archived' && selected === id) choose(null);
      onSaved();
    }).catch(error => onError(error.message));
  }
  const loadModels = () => loadEngineModels(settings.engine);
  const loadSessionModels = () => loadEngineModels(detail?.session.engine);
  function changeSessionModel(patch) {
    const data = detail?.session.data;
    if (!data) return;
    const model = patch.model || data.model;
    const effort = patch.effort || data.effort;
    if (patch.model) {
      rememberModel(detail.session.engine, patch.model);
      modelPinned.current = true;
      setSettings(previous => previous.engine === detail.session.engine ? { ...previous, model: patch.model } : previous);
    }
    if (model === data.model && effort === data.effort) return;
    void action(async () => {
      const saved = await request(`${base}/sessions/${selected}`, { method: 'PATCH', body: JSON.stringify({ model, effort }) });
      setDetail(current => current?.session.id === saved.id ? { ...current, session: saved } : current);
      setSessions(current => current.map(item => item.id === saved.id ? saved : item));
    });
  }
  async function createProject(value) {
    let workspace;
    await action(async () => {
      const projectName = typeof value.name === 'string' ? value.name.trim() : '';
      workspace = await post('/workspaces', { kind: 'project', path: value.path, ...(projectName ? { name: projectName } : {}), trusted: true });
      setProjects(current => [workspace, ...current.filter(item => item.id !== workspace.id)]);
      change({ kind: 'project', projectId: workspace.id, projectPath: workspace.path, projectName: workspace.name });
      setOpenProjects(current => { const next = new Set(current).add(workspace.id); writeStoredSet(OPEN_PROJECTS_KEY, next); return next; });
    });
    return workspace;
  }
  function chooseProject(project) {
    change({ kind: 'project', projectId: project.id, projectPath: project.path, projectName: project.name });
    setOpenProjects(current => { const next = new Set(current); if (next.has(project.id)) next.delete(project.id); else next.add(project.id); writeStoredSet(OPEN_PROJECTS_KEY, next); return next; });
  }
  function selectEngine(engine) {
    const value = modelCatalog[engine];
    change({ engine, model: preferredModel(engine, { models: value?.models || [], sessionModel: sessions.find(session => session.purpose !== 'workflow' && !session.data.imageConversation && session.engine === engine)?.data?.model || '', defaultModel: value?.defaultModel || '' }), nativeReadAccepted: false, approvalMode: rememberedApprovalMode(engine) });
    void loadEngineModels(engine);
  }
  async function connectAntigravity() {
    await action(connectAntigravityAccount);
  }
  async function startIteration(id, saved, { target, rules, limit, selection, imageEngine, guided }) {
    const targetId = target.file ? (await uploadAttachment(id, target.file)).id : target.key;
    mixerMemory.update({ reverseTarget: { key: targetId, original: `${base}/artifacts/${targetId}/content?sessionId=${id}` } });
    await post(`/sessions/${id}/image-iterations`, { requestKey: crypto.randomUUID(), targetId, artifactIds: saved.attachments,
      rules, limit, selection, imageEngine, guided, qwenParameters: imageEngine === 'comfyui-qwen' ? saved.qwenParameters : undefined });
    follows.current = true;
    setSearchTarget(null);
  }
  async function create(authorization) {
    await action(async () => {
      const { text } = newDraft;
      const files = [];
      for (const attachment of newDraft.files) {
        if (attachment.file) { files.push(attachment.file); continue; }
        files.push(await readReferenceImage(attachment));
      }
      let session;
      if (startMode !== 'chat') {
        session = await post('/sessions/image', { engine: imageEngine });
      } else {
        const { kind, projectId, projectPath, projectName, engine, model, effort, approvalMode } = settings;
        const { trusted, nativeReadAccepted } = authorization;
        const workspace = kind === 'project' && projectId ? { id: projectId } : await post('/workspaces', { kind, path: projectPath, name: projectName, trusted });
        session = await post('/sessions', { workspaceId: workspace.id, engine, model, effort, approvalMode, nativeReadAccepted, title: text.trim().split('\n')[0].slice(0, 60) || projectName || '不在项目中工作' });
      }
      // Save the initial task before submitting so a failed send can be resumed
      // from the existing session instead of creating or sending it again.
      let value = await request(`${base}/sessions/${session.id}`);
      const attachments = [];
      let uploadError;
      for (const file of files) {
        try {
          const artifact = await uploadAttachment(session.id, file);
          attachments.push(artifact.id);
        } catch (error) { uploadError = error; break; }
      }
      if (text.trim() || attachments.length) {
        const saved = await request(`${base}/sessions/${session.id}/draft`, { method: 'PUT', body: JSON.stringify({ revision: value.draft.revision, text, attachments,
          promptModel: session.data.imageConversation ? refinerModels.preference.choice : undefined,
          qwenParameters: session.engine === 'comfyui-qwen' ? newDraft.qwenParameters : undefined }) });
        value = { ...value, draft: saved };
      }
      if (startMode !== 'chat') {
        mixerMemories.current.set(session.id, mixerMemory);
        mixerMemories.current.delete(mixerKey);
      }
      updateNewDraft({ text: '', files: [], qwenParameters: undefined });
      editor.hydrate(session.id, value.draft); choose(session.id);
      await refresh();
      if (uploadError) throw new Error(`${uploadError.message}。任务和成功上传的附件已保存，请重新添加失败及尚未上传的文件。`);
      if (authorization.iteration) {
        await startIteration(session.id, value.draft, authorization.iteration);
      } else if (value.draft.text.trim()) {
        await post(`/sessions/${session.id}/turns`, { text: value.draft.text, artifactIds: value.draft.attachments, qwenParameters: value.draft.qwenParameters, requestKey: value.draft.requestKey });
        const latest = await request(`${base}/sessions/${session.id}`); editor.submitted(session.id, latest.draft); applyDetail(latest);
      }
    });
  }
  async function send(event) {
    event.preventDefault(); if (!draft.trim() || current || busy || imageTurnRunning || missingReference || needsGeminiLogin) return;
    await action(async () => {
      const saved = await editor.flush(selected);
      await post(`/sessions/${selected}/turns`, { text: saved.text, artifactIds: saved.attachments, qwenParameters: saved.qwenParameters,
        imageEngine: imageConversation ? conversationEngine : undefined, requestKey: saved.requestKey, freshImageContext: saved.freshImageContext });
      const value = await request(`${base}/sessions/${selected}`);
      editor.submitted(selected, value.draft); applyDetail(value); follows.current = true;
    });
  }
  const current = detail?.turns.find(turn => active(turn.state));
  const reloadDetail = async () => {
    const token = ++detailLoad.current;
    const value = await request(`${base}/sessions/${selected}`);
    if (token === detailLoad.current) applyDetail(value);
    return value;
  };
  function changeSessionApprovalMode(mode) {
    return action(async () => {
      const saved = await saveApprovalMode({
        session: detail.session, turn: current, mode, reload: reloadDetail,
        save: revision => request(`${base}/sessions/${selected}/policy`, {
          method: 'PUT', body: JSON.stringify({ revision, approvalMode: mode }),
        }),
      });
      rememberApprovalMode(saved.engine, saved.policy?.approvalMode);
      detailLoad.current += 1;
      setDetail(previous => previous?.session.id === saved.id ? { ...previous, session: saved } : previous);
      setSessions(previous => previous.map(item => item.id === saved.id ? saved : item));
      await reloadDetail();
    });
  }
  // Grok forwards image blocks even though its ACP flag says otherwise; other
  // engines that reported no image input must not get a turn that fails later.
  const imageConversation = detail?.session.data.imageConversation === true;
  const imagesUnsupported = Boolean(detail && !imageConversation && detail.session.engine !== 'grok-build' && detail.session.capabilities?.images === false);
  function openImageMenu(event, artifact) {
    if (!imageConversation || !artifact || !imageEngines.length) return;
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, dialog: event.target.closest('dialog[open]'), artifact, sessionId: detail.session.id });
  }
  function openPromptMenu(event, prompt) {
    const selection = window.getSelection();
    let text = prompt;
    if (selection?.rangeCount && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      if (event.currentTarget.contains(range.commonAncestorContainer)) text = range.toString();
      else if (range.intersectsNode(event.currentTarget)) return;
    }
    if (!text.trim()) return;
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, text });
  }
  function savePrompt(text) {
    setContextMenu(null);
    setSavedPrompt(null);
    return action(async () => {
      const element = await request(`/api/elements?spaceId=${spaceId}`, { method: 'POST', body: JSON.stringify({ body: text }) });
      setSavedPrompt(element);
      onSaved();
    });
  }
  const conversationEngine = editor.value?.imageEngine ?? detail?.session.engine;
  const taskImage = imageConversation && usesImageTask(conversationEngine);
  const iterationKey = detail?.session.data.imageIterationKey;
  const activeRun = detail?.imageIterations?.find(run => run.key === iterationKey);
  const activeEngine = current ? current.input.imageEngine ?? detail.session.engine :
    activeRun ? activeRun.imageEngine ?? detail.session.engine : conversationEngine;
  const imageOptions = imageEngineOptions(imageEngines, editor.value?.attachments.length ?? 0);
  // Older sessions only recorded the model alongside their comparisons.
  const promptChoice = editor.value?.promptModel !== undefined ? editor.value.promptModel :
    detail?.imageIterations?.at(-1)?.selection ?? refinerModels.preference.choice;
  const conversationModels = { ...refinerModels, preference: { choice: promptChoice, setPreference: promptModel => saveImageChoice({ promptModel }) } };
  const comparison = promptChoice ?? refinerModels.defaultModel;
  const iterations = detail?.imageIterations;
  function saveImageChoice(change) {
    if (!editor.value || !imageConversation || current || iterationKey) return;
    editor.update(change, selected);
    void editor.flush(selected).catch(error => setError(error.message));
  }
  function selectConversationEngine(engine) {
    mixerMemory.update({ reverseEngine: undefined });
    saveImageChoice({ imageEngine: engine, freshImageContext: false,
      qwenParameters: engine === 'comfyui-qwen' ? detail.session.data.qwenParameters ?? {} : undefined });
  }
  const imageTurnRunning = Boolean(iterationKey || (taskImage || current?.input.redraw) && current);
  function copyImageInput(text, artifactIds = [], qwenParameters, imageEngine, iteration) {
    const source = detail.session;
    const files = artifactIds.map(artifactId => {
      const path = `${base}/artifacts/${artifactId}`, query = `?sessionId=${source.id}`;
      const name = detail.artifacts?.find(item => item.id === artifactId)?.metadata?.filename;
      return { key: artifactId, artifactId, name, original: path + '/content' + query, thumbnail: path + '/thumbnail' + query };
    });
    const engine = imageEngines.find(item => item.id === (imageEngine ?? conversationEngine))?.id ?? imageEngines[0].id;
    if (iteration) text = rebindCharacter(text, artifactIds.length, engine === 'comfyui-qwen');
    mixerMemories.current.delete('copy');
    setNewDrafts(previous => ({ ...previous, copy: { text, files, engine, qwenParameters } }));
    choose(null, 'copy');
  }
  function editRedraw(turn) {
    const attachments = [...(turn.input.artifactIds || [])];
    const text = turn.input.iteration ? rebindCharacter(turn.input.text, attachments.length, qwen) : turn.input.text;
    editor.update({ text, attachments, ...(qwen && { qwenParameters: turn.input.qwenParameters || {} }), freshImageContext: conversationEngine === 'codex-cli' });
    focusTextarea();
  }
  function continueIteration(run, { limit, imageEngine, target, references, guided }) {
    return runBusyAction(async () => {
      if (editor.value.saved !== editor.value.edit) await editor.flush(selected);
      const resolve = async item => item.file ? (await uploadAttachment(selected, item.file)).id : item.key;
      const targetId = await resolve(target), artifactIds = [];
      for (const item of references) artifactIds.push(await resolve(item));
      const next = await post(`/sessions/${selected}/image-iterations/${run.key}/continue`, {
        requestKey: crypto.randomUUID(), previousKey: run.continuation?.key ?? run.key, limit, selection: comparison, imageEngine, targetId, artifactIds, guided,
      });
      if (next.key !== run.key) follows.current = true;
      setSearchTarget(null);
      await reloadDetail();
    });
  }
  function redraw(turn, count, imageEngine) {
    return action(async () => {
      if (editor.value.saved !== editor.value.edit) await editor.flush(selected);
      // Resubmitting the same selection from the same history snapshot is idempotent.
      const requestKey = `redraw-${turn.id}-after-${detail.turns.at(-1).id}-count-${count}-${imageEngine}`;
      const { turns } = await post(`/sessions/${selected}/image-redraws`, { sourceTurnId: turn.id, count, imageEngine, requestKey });
      follows.current = false;
      setSearchTarget({ sessionId: selected, turnId: turns[0].id });
      await reloadDetail();
    });
  }
  const qwen = imageConversation && conversationEngine === 'comfyui-qwen';
  const missingReference = qwen && !editor.value?.attachments.length;
  const gemini = imageConversation && conversationEngine === 'antigravity-image';
  const needsGeminiLogin = gemini && modelCatalog['antigravity-acp']?.authRequired;
  const attachmentLimit = imageConversation ? imageReferenceLimit(conversationEngine) : maxWorkbenchAttachments;
  const sendLabel = taskImage ? (qwen || editor.value?.attachments.length ? '修改图片' : '生成图片') : '发送';
  async function appendAttachment(file, onAdded) {
    if (editor.value.attachments.length >= attachmentLimit) throw new Error(`附件最多 ${attachmentLimit} 个`);
    const artifact = await uploadAttachment(selected, file);
    editor.update({ attachments: [...editor.value.attachments, artifact.id] }, selected);
    onAdded?.();
    await editor.flush(selected);
    const value = await request(`${base}/sessions/${selected}`);
    setDetail(current => current?.session.id === selected ? value : current);
  }
  async function addLibraryImages(images, added) {
    if (busy || imageTurnRunning || !editor.value) throw new Error('请等待当前操作完成后再添加参考图');
    await runBusyAction(async () => {
      for (const item of images) {
        const file = await readReferenceImage(libraryImageReference(item));
        await appendAttachment(file, () => added(item));
      }
    });
  }
  async function attachFiles(files) {
    if (imageTurnRunning) return;
    const existing = editor.value?.attachments || [];
    if (imageConversation && files.some(file => attachmentKind(file) !== 'image')) { setError('生图对话只接受图片附件'); return; }
    if (imageConversation && existing.length + files.length > attachmentLimit) { setError(`参考图最多 ${attachmentLimit} 张`); return; }
    if (imagesUnsupported && files.some(file => attachmentKind(file) === 'image')) { setError('此引擎未声明支持图片输入，未添加附件；可以单独添加文本、代码或 PDF'); return; }
    const problem = attachmentError(files, existing.length);
    if (busy || !editor.value) { setError('请等待当前操作完成后再添加附件'); return; }
    if (problem) { setError(problem); return; }
    await action(async () => {
      for (const file of files) await appendAttachment(file);
    });
  }
  function removeSource(sourceId) {
    return action(async () => {
      const saved = await editor.flush(selected);
      const value = await request(`${base}/sessions/${selected}/wiki-sources/${sourceId}`, { method: 'DELETE', body: JSON.stringify({ revision: saved.revision }) });
      applyDetail(value);
    });
  }
  const stop = () => action(async () => {
    await post(iterationKey ? `/sessions/${selected}/image-iterations/${iterationKey}/cancel` : `/turns/${current.id}/cancel`);
    await reloadDetail();
  });
  useEffect(() => {
    const id = detail?.workspace?.kind === 'project' ? detail.workspace.id : null;
    if (!id) return;
    setOpenProjects(current => { if (current.has(id)) return current; const next = new Set(current).add(id); writeStoredSet(OPEN_PROJECTS_KEY, next); return next; });
  }, [detail?.session?.id]);
  const chats = sessions.filter(session => session.purpose !== 'workflow');
  const composingImage = !selected && startMode !== 'chat';
  const imageMenu = contextMenu?.artifact ? contextMenu : null;
  const referenceProblem = imageMenu && attachmentError([{ type: imageMenu.artifact.mimeType, size: imageMenu.artifact.byteSize }]);
  return <main aria-label="Agent 工作台" className="wiki-main workbench-page" data-c-surface="workbench">
    {error && <p role="alert" className="workbench-error">{error}</p>}
    {savedPrompt && <div className="toast-region"><Toast onClose={() => setSavedPrompt(null)}>已存进内容库</Toast></div>}
    {contextMenu?.text && <ContextMenu menu={contextMenu} label="提示词菜单" onClose={() => setContextMenu(null)}>
      <button type="button" role="menuitem" onClick={() => {
        setContextMenu(null);
        void navigator.clipboard.writeText(contextMenu.text).catch(error => setError(`复制失败：${error.message}`));
      }}><Copy size={16} />复制</button>
      <button type="button" role="menuitem" disabled={busy || !spaceId} onClick={() => savePrompt(contextMenu.text)}><BookPlus size={16} />存进内容库</button>
    </ContextMenu>}
    {imageMenu && <ContextMenu menu={imageMenu} label="会话图片菜单" onClose={() => setContextMenu(null)}>
      <button type="button" role="menuitem" disabled={busy || Boolean(referenceProblem)} title={referenceProblem || undefined} onClick={() => {
        window.location.hash = `workbench?referenceArtifact=${imageMenu.artifact.id}&sourceSession=${imageMenu.sessionId}`;
        setContextMenu(null);
      }}><ImagePlus size={16} />用此图生图…</button>
      <button type="button" role="menuitem" onClick={() => {
        setContextMenu(null);
        void copyImageToClipboard(apiUrl(`${base}/artifacts/${imageMenu.artifact.id}/content?sessionId=${imageMenu.sessionId}`)).catch(error => setError(`复制失败：${error.message}`));
      }}><Copy size={16} />复制图片</button>
    </ContextMenu>}
    <AgentShell className={`workbench-layout${railOpen ? " rail-open" : ""}${sessionsCollapsed ? " sessions-collapsed" : ""}`} sessionsClassName="workbench-sessions" sessionsLabel="工作台会话"
      header={<>
      <header className="workbench-topbar">
        {status?.agentWorkbenchEnabled && <button ref={railButton} className="icon-only workbench-rail-toggle" aria-label="切换会话列表"
          title={showSessions ? '收起会话列表' : '展开会话列表'} aria-expanded={showSessions}
          onClick={() => narrow ? setRailOpen(!railOpen) : setSessionsCollapsed(!sessionsCollapsed)}><PanelLeft size={18} /></button>}
        <div className="workbench-topbar-title">
          <strong>{composingImage ? '新建生图对话' : detail?.session.data.title || '新任务'}</strong>
          {imageConversation ? <ImageConversationModels engine={activeEngine} options={imageOptions} onEngine={selectConversationEngine}
            models={conversationModels} activeModel={activeRun?.selection} disabled={busy || !!current || !!iterationKey || !editor.value} />
            : !composingImage && detail && <span className="workbench-topbar-project" title={detail.workspace.path}><FolderOpen size={13} />{projectLabel(detail.workspace)}</span>}
        </div>
        {status?.agentWorkbenchEnabled && !showSessions && (selected || composingImage || imageEngines.length > 0) &&
          <button type="button" className="text-button workbench-quick-mode" disabled={busy}
            onClick={() => choose(null, selected || composingImage ? 'chat' : 'image')}>
            {selected || composingImage ? <><Plus size={16} />新对话</> : <><ImagePlus size={16} />生图</>}
          </button>}
      </header>
      {railOpen && <button type="button" className="workbench-rail-backdrop" aria-label="关闭会话列表" onClick={() => {
        setRailOpen(false);
        railButton.current?.focus();
      }} />}
      </>}
      sessions={status?.agentWorkbenchEnabled && <>
        <div className="workbench-rail-heading">
          <h2>工作台会话</h2>
          <WorkbenchSessionSearch sessions={chats} projects={projects} selected={selected} busy={busy} unread={unread}
            canCreateImage={imageEngines.length > 0} onChoose={choose} />
        </div>
        <button ref={newChatButton} className="workbench-new-chat" aria-current={!selected && !composingImage ? 'page' : undefined} onClick={() => choose(null)} disabled={busy}><Plus size={17} />新建会话</button>
        {imageEngines.length > 0 && <button type="button" className="workbench-new-chat" aria-current={composingImage ? 'page' : undefined} onClick={() => choose(null, 'image')} disabled={busy}><ImagePlus size={17} />新建生图对话</button>}
        <WorkbenchImageTimeline engineLabel={imageEngineLabel} busy={busy} onChoose={choose} />
        {projects.length > 0 && <p className="workbench-rail-title">项目</p>}
        {projects.map(project => {
          const threads = chats.filter(session => session.workspaceId === project.id);
          const open = openProjects.has(project.id);
          const shown = expandedThreads.has(project.id) ? threads : threads.slice(0, 5);
          return <div className="workbench-project-group" key={project.id}>
            <button type="button" className="workbench-project" aria-expanded={open} aria-current={!selected && settings.projectId === project.id ? 'true' : undefined} disabled={busy} onClick={() => chooseProject(project)}>{open ? <FolderOpen size={15} /> : <Folder size={15} />}<span className="workbench-thread-label">{project.name}</span></button>
            {open && shown.map(session => <button type="button" className="workbench-thread" key={session.id} aria-current={selected === session.id ? 'page' : undefined} disabled={busy} onClick={() => choose(session.id)}><span className="workbench-thread-label">{session.data.title}</span>{unread.has(session.id) && <UnreadResultDot />}<SessionStatus state={session.state} /></button>)}
            {open && threads.length > shown.length && <button type="button" className="workbench-more" disabled={busy} onClick={() => setExpandedThreads(current => { const next = new Set(current).add(project.id); writeStoredSet(EXPANDED_THREADS_KEY, next); return next; })}>展开显示</button>}
          </div>;
        })}
        <WorkbenchRecentSessions sessions={chats} selected={selected} busy={busy} onChoose={choose} onPlacement={setSessionPlacement}>
          {session => <>
            {session.data.imageConversation && <WorkbenchImageEngine engine={session.data.imageEngine ?? session.engine} label={imageEngineLabel(session.data.imageEngine ?? session.engine)} iconOnly />}
            <span className="workbench-thread-label">{session.data.title}</span>
            {unread.has(session.id) && <UnreadResultDot />}
            <SessionStatus state={session.state} />
          </>}
        </WorkbenchRecentSessions>
      </>}>
    {!status ? <p className="workbench-conversation" role="status">正在加载工作台…</p> : !status.agentWorkbenchEnabled ? <section className="workbench-empty"><h2>启用 Agent 工作台</h2><p>项目需要先确认信任；文件写入和命令逐次审批。已批准的命令使用当前用户权限运行。</p><button onClick={() => action(async () => { await request(base + '/settings', { method: 'PUT', body: JSON.stringify({ agentWorkbenchEnabled: true }) }); await refresh(); })} disabled={busy}>启用工作台</button><CreateContent space={currentSpace} onAdd={onCreateContent} busy={busy} /></section> : <>
      <section className="workbench-conversation" inert={railOpen || undefined}>
        {!selected ? <WorkbenchStart parameterControl={<QwenChatParameters key={startMode} value={newDraft.qwenParameters} onChange={qwenParameters => updateNewDraft({ qwenParameters })} disabled={busy} />} refinerModels={refinerModels} mixerMemory={mixerMemory} onCreateContent={onCreateContent} key={startMode} currentSpace={currentSpace} addLibraryImages={addPendingLibraryImages} imageConversation={composingImage} imageEngine={imageEngine} imageEngines={imageEngines} selectImageEngine={engine => updateNewDraft({ engine })} settings={settings} change={change} projects={projects} engines={status.engines} models={models} modelState={modelCatalog[composingImage && imageEngine === 'antigravity-image' ? 'antigravity-acp' : settings.engine]} retryModels={() => loadEngineModels(settings.engine, true)} text={newDraft.text} setText={text => updateNewDraft({ text })} busy={busy} create={create} createProject={createProject} selectEngine={selectEngine} loadModels={loadModels} connectAntigravity={connectAntigravity} files={newDraft.files} addFiles={addPendingAttachments} removeFile={removePendingAttachment} /> : !detail ? <p role="status">正在打开会话…</p> : <>

          <div className="workbench-session-grid">
            <div className="workbench-chat-column" data-image-iterations={!!iterations?.length || undefined}>
              <ConversationScroll scroll={scroll} follows={follows} onJump={() => setSearchTarget(null)}>
                {!!detail.session.data.wikiSources?.length && <div className="workbench-wiki-sources" role="group" aria-label="引用资料"><span>引用资料</span>{detail.session.data.wikiSources.map(source => <span key={source.id}><button type="button" key={source.id} title={source.label} onClick={() => onOpen(source.id, undefined, source.spaceId)}>{source.label}</button>{!detail.turns.length && <button disabled={busy || !editor.value} aria-label={`移除引用 ${source.label}`} onClick={() => removeSource(source.id)}>×</button>}</span>)}</div>}
                {!detail.turns.length && !detail.imageIterations?.length && <div className="workbench-chat-empty"><h3>{imageConversation ? '想生成什么图片？' : '准备好了'}</h3><p>{imageConversation ? '输入描述，或添加参考图并说明要怎么改。' : '在下方输入任务，开始这个会话。'}</p></div>}
                <Timeline turns={detail.turns} iterations={iterations} events={events} artifacts={detail.artifacts || []} sessionId={selected} imageConversation={imageConversation} onPromptMenu={openPromptMenu} onImageMenu={openImageMenu} reuseDisabled={busy || !!current || !!iterationKey || !editor.value}
                  drawing={{ engine: detail.session.engine, preferredEngine: editor.value?.imageEngine, comparison, engines: imageEngines, account: modelCatalog['antigravity-acp'], connect: connectAntigravity,
                    chooseImages: options => imageLibrary.current.chooseImages(options),
                    reference: key => ({ key, original: `${base}/artifacts/${key}/content?sessionId=${selected}` }), attachments: editor.value?.attachments ?? [] }}
                  continueIteration={detail.session.state === 'ready' ? continueIteration : null}
                  redraw={redraw} editRedraw={editRedraw} busy={busy} copyImageInput={imageEngines.length ? copyImageInput : null} renderResults={(turn, answer) => <WorkbenchResults key={spaceId} answer={answer} spaces={spaces} spaceId={spaceId} onSaved={onSaved} onOpen={onOpen} onImageMenu={openImageMenu} turnId={turn.id} detail={detail} busy={busy || imageTurnRunning} act={action} refresh={reloadDetail}
                    imageEngine={imageConversation && imageEngineLabel(turn.input.imageEngine ?? detail.session.engine)} attach={id => {
                  const attachments = imageConversation ? [] : editor.value?.attachments || [];
                  if (attachments.includes(id)) return;
                  if (attachments.length >= attachmentLimit) { setError(`附件最多 ${attachmentLimit} 个`); return; }
                  editor.update({ attachments: [...attachments, id], text: draft || (imageConversation ? '' : '请分析这些产物，并继续任务。'), freshImageContext: false });
                  if (imageConversation) focusTextarea();
                }} />} />
                {detail.approvals.map(approval => <Approval key={approval.id} approval={approval} busy={busy} decide={(a, decision) => action(async () => { await post(`/approvals/${a.id}/decision`, { decision, operationHash: a.operationHash, revision: a.policyRevision }); await reloadDetail(); })} />)}
              </ConversationScroll>
              <form className="workbench-composer" onSubmit={send} {...attachmentEvents(attachFiles)}>
                {editor.value?.freshImageContext && <small className="workbench-muted">本次再抽只使用输入框里的提示词和参考图。</small>}
                {qwen && <small className="workbench-muted">添加 1–6 张参考图，按顺序用 &lt;image1&gt;、&lt;image2&gt; 指定每张图的用途。</small>}
                {gemini && <GeminiImageHint account={modelCatalog['antigravity-acp']} connect={connectAntigravity} busy={busy || imageTurnRunning} />}
                {conversationEngine === 'codex-direct' && <small className="workbench-muted">每轮只发送当前描述和参考图。</small>}
                <div className="workbench-attachments">{(editor.value?.attachments || []).map(id => {
                  const artifact = (detail.artifacts || []).find(item => item.id === id);
                  const image = artifact?.type === 'image', filename = artifact?.metadata.filename || '文字结果';
                  return <button key={id} type="button" className={image ? 'workbench-image-chip' : 'workbench-file-chip'} aria-label={image ? `参考图 ${id} ×` : `移除附件 ${filename}`} title={image ? '移除参考图' : filename} disabled={busy || imageTurnRunning} onContextMenu={image ? event => openImageMenu(event, artifact) : undefined} onClick={() => !detail.turns.length && artifact?.metadata?.elementId && detail.session.data.wikiSources?.some(source => source.id === artifact.metadata.elementId) ? removeSource(artifact.metadata.elementId) : editor.update({ attachments: editor.value.attachments.filter(value => value !== id) })}>
                    {image ? <img src={apiUrl(`${base}/artifacts/${id}/content?sessionId=${selected}`)} alt="" /> : <span>{filename}</span>}
                    <span className="workbench-image-remove" aria-hidden="true">×</span>
                  </button>;
                })}<input ref={fileInput} aria-label="选择附件文件" hidden type="file" multiple accept={imageConversation ? 'image/png,image/jpeg,image/webp' : undefined} disabled={busy || imageTurnRunning || !editor.value || (editor.value?.attachments.length || 0) >= attachmentLimit} onChange={event => { const files = [...event.target.files]; event.target.value = ''; if (files.length) void attachFiles(files); }} /></div>
                <textarea ref={textarea} aria-label="任务内容" placeholder={imageConversation ? '描述你想生成或修改的图片…' : current ? '可以先写下一条任务，也可拖入或粘贴附件…' : '描述任务，也可拖入或粘贴图片、代码、TXT、PDF…'} value={draft} disabled={busy || imageTurnRunning || !editor.value} onChange={event => editor.update({ text: event.target.value })} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form.requestSubmit(); } }} rows={3} />
                {imageConversation && <WorkbenchLibraryPicker ref={imageLibrary} key={`${selected}-${spaceId}`} spaceId={spaceId} textarea={promptElement} draft={draft} setText={text => editor.update({ text }, selected)}
                  iteration={{ engine: conversationEngine, label: imageEngineLabel(conversationEngine), account: modelCatalog['antigravity-acp'], connect: connectAntigravity,
                    imageOptions,
                    start: options => action(async () => {
                      await startIteration(selected, await editor.flush(selected), options);
                      await reloadDetail();
                    }) }}
                  disabled={busy || imageTurnRunning || !editor.value} refinerModels={conversationModels} mixerMemory={mixerMemory} previousPrompts={detail.turns.slice(-8).reverse().map(turn => turn.input.text)}
                  references={(editor.value?.attachments || []).map(id => ({ key: id, original: `${base}/artifacts/${id}/content?sessionId=${selected}` }))} remaining={attachmentLimit - (editor.value?.attachments.length || 0)} onImages={addLibraryImages} />}
                <div className="workbench-composer-toolbar">
                  <button type="button" className="icon-only" aria-label={imageConversation ? '添加参考图' : '添加附件'} title={imageConversation ? '添加参考图' : '添加图片、文本、代码或 PDF'} disabled={busy || imageTurnRunning || !editor.value || (editor.value?.attachments.length || 0) >= attachmentLimit} onClick={() => fileInput.current?.click()}><Plus size={19} /></button>
                  {!imageConversation && <WorkbenchLibraryPicker chat compact textOnly={imagesUnsupported} key={`${selected}-${spaceId}`}
                    spaceId={spaceId} textarea={promptElement} setText={text => editor.update({ text }, selected)}
                    disabled={busy || !editor.value} remaining={attachmentLimit - (editor.value?.attachments.length || 0)} onImages={addLibraryImages} />}
                  {qwen && <QwenChatParameters key={selected} value={editor.value?.qwenParameters} onChange={qwenParameters => editor.update({ qwenParameters }, selected)} disabled={busy || imageTurnRunning || !editor.value} />}
                  {imageConversation && imageEngines.length > 0 && <Button size="sm" variant="ghost" disabled={busy || !editor.value || (!draft.trim() && !editor.value.attachments.length)}
                    onClick={() => copyImageInput(draft, editor.value.attachments, editor.value.qwenParameters)} title="用输入框里的提示词和参考图打开新对话">用这组输入新建对话</Button>}
                  {!imageConversation && <><span className="workbench-project-chip" title={detail.workspace.path}><FolderOpen size={15} /><span>{projectLabel(detail.workspace)}</span></span><span className="workbench-machine"><Monitor size={14} />此计算机</span></>}
                  {!detail.session.data.restricted && detail.session.purpose !== 'workflow' && <WorkbenchApprovalPicker mode={detail.session.policy.approvalMode} engine={detail.session.engine} disabled={busy} active={!!current} update={detail.session.approvalUpdate} onChange={changeSessionApprovalMode} />}
                  {!imageConversation && <WorkbenchModelPicker engine={detail.session.engine} model={detail.session.data.model} effort={detail.session.data.effort} engines={status.engines} models={modelCatalog[detail.session.engine]?.models || []} modelState={modelCatalog[detail.session.engine]} retryModels={() => loadEngineModels(detail.session.engine, true)} busy={busy} change={changeSessionModel} loadModels={loadSessionModels} connectAntigravity={connectAntigravity} />}
                  <span className="workbench-draft-state" data-saved={editor.value?.saved === editor.value?.edit ? "true" : "false"}>{current ? labels[current.state] : ""}</span>
                  {current || iterationKey ? <Button variant="primary" aria-label="停止" title={iterationKey ? '停止自动反推' : '停止'} disabled={busy || current?.state === 'cancelling'} onClick={stop} className="icon-only"><Square size={14} fill="currentColor" /></Button> : <Button variant="primary" type="submit" aria-label={sendLabel} title={missingReference ? '先添加参考图' : sendLabel} disabled={busy || imageTurnRunning || !editor.value || !draft.trim() || missingReference || needsGeminiLogin} className="icon-only"><ArrowUp size={19} /></Button>}
                </div>
                {current && detail.session.approvalUpdate && <p className="workbench-muted" role="status">{detail.session.approvalUpdate.message}</p>}
              </form>
            </div>
          </div>
        </>}
      </section>
    </>}
    </AgentShell>
  </main>;
}
