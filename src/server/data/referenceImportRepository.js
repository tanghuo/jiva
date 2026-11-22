import { elementError } from '../../shared/domain/elements.js';

export function createReferenceImportRepository(db) {
  function transaction(write) {
    if (db.isTransaction) return write();
    db.exec('BEGIN IMMEDIATE');
    try { const result = write(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function header(id) {
    const row = db.prepare('SELECT * FROM reference_imports WHERE id=?').get(id);
    if (!row) throw elementError('参考导入不存在', 404);
    return { id: row.id, directory: row.directory, spaceId: row.space_id, title: row.title, metadata: JSON.parse(row.metadata),
      manifestHash: row.manifest_hash, albumId: row.album_id, started: Boolean(row.started), targetRevision: row.target_revision };
  }
  function get(id) {
    return { ...header(id),
      items: db.prepare('SELECT * FROM reference_import_items WHERE import_id=? ORDER BY position').all(id)
        .map(item => ({ ...JSON.parse(item.data), state: ['pending', 'done', 'failed'][item.state], error: item.error, imageId: item.image_id })) };
  }
  function assertTarget(plan) {
    const target = db.prepare(`SELECT e.space_id,e.deleted_at,e.kind,r.revision FROM elements e
      JOIN album_reference_meta r ON r.album_id=e.id WHERE e.id=?`).get(plan.albumId);
    if (!target || target.kind !== 6 || target.deleted_at || target.space_id !== plan.spaceId || target.revision !== plan.targetRevision) {
      throw elementError('导入目标已删除、移动或修改，请重新预览并选择目标', 409);
    }
  }
  return {
    get,
    list: spaceId => db.prepare(`SELECT id,title,album_id AS albumId,started,created_at AS createdAt,
      (SELECT count(*) FROM reference_import_items i WHERE i.import_id=r.id AND state=1) AS completed,
      (SELECT count(*) FROM reference_import_items i WHERE i.import_id=r.id) AS total
      FROM reference_imports r WHERE space_id=? ORDER BY id DESC LIMIT 50`).all(spaceId),
    create(plan) {
      return transaction(() => {
        const id = Number(db.prepare(`INSERT INTO reference_imports(directory,space_id,title,metadata,manifest_hash,created_at)
          VALUES(?,?,?,?,?,?)`).run(plan.directory, plan.spaceId, plan.title, JSON.stringify(plan.metadata), plan.manifestHash, new Date().toISOString()).lastInsertRowid);
        const insert = db.prepare('INSERT INTO reference_import_items(import_id,position,data) VALUES(?,?,?)');
        // Bounded manifest only; no image work is performed under this lock.
        for (const item of plan.items) insert.run(id, item.position, JSON.stringify(item));
        return get(id);
      });
    },
    start(id, createAlbum) {
      return transaction(() => {
        const plan = header(id);
        if (plan.started) { assertTarget(plan); return plan; }
        const album = createAlbum({ title: plan.title, sourceUrl: plan.metadata.sourceUrl, spaceId: plan.spaceId });
        db.prepare('INSERT INTO album_reference_meta(album_id,metadata) VALUES(?,?)').run(album.id, JSON.stringify(plan.metadata));
        db.prepare('UPDATE album_meta SET display_type=1 WHERE element_id=?').run(album.id);
        const revision = db.prepare('SELECT revision FROM album_reference_meta WHERE album_id=?').get(album.id).revision;
        const changed = db.prepare('UPDATE reference_imports SET started=1,album_id=?,target_revision=? WHERE id=? AND started=0').run(album.id, revision, id);
        if (changed.changes !== 1) throw elementError('导入状态已变化', 409);
        return header(id);
      });
    },
    assertTarget,
    checkTarget(id) { assertTarget(header(id)); },
    commit(id, item, write) {
      return transaction(() => {
        const plan = header(id);
        assertTarget(plan);
        const previous = db.prepare('SELECT state FROM reference_import_items WHERE import_id=? AND position=?').get(id, item.position);
        if (!previous || previous.state === 1) throw elementError('导入项状态已变化', 409);
        const result = write();
        const imageId = result.element.memberId;
        db.prepare(`INSERT INTO album_reference_records(album_id,image_id,source_item_id,variant_key,group_key,view_key,position,data)
          VALUES(?,?,?,?,?,?,?,?)`).run(plan.albumId, imageId, item.sourceItemId, item.variantKey, item.groupKey, item.viewKey, item.position,
          JSON.stringify(Object.fromEntries(Object.entries(item).filter(([key]) => !['relativePath', 'hash', 'problem', 'state', 'error', 'imageId'].includes(key)))));
        const changed = db.prepare('UPDATE reference_import_items SET state=1,error=\'\',image_id=? WHERE import_id=? AND position=? AND state!=1').run(imageId, id, item.position);
        if (changed.changes !== 1) throw elementError('导入项状态已变化', 409);
        db.prepare(`UPDATE reference_imports SET target_revision=(SELECT revision FROM album_reference_meta WHERE album_id=?) WHERE id=?`).run(plan.albumId, id);
        return result;
      });
    },
    fail(id, position, error) {
      db.prepare('UPDATE reference_import_items SET state=2,error=? WHERE import_id=? AND position=? AND state!=1').run(String(error).slice(0, 1000), id, position);
    },
  };
}
