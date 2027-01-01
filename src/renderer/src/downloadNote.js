import { noteFilename } from "../../shared/domain/noteExport.js";

export function saveDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  document.body.appendChild(link);
  try { link.click(); }
  finally {
    link.remove();
    // Let the browser start the download before releasing its source.
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export function downloadNote(note) {
  saveDownload(new Blob([note.body], { type: "text/markdown;charset=utf-8" }), noteFilename(note.id, note.body));
}
