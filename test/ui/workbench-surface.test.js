import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer, chromium, fetch } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';

const executablePath = resolveBrowserPath();
test('recent session menus pin across reloads and archive or restore without deleting history', { timeout: 30000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-recent-menu-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  app = await createServer({ port: 0, dataDir: root, agentWorkbenchEnabled: true });
  async function api(route, data) {
    const response = await fetch(new URL('/api/agent/' + route, app.url), data && {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    assert.ok(response.ok, response.ok ? undefined : await response.text());
    return response.json();
  }
  const workspace = await api('workspaces', { kind: 'scratch', trusted: true });
  const add = title => api('sessions', { workspaceId: workspace.id, engine: 'grok-build', title });
  const first = await add('甲');
  await add('乙');
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  const rows = page.locator('.workbench-recent');
  const titles = () => rows.locator('.workbench-thread-label').allTextContents();
  const menu = page.locator('.workbench-recent-row').filter({ hasText: '甲' }).getByRole('button', { name: '会话操作' });
  await rows.filter({ hasText: '甲' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '置顶会话' }).click();
  await rows.first().getByLabel('已置顶').waitFor();
  assert.deepEqual(await titles(), ['甲', '乙']);
  assert.ok(page.url().endsWith('#workbench'));
  await add('丙');
  await page.reload();
  await rows.nth(2).waitFor();
  await rows.nth(1).press('Alt+ArrowUp');
  assert.deepEqual(await titles(), ['甲', '丙', '乙']);
  await menu.click();
  await page.getByRole('menuitem', { name: '取消置顶' }).click();
  await page.locator('.workbench-recent-pin').waitFor({ state: 'detached' });
  assert.deepEqual(await titles(), ['丙', '乙', '甲']);
  await rows.last().click();
  await menu.click();
  await page.getByRole('menuitem', { name: '删除（归档）' }).click();
  await menu.waitFor({ state: 'detached' });
  assert.ok(page.url().endsWith('#workbench'));
  await page.reload();
  await rows.nth(1).waitFor();
  assert.deepEqual(await titles(), ['丙', '乙']);
  assert.equal((await api('sessions/' + first.id)).session.data.title, '甲');
  await page.getByRole('button', { name: '已归档会话', exact: true }).click();
  await page.getByRole('button', { name: '恢复会话：甲' }).click();
  await page.getByText('暂无已归档会话').waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor();
  assert.deepEqual(await titles(), ['丙', '乙', '甲']);
});

test('recent conversations move by drag or keyboard without switching sessions or rearranging projects', { timeout: 30000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-recent-order-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const project = path.join(root, 'project');
  await mkdir(project);
  app = await createServer({ port: 0, dataDir: path.join(root, 'data'), agentWorkbenchEnabled: true });
  async function post(route, data) {
    const response = await fetch(new URL('/api/agent/' + route, app.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    assert.ok(response.ok, response.ok ? undefined : await response.text());
    return response.json();
  }
  const workspace = await post('workspaces', { kind: 'project', path: project, name: '项目', trusted: true });
  const add = title => post('sessions', { workspaceId: workspace.id, engine: 'grok-build', title });
  const first = await add('甲');
  await add('乙');
  await add('丙');
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  const rows = page.locator('.workbench-recent');
  const titles = () => rows.locator('.workbench-thread-label').allTextContents();
  const reset = page.getByRole('button', { name: '恢复时间排序' });
  await rows.nth(2).waitFor();
  assert.deepEqual(await titles(), ['丙', '乙', '甲']);
  const beginDrag = async (from, to) => {
    const start = await rows.nth(from).boundingBox(), end = await rows.nth(to).boundingBox();
    await page.mouse.move(start.x + 45, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + 45, end.y + end.height / 2, { steps: 5 });
    await page.locator('.workbench-recent[data-dragging]').waitFor();
  };
  await beginDrag(2, 0);
  await page.mouse.up();
  await reset.waitFor();
  assert.deepEqual(await titles(), ['甲', '丙', '乙']);
  assert.equal(page.url().endsWith('#workbench'), true);
  assert.deepEqual(await page.locator('.workbench-thread .workbench-thread-label').allTextContents(), ['丙', '乙', '甲']);
  await rows.first().click();
  await page.locator('.workbench-recent[aria-current]').waitFor();
  assert.ok(page.url().endsWith(`#workbench?session=${first.id}`));
  await beginDrag(1, 2);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await titles(), ['甲', '丙', '乙']);
  await beginDrag(2, 0);
  await page.mouse.move(900, 300);
  await page.mouse.up();
  assert.deepEqual(await titles(), ['甲', '丙', '乙']);
  assert.ok(page.url().endsWith(`#workbench?session=${first.id}`));
  await beginDrag(0, 2);
  await page.mouse.up();
  assert.deepEqual(await titles(), ['丙', '乙', '甲']);
  await rows.last().press('Alt+ArrowUp');
  assert.deepEqual(await titles(), ['丙', '甲', '乙']);
  assert.equal(await page.locator('.workbench-recent[aria-current] .workbench-thread-label').textContent(), '甲');
  await add('丁');
  await page.reload();
  await rows.nth(3).waitFor();
  assert.deepEqual(await titles(), ['丁', '丙', '甲', '乙']);
  await reset.click();
  assert.deepEqual(await titles(), ['丁', '丙', '乙', '甲']);
  await page.reload();
  await rows.nth(3).waitFor();
  assert.deepEqual(await titles(), ['丁', '丙', '乙', '甲']);

  // Keep the pointer at each edge while the rail scrolls beneath it.
  for (let i = 1; i <= 20; i++) await add(`新会话 ${i}`);
  await page.setViewportSize({ width: 1280, height: 680 });
  await page.reload();
  await rows.nth(23).waitFor();
  const rail = await page.locator('.workbench-sessions').boundingBox();
  assert.ok((await page.locator('.workbench-recent-list').boundingBox()).height > rail.height);
  await beginDrag(0, 1);
  await page.mouse.move(rail.x + 60, rail.y + rail.height - 2);
  await page.waitForFunction(() => {
    const nav = document.querySelector('.workbench-sessions');
    return nav.scrollTop > 0 && nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 1;
  });
  await page.mouse.up();
  assert.equal((await titles()).at(-1), '新会话 20');
  await beginDrag(23, 22);
  await page.mouse.move(rail.x + 60, rail.y + 2);
  await page.waitForFunction(() => document.querySelector('.workbench-recent-list').getBoundingClientRect().top >=
    document.querySelector('.workbench-sessions').getBoundingClientRect().top);
  await page.mouse.up();
  assert.equal((await titles())[0], '新会话 20');
});

test('workbench search palette filters actions, searches titles and opens the matching turn from a same-title chat', { timeout: 30000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-session-search-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  app = await createServer({ port: 0, dataDir: root, async openWorkbenchEngine(_settings, callbacks) {
    return { sessionId: 'search-test', version: 'test', capabilities: {}, cancel() {}, async close() {}, async prompt(text, delivery) {
      delivery('attempted');
      await callbacks.onEvent('message.delta', { text: text === '相同标题' ? '独有的搜索词在这里。' : '后续内容\n\n'.repeat(100) });
      return { stopReason: 'end_turn' };
    } };
  } });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  async function send(text) {
    await page.getByLabel('任务内容').fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.locator('.workbench-markdown').filter({ hasText: text === '相同标题' ? '独有的搜索词' : '后续内容' }).waitFor();
    await page.getByRole('button', { name: '发送', exact: true }).waitFor();
  }
  await send('相同标题');
  const targetUrl = page.url();
  await send('另一轮');
  const sessions = await (await fetch(new URL('/api/agent/sessions', app.url))).json();
  const duplicate = await fetch(new URL('/api/agent/sessions', app.url), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: sessions.sessions[0].workspaceId, title: '相同标题', engine: 'grok-build' }) });
  assert.equal(duplicate.ok, true);
  await page.goto(app.url + '#workbench');
  await page.reload();
  const trigger = page.getByRole('button', { name: '搜索工作台会话', exact: true });
  const palette = page.getByRole('dialog', { name: '搜索工作台会话' });
  const input = palette.getByRole('searchbox');
  await trigger.click();
  assert.ok(await input.evaluate(el => el === document.activeElement));
  assert.equal(await palette.getByRole('region', { name: '最近会话' }).getByRole('button').count(), 2);
  await palette.getByRole('tab', { name: '操作' }).click();
  assert.equal(await palette.getByRole('region', { name: '最近会话' }).count(), 0);
  await palette.getByRole('button', { name: '新建会话', exact: true }).click();
  await palette.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('heading', { name: '今天想完成什么？' }).isVisible(), true);
  await page.keyboard.press('Control+Shift+f');
  await palette.waitFor();
  await palette.getByRole('tab', { name: '会话', exact: true }).click();
  assert.equal(await palette.getByRole('region', { name: '快捷操作' }).count(), 0);
  const results = palette.getByRole('region', { name: '会话搜索结果' }).getByRole('button');
  await input.fill('相同标题');
  await results.nth(1).waitFor();
  assert.equal(await results.count(), 2);
  await input.press('ArrowDown');
  assert.ok(await results.first().evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  await palette.waitFor({ state: 'hidden' });
  const { id: duplicateId } = await duplicate.json();
  assert.ok(page.url().endsWith(`#workbench?session=${duplicateId}`));
  await trigger.click();
  await input.fill('回顾');
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate(el => el === document.activeElement));
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.getByRole('button', { name: '切换会话列表' });
  await toggle.click();
  await trigger.click();
  const box = await palette.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
  await input.fill('从未出现的内容');
  await page.getByText('没有找到匹配的会话').waitFor();
  await palette.getByRole('button', { name: '清空' }).click();
  assert.ok(await input.evaluate(el => el === document.activeElement));
  await palette.getByRole('region', { name: '最近会话' }).waitFor();
  await input.fill('搜索词');
  await results.waitFor();
  assert.match(await results.innerText(), /相同标题[\s\S]*助手/);
  assert.equal(await results.locator('mark').innerText(), '搜索词');
  await results.click();
  await page.locator('.workbench-markdown').filter({ hasText: '后续内容' }).waitFor();
  assert.equal(page.url(), targetUrl);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await page.waitForFunction(() => {
    const view = document.querySelector('.workbench-scroll');
    const first = document.querySelector('.workbench-turn');
    return first && Math.abs(first.getBoundingClientRect().top - view.getBoundingClientRect().top) < 50
      && view.scrollHeight > view.clientHeight * 2;
  });
  await toggle.click();
  await trigger.click();
  assert.equal(await input.inputValue(), '');
  await input.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.workbench-recent').count(), 2);
  assert.equal(await results.count(), 0);
});

test('workbench renders markdown in a centered neutral surface and keeps mobile navigation usable', { timeout: 30000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wiki-workbench-surface-'));
  let app, browser;
  t.after(async () => {
    await browser?.close(); await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('wiki-workbench-surface-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  app = await createServer({ port: 0, dataDir: root, agentWorkbenchEnabled: true, async openWorkbenchEngine(_settings, callbacks) {
    return { sessionId: 'surface-fixture', version: 'test', capabilities: {}, cancel() {}, async close() {}, async prompt(_text, delivery) {
      delivery('attempted');
      await callbacks.onEvent('message.delta', { text: '这是 **Markdown 展示示例**。\n\n可以在这里讨论任务、查看执行结果，并继续追问。\n\n- **对话**：消息和输入框保持相同宽度。\n- **文件**：通过输入框左下角的加号添加参考图。\n- **会话设置**：点击右上角图标查看权限与恢复。\n\n代码示例：\n\n```js\nconst message = "Hello, world!";\nconsole.log(message);\n```' });
      return { stopReason: 'end_turn' };
    } };
  } });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } }); page.setDefaultTimeout(8000);
  await stubWorkbenchModels(page);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(app.url + '#workbench');
  await page.getByLabel('任务内容').fill('展示一下新的对话界面');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.locator('.workbench-markdown strong').filter({ hasText: 'Markdown 展示示例' }).waitFor();
  await page.getByRole('button', { name: '发送', exact: true }).waitFor();
  assert.match(await page.locator('.workbench-markdown pre code').innerText(), /console.log/);
  assert.equal(await page.locator('.workbench-layout > .agent-shell-resources').count(), 0, 'the conversation uses the full width when there is no resource panel');
  assert.equal(await page.locator('input[type=file]').isVisible(), false);
  const composer = await page.locator('.workbench-composer').boundingBox();
  const transcript = await page.locator('.workbench-timeline').boundingBox();
  assert.ok(composer.width <= 762 && Math.abs(composer.x - transcript.x) < 3);
  assert.equal(await page.locator('.workbench-message.user').evaluate(el => getComputedStyle(el).backgroundImage), 'none');
  const rail = await page.evaluate(() => {
    const hit = (element) => {
      const box = element.getBoundingClientRect();
      const target = document.elementFromPoint(box.x + 16, box.y + box.height / 2);
      return element === target || element.contains(target);
    };
    const recent = document.querySelector('.workbench-recent');
    const label = getComputedStyle(recent.querySelector('.workbench-thread-label'));
    const button = getComputedStyle(recent);
    const bubble = document.querySelector('.workbench-message.user').getBoundingClientRect();
    const sidebar = document.querySelector('.workbench-shell > .wiki-sidebar');
    const page = document.querySelector('.workbench-page');
    return {
      sidebar: hit(sidebar),
      embedded: sidebar.getBoundingClientRect().right <= page.getBoundingClientRect().left + 1,
      create: hit(document.querySelector('.workbench-new-chat')),
      recent: hit(recent),
      labelMatchesButton: label.color === button.color,
      bubbleInside: bubble.right <= innerWidth - 8,
      layout: getComputedStyle(document.querySelector('.workbench-layout')).display,
    };
  });
  assert.equal(rail.layout, 'grid');
  assert.equal(rail.sidebar, true);
  assert.equal(rail.embedded, true);
  assert.equal(rail.create, true);
  assert.equal(rail.recent, true);
  assert.equal(rail.labelMatchesButton, true);
  assert.equal(rail.bubbleInside, true);
  await page.getByRole('button', { name: '新建会话', exact: true }).click();
  await page.getByRole('heading', { name: '今天想完成什么？' }).waitFor();
  await page.getByRole('button', { name: '展示一下新的对话界面' }).click();
  await page.locator('.workbench-markdown strong').filter({ hasText: 'Markdown 展示示例' }).waitFor();
  await mkdir('.local/workbench-ui', { recursive: true });
  await page.screenshot({ path: '.local/workbench-ui/redesign-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const mobileComposer = await page.locator('.workbench-composer').boundingBox();
  assert.ok(mobileComposer.y + mobileComposer.height <= 844);
  await page.screenshot({ path: '.local/workbench-ui/redesign-mobile.png' });
  await page.getByRole('button', { name: '切换会话列表' }).click();
  await page.getByRole('button', { name: '新建会话', exact: true }).click();
  await page.getByRole('heading', { name: '今天想完成什么？' }).waitFor();
  assert.deepEqual(errors, []);
});

test('workbench preserves project expansion in localStorage and indents project threads', { timeout: 30000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wiki-workbench-project-ui-'));
  let app, browser;
  t.after(async () => {
    await browser?.close(); await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('wiki-workbench-project-ui-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const projectDir = path.join(root, 'demo-project');
  await mkdir(projectDir);
  app = await createServer({ port: 0, dataDir: path.join(root, 'data'), agentWorkbenchEnabled: true });
  const wsRes = await fetch(new URL('/api/agent/workspaces', app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'project', path: projectDir, name: 'demo-project', trusted: true }) });
  const ws = await wsRes.json();
  await fetch(new URL('/api/agent/sessions', app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workspaceId: ws.id, title: '测试子会话', engine: 'grok-build' }) });

  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.locator('.workbench-project').waitFor();
  const thread = page.locator('.workbench-thread');
  await thread.waitFor();

  const threadPaddingLeft = await thread.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  const projectPaddingLeft = await page.locator('.workbench-project').evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  assert.equal(threadPaddingLeft, 30);
  assert.equal(projectPaddingLeft, 8);
  assert.ok(threadPaddingLeft > projectPaddingLeft, 'thread is indented compared to project header');

  const storedOpen = await page.evaluate(() => JSON.parse(localStorage.getItem('workbenchOpenProjects')));
  assert.ok(Array.isArray(storedOpen) && storedOpen.includes(ws.id));

  await page.locator('.workbench-project').click();
  await thread.waitFor({ state: 'detached' });
  const storedCollapsed = await page.evaluate(() => JSON.parse(localStorage.getItem('workbenchOpenProjects')));
  assert.ok(Array.isArray(storedCollapsed) && !storedCollapsed.includes(ws.id));

  await page.reload();
  await page.locator('.workbench-project').waitFor();
  assert.equal(await page.locator('.workbench-thread').count(), 0);

  await page.locator('.workbench-project').click();
  await thread.waitFor();
  const storedReopen = await page.evaluate(() => JSON.parse(localStorage.getItem('workbenchOpenProjects')));
  assert.ok(Array.isArray(storedReopen) && storedReopen.includes(ws.id));
});
