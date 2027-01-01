import { useEffect, useState } from "react";
import { Check, ChevronDown, Search, ShieldCheck, X } from "lucide-react";
import { readPreference, writePreference } from "./preferenceCookie.js";
import { modKey } from "./shortcuts.js";

const preference = "wikiLocalSearch";

function prefersLocal() {
  const stored = readPreference(preference);
  if (stored !== null) return stored === "true";
  try { return localStorage.getItem(preference) === "true"; } catch { return false; }
}

export function useLocalSearch() {
  const [localOnly, setLocalOnly] = useState(prefersLocal);
  useEffect(() => {
    // Other windows may tighten the preference. Never submit an already typed
    // private query to a model because a different window relaxed its setting.
    const sync = () => { if (prefersLocal()) setLocalOnly(true); };
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);
  function choose(value) {
    writePreference(preference, String(value));
    try { localStorage.setItem(preference, String(value)); } catch { /* Keep the current setting. */ }
    setLocalOnly(value);
  }
  return [localOnly, choose];
}

function SearchMode({ localOnly, onChange, inputRef, disabled }) {
  const Icon = localOnly ? ShieldCheck : Search;
  const label = localOnly ? "搜索方式，当前仅本机" : "搜索方式，当前综合搜索";
  function option(value, title, hint) {
    return <button type="button" aria-label={title} aria-pressed={localOnly === value} disabled={disabled} onClick={event => {
      event.currentTarget.closest("details").open = false;
      onChange(value);
      inputRef.current?.focus();
    }}>
      <span>{title}<small>{hint}</small></span>
      {localOnly === value && <Check size={16} aria-hidden="true" />}
    </button>;
  }
  return <details className="library-menu library-search-mode" data-local={localOnly || undefined}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        inputRef.current?.focus();
      }
    }}>
    <summary aria-label={label} title={label} aria-disabled={disabled || undefined} onClick={event => { if (disabled) event.preventDefault(); }}>
      <Icon size={18} aria-hidden="true" /><ChevronDown size={12} aria-hidden="true" />
    </summary>
    <div className="menu-panel" role="group" aria-label="内容库搜索方式">
      {option(false, "综合搜索", "启用语义检索后，会将搜索词发给配置的模型。")}
      {option(true, "仅本机搜索", "查文字、标签、文件名和已有图片说明，搜索词不发给模型。")}
    </div>
  </details>;
}

export default function LibrarySearch({ inputRef, value, onChange, disabled, semantic, localOnly, onLocalChange, hasResults }) {
  // IME candidate text stays in the input until composition commits.
  const [composition, setComposition] = useState(null);
  const text = composition ?? value;
  function clear() {
    setComposition(null);
    onChange("");
    inputRef.current?.focus();
  }
  function handleKey(event) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composition !== null) return;
    if (event.key === "Escape" && text) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    } else if (event.key === "ArrowDown" && hasResults && !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      const first = event.currentTarget.closest(".wiki-float")?.querySelector(".wiki-card-open:enabled, .reading-row[aria-current=true]:enabled");
      if (!first) return;
      event.preventDefault();
      first.focus({ preventScroll: true });
      first.scrollIntoView({ block: "nearest" });
    }
  }
  return <div className="wiki-search">
    {semantic && onLocalChange ? <SearchMode localOnly={localOnly} onChange={onLocalChange} inputRef={inputRef} disabled={disabled} />
      : <Search size={18} aria-hidden="true" />}
    <input ref={inputRef} aria-label="搜索内容" aria-keyshortcuts="Control+K Meta+K / ArrowDown"
      value={text} disabled={disabled} onKeyDown={handleKey}
      onCompositionStart={event => setComposition(event.currentTarget.value)}
      onCompositionEnd={event => { setComposition(null); onChange(event.currentTarget.value); }}
      onChange={event => {
        if (event.nativeEvent.isComposing || composition !== null) setComposition(event.target.value);
        else onChange(event.target.value);
      }}
      placeholder={localOnly ? "仅本机 · 搜索文字、标签或图片说明…" : semantic ? "搜索文字、标签、文件名或画面…" : "搜索文字、标签或文件名…"} />
    {text ? <>
      {hasResults && composition === null && <kbd className="wiki-search-hint wiki-results-hint" aria-hidden="true">↓ 结果</kbd>}
      <button type="button" className="icon-only button-sm" disabled={disabled} aria-label="清除搜索词" onClick={clear}><X size={15} /></button>
    </> : <kbd className="wiki-search-hint" aria-hidden="true">{modKey} K</kbd>}
  </div>;
}
