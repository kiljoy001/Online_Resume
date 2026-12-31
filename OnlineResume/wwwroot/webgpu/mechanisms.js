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
// A great hall's two levels, read off the map. Its gallery is a row with 'r' in
// it, all of it between its end walls (high); the floor below it, out to the
// first rock, is under a ceiling twice as high (tall). Sets of "x,y".
export function hallLevels(rows) {
    const high = new Set(), tall = new Set();
    for (let y = 0; y < rows.length; y++)
        for (let x = 0; x < rows[y].length; x++) {
            if (rows[y][x] === "#") continue;
            let end = x;
            while (end < rows[y].length && rows[y][end] !== "#") end++;
            const run = rows[y].slice(x, end);
            if (run.includes("r")) {
                // over the hall: the rail, and the ladder's head beside it
                const over = [];
                for (let i = x; i < end; i++) {
                    high.add(i + "," + y);
                    const c = rows[y][i];
                    if (c === "r" || (c === "U" && rows[y + 1]?.[i] === "U")) over.push(i);
                }
                for (let j = y + 1; j < rows.length && over.every((i) => (rows[j][i] || "#") !== "#"); j++)
                    for (const i of over) tall.add(i + "," + j);
            }
            x = end;
        }
    return { high, tall };
}

// No walking from cell a to b, dy apart: a gallery's rail, or the two ends of
// its ladder (Explore->ledge).
const ledge = (a, b, dy) => dy !== 0 && ((a === "r") !== (b === "r") || (a === "U" && b === "U"));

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
            if (!reached.has(k) && open(nx, ny) && !ledge(rows[y][x], rows[ny][nx], dy)) { reached.add(k); queue.push([nx, ny]); }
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
    if (Math.abs(climb.to.y - climb.from.y) > 1) return hallClimb(climb, t);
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

// A great hall's ladder goes up its back wall in the open, so the climb is seen
// all the way: to the ladder, up it (or down), and off it at the other end.
// climb.ladder is the foot of the ladder and climb.face the yaw that looks at it.
function hallClimb(climb, t) {
    const { from, to, ladder, face } = climb;
    const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
    const mix = (a, b, k) => a + (b - a) * k;
    const lean = climb.up ? 0.35 : -0.35;
    if (t < 0.25) {
        const k = smooth(t / 0.25);
        return { fade: 0, camera: { x: mix(from.x, ladder[0], k), y: from.y, z: mix(from.z, ladder[1], k),
            yaw: turn(from.yaw, face, k), pitch: mix(from.pitch, lean, k) } };
    }
    if (t < 0.75) {
        const k = (t - 0.25) / 0.5;
        // hand over hand: a rung at a time
        const rung = k + Math.sin(k * Math.PI * 10) * 0.012;
        return { fade: 0, camera: { x: ladder[0], y: mix(from.y, to.y, rung), z: ladder[1],
            yaw: face, pitch: mix(lean, 0, Math.max(0, k * 2 - 1)) } };
    }
    const k = smooth((t - 0.75) / 0.25);
    return { fade: 0, camera: { x: mix(ladder[0], to.x, k), y: to.y, z: mix(ladder[1], to.z, k),
        yaw: turn(face, to.yaw, k), pitch: mix(0, to.pitch, k) } };
}

// A short stable hash of a floor's rock, so a mechanism's key names its floor
// and not only its cell: a new floor's lever at the same cell is a new lever.
// ---- wandering leaks --------------------------------------------------------
//
// inst.at is where each was built, `to` where the game has it now, in metres.
// It glides there; one that comes from nowhere near is simply there.
export const DRIFT_SECONDS = 0.45;

export function leakBones(inst, to, now) {
    inst.way ||= inst.at.map((p) => ({ from: p, to: p, t: now - DRIFT_SECONDS }));
    return inst.at.map((built, i) => {
        const w = inst.way[i], want = to[i], done = () => {
            const k = Math.max(0, Math.min(1, (now - w.t) / DRIFT_SECONDS)), e = k * k * (3 - 2 * k);
            return [w.from[0] + (w.to[0] - w.from[0]) * e, w.from[1] + (w.to[1] - w.from[1]) * e];
        };
        if (want && (want[0] !== w.to[0] || want[1] !== w.to[1])) {
            const here = done();
            w.from = Math.hypot(want[0] - here[0], want[1] - here[1]) > 9 ? want : here;
            w.to = want;
            w.t = now;
        }
        const [x, z] = done();
        return boneMatrix({ move: [x - built[0], 0, z - built[1]] }, 1);
    });
}

// ---- a floor's levels ------------------------------------------------------
//
// A floor may be several levels high. They lie side by side on its map, each
// [x, y, w, h, gx, gy]: w by h cells of the map from (x, y), over the ground,
// which is the first of them, from its cell (gx, gy). '(' is the foot of a
// ladder up, ')' the head of one down, 'o' the open air of a hall below.
export const STOREY = 3.2;

// Each level as a map of its own, as wide as the ground, so that a cell of one
// is right over the same cell of the one below.
export function levelMaps(rows, levels) {
    const [, , gw, gh] = levels[0];
    return levels.map(([x, y, w, h, gx, gy]) => Array.from({ length: gh }, (_, r) =>
        Array.from({ length: gw }, (_, c) => {
            const lx = c - gx, ly = r - gy;
            return lx >= 0 && ly >= 0 && lx < w && ly < h ? rows[y + ly]?.[x + lx] ?? "#" : "#";
        }).join("")));
}

// The fire baskets that hang in the halls: for every other level of a hall from
// its top, [level, x, y, storeys of chain up to the ceiling], over the middle
// of each opening in that level's floor.
export function hallFires(maps) {
    const out = [];
    maps.forEach((map, k) => {
        const seen = new Set();
        map.forEach((row, y) => [...row].forEach((c, x) => {
            if (c !== "o" || seen.has(x + "," + y)) return;
            const cells = [[x, y]];
            seen.add(x + "," + y);
            for (let i = 0; i < cells.length; i++)
                for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
                    const n = [cells[i][0] + dx, cells[i][1] + dy], key = n.join(",");
                    if (map[n[1]]?.[n[0]] !== "o" || seen.has(key)) continue;
                    seen.add(key);
                    cells.push(n);
                }
            const mean = (j) => cells.reduce((s, p) => s + p[j], 0) / cells.length, mx = mean(0), my = mean(1);
            const [cx, cy] = cells.reduce((a, b) => Math.hypot(b[0] - mx, b[1] - my) < Math.hypot(a[0] - mx, a[1] - my) ? b : a);
            let up = 0;
            while (maps[k + up + 1]?.[cy]?.[cx] === "o") up++;
            if (up % 2 === 0) out.push([k, cx, cy, up + 1]);
        }));
    });
    return out;
}

// The side of its cell a ladder's foot stands against, which is rock:
// 0 north, 1 east, 2 south, 3 west.
export function ladderSide(rows, x, y) {
    const side = [[0, -1], [1, 0], [0, 1], [-1, 0]].findIndex(([dx, dy]) => (rows[y + dy]?.[x + dx] ?? "#") === "#");
    return side < 0 ? 0 : side;
}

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

// ---- people walking about --------------------------------------------------
//
// The game says which cell each of the town's walkers is in, a cell at a beat
// (dungeon_crawler folk.m); between two of its words they are seen to walk
// there. goal is where they are to be, in metres, and cell how far a step of
// theirs is. inst keeps where they have got to (_x, _z), which way they face
// (_yaw), how far they have walked (_dist) and how much of a walk they are in
// (_gait, 0 standing to 1). Whoever stands by the eye turns to it, unless
// goal.yaw says which way they look, or, as null, that they look where they did.
export const STROLL = 1.12;       // metres a second: a cell in a beat, and a little over
export const HAIL = 4.0;          // metres off at which one who stands looks at the party

export function stroll(inst, goal, cell, eye, dt) {
    if (inst._x === undefined || Math.hypot(goal.x - inst._x, goal.z - inst._z) > cell * 3) {
        // first seen, or gone a way off out of sight
        Object.assign(inst, { _x: goal.x, _z: goal.z, _dist: 0, _gait: 0 });
        if (inst._yaw === undefined) inst._yaw = 0;
    }
    const dx = goal.x - inst._x, dz = goal.z - inst._z, left = Math.hypot(dx, dz);
    const speed = STROLL * Math.max(1, left / cell), go = Math.min(left, speed * dt);
    let to = inst._yaw;
    if (left > 0.001) {
        inst._x += dx / left * go;
        inst._z += dz / left * go;
        inst._dist += go;
        to = Math.atan2(dx, dz);
    } else if (goal.yaw !== undefined) {
        if (goal.yaw !== null) to = goal.yaw;
    } else if (Math.hypot(eye.x - inst._x, eye.z - inst._z) < HAIL)
        to = Math.atan2(eye.x - inst._x, eye.z - inst._z);
    const turn = Math.atan2(Math.sin(to - inst._yaw), Math.cos(to - inst._yaw));
    inst._yaw += turn * (1 - Math.exp(-Math.max(0, dt) * 7));
    inst._gait += ((left > 0.02 ? 1 : 0) - inst._gait) * (1 - Math.exp(-Math.max(0, dt) * 9));
    return inst;
}

// Those who are lost (dungeon_crawler folk.m) do one thing and another when
// they stop, and each is a clip of theirs.
export const DOING = { k: "look", h: "feel", c: "crouch", i: "sit", j: "startle" };
export const TO_WALL = 0.24;      // of a cell, that they step up to a wall to feel it

// Where one who is lost is to be, by the way the game says of them: up to the
// wall beside them to feel along it, else in the middle of their cell.
export function strayGoal(rows, w, cell) {
    const goal = { x: (w.x + 0.5) * cell, z: (w.y + 0.5) * cell };
    if (w.way === "h") {
        const wall = [[0, -1], [1, 0], [0, 1], [-1, 0]].find(([dx, dy]) => (rows[w.y + dy]?.[w.x + dx] ?? "#") === "#");
        if (wall) {
            goal.x += wall[0] * TO_WALL * cell;
            goal.z += wall[1] * TO_WALL * cell;
            goal.yaw = Math.atan2(wall[0], wall[1]);
        }
    } else if (DOING[w.way] && w.way !== "j") goal.yaw = null;
    return goal;
}

// The clip they are in, how far into it, and how much of it they are in yet,
// the rest being what they did before. A jump is not waited for.
export function strayClip(inst, way, time) {
    const does = way === "j" ? "startle" : inst._gait > 0.3 ? "adrift" : DOING[way] || "idle";
    if (does !== inst._does) {
        inst._was = inst._does ? [inst._does, inst._ct] : null;
        inst._does = does;
        inst._since = time;
    }
    const age = Math.max(0, time - inst._since);
    inst._ct = age;
    return { does, age, was: inst._was, ease: inst._was ? Math.min(1, age / (does === "startle" ? 0.06 : 0.55)) : 1 };
}
