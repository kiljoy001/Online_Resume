import os
import math
import struct
import bpy
from mathutils import Vector

OUT_DIR = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_part(parts, obj, color, emissive=1.15):
    bpy.context.view_layer.objects.active = obj
    # Smooth-shaded sculptural 3D musical notes so specular highlights glide across the curves
    if obj.type == "MESH":
        for poly in obj.data.polygons:
            poly.use_smooth = True
    parts.append((obj, color, emissive))
    return obj


def make_notehead(parts, loc, rot_z=0.35, color=(1.0, 0.84, 0.28), emissive=1.25):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0, location=loc)
    obj = bpy.context.active_object
    # Classic calligraphic oval notehead (tilted slightly upward right)
    obj.scale = (0.20, 0.11, 0.145)
    obj.rotation_euler = (0.0, -rot_z, 0.0)
    return add_part(parts, obj, color, emissive)


def make_stem(parts, p0, p1, radius=0.036, color=(1.0, 0.90, 0.45), emissive=1.05):
    v0, v1 = Vector(p0), Vector(p1)
    dv = v1 - v0
    length = dv.length
    mid = (v0 + v1) * 0.5
    q = Vector((0, 0, 1)).rotation_difference(dv.normalized())
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=radius, depth=length, location=mid)
    obj = bpy.context.active_object
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = q
    return add_part(parts, obj, color, emissive)


def make_curve_ribbon(parts, name, points, bevel_depth=0.036, extrude=0.025,
                      color=(0.76, 0.52, 1.0), emissive=1.35):
    curve_data = bpy.data.curves.new(name=name, type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = 10
    curve_data.bevel_depth = bevel_depth
    curve_data.bevel_resolution = 3
    curve_data.extrude = extrude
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


def export_note(name, parts):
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
                # Convert Blender Z-up -> WebGPU Y-up
                wx, wy, wz = v.x, v.z, -v.y
                nx, ny, nz = vn.x, vn.z, -vn.y
                min_x, max_x = min(min_x, wx), max(max_x, wx)
                min_y, max_y = min(min_y, wy), max(max_y, wy)
                min_z, max_z = min(min_z, wz), max(max_z, wz)
                p_verts.append((wx, wy, wz, nx, ny, nz))
            p_tris.append((tbase, tbase + 1, tbase + 2))
        all_tris.append((p_verts, p_tris, color, emissive))
        eval_obj.to_mesh_clear()

    # Center around origin so rotation/scaling in WebGPU pivots cleanly around the note center
    cx = 0.5 * (min_x + max_x)
    cy = 0.5 * (min_y + max_y)
    cz = 0.5 * (min_z + max_z)

    for p_verts, p_tris, color, emissive in all_tris:
        base = len(verts) // 16
        for (wx, wy, wz, nx, ny, nz) in p_verts:
            x, y, z = wx - cx, wy - cy, wz - cz
            u = 0.5 + x * 0.8
            v = 0.5 + y * 0.8
            verts.extend([
                x, y, z,
                nx, ny, nz,
                u, v,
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


def build_note_eighth():
    clear_scene()
    parts = []
    gold = (1.0, 0.84, 0.28)
    gold_hi = (1.0, 0.94, 0.58)
    violet = (0.78, 0.52, 1.0)

    # Notehead at bottom-left, stem rising on right edge, graceful sweeping flag
    make_notehead(parts, (-0.12, 0.0, -0.34), rot_z=0.38, color=gold, emissive=1.25)
    make_stem(parts, (0.04, 0.0, -0.29), (0.04, 0.0, 0.44), radius=0.038, color=gold_hi, emissive=1.15)
    # Flowing calligraphic flag curving out and down
    make_curve_ribbon(
        parts, "EighthFlag",
        [
            (0.04, 0.0, 0.43),
            (0.24, 0.02, 0.34),
            (0.36, 0.03, 0.14),
            (0.27, 0.01, -0.06),
        ],
        bevel_depth=0.034, extrude=0.028, color=violet, emissive=1.40,
    )
    export_note("note_eighth", parts)


def build_note_beamed():
    clear_scene()
    parts = []
    gold = (1.0, 0.82, 0.26)
    gold_hi = (1.0, 0.93, 0.55)
    violet = (0.72, 0.48, 1.0)

    # Left & right noteheads slightly staggered in height
    make_notehead(parts, (-0.30, 0.0, -0.36), rot_z=0.36, color=gold, emissive=1.25)
    make_notehead(parts, (0.18, 0.0, -0.26), rot_z=0.36, color=gold, emissive=1.25)
    # Twin stems
    make_stem(parts, (-0.14, 0.0, -0.31), (-0.14, 0.0, 0.34), radius=0.034, color=gold_hi, emissive=1.12)
    make_stem(parts, (0.34, 0.0, -0.21), (0.34, 0.0, 0.44), radius=0.034, color=gold_hi, emissive=1.12)
    # Primary top beam + secondary lower harmonic beam
    make_stem(parts, (-0.16, 0.0, 0.34), (0.36, 0.0, 0.44), radius=0.052, color=violet, emissive=1.45)
    make_stem(parts, (-0.14, 0.0, 0.21), (0.34, 0.0, 0.31), radius=0.034, color=gold_hi, emissive=1.30)
    export_note("note_beamed", parts)


def build_note_clef():
    clear_scene()
    parts = []
    gold = (1.0, 0.86, 0.32)
    violet = (0.82, 0.56, 1.0)

    # Sculptural 3D treble-clef / chime spiral
    make_curve_ribbon(
        parts, "TrebleSpiral",
        [
            (-0.08, 0.0, -0.46),
            (0.02, 0.0, -0.50),
            (0.06, 0.0, -0.30),
            (-0.04, 0.0, 0.22),
            (0.04, 0.02, 0.48),
            (0.16, 0.03, 0.34),
            (-0.08, 0.02, 0.06),
            (-0.20, 0.0, -0.14),
            (-0.04, -0.02, -0.26),
            (0.18, -0.02, -0.16),
            (0.14, 0.0, 0.02),
            (0.00, 0.01, -0.04),
        ],
        bevel_depth=0.036, extrude=0.020, color=gold, emissive=1.35,
    )
    # Luminous violet resonant chime bead at bottom curl
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.075, location=(-0.10, 0.0, -0.44))
    add_part(parts, bpy.context.active_object, violet, emissive=1.65)
    export_note("note_clef", parts)


if __name__ == "__main__":
    build_note_eighth()
    build_note_beamed()
    build_note_clef()
