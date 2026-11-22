import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poseGalleryPlan } from '../../src/server/application/poseGalleryAdapter.js';
import { referenceGroups, referenceSelectionKey } from '../../src/shared/domain/referenceCollections.js';
import { poseRecord } from '../helpers/referenceCollections.js';

test('group filtering counts matching members and preserves or replaces the selected view correctly', () => {
  const { metadata, records } = poseGalleryPlan([poseRecord('a_front'), poseRecord('a_side', '体系甲', 'P001', '侧面'), poseRecord('b_front', '体系乙', 'P001', '正面', '坐姿')], 'test');
  const selected = { [records[0].groupKey]: referenceSelectionKey(records[1]) };
  assert.equal(referenceGroups(records, { selections: selected })[0].selected.viewLabel, '侧面');
  const groups = referenceGroups(records, { selections: selected, facets: { view: '正面' }, fields: metadata.fields });
  assert.equal(groups.length, 2); assert.equal(groups[0].members.length, 1); assert.equal(groups[0].selected.viewLabel, '正面');
  assert.equal(referenceGroups(records, { q: '侧面', facets: { category: '站姿' } }).length, 1);
  assert.equal(referenceGroups(records, { facets: { category: '站' } }).length, 0);
  assert.equal(referenceGroups(records, { facets: { category: '站' }, fields: [{ key: 'category', type: 'text' }] }).length, 1);
});

test('sample adapter takes twenty groups across systems and imports only originals and white model', () => {
  const rows = Array.from({ length: 60 }, (_, i) => poseRecord(`${i}_front`, i < 30 ? '甲' : '乙', `P${i}`, '正面', i % 2 ? '坐姿' : '站姿'));
  const { records } = poseGalleryPlan(rows, 'pinned', 20);
  assert.equal(new Set(records.map(record => record.groupKey)).size, 20);
  assert.equal(new Set(records.map(record => record.facets.system)).size, 2);
  assert.ok(records.every(record => record.relativePath.startsWith('img/') && record.variantKey === 'white-model'));
});
