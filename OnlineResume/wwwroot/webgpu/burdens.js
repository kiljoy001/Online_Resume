// A floor dressed for its burden: what the chronicle says was sealed there
// (history.b floorburden, sent as the scene's `burden` line). Each burden
// tints the floor's stone and leaves its own marks on walls and floors, so a
// gospel that says the Drowned Saint was sealed in the cistern is borne out
// by standing water and votive candles when the party gets there.
//
// burdenDresser(slug, ctx) returns { wallTint, wall(x, y, dir), cell(x, y, c),
// keepTorch(x, y, dir), torchOmen }, or null for no burden (the floor as it
// always was). ctx is the map builder's own kit, in cell units (X and Z are
// scaled by CELL after the mesh is built; heights are metres):
//   addBox, addCylinder, wallBox, isOpen, hb, H, lanterns, CELL,
//   omen(type, id): a new omen instance (omens.js) or null, rig(slot, bone)
// An omen's part positions and moves are world metres, as its bones are.
// torchOmen: the floor's torches go out as the party nears them.
// wallBox(x, y, dir, u0, u1, v0, v1, d0, d1, ...) works on a wall cell's face
// toward the open cell beside it, d running out into the open cell.

import { MAT_STONE, MAT_IRON, MAT_WOOD, MAT_TRIM, MAT_DIRT, MAT_PLASTER, MAT_WATER, MAT_FLAME }
    from "./mesh-writer.js?v=5";

export const BURDEN_SLUGS = ["rust-choir", "pale-brood", "drowned-saint",
    "ash-parliament", "hollow-engine", "unlit-flock"];

// A point on a wall face, in cell units: u along the face, d out into the
// open cell. Mirrors wallBox's frame.
export function facePoint(x, y, dir, u, d) {
    if (dir === 0) return [x + u, y - d];
    if (dir === 1) return [x + 1 + d, y + u];
    if (dir === 2) return [x + u, y + 1 + d];
    return [x - d, y + u];
}

// The air of a burdened floor, over its kind's: the ambient from above
// (sky) and the horizon, how strongly it lights (hemi), and the fog's colour
// and density. A dark game reads mood from its air before its props.
export const BURDEN_AIR = {
    "rust-choir":     { sky: [0.16, 0.08, 0.05], hemi: 0.60, horizon: [0.14, 0.07, 0.04], fog: [0.070, 0.030, 0.015], density: 0.070 },
    "pale-brood":     { sky: [0.16, 0.18, 0.18], hemi: 0.66, horizon: [0.14, 0.16, 0.15], fog: [0.090, 0.100, 0.095], density: 0.085 },
    "drowned-saint":  { sky: [0.05, 0.14, 0.18], hemi: 0.64, horizon: [0.04, 0.12, 0.14], fog: [0.012, 0.045, 0.055], density: 0.090 },
    "ash-parliament": { sky: [0.12, 0.10, 0.09], hemi: 0.58, horizon: [0.10, 0.08, 0.07], fog: [0.060, 0.050, 0.045], density: 0.095 },
    "hollow-engine":  { sky: [0.08, 0.12, 0.18], hemi: 0.62, horizon: [0.06, 0.09, 0.13], fog: [0.020, 0.035, 0.060], density: 0.060 },
    "unlit-flock":    { sky: [0.06, 0.06, 0.09], hemi: 0.56, horizon: [0.04, 0.04, 0.06], fog: [0.008, 0.008, 0.014], density: 0.090 },
};

// The least light there is below ground. Under it the palette's eight levels
// round a wall down to black; so a floor's air that is darker than this is
// raised to it, in its own hue, and the darkest floor is dim and not lost.
// By the stone it falls on: pale blocks need none, dark metal the most. carry
// is how strong the party's own lantern is there.
export const DIMMEST = {
    pale:    { above: 0.07, around: 0.05, far: 0.018, carry: 1.05 },
    cistern: { above: 1.10, around: 0.95, far: 0.050, carry: 7.0 },
    vault:   { above: 0.55, around: 0.46, far: 0.040, carry: 3.4 },
    abyss:   { above: 0.48, around: 0.42, far: 0.040, carry: 2.6 },
    ruin:    { above: 0.34, around: 0.28, far: 0.034, carry: 2.8 },
    pens:    { above: 0.30, around: 0.25, far: 0.034, carry: 2.4 },
};
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export function dimAtLeast(c, least) {
    const l = luma(c);
    if (l >= least) return c;
    // Raised by as much again in each colour would make a deep blue garish:
    // half of what is wanting is grey.
    const k = l > 0 ? (l + (least - l) * 0.5) / l : 1, grey = least - l * k;
    return c.map((v) => v * k + grey);
}

const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// The ground direction a wall face looks out along (into its open cell).
export function faceOut(dir) {
    return [[0, -1], [1, 0], [0, 1], [-1, 0]][dir];
}

// Parts of one kind of omen, drawn rigged: up to 14 parts (bones) an
// instance, a new instance when one is full. Without a free animation slot
// a part is drawn still.
// shared: every part drawn moves with one bone (the first part's).
function omenGroup(k, type, id, per = 14, shared = false) {
    let inst = null, n = 0, tried = false;
    return {
        add(part, draw) {
            if (shared && tried) {
                if (!inst) { draw(); return; }
                k.rig(inst.slot, 0); draw(); k.rig();
                return;
            }
            if (!inst || inst.parts.length >= per) {
                inst = k.omen ? k.omen(type, id + "#" + n++) : null;
                tried = true;
            }
            if (!inst) { draw(); return; }
            const bone = inst.parts.push(part) - 1;
            k.rig(inst.slot, bone);
            draw();
            k.rig();
        },
    };
}

// A face's hollow and two eyes on a head at (cx, cz) cell units, height y
// metres, looking out along `out`: what makes a turned head read as turned.
function face(k, cx, cz, out, y, r, eye, eyeMat, eyeGlow, seed) {
    const [ox, oz] = out;
    // r is the head's widest radius: the hollow sits just inside it, the
    // eyes just proud of it, so neither is buried in the head
    const fx = cx + ox * r * 0.9, fz = cz + oz * r * 0.9;
    const side = (w, d) => (ox !== 0 ? [d, w] : [w, d]);
    const [hw, hd] = side(r * 1.1, r * 0.5);
    k.addBox(fx, y - 0.02, fz, hw, 0.14, hd, [0.012, 0.012, 0.014], MAT_PLASTER, 0, 0.5, seed);
    // eyes big enough to catch across a room
    for (const s of [-1, 1]) {
        const ex = fx + ox * r * 0.16 + (ox === 0 ? s * r * 0.42 : 0);
        const ez = fz + oz * r * 0.16 + (oz === 0 ? s * r * 0.42 : 0);
        const [w, d] = side(r * 0.5, r * 0.12);
        k.addBox(ex, y + 0.01, ez, w, 0.06, d, eye, eyeMat, eyeGlow, 1.0, seed);
    }
}

export function burdenDresser(slug, ctx) {
    const make = LOOKS[slug];
    return make ? make(ctx) : null;
}

const LOOKS = {
    // The Rust Choir: iron that sang. Organ pipes stand against the walls,
    // rust bleeds down the stone, and a fallen bell lies in the rooms.
    "rust-choir": (k) => {
        const rust = [0.50, 0.22, 0.10], deep = [0.26, 0.10, 0.05];
        const hums = omenGroup(k, "hum", "pipes");
        return {
            wallTint: [1.05, 0.80, 0.68],
            torchColour: [1.0, 0.42, 0.14],
            wall(x, y, dir) {
                const h = k.hb(x * 11 + dir, y * 7 + 3);
                if (h % 5 === 0) {
                    // The choir still hums: a dull heat in the pipes, and
                    // stand near and they sing, though no one struck them.
                    const [gx, gz] = facePoint(x, y, dir, 0.5, 0.2);
                    hums.add({ pos: [gx * k.CELL, gz * k.CELL], lantern: k.lanterns.length }, () => {});
                    k.lanterns.push([gx, 1.2, gz, 1.0, 0.38, 0.12, 1.3]);
                    const n = 3 + (h >> 3) % 3;
                    for (let i = 0; i < n; i++) {
                        const [px, pz] = facePoint(x, y, dir, 0.20 + i * (0.60 / (n - 1)), 0.08);
                        const top = 1.6 + ((h >> (i + 1)) % 5) * 0.28 + (i === (n >> 1) ? 0.4 : 0);
                        k.addCylinder(px, 0.25, top, pz, 0.048, 0.042, 8, i % 2 ? rust : shade(rust, 0.8), MAT_IRON, h / 255);
                        // the pipe's mouth: a dark lip a hand below the top
                        k.addCylinder(px, top - 0.32, top - 0.22, pz, 0.056, 0.056, 8, deep, MAT_IRON, h / 255);
                        k.addBox(px, top - 0.27, pz, 0.05, 0.06, 0.05, [1.0, 0.45, 0.15], MAT_FLAME, 1.2, 1.0, h / 255);
                    }
                    k.wallBox(x, y, dir, 0.14, 0.86, 0.12, 0.26, 0, 0.10, deep, MAT_IRON, 0, 0.8, h / 255);
                } else if (h % 7 === 3) {
                    // a bell fallen from the choir loft, against the wall
                    const [cx, cz] = facePoint(x, y, dir, 0.5, 0.2);
                    k.addCylinder(cx, 0, 0.55, cz, 0.17, 0.09, 10, rust, MAT_IRON, h / 255);
                    k.addCylinder(cx, 0, 0.06, cz, 0.19, 0.19, 10, deep, MAT_IRON, h / 255);
                } else if (h % 3 === 1) {
                    for (const u of [0.31 + (h % 7) * 0.03, 0.62 + (h % 5) * 0.03]) {
                        const len = 0.7 + (h % 9) * 0.12;
                        k.wallBox(x, y, dir, u, u + 0.035, k.H - 0.2 - len, k.H - 0.2, 0, 0.004, deep, MAT_STONE, 0, 0.9, h / 255);
                    }
                }
            },
            cell() {},
            keepTorch: () => true,
        };
    },

    // The Pale Brood: something laid here. Pale eggs cluster where wall
    // meets floor, threads hang from the ceiling, and the clutches glow.
    "pale-brood": (k) => {
        const pale = [0.80, 0.82, 0.74], vein = [0.55, 0.85, 0.80];
        // "A litter of things that knew the stairs": pale young huddled on
        // the floor, that run for a crack in the wall when the party
        // comes, and are gone.
        let litters = 0;
        const litter = (x, y, h) => {
            litters++;
            const run = omenGroup(k, "scurry", x + "," + y);
            let wall = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => !k.isOpen(x + dx, y + dy));
            if (!wall) wall = [[1, 0], [-1, 0], [0, 1], [0, -1]][h % 4];
            const n = 3 + h % 3;
            for (let i = 0; i < n; i++) {
                const bx = x + 0.3 + ((h >> i) % 5) * 0.1, bz = y + 0.3 + ((h >> (i + 2)) % 5) * 0.1;
                // to the wall's foot, from wherever it huddled
                const tx = x + 0.5 + wall[0] * 0.48, tz = y + 0.5 + wall[1] * 0.48;
                run.add({ pos: [bx * k.CELL, bz * k.CELL], move: [(tx - bx) * k.CELL, (tz - bz) * k.CELL] }, () => {
                    // a body the size of a cat's, too smooth, pale as the eggs
                    bulb(k, bx, 0, 0.30, bz, 0.035, 0.06, 0.02, 8, i % 2 ? pale : shade(pale, 0.85), MAT_PLASTER, h / 255);
                    // a tail, and two dark eyes on the head end
                    k.addBox(bx - wall[0] * 0.07, 0.04, bz - wall[1] * 0.07, wall[0] ? 0.09 : 0.014, 0.018, wall[1] ? 0.09 : 0.014, pale, MAT_PLASTER, 0, 0.8, h / 255);
                    k.addBox(bx + wall[0] * 0.05, 0.21, bz + wall[1] * 0.05, wall[0] ? 0.01 : 0.05, 0.022, wall[1] ? 0.01 : 0.05, [0.02, 0.02, 0.02], MAT_PLASTER, 0, 0.6, h / 255);
                });
            }
        };
        return {
            wallTint: [0.92, 0.95, 1.0],
            torchColour: [0.80, 0.95, 0.85],
            wall(x, y, dir) {
                const h = k.hb(x * 3 + dir * 5, y * 17 + 1);
                if (h % 4 !== 0) return;
                const n = 3 + h % 4;
                for (let i = 0; i < n; i++) {
                    const u = 0.15 + ((h >> i) % 7) * 0.1, d = 0.05 + ((h >> (i + 2)) % 3) * 0.06;
                    const [ex, ez] = facePoint(x, y, dir, u, d);
                    const tall = 0.30 + ((h >> (i + 1)) % 3) * 0.08;
                    bulb(k, ex, 0, tall, ez, 0.04, 0.085, 0.025, 8, i % 3 ? pale : vein, MAT_PLASTER, h / 255);
                }
                if (h % 8 === 0) {
                    const [lx, lz] = facePoint(x, y, dir, 0.5, 0.15);
                    k.lanterns.push([lx, 0.35, lz, vein[0], vein[1], vein[2], 1.1]);
                }
            },
            cell(x, y, c) {
                const h = k.hb(x * 19 + 4, y * 3 + 9);
                if (c === '.' && litters < 3 && h % 11 === 5) litter(x, y, h);
                if (c !== '.' || h % 3 !== 0) return;
                for (let i = 0; i < 2 + h % 3; i++) {
                    const tx = x + 0.2 + ((h >> i) % 7) * 0.1, tz = y + 0.2 + ((h >> (i + 3)) % 7) * 0.1;
                    const len = 0.5 + ((h >> (i + 1)) % 5) * 0.2;
                    k.addCylinder(tx, k.H - len, k.H, tz, 0.006, 0.010, 4, pale, MAT_PLASTER, h / 255);
                }
            },
            keepTorch: () => true,
        };
    },

    // The Drowned Saint: the floor never dried. Water stands in the
    // rooms, votive candles burn on ledges, and in a few rooms the Saint
    // herself stands, hooded and haloed, up to her ankles in it.
    "drowned-saint": (k) => {
        const ledge = [0.30, 0.36, 0.38], wax = [0.90, 0.86, 0.70], saint = [0.32, 0.42, 0.40];
        const heads = omenGroup(k, "follow", "saints");
        // one bone moves all the water: an instance of one part, reused
        const water = omenGroup(k, "rise", "water", 1, true);
        return {
            wallTint: [0.80, 0.92, 1.0],
            torchColour: [0.55, 0.85, 1.0],
            wall(x, y, dir) {
                const h = k.hb(x * 7 + dir * 2, y * 5 + 11);
                if (h % 9 === 4) {
                    // the Saint, hooded and haloed, standing at the wall
                    const [sx, sz] = facePoint(x, y, dir, 0.5, 0.16);
                    k.addCylinder(sx, 0, 1.25, sz, 0.11, 0.06, 9, saint, MAT_STONE, h / 255);	// robe
                    // Her hooded head is turned toward the party whenever
                    // they look back at her; no one sees it turn.
                    const out = faceOut(dir);
                    heads.add({ pos: [sx * k.CELL, sz * k.CELL], y: 1.4, face: Math.atan2(out[1], out[0]) }, () => {
                        bulb(k, sx, 1.18, 1.62, sz, 0.05, 0.07, 0.03, 9, saint, MAT_STONE, h / 255);	// hooded head
                        face(k, sx, sz, out, 1.42, 0.07, [0.75, 0.95, 1.0], MAT_IRON, 3.6, h / 255);
                        k.addCylinder(sx, 1.66, 1.68, sz, 0.10, 0.10, 12, [0.95, 0.78, 0.35], MAT_IRON, h / 255);	// halo
                    });
                    k.lanterns.push([sx, 1.7, sz, 0.95, 0.80, 0.45, 1.6]);
                    return;
                }
                if (h % 5 !== 0) return;
                k.wallBox(x, y, dir, 0.30, 0.70, 1.02, 1.08, 0, 0.13, ledge, MAT_TRIM, 0, 0.9, h / 255);
                for (let i = 0; i < 3; i++) {
                    const [cx, cz] = facePoint(x, y, dir, 0.38 + i * 0.12, 0.07);
                    const top = 1.14 + (i % 2) * 0.05;
                    k.addCylinder(cx, 1.08, top, cz, 0.012, 0.012, 5, wax, MAT_PLASTER, h / 255);
                    k.addBox(cx, top + 0.025, cz, 0.008, 0.05, 0.008, [1.0, 0.75, 0.35], MAT_FLAME, 2.0, 1.0, h / 255);
                }
                const [lx, lz] = facePoint(x, y, dir, 0.5, 0.2);
                k.lanterns.push([lx, 1.25, lz, 1.0, 0.74, 0.40, 1.4]);
            },
            cell(x, y, c) {
                const h = k.hb(x * 23 + 6, y * 11 + 5);
                const around = openAround(k, x, y);
                // "Well water standing an inch too high": and higher the
                // longer the party stays.
                if (c === '.' && (around === 4 || h % 4 === 0))
                    water.add({ pos: [0, 0] }, () =>
                        k.addBox(x + 0.5, 0.025, y + 0.5, 1.0, 0.01, 1.0, [0.10, 0.20, 0.24], MAT_WATER, 0.05, 1.0, h / 255));
            },
            keepTorch: () => true,
        };
    },

    // The Ash Parliament: a council that burned. Soot blackens the stone,
    // ash lies drifted along the walls with embers still in it, and the
    // rooms keep the stone benches where it sat.
    "ash-parliament": (k) => {
        const ash = [0.42, 0.40, 0.38], bench = [0.30, 0.28, 0.27], ember = [1.0, 0.36, 0.10];
        const sat = [0.17, 0.16, 0.15];
        const members = omenGroup(k, "follow", "members");
        return {
            wallTint: [0.62, 0.58, 0.56],
            torchColour: [1.0, 0.30, 0.08],
            wall(x, y, dir) {
                const h = k.hb(x * 13 + dir, y * 3 + 7);
                if (h % 2 === 0)
                    k.wallBox(x, y, dir, 0, 1, 0, 0.06 + (h % 4) * 0.025, 0, 0.18 + (h % 3) * 0.06, ash, MAT_DIRT, 0, 0.8, h / 255);
                if (h % 5 === 2) {
                    // a bench of the council, along the wall
                    for (const [u0, u1, v0, v1, d0, d1] of [[0.12, 0.88, 0.36, 0.44, 0.04, 0.26],
                        [0.14, 0.22, 0, 0.36, 0.06, 0.24], [0.78, 0.86, 0, 0.36, 0.06, 0.24]])
                        k.wallBox(x, y, dir, u0, u1, v0, v1, d0, d1, bench, MAT_STONE, 0, 0.85, h / 255);
                    // "The burned dead voting in dreams": they still sit
                    // the bench, ash in the shape of members, embers for
                    // eyes, and they watch the party when it is not
                    // watching them.
                    const out = faceOut(dir);
                    // a banked ember under the bench, enough to see them by
                    const [gx, gz] = facePoint(x, y, dir, 0.5, 0.3);
                    k.lanterns.push([gx, 0.25, gz, 1.0, 0.28, 0.08, 0.9]);
                    for (const u of h % 3 === 0 ? [0.32, 0.68] : [0.5]) {
                        const [fx, fz] = facePoint(x, y, dir, u, 0.13);
                        k.addCylinder(fx, 0.44, 0.92, fz, 0.07, 0.045, 8, sat, MAT_DIRT, h / 255);	// a hunched body
                        k.wallBox(x, y, dir, u - 0.07, u + 0.07, 0.44, 0.52, 0.10, 0.30, sat, MAT_DIRT, 0, 0.8, h / 255);	// lap
                        members.add({ pos: [fx * k.CELL, fz * k.CELL], y: 1.02, face: Math.atan2(out[1], out[0]) }, () => {
                            bulb(k, fx, 0.90, 1.14, fz, 0.035, 0.05, 0.025, 8, sat, MAT_DIRT, h / 255);
                            face(k, fx, fz, out, 1.03, 0.05, ember, MAT_IRON, 3.6, h / 255);
                        });
                    }
                }
                if (h % 6 === 0) {
                    const [ex, ez] = facePoint(x, y, dir, 0.2 + (h % 6) * 0.1, 0.1);
                    k.addBox(ex, 0.11, ez, 0.025, 0.02, 0.025, ember, MAT_FLAME, 1.8, 1.0, h / 255);
                    if (h % 12 === 0) k.lanterns.push([ex, 0.3, ez, 1.0, 0.30, 0.08, 1.2]);
                }
            },
            cell(x, y, c) {
                // ash on the floor, with an ember in it here and there
                const h = k.hb(x * 29 + 8, y * 7 + 1);
                if (c !== '.' || h % 3 !== 0) return;
                const ax = x + 0.3 + (h % 5) * 0.1, az = y + 0.3 + ((h >> 3) % 5) * 0.1;
                k.addBox(ax, 0.012, az, 0.3, 0.024, 0.22, ash, MAT_DIRT, 0, 0.8, h / 255);
                if (h % 2 === 0) k.addBox(ax, 0.03, az, 0.02, 0.015, 0.02, ember, MAT_FLAME, 1.6, 1.0, h / 255);
            },
            keepTorch: () => true,
        };
    },

    // The Hollow Engine: a machine with nothing in it. Brass conduits run
    // along the walls with a cold light in their seams, pistons climb into
    // the ceiling, and great flat gears turn overhead in the rooms.
    "hollow-engine": (k) => {
        const brass = [0.62, 0.46, 0.22], dark = [0.22, 0.18, 0.14], seam = [0.40, 0.85, 1.0];
        const gears = omenGroup(k, "turn", "gears");
        return {
            wallTint: [0.90, 0.86, 0.78],
            torchColour: [0.70, 0.85, 1.0],
            wall(x, y, dir) {
                const h = k.hb(x * 17 + dir * 3, y * 19 + 2);
                k.wallBox(x, y, dir, 0, 1, 2.20, 2.32, 0, 0.09, brass, MAT_IRON, 0, 0.9, h / 255);
                k.wallBox(x, y, dir, 0, 1, 2.25, 2.27, 0.09, 0.095, seam, MAT_IRON, 1.2, 1.0, h / 255);
                if (h % 4 === 0) {
                    const [px, pz] = facePoint(x, y, dir, 0.5, 0.1);
                    k.addCylinder(px, 0.3, k.H, pz, 0.05, 0.05, 8, dark, MAT_IRON, h / 255);
                    for (const ry of [0.55, 1.3, 2.0])
                        k.addCylinder(px, ry, ry + 0.06, pz, 0.07, 0.07, 8, brass, MAT_IRON, h / 255);
                    k.lanterns.push([px, 2.0, pz, 0.40, 0.85, 1.0, 1.2]);
                }
            },
            cell(x, y, c) {
                const h = k.hb(x * 31 + 2, y * 23 + 4);
                if (c !== '.' || openAround(k, x, y) !== 4 || h % 4 !== 0) return;
                const gx = x + 0.5, gz = y + 0.5, r = 0.32, top = k.H - 0.12;
                // "A dead machine turning once, underground": come near
                // and every gear on the floor turns a tooth, together.
                gears.add({ pos: [gx * k.CELL, gz * k.CELL], y: top }, () => {
                    k.addCylinder(gx, top - 0.06, top, gz, r, r, 16, brass, MAT_IRON, h / 255);
                    k.addCylinder(gx, top - 0.09, top + 0.02, gz, 0.06, 0.06, 8, dark, MAT_IRON, h / 255);
                    // a spoke, so the turn shows
                    k.addBox(gx + r * 0.5, top - 0.07, gz, r, 0.02, 0.05, dark, MAT_IRON, 0, 0.9, h / 255);
                    for (let i = 0; i < 12; i++) {
                        const a = (i / 12) * Math.PI * 2;
                        k.addCylinder(gx + Math.cos(a) * (r + 0.03), top - 0.06, top, gz + Math.sin(a) * (r + 0.03),
                            0.025, 0.025, 4, brass, MAT_IRON, h / 255);
                    }
                });
            },
            keepTorch: () => true,
        };
    },

    // The Unlit Flock: they keep it dark. Most torches are cold brackets,
    // perches run high along the walls with dark shapes roosting on them,
    // eyes catching what light there is, and feathers lie on the floor.
    "unlit-flock": (k) => {
        const perch = [0.22, 0.15, 0.10], bird = [0.05, 0.05, 0.07], eye = [1.0, 0.92, 0.55], feather = [0.08, 0.08, 0.10];
        // "Shadows arriving before their casters": a man's shadow on the
        // wall, and no man. Seen, it walks on along the wall, and is gone.
        let shadows = 0;
        // the wall goes on past this face for the shadow to walk along
        const runsOn = (x, y, dir) => {
            const [nx, ny] = dir === 0 || dir === 2 ? [x + 1, y] : [x, y + 1];
            const [ox, oy] = faceOut(dir);
            return !k.isOpen(nx, ny) && k.isOpen(nx + ox, ny + oy) && k.isOpen(x + ox, y + oy);
        };
        const shadow = (x, y, dir) => {
            shadows++;
            const [bx, bz] = facePoint(x, y, dir, 0.5, 0.01);
            const [ax, az] = facePoint(x, y, dir, 1.5, 0.01);
            const walk = omenGroup(k, "shadow", x + "," + y + "," + dir);
            const dark = [0.004, 0.004, 0.006];
            walk.add({ pos: [bx * k.CELL, bz * k.CELL], move: [(ax - bx) * k.CELL, (az - bz) * k.CELL] }, () => {
                for (const [u0, u1, v0, v1] of [[0.44, 0.49, 0.05, 0.85], [0.51, 0.56, 0.05, 0.85],	// legs
                    [0.42, 0.58, 0.82, 1.45], [0.38, 0.42, 0.90, 1.38], [0.58, 0.62, 0.92, 1.40],	// body, arms
                    [0.465, 0.535, 1.45, 1.52], [0.455, 0.545, 1.52, 1.70]])	// neck, head
                    k.wallBox(x, y, dir, u0, u1, v0, v1, 0.004, 0.008, dark, MAT_PLASTER, 0, 0.3, h0(x, y));
            });
        };
        const h0 = (x, y) => k.hb(x, y) / 255;
        return {
            wallTint: [0.66, 0.66, 0.74],
            wall(x, y, dir) {
                const h = k.hb(x * 5 + dir * 7, y * 29 + 6);
                if (shadows < 2 && h % 17 === 9 && runsOn(x, y, dir)) shadow(x, y, dir);
                if (h % 3 !== 0) return;
                k.wallBox(x, y, dir, 0.12, 0.88, 2.30, 2.36, 0.04, 0.20, perch, MAT_WOOD, 0, 0.8, h / 255);
                const n = 1 + h % 3;
                for (let i = 0; i < n; i++) {
                    const u = 0.22 + ((h >> i) % 6) * 0.11;
                    k.wallBox(x, y, dir, u - 0.06, u + 0.06, 2.36, 2.60, 0.06, 0.19, bird, MAT_WOOD, 0, 0.6, h / 255);
                    k.wallBox(x, y, dir, u - 0.035, u + 0.035, 2.60, 2.70, 0.10, 0.18, bird, MAT_WOOD, 0, 0.6, h / 255);
                    k.wallBox(x, y, dir, u - 0.028, u - 0.010, 2.635, 2.655, 0.18, 0.185, eye, MAT_IRON, 2.4, 1.0, h / 255);
                    k.wallBox(x, y, dir, u + 0.010, u + 0.028, 2.635, 2.655, 0.18, 0.185, eye, MAT_IRON, 2.4, 1.0, h / 255);
                }
            },
            cell(x, y, c) {
                const h = k.hb(x * 37 + 3, y * 17 + 8);
                if (c !== '.' || h % 2 !== 0) return;
                for (let i = 0; i < 2 + h % 4; i++) {
                    const fx = x + 0.15 + ((h >> i) % 8) * 0.1, fz = y + 0.15 + ((h >> (i + 2)) % 8) * 0.1;
                    const along = (h >> i) & 1;
                    k.addBox(fx, 0.006, fz, along ? 0.06 : 0.015, 0.004, along ? 0.015 : 0.06, feather, MAT_DIRT, 0, 0.7, h / 255);
                }
            },
            // One torch in four still burns, and goes out as the party
            // comes near it: "lamps going out in order, down the stair".
            keepTorch: (x, y, dir) => (k.hb(x * 41 + dir * 13 + 5, y * 59 + 3) >> 4) % 4 === 0,
            torchOmen: true,
        };
    },
};

function openAround(k, x, y) {
    return (k.isOpen(x + 1, y) ? 1 : 0) + (k.isOpen(x - 1, y) ? 1 : 0)
        + (k.isOpen(x, y + 1) ? 1 : 0) + (k.isOpen(x, y - 1) ? 1 : 0);
}

// A bulb (an egg, a hooded head): wide in the middle, in any material. The
// writer's addCanopy is foliage, and would sway.
function bulb(k, cx, y0, y1, cz, rBot, rMid, rTop, segs, col, mat, seed) {
    const ym = y0 + (y1 - y0) * 0.42;
    k.addCylinder(cx, y0, ym, cz, rBot, rMid, segs, shade(col, 0.8), mat, seed);
    k.addCylinder(cx, ym, y1, cz, rMid, rTop, segs, col, mat, seed);
}
