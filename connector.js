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

// Open Blender windows with the connector, newest first. Version 1 connectors have no inbox.
function open(temp) {
  return fs
    .readdirSync(temp)
    .flatMap((name) => {
      const match = /^polydon-ready-(\d+)$/.exec(name);
      if (!match) return [];
      try {
        process.kill(Number(match[1]), 0);
        const file = path.join(temp, name);
        let info = {};
        try {
          info = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {}
        const inbox = path.join(temp, "polydon-inbox-" + match[1]);
        return [{
          version: info.blender,
          inbox: info.inbox && fs.existsSync(inbox) ? inbox : null,
          since: fs.statSync(file).mtimeMs,
        }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.since - a.since);
}
const ready = (temp) => open(temp).length > 0;

function deliver(temp, manifest) {
  const target = open(temp).find((b) => b.inbox);
  if (!target) return null;
  const file = path.join(target.inbox, require("crypto").randomUUID());
  fs.writeFileSync(file + ".tmp", JSON.stringify(manifest));
  fs.renameSync(file + ".tmp", file + ".polydon");
  return target.version || "Blender";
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

async function dropTarget() {
  const { stdout } = await run(
    paths.dropTarget,
    [],
    { windowsHide: true },
  );
  return stdout.trim();
}

function running() {
  try {
    return Boolean(require("child_process").execFileSync(
      paths.dropTarget, ["--running"],
      { windowsHide: true, encoding: "utf8", timeout: 2000 }
    ).trim());
  } catch {
    return false;
  }
}
module.exports = { installedBlenders, ready, open, deliver, install, dropTarget, running };
