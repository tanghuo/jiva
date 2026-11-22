import { useEffect, useRef, useState } from 'react';
import { request } from './api.js';

export default function LearningActivity({ elementId, watch, onBusyChange, onSettled }) {
  const [activity, setActivity] = useState(null), [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const lastActive = useRef(false);
  const settled = useRef(onSettled); settled.current = onSettled;
  useEffect(() => {
    let stopped = false, timer, failures = 0;
    const controller = new AbortController();
    async function poll() {
      try {
        const value = await request(`/api/agent/learning-capability/${elementId}/activity`, { signal: controller.signal });
        if (stopped) return;
        failures = 0;
        setActivity(value); setError(''); onBusyChange?.(value.active);
        if (lastActive.current && !value.active) settled.current?.();
        lastActive.current = value.active;
        if (value.active || watch) timer = setTimeout(poll, 800);
      } catch (failure) {
        if (stopped) return;
        setError(failure.message);
        timer = setTimeout(poll, Math.min(10000, 1500 * 2 ** Math.min(failures++, 3)));
      }
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [elementId, watch, onBusyChange, retry]);
  async function act(action, body) {
    setError('');
    try { await request(`/api/agent/learning-capability/${elementId}/${action}`, { method: 'POST', ...(body && { body: JSON.stringify(body) }) }); }
    catch (failure) { setError(failure.message); }
  }
  if (!activity?.active && !error) return null;
  return <section className="wiki-learning-activity" aria-label="Agent 活动">
    {activity?.active && <>
      <header><strong>{activity.approval ? '需要你的决定' : 'Agent 正在处理'}</strong><button type="button" onClick={() => act('cancel')}>停止</button></header>
      {!!activity.events.length && <ul>{activity.events.map((event, index) => <li key={event.id || index}><span>{event.title || event.kind}</span><small>{({ running: '进行中', completed: '已完成', failed: '失败', queued: '等待中' })[event.status] || event.status}</small></li>)}</ul>}
      {activity.approval && <div className="wiki-learning-approval">
        <p>Agent 请求执行以下操作：</p><pre>{JSON.stringify(activity.approval.operation, null, 2).slice(0, 10000)}</pre>
        <div className="wiki-learning-actions"><button type="button" onClick={() => act('approval', { approvalId: activity.approval.id, allow: true })}>允许这次操作</button><button type="button" onClick={() => act('approval', { approvalId: activity.approval.id, allow: false })}>拒绝</button></div>
      </div>}
    </>}
    {error && <div className="wiki-error" role="alert"><p>活动状态暂时无法更新：{error}。正在自动重试。</p><button type="button" onClick={() => setRetry(value => value + 1)}>重新连接</button></div>}
  </section>;
}
