import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLibraryBackup, verifyLibraryBackup } from "../../src/main/backup/files.js";
import { createElementRepository } from "../../src/server/data/elementRepository.js";
import { initDb } from "../../src/server/data/sqlite.js";
import { wikiMigrations } from "../../src/server/data/wikiMigrations.js";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "jiva-backup-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("jiva-backup-"));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const source = path.join(root, "原资料 旧库"), destination = path.join(root, "另一块磁盘");
  await mkdir(destination);
  await mkdir(path.join(source, ".runtime"), { recursive: true });
  await mkdir(path.join(source, "assets", "空 目录"), { recursive: true });
  await writeFile(path.join(source, ".runtime", "credentials-demo.json"), "never copy");
  await writeFile(path.join(source, "assets", "风景.bin"), Buffer.alloc(1024 * 1024 + 12, 3));
  await writeFile(path.join(source, "config.json"), "{}");
  await writeFile(path.join(source, "empty"), "");
  const file = path.join(source, "library.sqlite3");
  const db = new DatabaseSync(file);
  try {
    for (const step of wikiMigrations) if (step.versions.at(-1) <= 57) step.run(db);
    createElementRepository(db).createText({ body: "旧资料", tags: ["四季"], spaceId: 1 });
  } finally { db.close(); }
  return { root, source, destination, file };
}

test("offline backup preserves a closed pre-migration library, verifies relocated content and restores independently", async t => {
  const { root, source, destination, file } = await fixture(t);
  const before = await readFile(file);
  const stages = new Set();
  const result = await createLibraryBackup(source, destination, { onProgress: p => stages.add(p.stage) });
  assert.deepEqual([...stages], ["scan", "copy", "verify"]);
  assert.equal(result.files, 4);
  assert.equal(result.directories, 2);
  const saved = path.join(root, "已移动的副本");
  await rename(result.directory, saved);
  assert.equal((await verifyLibraryBackup(saved)).sha256, result.sha256);
  const data = path.join(saved, "data");
  assert.deepEqual(await readdir(path.join(data, "assets", "空 目录")), []);
  assert.deepEqual(await readFile(path.join(data, "assets", "风景.bin")), await readFile(path.join(source, "assets", "风景.bin")));
  assert.ok(!(await readdir(data)).includes(".runtime"));
  assert.ok(!(await readFile(path.join(saved, "manifest.json"), "utf8")).includes(source));
  assert.deepEqual(await readFile(path.join(data, "library.sqlite3")), before);
  const restored = path.join(root, "新位置");
  await cp(data, restored, { recursive: true });
  const db = initDb(path.join(restored, "library.sqlite3"));
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    const note = createElementRepository(db).get(1);
    assert.equal(note.body, "旧资料");
    assert.deepEqual(note.tags, ["四季"]);
  } finally { db.close(); }
  assert.deepEqual(await readFile(file), before);
  assert.equal((await verifyLibraryBackup(saved)).sha256, result.sha256);
  assert.equal((await createLibraryBackup(source, destination)).sha256, result.sha256);
});

test("offline backup refuses live libraries, nested destinations, junctions and invalid sources before copying", async t => {
  const { source, destination } = await fixture(t);
  await assert.rejects(createLibraryBackup(source, source), /以外/);
  await assert.rejects(createLibraryBackup(source, path.join(source, "assets")), /以外/);
  await assert.rejects(createLibraryBackup(destination, source), /library.sqlite3/);
  for (const name of ["library.sqlite3-wal", "library.sqlite3-shm", "library.sqlite3-journal", ".runtime/server-session.json"]) {
    const marker = path.join(source, name);
    await writeFile(marker, "");
    await assert.rejects(createLibraryBackup(source, destination), /退出/);
    await rm(marker);
  }
  const link = path.join(source, "link");
  await symlink(destination, link, "junction");
  await assert.rejects(createLibraryBackup(source, destination), /链接/);
  await assert.rejects(createLibraryBackup(source, link), /链接/);
  assert.deepEqual(await readdir(destination), []);
});

test("a source changed during verification is never published as a complete backup", async t => {
  const { source, destination } = await fixture(t);
  let changed = false;
  await assert.rejects(createLibraryBackup(source, destination, {
    onProgress: progress => {
      if (!changed && progress.stage === "verify") {
        writeFileSync(path.join(source, "config.json"), '{"changed":true}');
        changed = true;
      }
    },
  }), /操作期间发生变化/);
  assert.equal(changed, true);
  const entries = await readdir(destination);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /\.partial$/);
  assert.equal(await readFile(path.join(source, "config.json"), "utf8"), '{"changed":true}');
});

test("offline validation rejects equal-length changes, extra or missing entries, incomplete and bad manifests", async t => {
  const { root, source, destination } = await fixture(t);
  const { directory } = await createLibraryBackup(source, destination);
  const data = path.join(directory, "data");
  await writeFile(path.join(data, "config.json"), "[]");
  await assert.rejects(verifyLibraryBackup(directory), /校验不通过/);
  await writeFile(path.join(data, "config.json"), "{}");
  await mkdir(path.join(data, "extra"));
  await assert.rejects(verifyLibraryBackup(directory), /校验不通过/);
  await rename(path.join(data, "extra"), path.join(root, "extra"));
  await rm(path.join(data, "empty"));
  await assert.rejects(verifyLibraryBackup(directory), /校验不通过/);
  await writeFile(path.join(directory, "manifest.json"), "x".repeat(32768));
  await assert.rejects(verifyLibraryBackup(directory), /校验记录/);
  await rename(directory, directory + ".partial");
  await assert.rejects(verifyLibraryBackup(directory + ".partial"), /未完成/);
});

test("cancelled copies are clearly separated and a retry creates an independent backup", async t => {
  const { source, destination } = await fixture(t);
  const controller = new AbortController();
  await assert.rejects(createLibraryBackup(source, destination, {
    signal: controller.signal, onProgress: p => { if (p.stage === "copy" && p.bytes) controller.abort(); },
  }), error => error.partial?.endsWith(".partial") && controller.signal.aborted);
  const retry = await createLibraryBackup(source, destination);
  assert.equal((await verifyLibraryBackup(retry.directory)).sha256, retry.sha256);
  assert.equal((await readdir(destination)).length, 2);
});
