import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Feather, Plus } from "lucide-react";
import { maxElementBody } from "../../../../shared/domain/elements.js";
import { checkNotePaste } from "../../checkNotePaste.js";
import { Button, ConfirmDialog } from "../../ui/index.js";
import { modKey, submitOnSaveShortcut } from "../../shortcuts.js";
import { deskRequest } from "./deskApi.js";
import { combinedDraft, createDeskDraft } from "./deskDraft.js";
import StillLife from "./StillLife.jsx";

export default function QuickNote({ space, drafts, input, onChanged, onBusyChange, onOpen }) {
  const [draft] = useState(() => {
    if (!drafts.has(space.id)) {
      const send = (...args) => deskRequest(space.id, ...args);
      drafts.set(space.id, createDeskDraft(send, onChanged));
    }
    return drafts.get(space.id);
  });
  const state = useSyncExternalStore(draft.subscribe, draft.snapshot);
  const { body, dirty, error, saving, savedId, ready, other } = state;
  const [warn, setWarn] = useState("");
  const [decision, setDecision] = useState(null);
  const composing = useRef(false);
  useEffect(() => {
    void draft.load();
    window.addEventListener("focus", draft.load);
    return () => {
      void draft.flush();
      window.removeEventListener("focus", draft.load);
    };
  }, [draft]);
  const combined = combinedDraft(state);
  const blocked = !ready || !body.trim() || Boolean(other);
  const status = !ready ? "正在读取草稿…" : dirty ? "正在暂存…" : body ? "草稿已暂存到本机" : "草稿仅保存在本机";
  return <form className="desk-note" data-empty={!body || undefined} aria-label="随手记"
    onKeyDown={submitOnSaveShortcut} onSubmit={async event => {
      event.preventDefault();
      if (blocked || saving || composing.current) return;
      onBusyChange(true);
      try { await draft.save(); }
      finally { onBusyChange(false); }
    }}>
    <label htmlFor="quick-note"><Feather size={18} />随手记<kbd>N</kbd></label>
    <div className="desk-writing">
      {!body && <StillLife />}
      <textarea ref={input} id="quick-note" aria-label="随手记" aria-keyshortcuts="N Control+Enter Meta+Enter Control+S Meta+S"
        maxLength={maxElementBody} rows={3} readOnly={!ready || saving} value={body} placeholder="记下这一刻的想法…"
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onPaste={event => checkNotePaste(event, setWarn)} onBlur={() => { if (dirty && !error) void draft.flush(); }}
        onChange={event => { setWarn(""); draft.edit(event.target.value); }} />
    </div>
    {warn && <p role="alert">{warn}</p>}
    {error && <div className="desk-draft-error" role="alert">
      <p>{error}</p>
      {other ? <>
        <details><summary>查看另一窗口的草稿</summary><pre>{other.body || "（空白草稿）"}</pre></details>
        <div><Button size="sm" onClick={() => setDecision("load")}>载入另一份</Button>
          <Button size="sm" onClick={() => setDecision("replace")}>保留当前文字</Button>
          {combined && <Button variant="primary" size="sm" onClick={() => setDecision("combine")}>合并两份</Button>}
        </div>
        {!combined && body.trim() && other.body.trim() && body !== other.body && <p>两份合起来超过 {maxElementBody} 字，请先复制或缩短一份。</p>}
      </> : <Button size="sm" disabled={saving} onClick={() => void draft.retry()}>重试</Button>}
    </div>}
    <footer>
      <div className="desk-note-status" role="status">
        {!error && (savedId && !body && !dirty
          ? <><Check size={15} />已存入内容库<Button variant="ghost" size="sm" onClick={() => onOpen({ id: savedId, kind: "text" })}>查看</Button></>
          : <span>{status}</span>)}
        {body.length > maxElementBody - 1000 && <small>{body.length} / {maxElementBody}</small>}
      </div>
      <span className="desk-note-key">{modKey} + Enter</span>
      <Button variant="primary" type="submit" icon={Plus} disabled={blocked} title={blocked ? "请先写下要保存的文字" : `存入「${space.name}」的内容库`}
        busy={saving} busyLabel="正在保存…">保存笔记</Button>
    </footer>
    {decision && <ConfirmDialog title={decision === "combine" ? "合并为一份草稿？" : decision === "load" ? "载入另一窗口的草稿？" : "用当前文字替换另一份草稿？"}
      tone={decision === "combine" ? "default" : "danger"}
      confirmLabel={decision === "combine" ? "合并草稿" : decision === "load" ? "载入另一份" : "替换草稿"} onCancel={() => setDecision(null)}
      onConfirm={() => { draft.choose(decision); setDecision(null); }}>
      {decision === "combine" ? <>
        <p>另一窗口的文字在前，当前文字在后。合并后仍是本机草稿。</p>
        <pre className="desk-merged-preview">{combined}</pre>
      </> : decision === "load" ? "当前编辑器中的文字会被替换。" : "另一窗口暂存的版本会被覆盖。"}
    </ConfirmDialog>}
  </form>;
}
