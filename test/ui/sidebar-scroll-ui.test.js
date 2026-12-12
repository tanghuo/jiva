import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, createServer, fetch } from '../helpers/authenticatedServer.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';

const browserPath = resolveBrowserPath();
const options = { timeout: 60000, skip: !browserPath && 'Browser required' };

async function setup(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wiki-sidebar-scroll-'));
  const app = await createServer({ port: 0, dataDir: dir });
  let browser;
  t.after(async () => {
    await browser?.close();
    await app.close();
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('wiki-sidebar-scroll-'));
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const create = async (body) => {
    const response = await fetch(new URL('api/elements', app.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body }),
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  for (let i = 0; i < 24; i++) await create(`列表内容 ${i}`);
  const article = await create(Array.from({ length: 160 }, (_, i) => `长文第 ${i + 1} 行`).join('\n'));
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await stubWorkbenchModels(page);
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(app.url + '#wiki');
  await page.locator('.wiki-card').first().waitFor();
  return { page, article };
}

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test('the navigation stays opaque while the search uses liquid glass', options, async t => {
  const { page } = await setup(t);
  if (await page.evaluate(() => document.documentElement.dataset.liquidGlass === 'on')) {
    await page.locator('.wiki-search.lg-glass:visible').waitFor();
  }
  const rail = page.locator('.wiki-sidebar:visible');
  await rail.hover();
  const appearance = await rail.evaluate(node => {
    const style = getComputedStyle(node);
    return { filter: style.backdropFilter, image: style.backgroundImage, sheen: !!node.querySelector('.lg-sheen') };
  });
  assert.deepEqual(appearance, { filter: 'none', image: 'none', sheen: false });
});

test('switching sidebar categories from a long detail restores the list position', options, async t => {
  const { page, article } = await setup(t);
  await page.locator(`[data-element-id="${article.id}"] .wiki-card-open`).click();
  await page.locator('.wiki-text-document pre').waitFor();
  await page.evaluate(() => window.scrollTo(0, 1800));
  await page.waitForFunction(() => window.scrollY === 1800);
  await page.getByRole('button', { name: '视频', exact: true }).click();
  await page.getByRole('heading', { name: '视频', exact: true }).waitFor();
  await page.getByRole('button', { name: '全部内容', exact: true }).click();
  await page.locator('.wiki-card').first().waitFor();
  await settle(page);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
});

test('choosing a different category from the workbench retains the previous list position', options, async t => {
  const { page } = await setup(t);
  await page.evaluate(() => window.scrollTo(0, 500));
  await page.waitForFunction(() => window.scrollY === 500);
  await page.waitForFunction(() => document.querySelector('.wiki-agent-entry')?.getAttribute('aria-disabled') === 'false');
  await page.getByRole('link', { name: 'Agent 工作台', exact: true }).click();
  await page.getByRole('main', { name: 'Agent 工作台', exact: true }).waitFor();
  await page.getByRole('button', { name: '视频', exact: true }).click();
  await page.getByRole('heading', { name: '视频', exact: true }).waitFor();
  await settle(page);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  await page.getByRole('button', { name: '全部内容', exact: true }).click();
  await page.locator('.wiki-card').first().waitFor();
  await settle(page);
  assert.equal(await page.evaluate(() => window.scrollY), 500);
});
