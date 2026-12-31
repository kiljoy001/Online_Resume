#!/usr/bin/env python3
"""Put bones in the generated monsters, and give them their motions.

  python3 scripts/build_creatures.py DIR NAME ...

DIR/NAME.bin is a still VMSH v5 model with a texture of its own beside it,
NAME_tex.png, as hunyuan-sycl's tools/make_asset.sh makes them.  What is
written to wwwroot/webgpu/models is the same with a skin and the clips idle,
attack and hit, and the texture as NAME_tex.webp.  The other battle moves fall back to attack.

The bones are CREATURES': a joint and the end of the limb, in heights of the
model, which faces +z with y up; x is its left.  A corner goes with the bone
whose limb it is nearest, counted in the limb's own thickness, and that is
then smoothed along the surface, so an arm that hangs against a flank does
not take the flank with it.

A pose turns a bone about its joint, in degrees: about x, plus leans forward
and swings a hanging limb back; about y, plus turns to its left; about z, plus
raises its left side.  Three more numbers move it, in heights.
"""
import math
import os
import struct
import sys

import numpy as np
from PIL import Image

from build_clips import quaternion, smooth, turn

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../OnlineResume/wwwroot/webgpu/models")
BONES = 14   # the renderer's count a model
FPS = 48
ATTACK = 0.72
BLOW = 0.21 / 0.48   # where in the attack it lands (webgpu3d.js: FOE_LAND)

# name: (rig, idle, attack, hit).  The rig is bone: (parent, joint, end, thickness).
# "root" holds the whole of it and, lying far below, takes no corners: the
# feet are its children, so they stay put while the body breathes.
ROOT = (None, (0, 0, 0), (0, -9, 0), 0.01)


def wave(u, lag=0.0):
    return math.sin(2 * math.pi * (u - lag))


CREATURES = {
    "pen_whelp": ({
        "root": ROOT,
        "body": ("root", (0, 0.45, -0.20), (0, 0.50, 0.30), 0.25),
        "head": ("body", (0, 0.60, 0.48), (0, 0.76, 0.88), 0.22),
        "tail": ("body", (0, 0.36, -0.42), (0, 0.24, -0.62), 0.09),
        "tip": ("tail", (0, 0.24, -0.62), (0, 0.09, -1.05), 0.06),
        "fore_l": ("root", (0.19, 0.34, 0.42), (0.22, 0.04, 0.58), 0.11),
        "fore_r": ("root", (-0.19, 0.34, 0.42), (-0.22, 0.04, 0.58), 0.11),
        "hind_l": ("root", (0.19, 0.28, -0.12), (0.22, 0.04, -0.18), 0.12),
        "hind_r": ("root", (-0.19, 0.28, -0.12), (-0.22, 0.04, -0.18), 0.12),
    }, (2.2, lambda u: {
        "body": (0, 1.5 * wave(u), 0, 0, 0.012 * wave(u), 0),
        "head": (4 * wave(u, 0.15), 9 * wave(u, 0.1), 4 * wave(u, 0.3)),
        "tail": (0, 8 * wave(u, 0.2), 0), "tip": (0, 14 * wave(u, 0.35), 0),
    }), [
        (0.26, {"root": (0, 0, 0, 0, 0, -0.10), "body": (4, 0, 0, 0, -0.06, -0.05), "head": (14, 0, 0), "tail": (-10, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0.05, 0.30), "body": (-9, 0, 0, 0, 0.04, 0.05), "head": (-16, 0, 8),
                "fore_l": (-34, 0, 0), "fore_r": (-26, 0, 0), "hind_l": (22, 0, 0), "hind_r": (22, 0, 0), "tail": (16, 0, 0)}),
        (0.62, {"root": (0, 0, 0, 0, 0, 0.22), "body": (3, 0, 0), "head": (16, 0, -10)}),
    ], {"root": (0, 0, 0, 0, 0, -0.10), "body": (-5, 8, 0), "head": (-14, 18, 10), "tail": (0, -20, 0)}),

    "stitched_hound": ({
        "root": ROOT,
        "body": ("root", (0.17, 0.56, -0.22), (-0.06, 0.55, 0.18), 0.17),
        "neck_l": ("body", (0.08, 0.64, 0.24), (0.11, 0.80, 0.36), 0.09),
        "head_l": ("neck_l", (0.12, 0.82, 0.38), (0.20, 0.82, 0.50), 0.09),
        "neck_r": ("body", (-0.19, 0.64, 0.24), (-0.25, 0.80, 0.36), 0.09),
        "head_r": ("neck_r", (-0.26, 0.82, 0.38), (-0.34, 0.82, 0.50), 0.09),
        "tail": ("body", (0.27, 0.56, -0.40), (0.36, 0.31, -0.50), 0.04),
        "fore_1": ("root", (-0.23, 0.42, 0.18), (-0.26, 0.03, 0.18), 0.05),
        "fore_2": ("root", (-0.11, 0.42, 0.26), (-0.13, 0.03, 0.26), 0.05),
        "fore_3": ("root", (-0.02, 0.42, 0.28), (-0.03, 0.03, 0.31), 0.05),
        "fore_4": ("root", (0.10, 0.42, 0.28), (0.08, 0.03, 0.32), 0.05),
        "hind_l": ("root", (0.24, 0.44, -0.18), (0.33, 0.04, -0.30), 0.07),
        "hind_r": ("root", (0.07, 0.42, -0.26), (0.12, 0.04, -0.40), 0.07),
    }, (2.6, lambda u: {
        "body": (0, 0, 0, 0, 0.008 * wave(u), 0),
        "neck_l": (3 * wave(u, 0.1), 7 * wave(u), 0), "head_l": (4 * wave(2 * u), 6 * wave(u, 0.2), 0),
        "neck_r": (3 * wave(u, 0.6), 7 * wave(u, 0.4), 0), "head_r": (4 * wave(2 * u, 0.3), 6 * wave(u, 0.6), 0),
        "tail": (0, 14 * wave(2 * u), 0),
    }), [
        (0.26, {"root": (0, 0, 0, 0, 0, -0.08), "body": (-3, 0, 0, 0, -0.02, 0), "neck_l": (-16, 0, 0), "neck_r": (-16, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0.04, 0.24), "body": (4, 0, 0), "neck_l": (34, -12, 0), "head_l": (-14, -20, 0),
                "neck_r": (24, 12, 0), "head_r": (-10, 20, 0), "fore_1": (-22, 0, 0), "fore_2": (-14, 0, 0),
                "fore_3": (-14, 0, 0), "fore_4": (-22, 0, 0), "hind_l": (18, 0, 0), "hind_r": (18, 0, 0), "tail": (30, 0, 0)}),
        (0.62, {"root": (0, 0, 0, 0, 0, 0.18), "neck_l": (16, 10, 0), "neck_r": (32, 0, 0), "head_r": (-14, 16, 0)}),
    ], {"root": (0, 0, 0, 0, 0, -0.07), "body": (-3, 5, 0), "neck_l": (-14, 14, 0), "neck_r": (-8, -16, 0), "tail": (-20, 0, 0)}),

    "vat_born": ({
        "root": ROOT,
        "tail": ("root", (0, 0.10, 0.22), (0, 0.05, -0.10), 0.07),
        "tip": ("tail", (0, 0.05, -0.10), (0, 0.08, -0.52), 0.05),
        "hips": ("root", (0, 0.14, 0.34), (0, 0.44, 0.38), 0.11),
        "chest": ("hips", (0, 0.50, 0.37), (0, 0.74, 0.36), 0.10),
        "head": ("chest", (0, 0.80, 0.39), (0, 0.94, 0.43), 0.09),
        "arm_l": ("chest", (0.12, 0.73, 0.33), (0.19, 0.50, 0.31), 0.05),
        "fore_l": ("arm_l", (0.19, 0.50, 0.31), (0.27, 0.27, 0.40), 0.04),
        "hand_l": ("fore_l", (0.28, 0.25, 0.41), (0.32, 0.03, 0.44), 0.05),
        "arm_r": ("chest", (-0.12, 0.73, 0.33), (-0.19, 0.50, 0.31), 0.05),
        "fore_r": ("arm_r", (-0.19, 0.50, 0.31), (-0.27, 0.27, 0.40), 0.04),
        "hand_r": ("fore_r", (-0.28, 0.25, 0.41), (-0.32, 0.03, 0.44), 0.05),
    }, (3.4, lambda u: {
        "hips": (2 * wave(u), 0, 3 * wave(u)), "chest": (3 * wave(u, 0.15), 0, -4 * wave(u, 0.1)),
        "head": (4 * wave(u, 0.3), 6 * wave(u), 5 * wave(u, 0.2)),
        "arm_l": (5 * wave(u, 0.2), 0, 3), "arm_r": (5 * wave(u, 0.5), 0, -3),
        "hand_l": (8 * wave(u, 0.35), 0, 0), "hand_r": (8 * wave(u, 0.65), 0, 0),
        "tail": (0, 5 * wave(u), 0), "tip": (0, 14 * wave(u, 0.2), 0),
    }), [
        (0.26, {"hips": (-8, 0, 0), "chest": (-12, 0, 0), "head": (-8, 0, 0), "arm_l": (-70, 0, 25), "fore_l": (-35, 0, 0),
                "arm_r": (-70, 0, -25), "fore_r": (-35, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.14), "hips": (12, 0, 0), "chest": (22, 0, 0), "head": (-22, 0, 0),
                "arm_l": (-62, 0, -4), "fore_l": (-8, 0, 0), "hand_l": (22, 0, 0),
                "arm_r": (-62, 0, 4), "fore_r": (-8, 0, 0), "hand_r": (22, 0, 0), "tip": (-14, 0, 0)}),
        (0.62, {"root": (0, 0, 0, 0, 0, 0.10), "hips": (10, 0, 0), "chest": (16, 0, 0), "head": (-12, 0, 0),
                "arm_l": (-20, 0, 0), "arm_r": (-20, 0, 0)}),
    ], {"hips": (-9, 0, 0), "chest": (-14, 10, 0), "head": (-14, 0, 12), "arm_l": (-24, 0, 16), "arm_r": (-24, 0, -16)}),

    "graft_mother": ({
        "root": ROOT,
        "body": ("root", (0, 0.32, -0.04), (0, 0.55, 0.02), 0.25),
        "chest": ("body", (0, 0.62, -0.06), (0, 0.78, -0.07), 0.20),
        "head": ("chest", (0, 0.86, 0.00), (0, 0.92, 0.13), 0.10),
        "arm_l": ("chest", (0.25, 0.78, -0.10), (0.36, 0.58, -0.10), 0.10),
        "fore_l": ("arm_l", (0.38, 0.54, -0.10), (0.42, 0.40, -0.05), 0.08),
        "hand_l": ("fore_l", (0.41, 0.36, -0.04), (0.39, 0.22, -0.03), 0.08),
        "arm_r": ("chest", (-0.25, 0.78, -0.10), (-0.36, 0.58, -0.10), 0.10),
        "fore_r": ("arm_r", (-0.38, 0.54, -0.10), (-0.42, 0.40, -0.05), 0.08),
        "hand_r": ("fore_r", (-0.41, 0.36, -0.04), (-0.39, 0.22, -0.03), 0.08),
        "leg_l": ("root", (0.20, 0.26, -0.07), (0.23, 0.03, -0.06), 0.11),
        "leg_r": ("root", (-0.20, 0.26, -0.07), (-0.23, 0.03, -0.06), 0.11),
    }, (3.8, lambda u: {
        "body": (0.8 * wave(u), 0, 1.2 * wave(u, 0.25), 0, 0.006 * wave(u), 0), "chest": (1.5 * wave(u, 0.1), 0, 0),
        "head": (3 * wave(u, 0.2), 7 * wave(u, 0.1), 0),
        "arm_l": (3 * wave(u, 0.2), 0, 2 + 1.5 * wave(u)), "arm_r": (3 * wave(u, 0.35), 0, -2 - 1.5 * wave(u)),
        "fore_l": (-4 + 3 * wave(u, 0.3), 0, 0), "fore_r": (-4 + 3 * wave(u, 0.45), 0, 0),
    }), [
        (0.28, {"body": (-5, 0, 0), "chest": (-8, 14, 0), "head": (-6, -12, 0), "arm_r": (-120, 0, -12), "fore_r": (-35, 0, 0),
                "arm_l": (18, 0, 8)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.10), "body": (7, 0, 0), "chest": (12, -18, 0), "head": (-8, 14, 0),
                "arm_r": (-46, 0, 8), "fore_r": (-6, 0, 0), "hand_r": (14, 0, 0), "arm_l": (24, 0, 10), "leg_r": (-14, 0, 0)}),
        (0.64, {"root": (0, 0, 0, 0, 0, 0.08), "body": (6, 0, 0), "chest": (9, -10, 0), "arm_r": (-18, 0, 4)}),
    ], {"body": (-4, 0, 3), "chest": (-6, 8, 0), "head": (-10, 14, 0), "arm_l": (-14, 0, 10), "arm_r": (-14, 0, -10)}),

    "first_litter": ({
        "root": ROOT,
        "body": ("root", (0, 0.48, -0.12), (0, 0.62, 0.06), 0.13),
        "neck": ("body", (0, 0.72, 0.08), (0, 0.84, 0.11), 0.06),
        "head": ("neck", (0, 0.88, 0.13), (0, 0.88, 0.21), 0.08),
        "tail": ("body", (0, 0.44, -0.20), (0, 0.29, -0.24), 0.03),
        "arm_l": ("root", (0.11, 0.66, 0.06), (0.10, 0.47, 0.03), 0.04),
        "fore_l": ("arm_l", (0.10, 0.46, 0.03), (0.09, 0.30, 0.11), 0.035),
        "foot_l": ("fore_l", (0.09, 0.29, 0.11), (0.12, 0.03, 0.15), 0.04),
        "arm_r": ("root", (-0.11, 0.66, 0.06), (-0.10, 0.47, 0.03), 0.04),
        "fore_r": ("arm_r", (-0.10, 0.46, 0.03), (-0.09, 0.30, 0.11), 0.035),
        "foot_r": ("fore_r", (-0.09, 0.29, 0.11), (-0.12, 0.03, 0.15), 0.04),
        "hind_l": ("root", (0.08, 0.50, -0.13), (0.11, 0.03, -0.15), 0.07),
        "hind_r": ("root", (-0.08, 0.50, -0.13), (-0.11, 0.03, -0.15), 0.07),
    }, (3.0, lambda u: {
        "body": (0.8 * wave(u), 0, 0, 0, 0.005 * wave(u), 0), "neck": (4 * wave(u, 0.1), 8 * wave(u), 0),
        "head": (5 * wave(u, 0.3), 9 * wave(u, 0.2), 9 * wave(u, 0.45)), "tail": (0, 0, 14 * wave(u, 0.1)),
    }), [
        (0.28, {"root": (-14, 0, 0, 0, 0.02, -0.06), "neck": (-14, 0, 0), "head": (10, 0, 0), "arm_l": (-50, 0, 6), "fore_l": (40, 0, 0),
                "arm_r": (-34, 0, -6), "fore_r": (30, 0, 0), "hind_l": (14, 0, 0), "hind_r": (14, 0, 0)}),
        (BLOW, {"root": (6, 0, 0, 0, 0, 0.16), "neck": (24, 0, 0), "head": (-14, 0, 0), "arm_l": (-46, 0, 0), "fore_l": (-14, 0, 0),
                "arm_r": (-30, 0, 0), "fore_r": (-8, 0, 0), "hind_l": (8, 0, 0), "hind_r": (8, 0, 0), "tail": (30, 0, 0)}),
        (0.64, {"root": (0, 0, 0, 0, 0, 0.12), "neck": (18, 0, 0), "head": (-6, 0, 14), "arm_l": (-8, 0, 0)}),
    ], {"root": (0, 0, 0, 0, 0, -0.05), "body": (-3, 0, 0), "neck": (-18, 16, 0), "head": (-14, 0, 16)}),

    "rust_tender": ({
        "root": ROOT,
        "body": ("root", (0, 0.44, -0.38), (0, 0.44, -0.02), 0.18),
        "boom": ("body", (0, 0.46, 0.08), (0, 0.76, 0.19), 0.05),
        "broom": ("boom", (0, 0.79, 0.20), (0, 0.89, 0.40), 0.08),
        "fore_l": ("root", (0.18, 0.37, -0.06), (0.18, 0.24, -0.02), 0.06),
        "foot_l": ("fore_l", (0.19, 0.20, -0.05), (0.19, 0.03, 0.11), 0.05),
        "fore_r": ("root", (-0.18, 0.37, -0.06), (-0.18, 0.24, -0.02), 0.06),
        "foot_r": ("fore_r", (-0.19, 0.20, -0.05), (-0.19, 0.03, 0.11), 0.05),
        "hind_l": ("root", (0.18, 0.37, -0.35), (0.18, 0.24, -0.34), 0.06),
        "heel_l": ("hind_l", (0.19, 0.22, -0.44), (0.19, 0.03, -0.45), 0.05),
        "hind_r": ("root", (-0.18, 0.37, -0.35), (-0.18, 0.24, -0.34), 0.06),
        "heel_r": ("hind_r", (-0.19, 0.22, -0.44), (-0.19, 0.03, -0.45), 0.05),
    }, (3.2, lambda u: {
        "body": (0, 0, 0, 0, 0.005 * wave(2 * u), 0), "boom": (4 * wave(u), 16 * wave(u, 0.2), 0),
        "broom": (10 * wave(2 * u, 0.1), 0, 0),
    }), [
        (0.28, {"root": (0, 0, 0, 0, 0, -0.06), "body": (-4, 0, 0), "boom": (-34, 0, 0), "broom": (-24, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.14), "body": (5, 0, 0), "boom": (58, 0, 0), "broom": (12, 0, 0),
                "fore_l": (-16, 0, 0), "foot_l": (8, 0, 0), "hind_r": (12, 0, 0)}),
        (0.64, {"root": (0, 0, 0, 0, 0, 0.10), "boom": (44, 26, 0), "broom": (20, 0, 0)}),
    ], {"root": (0, 0, 0, 0, 0, -0.06), "body": (-3, 6, 0), "boom": (-22, -18, 0), "broom": (-20, 0, 0)}),

    "lens_wisp": ({
        "root": ROOT,
        "body": ("root", (0, 0.68, -0.10), (0, 0.68, 0.10), 0.25),
        "cord_a": ("body", (0.01, 0.42, -0.16), (0.02, 0.18, -0.09), 0.02),
        "end_a": ("cord_a", (0.01, 0.15, -0.05), (0, 0.01, -0.02), 0.02),
        "cord_b": ("body", (-0.07, 0.42, 0.16), (-0.07, 0.15, 0.05), 0.02),
    }, (3.0, lambda u: {
        "body": (4 * wave(u, 0.2), 10 * wave(u), 4 * wave(u, 0.35), 0, 0.05 + 0.035 * wave(u), 0),
        "cord_a": (12 * wave(u, 0.3), 0, 8 * wave(u, 0.1)), "end_a": (16 * wave(u, 0.45), 0, 0),
        "cord_b": (12 * wave(u, 0.4), 0, 8 * wave(u, 0.2)),
    }), [
        (0.28, {"body": (-16, 0, 0, 0, 0.12, -0.14), "cord_a": (-24, 0, 0), "cord_b": (-24, 0, 0)}),
        (BLOW, {"body": (10, 0, 0, 0, 0.02, 0.26), "cord_a": (50, 0, 0), "end_a": (20, 0, 0), "cord_b": (40, 0, 0)}),
        (0.64, {"body": (4, 0, 0, 0, 0.05, 0.14), "cord_a": (-16, 0, 0), "cord_b": (-12, 0, 0)}),
    ], {"body": (-18, 24, 16, 0, 0.05, -0.12), "cord_a": (-30, 0, 0), "cord_b": (-26, 0, 0)}),

    # her hands are clasped: both arms turn alike, about one line, to keep them so
    "pale_attendant": ({
        "root": ROOT,
        "skirt": ("root", (0, 0.22, -0.02), (0, 0.58, -0.02), 0.11),
        "chest": ("skirt", (0, 0.62, -0.03), (0, 0.80, -0.04), 0.10),
        "head": ("chest", (0, 0.84, -0.05), (0, 0.95, -0.02), 0.05),
        "arm_l": ("chest", (0.11, 0.78, -0.06), (0.14, 0.63, -0.04), 0.03),
        "hand_l": ("arm_l", (0.15, 0.62, -0.03), (0.02, 0.73, 0.09), 0.022),
        "arm_r": ("chest", (-0.11, 0.78, -0.06), (-0.14, 0.63, -0.04), 0.03),
        "hand_r": ("arm_r", (-0.15, 0.62, -0.03), (-0.02, 0.73, 0.09), 0.022),
        "leg_l": ("root", (0.06, 0.20, -0.06), (0.07, 0.03, -0.04), 0.04),
        "leg_r": ("root", (-0.06, 0.20, -0.06), (-0.07, 0.03, -0.04), 0.04),
    }, (4.0, lambda u: {
        "chest": (1.5 * wave(u), 0, 0), "head": (5 * wave(u, 0.15), 0, 7 * wave(u, 0.3)),
        "arm_l": (2 * wave(u, 0.2), 0, 0), "arm_r": (2 * wave(u, 0.2), 0, 0),
    }), [
        (0.28, {"skirt": (-3, 0, 0), "chest": (-10, 0, 0), "head": (-10, 0, 0), "arm_l": (-34, 0, 0), "arm_r": (-34, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.12), "skirt": (6, 0, 0), "chest": (26, 0, 0), "head": (-10, 0, 0),
                "arm_l": (-22, 0, 0), "arm_r": (-22, 0, 0), "leg_l": (-10, 0, 0)}),
        (0.64, {"root": (0, 0, 0, 0, 0, 0.08), "skirt": (4, 0, 0), "chest": (18, 0, 0), "head": (4, 0, 12)}),
    ], {"skirt": (-4, 0, 0), "chest": (-10, 10, 0), "head": (-14, 0, 22), "arm_l": (-8, 0, 0), "arm_r": (-8, 0, 0)}),

    # a shadow stands stiller than a man does, and its reach is not one arm long
    "dark_passenger": ({
        "root": ROOT,
        "chest": ("root", (0, 0.58, 0.00), (0, 0.80, 0.00), 0.10),
        "head": ("chest", (0, 0.88, 0.01), (0, 0.96, 0.02), 0.06),
        "arm_l": ("chest", (0.10, 0.80, -0.01), (0.115, 0.68, -0.02), 0.035),
        "fore_l": ("arm_l", (0.118, 0.65, -0.01), (0.130, 0.50, 0.01), 0.033),
        "hand_l": ("fore_l", (0.125, 0.47, 0.025), (0.118, 0.41, 0.035), 0.025),
        "arm_r": ("chest", (-0.10, 0.80, -0.01), (-0.115, 0.68, -0.02), 0.035),
        "fore_r": ("arm_r", (-0.118, 0.65, -0.01), (-0.130, 0.50, 0.01), 0.033),
        "hand_r": ("fore_r", (-0.125, 0.47, 0.025), (-0.118, 0.41, 0.035), 0.025),
        "coat": ("root", (0, 0.54, -0.01), (0, 0.26, -0.01), 0.10),
        "leg_l": ("root", (0.05, 0.40, -0.02), (0.06, 0.03, -0.01), 0.03),
        "leg_r": ("root", (-0.05, 0.40, -0.02), (-0.06, 0.03, -0.01), 0.03),
    }, (5.0, lambda u: {
        "chest": (4 + 0.8 * wave(u), 0, 1.0 * wave(u, 0.1)),
        "head": (3, 4 * wave(u, 0.3), 16 * smooth(min(1, max(0, (0.5 - abs(u - 0.5)) * 5 - 1)))),
        "arm_l": (-4 + 2 * wave(u, 0.2), 0, 5), "arm_r": (-4 + 2 * wave(u, 0.35), 0, -5),
        "fore_l": (-10 + 3 * wave(u, 0.3), 0, 0), "fore_r": (-10 + 3 * wave(u, 0.45), 0, 0),
        "hand_l": (-8 + 6 * wave(2 * u, 0.1), 0, 0), "hand_r": (-8 + 6 * wave(2 * u, 0.3), 0, 0),
        "coat": (2 * wave(u, 0.4), 0, 2.5 * wave(u, 0.2)),
    }), [
        (0.30, {"root": (0, 0, 0, 0, 0, -0.06), "chest": (-10, -24, 0, 0, 0.03, 0), "head": (6, 22, 14), "arm_r": (44, 0, -16), "fore_r": (-60, 0, 0),
                "hand_r": (-20, 0, 0), "arm_l": (-18, 0, 12), "fore_l": (-20, 0, 0), "coat": (6, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.10), "chest": (18, 30, 0), "head": (-10, -24, -8), "arm_r": (-98, 0, 4),
                "fore_r": (-4, 0, 0, 0, -0.09, 0), "hand_r": (10, 0, 0, 0, -0.07, 0), "arm_l": (30, 0, 10), "fore_l": (-24, 0, 0), "coat": (-12, 0, 0)}),
        (0.66, {"root": (0, 0, 0, 0, 0, 0.07), "chest": (12, 18, 0), "head": (-4, -12, 6), "arm_r": (-66, 0, 0),
                "fore_r": (-10, 0, 0, 0, -0.04, 0), "hand_r": (0, 0, 0, 0, -0.03, 0), "coat": (8, 0, 0)}),
    ], {"chest": (-12, 16, 6), "head": (-8, 10, 24), "arm_l": (-22, 0, 16), "arm_r": (-22, 0, -16),
        "fore_l": (-26, 0, 0), "fore_r": (-26, 0, 0), "coat": (10, 0, 0)}),

    "custodian": ({
        "root": ROOT,
        "hips": ("root", (0, 0.62, -0.01), (0, 0.26, 0.04), 0.055),
        "chest": ("hips", (0, 0.68, 0.00), (0, 0.82, 0.00), 0.10),
        "head": ("chest", (0, 0.87, 0.01), (0, 0.95, 0.05), 0.06),
        "arm_l": ("chest", (0.14, 0.81, 0.00), (0.17, 0.67, -0.02), 0.045),
        "fore_l": ("arm_l", (0.18, 0.65, -0.02), (0.19, 0.36, 0.06), 0.04),
        "arm_r": ("chest", (-0.14, 0.81, 0.00), (-0.17, 0.67, -0.02), 0.045),
        "fore_r": ("arm_r", (-0.18, 0.65, -0.02), (-0.19, 0.36, 0.06), 0.04),
        "leg_l": ("root", (0.07, 0.56, 0.00), (0.10, 0.38, 0.00), 0.045),
        "shin_l": ("leg_l", (0.11, 0.33, 0.00), (0.13, 0.03, -0.03), 0.045),
        "leg_r": ("root", (-0.07, 0.56, 0.00), (-0.10, 0.38, 0.00), 0.045),
        "shin_r": ("leg_r", (-0.11, 0.33, 0.00), (-0.13, 0.03, -0.03), 0.045),
    }, (4.2, lambda u: {
        "hips": (0.6 * wave(u), 0, 0), "chest": (1.5 * wave(u, 0.1), 3 * wave(u, 0.2), 0),
        "head": (2 * wave(u, 0.2), 9 * wave(u), 0),
        "arm_l": (3 * wave(u, 0.2), 0, 3 + wave(u)), "arm_r": (3 * wave(u, 0.4), 0, -3 - wave(u)),
        "fore_l": (-6 + 3 * wave(u, 0.3), 0, 0), "fore_r": (-6 + 3 * wave(u, 0.5), 0, 0),
    }), [
        (0.28, {"chest": (-8, -26, 0), "head": (0, 18, 0), "arm_r": (40, 0, -24), "fore_r": (-70, 0, 0), "arm_l": (-34, 0, 6), "fore_l": (-30, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.14), "hips": (4, 0, 0), "chest": (12, 30, 0), "head": (-6, -22, 0),
                "arm_r": (-84, 0, 0), "fore_r": (-10, 0, 0), "arm_l": (34, 0, 10), "fore_l": (-40, 0, 0),
                "leg_l": (-24, 0, 0), "shin_l": (22, 0, 0), "leg_r": (18, 0, 0), "shin_r": (6, 0, 0)}),
        (0.64, {"root": (0, 0, 0, 0, 0, 0.10), "chest": (8, 18, 0), "arm_r": (-50, 0, 0), "fore_r": (-14, 0, 0),
                "leg_l": (-14, 0, 0), "shin_l": (12, 0, 0), "leg_r": (10, 0, 0)}),
    ], {"hips": (-3, 0, 0), "chest": (-9, 14, 0), "head": (-10, 10, 0), "arm_l": (-16, 0, 14), "arm_r": (-16, 0, -14),
        "fore_l": (-20, 0, 0), "fore_r": (-20, 0, 0)}),

    "rat": ({
        "root": ROOT,
        "body": ("root", (-0.04, 0.56, 0.06), (-0.04, 0.56, 0.72), 0.27),
        "head": ("body", (0.00, 0.58, 1.00), (0.05, 0.50, 1.36), 0.19),
        "tail": ("body", (-0.05, 0.36, -0.20), (0.13, 0.07, -0.70), 0.08),
        "tip": ("tail", (0.13, 0.05, -0.74), (-0.10, 0.04, -1.36), 0.09),
        "fore_l": ("root", (0.18, 0.34, 0.68), (0.28, 0.04, 1.00), 0.10),
        "fore_r": ("root", (-0.15, 0.34, 0.66), (-0.17, 0.04, 0.90), 0.10),
        "hind_l": ("root", (0.17, 0.30, 0.10), (0.26, 0.04, 0.20), 0.10),
        "hind_r": ("root", (-0.25, 0.26, 0.04), (-0.26, 0.04, 0.16), 0.10),
    }, (1.8, lambda u: {
        "body": (0, 1.5 * wave(u), 0, 0, 0.010 * wave(2 * u), 0),
        "head": (5 * wave(2 * u, 0.1), 9 * wave(u, 0.1), 5 * wave(u, 0.3)),
        "tail": (0, 7 * wave(u, 0.2), 0), "tip": (0, 16 * wave(u, 0.35), 0),
    }), [
        (0.26, {"root": (0, 0, 0, 0, 0, -0.14), "body": (4, 0, 0, 0, -0.06, -0.05), "head": (12, 0, 0), "tail": (-6, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0.10, 0.42), "body": (-9, 0, 0, 0, 0.04, 0.04), "head": (-14, 0, 10),
                "fore_l": (-34, 0, 0), "fore_r": (-26, 0, 0), "hind_l": (24, 0, 0), "hind_r": (24, 0, 0), "tail": (12, 0, 0)}),
        (0.62, {"root": (0, 0, 0, 0, 0, 0.28), "body": (3, 0, 0), "head": (15, 0, -12)}),
    ], {"root": (0, 0, 0, 0, 0, -0.12), "body": (-5, 8, 0), "head": (-12, 18, 10), "tail": (0, -18, 0)}),

    "hound": ({
        "root": ROOT,
        "body": ("root", (0, 0.66, -0.24), (0, 0.66, 0.26), 0.17),
        "neck": ("body", (0, 0.76, 0.36), (0, 0.88, 0.50), 0.11),
        "head": ("neck", (0, 0.92, 0.57), (0, 0.86, 0.74), 0.09),
        "tail": ("body", (0, 0.66, -0.33), (0, 0.42, -0.49), 0.05),
        "tip": ("tail", (0, 0.38, -0.52), (0, 0.36, -0.74), 0.05),
        "fore_l": ("root", (0.11, 0.54, 0.31), (0.11, 0.30, 0.33), 0.055),
        "paw_l": ("fore_l", (0.11, 0.27, 0.34), (0.14, 0.03, 0.42), 0.05),
        "fore_r": ("root", (-0.11, 0.54, 0.31), (-0.11, 0.30, 0.33), 0.055),
        "paw_r": ("fore_r", (-0.11, 0.27, 0.34), (-0.14, 0.03, 0.42), 0.05),
        "hind_l": ("root", (0.11, 0.56, -0.19), (0.12, 0.38, -0.20), 0.07),
        "hock_l": ("hind_l", (0.12, 0.31, -0.29), (0.15, 0.03, -0.26), 0.05),
        "hind_r": ("root", (-0.11, 0.56, -0.19), (-0.12, 0.38, -0.20), 0.07),
        "hock_r": ("hind_r", (-0.12, 0.31, -0.29), (-0.15, 0.03, -0.26), 0.05),
    }, (2.4, lambda u: {
        "body": (0, 0, 0, 0, 0.008 * wave(u), 0),
        "neck": (5 * wave(u, 0.1), 6 * wave(u), 0), "head": (5 * wave(2 * u, 0.2), 7 * wave(u, 0.2), 4 * wave(u, 0.4)),
        "tail": (4 * wave(u, 0.2), 9 * wave(u), 0), "tip": (0, 14 * wave(u, 0.2), 0),
    }), [
        (0.26, {"root": (0, 0, 0, 0, 0, -0.09), "body": (5, 0, 0, 0, -0.03, 0), "neck": (22, 0, 0), "head": (-14, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0.07, 0.26), "body": (-7, 0, 0), "neck": (12, 0, 0), "head": (-10, 0, 14),
                "fore_l": (-40, 0, 0), "paw_l": (16, 0, 0), "fore_r": (-30, 0, 0), "paw_r": (12, 0, 0),
                "hind_l": (26, 0, 0), "hock_l": (-8, 0, 0), "hind_r": (26, 0, 0), "hock_r": (-8, 0, 0), "tail": (26, 0, 0)}),
        (0.62, {"root": (0, 0, 0, 0, 0, 0.18), "neck": (26, 0, 0), "head": (8, 0, -16)}),
    ], {"root": (0, 0, 0, 0, 0, -0.07), "body": (-3, 5, 0), "neck": (-14, 14, 0), "head": (-8, 10, 0), "tail": (-18, 0, 0)}),

    # the two fliers beat their wings about an axis that wanders: flap, then twist
    "moth": ({
        "root": ROOT,
        "body": ("root", (0, 0.42, 0.05), (0, 0.52, 0.09), 0.12),
        "head": ("body", (0, 0.58, 0.14), (0, 0.63, 0.22), 0.09),
        "wing_l": ("body", (0.12, 0.60, 0.09), (0.60, 0.92, 0.07), 0.12),
        "wing_r": ("body", (-0.12, 0.60, 0.09), (-0.60, 0.92, 0.07), 0.12),
        "low_l": ("body", (0.14, 0.53, 0.06), (0.42, 0.59, 0.03), 0.07),
        "low_r": ("body", (-0.14, 0.53, 0.06), (-0.42, 0.59, 0.03), 0.07),
        "tail": ("body", (0, 0.36, 0.00), (0, 0.05, -0.22), 0.13),
        "leg_l": ("body", (0.14, 0.44, 0.10), (0.17, 0.12, 0.05), 0.03),
        "leg_r": ("body", (-0.14, 0.44, 0.10), (-0.19, 0.24, 0.12), 0.03),
    }, (1.5, lambda u: {
        "body": (4 * wave(u, 0.2), 5 * wave(u), 3 * wave(u, 0.35), 0, 0.10 + 0.025 * wave(u) - 0.012 * wave(3 * u), 0),
        "head": (4 * wave(u, 0.3), 0, 0), "tail": (8 * wave(u, 0.35), 0, 0),
        "wing_l": (12 * wave(3 * u, 0.25), -34 * wave(3 * u), 9 * wave(3 * u, 0.1)),
        "wing_r": (12 * wave(3 * u, 0.25), 34 * wave(3 * u), -9 * wave(3 * u, 0.1)),
        "low_l": (0, -26 * wave(3 * u, 0.12), 0), "low_r": (0, 26 * wave(3 * u, 0.12), 0),
        "leg_l": (8 * wave(u, 0.4), 0, 0), "leg_r": (8 * wave(u, 0.6), 0, 0),
    }), [
        (0.26, {"body": (-22, 0, 0, 0, 0.22, -0.16), "wing_l": (0, 44, 8), "wing_r": (0, -44, -8), "low_l": (0, 34, 0), "low_r": (0, -34, 0)}),
        (BLOW, {"body": (18, 0, 0, 0, 0.06, 0.26), "wing_l": (0, -52, -6), "wing_r": (0, 52, 6), "low_l": (0, -40, 0), "low_r": (0, 40, 0),
                "tail": (-34, 0, 0), "leg_l": (-40, 0, 0), "leg_r": (-40, 0, 0)}),
        (0.64, {"body": (4, 0, 0, 0, 0.12, 0.14), "wing_l": (0, 26, 4), "wing_r": (0, -26, -4), "tail": (-10, 0, 0)}),
    ], {"body": (-20, 18, 14, 0, 0.08, -0.12), "wing_l": (0, 30, -20), "wing_r": (0, -30, 20), "tail": (-20, 0, 0)}),

    "crow": ({
        "root": ROOT,
        "body": ("root", (0, 0.34, -0.05), (0, 0.56, 0.05), 0.12),
        "head": ("body", (0, 0.64, 0.13), (0, 0.70, 0.29), 0.14),
        "wing_l": ("body", (0.17, 0.64, 0.00), (0.36, 0.66, 0.02), 0.18),
        "wing_r": ("body", (-0.17, 0.64, 0.00), (-0.36, 0.66, 0.02), 0.18),
        "tip_l": ("wing_l", (0.42, 0.80, 0.06), (0.62, 0.89, 0.14), 0.16),
        "tip_r": ("wing_r", (-0.42, 0.80, 0.06), (-0.62, 0.89, 0.14), 0.16),
        "tail": ("body", (0, 0.32, -0.15), (0, 0.16, -0.32), 0.07),
        "leg_l": ("body", (0.09, 0.24, -0.02), (0.13, 0.02, 0.01), 0.06),
        "leg_r": ("body", (-0.09, 0.24, -0.02), (-0.13, 0.02, 0.01), 0.06),
    }, (1.8, lambda u: {
        "body": (3 * wave(u, 0.2), 0, 2 * wave(u), 0, 0.12 - 0.025 * wave(2 * u, 0.1), 0),
        "head": (5 * wave(u, 0.1), 10 * wave(u), 0), "tail": (8 * wave(2 * u, 0.3), 0, 0),
        "wing_l": (13 * wave(2 * u, 0.25), 0, -16 + 26 * wave(2 * u)), "wing_r": (13 * wave(2 * u, 0.25), 0, 16 - 26 * wave(2 * u)),
        "tip_l": (0, 0, -6 + 20 * wave(2 * u, 0.15)), "tip_r": (0, 0, 6 - 20 * wave(2 * u, 0.15)),
        "leg_l": (22 + 5 * wave(2 * u, 0.3), 0, 0), "leg_r": (22 + 5 * wave(2 * u, 0.4), 0, 0),
    }), [
        (0.26, {"body": (-22, 0, 0, 0, 0.26, -0.14), "head": (14, 0, 0), "wing_l": (0, 0, 12), "wing_r": (0, 0, -12),
                "tip_l": (0, 0, 14), "tip_r": (0, 0, -14), "leg_l": (10, 0, 0), "leg_r": (10, 0, 0)}),
        (BLOW, {"body": (-8, 0, 0, 0, 0.10, 0.30), "head": (18, 0, 0), "wing_l": (0, 20, -34), "wing_r": (0, -20, 34),
                "tip_l": (0, 0, -20), "tip_r": (0, 0, 20), "leg_l": (-58, 0, 0), "leg_r": (-58, 0, 0), "tail": (-24, 0, 0)}),
        (0.64, {"body": (0, 0, 0, 0, 0.14, 0.18), "head": (28, 0, 0), "wing_l": (0, 0, 6), "wing_r": (0, 0, -6), "leg_l": (-10, 0, 0), "leg_r": (-10, 0, 0)}),
    ], {"body": (-18, 14, 10, 0, 0.10, -0.12), "head": (-14, 14, 0), "wing_l": (0, -18, 10), "wing_r": (0, 18, -10), "leg_l": (-12, 0, 0), "leg_r": (-12, 0, 0)}),

    "eel": ({
        "root": ROOT,
        "coil": ("root", (0.14, 0.07, -0.02), (-0.28, 0.07, -0.30), 0.13),
        "base": ("root", (0.22, 0.14, 0.16), (0.26, 0.32, 0.27), 0.11),
        "mid": ("base", (0.25, 0.40, 0.24), (0.20, 0.58, 0.13), 0.10),
        "neck": ("mid", (0.17, 0.66, 0.07), (0.18, 0.82, 0.08), 0.10),
        "head": ("neck", (0.20, 0.90, 0.14), (0.32, 0.90, 0.36), 0.10),
    }, (2.8, lambda u: {
        "base": (2 * wave(u), 0, 4 * wave(u, 0.1)), "mid": (3 * wave(u, 0.15), 0, -7 * wave(u, 0.25)),
        "neck": (4 * wave(u, 0.3), 4 * wave(u), 7 * wave(u, 0.4)), "head": (4 * wave(u, 0.45), 8 * wave(u, 0.2), -5 * wave(u, 0.5)),
    }), [
        (0.26, {"base": (-10, 0, 0), "mid": (-16, 0, 0), "neck": (-14, 0, 0), "head": (24, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.12), "base": (18, 0, 0), "mid": (30, 0, 0), "neck": (22, 0, 0), "head": (-52, 0, 0)}),
        (0.62, {"root": (0, 0, 0, 0, 0, 0.08), "base": (12, 0, 0), "mid": (18, 0, 0), "neck": (14, 0, 0), "head": (-22, 0, 14)}),
    ], {"base": (-6, 0, 5), "mid": (-12, 0, 8), "neck": (-14, 10, -8), "head": (-10, 14, 10)}),

    # the lantern hangs from the hand, and swings
    "pilgrim": ({
        "root": ROOT,
        "robe": ("root", (0.02, 0.06, -0.05), (0.04, 0.50, -0.05), 0.16),
        "chest": ("robe", (0.05, 0.57, -0.05), (0.05, 0.75, -0.05), 0.10),
        "head": ("chest", (0.04, 0.81, -0.03), (0.04, 0.93, 0.01), 0.09),
        "arm_r": ("chest", (-0.05, 0.74, -0.03), (-0.13, 0.70, 0.13), 0.09),
        "hand_r": ("arm_r", (-0.16, 0.74, 0.18), (-0.20, 0.77, 0.27), 0.035),
        "lamp": ("hand_r", (-0.19, 0.72, 0.26), (-0.19, 0.54, 0.26), 0.06),
        "arm_l": ("chest", (0.13, 0.74, -0.07), (0.18, 0.52, -0.06), 0.055),
        "hand_l": ("arm_l", (0.21, 0.49, -0.05), (0.22, 0.38, -0.03), 0.04),
    }, (4.2, lambda u: {
        "robe": (0.8 * wave(u), 0, 1.2 * wave(u, 0.2)), "chest": (2 * wave(u, 0.1), 0, -1.5 * wave(u, 0.2)),
        "head": (5 * wave(u, 0.2), 6 * wave(u), 3 * wave(u, 0.35)), "arm_r": (3 * wave(u, 0.15), 0, 0),
        "lamp": (7 * wave(u, 0.35), 0, 10 * wave(u, 0.1)), "arm_l": (4 * wave(u, 0.3), 0, 2), "hand_l": (6 * wave(u, 0.45), 0, 0),
    }), [
        (0.28, {"robe": (-3, 0, 0), "chest": (-8, -16, 0), "head": (-4, 12, 0), "arm_r": (-38, 0, 0), "lamp": (34, 0, 0), "arm_l": (-24, 0, 10)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.14), "robe": (5, 0, 0), "chest": (16, 20, 0), "head": (-12, -14, 0), "arm_r": (6, 0, 0), "lamp": (-58, 0, 0),
                "arm_l": (22, 0, 8)}),
        (0.64, {"root": (0, 0, 0, 0, 0, 0.09), "robe": (3, 0, 0), "chest": (10, 10, 0), "arm_r": (2, 0, 0), "lamp": (26, 0, 0)}),
    ], {"robe": (-3, 0, 0), "chest": (-10, 12, 0), "head": (-14, 12, 0), "lamp": (-30, 0, 14), "arm_l": (-18, 0, 12)}),

    "sentinel": ({
        "root": ROOT,
        "hips": ("root", (0, 0.44, 0.02), (0, 0.32, 0.05), 0.09),
        "torso": ("hips", (0, 0.52, 0.00), (0, 0.76, 0.00), 0.20),
        "head": ("torso", (0, 0.83, 0.07), (0, 0.92, 0.09), 0.08),
        "arm_l": ("torso", (0.29, 0.80, 0.00), (0.36, 0.62, 0.00), 0.11),
        "fore_l": ("arm_l", (0.37, 0.54, -0.01), (0.40, 0.38, 0.05), 0.08),
        "claw_l": ("fore_l", (0.39, 0.33, 0.08), (0.36, 0.20, 0.11), 0.06),
        "arm_r": ("torso", (-0.29, 0.80, 0.00), (-0.36, 0.62, 0.00), 0.11),
        "fore_r": ("arm_r", (-0.37, 0.54, -0.01), (-0.40, 0.38, 0.05), 0.08),
        "claw_r": ("fore_r", (-0.39, 0.33, 0.08), (-0.36, 0.20, 0.11), 0.06),
        "leg_l": ("root", (0.15, 0.42, 0.03), (0.18, 0.27, 0.04), 0.07),
        "shin_l": ("leg_l", (0.17, 0.22, 0.02), (0.18, 0.04, 0.03), 0.09),
        "leg_r": ("root", (-0.15, 0.42, 0.03), (-0.18, 0.27, 0.04), 0.07),
        "shin_r": ("leg_r", (-0.17, 0.22, 0.02), (-0.18, 0.04, 0.03), 0.09),
    }, (3.6, lambda u: {
        "torso": (1.2 * wave(u), 3 * wave(u, 0.2), 0), "head": (0, 12 * wave(u), 0),
        "arm_l": (3 * wave(u, 0.2), 0, 3 + wave(u)), "arm_r": (3 * wave(u, 0.4), 0, -3 - wave(u)),
        "fore_l": (-10 + 3 * wave(u, 0.3), 0, 0), "fore_r": (-10 + 3 * wave(u, 0.5), 0, 0),
        "claw_l": (8 * wave(u, 0.4), 0, 0), "claw_r": (8 * wave(u, 0.6), 0, 0),
    }), [
        (0.28, {"torso": (-9, 0, 0), "head": (4, 0, 0), "arm_l": (-128, 0, 6), "fore_l": (-34, 0, 0), "arm_r": (-128, 0, -6), "fore_r": (-34, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.14), "torso": (20, 0, 0), "head": (-12, 0, 0), "arm_l": (-60, 0, -6), "fore_l": (-6, 0, 0),
                "arm_r": (-60, 0, 6), "fore_r": (-6, 0, 0), "leg_l": (-20, 0, 0), "shin_l": (20, 0, 0), "leg_r": (14, 0, 0)}),
        (0.66, {"root": (0, 0, 0, 0, 0, 0.10), "torso": (15, 0, 0), "head": (-8, 0, 0), "arm_l": (-34, 0, 0), "arm_r": (-34, 0, 0), "leg_l": (-10, 0, 0), "shin_l": (10, 0, 0)}),
    ], {"torso": (-7, 12, 0), "head": (-6, 14, 0), "arm_l": (-14, 0, 10), "arm_r": (-14, 0, -10), "fore_l": (-20, 0, 0), "fore_r": (-20, 0, 0)}),

    # the staff is two bones from the hand, up and down, that never part
    "warden": ({
        "root": ROOT,
        "hips": ("root", (0.04, 0.56, -0.02), (0.04, 0.28, 0.00), 0.09),
        "chest": ("hips", (0.05, 0.62, -0.02), (0.05, 0.79, -0.03), 0.11),
        "head": ("chest", (0.05, 0.86, 0.01), (0.05, 0.95, 0.02), 0.07),
        "arm_r": ("chest", (-0.10, 0.77, -0.02), (-0.12, 0.65, 0.00), 0.055),
        "fore_r": ("arm_r", (-0.13, 0.61, 0.02), (-0.21, 0.60, 0.07), 0.045),
        "up": ("fore_r", (-0.24, 0.60, 0.07), (-0.27, 0.98, 0.09), 0.03),
        "down": ("fore_r", (-0.24, 0.60, 0.07), (-0.21, 0.02, 0.02), 0.03),
        "arm_l": ("chest", (0.21, 0.77, -0.03), (0.23, 0.65, -0.01), 0.055),
        "fore_l": ("arm_l", (0.26, 0.60, 0.00), (0.28, 0.42, 0.07), 0.05),
        "leg_l": ("root", (0.11, 0.46, -0.01), (0.15, 0.29, 0.02), 0.06),
        "shin_l": ("leg_l", (0.16, 0.24, 0.02), (0.19, 0.03, 0.06), 0.06),
        "leg_r": ("root", (-0.03, 0.46, -0.02), (-0.07, 0.29, -0.03), 0.06),
        "shin_r": ("leg_r", (-0.07, 0.24, -0.04), (-0.11, 0.03, -0.06), 0.06),
    }, (4.0, lambda u: {
        "hips": (0.5 * wave(u), 0, 0), "chest": (1.5 * wave(u, 0.1), 0, 0), "head": (2 * wave(u, 0.2), 10 * wave(u), 0),
        "arm_r": (-1.5 * wave(u, 0.1), 0, 0), "arm_l": (3 * wave(u, 0.2), 0, 3 + wave(u)), "fore_l": (-9 + 3 * wave(u, 0.3), 0, 0),
    }), [
        (0.28, {"hips": (-2, 0, 0), "chest": (-10, -14, 0), "head": (2, 10, 0), "arm_r": (-96, 0, 0), "fore_r": (-14, 0, 0), "arm_l": (-20, 0, 12), "fore_l": (-40, 0, 0)}),
        (BLOW, {"root": (0, 0, 0, 0, 0, 0.14), "hips": (4, 0, 0), "chest": (20, 14, 0), "head": (-14, -10, 0), "arm_r": (-34, 0, 0), "fore_r": (58, 0, 0),
                "arm_l": (28, 0, 12), "fore_l": (-34, 0, 0), "leg_l": (-24, 0, 0), "shin_l": (22, 0, 0), "leg_r": (16, 0, 0)}),
        (0.66, {"root": (0, 0, 0, 0, 0, 0.10), "chest": (14, 8, 0), "arm_r": (-24, 0, 0), "fore_r": (40, 0, 0), "leg_l": (-12, 0, 0), "shin_l": (10, 0, 0)}),
    ], {"hips": (-2, 0, 0), "chest": (-9, 12, 0), "head": (-10, 10, 0), "arm_r": (4, 0, 0), "arm_l": (-16, 0, 14), "fore_l": (-24, 0, 0)}),
}

# not made facing us: degrees about y that bring it round, as a pose's are
# Bones whose limbs only touched when the figure was made, a hand at a coat:
# what joins one of the first to one of the second is cut.
PARTED = {"dark_passenger": (("fore_l", "hand_l", "fore_r", "hand_r"), ("chest", "coat", "root", "leg_l", "leg_r"))}
# Painted over: how much of its colour it keeps, and the points of light on it,
# each (x, y, half its width, half its height) of its front in heights, and the light.
PAINTED = {"dark_passenger": ((0.42, 0.40, 0.55), ((0.0165, 0.9315, 0.0095, 0.0030), (-0.0165, 0.9315, 0.0095, 0.0030)), (236, 232, 255))}
TURNED = {"rust_tender": 90, "rat": 37, "eel": -60}


def weights(pos, tris, rig, h, parted=((), ())):
    """The four bones of each corner and their shares, and the triangles kept."""
    _, weld = np.unique(np.round(pos / h * 1e4).astype(np.int64), axis=0, return_inverse=True)
    weld = weld.ravel()
    m = weld.max() + 1
    p = np.zeros((m, 3))
    p[weld] = pos / h
    near = []
    for _parent, a, b, r in rig.values():
        a, b = np.array(a, float), np.array(b, float)
        d = b - a
        t = np.clip(((p - a) @ d) / max(d @ d, 1e-9), 0, 1)
        near.append(np.linalg.norm(p - a - t[:, None] * d, axis=1) / r)
    near = np.stack(near, 1)
    first = np.argmin(near, axis=1)
    sides = [[list(rig).index(n) for n in side] for side in parted]
    if sides[0]:
        # A scrap of the coat that only the hand holds up is the hand's.
        coat, same = np.isin(first, sides[1]), weld[tris]
        piece = np.arange(m)
        own = same[coat[same].all(1)]
        while True:
            low = piece[own].min(1)
            was = piece.copy()
            for k in range(3):
                np.minimum.at(piece, own[:, k], low)
            if (piece == was).all():
                break
        scrap = coat & (np.bincount(piece, minlength=m)[piece] < 0.04 * m)
        first[scrap] = np.array(sides[0])[np.argmin(near[scrap][:, sides[0]], axis=1)]
    w = np.eye(len(rig))[first]
    of = [np.isin(first, side)[weld[tris]].any(1) for side in sides]
    tris = tris[~(of[0] & of[1])]
    e = weld[np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])]
    e = np.unique(np.sort(e[e[:, 0] != e[:, 1]], axis=1), axis=0)
    deg = np.maximum(np.bincount(e.ravel(), minlength=m), 1)[:, None]
    for _ in range(10):
        s = np.zeros_like(w)
        np.add.at(s, e[:, 0], w[e[:, 1]])
        np.add.at(s, e[:, 1], w[e[:, 0]])
        w = 0.5 * w + 0.5 * s / deg
    w = w[weld]
    idx = np.argsort(-w, axis=1)[:, :4]
    top = np.take_along_axis(w, idx, 1)
    if idx.shape[1] < 4:
        more = 4 - idx.shape[1]
        idx, top = np.pad(idx, ((0, 0), (0, more))), np.pad(top, ((0, 0), (0, more)))
    return idx, top / top.sum(1, keepdims=True), tris


def paint(img, name, pos, uv, tris, h):
    """The texture darkened, and its eyes lit."""
    keep, lights, colour = PAINTED[name]
    a = np.asarray(img).astype(float) * keep
    size = np.array([img.width, img.height])
    for t in tris:
        p, q = pos[t] / h, uv[t] * size
        if p[:, 2].mean() < 0 or not any(abs(p[:, 0].mean() - x) < 0.05 and abs(p[:, 1].mean() - y) < 0.05 for x, y, _, _ in lights):
            continue
        lo, hi = np.floor(q.min(0)).astype(int) - 1, np.ceil(q.max(0)).astype(int) + 1
        gx, gy = np.meshgrid(np.arange(max(lo[0], 0), min(hi[0], img.width)), np.arange(max(lo[1], 0), min(hi[1], img.height)))
        m = np.stack([q[1] - q[0], q[2] - q[0]], 1)
        if abs(np.linalg.det(m)) < 1e-9:
            continue
        k = np.stack([gx + 0.5 - q[0, 0], gy + 0.5 - q[0, 1]], -1) @ np.linalg.inv(m).T
        k = np.concatenate([1 - k.sum(-1, keepdims=True), k], -1)
        at = k @ p
        for x, y, rx, ry in lights:
            on = (k > -0.02).all(-1) & (((at[..., 0] - x) / rx) ** 2 + ((at[..., 1] - y) / ry) ** 2 < 1)
            a[gy[on], gx[on]] = colour
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def frame(pose, rig, h):
    """One frame: a turn and a move for each bone, of the model as it was made."""
    done, out = {}, np.zeros((BONES, 7))
    out[:, 0] = 1
    for i, (name, (parent, joint, _end, _r)) in enumerate(rig.items()):
        rx, ry, rz, *by = pose.get(name, (0, 0, 0))
        r, j = turn(rx, ry, rz), np.array(joint, float) * h
        t = j - r @ j + np.array(by or (0, 0, 0), float) * h
        if parent:
            pr, pt = done[parent]
            r, t = pr @ r, pr @ t + pt
        done[name] = (r, t)
        out[i, :4], out[i, 4:] = quaternion(r), t
    return out


def mix(a, b, k):
    zero = (0,) * 6
    full = lambda v: tuple(v) + (0,) * (6 - len(v))
    return {n: tuple(x + (y - x) * k for x, y in zip(full(a.get(n, zero)), full(b.get(n, zero)))) for n in {*a, *b}}


def play(keys, u):
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if u <= t1:
            return mix(a, b, smooth((u - t0) / (t1 - t0)))
    return keys[-1][1]


def build(src, name):
    rig, idle, attack, hit = CREATURES[name]
    data = open(os.path.join(src, name + ".bin"), "rb").read()
    magic, version, nv, ni = struct.unpack("<4sIII", data[:16])
    if magic != b"VMSH" or version != 5:
        raise SystemExit(f"{name}: not a VMSH v5 model")
    if len(rig) > BONES:
        raise SystemExit(f"{name}: more than {BONES} bones")
    verts = np.frombuffer(data, "<f4", nv * 16, 16).reshape(nv, 16).copy()
    tris = np.frombuffer(data, "<u4", ni, 16 + nv * 64).reshape(-1, 3)
    if name in TURNED:
        about = turn(0, TURNED[name], 0)
        verts[:, :3], verts[:, 3:6] = verts[:, :3] @ about.T, verts[:, 3:6] @ about.T
        verts[:, [0, 2]] -= (verts[:, [0, 2]].min(0) + verts[:, [0, 2]].max(0)) / 2
    h = float(verts[:, 1].max())
    verts[:, 12], verts[:, 13], verts[:, 14], verts[:, 15] = 15, 0, 0, 1   # flesh, drawn as creatures are
    idx, share, tris = weights(verts[:, :3], tris, rig, h, PARTED.get(name, ((), ())))
    ni = tris.size
    skin = np.concatenate([idx, share, verts[:, 6:8]], 1).astype("<f4")
    keys = [(0.0, {}), *attack, (1.0, {})]
    blow = [(0.0, {}), (0.22, hit), (0.45, mix({}, hit, 0.7)), (1.0, {})]
    n_idle, n_att, n_hit = round(idle[0] * 24), round(ATTACK * FPS) + 1, round(0.5 * FPS) + 1
    clips = {
        "idle": (24, [frame(idle[1](i / n_idle), rig, h) for i in range(n_idle)]),
        "attack": (FPS, [frame(play(keys, i / (n_att - 1)), rig, h) for i in range(n_att)]),
        "hit": (FPS, [frame(play(blow, i / (n_hit - 1)), rig, h) for i in range(n_hit)]),
    }
    out = bytearray(struct.pack("<4sIII", magic, version, nv, ni)) + verts.astype("<f4").tobytes() + tris.tobytes() + skin.tobytes()
    out += struct.pack("<II", BONES, len(clips))
    for clip, (fps, frames) in sorted(clips.items()):
        out += bytes([len(clip)]) + clip.encode() + struct.pack("<fII", len(frames) / fps, len(frames), fps)
        out += np.stack(frames).astype("<f4").tobytes()
    with open(os.path.join(OUT, name + ".bin"), "wb") as f:
        f.write(out)
    img = Image.open(os.path.join(src, name + "_tex.png")).convert("RGB")
    if name in PAINTED:
        img = paint(img, name, verts[:, :3], verts[:, 6:8], tris, h)
    img.save(
        os.path.join(OUT, name + "_tex.webp"), quality=88, method=6)
    print(f"{name}: {nv} corners, {ni // 3} triangles, {len(rig)} bones, {len(out)} bytes")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    for creature in sys.argv[2:]:
        build(sys.argv[1], creature)
