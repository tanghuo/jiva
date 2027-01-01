import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const format = "jiva-library-backup-v1";
const database = "library.sqlite3";
const signature = Buffer.from("SQLite format 3\0");
const active = "资料库可能仍在使用。请完全退出 Jiva 和后台再试。若上次异常关闭，请先保留原目录，不要删除数据库日志。";
const changed = "目录内容在操作期间发生变化。请暂停其他写入后重试。";

async function folder(value) {
  if (!value || !path.isAbsolute(value) || !(await lstat(value)).isDirectory()) {
    throw new Error("请选择实际文件夹，不能使用链接或目录联接。");
  }
  return realpath(value);
}

async function regularFile(file) {
  const info = await lstat(file);
  if (!info.isFile()) throw new Error("无法读取链接或特殊文件。");
  return info;
}

async function checkLibrary(root) {
  const file = path.join(root, database);
  const invalid = "请选择包含 library.sqlite3 的 Jiva 数据目录。";
  try {
    const info = await regularFile(file);
    if (info.size < 100) throw new Error(invalid);
    const handle = await open(file, "r");
    try {
      const header = Buffer.alloc(signature.length);
      await handle.read(header, 0, header.length, 0);
      if (!header.equals(signature)) throw new Error(invalid);
    } finally { await handle.close(); }
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(invalid);
    throw error;
  }
}

// Never open the library through SQLite. Even opening an older database with
// the normal service can migrate it. Only a closed, stable tree is supported.
async function inventory(root, { signal, source = false } = {}) {
  signal?.throwIfAborted();
  await checkLibrary(root);
  const entries = [], stamp = createHash("sha256");
  let files = 0, bytes = 0;
  async function walk(directory, parent) {
    const names = (await readdir(directory)).sort();
    for (const name of names) {
      signal?.throwIfAborted();
      const file = path.join(directory, name);
      const relative = parent ? parent + "/" + name : name;
      const info = await lstat(file);
      if (!info.isFile() && !info.isDirectory()) throw new Error("请先移出链接或特殊文件「" + relative + "」。");
      if (!parent && /^library\.sqlite3-(wal|shm|journal)$/i.test(name)) throw new Error(active);
      if (!parent && name.toLowerCase() === ".runtime" && source) {
        if (!info.isDirectory() || (await readdir(file)).some(n => /^server-.*\.json$/i.test(n))) throw new Error(active);
        continue;
      }
      const dir = info.isDirectory();
      stamp.update(JSON.stringify([relative, dir, info.size, info.dev, info.ino, info.mtimeMs, info.ctimeMs]));
      entries.push({ relative, dir, size: dir ? 0 : info.size, dev: info.dev, ino: info.ino });
      if (dir) await walk(file, relative);
      else { files++; bytes += info.size; }
    }
  }
  await walk(root, "");
  return { entries, files, bytes, stamp: stamp.digest("hex") };
}

// Hash the bytes as they pass through the copy pipeline. Verification reopens
// the destination independently, including empty folders and unexpected files.
async function digestTree(root, tree, { destination, signal, onProgress }) {
  const digest = createHash("sha256");
  let bytes = 0, files = 0;
  const report = () => onProgress?.({
    stage: destination ? "copy" : "verify", files, bytes, totalFiles: tree.files, totalBytes: tree.bytes,
  });
  report();
  for (const { relative, dir, size, dev, ino } of tree.entries) {
    signal?.throwIfAborted();
    const source = path.join(root, relative);
    const target = destination && path.join(destination, relative);
    if (dir) {
      if (!(await lstat(source)).isDirectory()) throw new Error(changed);
      if (target) await mkdir(target, { mode: 0o700 });
      digest.update(JSON.stringify(["directory", relative]));
      continue;
    }
    const hash = createHash("sha256");
    await regularFile(source);
    const handle = await open(source, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || dev !== stat.dev || ino !== stat.ino || size !== stat.size) throw new Error(changed);
      let read = 0;
      async function* chunks() {
        for await (const chunk of handle.createReadStream({ signal, highWaterMark: 512 * 1024 })) {
          signal?.throwIfAborted();
          if ((read += chunk.length) > size) throw new Error(changed);
          hash.update(chunk);
          bytes += chunk.length;
          report();
          yield chunk;
        }
        if (read !== size) throw new Error(changed);
      }
      if (target) await pipeline(chunks, createWriteStream(target, { flags: "wx", mode: 0o600, flush: true }), { signal });
      else for await (const _ of chunks()) { /* Consume without retaining file contents. */ }
    } finally { await handle.close(); }
    digest.update(JSON.stringify(["file", relative, size, hash.digest("hex")]));
    files++;
    report();
  }
  signal?.throwIfAborted();
  return { files, bytes, directories: tree.entries.length - files, sha256: digest.digest("hex") };
}

async function compare(root, expected, options) {
  const tree = await inventory(root, options);
  const actual = await digestTree(root, tree, options);
  if (Object.keys(actual).some(key => expected[key] !== actual[key])) {
    throw new Error("校验不通过。文件可能缺失、新增或已改动，请保留原件并重新复制。");
  }
  if ((await inventory(root, options)).stamp !== tree.stamp) throw new Error(changed);
}

export async function verifyLibraryBackup(selected, { signal, onProgress } = {}) {
  const directory = await folder(selected);
  if (directory.toLowerCase().endsWith(".partial")) throw new Error("这是未完成的副本，请重新备份。");
  onProgress?.({ stage: "scan" });
  let record;
  try {
    const file = path.join(directory, "manifest.json");
    if ((await regularFile(file)).size > 16384) throw new Error();
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(16385);
      const { bytesRead } = await handle.read(buffer);
      record = JSON.parse(buffer.toString("utf8", 0, bytesRead));
      if (record?.format !== format || !/^[\da-f]{64}$/.test(record.sha256)) throw new Error();
    } finally { await handle.close(); }
  } catch { throw new Error("找不到有效的校验记录。请选择同时包含 manifest.json 和 data 的副本文件夹。"); }
  const root = await folder(path.join(directory, "data"));
  await compare(root, record, { signal, onProgress });
  return { directory, files: record.files, bytes: record.bytes, sha256: record.sha256 };
}

export async function createLibraryBackup(selected, parent, { signal, onProgress } = {}) {
  const source = await folder(selected), destination = await folder(parent);
  const relative = path.relative(source, destination);
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
    throw new Error("请将副本保存在数据目录以外的文件夹。");
  }
  onProgress?.({ stage: "scan" });
  const tree = await inventory(source, { signal, source: true });
  const space = await statfs(destination);
  if (space.bavail * space.bsize < tree.bytes) throw new Error("目标磁盘可用空间不足，请另选位置。");
  const createdAt = new Date().toISOString();
  const directory = path.join(destination, "Jiva-" + createdAt.slice(0, 19).replace(/[-:]/g, "") + "Z-" + randomUUID().slice(0, 8));
  const partial = directory + ".partial", data = path.join(partial, "data");
  signal?.throwIfAborted();
  await mkdir(partial, { mode: 0o700 });
  try {
    await mkdir(data, { mode: 0o700 });
    const summary = await digestTree(source, tree, { signal, onProgress, destination: data });
    await compare(data, summary, { signal, onProgress });
    const after = await inventory(source, { signal, source: true });
    if (after.stamp !== tree.stamp) throw new Error(changed);
    const manifest = JSON.stringify({ format, createdAt, ...summary }, null, 2) + "\n";
    await writeFile(path.join(partial, "manifest.json"), manifest, { flag: "wx", mode: 0o600, flush: true });
    signal?.throwIfAborted();
    await rename(partial, directory);
    return { directory, ...summary };
  } catch (error) {
    throw Object.assign(new Error(error.message, { cause: error }), { partial });
  }
}
