import { elementError, maxElementTags } from "../../shared/domain/elements.js";

// The caller holds a single write transaction for up to 100 library items.
// Keep the original alias binding, but compare and count by its canonical ID.
export function appendElementTags(db, spaceId, ids, tags) {
  const selected = JSON.stringify(ids);
  const eligible = db.prepare(`SELECT count(*) AS n FROM elements e
    WHERE e.id IN (SELECT value FROM json_each(?)) AND e.space_id=? AND e.deleted_at IS NULL
      AND e.kind IN (1,2,5,6) AND e.local_only=0
      AND NOT EXISTS (SELECT 1 FROM album_items a WHERE a.image_id=e.id)`).get(selected, spaceId);
  if (eligible.n !== ids.length) throw elementError("部分内容已变化或不在当前空间，请重新选择。", 409);

  const names = JSON.stringify(tags.map(name => [name, name.toLowerCase()]));
  db.prepare(`INSERT INTO tags(space_id,name,normalized_name)
    SELECT ?, value->>0, value->>1 FROM json_each(?) WHERE true
    ON CONFLICT(space_id,normalized_name) DO NOTHING`).run(spaceId, names);
  const requested = db.prepare(`SELECT t.id, r.canonical_id FROM json_each(?) j
    JOIN tags t ON t.space_id=? AND t.normalized_name=(j.value->>1)
    JOIN resolved_tags r ON r.id=t.id ORDER BY j.key`).all(names, spaceId);
  if (requested.length !== tags.length) throw elementError("标签已变化，请刷新后重试。", 409);
  const existing = new Map(ids.map(id => [id, new Set()]));
  for (const row of db.prepare(`SELECT et.element_id, r.canonical_id FROM element_tags et
    JOIN resolved_tags r ON r.id=et.tag_id WHERE et.element_id IN (SELECT value FROM json_each(?))`).all(selected)) {
    existing.get(row.element_id).add(row.canonical_id);
  }

  const pairs = [], changed = [];
  for (const [id, present] of existing) {
    const before = present.size;
    for (const tag of requested) {
      if (present.has(tag.canonical_id)) continue;
      present.add(tag.canonical_id);
      pairs.push([id, tag.id]);
    }
    if (present.size === before) continue;
    if (present.size > maxElementTags) throw elementError(`内容 #${id} 合并后超过 ${maxElementTags} 个标签，请减少标签或取消选择该项。`, 409);
    changed.push(id);
  }
  if (changed.length) {
    const inserted = db.prepare(`INSERT INTO element_tags(element_id,tag_id)
      SELECT value->>0, value->>1 FROM json_each(?)`).run(JSON.stringify(pairs));
    const updated = db.prepare("UPDATE elements SET updated_at=? WHERE id IN (SELECT value FROM json_each(?))")
      .run(new Date().toISOString(), JSON.stringify(changed));
    if (inserted.changes !== pairs.length || updated.changes !== changed.length) throw elementError("内容已变化，请刷新后重试。", 409);
  }
  return { changed };
}
