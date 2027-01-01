import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reversePrompt } from '../../src/server/application/agentWorkbench/reversePrompt.js';
import { drawingInput, imageGuide } from '../../src/server/application/agentWorkbench/imageGuide.js';
import { selectAlternatives } from '../../src/server/application/agentWorkbench/referenceComposition.js';

const binding = '主角的外观和整套服饰只取自所附设定图。逐件保留原款式、剪裁、配色、材质、图案、穿法、层次、覆盖范围、鞋袜和配饰，不增减、不替换、不混搭。衣物随姿态自然形变，按取景和遮挡呈现。其他人物的衣着只属于各自。构图、人物关系与大小、透视和光影按下文还原。\n';
const subject = '主角位于左侧前景，侧身朝右，人物从头顶到腰部占据画面大半高度。';
const scene = '横幅近景，右侧短发女性穿着红色长裙，左手握住杯柄，后面有一名戴眼镜的男子。灰蓝色的海面逆光闪烁。';
const supportingOutfits = ['右侧短发女性穿着红色长裙', '戴眼镜的男子'];
const original = binding + subject + '\n' + scene;
const current = { round: 1, prompt: original, image: 'trial', notes: [] };
const scale = { focus: '人物大小', anchor: '左侧前景', detail: '左侧前景的主角约占画面高度的四分之三。' };
const outfit = { 款式与剪裁: '一致', 配色与图案: '一致', 材质: '一致', 穿法与层次: '一致', 鞋袜: '不可见', 配饰: '一致' };
const matched = { 镜头与构图: '接近', 人物关系: '接近', 人物大小: '接近', 透视: '接近', 光影: '接近',
  场景与画风: '接近', 主角外观: '接近', 额外要求: '接近', 人体结构: '接近', 画面自然度: '接近', 画面美感: '接近' };
const review = { composition: { ...matched, 人物大小: '明显偏差' }, outfit, preferCurrent: true, rationale: '主角在画面中偏小。', suggestions: [scale] };
const comparison = { original, characters: ['A', 'B'], target: 'target', current };

test('guide slots keep every character, tag Qwen inputs in order and prefer the appropriate image at capacity', () => {
  const options = { targetId: 81, baseId: 82, baseRound: 3, focus: '人物大小' };
  const guide = imageGuide('comfyui-qwen', 2, options);
  const reusable = { text: '场景', artifactIds: [1, 2], imageGuide: guide };
  const input = drawingInput(reusable);
  assert.deepEqual(input.artifactIds, [1, 2, 81, 82]);
  assert.match(input.text, /<image1>、<image2>是同一位主角/);
  assert.match(input.text, /<image3>是构图参考/);
  assert.match(input.text, /<image4>是待修改的底图/);
  assert.deepEqual(reusable.artifactIds, [1, 2]);
  assert.equal(reusable.text, '场景');
  for (const [engine, max] of [['comfyui-qwen', 6], ['codex-cli', 5], ['grok-build', 8], ['codex-direct', 5], ['antigravity-image', 5]]) {
    assert.equal(imageGuide(engine, max, options), undefined);
    const shot = imageGuide(engine, max - 1, options);
    assert.equal(shot.targetId, 81);
    assert.equal(shot.baseId, undefined);
    const edit = imageGuide(engine, max - 1, { ...options, focus: '主角服饰' });
    assert.equal(edit.baseId, 82);
    assert.equal(edit.targetId, undefined);
  }
});

test('separate composition and character winners can survive alongside an overall recommendation', () => {
  const selected = { turnId: 40, ratings: { ...matched, 透视: '明显偏差', 主角外观: '明显偏差' }, outfit: { visible: ['配饰'], mismatches: [] } };
  const shot = { turnId: 41, ratings: matched, outfit: { visible: ['配饰'], mismatches: ['配饰'] } };
  const character = { turnId: 42, ratings: { ...matched, 光影: '严重偏差' }, outfit: selected.outfit };
  assert.deepEqual(selectAlternatives([{ turnId: 39 }, selected, shot, character], 40), { compositionTurnId: 41, characterTurnId: 42 });
});

test('a local replacement is verified against only the target and cannot smuggle in character details', async () => {
  const edit = { ...scale, action: '替换', anchor: '占据画面大半高度', detail: '约占画面高度的四分之三' };
  const edits = [edit, { ...edit, detail: '穿红裙，占据画面一半' }, { ...edit, detail: '长发落到腰部' }];
  const result = await reversePrompt(async (brief, schema, images) => {
    if (!schema.properties.choice) return { ...review, suggestions: edits };
    assert.deepEqual(images, ['target']);
    assert.match(brief, /替换正文/);
    assert.doesNotMatch(brief, /穿红裙|长发落到腰部/);
    return { choice: 1 };
  }, comparison);
  assert.equal(result.next.prompt, original.replace(edit.anchor, edit.detail));
  assert.equal(result.next.original, result.next.prompt);
  assert.deepEqual(result.next.notes, []);
  const vetoed = await reversePrompt(async (_, schema) => schema.properties.choice ? { choice: 0 } : { ...review, suggestions: edits }, comparison);
  assert.equal(vetoed.next.prompt, original);
});

test('after two unsuccessful corrections only the target is shown for a fresh reusable scene', async () => {
  const issues = [{ focus: '人物大小', level: '明显偏差' }];
  const best = { ...current, notes: [{ focus: '主角外观', detail: '主角的面部严格沿用所附设定图。' }], issues, outfit: { visible: [], mismatches: [] } };
  const history = [{ fromRound: 1, round: 2, focus: '人物大小', issues, bestRound: 1 }];
  const trial = { ...current, fromRound: 1, round: 3, focus: '人物大小' };
  const calls = [];
  const result = await reversePrompt(async (brief, schema, images) => {
    calls.push(images);
    if (schema.properties.composition) return { ...review, preferCurrent: false, rationale: '主角的银色长发偏长' };
    assert.ok(schema.properties.subject);
    assert.match(brief, /连续修正未解决人物大小/);
    assert.doesNotMatch(brief, /银色长发|主角的面部严格沿用/);
    return { subject: '主角在前景，占画高四分之三。', scene, supportingOutfits };
  }, { ...comparison, current: trial, best, history });
  assert.deepEqual(calls.at(-1), ['target']);
  assert.equal(calls.length, 2);
  assert.equal(result.next.recomposed, true);
  assert.equal(result.next.fromRound, 1);
  assert.equal(result.next.prompt, binding + '主角在前景，占画高四分之三。\n' + scene);
  assert.deepEqual(result.next.notes, []);
});

test('quality defects block satisfaction without writing trial-specific anatomy or wardrobe to the prompt', async () => {
  for (const key of ['人体结构', '画面自然度', '画面美感']) {
    const result = await reversePrompt(async () => ({ ...review, composition: { ...matched, [key]: '明显偏差' },
      suggestions: [{ ...scale, focus: key, detail: '左侧前景的主角穿白色外套。' }] }), comparison);
    assert.equal(result.satisfied, false);
    assert.equal(result.next.focus, key);
    assert.doesNotMatch(result.next.prompt, /白色外套/);
  }
});

test('a serious framing error takes precedence over a minor rendering defect', async () => {
  const result = await reversePrompt(async (_, schema) => schema.properties.choice ? { choice: 1 }
    : { ...review, composition: { ...matched, 人物大小: '严重偏差', 画面美感: '明显偏差' } }, comparison);
  assert.equal(result.next.focus, '人物大小');
  assert.equal(result.next.prompt, original + '\n' + scale.detail);
});

test('repeated character and quality failures drop the base without rewriting the scene', async () => {
  for (const focus of ['主角外观', '主角服饰', '人体结构']) {
    const clothes = focus === '主角服饰';
    const issues = clothes ? [] : [{ focus, level: '明显偏差' }];
    const outfitMismatches = clothes ? ['配饰'] : [];
    const history = [{ round: 2, fromRound: 1, bestRound: 2, focus, issues, outfitMismatches }];
    const best = { ...current, round: 2, issues, outfit: { visible: ['配饰'], mismatches: outfitMismatches } };
    const trial = { ...current, round: 3, fromRound: 2, focus };
    const { next } = await reversePrompt(async (_, schema) => {
      assert.ok(schema.properties.composition);
      return { ...review, composition: clothes ? matched : { ...matched, [focus]: '明显偏差' },
        outfit: clothes ? { ...outfit, 配饰: '不符' } : outfit };
    }, { ...comparison, guided: true, history, current: trial, best });
    assert.equal(next.restartFocus, focus);
    assert.equal(next.prompt, original);
    assert.deepEqual(next.notes, []);
  }
});

test('one target-only extraction keeps all secondary people and asks for visible geometry, independent of the character sheets', async () => {
  const requests = [];
  const run = async (brief, schema, images) => {
    requests.push({ brief, schema, images });
    return { subject, scene, supportingOutfits };
  };
  for (const sheet of ['sheet-A', 'sheet-B']) {
    const answer = await reversePrompt(run, { target: 'target', referenceCount: 1, characters: [sheet] });
    assert.deepEqual(answer, { prompt: original });
  }
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(requests[0].images, ['target']);
  assert.match(requests[0].brief, /其他女性均照原图保留/);
  assert.match(requests[0].brief, /不推断事件、意图/);
  assert.match(requests[0].brief, /不能把靠近写成触碰/);
  assert.match(requests[0].brief, /镜头与构图.*宽高比.*景别/);
  assert.match(requests[0].brief, /人物关系.*前后.*遮挡/);
  assert.match(requests[0].brief, /人物大小.*占画面的比例/);
  assert.match(requests[0].brief, /透视.*机位.*空间纵深/);
  assert.match(requests[0].brief, /光影.*主光方向.*明暗/);
  assert.doesNotMatch(requests[0].brief, /手指落点|眼睑和嘴角|逐项还原/);
  assert.match(requests[0].brief, /直接略过用于打码的马赛克或像素化遮罩/);
  assert.match(requests[0].brief, /不要写去除或避免它的指令/);
  assert.match(requests[0].brief, /即使用衣着定位人物，也只用于定位/);
  assert.ok(requests[0].schema.required.includes('supportingOutfits'));
});

test('appearance cleanup omits only the lead description before the first render, preserving the rest verbatim', async () => {
  const example = '有灰蓝眼睛、深棕长发，佩戴金色耳坠，';
  const calls = [], selection = { engine: 'codex-cli', model: 'test' }, { signal } = new AbortController();
  const run = async (brief, schema, images, receivedSignal, receivedSelection) => {
    assert.equal(receivedSignal, signal);
    assert.deepEqual(receivedSelection, selection);
    calls.push(images);
    if (images.length) return { subject: subject.replace('主角', '主角' + example), scene, supportingOutfits };
    assert.ok(brief.includes(example));
    assert.ok(!brief.includes(scene));
    assert.deepEqual(schema.required, ['remove']);
    return { remove: [example], subject: '主角背向画面。', scene: '被改成夜景。' };
  };
  const result = await reversePrompt(run, { target: 'target', referenceCount: 1, selection }, signal);
  assert.equal(result.prompt, original);
  assert.deepEqual(calls, [['target'], []]);
  await assert.rejects(reversePrompt(async () => ({ subject: example, scene }), { target: 'target' }), { code: 'INVALID_PROMPT' });
  await assert.rejects(reversePrompt(async () => ({ subject: example + subject, scene, remove: ['编造的内容'] }),
    { target: 'target' }), { code: 'INVALID_PROMPT' });
});

test('Qwen sheets bind to one lead regardless of the number of other people', async () => {
  const input = { target: 'target', referenceCount: 2, qwen: true, rules: '替换前景人物' };
  const { prompt } = await reversePrompt(async () => ({ subject, scene, supportingOutfits }), input);
  assert.equal(prompt, original.replace('所附设定图', '<image1>、<image2>'));
});

test('switching Qwen or the number of sheets only changes the generated reference prefix', async () => {
  const previous = { original, notes: [scale], referenceCount: 1 };
  const noModelCall = () => assert.fail('a known reference prefix should not trigger extraction or cleanup');
  const indexed = await reversePrompt(noModelCall, { previous, referenceCount: 2, qwen: true });
  assert.equal(indexed.prompt, original.replace('所附设定图', '<image1>、<image2>') + '\n' + scale.detail);
  const single = await reversePrompt(noModelCall, { previous: { ...indexed, referenceCount: 2 }, referenceCount: 1, qwen: true });
  assert.equal(single.prompt, original.replace('所附设定图', '<image1>') + '\n' + scale.detail);
  const generic = await reversePrompt(noModelCall, { previous: single, referenceCount: 1, qwen: false });
  assert.equal(generic.prompt, original + '\n' + scale.detail);
});

test('clothing used to locate the lead never enters either prompt paragraph, but supporting outfits stay intact', async () => {
  const lead = '穿着白色吊带裙，', leak = '她的白色裙摆位于画面下沿。';
  const input = { target: 'target', rules: '只替换穿着白色吊带裙的女性，其他人保持原样' };
  const run = async (brief, schema, images) => {
    if (images.length) return { subject: subject.replace('主角', '主角' + lead), scene: scene + leak,
      supportingOutfits: [...supportingOutfits, leak.slice(0, -1)] };
    assert.ok(schema.properties.remove);
    return brief.includes(leak) ? { remove: [leak], supportingOutfits } : { remove: [lead] };
  };
  assert.equal((await reversePrompt(run, input)).prompt, subject + '\n' + scene);
  assert.equal((await reversePrompt(run, { ...input, referenceCount: 1 })).prompt, original);
  for (const bad of ['主角的蓝色西装', '她的白色长裙', '米色吊带', '黑色长靴', '深蓝色女式外套']) {
    await assert.rejects(reversePrompt(async () => ({ subject, scene: scene + bad, remove: [],
      supportingOutfits: [...supportingOutfits, bad] }), input), { code: 'INVALID_PROMPT' });
  }
});

test('a hair color in the locator is removed from both paragraphs and legacy adjustments, keeping supporting characters', async () => {
  const input = { target: 'target', rules: '只替换左侧银色长发的女性', referenceCount: 1 };
  const trait = '留着银色长发，', leak = '主角留着银发。';
  const clean = async (_, schema, images) => {
    if (images.length) return { subject: subject.replace('主角', '主角' + trait), scene: leak + scene, supportingOutfits };
    assert.ok(schema.properties.remove);
    return schema.properties.supportingOutfits ? { remove: [leak], supportingOutfits } : { remove: [trait] };
  };
  assert.equal((await reversePrompt(clean, input)).prompt, original);
  const previous = { original: original + leak, referenceCount: 1, notes: [scale, { focus: '光影', detail: '银色长发逆光。' }] };
  assert.equal((await reversePrompt(clean, { ...input, previous })).prompt, original + '\n' + scale.detail);
  for (const ref of ['参考原图', '见图一', '按<image3>绘制']) {
    await assert.rejects(reversePrompt(async () => ({ subject, scene: scene + ref, supportingOutfits }), input), { code: 'INVALID_PROMPT' });
  }
});

test('continuation refreshes the sheet binding and excludes legacy clothing in the text and adjustments', async () => {
  const header = '主角的外观和整套穿搭严格以所附设定图为准，其余画面按下文还原。\n';
  const leak = '主角身穿灰色外套。';
  const previous = { original: header + subject + '\n' + leak + scene, notes: [
    { focus: '光影', detail: '主角的蓝色袖口明亮。' }, { focus: '主角服饰', detail: '主角穿着黑色夹克。' }, scale,
  ] };
  const result = await reversePrompt(async (brief, schema, images) => {
    assert.deepEqual(images, []);
    assert.ok(schema.properties.remove);
    assert.ok(brief.includes(leak));
    return { remove: [leak], supportingOutfits };
  }, { previous, referenceCount: 1 });
  assert.deepEqual(result, { original, notes: [scale], prompt: original + '\n' + scale.detail });
  assert.ok(previous.original.includes(leak));
});

test('the reviewer cannot introduce target wardrobe through lighting, framing or past feedback', async () => {
  const history = [{ round: 1, rationale: '原图主角身穿橙色夹克。', detail: '主角的黑色靴子位于左下角。' }];
  const run = async (brief, schema) => {
    assert.doesNotMatch(brief, /橙色夹克|黑色靴子/);
    if (schema.properties.choice) {
      assert.doesNotMatch(brief, /白色袖口|蓝色吊带/);
      assert.ok(brief.includes(scale.detail));
      return { choice: 1 };
    }
    return { ...review, suggestions: [{ ...scale, detail: '左侧前景的蓝色吊带占据画面一半。' },
      { ...scale, detail: '左侧前景的白色袖口靠近画面边缘。' }, scale] };
  };
  const result = await reversePrompt(run, { ...comparison, history });
  assert.equal(result.next.prompt, original + '\n' + scale.detail);
});

test('a wrong outfit cannot replace a matching outfit and is corrected before camera details', async () => {
  const mismatch = { ...outfit, 款式与剪裁: '不符' };
  const first = await reversePrompt(async () => ({ ...review, outfit: mismatch }), comparison);
  assert.equal(first.next.focus, '主角服饰');
  assert.equal(first.satisfied, false);
  assert.ok(!first.next.prompt.includes(scale.detail));
  const best = { ...current, issues: [{ focus: '镜头与构图', level: '严重偏差' }], outfit: { visible: ['款式与剪裁'], mismatches: [] } };
  const betterShot = await reversePrompt(async () => ({ ...review, composition: matched, outfit: mismatch }),
    { ...comparison, current: { ...current, round: 2 }, best, last: true });
  assert.equal(betterShot.preferCurrent, false);
  assert.equal(betterShot.satisfied, false);
});

test('significant wardrobe drift remains actionable after the overall composition matches', async () => {
  const mismatch = { ...outfit, 配色与图案: '不符', 穿法与层次: '不符', 配饰: '不符' };
  let calls = 0;
  const result = await reversePrompt(async (brief, schema) => {
    calls++;
    assert.ok(schema.required.includes('outfit'));
    assert.match(brief, /明显换款/);
    return { ...review, composition: matched, outfit: mismatch, rationale: '误用了白色衬衫。' };
  }, comparison);
  assert.equal(calls, 1);
  assert.equal(result.satisfied, false);
  assert.deepEqual(result.outfit.mismatches, ['配色与图案', '穿法与层次', '配饰']);
  assert.equal(result.next.focus, '主角服饰');
  assert.ok(result.next.prompt.startsWith(original));
  const correction = result.next.prompt.slice(original.length);
  assert.match(correction, /设定图.*固有色.*内外层.*配饰/);
  assert.doesNotMatch(correction, /白色衬衫|鞋袜/);
  await assert.rejects(reversePrompt(async () => ({ ...review, outfit: {} }), comparison), { code: 'INVALID_REVIEW' });
});

test('a verified outfit wins over a mismatched one, but hiding the problem does not count as fixing it', async () => {
  const best = { ...current, image: 'best', issues: [], outfit: { visible: ['配饰'], mismatches: ['配饰'] } };
  const input = { ...comparison, current: { ...current, round: 2 }, best, last: true };
  const fixed = await reversePrompt(async () => ({ ...review, composition: matched, preferCurrent: false }), input);
  assert.equal(fixed.preferCurrent, true);
  const hidden = await reversePrompt(async () => ({ ...review, composition: matched, preferCurrent: false, outfit: { ...outfit, 配饰: '不可见' } }), input);
  assert.equal(hidden.preferCurrent, false);
  const regression = await reversePrompt(async () => ({ ...review, composition: matched, outfit: { ...outfit, 配饰: '不符' } }),
    { ...input, best: { ...best, outfit: fixed.outfit } });
  assert.equal(regression.preferCurrent, false);
  assert.equal(regression.satisfied, true);
});

test('minor differences do not require another trial or verification, even if the model suggests changing them', async () => {
  let calls = 0;
  const result = await reversePrompt(async (_, schema) => {
    calls++;
    assert.ok(schema.required.includes('composition'));
    assert.equal(schema.properties.satisfied, undefined);
    return { ...review, satisfied: false, composition: { ...matched, 人物大小: '小差异', 光影: '小差异', 主角外观: '小差异' },
      outfit: { ...outfit, 材质: '小差异', 配饰: '小差异' } };
  }, comparison);
  assert.equal(calls, 1);
  assert.equal(result.satisfied, true);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.outfit.mismatches, []);
  assert.equal(result.next, undefined);
  await assert.rejects(reversePrompt(async () => ({ ...review, composition: {} }), comparison), { code: 'INVALID_REVIEW' });
});

test('a confirmed outfit fix wins even when the shot regresses, then composition ranks compatible trials', async () => {
  const best = { ...current, image: 'best', issues: [], outfit: { visible: ['配饰'], mismatches: ['配饰'] } };
  const input = { ...comparison, current: { ...current, round: 2 }, best, last: true };
  for (const focus of ['镜头与构图', '人物关系', '人物大小', '透视', '光影']) {
    const regression = await reversePrompt(async () => ({ ...review, composition: { ...matched, [focus]: '明显偏差' } }), input);
    assert.equal(regression.preferCurrent, true);
    assert.equal(regression.satisfied, false);
  }
  const corrected = await reversePrompt(async () => ({ ...review, preferCurrent: false, composition: { ...matched, 透视: '明显偏差', 光影: '明显偏差' } }),
    { ...input, best: { ...best, outfit: { visible: ['配饰'], mismatches: [] }, issues: [{ focus: '人物关系', level: '严重偏差' }] } });
  assert.equal(corrected.preferCurrent, true);
  assert.equal(corrected.satisfied, false);
});

test('only an explicit request makes a small detail a separate requirement', async () => {
  const requirement = { focus: '额外要求', anchor: '杯柄', detail: '杯柄朝向画面右侧。' };
  const run = async (_, schema) => schema.properties.choice ? { choice: 1 } : {
    ...review, composition: { ...matched, 额外要求: '明显偏差' }, suggestions: [requirement],
  };
  assert.equal((await reversePrompt(run, comparison)).satisfied, true);
  const requested = await reversePrompt(run, { ...comparison, rules: '杯柄必须向右' });
  assert.equal(requested.next.focus, '额外要求');
  assert.equal(requested.next.prompt, original + '\n' + requirement.detail);
});

test('the most impactful suggestion wins when several shot problems have equal severity', async () => {
  const lighting = { focus: '光影', anchor: '逆光', detail: '逆光来自左后方，人物正面落在阴影中。' };
  const result = await reversePrompt(async (_, schema) => schema.properties.choice ? { choice: 1 } : {
    ...review, composition: { ...review.composition, 光影: '明显偏差' }, suggestions: [lighting, scale],
  }, comparison);
  assert.equal(result.next.focus, '光影');
});

test('correct a major spatial deviation before secondary suggestions, ignoring minor lighting', async () => {
  const position = { focus: '人物关系', anchor: '右侧', detail: '右侧人物位于主角后方，两人轮廓局部重叠。' };
  const light = { focus: '光影', anchor: '逆光', detail: '逆光沿杯口形成窄亮边。' };
  const result = await reversePrompt(async (brief, schema) => {
    if (schema.properties.choice) {
      assert.ok(brief.includes(position.detail));
      assert.ok(!brief.includes(light.detail));
      assert.match(brief, /对整体有实际影响/);
      return { choice: 1 };
    }
    return { ...review, composition: { ...matched, 人物关系: '严重偏差', 光影: '小差异', 主角外观: '明显偏差' },
      suggestions: [light, { focus: '主角外观', anchor: '主角', detail: '发型' }, position] };
  }, comparison);
  assert.equal(result.next.prompt, original + '\n' + position.detail);
  assert.equal(result.satisfied, false);
});

test('rank by the references, then verify the proposed scale without exposing either trial or character sheets', async () => {
  const conflicting = { ...scale, detail: '左侧前景的主角约占画面高度的四分之一。' };
  const calls = [], selection = { engine: 'grok-build', model: 'chosen' }, { signal } = new AbortController();
  const run = async (brief, schema, images, receivedSignal, receivedModel) => {
    assert.equal(receivedSignal, signal);
    assert.equal(receivedModel, selection);
    calls.push(images);
    assert.equal(schema.properties.prompt, undefined);
    if (schema.properties.choice) {
      assert.deepEqual(schema.required, ['choice']);
      assert.ok(brief.includes(conflicting.detail) && brief.includes(scale.detail));
      assert.ok(!brief.includes('取消其他人'));
      return { choice: 2, prompt: '改为室内。' };
    }
    assert.match(brief, /不得以美感、剧情或合理性替代还原度/);
    assert.match(brief, /直接略过用于打码的马赛克或像素化遮罩/);
    assert.equal(schema.properties.mosaic, undefined);
    return { ...review, suggestions: [conflicting, scale], prompt: '取消其他人，改为室内。' };
  };
  const answer = await reversePrompt(run, { ...comparison, selection }, signal);
  assert.deepEqual(calls, [['A', 'B', 'target', 'trial'], ['target']]);
  assert.equal(answer.next.prompt, original + '\n' + scale.detail);
  assert.equal(answer.next.fromRound, 1);
});

test('repeat a focus with a new detail, replacing its previous wording on the winning branch only', async () => {
  const light = { focus: '光影', detail: '海面逆光明亮，人物正面处于阴影中。' };
  const best = { round: 3, notes: [light, scale], prompt: [original, light.detail, scale.detail].join('\n'), image: 'previous',
    issues: [{ focus: '人物大小', level: '明显偏差' }], outfit: { visible: ['款式与剪裁'], mismatches: [] } };
  const alternative = { ...scale, detail: '左侧前景的主角比右侧人物大约一倍。' };
  const failed = { ...scale, detail: '左侧前景的主角几乎占满整个画面。' };
  const run = async (brief, schema, images) => {
    if (schema.properties.choice) {
      assert.ok(!brief.includes(failed.detail) && !brief.includes(scale.detail));
      assert.ok(brief.includes(light.detail) && brief.includes(alternative.detail));
      return { choice: 1 };
    }
    assert.deepEqual(images, ['A', 'B', 'target', 'trial', 'previous']);
    assert.ok(brief.includes(failed.detail));
    return { ...review, preferCurrent: false, suggestions: [failed, { ...scale, detail: scale.detail.slice(0, -1) }, alternative] };
  };
  const result = await reversePrompt(run, { ...comparison, current: { ...current, round: 4 }, best, history: [failed] });
  assert.equal(result.next.prompt, [original, light.detail, alternative.detail].join('\n'));
  assert.equal(result.next.fromRound, 3);
  assert.equal(best.notes[1].detail, scale.detail);
});

test('unsupported, invented, unverified and duplicate proposals reroll the winner without editing it', async () => {
  for (const suggestions of [[], [{ ...scale, anchor: '不存在的道具' }], [{ ...scale, detail: '左侧前景的主角留着深棕长发。' }],
    [{ ...scale, detail: '左侧前景只留主角，取消其他人。' }], [{ ...scale, focus: '添加背景' }], [scale]]) {
    const run = async (_, schema) => schema.properties.choice ? { choice: 0 } : { ...review, suggestions };
    const { next } = await reversePrompt(run, comparison);
    assert.deepEqual(next, { prompt: original, notes: [], fromRound: 1, focus: '' });
  }
  const duplicated = await reversePrompt(async () => review, { ...comparison, history: [scale] });
  assert.equal(duplicated.next.prompt, original);
});

test('appearance can only reassert the sheet, and a final or satisfied review never starts another model call', async () => {
  const appearance = { focus: '主角外观', anchor: '主角', detail: '发型' };
  const result = await reversePrompt(async () => ({ ...review, composition: { ...matched, 主角外观: '明显偏差' },
    suggestions: [{ ...appearance, detail: '黑色长发' }, appearance] }), comparison);
  assert.equal(result.next.prompt, original + '\n主角的发型严格沿用所附设定图。');
  let calls = 0;
  const run = async () => { calls++; return review; };
  assert.equal((await reversePrompt(run, { ...comparison, last: true })).next, undefined);
  assert.equal((await reversePrompt(async () => ({ ...await run(), composition: matched }), comparison)).next, undefined);
  assert.equal(calls, 2);
});

test('the entire original description fits the library limit and is never truncated to make room for emphasis', async () => {
  const input = { target: 'target', referenceCount: 1 };
  const full = scene.padEnd(4800 - binding.length - subject.length - 1, '。');
  const { prompt } = await reversePrompt(async () => ({ subject, scene: full, supportingOutfits }), input);
  assert.equal(prompt.length, 4800);
  const { next } = await reversePrompt(async () => review, { ...comparison, original: prompt, current: { ...current, prompt } });
  assert.equal(next.prompt, prompt);
  await assert.rejects(reversePrompt(async () => ({ subject, scene: full + '。' }), input), { code: 'INVALID_PROMPT' });
});
