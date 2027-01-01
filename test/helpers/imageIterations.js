import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { defaultOrganizationConfig } from '../../src/shared/domain/organization.js';
import { createServer } from './authenticatedServer.js';

export const originalImagePrompt = '主角的外观和整套服饰只取自所附设定图。逐件保留原款式、剪裁、配色、材质、图案、穿法、层次、覆盖范围、鞋袜和配饰，不增减、不替换、不混搭。衣物随姿态自然形变，按取景和遮挡呈现。其他人物的衣着只属于各自。构图、人物关系与大小、透视和光影按下文还原。\n主角在左侧前景，侧身朝右，腰部以下出画。\n横幅中景，平视。右后方穿雨衣的男子撑着蓝伞，海面逆光。';

export async function imageIterationFixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jiva-image-iterations-'));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const config = defaultOrganizationConfig();
  const executable = path.join(dataDir, 'compare.mjs');
  config.executor.codexCli = { ...config.executor.codexCli, executable, codexHome: path.join(dataDir, 'auth') };
  await writeFile(path.join(dataDir, 'organization.json'), JSON.stringify(config));
  await writeFile(path.join(dataDir, 'agent-workbench.json'), JSON.stringify({ promptRefinerDefault: { engine: 'codex-cli', model: 'compare' } }));
  await writeFile(executable, `
    import { createInterface } from 'node:readline';
    import { readFile } from 'node:fs/promises';
    import assert from 'node:assert/strict';
    if (!process.argv.includes('app-server')) process.exit(0);
    const send = value => console.log(JSON.stringify(value));
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      if (id == null) continue;
      const replies = { initialize:{userAgent:'jiva/0.171.0-alpha.13'}, 'account/read':{requiresOpenaiAuth:false},
        'model/list':{data:[{model:'compare'}]}, 'thread/start':{thread:{id:'images'},model:params.model} };
      send({ id, result: replies[method] || {} });
      if (method !== 'turn/start') continue;
      const brief = params.input[0].text, review = !!params.outputSchema.properties.preferCurrent;
      const verify = !!params.outputSchema.properties.choice;
      const cleanup = !!params.outputSchema.properties.remove;
      const switched = brief.includes('切换对比模型') && (brief.includes('用户要求继续迭代') || brief.includes('本轮为第 2 轮'));
      assert.equal(params.model, switched ? 'gpt-6.3-astra' : brief.includes('指定模型') ? 'choice' : 'compare');
      const sheets = Number(brief.match(/前 ([0-9]+) 张设定图/)?.[1]);
      assert.equal(params.input.length, cleanup ? 1 : !review ? 2 : sheets + (brief.includes('此前最佳成图') ? 4 : 3));
      assert.equal(params.outputSchema.properties.prompt, undefined);
      for (const image of params.input.slice(1)) assert.equal((await readFile(image.path)).readUInt16BE(0), 0xffd8);
      if (review && brief.includes('等待取消')) continue;
      const round = Number(brief.match(/本轮为第 ([0-9]+) 轮/)?.[1]);
      const scale = {focus:'人物大小', anchor:'左侧前景', detail:'左侧前景的主角约占画面高度的四分之三。'};
      const relative = {...scale, detail:'左侧前景的主角比右后方的男子大约一倍。'};
      const light = {focus:'光影', anchor:'逆光', detail:'逆光从左后方照入，人物正面大面积落在阴影中。'};
      const wardrobeTest = brief.includes('核对穿搭测试');
      const persistentMismatch = brief.includes('反复穿搭偏差');
      const repairShot = brief.includes('构图分支测试');
      const continuing = brief.includes('用户要求继续迭代');
      if (continuing) {
        assert.ok(brief.includes('此前尝试及成图反馈'));
        if (brief.includes('追加时取消')) continue;
      }
      const outfit = {款式与剪裁:'一致',配色与图案:'一致',材质:'一致',穿法与层次:'一致',鞋袜:'不可见',配饰:'一致'};
      if (persistentMismatch ? round < 4 : wardrobeTest ? round === 1 : round === 2) outfit.款式与剪裁 = '不符';
      const composition = {镜头与构图:'接近',人物关系:'接近',人物大小:'接近',透视:'接近',光影:'接近',场景与画风:'接近',主角外观:'接近',额外要求:'接近',
        人体结构:'接近',画面自然度:'接近',画面美感:'接近'};
      if (repairShot) {
        if (round === 1) composition.人物大小 = '明显偏差';
      } else if (brief.includes('已满意')) {
        composition.人物大小 = '小差异';
        outfit.配饰 = '小差异';
      } else if (!wardrobeTest && !persistentMismatch) {
        if (round < 3) composition.人物大小 = '明显偏差';
        composition.光影 = '明显偏差';
      }
      if (round >= 3 && !repairShot && !persistentMismatch) assert.ok(brief.includes(scale.detail) && brief.includes(relative.detail));
      if (verify) assert.ok(!brief.includes('本轮成图'));
      const supportingOutfits = ['右后方穿雨衣的男子'];
      const leak = '主角身穿黄色连衣裙。';
      if (review || verify) assert.ok(!brief.includes(leak));
      const value = cleanup ? { remove: [leak], supportingOutfits } : verify ? {choice:1} :
        !review ? {subject:brief.includes('反推异常') ? '' : '主角在左侧前景，侧身朝右，腰部以下出画。', supportingOutfits,
          scene:(wardrobeTest ? leak : '') + '横幅中景，平视。右后方穿雨衣的男子撑着蓝伞，海面逆光。'} : brief.includes('评估异常') ? {} :
        {composition, outfit, preferCurrent:wardrobeTest || round === 1 || round === 3, rationale:round === 1 ? '主角在画面中偏小。' : '上一版的人物更准确。',
          suggestions:repairShot ? [{...scale,action:'替换',detail:'左侧前景，约占画高四分之三'}] :
            continuing ? [scale,relative,light] : round === 1 ? [scale] : round === 3 ? [light] : [scale,relative],
          prompt:'长发女性独自坐在山顶，改成侧光。'};
      send({method:'item/completed',params:{threadId:'images',item:{type:'agentMessage',text:JSON.stringify(value)}}});
      send({method:'turn/completed',params:{threadId:'images',turn:{status:'completed'}}});
    }`);
  const png = background => sharp({ create: { width: 96, height: 128, channels: 3, background } }).png().toBuffer();
  const character = await png('#19506c'), target = await png('#edc975');
  const calls = [], codexCalls = [];
  const start = async () => {
    app = await createServer({ port: 0, dataDir, async openWorkbenchEngine(settings, callbacks) {
      return { sessionId: 'fixture-codex', version: 'test', capabilities: {}, cancel() {}, async close() {},
        async prompt(text, delivery, images) {
          codexCalls.push({ text, sessionId: callbacks.sessionId, images, engine: callbacks.engine,
            model: settings.codexCli?.model, restricted: callbacks.restricted, imageConversation: callbacks.imageConversation });
          delivery('attempted');
          await callbacks.onEvent('image.generated', { itemId: 'trial', bytes: await png('#c672a7') });
          return { stopReason: 'end_turn' };
        } };
    }, workbenchImageExecutor: {
      async generate({ prompt, referencePaths }, { onDispatch }) {
        const images = await Promise.all(referencePaths.map(file => readFile(file)));
        calls.push({ prompt, images });
        onDispatch();
        return { bytes: await png(calls.length % 2 ? '#adcccc' : '#a59083') };
      },
    } });
    return app;
  };
  return { app: await start(), start, character, target, calls, codexCalls };
}
