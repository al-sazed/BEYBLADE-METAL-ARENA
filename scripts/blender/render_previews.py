"""QA preview renderer: loads exported GLBs into a studio and renders three angles."""
import bpy
import math
import os
import sys
from mathutils import Vector

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODEL_DIR = os.path.join(ROOT_DIR, "public", "assets", "models")
OUT_DIR = "/tmp/opencode/previews"
os.makedirs(OUT_DIR, exist_ok=True)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_studio():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.cycles.device = 'CPU'
    scene.render.resolution_x = 680
    scene.render.resolution_y = 680
    scene.render.film_transparent = False
    scene.view_settings.view_transform = 'Filmic' if 'Filmic' in [v.name for v in scene.view_settings.bl_rna.properties['view_transform'].enum_items] else 'AgX'
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass

    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.82, 0.84, 0.88, 1.0)
    bg.inputs[1].default_value = 0.22

    # floor
    bpy.ops.mesh.primitive_plane_add(size=3, location=(0, 0, 0))
    floor = bpy.context.object
    m = bpy.data.materials.new("floor")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.72, 0.7, 0.67, 1)
    b.inputs["Roughness"].default_value = 0.6
    floor.data.materials.append(m)

    # lights: big soft key, cool fill, warm rim
    def area(name, loc, energy, size, color, target=(0, 0, 0.02)):
        ld = bpy.data.lights.new(name, 'AREA')
        ld.energy = energy
        ld.size = size
        ld.color = color
        ob = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(ob)
        ob.location = loc
        d = Vector(target) - Vector(loc)
        ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        return ob

    area("key", (0.12, -0.18, 0.22), 0.45, 0.25, (1.0, 0.96, 0.9))
    area("fill", (-0.2, -0.05, 0.12), 0.16, 0.3, (0.75, 0.85, 1.0))
    area("rim", (-0.05, 0.2, 0.18), 0.35, 0.2, (1.0, 0.82, 0.62))

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 85
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    return cam, floor


def aim(cam, loc, target=(0, 0, 0.022)):
    cam.location = loc
    d = Vector(target) - Vector(loc)
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def render_model(slug):
    clear()
    cam, floor = setup_studio()
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODEL_DIR, slug + ".glb"))
    # imported root sits at origin; raise slightly above the floor for a nice shadow
    for ob in bpy.data.objects:
        if ob.parent is None and ob.type == 'EMPTY':
            ob.location.z = 0.002

    views = {
        "top34": ((0.070, -0.105, 0.095), (0, 0, 0.024)),
        "side": ((0.012, -0.15, 0.035), (0, 0, 0.023)),
    }
    for name, (loc, target) in views.items():
        aim(cam, loc, target)
        if name == "bottom":
            floor.hide_render = True
            for ob in bpy.data.objects:
                if ob.type == 'LIGHT':
                    pass
        else:
            floor.hide_render = False
        bpy.context.scene.render.filepath = os.path.join(OUT_DIR, f"{slug}_{name}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    slugs = args or ["storm_pegasus", "rock_leone"]
    for s in slugs:
        render_model(s)
    print("previews done")
