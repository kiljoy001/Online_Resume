// How every skill, weapon and monster's blow is shown: what is seen, the way
// it goes, how the hero moves to do it, and when it reaches whom.
//
// A move is [clip, reach, step, ...parts].  "clip" is the hero's own motion
// (scripts/build_clips.py); "reach" is how long after the hand lets go the
// first one is struck, and "step" how much later each one after.
//
// A part is one shape and its way of going.  "at" says where it is played:
//   (none)  on each one the move reaches, a step later each time
//   foes    once, on the middle of those it reaches
//   party   once, before the heroes
//   line    on each hero
//   self    on the one who acts
// "p" names its way of going (PATHS), "n" how many of it there are, and
// "stag" how much later each of those sets out.

const TAU = Math.PI * 2;
const GOLD = [1.35, 1.1, 0.55], STEEL = [1.1, 1.2, 1.35], WHITE = [1.3, 1.3, 1.25];
const FIRE = [1.35, 0.8, 0.35], GREEN = [0.65, 1.3, 0.75], SKY = [0.55, 1.05, 1.35];
const VIOLET = [1.0, 0.6, 1.35], DUSK = [0.7, 0.45, 1.2], BLOOD = [1.35, 0.4, 0.35];
const ASH = [0.8, 0.95, 1.2], EMBER = [1.35, 0.55, 0.2], SMOKE = [0.75, 0.95, 0.7], ROSE = [1.3, 0.75, 1.05];

const clamp = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => { const k = clamp(v); return k * k * (3 - 2 * k); };
const mix = (a, b, k) => a + (b - a) * k;

// Where a part is, u of the way through its life and age seconds in: how far
// from its place, and what that does to its turn (r), its yaw, size (s) and
// strength (f).  "ph" is which of its fellows it is, from 0 to 1.
export const PATHS = {
    // From the hand to the mark, "q" of its life on the way, "arc" high.
    fly(b, u) {
        const e = clamp(u / (b.q || 0.45)), [fx, fy, fz] = b.from;
        const dx = fx - b.x, dy = fy - b.y, dz = fz - b.z;
        return { x: dx * (1 - e), y: dy * (1 - e) + (b.arc || 0) * Math.sin(Math.PI * e), z: dz * (1 - e),
            yaw: b.aim ? Math.atan2(dz, -dx) - (dx > 0 ? -0.45 : 0.45) : 0, s: 0.55 + 0.45 * e, f: b.gone && e >= 1 ? 0 : 1 };
    },
    // To the mark and back to the hand.
    yoyo(b, u) {
        const e = u < 0.4 ? smooth(u / 0.4) : u < 0.5 ? 1 : 1 - smooth((u - 0.5) / 0.5), [fx, fy, fz] = b.from;
        return { x: (fx - b.x) * (1 - e), y: (fy - b.y) * (1 - e), z: (fz - b.z) * (1 - e), s: 0.6 + 0.4 * e, f: 1 };
    },
    // Through everyone it reaches in one sweep, and home to the hand: a curve
    // through b.knots ([when, x, y, z]) with no corner in it.
    slice(b, u, age) {
        const k = b.knots;
        let i = 0;
        while (i < k.length - 2 && age > k[i + 1][0]) i++;
        const dt = k[i + 1][0] - k[i][0], e = clamp((age - k[i][0]) / dt);
        const way = (n, a) => {
            const p = k[Math.max(0, n - 1)], q = k[Math.min(k.length - 1, n + 1)];
            return (q[a] - p[a]) / (q[0] - p[0]) * dt;
        };
        const at = (a) => k[i][a] * (1 + 2 * e) * (1 - e) ** 2 + way(i, a) * e * (1 - e) ** 2
            + k[i + 1][a] * e * e * (3 - 2 * e) - way(i + 1, a) * e * e * (1 - e);
        return { x: at(1) - b.x, y: at(2) - b.y, z: at(3) - b.z, f: 1 };
    },
    // Hangs "hang" of its life at "h" up, then comes down by "q".
    drop(b, u) {
        const e = clamp((u - (b.hang || 0)) / Math.max(0.01, (b.q || 0.5) - (b.hang || 0)));
        return { y: (b.h || 2.4) * (1 - e * e), f: Math.min(1, u * 12) };
    },
    // Comes up out of the ground and stands.
    grow(b, u) {
        const e = clamp(u / (b.q || 0.3));
        return { y: -(b.h || 1.4) * (1 - e * (2 - e)) };
    },
    // Rises, swaying.
    float(b, u) {
        return { x: Math.sin(TAU * ((b.ph || 0) + u * (b.turns || 1))) * (b.r0 || 0.25), y: (b.h || 1.2) * u };
    },
    // Falls as a leaf does.
    sift(b, u) {
        const a = TAU * ((b.ph || 0) + u * (b.turns || 1));
        return { x: Math.sin(a) * (b.r0 || 0.35), y: (b.h || 1.8) * (1 - u), r: Math.sin(a + 1) * 0.6, f: Math.min(1, u * 6) };
    },
    // Round the mark, level with the ground.
    ring(b, u) {
        const a = TAU * ((b.ph || 0) + u * (b.turns === undefined ? 1 : b.turns)), r = mix(b.r0, b.r1, smooth(u));
        return { x: Math.cos(a) * r, y: (b.climb || 0) * u, z: Math.sin(a) * r * 0.55 };
    },
    // Round it face on: outwards with r1 the greater, and gathered in with r0.
    // face 1 is turned the way it goes round, and -1 so for what is yawed about,
    // whose point is to look inwards.
    wheel(b, u) {
        const a = TAU * ((b.ph || 0) + u * (b.turns || 0)), e = b.r1 > b.r0 ? 1 - (1 - u) ** 2.2 : u * u;
        const r = mix(b.r0, b.r1, e);
        return { x: Math.cos(a) * r, y: b.fall ? Math.max(0.05 - b.y, Math.sin(a) * r - b.fall * u * u) : Math.sin(a) * r, r: (b.face || 0) * a };
    },
    // As a thing on a chain, held "len" above.
    swing(b, u) {
        const a = (b.amp || 1.1) * Math.cos(TAU * (b.turns || 1) * u + (b.ph || 0) * TAU), l = b.len || 1.7;
        return { x: Math.sin(a) * l, y: l * (1 - Math.cos(a)), r: a };
    },
    // Across the whole of them from one side to the other, or back with dir -1.
    cross(b, u) {
        const w = (b.span || 0) + (b.wide || 0.9), d = b.dir || 1, e = clamp(u / (b.q || 0.7));
        return { x: d * mix(-w, w, e), y: (b.tilt || 0) * d * mix(-w, w, e) + (b.arc || 0) * Math.sin(Math.PI * e) };
    },
    // In place, one after another along the line.
    spread(b) {
        const n = b.n || 1, w = b.span || 0;
        return { x: n > 1 ? mix(-w, w, b.i / (n - 1)) : 0 };
    },
    // Here, there, and somewhere else.
    blink(b, u) {
        const k = Math.floor(u * (b.jumps || 4)), a = (k * 2.4 + (b.ph || 0) * TAU);
        return { x: Math.cos(a) * (b.r0 || 0.7), y: Math.sin(a * 1.7) * (b.r0 || 0.7) * 0.6, r: a, f: (u * (b.jumps || 4)) % 1 < 0.75 ? 1 : 0 };
    },
    // Between the hand and the mark, both at once.
    beam(b, u) {
        const [fx, fy, fz] = b.from, dx = b.x - fx, dz = b.z - fz;
        const e = clamp(u / (b.q || 0.2));
        return { x: -dx * (1 - e / 2), y: (fy - b.y) * (1 - e / 2), z: -dz * (1 - e / 2),
            yaw: Math.atan2(-dz, dx), long: Math.max(0.1, Math.hypot(dx, dz) * e / 2), f: 1 };
    },
    // Trembling.
    shake(b, u, age) {
        const k = (b.r0 || 0.12) * (1 - u);
        return { x: Math.sin(age * 70) * k, y: Math.cos(age * 57) * k * 0.6 };
    },
    stay() { return {}; },
};

// A part: shape, way, height, size at first and last, seconds, colour, the rest.
const q = (m, p, y, g0, g1, life, t, o = {}) => ({ m: "fx_" + m, p, y, g0, g1, life, t, ...o });

const HERO = {
    // ------------------------------------------------------------ Warden
    "cleave": ["attack", 0, 0,
        q("slash", "cross", 1.4, 1.5, 2.2, 0.42, STEEL, { wide: 0.5, tilt: -0.9, spin: -6 }),
        q("shards", "wheel", 1.2, 0.18, 0.3, 0.55, STEEL, { n: 5, r0: 0.1, r1: 1.2, fall: 0.8, d: 0.08, roll: 6 })],
    "deep-cleave": ["attack", 0, 0,
        q("sword", "wheel", 1.5, 1.3, 1.3, 0.4, STEEL, { r0: 1.0, r1: 0.9, turns: -0.45, ph: 0.4, roll: -7 }),
        q("slash", "stay", 1.3, 1.2, 2.9, 0.45, WHITE, { roll: -1.4, pitch: 0.7, d: 0.12 }),
        q("ring", "stay", 0.3, 0.4, 2.6, 0.6, GOLD, { d: 0.16 })],
    "world-cleave": ["chop", 0.12, 0,
        q("sword", "drop", 1.5, 2.4, 2.4, 0.75, GOLD, { h: 2.6, q: 0.18 }),
        q("beam", "spread", 0.9, 1.6, 2.6, 0.45, WHITE, { d: 0.12 }),
        q("shards", "wheel", 0.9, 0.35, 0.6, 0.8, GOLD, { n: 9, r0: 0.2, r1: 2.4, fall: 1.2, d: 0.12, roll: 5 })],
    "sunder": ["smash", 0.05, 0,
        q("maul", "drop", 1.35, 1.3, 1.3, 0.5, STEEL, { h: 1.8, q: 0.12 }),
        q("spike", "stay", 0.45, 0.5, 1.7, 0.55, GOLD, { d: 0.05 })],
    "break-plate": ["smash", 0.1, 0,
        q("shield", "shake", 1.3, 1.1, 1.1, 0.26, STEEL, { r0: 0.2 }),
        q("shards", "wheel", 1.3, 0.25, 0.4, 0.75, STEEL, { n: 8, r0: 0.3, r1: 1.5, fall: 1.6, d: 0.24, roll: 7 }),
        q("spark", "stay", 1.3, 0.3, 1.9, 0.3, WHITE, { d: 0.2, roll: 1 })],
    "break-gate": ["smash", 0.2, 0,
        q("cage", "stay", 1.2, 1.7, 1.6, 0.3, STEEL),
        q("maul", "swing", 0.9, 1.6, 1.6, 0.42, GOLD, { len: 2.4, amp: 1.5, turns: 0.5 }),
        q("cage", "cross", 1.2, 1.5, 0.6, 0.6, STEEL, { d: 0.24, wide: 1.6, arc: 0.7, roll: 6, spin: 5 }),
        q("smoke", "wheel", 0.5, 0.5, 1.2, 0.8, STEEL, { n: 4, r0: 0.2, r1: 1.4, d: 0.24 })],
    "iron-oath": ["brace", 0, 0,
        q("shield", "grow", 0.95, 0.45, 0.45, 1.0, GOLD, { at: "line", h: 1.2, q: 0.25, stag: 0.07 }),
        q("spark", "stay", 1.5, 0.1, 0.5, 0.4, GOLD, { at: "line", d: 0.3, roll: 3 })],
    "steel-oath": ["brace", 0, 0,
        q("shield", "cross", 1.0, 0.7, 0.7, 0.9, STEEL, { at: "party", n: 4, stag: 0.09, wide: 1.7, q: 0.9 }),
        q("rune", "stay", 1.0, 0.4, 1.5, 0.9, STEEL, { at: "party", roll: 0.8, d: 0.15 })],
    "vault-oath": ["brace", 0, 0,
        q("sword", "drop", 0.9, 0.7, 0.7, 1.2, GOLD, { at: "line", h: 2.6, q: 0.28 }),
        q("ring", "stay", 0.15, 0.2, 0.9, 0.7, GOLD, { at: "line", d: 0.3 }),
        q("rune", "float", 0.7, 1.9, 2.1, 1.1, GOLD, { at: "party", h: 0.9, r0: 0.01, d: 0.25, roll: -0.7 })],
    "last-stand": ["brace", 0, 0,
        q("spike", "grow", 0.3, 0.7, 0.9, 0.8, GREEN, { at: "self", h: 0.8 }),
        q("canopy", "stay", 0.8, 0.4, 0.9, 0.9, GREEN, { at: "self", spin: 0.6 })],
    "long-stand": ["brace", 0, 0,
        q("sword", "drop", 0.7, 0.6, 0.6, 1.1, GREEN, { at: "self", h: 2, q: 0.2 }),
        q("shield", "ring", 0.9, 0.3, 0.3, 1.1, GREEN, { at: "self", n: 3, r0: 0.9, r1: 0.7, turns: 0.8, d: 0.15 })],
    "wide-swing": ["chop", 0.04, 0.07,
        q("slash", "cross", 1.25, 2.0, 2.4, 0.5, STEEL, { at: "foes", wide: 1.2, spin: -4 }),
        q("spark", "stay", 1.2, 0.2, 0.9, 0.3, WHITE, { roll: 4, d: 0.05 })],
    "reaping-swing": ["chop", 0.06, 0.08,
        q("moon", "cross", 1.0, 1.7, 1.9, 0.6, STEEL, { at: "foes", wide: 1.6, arc: -0.5, roll: -9 }),
        q("feather", "wheel", 0.9, 0.25, 0.3, 0.8, GOLD, { n: 5, r0: 0.1, r1: 1.0, fall: -0.4, d: 0.1, roll: 5 })],
    "hew-the-root": ["chop", 0.1, 0,
        q("axe", "cross", 0.6, 1.5, 1.5, 0.35, GOLD, { wide: 1.8, q: 0.55, arc: -0.3, roll: -14 }),
        q("leaves", "sift", 0.8, 0.5, 0.7, 1.0, [1.2, 0.7, 0.35], { n: 3, h: 1.6, d: 0.15 }),
        q("ring", "stay", 0.15, 0.4, 2.8, 0.7, GOLD, { d: 0.1 })],
    "stand-fast": ["brace", 0, 0,
        q("shield", "spread", 1.0, 0.9, 1.7, 1.2, GOLD, { at: "party" }),
        q("spark", "wheel", 1.0, 0.25, 0.1, 0.8, WHITE, { at: "party", n: 8, r0: 1.0, r1: 1.7, d: 0.2 })],
    "lay-hands": ["push", 0, 0,
        q("hand", "drop", 0.8, 0.45, 0.5, 1.0, GOLD, { at: "party", h: 1.0, q: 0.45 }),
        q("ring", "stay", 0.4, 0.2, 1.1, 0.7, GOLD, { at: "party", d: 0.4 })],
    "firm-hands": ["push", 0, 0,
        q("hand", "cross", 0.9, 0.55, 0.55, 0.9, GOLD, { at: "party", wide: 0.9, q: 2, d: 0 }),
        q("hand", "cross", 0.9, 0.55, 0.55, 0.9, GOLD, { at: "party", wide: 0.9, q: 2, dir: -1, yaw: Math.PI }),
        q("spark", "stay", 1.0, 0.1, 1.1, 0.5, WHITE, { at: "party", d: 0.42, roll: 2 })],
    "warm-hands": ["push", 0, 0,
        q("hand", "wheel", 0.9, 0.3, 0.45, 1.1, GOLD, { at: "party", n: 5, r0: 1.1, r1: 0.45, turns: 0.4, face: 1, roll: 0 }),
        q("sun", "stay", 0.95, 0.1, 0.8, 1.1, GOLD, { at: "party", d: 0.3, roll: 0.7 })],
    "on-your-feet": ["toll", 0, 0,
        q("hand", "grow", 0.9, 0.7, 0.7, 1.1, GOLD, { at: "party", h: 1.6, q: 0.5 }),
        q("beam", "grow", 0.3, 0.9, 1.0, 0.9, GOLD, { at: "party", h: 0.3, n: 3, stag: 0.12, climb: 1 }),
        q("drop", "fly", 0.8, 0.25, 0.25, 0.7, BLOOD, { at: "party", n: 4, stag: 0.06, q: 0.7, arc: 0.7, gone: 1 })],

    // ---------------------------------------------------------- Wayfarer
    "slipstep": ["thrust", 0, 0,
        q("arc", "cross", 1.3, 0.9, 1.3, 0.3, GREEN, { wide: 1.3, spin: -11 }),
        q("needle", "cross", 1.3, 1.0, 1.0, 0.22, WHITE, { wide: 1.6, d: 0.04 })],
    "slipstream": ["thrust", 0, 0,
        q("arc", "wheel", 1.3, 0.9, 1.1, 0.5, GREEN, { n: 3, r0: 0.9, r1: 0.1, turns: 0.6, spin: 9 }),
        q("needle", "fly", 1.35, 1.1, 1.1, 0.4, GREEN, { q: 0.35, aim: 1 }),
        q("ribbon", "cross", 1.0, 1.0, 1.4, 0.5, GREEN, { dir: -1, wide: 1.4, arc: 0.4, d: 0.1 })],
    "nowhere-step": ["flurry", 0.22, 0,
        q("smoke", "stay", 1.0, 1.0, 0.1, 0.35, SKY, { at: "self" }),
        q("moon", "blink", 1.4, 0.8, 0.8, 0.6, SKY, { jumps: 4, r0: 1.1 }),
        q("slash", "stay", 1.3, 0.6, 2.4, 0.3, WHITE, { d: 0.22, pitch: 2.4 })],
    "throat-cut": ["flurry", 0, 0,
        q("slash", "cross", 1.75, 0.9, 1.3, 0.28, BLOOD, { wide: 0.9, spin: -12 }),
        q("drop", "sift", 0.4, 0.16, 0.2, 0.9, BLOOD, { n: 4, h: 1.3, r0: 0.15, d: 0.14 })],
    "second-smile": ["flurry", 0, 0,
        q("moon", "stay", 1.55, 0.5, 1.3, 0.55, BLOOD, { pitch: -1.57 }),
        q("needle", "cross", 1.75, 0.8, 0.8, 0.2, WHITE, { wide: 1.2 }),
        q("needle", "cross", 1.5, 0.8, 0.8, 0.2, WHITE, { wide: 1.2, dir: -1, yaw: Math.PI, d: 0.12 })],
    "last-smile": ["incise", 0.3, 0,
        q("eye", "stay", 1.9, 0.9, 1.1, 0.5, WHITE),
        q("slash", "stay", 1.6, 0.3, 3.0, 0.22, BLOOD, { d: 0.3 }),
        q("skull", "float", 1.6, 0.5, 0.9, 0.9, BLOOD, { h: 0.9, r0: 0.1, d: 0.36 })],
    "phantom-rend": ["flurry", 0, 0,
        q("slash", "blink", 1.35, 1.2, 1.5, 0.5, VIOLET, { jumps: 3, r0: 0.4 }),
        q("eye", "stay", 1.5, 0.2, 0.9, 0.4, VIOLET, { d: 0.2 })],
    "phantom-flense": ["flurry", 0, 0,
        q("needle", "wheel", 1.35, 0.8, 0.9, 0.5, VIOLET, { n: 6, r0: 1.6, r1: 0.1, face: 1, yaw: Math.PI, stag: 0.03 }),
        q("hand", "wheel", 1.3, 0.35, 0.5, 0.6, DUSK, { n: 3, r0: 0.4, r1: 1.2, turns: 0.3, d: 0.2 })],
    "phantom-host": ["flurry", 0.12, 0,
        q("eye", "ring", 1.6, 0.4, 0.4, 0.9, DUSK, { n: 5, r0: 1.7, r1: 1.2, turns: 0.4 }),
        q("slash", "wheel", 1.3, 0.9, 1.3, 0.35, VIOLET, { n: 5, r0: 0.7, r1: 0.1, stag: 0.07, face: 1, d: 0.12 }),
        q("skull", "stay", 1.5, 0.4, 1.8, 0.5, VIOLET, { d: 0.45 })],
    "windspirit": ["ring", 0, 0,
        q("arc", "ring", 0.6, 0.6, 0.8, 0.9, GREEN, { at: "party", n: 3, r0: 1.2, r1: 0.8, turns: 1.5, climb: 0.9, spin: -8 }),
        q("feather", "float", 0.4, 0.2, 0.25, 1.0, WHITE, { at: "line", h: 1.3, r0: 0.2, d: 0.1 })],
    "gale-spirit": ["ring", 0, 0,
        q("ribbon", "cross", 0.9, 0.9, 1.3, 0.8, GREEN, { at: "party", n: 3, stag: 0.12, wide: 2.2, arc: 0.6, q: 1 }),
        q("leaves", "ring", 0.8, 0.4, 0.4, 1.0, GREEN, { at: "party", n: 3, r0: 0.6, r1: 1.8, turns: 1, climb: 0.7 }),
        q("wings", "stay", 1.1, 0.5, 1.3, 0.9, SKY, { at: "party", d: 0.15 })],
    "storm-spirit": ["ring", 0, 0,
        q("vortex", "drop", 1.9, 0.9, 1.2, 1.1, SKY, { at: "party", h: 0.8, q: 0.4, roll: 6 }),
        q("fork", "stay", 1.0, 0.7, 0.8, 0.35, WHITE, { at: "line", d: 0.25, blink: 1 }),
        q("coil", "grow", 0.8, 0.5, 0.5, 0.7, SKY, { at: "line", d: 0.45, h: 0.7, spin: 7 })],
    // The burning knives: over each of them, hanging, lit, and then down.
    "knife-rain": ["throw", 0.24, 0.05,
        q("knives", "drop", 1.0, 0.9, 1.0, 0.66, FIRE, { h: 2.3, hang: 0.18, q: 0.38 }),
        q("burst", "stay", 0.8, 0.2, 1.5, 0.7, FIRE, { d: 0.24, spin: 4 }),
        q("ring", "stay", 0.15, 0.3, 1.9, 0.55, EMBER, { d: 0.26 })],
    "knife-storm": ["throw", 0.14, 0.05,
        q("knives", "cross", 1.7, 1.2, 1.2, 0.6, GREEN, { at: "foes", n: 3, stag: 0.1, wide: 1.8, tilt: -0.25, roll: 5 }),
        q("needle", "drop", 1.0, 0.9, 0.9, 0.5, STEEL, { n: 4, ring: 0.6, h: 2.8, q: 0.35, stag: 0.06, pitch: -1.57 }),
        q("vortex", "stay", 1.3, 0.4, 1.8, 0.7, GREEN, { at: "foes", roll: -8, d: 0.1 })],
    "vanishing-stroke": ["incise", 0.28, 0,
        q("smoke", "stay", 0.9, 0.9, 1.3, 0.4, SKY, { at: "self" }),
        q("feather", "sift", 0.6, 0.35, 0.35, 0.9, WHITE, { n: 3, h: 1.6 }),
        q("beam", "stay", 1.4, 0.7, 2.4, 0.2, WHITE, { d: 0.28, roll: 0.01, pitch: 0.5 })],
    "poultice": ["push", 0, 0,
        q("leaves", "wheel", 0.9, 0.5, 0.35, 1.0, GREEN, { at: "party", n: 3, r0: 1.2, r1: 0.1, turns: 0.5 }),
        q("ribbon", "ring", 0.8, 0.4, 0.5, 0.8, WHITE, { at: "party", r0: 0.4, r1: 0.3, turns: 1, d: 0.3 })],
    "road-medicine": ["push", 0, 0,
        q("lantern", "swing", 0.9, 0.6, 0.6, 1.1, GREEN, { at: "party", len: 1.2, amp: 0.4, turns: 1 }),
        q("leaves", "float", 0.4, 0.35, 0.5, 1.0, GREEN, { at: "party", n: 3, h: 1.3, r0: 0.6 })],
    "old-remedy": ["push", 0, 0,
        q("drop", "drop", 0.5, 0.5, 0.5, 0.6, GREEN, { at: "party", h: 1.4, q: 0.6 }),
        q("ring", "stay", 0.4, 0.2, 1.6, 0.8, GREEN, { at: "party", n: 2, stag: 0.15, d: 0.34 }),
        q("leaves", "grow", 0.8, 0.8, 0.9, 0.9, GREEN, { at: "party", h: 1, d: 0.4 })],
    "call-them-home": ["ring", 0, 0,
        q("lantern", "fly", 1.1, 0.7, 0.7, 1.2, GOLD, { at: "party", q: 0.6, arc: 0.6 }),
        q("feather", "ring", 0.4, 0.3, 0.3, 1.1, WHITE, { at: "party", n: 5, r0: 0.4, r1: 0.9, turns: 0.6, climb: 1.4 }),
        q("moon", "float", 1.2, 0.3, 0.8, 1.1, WHITE, { at: "party", h: 0.8, r0: 0.02 })],
    "homeward-wind": ["ring", 0, 0,
        q("ribbon", "float", 0.5, 0.5, 0.5, 1.1, GOLD, { at: "line", h: 1.2, r0: 0.25 }),
        q("leaves", "cross", 1.0, 0.7, 0.9, 1.0, GREEN, { at: "party", n: 2, stag: 0.15, wide: 2.0, dir: -1, arc: 0.5, roll: 3 }),
        q("sun", "stay", 1.5, 0.2, 0.9, 1.1, GOLD, { at: "party", roll: 0.4, d: 0.2 })],

    // --------------------------------------------------------- Arcwright
    "ember-lance": ["cast", 0.08, 0,
        q("beam", "beam", 1.3, 0.8, 0.5, 0.4, FIRE, { q: 0.2 }),
        q("ring", "stay", 1.2, 0.2, 1.3, 0.45, FIRE, { d: 0.08 })],
    "great-arc-lance": ["cast", 0.12, 0,
        q("spear", "fly", 1.3, 1.4, 1.5, 0.5, FIRE, { q: 0.25, aim: 1 }),
        q("beam", "beam", 1.3, 0.4, 1.7, 0.45, FIRE, { q: 0.27, d: 0.02 }),
        q("shards", "wheel", 1.3, 0.2, 0.3, 0.6, EMBER, { n: 6, r0: 0.2, r1: 1.4, fall: 0.8, d: 0.12, roll: 6 })],
    "white-arc-lance": ["cast", 0.28, 0,
        q("spark", "wheel", 1.4, 0.4, 0.1, 0.3, WHITE, { at: "self", n: 6, r0: 1.0, r1: 0.1 }),
        q("beam", "beam", 1.3, 2.4, 0.3, 0.5, WHITE, { q: 0.1, d: 0.26 }),
        q("rune", "stay", 1.3, 0.3, 1.9, 0.6, WHITE, { d: 0.28, roll: 3 }),
        q("sun", "stay", 1.3, 0.2, 1.6, 0.6, GOLD, { d: 0.3, roll: -2 })],
    "cinder-burst": ["push", 0, 0.04,
        q("burst", "stay", 1.2, 0.3, 2.0, 0.7, FIRE, { spin: 5 }),
        q("spark", "wheel", 1.0, 0.25, 0.1, 0.7, EMBER, { n: 7, r0: 0.2, r1: 1.6, fall: 0.9, roll: 4 })],
    "cinder-storm": ["push", 0.1, 0.05,
        q("pillar", "ring", 0.9, 0.8, 1.0, 1.0, FIRE, { at: "foes", n: 4, r0: 0.8, r1: 2.6, turns: 0.9, spin: 5 }),
        q("smoke", "stay", 2.0, 0.6, 2.0, 0.9, EMBER, { at: "foes", d: 0.1, roll: 0.6 }),
        q("burst", "drop", 0.9, 0.4, 0.9, 0.5, FIRE, { h: 1.6, q: 0.25, spin: 7 })],
    "cinder-sea": ["push", 0.12, 0.05,
        q("pillar", "spread", 0.7, 0.8, 1.7, 0.9, FIRE, { at: "foes", n: 7, stag: 0.05, spin: 3 }),
        q("ribbon", "cross", 0.35, 2.4, 2.4, 1.0, EMBER, { at: "foes", n: 3, stag: 0.14, wide: 2.5, q: 1 }),
        q("ring", "stay", 0.15, 0.5, 4.8, 0.9, EMBER, { at: "foes" })],
    "immolate": ["cast", 0.1, 0,
        q("pillar", "grow", 1.0, 1.1, 1.4, 0.8, WHITE, { h: 1.8, q: 0.2, spin: 6 }),
        q("ribbon", "ring", 0.6, 0.7, 0.8, 0.8, FIRE, { n: 2, r0: 0.9, r1: 0.6, turns: 1.4, climb: 1.4 })],
    "pyre": ["cast", 0.24, 0,
        q("arrow", "wheel", 0.6, 0.7, 0.7, 0.3, [1.1, 0.75, 0.45], { n: 6, r0: 1.4, r1: 0.4, face: -1, yaw: Math.PI }),
        q("pillar", "grow", 1.3, 1.6, 2.2, 0.95, FIRE, { h: 2.2, q: 0.25, d: 0.22, spin: 3 }),
        q("smoke", "float", 2.0, 0.5, 1.2, 1.0, EMBER, { h: 1.2, d: 0.4 })],
    "star-pyre": ["cast", 0.32, 0,
        q("sun", "drop", 1.2, 1.4, 1.2, 0.6, GOLD, { h: 3.0, q: 0.52, roll: 4 }),
        q("spark", "stay", 1.2, 0.3, 3.4, 0.35, WHITE, { d: 0.32, roll: 1.5 }),
        q("ring", "stay", 1.2, 0.3, 3.4, 0.7, GOLD, { d: 0.34, pitch: 0.5 }),
        q("spark", "wheel", 1.2, 0.3, 0.1, 0.9, GOLD, { n: 10, r0: 0.3, r1: 2.6, turns: 0.2, d: 0.34 })],
    "soulfire-ruin": ["cast", 0.06, 0.05,
        q("skull", "fly", 1.3, 0.8, 0.9, 0.6, VIOLET, { q: 0.35, arc: 0.6 }),
        q("burst", "stay", 1.3, 0.4, 1.9, 0.7, VIOLET, { d: 0.18, spin: 5 })],
    "soulfire-storm": ["cast", 0.12, 0.05,
        q("skull", "ring", 1.4, 0.6, 0.6, 1.1, VIOLET, { at: "foes", n: 5, r0: 0.6, r1: 2.8, turns: 1.1 }),
        q("pillar", "grow", 0.9, 0.9, 1.3, 0.8, VIOLET, { h: 1.6, d: 0.12, spin: -4 })],
    "soulfire-end": ["cast", 0.3, 0.02,
        q("vortex", "stay", 1.7, 3.0, 0.4, 0.4, DUSK, { at: "foes", roll: -9 }),
        q("skull", "stay", 1.8, 0.4, 3.4, 0.8, VIOLET, { at: "foes", d: 0.3 }),
        q("ring", "stay", 0.4, 0.4, 5.2, 0.8, VIOLET, { at: "foes", d: 0.3, n: 2, stag: 0.12 }),
        q("fork", "stay", 1.4, 1.2, 1.3, 0.3, VIOLET, { d: 0.32, blink: 1 })],
    "coil-snare": ["flick", 0.1, 0,
        q("coil", "drop", 1.0, 1.4, 0.9, 0.8, SKY, { h: 1.6, q: 0.2, spin: 6 }),
        q("fork", "shake", 1.1, 0.6, 0.6, 0.4, WHITE, { d: 0.14, blink: 1 })],
    "coil-cage": ["push", 0.18, 0.05,
        q("cage", "drop", 1.1, 1.2, 1.2, 1.0, SKY, { h: 2.6, q: 0.22 }),
        q("beam", "spread", 2.1, 1.8, 2.0, 0.7, SKY, { at: "foes", d: 0.25, blink: 1, wideBeam: 1 }),
        q("spark", "blink", 1.2, 0.5, 0.5, 0.6, WHITE, { d: 0.25, jumps: 5 })],
    "arc-screen": ["push", 0, 0,
        q("fork", "spread", 1.0, 0.6, 0.65, 0.9, SKY, { at: "party", n: 7, stag: 0.04, blink: 1, spanBy: 1.9 })],
    "arc-wall": ["push", 0, 0,
        q("shield", "spread", 0.9, 0.55, 0.6, 1.0, SKY, { at: "party", n: 5, stag: 0.06, spanBy: 1.8 }),
        q("beam", "drop", 0.3, 1.7, 1.7, 0.9, WHITE, { at: "party", n: 2, stag: 0.15, h: 1.5, q: 0.8 })],
    "arc-fortress": ["push", 0, 0,
        q("coil", "ring", 0.9, 0.5, 0.5, 1.2, SKY, { at: "party", n: 4, r0: 1.8, r1: 1.6, turns: 0.4, spin: 8 }),
        q("canopy", "stay", 0.7, 0.8, 1.7, 1.2, SKY, { at: "party", d: 0.1 }),
        q("rune", "stay", 1.0, 1.8, 1.6, 1.1, WHITE, { at: "party", d: 0.2, roll: 0.5 })],
    "noon": ["cast", 0.3, 0,
        q("sun", "float", 2.2, 0.3, 2.4, 1.2, GOLD, { h: 0.5, r0: 0.01, roll: 0.9 }),
        q("beam", "stay", 1.2, 1.2, 1.5, 0.6, WHITE, { n: 1, d: 0.3, pitch: Math.PI / 2 }),
        q("ring", "stay", 0.2, 0.4, 3.8, 0.8, GOLD, { d: 0.32 }),
        q("spark", "wheel", 1.2, 0.5, 0.1, 0.8, WHITE, { n: 8, r0: 0.4, r1: 2.3, d: 0.32 })],
    "coil-cut": ["attack", 0, 0,
        q("slash", "stay", 1.3, 0.9, 1.9, 0.4, SKY, { spin: -10 }),
        q("coil", "stay", 1.1, 0.4, 1.1, 0.6, FIRE, { d: 0.08, spin: 8 })],
    "arc-cut": ["attack", 0, 0,
        q("sword", "cross", 1.3, 1.1, 1.1, 0.35, WHITE, { wide: 1.2, tilt: -0.6, roll: -6 }),
        q("fork", "wheel", 1.3, 0.5, 0.6, 0.4, SKY, { n: 3, r0: 0.2, r1: 0.9, d: 0.12, face: 1, blink: 1 })],
    "furnace-cut": ["chop", 0.08, 0,
        q("sword", "drop", 1.2, 1.7, 1.7, 0.7, FIRE, { h: 2.0, q: 0.14 }),
        q("pillar", "wheel", 0.9, 0.7, 1.0, 0.8, FIRE, { n: 5, r0: 0.2, r1: 1.4, d: 0.1, spin: 5 }),
        q("sun", "stay", 1.2, 0.3, 1.7, 0.5, FIRE, { d: 0.1, roll: 2 })],
    "live-wire": ["chop", 0.05, 0.07,
        q("ribbon", "cross", 0.6, 1.4, 1.6, 0.5, SKY, { at: "foes", wide: 1.4 }),
        q("spark", "wheel", 0.8, 0.3, 0.1, 0.5, FIRE, { n: 5, r0: 0.1, r1: 0.9, d: 0.05, fall: 0.5 })],
    "storm-wire": ["chop", 0.06, 0.09,
        q("beam", "spread", 1.2, 1.4, 1.6, 0.6, SKY, { at: "foes", blink: 1, wideBeam: 1 }),
        q("fork", "drop", 1.2, 1.0, 1.0, 0.35, WHITE, { h: 1.2, q: 0.2, blink: 1 })],
    "lightning-reap": ["chop", 0.1, 0.08,
        q("sword", "cross", 1.4, 1.8, 1.8, 0.6, SKY, { at: "foes", wide: 1.8, roll: -15 }),
        q("fork", "cross", 1.4, 1.1, 1.1, 0.7, WHITE, { at: "foes", wide: 1.4, n: 3, stag: 0.06, blink: 1 }),
        q("moon", "stay", 1.3, 0.3, 1.3, 0.4, SKY, { d: 0.12, roll: -5 })],

    // ------------------------------------------------------------ Cantor
    "dread-note": ["ring", 0.1, 0,
        q("note", "fly", 1.5, 0.8, 0.9, 0.7, VIOLET, { q: 0.3, arc: 0.5 }),
        q("canopy", "stay", 1.1, 0.4, 1.7, 0.7, VIOLET, { d: 0.16 })],
    "dread-verse": ["ring", 0.16, 0,
        q("note", "ring", 1.5, 0.45, 0.45, 0.9, VIOLET, { n: 5, r0: 1.7, r1: 0.4, turns: 0.9 }),
        q("eye", "stay", 1.7, 0.2, 1.2, 0.7, VIOLET, { d: 0.25 })],
    "dread-choir": ["ring", 0.24, 0,
        q("skull", "ring", 1.6, 0.55, 0.6, 1.1, DUSK, { n: 4, r0: 1.5, r1: 1.5, turns: 0.25 }),
        q("note", "wheel", 1.6, 0.4, 0.4, 0.6, VIOLET, { n: 8, r0: 1.7, r1: 0.1, d: 0.1 }),
        q("ring", "stay", 1.4, 2.4, 0.2, 0.5, DUSK, { d: 0.2, pitch: 0.4 })],
    "hollow-chime": ["pray", 0.1, 0,
        q("orb", "yoyo", 1.2, 0.5, 0.7, 0.9, SKY),
        q("ring", "stay", 1.2, 1.6, 0.3, 0.5, SKY, { d: 0.1 })],
    "hollow-peal": ["ring", 0.16, 0,
        q("bell", "shake", 2.1, 0.8, 0.8, 0.7, SKY, { r0: 0.15 }),
        q("drop", "yoyo", 1.2, 0.35, 0.35, 0.9, SKY, { n: 4, stag: 0.06 })],
    "hollow-knell": ["ring", 0.24, 0,
        q("bell", "drop", 1.3, 1.7, 1.7, 0.8, DUSK, { h: 2.2, q: 0.28 }),
        q("ribbon", "yoyo", 1.2, 0.8, 0.8, 0.9, SKY, { n: 3, stag: 0.07, d: 0.24 }),
        q("skull", "stay", 1.4, 1.4, 0.2, 0.7, DUSK, { d: 0.26 })],
    "requiem": ["ring", 0.08, 0.07,
        q("rune", "stay", 1.2, 0.4, 1.3, 0.8, VIOLET, { roll: 1.6 }),
        q("note", "cross", 1.9, 0.5, 0.5, 0.9, VIOLET, { at: "foes", n: 4, stag: 0.08, wide: 1.2, arc: 0.4 })],
    "great-requiem": ["ring", 0.14, 0.07,
        q("bell", "swing", 2.0, 1.2, 1.2, 1.1, VIOLET, { at: "foes", len: 1.4, amp: 0.8, turns: 1.4 }),
        q("rune", "drop", 0.9, 1.4, 1.2, 0.9, DUSK, { h: 1.8, q: 0.3, roll: -1.6 }),
        q("ring", "stay", 1.2, 0.3, 2.0, 0.6, VIOLET, { n: 2, stag: 0.15, d: 0.2 })],
    "recall-chant": ["pray", 0, 0,
        q("rune", "stay", 0.9, 0.3, 1.6, 1.1, GOLD, { at: "party", roll: 1.5 }),
        q("note", "ring", 0.4, 0.3, 0.3, 1.1, GOLD, { at: "party", n: 6, r0: 1.4, r1: 0.4, turns: 0.8, climb: 1.8 })],
    "sanctuary-bell": ["ring", 0.06, 0.05,
        q("bell", "swing", 2.1, 0.9, 0.9, 1.0, GREEN, { at: "foes", len: 1.1, amp: 0.6, turns: 1.5 }),
        q("ribbon", "float", 0.6, 0.7, 0.4, 0.9, GREEN, { h: 1.8, n: 2, r0: 0.4 })],
    "lullaby": ["pray", 0.1, 0.05,
        q("moon", "float", 1.6, 0.9, 1.3, 1.2, SKY, { at: "foes", h: 0.5, r0: 0.3 }),
        q("note", "sift", 0.9, 0.3, 0.3, 1.1, SKY, { n: 3, h: 1.4, r0: 0.4 })],
    "mercy-hymn": ["pray", 0, 0,
        q("note", "float", 0.5, 0.22, 0.25, 1.0, GOLD, { at: "line", n: 2, h: 1.3, r0: 0.2, stag: 0.15 }),
        q("wings", "stay", 1.1, 0.4, 1.1, 1.0, WHITE, { at: "party" })],
    "mercy-psalm": ["pray", 0, 0,
        q("ribbon", "ring", 0.6, 0.8, 0.8, 1.1, GOLD, { at: "party", n: 2, r0: 1.4, r1: 1.0, turns: 0.9, climb: 0.7 }),
        q("note", "wheel", 1.1, 0.3, 0.3, 1.0, GREEN, { at: "party", n: 7, r0: 0.2, r1: 1.5, turns: 0.2 }),
        q("canopy", "stay", 0.8, 0.5, 1.4, 1.0, GREEN, { at: "party" })],
    "mercy-mass": ["pray", 0, 0,
        q("bell", "swing", 1.5, 0.7, 0.7, 1.2, GOLD, { at: "party", len: 0.9, amp: 0.5, turns: 1.5 }),
        q("wings", "grow", 1.0, 0.35, 0.4, 1.1, WHITE, { at: "line", h: 0.6, d: 0.15 }),
        q("spark", "sift", 0.4, 0.14, 0.14, 1.2, GOLD, { at: "line", n: 4, h: 1.6, r0: 0.35 })],
    "dirge": ["pray", 0.08, 0.05,
        q("skull", "grow", 1.5, 0.8, 1.1, 0.9, VIOLET, { h: 1.6, q: 0.5 }),
        q("note", "sift", 0.6, 0.4, 0.4, 1.0, DUSK, { at: "foes", n: 5, h: 2.2, r0: 1.4 })],
    "black-dirge": ["pray", 0.22, 0.04,
        q("moon", "drop", 1.6, 2.2, 2.6, 1.2, DUSK, { at: "foes", h: 1.4, q: 0.4 }),
        q("feather", "sift", 0.5, 0.45, 0.45, 1.1, DUSK, { n: 4, h: 2.0 }),
        q("ring", "stay", 0.3, 4.2, 0.4, 0.8, VIOLET, { at: "foes", d: 0.15 })],
    "the-last-note": ["ring", 0.32, 0,
        q("note", "stay", 1.5, 2.4, 0.2, 0.34, WHITE, { roll: -1 }),
        q("ring", "stay", 1.4, 0.1, 3.6, 0.5, WHITE, { d: 0.34, pitch: 0.3 }),
        q("feather", "float", 1.2, 0.5, 0.3, 1.0, WHITE, { h: 1.4, r0: 0.2, d: 0.36 })],
    "knell-blow": ["toll", 0, 0,
        q("bell", "shake", 1.3, 1.1, 1.2, 0.5, GOLD, { r0: 0.22 }),
        q("ring", "stay", 1.3, 0.3, 1.8, 0.6, VIOLET, { d: 0.06, pitch: 0.6 })],
    "tolling-blow": ["toll", 0.02, 0,
        q("bell", "swing", 1.3, 1.2, 1.2, 0.8, GOLD, { len: 1.3, amp: 1.0, turns: 1 }),
        q("ring", "stay", 1.3, 0.3, 2.0, 0.5, VIOLET, { n: 3, stag: 0.13 }),
        q("note", "wheel", 1.4, 0.3, 0.3, 0.7, VIOLET, { n: 5, r0: 0.4, r1: 1.4, d: 0.05 })],
    "last-knell": ["toll", 0.2, 0,
        q("bell", "stay", 1.4, 2.6, 0.9, 0.3, DUSK),
        q("skull", "shake", 1.5, 0.9, 1.6, 0.7, VIOLET, { d: 0.22, r0: 0.25 }),
        q("shards", "wheel", 1.4, 0.3, 0.4, 0.8, GOLD, { n: 7, r0: 0.4, r1: 1.8, fall: 1.4, d: 0.24, roll: 5 })],
    "grave-swing": ["toll", 0.05, 0.08,
        q("bell", "cross", 1.2, 0.9, 0.9, 0.6, VIOLET, { at: "foes", wide: 1.4, arc: -0.4, roll: 5 }),
        q("ring", "stay", 1.1, 0.2, 1.3, 0.5, VIOLET, { d: 0.05 })],
    "funeral-swing": ["toll", 0.06, 0.08,
        q("skull", "cross", 1.4, 0.7, 0.8, 0.8, DUSK, { at: "foes", n: 3, stag: 0.09, wide: 1.5, arc: 0.5 }),
        q("bell", "drop", 1.2, 0.6, 0.6, 0.6, GOLD, { h: 1.4, q: 0.2 })],
    "great-knell": ["toll", 0.22, 0.03,
        q("bell", "drop", 1.6, 2.6, 2.6, 1.0, GOLD, { at: "foes", h: 2.4, q: 0.22 }),
        q("ring", "stay", 0.4, 0.5, 5.0, 0.7, GOLD, { at: "foes", n: 3, stag: 0.12, d: 0.22 }),
        q("eye", "stay", 1.6, 0.2, 0.7, 0.6, VIOLET, { d: 0.26 })],

    // ------------------------------------------------------------ Mender
    "ash-ward": ["brace", 0, 0,
        q("canopy", "stay", 0.9, 0.4, 1.4, 1.0, ASH, { at: "party", spin: 0.5 }),
        q("smoke", "ring", 0.4, 0.3, 0.4, 1.0, ASH, { at: "party", n: 4, r0: 1.1, r1: 0.7, turns: 0.6, climb: 0.9 })],
    "mend": ["cast", 0, 0,
        q("needle", "ring", 0.7, 0.35, 0.35, 0.9, WHITE, { at: "party", r0: 0.6, r1: 0.4, turns: 2, climb: 0.7 }),
        q("orb", "float", 0.7, 0.2, 0.7, 0.9, GREEN, { at: "party", h: 0.5, r0: 0.02 })],
    "deep-mend": ["cast", 0, 0,
        q("ribbon", "wheel", 0.9, 0.7, 0.5, 1.0, GREEN, { at: "party", n: 3, r0: 1.1, r1: 0.1, turns: 0.4, face: 1 }),
        q("cross", "stay", 1.0, 0.2, 0.6, 0.8, WHITE, { at: "party", d: 0.35 })],
    "whole-mend": ["cast", 0, 0,
        q("feather", "ring", 0.4, 0.35, 0.35, 1.1, WHITE, { at: "party", n: 6, r0: 1.0, r1: 0.6, turns: 0.8, climb: 1.2 }),
        q("wings", "float", 0.8, 0.3, 1.2, 1.1, WHITE, { at: "party", h: 0.5, r0: 0.01, d: 0.2 }),
        q("ring", "stay", 0.3, 0.2, 1.7, 0.8, GREEN, { at: "party" })],
    "draw-out": ["cast", 0, 0,
        q("smoke", "float", 0.8, 0.7, 0.2, 0.9, ASH, { at: "party", n: 3, h: 1.1, r0: 0.3 }),
        q("orb", "ring", 0.8, 0.2, 0.1, 0.9, GREEN, { at: "party", n: 5, r0: 0.3, r1: 0.9, turns: 0.8, climb: 0.9 })],
    "clean-linen": ["cast", 0, 0,
        q("ribbon", "drop", 1.0, 0.8, 1.0, 1.0, WHITE, { at: "line", h: 1.2, q: 0.4 }),
        q("smoke", "float", 1.0, 0.4, 0.2, 0.9, ASH, { at: "line", h: 0.9, r0: 0.2, d: 0.25 }),
        q("ring", "stay", 0.3, 0.3, 1.6, 0.7, GREEN, { at: "party", d: 0.3 })],
    "field-dressing": ["cast", 0, 0,
        q("ribbon", "ring", 0.5, 0.35, 0.35, 1.0, WHITE, { at: "line", r0: 0.4, r1: 0.35, turns: 1.5, climb: 0.9 }),
        q("cross", "stay", 1.2, 0.05, 0.28, 0.7, GREEN, { at: "line", d: 0.3 })],
    "field-surgery": ["incise", 0, 0,
        q("needle", "cross", 0.9, 0.5, 0.5, 0.5, WHITE, { at: "party", n: 4, stag: 0.08, wide: 1.9, q: 1, arc: 0.4 }),
        q("cross", "drop", 0.9, 0.25, 0.3, 0.9, GREEN, { at: "line", h: 1, q: 0.35, d: 0.2 })],
    "field-hospital": ["cast", 0, 0,
        q("canopy", "drop", 0.9, 1.6, 1.8, 1.2, WHITE, { at: "party", h: 1.6, q: 0.35 }),
        q("lantern", "swing", 1.0, 0.25, 0.25, 1.1, GOLD, { at: "line", len: 0.5, amp: 0.4, turns: 1, d: 0.2 }),
        q("cross", "float", 1.2, 0.3, 1.0, 1.0, GREEN, { at: "party", h: 0.4, r0: 0.01, d: 0.25 })],
    "threshold-grace": ["cast", 0, 0,
        q("hand", "drop", 0.9, 0.6, 0.6, 1.1, WHITE, { at: "party", h: 1.3, q: 0.5, pitch: Math.PI }),
        q("rune", "stay", 0.6, 0.3, 1.3, 1.0, GOLD, { at: "party", roll: 0.8 })],
    "threshold-mercy": ["cast", 0, 0,
        q("beam", "stay", 0.9, 0.4, 1.0, 1.1, GOLD, { at: "party", n: 1, pitch: Math.PI / 2 }),
        q("wings", "drop", 1.0, 0.8, 1.1, 1.1, GOLD, { at: "party", h: 1.4, q: 0.6 }),
        q("feather", "sift", 0.3, 0.3, 0.3, 1.2, WHITE, { at: "party", n: 5, h: 1.7, r0: 0.9 })],
    "rebuke": ["cast", 0.06, 0,
        q("cross", "fly", 1.4, 0.7, 0.9, 0.55, WHITE, { q: 0.3 }),
        q("spark", "stay", 1.4, 0.2, 1.5, 0.4, WHITE, { d: 0.14, roll: 2 })],
    "bright-rebuke": ["cast", 0.12, 0,
        q("lantern", "stay", 1.5, 0.5, 0.6, 0.6, GOLD, { at: "self" }),
        q("beam", "beam", 1.4, 2.0, 2.4, 0.55, WHITE, { q: 0.2 }),
        q("cross", "stay", 1.5, 0.4, 1.7, 0.7, GOLD, { d: 0.12 })],
    "cauterise": ["incise", 0, 0,
        q("needle", "fly", 1.2, 0.8, 0.8, 0.35, EMBER, { q: 0.35, aim: 1 }),
        q("smoke", "float", 1.2, 0.2, 0.7, 0.9, WHITE, { h: 1.0, r0: 0.15, d: 0.1 }),
        q("spark", "shake", 1.2, 0.5, 0.2, 0.4, EMBER, { d: 0.1 })],
    "clean-flame": ["cast", 0.1, 0,
        q("ring", "grow", 1.2, 1.1, 1.1, 0.7, WHITE, { h: 1.2, q: 0.9 }),
        q("pillar", "stay", 1.0, 0.3, 1.3, 0.8, ASH, { d: 0.08, spin: 4 })],
    "lamp-of-the-dead": ["cast", 0.26, 0,
        q("lantern", "drop", 1.7, 1.2, 1.2, 1.1, GOLD, { h: 1.6, q: 0.24 }),
        q("skull", "ring", 1.2, 0.4, 0.4, 1.0, WHITE, { n: 4, r0: 0.4, r1: 1.5, turns: 0.7, d: 0.26 }),
        q("sun", "stay", 1.5, 0.3, 2.2, 0.6, GOLD, { d: 0.26, roll: -1 })],
    "vigil": ["pray", 0, 0,
        q("eye", "stay", 1.5, 0.3, 0.9, 1.2, ASH, { at: "party" }),
        q("moon", "ring", 0.9, 0.25, 0.25, 1.2, WHITE, { at: "party", n: 4, r0: 1.6, r1: 1.4, turns: 0.5 })],
    "morning": ["pray", 0, 0,
        q("sun", "grow", 1.3, 1.1, 1.3, 1.3, GOLD, { at: "party", h: 1.5, q: 0.7, roll: 0.4 }),
        q("beam", "wheel", 1.0, 0.5, 0.6, 1.0, GOLD, { at: "party", n: 7, r0: 0.7, r1: 1.6, face: 1, d: 0.25 }),
        q("feather", "float", 0.3, 0.2, 0.2, 1.2, WHITE, { at: "line", h: 1.4 })],
    "smoke-lash": ["whirl", 0, 0,
        q("lantern", "swing", 1.1, 0.8, 0.8, 0.5, FIRE, { len: 1.8, amp: 1.2, turns: 0.5 }),
        q("smoke", "wheel", 1.1, 0.4, 0.8, 0.8, SMOKE, { n: 4, r0: 0.1, r1: 0.9, d: 0.1 })],
    "ash-lash": ["whirl", 0, 0,
        q("lantern", "yoyo", 1.2, 0.8, 0.8, 0.6, SMOKE),
        q("smoke", "sift", 0.8, 0.6, 0.8, 1.0, ASH, { n: 3, h: 1.5, d: 0.15 }),
        q("ring", "stay", 1.2, 0.3, 1.5, 0.5, SMOKE, { d: 0.2, pitch: 0.7 })],
    "pyre-lash": ["whirl", 0.12, 0,
        q("lantern", "drop", 1.1, 1.3, 1.3, 0.45, FIRE, { h: 1.8, q: 0.26 }),
        q("shards", "wheel", 1.0, 0.25, 0.3, 0.8, EMBER, { n: 8, r0: 0.2, r1: 1.6, fall: 1.3, d: 0.12, roll: 6 }),
        q("pillar", "stay", 1.0, 0.3, 1.5, 0.8, FIRE, { d: 0.14, spin: 4 })],
    "smoke-ring": ["whirl", 0.05, 0.08,
        q("lantern", "ring", 1.1, 0.7, 0.7, 0.8, FIRE, { at: "foes", r0: 1.0, r1: 2.6, turns: 1, ph: 0.5 }),
        q("smoke", "stay", 1.1, 0.2, 1.1, 0.7, SMOKE, { d: 0.05, roll: 1.5 })],
    "low-pall": ["whirl", 0.1, 0.06,
        q("smoke", "cross", 0.4, 1.1, 1.5, 1.1, SMOKE, { at: "foes", n: 4, stag: 0.1, wide: 1.6, q: 1.3 }),
        q("eye", "stay", 1.3, 0.1, 0.5, 0.6, GREEN, { d: 0.15 })],
    "burning-pall": ["whirl", 0.14, 0.05,
        q("smoke", "drop", 0.9, 1.2, 1.7, 1.1, EMBER, { h: 1.7, q: 0.4 }),
        q("lantern", "cross", 1.9, 0.8, 0.8, 0.7, FIRE, { at: "foes", wide: 1.5, arc: -0.6, roll: 2 }),
        q("burst", "stay", 0.6, 0.2, 1.3, 0.7, FIRE, { d: 0.2, spin: 6 })],

    // ------------------------ Two heroes or three together (combos.tab)
    "threefold-ruin": ["smash", 0.3, 0.01,
        q("sun", "wheel", 1.7, 0.9, 0.9, 0.4, FIRE, { at: "foes", r0: 2.4, r1: 0.1, ph: 0.6, roll: 4 }),
        q("coil", "wheel", 1.7, 0.8, 0.8, 0.4, SKY, { at: "foes", r0: 2.4, r1: 0.1, ph: 0.9, spin: 8 }),
        q("sword", "drop", 1.6, 2.2, 2.2, 0.9, WHITE, { at: "foes", h: 2.8, q: 0.34 }),
        q("pillar", "grow", 1.0, 1.2, 1.7, 0.9, FIRE, { d: 0.3, h: 1.8, spin: 5 }),
        q("ring", "stay", 0.3, 0.5, 5.5, 0.9, GOLD, { at: "foes", d: 0.3 })],
    "firestorm": ["ring", 0.1, 0.07,
        q("pillar", "cross", 1.0, 1.2, 1.5, 1.1, FIRE, { at: "foes", n: 3, stag: 0.12, wide: 1.8, q: 1, spin: 8 }),
        q("ribbon", "cross", 1.5, 1.5, 1.8, 0.9, EMBER, { at: "foes", n: 2, stag: 0.2, wide: 2.2, arc: 0.6, q: 1 })],
    "falling-embers": ["cast", 0.3, 0.02,
        q("burst", "stay", 2.9, 0.3, 2.4, 0.5, FIRE, { at: "foes", spin: 5 }),
        q("spark", "sift", 0.4, 0.3, 0.12, 1.2, EMBER, { n: 6, h: 2.6, r0: 0.8, turns: 0.7, stag: 0.05, d: 0.12 }),
        q("smoke", "stay", 0.4, 0.3, 1.2, 0.9, EMBER, { d: 0.32 })],
    "thunderhead": ["ring", 0.2, 0.06,
        q("smoke", "spread", 2.7, 1.2, 1.7, 1.3, STEEL, { at: "foes", n: 5 }),
        q("fork", "stay", 1.4, 1.5, 1.5, 0.4, WHITE, { d: 0.2, blink: 1 }),
        q("drop", "drop", 0.3, 0.12, 0.12, 0.5, SKY, { n: 5, ring: 0.8, stag: 0.07, h: 2.4, q: 1, d: 0.2 })],
    "lightning-rod": ["thrust", 0.26, 0,
        q("sword", "fly", 1.2, 1.3, 1.3, 1.0, STEEL, { q: 0.18, arc: 0.5 }),
        q("fork", "stay", 2.0, 2.2, 2.4, 0.45, WHITE, { d: 0.26, blink: 1 }),
        q("coil", "stay", 1.0, 0.4, 1.6, 0.6, SKY, { d: 0.3, spin: 9 })],
    "white-heat": ["cast", 0.3, 0,
        q("orb", "stay", 1.3, 2.4, 0.5, 0.34, FIRE, { spin: 6 }),
        q("coil", "stay", 1.3, 1.9, 0.5, 0.34, SKY, { spin: -9 }),
        q("spark", "stay", 1.3, 0.3, 3.2, 0.4, WHITE, { d: 0.32, roll: 1 }),
        q("orb", "stay", 1.3, 0.4, 2.0, 0.7, WHITE, { d: 0.32 })],
    "morning-cross": ["attack", 0.16, 0.04,
        q("slash", "stay", 1.6, 1.2, 4.0, 0.45, GOLD, { at: "foes", pitch: 1.57 }),
        q("slash", "stay", 1.6, 1.2, 4.6, 0.45, WHITE, { at: "foes", d: 0.14 }),
        q("cross", "stay", 1.6, 0.5, 2.8, 1.0, WHITE, { at: "foes", d: 0.22 }),
        q("beam", "stay", 1.3, 0.9, 1.3, 0.6, GOLD, { d: 0.18, pitch: Math.PI / 2 })],
    "dead-star": ["cast", 0.32, 0.01,
        q("sun", "stay", 1.7, 2.6, 0.3, 0.5, EMBER, { at: "foes", roll: -4 }),
        q("shards", "wheel", 1.7, 0.4, 0.1, 0.6, FIRE, { at: "foes", n: 10, r0: 3.4, r1: 0.1, turns: 0.4 }),
        q("vortex", "stay", 1.7, 0.3, 3.4, 0.9, DUSK, { at: "foes", d: 0.4, roll: -6 })],
    "silent-wave": ["chop", 0.1, 0.07,
        q("moon", "cross", 1.4, 2.0, 2.4, 0.8, DUSK, { at: "foes", wide: 2.0, roll: -2, q: 0.9 }),
        q("note", "shake", 1.7, 0.5, 0.05, 0.4, VIOLET, { r0: 0.1 }),
        q("ring", "stay", 0.9, 0.3, 1.8, 0.7, DUSK, { d: 0.12 })],
    "borrowed-face": ["incise", 0.32, 0,
        q("hand", "wheel", 1.5, 0.5, 0.5, 0.5, WHITE, { n: 2, r0: 1.2, r1: 0.6 }),
        q("eye", "shake", 1.6, 0.6, 1.4, 0.5, ROSE, { r0: 0.05 }),
        q("shards", "wheel", 1.6, 0.3, 0.2, 0.7, ROSE, { n: 7, r0: 0.3, r1: 1.5, d: 0.32, fall: 1 }),
        q("needle", "fly", 1.4, 1.0, 1.0, 0.5, BLOOD, { q: 0.25, aim: 1, d: 0.2 })],
    "last-rites": ["pray", 0.3, 0,
        q("cross", "drop", 1.6, 1.4, 1.4, 1.1, GOLD, { h: 2.0, q: 0.28 }),
        q("bell", "swing", 1.9, 0.6, 0.6, 1.0, DUSK, { len: 1.6, amp: 0.7, turns: 1.2 }),
        q("skull", "float", 1.0, 0.4, 0.8, 1.0, WHITE, { d: 0.3, h: 1.6, r0: 0.1 }),
        q("rune", "stay", 0.9, 1.7, 0.4, 0.8, VIOLET, { roll: 2 })],
    "many-hands": ["push", 0, 0,
        q("hand", "ring", 0.8, 0.35, 0.35, 1.2, GOLD, { at: "party", n: 8, r0: 1.8, r1: 1.0, turns: 0.5 }),
        q("ribbon", "wheel", 1.0, 0.5, 0.4, 1.1, WHITE, { at: "party", n: 5, r0: 1.4, r1: 0.3, turns: 0.3, face: 1 }),
        q("ring", "stay", 0.3, 0.3, 2.6, 0.9, GREEN, { at: "party", d: 0.2 })],
    "hearth-wall": ["brace", 0, 0,
        q("shield", "drop", 1.0, 0.45, 0.45, 1.2, GOLD, { at: "line", h: 1.6, q: 0.25 }),
        q("pillar", "spread", 0.6, 0.4, 0.6, 1.1, FIRE, { at: "party", n: 5, stag: 0.05, spanBy: 1.8, d: 0.2, spin: 3 })],
};

const FOE = {
    // ---------------------------------------------- The monsters' own
    "bite": ["attack", 0, 0,
        q("fang", "drop", 1.0, 0.9, 0.9, 0.4, [1.1, 1.0, 0.85], { h: 0.6, q: 0.3 })],
    "rend": ["attack", 0, 0,
        q("fang", "cross", 1.1, 0.8, 1.1, 0.35, BLOOD, { wide: 0.6, tilt: -0.8 }),
        q("drop", "sift", 0.3, 0.12, 0.14, 0.8, BLOOD, { n: 4, h: 0.9, r0: 0.2, d: 0.12 })],
    "maul": ["smash", 0, 0,
        q("spike", "stay", 0.6, 0.4, 1.4, 0.5, GOLD),
        q("smoke", "wheel", 0.4, 0.2, 0.5, 0.7, GOLD, { n: 4, r0: 0.1, r1: 1.0 })],
    "coil": ["attack", 0, 0,
        q("coil", "stay", 0.9, 1.5, 0.6, 0.6, GREEN, { spin: 9 })],
    "latch": ["attack", 0, 0,
        q("fang", "shake", 1.1, 0.7, 0.7, 0.5, ROSE, { r0: 0.15 }),
        q("drop", "yoyo", 1.0, 0.2, 0.2, 0.7, BLOOD, { n: 3, stag: 0.07, d: 0.1 })],
    "screech": ["cast", 0, 0,
        q("ring", "fly", 1.3, 0.4, 1.3, 0.5, VIOLET, { n: 3, stag: 0.1, q: 0.6, pitch: 0.2 }),
        q("spark", "shake", 1.5, 0.6, 0.2, 0.5, VIOLET, { r0: 0.3 })],
    "dust-wing": ["cast", 0, 0,
        q("smoke", "fly", 1.1, 0.4, 1.0, 0.8, [1.25, 1.15, 0.75], { n: 3, stag: 0.08, q: 0.5 }),
        q("feather", "sift", 0.5, 0.25, 0.25, 0.9, [1.25, 1.15, 0.75], { n: 3, h: 1.0 })],
    // the dark passenger's
    "into-the-wall": ["cast", 0, 0,
        q("smoke", "sift", 1.2, 0.9, 0.4, 0.8, DUSK, { n: 4, h: 0.8, r0: 0.4, at: "self" }),
        q("vortex", "stay", 1.1, 1.6, 0.1, 0.6, DUSK, { roll: 5, at: "self" })],
    "long-reach": ["attack", 0, 0,
        q("fang", "fly", 1.4, 0.7, 1.3, 0.45, DUSK, { q: 0.4, aim: 1 }),
        q("drop", "sift", 1.2, 0.12, 0.14, 0.8, BLOOD, { n: 3, h: 0.9, r0: 0.2, d: 0.2 })],
    "ride-along": ["cast", 0, 0,
        q("eye", "grow", 1.8, 0.3, 0.8, 0.6, VIOLET, {}),
        q("smoke", "yoyo", 1.1, 0.5, 0.7, 0.9, DUSK, { n: 3, stag: 0.09 })],
};

const WEAPONS = {
    blade: ["attack", 0, 0,
        q("slash", "stay", 1.35, 1.1, 2.2, 0.42, STEEL, { spin: -8, pitch: 0.1 })],
    axe: ["chop", 0, 0,
        q("axe", "wheel", 1.2, 1.1, 1.1, 0.35, GOLD, { r0: 0.9, r1: 0.3, turns: 0.4, ph: 0.45, roll: 9 }),
        q("shards", "wheel", 1.1, 0.16, 0.22, 0.5, GOLD, { n: 4, r0: 0.1, r1: 1.0, fall: 0.9, d: 0.08 })],
    maul: ["smash", 0, 0,
        q("spike", "stay", 0.7, 0.7, 1.9, 0.5, GOLD),
        q("ring", "stay", 0.2, 0.5, 2.8, 0.6, GOLD),
        q("shards", "drop", 0.6, 0.9, 1.0, 0.7, STEEL, { h: 0.7, q: 1 })],
    spear: ["thrust", 0, 0,
        q("spear", "fly", 1.25, 1.4, 1.4, 0.4, STEEL, { q: 0.35, aim: 1 }),
        q("ring", "stay", 1.2, 0.15, 1.1, 0.35, STEEL, { pitch: 0.3, d: 0.05 })],
    rapier: ["fence", 0, 0,
        q("needle", "wheel", 1.35, 0.7, 0.8, 0.28, WHITE, { n: 3, r0: 0.9, r1: 0.05, ph0: 0.05, face: 1, yaw: Math.PI, stag: 0.09 }),
        q("spark", "blink", 1.3, 0.35, 0.35, 0.36, GOLD, { jumps: 3, r0: 0.35 })],
    knives: ["flurry", 0, 0,
        q("arc", "cross", 1.4, 0.8, 1.1, 0.26, GREEN, { wide: 0.8, tilt: -0.9, spin: -9 }),
        q("arc", "cross", 1.4, 0.8, 1.1, 0.26, GREEN, { wide: 0.8, tilt: -0.9, dir: -1, yaw: Math.PI, spin: 9, d: 0.12 })],
    scalpel: ["incise", 0, 0,
        q("beam", "blink", 1.35, 0.2, 1.1, 0.3, WHITE, { n: 3, stag: 0.07, r0: 0.18, jumps: 2 }),
        q("drop", "sift", 1.2, 0.3, 0.3, 0.6, BLOOD, { n: 4, h: 0.9, r0: 0.25, d: 0.16 })],
    bow: ["shoot", 0.13, 0,
        q("arrow", "fly", 1.3, 1.9, 1.5, 0.55, [1.2, 1.15, 0.75], { q: 0.24, arc: 0.18, aim: 1 }),
        q("ring", "stay", 1.3, 0.1, 0.9, 0.35, WHITE, { d: 0.13 })],
    // Thrown to spin flat, as a slicer is: out wide, through the row in one
    // sweep, round and home to the hand.  Each is cut by a thin line.
    boomerang: ["throw", 0.2, 0.13,
        q("boomerang", "slice", 1.25, 0.62, 0.62, 0.95, [1.25, 1.25, 1.1], { at: "foes", roll: -34, lay: 1.05 }),
        q("beam", "stay", 1.25, 0.1, 0.02, 0.2, WHITE, { d: 0.2, long: 0.8, roll: -0.6 })],
    "great-boomerang": ["hurl", 0.24, 0.15,
        q("greatboomerang", "slice", 1.2, 0.95, 0.95, 1.05, [1.2, 1.25, 1.35], { at: "foes", roll: -25, lay: 1.0 }),
        q("beam", "stay", 1.2, 0.16, 0.03, 0.24, WHITE, { d: 0.24, long: 1.1, roll: -0.5 }),
        q("shards", "wheel", 1.0, 0.16, 0.22, 0.5, STEEL, { n: 4, r0: 0.2, r1: 1.0, fall: 1.0, d: 0.26 })],
    staff: ["cast", 0.12, 0,
        q("orb", "fly", 1.3, 0.35, 0.7, 0.4, FIRE, { q: 0.32, arc: 0.3 }),
        q("burst", "stay", 1.25, 0.2, 1.7, 0.6, FIRE, { d: 0.12, spin: 4 })],
    wand: ["flick", 0.1, 0,
        q("spark", "fly", 1.4, 0.5, 0.6, 0.4, VIOLET, { n: 3, stag: 0.06, q: 0.28, arc: 0.7, roll: 9, gone: 1 }),
        q("fork", "stay", 1.3, 0.5, 0.7, 0.25, VIOLET, { d: 0.12, blink: 1 })],
    orb: ["push", 0.16, 0,
        q("orb", "yoyo", 1.3, 0.6, 0.9, 0.75, SKY),
        q("vortex", "stay", 1.2, 0.2, 1.3, 0.45, SKY, { d: 0.16, roll: 7 })],
    handbell: ["ring", 0, 0,
        q("bell", "swing", 1.9, 0.6, 0.6, 0.7, GOLD, { len: 0.6, amp: 0.7, turns: 1.5 }),
        q("ring", "stay", 1.4, 0.2, 1.6, 0.5, ROSE, { n: 2, stag: 0.12, pitch: 0.2 })],
    "chime-staff": ["plant", 0.06, 0,
        q("note", "grow", 1.4, 0.5, 0.5, 0.8, VIOLET, { n: 3, ring: 0.6, stag: 0.07, h: 1.3 }),
        q("ring", "stay", 0.2, 0.3, 2.2, 0.6, VIOLET)],
    "bell-mace": ["toll", 0, 0,
        q("bell", "stay", 1.2, 0.7, 1.3, 0.35, GOLD, { roll: 3 }),
        q("canopy", "stay", 1.1, 0.3, 1.6, 0.6, VIOLET, { d: 0.05 })],
    beads: ["pray", 0.1, 0,
        q("orb", "ring", 1.2, 0.18, 0.18, 0.8, GREEN, { n: 9, r0: 1.4, r1: 0.3, turns: 0.8 }),
        q("sun", "stay", 1.2, 0.1, 0.9, 0.5, GREEN, { d: 0.25, roll: 1 })],
    censer: ["whirl", 0, 0,
        q("lantern", "swing", 1.1, 0.7, 0.7, 0.45, GOLD, { len: 1.6, amp: 1.0, turns: 0.5 }),
        q("smoke", "float", 0.9, 0.3, 0.9, 0.9, SMOKE, { n: 2, h: 0.9, d: 0.12 })],
};

// What a hero's own strikes are with a bow in the hand, or something thrown:
// not a swing at arm's length, but a shot, or a throw that comes home.  Each is
// still known for the skill it is.
const arrow = (tint, o = {}) => q("arrow", "fly", 1.3, 1.9, 1.5, 0.55, tint, { q: 0.24, arc: 0.18, aim: 1, ...o });
const shaft = (tint, o = {}) => q("arrow", "drop", 1.0, 1.3, 1.3, 0.6, tint, { h: 3.0, q: 0.3, pitch: -Math.PI / 2, ...o });
const SHOT = {
    "cleave": [0.13, 0,
        arrow(STEEL),
        q("shards", "wheel", 1.2, 0.18, 0.3, 0.55, STEEL, { n: 5, r0: 0.1, r1: 1.2, fall: 0.8, d: 0.13, roll: 6 })],
    "deep-cleave": [0.13, 0,
        arrow(WHITE, { g0: 2.5, g1: 2.1, arc: 0.05 }),
        q("ring", "fly", 1.3, 0.3, 1.5, 0.5, GOLD, { n: 3, stag: 0.05, q: 0.3 }),
        q("beam", "beam", 1.3, 0.2, 0.9, 0.35, WHITE, { q: 0.24 })],
    "world-cleave": [0.2, 0,
        shaft(GOLD, { g0: 3.0, g1: 3.0, y: 1.4, life: 0.8, q: 0.25 }),
        q("ring", "stay", 0.2, 0.4, 3.4, 0.7, GOLD, { d: 0.2 }),
        q("shards", "wheel", 0.9, 0.35, 0.6, 0.8, GOLD, { n: 9, r0: 0.2, r1: 2.4, fall: 1.2, d: 0.2, roll: 5 })],
    "sunder": [0.13, 0,
        arrow(STEEL, { arc: 0.7 }),
        q("spike", "stay", 0.45, 0.4, 1.4, 0.5, GOLD, { d: 0.13 })],
    "break-plate": [0.18, 0,
        q("shield", "shake", 1.3, 1.1, 1.1, 0.24, STEEL, { r0: 0.15 }),
        arrow(WHITE, { g0: 2.2, g1: 2.0, arc: 0, q: 0.32 }),
        q("shards", "wheel", 1.3, 0.25, 0.4, 0.75, STEEL, { n: 8, r0: 0.2, r1: 1.7, fall: 1.4, d: 0.18, roll: 7 })],
    "break-gate": [0.22, 0,
        q("cage", "stay", 1.2, 1.7, 1.6, 0.24, STEEL),
        arrow(GOLD, { n: 3, stag: 0.05, g0: 1.8, g1: 1.8, arc: 0.1, q: 0.22 }),
        q("burst", "stay", 1.2, 0.3, 1.9, 0.5, GOLD, { d: 0.22, spin: 5 }),
        q("cage", "cross", 1.2, 1.5, 0.6, 0.6, STEEL, { d: 0.24, wide: 1.6, arc: 0.7, roll: 6, spin: 5 })],
    "wide-swing": [0.13, 0.06,
        arrow(STEEL, { g0: 1.6, g1: 1.4 }),
        q("spark", "stay", 1.2, 0.2, 0.9, 0.3, WHITE, { roll: 4, d: 0.13 })],
    "reaping-swing": [0.13, 0.07,
        q("arrow", "cross", 1.1, 1.8, 1.8, 0.6, GOLD, { at: "foes", n: 3, stag: 0.06, wide: 2.0, yaw: 0.01 }),
        arrow(STEEL, { g0: 1.6, g1: 1.4, arc: 0.6 }),
        q("feather", "wheel", 0.9, 0.25, 0.3, 0.8, GOLD, { n: 5, r0: 0.1, r1: 1.0, fall: -0.4, d: 0.13, roll: 5 })],
    "hew-the-root": [0.14, 0,
        arrow(GOLD, { y: 0.35, arc: 0.4, g0: 2.1, g1: 1.9 }),
        q("leaves", "sift", 0.8, 0.5, 0.7, 1.0, [1.2, 0.7, 0.35], { n: 3, h: 1.6, d: 0.17 }),
        q("ring", "stay", 0.15, 0.4, 2.8, 0.7, GOLD, { d: 0.14 })],
    "slipstep": [0.1, 0,
        q("arc", "cross", 1.1, 0.6, 0.9, 0.3, GREEN, { at: "self", wide: 0.8, spin: -11 }),
        arrow(GREEN, { q: 0.16, arc: 0, life: 0.4 })],
    "slipstream": [0.12, 0,
        arrow(GREEN, { n: 2, stag: 0.07, arc: 0.05 }),
        q("ribbon", "fly", 1.2, 0.8, 1.2, 0.5, GREEN, { q: 0.4, d: 0.03 }),
        q("arc", "wheel", 1.3, 0.9, 1.1, 0.5, GREEN, { n: 3, r0: 0.1, r1: 0.9, turns: 0.6, spin: 9, d: 0.12 })],
    "nowhere-step": [0.24, 0,
        q("smoke", "stay", 1.0, 1.0, 0.1, 0.35, SKY, { at: "self" }),
        // from every side but the one they are on
        q("arrow", "wheel", 1.4, 1.2, 1.2, 0.34, SKY, { n: 6, r0: 2.2, r1: 0.1, face: -1, yaw: Math.PI, stag: 0.02 }),
        q("spark", "stay", 1.3, 0.3, 1.7, 0.3, WHITE, { d: 0.26, roll: 3 })],
    "throat-cut": [0.12, 0,
        arrow(BLOOD, { y: 1.75, arc: 0, q: 0.2 }),
        q("drop", "sift", 0.4, 0.16, 0.2, 0.9, BLOOD, { n: 4, h: 1.3, r0: 0.15, d: 0.14 })],
    "second-smile": [0.12, 0,
        arrow(WHITE, { n: 2, stag: 0.12, y: 1.65, arc: 0.05, q: 0.2 }),
        q("moon", "stay", 1.55, 0.3, 1.2, 0.5, BLOOD, { pitch: -1.57, d: 0.24 })],
    "last-smile": [0.3, 0,
        q("eye", "stay", 1.9, 0.9, 1.1, 0.45, WHITE),
        arrow(BLOOD, { d: 0.18, q: 0.24, arc: 0, y: 1.8, g0: 2.2 }),
        q("skull", "float", 1.6, 0.5, 0.9, 0.9, BLOOD, { h: 0.9, r0: 0.1, d: 0.34 })],
    // every arrow lit
    "knife-rain": [0.24, 0.05,
        shaft(FIRE, { n: 3, ring: 0.4, stag: 0.05, h: 2.8, q: 0.36 }),
        q("burst", "stay", 0.8, 0.2, 1.5, 0.7, FIRE, { d: 0.24, spin: 4 }),
        q("ring", "stay", 0.15, 0.3, 1.9, 0.55, EMBER, { d: 0.26 })],
    "knife-storm": [0.16, 0.05,
        shaft(GREEN, { n: 6, ring: 0.7, stag: 0.05, h: 3.2, g0: 1.1, g1: 1.1 }),
        q("arrow", "cross", 1.7, 1.4, 1.4, 0.6, STEEL, { at: "foes", n: 3, stag: 0.1, wide: 1.8, tilt: -0.2 }),
        q("vortex", "stay", 1.3, 0.4, 1.8, 0.7, GREEN, { at: "foes", roll: -8, d: 0.1 })],
    "vanishing-stroke": [0.3, 0,
        q("smoke", "stay", 0.9, 0.9, 1.3, 0.4, SKY, { at: "self" }),
        // nobody sees the arrow, only its line
        q("beam", "beam", 1.4, 0.15, 0.5, 0.3, WHITE, { d: 0.26, q: 0.12 }),
        q("arrow", "shake", 1.35, 1.2, 1.2, 0.5, WHITE, { d: 0.3, r0: 0.08 }),
        q("feather", "sift", 0.6, 0.35, 0.35, 0.9, WHITE, { n: 3, h: 1.6, d: 0.2 })],
    "phantom-rend": [0.12, 0,
        arrow(VIOLET, { n: 2, stag: 0.05, arc: 0.4 }),
        q("eye", "stay", 1.5, 0.2, 0.9, 0.4, VIOLET, { d: 0.2 })],
    "phantom-flense": [0.16, 0,
        q("arrow", "wheel", 1.35, 1.0, 1.0, 0.45, VIOLET, { n: 5, r0: 1.9, r1: 0.1, face: -1, yaw: Math.PI, stag: 0.04 }),
        q("hand", "wheel", 1.3, 0.35, 0.5, 0.6, DUSK, { n: 3, r0: 0.4, r1: 1.2, turns: 0.3, d: 0.2 })],
    "phantom-host": [0.16, 0,
        q("eye", "ring", 1.6, 0.4, 0.4, 0.9, DUSK, { n: 5, r0: 1.7, r1: 1.2, turns: 0.4 }),
        arrow(VIOLET, { n: 6, stag: 0.05, arc: 0.8, g0: 1.4, g1: 1.3 }),
        q("skull", "stay", 1.5, 0.4, 1.8, 0.5, VIOLET, { d: 0.45 })],
};

// "it" is what is thrown, a light one or a heavy: it goes out and round and is
// caught again.  The phantoms' never leaves the hand, only its likeness does.
const threw = (it, k) => {
    const out = (tint, o = {}) => q(it, "slice", 1.25, 0.62 * k, 0.62 * k, 1.0, tint, { at: "foes", roll: -34 / k, lay: 1.05, ...o });
    const ghost = (tint, o = {}) => q(it, "yoyo", 1.3, 0.6 * k, 0.6 * k, 0.75, tint, { roll: -26, ...o });
    return {
        "cleave": [0.2, 0,
            out(STEEL),
            q("shards", "wheel", 1.2, 0.18, 0.3, 0.55, STEEL, { n: 5, r0: 0.1, r1: 1.2, fall: 0.8, d: 0.2, roll: 6 })],
        "deep-cleave": [0.22, 0,
            out(WHITE, { g0: 0.8 * k, g1: 0.8 * k }),
            q("slash", "stay", 1.3, 0.6, 2.4, 0.4, WHITE, { pitch: 0.7, d: 0.22 }),
            q("ring", "stay", 1.2, 0.4, 2.2, 0.5, GOLD, { d: 0.24, pitch: 0.2 })],
        "world-cleave": [0.3, 0,
            out(GOLD, { g0: 0.7 * k, g1: 0.95 * k, roll: -44 / k }),
            q("ring", "stay", 0.2, 0.4, 3.4, 0.7, GOLD, { d: 0.3 }),
            q("spark", "stay", 1.2, 0.4, 2.4, 0.3, WHITE, { d: 0.3, roll: 1.5 }),
            q("shards", "wheel", 0.9, 0.35, 0.6, 0.8, GOLD, { n: 9, r0: 0.2, r1: 2.4, fall: 1.2, d: 0.3, roll: 5 })],
        "sunder": [0.2, 0,
            out(STEEL, { y: 0.8 }),
            q("spike", "stay", 0.45, 0.5, 1.7, 0.55, GOLD, { d: 0.2 })],
        "break-plate": [0.22, 0,
            out(STEEL),
            q("shield", "shake", 1.3, 1.1, 1.1, 0.26, STEEL, { r0: 0.2 }),
            q("shards", "wheel", 1.3, 0.25, 0.4, 0.75, STEEL, { n: 8, r0: 0.3, r1: 1.5, fall: 1.6, d: 0.22, roll: 7 })],
        "break-gate": [0.26, 0,
            out(GOLD, { g0: 0.8 * k, g1: 0.8 * k }),
            q("cage", "stay", 1.2, 1.7, 1.6, 0.28, STEEL),
            q("cage", "cross", 1.2, 1.5, 0.6, 0.6, STEEL, { d: 0.26, wide: 1.6, arc: 0.7, roll: 6, spin: 5 }),
            q("smoke", "wheel", 0.5, 0.5, 1.2, 0.8, STEEL, { n: 4, r0: 0.2, r1: 1.4, d: 0.26 })],
        "wide-swing": [0.18, 0.11,
            out(STEEL),
            q("spark", "stay", 1.2, 0.2, 0.9, 0.3, WHITE, { roll: 4, d: 0.18 })],
        "reaping-swing": [0.18, 0.12,
            out(GOLD, { y: 0.8 }),
            q("moon", "stay", 0.9, 0.3, 1.2, 0.35, STEEL, { roll: -9, d: 0.18 }),
            q("feather", "wheel", 0.9, 0.25, 0.3, 0.8, GOLD, { n: 5, r0: 0.1, r1: 1.0, fall: -0.4, d: 0.2, roll: 5 })],
        "hew-the-root": [0.22, 0,
            out(GOLD, { y: 0.4 }),
            q("leaves", "sift", 0.8, 0.5, 0.7, 1.0, [1.2, 0.7, 0.35], { n: 3, h: 1.6, d: 0.24 }),
            q("ring", "stay", 0.15, 0.4, 2.8, 0.7, GOLD, { d: 0.22 })],
        "slipstep": [0.16, 0,
            out(GREEN, { roll: -46 / k }),
            q("arc", "cross", 1.1, 0.6, 0.9, 0.3, GREEN, { at: "self", wide: 0.8, spin: -11 })],
        "slipstream": [0.18, 0,
            // one after itself
            out(GREEN),
            out([0.4, 0.8, 0.5], { d: 0.07, g0: 0.5 * k, g1: 0.5 * k, life: 0.93 }),
            q("ribbon", "cross", 1.0, 1.0, 1.4, 0.5, GREEN, { dir: -1, wide: 1.4, arc: 0.4, d: 0.18 })],
        "nowhere-step": [0.28, 0,
            out(SKY),
            q("smoke", "stay", 1.0, 1.0, 0.1, 0.35, SKY, { at: "self" }),
            q(it, "blink", 1.4, 0.5 * k, 0.5 * k, 0.5, SKY, { jumps: 4, r0: 1.1 }),
            q("spark", "stay", 1.3, 0.3, 1.8, 0.3, WHITE, { d: 0.28, roll: 2 })],
        "throat-cut": [0.18, 0,
            out(BLOOD, { y: 1.75 }),
            q("drop", "sift", 0.4, 0.16, 0.2, 0.9, BLOOD, { n: 4, h: 1.3, r0: 0.15, d: 0.2 })],
        "second-smile": [0.2, 0,
            // cut going out, and cut coming back
            out(WHITE, { y: 1.65 }),
            q("needle", "cross", 1.75, 0.8, 0.8, 0.2, WHITE, { wide: 1.2, d: 0.18 }),
            q("moon", "stay", 1.55, 0.5, 1.3, 0.5, BLOOD, { pitch: -1.57, d: 0.3 })],
        "last-smile": [0.32, 0,
            out(BLOOD, { y: 1.7 }),
            q("eye", "stay", 1.9, 0.9, 1.1, 0.45, WHITE),
            q("skull", "float", 1.6, 0.5, 0.9, 0.9, BLOOD, { h: 0.9, r0: 0.1, d: 0.34 })],
        "knife-rain": [0.2, 0.1,
            out(FIRE),
            q("burst", "stay", 0.9, 0.2, 1.5, 0.7, FIRE, { d: 0.2, spin: 4 }),
            q("ring", "stay", 0.15, 0.3, 1.9, 0.55, EMBER, { d: 0.22 })],
        "knife-storm": [0.18, 0.1,
            out(GREEN, { roll: -46 / k }),
            q(it, "ring", 1.6, 0.45 * k, 0.45 * k, 0.9, GREEN, { at: "foes", n: 4, r0: 0.6, r1: 2.6, turns: 1.4, roll: -20 }),
            q("vortex", "stay", 1.3, 0.4, 1.8, 0.7, GREEN, { at: "foes", roll: -8, d: 0.1 })],
        "vanishing-stroke": [0.3, 0,
            out(WHITE),
            q("smoke", "stay", 0.9, 0.9, 1.3, 0.4, SKY, { at: "self" }),
            q("needle", "cross", 1.4, 1.3, 1.3, 0.25, WHITE, { d: 0.26, wide: 1.4 }),
            q("feather", "sift", 0.6, 0.35, 0.35, 0.9, WHITE, { n: 3, h: 1.6 })],
        "phantom-rend": [0.24, 0,
            ghost(VIOLET, { n: 2, stag: 0.08 }),
            q("eye", "stay", 1.5, 0.2, 0.9, 0.4, VIOLET, { d: 0.24 })],
        "phantom-flense": [0.2, 0,
            q(it, "wheel", 1.35, 0.5 * k, 0.5 * k, 0.5, VIOLET, { n: 5, r0: 1.7, r1: 0.1, turns: 0.4, roll: -20 }),
            q("hand", "wheel", 1.3, 0.35, 0.5, 0.6, DUSK, { n: 3, r0: 0.4, r1: 1.2, turns: 0.3, d: 0.2 })],
        "phantom-host": [0.24, 0,
            q("eye", "ring", 1.6, 0.4, 0.4, 0.9, DUSK, { n: 5, r0: 1.7, r1: 1.2, turns: 0.4 }),
            ghost(VIOLET, { n: 5, stag: 0.05, life: 0.6 }),
            q("skull", "stay", 1.5, 0.4, 1.8, 0.5, VIOLET, { d: 0.45 })],
    };
};

// Those by the skill and what it is done with: "cleave@bow".
export const FAR = Object.fromEntries([["bow", "shoot", SHOT], ["boomerang", "throw", threw("boomerang", 1)],
    ["great-boomerang", "hurl", threw("greatboomerang", 1.45)]]
    .flatMap(([kind, clip, moves]) => Object.entries(moves).map(([id, m]) => [id + "@" + kind, [clip, ...m]])));

const keyOf = (name) => String(name || "").toLowerCase().replace(/\s+/g, "-");

// A skill as it is done with what is in the hand: its own name when that is
// nothing to it.
export function doneWith(name, holds) {
    const key = keyOf(name) + "@" + holds;
    return FAR[key] ? key : name;
}

// What the game calls some of them on the page is not what they are called in
// its tables, and a monster's turn is sent by name.
const ALIAS = {
    "arc-lance": "ember-lance", "coal-burst": "cinder-burst", "soul-siphon": "hollow-chime",
    "enervation": "sanctuary-bell", "backlash": "requiem",
};

export const MOVES = { ...HERO, ...FOE, ...WEAPONS, ...FAR };
export const WEAPON_MOVES = WEAPONS, FOE_MOVES = FOE;

// "foe" when a monster does it: a maul is a weapon, and a blow of a beast's.
export function moveOf(name, foe = false) {
    const key = keyOf(name);
    if (foe && FOE[key]) return FOE[key];
    return MOVES[key] || MOVES[ALIAS[key]];
}

// Its parts alone, by id.
export const MOVE_FX = Object.fromEntries(Object.entries({ ...HERO, ...FOE }).map(([id, m]) => [id, m.slice(3)]));

// Whether it is all for the heroes, and nothing of it reaches a monster.
export function helps(name) {
    const m = moveOf(name);
    return !!m && m.slice(3).every((b) => b.at === "party" || b.at === "line" || b.at === "self");
}

// The colour it is remembered by, kept to what a light can be.
export function colourOf(name) {
    const m = moveOf(name);
    return m && m[3].t.map((v) => v / Math.max(...m[3].t));
}

// How a hero moves to do it, or undefined for what has no name.
export function moveClip(name) {
    const m = moveOf(name);
    return m && m[0];
}

// Those that are done from where the hero stands.
const STAYS = new Set(["shoot", "cast", "throw", "hurl", "flick", "push", "ring", "plant", "pray", "brace"]);
export const staysBack = (clip) => STAYS.has(clip);

// How long after the hand lets go each of n is struck, in the order they stand.
// The beaten must have time to come apart before the next turn.
// What is thrown has longer: the game waits for it (THROWSHOW, vaultfall.b).
export const LONGEST = 0.34, THROWN = 0.54;
export function reachOf(name, n) {
    const m = moveOf(name), [, reach, step] = m || ["", 0, 0];
    const each = n > 1 ? Math.min(step, ((flightOf(name) ? THROWN : LONGEST) - reach) / (n - 1)) : 0;
    return Array.from({ length: n }, (_, k) => reach + each * k);
}

// How long what is thrown is out of the hand, or 0 for a move that throws nothing.
export function flightOf(name) {
    const m = moveOf(name), part = m && m.slice(3).find((b) => b.p === "slice");
    return part ? part.life : 0;
}

// Every part of a move, as it is to be drawn from "time" on.  "ctx" says who is
// reached (targets: {x, z}), whose hand it leaves (from) and who stands by
// (heroes: x of each), and "one" is where the only hero it helps stands.
// small: before the heroes, where all is nearer the eye.
export function stageMove(name, ctx, time) {
    const m = moveOf(name, ctx.small);
    if (!m) return [];
    const targets = [...ctx.targets].sort((a, b) => a.x - b.x);
    const when = reachOf(name, targets.length), step = when.length > 1 ? when[1] - when[0] : 0;
    const xs = targets.map((t) => t.x), lo = Math.min(...xs), hi = Math.max(...xs);
    const z = targets.reduce((s, t) => s + t.z, 0) / targets.length;
    const from = ctx.from || [0, 1.2, 1.4], near = ctx.small || ctx.one !== undefined;
    const out = [];
    for (const b of m.slice(3)) {
        const places = b.at === "foes" ? [{ x: (lo + hi) / 2, z }]
            : b.at === "party" ? [ctx.one === undefined ? { x: 0, z: -0.35 } : { x: ctx.one, z: 1.2 }]
            : b.at === "line" ? (ctx.heroes || [0]).map((x) => ({ x, z: 1.2 }))
            : b.at === "self" ? [{ x: from[0], z: 0.7 }] : targets;
        const each = b.at === undefined ? step : 0;
        const span = b.spanBy || (b.at === "foes" ? (hi - lo) / 2 + (b.p === "spread" ? 0.5 : 0) : 0);
        const n = b.n || 1, size = ctx.small || (near && b.at === "party") ? 0.6 : 1;
        places.forEach((p, k) => {
            for (let i = 0; i < n; i++) {
                const a = i / n * TAU;
                const part = { mesh: b.m, i, ...b,
                    x: p.x + (b.ring ? Math.cos(a) * b.ring : 0), y: b.y * (ctx.small ? 0.85 : 1), z: p.z,
                    ph: (b.ph || b.ph0 || 0) + i / n, start: time + (b.d || 0) + each * k + (b.stag || 0) * (b.at === "line" ? k : i),
                    g0: b.g0 * size, g1: b.g1 * size, from, span, tint: b.t };
                if (b.wideBeam) part.long = Math.max(0.6, span);
                if (b.p === "slice") {
                    // Out past the first, in front of each, round past the last and home.
                    const a = targets[0], c = targets[targets.length - 1], w0 = when[0], w1 = when[when.length - 1];
                    part.knots = [[0, ...from], [w0 * 0.55, a.x - 0.8, b.y - 0.05, mix(from[2], a.z, 0.6)],
                        ...targets.map((t, j) => [when[j], t.x, b.y, t.z + 0.4]),
                        [mix(w1, b.life, 0.3), c.x + 0.9, b.y + 0.05, c.z + 1.0],
                        [mix(w1, b.life, 0.65), mix(c.x + 0.9, from[0], 0.5), b.y - 0.1, mix(c.z, from[2], 0.75)], [b.life, ...from]];
                }
                out.push(part);
            }
        });
    }
    return out;
}

// Where, how big, how turned and how strong a part is at a moment.
export function pose(b, time) {
    const age = time - b.start, u = clamp(age / b.life);
    const w = (PATHS[b.p] || PATHS.stay)(b, u, age);
    const size = mix(b.g0, b.g1, 1 - (1 - u) ** 3) * (w.s === undefined ? 1 : w.s);
    const out = u > 0.7 ? (1 - u) / 0.3 : 1;
    const f = (w.f === undefined ? 1 : w.f) * (b.p === "slice" ? 1 : out) *
        (b.blink ? (Math.sin(age * 63 + (b.i || 0) * 2) > -0.35 ? 1 : 0.15) : 1);
    return { x: b.x + (w.x || 0), y: b.y + (w.y || 0), z: b.z + (w.z || 0), size,
        yaw: (b.yaw || 0) + (w.yaw || 0) + age * (b.spin || 0), roll: (b.pitch || 0) + (w.r || 0) + age * (b.roll || 0),
        lay: b.lay || 0, long: w.long === undefined ? b.long || 0 : w.long, f, u };
}
