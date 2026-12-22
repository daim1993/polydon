// Serves a pretend release on this computer and lets the real updater find, download and verify it.
const open = require("./test_app"),
  http = require("http"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert"),
  { createHash, randomBytes } = require("crypto");
const installer = randomBytes(3000000);
let hash = createHash("sha512").update(installer).digest("base64"),
  version = "99.1.0";
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.split("?")[0]);
  if (/^\/latest(-linux)?\.yml$/.test(name))
    return res.end(`version: ${version}\nfiles:\n  - url: Setup.exe\n    sha512: ${hash}\n    size: ${installer.length}\npath: Setup.exe\nsha512: ${hash}\nreleaseDate: '2030-01-01T00:00:00.000Z'\n`);
  if (name === "/Setup.exe") return res.writeHead(200, { "Content-Length": installer.length }), res.end(installer);
  res.writeHead(404).end();
});
// Packaged apps carry this file. It says where updates come from.
const config = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "polydon-update-")), "app-update.yml");
const attach = (app) =>
  app.evaluate((_, config) => {
    const load = (name) => process.mainModule.require(name);
    const { NsisUpdater } = load("./node_modules/electron-updater");
    const Updates = load("./updater");
    const updater = new NsisUpdater();
    updater.forceDevUpdateConfig = true;
    updater.updateConfigPath = config;
    updater.on("error", (e) => (global.problem = e.message));
    updater.disableDifferentialDownload = true;
    updater.quitAndInstall = (...a) => (global.installed = a);
    // The window's own instance is reached through its class, on the next request.
    const old = Updates.prototype.info;
    return new Promise((resolve) => {
      Updates.prototype.info = function () {
        Updates.prototype.info = old;
        this.attach(updater, false);
        updater.autoInstallOnAppQuit = false;
        this.set({ status: "idle" });
        resolve();
        return this.info();
      };
    });
  }, config);
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  fs.writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${server.address().port}\nupdaterCacheDirName: polydon-update-test\n`);
  const start = async ({ app, p }) => {
    await p.waitForSelector("article");
    const ready = attach(app);
    await p.waitForTimeout(500);
    await p.evaluate(() => window.api.update());
    await ready;
    await p.click("#settings");
  };
  await open(async ({ app, p }) => {
    await start({ app, p });
    // Already up to date.
    version = "0.0.1";
    await p.click("#updateNow");
    await p.waitForFunction(() => document.querySelector("#updateText").textContent.includes("latest version"));
    // A tampered download must never become installable.
    version = "99.1.0";
    const good = hash;
    hash = createHash("sha512").update("other").digest("base64");
    await p.click("#updateNow");
    await p.waitForFunction(() => document.querySelector("#updateText").textContent.includes("Couldn’t"));
    assert.match(await app.evaluate(() => global.problem), /sha512 checksum mismatch/);
    assert.equal(await app.evaluate(() => global.installed), undefined);
    assert(await p.locator("#updateReady").isHidden());
    // The real one downloads, then installs when asked.
    hash = good;
    await p.click("#updateNow");
    await p.waitForFunction(() => document.querySelector("output").textContent.includes("Polydon 99.1.0 is ready"));
    await p.screenshot({ path: path.join(os.tmpdir(), "polydon-update.png") });
    await p.click("#updateNow");
    assert.deepEqual(await app.evaluate(() => global.installed), [true, true]);
    await p.keyboard.press("Escape");
    assert(await p.locator("#updateReady").isVisible());
  });
  console.log("Update check, tamper protection and install passed");
  process.exit();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
