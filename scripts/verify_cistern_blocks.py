#!/usr/bin/env python3
"""verify_cistern_blocks.py - independent validator for the Cistern library.

Reads the exported VMSH v1 files and blocks.tab without Blender, and checks:
  * VMSH header, version, vertex/index counts and exact byte size
  * index range and triangle degeneracy
  * vertex layout, finite values, normal length, material ids 0..16
  * exact 8.4 m footprint: X/Z in [-4.20, +4.20]
  * cardinal socket ray-casts: open sides clear at 2.4 m width / 3.0 m height,
    closed sides sealed, piers and headers present on every side
  * marker coordinates inside the block footprint
  * per-block triangle budget (< 8000)

Run with:
    python3 scripts/verify_cistern_blocks.py
"""

import math
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(ROOT, "OnlineResume", "wwwroot", "webgpu",
                       "models", "blocks", "cistern")
TAB_PATH = os.path.join(OUT_DIR, "blocks.tab")

HALF = 4.2
EPS = 1e-3

EXPECTED = [
    ("cis_cross_aqueduct", "NSEW"),
    ("cis_straight_catwalk", "NS"),
    ("cis_corner_sluice", "NE"),
    ("cis_t_spillway", "NEW"),
    ("cis_basin_nave", "NSW"),
    ("cis_dock_deadend", "S"),
    ("cis_shrine_well", "S"),
    ("cis_cap_grate", "S"),
    ("cis_stair_pump", "NS"),
    ("cis_bridge_chasm", "NS"),
    ("cis_vault_sunken", "S"),
    ("cis_store_corner", "NE"),
    ("cis_rotunda_well", "NSEW"),
    ("cis_cells_t", "NEW"),
    ("cis_culvert_cross", "NSEW"),
    ("cis_boss_reservoir", "S"),
]

ALLOWED_MARKERS = {"monster_spawn", "loot_spawn", "light", "torch"}


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def ray_tri(o, d, a, b, c):
    """Moller-Trumbore; returns t > 0 or None."""
    e1 = sub(b, a)
    e2 = sub(c, a)
    p = cross(d, e2)
    det = dot(e1, p)
    if abs(det) < 1e-10:
        return None
    inv = 1.0 / det
    tv = sub(o, a)
    u = dot(tv, p) * inv
    if u < -1e-9 or u > 1.0 + 1e-9:
        return None
    q = cross(tv, e1)
    v = dot(d, q) * inv
    if v < -1e-9 or u + v > 1.0 + 1e-9:
        return None
    t = dot(e2, q) * inv
    return t if t > 1e-6 else None


def ray_hit(o, d, max_t, tris):
    for (a, b, c) in tris:
        t = ray_tri(o, d, a, b, c)
        if t is not None and t <= max_t:
            return t
    return None


def parse_tab():
    rows = {}
    order = []
    with open(TAB_PATH, "r") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) != 6:
                raise AssertionError("tab row has %d columns: %r" %
                                     (len(parts), line))
            slug, sockets, height, ceiling, tris, marks = parts
            rows[slug] = {
                "sockets": sockets, "height": float(height),
                "ceiling": float(ceiling),
                "tris": int(tris), "marks": marks,
            }
            order.append(slug)
    return rows, order


def check_block(slug, sockets, meta):
    path = os.path.join(OUT_DIR, slug + ".bin")
    with open(path, "rb") as f:
        raw = f.read()
    if len(raw) < 16:
        raise AssertionError("%s: file shorter than header" % slug)
    magic, ver, vcount, icount = struct.unpack("<4sIII", raw[:16])
    if magic != b"VMSH":
        raise AssertionError("%s: bad magic %r" % (slug, magic))
    if ver != 1:
        raise AssertionError("%s: bad version %d" % (slug, ver))
    if icount % 3:
        raise AssertionError("%s: index count %d not /3" % (slug, icount))
    expect = 16 + vcount * 16 * 4 + icount * 4
    if len(raw) != expect:
        raise AssertionError("%s: size %d != %d" % (slug, len(raw), expect))
    if vcount == 0 or icount == 0:
        raise AssertionError("%s: empty mesh" % slug)
    tris_n = icount // 3
    if tris_n >= 8000:
        raise AssertionError("%s: %d tris over budget" % (slug, tris_n))
    if meta["tris"] != tris_n:
        raise AssertionError("%s: tab tris %d != file %d" %
                             (slug, meta["tris"], tris_n))

    vf = struct.unpack("<%df" % (vcount * 16),
                       raw[16:16 + vcount * 16 * 4])
    idx = struct.unpack("<%dI" % icount,
                        raw[16 + vcount * 16 * 4:])
    verts = []
    minx = miny = minz = 1e9
    maxx = maxy = maxz = -1e9
    mats = set()
    for i in range(vcount):
        b = i * 16
        x, y, z = vf[b], vf[b + 1], vf[b + 2]
        nx, ny, nz = vf[b + 3], vf[b + 4], vf[b + 5]
        u, v = vf[b + 6], vf[b + 7]
        r, g, bl, ao = vf[b + 8], vf[b + 9], vf[b + 10], vf[b + 11]
        mid, emissive, seed, spare = vf[b + 12], vf[b + 13], vf[b + 14], vf[b + 15]
        for val in (x, y, z, nx, ny, nz, u, v, r, g, bl, ao,
                    mid, emissive, seed, spare):
            if not math.isfinite(val):
                raise AssertionError("%s: non-finite vertex float" % slug)
        nl = math.sqrt(nx * nx + ny * ny + nz * nz)
        if nl < 0.90 or nl > 1.10:
            raise AssertionError("%s: normal length %.3f" % (slug, nl))
        m = int(round(mid))
        if abs(mid - m) > 1e-4 or m < 0 or m > 16:
            raise AssertionError("%s: invalid material id %r" % (slug, mid))
        mats.add(m)
        if ao < 0.0 or ao > 1.0:
            raise AssertionError("%s: bad alpha %.3f" % (slug, ao))
        verts.append((x, y, z))
        minx, maxx = min(minx, x), max(maxx, x)
        miny, maxy = min(miny, y), max(maxy, y)
        minz, maxz = min(minz, z), max(maxz, z)

    if minx < -HALF - EPS or maxx > HALF + EPS:
        raise AssertionError("%s: X bounds %.4f..%.4f" % (slug, minx, maxx))
    if minz < -HALF - EPS or maxz > HALF + EPS:
        raise AssertionError("%s: Z bounds %.4f..%.4f" % (slug, minz, maxz))
    if abs(minx + HALF) > 2 * EPS or abs(maxx - HALF) > 2 * EPS:
        raise AssertionError("%s: X not flush %.4f..%.4f" % (slug, minx, maxx))
    if abs(minz + HALF) > 2 * EPS or abs(maxz - HALF) > 2 * EPS:
        raise AssertionError("%s: Z not flush %.4f..%.4f" % (slug, minz, maxz))
    if miny > -0.05:
        raise AssertionError("%s: no sub-floor geometry (minY %.3f)" %
                             (slug, miny))
    if maxy < 2.9:
        raise AssertionError("%s: no ceiling/wall (maxY %.3f)" %
                             (slug, maxy))

    tris = []
    degenerate = 0
    min_area = 1e9
    for i in range(0, icount, 3):
        a, b, c = idx[i], idx[i + 1], idx[i + 2]
        if a >= vcount or b >= vcount or c >= vcount:
            raise AssertionError("%s: index out of range" % slug)
        if a == b or b == c or a == c:
            degenerate += 1
            continue
        pa, pb, pc = verts[a], verts[b], verts[c]
        ar = cross(sub(pb, pa), sub(pc, pa))
        area = 0.5 * math.sqrt(dot(ar, ar))
        if area < min_area:
            min_area = area
        if area <= 1e-9:
            degenerate += 1
        tris.append((pa, pb, pc))
    if degenerate:
        raise AssertionError("%s: %d degenerate triangles" % (slug, degenerate))

    # cardinal ray-casts -------------------------------------------------
    sides = {
        "N": ((0.0, 0.0, 1.0), (0.6, 2.2, -4.5)),
        "S": ((0.0, 0.0, -1.0), (0.6, 2.2, 4.5)),
        "E": ((-1.0, 0.0, 0.0), (4.5, 2.2, 0.6)),
        "W": ((1.0, 0.0, 0.0), (-4.5, 2.2, 0.6)),
    }
    for face, (direction, origin) in sides.items():
        d = direction
        open_side = face in sockets
        inside = tuple(origin[k] + d[k] * 0.75 for k in range(3))
        max_t = 0.75
        hit = ray_hit(origin, d, max_t, tris)
        if open_side and hit is not None:
            raise AssertionError("%s: %s socket blocked at t=%.3f" %
                                 (slug, face, hit))
        if not open_side and hit is None:
            raise AssertionError("%s: %s side not sealed" % (slug, face))

        # threshold clear / sealed at y=0.20
        o2 = (origin[0], 0.20, origin[2])
        hit2 = ray_hit(o2, d, max_t, tris)
        if open_side and hit2 is not None:
            raise AssertionError("%s: %s threshold blocked at t=%.3f" %
                                 (slug, face, hit2))
        if not open_side and hit2 is None:
            raise AssertionError("%s: %s threshold open" % (slug, face))

        # 1.6 m off centre must hit a pier on every side
        if face in ("N", "S"):
            o3 = (1.6, 2.2, origin[2])
        else:
            o3 = (origin[0], 2.2, 1.6)
        if ray_hit(o3, d, max_t, tris) is None:
            raise AssertionError("%s: %s pier missing" % (slug, face))

        # header above the 3.0 m opening must be solid on every side
        o4 = (origin[0] if face in ("N", "S") else 0.0, 3.35,
              origin[2] if face in ("E", "W") else 0.0)
        o4 = (0.0, 3.35, origin[2]) if face in ("N", "S") else \
             (origin[0], 3.35, 0.0)
        if ray_hit(o4, d, max_t, tris) is None:
            raise AssertionError("%s: %s header missing" % (slug, face))

    # markers ------------------------------------------------------------
    marks = []
    if meta["marks"]:
        for token in meta["marks"].split(";"):
            bits = token.split(":")
            if len(bits) != 2:
                raise AssertionError("%s: bad marker %r" % (slug, token))
            kind = bits[0]
            xyz = bits[1].split(",")
            if len(xyz) != 3:
                raise AssertionError("%s: bad marker position %r" %
                                     (slug, token))
            x, y, z = (float(t) for t in xyz)
            if kind not in ALLOWED_MARKERS:
                raise AssertionError("%s: unknown marker %r" % (slug, kind))
            if abs(x) > HALF + EPS or abs(z) > HALF + EPS:
                raise AssertionError("%s: marker %s outside footprint" %
                                     (slug, kind))
            if y < -5.0 or y > meta["ceiling"] + 0.6:
                raise AssertionError("%s: marker %s y=%.2f out of range" %
                                     (slug, kind, y))
            marks.append(kind)
    if len(marks) < 2:
        raise AssertionError("%s: needs at least two markers" % slug)
    if "monster_spawn" not in marks:
        raise AssertionError("%s: missing monster_spawn" % slug)
    if "loot_spawn" not in marks:
        raise AssertionError("%s: missing loot_spawn" % slug)
    if not ({"light", "torch"} & set(marks)):
        raise AssertionError("%s: missing light/torch marker" % slug)
    if sum(1 for m in marks if m in ("light", "torch")) > 6:
        raise AssertionError("%s: more than 6 light markers (shader cap)" %
                             slug)

    return {
        "slug": slug, "sockets": sockets, "tris": tris_n,
        "vcount": vcount, "mats": sorted(mats),
        "bounds": (minx, miny, minz, maxx, maxy, maxz),
        "min_area": min_area, "marks": sorted(set(marks)),
    }


def main():
    if not os.path.isdir(OUT_DIR):
        print("missing output dir:", OUT_DIR)
        return 1
    rows, order = parse_tab()
    expected = [s for (s, _) in EXPECTED]
    if sorted(order) != sorted(expected):
        print("tab slugs mismatch")
        print(" expected:", sorted(expected))
        print(" found   :", sorted(order))
        return 1
    for slug, sockets in EXPECTED:
        if slug not in rows:
            print("missing tab row:", slug)
            return 1
        if rows[slug]["sockets"] != sockets:
            print("%s: tab sockets %r != %r" %
                  (slug, rows[slug]["sockets"], sockets))
            return 1

    results = []
    for slug, sockets in EXPECTED:
        res = check_block(slug, sockets, rows[slug])
        results.append(res)
        print("OK %-22s %-5s %5d tris  mats=%s  area>=%.2e" % (
            slug, sockets, res["tris"], ",".join(str(m) for m in res["mats"]),
            res["min_area"]))
    total = sum(r["tris"] for r in results)
    print("\nAll %d blocks verified. total tris: %d" % (len(results), total))
    print("bounds are flush at X/Z +/-4.20; sockets clear/sealed as tabulated.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
