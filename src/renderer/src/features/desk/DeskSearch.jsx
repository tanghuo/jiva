import { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { elementKindLabels, elementLabel, maxElementBody } from "../../../../shared/domain/elements.js";
import { literalMatches, matchExcerpt, notePreview } from "../../libraryText.js";
import MarkedText from "../../MarkedText.jsx";
import DeskThumb from "./DeskThumb.jsx";
import { modKey } from "../../shortcuts.js";
import useWikiResource from "../../useWikiResource.js";

function Suggestion({ item, query, spaceId }) {
  const { heading, preview } = item.kind === "text" ? notePreview(item, query) : { heading: elementLabel(item) };
  const tag = item.tags.find(value => literalMatches(value, query, 1).length);
  const matchedTag = tag && ["#" + tag, ...item.tags.filter(value => value !== tag)].join(" · ");
  const context = matchExcerpt(preview, query, 8, 48) || (literalMatches(heading, query, 1).length && preview)
    || matchedTag || preview || item.tags.join(" · ");
  return <>
    <DeskThumb item={item} spaceId={spaceId} />
    <span className="desk-item-copy">
      <strong><MarkedText text={heading} query={query} /></strong>
      {context && <small><MarkedText text={context} query={query} /></small>}
    </span>
    <small>{elementKindLabels[item.kind]}</small>
  </>;
}

// Suggestions use literal search only. Full results opt into the user's library settings.
export default function DeskSearch({ spaceId, revision, onBrowse, disabled }) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false), [composing, setComposing] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef(null), panel = useRef(null), id = useId();
  const q = value.trim();
  const open = !disabled && focused && !composing && Boolean(q);
  const query = new URLSearchParams({ spaceId, q, pageSize: 5 });
  const { data, error } = useWikiResource(open ? "/api/elements?" + query : null, revision, 0, 160);
  const hits = data?.elements || [];
  const selected = hits[active];
  useEffect(() => {
    if (!open || !panel.current) return;
    if (active === -1) panel.current.scrollTop = 0;
    else panel.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, active, data]);
  function navigate(filter, entry) {
    setFocused(false); setActive(-1);
    onBrowse(filter, entry);
  }
  const search = () => navigate({ q });
  const openItem = ({ id, kind }) => navigate({}, { id, kind, highlight: q });
  function keydown(event) {
    if (!open || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Escape") { event.preventDefault(); setValue(""); setActive(-1); }
    if (event.key === "Enter") { event.preventDefault(); if (selected) openItem(selected); else search(); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!data) return;
      setActive(index => event.key === "ArrowDown" ? Math.min(index + 1, hits.length) : Math.max(index - 1, -1));
    }
  }
  return <div className="desk-search" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); setActive(-1); }
  }}>
    <div className="wiki-search">
      <Search size={18} aria-hidden="true" />
      <input ref={input} disabled={disabled} value={value} maxLength={maxElementBody} role="combobox" autoComplete="off"
        aria-label="搜索这个空间" aria-expanded={open} aria-controls={open ? id : undefined} aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && active <= hits.length ? id + "-" + active : undefined}
        aria-keyshortcuts="Control+K Meta+K /" placeholder="搜索这个空间…" onFocus={() => setFocused(true)}
        onKeyDown={keydown} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onChange={event => { setValue(event.target.value); setActive(-1); }} />
      {value ? <button type="button" className="icon-only button-sm" aria-label="清除搜索词"
        onClick={() => { setValue(""); setActive(-1); input.current.focus(); }}><X size={15} /></button>
        : <kbd className="wiki-search-hint">{modKey} K</kbd>}
    </div>
    {open && <div className="desk-hits" ref={panel}>
      <div role="listbox" aria-label="搜索建议" id={id} onMouseDown={event => event.preventDefault()}>
        {hits.map((item, index) => <button type="button" key={item.id} role="option" aria-selected={active === index}
          id={id + "-" + index} tabIndex={-1} onClick={() => openItem(item)}>
          <Suggestion item={item} query={q} spaceId={spaceId} />
        </button>)}
        <button type="button" role="option" aria-selected={active === hits.length} id={id + "-" + hits.length} tabIndex={-1} onClick={search}>
          <Search size={15} />在内容库中搜索<kbd>Enter</kbd>
        </button>
      </div>
      <small role="status">{error ? "暂时无法读取建议" : !data ? "正在匹配…" : data.pagination.total
        ? `${data.pagination.total} 条本机匹配，可用 ↑ ↓ 选择` : "没有直接匹配的内容"}</small>
    </div>}
  </div>;
}
