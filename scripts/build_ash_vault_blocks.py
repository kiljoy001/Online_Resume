#!/usr/bin/env python3
"""build_ash_vault_blocks.py - Vaultfall Depth-3 biome block library.

Sculpts the sixteen Ash Vault biome blocks in headless Blender and exports them
as VMSH v1 binaries for the WebGPU renderer.  The container, footprint, socket
and material conventions are identical to scripts/build_dungeon_blocks.py and
OnlineResume/wwwroot/webgpu/webgpu3d.js:

    header  : <4sIII  = b"VMSH", version 1, vertexCount, indexCount
    vertices: 16 little-endian float32 per vertex
              pos3, normal3, uv2, rgba4, mat4(materialId, emissive, seed, spare)
    indices : indexCount <uint32

Blender is Z-up; geometry is authored in the renderer's Y-up frame with the
same +90 deg X scene rotation as the base builder, so the exporter's
    world = (v.x, v.z, -v.y)
lands the floor on WebGPU Y = 0 and keeps X/Z as authored.

Biome: The Ash Vault -- crimson/ember-lit (#FF6040) forged dark iron over
basalt and obsidian, glowing ember grates, chains, furnaces and Ash Warden
sanctum architecture.  MAT_IRON (6) carries the metal surfaces; MAT_ORGANIC
(15) with emissive strength is the generic ember-glow path in the shader;
MAT_FLAME (12) is used for open fire.

Blocks are 3x3 Vaultfall cells = 8.4 m x 8.4 m, X/Z in [-4.2, +4.2].
Doorway sockets are 2.4 m wide x 3.0 m tall centred cardinal arches cut flush
through the boundary wall, with trim on the interior face only.

Run:
    blender --background --python scripts/build_ash_vault_blocks.py
"""

import math
import os
import struct

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

# ------------------------------------------------------------------ constants

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "OnlineResume", "wwwroot", "webgpu", "models",
                       "blocks", "ash-vault")
TAB_PATH = os.path.join(OUT_DIR, "blocks.tab")

HALF = 4.2                 # 3 x 2.8 m cells = 8.4 m block
WALL_T = 0.55              # boundary wall thickness, grown inwards
DOOR_W = 2.4               # socket opening width
DOOR_H = 3.0               # socket opening height
ARCH_SPRING = DOOR_H - DOOR_W * 0.5   # 1.8 m springing line
H_STD = 4.2
H_TALL = 6.8
CEIL_T = 0.28
FLOOR_T = 0.22

# material ids (must match webgpu3d.js)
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

# The Depth-3 floor record in data/vaultfall/floors.tab is
#   material=metal, lightcolor=FF6040FF
EMBER = (1.000, 0.376, 0.251)          # #FF6040
EMBER_HOT = (1.000, 0.620, 0.330)
EMBER_DEEP = (0.920, 0.200, 0.075)
MOLTEN = (1.000, 0.310, 0.085)
IRON = (0.190, 0.200, 0.225)
IRON_DARK = (0.105, 0.112, 0.132)
IRON_BLUE = (0.255, 0.275, 0.315)
BASALT = (0.155, 0.148, 0.166)
BASALT_LIGHT = (0.235, 0.220, 0.230)
OBSIDIAN = (0.070, 0.064, 0.082)
GOLD = (0.840, 0.615, 0.225)
ASH = (0.330, 0.305, 0.290)
BONE = (0.680, 0.640, 0.560)
SOOT = (0.095, 0.090, 0.095)

INWARD = {
    "N": Vector((0.0, 0.0, 1.0)),
    "S": Vector((0.0, 0.0, -1.0)),
    "E": Vector((-1.0, 0.0, 0.0)),
    "W": Vector((1.0, 0.0, 0.0)),
}

PARTS = []
MARKERS = []

ROT_ZUP = Matrix.Rotation(math.pi * 0.5, 4, "X")


# ------------------------------------------------------------------ part model

class Part:
    __slots__ = ("obj", "mat", "color", "emissive", "seed", "uv_mode",
                 "uv_scale")

    def __init__(self, obj, mat, color, emissive, seed, uv_mode, uv_scale):
        self.obj = obj
        self.mat = mat
        self.color = color
        self.emissive = emissive
        self.seed = seed
        self.uv_mode = uv_mode
        self.uv_scale = uv_scale


def reset_scene():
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
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=list(bm.verts))
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges),
                        offset=bevel, segments=1, affect="EDGES",
                        clamp_overlap=True, profile=0.5)
    if quat is None and rot is not None:
        quat = Euler(rot, "XYZ").to_quaternion()
    return _finish(bm, "box", mat, color or BASALT, emissive, seed,
                   smooth=False, uv_scale=uv_scale, quat=quat, loc=loc)


def cyl(p0, p1, r0, r1, sides=12, mat=MAT_STONE, color=None, emissive=0.0,
        seed=None, slant=0.0, cap_ends=True):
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
    return _finish(bm, "cyl", mat, color or BASALT, emissive, seed,
                   smooth="sides", uv_scale=0.5, quat=q, loc=mid)


def sphere(loc, radius, segs=10, rings=6, scale=(1.0, 1.0, 1.0),
           mat=MAT_STONE, color=None, emissive=0.0, seed=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings,
                              radius=radius)
    if scale != (1.0, 1.0, 1.0):
        bmesh.ops.scale(bm, vec=Vector(scale), verts=list(bm.verts))
    return _finish(bm, "sphere", mat, color or BASALT, emissive, seed,
                   smooth=smooth, uv_scale=0.7, loc=loc)


def ico(loc, radius, subdiv=1, mat=MAT_STONE, color=None, emissive=0.0,
        seed=None):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    return _finish(bm, "ico", mat, color or BASALT, emissive, seed,
                   smooth=False, uv_scale=0.7, loc=loc)


def solid(quads, name, mat=MAT_STONE, color=None, emissive=0.0, seed=None,
          uv_scale=0.5):
    bm = bmesh.new()
    for loop in quads:
        try:
            bm.faces.new([bm.verts.new(Vector(p)) for p in loop])
        except ValueError:
            pass
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return _finish(bm, name, mat, color or BASALT, emissive, seed,
                   smooth=False, uv_scale=uv_scale)


def plane(points, mat=MAT_FLAGSTONE, color=None, emissive=0.0, seed=None,
          uv_mode="planar", uv_scale=0.5):
    bm = bmesh.new()
    try:
        bm.faces.new([bm.verts.new(Vector(p)) for p in points])
    except ValueError:
        pass
    return _finish(bm, "plane", mat, color or BASALT, emissive, seed,
                   smooth=False, uv_mode=uv_mode, uv_scale=uv_scale)


# ------------------------------------------------------------------ wall base

def wall_map(face):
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
               color=color or BASALT, emissive=emissive, seed=seed)


def rect(u0, v0, u1, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def arch_panel_regions(length, height, openings, segs=9):
    """Conforming decomposition of a wall panel with arched openings."""
    regions = []

    def side_panel(u0, u1, breaks):
        if u1 - u0 < 1e-6:
            return
        ys = sorted(set([0.0, height] + [b for b in breaks
                                         if 0.0 < b < height]))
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
            side_panel(prev, cu - hw, prev_breaks + [spring, top])

        pts = []
        for i in range(segs + 1):
            a = math.pi - math.pi * i / segs
            pts.append((cu + hw * math.cos(a), spring + hw * math.sin(a)))
        for i in range(segs):
            u0, v0 = pts[i]
            u1, v1 = pts[i + 1]
            regions.append([(u0, v0), (u1, v1), (u1, top), (u0, top)])
            regions.append([(u0, top), (u1, top), (u1, height),
                            (u0, height)])

        prev = cu + hw
        prev_breaks = [spring, top]

    if length * 0.5 - prev > 1e-6:
        side_panel(prev, length * 0.5, prev_breaks)
    return regions


def panel(regions, d0, d1, mapto, mat=MAT_STONE, color=None, emissive=0.0,
          seed=None, uv_scale=0.5):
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
    return _finish(bm, "panel", mat, color or BASALT, emissive, seed,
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
    return solid(quads, name, mat=mat, color=color or IRON, seed=seed)


def arch_trim(face, cu=0.0, spring=ARCH_SPRING, hw=DOOR_W * 0.5,
              count=9, r_out=0.36, mat=MAT_IRON, color=None):
    """Voussoir ring on the interior face, flush with the block boundary."""
    m = wall_map(face)
    step = math.pi / count
    gap = 0.012
    for i in range(count):
        a0 = math.pi - (i + 1) * step + gap
        a1 = math.pi - i * step - gap
        key = i == count // 2
        voussoir(m, cu, spring, hw + 0.015,
                 hw + r_out + (0.12 if key else 0.0),
                 a0, a1, WALL_T - 0.03, WALL_T + 0.07,
                 "voussoir", mat=mat, color=color or IRON)


def skirt_segments(face, length, door=True, mat=MAT_IRON, color=None):
    if not door:
        wall_box(face, 0.0, 0.12, length, 0.24, WALL_T, WALL_T + 0.07,
                 mat=mat, color=color or IRON)
        return
    span = length * 0.5 - DOOR_W * 0.5
    if span <= 0.05:
        return
    for s in (-1, 1):
        centre = s * (DOOR_W * 0.5 + span * 0.5)
        wall_box(face, centre, 0.12, span, 0.24, WALL_T, WALL_T + 0.07,
                 mat=mat, color=color or IRON)


def cornice(face, length, height, mat=MAT_IRON, color=None):
    wall_box(face, 0.0, height - 0.13, length, 0.26, WALL_T, WALL_T + 0.12,
             mat=mat, color=color or IRON, bevel=0.02)


def wall_arch(face, height=H_STD, segs=9, trim=True, skirt=True,
              mat=MAT_STONE, color=None, trim_mat=MAT_IRON,
              trim_color=None):
    length = wall_length(face)
    m = wall_map(face)
    regions = arch_panel_regions(
        length, height, [(0.0, DOOR_W * 0.5, ARCH_SPRING)], segs)
    panel(regions, 0.0, WALL_T, m, mat=mat, color=color or BASALT,
          uv_scale=0.55)
    if trim:
        arch_trim(face, mat=trim_mat, color=trim_color)
        for s in (-1, 1):
            wall_box(face, s * (DOOR_W * 0.5 + 0.17),
                     ARCH_SPRING * 0.5 + 0.12, 0.30, ARCH_SPRING + 0.24,
                     WALL_T - 0.01, WALL_T + 0.09,
                     mat=trim_mat, color=trim_color or IRON, bevel=0.02)
    if skirt:
        skirt_segments(face, length, door=True, mat=trim_mat,
                       color=trim_color)
    cornice(face, length, height, mat=trim_mat, color=trim_color)


def wall_solid(face, height=H_STD, bevel=0.04, skirt=True, mat=MAT_STONE,
               color=None, trim_mat=MAT_IRON, trim_color=None):
    length = wall_length(face)
    wall_box(face, 0.0, height * 0.5, length, height, 0.0, WALL_T,
             mat=mat, color=color or BASALT, bevel=bevel)
    if skirt:
        skirt_segments(face, length, door=False, mat=trim_mat,
                       color=trim_color)
    cornice(face, length, height, mat=trim_mat, color=trim_color)


def wall_niche_layer(face, openings, height=H_STD, plate_t=0.15,
                     layer_t=0.12, back_color=None, trim=True, skirt=True,
                     mat=MAT_STONE, color=None, trim_mat=MAT_IRON,
                     trim_color=None):
    length = wall_length(face)
    m = wall_map(face)
    panel([rect(-length * 0.5, 0.0, length * 0.5, height)], 0.0, plate_t,
          m, mat=mat, color=back_color or SOOT, uv_scale=0.55)
    regions = arch_panel_regions(length, height, openings, 9)
    panel(regions, layer_t, WALL_T, m, mat=mat, color=color or BASALT,
          uv_scale=0.55)
    if trim:
        for (cu, hw, spring) in openings:
            arch_trim(face, cu=cu, spring=spring, hw=hw,
                      r_out=min(0.3, hw * 0.45), mat=trim_mat,
                      color=trim_color)
    if skirt:
        edges = [(-length * 0.5,)]
        for (cu, hw, _s) in sorted(openings):
            edges.append((cu - hw,))
            edges.append((cu + hw,))
        edges.append((length * 0.5,))
        for i in range(0, len(edges) - 1, 2):
            u0 = edges[i][0]
            u1 = edges[i + 1][0]
            if u1 - u0 > 0.1:
                wall_box(face, (u0 + u1) * 0.5, 0.12, u1 - u0, 0.24,
                         WALL_T, WALL_T + 0.07, mat=trim_mat,
                         color=trim_color or IRON)
    cornice(face, length, height, mat=trim_mat, color=trim_color)


# ------------------------------------------------------------------ floors

def floor_rect(x0, x1, z0, z1, y_top=0.0, t=FLOOR_T, mat=MAT_FLAGSTONE,
               color=None):
    if x1 - x0 < 1e-4 or z1 - z0 < 1e-4:
        return
    box((x1 - x0, t, z1 - z0),
        ((x0 + x1) * 0.5, y_top - t * 0.5, (z0 + z1) * 0.5),
        bevel=0.02, mat=mat, color=color or ASH, uv_scale=0.45)


def build_floor(mat=MAT_FLAGSTONE, color=None):
    floor_rect(-HALF, HALF, -HALF, HALF, mat=mat, color=color)


def floor_with_hole(x0, x1, z0, z1, mat=MAT_FLAGSTONE, color=None):
    floor_rect(-HALF, HALF, -HALF, z0, mat=mat, color=color)
    floor_rect(-HALF, HALF, z1, HALF, mat=mat, color=color)
    floor_rect(-HALF, x0, z0, z1, mat=mat, color=color)
    floor_rect(x1, HALF, z0, z1, mat=mat, color=color)


def floor_with_holes(holes, mat=MAT_FLAGSTONE, color=None):
    """Rectangular floor slab with one or more rectangular openings."""
    xs = {-HALF, HALF}
    zs = {-HALF, HALF}
    for (x0, x1, z0, z1) in holes:
        xs.update((x0, x1))
        zs.update((z0, z1))
    xs = sorted(xs)
    zs = sorted(zs)
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            cx = (xs[i] + xs[i + 1]) * 0.5
            cz = (zs[j] + zs[j + 1]) * 0.5
            inside = False
            for (x0, x1, z0, z1) in holes:
                if x0 < cx < x1 and z0 < cz < z1:
                    inside = True
                    break
            if not inside:
                floor_rect(xs[i], xs[i + 1], zs[j], zs[j + 1],
                           mat=mat, color=color)


def ceiling_slab(height, mat=MAT_STONE, color=None):
    box((HALF * 2, CEIL_T, HALF * 2), (0.0, height + CEIL_T * 0.5, 0.0),
        bevel=0.02, mat=mat, color=color or SOOT, uv_scale=0.6)


def pit_liner(x0, x1, z0, z1, depth, wall=0.10, wall_mat=MAT_IRON,
              wall_color=None, bottom_mat=MAT_ORGANIC,
              bottom_color=None, bottom_emissive=1.7, bottom_t=0.05):
    """Line a rectangular floor opening with iron walls and an ember bottom."""
    yb = -depth
    cx, cz = (x0 + x1) * 0.5, (z0 + z1) * 0.5
    wx, wz = x1 - x0, z1 - z0
    box((wx, depth, wall), (cx, yb + depth * 0.5, z0 + wall * 0.5),
        mat=wall_mat, color=wall_color or IRON_DARK, uv_scale=0.5)
    box((wx, depth, wall), (cx, yb + depth * 0.5, z1 - wall * 0.5),
        mat=wall_mat, color=wall_color or IRON_DARK, uv_scale=0.5)
    box((wall, depth, wz - 2 * wall), (x0 + wall * 0.5, yb + depth * 0.5,
                                       cz),
        mat=wall_mat, color=wall_color or IRON_DARK, uv_scale=0.5)
    box((wall, depth, wz - 2 * wall), (x1 - wall * 0.5, yb + depth * 0.5,
                                       cz),
        mat=wall_mat, color=wall_color or IRON_DARK, uv_scale=0.5)
    box((wx - 2 * wall, bottom_t, wz - 2 * wall),
        (cx, yb + bottom_t * 0.5, cz),
        mat=bottom_mat, color=bottom_color or EMBER_DEEP,
        emissive=bottom_emissive, uv_scale=0.7)
    # glowing ash/slag seams on the pit walls
    for (sx, sz, px, pz) in ((wx - 2 * wall, 0.06, cx, z0 + wall + 0.03),
                             (wx - 2 * wall, 0.06, cx, z1 - wall - 0.03)):
        box((sx, 0.05, sz), (px, yb + depth * 0.45, pz),
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.1, uv_scale=0.8)


def grate(cx, cz, sx, sz, y=0.02, bars=7, along="z", mat=MAT_IRON,
          color=None, bar_t=0.075, frame_t=0.12, height=0.09):
    """Riveted iron grate: perimeter frame plus evenly spaced bars."""
    col = color or IRON
    hw, hd = sx * 0.5, sz * 0.5
    box((sx, height, frame_t), (cx, y, cz - hd + frame_t * 0.5),
        bevel=0.01, mat=mat, color=col)
    box((sx, height, frame_t), (cx, y, cz + hd - frame_t * 0.5),
        bevel=0.01, mat=mat, color=col)
    box((frame_t, height, sz - 2 * frame_t), (cx - hw + frame_t * 0.5, y, cz),
        bevel=0.01, mat=mat, color=col)
    box((frame_t, height, sz - 2 * frame_t), (cx + hw - frame_t * 0.5, y, cz),
        bevel=0.01, mat=mat, color=col)
    if bars > 0:
        if along == "z":
            for i in range(bars):
                u = cx - hw + frame_t + (sx - 2 * frame_t) * i / (bars - 1)
                box((bar_t, height * 0.8, sz - 2 * frame_t),
                    (u, y, cz), mat=mat, color=col)
        else:
            for i in range(bars):
                u = cz - hd + frame_t + (sz - 2 * frame_t) * i / (bars - 1)
                box((sx - 2 * frame_t, height * 0.8, bar_t),
                    (cx, y, u), mat=mat, color=col)
    # corner rivets
    for ax in (-1, 1):
        for az in (-1, 1):
            box((0.11, 0.04, 0.11),
                (cx + ax * (hw - frame_t), y + height * 0.55,
                 cz + az * (hd - frame_t)),
                mat=MAT_IRON, color=IRON_BLUE)


# ------------------------------------------------------------------ furniture

def corner_piers(height=H_STD, size=0.62, mat=MAT_IRON, color=None):
    inner = HALF - WALL_T - size * 0.5
    for sx in (-1, 1):
        for sz in (-1, 1):
            box((size, height, size), (sx * inner, height * 0.5, sz * inner),
                bevel=0.03, mat=mat, color=color or IRON)


def iron_column(x, z, height=3.9, r=0.24, sides=8, color=None,
                cap=True, base=True):
    col = color or IRON
    if base:
        box((r * 2.8, 0.20, r * 2.8), (x, 0.10, z), bevel=0.02,
            mat=MAT_IRON, color=IRON_DARK)
        cyl((x, 0.20, z), (x, 0.32, z), r * 1.35, r * 1.18, sides=8,
            mat=MAT_IRON, color=col)
    cyl((x, 0.32, z), (x, height - 0.26, z), r, r * 0.90, sides=sides,
        mat=MAT_IRON, color=col)
    # four riveted rib strips up the shaft
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        box((0.055, height - 0.8, 0.055),
            (x + math.cos(a) * r * 1.02, (height + 0.08) * 0.5,
             z + math.sin(a) * r * 1.02),
            mat=MAT_IRON, color=IRON_BLUE)
    if cap:
        box((r * 2.5, 0.12, r * 2.5), (x, height - 0.22, z), bevel=0.015,
            mat=MAT_IRON, color=IRON_DARK)
        box((r * 2.9, 0.10, r * 2.9), (x, height - 0.10, z), bevel=0.015,
            mat=MAT_IRON, color=col)


def obsidian_column(x, z, height=3.6, r=0.22, sides=6):
    box((r * 2.7, 0.20, r * 2.7), (x, 0.10, z), bevel=0.02,
        mat=MAT_STONE, color=BASALT)
    cyl((x, 0.20, z), (x, height, z), r, r * 0.72, sides=sides,
        mat=MAT_STONE, color=OBSIDIAN)
    for k in range(3):
        y = 0.7 + k * (height - 1.1) / 2.0
        cyl((x, y, z), (x, y + 0.05, z), r * 1.05, r * 1.05, sides=sides,
            mat=MAT_IRON, color=IRON_DARK)


def sconce(anchor, inward, flame_color=None, scale=1.0):
    inward = Vector(inward).normalized()
    base = Vector(anchor)
    q = Vector((0.0, 0.0, 1.0)).rotation_difference(inward)
    box((0.20 * scale, 0.34 * scale, 0.05), base + inward * 0.025,
        quat=q, mat=MAT_IRON, color=IRON_DARK)
    box((0.07 * scale, 0.07 * scale, 0.30 * scale), base + inward * 0.19,
        quat=q, mat=MAT_IRON, color=IRON)
    cup = base + inward * 0.36 + Vector((0.0, 0.03, 0.0))
    cyl(cup, cup + Vector((0.0, 0.14, 0.0)),
        0.13 * scale, 0.05 * scale, sides=8, mat=MAT_IRON,
        color=IRON_DARK)
    flame(flame_color or EMBER, cup + Vector((0.0, 0.30 * scale, 0.0)),
          0.22 * scale, 0.42 * scale)
    MARKERS.append(("torch", (cup.x, cup.y + 0.34 * scale, cup.z)))


def flame(color, centre, w, h, mat=MAT_FLAME, emissive=1.0):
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


def brazier(x, z, top_y=0.0, scale=1.0, color=None, light_marker=True):
    y = top_y
    cyl((x, y + 0.02, z), (x, y + 0.55 * scale, z),
        0.34 * scale, 0.44 * scale, sides=8, mat=MAT_IRON,
        color=IRON_DARK)
    cyl((x, y + 0.55 * scale, z), (x, y + 0.92 * scale, z),
        0.44 * scale, 0.72 * scale, sides=12, mat=MAT_IRON,
        color=IRON)
    cyl((x, y + 0.92 * scale, z), (x, y + 1.00 * scale, z),
        0.58 * scale, 0.52 * scale, sides=12, mat=MAT_ORGANIC,
        color=(1.0, 0.36, 0.08), emissive=1.3)
    flame(color or EMBER, (x, y + 1.35 * scale, z), 0.9 * scale,
          1.35 * scale)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        cyl((x + math.cos(a) * 0.62 * scale, y + 0.55 * scale,
             z + math.sin(a) * 0.62 * scale),
            (x + math.cos(a) * 0.78 * scale, y + 0.20 * scale,
             z + math.sin(a) * 0.78 * scale),
            0.05, 0.05, sides=5, mat=MAT_IRON, color=IRON_DARK)
    if light_marker:
        MARKERS.append(("light", (x, y + 1.9 * scale, z)))


def chain(p0, p1, r=0.035, sides=5, color=None):
    cyl(p0, p1, r, r, sides=sides, mat=MAT_IRON, color=color or IRON_DARK)


def chain_link_swag(p0, p1, sag=0.18, links=6, r=0.028):
    """A short sagging chain drawn as alternating short links."""
    p0, p1 = Vector(p0), Vector(p1)
    for i in range(links):
        t0 = i / links
        t1 = (i + 1) / links
        a = p0.lerp(p1, t0)
        b = p0.lerp(p1, t1)
        a.y -= math.sin(t0 * math.pi) * sag
        b.y -= math.sin(t1 * math.pi) * sag
        cyl(a, b, r, r, sides=4, mat=MAT_IRON, color=IRON_DARK)


def rib(p0, pctrl, p1, radius=0.075, sides=5, mat=MAT_IRON, color=None,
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
    return _finish(bm, "rib", mat, color or IRON, 0.0, None,
                   smooth="sides", uv_scale=0.6)


def arch_rib(p0, p1, rise=0.34, radius=0.06, steps=9, mat=MAT_IRON,
             color=None):
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    pn = Vector((-d.z, 0.0, d.x))
    if pn.length < 1e-5:
        pn = Vector((1.0, 0.0, 0.0))
    pn.normalize()
    ctrl = (p0 + p1) * 0.5 + Vector((0.0, rise, 0.0))
    return rib(p0, ctrl, p1, radius=radius, plane_normal=pn, steps=steps,
               mat=mat, color=color or IRON)


def boss(x, y, z, r=0.34):
    cyl((x, y - 0.16, z), (x, y, z), r * 0.7, r, sides=8,
        mat=MAT_IRON, color=IRON)


def lancet(face, u, y0, y1, hw=0.34, color=None, mat=MAT_WINDOW,
           emissive=1.15):
    m = wall_map(face)
    depth = WALL_T + 0.012
    p0 = m(u - hw, y0, depth)
    p1 = m(u + hw, y0, depth)
    p2 = m(u + hw, y1, depth)
    p3 = m(u - hw, y1, depth)
    if face in ("N", "W"):
        pts = [p0, p1, p2, p3]
    else:
        pts = [p1, p0, p3, p2]
    plane(pts, mat=mat, color=color or EMBER, emissive=emissive,
          uv_mode="unit", uv_scale=1.0)
    wall_box(face, u, y0 - 0.08, hw * 2 + 0.24, 0.16, WALL_T,
             depth + 0.05, mat=MAT_IRON, color=IRON_DARK, bevel=0.02)
    wall_box(face, u, y1 + 0.08, hw * 2 + 0.24, 0.16, WALL_T,
             depth + 0.05, mat=MAT_IRON, color=IRON_DARK, bevel=0.02)
    wall_box(face, u - hw - 0.08, (y0 + y1) * 0.5, 0.16, y1 - y0, WALL_T,
             depth + 0.05, mat=MAT_IRON, color=IRON_DARK, bevel=0.02)
    wall_box(face, u + hw + 0.08, (y0 + y1) * 0.5, 0.16, y1 - y0, WALL_T,
             depth + 0.05, mat=MAT_IRON, color=IRON_DARK, bevel=0.02)
    wall_box(face, u, (y0 + y1) * 0.5, 0.05, y1 - y0, depth, depth + 0.04,
             mat=MAT_IRON, color=IRON)


def portcullis(face, cu=0.0, height=DOOR_H, depth=0.30, bars=7,
               mat=MAT_IRON):
    span = DOOR_W - 0.3
    for i in range(bars):
        u = cu - span * 0.5 + span * i / (bars - 1)
        wall_box(face, u, height * 0.5, 0.07, height, depth, depth + 0.07,
                 mat=mat, color=IRON)
    for v in (0.55, 1.55, 2.55):
        wall_box(face, cu, v, span + 0.2, 0.09, depth, depth + 0.08,
                 mat=mat, color=IRON)


def cage(cx, cz, y, r=0.7, h=1.6, bars=8, mat=MAT_IRON, color=None,
         top=True, bottom=True, glow_floor=False):
    col = color or IRON_DARK
    ring_t = 0.07
    if bottom:
        cyl((cx, y, cz), (cx, y + ring_t, cz), r, r, sides=bars,
            mat=mat, color=col)
    if top:
        cyl((cx, y + h - ring_t, cz), (cx, y + h, cz), r, r, sides=bars,
            mat=mat, color=col)
    for k in range(bars):
        a = 2.0 * math.pi * k / bars
        x = cx + math.cos(a) * r
        z = cz + math.sin(a) * r
        cyl((x, y + ring_t * 0.5, z), (x, y + h - ring_t * 0.5, z),
            0.028, 0.028, sides=4, mat=mat, color=col)
    if glow_floor:
        box((r * 1.5, 0.04, r * 1.5), (cx, y + ring_t + 0.02, cz),
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=0.9)


def ring_boxes(cx, cz, y, r, count, thick, height, seg_len, mat=MAT_IRON,
               color=None, emissive=0.0, gap=0.02):
    for k in range(count):
        a = 2.0 * math.pi * k / count
        box((thick, height, seg_len - gap),
            (cx + math.cos(a) * r, y, cz + math.sin(a) * r),
            rot=(0.0, -a, 0.0), mat=mat, color=color or IRON,
            emissive=emissive, bevel=0.01)


def dome_octagon(base_r, base_y, apex_y, rings=4, segments=8,
                 mat=MAT_STONE, color=None, uv_scale=0.6):
    """Open shell octagonal dome; the underside is the visible interior."""
    bm = bmesh.new()
    loops = []
    for i in range(rings):
        t = i / rings
        r = base_r * math.cos(t * math.pi * 0.5)
        y = base_y + (apex_y - base_y) * math.sin(t * math.pi * 0.5)
        ring = []
        for k in range(segments):
            a = 2.0 * math.pi * k / segments
            ring.append(bm.verts.new((math.cos(a) * r, y,
                                      math.sin(a) * r)))
        loops.append(ring)
    apex = bm.verts.new((0.0, apex_y, 0.0))
    for i in range(len(loops) - 1):
        for k in range(segments):
            k2 = (k + 1) % segments
            try:
                bm.faces.new([loops[i][k], loops[i][k2],
                              loops[i + 1][k2], loops[i + 1][k]])
            except ValueError:
                pass
    for k in range(segments):
        k2 = (k + 1) % segments
        try:
            bm.faces.new([loops[-1][k], loops[-1][k2], apex])
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    _finish(bm, "dome", mat, color or BASALT, 0.0, None,
            smooth="sides", uv_scale=uv_scale)


def steps_to(x0, y0, z0, x1, y1, z1, steps, width, mat=MAT_STONE,
             color=None):
    """Flight of trigger-free box steps from one point to another."""
    for i in range(steps):
        t0 = i / steps
        t1 = (i + 1) / steps
        x = x0 + (x1 - x0) * (t0 + t1) * 0.5
        y = y0 + (y1 - y0) * t0
        z = z0 + (z1 - z0) * (t0 + t1) * 0.5
        depth = abs(z1 - z0) / steps
        height = (y1 - y0) / steps
        box((width, height + 0.04, depth + 0.03),
            (x, y + height * 0.5, z), bevel=0.015, mat=mat,
            color=color or BASALT)


def weapon_rack(face, cu, y=1.55, span=2.0, color=None):
    """Iron wall rack with three hanging blades/axes."""
    m = wall_map(face)
    inward = INWARD[face]
    for v in (y - 0.55, y + 0.55):
        wall_box(face, cu, v, span, 0.08, WALL_T, WALL_T + 0.14,
                 mat=MAT_IRON, color=IRON)
    for s in (-1, 1):
        wall_box(face, cu + s * span * 0.5, y, 0.08, 1.25, WALL_T,
                 WALL_T + 0.14, mat=MAT_IRON, color=IRON)
    for i in range(3):
        u = cu - span * 0.3 + i * span * 0.3
        base = Vector(m(u, y - 0.5, WALL_T + 0.11))
        # spear/blade shaft leaning off the wall
        tip = base + inward * 0.16 + Vector((0.0, 0.9, 0.0))
        cyl(base, tip, 0.025, 0.012, sides=4, mat=MAT_IRON, color=IRON_BLUE)
        wall_box(face, u, y + 0.62, 0.10, 0.12, WALL_T + 0.08,
                 WALL_T + 0.20, mat=MAT_IRON, color=IRON_BLUE)


def ore_pile(cx, cz, n=5, seed=0.0, spread=0.7):
    rng = _Rng(seed)
    for i in range(n):
        a = rng() * math.tau
        d = 0.1 + rng() * spread
        s = 0.10 + rng() * 0.16
        box((s, s * 0.7, s * 0.9),
            (cx + math.cos(a) * d, s * 0.35, cz + math.sin(a) * d),
            rot=(rng(), rng(), a), mat=MAT_STONE, color=SOOT)
        if i < 3:
            ico((cx + math.cos(a) * d * 0.8, s * 0.8,
                 cz + math.sin(a) * d * 0.8), s * 0.35, subdiv=1,
                mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.0)


class _Rng:
    def __init__(self, seed):
        self.s = int(abs(seed) * 1000003) % 2147483647 or 7

    def __call__(self):
        self.s = (self.s * 1103515245 + 12345) % 2147483648
        return self.s / 2147483648.0


def mark(kind, x, y, z):
    MARKERS.append((kind, (x, y, z)))


# ------------------------------------------------------------------ blocks

def block_cross_foundry():
    """4-way iron-ribbed foundry crossroads with a central ember grate."""
    floor_with_hole(-1.5, 1.5, -1.5, 1.5, color=ASH)
    pit_liner(-1.5, 1.5, -1.5, 1.5, 0.40, wall=0.10,
              bottom_color=EMBER_DEEP, bottom_emissive=1.9)
    grate(0.0, 0.0, 3.0, 3.0, y=0.035, bars=7, along="z")
    # structural foundry frame around the grate
    for (sx, sz, px, pz) in ((3.3, 0.16, 0.0, -1.6), (3.3, 0.16, 0.0, 1.6),
                             (0.16, 3.3, -1.6, 0.0), (0.16, 3.3, 1.6, 0.0)):
        box((sx, 0.14, sz), (px, 0.07, pz), bevel=0.02, mat=MAT_IRON,
            color=IRON)

    for f in "NSEW":
        wall_arch(f, mat=MAT_STONE, color=BASALT, trim_mat=MAT_IRON)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.60)

    cols = [(-2.55, -2.55), (2.55, -2.55), (2.55, 2.55), (-2.55, 2.55)]
    for (x, z) in cols:
        iron_column(x, z, height=4.02, r=0.24, sides=8)

    boss(0.0, H_STD - 0.02, 0.0, 0.40)
    for (x, z) in cols:
        for tgt in ((0.0, H_STD - 0.10, 0.0),):
            arch_rib(Vector((x, 3.85, z)), Vector(tgt), rise=0.34,
                     radius=0.06, mat=MAT_IRON)
    for f in "NSEW":
        m = wall_map(f)
        p0 = Vector(m(0.0, H_STD - 0.48, WALL_T + 0.04))
        p1 = Vector((0.0, H_STD - 0.10, 0.0))
        arch_rib(p0, p1, rise=0.24, radius=0.055, mat=MAT_IRON)

    # ember sconces flanking the foundry aisles
    for (face, u) in (("S", -3.25), ("N", 3.25), ("E", -2.4), ("W", 2.4)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])

    # glowing foundry bands under the cornice
    for f in "NSEW":
        wall_box(f, 0.0, 3.62, wall_length(f) - 0.9, 0.06, WALL_T,
                 WALL_T + 0.03, mat=MAT_ORGANIC, color=EMBER,
                 emissive=1.1)

    mark("light", 0.0, 0.80, 0.0)
    mark("monster_spawn", 2.85, 0.0, 2.85)
    mark("loot_spawn", -2.85, 0.0, -2.85)
    return "ash_cross_foundry", "NSEW", H_STD + CEIL_T


def block_straight_grate():
    """Riveted steel catwalk over twin glowing ash and slag trenches."""
    pit = 0.80
    floor_rect(-HALF, HALF, -HALF, -3.40, color=ASH)
    floor_rect(-HALF, HALF, 3.40, HALF, color=ASH)
    floor_rect(-HALF, -3.00, -3.40, 3.40, color=ASH)
    floor_rect(3.00, HALF, -3.40, 3.40, color=ASH)
    for (x0, x1) in ((-3.00, -0.90), (0.90, 3.00)):
        box((x1 - x0, pit, 0.10), ((x0 + x1) * 0.5, -pit * 0.5,
                                   -3.40), mat=MAT_IRON, color=IRON_DARK)
        box((x1 - x0, pit, 0.10), ((x0 + x1) * 0.5, -pit * 0.5,
                                   3.40), mat=MAT_IRON, color=IRON_DARK)
        box((0.10, pit, 6.60), (x0, -pit * 0.5, 0.0),
            mat=MAT_IRON, color=IRON_DARK)
        box((0.10, pit, 6.60), (x1, -pit * 0.5, 0.0),
            mat=MAT_IRON, color=IRON_DARK)
        box((x1 - x0 - 0.2, 0.05, 6.5), ((x0 + x1) * 0.5, -0.75, 0.0),
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.8, uv_scale=0.8)
        for z in (-2.4, -0.8, 0.8, 2.4):
            box((x1 - x0 - 0.4, 0.06, 0.09), ((x0 + x1) * 0.5, -0.70, z),
                mat=MAT_ORGANIC, color=MOLTEN, emissive=2.0)

    # steel catwalk deck
    box((1.80, 0.16, 8.35), (0.0, -0.08, 0.0), bevel=0.02,
        mat=MAT_IRON, color=IRON)
    for z in (-3.6, -2.4, -1.2, 0.0, 1.2, 2.4, 3.6):
        box((1.95, 0.10, 0.16), (0.0, -0.02, z), bevel=0.01,
            mat=MAT_IRON, color=IRON_BLUE)
        for sx in (-0.80, 0.80):
            box((0.07, 0.05, 0.07), (sx, 0.03, z), mat=MAT_IRON,
                color=IRON_DARK)
    # side girders and rails
    for sx in (-0.95, 0.95):
        box((0.16, 0.34, 8.35), (sx, -0.18, 0.0), bevel=0.015,
            mat=MAT_IRON, color=IRON_DARK)
        for z in (-3.9, -3.2, -2.5, -1.8, -1.1, -0.4, 0.3, 1.0, 1.7, 2.4,
                  3.1, 3.8):
            box((0.05, 0.95, 0.05), (sx, 0.60, z), mat=MAT_IRON,
                color=IRON)
        box((0.055, 0.055, 8.20), (sx, 1.08, 0.0), mat=MAT_IRON,
            color=IRON_BLUE)

    wall_arch("N", mat=MAT_STONE, color=BASALT)
    wall_arch("S", mat=MAT_STONE, color=BASALT)
    for f in "EW":
        wall_solid(f, mat=MAT_STONE, color=BASALT)
        # glowing furnace vents on the side walls
        for u in (-2.0, 0.0, 2.0):
            wall_box(f, u, 1.05, 0.85, 1.35, WALL_T, WALL_T + 0.05,
                     mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.6)
            for v in (0.30, 1.80):
                wall_box(f, u, v, 1.05, 0.10, WALL_T, WALL_T + 0.12,
                         mat=MAT_IRON, color=IRON_DARK)
            for s in (-1, 1):
                wall_box(f, u + s * 0.50, 1.05, 0.10, 1.6, WALL_T,
                         WALL_T + 0.12, mat=MAT_IRON, color=IRON_DARK)
        m = wall_map(f)
        for u in (-2.7, 2.7):
            sconce(Vector(m(u, 2.55, WALL_T)), INWARD[f])
    ceiling_slab(H_STD)
    for z in (-2.4, 0.0, 2.4):
        arch_rib(Vector((-3.2, 3.92, z)), Vector((3.2, 3.92, z)),
                 rise=0.22, radius=0.05, mat=MAT_IRON, steps=10)

    mark("light", 0.0, -0.55, 0.0)
    mark("monster_spawn", 0.0, 0.0, -2.2)
    mark("loot_spawn", 3.45, 0.0, 2.85)
    return "ash_straight_grate", "NS", H_STD + CEIL_T


def block_corner_forge():
    """Bent iron gallery with an anvil block, bellows and glowing hearth."""
    build_floor(color=ASH)
    wall_arch("N", mat=MAT_STONE, color=BASALT)
    wall_arch("E", mat=MAT_STONE, color=BASALT)
    wall_solid("S", mat=MAT_STONE, color=BASALT)
    wall_solid("W", mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.58)

    # massive anvil block in the south-west quadrant
    box((2.35, 0.64, 1.55), (-2.10, 0.32, 2.05), bevel=0.04,
        mat=MAT_STONE, color=BASALT_LIGHT)
    box((2.55, 0.16, 1.72), (-2.10, 0.70, 2.05), bevel=0.03,
        mat=MAT_IRON, color=IRON_DARK)
    box((0.95, 0.46, 0.55), (-2.10, 1.00, 2.05), bevel=0.03,
        mat=MAT_IRON, color=IRON)
    box((0.55, 0.18, 0.42), (-2.10, 1.29, 2.05), bevel=0.02,
        mat=MAT_IRON, color=IRON_BLUE)
    # anvil horn
    cyl((-1.63, 1.18, 2.05), (-1.20, 1.18, 2.05), 0.20, 0.035, sides=8,
        mat=MAT_IRON, color=IRON_BLUE)
    for x in (-2.65, -1.55):
        box((0.16, 0.11, 0.16), (x, 0.60, 2.05), mat=MAT_IRON,
            color=IRON_DARK)

    # hearth against the west wall, mouth facing +X
    box((1.55, 1.65, 2.10), (-3.15, 0.83, -0.35), bevel=0.04,
        mat=MAT_STONE, color=BASALT)
    box((0.18, 1.10, 1.35), (-2.36, 0.72, -0.35), bevel=0.02,
        mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.9)
    for v in (0.14, 1.40):
        box((0.24, 0.14, 1.55), (-2.33, v, -0.35), mat=MAT_IRON,
            color=IRON_DARK)
    for z in (-1.35, 0.65):
        box((0.24, 1.45, 0.14), (-2.33, 0.78, z), mat=MAT_IRON,
            color=IRON_DARK)
    # hood and chimney
    box((1.30, 0.22, 1.55), (-2.85, 1.85, -0.35), bevel=0.02,
        mat=MAT_IRON, color=IRON_DARK)
    cyl((-2.85, 1.95, -0.35), (-2.85, 4.05, -0.35), 0.28, 0.34, sides=8,
        mat=MAT_IRON, color=IRON)
    # bellows next to the hearth
    box((0.85, 0.42, 0.95), (-1.55, 0.40, -1.10), bevel=0.03,
        mat=MAT_WOOD, color=(0.30, 0.18, 0.10))
    box((0.55, 0.10, 0.55), (-1.55, 0.66, -1.10), bevel=0.02,
        mat=MAT_IRON, color=IRON_DARK)
    cyl((-1.15, 0.52, -1.10), (-0.80, 0.52, -1.10), 0.08, 0.10, sides=6,
        mat=MAT_IRON, color=IRON)
    chain((-1.55, 1.60, -1.10), (-1.55, 0.72, -1.10))

    # bent gallery beams following the open corner
    for (x, z) in ((-2.55, -2.55), (2.55, -2.55), (2.55, 2.55)):
        iron_column(x, z, height=4.02, r=0.22, sides=8)
    arch_rib(Vector((-2.55, 3.90, -2.55)), Vector((2.55, 3.90, 2.55)),
             rise=0.30, radius=0.06, mat=MAT_IRON, steps=10)
    box((5.35, 0.16, 0.20), (0.0, 3.70, 2.62), mat=MAT_IRON,
        color=IRON_DARK)
    box((0.20, 0.16, 5.35), (2.62, 3.70, 0.0), mat=MAT_IRON,
        color=IRON_DARK)

    for (face, u) in (("S", -2.9), ("W", 2.5), ("E", 2.9)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.50, WALL_T)), INWARD[face])
    ore_pile(-0.55, 3.05, n=6, seed=0.41, spread=0.75)

    mark("light", -2.35, 1.15, -0.35)
    mark("monster_spawn", 1.60, 0.0, -2.10)
    mark("loot_spawn", -2.10, 0.74, 2.05)
    return "ash_corner_forge", "NE", H_STD + CEIL_T


def block_t_smelter():
    """T-junction furnace wall with iron crucible ducts and glowing vents."""
    build_floor(color=ASH)
    for f in "NEW":
        wall_arch(f, mat=MAT_STONE, color=BASALT)
    wall_solid("S", mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.56)

    # furnace bank across the south wall
    box((6.40, 0.35, 1.45), (0.0, 0.175, 3.20), bevel=0.03,
        mat=MAT_STONE, color=BASALT_LIGHT)
    box((6.40, 1.95, 1.05), (0.0, 1.30, 3.42), bevel=0.04,
        mat=MAT_STONE, color=BASALT)
    for u in (-2.35, 0.0, 2.35):
        # glowing furnace mouths
        box((1.10, 1.15, 0.12), (u, 1.12, 2.88), mat=MAT_ORGANIC,
            color=EMBER_DEEP, emissive=2.1)
        for v in (0.47, 1.77):
            box((1.35, 0.13, 0.20), (u, v, 2.83), mat=MAT_IRON,
                color=IRON_DARK)
        for s in (-1, 1):
            box((0.13, 1.45, 0.20), (u + s * 0.62, 1.12, 2.83),
                mat=MAT_IRON, color=IRON_DARK)
        # crucible bowl above the mouth
        cyl((u, 1.95, 3.20), (u, 2.28, 3.20), 0.22, 0.42, sides=8,
            mat=MAT_IRON, color=IRON)
        cyl((u, 2.28, 3.20), (u, 2.34, 3.20), 0.42, 0.38, sides=8,
            mat=MAT_ORGANIC, color=MOLTEN, emissive=1.4)
        flame(EMBER, (u, 2.46, 3.20), 0.42, 0.52, emissive=0.9)
    # iron bands and bolt heads
    for v in (0.48, 2.18):
        box((6.45, 0.10, 0.16), (0.0, v, 2.86), mat=MAT_IRON,
            color=IRON)
    for u in (-2.9, -1.2, 1.2, 2.9):
        box((0.12, 1.55, 0.14), (u, 1.20, 2.87), mat=MAT_IRON,
            color=IRON_DARK)

    # crucible ducts climbing into the ceiling
    for (u, x) in ((-2.35, -2.10), (0.0, 0.0), (2.35, 2.10)):
        cyl((u, 2.30, 3.25), (x, 4.02, 3.05), 0.20, 0.14, sides=8,
            mat=MAT_IRON, color=IRON)
        cyl((x * 0.98, 3.55, 3.10), (x * 0.98, 3.68, 3.10),
            0.24, 0.24, sides=8, mat=MAT_ORGANIC, color=EMBER,
            emissive=1.5)
    for x in (-2.10, 0.0, 2.10):
        cyl((x, 4.02, 3.05), (x, 4.20, 3.05), 0.14, 0.18, sides=8,
            mat=MAT_IRON, color=IRON_DARK)

    # glowing slag channels on the floor
    for sx in (-1.25, 1.25):
        box((0.12, 0.03, 4.7), (sx, 0.015, 0.25), mat=MAT_ORGANIC,
            color=MOLTEN, emissive=1.3)
    box((2.55, 0.03, 0.12), (0.0, 0.015, 2.25), mat=MAT_ORGANIC,
        color=MOLTEN, emissive=1.3)
    for z in (0.75, -0.75):
        box((3.10, 0.18, 0.95), (0.0, 0.09, z), bevel=0.02,
            mat=MAT_IRON, color=IRON_DARK)
        for x in (-1.25, 1.25):
            box((0.12, 0.06, 0.85), (x, 0.18, z), mat=MAT_IRON,
                color=IRON_BLUE)
    # crucible tools / iron work bench
    box((2.2, 0.20, 0.75), (-2.9, 0.80, 0.85), bevel=0.02,
        mat=MAT_IRON, color=IRON)
    for s in (-1, 1):
        box((0.10, 0.70, 0.10), (-2.9 + s * 0.9, 0.35, 0.85),
            mat=MAT_IRON, color=IRON_DARK)

    for (face, u) in (("E", -2.6), ("W", 2.6), ("N", -2.9), ("N", 2.9)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.50, WALL_T)), INWARD[face])

    mark("light", 0.0, 1.10, 3.05)
    mark("monster_spawn", 0.0, 0.0, -2.30)
    mark("loot_spawn", -2.90, 1.00, 0.85)
    return "ash_t_smelter", "NEW", H_STD + CEIL_T


def block_nave_bell():
    """Double-height iron-truss cathedral with chains and an ember censer."""
    H = H_TALL
    build_floor(color=ASH)
    for f in "NSW":
        wall_arch(f, height=H, mat=MAT_STONE, color=BASALT)
    wall_solid("E", height=H, mat=MAT_STONE, color=BASALT)
    ceiling_slab(H)

    # tall nave columns and roof trusses
    for z in (-2.65, 0.0, 2.65):
        for x in (-2.55, 2.55):
            iron_column(x, z, height=6.55, r=0.22, sides=8)
        arch_rib(Vector((-2.55, 6.18, z)), Vector((2.55, 6.18, z)),
                 rise=0.30, radius=0.055, mat=MAT_IRON, steps=10)
        box((5.55, 0.14, 0.18), (0.0, 6.52, z), mat=MAT_IRON,
            color=IRON_DARK)
    for x in (-2.55, 2.55):
        box((0.18, 0.16, 6.0), (x, 6.52, 0.0), mat=MAT_IRON,
            color=IRON_DARK)

    # clerestory ember windows on the sealed east wall
    for u in (-2.25, 0.0, 2.25):
        lancet("E", u, 4.15, 5.55, hw=0.34, color=EMBER, emissive=1.35)
    for f in "NSW":
        for u in (-1.55, 1.55):
            lancet(f, u, 4.55, 5.55, hw=0.26, color=EMBER, emissive=1.05)

    # suspended ember censer
    censer_y = 2.95
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        chain((0.0, 6.60, 0.0),
              (math.cos(a) * 0.62, censer_y + 0.72,
               math.sin(a) * 0.62))
    cyl((0.0, censer_y + 0.58, 0.0), (0.0, censer_y + 0.72, 0.0),
        0.34, 0.52, sides=8, mat=MAT_IRON, color=IRON)
    cyl((0.0, censer_y + 0.26, 0.0), (0.0, censer_y + 0.58, 0.0),
        0.52, 0.34, sides=8, mat=MAT_IRON, color=IRON)
    cyl((0.0, censer_y + 0.34, 0.0), (0.0, censer_y + 0.52, 0.0),
        0.44, 0.32, sides=8, mat=MAT_ORGANIC, color=EMBER_DEEP,
        emissive=2.0)
    flame(EMBER, (0.0, censer_y + 0.62, 0.0), 0.40, 0.50)
    for k in range(3):
        a = math.pi * 2.0 * k / 3.0
        chain((math.cos(a) * 0.5, censer_y + 0.64, math.sin(a) * 0.5),
              (math.cos(a) * 0.5, 6.55, math.sin(a) * 0.5), r=0.02)
    boss(0.0, H - 0.02, 0.0, 0.34)

    # hanging chains along the side aisles
    for z in (-2.0, 2.0):
        for x in (-3.15, 3.15):
            chain((x, H - 0.10, z), (x, 3.55, z), r=0.03)
            cyl((x, 3.40, z), (x, 3.52, z), 0.16, 0.10, sides=6,
                mat=MAT_IRON, color=IRON_DARK)
    for (face, u) in (("S", -2.9), ("S", 2.9), ("W", 0.0), ("N", -2.9),
                      ("N", 2.9)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.65, WALL_T)), INWARD[face])

    mark("light", 0.0, 3.10, 0.0)
    mark("monster_spawn", 0.0, 0.0, -1.70)
    mark("loot_spawn", 2.90, 0.0, 2.85)
    return "ash_nave_bell", "NSW", H + CEIL_T


def block_shrine_ember():
    """Dead-end obsidian altar with a molten ember core and iron obelisks."""
    build_floor(color=ASH)
    wall_arch("S", mat=MAT_STONE, color=BASALT)
    wall_solid("N", mat=MAT_STONE, color=BASALT)
    wall_niche_layer("E", [(-1.8, 0.52, 1.05), (1.8, 0.52, 1.05)],
                     plate_t=0.12, trim_color=IRON)
    wall_niche_layer("W", [(-1.8, 0.52, 1.05), (1.8, 0.52, 1.05)],
                     plate_t=0.12, trim_color=IRON)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.56)

    # stepped obsidian dais
    cyl((0.0, 0.05, -2.30), (0.0, 0.12, -2.30), 1.85, 1.78, sides=16,
        mat=MAT_STONE, color=OBSIDIAN)
    cyl((0.0, 0.12, -2.30), (0.0, 0.20, -2.30), 1.55, 1.48, sides=16,
        mat=MAT_STONE, color=OBSIDIAN)
    box((2.55, 0.72, 1.10), (0.0, 0.56, -3.05), bevel=0.05,
        mat=MAT_STONE, color=OBSIDIAN)
    box((2.75, 0.14, 1.26), (0.0, 0.98, -3.05), bevel=0.03,
        mat=MAT_IRON, color=IRON_DARK)
    # molten ember core floating above the altar
    for k in range(3):
        r = 0.46 - k * 0.11
        y = 1.12 + k * 0.20
        cyl((0.0, y, -3.05), (0.0, y + 0.20, -3.05), r, r * 0.72,
            sides=8, mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=2.3)
    ico((0.0, 1.82, -3.05), 0.22, subdiv=1, mat=MAT_ORGANIC,
        color=EMBER, emissive=2.5)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        chain((math.cos(a) * 0.22, 1.78, -3.05 + math.sin(a) * 0.22),
              (math.cos(a) * 0.62, 4.05, -3.05 + math.sin(a) * 0.62),
              r=0.022)

    # iron obelisks flanking the altar
    for (x, z) in ((-1.85, -2.55), (1.85, -2.55), (-1.18, -3.40),
                   (1.18, -3.40)):
        cyl((x, 0.22, z), (x, 2.75, z), 0.17, 0.045, sides=4,
            mat=MAT_IRON, color=IRON_DARK)
        box((0.36, 0.12, 0.36), (x, 0.20, z), mat=MAT_IRON,
            color=IRON)
        cyl((x, 2.20, z), (x, 2.32, z), 0.13, 0.13, sides=4,
            mat=MAT_ORGANIC, color=EMBER, emissive=1.8)
    for (x, z) in ((-3.05, 2.05), (3.05, 2.05)):
        cyl((x, 0.0, z), (x, 0.92, z), 0.28, 0.38, sides=8,
            mat=MAT_IRON, color=IRON_DARK)
        cyl((x, 0.92, z), (x, 1.02, z), 0.38, 0.34, sides=8,
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.5)
        flame(EMBER, (x, 1.24, z), 0.38, 0.55)
    # votive chains and braziers along the aisle
    for (x, z) in ((-3.20, -0.25), (3.20, -0.25)):
        brazier(x, z, scale=0.46)

    for (face, u) in (("E", 0.0), ("W", 0.0), ("N", -3.20), ("N", 3.20)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.50, WALL_T)), INWARD[face])
    mark("light", 0.0, 1.90, -3.05)
    mark("monster_spawn", 0.0, 0.0, 2.45)
    mark("loot_spawn", 0.0, 1.05, -3.05)
    return "ash_shrine_ember", "S", H_STD + CEIL_T


def block_armory_deadend():
    """Dead-end sentinel armory with weapon racks and steel bulkheads."""
    build_floor(color=ASH)
    wall_arch("S", mat=MAT_STONE, color=BASALT)
    for f in "NEW":
        wall_solid(f, mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.54)

    # riveted steel bulkhead panelling on the sealed walls
    for f in "NEW":
        length = wall_length(f)
        wall_box(f, 0.0, 2.15, length - 0.55, 2.55, WALL_T, WALL_T + 0.06,
                 mat=MAT_IRON, color=IRON_DARK)
        for v in (0.95, 3.32):
            wall_box(f, 0.0, v, length - 0.4, 0.12, WALL_T, WALL_T + 0.13,
                     mat=MAT_IRON, color=IRON)
        for u in (-2.7, 0.0, 2.7):
            wall_box(f, u, 2.15, 0.12, 2.55, WALL_T, WALL_T + 0.13,
                     mat=MAT_IRON, color=IRON)
    weapon_rack("E", -1.7, y=1.55, span=2.1)
    weapon_rack("E", 1.7, y=1.55, span=2.1)
    weapon_rack("W", -1.7, y=1.55, span=2.1)
    weapon_rack("W", 1.7, y=1.55, span=2.1)
    weapon_rack("N", 0.0, y=1.65, span=2.6)

    # sentinel armour stands in the far corners
    for (x, z, mirror) in ((-2.70, -2.70, 1), (2.70, -2.70, -1)):
        box((0.95, 0.22, 0.95), (x, 0.11, z), mat=MAT_IRON,
            color=IRON_DARK)
        # legs
        for s in (-1, 1):
            box((0.20, 0.85, 0.22), (x + s * 0.22, 0.60, z),
                mat=MAT_IRON, color=IRON)
        box((0.85, 0.85, 0.52), (x, 1.28, z), bevel=0.03,
            mat=MAT_IRON, color=IRON_BLUE)
        box((1.22, 0.18, 0.34), (x, 1.58, z), mat=MAT_IRON,
            color=IRON_DARK)
        for s in (-1, 1):
            box((0.18, 0.82, 0.24), (x + s * 0.62, 1.30, z),
                mat=MAT_IRON, color=IRON)
        sphere((x, 1.94, z), 0.24, segs=8, rings=5,
               scale=(1.0, 1.15, 0.9), mat=MAT_IRON, color=IRON)
        box((0.32, 0.10, 0.06), (x - mirror * 0.04, 1.96, z - 0.23),
            mat=MAT_ORGANIC, color=EMBER, emissive=1.2)
        # spear
        cyl((x + mirror * 0.55, 0.12, z + 0.32),
            (x + mirror * 0.55, 2.55, z + 0.32), 0.032, 0.015, sides=4,
            mat=MAT_IRON, color=IRON_BLUE)
        cyl((x + mirror * 0.55, 2.55, z + 0.32),
            (x + mirror * 0.55, 2.78, z + 0.32), 0.05, 0.01, sides=4,
            mat=MAT_IRON, color=IRON)
    # central weapon bench and a rack of spare blades
    box((3.1, 0.22, 1.1), (0.0, 0.72, 0.55), bevel=0.02,
        mat=MAT_IRON, color=IRON)
    for s in (-1, 1):
        box((0.14, 0.66, 0.14), (s * 1.2, 0.33, 0.55), mat=MAT_IRON,
            color=IRON_DARK)
    for i in range(4):
        x = -1.0 + i * 0.66
        cyl((x, 0.92, 0.20), (x + 0.25, 0.92, 0.90), 0.03, 0.012,
            sides=4, mat=MAT_IRON, color=IRON_BLUE)

    for (face, u) in (("S", -2.9), ("S", 2.9), ("N", -3.2), ("N", 3.2)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])
    for (x, z) in ((-3.30, 2.60), (3.30, 2.60)):
        brazier(x, z, scale=0.38)

    mark("light", 0.0, 1.05, 0.55)
    mark("monster_spawn", 0.0, 0.0, 2.55)
    mark("loot_spawn", 2.70, 1.30, -2.70)
    return "ash_armory_deadend", "S", H_STD + CEIL_T


def block_cap_bulkhead():
    """Border seal with a bolted vault blast door and geared wheel."""
    build_floor(color=ASH)
    wall_arch("S", mat=MAT_STONE, color=BASALT)
    wall_solid("E", mat=MAT_STONE, color=BASALT)
    wall_solid("W", mat=MAT_STONE, color=BASALT)
    wall_solid("N", mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)

    # heavy blast-door casing in the north wall
    m = wall_map("N")
    d0 = WALL_T + 0.02
    box((4.35, 3.85, 0.30), (0.0, 1.92, -HALF + d0 + 0.15), bevel=0.04,
        mat=MAT_IRON, color=IRON_DARK)
    box((3.55, 3.15, 0.20), (0.0, 1.72, -HALF + d0 + 0.36), bevel=0.03,
        mat=MAT_IRON, color=IRON)
    cyl((0.0, 1.72, -HALF + d0 + 0.50), (0.0, 1.72, -HALF + d0 + 0.68),
        1.48, 1.48, sides=20, mat=MAT_IRON, color=IRON)
    cyl((0.0, 1.72, -HALF + d0 + 0.68), (0.0, 1.72, -HALF + d0 + 0.76),
        1.18, 1.12, sides=20, mat=MAT_IRON, color=IRON_DARK)
    # concentric rings and bolts
    for r in (0.72, 1.02, 1.34):
        cyl((0.0, 1.72, -HALF + d0 + 0.70),
            (0.0, 1.72, -HALF + d0 + 0.76), r + 0.035, r + 0.035,
            sides=20, mat=MAT_IRON, color=IRON_BLUE, cap_ends=False)
    for k in range(10):
        a = 2.0 * math.pi * k / 10.0
        box((0.13, 0.13, 0.10),
            (math.cos(a) * 1.25, 1.72 + math.sin(a) * 1.25,
             -HALF + d0 + 0.80), mat=MAT_IRON, color=IRON_DARK)
    # geared wheel
    cyl((0.0, 1.72, -HALF + d0 + 0.78), (0.0, 1.72, -HALF + d0 + 0.94),
        0.42, 0.42, sides=12, mat=MAT_IRON, color=IRON_BLUE)
    for k in range(8):
        a = 2.0 * math.pi * k / 8.0
        box((0.16, 0.20, 0.12),
            (math.cos(a) * 0.49, 1.72 + math.sin(a) * 0.49,
             -HALF + d0 + 0.86),
            rot=(0.0, 0.0, a), mat=MAT_IRON, color=IRON_DARK)
    for k in range(4):
        a = math.pi * 0.5 * k
        box((0.08, 0.62, 0.06),
            (math.cos(a) * 0.22, 1.72 + math.sin(a) * 0.22,
             -HALF + d0 + 0.97),
            rot=(0.0, 0.0, a), mat=MAT_IRON, color=IRON)
    # door jamb gussets and pressure pipes
    for s in (-1, 1):
        box((0.42, 3.7, 0.42), (s * 2.05, 1.80, -HALF + d0 + 0.16),
            bevel=0.03, mat=MAT_IRON, color=IRON_DARK)
        cyl((s * 2.55, 0.20, -HALF + d0 + 0.38),
            (s * 2.55, 3.85, -HALF + d0 + 0.38), 0.10, 0.10, sides=8,
            mat=MAT_IRON, color=IRON)
        for v in (0.65, 1.95, 3.25):
            cyl((s * 2.55, v, -HALF + d0 + 0.38),
                (s * 2.55, v, -HALF + d0 + 0.62), 0.15, 0.15, sides=8,
                mat=MAT_IRON, color=IRON_DARK)
    for s in (-1, 1):
        box((0.10, 1.20, 0.05), (s * 1.7, 0.35, -HALF + d0 + 0.96),
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.2)

    # side bulkheads
    for f in "EW":
        length = wall_length(f)
        wall_box(f, 0.0, 2.05, length - 0.4, 2.9, WALL_T, WALL_T + 0.05,
                 mat=MAT_IRON, color=IRON_DARK)
        for u in (-2.5, 0.0, 2.5):
            wall_box(f, u, 2.05, 0.12, 2.9, WALL_T, WALL_T + 0.13,
                     mat=MAT_IRON, color=IRON)
        for v in (0.72, 3.48):
            wall_box(f, 0.0, v, length - 0.3, 0.11, WALL_T, WALL_T + 0.13,
                     mat=MAT_IRON, color=IRON_BLUE)
    # floor plate seams
    for z in (-2.4, -0.8, 0.8, 2.4):
        box((7.9, 0.03, 0.10), (0.0, 0.015, z), mat=MAT_IRON,
            color=IRON_DARK)
    for (face, u) in (("S", -2.9), ("S", 2.9), ("E", 2.6), ("W", -2.6)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])
    ore_pile(-3.0, 2.7, n=4, seed=0.72, spread=0.5)
    ore_pile(3.0, 2.7, n=4, seed=0.28, spread=0.5)

    mark("light", 0.0, 1.72, -3.10)
    mark("monster_spawn", 0.0, 0.0, 2.40)
    mark("loot_spawn", 2.40, 0.0, 2.40)
    return "ash_cap_bulkhead", "S", H_STD + CEIL_T


def block_stair_chimney():
    """Double-height iron spiral stair chimney with a central flue."""
    H = H_TALL
    build_floor(color=ASH)
    wall_arch("N", height=H, mat=MAT_STONE, color=BASALT)
    wall_arch("S", height=H, mat=MAT_STONE, color=BASALT)
    wall_solid("E", height=H, mat=MAT_STONE, color=BASALT)
    wall_solid("W", height=H, mat=MAT_STONE, color=BASALT)
    ceiling_slab(H)

    # glowing central flue: emissive core inside an iron rib cage
    cyl((0.0, 0.02, 0.0), (0.0, 6.85, 0.0), 0.56, 0.56, sides=10,
        mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.7)
    for k in range(8):
        a = 2.0 * math.pi * k / 8.0
        x, z = math.cos(a) * 0.78, math.sin(a) * 0.78
        box((0.10, 6.85, 0.10), (x, 3.43, z), mat=MAT_IRON,
            color=IRON_DARK)
    for y in (0.30, 1.60, 3.10, 4.70, 6.20):
        cyl((0.0, y, 0.0), (0.0, y + 0.12, 0.0), 0.84, 0.84,
            sides=12, mat=MAT_IRON, color=IRON, cap_ends=False)
    cyl((0.0, 6.80, 0.0), (0.0, 7.00, 0.0), 0.62, 0.72, sides=10,
        mat=MAT_IRON, color=IRON_DARK)
    # flue grate at the base
    grate(0.0, 0.0, 1.25, 1.25, y=0.06, bars=5, along="z")

    # spiral stair around the flue (16 treads, ~540 degrees)
    for i in range(16):
        a = -math.pi * 0.5 + i * (math.pi * 1.5 / 15.0)
        y = 0.16 + i * 0.31
        x = math.cos(a) * 1.42
        z = math.sin(a) * 1.42
        box((0.92, 0.11, 0.48), (x, y, z), rot=(0.0, -a, 0.0),
            bevel=0.01, mat=MAT_IRON, color=IRON)
        # outer rail post
        ox, oz = math.cos(a) * 1.92, math.sin(a) * 1.92
        if i % 2 == 0:
            cyl((ox, y, oz), (ox, y + 0.92, oz), 0.045, 0.045, sides=4,
                mat=MAT_IRON, color=IRON_DARK)
        # tread bracket down to the flue cage
        bx, bz = math.cos(a) * 0.86, math.sin(a) * 0.86
        cyl((x, y - 0.02, z), (bx, y - 0.02, bz), 0.04, 0.04, sides=4,
            mat=MAT_IRON, color=IRON_DARK)

    # grating landings (half rings at two levels)
    for (y, a0, a1, count) in ((2.35, -0.15, math.pi * 0.95, 6),
                               (4.30, math.pi * 0.85, math.pi * 1.95, 6)):
        for i in range(count):
            a = a0 + (a1 - a0) * i / max(count - 1, 1)
            for (rr, sx) in ((1.28, 0.55), (1.90, 0.55)):
                box((0.62, 0.10, 0.95),
                    (math.cos(a) * rr, y, math.sin(a) * rr),
                    rot=(0.0, -a, 0.0), mat=MAT_IRON, color=IRON)
            cyl((math.cos(a) * 2.05, y, math.sin(a) * 2.05),
                (math.cos(a) * 2.05, y + 0.88,
                 math.sin(a) * 2.05), 0.04, 0.04, sides=4,
                mat=MAT_IRON, color=IRON_DARK)
        # flat landing ring segments
        ring_boxes(0.0, 0.0, y + 0.06, 1.95, 12, 0.42, 0.08, 0.95,
                   mat=MAT_IRON, color=IRON_DARK)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        chain((math.cos(a) * 1.85, H - 0.10, math.sin(a) * 1.85),
              (math.cos(a) * 1.85, 4.42, math.sin(a) * 1.85), r=0.025)

    # wall ribs and ember vents
    for f in "EW":
        m = wall_map(f)
        for u in (-2.6, 2.6):
            p0 = Vector(m(u, H - 0.42, WALL_T + 0.02))
            p1 = Vector((p0.x * 0.25, H - 0.05, p0.z * 0.25))
            arch_rib(p0, p1, rise=0.24, radius=0.05, mat=MAT_IRON)
        wall_box(f, 0.0, 3.70, wall_length(f) - 1.0, 0.07, WALL_T,
                 WALL_T + 0.04, mat=MAT_ORGANIC, color=EMBER,
                 emissive=1.0)
    for (face, u) in (("E", -2.9), ("W", 2.9), ("N", -2.8), ("S", 2.8)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.80, WALL_T)), INWARD[face])

    mark("light", 0.0, 1.50, 0.0)
    mark("monster_spawn", 0.0, 0.0, 2.85)
    mark("loot_spawn", 1.55, 4.38, 0.20)
    return "ash_stair_chimney", "NS", H + CEIL_T


def block_bridge_magma():
    """Iron truss bridge over a glowing ember chasm with hanging chains."""
    pit = 2.40
    floor_rect(-HALF, HALF, -HALF, -3.05, color=ASH)
    floor_rect(-HALF, HALF, 3.05, HALF, color=ASH)
    floor_rect(-HALF, -3.35, -3.05, 3.05, color=ASH)
    floor_rect(3.35, HALF, -3.05, 3.05, color=ASH)
    # chasm shell
    for (sx, sz, px, pz) in ((6.7, 0.12, 0.0, -3.05), (6.7, 0.12, 0.0, 3.05),
                             (0.12, 6.1, -3.35, 0.0), (0.12, 6.1, 3.35, 0.0)):
        box((sx, pit, sz), (px, -pit * 0.5, pz), mat=MAT_STONE,
            color=OBSIDIAN)
    box((6.55, 0.06, 5.95), (0.0, -pit + 0.03, 0.0), mat=MAT_ORGANIC,
        color=MOLTEN, emissive=2.1, uv_scale=0.9)
    for (x, z, sx, sz, e) in ((-1.6, 1.2, 1.4, 0.8, 1.4),
                              (1.8, -1.5, 1.1, 0.9, 1.2),
                              (0.3, 2.0, 0.8, 0.5, 1.0)):
        box((sx, 0.18, sz), (x, -pit + 0.14, z), rot=(0.0, 0.25, 0.0),
            mat=MAT_STONE, color=OBSIDIAN)
        box((sx * 0.7, 0.04, sz * 0.7), (x, -pit + 0.24, z),
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=e)
    # glowing crack seams in the chasm walls
    for x in (-2.6, 0.0, 2.6):
        box((0.08, 1.7, 0.06), (x, -1.15, -3.04), mat=MAT_ORGANIC,
            color=EMBER, emissive=1.3)
        box((0.08, 1.7, 0.06), (x, -1.15, 3.04), mat=MAT_ORGANIC,
            color=EMBER, emissive=1.3)

    # bridge deck and side trusses
    box((1.80, 0.16, 8.35), (0.0, -0.08, 0.0), bevel=0.02,
        mat=MAT_IRON, color=IRON)
    for z in (-3.8, -2.8, -1.8, -0.8, 0.2, 1.2, 2.2, 3.2, 3.9):
        box((1.95, 0.10, 0.15), (0.0, 0.01, z), mat=MAT_IRON,
            color=IRON_BLUE)
    for sx in (-0.95, 0.95):
        box((0.15, 0.30, 8.35), (sx, -0.20, 0.0), mat=MAT_IRON,
            color=IRON_DARK)
        box((0.10, 0.10, 8.20), (sx, 0.92, 0.0), mat=MAT_IRON,
            color=IRON_DARK)
        for z in (-3.9, -3.2, -2.5, -1.8, -1.1, -0.4, 0.3, 1.0, 1.7, 2.4,
                  3.1, 3.8):
            box((0.06, 0.86, 0.06), (sx, 0.48, z), mat=MAT_IRON,
                color=IRON)
        # diagonal under-truss rods
        for z in (-3.6, -2.4, -1.2, 0.0, 1.2, 2.4):
            cyl((sx, -0.30, z), (sx, 0.86, z + 0.9), 0.035, 0.035,
                sides=4, mat=MAT_IRON, color=IRON_BLUE)
            cyl((sx, -0.30, z + 0.9), (sx, 0.86, z), 0.035, 0.035,
                sides=4, mat=MAT_IRON, color=IRON_BLUE)

    # hanging chains into the chasm and from the ceiling
    for z in (-2.9, -1.7, -0.5, 0.7, 1.9, 3.1):
        chain((-0.62, H_STD - 0.10, z), (-0.62, 1.15, z), r=0.028)
        chain((0.62, H_STD - 0.10, z), (0.62, 1.15, z), r=0.028)
        cyl((-0.62, 1.02, z), (-0.62, 1.16, z), 0.13, 0.08, sides=6,
            mat=MAT_IRON, color=IRON_DARK)
        cyl((0.62, 1.02, z), (0.62, 1.16, z), 0.13, 0.08, sides=6,
            mat=MAT_IRON, color=IRON_DARK)
    for (sx, sz, length) in ((-2.8, -2.2, 1.4), (2.8, -1.0, 1.9),
                             (-2.5, 1.4, 1.1), (2.4, 2.3, 1.6)):
        chain((sx, H_STD - 0.10, sz), (sx, H_STD - 0.10 - length, sz),
              r=0.03)

    wall_arch("N", mat=MAT_STONE, color=BASALT)
    wall_arch("S", mat=MAT_STONE, color=BASALT)
    for f in "EW":
        wall_solid(f, mat=MAT_STONE, color=BASALT)
        for u in (-2.1, 0.0, 2.1):
            wall_box(f, u, 1.80, 0.60, 2.7, WALL_T, WALL_T + 0.04,
                     mat=MAT_IRON, color=IRON_DARK)
            wall_box(f, u, 1.80, 0.07, 2.5, WALL_T + 0.04,
                     WALL_T + 0.08, mat=MAT_ORGANIC, color=EMBER,
                     emissive=1.15)
        m = wall_map(f)
        for u in (-2.9, 2.9):
            sconce(Vector(m(u, 2.55, WALL_T)), INWARD[f])
    ceiling_slab(H_STD)
    for z in (-2.2, 0.0, 2.2):
        arch_rib(Vector((-3.2, 3.92, z)), Vector((3.2, 3.92, z)),
                 rise=0.25, radius=0.055, mat=MAT_IRON, steps=10)

    mark("light", 0.0, -1.60, 0.0)
    mark("monster_spawn", 0.0, 0.0, -2.30)
    mark("loot_spawn", 0.0, 0.0, 2.65)
    return "ash_bridge_magma", "NS", H_STD + CEIL_T


def block_vault_reliquary():
    """Dead-end Ash Vault reliquary with a gilded iron cage and pedestal."""
    build_floor(color=ASH)
    wall_arch("S", mat=MAT_STONE, color=BASALT)
    wall_solid("N", mat=MAT_STONE, color=BASALT)
    wall_solid("E", mat=MAT_STONE, color=BASALT)
    wall_solid("W", mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.54)

    # raised octagonal dais
    cyl((0.0, 0.02, -2.30), (0.0, 0.14, -2.30), 1.80, 1.72, sides=16,
        mat=MAT_STONE, color=OBSIDIAN)
    cyl((0.0, 0.14, -2.30), (0.0, 0.24, -2.30), 1.50, 1.42, sides=16,
        mat=MAT_STONE, color=OBSIDIAN)
    # pedestal
    box((1.05, 0.75, 1.05), (0.0, 0.62, -3.02), bevel=0.04,
        mat=MAT_STONE, color=OBSIDIAN)
    box((1.25, 0.12, 1.25), (0.0, 1.02, -3.02), bevel=0.02,
        mat=MAT_IRON, color=GOLD)
    # relic: ember shard in an iron claw
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        cyl((math.cos(a) * 0.18, 1.06, -3.02 + math.sin(a) * 0.18),
            (math.cos(a) * 0.34, 1.55, -3.02 + math.sin(a) * 0.34),
            0.035, 0.012, sides=4, mat=MAT_IRON, color=GOLD)
    cyl((0.0, 1.10, -3.02), (0.0, 1.50, -3.02), 0.10, 0.26, sides=6,
        mat=MAT_ORGANIC, color=EMBER, emissive=2.3)
    cyl((0.0, 1.50, -3.02), (0.0, 1.90, -3.02), 0.26, 0.02, sides=6,
        mat=MAT_ORGANIC, color=EMBER_HOT, emissive=2.5)

    # gilded iron cage, door gap facing south
    R = 1.28
    H_CAGE = 2.55
    base_y = 0.24
    bars = 12
    for k in range(bars):
        a = 2.0 * math.pi * k / bars
        if abs(abs(a - math.pi * 0.5)) < 0.20:
            continue  # south door gap
        x = math.cos(a) * R
        z = math.sin(a) * R
        cyl((x, base_y, -2.30 + z), (x, base_y + H_CAGE, -2.30 + z),
            0.035, 0.035, sides=5, mat=MAT_IRON, color=GOLD)
        if k % 2 == 0:
            cyl((x, base_y + 0.05, -2.30 + z),
                (x, base_y + H_CAGE - 0.05, -2.30 + z), 0.062, 0.062,
                sides=4, mat=MAT_IRON, color=IRON_DARK, cap_ends=False)
    for y in (base_y, base_y + 1.20, base_y + H_CAGE - 0.10):
        cyl((0.0, y, -2.30), (0.0, y + 0.10, -2.30), R, R, sides=12,
            mat=MAT_IRON, color=GOLD, cap_ends=False)
    # cage crown and chains
    cyl((0.0, base_y + H_CAGE - 0.02, -2.30),
        (0.0, base_y + H_CAGE + 0.34, -2.30), R, 0.18, sides=8,
        mat=MAT_IRON, color=GOLD)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        chain((math.cos(a) * 0.18, base_y + H_CAGE + 0.18,
               -2.30 + math.sin(a) * 0.18),
              (math.cos(a) * 0.75, 4.05, -2.30 + math.sin(a) * 0.75),
              r=0.022)

    # flanking iron obelisks with ember tips
    for (x, z) in ((-2.65, -2.55), (2.65, -2.55)):
        cyl((x, 0.24, z), (x, 3.05, z), 0.18, 0.05, sides=4,
            mat=MAT_IRON, color=IRON_DARK)
        box((0.42, 0.14, 0.42), (x, 0.21, z), mat=MAT_IRON,
            color=IRON)
        cyl((x, 2.55, z), (x, 2.68, z), 0.12, 0.12, sides=4,
            mat=MAT_ORGANIC, color=EMBER, emissive=1.8)
    # aisle candles
    for (x, z) in ((-3.25, 0.45), (3.25, 0.45)):
        cyl((x, 0.0, z), (x, 0.55, z), 0.10, 0.08, sides=6,
            mat=MAT_IRON, color=IRON_DARK)
        cyl((x, 0.55, z), (x, 0.78, z), 0.07, 0.055, sides=6,
            mat=MAT_STONE, color=BONE)
        flame(EMBER, (x, 0.88, z), 0.12, 0.22)
    for (face, u) in (("E", -2.9), ("W", 2.9), ("N", -3.2), ("N", 3.2)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])

    mark("light", 0.0, 1.55, -3.02)
    mark("monster_spawn", 0.0, 0.0, 2.50)
    mark("loot_spawn", 0.0, 0.30, -3.02)
    return "ash_vault_reliquary", "S", H_STD + CEIL_T


def block_archive_corner():
    """Basalt tablet and iron scroll-rack corner chamber with a brazier."""
    build_floor(color=ASH)
    wall_arch("N", mat=MAT_STONE, color=BASALT)
    wall_arch("E", mat=MAT_STONE, color=BASALT)
    wall_solid("S", mat=MAT_STONE, color=BASALT)
    wall_solid("W", mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.54)

    # basalt tablet angled across the south-west corner
    box((2.55, 2.85, 0.30), (-2.35, 1.55, 2.35), rot=(0.0, 0.785, 0.0),
        bevel=0.04, mat=MAT_STONE, color=OBSIDIAN)
    box((2.80, 0.18, 0.48), (-2.35, 3.00, 2.35), rot=(0.0, 0.785, 0.0),
        mat=MAT_IRON, color=IRON_DARK)
    box((2.80, 0.18, 0.48), (-2.35, 0.12, 2.35), rot=(0.0, 0.785, 0.0),
        mat=MAT_IRON, color=IRON_DARK)
    # glowing engraved rune rows on the tablet
    for i in range(6):
        y = 0.55 + i * 0.38
        w = 1.65 - (i % 3) * 0.18
        box((w, 0.05, 0.035), (-2.35, y, 2.35), rot=(0.0, 0.785, 0.0),
            mat=MAT_ORGANIC, color=EMBER, emissive=1.25)
    for i in range(3):
        box((1.9, 1.85, 0.035), (-2.35, 1.55, 2.35),
            rot=(0.0, 0.785, 0.0), mat=MAT_STONE, color=BASALT,
            emissive=0.0)

    # iron scroll racks along the walls
    for (face, cu, span) in (("S", -0.55, 3.0), ("W", 1.10, 3.0)):
        m = wall_map(face)
        inward = INWARD[face]
        for v in (0.55, 1.40, 2.25):
            wall_box(face, cu, v, span, 0.10, WALL_T, WALL_T + 0.44,
                     mat=MAT_IRON, color=IRON_DARK)
        for s in (-1, 1):
            wall_box(face, cu + s * span * 0.5, 1.40, 0.12, 2.6, WALL_T,
                     WALL_T + 0.50, mat=MAT_IRON, color=IRON)
        rng = _Rng(0.37 if face == "S" else 0.81)
        for row, v in enumerate((0.72, 1.57, 2.42)):
            for i in range(4):
                u = cu - span * 0.36 + i * span * 0.24
                base = Vector(m(u, v, WALL_T + 0.42))
                r = 0.10 + rng() * 0.04
                cyl(base - inward * 0.05, base + inward * 0.18, r, r,
                    sides=6, mat=MAT_STONE, color=BONE)
                cyl(base + inward * 0.18, base + inward * 0.24, r, r,
                    sides=6, mat=MAT_ORGANIC, color=EMBER_DEEP,
                    emissive=0.7 if row == 1 else 0.0)

    # reading table and brazier in the open half
    box((2.3, 0.16, 1.25), (1.55, 0.78, 0.55), bevel=0.02,
        mat=MAT_IRON, color=IRON)
    for s in (-1, 1):
        for t in (-1, 1):
            box((0.12, 0.72, 0.12), (1.55 + s * 0.95, 0.36,
                                     0.55 + t * 0.48),
                mat=MAT_IRON, color=IRON_DARK)
    for i in range(3):
        box((0.45, 0.05, 0.32), (1.10 + i * 0.42, 0.88, 0.48),
            rot=(0.0, 0.1 * i, 0.05), mat=MAT_STONE, color=BONE)
    brazier(2.85, 2.70, scale=0.55)
    # stacked tablets
    for i in range(3):
        box((1.0 - i * 0.1, 0.10, 0.55), (2.75, 0.10 + i * 0.11, -2.70),
            rot=(0.0, 0.18 * i, 0.0), mat=MAT_STONE, color=OBSIDIAN)

    for (face, u) in (("N", -2.9), ("N", 2.9), ("E", -2.9), ("E", 2.9)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])

    mark("light", 2.85, 2.00, 2.70)
    mark("monster_spawn", 1.55, 0.0, -1.90)
    mark("loot_spawn", -2.35, 0.60, 2.35)
    return "ash_archive_corner", "NE", H_STD + CEIL_T


def block_rotunda_core():
    """Domed octagonal iron-and-obsidian reactor rotunda with ember ring."""
    H = H_TALL
    build_floor(color=ASH)
    for f in "NSEW":
        wall_arch(f, height=H, mat=MAT_STONE, color=BASALT)
    corner_piers(H, size=0.50)
    # octagonal dome shell + corner infill at the wall head
    dome_octagon(4.20, H, 7.58, rings=4, segments=8,
                 mat=MAT_STONE, color=OBSIDIAN)
    corners = [(-HALF, -HALF), (HALF, -HALF), (HALF, HALF), (-HALF, HALF)]
    for ci, (cx, cz) in enumerate(corners):
        # each corner gap is the quad corner -> rim -> mid-rim -> rim
        a0 = math.pi + ci * math.pi * 0.5
        p_corner = (cx, H + 0.01, cz)
        p_a = (math.cos(a0) * 4.20, H + 0.01, math.sin(a0) * 4.20)
        p_b = (math.cos(a0 + math.pi * 0.25) * 4.20, H + 0.01,
               math.sin(a0 + math.pi * 0.25) * 4.20)
        p_c = (math.cos(a0 + math.pi * 0.5) * 4.20, H + 0.01,
               math.sin(a0 + math.pi * 0.5) * 4.20)
        plane([p_corner, p_a, p_b], mat=MAT_STONE, color=OBSIDIAN)
        plane([p_corner, p_b, p_c], mat=MAT_STONE, color=OBSIDIAN)
    # dome ribs
    for k in range(8):
        a = 2.0 * math.pi * k / 8.0
        pts = []
        for i in range(5):
            t = i / 4.0
            r = 4.10 * math.cos(t * math.pi * 0.5)
            y = H + 0.02 + (7.55 - H) * math.sin(t * math.pi * 0.5)
            pts.append(Vector((math.cos(a) * r, y, math.sin(a) * r)))
        for i in range(len(pts) - 1):
            cyl(pts[i], pts[i + 1], 0.065, 0.055, sides=4,
                mat=MAT_IRON, color=IRON_DARK)
    boss(0.0, 7.54, 0.0, 0.30)

    # eight buttresses (offset from the cardinal sockets)
    for k in range(8):
        a = math.pi * 0.125 + math.pi * 0.25 * k
        x = math.cos(a) * 2.85
        z = math.sin(a) * 2.85
        box((0.78, 0.28, 0.78), (x, 0.14, z), bevel=0.03,
            mat=MAT_IRON, color=IRON_DARK)
        cyl((x, 0.28, z), (x, 5.60, z), 0.27, 0.16, sides=6,
            mat=MAT_STONE, color=OBSIDIAN)
        for y in (1.10, 2.45, 3.80, 5.10):
            cyl((x, y, z), (x, y + 0.10, z), 0.31, 0.31, sides=6,
                mat=MAT_IRON, color=IRON)
        box((0.56, 0.18, 0.56), (x, 5.68, z), bevel=0.02,
            mat=MAT_IRON, color=IRON)
        # inward arch rib toward the dome oculus
        arch_rib(Vector((x, 5.55, z)),
                 Vector((0.0, 7.10, 0.0)), rise=0.24,
                 radius=0.045, mat=MAT_IRON, steps=8)

    # central reactor: ember ring channel and core column
    ring_boxes(0.0, 0.0, 0.055, 1.78, 16, 0.26, 0.08, 0.72,
               mat=MAT_IRON, color=IRON_DARK)
    ring_boxes(0.0, 0.0, 0.025, 1.62, 16, 0.30, 0.04, 0.66,
               mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.5)
    cyl((0.0, 0.02, 0.0), (0.0, 0.42, 0.0), 0.72, 0.56, sides=10,
        mat=MAT_IRON, color=IRON)
    cyl((0.0, 0.42, 0.0), (0.0, 3.20, 0.0), 0.34, 0.26, sides=8,
        mat=MAT_IRON, color=IRON_DARK)
    for y in (0.95, 1.65, 2.35, 3.05):
        cyl((0.0, y, 0.0), (0.0, y + 0.16, 0.0), 0.44, 0.44, sides=8,
            mat=MAT_ORGANIC, color=EMBER, emissive=1.8)
    ico((0.0, 3.42, 0.0), 0.36, subdiv=1, mat=MAT_ORGANIC,
        color=EMBER_HOT, emissive=2.4)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        cyl((math.cos(a) * 0.30, 2.85, math.sin(a) * 0.30),
            (math.cos(a) * 1.30, 1.00, math.sin(a) * 1.30),
            0.05, 0.035, sides=4, mat=MAT_IRON, color=IRON)
    # floor raceways
    for k in range(4):
        a = math.pi * 0.5 * k
        box((3.0, 0.03, 0.10), (math.cos(a) * 2.35, 0.015,
                                math.sin(a) * 2.35),
            rot=(0.0, -a, 0.0), mat=MAT_ORGANIC, color=EMBER,
            emissive=1.1)
    for k in range(8):
        a = math.pi * 0.125 + math.pi * 0.25 * k
        x, z = math.cos(a) * 3.45, math.sin(a) * 3.45
        cyl((x, 0.02, z), (x, 0.55, z), 0.12, 0.08, sides=6,
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.4)
        ico((x, 0.62, z), 0.075, subdiv=1, mat=MAT_ORGANIC,
            color=EMBER, emissive=1.6)

    for f in "NSEW":
        m = wall_map(f)
        for u in (-2.9, 2.9):
            sconce(Vector(m(u, 2.70, WALL_T)), INWARD[f])
    mark("light", 0.0, 3.50, 0.0)
    mark("monster_spawn", 0.0, 0.0, 2.95)
    mark("loot_spawn", 2.95, 0.0, 0.0)
    return "ash_rotunda_core", "NSEW", H + CEIL_T


def block_cage_t():
    """T-junction hanging-cage hall with iron cells and floor grates."""
    holes = [(-3.40, -1.70, 1.00, 2.70), (1.70, 3.40, 1.00, 2.70)]
    floor_with_holes(holes, color=ASH)
    for f in "NEW":
        wall_arch(f, mat=MAT_STONE, color=BASALT)
    wall_niche_layer("S", [(-2.35, 0.62, 0.95), (0.0, 0.62, 0.95),
                           (2.35, 0.62, 0.95)], plate_t=0.12,
                     trim_color=IRON)
    ceiling_slab(H_STD)
    corner_piers(H_STD, size=0.54)

    # barred cell alcoves in the south wall
    for cu in (-2.35, 0.0, 2.35):
        for i in range(5):
            u = cu - 0.54 + i * 0.27
            cyl((u, 0.10, HALF - WALL_T - 0.03),
                (u, 2.55, HALF - WALL_T - 0.03), 0.032, 0.032, sides=4,
                mat=MAT_IRON, color=IRON_DARK)
        for v in (0.35, 1.30, 2.35):
            box((1.32, 0.07, 0.07), (cu, v, HALF - WALL_T - 0.03),
                mat=MAT_IRON, color=IRON)
        chain((cu - 0.35, 2.45, HALF - WALL_T - 0.15),
              (cu - 0.35, 1.65, HALF - WALL_T - 0.15), r=0.02)

    # suspended cages
    cage(0.0, 0.0, 2.05, r=0.95, h=1.80, bars=8, glow_floor=True)
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        chain((math.cos(a) * 0.80, 4.45, math.sin(a) * 0.80),
              (math.cos(a) * 0.80, 3.85, math.sin(a) * 0.80), r=0.024)
    for (x, z, y, r, h) in ((-2.70, -2.55, 2.55, 0.60, 1.15),
                             (2.70, -2.55, 2.75, 0.60, 1.15)):
        cage(x, z, y, r=r, h=h, bars=7, glow_floor=False)
        chain((x, 4.45, z), (x, y + h, z), r=0.025)
        for k in range(3):
            a = math.pi * 2.0 * k / 3.0
            chain((x + math.cos(a) * 0.45, y + h, z + math.sin(a) * 0.45),
                  (x + math.cos(a) * 0.42, 4.40,
                   z + math.sin(a) * 0.42), r=0.018)

    # recessed floor grates in the side quadrants
    for (cx, cz) in ((-2.55, 1.85), (2.55, 1.85)):
        # shallow pit under each grate
        floor_patch = (cx - 0.85, cx + 0.85, cz - 0.85, cz + 0.85)
        pit_liner(floor_patch[0], floor_patch[1], floor_patch[2],
                  floor_patch[3], 0.28, wall=0.07,
                  bottom_color=EMBER_DEEP, bottom_emissive=1.4)
        grate(cx, cz, 1.55, 1.55, y=0.015, bars=5, along="x")
        for s in (-1, 1):
            box((0.12, 0.06, 1.75), (cx + s * 0.85, 0.03, cz),
                mat=MAT_IRON, color=IRON_DARK)

    # overhead cage chains and cross beams
    for x in (-2.9, 0.0, 2.9):
        box((0.12, 0.12, 8.2), (x, 3.95, 0.0), mat=MAT_IRON,
            color=IRON_DARK)
    for z in (-2.4, 0.0, 2.4):
        box((8.2, 0.12, 0.12), (0.0, 4.02, z), mat=MAT_IRON,
            color=IRON)
    for (x, z) in ((-3.2, 3.2), (3.2, -3.2)):
        brazier(x, z, scale=0.40)
    for (face, u) in (("N", -2.8), ("N", 2.8), ("E", -2.6), ("W", 2.6)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])

    mark("light", 0.0, 2.55, 0.0)
    mark("monster_spawn", 0.0, 0.0, -2.55)
    mark("loot_spawn", -2.55, 0.0, 1.85)
    return "ash_cage_t", "NEW", H_STD + CEIL_T


def block_conduit_cross():
    """4-way glowing slag-conduit junction with riveted walkways."""
    # cross-shaped walkway: central hub plus four arms; corner quadrants are
    # open slag wells at -0.9 m.
    floor_rect(-1.20, 1.20, -1.20, 1.20, color=ASH)
    floor_rect(-0.80, 0.80, -HALF, -1.20, color=ASH)
    floor_rect(-0.80, 0.80, 1.20, HALF, color=ASH)
    floor_rect(-HALF, -1.20, -0.80, 0.80, color=ASH)
    floor_rect(1.20, HALF, -0.80, 0.80, color=ASH)
    quadrants = [(1.20, HALF, 1.20, HALF), (1.20, HALF, -HALF, -1.20),
                 (-HALF, -1.20, 1.20, HALF), (-HALF, -1.20, -HALF, -1.20)]
    for (x0, x1, z0, z1) in quadrants:
        pit_liner(x0, x1, z0, z1, 0.90, wall=0.10,
                  bottom_color=EMBER_DEEP, bottom_emissive=1.8)
        # slag conduit pipes crossing the well
        cx, cz = (x0 + x1) * 0.5, (z0 + z1) * 0.5
        cyl((x0 + 0.2, -0.48, cz), (x1 - 0.2, -0.48, cz), 0.16, 0.16,
            sides=8, mat=MAT_IRON, color=IRON_DARK)
        cyl((x0 + 0.2, -0.48, cz), (x1 - 0.2, -0.48, cz), 0.09, 0.09,
            sides=8, mat=MAT_ORGANIC, color=EMBER, emissive=1.2)
        box((0.50, 0.05, 0.10), (cx, -0.20, cz), mat=MAT_ORGANIC,
            color=MOLTEN, emissive=1.6)

    # riveted steel edging along all walkway arms
    edges = [(-0.86, -HALF, 0.86, -1.20), (-0.86, 1.20, 0.86, HALF),
             (-HALF, -0.86, -1.20, 0.86), (1.20, -0.86, HALF, 0.86)]
    for (x0, z0, x1, z1) in edges:
        if abs(x1 - x0) > abs(z1 - z0):
            box((x1 - x0, 0.10, 0.14), ((x0 + x1) * 0.5, 0.05,
                                         z0 + 0.07),
                mat=MAT_IRON, color=IRON)
            box((x1 - x0, 0.10, 0.14), ((x0 + x1) * 0.5, 0.05,
                                         z1 - 0.07),
                mat=MAT_IRON, color=IRON)
        else:
            box((0.14, 0.10, z1 - z0), (x0 + 0.07, 0.05,
                                         (z0 + z1) * 0.5),
                mat=MAT_IRON, color=IRON)
            box((0.14, 0.10, z1 - z0), (x1 - 0.07, 0.05,
                                         (z0 + z1) * 0.5),
                mat=MAT_IRON, color=IRON)
    # hub ring and central slag well
    ring_boxes(0.0, 0.0, 0.05, 0.92, 12, 0.22, 0.10, 0.50,
               mat=MAT_IRON, color=IRON)
    ring_boxes(0.0, 0.0, 0.02, 0.78, 12, 0.28, 0.05, 0.42,
               mat=MAT_ORGANIC, color=EMBER, emissive=1.5)
    cyl((0.0, 0.02, 0.0), (0.0, 0.12, 0.0), 0.55, 0.45, sides=10,
        mat=MAT_ORGANIC, color=MOLTEN, emissive=1.9)
    # four conduit risers climbing from the hub
    for k in range(4):
        a = math.pi * 0.5 * k + math.pi * 0.25
        x, z = math.cos(a) * 2.45, math.sin(a) * 2.45
        cyl((0.0, 0.10, 0.0), (x, 0.10, z), 0.12, 0.12, sides=6,
            mat=MAT_IRON, color=IRON_DARK)
        cyl((x, 0.10, z), (x, 3.25, z), 0.14, 0.10, sides=6,
            mat=MAT_IRON, color=IRON)
        cyl((x, 2.10, z), (x, 2.22, z), 0.17, 0.17, sides=6,
            mat=MAT_ORGANIC, color=EMBER, emissive=1.3)

    for f in "NSEW":
        wall_arch(f, mat=MAT_STONE, color=BASALT)
    ceiling_slab(H_STD)
    for (face, u) in (("N", -2.8), ("S", 2.8), ("E", -2.8), ("W", 2.8)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.55, WALL_T)), INWARD[face])
    for z in (-2.2, 0.0, 2.2):
        arch_rib(Vector((-3.15, 3.92, z)), Vector((3.15, 3.92, z)),
                 rise=0.22, radius=0.05, mat=MAT_IRON, steps=9)
    for x in (-2.2, 0.0, 2.2):
        arch_rib(Vector((x, 3.90, -3.15)), Vector((x, 3.90, 3.15)),
                 rise=0.20, radius=0.05, mat=MAT_IRON, steps=9)

    mark("light", 0.0, 0.80, 0.0)
    mark("monster_spawn", 0.0, 0.0, 2.85)
    mark("loot_spawn", 2.85, 0.0, 0.0)
    return "ash_conduit_cross", "NSEW", H_STD + CEIL_T


def block_boss_warden():
    """Grand double-height Ash Warden throne sanctum."""
    H = H_TALL
    build_floor(color=ASH)
    wall_arch("S", height=H, mat=MAT_STONE, color=BASALT)
    for f in "NEW":
        wall_solid(f, height=H, mat=MAT_STONE, color=BASALT)
    ceiling_slab(H)

    # obsidian dais and steps
    steps_to(0.0, 0.0, -1.20, 0.0, 0.82, -2.95, steps=4, width=6.4,
             mat=MAT_STONE, color=OBSIDIAN)
    box((6.60, 0.22, 1.50), (0.0, 0.93, -3.25), bevel=0.03,
        mat=MAT_STONE, color=OBSIDIAN)
    box((6.95, 0.12, 1.60), (0.0, 1.06, -3.22), bevel=0.02,
        mat=MAT_IRON, color=IRON_DARK)
    # throne
    box((1.75, 0.55, 1.20), (0.0, 1.42, -3.00), bevel=0.04,
        mat=MAT_STONE, color=OBSIDIAN)
    box((1.60, 2.85, 0.30), (0.0, 2.75, -3.50), bevel=0.04,
        mat=MAT_STONE, color=OBSIDIAN)
    for s in (-1, 1):
        box((0.34, 1.35, 0.75), (s * 1.02, 1.88, -3.25), bevel=0.03,
            mat=MAT_STONE, color=OBSIDIAN)
        cyl((s * 0.92, 1.25, -2.55), (s * 0.72, 1.25, -2.20),
            0.09, 0.09, sides=6, mat=MAT_IRON, color=GOLD)
    # throne ember core and crown spikes
    cyl((0.0, 2.05, -3.45), (0.0, 3.35, -3.45), 0.30, 0.08, sides=8,
        mat=MAT_ORGANIC, color=EMBER, emissive=2.2)
    for i in range(5):
        x = -0.80 + i * 0.40
        cyl((x, 4.18, -3.50), (x * 0.55, 5.35, -3.50),
            0.07, 0.02, sides=4, mat=MAT_IRON, color=IRON_DARK)
    # banner panels flanking the throne
    for s in (-1, 1):
        box((1.45, 2.55, 0.06), (s * 2.60, 3.10, -3.60),
            mat=MAT_IRON, color=IRON_DARK)
        box((1.05, 2.05, 0.04), (s * 2.60, 2.95, -3.52),
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.15)
        cyl((s * 2.60, 4.42, -3.54), (s * 2.60, 4.58, -3.54),
            0.10, 0.10, sides=6, mat=MAT_IRON, color=IRON)

    # towering iron pillars
    for (x, z) in ((-2.35, -2.15), (2.35, -2.15),
                   (-2.35, 0.95), (2.35, 0.95)):
        iron_column(x, z, height=6.25, r=0.32, sides=10)
        # ember band at the capital
        cyl((x, 5.75, z), (x, 5.93, z), 0.40, 0.40, sides=10,
            mat=MAT_ORGANIC, color=EMBER, emissive=1.5)
    for z in (-2.15, 0.95):
        arch_rib(Vector((-2.35, 5.95, z)), Vector((2.35, 5.95, z)),
                 rise=0.38, radius=0.07, mat=MAT_IRON, steps=12)
        box((5.2, 0.14, 0.20), (0.0, 6.45, z), mat=MAT_IRON,
            color=IRON_DARK)
    for x in (-2.35, 2.35):
        box((0.20, 0.14, 4.6), (x, 6.45, -0.6), mat=MAT_IRON,
            color=IRON_DARK)
    boss(0.0, H - 0.02, -0.60, 0.40)

    # blazing braziers
    for (x, z) in ((-3.10, 2.55), (3.10, 2.55),
                   (-3.10, -1.10), (3.10, -1.10)):
        brazier(x, z, scale=0.72)
    # chains and censers over the aisle
    for (x, z) in ((-1.55, 1.55), (1.55, 1.55)):
        chain((x, H - 0.10, z), (x, 3.22, z), r=0.028)
        cyl((x, 3.05, z), (x, 3.22, z), 0.22, 0.14, sides=8,
            mat=MAT_IRON, color=IRON)
        cyl((x, 2.96, z), (x, 3.07, z), 0.16, 0.16, sides=8,
            mat=MAT_ORGANIC, color=EMBER_DEEP, emissive=1.6)
    # wall vents and ember panels
    for f in "NEW":
        wall_box(f, 0.0, 3.55, wall_length(f) - 1.2, 0.07, WALL_T,
                 WALL_T + 0.04, mat=MAT_ORGANIC, color=EMBER,
                 emissive=1.0)
    for (face, u) in (("S", -2.9), ("S", 2.9), ("E", 0.0), ("W", 0.0),
                      ("N", -3.2), ("N", 3.2)):
        m = wall_map(face)
        sconce(Vector(m(u, 2.60, WALL_T)), INWARD[face])

    mark("light", 0.0, 3.45, -3.70)
    mark("monster_spawn", 0.0, 0.95, -2.20)
    mark("loot_spawn", -2.35, 0.0, 2.70)
    return "ash_boss_warden", "S", H + CEIL_T


BUILDERS = [
    block_cross_foundry,
    block_straight_grate,
    block_corner_forge,
    block_t_smelter,
    block_nave_bell,
    block_shrine_ember,
    block_armory_deadend,
    block_cap_bulkhead,
    block_stair_chimney,
    block_bridge_magma,
    block_vault_reliquary,
    block_archive_corner,
    block_rotunda_core,
    block_cage_t,
    block_conduit_cross,
    block_boss_warden,
]

EXPECTED = {
    "ash_cross_foundry": "NSEW",
    "ash_straight_grate": "NS",
    "ash_corner_forge": "NE",
    "ash_t_smelter": "NEW",
    "ash_nave_bell": "NSW",
    "ash_shrine_ember": "S",
    "ash_armory_deadend": "S",
    "ash_cap_bulkhead": "S",
    "ash_stair_chimney": "NS",
    "ash_bridge_magma": "NS",
    "ash_vault_reliquary": "S",
    "ash_archive_corner": "NE",
    "ash_rotunda_core": "NSEW",
    "ash_cage_t": "NEW",
    "ash_conduit_cross": "NSEW",
    "ash_boss_warden": "S",
}


# ------------------------------------------------------------------ export

def _loop_normals(me):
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
                       round(col[0], 4), round(col[1], 4),
                       round(col[2], 4))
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
    print("  exported %-26s %5d verts %5d tris" %
          (os.path.basename(out_path), vcount, icount // 3))
    return out_path, vcount, icount // 3, verts, indices


def verify_block(slug, path, verts, indices, sockets):
    """Independent-in-spirit read-back: container, bounds, tris, sockets."""
    from mathutils.bvhtree import BVHTree

    with open(path, "rb") as f:
        raw = f.read()
    magic, ver, vcount, icount = struct.unpack("<4sIII", raw[:16])
    assert magic == b"VMSH", "%s: bad magic %r" % (slug, magic)
    assert ver == 1, "%s: bad version %d" % (slug, ver)
    assert icount % 3 == 0, "%s: index count not a multiple of 3" % slug
    expect = 16 + vcount * 16 * 4 + icount * 4
    assert len(raw) == expect, "%s: size %d != %d" % (slug, len(raw),
                                                       expect)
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

    assert -4.20 <= minx + 1e-5 and maxx <= 4.20 + 1e-5, \
        "%s: X bounds %.4f..%.4f" % (slug, minx, maxx)
    assert -4.20 <= minz + 1e-5 and maxz <= 4.20 + 1e-5, \
        "%s: Z bounds %.4f..%.4f" % (slug, minz, maxz)
    assert miny <= 0.0 and maxy > 2.9, "%s: no floor/ceiling" % slug

    # material ids must be in the webgpu3d.js set
    for i in range(0, len(verts), 16):
        mid = int(round(verts[i + 12]))
        assert 0 <= mid <= 16, "%s: invalid material id %r" % (slug, mid)

    polys = [tuple(indices[i:i + 3]) for i in range(0, len(indices), 3)]
    verts3 = [(verts[i], verts[i + 1], verts[i + 2])
              for i in range(0, len(verts), 16)]
    # degenerate triangle check
    degen = 0
    for (a, b, c) in polys:
        ax, ay, az = verts3[a]
        bx, by, bz = verts3[b]
        cx, cy, cz = verts3[c]
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx - ax, cy - ay, cz - az
        crx = uy * vz - uz * vy
        cry = uz * vx - ux * vz
        crz = ux * vy - uy * vx
        if crx * crx + cry * cry + crz * crz < 1e-16:
            degen += 1
    assert degen == 0, "%s: %d degenerate triangles" % (slug, degen)

    bvh = BVHTree.FromPolygons(verts3, polys, all_triangles=True)
    probes = {
        "N": (Vector((0.6, 2.2, -4.5)), Vector((0, 0, 1)),
              Vector((0.6, 2.2, -3.75))),
        "S": (Vector((0.6, 2.2, 4.5)), Vector((0, 0, -1)),
              Vector((0.6, 2.2, 3.75))),
        "E": (Vector((4.5, 2.2, 0.6)), Vector((-1, 0, 0)),
              Vector((3.75, 2.2, 0.6))),
        "W": (Vector((-4.5, 2.2, 0.6)), Vector((1, 0, 0)),
              Vector((-3.75, 2.2, 0.6))),
    }
    for face, (origin, direction, inside) in probes.items():
        hit = bvh.ray_cast(origin, direction, (inside - origin).length)
        open_side = face in sockets
        if open_side and hit[0] is not None:
            raise AssertionError("%s: %s socket blocked at %s" %
                                 (slug, face, hit[0]))
        if not open_side and hit[0] is None:
            raise AssertionError("%s: %s side not sealed" % (slug, face))

    for kind, p in MARKERS:
        assert -4.20 < p[0] < 4.20 and -4.20 < p[2] < 4.20, \
            "%s: marker %s outside footprint %r" % (slug, kind, p)
        assert -3.0 < p[1] < 9.0, \
            "%s: marker %s has bad height %r" % (slug, kind, p)

    assert maxy < 8.0, "%s: unexpected height %.2f" % (slug, maxy)
    return {
        "vcount": vcount, "tris": icount // 3,
        "min": (minx, miny, minz), "max": (maxx, maxy, maxz),
        "degen": degen,
    }


def write_tab(rows):
    lines = [
        "# Vaultfall modular dungeon block library -- Depth 3, The Ash Vault",
        "# generated by scripts/build_ash_vault_blocks.py",
        "# Biome: ash-vault; material=metal (#FF6040 ember light).",
        "# 1 Vaultfall cell = 2.8 m; every block is 3x3 cells "
        "(8.4 m x 8.4 m), walkway floor at Y = 0.",
        "# Sockets are centred cardinal archways 2.4 m wide x 3.0 m tall, "
        "cut flush through the boundary wall.",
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
    for builder in BUILDERS:
        reset_scene()
        slug, sockets, height = builder()
        assert sockets == EXPECTED[slug], \
            "%s: sockets %r != %r" % (slug, sockets, EXPECTED[slug])
        print("\n[%s] sockets=%s height=%.2f" % (slug, sockets, height))
        path, vcount, tris, verts, indices = export_block(slug)
        assert tris < 8000, "%s: %d tris exceeds budget" % (slug, tris)
        info = verify_block(slug, path, verts, indices, sockets)
        print("  verified v=%d tris=%d degen=%d X %.3f..%.3f Z %.3f..%.3f "
              "Y %.3f..%.3f" % (
                  info["vcount"], info["tris"], info["degen"],
                  info["min"][0], info["max"][0],
                  info["min"][2], info["max"][2],
                  info["min"][1], info["max"][1]))
        rows.append({
            "slug": slug, "sockets": sockets, "height": height - CEIL_T,
            "ceiling": height, "tris": tris, "markers": list(MARKERS),
        })
        if slug == "ash_rotunda_core":
            # the rotunda has no flat ceiling slab: report the dome apex
            rows[-1]["ceiling"] = 7.62

    write_tab(rows)
    print("\n%-26s %-6s %-7s %s" % ("block", "sock", "tris", "markers"))
    total = 0
    for r in rows:
        total += r["tris"]
        print("%-26s %-6s %-7d %d" % (
            r["slug"], r["sockets"], r["tris"], len(r["markers"])))
    print("total tris: %d" % total)

    try:
        bpy.ops.wm.quit_blender()
    except Exception:
        pass


if __name__ == "__main__":
    main()
