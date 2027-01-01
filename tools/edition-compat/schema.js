import { createHash } from "node:crypto";

// Fingerprints of the two reviewed builds. Each pair is before/after the first
// start of the usage service, which creates token_usage outside wikiMigrations.
// The test rebuilds all six shapes from the repository migrations.
const definitions = new Map([
  [57, [
    "fe01145ab8c2d83a8fbf85ce575558853da6a8be34bb7be2f8561f22e91b20be",
    "5d3abf455d25c5b979ffaee6d941e47abfeed7a3a790b297071decaf71924669",
  ]],
  [58, [
    "572044f4835d5d2a64692640a9f3fa1096c3af8b5c38808ddff7f3a5bf627ff2",
    "1013a525d9fd34c354ea16a19294bf2a5114b634cdff0347f7f6fa267bd8a986",
  ]],
  [59, [
    "e5e362904d8992b5f02edb46fd884f28b662b8c47a052d663461c480f501456f",
    "b26eb4d7a4ebcad44c23a6a73468857f3182592d3d44e7bb9e037237f34b6783",
  ]],
]);

// The original collector left an independent items table and five indexes.
// Verify the complete group, including constraints and the partial index.
// No application table or unknown trigger is excluded from verification.
const collectorDigest = "d14e892cb20aec66a71db02de2b178825b32a7064e81078b34a84018046a1460";
const fingerprint = shape => createHash("sha256").update(JSON.stringify(shape)).digest("hex");
const mismatch = "实际数据结构与已验证的版本不一致。请使用原程序核对，勿手动修改版本号。";

// These definitions must reproduce the exact reviewed v12 DDL. The normal
// full-schema fingerprints above verify their text before any SQL runs.
const relationTables = ["element_relations", "tag_relations"];
function invalidDirection(table, prefix) {
  return `(abs(${prefix}direction)=1 AND (length(trim(${prefix}name))=0 OR length(trim(${prefix}reverse_name))=0))
          OR (${prefix}direction IN(0,2) AND ${prefix}reverse_name!='')` +
    (table === "element_relations" ? ` OR (${prefix}kind=2 AND ${prefix}direction!=0)` : "");
}
const guards = relationTables.flatMap(table => ["INSERT", "UPDATE"].map(event => {
  const name = table + "_direction_" + event.toLowerCase();
  const sql = `CREATE TRIGGER ${name} BEFORE ${event} ON ${table}
        WHEN ${invalidDirection(table, "NEW.")}
        BEGIN SELECT RAISE(ABORT,'关联方向与正反名称不完整，标题关联不能改变方向'); END`;
  return ["trigger", name, table, sql];
}));

function checkLayout(db, rows, version) {
  const all = rows.map(row => [row.type, row.name, row.tbl_name, row.sql.replaceAll("\r\n", "\n")]);
  const collector = all.filter(row => row[2] === "items");
  if (collector.length && fingerprint(collector) !== collectorDigest) throw new Error(mismatch);
  const core = all.filter(row => row[2] !== "items");
  const approved = definitions.get(version);
  if (approved.includes(fingerprint(core))) return false;

  // Only this known collector lineage may lack the entire set. A partial set,
  // altered definition, missing unrelated trigger or any other drift fails.
  if (!collector.length || core.some(row => guards.some(guard => guard[1] === row[1]))) {
    throw new Error(mismatch);
  }
  const complete = core.concat(guards).sort((a, b) => {
    const left = a[0] + "/" + a[1], right = b[0] + "/" + b[1];
    return left === right ? 0 : left < right ? -1 : 1;
  });
  if (!approved.includes(fingerprint(complete))) throw new Error(mismatch);
  for (const table of relationTables) {
    if (db.prepare(`SELECT 1 FROM main.${table} WHERE ${invalidDirection(table, "")} LIMIT 1`).get()) {
      throw new Error("旧库中存在方向或名称不完整的关联，已停止打开。请用原程序核对。");
    }
  }
  return true;
}

function inspect(db, { allowEmpty = false } = {}) {
  const rows = db.prepare(`SELECT type,name,tbl_name,sql FROM main.sqlite_schema
    WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY type,name`).all();
  if (allowEmpty && !rows.length) return { version: null, temporaryGuards: false };
  if (!rows.some(row => row.type === "table" && row.name === "wiki_schema")) {
    throw new Error("没有识别到 Jiva 资料库，请检查文件。");
  }
  const versions = db.prepare("SELECT version FROM main.wiki_schema ORDER BY version LIMIT 60").all();
  const version = versions.at(-1)?.version;
  if (!definitions.has(version)) {
    const found = Number.isSafeInteger(version) ? "检测到结构版本 " + version + "。" : "";
    throw new Error(found + "切换包仅支持结构版本 57、58、59。请使用与这个资料库匹配的程序。");
  }
  if (versions.length !== version || versions.some((row, index) => row.version !== index + 1)) {
    throw new Error("资料库的升级记录不连续，已停止打开。请保留原件并检查备份。");
  }
  return { version, temporaryGuards: checkLayout(db, rows, version) };
}

export function inspectSchema(db, options) {
  return inspect(db, options).version;
}

// Run before changing journal mode or migrating. TEMP triggers live on the
// sole writable connection, disappear on close and never enter the backup.
export function prepareEditionSchema(db, nativeVersion, options) {
  const { version, temporaryGuards } = inspect(db, options);
  if (temporaryGuards) {
    for (const [, , table, sql] of guards) {
      db.exec(sql.replace("CREATE TRIGGER ", "CREATE TEMP TRIGGER IF NOT EXISTS ")
        .replace(" ON " + table + "\n", " ON main." + table + "\n"));
    }
  }
  return { migrate: version === null || version <= nativeVersion };
}
