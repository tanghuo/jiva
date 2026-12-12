import { useEffect, useState } from 'react';
import { request } from './api.js';
import { DialogFrame } from './ui/ConfirmDialog.jsx';
import { resultLabel } from './features/agentWorkbench/useSessionNotifications.js';

export function usePendingTasks(enabled, open) {
  const [state, setState] = useState({ reviews: [], imports: [], error: '', loading: true });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer;
    async function refresh() {
      const options = { signal: controller.signal };
      const [reviews, imports] = await Promise.allSettled([request('/api/workflow-runs/pending-reviews', options), request('/api/magnet-imports/pending-confirmations', options)]);
      if (controller.signal.aborted) return;
      setState(previous => ({
        reviews: reviews.status === 'fulfilled' ? reviews.value : previous.reviews,
        imports: imports.status === 'fulfilled' ? imports.value : previous.imports,
        error: [reviews, imports].find(result => result.status === 'rejected')?.reason.message || '', loading: false,
      }));
      timer = setTimeout(refresh, open ? 3000 : 15000);
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, open]);
  return state;
}
export default function SessionNotificationList({ unread, pending, onNavigate, onOpen, onClose }) {
  const results = [...unread.values()].sort((a, b) => b.createdAt - a.createdAt || b.sessionId - a.sessionId);
  return <DialogFrame title="通知" closeLabel="关闭通知" onClose={onClose}>
    {(pending.reviews.length > 0 || pending.imports.length > 0) && <><h3>待你处理</h3><ul className="session-notification-list">
      {pending.reviews.map(item => <li key={item.instanceId}><button onClick={() => onNavigate(`workflow?run=${item.runId}&step=${encodeURIComponent(item.loopId || item.nodeId)}&review=${item.instanceId}${item.loopId ? '&index=' + item.itemIndex : ''}`)}>
        <strong>{item.title} · 运行 #{item.runId}</strong><span>{item.stepName}{item.loopId && ` · 第 ${item.itemIndex + 1} 项`}</span>
      </button></li>)}
      {pending.imports.map(item => <li key={item.id}><button onClick={() => onNavigate(`imports?task=${item.id}`)}><strong>{item.title || `导入任务 #${item.id}`}</strong><span>确认图集导入</span></button></li>)}
    </ul></>}
    {pending.error && <p role="alert">待办读取失败：{pending.error}</p>}
    {results.length > 0 && <h3>未读会话</h3>}
    {results.length ? <ul className="session-notification-list">{results.map(result => <li key={result.sessionId}>
      <button type="button" onClick={() => onOpen(result)}>
        <strong>{result.title || '工作台会话'}</strong>
        <span>{resultLabel(result)}</span>
      </button>
    </li>)}</ul> : !pending.reviews.length && !pending.imports.length && !pending.error && <p>{pending.loading ? '正在读取通知…' : '没有未读通知'}</p>}
  </DialogFrame>;
}
