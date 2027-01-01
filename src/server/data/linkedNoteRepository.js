import { createHash } from "node:crypto";
import { elementError } from "../../shared/domain/elements.js";

const digest = value => createHash("sha256").update(value).digest("hex");

function excerptLocation(source, excerpt) {
  if (!excerpt) return [null, null, null];
  if (source.kind !== "text" || source.localOnly || source.record) throw elementError("只能摘录普通文字");
  const { start, text, updatedAt } = excerpt;
  const end = start === null ? null : start + text.length;
  if (source.updatedAt !== updatedAt || (start !== null && source.body.slice(start, end) !== text)) {
    throw elementError("原文已更改，请重新打开原文并选择摘录内容", 409);
  }
  return [digest(source.body), start, end];
}

export function createLinkedNoteRepository(db, { transaction, get, createText, relateWithChange, resolveSpaceId }) {
  const installed = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='linked_note_receipts'").get());

  function save(spaceId, input) {
    return transaction(() => {
      const space = resolveSpaceId(spaceId);
      const { sourceId, requestKey, note, excerpt, name } = input;
      const source = get(sourceId);
      if (source.spaceId !== space) throw elementError("当前空间找不到来源", 404);
      const fingerprint = digest(JSON.stringify([space, input]));
      const receipt = db.prepare("SELECT * FROM linked_note_receipts WHERE request_key=?").get(requestKey);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) throw elementError("保存标识已用于其他内容", 409);
        const { note_id: id, relation_id: relationId } = receipt;
        if (!relationId || !id || !db.prepare("SELECT 1 FROM elements WHERE id=? AND space_id=? AND deleted_at IS NULL").get(id, space)) {
          throw elementError("原关联已断开或文字已移除，请刷新后核对", 409);
        }
        get(id); // Respect the same visibility rules on a replay as on a read.
        return { id, relationId };
      }
      const location = excerptLocation(source, excerpt);
      const { id } = createText({ ...note, spaceId: space, creationSource: "manual" });
      const { relation } = relateWithChange(sourceId, id, "related", name, input);
      db.prepare(`INSERT INTO linked_note_receipts
        (request_key,fingerprint,source_id,note_id,relation_id,source_hash,excerpt_start,excerpt_end)
        VALUES(?,?,?,?,?,?,?,?)`).run(requestKey, fingerprint, sourceId, id, relation.id, ...location);
      return { id, relationId: relation.id };
    });
  }

  // Keep list reads small. Fetch the full original and check its exact position
  // only on explicit navigation, independently of relation order and pagination.
  const sourceColumn = installed ? `CASE WHEN e.kind=1 THEN (
    SELECT json_object('id',s.id,'label',substr(s.body,1,80))
    FROM linked_note_receipts l JOIN elements s ON s.id=l.source_id
    WHERE l.note_id=e.id AND l.relation_id IS NOT NULL AND l.source_hash IS NOT NULL
      AND s.deleted_at IS NULL AND s.local_only=0 AND s.space_id=e.space_id
  ) END AS excerpt_source,` : "";

  function source(noteId, spaceId) {
    const note = get(noteId);
    if (!note.excerptSource || note.spaceId !== resolveSpaceId(spaceId)) {
      throw elementError("当前空间找不到摘录来源，请刷新后重试", 404);
    }
    const element = get(note.excerptSource.id);
    const receipt = db.prepare(`SELECT source_hash,excerpt_start,excerpt_end
      FROM linked_note_receipts WHERE note_id=? AND relation_id IS NOT NULL`).get(noteId);
    if (!receipt || element.spaceId !== note.spaceId || element.localOnly) throw elementError("原文已移除", 404);
    const { excerpt_start: start, excerpt_end: end } = receipt;
    if (digest(element.body) !== receipt.source_hash) return { element, excerpt: { unavailable: "changed" } };
    if (start === null || end > element.body.length) return { element, excerpt: { unavailable: "formatted" } };
    return { element, excerpt: { start, end } };
  }

  return { save, source, sourceColumn };
}
