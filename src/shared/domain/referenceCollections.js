import { elementError } from './elements.js';
import { albumSourceUrl, maxAlbumItems } from './albums.js';

export const referenceVersion = 1;
export function displayableReference(data) {
  const reference = data?.reference;
  if (data?.album?.album?.displayType === 'unknown' || reference?.version !== referenceVersion ||
    !Array.isArray(reference.fields) || !reference.fields.every(field => ['enum', 'text'].includes(field?.type)) ||
    !Array.isArray(reference.records)) return null;
  return reference;
}
export function referenceText(value, name, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw elementError(`${name}无效`);
  return value.trim().normalize('NFC');
}
export function referenceMetadata(value) {
  if (!value || value.version !== referenceVersion) throw elementError('不支持的参考元数据版本');
  if (!Array.isArray(value.fields) || value.fields.length > 8) throw elementError('参考筛选字段无效');
  const keys = new Set();
  const fields = value.fields.map(field => {
    const key = referenceText(field.key, '筛选字段', 40);
    if (!/^[a-z][a-zA-Z0-9]*$/.test(key) || keys.has(key) || !['text', 'enum'].includes(field.type)) throw elementError('参考筛选字段无效');
    keys.add(key);
    return { key, label: referenceText(field.label, '筛选名称', 40), type: field.type };
  });
  return { version: referenceVersion, source: referenceText(value.source, '来源', 80), sourceUrl: albumSourceUrl(value.sourceUrl),
    sourceRevision: referenceText(value.sourceRevision, '来源版本', 200), fields };
}
export function referenceRecords(values, metadata) {
  if (!Array.isArray(values) || !values.length || values.length > maxAlbumItems) throw elementError(`参考记录须为 1–${maxAlbumItems} 条`);
  const identities = new Set(), slots = new Set(), labels = new Map();
  return values.map((value, position) => {
    const record = { position };
    for (const key of ['sourceItemId', 'groupKey', 'groupLabel', 'viewKey', 'viewLabel', 'variantKey', 'variantLabel']) record[key] = referenceText(value[key], key);
    const identity = JSON.stringify([record.sourceItemId, record.variantKey]);
    const slot = JSON.stringify([record.groupKey, record.viewKey, record.variantKey]);
    if (identities.has(identity) || slots.has(slot)) throw elementError(`来源记录或组内视角冲突：${record.sourceItemId}`, 409);
    if (labels.has(record.groupKey) && labels.get(record.groupKey) !== record.groupLabel) throw elementError('同组名称不一致', 409);
    identities.add(identity); slots.add(slot); labels.set(record.groupKey, record.groupLabel);
    record.facets = Object.fromEntries(metadata.fields.map(field => [field.key, referenceText(value.facets?.[field.key], field.label)]));
    return { ...record, relativePath: referenceText(value.relativePath, '图片路径', 1000) };
  });
}

export function referenceGroups(records, { q = '', facets = {}, selections = {}, fields = [] } = {}) {
  const query = String(q).trim().toLocaleLowerCase();
  const groups = new Map();
  for (const record of records || []) {
    if (Object.entries(facets).some(([key, value]) => value && (fields.find(field => field.key === key)?.type === 'text'
      ? !String(record.facets?.[key] || '').toLocaleLowerCase().includes(String(value).toLocaleLowerCase())
      : record.facets?.[key] !== value))) continue;
    if (query && ![record.groupLabel, record.viewLabel, record.variantLabel, ...Object.values(record.facets || {})].join(' ').toLocaleLowerCase().includes(query)) continue;
    if (!groups.has(record.groupKey)) groups.set(record.groupKey, { key: record.groupKey, label: record.groupLabel, members: [] });
    groups.get(record.groupKey).members.push(record);
  }
  return [...groups.values()].map(group => ({ ...group, selected: group.members.find(record => referenceSelectionKey(record) === selections[group.key]) || group.members[0] }));
}
export const referenceSelectionKey = record => JSON.stringify([record.sourceItemId, record.variantKey]);
