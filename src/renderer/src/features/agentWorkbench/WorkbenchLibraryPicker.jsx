import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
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
import useWikiList from '../../useWikiList.js';
import WindowedWikiGrid from '../../WindowedWikiGrid.jsx';
import useWikiResource from '../../useWikiResource.js';
import { attachmentError, libraryImageReference, readReferenceImage } from './workbenchAttachments.js';
import { readMaterialPins, setMaterialPinned } from './workbenchMaterialPins.js';
import WorkbenchPromptMixer from './WorkbenchPromptMixer.jsx';
import WorkbenchPromptRefiner from './WorkbenchPromptRefiner.jsx';
import './workbenchLibrary.css';

const kinds = [{ value: 'image', label: '图片' }, { value: 'text', label: '文字' }, { value: 'album', label: '图集' }];
const imageKinds = kinds.filter(kind => kind.value !== 'text');
// The drawer clips the viewport's rootMargin. Prefetch both data and tiles inside its scroll area.
const scrollMargin = '480px 0px';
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

function PickerTile({ element, renderItem, group, onView }) {
  if (!group) return renderItem(element);
  const record = group.selected;
  return <div>{renderItem(element, `${group.label} · ${record.viewLabel}`)}
    {group.members.length > 1 && <select aria-label={`${group.label}的视角`} value={referenceSelectionKey(record)} onChange={event => onView(group.key, event.target.value)}>
      {group.members.map(member => <option key={referenceSelectionKey(member)} value={referenceSelectionKey(member)}>{member.viewLabel}</option>)}
    </select>}
  </div>;
}

function PickerGrid({ children }) {
  const [blockSizes] = useState(() => new Map());
  return <WindowedWikiGrid masonry cardWidth={125} blockSizes={blockSizes} scrollMargin={scrollMargin}>{children}</WindowedWikiGrid>;
}

function AlbumContents({ data, renderItem }) {
  const [q, setQ] = useState(''), [facets, setFacets] = useState({}), [views, setViews] = useState({});
  const reference = displayableReference(data);
  const images = new Map(data.items.map(item => [item.id, item]));
  const records = reference?.records.filter(record => images.has(record.imageId)) || [];
  const groups = reference ? referenceGroups(records, { q, facets, selections: views, fields: reference.fields }) : null;
  const results = groups || data.items.filter(item => [elementLabel(item), item.image.originalName, ...item.tags].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <input type="search" aria-label="搜索图集内图片" placeholder="搜索图集内图片…" value={q} onChange={event => setQ(event.target.value)} />
    {reference && <div className="library-picker-filters">{reference.fields.map(field => {
      const change = event => setFacets({ ...facets, [field.key]: event.target.value });
      return <label key={field.key}>{field.label}{field.type === 'enum'
        ? <select aria-label={field.label} value={facets[field.key] || ''} onChange={change}><option value="">全部</option>{[...new Set(records.map(record => record.facets[field.key]))].sort().map(value => <option key={value}>{value}</option>)}</select>
        : <input aria-label={field.label} value={facets[field.key] || ''} onChange={change} />}</label>;
    })}</div>}
    <div className="library-picker-results" key={JSON.stringify([q, facets])}>
      <PickerGrid>{results.map(item => groups
        ? <PickerTile key={item.key} element={images.get(item.selected.imageId)} group={item} renderItem={renderItem}
            onView={(key, value) => setViews({ ...views, [key]: value })} />
        : <PickerTile key={item.id} element={item} renderItem={renderItem} />)}</PickerGrid>
      {!results.length && <p className="wiki-muted">没有匹配的图片。</p>}
    </div>
  </>;
}

function LibraryPicker({ chat, textOnly, spaceId, remaining, attachedIds, pins, onPin, onApply, onClose, disabled, busy, error, imageAction, onLocal }) {
  const [kind, setKind] = useState(chat ? 'text' : 'image'), [q, setQ] = useState(''), [tags, setTags] = useState([]);
  const [material, setMaterial] = useState(false), [recent, setRecent] = useState(false);
  const [album, setAlbum] = useState(null), [preview, setPreview] = useState(null), [selected, setSelected] = useState([]);
  const [revision, retry] = useState(0);
  const search = useRef(null), doubleClickItems = useRef([]);
  useLayoutEffect(() => { search.current?.focus(); }, []);
  const query = new URLSearchParams({ kind, q, spaceId, scope: 'library' });
  if (material) query.set('material', '1');
  if (recent && kind !== 'album') query.set('sort', 'recentUsage');
  tags.forEach(tag => query.append('tag', tag));
  if (tags.length > 1) query.set('tagMatch', 'all');
  const availableTags = useWikiResource(`/api/tags?spaceId=${spaceId}`, revision);
  const list = useWikiList(`/api/elements?${query}`, revision, q.trim() ? 180 : 0, !album, 1, scrollMargin);
  const albumResult = useWikiResource(album ? `/api/albums/${album.id}?spaceId=${spaceId}` : null, revision);
  const images = selected.filter(item => item.kind === 'image'), texts = selected.filter(item => item.kind === 'text');
  const single = imageAction && remaining === 1;
  const applyLabel = imageAction ? (images.length > 1 ? `${imageAction}（${images.length}）` : imageAction)
    : chat ? (selected.length ? `加入草稿（${selected.length}）` : '加入草稿')
    : images.length && texts.length ? `使用 ${selected.length} 项素材`
    : texts.length ? '插入提示词' : images.length ? `加入 ${images.length} 张参考图` : '使用选中素材';
  function remove(id) { setSelected(items => items.filter(item => item.id !== id)); }
  function card(item, label = elementLabel(item)) {
    const isImage = item.kind === 'image', isAlbum = item.kind === 'album';
    const chosen = selected.some(other => other.id === item.id);
    const pinned = pins.includes(item.id), pinLabel = pinned ? '取消固定' : '固定到常用';
    const imageId = isImage ? item.id : item.album?.coverImageId;
    const reason = chosen ? '' : unavailableReason(item, single ? 1 : remaining - images.length, attachedIds);
    return <article className="library-picker-card" key={item.id} data-selected={chosen || undefined}>
      <button type="button" className="library-picker-item" disabled={Boolean(reason)} title={reason || (isAlbum ? label : `${label}（双击确认）`)}
        aria-label={`${isAlbum ? '打开图集' : '选择'}：${label}`} aria-pressed={isAlbum ? undefined : chosen} onClick={event => {
          if (isAlbum) { setAlbum(item); return; }
          if (event.detail > 1) return;
          // Keep the confirmation order even when the first click deselects an already chosen item.
          doubleClickItems.current = chosen ? selected : single ? [item] : [...selected, item];
          if (chosen) remove(item.id);
          else setSelected(doubleClickItems.current);
        }} onDoubleClick={isAlbum ? undefined : () => apply(doubleClickItems.current)}>
        {imageId ? <img loading="lazy" decoding="async" src={thumbnail(imageId, spaceId)} alt=""
          style={item.image?.width && item.image.height ? { aspectRatio: `${item.image.width} / ${item.image.height}` } : undefined} /> : isAlbum ? <FolderOpen size={18} /> : <FileText size={16} />}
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
  return <DialogFrame bare title={chat ? '选入草稿' : '从内容库选'} className="library-picker" closeLabel="关闭素材选择" onClose={onClose} busy={busy}
    footer={<>
      <span className="ui-dialog-status">{textOnly ? '此会话仅支持文字' : imageAction ? `已选 ${images.length}/${remaining} 张`
        : `还可选 ${Math.max(0, remaining - images.length)} 张${chat ? '图片' : '参考图'}`}</span>
      {onLocal && <Button disabled={disabled || busy} onClick={() => { onClose(); onLocal(); }}>从本地选择</Button>}
      <Button variant="primary" disabled={disabled || busy || !selected.length || images.length > remaining} onClick={() => apply(selected)}>{busy ? '正在加入…' : applyLabel}</Button>
    </>}>
    <fieldset disabled={busy} className="library-picker-body">
      {!textOnly && <Tabs label="素材类型" value={kind} items={imageAction ? imageKinds : kinds} onChange={next => { setKind(next); setAlbum(null); }} />}
      {chat && <small className="wiki-muted">{textOnly ? '文字将插入光标处。' : '文字将插入光标处，图片将作为附件。'}确认发送前可修改。</small>}
      {album ? <button className="text-button library-picker-back" type="button" onClick={() => setAlbum(null)}><ArrowLeft size={16} />{elementLabel(album)}</button> : <>
        <input ref={search} type="search" aria-label="搜索素材" placeholder="搜索名称、文字或标签…" value={q} onChange={event => setQ(event.target.value)} />
        <div className="library-picker-filters">
          <TagFilter tags={availableTags.data?.tags || []} aliases={availableTags.data?.aliases || []} selected={tags} onChange={setTags} />
          <label><input type="checkbox" checked={material} onChange={event => setMaterial(event.target.checked)} />仅看资料</label>
          {kind !== 'album' && <label><input type="checkbox" checked={recent} onChange={event => setRecent(event.target.checked)} />最近使用</label>}
        </div>
      </>}
      {(albumResult.error || availableTags.error) && <p role="alert">{albumResult.error || availableTags.error} <button type="button" onClick={() => retry(value => value + 1)}>重试</button></p>}
      {album && (albumResult.loading ? <p role="status">正在读取素材…</p> : albumResult.data && (albumResult.data.album.spaceId === spaceId
        ? <AlbumContents key={album.id} data={albumResult.data} renderItem={card} /> : <p role="alert">图集已移出当前空间。</p>))}
      <div className="library-picker-results" key={query.toString()} hidden={!!album}>
        {list.data && (kind === 'text'
          ? <div className="library-picker-texts">{list.data.elements.map(item => card(item))}</div>
          : <PickerGrid>{list.data.elements.map(item => <PickerTile key={item.id} element={item} renderItem={card} />)}</PickerGrid>)}
        {list.data && !list.data.elements.length && <p className="wiki-muted">没有匹配的素材。</p>}
        <div className="library-picker-more" ref={list.sentinel}>
          {list.error ? <p role="alert">{list.error} <button type="button" onClick={list.retry}>重试</button></p>
            : list.loading ? <span role="status">正在读取素材…</span>
            : list.hasMore ? <button type="button" className="text-button" onClick={list.loadMore}>加载更多</button>
            : list.data?.pagination.page > 1 && <span role="status">已显示全部 {list.data.elements.length} 项</span>}
        </div>
      </div>
    </fieldset>
    <div className="library-picker-selection" aria-label="已选素材">{selected.length ? selected.map(item =>
      <button type="button" disabled={busy} key={item.id} title={elementLabel(item)} aria-label={`移除：${elementLabel(item)}`} onClick={() => remove(item.id)}>
        <span>{elementLabel(item)}</span><X size={12} /></button>) : <small>{single ? '选择一张图片，双击确认' : '单击可多选，双击确认'}</small>}</div>
    {error && <p className="library-picker-error" role="alert">{error}</p>}
    {preview && <DialogFrame title={elementLabel(preview)} closeLabel="关闭素材预览" className="library-picker-detail" onClose={() => setPreview(null)}>
      {preview.kind === 'text' ? <pre>{preview.body}</pre> : <img src={apiUrl(`/api/elements/${preview.id}/image?spaceId=${spaceId}`)} alt={elementLabel(preview)} />}
    </DialogFrame>}
  </DialogFrame>;
}

export default function WorkbenchLibraryPicker({ ref, chat = false, compact = false, textOnly = false, spaceId, textarea, draft, setText, remaining, references, refinerModels, mixerMemory, previousPrompts, attachedIds = [], onImages, disabled, iteration }) {
  const preference = refinerModels?.preference;
  const [open, setOpen] = useState(null), selection = useRef(null);
  const [pins, setPins] = useState(() => readMaterialPins(spaceId));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  function chooseImages(options) {
    setError('');
    setOpen(options);
  }
  useImperativeHandle(ref, () => ({ chooseImages }));
  // The iteration owns these images. Do not insert them into the composer's draft.
  async function applyImages(items) {
    if (busy || disabled || !items.length || items.length > open.remaining || items.some(item => item.kind !== 'image')) return;
    setBusy(true); setError('');
    try {
      const images = [];
      for (const item of items) {
        const reference = libraryImageReference(item);
        images.push({ key: reference.key, imageId: item.id, file: await readReferenceImage(reference) });
      }
      open.onSelect(images);
      items.forEach(item => recordElementUsage(item.id, 'reference'));
      setOpen(null);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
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
  function chooseCharacters() {
    rememberSelection();
    const targetId = mixerMemory.getSnapshot().reverseTarget?.imageId;
    chooseImages({ imageAction: '添加角色图', attachedIds: targetId ? [...attachedIds, targetId] : attachedIds });
  }
  async function apply(items, onAdded) {
    const node = textarea.current;
    if (!node || node.disabled || busy || disabled || !items.length) return;
    const images = items.filter(item => item.kind === 'image'), texts = items.filter(item => item.kind === 'text');
    if (images.length > Math.max(0, remaining)) { setError('本轮参考图已达上限'); return; }
    const { start, end } = selection.current;
    const insert = texts.map(item => item.body).join(chat ? '\n\n' : '\n');
    function added(item) { onAdded?.(item); recordElementUsage(item.id, 'reference'); }
    setBusy(true); setError('');
    try {
      const value = texts.length ? agentText(node.value.slice(0, start) + insert + node.value.slice(end)) : '';
      if (images.length) await onImages(images, added);
      if (textarea.current !== node || !node.isConnected) return;
      if (texts.length) { setText(value); texts.forEach(added); }
      setOpen(null);
      setFocusAfterUse({ node, caret: texts.length ? start + insert.length : null });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const label = chat ? '选入草稿' : '从内容库选';
  const trigger = <button type="button" className={compact ? 'icon-only' : 'workbench-library-trigger'} title={label} aria-label={label}
    disabled={disabled || busy || !spaceId} onClick={() => { rememberSelection(); setError(''); setOpen({}); }}>
    <BookOpen size={compact ? 18 : 16} />{!compact && <span>{label}</span>}
  </button>;
  return <>
    {chat ? trigger : <>
      <div className="workbench-library-controls">
        {trigger}
        <WorkbenchPromptMixer references={references} memory={mixerMemory} previousPrompts={previousPrompts} textarea={textarea} setText={setText} disabled={disabled || busy}
          iteration={{ ...iteration, chooseImages, chooseCharacters, selection: preference.choice ?? undefined, refinerModels, setPreference: preference.setPreference }} />
        <div className="prompt-refine-controls">
          <WorkbenchPromptRefiner models={refinerModels} {...preference} memory={mixerMemory} draft={draft} references={references} textarea={textarea} setText={setText} disabled={disabled || busy} />
        </div>
      </div>
      <FrequentMaterials spaceId={spaceId} pins={pins} remaining={remaining} attachedIds={attachedIds} disabled={disabled || busy}
        onUse={item => { rememberSelection(); apply([item]); }} />
    </>}
    {open ? <LibraryPicker chat={chat} textOnly={textOnly} spaceId={spaceId} pins={pins} onPin={pin} disabled={disabled} busy={busy} error={error}
      remaining={open.remaining ?? remaining} attachedIds={open.attachedIds ?? attachedIds} imageAction={open.imageAction} onLocal={open.onLocal}
      onApply={open.onSelect ? applyImages : apply} onClose={() => { setOpen(null); setError(''); }} /> : error && <p className="library-picker-error" role="alert">{error}</p>}
  </>;
}
