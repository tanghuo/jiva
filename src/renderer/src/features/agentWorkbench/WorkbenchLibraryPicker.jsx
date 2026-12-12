import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Check, FileText, FolderOpen, Maximize2, Pin, X } from 'lucide-react';
import { elementLabel } from '../../../../shared/domain/elements.js';
import { agentText } from '../../../../shared/domain/agentWorkbench/contracts.js';
import { displayableReference, referenceGroups, referenceSelectionKey } from '../../../../shared/domain/referenceCollections.js';
import { apiUrl, request } from '../../api.js';
import { recordElementUsage } from '../../elementUsage.js';
import TagFilter from '../../TagFilter.jsx';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { Button } from '../../ui/Button.jsx';
import { Tabs } from '../../ui/Tabs.jsx';
import useWikiResource from '../../useWikiResource.js';
import { attachmentError } from './workbenchAttachments.js';
import { readMaterialPins, setMaterialPinned } from './workbenchMaterialPins.js';
import WorkbenchPromptMixer from './WorkbenchPromptMixer.jsx';
import WorkbenchPromptRefiner from './WorkbenchPromptRefiner.jsx';
import './workbenchLibrary.css';

const kinds = [{ value: 'image', label: '图片' }, { value: 'text', label: '文字' }, { value: 'album', label: '图集' }];
const pageSize = 24;
const thumbnail = (id, spaceId) => apiUrl(`/api/elements/${id}/thumbnail?width=400&spaceId=${spaceId}`);

function unavailableReason(item, remaining, attachedIds) {
  if (item.kind !== 'image') return '';
  if (attachedIds.includes(item.id)) return '已在本轮参考图中';
  if (remaining <= 0) return '本轮参考图已达上限';
  return attachmentError([{ type: item.image.mimeType, size: item.image.byteSize }]);
}

function FrequentMaterials({ spaceId, pins, remaining, attachedIds, disabled, onUse }) {
  const [revision, setRevision] = useState(0), [expanded, setExpanded] = useState(false);
  const [elements, setElements] = useState([]), [error, setError] = useState('');
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('element-usage-recorded', refresh);
    return () => window.removeEventListener('element-usage-recorded', refresh);
  }, []);
  useEffect(() => {
    if (!spaceId) return;
    const query = new URLSearchParams({ spaceId });
    pins.forEach(id => query.append('pin', id));
    const controller = new AbortController(), { signal } = controller;
    request(`/api/elements/frequent-materials?${query}`, { signal }).then(data => {
      if (!signal.aborted) { setElements(data.elements); setError(''); }
    }, failure => { if (!signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [spaceId, pins, revision]);
  if (error) return <button type="button" title={error} onClick={() => setRevision(value => value + 1)}>重新加载常用素材</button>;
  if (!elements.length) return null;
  const pinCount = elements.filter(item => pins.includes(item.id)).length;
  const visibleCount = Math.max(4, pinCount + 1);
  return <div className="library-shortcuts" role="group" aria-label="最近常用">
    <div className="library-shortcuts-heading">
      <small title="优先显示固定素材和最近用过的素材">最近常用</small>
      {elements.length > visibleCount && <button type="button" className="text-button" aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}>{expanded ? '收起' : `更多（${elements.length - visibleCount}）`}</button>}
    </div>
    <div className="library-shortcuts-items">{(expanded ? elements : elements.slice(0, visibleCount)).map(item => {
      const label = elementLabel(item), reason = unavailableReason(item, remaining, attachedIds);
      const pinned = pins.includes(item.id);
      return <button type="button" key={item.id} disabled={disabled || !!reason} title={reason || (pinned ? '已固定 · ' : '') + (item.body || label)}
        aria-label={`使用：${label}`} onClick={event => { if (event.detail <= 1) onUse(item); }}>
        {pinned && <Pin size={13} />}
        {item.kind === 'image' ? <img alt="" src={thumbnail(item.id, spaceId)} /> : !pinned && <FileText size={14} />}
        <span>{label}</span>
      </button>;
    })}</div>
  </div>;
}

function Pages({ page, count, setPage }) {
  if (count <= 1) return null;
  return <nav className="library-picker-pages" aria-label="素材分页">
    <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
    <span>{page} / {count}</span>
    <button type="button" disabled={page >= count} onClick={() => setPage(page + 1)}>下一页</button>
  </nav>;
}

function AlbumContents({ data, renderItem }) {
  const [q, setQ] = useState(''), [facets, setFacets] = useState({}), [views, setViews] = useState({}), [page, setPage] = useState(1);
  const reference = displayableReference(data);
  const images = new Map(data.items.map(item => [item.id, item]));
  const records = reference?.records.filter(record => images.has(record.imageId)) || [];
  const groups = reference ? referenceGroups(records, { q, facets, selections: views, fields: reference.fields }) : null;
  const results = groups || data.items.filter(item => [elementLabel(item), item.image.originalName, ...item.tags].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <input type="search" aria-label="搜索图集内图片" placeholder="搜索图集内图片…" value={q} onChange={event => { setQ(event.target.value); setPage(1); }} />
    {reference && <div className="library-picker-filters">{reference.fields.map(field => {
      const change = event => { setFacets({ ...facets, [field.key]: event.target.value }); setPage(1); };
      return <label key={field.key}>{field.label}{field.type === 'enum'
        ? <select aria-label={field.label} value={facets[field.key] || ''} onChange={change}><option value="">全部</option>{[...new Set(records.map(record => record.facets[field.key]))].sort().map(value => <option key={value}>{value}</option>)}</select>
        : <input aria-label={field.label} value={facets[field.key] || ''} onChange={change} />}</label>;
    })}</div>}
    <div className="library-picker-grid">{results.slice((page - 1) * pageSize, page * pageSize).map(item => {
      if (!groups) return renderItem(item);
      const record = item.selected;
      return <div key={item.key}>{renderItem(images.get(record.imageId), `${item.label} · ${record.viewLabel}`)}
        {item.members.length > 1 && <select aria-label={`${item.label}的视角`} value={referenceSelectionKey(record)} onChange={event => setViews({ ...views, [item.key]: event.target.value })}>
          {item.members.map(member => <option key={referenceSelectionKey(member)} value={referenceSelectionKey(member)}>{member.viewLabel}</option>)}</select>}
      </div>;
    })}</div>
    {!results.length && <p className="wiki-muted">没有匹配的图片。</p>}
    <Pages page={page} count={Math.ceil(results.length / pageSize)} setPage={setPage} />
  </>;
}

function LibraryPicker({ spaceId, remaining, attachedIds, pins, onPin, onApply, onClose, disabled, busy, error }) {
  const [kind, setKind] = useState('image'), [q, setQ] = useState(''), [tags, setTags] = useState([]);
  const [material, setMaterial] = useState(false), [recent, setRecent] = useState(false), [page, setPage] = useState(1);
  const [album, setAlbum] = useState(null), [preview, setPreview] = useState(null), [selected, setSelected] = useState([]);
  const [revision, retry] = useState(0);
  const search = useRef(null), doubleClickItems = useRef([]);
  useLayoutEffect(() => { search.current?.focus(); }, []);
  const query = new URLSearchParams({ kind, q, spaceId, page, pageSize, scope: 'active' });
  if (material) query.set('material', '1');
  if (recent && kind !== 'album') query.set('sort', 'recentUsage');
  tags.forEach(tag => query.append('tag', tag));
  if (tags.length > 1) query.set('tagMatch', 'all');
  const availableTags = useWikiResource(`/api/tags?spaceId=${spaceId}`, revision);
  const list = useWikiResource(album ? null : `/api/elements?${query}`, revision, 4, q.trim() ? 180 : 0);
  const albumResult = useWikiResource(album ? `/api/albums/${album.id}?spaceId=${spaceId}` : null, revision);
  const result = album ? albumResult : list;
  const images = selected.filter(item => item.kind === 'image'), texts = selected.filter(item => item.kind === 'text');
  const applyLabel = images.length && texts.length ? `使用 ${selected.length} 项素材`
    : texts.length ? '插入提示词' : images.length ? `加入 ${images.length} 张参考图` : '使用选中素材';
  function remove(id) { setSelected(items => items.filter(item => item.id !== id)); }
  function card(item, label = elementLabel(item)) {
    const isImage = item.kind === 'image', isAlbum = item.kind === 'album';
    const chosen = selected.some(other => other.id === item.id);
    const pinned = pins.includes(item.id), pinLabel = pinned ? '取消固定' : '固定到常用';
    const imageId = isImage ? item.id : item.album?.coverImageId;
    const reason = chosen ? '' : unavailableReason(item, remaining - images.length, attachedIds);
    return <article className="library-picker-card" key={item.id} data-selected={chosen || undefined}>
      <button type="button" className="library-picker-item" disabled={Boolean(reason)} title={reason || (isAlbum ? label : `${label}（双击确认）`)}
        aria-label={`${isAlbum ? '打开图集' : '选择'}：${label}`} aria-pressed={isAlbum ? undefined : chosen} onClick={event => {
          if (isAlbum) { setAlbum(item); return; }
          if (event.detail > 1) return;
          // Keep the confirmation order even when the first click deselects an already chosen item.
          doubleClickItems.current = chosen ? selected : [...selected, item];
          if (chosen) remove(item.id);
          else setSelected(doubleClickItems.current);
        }} onDoubleClick={isAlbum ? undefined : () => apply(doubleClickItems.current)}>
        {imageId ? <img loading="lazy" decoding="async" src={thumbnail(imageId, spaceId)} alt="" /> : isAlbum ? <FolderOpen size={18} /> : <FileText size={16} />}
        <span>{label}</span>{isAlbum && <small>{item.album.itemCount} 张</small>}
        {chosen && <Check className="library-picker-check" size={18} />}
      </button>
      {!isAlbum && <div className="library-picker-card-tools">
        <button type="button" title={pinLabel} aria-label={`${pinLabel}：${label}`} aria-pressed={pinned}
          onClick={() => onPin(item.id, !pinned)}><Pin size={14} />{!isImage && <span>{pinned ? '已固定' : '固定'}</span>}</button>
        <button type="button" className="icon-only" title="预览" aria-label={`预览：${label}`} onClick={() => setPreview(item)}><Maximize2 size={14} /></button>
      </div>}
    </article>;
  }
  function apply(items) {
    setSelected(items);
    onApply(items, item => remove(item.id));
  }
  return <DialogFrame bare title="从内容库选" className="library-picker" closeLabel="关闭素材选择" onClose={onClose} busy={busy}
    footer={<><span className="ui-dialog-status">还可选 {Math.max(0, remaining - images.length)} 张参考图</span><Button variant="primary" disabled={disabled || busy || !selected.length || images.length > remaining} onClick={() => apply(selected)}>{busy ? '正在加入…' : applyLabel}</Button></>}>
    <fieldset disabled={busy} className="library-picker-body">
      <Tabs label="素材类型" value={kind} items={kinds} onChange={next => { setKind(next); setAlbum(null); setPage(1); }} />
      {album ? <button className="text-button library-picker-back" type="button" onClick={() => setAlbum(null)}><ArrowLeft size={16} />{elementLabel(album)}</button> : <>
        <input ref={search} type="search" aria-label="搜索素材" placeholder="搜索名称、文字或标签…" value={q} onChange={event => { setQ(event.target.value); setPage(1); }} />
        <div className="library-picker-filters">
          <TagFilter tags={availableTags.data?.tags || []} aliases={availableTags.data?.aliases || []} selected={tags} onChange={values => { setTags(values); setPage(1); }} />
          <label><input type="checkbox" checked={material} onChange={event => { setMaterial(event.target.checked); setPage(1); }} />仅看资料</label>
          {kind !== 'album' && <label><input type="checkbox" checked={recent} onChange={event => { setRecent(event.target.checked); setPage(1); }} />最近使用</label>}
        </div>
      </>}
      {(result.error || availableTags.error) && <p role="alert">{result.error || availableTags.error} <button type="button" onClick={() => retry(value => value + 1)}>重试</button></p>}
      {result.loading ? <p role="status">正在读取素材…</p> : album ? result.data && (result.data.album.spaceId === spaceId
        ? <AlbumContents key={album.id} data={result.data} renderItem={card} /> : <p role="alert">图集已移出当前空间。</p>) : result.data && <>
        <div className={kind === 'text' ? 'library-picker-texts' : 'library-picker-grid'}>{result.data.elements.map(item => card(item))}</div>
        {!result.data.elements.length && <p className="wiki-muted">没有匹配的素材。</p>}
        <Pages page={page} count={result.data.pagination.pageCount} setPage={setPage} />
      </>}
    </fieldset>
    <div className="library-picker-selection" aria-label="已选素材">{selected.length ? selected.map(item =>
      <button type="button" disabled={busy} key={item.id} title={elementLabel(item)} aria-label={`移除：${elementLabel(item)}`} onClick={() => remove(item.id)}>
        <span>{elementLabel(item)}</span><X size={12} /></button>) : <small>单击可多选，双击确认</small>}</div>
    {error && <p className="library-picker-error" role="alert">{error}</p>}
    {preview && <DialogFrame title={elementLabel(preview)} closeLabel="关闭素材预览" className="library-picker-detail" onClose={() => setPreview(null)}>
      {preview.kind === 'text' ? <pre>{preview.body}</pre> : <img src={apiUrl(`/api/elements/${preview.id}/image?spaceId=${spaceId}`)} alt={elementLabel(preview)} />}
    </DialogFrame>}
  </DialogFrame>;
}

export default function WorkbenchLibraryPicker({ spaceId, textarea, draft, setText, remaining, references, refinerModels, mixerMemory, previousPrompts, attachedIds = [], onImages, disabled }) {
  const [open, setOpen] = useState(false), selection = useRef(null);
  const [pins, setPins] = useState(() => readMaterialPins(spaceId));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  function pin(id, pinned) {
    try { setPins(setMaterialPinned(spaceId, id, pinned)); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  const [focusAfterUse, setFocusAfterUse] = useState(null);
  useLayoutEffect(() => {
    if (!focusAfterUse) return;
    const { node, caret } = focusAfterUse;
    if (textarea.current === node && node.isConnected) {
      node.focus();
      if (caret !== null) node.setSelectionRange(caret, caret);
    }
    setFocusAfterUse(null);
  }, [focusAfterUse, textarea]);
  function rememberSelection() {
    const node = textarea.current;
    selection.current = { start: node.selectionStart, end: node.selectionEnd };
  }
  async function apply(items, onAdded) {
    const node = textarea.current;
    if (!node || node.disabled || busy || disabled || !items.length) return;
    const images = items.filter(item => item.kind === 'image'), texts = items.filter(item => item.kind === 'text');
    if (images.length > Math.max(0, remaining)) { setError('本轮参考图已达上限'); return; }
    const { start, end } = selection.current;
    const insert = texts.map(item => item.body).join('\n');
    function added(item) { onAdded?.(item); recordElementUsage(item.id, 'reference'); }
    setBusy(true); setError('');
    try {
      const value = texts.length ? agentText(node.value.slice(0, start) + insert + node.value.slice(end)) : '';
      if (images.length) await onImages(images, added);
      if (textarea.current !== node || !node.isConnected) return;
      if (texts.length) { setText(value); texts.forEach(added); }
      setOpen(false);
      setFocusAfterUse({ node, caret: texts.length ? start + insert.length : null });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="workbench-library-controls">
      <button type="button" className="workbench-library-trigger" title="从内容库选" aria-label="从内容库选" disabled={disabled || busy || !spaceId} onClick={() => {
        rememberSelection(); setError(''); setOpen(true);
      }}><BookOpen size={16} /><span>从内容库选</span></button>
      <WorkbenchPromptMixer references={references} memory={mixerMemory} previousPrompts={previousPrompts} textarea={textarea} setText={setText} disabled={disabled || busy} />
      <div className="prompt-refine-controls">
        <WorkbenchPromptRefiner models={refinerModels} memory={mixerMemory} draft={draft} references={references} textarea={textarea} setText={setText} disabled={disabled || busy} />
      </div>
    </div>
    <FrequentMaterials spaceId={spaceId} pins={pins} remaining={remaining} attachedIds={attachedIds} disabled={disabled || busy}
      onUse={item => { rememberSelection(); apply([item]); }} />
    {open ? <LibraryPicker spaceId={spaceId} remaining={remaining} attachedIds={attachedIds} pins={pins} onPin={pin} onApply={apply} disabled={disabled} busy={busy} error={error}
      onClose={() => { setOpen(false); setError(''); }} /> : error && <p className="library-picker-error" role="alert">{error}</p>}
  </>;
}
