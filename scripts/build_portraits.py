#!/usr/bin/env python3
"""Cut the classes' faces out of their concept art for the game's 2D screens.

    build_portraits.py CONCEPT_DIR OUT.bin

OUT.bin is read by appl/lib/icons.b in dungeon_crawler: for each calling, in
the order below, and each size: 64 palette colours of 3 bytes, then a byte a
pixel.  After them, in PEOPLE's order, one face each of the people who talk, 96 on
a side, as far as their art has been painted.  The crops leave out the
corners the painter signed or marked.
"""
import sys
from PIL import Image

SIZES = (32, 48, 64)
CROPS = {  # of a picture 400 wide
    "warden": (85, 5, 345, 265),
    "wayfarer": (95, 5, 355, 265),
    "arcwright": (100, 0, 360, 260),
    "cantor": (70, 0, 340, 270),
    "mender": (70, 5, 340, 275),
}

FACE = 96
PEOPLE = {
    "smith": (40, 5, 330, 295),
    "goods": (70, 5, 365, 300),
    "relief": (45, 5, 335, 295),
    "camp": (95, 15, 390, 310),
    "inn": (45, 5, 345, 305),
    "guard": (60, 10, 350, 300),
    "keeper": (40, 10, 330, 300),
    "merchant": (70, 10, 360, 300),
    "villager": (45, 5, 335, 295),
    "lamplighter": (75, 5, 335, 265),
    "carrier": (95, 5, 365, 275),
    "watch": (65, 10, 345, 290),
    "mason": (80, 0, 350, 270),
    "shrouds": (80, 5, 350, 275),
    "clerk": (80, 10, 350, 280),
    "pub": (85, 10, 355, 280),
    "hunter": (55, 5, 345, 295),
    "delver": (80, 10, 350, 280),
    "gambler": (65, 5, 345, 285),
    "singer": (60, 10, 370, 320),
    "scribe": (65, 10, 335, 280),
    "stairwarden": (75, 10, 345, 280),
    "cisterngirl": (65, 5, 345, 285),
    "ashpilgrim": (75, 10, 345, 280),
    "stranger": (60, 5, 325, 270),
}


def main(src, out):
    data = bytearray()

    def add(face, size):
        small = face.resize((size, size), Image.Resampling.LANCZOS)
        pal = small.quantize(64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        colours = bytes(pal.getpalette()[:192])
        data.extend(colours + bytes(192 - len(colours)) + pal.tobytes())

    def crop(name, box):
        art = Image.open(f"{src}/portrait_{name}_concept.png").convert("RGB")
        k = art.width / 400
        return art.crop([round(v * k) for v in box])

    for name, box in CROPS.items():
        face = crop(name, box)
        for size in SIZES:
            add(face, size)
    for name, box in PEOPLE.items():
        try:
            add(crop(name, box), FACE)
        except FileNotFoundError:
            print(f"no art yet for {name}; it and those after it are left out", file=sys.stderr)
            break
    with open(out, "wb") as f:
        f.write(data)


if __name__ == "__main__":
    main(*sys.argv[1:3])
