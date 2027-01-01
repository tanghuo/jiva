import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";

const busy = "资料库正在使用中。请完全退出另一个窗口和后台，稍后再打开。";

async function optionalStat(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

// Both edition backends use the same OS-owned name for the canonical data
// directory. It disappears even after an abnormal process exit. No lock file
// is left in the user's data or included in offline backups.
export async function acquireLibrary(directory, { existing = false } = {}) {
  if (!existing) await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  const windows = process.platform === "win32";
  const key = createHash("sha256").update(windows ? root.toLowerCase() : root).digest("hex");
  const name = windows ? "\\\\.\\pipe\\jiva-" + key : "\0jiva-" + key;
  const lock = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    lock.once("error", error => reject(error.code === "EADDRINUSE" ? new Error(busy) : error));
    lock.listen(name, resolve);
  });
  const release = () => new Promise(resolve => lock.close(resolve));
  try {
    const file = path.join(root, "library.sqlite3");
    const stat = await optionalStat(file);
    if (stat ? !stat.isFile() || stat.nlink > 1 || stat.size < 100 : existing) {
      throw new Error("未找到可用的 library.sqlite3。请选取实际资料库文件，不能使用链接或空文件。");
    }
    // Unmodified releases do not acquire this lock. Their runtime registration
    // plus SQLite's open WAL is a second stop condition. Ignore stale records
    // left by older builds after a clean SQLite shutdown.
    if (stat && await optionalStat(file + "-shm")) {
      const runtime = path.join(root, ".runtime");
      if (await optionalStat(runtime) && (await readdir(runtime)).some(name => /^server-.*\.json$/i.test(name))) {
        throw new Error(busy + " 若上次异常退出，请先保留原目录并用原版正常打开、退出。");
      }
    }
    return release;
  } catch (error) { await release(); throw error; }
}

export async function startExclusive(directory, start, options) {
  const release = await acquireLibrary(directory, options);
  try {
    const server = await start();
    const close = server.close.bind(server);
    let closing;
    server.close = () => closing ||= close().then(release);
    return server;
  } catch (error) { await release(); throw error; }
}
