// Plays the part of an open Unreal project: same network messages, and a stand-in for its Python module.
const dgram = require("dgram"),
  net = require("net"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert");
const { execFileSync } = require("child_process");
const unreal = require("./unreal");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const node = "fake-editor";
const wrap = (type, dest, data) => JSON.stringify({ version: 1, magic: "ue_py", type, source: node, dest, data });
const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
let code;
socket.on("message", (raw) => {
  const m = JSON.parse(raw);
  const cast = (type, data) => socket.send(wrap(type, m.source, data), 6766, "239.0.0.1");
  if (m.type === "ping") cast("pong", { project_name: "Café", engine_version: "5.8.0" });
  if (m.type === "open_connection" && m.dest === node) {
    const link = net.connect(m.data.command_port, m.data.command_ip);
    link.on("error", () => {});
    link.on("data", (d) => {
      const c = JSON.parse(d);
      code = c.data.command;
      let output, success = true;
      try {
        output = execFileSync(python, ["-c", code], { env: { ...process.env, PYTHONPATH: stand, PYTHONIOENCODING: "utf8" }, encoding: "utf8" });
      } catch (e) {
        [success, output] = [false, e.message];
      }
      const reply = Buffer.from(wrap("command_result", c.source, { success, command: code, result: "None", output: [{ type: "Info", output: output.trim() }] }));
      // Arrives in pieces, the way large replies do, splitting a character in half.
      const cut = reply.indexOf(Buffer.from("é")) + 1 || 40;
      link.write(reply.subarray(0, cut));
      setTimeout(() => link.write(reply.subarray(cut)), 60);
    });
  }
});
const stand = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-unreal-"));
fs.writeFileSync(
  path.join(stand, "unreal.py"),
  `
import sys, json
from unittest.mock import MagicMock
log = []
class Thing(MagicMock):
    def set_editor_property(self, k, v): self.__dict__.setdefault("props", {})[k] = v
    def get_editor_property(self, k): return self.__dict__.get("props", {}).get(k)
module = Thing()
class Task(Thing): pass
module.AssetImportTask = Task
def run(tasks):
    for t in tasks:
        name = t.props["filename"].replace("\\\\", "/").split("/")[-1].rsplit(".", 1)[0]
        t.props["imported_object_paths"] = [] if name == "bad" else [t.props["destination_path"] + "/" + name]
tools = MagicMock(); tools.import_asset_tasks = run
module.AssetToolsHelpers.get_asset_tools.return_value = tools
loaded = {}
module.load_asset = lambda p: loaded.setdefault(p, Thing(name=p))
class Vec:
    def __init__(s, x=0, y=0, z=0): s.x, s.y, s.z = x, y, z
    def __add__(s, o): return Vec(s.x+o.x, s.y+o.y, s.z+o.z)
    def __mul__(s, k): return Vec(s.x*k, s.y*k, s.z*k)
module.Vector = Vec
class StaticMesh(Thing):
    def get_bounding_box(self): return MagicMock(min=Vec(-10, 0, -5), max=Vec(10, 0, 5))
class TextureCube(Thing): pass
class Skel: pass
class Light: pass
module.StaticMesh, module.TextureCube, module.SkeletalMesh, module.SkyLight = StaticMesh, TextureCube, Skel, Light
module.load_asset = lambda p: loaded.setdefault(p, (StaticMesh if p.endswith("chair") else Thing)(name=p))
editor = MagicMock(); editor.get_level_viewport_camera_info.return_value = (Vec(0, 0, 100), None)
actors = MagicMock(); actors.get_selected_level_actors.return_value = []
actors.spawn_actor_from_object = lambda a, at: (print("SPAWN", at.x, at.y, at.z), MagicMock())[1]
module.get_editor_subsystem = lambda c: editor if c is module.UnrealEditorSubsystem else actors
module.MathLibrary.get_forward_vector.return_value = Vec(1, 0, 0)
module.SystemLibrary.line_trace_single.return_value.to_tuple.return_value = (True, False, 0, 0, Vec(), Vec(300, 20, 10))
module.EditorAssetLibrary.does_asset_exist.return_value = False
edit = module.MaterialEditingLibrary
module.MaterialProperty = type("P", (), {n: n for n in "MP_BASE_COLOR MP_NORMAL MP_ROUGHNESS MP_METALLIC MP_AMBIENT_OCCLUSION MP_EMISSIVE_COLOR MP_OPACITY_MASK".split()})
edit.connect_material_property = lambda n, o, p: print("WIRE", p, o)
slow = MagicMock(); slow.__enter__.return_value.should_cancel.return_value = False
module.ScopedSlowTask = lambda *a: slow
sys.modules["unreal"] = module
import atexit
atexit.register(lambda: print("FLIP", json.dumps({p: t.props.get("flip_green_channel") for p, t in loaded.items() if "props" in t.__dict__ and "flip_green_channel" in t.props})))
`,
);
const file = (role, name) => ({ role, path: "/x/" + name, ext: name.split(".").pop(), size: 1 });
(async () => {
  assert.deepEqual(await unreal.find(400), [], "Nothing should answer yet. Close Unreal before this test.");
  await new Promise((r) => socket.bind(6766, r));
  socket.addMembership("239.0.0.1", "127.0.0.1");
  socket.setMulticastInterface("127.0.0.1");
  assert.deepEqual(await unreal.find(), [{ project: "Café", version: "5.8.0" }]);
  const manifest = path.join(stand, "liste é.json");
  fs.writeFileSync(
    manifest,
    JSON.stringify({
      assets: [
        { name: "Oak é 01", kind: "Materials", tile: 2, tags: [], files: [file("Base Color", "oak_diff.jpg"), file("Normal", "oak_nor_gl.jpg"), file("Packed", "oak_arm.jpg"), file("Roughness", "oak_rough.jpg")] },
        { name: "Chair", kind: "Models", files: [file("Model", "chair.gltf")] },
        { name: "Shape", kind: "Models", files: [file("Model", "shape.stl")] },
        { name: "Bad", kind: "HDRIs", files: [file("HDRI", "bad.hdr")] },
      ],
    }),
  );
  const r = await unreal.execute(unreal.script(path.resolve("polydon_unreal.py"), manifest, true), "Level - Café - Unreal Editor");
  assert(r.success, r.output);
  const result = JSON.parse(/^POLYDON_RESULT (.+)$/m.exec(r.output)[1]);
  assert.equal(result.done, 2, r.output);
  assert.equal(result.failed.length, 2);
  assert.equal(result.placed, 2, r.output);
  // The chair stands on the point that the view is looking at, next to the material's sphere.
  assert.match(r.output, /SPAWN 300\.0 20 60/);
  assert.match(r.output, /SPAWN 430\.0 20 15/);
  const wires = [...r.output.matchAll(/^WIRE (\S+) (\S+)$/gm)].map((m) => m[1] + ":" + m[2]).sort();
  assert.deepEqual(wires, ["MP_AMBIENT_OCCLUSION:R", "MP_BASE_COLOR:RGB", "MP_METALLIC:B", "MP_NORMAL:RGB", "MP_ROUGHNESS:R"]);
  assert.match(r.output, /oak_nor_gl": true/, "OpenGL normals must be flipped");
  console.log("Unreal connection and import script passed");
  process.exit();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
