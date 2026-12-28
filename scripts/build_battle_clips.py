#!/usr/bin/env python3
"""Give the party's models their battle moves.

  python3 scripts/build_battle_clips.py OnlineResume/wwwroot/webgpu/models/party_*.bin

Reads a rigged VMSH v5 model, finds its joints from the clips and the skin it
already has, and writes the moves below over the clips of the same names, in
place.  The other clips keep their frames.  Running it again changes nothing.

Every move lands its blow at LAND seconds: webgpu3d.js holds the effect, the
number and the shake until then.

Angles are in degrees about the model's own axes, in the parent's frame: it
faces +z, x is its left and y is up.  About x, minus raises a limb forward and
plus leans the back forward; about y, minus turns to its right; about z, minus
takes the right arm out from the side.  WEAPON is the Cape bone, which no hero
is skinned to.  It carries what is in the right hand, and is given where that
points: (down from level, to its left).
"""
import math
import struct
import sys

import numpy as np

BONES = ["Pelvis", "Spine", "Head", "Arm_L", "Arm_R", "Leg_L", "Leg_R", "Weapon",
         "Shin_L", "Shin_R", "Fore_L", "Fore_R", "Foot_L", "Foot_R"]
PARENT = {"Spine": "Pelvis", "Head": "Spine", "Arm_L": "Spine", "Arm_R": "Spine",
          "Leg_L": "Pelvis", "Leg_R": "Pelvis", "Shin_L": "Leg_L", "Shin_R": "Leg_R",
          "Fore_L": "Arm_L", "Fore_R": "Arm_R", "Foot_L": "Shin_L", "Foot_R": "Shin_R"}
ORDER = ["Pelvis", "Spine", "Head", "Arm_L", "Arm_R", "Fore_L", "Fore_R",
         "Leg_L", "Leg_R", "Shin_L", "Shin_R", "Foot_L", "Foot_R"]
W = BONES.index("Weapon")

FPS = 72
LAND = 0.30
LENGTH = 0.72
# How far below level a weapon points in a hanging hand (weapons.js: REST).
REST = 30

STAND = {"Weapon": (REST, 0)}
LUNGE = {"Leg_L": (-46, 0, 0), "Shin_L": (44, 0, 0), "Leg_R": (26, 0, 0), "Shin_R": (12, 0, 0)}
BRACE = {"Leg_L": (-16, 0, 0), "Shin_L": (14, 0, 0), "Leg_R": (12, 0, 0), "Shin_R": (16, 0, 0)}

MOVES = {
    # Blades: from high on the right, down across the body.
    "attack": [
        (0.16, {**BRACE, "Spine": (-6, -34, 0), "Head": (4, 26, 0), "Arm_R": (-128, -28, 0),
                "Fore_R": (-58, 0, 0), "Arm_L": (-38, 0, 14), "Fore_L": (-40, 0, 0), "Weapon": (-118, -30)}),
        (0.23, {**BRACE, "Spine": (-8, -40, 0), "Head": (5, 30, 0), "Arm_R": (-136, -30, 0),
                "Fore_R": (-64, 0, 0), "Arm_L": (-44, 0, 16), "Fore_L": (-44, 0, 0), "Weapon": (-128, -34)}),
        (0.30, {**LUNGE, "Spine": (16, 16, 0), "Head": (-8, -12, 0), "Arm_R": (-84, -6, 0),
                "Fore_R": (-8, 0, 0), "Arm_L": (10, 0, 22), "Fore_L": (-30, 0, 0), "Weapon": (2, 8)}),
        (0.37, {**LUNGE, "Spine": (22, 40, 0), "Head": (-10, -30, 0), "Arm_R": (-58, 34, 0),
                "Fore_R": (-10, 0, 0), "Arm_L": (28, 0, 24), "Fore_L": (-24, 0, 0), "Weapon": (38, 66)}),
        (0.50, {**LUNGE, "Spine": (22, 42, 0), "Head": (-10, -32, 0), "Arm_R": (-54, 38, 0),
                "Fore_R": (-14, 0, 0), "Arm_L": (26, 0, 22), "Fore_L": (-26, 0, 0), "Weapon": (42, 72)}),
    ],
    # Mauls and axes: up over the head in both hands, and down.
    "smash": [
        (0.17, {**BRACE, "Spine": (-14, -8, 0), "Head": (6, 6, 0), "Arm_R": (-158, 8, 0),
                "Fore_R": (-46, 0, 0), "Arm_L": (-150, -14, 0), "Fore_L": (-52, 0, 0), "Weapon": (-128, 0)}),
        (0.24, {**BRACE, "Spine": (-18, -8, 0), "Head": (8, 6, 0), "Arm_R": (-166, 8, 0),
                "Fore_R": (-54, 0, 0), "Arm_L": (-158, -14, 0), "Fore_L": (-58, 0, 0), "Weapon": (-142, 0)}),
        (0.30, {**LUNGE, "Spine": (28, 6, 0), "Head": (-14, -4, 0), "Arm_R": (-92, 12, 0),
                "Fore_R": (-8, 0, 0), "Arm_L": (-90, -26, 0), "Fore_L": (-16, 0, 0), "Weapon": (8, 0)}),
        (0.36, {**LUNGE, "Spine": (40, 8, 0), "Head": (-20, -6, 0), "Arm_R": (-70, 12, 0),
                "Fore_R": (-8, 0, 0), "Arm_L": (-68, -26, 0), "Fore_L": (-16, 0, 0), "Weapon": (42, 0)}),
        (0.52, {**LUNGE, "Spine": (38, 8, 0), "Head": (-18, -6, 0), "Arm_R": (-68, 12, 0),
                "Fore_R": (-10, 0, 0), "Arm_L": (-66, -26, 0), "Fore_L": (-18, 0, 0), "Weapon": (44, 0)}),
    ],
    # Spears, rapiers and knives: drawn back to the hip, then the whole
    # body behind the point.
    "thrust": [
        (0.16, {**BRACE, "Spine": (-2, -42, 0), "Head": (2, 36, 0), "Arm_R": (34, 0, -10),
                "Fore_R": (-92, 0, 0), "Arm_L": (-62, 20, 0), "Fore_L": (-24, 0, 0), "Weapon": (0, 0)}),
        (0.23, {**BRACE, "Spine": (-4, -48, 0), "Head": (2, 42, 0), "Arm_R": (42, 0, -12),
                "Fore_R": (-98, 0, 0), "Arm_L": (-68, 24, 0), "Fore_L": (-20, 0, 0), "Weapon": (0, 0)}),
        (0.30, {**LUNGE, "Spine": (16, 34, 0), "Head": (-8, -28, 0), "Arm_R": (-96, -30, 0),
                "Fore_R": (-4, 0, 0), "Arm_L": (32, 0, 18), "Fore_L": (-18, 0, 0), "Weapon": (0, 0)}),
        (0.46, {**LUNGE, "Spine": (18, 38, 0), "Head": (-8, -32, 0), "Arm_R": (-98, -34, 0),
                "Fore_R": (-2, 0, 0), "Arm_L": (36, 0, 20), "Fore_L": (-18, 0, 0), "Weapon": (0, 0)}),
    ],
    # The bow: side on, the left arm at the mark and the right hand at the cheek.
    "shoot": [
        (0.14, {**BRACE, "Spine": (0, -50, 0), "Head": (0, 46, 0), "Arm_L": (-88, 50, 0),
                "Arm_R": (-84, 14, 0), "Fore_R": (-30, 0, 0)}),
        (0.28, {**BRACE, "Spine": (-3, -56, 0), "Head": (0, 52, 0), "Arm_L": (-90, 56, 0),
                "Arm_R": (-86, -56, 0), "Fore_R": (-138, 0, 0)}),
        (0.33, {**BRACE, "Spine": (-4, -58, 0), "Head": (0, 54, 0), "Arm_L": (-92, 58, 0),
                "Arm_R": (-80, -78, 0), "Fore_R": (-84, 0, 0)}),
        (0.50, {**BRACE, "Spine": (-3, -56, 0), "Head": (0, 52, 0), "Arm_L": (-90, 56, 0),
                "Arm_R": (-76, -76, 0), "Fore_R": (-78, 0, 0)}),
    ],
    # Staves, wands and voices: gathered in, then up and out.
    "cast": [
        (0.18, {**BRACE, "Spine": (10, -14, 0), "Head": (8, 8, 0), "Arm_R": (-40, 18, 0),
                "Fore_R": (-92, 0, 0), "Arm_L": (-44, -18, 0), "Fore_L": (-84, 0, 0), "Weapon": (-86, 0)}),
        (0.30, {**BRACE, "Spine": (-6, 14, 0), "Head": (-10, -8, 0), "Arm_R": (-132, -8, 0),
                "Fore_R": (-10, 0, 0), "Arm_L": (-66, 24, 0), "Fore_L": (-14, 0, 0), "Weapon": (-58, 0)}),
        (0.54, {**BRACE, "Spine": (-8, 14, 0), "Head": (-14, -8, 0), "Arm_R": (-138, -10, 0),
                "Fore_R": (-8, 0, 0), "Arm_L": (-72, 28, 0), "Fore_L": (-12, 0, 0), "Weapon": (-62, 0)}),
    ],
}


def turn(rx, ry, rz):
    a, b, c = (math.radians(v) for v in (rx, ry, rz))
    x = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    y = np.array([[math.cos(b), 0, math.sin(b)], [0, 1, 0], [-math.sin(b), 0, math.cos(b)]])
    z = np.array([[math.cos(c), -math.sin(c), 0], [math.sin(c), math.cos(c), 0], [0, 0, 1]])
    return y @ x @ z


def matrix(q):
    w, x, y, z = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
                     [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
                     [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])


def quaternion(m):
    w = math.sqrt(max(0.0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    x = math.copysign(math.sqrt(max(0.0, 1 + m[0, 0] - m[1, 1] - m[2, 2])) / 2, m[2, 1] - m[1, 2])
    y = math.copysign(math.sqrt(max(0.0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2, m[0, 2] - m[2, 0])
    z = math.copysign(math.sqrt(max(0.0, 1 - m[0, 0] - m[1, 1] + m[2, 2])) / 2, m[1, 0] - m[0, 1])
    q = np.array([w, x, y, z])
    return q / np.linalg.norm(q)


def read(path):
    data = open(path, "rb").read()
    magic, version, verts, indices = struct.unpack("<4sIII", data[:16])
    if version != 5:
        raise SystemExit(f"{path}: VMSH v{version}, not v5")
    at = 16 + verts * 64 + indices * 4
    skin = np.frombuffer(data, "<f4", verts * 10, at).reshape(verts, 10)
    pos = np.frombuffer(data, "<f4", verts * 16, 16).reshape(verts, 16)[:, :3]
    at += verts * 40
    head = data[:at]
    bones, count = struct.unpack("<II", data[at:at + 8])
    at += 8
    clips = {}
    for _ in range(count):
        n = data[at]
        name = data[at + 1:at + 1 + n].decode()
        at += 1 + n
        dur, frames, fps = struct.unpack("<fII", data[at:at + 12])
        at += 12
        size = frames * bones * 7
        clips[name] = (dur, fps, np.frombuffer(data, "<f4", size, at).reshape(frames, bones, 7).copy())
        at += size * 4
    if bones != len(BONES) or at != len(data):
        raise SystemExit(f"{path}: not a model this can read")
    return head, pos, skin, clips


def slice_end(pos, share, low):
    """The middle of the lowest (or highest) 9 cm of what a bone moves."""
    own = pos[share > 0.6]
    y = own[:, 1]
    return own[y < y.min() + 0.09].mean(0) if low else own[y > y.max() - 0.09].mean(0)


def joints(pos, skin, clips):
    share = np.zeros((len(pos), len(BONES)))
    for j in range(4):
        np.add.at(share, (np.arange(len(pos)), skin[:, j].astype(int)), skin[:, 4 + j])
    if (share[:, W] > 0.01).any():
        raise SystemExit("the model is skinned to the bone that carries weapons")
    at = {}
    walk = clips["walk"][2]
    for name, parent in PARENT.items():
        if name[:4] in ("Fore", "Foot"):
            continue
        # The point a bone and its parent agree on in every frame.
        a, b = [], []
        for frames in (walk, clips["idle"][2], clips["hit"][2]):
            for f in frames:
                c, p = f[BONES.index(name)], f[BONES.index(parent)]
                a.append(matrix(c[:4]) - matrix(p[:4]))
                b.append(p[4:] - c[4:])
        at[name] = np.linalg.lstsq(np.vstack(a), np.hstack(b), rcond=1e-3)[0]
    # Limbs that only hinge fix no single point: their joint is taken from the skin.
    for side in "LR":
        at["Fore_" + side] = slice_end(pos, share[:, BONES.index("Arm_" + side)], True)
        at["Foot_" + side] = slice_end(pos, share[:, BONES.index("Foot_" + side)], False)
        x = at["Leg_" + side][0]
        at["Shin_" + side] = np.array([x, at["Shin_" + side][1], at["Shin_" + side][2]])
    at["Pelvis"] = np.array([0.0, at["Leg_L"][1], at["Leg_L"][2]])
    hand = slice_end(pos, share[:, BONES.index("Fore_R")], True)
    soles = [pos[share[:, BONES.index("Foot_" + s)] > 0.6] for s in "LR"]
    return at, hand, soles


def between(keys, t):
    """The angles at t: eased between keys, quick into the blow."""
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if t <= t1:
            k = (t - t0) / (t1 - t0)
            k = k * k if abs(t1 - LAND) < 1e-6 else k * k * (3 - 2 * k)
            out = {}
            for name in set(a) | set(b):
                zero = STAND.get(name, (0, 0, 0))
                p, q = a.get(name, zero), b.get(name, zero)
                out[name] = tuple(u + (v - u) * k for u, v in zip(p, q))
            return out
    return keys[-1][1]


def frame(pose, at, hand, soles):
    rot, pos = {}, {}
    for name in ORDER:
        angles = pose.get(name, (0, 0, 0))
        if name.startswith("Foot"):
            # The soles stay level whatever the legs do.
            side = name[-1]
            angles = (-pose.get("Leg_" + side, (0,))[0] - pose.get("Shin_" + side, (0,))[0], 0, 0)
        own = turn(*angles)
        parent = PARENT.get(name)
        if parent is None:
            rot[name], pos[name] = own, at[name] - own @ at[name]
        else:
            r = rot[parent] @ own
            rot[name] = r
            pos[name] = rot[parent] @ at[name] + pos[parent] - r @ at[name]
    held = rot["Fore_R"] @ hand + pos["Fore_R"]
    if "Weapon" in pose:
        down, left = pose["Weapon"]
        rot["Weapon"] = turn(0, left, 0) @ turn(down - REST, 0, 0)
    else:
        rot["Weapon"] = rot["Fore_R"]
    pos["Weapon"] = held - rot["Weapon"] @ hand
    # Bent legs lower the hips until the lower foot is on the ground.
    lift = min((s @ rot[f].T + pos[f])[:, 1].min() for s, f in zip(soles, ("Foot_L", "Foot_R")))
    lift -= min(s[:, 1].min() for s in soles)
    return np.array([[*quaternion(rot[b]), *(pos[b] - (0, lift, 0))] for b in BONES], "<f4")


def rebuild(path):
    head, pos, skin, clips = read(path)
    at, hand, soles = joints(pos, skin, clips)
    for name, (_dur, _fps, frames) in clips.items():
        if name not in MOVES:
            frames[:, W] = frames[:, BONES.index("Fore_R")]
    for name, keys in MOVES.items():
        full = [(0.0, STAND), *keys, (LENGTH, STAND)]
        if name == "shoot":
            full = [(0.0, {}), *keys, (LENGTH, {})]
        n = round(LENGTH * FPS) + 1
        clips[name] = (n / FPS, FPS, np.stack([frame(between(full, i / FPS), at, hand, soles) for i in range(n)]))
    out = bytearray(head)
    out += struct.pack("<II", len(BONES), len(clips))
    for name in sorted(clips):
        dur, fps, frames = clips[name]
        out += bytes([len(name)]) + name.encode() + struct.pack("<fII", dur, len(frames), fps)
        out += frames.astype("<f4").tobytes()
    with open(path, "wb") as f:
        f.write(out)
    print(f"{path}: hand at {np.round(hand, 2)}, {len(MOVES)} moves")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    for model in sys.argv[1:]:
        rebuild(model)
