// A hero's cape or skirt on the battle stage, as cloth for the NeDO solver.
// The yoke over the shoulders, or the waist, is part of the gear and moves with
// the bones; what falls from it is a grid of points in gear_CALLING.bin (the
// parts named fall, row by row from the top), hung by its first row and kept off the body, which is
// told as limbs: pairs of points, each with how thick the body is there.
import { PARTS } from "./gear.js?v=5";

// What falls, and how much nearer the body than a cape it may come.
const FALLS = [["fall", 0], ["tunic_fall", 0.030], ["robe_fall", 0.005]].map(([p, near]) => [PARTS.indexOf(p), near]);
export const LIMBS = PARTS.length;
// How many the solver keeps the cloth off at once.
export const MAX_WEARERS = 5;

/** The cloth of a gear model standing at mx, mz, of size es and turned by yaw
 *  (a hero on the stage has their back to us), in its look's colours; null when
 *  nothing worn falls. */
export function capeOf(gear, look, mx, mz, es, yaw = Math.PI) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const [FALL, near] = FALLS.find(([p]) => look.has(p)) || [];
    if (FALL === undefined) return null;
    const dyes = look.get(FALL);
    // a breastplate stands further out than the body does
    const plate = ["chest", "chest_heavy"].some((p) => look.has(PARTS.indexOf(p))) ? 0.022 : 0;
    const v = gear.verts, fall = [], limbs = [];
    for (let i = 0; i < v.length / 16; i++) {
        const part = v[i * 16 + 6];
        if (part === FALL) fall.push(i);
        else if (part === LIMBS) limbs.push(i);
    }
    if (!fall.length) return null;
    const at = (i) => ({
        p: [mx + (v[i * 16] * cy + v[i * 16 + 2] * sy) * es, v[i * 16 + 1] * es, mz + (v[i * 16 + 2] * cy - v[i * 16] * sy) * es],
        bones: [0, 1, 2, 3].map((n) => [gear.skin[i * 10 + n], gear.skin[i * 10 + 4 + n]]).filter((b) => b[1] > 0),
        r: v[i * 16 + 7] * es,
    });
    const told = Math.round(v[fall[0] * 16 + 7]), cols = Math.abs(told);
    return {
        x: mx, part: FALL, round: told < 0, cols, rows: fall.length / cols, points: fall.map(at),
        colors: fall.map((i) => dyes[v[i * 16 + 8]]), limbs: limbs.map(at).map((l) => ({ ...l, r: l.r + (plate - near) * es })),
    };
}

/** Where the bones of an animation slot have carried a point. */
export function carried(point, bones, slot) {
    const out = [0, 0, 0], [x, y, z] = point.p;
    for (const [b, w] of point.bones) {
        const o = (slot * 14 + b) * 16;
        for (let r = 0; r < 3; r++)
            out[r] += w * (bones[o + r] * x + bones[o + 4 + r] * y + bones[o + 8 + r] * z + bones[o + 12 + r]);
    }
    return out;
}

/** What the solver needs of a wearer this step: where the first row hangs,
 *  how far that has gone since last, and where the limbs are. */
export function wear(cape, bones, slot) {
    const pins = cape.points.slice(0, cape.cols).map((p) => carried(p, bones, slot));
    const mid = [0, 1, 2].map((r) => pins.reduce((s, p) => s + p[r], 0) / pins.length);
    const was = cape.mid || [0, 1, 2].map((r) => cape.points.slice(0, cape.cols).reduce((s, p) => s + p.p[r], 0) / cape.cols);
    cape.mid = mid;
    return { pins, round: cape.round, shift: mid.map((x, r) => x - was[r]), limbs: cape.limbs.map((p) => [...carried(p, bones, slot), p.r]) };
}
