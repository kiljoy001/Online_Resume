#!/usr/bin/env python3
"""Put baked textures on creature_atlas.png, the one sheet the game draws from.

  python3 scripts/make_creature_atlas.py NAME ...

A tile is 1024 square, four to a row; a model's UVs are made for its tile
(glb_to_game.py --tile), so a name keeps its place here.  The
other tiles are left as they are: the first eight on the sheet are newer
than the NAME_tex.png beside it.
"""
import os
import sys

from PIL import Image

ORDER = ["rat", "hound", "crow", "moth",
         "eel", "pilgrim", "sentinel", "warden",
         "npc_guard", "npc_merchant", "npc_townsfolk", "npc_townsfolk_b",
         "npc_townsfolk_c", "npc_keeper", "party_warden", "party_wayfarer",
         "party_arcwright", "party_cantor", "party_mender",
         "prop_notice_board"]
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../OnlineResume/wwwroot/webgpu/models")
T = 1024

out = os.path.join(D, "creature_atlas.png")
atlas = Image.open(out).convert("RGB")
if atlas.size != (4 * T, 5 * T):
    raise SystemExit(f"{out} is {atlas.size}, not four tiles by five")
if len(sys.argv) < 2:
    raise SystemExit(__doc__)
for name in sys.argv[1:]:
    tile = Image.open(os.path.join(D, name + "_tex.png")).convert("RGB")
    i = ORDER.index(name)
    atlas.paste(tile.resize((T, T), Image.Resampling.LANCZOS) if tile.size != (T, T) else tile,
                (i % 4 * T, i // 4 * T))
    print(name, "tile", i)
atlas.save(out, optimize=True)
print("saved", out, os.path.getsize(out))
