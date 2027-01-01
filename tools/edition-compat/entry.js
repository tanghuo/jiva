import { app, dialog } from "electron";
import path from "node:path";
import { chooseLibrary } from "./choose.js";

const flag = name => process.argv.includes(name);
const smoke = flag("--smoke");
if (smoke) app.disableHardwareAcceleration();

async function launch() {
  for (const key of ["EXTERNAL_API_URL", "VITE_DEV_SERVER_URL", "NODE_BINARY", "PORTABLE_EXECUTABLE_DIR",
    "API_PORT", "JIVA_EXISTING_LIBRARY"]) delete process.env[key];
  if (flag("--library-backup")) {
    delete process.env.APP_DATA_DIR;
    return import("../src/main/main.js");
  }
  let classic = flag("--classic");
  if (flag("--trial")) {
    // The trial ignores inherited directories, even when started outside the shortcuts.
    process.env.APP_DATA_DIR = path.resolve(process.resourcesPath, "../../trial/data");
  } else if (smoke) {
    if (!process.env.APP_DATA_DIR) throw new Error("桌面测试需要明确指定临时库。");
  } else {
    delete process.env.APP_DATA_DIR;
    await app.whenReady();
    if (!classic && !flag("--modern")) {
      const { response } = await dialog.showMessageBox({
        title: "Jiva", message: "选择打开方式",
        detail: "接下来请选择已有资料库。需要空库试用时，请从 Try-Jiva.cmd 或 Try-Classic.cmd 启动。",
        buttons: ["新版", "经典版", "取消"], defaultId: 2, cancelId: 2, noLink: true,
      });
      if (response === 2) return app.quit();
      classic = response === 1;
    }
    const directory = await chooseLibrary(dialog, classic);
    if (!directory) return app.quit();
    process.env.APP_DATA_DIR = directory;
    process.env.JIVA_EXISTING_LIBRARY = "1";
  }
  return classic ? import("../classic/src/main/main.js") : import("../src/main/main.js");
}

void launch().catch(error => {
  console.error(error);
  if (!smoke) dialog.showErrorBox("Jiva · 未打开资料库", error.message);
  app.exit(1);
});
