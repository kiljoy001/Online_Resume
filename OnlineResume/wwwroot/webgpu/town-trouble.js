// The town's trouble, as the chronicle gives it (history.b problemslug, sent
// as the town scene's `town` line): each run's town has one, and the town is
// dressed for it, so that what the town line says ("the well water tastes of
// ash") is there to see when the party walks out into the square.
//
// troubleDresser(slug, ctx) returns { build(), lampTint(lantern index) } or
// null. ctx is the map builder's kit, in cell units like burdens.js:
//   addBox, addCylinder, wallBox, isOpen, isWall, at, hb, H, lanterns, CELL,
//   omen(type, id), rig(slot, bone), vertices, VERTEX_FLOATS
// (In the town MAT_DIRT is the grass between the cobbles: nothing here uses it.)
// Threshold's map is the game's own (data/town.tab); the places used here are
// checked against it, and a place that is not as expected is left alone.

import { MAT_STONE, MAT_IRON, MAT_WOOD, MAT_PLASTER, MAT_WATER, MAT_WINDOW }
    from "./mesh-writer.js?v=5";

export const TOWN_TROUBLES = ["ash-well", "wolves", "burned-barn", "flood", "blue-lamps", "sealed-voice"];

// Where each trouble shows, for a town given no places (Threshold's
// hand-made map, data/town.tab); a generated town gives its own (k.places,
// from the scene's place lines).
export const TOWN_PLACES = {
    well: [5, 6],	// the square's north-west corner
    gate: [7, 1],	// the gate in the north wall
    barn: [[11, 2], [12, 2], [11, 3], [12, 3]],	// the north-east block
    lowRows: [12, 13],	// the low street by the way in
    hatch: [7, 7],	// the middle of the square
};

export const BLUE_LAMP = [0.35, 0.62, 1.0];

export function troubleDresser(slug, ctx) {
    const make = TROUBLES[slug];
    return make ? make({ ...ctx, where: placesFor(ctx) }) : null;
}

// The places a trouble uses, in cells: from the town's own, else Threshold's.
export function placesFor(k) {
    const p = k.places || {};
    const gw = k.gw || 15, gh = k.gh || 15;
    const where = {
        well: p.well ? [p.well[0], p.well[1]] : TOWN_PLACES.well,
        gate: p.gate ? [p.gate[0], p.gate[1]] : TOWN_PLACES.gate,
        barn: TOWN_PLACES.barn,
        lowRows: p.lowstreet ? [p.lowstreet[1] - 1, p.lowstreet[1]] : TOWN_PLACES.lowRows,
        hatch: p.hatch ? [p.hatch[0], p.hatch[1]] : TOWN_PLACES.hatch,
        cols: [1, gw - 2],
    };
    if (p.barn) {
        where.barn = [];
        for (let y = p.barn[1]; y <= p.barn[3]; y++)
            for (let x = p.barn[0]; x <= p.barn[2]; x++) where.barn.push([x, y]);
    }
    where.rows = [1, gh - 2];
    return where;
}

const none = () => 1;

const TROUBLES = {
    // "The well water tastes of ash": the well in the square's corner holds
    // grey water, and ash lies drifted against the walls and falls still.
    "ash-well": (k) => ({
        build() {
            const [wx, wy] = k.where.well;
            if (!k.isOpen(wx, wy)) return;
            const own = k.at(wx, wy) === "O";	// the town's own well, drawn with the town
            const cx = wx + (own ? 0.5 : 0.36), cz = wy + (own ? 0.5 : 0.36), seed = 0.3;
            if (own) {
                k.addBox(cx, 0.655, cz, 0.38, 0.012, 0.38, [0.30, 0.30, 0.29], MAT_WATER, 0.02, 1.0, seed);	// grey water
                k.addBox(cx + 0.29, 0.55, cz, 0.012, 0.18, 0.26, [0.62, 0.56, 0.42], MAT_PLASTER, 0, 0.9, seed);
                for (let i = 0; i < 3; i++)
                    k.addBox(cx + 0.298, 0.60 - i * 0.05, cz, 0.004, 0.012, 0.18 - i * 0.03, [0.1, 0.08, 0.07], MAT_PLASTER, 0, 0.8, seed);
            } else {
            k.addCylinder(cx, 0, 0.75, cz, 0.24, 0.24, 14, [0.46, 0.44, 0.40], MAT_STONE, seed);
            k.addCylinder(cx, 0.70, 0.76, cz, 0.26, 0.26, 14, [0.36, 0.34, 0.31], MAT_STONE, seed);
            k.addBox(cx, 0.66, cz, 0.36, 0.01, 0.36, [0.30, 0.30, 0.29], MAT_WATER, 0.02, 1.0, seed);	// grey water
            for (const dx of [-0.22, 0.22])
                k.addBox(cx + dx, 1.25, cz, 0.04, 1.0, 0.04, [0.30, 0.20, 0.10], MAT_WOOD, 0, 0.9, seed);
            k.addBox(cx, 1.75, cz, 0.50, 0.05, 0.05, [0.30, 0.20, 0.10], MAT_WOOD, 0, 0.9, seed);
            k.addBox(cx, 1.35, cz, 0.06, 0.12, 0.06, [0.25, 0.24, 0.22], MAT_IRON, 0, 0.9, seed);	// the bucket
            // a board on the well: BOIL ALL WATER, in a careful hand
            k.addBox(cx + 0.27, 0.55, cz, 0.012, 0.18, 0.26, [0.62, 0.56, 0.42], MAT_PLASTER, 0, 0.9, seed);
            for (let i = 0; i < 3; i++)
                k.addBox(cx + 0.278, 0.60 - i * 0.05, cz, 0.004, 0.012, 0.18 - i * 0.03, [0.1, 0.08, 0.07], MAT_PLASTER, 0, 0.8, seed);
            }
            // ash drifted at the foot of every wall in the square and the streets
            for (let y = k.where.rows[0]; y <= k.where.rows[1]; y++)
                for (let x = k.where.cols[0]; x <= k.where.cols[1]; x++) {
                    if (!k.isOpen(x, y)) continue;
                    const h = k.hb(x * 7 + 1, y * 13 + 2);
                    for (const [dx, dy, d] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]])
                        if (k.isWall(x + dx, y + dy) && h % 3 !== 2)
                            k.wallBox(x + dx, y + dy, faceTo(d), 0, 1, 0, 0.04 + (h % 3) * 0.02, 0, 0.12 + (h % 4) * 0.04,
                                [0.52, 0.51, 0.49], MAT_STONE, 0, 1.0, h / 255);
                }
        },
        lampTint: none,
        motes: "ash",
    }),

    // "Wolves den above the north road": the gate is barricaded with stakes,
    // pelts are nailed up beside it, its door is clawed, and near it the
    // wolves are heard.
    wolves: (k) => ({
        build() {
            const [gx, gy] = k.where.gate;
            if (k.at(gx, gy) !== "G") return;
            const wood = [0.36, 0.24, 0.12], pelt = [0.34, 0.30, 0.26];
            // stakes, sharpened, leaning out toward the gate, on either side of the way through
            // (two cells out where the street is open there, else in the gate's own yard)
            for (const side of [-1, 1]) {
                const sx = k.isOpen(gx + side * 2, gy + 1) ? gx + side * 2 : gx + side;
                if (!k.isOpen(sx, gy + 1)) continue;
                for (let i = 0; i < 5; i++) {
                    const px = sx + 0.15 + i * 0.17, pz = gy + 1.25;
                    k.addCylinder(px, 0, 1.2 + (i % 2) * 0.2, pz, 0.03, 0.006, 5, wood, MAT_WOOD, i / 5);
                }
                k.addBox(sx + 0.5, 0.5, gy + 1.25, 0.9, 0.06, 0.05, wood, MAT_WOOD, 0, 0.9, 0.2);
            }
            // pelts nailed to the wall beside the gate, faced into the town
            // (on the gatehouse beside it, or, where the yard is open, the town wall behind)
            for (const px of [gx - 1, gx + 1]) {
                const py = k.isWall(px, gy) ? gy : k.isWall(px, gy - 1) && k.isOpen(px, gy) ? gy - 1 : -1;
                if (py < 0) continue;
                for (const [u0, u1, v0, v1] of [[0.25, 0.48, 1.3, 2.0], [0.55, 0.78, 1.1, 1.85]]) {
                    k.wallBox(px, py, 2, u0, u1, v0, v1, 0, 0.02, pelt, MAT_PLASTER, 0, 1.0, u0);
                    k.wallBox(px, py, 2, (u0 + u1) / 2 - 0.02, (u0 + u1) / 2 + 0.02, v0 - 0.25, v0, 0, 0.02, pelt, MAT_PLASTER, 0, 1.0, u0);	// the tail
                }
            }
            // claw marks down the gate's door
            for (let i = 0; i < 4; i++)
                k.wallBox(gx, gy, 2, 0.40 + i * 0.05, 0.41 + i * 0.05, 0.3, 1.1 + (i % 2) * 0.2, 0.12, 0.125,
                    [0.85, 0.80, 0.70], MAT_WOOD, 0, 0.9, 0.5);
            const howl = k.omen && k.omen("call", "wolves");
            if (howl) {
                howl.sound = "howl";
                howl.parts.push({ pos: [(gx + 0.5) * k.CELL, (gy + 1.5) * k.CELL] });
            }
        },
        lampTint: none,
    }),

    // "The tithe barn burned and no one rebuilt it": one block of the town
    // stands black, charred beams sticking up out of it, rubble at its foot,
    // and a board on it says to keep out.
    "burned-barn": (k) => ({
        build() {
            const cells = k.where.barn;
            if (!cells.every(([x, y]) => k.isWall(x, y))) return;
            const char = [0.09, 0.07, 0.05];
            const xs = cells.map(([x]) => x), ys = cells.map(([, y]) => y);
            const x0 = Math.min(...xs), x1 = Math.max(...xs) + 1, z0 = Math.min(...ys), z1 = Math.max(...ys) + 1;
            const inside = (x, z, m) => x > x0 - m && x < x1 + m && z > z0 - m && z < z1 + m;
            // Everything the block was built of, its facades too, is burned
            // black, a little less so low down where the fire never reached
            // the plaster; its windows are dead.
            const V = k.vertices, F = k.VERTEX_FLOATS;
            let roof = k.H;
            for (let v = 0; v < V.length; v += F) {
                if (!inside(V[v], V[v + 2], 0.35) || V[v + 1] < 0.02) continue;
                roof = Math.max(roof, V[v + 1]);
                const f = 0.05 + 0.04 * ((Math.floor(V[v] * 7) + Math.floor(V[v + 1] * 5) + Math.floor(V[v + 2] * 3)) % 3) +
                    (V[v + 1] < 0.6 ? 0.06 : 0);
                V[v + 8] *= f; V[v + 9] *= f * 0.92; V[v + 10] *= f * 0.85;
                if (V[v + 12] === MAT_WINDOW) { V[v + 8] = V[v + 9] = V[v + 10] = 0.02; V[v + 13] = 0; }
            }
            // and no lamp burns on it
            for (let i = k.lanterns.length - 1; i >= 0; i--)
                if (inside(k.lanterns[i][0], k.lanterns[i][2], 0.5)) k.lanterns.splice(i, 1);
            // rubble and charcoal heaped at its foot
            for (const [x, y] of cells)
                for (const [dx, dy, d] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]]) {
                    if (!k.isOpen(x + dx, y + dy)) continue;
                    const h = k.hb(x * 5 + d, y * 11);
                    for (let i = 0; i < 3; i++)
                        k.wallBox(x, y, d, 0.1 + i * 0.3, 0.3 + i * 0.3, 0, 0.08 + ((h >> i) % 3) * 0.05, 0.14, 0.30 + (i % 2) * 0.1,
                            i === 1 ? [0.30, 0.29, 0.27] : char, MAT_STONE, 0, 1.0, h / 255);
                }
            // charred posts and a beam standing up out of what was the roof
            for (const [px, pz, up] of [[x0 + 0.3, z0 + 0.4, 1.5], [x0 + 1.2, z0 + 0.6, 1.0],
                [x0 + 1.7, z0 + 1.5, 1.3], [x0 + 0.6, z0 + 1.7, 0.7]])
                k.addCylinder(px, roof - 0.5, roof + up, pz, 0.06, 0.04, 6, char, MAT_WOOD, px);
            k.addBox(x0 + 0.75, roof + 0.9, z0 + 0.5, 1.0, 0.09, 0.09, char, MAT_WOOD, 0, 0.7, 0.4);
            // KEEP OUT, on the south face, in fresh paint, out past the facade
            const [bx, by] = cells[2];
            if (k.isOpen(bx, by + 1)) {
                k.wallBox(bx, by, 2, 0.3, 0.7, 1.0, 1.35, 0.17, 0.20, [0.48, 0.36, 0.20], MAT_WOOD, 0, 0.9, 0.7);
                k.wallBox(bx, by, 2, 0.36, 0.64, 1.14, 1.2, 0.20, 0.205, [0.55, 0.08, 0.06], MAT_PLASTER, 0, 0.9, 0.7);
            }
        },
        lampTint: none,
    }),

    // "The lower road floods every spring": the low street stands in water,
    // sandbags along its walls and across its mouths, and duckboards laid on
    // trestles for whoever must go by.
    flood: (k) => ({
        build() {
            for (const y of k.where.lowRows)
                for (let x = k.where.cols[0]; x <= k.where.cols[1]; x++) {
                    if (!k.isOpen(x, y)) continue;
                    const h = k.hb(x * 3 + 5, y * 17);
                    k.addBox(x + 0.5, 0.06, y + 0.5, 1.0, 0.01, 1.0, [0.12, 0.18, 0.20], MAT_WATER, 0.04, 1.0, h / 255);
                    for (const [dx, dy, d] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]])
                        if (k.isWall(x + dx, y + dy) && h % 2 === 0)
                            for (let i = 0; i < 3; i++)
                                k.wallBox(x + dx, y + dy, faceTo(d), 0.05 + i * 0.32, 0.33 + i * 0.32, 0, 0.16, 0, 0.16,
                                    [0.56, 0.48, 0.34], MAT_PLASTER, 0, 1.0, h / 255);
                    // where the water stops: bags in two rows, a gap left to step through
                    for (const [dx, dy] of [[0, -1], [0, 1]]) {
                        if (!k.isOpen(x + dx, y + dy) || k.where.lowRows.includes(y + dy)) continue;
                        for (let i = 0; i < 7; i++) {
                            if (i === 3) continue;
                            const at = 0.07 + i * 0.143, low = (i + h) % 2 ? 0.92 : 1.0;
                            k.addBox(x + at, 0.12, y + 0.5 + dy * 0.5, 0.135, 0.22, 0.13, [0.56 * low, 0.48 * low, 0.34 * low], MAT_PLASTER, 0, 0.95, h / 255);
                            if (i % 6) k.addBox(x + at + 0.07, 0.31, y + 0.5 + dy * 0.5, 0.13, 0.18, 0.11, [0.52, 0.45, 0.31], MAT_PLASTER, 0, 1.0, h / 255);
                        }
                    }
                    // the boards, along the low street's own way
                    if (y === k.where.lowRows[k.where.lowRows.length - 1])
                        for (let i = 0; i < 5; i++) {
                            const wet = 0.85 + ((h + i * 7) % 5) / 20;
                            k.addBox(x + 0.1 + i * 0.2, 0.17, y + 0.5, 0.17, 0.05, 0.34, [0.34 * wet, 0.24 * wet, 0.15 * wet], MAT_WOOD, 0, 1.0, (h + i) / 255);
                        }
                }
        },
        lampTint: none,
    }),

    // "Half the lamps burn a strange blue": glass and light both.
    "blue-lamps": (k) => ({
        build() {},
        lampTint: (i) => (k.hb(i * 29 + 3, 7) % 2 === 0 ? BLUE_LAMP : 1),
    }),

    // "A voice calls some nights from the sealed stair": the old stair in
    // the square is a slab, chained and sealed with wax, and standing near
    // it, the voice is heard.
    "sealed-voice": (k) => ({
        build() {
            const [hx, hy] = k.where.hatch;
            if (!k.isOpen(hx, hy)) return;
            const cx = hx + 0.5, cz = hy + 0.5;
            k.addBox(cx, 0.03, cz, 0.72, 0.06, 0.72, [0.40, 0.38, 0.35], MAT_STONE, 0, 0.9, 0.1);
            for (const d of [-0.22, 0.22]) {
                k.addBox(cx + d, 0.065, cz, 0.05, 0.02, 0.74, [0.18, 0.17, 0.17], MAT_IRON, 0, 0.9, 0.1);	// bands
                k.addBox(cx, 0.07, cz + d, 0.80, 0.03, 0.03, [0.22, 0.21, 0.21], MAT_IRON, 0, 0.9, 0.1);	// chains
            }
            for (const [sx, sz] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) {
                k.addCylinder(cx + sx, 0, 0.12, cz + sz, 0.03, 0.03, 6, [0.20, 0.19, 0.19], MAT_IRON, 0.2);	// staples
                k.addCylinder(cx + sx * 0.5, 0.06, 0.08, cz + sz * 0.5, 0.035, 0.035, 8, [0.55, 0.07, 0.05], MAT_PLASTER, 0.2);	// wax
            }
            const voice = k.omen && k.omen("call", "stair");
            if (voice) {
                voice.sound = "voice";
                voice.parts.push({ pos: [cx * k.CELL, cz * k.CELL] });
            }
        },
        lampTint: none,
    }),
};

// burdens.js faces walls from the wall cell; a face seen from an open cell
// with the wall on side d (0 north, 1 east, 2 south, 3 west) is the wall
// cell's face on the opposite side.
function faceTo(d) {
    return (d + 2) % 4;
}
