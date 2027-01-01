import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Save } from "lucide-react";
import useUnsavedChanges from "./useUnsavedChanges.js";
import ConfirmDialog, { DialogFrame } from "./ui/ConfirmDialog.jsx";
import TagInput, { readTagInput } from "./TagInput.jsx";
import { request } from "./api.js";
import { editConflictCode, editPatch, sameTags } from "../../shared/domain/elementEdits.js";
import EditConflict from "./EditConflict.jsx";
import NoteField, { NoteMode } from "./NoteField.jsx";
import { modKey, submitOnSaveShortcut } from "./shortcuts.js";
import { Button } from "./ui/Button.jsx";

export default function ElementEditor({ element, onClose, onSaved, onBusyChange, tagsOnly = false }) {
  const [base, setBase] = useState(element);
  const [conflict, setConflict] = useState(null);
  const [body, setBody] = useState(element.body);
  const [preview, setPreview] = useState(false);
  const [tags, setTags] = useState({ tags: element.tags, draft: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const locked = useRef(false);
  const bodyInput = useRef(null);
  const editsBody = element.kind === "text" && !tagsOnly;
  const title = tagsOnly ? "编辑标签" : "编辑内容";
  const dirty = (editsBody && body !== base.body) || Boolean(tags.draft) || !sameTags(tags.tags, base.tags);
  function resolve({ latest, body, tags }) {
    setBody(body); setTags({ tags, draft: "" }); setBase(latest); setConflict(null);
    setPreview(false); setError("");
  }
  useLayoutEffect(() => { if (editsBody) bodyInput.current?.focus(); }, [editsBody]);
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  useUnsavedChanges(Boolean(dirty || busy));
  function close() { if (locked.current) return; if (dirty) setDiscard(true); else onClose(); }
  async function submit(event) {
    event.preventDefault();
    if (locked.current || conflict) return;
    locked.current = true; setBusy(true); setError("");
    try {
      const draft = { tags: readTagInput(tags, base.tags), ...(editsBody ? { body } : {}) };
      const patch = editPatch(base, draft);
      const path = `/api/elements/${base.id}`;
      try {
        const saved = await request(path, { method: "PATCH", body: JSON.stringify(patch) });
        onSaved(saved);
      } catch (failure) {
        if (failure.code !== editConflictCode) throw failure;
        const latest = await request(path);
        if (latest.spaceId !== base.spaceId) throw new Error("内容已移出当前空间，输入仍保留在编辑器中。");
        setConflict({ patch, latest });
      }
    } catch (failure) { setError(failure.message); }
    finally { locked.current = false; setBusy(false); }
  }
  return <><DialogFrame bare title={title} className={editsBody ? "wiki-dialog wiki-composer wiki-composer-single" : "wiki-dialog"} closeLabel="关闭编辑"
    busy={busy} onClose={close} onSubmit={submit} onKeyDown={submitOnSaveShortcut}
    footer={<><span className="wiki-save-hint">{modKey} + S 保存</span><button type="button" onClick={close} disabled={busy}>取消</button>
      <Button variant="primary" type="submit" aria-keyshortcuts="Control+S Meta+S Control+Enter Meta+Enter"
        title={editsBody && !body.trim() ? "请填写文字" : undefined} disabled={busy || (editsBody && !body.trim())}><Save size={16} />{busy ? "正在保存…" : "保存"}</Button></>}>
      <div className="wiki-form-fields">
        {editsBody && <div className="wiki-content-draft is-single">
          <header><span>文字</span><NoteMode preview={preview} onChange={setPreview} disabled={busy} /></header>
          <NoteField inputRef={bodyInput} body={body} preview={preview} onChange={setBody} disabled={busy} single />
        </div>}
        <TagInput value={tags} onChange={setTags} disabled={busy} existingTags={base.tags} />
        {error && <p className="wiki-error" role="alert">{error}</p>}
      </div>
  </DialogFrame>
  {conflict && <EditConflict conflict={conflict} onCancel={() => setConflict(null)} onApply={resolve} />}
  {discard && <ConfirmDialog title="放弃内容修改？" cancelLabel="继续编辑" confirmLabel="放弃修改" onCancel={() => setDiscard(false)} onConfirm={onClose}>
    <p>未保存的文字和标签修改会被丢弃。</p>
  </ConfirmDialog>}</>;
}
