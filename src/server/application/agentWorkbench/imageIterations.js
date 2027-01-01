import { randomUUID } from 'node:crypto';
import { activeTurnStates, agentError, requestKey } from '../../../shared/domain/agentWorkbench/contracts.js';
import { imageReferenceLimit } from '../../../shared/domain/agentWorkbench/attachments.js';
import { maxImageIterations, promptRuleLimit } from '../../../shared/domain/agentWorkbench/promptMixer.js';
import { normalizeQwenParameters } from '../../../shared/domain/workflow/qwenChatParameters.js';
import { imageGuide } from './imageGuide.js';
import { selectAlternatives } from './referenceComposition.js';
import { outfitCorrection } from './referenceOutfit.js';

function waitForTurn(repo, turn) {
  return new Promise(resolve => {
    function check() {
      const current = repo.turn(turn.id);
      if (activeTurnStates.has(current.state)) return;
      unsubscribe();
      resolve(current);
    }
    const unsubscribe = repo.subscribe(session => { if (session.id === turn.sessionId) check(); });
    check();
  });
}

// Rebuild only the winning branch, but remember rejected details for duplicate detection.
function restoreTrials(run, turns, turnId = run.bestTurnId) {
  const reviews = new Map(run.reviews.map(item => [item.turnId, item]));
  const branches = new Map(), history = [];
  let best, qwenParameters;
  for (const { id, input } of turns) {
    const { round, fromRound, focus, replacement, recomposed, restartFocus } = input.iteration;
    const prior = recomposed ? [] : branches.get(fromRound) ?? run.initialNotes ?? [];
    const detail = replacement?.detail ?? (focus && !recomposed ? input.text.slice(input.text.lastIndexOf('\n') + 1) : undefined);
    const notes = focus ? prior.filter(note => note.focus !== focus) : prior;
    if (detail && !replacement) notes.push({ focus, detail });
    branches.set(round, notes);
    const review = reviews.get(id);
    history.push({ round, fromRound, focus: focus || input.imageGuide?.focus, detail, recomposed, restartFocus, bestRound: review?.bestRound,
      issues: review?.issues, outfitMismatches: review?.outfit?.mismatches, rationale: review?.rationale });
    if (id === turnId) {
      best = { round, prompt: input.text, notes };
      qwenParameters = input.qwenParameters;
    }
  }
  if (!best) throw agentError('NOT_FOUND', '无法找到上次推荐的轮次。', 404);
  // A continuation can use a newer character binding than the first turn.
  const suffix = best.notes.map(note => '\n' + note.detail).join('');
  const original = best.prompt.endsWith(suffix) ? best.prompt.slice(0, best.prompt.length - suffix.length) : best.prompt;
  if (original === best.prompt) best.notes = [];
  return { original, best, history, qwenParameters };
}

export function createImageIterations({ repo, tasks, mixer, submit, cancelTurn, ready, imageSession }) {
  const jobs = new Map();
  async function execute(session, job, qwenParameters) {
    const { id, engine } = session, { run, controller: { signal } } = job;
    const { targetId, artifactIds, rules, limit } = run;
    const preview = async artifactId => {
      signal.throwIfAborted();
      return (await tasks.modelImage(artifactId, id, 768)).data;
    };
    const imageId = turnId => {
      const image = tasks.artifacts(id).find(item => item.turnId === turnId && item.type === 'image');
      if (!image) throw new Error('未找到该轮成图，已停止后续生成。');
      return image.id;
    };
    try {
      const target = await preview(targetId);
      // The render-only guide numbers Qwen inputs when present.
      const guided = run.guided && artifactIds.length < imageReferenceLimit(engine);
      const analyze = async options => {
        signal.throwIfAborted();
        ready();
        const result = await mixer.compare({ target, rules, guided, qwen: engine === 'comfyui-qwen' && !guided, selection: run.selection, ...options },
          AbortSignal.any([signal, AbortSignal.timeout(180000)]));
        signal.throwIfAborted();
        return result;
      };
      const characters = [];
      for (const artifactId of artifactIds) characters.push(await preview(artifactId));
      // Old groups may have no individual ratings. Include the fresh assessment
      // of the incumbent without changing any historical verdict.
      const ranked = new Map(run.reviews.filter(item => item.ratings).map(item => [item.turnId, item]));
      const prepare = (restored, notes, previous) => analyze({
        previous: { original: restored.original, notes, referenceCount: previous.artifactIds.length },
        referenceCount: artifactIds.length,
      });
      // A better composition with imperfect clothing gets one repair attempt.
      // It can only become the recommendation after the usual comparison.
      async function repairComposition() {
        if (!guided || !run.compositionTurnId || run.compositionTurnId === run.bestTurnId ||
          !best.issues.length && !best.outfit.mismatches.length) return;
        const review = ranked.get(run.compositionTurnId);
        if (!review?.outfit?.mismatches.length) return;
        const restored = restoreTrials(run, repo.iterationInputs(id, run.key), review.turnId);
        const fromRound = restored.best.round;
        if (history.some(item => item.fromRound === fromRound && item.focus === '主角服饰')) return;
        const correction = outfitCorrection(review.outfit);
        const notes = [...restored.best.notes.filter(note => note.focus !== correction.focus), correction];
        try {
          const prepared = await prepare(restored, notes, run);
          return { ...prepared, fromRound, focus: correction.focus, baseTurnId: review.turnId };
        } catch (error) {
          // A full or unusable alternate prompt must not block the winning branch.
          if (error.code !== 'INVALID_PROMPT') throw error;
        }
      }
      let original, trial, best, history = [];
      const afterRound = run.continuation?.afterRound ?? 0;
      if (run.continuation || run.source?.reusePrompt) {
        const previous = run.continuation ? run : repo.imageIteration(id, run.source.key);
        const restored = restoreTrials(previous, repo.iterationInputs(id, previous.key));
        const notes = run.continuation ? restored.best.notes :
          restored.best.notes.filter(note => !['主角服饰', '主角外观'].includes(note.focus));
        const prepared = await prepare(restored, notes, previous);
        original = prepared.original;
        if (engine === 'comfyui-qwen') qwenParameters = restored.qwenParameters ?? qwenParameters;
        if (run.continuation) {
          history = restored.history;
          best = { round: restored.best.round, ...prepared, image: await preview(imageId(run.bestTurnId)) };
          // Plan the next correction against the winner only when the references still match.
          const review = await analyze({ characters, original, current: best, history });
          best.outfit = review.outfit;
          best.issues = review.issues;
          ranked.set(run.bestTurnId, { turnId: run.bestTurnId, ratings: review.ratings, outfit: review.outfit });
          Object.assign(run, selectAlternatives([...ranked.values()], run.bestTurnId));
          trial = review.next ?? { prompt: best.prompt, notes: best.notes, fromRound: best.round, focus: '' };
        } else {
          // A different character starts its own comparison, keeping the verified scene.
          run.initialNotes = prepared.notes;
          trial = prepared;
        }
      } else {
        ({ prompt: original } = await analyze({ referenceCount: artifactIds.length }));
        trial = { prompt: original, notes: [] };
      }
      for (let round = afterRound + 1; round <= limit; round++) {
        signal.throwIfAborted();
        if (!trial.recomposed && !trial.restartFocus && best) trial = await repairComposition() ?? trial;
        signal.throwIfAborted();
        const { prompt, notes, fromRound, focus, recomposed, restartFocus, replacement } = trial;
        const baseTurnId = guided && !recomposed && !restartFocus && (trial.baseTurnId ?? run.bestTurnId);
        const characterOnly = restartFocus === '主角服饰' || restartFocus === '主角外观';
        const guide = guided && imageGuide(engine, artifactIds.length, { ...(characterOnly ? { characterOnly } : { targetId }),
          focus: restartFocus || focus || (best?.outfit.mismatches.length ? '主角服饰' : best?.issues[0]?.focus),
          ...(baseTurnId && { baseId: imageId(baseTurnId), baseRound: fromRound }) });
        const iteration = { key: run.key, round, ...(fromRound && { fromRound, focus }),
          ...(recomposed && { recomposed }), ...(restartFocus && { restartFocus }), ...(replacement && { replacement }) };
        const turn = submit(id, { text: prompt, artifactIds, imageGuide: guide, imageEngine: engine, qwenParameters,
          freshImageContext: engine === 'codex-cli', requestKey: randomUUID() }, iteration);
        run.lastTurnId = turn.id;
        const finished = await waitForTurn(repo, turn);
        if (finished.state !== 'completed') {
          run.state = finished.state;
          run.error = finished.state === 'unknown' ? '本轮结果待核查，已停止后续生成。' : finished.data.error;
          return;
        }
        signal.throwIfAborted();
        const current = { round, fromRound, focus: focus || guide?.focus, replacement, recomposed, restartFocus, prompt, notes,
          original: trial.original ?? best?.original ?? original, image: await preview(imageId(turn.id)) };
        const review = await analyze({ characters, original, current, best, history, last: round === limit });
        if (review.preferCurrent) {
          best = { ...current, issues: review.issues, outfit: review.outfit };
          run.bestTurnId = turn.id;
        }
        run.reviews.push({ turnId: turn.id, bestRound: best.round, rationale: review.rationale,
          ratings: review.ratings, issues: review.issues, outfit: review.outfit });
        ranked.set(turn.id, run.reviews.at(-1));
        Object.assign(run, selectAlternatives([...ranked.values()], run.bestTurnId));
        if (review.satisfied || round === limit) {
          run.state = 'completed';
          run.reason = review.satisfied ? '已达到目标' : best.outfit.mismatches.length
            ? '已到设定轮数，主角服饰仍与设定图不符' : `已到设定轮数，推荐图仍有偏差 · ${best.issues[0].focus}`;
          return;
        }
        history.push({ round, fromRound, focus: current.focus, recomposed, restartFocus,
          detail: replacement?.detail ?? (focus && !recomposed ? notes.at(-1)?.detail : undefined), bestRound: best.round,
          issues: review.issues, outfitMismatches: review.outfit.mismatches, rationale: review.rationale });
        trial = review.next;
        repo.saveImageIteration(id, run);
      }
    } catch (error) {
      run.state = signal.aborted ? 'cancelled' : 'failed';
      if (!signal.aborted) run.error = error.message || '反推失败，已停止后续生成。';
    } finally {
      jobs.delete(id);
      repo.saveImageIteration(id, run);
    }
  }
  async function cancel(id, key) {
    const job = jobs.get(id);
    if (!job || job.run.key !== key) throw agentError('STATE_CONFLICT', '本次自动反推已结束。', 409);
    if (!job.controller.signal.aborted) {
      job.controller.abort();
      if (job.run.lastTurnId) await cancelTurn(repo.turn(job.run.lastTurnId));
    }
    await job.done;
    return job.run;
  }
  function launch(session, { run, reused }, qwenParameters) {
    if (!reused) {
      const job = { run, controller: new AbortController() };
      jobs.set(session.id, job);
      job.done = execute(session, job, qwenParameters);
      job.done.catch(error => console.error('保存反推结果失败', error));
    }
    return run;
  }
  return {
    active: id => jobs.has(id),
    get busy() { return jobs.size > 0; },
    cancel,
    close: () => Promise.allSettled([...jobs].map(([id, job]) => cancel(id, job.run.key))),
    start(id, value, continueKey) {
      ready();
      const owner = repo.session(id), key = requestKey(value?.requestKey);
      const previous = continueKey && repo.imageIteration(id, continueKey);
      const session = imageSession(owner, value.imageEngine ?? previous?.imageEngine ?? owner.data.imageEngine);
      const { guided = previous?.guided ?? false } = value;
      if (typeof guided !== 'boolean') throw agentError('INVALID_INPUT', '画面参考选项无效。');
      const { targetId = previous?.targetId, artifactIds = previous?.artifactIds, limit, rules = '' } = value;
      if (!Number.isInteger(limit) || limit < 1 || limit > maxImageIterations || typeof rules !== 'string' || rules.length > promptRuleLimit)
        throw agentError('INVALID_INPUT', '反推轮数或额外要求无效。');
      if (!Array.isArray(artifactIds) || !artifactIds.length || artifactIds.length > imageReferenceLimit(session.engine) ||
        new Set([...artifactIds, targetId]).size !== artifactIds.length + 1 ||
        [...artifactIds, targetId].some(item => !Number.isSafeInteger(item) || item < 1 || tasks.artifact(item, id).type !== 'image'))
        throw agentError('INVALID_REFERENCES', '请分别选择本会话的角色参考图和一张目标图。');
      const qwenParameters = session.engine === 'comfyui-qwen' ? normalizeQwenParameters(value.qwenParameters ?? owner.data.qwenParameters ?? {}) : undefined;
      const changeSelection = value.selection !== undefined;
      const selection = changeSelection ? mixer.selectModel(value.selection) :
        previous?.selection ?? mixer.selectModel(owner.data.imagePromptModel ?? undefined);
      const previousKey = previous && requestKey(value.previousKey);
      const reusePrompt = previous && targetId === previous.targetId;
      if (reusePrompt && JSON.stringify(artifactIds) === JSON.stringify(previous.artifactIds)) {
        const receipt = repo.continueImageIteration(id, continueKey, { requestKey: key, previousKey, limit, selection, imageEngine: session.engine, changeSelection, guided });
        return launch(session, receipt, qwenParameters);
      }
      const receipt = repo.beginImageIteration(id, key, { targetId, artifactIds, limit, rules: previous?.rules ?? rules.trim(), qwenParameters, selection,
        ...(guided && { guided }),
        ...(session.engine !== owner.engine && { imageEngine: session.engine }),
        ...(previous && { source: { key: previous.key, previousKey, bestTurnId: previous.bestTurnId, reusePrompt } }) });
      return launch(session, receipt, qwenParameters);
    },
  };
}
