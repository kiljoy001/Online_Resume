// Omens: the signs a burden's gospels name, happening on its floor. The
// chronicle says the Unlit Flock was known by "lamps going out in order", the
// Drowned Saint by "a drowned voice under the cistern grate"; here the lamp
// ahead goes out as the party nears it, and the Saint's head is turned toward
// them when they look back. Each omen is an animation instance like a lever
// (kind "omen"), its parts rigid bones, and its state kept by key across mesh
// rebuilds, so what has happened on a floor stays happened.
//
// An omen instance: { kind: "omen", type, key, bones, parts, ... } with one
// part per bone. Positions are world metres (x, z on the ground plane).
//   snuff  parts { pos, torch }: a torch that goes out as the party comes
//          near, and lights again once they are well past.
//   follow parts { pos, face }: a head that faces the party, but only turns
//          while nobody is looking at it. face is the angle it starts at.
//   turn   parts { pos }: gears that, when the party comes near any one,
//          all turn a notch together, and stop.
//   scurry parts { pos, move }: small things that run off when the party
//          comes near, and are gone.
//   shadow parts { pos, move }: a shadow on a wall with nobody to cast it,
//          that slides away when it is seen.
//   shade  parts { pos, move, stays }: the dark passenger (dungeon_crawler
//          folk.m) on its wall. It goes along it as shadow does, unless it
//          stays: then it is the taller the nearer the party comes.
//   hum    parts { pos, lantern }: pipes that swell with light and sound
//          when the party stands near.
//   rise   one part: water that creeps up while the party stays on the floor.
//   call   parts { pos }: something heard, not seen, when the party comes
//          near (inst.sound: wolves past the gate, a voice under a slab).
//
// stepOmens(seen, anim, now, view) runs a frame: view = { x, z, fx, fz }, the
// eye and its unit forward on the ground. It returns the sounds to play and
// how bright each torch and lantern burns (index -> scale). omenBones(inst,
// now) gives the instance's bone matrices.

import { boneMatrix } from "./mechanisms.js?v=8";

export const SNUFF_NEAR = 6.0;	// metres: a torch this close goes out
export const SNUFF_FAR = 11.0;	// and lights again past this
export const SNUFF_SECONDS = 0.35;
export const TURN_NEAR = 7.0;	// near enough to hear, far enough to see it overhead
export const TURN_SECONDS = 0.9;
export const TURN_STEP = Math.PI / 6;
export const TURN_REST = 30;	// seconds before the machine can turn again
export const SCURRY_NEAR = 5.0;	// inside the party's own light
export const SCURRY_SECONDS = 0.6;
export const SHADOW_NEAR = 5.5;	// on a wall the party's light reaches
export const SHADOW_SECONDS = 3.4;
export const SHADE_NEAR = 7.4;
export const SHADE_SECONDS = 2.2;
export const HUM_NEAR = 6.5;
export const HUM_SECONDS = 4.0;
export const HUM_REST = 14;
export const CALL_NEAR = 8.0;
export const CALL_REST = 24;
export const RISE_SECONDS = 120;
export const RISE_METRES = 0.16;
export const LOOK_COS = 0.45;	// in view: within about 63 degrees of forward
export const LOOK_FAR = 16.0;	// and nearer than this

// Whether a point is in the party's view.
export function inView(view, p) {
    const dx = p[0] - view.x, dz = p[1] - view.z;
    const d = Math.hypot(dx, dz);
    if (d > LOOK_FAR) return false;
    if (d < 0.5) return true;
    return (dx * view.fx + dz * view.fz) / d > LOOK_COS;
}

// The rotation about y that turns the ground direction (ax, az) onto
// (bx, bz), as rotation3 about [0, 1, 0] takes its angle.
export function yawBetween(ax, az, bx, bz) {
    // rotation3 about +y maps (1, 0) to (cos a, -sin a).
    return Math.atan2(-(ax * bz - az * bx), ax * bx + az * bz);
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Share each instance's state with the one the last mesh had under its key.
export function trackOmens(seen, anim) {
    for (const inst of anim) {
        if (inst.kind !== "omen") continue;
        let st = seen.get(inst.key);
        if (!st) {
            st = { parts: inst.parts.map(() => ({})) };
            seen.set(inst.key, st);
        }
        while (st.parts.length < inst.parts.length) st.parts.push({});
        inst.st = st;
    }
}

export function stepOmens(seen, anim, now, view) {
    const out = { sounds: [], torch: new Map(), lantern: new Map() };
    for (const inst of anim) {
        if (inst.kind !== "omen") continue;
        if (!inst.st) trackOmens(seen, [inst]);
        STEP[inst.type](inst, inst.st, now, view, out);
    }
    return out;
}

const dist = (view, p) => Math.hypot(p[0] - view.x, p[1] - view.z);

const STEP = {
    snuff(inst, st, now, view, out) {
        inst.parts.forEach((p, i) => {
            const s = st.parts[i];
            const d = dist(view, p.pos);
            if (!s.out && d < SNUFF_NEAR) {
                s.out = true; s.t = now;
                out.sounds.push("snuff");
            } else if (s.out && d > SNUFF_FAR && now - s.t > 4) {
                s.out = false; s.t = now;
            }
            out.torch.set(p.torch, 1 - snuffK(s, now));
        });
    },
    follow(inst, st, now, view) {
        inst.parts.forEach((p, i) => {
            const s = st.parts[i];
            if (s.angle === undefined) s.angle = 0;
            const seenNow = inView(view, p.pos);
            if (!seenNow) {
                const dx = view.x - p.pos[0], dz = view.z - p.pos[1];
                if (Math.hypot(dx, dz) > 0.1)
                    s.angle = yawBetween(Math.cos(p.face), Math.sin(p.face), dx, dz);
            }
        });
    },
    turn(inst, st, now, view, out) {
        const ready = st.t === undefined || now - st.t > TURN_REST;
        if (ready && inst.parts.some((p) => dist(view, p.pos) < TURN_NEAR)) {
            st.from = st.to || 0;
            st.to = st.from + TURN_STEP;
            st.t = now;
            out.sounds.push("clunk");
        }
    },
    scurry(inst, st, now, view, out) {
        if (st.t === undefined && inst.parts.some((p) => dist(view, p.pos) < SCURRY_NEAR)) {
            st.t = now;
            out.sounds.push("scurry");
        }
    },
    shadow(inst, st, now, view, out) {
        const p = inst.parts[0];
        if (st.t === undefined && dist(view, p.pos) < SHADOW_NEAR && inView(view, p.pos)) {
            st.t = now;
            out.sounds.push("breath");
        }
    },
    shade(inst, st, now, view, out) {
        const p = inst.parts[0], d = dist(view, p.pos);
        if (p.stays) st.close = clamp01((SHADE_NEAR - d) / (SHADE_NEAR - 2.5));
        if (st.t === undefined && d < SHADE_NEAR && inView(view, p.pos)) {
            st.t = now;
            out.sounds.push("breath");
        }
    },
    hum(inst, st, now, view, out) {
        const ready = st.t === undefined || now - st.t > HUM_REST;
        if (ready && inst.parts.some((p) => dist(view, p.pos) < HUM_NEAR)) {
            st.t = now;
            out.sounds.push("hum");
        }
        const e = humEnvelope(st, now);
        for (const p of inst.parts) out.lantern.set(p.lantern, 1 + 1.6 * e);
    },
    rise(inst, st, now) {
        if (st.t === undefined) st.t = now;
    },
    call(inst, st, now, view, out) {
        const ready = st.t === undefined || now - st.t > CALL_REST;
        if (ready && inst.parts.some((p) => dist(view, p.pos) < CALL_NEAR)) {
            st.t = now;
            out.sounds.push(inst.sound || "voice");
        }
    },
};

function snuffK(s, now) {
    if (s.t === undefined) return 0;
    const k = clamp01((now - s.t) / SNUFF_SECONDS);
    return s.out ? k : 1 - k;
}

export function humEnvelope(st, now) {
    if (st.t === undefined) return 0;
    const t = (now - st.t) / HUM_SECONDS;
    return t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t) ** 2;
}

// The bone matrices of one omen instance now.
export function omenBones(inst, now) {
    const st = inst.st || { parts: inst.parts.map(() => ({})) };
    return inst.parts.map((p, i) => {
        const s = st.parts[i] || {};
        const pivot = [p.pos[0], p.y || 0, p.pos[1]];
        switch (inst.type) {
        case "snuff": {
            const k = snuffK(s, now);
            return boneMatrix({ pivot, scale: [1, 0.02] }, k);
        }
        case "follow":
            return boneMatrix({ pivot, axis: [0, 1, 0], from: s.angle || 0, to: s.angle || 0 }, 0);
        case "turn": {
            if (st.t === undefined) return boneMatrix({}, 0);
            const k = clamp01((now - st.t) / TURN_SECONDS);
            // a clockwork turn: still, a jerk, then still
            const e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
            return boneMatrix({ pivot, axis: [0, 1, 0], from: st.from, to: st.to }, e);
        }
        case "scurry": {
            if (st.t === undefined) return boneMatrix({}, 0);
            const delay = i * 0.08;
            const k = clamp01((now - st.t - delay) / SCURRY_SECONDS);
            // run, then sink into the crack at the wall
            const run = Math.min(1, k / 0.8), sink = clamp01((k - 0.8) / 0.2);
            return boneMatrix({ pivot, move: [p.move[0] * run, -0.4 * sink, p.move[1] * run],
                scale: [1, 1 - 0.98 * sink] }, 1);
        }
        case "shadow": {
            if (st.t === undefined) return boneMatrix({}, 0);
            const k = clamp01((now - st.t) / SHADOW_SECONDS);
            const slide = k * k, gone = clamp01((k - 0.7) / 0.3);
            return boneMatrix({ pivot, move: [p.move[0] * slide, 0, p.move[1] * slide],
                scale: [1, 1 - 0.99 * gone] }, 1);
        }
        case "shade": {
            if (p.stays) return boneMatrix({ pivot, scale: [1, 1 + 0.3 * (st.close || 0)] }, 1);
            if (st.t === undefined) return boneMatrix({}, 0);
            // still a moment, as one caught; then off along the wall
            const k = clamp01((now - st.t - 0.35) / SHADE_SECONDS), gone = clamp01((k - 0.75) / 0.25);
            return boneMatrix({ pivot, move: [p.move[0] * k * k, 0, p.move[1] * k * k], scale: [1, 1 - 0.99 * gone] }, 1);
        }
        case "rise": {
            const k = st.t === undefined ? 0 : clamp01((now - st.t) / RISE_SECONDS);
            return boneMatrix({ move: [0, RISE_METRES * k, 0] }, 1);
        }
        default:
            return boneMatrix({}, 0);
        }
    });
}

