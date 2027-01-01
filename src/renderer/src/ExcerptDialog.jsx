import { useEffect, useRef, useState } from "react";
import { Quote } from "lucide-react";
import { maxElementBody } from "../../shared/domain/elements.js";
import { formatExcerpt } from "../../shared/domain/linkedNotes.js";
import { Button, ConfirmDialog, DialogFrame } from "./ui/index.js";
import { submitOnSaveShortcut } from "./shortcuts.js";
import { checkNotePaste } from "./checkNotePaste.js";
import TagInput, { readTagInput } from "./TagInput.jsx";
import useUnsavedChanges from "./useUnsavedChanges.js";
import useLinkedNote from "./useLinkedNote.js";

export default function ExcerptDialog({ sourceId, excerpt, onClose, onSaved }) {
  const [thought, setThought] = useState("");
  const [tags, setTags] = useState({ tags: ["摘录"], draft: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const save = useLinkedNote();
  const input = useRef(null);
  useEffect(() => { input.current?.focus(); }, []);
  const length = formatExcerpt(excerpt.text, thought).length;
  const excess = length - maxElementBody;
  const dirty = Boolean(thought.trim() || tags.draft.trim() || tags.tags.length !== 1 || tags.tags[0] !== "摘录");
  useUnsavedChanges(dirty || busy);
  function close() {
    if (busy) return;
    if (dirty) setDiscarding(true);
    else onClose();
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || excess > 0 || discarding) return;
    setBusy(true); setError("");
    try {
      const saved = await save({ sourceId, excerpt, note: { body: thought, tags: readTagInput(tags) } });
      onSaved(saved.id);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }
  return <>
    <DialogFrame title="摘录为笔记" className="excerpt-dialog" closeLabel="关闭摘录" onClose={close}
      busy={busy} onSubmit={submit} onKeyDown={submitOnSaveShortcut}
      description={excerpt.start === null ? "将关联原文。选段跨越排版标记，无法精确定位。" : "保存后可从笔记跳回这段原文。"}
      status={`${length} / ${maxElementBody}`}
      footer={<>
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button type="submit" variant="primary" icon={Quote} busy={busy} busyLabel="正在保存…" disabled={excess > 0}>保存摘录</Button>
      </>}>
      <blockquote>{excerpt.text}</blockquote>
      <label>我的想法<textarea ref={input} value={thought} disabled={busy} maxLength={maxElementBody}
        onChange={event => { setThought(event.target.value); setError(""); }} onPaste={event => checkNotePaste(event, setError)}
        placeholder="可以直接保存，也可以写下为什么选中这段话" rows={4} /></label>
      <TagInput value={tags} onChange={setTags} disabled={busy} />
      {excess > 0 && <p className="wiki-error" role="alert">加上引用格式后超出 {excess} 字，请缩短想法或重新选择较短的原文。</p>}
      {error && <p className="wiki-error" role="alert">{error}</p>}
    </DialogFrame>
    {discarding && <ConfirmDialog title="放弃这次摘录？" confirmLabel="放弃摘录" cancelLabel="继续编辑"
      onCancel={() => setDiscarding(false)} onConfirm={onClose}>想法和标签还没有保存。</ConfirmDialog>}
  </>;
}
