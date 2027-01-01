import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { chromium, createServer, fetch } from '../helpers/authenticatedServer.js';
import { stubWorkbenchModels } from '../helpers/workbenchModels.js';
import { resolveBrowserPath } from '../resolveBrowserPath.js';
import { defaultOrganizationConfig } from '../../src/shared/domain/organization.js';

const executablePath = resolveBrowserPath();

test('quick mixing reuses materials and original stories use the references, creative choices and history', { skip: !executablePath, timeout: 65000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-prompt-mixer-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const config = defaultOrganizationConfig();
  const executable = path.join(root, 'fake-codex.mjs');
  const refiner = path.join(root, 'refiner.mjs');
  await writeFile(refiner, "import './fake-codex.mjs';");
  await writeFile(path.join(root, 'agent-workbench.json'), JSON.stringify({ promptRefinerCodexExecutable: refiner }));
  config.executor.codexCli = { ...config.executor.codexCli, executable, codexHome: path.join(root, 'auth') };
  await writeFile(path.join(root, 'organization.json'), JSON.stringify(config));
  await writeFile(path.join(root, 'image-prompt-pool.json'), JSON.stringify({ rules: '暖色水彩',
    choices: { genre: 'life', framing: 'subject', outfit: 'original' }, moments: ['在船上剥橘子'], cameras: ['侧面近景'] }));
  await writeFile(executable, `
    import { createInterface } from 'node:readline';
    import { readFile } from 'node:fs/promises';
    import assert from 'node:assert/strict';
    if (!process.argv.includes('app-server')) process.exit(0);
    const send = message => console.log(JSON.stringify(message));
    const refining = process.argv[1].endsWith('refiner.mjs');
    for await (const line of createInterface({input: process.stdin})) {
      const { id, method, params } = JSON.parse(line);
      if (id == null) continue;
      const replies = {
        initialize: {userAgent: refining ? 'jiva/0.171.0-alpha.13' : 'jiva/0.159.0'},
        'account/read': {requiresOpenaiAuth:false},
        'model/list': {data:[{model:refining ? 'refiner-model' : 'workbench-model'}]},
        'thread/start': {thread:{id:'mixer'},model:params.model || 'default-model'},
      };
      send({ id, result: replies[method] || {} });
      if (method === 'turn/start') {
        assert.equal(refining, Boolean(params.outputSchema.properties.rationale));
        if (params.outputSchema.properties.rationale) assert.equal(params.model, params.input.length > 1 ? 'gpt-6.3-astra' : 'gpt-6.2-sol');
        else assert.equal(params.model, 'default-model');
        if (!params.outputSchema.properties.rationale) assert.match(params.input[0].text, /暖色水彩/);
        let message;
        if (params.outputSchema.properties.rationale) {
          const brief = params.input[0].text;
          assert.match(brief, /美术指导/);
          assert.match(brief, /关键|取舍/);
          if (params.input.length > 1) {
            assert.match(brief, /局部改图/);
            assert.match(brief, /作者指定的优化方向/);
            assert.match(brief, /写清各张参考图负责的特征/);
            assert.doesNotMatch(brief, /自动判断优化方向/);
            assert.match(brief, /只把图 2 的外套换成红色/);
            assert.ok(params.input[2].path.endsWith('reference-2.jpg'));
            message = { prompt: '仅将图 2 的外套改为红色，沿用衣褶的明暗。', rationale: '保留衣褶明暗可以让新颜色贴合布料。' };
          } else {
            assert.match(brief, /自动判断优化方向/);
            assert.match(brief, /雨夜的咖啡店/);
            message = { prompt: '用湿路面映出咖啡店的窗光。', rationale: '倒影将视线引向店面。' };
          }
        } else if (params.outputSchema.properties.story) {
          assert.match(params.input[0].text, /套色.*雕刻排线/);
          assert.match(params.input[0].text, /85mm/);
          assert.match(params.input[0].text, /对角线/);
          assert.match(params.input[0].text, /荒诞幽默/);
          assert.match(params.input[0].text, /创意服装/);
          assert.match(params.input[0].text, /从头到脚/);
          assert.equal(params.input.length, 3);
          for (const [index, item] of params.input.slice(1).entries()) {
            assert.equal(item.type, 'localImage');
            assert.ok(item.path.endsWith('reference-' + (index + 1) + '.jpg'));
            const image = await readFile(item.path);
            assert.equal(image.readUInt16BE(0), 0xffd8);
          }
          const another = params.input[0].text.includes('两张末班车票');
          message = another ? { title:'认领的雨伞', story:'两个人看着同一把伞。', prompt:'参考图 1 的人物蹲下检查伞柄。' }
            : { title:'两张末班车票', story:'两位乘客同时发现车票上的座位号相同。', prompt:'参考图 2 的人物举起两张相同车票，全身入镜。' };
        } else {
          assert.ok(params.outputSchema.properties.moments);
          message = params.input[0].text.includes('在渡口折纸船')
            ? { moments:['在雨后修船帆','在渡口折纸船'], cameras:['斜侧面','侧面近景'] }
            : { moments:['在渡口折纸船','在船上剥橘子'], cameras:['平视中景','侧面近景'] };
        }
        const text = JSON.stringify(message);
        send({method:'item/completed',params:{threadId:'mixer',item:{type:'agentMessage',text}}});
        send({method:'turn/completed',params:{threadId:'mixer',turn:{status:'completed'}}});
      }
    }`);
  app = await createServer({ port: 0, dataDir: root });
  const configure = value => fetch(new URL('/api/agent/settings', app.url), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const selectedDefault = { engine: 'codex-cli', model: 'gpt-6.2-sol' };
  const writes = await Promise.all([configure({ agentWorkbenchEnabled: false }), configure({ promptRefinerDefault: selectedDefault })]);
  assert.ok(writes.every(reply => reply.ok));
  const stored = JSON.parse(await readFile(path.join(root, 'agent-workbench.json'), 'utf8'));
  assert.equal(stored.agentWorkbenchEnabled, false);
  assert.deepEqual(stored.promptRefinerDefault, selectedDefault);
  assert.equal(stored.promptRefinerCodexExecutable, refiner);
  const catalogUrl = new URL('/api/agent/engines/codex-cli/models', app.url);
  assert.equal((await (await fetch(catalogUrl)).json()).models[0].id, 'workbench-model');
  catalogUrl.searchParams.set('purpose', 'prompt-refine');
  assert.equal((await (await fetch(catalogUrl)).json()).models[0].id, 'refiner-model');
  assert.equal((await configure({ promptRefinerDefault: { engine: 'unknown', model: 'bad' } })).status, 400);
  assert.ok((await configure({ agentWorkbenchEnabled: true })).ok);
  const implicit = await fetch(new URL('/api/agent/prompt-refine', app.url), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draft: '雨夜的咖啡店' }) });
  assert.equal((await implicit.json()).prompt, '用湿路面映出咖啡店的窗光。');
  for (const direction of [false, '长'.repeat(1601)]) {
    const invalid = await fetch(new URL('/api/agent/prompt-refine', app.url), { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ draft: '雨夜的咖啡店', direction }) });
    assert.equal(invalid.status, 400);
  }
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await stubWorkbenchModels(page);
  page.setDefaultTimeout(8000);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  const prompt = page.getByLabel('任务内容');
  const refine = page.getByRole('button', { name: '优化提示词', exact: true });
  const review = page.getByRole('dialog', { name: '优化提示词' });
  assert.equal(await refine.isDisabled(), true);
  await prompt.fill('雨夜的咖啡店');
  await refine.click();
  const focus = page.getByRole('combobox', { name: '优化方向', exact: true });
  await focus.selectOption({ label: '精简去重' });
  await page.getByRole('button', { name: '查看优化建议' }).click();
  await review.getByText('倒影将视线引向店面。').waitFor();
  await review.getByText('自动判断', { exact: true }).waitFor();
  assert.equal(await review.getByRole('button', { name: '采用提示词' }).count(), 0);
  assert.equal(await review.getByRole('button', { name: '重新优化' }).isEnabled(), true);
  assert.equal(await prompt.inputValue(), '雨夜的咖啡店');
  await review.getByRole('button', { name: '保留原稿' }).click();
  assert.equal(await prompt.inputValue(), '雨夜的咖啡店');
  await prompt.fill('已有描述');
  await prompt.evaluate(node => node.setSelectionRange(node.value.length, node.value.length));
  const open = page.getByRole('button', { name: '提示词生成器', exact: true });
  const dialog = page.getByRole('dialog', { name: '提示词生成器' });
  const draw = dialog.getByRole('button', { name: '随机拼一条' });
  let requests = 0;
  page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/prompt-pool')) requests++; });
  await open.click();
  await draw.click();
  assert.equal(requests, 0);
  await dialog.getByLabel('额外要求').fill('暖色水彩');
  const replyGate = Promise.withResolvers();
  t.after(() => replyGate.resolve());
  await page.route('**/api/agent/prompt-pool', async route => {
    if (route.request().method() === 'POST') await replyGate.promise;
    await route.continue();
  });
  await dialog.getByRole('button', { name: 'Agent 生成素材' }).click();
  await dialog.getByText('正在等 Agent 返回', { exact: false }).waitFor();
  await draw.click();
  const pendingPreview = await dialog.getByLabel('拼接结果').innerText();
  assert.equal(await dialog.getByRole('button', { name: '填入草稿' }).isEnabled(), true);
  await dialog.getByRole('button', { name: '后台继续' }).click();
  await open.getByText('后台生成中').waitFor();
  replyGate.resolve();
  await open.getByText('结果已就绪').waitFor();
  await open.click();
  await dialog.getByText('2 个情境 · 2 个镜头').waitFor();
  assert.equal(await dialog.getByLabel('拼接结果').innerText(), pendingPreview);
  await draw.click();
  await draw.click();
  const result = await dialog.getByLabel('拼接结果').innerText();
  assert.match(result, /^在(渡口折纸船|船上剥橘子)。[平侧].+。暖色水彩。$/);
  await dialog.getByRole('button', { name: '填入草稿' }).click();
  assert.equal(await prompt.inputValue(), '已有描述\n' + result);
  assert.equal(requests, 1);
  const sessions = await (await fetch(new URL('/api/agent/sessions', app.url))).json();
  assert.equal(sessions.sessions.length, 0);
  await open.click();
  await dialog.getByText('2 个情境 · 2 个镜头').waitFor();
  assert.equal(await dialog.getByLabel('额外要求').inputValue(), '暖色水彩');
  const batches = await (await fetch(new URL('/api/agent/prompt-library?kind=pool', app.url))).json();
  assert.equal(batches.items[0].rules, '暖色水彩');
  await dialog.getByRole('button', { name: '关闭提示词生成器' }).click();
  const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#4488aa' } }).png().toBuffer();
  await page.getByLabel('选择附件文件').setInputFiles(['甲.png', '乙.png'].map(name => ({ name, mimeType: 'image/png', buffer: png })));
  await open.click();
  await draw.click();
  assert.match(await dialog.getByLabel('拼接结果').innerText(), /^本张画面只选参考图 [12] 中的人物作为主角/);
  await dialog.getByText('荒诞幽默', { exact: true }).click();
  await dialog.getByText('创意换装', { exact: true }).click();
  await dialog.getByText('全身展示', { exact: true }).click();
  await dialog.getByLabel('画风', { exact: true }).selectOption('print');
  await dialog.getByLabel('镜头焦段').selectOption('portrait');
  await dialog.getByLabel('构图', { exact: true }).selectOption('diagonal');
  await draw.click();
  assert.match(await dialog.getByLabel('拼接结果').innerText(), /(?:全身|从头到脚).+创意服装/);
  assert.match(await dialog.getByLabel('拼接结果').innerText(), /雕刻排线.*85mm.*对角线/);
  await dialog.getByRole('button', { name: '存入素材库', exact: true }).click();
  await dialog.getByRole('button', { name: '已存入素材库' }).waitFor();
  await dialog.getByRole('button', { name: 'AI 原创', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 740 });
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  const stories = [];
  page.on('request', req => {
    if (req.url().endsWith('/prompt-story') && req.method() === 'POST') stories.push(req.postDataJSON());
  });
  await dialog.getByRole('button', { name: '从零写一个故事' }).click();
  await dialog.getByRole('heading', { name: '两张末班车票' }).waitFor();
  assert.equal(stories[0].references.length, 2);
  await dialog.getByRole('button', { name: '再写一个故事' }).click();
  await dialog.getByRole('heading', { name: '认领的雨伞' }).waitFor();
  assert.ok(stories[1].recent.some(text => text.includes('两张末班车票')));
  await dialog.getByLabel('尽量避免重复本对话的情境').uncheck();
  await dialog.getByRole('button', { name: '再写一个故事' }).click();
  await dialog.getByRole('heading', { name: '两张末班车票' }).waitFor();
  assert.deepEqual(stories[2].recent, []);
  await dialog.getByRole('button', { name: '填入草稿' }).click();
  assert.equal(await prompt.inputValue(), '已有描述\n' + result + '\n参考图 2 的人物举起两张相同车票，全身入镜。');
  assert.equal(await page.getByLabel('移除参考图', { exact: true }).count(), 2);
  await prompt.fill('只把图 2 的外套换成红色');
  await focus.selectOption({ label: '贴合参考图' });
  const models = page.getByRole('combobox', { name: '优化模型', exact: true });
  await models.locator('optgroup[label="Codex"] option', { hasText: 'refiner-model' }).waitFor({ state: 'attached' });
  await models.selectOption({ label: 'GPT-6.3-Astra' });
  await refine.click();
  await page.getByRole('button', { name: '查看优化建议' }).click();
  await review.getByText('保留衣褶明暗可以让新颜色贴合布料。').waitFor();
  await review.getByText('本次优化模型 · gpt-6.3-astra').waitFor();
  await review.getByRole('button', { name: '采用提示词' }).click();
  assert.equal(await prompt.inputValue(), '仅将图 2 的外套改为红色，沿用衣褶的明暗。');
  assert.equal(await page.getByLabel('移除参考图', { exact: true }).count(), 2);
  const afterRefinement = await (await fetch(new URL('/api/agent/sessions', app.url))).json();
  assert.equal(afterRefinement.sessions.length, 0);
  assert.equal(requests, 1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await page.getByRole('button', { name: '新建生图对话' }).click();
  assert.equal(await models.locator('option:checked').innerText(), 'GPT-6.3-Astra');
  await open.click();
  await dialog.getByLabel('创作预设').selectOption('霓虹电影剧照');
  assert.equal(await dialog.getByLabel('镜头焦段').inputValue(), 'street');
  await draw.click();
  assert.match(await dialog.getByLabel('拼接结果').innerText(), /胶片摄影.*35mm.*三层纵深.*霓虹光/);
  await dialog.getByRole('button', { name: '生成器素材库' }).click();
  const library = page.getByRole('dialog', { name: '生成器素材库' });
  await library.getByLabel('搜索').fill('认领的雨伞');
  await library.getByRole('button', { name: '打开故事和提示词' }).click();
  await dialog.getByRole('heading', { name: '认领的雨伞' }).waitFor();
  assert.equal(await dialog.getByLabel('镜头焦段').inputValue(), 'portrait');
  await dialog.getByRole('button', { name: '生成器素材库' }).click();
  await library.getByLabel('类型').selectOption('pool');
  await library.getByRole('button', { name: '用这批素材拼接' }).first().click();
  await draw.click();
  assert.match(await dialog.getByLabel('拼接结果').innerText(), /^在(渡口折纸船|船上剥橘子)/);
  await dialog.getByRole('button', { name: '生成器素材库' }).click();
  await library.getByLabel('类型').selectOption('quick');
  await library.getByRole('button', { name: '取回提示词' }).click();
  assert.match(await dialog.getByLabel('拼接结果').innerText(), /雕刻排线.*85mm.*对角线/);
  await dialog.getByRole('button', { name: '生成器素材库' }).click();
  await library.getByLabel('类型').selectOption('pool');
  await library.getByRole('button', { name: '用这批素材拼接' }).last().click();
  await dialog.getByText('1 个情境 · 1 个镜头').waitFor();
  await dialog.getByRole('button', { name: 'Agent 生成素材' }).click();
  await dialog.getByText('3 个情境 · 3 个镜头').waitFor();
  await page.close();
  await app.close();
  app = await createServer({ port: 0, dataDir: root });
  const restored = await (await fetch(new URL('/api/agent/prompt-library?kind=pool', app.url))).json();
  assert.deepEqual(restored.items.map(entry => entry.moments.length), [2, 2, 1]);
  assert.equal(restored.items.at(-1).id, 0);
  assert.equal((await (await fetch(new URL('/api/agent/prompt-library?kind=story', app.url))).json()).items.length, 3);
});

test('a background story follows its draft through navigation and only explicit cancellation stops a request', { skip: !executablePath, timeout: 45000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-mixer-background-'));
  const app = await createServer({ port: 0, dataDir: root });
  const browser = await chromium.launch({ executablePath, headless: true });
  const replies = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
  t.after(async () => {
    replies.forEach(reply => reply.resolve());
    await browser.close(); await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const session = await fetch(new URL('/api/agent/sessions/image', app.url), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: 'grok-build' }),
  });
  assert.ok(session.ok);
  const { id } = await session.json();
  const sessionUrl = new URL('/api/agent/sessions/' + id, app.url);
  const { draft: initial } = await (await fetch(sessionUrl)).json();
  const saved = await fetch(sessionUrl + '/draft', { method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision: initial.revision, text: '另一个对话', attachments: [] }) });
  assert.ok(saved.ok);
  const element = await fetch(new URL('/api/elements', app.url), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body: '等待时浏览的资料', tags: [] }) });
  assert.ok(element.ok);
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(6000);
  await stubWorkbenchModels(page);
  const inputs = [];
  await page.route('**/api/agent/prompt-story', async route => {
    const index = inputs.length;
    inputs.push(route.request().postDataJSON());
    await replies[index].promise;
    await route.fulfill({ json: { title: '雨夜排练' + index, story: '演员替缺席的搭档留着灯。', prompt: '聚光灯下的一把空椅。' } });
  });
  await page.goto(app.url + '#workbench');
  const openNew = page.getByRole('button', { name: '新建生图对话', exact: true });
  await openNew.click();
  const open = page.getByRole('button', { name: '提示词生成器', exact: true });
  const dialog = page.getByRole('dialog', { name: '提示词生成器' });
  const draft = page.getByLabel('任务内容');
  const begin = async name => {
    const sent = page.waitForRequest(req => req.url().endsWith('/prompt-story') && req.method() === 'POST');
    await dialog.getByRole('button', { name }).click(); await sent;
  };
  await open.click();
  await dialog.getByRole('button', { name: 'AI 原创' }).click();
  await dialog.getByLabel('额外要求').fill('黄昏');
  await begin('从零写一个故事');
  await dialog.getByLabel('额外要求').fill('清晨');
  await dialog.getByRole('button', { name: '快速拼接' }).click();
  await dialog.getByRole('button', { name: '随机拼一条' }).click();
  await page.keyboard.press('Escape');
  await open.getByText('后台生成中').waitFor();
  await draft.fill('我在等待时写的草稿');
  await page.locator('.workbench-recent').filter({ hasText: '生图对话' }).click();
  await open.click();
  assert.equal(await dialog.getByRole('button', { name: '快速拼接' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await dialog.getByLabel('额外要求').inputValue(), '');
  await dialog.getByRole('button', { name: '关闭提示词生成器' }).click();
  await draft.fill('另一个对话的文字');
  const nav = page.getByRole('complementary', { name: '内容导航' });
  await nav.getByRole('button', { name: '全部内容', exact: true }).click();
  await page.getByRole('button', { name: /打开内容：等待时浏览的资料/ }).waitFor();
  replies[0].resolve();
  await nav.getByRole('link', { name: 'Agent 工作台', exact: true }).click();
  await openNew.click();
  await open.getByText('结果已就绪').waitFor();
  assert.equal(await draft.inputValue(), '我在等待时写的草稿');
  await draft.evaluate(node => node.setSelectionRange(node.value.length, node.value.length));
  await open.click();
  await dialog.getByRole('heading', { name: '雨夜排练0' }).waitFor();
  assert.equal(inputs[0].rules, '黄昏');
  assert.equal(await dialog.getByLabel('额外要求').inputValue(), '清晨');
  await begin('再写一个故事');
  await dialog.getByRole('button', { name: '后台继续' }).click();
  await open.click();
  await dialog.getByRole('button', { name: '取消生成' }).click();
  await begin('再写一个故事');
  replies[1].resolve(); replies[2].resolve();
  await dialog.getByRole('heading', { name: '雨夜排练2' }).waitFor();
  assert.equal(inputs.length, 3);
  await dialog.getByRole('button', { name: '填入草稿' }).click();
  assert.equal(await draft.inputValue(), '我在等待时写的草稿\n聚光灯下的一把空椅。');
});

test('refinement keeps its draft and selected model while editing and navigating', { skip: !executablePath, timeout: 45000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-background-refinement-'));
  const previousHome = process.env.GROK_HOME;
  process.env.GROK_HOME = root;
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers());
  let browser, app;
  t.after(async () => {
    gates.forEach(gate => gate.resolve());
    await browser?.close(); await app?.close();
    if (previousHome === undefined) delete process.env.GROK_HOME;
    else process.env.GROK_HOME = previousHome;
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const config = defaultOrganizationConfig();
  config.executor.codexCli.model = 'configured-codex';
  config.chat.grokBuild.executable = path.join(root, 'grok.mjs');
  config.chat.grokBuild.model = 'grok-4.7';
  await writeFile(config.chat.grokBuild.executable, await readFile(new URL('../fixtures/grok-acp.txt', import.meta.url)));
  await writeFile(path.join(root, 'organization.json'), JSON.stringify(config));
  const promptRefinerDefault = { engine: 'codex-cli', model: 'gpt-6.2-sol' };
  await writeFile(path.join(root, 'agent-workbench.json'), JSON.stringify({ promptRefinerDefault }));
  await writeFile(path.join(root, 'fixture-answer.txt'), JSON.stringify({ prompt: '窗边一盏灯。', rationale: '暖光把目光引向窗边。' }));
  app = await createServer({ port: 0, dataDir: root });
  const session = await fetch(new URL('/api/agent/sessions/image', app.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: 'grok-build' }) });
  assert.ok(session.ok);
  const sessionUrl = new URL('/api/agent/sessions/' + (await session.json()).id, app.url);
  const { draft: initial } = await (await fetch(sessionUrl)).json();
  assert.ok((await fetch(sessionUrl + '/draft', { method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision: initial.revision, text: '另一份草稿', attachments: [] }) })).ok);
  assert.ok((await fetch(new URL('/api/elements', app.url), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body: '优化时查看的素材', tags: [] }) })).ok);
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(7000);
  await stubWorkbenchModels(page);
  const inputs = [];
  await page.route('**/api/agent/prompt-refine', async route => {
    const index = inputs.length;
    inputs.push(route.request().postDataJSON());
    await gates[index].promise;
    if (index === 0) await route.continue();
    else await route.fulfill({ json: { prompt: '建议版本 ' + index, rationale: '突出主体。' } });
  });
  await page.goto(app.url + '#workbench');
  const openNew = page.getByRole('button', { name: '新建生图对话', exact: true });
  const draft = page.getByLabel('任务内容');
  const models = page.getByRole('combobox', { name: '优化模型' });
  const focus = page.getByRole('combobox', { name: '优化方向', exact: true });
  const note = page.getByRole('textbox', { name: '自定义优化方向' });
  const suggestions = page.getByRole('button', { name: '查看优化建议' });
  const review = page.getByRole('dialog', { name: '优化提示词' });
  const start = async name => {
    const sent = page.waitForRequest(req => req.url().endsWith('/prompt-refine'));
    await page.getByRole('button', { name, exact: true }).click();
    await sent;
  };
  await openNew.click();
  assert.equal(await models.locator('option:checked').innerText(), '默认 · gpt-6.2-sol');
  await models.selectOption({ label: 'grok-4.6' });
  await draft.fill('窗边的灯');
  await focus.selectOption('custom');
  await note.fill('   ');
  assert.equal(await page.getByRole('button', { name: '优化提示词', exact: true }).isDisabled(), true);
  await note.fill('只交代暖光落在窗台的位置。');
  await start('优化提示词');
  assert.equal(await review.count(), 0);
  await draft.fill('灯旁有本书');
  await note.fill('只写灯与书的距离。');
  await models.selectOption({ label: 'fixture-model' });
  await page.locator('.workbench-recent').filter({ hasText: '生图对话' }).click();
  await draft.fill('另一份草稿');
  assert.equal(await focus.inputValue(), '');
  assert.equal(await page.getByRole('button', { name: '取消优化' }).count(), 0);
  const nav = page.getByRole('complementary', { name: '内容导航' });
  await nav.getByRole('button', { name: '全部内容', exact: true }).click();
  await page.getByRole('button', { name: /打开内容：优化时查看的素材/ }).waitFor();
  gates[0].resolve();
  await nav.getByRole('link', { name: 'Agent 工作台', exact: true }).click();
  await openNew.click();
  assert.equal(await note.inputValue(), '只写灯与书的距离。');
  assert.equal(await models.locator('option:checked').innerText(), 'fixture-model');
  await suggestions.click();
  await review.getByText('本次优化模型 · grok-4.6').waitFor();
  await review.getByText('只交代暖光落在窗台的位置。', { exact: true }).waitFor();
  await review.getByText('暖光把目光引向窗边。').waitFor();
  assert.equal(await review.getByRole('button', { name: '采用提示词' }).count(), 0);
  assert.equal(await draft.inputValue(), '灯旁有本书');
  const configured = (await readFile(path.join(root, 'acp-config.ndjson'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(configured.find(entry => entry.configId === 'model').value, 'grok-4.6');
  const grokInputs = await readFile(path.join(root, 'acp-inputs.ndjson'), 'utf8');
  assert.match(grokInputs, /只交代暖光落在窗台的位置。/);
  assert.doesNotMatch(grokInputs, /只写灯与书的距离。/);
  await start('重新优化');
  await page.getByRole('button', { name: '取消优化' }).click();
  await start('优化提示词');
  gates[2].resolve();
  await suggestions.click();
  await review.getByText('本次优化模型 · fixture-model').waitFor();
  gates[1].resolve();
  await review.getByRole('button', { name: '采用提示词' }).click();
  assert.equal(await draft.inputValue(), '建议版本 2');
  assert.deepEqual(inputs.map(input => input.direction), ['只交代暖光落在窗台的位置。', '只写灯与书的距离。', '只写灯与书的距离。']);
  assert.deepEqual(inputs.map(({ draft, selection }) => [draft, selection.engine, selection.model]), [
    ['窗边的灯', 'grok-build', 'grok-4.6'],
    ['灯旁有本书', 'codex-cli', 'fixture-model'],
    ['灯旁有本书', 'codex-cli', 'fixture-model'],
  ]);
});

test('settings exposes the refiner default, applies saves live and can restore the shared text model', { skip: !executablePath, timeout: 45000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jiva-refiner-settings-'));
  let app, browser;
  t.after(async () => { await browser?.close(); await app?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const file = path.join(root, 'agent-workbench.json');
  const original = { engine: 'codex-cli', model: 'gpt-6.2-sol' };
  await writeFile(file, JSON.stringify({ agentWorkbenchEnabled: true, promptRefinerDefault: original }));
  app = await createServer({ port: 0, dataDir: root });
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await stubWorkbenchModels(page);
  page.setDefaultTimeout(7000);
  await page.goto(app.url + '#workbench');
  await page.getByRole('button', { name: '新建生图对话' }).click();
  const picker = page.getByRole('combobox', { name: '优化模型', exact: true });
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  const nav = settings.getByRole('navigation', { name: '设置分类' });
  const model = settings.getByLabel('默认优化模型', { exact: true });
  const save = settings.getByRole('button', { name: '保存', exact: true });
  const close = settings.getByRole('button', { name: '关闭设置' });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await nav.getByRole('button', { name: /工作台与提示词/ }).click();
  assert.equal(await model.inputValue(), original.model);
  assert.equal(await model.evaluate(input => Array.from(input.list.options).filter(option => option.value === 'gpt-6.3-astra').length), 1);
  await model.fill('draft-only');
  await close.click();
  await page.getByRole('button', { name: '放弃改动并关闭' }).click();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).promptRefinerDefault, original);
  await picker.selectOption('settings');
  await model.fill('gpt-6.3-astra');
  await save.click();
  await settings.getByText('所有改动已保存').waitFor();
  await close.click();
  assert.equal(await picker.locator('option:checked').innerText(), '默认 · gpt-6.3-astra');
  await picker.selectOption({ label: 'fixture-model' });
  await picker.selectOption('settings');
  await settings.getByLabel('默认文字引擎').selectOption('');
  await settings.getByRole('button', { name: '设置工作台共用文字模型' }).click();
  await settings.getByLabel('共用文字引擎').selectOption('grok-build');
  await settings.getByLabel('Grok 默认模型', { exact: true }).fill('grok-shared');
  await save.click();
  await settings.getByText('所有改动已保存').waitFor();
  await close.click();
  assert.equal(await picker.locator('option:checked').innerText(), 'fixture-model');
  await picker.selectOption('');
  assert.equal(await picker.locator('option:checked').innerText(), '默认 · grok-shared');
  await page.close();
  await app.close();
  app = await createServer({ port: 0, dataDir: root });
  const state = await (await fetch(new URL('/api/agent/status', app.url))).json();
  assert.equal(state.promptRefinerOverride, null);
  assert.deepEqual(state.promptRefinerDefault, { engine: 'grok-build', model: 'grok-shared' });
  assert.equal(state.agentWorkbenchEnabled, true);
});
