#!/usr/bin/env python3
"""build_cistern_blocks.py - Vaultfall Depth-2 Cistern block library.

Sculpts the sixteen `cistern` biome blocks in headless Blender and exports them
as VMSH v1 binaries for the WebGPU renderer.  The container, coordinate frame
and material ids are shared with scripts/build_dungeon_blocks.py (which is not
modified); this script imports its primitive/export helpers rather than
duplicating them.

VMSH v1:
    header  : <4sIII = b"VMSH", version 1, vertexCount, indexCount
    vertex  : 16 little-endian float32
              pos3, normal3, uv2, rgba4, mat4(materialId, emissive, seed, spare)
    indices : uint32

Blender is Z-up; the shared exporter converts to the renderer's Y-up frame with
    world = (v.x, v.z, -v.y)
so authored (x, height, z) coordinates become (x, y, z) in WebGPU.  Every block
spans X/Z in [-4.2, +4.2] (8.4 m x 8.4 m), has its walkway floor at Y = 0 and
2.4 m x 3.0 m cardinal archway sockets cut flush through the boundary wall with
interior-only voussoirs.  6.8 m blocks use the same footprint with a taller
interior and a ceiling slab on top.

Run with:
    blender --background --python scripts/build_cistern_blocks.py
    blender --background --python scripts/build_cistern_blocks.py -- cis_cap_grate

Water is authored as MAT_FLAGSTONE (id 1) with a cool #8AB0FF tint, as in the
existing cistern block; MAT_ORGANIC (15) carries the blue emissive accents
(lantern cores, crystals, whirlpool rings), while MAT_PORTAL (13) draws the
animated blue spring / whirlpool surfaces.
"""

import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import build_dungeon_blocks as base

# ------------------------------------------------------------------ constants

ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(ROOT, "OnlineResume", "wwwroot", "webgpu",
                       "models", "blocks", "cistern")
TAB_PATH = os.path.join(OUT_DIR, "blocks.tab")

HALF = base.HALF
WALL_T = base.WALL_T
DOOR_W = base.DOOR_W
DOOR_H = base.DOOR_H
ARCH_SPRING = base.ARCH_SPRING
H_STD = base.H_STD
H_NAVE = base.H_NAVE
CEIL_T = base.CEIL_T
FLOOR_T = base.FLOOR_T

MAT_STONE = base.MAT_STONE
MAT_FLAGSTONE = base.MAT_FLAGSTONE
MAT_PLASTER = base.MAT_PLASTER
MAT_WOOD = base.MAT_WOOD
MAT_COBBLE = base.MAT_COBBLE
MAT_ROOF = base.MAT_ROOF
MAT_IRON = base.MAT_IRON
MAT_WINDOW = base.MAT_WINDOW
MAT_SIGN = base.MAT_SIGN
MAT_DIRT = base.MAT_DIRT
MAT_BARK = base.MAT_BARK
MAT_FOLIAGE = base.MAT_FOLIAGE
MAT_FLAME = base.MAT_FLAME
MAT_PORTAL = base.MAT_PORTAL
MAT_TRIM = base.MAT_TRIM
MAT_ORGANIC = base.MAT_ORGANIC
MAT_LEAF_CARD = base.MAT_LEAF_CARD

MAT_WATER = MAT_FLAGSTONE

PAL = dict(base.PAL)
PAL.update({
    "water_cool": (0.541, 0.690, 1.000),      # #8AB0FF
    "water_deep": (0.075, 0.150, 0.285),
    "water_glow": (0.360, 0.620, 1.000),
    "plank": (0.315, 0.205, 0.115),
    "plank_dark": (0.190, 0.120, 0.065),
    "plank_wet": (0.245, 0.165, 0.100),
    "brick": (0.430, 0.360, 0.305),
    "brick_dark": (0.300, 0.245, 0.210),
    "stone_wet": (0.285, 0.335, 0.350),
    "stone_cool": (0.395, 0.435, 0.465),
    "iron_dark": (0.165, 0.175, 0.195),
    "rust": (0.395, 0.225, 0.115),
    "moss_drape": (0.185, 0.330, 0.155),
    "moss_bright": (0.260, 0.440, 0.205),
    "glow": (0.420, 0.640, 1.000),
    "glow_soft": (0.300, 0.480, 0.900),
    "straw": (0.520, 0.435, 0.245),
    "rope": (0.440, 0.355, 0.215),
    "cloth_blue": (0.180, 0.310, 0.560),
    "bone_wet": (0.620, 0.600, 0.505),
    "gold_dark": (0.650, 0.480, 0.150),
})

WATER_LEVEL = {
    "cis_cross_aqueduct": -1.10,
    "cis_straight_catwalk": -1.20,
    "cis_corner_sluice": -1.00,
    "cis_t_spillway": -1.30,
    "cis_basin_nave": -1.40,
    "cis_dock_deadend": -1.10,
    "cis_shrine_well": -0.45,
    "cis_cap_grate": None,
    "cis_stair_pump": -1.20,
    "cis_bridge_chasm": -2.20,
    "cis_vault_sunken": -0.80,
    "cis_store_corner": None,
    "cis_rotunda_well": -1.50,
    "cis_cells_t": -0.60,
    "cis_culvert_cross": -0.90,
    "cis_boss_reservoir": -1.30,
}

SPECS = [
    ("cis_cross_aqueduct", "NSEW", 4.2),
    ("cis_straight_catwalk", "NS", 4.2),
    ("cis_corner_sluice", "NE", 4.2),
    ("cis_t_spillway", "NEW", 4.2),
    ("cis_basin_nave", "NSW", 6.8),
    ("cis_dock_deadend", "S", 4.2),
    ("cis_shrine_well", "S", 4.2),
    ("cis_cap_grate", "S", 4.2),
    ("cis_stair_pump", "NS", 6.8),
    ("cis_bridge_chasm", "NS", 4.2),
    ("cis_vault_sunken", "S", 4.2),
    ("cis_store_corner", "NE", 4.2),
    ("cis_rotunda_well", "NSEW", 6.8),
    ("cis_cells_t", "NEW", 4.2),
    ("cis_culvert_cross", "NSEW", 4.2),
    ("cis_boss_reservoir", "S", 6.8),
]

# ------------------------------------------------------------------ primitives


def mark(kind, x, y, z):
    base.mark(kind, x, y, z)


def box(size, loc, **kw):
    return base.box(size, loc, **kw)


def cyl(p0, p1, r0, r1, **kw):
    return base.cyl(p0, p1, r0, r1, **kw)


def floor_ring(gap=1.2, mat=MAT_FLAGSTONE, color=None):
    """Floor slab with a central square basin void (walkway width = gap)."""
    c = color or PAL["floor_cool"]
    inner = HALF - gap
    box((HALF * 2.0, FLOOR_T, gap),
        (0.0, -FLOOR_T * 0.5, -(HALF - gap * 0.5)), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)
    box((HALF * 2.0, FLOOR_T, gap),
        (0.0, -FLOOR_T * 0.5, (HALF - gap * 0.5)), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)
    box((gap, FLOOR_T, inner * 2.0),
        (-(HALF - gap * 0.5), -FLOOR_T * 0.5, 0.0), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)
    box((gap, FLOOR_T, inner * 2.0),
        ((HALF - gap * 0.5), -FLOOR_T * 0.5, 0.0), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)


def floor_hole(hx, hz, mat=MAT_FLAGSTONE, color=None):
    """Floor slab with an arbitrary rectangular central hole."""
    c = color or PAL["floor_cool"]
    box((HALF * 2.0, FLOOR_T, HALF - hz),
        (0.0, -FLOOR_T * 0.5, -(HALF + hz) * 0.5), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)
    box((HALF * 2.0, FLOOR_T, HALF - hz),
        (0.0, -FLOOR_T * 0.5, (HALF + hz) * 0.5), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)
    box((HALF - hx, FLOOR_T, hz * 2.0),
        (-(HALF + hx) * 0.5, -FLOOR_T * 0.5, 0.0), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)
    box((HALF - hx, FLOOR_T, hz * 2.0),
        ((HALF + hx) * 0.5, -FLOOR_T * 0.5, 0.0), bevel=0.02,
        mat=mat, color=c, uv_scale=0.45)


def water_plane(inner, y, color=None, uv_scale=0.26):
    c = color or PAL["water_cool"]
    base.plane([(-inner, y, inner), (inner, y, inner),
                (inner, y, -inner), (-inner, y, -inner)],
               mat=MAT_FLAGSTONE, color=c, uv_scale=uv_scale)


def basin(inner, water_y, bottom_y, wall_color=None, bottom_color=None,
          water_color=None, rim=True, water_band=True):
    """Rectangular flooded basin: retaining walls, bottom, water, coping."""
    wc = wall_color or PAL["stone_wet"]
    bc = bottom_color or PAL["stone_dark"]
    h = (-0.02) - bottom_y
    yc = (bottom_y - 0.02) * 0.5
    t = 0.42
    # four retaining walls; inner faces land exactly on +/-inner
    box((inner * 2.0 + t * 2.0, h, t),
        (0.0, yc, -(inner + t * 0.5)), bevel=0.02,
        mat=MAT_STONE, color=wc, uv_scale=0.5)
    box((inner * 2.0 + t * 2.0, h, t),
        (0.0, yc, (inner + t * 0.5)), bevel=0.02,
        mat=MAT_STONE, color=wc, uv_scale=0.5)
    box((t, h, inner * 2.0),
        (-(inner + t * 0.5), yc, 0.0), bevel=0.02,
        mat=MAT_STONE, color=wc, uv_scale=0.5)
    box((t, h, inner * 2.0),
        ((inner + t * 0.5), yc, 0.0), bevel=0.02,
        mat=MAT_STONE, color=wc, uv_scale=0.5)
    box((inner * 2.0 + t * 2.0, 0.30, inner * 2.0 + t * 2.0),
        (0.0, bottom_y - 0.15, 0.0), bevel=0.02,
        mat=MAT_STONE, color=bc, uv_scale=0.55)
    water_plane(inner - 0.02, water_y, water_color)
    if rim:
        for (sx, sz, x, z) in ((inner * 2.0 + 0.3, 0.20, 0.0, -inner),
                               (inner * 2.0 + 0.3, 0.20, 0.0, inner),
                               (0.20, inner * 2.0 + 0.3, -inner, 0.0),
                               (0.20, inner * 2.0 + 0.3, inner, 0.0)):
            box((sx, 0.12, sz), (x + (0.09 if x > 0 else -0.09 if x < 0 else 0.0),
                                 0.06,
                                 z + (0.09 if z > 0 else -0.09 if z < 0 else 0.0)),
                bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])
    if water_band:
        for (sx, sz, x, z) in ((inner * 2.0, 0.03, 0.0, -inner + 0.015),
                               (inner * 2.0, 0.03, 0.0, inner - 0.015),
                               (0.03, inner * 2.0, -inner + 0.015, 0.0),
                               (0.03, inner * 2.0, inner - 0.015, 0.0)):
            box((sx, 0.13, sz), (x, water_y + 0.02, z),
                mat=MAT_STONE, color=PAL["moss_drape"])


def ring_slab(cx, y0, y1, cz, r_in, r_out, segs=24, mat=MAT_TRIM,
              color=None, uv_scale=0.6):
    """Closed annular slab (well curb, amphitheatre step, balcony ring)."""
    bm = bmesh.new()
    ob, ot, ib, it = [], [], [], []
    for k in range(segs):
        a = math.tau * k / segs
        c, s = math.cos(a), math.sin(a)
        ob.append(bm.verts.new((cx + c * r_out, y0, cz + s * r_out)))
        ot.append(bm.verts.new((cx + c * r_out, y1, cz + s * r_out)))
        ib.append(bm.verts.new((cx + c * r_in, y0, cz + s * r_in)))
        it.append(bm.verts.new((cx + c * r_in, y1, cz + s * r_in)))
    for k in range(segs):
        k2 = (k + 1) % segs
        for f in ([ot[k], ot[k2], it[k2], it[k]],
                  [ob[k], ib[k], ib[k2], ob[k2]],
                  [ob[k], ob[k2], ot[k2], ot[k]],
                  [ib[k], it[k], it[k2], ib[k2]]):
            try:
                bm.faces.new(f)
            except ValueError:
                pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return base._finish(bm, "ring_slab", mat, color or PAL["trim"], 0.0, None,
                        smooth=False, uv_scale=uv_scale)


def torus(cx, cy, cz, R, r, major=24, minor=6, axis="y", mat=MAT_ORGANIC,
          color=None, emissive=0.0, uv_scale=0.8):
    """Faceted torus; axis is the ring normal ('x', 'y' or 'z')."""
    bm = bmesh.new()
    grid = []
    for i in range(major):
        a = math.tau * i / major
        ca, sa = math.cos(a), math.sin(a)
        row = []
        for j in range(minor):
            b = math.tau * j / minor
            cb, sb = math.cos(b), math.sin(b)
            Rr = R + r * cb
            if axis == "y":
                co = (cx + Rr * ca, cy + r * sb, cz + Rr * sa)
            elif axis == "z":
                co = (cx + Rr * ca, cy + Rr * sa, cz + r * sb)
            else:
                co = (cx + r * sb, cy + Rr * ca, cz + Rr * sa)
            row.append(bm.verts.new(co))
        grid.append(row)
    for i in range(major):
        i2 = (i + 1) % major
        for j in range(minor):
            j2 = (j + 1) % minor
            try:
                bm.faces.new([grid[i][j], grid[i2][j],
                              grid[i2][j2], grid[i][j2]])
            except ValueError:
                pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return base._finish(bm, "torus", mat, color or PAL["glow"], emissive, None,
                        smooth=True, uv_scale=uv_scale)


def vault_surface(center_x, center_z, axis, span, spring_y, rise, length,
                  segs=9, rings=6, thickness=0.18, mat=MAT_STONE,
                  color=None):
    """Barrel-vault ceiling shell (closed solid) under the ceiling slab."""
    bm = bmesh.new()
    lo, hi = [], []
    for i in range(segs + 1):
        th = math.pi * i / segs
        c, s = math.cos(th), math.sin(th)
        row_lo, row_hi = [], []
        for j in range(rings + 1):
            t = -length * 0.5 + length * j / rings
            if axis == "z":
                x, z = center_x + span * c, center_z + t
            else:
                x, z = center_x + t, center_z + span * c
            y = spring_y + rise * s
            row_lo.append(bm.verts.new((x, y, z)))
            row_hi.append(bm.verts.new((x, y + thickness, z)))
        lo.append(row_lo)
        hi.append(row_hi)
    for i in range(segs):
        for j in range(rings):
            for src, dst in ((lo, False), (hi, True)):
                f = [src[i][j], src[i + 1][j], src[i + 1][j + 1], src[i][j + 1]]
                if dst:
                    f.reverse()
                try:
                    bm.faces.new(f)
                except ValueError:
                    pass
    # springing edges (open arc sides) and longitudinal end caps
    for i in (0, segs):
        for j in range(rings):
            try:
                bm.faces.new([lo[i][j], lo[i][j + 1],
                              hi[i][j + 1], hi[i][j]])
            except ValueError:
                pass
    # longitudinal end caps
    for i in range(segs):
        for j in (0, rings):
            try:
                bm.faces.new([lo[i][j], hi[i][j],
                              hi[i + 1][j], lo[i + 1][j]])
            except ValueError:
                pass
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return base._finish(bm, "vault", mat, color or PAL["stone"], 0.0, None,
                        smooth=False, uv_scale=0.5)


def plank_bridge(cx, cz, length, width, axis="z", top_y=0.13,
                 mat=MAT_WOOD, color=None, beam=True):
    """Plank deck; boards run across the walk direction."""
    c = color or PAL["plank"]
    n = max(1, int(length / 0.31))
    step = length / n
    for i in range(n):
        t = -length * 0.5 + step * (i + 0.5)
        if axis == "z":
            box((width, 0.09, step - 0.032), (cx, top_y - 0.045, cz + t),
                bevel=0.008, mat=mat, color=c, uv_scale=0.8,
                seed=(i * 0.11) % 1.0)
        else:
            box((step - 0.032, 0.09, width), (cx + t, top_y - 0.045, cz),
                bevel=0.008, mat=mat, color=c, uv_scale=0.8,
                seed=(i * 0.13) % 1.0)
    if beam:
        if axis == "z":
            for s in (-1, 1):
                box((0.13, 0.18, length), (cx + s * (width * 0.5 - 0.11),
                                           top_y - 0.17, cz),
                    mat=MAT_WOOD, color=PAL["plank_dark"], uv_scale=0.9)
        else:
            for s in (-1, 1):
                box((length, 0.18, 0.13), (cx, top_y - 0.17,
                                           cz + s * (width * 0.5 - 0.11)),
                    mat=MAT_WOOD, color=PAL["plank_dark"], uv_scale=0.9)


def plank_deck(cx, cz, sx, sz, top_y=0.24, axis="z", mat=MAT_WOOD,
               color=None, beam=True):
    """Raised plank deck with boards running along `axis`."""
    c = color or PAL["plank"]
    if axis == "z":
        n = max(1, int(sx / 0.29))
        step = sx / n
        for i in range(n):
            x = cx - sx * 0.5 + step * (i + 0.5)
            box((step - 0.03, 0.09, sz), (x, top_y - 0.045, cz),
                bevel=0.008, mat=mat, color=c, uv_scale=0.75,
                seed=(i * 0.17) % 1.0)
    else:
        n = max(1, int(sz / 0.29))
        step = sz / n
        for i in range(n):
            z = cz - sz * 0.5 + step * (i + 0.5)
            box((sx, 0.09, step - 0.03), (cx, top_y - 0.045, z),
                bevel=0.008, mat=mat, color=c, uv_scale=0.75,
                seed=(i * 0.19) % 1.0)
    if beam:
        for (bx, bz, bsx, bsz) in ((cx - sx * 0.5 + 0.12, cz,
                                    0.16, sz),
                                   (cx + sx * 0.5 - 0.12, cz,
                                    0.16, sz)):
            box((bsx, 0.20, bsz), (bx, top_y - 0.19, bz),
                mat=MAT_WOOD, color=PAL["plank_dark"])


def railing_line(x0, z0, x1, z1, base_y, height=0.95, posts=5,
                 mat=MAT_WOOD, color=None, rope=False):
    c = color or PAL["plank_dark"]
    dx, dz = x1 - x0, z1 - z0
    seg = math.hypot(dx, dz)
    if seg < 1e-4:
        return
    for i in range(posts):
        t = i / (posts - 1.0)
        x, z = x0 + dx * t, z0 + dz * t
        box((0.085, height, 0.085), (x, base_y + height * 0.5, z),
            mat=mat, color=c, uv_scale=0.8)
    for yy in (base_y + height, base_y + height * 0.52):
        cyl((x0, yy, z0), (x1, yy, z1), 0.042, 0.042, sides=6,
            mat=mat, color=PAL["rope"] if rope else c, cap_ends=False)


def water_sheet(x, y0, y1, z, width, axis="x", color=None, glow=0.07):
    """Thin falling-water card (organic blue, faintly emissive)."""
    c = color or PAL["water_cool"]
    if axis == "x":
        pts = [(x, y1, z - width * 0.5), (x, y1, z + width * 0.5),
               (x, y0, z + width * 0.5), (x, y0, z - width * 0.5)]
    else:
        pts = [(x - width * 0.5, y1, z), (x + width * 0.5, y1, z),
               (x + width * 0.5, y0, z), (x - width * 0.5, y0, z)]
    base.plane(pts, mat=MAT_ORGANIC, color=c, emissive=glow,
               uv_mode="unit")


def ripple(x, y, z, r=0.22, color=None):
    torus(x, y, z, r, 0.022, major=12, minor=4, axis="y",
          mat=MAT_ORGANIC, color=color or PAL["water_glow"], emissive=0.25)


def moss_drape(x, y_top, z, width=0.45, height=0.9, axis="x"):
    c = PAL["moss_drape"]
    for i in range(3):
        off = (i - 1) * width * 0.38
        hh = height * (0.65 + 0.35 * (i / 2.0))
        if axis == "x":
            pts = [(x - width * 0.24, y_top, z + off),
                   (x + width * 0.24, y_top, z + off),
                   (x + width * 0.20, y_top - hh, z + off),
                   (x - width * 0.20, y_top - hh, z + off)]
        else:
            pts = [(x + off, y_top, z - width * 0.24),
                   (x + off, y_top, z + width * 0.24),
                   (x + off, y_top - hh, z + width * 0.20),
                   (x + off, y_top - hh, z - width * 0.20)]
        base.plane(pts, mat=MAT_FOLIAGE, color=c, uv_mode="unit")


def moss_patch(x, z, w=0.9, d=0.7, y=0.008):
    base.plane([(x - w * 0.5, y, z + d * 0.5),
                (x + w * 0.5, y, z + d * 0.5),
                (x + w * 0.5, y, z - d * 0.5),
                (x - w * 0.5, y, z - d * 0.5)],
               mat=MAT_FOLIAGE, color=PAL["moss_bright"], uv_scale=1.2)


def lantern(x, y, z, hang_to=None, scale=1.0, mark_light=True):
    """Iron lantern with a cool emissive core; y is the core centre."""
    s = scale
    if hang_to is not None and hang_to > y:
        base.chain((x, hang_to, z), (x, y + 0.34 * s, z))
    cyl((x, y + 0.30 * s, z), (x, y + 0.40 * s, z), 0.17 * s, 0.09 * s,
        sides=8, mat=MAT_IRON, color=PAL["iron_dark"])
    cyl((x, y - 0.30 * s, z), (x, y - 0.21 * s, z), 0.10 * s, 0.15 * s,
        sides=8, mat=MAT_IRON, color=PAL["iron_dark"])
    for a in (0.25, 1.75, 3.35, 4.85):
        bx = x + math.cos(a) * 0.12 * s
        bz = z + math.sin(a) * 0.12 * s
        box((0.030 * s, 0.52 * s, 0.030 * s), (bx, y, bz),
            mat=MAT_IRON, color=PAL["iron_dark"])
    base.sphere((x, y, z), 0.115 * s, segs=8, rings=6,
                mat=MAT_ORGANIC, color=PAL["glow"], emissive=1.8)
    torus(x, y + 0.40 * s, z, 0.055 * s, 0.018 * s, major=8, minor=4,
          axis="y", mat=MAT_IRON, color=PAL["iron"])
    if mark_light:
        mark("torch", x, y, z)


def crystal(x, y, z, h=1.1, r=0.16, color=None, emissive=2.2, tilt=0.0,
            mark_light=True):
    c = color or PAL["glow"]
    p1 = (x + tilt * 0.3, y + h * 0.68, z)
    p2 = (x + tilt * 0.55, y + h, z + tilt * 0.1)
    cyl((x, y, z), p1, r, r * 0.62, sides=6, mat=MAT_ORGANIC,
        color=c, emissive=emissive)
    cyl(p1, p2, r * 0.62, 0.025, sides=6, mat=MAT_ORGANIC,
        color=c, emissive=emissive)
    if mark_light:
        mark("light", x, y + h * 0.55, z)


def crate(x, y, z, size=0.7, yaw=0.0, color=None):
    c = color or PAL["plank"]
    box((size, size, size), (x, y + size * 0.5, z), rot=(0.0, yaw, 0.0),
        bevel=0.02, mat=MAT_WOOD, color=c, uv_scale=0.9)
    for yy in (0.26, 0.74):
        box((size * 1.03, 0.055, size * 1.03),
            (x, y + size * yy, z), rot=(0.0, yaw, 0.0),
            mat=MAT_IRON, color=PAL["iron_dark"])
    box((size * 0.9, 0.02, 0.09), (x, y + size + 0.012, z),
        rot=(0.0, yaw, 0.0), mat=MAT_WOOD, color=PAL["plank_dark"])


def barrel(x, y, z, r=0.34, h=0.88, color=None):
    c = color or PAL["plank"]
    cyl((x, y, z), (x, y + h, z), r * 0.92, r * 0.92, sides=10,
        mat=MAT_WOOD, color=c)
    for yy in (0.14, 0.5, 0.86):
        cyl((x, y + h * yy - 0.035, z), (x, y + h * yy + 0.035, z),
            r * 0.99, r * 0.99, sides=10, mat=MAT_IRON,
            color=PAL["iron_dark"])
    cyl((x, y + h - 0.02, z), (x, y + h + 0.02, z), r * 0.8, r * 0.8,
        sides=10, mat=MAT_WOOD, color=PAL["plank_dark"])


def barrel_lying(x, y, z, length=0.9, r=0.32, yaw=0.0, color=None):
    c = color or PAL["plank"]
    dx, dz = math.cos(yaw) * length * 0.5, math.sin(yaw) * length * 0.5
    p0 = (x - dx, y + r, z - dz)
    p1 = (x + dx, y + r, z + dz)
    cyl(p0, p1, r, r, sides=10, mat=MAT_WOOD, color=c)
    for t in (0.18, 0.5, 0.82):
        xx = x - dx + 2 * dx * t
        zz = z - dz + 2 * dz * t
        cyl((xx - math.cos(yaw) * 0.035, y + r, zz - math.sin(yaw) * 0.035),
            (xx + math.cos(yaw) * 0.035, y + r, zz + math.sin(yaw) * 0.035),
            r * 1.01, r * 1.01, sides=10, mat=MAT_IRON,
            color=PAL["iron_dark"])


def sack(x, y, z, s=0.36):
    base.sphere((x, y + s * 0.34, z), s, segs=8, rings=6,
                scale=(1.0, 0.72, 0.88), mat=MAT_PLASTER,
                color=PAL["straw"])


def rope(p0, p1, r=0.028):
    cyl(p0, p1, r, r, sides=5, mat=MAT_WOOD, color=PAL["rope"],
        cap_ends=False)


def chest(x, y, z, yaw=0.0, w=1.0, open_lid=False, gold=False):
    d = w * 0.62
    box((w, 0.52, d), (x, y + 0.26, z), rot=(0.0, yaw, 0.0), bevel=0.02,
        mat=MAT_WOOD, color=PAL["wood_dark"], uv_scale=0.9)
    for ox in (-w * 0.34, 0.0, w * 0.34):
        box((0.085, 0.56, d * 1.02),
            (x + math.cos(yaw) * ox, y + 0.26,
             z - math.sin(yaw) * ox), rot=(0.0, yaw, 0.0),
            mat=MAT_IRON, color=PAL["iron_dark"])
    if open_lid:
        box((w * 1.02, 0.13, d * 1.04), (x, y + 0.78, z + d * 0.34),
            rot=(1.05, yaw, 0.0), mat=MAT_WOOD, color=PAL["wood_dark"])
        box((w * 0.18, 0.14, 0.09), (x, y + 0.47, z + d * 0.51),
            rot=(0.0, yaw, 0.0), mat=MAT_IRON, color=PAL["iron"])
    else:
        box((w * 1.06, 0.15, d * 1.06), (x, y + 0.60, z),
            rot=(0.0, yaw, 0.0), bevel=0.015,
            mat=MAT_WOOD, color=PAL["plank"])
        box((w * 0.2, 0.20, 0.09), (x, y + 0.46, z + d * 0.53),
            rot=(0.0, yaw, 0.0), mat=MAT_IRON, color=PAL["iron_dark"])
    if gold:
        for i in range(7):
            a = i * 0.9
            rr = 0.08 + (i % 3) * 0.11
            cyl((x + math.cos(a) * rr, y + 0.56, z + math.sin(a) * rr),
                (x + math.cos(a) * rr, y + 0.61, z + math.sin(a) * rr),
                0.055, 0.055, sides=6, mat=MAT_IRON,
                color=PAL["gold"])


def gold_coins(x, z, y, count=8, spread=0.45, seed=0.3):
    rng = base._Rng(seed)
    for i in range(count):
        a = rng() * math.tau
        d = rng() * spread
        cyl((x + math.cos(a) * d, y, z + math.sin(a) * d),
            (x + math.cos(a) * d, y + 0.022, z + math.sin(a) * d),
            0.055 + rng() * 0.02, 0.055 + rng() * 0.02, sides=6,
            mat=MAT_IRON, color=PAL["gold"])


def arch_outlet(x, z, side, y_bottom, y_top, hw, water_y):
    """Dripping side arch cut into a basin retaining wall."""
    px = x - side * 0.012
    yc = y_top - hw
    pts = [(px, y_bottom, z - hw), (px, y_bottom, z + hw)]
    for i in range(7):
        a = math.pi * i / 6.0
        pts.append((px, yc + hw * math.sin(a), z + hw * math.cos(a)))
    base.plane(pts, mat=MAT_STONE, color=PAL["stone_dark"], uv_mode="unit")
    # voussoir ring inside the basin
    tx = px - side * 0.045
    prev = None
    for i in range(9):
        a = math.pi * i / 8.0
        p = (tx, yc + (hw + 0.075) * math.sin(a),
             z + (hw + 0.075) * math.cos(a))
        if prev is not None:
            cyl(prev, p, 0.045, 0.045, sides=5, mat=MAT_TRIM,
                color=PAL["trim"])
        prev = p
    for s in (-1, 1):
        box((0.09, hw + 0.10, 0.09),
            (tx, yc + (hw + 0.1) * 0.35, z + s * (hw + 0.075)),
            mat=MAT_TRIM, color=PAL["trim"])
    box((0.24, 0.11, hw * 2.1), (px - side * 0.10, y_bottom + 0.06, z),
        bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])
    water_sheet(px - side * 0.07, water_y, y_bottom, z, hw * 1.55)
    ripple(px - side * 0.18, water_y + 0.02, z, hw * 0.55)


def blind_arch(face, cu=0.0, hw=1.05, spring=1.25, glow=None):
    """Dark arched recess on a solid wall, with dressed voussoirs."""
    m = base.wall_map(face)
    depth = WALL_T + 0.004
    pts = [m(cu - hw, 0.02, depth), m(cu + hw, 0.02, depth)]
    for i in range(7):
        a = math.pi * i / 6.0
        u = cu + hw * math.cos(a)
        v = spring + hw * math.sin(a)
        pts.append(m(u, v, depth))
    base.plane(pts, mat=MAT_STONE,
               color=glow if glow is not None else PAL["stone_dark"],
               emissive=0.7 if glow is not None else 0.0, uv_mode="unit")
    base.arch_trim(face, cu=cu, spring=spring, hw=hw, count=9,
                   r_out=0.28, mat=MAT_TRIM, color=PAL["trim"])


def socket_walls(sockets, height, wall_mat=MAT_STONE, wall_color=None):
    for f in "NSEW":
        if f in sockets:
            base.wall_arch(f, height=height, mat=wall_mat,
                           color=wall_color or PAL["stone"])
        else:
            base.wall_solid(f, height=height, mat=wall_mat,
                            color=wall_color or PAL["stone"])


def shell(sockets, height, gap=1.2, water_y=None, inner=None, bottom=None,
          floor_mat=MAT_FLAGSTONE, floor_color=None, water_color=None,
          wall_mat=MAT_STONE, wall_color=None, basin_wall_color=None,
          bottom_color=None, ceiling=True, piers=False):
    if water_y is None:
        base.build_floor(mat=floor_mat, color=floor_color or PAL["floor_cool"])
    else:
        floor_ring(gap, floor_mat, floor_color)
        basin(inner if inner is not None else HALF - gap,
              water_y,
              bottom if bottom is not None else water_y - 1.15,
              wall_color=basin_wall_color, bottom_color=bottom_color,
              water_color=water_color)
    socket_walls(sockets, height, wall_mat, wall_color)
    if ceiling:
        base.ceiling_slab(height)
    if piers:
        base.corner_piers(height, size=0.70)


# ------------------------------------------------------------------ blocks


def b_cross_aqueduct():
    """Four-way plank bridge over a flooded basin with a central pier."""
    H = H_STD
    shell("NSEW", H, gap=1.25, water_y=-1.10, bottom=-2.35, piers=True,
          water_color=PAL["water_cool"])

    # central masonry pier rising out of the water
    box((1.30, 2.55, 1.30), (0.0, -1.10, 0.0), bevel=0.04,
        mat=MAT_STONE, color=PAL["stone_wet"], uv_scale=0.6)
    box((1.60, 0.16, 1.60), (0.0, 0.22, 0.0), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((1.86, 0.10, 1.86), (0.0, 0.09, 0.0), mat=MAT_FLAGSTONE,
        color=PAL["floor_cool"], uv_scale=0.5)

    plank_bridge(0.0, 0.0, 6.55, 1.62, "z", 0.14)
    plank_bridge(-2.05, 0.0, 2.48, 1.62, "x", 0.14)
    plank_bridge(2.05, 0.0, 2.48, 1.62, "x", 0.14)

    # railings, split around the central pier
    for s in (-1, 1):
        railing_line(s * 0.87, -3.20, s * 0.87, -0.82, 0.14)
        railing_line(s * 0.87, 0.82, s * 0.87, 3.20, 0.14)
        railing_line(-3.20, s * 0.87, -0.82, s * 0.87, 0.14)
        railing_line(0.82, s * 0.87, 3.20, s * 0.87, 0.14)

    # corner piers and diagonal ribs to a central boss
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * 2.30, sz * 2.30
            box((0.72, 0.30, 0.72), (x, -1.30, z), bevel=0.03,
                mat=MAT_TRIM, color=PAL["trim"])
            cyl((x, -1.15, z), (x, 3.94, z), 0.32, 0.26, sides=12,
                mat=MAT_TRIM, color=PAL["trim"])
            base.arch_rib((x, 3.50, z), (0.0, 3.92, 0.0), rise=0.22,
                          radius=0.075, mat=MAT_TRIM, color=PAL["trim"])
    base.boss(0.0, 3.96, 0.0, 0.40)
    for f in "NSEW":
        m = base.wall_map(f)
        p0 = Vector(m(0.0, 3.40, WALL_T + 0.03))
        base.arch_rib(p0, Vector((0.0, 3.92, 0.0)), rise=0.24,
                      radius=0.065, mat=MAT_TRIM, color=PAL["trim"])

    # overhead aqueduct channels crossing E-W
    for cz in (-0.95, 0.95):
        for s in (-1, 1):
            box((8.38, 0.34, 0.13), (0.0, 3.98, cz + s * 0.36),
                mat=MAT_STONE, color=PAL["stone_wet"], uv_scale=0.7)
        box((8.38, 0.12, 0.72), (0.0, 3.82, cz), mat=MAT_STONE,
            color=PAL["stone_dark"], uv_scale=0.7)
    for cz in (-0.95, 0.95):
        base.plane([(-4.18, 4.00, cz - 0.28), (4.18, 4.00, cz - 0.28),
                    (4.18, 4.00, cz + 0.28), (-4.18, 4.00, cz + 0.28)],
                   mat=MAT_FLAGSTONE, color=PAL["water_glow"],
                   uv_scale=0.55)
        for x in (-2.8, 0.0, 2.8):
            box((0.18, 0.50, 0.92), (x, 3.72, cz), mat=MAT_TRIM,
                color=PAL["trim"])

    for (x, z) in ((-0.72, -0.72), (0.72, -0.72),
                   (-0.72, 0.72), (0.72, 0.72)):
        lantern(x, 2.82, z, hang_to=4.16)
    for (x, z) in ((-2.90, 0.0), (2.90, 0.0), (0.0, -2.90), (0.0, 2.90)):
        moss_drape(x, 0.04, z, 0.55, 1.1)
    for (x, z) in ((-2.30, -2.30), (2.30, -2.30),
                   (-2.30, 2.30), (2.30, 2.30)):
        moss_drape(x, -0.15, z, 0.4, 0.8)

    mark("monster_spawn", 0.0, 0.14, 2.25)
    mark("loot_spawn", 2.25, 0.14, 0.0)
    mark("light", 0.0, 3.10, 0.0)
    return "cis_cross_aqueduct", "NSEW", H + CEIL_T


def b_straight_catwalk():
    """Timber boardwalk with iron lanterns and dripping side arches."""
    H = H_STD
    shell("NS", H, gap=1.20, water_y=-1.20, bottom=-2.40,
          water_color=PAL["water_cool"])

    plank_bridge(0.0, 0.0, 6.72, 1.90, "z", 0.14)
    for s in (-1, 1):
        railing_line(s * 1.00, -3.25, s * 1.00, -0.20, 0.14, posts=5)
        railing_line(s * 1.00, 0.20, s * 1.00, 3.25, 0.14, posts=5)
    for z in (-2.85, -1.9, 1.9, 2.85):
        box((0.18, 0.36, 0.18), (-1.0, 0.32, z), bevel=0.01,
            mat=MAT_WOOD, color=PAL["plank_dark"])
        box((0.18, 0.36, 0.18), (1.0, 0.32, z), bevel=0.01,
            mat=MAT_WOOD, color=PAL["plank_dark"])

    for z in (-1.55, 1.55):
        arch_outlet(3.0, z, 1, -0.56, 0.38, 0.42, -1.20)
        arch_outlet(-3.0, z, -1, -0.56, 0.38, 0.42, -1.20)

    for z in (-2.25, 0.0, 2.25):
        base.arch_rib((-3.30, 3.50, z), (3.30, 3.50, z), rise=0.42,
                      radius=0.060, mat=MAT_TRIM, color=PAL["trim"])
    for x in (-3.32, 3.32):
        box((0.22, 0.30, 8.30), (x, 3.72, 0.0), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
    for z in (-1.8, 0.0, 1.8):
        lantern(0.0, 2.76, z, hang_to=4.16)
    for z in (-2.7, 2.7):
        moss_drape(0.0, 3.20, z, 0.9, 1.2)
    for x in (-3.3, 3.3):
        for z in (-2.6, 0.0, 2.6):
            moss_drape(x, 0.05, z, 0.45, 0.85, axis="x")
    for (x, z) in ((-1.4, -0.7), (1.3, 0.9), (-1.2, 1.7)):
        moss_patch(x, z, 0.8, 0.6, -1.185)

    mark("monster_spawn", 0.0, 0.14, 2.35)
    mark("loot_spawn", 3.50, 0.02, 3.50)
    return "cis_straight_catwalk", "NS", H + CEIL_T


def b_corner_sluice():
    """Bent canal with a raised timber sluice wheel and gear housing."""
    H = H_STD
    shell("NE", H, gap=1.25, water_y=-1.00, bottom=-2.25,
          water_color=PAL["water_cool"])

    # raised boardwalk on the two dry floor strips
    plank_deck(3.31, 0.0, 0.62, 6.60, 0.11, axis="z")
    plank_deck(0.0, -3.31, 6.60, 0.62, 0.11, axis="x")
    for (x, z) in ((3.05, -3.05), (3.05, 2.9), (0.0, -3.05)):
        box((0.16, 0.30, 0.16), (x, 0.05, z), mat=MAT_WOOD,
            color=PAL["plank_dark"])

    # sluice gate across the eastern canal
    gx = 2.18
    for s in (-1, 1):
        box((0.30, 3.55, 0.30), (gx, 0.78, s * 1.48), bevel=0.02,
            mat=MAT_WOOD, color=PAL["plank_dark"])
    box((0.34, 0.34, 3.25), (gx, 2.58, 0.0), bevel=0.02,
        mat=MAT_WOOD, color=PAL["plank_dark"])
    for i in range(5):
        z = -1.24 + i * 0.62
        box((0.16, 1.72, 0.56), (gx, 1.02, z), bevel=0.015,
            mat=MAT_WOOD, color=PAL["plank"])
        box((0.18, 0.10, 0.58), (gx, 0.42, z), mat=MAT_IRON,
            color=PAL["rust"])
        box((0.18, 0.10, 0.58), (gx, 1.62, z), mat=MAT_IRON,
            color=PAL["rust"])
    for yy in (0.62, 1.35):
        box((0.22, 0.10, 2.8), (gx + 0.10, yy, 0.0), mat=MAT_IRON,
            color=PAL["rust"])
    base.chain((gx, 2.55, -1.1), (gx, 1.75, -1.1))
    base.chain((gx, 2.55, 1.1), (gx, 1.75, 1.1))

    # water wheel (vertical, axis Z)
    wx, wy, wz, wr = 0.55, -0.42, 1.72, 1.02
    cyl((wx, wy, wz - 0.52), (wx, wy, wz + 0.52), 0.16, 0.16, sides=10,
        mat=MAT_WOOD, color=PAL["plank_dark"])
    for i in range(14):
        a0 = math.tau * i / 14
        a1 = math.tau * (i + 1) / 14
        p0 = (wx + math.cos(a0) * wr, wy + math.sin(a0) * wr, wz)
        p1 = (wx + math.cos(a1) * wr, wy + math.sin(a1) * wr, wz)
        cyl(p0, p1, 0.075, 0.075, sides=6, mat=MAT_WOOD,
            color=PAL["plank"], cap_ends=False)
        am = (a0 + a1) * 0.5
        box((0.58, 0.075, 0.98),
            (wx + math.cos(am) * 0.76, wy + math.sin(am) * 0.76, wz),
            rot=(0.0, 0.0, am), mat=MAT_WOOD, color=PAL["plank_wet"])
        cyl((wx + math.cos(am) * 0.12, wy + math.sin(am) * 0.12, wz),
            (wx + math.cos(am) * 0.92, wy + math.sin(am) * 0.92, wz),
            0.035, 0.035, sides=4, mat=MAT_IRON, color=PAL["iron"])
    for s in (-1, 1):
        cyl((wx, wy, wz + s * 0.55), (wx, wy, wz + s * 0.62),
            0.30, 0.30, sides=10, mat=MAT_IRON, color=PAL["iron"])
    water_sheet(wx + 1.02, -1.00, -0.42, wz, 1.2, axis="x", glow=0.09)
    ripple(wx + 1.05, -0.98, wz, 0.45)

    # gear house on the east boardwalk
    hx, hz = 3.30, -2.25
    box((1.00, 1.70, 1.10), (hx, 1.00, hz), bevel=0.03,
        mat=MAT_WOOD, color=PAL["wood_dark"], uv_scale=0.9)
    box((1.10, 0.14, 1.20), (hx, 1.90, hz), bevel=0.02,
        mat=MAT_WOOD, color=PAL["plank"])
    torus(hx - 0.53, 1.20, hz, 0.56, 0.085, major=14, minor=5, axis="x",
          mat=MAT_IRON, color=PAL["iron"], uv_scale=0.6)
    for i in range(11):
        a = math.tau * i / 11
        box((0.14, 0.18, 0.18),
            (hx - 0.56, 1.20 + math.cos(a) * 0.63,
             hz + math.sin(a) * 0.63), rot=(a, 0.0, 0.0),
            mat=MAT_IRON, color=PAL["iron"])
    cyl((hx - 0.65, 1.20, hz), (hx - 0.95, 1.20, hz), 0.055, 0.055,
        sides=6, mat=MAT_IRON, color=PAL["iron"])
    cyl((hx - 0.95, 1.20, hz), (hx - 0.95, 1.20, hz + 0.30), 0.05, 0.05,
        sides=6, mat=MAT_WOOD, color=PAL["plank_dark"])
    box((0.30, 0.10, 0.10), (hx - 0.95, 1.20, hz + 0.32), mat=MAT_WOOD,
        color=PAL["plank_dark"])

    # maintenance deck over the wheel
    plank_deck(1.05, -2.20, 1.55, 1.45, 0.12, axis="x")
    for (x, z) in ((0.35, -2.85), (1.75, -2.85), (0.35, -1.55)):
        cyl((x, -2.25, z), (x, 0.12, z), 0.09, 0.08, sides=6,
            mat=MAT_WOOD, color=PAL["plank_dark"])
    railing_line(0.35, -2.92, 1.75, -2.92, 0.12, posts=3)
    railing_line(1.78, -2.92, 1.78, -1.52, 0.12, posts=3)

    for (x, z) in ((-2.90, 0.0), (0.0, 2.90)):
        moss_drape(x, 0.05, z, 0.5, 1.0)
    for z in (-2.2, 2.2):
        moss_drape(2.98, -0.10, z, 0.4, 0.8)
    for (x, z) in ((-2.4, -2.4), (2.5, 2.5), (-1.8, 2.2)):
        moss_patch(x, z, 0.8, 0.6, -0.995)

    lantern(-2.90, 2.82, -2.20, hang_to=4.16)
    lantern(2.90, 2.82, 2.20, hang_to=4.16)
    lantern(0.0, 2.72, 0.0, hang_to=4.16)

    mark("monster_spawn", -2.40, 0.11, -2.40)
    mark("loot_spawn", 3.25, 1.98, -2.25)
    return "cis_corner_sluice", "NE", H + CEIL_T


def b_t_spillway():
    """T-junction stepped spillway with a stone weir and plank crossing."""
    H = H_STD
    shell("NEW", H, gap=1.20, water_y=-1.30, bottom=-2.45,
          water_color=PAL["water_cool"])

    # stepped weir in the southern half of the basin
    for i, (zc, top) in enumerate(((1.42, -0.32), (2.02, -0.72),
                                   (2.62, -1.12))):
        h = top - (-2.45)
        box((4.85, h, 0.58), (0.0, (-2.45 + top) * 0.5, zc),
            bevel=0.02, mat=MAT_STONE, color=PAL["stone_wet"],
            uv_scale=0.55)
        box((5.05, 0.10, 0.68), (0.0, top + 0.04, zc),
            mat=MAT_TRIM, color=PAL["trim"])
        water_sheet(0.0, top - 0.04, -1.32, zc + 0.31, 4.5,
                    axis="z", glow=0.06)
    # weir crest feeding the steps
    box((5.35, 2.30, 0.52), (0.0, -1.25, 0.94), bevel=0.02,
        mat=MAT_STONE, color=PAL["stone_wet"])
    box((5.55, 0.15, 0.70), (0.0, -0.07, 0.94), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    water_sheet(0.0, -0.10, -0.36, 1.20, 4.5, axis="z", glow=0.07)
    for s in (-1, 1):
        box((0.34, 1.35, 2.05), (s * 2.62, -1.10, 1.95),
            bevel=0.02, mat=MAT_STONE, color=PAL["brick_dark"])
        moss_drape(s * 2.52, 0.15, 1.95, 0.35, 0.7, axis="x")

    # T-shaped plank crossing
    plank_bridge(0.0, -1.22, 6.55, 1.42, "x", 0.14)
    plank_bridge(0.0, -2.62, 1.42, 1.42, "z", 0.14)
    railing_line(-3.20, -1.94, -0.82, -1.94, 0.14, posts=4)
    railing_line(0.82, -1.94, 3.20, -1.94, 0.14, posts=4)
    railing_line(-3.20, -0.51, 3.20, -0.51, 0.14, posts=7)
    railing_line(-0.80, -3.20, -0.80, -1.94, 0.14, posts=3)
    railing_line(0.80, -3.20, 0.80, -1.94, 0.14, posts=3)

    for z in (-2.2, 0.0, 2.2):
        base.arch_rib((-3.30, 3.50, z), (3.30, 3.50, z), rise=0.38,
                      radius=0.055, mat=MAT_TRIM, color=PAL["trim"])
    for (x, z) in ((-2.85, -2.6), (2.85, -2.6), (0.0, 2.6)):
        moss_drape(x, 0.04, z, 0.5, 1.0)
    for (x, z) in ((-1.8, 1.9), (1.7, 1.4), (-1.2, 2.6)):
        moss_patch(x, z, 0.7, 0.55, -1.295)

    lantern(0.0, 2.78, -2.55, hang_to=4.16)
    lantern(-2.85, 2.78, -1.20, hang_to=4.16)
    lantern(2.85, 2.78, -1.20, hang_to=4.16)

    mark("monster_spawn", 0.0, 0.14, -2.55)
    mark("loot_spawn", 2.55, 0.14, -1.22)
    mark("light", 0.0, 2.20, 1.60)
    return "cis_t_spillway", "NEW", H + CEIL_T


def b_basin_nave():
    """Double-height vaulted reservoir hall with an arched aqueduct above."""
    H = H_NAVE
    shell("NSW", H, gap=1.80, water_y=-1.40, bottom=-2.85,
          water_color=PAL["water_cool"], piers=True)

    # four great piers standing on the ring floor
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * 2.72, sz * 2.18
            base.column(x, z, height=6.24, r=0.34, sides=12,
                        mat=MAT_TRIM, color=PAL["trim"])
            box((0.92, 0.22, 0.92), (x, 0.11, z), bevel=0.03,
                mat=MAT_TRIM, color=PAL["trim_warm"])
            moss_drape(x, 0.02, z, 0.36, 0.9)
    for z in (-2.18, 2.18):
        base.arch_rib((-2.72, 5.05, z), (2.72, 5.05, z), rise=0.62,
                      radius=0.10, mat=MAT_TRIM, color=PAL["trim"])
    for x in (-2.72, 2.72):
        base.arch_rib((x, 5.05, -2.18), (x, 5.05, 2.18), rise=0.52,
                      radius=0.09, mat=MAT_TRIM, color=PAL["trim"])
    base.boss(0.0, 6.58, 0.0, 0.46)
    for sx in (-1, 1):
        for sz in (-1, 1):
            base.arch_rib((sx * 2.72, 6.02, sz * 2.18),
                          (0.0, 6.60, 0.0), rise=0.26, radius=0.06,
                          mat=MAT_TRIM, color=PAL["trim"])

    # overhead aqueduct trough spanning N-S, carried on three arches
    box((1.42, 0.14, 8.40), (0.0, 5.92, 0.0), mat=MAT_STONE,
        color=PAL["stone_wet"], uv_scale=0.6)
    for s in (-1, 1):
        box((0.16, 0.44, 8.40), (s * 0.64, 6.12, 0.0), bevel=0.02,
            mat=MAT_STONE, color=PAL["stone_wet"])
    base.plane([(-0.54, 6.13, -4.18), (0.54, 6.13, -4.18),
                (0.54, 6.13, 4.18), (-0.54, 6.13, 4.18)],
               mat=MAT_FLAGSTONE, color=PAL["water_glow"], uv_scale=0.55)
    for z in (-2.18, 0.0, 2.18):
        base.arch_rib((-3.55, 5.34, z), (3.55, 5.34, z), rise=0.62,
                      radius=0.085, mat=MAT_TRIM, color=PAL["trim"])
    for z in (-3.1, -1.1, 1.1, 3.1):
        water_sheet(0.0, -1.40, 5.90, z, 0.55, axis="x", glow=0.09)

    # east gallery and ladder
    deck_y = 3.42
    plank_deck(3.52, 0.0, 1.10, 6.50, deck_y, axis="z")
    for z in (-2.7, -1.3, 0.0, 1.3, 2.7):
        box((0.22, 0.34, 0.22), (3.02, deck_y - 0.17, z),
            mat=MAT_TRIM, color=PAL["trim"])
        box((0.07, 0.92, 0.07), (3.02, deck_y + 0.46, z),
            mat=MAT_IRON, color=PAL["iron"])
    for yy in (deck_y + 0.92, deck_y + 0.48):
        box((0.09, 0.07, 6.4), (3.02, yy, 0.0), mat=MAT_WOOD,
            color=PAL["plank_dark"])
    for s in (-1, 1):
        box((0.07, 3.1, 0.07), (3.30 + s * 0.32, 1.70, 2.92),
            mat=MAT_WOOD, color=PAL["plank_dark"])
    for i in range(8):
        box((0.40, 0.06, 0.09), (3.30, 0.30 + i * 0.36, 2.92),
            mat=MAT_WOOD, color=PAL["plank"])
    for u in (-2.1, 0.0, 2.1):
        base.lancet("E", u, 4.55, 6.05, hw=0.36, mat=MAT_ORGANIC,
                    color=PAL["glow_soft"])

    # half-submerged mossy piers inside the basin
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * 1.45, sz * 1.45
            cyl((x, -2.85, z), (x, 0.30, z), 0.34, 0.28, sides=10,
                mat=MAT_STONE, color=PAL["stone_wet"])
            box((0.72, 0.14, 0.72), (x, 0.36, z), mat=MAT_TRIM,
                color=PAL["trim"])
            moss_drape(x, 0.30, z, 0.34, 0.75)
            base.chain((x, 0.36, z), (x, 2.60, z))

    for (x, z) in ((-2.8, -2.6), (2.8, 2.6)):
        moss_drape(x, 0.05, z, 0.55, 1.2)
    for (x, z) in ((-2.72, 0.0), (2.72, 0.0), (0.0, -2.72), (0.0, 2.72)):
        moss_drape(x, 4.80, z, 0.4, 0.8)

    lantern(-2.72, 3.05, 0.0, hang_to=6.70)
    lantern(2.72, 3.05, 0.0, hang_to=6.70)
    lantern(0.0, 3.05, -2.72, hang_to=6.70)
    lantern(0.0, 3.05, 2.72, hang_to=6.70)

    mark("monster_spawn", 0.0, 0.0, -3.35)
    mark("loot_spawn", 3.55, deck_y + 0.06, 2.20)
    mark("light", 0.0, 6.20, 0.0)
    return "cis_basin_nave", "NSW", H + CEIL_T


def b_dock_deadend():
    """Subterranean boat landing with a moored skiff, pilings and a winch."""
    H = H_STD
    shell("S", H, gap=1.20, water_y=-1.10, bottom=-2.30,
          water_color=PAL["water_cool"], piers=True)

    # quay along the east wall and a landing at the south socket
    plank_deck(3.30, 0.0, 1.80, 6.80, 0.30, axis="z")
    plank_deck(0.60, 2.95, 3.60, 1.25, 0.30, axis="x")
    for (x, z) in ((2.45, -2.9), (2.45, -0.4), (2.45, 2.1),
                   (2.45, 3.0), (-1.1, 3.0)):
        cyl((x, -2.3, z), (x, 0.30, z), 0.13, 0.11, sides=8,
            mat=MAT_WOOD, color=PAL["plank_dark"])
    railing_line(2.42, -3.3, 2.42, -1.8, 0.30, posts=4)
    railing_line(2.42, 1.9, 2.42, 3.3, 0.30, posts=4)

    # pilings and cross braces
    for z in (-2.55, -1.25, 0.05, 1.35, 2.65):
        cyl((2.22, -2.30, z), (2.22, 1.80, z), 0.14, 0.12, sides=8,
            mat=MAT_WOOD, color=PAL["plank_dark"])
        cyl((2.22, 1.35, z), (2.22, 1.47, z), 0.17, 0.17, sides=8,
            mat=MAT_IRON, color=PAL["rust"])
    box((0.16, 0.18, 6.45), (2.22, 1.62, 0.0), mat=MAT_WOOD,
        color=PAL["plank_dark"])
    for z in (-2.55, 0.05, 2.65):
        box((0.16, 0.16, 1.5), (2.5, 0.96, z), rot=(0.0, 0.0, 0.5),
            mat=MAT_WOOD, color=PAL["plank_dark"])

    skiff(0.62, -0.94, 0.35, yaw=0.10)
    rope((2.08, -0.50, 0.52), (2.22, 1.20, 0.10), 0.026)
    rope((-0.75, -0.54, 0.36), (2.22, 1.10, 1.30), 0.024)
    rope((2.22, 1.10, 1.30), (2.22, 1.10, 2.65), 0.024)

    # winch crane on the north end of the quay
    crane_z = -3.05
    for s in (-1, 1):
        box((0.18, 2.55, 0.18), (3.10 + s * 0.36, 1.55, crane_z),
            rot=(0.0, 0.0, s * 0.10), mat=MAT_WOOD,
            color=PAL["plank_dark"])
    box((1.25, 0.20, 0.20), (3.10, 2.75, crane_z), mat=MAT_WOOD,
        color=PAL["plank_dark"])
    box((2.5, 0.16, 0.18), (2.30, 2.62, crane_z), mat=MAT_WOOD,
        color=PAL["plank_dark"])
    for s in (-1, 1):
        box((0.12, 0.12, 1.25), (1.35, 2.10, crane_z + s * 0.10),
            rot=(0.0, 0.55, 0.0), mat=MAT_WOOD, color=PAL["plank_dark"])
    cyl((1.25, 2.65, crane_z), (1.25, 1.10, crane_z), 0.035, 0.035,
        sides=5, mat=MAT_WOOD, color=PAL["rope"], cap_ends=False)
    torus(1.25, 0.98, crane_z, 0.20, 0.055, major=10, minor=4, axis="z",
          mat=MAT_IRON, color=PAL["rust"])
    torus(3.10, 2.45, crane_z + 0.30, 0.34, 0.05, major=12, minor=4,
          axis="z", mat=MAT_IRON, color=PAL["iron"])
    for i in range(4):
        a = math.tau * i / 4
        box((0.06, 0.32, 0.06), (3.10 + math.cos(a) * 0.18,
                                 2.45 + math.sin(a) * 0.18,
                                 crane_z + 0.30), mat=MAT_IRON,
            color=PAL["iron"])

    # cargo
    crate(3.48, 0.30, -1.55, 0.72, 0.18)
    crate(3.55, 1.02, -1.55, 0.52, -0.10)
    crate(3.45, 0.30, 1.55, 0.62, 0.35)
    barrel(3.55, 0.30, 2.45, 0.33, 0.82)
    barrel_lying(2.85, 0.32, -2.35, 0.82, 0.30, 0.25)
    sack(3.2, 0.30, 0.55, 0.34)
    sack(3.6, 0.30, 0.70, 0.30)
    crate(0.85, 0.30, 3.15, 0.55, -0.22)

    # blind arches, chains and wall dressing
    blind_arch("N", cu=0.0, hw=1.10, spring=1.35)
    for s in (-1, 1):
        base.chain((s * 0.55, 3.0, -3.58), (s * 0.55, 1.35, -3.58))
        box((0.16, 0.60, 0.16), (s * 0.55, 1.12, -3.56),
            mat=MAT_IRON, color=PAL["rust"])
    blind_arch("W", cu=-1.55, hw=0.80, spring=1.05)
    blind_arch("E", cu=1.55, hw=0.80, spring=1.05)
    for (x, z) in ((-3.3, -3.0), (-3.2, 2.8), (2.9, 2.9)):
        moss_drape(x, 0.05, z, 0.5, 0.9)
        moss_patch(x, z, 0.8, 0.6, 0.005)

    lantern(3.30, 2.66, -1.0, hang_to=4.16)
    lantern(0.62, 2.45, 0.35, hang_to=4.16)
    lantern(3.30, 2.66, 2.55, hang_to=4.16)
    mark("monster_spawn", 3.42, 0.30, 0.30)
    mark("loot_spawn", 0.62, -0.72, 0.35)
    return "cis_dock_deadend", "S", H + CEIL_T


def skiff(cx, water_y, cz, yaw=0.0, s=1.0):
    """Small moored clinker skiff built as a lofted closed hull."""
    ca, sa = math.cos(yaw), math.sin(yaw)

    def T(x, y, z):
        xx, zz = x * s, z * s
        return (cx + xx * ca - zz * sa, water_y + y,
                cz + xx * sa + zz * ca)

    stations = [(-1.60, 0.055), (-1.10, 0.40), (-0.20, 0.54),
                (0.72, 0.50), (1.26, 0.36), (1.62, 0.055)]
    top, bot = 0.58, -0.17
    rings = []
    for (x, w) in stations:
        bw = max(0.045, w * 0.62)
        rings.append([T(x, top, -w), T(x, top, w),
                      T(x, bot, bw), T(x, bot, -bw)])
    quads = []
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(4):
            if k == 0:
                # leave the top strip open: this is an open skiff, not a deck
                continue
            k2 = (k + 1) % 4
            quads.append([a[k], a[k2], b[k2], b[k]])
    quads.append(list(reversed(rings[0])))
    quads.append(rings[-1])
    base.solid(quads, "skiff_hull", mat=MAT_WOOD, color=PAL["plank"],
               uv_scale=0.8)
    # interior floor deck (keeps the basin water out of the hull)
    for (fx, fl, fw) in ((-0.95, 0.65, 0.44), (0.0, 1.35, 0.76),
                         (0.95, 0.65, 0.44)):
        box((fl, 0.06, fw), T(fx, 0.12, 0.0),
            rot=(0.0, yaw, 0.0), mat=MAT_WOOD, color=PAL["plank_wet"])
    # interior floor and thwarts
    for x in (-0.7, 0.1, 0.8):
        box((0.22, 0.07, 1.0), T(x, 0.14, 0.0),
            rot=(0.0, yaw, 0.0), mat=MAT_WOOD, color=PAL["plank_wet"])
    for x in (-0.62, 0.55):
        box((0.24, 0.09, 0.96), T(x, 0.34, 0.0),
            rot=(0.0, yaw, 0.0), mat=MAT_WOOD, color=PAL["plank"])
    # gunwale rails
    for s2 in (-1, 1):
        cyl(T(-1.45, 0.58, s2 * 0.10), T(1.45, 0.58, s2 * 0.10),
            0.045, 0.045, sides=5, mat=MAT_WOOD, color=PAL["plank_dark"],
            cap_ends=False)
    # oars and mooring bollard
    for s2 in (-1, 1):
        cyl(T(-0.3, 0.52, s2 * 0.55), T(1.5, 0.62, s2 * 0.8),
            0.035, 0.028, sides=5, mat=MAT_WOOD, color=PAL["plank"])
    base.chain(T(1.5, 0.55, 0.0), T(1.75, 0.25, 0.0))


def b_shrine_well():
    """Glowing bioluminescent spring shrine with a mossy ringed basin."""
    H = H_STD
    shell("S", H, gap=1.20, water_y=-0.45, bottom=-1.80,
          water_color=PAL["water_cool"])

    # tiered stone rings around the spring
    ring_slab(0.0, -1.80, -0.32, 0.0, 1.44, 1.76, segs=24,
              mat=MAT_TRIM, color=PAL["trim"])
    ring_slab(0.0, -0.70, -0.10, 0.0, 1.76, 2.16, segs=24,
              mat=MAT_TRIM, color=PAL["trim_warm"])
    ring_slab(0.0, -0.55, 0.06, 0.0, 2.16, 2.58, segs=24,
              mat=MAT_TRIM, color=PAL["trim"])
    ring_slab(0.0, -0.40, 0.16, 0.0, 2.58, 3.00, segs=24,
              mat=MAT_TRIM, color=PAL["trim_warm"])

    # animated spring surface (unit UV so the portal swirl is centred)
    base.plane([(-1.02, -0.445, 1.02), (1.02, -0.445, 1.02),
                (1.02, -0.445, -1.02), (-1.02, -0.445, -1.02)],
               mat=MAT_PORTAL, color=PAL["water_glow"], emissive=1.15,
               uv_mode="unit")
    torus(0.0, -0.36, 0.0, 1.42, 0.045, major=20, minor=5, axis="y",
          mat=MAT_ORGANIC, color=PAL["water_glow"], emissive=0.35)
    torus(0.0, -0.40, 0.0, 0.62, 0.035, major=14, minor=4, axis="y",
          mat=MAT_ORGANIC, color=PAL["glow"], emissive=0.45)

    # mossy boulders on the rings
    rng = base._Rng(0.47)
    for i in range(10):
        a = math.pi * 2.0 * i / 10.0 + 0.2
        rr = 1.95 + rng() * 0.65
        x, z = math.cos(a) * rr, math.sin(a) * rr
        base.ico((x, 0.10 + rng() * 0.08, z), 0.20 + rng() * 0.10,
                 subdiv=1, mat=MAT_STONE, color=PAL["moss_drape"])
    # bioluminescent crystals
    for i, a in enumerate((0.45, 1.55, 2.65, 3.85, 5.05)):
        rr = 2.35 if i % 2 == 0 else 2.68
        crystal(math.cos(a) * rr, 0.16, math.sin(a) * rr,
                h=0.55 + (i % 3) * 0.18, r=0.09, tilt=0.15,
                mark_light=False)
    for (x, z) in ((-2.6, -2.6), (2.6, -2.6), (-2.6, 2.6), (2.6, 2.6)):
        base.column(x, z, height=2.95, r=0.22, sides=10,
                    mat=MAT_TRIM, color=PAL["trim"])
        base.sphere((x, 3.12, z), 0.15, segs=8, rings=6,
                    mat=MAT_ORGANIC, color=PAL["glow"], emissive=1.6)
        mark("light", x, 3.28, z)

    # altar in the north niche
    blind_arch("N", cu=0.0, hw=1.15, spring=1.30,
               glow=PAL["glow_soft"])
    box((2.45, 0.36, 1.00), (0.0, 0.18, -3.22), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim"])
    box((2.65, 0.16, 1.16), (0.0, 0.44, -3.22), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    box((2.25, 0.12, 0.92), (0.0, 0.58, -3.22), bevel=0.02,
        mat=MAT_FLAGSTONE, color=PAL["floor_cool"])
    crystal(0.0, 0.62, -3.22, h=1.35, r=0.20, emissive=2.4)
    for s in (-1, 1):
        crystal(s * 0.82, 0.64, -3.30, h=0.50, r=0.08, emissive=1.7,
                mark_light=False)
        cyl((s * 0.82, 0.62, -3.30), (s * 0.82, 0.70, -3.30),
            0.07, 0.05, sides=6, mat=MAT_TRIM, color=PAL["trim"])
    for (x, z) in ((-2.9, 2.9), (2.9, 2.9)):
        moss_drape(x, 0.05, z, 0.5, 1.1)
    for (x, z) in ((-2.4, 0.4), (2.4, 0.4), (-1.3, 2.2), (1.3, 2.2)):
        moss_patch(x, z, 0.7, 0.55, 0.185)
    lantern(0.0, 2.90, 3.30, hang_to=4.16, mark_light=False)
    lantern(-2.95, 2.85, 0.0, hang_to=4.16, mark_light=False)
    lantern(2.95, 2.85, 0.0, hang_to=4.16, mark_light=False)

    mark("light", 0.0, 0.55, 0.0)
    mark("monster_spawn", 0.0, 0.16, 2.55)
    mark("loot_spawn", 0.0, 0.62, -3.22)
    return "cis_shrine_well", "S", H + CEIL_T


def b_cap_grate():
    """Border seal with a massive rusted drainage grate and masonry."""
    H = H_STD
    floor_hole(1.90, 1.42, color=PAL["floor_cool"])
    socket_walls("S", H)
    base.ceiling_slab(H)
    base.corner_piers(H, size=0.70)
    # sump walls, bottom and dark water
    hx, hz = 1.90, 1.42
    box((hx * 2.0 + 0.8, 1.45, 0.40), (0.0, -0.705, -(hz + 0.20)))
    box((hx * 2.0 + 0.8, 1.45, 0.40), (0.0, -0.705, (hz + 0.20)))
    box((0.40, 1.45, hz * 2.0), (-(hx + 0.20), -0.705, 0.0))
    box((0.40, 1.45, hz * 2.0), ((hx + 0.20), -0.705, 0.0))
    box((hx * 2.0 + 0.8, 0.30, hz * 2.0 + 0.8), (0.0, -1.50, 0.0),
        mat=MAT_STONE, color=PAL["stone_dark"])
    water_plane(1.86, -1.16, PAL["water_deep"], uv_scale=0.5)
    # grate bed
    for s in (-1, 1):
        box((4.00, 0.20, 0.16), (0.0, -0.20, s * 1.34), mat=MAT_IRON,
            color=PAL["rust"])
        box((0.16, 0.20, 2.84), (s * 1.88, -0.20, 0.0), mat=MAT_IRON,
            color=PAL["rust"])
    box((4.10, 0.16, 0.22), (0.0, -0.04, -1.42), mat=MAT_IRON,
        color=PAL["rust"])
    box((4.10, 0.16, 0.22), (0.0, -0.04, 1.42), mat=MAT_IRON,
        color=PAL["rust"])
    box((0.22, 0.16, 3.00), (-1.96, -0.04, 0.0), mat=MAT_IRON,
        color=PAL["rust"])
    box((0.22, 0.16, 3.00), (1.96, -0.04, 0.0), mat=MAT_IRON,
        color=PAL["rust"])
    for i in range(9):
        z = -1.28 + i * 0.32
        box((3.72, 0.10, 0.075), (0.0, -0.02, z), mat=MAT_IRON,
            color=PAL["rust"], uv_scale=1.2)
    for i in range(7):
        x = -1.71 + i * 0.57
        box((0.085, 0.10, 2.68), (x, 0.035, 0.0), mat=MAT_IRON,
            color=PAL["iron_dark"], uv_scale=1.2)
    for (x, z) in ((-1.83, -1.30), (1.83, -1.30),
                   (-1.83, 1.30), (1.83, 1.30)):
        base.sphere((x, 0.05, z), 0.10, segs=6, rings=4,
                    mat=MAT_IRON, color=PAL["rust"])

    # vertical outfall grate in the sealed north arch
    blind_arch("N", cu=0.0, hw=1.20, spring=1.05)
    for i in range(9):
        x = -1.05 + i * 0.2625
        box((0.055, 2.05, 0.06), (x, 1.06, -3.555), mat=MAT_IRON,
            color=PAL["rust"])
    for yy in (0.20, 0.90, 1.60, 2.10):
        box((2.26, 0.06, 0.06), (0.0, yy, -3.545), mat=MAT_IRON,
            color=PAL["rust"])
    box((2.35, 2.75, 0.10), (0.0, 1.02, -3.62), mat=MAT_STONE,
        color=PAL["stone_dark"])

    # masonry buttresses and iron bands
    for sx in (-1, 1):
        box((0.62, H, 0.42), (sx * 3.60, H * 0.5, 0.0), bevel=0.03,
            mat=MAT_STONE, color=PAL["brick"])
        for yy in (0.55, 1.75, 2.95):
            box((2.20, 0.09, 0.10), (sx * 2.60, yy, -3.64),
                mat=MAT_IRON, color=PAL["rust"])
        base.chain((sx * 2.65, 3.30, -3.55), (sx * 2.65, 2.30, -3.55))
    for (x, z) in ((-3.3, 3.1), (3.3, 3.1), (-2.9, -2.7)):
        moss_drape(x, 0.05, z, 0.55, 1.0)
    for (x, z) in ((-2.7, 3.1), (2.7, 3.1), (0.0, 2.3)):
        moss_patch(x, z, 0.8, 0.55, 0.008)
    lantern(3.35, 2.78, 2.80, hang_to=4.16)
    lantern(-3.35, 2.78, 2.80, hang_to=4.16)

    mark("monster_spawn", 0.0, 0.02, 2.55)
    mark("loot_spawn", 2.85, 0.02, 2.85)
    return "cis_cap_grate", "S", H + CEIL_T


def b_stair_pump():
    """Vertical pump-tower with a timber spiral walkway and iron pipes."""
    H = H_NAVE
    shell("NS", H, gap=1.20, water_y=-1.20, bottom=-2.55,
          water_color=PAL["water_cool"], piers=True)

    # main pump barrel and intake
    cyl((0.0, -1.20, 0.0), (0.0, 6.55, 0.0), 0.54, 0.48, sides=12,
        mat=MAT_IRON, color=PAL["iron_dark"])
    cyl((0.0, -1.20, 0.0), (0.0, -0.72, 0.0), 0.78, 0.56, sides=12,
        mat=MAT_IRON, color=PAL["rust"])
    for yy in (0.28, 1.55, 2.90, 4.30, 5.70):
        cyl((0.0, yy - 0.075, 0.0), (0.0, yy + 0.075, 0.0), 0.64, 0.64,
            sides=12, mat=MAT_IRON, color=PAL["iron"])
    box((1.48, 1.18, 1.48), (0.0, 1.82, 0.0), bevel=0.05,
        mat=MAT_IRON, color=PAL["iron_dark"])
    box((1.60, 0.14, 1.60), (0.0, 2.46, 0.0), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    for (x, z) in ((0.66, 0.66), (-0.66, 0.66),
                   (0.66, -0.66), (-0.66, -0.66)):
        base.sphere((x, 1.95, z), 0.075, segs=6, rings=4,
                    mat=MAT_IRON, color=PAL["rust"])
    torus(0.0, 1.95, 0.80, 0.36, 0.06, major=12, minor=4, axis="z",
          mat=MAT_IRON, color=PAL["iron"])

    # spiral timber walkway: 30 treads, one full turn
    n = 30
    r_tread = 1.72
    for i in range(n):
        a = math.pi * 0.5 + math.tau * i / n
        yy = 0.24 + i * 0.175
        x = math.cos(a) * r_tread
        z = math.sin(a) * r_tread
        box((0.86, 0.075, 0.50), (x, yy, z),
            rot=(0.0, a + math.pi * 0.5, 0.0), bevel=0.008,
            mat=MAT_WOOD, color=PAL["plank"], uv_scale=0.9,
            seed=(i * 0.13) % 1.0)
        if i % 3 == 0:
            box((0.07, 0.90, 0.07),
                (math.cos(a) * 2.24, yy + 0.45, math.sin(a) * 2.24),
                mat=MAT_WOOD, color=PAL["plank_dark"])
        if i % 4 == 0:
            cyl((math.cos(a) * 0.52, yy - 0.18, math.sin(a) * 0.52),
                (math.cos(a) * 1.50, yy - 0.02, math.sin(a) * 1.50),
                0.035, 0.035, sides=4, mat=MAT_IRON, color=PAL["iron"])
    # spiral handrail
    for i in range(0, n, 3):
        a0 = math.pi * 0.5 + math.tau * i / n
        a1 = math.pi * 0.5 + math.tau * min(i + 3, n - 1) / n
        y0, y1 = 0.24 + i * 0.175 + 0.84, 0.24 + min(i + 3, n - 1) * 0.175 + 0.84
        cyl((math.cos(a0) * 2.24, y0, math.sin(a0) * 2.24),
            (math.cos(a1) * 2.24, y1, math.sin(a1) * 2.24),
            0.038, 0.038, sides=5, mat=MAT_WOOD, color=PAL["plank_dark"],
            cap_ends=False)

    # bottom and top landings
    plank_deck(0.0, 2.45, 1.30, 1.70, 0.12, axis="x")
    plank_deck(0.0, 2.00, 1.40, 1.50, 5.48, axis="x")
    for (x, z) in ((-0.62, 2.65), (0.62, 2.65)):
        cyl((x, 0.0, z), (x, 5.42, z), 0.10, 0.09, sides=6,
            mat=MAT_WOOD, color=PAL["plank_dark"])
    railing_line(-0.66, 1.25, -0.66, 2.75, 5.48, posts=3)
    railing_line(0.66, 1.25, 0.66, 2.75, 5.48, posts=3)
    railing_line(-0.66, 2.75, 0.66, 2.75, 5.48, posts=3)

    # wall pipes and valve wheels
    for s in (-1, 1):
        x = s * 3.30
        cyl((x, 4.55, -3.20), (x, 4.55, 3.20), 0.15, 0.15, sides=10,
            mat=MAT_IRON, color=PAL["iron_dark"])
        for zz in (-2.50, -0.80, 0.90, 2.60):
            cyl((x, 4.50, zz), (x, 4.60, zz), 0.21, 0.21, sides=10,
                mat=MAT_IRON, color=PAL["iron"])
        cyl((x, 4.55, 3.20), (x, 1.30, 3.20), 0.15, 0.13, sides=10,
            mat=MAT_IRON, color=PAL["iron_dark"])
        base.sphere((x, 4.55, -3.20), 0.18, segs=8, rings=6,
                    mat=MAT_IRON, color=PAL["iron"])
        torus(x, 4.55, 0.0, 0.34, 0.05, major=12, minor=4, axis="x",
              mat=MAT_IRON, color=PAL["iron"])
        for k in range(4):
            a = math.tau * k / 4
            box((0.06, 0.30, 0.06),
                (x + 0.02, 4.55 + math.cos(a) * 0.18,
                 math.sin(a) * 0.18), mat=MAT_IRON, color=PAL["iron"])
    for (a, y) in ((0.4, 1.35), (2.5, 3.05), (4.7, 4.75)):
        x, z = math.cos(a) * 0.70, math.sin(a) * 0.70
        box((0.12, 0.12, 0.36), (x, y, z), mat=MAT_IRON,
            color=PAL["iron"])
        lantern(x * 1.5, y + 0.28, z * 1.5)
    for (x, z) in ((-3.1, -3.0), (3.1, 3.0), (0.0, -3.0)):
        moss_drape(x, 0.05, z, 0.5, 1.0)
    moss_drape(0.0, 1.55, 0.0, 0.4, 1.4)

    mark("monster_spawn", 0.0, 0.12, 3.15)
    mark("loot_spawn", 0.0, 5.55, 2.50)
    mark("light", 0.0, 5.60, 2.50)
    return "cis_stair_pump", "NS", H + CEIL_T


def b_bridge_chasm():
    """Narrow timber suspension bridge over a deep dark sump."""
    H = H_STD
    shell("NS", H, gap=1.20, water_y=-2.20, bottom=-3.90,
          water_color=PAL["water_deep"], bottom_color=PAL["stone_dark"])

    # bridge deck: sagging plank treads
    for i in range(18):
        z = -3.05 + i * 0.34
        t = z / 3.05
        y = 0.10 - 0.30 * (1.0 - t * t)
        if i in (8, 9):
            continue
        dz = 0.28 * 2.0 * z / (3.05 * 3.05)
        pitch = -math.atan(dz)
        box((1.02, 0.08, 0.30), (0.0, y, z), rot=(pitch, 0.0, 0.0),
            bevel=0.006, mat=MAT_WOOD, color=PAL["plank"],
            uv_scale=0.9, seed=(i * 0.17) % 1.0)
    # dangling broken tread
    box((0.45, 0.07, 0.28), (0.28, -0.28, 0.18),
        rot=(1.15, 0.0, 0.35), mat=MAT_WOOD, color=PAL["plank_wet"])
    rope((0.0, 0.10, 0.18), (0.28, -0.10, 0.20), 0.02)

    # two hand cables with suspenders
    for s in (-1, 1):
        prev = None
        for i in range(13):
            z = -3.30 + i * (6.60 / 12.0)
            t = z / 3.30
            y = 1.26 - 0.28 * (1.0 - t * t)
            p = (s * 0.64, y, z)
            if prev is not None:
                cyl(prev, p, 0.028, 0.028, sides=5, mat=MAT_WOOD,
                    color=PAL["rope"], cap_ends=False)
            prev = p
        for i in range(0, 18, 2):
            zz = -3.05 + i * 0.34
            t = zz / 3.05
            yd = 0.10 - 0.30 * (1.0 - t * t)
            yc = 1.26 - 0.28 * (1.0 - t * t)
            cyl((s * 0.52, yd + 0.04, zz), (s * 0.64, yc, zz),
                0.016, 0.016, sides=4, mat=MAT_WOOD,
                color=PAL["rope"], cap_ends=False)

    # anchor posts and stone blocks at both ends
    for sz in (-1, 1):
        for sx in (-1, 1):
            x, z = sx * 0.80, sz * 3.42
            box((0.62, 0.26, 0.62), (x, 0.13, z), bevel=0.03,
                mat=MAT_TRIM, color=PAL["trim"])
            box((0.18, 1.70, 0.18), (x, 0.95, z), mat=MAT_WOOD,
                color=PAL["plank_dark"])
            torus(x, 1.55, z, 0.14, 0.04, major=8, minor=4, axis="z",
                  mat=MAT_IRON, color=PAL["rust"])
            rope((x, 1.52, z), (sx * 0.64, 1.24, sz * 3.30), 0.026)
    box((2.45, 0.20, 0.55), (0.0, 0.10, -3.40), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    box((2.45, 0.20, 0.55), (0.0, 0.10, 3.40), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])

    # dangling chains and moss in the abyss
    for (x, z) in ((-2.3, -1.4), (2.1, 0.8), (-1.6, 2.1), (2.6, -2.6)):
        base.chain((x, 4.10, z), (x, -0.40, z))
    for (x, z) in ((-3.2, -2.8), (3.2, 2.8), (-3.0, 2.4), (3.0, -2.4)):
        moss_drape(x, 0.05, z, 0.5, 1.2)
    for z in (-2.4, 2.4):
        base.arch_rib((-3.30, 3.50, z), (3.30, 3.50, z), rise=0.38,
                      radius=0.055, mat=MAT_TRIM, color=PAL["trim"])
    # The south lantern hangs above the arch it lights: centred in
    # the doorway at head height it blocked the opening it marks.
    lantern(0.0, 3.35, 3.34, hang_to=4.16)
    lantern(-2.90, 2.75, -2.80, hang_to=4.16)
    lantern(2.90, 2.75, 2.80, hang_to=4.16)

    mark("monster_spawn", 0.0, 0.10, 2.55)
    mark("loot_spawn", 0.0, -0.20, 0.0)
    return "cis_bridge_chasm", "NS", H + CEIL_T


def b_vault_sunken():
    """Flooded treasury alcove with a raised dais, circular vault and chests."""
    H = H_STD
    shell("S", H, gap=1.20, water_y=-0.80, bottom=-2.05,
          water_color=PAL["water_cool"], piers=True)

    # dais
    box((3.80, 1.45, 2.60), (0.0, -0.225, -2.00), bevel=0.04,
        mat=MAT_STONE, color=PAL["stone_wet"], uv_scale=0.55)
    box((4.02, 0.16, 2.82), (0.0, 0.58, -2.00), bevel=0.03,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    for i, (zc, top) in enumerate(((-0.48, 0.30), (-0.15, 0.10))):
        box((2.95, top + 0.95, 0.34), (0.0, (top - 0.95) * 0.5, zc),
            bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])
    # stone bridge from the south socket
    box((1.45, 0.30, 3.05), (0.0, -0.03, 1.52), bevel=0.02,
        mat=MAT_FLAGSTONE, color=PAL["floor_cool"], uv_scale=0.4)
    for s in (-1, 1):
        box((0.15, 0.44, 3.05), (s * 0.80, 0.20, 1.52), bevel=0.02,
            mat=MAT_TRIM, color=PAL["trim"])
        for z in (0.35, 1.55, 2.75):
            box((0.24, 0.62, 0.24), (s * 0.80, 0.24, z), bevel=0.02,
                mat=MAT_TRIM, color=PAL["trim_warm"])
    box((0.50, 1.55, 0.50), (0.0, -0.75, 2.40), mat=MAT_STONE,
        color=PAL["stone_dark"])

    # circular treasury door in the north wall
    base.cyl((0.0, 1.48, -3.62), (0.0, 1.48, -3.48), 1.06, 1.06,
             sides=20, mat=MAT_IRON, color=PAL["iron_dark"])
    torus(0.0, 1.48, -3.60, 1.18, 0.115, major=20, minor=6, axis="z",
          mat=MAT_TRIM, color=PAL["trim"])
    for i in range(12):
        a = math.tau * i / 12
        base.sphere((math.cos(a) * 0.92, 1.48 + math.sin(a) * 0.92, -3.46),
                    0.055, segs=6, rings=4, mat=MAT_IRON, color=PAL["rust"])
    torus(0.0, 1.38, -3.44, 0.22, 0.04, major=10, minor=4, axis="z",
          mat=MAT_IRON, color=PAL["gold"])
    for s in (-1, 1):
        box((0.16, 0.24, 0.18), (s * 0.88, 1.48, -3.42),
            mat=MAT_IRON, color=PAL["iron"])
        box((0.22, 1.55, 0.24), (s * 1.32, 1.50, -3.56),
            bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])

    # chests and scattered coin
    chest(-1.15, 0.60, -2.20, yaw=0.08, w=1.00, open_lid=True, gold=True)
    chest(0.10, 0.60, -2.62, yaw=-0.05, w=0.88, open_lid=False)
    chest(1.22, 0.60, -2.15, yaw=0.10, w=0.94, open_lid=False, gold=True)
    gold_coins(-0.7, -1.55, 0.62, 9, 0.35, 0.41)
    gold_coins(0.9, -1.9, 0.62, 7, 0.30, 0.77)

    # wall niches with urns and shelves
    for f in ("E", "W"):
        blind_arch(f, cu=0.0, hw=0.80, spring=1.05)
        m = base.wall_map(f)
        box((0.28, 0.10, 1.70), (m(0.0, 0.95, WALL_T + 0.20)),
            mat=MAT_TRIM, color=PAL["trim"])
        for u in (-0.42, 0.42):
            base.cyl((m(u, 1.04, WALL_T + 0.18)),
                     (m(u, 1.36, WALL_T + 0.18)),
                     0.16, 0.10, sides=8, mat=MAT_TRIM,
                     color=PAL["bone"])
    for (x, z) in ((-3.1, 3.1), (3.1, 3.1), (-2.9, 0.2), (2.9, 0.2)):
        moss_drape(x, 0.05, z, 0.5, 1.1)
    for (x, z) in ((-1.4, 2.1), (1.4, 2.1)):
        water_sheet(x, -0.80, 4.16, z, 0.5, axis="x", glow=0.06)
        ripple(x, -0.78, z, 0.28)
    lantern(-3.05, 2.76, -1.2, hang_to=4.16)
    lantern(3.05, 2.76, -1.2, hang_to=4.16)
    lantern(0.0, 2.72, 2.55, hang_to=4.16)

    mark("monster_spawn", 0.0, 0.13, 2.55)
    mark("loot_spawn", 0.10, 0.68, -2.62)
    mark("light", 0.0, 1.52, -3.30)
    return "cis_vault_sunken", "S", H + CEIL_T


def b_store_corner():
    """Damp barrel-and-crate storeroom on raised plank decking."""
    H = H_STD
    shell("NE", H, gap=1.20, water_y=None, floor_color=PAL["floor_cool"])

    plank_deck(-1.70, 1.80, 3.40, 3.20, 0.24, axis="z")
    plank_deck(-2.90, -1.30, 1.05, 2.80, 0.24, axis="z")
    for (x, z) in ((-3.25, 0.30), (-0.15, 3.30), (-3.25, 3.30),
                   (-3.25, -2.60), (-2.35, 0.25)):
        box((0.16, 0.24, 0.16), (x, 0.12, z), mat=MAT_WOOD,
            color=PAL["plank_dark"])
    box((1.10, 0.15, 0.34), (0.28, 0.075, 1.30), mat=MAT_WOOD,
        color=PAL["plank_dark"])
    box((0.34, 0.15, 1.10), (-1.40, 0.075, 0.08), mat=MAT_WOOD,
        color=PAL["plank_dark"])

    # shelves on the solid south and west walls
    for yy in (1.25, 2.10):
        box((3.55, 0.12, 0.42), (-1.45, yy, 3.30), bevel=0.01,
            mat=MAT_WOOD, color=PAL["plank"])
        box((0.42, 0.12, 2.60), (-3.30, yy, 1.95), bevel=0.01,
            mat=MAT_WOOD, color=PAL["plank"])
        for s in (-1, 1):
            box((0.08, 0.36, 0.30), (-1.45 + s * 1.55, yy - 0.22, 3.30),
                mat=MAT_IRON, color=PAL["iron"])
            box((0.30, 0.36, 0.08), (-3.30, yy - 0.22, 1.95 + s * 1.05),
                mat=MAT_IRON, color=PAL["iron"])
    for x in (-2.75, -1.95, -1.15, -0.35):
        barrel(x, 1.31, 3.14, 0.23, 0.58)
    for x in (-2.55, -1.75, -0.95):
        crate(x, 2.16, 3.14, 0.42, yaw=0.1 * x)

    # cargo on the deck
    crate(-2.55, 0.24, 2.55, 0.82, 0.18)
    crate(-1.72, 0.24, 2.34, 0.62, -0.22)
    crate(-2.55, 1.06, 2.55, 0.50, 0.42)
    barrel(-0.85, 0.24, 2.60, 0.36, 0.92)
    barrel(-1.55, 0.24, 1.65, 0.30, 0.78)
    barrel_lying(-2.80, 0.30, 0.95, 0.80, 0.30, 1.35)
    crate(-0.55, 0.24, 0.95, 0.68, 0.55)
    crate(0.35, 0.00, 3.35, 0.60, -0.3)
    barrel(3.35, 0.00, 2.55, 0.32, 0.82)
    barrel(3.45, 0.00, 1.70, 0.28, 0.72)
    crate(3.30, 0.00, -2.95, 0.66, 0.22)
    barrel(-3.35, 0.00, -2.95, 0.33, 0.86)
    sack(-1.10, 0.24, 0.55, 0.32)
    sack(-0.55, 0.24, 2.90, 0.30)

    # workbench
    box((1.55, 0.12, 0.72), (0.35, 0.96, 1.05), bevel=0.02,
        mat=MAT_WOOD, color=PAL["plank"])
    for (x, z) in ((-0.32, 0.78), (1.02, 0.78), (-0.32, 1.32), (1.02, 1.32)):
        box((0.10, 0.86, 0.10), (x, 0.43, z), mat=MAT_WOOD,
            color=PAL["plank_dark"])
    for s in (-1, 1):
        cyl((0.05, 1.07, 1.05 + s * 0.15), (0.05, 1.07, 1.05 + s * 0.30),
            0.035, 0.03, sides=4, mat=MAT_IRON, color=PAL["iron"])
    box((0.55, 0.05, 0.12), (-0.1, 1.10, 1.12), mat=MAT_IRON,
        color=PAL["rust"])

    # rope coils
    for (x, z) in ((-1.0, 1.65), (2.95, 3.25)):
        torus(x, 0.28 if x < 0 else 0.04, z, 0.22, 0.045, major=10, minor=4,
              axis="y", mat=MAT_WOOD, color=PAL["rope"])
    # standing barrels
    barrel(0.95, 0.24, 1.95, 0.30, 0.80)
    # damp puddles and moss
    for (x, z, w, d) in ((2.2, -2.6, 1.4, 0.9), (0.4, 0.1, 1.0, 0.8),
                         (-2.2, -2.2, 0.8, 0.7)):
        base.plane([(x - w * 0.5, 0.006, z + d * 0.5),
                    (x + w * 0.5, 0.006, z + d * 0.5),
                    (x + w * 0.5, 0.006, z - d * 0.5),
                    (x - w * 0.5, 0.006, z - d * 0.5)],
                   mat=MAT_FLAGSTONE, color=PAL["water_cool"], uv_scale=0.7)
    for (x, z) in ((-3.3, -3.2), (3.2, 3.2), (0.0, 3.3)):
        moss_drape(x, 0.05, z, 0.5, 0.9)
    for (x, z) in ((-3.0, 2.8), (3.0, -3.0)):
        moss_patch(x, z, 0.8, 0.6, 0.008)
    lantern(0.35, 2.72, 2.45, hang_to=4.16)
    lantern(3.30, 2.72, -1.20, hang_to=4.16)

    mark("monster_spawn", 1.85, 0.0, -1.30)
    mark("loot_spawn", -1.70, 0.24, 2.35)
    return "cis_store_corner", "NE", H + CEIL_T


def b_rotunda_well():
    """Octagonal vaulted cistern rotunda with a glowing whirlpool ring."""
    H = H_NAVE
    shell("NSEW", H, gap=1.60, water_y=-1.50, bottom=-2.85,
          water_color=PAL["water_cool"])

    # octagonal stone ledge standing in the basin
    ring_slab(0.0, -2.85, 0.28, 0.0, 1.90, 3.00, segs=8,
              mat=MAT_TRIM, color=PAL["trim"])
    for i in range(8):
        a = math.pi / 8.0 + math.tau * i / 8.0
        x, z = math.cos(a) * 2.55, math.sin(a) * 2.55
        base.column(x, z, height=5.72, r=0.28, sides=10,
                    mat=MAT_TRIM, color=PAL["trim"])
        moss_drape(x, 0.30, z, 0.32, 0.9)

    # arches around the octagon and ribs to the boss
    for i in range(8):
        a0 = math.pi / 8.0 + math.tau * i / 8.0
        a1 = math.pi / 8.0 + math.tau * (i + 1) / 8.0
        p0 = (math.cos(a0) * 2.55, 5.10, math.sin(a0) * 2.55)
        p1 = (math.cos(a1) * 2.55, 5.10, math.sin(a1) * 2.55)
        base.arch_rib(p0, p1, rise=0.34, radius=0.065,
                      mat=MAT_TRIM, color=PAL["trim"])
        base.arch_rib((p0[0], 5.70, p0[2]), (0.0, 6.55, 0.0), rise=0.24,
                      radius=0.055, mat=MAT_TRIM, color=PAL["trim"])
    base.boss(0.0, 6.58, 0.0, 0.50)

    # whirlpool surface
    water_plane(2.56, -1.50, PAL["water_cool"], uv_scale=0.3)
    oct_pts = []
    for i in range(8):
        a = math.pi / 8.0 + math.tau * i / 8.0
        oct_pts.append((math.cos(a) * 1.78, -1.49, math.sin(a) * 1.78))
    base.plane(oct_pts, mat=MAT_PORTAL, color=PAL["water_glow"],
               emissive=1.15, uv_mode="unit")
    torus(0.0, -1.46, 0.0, 1.18, 0.05, major=20, minor=5, axis="y",
          mat=MAT_ORGANIC, color=PAL["water_glow"], emissive=0.4)
    torus(0.0, -1.44, 0.0, 0.58, 0.04, major=14, minor=4, axis="y",
          mat=MAT_ORGANIC, color=PAL["glow"], emissive=0.5)
    cyl((0.0, -2.35, 0.0), (0.0, -1.52, 0.0), 0.16, 0.60, sides=12,
        mat=MAT_FLAGSTONE, color=PAL["water_deep"])

    # benches and lanterns
    for (x, z, yaw) in ((-2.55, 0.0, 0.0), (2.55, 0.0, 0.0)):
        box((0.55, 0.36, 1.30), (x, 0.46, z), rot=(0.0, yaw, 0.0),
            bevel=0.02, mat=MAT_TRIM, color=PAL["trim_warm"])
    for i in range(4):
        a = math.tau * i / 4.0
        lantern(math.cos(a) * 2.85, 3.35, math.sin(a) * 2.85,
                hang_to=6.70)
    for i in range(8):
        a = math.pi / 8.0 + math.tau * i / 8.0
        if i % 2 == 0:
            moss_drape(math.cos(a) * 3.05, 0.30, math.sin(a) * 3.05,
                       0.35, 0.8)
    for (x, z) in ((-3.2, -3.2), (3.2, -3.2), (-3.2, 3.2), (3.2, 3.2)):
        moss_patch(x, z, 0.7, 0.55, 0.008)

    mark("light", 0.0, 0.65, 0.0)
    mark("monster_spawn", 0.0, 0.28, 2.35)
    mark("loot_spawn", -1.90, 0.30, -1.90)
    return "cis_rotunda_well", "NSEW", H + CEIL_T


def b_cells_t():
    """Flooded gaol T-junction with half-submerged iron cell bars."""
    H = H_STD
    shell("NEW", H, gap=1.20, water_y=-0.60, bottom=-1.80,
          water_color=PAL["water_cool"], piers=True)

    # cell block along the solid south wall
    parts = (-2.85, -0.95, 0.95, 2.85)
    for x in parts:
        box((0.20, H, 1.00), (x, H * 0.5, 3.15), bevel=0.02,
            mat=MAT_STONE, color=PAL["stone_wet"])
    for cx in (-1.90, 0.0, 1.90):
        for i in range(10):
            x = cx - 0.90 + i * 0.20
            box((0.055, 3.10, 0.055), (x, 0.95, 2.70),
                mat=MAT_IRON, color=PAL["rust"])
        for yy in (-0.22, 1.05, 2.32):
            box((1.86, 0.06, 0.06), (cx, yy, 2.70),
                mat=MAT_IRON, color=PAL["rust"])
        box((1.95, 0.28, 0.20), (cx, 2.64, 2.70), bevel=0.02,
            mat=MAT_IRON, color=PAL["iron_dark"])
        box((0.24, 0.28, 0.12), (cx + 0.72, 1.10, 2.66),
            mat=MAT_IRON, color=PAL["iron"])
        torus(cx + 0.72, 1.10, 2.60, 0.08, 0.022, major=8, minor=4,
              axis="z", mat=MAT_IRON, color=PAL["iron"])
    # cell interiors: chains, bones, straw
    for cx in (-1.90, 0.0, 1.90):
        base.chain((cx, 4.10, 3.20), (cx + 0.25, 1.20, 3.35))
        box((0.45, 0.10, 0.45), (cx - 0.22, 0.05, 3.30),
            mat=MAT_FOLIAGE, color=PAL["straw"])
        base.ico((cx + 0.35, 0.12, 3.30), 0.14, subdiv=1,
                 mat=MAT_STONE, color=PAL["bone_wet"])
        base.ico((cx + 0.12, 0.10, 3.42), 0.10, subdiv=1,
                 mat=MAT_STONE, color=PAL["bone_wet"])
    box((1.30, 0.06, 0.08), (0.35, 0.22, 3.30), rot=(0.0, 0.4, 0.3),
        mat=MAT_STONE, color=PAL["bone_wet"])

    # T walkway across the flooded corridor
    plank_bridge(0.0, 0.42, 6.55, 1.36, "x", 0.13)
    plank_bridge(0.0, -1.73, 2.94, 1.36, "z", 0.13)
    railing_line(-3.20, 1.10, -0.72, 1.10, 0.13, posts=4)
    railing_line(0.72, 1.10, 3.20, 1.10, 0.13, posts=4)
    railing_line(-3.20, -0.26, -0.75, -0.26, 0.13, posts=3)
    railing_line(0.75, -0.26, 3.20, -0.26, 0.13, posts=3)
    railing_line(-0.75, -3.20, -0.75, -0.26, 0.13, posts=5)
    railing_line(0.75, -3.20, 0.75, -0.26, 0.13, posts=5)

    # stone drain mouth and hanging chains
    blind_arch("S", cu=0.0, hw=1.30, spring=0.95)
    for (x, z) in ((-2.9, -2.7), (2.9, -2.7)):
        base.chain((x, 4.10, z), (x, 1.05, z))
        box((0.14, 0.50, 0.14), (x, 0.80, z), mat=MAT_IRON,
            color=PAL["rust"])
    for z in (-2.0, 0.0, 2.0):
        base.arch_rib((-3.30, 3.50, z), (3.30, 3.50, z), rise=0.36,
                      radius=0.055, mat=MAT_TRIM, color=PAL["trim"])
    for (x, z) in ((-2.7, 0.9), (2.7, 0.9), (0.0, -2.5)):
        moss_drape(x, 0.05, z, 0.45, 0.9)
    for (x, z) in ((-1.4, 1.9), (1.6, 1.6), (0.0, -1.6)):
        moss_patch(x, z, 0.7, 0.55, -0.595)
    lantern(-2.90, 2.76, -2.30, hang_to=4.16)
    lantern(2.90, 2.76, -2.30, hang_to=4.16)
    lantern(0.0, 2.72, 1.90, hang_to=4.16)

    mark("monster_spawn", 0.0, 0.13, -0.30)
    mark("loot_spawn", 0.15, 0.06, 3.30)
    return "cis_cells_t", "NEW", H + CEIL_T


def b_culvert_cross():
    """Four-way low-vault brick culvert junction with stepping piers."""
    H = H_STD
    shell("NSEW", H, gap=1.20, water_y=-0.90, bottom=-2.25,
          water_color=PAL["water_cool"], wall_color=PAL["brick"],
          basin_wall_color=PAL["brick_dark"])

    # central support pier and crossing barrel vaults
    box((1.50, 5.43, 1.50), (0.0, 0.465, 0.0), bevel=0.04,
        mat=MAT_STONE, color=PAL["brick_dark"])
    box((1.72, 0.16, 1.72), (0.0, 3.10, 0.0), bevel=0.02,
        mat=MAT_TRIM, color=PAL["brick"])
    vault_surface(0.0, 0.0, "z", 2.24, 2.32, 0.88, 8.36, segs=8,
                  rings=10, thickness=0.16, mat=MAT_STONE,
                  color=PAL["brick"])
    vault_surface(0.0, 0.0, "x", 2.24, 2.32, 0.88, 8.36, segs=8,
                  rings=10, thickness=0.16, mat=MAT_STONE,
                  color=PAL["brick"])
    for z in (-3.20, -1.60, -0.68, 0.68, 1.60, 3.20):
        base.arch_rib((-2.24, 2.34, z), (2.24, 2.34, z), rise=0.86,
                      radius=0.05, mat=MAT_TRIM, color=PAL["brick_dark"])
    for x in (-3.20, -1.60, -0.68, 0.68, 1.60, 3.20):
        base.arch_rib((x, 2.34, -2.24), (x, 2.34, 2.24), rise=0.86,
                      radius=0.05, mat=MAT_TRIM, color=PAL["brick_dark"])

    # stepping piers on the cross
    for (x, z) in ((1.35, 0.0), (-1.35, 0.0), (2.55, 0.0), (-2.55, 0.0),
                   (0.0, 1.35), (0.0, -1.35), (0.0, 2.55), (0.0, -2.55)):
        r = 0.48
        top = 0.05
        cyl((x, -2.25, z), (x, top, z), r, r * 0.92, sides=10,
            mat=MAT_TRIM, color=PAL["brick"])
        box((r * 1.6, 0.10, r * 1.6), (x, top + 0.02, z),
            bevel=0.02, mat=MAT_TRIM, color=PAL["trim"])

    for (x, z) in ((-2.8, -2.8), (2.8, -2.8), (-2.8, 2.8), (2.8, 2.8)):
        moss_drape(x, 0.03, z, 0.5, 1.0)
    for (x, z) in ((-1.6, 1.6), (1.6, -1.6), (0.0, 2.2), (-2.2, 0.0)):
        moss_patch(x, z, 0.7, 0.55, -0.895)
    for (x, z) in ((-2.8, -2.8), (2.8, 2.8)):
        water_sheet(x, -0.90, 2.25, z, 0.5, axis="x", glow=0.06)
        ripple(x, -0.88, z, 0.25)
    lantern(-2.95, 2.66, -2.95, hang_to=4.16)
    lantern(2.95, 2.66, 2.95, hang_to=4.16)
    lantern(0.0, 2.66, -2.95, hang_to=4.16)

    mark("monster_spawn", 0.0, 0.12, -1.35)
    mark("loot_spawn", 1.35, 0.12, 0.0)
    return "cis_culvert_cross", "NSEW", H + CEIL_T


def b_boss_reservoir():
    """Grand Cistern Eel sanctum: amphitheatre, idol, crystals and gallery."""
    H = H_NAVE
    shell("S", H, gap=1.80, water_y=-1.30, bottom=-2.80,
          water_color=PAL["water_cool"], piers=True)

    # amphitheatre steps rising out of the water
    for (r_in, r_out, top) in ((1.00, 1.42, -0.92),
                               (1.42, 1.82, -0.52),
                               (1.82, 2.18, -0.14),
                               (2.18, 2.40, 0.06)):
        ring_slab(0.0, -1.65, top, 0.0, r_in, r_out, segs=16,
                  mat=MAT_TRIM, color=PAL["trim"])
    # central altar and the eel idol
    cyl((0.0, -1.30, 0.0), (0.0, 0.36, 0.0), 0.96, 0.88, sides=12,
        mat=MAT_TRIM, color=PAL["trim_warm"])
    box((1.55, 0.12, 1.55), (0.0, 0.42, 0.0), bevel=0.02,
        mat=MAT_TRIM, color=PAL["trim"])
    base.rib((0.0, 0.46, -0.30), (1.15, 2.25, 0.82),
             (-0.12, 4.12, -0.28), radius=0.215, sides=8,
             mat=MAT_ORGANIC, color=(0.380, 0.560, 0.600),
             plane_normal=(0.0, 0.0, 1.0), steps=14)
    base.sphere((-0.12, 4.22, -0.28), 0.34, segs=10, rings=7,
                scale=(1.25, 0.95, 1.45), mat=MAT_ORGANIC,
                color=(0.380, 0.560, 0.600), emissive=0.22)
    for s in (-1, 1):
        base.sphere((-0.12, 4.28, -0.28 + s * 0.20), 0.055, segs=6, rings=4,
                    mat=MAT_ORGANIC, color=PAL["glow"], emissive=2.0)
        box((0.10, 0.05, 0.38), (0.10, 4.08, -0.28 + s * 0.22),
            rot=(0.0, 0.35, s * 0.25), mat=MAT_ORGANIC,
            color=PAL["bone_wet"])
    for i in range(5):
        box((0.10, 0.32 - i * 0.03, 0.08),
            (-0.12 + 0.05 * i, 4.44 - i * 0.10, -0.28),
            rot=(0.0, 0.3, 0.0), mat=MAT_ORGANIC,
            color=PAL["glow_soft"], emissive=0.5)
    # crystal beacons
    for (x, z, h) in ((-3.35, 0.0, 2.1), (3.35, 0.0, 2.1),
                      (-3.35, -2.60, 1.8), (3.35, -2.60, 1.8)):
        ring_slab(x, 0.05, 0.20, z, 0.20, 0.46, segs=10,
                  mat=MAT_TRIM, color=PAL["trim"])
        crystal(x, 0.22, z, h=h, r=0.20, emissive=2.3, tilt=0.10)
    for i, (x, z) in enumerate(((-0.72, -0.10), (0.72, -0.10))):
        crystal(x, 0.50, z, h=1.0, r=0.12, emissive=2.1,
                mark_light=(i == 0))

    # gallery ring, columns, railing and banners
    ring_slab(0.0, 4.12, 4.30, 0.0, 3.00, 4.20, segs=24,
              mat=MAT_WOOD, color=PAL["plank"])
    for i in range(8):
        a = math.pi / 8.0 + math.tau * i / 8.0
        x, z = math.cos(a) * 3.35, math.sin(a) * 3.35
        base.column(x, z, height=4.14, r=0.24, sides=10,
                    mat=MAT_TRIM, color=PAL["trim"])
    for yy in (4.86, 4.50):
        torus(0.0, yy, 0.0, 3.02, 0.04, major=24, minor=4, axis="y",
              mat=MAT_WOOD, color=PAL["plank_dark"])
    for i in range(24):
        a = math.tau * i / 24.0
        x, z = math.cos(a) * 3.02, math.sin(a) * 3.02
        box((0.07, 0.80, 0.07), (x, 4.70, z), mat=MAT_WOOD,
            color=PAL["plank_dark"])
    for i in range(4):
        a = math.pi * 0.25 + math.tau * i / 4.0
        x, z = math.cos(a) * 3.06, math.sin(a) * 3.06
        base.plane([(x - 0.28, 4.10, z), (x + 0.28, 4.10, z),
                    (x + 0.24, 2.30, z), (x - 0.24, 2.30, z)],
                   mat=MAT_ORGANIC, color=PAL["cloth_blue"], emissive=0.06,
                   uv_mode="unit")
        lantern(math.cos(a) * 3.55, 3.45, math.sin(a) * 3.55,
                hang_to=4.10, mark_light=False)

    # upper ribs and boss
    base.boss(0.0, 6.60, 0.0, 0.50)
    for i in range(8):
        a = math.pi / 8.0 + math.tau * i / 8.0
        base.arch_rib((math.cos(a) * 3.60, 6.05, math.sin(a) * 3.60),
                      (0.0, 6.62, 0.0), rise=0.30, radius=0.06,
                      mat=MAT_TRIM, color=PAL["trim"])
    for (x, z) in ((-2.9, -2.9), (2.9, -2.9), (-2.9, 2.9), (2.9, 2.9)):
        moss_drape(x, 0.06, z, 0.45, 1.0)
    for (x, z) in ((-3.2, 0.0), (3.2, 0.0)):
        water_sheet(x, -1.30, 2.60, z, 0.55, axis="x", glow=0.07)
        ripple(x, -1.28, z, 0.30)

    mark("monster_spawn", 0.0, 0.0, 2.35)
    mark("loot_spawn", 0.0, 0.44, 0.0)
    mark("light", 0.0, 5.10, 0.0)
    return "cis_boss_reservoir", "S", H + CEIL_T


BUILDERS = [
    b_cross_aqueduct,
    b_straight_catwalk,
    b_corner_sluice,
    b_t_spillway,
    b_basin_nave,
    b_dock_deadend,
    b_shrine_well,
    b_cap_grate,
    b_stair_pump,
    b_bridge_chasm,
    b_vault_sunken,
    b_store_corner,
    b_rotunda_well,
    b_cells_t,
    b_culvert_cross,
    b_boss_reservoir,
]

EXPECTED = {slug: (sockets, h) for (slug, sockets, h) in SPECS}

# ------------------------------------------------------------------ export


def write_tab(rows):
    water_line = "  ".join(
        "%s=%s" % (r["slug"],
                   "-" if r["water"] is None else "%.2f" % r["water"])
        for r in rows)
    lines = [
        "# Vaultfall Depth-2 Cistern block library -- generated by "
        "scripts/build_cistern_blocks.py",
        "# 1 Vaultfall cell = 2.8 m; every block is 3x3 cells "
        "(8.4 m x 8.4 m), walkway floor at Y = 0.",
        "# Sockets are centred cardinal archways 2.4 m wide x 3.0 m tall, "
        "cut flush through the boundary wall, trimmed on the interior only.",
        "# height_m = interior wall height; ceiling_m = top of the ceiling slab.",
        "# markers = type:x,y,z;... in WebGPU block-local coordinates "
        "(Y up, floor Y = 0).",
        "# water_m (surface height below Y=0; '-' = dry): " + water_line,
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
    base.OUT_DIR = OUT_DIR
    print("Blender %s -> %s" % (bpy.app.version_string, OUT_DIR))

    only = set()
    if "--" in sys.argv:
        only = set(sys.argv[sys.argv.index("--") + 1:])

    rows = []
    for builder in BUILDERS:
        slug = "cis_" + builder.__name__[2:]
        if only and slug not in only:
            continue
        base.reset_scene()
        out_slug, sockets, height = builder()
        assert out_slug == slug, "%s: returned slug %r" % (slug, out_slug)
        exp_sockets, exp_h = EXPECTED[slug]
        assert sockets == exp_sockets, \
            "%s: sockets %r != %r" % (slug, sockets, exp_sockets)
        assert abs((height - CEIL_T) - exp_h) < 1e-6, \
            "%s: height %.2f != %.2f" % (slug, height - CEIL_T, exp_h)
        print("\n[%s] sockets=%s height=%.2f water=%s" % (
            slug, sockets, height - CEIL_T, WATER_LEVEL[slug]))
        path, vcount, tris, verts, indices = base.export_block(slug)
        assert tris < 8000, "%s: %d tris exceeds budget" % (slug, tris)
        rows.append({
            "slug": slug, "sockets": sockets,
            "height": height - CEIL_T, "ceiling": height,
            "water": WATER_LEVEL[slug], "tris": tris,
            "markers": list(base.MARKERS),
        })

    if only:
        print("\nPartial build (%s); table not rewritten." % ", ".join(sorted(only)))
    else:
        write_tab(rows)
        print("\n%-22s %-6s %-6s %-8s %s" % (
            "block", "sock", "water", "tris", "markers"))
        total = 0
        for r in rows:
            total += r["tris"]
            print("%-22s %-6s %-6s %-8d %d" % (
                r["slug"], r["sockets"],
                "-" if r["water"] is None else "%.2f" % r["water"],
                r["tris"], len(r["markers"])))
        print("total tris: %d" % total)

    try:
        bpy.ops.wm.quit_blender()
    except Exception:
        pass


if __name__ == "__main__":
    main()
