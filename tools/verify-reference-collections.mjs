// Optional acceptance against the actual upstream dataset, always in an isolated library.
// node tools/verify-reference-collections.mjs <local-repository> <new-output-directory>
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { initDb } from '../src/server/data/sqlite.js';
import { createElementRepository } from '../src/server/data/elementRepository.js';
import { createElementService } from '../src/server/application/elementService.js';
import { createImageStore } from '../src/server/assets/imageStore.js';
import { createReferenceImportRepository } from '../src/server/data/referenceImportRepository.js';
import { createReferenceImportService } from '../src/server/application/referenceImportService.js';
import * as source from '../src/server/assets/referenceSource.js';

const [directory, output] = process.argv.slice(2);
if (!directory || !output) throw new Error('Usage: node tools/verify-reference-collections.mjs <repository> <new-output-directory>');
await mkdir(output); // refuse to modify an existing library
const db = initDb(path.join(output, 'library.sqlite3'));
const store = createImageStore(path.join(output, 'assets'));
const wiki = createElementService(createElementRepository(db), store);
const imports = createReferenceImportService({ repo: createReferenceImportRepository(db), wiki, source, inspect: store.inspect });
try {
  const reports = [];
  for (const [title, groupLimit] of [['姿势参考 · 20组验收', 20], ['姿势参考 · 白模完整验收', null]]) {
    const started = Date.now();
    const plan = await imports.preview({ directory: path.resolve(directory), spaceId: 1, title, ...(groupLimit ? { groupLimit } : {}) });
    assert.equal(plan.skipped, 0);
    if (groupLimit) assert.equal(plan.groupCount, groupLimit);
    const result = await imports.continue(plan.id), detail = wiki.albumItems(result.albumId);
    assert.equal(result.completed, plan.items.length); assert.equal(result.failed, 0);
    assert.equal(detail.reference.records.length, plan.items.length);
    assert.equal(detail.items.length, plan.imageCount);
    assert.ok(detail.items.length <= 2000);
    const repeated = await imports.continue(plan.id);
    assert.equal(wiki.albumItems(result.albumId).items.length, detail.items.length);
    assert.equal(repeated.completed, result.completed);
    const report = { title, albumId: result.albumId, groups: plan.groupCount, sourceRecords: plan.items.length, images: detail.items.length,
      sourceRevision: plan.metadata.sourceRevision, manifestHash: plan.manifestHash, missing: plan.skipped, failed: result.failed,
      systems: [...new Set(plan.items.map(item => item.facets.system))], categories: [...new Set(plan.items.map(item => item.facets.category))],
      durationMs: Date.now() - started };
    reports.push(report); console.log(JSON.stringify(report));
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  await writeFile(path.join(output, 'acceptance.json'), JSON.stringify(reports, null, 2));
} finally { await imports.close(); db.close(); }
