import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { request } from './api.js';
import LearningActivity from './LearningActivity.jsx';

export default function LearningCapabilityAction({ element, disabled, onChanged }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  const attempt = useRef(null), locked = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function grant() {
    if (locked.current || disabled || agentBusy) return;
    locked.current = true; setBusy(true); setMessage(''); setError('');
    attempt.current ||= crypto.randomUUID();
    try {
      const result = await request('/api/agent/learning-capability', { method: 'POST', body: JSON.stringify({ elementId: element.id, requestKey: attempt.current }) });
      attempt.current = null;
      if (!mounted.current) return;
      if (result.accepted) onChanged();
      else setMessage(result.reason);
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  return <section className="wiki-learning-grant" aria-label="元素能力">
    <button type="button" disabled={disabled || busy || agentBusy} onClick={grant}><Sparkles size={15} />{busy || agentBusy ? '正在分析学习需求…' : '赋予学习能力'}</button>
    <small>GPT‑6.1 Sol 会先识别学习意愿，必要时在这张卡片里追问，明确需求后再生成学习路径。</small>
    {busy && <p role="status">正在判断学习意愿，请稍候…</p>}
    <LearningActivity elementId={element.id} watch={busy} onBusyChange={setAgentBusy} onSettled={onChanged} />
    {message && <p role="status">未添加学习能力：{message}</p>}
    {error && <p className="wiki-error" role="alert">{error}</p>}
  </section>;
}
