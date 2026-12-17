"""Run only in a separate Blender test instance with event simulation enabled."""
import bpy, sys, pathlib, traceback
from bpy_extras.view3d_utils import location_3d_to_region_2d

root = pathlib.Path(__file__).parent
sys.path.insert(0, str(root))
import polydon_blender
polydon_blender.register()
window = bpy.context.window_manager.windows[0]
area = next(a for a in window.screen.areas if a.type == "VIEW_3D")
region = next(r for r in area.regions if r.type == "WINDOW")
cube = bpy.data.objects['Cube']
original = cube.active_material
camera = bpy.data.objects['Camera']
window.view_layer.objects.active = camera
cube.select_set(False)

def pick():
    with bpy.context.temp_override(window=window, area=area, region=region):
        assert bpy.ops.import_scene.polydon("INVOKE_DEFAULT", filepath=str(root / "Materials.tmp")) == {"RUNNING_MODAL"}
        assert cube.active_material == original

def click(key):
    xy = location_3d_to_region_2d(region, area.spaces.active.region_3d, cube.location)
    for value in ('PRESS','RELEASE'):
        window.event_simulate(type=key, value=value, x=region.x+int(xy.x), y=region.y+int(xy.y))

def steps():
    pick()
    click("ESC")
    yield 0.4
    assert cube.active_material == original
    pick()
    click("LEFTMOUSE")
    yield 0.5
    assert cube.active_material != original
    assert cube.active_material.node_tree.nodes["Principled BSDF"].inputs["Normal"].is_linked
    assert window.view_layer.objects.active == camera
    print("PICKER_PASSED", flush=True)

sequence = steps()
def run():
    try:
        return next(sequence)
    except StopIteration:
        pass
    except Exception:
        traceback.print_exc()
    bpy.ops.wm.quit_blender()

bpy.app.timers.register(run, first_interval=1.5)
