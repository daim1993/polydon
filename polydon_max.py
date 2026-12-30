"""Polydon connector for 3ds Max 2022 and newer.

Polydon installs this and Max runs it at startup. It waits for assets that Polydon drops on or sends to Max.
"""
import atexit
import json
import os
import pathlib
import tempfile

import pymxs
from pymxs import runtime as rt

try:
    from PySide6 import QtCore
except ImportError:
    from PySide2 import QtCore

TEMP = pathlib.Path(tempfile.gettempdir())
MARKER = TEMP / "polydon-max-ready-{}".format(os.getpid())
INBOX = TEMP / "polydon-max-inbox-{}".format(os.getpid())


def bitmap(path, data=False, tile=1.0):
    """data: roughness, normals and other maps that hold numbers instead of colors."""
    tex = rt.Bitmaptexture()
    if data:
        tex.bitmap = rt.openBitMap(path, gamma=1.0)
    else:
        tex.filename = path
    tex.name = os.path.splitext(os.path.basename(path))[0]
    tex.coords.realWorldScale = False
    tex.coords.U_Tiling = tile
    tex.coords.V_Tiling = tile
    return tex


def color(values):
    # Colors arrive linear. The color picker expects display values.
    def show(c):
        c = max(0.0, min(1.0, c))
        return 255.0 * (c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055)

    return rt.Color(*[show(c) for c in values[:3]])


def build_material(name, look, tile=1.0):
    mat = rt.PhysicalMaterial()
    mat.name = name
    mat.base_color = color(look.get("color", [0.8, 0.8, 0.8]))
    mat.roughness = look.get("roughness", 0.7)
    mat.metalness = look.get("metallic", 0.0)
    maps = look.get("maps", {})
    if maps.get("base"):
        mat.base_color_map = bitmap(maps["base"], tile=tile)
    if maps.get("roughness"):
        mat.roughness_map = bitmap(maps["roughness"], True, tile)
    if maps.get("metallic"):
        mat.metalness_map = bitmap(maps["metallic"], True, tile)
    if maps.get("cutout"):
        mat.cutout_map = bitmap(maps["cutout"], True, tile)
    if maps.get("glow"):
        mat.emission = 1.0
        mat.emit_color_map = bitmap(maps["glow"], tile=tile)
    if maps.get("normal"):
        bump = rt.Normal_Bump()
        bump.normal_map = bitmap(maps["normal"], True, tile)
        # Max reads DirectX normals. OpenGL ones need their green channel turned over.
        bump.flipgreen = not look.get("directx", False)
        mat.bump_map = bump
        mat.bump_map_amt = 1.0
    elif maps.get("height"):
        mat.bump_map = bitmap(maps["height"], True, tile)
        mat.bump_map_amt = 0.3
    # Show the texture in the viewport.
    rt.showTextureMap(mat, True)
    return mat


def under_pointer(drop):
    """The node and the point that a drop landed on, in the viewport it was released over."""
    if not drop:
        return None, None
    try:
        # Both describe the same pointer, so their difference is where the viewport starts.
        screen, local = rt.mouse.screenpos, rt.mouse.pos
        x = drop["x"] - (screen.x - local.x)
        y = drop["y"] - (screen.y - local.y)
        ray = rt.mapScreenToWorldRay(rt.Point2(x, y))
        near = None
        for node in rt.geometry:
            if node.isHidden:
                continue
            hit = rt.intersectRay(node, ray)
            if hit is not None and hit != rt.undefined:
                distance = rt.distance(hit.pos, ray.pos)
                if near is None or distance < near[0]:
                    near = (distance, node, hit.pos)
        if near:
            return near[1], near[2]
        if ray.dir.z < -0.001 and ray.pos.z > 0:
            t = -ray.pos.z / ray.dir.z
            return None, rt.Point3(ray.pos.x + ray.dir.x * t, ray.pos.y + ray.dir.y * t, 0)
    except Exception as error:
        print("Polydon | could not read the drop point:", error)
    return None, None


def everything():
    return {n.inode.handle: n for n in rt.objects}


def extent(nodes):
    low = [min(n.min[i] for n in nodes) for i in range(3)]
    high = [max(n.max[i] for n in nodes) for i in range(3)]
    return low, high


def import_model(asset, point):
    before = set(everything())
    if not rt.importFile(asset["file"], rt.Name("noPrompt")):
        raise RuntimeError("3ds Max could not read the file")
    nodes = [n for h, n in everything().items() if h not in before]
    solid = [n for n in nodes if rt.superClassOf(n) == rt.GeometryClass]
    if not solid:
        raise RuntimeError("no mesh found")
    built = {}
    for node in solid:
        name = node.material.name if node.material else None
        look = asset.get("materials", {}).get(name) or (asset.get("look") if not node.material else None)
        if look:
            if name not in built:
                built[name] = build_material(look.get("name") or asset["name"], look)
            node.material = built[name]
    roots = [n for n in nodes if n.parent is None or n.parent not in nodes]
    low, high = extent(solid)
    wanted = asset.get("size")
    if wanted:
        # Converted files are in meters. Correct the size if the import settings changed it.
        meters = rt.units.decodeValue("1m")
        ratio = max(wanted) * meters / max(max(h - l for l, h in zip(low, high)), 1e-9)
        if abs(ratio - 1) > 0.02:
            for node in roots:
                rt.scale(node, rt.Point3(ratio, ratio, ratio))
                node.pos = node.pos * ratio
            low, high = extent(solid)
    if point is not None:
        move = rt.Point3(point.x - (low[0] + high[0]) / 2, point.y - (low[1] + high[1]) / 2, point.z - low[2])
        for node in roots:
            rt.move(node, move)
    if len(roots) > 1:
        rt.group(rt.Array(*roots), name=asset["name"])
    elif len(solid) == 1:
        solid[0].name = asset["name"]
    rt.select(rt.Array(*nodes))


def receive(message):
    node, point = under_pointer(message.get("drop"))
    chosen = [n for n in rt.selection if rt.superClassOf(n) == rt.GeometryClass]
    done, failed = [], []
    offset = 0.0
    for asset in message["assets"]:
        try:
            tile = float(asset.get("tile", 1))
            if asset["kind"] == "Models":
                at = point if point is not None else rt.Point3(0, 0, 0)
                import_model(asset, rt.Point3(at.x + offset, at.y, at.z))
                # Several models stand side by side instead of inside each other.
                low, high = extent([n for n in rt.selection if rt.superClassOf(n) == rt.GeometryClass])
                offset += (high[0] - low[0]) * 1.2
            elif asset["kind"] == "Materials":
                mat = build_material(asset["name"], asset["look"], tile)
                targets = [node] if node is not None else ([] if message.get("drop") else chosen)
                if not targets:
                    radius = 0.25 * rt.units.decodeValue("1m")
                    ball = rt.Sphere(radius=radius, segments=64, mapCoords=True, name=asset["name"])
                    at = point if point is not None else rt.Point3(0, 0, 0)
                    ball.pos = rt.Point3(at.x + offset, at.y, at.z + radius)
                    offset += radius * 2.4
                    targets = [ball]
                for target in targets:
                    target.material = mat
            else:
                sky = bitmap(asset["file"])
                sky.coords.mappingType = 1  # Environment
                sky.coords.mapping = 0  # Spherical
                rt.environmentMap = sky
                rt.useEnvironmentMap = True
            done.append(asset["name"])
        except Exception as error:
            failed.append("{}: {}".format(asset["name"], error))
    rt.completeRedraw()
    text = "Added " + ", ".join(done) if done else ""
    if failed:
        text += (" | " if text else "") + "Skipped " + "; ".join(failed)
    return text


def poll():
    try:
        waiting = sorted(INBOX.glob("*.polydon"), key=lambda f: f.stat().st_mtime)
    except OSError:
        return
    for path in waiting:
        try:
            message = json.loads(path.read_text(encoding="utf8"))
            path.unlink()
            with pymxs.undo(True, "Polydon"):
                text = receive(message)
        except Exception as error:
            text = "could not add the asset: {}".format(error)
            try:
                path.unlink()
            except OSError:
                pass
        print("Polydon |", text)
        rt.pushPrompt("Polydon | " + text)
        QtCore.QTimer.singleShot(6000, rt.popPrompt)


def stop():
    for path in list(INBOX.glob("*")) + [MARKER]:
        try:
            path.unlink()
        except OSError:
            pass
    try:
        INBOX.rmdir()
    except OSError:
        pass


def start():
    global timer
    INBOX.mkdir(exist_ok=True)
    # 26000 is 3ds Max 2024, 27000 is 2025 and so on.
    version = 1998 + int(rt.maxVersion()[0]) // 1000
    MARKER.write_text(json.dumps({"version": str(version), "inbox": str(INBOX)}), encoding="utf8")
    atexit.register(stop)
    timer = QtCore.QTimer()
    timer.timeout.connect(poll)
    timer.start(300)


if not os.environ.get("POLYDON_NO_TIMER"):
    start()
