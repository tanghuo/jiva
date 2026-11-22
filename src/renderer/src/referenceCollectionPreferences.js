const keyFor = (spaceId, albumId) => `wikiReference:${spaceId}:${albumId}`;
export function readReferencePreferences(spaceId, albumId) {
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(spaceId, albumId)) || '{}');
    return { q: typeof saved.q === 'string' ? saved.q.slice(0, 200) : '',
      facets: saved.facets && typeof saved.facets === 'object' && !Array.isArray(saved.facets) ? saved.facets : {},
      selections: saved.selections && typeof saved.selections === 'object' && !Array.isArray(saved.selections) ? saved.selections : {},
      scroll: Number.isFinite(saved.scroll) && saved.scroll >= 0 ? saved.scroll : 0,
      mode: ['grid', 'reference'].includes(saved.mode) ? saved.mode : null };
  } catch { return { q: '', facets: {}, selections: {}, scroll: 0, mode: null }; }
}
export function saveReferencePreferences(spaceId, albumId, patch) {
  try { localStorage.setItem(keyFor(spaceId, albumId), JSON.stringify({ ...readReferencePreferences(spaceId, albumId), ...patch })); }
  catch { /* Browsing remains usable when storage is unavailable. */ }
}
