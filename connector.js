const paths = require("./paths");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const run = require("util").promisify(execFile);

function installedBlenders() {
  const folder = path.join(process.env.ProgramFiles || "", "Blender Foundation");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((name) => path.join(folder, name, "blender.exe"))
    .filter((f) => fs.existsSync(f));
}

// Open windows with the connector, newest first. Version 1 Blender connectors have no inbox.
const names = { blender: "polydon", max: "polydon-max" };
function open(temp, app = "blender") {
  const ready = new RegExp(`^${names[app]}-ready-(\\d+)$`);
  return fs
    .readdirSync(temp)
    .flatMap((name) => {
      const match = ready.exec(name);
      if (!match) return [];
      try {
        process.kill(Number(match[1]), 0);
        const file = path.join(temp, name);
        let info = {};
        try {
          info = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {}
        const inbox = path.join(temp, `${names[app]}-inbox-${match[1]}`);
        return [{
          version: info.blender || info.version,
          inbox: info.inbox && fs.existsSync(inbox) ? inbox : null,
          since: fs.statSync(file).mtimeMs,
        }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.since - a.since);
}
const ready = (temp, app) => open(temp, app).length > 0;

function deliver(temp, manifest, app) {
  const target = open(temp, app).find((b) => b.inbox);
  if (!target) return null;
  const file = path.join(target.inbox, require("crypto").randomUUID());
  fs.writeFileSync(file + ".tmp", JSON.stringify(manifest));
  fs.renameSync(file + ".tmp", file + ".polydon");
  return target.version || "open";
}

async function install(exe, env = process.env) {
  const blender = installedBlenders().find(
    (f) => f.toLowerCase() === exe.toLowerCase(),
  );
  if (!blender)
    throw Error(
      "Blender must be installed under Program Files / Blender Foundation.",
    );
  const { stdout } = await run(
    blender,
    [
      "--background",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      "--python",
      path.join(paths.scripts, "install_connector.py"),
    ],
    { windowsHide: true, env, timeout: 90000 },
  );
  if (!stdout.includes("POLYDON_READY"))
    throw Error("Connector registration failed.");
}

// Follows the current drag. Resolves with the 3D program it ended on, or null.
let watching;
function dropTarget(caught = ["unreal", "max"]) {
  watching?.kill();
  return new Promise((resolve, reject) => {
    const child = (watching = execFile(
      paths.dropTarget,
      ["--watch", caught.join(",")],
      { windowsHide: true, encoding: "utf8" },
      (error, stdout) => {
        if (child !== watching) return resolve(null);
        if (error) return reject(error);
        const [app, exe, title, x, y] = stdout.trim().split("\t");
        resolve(app ? { app, exe, title, x: Number(x), y: Number(y) } : null);
      },
    ));
  });
}

function running(app = "blender") {
  try {
    return require("child_process")
      .execFileSync(paths.dropTarget, ["--running"], { windowsHide: true, encoding: "utf8", timeout: 2000 })
      .split("\n")
      .some((line) => line.startsWith(app + "\t"));
  } catch {
    return false;
  }
}
module.exports = { installedBlenders, ready, open, deliver, install, dropTarget, running };
