import os
import math
import struct
import bpy
from mathutils import Vector

OUT_DIR = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
os.makedirs(OUT_DIR, exist_ok=True)

MAT_ORGANIC = 15
ANIM_BREATHE = 1


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_part(parts, obj, color, emissive=0.0, anim_tag=ANIM_BREATHE, anim_amp=0.55):
    bpy.context.view_layer.objects.active = obj
    # Crisp flat-shaded low-poly facets (Vagrant Story / PS1 dark-fantasy aesthetic)
    for poly in obj.data.polygons:
        poly.use_smooth = False
    parts.append((obj, color, float(MAT_ORGANIC), float(emissive), float(anim_tag), float(anim_amp)))
    return obj


def ellip(parts, loc, scale, rot=(0, 0, 0), segs=6, rings=5,
          color=(0.5, 0.4, 0.3), emissive=0.0, anim_amp=0.55):
    # Chiseled low-poly faceted prism/box instead of smooth spheres
    bpy.ops.mesh.primitive_cube_add(size=1.85, location=loc)
    obj = bpy.context.active_object
    obj.scale = scale
    obj.rotation_euler = rot
    bev = obj.modifiers.new(name="Bevel", type="BEVEL")
    bev.width = 0.24
    bev.segments = 1
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp)


def cone(parts, loc, r1, r2, depth, rot=(0, 0, 0), verts=6,
         color=(0.5, 0.4, 0.3), emissive=0.0, anim_amp=0.55):
    bpy.ops.mesh.primitive_cone_add(vertices=min(verts, 8), radius1=r1, radius2=r2, depth=depth, location=loc)
    obj = bpy.context.active_object
    obj.rotation_euler = rot
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp)


def limb(parts, p0, p1, r0, r1, verts=6, color=(0.5, 0.4, 0.3), emissive=0.0, anim_amp=0.55):
    v0, v1 = Vector(p0), Vector(p1)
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
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp)


def box(parts, loc, scale, rot=(0, 0, 0), bevel=0.03, color=(0.5, 0.5, 0.5), emissive=0.0, anim_amp=0.55):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.scale = scale
    obj.rotation_euler = rot
    if bevel > 0:
        mod = obj.modifiers.new(name="Bevel", type="BEVEL")
        mod.width = bevel
        mod.segments = 2
    return add_part(parts, obj, color, emissive, ANIM_BREATHE, anim_amp)


def create_humanoid_armature(name, max_h):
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
        ("Leg_L",  (-0.12, 0.0, h * 0.46), (-0.12, 0.0, 0.02),     "Pelvis"),
        ("Leg_R",  (0.12, 0.0, h * 0.46),  (0.12, 0.0, 0.02),      "Pelvis"),
        ("Cape",   (0.0, 0.18, h * 0.70),  (0.0, 0.28, h * 0.20),  "Spine"),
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


def assign_bone_id(cx, cy, cz, max_h, anim_tag):
    """Map part centroid (in exported Y-up coords) to skeletal bone index 0..7."""
    h = max(0.8, max_h)
    ny = cy / h
    if ny >= 0.78 and abs(cx) < 0.24:
        return 2  # Head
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


def export_vmesh(name, parts):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    verts = []
    indices = []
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
    total_h = max(0.8, (max_y - min_y) if max_y > min_y else 1.7)
    create_humanoid_armature(name, total_h)

    for p_verts, p_tris, color, mat_id, emissive, anim_tag, anim_amp in part_meshes:
        if not p_verts:
            continue
        cx = sum(v[0] for v in p_verts) / len(p_verts)
        cy = sum(v[1] + y_shift for v in p_verts) / len(p_verts)
        cz = sum(v[2] for v in p_verts) / len(p_verts)
        bone_id = assign_bone_id(cx, cy, cz, total_h, anim_tag)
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
                mat_id, emissive, packed_tag, anim_amp,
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


# ------------------------------------------------------------------ 1. Town Watch Guard
def build_guard():
    clear_scene()
    parts = []
    steel = (0.48, 0.52, 0.58)
    steel_hi = (0.68, 0.72, 0.78)
    tabard = (0.58, 0.16, 0.14)
    leather = (0.24, 0.15, 0.09)
    gold = (0.86, 0.68, 0.28)
    skin = (0.76, 0.60, 0.48)

    # Armored boots & greaves
    for sx in (-0.13, 0.13):
        limb(parts, (sx, 0.0, 0.04), (sx, 0.0, 0.72), 0.085, 0.095, color=steel, anim_amp=0.1)
        ellip(parts, (sx, -0.05, 0.06), (0.08, 0.12, 0.06), color=leather, anim_amp=0.0)
    # Chainmail hauberk + crimson town-watch tabard
    cone(parts, (0.0, 0.0, 0.96), 0.25, 0.21, 0.56, color=tabard)
    ellip(parts, (0.0, 0.0, 1.18), (0.24, 0.17, 0.24), color=steel)
    box(parts, (0.0, -0.15, 1.16), (0.22, 0.06, 0.34), bevel=0.015, color=tabard)
    box(parts, (0.0, -0.18, 1.18), (0.08, 0.02, 0.14), bevel=0.005, color=gold)
    # Leather belt + brass buckle
    cone(parts, (0.0, 0.0, 0.92), 0.23, 0.22, 0.08, color=leather)
    box(parts, (0.0, -0.22, 0.92), (0.08, 0.04, 0.07), bevel=0.01, color=gold)
    # Broad steel pauldrons + arms
    for sx in (-1, 1):
        ellip(parts, (sx * 0.29, 0.0, 1.32), (0.13, 0.13, 0.10), color=steel_hi)
        limb(parts, (sx * 0.29, 0.0, 1.28), (sx * 0.31, -0.06, 0.86), 0.075, 0.065, color=steel)
        ellip(parts, (sx * 0.31, -0.08, 0.82), (0.06, 0.06, 0.06), color=leather)
    # Head + sallet greathelm + crimson crest plume
    ellip(parts, (0.0, -0.02, 1.48), (0.12, 0.13, 0.13), color=skin)
    ellip(parts, (0.0, 0.01, 1.54), (0.145, 0.16, 0.14), color=steel_hi)
    box(parts, (0.0, -0.12, 1.51), (0.16, 0.06, 0.03), bevel=0.005, color=(0.06, 0.06, 0.08))
    ellip(parts, (0.0, 0.04, 1.69), (0.045, 0.15, 0.07), color=tabard)
    # Vertical steel halberd held in right hand
    limb(parts, (0.34, -0.10, 0.02), (0.34, -0.10, 2.08), 0.025, 0.025, verts=8, color=leather, anim_amp=0.2)
    cone(parts, (0.34, -0.10, 2.18), 0.04, 0.005, 0.22, verts=6, color=steel_hi, anim_amp=0.2)
    box(parts, (0.42, -0.10, 1.98), (0.14, 0.02, 0.20), bevel=0.005, color=steel_hi, anim_amp=0.2)

    export_vmesh("npc_guard", parts)


# ------------------------------------------------------------------ 2. Market Merchant
def build_merchant():
    clear_scene()
    parts = []
    burgundy = (0.50, 0.15, 0.20)
    cream = (0.78, 0.72, 0.60)
    fur = (0.36, 0.25, 0.16)
    gold = (0.90, 0.72, 0.26)
    skin = (0.78, 0.62, 0.50)

    # Sturdy merchant boots & wide fur-trimmed coat
    for sx in (-0.12, 0.12):
        ellip(parts, (sx, -0.04, 0.06), (0.08, 0.12, 0.06), color=fur, anim_amp=0.0)
    cone(parts, (0.0, 0.0, 0.62), 0.34, 0.24, 1.12, color=burgundy)
    # Cream apron/vest front + fur collar
    box(parts, (0.0, -0.18, 0.86), (0.20, 0.08, 0.62), bevel=0.02, color=cream)
    ellip(parts, (0.0, 0.0, 1.24), (0.26, 0.22, 0.10), color=fur)
    # Belt + coin pouch
    cone(parts, (0.0, 0.0, 0.82), 0.28, 0.27, 0.08, color=fur)
    ellip(parts, (0.22, -0.14, 0.78), (0.07, 0.06, 0.09), color=gold)
    # Arms welcomingly slightly forward
    for sx in (-1, 1):
        limb(parts, (sx * 0.25, 0.0, 1.18), (sx * 0.28, -0.14, 0.88), 0.08, 0.065, color=burgundy)
        ellip(parts, (sx * 0.28, -0.16, 0.84), (0.06, 0.06, 0.06), color=skin)
    # Head, beard, and velvet merchant cap
    ellip(parts, (0.0, -0.02, 1.42), (0.13, 0.135, 0.14), color=skin)
    ellip(parts, (0.0, -0.11, 1.34), (0.09, 0.06, 0.08), color=fur)
    ellip(parts, (0.0, 0.01, 1.54), (0.16, 0.16, 0.09), color=burgundy)
    ellip(parts, (0.0, 0.0, 1.49), (0.17, 0.17, 0.035), color=gold)
    # Eyes
    for sx in (-0.045, 0.045):
        ellip(parts, (sx, -0.14, 1.44), (0.016, 0.014, 0.016), color=(0.10, 0.08, 0.08))

    export_vmesh("npc_merchant", parts)


# ------------------------------------------------------------------ 3. Threshold Townsfolk
def build_townsfolk():
    clear_scene()
    parts = []
    cloak = (0.24, 0.36, 0.28)
    tunic = (0.48, 0.38, 0.28)
    shawl = (0.64, 0.46, 0.26)
    wood = (0.30, 0.19, 0.11)
    skin = (0.76, 0.60, 0.48)

    for sx in (-0.10, 0.10):
        limb(parts, (sx, 0.0, 0.04), (sx, 0.0, 0.62), 0.07, 0.08, color=wood, anim_amp=0.1)
    cone(parts, (0.0, 0.0, 0.72), 0.28, 0.19, 0.96, color=cloak)
    box(parts, (0.0, -0.14, 0.90), (0.18, 0.06, 0.46), bevel=0.02, color=tunic)
    ellip(parts, (0.0, 0.0, 1.22), (0.24, 0.19, 0.09), color=shawl)
    for sx in (-1, 1):
        limb(parts, (sx * 0.23, 0.0, 1.18), (sx * 0.24, -0.06, 0.84), 0.068, 0.055, color=cloak)
        ellip(parts, (sx * 0.24, -0.08, 0.80), (0.052, 0.052, 0.052), color=skin)
    ellip(parts, (0.0, -0.02, 1.39), (0.115, 0.12, 0.125), color=skin)
    # Soft peaked wool hood
    ellip(parts, (0.0, 0.03, 1.43), (0.135, 0.14, 0.14), color=cloak)
    cone(parts, (0.0, 0.12, 1.46), 0.10, 0.02, 0.20, rot=(0.9, 0, 0), color=cloak)
    for sx in (-0.04, 0.04):
        ellip(parts, (sx, -0.125, 1.41), (0.015, 0.014, 0.015), color=(0.10, 0.08, 0.08))
    # Walking staff in left hand
    limb(parts, (-0.27, -0.08, 0.02), (-0.27, -0.08, 1.56), 0.022, 0.02, verts=8, color=wood, anim_amp=0.2)

    export_vmesh("npc_townsfolk", parts)


# ------------------------------------------------------------------ 4. Threshold Keeper (Elder)
def build_keeper():
    clear_scene()
    parts = []
    robe = (0.18, 0.16, 0.30)
    trim = (0.86, 0.68, 0.28)
    wood = (0.28, 0.18, 0.10)
    skin = (0.74, 0.62, 0.54)
    glow = (1.0, 0.78, 0.34)

    # Tall flowing sage robe + gold stole
    cone(parts, (0.0, 0.0, 0.68), 0.34, 0.19, 1.34, color=robe)
    box(parts, (0.0, -0.17, 0.86), (0.12, 0.05, 0.86), bevel=0.01, color=trim)
    ellip(parts, (0.0, 0.0, 1.34), (0.25, 0.20, 0.10), color=robe)
    ellip(parts, (0.0, 0.0, 1.32), (0.26, 0.21, 0.035), color=trim)
    for sx in (-1, 1):
        limb(parts, (sx * 0.24, 0.0, 1.30), (sx * 0.27, -0.10, 0.94), 0.075, 0.065, color=robe)
        ellip(parts, (sx * 0.27, -0.12, 0.90), (0.055, 0.055, 0.055), color=skin)
    # Hooded sage head + glowing eyes
    ellip(parts, (0.0, -0.02, 1.50), (0.115, 0.12, 0.125), color=skin)
    ellip(parts, (0.0, 0.02, 1.54), (0.15, 0.16, 0.16), color=robe)
    cone(parts, (0.0, 0.04, 1.72), 0.13, 0.02, 0.22, color=robe)
    for sx in (-0.04, 0.04):
        ellip(parts, (sx, -0.125, 1.52), (0.016, 0.014, 0.016), color=glow, emissive=1.8)
    # Lantern staff held in right hand with warm glowing crystal orb
    limb(parts, (0.31, -0.12, 0.02), (0.31, -0.12, 1.84), 0.024, 0.022, verts=8, color=wood, anim_amp=0.2)
    ellip(parts, (0.31, -0.12, 1.92), (0.085, 0.085, 0.10), color=glow, emissive=2.4, anim_amp=0.3)

    export_vmesh("npc_keeper", parts)


if __name__ == "__main__":
    build_guard()
    build_merchant()
    build_townsfolk()
    build_keeper()
