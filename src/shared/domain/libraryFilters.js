import { elementError, elementTags, maxElementBody } from "./elements.js";

export const filterKinds = ["all", "image", "album", "video", "text"];
export const maxFilterName = 40;

// The persisted shape describes membership, independent of sorting, stacking and display preferences.
export function libraryFilter(input = {}) {
  const { kind = "all", q = "", tags = [], tagMatch = "any", untagged = false, materialOnly = false } = input || {};
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["kind", "q", "tags", "tagMatch", "untagged", "materialOnly"].includes(key)) ||
      !filterKinds.includes(kind) || typeof q !== "string" || q.length > maxElementBody ||
      !["any", "all"].includes(tagMatch) || typeof untagged !== "boolean" || typeof materialOnly !== "boolean") {
    throw elementError("无效的筛选条件");
  }
  const names = elementTags(tags);
  if (untagged && names.length) throw elementError("未加标签与指定标签不能同时使用");
  return { kind, q: q.trim(), tags: names, tagMatch: names.length > 1 ? tagMatch : "any", untagged, materialOnly };
}

export function filterName(input) {
  const name = typeof input === "string" ? input.trim().normalize("NFC") : "";
  if (!name || name.length > maxFilterName || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw elementError(`筛选名称须为 1–${maxFilterName} 字的单行文字`);
  }
  return name;
}
