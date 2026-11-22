import { useEffect, useRef, useState } from 'react';
import { request } from './api.js';
import { DialogFrame } from './ui/ConfirmDialog.jsx';
import './referenceCollections.css';

export default function ReferenceImportDialog({ spaces, currentSpaceId, onClose, onOpen, onChanged }) {
  const [directory, setDirectory] = useState(''), [title, setTitle] = useState('姿势参考');
  const [spaceId, setSpaceId] = useState(currentSpaceId || spaces[0]?.id || '');
  const [sample, setSample] = useState(true), [plan, setPlan] = useState(null), [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [runningId, setRunningId] = useState(null);
  const pollVersion = useRef(0);
  useEffect(() => {
    let canceled = false;
    request(`/api/reference-imports?spaceId=${spaceId}`).then(result => { if (!canceled) setHistory(result.imports); }).catch(() => {});
    return () => { canceled = true; };
  }, [spaceId, plan?.completed]);
  useEffect(() => {
    if (!runningId) return;
    const controller = new AbortController(), version = pollVersion.current;
    let polling = false;
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const result = await request(`/api/reference-imports/${runningId}`, { signal: controller.signal });
        if (!controller.signal.aborted && version === pollVersion.current) setPlan(previous => previous?.id === runningId ? result : previous);
      } catch { /* Keep the last progress; the import request reports failures. */ }
      finally { polling = false; }
    }, 2000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [runningId]);
  async function preview(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { setPlan(await request('/api/reference-imports/preview', { method: 'POST', body: JSON.stringify({ directory, title, spaceId: Number(spaceId), ...(sample ? { groupLimit: 20 } : {}) }) })); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function run() {
    pollVersion.current++;
    setRunningId(plan.id);
    setBusy(true); setError('');
    try { setPlan(await request(`/api/reference-imports/${plan.id}/continue`, { method: 'POST', body: '{}' })); onChanged?.(); }
    catch (failure) {
      setError(failure.message);
      try { setPlan(await request(`/api/reference-imports/${plan.id}`)); } catch { /* Preserve the last known progress. */ }
      onChanged?.();
    } finally { pollVersion.current++; setRunningId(null); setBusy(false); }
  }
  async function load(id) {
    setBusy(true); setError('');
    try { const saved = await request(`/api/reference-imports/${id}`); setPlan(saved); setDirectory(saved.directory); setTitle(saved.title); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <DialogFrame title="导入参考图集" closeLabel="关闭参考导入" onClose={onClose} busy={busy} size="wide"
    description="读取本机 ai-pose-gallery-zh 目录，保存白模原图。"
    footer={<><button type="button" disabled={busy} onClick={onClose}>关闭</button>
      {plan && !plan.started && <button type="button" disabled={busy || !plan.imageCount} onClick={run}>确认导入</button>}
      {plan?.started && plan.completed < plan.items.length && <button type="button" disabled={busy} onClick={run}>继续导入</button>}
      {plan?.albumId && <button type="button" disabled={busy} onClick={() => onOpen(plan.albumId)}>打开图集</button>}</>}
    status={busy ? '正在检查或保存原图…' : plan ? `已保存 ${plan.completed} / ${plan.items.length} 条来源记录` : '先预览，再确认导入'}>
    <form className="reference-import-fields" onSubmit={preview}>
      <label>目标空间<select value={spaceId} disabled={busy} onChange={event => { setSpaceId(Number(event.target.value)); setPlan(null); }}>
        {spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}</select></label>
      <label>本机仓库目录<input required placeholder="D:\\Reference\\ai-pose-gallery-zh" value={directory} disabled={busy} onChange={event => { setDirectory(event.target.value); setPlan(null); }} /></label>
      <label>图集名称<input required maxLength={200} value={title} disabled={busy} onChange={event => { setTitle(event.target.value); setPlan(null); }} /></label>
      <label><span><input type="checkbox" checked={sample} disabled={busy} onChange={event => { setSample(event.target.checked); setPlan(null); }} />先导入 20 组样本</span></label>
      <button disabled={busy} type="submit">检查与预览</button>
    </form>
    {error && <p className="wiki-error" role="alert">{error}</p>}
    {plan && <section aria-label="导入预览"><p>{plan.groupCount} 组 · {plan.imageCount} 张原图 · {plan.items.length} 条记录 · {plan.skipped} 项无法导入 · {plan.failed} 项失败</p>
      <p className="wiki-muted">来源版本：{plan.metadata.sourceRevision}</p>
      <div className="reference-import-problems">{plan.items.filter(item => item.problem || item.error).map(item => <p key={item.position}>{item.sourceItemId}：{item.error || item.problem}</p>)}</div>
    </section>}
    {!!history.length && <section className="reference-import-history" aria-label="已保存的导入"><h3>已保存的导入</h3>{history.map(item => <button type="button" disabled={busy} key={item.id} onClick={() => load(item.id)}>{item.title} · {item.completed}/{item.total} · #{item.id}</button>)}</section>}
  </DialogFrame>;
}
