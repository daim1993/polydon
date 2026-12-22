"""Imports Polydon assets into the open Unreal project.

Polydon runs this for you. By hand, in Unreal's Output Log set to Cmd:
    py "path/to/polydon_unreal.py" "path/to/assets.json"
"""
import json
import re
import sys

import unreal

SUPPORTED = {
    "Models": {"gltf", "glb", "fbx", "obj"},
    "HDRIs": {"hdr", "exr"},
    "Materials": {"jpg", "jpeg", "png", "tga", "exr", "bmp", "tif", "tiff"},
}


def clean(name):
    return re.sub(r"[^A-Za-z0-9_]+", "_", name).strip("_") or "Asset"


def import_files(files, folder):
    tasks = []
    for path in files:
        task = unreal.AssetImportTask()
        task.set_editor_property("filename", path)
        task.set_editor_property("destination_path", folder)
        task.set_editor_property("automated", True)
        task.set_editor_property("replace_existing", True)
        task.set_editor_property("save", True)
        tasks.append(task)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks(tasks)
    return [list(t.get_editor_property("imported_object_paths") or []) for t in tasks]


def is_directx(path):
    return bool(re.search(r"(_|-|\.|\b)(dx|directx)(_|-|\.|\b)|normaldx", path, re.I))


def build_material(asset, folder):
    maps = {}
    normals = [f for f in asset["files"] if f["role"] == "Normal"]
    normal = next((f for f in normals if is_directx(f["path"])), normals[0] if normals else None)
    for f in asset["files"]:
        role = "Base Color" if f["role"] == "Image" else f["role"]
        if f["ext"] not in SUPPORTED["Materials"] or role in maps:
            continue
        if role == "Normal":
            f = normal
        maps[role] = f["path"]
    roles = list(maps)
    imported = import_files([maps[r] for r in roles], folder + "/Textures")
    textures = {}
    for role, paths in zip(roles, imported):
        texture = unreal.load_asset(paths[0]) if paths else None
        if not texture:
            continue
        if role == "Normal":
            texture.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP)
            texture.set_editor_property("srgb", False)
            # Unreal reads DirectX normals. Most libraries ship OpenGL ones.
            texture.set_editor_property("flip_green_channel", not is_directx(maps[role]))
        elif role not in ("Base Color", "Emission"):
            texture.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_MASKS)
            texture.set_editor_property("srgb", False)
        unreal.EditorAssetLibrary.save_loaded_asset(texture)
        textures[role] = texture
    if not textures:
        raise RuntimeError("no textures could be imported")

    edit = unreal.MaterialEditingLibrary
    prop = unreal.MaterialProperty
    name = "M_" + clean(asset["name"])
    path = folder + "/" + name
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        material = unreal.load_asset(path)
        edit.delete_all_material_expressions(material)
    else:
        material = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
            name, folder, unreal.Material, unreal.MaterialFactoryNew()
        )
    uv = edit.create_material_expression(material, unreal.MaterialExpressionTextureCoordinate, -900, 0)
    tile = float(asset.get("tile", 1))
    uv.set_editor_property("u_tiling", tile)
    uv.set_editor_property("v_tiling", tile)
    packed = "Packed" in textures
    wires = {
        "Base Color": [("RGB", prop.MP_BASE_COLOR)],
        "Normal": [("RGB", prop.MP_NORMAL)],
        "Packed": [("R", prop.MP_AMBIENT_OCCLUSION), ("G", prop.MP_ROUGHNESS), ("B", prop.MP_METALLIC)],
        "Roughness": [("R", prop.MP_ROUGHNESS)],
        "Metallic": [("R", prop.MP_METALLIC)],
        "AO": [("R", prop.MP_AMBIENT_OCCLUSION)],
        "Gloss": [("R", prop.MP_ROUGHNESS)],
        "Emission": [("RGB", prop.MP_EMISSIVE_COLOR)],
        "Alpha": [("R", prop.MP_OPACITY_MASK)],
    }
    y = -400
    used = set()
    for role, outputs in wires.items():
        texture = textures.get(role)
        if not texture or (role == "Gloss" and "Roughness" in textures):
            continue
        outputs = [(o, p) for o, p in outputs if p not in used]
        if packed and role == "Packed":
            # Separate maps win over the packed one.
            separate = {"Roughness": prop.MP_ROUGHNESS, "Metallic": prop.MP_METALLIC, "AO": prop.MP_AMBIENT_OCCLUSION}
            outputs = [(o, p) for o, p in outputs if not any(r in textures and p == q for r, q in separate.items())]
        node = edit.create_material_expression(material, unreal.MaterialExpressionTextureSample, -560, y)
        node.set_editor_property("texture", texture)
        kind = unreal.MaterialSamplerType
        node.set_editor_property(
            "sampler_type",
            kind.SAMPLERTYPE_NORMAL if role == "Normal"
            else kind.SAMPLERTYPE_COLOR if role in ("Base Color", "Emission")
            else kind.SAMPLERTYPE_MASKS,
        )
        edit.connect_material_expressions(uv, "", node, "UVs")
        for output, target in outputs:
            used.add(target)
            if role == "Gloss":
                flip = edit.create_material_expression(material, unreal.MaterialExpressionOneMinus, -260, y)
                edit.connect_material_expressions(node, output, flip, "")
                edit.connect_material_property(flip, "", target)
            else:
                edit.connect_material_property(node, output, target)
        y += 280
    if "Alpha" in textures:
        material.set_editor_property("blend_mode", unreal.BlendMode.BLEND_MASKED)
        material.set_editor_property("two_sided", True)
    edit.recompile_material(material)
    unreal.EditorAssetLibrary.save_loaded_asset(material)
    return path


def run(manifest):
    with open(manifest, encoding="utf8") as stream:
        assets = json.load(stream)["assets"]
    done, failed, last = 0, [], None
    with unreal.ScopedSlowTask(len(assets), "Importing from Polydon") as progress:
        progress.make_dialog(True)
        for asset in assets:
            if progress.should_cancel():
                break
            progress.enter_progress_frame(1, asset["name"])
            folder = "/Game/Polydon/" + asset["kind"] + "/" + clean(asset["name"])
            first = asset["files"][0]
            try:
                if asset["kind"] == "Materials":
                    last = build_material(asset, folder)
                else:
                    if first["ext"] not in SUPPORTED[asset["kind"]]:
                        raise RuntimeError(first["ext"].upper() + " is not supported by Unreal")
                    paths = import_files([first["path"]], folder)[0]
                    if not paths:
                        raise RuntimeError("Unreal could not import the file")
                    last = paths[0]
                done += 1
            except Exception as error:
                failed.append(asset["name"] + ": " + str(error))
                unreal.log_warning("Polydon: " + failed[-1])
    if last:
        unreal.EditorAssetLibrary.sync_browser_to_objects([last])
    print("POLYDON_RESULT " + json.dumps({"done": done, "failed": failed}))


if __name__ == "__main__" and len(sys.argv) > 1:
    run(sys.argv[1])
