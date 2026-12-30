"""
BEYBLADE: METAL ARENA — authentic prop modelling pipeline (Blender 5.x headless).

Builds Storm Pegasus 105RF and Rock Leone 145WB from verified photo references
(see ASSET_REFERENCE_NOTES.md) and exports true-to-scale GLB files (metres, Y-up).

Run:  blender -b --python scripts/blender/build_beyblades.py
Output: public/assets/models/storm_pegasus.glb, rock_leone.glb
"""
import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

PI = math.pi
TAU = 2 * PI
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT_DIR, "public", "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)

COL = None
MATS = {}


# ----------------------------------------------------------------------------
# Utilities
# ----------------------------------------------------------------------------
def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4))


def make_mat(name, color, metallic=0.0, roughness=0.4, transmission=0.0,
             ior=1.46, coat=0.0, coat_roughness=0.12, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    rgb = hex_rgb(color) if isinstance(color, str) else color
    b.inputs["Base Color"].default_value = (*rgb, 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    b.inputs["IOR"].default_value = ior
    b.inputs["Alpha"].default_value = alpha
    for key in ("Transmission Weight", "Coat Weight", "Coat Roughness"):
        if key in b.inputs:
            if key == "Transmission Weight":
                b.inputs[key].default_value = transmission
            elif key == "Coat Weight":
                b.inputs[key].default_value = coat
            else:
                b.inputs[key].default_value = coat_roughness
    if alpha < 1.0:
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
        try:
            m.blend_method = 'BLEND'
        except Exception:
            pass
    m.diffuse_color = (*rgb, alpha)
    MATS[name] = m
    return m


def reset_scene():
    global COL
    bpy.ops.wm.read_factory_settings(use_empty=True)
    COL = bpy.context.scene.collection
    MATS.clear()


def link(ob):
    COL.objects.link(ob)
    return ob


def obj_from_bm(name, bm, mat, smooth=True, sharp_angle=38.0):
    me = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    link(ob)
    me.materials.append(mat)
    if smooth:
        smooth_mesh(ob, sharp_angle)
    return ob


def smooth_mesh(ob, sharp_angle=38.0):
    me = ob.data
    for p in me.polygons:
        p.use_smooth = True
    try:
        me.set_sharp_from_angle(angle=math.radians(sharp_angle))
    except Exception:
        pass


def apply_bevel(ob, width, segments=2, angle=45.0):
    if width <= 0:
        return
    m = ob.modifiers.new("Bevel", "BEVEL")
    m.width = width
    m.segments = segments
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle)
    m.harden_normals = False
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier=m.name)
    ob.select_set(False)


def finalize(ob, bevel=0.0, segments=2, angle=45.0, sharp=38.0):
    apply_bevel(ob, bevel, segments, angle)
    smooth_mesh(ob, sharp)
    return ob


def join(objs, name):
    objs = [o for o in objs if o is not None]
    if len(objs) == 1:
        objs[0].name = name
        objs[0].data.name = name
        return objs[0]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = name
    ob.data.name = name
    ob.select_set(False)
    return ob


def polar(r, a):
    return (r * math.cos(a), r * math.sin(a))


def ngon_pts(r, n, phase=0.0):
    return [polar(r, phase + i * TAU / n) for i in range(n)]


def rect_pts(hx, hy, cx=0.0, cy=0.0):
    return [(cx - hx, cy - hy), (cx + hx, cy - hy), (cx + hx, cy + hy), (cx - hx, cy + hy)]


def gear_pts(r_out, r_in, teeth, tooth_frac=0.55, phase=0.0):
    pts = []
    step = TAU / teeth
    for i in range(teeth):
        a = phase + i * step
        pts.append(polar(r_in, a))
        pts.append(polar(r_out, a + step * 0.13))
        pts.append(polar(r_out, a + step * (tooth_frac - 0.03)))
        pts.append(polar(r_in, a + step * (tooth_frac + 0.10)))
    return pts


def xform(ob, mat):
    ob.matrix_world = mat @ ob.matrix_world
    return ob


def rot_z(a):
    return Matrix.Rotation(a, 4, 'Z')


def trans(x, y, z):
    return Matrix.Translation((x, y, z))


def bm_prism(bm, pts, z0, z1, top_scale=1.0):
    bot = [bm.verts.new((x, y, z0)) for x, y in pts]
    top = [bm.verts.new((x * top_scale, y * top_scale, z1)) for x, y in pts]
    n = len(pts)
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([bot[i], bot[j], top[j], top[i]])


def prism(name, pts, z0, z1, mat, bevel=0.0, segments=2, top_scale=1.0,
          matrix=None, sharp=38.0, angle=45.0):
    bm = bmesh.new()
    bm_prism(bm, pts, z0, z1, top_scale)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = obj_from_bm(name, bm, mat, smooth=False)
    if matrix is not None:
        xform(ob, matrix)
    finalize(ob, bevel, segments, angle, sharp)
    return ob


def lathe(name, profile, mat, segments=72, closed=False, bevel=0.0,
          segments_bevel=2, matrix=None, sharp=38.0, angle=45.0):
    """Revolve a (r, z) profile around Z. If closed the profile is a closed loop
    (must not touch the axis). Otherwise r must be 0 at both ends."""
    bm = bmesh.new()
    rings = []
    for (r, z) in profile:
        if abs(r) < 1e-9:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(TAU * i / segments),
                                        r * math.sin(TAU * i / segments), z))
                          for i in range(segments)])
    pairs = [(i, i + 1) for i in range(len(rings) - 1)]
    if closed:
        pairs.append((len(rings) - 1, 0))
    for a, b in pairs:
        ra, rb = rings[a], rings[b]
        if len(ra) == 1 and len(rb) == 1:
            continue
        for i in range(segments):
            j = (i + 1) % segments
            if len(ra) == 1:
                bm.faces.new([ra[0], rb[i], rb[j]])
            elif len(rb) == 1:
                bm.faces.new([ra[i], ra[j], rb[0]])
            else:
                bm.faces.new([ra[i], ra[j], rb[j], rb[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = obj_from_bm(name, bm, mat, smooth=False)
    if matrix is not None:
        xform(ob, matrix)
    finalize(ob, bevel, segments_bevel, angle, sharp)
    return ob


def uv_sphere(name, radius, center_z, mat, segments=40, rings=24):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    for v in bm.verts:
        v.co.z += center_z
    return obj_from_bm(name, bm, mat, smooth=True, sharp_angle=80)


def ribbon_pts(r0, r1, th0, sweep, wfunc, steps=18, power=1.25, bend=0.0):
    cs = []
    for i in range(steps + 1):
        t = i / steps
        r = r0 + (r1 - r0) * t
        th = th0 + sweep * (t ** power)
        cs.append(Vector((r * math.cos(th), r * math.sin(th))))
    front, back = [], []
    for i in range(steps + 1):
        t = i / steps
        if i == 0:
            tan = cs[1] - cs[0]
        elif i == steps:
            tan = cs[-1] - cs[-2]
        else:
            tan = cs[i + 1] - cs[i - 1]
        tan.normalize()
        nrm = Vector((-tan.y, tan.x))
        w = wfunc(t)
        c = cs[i] + nrm * (bend * math.sin(PI * t))
        front.append(c + nrm * (w * 0.5))
        back.append(c - nrm * (w * 0.5))
    return [(p.x, p.y) for p in front] + [(p.x, p.y) for p in reversed(back)]


def ribbon_obj(name, r0, r1, th0, sweep, wfunc, z0, z1, mat, steps=18,
               power=1.25, bend=0.0, bevel=0.0007, segments=2,
               matrix=None, top_scale=1.0):
    pts = ribbon_pts(r0, r1, th0, sweep, wfunc, steps, power, bend)
    return prism(name, pts, z0, z1, mat, bevel, segments, top_scale=top_scale, matrix=matrix)


def annular_sector_pts(r_in, r_out, a0, a1, steps=10):
    outer = [polar(r_out, a0 + (a1 - a0) * i / steps) for i in range(steps + 1)]
    inner = [polar(r_in, a1 + (a0 - a1) * i / steps) for i in range(steps + 1)]
    return outer + inner


def face_sticker(name, r, z, mat, phase=PI / 6):
    """Hexagonal face-plate sticker with UVs mapped to its bounding hex."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    pts = ngon_pts(r, 6, phase)
    ext_x = r * math.cos(PI / 6)
    ext_y = r
    center = bm.verts.new((0.0, 0.0, z))
    ring = [bm.verts.new((x, y, z)) for x, y in pts]
    for i in range(6):
        j = (i + 1) % 6
        f = bm.faces.new([center, ring[i], ring[j]])
        for loop in f.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co.x / (2 * ext_x) + 0.5, co.y / (2 * ext_y) + 0.5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # make sure normal points +Z
    for f in bm.faces:
        if f.normal.z < 0:
            f.normal_flip()
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    link(ob)
    me.materials.append(mat)
    return ob


# ----------------------------------------------------------------------------
# STORM PEGASUS 105RF
# Reference: Storm Fusion Wheel (5 swept chrome wings), translucent blue Pegasus
# energy ring (8 swept petals), hexagonal blue face bolt, 105 track (blue flared
# hex block with two side lugs), RF tip (blue fluted carrier + red flat rubber).
# ----------------------------------------------------------------------------
def build_pegasus():
    reset_scene()
    M_METAL = make_mat("PegasusMetal", "#CDD2DA", metallic=1.0, roughness=0.235)
    M_METAL_D = make_mat("PegasusMetalDeep", "#AEB5C0", metallic=1.0, roughness=0.32)
    M_BLUE = make_mat("PegasusBluePlastic", "#1A4FB4", roughness=0.3, coat=0.35)
    M_RING = make_mat("PegasusEnergyRing", "#1480E6", roughness=0.07, transmission=0.55,
                      ior=1.46, coat=0.5)
    M_RUBBER = make_mat("PegasusRubber", "#C41C1B", roughness=0.74)
    M_FACE = make_mat("FaceSticker", "#E9EDF4", roughness=0.36)

    # ---- RF Performance Tip (z 0 .. 0.0124) --------------------------------
    tip_rubber = lathe("TipRubber", [
        (0.0, 0.0000), (0.0031, 0.0000), (0.0040, 0.0008),
        (0.0040, 0.0042), (0.0, 0.0042),
    ], M_RUBBER, segments=36, bevel=0.0003, segments_bevel=2)
    tip_gear = prism("tip_gear", gear_pts(0.0112, 0.0096, 16, 0.52), 0.0036, 0.0078,
                     M_BLUE, bevel=0.00055, segments=2)
    tip_cone = lathe("tip_cone", [
        (0.0, 0.0068), (0.0098, 0.0068), (0.0088, 0.0082),
        (0.0066, 0.0118), (0.0062, 0.0126), (0.0, 0.0126),
    ], M_BLUE, segments=40, bevel=0.0003)
    tip_ring = lathe("tip_ring", [
        (0.0064, 0.0104), (0.0082, 0.0104), (0.0082, 0.0120), (0.0064, 0.0120),
    ], M_BLUE, closed=True, segments=40, bevel=0.0003)
    tip_plastic = join([tip_gear, tip_cone, tip_ring], "PerformanceTipCarrier")

    # ---- 105 Spin Track (z 0.010 .. 0.0206) --------------------------------
    tr_lower = prism("tr_lower", ngon_pts(0.0086, 6, PI / 6), 0.0100, 0.0152,
                     M_BLUE, bevel=0.0008, top_scale=1.24)
    tr_upper = prism("tr_upper", ngon_pts(0.0124, 6, PI / 6), 0.0146, 0.0206,
                     M_BLUE, bevel=0.0013, top_scale=0.98)
    tr_lugs = []
    for sx in (-1, 1):
        tr_lugs.append(prism(f"tr_lug{sx}", rect_pts(0.0032, 0.0062, sx * 0.0150, 0.0),
                             0.0140, 0.0192, M_BLUE, bevel=0.0009))
    tr_ring = lathe("tr_ring", [
        (0.0072, 0.0198), (0.0116, 0.0198), (0.0116, 0.0212), (0.0072, 0.0212),
    ], M_BLUE, closed=True, segments=36, bevel=0.0005)
    spin_track = join([tr_lower, tr_upper, tr_ring] + tr_lugs, "SpinTrack")

    # ---- Storm Fusion Wheel (z 0.0195 .. 0.031) ----------------------------
    wheel_parts = []

    # outer swirl ring
    def outer_r(a):
        return 0.0242 + 0.0007 * math.cos(5 * a + 0.35)

    n = 90
    outer = [polar(outer_r(TAU * i / n), TAU * i / n) for i in range(n)]
    inner = [polar(0.0192, TAU * i / n) for i in range(n)]
    wheel_parts.append(prism("wheel_ring", outer + inner, 0.0212, 0.0262,
                             M_METAL, bevel=0.0007))

    # five main swept wings with raised spine ridges
    def wing_w(t):
        base = (1.0 - t) ** 0.42
        env = 0.42 + 0.58 * math.sin(PI * min(1.0, 0.26 + 0.74 * t * 1.08)) ** 0.6
        return 0.0086 * base * env

    for k in range(5):
        a0 = k * TAU / 5 + 0.28
        wheel_parts.append(ribbon_obj(
            "wing", 0.0126, 0.0257, a0, 1.06, wing_w, 0.0240, 0.0289,
            M_METAL, steps=20, power=1.32, bend=0.0007, bevel=0.0008, segments=2))
        wheel_parts.append(ribbon_obj(
            "wing_spine", 0.0122, 0.0228, a0 - 0.10, 0.92,
            lambda t, w=wing_w: w(t) * 0.40, 0.0284, 0.0299,
            M_METAL, steps=16, power=1.28, bend=0.0005, bevel=0.0006, segments=2))
        wheel_parts.append(ribbon_obj(
            "under_claw", 0.0165, 0.0252, a0 + 0.10, 0.36,
            lambda t: 0.0042 * math.sin(PI * (0.12 + 0.80 * t)) ** 0.7,
            0.0198, 0.0216, M_METAL_D, steps=10, power=1.0,
            bevel=0.0005, segments=2))

    # three hub spokes, underside ribs
    for k in range(3):
        a = k * TAU / 3
        wheel_parts.append(prism(
            "spoke", rect_pts(0.0066, 0.0025), 0.0214, 0.0260, M_METAL,
            bevel=0.0008, matrix=rot_z(a) @ trans(0.0134, 0, 0)))
    for k in range(5):
        a = k * TAU / 5 + 0.28 + TAU / 10
        wheel_parts.append(ribbon_obj(
            "base_ridge", 0.0140, 0.0208, a, 0.58,
            lambda t: 0.0022 * math.sin(PI * (0.15 + 0.75 * t)) ** 0.7,
            0.0260, 0.0272, M_METAL, steps=12, power=1.2,
            bevel=0.00045, segments=2))

    hub = lathe("hub_collar", [
        (0.0093, 0.0212), (0.0132, 0.0212), (0.0132, 0.0292),
        (0.0124, 0.0310), (0.0100, 0.0310), (0.0093, 0.0300),
    ], M_METAL, closed=True, segments=60, bevel=0.00045)
    wheel_parts.append(hub)
    fusion_wheel = join(wheel_parts, "FusionWheel")

    # ---- Pegasus Energy Ring (translucent, 8 swept petals) -----------------
    ring_parts = []
    ring_parts.append(lathe("ring_core", [
        (0.0109, 0.0280), (0.0149, 0.0280), (0.0159, 0.0290),
        (0.0159, 0.0333), (0.0150, 0.0344), (0.0117, 0.0344), (0.0109, 0.0335),
    ], M_RING, closed=True, segments=72, bevel=0.00035))

    def petal_w(t):
        env = math.sin(PI * (0.14 + 0.74 * t)) ** 0.62
        return 0.0088 * env * (1.0 - 0.58 * t ** 5)

    for k in range(8):
        a0 = k * TAU / 8 + 0.16
        ring_parts.append(ribbon_obj(
            "petal", 0.0138, 0.0220, a0, 0.60, petal_w, 0.0288, 0.0344,
            M_RING, steps=16, power=1.0, bend=0.0004, bevel=0.00115, segments=2))
        # embossed chevron marks on each petal (two short bars forming a V)
        for s in (-1, 1):
            ang = a0 + 0.60 * 0.58 + s * 0.095
            ring_parts.append(prism(
                "petal_emboss", rect_pts(0.0022, 0.0007), 0.0338, 0.0349, M_RING,
                bevel=0.00035, matrix=rot_z(ang) @ trans(0.0176, 0, 0) @ rot_z(s * 0.55)))
    energy_ring = join(ring_parts, "EnergyRing")

    # ---- Face Bolt + sticker ------------------------------------------------
    face_bolt = prism("FaceBolt", ngon_pts(0.0089, 6, PI / 6), 0.0288, 0.0384,
                      M_BLUE, bevel=0.0009, top_scale=0.97)
    face_top = face_sticker("FaceSticker", 0.0079, 0.03848, M_FACE)

    # ---- Root + export ------------------------------------------------------
    export_scene("storm_pegasus", [
        ("FusionWheel", fusion_wheel), ("EnergyRing", energy_ring),
        ("SpinTrack", spin_track), ("PerformanceTip", tip_plastic),
        ("TipRubber", tip_rubber), ("FaceBolt", face_bolt),
        ("FaceSticker", face_top),
    ])


# ----------------------------------------------------------------------------
# ROCK LEONE 145WB
# Reference: Rock Fusion Wheel (thick chrome gear-like rim, 12 block lugs,
# 3 knurled arcs alternating with 3 groups of 4 radial slot bars, 3 spokes),
# translucent emerald Leone energy ring (8 block pads + outer teeth + gold
# accents), white face bolt, tall white 145 track, white Wide Ball tip.
# ----------------------------------------------------------------------------
def build_leone():
    reset_scene()
    M_METAL = make_mat("LeoneMetal", "#C9CDD1", metallic=1.0, roughness=0.27)
    M_METAL_D = make_mat("LeoneMetalDeep", "#A7ACB1", metallic=1.0, roughness=0.36)
    M_WHITE = make_mat("LeoneWhitePlastic", "#E7E8E4", roughness=0.31, coat=0.28)
    M_TIP = make_mat("LeoneTipPlastic", "#C6CBCB", roughness=0.44, coat=0.15)
    M_RING = make_mat("LeoneEnergyRing", "#0F9A88", roughness=0.065, transmission=0.58,
                      ior=1.46, coat=0.5)
    M_GOLD = make_mat("LeoneGoldAccent", "#D7A21E", metallic=0.55, roughness=0.34)
    M_FACE = make_mat("FaceSticker", "#EEF0EC", roughness=0.36)

    # ---- WB Performance Tip (z 0 .. 0.013) ---------------------------------
    ball = uv_sphere("TipBall", 0.0062, 0.0062, M_TIP, segments=40, rings=24)
    tip_crown = prism("tip_crown", gear_pts(0.0121, 0.0105, 16, 0.52), 0.0028, 0.0062,
                      M_TIP, bevel=0.00085, segments=2)
    tip_cone = lathe("tip_cone", [
        (0.0, 0.0052), (0.0098, 0.0052), (0.0088, 0.0072),
        (0.0067, 0.0124), (0.0064, 0.0132), (0.0, 0.0132),
    ], M_TIP, segments=40, bevel=0.0003)
    tip_ring = lathe("tip_ring", [
        (0.0066, 0.0110), (0.0086, 0.0110), (0.0086, 0.0126), (0.0066, 0.0126),
    ], M_TIP, closed=True, segments=40, bevel=0.0003)
    perf_tip = join([ball, tip_crown, tip_cone, tip_ring], "PerformanceTip")

    # ---- 145 Spin Track (z 0.012 .. 0.0262) --------------------------------
    tr_gear = prism("tr_gear", gear_pts(0.0089, 0.0077, 12, 0.52), 0.0120, 0.0152,
                    M_WHITE, bevel=0.0005)
    tr1 = prism("tr1", ngon_pts(0.0094, 6, PI / 6), 0.0144, 0.0172, M_WHITE,
                bevel=0.0007, top_scale=1.08)
    tr2 = prism("tr2", ngon_pts(0.0104, 6, PI / 6), 0.0168, 0.0202, M_WHITE,
                bevel=0.0007, top_scale=1.10)
    tr3 = prism("tr3", ngon_pts(0.0116, 6, PI / 6), 0.0198, 0.0232, M_WHITE,
                bevel=0.0008, top_scale=1.06)
    tr_top = prism("tr_top", ngon_pts(0.0136, 6, PI / 6), 0.0228, 0.0262, M_WHITE,
                   bevel=0.0012, top_scale=0.98)
    lugs = []
    for sx in (-1, 1):
        lugs.append(prism(f"tr_lug{sx}", rect_pts(0.0034, 0.0066, sx * 0.0157, 0.0),
                          0.0226, 0.0266, M_WHITE, bevel=0.0009))
    spin_track = join([tr_gear, tr1, tr2, tr3, tr_top] + lugs, "SpinTrack")

    # ---- Rock Fusion Wheel (z 0.0258 .. 0.0368) ----------------------------
    wheel_parts = []
    wheel_parts.append(prism("core", ngon_pts(0.0218, 64), 0.0262, 0.0338,
                             M_METAL, bevel=0.0008, sharp=30))

    # 12 blocky trapezoid lugs around the rim (signature gear silhouette)
    for k in range(12):
        a = k * TAU / 12 + TAU / 24
        half_in = math.radians(10.0)
        half_out = math.radians(6.3)
        pts = [polar(0.0208, -half_in), polar(0.0252, -half_out),
               polar(0.0252, half_out), polar(0.0208, half_in)]
        wheel_parts.append(prism("lug", pts, 0.0257, 0.0349, M_METAL,
                                 bevel=0.00095, segments=2, matrix=rot_z(a)))

    # raised top rim band
    wheel_parts.append(lathe("top_band", [
        (0.0172, 0.0327), (0.0238, 0.0327), (0.0238, 0.0336),
        (0.0232, 0.0343), (0.0178, 0.0343), (0.0172, 0.0337),
    ], M_METAL, closed=True, segments=84, bevel=0.00035))

    # 3 knurled arcs (pyramid studs) alternating with 3 arc groups of 4 slot bars
    knurl_centers = [math.radians(30), math.radians(150), math.radians(270)]
    slot_centers = [math.radians(90), math.radians(210), math.radians(330)]

    bm = bmesh.new()
    for c in knurl_centers:
        half = math.radians(19.0)
        rows = [0.0187, 0.0204, 0.0221]
        cols = 7
        for ri, r in enumerate(rows):
            for ci in range(cols):
                ang = c - half + (2 * half) * (ci + (0.5 if ri % 2 else 0.0)) / (cols - (0.0 if ri % 2 else 1.0))
                if abs(ang - c) > half:
                    continue
                da = 0.00085 / r
                dr = 0.00062
                b = [bm.verts.new((*(polar(r - dr, ang - da)), 0.0342)),
                     bm.verts.new((*(polar(r + dr, ang - da)), 0.0342)),
                     bm.verts.new((*(polar(r + dr, ang + da)), 0.0342)),
                     bm.verts.new((*(polar(r - dr, ang + da)), 0.0342))]
                apex = bm.verts.new((*(polar(r, ang)), 0.03498))
                for i in range(4):
                    bm.faces.new([b[i], b[(i + 1) % 4], apex])
    knurls = obj_from_bm("knurls", bm, M_METAL, smooth=False, sharp_angle=20)
    smooth_mesh(knurls, 20)
    wheel_parts.append(knurls)

    for c in slot_centers:
        for off in (-13.2, -4.4, 4.4, 13.2):
            ang = c + math.radians(off)
            wheel_parts.append(prism(
                "slot_bar", rect_pts(0.0025, 0.00072), 0.0339, 0.03495, M_METAL,
                bevel=0.0005, matrix=rot_z(ang) @ trans(0.0210, 0, 0)))

    # hub collar + three spokes
    wheel_parts.append(lathe("hub_collar", [
        (0.0093, 0.0266), (0.0134, 0.0266), (0.0134, 0.0352),
        (0.0126, 0.0368), (0.0100, 0.0368), (0.0093, 0.0356),
    ], M_METAL, closed=True, segments=54, bevel=0.00045))
    for k in range(3):
        a = math.radians(60 + k * 120)
        wheel_parts.append(prism(
            "spoke", rect_pts(0.0040, 0.00235), 0.0314, 0.0350, M_METAL,
            bevel=0.0008, matrix=rot_z(a) @ trans(0.0148, 0, 0)))

    # underside grip ribs
    for k in range(6):
        a = math.radians(k * 60 + 30)
        wheel_parts.append(prism(
            "under_rib", rect_pts(0.0038, 0.0012), 0.0252, 0.0265, M_METAL_D,
            bevel=0.0004, matrix=rot_z(a) @ trans(0.0185, 0, 0)))

    fusion_wheel = join(wheel_parts, "FusionWheel")

    # ---- Leone Energy Ring (translucent emerald, 8 pads + outer teeth) -------
    ring_parts = []
    ring_parts.append(lathe("ring_core", [
        (0.0112, 0.0344), (0.0174, 0.0344), (0.0179, 0.0352),
        (0.0179, 0.0390), (0.0168, 0.0408), (0.0132, 0.0408),
        (0.0119, 0.0395), (0.0112, 0.0388),
    ], M_RING, closed=True, segments=84, bevel=0.0004))
    ring_parts.append(lathe("inner_lip", [
        (0.0109, 0.0380), (0.0134, 0.0380), (0.0134, 0.0406),
        (0.0128, 0.0414), (0.0115, 0.0414), (0.0109, 0.0406),
    ], M_RING, closed=True, segments=60, bevel=0.0004))

    # 8 raised crown pads
    for k in range(8):
        a = k * TAU / 8 + TAU / 16
        ring_parts.append(prism(
            "pad", rect_pts(0.0023, 0.0049), 0.0376, 0.0417, M_RING,
            bevel=0.0011, segments=2, matrix=rot_z(a) @ trans(0.0173, 0, 0)))
    # 2 outer teeth per gap between pads
    for k in range(8):
        gap_c = k * TAU / 8
        for s in (-1, 1):
            a = gap_c + s * math.radians(4.0)
            ring_parts.append(prism(
                "tooth", rect_pts(0.0017, 0.0011), 0.0350, 0.0392, M_RING,
                bevel=0.00045, matrix=rot_z(a) @ trans(0.0188, 0, 0)))
    energy_ring = join(ring_parts, "EnergyRing")

    # gold accent arcs (visible through / on the translucent ring)
    accents = []
    for deg in (45, 165, 285):
        a = math.radians(deg)
        pts = annular_sector_pts(0.0136, 0.0164, a - math.radians(15), a + math.radians(15), 8)
        accents.append(prism("gold_accent", pts, 0.0408, 0.04115, M_GOLD, bevel=0.00018))
    accents_obj = join(accents, "Accents")

    # ---- Face Bolt + sticker ------------------------------------------------
    face_bolt = prism("FaceBolt", ngon_pts(0.0089, 6, PI / 6), 0.0370, 0.0442,
                      M_WHITE, bevel=0.00095, top_scale=0.97)
    face_top = face_sticker("FaceSticker", 0.0079, 0.04428, M_FACE)

    export_scene("rock_leone", [
        ("FusionWheel", fusion_wheel), ("EnergyRing", energy_ring),
        ("Accents", accents_obj), ("SpinTrack", spin_track),
        ("PerformanceTip", perf_tip), ("FaceBolt", face_bolt),
        ("FaceSticker", face_top),
    ])


# ----------------------------------------------------------------------------
# Scene assembly & export
# ----------------------------------------------------------------------------
def export_scene(slug, parts):
    root = bpy.data.objects.new("BeybladeRoot", None)
    link(root)
    objs = [root]
    for name, ob in parts:
        ob.name = name
        ob.data.name = name
        ob.parent = root
        objs.append(ob)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = root

    # report stats
    tris = 0
    for _, ob in parts:
        ob.data.calc_loop_triangles()
        tris += len(ob.data.loop_triangles)
    print(f"[build] {slug}: {len(parts)} components, {tris} triangles")

    path = os.path.join(OUT_DIR, slug + ".glb")
    kwargs = dict(
        filepath=path, export_format='GLB', use_selection=True,
        export_apply=True, export_yup=True, export_materials='EXPORT',
        export_cameras=False, export_lights=False, export_animations=False,
        export_extras=False,
    )
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError as e:
        print("[build] retrying export with minimal args:", e)
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True)
    size = os.path.getsize(path)
    print(f"[build] wrote {path} ({size/1024:.1f} KB)")


def main():
    build_pegasus()
    build_leone()
    print("[build] done")


if __name__ == "__main__":
    main()
