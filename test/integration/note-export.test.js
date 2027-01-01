import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer, fetch } from "../helpers/authenticatedServer.js";
import { unzip } from "../helpers/zip.js";
import { createElementRepository } from "../../src/server/data/elementRepository.js";
import { createElementService } from "../../src/server/application/elementService.js";
import { initDb } from "../../src/server/data/sqlite.js";
import { noteFilename, notesPerArchive } from "../../src/shared/domain/noteExport.js";

function setup(t) {
  const db = initDb(":memory:");
  t.after(() => db.close());
  const repo = createElementRepository(db);
  const wiki = createElementService(repo);
  const controller = new AbortController();
  const archive = (ids, spaceId = 1) => wiki.noteExport.archive(spaceId, { ids }, controller.signal);
  return { db, wiki, repo, controller, archive };
}

async function decode({ content, size }) {
  const chunks = [];
  for await (const bytes of content) chunks.push(bytes);
  const bytes = Buffer.concat(chunks);
  assert.equal(bytes.length, size);
  const files = unzip(bytes);
  return { files, index: files.get("index.md"), ...JSON.parse(files.get("manifest.json")) };
}

test("notes archive includes exact Markdown and a navigable, inert index of canonical tags and internal edges", async t => {
  const { wiki, archive, db } = setup(t);
  const body = "# ../../CON \\ <script> [hi](https://example.org) `\r\n\r\n    保留缩进 📸 \r\n   ";
  const note = wiki.create({ body, tags: ["Prompts", "``<i>``"] });
  const duplicate = wiki.create({ body });
  const excerpt = wiki.createLinkedNote({ sourceId: note.id, requestKey: randomUUID(), note: { body: "一句想法" },
    excerpt: { text: "保留缩进", start: body.indexOf("保留缩进"), updatedAt: note.updatedAt } }, 1);
  const outside = wiki.create({ body: "不要带出去的内容" });
  wiki.relate(note.id, outside.id, "related", "只在外部可见");
  wiki.relate(note.id, duplicate.id, "related", "异本");
  const bundle = archive([excerpt.id, duplicate.id, note.id]);
  assert.equal(db.isTransaction, false);
  wiki.update(note.id, { body: "后来修改" });
  const { files, index, notes, relations } = await decode(bundle);
  assert.equal(files.size, 5);
  assert.equal(notes.length, 3);
  assert.deepEqual(notes[0].tags, note.tags);
  assert.deepEqual(notes[0].tags, ["提示词", "``<i>``"]);
  assert.notEqual(notes[0].path, notes[1].path);
  for (const info of notes) {
    assert.match(info.path, /^notes\/[0-9]+-[\p{Letter}\p{Number}-]+\.md$/u);
    assert.equal(createHash("sha256").update(files.get(info.path)).digest("hex"), info.sha256);
    assert.ok(index.includes("](" + encodeURI(info.path) + ")"));
  }
  assert.equal(files.get(notes[0].path), body);
  assert.equal(files.get(notes[2].path), wiki.get(excerpt.id).body);
  assert.equal(files.get("manifest.json").includes("只在外部"), false);
  assert.doesNotMatch(index, /不要带出去|只在外部/);
  assert.ok(index.includes("``` ``<i>`` ```"));
  assert.equal(relations.length, 2);
  assert.deepEqual(relations.find(r => r.name === "摘录自"), {
    sourceId: excerpt.id, targetId: note.id, direction: "forward", type: "related", name: "摘录自", reverseName: "被摘录",
  });
  assert.equal(relations.find(r => r.name === "异本").direction, "symmetric");
  assert.equal((await decode(archive([note.id]))).relations.length, 0);
  assert.equal(noteFilename(53, "ＣＯＮ: ..\\a/b．txt"), "53-CON-a-b-txt.md");
});

test("one missing, private, non-text or foreign id fails the whole export, including after listing", async t => {
  const { db, repo, wiki, controller, archive } = setup(t);
  const a = wiki.create({ body: "甲" }), b = wiki.create({ body: "乙" });
  const privateNote = repo.createText({ body: "个人记录", localOnly: true, tags: [] });
  const other = wiki.createSpace({ name: "隔离" });
  const c = wiki.create({ body: "丙", spaceId: other.id });
  const album = repo.createAlbum({ title: "图集", spaceId: 1 });
  assert.equal(createElementService(createElementRepository(db, { publicOnly: true })).noteExport, null);
  assert.deepEqual(wiki.noteExport.ids(1), [a.id, b.id]);
  wiki.trash(b.id);
  assert.deepEqual(wiki.noteExport.ids(1), [a.id]);
  for (const id of [privateNote.id, b.id, c.id, album.id, 1000000]) {
    assert.throws(() => archive([a.id, id]), { statusCode: 409 });
    assert.equal(db.isTransaction, false);
  }
  for (const ids of [[1, 1], [-1], ["1"], [null], [], null, Array.from({ length: notesPerArchive + 1 }, (_, i) => i + 1)]) {
    assert.throws(() => archive(ids), { statusCode: 400 });
  }
  const valid = archive([a.id]);
  controller.abort();
  await assert.rejects(decode(valid), { name: "AbortError" });
  assert.equal(wiki.get(a.id).body, "甲");
});

test("local archive API requires an explicit, consistent space, a bounded selection and no implicit all", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "jiva-export-"));
  let app;
  t.after(async () => {
    await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  app = await createServer({ port: 0, dataDir: root });
  const url = new URL("/api/elements/note-export", app.url);
  const post = (path, body, headers) => fetch(path, { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const note = await (await post(new URL("/api/elements", app.url), { body: "归档测试", tags: ["中文"] })).json();
  const input = { ids: [note.id] };
  assert.equal((await fetch(url)).status, 400);
  assert.equal((await post(url, input)).status, 400);
  url.searchParams.set("spaceId", "1");
  assert.deepEqual(await (await fetch(url)).json(), input);
  assert.equal((await post(url, input, { "x-jiva-space-id": "2" })).status, 400);
  assert.equal((await post(url, { ...input, spaceId: 2 })).status, 400);
  assert.equal((await post(url, {})).status, 400);
  assert.equal((await post(url, { ids: [note.id, 999] })).status, 409);
  const response = await post(url, input);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/zip");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.byteLength, Number(response.headers.get("content-length")));
  const files = unzip(bytes);
  assert.equal(files.get("notes/" + noteFilename(note.id, note.body)), note.body);
});
