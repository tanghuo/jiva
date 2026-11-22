import { referenceMetadata, referenceRecords } from '../../shared/domain/referenceCollections.js';
import { elementError } from '../../shared/domain/elements.js';

// Data conversion only. The source's scripts, thumbnails and depth images are never imported.
export function poseGalleryPlan(rows, revision, groupLimit = null) {
  const metadata = referenceMetadata({ version: 1, source: 'ai-pose-gallery-zh',
    sourceUrl: 'https://github.com/anhao/ai-pose-gallery-zh', sourceRevision: revision,
    fields: [{ key: 'system', label: '体系', type: 'enum' }, { key: 'category', label: '分类', type: 'enum' }, { key: 'view', label: '视角', type: 'enum' }] });
  if (!Array.isArray(rows) || rows.length > 10000 || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw elementError('姿势清单必须是有效记录数组（最多 10000 条）');
  const groups = new Set();
  // Round-robin categories/systems so a small preview includes more than the first category.
  if (groupLimit) {
    const buckets = new Map();
    for (const row of rows) {
      const bucketKey = JSON.stringify([row['体系'], row['分类']]);
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
      const group = JSON.stringify([row['体系'], row['姿势编号']]);
      if (!buckets.get(bucketKey).includes(group)) buckets.get(bucketKey).push(group);
    }
    for (let index = 0; groups.size < groupLimit; index++) {
      let found = false;
      for (const bucket of buckets.values()) {
        if (bucket[index]) { groups.add(bucket[index]); found = true; }
        if (groups.size >= groupLimit) break;
      }
      if (!found) break;
    }
  }
  const records = referenceRecords(rows.filter(row => !groupLimit || groups.has(JSON.stringify([row['体系'], row['姿势编号']]))).map(row => ({
    sourceItemId: row.id, groupKey: JSON.stringify([row['体系'], row['姿势编号']]), groupLabel: row['姿势名称'],
    viewKey: row.id?.split('_').at(-1), viewLabel: row['角度'], variantKey: 'white-model', variantLabel: '白模',
    facets: { system: row['体系'], category: row['分类'], view: row['角度'] }, relativePath: row['原图'],
  })), metadata);
  return { metadata, records };
}
