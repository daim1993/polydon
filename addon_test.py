import bpy, sys, os
sys.path.insert(0,os.path.dirname(__file__))
import polydon_blender as addon
addon.register()
assert bpy.ops.import_scene.polydon(filepath=os.path.abspath('Materials.tmp')) == {'FINISHED'}
assert bpy.context.active_object.active_material.node_tree.nodes.get("Principled BSDF").inputs["Normal"].is_linked
addon.unregister()
print("Addon test passed")
