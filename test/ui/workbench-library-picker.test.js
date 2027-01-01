import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { chromium, createServer, fetch } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { writePoseSource } from '../helpers/referenceCollections.js';

const executablePath = resolveBrowserPath();
test('right-clicking an image prompt saves the selection or full text in the active library space', { timeout: 25000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-save-prompt-'));
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } }).png().toBuffer();
  const app = await createServer({ port: 0, dataDir: root, workbenchImageExecutor: { async generate(_input, { onDispatch }) {
    onDispatch({ sessionId: 'save-prompt' }); return { bytes };
  } } });
  let browser;
  t.after(async () => { await browser?.close(); await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const space = await (await fetch(new URL('/api/spaces', app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '画室' }) })).json();
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await page.context().addCookies([{ name: 'jivaSpaceId', value: String(space.id), url: app.url }]);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  await page.getByRole('button', { name: 'Grok Build', exact: true }).click();
  const prompt = '画一片树林\n光线柔和，树影清晰。';
  await page.getByLabel('任务内容').fill(prompt);
  await page.getByRole('button', { name: '生成图片', exact: true }).click();
  await page.getByRole('button', { name: '查看生成图片' }).waitFor();
  const message = page.locator('.workbench-message.user p');
  const save = page.getByRole('menuitem', { name: '存进内容库' });
  const notice = page.getByText('已存进内容库', { exact: true });
  await message.click({ button: 'right' });
  await save.click();
  await notice.waitFor();
  await page.getByRole('button', { name: '关闭提示', exact: true }).click();
  const point = await message.evaluate(node => {
    const range = document.createRange(), start = node.textContent.indexOf('光线柔和');
    range.setStart(node.firstChild, start); range.setEnd(node.firstChild, start + 4);
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await save.click();
  await notice.waitFor();
  const library = await (await fetch(new URL(`/api/elements?kind=text&spaceId=${space.id}`, app.url))).json();
  assert.deepEqual(library.elements.map(item => item.body).sort(), ['光线柔和', prompt].sort());
});

test('image sessions select library text and the filtered album view, then append to an existing draft', { timeout: 45000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-image-picker-'));
  const source = path.join(root, 'source'), turns = [];
  const { bytes } = await writePoseSource(source);
  const side = await sharp({ create: { width: 14, height: 18, channels: 3, background: '#cc9988' } }).png().toBuffer();
  await writeFile(path.join(source, 'img/a_side.png'), side);
  const app = await createServer({ port: 0, dataDir: path.join(root, 'data'), workbenchImageExecutor: {
    async generate(input, { onDispatch }) {
      turns.push({ text: input.prompt, references: await Promise.all(input.referencePaths.map(file => readFile(file))) });
      onDispatch({ sessionId: 'picker-fixture' }); return { bytes };
    },
  } });
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(async () => { await browser.close(); await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  async function post(route, payload) {
    const response = await fetch(new URL(route, app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.ok(response.ok, await response.clone().text()); return response.json();
  }
  await post('/api/elements', { body: '暖色侧光', tags: ['光线'], material: true });
  await post('/api/elements', { body: '冷色侧光', tags: ['光线'] });
  const plan = await post('/api/reference-imports/preview', { directory: source, title: '姿势图集', spaceId: 1 });
  const imported = await post(`/api/reference-imports/${plan.id}/continue`, {});
  const album = await (await fetch(new URL(`/api/albums/${imported.albumId}`, app.url))).json();
  const front = album.items.find(item => item.id !== album.reference.records.find(record => record.viewLabel === '侧面').imageId);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await stubWorkbenchModels(page); page.setDefaultTimeout(6000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  await page.getByRole('group', { name: '生图引擎' }).getByRole('button', { name: 'Grok Build' }).click();
  const prompt = page.getByLabel('任务内容'), trigger = page.getByRole('button', { name: '从内容库选', exact: true });
  const picker = page.getByRole('dialog', { name: '从内容库选', exact: true });
  const sideView = picker.getByRole('button', { name: '选择：站姿P001 · 侧面' });
  async function openSideView() {
    await picker.getByRole('tab', { name: '图集' }).click();
    await picker.getByRole('button', { name: '打开图集：姿势图集' }).click();
    await picker.getByLabel('视角', { exact: true }).selectOption('侧面');
    await sideView.waitFor();
  }
  const shortcuts = page.getByRole('group', { name: '最近常用' });
  const quickText = shortcuts.getByRole('button', { name: '使用：暖色侧光' });
  const quickImage = shortcuts.getByRole('button', { name: '使用：a_side.png' });
  await prompt.fill('人物，站姿');
  await prompt.evaluate(node => node.setSelectionRange(3, 3));
  await trigger.click();
  assert.equal(await picker.getByLabel('搜索素材').evaluate(node => document.activeElement === node), true);
  await picker.getByText('没有匹配的素材。').waitFor();
  await openSideView();
  await sideView.click();
  await picker.getByRole('tab', { name: '文字' }).click();
  await picker.getByLabel('搜索素材').fill('侧光');
  await picker.getByRole('button', { name: '按标签筛选' }).click();
  await picker.getByLabel('光线', { exact: true }).check();
  await picker.getByRole('button', { name: '按标签筛选' }).click();
  await picker.getByLabel('仅看资料').check();
  await picker.getByRole('button', { name: '预览：暖色侧光' }).click();
  await page.getByRole('button', { name: '关闭素材预览' }).click();
  assert.equal(await picker.getByRole('button', { name: '选择：冷色侧光' }).count(), 0);
  const icon = await picker.getByRole('button', { name: '选择：暖色侧光' }).locator('svg').first().boundingBox();
  await page.mouse.dblclick(icon.x + icon.width / 2, icon.y + icon.height / 2);
  await picker.waitFor({ state: 'hidden' });
  await quickText.waitFor();
  await quickImage.waitFor();
  assert.equal(await quickImage.isDisabled(), true);
  assert.equal(await prompt.inputValue(), '人物，暖色侧光站姿');
  await page.waitForFunction(() => document.activeElement?.selectionStart === 7);
  assert.equal(turns.length, 0);
  await page.getByRole('button', { name: '修改图片', exact: true }).click();
  await page.getByRole('button', { name: '查看生成图片', exact: true }).waitFor();
  assert.deepEqual(turns, [{ text: '人物，暖色侧光站姿', references: [side] }]);

  await prompt.fill('换成旧光线');
  await prompt.evaluate(node => node.setSelectionRange(2, 5));
  await trigger.click();
  await picker.getByRole('tab', { name: '文字' }).click();
  await picker.getByLabel('最近使用').check();
  await picker.getByRole('button', { name: '选择：暖色侧光' }).click();
  assert.equal(await picker.getByRole('button', { name: '选择：冷色侧光' }).count(), 0);
  await picker.getByRole('button', { name: '插入提示词' }).click();
  assert.equal(await prompt.inputValue(), '换成暖色侧光');
  await trigger.click();
  await picker.getByLabel('最近使用').check();
  await picker.getByText('没有匹配的素材。').waitFor();
  assert.equal(await picker.getByRole('button', { name: '选择：a_side.png' }).count(), 0);
  await picker.getByRole('button', { name: '关闭素材选择' }).click();
  await quickImage.click();
  await picker.waitFor({ state: 'hidden' });
  await page.locator('.workbench-composer .workbench-image-chip').nth(1).waitFor();
  await page.waitForFunction(() => !document.querySelector('textarea[aria-label="任务内容"]').disabled);
  assert.equal(await page.locator('.workbench-composer .workbench-image-chip').count(), 2);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="任务内容"]')?.value === '换成暖色侧光');
  assert.equal(await page.locator('.workbench-composer .workbench-image-chip').count(), 2);
  await page.getByRole('button', { name: '修改图片', exact: true }).click();
  await page.getByRole('button', { name: '查看生成图片', exact: true }).nth(1).waitFor();
  assert.deepEqual(turns[1], { text: '换成暖色侧光', references: [bytes, side] });

  // A failed second read leaves the successful reference attached once; retry only the outstanding item.
  await trigger.click();
  await openSideView();
  await sideView.click();
  await picker.getByLabel('视角', { exact: true }).selectOption('正面');
  const originalUrl = `**/api/elements/${front.id}/image?*`;
  await page.route(originalUrl, route => route.fulfill({ status: 404 }));
  await picker.getByRole('button', { name: '选择：站姿P001 · 正面' }).dblclick();
  await picker.getByRole('alert').filter({ hasText: '读取失败' }).waitFor();
  assert.equal(await page.locator('.workbench-composer .workbench-image-chip').count(), 2);
  await page.unroute(originalUrl);
  await picker.getByRole('button', { name: '加入 1 张参考图' }).click();
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.workbench-composer .workbench-image-chip').count(), 3);

  // Image capacity must never disable library text.
  await page.getByRole('button', { name: '新建生图对话' }).click();
  await page.getByRole('button', { name: 'Codex ImageGen', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await quickText.waitFor();
  const libraryFits = await shortcuts.evaluate(node => {
    const row = node.parentElement.getBoundingClientRect();
    return row.left >= 0 && row.right <= window.innerWidth && node.getBoundingClientRect().right <= row.right + 1;
  });
  assert.equal(libraryFits, true);
  await page.getByLabel('选择附件文件').setInputFiles(Array.from({ length: 5 }, (_, index) => ({ name: `local-${index}.png`, mimeType: 'image/png', buffer: bytes })));
  await quickImage.waitFor();
  assert.equal(await quickImage.isDisabled(), true);
  await prompt.fill('换成旧光线');
  await prompt.evaluate(node => node.setSelectionRange(2, 5));
  await quickText.click();
  assert.equal(await prompt.inputValue(), '换成暖色侧光');
  assert.equal(await picker.isVisible(), false);
  await prompt.fill('');
  await trigger.click();
  await openSideView();
  assert.equal(await sideView.isDisabled(), true);
  await picker.getByRole('tab', { name: '文字' }).click();
  const warm = picker.getByRole('button', { name: '选择：暖色侧光' });
  await warm.click();
  await picker.getByRole('button', { name: '选择：冷色侧光' }).click();
  await warm.dblclick();
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await prompt.inputValue(), '暖色侧光\n冷色侧光');
  assert.equal(await page.getByRole('button', { name: '移除参考图', exact: true }).count(), 5);
  assert.equal(turns.length, 2);
  assert.deepEqual(errors, []);
});

test('the picker scrolls through standalone images and album contents without losing selections', { timeout: 45000, skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-scroll-picker-'));
  const app = await createServer({ port: 0, dataDir: root });
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(async () => { await browser.close(); await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const album = await (await fetch(new URL('/api/albums', app.url), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '画册' }),
  })).json();
  for (let i = 0; i < 40; i++) {
    const bytes = await sharp({ create: { width: i % 2 ? 60 : 160, height: 80 + i, channels: 3, background: '#76a89e' } }).png().toBuffer();
    for (const name of ['single', 'member']) {
      const headers = { 'x-file-name': `${name}-${i}.png` };
      if (name === 'member') headers['x-album-id'] = String(album.id);
      const response = await fetch(new URL('/api/images', app.url), { method: 'POST', headers, body: bytes });
      assert.ok(response.ok, await response.text());
    }
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  await page.getByRole('button', { name: '从内容库选', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '从内容库选' });
  const results = picker.locator('.library-picker-results:visible');
  const bottom = () => results.evaluate(node => { node.scrollTop = node.scrollHeight; return node.scrollTop; });
  const image = name => picker.getByRole('button', { name: `选择：${name}.png`, exact: true });
  await image('single-39').click();
  assert.equal(await picker.getByRole('button', { name: /^选择：member-/ }).count(), 0);
  assert.equal(await picker.getByRole('button', { name: /上一页|下一页/ }).count(), 0);
  const portrait = await image('single-39').locator('img').boundingBox();
  const landscape = await image('single-38').locator('img').boundingBox();
  assert.ok(portrait.height > portrait.width && landscape.height < landscape.width);
  assert.equal(await image('single-0').count(), 0);
  const firstEnd = await bottom();
  await results.locator('.wiki-grid-window').nth(1).waitFor();
  const afterAppend = await results.evaluate(node => node.scrollTop);
  assert.ok(firstEnd > 0 && Math.abs(afterAppend - firstEnd) < 5, `scroll jumped from ${firstEnd} to ${afterAppend}`);
  await bottom();
  await image('single-0').click();
  await picker.getByRole('button', { name: '加入 2 张参考图' }).waitFor();
  await picker.getByLabel('搜索素材').fill('member-');
  await picker.getByText('没有匹配的素材。').waitFor();
  await picker.getByLabel('搜索素材').clear();
  await image('single-39').waitFor();
  assert.equal(await results.evaluate(node => node.scrollTop), 0);
  assert.equal(await image('single-39').getAttribute('aria-pressed'), 'true');
  await picker.getByRole('tab', { name: '图集' }).click();
  await picker.getByRole('button', { name: '打开图集：画册' }).click();
  await image('member-0').waitFor();
  await bottom();
  await image('member-39').click();
  await picker.getByRole('button', { name: '加入 3 张参考图' }).click();
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: '移除参考图', exact: true }).count(), 3);
  assert.deepEqual(errors, []);
});

test('recent materials surface after one use, and an unused prompt can be pinned across a reload', { skip: !executablePath }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-material-shortcuts-'));
  const app = await createServer({ port: 0, dataDir: root });
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(async () => { await browser.close(); await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  async function post(route, payload) {
    const response = await fetch(new URL(route, app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.ok(response.ok, await response.clone().text()); return response.json();
  }
  const older = [];
  for (let i = 0; i < 6; i++) {
    const item = await post('/api/elements', { body: `常用风格${i}`, tags: [] });
    older.push(item);
    for (let n = 0; n < 2; n++) await post(`/api/elements/${item.id}/usage`, { action: 'copy' });
  }
  const recent = await post('/api/elements', { body: '刚用过的光线', tags: [] });
  await post(`/api/elements/${recent.id}/usage`, { action: 'reference' });
  const prompt = await post('/api/elements', { body: '角色四视图。' + '保持人物比例，分别展示正面、侧面和背面。'.repeat(6), tags: [] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await stubWorkbenchModels(page);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  const shortcuts = page.getByRole('group', { name: '最近常用' });
  const picker = page.getByRole('dialog', { name: '从内容库选' });
  const fromLibrary = page.getByRole('button', { name: '从内容库选', exact: true });
  async function openText() {
    await fromLibrary.click();
    await picker.getByRole('tab', { name: '文字' }).click();
  }
  const pinned = shortcuts.getByRole('button', { name: /^使用：角色四视图/ });
  const latest = shortcuts.getByRole('button', { name: '使用：刚用过的光线' });
  await latest.waitFor();
  assert.equal(await pinned.count(), 0);
  await shortcuts.getByRole('button', { name: /^更多/ }).click();
  await shortcuts.getByRole('button', { name: `使用：${older[0].body}` }).waitFor();
  const launcher = page.locator('.workbench-launcher');
  for (const width of [1920, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const form = await launcher.boundingBox(), materials = await shortcuts.boundingBox();
    if (width === 1920) {
      assert.ok(materials.x >= form.x + form.width, 'wide workspace has a separate material column');
    } else {
      assert.ok(materials.y >= form.y + form.height && Math.abs(materials.width - form.width) <= 1,
        'materials use the full width below the composer');
    }
    assert.ok(materials.x >= 0 && materials.x + materials.width <= width + 1);
    assert.equal(await shortcuts.locator('.library-shortcuts-items').evaluate(node =>
      node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1), true);
  }
  await shortcuts.getByRole('button', { name: '收起' }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await openText();
  await picker.getByRole('button', { name: /^固定到常用：角色四视图/ }).click();
  await picker.getByRole('button', { name: '关闭素材选择' }).click();
  await pinned.waitFor();
  await page.reload();
  if (!await fromLibrary.isVisible()) await page.getByRole('button', { name: '新建生图对话' }).click();
  await pinned.waitFor();
  assert.equal(await shortcuts.getByRole('button', { name: /^使用：/ }).first().getAttribute('aria-label'), await pinned.getAttribute('aria-label'));
  await latest.waitFor();
  await openText();
  await picker.getByRole('button', { name: /^取消固定：角色四视图/ }).click();
  await picker.getByRole('button', { name: '关闭素材选择' }).click();
  await pinned.waitFor({ state: 'detached' });
  await openText();
  await picker.getByRole('button', { name: /^选择：角色四视图/ }).dblclick();
  await pinned.click();
  assert.equal(await page.getByLabel('任务内容').inputValue(), prompt.body.repeat(2));
});
