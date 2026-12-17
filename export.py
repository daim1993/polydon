import bpy, sys, json

source, output = sys.argv[-2:]
with open(source, encoding="utf8") as stream:
    asset = json.load(stream)
import os
sys.path.insert(0, os.path.dirname(__file__))
from polydon_blender import apply_asset
bpy.ops.wm.read_factory_settings(use_empty=True)
apply_asset(asset)
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=output)
