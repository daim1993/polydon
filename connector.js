const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const run = require("util").promisify(execFile);

function installedBlenders() {
  const folder = path.join(process.env.ProgramFiles, "Blender Foundation");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((name) => path.join(folder, name, "blender.exe"))
    .filter((f) => fs.existsSync(f));
}

function ready(temp) {
  return fs.readdirSync(temp).some((name) => {
    const match = /^polydon-ready-(\d+)$/.exec(name);
    if (!match) return false;
    try {
      process.kill(Number(match[1]), 0);
      return true;
    } catch {
      return false;
    }
  });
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
      path.join(__dirname, "install_connector.py"),
    ],
    { windowsHide: true, env, timeout: 90000 },
  );
  if (!stdout.includes("POLYDON_READY"))
    throw Error("Connector registration failed.");
}

async function dropTarget() {
  const { stdout } = await run(
    path.join(__dirname, "target/release/drop_target.exe"),
    [],
    { windowsHide: true },
  );
  return stdout.trim();
}

function running() {
  return Boolean(require("child_process").execFileSync(
    path.join(__dirname, "target/release/drop_target.exe"), ["--running"],
    { windowsHide: true, encoding: "utf8" }
  ).trim());
}
module.exports = { installedBlenders, ready, install, dropTarget, running };
