import { linkedNoteInput } from "../../shared/domain/linkedNotes.js";
import { createHash } from "node:crypto";
import { elementContent, elementError, elementId, elementTags, imagePreviewWidths, maxElementBatch, relationBatch, relationBatchUpdate, relationUpdate, relationSemantics } from "../../shared/domain/elements.js";
import { createNoteExportService } from "./noteExportService.js";
import { createDeskService } from "./deskService.js";
import { readEmbeddedPrompt } from "./embeddedPrompt.js";
import { canvasPositions } from "../../shared/domain/canvas.js";
import { vocabularyAlias, vocabularyKind } from "../../shared/domain/vocabulary.js";
import { videoMarkerInput, markerRevision } from "../../shared/domain/videoMarkers.js";

export function createElementService(repo, imageStore, videoStore) {
  let warming, stopWarming = false;
  let importing = 0;
  let importingVideos = 0;
  return {
    startPreviews() {
      warming ||= (async () => {
        let before = Number.MAX_SAFE_INTEGER;
        while (!stopWarming) {
          const files = repo.previewImages(before);
          if (!files.length) break;
          for (const file of files) {
            if (stopWarming) return;
            before = file.element_id;
            try {
              if (!file.width || !file.height) repo.setImageDimensions(file.element_id, file.storage_key, await imageStore.dimensions(file.storage_key));
              for (const width of [400, 800]) {
                if (stopWarming) return;
                await imageStore.thumbnail(file.storage_key, width);
              }
            } catch { /* Missing/broken originals remain accessible through normal error handling. */ }
          }
        }
      })();
      return warming;
    },
    async closePreviews() { stopWarming = true; await warming?.catch(() => {}); },
    async prepareImages() {
      for (const file of repo.unhashedImages()) {
        try {
          const bytes = await imageStore.read(file.storage_key);
          repo.setImageHash(file.element_id, createHash("sha256").update(bytes).digest("hex"));
        } catch (error) { if (error.statusCode !== 404) throw error; }
      }
    },
    list: (query) => repo.list(query),
    desk: createDeskService(repo.desk),
    noteExport: createNoteExportService(repo.noteExport),
    listSpaces: () => repo.spaces?.list() || [],
    createSpace: (payload) => {
      if (!repo.spaces) throw elementError("当前库不支持空间", 500);
      return repo.spaces.create(payload);
    },
    updateSpace: (id, payload) => {
      if (!repo.spaces) throw elementError("当前库不支持空间", 500);
      return repo.spaces.update(id, payload);
    },
    deleteSpace: (id) => {
      if (!repo.spaces) throw elementError("当前库不支持空间", 500);
      return repo.spaces.remove(id);
    },
    previewMove: (fromSpaceId, payload) => repo.spaces.previewMove(fromSpaceId, payload),
    moveElements: (fromSpaceId, payload) => {
      if (!repo.spaces) throw elementError("当前库不支持空间", 500);
      return repo.spaces.moveElements(fromSpaceId, payload);
    },
    resolveSpaceId: (spaceId) => repo.resolveSpaceId?.(spaceId) ?? null,
    tags: (options) => repo.tags(options),
    tagAliases: (options) => repo.tagAliases(options),
    vocabulary: (options) => repo.vocabulary.read(options),
    setAlias: (payload) => repo.vocabulary.setAlias(vocabularyAlias(payload)),
    removeAlias: (kind, id) => repo.vocabulary.removeAlias(vocabularyKind(kind), elementId(id)),
    get: (id) => repo.get(id),
    enableLearning: (id, snapshot, learning) => repo.enableLearning(id, snapshot, learning),
    updateLearningStep: (id, value) => repo.updateLearningStep(id, value),
    clarifyLearning: (id, snapshot, data) => repo.clarifyLearning(id, snapshot, data),
    studyLearning: (id, snapshot, data) => repo.studyLearning(id, snapshot, data),
    restartLearning: (id, value) => repo.restartLearning(id, value),
    appendTags(payload, spaceId) {
      if (!Array.isArray(payload?.ids) || !payload.ids.length || payload.ids.length > maxElementBatch
        || Object.keys(payload).some(key => key !== "ids" && key !== "tags")) {
        throw elementError(`请选择 1–${maxElementBatch} 项内容并填写标签`);
      }
      const tags = elementTags(payload.tags);
      if (!tags.length) throw elementError("请填写至少一个标签");
      return repo.appendTags([...new Set(payload.ids.map(elementId))], tags, spaceId);
    },
    setMaterial(payload, spaceId) {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)
        || Object.keys(payload).some((key) => !["ids", "material"].includes(key))
        || typeof payload.material !== "boolean" || !Array.isArray(payload.ids)
        || !payload.ids.length || payload.ids.length > maxElementBatch) throw elementError("请选择 1–100 个内容并指定素材标记");
      return repo.setMaterial([...new Set(payload.ids.map(elementId))], payload.material, spaceId);
    },
    recordUsage: (id, payload) => repo.recordUsage(id, payload?.action),
    frequentMaterials: (spaceId, pins = []) => repo.frequentMaterials(spaceId, Date.now() - 30 * 86400000, pins.map(elementId)),
    usage(query) {
      const from = query.get("from") === null ? 0 : Number(query.get("from"));
      const to = query.get("to") === null ? Date.now() + 1 : Number(query.get("to"));
      const sort = query.get("sort") || "total";
      if (![from, to].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000)
        || from >= to || !["total", "copy", "reference"].includes(sort)) throw elementError("无效的统计时间范围或排序");
      return repo.usage({ from, to, sort });
    },
    lifecycle: (id) => repo.lifecycle(id),
    markers: (id, query) => repo.markers.list(id, query),
    marker: (id) => repo.markers.get(id),
    createMarker: (id, payload) => repo.markers.create(id, videoMarkerInput(payload)),
    updateMarker: (id, payload) => repo.markers.update(id, videoMarkerInput(payload, { update: true, existingTags: repo.markers.get(id).tags })),
    deleteMarker: (id, payload) => repo.markers.remove(id, markerRevision(payload.revision)),
    videoReferences: (id, query) => repo.markers.references(id, query),
    create(payload, creationSource = "manual") {
      const { material = false, spaceId, ...content } = payload;
      if (typeof material !== "boolean") throw elementError("无效的素材标记");
      return repo.createText({ ...elementContent(content), material, creationSource, spaceId });
    },
    update: (id, payload, spaceId) => repo.patch(id, payload, spaceId),
    trash: (id, spaceId) => repo.trash(id, spaceId),
    restore: (id, spaceId) => repo.restore(id, spaceId),
    async purgeTrash(payload, spaceId) {
      if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
          Object.keys(payload).some((key) => !["all", "ids"].includes(key)) ||
          (payload.all === true ? payload.ids !== undefined : payload.all !== undefined || !Array.isArray(payload.ids) || !payload.ids.length || payload.ids.length > maxElementBatch)) {
        throw elementError("请指定要删除的内容或明确清空全部回收站");
      }
      // Resolve once. File cleanup may yield between deletions, even if the default space changes.
      const currentSpace = repo.resolveSpaceId(spaceId);
      const ids = payload.all === true ? repo.trashIds(currentSpace) : [...new Set(payload.ids.map(elementId))];
      const deleted = [], failed = [], cleanupFailed = [];
      for (const id of ids) {
        let key;
        try { key = repo.purge(id, currentSpace); deleted.push(id); }
        catch (error) { failed.push({ id, message: error.statusCode ? error.message : "删除失败，请重试" }); continue; }
        // Commit references first: a file failure must never leave a restorable record without its original.
        if (key) {
          try {
            if (key.kind === "video") await videoStore.remove(key.storageKey);
            else if (key.kind === "album") {
              let incomplete = false;
              for (const storageKey of [...key.storageKeys, key.storageKey].filter(Boolean)) {
                try { await imageStore.remove(storageKey); }
                catch { incomplete = true; }
              }
              if (incomplete) cleanupFailed.push(id);
            } else await imageStore.remove(key);
          }
          catch { cleanupFailed.push(id); }
        }
      }
      return { deleted, failed, cleanupFailed };
    },
    excerptSource: (id, spaceId) => repo.excerptSource(id, spaceId),
    createLinkedNote: (payload, spaceId) => repo.createLinkedNote(spaceId, linkedNoteInput(payload)),
    relate: (a, b, type, name, semantics = {}) => repo.relate(a, b, type, name, relationSemantics({ ...semantics, name })),
    relateBatch: (payload) => repo.relateBatch(relationBatch(payload)),
    renameRelations: (payload) => repo.renameRelations(relationBatchUpdate(payload)),
    renameRelation: (id, payload) => repo.renameRelation(id, relationUpdate(payload)),
    renameTagRelation: (id, payload) => repo.renameTagRelation(id, relationUpdate(payload)),
    unrelatedTag: (id) => repo.unrelatedTag(id),
    unrelated: (id) => repo.unrelated(id),
    relations: (id, query) => repo.relations(id, query),
    tagRelationMembers: (id, query) => repo.tagRelationMembers(id, query),
    tagRelations: (id) => repo.tagRelations(id),
    canvas: (query) => repo.canvas.read(query),
    saveCanvas: (payload) => repo.canvas.save(canvasPositions(payload)),
    async thumbnail(id, width = null, { trash = false, foreground = false, regenerate = false } = {}) {
      if (width !== null && !imagePreviewWidths.includes(Number(width))) throw elementError("无效的预览宽度");
      const file = repo.image(id, { trash });
      return { bytes: await imageStore.thumbnail(file.storageKey, width === null ? undefined : Number(width), { foreground, regenerate }), contentType: "image/webp" };
    },
    async importImage(bytes, name, inputTags = [], material = false, spaceId, albumId, commit = (write) => write(), creationSource = "manual") {
      if (importing >= 2) throw elementError("正在保存图片，请稍后重试", 503);
      const tags = elementTags(inputTags);
      const originalName = name.split(/[\\/]/).pop().slice(0, 240) || "图片";
      importing++;
      try {
        const file = await imageStore.save(bytes, originalName);
        let result;
        try {
          file.contentHash = createHash("sha256").update(bytes).digest("hex");
          const existing = albumId ? null : repo.findImageByHash(file.contentHash, spaceId);
          const missingStorageKey = existing && !existing.deleted_at && !await imageStore.exists(existing.storage_key) ? existing.storage_key : undefined;
          result = commit(() => repo.importImage({ tags, material, creationSource, spaceId, albumId }, file, missingStorageKey));
        }
        catch (error) { await imageStore.remove(file.storageKey).catch(() => {}); throw error; }
        // The import is committed: a failed cleanup of the duplicate copy must not report failure.
        if (!result.keepFile) await imageStore.remove(file.storageKey).catch((error) => console.error("[jiva] duplicate image cleanup failed:", error.message));
        else for (const width of [400, 800]) await imageStore.thumbnail(file.storageKey, width).catch(() => {});
        return result.element;
      } finally { importing--; }
    },
    async image(id) {
      const file = repo.image(id);
      return { bytes: await imageStore.read(file.storageKey), contentType: file.mimeType };
    },
    async embeddedPrompt(id) {
      const file = repo.image(id);
      return readEmbeddedPrompt(await imageStore.read(file.storageKey));
    },
    async importVideo(stream, name, inputTags = [], material = false, spaceId, commit = (write) => write(), creationSource = "manual") {
      if (importingVideos >= 2) throw elementError("正在保存视频，请稍后重试", 503);
      const tags = elementTags(inputTags);
      const filename = name.split(/[\\/]/).pop();
      const parts = filename.match(/^(.*)(\.(?:mp4|m4v|webm|mov))$/i);
      const originalName = parts ? Array.from(parts[1]).slice(0, 240 - parts[2].length).join("") + parts[2]
        : Array.from(filename).slice(0, 240).join("") || "视频";
      importingVideos++;
      try {
        const file = await videoStore.save(stream, originalName);
        let result;
        try {
          const existing = repo.findVideoByHash(file.contentHash, spaceId);
          const missingStorageKey = existing && !existing.deleted_at && !await videoStore.exists(existing.storage_key) ? existing.storage_key : undefined;
          result = commit(() => repo.importVideo({ tags, material, creationSource, spaceId }, file, missingStorageKey));
        } catch (error) { await videoStore.remove(file.storageKey).catch(() => {}); throw error; }
        // Committed: a failed cleanup of the duplicate upload must not turn success into an error.
        if (!result.keepFile) await videoStore.remove(file.storageKey).catch((error) => console.error("[jiva] duplicate video cleanup failed:", error.message));
        return result.element;
      } finally { importingVideos--; }
    },
    async video(id) {
      const file = repo.video(id);
      return { handle: await videoStore.open(file.storageKey), contentType: file.mimeType, byteSize: file.byteSize, contentHash: file.contentHash };
    },

    createAlbum: (payload) => repo.createAlbum(payload),
    albumItems: (id) => repo.albumItems(id),
    updateAlbum: (id, payload) => repo.updateAlbum(id, payload),
    removeAlbumItem: (albumId, imageId) => repo.removeAlbumItem(albumId, imageId),
    videoStorage: (id) => repo.video(id),
    videoCover: (id) => videoStore.cover(repo.video(id).storageKey),
    async videoFirstFrame(id, options) {
      const { storageKey } = repo.video(id);
      const bytes = await videoStore.firstFrame(storageKey, options);
      try {
        if (repo.video(id).storageKey !== storageKey) throw elementError("视频已变化，请重试", 409);
      } catch (error) { await videoStore.removeFirstFrame(storageKey); throw error; }
      return { bytes, contentType: "image/png" };
    },
    async saveVideoCover(id, payload) {
      const { storageKey } = repo.video(id);
      const cover = await videoStore.saveCover(storageKey, payload);
      // A purge or repaired import may have completed while the cache was written.
      try {
        if (repo.video(id).storageKey !== storageKey) throw elementError("视频已变化，请重试", 409);
      } catch (error) { await videoStore.removeCover(storageKey); throw error; }
      return cover;
    },
  };
}
