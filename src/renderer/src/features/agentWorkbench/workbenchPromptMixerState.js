import { request } from '../../api.js';
import { defaultMixerChoices, drawImagePrompt, poolForChoices, starterPromptPool } from '../../../../shared/domain/agentWorkbench/promptMixer.js';
import { mixerReferencePreviews } from './workbenchAttachments.js';

const poolEndpoint = '/api/agent/prompt-pool';
export const referenceOrder = references => JSON.stringify(references.map(ref => ref.key));

export function savePromptToLibrary({ choices, rules, prompt, referenceCount, source }) {
  return request('/api/agent/prompt-library', { method: 'POST', body: JSON.stringify({ choices, rules, prompt, referenceCount, source }) });
}

// Each image draft owns its request and result, including when its dialog is unmounted.
export function createPromptMixerMemory() {
  const listeners = new Set();
  let controller, refinementController;
  let state = {
    loaded: false, pool: starterPromptPool, choices: defaultMixerChoices, rules: '', avoid: true, mode: 'quick',
    running: null, unread: null, error: '', quick: null, story: null, recent: [], selectedBatch: false, refinement: null,
    refinementFocus: '', customDirection: '',
    reverseTarget: null, reverseRules: '', autoIterate: true, guided: true, rounds: 3, reverse: null,
  };
  function update(patch) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }
  function remember(text) { return [text.slice(0, 500), ...state.recent].slice(0, 8); }
  function history(previous) {
    if (!state.avoid) return [];
    return [...new Set([...state.recent, ...previous].filter(Boolean).map(text => text.slice(0, 500)))].slice(0, 8);
  }
  function draw(references, previous) {
    const { pool, choices, rules } = state;
    const text = drawImagePrompt({ ...poolForChoices(pool, choices), rules }, references.length, choices, history(previous));
    update({ quick: { prompt: text, order: referenceOrder(references), choices, rules, referenceCount: references.length }, recent: remember(text) });
  }
  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => state, update, draw,
    async refine(draft, references, selection, modelLabel, direction = '') {
      if (refinementController || !draft.trim()) return;
      const current = new AbortController();
      refinementController = current;
      const source = { draft, order: referenceOrder(references), modelLabel, direction };
      update({ refinement: { ...source, status: 'running' } });
      try {
        const previews = await mixerReferencePreviews(references, current.signal);
        const result = await request('/api/agent/prompt-refine', { method: 'POST',
          body: JSON.stringify({ draft, references: previews, selection, direction }), signal: current.signal });
        if (refinementController === current) update({ refinement: { ...source, modelLabel: result.selection?.model || modelLabel, status: 'ready', result } });
      } catch (error) {
        if (refinementController === current) update({ refinement: { ...source, status: 'failed', error: error.message } });
      } finally {
        if (refinementController === current) refinementController = null;
      }
    },
    clearRefinement() {
      refinementController?.abort();
      refinementController = null;
      update({ refinement: null });
    },
    restore(item) {
      const common = { choices: item.choices, rules: item.rules, unread: null, error: '', loaded: true };
      if (item.source === 'reverse') {
        update({ mode: 'reverse', reverse: { ...item, order: null, saved: true }, reverseRules: item.rules, autoIterate: false,
          reverseTarget: null, unread: null, error: '', loaded: true });
      } else if (item.kind === 'pool') {
        update({ ...common, mode: 'quick', pool: item, selectedBatch: true, quick: null });
      } else {
        const mode = item.kind === 'story' ? 'story' : 'quick';
        update({ ...common, mode, [mode]: { ...item, order: item.referenceCount ? null : '[]', saved: true } });
      }
    },
    async load(signal) {
      if (state.running || state.unread || state.selectedBatch) return;
      const initialPool = state.pool;
      try {
        const pool = await request(poolEndpoint, { signal });
        if (signal.aborted || state.running || state.pool !== initialPool || state.selectedBatch) return;
        const defaults = state.loaded ? {} : { choices: pool.choices || defaultMixerChoices,
          rules: !pool.choices && pool.rules === starterPromptPool.rules ? '' : pool.rules };
        update({ pool, loaded: true, ...defaults });
      } catch (error) { if (!signal.aborted) update({ loaded: true, error: error.message }); }
    },
    cancel() {
      if (!controller) return;
      controller.abort(); controller = null;
      update({ running: null });
    },
    async generate(kind, references, previous, iteration) {
      if (controller) return;
      const current = new AbortController();
      controller = current;
      const { choices, rules, quick, pool } = state;
      const recent = history(previous), order = referenceOrder(references);
      const mode = kind === 'pool' ? 'quick' : kind;
      update({ running: kind, unread: null, error: '' });
      try {
        if (kind === 'reverse') {
          const { reverseTarget, reverseRules } = state;
          const [target] = await mixerReferencePreviews([reverseTarget], current.signal);
          const answer = await request('/api/agent/prompt-reverse', { method: 'POST', signal: current.signal,
            body: JSON.stringify({ target, referenceCount: references.length, rules: reverseRules, selection: iteration.selection, qwen: iteration.engine === 'comfyui-qwen' }) });
          if (controller === current) update({ reverse: { ...answer, source: 'reverse', rules: reverseRules, order, referenceCount: references.length }, unread: mode });
          return;
        }
        const input = { choices, rules };
        if (kind === 'story') {
          input.recent = recent;
          input.references = await mixerReferencePreviews(references, current.signal);
        }
        const answer = await request(kind === 'story' ? '/api/agent/prompt-story' : poolEndpoint,
          { method: 'POST', body: JSON.stringify(input), signal: current.signal });
        if (controller !== current) return;
        if (kind === 'story') {
          update({ story: { ...answer, order, referenceCount: references.length }, recent: remember(answer.title + '。' + answer.story), unread: mode });
        } else {
          if (state.selectedBatch && state.pool !== pool) { update({ unread: mode }); return; }
          update({ pool: answer, selectedBatch: false, unread: mode });
          if (state.quick === quick && state.choices === choices && state.rules === rules) draw(references, previous);
        }
      } catch (error) {
        if (controller === current) update({ error: error.message, unread: mode });
      } finally {
        if (controller === current) { controller = null; update({ running: null }); }
      }
    },
  };
}
