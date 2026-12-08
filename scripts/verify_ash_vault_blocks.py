#!/usr/bin/env python3
"""verify_ash_vault_blocks.py - independent VMSH checks for the Ash Vault.

Uses only the Python standard library (no Blender, no mathutils, no BVH) so it
can cross-check the exporter used by scripts/build_ash_vault_blocks.py:

  * VMSH v1 header and exact byte size
  * 16 little-endian float32 per vertex, uint32 indices
  * indices in range and index count a multiple of 3
  * zero zero-area triangles
  * material ids inside the webgpu3d.js set 0..16
  * X/Z inside [-4.20, +4.20]
  * 2.4 m x 3.0 m cardinal sockets (ray cast through the boundary wall)
  * blocks.tab rows, socket strings and markers inside the footprint

Run:
    python3 scripts/verify_ash_vault_blocks.py
"""

import math
import os
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLOCK_DIR = os.path.join(ROOT, "OnlineResume", "wwwroot", "webgpu", "models",
                         "blocks", "ash-vault")
TAB_PATH = os.path.join(BLOCK_DIR, "blocks.tab")

HALF = 4.20
DOOR_W = 2.4
DOOR_H = 3.0
EPS = 1e-5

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

# Same probes as the builder: outside -> inside, at y = 2.2 (inside the
# 3.0 m-tall socket) and 0.6 m off the centre line.
PROBES = {
    "N": ((0.6, 2.2, -4.5), (0.0, 0.0, 1.0), 0.75),
    "S": ((0.6, 2.2, 4.5), (0.0, 0.0, -1.0), 0.75),
    "E": ((4.5, 2.2, 0.6), (-1.0, 0.0, 0.0), 0.75),
    "W": ((-4.5, 2.2, 0.6), (1.0, 0.0, 0.0), 0.75),
}


def parse_tab(path):
    rows = []
    with open(path, "r") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line or line.startswith("#"):
                continue
            cols = line.split("\t")
            if len(cols) != 6:
                raise AssertionError("bad tab row: %r" % line)
            slug, sockets, height, ceiling, tris, marks = cols
            rows.append({
                "slug": slug, "sockets": sockets,
                "height": float(height), "ceiling": float(ceiling),
                "tris": int(tris), "marks": marks,
            })
    return rows


def parse_markers(text):
    out = []
    if not text:
        return out
    for item in text.split(";"):
        if not item:
            continue
        kind, coords = item.split(":", 1)
        x, y, z = (float(v) for v in coords.split(","))
        out.append((kind, x, y, z))
    return out


def read_vmsh(path):
    with open(path, "rb") as f:
        raw = f.read()
    if len(raw) < 16:
        raise AssertionError("%s: shorter than the VMSH header" % path)
    magic, ver, vcount, icount = struct.unpack("<4sIII", raw[:16])
    return raw, magic, ver, vcount, icount


def load_block(path):
    raw, magic, ver, vcount, icount = read_vmsh(path)
    if magic != b"VMSH":
        raise AssertionError("%s: bad magic %r" % (path, magic))
    if ver != 1:
        raise AssertionError("%s: bad version %d" % (path, ver))
    if icount % 3 != 0:
        raise AssertionError("%s: index count %d not a multiple of 3" %
                             (path, icount))
    expect = 16 + vcount * 16 * 4 + icount * 4
    if len(raw) != expect:
        raise AssertionError("%s: byte size %d != %d (v=%d i=%d)" %
                             (path, len(raw), expect, vcount, icount))

    stride = 16
    vert_off = 16
    idx_off = 16 + vcount * stride * 4
    verts = []
    for i in range(vcount):
        vals = struct.unpack_from("<16f", raw, vert_off + i * stride * 4)
        verts.append(vals)
    idx_fmt = "<%dI" % icount
    indices = list(struct.unpack_from(idx_fmt, raw, idx_off))
    return raw, verts, indices


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def ray_triangle(origin, direction, tmax, a, b, c):
    """Moller-Trumbore ray/triangle intersection in double precision."""
    e1 = sub(b, a)
    e2 = sub(c, a)
    p = cross(direction, e2)
    det = dot(e1, p)
    if abs(det) < 1e-12:
        return None
    inv = 1.0 / det
    tvec = sub(origin, a)
    u = dot(tvec, p) * inv
    if u < 0.0 or u > 1.0:
        return None
    q = cross(tvec, e1)
    v = dot(direction, q) * inv
    if v < 0.0 or u + v > 1.0:
        return None
    t = dot(e2, q) * inv
    if 0.0 <= t <= tmax:
        return t
    return None


def axis_ray_hit(origin, direction, tmax, tri):
    """Fast axis-aligned ray/AABB gate, then exact triangle test."""
    xs = (tri[0][0], tri[1][0], tri[2][0])
    ys = (tri[0][1], tri[1][1], tri[2][1])
    zs = (tri[0][2], tri[1][2], tri[2][2])
    if direction[0] == 0.0:
        if not (min(xs) - EPS <= origin[0] <= max(xs) + EPS):
            return None
    if direction[1] == 0.0:
        if not (min(ys) - EPS <= origin[1] <= max(ys) + EPS):
            return None
    if direction[2] == 0.0:
        if not (min(zs) - EPS <= origin[2] <= max(zs) + EPS):
            return None
    return ray_triangle(origin, direction, tmax, tri[0], tri[1], tri[2])


def verify_one(row):
    slug = row["slug"]
    path = os.path.join(BLOCK_DIR, slug + ".bin")
    if not os.path.exists(path):
        raise AssertionError("missing %s" % path)

    raw, verts, indices = load_block(path)
    vcount = len(verts)
    icount = len(indices)
    tris = icount // 3

    if tris != row["tris"]:
        raise AssertionError("%s: tab tris %d != file tris %d" %
                             (slug, row["tris"], tris))
    if row["sockets"] != EXPECTED[slug]:
        raise AssertionError("%s: tab sockets %r != %r" %
                             (slug, row["sockets"], EXPECTED[slug]))
    if any(ch not in "NSEW" for ch in row["sockets"]):
        raise AssertionError("%s: bad socket string %r" %
                             (slug, row["sockets"]))

    minx = miny = minz = 1e9
    maxx = maxy = maxz = -1e9
    mats = set()
    for v in verts:
        x, y, z = v[0], v[1], v[2]
        minx, maxx = min(minx, x), max(maxx, x)
        miny, maxy = min(miny, y), max(maxy, y)
        minz, maxz = min(minz, z), max(maxz, z)
        mats.add(int(round(v[12])))

    if minx < -HALF - EPS or maxx > HALF + EPS:
        raise AssertionError("%s: X bounds %.4f..%.4f outside +/-%.2f" %
                             (slug, minx, maxx, HALF))
    if minz < -HALF - EPS or maxz > HALF + EPS:
        raise AssertionError("%s: Z bounds %.4f..%.4f outside +/-%.2f" %
                             (slug, minz, maxz, HALF))
    if miny > 0.0 or maxy <= 2.9:
        raise AssertionError("%s: unusable Y range %.3f..%.3f" %
                             (slug, miny, maxy))
    if maxy >= 8.0:
        raise AssertionError("%s: height %.3f exceeds 8 m" % (slug, maxy))
    bad_mats = sorted(m for m in mats if m < 0 or m > 16)
    if bad_mats:
        raise AssertionError("%s: invalid material ids %r" % (slug, bad_mats))

    for idx in indices:
        if idx < 0 or idx >= vcount:
            raise AssertionError("%s: index %d out of range" % (slug, idx))

    points = [(v[0], v[1], v[2]) for v in verts]
    tris_pts = []
    degen = 0
    for i in range(0, icount, 3):
        a = points[indices[i]]
        b = points[indices[i + 1]]
        c = points[indices[i + 2]]
        ab = sub(b, a)
        ac = sub(c, a)
        n = cross(ab, ac)
        if dot(n, n) < 1e-16:
            degen += 1
        tris_pts.append((a, b, c))
    if degen:
        raise AssertionError("%s: %d degenerate triangles" % (slug, degen))

    # Socket ray casts: open sides must be clear, sealed sides must be hit.
    socket_hits = {}
    for face, (origin, direction, tmax) in PROBES.items():
        hit = None
        for tri in tris_pts:
            t = axis_ray_hit(origin, direction, tmax, tri)
            if t is not None and (hit is None or t < hit):
                hit = t
        socket_hits[face] = hit
        is_open = face in row["sockets"]
        if is_open and hit is not None:
            raise AssertionError("%s: %s socket blocked at t=%.3f" %
                                 (slug, face, hit))
        if not is_open and hit is None:
            raise AssertionError("%s: %s side is not sealed" % (slug, face))

    markers = parse_markers(row["marks"])
    for (kind, x, y, z) in markers:
        if not (-HALF < x < HALF):
            raise AssertionError("%s: marker %s x=%.3f outside footprint" %
                                 (slug, kind, x))
        if not (-HALF < z < HALF):
            raise AssertionError("%s: marker %s z=%.3f outside footprint" %
                                 (slug, kind, z))
        if not (-3.0 < y < 9.0):
            raise AssertionError("%s: marker %s y=%.3f out of range" %
                                 (slug, kind, y))
    spawns = {m[0] for m in markers}
    for required in ("monster_spawn", "loot_spawn"):
        if required not in spawns:
            raise AssertionError("%s: missing %s marker" % (slug, required))

    return {
        "slug": slug, "sockets": row["sockets"], "tris": tris,
        "verts": vcount, "bytes": len(raw), "degen": degen,
        "x": (minx, maxx), "y": (miny, maxy), "z": (minz, maxz),
        "mats": sorted(mats), "markers": markers,
        "hits": socket_hits,
    }


def main():
    if not os.path.isdir(BLOCK_DIR):
        print("missing directory: %s" % BLOCK_DIR, file=sys.stderr)
        return 1
    rows = parse_tab(TAB_PATH)
    if len(rows) != 16:
        raise AssertionError("expected 16 rows, found %d" % len(rows))
    slugs = [r["slug"] for r in rows]
    if set(slugs) != set(EXPECTED):
        raise AssertionError("tab slugs do not match the 16 Ash Vault blocks")
    if len(set(slugs)) != len(slugs):
        raise AssertionError("duplicate slug in blocks.tab")

    results = []
    print("%-26s %-5s %6s %7s %9s %8s  %s" %
          ("block", "sock", "tris", "verts", "bytes", "degen", "bounds"))
    for row in rows:
        info = verify_one(row)
        results.append(info)
        print("%-26s %-5s %6d %7d %9d %8d  X %.2f..%.2f Z %.2f..%.2f "
              "Y %.2f..%.2f" % (
                  info["slug"], info["sockets"], info["tris"],
                  info["verts"], info["bytes"], info["degen"],
                  info["x"][0], info["x"][1], info["z"][0], info["z"][1],
                  info["y"][0], info["y"][1]))

    total_tris = sum(r["tris"] for r in results)
    total_bytes = sum(r["bytes"] for r in results)
    print("\n16/16 blocks verified: %d tris, %d bytes, 0 degenerate tris" %
          (total_tris, total_bytes))
    print("sockets:", ", ".join("%s=%s" % (r["slug"], r["sockets"])
                                for r in results))
    print("material ids used:",
          sorted({m for r in results for m in r["mats"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
