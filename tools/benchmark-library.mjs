// Run with Node 24+. Optional second argument: a trusted previous build's
// elementRepository.js. Both implementations query the same in-memory library.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { initDb } from "../src/server/data/sqlite.js";
import { createElementRepository } from "../src/server/data/elementRepository.js";

const count = Number(process.argv[2] || 10000);
if (!Number.isSafeInteger(count) || count < 1 || count > 1000000) throw new Error("Specify 1–1000000 notes");
const reference = process.argv[3] && (await import(pathToFileURL(path.resolve(process.argv[3])).href)).createElementRepository;
if (process.argv[3] && !reference) throw new Error("Expected an elementRepository.js module");
const cases = [
  {}, { q: "海边" }, { q: "找不到" }, { q: "收集2" }, { tags: ["收集500"] },
  { tags: ["收集2", "收集500"], tagMatch: "all" }, { q: "收集4", tags: ["收集500"] },
  { q: "海边", semanticIds: [3, 1, 990, 555, 812, 19, 512] }, { q: "收集", sort: "usage", kind: "text" },
];

function seed(db) {
  const date = "2026-01-01T00:00:00.000Z";
  db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
    INSERT INTO elements(kind,body,created_at,updated_at)
    SELECT 1,printf('%08d %s %s',i,CASE WHEN i%3=0 THEN '一段海边的旅行' ELSE '入夜后的草原' END,?),?,? FROM n`)
    .run(count, "长文章".repeat(35), date, date);
  const first = db.prepare("SELECT COALESCE(MAX(id),0) + 1 AS id FROM tags").get().id;
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<500)
    INSERT INTO tags(id,space_id,name,normalized_name) SELECT ${first}-1+i,1,'收集'||i,'收集'||i FROM n;
    INSERT INTO element_tags SELECT id,${first}+(id%500) FROM elements;
    INSERT INTO element_tags SELECT id,${first}+((id*7+131)%500) FROM elements WHERE id%4<>0;
    INSERT INTO element_tags SELECT id,${first}+499 FROM elements
      WHERE id%3=0 AND id%500<>499 AND (id*7+131)%500<>499;
    INSERT INTO tag_aliases VALUES(${first},${first+1}),(${first+1},${first+2}),(${first+120},${first+121})`);
}

function median(fn) {
  const values = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    fn();
    values.push(performance.now() - start);
  }
  return Number(values.sort((a, b) => a - b)[3].toFixed(2));
}

const db = initDb(":memory:");
try {
  seed(db);
  const current = createElementRepository(db), baseline = reference?.(db);
  console.log({ notes: count, bindings: db.prepare("SELECT count(*) AS n FROM element_tags").get().n });
  for (const filter of cases) {
    const params = { spaceId: 1, ...filter };
    const result = current.list(params);
    if (baseline) {
      assert.deepEqual(result, baseline.list(params), JSON.stringify(filter));
      const later = { ...params, page: 2 };
      assert.deepEqual(current.list(later), baseline.list(later), "second page " + JSON.stringify(filter));
    }
    console.log(JSON.stringify({
      filter, total: result.pagination.total, baselineMs: baseline ? median(() => baseline.list(params)) : undefined,
      medianMs: median(() => current.list(params)),
    }));
  }
} finally { db.close(); }
