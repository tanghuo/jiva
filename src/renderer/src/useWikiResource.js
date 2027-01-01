import { useEffect, useMemo, useRef, useState } from "react";
import { request } from "./api.js";

function whileLoading(state, path, key, cache, retain) {
  return state.key === key || (retain && state.path === path) ? state.data : cache.get(path) || null;
}

export default function useWikiResource(path, revision = 0, cacheSize = 0, delay = 0, { initialData = null, retain = false } = {}) {
  const key = `${path}:${revision}`;
  // Keep only this view's recent queries, and discard them after a content change.
  const cache = useMemo(() => new Map(), [revision, cacheSize]);
  const [state, setState] = useState(() => ({ path, key: initialData ? key : "", data: initialData, error: "", loading: !initialData }));
  const previousInitialData = useRef(initialData);
  const preparedKey = useRef(initialData ? key : null);
  // Adopt newly prepared content before paint without remounting the detail's controls.
  if (initialData && initialData !== previousInitialData.current) {
    previousInitialData.current = initialData;
    preparedKey.current = key;
    setState({ path, key, data: initialData, error: "", loading: false });
  }
  useEffect(() => {
    // A detail navigation already fetched this resource before committing the new view.
    const prepared = preparedKey.current;
    preparedKey.current = null;
    if (prepared === key) return;
    const controller = new AbortController();
    // Reconnect in place. Detail editors can also stay mounted across revisions
    // of the same resource, never across different paths.
    setState(previous => ({ path, key, data: whileLoading(previous, path, key, cache, retain), error: "", loading: Boolean(path) }));
    const timer = path ? setTimeout(() => request(path, { signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        if (cacheSize > 0) {
          cache.delete(path); cache.set(path, data);
          while (cache.size > cacheSize) cache.delete(cache.keys().next().value);
        }
        setState({ path, key, data, error: "", loading: false });
      },
      (error) => {
        if (controller.signal.aborted) return;
        // Never redisplay an item the server says was removed or is no longer accessible.
        const temporary = error instanceof TypeError || error.status === 408 || error.status === 429 || error.status >= 500;
        setState(previous => ({ path, key, error: error.message, loading: false,
          data: retain && temporary && previous.path === path ? previous.data : null }));
      },
    ), delay) : null;
    return () => { clearTimeout(timer); controller.abort(); };
  }, [path, key, cache, cacheSize, delay, initialData, retain]);
  return state.key === key ? state : { data: whileLoading(state, path, key, cache, retain), error: "", loading: Boolean(path) };
}
