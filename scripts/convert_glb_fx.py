import os
import struct
import sys
import bpy
from mathutils import Vector

# Convert a Hunyuan-generated GLB (from the SYCL shape stage)
# into a VMSH v1 effect model: decimated hard (an effect mesh
# must be thousands of triangles, not hundreds of thousands),
# recentered, scaled to TARGET_H, and given an ember gradient
# as baked vertex color.  The FxBurstSystem shader tints and
# lights it from there.
#
# Run: /usr/bin/blender --background --python \
#        scripts/convert_glb_fx.py -- IN.glb OUT_NAME [TARGET_TRIS]

argv = sys.argv[sys.argv.index("--") + 1:]
src, name = argv[0], argv[1]
target_tris = int(argv[2]) if len(argv) > 2 else 2200
TARGET_H = 1.7

OUT_DIR = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/models"
os.makedirs(OUT_DIR, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if not objs:
    raise SystemExit("no mesh in glb")
bpy.ops.object.select_all(action="DESELECT")
for o in objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = objs[0]
if len(objs) > 1:
    bpy.ops.object.join()
obj = bpy.context.view_layer.objects.active

tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
if tris > target_tris:
    mod = obj.modifiers.new("dec", "DECIMATE")
    mod.ratio = max(0.001, target_tris / tris)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
print(f"decimated to {tris} tris")

depsgraph = bpy.context.evaluated_depsgraph_get()
eval_obj = obj.evaluated_get(depsgraph)
me = eval_obj.to_mesh()
me.calc_loop_triangles()
wm = eval_obj.matrix_world
nm = wm.to_3x3().inverted_safe().transposed()

raw = []
for t in me.loop_triangles:
    for vi in t.vertices:
        v = wm @ me.vertices[vi].co
        vn = (nm @ me.vertices[vi].normal).normalized()
        raw.append((v.x, v.z, -v.y, vn.x, vn.z, -vn.y))
eval_obj.to_mesh_clear()

xs = [r[0] for r in raw]
ys = [r[1] for r in raw]
zs = [r[2] for r in raw]
cx, cy, cz = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, (min(zs) + max(zs)) / 2
height = max(max(ys) - min(ys), 1e-6)
s = TARGET_H / height

verts = []
indices = []
for i, (x, y, z, nx, ny, nz) in enumerate(raw):
    px, py, pz = (x - cx) * s, (y - cy) * s, (z - cz) * s
    u = min(1.0, max(0.0, py / TARGET_H + 0.5))
    # Ember gradient: dark crust low, bright molten high.
    col = (0.45 + 0.55 * u, 0.10 + 0.55 * u * u, 0.02 + 0.16 * u * u)
    verts.extend([
        px, py, pz, nx, ny, nz, 0.5, 0.5,
        col[0], col[1], col[2], 1.0,
        15.0, 1.5, 0.0, 0.0,
    ])
    indices.append(i)

out_path = os.path.join(OUT_DIR, f"{name}.bin")
with open(out_path, "wb") as f:
    f.write(struct.pack("<4sIII", b"VMSH", 1, len(raw), len(indices)))
    f.write(struct.pack(f"<{len(verts)}f", *verts))
    f.write(struct.pack(f"<{len(indices)}I", *indices))
print(f"Exported {out_path}: {len(raw)} verts, {len(indices) // 3} tris")
