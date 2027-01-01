import { useEffect, useMemo, useRef, useState } from "react";
import { request } from "./api.js";

// Give a fast or disabled provider a single request. If it is slow, show
// literal matches without waiting for embeddings. Only the final response
// supplies pagination and enters the cache.
function previewLocal(path, signal, onResults) {
  const url = new URL(path, window.location.origin);
  if (!url.searchParams.get("q") || url.searchParams.get("semantic") !== "1") return;
  url.searchParams.set("semantic", "local");
  url.searchParams.set("page", "1");
  const preview = new AbortController();
  const combined = AbortSignal.any([signal, preview.signal]);
  const timer = setTimeout(async () => {
    if (combined.aborted) return;
    try {
      const data = await request(url.pathname + url.search, { signal: combined });
      if (!combined.aborted) onResults(data);
    } catch { /* The primary response is authoritative and handles failures. */ }
  }, 280);
  return () => { clearTimeout(timer); preview.abort(); };
}

// Keep loaded cards mounted when opening details and refresh the loaded range after edits.
export default function useWikiList(path, revision, delay, active, restorePage = 1, scrollMargin = "0px") {
  const key = `${path}:${revision}`;
  const cache = useMemo(() => new Map(), [revision]);
  const session = useRef(null);
  const sentinel = useRef(null);
  const [state, setState] = useState({ key: "", data: null, loading: true, error: "" });
  useEffect(() => {
    const previous = session.current;
    const retained = previous?.path === path && !previous.data?.localPreview ? previous.data : cache.get(path) || null;
    // A tab can still have a reading position after its cards leave the bounded cache.
    const targetPage = retained?.pagination.page || restorePage;
    const controller = new AbortController();
    const current = { path, data: retained, loading: Boolean(path), error: "" };
    session.current = current;
    function publish() {
      if (!controller.signal.aborted) setState({ key, data: current.data, loading: current.loading && !current.refreshing, refreshing: current.refreshing, error: current.error });
    }
    async function fetchPage(page, throughPage = page) {
      return request(`${path}&page=${page}${throughPage > page ? `&throughPage=${throughPage}` : ""}`, { signal: controller.signal });
    }
    async function load(refresh = false) {
      if (controller.signal.aborted || (!refresh && (current.loading || !current.data || current.data.pagination.page >= current.data.pagination.pageCount))) return;
      current.loading = true; current.refreshing = refresh && Boolean(current.data); current.error = ""; publish();
      const cancelPreview = refresh && !current.data && targetPage === 1
        ? previewLocal(path, controller.signal, data => {
          current.data = { ...data, localPreview: true, searchNotice: data.elements.length
            ? "已显示本机结果，正在查找语义匹配…" : "本机没有直接匹配，正在查找语义匹配…" };
          current.refreshing = true;
          publish();
        }) : null;
      try {
        let data;
        if (refresh) {
          const rangePages = Math.floor(50000 / (retained?.pagination.pageSize || 36));
          data = await fetchPage(1, Math.min(targetPage, rangePages));
          while (data.pagination.page < Math.min(targetPage, data.pagination.pageCount)) {
            const next = await fetchPage(data.pagination.page + 1, Math.min(targetPage, data.pagination.page + rangePages));
            data = { ...data, elements: [...data.elements, ...next.elements], pagination: next.pagination };
          }
        } else {
          const next = await fetchPage(current.data.pagination.page + 1);
          data = { ...current.data, elements: [...current.data.elements, ...next.elements], pagination: next.pagination };
        }
        if (controller.signal.aborted) return;
        // Concurrent changes can shift offset pages; never render duplicate cards.
        data.elements = [...new Map(data.elements.map((element) => [element.id, element])).values()];
        current.data = data;
        cache.delete(path);
        cache.set(path, data);
        // Bound cached cards as well as query count when browsing long lists.
        let count = [...cache.values()].reduce((total, value) => total + value.elements.length, 0);
        while (cache.size > 8 || count > 288) {
          const oldest = cache.keys().next().value;
          count -= cache.get(oldest).elements.length;
          cache.delete(oldest);
        }
      } catch (error) {
        if (current.data?.localPreview) current.data = null;
        if (!controller.signal.aborted) current.error = error.message;
      } finally {
        cancelPreview?.();
        if (refresh) current.refreshFailed = Boolean(current.error);
        current.loading = false; current.refreshing = false; publish();
        const loadAfterRefresh = current.loadAfterRefresh;
        current.loadAfterRefresh = false;
        if (loadAfterRefresh && !current.error && !controller.signal.aborted) void load();
      }
    }
    current.loadMore = () => {
      if (current.refreshing) { current.loadAfterRefresh = true; return; }
      return load();
    };
    current.retry = () => { if (!current.loading) return load(!current.data || current.refreshFailed); };
    publish();
    const timer = path ? setTimeout(() => load(true), delay) : null;
    return () => { clearTimeout(timer); controller.abort(); };
  }, [path, key, delay, cache, restorePage]);
  const visible = state.key === key ? state : { data: session.current?.path === path ? session.current.data : cache.get(path) || null, loading: Boolean(path), error: "" };
  const hasMore = Boolean(visible.data && !visible.data.localPreview && visible.data.pagination.page < visible.data.pagination.pageCount);
  useEffect(() => {
    if (!active || visible.loading || visible.refreshing || visible.error || !hasMore || !sentinel.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) session.current?.loadMore();
    }, { rootMargin: `${Math.max(1200, window.innerHeight * 2)}px`, scrollMargin });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [active, visible.loading, visible.refreshing, visible.error, visible.data, hasMore, scrollMargin]);
  return { ...visible, hasMore, sentinel, loadMore: () => session.current?.loadMore(), retry: () => session.current?.retry() };
}
