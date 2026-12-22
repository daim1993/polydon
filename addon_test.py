"""Checks the connector inside Blender: material wiring, sent assets and the inbox."""
import bpy, json, os, sys, tempfile
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
import polydon_blender as addon
def load(kind):
    return addon.read_assets(os.path.join(here, kind + ".tmp"))[0]

bpy.ops.wm.read_factory_settings(use_empty=False)
addon.register()
rock, chair, sky = load("Materials"), load("Models"), load("HDRIs")
assert bpy.ops.import_scene.polydon(filepath=os.path.join(here, "Materials.tmp")) == {"FINISHED"}
shader = bpy.context.active_object.active_material.node_tree.nodes.get("Principled BSDF")
assert shader.inputs["Normal"].is_linked and shader.inputs["Roughness"].is_linked

def wired(files, **extra):
    m = addon.setup_material({"name": "test", "kind": "Materials", "files": files, **extra})
    s = m.node_tree.nodes["Principled BSDF"].inputs
    return m, {k: s[k].links[0].from_node.bl_idname for k in ("Base Color", "Roughness", "Metallic", "Normal") if s[k].is_linked}

# A packed map fills roughness and metallic, but a separate roughness map wins.
packed = [f for f in chair["files"] if f["ext"] == "jpg"]
m, links = wired(packed, tile=3)
assert links["Roughness"] == links["Metallic"] == "ShaderNodeSeparateColor", links
assert m.node_tree.nodes["Mapping"].inputs["Scale"].default_value[0] == 3
rough = next(f for f in rock["files"] if f["role"] == "Roughness")
_, links = wired(packed + [rough])
assert links["Roughness"] == "ShaderNodeTexImage" and links["Metallic"] == "ShaderNodeSeparateColor", links
# DirectX normals get their green channel flipped, and OpenGL wins when both exist.
normal = next(f for f in rock["files"] if f["role"] == "Normal")
dx = {**normal, "path": os.path.join(tempfile.mkdtemp(), "rock_normal_dx.jpg")}
with open(normal["path"], "rb") as a, open(dx["path"], "wb") as b:
    b.write(a.read())
m, _ = wired([dx])
assert any(n.bl_idname == "ShaderNodeRGBCurve" for n in m.node_tree.nodes)
m, _ = wired([dx, normal])
assert not any(n.bl_idname == "ShaderNodeRGBCurve" for n in m.node_tree.nodes)

# Assets sent from Polydon: models land on the 3D cursor, a material goes to the selection.
bpy.context.scene.cursor.location = (4, 5, 6)
cube = bpy.data.objects["Cube"]
before = set(bpy.data.objects)
addon._inbox.mkdir(exist_ok=True)
(addon._inbox / "a.polydon").write_text(json.dumps({"assets": [chair, sky]}), encoding="utf8")
assert addon._poll_inbox() == 0.5 and not list(addon._inbox.glob("*.polydon"))
new = [o for o in bpy.data.objects if o not in before]
assert new and tuple(new[0].location) == (4, 5, 6), new
assert bpy.context.scene.world.name.lower().startswith(sky["name"].lower())
bpy.ops.object.select_all(action="DESELECT")
cube.select_set(True)
print(addon.receive([rock]))
assert cube.active_material.name.startswith(rock["name"])
# A bad file is reported and does not stop the next one.
(addon._inbox / "bad.polydon").write_text("{", encoding="utf8")
addon._poll_inbox()
assert not list(addon._inbox.glob("*"))
addon.unregister()
assert not addon._inbox.exists()
print("Addon test passed")
