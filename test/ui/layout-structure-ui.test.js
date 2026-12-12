import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { chromium, createServer, fetch } from "../helpers/authenticatedServer.js";
import { resolveBrowserPath } from "../resolveBrowserPath.js";

const browserPath = resolveBrowserPath();
const options = { timeout: 60000, skip: !browserPath && "Browser required" };

test("narrow library keeps its title and toolbar above the results and explains empty categories and filters", options, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "library-layout-ui-"));
  const app = await createServer({ port: 0, dataDir });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(async () => { await browser.close(); await app.close(); await rm(dataDir, { recursive: true, force: true, maxRetries: 3 }); });
  const response = await fetch(new URL("api/elements", app.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "视频为空时还可以浏览这条笔记" }) });
  assert.equal(response.status, 201);
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(10000);
  await page.goto(`${app.url}#wiki`);
  const card = page.locator(".wiki-card").first();
  await card.waitFor();
  const toolbar = page.getByRole("group", { name: "筛选与视图" });
  const searchBounds = await page.getByRole("textbox", { name: "搜索内容" }).boundingBox();
  const toolbarBounds = await toolbar.boundingBox();
  assert.ok(searchBounds.y + searchBounds.height <= toolbarBounds.y);
  assert.ok(toolbarBounds.y + toolbarBounds.height <= (await card.boundingBox()).y);
  const titleFits = await page.getByRole("heading", { name: "全部内容", exact: true }).evaluate(heading =>
    heading.scrollWidth <= heading.clientWidth && heading.clientHeight <= Math.ceil(parseFloat(getComputedStyle(heading).lineHeight)));
  assert.ok(titleFits, "the library title fits on one line at 320px");
  const view = toolbar.getByRole("button", { name: "视图", exact: true });
  assert.equal(await view.getAttribute("data-changed"), null);
  await view.click();
  await toolbar.getByRole("checkbox", { name: "仅看资料" }).check();
  assert.equal(await view.getAttribute("data-changed"), "true");
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "没有找到相关内容" }).waitFor();
  await page.getByRole("button", { name: "清空筛选" }).click();
  await card.waitFor();
  const search = page.getByRole("textbox", { name: "搜索内容" });
  await search.fill("没有这条笔记");
  await page.getByRole("button", { name: "清除搜索词" }).click();
  assert.equal(await search.inputValue(), "");
  assert.ok(await search.evaluate(input => input === document.activeElement));
  await toolbar.getByRole("button", { name: "快速筛选：视频" }).click();
  await page.getByRole("heading", { name: "暂无视频" }).waitFor();
  await page.getByRole("button", { name: "查看全部内容" }).click();
  await card.waitFor();
  await page.getByRole("button", { name: "更多工具" }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  await settings.getByRole("combobox", { name: "设置分类" }).selectOption("sharing");
  await settings.locator("#settings-sharing summary").click();
  const port = settings.getByLabel("访问端口", { exact: true });
  await port.fill("8877");
  await page.route("**/api/lan-sharing", route => route.request().method() === "PUT"
    ? route.fulfill({ status: 400, json: { error: "端口暂不可用" } }) : route.continue());
  const closeWithSave = async () => {
    await settings.getByRole("button", { name: "关闭设置" }).click();
    await page.getByRole("dialog", { name: "未保存的设置" }).getByRole("button", { name: "保存改动" }).click();
  };
  await closeWithSave();
  await settings.getByRole("alert").filter({ hasText: "端口暂不可用" }).waitFor();
  assert.equal(await port.inputValue(), "8877");
  await page.unroute("**/api/lan-sharing");
  await closeWithSave();
  await settings.waitFor({ state: "hidden" });
});

test("detail is immersive: one glass bar, media on the left, a 360px info panel on the right, one edit entry", options, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "detail-ui-"));
  const app = await createServer({ port: 0, dataDir });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(async () => { await browser.close(); await app.close(); await rm(dataDir, { recursive: true, force: true, maxRetries: 3 }); });
  const note = await (await fetch(new URL("api/elements", app.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "沉浸式详情" }) })).json();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.goto(`${app.url}#wiki`);
  await page.locator(`article[data-element-id="${note.id}"] .wiki-card-open`).click();
  const detail = page.getByRole("region", { name: "内容详情", exact: true });
  const bar = detail.locator(".wiki-detail-bar");
  await bar.getByRole("heading", { name: "沉浸式详情" }).waitFor();
  await bar.getByRole("button", { name: "返回", exact: true }).waitFor();
  assert.equal(await detail.getByRole("button", { name: "编辑", exact: true }).count(), 1, "one edit entry, in the bar");
  assert.equal(await detail.getByRole("button", { name: "编辑文字", exact: true }).count(), 0);
  assert.equal(await bar.getByRole("button", { name: "放进资料篮", exact: true }).count(), 1);
  await bar.getByLabel("更多内容操作").click();
  await bar.getByRole("checkbox", { name: "标记为资料", exact: true }).waitFor();
  const boxes = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return { main: box(".wiki-detail-main"), panel: box(".wiki-detail-panel"), bar: box(".wiki-detail-bar") };
  });
  assert.equal(Math.round(boxes.panel.width), 360);
  assert.ok(boxes.main.right <= boxes.panel.left, "media column is left of the info panel");
  assert.ok(Math.abs(boxes.main.top - boxes.panel.top) < 2, "the two columns start on the same line");
  assert.ok(boxes.bar.bottom <= boxes.main.top, "the bar sits above both columns");
  assert.equal(await page.locator(".wiki-detail-panel").getByRole("region", { name: "关联内容" }).count(), 1, "relations live in the info panel");
});
