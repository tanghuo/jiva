import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { unzip } from "../helpers/zip.js";
import os from "node:os";
import path from "node:path";
import { chromium, createServer, fetch } from "../helpers/authenticatedServer.js";
import { resolveBrowserPath } from "../resolveBrowserPath.js";
import { stubWorkbenchModels } from "../helpers/workbenchModels.js";

const executablePath = resolveBrowserPath();
const options = { timeout: 60000, skip: !executablePath && "Browser required" };
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const editor = page => page.getByRole("textbox", { name: "随手记" });
const home = page => page.getByRole("link", { name: "我的书桌" });
const title = (page, name) => page.getByRole("heading", { name, exact: true });
const changeSpace = async (page, name) => {
  await page.locator(".space-switcher-trigger:visible").click();
  await page.getByRole("menuitemradio", { name }).click();
  await button(page, name).waitFor();
};

async function setup(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "jiva-desk-ui-"));
  let app, browser;
  const errors = [], calls = [];
  t.after(async () => {
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir()));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
    assert.deepEqual(errors, []);
  });
  app = await createServer({ port: 0, dataDir });
  const api = async (route, body) => {
    const response = await fetch(new URL("api/" + route, app.url), body ? {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    } : {});
    assert.ok(response.ok, route + " " + response.status);
    return response.json();
  };
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => calls.push(new URL(request.url())));
  await stubWorkbenchModels(page);
  return {
    page, url: app.url, api, calls,
    newPage: async () => {
      const other = await browser.newPage();
      other.setDefaultTimeout(8000);
      other.on("pageerror", error => errors.push(error.message));
      await stubWorkbenchModels(other);
      return other;
    },
    create: (body, tags = []) => api("elements", { body, tags }),
    restart: async () => {
      await page.goto("about:blank");
      await app.close();
      app = await createServer({ port: 0, dataDir });
      return app.url;
    },
  };
}

test("local startup remembers workspaces, allows a fixed page and keeps explicit deep links", options, async t => {
  const { page, url, calls } = await setup(t);
  await page.goto(url);
  await title(page, "我的书桌").waitFor();
  await button(page, "添加第一份资料").waitFor();
  assert.equal(new URL(page.url()).hash, "#desk");
  assert.equal(calls.some(item => /engines|semantic\/search|\/agent\/sessions$/.test(item.pathname)), false);
  await button(page, "设置").click();
  const startup = page.getByLabel("启动时打开");
  await startup.selectOption("workbench");
  await page.keyboard.press("Escape");
  await page.goto("about:blank");
  await page.goto(url);
  await page.getByLabel("任务内容").waitFor();
  await page.goto(url + "#desk");
  await editor(page).waitFor();
  await button(page, "设置").click();
  assert.equal(await startup.inputValue(), "workbench");
  await startup.selectOption("wiki");
  await page.keyboard.press("Escape");
  await page.goto("about:blank");
  await page.goto(url);
  await title(page, "全部内容").waitFor();
  await page.goto(url + "#workbench");
  await page.getByLabel("任务内容").waitFor();
});

test("quick notes survive a port change, save exactly once with the keyboard and never cross spaces", options, async t => {
  const { page, url, api, restart } = await setup(t);
  const second = await api("spaces", { name: "摄影" });
  await page.goto(url);
  const note = editor(page);
  await note.waitFor();
  await page.keyboard.press("n");
  assert.equal(await note.evaluate(node => node === document.activeElement), true);
  const text = "# 不同窗口\n\n速记的正文 🍀";
  await note.fill(text);
  await page.getByText("草稿已暂存到本机").waitFor();
  assert.equal((await api("elements")).pagination.total, 0);
  await changeSpace(page, "摄影");
  await page.waitForFunction(() => document.querySelector("#quick-note")?.readOnly === false);
  assert.equal(await note.inputValue(), "");
  await note.fill("摄影空间的笔记");
  await note.press("Control+Enter");
  await page.getByText("已存入内容库").waitFor();
  assert.equal((await api("elements?spaceId=" + second.id)).pagination.total, 1);
  await changeSpace(page, "默认");
  await page.waitForFunction(value => document.querySelector("#quick-note")?.value === value, text);
  const next = await restart();
  await page.goto(next);
  await page.waitForFunction(value => document.querySelector("#quick-note")?.value === value, text);
  await note.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true });
  assert.equal((await api("elements?spaceId=1")).pagination.total, 0);
  await note.press("Control+s");
  await page.getByText("已存入内容库").waitFor();
  await note.press("Control+s");
  assert.deepEqual((await api("elements?spaceId=1")).elements.map(item => item.body), [text]);
  assert.equal((await api("desk/draft?spaceId=1")).body, "");
  assert.equal((await api("elements?spaceId=" + second.id)).elements[0].body, "摄影空间的笔记");
  assert.ok(!(await page.evaluate(() => document.cookie)).includes("速记"));
});

test("desk search is local while typing, respects IME, highlights the selected hit and returns to the desk", options, async t => {
  const { page, url, create, calls } = await setup(t);
  await create("# 一段路\n\n海岸转角的杨树。");
  await create("其他手记", ["白云"]);
  await page.goto(url);
  await editor(page).waitFor();
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "搜索这个空间" });
  assert.equal(await input.evaluate(node => node === document.activeElement), true);
  await input.dispatchEvent("compositionstart");
  await input.fill("海岸");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(await page.getByRole("listbox", { name: "搜索建议" }).count(), 0);
  await input.dispatchEvent("compositionend");
  const hit = page.getByRole("option", { name: /一段路/ });
  await hit.waitFor();
  assert.equal(await hit.locator("mark").textContent(), "海岸");
  assert.ok(calls.filter(item => item.searchParams.get("q") === "海岸").every(item => !item.searchParams.has("semantic")));
  await input.press("ArrowDown");
  await input.press("Enter");
  await page.locator(".wiki-text-document mark").first().waitFor();
  assert.equal(await page.locator(".wiki-text-document mark").first().textContent(), "海岸");
  await button(page, "返回").click();
  await editor(page).waitFor();
  await input.fill("白云");
  await page.getByRole("option", { name: /其他手记/ }).locator("mark").waitFor();
  await input.press("Enter");
  await title(page, "全部内容").waitFor();
  await button(page, "打开内容：其他手记").waitFor();
  assert.equal(await page.getByLabel("搜索内容", { exact: true }).inputValue(), "白云");
});

async function openReader(page, url) {
  await page.goto(url + "#wiki");
  await button(page, "视图").click();
  await button(page, "阅读视图").click();
  await page.keyboard.press("Escape");
  await page.locator(".reading-preview").waitFor();
}

async function selectText(locator, text, last = false) {
  await locator.evaluate((node, { text, last }) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const matches = [];
    while (walker.nextNode()) {
      const value = walker.currentNode.nodeValue;
      const start = last ? value.lastIndexOf(text) : value.indexOf(text);
      if (start >= 0) matches.push([walker.currentNode, start]);
    }
    const [leaf, start] = last ? matches.at(-1) : matches[0];
    getSelection().setBaseAndExtent(leaf, start, leaf, start + text.length);
  }, { text, last });
}

test("excerpt survives resize and a lost response, and returns to the second copy of a sentence in Markdown", options, async t => {
  const { page, api, create, url } = await setup(t);
  const sentence = "夜里有许多萤火虫";
  const body = "# 森林\n\n" + sentence + "\n\n" + "溪流 🌱\n\n".repeat(45) + sentence;
  const source = await create(body);
  await openReader(page, url);
  const article = page.locator(".reading-preview .workbench-markdown");
  await article.waitFor();
  await article.locator("p").last().scrollIntoViewIfNeeded();
  await selectText(article, sentence, true);
  await page.keyboard.press("Control+Shift+e");
  const dialog = page.getByRole("dialog", { name: "摘录为笔记" });
  await dialog.waitFor();
  assert.equal(await dialog.locator("blockquote").textContent(), sentence);
  const idea = dialog.getByRole("textbox", { name: "我的想法" });
  await idea.fill("沿溪散步");
  await page.waitForFunction(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await page.setViewportSize({ width: 320, height: 650 });
  await page.locator(".reading-preview").waitFor({ state: "hidden" });
  assert.equal(await idea.inputValue(), "沿溪散步");
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await page.keyboard.press("Escape");
  await button(page, "继续编辑").click();
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.locator(".reading-preview").waitFor();

  const keys = [];
  await page.route(/\/api\/relations(?:\?|$)/, async route => {
    keys.push(route.request().postDataJSON().requestKey);
    if (keys.length > 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    await route.fulfill({ status: 502, json: { error: "响应丢失" } });
  });
  await idea.press("Control+s");
  await dialog.getByText("响应丢失").waitFor();
  assert.equal((await api("elements")).pagination.total, 2);
  await button(dialog, "保存摘录").click();
  await button(page, "查看摘录").waitFor();
  await page.locator(".reading-index").filter({ hasText: "2 / 2" }).waitFor();
  assert.equal(await page.locator(".reading-row[aria-current]").getAttribute("aria-label"), "预览内容：森林");
  assert.ok(await page.locator(".reading-body").evaluate(node => node.scrollTop > 300));
  assert.ok(keys[0] && keys.length === 2 && keys[0] === keys[1]);
  const data = await api("elements");
  assert.equal(data.pagination.total, 2);
  const saved = data.elements.find(item => item.id !== source.id);
  assert.equal(saved.body, "沿溪散步\n\n> " + sentence);
  assert.equal(saved.excerptSource.id, source.id);
  await button(page, "查看摘录").click();
  await page.locator(".wiki-detail blockquote").waitFor();
  await page.setViewportSize({ width: 320, height: 650 });
  const locate = button(page, "定位摘录原文");
  await locate.waitFor();
  assert.ok((await locate.boundingBox()).y < 450);
  await locate.click();
  const mark = page.locator(".wiki-detail mark.wiki-match");
  await mark.waitFor();
  assert.equal(await mark.textContent(), sentence);
  assert.equal(await mark.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node.closest("pre"));
    range.setEndBefore(node);
    return range.toString().length;
  }), body.lastIndexOf(sentence));
  await page.waitForFunction(() => {
    const box = document.querySelector(".wiki-detail mark.wiki-match").getBoundingClientRect();
    return box.top >= document.querySelector(".wiki-detail .wiki-reader-tools").getBoundingClientRect().bottom && box.bottom < innerHeight;
  });
  await button(page, "取消摘录高亮").click();
  await mark.waitFor({ state: "hidden" });
  await button(page, "返回").click();
  await locate.waitFor();
});

test("source mode selects the exact repeated offset and refuses a stale excerpt without losing the thought", options, async t => {
  const { page, create, url, api } = await setup(t);
  const sentence = "这里是原文。";
  const source = await create("简短的标题\n\n🌱 " + sentence + " 前一句 " + sentence);
  await page.goto(url + "#wiki");
  await page.getByRole("button", { name: /^打开内容：简短的标题/ }).click();
  const raw = page.locator(".wiki-detail .wiki-text-document pre");
  await raw.waitFor();
  await selectText(raw, sentence, true);
  await button(page, "摘录").click();
  await button(page, "保存摘录").click();
  await button(page, "查看摘录").click();
  await button(page, "定位摘录原文").click();
  await raw.locator("mark").waitFor();
  assert.ok(await raw.locator("mark").evaluate(node => node === node.parentElement.lastChild));
  await button(page, "取消摘录高亮").click();
  await selectText(raw, sentence);
  await button(page, "摘录").click();
  const idea = page.getByRole("textbox", { name: "我的想法" });
  await idea.fill("还没有保存的想法");
  const response = await fetch(new URL("api/elements/" + source.id + "?spaceId=1", url),
    { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "更新后的文字" }) });
  assert.equal(response.status, 200);
  await button(page, "保存摘录").click();
  await page.getByText(/原文已更改/).waitFor();
  assert.equal(await idea.inputValue(), "还没有保存的想法");
  assert.equal((await api("elements")).pagination.total, 2);
  await button(page, "关闭摘录").click();
  await button(page, "放弃摘录").click();
  await button(page, "返回").click();
  await button(page, "定位摘录原文").click();
  await page.getByText("原文已变更，无法定位").waitFor();
  assert.equal(await raw.locator("mark").count(), 0);
});

test("large reading lists page forward with a bounded DOM, retain the active document after edits and work on narrow screens", options, async t => {
  const { page, create, url, restart } = await setup(t);
  for (let index = 1; index <= 122; index++) await create("书页 " + index + "\n\n" + "一段文字。\n".repeat(90));
  await openReader(page, url);
  const rows = page.locator(".reading-row");
  const active = page.locator(".reading-row[aria-current=true]");
  const doc = page.locator(".reading-body");
  const reading = page.locator(".reading-scroll");
  const heading = page.locator(".reading-body .wiki-note-lead");
  await page.keyboard.press("Control+k");
  await page.getByLabel("搜索内容", { exact: true }).press("ArrowDown");
  assert.ok(await active.evaluate(node => document.activeElement === node));
  // Switching from the grid may already have prefetched the second page.
  // Exercise both boundaries independently of how many rows are buffered.
  await active.press("End");
  await page.waitForFunction(() => document.querySelector(".reading-scroll ul").offsetHeight > 36 * 80);
  await reading.evaluate(node => { node.scrollTop = 33 * 80; });
  await page.locator('[data-reader-index="35"]').click();
  await active.press("ArrowDown");
  await heading.filter({ hasText: "书页 86" }).waitFor();
  assert.ok(await active.evaluate(node => document.activeElement === node));
  await active.press("End");
  await page.waitForFunction(() => document.querySelector(".reading-scroll ul").offsetHeight > 72 * 80);
  await reading.evaluate(node => { node.scrollTop = 69 * 80; });
  await page.locator('[data-reader-index="71"]').click();
  await active.press("ArrowDown");
  await heading.filter({ hasText: "书页 50" }).waitFor();
  assert.ok(await rows.count() < 30);
  await doc.evaluate(node => { node.scrollTop = 489; });
  await active.press("Enter");
  await page.locator(".wiki-detail").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.classList.contains("reading-row"));
  assert.equal(await doc.evaluate(node => node.scrollTop), 489);
  assert.ok(await reading.evaluate(node => node.scrollTop > 4400));
  await button(page, "文字").click();
  await title(page, "文字").waitFor();
  await button(page, "全部内容").click();
  await heading.filter({ hasText: "书页 50" }).waitFor();
  assert.equal(await doc.evaluate(node => node.scrollTop), 489);
  await button(page, "编辑文字").click();
  const input = page.getByRole("dialog").getByRole("textbox", { name: "文字", exact: true });
  await input.fill("校对完成\n\n" + "一段文字。\n".repeat(90));
  await input.press("Control+s");
  await heading.filter({ hasText: "校对完成" }).waitFor();
  assert.equal(await reading.evaluate(node => node.scrollTop), 0);
  assert.equal(await doc.evaluate(node => node.scrollTop), 489);
  assert.equal(await active.getAttribute("aria-label"), "预览内容：校对完成");
  const next = await restart();
  await page.goto(next + "#wiki");
  await heading.filter({ hasText: "校对完成" }).waitFor();
  await page.setViewportSize({ width: 320, height: 630 });
  await page.locator(".reading-preview").waitFor({ state: "hidden" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button(page, "打开内容：校对完成").click();
  await page.locator(".wiki-detail").waitFor();
  await button(page, "返回").click();
  await page.waitForFunction(() => document.activeElement?.classList.contains("reading-row"));
});

test("the material filter stays in the selected space while the view preference follows the app", options, async t => {
  const { page, api, create, url } = await setup(t);
  await create("未分类文字");
  const other = await api("spaces", { name: "新空间" });
  await api("elements?spaceId=" + other.id, { body: "另一份笔记" });
  await openReader(page, url);
  const materialOnly = page.getByRole("checkbox", { name: "仅看资料" });
  await materialOnly.check();
  await title(page, "没有找到相关内容").waitFor();
  await changeSpace(page, "新空间");
  await button(page, "预览内容：另一份笔记").waitFor();
  assert.equal(await materialOnly.isChecked(), false);
  await changeSpace(page, "默认");
  assert.equal(await materialOnly.isChecked(), true);
  await materialOnly.uncheck();
  await button(page, "预览内容：未分类文字").waitFor();
});

test("saving the current library filter captures the toolbar material checkbox and restores it on use", options, async t => {
  const { page, api, create, url } = await setup(t);
  await api("elements", { body: "摄影参考", material: true });
  await create("普通笔记");
  await page.goto(url + "#wiki");
  const materialOnly = page.getByRole("group", { name: "筛选与视图" }).getByRole("checkbox", { name: "仅看资料" });
  await materialOnly.check();
  await page.getByText("1 条内容", { exact: true }).waitFor();
  await button(page, "常用筛选").click();
  const dialog = page.getByRole("dialog", { name: "保存常用筛选" });
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("checkbox", { name: "仅看资料" }).count(), 0);
  await dialog.getByLabel("筛选名称").fill("参考资料");
  await button(dialog, "保存筛选").click();
  await page.locator(".wiki-saved-filters[data-active=true]").waitFor();
  await materialOnly.uncheck();
  await button(page, "打开内容：普通笔记").waitFor();
  await button(page, "常用筛选").click();
  await button(page, "应用筛选：参考资料").click();
  await page.getByText("1 条内容", { exact: true }).waitFor();
  assert.equal(await materialOnly.isChecked(), true);
  await button(page, "打开内容：摄影参考").waitFor();
});

test("concurrent desk windows can combine both drafts explicitly without creating an element", options, async t => {
  const { page, newPage, api, url } = await setup(t);
  const other = await newPage();
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let held = false;
  await page.route(/\/api\/desk\/draft\?/, async route => {
    if (!held && route.request().method() === "PUT") {
      held = true;
      started.resolve();
      await release.promise;
    }
    await route.continue();
  });
  await page.goto(url);
  await other.goto(url);
  const ready = p => p.waitForFunction(() => document.querySelector("#quick-note")?.readOnly === false);
  await Promise.all([ready(page), ready(other)]);
  await editor(page).fill("当前窗口的文字");
  await editor(page).blur();
  try {
    await started.promise;
    await editor(other).fill("另一窗口的文字");
    await other.getByText("草稿已暂存到本机").waitFor();
  } finally { release.resolve(); }
  const combine = button(page, "合并两份");
  await combine.waitFor();
  await page.setViewportSize({ width: 320, height: 640 });
  assert.equal(await editor(page).inputValue(), "当前窗口的文字");
  await combine.click();
  const expected = "另一窗口的文字\n\n当前窗口的文字";
  assert.equal(await page.locator(".desk-merged-preview").textContent(), expected);
  await button(page, "合并草稿").click();
  await page.getByText("草稿已暂存到本机").waitFor();
  assert.equal(await editor(page).inputValue(), expected);
  assert.equal((await api("desk/draft?spaceId=1")).body, expected);
  assert.equal((await api("elements")).pagination.total, 0);
  await other.reload();
  await other.waitForFunction(value => document.querySelector("#quick-note")?.value === value, expected);
});

test("a saved library filter is live, editable from the desk, and removable without touching its results", options, async t => {
  const { page, create, url, api } = await setup(t);
  await create("海边的第一天");
  await create("山里的第二天");
  await page.goto(url + "#wiki");
  await page.getByLabel("搜索内容", { exact: true }).fill("海边");
  await page.getByText("1 条内容", { exact: true }).waitFor();
  await button(page, "常用筛选").click();
  await title(page, "保存常用筛选").waitFor();
  await page.getByLabel("筛选名称").fill("海边日记");
  await button(page, "保存筛选").click();
  await page.locator(".wiki-saved-filters[data-active=true]").waitFor();
  await create("傍晚的海边");
  await home(page).click();
  await button(page, "应用筛选：海边日记").click();
  await title(page, "全部内容").waitFor();
  await page.getByText("2 条内容", { exact: true }).waitFor();
  await button(page, "打开内容：傍晚的海边").waitFor();
  await home(page).click();
  await button(page, "编辑筛选：海边日记").click();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByLabel("筛选名称").fill("山中日记");
  await page.getByLabel("关键词", { exact: true }).fill("山里");
  await button(page, "保存筛选").click();
  await button(page, "应用筛选：山中日记").click();
  await title(page, "全部内容").waitFor();
  await button(page, "打开内容：山里的第二天").waitFor();
  assert.equal(await page.getByLabel("搜索内容", { exact: true }).inputValue(), "山里");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button(page, "常用筛选").click();
  await button(page, "编辑筛选：山中日记").click();
  await button(page, "移除").click();
  await button(page, "移除筛选").click();
  await page.getByText("已移除筛选，原内容仍在库中", { exact: true }).waitFor();
  assert.equal((await api("desk/shortcuts?spaceId=1")).filters.length, 0);
  assert.equal((await api("elements")).pagination.total, 3);
});

test("pins are live across the library and desk, preserve the list query, and return to the correct opener", options, async t => {
  const { page, url, create, api } = await setup(t);
  for (let i = 0; i < 11; ++i) await create("资料卡 " + i);
  await page.goto(url + "#wiki");
  const librarySearch = page.getByLabel("搜索内容", { exact: true });
  await librarySearch.fill("资料卡 3");
  await page.getByText("1 条内容", { exact: true }).waitFor();
  await button(page, "打开内容：资料卡 3").click({ button: "right" });
  await page.getByRole("menuitem", { name: "固定到书桌" }).click();
  await page.getByText("已固定到书桌", { exact: true }).waitFor();
  await home(page).click();
  await title(page, "已固定").waitFor();
  const pins = page.getByRole("region", { name: "已固定" });
  await button(pins, "打开内容：资料卡 3").waitFor();
  await button(page, "固定到书桌：资料卡 9").click();
  await button(pins, "打开内容：资料卡 9").waitFor();
  await button(page, "固定到书桌：资料卡 8").click();
  await button(pins, "打开内容：资料卡 8").waitFor();
  await page.setViewportSize({ width: 390, height: 710 });
  await button(page, "查看全部 3 项").click();
  const opener = button(pins, "打开内容：资料卡 3");
  await opener.evaluate(node => node.scrollIntoView({ block: "center" }));
  const top = await page.evaluate(() => scrollY);
  await opener.click();
  await page.locator(".wiki-detail").waitFor();
  await button(page, "返回").click();
  await opener.waitFor();
  await page.waitForFunction(() => document.activeElement?.classList.contains("desk-item-open"));
  assert.equal(await opener.evaluate(node => node === document.activeElement), true);
  assert.ok(Math.abs(await page.evaluate(() => scrollY) - top) < 5);
  await page.setViewportSize({ width: 1280, height: 800 });
  await button(pins, "打开内容：资料卡 8").click();
  await page.getByLabel("更多内容操作").click();
  await button(page, "取消书桌固定").click();
  await page.getByText("已取消固定", { exact: true }).waitFor();
  await page.goBack();
  await title(page, "我的书桌").waitFor();
  await button(page, "固定到书桌：资料卡 8").waitFor();
  await button(page, "全部内容").click();
  await title(page, "全部内容").waitFor();
  assert.equal(await librarySearch.inputValue(), "资料卡 3");
  assert.equal((await api("desk/shortcuts?spaceId=1")).pinIds.length, 2);
});

test("a stale desk card never renders the content of a moved note", options, async t => {
  const { page, url, create, api } = await setup(t);
  const note = await create("即将移到新空间");
  const space = await api("spaces", { name: "目的地" });
  await page.goto(url);
  const open = button(page, "打开内容：即将移到新空间");
  await open.waitFor();
  await api("elements/move?spaceId=1", { ids: [note.id], targetSpaceId: space.id });
  await open.click();
  await page.getByText("这份内容已移出当前空间，请返回书桌。").waitFor();
  assert.equal(await page.locator(".wiki-detail .wiki-text-document").count(), 0);
  await button(page, "返回").click();
  await title(page, "我的书桌").waitFor();
  await open.waitFor({ state: "hidden" });
});

test("a second writer never erases the editor draft, and review does not bypass another change", options, async t => {
  const { page, url, create, api } = await setup(t);
  const prefix = "协同编辑\n\n" + "这是很长的内容。\n".repeat(170);
  const original = await create(prefix + "编辑前");
  const endpoint = "elements/" + original.id + "?spaceId=1";
  const rewrite = async content => {
    const response = await fetch(new URL("api/" + endpoint, url),
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(content) });
    assert.equal(response.status, 200);
  };
  await page.goto(url + "#wiki");
  await page.getByRole("button", { name: /^打开内容：协同编辑/ }).click();
  await button(page, "编辑").click();
  const editor = page.getByRole("dialog", { name: "编辑内容" });
  const input = editor.getByRole("textbox", { name: "文字", exact: true });
  const mine = prefix + "我的版本";
  await input.fill(mine);
  await editor.getByLabel("标签", { exact: true }).fill("蓝色");
  await rewrite({ body: prefix + "另一版本", tags: ["红色"] });
  await input.press("Control+s");
  const compare = page.getByRole("dialog", { name: "内容已在另一处修改" });
  await compare.waitFor();
  assert.equal(await button(compare, "带回编辑器").isDisabled(), true);
  await page.waitForFunction(() => document.querySelector(".edit-version pre")?.scrollTop > 200);
  assert.deepEqual(await compare.locator("mark").allTextContents(), ["我的", "另一"]);
  await button(compare, "暂不处理").click();
  assert.equal(await input.inputValue(), mine);
  await input.press("Control+s");
  await button(compare, "保留我的正文").click();
  await page.setViewportSize({ width: 320, height: 640 });
  assert.ok(await compare.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await button(compare, "合并标签（2）").click();
  await button(compare, "带回编辑器").click();
  assert.equal((await api(endpoint)).body, prefix + "另一版本");
  assert.equal(await input.inputValue(), mine);
  await rewrite({ body: prefix + "第三次修改" });
  await input.press("Control+s");
  await button(compare, "使用库中正文").click();
  await button(compare, "带回编辑器").click();
  assert.equal(await input.inputValue(), prefix + "第三次修改");
  await input.press("Control+s");
  await editor.waitFor({ state: "hidden" });
  const saved = await api(endpoint);
  assert.deepEqual(new Set(saved.tags), new Set(["红色", "蓝色"]));
  assert.equal(saved.body, prefix + "第三次修改");
});

test("a text-only edit preserves concurrent tag changes and a deleted note keeps its unsaved input visible", options, async t => {
  const { page, url, create, api } = await setup(t);
  const original = await create("独立编辑");
  const endpoint = "elements/" + original.id + "?spaceId=1";
  await page.goto(url + "#wiki");
  await button(page, "打开内容：独立编辑").click();
  await button(page, "编辑").click();
  const dialog = page.getByRole("dialog", { name: "编辑内容" });
  const text = dialog.getByRole("textbox", { name: "文字", exact: true });
  await text.fill("新的正文");
  await fetch(new URL("api/" + endpoint, url), { method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tags: ["并发修改"] }) });
  await text.press("Control+s");
  await dialog.waitFor({ state: "hidden" });
  await page.locator(".wiki-detail-tags").getByText("并发修改", { exact: true }).waitFor();
  assert.deepEqual((await api(endpoint)).tags, ["并发修改"]);
  await button(page, "编辑").click();
  await text.fill("输入的文字还在");
  await fetch(new URL("api/" + endpoint, url), { method: "DELETE" });
  await text.press("Control+s");
  await dialog.getByRole("alert").waitFor();
  assert.equal(await text.inputValue(), "输入的文字还在");
});

test("slow semantic search yields usable literal results and cannot replace the next query", options, async t => {
  const { page, url, create, calls } = await setup(t);
  await create("灯塔的早晨");
  await create("山顶的信");
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  await page.route(/\/api\/elements\?/, async route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("semantic") === "1" && ["灯塔", "远郊"].includes(params.get("q"))) await release.promise;
    await route.continue();
  });
  await page.goto(url + "#wiki");
  const input = page.getByLabel("搜索内容", { exact: true });
  await input.fill("灯塔");
  await page.getByText("已显示本机结果，正在查找语义匹配…").waitFor();
  await button(page, "打开内容：灯塔的早晨").click();
  await page.locator(".wiki-detail").waitFor();
  await button(page, "返回").click();
  await input.fill("远郊");
  await page.getByText("本机没有直接匹配，正在查找语义匹配…").waitFor();
  assert.equal(await title(page, "没有找到相关内容").count(), 0);
  await input.fill("山顶");
  await page.getByText(/语义检索未启用/).waitFor();
  release.resolve();
  await button(page, "打开内容：山顶的信").waitFor();
  assert.equal(await button(page, "打开内容：灯塔的早晨").count(), 0);
  const modes = q => calls.filter(url => url.searchParams.get("q") === q).map(url => url.searchParams.get("semantic"));
  assert.deepEqual(modes("山顶"), ["1"]);
  assert.deepEqual(modes("远郊"), ["1", "local"]);
});

test("library local-only preference survives port changes and never re-enables a private query from another tab", options, async t => {
  const { page, url, calls, create, restart } = await setup(t);
  await create("闭门讨论");
  await page.setViewportSize({ width: 320, height: 630 });
  await page.goto(url + "#wiki");
  const search = page.getByLabel("搜索内容", { exact: true });
  const results = button(page, "打开内容：闭门讨论");
  await page.getByLabel("搜索方式，当前综合搜索").click();
  await button(page, "仅本机搜索").click();
  assert.ok(await search.evaluate(el => el === document.activeElement));
  await search.fill("闭门");
  await page.waitForResponse(res => new URL(res.url()).searchParams.get("q") === "闭门");
  await results.waitFor();
  const newUrl = await restart();
  await page.goto(newUrl + "#wiki");
  await page.getByLabel("搜索方式，当前仅本机").waitFor();
  await search.fill("讨论");
  await page.waitForResponse(res => new URL(res.url()).searchParams.get("q") === "讨论");
  const tab = await page.context().newPage();
  await tab.goto(newUrl + "#wiki");
  await tab.getByLabel("搜索方式，当前仅本机").click();
  await button(tab, "综合搜索").click();
  await tab.getByLabel("搜索方式，当前综合搜索").waitFor();
  await page.bringToFront();
  await page.getByLabel("搜索方式，当前仅本机").waitFor();
  await search.fill("闭门讨论");
  await page.waitForResponse(res => new URL(res.url()).searchParams.get("q") === "闭门讨论");
  await results.waitFor();
  const terms = calls.filter(url => url.pathname === "/api/elements" && url.searchParams.get("q"));
  assert.deepEqual(terms.map(url => url.searchParams.get("semantic")), ["local", "local", "local"]);
  await page.getByLabel("搜索方式，当前仅本机").click();
  await button(page, "综合搜索").click();
  await page.getByText(/语义检索未启用/).waitFor();
  assert.ok(calls.some(url => url.searchParams.get("q") === "闭门讨论" && url.searchParams.get("semantic") === "1"));
});

test("unsaved linked text is protected across selection, dismissal and native close", options, async t => {
  const { page, url, create, api } = await setup(t);
  await create("起始内容");
  await create("另一条内容");
  await page.goto(url + "#wiki");
  await button(page, "打开内容：起始内容").click();
  await button(page, "添加关联").click();
  const picker = page.getByRole("dialog", { name: "添加关联", exact: true });
  const nativeCloseAllowed = () => page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await button(picker, "新建文字").click();
  const input = picker.getByLabel("文字", { exact: true });
  const draft = "还在使用的草稿";
  await input.fill(draft);
  await input.evaluate(textarea => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "字".repeat(12001));
    textarea.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await picker.getByText(/粘贴后会超出/).waitFor();
  assert.equal(await input.inputValue(), draft);
  assert.equal(await nativeCloseAllowed(), false);
  await button(picker, "选择已有内容").click();
  await button(picker, "选择：另一条内容").click();
  await button(picker, "关联这 1 项内容").click();
  await button(page, "继续编辑").click();
  assert.equal(await input.inputValue(), draft);
  await button(picker, "关闭关联选择").click();
  await button(page, "放弃文字").click();
  await picker.waitFor({ state: "hidden" });
  await page.waitForFunction(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  assert.equal((await api("elements")).pagination.total, 2);
});

test("downloads exact UTF-8 source, selected notes or the whole space only on explicit request", options, async t => {
  const { page, url, calls, create } = await setup(t);
  const source = "# 收集记录\n\n  暖光与海风 🚩  \n";
  const first = await create(source, ["往日"]);
  const next = await create("不同主题");
  await page.goto(url + "#wiki");
  const download = async name => {
    const saved = page.waitForEvent("download");
    await button(page, name).click();
    const file = await saved;
    assert.equal(await file.failure(), null);
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  await page.getByRole("button", { name: /^打开内容：.*收集记录/ }).click();
  await page.getByLabel("更多内容操作", { exact: true }).click();
  const md = await download("下载原文 Markdown");
  assert.equal(md.name, first.id + "-收集记录.md");
  assert.equal(md.bytes.toString(), source);
  await button(page, "返回").click();
  await page.setViewportSize({ width: 320, height: 650 });
  await page.getByLabel("搜索内容", { exact: true }).fill("收集");
  await page.getByText("1 条内容", { exact: true }).waitFor();
  await page.getByLabel("更多操作", { exact: true }).click();
  await button(page, "批量管理").click();
  await button(page, "全选已加载内容").click();
  await button(page, "导出笔记").click();
  const panel = page.getByRole("dialog", { name: "导出选中笔记" });
  await panel.getByText("1 篇笔记", { exact: true }).waitFor();
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  assert.equal(calls.filter(item => item.pathname.includes("note-export")).length, 0);
  const selected = unzip((await download("下载 ZIP")).bytes);
  assert.equal(selected.size, 3);
  assert.equal(selected.get("notes/" + md.name), source);
  assert.deepEqual(JSON.parse(selected.get("manifest.json")).notes.map(note => note.id), [first.id]);
  await button(page, "完成").click();
  await button(page, "退出管理").click();
  await page.getByLabel("更多操作", { exact: true }).click();
  await button(page, "导出空间笔记").click();
  await page.getByText("2 篇笔记", { exact: true }).waitFor();
  await create("清单生成后新增的笔记");
  const all = unzip((await download("下载 ZIP")).bytes);
  assert.deepEqual(JSON.parse(all.get("manifest.json")).notes.map(note => note.id), [first.id, next.id]);
  assert.equal(all.size, 4);
  await button(page, "完成").click();
  assert.equal(await page.getByLabel("搜索内容", { exact: true }).inputValue(), "收集");
});

test("multi-volume note export retries a bad response and keeps each part independent on mobile", options, async t => {
  const { page, url, create } = await setup(t);
  const a = await create("最后一包");
  const first = Array.from({ length: 1000 }, (_, i) => i + 10000);
  const posts = [];
  await page.route(/\/api\/elements\/note-export\?/, async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { ids: [...first, a.id] } });
    posts.push(route.request().postDataJSON().ids);
    if (posts.length === 1) return route.fulfill({ status: 200, contentType: "text/html", body: "<i>not a file</i>" });
    return route.continue();
  });
  await page.setViewportSize({ width: 320, height: 590 });
  await page.goto(url + "#wiki");
  await page.getByLabel("更多操作", { exact: true }).click();
  await button(page, "导出空间笔记").click();
  const panel = page.getByRole("dialog", { name: "导出空间笔记" });
  const downloads = [];
  page.on("download", file => downloads.push(file));
  await button(page, "下载第 1 包").click();
  await panel.getByText("未收到预期的文件，请重新下载").waitFor();
  assert.deepEqual(posts[0], first);
  assert.equal(downloads.length, 0);
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await panel.locator("select").selectOption("1");
  const next = page.waitForEvent("download");
  await button(page, "下载第 2 包").click();
  assert.match((await next).suggestedFilename(), /-2-of-2\.zip$/);
  assert.deepEqual(posts[1], [a.id]);
  assert.equal(downloads.length, 1);
  await button(page, "完成").click();
  await panel.waitFor({ state: "hidden" });
});
