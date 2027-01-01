import { useEffect, useState } from 'react';
import { apiUrl } from '../../api.js';

export function resultLabel(result) {
  if (result.state === 'unknown') return '结果待核查';
  if (result.iterationKey) return result.state === 'failed' ? '参考图反推中断' : '参考图反推完成';
  if (result.state === 'failed') return result.imageConversation ? '生图失败' : '任务失败';
  return result.imageConversation ? '生图完成' : '任务完成';
}

export function notifyDesktop(sessionId, title, body, turnId) {
  if (typeof window.wikiDesktop?.notify === 'function' && body) {
    Promise.resolve(window.wikiDesktop.notify({ sessionId, title: title || '任务', body, turnId })).catch(() => {});
  }
}

export default function useSessionNotifications(enabled) {
  const [stream, setStream] = useState(null);
  const [unread, setUnread] = useState(() => new Map());
  const [recent, setRecent] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const source = new EventSource(apiUrl('/api/agent/sessions/events'));
    setStream(source);
    source.addEventListener('inbox', event => {
      const results = JSON.parse(event.data);
      setUnread(new Map(results.map(result => [result.sessionId, result])));
    });
    source.addEventListener('notification', event => {
      const { sessionId, result } = JSON.parse(event.data);
      setUnread(previous => {
        const next = new Map(previous);
        if (result) next.set(sessionId, result);
        else next.delete(sessionId);
        return next;
      });
      if (result) {
        notifyDesktop(sessionId, result.title, resultLabel(result), result.turnId);
        if (!document.hidden && document.hasFocus()) setRecent(result);
      }
    });
    return () => source.close();
  }, [enabled]);
  useEffect(() => {
    if (!recent) return;
    const timer = setTimeout(() => setRecent(null), 6000);
    return () => clearTimeout(timer);
  }, [recent]);
  return { stream, unread, recent: recent && unread.get(recent.sessionId)?.seq === recent.seq ? recent : null };
}
