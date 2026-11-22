import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir, mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { initDb } from '../../src/server/data/sqlite.js';
import { wikiMigrations } from '../../src/server/data/wikiMigrations.js';
import { createElementRepository } from '../../src/server/data/elementRepository.js';
import { createElementService } from '../../src/server/application/elementService.js';
import { createReferenceImportRepository } from '../../src/server/data/referenceImportRepository.js';
import { createReferenceImportService } from '../../src/server/application/referenceImportService.js';
import { createImageStore } from '../../src/server/assets/imageStore.js';
import * as source from '../../src/server/assets/referenceSource.js';
import { poseRecord, writePoseSource } from '../helpers/referenceCollections.js';
import { createServer, fetch } from '../helpers/authenticatedServer.js';
import { handleReferenceImportRoute } from '../../src/server/http/referenceImportRoutes.js';
import { maxAlbumItems } from '../../src/shared/domain/albums.js';

async function fixture(t, rows) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jiva-reference-'));
  const directory = path.join(dir, 'source'), store = createImageStore(path.join(dir, 'assets'));
  const { bytes } = await writePoseSource(directory, rows);
  const db = initDb(':memory:'), wiki = createElementService(createElementRepository(db), store);
  const repo = createReferenceImportRepository(db);
  const service = () => createReferenceImportService({ repo, wiki, source, inspect: store.inspect });
  const imports = service();
  const closers = [];
  t.after(async () => { for (const close of closers) await close(); await imports.close(); db.close(); assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.ok(path.basename(dir).startsWith('jiva-reference-')); await rm(dir, { recursive: true, force: true }); });
  return { dir, directory, db, wiki, repo, imports, service, bytes, closers };
}

test('preview, partial run and explicit restart preserve source mappings and deduplicate real members', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, title: '参考样本', spaceId: 1 });
  assert.equal(plan.groupCount, 2); assert.equal(plan.items.length, 3); assert.equal(plan.imageCount, 1);
  assert.equal(f.wiki.list({ scope: 'library' }).pagination.total, 0);
  const partial = await f.imports.continue(plan.id, { limit: 1 });
  assert.equal(partial.completed, 1);
  const afterRestart = await f.service().continue(plan.id);
  assert.equal(afterRestart.completed, 3);
  const result = f.wiki.albumItems(afterRestart.albumId);
  assert.equal(result.items.length, 1); assert.equal(result.reference.records.length, 3);
  assert.equal(result.album.album.displayType, 'reference');
  assert.equal(new Set(result.reference.records.map(record => record.groupKey)).size, 2);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM element_images').get().n, 1);
  assert.equal((await f.imports.continue(plan.id)).completed, 3);
  f.wiki.updateAlbum(afterRestart.albumId, { displayType: 'grid' });
  assert.equal(f.wiki.albumItems(afterRestart.albumId).reference.records.length, 3);
  assert.equal(f.wiki.albumItems(afterRestart.albumId).album.album.displayType, 'grid');
});

test('mapping, image and completion roll back together on failure, then can be retried', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  f.db.exec(`CREATE TRIGGER reject_reference BEFORE INSERT ON album_reference_records BEGIN SELECT RAISE(ABORT,'injected failure'); END`);
  const failed = await f.imports.continue(plan.id, { limit: 1 });
  assert.equal(failed.failed, 1); assert.equal(failed.completed, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM element_images').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_items').get().n, 0);
  assert.equal((await readdir(path.join(f.dir, 'assets'))).filter(name => name.endsWith('.png')).length, 0);
  f.db.exec('DROP TRIGGER reject_reference');
  assert.equal((await f.imports.continue(plan.id)).completed, 3);
});

test('continue reports the settled running state for completed and bounded runs', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  const partial = await f.imports.continue(plan.id, { limit: 1 });
  assert.equal(partial.running, false);
  assert.equal(f.imports.get(plan.id).running, false);
  const complete = await f.imports.continue(plan.id);
  assert.equal(complete.running, false);
});

test('manifest and original changes reject old plans before any content is created', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  await writeFile(path.join(f.directory, 'img/a_front.png'), Buffer.from('changed'));
  await assert.rejects(f.imports.continue(plan.id), /原文件已变化/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_meta').get().n, 0);
  await writeFile(path.join(f.directory, 'img/a_front.png'), f.bytes);
  await writeFile(path.join(f.directory, 'data/pose-zh.json'), '[]');
  await assert.rejects(f.imports.continue(plan.id), /清单已变化/);
});

for (const action of ['trash', 'restore', 'purge', 'move', 'edit', 'member']) test(`old import stops after target ${action}`, async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  const partial = await f.imports.continue(plan.id, { limit: 1 });
  if (['trash', 'restore', 'purge'].includes(action)) f.wiki.trash(partial.albumId);
  if (action === 'restore') f.wiki.restore(partial.albumId);
  if (action === 'purge') assert.deepEqual((await f.wiki.purgeTrash({ ids: [partial.albumId] })).failed, []);
  if (action === 'move') {
    const target = f.wiki.createSpace({ name: '目标', color: '#5F7A6A' });
    f.wiki.moveElements(1, { ids: [partial.albumId], targetSpaceId: target.id });
  }
  if (action === 'edit') f.wiki.updateAlbum(partial.albumId, { title: '已经修改' });
  if (action === 'member') f.wiki.removeAlbumItem(partial.albumId, f.wiki.albumItems(partial.albumId).items[0].id);
  await assert.rejects(f.service().continue(plan.id), /目标已删除、移动或修改/);
});

test('trash hides source mappings, restore recovers them, purge cleans all references', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  const imported = await f.imports.continue(plan.id), albumId = imported.albumId;
  const imageId = f.wiki.albumItems(albumId).items[0].id;
  const target = f.wiki.createSpace({ name: '其他空间', color: '#5F7A6A' });
  assert.throws(() => f.wiki.moveElements(1, { ids: [imageId], targetSpaceId: target.id }), /图集整体移动/);
  f.wiki.trash(imageId);
  assert.equal(f.wiki.albumItems(albumId).reference.records.length, 0);
  f.wiki.restore(imageId);
  assert.equal(f.wiki.albumItems(albumId).reference.records.length, 3);
  f.wiki.trash(imageId);
  const purge = await f.wiki.purgeTrash({ ids: [imageId] });
  assert.deepEqual(purge.failed, []);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_reference_records').get().n, 0);
  assert.equal(f.wiki.albumItems(albumId).items.length, 0);
  f.wiki.trash(albumId);
  assert.deepEqual((await f.wiki.purgeTrash({ ids: [albumId] })).failed, []);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_reference_meta').get().n, 0);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('purging a reference album with members removes its originals and all mappings', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  const imported = await f.imports.continue(plan.id);
  const imageId = f.wiki.albumItems(imported.albumId).items[0].id;
  f.wiki.trash(imported.albumId);
  const result = await f.wiki.purgeTrash({ ids: [imported.albumId] });
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.deleted, [imported.albumId]);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_reference_records').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_reference_meta').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM elements WHERE id IN(?,?)').get(imageId, imported.albumId).n, 0);
  assert.equal((await readdir(path.join(f.dir, 'assets'))).filter(file => file.endsWith('.png')).length, 0);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  await assert.rejects(f.imports.continue(plan.id), /目标已删除、移动或修改/);
});

test('purging a trashed album preserves separately restored members and originals', async t => {
  const f = await fixture(t);
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  const imported = await f.imports.continue(plan.id);
  const imageId = f.wiki.albumItems(imported.albumId).items[0].id;
  f.wiki.trash(imported.albumId);
  f.wiki.restore(imageId);
  const refused = await f.wiki.purgeTrash({ ids: [imported.albumId] });
  assert.deepEqual(refused.deleted, []);
  assert.match(refused.failed[0].message, /已恢复成员/);
  assert.equal((await f.wiki.image(imageId)).bytes.equals(f.bytes), true);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_items WHERE album_id=?').get(imported.albumId).n, 1);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_reference_records WHERE album_id=?').get(imported.albumId).n, 3);
  f.wiki.trash(imageId);
  assert.deepEqual((await f.wiki.purgeTrash({ ids: [imported.albumId] })).failed, []);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('ordinary albums also purge members after removing their membership and cover', async t => {
  const f = await fixture(t), album = f.wiki.createAlbum({ title: '普通图集', tags: [] });
  await f.wiki.importImage(f.bytes, 'ordinary.png', [], false, 1, album.id);
  f.wiki.trash(album.id);
  assert.deepEqual((await f.wiki.purgeTrash({ ids: [album.id] })).failed, []);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM elements').get().n, 0);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('preview reports missing originals, rejects conflicts, capacity and unsafe paths', async t => {
  const f = await fixture(t);
  await rm(path.join(f.directory, 'img/a_front.png'));
  const plan = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  assert.equal(plan.skipped, 1);
  const imported = await f.imports.continue(plan.id);
  assert.equal(imported.completed, 2); assert.equal(imported.failed, 1);
  const rows = [poseRecord('x_front'), poseRecord('y_front')];
  await writePoseSource(f.directory, rows);
  await assert.rejects(f.imports.preview({ directory: f.directory, spaceId: 1 }), /冲突/);
  await writeFile(path.join(f.directory, 'data/pose-zh.json'), JSON.stringify(Array.from({ length: 2001 }, (_, i) => poseRecord(`${i}_front`, '体系', `P${i}`))));
  await assert.rejects(f.imports.preview({ directory: f.directory, spaceId: 1 }), /2000/);
  for (const unsafe of ['../outside.png', 'img/../../outside.png', 'https://example.com/x.png', 'C:\\file.png']) await assert.rejects(source.readReferenceFile(f.directory, unsafe));
  await mkdir(path.join(f.dir, 'outside'));
  await symlink(path.join(f.dir, 'outside'), path.join(f.directory, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(source.readReferenceFile(f.directory, 'link/test.png'), /链接/);
});

test('migration v53 backs up v52 and restoring that complete backup preserves ordinary album data', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reference-migration-'));
  t.after(async () => { assert.ok(path.basename(dir).startsWith('reference-migration-')); await rm(dir, { recursive: true, force: true }); });
  const file = path.join(dir, 'library.sqlite3'), old = new DatabaseSync(file);
  old.exec('PRAGMA foreign_keys=ON');
  for (const migration of wikiMigrations.filter(step => Math.max(...step.versions) <= 52)) migration.run(old);
  const wiki = createElementRepository(old), album = wiki.createAlbum({ title: '旧图集', tags: [] });
  old.close();
  const upgraded = initDb(file);
  assert.equal(createElementRepository(upgraded).albumItems(album.id).album.album.title, '旧图集');
  upgraded.close();
  const backups = await readdir(path.join(dir, 'backups'));
  const restored = new DatabaseSync(path.join(dir, 'backups', backups[0]), { readOnly: true });
  assert.equal(restored.prepare('SELECT max(version) AS n FROM wiki_schema').get().n, 52);
  assert.equal(restored.prepare('SELECT title FROM album_meta WHERE element_id=?').get(album.id).title, '旧图集');
  assert.equal(restored.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='album_reference_meta'").get().n, 0);
  restored.close();
});

test('HTTP importer requires management, explicit space, and preserves ordinary album responses', async t => {
  const f = await fixture(t);
  const app = await createServer({ dataDir: path.join(f.dir, 'server'), port: 0 });
  f.closers.push(() => app.close());
  const url = route => new URL(route, app.url);
  const request = (route, body, method = 'POST') => fetch(url(route), { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await globalThis.fetch(url('/api/reference-imports?spaceId=1'))).status, 401);
  assert.equal((await request('/api/reference-imports/preview', { directory: f.directory })).status, 400);
  const preview = await request('/api/reference-imports/preview', { directory: f.directory, spaceId: 1 });
  assert.equal(preview.status, 201);
  const plan = await preview.json(), imported = await request(`/api/reference-imports/${plan.id}/continue`, {});
  assert.equal(imported.status, 200);
  const result = await imported.json(), album = await (await fetch(url(`/api/albums/${result.albumId}`))).json();
  assert.equal(album.reference.records.length, 3);
  const ordinary = await (await request('/api/albums', { title: '普通' })).json();
  assert.equal((await (await fetch(url(`/api/albums/${ordinary.id}`))).json()).reference, undefined);
  assert.equal((await request(`/api/albums/${ordinary.id}`, { displayType: 'reference' }, 'PATCH')).status, 400);
  for (const [access, principal] of [['lan', undefined], ['local', 'organizer-worker']]) {
    await assert.rejects(handleReferenceImportRoute({}, { method: 'POST', localPrincipal: principal }, {}, url('/api/reference-imports/preview'), access), error => error.statusCode === 403);
  }
});

test('capacity is enforced by the shared image repository even for this importer', async t => {
  const f = await fixture(t), album = f.wiki.createAlbum({ title: '容量', tags: [] });
  f.db.exec('BEGIN');
  for (let i = 0; i < maxAlbumItems; i++) {
    const id = Number(f.db.prepare("INSERT INTO elements(kind,body,created_at,updated_at,space_id) VALUES(2,'','c','u',1)").run().lastInsertRowid);
    f.db.prepare('INSERT INTO album_items(album_id,image_id,position) VALUES(?,?,?)').run(album.id, id, i);
  }
  f.db.exec('COMMIT');
  await assert.rejects(f.wiki.importImage(f.bytes, 'over.png', [], false, 1, album.id), /2000/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM album_items WHERE album_id=?').get(album.id).n, maxAlbumItems);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM element_images').get().n, 0);
});

test('full-size import preserves 1439 originals and source records across bounded restart', { timeout: 60000 }, async t => {
  const views = ['front', 'side', 'back', 'high', 'low'];
  const rows = Array.from({ length: 1439 }, (_, i) => poseRecord(`${i}_${views[i % 5]}`, `体系${Math.floor(i / 360)}`, `P${Math.floor(i / 5)}`, views[i % 5], `分类${Math.floor(i / 5) % 26}`));
  const f = await fixture(t, rows);
  // Each tiny PNG is valid and has distinct bytes, without bundling upstream material.
  for (let index = 0; index < rows.length; index++) {
    const unique = Buffer.alloc(4); unique.writeUInt32BE(index);
    await writeFile(path.join(f.directory, rows[index]['原图']), Buffer.concat([f.bytes, unique]));
  }
  const preview = await f.imports.preview({ directory: f.directory, spaceId: 1 });
  assert.equal(preview.imageCount, 1439); assert.equal(preview.skipped, 0);
  const first = await f.imports.continue(preview.id, { limit: 20 });
  assert.equal(first.completed, 20);
  const complete = await f.service().continue(preview.id);
  assert.equal(complete.completed, 1439); assert.equal(complete.failed, 0);
  assert.equal(f.wiki.albumItems(complete.albumId).items.length, 1439);
  assert.equal(f.wiki.albumItems(complete.albumId).reference.records.length, 1439);
  await f.service().continue(preview.id);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM element_images').get().n, 1439);
});
