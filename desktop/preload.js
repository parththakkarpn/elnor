const { contextBridge, ipcRenderer } = require("electron");

const runtimeCfg = ipcRenderer.sendSync("elnor:get-config") || {};
const apiBase = runtimeCfg.apiBase || "http://127.0.0.1:8000/api";
const apiToken = runtimeCfg.apiToken || "";

contextBridge.exposeInMainWorld("elnorDesktop", {
  apiBase,
  apiToken,
  isMac: process.platform === "darwin",
  platform: process.platform,
  onDownloadComplete: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on("elnor:download-complete", listener);
    return () => {
      ipcRenderer.removeListener("elnor:download-complete", listener);
    };
  },
  showItemInFolder: (fullPath) => ipcRenderer.invoke("elnor:show-in-folder", fullPath),
  openExternalFile: (fullPath) => ipcRenderer.invoke("elnor:open-file", fullPath),
});
