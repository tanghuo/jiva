import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '../../api.js';

export function promptRefinerOptions(engine, models = []) {
  const options = new Map();
  // The refiner CLI can accept an explicit model ID before its catalog refreshes.
  if (engine === 'codex-cli') options.set('gpt-6.3-astra', 'GPT-6.3-Astra');
  for (const model of models) options.set(model.id, model.label || model.id);
  return options;
}

export default function useWorkbenchModels(engines, enabled, forRefinement = false) {
  const [catalog, setCatalog] = useState({});
  const entries = useRef(new Map()), mounted = useRef(true);
  const publish = useCallback((engine, entry, value) => {
    if (mounted.current && entries.current.get(engine) === entry) setCatalog(previous => ({ ...previous, [engine]: value }));
  }, []);
  const load = useCallback((engine, retry = false, authenticate = false) => {
    if (!engine) return Promise.resolve(null);
    const previous = entries.current.get(engine);
    if (previous && (previous.loading || !retry && (!previous.failed || previous.authRequired))) return previous.promise || Promise.resolve(previous.value);
    const entry = { value: previous?.value, loading: true, authRequired: previous?.authRequired || false, controller: new AbortController() };
    entries.current.set(engine, entry);
    publish(engine, entry, { models: previous?.value?.models || [], loading: true, connecting: authenticate, authRequired: entry.authRequired, error: '' });
    const purpose = forRefinement && engine === 'codex-cli' ? '?purpose=prompt-refine' : '';
    entry.promise = request(`/api/agent/engines/${engine}/${authenticate ? 'connect' : 'models'}${purpose}`, { signal: entry.controller.signal, ...(authenticate ? { method: 'POST', body: '{}' } : {}) }).then(value => {
      entry.value = value;
      entry.authRequired = false;
      publish(engine, entry, { ...value, loading: false, error: '' });
      return value;
    }).catch(error => {
      entry.failed = true;
      entry.authRequired = error.code === 'AUTH_REQUIRED' || (authenticate && entry.authRequired);
      if (!entry.controller.signal.aborted) publish(engine, entry, { models: previous?.value?.models || [], loading: false, authRequired: entry.authRequired, error: error.message });
      return null;
    }).finally(() => { entry.loading = false; });
    return entry.promise;
  }, [publish, forRefinement]);
  const connectAntigravity = useCallback(() => load('antigravity-acp', true, true), [load]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const entry of entries.current.values()) entry.controller?.abort();
      entries.current.clear();
    };
  }, []);
  const engineIds = enabled ? (engines || []).map(engine => engine.id).join(',') : '';
  useEffect(() => {
    if (engineIds) for (const engine of engineIds.split(',')) void load(engine);
  }, [engineIds, load]);
  return { catalog, load, connectAntigravity };
}
