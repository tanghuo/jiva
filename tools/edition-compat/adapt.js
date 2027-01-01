import { copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Only called on verified, staged copies. Fail the build if an integration
// point disappears or becomes ambiguous, including in the launch scripts.
export function replaceOnce(text, anchor, replacement) {
  const parts = text.split(anchor);
  if (parts.length !== 2) throw new Error("Unexpected build input: " + anchor);
  return parts.join(replacement);
}

async function adapt(file, replacements) {
  let source = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
  for (const [anchor, replacement] of replacements) source = replaceOnce(source, anchor, replacement);
  await writeFile(file, source);
}

export async function adaptEdition(root, classic) {
  const server = path.join(root, "src/server");
  const data = path.join(server, "data");
  const label = classic ? "经典版" : "新版";
  await copyFile(path.join(import.meta.dirname, "schema.js"), path.join(data, "editionSchema.js"));
  await copyFile(path.join(import.meta.dirname, "exclusive.js"), path.join(server, "editionExclusive.js"));
  await adapt(path.join(server, "server.js"), [
    ["const projectRoot =", 'import { startExclusive } from "./editionExclusive.js";\nconst projectRoot ='],
    ["const server = await createServer(options);",
      `const server = await startExclusive(options.dataDir || path.join(projectRoot, "data"),
    () => createServer(options), { existing: process.env.JIVA_EXISTING_LIBRARY === "1" });`],
  ]);
  await adapt(path.join(data, "sqlite.js"), [
    ["const keptBackups =", 'import { existsSync } from "node:fs";\nimport { prepareEditionSchema } from "./editionSchema.js";\nconst keptBackups ='],
    ["const db = new DatabaseSync(dbPath,", 'const allowEmpty = process.env.JIVA_EXISTING_LIBRARY !== "1" && (dbPath === ":memory:" || !existsSync(dbPath));\n  const db = new DatabaseSync(dbPath,'],
    ['db.exec("PRAGMA foreign_keys = ON;',
      `const { migrate } = prepareEditionSchema(db, latestWikiVersion, { allowEmpty });
    db.exec("PRAGMA foreign_keys = ON;`],
    ["if (backup) backupBeforeMigration(db, dbPath, pendingWikiVersions(db));\n    migrateWiki(db);",
      `if (migrate) {
      if (backup) backupBeforeMigration(db, dbPath, pendingWikiVersions(db));
      migrateWiki(db);
    }`],
  ]);
  await adapt(path.join(root, "src/main/main.js"), [
    ["if (smoke) {\n  app.disableHardwareAcceleration();\n}", "// The shared entry sets hardware acceleration before app readiness."],
    ...(classic ? [["const appDir = app.getAppPath();", 'const appDir = path.join(app.getAppPath(), "classic");']] : []),
    ['title: "Jiva", backgroundColor:', `title: "Jiva · ${label}" + (process.argv.includes("--trial") ? " · 隔离试用" : ""), backgroundColor:`],
    ["const pageUrl =", 'mainWindow.on("page-title-updated", event => event.preventDefault());\n  const pageUrl ='],
    ['if (!smoke) dialog.showErrorBox("Jiva", error.message);', `if (!smoke) {
    const reason = error.message.split("\\n")[0].replace(/^API process exited before readiness \\(.*?\\): (?:Error: )?/, "");
    const detail = reason.includes("file is not a database") ? "所选文件不是有效的 SQLite 资料库，请检查文件和备份。" : reason;
    dialog.showErrorBox("Jiva · ${label}启动失败", detail);
  }`],
    ['app.on("second-instance", show);', `app.on("second-instance", () => {
    show();
    if (!smoke) void dialog.showMessageBox({ message: "${label}正在运行", detail: "请完全退出当前窗口，再切换版本或资料库。" });
  });`],
  ]);
  if (!classic) return;
  await adapt(path.join(data, "spaceRepository.js"), [
    ["// Soft-archive keeps", `if (db.prepare("SELECT 1 FROM wiki_schema WHERE version=58").get() &&
            (db.prepare("SELECT 1 FROM desk_drafts WHERE space_id=? AND body<>''").get(id) ||
             db.prepare("SELECT 1 FROM desk_filters WHERE space_id=? LIMIT 1").get(id))) {
          throw elementError("请在新版处理书桌草稿和常用筛选，再删除空间", 409);
        }
        // Soft-archive keeps`],
  ]);
  await adapt(path.join(server, "http/routes.js"), [
    ['["GET /api/instance", async (_req, res) => json(res, 200, instance)],',
      `["GET /api/instance", async (_req, res) => {
      const { application, protocolVersion, instanceId } = instance;
      json(res, 200, access === "lan" ? { application, protocolVersion, instanceId } : instance);
    }],`],
  ]);
}
