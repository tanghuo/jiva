import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createElementRepository } from "../../src/server/data/elementRepository.js";
import { createElementService } from "../../src/server/application/elementService.js";
import { initDb } from "../../src/server/data/sqlite.js";
import { relationLabel } from "../../src/shared/domain/elements.js";

function fixture(t) {
  const db = initDb(":memory:");
  t.after(() => db.close());
  const wiki = createElementService(createElementRepository(db));
  const source = wiki.create({ body: "🌳 不一样\n两次\n\n重复的文字\n\n两次\n\n重复的文字" });
  const text = "两次\n\n重复的文字";
  const input = { sourceId: source.id, requestKey: randomUUID(), note: { body: "关联的想法", tags: ["摘录"] },
    excerpt: { text, start: source.body.lastIndexOf(text), updatedAt: source.updatedAt } };
  return { db, wiki, source, input };
}

test("a linked note, tags, relation and idempotency receipt commit or roll back together", t => {
  const { db, wiki, source } = fixture(t);
  const input = { sourceId: source.id, requestKey: randomUUID(), note: { body: "文字", tags: ["附注"] }, name: "批注" };
  const tags = () => db.prepare("SELECT * FROM tags ORDER BY id").all();
  const before = tags();
  db.exec(`CREATE TRIGGER abort_receipt BEFORE INSERT ON linked_note_receipts
    BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
  assert.throws(() => wiki.createLinkedNote(input, 1), /simulated storage failure/);
  assert.equal(wiki.list({ spaceId: 1 }).pagination.total, 1);
  assert.equal(wiki.relations(source.id).relations.length, 0);
  assert.deepEqual(tags(), before);
  db.exec("DROP TRIGGER abort_receipt");
  const saved = wiki.createLinkedNote(input, 1);
  assert.equal(wiki.get(saved.id).creationSource, "manual");
  assert.deepEqual(wiki.createLinkedNote(input, 1), saved);
  assert.equal(wiki.list({ spaceId: 1 }).pagination.total, 2);
  assert.equal(wiki.relations(source.id).relations[0].id, saved.relationId);
  assert.throws(() => wiki.createLinkedNote({ ...input, name: "新的关系" }, 1), { statusCode: 409 });
  wiki.unrelated(saved.relationId);
  assert.throws(() => wiki.createLinkedNote(input, 1), { statusCode: 409 });
  assert.equal(wiki.list({ spaceId: 1 }).pagination.total, 2);
});

test("an excerpt points to the selected repeated text, survives trash, and flags a changed source", async t => {
  const { db, wiki, source, input } = fixture(t);
  const { id } = wiki.createLinkedNote(input, 1);
  assert.equal(wiki.get(id).body, "关联的想法\n\n> 两次\n> \n> 重复的文字");
  const link = () => wiki.relations(id).relations[0];
  assert.equal(relationLabel(link(), id), "摘录自");
  assert.equal(relationLabel(wiki.relations(source.id).relations[0], source.id), "被摘录");
  const expected = { start: input.excerpt.start, end: source.body.length };
  assert.equal(wiki.get(id).excerptSource.id, source.id);
  assert.deepEqual(wiki.excerptSource(id, 1).excerpt, expected);
  assert.throws(() => wiki.excerptSource(id, 2), { statusCode: 404 });
  wiki.trash(source.id, 1);
  assert.equal(link(), undefined);
  assert.equal(wiki.get(id).excerptSource, undefined);
  assert.throws(() => wiki.excerptSource(id, 1), { statusCode: 404 });
  wiki.restore(source.id, 1);
  assert.deepEqual(wiki.excerptSource(id, 1).excerpt, expected);
  wiki.update(source.id, { body: "新内容\n" + source.body }, 1);
  assert.deepEqual(wiki.excerptSource(id, 1).excerpt, { unavailable: "changed" });
  assert.equal(wiki.createLinkedNote(input, 1).id, id);
  assert.throws(() => wiki.createLinkedNote({ ...input, requestKey: randomUUID() }, 1), { statusCode: 409 });
  wiki.trash(source.id, 1);
  await wiki.purgeTrash({ all: true }, 1);
  assert.ok(wiki.get(id).body.includes("重复的文字"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM linked_note_receipts").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("formatted selections keep a link without guessing a location and do not reappear after a move", t => {
  const { db, wiki, input, source } = fixture(t);
  input.excerpt.start = null;
  const second = wiki.createSpace({ name: "另一处" }).id;
  assert.throws(() => wiki.createLinkedNote(input, second), { statusCode: 404 });
  const { id } = wiki.createLinkedNote(input, 1);
  assert.deepEqual(wiki.excerptSource(id, 1).excerpt, { unavailable: "formatted" });
  const move = { ids: [id], targetSpaceId: second };
  const preview = wiki.previewMove(1, move);
  wiki.moveElements(1, { ...move, previewToken: preview.token });
  assert.equal(wiki.relations(id).relations.length, 0);
  assert.equal(wiki.get(id).excerptSource, undefined);
  assert.throws(() => wiki.excerptSource(id, second), { statusCode: 404 });
  assert.equal(wiki.relations(source.id).relations.length, 0);
  assert.throws(() => wiki.createLinkedNote(input, 1), { statusCode: 409 });
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("rejects ambiguous targets, unsupported fields, forged ranges and private sources", t => {
  const { db, wiki, source, input } = fixture(t);
  for (const entry of [{ targetId: 7 }, { direction: "forward" }, { requestKey: "test" }, { note: { body: "字", spaceId: 2 } },
    { note: { body: "字".repeat(11999) } }, { excerpt: { ...input.excerpt, text: "  " } },
    { excerpt: { ...input.excerpt, start: -1 } }]) {
    assert.throws(() => wiki.createLinkedNote({ ...input, ...entry }, 1), { statusCode: 400 });
  }
  assert.throws(() => wiki.createLinkedNote({ ...input, excerpt: { ...input.excerpt, start: 1 } }, 1), { statusCode: 409 });
  db.prepare("UPDATE elements SET local_only=1 WHERE id=?").run(source.id);
  assert.throws(() => wiki.createLinkedNote(input, 1), /普通文字/);
  const guest = createElementService(createElementRepository(db, { publicOnly: true }));
  assert.throws(() => guest.createLinkedNote(input, 1), { statusCode: 404 });
  assert.equal(wiki.list({ spaceId: 1 }).pagination.total, 1);
});
