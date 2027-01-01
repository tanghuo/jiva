import { createHash } from "node:crypto";
import { exportNoteIds, noteFilename, noteTitle } from "../../shared/domain/noteExport.js";
import { memoryZipSize, shareZip } from "../assets/shareZip.js";

// Keep user labels inert in the generated directory, even when the title itself
// contains backticks, Markdown syntax, HTML or a URL. Source files stay byte-exact.
function inline(value) {
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
  const run = Math.max(0, ...(text.match(/`+/g) || []).map(group => group.length));
  const ticks = "`".repeat(run + 1);
  return ticks + " " + text + " " + ticks;
}

function directory(notes, relations) {
  const items = new Map(notes.map(note => [note.id, note]));
  function link(id) {
    const note = items.get(id);
    return `[${inline(note.title)} · ${id}](${encodeURI(note.path)})`;
  }
  const lines = ["# 笔记目录", "", `共 ${notes.length} 篇笔记，${relations.length} 条包内直接关联。`, ""];
  for (const note of notes) lines.push(`- ${link(note.id)}${note.tags.length ? "　" + note.tags.map(inline).join(" ") : ""}`);
  if (relations.length) {
    lines.push("", "## 直接关联", "");
    for (const relation of relations) {
      const arrow = relation.direction === "forward" ? "→" : relation.direction === "symmetric" ? "↔" : "—";
      const label = relation.name || (relation.type === "title" ? "标题" : "关联");
      lines.push(`- ${link(relation.sourceId)}　${inline(label)} ${arrow} ${link(relation.targetId)}`);
    }
  }
  return lines.join("\n") + "\n";
}

export function createNoteExportService(repo) {
  if (!repo) return null;
  return {
    ids: repo.ids,
    archive(spaceId, input, signal) {
      const { notes, relations } = repo.snapshot(spaceId, exportNoteIds(input));
      const entries = [];
      const records = notes.map(({ bytes, ...note }) => {
        const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const text = body.toString("utf8");
        const path = "notes/" + noteFilename(note.id, text);
        entries.push({ name: path, bytes });
        return { ...note, path, title: noteTitle(text), sha256: createHash("sha256").update(body).digest("hex") };
      });
      const manifest = { version: 1, spaceId, notes: records, relations };
      entries.push({ name: "index.md", bytes: Buffer.from(directory(records, relations)) },
        { name: "manifest.json", bytes: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") });
      return { size: memoryZipSize(entries), content: shareZip(entries, signal) };
    },
  };
}
