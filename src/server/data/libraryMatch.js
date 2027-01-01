// Walk only the alias families touched by a query, once per search. UNION
// deduplicates both directions, including multiple names for the same tag.
// Keep the original term for "all": two aliases can match one binding.
function tagFamilies(db, spaceId, { names, pattern, all }) {
  const exact = names !== undefined;
  const predicate = exact ? "normalized_name IN (SELECT value FROM json_each(?))" : "name LIKE ? ESCAPE '\\'";
  const params = [exact ? JSON.stringify(names) : pattern];
  if (spaceId != null) params.push(spaceId);
  return db.prepare(`WITH RECURSIVE family(id,term) AS (
    SELECT id,${all ? "normalized_name" : "0"} FROM tags WHERE ${predicate}${spaceId == null ? "" : " AND space_id=?"}
    UNION SELECT a.canonical_id,f.term FROM family f JOIN tag_aliases a ON a.alias_id=f.id
    UNION SELECT a.alias_id,f.term FROM family f JOIN tag_aliases a ON a.canonical_id=f.id
  ) SELECT id,term FROM family`).all(...params);
}

function taggedElements(ids, markers, values) {
  if (!ids.length) return "0";
  const keys = JSON.stringify(ids);
  values.push(keys);
  if (markers) values.push(keys);
  return `e.id IN (SELECT element_id FROM element_tags WHERE tag_id IN (SELECT value FROM json_each(?))
    ${markers ? `UNION ALL SELECT m.video_id FROM video_marker_tags mt JOIN video_markers m ON m.id=mt.marker_id
      WHERE mt.tag_id IN (SELECT value FROM json_each(?))` : ""})`;
}

export function tagMatchClause(db, spaceId, tags, match, markers, values) {
  const names = [...new Set(tags.map(tag => tag.trim().normalize("NFC").toLowerCase()))];
  const all = match === "all" && names.length > 1;
  const rows = tagFamilies(db, spaceId, { names, all });
  if (!all) return taggedElements(rows.map(row => row.id), markers, values);
  const groups = Map.groupBy(rows, row => row.term);
  if (groups.size !== names.length) return "0";
  return [...groups.values()].map(group => taggedElements(group.map(row => row.id), markers, values)).join(" AND ");
}

export function literalMatch(db, spaceId, q, { videos, markers, albums, includeDescription }) {
  const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const values = [];
  function like(column) {
    values.push(pattern);
    return `${column} LIKE ? ESCAPE '\\'`;
  }
  const options = [
    like("e.body"),
    `(e.kind=2 AND EXISTS (SELECT 1 FROM element_images i WHERE i.element_id=e.id AND ${like("i.original_name")}))`,
  ];
  if (videos) options.push(`(e.kind=5 AND EXISTS (SELECT 1 FROM element_videos v WHERE v.element_id=e.id AND ${like("v.original_name")}))`);
  const tags = tagFamilies(db, spaceId, { pattern });
  if (tags.length) options.push(taggedElements(tags.map(row => row.id), markers, values));
  if (markers) options.push(`(e.kind=5 AND EXISTS (SELECT 1 FROM video_markers m WHERE m.video_id=e.id AND ${like("m.body")}))`);
  if (albums) options.push(`(e.kind=6 AND EXISTS (SELECT 1 FROM album_meta a WHERE a.element_id=e.id AND ${like("a.title")}))`);
  if (includeDescription) options.push(`(e.kind=2 AND EXISTS (SELECT 1 FROM semantic_documents d WHERE d.element_id=e.id AND ${like("d.description")}))`);
  return { sql: `(${options.join(" OR ")})`, values };
}
