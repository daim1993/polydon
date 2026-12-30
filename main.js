const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  nativeImage,
  protocol,
  clipboard,
} = require("electron");
const fs = require("fs"),
  path = require("path"),
  { execFile } = require("child_process"),
  { pathToFileURL } = require("url");
const run = require("util").promisify(execFile);
const online = require("./online");
const connector = require("./connector");
const paths = require("./paths");
const Engine = require("./engine");
const { Store, read, write } = require("./store");
const { Thumbs, look } = require("./thumbs");
const unreal = require("./unreal");
const max = require("./max");
const Updates = require("./updater");
const testing = process.env.POLYDON_TEST;
app.setAppUserModelId("com.polydon.desktop");
protocol.registerSchemesAsPrivileged([
  { scheme: "polydon", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
const updates = new Updates(app.getVersion(), (info) => emit("update", info));
let win, engine, store, thumbs, roots, downloads, state, temp, base;
// Assets already sent to the window. Drags need them without waiting.
const known = new Map();

const emit = (name, data) => {
  if (win && !win.isDestroyed()) win.webContents.send("event", name, data);
};
function remember(a) {
  for (const f of a.files) f.url = pathToFileURL(f.path).href;
  a.modelThumb = !a.image && thumbs.has(a);
  a.previewUrl = a.preview ? pathToFileURL(a.preview).href : null;
  if (known.size > 4000) for (const k of [...known.keys()].slice(0, 1500)) known.delete(k);
  known.delete(a.key);
  known.set(a.key, a);
  return a;
}
async function resolve(keys) {
  const { assets } = await engine.ask("get", { keys: [keys].flat() });
  return assets.map(remember);
}
async function asset(key) {
  const [a] = await resolve(key);
  if (!a) throw Error("This asset is no longer in the library");
  return a;
}
// Plain data for Blender and Unreal scripts.
const portable = (a, extra) => ({
  name: a.name.replace(/\b\w/g, (c) => c.toUpperCase()),
  kind: a.kind,
  files: a.files.map(({ path, role, ext, size }) => ({ path, role, ext, size })),
  tags: a.tags,
  auto: a.auto,
  previewPath: a.preview,
  ...extra,
});
const options = (o = {}) => ({
  ...(Number.isFinite(o.tile) && { tile: Math.max(0.01, Math.min(100, o.tile)) }),
  ...(Number.isFinite(o.rotation) && { rotation: o.rotation }),
});
function manifest(data, ext = ".json") {
  const file = path.join(temp, "polydon-" + require("crypto").randomUUID() + ext);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

const handle = (k, fn) => ipcMain.handle(k, (_, ...a) => fn(...a));
handle("boot", async () => ({
  roots,
  downloads,
  counts: await engine.ask("counts"),
  library: publicStore(),
}));
const publicStore = () => ({
  collections: Object.keys(store.data.collections),
  searches: store.data.searches,
  settings: store.data.settings,
  migrated: store.data.migrated,
});
let scanTime = 0;
async function scan() {
  const snapshot = roots.slice();
  const result = await engine.ask("scan", { roots: snapshot });
  scanTime = result.ms;
  analyse();
  return { ...result, roots };
}
handle("scan", scan);
handle("query", (query) => engine.ask("query", { query }));
handle("assets", async (generation, ids) => {
  const r = await engine.ask("assets", { generation, ids });
  r.assets?.forEach(remember);
  return r;
});
handle("resolve", resolve);
handle("counts", () => engine.ask("counts"));
handle("duplicates", () => engine.ask("duplicates"));
for (const op of ["favorite", "tag", "collection", "search", "recent", "setting", "migrate"])
  handle(op, async (...args) => {
    await store[op](...args);
    if (op === "setting" && args[0] === "watch") watch();
    if (op === "setting" && args[0] === "analyse") analyse();
    if (op === "setting" && args[0] === "update") updates.automatic(args[1]);
    return publicStore();
  });
handle("storeThumb", async (key, url, custom) => {
  const a = await asset(key);
  const file = await thumbs.put(a, url, custom);
  if (!a.image || custom)
    await engine.ask("look", { items: { [key]: { stamp: a.modified, ...(await look(file)) } } });
});
handle("saveImage", async (name, url) => {
  const m = /^data:image\/png;base64,(.+)$/.exec(url);
  if (!m) throw Error("Invalid image");
  const { filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath("pictures"), safeName(name) + ".png"),
    filters: [{ name: "PNG image", extensions: ["png"] }],
  });
  if (!filePath) return false;
  await fs.promises.writeFile(filePath, Buffer.from(m[1], "base64"));
  shell.showItemInFolder(filePath);
  return true;
});
handle("copy", (text) => clipboard.writeText(String(text)));

function add(root) {
  if (!roots.includes(root)) {
    roots.push(root);
    write(state, roots);
    watch();
  }
}
handle("folder", async () => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "multiSelections"],
  });
  filePaths.forEach(add);
  return { added: filePaths[0], roots };
});
handle("remove", (root) => {
  const next = roots.filter((r) => r !== root);
  write(state, next);
  roots = next;
  watch();
  return roots;
});
handle("reveal", async (key, file) => {
  const a = await asset(key);
  shell.showItemInFolder(a.files.find((f) => f.path === file)?.path || a.key);
});

// Rescan shortly after files change. Slow libraries wait longer between scans.
let watchers = [],
  rescan,
  lastScan = 0;
function watch() {
  watchers.forEach((w) => w.close());
  watchers = [];
  if (!store.data.settings.watch) return;
  for (const root of roots)
    try {
      const w = fs.watch(root, { recursive: true }, () => {
        const pause = Math.max(1500, lastScan + scanTime * 10 - Date.now());
        clearTimeout(rescan);
        rescan = setTimeout(async () => {
          lastScan = Date.now();
          try {
            const r = await scan();
            if (r.changed) emit("changed", r);
          } catch (e) {
            console.error(e.message);
          }
        }, pause);
      });
      w.on("error", () => w.close());
      watchers.push(w);
    } catch {
      // Some network drives can't be watched. Refresh still works.
    }
}

// Reads colours from preview images in the background, two at a time.
let analysing = false;
async function analyse() {
  if (analysing || !store.data.settings.analyse) return;
  analysing = true;
  try {
    let done = 0;
    while (store.data.settings.analyse && !win.isDestroyed()) {
      const { list, left } = await engine.ask("pending", { limit: 32 });
      if (!list.length) break;
      const items = {};
      const work = list.slice();
      await Promise.all(
        [0, 1].map(async () => {
          for (let job; (job = work.pop()); ) {
            const found = await look(job.image).catch(() => ({ v: [], hex: [], colors: [] }));
            items[job.key] = { stamp: job.stamp, ...found };
          }
        }),
      );
      await engine.ask("look", { items });
      done += list.length;
      if (done % 1024 < 32) await engine.ask("save");
      emit("analysis", { left });
    }
    if (done) await engine.ask("save");
  } catch (e) {
    if (!engine.closing) console.error(e.message);
  } finally {
    analysing = false;
  }
}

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
  const text = [q.slice(0, 300), "free downloadable 3D assets", sites[site] && "site:" + sites[site]]
    .filter(Boolean)
    .join(" ");
  return shell.openExternal("https://www.google.com/search?q=" + encodeURIComponent(text));
});
const active = new Set();
handle("download", async (id) => {
  if (active.has(id) || !online.files.has(id) || !/^[\w-]+$/.test(id)) throw Error("Invalid download");
  active.add(id);
  try {
    let local;
    if (!fs.existsSync(path.join(downloads, id)) && online.files.get(id).source === "Sketchfab") {
      const { filePaths } = await dialog.showOpenDialog(win, {
        title: "Import the file downloaded from Sketchfab",
        defaultPath: app.getPath("downloads"),
        properties: ["openFile"],
        filters: [{ name: "Sketchfab model", extensions: ["zip", "glb", "fbx"] }],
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

handle("update", (action) => {
  if (action === "check") return updates.check();
  if (action === "install") updates.install();
  return updates.info();
});

handle("addon", () => shell.showItemInFolder(path.join(paths.scripts, "polydon_blender.py")));
let installing = false;
const pendingRestart = new Set();
async function setupConnector(exe) {
  if (installing || !exe || win.isDestroyed()) return;
  installing = true;
  try {
    if (!pendingRestart.has(exe)) {
      emit("notice", "Installing the Blender connector…");
      await connector.install(exe);
      pendingRestart.add(exe);
    }
    if (!win.isDestroyed())
      await dialog.showMessageBox(win, {
        type: "info",
        title: "Polydon",
        message: "Blender connector installed",
        detail:
          "Save your work and restart Blender once. Then use Send to Blender, or drop a material card into the 3D viewport in Object Mode and click a mesh with the eyedropper.",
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
handle("installConnector", () => setupConnector(connector.installedBlenders()[0] || "unavailable"));
ipcMain.on("drag", (e, requests, bridge) => {
  // Each request is an asset key, or a key with one of its files.
  const items = requests.map(({ key, file }) => ({ a: known.get(key), file: file || key }));
  if (!items.length || items.some(({ a, file }) => !a?.files.some((f) => f.path === file))) return;
  let files = items.map((i) => i.file);
  const connected = bridge && connector.ready(app.getPath("temp"));
  // Blender's native image handler would otherwise create a reference image.
  if (connected || (bridge && items.some((i) => i.a.kind === "Materials") && connector.running())) {
    const list = items.map((i) => portable(i.a));
    files = [manifest(list.length === 1 ? list[0] : { assets: list }, ".polydon")];
  }
  if (bridge) {
    // Unreal and 3ds Max never see the dragged files. The window sends the assets over the live link.
    connector
      .dropTarget()
      .then((drop) => {
        if (drop?.app === "blender" && !connected) return setupConnector(drop.exe);
        if (drop?.app === "unreal" || drop?.app === "max")
          emit("dropped", { ...drop, keys: items.map((i) => i.a.key) });
      })
      .catch((err) => {
        console.error(err);
        emit("notice", "Couldn’t follow the drop. Use the Send buttons instead.");
      });
  }
  e.sender.startDrag({
    file: files[0],
    ...(files.length > 1 && { files }),
    icon: nativeImage.createFromPath(path.join(__dirname, "ui", "drag.png")).resize({ width: 48 }),
  });
});
const safeName = (s) => s.replace(/[\\/:*?"<>|]/g, "_").slice(0, 160);
handle("sendBlender", async (keys, opt) => {
  const assets = (await resolve(keys)).map((a) => portable(a, options(opt)));
  if (!assets.length) throw Error("Nothing to send");
  const version = connector.deliver(app.getPath("temp"), { assets });
  if (version) return { sent: assets.length, version };
  return { sent: 0, outdated: connector.ready(app.getPath("temp")), running: connector.running() };
});
handle("blender", async (keys, opt) => {
  const blender = connector.installedBlenders()[0];
  if (!blender) throw Error("Blender was not found");
  const assets = (await resolve(keys)).map((a) => portable(a, options(opt)));
  if (!assets.length) throw Error("Nothing to export");
  const { filePath } = await dialog.showSaveDialog(win, {
    defaultPath: safeName(assets.length === 1 ? assets[0].name : "Polydon library") + ".blend",
    filters: [{ name: "Blender", extensions: ["blend"] }],
  });
  if (!filePath) return null;
  const file = manifest({ assets });
  try {
    const { stdout } = await run(
      blender,
      [
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "--python",
        path.join(paths.scripts, "export.py"),
        "--",
        file,
        filePath,
      ],
      { windowsHide: true, maxBuffer: 64e6 },
    );
    shell.showItemInFolder(filePath);
    return { count: assets.length, failed: [...stdout.matchAll(/^POLYDON_FAILED (.+)$/gm)].map((m) => m[1].trim()) };
  } finally {
    fs.rmSync(file, { force: true });
  }
});
const unrealScript = path.join(paths.scripts, "polydon_unreal.py");
handle("sendUnreal", async (keys, opt, drop) => {
  const assets = (await resolve(keys)).map((a) => portable(a, options(opt)));
  if (!assets.length) throw Error("Nothing to send");
  const file = manifest({ assets });
  const command = `py "${unrealScript.replaceAll("\\", "/")}" "${file.replaceAll("\\", "/")}"`;
  let r = null,
    problem;
  try {
    r = await unreal.execute(unreal.script(unrealScript, file, !!drop), drop?.title);
  } catch (e) {
    problem = e.message;
  }
  // Keep the list on disk when nothing answered, so the manual command can use it.
  if (!r) return { found: false, command, problem };
  fs.rmSync(file, { force: true });
  const line = /^POLYDON_RESULT (.+)$/m.exec(r.output);
  if (!r.success || !line) {
    console.error(r.output, r.result);
    throw Error("Unreal reported an error. See its Output Log.");
  }
  return { found: true, project: r.project, version: r.version, ...JSON.parse(line[1]) };
});

// Which of these assets the window has to convert before Max can read them.
handle("maxNeeds", async (keys) => (await resolve(keys)).filter(max.converted).map((a) => a.key));
handle("sendMax", async (keys, opt, parts, drop) => {
  if (!connector.ready(temp, "max"))
    return { sent: 0, installed: max.installed(), running: connector.running("max") };
  const textures = new max.Textures(path.join(base, "max-textures"));
  const assets = [],
    failed = [];
  for (const a of await resolve(keys))
    try {
      const plain = portable(a, options(opt));
      assets.push(await max.prepare(plain, parts[a.key], textures, temp));
    } catch (e) {
      failed.push(a.name + ": " + e.message);
    }
  if (!assets.length) throw Error(failed[0] || "Nothing to send");
  const point = Number.isFinite(drop?.x) && Number.isFinite(drop?.y) ? { x: drop.x, y: drop.y } : undefined;
  const version = connector.deliver(temp, { assets, drop: point }, "max");
  if (!version) throw Error("3ds Max was closed");
  return { sent: assets.length, version, failed };
});
handle("installMax", () => max.install());

async function thumbnail(request) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  const a = url.hostname === "thumb" && (known.get(key) || (await resolve(key))[0]);
  const data = a && (await thumbs.get(a));
  if (!data) return new Response(null, { status: 404 });
  return new Response(data, {
    headers: { "Content-Type": "image/webp", "Cache-Control": "max-age=31536000, immutable" },
  });
}
function openRoots() {
  const saved = read(state, [paths.starter]);
  roots = Array.isArray(saved) ? saved.filter((r) => typeof r === "string") : [paths.starter];
  if (app.isPackaged)
    roots = [
      ...new Set(
        roots.map((root) =>
          path.basename(root) === "Starter" && fs.existsSync(path.join(path.dirname(root), "Polydon.cmd"))
            ? paths.starter
            : root,
        ),
      ),
    ];
}
// A second window would fight over the same saved index.
if (!testing && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(() => {
    base = testing || app.getPath("userData");
    fs.mkdirSync(base, { recursive: true });
    temp = app.getPath("temp");
    state = path.join(base, "folders.json");
    downloads = path.join(testing || app.getPath("downloads"), "Polydon");
    openRoots();
    store = new Store(path.join(base, "library.json"), (meta) => engine.ask("meta", { meta }));
    thumbs = new Thumbs(path.join(base, "thumbnails"));
    const { catalog } = require("./haven");
    const tags = Object.fromEntries(
      Object.entries(catalog).map(([id, a]) => [
        id.toLowerCase(),
        [...new Set([...(a.categories || []), ...(a.tags || [])].map((t) => t.toLowerCase()))].filter((t) => !t.includes(":")),
      ]),
    );
    engine = new Engine(async (send) => {
      await send("start", { roots, cache: base, catalog: tags, order: require("./featured.json") });
      await send("meta", { meta: store.meta });
    });
    engine.on("progress", (p) => emit("progress", p));
    engine.on("restarted", async () => emit("changed", await scan()));
    engine.on("failed", () => emit("notice", "The index keeps stopping. Restart Polydon."));
    try {
      max.refresh();
    } catch (e) {
      console.error(e.message);
    }
    protocol.handle("polydon", thumbnail);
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
    watch();
    if (app.isPackaged && !testing) updates.attach(require("electron-updater").autoUpdater, store.data.settings.update);
    setTimeout(() => thumbs.trim().catch((e) => console.error(e.message)), 30000).unref();
  });
}
// Quitting to install an update skips window-all-closed, and the index must not hold its own file open.
app.on("will-quit", () => engine?.close());
app.on("window-all-closed", () => {
  watchers.forEach((w) => w.close());
  engine?.close();
  app.quit();
});
