import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "os";
import { createServer, fetch } from "../helpers/authenticatedServer.js";
import { initDb } from "../../src/server/data/sqlite.js";
import { latestWikiVersion } from "../../src/server/data/wikiMigrations.js";
import { createElementRepository } from "../../src/server/data/elementRepository.js";

async function appFor(t) {
  let app;
  const dir = await mkdtemp(path.join(os.tmpdir(), "wiki-spaces-"));
  t.after(async () => { await app?.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });
  app = await createServer({ port: 0, dataDir: dir });
  const request = (route, method = "GET", body, headers = {}) => fetch(new URL(route, app.url), {
    method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { dir, app, request };
}

test("migration creates default space and attaches existing-shaped libraries", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wiki-spaces-mig-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = initDb(path.join(dir, "library.sqlite3"));
  try {
    assert.equal(db.prepare("SELECT max(version) AS v FROM wiki_schema").get().v, latestWikiVersion);
    const space = db.prepare("SELECT * FROM spaces WHERE archived_at IS NULL").get();
    assert.equal(space.name, "默认");
    assert.equal(space.color, "#6B7C93");
    assert.ok(db.prepare("PRAGMA table_info(elements)").all().some((column) => column.name === "space_id"));
    assert.ok(db.prepare("PRAGMA index_list(tags)").all().length >= 1);
  } finally { db.close(); }
});

test("imports without an explicit space only deduplicate against the default space", t => {
  const db = initDb(":memory:");
  t.after(() => db.close());
  const wiki = createElementRepository(db);
  const other = wiki.spaces.create({ name: "其他" });
  for (const [method, mimeType, name] of [["importImage", "image/png", "a.png"], ["importVideo", "video/mp4", "a.mp4"]]) {
    const file = { mimeType, contentHash: name, storageKey: name, byteSize: 20, originalName: name };
    const original = wiki[method]({ tags: [], spaceId: other.id }, file).element;
    const imported = wiki[method]({ tags: ["默认标签"] }, { ...file, storageKey: "default-" + name }).element;
    assert.equal(imported.spaceId, wiki.spaces.defaultSpace().id);
    assert.notEqual(imported.id, original.id);
    assert.deepEqual(wiki.get(original.id).tags, []);
    assert.equal(wiki[method]({ tags: [] }, file).element.id, imported.id);
  }
});

test("list and tags are isolated per space; create defaults to current space", async (t) => {
  const { request } = await appFor(t);
  const spaces = await (await request("api/spaces")).json();
  assert.equal(spaces.spaces.length, 1);
  assert.equal(spaces.spaces[0].name, "默认");
  const created = await (await request("api/spaces", "POST", { name: "工作", color: "#5F7A6A" })).json();
  assert.equal(created.name, "工作");
  await request("api/elements", "POST", { body: "默认里的文字" }, { "x-jiva-space-id": String(spaces.spaces[0].id) });
  await request("api/elements", "POST", { body: "工作里的文字", tags: ["项目"] }, { "x-jiva-space-id": String(created.id) });
  const defaultList = await (await request(`api/elements?spaceId=${spaces.spaces[0].id}`)).json();
  const workList = await (await request(`api/elements?spaceId=${created.id}`)).json();
  assert.equal(defaultList.pagination.total, 1);
  assert.equal(workList.pagination.total, 1);
  assert.equal(defaultList.elements[0].body, "默认里的文字");
  assert.equal(workList.elements[0].body, "工作里的文字");
  assert.deepEqual((await (await request(`api/tags?spaceId=${created.id}`)).json()).tags.filter((tag) => tag === "项目"), ["项目"]);
  assert.equal((await (await request(`api/tags?spaceId=${spaces.spaces[0].id}`)).json()).tags.includes("项目"), false);
});

test("purging trash respects the current space for all pages and for selected IDs", async t => {
  const { request } = await appFor(t);
  const other = await (await request("api/spaces", "POST", { name: "归档" })).json();
  const create = async (body, spaceId) => {
    const item = await (await request("api/elements", "POST", { body, spaceId })).json();
    assert.equal((await request(`api/elements/${item.id}?spaceId=${item.spaceId}`, "DELETE")).status, 200);
    return item;
  };
  const first = await create("默认");
  const second = await create("待清空", other.id);
  const defaultTrashIds = async () => (await (await request("api/elements?scope=trash")).json()).elements.map(item => item.id);
  const clear = await (await request("api/trash/purge", "POST", { all: true }, { "x-jiva-space-id": String(other.id) })).json();
  assert.deepEqual(clear.deleted, [second.id]);
  assert.deepEqual(await defaultTrashIds(), [first.id]);
  const third = await create("待保留", other.id);
  const selected = await (await request(`api/trash/purge?spaceId=${other.id}`, "POST", { ids: [first.id] })).json();
  assert.deepEqual(selected.deleted, []);
  assert.deepEqual(selected.failed.map(entry => entry.id), [first.id]);
  assert.equal((await request("api/trash/purge?spaceId=99999", "POST", { all: true })).status, 404);
  assert.deepEqual((await (await request("api/trash/purge", "POST", { all: true })).json()).deleted, [first.id]);
  assert.equal((await request(`api/elements/${third.id}/restore?spaceId=${other.id}`, "POST")).status, 200);
});

test("stale library actions cannot modify items in another space", async t => {
  const { request } = await appFor(t);
  const other = await (await request("api/spaces", "POST", { name: "项目" })).json();
  const item = await (await request("api/elements", "POST", { body: "原文" })).json();
  const route = `api/elements/${item.id}`;
  const wrong = "?spaceId=" + other.id;
  assert.equal((await request(route + wrong, "PATCH", { body: "改动" })).status, 404);
  assert.equal((await request("api/elements/material" + wrong, "PATCH", { ids: [item.id], material: true })).status, 409);
  assert.equal((await request(route + wrong, "DELETE")).status, 404);
  assert.equal((await request(route, "DELETE")).status, 200);
  assert.equal((await request(route + "/restore" + wrong, "POST")).status, 404);
  const restored = await (await request(route + "/restore", "POST")).json();
  assert.equal(restored.body, item.body);
  assert.equal(restored.material, false);
});

test("batch tagging appends canonical tags once and rolls back invalid or stale selections", async t => {
  const { request } = await appFor(t);
  const post = async (route, body) => (await request("api/" + route, "POST", body)).json();
  const other = await post("spaces", { name: "另一个空间" });
  const a = await post("elements", { body: "已有标签", tags: ["风景", "prompt"] });
  const b = await post("elements", { body: "待整理" });
  const c = await post("elements", { body: "其他空间", spaceId: other.id });
  const full = await post("elements", { body: "已满", tags: Array.from({ length: 30 }, (_, i) => "标签" + i) });
  const read = async id => (await request("api/elements/" + id)).json();
  const batch = { ids: [a.id, b.id, a.id], tags: [" 城市 ", "城市", "PROMPT", "提示词"] };
  const untagged = async () => (await (await request("api/elements?untagged=1&kind=text&q=待整理")).json()).elements.map(item => item.id);
  assert.deepEqual(await untagged(), [b.id]);
  assert.equal((await request("api/elements?untagged=1&tag=X")).status, 400);
  assert.deepEqual(await post("elements/tags", batch), { changed: [a.id, b.id] });
  assert.deepEqual(await untagged(), []);
  const saved = await read(a.id);
  assert.deepEqual(new Set(saved.tags), new Set(["风景", "城市", "提示词"]));
  assert.deepEqual(await post("elements/tags", batch), { changed: [] });
  assert.deepEqual(await read(a.id), saved);
  assert.deepEqual(await post("elements/tags?spaceId=" + other.id, { ids: [c.id], tags: ["项目"] }), { changed: [c.id] });
  for (const id of [c.id, full.id, 999999]) {
    assert.equal((await request("api/elements/tags", "POST", { ids: [a.id, id], tags: ["未写入"] })).status, 409);
  }
  assert.equal((await request("api/elements/" + b.id, "DELETE")).status, 200);
  assert.equal((await request("api/elements/tags", "POST", batch)).status, 409);
  for (const payload of [null, {}, { ids: [], tags: ["x"] }, { ids: [a.id], tags: [] }, { ...batch, extra: 1 }, { ...batch, ids: Array(101).fill(a.id) }]) {
    assert.equal((await request("api/elements/tags", "POST", payload)).status, 400);
  }
  assert.deepEqual(await read(a.id), saved);
  assert.deepEqual((await read(c.id)).tags, ["项目"]);
});

test("moving previews related content and rejects a stale confirmation", async t => {
  const { request } = await appFor(t);
  const json = async (route, body) => {
    const response = await request('api/' + route, 'POST', body);
    assert.ok(response.ok, response.ok ? '' : await response.text());
    return response.json();
  };
  const target = await json('spaces', { name: '项目' });
  const a = await json('elements', { body: '方案' }), b = await json('elements', { body: '参考' }), c = await json('elements', { body: '备注' });
  await json('relations', { sourceId: a.id, targetId: b.id, name: '参考了' });
  const input = { ids: [a.id], targetSpaceId: target.id };
  const preview = await json('elements/move-preview', input);
  assert.deepEqual(preview.affected.map(edge => [edge.includeId, edge.label]), [[b.id, '参考']]);
  await json('relations', { sourceId: a.id, targetId: c.id, name: '备注' });
  assert.equal((await request('api/elements/move', 'POST', { ...input, previewToken: preview.token })).status, 409);
  const together = { ...input, ids: [a.id, b.id] };
  const next = await json('elements/move-preview', together);
  assert.deepEqual(next.affected.map(edge => edge.includeId), [c.id]);
  const result = await json('elements/move', { ...together, previewToken: next.token });
  assert.equal(result.relationsDropped, 1);
  const relations = await (await request(`api/elements/${a.id}/relations?spaceId=${target.id}`)).json();
  assert.deepEqual(relations.relations.map(edge => edge.element.id), [b.id]);
});

test("a late move failure rolls back tag remapping and detached relations", t => {
  const db = initDb(":memory:");
  t.after(() => db.close());
  const wiki = createElementRepository(db);
  const target = wiki.spaces.create({ name: "其他" });
  const a = wiki.createText({ body: "正文", tags: ["初稿"] });
  const b = wiki.createText({ body: "批注", tags: [] });
  const relation = wiki.relate(a.id, b.id, "related", "批注");
  db.prepare("INSERT INTO element_provenance(relation_id) VALUES(?)").run(relation.id);
  const move = { ids: [a.id], targetSpaceId: target.id };
  const preview = wiki.spaces.previewMove(a.spaceId, move);
  db.exec("CREATE TRIGGER ignore_space_move BEFORE UPDATE OF space_id ON elements BEGIN SELECT RAISE(IGNORE); END");
  assert.throws(() => wiki.spaces.moveElements(a.spaceId, { ...move, previewToken: preview.token }), { statusCode: 409 });
  assert.equal(wiki.get(a.id).spaceId, a.spaceId);
  assert.deepEqual(wiki.get(a.id).tags, ["初稿"]);
  assert.ok(!wiki.tags({ spaceId: target.id }).includes("初稿"));
  assert.deepEqual(wiki.spaces.previewMove(a.spaceId, move), preview);
  assert.ok(db.prepare("SELECT 1 FROM element_provenance WHERE relation_id=?").get(relation.id));
  db.exec("DROP TRIGGER ignore_space_move");
  wiki.spaces.moveElements(a.spaceId, { ...move, previewToken: preview.token });
  assert.equal(db.prepare("SELECT count(*) AS n FROM element_provenance").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("move relocates content and forbids cross-space relations", async (t) => {
  const { request } = await appFor(t);
  const spaces = (await (await request("api/spaces")).json()).spaces;
  const work = await (await request("api/spaces", "POST", { name: "私人", color: "#7A6B8A" })).json();
  const a = await (await request("api/elements", "POST", { body: "甲" }, { "x-jiva-space-id": String(spaces[0].id) })).json();
  const b = await (await request("api/elements", "POST", { body: "乙" }, { "x-jiva-space-id": String(work.id) })).json();
  assert.equal((await request("api/relations", "POST", { sourceId: a.id, targetId: b.id, name: "相关" })).status, 400);
  const moved = await (await request("api/elements/move", "POST", { ids: [a.id], targetSpaceId: work.id }, { "x-jiva-space-id": String(spaces[0].id) })).json();
  assert.equal(moved.ok, true);
  assert.equal((await (await request(`api/elements?spaceId=${spaces[0].id}`)).json()).pagination.total, 0);
  assert.equal((await (await request(`api/elements?spaceId=${work.id}`)).json()).pagination.total, 2);
});

test("the largest batch appends 30 tags to 100 items and leaves no suggestions after rollback", async t => {
  const { request } = await appFor(t);
  const ids = [];
  for (let i = 0; i < 100; i++) {
    const created = await request("api/elements", "POST", { body: "批量整理 " + i });
    assert.equal(created.status, 201);
    ids.push((await created.json()).id);
  }
  const tags = Array.from({ length: 30 }, (_, i) => "归档 " + i);
  const add = body => request("api/elements/tags", "POST", body);
  assert.deepEqual((await (await add({ ids, tags })).json()).changed, ids);
  assert.deepEqual((await (await add({ ids, tags })).json()).changed, []);
  assert.equal((await add({ ids, tags: ["溢出标签"] })).status, 409);
  const list = await (await request("api/elements?pageSize=100")).json();
  assert.equal(list.elements.length, 100);
  assert.ok(list.elements.every(item => item.tags.length === 30 && item.tags.includes(tags[29])));
  const suggestions = await (await request("api/tags")).json();
  assert.equal(suggestions.tags.includes("溢出标签"), false);
});

test("conditional field edits preserve independent changes, reject stale writes and replay without extra updates", async t => {
  const { request } = await appFor(t);
  const original = "开".repeat(12000);
  const note = await (await request("api/elements", "POST", { body: original, tags: ["初稿"] })).json();
  const path = "api/elements/" + note.id, url = path + "?spaceId=1";
  const read = async () => (await request(url)).json();
  const body = "写".repeat(12000);
  const text = { base: { body: original }, body };
  assert.equal((await request(path, "PATCH", text)).status, 400);
  assert.equal((await request(url, "PATCH", text, { "x-jiva-space-id": "2" })).status, 400);
  assert.equal((await request(url, "PATCH", { tags: ["下一版"], base: { tags: ["初稿"] } })).status, 200);
  assert.equal((await request(url, "PATCH", text)).status, 200);
  const updated = await read();
  assert.deepEqual(updated.tags, ["下一版"]);
  assert.equal(updated.body, body);
  const replay = await (await request(url, "PATCH", text)).json();
  assert.equal(replay.updatedAt, updated.updatedAt);
  const stale = await request(url, "PATCH", { base: { body: original, tags: ["下一版"] }, body: "覆盖", tags: [] });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "ELEMENT_EDIT_CONFLICT");
  assert.deepEqual(await read(), updated);
  for (const base of [null, [], {}, { body: 5 }, { tags: [] }, { body, missing: "" }]) {
    assert.equal((await request(url, "PATCH", { base, body: "错误" })).status, 400);
  }
  assert.equal((await request(url, "PATCH", { body: "旧客户端仍可编辑" })).status, 200);
  const move = await (await request("api/spaces", "POST", { name: "第二空间" })).json();
  await request("api/elements/move?spaceId=1", "POST", { ids: [note.id], targetSpaceId: move.id });
  assert.equal((await request(url, "PATCH", text)).status, 404);
  assert.equal((await request(path + "?spaceId=" + move.id, "DELETE")).status, 200);
  assert.equal((await request(path + "?spaceId=" + move.id, "PATCH", text)).status, 404);
});
