#!/usr/bin/env python3
"""Give the people of the game their motions.

  cd OnlineResume/wwwroot/webgpu/models
  python3 ../../../../scripts/build_clips.py party_*.bin npc_*.bin pilgrim.bin sentinel.bin warden.bin

Reads a rigged VMSH v5 model, finds its joints from the clips and the skin it
already has, and writes the motions below over the clips of the same names, in
place: how it stands and walks, how it takes a blow, and its battle moves.
The town's people stand at ease; those met lost below (noun_*) also look about,
feel along a wall, crouch, sit, and jump; the party and the monsters, who are only met
in battle, stand on guard.  The monsters keep battle moves of their own.
Any other clip keeps its frames.  Running it again
changes nothing.

Standing and walking are made from the feet up: each foot is put where it is
on the ground, the hips are carried over them, and hip and knee bend to reach.
A walk covers STRIDE of the model's height each time round, which is what
webgpu3d.js moves a walker by, so a foot on the ground stays where it is.

Every battle move lands its blow at LAND seconds: webgpu3d.js holds the effect,
the number and the shake until then.

Angles are in degrees about the model's own axes, in the parent's frame: it
faces +z, x is its left and y is up.  About x, minus raises a limb forward and
plus leans the back forward; about y, minus turns to its right; about z, minus
takes the right arm out from the side.  WEAPON is the Cape bone.  On a model
that is not skinned to it, it carries what is in the right hand, and is given
where that points: (down from level, to its left).  On one that is, it is a
cape, and hangs from the back.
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

# How far a walk goes in one time round, in the model's heights (webgpu3d.js).
STRIDE = 0.73

# On guard, from the waist up; the legs are GUARD_FEET's.  Every battle move
# starts and ends here.
GUARD = {"Spine": (9, -14, 0), "Head": (-7, 12, 0), "Arm_R": (-20, -6, -12), "Fore_R": (-66, 0, 0),
         "Arm_L": (-32, -8, 12), "Fore_L": (-62, 0, 0), "Weapon": (-14, 6)}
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


# What each kind of weapon asks of the hero who holds it (webgpu/moves.js names
# which kind has which).  Only the party fights with these.
LEAN = {"Leg_L": (-30, 0, 0), "Shin_L": (30, 0, 0), "Leg_R": (20, 0, 0), "Shin_R": (12, 0, 0)}
HERO_MOVES = {
    # An axe: wound right round behind, and through at the waist.
    "chop": [
        (0.20, {**BRACE, "Spine": (4, -74, 0), "Head": (0, 58, 0), "Arm_R": (-62, -58, 0), "Fore_R": (-36, 0, 0),
                "Arm_L": (-70, -26, 0), "Fore_L": (-60, 0, 0), "Weapon": (-24, -118)}),
        (0.30, {**LUNGE, "Spine": (16, 12, 0), "Head": (-6, -8, 0), "Arm_R": (-78, 4, 0), "Fore_R": (-6, 0, 0),
                "Arm_L": (-50, -30, 0), "Fore_L": (-50, 0, 0), "Weapon": (4, 10)}),
        (0.40, {**LUNGE, "Spine": (18, 66, 0), "Head": (-6, -48, 0), "Arm_R": (-74, 46, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (16, 0, 26), "Fore_L": (-30, 0, 0), "Weapon": (6, 104)}),
        (0.52, {**LUNGE, "Spine": (18, 70, 0), "Head": (-6, -50, 0), "Arm_R": (-70, 50, 0), "Fore_R": (-14, 0, 0),
                "Arm_L": (18, 0, 26), "Fore_L": (-30, 0, 0), "Weapon": (8, 112)}),
    ],
    # A rapier: two quick feints of the wrist, and the point.
    "fence": [
        (0.10, {**BRACE, "Spine": (4, -40, 0), "Head": (0, 36, 0), "Arm_R": (-84, -10, 0), "Fore_R": (-34, 0, 0),
                "Arm_L": (36, 0, 40), "Fore_L": (-96, 0, 0), "Weapon": (-24, 12)}),
        (0.17, {**BRACE, "Spine": (8, -26, 0), "Head": (-2, 24, 0), "Arm_R": (-88, -14, 0), "Fore_R": (-14, 0, 0),
                "Arm_L": (40, 0, 42), "Fore_L": (-96, 0, 0), "Weapon": (18, -10)}),
        (0.23, {**BRACE, "Spine": (2, -46, 0), "Head": (0, 42, 0), "Arm_R": (-70, -8, 0), "Fore_R": (-62, 0, 0),
                "Arm_L": (36, 0, 44), "Fore_L": (-100, 0, 0), "Weapon": (-8, 0)}),
        (0.30, {**LUNGE, "Spine": (20, -10, 0), "Head": (-10, 8, 0), "Arm_R": (-104, 2, 0), "Fore_R": (0, 0, 0),
                "Arm_L": (52, 0, 34), "Fore_L": (-10, 0, 0), "Weapon": (0, 0)}),
        (0.48, {**LUNGE, "Spine": (22, -8, 0), "Head": (-10, 6, 0), "Arm_R": (-106, 2, 0), "Fore_R": (0, 0, 0),
                "Arm_L": (56, 0, 32), "Fore_L": (-10, 0, 0), "Weapon": (2, 0)}),
    ],
    # Knives: one across, and back the other way before the first is seen.
    "flurry": [
        (0.12, {**LEAN, "Spine": (14, -40, 0), "Head": (-6, 32, 0), "Arm_R": (-84, -46, 0), "Fore_R": (-70, 0, 0),
                "Arm_L": (-80, -36, 0), "Fore_L": (-96, 0, 0), "Weapon": (-20, -70)}),
        (0.21, {**LEAN, "Spine": (18, 34, 0), "Head": (-8, -26, 0), "Arm_R": (-82, 34, 0), "Fore_R": (-40, 0, 0),
                "Arm_L": (-78, 40, 0), "Fore_L": (-56, 0, 0), "Weapon": (10, 74)}),
        (0.30, {**LUNGE, "Spine": (22, -22, 0), "Head": (-10, 18, 0), "Arm_R": (-88, -20, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (-88, -14, 0), "Fore_L": (-22, 0, 0), "Weapon": (0, -40)}),
        (0.38, {**LUNGE, "Spine": (24, -52, 0), "Head": (-10, 42, 0), "Arm_R": (-66, -66, 0), "Fore_R": (-8, 0, 0),
                "Arm_L": (-84, -40, 0), "Fore_L": (-50, 0, 0), "Weapon": (16, -96)}),
        (0.50, {**LUNGE, "Spine": (22, -50, 0), "Head": (-10, 40, 0), "Arm_R": (-60, -64, 0), "Fore_R": (-14, 0, 0),
                "Arm_L": (-80, -38, 0), "Fore_L": (-54, 0, 0), "Weapon": (18, -92)}),
    ],
    # A scalpel: held like a pen, one short exact stroke down.
    "incise": [
        (0.20, {**BRACE, "Spine": (12, -10, 0), "Head": (6, 8, 0), "Arm_R": (-104, 6, 0), "Fore_R": (-74, 0, 0),
                "Arm_L": (-64, 10, 0), "Fore_L": (-30, 0, 0), "Weapon": (-50, 10)}),
        (0.30, {**LEAN, "Spine": (22, 2, 0), "Head": (0, -2, 0), "Arm_R": (-86, 6, 0), "Fore_R": (-16, 0, 0),
                "Arm_L": (-70, 14, 0), "Fore_L": (-22, 0, 0), "Weapon": (22, 4)}),
        (0.42, {**LEAN, "Spine": (24, 6, 0), "Head": (0, -4, 0), "Arm_R": (-62, 8, 0), "Fore_R": (-14, 0, 0),
                "Arm_L": (-70, 14, 0), "Fore_L": (-24, 0, 0), "Weapon": (64, 4)}),
    ],
    # A boomerang: side on, the arm drawn back, and let go at LAND.
    "throw": [
        (0.20, {**BRACE, "Spine": (-6, -62, 0), "Head": (0, 54, 0), "Arm_R": (-82, -74, 0), "Fore_R": (-64, 0, 0),
                "Arm_L": (-84, 30, 0), "Fore_L": (-10, 0, 0), "Weapon": (-30, -130)}),
        (0.30, {**LEAN, "Spine": (14, 26, 0), "Head": (-6, -20, 0), "Arm_R": (-92, -6, 0), "Fore_R": (-8, 0, 0),
                "Arm_L": (24, 0, 26), "Fore_L": (-40, 0, 0), "Weapon": (-4, 20)}),
        (0.40, {**LEAN, "Spine": (20, 50, 0), "Head": (-8, -40, 0), "Arm_R": (-76, 44, 0), "Fore_R": (-16, 0, 0),
                "Arm_L": (32, 0, 28), "Fore_L": (-44, 0, 0), "Weapon": (0, 60)}),
        # and the hand goes up to meet it
        (0.62, {**BRACE, "Spine": (0, -20, 0), "Head": (-4, 16, 0), "Arm_R": (-108, -22, 0), "Fore_R": (-30, 0, 0),
                "Arm_L": (-24, 0, 16), "Fore_L": (-50, 0, 0), "Weapon": (-20, 0)}),
    ],
    # A great boomerang: both hands, from low behind, with all the back.
    "hurl": [
        (0.21, {**BRACE, "Spine": (26, -84, 0), "Head": (-8, 66, 0), "Arm_R": (-34, -50, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (-66, -48, 0), "Fore_L": (-20, 0, 0), "Weapon": (46, -120)}),
        (0.30, {**LUNGE, "Spine": (-4, 20, 0), "Head": (-6, -14, 0), "Arm_R": (-112, 0, 0), "Fore_R": (-4, 0, 0),
                "Arm_L": (-104, 0, 0), "Fore_L": (-8, 0, 0), "Weapon": (-30, 10)}),
        (0.40, {**LUNGE, "Spine": (-12, 60, 0), "Head": (0, -44, 0), "Arm_R": (-138, 30, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (-120, 40, 0), "Fore_L": (-10, 0, 0), "Weapon": (-70, 50)}),
        (0.62, {**BRACE, "Spine": (-8, -16, 0), "Head": (-4, 12, 0), "Arm_R": (-116, -12, 0), "Fore_R": (-24, 0, 0),
                "Arm_L": (-110, 12, 0), "Fore_L": (-24, 0, 0), "Weapon": (-30, 0)}),
    ],
    # A wand: a turn of the wrist, no more.
    "flick": [
        (0.18, {**BRACE, "Spine": (0, -30, 0), "Head": (0, 26, 0), "Arm_R": (-68, -22, 0), "Fore_R": (-98, 0, 0),
                "Arm_L": (18, 0, 16), "Fore_L": (-70, 0, 0), "Weapon": (-110, -20)}),
        (0.30, {**BRACE, "Spine": (8, 6, 0), "Head": (-6, -4, 0), "Arm_R": (-88, -4, 0), "Fore_R": (-12, 0, 0),
                "Arm_L": (26, 0, 18), "Fore_L": (-60, 0, 0), "Weapon": (4, 0)}),
        (0.46, {**BRACE, "Spine": (8, 8, 0), "Head": (-6, -6, 0), "Arm_R": (-90, -4, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (26, 0, 18), "Fore_L": (-60, 0, 0), "Weapon": (-14, 0)}),
    ],
    # An orb: drawn in to the chest, and pushed out from it with both palms.
    "push": [
        (0.19, {**BRACE, "Spine": (-8, 0, 0), "Head": (6, 0, 0), "Arm_R": (-34, 24, 0), "Fore_R": (-118, 0, 0),
                "Arm_L": (-34, -24, 0), "Fore_L": (-118, 0, 0), "Weapon": (-60, 10)}),
        (0.30, {**LEAN, "Spine": (16, 0, 0), "Head": (-10, 0, 0), "Arm_R": (-96, 14, 0), "Fore_R": (-6, 0, 0),
                "Arm_L": (-96, -14, 0), "Fore_L": (-6, 0, 0), "Weapon": (0, 0)}),
        (0.50, {**LEAN, "Spine": (18, 0, 0), "Head": (-10, 0, 0), "Arm_R": (-98, 14, 0), "Fore_R": (-4, 0, 0),
                "Arm_L": (-98, -14, 0), "Fore_L": (-4, 0, 0), "Weapon": (0, 0)}),
    ],
    # A handbell: held up high, and rung twice.
    "ring": [
        (0.18, {**BRACE, "Spine": (-4, -10, 0), "Head": (-12, 8, 0), "Arm_R": (-140, -14, 0), "Fore_R": (-44, 0, 0),
                "Arm_L": (-40, -30, 0), "Fore_L": (-100, 0, 0), "Weapon": (-100, -40)}),
        (0.30, {**BRACE, "Spine": (-2, 4, 0), "Head": (-14, -4, 0), "Arm_R": (-144, -6, 0), "Fore_R": (-6, 0, 0),
                "Arm_L": (-40, -30, 0), "Fore_L": (-102, 0, 0), "Weapon": (-30, 36)}),
        (0.40, {**BRACE, "Spine": (-4, -6, 0), "Head": (-14, 4, 0), "Arm_R": (-144, -12, 0), "Fore_R": (-36, 0, 0),
                "Arm_L": (-40, -30, 0), "Fore_L": (-102, 0, 0), "Weapon": (-96, -36)}),
        (0.50, {**BRACE, "Spine": (-2, 4, 0), "Head": (-14, -4, 0), "Arm_R": (-144, -6, 0), "Fore_R": (-8, 0, 0),
                "Arm_L": (-40, -30, 0), "Fore_L": (-102, 0, 0), "Weapon": (-34, 34)}),
    ],
    # A chime staff: lifted straight, and its foot brought down on the stone.
    "plant": [
        (0.20, {**BRACE, "Spine": (-6, -6, 0), "Head": (-6, 4, 0), "Arm_R": (-112, 0, 0), "Fore_R": (-50, 0, 0),
                "Arm_L": (-104, -16, 0), "Fore_L": (-56, 0, 0), "Weapon": (-90, 0)}),
        (0.30, {**BRACE, "Spine": (14, 0, 0), "Head": (6, 0, 0), "Arm_R": (-52, 4, 0), "Fore_R": (-48, 0, 0),
                "Arm_L": (-54, -20, 0), "Fore_L": (-46, 0, 0), "Weapon": (-88, 0)}),
        (0.52, {**BRACE, "Spine": (12, 0, 0), "Head": (-8, 0, 0), "Arm_R": (-54, 4, 0), "Fore_R": (-50, 0, 0),
                "Arm_L": (-56, -20, 0), "Fore_L": (-48, 0, 0), "Weapon": (-88, 0)}),
    ],
    # A bell mace: let swing from below, as a bell is rung, and up under the jaw.
    "toll": [
        (0.20, {**BRACE, "Spine": (24, -44, 0), "Head": (-12, 36, 0), "Arm_R": (46, -10, 0), "Fore_R": (-14, 0, 0),
                "Arm_L": (-54, 14, 0), "Fore_L": (-40, 0, 0), "Weapon": (120, 0)}),
        (0.30, {**LUNGE, "Spine": (4, 14, 0), "Head": (-4, -10, 0), "Arm_R": (-88, -4, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (18, 0, 22), "Fore_L": (-40, 0, 0), "Weapon": (4, 0)}),
        (0.40, {**LUNGE, "Spine": (-12, 32, 0), "Head": (2, -24, 0), "Arm_R": (-146, -4, 0), "Fore_R": (-20, 0, 0),
                "Arm_L": (28, 0, 24), "Fore_L": (-40, 0, 0), "Weapon": (-86, 10)}),
        (0.52, {**LUNGE, "Spine": (-12, 32, 0), "Head": (2, -24, 0), "Arm_R": (-150, -4, 0), "Fore_R": (-24, 0, 0),
                "Arm_L": (28, 0, 24), "Fore_L": (-40, 0, 0), "Weapon": (-98, 10)}),
    ],
    # Prayer beads: palms together, head down, and then the face lifted.
    "pray": [
        (0.20, {**BRACE, "Spine": (18, 0, 0), "Head": (22, 0, 0), "Arm_R": (-52, 34, 0), "Fore_R": (-96, 0, 0),
                "Arm_L": (-52, -34, 0), "Fore_L": (-96, 0, 0), "Weapon": (30, 0)}),
        (0.30, {**BRACE, "Spine": (-4, 0, 0), "Head": (-16, 0, 0), "Arm_R": (-84, 28, 0), "Fore_R": (-76, 0, 0),
                "Arm_L": (-84, -28, 0), "Fore_L": (-76, 0, 0), "Weapon": (20, 0)}),
        (0.54, {**BRACE, "Spine": (-6, 0, 0), "Head": (-18, 0, 0), "Arm_R": (-88, 28, 0), "Fore_R": (-74, 0, 0),
                "Arm_L": (-88, -28, 0), "Fore_L": (-74, 0, 0), "Weapon": (22, 0)}),
    ],
    # A censer: once about the head on its chain, and out to the end of it.
    "whirl": [
        (0.08, {**BRACE, "Spine": (0, -20, 0), "Head": (-2, 16, 0), "Arm_R": (-140, -20, 0), "Fore_R": (-40, 0, 0),
                "Arm_L": (-20, 0, 24), "Fore_L": (-50, 0, 0), "Weapon": (-10, -110)}),
        (0.15, {**BRACE, "Spine": (-4, -30, 0), "Head": (0, 26, 0), "Arm_R": (-152, -10, 0), "Fore_R": (-30, 0, 0),
                "Arm_L": (-20, 0, 28), "Fore_L": (-50, 0, 0), "Weapon": (-14, -200)}),
        (0.22, {**BRACE, "Spine": (0, -14, 0), "Head": (-2, 12, 0), "Arm_R": (-140, 0, 0), "Fore_R": (-24, 0, 0),
                "Arm_L": (-20, 0, 30), "Fore_L": (-46, 0, 0), "Weapon": (-10, -290)}),
        (0.30, {**LEAN, "Spine": (12, 14, 0), "Head": (-8, -10, 0), "Arm_R": (-98, -2, 0), "Fore_R": (-6, 0, 0),
                "Arm_L": (14, 0, 30), "Fore_L": (-40, 0, 0), "Weapon": (0, -360)}),
        (0.44, {**LEAN, "Spine": (14, 46, 0), "Head": (-8, -36, 0), "Arm_R": (-78, 36, 0), "Fore_R": (-10, 0, 0),
                "Arm_L": (20, 0, 30), "Fore_L": (-40, 0, 0), "Weapon": (24, -290)}),
        (LENGTH, {**GUARD, **BRACE, "Weapon": (-14, -354)}),
    ],
    # The shield arm: set down before everyone, and held.
    "brace": [
        (0.18, {**BRACE, "Spine": (-8, 16, 0), "Head": (0, -12, 0), "Arm_L": (-120, -10, 0), "Fore_L": (-60, 0, 0),
                "Arm_R": (-10, 0, -20), "Fore_R": (-60, 0, 0), "Weapon": (10, 0)}),
        (0.30, {**LUNGE, "Spine": (18, 34, 0), "Head": (-10, -28, 0), "Arm_L": (-84, -30, 0), "Fore_L": (-84, 0, 0),
                "Arm_R": (30, 0, -26), "Fore_R": (-50, 0, 0), "Weapon": (30, -10)}),
        (0.56, {**LUNGE, "Spine": (20, 34, 0), "Head": (-10, -28, 0), "Arm_L": (-82, -30, 0), "Fore_L": (-86, 0, 0),
                "Arm_R": (32, 0, -26), "Fore_R": (-50, 0, 0), "Weapon": (30, -10)}),
    ],
}
HERO_FPS = 50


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
    own = pos[share > 0.6 * share.max()]
    y = own[:, 1]
    return own[y < y.min() + 0.09].mean(0) if low else own[y > y.max() - 0.09].mean(0)


def ankles(head, pos, skin):
    """Give feet to a model whose shins reach the ground: the skin below the
    ankle is handed to the foot, by degrees across the joint."""
    skin = skin.copy()
    high = 0.066 * pos[skin[:, 0] == BONES.index("Head")][:, 1].max()
    part = np.clip((high * 1.25 - pos[:, 1]) / (high * 0.5), 0, 1)
    for side in "LR":
        shin, foot = BONES.index("Shin_" + side), BONES.index("Foot_" + side)
        if ((skin[:, :4] == foot) & (skin[:, 4:8] > 0.6)).any() or not ((skin[:, :4] == shin) & (skin[:, 4:8] > 0.5)).any():
            continue
        for v in np.nonzero(part > 0)[0]:
            for j in range(4):
                if skin[v, j] == shin and skin[v, 4 + j] > 0:
                    had = [i for i in range(4) if skin[v, i] == foot]
                    free = had[0] if had else int(np.argmin(skin[v, 4:8]))
                    moved = skin[v, 4 + j] * part[v]
                    if had:
                        skin[v, 4 + j] -= moved
                        skin[v, 4 + free] += moved
                    elif part[v] >= 1 or free == j:
                        skin[v, j] = foot
                    else:
                        skin[v, 4 + j] -= moved
                        skin[v, free], skin[v, 4 + free] = foot, moved
                    break
    return head[:len(head) - skin.nbytes] + skin.astype("<f4").tobytes(), skin


def meeting(clips, name, parent):
    """The point a bone and its parent agree on in every frame."""
    a, b = [], []
    for clip in ("walk", "idle", "hit"):
        for f in clips[clip][2]:
            c, p = f[BONES.index(name)], f[BONES.index(parent)]
            a.append(matrix(c[:4]) - matrix(p[:4]))
            b.append(p[4:] - c[4:])
    return np.linalg.lstsq(np.vstack(a), np.hstack(b), rcond=1e-5)[0]


def joints(pos, skin, clips):
    share = np.zeros((len(pos), len(BONES)))
    for j in range(4):
        np.add.at(share, (np.arange(len(pos)), skin[:, j].astype(int)), skin[:, 4 + j])
    at = {}
    for name, parent in PARENT.items():
        if name[:4] in ("Fore", "Foot"):
            continue
        at[name] = meeting(clips, name, parent)
    # Limbs that only hinge fix no single point: their joint is taken from the skin.
    for side in "LR":
        # The weapon a monster is made with is part of its arm, and longer: the
        # elbow is where the forearm starts.
        arm, fore = (share[:, BONES.index(b + side)] for b in ("Arm_", "Fore_"))
        made = "Weapon" in at or at["Arm_L"][0] < 0
        at["Fore_" + side] = (slice_end(pos, fore, False) if made and fore.max() > 0.6 else
                              slice_end(pos, arm, True))
        at["Foot_" + side] = at["Shin_" + side]
        if share[:, BONES.index("Foot_" + side)].max() > 0.6:
            at["Foot_" + side] = slice_end(pos, share[:, BONES.index("Foot_" + side)], False)
        leg = share[:, BONES.index("Leg_" + side)]
        if at["Arm_L"][0] < 0 and leg.max() > 0.6:
            # A monster's legs only swing, which leaves where across them open.
            at["Leg_" + side][0] = np.median(pos[leg > 0.6 * leg.max()][:, 0])
        x = at["Leg_" + side][0]
        at["Shin_" + side] = np.array([x, at["Shin_" + side][1], at["Shin_" + side][2]])
    at["Pelvis"] = np.array([0.0, at["Leg_L"][1], at["Leg_L"][2]])
    if share[:, W].max() > 0.01:
        # It hangs from the middle of its top edge.
        at["Weapon"] = slice_end(pos, share[:, W], False) * (0, 1, 1)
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
                zero = (REST, 0) if name == "Weapon" else (0, 0, 0)
                p, q = a.get(name, zero), b.get(name, zero)
                out[name] = tuple(u + (v - u) * k for u, v in zip(p, q))
            return out
    return keys[-1][1]


def mirrored(pose):
    """The same pose the other way about."""
    out = {}
    for name, v in pose.items():
        if name == "Hips":
            out[name] = (-v[0], v[1], v[2])
        elif name == "Feet":
            out[name] = [((-x, y, z), pitch, -turned) for (x, y, z), pitch, turned in v]
        elif name in ("Weapon", "Cape"):
            out[name] = v
        else:
            out[name] = (v[0], -v[1], -v[2])
    return out


def onto(a, b):
    """The least turn that points a along b."""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), a @ b
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def reach(hip, knee, ankle, goal):
    """Turns of the thigh and the shin that put the ankle on goal, a vector
    from the hip; knee and ankle are where they are when standing straight."""
    far = np.linalg.norm(goal)
    lo, hi = math.radians(3), math.radians(150)
    for _ in range(40):
        bend = (lo + hi) / 2
        if np.linalg.norm(knee - hip + turn(math.degrees(bend), 0, 0) @ (ankle - knee)) > far:
            lo = bend
        else:
            hi = bend
    shin = turn(math.degrees(lo), 0, 0)
    thigh = onto(knee - hip + shin @ (ankle - knee), goal)
    return thigh, thigh @ shin


def frame(pose, at, hand, soles):
    """One frame.  A pose with "Feet" gives, for the left and the right, where
    the foot stands from its own place, its pitch (plus is up on the toes, minus
    back on the heel) and its turn outwards; "Hips" is how far the hips are
    moved.  Without, the legs have angles as the arms do."""
    rot, pos = {}, {}
    feet = pose.get("Feet")
    for name in ORDER:
        if feet and name[:4] in ("Leg_", "Shin", "Foot"):
            continue
        angles = pose.get(name, (0, 0, 0))
        if name.startswith("Foot"):
            # The soles stay level whatever the legs do.
            side = name[-1]
            angles = (-pose.get("Leg_" + side, (0,))[0] - pose.get("Shin_" + side, (0,))[0], 0, 0)
        own = turn(*angles)
        parent = PARENT.get(name)
        if parent is None:
            rot[name], pos[name] = own, at[name] - own @ at[name] + np.array(pose.get("Hips", (0, 0, 0)))
        else:
            r = rot[parent] @ own
            rot[name] = r
            pos[name] = rot[parent] @ at[name] + pos[parent] - r @ at[name]
    if feet:
        for (place, pitch, out), sole, side in zip(feet, soles, "LR"):
            leg, shin, foot = "Leg_" + side, "Shin_" + side, "Foot_" + side
            low, z = sole[:, 1].min(), sole[:, 2]
            # It rolls over the ball of the foot, or back on the heel.
            over = np.array([at[foot][0], low, z.max() - 0.28 * (z.max() - z.min()) if pitch > 0 else z.min()])
            r = turn(0, out if side == "L" else -out, 0) @ turn(pitch, 0, 0)
            ankle = over + np.array(place) + r @ (at[foot] - over)
            # The toes past the ball do not go into the ground.
            ankle[1] += max(0.0, low - ((sole - at[foot]) @ r.T + ankle)[:, 1].min())
            hip = rot["Pelvis"] @ at[leg] + pos["Pelvis"]
            rot[leg], rot[shin] = reach(at[leg], at[shin], at[foot], ankle - hip)
            pos[leg] = hip - rot[leg] @ at[leg]
            pos[shin] = rot[leg] @ at[shin] + pos[leg] - rot[shin] @ at[shin]
            rot[foot], pos[foot] = r, rot[shin] @ at[foot] + pos[shin] - r @ at[foot]
    held = rot["Fore_R"] @ hand + pos["Fore_R"]
    if "Weapon" in at:
        # A cape hangs down of itself, whatever the back under it does.
        lean = pose.get("Spine", (0, 0, 0))[0]
        rot["Weapon"] = rot["Spine"] @ turn(max(0.0, -lean) + pose.get("Cape", 0), 0, 0)
        pos["Weapon"] = rot["Spine"] @ at["Weapon"] + pos["Spine"] - rot["Weapon"] @ at["Weapon"]
    else:
        if "Weapon" in pose:
            down, left = pose["Weapon"]
            rot["Weapon"] = turn(0, left, 0) @ turn(down - REST, 0, 0)
        else:
            rot["Weapon"] = rot["Fore_R"]
        pos["Weapon"] = held - rot["Weapon"] @ hand
    # Bent legs lower the hips until the lower foot is on the ground.
    lift = 0
    if not feet and len(soles[0]):
        lift = min((s @ rot[f].T + pos[f])[:, 1].min() for s, f in zip(soles, ("Foot_L", "Foot_R")))
        lift -= min(s[:, 1].min() for s in soles)
    return np.array([[*quaternion(rot[b]), *(pos[b] - (0, lift, 0))] for b in BONES], "<f4")


def wave(u, turns=1, late=0.0):
    return math.sin(2 * math.pi * (u * turns - late))


def smooth(k):
    k = min(1.0, max(0.0, k))
    return k * k * (3 - 2 * k)


def ease(u, h):
    """At ease: the weight on the right leg, the left foot out before it.
    Two breaths and one look about each time round."""
    sway, breath = wave(u), wave(u, 2)
    return {
        "Hips": ((-0.020 + 0.004 * sway) * h, (-0.012 + 0.001 * breath) * h, 0.003 * h * wave(u, 1, 0.2)),
        "Feet": [((0.022 * h, 0, 0.045 * h), 0, 16), ((0, 0, -0.008 * h), 0, 8)],
        "Pelvis": (0, 3, -2.5 + 0.5 * sway),
        "Spine": (2 - 1.3 * breath, -3 + 1.5 * sway, 3.2 - 0.8 * sway),
        "Head": (1 + 0.9 * breath, 9 * wave(u, 1, 0.12), -1.5),
        "Arm_R": (5 + 1.0 * wave(u, 2, 0.1), 0, -7 - 0.8 * breath),
        "Fore_R": (-19 - 1.5 * wave(u, 2, 0.16), 0, 0),
        "Arm_L": (-3 + 1.2 * wave(u, 2, 0.14), 0, 8 + 0.8 * breath),
        "Fore_L": (-24 - 1.5 * wave(u, 2, 0.2), 0, 0),
        "Weapon": (REST, 0),
        "Cape": 1.5 + 1.5 * wave(u, 1, 0.3),
    }


GUARD_FEET = [(0.030, 0.085, 6), (-0.018, -0.080, 34)]


def guard(u, h):
    """On guard: knees bent, the left foot leading, ready to move."""
    breath = wave(u, 2)
    out = {k: v for k, v in GUARD.items()}
    out["Spine"] = (9 - 1.4 * breath, -14 + 1.2 * wave(u), 0)
    out["Head"] = (-7 + 1.2 * breath, 12 - 1.0 * wave(u), 0)
    for arm, late in (("Arm_R", 0.08), ("Arm_L", 0.12)):
        x, y, z = GUARD[arm]
        out[arm] = (x + 1.8 * wave(u, 2, late), y, z)
    for arm, late in (("Fore_R", 0.14), ("Fore_L", 0.18)):
        out[arm] = (GUARD[arm][0] - 2.2 * wave(u, 2, late), 0, 0)
    out["Weapon"] = (GUARD["Weapon"][0] - 1.5 * wave(u, 2, 0.16), GUARD["Weapon"][1])
    out["Hips"] = (0.004 * h * wave(u), (-0.034 - 0.004 * breath) * h, 0.004 * h * wave(u, 1, 0.25))
    out["Feet"] = [((x * h, 0, z * h), 0, turned) for x, z, turned in GUARD_FEET]
    out["Cape"] = 4 + 2 * wave(u, 1, 0.3)
    return out


def looming(u, h):
    """A monster on guard.  Its weapon is made one with its arm, which moves little."""
    out = guard(u, h)
    out["Spine"] = (7 - 1.8 * wave(u, 2), -7 + 1.5 * wave(u), 0)
    out["Head"] = (-3 + 1.4 * wave(u, 2, 0.05), 7 + 5 * wave(u, 1, 0.12), 0)
    out["Arm_R"] = (-7 + 1.6 * wave(u, 2, 0.08), 0, -5)
    out["Fore_R"] = (0, 0, 0)
    out["Arm_L"] = (-10 + 2.0 * wave(u, 2, 0.12), 0, 10)
    out["Fore_L"] = (-30 - 3.0 * wave(u, 2, 0.18), 0, 0)
    return out


def flinch(u, h, on=None):
    """Struck: thrown back from the waist, and up again."""
    k = smooth(u / 0.22) if u < 0.22 else 1 - smooth((u - 0.30) / 0.70)
    out = on or guard(0, h)
    there = {"Spine": (-20, -26, 4), "Head": (16, 14, 0), "Arm_R": (14, 0, -34), "Fore_R": (-44, 0, 0),
             "Arm_L": (-46, 0, 36), "Fore_L": (-70, 0, 0), "Weapon": (20, -24)}
    for name, to in there.items():
        out[name] = tuple(a + (b - a) * k for a, b in zip(out[name], to))
    if on:
        # The arm with the weapon goes with the body.
        out["Arm_R"], out["Fore_R"] = (-7 + 12 * k, 0, -5 - 6 * k), (0, 0, 0)
    x, y, z = out["Hips"]
    out["Hips"] = (x, y - 0.018 * h * k, z - 0.045 * h * k)
    out["Cape"] += 10 * k
    return out


def stride(u, h):
    """Walking: u is 0 as the left heel comes down."""
    down = 0.60     # how much of the time a foot is on the ground
    feet = []
    for v in (u % 1.0, (u + 0.5) % 1.0):
        half = down * STRIDE / 2
        if v < down:
            # On the ground it goes back as fast as the walker goes on.
            z, y = half - v * STRIDE, 0.0
            pitch = -16 * (1 - smooth(v / 0.10)) if v < 0.10 else 34 * smooth((v - 0.36) / (down - 0.36)) ** 1.5
        else:
            k = (v - down) / (1 - down)
            # It leaves and lands at the ground's own pace, not with a jerk.
            slope = -STRIDE * (1 - down)
            e = k * k * (3 - 2 * k)
            z = -half + 2 * half * e + slope * (k - 3 * k * k + 2 * k ** 3)
            y = 0.034 * math.sin(math.pi * k) ** 1.4
            pitch = 34 * (1 - smooth(k / 0.45)) - 16 * smooth((k - 0.45) / 0.55)
        feet.append(((0, y * h, z * h), pitch, 5))
    swing = math.cos(2 * math.pi * u)           # 1 as the left foot leads
    lag = math.cos(2 * math.pi * (u - 0.04))
    return {
        # Highest over a straight leg, lowest with both feet down.
        "Hips": (0.012 * h * math.sin(2 * math.pi * u + 0.3),
                 (-0.020 - 0.010 * math.cos(4 * math.pi * (u - 0.03))) * h, 0),
        "Feet": feet,
        "Pelvis": (2, -5 * swing, 2.2 * math.sin(2 * math.pi * u)),
        "Spine": (3, 9 * swing, -2.0 * math.sin(2 * math.pi * u)),
        "Head": (-3 + 1.0 * math.cos(4 * math.pi * u), -4 * swing, 0),
        "Arm_L": (4 + 21 * lag, 0, 6),
        "Fore_L": (-24 + 11 * math.cos(2 * math.pi * (u - 0.09)), 0, 0),
        "Arm_R": (4 - 21 * lag, 0, -6),
        "Fore_R": (-24 - 11 * math.cos(2 * math.pi * (u - 0.09)), 0, 0),
        "Weapon": (REST, 0),
        "Cape": 9 + 3 * math.cos(4 * math.pi * (u - 0.1)),
    }


# ---- the lost: people met below, who go about with nothing in their hands -----

def held(keys, u):
    """A pose eased through its keys, (u, pose), with no blow in it."""
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if u <= t1:
            k = smooth((u - t0) / (t1 - t0))
            out = {}
            for name in set(a) | set(b):
                p, q = a.get(name, (0, 0, 0)), b.get(name, (0, 0, 0))
                if name == "Feet":
                    out[name] = [(tuple(x + (y - x) * k for x, y in zip(f[0], g[0])), f[1] + (g[1] - f[1]) * k,
                                  f[2] + (g[2] - f[2]) * k) for f, g in zip(p, q)]
                else:
                    out[name] = tuple(x + (y - x) * k for x, y in zip(p, q))
            return out
    return keys[-1][1]


def adrift(u, h):
    """Walking and not sure of it: shoulders up, the head going from side to side."""
    out = stride(u, h)
    out["Spine"] = (7, out["Spine"][1] * 0.7, out["Spine"][2])
    out["Head"] = (-2 + 3 * wave(u, 1, 0.2), 26 * wave(u, 1, 0.1), 3 * wave(u, 1, 0.3))
    for side, s in (("L", 1), ("R", -1)):
        out["Arm_" + side] = (out["Arm_" + side][0] * 0.55 - 6, 0, 9 * s)
        out["Fore_" + side] = (out["Fore_" + side][0] - 24, 0, 0)
    return out


def looking(u, h):
    """Standing: a long look one way, one the other with a hand to the brow, and
    a scratch of the head."""
    still = ease(0, h)
    feet = {"Hips": (0, -0.012 * h, 0), "Feet": [((0.014 * h, 0, 0.02 * h), 0, 14), ((-0.006 * h, 0, -0.01 * h), 0, 14)]}
    left = {**feet, "Spine": (2, 20, 0), "Head": (-6, 44, 0), "Arm_L": (0, 0, 9), "Fore_L": (-20, 0, 0), "Arm_R": (2, 0, -9), "Fore_R": (-24, 0, 0)}
    right = {**feet, "Spine": (4, -24, 0), "Head": (-4, -40, 0), "Arm_L": (0, 0, 9), "Fore_L": (-26, 0, 0), "Arm_R": (-112, 22, -20), "Fore_R": (-122, 0, 0)}
    scratch = {**feet, "Spine": (6, 0, 3), "Head": (12, 4, 10), "Arm_L": (0, 0, 9), "Fore_L": (-30, 0, 0), "Arm_R": (-128, 26, -26), "Fore_R": (-128, 0, 0)}
    still = {**feet, "Spine": (2, 0, 0), "Arm_L": (0, 0, 8), "Fore_L": (-20, 0, 0), "Arm_R": (2, 0, -8), "Fore_R": (-22, 0, 0)}
    out = held([(0, still), (0.10, left), (0.27, left), (0.38, right), (0.58, right), (0.68, scratch), (0.88, scratch), (1, still)], u)
    if 0.68 < u < 0.88:
        out["Fore_R"] = (out["Fore_R"][0] + 7 * wave((u - 0.68) / 0.20, 4), 0, 0)
    return out


def feeling(u, h):
    """Before a wall: a hand laid on it and slid along, an ear to it, a knock."""
    feet = {"Hips": (0, -0.02 * h, 0.03 * h), "Feet": [((0.01 * h, 0, 0.05 * h), 0, 8), ((0, 0, -0.07 * h), 0, 16)]}
    side = 16 * wave(u, 1)
    out = {**feet, "Spine": (12, side * 0.5, 0), "Head": (-4 + 6 * wave(u, 2, 0.1), side * 0.6, 0),
           "Arm_R": (-88 - 10 * wave(u, 2), side - 4, 0), "Fore_R": (-22 + 8 * wave(u, 2), 0, 0),
           "Arm_L": (-72 + 8 * wave(u, 2, 0.3), side + 8, 0), "Fore_L": (-44 - 8 * wave(u, 2, 0.3), 0, 0)}
    if 0.62 < u < 0.82:
        # three knocks
        out["Fore_L"] = (out["Fore_L"][0] - 16 * abs(wave((u - 0.62) / 0.20, 1.5)), 0, 0)
    return out


def crouching(u, h):
    """Down on the heels over the ground, a finger following something on it."""
    trace = wave(u, 2)
    return {"Hips": (0, -0.285 * h, -0.07 * h), "Pelvis": (12, 0, 0),
            "Feet": [((0.03 * h, 0, 0.09 * h), 0, 20), ((-0.03 * h, 0, -0.06 * h), 34, 16)],
            "Spine": (24 + 1.5 * wave(u, 3), -8 + 5 * trace, 0), "Head": (16, 6 * trace, 0),
            "Arm_R": (-46 + 4 * trace, 10 * trace, -4), "Fore_R": (-22, 0, 0),
            "Arm_L": (-50, 0, 8), "Fore_L": (-62, 0, 0)}


def sitting(u, h):
    """Sat down with the knees up, arms over them; the head goes down, and comes
    up again to see whether anything has changed."""
    breath = wave(u, 3)
    down = smooth((u - 0.25) / 0.12) * (1 - smooth((u - 0.68) / 0.12))
    return {"Hips": (0, -0.405 * h, -0.10 * h), "Pelvis": (-14, 0, 0),
            "Feet": [((0.03 * h, 0, 0.21 * h), 0, 10), ((-0.03 * h, 0, 0.17 * h), 0, 14)],
            "Spine": (24 + breath + 9 * down, 0, 0), "Head": (-6 + 34 * down, 16 * wave(u) * (1 - down), 0),
            "Arm_L": (-66 - 4 * down, -14, 0), "Fore_L": (-38, 0, 0),
            "Arm_R": (-62 - 4 * down, 14, 0), "Fore_R": (-44, 0, 0)}


def startled(u, h):
    """Off the ground with the arms up, and down again staring."""
    stand = [((0.014 * h, 0, 0.02 * h), 0, 14), ((-0.006 * h, 0, -0.01 * h), 0, 14)]
    still = {"Hips": (0, -0.012 * h, 0), "Feet": stand, "Arm_L": (0, 0, 8), "Fore_L": (-20, 0, 0), "Arm_R": (2, 0, -8), "Fore_R": (-22, 0, 0)}
    up = {"Hips": (0, 0.10 * h, -0.03 * h), "Feet": [((0.05 * h, 0.13 * h, 0.03 * h), 26, 22), ((-0.05 * h, 0.12 * h, -0.02 * h), 30, 22)],
          "Spine": (-16, 0, 0), "Head": (-12, 0, 0), "Arm_L": (-70, 0, 62), "Fore_L": (-96, 0, 0), "Arm_R": (-76, 0, -62), "Fore_R": (-102, 0, 0)}
    land = {"Hips": (0, -0.075 * h, -0.02 * h), "Feet": [((0.04 * h, 0, 0.05 * h), 0, 18), ((-0.05 * h, 0, -0.07 * h), 0, 22)],
            "Spine": (10, 0, 0), "Head": (-10, 0, 0), "Arm_L": (-44, 0, 34), "Fore_L": (-84, 0, 0), "Arm_R": (-50, 0, -34), "Fore_R": (-88, 0, 0)}
    chest = {"Hips": (0, -0.02 * h, 0), "Feet": land["Feet"], "Spine": (6, 0, 0), "Head": (2, 0, 0),
             "Arm_L": (-8, 0, 12), "Fore_L": (-40, 0, 0), "Arm_R": (-34, 28, 0), "Fore_R": (-112, 0, 0)}
    return held([(0, still), (0.13, up), (0.27, land), (0.44, {**land, "Hips": (0, -0.04 * h, -0.02 * h)}), (0.64, chest), (0.86, chest), (1, still)], u)


def rebuild(path):
    head, pos, skin, clips = read(path)
    head, skin = ankles(head, pos, skin)
    at, hand, soles = joints(pos, skin, clips)
    h = float(pos[:, 1].max() - pos[:, 1].min())
    kind = path.rsplit("/", 1)[-1].split("_")[0]
    monster = kind not in ("npc", "party", "noun")
    if monster:
        # A raised spear is no part of its height.
        h = float(pos[skin[:, 0] == BONES.index("Head")][:, 1].max())

    def put(name, seconds, fps, poses, loops=True):
        n = round(seconds * fps) + (0 if loops else 1)
        frames = []
        for i in range(n):
            pose = poses(i / (n if loops else n - 1))
            if at["Arm_L"][0] < 0:
                pose = mirrored(pose)
            if not len(soles[0]):
                # Under a robe there are no legs to stand on.
                pose = {k: v for k, v in pose.items() if k not in ("Feet", "Hips")}
                # and its arms are half in the cloth
                for limb in ("Arm_L", "Arm_R", "Fore_L", "Fore_R"):
                    pose[limb] = tuple(a * 0.35 for a in pose[limb])
            frames.append(frame(pose, at, hand, soles))
        clips[name] = (n / fps, fps, np.stack(frames))

    stand = {"npc": ease, "noun": ease, "party": guard}.get(kind, looming)
    put("idle", 5.0 if kind in ("npc", "noun") else 3.2, 24, lambda u: stand(u, h))
    # Robes to the ground keep the walk they came with.
    if len(soles[0]):
        put("walk", 1.2, 40, lambda u: stride(u, h))
    put("hit", 0.5, 48, lambda u: flinch(u, h, looming(0, h) if monster else None), loops=False)
    if kind == "noun":
        clips = {name: clips[name] for name in ("idle", "walk", "hit")}
        put("adrift", 1.4, 30, lambda u: adrift(u, h))
        put("look", 9.0, 16, lambda u: looking(u, h))
        put("feel", 6.0, 16, lambda u: feeling(u, h))
        put("crouch", 5.0, 16, lambda u: crouching(u, h))
        put("sit", 9.0, 12, lambda u: sitting(u, h))
        put("startle", 1.5, 40, lambda u: startled(u, h), loops=False)
    elif not monster:
        start = {**GUARD, **BRACE}
        for name, keys in MOVES.items():
            full = [(0.0, start), *keys, (LENGTH, start)]
            if name == "shoot":
                still = {k: v for k, v in start.items() if k != "Weapon"}
                full = [(0.0, still), *keys, (LENGTH, still)]
            put(name, LENGTH, FPS, lambda u: between(full, u * LENGTH), loops=False)
        for name, keys in HERO_MOVES.items() if kind == "party" else ():
            full = [(0.0, start), *keys] + ([] if keys[-1][0] == LENGTH else [(LENGTH, start)])
            put(name, LENGTH, HERO_FPS, lambda u: between(full, u * LENGTH), loops=False)
    out = bytearray(head)
    out += struct.pack("<II", len(BONES), len(clips))
    for name in sorted(clips):
        dur, fps, frames = clips[name]
        out += bytes([len(name)]) + name.encode() + struct.pack("<fII", dur, len(frames), fps)
        out += frames.astype("<f4").tobytes()
    with open(path, "wb") as f:
        f.write(out)
    print(f"{path}: {h:.2f} high, {'a cape' if 'Weapon' in at else 'hand at ' + str(np.round(hand, 2))}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    for model in sys.argv[1:]:
        rebuild(model)
