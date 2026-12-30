// Windows only. Drags real cards with the real mouse onto windows that pose as Unreal, 3ds Max and Blender.
const open = require("./test_app"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert"),
  { execFileSync, spawn } = require("child_process");
if (process.platform !== "win32") {
  console.log("Drop test skipped. It needs Windows.");
  process.exit();
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-drop-"));
const target = `
using System; using System.IO; using System.Drawing; using System.Windows.Forms;
static class P { [STAThread] static void Main(string[] a) {
  var f = new Form { Text = a[0], FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual,
    Bounds = new Rectangle(720, 420, 200, 200), TopMost = true, AllowDrop = true, BackColor = Color.SteelBlue, ShowInTaskbar = true };
  Action<string> log = s => File.AppendAllText(a[1], s + "\\n");
  f.DragEnter += (s, e) => { e.Effect = DragDropEffects.Copy; log("enter"); };
  f.DragLeave += (s, e) => log("leave");
  f.DragDrop += (s, e) => log("drop " + string.Join("|", (string[])e.Data.GetData(DataFormats.FileDrop)));
  f.MouseUp += (s, e) => log("mouseup");
  f.Shown += (s, e) => log("ready");
  Application.Run(f);
} }`;
const mouse = `
using System; using System.Threading; using System.Runtime.InteropServices;
static class M {
  [DllImport("user32")] static extern bool SetProcessDPIAware();
  [DllImport("user32")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32")] static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32")] static extern int GetSystemMetrics(int i);
  static void To(double x, double y) { mouse_event(0x8001, (int)(x * 65535 / (GetSystemMetrics(0) - 1)), (int)(y * 65535 / (GetSystemMetrics(1) - 1)), 0, UIntPtr.Zero); }
  static void Main(string[] a) { SetProcessDPIAware();
    int x = int.Parse(a[0]), y = int.Parse(a[1]), u = int.Parse(a[2]), v = int.Parse(a[3]); bool shift = a.Length > 4;
    To(x, y); Thread.Sleep(300);
    if (shift) keybd_event(16, 0, 0, UIntPtr.Zero);
    mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(120);
    for (int i = 1; i <= 6; i++) { To(x + i * 3, y + i * 2); Thread.Sleep(40); }
    Thread.Sleep(700);
    for (int i = 0; i <= 25; i++) { To(x + (u - x) * i / 25.0, y + (v - y) * i / 25.0); Thread.Sleep(20); }
    Thread.Sleep(400); mouse_event(4, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(300);
    if (shift) keybd_event(16, 0, 2, UIntPtr.Zero);
  } }`;
const compile = (code, exe, extra = "") => {
  const source = path.join(dir, path.basename(exe) + ".cs");
  fs.writeFileSync(source, code);
  execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -Path '${source}' -OutputAssembly '${exe}' ${extra}`], { stdio: "inherit" });
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, test) => {
  for (let i = 0; i < 150; i++) {
    const v = await test();
    if (v) return v;
    await wait(100);
  }
  throw Error("Timed out: " + what);
};
const temp = os.tmpdir();
const inbox = path.join(temp, "polydon-max-inbox-" + process.pid),
  markers = ["polydon-max-ready-", "polydon-ready-"].map((n) => path.join(temp, n + process.pid));
(async () => {
  const mover = path.join(dir, "mover.exe"),
    base = path.join(dir, "target.exe");
  compile(mouse, mover);
  compile(target, base, "-OutputType WindowsApplication -ReferencedAssemblies System.Windows.Forms,System.Drawing");
  fs.mkdirSync(inbox, { recursive: true });
  fs.writeFileSync(markers[0], JSON.stringify({ version: "2026", inbox }));
  await open(async ({ app, p }) => {
    await p.waitForFunction(() => document.querySelector("article img.ready"));
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.setBounds({ x: 0, y: 0, width: 940, height: 640 });
      w.setAlwaysOnTop(true);
      w.focus();
      w.setAlwaysOnTop(false);
      global.sent = [];
      process.mainModule.require("./unreal").execute = async (code, title) => {
        global.sent.push({ code, title });
        return { success: true, project: "Test", version: "5.8", output: 'POLYDON_RESULT {"done": 1, "failed": [], "placed": 1}' };
      };
    });
    await p.locator("article").first().click();
    await p.evaluate(() => {
      window.seen = [];
      for (const n of ["pointerdown", "dragstart", "pointerup"]) addEventListener(n, (e) => window.seen.push(n + (e.shiftKey ? "+shift " : " ") + (e.target.className || e.target.tagName) + ` ${e.clientX},${e.clientY}`), true);
    });
    const ratio = await p.evaluate(() => devicePixelRatio);
    const drag = async (program, title, shift) => {
      const exe = path.join(dir, program),
        log = path.join(dir, program + Date.now() + ".log");
      if (!fs.existsSync(exe)) fs.copyFileSync(base, exe);
      const child = spawn(exe, [title, log]);
      try {
        await until(program + " window", () => fs.existsSync(log));
        await wait(500);
        const box = await p.locator("article .desc").first().boundingBox();
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
        execFileSync(mover, [Math.round((box.x + 40) * ratio), Math.round((box.y + 20) * ratio), 820, 520, ...(shift ? ["shift"] : [])].map(String));
        await wait(1500);
        const text = fs.readFileSync(log, "utf8");
        console.log("  page saw:", (await p.evaluate(() => window.seen.splice(0))).join(" > "));
        console.log(program, shift ? "with Shift:" : ":", text.trim().split("\n").join(", ").slice(0, 200));
        return text;
      } finally {
        child.kill();
        await wait(300);
      }
    };
    const title = "Level - Café - Unreal Editor";
    let log = await drag("UnrealEditor.exe", title);
    assert.match(log, /enter/, "The drag must reach the window first");
    assert.doesNotMatch(log, /drop|mouseup/, "Unreal must not import loose files");
    assert.match(log, /leave\s*$/, "The drag must be over");
    const [sent] = await until("Unreal import", async () => {
      const s = await app.evaluate(() => global.sent);
      return s.length && s;
    });
    assert.equal(sent.title, title);
    assert.match(sent.code, /True\)$/);
    await p.waitForFunction(() => document.querySelector("output").textContent.includes("placed in the level"));

    log = await drag("3dsmax.exe", "Untitled - Autodesk 3ds Max 2026");
    assert.doesNotMatch(log, /drop|mouseup/);
    assert.match(log, /leave\s*$/);
    const file = await until("3ds Max message", () => fs.readdirSync(inbox).find((f) => f.endsWith(".polydon")));
    const message = JSON.parse(fs.readFileSync(path.join(inbox, file)));
    assert(Math.abs(message.drop.x - 820) < 4 && Math.abs(message.drop.y - 520) < 4, JSON.stringify(message.drop));
    assert.match(message.assets[0].file, /\.fbx$/);

    // Other programs are not touched.
    log = await drag("other.exe", "Other");
    assert.match(log, /drop .*\.gltf/);

    // Shift keeps the original files. This also proves that the window can receive a drop.
    log = await drag("UnrealEditor.exe", title, true);
    assert.match(log, /drop .*\.gltf/);
    // Blender receives its own file, as before.
    fs.writeFileSync(markers[1], "{}");
    log = await drag("blender.exe", "Blender");
    assert.match(log, /drop .*\.polydon/);
    assert.equal((await app.evaluate(() => global.sent)).length, 1);
  });
  console.log("Drop test passed");
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const m of markers) fs.rmSync(m, { force: true });
    fs.rmSync(inbox, { recursive: true, force: true });
  });
