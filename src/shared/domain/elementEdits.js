import { elementContent, elementError } from "./elements.js";

export const editConflictCode = "ELEMENT_EDIT_CONFLICT";
const fields = ["body", "tags"];

export function sameTags(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function equal(field, a, b) {
  return field === "tags" ? sameTags(a, b) : a === b;
}

// A client never resubmits an untouched field. Only the corresponding old
// values are needed, so a concurrent tag edit and text edit can both succeed.
export function editPatch(base, draft) {
  const patch = { base: {} };
  for (const field of fields) {
    if (!Object.hasOwn(draft, field) || equal(field, draft[field], base[field])) continue;
    patch[field] = draft[field];
    patch.base[field] = base[field];
  }
  return patch;
}

export function conflictingFields(patch, latest) {
  return fields.filter(field => Object.hasOwn(patch, field) &&
    !equal(field, patch.base[field], latest[field]) && !equal(field, patch[field], latest[field]));
}

export function editedContent(payload, current) {
  const { base, ...changes } = payload;
  const content = elementContent(changes, current);
  if (base === undefined) return content; // Legacy PATCH clients.
  if (!base || typeof base !== "object" || Array.isArray(base) ||
      Object.keys(base).some(key => !fields.includes(key) || !Object.hasOwn(changes, key)) ||
      Object.keys(changes).some(key => !Object.hasOwn(base, key)) ||
      (Object.hasOwn(base, "body") && typeof base.body !== "string") ||
      (Object.hasOwn(base, "tags") && (!Array.isArray(base.tags) || base.tags.some(tag => typeof tag !== "string")))) {
    throw elementError("请提供与修改字段对应的原始值");
  }
  if (conflictingFields({ ...changes, base }, current).length) {
    throw Object.assign(elementError("内容已在另一处修改，请先核对版本", 409), { code: editConflictCode });
  }
  // A response may have been lost. Replaying it must not bump the timestamp,
  // invalidate similarity judgments, or enqueue another organization job.
  if (current.body === content.body && sameTags(current.tags, content.tags)) return current;
  return content;
}
