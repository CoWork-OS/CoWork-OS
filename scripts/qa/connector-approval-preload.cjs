const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("fixture", {
  show: (callback) => ipcRenderer.on("fixture-approval", (_, approval) => callback(approval)),
  answer: (action, revision) => ipcRenderer.send("fixture-answer", action, revision),
});
