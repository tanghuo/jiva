import { elementError, elementId, maxElementBody } from "../../shared/domain/elements.js";
import { filterName, libraryFilter } from "../../shared/domain/libraryFilters.js";

function checkFields(input, allowed) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !allowed.includes(key))) throw elementError("无效的书桌操作");
}
function revisionOf(input, initial = false) {
  const value = input.revision;
  if (!Number.isSafeInteger(value) || value < (initial ? 0 : 1)) throw elementError("请指定正确的版本号");
  return value;
}

// Only the detail page needs a full article, the source path or any agent records.
function preview({ id, kind, updatedAt, tags, body, image, video, album }) {
  const item = { id, kind, updatedAt, tags: tags.slice(0, 3) };
  if (image) item.image = { originalName: image.originalName };
  if (video) item.video = { originalName: video.originalName };
  if (album) item.album = { title: album.title, cover: album.cover, itemCount: album.itemCount };
  if (body) item.body = Array.from(body.slice(0, 512)).slice(0, 256).join("");
  return item;
}

export function createDeskService(repo) {
  if (!repo) return null;
  return {
    overview(spaceId) {
      const { rows, ...overview } = repo.overview(spaceId);
      return { ...overview, elements: rows.map(preview) };
    },
    shortcuts: repo.shortcuts,
    readDraft: repo.readDraft,
    writeDraft(spaceId, input) {
      checkFields(input, ["body", "revision"]);
      if (typeof input.body !== "string" || input.body.length > maxElementBody) throw elementError(`草稿最多 ${maxElementBody} 字`);
      return repo.writeDraft(spaceId, { body: input.body, revision: revisionOf(input, true) });
    },
    commitDraft(spaceId, input) {
      checkFields(input, ["revision"]);
      return repo.commitDraft(spaceId, revisionOf(input));
    },
    pin(spaceId, id, pinned) {
      return repo.pin(spaceId, elementId(id), pinned);
    },
    saveFilter(spaceId, input, id) {
      checkFields(input, id ? ["name", "criteria", "revision"] : ["name", "criteria"]);
      if (!input.criteria) throw elementError("请提供筛选条件");
      return repo.saveFilter(spaceId, {
        ...(id ? { id: elementId(id), revision: revisionOf(input) } : {}),
        name: filterName(input.name), criteria: libraryFilter(input.criteria),
      });
    },
    removeFilter(spaceId, id, input) {
      checkFields(input, ["revision"]);
      return repo.removeFilter(spaceId, elementId(id), revisionOf(input));
    },
  };
}
