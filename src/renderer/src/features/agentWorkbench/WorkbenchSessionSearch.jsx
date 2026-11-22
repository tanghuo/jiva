import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { request } from '../../api.js';
import UnreadResultDot from './UnreadResultDot.jsx';

function Results({ query, selected, busy, onSelect, unread }) {
  const [results, setResults] = useState([]);
  const [before, setBefore] = useState(null);
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: query });
      if (before) params.set('before', before);
      try {
        const page = await request(`/api/agent/sessions/search?${params}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResults(current => before ? [...current, ...page.results] : page.results);
        setNextBefore(page.nextBefore);
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, before ? 0 : 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, before, attempt]);

  return <div className="workbench-search-results" aria-label="会话搜索结果" role="group">
    {results.map(({ id, title, turnId, role, snippet }) => <button className="workbench-search-result" type="button" key={id}
      aria-current={selected === id ? 'page' : undefined} disabled={busy} onClick={() => onSelect(id, turnId)}>
      <strong>{title}{unread.has(id) && <UnreadResultDot />}</strong>
      <span>{role === 'user' ? '你' : '助手'} · {snippet.before}<mark>{snippet.match}</mark>{snippet.after}</span>
    </button>)}
    {loading && <p role="status">正在搜索…</p>}
    {!loading && !error && !results.length && <p role="status">没有找到匹配的会话</p>}
    {error && <><p role="alert">{error}</p><button type="button" onClick={() => {
      setError(''); setLoading(true); setAttempt(value => value + 1);
    }}>重试搜索</button></>}
    {!loading && !error && nextBefore && <button type="button" onClick={() => {
      setLoading(true); setBefore(nextBefore);
    }}>显示更多会话</button>}
  </div>;
}

export default function WorkbenchSessionSearch({ selected, busy, onSelect, unread, children }) {
  const [value, setValue] = useState('');
  const query = value.trim();
  return <>
    <label className="workbench-session-search">
      <Search size={15} aria-hidden="true" />
      <input type="search" aria-label="搜索聊天内容" placeholder="搜索聊天内容" value={value}
        onChange={event => setValue(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) setValue('');
        }} />
    </label>
    {query ? <Results key={query} query={query} selected={selected} busy={busy} onSelect={onSelect} unread={unread} /> : children}
  </>;
}
