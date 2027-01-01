import { useEffect, useState } from 'react';
import { ArchiveRestore } from 'lucide-react';
import { request } from '../../api.js';
import { Button } from '../../ui/Button.jsx';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';

export default function WorkbenchArchivedSessions({ busy, onClose, onChoose, onPlacement }) {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request('/api/agent/sessions/archived', { signal: controller.signal })
      .then(result => setSessions(result.sessions))
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);

  return <DialogFrame title="已归档会话" description="归档只隐藏侧栏中的会话，记录和文件仍然保留。"
    closeLabel="关闭已归档会话" onClose={onClose} busy={busy}>
    {error && <p role="alert">{error}</p>}
    {!sessions && !error && <p role="status">正在加载…</p>}
    {sessions?.length === 0 && <p role="status">暂无已归档会话</p>}
    {sessions?.map(({ id, title, createdAt }) => <div className="workbench-archive-row" key={id}>
      <button type="button" className="text-button" title={title} disabled={busy} onClick={() => { onClose(); onChoose(id); }}>
        <span>{title}</span><small>{new Date(createdAt).toLocaleString()}</small>
      </button>
      <Button variant="ghost" icon={ArchiveRestore} disabled={busy} aria-label={`恢复会话：${title}`}
        onClick={() => {
          setError('');
          onPlacement(id, 'recent', () => setSessions(current => current.filter(item => item.id !== id)), setError);
        }}>恢复</Button>
    </div>)}
  </DialogFrame>;
}
