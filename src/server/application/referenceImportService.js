import { elementError } from '../../shared/domain/elements.js';
import { albumTitle } from '../../shared/domain/albums.js';
import { poseGalleryPlan } from './poseGalleryAdapter.js';

export function createReferenceImportService({ repo, wiki, source, inspect }) {
  const running = new Map();
  let closing = false, previewing = false;
  function report(plan) {
    return { ...plan, running: running.has(plan.id), groupCount: new Set(plan.items.map(item => item.groupKey)).size,
      imageCount: new Set(plan.items.filter(item => item.hash).map(item => item.hash)).size,
      completed: plan.items.filter(item => item.state === 'done').length,
      failed: plan.items.filter(item => item.state === 'failed').length,
      skipped: plan.items.filter(item => item.problem).length };
  }
  async function fileSnapshot(directory, record, validate = false) {
    try {
      if (!/\.(png|jpe?g|webp|gif)$/i.test(record.relativePath)) throw elementError('不支持的图片格式');
      const bytes = await source.readReferenceFile(directory, record.relativePath);
      const hash = source.referenceHash(bytes);
      let problem = '';
      if (validate) try { await inspect(bytes); } catch (error) { problem = error.message; }
      return { hash, problem };
    } catch (error) {
      return { hash: null, problem: error.code === 'ENOENT' ? '原图文件缺失' : error.message };
    }
  }
  async function validatePlan(plan) {
    let manifest;
    try { manifest = await source.readReferenceFile(plan.directory, 'data/pose-zh.json', 8 * 1024 * 1024); }
    catch { throw elementError('来源目录或清单不可读取，请恢复目录或重新预览', 409); }
    if (source.referenceHash(manifest) !== plan.manifestHash) throw elementError('来源清单已变化，请重新预览', 409);
    for (const item of plan.items) {
      const current = await fileSnapshot(plan.directory, item);
      if (current.hash !== item.hash) throw elementError(`原文件已变化，请重新预览：${item.relativePath}`, 409);
    }
  }
  async function execute(id, limit) {
    let plan = repo.get(id);
    if (plan.started) repo.assertTarget(plan);
    await validatePlan(plan);
    if (closing) throw elementError('服务正在关闭，请稍后显式继续', 503);
    plan = { ...plan, ...repo.start(id, payload => wiki.createAlbum(payload)) };
    let processed = 0;
    for (const item of plan.items) {
      if (closing || processed >= limit) break;
      if (item.state === 'done') continue;
      repo.checkTarget(id);
      processed++;
      try {
        if (item.problem) throw elementError(item.problem);
        const bytes = await source.readReferenceFile(plan.directory, item.relativePath);
        if (source.referenceHash(bytes) !== item.hash) throw elementError('原文件已变化，请重新预览', 409);
        await wiki.importImage(bytes, item.relativePath, [], false, plan.spaceId, plan.albumId,
          write => repo.commit(id, item, write));
      } catch (error) {
        repo.fail(id, item.position, error.message);
        // A changed target must stop the run, including changes that happen while image decoding awaits.
        repo.checkTarget(id);
        if (error.statusCode === 409) throw error;
      }
    }
    return report(repo.get(id));
  }
  return {
    list: spaceId => repo.list(wiki.resolveSpaceId(spaceId)),
    get: id => report(repo.get(id)),
    async preview(input) {
      if (closing || previewing) throw elementError('正在检查参考来源，请稍后重试', 503);
      if (!input || Object.keys(input).some(key => !['directory', 'spaceId', 'title', 'groupLimit'].includes(key)) || input.spaceId == null) throw elementError('请明确选择导入空间');
      const spaceId = wiki.resolveSpaceId(input.spaceId), title = albumTitle(input.title || '姿势参考');
      if (input.groupLimit != null && (!Number.isSafeInteger(input.groupLimit) || input.groupLimit < 1 || input.groupLimit > 2000)) throw elementError('样本组数无效');
      previewing = true;
      try {
        const directory = await source.referenceDirectory(input.directory);
        const manifest = await source.readReferenceFile(directory, 'data/pose-zh.json', 8 * 1024 * 1024);
        const manifestHash = source.referenceHash(manifest);
        let rows;
        try { rows = JSON.parse(manifest.toString('utf8').replace(/^\uFEFF/, '')); }
        catch { throw elementError('来源 JSON 无效'); }
        const { metadata, records } = poseGalleryPlan(rows, await source.referenceSourceRevision(directory, manifestHash), input.groupLimit);
        const items = [];
        for (const record of records) items.push({ ...record, ...await fileSnapshot(directory, record, true) });
        if (closing) throw elementError('服务正在关闭，请稍后重新预览', 503);
        return report(repo.create({ directory, spaceId, title, metadata, manifestHash, items }));
      } finally { previewing = false; }
    },
    async continue(id, { limit = 2000 } = {}) {
      if (closing || running.has(id)) throw elementError('导入正在执行或服务正在关闭', 409);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2000) throw elementError('导入批量无效');
      const promise = execute(id, limit);
      running.set(id, promise);
      try { await promise; } finally { running.delete(id); }
      return report(repo.get(id));
    },
    async close() { closing = true; await Promise.allSettled([...running.values()]); },
  };
}
