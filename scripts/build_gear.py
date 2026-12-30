#!/usr/bin/env python3
"""Fit the armour of the game to a hero's body.

Called by glb_to_game.py --gear OUT.bin, inside Blender, with the hero's mesh
and skeleton as they were converted.  Every part below is made for that body:
shells are cut from the suit, the gloves and the boots and lifted off them, and
bands, collars, capes and skirts go round what they find at their height, hair
and all.  Which parts an item is made of, and their colours, is gear.js.

OUT.bin is a VMSH v5 without clips, for the same bones.  Of a vertex, u is the
part's place in PARTS, red the dye it takes (0 main, 1 second, 2 trim, 3 gem),
and green how light it is.

Points are in metres in Blender's axes until written: x is the hero's left,
-y the front, z up.
"""
import math
import os
import struct

import bmesh
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

import build_npcs

PARTS = ["chest", "chest_heavy", "pauldron", "pauldron_heavy", "tassets", "belt",
         "vest", "jacket", "flare", "cape", "tunic", "robe", "capelet", "collar", "clasp",
         "band", "brow", "visor", "crest", "goggles", "circlet", "crown", "feathers",
         "glove", "cuff", "bracer", "coils",
         "boot_low", "boot_high", "kneeguard", "greave", "sole", "fall", "tunic_fall", "robe_fall"]
LIMBS = len(PARTS)      # not a part: the body as a cape feels it
MAIN, SECOND, TRIM, GEM = 0, 1, 2, 3
N = 32
TAU = 2 * math.pi


class Fitter:
    def __init__(self, work, arm, bones):
        self.work, self.bones = work, bones      # vertex group -> game bone
        me = work.data
        self.points = []        # part, columns or thickness, dye, place, weights
        self.co = [v.co.copy() for v in me.vertices]
        self.weights = [self.weigh(v) for v in me.vertices]
        self.kd = KDTree(len(self.co))
        for i, c in enumerate(self.co):
            self.kd.insert(c, i)
        self.kd.balance()
        at = lambda n: arm.matrix_world @ arm.data.bones[n].head_local
        self.neck, self.head, self.hips = at("J_Bip_C_Neck"), at("J_Bip_C_Head"), at("J_Bip_C_Hips")
        self.chest, self.waist = at("J_Bip_C_UpperChest"), at("J_Bip_C_Spine")
        self.j = {s: {k: at(f"J_Bip_{s}_{n}") for k, n in (("shoulder", "UpperArm"), ("elbow", "LowerArm"),
                  ("hand", "Hand"), ("hip", "UpperLeg"), ("knee", "LowerLeg"), ("foot", "Foot"))} for s in "LR"}
        self.mats = {}
        for i, m in enumerate(me.materials):
            n = m.name if m else ""
            self.mats[i] = ("suit" if "Outfits" in n else "boots" if "Shoes" in n else "gloves" if "Accessor" in n
                            else "hair" if "HAIR" in n.upper() else "skin")
        self.kind = [set() for _ in self.co]
        for p in me.polygons:
            for v in p.vertices:
                self.kind[v].add(self.mats[p.material_index])
        # Normals averaged by position, so a seam of the suit does not open,
        # and turned out from the bone: some of its cloth is wound inside out.
        self.run = {}
        for s in "LR":
            j = self.j[s]
            for b, a, z in (("Arm", "shoulder", "elbow"), ("Forearm", "elbow", "hand"), ("Leg", "hip", "knee"), ("Shin", "knee", "foot")):
                self.run[build_npcs.BONE_ORDER.index(f"{b}_{s}")] = (j[a], j[z])
            self.run[build_npcs.BONE_ORDER.index(f"Foot_{s}")] = (j["foot"], j["foot"] + Vector((0, -0.14, -0.085)))
        votes, of = {}, {}
        for p in me.polygons:
            m = p.material_index
            votes[m] = votes.get(m, 0.0) + math.copysign(p.area, p.normal.dot(self.outward(p.center, self.weights[p.vertices[0]])))
            of.update((v, m) for v in p.vertices)
        self.inward = {m for m, x in votes.items() if x < 0}
        near = {}
        for i, v in enumerate(me.vertices):
            n = -v.normal if of.get(i) in self.inward else v.normal
            k = tuple(round(c, 4) for c in v.co)
            near[k] = near.get(k, Vector()) + n
        self.normal = [near[tuple(round(c, 4) for c in c0)].normalized() for c0 in self.co]
        self.out = []       # (part, dye, shade, glow, [corner co], [weights])

    def outward(self, p, w):
        """The way out of the body at p, from the bone it follows most."""
        a, b = self.run.get(max(w, key=w.get), (None, None))
        if a is None:
            q = Vector((0, self.waist.y, p.z))
        else:
            d = b - a
            q = a + d * min(1.0, max(0.0, (p - a).dot(d) / d.length_squared))
        return p - q

    def weigh(self, v):
        w = {}
        for g in v.groups:
            b = self.bones.get(g.group)
            if b is not None and g.weight > 1e-4:
                w[b] = w.get(b, 0) + g.weight
        t = sum(w.values())
        return {b: x / t for b, x in w.items()} if t else {0: 1.0}

    def follow(self, p, kinds=None, only=None):
        """The weights of the body nearest to p, of these kinds and moved so,
        as a hand hanging by the hip is near it and no part of it."""
        w, found = {}, 0
        for _c, i, d in self.kd.find_n(p, 6 if kinds is None else 60):
            if self.kind[i] <= {"hair"} or found == 6:
                continue
            if kinds is not None and not (self.kind[i] & set(kinds) and (only is None or only(self.weights[i]))):
                continue
            found += 1
            k = 1 / (d + 0.01)
            for b, x in self.weights[i].items():
                w[b] = w.get(b, 0) + x * k
        t = sum(w.values())
        return {b: x / t for b, x in w.items()} if t else {1: 1.0}

    def face(self, part, dye, pts, wts, shade=1.0, glow=0.0):
        for k in range(1, len(pts) - 1):
            self.out.append((PARTS.index(part), dye, shade, glow,
                             [pts[0], pts[k], pts[k + 1]], [wts[0], wts[k], wts[k + 1]]))

    # ---- shells -------------------------------------------------

    def shell(self, part, dye, kinds, planes, lift, only=None, shade=1.0, trim=False, bulge=None, rigid=False, smooth=0):
        """The body's own surface of these kinds, within planes (point, the way
        out), raised by lift, with a rim back down to it.  only chooses by what
        moves a face; a rigid shell is a plate, that no arm bends; smooth
        evens it out, never nearer to the body than most of lift."""
        me = self.work.data
        if rigid and only is None:
            only = lambda w: sum(x for b, x in w.items() if b in ARMS) < 0.6
        bm = bmesh.new()
        lay = {}
        for p in me.polygons:
            if self.mats[p.material_index] not in kinds:
                continue
            if only is not None:
                w = {}
                for i in p.vertices:
                    for b, x in self.weights[i].items():
                        w[b] = w.get(b, 0) + x / len(p.vertices)
                if not only(w):
                    continue
            vs = []
            for i in p.vertices:
                k = tuple(round(c, 4) for c in self.co[i])
                if k not in lay:
                    lay[k] = bm.verts.new(self.co[i])
                vs.append(lay[k])
            if p.material_index in self.inward:
                vs.reverse()
            if len(set(vs)) == len(vs) and not bm.faces.get(vs):
                bm.faces.new(vs)
        for point, out in planes:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-4,
                                   plane_co=point, plane_no=Vector(out).normalized(), clear_outer=True)
        at, wt, low, way, up = {}, {}, {}, {}, {}
        for v in bm.verts:
            n = Vector()
            for _c, i, d in self.kd.find_n(v.co, 6):
                if self.kind[i] & set(kinds):
                    n += self.normal[i] / (d + 1e-3)
            way[v] = n.normalized() if n.length > 1e-6 else v.normal.copy()
            up[v] = lift * (bulge(v.co) if bulge else 1.0)
            at[v], low[v] = v.co + way[v] * up[v], v.co - way[v] * 0.004
            # Moved just as what is under it, where there is a point under it.
            on = [i for _c, i, d in self.kd.find_n(v.co, 4) if d < 1e-3 and self.kind[i] & set(kinds)]
            wt[v] = dict(self.weights[on[0]]) if on else self.follow(v.co, kinds, only)
            if rigid:
                w = {b: x for b, x in wt[v].items() if b not in ARMS}
                t = sum(w.values())
                wt[v] = {b: x / t for b, x in w.items()} if t > 0.05 else {1: 1.0}
        edge = {v for e in bm.edges if len(e.link_loops) == 1 for v in e.verts}
        for _ in range(smooth):
            new = {}
            for v in bm.verts:
                near = [e.other_vert(v) for e in v.link_edges if v not in edge or e.other_vert(v) in edge]
                q = at[v].lerp(sum((at[o] for o in near), Vector()) / len(near), 0.5) if near else at[v]
                short = up[v] * 0.8 - (q - v.co).dot(way[v])
                new[v] = q + way[v] * short if short > 0 else q
            at = new
        for f in bm.faces:
            self.face(part, dye, [at[v] for v in f.verts], [wt[v] for v in f.verts], shade)
        for e in bm.edges:
            if len(e.link_loops) != 1:
                continue
            a = e.link_loops[0].vert
            b = e.other_vert(a)
            self.face(part, TRIM if trim else dye, [at[a], low[a], low[b], at[b]], [wt[a], wt[a], wt[b], wt[b]],
                      1.0 if trim else shade * 0.72)
        bm.free()

    def reach(self, p, way, near=0.03, of=None):
        """How far the body goes from p along way, or what of it bone of moves."""
        best = 0.0
        for i, c in enumerate(self.co):
            q = c - p
            k = q.dot(way)
            if best < k < 0.12 and (of is None or self.weights[i].get(of, 0) > 0.5) and (q - way * k).length < near and self.kind[i] - {"hair"}:
                best = k
        return best

    # ---- things that go round ----------------------------------

    def hug(self, z, kinds, off, thick=0.03, arms=False, centre=None, soft=2, most=1.0):
        """How far the body reaches at height z, at N angles from the front
        round by the left, and off more; most is the share of it to go round,
        for hair, whose strands stand out."""
        cx, cy = centre or (0.0, self.spot(z))
        seen = [[] for _ in range(N)]
        for i, c in enumerate(self.co):
            if abs(c.z - z) > thick or not self.kind[i] & set(kinds):
                continue
            if not arms and sum(x for b, x in self.weights[i].items() if b in ARMS) > 0.4:
                continue
            a = math.atan2(c.x - cx, -(c.y - cy)) % TAU
            r = math.hypot(c.x - cx, c.y - cy)
            for k in (int(a / TAU * N) % N, (int(a / TAU * N) + 1) % N):
                seen[k].append(r)
        far = [sorted(x)[int((len(x) - 1) * most)] if x else 0.0 for x in seen]
        known = [r for r in far if r > 0]
        if not known:
            return [0.1 + off] * N, (cx, cy)
        for k in range(N):
            if far[k] == 0:
                a = next(far[(k - s) % N] for s in range(1, N) if far[(k - s) % N])
                b = next(far[(k + s) % N] for s in range(1, N) if far[(k + s) % N])
                far[k] = (a + b) / 2
        for _ in range(soft):
            far = [max(far[k], (far[k - 1] + far[(k + 1) % N]) / 2) for k in range(N)]
            far = [(far[k - 1] + 2 * far[k] + far[(k + 1) % N]) / 4 for k in range(N)]
        return [r + off for r in far], (cx, cy)

    def spot(self, z):
        ys = [c.y for i, c in enumerate(self.co) if abs(c.z - z) < 0.04 and self.kind[i] - {"hair"}
              and sum(x for b, x in self.weights[i].items() if b in ARMS) < 0.4]
        return (min(ys) + max(ys)) / 2 if ys else 0.0

    def ring(self, z, r, c, tilt=0.0):
        """Points of a ring; tilt lifts its back."""
        out = []
        for k in range(N + 1):
            a = k / N * TAU
            out.append(Vector((c[0] + math.sin(a) * r[k % N], c[1] - math.cos(a) * r[k % N], z - math.cos(a) * tilt)))
        return out

    def wrap(self, part, dye, rings, span=(0.0, 1.0), weigh=None, shade=1.0, glow=0.0, edge=None, inside=True):
        """A sheet through rings from top to bottom, over span of the way
        round, seen from both sides; edge is the dye of its last row."""
        ks = [k for k in range(N + 1) if span[0] * N - 1e-6 <= k <= span[1] * N + 1e-6]
        weigh = weigh or self.follow
        w = [[weigh(r[k]) for k in ks] for r in rings]
        for i in range(len(rings) - 1):
            d = edge if edge is not None and i == len(rings) - 2 else dye
            for n in range(len(ks) - 1):
                k, m = ks[n], ks[n + 1]
                q = [rings[i][k], rings[i + 1][k], rings[i + 1][m], rings[i][m]]
                qw = [w[i][n], w[i + 1][n], w[i + 1][n + 1], w[i][n + 1]]
                self.face(part, d, q, qw, shade, glow)
                if inside:
                    # Its lining, a little way in so that neither shows through.
                    n0 = (q[2] - q[0]).cross(q[3] - q[1]).normalized()
                    q = [p - n0 * 0.005 for p in q]
                    self.face(part, d, q[::-1], qw[::-1], shade * 0.55)

    def band(self, part, dye, z, h, r, c, thick=0.012, span=(0.0, 1.0), tilt=0.0, weigh=None, glow=0.0):
        """A solid band of height h and thickness thick round z."""
        o = [x + thick for x in r]
        n = [x - 0.01 for x in r]
        self.wrap(part, dye, [self.ring(z + h / 2, n, c, tilt), self.ring(z + h / 2 - 0.002, o, c, tilt),
                              self.ring(z - h / 2 + 0.002, o, c, tilt), self.ring(z - h / 2, n, c, tilt)],
                  span, weigh, glow=glow, inside=False)

    # ---- solid pieces ------------------------------------------

    def dome(self, part, dye, c, axes, w, cut=-0.15, rows=5, cols=14, shade=1.0, glow=0.0, rim=True):
        """Part of an egg about c: axes are its three half-widths as vectors,
        the last its pole; it stops at cut of the way down."""
        ax, ay, az = axes
        lat0, rings = math.asin(cut), []
        for i in range(rows + 1):
            t = lat0 + (math.pi / 2 - lat0) * i / rows
            rings.append([c + (ax * math.cos(a) + ay * math.sin(a)) * math.cos(t) + az * math.sin(t)
                          for a in (k / cols * TAU for k in range(cols + 1))])
        turn = ax.cross(ay).dot(az) > 0
        ws = w if callable(w) else (lambda _p: w)
        def quad(q, d, s):
            q = q if turn else q[::-1]
            self.face(part, d, q, [ws(p) for p in q], s, glow)
        for i in range(rows):
            for k in range(cols):
                quad([rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]], dye, shade)
        if rim:
            lo = [c + (p - c) * 0.80 for p in rings[0]]
            for k in range(cols):
                quad([lo[k], lo[k + 1], rings[0][k + 1], rings[0][k]], TRIM, 1.0)
                quad([rings[0][k], rings[0][k + 1], lo[k + 1], lo[k]], dye, 0.5)

    def slab(self, part, dye, pts, out, thick, w, shade=1.0, glow=0.0, trim=None):
        """A plate: an outline of points, thick along out."""
        n = Vector(out).normalized()
        if sum(((pts[k] - pts[0]).cross(pts[(k + 1) % len(pts)] - pts[0]) for k in range(len(pts))), Vector()).dot(n) < 0:
            pts = pts[::-1]
        top = [p + n * thick for p in pts]
        ws = w if callable(w) else (lambda _p: w)
        self.face(part, dye, top, [ws(p) for p in pts], shade, glow)
        self.face(part, dye, pts[::-1], [ws(p) for p in pts[::-1]], shade * 0.5)
        for k in range(len(pts)):
            m = (k + 1) % len(pts)
            self.face(part, dye if trim is None else trim, [pts[k], pts[m], top[m], top[k]],
                      [ws(pts[k]), ws(pts[m]), ws(pts[m]), ws(pts[k])], shade * 0.85, glow)

    def tube(self, part, dye, a, b, ra, rb, w, cols=12, shade=1.0, glow=0.0, thick=0.0):
        """A round run from a to b, open unless thick closes it to that."""
        d = (b - a).normalized()
        x = d.orthogonal().normalized()
        y = d.cross(x)
        circ = lambda c, r: [c + (x * math.cos(t) + y * math.sin(t)) * r for t in (k / cols * TAU for k in range(cols + 1))]
        A, B = circ(a, ra), circ(b, rb)
        A2, B2 = circ(a, max(0.001, ra - thick)), circ(b, max(0.001, rb - thick))
        for k in range(cols):
            for q, s in (([A[k], A[k + 1], B[k + 1], B[k]], 1.0),
                         ([A2[k], A2[k + 1], A[k + 1], A[k]], 0.85), ([B[k], B[k + 1], B2[k + 1], B2[k]], 0.85)):
                self.face(part, dye, q, [w] * 4, shade * s, glow if s == 1.0 else 0.0)


ARMS = {build_npcs.BONE_ORDER.index(b) for b in ("Arm_L", "Arm_R", "Forearm_L", "Forearm_R")}


def bone(**k):
    return {build_npcs.BONE_ORDER.index(n): w for n, w in k.items()}


def fit(f):
    """Every part, on one body."""
    up, down, front, back = Vector((0, 0, 1)), Vector((0, 0, -1)), Vector((0, -1, 0)), Vector((0, 1, 0))
    H, S, P = bone(Head=1), bone(Spine=1), bone(Pelvis=1)
    neck, hips, waist = f.neck, f.hips, f.waist
    top = neck.z - 0.045                      # the root of the neck
    wz = waist.z + 0.03
    span = f.j["L"]["shoulder"].x             # half the shoulders
    suit = {"suit"}
    body = {"suit", "skin"}

    def armholes(at):
        return [((s * span * at, 0, f.chest.z), (s, 0, 0.25)) for s in (1, -1)]

    # ---- the body ----
    chest_low = wz + 0.05
    def swell(p):
        return 1.0 + 0.6 * max(0.0, 1 - abs(p.z - f.chest.z) / 0.14) * (1 if p.y < 0 else 0.4)
    plate = dict(trim=True, bulge=swell, rigid=True, smooth=6)
    # The neck of a plate is cut round, higher at the back.
    scoop = [((0, 0, top + 0.005), (0, -0.35, 1))]
    f.shell("chest", MAIN, suit, scoop + [((0, 0, chest_low), down)] + armholes(0.86), 0.016, **plate)
    f.shell("chest_heavy", MAIN, suit, [((0, 0, top + 0.015), (0, -0.35, 1)), ((0, 0, wz - 0.03), down)] + armholes(0.90), 0.022, **plate)
    f.shell("chest", SECOND, suit, [((0, 0, chest_low + 0.026), up), ((0, 0, chest_low - 0.004), down)], 0.023, rigid=True)
    r, c = f.hug(f.chest.z + 0.03, suit, 0.0, thick=0.015)
    # A stone at the breastbone.
    r, c = f.hug(f.chest.z - 0.01, suit, 0.034)
    f.dome("chest_heavy", GEM, Vector((0, c[1] - r[0] - 0.014, f.chest.z + 0.03)),
           (Vector((0.022, 0, 0)), Vector((0, 0, 0.030)), front * 0.016), S, cut=0.0, rows=3, cols=8, glow=0.6, rim=False)

    for s, sg in (("L", 1), ("R", -1)):
        j = f.j[s]
        arm, leg = f"Arm_{s}", f"Leg_{s}"
        side = Vector((sg, 0, 0))
        sh = j["shoulder"]
        along = (j["elbow"] - sh).normalized()
        lean = (up + side * 0.9).normalized()
        mine = lambda w, a=build_npcs.BONE_ORDER.index(arm): w.get(a, 0) > 0.02 or w.get(1, 0) > 0.5
        def cap(inner, length, under):
            """Over the shoulder: from inner of the way out from the neck to
            length down the arm, and round to under below its middle."""
            return [((sg * span * inner, 0, sh.z), (-sg, 0, -0.10)), (sh + along * length, along), (sh - lean * under, -lean)]
        # It stands off further the further out and down it goes.
        def wing(k, sh=sh, side=side, along=along):
            return lambda p: 1.0 + k * min(1.0, max(0.0, (p - sh).dot(along) / 0.10 + 0.35)) ** 2 * max(0.0, 0.4 + (p - sh).normalized().dot(side))
        f.shell("pauldron", MAIN, suit, cap(0.66, 0.085, 0.018), 0.017, only=mine, trim=True, bulge=wing(0.7), smooth=4)
        f.shell("pauldron_heavy", SECOND, suit, cap(0.95, 0.135, 0.040), 0.015, only=mine, trim=True, bulge=wing(0.5), smooth=3)
        f.shell("pauldron_heavy", MAIN, suit, cap(0.60, 0.075, 0.020), 0.030, only=mine, trim=True, bulge=wing(1.0), smooth=5)
        n = (lean + front * 0.15).normalized()
        b = sh + n * (f.reach(sh, n) + 0.024)
        f.dome("pauldron_heavy", GEM, b, (n.cross(front).normalized() * 0.014, front * 0.014, n * 0.010), f.follow(b), cut=0, rows=2, cols=8, glow=0.3, rim=False)
        # Hip plates, on the belt.
        zt = hips.z + 0.045
        r, c = f.hug(zt - 0.02, suit, 0.022, soft=1)
        for a, wide in ((0.125, 0.105), (0.25, 0.10), (0.375, 0.09)):
            k = a if sg > 0 else 1 - a
            t = k * TAU
            o = Vector((math.sin(t), -math.cos(t), 0))
            tan = Vector((math.cos(t), math.sin(t), 0))
            rr = r[int(k * N) % N]
            base = Vector((c[0], c[1], zt)) + o * rr
            foot = base - up * 0.155 + o * 0.035
            pts = [base - tan * wide / 2, base + tan * wide / 2, foot + tan * wide * 0.42 + up * 0.03, foot, foot - tan * wide * 0.42 + up * 0.03]
            f.slab("tassets", MAIN, pts, o + up * 0.2, 0.012, bone(**{"Pelvis": 0.6, leg: 0.4}), trim=TRIM)

    r, c = f.hug(hips.z + 0.05, suit, 0.010, thick=0.022, soft=1)
    f.band("belt", SECOND, hips.z + 0.05, 0.045, r, c, 0.010, weigh=lambda _p: P)
    o = Vector((0, c[1] - r[0] - 0.010, hips.z + 0.05))
    f.slab("belt", TRIM, [o + Vector((x, 0, z)) for x, z in ((-.034, -.03), (.034, -.03), (.034, .03), (-.034, .03))], front, 0.012, P)
    f.slab("belt", GEM, [o + Vector((x, -0.012, z)) for x, z in ((0, -.016), (.016, 0), (0, .016), (-.016, 0))], front, 0.006, P, glow=0.3)

    # Coats.
    f.shell("vest", MAIN, suit, scoop + [((0, 0, hips.z + 0.02), down)] + armholes(0.90), 0.011, trim=True, rigid=True, smooth=2)
    arm_part = lambda w: sum(x for b, x in w.items() if b in ARMS)
    f.shell("jacket", MAIN, suit, [((0, 0, top + 0.012), up), ((0, 0, hips.z + 0.02), down)], 0.014, only=lambda w: arm_part(w) < 0.85)
    for s in "LR":
        j, i = f.j[s], build_npcs.BONE_ORDER.index(f"Arm_{s}")
        d = (j["elbow"] - j["shoulder"]).normalized()
        end = j["elbow"] - d * 0.045
        f.shell("jacket", MAIN, suit, [(end, d)], 0.015, only=lambda w, i=i: w.get(i, 0) > 0.15)
        f.shell("jacket", TRIM, suit, [(end + d * 0.004, d), (end - d * 0.020, -d)], 0.021, only=lambda w, i=i: w.get(i, 0) > 0.25)
    for part in ("vest", "jacket"):
        f.shell(part, SECOND, suit, scoop + [((0, 0, hips.z + 0.02), down), ((0.012, 0, 0), (1, 0, 0)), ((-0.012, 0, 0), (-1, 0, 0)), ((0, waist.y, 0), back)],
                0.018, rigid=True, smooth=2)

    # Collars stand off the neck, open at the throat.
    r0, c = f.hug(neck.z + 0.01, body, 0.014, thick=0.02)
    lows = [min(x, 0.095) for x in r0]
    f.wrap("flare", MAIN, [f.ring(neck.z + 0.105, [x + 0.075 for x in lows], c, 0.035), f.ring(neck.z + 0.05, [x + 0.042 for x in lows], c, 0.02),
                           f.ring(neck.z - 0.035, [x + 0.016 for x in lows], c, 0.012), f.ring(top - 0.035, [x + 0.03 for x in lows], c, 0.012)],
           (0.09, 0.91), weigh=lambda _p: S)
    f.wrap("flare", TRIM, [f.ring(neck.z + 0.117, [x + 0.082 for x in lows], c, 0.036), f.ring(neck.z + 0.104, [x + 0.077 for x in lows], c, 0.035)],
           (0.09, 0.91), weigh=lambda _p: S)
    f.wrap("collar", MAIN, [f.ring(neck.z + 0.055, [x + 0.012 for x in lows], c, 0.012), f.ring(top - 0.02, [x + 0.012 for x in lows], c, 0.012)],
           (0.03, 0.97), weigh=lambda _p: S)
    f.band("collar", TRIM, neck.z + 0.055, 0.012, [x + 0.012 for x in lows], c, 0.006, (0.03, 0.97), 0.012, weigh=lambda _p: S)

    # A capelet lies over the shoulders; a cape hangs from them to the calf.
    def over(z, off):
        x, _c = f.hug(z, {"suit"}, off, thick=0.035, arms=True, centre=(0.0, c[1]), soft=4)
        return x
    sz = f.j["L"]["shoulder"].z
    rows = [(top + 0.03, [x + 0.018 for x in lows]), (sz + 0.045, [max(x + 0.05, 0.6 * y) for x, y in zip(lows, over(sz, 0.02))]),
            (sz - 0.02, over(sz - 0.02, 0.026)), (sz - 0.10, over(sz - 0.09, 0.036)), (sz - 0.19, over(sz - 0.17, 0.052))]
    for i in range(1, len(rows)):       # never narrower than the row above
        rows[i] = (rows[i][0], [max(a, b + 0.004) for a, b in zip(rows[i][1], rows[i - 1][1])])
    def ripple(x, much):
        return [v + much * math.cos(k / N * TAU * 8) for k, v in enumerate(x)]
    rows[-1] = (rows[-1][0], ripple(rows[-1][1], 0.007))
    rings = [f.ring(z, x, c) for z, x in rows]
    hem = f.ring(rows[-1][0] - 0.014, [x + 0.002 for x in rows[-1][1]], c)
    def drape(p):
        w = f.follow(p)
        arms = {b: x * 0.45 for b, x in w.items() if b in ARMS}
        rest = 1 - sum(arms.values())
        arms[1] = arms.get(1, 0) + rest
        return arms
    f.wrap("capelet", MAIN, rings + [hem], (0.045, 0.955), weigh=drape, edge=TRIM)
    knee = f.j["L"]["knee"].z
    long = [f.ring(rows[0][0] + 0.004, [x + 0.004 for x in rows[0][1]], c), f.ring(rows[1][0] + 0.004, [x + 0.006 for x in rows[1][1]], c),
            f.ring(rows[2][0], [x + 0.008 for x in rows[2][1]], c), f.ring(sz - 0.12, [x + 0.012 for x in rows[3][1]], c)]
    width = [x + 0.012 for x in rows[3][1]]      # smooth: the solver makes the folds
    for i in range(1, 7):
        t = i / 6
        z = (sz - 0.12) + (knee - 0.20 - (sz - 0.12)) * t
        x = [v * (1 - 0.10 * t) + 0.22 * t ** 1.2 * max(0.0, -math.cos(k / N * TAU)) for k, v in enumerate(width)]
        long.append(f.ring(z, x, c))
    long.append(f.ring(knee - 0.216, x, c))
    def hang(p):
        t = min(1.0, max(0.0, (sz - p.z) / (sz - hips.z)))
        if p.z >= sz - 0.05:
            return drape(p)
        # Below the hips it goes back before the leg that does.
        low = min(1.0, max(0.0, (hips.z - p.z) / (hips.z - knee))) * 0.6
        left = min(1.0, max(0.0, 0.5 + p.x / 0.30))
        return bone(Spine=(1 - 0.6 * t) * (1 - low), Pelvis=0.6 * t * (1 - low), Leg_L=low * left, Leg_R=low * (1 - left))
    # Its yoke moves with the shoulders.  What falls from under that is cloth,
    # hung in the view (capes.js) by its first row.
    under = [f.ring(sz - 0.112, [x + 0.007 for x in rows[3][1]], c)] + long[5:-2] + [f.ring(z + 0.03, x, c), f.ring(z, x, c)]
    f.wrap("cape", MAIN, long[:4] + [f.ring(sz - 0.140, [x + 0.013 for x in rows[3][1]], c)], (0.22, 0.78), weigh=hang)
    # Every other column: the solver does not settle a finer cloth.
    ks = range(math.ceil(0.22 * N), int(0.78 * N) + 1, 2)
    def cloth(part, rings, ks, weigh, round=False):
        """Points for the solver; columns below nought when it goes all round."""
        for i, ring in enumerate(rings):
            for k in ks:
                f.points.append((PARTS.index(part), -len(ks) if round else len(ks), TRIM if i == len(rings) - 1 else MAIN, ring[k], weigh(ring[k])))
    cloth("fall", under, ks, hang)
    # Thick enough for what is worn there, and for the cloth between its points.
    def limb(a, b, name, thick=0.030):
        i = build_npcs.BONE_ORDER.index(name)
        for p in (a, b):
            f.points.append((LIMBS, max(f.reach(p, x, 0.03, i if name[-2] == "_" else None) for x in (back, front)) + thick, MAIN, p, {i: 1.0}))
    for s, sg in (("L", 1), ("R", -1)):
        j, side = f.j[s], Vector((sg * 0.055, 0, 0))
        limb(Vector((0, waist.y, waist.z)) + side, Vector((0, f.chest.y, f.chest.z)) + side, "Spine")
        limb(Vector((0, hips.y, hips.z)) + side, Vector((0, hips.y, hips.z - 0.06)) + side, "Pelvis")
        limb(j["hip"].lerp(j["knee"], 0.25), j["knee"], f"Leg_{s}", 0.045)
        limb(j["knee"].lerp(j["foot"], 0.06), j["foot"], f"Shin_{s}", 0.050)
    r, _ = f.hug(sz - 0.03, suit, 0.0)
    o = Vector((0, c[1] - max(rows[2][1][0], r[0]) - 0.004, top - 0.02))
    f.dome("clasp", TRIM, o, (Vector((0.030, 0, 0)), Vector((0, 0, 0.030)), front * 0.016), S, cut=0, rows=3, cols=10, rim=False)
    f.dome("clasp", GEM, o + front * 0.010, (Vector((0.017, 0, 0)), Vector((0, 0, 0.017)), front * 0.014), S, cut=0, rows=2, cols=8, glow=0.5, rim=False)

    # Tunics and robes: a fitted bodice, and a skirt from the waist.
    def skirt(part, foot, flare, slit):
        a, cc = f.hug(wz - 0.01, suit, 0.018)
        b, _ = f.hug(hips.z - 0.02, suit, 0.028)
        rs = [f.ring(wz - 0.01, a, cc), f.ring(hips.z + 0.04, [(x + y) / 2 + 0.006 for x, y in zip(a, b)], cc), f.ring(hips.z - 0.03, [x + 0.008 for x in b], cc)]
        # Fitted to the hips; from there it is cloth, hung just under the edge.
        start = hips.z - 0.012
        falls = [f.ring(start, [x + 0.003 for x in b], cc)]
        n = max(3, round((start - foot) / 0.09))
        for i in range(1, n + 1):
            t = i / n
            falls.append(f.ring(start + (foot - start) * t, [x + 0.008 + flare * t for x in b], cc))
        falls.append(f.ring(foot - 0.025, [x + 0.012 + flare for x in b], cc))
        def w(p):
            t = min(1.0, max(0.0, (hips.z - p.z) / (hips.z - knee)))
            left = min(1.0, max(0.0, 0.5 + p.x / 0.22))
            return bone(Pelvis=1 - 0.95 * t, Leg_L=0.95 * t * left, Leg_R=0.95 * t * (1 - left))
        f.wrap(part, MAIN, rs, slit, weigh=w)
        whole = slit == (0.0, 1.0)
        cloth(part + "_fall", falls, range(0, N, 2) if whole else range(math.ceil(slit[0] * N), int(slit[1] * N) + 1, 2), w, whole)
    for part in ("tunic", "robe"):
        f.shell(part, MAIN, suit, [((0, 0, top + 0.005), up), ((0, 0, wz - 0.02), down)] + armholes(0.93), 0.012, trim=True, rigid=True, smooth=3)
    skirt("tunic", hips.z - 0.17, 0.045, (0.0, 1.0))
    skirt("robe", knee - 0.10, 0.135, (0.10, 0.90))
    # The robe's stole: a long panel down the front.
    zs2 = [top - 0.02, f.chest.z, wz, hips.z, hips.z - 0.15, knee + 0.05, knee - 0.12]
    pts = []
    for z in zs2:
        x, cc = f.hug(max(z, hips.z - 0.06), suit, 0.030)
        pts.append(Vector((0, cc[1] - x[0] - max(0.0, hips.z - z) * 0.10, z)))
    for a, b in zip(pts, pts[1:]):
        w = lambda p: f.follow(p) if p.z > hips.z else bone(Pelvis=0.4, Leg_L=0.3, Leg_R=0.3)
        for wide, dye, thick in ((0.062, TRIM, 0.003), (0.052, SECOND, 0.006)):
            f.slab("robe", dye, [a + Vector((-wide, 0, 0)), a + Vector((wide, 0, 0)), b + Vector((wide, 0, 0)), b + Vector((-wide, 0, 0))], front, thick, w)

    # ---- the head ----
    face = {"skin", "hair"}
    brow = f.head.z + 0.125
    r, c = f.hug(brow, face, 0.003, thick=0.022, soft=1, most=0.88)
    hw = lambda _p: H
    f.band("band", MAIN, brow, 0.030, r, c, 0.007, tilt=0.012, weigh=hw)
    f.band("circlet", TRIM, brow, 0.012, r, c, 0.007, tilt=0.014, weigh=hw)
    at = lambda k, z, e=0.0: Vector((c[0] + math.sin(k * TAU) * (r[int(round(k * N)) % N] + e), c[1] - math.cos(k * TAU) * (r[int(round(k * N)) % N] + e), z - math.cos(k * TAU) * 0.012))
    o = at(0, brow, 0.006)
    f.dome("circlet", GEM, o, (Vector((0.011, 0, 0)), Vector((0, 0, 0.017)), front * 0.012), H, cut=0, rows=2, cols=8, glow=0.8, rim=False)
    # A brow plate, and guards over the ears.
    f.slab("brow", MAIN, [o + Vector((x, 0.004, z)) for x, z in ((-.045, -.016), (0, -.026), (.045, -.016), (.040, .022), (0, .040), (-.040, .022))], front, 0.010, H, trim=TRIM)
    f.dome("brow", GEM, o + front * 0.008, (Vector((0.010, 0, 0)), Vector((0, 0, 0.010)), front * 0.008), H, cut=0, rows=2, cols=8, glow=0.4, rim=False)
    for s, k in ((1, 0.25), (-1, 0.75)):
        side = Vector((s, 0, 0))
        e = at(k, brow - 0.045, 0.0)
        f.dome("brow", MAIN, e, (Vector((0, 0.030, 0)), Vector((0, 0, 0.042)), side * 0.020), H, cut=0, rows=3, cols=10)
        f.dome("visor", SECOND, e, (Vector((0, 0.026, 0)), Vector((0, 0, 0.026)), side * 0.024), H, cut=0, rows=3, cols=10)
        # Fins swept up and back from the ears.
        b = e + side * 0.012 + up * 0.02
        f.slab("crest", TRIM, [b + Vector((0, -0.018, 0)), b + Vector((0, 0.022, -0.012)), b + Vector((s * 0.030, 0.105, 0.125)), b + Vector((s * 0.012, 0.030, 0.070))], side, 0.008, H)
        f.slab("crest", MAIN, [b + Vector((s * .008, -0.010, 0.0)), b + Vector((s * .008, 0.016, -0.006)), b + Vector((s * 0.030, 0.070, 0.082))], side, 0.006, H)
        for i in range(3):
            q = b + Vector((s * 0.004 * i, 0.012 * i, 0))
            f.slab("feathers", (MAIN, SECOND, MAIN)[i], [q + Vector((0, -0.012, 0)), q + Vector((0, 0.012, -0.004)),
                   q + Vector((s * (0.045 - i * 0.012), 0.045 + i * 0.030, 0.110 - i * 0.028)), q + Vector((s * (0.030 - i * 0.010), 0.018 + i * 0.026, 0.100 - i * 0.026))], side, 0.004, H)
        # Goggles pushed up on the brow.
        g = at(0.055 if s > 0 else 0.945, brow + 0.030, 0.004)
        g.x = s * 0.038
        out = Vector((s * 0.35, -1, 0.35)).normalized()
        f.tube("goggles", TRIM, g, g + out * 0.026, 0.034, 0.031, H, thick=0.007)
        f.dome("goggles", GEM, g + out * 0.014, (out.orthogonal().normalized() * 0.026, out.cross(out.orthogonal()).normalized() * 0.026, out * 0.012), H, cut=0, rows=2, cols=12, glow=0.25, rim=False)
    rg, _ = f.hug(brow + 0.030, face, 0.003, thick=0.022, soft=1, most=0.88)
    f.band("goggles", SECOND, brow + 0.026, 0.020, rg, c, 0.006, tilt=0.012, weigh=hw)
    # A pane before the eyes, clear of the nose.
    rv, cv = f.hug(brow - 0.062, {"skin"}, 0.020, thick=0.02, soft=3)
    f.wrap("visor", GEM, [f.ring(brow - 0.040, [x + 0.004 for x in rv], cv), f.ring(brow - 0.082, rv, cv)], (0.79, 1.0), weigh=hw, glow=0.35, inside=False)
    f.wrap("visor", GEM, [f.ring(brow - 0.040, [x + 0.004 for x in rv], cv), f.ring(brow - 0.082, rv, cv)], (0.0, 0.21), weigh=hw, glow=0.35, inside=False)
    # A crown of tines with a lamp in the middle one.
    f.band("crown", TRIM, brow + 0.004, 0.022, r, c, 0.009, tilt=0.014, weigh=hw)
    for k, tall in ((0.0, 0.085), (0.075, 0.055), (0.925, 0.055), (0.15, 0.040), (0.85, 0.040)):
        b = at(k, brow + 0.012, 0.006)
        o2 = Vector((math.sin(k * TAU), -math.cos(k * TAU), 0))
        t2 = Vector((math.cos(k * TAU), math.sin(k * TAU), 0))
        f.slab("crown", TRIM, [b - t2 * 0.013, b + t2 * 0.013, b + up * tall + o2 * 0.012], o2, 0.007, H)
    f.dome("crown", GEM, at(0, brow + 0.030, 0.014), (Vector((0.013, 0, 0)), Vector((0, 0, 0.018)), front * 0.013), H, cut=0, rows=3, cols=8, glow=1.4, rim=False)

    # ---- hands and feet ----
    for s in "LR":
        j = f.j[s]
        sg = 1 if s == "L" else -1
        fore, shin, foot = bone(**{f"Forearm_{s}": 1}), bone(**{f"Shin_{s}": 1}), bone(**{f"Foot_{s}": 1})
        d = (j["elbow"] - j["hand"]).normalized()          # up the arm
        L = (j["elbow"] - j["hand"]).length
        own = lambda w, b=next(iter(fore)): w.get(b, 0) > 0.5
        hand = {"gloves", "skin", "suit"}
        f.shell("glove", MAIN, hand, [(j["hand"] + d * 0.05, d)], 0.004, only=own)
        f.shell("glove", TRIM, hand, [(j["hand"] + d * 0.065, d), (j["hand"] + d * 0.045, -d)], 0.009, only=own)
        f.shell("cuff", MAIN, hand, [(j["hand"] + d * L * 0.62, d), (j["hand"] + d * 0.03, -d)], 0.012, only=own, smooth=2)
        f.shell("cuff", TRIM, hand, [(j["hand"] + d * L * 0.70, d), (j["hand"] + d * L * 0.58, -d)], 0.016, only=own,
                bulge=lambda p, a=j["hand"] + d * L * 0.58, d=d, L=L: 1 + 1.1 * max(0.0, (p - a).dot(d) / (L * 0.12)))
        out = (Vector((sg, 0, 0)) - d * sg * d.x).normalized()
        m = j["hand"] + d * L * 0.36
        f.shell("bracer", SECOND, hand, [(j["hand"] + d * L * 0.66, d + out * 0.5), (j["hand"] + d * 0.02, -d + out * 0.4), (m + out * 0.004, -out)], 0.020,
                only=own, trim=True, smooth=3)
        f.dome("bracer", GEM, m + out * (f.reach(m, out, 0.02, next(iter(fore))) + 0.016), (d * 0.022, d.cross(out).normalized() * 0.012, out * 0.010), fore, cut=0, rows=2, cols=8, glow=0.4, rim=False)
        for i in range(5):
            p = j["hand"] + d * (0.05 + 0.030 * i)
            wide = max(f.reach(p, x, 0.02, next(iter(fore))) for x in (out, -out, front, back)) + 0.012
            f.tube("coils", TRIM if i % 2 else SECOND, p, p + d * 0.020, wide, wide, fore, thick=0.014)
        f.dome("coils", GEM, j["hand"] + d * 0.12 + front * (f.reach(j["hand"] + d * 0.12, front, 0.02, next(iter(fore))) + 0.012), (d * 0.016, d.cross(front).normalized() * 0.016, front * 0.014), fore, cut=0, rows=2, cols=8, glow=1.0, rim=False)

        ankle, kn = j["foot"].z, j["knee"].z
        own = lambda w, b=[build_npcs.BONE_ORDER.index(f"{n}_{s}") for n in ("Leg", "Shin", "Foot")]: sum(w.get(i, 0) for i in b) > 0.5
        legs = {"boots", "suit"}
        f.shell("boot_low", MAIN, legs, [((0, 0, ankle + 0.05), up)], 0.006, only=own)
        f.shell("boot_low", TRIM, legs, [((0, 0, ankle + 0.062), up), ((0, 0, ankle + 0.036), down)], 0.012, only=own)
        f.shell("boot_high", MAIN, {"boots"}, [], 0.008, only=own)
        f.shell("boot_high", TRIM, {"boots"}, [((0, 0, kn - 0.105), down)], 0.019, only=own,
                bulge=lambda p, z=kn - 0.105: 1 + 0.5 * max(0.0, (p.z - z) / 0.053))
        leg_at = lambda z, j=j: j["foot"].lerp(j["knee"], (z - ankle) / (kn - ankle))
        ridge = lambda x0, z0, h: lambda p: 1 + 0.7 * max(0.0, 1 - abs(p.x - x0) / 0.045) * max(0.0, 1 - abs(p.z - z0) / h)
        kx = j["knee"].x
        f.shell("kneeguard", SECOND, legs, [((0, j["knee"].y - 0.012, 0), back), ((kx, 0, kn + 0.075), (0.5, 0, 1)), ((kx, 0, kn + 0.075), (-0.5, 0, 1)),
                ((0, 0, kn - 0.040), down)], 0.024, only=own, trim=True, bulge=ridge(kx, kn, 0.08), smooth=2)
        mid = leg_at(ankle + (kn - ankle) * 0.5)
        lo, hi = ankle + 0.055, kn - 0.105
        f.shell("greave", SECOND, legs, [((0, mid.y - 0.008, 0), back), ((0, 0, hi), up), ((kx, 0, lo), (0.6, 0, -1)), ((kx, 0, lo), (-0.6, 0, -1))],
                0.017, only=own, trim=True, bulge=ridge(kx, (lo + hi) / 2, 0.20), smooth=2)
        f.shell("sole", SECOND, {"boots"}, [((0, 0, 0.030), up)], 0.012, only=own)


def near_to(x, parts):
    return round(x * parts) / parts


def tidy(work, arm):
    """Take away what is under something else, or it shows through as they
    move: the skin under the suit, all but head and hands, and the suit under
    a boot."""
    me = work.data
    kind = ["suit" if m and "Outfits" in m.name else "boots" if m and "Shoes" in m.name else
            "skin" if m and "Body" in m.name and "SKIN" in m.name else "" for m in me.materials]
    high = lambda k: max((me.vertices[v].co.z for p in me.polygons if kind[p.material_index] == k for v in p.vertices), default=None)
    boot, neck = high("boots"), high("suit")
    if boot is None or neck is None:
        return
    at = lambda n: arm.matrix_world @ arm.data.bones[n].head_local
    hands = [(at(f"J_Bip_{s}_Hand"), (at(f"J_Bip_{s}_LowerArm") - at(f"J_Bip_{s}_Hand")).normalized()) for s in "LR"]
    shown = lambda p: p.z > neck - 0.03 or any((p - h).length < 0.24 and (p - h).dot(d) < 0.03 and abs(p.x) > abs(h.x) - 0.09 for h, d in hands)
    bm = bmesh.new()
    bm.from_mesh(me)
    suit = [f for f in bm.faces if kind[f.material_index] == "suit"]
    parts = list({v for f in suit for v in f.verts}) + list({e for f in suit for e in f.edges}) + suit
    bmesh.ops.bisect_plane(bm, geom=parts, dist=1e-4, plane_co=(0, 0, boot - 0.012), plane_no=(0, 0, -1), clear_outer=True)
    gone = [f for f in bm.faces if kind[f.material_index] == "skin" and not shown(f.calc_center_median())]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(me)
    bm.free()
    me.update()


def write(work, arm, bones, place, outp):
    """place is (cx, lowest z, -y centre, scale), as the hero was put."""
    f = Fitter(work, arm, bones)
    fit(f)
    only = os.environ.get("GEAR_PARTS", "").split()     # or every part
    if only:
        keep = {PARTS.index(p) for p in only}
        f.out = [t for t in f.out if t[0] in keep]
        falls = {q[0] for q in f.points if q[0] != LIMBS} & keep
        f.points = [q for q in f.points if q[0] in falls or (falls and q[0] == LIMBS)]
    cx, mny, cz, s = place
    # One vertex a corner's place, part, dye, shade and side: hard edges stay hard.
    near = {}
    flat = []
    for part, dye, shade, glow, pts, wts in f.out:
        n = (pts[1] - pts[0]).cross(pts[2] - pts[0])
        if n.length < 1e-10:
            continue
        flat.append((part, dye, shade, glow, pts, wts, n))
        for p in pts:
            near.setdefault((part, dye, tuple(round(x, 4) for x in p)), []).append(n)
    verts, skin, index, seen = [], [], [], {}
    for part, dye, shade, glow, pts, wts, n in flat:
        un = n.normalized()
        for p, w in zip(pts, wts):
            m = Vector()
            for o in near[(part, dye, tuple(round(x, 4) for x in p))]:
                if o.normalized().dot(un) > 0.70:
                    m += o
            m.normalize()
            key = (part, dye, round(shade, 2), round(glow, 2), tuple(round(x, 4) for x in p), tuple(round(x, 1) for x in m))
            i = seen.get(key)
            if i is None:
                i = seen[key] = len(verts) // 16
                # Rounded to a quarter of a millimetre, so that they pack small.
                verts += [near_to(x, 4096) for x in ((p.x - cx) * s, (p.z - mny) * s, (-p.y - cz) * s)]
                verts += [near_to(x, 32) for x in (m.x, m.z, -m.y)]
                verts += [part, 0.0, dye, near_to(shade, 64), 0.0, 1.0, 15.0, glow, 0.0, 0.0]
                best = sorted(w.items(), key=lambda q: -q[1])[:4]
                t = sum(x for _b, x in best)
                best += [(0, 0.0)] * (4 - len(best))
                ws = [near_to(x / t, 32) for _b, x in best]
                ws[0] += 1 - sum(ws)
                skin += [float(b) if x else 0.0 for (b, _x), x in zip(best, ws)] + ws + [0.0, 0.0]
            index.append(i)
    vc = len(verts) // 16
    # A cloth's points, in their order, and the limbs: no faces are drawn of them
    # but the cloth's own, for a view that has no solver.
    first = {}
    for n, (part, much, dye, p, w) in enumerate(f.points):
        i = len(verts) // 16
        first.setdefault(part, i)
        verts += [(p.x - cx) * s, (p.z - mny) * s, (-p.y - cz) * s, 0.0, 0.0, -1.0,
                  part, much * (s if part == LIMBS else 1), dye, 1.0, 0.0, 1.0, 15.0, 0.0, 0.0, 0.0]
        best = sorted(w.items(), key=lambda q: -q[1])[:4]
        t = sum(x for _b, x in best)
        best += [(0, 0.0)] * (4 - len(best))
        skin += [float(b) for b, _x in best] + [x / t for _b, x in best] + [0.0, 0.0]
    for part in first:
        if part == LIMBS:
            continue
        of = [q for q in f.points if q[0] == part]
        cols, whole = abs(of[0][1]), of[0][1] < 0
        for r in range(len(of) // cols - 1):
            for c in range(cols if whole else cols - 1):
                i, j = first[part] + r * cols + c, first[part] + r * cols + (c + 1) % cols
                index += [i, i + cols, j + cols, i, j + cols, j]
    vc = len(verts) // 16
    with open(outp, "wb") as h:
        h.write(struct.pack("<4sIII", b"VMSH", 5, vc, len(index)))
        h.write(struct.pack(f"<{len(verts)}f", *verts))
        h.write(struct.pack(f"<{len(index)}I", *index))
        h.write(struct.pack(f"<{len(skin)}f", *skin))
        h.write(struct.pack("<II", len(build_npcs.BONE_ORDER), 0))
    print(f"build_gear: {outp}: {vc} verts, {len(index) // 3} tris")
