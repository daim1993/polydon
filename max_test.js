// Sends assets to a stand-in for 3ds Max and runs the real connector script against it.
const open = require("./test_app"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert"),
  { spawnSync } = require("child_process");
const sharp = require("sharp");
const max = require("./max");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const temp = os.tmpdir(),
  marker = path.join(temp, "polydon-max-ready-" + process.pid),
  inbox = path.join(temp, "polydon-max-inbox-" + process.pid),
  stand = fs.mkdtempSync(path.join(temp, "polydon-max-test-"));
fs.writeFileSync(
  path.join(stand, "pymxs.py"),
  `
import contextlib, json, sys, types
class Thing:
    def __init__(self, **k): self.__dict__.update(k)
class Point3(Thing):
    def __init__(self, x, y, z): self.x, self.y, self.z = x, y, z
    def __getitem__(self, i): return (self.x, self.y, self.z)[i]
    def __mul__(self, k): return Point3(self.x*k, self.y*k, self.z*k)
class Node(Thing):
    count = 0
    def __init__(self, name, low, high, material=None):
        Node.count += 1
        self.__dict__.update(name=name, min=Point3(*low), max=Point3(*high), material=material, parent=None, isHidden=False, inode=Thing(handle=Node.count), pos=Point3(0,0,0))
class Runtime:
    GeometryClass = "geometry"; undefined = None; environmentMap = None
    def __init__(self): self.objects, self.selection, self.log = [], [], []
    geometry = property(lambda s: s.objects)
    Point3, Color = Point3, staticmethod(lambda *c: c)
    Point2 = staticmethod(lambda x, y: (x, y)); Name = staticmethod(str); Array = staticmethod(lambda *a: list(a))
    units = Thing(decodeValue=lambda s: 100.0)
    mouse = Thing(screenpos=Thing(x=500, y=400), pos=Thing(x=100, y=100))
    def PhysicalMaterial(self): return Thing(kind="physical")
    def Normal_Bump(self): return Thing()
    def Bitmaptexture(self): return Thing(coords=Thing())
    def openBitMap(self, path, gamma=None): open(path, "rb").close(); return (path, gamma)
    def showTextureMap(self, *a): pass
    def superClassOf(self, n): return "geometry"
    def importFile(self, path, *a):
        import re
        text = open(path, encoding="utf8").read()
        # Half size on purpose, as if the import settings had changed the units.
        for name in re.findall(r'"Material::([^"]+)"', text):
            self.objects.append(Node("part", (0, 0, 0), SIZE, Thing(name=name)))
        return True
    def mapScreenToWorldRay(self, p): self.log.append(p); return Thing(pos=Point3(0, 0, 100), dir=Point3(0, 0, -1))
    def intersectRay(self, node, ray): return Thing(pos=Point3(5, 6, 7)) if node.name == "target" else None
    def distance(self, a, b): return abs(a.z - b.z)
    def scale(self, n, p): n.max = n.max * p.x
    def move(self, n, d): n.min = Point3(*[n.min[i]+d[i] for i in range(3)]); n.max = Point3(*[n.max[i]+d[i] for i in range(3)])
    def select(self, a): self.selection = a
    def group(self, a, name): pass
    def Sphere(self, **k): n = Node(k["name"], (0,0,0), (1,1,1)); self.objects.append(n); return n
    def completeRedraw(self): pass
    def pushPrompt(self, t): print("PROMPT", t)
    def popPrompt(self): pass
SIZE = (50, 50, 50)
runtime = Runtime()
undo = lambda *a: contextlib.nullcontext()
qt = types.ModuleType("PySide6"); qt.QtCore = Thing(QTimer=Thing(singleShot=lambda *a: None)); sys.modules["PySide6"] = qt
`,
);
fs.writeFileSync(
  path.join(stand, "check.py"),
  `
import json, os, sys
os.environ["POLYDON_NO_TIMER"] = "1"
import pymxs
sys.path.insert(0, sys.argv[1])
import polydon_max as c
rt = pymxs.runtime
target = pymxs.Node("target", (0,0,0), (9,9,9)); rt.objects.append(target)
chair, rock, sky = [json.load(open(p, encoding="utf8")) for p in sys.argv[2:5]]
chair["drop"] = {"x": 460, "y": 380}
print(c.receive(chair))
assert rt.log[0] == (60, 80), rt.log          # Screen position turned into a viewport position.
part = rt.objects[-1]
assert part.material.kind == "physical" and part.material.bump_map.flipgreen is True
assert part.material.roughness_map.bitmap[1] == 1.0
want = max(chair["assets"][0]["size"]) * 100
assert abs(part.max.x - part.min.x - want) < 1, (part.max.x, want)   # Wrong import size is corrected.
assert abs(part.min.z - 7) < 0.01 and abs((part.min.x + part.max.x) / 2 - 5) < 0.01   # Stands on the drop point.
rock["drop"] = {"x": 460, "y": 380}
print(c.receive(rock))
assert target.material.base_color_map and target.material.roughness_map
del rock["drop"]; rt.selection = []
count = len(rt.objects); c.receive(rock); assert len(rt.objects) == count + 1   # Nothing chosen: shown on a sphere.
print(c.receive(sky)); assert rt.environmentMap.coords.mapping == 0
bad = {"assets": [dict(rock["assets"][0], look={"maps": {"roughness": "missing.png"}}, name="Bad"), sky["assets"][0]]}
text = c.receive(bad); assert "Skipped Bad" in text and "Added" in text, text
print("Connector script passed")
`,
);
(async () => {
  // Installing touches only real Max folders, and updates copies that are already there.
  const base = path.join(stand, "local");
  for (const d of ["2021 - 64bit/ENU", "2024 - 64bit/ENU", "2026 - 64bit/JPN", "2026 - 64bit/temp"]) fs.mkdirSync(path.join(base, "Autodesk/3dsMax", d), { recursive: true });
  assert(!max.installed(base));
  assert.deepEqual(max.install(base), ["2024", "2026"]);
  assert(max.installed(base));
  const copy = path.join(base, "Autodesk/3dsMax/2024 - 64bit/ENU/scripts/polydon/polydon_max.py");
  fs.writeFileSync(copy, "old");
  max.refresh(base);
  assert(fs.readFileSync(copy).equals(fs.readFileSync("polydon_max.py")));

  const files = [];
  await open(async ({ p, count, tmp }) => {
    await p.waitForSelector("article");
    const pick = async (name) => {
      await p.fill("#query", name);
      await count(1);
      await p.keyboard.press("Enter");
      await p.locator("article", { hasText: name }).click();
    };
    await pick("Metal Tool");
    await p.keyboard.press("m");
    await p.waitForFunction(() => /connector|Open 3ds Max/.test(document.querySelector("output").textContent));
    fs.mkdirSync(inbox, { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ version: "2026", inbox }));
    for (const name of ["Metal Tool", "Mossy", "Venice"]) {
      await pick(name);
      await p.keyboard.press("m");
      await p.waitForFunction(() => document.querySelector("output").textContent.includes("Sent 1 asset to 3ds Max 2026"));
      const f = fs.readdirSync(inbox).find((f) => f.endsWith(".polydon"));
      const to = path.join(stand, name + ".json");
      fs.renameSync(path.join(inbox, f), to);
      files.push(to);
      await p.evaluate(() => (document.querySelector("output").textContent = ""));
    }
    const [box, rock, sky] = files.map((f) => JSON.parse(fs.readFileSync(f)).assets[0]);
    const fbx = fs.readFileSync(box.file, "utf8");
    assert(fbx.startsWith("; FBX 7.4.0") && !fbx.includes("NaN"));
    const [look] = Object.values(box.materials);
    for (const map of ["base", "normal", "roughness", "metallic"]) assert(fs.existsSync(look.maps[map]), map);
    // Roughness must be the green channel of the packed map.
    const packed = "Starter/metal_toolbox/textures/metal_toolbox_arm_1k.jpg";
    const mean = async (s) => (await s.stats()).channels.map((c) => c.mean);
    const [split, all] = [await mean(sharp(look.maps.roughness)), await mean(sharp(packed))];
    assert(Math.abs(split[0] - all[1]) < 1, split + " / " + all);
    assert.match(rock.look.maps.roughness, /mossy_rock_rough/);
    assert.match(sky.file, /\.hdr$/);
  });
  const r = spawnSync(python, [path.join(stand, "check.py"), process.cwd(), ...files], { encoding: "utf8", env: { ...process.env, PYTHONPATH: stand, PYTHONIOENCODING: "utf8", PYTHONDONTWRITEBYTECODE: "1" } });
  process.stdout.write(r.stdout);
  assert.equal(r.status, 0, r.stderr);
  console.log("3ds Max test passed");
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(marker, { force: true });
    fs.rmSync(inbox, { recursive: true, force: true });
  });
