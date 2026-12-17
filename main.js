const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  nativeImage,
} = require("electron");
const fs = require("fs"),
  path = require("path"),
  { spawn, execFile } = require("child_process"),
  { pathToFileURL } = require("url");
const online = require("./online");
const connector = require("./connector");
const sharp = require("sharp");
sharp.cache({ memory: 32, files: 0, items: 16 });
sharp.concurrency(2);
const imageFiles = new Map();
let byPath = new Map();
let win,
  engine,
  allowed = new Set(),
  queue = [],
  roots,
  downloads,
  state;
function query(data) {
  return new Promise((resolve, reject) => {
    if (!engine || engine.exitCode !== null)
      return reject(Error("Index unavailable"));
    queue.push({ resolve, reject });
    engine.stdin.write(JSON.stringify(data) + "\n");
  });
}
function save() {
  fs.writeFileSync(state, JSON.stringify(roots));
}
function check(file) {
  if (!allowed.has(file)) throw Error("File is outside library");
  return file;
}
const handle = (k, fn) => ipcMain.handle(k, (_, ...a) => fn(...a));
handle("scan", async () => {
  const snapshot = roots.slice();
  const result = await query({ roots: snapshot });
  imageFiles.clear();
  allowed.clear();
  byPath.clear();
  for (let a of result.assets) {
    byPath.set(a.files[0].path, a);
    for (let f of a.files) {
      allowed.add(f.path);
      f.url = pathToFileURL(f.path).href;
    }
    const image =
      a.preview ||
      a.files.find((f) => ["Image", "Base Color"].includes(f.role))?.path;
    if (image) {
      imageFiles.set(a.files[0].path, image);
      a.hasImage = true;
    }
    if (a.preview) a.preview = pathToFileURL(a.preview).href;
  }
  return { ...result, roots: snapshot, downloads };
});
handle("thumbnail", async (key) => {
  const file = imageFiles.get(key);
  if (!file) return null;
  try {
    const data = await sharp(file, {
      sequentialRead: true,
      limitInputPixels: 150000000,
    })
      .rotate()
      .resize(440, 440, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 1 })
      .toBuffer();
    return "data:image/webp;base64," + data.toString("base64");
  } catch {
    return null;
  }
});
handle("roots", () => roots);
handle("search", (q) => query({ q }));
function add(root) {
  if (!roots.includes(root)) {
    roots.push(root);
    save();
  }
}
handle("folder", async () => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "multiSelections"],
  });
  filePaths.forEach(add);
  return filePaths[0];
});
handle("remove", (root) => {
  const next = roots.filter((r) => r !== root);
  fs.writeFileSync(state, JSON.stringify(next));
  roots = next;
  return roots;
});
handle("reveal", (file) => shell.showItemInFolder(check(file)));
handle("online", (...args) => online.search(...args));
handle("provider", (key) => {
  const item = online.files.get(key);
  if (item) return shell.openExternal(item.url);
});
handle("webSearch", (q, site) => {
  const sites = {
    Fab: "fab.com",
    CGTrader: "cgtrader.com",
    TurboSquid: "turbosquid.com",
    Web: "",
  };
  if (typeof q !== "string" || !Object.hasOwn(sites, site)) return;
  const text = [
    q.slice(0, 300),
    "free downloadable 3D assets",
    sites[site] && "site:" + sites[site],
  ]
    .filter(Boolean)
    .join(" ");
  return shell.openExternal(
    "https://www.google.com/search?q=" + encodeURIComponent(text),
  );
});
const active = new Set();
handle("download", async (id) => {
  if (active.has(id) || !online.files.has(id) || !/^[\w-]+$/.test(id))
    throw Error("Invalid download");
  active.add(id);
  try {
    let local;
    if (
      !fs.existsSync(path.join(downloads, id)) &&
      online.files.get(id).source === "Sketchfab"
    ) {
      const { filePaths } = await dialog.showOpenDialog(win, {
        title: "Import the file downloaded from Sketchfab",
        defaultPath: app.getPath("downloads"),
        properties: ["openFile"],
        filters: [
          { name: "Sketchfab model", extensions: ["zip", "glb", "fbx"] },
        ],
      });
      local = filePaths[0];
      if (!local) return false;
    }
    await online.download(id, downloads, local);
    add(downloads);
    return path.join(downloads, id) + path.sep;
  } finally {
    active.delete(id);
  }
});
handle("window", (action) => {
  if (action === "close") win.close();
  if (action === "min") win.minimize();
  if (action === "max") win.isMaximized() ? win.unmaximize() : win.maximize();
});
handle("addon", () =>
  shell.showItemInFolder(path.join(__dirname, "polydon_blender.py")),
);
let installing = false;
const pendingRestart = new Set();
async function setupConnector(exe) {
  if (installing || !exe || win.isDestroyed()) return;
  installing = true;
  try {
    if (!pendingRestart.has(exe)) {
      win.webContents.send("connector", "Installing the Blender connector…");
      await connector.install(exe);
      pendingRestart.add(exe);
    }
    if (!win.isDestroyed())
      await dialog.showMessageBox(win, {
        type: "info",
        title: "Polydon",
        message: "Blender connector installed",
        detail:
          "Save your work and restart Blender once. Drop a material card into the 3D viewport in Object Mode, then click a mesh with the eyedropper.",
      });
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed())
      await dialog.showMessageBox(win, {
        type: "error",
        title: "Polydon",
        message: "Couldn’t install the Blender connector",
        detail:
          "Automatic setup supports Blender 4.2 or newer under Program Files / Blender Foundation. Check for an older Polydon add-on or use Show add-on file in Preferences.",
      });
  } finally {
    installing = false;
  }
}
handle("installConnector", () =>
  setupConnector(connector.installedBlenders()[0] || "unavailable"),
);
ipcMain.on("drag", (e, file, bridge) => {
  if (!allowed.has(file)) return;
  const card = bridge && byPath.has(file);
  const connected = card && connector.ready(app.getPath("temp"));
  // Blender's native image handler would otherwise create a reference image.
  if (
    connected ||
    (card && byPath.get(file).kind === "Materials" && connector.running())
  ) {
    const asset = byPath.get(file);
    file = path.join(
      app.getPath("temp"),
      "polydon-" + require("crypto").randomUUID() + ".polydon",
    );
    fs.writeFileSync(file, JSON.stringify(asset));
  }
  if (card && !connected) {
    connector
      .dropTarget()
      .then(setupConnector)
      .catch((err) => {
        console.error(err);
        if (!win.isDestroyed())
          win.webContents.send(
            "connector",
            "Couldn’t detect Blender. Use Install connector in Preferences.",
          );
      });
  }
  e.sender.startDrag({
    file,
    icon: nativeImage
      .createFromPath(path.join(__dirname, "ui", "drag.png"))
      .resize({ width: 48 }),
  });
});
handle("blender", async (file) => {
  const blender = connector.installedBlenders()[0];
  if (!blender) throw Error("Blender was not found");
  const asset = byPath.get(check(file));
  const { filePath } = await dialog.showSaveDialog(win, {
    defaultPath:
      asset.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 160) + ".blend",
    filters: [{ name: "Blender", extensions: ["blend"] }],
  });
  if (!filePath) return;
  const manifest = path.join(
    app.getPath("temp"),
    "polydon-" + Date.now() + ".json",
  );
  fs.writeFileSync(manifest, JSON.stringify(asset));
  try {
    await require("util").promisify(execFile)(
      blender,
      [
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "--python",
        path.join(__dirname, "export.py"),
        "--",
        manifest,
        filePath,
      ],
      { windowsHide: true },
    );
    shell.showItemInFolder(filePath);
  } finally {
    fs.unlinkSync(manifest);
  }
});
app.whenReady().then(() => {
  const base = process.env.POLYDON_TEST || app.getPath("userData");
  state = path.join(base, "folders.json");
  downloads = path.join(
    process.env.POLYDON_TEST || app.getPath("downloads"),
    "Polydon",
  );
  roots = fs.existsSync(state)
    ? JSON.parse(fs.readFileSync(state))
    : [path.join(__dirname, "Starter")];
  engine = spawn(path.join(__dirname, "target/release/polydon.exe"), [], {
    windowsHide: true,
  });
  require("readline")
    .createInterface({ input: engine.stdout })
    .on("line", (s) => queue.shift()?.resolve(JSON.parse(s)));
  engine.on("close", () =>
    queue.splice(0).forEach((p) => p.reject(Error("Index closed"))),
  );
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 940,
    minHeight: 640,
    frame: false,
    backgroundColor: "#131417",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile("ui/index.html");
});
app.on("window-all-closed", () => {
  engine?.kill();
  app.quit();
});
