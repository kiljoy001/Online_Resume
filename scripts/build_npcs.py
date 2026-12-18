import os
import math
import struct
import bpy
from mathutils import Vector, Matrix, Euler

OUT_DIR = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
os.makedirs(OUT_DIR, exist_ok=True)

MAT_ORGANIC = 15
ANIM_BREATHE = 1


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_part(parts, obj, color, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=0.55, smooth=False, bone=None):
    if bone is not None:
        obj["bone"] = int(bone)
    bpy.context.view_layer.objects.active = obj
    for poly in obj.data.polygons:
        poly.use_smooth = bool(smooth)
    parts.append((obj, color, float(MAT_ORGANIC), float(emissive), float(anim_tag), float(anim_amp)))
    return obj


def ellip(parts, loc, scale, rot=(0, 0, 0), segs=28, rings=20,
          color=(0.5, 0.4, 0.3), emissive=0.0, anim_amp=0.55, bone=None):
    # Real smooth UV sphere. Radius 0.91 keeps the old 1.82-unit extent.
    bpy.ops.mesh.primitive_uv_sphere_add(segments=max(8, segs), ring_count=max(6, rings), radius=0.91, location=loc)
    obj = bpy.context.view_layer.objects.active
    obj.scale = scale
    obj.rotation_euler = rot
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp, smooth=True, bone=bone)


def cone(parts, loc, r1, r2, depth, rot=(0, 0, 0), verts=24,
         color=(0.5, 0.4, 0.3), emissive=0.0, anim_amp=0.55, smooth=False):
    bpy.ops.mesh.primitive_cone_add(vertices=max(6, verts), radius1=r1, radius2=r2, depth=depth, location=loc)
    obj = bpy.context.view_layer.objects.active
    obj.rotation_euler = rot
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp, smooth=smooth)


def limb(parts, p0, p1, r0, r1, verts=20, color=(0.5, 0.4, 0.3), emissive=0.0, anim_amp=0.55, bone=None):
    v0, v1 = Vector(p0), Vector(p1)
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
    add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp, smooth=True, bone=bone)
    # Ball joints at both ends so hips, knees and ankles do not crack open.
    # Long thin shafts (spears, staffs) get no joint balls: their end
    # balls would be bone-classified as legs and fly off during a walk.
    if min(r0, r1) >= 0.03 and length <= 1.4:
        dvn = dv.normalized()
        for p, r, is_end in ((v0, r0, False), (v1, r1, True)):
            s = (r * 1.18) / 0.91
            c = p - dvn * (r * 0.35) if is_end else p
            sz = s * (0.78 if is_end else 1.0)
            ellip(parts, (c.x, c.y, c.z), (s, s, sz), color=color, emissive=emissive, anim_amp=anim_amp, bone=bone)
    return obj


def box(parts, loc, scale, rot=(0, 0, 0), bevel=0.03, color=(0.5, 0.5, 0.5), emissive=0.0, anim_amp=0.55):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.view_layer.objects.active
    obj.scale = scale
    obj.rotation_euler = rot
    if bevel > 0:
        mod = obj.modifiers.new(name="Bevel", type="BEVEL")
        mod.width = min(bevel, 0.30 * min(abs(s) for s in scale))
        mod.segments = 2
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp)


def create_humanoid_armature(name, max_h, segmap=None):
    """Create a real 8-bone Blender Armature (Pelvis, Spine, Head, L/R Arm, L/R Leg, Cape)."""
    arm = bpy.data.armatures.new(f"{name}_Armature")
    arm_obj = bpy.data.objects.new(f"{name}_Rig", arm)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.edit_bones
    h = max(1.0, max_h)
    specs = [
        ("Pelvis", (0.0, 0.0, h * 0.46), (0.0, 0.0, h * 0.56), None),
        ("Spine",  (0.0, 0.0, h * 0.56), (0.0, 0.0, h * 0.78), "Pelvis"),
        ("Head",   (0.0, 0.0, h * 0.78), (0.0, 0.0, h * 0.98), "Spine"),
        ("Arm_L",  (-0.22, 0.0, h * 0.74), (-0.34, 0.0, h * 0.46), "Spine"),
        ("Arm_R",  (0.22, 0.0, h * 0.74),  (0.34, 0.0, h * 0.46),  "Spine"),
        ("Leg_L",  (-0.12, 0.0, h * 0.46), (-0.12, 0.0, h * 0.25), "Pelvis"),
        ("Leg_R",  (0.12, 0.0, h * 0.46),  (0.12, 0.0, h * 0.25),  "Pelvis"),
        ("Cape",   (0.0, 0.18, h * 0.70),  (0.0, 0.28, h * 0.20),  "Spine"),
        ("Shin_L", (-0.12, 0.0, h * 0.25), (-0.12, 0.0, 0.02),     "Leg_L"),
        ("Shin_R", (0.12, 0.0, h * 0.25),  (0.12, 0.0, 0.02),      "Leg_R"),
        ("Forearm_L", (-0.34, 0.0, h * 0.46), (-0.38, 0.0, h * 0.24), "Arm_L"),
        ("Forearm_R", (0.34, 0.0, h * 0.46),  (0.38, 0.0, h * 0.24),  "Arm_R"),
        ("Foot_L", (-0.12, 0.0, h * 0.045), (-0.12, -0.15, h * 0.012), "Shin_L"),
        ("Foot_R", (0.12, 0.0, h * 0.045),  (0.12, -0.15, h * 0.012),  "Shin_R"),
    ]
    if segmap is not None:
        # True joint pivots (game space) measured from a real
        # rig: clips then rotate about the actual hip, knee,
        # shoulder and elbow, not proportion guesses.
        parents = {n: p for n, _hd, _tl, p in specs}
        specs = []
        for n in BONE_ORDER:
            (hx, hy, hz), (tx, ty, tz) = segmap[n]
            specs.append((n, (hx, -hz, hy), (tx, -tz, ty), parents[n]))
    bones = {}
    for bname, head, tail, parent in specs:
        b = eb.new(bname)
        b.head = head
        b.tail = tail
        # Roll every bone so its local X is the body's side-to-side
        # axis: the clip keys swing limbs with Euler X.  Blender's
        # automatic roll on the measured MPFB joints tilted local X
        # (the arms' by ~60 degrees), so the walk swung legs across
        # each other and twisted arms about the vertical.
        ydir = (Vector(tail) - Vector(head)).normalized()
        xdir = Vector((1.0, 0.0, 0.0))
        xdir = xdir - ydir * xdir.dot(ydir)
        if xdir.length > 1e-4:
            b.align_roll(xdir.normalized().cross(ydir))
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


BONE_ORDER = ["Pelvis", "Spine", "Head", "Arm_L", "Arm_R", "Leg_L", "Leg_R", "Cape", "Shin_L", "Shin_R", "Forearm_L", "Forearm_R", "Foot_L", "Foot_R"]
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

def walk_limb_geom():
    """Per-model limb corrections for the walk, in degrees of Euler Z.

    The MPFB bind pose stands wide with the arms held ~43 degrees out,
    and the walk inherited that: feet landed ~0.4 m apart and the arms
    swung like wings, a waddle.  Euler Z on a limb (after the roll fix
    its local Z is the body's back axis) swings it about that axis, so
    these angles bring the legs in until the feet land just inside the
    hips, level the feet again, and let the arms hang relaxed.
    """
    try:
        segs = BONE_SEGS
    except NameError:
        return None
    if not segs or len(segs) < 14:
        return None

    def tilt(a, b):
        # Signed angle of a->b from straight down, + toward +x.
        return math.degrees(math.atan2(b[0] - a[0], a[1] - b[1]))

    def leg_add(hip, ank):
        # Feet land at ~45% of the hip-joint offset from the midline:
        # a natural ~0.1 m step width instead of a straddle.
        want = math.degrees(math.atan2(hip[0] * 0.45 - hip[0], hip[1] - ank[1]))
        return tilt(hip, ank) - want

    def arm_add(sho, elb, rest=18.0):
        a = tilt(sho, elb)
        return a - math.copysign(rest, a) if abs(a) > rest else 0.0

    def foot_level(seg, add):
        # Undo the leg's roll at the foot: rotate -add about the body's
        # back axis (Blender +Y), written in the foot bone's rest frame.
        (hx, hy, hz), (tx, ty, tz) = seg
        d = Vector((tx - hx, -(tz - hz), ty - hy)).normalized()
        x = Vector((1.0, 0.0, 0.0))
        x = (x - d * x.dot(d)).normalized()
        z = x.cross(d)
        return (0.0, -add * d.y, -add * z.y)

    out = {}
    for side, leg, shin, foot, arm in (("L", 5, 8, 12, 3), ("R", 6, 9, 13, 4)):
        add = leg_add(segs[leg][0], segs[shin][1])
        out["leg" + side] = add
        out["foot" + side] = foot_level(segs[foot], add)
        out["arm" + side] = arm_add(segs[arm][0], segs[arm][1])
    return out


def clip_keys(archetype="humanoid", clip="idle", leggeom=None):
    """Blender-authored keyframes: (duration_seconds, [(time, pose), ...])."""
    S = math.sin
    if clip == "idle":
        dur = 2.4
        keys = []
        for i in range(9):
            t = i * dur / 8
            ph = t / dur * math.tau
            if archetype == "flyer":
                keys.append((t, _pose({
                    "Arm_L": ((0, 0, 26 * S(ph * 2)), (0, 0, 0)),
                    "Arm_R": ((0, 0, -26 * S(ph * 2)), (0, 0, 0)),
                    "Head": ((5 * S(ph), 8 * S(ph * 0.5), 0), (0, 0, 0)),
                    "Cape": ((6 * S(ph * 2 - 0.6), 0, 0), (0, 0, 0)),
                    "Pelvis": ((0, 0, 0), (0, 0.015 * S(ph * 2), 0)),
                })))
            elif archetype == "quadruped":
                keys.append((t, _pose({
                    "Spine": ((2.2 * S(ph), 0, 0), (0, 0, 0)),
                    "Head": ((4 * S(ph + 0.5), 10 * S(ph * 0.5), 0), (0, 0, 0)),
                    "Cape": ((0, 14 * S(ph * 1.5), 4 * S(ph)), (0, 0, 0)),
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
                    "Cape": ((5 * S(ph - 0.7), 5 * S(ph * 0.5), 0), (0, 0, 0)),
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
        _lg = leggeom or (0.50, 0.25, 0.245, 0.045)
        HIP_H, L1, L2, ANK_H = _lg[:4]
        # Shoe toe / heel reach ahead of / behind the ankle.
        TOE_L, HEEL_L = _lg[4:6] if len(_lg) >= 6 else (0.0, 0.0)

        def ankle_floor(fw):
            # Lowest ankle height at which the shoe clears the floor
            # with the foot pitched fw degrees (+ toe down): the toe
            # binds at push-off, the heel at heel strike.  The ankle
            # used to be let down to 70% of its height and the toes
            # buried 3-7 cm in the ground; raising it lifts the heel
            # and bends the knee, a real toe-off.
            a = math.radians(fw)
            return max(ANK_H * math.cos(a) + TOE_L * math.sin(a),
                       ANK_H * math.cos(a) - HEEL_L * math.sin(a))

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
            # Rocketbox stance (foot flat) reads 34.7-36.5 degrees, so
            # 35 is flat: heel strike then lands ~15 degrees toe-up.
            fw = (rb_walk_sample(cyc, "foot" + side + "_pitch") - 35.0) * 0.7
            fw = max(-20.0, min(45.0, fw))
            ay = max(ankle_floor(fw), ay)
            return leg_solve(ax, ay, hip_h, fw)

        dur = RB_WALK_DUR
        lg = walk_limb_geom() or {"legL": 0.0, "legR": 0.0, "armL": 0.0, "armR": 0.0,
                                  "footL": (0.0, 0.0, 0.0), "footR": (0.0, 0.0, 0.0)}
        print("walk limb geom:", {k: (round(v, 1) if isinstance(v, float) else tuple(round(a, 1) for a in v)) for k, v in lg.items()})
        keys = []
        for i in range(33):
            t = i * dur / 32
            ph = t / dur * math.tau
            cyc = (t / dur) % 1.0
            # No constant pelvis drop: against the real floor it only
            # bent both knees through stance (the crouched walk).
            peff = rb_walk_sample(cyc, "pelvis_dy") * 0.875
            # The IK hip height must match the pelvis bone's
            # own dip exactly; solving for a shallower hip
            # than the bone delivers drove the shoes ~2 cm
            # into the floor at the dip.
            hip_h = HIP_H + peff
            hip_l, knee_l, foot_l = leg_from_table(cyc, "L", hip_h)
            hip_r, knee_r, foot_r = leg_from_table(cyc, "R", hip_h)
            keys.append((t, _pose({
                # The thigh angles in so the feet land inside
                # the hips, and the shin counter-rolls by the
                # same amount: the foot keeps a clean pitch
                # axis and a constant lane instead of inheriting
                # the tilt (which scissored the feet and hid
                # the toe-off).
                "Leg_L": ((hip_l, 0, lg["legL"] * 1.6), (0, 0, 0)),
                "Leg_R": ((hip_r, 0, lg["legR"] * 1.6), (0, 0, 0)),
                "Shin_L": ((knee_l, 0, -lg["legL"] * 1.6), (0, 0, 0)),
                "Shin_R": ((knee_r, 0, -lg["legR"] * 1.6), (0, 0, 0)),
                "Foot_L": ((foot_l, 0, 0), (0, 0, 0)),
                "Foot_R": ((foot_r, 0, 0), (0, 0, 0)),
                "Arm_L": ((-rb_walk_sample(cyc, "armL"), 0, lg["armL"]), (0, 0, 0)),
                "Arm_R": ((-rb_walk_sample(cyc, "armR"), 0, lg["armR"]), (0, 0, 0)),
                "Forearm_L": ((-rb_walk_sample(cyc, "foreL"), 0, 0), (0, 0, 0)),
                "Forearm_R": ((-rb_walk_sample(cyc, "foreR"), 0, 0), (0, 0, 0)),
                # The pelvis only bobs: the leg IK is solved in the
                # sagittal plane, so any pelvis roll, yaw or side
                # shift is inherited by both legs and slides the
                # planted feet sideways (they scissored across
                # each other).  The body sway rides on the spine.
                "Spine": ((5.0, -0.5 * S(ph), -6.3 * C(ph)), (-0.022 * C(ph), 0, 0)),
                "Head": ((-4 - 1.5 * C(2 * ph), 2.5 * S(ph), 1.2 * C(ph)), (0, 0, 0)),
                "Cape": ((7 * S(ph - 0.55), 5 * S(ph - 0.3), 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, peff, 0.004 * S(2 * ph))),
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
                "Cape": ((-10, 0, 0), (0, 0, 0)),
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
                "Cape": ((-8, 0, 0), (0, 0, 0)),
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
                "Cape": ((-12, 0, 0), (0, 0, 0)),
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
                "Cape": ((8, 0, 0), (0, 0, 0)),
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
                "Cape": ((12, 0, 0), (0, 0, 0)),
                "Pelvis": ((0, 0, 0), (0, 0.005, -0.075)),
            })),
            (0.50, _pose({})),
        ]
        return 0.50, keys
    return 1.0, [(0.0, _pose({}))]




def author_clips(arm_obj, archetype, ground=None, foot=None):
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
        # The real floor (lowest mesh point) when the exporter knows
        # it; the old guess sat 5-8 cm below it.
        _g = ground if ground is not None else min(p[1] for _s in BONE_SEGS for p in _s) - 0.05
        _top = BONE_SEGS[2][1][1] - _g
        if _top > 0.1:
            leggeom = ((BONE_SEGS[5][0][1] - _g) / _top,
                       math.dist(BONE_SEGS[5][0], BONE_SEGS[5][1]) / _top,
                       math.dist(BONE_SEGS[8][0], BONE_SEGS[8][1]) / _top,
                       (BONE_SEGS[8][1][1] - _g) / _top)
            if foot:
                leggeom = leggeom + (foot[0] / _top, foot[1] / _top)
    except Exception:
        leggeom = None
    clips = {}
    clip_names = ["idle", "walk", "attack", "thrust", "smash", "shoot", "cast", "hit"]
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



def assign_bone_id(cx, cy, cz, max_h, anim_tag):
    """Map part centroid (in exported Y-up coords) to skeletal bone index 0..7."""
    h = max(0.8, max_h)
    ny = cy / h
    if (ny >= 0.78 or cy >= 1.28) and abs(cx) < 0.24:
        return 2  # Head (absolute floor: tall staffs inflate max_h, splitting hat from head)
    if cz < -0.18 and ny < 0.78:
        return 7  # Cape / Pack
    if ny < 0.46:
        if cx < -0.02:
            return 5  # Leg_L
        if cx > 0.02:
            return 6  # Leg_R
        return 0  # Pelvis
    if cx < -0.17:
        return 3  # Arm_L
    if cx > 0.17:
        return 4  # Arm_R
    return 1  # Spine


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
    ws[primary] += ws[primary] + max(ws)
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


# MPFB game_engine vertex groups -> our twelve bones.
GROUP_BONE = {
    "pelvis": 0, "spine_01": 0,
    "spine_02": 1, "spine_03": 1,
    "neck_01": 2, "head": 2,
    "clavicle_l": 3, "upperarm_l": 3,
    "lowerarm_l": 10, "hand_l": 10,
    "clavicle_r": 4, "upperarm_r": 4,
    "lowerarm_r": 11, "hand_r": 11,
    "thigh_l": 5, "calf_l": 8, "foot_l": 12,
    "thigh_r": 6, "calf_r": 9, "foot_r": 13,
    # Toes ride the foot.  Unmapped, toe-only verts fell back to the
    # pelvis and stayed on the ground, a sliver from the lifted shoe.
    "ball_l": 12, "ball_r": 13,
}

def _group_skin(eval_obj, vert):
    acc = {}
    for g in vert.groups:
        b = GROUP_BONE.get(eval_obj.vertex_groups[g.group].name)
        if b is not None and g.weight > 0.001:
            acc[b] = acc.get(b, 0.0) + g.weight
    # Fingers and toes follow the hand / shin they hang from.
    for g in vert.groups:
        nm = eval_obj.vertex_groups[g.group].name
        if nm.startswith(("index_", "middle_", "ring_", "pinky_", "thumb_")):
            b = 10 if nm.endswith("_l") else 11
            acc[b] = acc.get(b, 0.0) + g.weight
    top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
    tot = sum(w for _b, w in top)
    if tot <= 0:
        return (0, 0, 0, 0), (1.0, 0.0, 0.0, 0.0)
    idx = [b for b, _w in top] + [0] * (4 - len(top))
    wts = [w / tot for _b, w in top] + [0.0] * (4 - len(top))
    return tuple(idx), tuple(wts)

def _transfer_groups(src_obj, dst_obj):
    # Weight transfer: clothes are fitted to the body surface,
    # so each clothing vertex takes the rig weights of the
    # nearest body vertex.
    from mathutils import kdtree
    src_vg = src_obj.vertex_groups
    kd = kdtree.KDTree(len(src_obj.data.vertices))
    for i, v in enumerate(src_obj.data.vertices):
        kd.insert(src_obj.matrix_world @ v.co, i)
    kd.balance()
    made = {}
    for i, v in enumerate(dst_obj.data.vertices):
        _co, si, _d = kd.find(dst_obj.matrix_world @ v.co)
        for g in src_obj.data.vertices[si].groups:
            nm = src_vg[g.group].name
            if nm not in made:
                made[nm] = dst_obj.vertex_groups.new(name=nm)
            made[nm].add([i], g.weight, "REPLACE")

def _plant_feet(clips, finals, clip="walk", foot_bones=(12, 13), tol=0.004):
    """Keep the shoes on the floor through the walk.

    The leg IK places the ankle, but the foot angle comes from a
    table, and in stance the toes dug 3-7 cm under the floor.  Per
    frame, tilt each foot bone about its posed ankle by the smallest
    angle (about the lateral axis) that brings its lowest vertex up
    to the ground (y = 0 after grounding).  Feet are leaf bones, so
    nothing else moves.
    """
    import numpy as np
    from mathutils import Quaternion
    if clip not in clips:
        return
    pos, idx, wts = [], [], []
    for f in finals:
        for i, (wx, wy, wz, _nx, _ny, _nz) in enumerate(f["verts"]):
            if f.get("skins"):
                sidx, swts = f["skins"][i]
            else:
                sidx, swts = skin_weights((wx, wy, wz), f["prims"][i], f["rigid"])
            if not any(b in foot_bones and w > 0.001 for b, w in zip(sidx, swts)):
                continue
            pos.append((wx, wy, wz))
            idx.append(sidx)
            wts.append(swts)
    if not pos:
        return
    P = np.array(pos)
    IDX = np.array(idx).round().astype(int)
    W = np.array(wts)
    nb = len(BONE_ORDER)

    def mats(row):
        out = []
        for b in range(nb):
            o = b * 7
            R = np.array(Quaternion(row[o:o + 4]).to_matrix())
            out.append((R, np.array(row[o + 4:o + 7])))
        return out

    def posed_y(M):
        y = np.zeros(len(P))
        for k in range(4):
            Rs = np.array([M[b][0][1] for b in IDX[:, k]])
            ts = np.array([M[b][1][1] for b in IDX[:, k]])
            y += W[:, k] * (np.einsum("ij,ij->i", Rs, P) + ts)
        return y

    _dur, frames = clips[clip]
    angles = sorted((a for a in range(-40, 41)), key=abs)
    for row in frames:
        M = mats(row)
        for fb in foot_bones:
            mine = (IDX == fb) & (W > 0.5)
            mine = mine.any(axis=1)
            if not mine.any() or posed_y(M)[mine].min() >= -tol:
                continue
            R, t = M[fb]
            ank = R @ np.array(BONE_SEGS[fb][0]) + t
            best = None
            for a in angles:
                c, s_ = math.cos(math.radians(a)), math.sin(math.radians(a))
                A = np.array([[1, 0, 0], [0, c, -s_], [0, s_, c]])
                M2 = list(M)
                M2[fb] = (A @ R, A @ (t - ank) + ank)
                low = posed_y(M2)[mine].min()
                if best is None or low > best[1] + 1e-4:
                    best = (a, low, M2[fb])
                if low >= -tol:
                    best = (a, low, M2[fb])
                    break
            R2, t2 = best[2]
            q = Matrix(R2.tolist()).to_quaternion()
            o = fb * 7
            row[o:o + 7] = [q.w, q.x, q.y, q.z, float(t2[0]), float(t2[1]), float(t2[2])]
            M[fb] = (R2, t2)


def export_vmesh(name, parts, sculpt=True, rigsegs=None):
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
        p_skins = None
        part_smooth = any(p.use_smooth for p in me.polygons)
        if part_smooth:
            if obj.get("usegroups"):
                p_skins = []
            for vert in me.vertices:
                vn = (nm @ vert.normal).normalized()
                v = wm @ vert.co
                wx, wy, wz = v.x, v.z, -v.y
                if wy < min_y:
                    min_y = wy
                if wy > max_y:
                    max_y = wy
                p_verts.append((wx, wy, wz, vn.x, vn.z, -vn.y))
                if p_skins is not None:
                    p_skins.append(_group_skin(eval_obj, vert))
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
                            int(forced) if forced is not None else -1, part_smooth,
                            p_skins))
        eval_obj.to_mesh_clear()

    y_shift = -min_y if min_y < 1e8 else 0.0
    total_h = max(0.8, (max_y - min_y) if max_y > min_y else 1.6)
    arm_obj = create_humanoid_armature(name, total_h, rigsegs)
    # Shoe extent around the ankle (game z is forward), from the
    # verts the rig gives to the feet.
    foot = None
    try:
        toes, heels = [], []
        for fb in (12, 13):
            ank = BONE_SEGS[fb][0]
            zs = [v[2] for pm in part_meshes if pm[9]
                  for v, sk in zip(pm[0], pm[9]) if sk[0][0] == fb and v[1] < ank[1]]
            if zs:
                toes.append(max(zs) - ank[2])
                heels.append(ank[2] - min(zs))
        if toes:
            foot = (sum(toes) / len(toes), sum(heels) / len(heels))
            print(f"{name}: shoe toe {foot[0]:.3f} m, heel {foot[1]:.3f} m")
    except Exception:
        foot = None
    clips = author_clips(arm_obj, "humanoid", ground=min_y if min_y < 1e8 else None, foot=foot)
    # The verts are grounded by y_shift below; the clip bone
    # deltas must be grounded the same way, or every rotation
    # pivots around the unshifted origin near the ground and
    # the legs fold into a squat.
    if y_shift:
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
    for p_verts, p_tris, color, mat_id, emissive, anim_tag, anim_amp, forced, part_smooth, p_skins in part_meshes:
        if not p_verts:
            continue
        cx = sum(v[0] for v in p_verts) / len(p_verts)
        cy = sum(v[1] + y_shift for v in p_verts) / len(p_verts)
        cz = sum(v[2] for v in p_verts) / len(p_verts)
        dims = sorted((max(v[i] for v in p_verts) - min(v[i] for v in p_verts) for i in range(3)), reverse=True)
        rigid = dims[0] > 3.2 * max(0.01, dims[1]) and dims[2] < 0.10
        bone_id = assign_bone_id(cx, cy, cz, total_h, anim_tag)
        if forced >= 0:
            bone_id = forced
        sverts, rgbs = [], []
        for (wx, wy, wz, nx, ny, nz) in p_verts:
            wy += y_shift
            sverts.append((wx, wy, wz, nx, ny, nz))
            rgbs.append(_paint_rgb(color, emissive, wx, wy, wz, ny, total_h))
        prims = [bone_id] * len(sverts)
        if p_skins:
            # Primary bone per vertex from the real weights.
            prims = [s[0][0] for s in p_skins]
        finals.append({
            "verts": sverts, "tris": p_tris, "rgbs": rgbs,
            "field": (mat_id, emissive, anim_tag, anim_amp),
            "fields": None, "prims": prims,
            "skins": p_skins,
            "rigid": rigid, "pervert": False,
            "sculpt": part_smooth and dims[2] >= 0.085 and dims[0] >= 0.16 and not rigid,
        })

    if sculpt:
        finals = _sculpt_finals(name, finals)
    bake_uvs = _bake_finals(name, finals)
    _plant_feet(clips, finals)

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
            if f.get("skins"):
                sidx, swts = f["skins"][i]
            else:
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

def make_hand(parts, center, sx, color, emissive=0.0):
    fb = 10 if sx < 0 else 11
    cx, cy, cz = center
    ellip(parts, center, (0.062, 0.050, 0.075), segs=14, rings=10, color=color, emissive=emissive, bone=fb)
    for i in range(4):
        fx = cx + (i - 1.5) * 0.029
        limb(parts, (fx, cy - 0.040, cz - 0.01), (fx, cy - 0.075, cz - 0.105), 0.014, 0.010, color=color, emissive=emissive, bone=fb)
    # Thumb on the inner (midline) side, as on a real hand.
    limb(parts, (cx - sx * 0.052, cy - 0.008, cz - 0.008), (cx - sx * 0.092, cy - 0.060, cz - 0.062), 0.015, 0.011, color=color, emissive=emissive, bone=fb)



def make_grip(parts, shaft_x, shaft_y, z, sx, color, emissive=0.0):
    # Hand gripping a vertical shaft, fingers curled front-to-back around it.
    fb = 10 if sx < 0 else 11
    ellip(parts, (shaft_x - sx * 0.042, shaft_y, z), (0.050, 0.055, 0.068), segs=14, rings=10, color=color, emissive=emissive, bone=fb)
    for i in range(4):
        fz = z + (i - 1.5) * 0.026
        limb(parts, (shaft_x - sx * 0.009, shaft_y - 0.044, fz), (shaft_x + sx * 0.044, shaft_y - 0.027, fz), 0.012, 0.010, color=color, emissive=emissive, bone=fb)
        limb(parts, (shaft_x + sx * 0.044, shaft_y - 0.027, fz), (shaft_x + sx * 0.033, shaft_y + 0.031, fz), 0.010, 0.009, color=color, emissive=emissive, bone=fb)
    limb(parts, (shaft_x - sx * 0.027, shaft_y - 0.036, z - 0.050), (shaft_x - sx * 0.011, shaft_y - 0.047, z + 0.041), 0.012, 0.010, color=color, emissive=emissive, bone=fb)

def make_head(parts, cz, skin, hair=None, beard=None, eyecolor=(0.08, 0.06, 0.06), emissive=0.0):
    # A head that reads as a head: long skull, a jaw, a nose, eyes
    # set into the front.  Hair is a cap over the top and back only,
    # so it never swallows the face the way a hood sphere did.
    ellip(parts, (0.0, 0.0, cz), (0.105, 0.115, 0.135), color=skin, bone=2)
    ellip(parts, (0.0, -0.035, cz - 0.095), (0.075, 0.075, 0.065), color=skin, bone=2)
    limb(parts, (0.0, -0.105, cz + 0.01), (0.0, -0.135, cz - 0.03), 0.016, 0.009, color=skin, bone=2)
    for sx in (-0.042, 0.042):
        ellip(parts, (sx, -0.108, cz + 0.022), (0.015, 0.010, 0.014), color=eyecolor, emissive=emissive, bone=2)
    if hair is not None:
        ellip(parts, (0.0, 0.028, cz + 0.045), (0.112, 0.118, 0.115), color=hair, bone=2)
    if beard is not None:
        ellip(parts, (0.0, -0.055, cz - 0.115), (0.070, 0.055, 0.075), color=beard, bone=2)


def make_toes(parts, foot_x, color):
    sb = 8 if foot_x < 0 else 9
    for i, dx in enumerate((-0.050, -0.017, 0.017, 0.050)):
        r = 0.027 if i in (1, 2) else 0.022
        ellip(parts, (foot_x + dx, -0.135, 0.036), (r, r * 1.3, 0.030), segs=12, rings=8, color=color, bone=sb)


# ------------------------------------------------------------------ 1. Town Watch Guard
def build_guard():
    clear_scene()
    parts = []
    steel = (0.20, 0.32, 0.40)
    steel_hi = (0.52, 0.66, 0.74)
    tabard = (0.40, 0.05, 0.11)
    leather = (0.24, 0.15, 0.09)
    gold = (0.86, 0.68, 0.28)
    skin = (0.76, 0.60, 0.48)

    # Armored boots & greaves: thigh and shin split at the knee
    for sx in (-0.13, 0.13):
        lb = 5 if sx < 0 else 6
        sb = 8 if sx < 0 else 9
        limb(parts, (sx, 0.0, 0.40), (sx, 0.0, 0.72), 0.085, 0.095, color=steel, anim_amp=0.1, bone=lb)
        limb(parts, (sx, 0.0, 0.04), (sx, 0.0, 0.40), 0.070, 0.085, color=steel, anim_amp=0.1, bone=sb)
        ellip(parts, (sx, -0.05, 0.06), (0.08, 0.12, 0.06), color=leather, anim_amp=0.0, bone=sb)
    # Chainmail hauberk + crimson town-watch tabard
    cone(parts, (0.0, 0.0, 0.96), 0.25, 0.21, 0.56, color=tabard, smooth=True)
    ellip(parts, (0.0, 0.0, 1.18), (0.24, 0.17, 0.24), color=steel)
    box(parts, (0.0, -0.15, 1.16), (0.22, 0.06, 0.34), bevel=0.015, color=tabard)
    box(parts, (0.0, -0.18, 1.18), (0.08, 0.02, 0.14), bevel=0.005, color=gold)
    # Leather belt + brass buckle
    cone(parts, (0.0, 0.0, 0.92), 0.23, 0.22, 0.08, color=leather)
    box(parts, (0.0, -0.22, 0.92), (0.08, 0.04, 0.07), bevel=0.01, color=gold)
    # Steel pauldrons + arms (kept close to the shoulder line)
    for sx in (-1, 1):
        ellip(parts, (sx * 0.28, 0.0, 1.33), (0.125, 0.12, 0.095), color=steel_hi)
        ab = 3 if sx < 0 else 4
        fb = 10 if sx < 0 else 11
        limb(parts, (sx * 0.29, 0.0, 1.28), (sx * 0.30, -0.03, 1.06), 0.075, 0.070, color=steel, bone=ab)
        limb(parts, (sx * 0.30, -0.03, 1.06), (sx * 0.31, -0.06, 0.86), 0.065, 0.058, color=steel, bone=fb)
        ellip(parts, (sx * 0.31, -0.08, 0.82), (0.06, 0.06, 0.06), color=leather, bone=fb)
    make_hand(parts, (-0.31, -0.09, 0.80), -1, leather)
    make_grip(parts, 0.34, -0.10, 0.84, 1, leather)
    for sx in (-0.13, 0.13):
        make_toes(parts, sx, leather)
    # Head, an open sallet that leaves the face visible, and a
    # short crimson crest (the old closed helm read as a balloon).
    make_head(parts, 1.47, skin)
    ellip(parts, (0.0, 0.05, 1.575), (0.110, 0.116, 0.090), color=steel_hi, bone=2)
    box(parts, (0.0, -0.115, 1.44), (0.018, 0.02, 0.10), bevel=0.004, color=steel_hi)
    ellip(parts, (0.0, 0.05, 1.665), (0.032, 0.10, 0.05), color=tabard, bone=2)
    # Crimson watch cape hanging behind the shoulders (cape bone whips it in-engine)
    box(parts, (0.0, 0.20, 1.02), (0.40, 0.05, 0.78), (0.10, 0, 0), bevel=0.015, color=tabard)
    box(parts, (0.0, 0.225, 0.66), (0.40, 0.04, 0.06), bevel=0.01, color=gold)
    # Vertical steel halberd held in right hand
    limb(parts, (0.34, -0.10, 0.02), (0.34, -0.10, 2.08), 0.025, 0.025, verts=8, color=leather, anim_amp=0.2)
    cone(parts, (0.34, -0.10, 2.18), 0.04, 0.005, 0.22, verts=6, color=steel_hi, anim_amp=0.2)
    box(parts, (0.42, -0.10, 1.98), (0.14, 0.02, 0.20), bevel=0.005, color=steel_hi, anim_amp=0.2)

    export_vmesh("npc_guard", parts)


# ------------------------------------------------------------------ 2. Market Merchant
def build_merchant():
    clear_scene()
    parts = []
    burgundy = (0.28, 0.09, 0.30)
    cream = (0.60, 0.52, 0.40)
    fur = (0.36, 0.25, 0.16)
    gold = (0.90, 0.72, 0.26)
    skin = (0.78, 0.62, 0.50)

    # Merchant legs and boots below the coat hem (the old coat ran
    # to the floor and read as a dress).
    for sx in (-0.11, 0.11):
        lb = 5 if sx < 0 else 6
        sb = 8 if sx < 0 else 9
        limb(parts, (sx, 0.0, 0.16), (sx, 0.0, 0.34), 0.068, 0.078, color=fur, anim_amp=0.1, bone=lb)
        limb(parts, (sx, 0.0, 0.03), (sx, 0.0, 0.16), 0.058, 0.066, color=fur, anim_amp=0.1, bone=sb)
        ellip(parts, (sx, -0.04, 0.06), (0.08, 0.12, 0.06), color=fur, anim_amp=0.0)
    cone(parts, (0.0, 0.0, 0.74), 0.27, 0.23, 0.92, color=burgundy, smooth=True)
    # Cream apron/vest front + fur collar
    box(parts, (0.0, -0.18, 0.86), (0.20, 0.08, 0.62), bevel=0.02, color=cream)
    ellip(parts, (0.0, 0.0, 1.24), (0.21, 0.17, 0.075), color=fur)
    # Belt + coin pouch
    cone(parts, (0.0, 0.0, 0.82), 0.28, 0.27, 0.08, color=fur)
    ellip(parts, (0.22, -0.14, 0.78), (0.07, 0.06, 0.09), color=gold)
    # Arms welcomingly slightly forward
    for sx in (-1, 1):
        ab = 3 if sx < 0 else 4
        fb = 10 if sx < 0 else 11
        limb(parts, (sx * 0.25, 0.0, 1.18), (sx * 0.265, -0.07, 1.03), 0.08, 0.072, color=burgundy, bone=ab)
        limb(parts, (sx * 0.265, -0.07, 1.03), (sx * 0.28, -0.14, 0.88), 0.065, 0.056, color=burgundy, bone=fb)
        ellip(parts, (sx * 0.28, -0.16, 0.84), (0.06, 0.06, 0.06), color=skin, bone=fb)
        make_hand(parts, (sx * 0.28, -0.17, 0.82), sx, skin)
    for sx in (-0.12, 0.12):
        make_toes(parts, sx, fur)
    # Head with a real face and beard, and a small velvet cap.
    make_head(parts, 1.44, skin, beard=fur)
    ellip(parts, (0.0, 0.01, 1.565), (0.125, 0.125, 0.06), color=burgundy, bone=2)
    ellip(parts, (0.0, 0.0, 1.53), (0.135, 0.135, 0.022), color=gold, bone=2)

    export_vmesh("npc_merchant", parts)


# ------------------------------------------------------------------ 3. Threshold Townsfolk
def build_townsfolk():
    clear_scene()
    parts = []
    cloak = (0.09, 0.19, 0.15)
    tunic = (0.34, 0.20, 0.12)
    shawl = (0.44, 0.30, 0.14)
    wood = (0.30, 0.19, 0.11)
    skin = (0.76, 0.60, 0.48)

    for sx in (-0.10, 0.10):
        lb = 5 if sx < 0 else 6
        sb = 8 if sx < 0 else 9
        limb(parts, (sx, 0.0, 0.34), (sx, 0.0, 0.62), 0.072, 0.082, color=wood, anim_amp=0.1, bone=lb)
        limb(parts, (sx, 0.0, 0.04), (sx, 0.0, 0.34), 0.058, 0.070, color=wood, anim_amp=0.1, bone=sb)
    cone(parts, (0.0, 0.0, 0.72), 0.235, 0.19, 0.96, color=cloak, smooth=True)
    box(parts, (0.0, -0.14, 0.90), (0.18, 0.06, 0.46), bevel=0.02, color=tunic)
    ellip(parts, (0.0, 0.0, 1.22), (0.20, 0.16, 0.07), color=shawl)
    for sx in (-1, 1):
        ab = 3 if sx < 0 else 4
        fb = 10 if sx < 0 else 11
        limb(parts, (sx * 0.23, 0.0, 1.18), (sx * 0.235, -0.03, 1.01), 0.068, 0.062, color=cloak, bone=ab)
        limb(parts, (sx * 0.235, -0.03, 1.01), (sx * 0.24, -0.06, 0.84), 0.055, 0.048, color=cloak, bone=fb)
        ellip(parts, (sx * 0.24, -0.08, 0.80), (0.052, 0.052, 0.052), color=skin, bone=fb)
    make_hand(parts, (0.24, -0.09, 0.78), 1, skin)
    make_grip(parts, -0.27, -0.08, 0.82, -1, skin)
    for sx in (-0.10, 0.10):
        make_toes(parts, sx, wood)
    # Face first, hood as a cap behind it, small peak at the back.
    make_head(parts, 1.41, skin, hair=cloak)
    cone(parts, (0.0, 0.13, 1.47), 0.085, 0.018, 0.17, rot=(0.9, 0, 0), color=cloak)
    # Walking staff in left hand
    limb(parts, (-0.27, -0.08, 0.02), (-0.27, -0.08, 1.56), 0.022, 0.02, verts=8, color=wood, anim_amp=0.2)

    # Gold throat clasp and a ragged cloak hem point at the back
    ellip(parts, (0.0, -0.17, 1.24), (0.045, 0.035, 0.055), color=(0.86, 0.68, 0.28))
    cone(parts, (0.0, 0.17, 0.42), 0.13, 0.02, 0.34, rot=(0.5, 0, 0), color=cloak, smooth=True)

    export_vmesh("npc_townsfolk", parts)


# ------------------------------------------------------------------ 4. Threshold Keeper (Elder)
def build_keeper():
    clear_scene()
    parts = []
    robe = (0.11, 0.07, 0.26)
    trim = (0.86, 0.68, 0.28)
    wood = (0.28, 0.18, 0.10)
    skin = (0.74, 0.62, 0.54)
    glow = (1.0, 0.78, 0.34)

    # Tall flowing sage robe + gold stole
    cone(parts, (0.0, 0.0, 0.68), 0.34, 0.19, 1.34, color=robe, smooth=True)
    box(parts, (0.0, -0.17, 0.86), (0.12, 0.05, 0.86), bevel=0.01, color=trim)
    ellip(parts, (0.0, 0.0, 1.34), (0.25, 0.20, 0.10), color=robe)
    ellip(parts, (0.0, 0.0, 1.32), (0.26, 0.21, 0.035), color=trim)
    for sx in (-1, 1):
        ab = 3 if sx < 0 else 4
        fb = 10 if sx < 0 else 11
        limb(parts, (sx * 0.24, 0.0, 1.30), (sx * 0.255, -0.05, 1.12), 0.075, 0.068, color=robe, bone=ab)
        limb(parts, (sx * 0.255, -0.05, 1.12), (sx * 0.27, -0.10, 0.94), 0.065, 0.056, color=robe, bone=fb)
        ellip(parts, (sx * 0.27, -0.12, 0.90), (0.055, 0.055, 0.055), color=skin, bone=fb)
    make_hand(parts, (-0.27, -0.13, 0.88), -1, skin)
    make_grip(parts, 0.31, -0.12, 0.92, 1, skin)
    # Sage head with a real face, grey hair and beard, glowing
    # eyes (the old hood sphere swallowed the whole head).
    grey = (0.72, 0.70, 0.66)
    make_head(parts, 1.50, skin, hair=grey, beard=grey,
              eyecolor=glow, emissive=1.8)
    # Lantern staff held in right hand with warm glowing crystal orb
    limb(parts, (0.31, -0.12, 0.02), (0.31, -0.12, 1.84), 0.024, 0.022, verts=8, color=wood, anim_amp=0.2)
    ellip(parts, (0.31, -0.12, 1.92), (0.085, 0.085, 0.10), color=glow, emissive=2.4, anim_amp=0.3)

    # Wide wizard brim and a tall bent hat, gold band at the crown
    ellip(parts, (0.0, 0.03, 1.635), (0.24, 0.25, 0.045), color=robe)
    ellip(parts, (0.0, 0.03, 1.65), (0.155, 0.16, 0.03), color=trim)
    cone(parts, (0.03, 0.05, 1.89), 0.115, 0.015, 0.42, rot=(0.18, 0.22, 0), color=robe, smooth=True)
    # Shoulder mantle points
    for sx in (-1, 1):
        cone(parts, (sx * 0.27, 0.0, 1.40), 0.055, 0.008, 0.20, rot=(0, sx * 0.7, 0), color=trim, smooth=True)

    export_vmesh("npc_keeper", parts)


# ------------------------------------------------------------------ MPFB humans
# Humanoids generated by MPFB (MakeHuman) instead of hand-placed primitives:
# a parametric body plus CC0 system-pack clothes/hair, split into bone
# regions so the usual walk/idle clips skin it like the built NPCs.
MPFB_DATA = "/mnt/bulk/tools/mpfb/user/data"

def _mpfb_rigsegs(rig, basemesh, total_h):
    # Bone segments in game space (x, y-up, z) from the MPFB
    # game_engine rig's own joints.
    bones = {}
    for b in rig.data.bones:
        h = rig.matrix_world @ b.head_local
        t = rig.matrix_world @ b.tail_local
        bones[b.name] = ((h.x, h.z, -h.y), (t.x, t.z, -t.y))

    def seg(head_bone, tail_bone, which=1):
        return (bones[head_bone][0], bones[tail_bone][which])

    h = total_h
    return {
        "Pelvis": seg("pelvis", "spine_01"),
        "Spine": seg("spine_01", "neck_01", 0),
        "Head": seg("head", "head"),
        "Arm_L": seg("upperarm_l", "upperarm_l"),
        "Arm_R": seg("upperarm_r", "upperarm_r"),
        "Leg_L": seg("thigh_l", "thigh_l"),
        "Leg_R": seg("thigh_r", "thigh_r"),
        "Cape": ((0.0, h * 0.70, -0.18), (0.0, h * 0.20, -0.28)),
        "Shin_L": seg("calf_l", "foot_l"),
        "Shin_R": seg("calf_r", "foot_r"),
        "Forearm_L": seg("lowerarm_l", "hand_l"),
        "Forearm_R": seg("lowerarm_r", "hand_r"),
        "Foot_L": seg("foot_l", "ball_l"),
        "Foot_R": seg("foot_r", "ball_r"),
    }

def _mpfb_meshsegs(basemesh, total_h):
    # Clip-armature segments in game space (x, y-up, z), taken
    # from the mesh itself: each joint is the centroid of the
    # verts blending the two adjacent MPFB groups.  The MPFB
    # rig's own bone frame is scaled and offset from the mesh
    # frame, and pivots taken from it rotated every leg around
    # a point near the ground, folding the walk into a squat.
    from mathutils import Vector
    groups = {g.name: g.index for g in basemesh.vertex_groups}
    # The evaluated mesh, the one export_vmesh writes: MPFB's
    # macro targets (gender, height, weight) are shape keys, and
    # the raw data.vertices are the unshaped base body, whose
    # knees and ankles sat 6-9 cm outside the exported legs.
    dg = bpy.context.evaluated_depsgraph_get()
    verts = basemesh.evaluated_get(dg).to_mesh().vertices
    mw = basemesh.matrix_world

    def blend(a, b, minw=0.12):
        ia, ib = groups.get(a), groups.get(b)
        if ia is None or ib is None:
            return None
        acc = Vector((0.0, 0.0, 0.0))
        n = 0
        for v in verts:
            wa = wb = 0.0
            for g in v.groups:
                if g.group == ia:
                    wa = g.weight
                elif g.group == ib:
                    wb = g.weight
            if wa > minw and wb > minw:
                acc += mw @ v.co
                n += 1
        return acc / n if n else None

    def centroid(a):
        ia = groups.get(a)
        if ia is None:
            return None
        acc = Vector((0.0, 0.0, 0.0))
        n = 0
        for v in verts:
            for g in v.groups:
                if g.group == ia and g.weight > 0.3:
                    acc += mw @ v.co
                    n += 1
        return acc / n if n else None

    def game(p):
        return (p.x, p.z, -p.y)

    hip_l = blend("pelvis", "thigh_l")
    knee_l = blend("thigh_l", "calf_l")
    ank_l = blend("calf_l", "foot_l")
    hip_r = blend("pelvis", "thigh_r")
    knee_r = blend("thigh_r", "calf_r")
    ank_r = blend("calf_r", "foot_r")
    footc_l = centroid("foot_l")
    footc_r = centroid("foot_r")
    toe_l = ank_l + (footc_l - ank_l) * 2.0
    toe_r = ank_r + (footc_r - ank_r) * 2.0
    sho_l = blend("clavicle_l", "upperarm_l")
    elb_l = blend("upperarm_l", "lowerarm_l")
    wri_l = blend("lowerarm_l", "hand_l")
    sho_r = blend("clavicle_r", "upperarm_r")
    elb_r = blend("upperarm_r", "lowerarm_r")
    wri_r = blend("lowerarm_r", "hand_r")
    neck = blend("spine_03", "neck_01")
    headj = blend("neck_01", "head")
    headc = centroid("head")
    pelvisc = centroid("pelvis")
    spinec = blend("pelvis", "spine_01")
    h = total_h
    return {
        "Pelvis": (game(pelvisc), game(spinec)),
        "Spine": (game(spinec), game(neck)),
        "Head": (game(headj), game(headc + Vector((0, 0, 0.16)))),
        "Arm_L": (game(sho_l), game(elb_l)),
        "Arm_R": (game(sho_r), game(elb_r)),
        "Leg_L": (game(hip_l), game(knee_l)),
        "Leg_R": (game(hip_r), game(knee_r)),
        "Cape": ((0.0, h * 0.70, -0.18), (0.0, h * 0.20, -0.28)),
        "Shin_L": (game(knee_l), game(ank_l)),
        "Shin_R": (game(knee_r), game(ank_r)),
        "Forearm_L": (game(elb_l), game(wri_l)),
        "Forearm_R": (game(elb_r), game(wri_r)),
        "Foot_L": (game(ank_l), game(toe_l)),
        "Foot_R": (game(ank_r), game(toe_r)),
    }


def build_mpfb_npc(name, macro_over, clothes, hair, skin_col):
    # clothes: list of (asset, color); hair: (asset, color) or None.
    from mpfb.services.humanservice import HumanService
    from mpfb.services.targetservice import TargetService
    clear_scene()
    macro = TargetService.get_default_macro_info_dict()
    macro.update(macro_over)
    basemesh = HumanService.create_human(
        mask_helpers=True, detailed_helpers=False,
        extra_vertex_groups=False, feet_on_ground=True,
        scale=0.117, macro_detail_dict=macro)
    total_h = basemesh.dimensions.z
    # A real rig: true joint pivots for the clip armature and
    # painted weights for the skin, instead of distance guesses.
    rig = HumanService.add_builtin_rig(basemesh, "game_engine")
    rigsegs = _mpfb_meshsegs(basemesh, total_h)
    basemesh["usegroups"] = 1
    parts = []
    add_part(parts, basemesh, skin_col, smooth=True)
    # Mhclo assets are fitted to the basemesh by add_mhclo_asset,
    # so they already share its scale and proportions.
    for asset, col in clothes:
        obj = HumanService.add_mhclo_asset(
            os.path.join(MPFB_DATA, "clothes", asset, asset + ".mhclo"),
            basemesh, "Clothes", subdiv_levels=0, material_type=None,
            set_up_rigging=False, import_weights=False)
        _transfer_groups(basemesh, obj)
        obj["usegroups"] = 1
        add_part(parts, obj, col, smooth=True)
    if hair:
        asset, col = hair
        obj = HumanService.add_mhclo_asset(
            os.path.join(MPFB_DATA, "hair", asset, asset + ".mhclo"),
            basemesh, "Hair", subdiv_levels=0, material_type=None,
            set_up_rigging=False, import_weights=False)
        _transfer_groups(basemesh, obj)
        obj["usegroups"] = 1
        add_part(parts, obj, col, smooth=True)
    # No sculpt remesh: it would melt the MPFB face and hands
    # at the voxel size the primitive NPCs are fused with.
    export_vmesh(name, parts, sculpt=False, rigsegs=rigsegs)

def build_mpfb_guard():
    build_mpfb_npc("npc_guard",
                   {"age": 0.30, "gender": 1.0, "muscle": 0.85, "weight": 0.55,
                    "race": {"asian": 0.0, "caucasian": 0.0, "african": 1.0}},
                   [("male_worksuit01", (0.20, 0.22, 0.28)),
                    ("shoes01", (0.10, 0.08, 0.06))],
                   ("short02", (0.08, 0.06, 0.04)), (0.32, 0.22, 0.15))

def build_mpfb_merchant():
    build_mpfb_npc("npc_merchant",
                   {"age": 0.45, "gender": 1.0, "muscle": 0.40, "weight": 0.72,
                    "race": {"asian": 0.0, "caucasian": 1.0, "african": 0.0}},
                   [("male_casualsuit02", (0.30, 0.20, 0.12)),
                    ("shoes02", (0.12, 0.09, 0.06))],
                   ("short03", (0.25, 0.18, 0.10)), (0.80, 0.63, 0.48))

def build_mpfb_townsfolk():
    build_mpfb_npc("npc_townsfolk",
                   {"age": 0.35, "gender": 1.0, "muscle": 0.55, "weight": 0.5},
                   [("male_casualsuit01", (0.36, 0.30, 0.24)),
                    ("shoes03", (0.11, 0.09, 0.07))],
                   ("short01", (0.16, 0.11, 0.07)), (0.76, 0.60, 0.47))

def build_mpfb_townsfolk_b():
    build_mpfb_npc("npc_townsfolk_b",
                   {"age": 0.30, "gender": 0.0, "muscle": 0.40, "weight": 0.45,
                    "height": 0.44,
                    "race": {"asian": 1.0, "caucasian": 0.0, "african": 0.0}},
                   [("female_casualsuit01", (0.14, 0.30, 0.30)),
                    ("shoes05", (0.10, 0.08, 0.07))],
                   ("ponytail01", (0.05, 0.04, 0.03)), (0.85, 0.66, 0.52))

def build_mpfb_townsfolk_c():
    build_mpfb_npc("npc_townsfolk_c",
                   {"age": 0.70, "gender": 1.0, "muscle": 0.45, "weight": 0.62,
                    "race": {"asian": 0.0, "caucasian": 0.3, "african": 0.7}},
                   [("male_casualsuit04", (0.28, 0.28, 0.30)),
                    ("shoes06", (0.09, 0.08, 0.07))],
                   ("afro01", (0.60, 0.58, 0.55)), (0.45, 0.32, 0.22))

def build_mpfb_keeper():
    build_mpfb_npc("npc_keeper",
                   {"age": 0.92, "gender": 1.0, "muscle": 0.30, "weight": 0.40,
                    "race": {"asian": 0.0, "caucasian": 1.0, "african": 0.0}},
                   [("male_elegantsuit01", (0.16, 0.12, 0.24)),
                    ("shoes04", (0.09, 0.08, 0.07))],
                   ("long01", (0.75, 0.73, 0.68)), (0.82, 0.68, 0.56))

if __name__ == "__main__":
    import sys as _sys
    if "--mpfb" in _sys.argv:
        build_mpfb_guard()
        build_mpfb_merchant()
        build_mpfb_townsfolk()
        build_mpfb_townsfolk_b()
        build_mpfb_townsfolk_c()
        build_mpfb_keeper()
    else:
        build_guard()
        build_merchant()
        build_townsfolk()
        build_keeper()
