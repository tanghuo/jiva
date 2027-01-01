import { elementError } from "./elements.js";

export const notesPerArchive = 1000;

export function exportNoteIds(payload) {
  const ids = payload?.ids;
  if (!Array.isArray(ids) || Object.keys(payload).length !== 1 || !ids.length || ids.length > notesPerArchive ||
      ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    throw elementError(`请指定 1 到 ${notesPerArchive} 个不同的笔记编号`);
  }
  return ids;
}

export function exportableNote(item) {
  return item.kind === "text" && !item.record && !item.localOnly && !item.deletedAt;
}

export function noteTitle(body) {
  const first = body.trim().split(/\r?\n/, 1)[0].replace(/^#{1,6}\s+/, "");
  return Array.from(first).slice(0, 48).join("").trim() || "笔记";
}

export function noteFilename(id, body) {
  // A numeric prefix handles duplicate titles and reserved Windows device names.
  // Strip path separators, controls, punctuation and direction overrides after normalization.
  const words = noteTitle(body).normalize("NFKC").replace(/[^\p{Letter}\p{Number}]+/gu, "-");
  const label = Array.from(words).slice(0, 36).join("").replace(/^-|-$/g, "");
  return `${id}-${label || "笔记"}.md`;
}
