import { elementError } from "../../shared/domain/elements.js";
import { relationDirection } from "./relationDirection.js";

const maxRelations = 20000;
const eligible = `e.space_id=? AND e.kind=1 AND e.local_only=0 AND e.deleted_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM element_records rec WHERE rec.element_id=e.id)`;

export function createNoteExportRepository(db, resolveSpaceId) {
  return {
    ids(spaceId) {
      return db.prepare(`SELECT e.id FROM elements e WHERE ${eligible} ORDER BY e.id`)
        .all(resolveSpaceId(spaceId)).map(row => row.id);
    },
    snapshot(spaceId, ids) {
      const encoded = JSON.stringify(ids);
      let rows, links;
      // One snapshot for the selected bytes, canonical tags and both ends of each edge.
      // Release the read transaction before formatting, hashing or transmitting anything.
      db.exec("BEGIN");
      try {
        rows = db.prepare(`SELECT e.id, CAST(e.body AS BLOB) AS bytes, e.created_at, e.updated_at, e.is_material,
          (SELECT json_group_array(name) FROM (
            SELECT DISTINCT t.name,t.canonical_id FROM element_tags et JOIN resolved_tags t ON t.id=et.tag_id
            WHERE et.element_id=e.id AND t.space_id=e.space_id ORDER BY t.canonical_id
          )) AS tags
          FROM elements e WHERE ${eligible} AND e.id IN (SELECT value FROM json_each(?)) ORDER BY e.id`)
          .all(resolveSpaceId(spaceId), encoded);
        if (rows.length !== ids.length) throw elementError("有笔记已移动、已删除或不支持导出，请刷新后重新选择", 409);
        links = db.prepare(`WITH selected AS (SELECT value AS id FROM json_each(?))
          SELECT DISTINCT source_id,target_id,kind,name,direction,reverse_name FROM canonical_element_relations
          WHERE source_id IN (SELECT id FROM selected) AND target_id IN (SELECT id FROM selected)
          ORDER BY source_id,target_id,kind,name,direction,reverse_name LIMIT ?`).all(encoded, maxRelations + 1);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      if (links.length > maxRelations) throw elementError("所选笔记之间的关联超过 2 万条，请分批选择", 413);
      return {
        notes: rows.map(row => ({ id: row.id, bytes: row.bytes, createdAt: row.created_at, updatedAt: row.updated_at,
          material: Boolean(row.is_material), tags: JSON.parse(row.tags) })),
        relations: links.map(row => {
          const { direction, reverseName } = relationDirection(row);
          const reverse = direction === "reverse";
          return { sourceId: reverse ? row.target_id : row.source_id, targetId: reverse ? row.source_id : row.target_id,
            type: row.kind === 2 ? "title" : "related", name: row.name, reverseName,
            direction: reverse || row.kind === 2 ? "forward" : direction };
        }),
      };
    },
  };
}
