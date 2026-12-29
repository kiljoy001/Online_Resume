import os
import sys
import math
import struct
import bpy
from mathutils import Vector

# Pre-made attack effect models, following the musical-note
# pattern (build_notes.py): sculpted in Blender, exported as
# VMSH v1 .bin with baked color/emissive, then drawn instanced
# by FxBurstSystem in spell-vfx.js.  This replaces the NeDO
# spell cloth for attack effects: no per-frame cloth sim, just
# cheap instanced transforms (grow, spin, fade).
#
# Run: /usr/bin/blender --background --python scripts/build_effects.py [-- shield wings ...]

OUT_DIR = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_part(parts, obj, color, emissive=1.2):
    bpy.context.view_layer.objects.active = obj
    if obj.type == "MESH":
        for poly in obj.data.polygons:
            poly.use_smooth = True
    parts.append((obj, color, emissive))
    return obj


def orient(obj, direction):
    q = Vector((0, 0, 1)).rotation_difference(Vector(direction).normalized())
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = q


def export_model(name, parts):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    verts = []
    indices = []
    all_tris = []
    min_x = min_y = min_z = 1e9
    max_x = max_y = max_z = -1e9

    for obj, color, emissive in parts:
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()
        wm = eval_obj.matrix_world
        nm = wm.to_3x3().inverted_safe().transposed()
        p_verts = []
        p_tris = []
        for t in me.loop_triangles:
            tbase = len(p_verts)
            for vi in t.vertices:
                v = wm @ me.vertices[vi].co
                vn = (nm @ me.vertices[vi].normal).normalized()
                wx, wy, wz = v.x, v.z, -v.y
                nx, ny, nz = vn.x, vn.z, -vn.y
                min_x, max_x = min(min_x, wx), max(max_x, wx)
                min_y, max_y = min(min_y, wy), max(max_y, wy)
                min_z, max_z = min(min_z, wz), max(max_z, wz)
                p_verts.append((wx, wy, wz, nx, ny, nz))
            p_tris.append((tbase, tbase + 1, tbase + 2))
        all_tris.append((p_verts, p_tris, color, emissive))
        eval_obj.to_mesh_clear()

    cx = 0.5 * (min_x + max_x)
    cy = 0.5 * (min_y + max_y)
    cz = 0.5 * (min_z + max_z)

    for p_verts, p_tris, color, emissive in all_tris:
        base = len(verts) // 16
        for (wx, wy, wz, nx, ny, nz) in p_verts:
            x, y, z = wx - cx, wy - cy, wz - cz
            verts.extend([
                x, y, z,
                nx, ny, nz,
                0.5 + x * 0.5, 0.5 + y * 0.5,
                color[0], color[1], color[2], 1.0,
                15.0, emissive, 0.0, 0.0,
            ])
        for (i0, i1, i2) in p_tris:
            indices.extend([base + i0, base + i1, base + i2])

    vcount = len(verts) // 16
    icount = len(indices)
    out_path = os.path.join(OUT_DIR, f"{name}.bin")
    with open(out_path, "wb") as f:
        f.write(struct.pack("<4sIII", b"VMSH", 1, vcount, icount))
        f.write(struct.pack(f"<{len(verts)}f", *verts))
        f.write(struct.pack(f"<{len(indices)}I", *indices))
    print(f"Exported {out_path}: {vcount} verts, {icount // 3} tris")


def build_ring():
    # Physical hit: a flat shockwave ring that expands and fades.
    clear_scene()
    parts = []
    bpy.ops.mesh.primitive_torus_add(
        major_segments=40, minor_segments=10,
        major_radius=0.82, minor_radius=0.085)
    add_part(parts, bpy.context.active_object, (1.0, 0.93, 0.74), 1.25)
    bpy.ops.mesh.primitive_torus_add(
        major_segments=32, minor_segments=8,
        major_radius=0.55, minor_radius=0.045)
    add_part(parts, bpy.context.active_object, (1.0, 0.80, 0.45), 1.05)
    export_model("fx_ring", parts)


def build_burst():
    # Ember magic: a molten core with spikes and ember shards.
    clear_scene()
    parts = []
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.40)
    add_part(parts, bpy.context.active_object, (0.92, 0.30, 0.05), 1.45)
    golden = (1.0 + math.sqrt(5.0)) / 2.0
    for i in range(10):
        y = 1.0 - (i / 9.0) * 2.0
        r = math.sqrt(max(0.0, 1.0 - y * y))
        th = 2.0 * math.pi * i / golden
        d = (r * math.cos(th), y, r * math.sin(th))
        bpy.ops.mesh.primitive_cone_add(
            vertices=7, radius1=0.15, radius2=0.0, depth=0.66,
            location=(d[0] * 0.55, d[1] * 0.55, d[2] * 0.55))
        obj = bpy.context.active_object
        orient(obj, d)
        add_part(parts, obj, (1.0, 0.52, 0.10), 1.35)
    for i in range(6):
        a = i * 1.13
        loc = (math.cos(a) * 0.72, math.sin(a * 1.7) * 0.45,
               math.sin(a) * 0.72)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.09,
                                              location=loc)
        add_part(parts, bpy.context.active_object, (1.0, 0.72, 0.22), 1.5)
    export_model("fx_burst", parts)


def make_ribbon(parts, name, points, bevel, color, emissive):
    curve_data = bpy.data.curves.new(name=name, type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = 12
    curve_data.bevel_depth = bevel
    curve_data.bevel_resolution = 3
    curve_data.extrude = bevel * 0.7
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for i, pt in enumerate(points):
        bp = spline.bezier_points[i]
        bp.co = Vector(pt)
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    return add_part(parts, obj, color, emissive)


def build_arc():
    # Arcane slash: two counter-curved crescent ribbons.
    clear_scene()
    parts = []
    make_ribbon(parts, "ArcOuter", [
        (-0.95, 0.0, -0.55), (-0.45, 0.0, 0.28),
        (0.35, 0.0, 0.62), (0.95, 0.0, 0.30),
    ], 0.085, (0.70, 0.30, 1.0), 1.4)
    make_ribbon(parts, "ArcInner", [
        (-0.80, 0.0, 0.42), (-0.20, 0.0, -0.30),
        (0.55, 0.0, -0.55), (0.88, 0.0, -0.12),
    ], 0.055, (0.30, 0.86, 1.0), 1.3)
    export_model("fx_arc", parts)


def build_canopy():
    # Heal / bell: a pale dome with a rim, tinted per spell.
    clear_scene()
    parts = []
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=28, ring_count=14, radius=1.0)
    obj = bpy.context.active_object
    obj.scale = (1.12, 1.12, 0.52)
    add_part(parts, obj, (0.92, 0.96, 0.94), 0.85)
    bpy.ops.mesh.primitive_torus_add(
        major_segments=36, minor_segments=8,
        major_radius=1.10, minor_radius=0.055)
    add_part(parts, bpy.context.active_object, (1.0, 1.0, 0.98), 1.1)
    export_model("fx_canopy", parts)


def build_slash():
    # A cut: a thin crescent, widest past the middle and drawn out to a point
    # at both ends, white at the edge that leads and coloured behind it.
    clear_scene()
    parts = []
    n = 22

    def at(k, back):
        u = k / n
        a = math.radians(168 - 150 * u)
        w = 0.30 * math.sin(math.pi * u ** 1.35) ** 1.2
        r = 1.0 - w * back
        return math.cos(a) * r, math.sin(a) * r

    for k in range(n):
        for lo, hi, depth, color, e in ((0.0, 0.32, 0.05, (1.0, 1.0, 0.98), 1.9), (0.32, 1.0, 0.02, (0.72, 0.82, 1.0), 1.0)):
            plate(parts, "Cut", [at(k, lo), at(k, hi), at(k + 1, hi), at(k + 1, lo)], depth, color, e)
    export_model("fx_slash", parts)


def build_spike():
    # Thrust: a long lance point toward the viewer with shards
    # around its base (ember-lance, pierce moves).
    clear_scene()
    parts = []
    bpy.ops.mesh.primitive_cone_add(
        vertices=8, radius1=0.17, radius2=0.0, depth=1.7,
        location=(0.0, 0.25, 0.0))
    obj = bpy.context.active_object
    orient(obj, (0.0, -1.0, 0.0))
    add_part(parts, obj, (1.0, 0.62, 0.18), 1.55)
    for i in range(3):
        a = i * 2.1
        loc = (math.cos(a) * 0.30, -0.55, math.sin(a) * 0.30)
        bpy.ops.mesh.primitive_cone_add(
            vertices=6, radius1=0.07, radius2=0.0, depth=0.5,
            location=loc)
        obj = bpy.context.active_object
        orient(obj, (math.cos(a) * 0.4, -1.0, math.sin(a) * 0.4))
        add_part(parts, obj, (1.0, 0.45, 0.10), 1.4)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.16,
                                          location=(0.0, -0.62, 0.0))
    add_part(parts, bpy.context.active_object, (1.0, 0.80, 0.30), 1.6)
    export_model("fx_spike", parts)


def build_bolt():
    # Lightning: a jagged bolt with one branch, for psycho and
    # arcane hits.  Ribbons in the camera plane, z is height.
    clear_scene()
    parts = []
    make_ribbon(parts, "BoltMain", [
        (-0.16, 0.0, 0.88), (0.14, 0.0, 0.28),
        (-0.12, 0.0, -0.18), (0.20, 0.0, -0.82),
    ], 0.06, (0.75, 0.85, 1.0), 1.6)
    make_ribbon(parts, "BoltBranch", [
        (0.02, 0.0, 0.05), (0.34, 0.0, -0.22), (0.30, 0.0, -0.55),
    ], 0.035, (0.55, 0.75, 1.0), 1.45)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.13,
                                          location=(0.0, 0.0, 0.82))
    add_part(parts, bpy.context.active_object, (0.9, 0.95, 1.0), 1.65)
    export_model("fx_bolt", parts)


def build_fang():
    # Teeth and claws: three curved fangs in a row (bite, rend,
    # maul).  Each is a small downward crescent ribbon.
    clear_scene()
    parts = []
    for i, dx in enumerate([-0.38, 0.0, 0.38]):
        h = 0.52 - abs(dx) * 0.35
        make_ribbon(parts, f"Fang{i}", [
            (dx - 0.13, 0.0, h), (dx + 0.02, 0.0, 0.02),
            (dx + 0.10, 0.0, -h),
        ], 0.065, (0.95, 0.92, 0.85), 1.35)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.10,
                                          location=(0.0, 0.0, 0.42))
    add_part(parts, bpy.context.active_object, (1.0, 0.55, 0.35), 1.3)
    export_model("fx_fang", parts)


# ---- Shapes for the later skills.  All stand in the camera plane (x across,
# z up) and are kept to a few hundred triangles.

def plate(parts, name, outline, depth, color, emissive, y=0.0):
    # A flat shape cut from a sheet: outline is (x, z) points, in order.
    me = bpy.data.meshes.new(name)
    n = len(outline)
    vs = [(x, y - depth / 2, z) for x, z in outline] + \
        [(x, y + depth / 2, z) for x, z in outline]
    fs = [list(range(n)), list(range(2 * n - 1, n - 1, -1))]
    fs += [[k, k + n, (k + 1) % n + n, (k + 1) % n] for k in range(n)]
    me.from_pydata(vs, [], fs)
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    parts.append((obj, color, emissive))
    return obj


def tube(parts, points, radius, color, emissive, sides=5):
    # A thin rod through the points: cheaper than make_ribbon.
    for a, b in zip(points, points[1:]):
        a, b = Vector(a), Vector(b)
        bpy.ops.mesh.primitive_cone_add(
            vertices=sides, radius1=radius, radius2=radius,
            depth=(b - a).length + radius, location=(a + b) / 2)
        obj = bpy.context.active_object
        orient(obj, b - a)
        add_part(parts, obj, color, emissive)


def ball(parts, loc, r, color, emissive, sub=1, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=r, location=loc)
    obj = bpy.context.active_object
    obj.scale = scale
    add_part(parts, obj, color, emissive)


def build_shield():
    clear_scene()
    parts = []

    def heater(k):
        top = [(-0.72 * k, 0.78 * k), (0.0, 0.9 * k), (0.72 * k, 0.78 * k)]
        side = [(0.72 * k, 0.1 * k), (0.52 * k, -0.45 * k), (0.0, -1.0 * k),
                (-0.52 * k, -0.45 * k), (-0.72 * k, 0.1 * k)]
        return top + side
    plate(parts, "Rim", heater(1.0), 0.10, (1.0, 0.86, 0.5), 1.4)
    plate(parts, "Face", heater(0.82), 0.16, (0.32, 0.42, 0.6), 0.9)
    plate(parts, "BarV", [(-0.09, 0.66), (0.09, 0.66), (0.09, -0.7), (-0.09, -0.7)],
          0.22, (1.0, 0.95, 0.75), 1.6)
    plate(parts, "BarH", [(-0.5, 0.3), (0.5, 0.3), (0.5, 0.12), (-0.5, 0.12)],
          0.22, (1.0, 0.95, 0.75), 1.6)
    export_model("fx_shield", parts)


def build_wings():
    clear_scene()
    parts = []
    for sx in (-1, 1):
        for k in range(6):
            a = math.radians(78 - k * 24)
            ln = 1.05 - k * 0.09
            bx, bz = 0.12, 0.05 - k * 0.07
            dx, dz = math.cos(a), math.sin(a)
            px, pz = -dz * 0.1, dx * 0.1
            pts = [(bx - px * 0.5, bz - pz * 0.5), (bx + dx * ln * 0.6 - px, bz + dz * ln * 0.6 - pz),
                   (bx + dx * ln, bz + dz * ln), (bx + dx * ln * 0.6 + px, bz + dz * ln * 0.6 + pz),
                   (bx + px * 0.5, bz + pz * 0.5)]
            if sx < 0:
                pts = [(-x, z) for x, z in reversed(pts)]
            plate(parts, "Feather", pts, 0.03, (1.0, 0.98, 0.88), 1.5 - k * 0.08, y=k * 0.03)
    ball(parts, (0, 0, 0.0), 0.15, (1.0, 0.9, 0.6), 1.7)
    export_model("fx_wings", parts)


def build_leaves():
    clear_scene()
    parts = []
    for k in range(7):
        a = k * 2.4
        r = 0.18 + k * 0.1
        cx, cz = math.cos(a) * r, math.sin(a) * r
        t = a + 0.9
        dx, dz = math.cos(t), math.sin(t)
        pts = []
        for u, w in ((0, 0), (0.3, 0.11), (0.62, 0.1), (1, 0), (0.62, -0.1), (0.3, -0.11)):
            pts.append((cx + dx * u * 0.5 - dz * w, cz + dz * u * 0.5 + dx * w))
        plate(parts, "Leaf", list(reversed(pts)), 0.03, (0.42 + 0.05 * (k % 3), 0.95, 0.38), 1.2, y=(k % 3) * 0.12 - 0.12)
        tube(parts, [(cx, (k % 3) * 0.12 - 0.15, cz), (cx + dx * 0.45, (k % 3) * 0.12 - 0.15, cz + dz * 0.45)],
             0.014, (0.9, 1.0, 0.7), 1.5, 4)
    export_model("fx_leaves", parts)


def build_sun():
    clear_scene()
    parts = []
    ball(parts, (0, 0, 0), 0.42, (1.0, 0.92, 0.6), 1.8, 2, (1, 0.5, 1))
    for k in range(12):
        a = k * math.pi / 6
        ln = 1.0 if k % 2 == 0 else 0.72
        dx, dz = math.cos(a), math.sin(a)
        plate(parts, "Ray", [(dx * 0.48 - dz * 0.09, dz * 0.48 + dx * 0.09),
                             (dx * 0.48 + dz * 0.09, dz * 0.48 - dx * 0.09), (dx * ln, dz * ln)],
              0.04, (1.0, 0.78, 0.3), 1.6)
    export_model("fx_sun", parts)


def build_moon():
    clear_scene()
    parts = []
    out = [(math.cos(a) * 0.85, math.sin(a) * 0.85)
           for a in [math.radians(50 + k * 260 / 16) for k in range(17)]]
    # The inner edge comes back round a circle set to the right.
    ex, ez = out[0]
    ix = 0.36
    r = math.hypot(ex - ix, ez)
    a0 = math.atan2(ez, ex - ix)
    inn = [(ix + r * math.cos(a), r * math.sin(a))
           for a in [2 * math.pi - a0 - k * (2 * math.pi - 2 * a0) / 14 for k in range(1, 14)]]
    # Strips, for a crescent is not a convex face.
    n = len(out)
    for k in range(n - 1):
        def at(t):
            full = [out[-1]] + inn + [out[0]]
            u = (1 - t) * (len(full) - 1)
            j = min(int(u), len(full) - 2)
            f = u - j
            return (full[j][0] * (1 - f) + full[j + 1][0] * f, full[j][1] * (1 - f) + full[j + 1][1] * f)
        plate(parts, "Moon", [out[k], out[k + 1], at((k + 1) / (n - 1)), at(k / (n - 1))],
              0.12, (0.78, 0.84, 1.0), 1.4)
    for x, z, q in ((0.45, 0.3, 0.17), (0.72, -0.25, 0.12), (0.2, -0.2, 0.1)):
        plate(parts, "Star", [(x + math.cos(math.pi / 4 * j) * (q if j % 2 == 0 else q * 0.35),
                               z + math.sin(math.pi / 4 * j) * (q if j % 2 == 0 else q * 0.35)) for j in range(8)],
              0.05, (1.0, 0.95, 0.7), 1.8)
    export_model("fx_moon", parts)


def build_knives():
    clear_scene()
    parts = []
    for k in range(7):
        x = -0.9 + k * 0.3
        z = 0.32 * math.cos(k * 2.3)
        y = 0.1 * math.sin(k * 1.7)
        plate(parts, "Blade", [(x - 0.065, z + 0.2), (x - 0.05, z - 0.3), (x, z - 0.55), (x + 0.05, z - 0.3), (x + 0.065, z + 0.2)],
              0.03, (0.88, 0.96, 1.0), 1.5, y=y)
        plate(parts, "Guard", [(x - 0.13, z + 0.25), (x - 0.13, z + 0.19), (x + 0.13, z + 0.19), (x + 0.13, z + 0.25)],
              0.06, (1.0, 0.8, 0.4), 1.2, y=y)
        plate(parts, "Grip", [(x - 0.035, z + 0.46), (x - 0.035, z + 0.25), (x + 0.035, z + 0.25), (x + 0.035, z + 0.46)],
              0.06, (0.6, 0.35, 0.2), 0.9, y=y)
    export_model("fx_knives", parts)


def build_cage():
    clear_scene()
    parts = []
    for k in range(8):
        a = k * math.pi / 4
        pts = []
        for j in range(5):
            r = 0.72 + (0.12 if (j + k) % 2 else -0.06)
            if j == 4:
                r = 0.2
            pts.append((math.cos(a) * r, math.sin(a) * r, -0.8 + j * 0.42))
        tube(parts, pts, 0.028, (0.6, 0.85, 1.0), 1.7, 4)
    for z in (-0.8, 0.05):
        pts = [(math.cos(k * math.pi / 6) * 0.72, math.sin(k * math.pi / 6) * 0.72, z) for k in range(13)]
        tube(parts, pts, 0.03, (0.8, 0.95, 1.0), 1.6, 4)
    export_model("fx_cage", parts)


def build_pillar():
    clear_scene()
    parts = []
    for k in range(9):
        a = k * 2.4
        r = 0.32 * (1 - k / 14)
        h = 1.5 - 0.09 * k
        bpy.ops.mesh.primitive_cone_add(
            vertices=6, radius1=0.24, radius2=0.0, depth=h,
            location=(math.cos(a) * r, math.sin(a) * r, h / 2 - 0.8 + 0.06 * k))
        obj = bpy.context.active_object
        orient(obj, (math.cos(a + 1.2) * 0.22, math.sin(a + 1.2) * 0.22, 1.0))
        heat = k / 8
        add_part(parts, obj, (1.0, 0.38 + 0.45 * heat, 0.08 + 0.35 * heat), 1.35 + 0.3 * heat)
    for k in range(7):
        ball(parts, (math.cos(k * 1.9) * 0.5, math.sin(k * 1.9) * 0.4, -0.5 + k * 0.24), 0.06, (1.0, 0.75, 0.25), 1.7)
    export_model("fx_pillar", parts)


def build_shards():
    clear_scene()
    parts = []
    for k in range(11):
        a = k * 2.4
        r = 0.25 + 0.065 * k
        x, z = math.cos(a) * r, math.sin(a) * r
        q = 0.2 - 0.008 * k
        t = k * 1.3
        plate(parts, "Shard", [(x + math.cos(t) * q, z + math.sin(t) * q),
                               (x + math.cos(t + 1.9) * q * 0.7, z + math.sin(t + 1.9) * q * 0.7),
                               (x + math.cos(t + 3.6) * q * 1.2, z + math.sin(t + 3.6) * q * 1.2)],
              0.07, (0.95, 0.88, 0.75) if k % 2 else (0.75, 0.82, 0.95), 1.35, y=(k % 4) * 0.12 - 0.2)
    export_model("fx_shards", parts)


def build_skull():
    clear_scene()
    parts = []
    bone = (0.93, 0.9, 0.8)
    ball(parts, (0, 0, 0.2), 0.62, bone, 1.1, 2, (1.0, 0.8, 0.95))
    plate(parts, "Jaw", [(-0.32, -0.2), (-0.26, -0.68), (0.26, -0.68), (0.32, -0.2)], 0.55, bone, 1.0, y=-0.1)
    for sx in (-1, 1):
        ball(parts, (sx * 0.24, -0.45, 0.14), 0.18, (0.12, 0.02, 0.18), 0.2, 1, (1, 0.6, 1.1))
        ball(parts, (sx * 0.24, -0.58, 0.14), 0.06, (0.95, 0.35, 1.0), 2.0)
    plate(parts, "Nose", [(-0.07, -0.16), (0.07, -0.16), (0.0, 0.0)], 0.1, (0.12, 0.02, 0.18), 0.2, y=-0.5)
    for k in range(4):
        x = -0.18 + k * 0.12
        plate(parts, "Gap", [(x - 0.012, -0.64), (x + 0.012, -0.64), (x + 0.012, -0.42), (x - 0.012, -0.42)],
              0.05, (0.12, 0.02, 0.18), 0.2, y=-0.39)
    export_model("fx_skull", parts)


def boomerang(name, wood, edge, width):
    # Two arms swept back from an elbow, in strips, with a bright leading edge.
    clear_scene()
    parts = []
    for sx in (-1, 1):
        for k in range(5):
            def rim(u):
                x = sx * u * 0.95
                z = 0.42 - 0.95 * u ** 1.35
                w = width * (1 - 0.45 * u)
                return (x, z), (x, z - w), (x, z + 0.05)
            (a, b, c), (a2, b2, c2) = rim(k / 5), rim((k + 1) / 5)
            q = [b, b2, a2, a]
            e = [a, a2, c2, c]
            if sx < 0:
                q.reverse()
                e.reverse()
            plate(parts, "Arm", q, 0.09, wood, 1.0)
            plate(parts, "Edge", e, 0.05, edge, 1.7)
        if width > 0.3:
            plate(parts, "Band", [(sx * 0.42 - 0.06, -0.22), (sx * 0.42 + 0.06, -0.22),
                                  (sx * 0.42 + 0.06, 0.2), (sx * 0.42 - 0.06, 0.2)], 0.14, edge, 1.3)
    export_model(name, parts)


def build_boomerang():
    boomerang("fx_boomerang", (0.75, 0.45, 0.2), (0.7, 1.0, 0.75), 0.24)


def build_greatboomerang():
    boomerang("fx_greatboomerang", (0.4, 0.46, 0.56), (1.0, 0.85, 0.5), 0.42)


def build_vortex():
    # A black heart with four arms wound into it.
    clear_scene()
    parts = []
    ball(parts, (0, 0, 0), 0.26, (0.05, 0.02, 0.1), 0.2, 2, (1, 0.5, 1))
    for arm in range(4):
        for k in range(7):
            def at(u, w):
                a = arm * math.pi / 2 + u * 3.6
                r = 0.3 + 0.7 * u
                return math.cos(a) * (r + w), math.sin(a) * (r + w)
            u, v = k / 7, (k + 1) / 7
            wu, wv = 0.11 * (1 - u) + 0.01, 0.11 * (1 - v) + 0.01
            plate(parts, "Arm", [at(u, -wu), at(u, wu), at(v, wv), at(v, -wv)],
                  0.05, (0.55 + 0.4 * u, 0.3 + 0.3 * u, 1.0), 1.4)
    export_model("fx_vortex", parts)


def build_cross():
    clear_scene()
    parts = []
    for a in (math.pi / 2, 0, math.pi, -math.pi / 2):
        ln = 1.25 if a == -math.pi / 2 else 0.85
        dx, dz = math.cos(a), math.sin(a)
        for w, d, col, e in ((0.17, 0.08, (1.0, 0.82, 0.4), 1.4), (0.08, 0.16, (1.0, 1.0, 0.92), 1.8)):
            plate(parts, "Bar", [(dz * w, -dx * w), (dx * ln * 0.8 + dz * w * 0.7, dz * ln * 0.8 - dx * w * 0.7),
                                 (dx * ln, dz * ln),
                                 (dx * ln * 0.8 - dz * w * 0.7, dz * ln * 0.8 + dx * w * 0.7), (-dz * w, dx * w)],
                  d, col, e)
    export_model("fx_cross", parts)


def build_hand():
    clear_scene()
    parts = []
    skin, glow = (1.0, 0.84, 0.62), (1.0, 0.95, 0.75)
    plate(parts, "Palm", [(-0.3, -0.55), (0.26, -0.55), (0.34, 0.02), (-0.34, 0.06)], 0.16, skin, 1.2)
    for x, lean, ln in ((-0.27, -0.16, 0.5), (-0.09, -0.05, 0.62), (0.09, 0.05, 0.58), (0.26, 0.15, 0.44)):
        plate(parts, "Finger", [(x - 0.075, 0.0), (x + 0.075, 0.0), (x + lean + 0.06, ln),
                                (x + lean, ln + 0.07), (x + lean - 0.06, ln)], 0.13, skin, 1.3)
    plate(parts, "Thumb", [(0.24, -0.42), (0.34, -0.12), (0.66, 0.16), (0.72, 0.08), (0.5, -0.24)], 0.13, skin, 1.3)
    ball(parts, (0, -0.1, -0.24), 0.14, glow, 1.9, 1, (1, 0.5, 1))
    export_model("fx_hand", parts)


# ---- Things that are thrown, swung, rung or dropped (moves.js).  What flies
# points along +x, so that it can be aimed.

def disc(cx, cz, r, n=12, squash=1.0):
    return [(cx + math.cos(k * 2 * math.pi / n) * r, cz + math.sin(k * 2 * math.pi / n) * r * squash) for k in range(n)]


def band(parts, r0, r1, a0, a1, n, depth, color, emissive):
    # Part of a flat ring, in pieces, as plates must be convex.
    for k in range(n):
        a, b = a0 + (a1 - a0) * k / n, a0 + (a1 - a0) * (k + 1) / n
        plate(parts, "Band", [(math.cos(a) * r0, math.sin(a) * r0), (math.cos(a) * r1, math.sin(a) * r1),
                              (math.cos(b) * r1, math.sin(b) * r1), (math.cos(b) * r0, math.sin(b) * r0)],
              depth, color, emissive)


def build_arrow():
    clear_scene()
    parts = []
    tube(parts, [(-0.9, 0, 0), (0.7, 0, 0)], 0.035, (0.7, 0.45, 0.22), 1.0, 5)
    for flat in (0, 1):
        head = [(0.62, -0.13), (1.0, 0.0), (0.62, 0.13)]
        vane = [(-0.95, -0.17), (-0.62, 0.0), (-0.95, 0.17), (-0.82, 0.0)]
        for shape, col, e in ((head, (0.85, 0.95, 1.0), 1.7), (vane, (1.0, 0.85, 0.5), 1.3)):
            obj = plate(parts, "Flat", shape, 0.03, col, e)
            obj.rotation_euler = (flat * math.pi / 2, 0, 0)
    bpy.context.view_layer.update()
    export_model("fx_arrow", parts)


def build_beam():
    # One long, for stretching between two places.
    clear_scene()
    parts = []
    tube(parts, [(-1, 0, 0), (1, 0, 0)], 0.075, (1.0, 1.0, 0.95), 2.0, 6)
    tube(parts, [(-0.98, 0, 0), (0.98, 0, 0)], 0.14, (0.75, 0.85, 1.0), 1.0, 6)
    export_model("fx_beam", parts)


def build_fork():
    # Lightning, from the top down.
    clear_scene()
    parts = []
    main = [(0.1, 0, 1.3), (-0.2, 0, 0.8), (0.12, 0, 0.55), (-0.1, 0, 0.05), (0.2, 0, -0.2), (0.0, 0, -1.0)]
    tube(parts, main, 0.055, (0.9, 0.97, 1.0), 2.0, 4)
    for side in ([main[1], (-0.55, 0, 0.45), (-0.45, 0, 0.15)], [main[3], (-0.45, 0, -0.3), (-0.35, 0, -0.6)],
                 [main[2], (0.5, 0, 0.25), (0.45, 0, -0.05)]):
        tube(parts, side, 0.03, (0.7, 0.88, 1.0), 1.8, 4)
    export_model("fx_fork", parts)


def build_note():
    clear_scene()
    parts = []
    plate(parts, "Head", disc(-0.2, -0.55, 0.3, 10, 0.72), 0.16, (1.0, 0.95, 0.85), 1.5)
    plate(parts, "Stem", [(0.0, -0.55), (0.1, -0.55), (0.1, 0.8), (0.0, 0.8)], 0.12, (1.0, 0.95, 0.85), 1.4)
    plate(parts, "Flag", [(0.1, 0.8), (0.1, 0.45), (0.5, 0.08), (0.42, 0.42)], 0.1, (1.0, 0.9, 0.7), 1.6)
    export_model("fx_note", parts)


def build_bell():
    clear_scene()
    parts = []
    brass = (1.0, 0.76, 0.34)
    rim = [(0.0, 0.62), (0.3, 0.52), (0.4, 0.2), (0.46, -0.2), (0.72, -0.5)]
    for (r0, z0), (r1, z1) in zip(rim, rim[1:]):
        bpy.ops.mesh.primitive_cone_add(vertices=12, radius1=r1, radius2=r0, depth=z0 - z1, location=(0, 0, (z0 + z1) / 2))
        add_part(parts, bpy.context.active_object, brass, 1.15)
    bpy.ops.mesh.primitive_torus_add(major_segments=16, minor_segments=5, major_radius=0.71, minor_radius=0.06, location=(0, 0, -0.5))
    add_part(parts, bpy.context.active_object, (1.0, 0.92, 0.6), 1.6)
    ball(parts, (0, 0, -0.66), 0.15, (0.6, 0.4, 0.2), 1.0)
    ball(parts, (0, 0, 0.7), 0.12, brass, 1.3)
    export_model("fx_bell", parts)


def build_needle():
    clear_scene()
    parts = []
    plate(parts, "Blade", [(-0.55, -0.045), (0.7, -0.03), (1.0, 0.0), (0.7, 0.03), (-0.55, 0.045)], 0.07, (0.9, 0.97, 1.0), 1.8)
    plate(parts, "Guard", [(-0.62, -0.16), (-0.54, -0.16), (-0.54, 0.16), (-0.62, 0.16)], 0.12, (1.0, 0.82, 0.4), 1.4)
    plate(parts, "Grip", [(-0.92, -0.04), (-0.62, -0.04), (-0.62, 0.04), (-0.92, 0.04)], 0.08, (0.5, 0.3, 0.2), 0.9)
    export_model("fx_needle", parts)


def build_sword():
    # Point down, to fall or stand.
    clear_scene()
    parts = []
    plate(parts, "Blade", [(-0.15, 0.5), (-0.12, -0.75), (0.0, -1.1), (0.12, -0.75), (0.15, 0.5)], 0.06, (0.8, 0.9, 1.0), 1.5)
    plate(parts, "Fuller", [(-0.035, 0.5), (-0.03, -0.7), (0.03, -0.7), (0.035, 0.5)], 0.09, (1.0, 1.0, 1.0), 1.9)
    plate(parts, "Guard", [(-0.42, 0.5), (0.42, 0.5), (0.36, 0.63), (-0.36, 0.63)], 0.14, (1.0, 0.8, 0.35), 1.4)
    plate(parts, "Grip", [(-0.06, 0.63), (0.06, 0.63), (0.06, 0.98), (-0.06, 0.98)], 0.1, (0.5, 0.28, 0.16), 0.9)
    ball(parts, (0, 0, 1.04), 0.1, (1.0, 0.8, 0.35), 1.4)
    export_model("fx_sword", parts)


def build_spear():
    clear_scene()
    parts = []
    tube(parts, [(-1.5, 0, 0), (0.7, 0, 0)], 0.045, (0.6, 0.4, 0.22), 1.0, 5)
    for flat in (0, 1):
        obj = plate(parts, "Head", [(0.66, 0.0), (0.82, -0.17), (1.35, 0.0), (0.82, 0.17)], 0.05, (0.9, 0.97, 1.0), 1.7)
        obj.rotation_euler = (flat * math.pi / 2, 0, 0)
    bpy.context.view_layer.update()
    export_model("fx_spear", parts)


def build_maul():
    clear_scene()
    parts = []
    iron, edge = (0.5, 0.55, 0.66), (1.0, 0.85, 0.5)
    plate(parts, "Haft", [(-0.06, -0.3), (0.06, -0.3), (0.06, 1.2), (-0.06, 1.2)], 0.12, (0.6, 0.38, 0.2), 1.0)
    plate(parts, "Head", [(-0.62, -0.62), (0.62, -0.62), (0.62, -0.08), (-0.62, -0.08)], 0.5, iron, 1.0)
    for sx in (-1, 1):
        plate(parts, "Cap", [(sx * 0.5, -0.7), (sx * 0.72, -0.7), (sx * 0.72, 0.0), (sx * 0.5, 0.0)][::sx], 0.6, edge, 1.4)
    export_model("fx_maul", parts)


def build_axe():
    clear_scene()
    parts = []
    plate(parts, "Haft", [(-0.05, -1.0), (0.05, -1.0), (0.05, 0.85), (-0.05, 0.85)], 0.1, (0.6, 0.38, 0.2), 1.0)
    for sx in (-1, 1):
        plate(parts, "Bit", [(sx * 0.05, 0.25), (sx * 0.55, 0.0), (sx * 0.62, 0.42), (sx * 0.55, 0.85), (sx * 0.05, 0.6)][::sx],
              0.09, (0.62, 0.7, 0.82), 1.2)
        plate(parts, "Edge", [(sx * 0.55, 0.0), (sx * 0.7, 0.05), (sx * 0.78, 0.42), (sx * 0.7, 0.8), (sx * 0.55, 0.85), (sx * 0.62, 0.42)][::sx],
              0.05, (1.0, 0.98, 0.9), 1.9)
    export_model("fx_axe", parts)


def build_coil():
    # A spring of current, standing.
    clear_scene()
    parts = []
    pts = [(math.cos(k * math.pi / 5) * (0.7 - 0.006 * k), math.sin(k * math.pi / 5) * (0.7 - 0.006 * k), -0.9 + k * 0.045) for k in range(41)]
    tube(parts, pts, 0.045, (0.7, 0.92, 1.0), 1.8, 4)
    export_model("fx_coil", parts)


def build_drop():
    clear_scene()
    parts = []
    ball(parts, (0, 0, -0.2), 0.32, (1.0, 0.5, 0.45), 1.2, 1)
    bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.29, radius2=0.0, depth=0.75, location=(0, 0, 0.28))
    add_part(parts, bpy.context.active_object, (1.0, 0.55, 0.5), 1.3)
    export_model("fx_drop", parts)


def build_feather():
    clear_scene()
    parts = []
    for sx in (-1, 1):
        for k in range(6):
            z = 0.75 - k * 0.25
            w = 0.28 * math.sin(math.pi * (k + 1.2) / 7.5)
            plate(parts, "Vane", [(0, z), (sx * w, z + 0.12), (sx * w * 0.9, z - 0.08), (0, z - 0.24)][::sx], 0.03, (0.95, 0.97, 1.0), 1.3)
    plate(parts, "Quill", [(-0.02, -1.0), (0.02, -1.0), (0.015, 0.8), (-0.015, 0.8)], 0.06, (1.0, 0.9, 0.7), 1.5)
    export_model("fx_feather", parts)


def build_eye():
    clear_scene()
    parts = []
    lid = [(-1.0, 0.0), (-0.5, -0.36), (0.0, -0.48), (0.5, -0.36), (1.0, 0.0), (0.5, 0.36), (0.0, 0.48), (-0.5, 0.36)]
    plate(parts, "Rim", [(x * 1.12, z * 1.2) for x, z in lid], 0.06, (0.75, 0.45, 1.0), 1.6)
    plate(parts, "White", lid, 0.12, (0.95, 0.92, 0.85), 1.1)
    plate(parts, "Iris", disc(0, 0, 0.36, 12), 0.18, (0.85, 0.3, 1.0), 1.7)
    plate(parts, "Slit", [(0, -0.33), (0.09, 0), (0, 0.33), (-0.09, 0)], 0.24, (0.05, 0.0, 0.1), 0.2)
    export_model("fx_eye", parts)


def build_rune():
    # A drawn circle, seen face on.
    clear_scene()
    parts = []
    band(parts, 0.94, 1.0, 0, 2 * math.pi, 28, 0.05, (1.0, 0.95, 0.75), 1.7)
    band(parts, 0.68, 0.72, 0, 2 * math.pi, 22, 0.05, (1.0, 0.9, 0.65), 1.5)
    for k in range(6):
        a, b = k * math.pi / 3 + math.pi / 6, (k + 2) * math.pi / 3 + math.pi / 6
        tube(parts, [(math.cos(a) * 0.68, 0, math.sin(a) * 0.68), (math.cos(b) * 0.68, 0, math.sin(b) * 0.68)], 0.018, (1.0, 0.95, 0.8), 1.5, 4)
    for k in range(12):
        a = k * math.pi / 6
        c, s = math.cos(a), math.sin(a)
        plate(parts, "Mark", [(c * 0.77 - s * 0.03, s * 0.77 + c * 0.03), (c * 0.77 + s * 0.03, s * 0.77 - c * 0.03),
                              (c * 0.89 + s * (0.03 + 0.03 * (k % 3)), s * 0.89 - c * (0.03 + 0.03 * (k % 3))),
                              (c * 0.89 - s * 0.03, s * 0.89 + c * 0.03)], 0.05, (1.0, 1.0, 0.9), 1.8)
    export_model("fx_rune", parts)


def build_lantern():
    # A censer on its chain: it hangs from the top.
    clear_scene()
    parts = []
    brass = (0.95, 0.68, 0.3)
    for sx in (-1, 1):
        tube(parts, [(0, 0, 1.5), (sx * 0.28, 0, 0.25)], 0.02, brass, 1.2, 4)
    ball(parts, (0, 0, 0), 0.38, brass, 1.0, 2, (1, 1, 0.85))
    for k in range(6):
        a = k * math.pi / 3
        ball(parts, (math.cos(a) * 0.33, math.sin(a) * 0.33, 0.05), 0.09, (1.0, 0.55, 0.15), 2.0)
    bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.26, radius2=0.05, depth=0.3, location=(0, 0, 0.38))
    add_part(parts, bpy.context.active_object, brass, 1.3)
    export_model("fx_lantern", parts)


def build_smoke():
    clear_scene()
    parts = []
    for k in range(9):
        a = k * 2.4
        r = 0.12 * math.sqrt(k) * 1.6
        ball(parts, (math.cos(a) * r, math.sin(a) * r * 0.4, math.sin(a) * r * 0.8), 0.34 - 0.02 * k,
             (0.78, 0.8, 0.82) if k % 2 else (0.62, 0.64, 0.68), 0.7, 1)
    export_model("fx_smoke", parts)


def build_ribbon():
    # A strip of bandage, waving.
    clear_scene()
    parts = []
    for k in range(12):
        x0, x1 = -1 + k / 6, -1 + (k + 1) / 6
        z0, z1 = 0.16 * math.sin(x0 * 4), 0.16 * math.sin(x1 * 4)
        plate(parts, "Strip", [(x0, z0 - 0.12), (x1, z1 - 0.12), (x1, z1 + 0.12), (x0, z0 + 0.12)], 0.03,
              (1.0, 0.98, 0.92) if k % 3 else (0.7, 1.0, 0.8), 1.3)
    export_model("fx_ribbon", parts)


def build_spark():
    # Four long points and four short.
    clear_scene()
    parts = []
    for k in range(8):
        a, ln = k * math.pi / 4, 1.0 if k % 2 == 0 else 0.45
        c, s = math.cos(a), math.sin(a)
        plate(parts, "Ray", [(-s * 0.1, c * 0.1), (s * 0.1, -c * 0.1), (c * ln, s * ln)], 0.06, (1.0, 1.0, 0.9), 1.9)
    export_model("fx_spark", parts)


# With names after "--", only those are built again.
BUILDERS = {k[len("build_"):]: f for k, f in list(globals().items()) if k.startswith("build_")}
names = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else list(BUILDERS)
for n in names:
    BUILDERS[n]()
print("effects done")
