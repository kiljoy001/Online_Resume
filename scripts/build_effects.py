import os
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
# Run: /usr/bin/blender --background --python scripts/build_effects.py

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
    # Sword slash: one broad tapered crescent blade with a bright
    # core, in the camera plane.  Distinct from fx_arc's two thin
    # counter-curved ribbons: this reads as a swung edge.
    clear_scene()
    parts = []
    make_ribbon(parts, "SlashBlade", [
        (-0.95, 0.0, -0.72), (-0.58, 0.0, 0.10),
        (0.05, 0.0, 0.58), (0.88, 0.0, 0.38),
    ], 0.13, (0.92, 0.95, 1.0), 1.5)
    make_ribbon(parts, "SlashCore", [
        (-0.88, 0.0, -0.66), (-0.52, 0.0, 0.12),
        (0.08, 0.0, 0.52), (0.80, 0.0, 0.34),
    ], 0.05, (1.0, 1.0, 1.0), 1.7)
    bpy.ops.mesh.primitive_cone_add(
        vertices=6, radius1=0.11, radius2=0.0, depth=0.42,
        location=(0.98, 0.0, 0.30))
    obj = bpy.context.active_object
    orient(obj, (0.75, 0.0, -0.35))
    add_part(parts, obj, (0.92, 0.95, 1.0), 1.5)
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


build_ring()
build_burst()
build_arc()
build_canopy()
build_slash()
build_spike()
build_bolt()
build_fang()
print("effects done")
