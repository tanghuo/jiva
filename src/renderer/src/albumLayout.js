/** Album overview layout preference: grid | strip. Legacy wall values fall back to strip. */

export function readStoredAlbumLayout() {
  try {
    const raw = localStorage.getItem("wikiAlbumView");
    if (raw === "grid" || raw === "strip") return raw;
    // wall / justified / 等比 / 齐行 / unknown → strip
    return "strip";
  } catch {
    return "strip";
  }
}

export function persistAlbumLayout(layout) {
  try {
    localStorage.setItem("wikiAlbumView", layout === "strip" ? "strip" : "grid");
  } catch { /* preferences optional */ }
}
