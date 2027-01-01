import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, fetch } from "../helpers/authenticatedServer.js";
import { createElementRepository } from "../../src/server/data/elementRepository.js";
import { createElementService } from "../../src/server/application/elementService.js";
import { initDb } from "../../src/server/data/sqlite.js";
import { wikiMigrations } from "../../src/server/data/wikiMigrations.js";

async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "jiva-desk-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

function fixture(t) {
  const db = initDb(":memory:");
  t.after(() => db.close());
  const wiki = createElementService(createElementRepository(db));
  const second = wiki.createSpace({ name: "第二空间" }).id;
  return { wiki, desk: wiki.desk, second, db };
}
const conflict = error => error.statusCode === 409;

test("v57 libraries are backed up before the desk tables are created, and reopen without losing content", async t => {
  const root = await temporary(t), file = path.join(root, "library.sqlite3");
  const db = new DatabaseSync(file);
  for (const step of wikiMigrations) if (step.versions.at(-1) <= 57) step.run(db);
  const old = createElementRepository(db);
  const note = old.createText({ body: "原收藏", spaceId: 1, tags: ["原标签"] });
  const album = old.createAlbum({ title: "原图集", spaceId: 1 });
  db.close();
  const upgraded = initDb(file);
  try {
    const wiki = createElementService(createElementRepository(upgraded));
    const desk = wiki.desk;
    assert.equal(wiki.get(note.id).body, "原收藏");
    assert.deepEqual(wiki.get(note.id).tags, ["原标签"]);
    assert.equal(wiki.get(album.id).album.title, "原图集");
    desk.pin(1, album.id, true);
    desk.writeDraft(1, { body: "还没有写完", revision: 0 });
    desk.saveFilter(1, { name: "原标签", criteria: { tags: ["原标签"] } });
  } finally { upgraded.close(); }
  const second = initDb(file);
  try {
    const desk = createElementRepository(second).desk;
    assert.equal(desk.readDraft(1).body, "还没有写完");
    assert.equal(desk.shortcuts(1).filters[0].name, "原标签");
    assert.deepEqual(desk.shortcuts(1).pinIds, [album.id]);
    assert.deepEqual(second.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { second.close(); }
  const copies = await readdir(path.join(root, "backups"));
  assert.equal(copies.length, 1);
  const backup = new DatabaseSync(path.join(root, "backups", copies[0]), { readOnly: true });
  try {
    assert.equal(backup.prepare("SELECT max(version) AS v FROM wiki_schema").get().v, 57);
    assert.equal(backup.prepare("SELECT body FROM elements WHERE id=?").get(note.id).body, "原收藏");
  } finally { backup.close(); }
});

test("draft conflicts, replay and transaction rollback keep the user's exact text and never duplicate a note", t => {
  const { wiki, desk, second, db } = fixture(t);
  const body = "  # 原文\n\n有换行与空格 🌲  ";
  assert.deepEqual(desk.readDraft(1), { revision: 0, body: "" });
  const draft = desk.writeDraft(1, { body, revision: 0 });
  assert.equal(draft.revision, 1);
  assert.equal(desk.writeDraft(1, { body, revision: 0 }).revision, 1);
  assert.throws(() => desk.writeDraft(1, { body: "旧窗口", revision: 0 }), conflict);
  assert.throws(() => desk.writeDraft(1, { body: "长".repeat(12001), revision: 1 }), /12000/);
  db.exec(`CREATE TRIGGER fail_commit BEFORE UPDATE OF saved_id ON desk_drafts
    WHEN NEW.saved_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`);
  assert.throws(() => desk.commitDraft(1, { revision: 1 }), /simulated failure/);
  assert.equal(wiki.list({ spaceId: 1 }).pagination.total, 0);
  assert.equal(desk.readDraft(1).body, body);
  db.exec("DROP TRIGGER fail_commit");
  const saved = desk.commitDraft(1, { revision: 1 });
  assert.deepEqual(desk.commitDraft(1, { revision: 1 }), saved);
  assert.equal(wiki.get(saved.id).body, body);
  assert.equal(wiki.get(saved.id).creationSource, "manual");
  assert.equal(wiki.list({ spaceId: 1 }).pagination.total, 1);
  assert.equal(desk.readDraft(1).body, "");
  assert.throws(() => desk.writeDraft(1, { body: "延迟写入", revision: 1 }), conflict);
  assert.throws(() => desk.commitDraft(1, { revision: 2 }), /填写文字/);
  assert.equal(desk.readDraft(second).revision, 0);
  wiki.moveElements(1, { ids: [saved.id], targetSpaceId: second });
  assert.throws(() => desk.commitDraft(1, { revision: 1 }), conflict);
  assert.equal(desk.overview(1).total, 0);
  assert.equal(desk.overview(second).total, 1);
  const newer = desk.writeDraft(1, { body, revision: 2 });
  assert.throws(() => desk.writeDraft(1, { body, revision: 0 }), conflict);
  assert.equal(desk.readDraft(1).revision, newer.revision);
});

test("pins follow trash and restore, expire on a move or purge, and keep cards live without leaking full notes", async t => {
  const { wiki, desk, second, db } = fixture(t);
  const note = wiki.create({ body: "长".repeat(1000), tags: ["重要"] });
  const another = wiki.create({ body: "第二份" });
  desk.pin(1, note.id, true);
  desk.pin(1, another.id, true);
  desk.pin(1, note.id, true);
  assert.deepEqual(desk.shortcuts(1).pinIds, [another.id, note.id]);
  assert.equal(desk.overview(1).elements[1].body.length, 256);
  assert.equal(desk.overview(1).untagged, 1);
  assert.throws(() => desk.pin(second, note.id, true), error => error.statusCode === 404);
  desk.pin(second, note.id, false);
  wiki.update(note.id, { body: "书桌上的新内容" }, 1);
  assert.equal(desk.overview(1).elements[1].body, "书桌上的新内容");
  wiki.trash(note.id, 1);
  assert.deepEqual(desk.shortcuts(1).pinIds, [another.id]);
  wiki.restore(note.id, 1);
  assert.deepEqual(desk.shortcuts(1).pinIds, [another.id, note.id]);
  wiki.moveElements(1, { ids: [note.id], targetSpaceId: second });
  assert.deepEqual(desk.shortcuts(1).pinIds, [another.id]);
  assert.deepEqual(desk.shortcuts(second).pinIds, []);
  wiki.trash(another.id, 1);
  assert.deepEqual((await wiki.purgeTrash({ all: true }, 1)).deleted, [another.id]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM desk_pins").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("saved filters are isolated, canonical and versioned, and a space with unfinished work cannot be archived", t => {
  const { wiki, desk, second } = fixture(t);
  const input = { name: "旅行 A", criteria: { kind: "text", q: " 海岸 ", tags: ["日本", "旅行", "日本"], tagMatch: "all", materialOnly: true } };
  const saved = desk.saveFilter(second, input);
  assert.deepEqual(saved.criteria, { ...input.criteria, q: "海岸", tags: ["日本", "旅行"], untagged: false });
  assert.deepEqual(desk.saveFilter(second, input), saved);
  assert.deepEqual(desk.shortcuts(1).filters, []);
  assert.throws(() => desk.removeFilter(1, saved.id, { revision: 1 }), conflict);
  assert.throws(() => desk.saveFilter(second, { name: "旅行 a", criteria: { kind: "video" } }), conflict);
  assert.throws(() => wiki.deleteSpace(second), conflict);
  const next = desk.saveFilter(second, { name: "整理", criteria: { untagged: true }, revision: saved.revision }, saved.id);
  assert.equal(next.revision, 2);
  assert.throws(() => desk.saveFilter(second, { ...input, revision: 1 }, saved.id), conflict);
  assert.throws(() => desk.removeFilter(second, saved.id, { revision: 1 }), conflict);
  desk.removeFilter(second, next.id, { revision: 2 });
  desk.writeDraft(second, { body: "待保存", revision: 0 });
  assert.throws(() => wiki.deleteSpace(second), conflict);
  desk.writeDraft(second, { body: "", revision: 1 });
  wiki.deleteSpace(second);
  assert.throws(() => desk.writeDraft(second, { body: "稍后到达", revision: 2 }), /空间不存在/);
});

test("desk HTTP requires pairing and an explicit unambiguous space and rejects invalid filters without side effects", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "jiva-desk-"));
  let server;
  t.after(async () => {
    await server?.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  server = await createServer({ port: 0, dataDir });
  const url = new URL("api/desk", server.url).href;
  const send = async (path, method = "GET", data, headers) => fetch(url + path, {
    method, headers: { "content-type": "application/json", ...headers }, body: data && JSON.stringify(data),
  });
  assert.equal((await globalThis.fetch(url + "?spaceId=1")).status, 401);
  for (const path of ["", "?spaceId=1&spaceId=2", "?spaceId=1e0", "?spaceId=9007199254740993"]) {
    assert.equal((await send(path)).status, 400, path);
  }
  assert.equal((await send("?spaceId=1", "GET", null, { "x-jiva-space-id": 2 })).status, 400);
  for (const criteria of [{ kind: "trash" }, { q: 2 }, { tags: ["!"], untagged: true }, { tagMatch: "none" }, { spaceId: 2 }, { tags: "Test" }]) {
    assert.equal((await send("/filters?spaceId=1", "POST", { name: "样例", criteria })).status, 400);
  }
  assert.equal((await send("/draft?spaceId=1", "PUT", { body: "原文", revision: 0 })).status, 200);
  assert.equal((await send("/notes?spaceId=1", "POST", { body: "另一个窗口", revision: 1 })).status, 400);
  const response = await send("/notes?spaceId=1", "POST", { revision: 1 });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  assert.equal((await send(`/pins/${id}?spaceId=1`, "PUT")).status, 200);
  const overview = await (await send("?spaceId=1")).json();
  assert.deepEqual(overview.filters, []);
  assert.deepEqual(overview.pinIds, [id]);
  assert.deepEqual(overview.recentIds, []);
  assert.equal(overview.elements[0].body, "原文");
});
