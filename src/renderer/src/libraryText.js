// SQLite's LIKE folds ASCII case. Keep offsets in the original string so accented
// characters, punctuation, literal '%' and '_' and surrogate pairs survive a search.
function asciiFold(text) {
  return text.replace(/[A-Z]/g, char => char.toLowerCase());
}

export function literalMatches(text, query, limit = Infinity) {
  if (!text || !query || query.length > text.length) return [];
  const value = asciiFold(text), needle = asciiFold(query);
  const matches = [];
  for (let i = value.indexOf(needle); i !== -1 && matches.length < limit; i = value.indexOf(needle, i + needle.length)) {
    matches.push(i);
  }
  return matches;
}

export function matchExcerpt(text, query, before = 22, after = 104) {
  const [at] = literalMatches(text, query, 1);
  if (at === undefined) return "";
  let start = Math.max(0, at - before), end = Math.min(text.length, at + query.length + after);
  if (/[\uDC00-\uDFFF]/.test(text.charAt(start))) start--;
  if (/[\uDC00-\uDFFF]/.test(text.charAt(end))) end++;
  const prefix = text.slice(start, at).replace(/\s+/gu, " ").trimStart();
  const suffix = text.slice(at + query.length, end).replace(/\s+/gu, " ").trimEnd();
  return (start > 0 ? "…" : "") + prefix + text.slice(at, at + query.length) + suffix + (end < text.length ? "…" : "");
}

export function notePreview(element, query = "") {
  const body = element.body?.trim() || "";
  const first = body.split(/\r?\n/, 1)[0].trim();
  const line = first.replace(/^#{1,6}\s+/, "");
  // Keep abbreviations, decimal numbers and filenames together.
  const cut = line.search(/[，。！？；]|[,!?.;](?=\s|$)/);
  const title = element.title?.trim() || (cut > 0 ? line.slice(0, cut) : line);
  const clipped = Array.from(title.slice(0, 80)).slice(0, 40).join("");
  const heading = title.length > clipped.length ? clipped + "…" : clipped;
  const rest = body.slice(first.length - line.length);
  let preview = rest.startsWith(clipped) ? rest.slice(clipped.length).replace(/^[，。！？,.!?\s；;：:]+/, "") : rest;
  if (query && !literalMatches(heading, query, 1).length) {
    preview = matchExcerpt(preview, query) || matchExcerpt(body, query) || preview;
  }
  const end = /[\uDC00-\uDFFF]/.test(preview.charAt(500)) ? 501 : 500;
  return { heading, preview: preview.slice(0, end).replace(/\n(?:[ \t\r]*\n)+/g, "\n") };
}

export function looksLikeMarkdown(body) {
  // Detect common blocks line by line, including lists, without backtracking
  // through a long whitespace run or treating filenames as formatting.
  let list = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^ {0,3}(?:#{1,6}\s+\S|[\x60~]{3}|>\s+|[-*+]\s+\[[ xX]\]\s)|\*\*[^*]+\*\*/.test(line)) return true;
    if (line.includes("](") && /\[[^\[\]]+\]\([^\s)]+\)/.test(line)) return true;
    const item = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/.test(line);
    if (item && list) return true;
    list = item;
  }
  return false;
}
