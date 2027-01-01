import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronUp, Ellipsis, FileText, ImageIcon, Images, Layers, Pencil, Video } from "lucide-react";
import { elementKindLabels, elementLabel } from "../../shared/domain/elements.js";
import { apiUrl } from "./api.js";
import { recordElementUsage } from "./elementUsage.js";
import { notePreview } from "./libraryText.js";
import { Button, IconButton } from "./ui/index.js";
import MarkedText from "./MarkedText.jsx";
import NoteReader from "./NoteReader.jsx";
import useReadingWindow, { rowHeight } from "./useReadingWindow.js";
import "./readingList.css";

const icons = { text: FileText, image: ImageIcon, album: Images, video: Video };

function thumbnail(item, width) {
  const id = item.kind === "image" ? item.id : item.album?.cover?.imageId;
  return id ? apiUrl(`/api/elements/${id}/thumbnail?width=${width}&spaceId=${item.spaceId}`) : "";
}

function ReadingRow({ item, active, query, busy, index, total, onActivate, onOpen, wide, navigate, onMenu, onShowStack }) {
  const Icon = icons[item.kind];
  const [broken, setBroken] = useState(false);
  const url = thumbnail(item, 400);
  const { heading, preview } = item.kind === "text" ? notePreview(item, query) : { heading: elementLabel(item) };
  const subtitle = preview || item.tags?.join(" · ") || (item.album ? `${item.album.itemCount} 张图片` : elementKindLabels[item.kind]);
  const name = `${wide ? "预览" : "打开"}内容：${heading}`;
  return <li data-element-id={item.id} aria-setsize={total} aria-posinset={index + 1} data-active={active || undefined}
    style={{ top: index * rowHeight, height: rowHeight }}>
    <button type="button" className="reading-row" data-reader-index={index} aria-label={name} aria-current={active || undefined}
      title={heading} disabled={busy} tabIndex={active ? 0 : -1} onKeyDown={event => {
        if (event.key === "Enter" && wide && !event.nativeEvent.isComposing) { event.preventDefault(); onOpen(item.id); }
        else navigate(event, index);
      }} onClick={() => { onActivate(index); if (!wide) onOpen(item.id); }}>
      <span className="reading-thumbnail">{url && !broken ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
        : <Icon size={19} />}</span>
      <span className="reading-summary"><strong><MarkedText text={heading} query={query} /></strong>
        <small><MarkedText text={subtitle} query={query} /></small></span>
    </button>
    {item.similarStack?.count > 1 ? <Button variant="ghost" size="sm" icon={Layers} tabIndex={active ? 0 : -1}
      aria-label={`展开相似堆叠：${item.similarStack.count} 项`} disabled={busy} onClick={() => onShowStack(item.id)}>{item.similarStack.count}</Button>
      : onMenu && <IconButton icon={Ellipsis} label={`内容操作：${heading}`} size="sm" tabIndex={active ? 0 : -1}
        disabled={busy} onClick={event => onMenu(event, item)} />}
  </li>;
}

function Preview({ item, query, position, visible, busy, onSaved, onLocate, onEdit, onOpen, onError, onNotice, ...nav }) {
  const container = useRef(null);
  const video = useRef(null);
  const [broken, setBroken] = useState(false);
  const name = item.kind === "text" ? notePreview(item).heading : elementLabel(item);
  const src = thumbnail(item, 1200);
  useLayoutEffect(() => {
    const node = container.current;
    node.scrollTop = position.id === item.id ? position.document || 0 : 0;
    return () => {
      // The last scroll event can be pending when the user switches tabs.
      if (position.id === item.id && node.clientWidth) position.document = node.scrollTop;
    };
  }, [position, item.id]);
  useEffect(() => {
    const player = video.current;
    if (!visible) player?.pause();
    return () => player?.pause();
  }, [visible]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.body);
      onNotice("文字已复制");
      recordElementUsage(item.id, "copy");
    } catch (error) { onError("复制失败：" + error.message); }
  }
  return <article className="reading-preview" aria-label="阅读预览">
    <header>
      <span className="reading-index">{nav.index + 1} / {nav.total}</span>
      <IconButton icon={ChevronUp} size="sm" label="预览上一条" disabled={busy || !nav.index} onClick={() => nav.move(nav.index - 1)} />
      <IconButton icon={ChevronDown} size="sm" label="预览下一条" disabled={busy || nav.index + 1 === nav.loaded} onClick={() => nav.move(nav.index + 1)} />
      {onEdit && item.kind === "text" && !item.record && <IconButton icon={Pencil} size="sm" disabled={busy} label="编辑文字" onClick={() => onEdit(item)} />}
      <Button size="sm" disabled={busy} onClick={() => onOpen(item.id)} title="打开详情 · Enter">打开详情<ArrowUpRight size={14} /></Button>
    </header>
    <div ref={container} className="reading-body" tabIndex={0} onScroll={event => { if (event.currentTarget.clientWidth) position.document = event.currentTarget.scrollTop; }}>
      {item.kind === "text" ? <div className="wiki-text-document">
        <NoteReader body={item.body} query={query} scrollContainer={container} onCopy={copy} restoreScroll={position.document}
          element={item} disabled={busy} onSaved={onSaved} onOpen={onOpen} onLocate={onLocate} />
      </div> : <div className="reading-media">
        {item.video ? <video controls ref={video} preload="metadata" src={apiUrl(item.video.url)} onError={() => setBroken(true)} />
          : src && !broken && <button type="button" disabled={busy} aria-label="打开大图或图集" onClick={() => onOpen(item.id)}>
            <img alt={name} src={src} decoding="async" onError={() => setBroken(true)} /></button>}
        {broken && <p role="status">暂时无法预览，请打开详情检查原文件。</p>}
        <strong>{name}</strong>
        {item.album && <span>{item.album.itemCount} 张图片</span>}
      </div>}
      <div className="reading-meta">{item.tags?.map(tag => <span key={tag}>{tag}</span>)}</div>
    </div>
  </article>;
}

export default function ReadingList({ list, elements, query, positions, listPath, visible, busy, onSaved, onLocate, onOpen, onEdit, onMenu, onShowStack, onError, onNotice }) {
  const position = useMemo(() => positions.get(listPath) || {}, [positions, listPath]);
  const [chosen, setChosen] = useState(position.id ?? elements[0]?.id);
  const found = elements.findIndex(item => item.id === chosen);
  const active = found >= 0 ? found : Math.min(position.index ?? 0, elements.length - 1);
  const current = elements[active];
  const total = list.data.pagination.total || elements.length;
  function choose(index) {
    const id = elements[index].id;
    if (id !== position.id) position.document = 0;
    position.id = id;
    setChosen(id);
  }
  useLayoutEffect(() => {
    // An edit or excerpt can insert a new first row. Keep following the
    // document by ID, and only use its neighbour if it left the results.
    if (current && !list.refreshing && !list.loading) {
      if (position.id !== undefined && position.id !== current.id) position.document = 0;
      position.id = current.id;
      position.index = active;
      position.page = list.data.pagination.page;
      if (chosen !== current.id) setChosen(current.id);
    }
  }, [current, active, position, chosen, list.data, list.loading, list.refreshing]);
  const frame = useReadingWindow({ total: elements.length, active, activeId: current?.id, onChoose: choose, position });
  // A dialog is portalled out of its preview. Keep that owner mounted if
  // resizing the window hides the second column while an excerpt is being edited.
  const [previewId, setPreviewId] = useState(null);
  useLayoutEffect(() => {
    if (frame.wide) setPreviewId(current?.kind === "text" ? current.id : null);
  }, [frame.wide, current]);
  useLayoutEffect(() => {
    positions.delete(listPath); positions.set(listPath, position);
    if (positions.size > 8) positions.delete(positions.keys().next().value);
  }, [positions, listPath, position]);
  useEffect(() => {
    if (visible && frame.nearEnd && list.hasMore && !list.loading && !list.refreshing && !list.error) void list.loadMore();
  }, [visible, frame.nearEnd, list.hasMore, list.data, list.loading, list.refreshing, list.error]);
  return <div className="reading-list" ref={frame.root} data-split={frame.wide || undefined}>
    <div className="reading-scroll" ref={frame.list} onScroll={frame.measure}>
      <ul aria-label="阅读列表" style={{ height: rowHeight * elements.length }}>
        {frame.indexes.map(index => <ReadingRow key={elements[index].id} item={elements[index]} index={index} total={total}
          busy={busy} active={active === index} wide={frame.wide} navigate={frame.navigate} query={query}
          onActivate={choose} onMenu={elements[index].kind === "album" ? undefined : onMenu} onOpen={onOpen} onShowStack={onShowStack} />)}
      </ul>
      {list.hasMore && <Button variant="ghost" disabled={list.loading || list.refreshing} onClick={list.error ? list.retry : list.loadMore}>
        {list.loading ? "正在读取…" : list.error ? "重试加载" : "加载更多"}
      </Button>}
    </div>
    {current && (frame.wide || current.id === previewId) && <Preview key={current.id} item={current} visible={visible} busy={busy} position={position} query={query}
      onLocate={onLocate} onSaved={onSaved && (() => { onSaved(); if (!frame.wide) onNotice("摘录已存入内容库"); })} index={active} move={frame.move} total={total} loaded={elements.length} onOpen={onOpen} onEdit={onEdit} onError={onError} onNotice={onNotice} />}
  </div>;
}
