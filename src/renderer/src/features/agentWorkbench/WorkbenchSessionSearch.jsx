import { useEffect, useRef, useState } from 'react';
import { ImagePlus, MessageCircle, Search, SquarePen } from 'lucide-react';
import { request } from '../../api.js';
import { modKey, overlayOpen } from '../../shortcuts.js';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { Tabs } from '../../ui/Tabs.jsx';
import UnreadResultDot from './UnreadResultDot.jsx';

const filters = [{ value: 'all', label: '全部' }, { value: 'actions', label: '操作' }, { value: 'sessions', label: '会话' }];
const actions = [
  { mode: 'chat', label: '新建会话', icon: SquarePen },
  { mode: 'image', label: '新建生图对话', icon: ImagePlus },
];

function SessionRow({ id, title, turnId, role, snippet, project, selected, busy, onChoose, unread }) {
  const hit = snippet && <>{snippet.before}<mark>{snippet.match}</mark>{snippet.after}</>;
  return <button className="workbench-search-row" type="button" title={title}
    aria-current={selected === id ? 'page' : undefined} disabled={busy} onClick={() => onChoose(id, 'chat', turnId)}>
    <MessageCircle size={16} aria-hidden="true" />
    <span className="workbench-search-copy">
      <span className="workbench-search-title">{role === 'title' ? hit : title}</span>
      {hit && role !== 'title' && <span className="workbench-search-snippet">{role === 'user' ? '你' : '助手'} · {hit}</span>}
    </span>
    {unread.has(id) && <UnreadResultDot />}
    {project && <small title={project}>{project}</small>}
  </button>;
}

function Results({ query, projectNames, ...rowProps }) {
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

  return <section className="workbench-search-group" aria-label="会话搜索结果">
    <h3>会话</h3>
    {results.map(row => <SessionRow key={row.id} {...row} project={projectNames.get(row.workspaceId)} {...rowProps} />)}
    {loading && <p role="status">正在搜索…</p>}
    {!loading && !error && !results.length && <p role="status">没有找到匹配的会话</p>}
    {error && <><p role="alert">{error}</p><button type="button" onClick={() => {
      setError(''); setLoading(true); setAttempt(value => value + 1);
    }}>重试搜索</button></>}
    {!loading && !error && nextBefore && <button type="button" onClick={() => {
      setLoading(true); setBefore(nextBefore);
    }}>显示更多会话</button>}
  </section>;
}

function SearchPalette({ sessions, projects, canCreateImage, onClose, onChoose, ...rowProps }) {
  const [value, setValue] = useState('');
  const [filter, setFilter] = useState('all');
  const input = useRef(null);
  const body = useRef(null);
  const query = value.trim();
  const projectNames = new Map(projects.map(project => [project.id, project.name]));
  const matches = actions.filter(action => (action.mode === 'chat' || canCreateImage) && action.label.includes(query));
  function choose(id, mode, turnId) {
    onClose();
    onChoose(id, mode, turnId);
  }
  function navigate(event) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const inInput = event.target === input.current;
    if (!inInput && !body.current.contains(event.target)) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const entries = [...body.current.querySelectorAll('button:enabled')];
    if (!entries.length) return;
    if (event.key === 'Enter') {
      if (inInput) { event.preventDefault(); entries[0].click(); }
      return;
    }
    event.preventDefault();
    const index = entries.indexOf(event.target);
    if (event.key === 'ArrowDown') entries[Math.min(index + 1, entries.length - 1)].focus();
    else if (inInput) entries.at(-1).focus();
    else (entries[index - 1] || input.current).focus();
  }
  return <DialogFrame label="搜索工作台会话" className="workbench-search-dialog" closeLabel="关闭搜索" onClose={onClose}
    bare onKeyDown={navigate} headerContent={<><label className="workbench-search-field">
      <Search size={19} aria-hidden="true" />
      <input ref={input} type="search" aria-label="搜索工作台会话" placeholder="搜索工作台会话…" value={value}
        onChange={event => setValue(event.target.value)} />
    </label>{value && <button type="button" className="text-button button-sm" onClick={() => {
      setValue(''); input.current.focus();
    }}>清空</button>}</>}
    footer={<Tabs label="搜索范围" items={filters} value={filter} onChange={setFilter} />}>
    <div ref={body} className="workbench-search-body">
      {filter !== 'sessions' && matches.length > 0 && <section className="workbench-search-group" aria-label="快捷操作">
        <h3>快捷操作</h3>
        {matches.map(({ mode, label, icon: Icon }) => <button type="button" key={mode} className="workbench-search-row"
          disabled={rowProps.busy} onClick={() => choose(null, mode)}><Icon size={16} aria-hidden="true" />{label}</button>)}
      </section>}
      {filter === 'actions' && !matches.length && <p role="status">没有找到匹配的操作</p>}
      {filter !== 'actions' && (query
        ? <Results key={query} query={query} projectNames={projectNames} {...rowProps} onChoose={choose} />
        : <section className="workbench-search-group" aria-label="最近会话">
          <h3>最近会话</h3>
          {sessions.slice(0, 8).map(session => <SessionRow key={session.id} id={session.id} title={session.data.title || '新会话'}
            project={projectNames.get(session.workspaceId)} {...rowProps} onChoose={choose} />)}
          {!sessions.length && <p role="status">还没有会话</p>}
        </section>)}
    </div>
  </DialogFrame>;
}

export default function WorkbenchSessionSearch(props) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function shortcut(event) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || !event.shiftKey
        || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f' || overlayOpen()) return;
      event.preventDefault();
      setOpen(true);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  return <>
    <button type="button" className="icon-only workbench-search-trigger" aria-label="搜索工作台会话"
      title={`搜索工作台会话（${modKey}+Shift+F）`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)}><Search size={17} aria-hidden="true" /></button>
    {open && <SearchPalette {...props} onClose={() => setOpen(false)} />}
  </>;
}
