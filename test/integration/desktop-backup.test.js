import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import electron from "electron";
import { initDb } from "../../src/server/data/sqlite.js";

const settings = { timeout: 40000, skip: process.platform !== "win32" && "Windows desktop smoke test" };

test("offline Electron entry skips the backend and the isolated UI creates and verifies a real backup", settings, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "jiva-desktop-backup-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("jiva-desktop-backup-"));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const data = path.join(root, "data");
  const empty = path.join(root, "untouched");
  for (const dir of [empty, data, path.join(root, "backups")]) await mkdir(dir);
  initDb(path.join(data, "library.sqlite3")).close();
  await writeFile(path.join(data, "项目资料.asar"), "ordinary bytes");
  const env = { ...process.env, APP_DATA_DIR: empty, JIVA_BACKUP_TEST_ROOT: root };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = (...args) => promisify(execFile)(electron, [...args, "--user-data-dir=" + path.join(root, "profile")], {
    env, windowsHide: true, timeout: 15000,
  });
  const smoke = await run(".", "--library-backup", "--smoke");
  assert.match(smoke.stdout, /offline backup window smoke ok/);
  const ui = await run(path.resolve(import.meta.dirname, "../fixtures/desktop-backup.cjs"));
  assert.match(ui.stdout, /offline backup UI ok/);
  assert.deepEqual(await readdir(empty), []);
});
