const { install, installedBlenders } = require("./connector");
const fs = require("fs"),
  path = require("path"),
  os = require("os");
const exe = installedBlenders()[0];
const base = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-blender-test-"));
const env = {
  ...process.env,
  BLENDER_USER_CONFIG: path.join(base, "config"),
  BLENDER_USER_SCRIPTS: path.join(base, "scripts"),
  BLENDER_USER_RESOURCES: base,
};
for (const folder of [env.BLENDER_USER_CONFIG, env.BLENDER_USER_SCRIPTS])
  fs.mkdirSync(folder);
(async () => {
  await install(exe, env);
  const prefs = path.join(base, "config", "userpref.blend");
  const saved = fs.statSync(prefs).mtimeMs;
  await install(exe, env);
  require("assert").equal(fs.statSync(prefs).mtimeMs, saved);
  require("child_process").execFileSync(
    exe,
    [
      "--background",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      "--python-expr",
      "import addon_utils, bpy; assert addon_utils.check('polydon_blender') == (True, True); assert hasattr(bpy.types, 'POLYDON_FH_drop'); print('Reload passed')",
    ],
    { env, stdio: "inherit", windowsHide: true },
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
