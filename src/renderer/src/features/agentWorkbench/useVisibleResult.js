import { useEffect, useRef } from 'react';
import { request } from '../../api.js';

export function resultElement(turn) {
  if (!turn) return null;
  const replies = turn.querySelectorAll('.workbench-event.assistant');
  return turn.querySelector('.workbench-result-preview') || turn.querySelector('[role="alert"]') || replies[replies.length - 1] || turn;
}

export default function useVisibleResult(scroll, result, detail, ready) {
  const reading = useRef(null);
  useEffect(() => {
    if (!result || !ready || detail?.session.id !== result.sessionId || detail.session.seq < result.seq) return;
    const summary = result.iterationKey && scroll.current?.querySelector(`[data-iteration="${CSS.escape(result.iterationKey)}"] .iteration-summary`);
    const target = summary || resultElement(scroll.current?.querySelector(`[data-turn-id="${result.turnId}"]`));
    if (!target) return;
    let visible = false;
    const read = () => {
      if (!visible || document.hidden || !document.hasFocus() || document.querySelector('dialog[open]') || reading.current === result) return;
      reading.current = result;
      request(`/api/agent/sessions/${result.sessionId}/read`, { method: 'PUT', body: JSON.stringify({ seq: result.seq }) })
        .catch(() => { if (reading.current === result) reading.current = null; });
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; read(); });
    observer.observe(target);
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    document.addEventListener('close', read, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
      document.removeEventListener('close', read, true);
    };
  }, [scroll, result, detail, ready]);
}
