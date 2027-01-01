import { test } from "node:test";
import assert from "node:assert/strict";
import { literalMatches, matchExcerpt, notePreview, looksLikeMarkdown } from "../../src/renderer/src/libraryText.js";

test("search highlights use original offsets and treat LIKE wildcards, emoji and regex symbols literally", () => {
  assert.deepEqual(literalMatches("🌊A%_.*[x] A%_.*[X]", "a%_.*[x]"), [2, 11]);
  assert.deepEqual(literalMatches("École école", "éco"), [6]);
  assert.deepEqual(literalMatches("aaaaa", "aa"), [0, 2]);
  assert.deepEqual(literalMatches("aaaaa", "a", 2), [0, 1]);
  assert.deepEqual(literalMatches("词语", ""), []);
  assert.equal(matchExcerpt("没找到", "不存在"), "");
  assert.equal(matchExcerpt("前🌊xy🌊后", "XY", 1, 1), "…🌊xy🌊…");
  assert.equal(matchExcerpt("一\n   二\n  三", "二"), "一 二 三");
});

test("preview headings preserve filenames, abbreviations and whole characters and find late matches", () => {
  assert.deepEqual(notePreview({ body: "# notes.v1.md\r\n\r\n一段记录" }), { heading: "notes.v1.md", preview: "一段记录" });
  assert.deepEqual(notePreview({ body: "3.14，圆周率" }), { heading: "3.14", preview: "圆周率" });
  assert.equal(notePreview({ body: "🌊".repeat(42) }).heading, "🌊".repeat(40) + "…");
  const body = "旅行记录\n" + "山".repeat(499) + "🌄" + "海".repeat(4000) + "日落时分";
  assert.ok(notePreview({ body }).preview.endsWith("🌄"));
  assert.match(notePreview({ body }, "日落").preview, /^….{22}日落时分$/);
  assert.equal(notePreview({ body: "## 标题\n\n正文", title: "别名" }).preview, "标题\n正文");
});

test("plain notes retain spacing and common Markdown is detected without rendering HTML", () => {
  for (const body of ["两行\n笔记", "1.5", "#话题", "    - 仅一行", "\n".repeat(12000), "<img src=x>"]) {
    assert.equal(looksLikeMarkdown(body), false);
  }
  for (const body of ["## 新记录", "[阅读](https://example.test)", "1. 一\n2. 二", "- [ ] 计划", "~~~js", "**重点**", "- 苹果\n- 梨"]) {
    assert.equal(looksLikeMarkdown(body), true);
  }
});
