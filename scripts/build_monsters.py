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


def add_part(parts, obj, color, mat_id=MAT_ORGANIC, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=1.0, subsurf=0):
    bpy.context.view_layer.objects.active = obj
    # Crisp flat-shaded low-poly facets (Vagrant Story / PS1 dark-fantasy aesthetic)
    for poly in obj.data.polygons:
        poly.use_smooth = False
    parts.append((obj, color, float(mat_id), float(emissive), float(anim_tag), float(anim_amp)))
    return obj


def make_ellipsoid(parts, loc, scale, rot=(0, 0, 0), segs=6, rings=5,
                   color=(0.5, 0.4, 0.3), mat_id=MAT_ORGANIC, emissive=0.0,
                   anim_tag=ANIM_BREATHE, anim_amp=1.0, subsurf=0):
    # Chiseled low-poly beveled prism instead of smooth UV spheres
    bpy.ops.mesh.primitive_cube_add(size=1.82, location=loc)
    obj = bpy.context.active_object
    obj.scale = scale
    obj.rotation_euler = rot
    bev = obj.modifiers.new(name="Bevel", type="BEVEL")
    bev.width = 0.26
    bev.segments = 1
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0)


def make_cone(parts, loc, r1, r2, depth, rot=(0, 0, 0), verts=6,
              color=(0.5, 0.4, 0.3), mat_id=MAT_ORGANIC, emissive=0.0,
              anim_tag=ANIM_BREATHE, anim_amp=1.0, subsurf=0):
    bpy.ops.mesh.primitive_cone_add(vertices=min(verts, 7), radius1=r1, radius2=r2, depth=depth, location=loc)
    obj = bpy.context.active_object
    obj.rotation_euler = rot
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0)


def make_limb(parts, p0, p1, r0, r1, verts=6, color=(0.5, 0.4, 0.3),
              mat_id=MAT_ORGANIC, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=1.0):
    v0 = Vector(p0)
    v1 = Vector(p1)
    dv = v1 - v0
    length = dv.length
    if length < 1e-4:
        return None
    mid = (v0 + v1) * 0.5
    q = Vector((0, 0, 1)).rotation_difference(dv.normalized())
    bpy.ops.mesh.primitive_cone_add(vertices=min(verts, 6), radius1=r0, radius2=r1, depth=length, location=mid)
    obj = bpy.context.active_object
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = q
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 0)


def make_box(parts, loc, scale, rot=(0, 0, 0), bevel=0.08,
             color=(0.5, 0.5, 0.5), mat_id=MAT_IRON, emissive=0.0,
             anim_tag=ANIM_BREATHE, anim_amp=1.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.scale = scale
    obj.rotation_euler = rot
    if bevel > 0:
        mod = obj.modifiers.new(name="Bevel", type="BEVEL")
        mod.width = bevel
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
    return add_part(parts, obj, color, mat_id, emissive, anim_tag, anim_amp, 1)


def create_monster_armature(name, max_h):
    """Create a real 8-bone Blender Armature for each monster (Pelvis, Spine, Head, L/R Arm, L/R Leg, Tail)."""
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
        ("Leg_L",  (-0.18, 0.0, h * 0.42), (-0.20, 0.0, 0.02),       "Pelvis"),
        ("Leg_R",  (0.18, 0.0, h * 0.42),  (0.20, 0.0, 0.02),        "Pelvis"),
        ("Tail",   (0.0, 0.25, h * 0.45),  (0.0, 0.75, h * 0.35),    "Pelvis"),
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
    return arm_obj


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
    if ny >= 0.74 and abs(cx) < 0.32:
        return 2  # Head / jaw / horns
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


def export_vmesh(name, parts):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    verts = []
    indices = []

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
        part_meshes.append((p_verts, p_tris, color, mat_id, emissive, anim_tag, anim_amp))
        eval_obj.to_mesh_clear()

    y_shift = -min_y if min_y < 1e8 else 0.0
    total_h = max(0.7, (max_y - min_y) if max_y > min_y else 1.6)
    create_monster_armature(name, total_h)

    for p_verts, p_tris, color, mat_id, emissive, anim_tag, anim_amp in part_meshes:
        if not p_verts:
            continue
        cx = sum(v[0] for v in p_verts) / len(p_verts)
        cy = sum(v[1] + y_shift for v in p_verts) / len(p_verts)
        cz = sum(v[2] for v in p_verts) / len(p_verts)
        bone_id = assign_monster_bone(cx, cy, cz, total_h, anim_tag)
        packed_tag = float(bone_id * 100 + int(anim_tag))
        base = len(verts) // 16
        for (wx, wy, wz, nx, ny, nz) in p_verts:
            wy += y_shift
            u = math.atan2(wx, wz) / math.tau + 0.5
            v = wy * 0.65
            ao = min(1.0, max(0.55, 0.72 + ny * 0.18 + min(wy, 0.5) * 0.35))
            verts.extend([
                wx, wy, wz,
                nx, ny, nz,
                u, v,
                color[0], color[1], color[2], ao,
                mat_id, emissive, packed_tag, anim_amp
            ])
        for (i0, i1, i2) in p_tris:
            indices.extend([base + i0, base + i1, base + i2])

    vcount = len(verts) // 16
    icount = len(indices)
    out_path = os.path.join(OUT_DIR, f"{name}.bin")
    with open(out_path, "wb") as f:
        f.write(struct.pack("<4sIII", b"VMSH", 1, vcount, icount))
        f.write(struct.pack(f"<{len(verts)}f", *verts))
        f.write(struct.pack(f"<{icount}I", *indices))
    print(f"Exported {name}.bin: {vcount} verts, {icount // 3} tris, {os.path.getsize(out_path)} bytes")


# ------------------------------------------------------------------ 6 Monsters
# In Blender space: +Z is UP, -Y is FRONT (facing the player camera), +X is RIGHT.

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

    # Sweeping dark feathered wings
    for sx, tag in ((-1, ANIM_WING_L), (1, ANIM_WING_R)):
        make_ellipsoid(parts, (sx * 0.76, 0.04, 1.48), (0.72, 0.05, 0.28), (0.12, sx * -0.22, sx * 0.18), color=feath_d, anim_tag=tag)
        make_ellipsoid(parts, (sx * 0.60, 0.08, 1.38), (0.52, 0.06, 0.18), (0.12, sx * -0.18, sx * 0.14), color=feath_l, anim_tag=tag)

    export_vmesh("crow", parts)


def build_moth():
    clear_scene()
    parts = []
    body_d = (0.20, 0.24, 0.38)
    body_m = (0.34, 0.42, 0.64)
    wing_l = (0.52, 0.64, 0.88)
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
        make_ellipsoid(parts, (sx * 0.74, 0.06, 1.56), (0.64, 0.05, 0.34), (0.10, sx * -0.24, sx * 0.16), color=wing_l, anim_tag=tag)
        make_ellipsoid(parts, (sx * 0.84, 0.02, 1.62), (0.16, 0.065, 0.14), (0.10, sx * -0.24, sx * 0.16), color=spot, emissive=2.2, anim_tag=tag)
        make_ellipsoid(parts, (sx * 0.56, 0.03, 1.72), (0.26, 0.06, 0.06), (0.10, sx * -0.24, sx * 0.16), color=glow, emissive=1.8, anim_tag=tag)
        make_ellipsoid(parts, (sx * 0.52, 0.10, 1.12), (0.42, 0.045, 0.24), (0.12, sx * 0.20, sx * 0.12), color=body_m, anim_tag=tag)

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

    # Predatory head, glowing eyes & needle fangs
    make_ellipsoid(parts, (0.0, -0.58, 1.72), (0.24, 0.30, 0.20), (0.10, 0, 0), color=scale_d, anim_tag=ANIM_SLITHER, subsurf=1)
    make_ellipsoid(parts, (0.0, -0.68, 1.56), (0.18, 0.24, 0.10), (0.42, 0, 0), color=scale_m, anim_tag=ANIM_SLITHER)
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.15, -0.72, 1.80), (0.06, 0.055, 0.055), color=eye, emissive=2.8, anim_tag=ANIM_SLITHER)
        make_cone(parts, (sx * 0.11, -0.82, 1.64), 0.026, 0.003, 0.14, (math.pi, 0, 0), verts=6, color=fang, anim_tag=ANIM_SLITHER)

    export_vmesh("eel", parts)


def build_pilgrim():
    clear_scene()
    parts = []
    robe_d = (0.16, 0.12, 0.26)
    robe_m = (0.28, 0.20, 0.42)
    gold = (0.85, 0.65, 0.24)
    glow = (0.45, 0.94, 1.0)
    dark = (0.03, 0.02, 0.05)

    # Flowing flared cloak cone + draped shoulders
    make_cone(parts, (0, 0, 0.96), 0.56, 0.24, 1.64, color=robe_m, verts=18, anim_tag=ANIM_FLOAT, subsurf=1)
    make_ellipsoid(parts, (0, 0, 1.68), (0.46, 0.30, 0.22), color=robe_d, anim_tag=ANIM_FLOAT, subsurf=1)
    # Gold embroidered stole down front
    make_box(parts, (0, -0.34, 1.02), (0.14, 0.06, 1.20), (-0.16, 0, 0), bevel=0.02, color=gold, mat_id=MAT_IRON, anim_tag=ANIM_FLOAT)

    # Deep arched cowl hood + shadowed face void + glowing spectral eyes
    make_ellipsoid(parts, (0, -0.02, 2.02), (0.30, 0.34, 0.34), (0.12, 0, 0), color=robe_m, anim_tag=ANIM_FLOAT, subsurf=1)
    make_cone(parts, (0, 0.16, 2.26), 0.22, 0.03, 0.38, (-0.55, 0, 0), verts=12, color=robe_d, anim_tag=ANIM_FLOAT)
    make_ellipsoid(parts, (0, -0.22, 1.98), (0.19, 0.14, 0.22), color=dark, anim_tag=ANIM_FLOAT)
    for sx in (-0.075, 0.075):
        make_ellipsoid(parts, (sx, -0.33, 2.01), (0.035, 0.03, 0.03), color=glow, emissive=3.2, anim_tag=ANIM_FLOAT)

    # Crooked ritual staff + glowing floating spirit lantern on right
    staff_pts = [(0.62, -0.15, 0.18), (0.64, -0.18, 1.35), (0.68, -0.22, 2.10), (0.52, -0.28, 2.38)]
    make_curved_tube(parts, staff_pts, [0.035, 0.038, 0.035, 0.025], segs=8, color=gold, mat_id=MAT_IRON, anim_tag=ANIM_FLOAT)
    make_ellipsoid(parts, (0.50, -0.32, 2.05), (0.13, 0.13, 0.16), color=glow, emissive=3.0, anim_tag=ANIM_FLOAT)

    export_vmesh("pilgrim", parts)


def build_sentinel():
    clear_scene()
    parts = []
    steel_d = (0.20, 0.24, 0.30)
    steel_m = (0.38, 0.44, 0.52)
    steel_l = (0.62, 0.68, 0.78)
    visor = (1.0, 0.26, 0.18)
    core = (0.35, 0.85, 1.0)

    # Heavy armored legs (static grounded)
    for sx in (-1, 1):
        make_limb(parts, (sx * 0.24, 0, 0.92), (sx * 0.26, 0, 0.08), 0.17, 0.14, color=steel_m, mat_id=MAT_IRON, anim_tag=ANIM_STATIC)
        make_box(parts, (sx * 0.26, -0.08, 0.10), (0.24, 0.34, 0.16), bevel=0.03, color=steel_d, mat_id=MAT_IRON, anim_tag=ANIM_STATIC)

    # Sculpted armored torso & waist
    make_box(parts, (0, 0, 1.38), (0.72, 0.44, 0.76), bevel=0.07, color=steel_m, mat_id=MAT_IRON)
    make_box(parts, (0, 0, 0.96), (0.54, 0.36, 0.26), bevel=0.04, color=steel_d, mat_id=MAT_IRON)
    # Glowing cyan rune chest core
    make_ellipsoid(parts, (0, -0.23, 1.44), (0.14, 0.07, 0.14), color=core, emissive=2.8)

    # Heavy spherical pauldrons & armored arms
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.54, 0, 1.64), (0.24, 0.24, 0.22), color=steel_l, mat_id=MAT_IRON)
        make_limb(parts, (sx * 0.56, 0, 1.54), (sx * 0.62, -0.16, 0.96), 0.13, 0.10, color=steel_m, mat_id=MAT_IRON)

    # Armored knight helm + glowing crimson visor
    make_ellipsoid(parts, (0, 0, 1.98), (0.24, 0.26, 0.28), color=steel_l, mat_id=MAT_IRON)
    make_box(parts, (0, -0.22, 1.98), (0.30, 0.08, 0.06), bevel=0.01, color=visor, emissive=3.0)
    make_cone(parts, (0, 0.04, 2.34), 0.10, 0.02, 0.26, color=steel_d, mat_id=MAT_IRON)

    # Tall metallic halberd held in right hand
    make_limb(parts, (0.68, -0.20, 0.06), (0.68, -0.24, 2.45), 0.035, 0.035, color=steel_l, mat_id=MAT_IRON)
    make_box(parts, (0.48, -0.24, 2.15), (0.36, 0.04, 0.46), (0, 0, 0.1), bevel=0.01, color=steel_l, mat_id=MAT_IRON)
    make_cone(parts, (0.68, -0.24, 2.62), 0.06, 0.005, 0.34, color=steel_l, mat_id=MAT_IRON)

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

    # Towering armored legs
    for sx in (-1, 1):
        make_limb(parts, (sx * 0.28, 0, 1.0), (sx * 0.30, 0, 0.08), 0.19, 0.15, color=obs_m, mat_id=MAT_IRON, anim_tag=ANIM_STATIC)
        make_box(parts, (sx * 0.30, -0.08, 0.10), (0.28, 0.38, 0.18), bevel=0.03, color=obs_d, mat_id=MAT_IRON, anim_tag=ANIM_STATIC)

    # Flared crimson-obsidian cape behind torso
    make_cone(parts, (0, 0.28, 1.08), 0.88, 0.36, 1.96, (0.14, 0, 0), color=obs_d, verts=16, subsurf=1)

    # Broad armored torso + glowing molten furnace chest
    make_box(parts, (0, 0, 1.50), (0.86, 0.50, 0.88), bevel=0.08, color=obs_m, mat_id=MAT_IRON)
    make_ellipsoid(parts, (0, -0.24, 1.52), (0.24, 0.10, 0.26), color=fire, emissive=2.8)
    make_ellipsoid(parts, (0, -0.27, 1.52), (0.14, 0.08, 0.16), color=hot, emissive=3.4)

    # Spiked shoulder pauldrons & arms
    for sx in (-1, 1):
        make_ellipsoid(parts, (sx * 0.64, 0, 1.80), (0.28, 0.28, 0.24), color=obs_l, mat_id=MAT_IRON)
        make_cone(parts, (sx * 0.82, 0, 2.04), 0.09, 0.01, 0.32, (0, sx * 0.55, 0), verts=8, color=gold, mat_id=MAT_IRON)
        make_limb(parts, (sx * 0.66, 0, 1.66), (sx * 0.72, -0.22, 1.04), 0.15, 0.11, color=obs_m, mat_id=MAT_IRON)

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
