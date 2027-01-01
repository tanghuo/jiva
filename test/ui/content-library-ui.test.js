import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "../helpers/authenticatedServer.js";
import { resolveBrowserPath } from "../resolveBrowserPath.js";
import sharp from "sharp";
import { createServer, fetch } from "../helpers/authenticatedServer.js";

const browserPath = resolveBrowserPath();
const options = { timeout: 60000, skip: !browserPath && "Browser required" };

async function setup(t, pageOptions = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "wiki-content-ui-"));
  const app = await createServer({ port: 0, dataDir });
  let browser;
  t.after(async () => {
    await browser?.close(); await app.close();
    assert.equal(path.dirname(dataDir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dataDir).startsWith("wiki-content-ui-"));
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, ...pageOptions });
  page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const api = async (route, body, method = body === undefined ? "GET" : "POST") => {
    const response = await fetch(new URL(`api/${route}`, app.url), {
      method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json(); assert.equal(response.ok, true, JSON.stringify(result)); return result;
  };
  return { app, page, api };
}

test("tag confirmation and direct submission both retain the entered alias when its rule is removed", options, async (t) => {
  const { app, page, api } = await setup(t);
  await api("elements", { body: "主标签已有内容", tags: ["主标签"] });
  const alias = await api("vocabulary/aliases", { kind: "tag", alias: { name: "原始标签" }, canonical: { name: "主标签" } });
  const elements = [];
  for (const body of ["回车确认标签", "直接提交标签"]) elements.push(await api("elements", { body }));
  await page.goto(`${app.url}#wiki`);
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    await page.getByRole("button", { name: `打开内容：${element.body}`, exact: true }).click();
    await page.getByRole("button", { name: "添加标签", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "编辑标签", exact: true });
    await page.waitForFunction(() => [...document.querySelectorAll("dialog datalist option")].some((option) => option.value === "原始标签"));
    await editor.getByLabel("标签", { exact: true }).fill("原始标签");
    if (!index) {
      await editor.getByLabel("标签", { exact: true }).press("Enter");
      await editor.getByRole("button", { name: "移除标签：原始标签", exact: true }).waitFor();
    }
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.deepEqual((await api(`elements/${element.id}`)).tags, ["主标签"]);
    await page.getByRole("button", { name: "返回", exact: true }).click();
  }
  await api(`vocabulary/aliases/tag/${alias.id}`, undefined, "DELETE");
  for (const element of elements) assert.deepEqual((await api(`elements/${element.id}`)).tags, ["原始标签"]);
});

test("the editor saves body changes with over-limit historical tags and allows reducing them", options, async (t) => {
  const { app, page, api } = await setup(t);
  const element = await api("elements", { body: "超限标签正文", tags: ["A", "B"] });
  const alias = await api("vocabulary/aliases", { kind: "tag", alias: { name: "A" }, canonical: { name: "B" } });
  await api(`elements/${element.id}`, { tags: ["B", ...Array.from({ length: 29 }, (_,i) => `T${i}`)] }, "PATCH");
  await api(`vocabulary/aliases/tag/${alias.id}`, undefined, "DELETE");
  await page.goto(`${app.url}#wiki`);
  await page.getByRole("button", { name: "打开内容：超限标签正文", exact: true }).click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑内容", exact: true });
  await editor.getByText(/当前有 31 个历史标签/).waitFor();
  await editor.getByRole("textbox", { name: "文字", exact: true }).fill("正文修改成功");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  const updated = await api(`elements/${element.id}`);
  assert.equal(updated.body, "正文修改成功"); assert.equal(updated.tags.length, 31);
  await page.getByRole("button", { name: "编辑标签", exact: true }).click();
  const tags = page.getByRole("dialog", { name: "编辑标签", exact: true });
  await tags.getByRole("button", { name: "移除标签：A", exact: true }).click();
  await tags.getByRole("button", { name: "保存", exact: true }).click();
  await tags.waitFor({ state: "hidden" });
  assert.equal((await api(`elements/${element.id}`)).tags.length, 30);
});

test("trash cards distinguish same-name images with loaded previews and visible deletion metadata", options, async (t) => {
  const { app, page, api } = await setup(t);
  const images = [];
  for (const background of ["red", "blue"]) {
    const bytes = await sharp({ create: { width: 80, height: 120, channels: 3, background } }).png().toBuffer();
    const image = await (await fetch(new URL("api/images", app.url), { method: "POST", headers: { "x-file-name": "same.png" }, body: bytes })).json();
    images.push(image); await api(`elements/${image.id}`, undefined, "DELETE");
  }
  await page.goto(`${app.url}#wiki`);
  await page.getByRole("complementary", { name: "内容导航" }).getByRole("button", { name: "回收站", exact: true }).click();
  await page.getByText("2 条内容", { exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll(".wiki-card.is-trashed img")].filter((image) => image.complete && image.naturalWidth > 0).length === 2);
  for (const image of images) {
    const card = page.locator(`[data-element-id="${image.id}"]`);
    await card.getByText("same.png", { exact: true }).waitFor();
    assert.match(await card.locator("time").innerText(), /删除于/);
    assert.match(await card.locator("img").getAttribute("src"), /scope=trash/);
    assert.equal(await card.getByRole("button", { name: "打开内容：same.png", exact: true }).isDisabled(), true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.locator(`[data-element-id="${images[0].id}"]`).getByRole("button", { name: "恢复内容", exact: true }).click();
  await page.getByText("1 条内容", { exact: true }).waitFor();
  assert.deepEqual((await api("elements?scope=trash")).elements.map((element) => element.id), [images[1].id]);
  await page.getByLabel("更多操作", { exact: true }).click();
  await page.getByRole("button", { name: "批量管理", exact: true }).click();
  await page.getByRole("button", { name: "全选已加载内容" }).click();
  await page.getByRole("button", { name: "恢复选中项" }).click();
  await page.getByRole("heading", { name: "回收站是空的" }).waitFor();
  await page.getByRole("status").filter({ hasText: "已选 0 项" }).waitFor();
  assert.equal((await api("elements?scope=trash")).elements.length, 0);
});

test("search keeps the query across types and jumps between literal matches in long notes", options, async t => {
  const { app, page, api } = await setup(t);
  const q = "A%_.*[x]";
  await api("elements", { body: "隐藏标签的笔记", tags: ["旅行", "照片", q] });
  for (const title of ["甲", "乙"]) {
    await api("elements", { body: title + "\n" + "山水环绕\n".repeat(145) + q + "\n" + "行走\n".repeat(120) + q.toLowerCase() + "\n" + "返回\n".repeat(18) });
  }
  await page.goto(app.url + "#wiki");
  const button = name => page.getByRole("button", { name, exact: true });
  const search = page.getByLabel("搜索内容", { exact: true });
  await search.fill(q);
  await page.locator(".wiki-card-tags mark").waitFor();
  assert.equal(await page.locator(".wiki-card-tags mark").textContent(), q);
  await button("快速筛选：文字").click();
  assert.equal(await search.inputValue(), q);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".wiki-card").filter({ hasText: "乙" }).locator(".wiki-card-open").click();
  const inView = async text => {
    await page.waitForFunction(expected => {
      const hit = document.querySelector(".wiki-text-document mark");
      const bar = document.querySelector(".wiki-reader-tools");
      const header = document.querySelector(".wiki-detail-bar");
      if (!hit || hit.textContent !== expected || !bar || !header) return false;
      const box = hit.getBoundingClientRect(), tools = bar.getBoundingClientRect();
      return box.top >= tools.bottom && box.bottom <= innerHeight && tools.top >= header.getBoundingClientRect().bottom - 1;
    }, text);
  };
  await inView(q);
  await button("下一处匹配").click();
  await inView(q.toLowerCase());
  await button("下一处匹配").click();
  await inView(q);
  await page.keyboard.press("ArrowRight");
  await page.locator(".wiki-detail-bar h1").filter({ hasText: "甲" }).waitFor();
  await inView(q);
  await button("返回").click();
  assert.equal(await search.inputValue(), q);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("untagged filter and batch tagging keep the existing tags and work on narrow phones", options, async t => {
  const { app, page, api } = await setup(t, { hasTouch: true, isMobile: true, viewport: { width: 320, height: 650 } });
  const old = await api("elements", { body: "已整理", tags: ["书单"] });
  const items = [await api("elements", { body: "笔记一" }), await api("elements", { body: "笔记二" })];
  await page.goto(app.url + "#wiki");
  const button = name => page.getByRole("button", { name, exact: true });
  const more = page.locator(".wiki-card-more").first();
  await more.waitFor();
  assert.equal(await more.evaluate(node => getComputedStyle(node).opacity), "1", "touch users have a visible alternative to right-click");
  await more.tap();
  await page.getByRole("menuitem", { name: "编辑文字" }).tap();
  const editor = page.getByRole("dialog", { name: "编辑内容" });
  assert.equal(await editor.getByLabel("文字", { exact: true }).inputValue(), "笔记二");
  await editor.getByRole("button", { name: "取消", exact: true }).tap();
  await button("按标签筛选").tap();
  await button("未加标签").tap();
  await page.getByText("2 条内容", { exact: true }).waitFor();
  await page.getByLabel("更多操作", { exact: true }).tap();
  await button("批量管理").tap();
  await button("全选已加载内容").tap();
  await page.getByText("已选 2 项", { exact: true }).waitFor();
  await button("批量加标签").tap();
  const input = page.getByLabel("要添加的标签", { exact: true });
  await input.fill("阅读");
  await input.press("Enter");
  await input.fill("参考");
  await button("添加到 2 项").tap();
  await page.getByText("没有未加标签的内容", { exact: true }).waitFor();
  for (const { id } of items) assert.deepEqual((await api("elements/" + id)).tags.sort(), ["参考", "阅读"].sort());
  assert.deepEqual((await api("elements/" + old.id)).tags, ["书单"]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("取消未加标签筛选").tap();
  await page.getByText("3 条内容", { exact: true }).waitFor();
});

test("keyboard note capture and quick editing share a local Markdown preview and preserve exact source", options, async t => {
  const { app, page, api } = await setup(t);
  const calls = [];
  await page.route("https://external.example/**", route => { calls.push(route.request().url()); return route.abort(); });
  await page.goto(app.url + "#wiki");
  await page.getByText("这个空间还没有内容", { exact: true }).waitFor();
  await page.keyboard.press("n");
  const source = "# 新的观察\n\n**重点**\n\n![不加载](https://external.example/private.png)";
  const dialog = page.getByRole("dialog", { name: "添加内容" });
  const field = dialog.getByLabel("文字", { exact: true });
  await field.fill(source);
  await dialog.getByText("预览", { exact: true }).click();
  await dialog.getByRole("heading", { name: "新的观察" }).waitFor();
  await page.keyboard.press("Control+s");
  await page.locator(".wiki-note-reading strong").waitFor();
  assert.equal(await page.locator(".wiki-detail-header h1").textContent(), "新的观察");
  await page.getByText("原文", { exact: true }).click();
  assert.equal(await page.locator(".wiki-text-document pre").textContent(), source);
  await page.getByRole("button", { name: "返回", exact: true }).click();
  const trigger = page.locator(".wiki-card-more");
  await trigger.focus();
  assert.equal(await page.getByRole("region", { name: "保存结果" }).count(), 0, "a note that opened after saving needs no extra receipt");
  await trigger.press("Enter");
  await page.getByRole("menu", { name: "内容菜单" }).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: "编辑文字" }).click();
  const edit = page.getByRole("dialog", { name: "编辑内容" });
  const updated = source + "\n\n新的结论";
  await edit.getByLabel("文字", { exact: true }).fill(updated);
  await edit.getByText("预览", { exact: true }).click();
  await edit.getByText("新的结论", { exact: true }).waitFor();
  await page.keyboard.press("Control+Enter");
  await edit.waitFor({ state: "hidden" });
  assert.deepEqual((await api("elements")).elements.map(item => item.body), [updated]);
  assert.deepEqual(calls, []);
});

test("mixed batch retry saves each successful item once and revalidates the library once per attempt", options, async t => {
  const { app, page, api } = await setup(t);
  await page.goto(app.url + "#wiki");
  await page.getByText("这个空间还没有内容", { exact: true }).waitFor();
  await page.getByRole("button", { name: "添加内容", exact: true }).click();
  const composer = page.getByRole("dialog", { name: "添加内容" });
  for (const body of ["甲", "乙", "丙"]) {
    if (body !== "甲") await composer.getByRole("button", { name: "添加文字", exact: true }).click();
    await composer.getByRole("textbox", { name: "文字", exact: true }).last().fill(body);
  }
  const requests = [];
  let fail = true;
  await page.route(/\/api\/elements(?:\?|$)/, async route => {
    const req = route.request();
    if (req.method() === "GET") requests.push("刷新");
    if (req.method() === "POST") {
      const body = req.postDataJSON().body;
      requests.push(body);
      if (fail && body === "乙") {
        fail = false;
        return route.fulfill({ status: 503, json: { error: "暂时无法保存" } });
      }
    }
    return route.continue();
  });
  await composer.getByRole("button", { name: /^保存(?:全部)?$/ }).click();
  await composer.getByText("1 项未保存，草稿已保留。").waitFor();
  await page.getByText("2 条内容", { exact: true }).waitFor();
  assert.deepEqual(requests, ["甲", "乙", "丙", "刷新"]);
  await composer.getByRole("button", { name: "重试未保存项" }).click();
  await composer.waitFor({ state: "hidden" });
  await page.getByText("3 条内容", { exact: true }).waitFor();
  assert.deepEqual(requests, ["甲", "乙", "丙", "刷新", "乙", "刷新"]);
  await page.setViewportSize({ width: 320, height: 650 });
  const results = page.getByRole("region", { name: "保存结果" });
  assert.equal(await results.getByText("已保存", { exact: true }).count(), 3);
  assert.ok(await results.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.ok(await results.getByText("已保存", { exact: true }).evaluateAll(nodes => nodes.every(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length === 1;
  })), "each success status fits on one line on a narrow phone");
  assert.deepEqual((await api("elements")).elements.map(item => item.body).sort(), ["甲", "乙", "丙"].sort());
});

test("Chinese input commits one search and keyboard navigation reaches the first result", options, async t => {
  const { app, page, api } = await setup(t);
  await api("elements", { body: "山间清晨" });
  await api("elements", { body: "海岸日落" });
  const searches = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/elements" && url.searchParams.get("q")) searches.push(url.searchParams.get("q"));
  });
  await page.goto(app.url + "#wiki");
  await page.getByText("2 条内容", { exact: true }).waitFor();
  await page.keyboard.press("Control+k");
  const input = page.getByLabel("搜索内容", { exact: true });
  await page.waitForFunction(() => document.activeElement?.ariaLabel === "搜索内容");
  const client = await page.context().newCDPSession(page);
  await client.send("Input.imeSetComposition", { text: "shan", selectionStart: 4, selectionEnd: 4 });
  assert.equal(await input.inputValue(), "shan");
  // Keep the candidate active for longer than the normal search debounce.
  await page.waitForTimeout(500);
  assert.deepEqual(searches, []);
  await client.send("Input.insertText", { text: "山" });
  await page.locator(".wiki-card mark").waitFor();
  assert.deepEqual(searches, ["山"]);
  await input.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), "打开内容：山间清晨");
  await page.keyboard.press("Enter");
  await page.locator(".wiki-text-document mark").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".wiki-card-open:focus").waitFor();
});

test("switching preview preserves the selection and oversized pastes leave the entire draft intact", options, async t => {
  const { page, app } = await setup(t);
  await page.goto(app.url + "#wiki");
  await page.getByRole("button", { name: "写笔记" }).click();
  const input = page.getByLabel("文字", { exact: true });
  const original = "日出之后继续记录光线";
  await input.fill(original);
  await input.evaluate(node => node.setSelectionRange(4, 6));
  await page.getByRole("button", { name: "预览", exact: true }).click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  assert.deepEqual(await input.evaluate(node => [node.selectionStart, node.selectionEnd, node === document.activeElement]), [4, 6, true]);
  assert.equal(await input.evaluate(node => {
    const data = new DataTransfer();
    data.setData("text/plain", "🌊".repeat(6000));
    return node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }), false);
  assert.equal(await input.inputValue(), original);
  await page.getByRole("alert").filter({ hasText: "请分段粘贴" }).waitFor();
  await page.keyboard.insertText("重新");
  assert.equal(await input.inputValue(), "日出之后重新记录光线");
  assert.equal(await page.getByRole("alert").count(), 0);
});

test("touch menus stay distinct from a bright photo and its tags in day and night modes", options, async t => {
  const { app, page } = await setup(t, { hasTouch: true, isMobile: true, viewport: { width: 320, height: 660 } });
  const bytes = await sharp({ create: { width: 340, height: 320, channels: 3, background: "#fff" } }).png().toBuffer();
  const upload = await fetch(new URL("api/images", app.url), {
    method: "POST", headers: {
      "x-file-name": "white.png",
      "x-image-tags": Buffer.from(JSON.stringify(["光线充足的白色建筑和远处的云", "摄影练习", "建筑"])).toString("base64"),
    }, body: bytes,
  });
  assert.equal(upload.ok, true);
  await page.goto(app.url + "#wiki");
  const trigger = page.locator(".wiki-card.is-image .wiki-card-more");
  await trigger.waitFor();
  for (const theme of ["paper", "light", "sage", "night"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.waitForFunction(() => {
      const button = document.querySelector(".wiki-card.is-image .wiki-card-more");
      const style = getComputedStyle(button);
      const bg = style.backgroundColor.match(/[\d.]+/g).map(Number);
      return style.color === "rgb(255, 255, 255)" && Math.max(...bg.slice(0, 3)) < 60 && (bg[3] ?? 1) >= 0.6;
    });
    const tag = await page.locator(".wiki-card-tags").boundingBox();
    const menu = await trigger.boundingBox();
    assert.ok(tag.x + tag.width <= menu.x);
  }
  await trigger.tap();
  await page.getByRole("menuitem", { name: "复制图片" }).waitFor();
});

test("a background refresh keeps the image description draft, selection and focus on the same item", options, async t => {
  const { app, page } = await setup(t);
  const bytes = await sharp({ create: { width: 240, height: 180, channels: 3, background: "#7290a2" } }).png().toBuffer();
  const image = await (await fetch(new URL("api/images", app.url), {
    method: "POST", headers: { "x-file-name": "sky.png" }, body: bytes,
  })).json();
  const detailPath = "/api/elements/" + image.id;
  let revision = 1, resume, failOnce = true;
  const delayed = new Promise(resolve => { resume = resolve; });
  await page.route("**/api/organization/revision*", route => route.fulfill({ json: { revision } }));
  await page.route("**/api/elements/*", async route => {
    if (new URL(route.request().url()).pathname === detailPath) {
      if (revision === 2 && failOnce) {
        failOnce = false;
        await delayed;
        return route.fulfill({ status: 503, json: { error: "暂时无法读取图片" } });
      }
      if (revision === 3) return route.fulfill({ status: 404, json: { error: "图片已移除" } });
    }
    await route.continue();
  });
  const initial = page.waitForResponse(response => new URL(response.url()).pathname === "/api/organization/revision");
  await page.goto(app.url + "#wiki");
  await initial;
  await page.getByRole("button", { name: "打开内容：sky.png", exact: true }).click();
  const section = page.getByRole("region", { name: "图片说明" });
  await section.getByRole("button", { name: "修改说明" }).click();
  const field = section.getByRole("textbox", { name: "图片说明内容" });
  const draft = "还没保存的蓝色天空";
  await field.fill(draft);
  await field.evaluate(node => node.setSelectionRange(2, 5));
  const sameDraft = async () => {
    assert.equal(await field.count(), 1, "refresh must not unmount the editor");
    assert.deepEqual(await field.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node === document.activeElement]), [draft, 2, 5, true]);
  };
  const reloading = page.waitForRequest(req => new URL(req.url()).pathname === detailPath);
  const reloaded = page.waitForResponse(res => new URL(res.url()).pathname === detailPath);
  revision = 2;
  await reloading;
  try { await sameDraft(); }
  finally { resume(); await reloaded; }
  const alert = page.getByRole("alert").filter({ hasText: "暂时无法读取图片" });
  await alert.waitFor();
  await sameDraft();
  const retry = page.waitForResponse(res => new URL(res.url()).pathname === detailPath && res.ok());
  await alert.getByRole("button", { name: "重试" }).click();
  await retry;
  await alert.waitFor({ state: "hidden" });
  assert.equal(await field.inputValue(), draft);
  await section.getByRole("button", { name: "保存说明" }).click();
  await section.getByText(draft, { exact: true }).waitFor();
  revision = 3;
  await page.getByRole("alert").filter({ hasText: "图片已移除" }).waitFor();
  await section.waitFor({ state: "detached" });
  assert.equal(await page.getByText(draft, { exact: true }).count(), 0);
});
