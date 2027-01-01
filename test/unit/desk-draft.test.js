import { test } from "node:test";
import assert from "node:assert/strict";
import { createDeskDraft } from "../../src/renderer/src/features/desk/deskDraft.js";

const empty = { revision: 0, body: "" };

test("a slow draft write drains later edits before committing and ignores a second submit", async () => {
  const pending = Promise.withResolvers(), started = Promise.withResolvers();
  const writes = [], receipts = [], saves = [];
  const draft = createDeskDraft(async (path, method, payload) => {
    if (path === "/notes") {
      receipts.push(payload);
      return { revision: 3, id: 17 };
    }
    if (!method) return empty;
    writes.push(payload);
    if (writes.length === 1) { started.resolve(); await pending.promise; }
    return { body: payload.body, revision: payload.revision + 1 };
  }, () => saves.push(true));
  await draft.load();
  draft.edit("早");
  const writing = draft.flush();
  await started.promise;
  draft.edit("早上好");
  const saving = draft.save();
  await draft.save();
  draft.edit("ignored");
  pending.resolve();
  await Promise.all([writing, saving]);
  assert.deepEqual(writes, [{ body: "早", revision: 0 }, { body: "早上好", revision: 1 }]);
  assert.deepEqual(receipts, [{ revision: 2 }]);
  assert.equal(draft.snapshot().savedId, 17);
  assert.equal(draft.snapshot().body, "");
  assert.equal(saves.length, 1);
});

test("a late focus refresh cannot reset a dirty textarea, including an edit undone during the write", async () => {
  const reading = Promise.withResolvers(), writing = Promise.withResolvers();
  let reads = 0;
  const writes = [];
  const draft = createDeskDraft(async (_path, method, payload) => {
    if (!method) return reads++ ? reading.promise : empty;
    writes.push(payload);
    if (writes.length === 1) await writing.promise;
    return { body: payload.body, revision: payload.revision + 1 };
  });
  await draft.load();
  const pending = draft.load();
  draft.edit("第一次输入");
  reading.resolve(empty);
  await pending;
  assert.equal(draft.snapshot().body, "第一次输入");
  const flushed = draft.flush();
  draft.edit("");
  writing.resolve();
  await flushed;
  assert.deepEqual(writes.map(v => v.body), ["第一次输入", ""]);
  assert.equal(draft.snapshot().dirty, false);
});

test("concurrent windows preserve both drafts until an explicit choice of version", async () => {
  let db = empty;
  const draft = createDeskDraft(async (_path, method, payload) => {
    if (!method) return db;
    if (payload.revision !== db.revision) throw Object.assign(new Error("已更新"), { status: 409 });
    return db = { body: payload.body, revision: payload.revision + 1 };
  });
  await draft.load();
  db = { body: "另一个窗口", revision: 1 };
  draft.edit("我的文字");
  await draft.save();
  assert.equal(draft.snapshot().body, "我的文字");
  assert.equal(draft.snapshot().other.body, "另一个窗口");
  assert.equal(await draft.flush(), false);
  draft.choose("load");
  assert.equal(draft.snapshot().body, "另一个窗口");
  db = { body: "上一份", revision: 2 };
  draft.edit("第二段");
  await draft.flush();
  draft.choose("replace");
  await draft.flush();
  assert.deepEqual(db, { body: "第二段", revision: 3 });
});

test("temporary write errors preserve text and a lost commit response retries the same revision", async () => {
  const commits = [];
  let fail = true;
  const draft = createDeskDraft(async (path, method, payload) => {
    if (!method) return empty;
    if (fail) { fail = false; throw new Error("离线"); }
    if (path === "/notes") {
      commits.push(payload.revision);
      if (commits.length === 1) throw new Error("响应丢失");
      return { revision: 2, id: 59 };
    }
    return { ...payload, revision: 1 };
  }, () => {});
  await draft.load();
  draft.edit("离线输入");
  await draft.save();
  assert.equal(draft.snapshot().error, "离线");
  assert.equal(draft.snapshot().body, "离线输入");
  await draft.retry();
  assert.equal(draft.snapshot().dirty, false);
  await draft.save();
  assert.equal(draft.snapshot().error, "响应丢失");
  assert.equal(draft.snapshot().body, "离线输入");
  await draft.retry();
  assert.deepEqual(commits, [1, 1]);
  assert.equal(draft.snapshot().savedId, 59);
});
