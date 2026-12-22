const { execFileSync } = require("child_process"),
  path = require("path");
const blender = require("./connector").installedBlenders()[0];
if (!blender) throw Error("Blender 4.2 or newer is required");
execFileSync(
  blender,
  [
    "--background",
    "--factory-startup",
    "--disable-autoexec",
    "--python-exit-code",
    "1",
    "--python",
    path.resolve("addon_test.py"),
  ],
  { stdio: "inherit", windowsHide: true },
);
for (let type of ["Models", "Materials", "HDRIs"])
  execFileSync(
    blender,
    [
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      "--python",
      path.resolve("export.py"),
      "--",
      path.resolve(type + ".tmp"),
      path.join(require("os").tmpdir(), "polydon-test-" + type + ".blend"),
    ],
    { stdio: "inherit", windowsHide: true },
  );
