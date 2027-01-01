import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { FileText, Upload, Save } from "lucide-react";
import useUnsavedChanges from "./useUnsavedChanges.js";
import ConfirmDialog, { DialogFrame } from "./ui/ConfirmDialog.jsx";
import TagInput, { readTagInput } from "./TagInput.jsx";
import ContentDraft from "./ContentDraft.jsx";
import { textDraft } from "./contentDrafts.js";
import { request } from "./api.js";
import { elementTags, maxImageBytes, maxVideoBytes } from "../../shared/domain/elements.js";
import { Button } from "./ui/Button.jsx";
import { modKey, submitOnSaveShortcut } from "./shortcuts.js";

export default function AddContentDialog({ value, onChange, onChooseFiles, onClose, onSaved, onComplete, onBusyChange, spaceName }) {
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [material, setMaterial] = useState(false);
  const locked = useRef(false);
  const saveButton = useRef(null);
  const focusDraft = useRef(null);
  const tagListId = useId();
  useLayoutEffect(() => {
    if (focusDraft.current == null) return;
    document.getElementById(`draft-${focusDraft.current}`)?.focus();
    focusDraft.current = null;
  }, [value.entries]);
  const single = value.entries.length === 1;
  const loading = value.entries.some(entry => entry.loading);
  const pending = value.entries.filter((entry) => !entry.saved && !entry.loading && (entry.file || entry.body.trim()));
  const saved = value.entries.filter((entry) => entry.saved);
  const hasUnsaved = loading || value.entries.some(entry => entry.error) || pending.length > 0 || !saved.length && (value.tags.tags.length > 0 || value.tags.draft.trim()
    || value.entries.some((entry) => entry.tags.tags.length > 0 || entry.tags.draft.trim()));
  function requestClose() {
    if (locked.current) return;
    if (hasUnsaved) setConfirmDiscard(true);
    else onClose();
  }
  useUnsavedChanges(Boolean(hasUnsaved || busy));
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false); }, [busy, onBusyChange]);
  useEffect(() => {
    const entry = value.entries.find(item => item.kind === "text" && !item.preview && !item.loading);
    // Dialog has opened by this effect. Focus now so a later frame cannot steal the user's next input.
    const input = entry && document.getElementById(`draft-${entry.key}`);
    (input || saveButton.current)?.focus();
  }, []);
  function updateEntry(key, patch) {
    onChange((current) => ({ ...current, entries: current.entries.map((entry) => entry.key === key ? { ...entry, ...patch } : entry) }));
  }
  function addText() {
    const last = value.entries.at(-1);
    const entry = last?.kind === "text" && !last.file && !last.error && !last.body.trim() && !last.saved ? last : textDraft();
    focusDraft.current = entry.key;
    if (entry !== last) onChange((current) => ({ ...current, entries: [...current.entries, entry] }));
    else updateEntry(entry.key, { preview: false });
  }
  async function submit(event) {
    event.preventDefault();
    if (locked.current || loading || !pending.length) return;
    setError("");
    let batch;
    try {
      const common = readTagInput(value.tags);
      batch = pending.map((entry) => ({ entry, tags: elementTags([...common, ...readTagInput(entry.tags)]) }));
    } catch (failure) { setError(failure.message); return; }
    locked.current = true; setBusy(true); onBusyChange(true);
    const completed = saved.map((entry) => entry.saved);
    const added = [];
    let failures = value.entries.filter(entry => entry.importError).length;
    try {
      for (const { entry, tags } of batch) {
        setSaving(entry.key); updateEntry(entry.key, { error: "" });
        try {
          if (entry.file && entry.file.size > (entry.kind === "video" ? maxVideoBytes : maxImageBytes)) throw new Error(entry.kind === "video" ? "每个视频最多 1 GiB" : "每张图片最多 25 MiB");
          const element = entry.kind === "text"
            ? await request("/api/elements", { method: "POST", body: JSON.stringify({ body: entry.body, tags, material }) })
            : await request(entry.kind === "video" ? "/api/videos" : "/api/images", { method: "POST", headers: {
              "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(entry.file.name),
              "x-element-material": material ? "1" : "0",
              [entry.kind === "video" ? "x-video-tags" : "x-image-tags"]: btoa(Array.from(new TextEncoder().encode(JSON.stringify(tags)), (byte) => String.fromCharCode(byte)).join("")),
            }, body: entry.file });
          completed.push(element); added.push({ element, entry }); updateEntry(entry.key, { saved: element });
        } catch (failure) { failures++; updateEntry(entry.key, { error: failure.message }); }
      }
      if (added.length) onSaved(added);
      if (failures) setError(`${failures} 项未保存，草稿已保留。`);
      else onComplete(completed);
    } finally { locked.current = false; setSaving(null); setBusy(false); }
  }
  const drafts = <div className="wiki-draft-list">{value.entries.map((entry, index) => <ContentDraft tagListId={tagListId} key={entry.key} entry={entry} index={index} single={single} busy={busy} saving={saving === entry.key}
    onChange={(patch) => updateEntry(entry.key, patch)} onRemove={() => onChange((current) => ({ ...current, entries: current.entries.filter((item) => item.key !== entry.key) }))} />)}</div>;
  return <><DialogFrame bare title="添加内容" className={`wiki-dialog wiki-composer${single ? " wiki-composer-single" : ""}`} closeLabel="关闭添加内容" busy={busy} onClose={requestClose} onSubmit={submit}
    description={spaceName ? `保存到「${spaceName}」` : undefined} onKeyDown={submitOnSaveShortcut} footerClassName="wiki-composer-footer"
    footer={<>
        <div className="wiki-composer-tools"><button type="button" disabled={busy} onClick={addText}><FileText size={16} />添加文字</button><button type="button" disabled={busy} onClick={onChooseFiles}><Upload size={16} />导入文件</button></div>
        {single ? <span className="wiki-save-hint">{modKey} + S 保存</span>
          : <span className="wiki-muted" role="status">待保存 {pending.length} 项{saved.length > 0 && ` · 已保存 ${saved.length} 项`}</span>}
        <button type="button" disabled={busy} onClick={requestClose}>{saved.length ? "关闭" : "取消"}</button>
        <Button ref={saveButton} variant="primary" type="submit" aria-keyshortcuts="Control+S Meta+S Control+Enter Meta+Enter"
          title={loading ? "正在读取文件" : !pending.length ? "请填写文字或导入文件" : undefined}
          disabled={busy || loading || !pending.length}><Save size={16} />{busy ? "正在保存…" : saved.length || value.entries.some((entry) => entry.error) ? "重试未保存项" : single ? "保存" : "保存全部"}</Button>
      </>}>
      <div className="wiki-form-fields">
        {single && drafts}
        <label className="wiki-material-filter"><input type="checkbox" checked={material} disabled={busy || saved.length > 0} onChange={(event) => setMaterial(event.target.checked)} />本次内容标记为资料</label>
        <TagInput listId={tagListId} label="本次标签" value={value.tags} disabled={busy || saved.length > 0}
          onChange={(tags) => { onChange((current) => ({ ...current, tags })); setError(""); }} />
        {!single && drafts}
        <p className="wiki-muted">可粘贴或拖入图片、视频、Markdown 和 TXT 文件。</p>
        {error && <p className="wiki-error" role="alert">{error}</p>}
      </div>
  </DialogFrame>
    {confirmDiscard && <ConfirmDialog title="放弃未保存内容？" cancelLabel="继续编辑" confirmLabel="放弃未保存内容" onCancel={() => setConfirmDiscard(false)} onConfirm={onClose} />}
  </>;
}
