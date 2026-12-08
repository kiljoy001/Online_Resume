#!/usr/bin/env python3
"""build_dungeon_blocks.py - Vaultfall modular dungeon block library.

Sculpts sixteen 3x3-cell Daggerfall-style dungeon blocks in headless Blender
and exports them as VMSH v1 binaries for the WebGPU renderer.

VMSH v1 layout (matches scripts/build_notes.py and the loader in
OnlineResume/wwwroot/webgpu/webgpu3d.js):

    header  : <4sIII  = b"VMSH", version 1, vertexCount, indexCount
    vertices: 16 little-endian float32 per vertex
              pos3, normal3, uv2, rgba4, mat4(materialId, emissive, seed, spare)
    indices : indexCount <uint32

Blender is Z-up; the exporter converts to the renderer's Y-up frame with
    world = (v.x, v.z, -v.y)
so a block that spans X/Z in [-4.2, +4.2] and sits on Blender Y = 0 exports
with its floor on WebGPU Y = 0 and its footprint unchanged in X/Z.

Material ids are the ones defined at the top of webgpu3d.js:
    0 stone, 1 flagstone, 2 plaster, 3 wood, 4 cobble, 5 roof, 6 iron,
    7 window, 8 sign, 9 dirt, 10 bark, 11 foliage, 12 flame, 13 portal,
    14 trim, 15 organic, 16 leaf card.
webgpu3d.js has no dedicated water id, so cistern water is authored as
MAT_FLAGSTONE (1) with a cool tint: that shader path already lays puddles and
wet specular over the flagstone courses.  Glowing crystal uses MAT_ORGANIC
with a raised emissive strength, which is the only generic path in the shader
that multiplies tint by emissiveStr.

Geometry conventions:
    1 Vaultfall cell = 2.8 m, so one block is 3x3 cells = 8.4 m x 8.4 m.
    Block origin = footprint centre, floor plane Y = 0 (never recentred).
    Doorway sockets are 2.4 m wide x 3.0 m tall with a semicircular head
    (springing at 1.8 m, radius 1.2 m) cut flush through the boundary wall,
    dressed with stone voussoirs on the interior face so neighbouring blocks
    butt together without overlap.

Run with:
    blender --background --python scripts/build_dungeon_blocks.py
"""

import math
import os
import struct

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

# ------------------------------------------------------------------ constants

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "OnlineResume", "wwwroot", "webgpu", "models", "blocks")
TAB_PATH = os.path.join(OUT_DIR, "blocks.tab")

HALF = 4.2                 # block half extent (3 x 2.8 m cells = 8.4 m)
WALL_T = 0.55              # boundary wall thickness, grown inwards
DOOR_W = 2.4               # standard socket opening width
DOOR_H = 3.0               # standard socket opening height
ARCH_SPRING = DOOR_H - DOOR_W * 0.5   # 1.8 m springing line
H_STD = 4.2                # standard interior clearance
CEIL_T = 0.28              # ceiling slab thickness
FLOOR_T = 0.22
H_NAVE = 6.8               # double-height bell nave

# material ids (webgpu3d.js)
MAT_STONE = 0
MAT_FLAGSTONE = 1
MAT_PLASTER = 2
MAT_WOOD = 3
MAT_COBBLE = 4
MAT_ROOF = 5
MAT_IRON = 6
MAT_WINDOW = 7
MAT_SIGN = 8
MAT_DIRT = 9
MAT_BARK = 10
MAT_FOLIAGE = 11
MAT_FLAME = 12
MAT_PORTAL = 13
MAT_TRIM = 14
MAT_ORGANIC = 15
MAT_LEAF_CARD = 16

MAT_WATER = MAT_FLAGSTONE  # see module docstring

PAL = {
    "stone": (0.50, 0.48, 0.44),
    "stone_dark": (0.34, 0.33, 0.31),
    "stone_moss": (0.30, 0.40, 0.24),
    "trim": (0.66, 0.62, 0.55),
    "trim_warm": (0.70, 0.64, 0.53),
    "floor": (0.44, 0.42, 0.38),
    "floor_cool": (0.36, 0.40, 0.42),
    "wood": (0.27, 0.18, 0.10),
    "wood_dark": (0.17, 0.11, 0.06),
    "iron": (0.24, 0.25, 0.28),
    "bronze": (0.54, 0.37, 0.17),
    "gold": (0.92, 0.72, 0.30),
    "water": (0.14, 0.38, 0.46),
    "moss": (0.20, 0.35, 0.16),
    "bone": (0.70, 0.66, 0.54),
    "flame": (1.00, 0.52, 0.14),
    "flame_cool": (0.34, 0.86, 1.00),
    "flame_violet": (0.72, 0.46, 1.00),
    "crystal": (0.35, 0.92, 1.00),
    "crystal_violet": (0.68, 0.42, 1.00),
}

INWARD = {
    "N": Vector((0.0, 0.0, 1.0)),
    "S": Vector((0.0, 0.0, -1.0)),
    "E": Vector((-1.0, 0.0, 0.0)),
    "W": Vector((1.0, 0.0, 0.0)),
}

PARTS = []
MARKERS = []

# Geometry is authored in the renderer's Y-up frame (x, height, z) for direct
# reasoning about the game grid.  Every object is rotated +90 deg about Blender
# X so the scene itself is genuinely Z-up, and the exporter can then use the
# mandated (x, z, -y) conversion verbatim.
ROT_ZUP = Matrix.Rotation(math.pi * 0.5, 4, "X")


# ------------------------------------------------------------------ part model

class Part:
    __slots__ = ("obj", "mat", "color", "emissive", "seed", "uv_mode", "uv_scale")

    def __init__(self, obj, mat, color, emissive, seed, uv_mode, uv_scale):
        self.obj = obj
        self.mat = mat
        self.color = color
        self.emissive = emissive
        self.seed = seed
        self.uv_mode = uv_mode
        self.uv_scale = uv_scale


def reset_scene():
    """Drop every object and orphan mesh, keeping the Blender session alive."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)
    PARTS.clear()
    del MARKERS[:]


def _auto_seed():
    return 0.05 + (len(PARTS) * 0.37) % 0.9


def _finish(bm, name, mat, color, emissive=0.0, seed=None, smooth=False,
            uv_mode="planar", uv_scale=0.5, quat=None, loc=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.validate(verbose=False)

    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)

    for poly in me.polygons:
        if smooth == "sides":
            poly.use_smooth = len(poly.vertices) == 4
        else:
            poly.use_smooth = bool(smooth)

    t = Vector(loc) if loc is not None else Vector((0.0, 0.0, 0.0))
    r = quat.to_matrix().to_4x4() if quat is not None else Matrix.Identity(4)
    obj.matrix_world = ROT_ZUP @ Matrix.Translation(t) @ r

    PARTS.append(Part(obj, mat, color, float(emissive),
                      _auto_seed() if seed is None else float(seed),
                      uv_mode, uv_scale))
    return obj


# ------------------------------------------------------------------ primitives

def box(size, loc, quat=None, rot=None, bevel=0.0, mat=MAT_STONE,
        color=None, emissive=0.0, seed=None, uv_scale=0.5):
    """Axis box (optionally quaternion-rotated) with optional chiselled bevel."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=list(bm.verts))
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges),
                        offset=bevel, segments=1, affect="EDGES",
                        clamp_overlap=True, profile=0.5)
    if quat is None and rot is not None:
        quat = Euler(rot, "XYZ").to_quaternion()
    return _finish(bm, "box", mat, color or PAL["stone"], emissive, seed,
                   smooth=False, uv_scale=uv_scale, quat=quat, loc=loc)


def cyl(p0, p1, r0, r1, sides=12, mat=MAT_STONE, color=None, emissive=0.0,
        seed=None, slant=0.0, cap_ends=True):
    """Cone/cylinder between two points; sides smooth, caps flat."""
    p0, p1 = Vector(p0), Vector(p1)
    dv = p1 - p0
    length = dv.length
    if length < 1e-6:
        return None
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap_ends, cap_tris=False,
                          segments=sides, radius1=r0, radius2=r1,
                          depth=length)
    if slant:
        for v in bm.verts:
            if v.co.z > 0.0:
                v.co.z -= (v.co.x + 0.15) * slant
    q = Vector((0.0, 0.0, 1.0)).rotation_difference(dv.normalized())
    mid = (p0 + p1) * 0.5
    return _finish(bm, "cyl", mat, color or PAL["stone"], emissive, seed,
                   smooth="sides", uv_scale=0.5, quat=q, loc=mid)


def sphere(loc, radius, segs=12, rings=8, scale=(1.0, 1.0, 1.0),
           mat=MAT_STONE, color=None, emissive=0.0, seed=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings,
                              radius=radius)
    if scale != (1.0, 1.0, 1.0):
        bmesh.ops.scale(bm, vec=Vector(scale), verts=list(bm.verts))
    return _finish(bm, "sphere", mat, color or PAL["stone"], emissive, seed,
                   smooth=smooth, uv_scale=0.7, loc=loc)


def ico(loc, radius, subdiv=1, mat=MAT_STONE, color=None, emissive=0.0,
        seed=None):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    return _finish(bm, "ico", mat, color or PAL["stone"], emissive, seed,
                   smooth=False, uv_scale=0.7, loc=loc)


def solid(quads, name, mat=MAT_STONE, color=None, emissive=0.0, seed=None,
          uv_scale=0.5):
    """Closed solid from a list of world-space polygon loops."""
    bm = bmesh.new()
    for loop in quads:
        try:
            bm.faces.new([bm.verts.new(Vector(p)) for p in loop])
        except ValueError:
            pass
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, name, mat, color or PAL["stone"], emissive, seed,
                   smooth=False, uv_scale=uv_scale)


def plane(points, mat=MAT_FLAGSTONE, color=None, emissive=0.0, seed=None,
          uv_mode="planar", uv_scale=0.5):
    """Single polygon, winding defines the normal (renderer culls nothing)."""
    bm = bmesh.new()
    try:
        bm.faces.new([bm.verts.new(Vector(p)) for p in points])
    except ValueError:
        pass
    return _finish(bm, "plane", mat, color or PAL["stone"], emissive, seed,
                   smooth=False, uv_mode=uv_mode, uv_scale=uv_scale)


# ------------------------------------------------------------------ wall base

def wall_map(face):
    """(u, v, depth) -> Blender world; depth 0 is the outer block boundary."""
    if face == "N":
        return lambda u, v, d: (u, v, -HALF + d)
    if face == "S":
        return lambda u, v, d: (u, v, HALF - d)
    if face == "E":
        return lambda u, v, d: (HALF - d, v, u)
    return lambda u, v, d: (-HALF + d, v, u)


def wall_length(face):
    return HALF * 2.0 if face in ("N", "S") else HALF * 2.0 - 2.0 * WALL_T


def wall_box(face, u, v, du, dv, d0, d1, mat=MAT_STONE, color=None,
             bevel=0.0, emissive=0.0, seed=None, quat=None):
    m = wall_map(face)
    loc = m(u, v, (d0 + d1) / 2.0)
    if face in ("N", "S"):
        size = (du, dv, d1 - d0)
    else:
        size = (d1 - d0, dv, du)
    q = None
    if quat is not None:
        # quaternion is authored in wall-local (u, v, depth) space; rebuild it
        # as a world rotation around the wall normal
        axis = {
            "N": Vector((0, 0, 1)), "S": Vector((0, 0, 1)),
            "E": Vector((-1, 0, 0)), "W": Vector((1, 0, 0)),
        }[face]
        tan = {
            "N": Vector((1, 0, 0)), "S": Vector((-1, 0, 0)),
            "E": Vector((0, 0, -1)), "W": Vector((0, 0, 1)),
        }[face]
        up = Vector((0, 1, 0))
        M = Matrix((tan, up, axis)).transposed()
        q = (M.to_quaternion() @ quat)
    return box(size, loc, quat=q, bevel=bevel, mat=mat,
               color=color or PAL["stone"], emissive=emissive, seed=seed)


def rect(u0, v0, u1, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def arch_panel_regions(length, height, openings, segs=9):
    """Decompose a wall panel with arched openings into matching quads.

    openings: [(centre_u, half_width, spring_height), ...]
    The decomposition is conforming - every interior edge is shared exactly -
    so the extruded panel stays watertight and needs no booleans.
    """
    regions = []

    def side_panel(u0, u1, breaks):
        if u1 - u0 < 1e-6:
            return
        ys = sorted(set([0.0, height] + [b for b in breaks if 0.0 < b < height]))
        for i in range(len(ys) - 1):
            if ys[i + 1] - ys[i] > 1e-6:
                regions.append(rect(u0, ys[i], u1, ys[i + 1]))

    prev = -length * 0.5
    prev_breaks = []
    for (cu, hw, spring) in sorted(openings):
        top = spring + hw
        if top > height - 1e-4:
            raise ValueError("arch opening taller than wall panel")
        if cu - hw > prev + 1e-6:
            # split the pier at both arches' springing/top heights so every
            # interior edge is shared exactly (no T-junctions)
            side_panel(prev, cu - hw, prev_breaks + [spring, top])

        pts = []
        for i in range(segs + 1):
            a = math.pi - math.pi * i / segs
            pts.append((cu + hw * math.cos(a), spring + hw * math.sin(a)))
        for i in range(segs):
            u0, v0 = pts[i]
            u1, v1 = pts[i + 1]
            regions.append([(u0, v0), (u1, v1), (u1, top), (u0, top)])
            regions.append([(u0, top), (u1, top), (u1, height), (u0, height)])

        prev = cu + hw
        prev_breaks = [spring, top]

    if length * 0.5 - prev > 1e-6:
        side_panel(prev, length * 0.5, prev_breaks)
    return regions


def panel(regions, d0, d1, mapto, mat=MAT_STONE, color=None, emissive=0.0,
          seed=None, uv_scale=0.5):
    """Extrude a set of 2D regions into a closed wall panel."""
    bm = bmesh.new()
    cache = {}

    def get(u, v, d):
        key = (round(u, 6), round(v, 6), round(d, 6))
        vert = cache.get(key)
        if vert is None:
            vert = bm.verts.new(mapto(u, v, d))
            cache[key] = vert
        return vert

    edge_use = {}
    for reg in regions:
        if len(reg) < 3:
            continue
        try:
            bm.faces.new([get(p[0], p[1], d0) for p in reg])
        except ValueError:
            pass
        try:
            bm.faces.new([get(p[0], p[1], d1) for p in reversed(reg)])
        except ValueError:
            pass
        for i in range(len(reg)):
            a, b = reg[i], reg[(i + 1) % len(reg)]
            ka = (round(a[0], 6), round(a[1], 6))
            kb = (round(b[0], 6), round(b[1], 6))
            e = (ka, kb) if ka <= kb else (kb, ka)
            edge_use[e] = edge_use.get(e, 0) + 1

    for (ka, kb), count in edge_use.items():
        if count != 1:
            continue
        try:
            bm.faces.new([
                get(ka[0], ka[1], d0), get(kb[0], kb[1], d0),
                get(kb[0], kb[1], d1), get(ka[0], ka[1], d1),
            ])
        except ValueError:
            pass

    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, "panel", mat, color or PAL["stone"], emissive, seed,
                   smooth=False, uv_scale=uv_scale)


# ------------------------------------------------------------------ masonry

def voussoir(mapto, cu, spring, r0, r1, a0, a1, d0, d1, name,
             mat=MAT_TRIM, color=None, seed=None):
    def P(r, a, d):
        return mapto(cu + r * math.cos(a), spring + r * math.sin(a), d)

    quads = [
        [P(r0, a0, d0), P(r1, a0, d0), P(r1, a1, d0), P(r0, a1, d0)],
        [P(r0, a0, d1), P(r1, a0, d1), P(r1, a1, d1), P(r0, a1, d1)],
        [P(r0, a0, d0), P(r0, a0, d1), P(r0, a1, d1), P(r0, a1, d0)],
        [P(r1, a0, d0), P(r1, a0, d1), P(r1, a1, d1), P(r1, a1, d0)],
        [P(r0, a0, d0), P(r0, a0, d1), P(r1, a0, d1), P(r1, a0, d0)],
        [P(r0, a1, d0), P(r0, a1, d1), P(r1, a1, d1), P(r1, a1, d0)],
    ]
    return solid(quads, name, mat=mat, color=color or PAL["trim"], seed=seed)


def arch_trim(face, cu=0.0, spring=ARCH_SPRING, hw=DOOR_W * 0.5,
              count=9, r_out=0.36, mat=MAT_TRIM, color=None):
    """Voussoir ring on the interior face, flush with the block boundary."""
    m = wall_map(face)
    step = math.pi / count
    gap = 0.012
    for i in range(count):
        a0 = math.pi - (i + 1) * step + gap
        a1 = math.pi - i * step - gap
        key = i == count // 2
        voussoir(m, cu, spring, hw + 0.015,
                 hw + r_out + (0.13 if key else 0.0),
                 a0, a1, WALL_T - 0.03, WALL_T + 0.07,
                 "voussoir", mat=mat, color=color)


def skirt_segments(face, length, door=True, mat=MAT_TRIM):
    """Base course, split around a doorway so the threshold stays clear."""
    if not door:
        wall_box(face, 0.0, 0.12, length, 0.24, WALL_T, WALL_T + 0.07,
                 mat=mat, color=PAL["trim"])
        return
    span = length * 0.5 - DOOR_W * 0.5
    if span <= 0.05:
        return
    for s in (-1, 1):
        centre = s * (DOOR_W * 0.5 + span * 0.5)
        wall_box(face, centre, 0.12, span, 0.24, WALL_T, WALL_T + 0.07,
                 mat=mat, color=PAL["trim"])


def cornice(face, length, height, mat=MAT_TRIM):
    wall_box(face, 0.0, height - 0.13, length, 0.26, WALL_T, WALL_T + 0.12,
             mat=mat, color=PAL["trim_warm"], bevel=0.02)


def wall_arch(face, height=H_STD, segs=9, trim=True, skirt=True,
              mat=MAT_STONE, color=None):
    length = wall_length(face)
    m = wall_map(face)
    regions = arch_panel_regions(
        length, height, [(0.0, DOOR_W * 0.5, ARCH_SPRING)], segs)
    panel(regions, 0.0, WALL_T, m, mat=mat,
          color=color or PAL["stone"], uv_scale=0.55)
    if trim:
        arch_trim(face)
        for s in (-1, 1):
            wall_box(face, s * (DOOR_W * 0.5 + 0.17), ARCH_SPRING * 0.5 + 0.12,
                     0.30, ARCH_SPRING + 0.24, WALL_T - 0.01, WALL_T + 0.09,
                     mat=MAT_TRIM, color=PAL["trim"], bevel=0.02)
    if skirt:
        skirt_segments(face, length, door=True)
    cornice(face, length, height)


def wall_solid(face, height=H_STD, bevel=0.04, skirt=True, mat=MAT_STONE,
               color=None):
    length = wall_length(face)
    wall_box(face, 0.0, height * 0.5, length, height, 0.0, WALL_T,
             mat=mat, color=color or PAL["stone"], bevel=bevel)
    if skirt:
        skirt_segments(face, length, door=False)
    cornice(face, length, height)


def wall_niche_layer(face, openings, height=H_STD, plate_t=0.15,
                     layer_t=0.12, back_color=None, trim=True, skirt=True,
                     mat=MAT_STONE, color=None):
    """Wall with one or more shallow arched recesses (blind alcoves/niches).

    A solid backing plate sits at the boundary and an arched panel in front of
    it is cut with the openings, so each recess is a real indentation.
    """
    length = wall_length(face)
    m = wall_map(face)
    panel([rect(-length * 0.5, 0.0, length * 0.5, height)], 0.0, plate_t,
          m, mat=mat, color=back_color or PAL["stone_dark"], uv_scale=0.55)
    regions = arch_panel_regions(length, height, openings, 9)
    panel(regions, layer_t, WALL_T, m, mat=mat,
          color=color or PAL["stone"], uv_scale=0.55)
    if trim:
        for (cu, hw, spring) in openings:
            arch_trim(face, cu=cu, spring=spring, hw=hw,
                      r_out=min(0.3, hw * 0.45))
    if skirt:
        # short base courses between the recesses and the wall ends
        edges = [(-length * 0.5, 0.0)]
        for (cu, hw, _s) in sorted(openings):
            edges.append((cu - hw, None))
            edges.append((cu + hw, None))
        edges.append((length * 0.5, None))
        for i in range(0, len(edges) - 1, 2):
            u0 = edges[i][0]
            u1 = edges[i + 1][0]
            if u1 - u0 > 0.1:
                wall_box(face, (u0 + u1) * 0.5, 0.12, u1 - u0, 0.24,
                         WALL_T, WALL_T + 0.07, mat=MAT_TRIM, color=PAL["trim"])
    cornice(face, length, height)


# ------------------------------------------------------------------ furniture

def build_floor(mat=MAT_FLAGSTONE, color=None):
    box((HALF * 2, FLOOR_T, HALF * 2), (0.0, -FLOOR_T * 0.5, 0.0),
        bevel=0.02, mat=mat, color=color or PAL["floor"], uv_scale=0.45)


def ceiling_slab(height, mat=MAT_STONE, color=None):
    box((HALF * 2, CEIL_T, HALF * 2), (0.0, height + CEIL_T * 0.5, 0.0),
        bevel=0.02, mat=mat, color=color or PAL["stone_dark"], uv_scale=0.6)


def corner_piers(height=H_STD, size=0.72, mat=MAT_TRIM):
    inner = HALF - WALL_T - size * 0.5
    for sx in (-1, 1):
        for sz in (-1, 1):
            box((size, height, size), (sx * inner, height * 0.5, sz * inner),
                bevel=0.04, mat=mat, color=PAL["trim"], seed=None)


def column(x, z, height=3.9, r=0.26, sides=12, broken=False,
           broken_drop=0.0, mat=MAT_TRIM, color=None):
    shaft_bottom = 0.32
    shaft_top = height - 0.28
    box((0.68, 0.22, 0.68), (x, 0.11, z), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((0.56, 0.10, 0.56), (x, 0.27, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    if broken:
        top = shaft_top - broken_drop
        cyl((x, shaft_bottom, z), (x, top, z), r * 1.06, r * 0.94,
            sides=sides, mat=mat, color=color or PAL["stone"],
            slant=0.6)
        # jagged remnant lip
        for k in range(3):
            a = k * 2.1
            box((0.20, 0.10, 0.20),
                (x + math.cos(a) * r * 0.6, top - 0.02,
                 z + math.sin(a) * r * 0.6),
                rot=(0.1 * k, 0.4 * k, a), mat=mat,
                color=PAL["stone"])
        return
    cyl((x, shaft_bottom, z), (x, shaft_top, z), r, r * 0.92,
        sides=sides, mat=mat, color=color or PAL["trim"])
    box((0.60, 0.16, 0.60), (x, shaft_top + 0.06, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    box((0.72, 0.10, 0.72), (x, shaft_top + 0.18, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim_warm"])


def sconce(anchor, inward, flame_color=None, scale=1.0):
    """Iron wall sconce; `anchor` is the surface point at bracket height."""
    inward = Vector(inward).normalized()
    base = Vector(anchor)
    q = Vector((0.0, 0.0, 1.0)).rotation_difference(inward)
    box((0.20 * scale, 0.34 * scale, 0.05), base + inward * 0.025,
        quat=q, mat=MAT_IRON, color=PAL["iron"])
    box((0.07 * scale, 0.07 * scale, 0.30 * scale), base + inward * 0.19,
        quat=q, mat=MAT_IRON, color=PAL["iron"])
    cup = base + inward * 0.36 + Vector((0.0, 0.03, 0.0))
    cyl(cup, cup + Vector((0.0, 0.14, 0.0)),
        0.13 * scale, 0.05 * scale, sides=8, mat=MAT_IRON,
        color=PAL["iron"])
    flame(flame_color or PAL["flame"], cup + Vector((0.0, 0.30 * scale, 0.0)),
          0.22 * scale, 0.42 * scale)
    MARKERS.append(("torch", (cup.x, cup.y + 0.34 * scale, cup.z)))


def flame(color, centre, w, h, mat=MAT_FLAME, emissive=1.0):
    """Two crossed alpha-clipped flame cards plus an ember core."""
    c = Vector(centre)
    hw = w * 0.5
    for axis in (Vector((1, 0, 0)), Vector((0, 0, 1))):
        quad = [c - axis * hw, c + axis * hw,
                c + axis * hw + Vector((0, h, 0)),
                c - axis * hw + Vector((0, h, 0))]
        plane(quad, mat=mat, color=color, emissive=emissive,
              uv_mode="unit", uv_scale=1.0)
    sphere(c + Vector((0.0, h * 0.22, 0.0)), w * 0.24,
           segs=8, rings=5, mat=MAT_ORGANIC, color=color, emissive=0.9)


def brazier(x, z, top_y=0.0, scale=1.0, color=None):
    y = top_y
    cyl((x, y + 0.02, z), (x, y + 0.55 * scale, z),
        0.34 * scale, 0.44 * scale, sides=8, mat=MAT_TRIM,
        color=PAL["trim"])
    cyl((x, y + 0.55 * scale, z), (x, y + 0.92 * scale, z),
        0.44 * scale, 0.72 * scale, sides=12, mat=MAT_TRIM,
        color=PAL["trim_warm"])
    # coals
    cyl((x, y + 0.92 * scale, z), (x, y + 1.00 * scale, z),
        0.58 * scale, 0.52 * scale, sides=12, mat=MAT_ORGANIC,
        color=(1.0, 0.36, 0.08), emissive=0.8)
    flame(color or PAL["flame"],
          (x, y + 1.35 * scale, z), 0.9 * scale, 1.35 * scale)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        cyl((x + math.cos(a) * 0.62 * scale, y + 0.55 * scale,
             z + math.sin(a) * 0.62 * scale),
            (x + math.cos(a) * 0.78 * scale, y + 0.20 * scale,
             z + math.sin(a) * 0.78 * scale),
            0.05, 0.05, sides=5, mat=MAT_IRON, color=PAL["iron"])
    MARKERS.append(("light", (x, y + 1.9 * scale, z)))


def bench(x, y, z, sx, sy, sz, mat=MAT_TRIM, color=None):
    box((sx, sy, sz), (x, y + sy * 0.5, z), bevel=0.02,
        mat=mat, color=color or PAL["trim"])


def chain(p0, p1):
    p0, p1 = Vector(p0), Vector(p1)
    cyl(p0, p1, 0.035, 0.035, sides=5, mat=MAT_IRON,
        color=PAL["iron"])


def rib(p0, pctrl, p1, radius=0.075, sides=5, mat=MAT_TRIM, color=None,
        plane_normal=None, steps=9):
    p0, pctrl, p1 = Vector(p0), Vector(pctrl), Vector(p1)
    pts = []
    for i in range(steps + 1):
        t = i / steps
        p = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * pctrl + t ** 2 * p1
        pts.append(p)
    pn = Vector(plane_normal) if plane_normal else Vector((0, 0, 1))
    bm = bmesh.new()
    rings = []
    for i, p in enumerate(pts):
        if i < len(pts) - 1:
            t = (pts[i + 1] - p).normalized()
        else:
            t = (p - pts[i - 1]).normalized()
        side = pn.cross(t)
        if side.length < 1e-5:
            side = Vector((1, 0, 0))
        side.normalize()
        up = t.cross(side).normalized()
        ring = []
        for k in range(sides):
            a = 2.0 * math.pi * k / sides
            ring.append(bm.verts.new(
                p + side * math.cos(a) * radius + up * math.sin(a) * radius))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for k in range(sides):
            k2 = (k + 1) % sides
            try:
                bm.faces.new([rings[i][k], rings[i][k2],
                              rings[i + 1][k2], rings[i + 1][k]])
            except ValueError:
                pass
    try:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    except ValueError:
        pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, "rib", mat, color or PAL["trim"], 0.0, None,
                   smooth="sides", uv_scale=0.6)


def boss(x, y, z, r=0.34):
    cyl((x, y - 0.16, z), (x, y, z), r * 0.7, r, sides=8,
        mat=MAT_TRIM, color=PAL["trim_warm"])


def arch_rib(p0, p1, rise=0.34, radius=0.06, steps=9, mat=MAT_TRIM,
             color=None):
    """Rib arch from p0 to p1 with a raised control point and a stable frame."""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    pn = Vector((-d.z, 0.0, d.x))
    if pn.length < 1e-5:
        pn = Vector((1.0, 0.0, 0.0))
    pn.normalize()
    ctrl = (p0 + p1) * 0.5 + Vector((0.0, rise, 0.0))
    return rib(p0, ctrl, p1, radius=radius, plane_normal=pn, steps=steps,
               mat=mat, color=color or PAL["trim"])


def lancet(face, u, y0, y1, hw=0.34, mat=MAT_WINDOW, color=None):
    """Emissive leaded window with a stone frame, on the interior face."""
    m = wall_map(face)
    depth = WALL_T + 0.012
    # pane (two triangles split as one quad, unit mapped)
    p0 = m(u - hw, y0, depth)
    p1 = m(u + hw, y0, depth)
    p2 = m(u + hw, y1, depth)
    p3 = m(u - hw, y1, depth)
    if face in ("N", "W"):
        pts = [p0, p1, p2, p3]
    else:
        pts = [p1, p0, p3, p2]
    plane(pts, mat=mat, color=color or PAL["gold"], emissive=1.15,
          uv_mode="unit", uv_scale=1.0)
    # frame
    wall_box(face, u, y0 - 0.08, hw * 2 + 0.24, 0.16, WALL_T, depth + 0.05,
             mat=MAT_TRIM, color=PAL["trim"], bevel=0.02)
    wall_box(face, u, y1 + 0.08, hw * 2 + 0.24, 0.16, WALL_T, depth + 0.05,
             mat=MAT_TRIM, color=PAL["trim"], bevel=0.02)
    wall_box(face, u - hw - 0.08, (y0 + y1) * 0.5, 0.16, y1 - y0, WALL_T,
             depth + 0.05, mat=MAT_TRIM, color=PAL["trim"], bevel=0.02)
    wall_box(face, u + hw + 0.08, (y0 + y1) * 0.5, 0.16, y1 - y0, WALL_T,
             depth + 0.05, mat=MAT_TRIM, color=PAL["trim"], bevel=0.02)
    wall_box(face, u, (y0 + y1) * 0.5, 0.05, y1 - y0, depth, depth + 0.04,
             mat=MAT_IRON, color=PAL["iron"])


def bell(cx, cz, crown_y, radius=0.62, segments=14, mat=MAT_IRON,
         color=None):
    """Lathe-turned bronze bell (profile radius, height below the crown)."""
    profile = [
        (0.10, 0.00), (0.26, -0.10), (0.38, -0.30),
        (0.48, -0.60), (0.54, -0.94), (0.52, -1.02),
        (0.40, -1.10), (0.34, -1.14),
    ]
    bm = bmesh.new()
    rings = []
    for (rad, dy) in profile:
        ring = []
        for k in range(segments):
            a = 2.0 * math.pi * k / segments
            ring.append(bm.verts.new((math.cos(a) * rad * radius / 0.54,
                                      crown_y + dy, math.sin(a) * rad *
                                      radius / 0.54)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for k in range(segments):
            k2 = (k + 1) % segments
            try:
                bm.faces.new([rings[i][k], rings[i][k2],
                              rings[i + 1][k2], rings[i + 1][k]])
            except ValueError:
                pass
    try:
        bm.faces.new(list(reversed(rings[0])))
    except ValueError:
        pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    _finish(bm, "bell", mat, color or PAL["bronze"], 0.0, None,
            smooth="sides", uv_scale=0.55, loc=(cx, 0.0, cz))
    # clapper
    sphere((cx, crown_y - 0.82, cz), 0.13, segs=8, rings=6,
           mat=MAT_IRON, color=PAL["iron"])


def portcullis(face, cu=0.0, height=DOOR_H, depth=0.34, bars=7):
    span = DOOR_W - 0.3
    for i in range(bars):
        u = cu - span * 0.5 + span * i / (bars - 1)
        wall_box(face, u, height * 0.5, 0.07, height, depth, depth + 0.07,
                 mat=MAT_IRON, color=PAL["iron"])
        # spear tip
        wall_box(face, u, 0.04, 0.12, 0.12, depth, depth + 0.07,
                 mat=MAT_IRON, color=PAL["iron"],
                 quat=Euler((0.0, math.pi * 0.25, 0.0)).to_quaternion())
    for v in (0.55, 1.55, 2.55):
        wall_box(face, cu, v, span + 0.2, 0.09, depth, depth + 0.08,
                 mat=MAT_IRON, color=PAL["iron"])


def brick_infill(face, cu=0.0, spring=ARCH_SPRING, hw=DOOR_W * 0.5,
                 d0=0.20, d1=0.50, seed=0.0):
    rng = _Rng(seed)
    row_h = 0.32
    y = 0.16
    row = 0
    while y < spring + hw - 0.2:
        offset = (row % 2) * 0.23
        x = -hw + 0.12 + offset * 0.5
        while x < hw - 0.12:
            bw = min(0.46, hw - 0.1 - x)
            if bw < 0.18:
                break
            cx = x + bw * 0.5
            inside = abs(cx) < hw - 0.06
            if y > spring:
                inside = inside and (cx * cx + (y - spring) ** 2) < (hw - 0.08) ** 2
            if inside:
                wall_box(face, cu + cx, y, bw - 0.03, row_h - 0.03,
                         d0 + rng() * 0.03, d1 - rng() * 0.05,
                         mat=MAT_STONE,
                         color=(0.42 + rng() * 0.12, 0.40 + rng() * 0.10,
                                0.36 + rng() * 0.09),
                         bevel=0.01)
            x += bw + 0.04
        y += row_h + 0.03
        row += 1


class _Rng:
    """Tiny deterministic LCG so blocks rebuild byte-identically."""

    def __init__(self, seed):
        self.s = int(abs(seed) * 1000003) % 2147483647 or 7

    def __call__(self):
        self.s = (self.s * 1103515245 + 12345) % 2147483648
        return self.s / 2147483648.0


def rubble(cx, cz, count=6, seed=0.0, spread=1.4, mat=MAT_STONE):
    rng = _Rng(seed)
    for i in range(count):
        a = rng() * math.tau
        d = 0.25 + rng() * spread
        size = 0.18 + rng() * 0.32
        box((size, size * (0.5 + rng() * 0.4), size * (0.7 + rng() * 0.6)),
            (cx + math.cos(a) * d, size * 0.32, cz + math.sin(a) * d),
            rot=(rng() * 0.6, rng() * 0.6, rng() * math.tau),
            bevel=0.02, mat=mat,
            color=(0.40 + rng() * 0.14, 0.38 + rng() * 0.12,
                   0.34 + rng() * 0.10))


def mark(kind, x, y, z):
    MARKERS.append((kind, (x, y, z)))


# ------------------------------------------------------------------ set pieces

BOOK_COLORS = [
    (0.42, 0.12, 0.10), (0.15, 0.22, 0.38), (0.18, 0.32, 0.16),
    (0.48, 0.34, 0.12), (0.28, 0.16, 0.30), (0.55, 0.45, 0.28),
]


def dir_quat(direction):
    """Quaternion mapping the box's local +X onto a horizontal direction."""
    return Vector((1.0, 0.0, 0.0)).rotation_difference(
        Vector(direction).normalized())


def annular_sector(cx, cz, r0, r1, a0, a1, y0, y1, segs=8,
                   mat=MAT_STONE, color=None, uv_scale=0.5):
    """Solid ring/wedge platform sector (stair treads, galleries, inlays)."""
    bm = bmesh.new()
    ib, ob, it, ot = [], [], [], []
    for i in range(segs + 1):
        a = a0 + (a1 - a0) * i / segs
        ca, sa = math.cos(a), math.sin(a)
        ib.append(bm.verts.new((cx + ca * r0, y0, cz + sa * r0)))
        ob.append(bm.verts.new((cx + ca * r1, y0, cz + sa * r1)))
        it.append(bm.verts.new((cx + ca * r0, y1, cz + sa * r0)))
        ot.append(bm.verts.new((cx + ca * r1, y1, cz + sa * r1)))
    for i in range(segs):
        for f in (
            [it[i], ot[i], ot[i + 1], it[i + 1]],
            [ib[i], ob[i], ob[i + 1], ib[i + 1]],
            [ib[i], it[i], it[i + 1], ib[i + 1]],
            [ob[i], ot[i], ot[i + 1], ob[i + 1]],
        ):
            try:
                bm.faces.new(f)
            except ValueError:
                pass
    for f in ([ib[0], ob[0], ot[0], it[0]],
              [ib[-1], ob[-1], ot[-1], it[-1]]):
        try:
            bm.faces.new(f)
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, "annular", mat, color or PAL["stone"], 0.0, None,
                   smooth=False, uv_scale=uv_scale)


def floor_star(cx, cz, radius, y=0.008, points=8, inner=0.45,
               mat=MAT_FLAGSTONE, color=None):
    """Flat star inlay facing +Y, built as a triangle fan around its centre."""
    bm = bmesh.new()
    c = bm.verts.new((cx, y, cz))
    ring = []
    for i in range(points * 2):
        a = math.pi * 0.5 + i * math.pi / points
        rr = radius if i % 2 == 0 else radius * inner
        ring.append(bm.verts.new((cx + math.cos(a) * rr, y,
                                  cz + math.sin(a) * rr)))
    for i in range(len(ring)):
        try:
            bm.faces.new([c, ring[(i + 1) % len(ring)], ring[i]])
        except ValueError:
            pass
    return _finish(bm, "star", mat, color or PAL["gold"], 0.0, None,
                   smooth=False, uv_scale=1.0)


def fluted_column(x, z, height=5.2, r=0.34, sides=24, mat=MAT_TRIM):
    """Column with a shallow-fluted shaft, plinth and capital."""
    box((0.86, 0.24, 0.86), (x, 0.12, z), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((0.72, 0.10, 0.72), (x, 0.29, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    y0, y1 = 0.34, height - 0.40
    bm = bmesh.new()
    lo, hi = [], []
    for k in range(sides):
        a = 2.0 * math.pi * k / sides
        rr = r if k % 2 == 0 else r * 0.87
        ca, sa = math.cos(a), math.sin(a)
        lo.append(bm.verts.new((x + ca * rr, y0, z + sa * rr)))
        hi.append(bm.verts.new((x + ca * rr, y1, z + sa * rr)))
    for k in range(sides):
        k2 = (k + 1) % sides
        try:
            bm.faces.new([lo[k], lo[k2], hi[k2], hi[k]])
        except ValueError:
            pass
    try:
        bm.faces.new(list(reversed(lo)))
        bm.faces.new(hi)
    except ValueError:
        pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    _finish(bm, "fluted_shaft", mat, PAL["trim"], 0.0, None,
            smooth="sides", uv_scale=0.55)
    box((0.70, 0.16, 0.70), (x, height - 0.32, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    box((0.88, 0.12, 0.88), (x, height - 0.18, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim_warm"])


def bars(face, cu, span, height, depth, count, y0=0.0, thickness=0.06,
         mat=MAT_IRON, color=None, rails=(0.25, 0.75)):
    """Vertical bar grid across a recess/cell opening."""
    for i in range(count):
        u = cu if count == 1 else cu - span * 0.5 + span * i / (count - 1)
        wall_box(face, u, y0 + height * 0.5, thickness, height, depth,
                 depth + 0.05, mat=mat, color=color or PAL["iron"])
    for frac in rails:
        wall_box(face, cu, y0 + height * frac, span + 0.08, 0.06,
                 depth, depth + 0.05, mat=mat, color=color or PAL["iron"])


def coffer(x, y, z, w=0.9, h=0.6, d=0.62, gold=True, rot_y=0.0):
    """Gilded stone coffer: body, lid, iron/gold bands and a lock plate."""
    body = PAL["trim"] if not gold else (0.58, 0.48, 0.26)
    lid = PAL["gold"] if gold else PAL["trim_warm"]
    box((w, h * 0.66, d), (x, y + h * 0.33, z), bevel=0.02,
        mat=MAT_TRIM, color=body)
    box((w * 1.06, h * 0.26, d * 1.06), (x, y + h * 0.78, z), bevel=0.02,
        mat=MAT_TRIM, color=lid)
    for bx in (-w * 0.32, w * 0.32):
        box((0.07, h * 0.7, d * 1.1), (x + bx, y + h * 0.4, z),
            mat=MAT_IRON, color=PAL["iron"])
    box((0.16, 0.16, 0.05), (x, y + h * 0.45, z + d * 0.54),
        mat=MAT_IRON, color=(0.72, 0.56, 0.20))


def bookshelf(face, cu, width, height=2.7, depth=0.34, levels=3, seed=0.5):
    """Wooden bookshelf against a wall, with procedurally varied books."""
    rng = _Rng(seed)
    d0 = WALL_T
    wall_box(face, cu, height * 0.5, width, height, d0, d0 + 0.06,
             mat=MAT_WOOD, color=PAL["wood_dark"])
    for s in (-1, 1):
        wall_box(face, cu + s * (width * 0.5 - 0.06), height * 0.5, 0.12,
                 height, d0, d0 + depth, mat=MAT_WOOD, color=PAL["wood"],
                 bevel=0.01)
    step = (height - 0.26) / (levels - 1)
    for i in range(levels):
        y = 0.11 + i * step
        wall_box(face, cu, y, width - 0.18, 0.08, d0 + 0.05, d0 + depth,
                 mat=MAT_WOOD, color=PAL["wood"])
    wall_box(face, cu, height - 0.01, width + 0.08, 0.12, d0,
             d0 + depth + 0.04, mat=MAT_WOOD, color=PAL["wood_dark"],
             bevel=0.01)
    for i in range(levels - 1):
        base = 0.11 + i * step + 0.05
        x = -width * 0.5 + 0.18
        while x < width * 0.5 - 0.2:
            bw = 0.05 + rng() * 0.05
            if x + bw > width * 0.5 - 0.16:
                break
            if rng() > 0.15:
                bh = min(step - 0.10, 0.19 + rng() * 0.09)
                col = BOOK_COLORS[int(rng() * len(BOOK_COLORS))]
                wall_box(face, cu + x + bw * 0.5, base + bh * 0.5, bw, bh,
                         d0 + 0.10, d0 + depth - 0.06, mat=MAT_WOOD,
                         color=col)
            x += bw + 0.012


def lectern(x, z, rot_y=0.0):
    box((0.5, 0.92, 0.5), (x, 0.46, z), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    box((0.9, 0.09, 0.66), (x, 0.96, z), rot=(0.22, rot_y, 0.0), bevel=0.01,
        mat=MAT_WOOD, color=PAL["wood"])
    # open book
    for s in (-1, 1):
        box((0.30, 0.05, 0.42), (x + s * 0.16, 1.02, z),
            rot=(0.22, 0.0, s * 0.10), mat=MAT_PLASTER,
            color=(0.84, 0.80, 0.68))
    box((0.05, 0.03, 0.42), (x, 1.05, z), mat=MAT_IRON, color=PAL["iron"])


def orb_fixture(x, z, base_y=0.0, color=None):
    cyl((x, base_y + 0.02, z), (x, base_y + 0.92, z), 0.20, 0.13, sides=8,
        mat=MAT_TRIM, color=PAL["trim"])
    cyl((x, base_y + 0.92, z), (x, base_y + 1.02, z), 0.34, 0.28, sides=8,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    sphere((x, base_y + 1.30, z), 0.30, segs=14, rings=8,
           mat=MAT_ORGANIC, color=color or PAL["crystal"], emissive=2.1)
    for k in range(4):
        a = math.pi * 0.5 * k
        box((0.10, 0.30, 0.10),
            (x + math.cos(a) * 0.26, base_y + 1.05,
             z + math.sin(a) * 0.26),
            rot=(0.35 * math.cos(a), 0.0, 0.35 * math.sin(a)),
            mat=MAT_TRIM, color=PAL["trim"])
    mark("light", x, base_y + 1.35, z)


def lantern(x, y, z, top_y=None):
    """Hanging iron lantern with emissive glass panes."""
    if top_y is None:
        top_y = y + 0.9
    chain((x, top_y, z), (x, y + 0.44, z))
    cyl((x, y + 0.44, z), (x, y + 0.34, z), 0.05, 0.17, sides=6,
        mat=MAT_IRON, color=PAL["iron"])
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        box((0.035, 0.44, 0.035),
            (x + math.cos(a) * 0.17, y + 0.11, z + math.sin(a) * 0.17),
            mat=MAT_IRON, color=PAL["iron"])
    for k in range(4):
        a = math.pi * 0.5 * k
        ca, sa = math.cos(a), math.sin(a)
        p = [(x + ca * 0.16, y - 0.10, z + sa * 0.16),
             (x + ca * 0.16, y + 0.30, z + sa * 0.16),
             (x + ca * 0.16 + sa * 0.13, y + 0.30, z + sa * 0.16 + ca * 0.13),
             (x + ca * 0.16 + sa * 0.13, y - 0.10, z + sa * 0.16 + ca * 0.13)]
        p = p if k % 2 else list(reversed(p))
        plane(p, mat=MAT_WINDOW, color=PAL["gold"], emissive=1.0,
              uv_mode="unit", uv_scale=1.0)
    cyl((x, y - 0.12, z), (x, y - 0.06, z), 0.19, 0.15, sides=6,
        mat=MAT_IRON, color=PAL["iron"])


def dome(cx, cz, r, y_base, rise, segs=16, rings=4, thickness=0.16,
         mat=MAT_TRIM, color=None, max_angle=1.36):
    """Closed dome shell; the inner face is the visible vault."""
    bm = bmesh.new()
    inner, outer = [], []
    for i in range(rings + 1):
        t = max_angle * i / rings
        ct, st = math.cos(t), math.sin(t)
        ri, yi = r * ct, y_base + rise * st
        ro, yo = (r + thickness) * ct, y_base + (rise + thickness) * st
        ring_i, ring_o = [], []
        for k in range(segs):
            a = 2.0 * math.pi * k / segs
            ca, sa = math.cos(a), math.sin(a)
            ring_i.append(bm.verts.new((cx + ca * ri, yi, cz + sa * ri)))
            ring_o.append(bm.verts.new((cx + ca * ro, yo, cz + sa * ro)))
        inner.append(ring_i)
        outer.append(ring_o)
    for i in range(rings):
        for k in range(segs):
            k2 = (k + 1) % segs
            try:
                bm.faces.new([inner[i][k], inner[i][k2],
                              inner[i + 1][k2], inner[i + 1][k]])
                bm.faces.new([outer[i][k], outer[i][k2],
                              outer[i + 1][k2], outer[i + 1][k]])
            except ValueError:
                pass
    for k in range(segs):
        k2 = (k + 1) % segs
        try:
            bm.faces.new([inner[0][k], inner[0][k2],
                          outer[0][k2], outer[0][k]])
        except ValueError:
            pass
    try:
        bm.faces.new(list(reversed(inner[-1])))
        bm.faces.new(outer[-1])
    except ValueError:
        pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, "dome", mat, color or PAL["trim"], 0.0, None,
                   smooth=True, uv_scale=0.6)


def bridge_deck(cx, z0, z1, half_w, top_fn, thickness, segs=10,
                mat=MAT_FLAGSTONE, color=None):
    """Cambered stone deck with a smooth curved top surface."""
    bm = bmesh.new()
    rings = []
    for i in range(segs + 1):
        z = z0 + (z1 - z0) * i / segs
        y = top_fn(z)
        rings.append((
            bm.verts.new((cx - half_w, y, z)),
            bm.verts.new((cx + half_w, y, z)),
            bm.verts.new((cx - half_w, y - thickness, z)),
            bm.verts.new((cx + half_w, y - thickness, z)),
        ))
    for i in range(segs):
        a, b = rings[i], rings[i + 1]
        for f in (
            [a[0], b[0], b[1], a[1]],
            [a[2], b[2], b[3], a[3]],
            [a[0], b[0], b[2], a[2]],
            [a[1], b[1], b[3], a[3]],
        ):
            try:
                bm.faces.new(f)
            except ValueError:
                pass
    for f in ([rings[0][0], rings[0][1], rings[0][3], rings[0][2]],
              [rings[-1][0], rings[-1][1], rings[-1][3], rings[-1][2]]):
        try:
            bm.faces.new(f)
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, "bridge_deck", mat, color or PAL["floor"], 0.0, None,
                   smooth=False, uv_scale=0.45)


# ------------------------------------------------------------------ blocks

def block_hall_cross():
    """4-way vaulted pillar hall with gothic ribs and a central brazier."""
    build_floor()
    for f in "NSEW":
        wall_arch(f)
    ceiling_slab(H_STD)
    corner_piers(H_STD)

    cols = [(-2.4, -2.4), (2.4, -2.4), (2.4, 2.4), (-2.4, 2.4)]
    for (x, z) in cols:
        column(x, z, height=3.9, r=0.25, sides=12)

    boss(0.0, H_STD - 0.02, 0.0, 0.36)
    for (x, z) in cols:
        p0 = Vector((x, 3.72, z))
        p1 = Vector((0.0, H_STD - 0.08, 0.0))
        arch_rib(p0, p1, rise=0.34, radius=0.075)

    for f in "NSEW":
        m = wall_map(f)
        p0 = Vector(m(0.0, H_STD - 0.42, WALL_T + 0.02))
        p1 = Vector((0.0, H_STD - 0.08, 0.0))
        arch_rib(p0, p1, rise=0.30, radius=0.06)

    brazier(0.0, 0.0)
    # floor inlay ring
    cyl((0.0, 0.001, 0.0), (0.0, 0.02, 0.0), 1.45, 1.45, sides=16,
        mat=MAT_FLAGSTONE, color=PAL["floor_cool"])

    for (face, u) in (("N", -2.7), ("S", 2.7), ("E", -2.7), ("W", 2.7)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.45, WALL_T)), INWARD[face])

    mark("monster_spawn", 0.0, 0.0, 2.2)
    mark("loot_spawn", 2.9, 0.0, -2.9)
    return "blk_hall_cross", "NSEW", H_STD + CEIL_T


def block_hall_straight():
    """Colonnade corridor with arched side alcoves and wall sconces."""
    build_floor()
    wall_arch("N")
    wall_arch("S")
    for f in "EW":
        wall_niche_layer(f, [(-2.1, 0.9, 1.2), (2.1, 0.9, 1.2)])
        for cu in (-2.1, 2.1):
            m = wall_map(f)
            # stone bench inside each alcove
            wall_box(f, cu, 0.28, 1.76, 0.56, 0.16, WALL_T + 0.02,
                     mat=MAT_TRIM, color=PAL["trim"])
    ceiling_slab(H_STD)

    for x in (-2.6, 2.6):
        for z in (-2.9, -1.0, 1.0, 2.9):
            column(x, z, height=3.9, r=0.24, sides=12)
        # architrave joining the colonnade
        box((0.34, 0.24, 7.2), (x, 3.76, 0.0), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
        for z in (-2.9, -1.0, 1.0, 2.9):
            box((0.46, 0.14, 0.46), (x, 3.62, z), bevel=0.02,
                mat=MAT_TRIM, color=PAL["trim_warm"])

    for z in (-2.0, 0.0, 2.0):
        p0 = Vector((-3.2, H_STD - 0.42, z))
        p1 = Vector((3.2, H_STD - 0.42, z))
        arch_rib(p0, p1, rise=0.30, radius=0.065, steps=10)

    for f in ("E", "W"):
        m = wall_map(f)
        for u in (-3.35, 3.35):
            sconce(Vector(m(u, 2.55, WALL_T)), INWARD[f])

    mark("monster_spawn", 0.0, 0.0, 0.0)
    mark("loot_spawn", 3.45, 0.56, -2.1)
    return "blk_hall_straight", "NS", H_STD + CEIL_T


def block_corner_ne():
    """Bent stone gallery with a ruined plinth and broken columns."""
    build_floor()
    wall_arch("N")
    wall_arch("E")
    wall_solid("S")
    wall_solid("W")
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.66)

    # ruined plinth in the south-west quadrant
    box((3.0, 0.28, 2.2), (-1.9, 0.14, 2.3), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((2.5, 0.24, 1.7), (-1.9, 0.40, 2.3), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    for (x, z, h, broken) in ((-2.7, 2.75, 2.6, True),
                              (-1.15, 1.85, 3.4, False),
                              (-2.2, 1.35, 1.5, True)):
        column(x, z, height=h, r=0.22, sides=12, broken=broken,
               broken_drop=0.25 if broken else 0.0)
    # toppled drum + fallen capital
    cyl((-0.35, 0.28, 2.55), (0.75, 0.28, 2.55), 0.24, 0.22, sides=12,
        mat=MAT_STONE, color=PAL["stone"])
    box((0.6, 0.2, 0.6), (1.0, 0.1, 3.0), rot=(0.1, 0.0, 0.5),
        bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])
    rubble(-1.4, 1.0, count=7, seed=0.31, spread=1.5)
    rubble(2.2, 2.4, count=4, seed=0.77, spread=0.9)
    # moss patches
    for (x, z, w, d) in ((-3.2, 0.2, 0.9, 1.4), (1.1, 3.3, 1.3, 0.6),
                         (-0.8, -2.9, 1.0, 0.8)):
        box((w, 0.015, d), (x, 0.008, z), mat=MAT_STONE,
            color=PAL["stone_moss"])

    # damaged ceiling ribs
    p0 = Vector((-3.2, H_STD - 0.4, -1.6))
    p1 = Vector((3.2, H_STD - 0.4, 1.6))
    arch_rib(p0, p1, rise=0.30, radius=0.06, steps=10)

    for (face, u) in (("S", -2.8), ("W", 0.6)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.4, WALL_T)), INWARD[face])

    mark("monster_spawn", 1.6, 0.0, -1.9)
    mark("loot_spawn", -1.9, 0.52, 2.3)
    return "blk_corner_ne", "NE", H_STD + CEIL_T


def block_cistern_ns():
    """Sunken flooded cistern with a stone bridge and mossy steps."""
    # border floor around the 4.8 m basin void
    for (x, z, sx, sz) in ((0.0, -3.3, 8.4, 1.8), (0.0, 3.3, 8.4, 1.8),
                            (-3.3, 0.0, 1.8, 4.8), (3.3, 0.0, 1.8, 4.8)):
        box((sx, FLOOR_T, sz), (x, -FLOOR_T * 0.5, z), bevel=0.02,
            mat=MAT_FLAGSTONE, color=PAL["floor_cool"], uv_scale=0.45)

    wall_arch("N")
    wall_arch("S")
    wall_solid("E")
    wall_solid("W")
    ceiling_slab(H_STD)

    # basin shell
    box((4.8, 1.2, 0.4), (0.0, -0.6, -2.2), bevel=0.02,
        mat=MAT_STONE, color=PAL["stone_dark"], uv_scale=0.5)
    box((4.8, 1.2, 0.4), (0.0, -0.6, 2.2), bevel=0.02,
        mat=MAT_STONE, color=PAL["stone_dark"], uv_scale=0.5)
    box((0.4, 1.2, 4.0), (-2.2, -0.6, 0.0), bevel=0.02,
        mat=MAT_STONE, color=PAL["stone_dark"], uv_scale=0.5)
    box((0.4, 1.2, 4.0), (2.2, -0.6, 0.0), bevel=0.02,
        mat=MAT_STONE, color=PAL["stone_dark"], uv_scale=0.5)
    box((4.4, 0.2, 4.4), (0.0, -1.1, 0.0), mat=MAT_STONE,
        color=(0.26, 0.32, 0.30), uv_scale=0.5)
    # water surface
    plane([(-2.0, -0.45, 2.0), (2.0, -0.45, 2.0),
           (2.0, -0.45, -2.0), (-2.0, -0.45, -2.0)],
          mat=MAT_WATER, color=PAL["water"], uv_scale=0.55)

    # stone bridge across the basin (N-S)
    box((1.5, 0.22, 4.9), (0.0, 0.12, 0.0), bevel=0.02,
        mat=MAT_FLAGSTONE, color=PAL["floor"], uv_scale=0.4)
    for s in (-1, 1):
        box((0.12, 0.52, 4.9), (s * 0.81, 0.49, 0.0), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
        for z in (-2.0, 0.0, 2.0):
            box((0.2, 0.66, 0.2), (s * 0.81, 0.54, z), bevel=0.02,
                mat=MAT_TRIM, color=PAL["trim_warm"])
    for z in (-1.6, 1.6):
        box((0.34, 1.0, 0.34), (0.0, -0.55, z), mat=MAT_STONE,
            color=PAL["stone_dark"])

    # mossy steps down into the water on the east side
    for i in range(4):
        top = -0.18 * (i + 1)
        box((0.34, top + 1.2, 1.3), (2.0 - 0.17 - 0.34 * i,
                                     (top - 1.2) * 0.5 + 0.0, 0.0),
            mat=MAT_STONE,
            color=PAL["stone_moss"] if i % 2 == 0 else PAL["stone_dark"])
    # algae mats
    for (x, z, w, d) in ((-1.2, 1.1, 0.8, 0.7), (0.9, -1.4, 0.9, 0.6),
                         (-1.5, -0.6, 0.5, 0.5)):
        plane([(x - w * 0.5, -0.435, z + d * 0.5),
               (x + w * 0.5, -0.435, z + d * 0.5),
               (x + w * 0.5, -0.435, z - d * 0.5),
               (x - w * 0.5, -0.435, z - d * 0.5)],
              mat=MAT_FOLIAGE, color=PAL["moss"], uv_scale=1.2)
    # damp stone band around the waterline
    for (x, z, sx, sz) in ((0.0, -2.0, 4.0, 0.06), (0.0, 2.0, 4.0, 0.06),
                            (-2.0, 0.0, 0.06, 4.0), (2.0, 0.0, 0.06, 4.0)):
        box((sx, 0.16, sz), (x, -0.3, z), mat=MAT_STONE,
            color=PAL["stone_moss"])

    for f in ("E", "W"):
        m = wall_map(f)
        sconce(Vector(m(0.0, 2.45, WALL_T)), INWARD[f], PAL["flame_cool"])
    for z in (-1.9, 1.9):
        p0 = Vector((-3.3, H_STD - 0.42, z))
        p1 = Vector((3.3, H_STD - 0.42, z))
        arch_rib(p0, p1, rise=0.28, radius=0.055)

    mark("monster_spawn", 0.0, 0.24, 0.0)
    mark("loot_spawn", 2.9, 0.0, 1.7)
    return "blk_cistern_ns", "NS", H_STD + CEIL_T


def block_nave_bell():
    """Double-height nave with upper balcony, lancets and a bronze bell."""
    H = H_NAVE
    build_floor()
    for f in "NSW":
        wall_arch(f, height=H)
    wall_niche_layer("E", [(-2.2, 0.75, 1.4), (0.0, 0.75, 1.4),
                           (2.2, 0.75, 1.4)], height=H, plate_t=0.14)
    for cu in (-2.2, 0.0, 2.2):
        wall_box("E", cu, 0.24, 1.46, 0.48, 0.15, WALL_T + 0.02,
                 mat=MAT_TRIM, color=PAL["trim"])
    ceiling_slab(H)

    # balcony along the solid east wall
    deck_y = 3.4
    box((1.55, 0.18, 6.4), (2.85, deck_y, 0.0), bevel=0.02,
        mat=MAT_WOOD, color=PAL["wood"], uv_scale=0.6)
    for i in range(5):
        z = -2.8 + i * 1.4
        box((0.3, 0.34, 0.3), (2.2, deck_y - 0.26, z), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
    for z in (-3.1, -2.2, -1.3, -0.4, 0.5, 1.4, 2.3, 3.1):
        box((0.08, 0.96, 0.08), (2.08, deck_y + 0.5, z),
            mat=MAT_IRON, color=PAL["iron"])
    for y in (deck_y + 0.98, deck_y + 0.5):
        box((0.10, 0.08, 6.3), (2.08, y, 0.0),
            mat=MAT_WOOD, color=PAL["wood_dark"])
    # ladder up to the balcony
    for s in (-1, 1):
        box((0.07, 3.3, 0.07), (2.25 + s * 0.02, 1.72, 2.9),
            mat=MAT_WOOD, color=PAL["wood_dark"])
    for i in range(9):
        box((0.42, 0.06, 0.09), (2.25, 0.25 + i * 0.36, 2.9),
            mat=MAT_WOOD, color=PAL["wood"])

    # bell frame and bell
    box((3.6, 0.24, 0.3), (0.0, 6.05, 0.0), bevel=0.02,
        mat=MAT_WOOD, color=PAL["wood_dark"])
    for s in (-1, 1):
        box((0.12, 1.0, 0.12), (s * 1.5, 6.45, 0.0),
            mat=MAT_IRON, color=PAL["iron"])
        chain((s * 1.35, 6.03, 0.0), (s * 0.55, 5.98, 0.0))
    bell(0.0, 0.0, 5.98)
    cyl((0.0, 5.93, 0.0), (0.0, 5.98, 0.0), 0.16, 0.16, sides=12,
        mat=MAT_IRON, color=PAL["iron"])
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        chain((math.cos(a) * 0.14, 5.95, math.sin(a) * 0.14),
              (math.cos(a) * 0.5, 6.05, math.sin(a) * 0.5))
    # bell rope
    cyl((0.0, 4.86, 0.0), (0.0, 1.5, 0.0), 0.035, 0.03, sides=6,
        mat=MAT_WOOD, color=PAL["wood"])

    # clerestory lancets
    for f in "NSEW":
        for u in (-1.7, 1.7):
            lancet(f, u, 4.05, 5.45, hw=0.32)
    # tall wall ribs
    for f in "NSW":
        m = wall_map(f)
        for u in (-3.3, 3.3):
            p0 = Vector(m(u, H - 0.45, WALL_T + 0.02))
            p1 = Vector((p0.x * 0.2, H - 0.05, p0.z * 0.2))
            arch_rib(p0, p1, rise=0.26, radius=0.06)

    for (face, u, y) in (("S", -2.8, 2.4), ("S", 2.8, 2.4),
                         ("W", 0.0, 2.5), ("N", 2.8, 2.4)):
        m = wall_map(face)
        sconce(Vector(m(u, y, WALL_T)), INWARD[face])

    mark("monster_spawn", 0.0, 0.0, -1.6)
    mark("loot_spawn", 2.85, 3.58, 2.6)
    return "blk_nave_bell", "NSW", H + CEIL_T


def block_crypt_t():
    """T-junction catacomb with wall niches and a stone sarcophagus."""
    build_floor()
    wall_arch("N")
    wall_arch("E")
    wall_arch("W")
    wall_niche_layer("S", [(-2.4, 0.55, 1.0), (0.0, 0.55, 1.0),
                           (2.4, 0.55, 1.0)], plate_t=0.16)
    for cu in (-2.4, 0.0, 2.4):
        wall_box("S", cu, 0.28, 1.12, 0.56, 0.17, WALL_T + 0.02,
                 mat=MAT_TRIM, color=PAL["trim"])
        # bone pile in each niche
        ico((cu - 0.22, 0.66, 3.86), 0.15, subdiv=1,
            mat=MAT_STONE, color=PAL["bone"])
        ico((cu + 0.24, 0.6, 3.92), 0.12, subdiv=1,
            mat=MAT_STONE, color=PAL["bone"])
        box((0.5, 0.07, 0.09), (cu, 0.64, 3.78),
            rot=(0.0, 0.35, 0.3), mat=MAT_STONE, color=PAL["bone"])
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.6)

    # sarcophagus (long axis X)
    box((2.7, 0.62, 1.1), (0.0, 0.31, 1.35), bevel=0.04,
        mat=MAT_TRIM, color=PAL["trim"])
    box((2.9, 0.18, 1.3), (0.0, 0.71, 1.35), bevel=0.04,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    # gabled lid
    solid([
        [(-1.45, 0.80, 0.75), (1.45, 0.80, 0.75),
         (1.45, 0.80, 1.95), (-1.45, 0.80, 1.95)],
        [(-1.45, 0.80, 0.75), (1.45, 0.80, 0.75),
         (1.45, 1.0, 1.35), (-1.45, 1.0, 1.35)],
        [(-1.45, 0.80, 1.95), (1.45, 0.80, 1.95),
         (1.45, 1.0, 1.35), (-1.45, 1.0, 1.35)],
        [(-1.45, 0.80, 0.75), (-1.45, 0.80, 1.95),
         (-1.45, 1.0, 1.35)],
        [(1.45, 0.80, 0.75), (1.45, 0.80, 1.95),
         (1.45, 1.0, 1.35)],
    ], "sarcophagus_lid", mat=MAT_TRIM, color=PAL["trim"])
    # effigy
    box((1.9, 0.16, 0.5), (0.0, 1.06, 1.35), bevel=0.03,
        mat=MAT_STONE, color=PAL["stone"])
    sphere((0.82, 1.1, 1.35), 0.14, segs=8, rings=6,
           scale=(1.0, 0.8, 1.0), mat=MAT_STONE, color=PAL["bone"])

    # low side ledges
    for s in (-1, 1):
        box((0.5, 0.5, 2.0), (s * 3.35, 0.25, 1.6), bevel=0.03,
            mat=MAT_TRIM, color=PAL["trim"])

    for z in (-1.6, 1.2):
        p0 = Vector((-3.4, H_STD - 0.42, z))
        p1 = Vector((3.4, H_STD - 0.42, z))
        arch_rib(p0, p1, rise=0.28, radius=0.055)

    for (face, u) in (("N", -2.5), ("N", 2.5), ("E", 2.6), ("W", -2.6)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.45, WALL_T)), INWARD[face])

    mark("monster_spawn", 0.0, 0.0, -1.4)
    mark("loot_spawn", 0.0, 1.0, 1.35)
    return "blk_crypt_t", "NEW", H_STD + CEIL_T


def block_shrine_deadend():
    """Dead-end vault shrine with a glowing altar and flanking pillars."""
    build_floor()
    wall_arch("S")
    wall_solid("E")
    wall_solid("W")
    wall_niche_layer("N", [(0.0, 1.0, 1.4)], plate_t=0.20, back_color=None)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.64)

    # dais + altar inside the alcove
    cyl((0.0, 0.06, -2.2), (0.0, 0.14, -2.2), 1.95, 1.9, sides=16,
        mat=MAT_FLAGSTONE, color=PAL["floor_cool"])
    box((2.4, 0.35, 1.0), (0.0, 0.175, -3.25), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((2.6, 0.16, 1.16), (0.0, 0.43, -3.25), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    box((2.2, 0.12, 0.9), (0.0, 0.57, -3.25), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    # votive candles
    for s in (-1, 1):
        cyl((s * 0.78, 0.63, -3.45), (s * 0.78, 0.78, -3.45),
            0.055, 0.045, sides=6, mat=MAT_STONE, color=PAL["bone"])
        flame(PAL["flame"], (s * 0.78, 0.86, -3.45), 0.1, 0.2)
    # glowing altar crystal (up/down hex cones -> faceted gem)
    c = Vector((0.0, 1.15, -3.25))
    cyl((c.x, c.y - 0.42, c.z), (c.x, c.y + 0.10, c.z),
        0.03, 0.34, sides=6, mat=MAT_ORGANIC, color=PAL["crystal"],
        emissive=2.2)
    cyl((c.x, c.y + 0.10, c.z), (c.x, c.y + 0.74, c.z),
        0.34, 0.02, sides=6, mat=MAT_ORGANIC, color=PAL["crystal_violet"],
        emissive=2.4)
    mark("light", 0.0, 1.45, -3.25)

    # flanking pillars with braziers
    for s in (-1, 1):
        column(s * 1.85, -2.65, height=3.2, r=0.24, sides=12)
        brazier(s * 1.85, -2.65, top_y=3.25, scale=0.32,
                color=PAL["flame_violet"])

    # radiating vault ribs above the altar
    boss(0.0, H_STD - 0.02, -2.2, 0.3)
    for f in "NSEW":
        m = wall_map(f)
        if f == "N":
            p0 = Vector(m(0.0, H_STD - 0.6, WALL_T + 0.02))
        else:
            p0 = Vector(m(2.2 if f in ("E", "W") else 0.0, H_STD - 0.45,
                          WALL_T + 0.02))
        p1 = Vector((0.0, H_STD - 0.08, -2.2))
        arch_rib(p0, p1, rise=0.26, radius=0.05)

    for (face, u) in (("E", -1.2), ("W", 1.2)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.5, WALL_T)), INWARD[face],
               PAL["flame_violet"])

    mark("monster_spawn", 0.0, 0.0, 2.4)
    mark("loot_spawn", 0.0, 0.63, -3.45)
    return "blk_shrine_deadend", "S", H_STD + CEIL_T


def block_cap_wall():
    """Daggerfall border seal: portcullis gate and masonry-capped arches."""
    build_floor()
    wall_arch("S")
    # north gate: solid outer plate, arched reveal, lowered portcullis
    m = wall_map("N")
    panel([rect(-HALF, 0.0, HALF, H_STD)], 0.0, 0.18, m,
          mat=MAT_STONE, color=PAL["stone_dark"], uv_scale=0.55)
    regions = arch_panel_regions(HALF * 2.0, H_STD,
                                 [(0.0, DOOR_W * 0.5, ARCH_SPRING)], 9)
    panel(regions, 0.12, WALL_T, m, mat=MAT_STONE, color=PAL["stone"])
    arch_trim("N")
    portcullis("N")
    # heavy lintel and iron bands
    wall_box("N", 0.0, 3.32, 3.4, 0.36, 0.0, WALL_T + 0.10,
             mat=MAT_TRIM, color=PAL["trim"], bevel=0.03)
    for u in (-1.05, 1.05):
        box((0.12, 2.6, 0.10), (u, 1.3, -3.24),
            mat=MAT_IRON, color=PAL["iron"])
    for s in (-1, 1):
        chain((s * 0.9, 3.3, -3.3), (s * 0.9, 2.0, -3.3))
    skirt_segments("N", HALF * 2.0, door=True)
    cornice("N", HALF * 2.0, H_STD)

    for f in ("E", "W"):
        m = wall_map(f)
        panel([rect(-wall_length(f) * 0.5, 0.0, wall_length(f) * 0.5,
                    H_STD)], 0.0, 0.16, m,
              mat=MAT_STONE, color=PAL["stone_dark"], uv_scale=0.55)
        regions = arch_panel_regions(wall_length(f), H_STD,
                                     [(0.0, DOOR_W * 0.5, ARCH_SPRING)], 9)
        panel(regions, 0.10, WALL_T, m, mat=MAT_STONE, color=PAL["stone"])
        brick_infill(f, d0=0.20, d1=0.52, seed=0.42)
        arch_trim(f)
        skirt_segments(f, wall_length(f), door=True)
        cornice(f, wall_length(f), H_STD)
    ceiling_slab(H_STD)

    # bracing beams across the gate
    for y in (3.3, 3.62):
        box((6.6, 0.18, 0.24), (0.0, y, -3.35),
            mat=MAT_WOOD, color=PAL["wood_dark"])
    for x in (-2.6, 2.6):
        box((0.26, 0.5, 0.4), (x, 3.35, -3.3), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])

    rubble(2.0, -1.8, count=5, seed=0.63, spread=1.1)
    rubble(-2.4, 1.6, count=4, seed=0.19, spread=0.9)

    for (face, u) in (("E", 2.8), ("W", -2.8)):
        mm = wall_map(face)
        sconce(Vector(mm(u, 2.45, WALL_T)), INWARD[face])

    mark("monster_spawn", 0.0, 0.0, -2.4)
    mark("loot_spawn", 2.6, 0.0, 2.6)
    return "blk_cap_wall", "S", H_STD + CEIL_T


def block_stair_spiral():
    """Spiral stair tower: newel column, 17 stone treads, mezzanine ring."""
    H = H_NAVE
    build_floor()
    wall_arch("N", height=H)
    wall_arch("S", height=H)
    wall_solid("E", height=H)
    wall_solid("W", height=H)
    ceiling_slab(H)
    corner_piers(H, size=0.64)

    # central newel
    cyl((0.0, 0.0, 0.0), (0.0, H - 0.42, 0.0), 0.62, 0.56, sides=12,
        mat=MAT_TRIM, color=PAL["trim"])
    for y in (1.55, 3.10, 4.65):
        cyl((0.0, y - 0.08, 0.0), (0.0, y + 0.08, 0.0), 0.68, 0.68,
            sides=12, mat=MAT_TRIM, color=PAL["trim_warm"])
    box((0.80, 0.16, 0.80), (0.0, H - 0.34, 0.0), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    boss(0.0, H - 0.02, 0.0, 0.30)

    # 17 treads wrapping 340 degrees up to the gallery at 3.4 m
    steps = 17
    a_start = math.radians(90.0)
    for i in range(steps):
        a0 = a_start + math.radians(20.0 * i)
        a1 = a0 + math.radians(20.0)
        top = 0.2 * (i + 1)
        annular_sector(0.0, 0.0, 0.64, 2.2, a0, a1, top - 0.24, top,
                       segs=3, mat=MAT_FLAGSTONE, color=PAL["floor"])
        am = 0.5 * (a0 + a1)
        box((1.02, 0.36, 0.16),
            (2.26 * math.cos(am), top + 0.18, 2.26 * math.sin(am)),
            quat=dir_quat((-math.sin(am), 0.0, math.cos(am))),
            mat=MAT_TRIM, color=PAL["trim"], bevel=0.01)

    # mezzanine ring
    g0 = a_start + math.radians(20.0 * steps)
    g1 = g0 + math.radians(250.0)
    annular_sector(0.0, 0.0, 2.2, 3.5, g0, g1, 3.28, 3.42, segs=18,
                   mat=MAT_FLAGSTONE, color=PAL["floor_cool"])
    annular_sector(0.0, 0.0, 3.30, 3.5, g0, g1, 3.42, 4.30, segs=18,
                   mat=MAT_TRIM, color=PAL["trim"])
    annular_sector(0.0, 0.0, 2.20, 2.36, g0 + math.radians(16.0),
                   g1 - math.radians(12.0), 3.42, 4.30, segs=16,
                   mat=MAT_TRIM, color=PAL["trim"])
    for k in range(4):
        a = g0 + math.radians(35.0 + 55.0 * k)
        box((1.25, 0.18, 0.20),
            (2.85 * math.cos(a), 3.19, 2.85 * math.sin(a)),
            quat=dir_quat((math.cos(a), 0.0, math.sin(a))),
            mat=MAT_TRIM, color=PAL["trim_warm"])

    # upper ribs, clerestory windows and a hanging lantern
    for f in "NSEW":
        m = wall_map(f)
        p0 = Vector(m(0.0, H - 0.42, WALL_T + 0.02))
        arch_rib(p0, (0.0, H - 0.22, 0.0), rise=0.20, radius=0.06)
    for u in (-2.2, 2.2):
        lancet("E", u, 4.55, 5.75, hw=0.30)
        lancet("W", u, 4.55, 5.75, hw=0.30)
    for (face, u) in (("N", -2.7), ("S", 2.7)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.45, WALL_T)), INWARD[face])
    lantern(2.90, 5.10, 0.0, top_y=H - 0.05)
    mark("light", 2.90, 5.10, 0.0)

    mark("monster_spawn", -1.8, 0.0, -1.8)
    mark("loot_spawn", 3.0 * math.cos(g0 + 1.5), 3.42,
         3.0 * math.sin(g0 + 1.5))
    return "blk_stair_spiral", "NS", H + CEIL_T


def block_chasm_bridge():
    """Narrow cambered stone bridge over a 2.4 m deep chasm."""
    for s in (-1, 1):
        box((HALF * 2, FLOOR_T, 1.4), (0.0, -FLOOR_T * 0.5, s * 3.5),
            bevel=0.02, mat=MAT_FLAGSTONE, color=PAL["floor"],
            uv_scale=0.45)
    # abyss shell
    box((HALF * 2, 0.2, HALF * 2), (0.0, -2.5, 0.0), mat=MAT_STONE,
        color=PAL["stone_dark"], uv_scale=0.4)
    for s in (-1, 1):
        box((HALF * 2, 2.2, 0.3), (0.0, -1.31, s * 2.95), mat=MAT_STONE,
            color=PAL["stone_dark"])
        box((WALL_T, 2.4, 5.9), (s * (HALF - WALL_T * 0.5), -1.2, 0.0),
            mat=MAT_STONE, color=PAL["stone_dark"])

    wall_arch("N")
    wall_arch("S")
    wall_solid("E")
    wall_solid("W")
    ceiling_slab(H_STD)

    top_fn = lambda z: 0.18 + 0.24 * math.cos(math.pi * z / 5.8)
    bridge_deck(0.0, -2.9, 2.9, 0.85, top_fn, 0.30, segs=10)
    for x in (-0.55, 0.55):
        arch_rib((x, -0.55, -2.8), (x, -0.55, 2.8), rise=0.45,
                 radius=0.14, steps=9)

    # broken parapets
    for s in (-1, 1):
        for i in range(6):
            z = -2.55 + i * 1.02
            if i in (2, 4):
                continue
            h = 0.62 if i % 2 == 0 else 0.40
            box((0.22, h, 0.88), (s * 0.82, top_fn(z) + h * 0.5, z),
                bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])
    box((0.5, 0.3, 0.4), (0.45, 0.56, 1.2), rot=(0.3, 0.2, 0.8),
        bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])

    # hanging chains, one with a lantern
    for (x, z) in ((-2.4, -1.2), (-2.4, 1.2), (2.4, -1.2), (2.4, 1.2)):
        chain((x, H_STD - 0.02, z), (x, 1.35, z))
        cyl((x, 1.35, z), (x, 1.22, z), 0.08, 0.08, sides=6,
            cap_ends=False, mat=MAT_IRON, color=PAL["iron"])
    lantern(2.2, 2.15, 1.2, top_y=H_STD - 0.02)
    mark("light", 2.2, 2.15, 1.2)

    # abyss rocks and a few fallen blocks
    for (x, z, rr) in ((-1.6, -0.9, 0.5), (0.9, 0.8, 0.65),
                       (1.9, -1.5, 0.4)):
        ico((x, -2.2, z), rr, subdiv=1, mat=MAT_STONE,
            color=PAL["stone_dark"])
    rubble(0.0, -2.3, count=3, seed=0.44, spread=1.2)

    for (face, u) in (("E", 0.0), ("W", 0.0)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.45, WALL_T)), INWARD[face])
    for z in (-1.6, 1.6):
        p0 = Vector((-3.3, H_STD - 0.42, z))
        p1 = Vector((3.3, H_STD - 0.42, z))
        arch_rib(p0, p1, rise=0.26, radius=0.055)

    mark("monster_spawn", 0.0, 0.42, 0.0)
    mark("loot_spawn", 0.0, 0.0, -3.5)
    return "blk_chasm_bridge", "NS", H_STD + CEIL_T


def block_vault_treasury():
    """Dead-end treasury: barred alcoves, gilded coffers, inlaid mosaic."""
    build_floor()
    wall_arch("S")
    wall_solid("E")
    wall_solid("W")
    wall_niche_layer("N", [(0.0, 1.0, 1.4)], plate_t=0.20)
    # iron vault door seated in the north recess
    wall_box("N", 0.0, 1.49, 1.95, 2.35, 0.24, 0.34,
             mat=MAT_IRON, color=PAL["iron"])
    for y in (0.55, 1.45, 2.35):
        wall_box("N", 0.0, y, 1.95, 0.12, 0.22, 0.36,
                 mat=MAT_IRON, color=(0.36, 0.34, 0.32))
    for u in (-0.78, 0.78):
        wall_box("N", u, 1.49, 0.10, 2.3, 0.22, 0.36,
                 mat=MAT_IRON, color=(0.36, 0.34, 0.32))
    for k in range(6):
        a = -0.7 + 0.28 * k
        wall_box("N", a, 2.10, 0.09, 0.09, 0.20, 0.37,
                 mat=MAT_IRON, color=PAL["gold"])
    wall_box("N", 0.0, 0.95, 0.24, 0.30, 0.20, 0.38,
             mat=MAT_IRON, color=(0.72, 0.56, 0.20))

    for f in ("E", "W"):
        wall_niche_layer(f, [(-1.9, 0.75, 1.3), (1.9, 0.75, 1.3)])
        for cu in (-1.9, 1.9):
            bars(f, cu, 1.45, 2.05, 0.50, 5)
            wall_box(f, cu, 0.14, 1.15, 0.28, 0.17, 0.44,
                     mat=MAT_TRIM, color=PAL["trim"])
            wall_box(f, cu, 0.42, 0.82, 0.26, 0.20, 0.42,
                     mat=MAT_TRIM, color=(0.58, 0.48, 0.26))
            wall_box(f, cu, 0.60, 0.90, 0.12, 0.19, 0.44,
                     mat=MAT_TRIM, color=PAL["gold"])
            wall_box(f, cu, 0.42, 0.09, 0.30, 0.19, 0.46,
                     mat=MAT_IRON, color=PAL["iron"])
        # sconce between the two cells
        m = wall_map(f)
        sconce(Vector(m(0.0, 2.55, WALL_T)), INWARD[f])

    # free-standing coffers flanking the mosaic
    for (x, z, rot) in ((-2.1, -0.9, 0.25), (2.1, -0.9, -0.25)):
        box((1.0, 0.3, 0.75), (x, 0.15, z), rot=(0.0, rot, 0.0),
            bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])
        coffer(x, 0.30, z, w=0.86, h=0.56, d=0.58, gold=True)

    # inlaid floor mosaic
    for k in range(12):
        a0 = k * math.tau / 12.0
        annular_sector(0.0, 0.0, 3.24, 3.5, a0, a0 + math.tau / 12.0 - 0.012,
                       0.003, 0.013, segs=3, mat=MAT_FLAGSTONE,
                       color=(0.30, 0.26, 0.18))
    annular_sector(0.0, 0.0, 1.92, 2.14, 0.0, math.tau - 0.01,
                   0.004, 0.014, segs=24, mat=MAT_FLAGSTONE,
                   color=(0.62, 0.50, 0.22))
    floor_star(0.0, 0.0, 1.74, y=0.015, points=8, inner=0.44,
               color=(0.52, 0.40, 0.16))
    floor_star(0.0, 0.0, 0.66, y=0.017, points=4, inner=0.5,
               color=PAL["gold"])

    for z in (-1.7, 1.7):
        p0 = Vector((-3.4, H_STD - 0.42, z))
        p1 = Vector((3.4, H_STD - 0.42, z))
        arch_rib(p0, p1, rise=0.26, radius=0.055)
    boss(0.0, H_STD - 0.02, 0.0, 0.30)

    mark("monster_spawn", 0.0, 0.0, 1.9)
    mark("loot_spawn", 0.0, 0.78, -1.9)
    return "blk_vault_treasury", "S", H_STD + CEIL_T


def block_library_corner():
    """Scholar corner: bookshelves, lectern and a glowing crystal orb."""
    build_floor()
    wall_arch("N")
    wall_arch("E")
    wall_solid("S")
    wall_solid("W")
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.58)

    bookshelf("S", -1.6, 2.6, height=2.7, levels=3, seed=0.21)
    bookshelf("S", 1.6, 2.6, height=2.7, levels=3, seed=0.57)
    bookshelf("W", -1.5, 2.8, height=2.7, levels=3, seed=0.83)

    lectern(0.4, -0.6, rot_y=0.28)
    orb_fixture(2.35, 2.25)
    # alchemy table with vials
    tbl = (-2.35, 2.15)
    cyl((tbl[0], 0.02, tbl[1]), (tbl[0], 0.72, tbl[1]), 0.13, 0.16,
        sides=8, mat=MAT_WOOD, color=PAL["wood_dark"])
    cyl((tbl[0], 0.72, tbl[1]), (tbl[0], 0.78, tbl[1]), 0.52, 0.56,
        sides=12, mat=MAT_WOOD, color=PAL["wood"])
    for k in range(3):
        a = 1.1 + k * 1.9
        vx = tbl[0] + math.cos(a) * 0.26
        vz = tbl[1] + math.sin(a) * 0.26
        cyl((vx, 0.78, vz), (vx, 0.95, vz), 0.055, 0.045, sides=6,
            mat=MAT_STONE, color=PAL["bone"])
        sphere((vx, 0.98, vz), 0.045, segs=6, rings=4,
               mat=MAT_ORGANIC,
               color=(0.35, 0.95, 0.55) if k % 2 else (1.0, 0.55, 0.2),
               emissive=1.2)

    box((3.0, 0.012, 2.2), (0.6, 0.006, 1.5), mat=MAT_PLASTER,
        color=(0.32, 0.10, 0.12))
    lantern(0.0, 2.80, 1.30, top_y=H_STD - 0.04)
    mark("light", 0.0, 2.80, 1.30)
    for z in (-1.9, 0.3, 2.5):
        box((8.3, 0.16, 0.20), (0.0, H_STD - 0.14, z), mat=MAT_WOOD,
            color=PAL["wood_dark"])
    for u in (-2.2, 2.2):
        lancet("S", u, 3.10, 3.86, hw=0.30)
    for (face, u) in (("N", -2.5), ("W", 2.5)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.5, WALL_T)), INWARD[face])

    mark("monster_spawn", 1.5, 0.0, -1.6)
    mark("loot_spawn", 0.4, 1.10, -0.6)
    return "blk_library_corner", "NE", H_STD + CEIL_T


def block_rotunda_cross():
    """Domed octagonal rotunda: 8 fluted columns, clerestory ring, floor star."""
    H = H_NAVE
    build_floor()
    for f in "NSEW":
        wall_arch(f, height=H)
    ceiling_slab(H)

    col_r = 3.0
    for k in range(8):
        a = math.radians(22.5 + 45.0 * k)
        fluted_column(col_r * math.cos(a), col_r * math.sin(a),
                      height=5.20, r=0.34, sides=24)

    # ring beam and clerestory drum between the column capitals (top ~5.08)
    for k in range(8):
        a = math.radians(45.0 * k)
        ca, sa = math.cos(a), math.sin(a)
        box((2.38, 0.30, 0.42), (col_r * ca, 5.14, col_r * sa),
            quat=dir_quat((-sa, 0.0, ca)), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
        box((0.36, 0.72, 0.36), (col_r * ca, 5.65, col_r * sa),
            bevel=0.02, mat=MAT_TRIM, color=PAL["trim_warm"])
        # emissive clerestory pane
        rp = 2.96
        w = 0.70
        p = [(rp * ca - (-sa) * w, 5.40, rp * sa - ca * w),
             (rp * ca + (-sa) * w, 5.40, rp * sa + ca * w),
             (rp * ca + (-sa) * w, 5.92, rp * sa + ca * w),
             (rp * ca - (-sa) * w, 5.92, rp * sa - ca * w)]
        plane(p, mat=MAT_WINDOW, color=PAL["gold"], emissive=1.05,
              uv_mode="unit", uv_scale=1.0)
        box((1.5, 0.07, 0.10), (rp * ca, 5.38, rp * sa),
            quat=dir_quat((-sa, 0.0, ca)), mat=MAT_TRIM,
            color=PAL["trim"])
        box((1.5, 0.07, 0.10), (rp * ca, 5.94, rp * sa),
            quat=dir_quat((-sa, 0.0, ca)), mat=MAT_TRIM,
            color=PAL["trim"])

    dome(0.0, 0.0, 3.24, 6.01, 0.68, segs=16, rings=4,
         mat=MAT_TRIM, color=PAL["trim_warm"])
    cyl((0.0, 6.62, 0.0), (0.0, 6.70, 0.0), 0.78, 0.78, sides=16,
        mat=MAT_ORGANIC, color=PAL["crystal"], emissive=1.6)
    mark("light", 0.0, 6.64, 0.0)

    # central floor star
    annular_sector(0.0, 0.0, 2.52, 2.72, 0.0, math.tau - 0.01,
                   0.004, 0.014, segs=24, mat=MAT_FLAGSTONE,
                   color=(0.58, 0.46, 0.20))
    floor_star(0.0, 0.0, 2.34, y=0.016, points=8, inner=0.40,
               color=(0.50, 0.38, 0.15))
    floor_star(0.0, 0.0, 0.9, y=0.018, points=4, inner=0.5,
               color=PAL["gold"])

    for u in (-2.1, 2.1):
        lancet("N", u, 4.55, 5.85, hw=0.30)
        lancet("S", u, 4.55, 5.85, hw=0.30)
    for (face, u) in (("E", -2.7), ("E", 2.7), ("W", -2.7), ("W", 2.7)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.5, WALL_T)), INWARD[face])

    mark("monster_spawn", 0.0, 0.0, 1.8)
    mark("loot_spawn", 1.4, 0.0, -1.4)
    return "blk_rotunda_cross", "NSEW", H + CEIL_T


def block_prison_t():
    """Gaol T-junction with barred cells, stone benches and shackles."""
    build_floor()
    wall_arch("N")
    wall_arch("E")
    wall_arch("W")
    wall_niche_layer("S", [(-2.7, 0.55, 1.5), (0.0, 0.55, 1.5),
                           (2.7, 0.55, 1.5)], plate_t=0.12)
    for cu in (-2.7, 0.0, 2.7):
        wall_box("S", cu, 0.275, 1.05, 0.55, 0.13, 0.40,
                 mat=MAT_TRIM, color=PAL["trim"])
        bars("S", cu, 1.22, 2.10, 0.42, 5)
        for du in (-0.24, 0.24):
            cyl((cu + du, 0.82, 4.08), (cu + du, 0.82, 4.00), 0.075, 0.075,
                sides=8, cap_ends=False, mat=MAT_IRON, color=PAL["iron"])
            chain((cu + du, 0.75, 4.02), (cu + du, 0.58, 4.02))
            cyl((cu + du, 0.58, 4.02), (cu + du, 0.52, 4.02),
                0.07, 0.07, sides=6, cap_ends=False,
                mat=MAT_IRON, color=PAL["iron"])
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.6)

    # guard table
    box((1.9, 0.10, 0.95), (0.0, 0.82, 1.3), bevel=0.02,
        mat=MAT_WOOD, color=PAL["wood"])
    for sx in (-0.75, 0.75):
        for sz in (-0.32, 0.32):
            box((0.10, 0.78, 0.10), (sx, 0.39, 1.3 + sz),
                mat=MAT_WOOD, color=PAL["wood_dark"])
    for k in range(3):
        cyl((-0.45 + 0.35 * k, 0.87, 1.15), (-0.45 + 0.35 * k, 0.87, 1.05),
            0.06, 0.06, sides=6, cap_ends=False,
            mat=MAT_IRON, color=PAL["iron"])
    # straw
    for (x, z, w, d) in ((-2.4, 3.1, 1.5, 1.0), (2.6, 3.0, 1.2, 0.8),
                         (0.3, 2.9, 1.1, 0.7)):
        box((w, 0.03, d), (x, 0.015, z), mat=MAT_DIRT,
            color=(0.46, 0.38, 0.20))
    for (x, z) in ((-1.4, 2.5), (1.5, 2.3)):
        chain((x, H_STD - 0.05, z), (x, 1.9, z))

    for z in (-1.7, 0.9):
        p0 = Vector((-3.4, H_STD - 0.42, z))
        p1 = Vector((3.4, H_STD - 0.42, z))
        arch_rib(p0, p1, rise=0.26, radius=0.055)
    for (face, u) in (("N", -2.5), ("N", 2.5), ("E", 2.5), ("W", -2.5)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.45, WALL_T)), INWARD[face])
    lantern(0.0, 2.55, 1.3, top_y=H_STD - 0.04)
    mark("light", 0.0, 2.55, 1.3)

    mark("monster_spawn", 0.0, 0.0, -1.6)
    mark("loot_spawn", 0.0, 0.70, 3.85)
    return "blk_prison_t", "NEW", H_STD + CEIL_T


def block_sewer_cross():
    """4-way drainage junction: sunken wet channels and raised walkways."""
    # four raised quadrant walkways around a crossing channel
    for sx in (-1, 1):
        for sz in (-1, 1):
            box((3.4, 0.92, 3.4), (sx * 2.5, -0.46, sz * 2.5),
                mat=MAT_FLAGSTONE, color=PAL["floor_cool"],
                uv_scale=0.45)
            box((3.0, 0.12, 1.1), (sx * 2.35, 0.06, sz * 3.55),
                bevel=0.02, mat=MAT_TRIM, color=PAL["floor"])
            box((1.1, 0.12, 2.1), (sx * 3.55, 0.06, sz * 1.85),
                bevel=0.02, mat=MAT_TRIM, color=PAL["floor"])
    box((HALF * 2, 0.14, 1.6), (0.0, -0.97, 0.0), mat=MAT_STONE,
        color=PAL["stone_dark"])
    box((1.6, 0.14, HALF * 2), (0.0, -0.97, 0.0), mat=MAT_STONE,
        color=PAL["stone_dark"])
    plane([(-HALF, -0.55, HALF), (HALF, -0.55, HALF),
           (HALF, -0.55, -HALF), (-HALF, -0.55, -HALF)],
          mat=MAT_WATER, color=PAL["water"], uv_scale=0.5)

    # door landings bridging the channel at each threshold
    for (x, z, sx, sz) in ((0.0, -3.55, 2.6, 1.3), (0.0, 3.55, 2.6, 1.3),
                            (-3.55, 0.0, 1.3, 2.6), (3.55, 0.0, 1.3, 2.6)):
        box((sx, 0.20, sz), (x, -0.08, z), bevel=0.02,
            mat=MAT_FLAGSTONE, color=PAL["floor"])

    # channel curbs (split around the junction)
    for sx in (-1, 1):
        for sz in (-1, 1):
            box((0.16, 0.15, 3.2), (sx * 0.84, 0.075, sz * 2.5),
                mat=MAT_TRIM, color=PAL["trim"])
            box((3.2, 0.15, 0.16), (sx * 2.5, 0.075, sz * 0.84),
                mat=MAT_TRIM, color=PAL["trim"])
    # drain grate over the junction
    for i in range(7):
        box((1.5, 0.05, 0.07), (0.0, 0.03, -0.6 + i * 0.2),
            mat=MAT_IRON, color=PAL["iron"])
    for s in (-1, 1):
        box((0.08, 0.06, 1.55), (s * 0.74, 0.03, 0.0),
            mat=MAT_IRON, color=PAL["iron"])

    for f in "NSEW":
        wall_arch(f)
    ceiling_slab(H_STD)

    # iron ladder into the channel
    for s in (-1, 1):
        box((0.05, 0.9, 0.05), (0.86, -0.45, 0.35 + s * 0.28),
            mat=MAT_IRON, color=PAL["iron"])
    for i in range(4):
        box((0.16, 0.05, 0.5), (0.86, -0.85 + i * 0.22, 0.35),
            mat=MAT_IRON, color=PAL["iron"])
    # iron spouts trickling into the channel
    for sz in (-1, 1):
        cyl((0.86, -0.28, sz * 1.4), (0.52, -0.28, sz * 1.4),
            0.11, 0.09, sides=8, mat=MAT_IRON, color=PAL["iron"])
        plane([(0.50, -0.55, sz * 1.4 - 0.07),
               (0.50, -0.55, sz * 1.4 + 0.07),
               (0.50, -0.28, sz * 1.4 + 0.07),
               (0.50, -0.28, sz * 1.4 - 0.07)],
              mat=MAT_WATER, color=PAL["water"])
    # algae on the water
    for (x, z, w, d) in ((-1.4, 1.1, 0.7, 0.5), (1.1, -1.5, 0.8, 0.5),
                         (0.2, 2.0, 0.5, 0.7)):
        plane([(x - w * 0.5, -0.545, z + d * 0.5),
               (x + w * 0.5, -0.545, z + d * 0.5),
               (x + w * 0.5, -0.545, z - d * 0.5),
               (x - w * 0.5, -0.545, z - d * 0.5)],
              mat=MAT_FOLIAGE, color=PAL["moss"], uv_scale=1.2)

    for f in "NSEW":
        m = wall_map(f)
        p0 = Vector(m(0.0, H_STD - 0.42, WALL_T + 0.02))
        arch_rib(p0, (0.0, H_STD - 0.08, 0.0), rise=0.30, radius=0.06)
    boss(0.0, H_STD - 0.02, 0.0, 0.30)
    for (face, u) in (("N", -2.7), ("N", 2.7), ("S", -2.7), ("S", 2.7)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.5, WALL_T)), INWARD[face])

    mark("monster_spawn", 2.4, 0.12, 2.4)
    mark("loot_spawn", 2.9, 0.12, -2.9)
    return "blk_sewer_cross", "NSEW", H_STD + CEIL_T


def block_boss_sanctum():
    """Double-height sanctum: stepped dais, twin colonnades, great braziers."""
    H = H_NAVE
    build_floor()
    wall_arch("S", height=H)
    wall_solid("E", height=H)
    wall_solid("W", height=H)
    wall_niche_layer("N", [(0.0, 1.4, 2.0)], height=H, plate_t=0.20)
    ceiling_slab(H)
    corner_piers(H, size=0.62)

    # stepped dais + altar
    box((4.6, 0.30, 0.30), (0.0, 0.15, -2.50), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    box((4.6, 0.60, 0.30), (0.0, 0.30, -2.80), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    box((4.6, 0.90, 0.70), (0.0, 0.45, -3.30), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    box((2.2, 0.55, 0.70), (0.0, 1.175, -3.35), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((2.4, 0.12, 0.90), (0.0, 1.51, -3.35), bevel=0.02,
        mat=MAT_TRIM, color=PAL["gold"])
    # relic gem
    cyl((0.0, 1.62, -3.35), (0.0, 2.02, -3.35), 0.03, 0.34, sides=6,
        mat=MAT_ORGANIC, color=PAL["crystal_violet"], emissive=2.5)
    cyl((0.0, 2.02, -3.35), (0.0, 2.42, -3.35), 0.34, 0.02, sides=6,
        mat=MAT_ORGANIC, color=PAL["crystal_violet"], emissive=2.5)
    mark("light", 0.0, 2.5, -3.35)
    for s in (-1, 1):
        cyl((s * 0.95, 1.58, -3.35), (s * 0.95, 1.78, -3.35), 0.05, 0.04,
            sides=6, mat=MAT_STONE, color=PAL["bone"])
        flame(PAL["flame"], (s * 0.95, 1.84, -3.35), 0.1, 0.2)

    # twin colonnades and architraves
    for x in (-2.7, 2.7):
        for z in (-2.4, -0.4, 1.6):
            column(x, z, height=5.2, r=0.28, sides=12)
        box((0.40, 0.30, 4.4), (x, 5.12, -0.4), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
    for z in (-2.4, -0.4, 1.6):
        box((5.7, 0.22, 0.26), (0.0, 5.12, z), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim_warm"])

    # great braziers flanking the dais
    brazier(-1.55, -1.70, scale=0.90)
    brazier(1.55, -1.70, scale=0.90)

    # clerestory windows and banners
    for u in (-1.8, 1.8):
        lancet("E", u, 4.75, 6.00, hw=0.32)
        lancet("W", u, 4.75, 6.00, hw=0.32)
    for (face, u) in (("E", 3.05), ("W", -3.05)):
        wall_box(face, u, 4.60, 1.40, 2.10, WALL_T, WALL_T + 0.05,
                 mat=MAT_PLASTER, color=(0.34, 0.08, 0.11))
        wall_box(face, u, 5.70, 1.60, 0.10, WALL_T, WALL_T + 0.07,
                 mat=MAT_IRON, color=PAL["gold"])

    # floor sigil and aisle
    box((2.1, 0.012, 3.4), (0.0, 0.006, 1.1), mat=MAT_FLAGSTONE,
        color=(0.30, 0.26, 0.23))
    floor_star(0.0, 0.0, 1.75, y=0.015, points=8, inner=0.42,
               color=(0.55, 0.42, 0.18))
    for z in (-2.0, 1.2):
        p0 = Vector((-3.4, H - 0.42, z))
        p1 = Vector((3.4, H - 0.42, z))
        arch_rib(p0, p1, rise=0.30, radius=0.06)
    boss(0.0, H - 0.02, 0.0, 0.32)
    for (face, u) in (("E", 0.0), ("E", 3.0), ("W", 0.0), ("W", -3.0)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.9, WALL_T)), INWARD[face])

    mark("monster_spawn", 0.0, 0.0, 1.6)
    mark("loot_spawn", 0.0, 1.60, -3.35)
    return "blk_boss_sanctum", "S", H + CEIL_T


BUILDERS = [
    block_hall_cross,
    block_hall_straight,
    block_corner_ne,
    block_cistern_ns,
    block_nave_bell,
    block_crypt_t,
    block_shrine_deadend,
    block_cap_wall,
    block_stair_spiral,
    block_chasm_bridge,
    block_vault_treasury,
    block_library_corner,
    block_rotunda_cross,
    block_prison_t,
    block_sewer_cross,
    block_boss_sanctum,
]


# ------------------------------------------------------------------ export

def _loop_normals(me):
    """Split normals honouring per-face smooth flags (Blender 4.x lazy cache)."""
    if hasattr(me, "calc_normals_split"):
        me.calc_normals_split()
    cn = getattr(me, "corner_normals", None)
    if cn is not None and len(cn) == len(me.loops):
        return [Vector(c.vector) for c in cn]
    return [Vector(l.normal) for l in me.loops]


def _part_uv(part, co, n, bmin, bmax):
    ax = max(range(3), key=lambda i: abs(n[i]))
    if ax == 0:
        a, b = 2, 1
    elif ax == 1:
        a, b = 0, 2
    else:
        a, b = 0, 1
    if part.uv_mode == "unit":
        da = max(bmax[a] - bmin[a], 1e-6)
        db = max(bmax[b] - bmin[b], 1e-6)
        return (co[a] - bmin[a]) / da, (co[b] - bmin[b]) / db
    s = part.uv_scale
    return co[a] * s, co[b] * s


def export_block(slug):
    verts = []
    indices = []
    weld = {}

    for part in PARTS:
        me = part.obj.data
        mw = part.obj.matrix_world
        nm3 = mw.to_3x3().inverted_safe().transposed()
        me.calc_loop_triangles()
        lns = _loop_normals(me)

        bmin = Vector((1e9, 1e9, 1e9))
        bmax = Vector((-1e9, -1e9, -1e9))
        for v in me.vertices:
            w = mw @ v.co
            for i in range(3):
                bmin[i] = min(bmin[i], w[i])
                bmax[i] = max(bmax[i], w[i])

        col = part.color
        for tri in me.loop_triangles:
            for li in tri.loops:
                loop = me.loops[li]
                wco = mw @ me.vertices[loop.vertex_index].co
                wn = (nm3 @ lns[li])
                wn.normalize()
                u, v = _part_uv(part, wco, wn, bmin, bmax)

                wx, wy, wz = wco.x, wco.z, -wco.y
                nx, ny, nz = wn.x, wn.z, -wn.y
                key = (round(wx, 4), round(wy, 4), round(wz, 4),
                       round(nx, 3), round(ny, 3), round(nz, 3),
                       round(u, 4), round(v, 4),
                       part.mat, round(part.emissive, 3),
                       round(part.seed, 3),
                       round(col[0], 4), round(col[1], 4), round(col[2], 4))
                idx = weld.get(key)
                if idx is None:
                    idx = len(verts) // 16
                    weld[key] = idx
                    verts.extend([
                        wx, wy, wz, nx, ny, nz, u, v,
                        col[0], col[1], col[2], 1.0,
                        float(part.mat), part.emissive, part.seed, 0.0,
                    ])
                indices.append(idx)

    vcount = len(verts) // 16
    icount = len(indices)
    out_path = os.path.join(OUT_DIR, slug + ".bin")
    with open(out_path, "wb") as f:
        f.write(struct.pack("<4sIII", b"VMSH", 1, vcount, icount))
        f.write(struct.pack("<%df" % len(verts), *verts))
        f.write(struct.pack("<%dI" % len(indices), *indices))
    print("  exported %-24s %5d verts %5d tris" %
          (os.path.basename(out_path), vcount, icount // 3))
    return out_path, vcount, icount // 3, verts, indices


EXPECTED = {
    "blk_hall_cross": "NSEW",
    "blk_hall_straight": "NS",
    "blk_corner_ne": "NE",
    "blk_cistern_ns": "NS",
    "blk_nave_bell": "NSW",
    "blk_crypt_t": "NEW",
    "blk_shrine_deadend": "S",
    "blk_cap_wall": "S",
    "blk_stair_spiral": "NS",
    "blk_chasm_bridge": "NS",
    "blk_vault_treasury": "S",
    "blk_library_corner": "NE",
    "blk_rotunda_cross": "NSEW",
    "blk_prison_t": "NEW",
    "blk_sewer_cross": "NSEW",
    "blk_boss_sanctum": "S",
}


def verify_block(slug, path, verts, indices, sockets):
    """Read the file back, validate the container, bounds and socket cutouts."""
    from mathutils.bvhtree import BVHTree

    with open(path, "rb") as f:
        raw = f.read()
    magic, ver, vcount, icount = struct.unpack("<4sIII", raw[:16])
    assert magic == b"VMSH", "%s: bad magic %r" % (slug, magic)
    assert ver == 1, "%s: bad version %d" % (slug, ver)
    assert icount % 3 == 0, "%s: index count not a multiple of 3" % slug
    expect = 16 + vcount * 16 * 4 + icount * 4
    assert len(raw) == expect, "%s: size %d != %d" % (slug, len(raw), expect)
    assert vcount == len(verts) // 16 and icount == len(indices)

    minx = miny = minz = 1e9
    maxx = maxy = maxz = -1e9
    for i in range(0, len(verts), 16):
        x, y, z = verts[i], verts[i + 1], verts[i + 2]
        minx, maxx = min(minx, x), max(maxx, x)
        miny, maxy = min(miny, y), max(maxy, y)
        minz, maxz = min(minz, z), max(maxz, z)
    for idx in indices:
        assert 0 <= idx < vcount, "%s: index out of range" % slug

    assert -4.25 <= minx and maxx <= 4.25, \
        "%s: X bounds %.3f..%.3f" % (slug, minx, maxx)
    assert -4.25 <= minz and maxz <= 4.25, \
        "%s: Z bounds %.3f..%.3f" % (slug, minz, maxz)
    assert miny <= 0.0 and maxy > 2.9, "%s: no floor/ceiling" % slug

    polys = [tuple(indices[i:i + 3]) for i in range(0, len(indices), 3)]
    verts3 = [(verts[i], verts[i + 1], verts[i + 2])
              for i in range(0, len(verts), 16)]
    bvh = BVHTree.FromPolygons(verts3, polys, all_triangles=True)

    probes = {
        "N": (Vector((0.6, 2.2, -4.5)), Vector((0, 0, 1)), Vector((0.6, 2.2, -3.75))),
        "S": (Vector((0.6, 2.2, 4.5)), Vector((0, 0, -1)), Vector((0.6, 2.2, 3.75))),
        "E": (Vector((4.5, 2.2, 0.6)), Vector((-1, 0, 0)), Vector((3.75, 2.2, 0.6))),
        "W": (Vector((-4.5, 2.2, 0.6)), Vector((1, 0, 0)), Vector((-3.75, 2.2, 0.6))),
    }
    for face, (origin, direction, inside) in probes.items():
        hit = bvh.ray_cast(origin, direction, (inside - origin).length)
        open_side = face in sockets
        if open_side and hit[0] is not None:
            raise AssertionError("%s: %s socket blocked at %s" %
                                 (slug, face, hit[0]))
        if not open_side and hit[0] is None:
            raise AssertionError("%s: %s side not sealed" % (slug, face))

    assert maxy < 8.0, "%s: unexpected height %.2f" % (slug, maxy)
    return {
        "vcount": vcount, "tris": icount // 3,
        "min": (minx, miny, minz), "max": (maxx, maxy, maxz),
    }


def write_tab(rows):
    lines = [
        "# Vaultfall modular dungeon block library -- generated by "
        "scripts/build_dungeon_blocks.py",
        "# 1 Vaultfall cell = 2.8 m; every block is 3x3 cells "
        "(8.4 m x 8.4 m), floor at Y = 0.",
        "# Sockets are centred cardinal archways 2.4 m wide x 3.0 m tall, "
        "cut through the boundary wall.",
        "# height_m = interior wall height (door/ceiling clearance); "
        "ceiling_m = top of the ceiling slab.",
        "# markers = type:x,y,z;... in WebGPU block-local coordinates "
        "(Y up, floor Y = 0).",
        "# columns: slug\tsockets\theight_m\tceiling_m\ttris\tmarkers",
    ]
    for row in rows:
        marks = ";".join("%s:%.2f,%.2f,%.2f" % (k, p[0], p[1], p[2])
                         for (k, p) in row["markers"])
        lines.append("%s\t%s\t%.2f\t%.2f\t%d\t%s" % (
            row["slug"], row["sockets"], row["height"], row["ceiling"],
            row["tris"], marks))
    with open(TAB_PATH, "w") as f:
        f.write("\n".join(lines) + "\n")
    print("\nWrote %s (%d blocks)" % (TAB_PATH, len(rows)))


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    print("Blender %s -> %s" % (bpy.app.version_string, OUT_DIR))

    rows = []
    order = list(BUILDERS)
    for builder in order:
        reset_scene()
        slug, sockets, height = builder()
        assert sockets == EXPECTED[slug], \
            "%s: sockets %r != %r" % (slug, sockets, EXPECTED[slug])
        print("\n[%s] sockets=%s height=%.2f" % (slug, sockets, height))
        path, vcount, tris, verts, indices = export_block(slug)
        assert tris < 8000, "%s: %d tris exceeds budget" % (slug, tris)
        info = verify_block(slug, path, verts, indices, sockets)
        if not (abs(info["min"][0] + 4.2) < 0.02 and
                abs(info["max"][0] - 4.2) < 0.02 and
                abs(info["min"][2] + 4.2) < 0.02 and
                abs(info["max"][2] - 4.2) < 0.02):
            print("  footprint: X %.2f..%.2f  Z %.2f..%.2f" % (
                info["min"][0], info["max"][0],
                info["min"][2], info["max"][2]))
        rows.append({
            "slug": slug, "sockets": sockets, "height": height - CEIL_T,
            "ceiling": height, "tris": tris, "markers": list(MARKERS),
        })

    write_tab(rows)
    print("\n%-22s %-6s %-8s %s" % ("block", "sock", "tris", "markers"))
    total = 0
    for r in rows:
        total += r["tris"]
        print("%-22s %-6s %-8d %d" % (
            r["slug"], r["sockets"], r["tris"], len(r["markers"])))
    print("total tris: %d" % total)

    try:
        bpy.ops.wm.quit_blender()
    except Exception:
        pass


if __name__ == "__main__":
    main()
