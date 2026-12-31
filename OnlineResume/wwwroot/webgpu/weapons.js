// What each hero holds on the battle stage, drawn from the kind of weapon they
// have equipped.  Shapes only: no assets to fetch.
//
// A weapon is made along +z from the grip at the origin, x across it and y its
// back: a blade's edge and an axe's bit face -y, the way a blow travels.  The
// party's models carry it on the bone they have no other use for
// (scripts/build_clips.py), in the right hand.  A bow is in the left,
// made as it hangs there: its limbs along z and the string above.

import { flightOf } from "./moves.js?v=2";

const RAD = Math.PI / 180;

// How far below level a weapon points in a hanging hand, in degrees.
export const REST = 30;

const STEEL = [0.74, 0.79, 0.86], DARK = [0.30, 0.32, 0.38], WOOD = [0.42, 0.26, 0.14];
const BRONZE = [0.80, 0.56, 0.24], LEATHER = [0.24, 0.15, 0.10], CORD = [0.85, 0.82, 0.72];
const COLD = [0.45, 0.85, 1.0], WARM = [1.0, 0.62, 0.25], VIOLET = [0.78, 0.55, 1.0];

// A run of sections, each [z, half width in x, half height in y, y offset],
// joined by `sides` faces and closed at both ends.
function loft(sections, color, { sides = 6, glow = 0, axis = "z", at = [0, 0, 0] } = {}) {
    // A run along y or x has its first number that way.
    const along = ([z, w, h, off = 0], a) => {
        const x = Math.cos(a) * w, y = Math.sin(a) * h + off;
        const [px, py, pz] = axis === "y" ? [x, z, y] : [x, y, z];
        return [at[0] + px, at[1] + py, at[2] + pz];
    };
    const tris = [];
    const angle = (k) => (k + 0.5) / sides * Math.PI * 2;
    for (let i = 0; i + 1 < sections.length; i++)
        for (let k = 0; k < sides; k++) {
            const a = along(sections[i], angle(k)), b = along(sections[i], angle(k + 1));
            const c = along(sections[i + 1], angle(k + 1)), d = along(sections[i + 1], angle(k));
            tris.push([a, b, c], [a, c, d]);
        }
    for (const s of [sections[0], sections[sections.length - 1]])
        for (let k = 1; k + 1 < sides; k++)
            tris.push([along(s, angle(0)), along(s, angle(k)), along(s, angle(k + 1))]);
    const mid = sections.reduce((m, s) => m + s[0] / sections.length, 0);
    const centre = along([mid, 0, 0, sections.reduce((m, s) => m + (s[3] || 0) / sections.length, 0)], 0);
    return { tris, color, glow, centre };
}

const rod = (from, to, r, color, o) => loft([[from, r, r], [to, r, r]], color, o);
const ball = (z, r, color, o = {}) => loft(
    [[z - r, 0.01, 0.01], [z - r * 0.6, r * 0.8, r * 0.8], [z, r, r], [z + r * 0.6, r * 0.8, r * 0.8], [z + r, 0.01, 0.01]],
    color, o);

const WEAPONS = {
    blade: () => [
        rod(-0.12, 0.09, 0.022, LEATHER), ball(-0.14, 0.035, BRONZE),
        loft([[-0.12, 0.022, 0.028], [0.12, 0.022, 0.028]], BRONZE, { axis: "y", at: [0, 0, 0.10] }),
        loft([[0.11, 0.013, 0.048], [0.70, 0.012, 0.042], [0.88, 0.003, 0.004, -0.02]], STEEL, { sides: 4 }),
    ],
    rapier: () => [
        rod(-0.10, 0.07, 0.018, LEATHER), ball(-0.12, 0.028, BRONZE),
        loft([[0.05, 0.03, 0.03], [0.09, 0.085, 0.085], [0.11, 0.02, 0.02]], BRONZE, { sides: 8 }),
        loft([[0.10, 0.015, 0.020], [0.98, 0.004, 0.005]], STEEL, { sides: 4 }),
    ],
    knives: () => [
        rod(-0.09, 0.05, 0.020, LEATHER), loft([[0.05, 0.020, 0.045], [0.07, 0.020, 0.045]], DARK),
        loft([[0.07, 0.011, 0.040], [0.26, 0.011, 0.044], [0.40, 0.003, 0.004, -0.03]], STEEL, { sides: 4 }),
    ],
    scalpel: () => [
        rod(-0.10, 0.12, 0.015, STEEL),
        loft([[0.12, 0.009, 0.026], [0.26, 0.008, 0.034], [0.34, 0.003, 0.004, 0.02]], [0.88, 0.94, 1.0], { sides: 4, glow: 0.25 }),
    ],
    axe: () => [
        rod(-0.26, 0.66, 0.024, WOOD),
        loft([[0.05, 0.030, 0.07], [-0.04, 0.036, 0.08], [-0.16, 0.020, 0.12], [-0.27, 0.004, 0.20]], STEEL,
            { sides: 4, axis: "y", at: [0, 0, 0.55] }),
    ],
    maul: () => [
        rod(-0.32, 0.66, 0.028, WOOD), loft([[0.56, 0.05, 0.05], [0.60, 0.05, 0.05]], BRONZE),
        loft([[-0.21, 0.09, 0.09], [-0.17, 0.12, 0.12], [0.17, 0.12, 0.12], [0.21, 0.09, 0.09]], DARK,
            { sides: 4, axis: "y", at: [0, 0, 0.70] }),
    ],
    "bell-mace": () => [
        rod(-0.24, 0.48, 0.026, WOOD), ball(0.49, 0.045, BRONZE),
        loft([[0.50, 0.05, 0.05], [0.58, 0.10, 0.10], [0.70, 0.12, 0.12], [0.76, 0.17, 0.17]], BRONZE, { sides: 8, glow: 0.12 }),
    ],
    spear: () => [
        rod(-0.80, 0.86, 0.022, WOOD), loft([[0.82, 0.03, 0.03], [0.90, 0.035, 0.035]], BRONZE),
        loft([[0.88, 0.014, 0.022], [0.98, 0.016, 0.065], [1.20, 0.003, 0.004]], STEEL, { sides: 4 }),
    ],
    staff: () => [
        rod(-0.80, 0.70, 0.026, WOOD), loft([[0.66, 0.03, 0.03], [0.74, 0.055, 0.055]], BRONZE),
        ball(0.82, 0.085, COLD, { glow: 0.9 }),
    ],
    "chime-staff": () => [
        rod(-0.80, 0.78, 0.024, WOOD),
        loft([[-0.20, 0.022, 0.022], [0.20, 0.022, 0.022]], BRONZE, { axis: "y", at: [0, 0, 0.76] }),
        ...[-0.17, -0.06, 0.06, 0.17].map((y, i) =>
            loft([[0.50 + 0.04 * (i % 2), 0.018, 0.018], [0.74, 0.018, 0.018]], BRONZE, { sides: 4, glow: 0.35, at: [0, y, 0] })),
    ],
    wand: () => [
        rod(-0.06, 0.10, 0.020, LEATHER), loft([[0.10, 0.016, 0.016], [0.42, 0.009, 0.009]], WOOD),
        ball(0.45, 0.045, WARM, { glow: 0.9 }),
    ],
    orb: () => [ball(0.10, 0.10, VIOLET, { glow: 0.8, sides: 8 })],
    handbell: () => [
        rod(-0.08, 0.10, 0.022, WOOD),
        loft([[0.10, 0.03, 0.03], [0.15, 0.065, 0.065], [0.25, 0.08, 0.08], [0.31, 0.125, 0.125]], BRONZE, { sides: 8, glow: 0.12 }),
    ],
    beads: () => Array.from({ length: 11 }, (_, i) => {
        const a = i / 11 * Math.PI * 2;
        return ball(0.20 - Math.cos(a) * 0.19, i === 6 ? 0.045 : 0.030, i % 2 ? VIOLET : CORD, { sides: 5, glow: 0.2, at: [0, Math.sin(a) * 0.11, 0] });
    }),
    censer: () => [
        rod(0.0, 0.42, 0.010, BRONZE, { sides: 4, at: [0, 0.02, 0] }), rod(0.0, 0.42, 0.010, BRONZE, { sides: 4, at: [0, -0.02, 0] }),
        loft([[0.42, 0.03, 0.03], [0.48, 0.09, 0.09], [0.56, 0.11, 0.11], [0.63, 0.05, 0.05]], BRONZE, { sides: 8 }),
        loft([[0.515, 0.112, 0.112], [0.54, 0.114, 0.114]], WARM, { sides: 8, glow: 1.0 }),
    ],
    boomerang: () => wing(0.30, 0.040, WOOD, BRONZE),
    "great-boomerang": () => wing(0.48, 0.060, STEEL, DARK),
    bow: () => {
        const at = (t) => [t * 0.66, 0.05 - 0.20 * (1 - t * t)];
        const out = [rod(-0.09, 0.09, 0.030, LEATHER, { at: [0, -0.15, 0] })];
        for (let i = -4; i < 4; i++) {
            const [z0, y0] = at(i / 4), [z1, y1] = at((i + 1) / 4);
            const r = (t) => 0.026 - 0.014 * Math.abs(t);
            out.push(loft([[z0, r(i / 4), r(i / 4), y0], [z1, r((i + 1) / 4), r((i + 1) / 4), y1]], WOOD, { sides: 5 }));
        }
        out.push(rod(-0.66, 0.66, 0.006, CORD, { sides: 4, at: [0, 0.05, 0] }));
        return out;
    },
};

// Two arms from an elbow, held by the end of one.
function wing(len, w, color, edge) {
    const s = Math.SQRT1_2, out = [];
    out.push(loft([[-0.06, 0.016, w], [len, 0.018, w * 1.25]], color, { sides: 4 }));
    out.push(loft([[-0.03, 0.017, w * 0.6], [0.03, 0.017, w * 0.6]], edge, { sides: 4, at: [0, 0, 0] }));
    const steps = 4;
    for (let i = 0; i < steps; i++) {
        const a = i / steps * len, b = (i + 1) / steps * len;
        out.push(loft([[len + a * s * 0.6, 0.018, w * 1.2, -a * s * 1.2], [len + b * s * 0.6, 0.016, w * (1.2 - 0.12 * (i + 1)), -b * s * 1.2]],
            i === steps - 1 ? edge : color, { sides: 4 }));
    }
    return out;
}

export const WEAPON_KINDS = Object.keys(WEAPONS);

// Shafts stand upright by their bearer and a censer hangs straight down; the
// rest point ahead and to the ground.  In degrees from REST, about x.
const IDLE = { spear: -120, staff: -120, "chime-staff": -120, censer: 55 };

// How a weapon is turned in the hand at a moment of a move: as it is carried
// at either end of it, and as the move asks in between.
export function carry(kind, at) {
    const idle = IDLE[kind] || 0;
    if (!idle) return 0;
    const k = at < 0 || at > 1 ? 0 : Math.min(1, at / 0.22, (1 - at) / 0.25);
    return idle * (1 - k * k * (3 - 2 * k)) * RAD;
}

// How far into its clip a hero is, "age" seconds into a turn of "swing", when
// what they threw is out for "flight" from "land" on: they wait for it.
export function throwing(age, swing, land, flight) {
    const go = land + 0.1, end = Math.max(swing, land + flight + 0.1);
    return { end, at: !flight || age < go ? age : go + (age - go) * (swing - go) / (end - go) };
}

// Whether the thing has left the hand, "since" seconds after it was let go: a
// boomerang on its way.
export function away(kind, since) {
    return since >= 0 && since < flightOf(kind) - 0.03;
}

export const leftHanded = (kind) => kind === "bow";

const built = new Map();

// Its triangles as { p: [9 numbers], n: [3], color, glow }, in the hand's frame,
// already pointed as it is held in a hanging arm.  Null for a kind there is none of.
export function weaponShape(kind) {
    if (!WEAPONS[kind]) return null;
    if (built.has(kind)) return built.get(kind);
    const tilt = leftHanded(kind) ? 0 : REST * RAD, c = Math.cos(tilt), s = Math.sin(tilt);
    const turn = ([x, y, z]) => [x, y * c - z * s, y * s + z * c];
    const out = [];
    for (const { tris, color, glow, centre } of WEAPONS[kind]()) {
        const mid = turn(centre);
        for (const t of tris) {
            let [a, b, d] = t.map(turn);
            const u = b.map((v, i) => v - a[i]), w = d.map((v, i) => v - a[i]);
            let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            const l = Math.hypot(...n);
            if (l < 1e-9) continue;
            n = n.map((v) => v / l);
            // Every part is convex, so its faces look away from its middle.
            if (n.reduce((m, v, i) => m + v * (a[i] + b[i] + d[i] - 3 * mid[i]), 0) < 0) {
                [b, d] = [d, b];
                n = n.map((v) => -v);
            }
            out.push({ p: [...a, ...b, ...d], n, color, glow });
        }
    }
    built.set(kind, out);
    return out;
}

// Where a hand is, from the skin: the middle of the lowest 9 cm of a forearm.
export function handOf(mesh, left = false) {
    const key = left ? "leftHand" : "rightHand";
    if (mesh[key]) return mesh[key];
    const bone = left ? 10 : 11, v = mesh.verts, s = mesh.skin, own = [];
    let low = Infinity;
    for (let i = 0; i < v.length / 16; i++) {
        let w = 0;
        for (let j = 0; j < 4; j++) if (s[i * 10 + j] === bone) w += s[i * 10 + 4 + j];
        if (w > 0.6) { own.push(i); low = Math.min(low, v[i * 16 + 1]); }
    }
    const end = own.filter((i) => v[i * 16 + 1] < low + 0.09);
    const sum = end.reduce((m, i) => [m[0] + v[i * 16], m[1] + v[i * 16 + 1], m[2] + v[i * 16 + 2]], [0, 0, 0]);
    return mesh[key] = sum.map((x) => x / Math.max(1, end.length));
}
