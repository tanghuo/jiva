import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Quote, X } from "lucide-react";
import { Button, IconButton } from "./ui/index.js";
import { modKey, overlayOpen } from "./shortcuts.js";
import { selectedPassage } from "./noteSelection.js";
import ExcerptDialog from "./ExcerptDialog.jsx";

export default function ExcerptAction({ root, element, reading, onSaved, onOpen, disabled }) {
  const [draft, setDraft] = useState(null);
  const [savedId, setSavedId] = useState(null);
  const [hint, setHint] = useState(false);
  const [selected, setSelected] = useState(false);
  const trigger = useRef(null);
  useEffect(() => {
    if (draft || disabled) return;
    function selectionChanged() {
      const selection = document.getSelection();
      const inside = Boolean(selection && !selection.isCollapsed && root.current?.contains(selection.anchorNode) &&
        root.current.contains(selection.focusNode));
      setSelected(inside);
      if (inside) setHint(false);
    }
    function shortcut(event) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) ||
          !event.shiftKey || event.key.toLowerCase() !== "e" || overlayOpen() ||
          !root.current?.contains(document.getSelection()?.anchorNode)) return;
      event.preventDefault();
      trigger.current.click();
    }
    selectionChanged();
    document.addEventListener("selectionchange", selectionChanged);
    document.addEventListener("keydown", shortcut);
    return () => {
      document.removeEventListener("selectionchange", selectionChanged);
      document.removeEventListener("keydown", shortcut);
    };
  }, [root, draft, disabled, reading]);

  function start() {
    const excerpt = selectedPassage(root.current, element, reading);
    setHint(!excerpt);
    if (excerpt) { setDraft(excerpt); setSavedId(null); }
  }
  function close(id) {
    setDraft(null);
    trigger.current?.focus({ preventScroll: true });
    if (id) {
      document.getSelection()?.removeAllRanges();
      setSavedId(id);
      onSaved();
    }
  }
  return <>
    <button type="button" className="text-button excerpt-trigger" ref={trigger} disabled={disabled}
      title={`选中正文后摘录 · ${modKey} + Shift + E`} data-ready={selected || undefined}
      onMouseDown={event => event.preventDefault()} onClick={start}><Quote size={15} />摘录</button>
    {(hint || savedId) && <div className="excerpt-feedback" role="status">
      {hint ? "请先在正文里选中一段文字" : <>
        <Check size={15} />已保存
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onOpen(savedId)}>查看摘录<ArrowUpRight size={14} /></Button>
      </>}
      <IconButton size="sm" label="关闭摘录提示" icon={X} onClick={() => { setHint(false); setSavedId(null); }} />
    </div>}
    {draft && <ExcerptDialog sourceId={element.id} excerpt={draft} onClose={() => close()} onSaved={close} />}
  </>;
}
