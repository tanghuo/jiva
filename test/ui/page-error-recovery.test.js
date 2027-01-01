import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, createServer } from '../helpers/authenticatedServer.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';

const browserPath = resolveBrowserPath();
const options = { timeout: 30000, skip: !browserPath && 'Browser required' };

async function setup(t, start = 'wiki') {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wiki-page-recovery-'));
  const app = await createServer({ port: 0, dataDir: dir });
  let browser;
  t.after(async () => {
    await browser?.close();
    await app.close();
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('wiki-page-recovery-'));
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (start === 'workbench') await stubWorkbenchModels(page);
  await page.goto(app.url + '#' + start);
  if (start === 'wiki') await page.getByRole('textbox', { name: '搜索内容', exact: true }).fill('保留搜索条件');
  return { page, errors };
}

for (const extension of ['js', 'css']) test(`a failed workflow ${extension} chunk preserves navigation and can recover with a page refresh`, options, async t => {
  const { page, errors } = await setup(t);
  let fail = true;
  await page.route(`**/assets/WorkflowApp-*.${extension}`, route => fail
    ? route.fulfill({ status: 404, body: 'Not found' })
    : route.continue());
  await page.getByRole('link', { name: '工作流', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: '工作流暂时无法显示' });
  await alert.waitFor();
  assert.equal(await page.getByRole('link', { name: 'Agent 工作台', exact: true }).isVisible(), true);
  await page.getByRole('button', { name: '全部内容', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: '搜索内容', exact: true }).inputValue(), '保留搜索条件');
  await page.getByRole('link', { name: '工作流', exact: true }).click();
  await alert.waitFor();
  fail = false;
  await alert.getByRole('button', { name: '刷新页面', exact: true }).click();
  await page.getByRole('heading', { name: '工作流', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#workflow');
  assert.deepEqual(errors, [], 'the module failure is handled by the page boundary');
});

test('a failed library bundle leaves the workbench draft accessible', options, async t => {
  const { page, errors } = await setup(t, 'workbench');
  const input = page.getByLabel('任务内容');
  await input.fill('还没发出的工作计划');
  await page.route('**/assets/WikiApp-*.js', route => route.fulfill({ status: 404, body: 'Not found' }));
  await page.getByRole('button', { name: '全部内容', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '内容库暂时无法显示' }).waitFor();
  await page.getByRole('link', { name: 'Agent 工作台', exact: true }).click();
  await input.waitFor();
  assert.equal(await input.inputValue(), '还没发出的工作计划');
  assert.deepEqual(errors, []);
});

test('a library render failure keeps the sidebar and can reload', options, async t => {
  const { page, errors } = await setup(t);
  await page.route('**/api/elements?*', route => route.fulfill({ json: {
    elements: [{ id: 1, kind: 'text', body: { invalid: true }, tags: [] }],
    pagination: { total: 1, page: 1, pageSize: 36, pageCount: 1 },
  } }));
  await page.getByRole('textbox', { name: '搜索内容', exact: true }).fill('触发读取失败');
  const alert = page.getByRole('alert').filter({ hasText: '内容库暂时无法显示' });
  await alert.waitFor();
  assert.equal(await page.getByRole('link', { name: '工作流', exact: true }).isVisible(), true);
  await page.unroute('**/api/elements?*');
  await alert.getByRole('button', { name: '刷新页面', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索内容', exact: true }).waitFor();
  assert.deepEqual(errors, [], 'the library boundary handles render errors');
});

test('a workflow render failure stays inside its page and retains the library state', options, async t => {
  const { page, errors } = await setup(t);
  await page.route('**/api/workflows', route => route.fulfill({ json: { workflows: [null] } }));
  await page.getByRole('link', { name: '工作流', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: '工作流暂时无法显示' });
  await alert.waitFor();
  await alert.getByText('查看错误详情', { exact: true }).click();
  assert.match(await alert.locator('pre').textContent(), /archivedAt/);
  await page.getByRole('button', { name: '全部内容', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: '搜索内容', exact: true }).inputValue(), '保留搜索条件');
  await page.getByRole('link', { name: '工作流', exact: true }).click();
  await alert.waitFor();
  await page.unroute('**/api/workflows');
  await alert.getByRole('button', { name: '刷新页面', exact: true }).click();
  await page.getByRole('heading', { name: '工作流', exact: true }).waitFor();
  assert.deepEqual(errors, [], 'the render failure is handled by the page boundary');
});

test('an unavailable settings chunk leaves the library and current query intact', options, async t => {
  const { page, errors } = await setup(t);
  await page.route('**/assets/SettingsDialog-*.js', route => route.fulfill({ status: 404, body: 'Not found' }));
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('alert').filter({ hasText: '暂时无法打开设置' }).waitFor();
  await dialog.getByRole('button', { name: '关闭设置' }).click();
  assert.equal(await page.getByRole('textbox', { name: '搜索内容' }).inputValue(), '保留搜索条件');
  assert.deepEqual(errors, []);
});

test('a missing Markdown renderer falls back to source and the note can still be edited and saved', options, async t => {
  const { page, errors } = await setup(t);
  await page.route('**/assets/WorkbenchMarkdown-*.js', route => route.fulfill({ status: 404, body: 'Not found' }));
  await page.getByRole('button', { name: '添加内容', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加内容' });
  const source = '# 新记录\n\n**要点**';
  await dialog.getByLabel('文字', { exact: true }).fill(source);
  await dialog.getByRole('button', { name: '预览' }).click();
  await dialog.getByRole('status').filter({ hasText: '排版暂不可用' }).waitFor();
  assert.equal(await dialog.locator('pre').textContent(), source);
  await dialog.getByRole('button', { name: '编辑', exact: true }).click();
  await dialog.getByLabel('文字', { exact: true }).fill(source + '一');
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: '原文', exact: true }).click();
  assert.equal(await page.locator('.wiki-text-document pre').textContent(), source + '一');
  assert.deepEqual(errors, []);
});
