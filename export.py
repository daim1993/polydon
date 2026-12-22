"""Writes a .blend from Polydon assets. Several assets become a ready Blender asset library."""
import bpy, os, sys, math, uuid
from mathutils import Vector

source, output = sys.argv[-2:]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polydon_blender as polydon

assets = polydon.read_assets(source)
bpy.ops.wm.read_factory_settings(use_empty=True)


def bounds(objects):
    bpy.context.view_layer.update()
    points = [o.matrix_world @ Vector(c) for o in objects if o.type == "MESH" for c in o.bound_box]
    return Vector(map(min, zip(*points))), Vector(map(max, zip(*points)))


def library():
    scene = bpy.context.scene
    catalogs = {k: str(uuid.uuid5(uuid.NAMESPACE_URL, "polydon/" + k)) for k in ("Models", "Materials", "HDRIs")}
    placed, failed = [], []
    for asset in assets:
        before = set(bpy.data.objects)
        try:
            if asset["kind"] == "HDRIs":
                polydon.apply_hdri(asset)
                block = scene.world
                block.use_fake_user = True
            else:
                holder = bpy.data.collections.new(asset["name"])
                scene.collection.children.link(holder)
                if asset["kind"] == "Materials":
                    bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=64, radius=0.5)
                    ball = bpy.context.object
                    ball.name = asset["name"] + " preview"
                    bpy.ops.object.shade_smooth()
                    block = polydon.setup_material(asset)
                    ball.data.materials.append(block)
                    objects = [ball]
                else:
                    objects, meshes = polydon.import_model(asset)
                    block = meshes[0] if len(objects) == 1 else holder
                    polydon.mark(block, asset)
                for obj in objects:
                    for c in list(obj.users_collection):
                        c.objects.unlink(obj)
                    holder.objects.link(obj)
                placed.append(objects)
            block.asset_data.catalog_id = catalogs[asset["kind"]]
        except Exception as error:
            for obj in set(bpy.data.objects) - before:
                bpy.data.objects.remove(obj)
            failed.append(asset["name"] + ": " + str(error))
    # Lay everything out on a grid, standing on the floor.
    columns = math.ceil(math.sqrt(len(placed) or 1))
    x = y = depth = 0.0
    for i, objects in enumerate(placed):
        if i and i % columns == 0:
            x, y, depth = 0.0, y - depth, 0.0
        low, high = bounds(objects)
        gap = max((high - low).length * 0.25, 0.1)
        move = Vector((x - low.x, y - high.y, -low.z))
        for obj in objects:
            if obj.parent not in objects:
                obj.matrix_world.translation += move
        x += high.x - low.x + gap
        depth = max(depth, high.y - low.y + gap)
    if len(failed) == len(assets):
        raise RuntimeError("; ".join(failed))
    # Blender reads catalogs from this file next to the .blend.
    listing = os.path.join(os.path.dirname(output), "blender_assets.cats.txt")
    known = open(listing, encoding="utf8").read() if os.path.isfile(listing) else "VERSION 1\n\n"
    extra = [f"{key}:Polydon/{kind}:Polydon-{kind}\n" for kind, key in catalogs.items() if key not in known]
    if extra:
        with open(listing, "w", encoding="utf8") as stream:
            stream.write(known.rstrip("\n") + "\n" + ("\n" if known.startswith("VERSION 1\n\n") and len(known) < 13 else "") + "".join(extra))
    for line in failed:
        print("POLYDON_FAILED", line)


if len(assets) == 1:
    polydon.apply_asset(assets[0])
else:
    library()
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=output)
print("POLYDON_SAVED", output)
