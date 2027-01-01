import { useEffect, useState } from 'react';
import { Check, ChevronDown, Clapperboard, Download, Pencil } from 'lucide-react';
import { apiUrl, request } from '../../api.js';
import { Button, IconButton } from '../../ui/Button.jsx';
import WorkbenchImagePreview from './WorkbenchImagePreview.jsx';
import WorkbenchVideoDialog from './WorkbenchVideoDialog.jsx';

const base = '/api/agent';
function TextArtifact({ id, sessionId }) {
  const [text, setText] = useState('加载文字…');
  useEffect(() => { let live = true; fetch(apiUrl(base + '/artifacts/' + id + '/content?sessionId=' + sessionId)).then(r => { if (!r.ok) throw new Error('无法读取产物'); return r.text(); }).then(value => { if (live) setText(value.slice(0, 64000)); }).catch(error => { if (live) setText(error.message); }); return () => { live = false; }; }, [id, sessionId]);
  return <pre>{text}</pre>;
}

const states = { pending: '等待批准', approved: '已批准', rejected: '已拒绝', expired: '已过期', queued: '等待资源', running: '执行中', succeeded: '已保存', failed: '失败', cancelled: '已取消', unknown: '结果待核查', accepted: '已采纳' };
function isVideoOperation(value) {
  return value.kind === 'video.generate' || (value.kind === 'task.retry' && !!value.input.resolution);
}
function taskLabel(value) {
  if (isVideoOperation(value)) return '视频任务';
  return value.executor.id === 'workflow' ? '工作流任务' : '图片任务';
}
export function CommandOutput({ turnId, value, inline = false }) {
  const [pages, setPages] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  async function more() {
    if (loading) return;
    setLoading(true); setError('');
    try {
      const page = await request(`${base}/turns/${turnId}/commands/${value.commandId}/output?offset=${pages?.next || 0}`);
      setPages(previous => ({ ...page, output: (previous?.output || '') + page.output }));
    } catch (error) { setError(error.message); }
    finally { setLoading(false); }
  }
  const content = <div className="workbench-command-output"><div className="workbench-output-meta">退出码 {value.exitCode ?? '未知'}</div><pre>{pages?.output ?? (value.output || '（无输出）')}</pre>{value.truncated && <p>宿主输出达到 1 MiB 上限。</p>}{value.commandId && (pages ? !pages.done : (value.previewOffset ?? 1) > 0) && <button type="button" disabled={loading} onClick={more}>{loading ? '读取中…' : pages ? '加载更多输出' : '读取完整输出'}</button>}{error && <p role="alert">{error}</p>}</div>;
  return inline ? content : <details><summary>命令输出</summary>{content}</details>;
}
function SaveResult({ receipt, spaces, spaceId, busy, save, onOpen, compact = false }) {
  const [override, setOverride] = useState(null);
  const target = spaces.find(space => space.id === (override || spaceId)) || spaces.find(space => space.id === spaceId);
  if (receipt && compact && !receipt.deletedAt) return <Button size="sm" variant="ghost" icon={Check} className="workbench-image-receipt" aria-label="在内容库中查看" title={`在内容库中查看 · ${receipt.spaceName}`} onClick={() => onOpen(receipt.elementId, undefined, receipt.spaceId)}><span>已存入「{receipt.spaceName}」</span></Button>;
  if (receipt) return <><span>已存入「{receipt.spaceName}」{receipt.deletedAt && ' · 已移入回收站'}</span>
    {!receipt.deletedAt && <button onClick={() => onOpen(receipt.elementId, undefined, receipt.spaceId)}>在内容库中查看</button>}</>;
  const label = target ? `存入「${target.name}」` : '正在读取空间…';
  return <div className="workbench-save-result">
    <Button size={compact ? 'sm' : 'md'} title={label} disabled={busy || !target} onClick={() => save(target.id)}><span>{label}</span></Button>
    {spaces.length > 1 && <label className="workbench-save-destination" title="更换保存空间">
      <ChevronDown size={14} aria-hidden="true" />
      <select aria-label="结果保存空间" value={target?.id || ''} disabled={busy} onChange={e => setOverride(Number(e.target.value))}>
        {spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
      </select>
    </label>}
  </div>;
}
function VideoResult({ artifact, src, busy, onEdit, children }) {
  const { prompt, duration, resolution, sourceArtifactId } = artifact.metadata;
  return <figure className="workbench-video-result">
    <video className="workbench-result-video" aria-label="生成视频预览" controls playsInline preload="metadata" src={src} />
    <figcaption>
      <div className="workbench-video-prompt">
        <span>{prompt || '自动生成动作'}</span>
        {onEdit && sourceArtifactId && <Button size="sm" variant="ghost" icon={Pencil} disabled={busy}
          onClick={() => onEdit({ sourceId: sourceArtifactId, initialOptions: artifact.metadata })}>修改提示词</Button>}
      </div>
      <div className="workbench-video-tools">
        <span>{duration} 秒 · {resolution}</span>
        {children}
        <a className="button button-sm icon-only text-button" aria-label="下载视频" title="下载视频" download={`Agent-${artifact.id}.mp4`} href={src}><Download size={16} aria-hidden="true" /></a>
      </div>
    </figcaption>
  </figure>;
}
export default function WorkbenchResults({ detail, turnId, imageEngine, answer, spaces, spaceId, onSaved, busy, act, refresh, attach, onOpen, onImageMenu }) {
  const sessionId = detail.session.id;
  const post = async (route, body) => { const result = await request(`${base}${route}${route.includes('?') ? '&' : '?'}sessionId=${sessionId}`, { method: 'POST', body: JSON.stringify(body || {}) }); await refresh(); return result; };
  function save(route, target) {
    return act(async () => { await post(`${route}?spaceId=${target}`); onSaved(); });
  }
  const saveProps = { spaces, spaceId, busy, onOpen };
  const [preview, setPreview] = useState(null);
  const [videoDraft, setVideoDraft] = useState(null);
  const contentUrl = id => apiUrl(`${base}/artifacts/${id}/content?sessionId=${sessionId}`);
  const operations = (detail.operations || []).filter(value => value.turnId === turnId && value.state === 'pending');
  const proposals = (detail.proposals || []).filter(value => value.turnId === turnId);
  const tasks = (detail.tasks || []).filter(value => value.turnId === turnId &&
    (!value.executor.imageConversation || value.state === 'unknown'));
  const artifacts = (detail.artifacts || []).filter(value => value.turnId === turnId && value.producer !== 'user-upload');
  function openVideoForImage(sourceId) {
    // Operations are newest first, even when videos finish out of order.
    const last = detail.operations?.find(op => op.state === 'approved' && isVideoOperation(op)
      && op.input.referenceArtifactIds?.[0] === sourceId);
    const initialOptions = last?.input ?? artifacts.find(item => item.type === 'video' && item.metadata.sourceArtifactId === sourceId)?.metadata;
    setVideoDraft({ sourceId, initialOptions });
  }
  if (!answer && !operations.length && !proposals.length && !tasks.length && !artifacts.length) return null;
  return <section className="workbench-results" aria-label="本轮任务与结果">
    {answer && <div className="workbench-actions" aria-label="保存回答"><SaveResult {...saveProps} receipt={detail.turns.find(turn => turn.id === turnId)?.wikiReceipt} save={id => save(`/turns/${turnId}/wiki`, id)} /></div>}
    {operations.map(operation => <section className="workbench-approval" aria-label={`待批准${taskLabel(operation)}`} key={operation.id}>
      <h3>{operation.kind === 'workflow.submit' ? `运行工作流：${operation.input.name}` : operation.kind === 'task.retry' ? '重新执行任务' : operation.kind === 'image.edit' ? '修改图片' : '生成图片'}</h3>
      <p>生成程序：{operation.executor.id} · {operation.executor.settings?.model || '已冻结工作流快照'}</p><p className="workbench-prompt">{operation.input.prompt || '以原有输入再执行一次，将创建新的尝试。'}</p>
      {operation.input.resolution && <p>{operation.input.duration} 秒 · {operation.input.resolution}</p>}
      {operation.executor.id === 'workflow' && operation.input.submission && <p>{operation.input.name} · 第 {operation.input.submission.revision} 版 · 最多 {operation.input.maxCalls} 次 AI 调用 · {operation.input.steps.map(step => step.name).join(' → ')}</p>}{!!operation.input.referenceArtifactIds?.length && <p>使用 {operation.input.referenceArtifactIds.length} 张已保存的参考图。</p>}
      <p>批准后可能消耗账号额度或产生费用；上游未提供费用预估。{new Date(operation.expiresAt).toLocaleTimeString()} 到期。</p>
      <div className="workbench-actions">{['reject', 'allow'].map(decision => <button key={decision} disabled={busy} onClick={() => act(() => post(`/operations/${operation.id}/decision`, { decision, hash: operation.hash, requestKey: crypto.randomUUID() }))}>{decision === 'allow' ? '批准并执行' : '拒绝任务'}</button>)}</div>
    </section>)}
    {proposals.map(proposal => <section className="workbench-approval" key={proposal.id} aria-label="内容建议"><h3>内容建议 · {states[proposal.state]}</h3><p>{proposal.payload.reason}</p>{proposal.payload.body && <pre>{proposal.payload.body}</pre>}{proposal.payload.tags && <p>标签：{proposal.payload.tags.join('、')}</p>}{proposal.payload.name && <p>关系：{proposal.payload.name}</p>}{proposal.payload.elementId && <button onClick={() => onOpen?.(proposal.payload.elementId)}>查看原内容</button>}{proposal.state === 'pending' && <div className="workbench-actions">{['reject', 'accept'].map(decision => <button key={decision} disabled={busy} onClick={() => act(() => post(`/sessions/${sessionId}/proposals/${proposal.id}/decision`, { decision, requestKey: crypto.randomUUID() }))}>{decision === 'accept' ? '采纳建议' : '拒绝建议'}</button>)}</div>}</section>)}
    {tasks.map(task => <section className="workbench-task" key={task.id} aria-label={taskLabel(task)}><h3>{taskLabel(task)} · {states[task.state]}</h3><p>{task.data.progress}</p>{task.data.workflowRunId && <a href={`#workflow?run=${task.data.workflowRunId}`}>打开原工作流运行</a>}{task.data.error && <p role="alert">{task.data.error}</p>}{task.state === 'unknown' && <p>{['codex-direct', 'antigravity-image'].includes(task.executor.id) ? '上游可能已执行。核查仅能取回本机暂存的完整图片，重新发送会发起新的生图请求。' : task.executor.imageConversation ? '可能已在上游执行。可以核查并取回已有结果。' : '可能已在上游执行。核查只尝试取回；重新执行需要再次批准，可能再次计费。'}</p>}<div className="workbench-actions">{['queued', 'running'].includes(task.state) && <button disabled={busy} onClick={() => act(() => post(`/tasks/${task.id}/cancel`, { revision: task.revision, requestKey: crypto.randomUUID() }))}>{`取消${taskLabel(task)}`}</button>}{task.state === 'unknown' && <button disabled={busy} onClick={() => act(() => post(`/tasks/${task.id}/reconcile`, { requestKey: crypto.randomUUID() }))}>核查并取回</button>}{!task.executor.imageConversation && ['unknown', 'failed', 'cancelled'].includes(task.state) && <button disabled={busy} onClick={() => act(() => post(`/tasks/${task.id}/reexecute`, { revision: task.revision, requestKey: crypto.randomUUID(), operationId: crypto.randomUUID() }))}>申请重新执行</button>}</div></section>)}
    <div className="workbench-artifacts">{artifacts.map(artifact => artifact.type === 'image' ? <figure className="workbench-image-result" key={artifact.id}>
      <button type="button" className="workbench-result-preview" aria-label="查看生成图片" onContextMenu={event => onImageMenu(event, artifact)} onClick={() => setPreview(artifact)}>
        <img loading="lazy" src={contentUrl(artifact.id)} width={artifact.metadata.width} height={artifact.metadata.height} alt="生成图片" />
      </button>
      <figcaption className="workbench-image-caption">
        <span className="workbench-image-meta">
          {imageEngine && <span className="workbench-result-engine">{imageEngine}</span>}
          <span className="workbench-image-size">{artifact.metadata.width} × {artifact.metadata.height}</span>
        </span>
        <Button size="sm" variant="ghost" icon={Pencil} disabled={busy} onClick={() => attach(artifact.id)}>{detail.session.data.imageConversation ? '改这张图' : '带结果继续'}</Button>
        <div className="workbench-image-storage"><SaveResult {...saveProps} compact receipt={artifact.wikiReceipt} save={id => save(`/artifacts/${artifact.id}/wiki`, id)} /></div>
        <div className="workbench-image-tools">
          {detail.session.purpose === 'interactive' && <IconButton size="sm" icon={Clapperboard} label="生成视频" disabled={busy} onClick={() => openVideoForImage(artifact.id)} />}
          <a className="button button-sm text-button" aria-label="下载图片" title="下载图片" download={`Agent-${artifact.id}.${artifact.mimeType.split('/')[1]}`} href={contentUrl(artifact.id)}><Download size={16} aria-hidden="true" /></a>
        </div>
      </figcaption>
    </figure> : artifact.type === 'video' ? <VideoResult key={artifact.id} artifact={artifact} src={contentUrl(artifact.id)} busy={busy}
      onEdit={detail.session.purpose === 'interactive' ? setVideoDraft : null}>
      <SaveResult {...saveProps} compact receipt={artifact.wikiReceipt} save={id => save(`/artifacts/${artifact.id}/wiki`, id)} />
    </VideoResult> : <figure key={artifact.id}>
      <TextArtifact id={artifact.id} sessionId={sessionId} />
      <figcaption>工作流结果摘要
        <div className="workbench-actions">
          <a download={`Agent-${artifact.id}.txt`} href={contentUrl(artifact.id)}>下载</a>
          <button disabled={busy} onClick={() => attach(artifact.id)}>带结果继续</button>
          <SaveResult {...saveProps} receipt={artifact.wikiReceipt} save={id => save(`/artifacts/${artifact.id}/wiki`, id)} />
        </div>
      </figcaption>
    </figure>)}</div>
    {videoDraft && <WorkbenchVideoDialog src={contentUrl(videoDraft.sourceId)} initialOptions={videoDraft.initialOptions}
      onGenerate={input => post(`/artifacts/${videoDraft.sourceId}/video`, input)} onClose={() => setVideoDraft(null)} />}
    {preview && <WorkbenchImagePreview title="生成图片" closeLabel="关闭生成图片" src={contentUrl(preview.id)} alt="生成图片原图" dimensions={preview.metadata} onContextMenu={event => onImageMenu(event, preview)} onClose={() => setPreview(null)} />}
  </section>;
}
