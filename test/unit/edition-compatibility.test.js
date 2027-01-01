import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { wikiMigrations } from "../../src/server/data/wikiMigrations.js";
import { createUsageRepository } from "../../src/server/data/usageRepository.js";
import { addCollector } from "../fixtures/legacy-items.js";
import { createElementRepository } from "../../src/server/data/elementRepository.js";
import { createElementService } from "../../src/server/application/elementService.js";
import { inspectSchema, prepareEditionSchema } from "../../tools/edition-compat/schema.js";
import { acquireLibrary, startExclusive } from "../../tools/edition-compat/exclusive.js";
import { chooseLibrary } from "../../tools/edition-compat/choose.js";
import { replaceOnce } from "../../tools/edition-compat/adapt.js";

function database(t, version) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  for (const step of wikiMigrations) if (step.versions.at(-1) <= version) step.run(db);
  return db;
}

async function scratch(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "jiva-switch-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

for (const version of [57, 58, 59]) {
  test("reviewed Jiva layout " + version + " with and without usage history", t => {
    const db = database(t, version);
    for (const usage of [false, true]) {
      if (usage) createUsageRepository(db);
      const before = db.prepare("SELECT * FROM wiki_schema ORDER BY version").all();
      assert.equal(inspectSchema(db), version);
      assert.equal(prepareEditionSchema(db, 57).migrate, version === 57);
      assert.equal(prepareEditionSchema(db, 59).migrate, true);
      assert.deepEqual(db.prepare("SELECT * FROM wiki_schema ORDER BY version").all(), before);
    }
  });
}

test("an existing library must not be initialized, repaired or downgraded on inspection", t => {
  const empty = database(t, 0);
  assert.throws(() => prepareEditionSchema(empty, 59), /识别/);
  assert.equal(prepareEditionSchema(empty, 57, { allowEmpty: true }).migrate, true);
  empty.exec("CREATE TABLE unrelated (id INTEGER)");
  assert.throws(() => prepareEditionSchema(empty, 59, { allowEmpty: true }), /识别/);
  assert.throws(() => inspectSchema(database(t, 44)), /57、58、59/);
  const db = database(t, 59);
  for (const statement of [
    "INSERT INTO wiki_schema VALUES(60)", "DELETE FROM wiki_schema WHERE version=56",
    "DELETE FROM wiki_schema WHERE version=59", "DROP TRIGGER desk_after_move",
    "ALTER TABLE desk_drafts ADD COLUMN custom", "DROP TABLE linked_note_receipts",
  ]) {
    db.exec("BEGIN");
    db.exec(statement);
    for (const version of [57, 59]) assert.throws(() => prepareEditionSchema(db, version), /结构|连续/);
    db.exec("ROLLBACK");
  }
});

for (const version of [57, 58, 59]) {
  test("collector layout " + version + " preserves the catalog and guards both directions temporarily", t => {
    const db = database(t, version);
    const wiki = createElementService(createElementRepository(db));
    const a = wiki.create({ body: "source" }), b = wiki.create({ body: "target", tags: ["test"] });
    addCollector(db);
    const layout = () => db.prepare("SELECT * FROM main.sqlite_schema ORDER BY type,name").all();
    const temp = () => db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type='trigger'").get().n;
    assert.equal(inspectSchema(db), version);
    assert.equal(temp(), 0);
    createUsageRepository(db);
    const before = layout();
    assert.equal(prepareEditionSchema(db, 57).migrate, version === 57);
    assert.equal(prepareEditionSchema(db, 59).migrate, true);
    assert.equal(temp(), 4);
    for (const [table, columns, values] of [
      ["element_relations", "source_id,target_id,kind", `${a.id},${b.id},1`],
      ["tag_relations", "source_id,tag_id", `${a.id},(SELECT id FROM tags WHERE name='test')`],
    ]) {
      const insert = `INSERT INTO ${table}(${columns},created_at,name,direction) VALUES(${values},'time','关联',`;
      assert.throws(() => db.exec(insert + "1)"), /关联方向/);
      db.exec(insert + "0)");
      assert.throws(() => db.exec(`UPDATE ${table} SET direction=1`), /关联方向/);
    }
    assert.deepEqual(layout(), before);
    assert.equal(db.prepare("SELECT detail_url FROM items").get().detail_url, "fixture");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  });
}

test("collector support still rejects altered objects, partial guards and inconsistent legacy rows", t => {
  const db = database(t, 59);
  addCollector(db, { missingGuards: false });
  assert.equal(prepareEditionSchema(db, 59).migrate, true);
  assert.equal(db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema").get().n, 0);
  for (const sql of [
    "DROP TRIGGER element_relations_direction_update",
    "DROP INDEX idx_items_status",
    "CREATE TRIGGER items_extra BEFORE UPDATE ON items BEGIN SELECT 1; END",
    "ALTER TABLE items ADD COLUMN extra TEXT",
  ]) {
    db.exec("BEGIN");
    db.exec(sql);
    assert.throws(() => prepareEditionSchema(db, 57), /结构/);
    db.exec("ROLLBACK");
  }
  const legacy = database(t, 59);
  addCollector(legacy);
  legacy.exec("BEGIN; DROP TRIGGER desk_after_move");
  assert.throws(() => prepareEditionSchema(legacy, 57), /结构/);
  legacy.exec("ROLLBACK");
  const wiki = createElementService(createElementRepository(legacy));
  const a = wiki.create({ body: "a" }), b = wiki.create({ body: "b" });
  legacy.prepare("INSERT INTO element_relations(source_id,target_id,kind,created_at,direction) VALUES(?,?,1,'time',1)").run(a.id, b.id);
  assert.throws(() => prepareEditionSchema(legacy, 59), /不完整的关联/);
  assert.equal(legacy.prepare("SELECT count(*) AS n FROM temp.sqlite_schema").get().n, 0);
});

test("concurrent opens conflict across editions, stop and startup errors release the lock", async t => {
  const directory = await scratch(t);
  const start = async () => ({ async close() {} });
  const running = await startExclusive(directory, start);
  try {
    const same = process.platform === "win32" ? directory.toUpperCase() : directory;
    await assert.rejects(acquireLibrary(same), /正在使用/);
    const release = await acquireLibrary(path.join(directory, "other"));
    await release();
  } finally { await Promise.all([running.close(), running.close()]); }
  await assert.rejects(startExclusive(directory, async () => { throw new Error("failed"); }), /failed/);
  await assert.rejects(acquireLibrary(directory, { existing: true }), /library.sqlite3/);
  const file = path.join(directory, "library.sqlite3");
  await writeFile(file, Buffer.alloc(100));
  await mkdir(path.join(directory, ".runtime"));
  await writeFile(path.join(directory, ".runtime/server-1.json"), "{}");
  const release = await acquireLibrary(directory, { existing: true });
  await release();
  await writeFile(file + "-shm", "");
  await assert.rejects(acquireLibrary(directory), /正在使用/);
});

test("file picker requires an explicit existing file, warns before upgrade and accepts cancellation", async t => {
  const root = await scratch(t);
  const file = path.join(root, "library.sqlite3");
  const dialog = { showOpenDialog: async () => ({ canceled: true }) };
  assert.equal(await chooseLibrary(dialog, false), null);
  dialog.showOpenDialog = async () => ({ filePaths: [file + ".backup"] });
  await assert.rejects(chooseLibrary(dialog, false), /library.sqlite3/);
  await writeFile(file, "");
  dialog.showOpenDialog = async () => ({ filePaths: [file] });
  await assert.rejects(chooseLibrary(dialog, true), /空文件/);
  await writeFile(file, Buffer.alloc(100));
  for (const classic of [true, false]) {
    for (const response of [0, 1]) {
      dialog.showMessageBox = async options => {
        assert.equal(options.defaultId, 1);
        assert.equal(options.cancelId, 1);
        assert.ok(options.detail.includes(path.basename(root)));
        assert.match(options.detail, classic ? /保留现有结构/ : /升级到 59/);
        return { response };
      };
      const result = await chooseLibrary(dialog, classic);
      assert.equal(result && path.basename(result), response === 0 ? path.basename(root) : null);
    }
  }
});

test("only a checkout-local package suggests its existing library and still waits for selection", async t => {
  const root = await scratch(t);
  const resources = path.join(root, "release/build/win-unpacked/resources");
  const file = path.join(root, "data/library.sqlite3");
  await mkdir(path.dirname(file));
  await writeFile(file, Buffer.alloc(100));
  let options;
  const dialog = { showOpenDialog: async input => { options = input; return { canceled: true }; } };
  assert.equal(await chooseLibrary(dialog, false, resources), null);
  assert.equal(options.defaultPath, undefined);
  await writeFile(path.join(root, "run.bat"), "");
  for (const classic of [true, false]) {
    assert.equal(await chooseLibrary(dialog, classic, resources), null);
    assert.equal(options.defaultPath, file);
  }
  assert.equal(await chooseLibrary(dialog, true, path.join(root, "downloads/build/win-unpacked/resources")), null);
  assert.equal(options.defaultPath, undefined);
});

test("the packager refuses ambiguous or missing integration points", () => {
  assert.throws(() => replaceOnce("a a", "a", "b"));
  assert.throws(() => replaceOnce("abc", "missing", "b"));
  assert.equal(replaceOnce("abc", "b", "z"), "azc");
});
