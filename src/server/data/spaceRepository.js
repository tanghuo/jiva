import { createHash } from 'node:crypto';
import { elementError } from "../../shared/domain/elements.js";
import { DEFAULT_SPACE_COLOR, DEFAULT_SPACE_NAME, spaceCreateInput, spaceMoveInput, spaceUpdateInput } from "../../shared/domain/spaces.js";

function present(row) {
  if (!row) throw elementError("空间不存在", 404);
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    sort: row.sort,
    createdAt: row.created_at,
    archivedAt: row.archived_at || null,
    elementCount: row.element_count ?? undefined,
  };
}

function seedPromptAliases(db, spaceId) {
  for (const name of ["提示词", "prompt", "prompts"]) {
    db.prepare("INSERT INTO tags(name,normalized_name,space_id) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM tags WHERE space_id=? AND normalized_name=?)")
      .run(name, name.toLowerCase(), spaceId, spaceId, name.toLowerCase());
  }
  const promptId = db.prepare("SELECT id FROM tags WHERE space_id=? AND normalized_name='提示词'").get(spaceId)?.id;
  if (!promptId) return;
  db.prepare(`INSERT OR IGNORE INTO tag_aliases(alias_id,canonical_id)
    SELECT id,? FROM tags WHERE space_id=? AND normalized_name IN('prompt','prompts') AND id!=?`).run(promptId, spaceId, promptId);
}

function moveTags(db, moved, targetId) {
  db.prepare(`WITH moved(id) AS (SELECT value FROM json_each(?)), used(id) AS (
      SELECT tag_id FROM element_tags WHERE element_id IN moved
      UNION SELECT mt.tag_id FROM video_marker_tags mt JOIN video_markers m ON m.id=mt.marker_id WHERE m.video_id IN moved
      UNION SELECT tag_id FROM tag_relations WHERE source_id IN moved
    )
    INSERT INTO tags(space_id,name,normalized_name)
    SELECT ?,t.name,t.normalized_name FROM used JOIN tags t ON t.id=used.id
    WHERE NOT EXISTS(SELECT 1 FROM tags dest WHERE dest.space_id=? AND dest.normalized_name=t.normalized_name)
    ORDER BY t.id`).run(moved, targetId, targetId);

  // Bindings reference (element_id, tag_id). Create the destination pair before
  // retargeting the binding so removing the old pair cannot reject an AI tag.
  db.prepare(`INSERT INTO element_tags(element_id,tag_id)
    SELECT et.element_id,dest.id FROM element_tags et JOIN tags src ON src.id=et.tag_id
    JOIN tags dest ON dest.normalized_name=src.normalized_name AND dest.space_id=?
    WHERE et.element_id IN (SELECT value FROM json_each(?))
    ON CONFLICT(element_id,tag_id) DO NOTHING`).run(targetId, moved);
  const destinationTag = `SELECT dest.id FROM tags src JOIN tags dest
    ON dest.normalized_name=src.normalized_name AND dest.space_id=? WHERE src.id=tag_id`;
  db.prepare(`UPDATE organization_bindings SET tag_id=(${destinationTag})
    WHERE element_id IN (SELECT value FROM json_each(?)) AND tag_id IS NOT NULL`).run(targetId, moved);
  db.prepare(`DELETE FROM element_tags WHERE element_id IN (SELECT value FROM json_each(?))
    AND EXISTS(SELECT 1 FROM tags WHERE id=tag_id AND space_id<>?)`).run(moved, targetId);
  db.prepare(`UPDATE video_marker_tags SET tag_id=(${destinationTag})
    WHERE marker_id IN (SELECT id FROM video_markers WHERE video_id IN (SELECT value FROM json_each(?)))`).run(targetId, moved);
  db.prepare(`UPDATE tag_relations SET tag_id=(${destinationTag})
    WHERE source_id IN (SELECT value FROM json_each(?))`).run(targetId, moved);
}

function detachRelations(db, affected, now) {
  const directIds = affected.filter(edge => typeof edge.id === 'number').map(edge => edge.id);
  if (directIds.length) {
    const ids = JSON.stringify(directIds);
    // Detach ownership first. A space move is not a rejection of an AI suggestion.
    db.prepare("DELETE FROM organization_bindings WHERE relation_id IN (SELECT value FROM json_each(?))").run(ids);
    const { changes } = db.prepare("DELETE FROM element_relations WHERE id IN (SELECT value FROM json_each(?))").run(ids);
    if (changes !== directIds.length) throw elementError("关联已变化，请重新查看移动预览", 409);
  }
  const links = affected.filter(edge => edge.markerId != null);
  if (links.length) {
    const pairs = JSON.stringify(links.map(edge => [edge.markerId, edge.linkedId]));
    const { changes } = db.prepare(`DELETE FROM video_marker_links WHERE (marker_id,target_id) IN
      (SELECT value->>0,value->>1 FROM json_each(?))`).run(pairs);
    if (changes !== links.length) throw elementError("视频标注关联已变化，请重新查看移动预览", 409);
    db.prepare(`UPDATE video_markers SET revision=revision+1, updated_at=?
      WHERE id IN (SELECT value->>0 FROM json_each(?))`).run(now, pairs);
  }
}

export function createSpaceRepository(db, { publicOnly = false, hasAlbums = true } = {}) {
  // Match the unfiltered library. An album is one card regardless of its size.
  // Archiving still checks every underlying row, including members and trash.
  const visibleCount = `(SELECT count(*) FROM elements e WHERE e.space_id=s.id
    AND e.deleted_at IS NULL AND e.kind IN(1,2,5,6)${publicOnly ? " AND e.local_only=0" : ""}
    ${hasAlbums ? "AND NOT EXISTS (SELECT 1 FROM album_items a WHERE a.image_id=e.id)" : ""}) AS element_count`;
  function transaction(fn) {
    if (db.isTransaction) return fn();
    db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }

  function get(id) {
    return present(db.prepare(`SELECT s.*, ${visibleCount}
      FROM spaces s WHERE s.id=? AND s.archived_at IS NULL`).get(id));
  }

  function defaultSpace() {
    const row = db.prepare("SELECT * FROM spaces WHERE archived_at IS NULL ORDER BY sort, id LIMIT 1").get();
    if (!row) throw elementError("没有可用的空间", 500);
    return present(row);
  }

  function resolveSpaceId(spaceId) {
    if (spaceId === undefined || spaceId === null || spaceId === "") return defaultSpace().id;
    const row = db.prepare("SELECT id FROM spaces WHERE id=? AND archived_at IS NULL").get(Number(spaceId));
    if (!row) throw elementError("空间不存在", 404);
    return row.id;
  }

  function movePlan(fromSpaceId, payload) {
    const { ids, targetSpaceId } = spaceMoveInput(payload);
    const sourceId = resolveSpaceId(fromSpaceId), targetId = resolveSpaceId(targetSpaceId);
    if (sourceId === targetId) throw elementError("内容已在目标空间", 400);
    const encoded = JSON.stringify(ids);
    const count = db.prepare(`SELECT count(*) AS n FROM elements WHERE id IN(SELECT value FROM json_each(?))
      AND space_id=? AND deleted_at IS NULL AND kind IN(1,2,5,6)`).get(encoded, sourceId).n;
    if (count !== ids.length) throw elementError("部分内容不存在、已删除或不在当前空间", 409);
    const detached = db.prepare(`SELECT 1 FROM album_items WHERE image_id IN(SELECT value FROM json_each(?))
      AND album_id NOT IN(SELECT value FROM json_each(?)) LIMIT 1`).get(encoded, encoded);
    if (detached) throw elementError('图集成员请通过图集整体移动', 409);
    const members = db.prepare(`SELECT a.image_id, e.space_id FROM album_items a JOIN elements e ON e.id=a.image_id
      WHERE a.album_id IN(SELECT value FROM json_each(?))`).all(encoded);
    if (members.some(item => item.space_id !== sourceId)) throw elementError("图集成员不在当前空间，无法移动", 409);
    const moveIds = [...new Set([...ids, ...members.map(item => item.image_id)])].sort((a, b) => a - b);
    const encodedAll = JSON.stringify(moveIds);
    const affected = db.prepare(`WITH moved AS (SELECT value AS id FROM json_each(?)), edges AS (
      SELECT id,source_id,target_id,name,NULL AS marker_id FROM element_relations
      UNION ALL SELECT id,source_id,target_id,name,NULL FROM resolved_element_relations WHERE tag_relation_id IS NOT NULL
      UNION ALL SELECT 'marker:'||l.marker_id||':'||l.target_id,m.video_id,l.target_id,'视频标注',l.marker_id
        FROM video_marker_links l JOIN video_markers m ON m.id=l.marker_id
    ), crossing AS (
      SELECT id,name,source_id AS inside,target_id AS outside,marker_id,target_id FROM edges WHERE source_id IN moved AND target_id NOT IN moved
      UNION ALL SELECT id,name,target_id,source_id,marker_id,target_id FROM edges WHERE target_id IN moved AND source_id NOT IN moved
    )
    SELECT c.id,c.name,c.inside,c.outside,coalesce(ai.album_id,e.id) AS includeId,
      c.marker_id AS markerId,CASE WHEN c.marker_id IS NOT NULL THEN c.target_id END AS linkedId,
      coalesce(insideAlbum.title,nullif(substr(m.body,1,80),''),mi.original_name,mv.original_name,'内容 #'||m.id) AS insideLabel,
      coalesce(am.title,nullif(substr(e.body,1,80),''),i.original_name,v.original_name,'内容 #'||e.id) AS label,
      e.deleted_at AS deletedAt
    FROM crossing c JOIN elements e ON e.id=c.outside JOIN elements m ON m.id=c.inside
    LEFT JOIN album_meta insideAlbum ON insideAlbum.element_id=m.id LEFT JOIN element_images mi ON mi.element_id=m.id
    LEFT JOIN element_videos mv ON mv.element_id=m.id
    LEFT JOIN album_items ai ON ai.image_id=e.id LEFT JOIN album_meta am ON am.element_id=coalesce(ai.album_id,e.id)
    LEFT JOIN element_images i ON i.element_id=e.id LEFT JOIN element_videos v ON v.element_id=e.id
    WHERE e.space_id=? ORDER BY c.id,c.inside,c.outside`).all(encodedAll, sourceId);
    const token = createHash('sha256').update(JSON.stringify([sourceId, targetId, moveIds, affected])).digest('hex');
    return { ids, targetId, encodedAll, moveCount: moveIds.length, affected, token };
  }

  return {
    previewMove(sourceId, payload) {
      const { affected, token } = movePlan(sourceId, payload);
      return { affected: affected.map(({ markerId, linkedId, ...edge }) => edge), token };
    },
    list() {
      return db.prepare(`SELECT s.*, ${visibleCount}
        FROM spaces s WHERE s.archived_at IS NULL ORDER BY s.sort, s.id`).all().map(present);
    },
    get,
    defaultSpace,
    resolveSpaceId,
    create(payload) {
      const input = spaceCreateInput(payload);
      return transaction(() => {
        const sort = (db.prepare("SELECT coalesce(max(sort),-1)+1 AS next FROM spaces WHERE archived_at IS NULL").get().next) || 0;
        const now = new Date().toISOString();
        const result = db.prepare("INSERT INTO spaces(name,color,sort,created_at) VALUES(?,?,?,?)")
          .run(input.name, input.color, sort, now);
        const id = Number(result.lastInsertRowid);
        seedPromptAliases(db, id);
        return get(id);
      });
    },
    update(id, payload) {
      const input = spaceUpdateInput(payload);
      return transaction(() => {
        get(id);
        if (input.name !== undefined) db.prepare("UPDATE spaces SET name=? WHERE id=?").run(input.name, id);
        if (input.color !== undefined) db.prepare("UPDATE spaces SET color=? WHERE id=?").run(input.color, id);
        return get(id);
      });
    },
    remove(id) {
      return transaction(() => {
        const space = get(id);
        const remaining = db.prepare("SELECT count(*) AS n FROM spaces WHERE archived_at IS NULL").get().n;
        if (remaining <= 1) throw elementError("不能删除最后一个空间", 409);
        const content = db.prepare("SELECT count(*) AS n FROM elements WHERE space_id=? AND deleted_at IS NULL AND kind IN(1,2,5,6)").get(id).n;
        const trash = db.prepare("SELECT count(*) AS n FROM elements WHERE space_id=? AND deleted_at IS NOT NULL").get(id).n;
        if (content + trash > 0) throw elementError("请先把空间里的内容搬走或清空回收站，再删除空间", 409);
        if (db.prepare("SELECT 1 FROM desk_drafts WHERE space_id=? AND body<>''").get(id) ||
            db.prepare("SELECT 1 FROM desk_filters WHERE space_id=? LIMIT 1").get(id)) {
          throw elementError("请先处理书桌草稿并移除常用筛选，再删除空间", 409);
        }
        // Soft-archive keeps historical FK rows stable; UI never lists archived spaces.
        db.prepare("UPDATE spaces SET archived_at=? WHERE id=?").run(new Date().toISOString(), id);
        return { ok: true, id: space.id };
      });
    },
    moveElements(fromSpaceId, payload) {
      return transaction(() => {
        const { ids, targetId, encodedAll, moveCount, affected, token } = movePlan(fromSpaceId, payload);
        if (payload.previewToken !== undefined && payload.previewToken !== token) throw elementError('关联已变化，请重新查看移动预览', 409);

        const now = new Date().toISOString();
        moveTags(db, encodedAll, targetId);
        detachRelations(db, affected, now);
        const { changes } = db.prepare("UPDATE elements SET space_id=?, updated_at=? WHERE id IN(SELECT value FROM json_each(?))")
          .run(targetId, now, encodedAll);
        if (changes !== moveCount) throw elementError("内容已变化，请重新查看移动预览", 409);
        db.prepare("DELETE FROM canvas_positions WHERE element_id IN(SELECT value FROM json_each(?))").run(encodedAll);

        return {
          ok: true,
          movedIds: ids,
          targetSpaceId: targetId,
          relationsDropped: affected.length,
        };
      });
    },
  };
}

/** Used by brand-new databases after migrateCore so spaces exist even before version 48 ordering issues. */
export function ensureDefaultSpaceRow(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='spaces'").get()) return null;
  let row = db.prepare("SELECT * FROM spaces WHERE archived_at IS NULL ORDER BY sort, id LIMIT 1").get();
  if (row) return row.id;
  const now = new Date().toISOString();
  const result = db.prepare("INSERT INTO spaces(name,color,sort,created_at) VALUES(?,?,0,?)")
    .run(DEFAULT_SPACE_NAME, DEFAULT_SPACE_COLOR, now);
  return Number(result.lastInsertRowid);
}
