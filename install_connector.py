"""Run inside the target Blender with its normal user profile."""
import addon_utils
import bpy
import pathlib
import shutil
import importlib
import hashlib

# Released connectors that may be replaced. Edited copies are left alone.
KNOWN = {
    "6cb54e00eae48e564fa5b583bcbefcafc4eaaf6c99d90e01dd869127f4c62526",
    "c91b26b87713ba2167cd17d0ce810f17fe82dd52b1f9cd208c66416d2facc516",
}
if bpy.app.version < (4, 2, 0):
    raise RuntimeError("Blender 4.2 or newer is required")

source = pathlib.Path(__file__).with_name("polydon_blender.py")
folder = pathlib.Path(bpy.utils.user_resource("SCRIPTS", path="addons", create=True))
dest = folder / source.name
module = source.stem
prefs = bpy.context.preferences
enabled = module in prefs.addons
previous = dest.read_bytes() if dest.is_file() else None
upgrade = previous is not None and previous != source.read_bytes()
if upgrade and hashlib.sha256(previous).hexdigest() not in KNOWN:
    raise RuntimeError("A different Polydon connector is already installed")

if upgrade:
    if addon_utils.check(module)[1]:
        addon_utils.disable(module, default_set=False)
    shutil.copy2(dest, dest.with_suffix(".py.previous.bak"))
    staged = dest.with_suffix(".py.new")
    staged.write_bytes(source.read_bytes())
    staged.replace(dest)
if previous is None:
    with dest.open("xb") as f:
        f.write(source.read_bytes())
try:
    bpy.utils.refresh_script_paths()
    importlib.invalidate_caches()
    if not addon_utils.check(module)[1]:
        loaded = addon_utils.enable(module, default_set=True)
        if loaded is None:
            raise RuntimeError("Could not enable Polydon")
    if module not in prefs.addons or not addon_utils.check(module)[1]:
        raise RuntimeError("Connector registration failed")
    if not enabled:
        config = pathlib.Path(bpy.utils.user_resource("CONFIG", create=True))
        userpref = config / "userpref.blend"
        backup = config / "userpref.before-polydon.blend"
        if userpref.exists() and not backup.exists():
            shutil.copy2(userpref, backup)
        if "FINISHED" not in bpy.ops.wm.save_userpref():
            raise RuntimeError("Could not save connector preferences")
    print("POLYDON_READY", dest)
except Exception:
    if previous is None:
        dest.unlink(missing_ok=True)
    elif upgrade:
        dest.write_bytes(previous)
    raise
