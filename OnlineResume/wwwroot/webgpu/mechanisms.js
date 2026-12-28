// Moving parts of a floor: rune-levers, the stair's seal, sliding secret
// walls, and the climb between a ladder's two ends. The scene mesh builds a
// mechanism's parts in their rest pose and tags each part's vertices with an
// animation slot and bone; these functions say where each bone is at a time.
//
// A mechanism instance (scene-mesh.js makes them):
//   { kind: "mech", type, key, open, dur, bones: [bone, ...] }
// where a bone turns about an axis through a pivot and/or slides:
//   { pivot: [x, y, z], axis: [x, y, z], from, to, move: [x, y, z] }
// Closed, a bone sits at angle `from` and no slide; open, at `to` and the
// whole slide. All in world metres. Pure: no GPU, no page state.

export const LEVER_SECONDS = 0.7;
export const SEAL_SECONDS = 1.6;
export const DOOR_SECONDS = 1.5;
export const LEAF_SECONDS = 0.6;
export const GATE_SECONDS = 1.8;
export const CLIMB_SECONDS = 1.8;

const smooth = (k) => k * k * (3 - 2 * k);
const clamp01 = (k) => Math.max(0, Math.min(1, k));

// How far open a mechanism is at `now`: 0 shut, 1 open. A mechanism found
// open (no start time) is fully open; one opened while watched eases open.
export function mechProgress(inst, now) {
    if (!inst.open) return 0;
    if (inst.startTime === undefined) return 1;
    return smooth(clamp01((now - inst.startTime) / (inst.dur || 1)));
}

// Rotation of `angle` about unit `axis` (Rodrigues), as a row-major 3x3.
export function rotation3(axis, angle) {
    const [x, y, z] = axis;
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    return [
        t * x * x + c, t * x * y - s * z, t * x * z + s * y,
        t * x * y + s * z, t * y * y + c, t * y * z - s * x,
        t * x * z - s * y, t * y * z + s * x, t * z * z + c,
    ];
}

export function rotatePoint(p, pivot, axis, angle) {
    const R = rotation3(axis, angle);
    const d = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
    return [
        pivot[0] + R[0] * d[0] + R[1] * d[1] + R[2] * d[2],
        pivot[1] + R[3] * d[0] + R[4] * d[1] + R[5] * d[2],
        pivot[2] + R[6] * d[0] + R[7] * d[1] + R[8] * d[2],
    ];
}

// One bone's matrix (column-major, as WGSL reads a mat4x4f) at progress k.
// bone = { pivot, axis, from, to, move, scale }: turned about `axis` through
// `pivot` from `from` to `to`, moved by `move`, and, with scale = [s0, s1],
// grown or shrunk about the pivot from s0 to s1.
export function boneMatrix(bone, k) {
    const angle = (bone.from || 0) + ((bone.to || 0) - (bone.from || 0)) * k;
    const R = bone.axis ? rotation3(bone.axis, angle) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (bone.scale) {
        const sc = bone.scale[0] + (bone.scale[1] - bone.scale[0]) * k;
        for (let i = 0; i < 9; i++) R[i] *= sc;
    }
    const p = bone.pivot || [0, 0, 0];
    const m = bone.move || [0, 0, 0];
    // x' = R (x - p) + p + k * move
    const tx = p[0] - (R[0] * p[0] + R[1] * p[1] + R[2] * p[2]) + m[0] * k;
    const ty = p[1] - (R[3] * p[0] + R[4] * p[1] + R[5] * p[2]) + m[1] * k;
    const tz = p[2] - (R[6] * p[0] + R[7] * p[1] + R[8] * p[2]) + m[2] * k;
    return new Float32Array([
        R[0], R[3], R[6], 0,
        R[1], R[4], R[7], 0,
        R[2], R[5], R[8], 0,
        tx, ty, tz, 1,
    ]);
}

export function mechBones(inst, now) {
    const k = mechProgress(inst, now);
    return inst.bones.map((b) => boneMatrix(b, k));
}

// Carry what the last meshes showed into a new one: a mechanism shut in the
// last mesh and open in this one starts opening now; one mid-way keeps its
// start; one never seen before is shown as it is. `seen` maps key -> state;
// `shut` lists keys of mechanisms shut with nothing drawn (a hidden door).
export function trackMechanisms(seen, anim, now, shut = []) {
    for (const key of shut) seen.set(key, { open: false, startTime: undefined });
    for (const inst of anim) {
        if (inst.kind !== "mech") continue;
        const was = seen.get(inst.key);
        if (!was) inst.startTime = undefined;
        else if (!was.open && inst.open) inst.startTime = now;
        else inst.startTime = was.startTime;
        seen.set(inst.key, { open: inst.open, startTime: inst.startTime });
    }
}

const WALLS = new Set(["#", "~", "D"]);

// The two ends of a floor's ladder: `low` on the floor you enter by, `high`
// in the gallery the ladder alone reaches. Null without exactly two ends, or
// when the gallery cannot be told (no entry, or both ends reachable on foot).
export function ladderEnds(rows) {
    const ends = [];
    let entry = null;
    for (let y = 0; y < rows.length; y++)
        for (let x = 0; x < rows[y].length; x++) {
            if (rows[y][x] === "U") ends.push([x, y]);
            if (rows[y][x] === "E") entry = [x, y];
        }
    if (ends.length !== 2 || !entry) return null;
    const open = (x, y) => y >= 0 && y < rows.length && x >= 0 && x < rows[y].length
        && !WALLS.has(rows[y][x]);
    const reached = new Set([entry.join(",")]);
    const queue = [entry];
    while (queue.length > 0) {
        const [x, y] = queue.shift();
        // A ladder end is a place you can stand, but it leads on only by
        // climbing: the walk stops there.
        if (rows[y][x] === "U") continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, k = nx + "," + ny;
            if (!reached.has(k) && open(nx, ny)) { reached.add(k); queue.push([nx, ny]); }
        }
    }
    const a = reached.has(ends[0].join(",")), b = reached.has(ends[1].join(","));
    if (a === b) return null;
    return a ? { low: ends[0], high: ends[1] } : { low: ends[1], high: ends[0] };
}

// The camera on a climb. climb = { from, ladder, to, up, start, exit }:
// `from` the camera before, `ladder` the world (x, z) the eye climbs at (just
// in front of the ladder, inside its hatch), `to` the camera the game puts at
// the other end, `exit` where the eye comes out there (default `to`'s x, z);
// up = climbing to the gallery. The party steps onto the ladder, climbs into
// the hatch as the view goes dark, and comes out of the other end's hatch,
// the view coming back once the eye is clear of the floor or ceiling.
// Returns { camera, fade } (fade 1 is black), or null once it is over.
export function climbCamera(climb, now) {
    const t = (now - climb.start) / CLIMB_SECONDS;
    if (t >= 1 || t < 0) return null;
    const eye = climb.to.y;
    const rise = climb.up ? 2.0 : -1.9;
    const lean = climb.up ? 0.55 : -0.6;
    if (t < 0.2) {
        const k = smooth(t / 0.2);
        return {
            camera: {
                x: climb.from.x + (climb.ladder[0] - climb.from.x) * k,
                y: climb.from.y,
                z: climb.from.z + (climb.ladder[1] - climb.from.z) * k,
                yaw: climb.from.yaw,
                pitch: climb.from.pitch + (lean - climb.from.pitch) * k,
            },
            fade: 0,
        };
    }
    if (t < 0.55) {
        const k = smooth((t - 0.2) / 0.35);
        return {
            camera: { x: climb.ladder[0], y: climb.from.y + rise * k, z: climb.ladder[1],
                yaw: climb.from.yaw, pitch: lean },
            // Black by the time the eye reaches the hatch.
            fade: clamp01((t - 0.28) / 0.14),
        };
    }
    // Out of the other hatch: up through the gallery floor, or down from
    // the ceiling to the floor you entered by.
    const k = smooth((t - 0.55) / 0.45);
    const exit = climb.exit || [climb.to.x, climb.to.z];
    return {
        camera: { x: exit[0] + (climb.to.x - exit[0]) * k, y: eye - rise * (1 - k),
            z: exit[1] + (climb.to.z - exit[1]) * k,
            yaw: climb.to.yaw, pitch: lean + (climb.to.pitch - lean) * k },
        // Dark until the eye is out of the hatch (k a third of the way).
        fade: clamp01(1 - (t - 0.72) / 0.16),
    };
}

// A short stable hash of a floor's rock, so a mechanism's key names its floor
// and not only its cell: a new floor's lever at the same cell is a new lever.
export function layoutKey(rows) {
    let h = 2166136261;
    for (const r of rows)
        for (let i = 0; i < r.length; i++) {
            h ^= r[i] === "#" ? 35 : 46;
            h = Math.imul(h, 16777619) >>> 0;
        }
    return h.toString(36) + ":" + rows.length + "x" + (rows[0] || "").length;
}

// ---- people stepping aside -------------------------------------------------
//
// A walker in the street keeps clear of the party: as the two come together
// they move over to one side, and back when past, so neither goes through the
// other. (px, pz) is where their walk has them, (cx, cz) the eye. Which way
// they go is settled as they meet and held until they part. Returns how far
// over they are now; inst keeps it between frames.
export const ASIDE_ROOM = 1.0;    // metres kept between them, side to side
export const ASIDE_REACH = 2.4;   // metres off at which they start to move over

export function stepAside(inst, px, pz, cx, cz, dt) {
    const ox = px - cx, oz = pz - cz;
    let want = [0, 0];
    if (Math.hypot(ox, oz) < ASIDE_REACH) {
        if (!inst._aside) {
            // they meet along the longer way between them, and part across it
            const alongX = Math.abs(ox) > Math.abs(oz);
            const across = alongX ? oz : ox;
            inst._aside = { alongX, side: across < 0 ? -1 : 1 };
        }
        const { alongX, side } = inst._aside;
        const along = alongX ? ox : oz, across = alongX ? oz : ox;
        const need = ASIDE_ROOM * Math.sqrt(Math.max(0, 1 - (along / ASIDE_REACH) ** 2));
        const over = side * Math.max(0, need - side * across);
        want = alongX ? [0, over] : [over, 0];
    } else inst._aside = null;
    const k = 1 - Math.exp(-Math.max(0, dt) * 14);
    const now = inst._over || [0, 0];
    inst._over = [now[0] + (want[0] - now[0]) * k, now[1] + (want[1] - now[1]) * k];
    return inst._over;
}
