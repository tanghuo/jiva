import { DialogFrame } from './ui/ConfirmDialog.jsx';
import { resultLabel } from './features/agentWorkbench/useSessionNotifications.js';

export default function SessionNotificationList({ unread, onOpen, onClose }) {
  const results = [...unread.values()].sort((a, b) => b.createdAt - a.createdAt || b.sessionId - a.sessionId);
  return <DialogFrame title="通知" closeLabel="关闭通知" onClose={onClose}>
    {results.length ? <ul className="session-notification-list">{results.map(result => <li key={result.sessionId}>
      <button type="button" onClick={() => onOpen(result)}>
        <strong>{result.title || '工作台会话'}</strong>
        <span>{resultLabel(result)}</span>
      </button>
    </li>)}</ul> : <p>没有未读通知</p>}
  </DialogFrame>;
}
