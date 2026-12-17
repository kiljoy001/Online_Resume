import os
import math
import struct
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

OUT_DIR = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
os.makedirs(OUT_DIR, exist_ok=True)

# Material IDs matching webgpu3d.js
MAT_WOOD = 3
MAT_IRON = 6
MAT_FLAME = 12
MAT_PORTAL = 13
MAT_TRIM = 14
MAT_ORGANIC = 15

# Animation tags
ANIM_STATIC = 0
ANIM_BREATHE = 1
ANIM_WING_L = 2
ANIM_WING_R = 3
ANIM_SLITHER = 4
ANIM_FLOAT = 5


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_part(parts, obj, color, mat_id=MAT_ORGANIC, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=1.0, subsurf=0, smooth=False, bone=None):
    if bone is not None:
        obj["bone"] = int(bone)
    bpy.context.view_layer.objects.active = obj
    for poly in obj.data.polygons:
        poly.use_smooth = bool(smooth)
    parts.append((obj, color, float(mat_id), float(emissive), float(anim_tag), float(anim_amp)))
    return obj


def make_ellipsoid(parts, loc, scale, rot=(0, 0, 0), segs=28, rings=20,
                   color=(0.5, 0.4, 0.3), mat_id=MAT_ORGANIC, emissive=0.0,
                   anim_tag=ANIM_BREATHE, anim_amp=1.0, subsurf=0, bone=None):
    # Real smooth UV sphere. Radius 0.91 keeps the old 1.82-unit extent, so
    # part positions and game height scaling stay as authored.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=max(8, segs), ring_count=max(6, rings), radius=0.91, location=loc)
    obj = bpy.context.view_layer.objects.active
    obj.scale = scale
    obj.rotation_euler = rot
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0, smooth=True, bone=bone)


def make_cone(parts, loc, r1, r2, depth, rot=(0, 0, 0), verts=24,
              color=(0.5, 0.4, 0.3), mat_id=MAT_ORGANIC, emissive=0.0,
              anim_tag=ANIM_BREATHE, anim_amp=1.0, subsurf=0, smooth=False):
    bpy.ops.mesh.primitive_cone_add(vertices=max(6, verts), radius1=r1, radius2=r2, depth=depth, location=loc)
    obj = bpy.context.view_layer.objects.active
    obj.rotation_euler = rot
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0, smooth=smooth)


def make_limb(parts, p0, p1, r0, r1, verts=20, color=(0.5, 0.4, 0.3),
              mat_id=MAT_ORGANIC, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=1.0, smooth=True, bone=None):
    v0 = Vector(p0)
    v1 = Vector(p1)
    dv = v1 - v0
    length = dv.length
    if length < 1e-4:
        return None
    mid = (v0 + v1) * 0.5
    q = Vector((0, 0, 1)).rotation_difference(dv.normalized())
    bpy.ops.mesh.primitive_cone_add(vertices=max(8, verts), radius1=r0, radius2=r1, depth=length, location=mid)
    obj = bpy.context.view_layer.objects.active
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = q
    add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0, smooth=smooth, bone=bone)
    # Ball joints at both ends: butt-jointed cones crack open at hips,
    # knees and ankles. A sphere slightly wider than the limb bridges the
    # joint and reads as shoulder, thigh or knuckle mass.
    # Long thin shafts (spears, staffs) get no joint balls: their end
    # balls would be bone-classified as legs and fly off during a walk.
    if min(r0, r1) >= 0.03 and length <= 1.4:
        dvn = dv.normalized()
        for p, r, is_end in ((v0, r0, False), (v1, r1, True)):
            s = (r * 1.18) / 0.91
            c = p - dvn * (r * 0.35) if is_end else p
            # End joints are squashed and pulled up the limb, so an ankle
            # ball never pushes a boot or paw off the ground.
            sz = s * (0.78 if is_end else 1.0)
            make_ellipsoid(parts, (c.x, c.y, c.z), (s, s, sz), color=color,
                           mat_id=mat_id, emissive=emissive, anim_tag=anim_tag, anim_amp=anim_amp, bone=bone)
    return obj


def make_box(parts, loc, scale, rot=(0, 0, 0), bevel=0.08,
             color=(0.5, 0.5, 0.5), mat_id=MAT_IRON, emissive=0.0,
             anim_tag=ANIM_BREATHE, anim_amp=1.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.view_layer.objects.active
    obj.scale = scale
    obj.rotation_euler = rot
    if bevel > 0:
        mod = obj.modifiers.new(name="Bevel", type="BEVEL")
        # Bevel must never exceed the thinnest side, or small parts collapse.
        mod.width = min(bevel, 0.30 * min(abs(s) for s in scale))
        mod.segments = 2
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0)


def make_curved_tube(parts, points, radii, segs=12, color=(0.5, 0.4, 0.3),
                     mat_id=MAT_ORGANIC, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=1.0):
    mesh = bpy.data.meshes.new("Tube")
    obj = bpy.data.objects.new("Tube", mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    rings = []
    n = len(points)
    for i, (pt, rad) in enumerate(zip(points, radii)):
        p = Vector(pt)
        if i == 0:
            tang = (Vector(points[1]) - p).normalized()
        elif i == n - 1:
            tang = (p - Vector(points[n - 2])).normalized()
        else:
            tang = (Vector(points[i + 1]) - Vector(points[i - 1])).normalized()
        up = Vector((0, 0, 1)) if abs(tang.z) < 0.9 else Vector((1, 0, 0))
        side = tang.cross(up).normalized()
        up2 = side.cross(tang).normalized()
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            v = p + (side * math.cos(a) + up2 * math.sin(a)) * rad
            ring.append(bm.verts.new(v))
        rings.append(ring)
    for i in range(n - 1):
        rA, rB = rings[i], rings[i + 1]
        for s in range(segs):
            s1 = (s + 1) % segs
            bm.faces.new((rA[s], rA[s1], rB[s1], rB[s]))
    # Cap ends
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 1, smooth=True)


def make_hand(parts, center, sx, color, mat_id=MAT_ORGANIC, anim_tag=ANIM_BREATHE):
    # Palm plus four finger capsules and an opposed thumb (front is -Y).
    fb = 10 if sx < 0 else 11  # Forearm_L / Forearm_R
    cx, cy, cz = center
    make_ellipsoid(parts, center, (0.070, 0.055, 0.085), segs=14, rings=10, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)
    for i in range(4):
        fx = cx + (i - 1.5) * 0.032
        make_limb(parts, (fx, cy - 0.045, cz - 0.01), (fx, cy - 0.085, cz - 0.115), 0.015, 0.011, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)
    # Thumb on the inner (midline) side: palms face forward, so a thumb on
    # the outer side makes the hand a mirror image of a real hand.
    make_limb(parts, (cx - sx * 0.060, cy - 0.010, cz - 0.010), (cx - sx * 0.105, cy - 0.070, cz - 0.070), 0.016, 0.012, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)



def make_grip(parts, shaft_x, shaft_y, z, sx, color, mat_id=MAT_ORGANIC, anim_tag=ANIM_BREATHE):
    # Hand gripping a vertical shaft: palm cupped on the body side, four
    # fingers curled around the shaft from front to back, thumb along it.
    fb = 10 if sx < 0 else 11
    make_ellipsoid(parts, (shaft_x - sx * 0.045, shaft_y, z), (0.055, 0.060, 0.075), segs=14, rings=10, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)
    for i in range(4):
        fz = z + (i - 1.5) * 0.028
        make_limb(parts, (shaft_x - sx * 0.010, shaft_y - 0.048, fz), (shaft_x + sx * 0.048, shaft_y - 0.030, fz), 0.013, 0.011, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)
        make_limb(parts, (shaft_x + sx * 0.048, shaft_y - 0.030, fz), (shaft_x + sx * 0.036, shaft_y + 0.034, fz), 0.011, 0.009, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)
    make_limb(parts, (shaft_x - sx * 0.030, shaft_y - 0.040, z - 0.055), (shaft_x - sx * 0.012, shaft_y - 0.052, z + 0.045), 0.013, 0.011, color=color, mat_id=mat_id, anim_tag=anim_tag, bone=fb)

def make_toes(parts, foot_x, color, mat_id=MAT_ORGANIC):
    # Four toe capsules across the front of a boot (front is -Y).
    sb = 8 if foot_x < 0 else 9  # Shin_L / Shin_R: toes follow the shin
    for i, dx in enumerate((-0.055, -0.019, 0.019, 0.055)):
        r = 0.030 if i in (1, 2) else 0.025
        make_ellipsoid(parts, (foot_x + dx, -0.155, 0.038), (r, r * 1.3, 0.032), segs=12, rings=8, color=color, mat_id=mat_id, anim_tag=ANIM_STATIC, bone=sb)


def make_wing(parts, sx, root, span=0.78, chord=0.30, ztilt=0.16,
              color=(0.2, 0.2, 0.2), color2=None, anim_tag=ANIM_BREATHE):
    # Layered wing: broad rounded main plane, a shorter covert layer, and
    # three tapered flight feathers at the trailing tip. Thin in Z (up),
    # wide in Y (chord) -- the old slabs had those two axes swapped.
    color2 = color2 or color
    rx, ry, rz = root
    make_ellipsoid(parts, (rx + sx * span * 0.48, ry + 0.02, rz), (span * 0.52, chord, 0.038),
                   (0.06, sx * -0.10, sx * ztilt), color=color, anim_tag=anim_tag)
    make_ellipsoid(parts, (rx + sx * span * 0.34, ry - 0.03, rz + 0.025), (span * 0.36, chord * 0.72, 0.034),
                   (0.06, sx * -0.08, sx * ztilt), color=color2, anim_tag=anim_tag)
    for i in range(3):
        t = i / 2.0
        make_ellipsoid(parts, (rx + sx * (span * (0.78 + 0.16 * t)), ry + 0.10 + 0.07 * i, rz - 0.012 - 0.014 * i),
                       (span * 0.20, chord * 0.34, 0.026), (0.05, sx * -0.12, sx * (ztilt + 0.10 + 0.08 * i)),
                       color=color, anim_tag=anim_tag)


def create_monster_armature(name, max_h):
    """Create a real 12-bone Blender Armature (adds Shin and Forearm bones so knees and elbows can bend)."""
    arm = bpy.data.armatures.new(f"{name}_Armature")
    arm_obj = bpy.data.objects.new(f"{name}_Rig", arm)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.edit_bones
    h = max(0.8, max_h)
    specs = [
        ("Pelvis", (0.0, 0.0, h * 0.42), (0.0, 0.0, h * 0.54), None),
        ("Spine",  (0.0, 0.0, h * 0.54), (0.0, 0.0, h * 0.76), "Pelvis"),
        ("Head",   (0.0, 0.0, h * 0.76), (0.0, -0.18, h * 0.96), "Spine"),
        ("Arm_L",  (-0.26, 0.0, h * 0.70), (-0.52, -0.15, h * 0.44), "Spine"),
        ("Arm_R",  (0.26, 0.0, h * 0.70),  (0.52, -0.15, h * 0.44),  "Spine"),
        ("Leg_L",  (-0.18, 0.0, h * 0.42), (-0.19, 0.0, h * 0.22),  "Pelvis"),
        ("Leg_R",  (0.18, 0.0, h * 0.42),  (0.19, 0.0, h * 0.22),   "Pelvis"),
        ("Tail",   (0.0, 0.25, h * 0.45),  (0.0, 0.75, h * 0.35),    "Pelvis"),
        ("Shin_L", (-0.19, 0.0, h * 0.22), (-0.20, 0.0, 0.02),      "Leg_L"),
        ("Shin_R", (0.19, 0.0, h * 0.22),  (0.20, 0.0, 0.02),       "Leg_R"),
        ("Forearm_L", (-0.52, -0.15, h * 0.44), (-0.58, -0.22, h * 0.22), "Arm_L"),
        ("Forearm_R", (0.52, -0.15, h * 0.44),  (0.58, -0.22, h * 0.22),  "Arm_R"),
        ("Foot_L", (-0.20, 0.0, h * 0.045), (-0.20, -0.16, h * 0.012), "Shin_L"),
        ("Foot_R", (0.20, 0.0, h * 0.045),  (0.20, -0.16, h * 0.012),  "Shin_R"),
    ]
    bones = {}
    for bname, head, tail, parent in specs:
        b = eb.new(bname)
        b.head = head
        b.tail = tail
        if parent and parent in bones:
            b.parent = bones[parent]
        bones[bname] = b
    bpy.ops.object.mode_set(mode="OBJECT")
    # Bone segments in exported game space (x, y-up, z), aligned to BONE_ORDER.
    global BONE_SEGS
    segmap = {n: (hd, tl) for n, hd, tl, _p in specs}
    BONE_SEGS = []
    for n in BONE_ORDER:
        hd, tl = segmap[n]
        BONE_SEGS.append(((hd[0], hd[2], -hd[1]), (tl[0], tl[2], -tl[1])))
    return arm_obj


BONE_ORDER = ["Pelvis", "Spine", "Head", "Arm_L", "Arm_R", "Leg_L", "Leg_R", "Tail", "Shin_L", "Shin_R", "Forearm_L", "Forearm_R", "Foot_L", "Foot_R"]
CLIP_FPS = 24


def _pose(bones):
    # bones: {name: ((rx, ry, rz) degrees, (tx, ty, tz) local translation)}
    out = {}
    for name in BONE_ORDER:
        out[name] = bones.get(name, ((0, 0, 0), (0, 0, 0)))
    return out


# Gait learned from the Rocketbox walk clip (male skeleton,
# in-place extraction): 32 phases starting at left contact.
# Foot and pelvis values are in units of pelvis height;
# angles are degrees.  Source: Microsoft Rocketbox (MIT),
# converted by ch-bas/rocketbox-threejs.  Do not hand-edit.
RB_WALK = {
    'foreL': [14.8, 15.8, 16.7, 17.5, 18.5, 19.4, 20.9, 22.7, 24.6, 26.4, 28.0, 28.9, 28.7, 28.5, 28.2, 28.0, 27.8, 26.6, 25.6, 24.5, 23.3, 22.0, 21.0, 20.2, 19.2, 18.2, 17.2, 16.5, 16.1, 15.8, 15.5, 15.2],
    'foreR': [27.0, 26.8, 26.7, 26.5, 26.3, 26.1, 25.6, 24.8, 23.8, 22.8, 21.8, 21.0, 21.0, 20.9, 20.9, 20.8, 20.7, 19.0, 17.5, 16.1, 14.4, 12.7, 12.7, 13.3, 13.9, 14.4, 14.8, 15.7, 18.1, 20.5, 22.6, 24.6],
    'armL': [-21.4, -19.9, -18.6, -17.2, -15.6, -14.1, -12.7, -11.4, -9.7, -8.1, -6.5, -4.9, -2.7, -0.5, 1.4, 3.3, 5.5, 4.0, 2.8, 1.5, 0.1, -1.3, -3.3, -5.6, -8.2, -10.9, -13.2, -15.2, -16.5, -17.9, -19.0, -20.1],
    'armR': [2.7, 1.7, 0.7, -0.2, -1.3, -2.4, -4.5, -7.1, -10.1, -12.9, -15.3, -17.7, -20.3, -22.9, -25.2, -27.5, -30.1, -27.8, -25.8, -23.8, -21.4, -19.0, -16.1, -12.8, -9.0, -5.1, -1.8, 0.7, 1.1, 1.5, 1.9, 2.3],
    'footL_pitch': [14.3, 18.4, 21.9, 25.4, 29.5, 33.5, 34.7, 34.9, 35.2, 35.6, 35.8, 36.5, 38.3, 40.2, 41.8, 43.4, 45.2, 55.4, 64.3, 73.3, 83.5, 86.3, 89.1, 83.5, 75.0, 66.5, 59.1, 52.0, 44.1, 36.1, 29.1, 22.1],
    'footL_y': [-0.8334, -0.8463, -0.8555, -0.8627, -0.8685, -0.8717, -0.879, -0.8874, -0.8951, -0.9007, -0.9039, -0.904, -0.898, -0.8895, -0.8801, -0.8688, -0.8537, -0.8352, -0.8167, -0.7962, -0.7706, -0.743, -0.7546, -0.7757, -0.792, -0.7997, -0.7993, -0.8025, -0.8269, -0.8421, -0.8472, -0.8448],
    'footL_z': [0.3563, 0.315, 0.2782, 0.2411, 0.1984, 0.1556, 0.1226, 0.0907, 0.0535, 0.0157, -0.0177, -0.052, -0.0934, -0.1346, -0.1703, -0.2055, -0.2449, -0.2704, -0.2915, -0.3112, -0.3316, -0.3497, -0.3048, -0.234, -0.1511, -0.0674, 0.0054, 0.0702, 0.1279, 0.1891, 0.2438, 0.2976],
    'footR_pitch': [51.2, 58.8, 65.5, 72.2, 79.8, 87.5, 85.7, 80.3, 74.2, 68.1, 62.7, 56.6, 47.0, 37.2, 28.7, 20.2, 10.7, 15.8, 20.3, 24.9, 30.1, 35.3, 36.7, 36.7, 36.8, 36.9, 37.0, 37.7, 40.6, 43.4, 45.9, 48.3],
    'footR_y': [-0.8398, -0.8235, -0.8079, -0.7911, -0.7705, -0.7487, -0.7596, -0.7783, -0.793, -0.8003, -0.8006, -0.8055, -0.8313, -0.8466, -0.8509, -0.8465, -0.8314, -0.8437, -0.8529, -0.8607, -0.8679, -0.8731, -0.8806, -0.8881, -0.8944, -0.8981, -0.8992, -0.8973, -0.8897, -0.8796, -0.8689, -0.8563],
    'footR_z': [-0.2772, -0.2991, -0.3176, -0.3351, -0.3539, -0.3712, -0.3293, -0.2633, -0.1864, -0.1091, -0.0424, 0.0202, 0.0877, 0.1595, 0.2239, 0.2878, 0.3578, 0.3215, 0.2893, 0.2568, 0.2195, 0.1821, 0.1439, 0.103, 0.0555, 0.0075, -0.0346, -0.0757, -0.1195, -0.1628, -0.2, -0.2365],
    'pelvis_dy': [-0.0098, -0.0103, -0.0106, -0.011, -0.0115, -0.0119, -0.0077, -0.0017, 0.0053, 0.0122, 0.0182, 0.0216, 0.0154, 0.0093, 0.0039, -0.0014, -0.0076, -0.0088, -0.0099, -0.011, -0.0122, -0.0134, -0.0095, -0.0035, 0.0033, 0.0101, 0.0161, 0.0188, 0.0128, 0.0068, 0.0015, -0.0038],
    'thighL': [28.2, 27.1, 26.1, 25.1, 23.9, 22.8, 20.1, 16.7, 12.9, 9.0, 5.6, 2.9, 1.6, 0.3, -0.8, -2.0, -3.3, -2.5, -1.8, -1.1, -0.3, 0.5, 4.6, 10.2, 16.6, 23.0, 28.5, 32.2, 31.4, 30.5, 29.8, 29.0],
    'thighR': [-5.2, -4.7, -4.3, -4.0, -3.5, -3.1, 0.9, 6.4, 12.6, 18.8, 24.2, 28.2, 28.5, 28.8, 29.1, 29.4, 29.7, 28.2, 27.0, 25.7, 24.2, 22.7, 20.1, 16.9, 13.2, 9.5, 6.2, 3.5, 1.6, -0.2, -1.8, -3.4],
}
RB_WALK_DUR = 1.200

def rb_walk_sample(cyc, key):
    tab = RB_WALK[key]
    n = len(tab)
    x = (cyc % 1.0) * n
    i = int(x) % n
    f = x - int(x)
    return tab[i] * (1.0 - f) + tab[(i + 1) % n] * f

def clip_keys(archetype, clip, leggeom=None):
    """Blender-authored keyframes: (duration_seconds, [(time, pose), ...])."""
    S = math.sin
    if clip == "idle":
        dur = 2.4
        keys = []
        for i in range(9):
            t = i * dur / 8
            ph = t / dur * math.tau
            if archetype == "flyer":
                # A real beat, not a hinged swing: the flap is a
                # shaped stroke (sharper down than up), the wing
                # twists on its pitch axis lagging the flap, the
                # tips sweep fore and aft, and the body rises
                # after the downstroke, not with it.
                u = ph * 2
                flap = 30.0 * (S(u) - 0.22 * S(2 * u)) + 5.0
                twist = 13.0 * S(u - 1.0)
                sweep = 7.0 * S(u - 0.55)
                keys.append((t, _pose({
                    "Arm_L": ((twist, sweep, flap), (0, 0, 0)),
                    "Arm_R": ((twist, -sweep, -flap), (0, 0, 0)),
                    "Head": ((5 * S(ph), 8 * S(ph * 0.5), 0), (0, 0, 0)),
                    "Tail": ((8 * S(u - 0.9), 0, 0), (0, 0, 0)),
                    "Pelvis": ((3 * S(u - 1.15), 0, 0),
                               (0, 0.030 * S(u - 1.15), 0)),
                })))
            elif archetype == "quadruped":
                keys.append((t, _pose({
                    "Spine": ((2.2 * S(ph), 0, 0), (0, 0, 0)),
                    "Head": ((4 * S(ph + 0.5), 10 * S(ph * 0.5), 0), (0, 0, 0)),
                    "Tail": ((0, 14 * S(ph * 1.5), 4 * S(ph)), (0, 0, 0)),
                    "Pelvis": ((0, 0, 1.5 * S(ph)), (0.015 * S(ph), 0.008 * S(ph), 0)),
                    "Leg_L": ((1.5 * S(ph), 0, 0), (0, 0, 0)),
                    "Leg_R": ((-1.5 * S(ph), 0, 0), (0, 0, 0)),
                })))
            else:
                keys.append((t, _pose({
                    "Spine": ((2.4 * S(ph), 0, 1.2 * S(ph)), (0, 0, 0)),
                    "Head": ((3.5 * S(ph + 0.4), 11 * S(ph * 0.5 + 1.0), 0), (0, 0, 0)),
                    "Arm_L": ((4.5 * S(ph), 0, 2.5 * S(ph)), (0, 0, 0)),
                    "Arm_R": ((-4.5 * S(ph), 0, -2.5 * S(ph)), (0, 0, 0)),
                    "Tail": ((5 * S(ph - 0.7), 5 * S(ph * 0.5), 0), (0, 0, 0)),
                    "Pelvis": ((0, 0, 1.6 * S(ph)), (0.018 * S(ph), 0.010 * S(ph), 0)),
                })))
        return dur, keys
    if clip == "walk":
        # Planted-feet gait learned from the Rocketbox walk
        # clip: foot targets, pelvis dip and arm swing are
        # the measured motion curves (RB_WALK), and hip,
        # knee and foot angles are solved per frame with
        # two-bone IK from those foot targets, so the feet
        # cannot slide or peg-leg.  Phase 0 is left contact;
        # the right-side curves carry their own offset.
        C = math.cos
        HIP_H, L1, L2, ANK_H = leggeom or (0.50, 0.25, 0.245, 0.045)

        def leg_solve(ax, ay, hip_h, fw):
            dx, dy = ax, hip_h - ay
            d0 = max(0.05, math.hypot(dx, dy))
            d = min(d0, (L1 + L2) * 0.999)
            dx, dy = dx * d / d0, dy * d / d0
            beta = math.degrees(math.atan2(dx, dy))
            cosA = (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)
            off = math.degrees(math.acos(max(-1.0, min(1.0, cosA))))
            cosK = (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2)
            flex = 180.0 - math.degrees(math.acos(max(-1.0, min(1.0, cosK))))
            hip = -(beta + off)   # + hip euler swings the leg back
            knee = flex           # + knee folds the foot back
            foot = fw - hip - knee
            return hip, knee, foot

        def leg_from_table(cyc, side, hip_h):
            ax = rb_walk_sample(cyc, "foot" + side + "_z") * HIP_H
            ay = hip_h + rb_walk_sample(cyc, "foot" + side + "_y") * HIP_H
            ay = max(ANK_H * 0.7, ay)
            fw = (rb_walk_sample(cyc, "foot" + side + "_pitch") - 30.0) * 0.7
            fw = max(-20.0, min(45.0, fw))
            return leg_solve(ax, ay, hip_h, fw)

        dur = RB_WALK_DUR
        keys = []
        for i in range(33):
            t = i * dur / 32
            ph = t / dur * math.tau
            cyc = (t / dur) % 1.0
            peff = rb_walk_sample(cyc, "pelvis_dy") * 0.875 - 0.021
            hip_h = HIP_H + peff / 1.8
            hip_l, knee_l, foot_l = leg_from_table(cyc, "L", hip_h)
            hip_r, knee_r, foot_r = leg_from_table(cyc, "R", hip_h)
            keys.append((t, _pose({
                "Leg_L": ((hip_l, 0, 0), (0, 0, 0)),
                "Leg_R": ((hip_r, 0, 0), (0, 0, 0)),
                "Shin_L": ((knee_l, 0, 0), (0, 0, 0)),
                "Shin_R": ((knee_r, 0, 0), (0, 0, 0)),
                "Foot_L": ((foot_l, 0, 0), (0, 0, 0)),
                "Foot_R": ((foot_r, 0, 0), (0, 0, 0)),
                "Arm_L": ((-rb_walk_sample(cyc, "armL"), 0, 0), (0, 0, 0)),
                "Arm_R": ((-rb_walk_sample(cyc, "armR"), 0, 0), (0, 0, 0)),
                "Forearm_L": ((-rb_walk_sample(cyc, "foreL"), 0, 0), (0, 0, 0)),
                "Forearm_R": ((-rb_walk_sample(cyc, "foreR"), 0, 0), (0, 0, 0)),
                "Spine": ((3.5, -5 * S(ph), -1.8 * C(ph)), (0, 0, 0)),
                "Head": ((-4 - 1.5 * C(2 * ph), 2.5 * S(ph), 1.2 * C(ph)), (0, 0, 0)),
                "Tail": ((7 * S(ph - 0.55), 5 * S(ph - 0.3), 0), (0, 0, 0)),
                "Pelvis": ((1.5, 4.5 * S(ph), -4.5 * C(ph)),
                           (-0.022 * C(ph),
                            peff,
                            0.004 * S(2 * ph))),
            })))
        return dur, keys
    if clip == "attack":
        keys = [
            (0.00, _pose({})),
            (0.24, _pose({
                "Arm_R": ((-105, 0, -18), (0, 0, 0)),
                "Arm_L": ((18, 0, 10), (0, 0, 0)),
                "Spine": ((-9, -8, 0), (0, 0, 0)),
                "Head": ((-8, 0, 0), (0, 0, 0)),
                "Leg_L": ((-8, 0, 0), (0, 0, 0)),
                "Leg_R": ((10, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, -0.055, -0.03)),
            })),
            (0.44, _pose({
                "Arm_R": ((58, 0, 6), (0, 0, 0)),
                "Arm_L": ((-12, 0, -6), (0, 0, 0)),
                "Spine": ((15, 7, 0), (0, 0, 0)),
                "Head": ((10, 0, 0), (0, 0, 0)),
                "Leg_L": ((12, 0, 0), (0, 0, 0)),
                "Leg_R": ((-10, 0, 0), (0, 0, 0)),
                "Tail": ((-10, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, 0.01, 0.09)),
            })),
            (0.75, _pose({})),
        ]
        return 0.75, keys
    if clip == "thrust":
        # Spear, rapier and knives: a lunge and a point, not a swing.
        keys = [
            (0.00, _pose({})),
            (0.18, _pose({
                "Arm_R": ((-38, 0, -10), (0, 0, 0)),
                "Arm_L": ((24, 0, 8), (0, 0, 0)),
                "Spine": ((-6, -10, 0), (0, 0, 0)),
                "Leg_L": ((-14, 0, 0), (0, 0, 0)),
                "Leg_R": ((16, 0, 0), (0, 0, 0)),
                "Shin_R": ((18, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, -0.04, -0.02)),
            })),
            (0.34, _pose({
                "Arm_R": ((34, 0, 4), (0, 0, 0)),
                "Forearm_R": ((-6, 0, 0), (0, 0, 0)),
                "Arm_L": ((-16, 0, -8), (0, 0, 0)),
                "Spine": ((14, 10, 0), (0, 0, 0)),
                "Head": ((8, 0, 0), (0, 0, 0)),
                "Leg_L": ((18, 0, 0), (0, 0, 0)),
                "Leg_R": ((-8, 0, 0), (0, 0, 0)),
                "Shin_L": ((10, 0, 0), (0, 0, 0)),
                "Tail": ((-8, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, -0.01, 0.14)),
            })),
            (0.60, _pose({})),
        ]
        return 0.60, keys
    if clip == "smash":
        # Axe and maul: everything goes up, then everything comes down.
        keys = [
            (0.00, _pose({})),
            (0.30, _pose({
                "Arm_R": ((-165, 0, -12), (0, 0, 0)),
                "Arm_L": ((-40, 0, 10), (0, 0, 0)),
                "Spine": ((-16, -6, 0), (0, 0, 0)),
                "Head": ((-14, 0, 0), (0, 0, 0)),
                "Leg_L": ((-6, 0, 0), (0, 0, 0)),
                "Leg_R": ((8, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, 0.02, -0.02)),
            })),
            (0.50, _pose({
                "Arm_R": ((68, 0, 8), (0, 0, 0)),
                "Arm_L": ((20, 0, -6), (0, 0, 0)),
                "Spine": ((22, 6, 0), (0, 0, 0)),
                "Head": ((14, 0, 0), (0, 0, 0)),
                "Leg_L": ((10, 0, 0), (0, 0, 0)),
                "Leg_R": ((-6, 0, 0), (0, 0, 0)),
                "Shin_L": ((14, 0, 0), (0, 0, 0)),
                "Shin_R": ((14, 0, 0), (0, 0, 0)),
                "Tail": ((-12, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, -0.085, 0.05)),
            })),
            (0.80, _pose({})),
        ]
        return 0.80, keys
    if clip == "shoot":
        # Bow: left arm aims, right hand draws and lets go.
        keys = [
            (0.00, _pose({})),
            (0.28, _pose({
                "Arm_L": ((-82, 0, -6), (0, 0, 0)),
                "Arm_R": ((-30, 0, 42), (0, 0, 0)),
                "Forearm_R": ((-68, 0, 0), (0, 0, 0)),
                "Spine": ((0, -16, 0), (0, 0, 0)),
                "Head": ((0, -14, 0), (0, 0, 0)),
                "Leg_L": ((-10, 0, 0), (0, 0, 0)),
                "Leg_R": ((12, 0, 0), (0, 0, 0)),
            })),
            (0.42, _pose({
                "Arm_L": ((-84, 0, -6), (0, 0, 0)),
                "Arm_R": ((12, 0, 10), (0, 0, 0)),
                "Forearm_R": ((-4, 0, 0), (0, 0, 0)),
                "Spine": ((2, -12, 0), (0, 0, 0)),
                "Head": ((0, -12, 0), (0, 0, 0)),
            })),
            (0.68, _pose({})),
        ]
        return 0.68, keys
    if clip == "cast":
        # Staff, wand and voice: the art goes up and out.
        keys = [
            (0.00, _pose({})),
            (0.26, _pose({
                "Arm_R": ((-148, 0, -14), (0, 0, 0)),
                "Forearm_R": ((-24, 0, 0), (0, 0, 0)),
                "Arm_L": ((14, 0, 10), (0, 0, 0)),
                "Spine": ((-10, -6, 0), (0, 0, 0)),
                "Head": ((-14, 0, 0), (0, 0, 0)),
                "Tail": ((8, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, 0.015, -0.02)),
            })),
            (0.46, _pose({
                "Arm_R": ((-96, 0, -6), (0, 0, 0)),
                "Forearm_R": ((-10, 0, 0), (0, 0, 0)),
                "Spine": ((8, 5, 0), (0, 0, 0)),
                "Head": ((-4, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, -0.01, 0.06)),
            })),
            (0.72, _pose({})),
        ]
        return 0.72, keys
    if clip == "hit":
        keys = [
            (0.00, _pose({})),
            (0.13, _pose({
                "Spine": ((-16, 0, 4), (0, 0, 0)),
                "Head": ((-20, 6, 0), (0, 0, 0)),
                "Arm_L": ((-24, 0, -14), (0, 0, 0)),
                "Arm_R": ((-24, 0, 14), (0, 0, 0)),
                "Tail": ((12, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, 0.005, -0.075)),
            })),
            (0.50, _pose({})),
        ]
        return 0.50, keys
    return 1.0, [(0.0, _pose({}))]


ARCHETYPE = {
    "rat": "quadruped", "hound": "quadruped",
    "crow": "flyer", "moth": "flyer",
    "eel": "eel",
    "pilgrim": "humanoid", "sentinel": "humanoid", "warden": "humanoid",
}


def author_clips(arm_obj, archetype):
    """Author real Blender Actions on the armature and sample bone deltas.

    Returns {clip: (duration, frames)} where each frame holds 8 bones x
    (quat wxyz, translation xyz) in game space (x, y-up, z).
    """
    scene = bpy.context.scene
    scene.render.fps = CLIP_FPS
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    rest = {n: arm_obj.data.bones[n].matrix_local.copy() for n in BONE_ORDER if n in arm_obj.data.bones}
    conv = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
    # Leg geometry from the exported bone segments (game
    # space, y-up): measuring armature-local bones instead
    # solved the IK for a hip near the ground and the walk
    # came out as a deep squat.
    leggeom = None
    try:
        _g = min(p[1] for _s in BONE_SEGS for p in _s) - 0.05
        _top = BONE_SEGS[2][1][1] - _g
        if _top > 0.1:
            leggeom = ((BONE_SEGS[5][0][1] - _g) / _top,
                       math.dist(BONE_SEGS[5][0], BONE_SEGS[5][1]) / _top,
                       math.dist(BONE_SEGS[8][0], BONE_SEGS[8][1]) / _top,
                       (BONE_SEGS[8][1][1] - _g) / _top)
    except Exception:
        leggeom = None
    clips = {}
    clip_names = ["idle", "attack", "thrust", "smash", "shoot", "cast", "hit"] + (["walk"] if archetype == "humanoid" else [])
    for clip in clip_names:
        dur, keys = clip_keys(archetype, clip, leggeom)
        action = bpy.data.actions.new(f"{arm_obj.name}_{clip}")
        arm_obj.animation_data.action = action
        for pb in arm_obj.pose.bones:
            pb.rotation_mode = "XYZ"
        for t, pose in keys:
            frame = int(round(t * CLIP_FPS)) + 1
            for name in BONE_ORDER:
                pb = arm_obj.pose.bones.get(name)
                if pb is None:
                    continue
                rot, loc = pose[name]
                pb.rotation_euler = Euler((math.radians(rot[0]), math.radians(rot[1]), math.radians(rot[2])), "XYZ")
                pb.location = loc
                pb.keyframe_insert(data_path="rotation_euler", frame=frame)
                pb.keyframe_insert(data_path="location", frame=frame)
        nframes = max(1, int(round(dur * CLIP_FPS)))
        frames = []
        for f in range(nframes):
            scene.frame_set(f + 1)
            bpy.context.view_layer.update()
            row = []
            for name in BONE_ORDER:
                pb = arm_obj.pose.bones.get(name)
                if pb is None or name not in rest:
                    row.extend([1, 0, 0, 0, 0, 0, 0])
                    continue
                delta = conv @ (pb.matrix @ rest[name].inverted()) @ conv.inverted()
                loc, quat, _s = delta.decompose()
                row.extend([quat.w, quat.x, quat.y, quat.z, loc.x, loc.y, loc.z])
            frames.append(row)
        clips[clip] = (dur, frames)
    scene.frame_set(1)
    return clips


def assign_monster_bone(cx, cy, cz, max_h, anim_tag):
    """Map part centroid (in exported Y-up coords) to skeletal bone index 0..7."""
    t = int(anim_tag)
    if t == 2:
        return 3  # Left wing/arm
    if t == 3:
        return 4  # Right wing/arm
    h = max(0.7, max_h)
    ny = cy / h
    if cz < -0.28 and ny < 0.75:
        return 7  # Tail / cloak
    if (ny >= 0.70 or cy >= 1.45) and abs(cx) < 0.32 and cz > -0.28:
        return 2  # Head / jaw / horns (absolute floor: tall staffs inflate max_h)
    if ny < 0.42:
        if cx < -0.05:
            return 5  # Left leg
        if cx > 0.05:
            return 6  # Right leg
        return 0  # Pelvis
    if cx < -0.22:
        return 3  # Left arm / claw / shield
    if cx > 0.22:
        return 4  # Right arm / claw / weapon
    return 1  # Spine / torso


def style_grade(color, emissive=0.0):
    # Dark-fantasy grade: deep, cool, slightly desaturated colours with
    # stronger contrast. Emissive accents (eyes, runes, fire) stay hot,
    # in the Phantasy Star III/IV techno-fantasy manner.
    r, g, b = color
    if emissive > 0:
        return (min(1.0, r * 1.06), min(1.0, g * 1.06), min(1.0, b * 1.12))
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    out = []
    for c in (r, g, b):
        c = c + (luma - c) * 0.26
        c = 0.5 + (c - 0.5) * 1.16
        out.append(min(1.0, max(0.0, c * 0.82)))
    out[0] *= 0.96
    out[2] = min(1.0, out[2] * 1.08)
    return tuple(out)

BONE_SEGS = []

def _seg_dist(p, a, b):
    abx, aby, abz = b[0]-a[0], b[1]-a[1], b[2]-a[2]
    apx, apy, apz = p[0]-a[0], p[1]-a[1], p[2]-a[2]
    d = abx*abx + aby*aby + abz*abz
    t = 0.0 if d < 1e-9 else max(0.0, min(1.0, (apx*abx + apy*aby + apz*abz) / d))
    dx, dy, dz = apx-abx*t, apy-aby*t, apz-abz*t
    return math.sqrt(dx*dx + dy*dy + dz*dz)

def skin_weights(p, primary, rigid):
    """Smooth skin weights: proximity to every bone segment, anchored to
    the part's primary bone so weapons and shafts stay rigid in the hand."""
    if rigid or not BONE_SEGS:
        return (primary, 0, 0, 0), (1.0, 0.0, 0.0, 0.0)
    ws = []
    for a, b in BONE_SEGS:
        d = _seg_dist(p, a, b)
        ws.append(1.0 / ((d + 0.055) ** 5))
    ws[primary] += ws[primary] + max(ws)  # primary always dominates
    top = sorted(range(len(ws)), key=lambda i: -ws[i])[:4]
    tot = sum(ws[i] for i in top) or 1.0
    idx = list(top) + [0] * (4 - len(top))
    wts = [ws[i] / tot for i in top] + [0.0] * (4 - len(top))
    return tuple(idx), tuple(wts)

TILE_ORDER = ["rat", "hound", "crow", "moth", "eel", "pilgrim", "sentinel",
              "warden", "npc_guard", "npc_merchant", "npc_townsfolk", "npc_keeper"]


def _paint_rgb(color, emissive, wx, wy, wz, ny, total_h):
    gr, gg, gb = style_grade(color, emissive)
    mottle = 0.94 + 0.06 * math.sin(wx * 11.3 + wy * 6.1 + wz * 8.7)
    paint = 0.86 + 0.09 * math.sin(wx * 23.1 + wy * 17.3) * math.sin(wz * 19.7 + wy * 13.1) \
        + 0.06 * math.sin(wx * 47.0 + wz * 39.0 + wy * 29.0)
    paint *= (0.86 + 0.14 * min(1.0, max(0.0, wy / total_h))) * (0.90 + 0.10 * ny)
    return (gr * mottle * paint, gg * mottle * paint, gb * mottle * paint)


def _sculpt_finals(name, finals):
    """Sculpt pass: voxel-remesh every large part as one joined surface, so
    overlapping primitives fuse into a single sculpted body (retopology),
    then transfer painted colour, material and bone data from the source
    vertices by nearest neighbour. Thin parts (staffs, blades, wings,
    fingers) stay crisp and are not remeshed."""
    from mathutils import kdtree as _kdt
    sculpt = [f for f in finals if f["sculpt"]]
    if len(sculpt) < 2 or sum(len(f["verts"]) for f in sculpt) < 400:
        return finals
    src = []
    bl_verts, bl_faces = [], []
    for f in sculpt:
        base = len(bl_verts)
        for i, v in enumerate(f["verts"]):
            src.append((v[0], v[1], v[2], f["rgbs"][i], f["field"], f["prims"][i]))
            bl_verts.append((v[0], -v[2], v[1]))
        for t in f["tris"]:
            bl_faces.append((base + t[0], base + t[1], base + t[2]))
    me = bpy.data.meshes.new(name + "_sculpt")
    me.from_pydata(bl_verts, [], bl_faces)
    ob = bpy.data.objects.new(name + "_sculpt", me)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    try:
        me.remesh_voxel_size = 0.034
        me.remesh_voxel_adaptivity = 0.0
        bpy.ops.object.voxel_remesh()
    except Exception as e:
        print(f"sculpt {name}: remesh failed ({e}); keeping parts")
        bpy.data.objects.remove(ob, do_unlink=True)
        return finals
    for poly in me.polygons:
        poly.use_smooth = True
    me.calc_loop_triangles()
    kd = _kdt.KDTree(len(src))
    for i, srec in enumerate(src):
        kd.insert((srec[0], srec[1], srec[2]), i)
    kd.balance()
    verts, tris, rgbs, fields, prims = [], [], [], [], []
    for v in me.vertices:
        n = v.normal
        verts.append((v.co.x, v.co.z, -v.co.y, n.x, n.z, -n.y))
    for t in me.loop_triangles:
        tris.append(tuple(t.vertices))
    for v in verts:
        _co, idx, _d = kd.find((v[0], v[1], v[2]))
        srec = src[idx]
        rgbs.append(srec[3])
        fields.append(srec[4])
        prims.append(srec[5])
    bpy.data.objects.remove(ob, do_unlink=True)
    merged = {"verts": verts, "tris": tris, "rgbs": rgbs, "fields": fields,
              "field": fields[0] if fields else (15, 0.0, 1, 0.55),
              "prims": prims, "rigid": False, "sculpt": False, "pervert": True}
    out = [f for f in finals if not f["sculpt"]]
    out.append(merged)
    print(f"sculpt {name}: {len(sculpt)} parts fused to {len(verts)} verts, {len(tris)} tris")
    return out


def _bake_finals(name, finals):
    """Texture bake: Smart-UV the final joined mesh in Blender, then bake
    the painted vertex colours into a 512px texture by rasterizing every
    triangle with barycentric colour interpolation (plus a dilation pass
    so UV seams do not bleed black). Returns per-final UV lists remapped
    into the shared creature atlas tile, or None on failure."""
    try:
        import numpy as np
        bl_verts, bl_faces, cols = [], [], []
        for f in finals:
            base = len(bl_verts)
            for i, v in enumerate(f["verts"]):
                bl_verts.append((v[0], -v[2], v[1]))
                cols.append(f["rgbs"][i])
            for t in f["tris"]:
                bl_faces.append((base + t[0], base + t[1], base + t[2]))
        me = bpy.data.meshes.new(name + "_bake")
        me.from_pydata(bl_verts, [], bl_faces)
        ob = bpy.data.objects.new(name + "_bake", me)
        bpy.context.collection.objects.link(ob)
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = ob
        ob.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.004)
        bpy.ops.object.mode_set(mode="OBJECT")
        uv_layer = me.uv_layers.active.data
        sums = {}
        for loop in me.loops:
            uv = uv_layer[loop.index].uv
            acc = sums.setdefault(loop.vertex_index, [0.0, 0.0, 0])
            acc[0] += uv.x
            acc[1] += uv.y
            acc[2] += 1
        vuv = []
        for vi in range(len(bl_verts)):
            a = sums.get(vi, [0.0, 0.0, 1])
            vuv.append((a[0] / a[2], a[1] / a[2]))
        # Rasterize (image row 0 is v=0, matching Blender image storage).
        S = 512
        arr = np.zeros((S, S, 4), dtype=np.float32)
        filled = np.zeros((S, S), dtype=bool)
        cols_np = np.array(cols, dtype=np.float32)
        for (i0, i1, i2) in bl_faces:
            us = [vuv[i0][0], vuv[i1][0], vuv[i2][0]]
            vs = [vuv[i0][1], vuv[i1][1], vuv[i2][1]]
            x0 = max(0, int(min(us) * S) - 1); x1 = min(S - 1, int(max(us) * S) + 1)
            y0 = max(0, int(min(vs) * S) - 1); y1 = min(S - 1, int(max(vs) * S) + 1)
            if x1 < x0 or y1 < y0:
                continue
            den = (vs[1] - vs[2]) * (us[0] - us[2]) + (us[2] - us[1]) * (vs[0] - vs[2])
            if abs(den) < 1e-12:
                continue
            for yy in range(y0, y1 + 1):
                vv = (yy + 0.5) / S
                for xx in range(x0, x1 + 1):
                    uu = (xx + 0.5) / S
                    w0 = ((vs[1] - vs[2]) * (uu - us[2]) + (us[2] - us[1]) * (vv - vs[2])) / den
                    w1 = ((vs[2] - vs[0]) * (uu - us[2]) + (us[0] - us[2]) * (vv - vs[2])) / den
                    w2 = 1.0 - w0 - w1
                    if w0 < -0.001 or w1 < -0.001 or w2 < -0.001:
                        continue
                    arr[yy, xx, :3] = w0 * cols_np[i0] + w1 * cols_np[i1] + w2 * cols_np[i2]
                    arr[yy, xx, 3] = 1.0
                    filled[yy, xx] = True
        # Dilate into empty texels so island seams sample colour, not black.
        for _ in range(4):
            empty = ~filled
            if not empty.any():
                break
            acc = np.zeros_like(arr)
            cnt = np.zeros((S, S, 1), dtype=np.float32)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                sh = np.roll(np.roll(arr * filled[:, :, None], dy, axis=0), dx, axis=1)
                m = np.roll(np.roll(filled, dy, axis=0), dx, axis=1)
                acc += sh
                cnt += m[:, :, None]
            upd = empty & (cnt[:, :, 0] > 0)
            arr[upd] = acc[upd] / cnt[upd]
            arr[upd, 3] = 1.0
            filled |= upd
        img = bpy.data.images.new(name + "_tex", S, S)
        img.pixels = arr.ravel().tolist()
        tex_path = os.path.join(OUT_DIR, f"{name}_tex.png")
        img.filepath_raw = tex_path
        img.file_format = "PNG"
        img.save()
        tile = TILE_ORDER.index(name) if name in TILE_ORDER else 0
        col, row = tile % 4, tile // 4
        uvs = []
        vi = 0
        for f in finals:
            fu = []
            for _v in f["verts"]:
                u, v = vuv[vi]
                fu.append(((col + u) / 4.0, (row + (1.0 - v)) / 3.0))
                vi += 1
            uvs.append(fu)
        bpy.data.objects.remove(ob, do_unlink=True)
        print(f"bake {name}: {tex_path} filled={float(filled.mean()):.2f}")
        return uvs
    except Exception as e:
        print(f"bake {name}: failed ({e}); vertex colours only")
        return None


def export_vmesh(name, parts):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    verts = []
    indices = []
    skin = []

    # Collect per-part indexed meshes (Blender Z-up -> WebGPU Y-up: (x, z, -y))
    part_meshes = []
    min_y = 1e9
    max_y = -1e9
    for obj, color, mat_id, emissive, anim_tag, anim_amp in parts:
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()
        wm = eval_obj.matrix_world
        nm = wm.to_3x3().inverted_safe().transposed()
        p_verts = []
        p_tris = []
        part_smooth = any(p.use_smooth for p in me.polygons)
        if part_smooth:
            for vert in me.vertices:
                vn = (nm @ vert.normal).normalized()
                v = wm @ vert.co
                wx, wy, wz = v.x, v.z, -v.y
                if wy < min_y:
                    min_y = wy
                if wy > max_y:
                    max_y = wy
                p_verts.append((wx, wy, wz, vn.x, vn.z, -vn.y))
            for t in me.loop_triangles:
                p_tris.append(tuple(t.vertices))
        else:
            for t in me.loop_triangles:
                fn = (nm @ t.normal).normalized()
                nx, ny, nz = fn.x, fn.z, -fn.y
                tbase = len(p_verts)
                for vi in t.vertices:
                    v = wm @ me.vertices[vi].co
                    wx, wy, wz = v.x, v.z, -v.y
                    if wy < min_y:
                        min_y = wy
                    if wy > max_y:
                        max_y = wy
                    p_verts.append((wx, wy, wz, nx, ny, nz))
                p_tris.append((tbase, tbase + 1, tbase + 2))
        forced = obj.get("bone")
        part_meshes.append((p_verts, p_tris, color, mat_id, emissive, anim_tag, anim_amp,
                            int(forced) if forced is not None else -1, part_smooth))
        eval_obj.to_mesh_clear()

    y_shift = -min_y if min_y < 1e8 else 0.0
    total_h = max(0.7, (max_y - min_y) if max_y > min_y else 1.6)
    arm_obj = create_monster_armature(name, total_h)
    clips = {}
    if ARCHETYPE.get(name) not in (None, "eel"):
        clips = author_clips(arm_obj, ARCHETYPE[name])
    # The verts are grounded by y_shift below; the clip bone
    # deltas must be grounded the same way, or every rotation
    # pivots around the unshifted origin near the ground and
    # the legs fold into a squat.
    if y_shift and clips:
        from mathutils import Vector as _V, Quaternion as _Q
        _sv = _V((0.0, y_shift, 0.0))
        for _dur, _frames in clips.values():
            for _row in _frames:
                for _b in range(len(BONE_ORDER)):
                    _o = _b * 7
                    _R = _Q((_row[_o], _row[_o + 1], _row[_o + 2],
                             _row[_o + 3])).to_matrix()
                    _loc = _V((_row[_o + 4], _row[_o + 5], _row[_o + 6])) + _sv - _R @ _sv
                    _row[_o + 4], _row[_o + 5], _row[_o + 6] = _loc.x, _loc.y, _loc.z
    # Bone segments were authored at Blender ground; exported verts are
    # shifted so the lowest point sits at y=0.
    for i, (a, b) in enumerate(BONE_SEGS):
        BONE_SEGS[i] = ((a[0], a[1] + y_shift, a[2]), (b[0], b[1] + y_shift, b[2]))

    # Final parts: shifted verts, painted colours, primary bone per vertex.
    finals = []
    for p_verts, p_tris, color, mat_id, emissive, anim_tag, anim_amp, forced, part_smooth in part_meshes:
        if not p_verts:
            continue
        cx = sum(v[0] for v in p_verts) / len(p_verts)
        cy = sum(v[1] + y_shift for v in p_verts) / len(p_verts)
        cz = sum(v[2] for v in p_verts) / len(p_verts)
        dims = sorted((max(v[i] for v in p_verts) - min(v[i] for v in p_verts) for i in range(3)), reverse=True)
        rigid = dims[0] > 3.2 * max(0.01, dims[1]) and dims[2] < 0.10
        bone_id = assign_monster_bone(cx, cy, cz, total_h, anim_tag)
        if forced >= 0:
            bone_id = forced
        sverts, rgbs = [], []
        for (wx, wy, wz, nx, ny, nz) in p_verts:
            wy += y_shift
            sverts.append((wx, wy, wz, nx, ny, nz))
            rgbs.append(_paint_rgb(color, emissive, wx, wy, wz, ny, total_h))
        finals.append({
            "verts": sverts, "tris": p_tris, "rgbs": rgbs,
            "field": (mat_id, emissive, anim_tag, anim_amp),
            "fields": None, "prims": [bone_id] * len(sverts),
            "rigid": rigid, "pervert": False,
            "sculpt": part_smooth and dims[2] >= 0.085 and dims[0] >= 0.16 and not rigid,
        })

    finals = _sculpt_finals(name, finals)
    bake_uvs = _bake_finals(name, finals)

    for fi, f in enumerate(finals):
        base = len(verts) // 16
        field = f["field"]
        for i, (wx, wy, wz, nx, ny, nz) in enumerate(f["verts"]):
            mat_id, emissive, anim_tag, anim_amp = f["fields"][i] if f["fields"] else field
            bone_id = f["prims"][i]
            packed_tag = float(bone_id * 100 + int(anim_tag))
            u = math.atan2(wx, wz) / math.tau + 0.5
            v = wy * 0.65
            ao = min(1.0, max(0.55, 0.72 + ny * 0.18 + min(wy, 0.5) * 0.35))
            r, g, b = f["rgbs"][i]
            verts.extend([
                wx, wy, wz,
                nx, ny, nz,
                u, v,
                r, g, b, ao,
                mat_id, emissive, packed_tag, anim_amp
            ])
            sidx, swts = skin_weights((wx, wy, wz), bone_id, f["rigid"])
            tu, tv = bake_uvs[fi][i] if bake_uvs else (0.0, 0.0)
            skin.extend([float(sidx[0]), float(sidx[1]), float(sidx[2]), float(sidx[3]),
                         swts[0], swts[1], swts[2], swts[3], tu, tv])
        for (i0, i1, i2) in f["tris"]:
            indices.extend([base + i0, base + i1, base + i2])

    vcount = len(verts) // 16
    icount = len(indices)
    out_path = os.path.join(OUT_DIR, f"{name}.bin")
    with open(out_path, "wb") as f:
        f.write(struct.pack("<4sIII", b"VMSH", 5, vcount, icount))
        f.write(struct.pack(f"<{len(verts)}f", *verts))
        f.write(struct.pack(f"<{icount}I", *indices))
        # VMSH v4/v5: per-vertex skin indices (4) + weights (4) + baked
        # texture UV (2) after the index block.
        f.write(struct.pack(f"<{len(skin)}f", *skin))
        # Animation block: bone count, then Blender-authored clips,
        # bones x (quat wxyz + translation) per frame at CLIP_FPS.
        f.write(struct.pack("<II", len(BONE_ORDER), len(clips)))
        for cname in sorted(clips):
            dur, frames = clips[cname]
            nb = cname.encode()
            f.write(struct.pack("<B", len(nb)))
            f.write(nb)
            f.write(struct.pack("<fII", dur, len(frames), CLIP_FPS))
            flat = [v for row in frames for v in row]
            f.write(struct.pack(f"<{len(flat)}f", *flat))
    print(f"Exported {name}.bin: {vcount} verts, {icount // 3} tris, {os.path.getsize(out_path)} bytes, clips={sorted(clips)}")

def build_rat():
    clear_scene()
    parts = []
    # Grout Rat: low hunched sewer rat, mottled grey-brown fur, big round ears,
    # pointed snout with buck incisors, and a long bare pink-grey whip tail.
    fur_d = (0.24, 0.21, 0.19)
    fur_m = (0.38, 0.34, 0.30)
    fur_l = (0.54, 0.49, 0.44)
    pink = (0.68, 0.44, 0.44)
    tooth = (0.94, 0.90, 0.78)
    eye = (1.0, 0.28, 0.18)

    # Low rounded hunched rat body
    make_ellipsoid(parts, (0, 0.10, 0.46), (0.38, 0.56, 0.32), (0.12, 0, 0), color=fur_m)
    make_ellipsoid(parts, (0, 0.42, 0.44), (0.34, 0.34, 0.30), (0.20, 0, 0), color=fur_d)
    make_ellipsoid(parts, (0, -0.26, 0.46), (0.28, 0.28, 0.24), (-0.10, 0, 0), color=fur_l)

    # Pointed rat snout, twitching pink nose, buck incisors, big round ears
    make_cone(parts, (0, -0.62, 0.44), 0.24, 0.06, 0.54, (math.pi * 0.48, 0, 0), verts=12, color=fur_m)
    make_ellipsoid(parts, (0, -0.90, 0.44), (0.065, 0.06, 0.055), color=pink)
    for sx in (-0.045, 0.045):
        make_box(parts, (sx, -0.82, 0.34), (0.032, 0.025, 0.11), (0.15, 0, 0), bevel=0.005, color=tooth, mat_id=MAT_ORGANIC)
    for sx in (-1, 1):
        # Big round flat rat ears
        make_ellipsoid(parts, (sx * 0.22, -0.36, 0.70), (0.15, 0.05, 0.16), (0.1, sx * 0.3, sx * -0.25), color=fur_d)
        make_ellipsoid(parts, (sx * 0.22, -0.38, 0.70), (0.10, 0.04, 0.11), (0.1, sx * 0.3, sx * -0.25), color=pink)
        # Beady glowing crimson eyes
        make_ellipsoid(parts, (sx * 0.14, -0.60, 0.54), (0.05, 0.05, 0.05), color=eye, emissive=2.6)
        # Whiskers
        for wz in (0.42, 0.47):
            make_limb(parts, (sx * 0.08, -0.78, wz), (sx * 0.36, -0.82, wz + 0.04), 0.01, 0.004, verts=6, color=fur_l)

    # Short scurrying feet & pink paws
    for sx in (-1, 1):
        make_limb(parts, (sx * 0.26, -0.22, 0.34), (sx * 0.28, -0.32, 0.06), 0.10, 0.06, color=fur_d, anim_tag=ANIM_STATIC)
        make_ellipsoid(parts, (sx * 0.28, -0.38, 0.05), (0.09, 0.14, 0.05), color=pink, anim_tag=ANIM_STATIC)
        make_limb(parts, (sx * 0.28, 0.36, 0.34), (sx * 0.30, 0.38, 0.06), 0.12, 0.07, color=fur_d, anim_tag=ANIM_STATIC)
        make_ellipsoid(parts, (sx * 0.30, 0.30, 0.05), (0.10, 0.15, 0.05), color=pink, anim_tag=ANIM_STATIC)

    # Long bare curled whip tail
    tail_pts = [(0, 0.68, 0.36), (0.18, 0.98, 0.26), (0.48, 1.08, 0.22), (0.64, 0.86, 0.30), (0.58, 0.66, 0.42)]
    make_curved_tube(parts, tail_pts, [0.065, 0.048, 0.034, 0.022, 0.012], segs=8, color=pink)

    # Ragged spine spines and a spiked iron collar: sewer royalty gone feral
    for i, (sy, sz) in enumerate(((0.38, 0.74), (0.10, 0.78), (-0.18, 0.72))):
        make_cone(parts, (0, sy, sz), 0.055, 0.008, 0.20, (0.5, 0, 0), verts=7, color=fur_d)
    for sx in (-1, 1):
        make_cone(parts, (sx * 0.20, -0.30, 0.62), 0.045, 0.008, 0.16, (0.3, sx * 0.7, 0), verts=7, color=(0.45, 0.42, 0.40), mat_id=MAT_IRON)

    export_vmesh("rat", parts)


def build_hound():
    clear_scene()
    parts = []
    # Briar Hound: tall lean dark-bramble wolf/hound with long athletic legs,
    # thorny mossy vine mane along its spine, fierce lupine jaw, and emerald-gold eyes.
    pelt_d = (0.14, 0.18, 0.12)
    pelt_m = (0.22, 0.28, 0.18)
    pelt_l = (0.34, 0.42, 0.24)
    thorn = (0.46, 0.28, 0.16)
    fang = (0.92, 0.90, 0.84)
    eye = (0.68, 1.0, 0.24)
    mouth = (0.50, 0.08, 0.10)

    # Deep athletic wolf chest + lean tucked waist + haunches
    make_ellipsoid(parts, (0, -0.26, 0.98), (0.38, 0.42, 0.42), (-0.18, 0, 0), color=pelt_m)
    make_ellipsoid(parts, (0, 0.20, 0.92), (0.28, 0.44, 0.28), (0.12, 0, 0), color=pelt_d)
    make_ellipsoid(parts, (0, 0.54, 0.90), (0.32, 0.32, 0.34), (0.15, 0, 0), color=pelt_m)

    # Thorny bramble/vine mane spikes along neck and spine
    for i in range(6):
        y = -0.44 + i * 0.18
        z = 1.42 - i * 0.05
        make_cone(parts, (0, y, z), 0.09, 0.01, 0.32, (0.55, 0, 0), verts=7, color=thorn)
        if i < 3:
            for sx in (-0.22, 0.22):
                make_cone(parts, (sx, y + 0.04, z - 0.12), 0.06, 0.01, 0.22, (0.45, sx * 2.2, 0), verts=6, color=pelt_l)

    # Tall proud neck + fierce lupine head + long snapping muzzle + fangs
    make_limb(parts, (0, -0.34, 1.04), (0, -0.62, 1.30), 0.26, 0.20, color=pelt_m)
    make_ellipsoid(parts, (0, -0.70, 1.32), (0.24, 0.30, 0.24), (0.10, 0, 0), color=pelt_m)
    make_cone(parts, (0, -1.04, 1.28), 0.17, 0.08, 0.44, (math.pi * 0.48, 0, 0), verts=10, color=pelt_l)
    make_ellipsoid(parts, (0, -0.96, 1.12), (0.12, 0.22, 0.07), (0.40, 0, 0), color=pelt_d)
    make_ellipsoid(parts, (0, -0.96, 1.18), (0.10, 0.14, 0.05), color=mouth)
    for sx in (-0.09, 0.09):
        make_cone(parts, (sx, -1.16, 1.18), 0.028, 0.003, 0.14, (math.pi, 0, 0), verts=6, color=fang)
    for sx in (-1, 1):
        # Tall sharp wolf ears
        make_cone(parts, (sx * 0.18, -0.58, 1.64), 0.09, 0.01, 0.34, (0.15, sx * 0.22, 0), verts=8, color=pelt_d)
        # Glowing emerald-amber predator eyes
        make_ellipsoid(parts, (sx * 0.14, -0.88, 1.38), (0.055, 0.045, 0.045), color=eye, emissive=2.8)

    # Long lean athletic hound legs
    for sx in (-1, 1):
        make_limb(parts, (sx * 0.30, -0.34, 0.88), (sx * 0.32, -0.44, 0.44), 0.12, 0.08, color=pelt_m, anim_tag=ANIM_STATIC)
        make_limb(parts, (sx * 0.32, -0.44, 0.44), (sx * 0.30, -0.48, 0.06), 0.08, 0.06, color=pelt_d, anim_tag=ANIM_STATIC)
        make_ellipsoid(parts, (sx * 0.30, -0.54, 0.06), (0.09, 0.14, 0.06), color=pelt_d, anim_tag=ANIM_STATIC)
        make_limb(parts, (sx * 0.28, 0.54, 0.84), (sx * 0.30, 0.70, 0.42), 0.14, 0.08, color=pelt_d, anim_tag=ANIM_STATIC)
        make_limb(parts, (sx * 0.30, 0.70, 0.42), (sx * 0.28, 0.56, 0.06), 0.08, 0.06, color=pelt_d, anim_tag=ANIM_STATIC)
        make_ellipsoid(parts, (sx * 0.28, 0.50, 0.06), (0.09, 0.14, 0.06), color=pelt_d, anim_tag=ANIM_STATIC)

    # Bushy thorny tail
    tail_pts = [(0, 0.80, 0.94), (0.08, 1.12, 1.06), (0.16, 1.30, 1.28)]
    make_curved_tube(parts, tail_pts, [0.10, 0.08, 0.03], segs=8, color=pelt_l)

    export_vmesh("hound", parts)


def build_crow():
    clear_scene()
    parts = []
    # Carrion Crow: sleek obsidian raven with curved yellow-grey beak,
    # piercing crimson-gold eyes, fanned tail feathers, and sweeping dark wings.
    feath_d = (0.08, 0.09, 0.12)
    feath_m = (0.14, 0.16, 0.22)
    feath_l = (0.24, 0.28, 0.38)
    beak = (0.68, 0.58, 0.38)
    eye = (1.0, 0.34, 0.16)

    # Sleek perched/hovering avian body
    make_ellipsoid(parts, (0, 0.05, 1.28), (0.26, 0.42, 0.30), (0.35, 0, 0), color=feath_m, anim_tag=ANIM_FLOAT)
    # Fanned tail feathers
    make_box(parts, (0, 0.52, 1.06), (0.34, 0.42, 0.05), (0.35, 0, 0), bevel=0.01, color=feath_d, mat_id=MAT_ORGANIC, anim_tag=ANIM_FLOAT)

    # Raven head + sharp hooked beak + glowing eyes
    make_ellipsoid(parts, (0, -0.28, 1.56), (0.18, 0.22, 0.18), color=feath_d, anim_tag=ANIM_FLOAT)
    make_cone(parts, (0, -0.58, 1.52), 0.09, 0.01, 0.42, (math.pi * 0.54, 0, 0), verts=8, color=beak, anim_tag=ANIM_FLOAT)
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.11, -0.38, 1.60), (0.045, 0.04, 0.045), color=eye, emissive=2.8, anim_tag=ANIM_FLOAT)
        # Talons tucked beneath body
        make_limb(parts, (sx * 0.12, -0.02, 1.02), (sx * 0.14, -0.10, 0.78), 0.035, 0.025, color=beak, anim_tag=ANIM_FLOAT)

    # Sweeping dark feathered wings (layered, thin in Z, wide chord in Y)
    for sx, tag in ((-1, ANIM_WING_L), (1, ANIM_WING_R)):
        make_wing(parts, sx, (sx * 0.14, 0.02, 1.46), span=0.88, chord=0.30,
                  color=feath_d, color2=feath_l, anim_tag=tag)

    # Ragged crest feathers and a bone-white throat gorget
    for i, dx in enumerate((-0.08, 0.0, 0.08)):
        make_cone(parts, (dx, -0.20, 1.78), 0.045, 0.006, 0.24, (-0.5, dx * 2.0, 0), verts=7, color=feath_d, anim_tag=ANIM_FLOAT)
    make_ellipsoid(parts, (0, -0.34, 1.42), (0.13, 0.10, 0.12), color=(0.72, 0.68, 0.60), anim_tag=ANIM_FLOAT)

    export_vmesh("crow", parts)


def build_moth():
    clear_scene()
    parts = []
    body_d = (0.10, 0.08, 0.20)
    body_m = (0.20, 0.14, 0.36)
    wing_l = (0.34, 0.22, 0.54)
    glow = (0.48, 0.92, 1.0)
    spot = (1.0, 0.82, 0.30)

    make_ellipsoid(parts, (0, 0, 1.35), (0.24, 0.26, 0.32), color=body_m, anim_tag=ANIM_FLOAT)
    make_ellipsoid(parts, (0, 0.12, 0.92), (0.18, 0.22, 0.36), (0.25, 0, 0), color=body_d, anim_tag=ANIM_FLOAT)
    for z in (0.78, 0.96, 1.12):
        make_ellipsoid(parts, (0, 0.08, z), (0.19, 0.18, 0.045), color=glow, emissive=2.0, anim_tag=ANIM_FLOAT)

    make_ellipsoid(parts, (0, -0.18, 1.66), (0.20, 0.20, 0.18), color=body_m, anim_tag=ANIM_FLOAT)
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.11, -0.32, 1.68), (0.065, 0.055, 0.065), color=spot, emissive=2.8, anim_tag=ANIM_FLOAT)
        ant_pts = [(sx * 0.08, -0.22, 1.78), (sx * 0.24, -0.34, 2.02), (sx * 0.44, -0.28, 2.16)]
        make_curved_tube(parts, ant_pts, [0.03, 0.025, 0.012], segs=8, color=glow, emissive=1.4, anim_tag=ANIM_FLOAT)

    for sx, tag in ((-1, ANIM_WING_L), (1, ANIM_WING_R)):
        # Forewing + hindwing, thin in Z with a wide chord in Y.
        make_ellipsoid(parts, (sx * 0.70, 0.04, 1.58), (0.60, 0.34, 0.040), (0.08, sx * -0.14, sx * 0.14), color=wing_l, anim_tag=tag)
        make_ellipsoid(parts, (sx * 0.50, 0.16, 1.16), (0.40, 0.26, 0.034), (0.10, sx * 0.10, sx * 0.10), color=body_m, anim_tag=tag)
        # Glowing eye-spot sits on top of the forewing, plus a leading-edge glow bar.
        make_ellipsoid(parts, (sx * 0.86, -0.04, 1.63), (0.15, 0.13, 0.055), (0.08, sx * -0.14, sx * 0.14), color=spot, emissive=2.2, anim_tag=tag)
        make_ellipsoid(parts, (sx * 0.52, -0.20, 1.66), (0.26, 0.07, 0.045), (0.08, sx * -0.14, sx * 0.14), color=glow, emissive=1.8, anim_tag=tag)

    export_vmesh("moth", parts)


def build_eel():
    clear_scene()
    parts = []
    scale_d = (0.10, 0.28, 0.32)
    scale_m = (0.18, 0.48, 0.50)
    fin = (0.42, 0.86, 0.72)
    eye = (1.0, 0.82, 0.20)
    fang = (0.94, 0.92, 0.86)

    # Sinuous rising S-curve body
    pts = [
        (0.55, 0.50, 0.16),
        (0.45, 0.25, 0.32),
        (0.10, 0.15, 0.58),
        (-0.28, 0.22, 0.92),
        (-0.20, 0.05, 1.32),
        (0.08, -0.18, 1.64),
        (0.0, -0.45, 1.72),
    ]
    rads = [0.06, 0.12, 0.17, 0.20, 0.21, 0.20, 0.18]
    make_curved_tube(parts, pts, rads, segs=14, color=scale_m, anim_tag=ANIM_SLITHER)

    # Dorsal fin spines along the curve
    for i in range(1, len(pts) - 1):
        p = pts[i]
        make_cone(parts, (p[0], p[1] + 0.18, p[2] + 0.10), 0.07, 0.01, 0.28, (0.95, 0, 0), verts=6, color=fin, emissive=0.4, anim_tag=ANIM_SLITHER)

    # Predatory head: rounded skull, tapered snout, dropped lower jaw.
    make_ellipsoid(parts, (0.0, -0.58, 1.72), (0.24, 0.30, 0.20), (0.10, 0, 0), color=scale_d, anim_tag=ANIM_SLITHER, subsurf=1)
    make_cone(parts, (0, -0.86, 1.70), 0.16, 0.07, 0.42, (math.pi * 0.48, 0, 0), verts=12, color=scale_m, anim_tag=ANIM_SLITHER, smooth=True)
    make_ellipsoid(parts, (0.0, -0.68, 1.56), (0.18, 0.24, 0.10), (0.42, 0, 0), color=scale_m, anim_tag=ANIM_SLITHER)
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.15, -0.72, 1.80), (0.06, 0.055, 0.055), color=eye, emissive=2.8, anim_tag=ANIM_SLITHER)
        make_cone(parts, (sx * 0.11, -0.82, 1.64), 0.026, 0.003, 0.14, (math.pi, 0, 0), verts=6, color=fang, anim_tag=ANIM_SLITHER)

    # Bioluminescent lure spots down the flank
    for i, p in enumerate(pts[1:5]):
        make_ellipsoid(parts, (p[0] + 0.16, p[1], p[2]), (0.045, 0.045, 0.045), color=fin, emissive=2.2, anim_tag=ANIM_SLITHER)
        make_ellipsoid(parts, (p[0] - 0.16, p[1], p[2]), (0.045, 0.045, 0.045), color=fin, emissive=2.2, anim_tag=ANIM_SLITHER)

    export_vmesh("eel", parts)


def build_pilgrim():
    clear_scene()
    parts = []
    robe_d = (0.08, 0.05, 0.16)
    robe_m = (0.16, 0.10, 0.30)
    gold = (0.85, 0.65, 0.24)
    glow = (0.45, 0.94, 1.0)
    dark = (0.03, 0.02, 0.05)

    # Flowing flared cloak cone + draped shoulders
    make_cone(parts, (0, 0, 0.96), 0.56, 0.24, 1.64, color=robe_m, verts=18, anim_tag=ANIM_FLOAT, subsurf=1, smooth=True)
    make_ellipsoid(parts, (0, 0, 1.68), (0.46, 0.30, 0.22), color=robe_d, anim_tag=ANIM_FLOAT, subsurf=1)
    # Gold embroidered stole down front
    make_box(parts, (0, -0.34, 1.02), (0.14, 0.06, 1.20), (-0.16, 0, 0), bevel=0.02, color=gold, mat_id=MAT_IRON, anim_tag=ANIM_FLOAT)

    # Deep arched cowl hood + shadowed face void + glowing spectral eyes
    make_ellipsoid(parts, (0, -0.02, 2.02), (0.30, 0.34, 0.34), (0.12, 0, 0), color=robe_m, anim_tag=ANIM_FLOAT, subsurf=1)
    make_cone(parts, (0, 0.16, 2.26), 0.22, 0.03, 0.38, (-0.55, 0, 0), verts=12, color=robe_d, anim_tag=ANIM_FLOAT)
    make_ellipsoid(parts, (0, -0.22, 1.98), (0.19, 0.14, 0.22), color=dark, anim_tag=ANIM_FLOAT)
    for sx in (-0.075, 0.075):
        make_ellipsoid(parts, (sx, -0.33, 2.01), (0.035, 0.03, 0.03), color=glow, emissive=3.2, anim_tag=ANIM_FLOAT)

    # Draped sleeves reaching to the staff, so the pilgrim has arms in its robe
    make_limb(parts, (0.34, -0.06, 1.60), (0.56, -0.16, 1.30), 0.11, 0.085, color=robe_d, anim_tag=ANIM_FLOAT, bone=4)
    make_limb(parts, (0.56, -0.16, 1.30), (0.62, -0.17, 0.92), 0.085, 0.07, color=robe_m, anim_tag=ANIM_FLOAT, bone=11)
    make_ellipsoid(parts, (0.62, -0.18, 0.88), (0.07, 0.07, 0.07), color=dark, anim_tag=ANIM_FLOAT)
    make_grip(parts, 0.635, -0.175, 0.90, 1, dark, anim_tag=ANIM_FLOAT)
    make_limb(parts, (-0.34, -0.06, 1.60), (-0.48, -0.10, 1.24), 0.11, 0.08, color=robe_d, anim_tag=ANIM_FLOAT, bone=3)

    # Crooked ritual staff + glowing floating spirit lantern on right
    staff_pts = [(0.62, -0.15, 0.18), (0.64, -0.18, 1.35), (0.68, -0.22, 2.10), (0.52, -0.28, 2.38)]
    make_curved_tube(parts, staff_pts, [0.035, 0.038, 0.035, 0.025], segs=8, color=gold, mat_id=MAT_IRON, anim_tag=ANIM_FLOAT)
    make_ellipsoid(parts, (0.50, -0.32, 2.05), (0.13, 0.13, 0.16), color=glow, emissive=3.0, anim_tag=ANIM_FLOAT)

    # Tall broken halo ring and gold shoulder horns over the cowl
    make_ellipsoid(parts, (0, 0.10, 2.42), (0.20, 0.05, 0.20), color=gold, mat_id=MAT_IRON, anim_tag=ANIM_FLOAT)
    for sx in (-1, 1):
        make_cone(parts, (sx * 0.40, 0.02, 1.86), 0.06, 0.008, 0.30, (0.2, sx * 0.8, 0), verts=8, color=gold, mat_id=MAT_IRON, anim_tag=ANIM_FLOAT)

    export_vmesh("pilgrim", parts)


def build_sentinel():
    clear_scene()
    parts = []
    steel_d = (0.20, 0.24, 0.30)
    steel_m = (0.38, 0.44, 0.52)
    steel_l = (0.62, 0.68, 0.78)
    visor = (1.0, 0.26, 0.18)
    core = (0.35, 0.85, 1.0)

    # Heavy armored legs split at the knee (thigh + shin, both animated)
    for sx in (-1, 1):
        lb = 5 if sx < 0 else 6
        sb = 8 if sx < 0 else 9
        make_limb(parts, (sx * 0.24, 0, 0.50), (sx * 0.24, 0, 0.92), 0.16, 0.17, color=steel_m, mat_id=MAT_IRON, bone=lb)
        make_limb(parts, (sx * 0.26, 0, 0.08), (sx * 0.25, 0, 0.50), 0.14, 0.16, color=steel_m, mat_id=MAT_IRON, bone=sb)
        boot = make_box(parts, (sx * 0.26, -0.08, 0.10), (0.24, 0.34, 0.16), bevel=0.03, color=steel_d, mat_id=MAT_IRON)
        boot["bone"] = sb

    # Sculpted armored torso & waist
    make_box(parts, (0, 0, 1.38), (0.72, 0.44, 0.76), bevel=0.07, color=steel_m, mat_id=MAT_IRON)
    make_box(parts, (0, 0, 0.96), (0.54, 0.36, 0.26), bevel=0.04, color=steel_d, mat_id=MAT_IRON)
    # Glowing cyan rune chest core
    make_ellipsoid(parts, (0, -0.23, 1.44), (0.14, 0.07, 0.14), color=core, emissive=2.8)
    # Cloth tabard hanging from the waist over the legs, plus a pennant on the halberd
    make_box(parts, (0, -0.245, 1.02), (0.30, 0.045, 0.62), (0.06, 0, 0), bevel=0.015, color=(0.42, 0.10, 0.12), mat_id=MAT_ORGANIC)
    make_box(parts, (0, -0.255, 0.76), (0.30, 0.04, 0.07), bevel=0.01, color=(0.85, 0.65, 0.24), mat_id=MAT_IRON)
    make_box(parts, (0.60, -0.26, 2.02), (0.30, 0.03, 0.42), bevel=0.008, color=(0.42, 0.10, 0.12), mat_id=MAT_ORGANIC)

    # Heavy spherical pauldrons & armored arms
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.54, 0, 1.64), (0.24, 0.24, 0.22), color=steel_l, mat_id=MAT_IRON)
        ab = 3 if sx < 0 else 4
        fb = 10 if sx < 0 else 11
        make_limb(parts, (sx * 0.56, 0, 1.54), (sx * 0.59, -0.08, 1.25), 0.13, 0.115, color=steel_m, mat_id=MAT_IRON, bone=ab)
        make_limb(parts, (sx * 0.59, -0.08, 1.25), (sx * 0.62, -0.16, 0.96), 0.10, 0.085, color=steel_m, mat_id=MAT_IRON, bone=fb)

    # Gauntlet hands: left open, right gripping the halberd shaft; toe caps
    make_hand(parts, (-0.63, -0.18, 0.88), -1, steel_m, mat_id=MAT_IRON)
    make_grip(parts, 0.68, -0.22, 0.94, 1, steel_m, mat_id=MAT_IRON)
    for sx in (-1, 1):
        make_toes(parts, sx * 0.26, steel_d, mat_id=MAT_IRON)

    # Armored knight helm + glowing crimson visor
    make_ellipsoid(parts, (0, 0, 1.98), (0.24, 0.26, 0.28), color=steel_l, mat_id=MAT_IRON)
    make_box(parts, (0, -0.22, 1.98), (0.30, 0.08, 0.06), bevel=0.01, color=visor, emissive=3.0)
    make_cone(parts, (0, 0.04, 2.34), 0.10, 0.02, 0.26, color=steel_d, mat_id=MAT_IRON)

    # Tall metallic halberd held in right hand
    make_limb(parts, (0.68, -0.20, 0.06), (0.68, -0.24, 2.45), 0.035, 0.035, color=steel_l, mat_id=MAT_IRON)
    make_box(parts, (0.48, -0.24, 2.15), (0.36, 0.04, 0.46), (0, 0, 0.1), bevel=0.01, color=steel_l, mat_id=MAT_IRON)
    make_cone(parts, (0.68, -0.24, 2.62), 0.06, 0.005, 0.34, color=steel_l, mat_id=MAT_IRON)

    # Tattered war cape, pauldron spikes and a plumed crest: a fallen
    # Phantasy-Star-style tech-knight, not a clean tin soldier
    cape = make_box(parts, (0, 0.30, 1.06), (0.62, 0.05, 1.05), (0.10, 0, 0), bevel=0.01, color=(0.30, 0.05, 0.10), mat_id=MAT_ORGANIC)
    make_box(parts, (0, 0.335, 0.56), (0.62, 0.04, 0.07), bevel=0.01, color=(0.85, 0.65, 0.24), mat_id=MAT_IRON)
    for sx in (-1, 1):
        make_cone(parts, (sx * 0.62, 0, 1.92), 0.075, 0.008, 0.30, (0, sx * 0.65, 0), verts=8, color=steel_l, mat_id=MAT_IRON)
        make_cone(parts, (sx * 0.50, 0, 1.94), 0.055, 0.008, 0.20, (0, sx * 0.45, 0), verts=8, color=steel_d, mat_id=MAT_IRON)
    make_cone(parts, (0, 0.10, 2.38), 0.07, 0.01, 0.30, (-0.35, 0, 0), color=(0.52, 0.08, 0.12), mat_id=MAT_ORGANIC)
    make_box(parts, (0, -0.235, 1.10), (0.46, 0.05, 0.10), bevel=0.01, color=(0.85, 0.65, 0.24), mat_id=MAT_IRON)

    export_vmesh("sentinel", parts)


def build_warden():
    clear_scene()
    parts = []
    obs_d = (0.14, 0.06, 0.08)
    obs_m = (0.32, 0.10, 0.14)
    obs_l = (0.52, 0.18, 0.20)
    gold = (0.92, 0.68, 0.22)
    fire = (1.0, 0.45, 0.08)
    hot = (1.0, 0.90, 0.45)

    # Towering armored legs split at the knee (thigh + shin)
    for sx in (-1, 1):
        lb = 5 if sx < 0 else 6
        sb = 8 if sx < 0 else 9
        make_limb(parts, (sx * 0.28, 0, 0.54), (sx * 0.28, 0, 1.0), 0.17, 0.19, color=obs_m, mat_id=MAT_IRON, bone=lb)
        make_limb(parts, (sx * 0.30, 0, 0.08), (sx * 0.29, 0, 0.54), 0.15, 0.17, color=obs_m, mat_id=MAT_IRON, bone=sb)
        boot = make_box(parts, (sx * 0.30, -0.08, 0.10), (0.28, 0.38, 0.18), bevel=0.03, color=obs_d, mat_id=MAT_IRON)
        boot["bone"] = sb

    # Flared crimson-obsidian cape behind torso, flattened so it hangs
    # behind the legs instead of swallowing them.
    cape = make_cone(parts, (0, 0.34, 1.08), 0.80, 0.34, 1.96, (0.14, 0, 0), color=obs_d, verts=24, subsurf=1, smooth=True)
    if cape is not None:
        cape.scale = (1.0, 0.42, 1.0)
    # Gold cape clasps at both shoulders, joined over the chest core mantle
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.34, -0.20, 1.86), (0.085, 0.06, 0.085), color=gold, mat_id=MAT_IRON)
    make_box(parts, (0, -0.22, 1.84), (0.62, 0.07, 0.12), bevel=0.02, color=gold, mat_id=MAT_IRON)

    # Broad armored torso + glowing molten furnace chest
    make_box(parts, (0, 0, 1.50), (0.86, 0.50, 0.88), bevel=0.08, color=obs_m, mat_id=MAT_IRON)
    make_ellipsoid(parts, (0, -0.24, 1.52), (0.24, 0.10, 0.26), color=fire, emissive=2.8)
    make_ellipsoid(parts, (0, -0.27, 1.52), (0.14, 0.08, 0.16), color=hot, emissive=3.4)

    # Spiked shoulder pauldrons & arms
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.64, 0, 1.80), (0.28, 0.28, 0.24), color=obs_l, mat_id=MAT_IRON)
        make_cone(parts, (sx * 0.82, 0, 2.04), 0.09, 0.01, 0.32, (0, sx * 0.55, 0), verts=8, color=gold, mat_id=MAT_IRON)
        ab = 3 if sx < 0 else 4
        fb = 10 if sx < 0 else 11
        make_limb(parts, (sx * 0.66, 0, 1.66), (sx * 0.69, -0.11, 1.35), 0.15, 0.13, color=obs_m, mat_id=MAT_IRON, bone=ab)
        make_limb(parts, (sx * 0.69, -0.11, 1.35), (sx * 0.72, -0.22, 1.04), 0.11, 0.09, color=obs_m, mat_id=MAT_IRON, bone=fb)

    # Gauntlet hands: left open, right gripping the greatsword handle; toe caps
    make_hand(parts, (-0.73, -0.24, 0.96), -1, obs_m, mat_id=MAT_IRON)
    make_grip(parts, 0.78, -0.28, 1.00, 1, obs_m, mat_id=MAT_IRON)
    for sx in (-1, 1):
        make_toes(parts, sx * 0.30, obs_d, mat_id=MAT_IRON)

    # Horned obsidian helm + molten eyes
    make_ellipsoid(parts, (0, 0, 2.16), (0.27, 0.28, 0.30), color=obs_l, mat_id=MAT_IRON)
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.11, -0.24, 2.18), (0.055, 0.04, 0.04), color=hot, emissive=3.4)
        horn_pts = [(sx * 0.20, 0.0, 2.28), (sx * 0.44, -0.06, 2.48), (sx * 0.50, -0.18, 2.74)]
        make_curved_tube(parts, horn_pts, [0.08, 0.055, 0.015], segs=10, color=gold, mat_id=MAT_IRON)

    # Massive blazing greatsword held upright on right
    make_box(parts, (0.78, -0.28, 0.88), (0.08, 0.08, 0.44), bevel=0.01, color=obs_d, mat_id=MAT_IRON)
    make_box(parts, (0.78, -0.28, 1.12), (0.44, 0.10, 0.09), bevel=0.02, color=gold, mat_id=MAT_IRON)
    make_box(parts, (0.78, -0.28, 1.98), (0.16, 0.05, 1.64), bevel=0.02, color=fire, mat_id=MAT_ORGANIC, emissive=2.6)
    make_cone(parts, (0.78, -0.28, 2.94), 0.10, 0.005, 0.32, color=hot, mat_id=MAT_ORGANIC, emissive=3.2)

    # Crown of back spikes and a gold-trimmed cape hem
    for i, (sy, sz) in enumerate(((0.30, 1.95), (0.38, 1.60), (0.42, 1.25))):
        make_cone(parts, (0, sy, sz), 0.085, 0.008, 0.34 - i * 0.05, (-0.45, 0, 0), verts=8, color=gold, mat_id=MAT_IRON)
    make_box(parts, (0, 0.40, 0.30), (0.66, 0.05, 0.08), (0.14, 0, 0), bevel=0.01, color=gold, mat_id=MAT_IRON)

    export_vmesh("warden", parts)


if __name__ == "__main__":
    build_rat()
    build_hound()
    build_moth()
    build_crow()
    build_eel()
    build_pilgrim()
    build_sentinel()
    build_warden()
    print("All 8 Blender monster meshes built successfully.")
