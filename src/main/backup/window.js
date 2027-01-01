import { app, BrowserWindow, dialog, ipcMain } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createLibraryBackup, verifyLibraryBackup } from "./files.js";

const titles = new Map([
  ["source", "选择含 library.sqlite3 的数据目录"],
  ["destination", "选择存放副本的文件夹"],
  ["backup", "选择含 manifest.json 和 data 的副本"],
]);

function failureMessage(failure) {
  switch (failure.cause?.code || failure.code) {
    case "ENOSPC": return "目标磁盘空间不足，请另选位置。";
    case "ENAMETOOLONG": return "文件路径过长，请选择更靠近磁盘根目录的保存位置。";
    case "EBUSY": return "文件正在使用，请关闭占用它的程序后重试。";
    case "EACCES": case "EPERM": case "EROFS": return "无法读写所选位置，请检查目录权限和磁盘状态。";
    case "ENOTDIR": case "ENOENT": return "文件或目录已不存在，请确认选择的路径及磁盘连接。";
    default: return failure.message;
  }
}

export async function openBackupWindow({ show = true } = {}) {
  const page = path.join(import.meta.dirname, "index.html");
  const url = pathToFileURL(page).href;
  const win = new BrowserWindow({
    title: "Jiva · 备份助手", width: 820, height: 736, minWidth: 600, minHeight: 586,
    icon: path.join(app.getAppPath(), app.isPackaged ? "dist/renderer/brand/jiva.ico" : "src/renderer/public/brand/jiva.ico"),
    backgroundColor: "#f5f2ec", show,
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true,
      nodeIntegration: false, partition: "jiva-backup",
    },
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const paths = new Map();
  let controller, picking = false, closing = false;
  function bind(name, handler) {
    ipcMain.handle(name, (event, value) => {
      if (win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
          event.senderFrame.url !== url) throw new Error("仅能在备份助手中执行。");
      return handler(value);
    });
    win.once("closed", () => ipcMain.removeHandler(name));
  }
  bind("backup:choose", async key => {
    if (!titles.has(key) || controller || picking) return null;
    picking = true;
    try {
      const result = await dialog.showOpenDialog(win, {
        title: titles.get(key), properties: ["openDirectory", "dontAddToRecent"],
      });
      if (result.canceled || result.filePaths.length !== 1) return null;
      paths.set(key, result.filePaths[0]);
      return paths.get(key);
    } finally { picking = false; }
  });
  bind("backup:cancel", () => { controller?.abort(); });
  bind("backup:run", async mode => {
    if (controller || picking) return { error: "请等待当前操作完成。" };
    if (!(mode === "create" && paths.has("source") && paths.has("destination") ||
          mode === "verify" && paths.has("backup"))) return { error: "请先选择文件夹。" };
    controller = new AbortController();
    let last = 0, stage;
    const options = { signal: controller.signal, onProgress: progress => {
      if (progress.stage === stage && Date.now() - last < 100) return;
      last = Date.now();
      stage = progress.stage;
      if (!win.isDestroyed()) win.webContents.send("backup:progress", progress);
    } };
    // Treat .asar files in the user's library as ordinary byte streams.
    const previous = process.noAsar;
    try {
      process.noAsar = true;
      const result = mode === "create"
        ? await createLibraryBackup(paths.get("source"), paths.get("destination"), options)
        : await verifyLibraryBackup(paths.get("backup"), options);
      return { result };
    } catch (failure) {
      return { error: controller.signal.aborted ? "操作已取消。" : failureMessage(failure), partial: failure.partial };
    } finally {
      process.noAsar = previous;
      controller = null;
      if (closing) win.destroy();
    }
  });
  win.on("close", event => {
    if (!controller) return;
    event.preventDefault();
    if (closing) return;
    const stop = dialog.showMessageBoxSync(win, {
      type: "question", title: "Jiva", message: "停止当前操作并退出？", detail: "未完成的副本会保留在目标位置。原件不受影响。",
      buttons: ["继续操作", "停止并退出"], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (stop === 1) { closing = true; controller.abort(); }
  });
  win.on("closed", () => { controller?.abort(); app.quit(); });
  app.on("second-instance", () => { if (!win.isDestroyed()) { win.restore(); win.focus(); } });
  await win.loadFile(page);
  return win;
}
