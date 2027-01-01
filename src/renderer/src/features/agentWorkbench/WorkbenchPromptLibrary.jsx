import { useEffect, useState } from 'react';
import { request } from '../../api.js';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { Button } from '../../ui/Button.jsx';
import { mixerChoices } from '../../../../shared/domain/agentWorkbench/promptMixer.js';
import { visualChoices } from '../../../../shared/domain/agentWorkbench/illustrationPresets.js';

const kinds = { '': '全部', pool: '素材批次', story: '原创故事', quick: '已存提示词' };

export default function WorkbenchPromptLibrary({ onClose, onRestore }) {
  const [kind, setKind] = useState(''), [query, setQuery] = useState(''), [pages, setPages] = useState([]);
  const [page, setPage] = useState(null), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const before = pages.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ kind, q: query });
    if (before !== undefined) params.set('before', before);
    setPage(null); setError('');
    request('/api/agent/prompt-library?' + params, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setPage(data); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [kind, query, before, retry]);
  return <DialogFrame title="生成器素材库" closeLabel="关闭素材库" size="wide" className="workbench-prompt-mixer"
    onClose={onClose} footer={<><Button disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>上一页</Button>
      <Button disabled={page?.before == null} onClick={() => setPages([...pages, page.before])}>下一页</Button></>}>
    <div className="prompt-library-filter"><label>类型<select aria-label="类型" value={kind} onChange={event => { setKind(event.target.value); setPages([]); }}>
      {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>搜索<input type="search" placeholder="搜索故事、情境或提示词" maxLength={120} value={query}
        onChange={event => { setQuery(event.target.value); setPages([]); }} /></label></div>
    {error ? <div role="alert">{error} <Button size="sm" onClick={() => setRetry(retry + 1)}>重试</Button></div> : !page ? <p role="status">正在读取素材…</p> :
      page.items.length === 0 ? <p>{query || kind ? '没有找到匹配的素材。' : '这里会自动收录 Agent 生成的每批素材和原创故事。快速拼接的结果可以手动存入。'}</p> :
      page.items.map(item => <article className="prompt-library-item" key={item.id}>
        <small>{item.source === 'reverse' ? '参考图反推' : kinds[item.kind]} · {new Date(item.createdAt).toLocaleDateString()}
          {item.source === 'reverse' ? (item.referenceCount ? ` · ${item.referenceCount} 张角色图` : ' · 仅目标图')
            : ` · ${mixerChoices.genre.items[item.choices.genre]} · ${visualChoices.style.items[item.choices.style][0]}`}</small>
        <strong>{item.title || (item.kind === 'pool' ? item.moments[0] : item.prompt.slice(0, 60))}</strong>
        {item.kind === 'pool' ? <details><summary>{item.moments.length} 个情境 · {item.cameras.length} 个镜头</summary>
          <div className="prompt-mixer-list">{[['情境', item.moments], ['镜头', item.cameras]].map(([label, list]) =>
            <div key={label}><strong>{label}</strong><ul>{list.map((phrase, index) => <li key={index}>{phrase}</li>)}</ul></div>)}</div>
        </details> : <p>{item.story || item.rules}</p>}
        {item.kind === 'pool' && item.rules && <small>额外要求 · {item.rules}</small>}
        <Button size="sm" onClick={() => onRestore(item)}>{item.kind === 'pool' ? '用这批素材拼接' : item.kind === 'story' ? '打开故事和提示词' : '取回提示词'}</Button>
      </article>)}
  </DialogFrame>;
}
