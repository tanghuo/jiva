import { maxElementBody } from "../../shared/domain/elements.js";

// Native maxlength can silently truncate pasted text. Reject the whole paste
// before the browser replaces the current selection, including CRLF input.
export function checkNotePaste(event, setPasteError) {
  const data = event.clipboardData;
  if (!data || data.files?.length) return;
  const pasted = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const { value, selectionStart, selectionEnd } = event.currentTarget;
  const excess = value.length - (selectionEnd - selectionStart) + pasted.length - maxElementBody;
  if (excess > 0) {
    event.preventDefault();
    setPasteError(`粘贴后会超出 ${excess} 字，原文已保留。请分段粘贴。`);
  }
}
