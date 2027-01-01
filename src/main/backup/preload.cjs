const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) contextBridge.exposeInMainWorld("jivaBackup", {
  choose: key => ipcRenderer.invoke("backup:choose", key),
  run: mode => ipcRenderer.invoke("backup:run", mode),
  cancel: () => ipcRenderer.invoke("backup:cancel"),
  onProgress: callback => { ipcRenderer.on("backup:progress", (_event, progress) => callback(progress)); },
});
