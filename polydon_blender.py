bl_info = {"name": "Polydon", "category": "Import-Export", "version": (2,0,0), "blender": (4, 2, 0)}
import bpy, json, os, re, tempfile, pathlib, atexit
from bpy_extras import view3d_utils

_temp = pathlib.Path(tempfile.gettempdir())
_marker = _temp / f"polydon-ready-{os.getpid()}"
_inbox = _temp / f"polydon-inbox-{os.getpid()}"

def _clear_marker():
    _marker.unlink(missing_ok=True)
    try:
        for f in _inbox.glob("*"):
            f.unlink(missing_ok=True)
        _inbox.rmdir()
    except OSError:
        pass

def _directx(path):
    return bool(re.search(r"(_|-|\.|\b)(dx|directx)(_|-|\.|\b)|normaldx", os.path.basename(path), re.I))

def read_assets(path):
    """One asset, or a list of them under "assets"."""
    with open(path, encoding="utf8") as stream:
        data = json.load(stream)
    return data["assets"] if "assets" in data else [data]

def setup_material(asset):
    files = asset["files"]
    mat = bpy.data.materials.new(asset["name"])
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    roles = {f["role"] for f in files}
    # OpenGL normals are what Blender expects, so prefer them when both are present.
    order = sorted(files, key=lambda f: f["role"] == "Normal" and _directx(f["path"]))
    # One Mapping node drives every map, so scaling the material is a single change.
    coords = nodes.new("ShaderNodeTexCoord")
    coords.location = (-1420, 200)
    mapping = nodes.new("ShaderNodeMapping")
    mapping.location = (-1180, 200)
    mapping.inputs["Scale"].default_value = (float(asset.get("tile", 1)),) * 3
    link(coords.outputs["UV"], mapping.inputs["Vector"])
    row = 0
    def image(f, color):
        nonlocal row
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(f["path"], check_existing=True)
        tex.label = f["role"]
        tex.location = (-850, 380 - row*310)
        row += 1
        if not color:
            tex.image.colorspace_settings.name = "Non-Color"
        link(mapping.outputs["Vector"], tex.inputs["Vector"])
        return tex
    for f in order:
        role = f["role"]
        if f["ext"] not in {"jpg","jpeg","png","webp","tga","tif","tiff","bmp","exr"}:
            continue
        if role == "Packed":
            # Red is occlusion, green is roughness and blue is metallic.
            wanted = [(o, s) for o, s, r in (("Green","Roughness",{"Roughness","Gloss"}), ("Blue","Metallic",{"Metallic"}))
                      if not (r & roles) and not shader.inputs[s].is_linked]
            if wanted:
                tex = image(f, False)
                split = nodes.new("ShaderNodeSeparateColor")
                split.location = (-480, tex.location.y)
                link(tex.outputs["Color"], split.inputs["Color"])
                for output, socket in wanted:
                    link(split.outputs[output], shader.inputs[socket])
            continue
        socket = {"Image":"Base Color","Base Color":"Base Color","Roughness":"Roughness","Gloss":"Roughness","Metallic":"Metallic","Normal":"Normal","Height":"Normal","Alpha":"Alpha","Emission":"Emission Color"}.get(role)
        if not socket or shader.inputs[socket].is_linked:
            continue
        if (role=="Height" and "Normal" in roles) or (role=="Gloss" and "Roughness" in roles) or (role=="Image" and "Base Color" in roles):
            continue
        tex = image(f, socket in ("Base Color","Emission Color"))
        color = tex.outputs["Color"]
        if role == "Normal" and _directx(f["path"]):
            curve = nodes.new("ShaderNodeRGBCurve")
            curve.label = "DirectX to OpenGL"
            curve.location = (-560, tex.location.y - 160)
            green = curve.mapping.curves[1].points
            green[0].location, green[1].location = (0, 1), (1, 0)
            curve.mapping.update()
            link(color, curve.inputs["Color"])
            color = curve.outputs["Color"]
        if role in ("Normal","Height","Gloss"):
            node = nodes.new({"Normal":"ShaderNodeNormalMap","Height":"ShaderNodeBump","Gloss":"ShaderNodeInvert"}[role])
            node.location = (-260, tex.location.y)
            link(color, node.inputs["Height" if role=="Height" else "Color"])
            color = node.outputs[0]
        if role == "Emission":
            shader.inputs["Emission Strength"].default_value = 1
        link(color, shader.inputs[socket])
    mark(mat, asset)
    return mat


def mark(block, asset):
    """Shows the item in Blender's Asset Browser with its tags and picture."""
    block.asset_mark()
    have = {t.name for t in block.asset_data.tags}
    for tag in [*asset.get("tags", []), *asset.get("auto", [])][:24]:
        if tag not in have:
            block.asset_data.tags.new(tag)
            have.add(tag)
    picture = asset.get("previewPath")
    if picture and os.path.isfile(picture):
        try:
            with bpy.context.temp_override(id=block):
                bpy.ops.ed.lib_id_load_custom_preview(filepath=picture)
        except RuntimeError:
            pass


def assign_material(target, asset):
    material = setup_material(asset)
    if target.data.users > 1:
        target.data = target.data.copy()
    if target.data.materials:
        target.active_material = material
    else:
        target.data.materials.append(material)


def apply_hdri(asset):
    world = bpy.data.worlds.new(asset["name"])
    bpy.context.scene.world = world
    world.use_nodes = True
    nodes, link = world.node_tree.nodes, world.node_tree.links.new
    tex = nodes.new("ShaderNodeTexEnvironment")
    tex.image = bpy.data.images.load(asset["files"][0]["path"], check_existing=True)
    tex.location = (-620, 0)
    mapping = nodes.new("ShaderNodeMapping")
    mapping.location = (-820, 0)
    mapping.inputs["Rotation"].default_value[2] = float(asset.get("rotation", 0))
    coords = nodes.new("ShaderNodeTexCoord")
    coords.location = (-1020, 0)
    link(coords.outputs["Generated"], mapping.inputs["Vector"])
    link(mapping.outputs["Vector"], tex.inputs["Vector"])
    link(tex.outputs["Color"], nodes["Background"].inputs["Color"])
    mark(world, asset)


def import_model(asset):
    files = asset["files"]
    first = files[0]
    op = {"gltf":bpy.ops.import_scene.gltf,"glb":bpy.ops.import_scene.gltf,"fbx":bpy.ops.import_scene.fbx,"obj":bpy.ops.wm.obj_import,"stl":bpy.ops.wm.stl_import,"ply":bpy.ops.wm.ply_import}.get(first["ext"])
    before = set(bpy.data.objects)
    if not op or "FINISHED" not in op(filepath=first["path"]):
        raise ValueError("Unsupported format")
    objects = [obj for obj in bpy.data.objects if obj not in before]
    meshes = [obj for obj in objects if obj.type=="MESH"]
    if not meshes:
        raise ValueError("No mesh found")
    if any(f["role"]=="Base Color" for f in files):
        bare = [obj for obj in meshes if not obj.data.materials]
        if bare:
            material = setup_material(asset)
            for obj in bare:
                obj.data.materials.append(material)
    return objects, meshes


def apply_asset(asset, at=None):
    if asset["kind"] == "Materials":
        target = bpy.context.active_object
        if not target or target.type != "MESH":
            bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64)
            bpy.ops.object.shade_smooth()
            target = bpy.context.object
        assign_material(target, asset)
    elif asset["kind"] == "HDRIs":
        apply_hdri(asset)
    else:
        objects, meshes = import_model(asset)
        if at is not None:
            for obj in objects:
                if obj.parent not in objects:
                    obj.location += at
        if len(meshes) == 1:
            mark(meshes[0], asset)


def receive(assets):
    """Handles assets sent from Polydon. Returns a short message for the user."""
    done = []
    chosen = [o for o in bpy.context.selected_objects if o.type == "MESH" and o.is_editable]
    for asset in assets:
        if asset["kind"] == "Materials":
            if chosen and len(assets) == 1:
                material = setup_material(asset)
                for obj in chosen:
                    if obj.data.materials:
                        obj.active_material = material
                    else:
                        obj.data.materials.append(material)
                done.append(f"{asset['name']} on {len(chosen)} object" + ("s" if len(chosen) > 1 else ""))
            else:
                setup_material(asset)
                done.append(asset["name"] + " in the material list")
        else:
            apply_asset(asset, bpy.context.scene.cursor.location.copy())
            done.append(asset["name"])
    return "Added " + ", ".join(done)


def _poll_inbox():
    try:
        waiting = sorted(_inbox.glob("*.polydon"), key=lambda f: f.stat().st_mtime)
    except OSError:
        return 0.5
    window = bpy.context.window_manager.windows[0] if bpy.context.window_manager.windows else None
    if not waiting or not window:
        return 0.5
    area = next((a for a in window.screen.areas if a.type == "VIEW_3D"), None)
    region = area and next(r for r in area.regions if r.type == "WINDOW")
    with bpy.context.temp_override(window=window, **({"area": area, "region": region} if area else {})):
        if bpy.context.mode != "OBJECT":
            return 0.5  # Wait until the user leaves Edit Mode.
        for f in waiting:
            try:
                assets = read_assets(f)
                f.unlink()
                text = receive(assets)
                bpy.ops.ed.undo_push(message="Polydon: " + text[:80])
            except Exception as error:
                f.unlink(missing_ok=True)
                text = "Polydon could not add the asset: " + str(error)
            print("Polydon |", text)
            window.workspace.status_text_set("Polydon | " + text)
            bpy.app.timers.register(lambda: window.workspace.status_text_set(None), first_interval=5)
    return 0.5


class POLYDON_OT_import(bpy.types.Operator):
    bl_idname = "import_scene.polydon"
    bl_label = "Import Polydon Asset"
    bl_options = {"UNDO"}
    filepath: bpy.props.StringProperty(subtype="FILE_PATH", options={"SKIP_SAVE"})

    def invoke(self, context, event):
        return self.execute(context)

    def execute(self, context):
        assets = read_assets(self.filepath)
        if len(assets) != 1:
            self.report({"INFO"}, receive(assets))
            return {"FINISHED"}
        asset = assets[0]
        if asset["kind"] == "Materials" and not bpy.app.background:
            if not context.area or context.area.type != "VIEW_3D" or context.mode != "OBJECT":
                self.report({"WARNING"}, "Drop a material into the 3D viewport in Object Mode")
                return {"CANCELLED"}
            self.asset = asset
            self.area = context.area
            self.window = context.window
            self.workspace = context.workspace
            self.window.cursor_modal_set("EYEDROPPER")
            self.workspace.status_text_set("Polydon | Click a mesh to apply " + asset["name"] + "   •   Esc or right-click to cancel")
            context.window_manager.modal_handler_add(self)
            return {"RUNNING_MODAL"}
        try:
            apply_asset(asset)
        except Exception as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        return {"FINISHED"}

    def cancel(self, context):
        self.window.cursor_modal_restore()
        self.workspace.status_text_set(None)

    def modal(self, context, event):
        if event.type in {"ESC", "RIGHTMOUSE", "WINDOW_DEACTIVATE"}:
            self.cancel(context)
            return {"CANCELLED"}
        if event.type in {"MIDDLEMOUSE", "WHEELUPMOUSE", "WHEELDOWNMOUSE", "MOUSEMOVE"}:
            return {"PASS_THROUGH"}
        if event.type != "LEFTMOUSE" or event.value != "PRESS":
            return {"RUNNING_MODAL"}
        try:
            region = next((r for r in self.area.regions if r.type == "WINDOW" and
                           r.x <= event.mouse_x < r.x + r.width and
                           r.y <= event.mouse_y < r.y + r.height), None)
            if not region:
                return {"RUNNING_MODAL"}
            xy = (event.mouse_x - region.x, event.mouse_y - region.y)
            with context.temp_override(area=self.area, region=region):
                view = context.region_data
                origin = view3d_utils.region_2d_to_origin_3d(region, view, xy)
                direction = view3d_utils.region_2d_to_vector_3d(region, view, xy)
                hit, _, _, _, obj, _ = context.scene.ray_cast(
                    context.evaluated_depsgraph_get(), origin, direction)
                if not hit or obj.type != "MESH" or not obj.is_editable or not obj.visible_get(viewport=context.space_data):
                    self.report({"INFO"}, "Click a visible, editable mesh")
                    return {"RUNNING_MODAL"}
                assign_material(obj, self.asset)
                self.report({"INFO"}, f"Applied {self.asset['name']} to {obj.name}")
        except Exception as error:
            self.cancel(context)
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        self.cancel(context)
        return {"FINISHED"}


class POLYDON_FH_drop(bpy.types.FileHandler):
    bl_idname = "POLYDON_FH_drop"
    bl_label = "Polydon"
    bl_import_operator = "import_scene.polydon"
    bl_file_extensions = ".polydon"

    @classmethod
    def poll_drop(cls, context):
        return context.area and context.area.type == "VIEW_3D" and context.mode == "OBJECT"


def register():
    bpy.utils.register_class(POLYDON_OT_import)
    bpy.utils.register_class(POLYDON_FH_drop)
    if not bpy.app.background:
        _inbox.mkdir(exist_ok=True)
        _marker.write_text(json.dumps({"blender": bpy.app.version_string, "inbox": str(_inbox)}), encoding="utf8")
        atexit.register(_clear_marker)
        bpy.app.timers.register(_poll_inbox, first_interval=1, persistent=True)


def unregister():
    if bpy.app.timers.is_registered(_poll_inbox):
        bpy.app.timers.unregister(_poll_inbox)
    _clear_marker()
    bpy.utils.unregister_class(POLYDON_FH_drop)
    bpy.utils.unregister_class(POLYDON_OT_import)
