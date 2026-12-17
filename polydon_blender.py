bl_info = {"name": "Polydon", "category": "Import-Export", "version": (1,1,0), "blender": (4, 2, 0)}
import bpy, json, os, tempfile, pathlib, atexit
from bpy_extras import view3d_utils

_marker = pathlib.Path(tempfile.gettempdir()) / f"polydon-ready-{os.getpid()}"

def _clear_marker():
    _marker.unlink(missing_ok=True)

def setup_material(asset):
    files = asset["files"]
    mat = bpy.data.materials.new(asset["name"])
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    for i, f in enumerate(files):
        role = f["role"]
        socket = {"Image":"Base Color","Base Color":"Base Color","Roughness":"Roughness","Gloss":"Roughness","Metallic":"Metallic","Normal":"Normal","Height":"Normal","Alpha":"Alpha","Emission":"Emission Color"}.get(role)
        if not socket or shader.inputs[socket].is_linked:
            continue
        if role=="Height" and any(x["role"]=="Normal" for x in files):
            continue
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(f["path"])
        tex.location = (-850, 380 - i*310)
        if socket not in ("Base Color","Emission Color"):
            tex.image.colorspace_settings.name = "Non-Color"
        color = tex.outputs["Color"]
        if role in ("Normal","Height","Gloss"):
            node = nodes.new({"Normal":"ShaderNodeNormalMap","Height":"ShaderNodeBump","Gloss":"ShaderNodeInvert"}[role])
            node.location = (-480, tex.location.y)
            link(color, node.inputs["Height" if role=="Height" else "Color"])
            color = node.outputs[0]
        link(color, shader.inputs[socket])
    mat.asset_mark()
    return mat


def assign_material(target, asset):
    material = setup_material(asset)
    if target.data.users > 1:
        target.data = target.data.copy()
    if target.data.materials:
        target.active_material = material
    else:
        target.data.materials.append(material)


def apply_asset(asset):
    files = asset["files"]
    first = files[0]
    scene = bpy.context.scene
    if asset["kind"] == "Materials":
        target = bpy.context.active_object
        if not target or target.type != "MESH":
            bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64)
            bpy.ops.object.shade_smooth()
            target = bpy.context.object
        assign_material(target, asset)
    elif asset["kind"] == "HDRIs":
        world = bpy.data.worlds.new(asset["name"])
        scene.world = world
        world.use_nodes = True
        tex = world.node_tree.nodes.new("ShaderNodeTexEnvironment")
        tex.image = bpy.data.images.load(first["path"])
        tex.location = (-620, 0)
        world.node_tree.links.new(tex.outputs["Color"],world.node_tree.nodes["Background"].inputs["Color"])
        world.asset_mark()
    else:
        op = {"gltf":bpy.ops.import_scene.gltf,"glb":bpy.ops.import_scene.gltf,"fbx":bpy.ops.import_scene.fbx,"obj":bpy.ops.wm.obj_import,"stl":bpy.ops.wm.stl_import,"ply":bpy.ops.wm.ply_import}.get(first["ext"])
        if not op or "FINISHED" not in op(filepath=first["path"]):
            raise ValueError("Unsupported format")
        meshes = [obj for obj in bpy.context.selected_objects if obj.type=="MESH"]
        if not meshes:
            raise ValueError("No mesh found")
        if any(f["role"]=="Base Color" for f in files):
            for obj in meshes:
                if not obj.data.materials:
                    obj.data.materials.append(setup_material(asset))
        for obj in meshes:
            obj.asset_mark()


class POLYDON_OT_import(bpy.types.Operator):
    bl_idname = "import_scene.polydon"
    bl_label = "Import Polydon Asset"
    bl_options = {"UNDO"}
    filepath: bpy.props.StringProperty(subtype="FILE_PATH", options={"SKIP_SAVE"})

    def invoke(self, context, event):
        return self.execute(context)

    def execute(self, context):
        with open(self.filepath, encoding="utf8") as stream:
            asset = json.load(stream)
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
        apply_asset(asset)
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
        _marker.write_text(str(bpy.app.version[:2]), encoding="utf8")
        atexit.register(_clear_marker)


def unregister():
    _clear_marker()
    bpy.utils.unregister_class(POLYDON_FH_drop)
    bpy.utils.unregister_class(POLYDON_OT_import)
    
