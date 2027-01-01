import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, ChevronRight, Inbox, Layers, Pin, PinOff, Plus, Upload } from "lucide-react";
import { elementLabel } from "../../../../shared/domain/elements.js";
import DeskThumb from "./DeskThumb.jsx";
import { Button, IconButton } from "../../ui/index.js";
import { clipboardMedia } from "../../contentDrafts.js";
import { notePreview } from "../../libraryText.js";
import { isEditableTarget, overlayOpen } from "../../shortcuts.js";
import useWikiResource from "../../useWikiResource.js";
import { deskPath, deskRequest } from "./deskApi.js";
import DeskSearch from "./DeskSearch.jsx";
import QuickNote from "./QuickNote.jsx";
import { FilterList, FilterEditor } from "./FilterEditor.jsx";
import "./desk.css";

const date = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" });

function DeskItem({ item, pinned, spaceId, busy, onOpen, onPin }) {
  const { heading, preview } = item.kind === "text" ? notePreview(item) : { heading: elementLabel(item) };
  const subtitle = item.album ? `${item.album.itemCount} 张图片` : preview || item.tags.join(" · ");
  const time = new Date(item.updatedAt);
  return <li className="desk-item" data-kind={item.kind}>
    <button type="button" className="desk-item-open" disabled={busy} aria-label={`打开内容：${heading}`} onClick={() => onOpen(item)}>
      <DeskThumb item={item} spaceId={spaceId} pinned={pinned} />
      <span className="desk-item-copy"><strong>{heading}</strong>
        {subtitle && <small>{subtitle}</small>}
      </span>
      {!pinned && Number.isFinite(time.getTime()) && <time dateTime={item.updatedAt} title={time.toLocaleString("zh-CN")}>{shortDate.format(time)}</time>}
    </button>
    <IconButton size="sm" disabled={busy} icon={pinned ? PinOff : Pin} label={`${pinned ? "取消固定" : "固定到书桌"}：${heading}`}
      onClick={() => onPin(item.id, !pinned)} />
  </li>;
}

export default function Desk({ space, drafts, revision, onBrowse, onCreate, onChanged, onBusyChange }) {
  const [version, setVersion] = useState(0), [error, setError] = useState("");
  const [editing, setEditing] = useState(null), [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false), [expanded, setExpanded] = useState(false);
  const [allFilters, setAllFilters] = useState(false);
  const input = useRef(null);
  const refresh = () => setVersion(n => n + 1);
  const overview = useWikiResource(deskPath(space.id), revision + version, 0, 0, { retain: true });
  const info = overview.data;
  const items = new Map(info?.elements.map(item => [item.id, item]));
  const pins = info?.pinIds || [], filters = info?.filters || [];
  const latest = info?.recentIds.filter(id => !pins.includes(id)) || [];
  const empty = info ? info.total === 0 : space.elementCount === 0;
  const onOpen = item => onBrowse({}, item);
  function setLock(value) { setBusy(value); onBusyChange(value); }
  async function pin(id, pinned) {
    if (busy) return;
    setLock(true); setError("");
    try { await deskRequest(space.id, "/pins/" + id, pinned ? "PUT" : "DELETE"); refresh(); }
    catch (failure) { setError(failure.message); }
    finally { setLock(false); }
  }
  useEffect(() => {
    function keydown(event) {
      if (!busy && !event.defaultPrevented && !event.isComposing && !event.repeat && !event.ctrlKey && !event.metaKey &&
          !event.altKey && !event.shiftKey && event.key.toLowerCase() === "n" && !overlayOpen() && !isEditableTarget(event.target)) {
        event.preventDefault(); input.current?.focus();
      }
    }
    function paste(event) {
      if (busy || event.defaultPrevented || overlayOpen() || !event.clipboardData) return;
      const files = clipboardMedia(event.clipboardData);
      if (!files.length && isEditableTarget(event.target)) return;
      const text = event.clipboardData.getData("text/plain");
      if (files.length || text.trim()) { event.preventDefault(); onCreate({ files, text }); }
    }
    window.addEventListener("paste", paste);
    window.addEventListener("keydown", keydown);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("paste", paste);
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("focus", refresh);
    };
  }, [busy, onCreate]);
  const renderItems = (ids, pinned) => ids.map(id => items.has(id) && <DeskItem key={id} item={items.get(id)}
    spaceId={space.id} busy={busy} pinned={pinned} onOpen={onOpen} onPin={pin} />);
  return <main className="wiki-main desk" aria-label="我的书桌" onDragOver={event => {
    if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); if (!busy) setDragging(true); }
  }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
  onDrop={event => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault(); setDragging(false);
    if (busy || overlayOpen()) return;
    const entries = Array.from(event.dataTransfer.items || []).map(item => item.webkitGetAsEntry?.()).filter(Boolean);
    onCreate({ files: [...event.dataTransfer.files], directories: entries.some(entry => entry.isDirectory) ? entries : [] });
  }}>
    <header className="desk-header">
      <div><h1>我的书桌</h1><span>{date.format(new Date())}</span></div>
      <DeskSearch spaceId={space.id} revision={revision + version} onBrowse={onBrowse} disabled={busy} />
      <Button icon={Plus} disabled={busy} onClick={() => onCreate()}>{empty ? "添加第一份资料" : "添加内容"}</Button>
    </header>
    {(overview.error || error) && <div role="alert" className="wiki-error">{overview.error || error}
      <Button onClick={() => { setError(""); refresh(); }}>重新读取</Button></div>}
    <div className="desk-layout">
      <QuickNote space={space} drafts={drafts} input={input} onChanged={onChanged} onBusyChange={setLock} onOpen={onOpen} />
      <section className="desk-shortcuts" aria-label="常用筛选">
        <header><h2>常用筛选</h2><IconButton icon={Plus} size="sm" label="新建常用筛选" disabled={busy} onClick={() => setEditing("new")} /></header>
        <div className="desk-builtins">
          <Button variant="ghost" icon={Inbox} disabled={busy} onClick={() => onBrowse({ untagged: true })}>
            待整理<small>未加标签</small><b>{info?.untagged ?? "…"}</b><ChevronRight size={15} />
          </Button>
          <Button variant="ghost" icon={BookOpen} disabled={busy} onClick={() => onBrowse({ materialOnly: true })}>
            仅看资料<ChevronRight size={15} />
          </Button>
          <Button variant="ghost" icon={Layers} disabled={busy} onClick={() => onBrowse({})}>
            全部内容<b>{info?.total ?? "…"}</b><ChevronRight size={15} />
          </Button>
        </div>
        <FilterList disabled={busy} filters={allFilters ? filters : filters.slice(0, 5)} onUse={onBrowse} onEdit={setEditing} />
        {filters.length > 5 && <Button size="sm" variant="ghost" onClick={() => setAllFilters(value => !value)}>
          {allFilters ? "收起" : `查看全部 ${filters.length} 组`}
        </Button>}
      </section>
      <div className="desk-library">
        {pins.length > 0 && <section aria-label="已固定" className="desk-pinned" data-expanded={expanded || undefined}>
          <header><h2><Pin size={17} />已固定</h2>{pins.length > 2 && <Button size="sm" variant="ghost"
            className={pins.length === 3 ? "desk-expand-mobile" : ""} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
            {expanded ? "收起" : `查看全部 ${pins.length} 项`}
          </Button>}</header>
          <ul>{renderItems(expanded ? pins : pins.slice(0, 3), true)}</ul>
        </section>}
        {latest.length > 0 && <section aria-label="最近更新" className="desk-recent">
          <header><h2>最近更新</h2><Button variant="ghost" size="sm" disabled={busy} onClick={() => onBrowse({})}>查看全部<ArrowUpRight size={15} /></Button></header>
          <ul>{renderItems(latest, false)}</ul>
        </section>}
        {empty && !overview.error && <section className="desk-empty" aria-label="开始收藏">
          <Upload size={24} /><h2>把第一份资料拖到这里</h2>
          <p>支持图片、视频、文本和图片文件夹，也可以直接粘贴。</p>
          <Button disabled={busy} onClick={() => onCreate()}>从本机添加</Button>
        </section>}
        {!info && !empty && overview.loading && <p role="status">正在读取书桌…</p>}
      </div>
    </div>
    {editing && <FilterEditor filter={editing === "new" ? null : editing} spaceId={space.id}
      onClose={() => setEditing(null)} onChanged={refresh} />}
    {dragging && <div className="wiki-drop-overlay"><Upload size={40} /><h2>松开后预览导入内容</h2></div>}
  </main>;
}
