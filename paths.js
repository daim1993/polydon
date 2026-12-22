const path = require("path");
const exe = process.platform === "win32" ? ".exe" : "";
const packaged = !!process.versions.electron && require("electron").app.isPackaged;
const resources = packaged ? process.resourcesPath : __dirname;
const binaries = packaged ? path.join(resources,"bin") : path.join(resources,"target","release");
module.exports = {
  starter: path.join(resources, "Starter"),
  scripts: packaged ? path.join(resources, "blender") : resources,
  indexer: path.join(binaries, (packaged ? "polydon-index" : "polydon") + exe),
  dropTarget: path.join(binaries, "drop_target" + exe)
};
