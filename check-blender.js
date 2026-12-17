const { execFileSync } = require("child_process"),
  path = require("path");
execFileSync(
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe",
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
    "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe",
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
