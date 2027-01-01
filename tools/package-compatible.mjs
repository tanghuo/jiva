import { createHash } from "node:crypto";
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { adaptEdition, replaceOnce } from "./edition-compat/adapt.js";

const tools = import.meta.dirname;
const release = path.resolve(tools, "../release");
const classicBuild = path.join(release, "Jiva-20261212/win-unpacked");
const modernBuild = path.join(release, "Jiva-20261212-v2/win-unpacked");
const classicDigest = "6c1e52a22d0389fb5bab1107b2ddb75588d2c54555a8ece91d54a054ebbf4795";
const modernDigest = "9eceff71c871f8064d400fb7c8b78f27a2463917a14ab1f7706f4d39103c0432";

// Pin every input file, including runtime, both renderers and dependencies.
// Only win-unpacked is eligible. Never include a profile or a user's trial.
async function verify(root, expected) {
  const files = [];
  if (!(await lstat(root)).isDirectory()) throw new Error("Expected a directory: " + root);
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const name = path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/");
    if (entry.isDirectory()) continue;
    if (!entry.isFile() || /(?:^|\/)(?:\.runtime|trial|profile|\.env)(?:\/|$)|\.sqlite3(?:-|$)/i.test(name)) {
      throw new Error("Unexpected file: " + name);
    }
    files.push(name);
  }
  const digest = createHash("sha256");
  for (const name of files.sort()) {
    const content = await readFile(path.join(root, name));
    digest.update(name + "\0" + createHash("sha256").update(content).digest("hex") + "\n");
  }
  if (digest.digest("hex") !== expected) throw new Error("Unrecognized Windows build: " + root);
}

const windowsText = text => text.replace(/\r?\n/g, "\r\n");
async function writeLaunchers(target) {
  const template = name => readFile(path.join(tools, "windows", name), "utf8");
  const trial = await template("Try-Jiva.cmd");
  const backup = await template("Backup-Jiva.cmd");
  const formal = replaceOnce(backup, "%~dp0trial\\profile", "%~dp0profile");
  for (const [name, edition] of [["Jiva", "--modern"], ["Classic", "--classic"]]) {
    const tryCmd = replaceOnce(trial, 'Jiva.exe"', 'Jiva.exe" --trial ' + edition);
    const openCmd = replaceOnce(formal, "--library-backup", edition);
    await writeFile(path.join(target, "Try-" + name + ".cmd"), windowsText(tryCmd));
    await writeFile(path.join(target, "Open-" + name + ".cmd"), windowsText(openCmd));
  }
  await writeFile(path.join(target, "Backup-Jiva.cmd"), windowsText(backup));
  const guide = await readFile(path.join(tools, "edition-compat/guide.txt"), "utf8");
  await writeFile(path.join(target, "使用说明.txt"), "\uFEFF" + windowsText(guide));
}

async function assemble(destination) {
  try {
    await lstat(destination);
    throw new Error("Output already exists: " + destination);
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  await verify(classicBuild, classicDigest);
  await verify(modernBuild, modernDigest);
  const stage = await mkdtemp(path.join(path.dirname(destination), ".jiva-stage-"));
  const runtime = path.join(stage, "win-unpacked");
  await cp(modernBuild, runtime, { recursive: true, force: false, errorOnExist: true });
  const app = path.join(runtime, "resources/app");
  const classic = path.join(app, "classic");
  // The two pinned builds have byte-identical node_modules.
  await mkdir(classic);
  for (const part of ["src", "config", "dist", "tools", "package.json"]) {
    await cp(path.join(classicBuild, "resources/app", part), path.join(classic, part), { recursive: true });
  }
  await adaptEdition(classic, true);
  await adaptEdition(app, false);
  await mkdir(path.join(app, "editions"));
  for (const file of ["entry.js", "choose.js"]) {
    await copyFile(path.join(tools, "edition-compat", file), path.join(app, "editions", file));
  }
  const manifest = path.join(app, "package.json");
  const metadata = JSON.parse(await readFile(manifest, "utf8"));
  metadata.main = "editions/entry.js";
  await writeFile(manifest, JSON.stringify(metadata, null, 2) + "\n");
  await writeLaunchers(stage);
  await rename(stage, destination);
  console.log("Built " + destination);
}

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--output")) {
  throw new Error("Usage: node tools/package-compatible.mjs [--output new-directory]");
}
await assemble(path.resolve(args[1] || path.join(release, "Jiva-20261212-compatible")));
