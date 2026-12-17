const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("api", {
  ...Object.fromEntries(
    [
      "addon",
      "installConnector",
      "scan",
      "roots",
      "thumbnail",
      "folder",
      "remove",
      "search",
      "online",
      "provider",
      "webSearch",
      "download",
      "reveal",
      "window",
      "blender",
    ].map((k) => [k, (...args) => ipcRenderer.invoke(k, ...args)]),
  ),
  drag: (file, bridge) => ipcRenderer.send("drag", file, bridge),
  onConnector: (fn) => ipcRenderer.on("connector", (_, message) => fn(message)),
});
