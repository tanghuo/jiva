import { elementContent, elementError } from "../../shared/domain/elements.js";

const visible = `e.space_id=? AND e.deleted_at IS NULL AND e.kind IN (1,2,5,6)
  AND NOT EXISTS (SELECT 1 FROM album_items a WHERE a.image_id=e.id)`;
const conflict = () => elementError("另一窗口已更新这份草稿，请先核对两个版本", 409);
const staleFilter = () => elementError("筛选已修改或移除，请重新读取", 409);

function presentFilter({ id, name, revision, criteria }) {
  return { id, name, revision, criteria: JSON.parse(criteria) };
}

export function createDeskRepository(db, { transaction, resolveSpaceId, createText, elementsById }) {
  function readDraft(spaceId) {
    return db.prepare("SELECT body, revision FROM desk_drafts WHERE space_id=?").get(spaceId) || { body: "", revision: 0 };
  }
  function filterRow(spaceId, id) {
    return db.prepare("SELECT * FROM desk_filters WHERE space_id=? AND id=?").get(spaceId, id);
  }
  function shortcuts(spaceId) {
    const filters = db.prepare("SELECT * FROM desk_filters WHERE space_id=? ORDER BY id DESC")
      .all(spaceId).map(presentFilter);
    const pinIds = db.prepare(`SELECT p.element_id AS id FROM desk_pins p JOIN elements e ON e.id=p.element_id
      WHERE p.space_id=? AND ${visible} ORDER BY p.id DESC`).all(spaceId, spaceId).map(row => row.id);
    return { filters, pinIds };
  }

  return {
    readDraft,
    shortcuts,
    overview(spaceId) {
      const { filters, pinIds } = shortcuts(spaceId);
      const recentIds = db.prepare(`SELECT e.id FROM elements e WHERE ${visible}
        AND NOT EXISTS (SELECT 1 FROM desk_pins p WHERE p.element_id=e.id AND p.space_id=e.space_id)
        ORDER BY e.updated_at DESC,e.id DESC LIMIT 8`).all(spaceId).map(row => row.id);
      const counts = db.prepare(`SELECT count(*) AS total,
        count(*) FILTER(WHERE NOT EXISTS (SELECT 1 FROM element_tags t WHERE t.element_id=e.id)) AS untagged
        FROM elements e WHERE ${visible}`).get(spaceId);
      const rows = elementsById(spaceId, [...new Set([...pinIds, ...recentIds])]);
      return { ...counts, filters, pinIds, recentIds, rows };
    },
    pin(spaceId, id, pinned) {
      return transaction(() => {
        resolveSpaceId(spaceId);
        if (!pinned) {
          db.prepare("DELETE FROM desk_pins WHERE space_id=? AND element_id=?").run(spaceId, id);
        } else {
          if (!db.prepare(`SELECT 1 FROM elements e WHERE e.id=? AND ${visible}`).get(id, spaceId)) {
            throw elementError("只能固定当前空间内容库中的内容", 404);
          }
          if (!db.prepare("SELECT 1 FROM desk_pins WHERE element_id=? AND space_id=?").get(id, spaceId)) {
            const count = db.prepare("SELECT count(*) AS n FROM desk_pins WHERE space_id=?").get(spaceId).n;
            if (count >= 48) throw elementError("书桌最多固定 48 项（含回收站里的固定项），请先取消部分固定", 409);
            db.prepare("INSERT INTO desk_pins(space_id,element_id) VALUES(?,?)").run(spaceId, id);
          }
        }
        return { id, pinned };
      });
    },
    saveFilter(spaceId, { id, revision, name, criteria }) {
      return transaction(() => {
        resolveSpaceId(spaceId);
        const existing = id ? filterRow(spaceId, id) : null;
        if (id && existing?.revision !== revision) throw staleFilter();
        const key = name.toLowerCase();
        const same = db.prepare("SELECT id, name, criteria, revision FROM desk_filters WHERE space_id=? AND normalized_name=?").get(spaceId, key);
        const encoded = JSON.stringify(criteria);
        if (same && same.id !== id) {
          if (!id && name === same.name && encoded === same.criteria) return presentFilter(same);
          throw elementError("这个空间已有同名筛选，请换一个名称", 409);
        }
        if (id) {
          const { changes } = db.prepare(`UPDATE desk_filters SET name=?,normalized_name=?,criteria=?,revision=revision+1
            WHERE space_id=? AND id=? AND revision=?`).run(name, key, encoded, spaceId, id, revision);
          if (changes !== 1) throw staleFilter();
        } else {
          const count = db.prepare("SELECT count(*) AS n FROM desk_filters WHERE space_id=?").get(spaceId).n;
          if (count >= 64) throw elementError("每个空间最多保存 64 组筛选，请先移除部分筛选", 409);
          const result = db.prepare("INSERT INTO desk_filters(space_id,name,normalized_name,criteria) VALUES(?,?,?,?)")
            .run(spaceId, name, key, encoded);
          id = Number(result.lastInsertRowid);
        }
        return presentFilter(filterRow(spaceId, id));
      });
    },
    removeFilter(spaceId, id, revision) {
      const { changes } = db.prepare("DELETE FROM desk_filters WHERE space_id=? AND id=? AND revision=?").run(spaceId, id, revision);
      if (changes !== 1) throw staleFilter();
      return { id };
    },
    writeDraft(spaceId, { body, revision }) {
      return transaction(() => {
        resolveSpaceId(spaceId);
        const current = readDraft(spaceId);
        if (body === current.body && (current.revision === revision || current.revision === revision + 1)) return current;
        if (current.revision !== revision) throw conflict();
        if (!revision) db.prepare("INSERT INTO desk_drafts(space_id,revision,body) VALUES(?,1,?)").run(spaceId, body);
        else {
          const { changes } = db.prepare(`UPDATE desk_drafts SET body=?,revision=revision+1,saved_id=NULL
            WHERE space_id=? AND revision=?`).run(body, spaceId, revision);
          if (changes !== 1) throw conflict();
        }
        return { body, revision: revision + 1 };
      });
    },
    commitDraft(spaceId, revision) {
      return transaction(() => {
        resolveSpaceId(spaceId);
        const current = readDraft(spaceId);
        if (current.revision !== revision) {
          // A lost response can be replayed only until the next draft change or a move.
          const receipt = db.prepare(`SELECT e.id FROM desk_drafts d JOIN elements e ON e.id=d.saved_id
            WHERE d.space_id=? AND e.space_id=d.space_id AND e.deleted_at IS NULL AND d.revision=?`).get(spaceId, revision + 1);
          if (receipt) return { id: receipt.id, revision: current.revision };
          throw conflict();
        }
        const { id } = createText({ ...elementContent({ body: current.body }), spaceId, creationSource: "manual" });
        const { changes } = db.prepare(`UPDATE desk_drafts SET body='',revision=revision+1,saved_id=?
          WHERE space_id=? AND revision=?`).run(id, spaceId, revision);
        if (changes !== 1) throw conflict();
        return { id, revision: revision + 1 };
      });
    },
  };
}
