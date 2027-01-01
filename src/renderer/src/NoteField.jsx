import { useId, useLayoutEffect, useRef, useState } from "react";
import { maxElementBody } from "../../shared/domain/elements.js";
import { Segmented } from "./ui/Tabs.jsx";
import Markdown from "./Markdown.jsx";
import { checkNotePaste } from "./checkNotePaste.js";

export function NoteMode({ preview, onChange, disabled }) {
  return <Segmented className="wiki-draft-text-tools" label="文字显示方式" disabled={disabled}
    items={[{ value: false, label: "编辑" }, { value: true, label: "预览" }]}
    value={Boolean(preview)} onChange={onChange} />;
}

export default function NoteField({ id, inputRef, body, preview, onChange, disabled, single }) {
  const countId = useId();
  const localInput = useRef(null);
  const field = inputRef || localInput;
  const [pasteError, setPasteError] = useState("");
  // Imported notes can start in preview. Mount the editor only on first use,
  // then keep it alive so selection, scroll position and undo history survive.
  const [editorCreated, setEditorCreated] = useState(!preview);
  const wasPreview = useRef(preview);
  useLayoutEffect(() => {
    if (wasPreview.current && !preview) {
      setEditorCreated(true);
      field.current?.focus({ preventScroll: true });
    }
    wasPreview.current = preview;
  }, [preview, field]);

  return <div className="wiki-note-field">
    {preview && <div className="wiki-draft-markdown" role="region" aria-label="Markdown 预览" tabIndex={0}>
      <Markdown localNote>{body || "暂无内容"}</Markdown>
    </div>}
    {(!preview || editorCreated) && <textarea ref={field} id={id} hidden={preview} aria-label="文字" aria-describedby={countId} rows={single ? 10 : 3}
      maxLength={maxElementBody} value={body} disabled={disabled} onPaste={event => checkNotePaste(event, setPasteError)}
      placeholder="写下想法，或粘贴一段 Markdown…" onChange={event => { setPasteError(""); onChange(event.target.value); }} />}
    {pasteError && <small className="wiki-error" role="alert">{pasteError}</small>}
    <small id={countId} className="wiki-character-count" data-limit={body.length >= maxElementBody || undefined}>
      {body.length >= maxElementBody && "已达上限 · "}{body.length} / {maxElementBody}
    </small>
  </div>;
}
