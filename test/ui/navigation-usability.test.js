import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { chromium, createServer, fetch } from '../helpers/authenticatedServer.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';

const executablePath = resolveBrowserPath();
const options = { skip: !executablePath && 'Browser required', timeout: 45000 };
const phone = { width: 390, height: 844 };
const desktop = { width: 1120, height: 720 };

async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-navigation-'));
  let app, browser;
  t.after(async () => {
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('jiva-navigation-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  app = await createServer({ port: 0, dataDir: root, agentWorkbenchEnabled: true });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: desktop });
  page.setDefaultTimeout(8000);
  await stubWorkbenchModels(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const button = name => page.getByRole('button', { name, exact: true });
  return { page, button, url: app.url };
}

test('workbench examples fill a draft without sending and switching modes keeps it', options, async t => {
  const { page, button, url } = await setup(t);
  const writes = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/api/agent/sessions')) writes.push(request.url());
  });
  await page.goto(url + '#workbench');
  const toggle = button('切换会话列表');
  const input = page.getByLabel('任务内容');
  const panel = page.getByRole('navigation', { name: '工作台会话' });
  await panel.waitFor();
  await button('提炼要点').click();
  assert.match(await input.inputValue(), /核心观点/);
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  await page.keyboard.insertText('会议记录');
  const draft = await input.inputValue();
  assert.ok(draft.endsWith('会议记录'));
  const before = await input.boundingBox();
  await toggle.click();
  await panel.waitFor({ state: 'hidden' });
  assert.ok((await input.boundingBox()).width > before.width);
  await button('生图').click();
  assert.equal(await input.inputValue(), '');
  await button('新对话').click();
  assert.equal(await input.inputValue(), draft);
  await page.setViewportSize(phone);
  await toggle.click();
  await panel.waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
  assert.equal(await input.inputValue(), draft);
  assert.deepEqual(writes, []);
});

test('library shortcuts reflect the current results and long filters stay on one row', options, async t => {
  const { page, button, url } = await setup(t);
  const long = '一条需要完整保留的长标签名称';
  for (const [body, tags] of [['春天\n' + '长笔记需要足够的显示空间。'.repeat(10), ['摄影', long]], ['冬天', ['摄影']], ['参考书', ['阅读']]]) {
    const response = await fetch(new URL('api/elements', url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body, tags }),
    });
    assert.equal(response.status, 201);
  }
  await page.goto(url + '#wiki');
  await button('筛选标签：摄影').click();
  await page.getByText('2 条内容', { exact: true }).waitFor();
  await button('按标签筛选').click();
  await page.getByRole('checkbox', { name: long, exact: true }).check();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 700 });
  const selected = page.getByRole('group', { name: '已选标签', exact: true });
  await selected.waitFor();
  const rows = await selected.getByRole('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  assert.equal(rows.length, 2);
  assert.equal(rows[0], rows[1]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await button('取消筛选标签：' + long).click();
  await button('取消筛选标签：摄影').click();
  await page.getByText('3 条内容', { exact: true }).waitFor();
  await button('视图').click();
  await button('网格视图').click();
  await page.keyboard.press('Escape');
  const note = page.locator('.wiki-grid:not(.wiki-masonry) .wiki-card').filter({ hasText: '春天' });
  const preview = await note.locator('.wiki-card-note-body').boundingBox();
  const chips = await note.locator('.wiki-card-tags').boundingBox();
  assert.ok(preview.y + preview.height <= chips.y, 'note tags do not cover the last line');
  await page.setViewportSize(phone);
  await note.locator('.wiki-card-open').click();
  await page.locator('.wiki-detail-bar h1').filter({ hasText: '春天' }).waitFor();
  assert.equal(await page.locator('.wiki-detail-bar h1').innerText(), '春天');
  assert.ok((await page.locator('.wiki-detail-bar').boundingBox()).height <= 110);
  await button('上一条').click();
  await page.locator('.wiki-detail-bar h1').filter({ hasText: '冬天' }).waitFor();
});

test('empty library, settings navigation and workflow creation keep actions in view', options, async t => {
  const { page, button, url } = await setup(t);
  await page.setViewportSize(phone);
  await page.goto(url + '#wiki');
  await button('写笔记').click();
  const dialog = page.getByRole('dialog', { name: '添加内容' });
  await dialog.getByLabel('文字', { exact: true }).fill('我的笔记');
  const tags = await dialog.locator('.wiki-tag-input').boundingBox();
  assert.ok(tags.y + tags.height <= (await dialog.locator('footer').boundingBox()).y);
  await button('保存').click();
  await page.locator('.wiki-detail-bar h1').filter({ hasText: '我的笔记' }).waitFor();
  await page.setViewportSize(desktop);
  await button('设置').click();
  const nav = page.getByRole('navigation', { name: '设置分类' });
  assert.equal(await nav.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await button('关闭设置').click();
  await page.getByRole('link', { name: '工作流', exact: true }).click();
  await page.setViewportSize(phone);
  await button('新建工作流').click();
  const blank = button('从空白开始搭建');
  const box = await blank.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= phone.height);
  await blank.click({ trial: true });
});

test('chat can insert a note, attach a library image and save only text without sending or losing its draft', options, async t => {
  const { page, button, url } = await setup(t);
  const created = await fetch(new URL('api/elements', url), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: '采光记录' }),
  });
  assert.equal(created.status, 201);
  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#62a080' } }).png().toBuffer();
  const upload = await fetch(new URL('api/images', url), { method: 'POST', headers: { 'x-file-name': 'light.png' }, body: image });
  assert.equal(upload.status, 201);
  const sends = [];
  page.on('request', req => {
    if (req.method() === 'POST' && /\/api\/agent[^/]*\/(sessions|workspaces)\b/.test(req.url())) sends.push(req.url());
  });
  await page.goto(url + '#workbench');
  const input = page.getByLabel('任务内容');
  await input.fill('总结：。');
  await input.evaluate(node => node.setSelectionRange(3, 3));
  await button('选入草稿').click();
  const picker = page.getByRole('dialog', { name: '选入草稿' });
  await picker.getByRole('button', { name: '选择：采光记录' }).click();
  await picker.getByText('图片', { exact: true }).click();
  await picker.locator('.library-picker-item').click();
  await picker.getByRole('button', { name: '加入草稿（2）' }).click();
  await picker.waitFor({ state: 'hidden' });
  await button('移除参考图').waitFor();
  const text = '总结：采光记录。';
  assert.equal(await input.inputValue(), text);
  assert.deepEqual(await input.evaluate(el => [el.selectionStart, el === document.activeElement]), [7, true]);
  await page.setViewportSize(phone);
  await button('仅存文字').click();
  const editor = page.getByRole('dialog', { name: '添加内容' });
  assert.equal(await editor.getByLabel('文字', { exact: true }).inputValue(), text);
  assert.equal(await editor.locator('img').count(), 0);
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await page.locator('.wiki-text-document pre').waitFor();
  await page.goBack();
  await button('移除参考图').waitFor();
  assert.equal(await input.inputValue(), text);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('移除参考图').click();
  await button('存为笔记').waitFor();
  await input.fill('文'.repeat(12001));
  assert.ok(await button('存为笔记').isDisabled());
  await page.getByRole('status').filter({ hasText: '当前超出 1 字' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await input.fill(text);
  assert.ok(await button('存为笔记').isEnabled());
  assert.deepEqual(sends, []);
  const elements = await (await fetch(new URL('api/elements', url))).json();
  assert.equal(elements.elements.length, 3);
});
