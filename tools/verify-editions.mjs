// End-to-end checks for the assembled directory. All writes go to new temp
// libraries, including the optional Electron renderer and backup checks.
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { wikiMigrations } from "../src/server/data/wikiMigrations.js";
import { addCollector } from "../test/fixtures/legacy-items.js";
import { inspectSchema } from "./edition-compat/schema.js";

const pkg = path.resolve(process.argv[2] || "release/Jiva-20261212-compatible");
const runtime = path.join(pkg, "win-unpacked");
const app = path.join(runtime, "resources/app");
const nodeBinary = path.join(runtime, "resources/runtime/node.exe");
const { startBackendProcess } = await import(pathToFileURL(path.join(app, "src/main/backendProcess.js")));
const root = await mkdtemp(path.join(os.tmpdir(), "jiva-editions-"));
const library = dir => path.join(dir, "library.sqlite3");

function check(file, version, extensions = false) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(inspectSchema(db), version);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    if (extensions) return ["wiki_schema", "desk_pins", "desk_filters", "desk_drafts", "linked_note_receipts"]
      .map(table => db.prepare("SELECT * FROM " + table + " ORDER BY 1").all());
  } finally { db.close(); }
}

async function seed(directory, version, { collector = false } = {}) {
  await mkdir(directory);
  const db = new DatabaseSync(library(directory));
  try {
    db.exec("PRAGMA foreign_keys=ON");
    for (const step of wikiMigrations) if (step.versions.at(-1) <= version) step.run(db);
    if (collector) addCollector(db);
  } finally { db.close(); }
}

async function session(dataDir, classic, action) {
  const backend = await startBackendProcess({ nodeBinary, appDir: classic ? path.join(app, "classic") : app, dataDir });
  try {
    const request = (route, init) => fetch(new URL(route, backend.url), init);
    const login = await request("/api/auth/bootstrap", { method: "POST",
      body: JSON.stringify({ code: backend.bootstrapCode }), headers: { "content-type": "application/json" } });
    assert.ok(login.ok);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const api = async (route, method = "GET", data, expected) => {
      const image = Buffer.isBuffer(data);
      const headers = image ? { "content-type": "application/octet-stream", "x-file-name": "sample.png" }
        : { "content-type": "application/json" };
      const response = await request(route, { method, headers: { ...headers, cookie },
        body: image ? data : JSON.stringify(data) });
      if (expected ? response.status !== expected : !response.ok) {
        assert.fail(method + " " + route + " " + response.status + " " + await response.text());
      }
      if (response.headers.get("content-type").includes("application/json")) return response.json();
      return Buffer.from(await response.arrayBuffer());
    };
    return await action(api);
  } finally { await backend.close(); }
}

async function roundTrip() {
  const dir = path.join(root, "共用 data");
  const file = library(dir);
  const original = await session(dir, true, async api => {
    const empty = await api("/api/spaces", "POST", { name: "空空间" });
    await api("/api/spaces/" + empty.id, "DELETE");
    return api("/api/elements", "POST", { body: "初稿" });
  });
  check(file, 57);
  process.env.JIVA_EXISTING_LIBRARY = "1";
  const png = await sharp({ create: { width: 10, height: 8, channels: 3, background: "#543" } }).png().toBuffer();
  const draft = { revision: 0, body: "待整理的草稿" };
  const filter = { name: "常用", criteria: { kind: "text", tags: ["回读"] } };
  const state = await session(dir, false, async api => {
    assert.equal((await api("/api/elements/" + original.id)).body, "初稿");
    const source = await api("/api/elements", "POST", { body: "新版的笔记", tags: ["回读"] });
    const image = await api("/api/images?spaceId=1", "POST", png);
    const input = { sourceId: source.id, requestKey: randomUUID(), note: { body: "批注", tags: ["摘录"] },
      excerpt: { text: "笔记", start: 3, updatedAt: source.updatedAt } };
    const linked = await api("/api/relations?spaceId=1", "POST", input);
    await api("/api/desk/pins/" + source.id + "?spaceId=1", "PUT");
    const draftOnly = await api("/api/spaces", "POST", { name: "只有草稿" });
    const filterOnly = await api("/api/spaces", "POST", { name: "只有筛选" });
    await api("/api/desk/draft?spaceId=" + draftOnly.id, "PUT", draft);
    await api("/api/desk/filters?spaceId=" + filterOnly.id, "POST", filter);
    return { source, image, linked, input, draftOnly, filterOnly };
  });
  const { source, image, linked, input, draftOnly, filterOnly } = state;
  const before = check(file, 59, true);
  const snapshots = await readdir(path.join(dir, "backups"));
  assert.equal(snapshots.length, 1);
  check(path.join(dir, "backups", snapshots[0]), 57);
  const added = await session(dir, true, async api => {
    const read = await api("/api/elements/" + source.id);
    assert.equal(read.body, source.body);
    assert.deepEqual(read.tags, source.tags);
    assert.deepEqual(await api(image.image.url), png);
    assert.match((await api("/api/elements/" + linked.id)).body, /批注/);
    assert.equal((await api("/api/elements/" + source.id + "/relations")).relations[0].element.id, linked.id);
    for (const space of [draftOnly, filterOnly]) await api("/api/spaces/" + space.id, "DELETE", undefined, 409);
    await api("/api/elements/" + original.id, "PATCH", { body: "经典版修改" });
    return api("/api/elements", "POST", { body: "经典版追加" });
  });
  assert.deepEqual(check(file, 59, true), before);
  assert.deepEqual(await readdir(path.join(dir, "backups")), snapshots);
  await session(dir, false, async api => {
    assert.equal((await api("/api/elements/" + original.id)).body, "经典版修改");
    assert.equal((await api("/api/elements/" + added.id)).body, added.body);
    assert.equal((await api("/api/desk/draft?spaceId=" + draftOnly.id)).body, draft.body);
    assert.equal((await api("/api/desk?spaceId=" + filterOnly.id)).filters[0].name, filter.name);
    assert.deepEqual((await api("/api/desk?spaceId=1")).pinIds, [source.id]);
    assert.deepEqual((await api("/api/elements/" + linked.id + "/excerpt?spaceId=1")).excerpt, { start: 3, end: 5 });
    assert.deepEqual(await api("/api/relations?spaceId=1", "POST", input), linked);
    assert.deepEqual(await api(image.image.url), png);
  });
  assert.deepEqual(check(file, 59, true), before);
  console.log("57 -> 59 -> classic -> modern OK: media, links, edits, desk, snapshot, FK, integrity");
}

async function collectorRoundTrip() {
  const dir = path.join(root, "collector");
  await seed(dir, 57, { collector: true });
  const file = library(dir);
  for (const classic of [true, false, true, false]) {
    const noteId = await session(dir, classic, async api => {
      const note = await api("/api/elements", "POST", { body: "历史库写入" });
      assert.equal((await api("/api/elements/" + note.id)).body, "历史库写入");
      return note.id;
    });
    assert.ok(noteId > 0);
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT detail_url FROM items").get().detail_url, "fixture");
      assert.equal(db.prepare("SELECT count(*) AS n FROM main.sqlite_schema WHERE name GLOB '*_relations_direction_*'").get().n, 0);
    } finally { db.close(); }
  }
  check(file, 59);
  const backups = await readdir(path.join(dir, "backups"));
  assert.equal(backups.length, 1);
  check(path.join(dir, "backups", backups[0]), 57);
  console.log("Collector 57 -> 59 -> classic -> modern OK, no permanent schema repair");
}

async function guards() {
  const dir = path.join(root, "partial");
  await seed(dir, 58);
  await session(dir, true, async () => {
    await assert.rejects(session(dir, false, async () => {}), /正在使用/);
  });
  check(library(dir), 58);
  await session(dir, false, async () => {});
  check(library(dir), 59);
  const file = library(dir);
  const db = new DatabaseSync(file);
  db.exec("INSERT INTO wiki_schema VALUES(60)");
  db.close();
  const before = await readFile(file);
  for (const classic of [true, false]) {
    await assert.rejects(session(dir, classic, async () => {}), /57、58、59/);
    assert.deepEqual(await readFile(file), before);
  }
  console.log("58, exclusive open and unknown-version refusal OK");
}

async function desktop() {
  // Both built-in renderer tests require exactly two nodes after creation.
  // Give each a fresh library of the *other* edition's version.
  for (const [flag, version] of [["--classic", 59], ["--modern", 57], ["--library-backup", 0]]) {
    const data = path.join(root, "desktop-" + version);
    if (version) await seed(data, version, { collector: true });
    const env = { ...process.env, APP_DATA_DIR: data };
    delete env.ELECTRON_RUN_AS_NODE;
    const args = [flag, "--smoke", "--user-data-dir=" + path.join(root, "profile")];
    const result = await promisify(execFile)(path.join(runtime, "Jiva.exe"), args,
      { env, cwd: root, windowsHide: true, timeout: 45000 });
    assert.match(result.stdout, /smoke ok/i);
    if (version) check(library(data), 59);
    else await assert.rejects(readdir(data), { code: "ENOENT" });
    console.log(flag + " desktop OK");
  }
}

try {
  delete process.env.JIVA_EXISTING_LIBRARY;
  await roundTrip();
  await collectorRoundTrip();
  await guards();
  if (process.argv.includes("--desktop")) await desktop();
} finally {
  if (path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith("jiva-editions-")) throw new Error("Bad temp path");
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
