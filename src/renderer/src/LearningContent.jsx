import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { request } from './api.js';
import { learningModes, learningTopic } from '../../shared/domain/learning.js';
import './learning.css';
import LearningActivity from './LearningActivity.jsx';

const Markdown = lazy(() => import('./features/agentWorkbench/WorkbenchMarkdown.jsx'));

export default function LearningContent({ element, topic: serverTopic, readOnly, disabled: externalDisabled, onChanged }) {
  const [agentBusy, setAgentBusy] = useState(false), [confirmRestart, setConfirmRestart] = useState(false);
  const disabled = externalDisabled || agentBusy;
  const [savedTopic, setSavedTopic] = useState(null);
  const topic = savedTopic && savedTopic.revision > serverTopic.revision ? savedTopic : serverTopic;
  const [pendingStep, setPendingStep] = useState(null);
  const studyHistory = useRef(null);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [answer, setAnswer] = useState('');
  const [studyAnswer, setStudyAnswer] = useState('');
  const [pendingStudy, setPendingStudy] = useState('');
  const clarificationAttempt = useRef(null);
  const locked = useRef(false), attempt = useRef(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { const list = studyHistory.current; if (list) list.scrollTop = list.scrollHeight; }, [topic.studyConversation.length]);
  const clarifying = topic.status === 'clarifying';
  async function clarify(text = answer) {
    if (locked.current || disabled || !text.trim()) return;
    locked.current = true; setOpening(true); setError('');
    const signature = `${topic.revision}:${text}`;
    if (clarificationAttempt.current?.signature !== signature) clarificationAttempt.current = { signature, key: crypto.randomUUID() };
    try {
      const result = await request(`/api/agent/learning-capability/${element.id}/clarify`, { method: 'POST', body: JSON.stringify({ revision: topic.revision, answer: text, requestKey: clarificationAttempt.current.key }) });
      if (mounted.current) { setSavedTopic(learningTopic(result.element)); setAnswer(''); clarificationAttempt.current = null; onChanged(); }
    } catch (failure) { if (mounted.current) { setError(failure.message); onChanged(); } }
    finally { locked.current = false; if (mounted.current) setOpening(false); }
  }
  async function toggle(index, done) {
    if (locked.current || disabled) return;
    locked.current = true; setOpening(true); setError('');
    setPendingStep({ index, done });
    try {
      const saved = await request(`/api/agent/learning-capability/${element.id}`, { method: 'PATCH', body: JSON.stringify({ revision: topic.revision, index, done }) });
      if (mounted.current) { setSavedTopic(learningTopic(saved)); onChanged(); }
    } catch (failure) { if (mounted.current) { setError(failure.message); onChanged(); } }
    finally { locked.current = false; if (mounted.current) { setOpening(false); setPendingStep(null); } }
  }
  async function restart() {
    if (locked.current || disabled) return;
    locked.current = true; setOpening(true); setError('');
    try {
      await request(`/api/agent/learning-capability/${element.id}/restart`, { method: 'POST', body: JSON.stringify({ revision: topic.revision }) });
      if (mounted.current) onChanged();
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { locked.current = false; if (mounted.current) setOpening(false); }
  }
  async function study(mode, text = studyAnswer, stepIndex) {
    if (locked.current || disabled || mode === 'message' && !text.trim()) return;
    locked.current = true; setOpening(true); setError('');
    setPendingStudy(mode === 'message' ? text : mode === 'topic' ? `学习：${topic.steps[stepIndex].text}` : learningModes[mode]);
    const signature = `${topic.revision}:${mode}:${mode === 'message' ? text : stepIndex ?? ''}`;
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    try {
      const result = await request(`/api/agent/learning-capability/${element.id}/study`, { method: 'POST', body: JSON.stringify({ revision: topic.revision, requestKey: attempt.current.key, mode, ...(mode === 'message' ? { answer: text } : {}), ...(mode === 'topic' ? { stepIndex } : {}) }) });
      if (mounted.current) { setSavedTopic(learningTopic(result.element)); setStudyAnswer(''); attempt.current = null; onChanged(); }
    } catch (failure) { if (mounted.current) { setError(failure.message); onChanged(); } }
    finally { locked.current = false; if (mounted.current) { setOpening(false); setPendingStudy(''); } }
  }
  return <div className="wiki-learning-content">
    <div className="wiki-learning-summary">
      <span className="wiki-eyebrow"><BookOpen size={15} />学习能力 · GPT‑6.1 Sol</span>
      <h2>{topic.title}</h2>
      {!readOnly && <LearningActivity elementId={element.id} watch={opening} onBusyChange={setAgentBusy} onSettled={onChanged} />}
      {clarifying && <p className="wiki-muted">先明确学习需求，再生成适合你的学习计划。</p>}
      {topic.conversation.length > 0 && <details className="wiki-learning-context" open={clarifying}>
        <summary>{clarifying ? '明确学习需求' : '需求确认记录'}<span>{topic.conversation.length} 条</span></summary>
        <section className="wiki-learning-clarification" aria-label="学习需求澄清">
        <ol>{topic.conversation.map((message, index) => <li key={index} data-role={message.role}><strong>{message.role === 'user' ? '我' : 'Agent'}</strong><Suspense fallback={<p>{message.text}</p>}><Markdown>{message.text}</Markdown></Suspense></li>)}</ol>
        {clarifying && !readOnly && <form onSubmit={event => { event.preventDefault(); void clarify(); }}>
          {topic.options?.length > 0 && <div className="wiki-learning-actions">{topic.options.map(option => <button type="button" key={option} disabled={disabled || opening} onClick={() => clarify(option)}>{option}</button>)}</div>}
          <label>回答 Agent<textarea aria-label="回答 Agent" value={answer} onChange={event => setAnswer(event.target.value)} rows={3} maxLength={2000} disabled={disabled || opening} placeholder="也可以用自己的话说明…" /></label>
          <button type="submit" disabled={disabled || opening || !answer.trim()}>{opening ? 'Agent 正在思考…' : '回答并继续'}</button>
          <small>每次只确认一个关键问题；信息足够明确后，Agent 会在这里生成学习计划。</small>
        </form>}
        {clarifying && opening && <p role="status">Agent 正在根据你的回答判断是否需要继续澄清…</p>}
      </section></details>}
      {!clarifying && <section className="wiki-learning-plan" aria-label="学习计划">
      {topic.goal && <p className="wiki-learning-goal">{topic.goal}</p>}
      {topic.steps.length > 0 && <>
        <header className="wiki-learning-curriculum-header"><h3>要学的内容</h3><span>{topic.steps.length} 个主题</span></header>
        <p className="wiki-learning-curriculum-hint">点击一个主题，在下方开始学习。可以按顺序学，也可以从感兴趣的内容开始。</p>
        <ol className="wiki-learning-steps" aria-label="学习内容">{topic.steps.map((step, index) => <li key={index}>
          <button type="button" disabled={readOnly || disabled || opening} onClick={() => study('topic', '', index)}><span className="wiki-learning-step-number">{index + 1}</span><span>{step.text}{topic.lessons?.some(lesson => lesson.stepIndex === index) && <small>已有讲解，可再次学习；理解程度尚需实际反馈</small>}</span><span className="wiki-learning-step-action">{step.done || topic.lessons?.some(lesson => lesson.stepIndex === index) ? '再学一次' : '开始学习'} →</span></button>
        </li>)}</ol>
        <details className="wiki-learning-completion"><summary><strong>完成记录 {topic.completed} / {topic.steps.length}</strong><span>查看或更正</span></summary>
          <p>这里是你自行确认学过的记录。Agent 提供过讲解会在目录注明，但不会自动标记学完，也不代表已经掌握。</p>
          <ul>{topic.steps.map((step, index) => { const done = pendingStep?.index === index ? pendingStep.done : step.done; return <li key={index}><span>{step.text}</span><small>{done ? '已记录完成' : '未记录完成'}</small>{!readOnly && <button type="button" aria-label={`${done ? '取消完成' : '记录完成'}：${step.text}`} disabled={disabled || opening} onClick={() => toggle(index, !done)}>{pendingStep?.index === index ? '保存中…' : done ? '取消完成' : '记录完成'}</button>}</li>; })}</ul>
        </details>
      </>}
      {topic.next && <div className="wiki-learning-next"><strong>下次继续</strong><p>{topic.next}</p></div>}
      </section>}
      {!readOnly && !clarifying && <div className="wiki-learning-actions">{Object.entries(learningModes).map(([mode, label]) => <button type="button" key={mode} disabled={disabled || opening} onClick={() => study(mode)}>{label}</button>)}</div>}
      {!clarifying && <section className="wiki-learning-study wiki-learning-clarification" aria-label="学习对话">
        <header className="wiki-learning-study-header"><h3>一起学习</h3><span>{topic.studyConversation.length ? `${topic.studyConversation.length} 条对话 · 自动保存` : '在这里讲解、练习和提问'}</span></header>
        {!topic.studyConversation.length && <p className="wiki-muted">点击“继续学习”开始讲解，或直接写下你的问题。</p>}
        <ol ref={studyHistory} tabIndex={0} aria-label="已保存的学习对话">{topic.studyConversation.map((message, index) => <li key={index} data-role={message.role}><strong>{message.role === 'user' ? '我' : 'Agent'}</strong><Suspense fallback={<p>{message.text}</p>}><Markdown>{message.text}</Markdown></Suspense></li>)}</ol>
        {pendingStudy && <div role="status"><p>{pendingStudy}</p><p>Agent 正在回复…</p></div>}
        {!readOnly && <form onSubmit={event => { event.preventDefault(); void study('message'); }}>
          <label>提问或继续学习<textarea aria-label="提问或继续学习" value={studyAnswer} onChange={event => setStudyAnswer(event.target.value)} rows={3} maxLength={6000} disabled={disabled || opening} placeholder="哪里没听懂，可以直接问；也可以让 Agent 继续讲…" /></label>
          <button type="submit" disabled={disabled || opening || !studyAnswer.trim()}>发送</button>
          <small>讲解、练习、回答和学习记录都保存在这张卡片中。</small>
        </form>}
        {topic.studyMemory && <details className="wiki-learning-memory"><summary>学习记录</summary><Suspense fallback={<p>{topic.studyMemory}</p>}><Markdown>{topic.studyMemory}</Markdown></Suspense></details>}
      </section>}
      {error && <p className="wiki-error" role="alert">{error}</p>}
      {!readOnly && <div className="wiki-learning-restart">{confirmRestart ? <><p>清空这张卡片的需求问答、计划、学习对话和进度，保留原文，重新从普通文字卡片开始。</p><div className="wiki-learning-actions"><button type="button" disabled={disabled || opening} onClick={restart}>清空学习记录并重新开始</button><button type="button" onClick={() => setConfirmRestart(false)}>取消</button></div></> : <button type="button" disabled={disabled || opening} onClick={() => setConfirmRestart(true)}>重新开始</button>}</div>}
    </div>
    <details className="wiki-learning-document"><summary>我的原文</summary><Suspense fallback={<p role="status">正在读取内容…</p>}><Markdown>{element.body}</Markdown></Suspense></details>
  </div>;
}
