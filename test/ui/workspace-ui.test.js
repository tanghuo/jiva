import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "../helpers/authenticatedServer.js";
import { resolveBrowserPath } from "../resolveBrowserPath.js";
import { createServer, fetch } from "../helpers/authenticatedServer.js";
import { defaultOrganizationConfig } from "../../src/shared/domain/organization.js";

const browserPath = resolveBrowserPath();
const options = { timeout: 60000, skip: !browserPath && "Browser required" };

async function setup(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wiki-workspace-ui-"));
  const config = defaultOrganizationConfig();
  config.executor.codexCli.executable = path.join(dir, "app-server.mjs");
  await writeFile(config.executor.codexCli.executable, await readFile(new URL("../fixtures/chat-app-server.txt", import.meta.url)));
  await writeFile(path.join(dir, "organization.json"), JSON.stringify(config));
  const app = await createServer({ port: 0, dataDir: dir });
  let browser;
  t.after(async () => {
    await browser?.close(); await app.close();
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith("wiki-workspace-ui-"));
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await stubWorkbenchModels(page);
  page.setDefaultTimeout(10000);
  const errors = []; page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const create = async (body) => {
    const response = await fetch(new URL("api/elements", app.url), { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
    assert.equal(response.status, 201); return response.json();
  };
  return { page, app, create };
}

test("first paste opens the library editor, and mobile restores the last content category", options, async t => {
  const { page, app } = await setup(t);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app.url);
  const add = page.getByRole('button', { name: '添加第一份资料' });
  await add.evaluate(button => {
    const data = new DataTransfer();
    data.setData('text/plain', '第一段笔记');
    button.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  });
  const dialog = page.getByRole('dialog', { name: '添加内容' });
  await dialog.getByText('第一段笔记', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const detail = page.getByRole('region', { name: '内容详情' });
  await detail.getByRole('heading', { name: '第一段笔记' }).waitFor();
  await detail.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('button', { name: '快速筛选：文字' }).click();
  const card = page.getByRole('button', { name: '打开内容：第一段笔记' });
  await card.waitFor();
  assert.equal(await page.getByRole('navigation', { name: '页面', exact: true }).isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto('about:blank');
  await page.goto(app.url);
  await page.getByRole('heading', { name: '文字', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#wiki');
  await page.getByRole('button', { name: '打开内容：第一段笔记' }).waitFor();
});

async function openAgent(page) {
  const link = page.getByRole('link', { name: 'Agent 工作台', exact: true });
  // A late detail refresh may briefly guard navigation after the earlier read
  // finished. Retry the harmless link click only when it was actually guarded.
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.waitForFunction(() => document.querySelector('.wiki-agent-entry')?.getAttribute('aria-disabled') === 'false');
    await link.click();
    try { await page.waitForURL(url => url.hash.startsWith('#workbench'), { timeout: 750 }); break; }
    catch (error) { if (attempt === 2) throw error; }
  }
  await page.getByRole('main', { name: 'Agent 工作台', exact: true }).waitFor();
}

test("right-button left swipe returns through details, categories and workspaces", options, async t => {
  const { page, app, create } = await setup(t);
  const note = await create("鼠标手势测试");
  const heading = name => page.getByRole("heading", { name, exact: true });
  async function drag(x, y, dx, dy = 0) {
    await page.mouse.move(x, y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up({ button: "right" });
  }
  await page.goto(app.url + "#workbench");
  await page.getByRole("button", { name: "图片", exact: true }).click();
  await heading("图片").waitFor();
  await page.locator(".wiki-sidebar").getByRole("button", { name: "文字", exact: true }).click();
  await page.getByRole("button", { name: "打开内容：" + note.body }).click();
  const title = heading(note.body);
  await title.waitFor();
  const box = await title.boundingBox();
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
  // Jitter still gets the normal detail menu. A deliberate swipe consumes it.
  await drag(x, y, -4);
  await page.getByRole("menu", { name: "详情页菜单" }).waitFor();
  await page.keyboard.press("Escape");
  await drag(x, y, -90);
  await heading("文字").waitFor();
  assert.equal(await page.getByRole("menu").count(), 0);
  await page.getByRole("button", { name: "打开内容：" + note.body }).click({ button: "right" });
  await page.getByRole("menu", { name: "内容菜单" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".wiki-page-header").getByRole("button", { name: "添加内容" }).click();
  const composer = page.getByRole("dialog", { name: "添加内容", exact: true });
  const modal = await composer.boundingBox();
  await drag(modal.x + modal.width / 2, modal.y + 20, -100);
  assert.ok(await composer.isVisible());
  await page.keyboard.press("Escape");
  await composer.waitFor({ state: "hidden" });
  await drag(900, 550, -75, 100);
  assert.ok(await heading("文字").isVisible());
  await drag(900, 550, -100);
  await heading("图片").waitFor();
  await drag(900, 550, -100);
  await page.getByRole("main", { name: "Agent 工作台" }).waitFor();
  const url = page.url();
  await drag(900, 550, -100);
  assert.equal(page.url(), url);
});

test("switching spaces closes the old detail and preserves the current category", options, async (t) => {
  const { page, app, create } = await setup(t);
  const element = await create('只属于默认空间的文字');
  const response = await fetch(new URL('api/spaces', app.url), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '空空间' }),
  });
  assert.equal(response.status, 201);
  await page.goto(app.url + '#wiki');
  await page.locator('.wiki-sidebar').getByRole('button', { name: '文字', exact: true }).click();
  await page.locator(`[data-element-id="${element.id}"] .wiki-card-open`).click();
  await page.locator('.wiki-text-document').getByText(element.body, { exact: true }).waitFor();
  await page.locator('.space-switcher-trigger').click();
  await page.getByRole('menuitemradio', { name: '空空间', exact: true }).click();
  await page.getByRole('region', { name: '内容详情' }).waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '文字', exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.wiki-library-list[aria-busy="true"]'));
  assert.equal(await page.locator(`[data-element-id="${element.id}"]`).count(), 0);
  await page.locator('.space-switcher-trigger').click();
  await page.getByRole('menuitemradio', { name: '默认', exact: true }).click();
  await page.locator(`[data-element-id="${element.id}"] .wiki-card-open`).waitFor();
  assert.equal(await page.getByRole('region', { name: '内容详情' }).count(), 0);
});

test("keyboard users can browse, dismiss and switch spaces without losing focus", options, async (t) => {
  const { page, app } = await setup(t);
  const response = await fetch(new URL("api/spaces", app.url), {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "键盘空间" }),
  });
  assert.equal(response.status, 201);
  await page.goto(`${app.url}#wiki`);
  const trigger = page.locator(".space-switcher-trigger");
  const menu = page.getByRole("menu", { name: "切换空间" });
  const focusedIn = (locator) => locator.evaluate((node) => node === document.activeElement);
  await trigger.press("Enter");
  assert.ok(await focusedIn(menu.getByRole("menuitemradio", { name: "默认" })));
  await page.keyboard.press("End");
  assert.ok(await focusedIn(menu.getByRole("menuitem", { name: "新建空间" })));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focusedIn(trigger));
  await trigger.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.ok(await focusedIn(menu.getByRole("menuitemradio", { name: "键盘空间" })));
  await page.keyboard.press("Enter");
  const current = page.getByRole("button", { name: "键盘空间", exact: true });
  await current.waitFor();
  assert.ok(await focusedIn(current));
  await current.press("ArrowUp");
  await menu.waitFor();
  assert.ok(await focusedIn(menu.getByRole("menuitem", { name: "新建空间" })));
  await page.keyboard.press("Tab");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focusedIn(page.getByRole("link", { name: "我的书桌", exact: true })));
  await page.keyboard.press("Tab");
  assert.ok(await focusedIn(page.getByRole("link", { name: "Agent 工作台", exact: true })));
});

test("choosing images from another workspace does not inherit the previous category scroll", options, async (t) => {
  const { page, app, create } = await setup(t);
  const element = await create("滚动位置回归");
  const images = Array.from({ length: 12 }, (_, index) => ({
    ...element, id: 1000 + index, kind: "image", image: { width: 400, height: 300, originalName: `${index}.png` },
  }));
  const all = Array.from({ length: 36 }, (_, index) => ({ ...element, id: 2000 + index }));
  await page.route("**/api/elements?*", route => {
    const entries = new URL(route.request().url()).searchParams.get("kind") === "image" ? images : all;
    return route.fulfill({ json: { elements: entries, possible: [], pagination: { page: 1, pageSize: 36, total: entries.length, pageCount: 1 } } });
  });
  await page.route(/\/api\/elements\/1\d{3}\/thumbnail/, route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>',
  }));
  await page.goto(`${app.url}#wiki`);
  const choose = name => page.locator(".wiki-sidebar").getByRole("button", { name, exact: true }).click();
  await choose("图片");
  await page.locator('[data-element-id="1000"]').waitFor();
  await choose("全部内容");
  await page.locator('[data-element-id="2000"]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 1800));
  await page.waitForFunction(() => window.scrollY > 500);
  await openAgent(page);
  await choose("图片");
  await page.getByRole("heading", { name: "图片", exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  // A previously visited image category still restores its own reading position.
  await page.evaluate(() => window.scrollTo(0, 200));
  await page.waitForFunction(() => window.scrollY === 200);
  await choose("全部内容");
  await page.locator('[data-element-id="2000"]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 1800));
  await page.waitForFunction(() => window.scrollY > 500);
  await openAgent(page);
  await choose("图片");
  await page.getByRole("heading", { name: "图片", exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.scrollY), 200);
});

async function openImageLibrary(t, pages) {
  const { page, app, create } = await setup(t);
  const note = await create("图片参考资料");
  const pageSize = 36;
  const images = Array.from({ length: pages * pageSize }, (_, i) => ({
    id: 1000 + i, kind: "image", tags: [], image: { width: 400, height: 300, originalName: `photo-${i}.png` },
  }));
  await page.route("**/api/elements?*", route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("kind") !== "image") return route.continue();
    const rows = params.has("material") ? images.slice(0, 12) : images;
    const start = Number(params.get("page"));
    const end = Math.min(Number(params.get("throughPage") || start), Math.ceil(rows.length / pageSize));
    return route.fulfill({ json: {
      elements: rows.slice((start - 1) * pageSize, end * pageSize), possible: [],
      pagination: { page: end, pageSize, total: rows.length, pageCount: Math.ceil(rows.length / pageSize) },
    } });
  });
  await page.route("**/thumbnail?*", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>',
  }));
  await page.goto(app.url + "#wiki");
  const choose = name => page.locator(".wiki-sidebar").getByRole("button", { name, exact: true }).click();
  return { page, choose, images, note };
}

for (const pages of [4, 9]) {
  test(`returning to images restores the reading position after loading ${pages} pages`, options, async (t) => {
    const { page, choose, images, note } = await openImageLibrary(t, pages);
    await choose("图片");
    for (let loaded = 1; loaded < pages; loaded++) {
      await page.waitForFunction(n => document.querySelectorAll(".wiki-grid-window").length >= n, loaded);
      await page.locator(".wiki-load-more").scrollIntoViewIfNeeded();
    }
    await page.getByText(`已显示全部 ${images.length} 条内容`, { exact: true }).waitFor();
    const id = images.at(-18).id;
    const photo = page.locator(`[data-element-id="${id}"]`);
    await photo.evaluate(node => node.scrollIntoView({ block: "center" }));
    const before = await photo.boundingBox();
    await choose("文字");
    await page.getByRole("heading", { name: "文字", exact: true }).waitFor();
    if (pages === 9) {
      await page.locator(`[data-element-id="${note.id}"]`).click({ button: "right" });
      await page.getByRole("menuitem", { name: "放进资料篮", exact: true }).click();
      await page.getByRole("complementary", { name: "资料篮", exact: true }).getByText(note.body).waitFor();
    }
    await choose("图片");
    await page.getByText(`已显示全部 ${images.length} 条内容`, { exact: true }).waitFor();
    await page.waitForFunction(({ id, top }) => {
      const card = document.querySelector(`[data-element-id="${id}"]`);
      return card && Math.abs(card.getBoundingClientRect().top - top) < 2;
    }, { id, top: before.y });
  });
}

test("returning to images after changing the shared filter starts the shorter list at the top", options, async t => {
  const { page, choose } = await openImageLibrary(t, 1);
  await choose("图片");
  await page.getByText("已显示全部 36 条内容", { exact: true }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 1800));
  await page.waitForFunction(() => window.scrollY === 1800);
  await choose("文字");
  await page.getByRole("checkbox", { name: "仅看资料", exact: true }).check();
  await choose("图片");
  await page.getByText("已显示全部 12 条内容", { exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.scrollY), 0);
});

test("closing unsaved content asks before discarding and preserves failed batch drafts", options, async (t) => {
  const { page, app } = await setup(t);
  await page.goto(`${app.url}#wiki`);
  await page.locator(".wiki-page-header").getByRole("button", { name: "添加内容", exact: true }).click();
  const composer = page.getByRole("dialog", { name: "添加内容", exact: true });
  await composer.getByRole("textbox", { name: "文字", exact: true }).fill("不能误丢的长篇草稿");
  await page.keyboard.press("Escape");
  const confirmation = page.getByRole("dialog", { name: "放弃未保存内容？", exact: true });
  await confirmation.getByRole("button", { name: "继续编辑", exact: true }).click();
  assert.equal(await composer.getByRole("textbox", { name: "文字", exact: true }).inputValue(), "不能误丢的长篇草稿");
  await composer.getByRole("button", { name: "添加文字", exact: true }).click();
  await composer.getByRole("textbox", { name: "文字", exact: true }).nth(1).fill("模拟保存失败的草稿");
  await page.route(/\/api\/elements(?:\?|$)/, async (route) => {
    if (route.request().method() === "POST" && route.request().postDataJSON().body === "模拟保存失败的草稿") {
      return route.fulfill({ status: 503, json: { error: "保存暂不可用" } });
    }
    return route.continue();
  });
  await composer.getByRole("button", { name: /^保存(?:全部)?$/, exact: true }).click();
  await composer.getByRole("button", { name: "重试未保存项", exact: true }).waitFor();
  await composer.getByRole("button", { name: "关闭", exact: true }).click();
  await confirmation.getByRole("button", { name: "继续编辑", exact: true }).click();
  assert.equal(await composer.getByRole("textbox", { name: "文字", exact: true }).nth(1).inputValue(), "模拟保存失败的草稿");
  await composer.getByRole("button", { name: "关闭添加内容", exact: true }).click();
  await confirmation.getByRole("button", { name: "放弃未保存内容", exact: true }).click();
  await composer.waitFor({ state: "hidden" });
  const saved = await (await fetch(new URL("api/elements", app.url))).json();
  assert.deepEqual(saved.elements.map((element) => element.body), ["不能误丢的长篇草稿"]);
});

test("workspace navigation and browser back retain Wiki search and detail context", options, async (t) => {
  const { page, app, create } = await setup(t);
  const element = await create("摄影计划：清晨的公园");
  await create("另一个没有匹配的记录");
  await page.goto(`${app.url}#wiki`);
  await page.getByRole("textbox", { name: "搜索内容", exact: true }).fill("摄影");
  await page.getByRole("button", { name: `打开内容：${element.body}`, exact: true }).click();
  await page.getByRole("heading", { name: element.body, exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await openAgent(page);
  await page.getByRole("button", { name: "全部内容", exact: true }).click();
  await page.getByRole("heading", { name: element.body, exact: true }).waitFor();
  await page.getByRole("button", { name: "返回", exact: true }).click();
  assert.equal(await page.getByRole("textbox", { name: "搜索内容", exact: true }).inputValue(), "摄影");
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await openAgent(page);
  await page.goBack();
  assert.equal(await page.getByRole("textbox", { name: "搜索内容", exact: true }).inputValue(), "摄影");
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await openAgent(page);
  await page.getByRole("button", { name: "图片", exact: true }).click();
  await page.getByRole("heading", { name: "图片", exact: true }).waitFor();
  assert.equal(await page.getByRole("textbox", { name: "搜索内容", exact: true }).inputValue(), "");
});

test("inactive Wiki does not intercept paste in the Agent workspace", options, async (t) => {
  const { page, app } = await setup(t);
  await page.goto(app.url + "#wiki");
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await page.getByRole("link", { name: "Agent 工作台", exact: true }).click();
  await page.getByRole("main", { name: "Agent 工作台", exact: true }).waitFor();
  await page.evaluate(() => {
    const data = new DataTransfer(); data.items.add(new File(["test"], "paste.png", { type: "image/png" }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(await page.getByRole("dialog", { name: "添加内容", exact: true }).count(), 0);
});

test("canvas selection remains when returning from the Agent workspace", options, async (t) => {
  const { page, app, create } = await setup(t);
  const element = await create("需要保留的画布选择");
  await page.goto(`${app.url}#wiki`);
  await page.getByRole("button", { name: "关系画布", exact: true }).click();
  await page.getByRole("button", { name: `选择内容：${element.body}`, exact: true }).click();
  await page.getByRole("button", { name: "编辑内容", exact: true }).waitFor();
  // Let the selection's deliberate centering complete before the user adjusts zoom.
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "放大", exact: true }).click();
  await page.waitForTimeout(300);
  const viewport = await page.locator(".react-flow__viewport").getAttribute("style");
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await page.getByRole("link", { name: "Agent 工作台", exact: true }).click();
  await page.getByRole("main", { name: "Agent 工作台", exact: true }).waitFor();
  await page.getByRole("button", { name: "关系画布", exact: true }).click();
  await page.getByRole("button", { name: "编辑内容", exact: true }).waitFor();
  await page.waitForTimeout(650);
  assert.equal(await page.locator(`.react-flow__node.selected[data-id="${element.id}"]`).isVisible(), true);
  assert.equal(await page.locator(".react-flow__viewport").getAttribute("style"), viewport);
});

test("returning to a long detail preserves scroll while its data refreshes", options, async (t) => {
  const { page, app, create } = await setup(t);
  const element = await create(Array.from({ length: 130 }, (_, index) => `第 ${index + 1} 行：需要保留阅读位置的长文。`).join("\n"));
  await page.goto(`${app.url}#wiki`);
  await page.locator(`[data-element-id="${element.id}"] .wiki-card-open`).click();
  await page.locator(".wiki-text-document pre").waitFor();
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForFunction(() => window.scrollY === 700);
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await page.getByRole("link", { name: "Agent 工作台", exact: true }).click();
  await page.getByRole("main", { name: "Agent 工作台", exact: true }).waitFor();
  await page.route(new RegExp(`/api/elements/${element.id}(?:\\?|$)`), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/elements/${element.id}`);
  await page.getByRole("button", { name: "全部内容", exact: true }).click();
  await refreshed;
  await page.locator(".wiki-text-document pre").waitFor();
  await page.waitForFunction(() => window.scrollY === 700);
});

test("late initial relations cannot reset a long detail after restoring its workspace scroll", options, async (t) => {
  const { page, app, create } = await setup(t);
  const element = await create(Array.from({ length: 130 }, (_, index) => `第 ${index + 1} 行：先阅读长文，再等待关联内容。`).join("\n"));
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  t.after(() => release());
  await page.route(`**/api/elements/${element.id}/relations?*`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${app.url}#wiki`);
  await page.locator(`[data-element-id="${element.id}"] .wiki-card-open`).click();
  await page.locator(".wiki-text-document pre").waitFor();
  const related = page.getByRole("region", { name: "关联内容", exact: true });
  await related.getByText("正在读取关联…", { exact: true }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForFunction(() => window.scrollY === 700);
  await page.waitForFunction(() => document.querySelector(".wiki-agent-entry")?.getAttribute("aria-disabled") === "false");
  await page.getByRole("link", { name: "Agent 工作台", exact: true }).click();
  await page.getByRole("main", { name: "Agent 工作台", exact: true }).waitFor();
  await page.getByRole("button", { name: "全部内容", exact: true }).click();
  await page.locator(".wiki-text-document pre").waitFor();
  await page.waitForFunction(() => window.scrollY === 700);
  // Release only after workspace restoration, so the response always arrives late.
  release();
  await related.getByText("还没有关联。把参考图、文字或人物连接到这里。", { exact: true }).waitFor();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.scrollY), 700);
});
