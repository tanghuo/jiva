import { elementContent, elementError, elementId, maxElementBody, relationName, relationSemantics } from "./elements.js";

const excerptRelation = { name: "摘录自", direction: "reverse", reverseName: "被摘录" };

export function formatExcerpt(text, thought = "") {
  const quote = text.trim().split(/\r\n?|\n/).map(line => `> ${line}`).join("\n");
  return thought.trim() ? `${thought.trim()}\n\n${quote}` : quote;
}

function onlyFields(value, allowed) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key)));
}

export function linkedNoteInput(payload) {
  if (!onlyFields(payload, ["sourceId", "requestKey", "note", "name", "direction", "reverseName", "excerpt"]) ||
      !onlyFields(payload.note, ["body", "tags"]) || typeof payload.note.body !== "string") {
    throw elementError("请提供新建的文字和来源");
  }
  const { requestKey, excerpt, note } = payload;
  if (typeof requestKey !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestKey)) {
    throw elementError("无效的保存标识");
  }
  const input = { sourceId: elementId(payload.sourceId), requestKey: requestKey.toLowerCase() };
  if (excerpt === undefined) {
    return { ...input, note: elementContent(note), name: relationName(payload.name), ...relationSemantics(payload) };
  }
  if (!onlyFields(excerpt, ["text", "start", "updatedAt"]) ||
      payload.name !== undefined || payload.direction !== undefined || payload.reverseName !== undefined ||
      typeof excerpt.text !== "string" || !excerpt.text.trim() || excerpt.text.length > maxElementBody ||
      typeof excerpt.updatedAt !== "string" || !excerpt.updatedAt || excerpt.updatedAt.length > 64 ||
      !(excerpt.start === null || (Number.isSafeInteger(excerpt.start) && excerpt.start >= 0))) {
    throw elementError("无效的摘录，请重新选择一段原文");
  }
  const content = elementContent({ body: formatExcerpt(excerpt.text, note.body), tags: note.tags });
  return { ...input, note: content, ...excerptRelation,
    excerpt: { text: excerpt.text, start: excerpt.start, updatedAt: excerpt.updatedAt } };
}
