import { useEffect, useRef, useState } from 'react';
import { request } from './api.js';
import './magnetImports.css';

const dismissalCookie = 'selfWikiMagnetImportDismissed';

export default function MagnetImportStatus({ hidden, onChanged }) {
  const [notice, setNotice] = useState(null), previous = useRef(null), dismissed = useRef('');
  useEffect(() => {
    let stopped = false, timer;
    async function poll() {
      try {
        const { tasks, pendingNotice } = await request('/api/magnet-imports');
        if (stopped) return;
        const completed = tasks.find(t => t.state === 'completed' && previous.current?.[t.id] && previous.current[t.id] !== t.state);
        if (completed) {
          setNotice({ text: `任务 #${completed.id} 导入完成` });
          onChanged?.();
        } else {
          let isDismissed = pendingNotice?.key === dismissed.current;
          try { isDismissed ||= !!pendingNotice && document.cookie.split(';').some(entry => entry.trim() === `${dismissalCookie}=${pendingNotice.key}`); }
          catch { /* Use the in-memory dismissal when cookies are unavailable. */ }
          if (pendingNotice && !isDismissed) {
            setNotice({ key: pendingNotice.key, text: `${pendingNotice.count} 个磁力导入任务待确认或待处理` });
          } else {
            setNotice(current => current?.key ? null : current);
          }
        }
        previous.current = Object.fromEntries(tasks.map(t => [t.id, t.state]));
      } catch { /* Background polling stays quiet when the service is unavailable. */ }
      if (!stopped) timer = setTimeout(poll, 15000);
    }
    void poll(); return () => { stopped = true; clearTimeout(timer); };
  }, [onChanged]);
  function dismiss() {
    if (notice.key) {
      dismissed.current = notice.key;
      // Desktop launches can use different loopback ports.
      try { document.cookie = `${dismissalCookie}=${notice.key}; Path=/; Max-Age=31536000; SameSite=Strict`; }
      catch { /* Keep the dismissal for this session. */ }
    }
    setNotice(null);
  }
  if (hidden || !notice) return null;
  return <aside className="magnet-status" aria-label="磁力导入通知"><p role="status">{notice.text}</p><a href="#imports">查看导入任务</a><button onClick={dismiss}>收起</button></aside>;
}
