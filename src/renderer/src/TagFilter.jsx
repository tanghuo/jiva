import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Tag, Tags, X } from "lucide-react";
import { maxElementTags } from "../../shared/domain/elements.js";

// Suggest tags from the current results, including searches and category views.
// Limit the sample so loading another page doesn't reshuffle shortcuts mid-click.
function frequentTags(elements) {
  const counts = new Map();
  for (const item of elements.slice(0, 30)) {
    for (const tag of item.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([tag]) => tag);
}

export default function TagFilter({ tags, aliases = [], selected, onChange, disabled, results, untagged, onUntagged }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const root = useRef(null);
  const trigger = useRef(null);
  const searchInput = useRef(null);
  const keyboardOpen = useRef(false);
  const suggestions = useMemo(() => results && frequentTags(results), [results]);
  useEffect(() => {
    if (!open) return;
    if (keyboardOpen.current || window.matchMedia("(pointer: fine)").matches) searchInput.current?.focus({ preventScroll: true });
    const close = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const query = search.trim().toLowerCase();
  const names = useMemo(() => {
    if (!open) return [];
    const all = [...new Set([...selected, ...tags])];
    if (!query) return all;
    const aliasMatches = new Set(aliases.filter(a => a.alias.toLowerCase().includes(query)).map(a => a.name));
    return all.filter(name => name.toLowerCase().includes(query) || aliasMatches.has(name));
  }, [open, selected, tags, aliases, query]);
  const activeTags = selected.length > 0 && <div className="wiki-tag-filter-selected" role="group" aria-label="已选标签">
    {selected.map((name) => <button type="button" key={name} disabled={disabled} title={name} aria-label={`取消筛选标签：${name}`}
      onClick={() => { onChange(selected.filter((tag) => tag !== name)); trigger.current?.focus({ preventScroll: true }); }}>
      <span>{name}</span><X size={13} />
    </button>)}
  </div>;
  return <><div className="wiki-tag-filter" ref={root} onKeyDown={(event) => {
    if (event.key === "Escape" && open && !event.nativeEvent.isComposing) {
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    }
  }}>
    <button ref={trigger} type="button" aria-label="按标签筛选" aria-expanded={open} disabled={disabled} onClick={(event) => { keyboardOpen.current = event.detail === 0; setOpen(!open); setSearch(""); }}>
      {results && <Tags size={15} aria-hidden="true" />}{untagged ? "未加标签" : selected.length ? `已选 ${selected.length} 个标签` : "全部标签"}<ChevronDown size={16} />
    </button>
    {open && <div className="wiki-tag-filter-menu" role="group" aria-label="标签筛选选项">
      <input ref={searchInput} aria-label="搜索标签" placeholder="搜索标签…" value={search} onChange={(event) => setSearch(event.target.value)} />
      <div className="wiki-tag-filter-options">
        {onUntagged && !query && <button type="button" className="text-button wiki-untagged" aria-pressed={untagged}
          disabled={disabled} onClick={() => { onUntagged(!untagged); setOpen(false); trigger.current?.focus(); }}>
          <Tag size={16} />未加标签
        </button>}
        {names.map((name) => <label key={name}>
        <input type="checkbox" checked={selected.includes(name)} disabled={disabled || (selected.length >= maxElementTags && !selected.includes(name))} onChange={() => onChange(selected.includes(name) ? selected.filter((tag) => tag !== name) : [...selected, name])} />
        <span>{name}</span>
      </label>)}{!names.length && <p role="status">{query ? "没有匹配的标签" : "当前空间还没有标签"}</p>}</div>
      <button type="button" disabled={(!selected.length && !untagged) || disabled} onClick={() => onChange([])}>清空标签</button>
    </div>}
    {!results && activeTags}
  </div>
  {untagged && <button type="button" className="text-button button-sm" disabled={disabled} aria-label="取消未加标签筛选" onClick={() => onUntagged(false)}><X size={14} />取消筛选</button>}
  {results && !untagged && (activeTags || (suggestions.length > 0 && <div className="wiki-tag-suggestions" role="group" aria-label="当前结果中的常用标签">
    {suggestions.map(name => <button type="button" key={name} disabled={disabled} title={name} aria-label={`筛选标签：${name}`}
      onClick={() => { onChange([name]); trigger.current?.focus({ preventScroll: true }); }}>
      <span>{name}</span>
    </button>)}
  </div>))}
  </>;
}
