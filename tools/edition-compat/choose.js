import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

// Only suggest the source checkout's library when this package is actually
// under its release directory. Never remember a path or open it implicitly.
async function localLibrary(resources) {
  if (!resources) return;
  const release = path.resolve(resources, "../../..");
  if (path.basename(release).toLowerCase() !== "release") return;
  const project = path.dirname(release);
  const file = path.join(project, "data/library.sqlite3");
  try {
    if (!(await lstat(path.join(project, "run.bat"))).isFile()) return;
    if (!(await lstat(path.join(project, "data"))).isDirectory()) return;
    const stat = await lstat(file);
    if (stat.isFile() && stat.nlink === 1 && stat.size >= 100) return file;
  } catch {
    // A missing or inaccessible checkout must not prevent manual selection.
  }
}

export async function chooseLibrary(dialog, classic, resources = process.resourcesPath) {
  const edition = classic ? "经典版" : "新版";
  const defaultPath = await localLibrary(resources);
  const selection = await dialog.showOpenDialog({
    ...(defaultPath ? { defaultPath } : {}),
    title: "Jiva · " + edition + " · 选择已有资料库里的 library.sqlite3",
    properties: ["openFile", "dontAddToRecent"],
    filters: [{ name: "Jiva 资料库 (library.sqlite3)", extensions: ["sqlite3"] }],
    buttonLabel: "查看所选资料库",
  });
  if (selection.canceled) return null;
  const file = selection.filePaths[0];
  if (!file || path.basename(file).toLowerCase() !== "library.sqlite3") {
    throw new Error("请选择资料库目录中的 library.sqlite3。若要恢复备份，请先复制完整目录。");
  }
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink > 1 || stat.size < 100) {
    throw new Error("无法使用空文件或链接。请选择完整资料库中的 library.sqlite3。");
  }
  const directory = path.dirname(await realpath(file));
  const effect = classic
    ? "保留现有结构和版本号。书桌草稿、固定项和常用筛选请在新版查看。"
    : "结构 57 或 58 将自动升级到 59。升级后请用本包的经典版切回，原版程序将无法打开。";
  const { response } = await dialog.showMessageBox({
    type: "warning", title: "Jiva · " + edition,
    message: "用" + edition + "读写这份资料库？",
    detail: directory + "\n\n" + effect + "\n\n请先完全退出其他版本，并用 Backup-Jiva.cmd 备份完整目录。",
    buttons: ["用" + edition + "打开", "取消"], defaultId: 1, cancelId: 1, noLink: true,
  });
  return response === 0 ? directory : null;
}
