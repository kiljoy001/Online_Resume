// Builds the scene mesh for a scene record's grid: a battle stage, a map
// (town, trail, dungeon floors) or, with no grid, the standalone corridor.
//
// env: models, the model cache (get(name), load(name)); blocks, the
// dungeon block cache; party, the party's callings; treeSalt, to fix the
// trees' seeds. The mesh carries anim, the animated instances placed, and
// pending: the grid of each kind built before every model or block it
// wanted was in (town: null when the grid is no town), so the renderer can
// build it again when they arrive.

import { MONSTER_MAP, MAX_ANIM_INSTANCES, BAKED_PROPS, FOE_LAYERS, OWN_TEXTURE, PARTY_Z, stageSpot, stageScale, stageShade } from "./models.js?v=16";
import { biomeFromKind, planDungeonBlocks, appendBlockToMesh, appendBlockLights } from "./dungeon-blocks.js?v=2";
import { EZ_OAK, EZ_PINE, EZ_ASPEN, EZ_BUSHES } from "./ez-tree.js?v=1";
import {
    ladderEnds, hallLevels, layoutKey, rotatePoint, LEVER_SECONDS, SEAL_SECONDS, DOOR_SECONDS, LEAF_SECONDS, GATE_SECONDS,
    STOREY, levelMaps, ladderSide, hallFires,
} from "./mechanisms.js?v=8";
import { weaponShape, handOf, leftHanded } from "./weapons.js?v=4";
import { gearLook, townLook } from "./gear.js?v=5";
import { capeOf, MAX_WEARERS } from "./capes.js?v=4";
import { burdenDresser, facePoint } from "./burdens.js?v=4";
import { troubleDresser } from "./town-trouble.js?v=3";
import { STYLES, DOOR_FRONTS, styleOf, putPart, roofOf, putRoof } from "./town-kit.js?v=3";
import {
    createMeshWriter, VERTEX_FLOATS, GRID_CELL,
    MAT_STONE, MAT_FLAGSTONE, MAT_PLASTER, MAT_WOOD, MAT_COBBLE, MAT_ROOF, MAT_IRON, MAT_WINDOW,
    MAT_SIGN, MAT_DIRT, MAT_BARK, MAT_FOLIAGE, MAT_FLAME, MAT_PORTAL, MAT_TRIM, MAT_ORGANIC,
    MAT_LEAF_CARD, MAT_WATER, MAT_CLOUD, MAT_PANEL, MAT_CLOTH,
} from "./mesh-writer.js?v=5";

const NO_MODELS = { get: () => undefined, load: () => null };
const NO_BLOCKS = { getManifest: () => null, requestBiome() {}, getMesh: () => null };

function begin(env) {
    return {
        models: env.models || NO_MODELS,
        blocks: env.blocks || NO_BLOCKS,
        anim: env.anim || [],
        pending: {},
        w: createMeshWriter(env.treeSalt === undefined ? {} : { treeSalt: env.treeSalt }),
    };
}

// The buried works' palette: old alloy panels, darker rails and pipe,
// seams, the cold light of what still works (and the dead lamps of what
// does not), and the earth and roots that have come in over the ages.
export const RUIN_PANEL = [0.30, 0.33, 0.32];
export const RUIN_RAIL = [0.22, 0.26, 0.28];
export const RUIN_SEAM = [0.10, 0.12, 0.13];
export const RUIN_PIPE = [0.30, 0.33, 0.31];
export const RUIN_GLOW = [0.62, 0.96, 0.88];
export const RUIN_DEAD = [0.05, 0.07, 0.07];
export const RUIN_EARTH = [0.20, 0.15, 0.10];
export const RUIN_ROCK = [0.24, 0.22, 0.20];
export const RUIN_ROOT = [0.13, 0.09, 0.06];
// The few glyphs an old screen still shows: the works' cyan, and the
// odd one in amber or in violet.
export const RUIN_GLYPHS = [[0.62, 0.96, 0.88], [1.0, 0.66, 0.24], [0.78, 0.46, 1.0]];
// The lower pens' palette: a pale skin grown over the old alloy, its
// veins, the wet sheen where it is thin, the vats' murk, and their
// warm amber light.
export const PENS_SKIN = [0.46, 0.38, 0.33];
export const PENS_VEIN = [0.30, 0.11, 0.10];
export const PENS_WET = [0.60, 0.50, 0.43];
export const PENS_MURK = [0.20, 0.24, 0.14];
export const PENS_GLOW = [1.0, 0.64, 0.32];

// The trail's fights are fought out in the open, under a sky that will
// not keep still: the ground slides one way under the party and the
// clouds go the other way overhead, both reaching to the horizon, so the
// near ground runs fast and the far crawls, as a sky and a plain seen in
// depth do. Metres a second; the enemy line stands still.
export const TRAIL_PARALLAX = { ground: 2.0, clouds: -14.0, horizon: -90, cloudY: 9.0 };

// Where along its line the i-th of n heroes stands.
export function partySpot(i, n) {
    return n <= 1 ? 0 : (i - (n - 1) * 0.5) * (n === 2 ? 1.5 : 1.25);
}

// How the i-th foe of a battle stands, from the digit the game sends for it:
// odd in the back row; boss 1 for a boss, 2 for one under half its health.
export function rankOf(row, i) {
    const d = Number((row || "")[i]) || 0;
    return { back: (d & 1) === 1, boss: d >> 1 };
}

// Whether a boss is among the foes: 1 for one, 2 for one under half its health.
export const bossIn = (rows) => Math.max(0, ...Array.from(rows?.[1] || "", (_, i) => rankOf(rows[1], i).boss));

// Where a battle turn's effects go: on the monster it was aimed at, by its
// place in the row, or in the middle when it was aimed at none.  struck and
// acted hold a bit for each monster reached and each that attacked.
export function strikeSpots(row, ranks, { aimed = -1, struck = 0, acted = 0, fell = 0 } = {}) {
    const n = [...row].filter((ch) => MONSTER_MAP[ch.toLowerCase()]).length;
    const out = { tx: 0, tz: -1.15, n, struck: [], spots: [], fell: [], attackers: [] };
    for (let i = 0; i < n; i++) {
        const { x, z } = stageSpot(i, n, rankOf(ranks, i).back);
        if (i === aimed) { out.tx = x; out.tz = z + 1.2; }
        if (struck & (1 << i)) { out.struck.push(x); out.spots.push({ x, z: z + 1.2, i }); }
        if (fell & (1 << i)) out.fell.push(x);
        if (acted & (1 << i)) out.attackers.push(x);
    }
    return out;
}

// A beaten monster dissolves from the feet up, when the blow has landed.
export const FALL_START = 0.42, FALL_SECONDS = 0.8;
export const MAX_FOES = 8;

// When the monster standing at x is reached, in seconds after the blow is let
// go, and when it then begins to come apart.
export function struckAt(fx, x) {
    const p = (fx.spots || []).find((v) => Math.abs(v.x - x) < 0.01);
    return p && p.when || 0;
}
export function fallAt(fx, x) {
    return Math.max(FALL_START, struckAt(fx, x) + 0.2);
}

// What each monster on the stage is going through, age seconds into a turn's
// effects: its x, the z its effects play at while it is being struck (0 when it
// is not), how far it has dissolved from 0 to 1, and its height.  Nothing is
// carried over to a line-up that is not the one the turn was played on.
export function foeMarks(fx, stage, age) {
    const same = fx && fx.n === stage.length && age >= 0;
    return stage.slice(0, MAX_FOES).map(({ x, h }) => {
        const at = (l) => (l || []).some((v) => Math.abs(v - x) < 0.01);
        const spot = same && !fx.foe && age >= struckAt(fx, x) && age < struckAt(fx, x) + FALL_START &&
            (fx.spots || []).find((p) => Math.abs(p.x - x) < 0.01);
        const gone = same && at(fx.fell) ? Math.min(1, Math.max(0, (age - fallAt(fx, x)) / FALL_SECONDS)) : 0;
        return [x, spot ? spot.z : 0, gone, h];
    });
}

// The monsters of a battle's first row, whoever is aimed at.
export function lineUp(row) {
    return [...String(row || "").toLowerCase()].filter((ch) => MONSTER_MAP[ch]).join("");
}

// A battle's scene has come: the fallen of the last turn are forgotten once
// their fight is over or the line-up has changed.  Whoever stands next on a
// fallen monster's spot would dissolve with it otherwise.
export function clearFallen(fx, row) {
    if (fx && fx.fell && fx.fell.length && (fx.over || fx.line !== lineUp(row))) fx.fell = [];
}

// The scene built again: whoever was walking goes on from where they were.
export function carryWalks(was, now) {
    for (const a of now) {
        if (a.kind !== "npc" || a.walker === undefined) continue;
        const b = was.find((o) => o.kind === "npc" && o.name === a.name && o.walker === a.walker);
        if (b && b._x !== undefined)
            Object.assign(a, { _x: b._x, _z: b._z, _yaw: b._yaw, _dist: b._dist, _gait: b._gait, _over: b._over, _aside: b._aside,
                _does: b._does, _was: b._was, _since: b._since, _ct: b._ct });
    }
}

export function meshBuilder(grid, env = {}) {
    if (grid && typeof grid.kind === "string" && grid.kind.startsWith("battle"))
        return battleMesh(grid, env);
    if (grid)
        return grid.levels && grid.levels.length > 1 ? towerMesh(grid, env) : mapMesh(grid, env);
    return corridorMesh(env);
}

// Phantasy Star framing: the party's backs in the foreground, the enemy line
// beyond, on the ground of the biome the fight started in.
function battleMesh(grid, env) {
    const { models, anim, pending, w } = begin(env);
    const { vertices, skin, indices, addQuad, addBox, addCylinder, scrolling, finish } = w;
    pending.battle = grid;
    const isTrail = grid.kind.startsWith("battle-trail");
    const isCistern = grid.kind.startsWith("battle-cistern");
    const isVault = grid.kind.startsWith("battle-vault");
    const isRuin = grid.kind.startsWith("battle-ruin");
    const isPens = grid.kind.startsWith("battle-pens");
    const rows = Array.isArray(grid.rows) ? grid.rows : String(grid.rows || "").split(/\r?\n/);
    const erow = (rows[0] || "").trim();
    const torches = [];
    const lanterns = [];

    {
        // Phantasy Star II framing, Vaultfall ground: the
        // party's backs in the foreground and the enemy line
        // centred and raised, but the floor and backdrop are
        // the biome the fight started in.
        const floorCol = isTrail ? [0.30, 0.26, 0.16]
            : isCistern ? [0.22, 0.30, 0.34]
            : isVault ? [0.30, 0.17, 0.13]
            : isRuin ? [0.17, 0.20, 0.21]
            : isPens ? [0.24, 0.19, 0.16]
            : [0.34, 0.31, 0.28];
        if (isTrail) {
            // The open plain to the horizon, sliding under the party, and
            // the clouds overhead going the other way (TRAIL_PARALLAX).
            const P = TRAIL_PARALLAX;
            scrolling(P.ground);
            addQuad([-80, 0, 7], [80, 0, 7], [80, 0, P.horizon], [-80, 0, P.horizon],
                [0, 1, 0], 0.45, floorCol, MAT_DIRT, 0, 1.0, 0.1);
            scrolling(P.clouds);
            addQuad([-90, P.cloudY, P.horizon], [90, P.cloudY, P.horizon], [90, P.cloudY, 7], [-90, P.cloudY, 7],
                [0, -1, 0], 1, [1.0, 1.0, 1.0], MAT_CLOUD, 0, 1.0, 0.4);
            scrolling();
        } else {
            addQuad([-16, 0, 7], [16, 0, 7], [16, 0, -18], [-16, 0, -18],
                [0, 1, 0], 0.45, floorCol, isRuin ? MAT_IRON : isPens ? MAT_ORGANIC : MAT_FLAGSTONE, 0, 1.0, 0.1);
        }
        if (isTrail) {
            // Nothing stands between the fight and the horizon.
        } else if (isCistern) {
            // The water channel behind the enemy line, under
            // a wet stone wall with torches.
            addQuad([-16, 0.02, -5], [16, 0.02, -5], [16, 0.02, -9.5], [-16, 0.02, -9.5],
                [0, 1, 0], 0.6, [0.15, 0.35, 0.50], MAT_WATER, 0, 1.0, 0.3);
            addQuad([-16, 0, -9.4], [16, 0, -9.4], [16, 5, -9.5], [-16, 5, -9.5],
                [0, 0, 1], 0.45, [0.36, 0.42, 0.44], MAT_STONE, 0, 1.0, 0.5);
            torches.push([-5, 2.4, -9.0], [5, 2.4, -9.0]);
            lanterns.push([-5, 2.4, -8.6, 0.45, 0.75, 1.0, 3.2], [5, 2.4, -8.6, 0.45, 0.75, 1.0, 3.2]);
        } else if (isVault) {
            // A dark metal wall with hot cracks.
            addQuad([-16, 0, -9.4], [16, 0, -9.4], [16, 5, -9.5], [-16, 5, -9.5],
                [0, 0, 1], 0.45, [0.23, 0.19, 0.20], MAT_IRON, 0, 1.0, 0.5);
            for (const cx of [-9, -3, 4, 10])
                addBox(cx, 1.1, -9.2, 0.10, 2.2, 0.06, [1.0, 0.42, 0.14], MAT_IRON, 1.4, 0.9, cx);
            lanterns.push([-6, 2.2, -8.6, 1.0, 0.45, 0.16, 3.0], [6, 2.2, -8.6, 1.0, 0.45, 0.16, 3.0]);
        } else if (isRuin) {
            // The works: a wall of alloy panels, a lit strip at the
            // waist with gaps where lamps have died, and two screens.
            addQuad([-16, 0, -9.4], [16, 0, -9.4], [16, 5, -9.5], [-16, 5, -9.5],
                [0, 0, 1], 0.45, RUIN_PANEL, MAT_IRON, 0, 1.0, 0.5);
            for (let px = -15; px <= 15; px += 2.5)
                addBox(px, 2.5, -9.36, 0.04, 5.0, 0.04, RUIN_SEAM, MAT_TRIM, 0, 0.9, px);
            for (const [x0, x1] of [[-16, -7], [-4.5, 3], [6, 16]])
                addBox((x0 + x1) / 2, 1.05, -9.3, x1 - x0, 0.05, 0.06, RUIN_GLOW, MAT_TRIM, 1.2, 1.0, x0);
            for (const sx of [-6, 6]) {
                addBox(sx, 2.9, -9.34, 2.2, 1.3, 0.08, RUIN_RAIL, MAT_IRON, 0, 0.9, sx);
                addBox(sx, 2.9, -9.29, 1.9, 1.0, 0.02, RUIN_DEAD, MAT_WINDOW, 0, 1.0, sx);
            }
            lanterns.push([-6, 2.2, -8.6, RUIN_GLOW[0], RUIN_GLOW[1], RUIN_GLOW[2], 2.6], [6, 2.2, -8.6, RUIN_GLOW[0], RUIN_GLOW[1], RUIN_GLOW[2], 2.6]);
        } else if (isPens) {
            // The pens: a wall of skin over alloy, veined, with the
            // grates of empty pens and two vats lit from within.
            addQuad([-16, 0, -9.4], [16, 0, -9.4], [16, 5, -9.5], [-16, 5, -9.5],
                [0, 0, 1], 0.45, PENS_SKIN, MAT_ORGANIC, 0, 1.0, 0.5);
            for (let vx = -14; vx <= 14; vx += 3.1)
                addBox(vx, 2.4, -9.34, 0.07, 4.6, 0.05, PENS_VEIN, MAT_ORGANIC, 0, 0.9, vx);
            for (const gx of [-11, -2, 11]) {
                addBox(gx, 1.1, -9.36, 2.6, 2.2, 0.04, [0.03, 0.02, 0.02], MAT_STONE, 0, 0.3, gx);
                for (let b = 0; b < 7; b++)
                    addBox(gx - 1.2 + b * 0.4, 1.1, -9.2, 0.06, 2.2, 0.06, RUIN_RAIL, MAT_IRON, 0, 0.9, gx + b);
            }
            for (const sx of [-6.5, 6.5]) {
                addCylinder(sx, 0, 3.4, -8.6, 0.75, 0.75, 16, RUIN_RAIL, MAT_IRON, sx);
                addCylinder(sx, 0.25, 3.1, -8.6, 0.68, 0.68, 16, PENS_MURK, MAT_WINDOW, sx + 1);
                addBox(sx, 1.5, -7.95, 0.5, 1.1, 0.04, [0.08, 0.06, 0.05], MAT_ORGANIC, 0, 0.6, sx + 2);
            }
            lanterns.push([-6.5, 2.0, -7.6, PENS_GLOW[0], PENS_GLOW[1], PENS_GLOW[2], 2.4], [6.5, 2.0, -7.6, PENS_GLOW[0], PENS_GLOW[1], PENS_GLOW[2], 2.4]);
        } else {
            // Dungeon stone: a coursed back wall with torches.
            addQuad([-16, 0, -9.4], [16, 0, -9.4], [16, 5, -9.5], [-16, 5, -9.5],
                [0, 0, 1], 0.45, [0.42, 0.38, 0.33], MAT_STONE, 0, 1.0, 0.5);
            torches.push([-5, 2.4, -9.0], [0, 2.6, -9.0], [5, 2.4, -9.0]);
            lanterns.push([-5, 2.4, -8.6, 1.0, 0.72, 0.34, 3.2], [0, 2.6, -8.6, 1.0, 0.72, 0.34, 3.2], [5, 2.4, -8.6, 1.0, 0.72, 0.34, 3.2]);
        }
        if (!isTrail) {
            // A closed ceiling over the arena, so indoor
            // battles sit in a room and not under a void.
            const ceilCol = isRuin ? [0.11, 0.13, 0.14] : isPens ? [0.16, 0.12, 0.10] : isVault ? [0.16, 0.13, 0.13] : isCistern ? [0.20, 0.26, 0.29] : [0.30, 0.27, 0.24];
            addQuad([-16, 5, -18], [16, 5, -18], [16, 5, 7], [-16, 5, 7],
                [0, -1, 0], 0.45, ceilCol, isVault || isRuin ? MAT_IRON : MAT_STONE, 0, 0.9, 0.6);
            // Beams overhead: timber above, pipe in the works.
            for (const bz of [-12, -6, 0, 5])
                addBox(0, 4.78, bz, 32, isRuin ? 0.22 : 0.4, isRuin ? 0.22 : 0.55,
                    isRuin ? RUIN_PIPE : isPens ? [0.52, 0.46, 0.38] : [0.13, 0.09, 0.06],
                    isRuin ? MAT_IRON : isPens ? MAT_ORGANIC : MAT_WOOD, 0, 0.85, bz);
            // Lanterns over the enemy line, near enough to
            // the camera to count as real lights.
            const lampCol = isRuin ? RUIN_GLOW : isPens ? PENS_GLOW : isCistern ? [0.45, 0.75, 1.0] : isVault ? [1.0, 0.45, 0.16] : [1.0, 0.72, 0.34];
            for (const lx of [-3.2, 3.2]) {
                lanterns.push([lx, 2.6, -4.4, lampCol[0], lampCol[1], lampCol[2], 3.4]);
                addBox(lx, 3.8, -4.4, 0.05, 2.4, 0.05, [0.10, 0.10, 0.11], MAT_IRON, 0, 0.9, lx);
                addBox(lx, 2.6, -4.4, 0.30, 0.36, 0.30, lampCol, MAT_WINDOW, 1.9, 1.0, lx + 2);
            }
            // Wall torches drawn as fixtures on the back wall.
            for (const t of torches) {
                addBox(t[0], t[1] - 0.15, -9.26, 0.16, 0.42, 0.14, [0.12, 0.11, 0.11], MAT_IRON, 0, 0.95, t[0]);
                addBox(t[0], t[1] + 0.12, -9.22, 0.20, 0.30, 0.12, [1.0, 0.62, 0.20], MAT_FLAME, 2.4, 1.0, t[0] + 5);
            }
        }
    }

    // Place each living Blender 3D monster on the arena floor facing +Z (toward camera)
    const enemies = [];
    for (let i = 0; i < erow.length; i++) {
        const ch = erow[i];
        const lo = ch.toLowerCase();
        if (MONSTER_MAP[lo]) {
            enemies.push({ name: MONSTER_MAP[lo], targeted: ch !== lo, back: rankOf(rows[1], enemies.length).back });
        }
    }
    const n = enemies.length;
    const stage = [];
    // The monsters on the stage with a texture of their own, by its layer.
    const foePaint = [];
    for (let i = 0; i < n; i++) {
        const e = enemies[i];
        const { x: mx, z: mz } = stageSpot(i, n, e.back);
        const mesh = models.get(e.name);
        // Not in yet: ask for it now, ahead of the models being preloaded.
        if (!mesh) models.load(e.name);
        stage.push({ x: mx, h: 2.6 });
        if (mesh) {
            const es = stageScale(e.name, mesh, n);
            stage[i] = { x: mx, h: es * mesh.height };
            const shade = stageShade(e.name, grid.kind);
            const base = vertices.length / VERTEX_FLOATS;
            const mv = mesh.verts;
            const own = OWN_TEXTURE.has(e.name);
            let layer = -1;
            if (own && mesh.image) {
                layer = foePaint.findIndex((p) => p.name === e.name);
                if (layer < 0 && foePaint.length < FOE_LAYERS) layer = foePaint.push({ name: e.name, image: mesh.image }) - 1;
            }
            // Its u in the layer, past any on the atlas (shaders.js: paintOf);
            // 0 and 0 for one with no layer, painted by the vertex.
            const paintU = (u) => (layer < 0 ? 0 : 2 + layer + Math.min(0.9995, Math.max(0.0005, u)));
            // Blender clip playback (tag 20) when this model has clips.
            let clipIdx = -1;
            if (mesh.clips && anim.length < MAX_ANIM_INSTANCES) {
                clipIdx = anim.length;
                anim.push({ kind: "battle", name: e.name, mesh, mx, mz, es, phase: i * 1.73 });
            }
            for (let k = 0; k < mv.length; k += 16) {
                const packed = clipIdx >= 0
                    ? Math.floor(Math.round(mv[k + 14]) / 100) * 100 + 20
                    : mv[k + 14];
                if (mesh.skin) {
                    const so = (k / 16) * 10;
                    skin.push(mesh.skin[so], mesh.skin[so + 1], mesh.skin[so + 2], mesh.skin[so + 3],
                        mesh.skin[so + 4], mesh.skin[so + 5], mesh.skin[so + 6], mesh.skin[so + 7],
                        own ? paintU(mesh.skin[so + 8]) : mesh.skin[so + 8],
                        own && layer < 0 ? 0 : mesh.skin[so + 9]);
                } else {
                    skin.push(Math.floor(Math.round(mv[k + 14]) / 100), 0, 0, 0, 1, (mesh.wingPivotY || 0) * es, 0, 0, 0, 0);
                }
                const lit = mv[k + 13] > 0.05 ? 1 : shade;
                vertices.push(
                    mv[k + 0] * es + mx,
                    mv[k + 1] * es,
                    mv[k + 2] * es + mz,
                    mv[k + 3], mv[k + 4], mv[k + 5],
                    mx, clipIdx >= 0 ? clipIdx : i * 1.73,
                    mv[k + 8] * lit, mv[k + 9] * lit, mv[k + 10] * lit, lit < 1 ? 0 : mv[k + 11],
                    mv[k + 12], mv[k + 13], packed, mv[k + 15]
                );
            }
            const mi = mesh.indices;
            for (let k = 0; k < mi.length; k++) {
                indices.push(base + mi[k]);
            }
        }
        // Subtle glowing golden ground ring beneath targeted enemy
        if (e.targeted) {
            const r = 1.35;
            addQuad([mx - r, 0.03, mz - r], [mx + r, 0.03, mz - r],
                [mx + r, 0.03, mz + r], [mx - r, 0.03, mz + r],
                [0, 1, 0], 1, [1.0, 0.80, 0.25], MAT_PORTAL, 1.4, 1.0, 0.5, true);
        }
    }

    // The party stands in the foreground with its backs to
    // the camera, Phantasy Star style: NPC bodies tinted by
    // calling, rotated to face the enemy line.  Winding is
    // reversed with the rotation so faces stay outward.
    const PARTY_MODELS = {
        warden: "party_warden", wayfarer: "party_wayfarer",
        arcwright: "party_arcwright", cantor: "party_cantor",
        mender: "party_mender",
    };
    const PARTY_TINTS = {
        warden: [1, 1, 1], wayfarer: [1, 1, 1],
        arcwright: [1, 1, 1], cantor: [1, 1, 1],
        mender: [1, 1, 1],
    };
    const party = Array.isArray(env.party) ? env.party : [];
    const pn = Math.min(party.length, 5);
    for (let i = 0; i < pn; i++) {
        // A calling, and after slashes the kind of weapon they hold and
        // each thing they wear.
        const [calling, holds = "", ...worn] = String(party[i]).toLowerCase().split("/");
        const modelName = PARTY_MODELS[calling];
        if (!modelName) continue;
        const mesh = models.get(modelName);
        if (!mesh) { models.load(modelName); continue; }
        const tint = PARTY_TINTS[calling] || [1, 1, 1];
        const mx = partySpot(i, pn);
        const mz = PARTY_Z;
        const es = 1.75 / mesh.height;
        const base = vertices.length / VERTEX_FLOATS;
        const mv = mesh.verts;
        let clipIdx = -1;
        if (mesh.clips && anim.length < MAX_ANIM_INSTANCES) {
            clipIdx = anim.length;
            anim.push({ kind: "party", name: "", mesh, mx, mz, es, phase: i * 2.13, holds });
        }
        for (let k = 0; k < mv.length; k += 16) {
            const packed = clipIdx >= 0
                ? Math.floor(Math.round(mv[k + 14]) / 100) * 100 + 20
                : mv[k + 14];
            if (mesh.skin) {
                const so = (k / 16) * 10;
                skin.push(mesh.skin[so], mesh.skin[so + 1], mesh.skin[so + 2], mesh.skin[so + 3],
                    mesh.skin[so + 4], mesh.skin[so + 5], mesh.skin[so + 6], mesh.skin[so + 7],
                    mesh.skin[so + 8], mesh.skin[so + 9]);
            } else {
                skin.push(Math.floor(Math.round(mv[k + 14]) / 100), 0, 0, 0, 1, 0, 0, 0, 0, 0);
            }
            vertices.push(
                mx - mv[k + 0] * es,
                mv[k + 1] * es,
                mz - mv[k + 2] * es,
                -mv[k + 3], mv[k + 4], -mv[k + 5],
                mx, clipIdx >= 0 ? clipIdx : i * 2.13,
                mv[k + 8] * tint[0], mv[k + 9] * tint[1], mv[k + 10] * tint[2], mv[k + 11],
                mv[k + 12], mv[k + 13], packed, mv[k + 15]
            );
        }
        const mi = mesh.indices;
        for (let k = 0; k + 2 < mi.length; k += 3) {
            indices.push(base + mi[k], base + mi[k + 2], base + mi[k + 1]);
        }
        const look = gearLook(worn);
        const gear = clipIdx >= 0 && look.size ? models.get(`gear_${calling}`) : null;
        if (look.size && !gear) models.load(`gear_${calling}`);
        if (gear) {
            const gv = gear.verts, gi = gear.indices, put = new Map();
            // Where there is a solver for it, what falls from a cape or a waist is cloth.
            const cape = env.cloth ? capeOf(gear, look, mx, mz, es) : null;
            if (cape) { anim[clipIdx].cape = cape; look.delete(cape.part); }
            const place = (v) => {
                if (put.has(v)) return put.get(v);
                const k = v * 16, so = v * 10, [r, g, b] = look.get(gv[k + 6])[gv[k + 8]], lit = gv[k + 9];
                for (let n = 0; n < 10; n++) skin.push(gear.skin[so + n]);
                const at = vertices.length / VERTEX_FLOATS;
                vertices.push(
                    mx - gv[k] * es, gv[k + 1] * es, mz - gv[k + 2] * es,
                    -gv[k + 3], gv[k + 4], -gv[k + 5],
                    mx, clipIdx,
                    r * lit, g * lit, b * lit, 1,
                    MAT_ORGANIC, gv[k + 13], 20, 1
                );
                put.set(v, at);
                return at;
            };
            for (let k = 0; k + 2 < gi.length; k += 3)
                if (look.has(gv[gi[k] * 16 + 6]))
                    indices.push(place(gi[k]), place(gi[k + 2]), place(gi[k + 1]));
        }
        const shape = clipIdx >= 0 && mesh.skin ? weaponShape(holds) : null;
        if (!shape) continue;
        const left = leftHanded(holds), bone = left ? 10 : 7, hand = handOf(mesh, left);
        const size = mesh.height / 1.82;
        for (const t of shape) {
            const first = vertices.length / VERTEX_FLOATS;
            for (let k = 0; k < 9; k += 3) {
                skin.push(bone, 0, 0, 0, 1, 0, 0, 0, 0, 0);
                vertices.push(
                    mx - (hand[0] + t.p[k] * size) * es,
                    (hand[1] + t.p[k + 1] * size) * es,
                    mz - (hand[2] + t.p[k + 2] * size) * es,
                    -t.n[0], t.n[1], -t.n[2],
                    mx, clipIdx,
                    t.color[0], t.color[1], t.color[2], 1,
                    MAT_ORGANIC, t.glow, bone * 100 + 20, 1
                );
            }
            indices.push(first, first + 1, first + 2);
        }
    }

    return finish(torches, lanterns, { anim, pending, stage, foePaint });
}

// A floor of many levels: each built as a floor is, and stood on the one below.
function towerMesh(grid, env) {
    const rows = typeof grid.rows === "string" ? grid.rows.split(/\r?\n/) : grid.rows;
    const maps = levelMaps(rows, grid.levels);
    const anim = [], pending = {}, shut = [], parts = [], torches = [], lanterns = [];
    let torchColour = null;
    const fires = hallFires(maps);
    maps.forEach((map, k) => {
        const from = anim.length;
        const m = mapMesh({ ...grid, rows: map, over: maps[k + 1], under: maps[k - 1], levels: null, fires: fires.filter((f) => f[0] === k),
            leaks: k === 0 ? grid.leaks : [], places: k === 0 ? grid.places : [], dropRows: grid.dropRows }, { ...env, anim });
        const lift = STOREY * k;
        for (let i = 1; i < m.vertices.length; i += VERTEX_FLOATS) m.vertices[i] += lift;
        for (const l of m.torches) l[1] += lift;
        for (const l of m.lanterns) l[1] += lift;
        for (const inst of anim.slice(from)) {
            if (inst.kind === "npc") inst.wy = lift;
            for (const b of inst.bones || []) if (b.pivot) b.pivot[1] += lift;
            for (const p of inst.kind === "omen" ? inst.parts : []) {
                p.y = (p.y || 0) + lift;
                if (p.torch !== undefined) p.torch += torches.length;
                if (p.lantern !== undefined) p.lantern += lanterns.length;
            }
        }
        torches.push(...m.torches);
        lanterns.push(...m.lanterns);
        shut.push(...m.shut || []);
        torchColour = torchColour || m.torchColour;
        parts.push(m);
    });
    // what is built again when a model or a block comes in is the whole floor
    pending.dungeon = grid;
    pending.town = null;
    const all = (name, Type) => {
        const out = new Type(parts.reduce((n, m) => n + m[name].length, 0));
        let at = 0, base = 0;
        for (const m of parts) {
            if (name === "indices") for (let i = 0; i < m.indices.length; i++) out[at + i] = m.indices[i] + base;
            else out.set(m[name], at);
            at += m[name].length;
            base += m.vertices.length / VERTEX_FLOATS;
        }
        return out;
    };
    return { vertices: all("vertices", Float32Array), skin: all("skin", Float32Array), indices: all("indices", Uint32Array),
        torches, lanterns, anim, pending, shut, torchColour, motes: null, cloth: null };
}

function mapMesh(grid, env) {
    const { models, blocks, anim, pending, w } = begin(env);
    const { vertices, skin, indices, addQuad, addBox,
        addCylinder, addFernCluster, addEzTree, addBoulder, setTreeOpen, rig, finish } = w;
    let rows = grid.rows || [];
    if (typeof rows === "string")
        rows = rows.split(/\r?\n/);
    rows = rows.map((r) => String(r)).filter((r) => r.length > 0);
    if (rows.length === 0)
        return corridorMesh(env);

    const gh = rows.length;
    const gw = Math.max(...rows.map((r) => r.length));
    const CELL = GRID_CELL;
    const town = grid.kind === "town";
    const trail = grid.kind === "trail";
    const cistern = grid.kind === "cistern";
    const abyss = grid.kind === "abyss";
    const vault = grid.kind === "vault" || abyss;
    // The buried works below the ash vault: an older people's halls of
    // pale alloy, still lit in places by their own cold lamps.
    const ruin = grid.kind === "ruin";
    // The lower pens: a lost place behind a sealed door, where the Pale
    // Brood was bred. Skin over the old alloy, and the vats' amber.
    const pens = grid.kind === "pens";
    const outdoor = town || trail;
    const H = town ? 3.4 : 3.2;

    const torches = [];
    const lanterns = [];

    const at = (x, y) =>
        x >= 0 && y >= 0 && y < gh && x < rows[y].length
            ? rows[y][x] : '#';
    // A stair up cut into the wall: '<' climbs to daylight, 'u' to a floor above.
    const isStair = (x, y) => at(x, y) === '<' || at(x, y) === 'u';
    const isWall = (x, y) => at(x, y) === '#' || at(x, y) === '~' || at(x, y) === 'D' || isStair(x, y);
    const isOpen = (x, y) => !isWall(x, y);
    setTreeOpen(isOpen);
    const hb = (a, b) => (((a * 73856093) ^ (b * 19349663)) >>> 0) & 255;

    // The floor's mechanisms: its rune-levers (L, turned l), whose count
    // seals the stair, and its ladder's two ends.
    const floorKey = layoutKey(rows);
    let leversAll = 0, leversLeft = 0;
    for (const r of rows)
        for (const ch of r) {
            if (ch === 'L') { leversAll++; leversLeft++; }
            else if (ch === 'l') leversAll++;
        }
    const ladder = outdoor ? null : ladderEnds(rows);
    // A great hall's gallery is a storey (H) up, and the hall below it is two
    // storeys high. What stands in a gallery cell is built as on any floor
    // and then lifted.
    const levels = outdoor ? { high: new Set(), tall: new Set() } : hallLevels(rows);
    // On a floor of many levels: a hall's air, seen from above; the cells of a
    // hall that is open to the level over it; and those a ladder goes up from.
    const isAir = (x, y) => at(x, y) === 'o' && !outdoor;
    const overAir = (x, y, dir) => isAir(dir === 1 ? x + 1 : dir === 3 ? x - 1 : x, dir === 0 ? y - 1 : dir === 2 ? y + 1 : y);
    const overAt = (x, y) => (grid.over && grid.over[y] ? grid.over[y][x] : '#');
    const openOver = (x, y) => overAt(x, y) === 'o' || overAt(x, y) === ')';
    const isHigh = (x, y) => levels.high.has(x + "," + y);
    const isTall = (x, y) => levels.tall.has(x + "," + y);
    const ceilingOf = (x, y) => isTall(x, y) ? H * 2 : H;
    const lifted = (up, build) => {
        const v = vertices.length, t = torches.length, l = lanterns.length;
        build();
        if (!up) return;
        for (let i = v; i < vertices.length; i += VERTEX_FLOATS) vertices[i + 1] += H;
        for (let i = t; i < torches.length; i++) torches[i][1] += H;
        for (let i = l; i < lanterns.length; i++) lanterns[i][1] += H;
    };
    // The dungeon wall's look for this biome: wall faces, and the stone of
    // a secret door, are one stone.
    const dungeonWallMat = pens ? MAT_ORGANIC : ruin ? MAT_PANEL : vault ? MAT_IRON : MAT_STONE;
    const dungeonWallBase = ruin ? RUIN_PANEL
        : pens ? PENS_SKIN
        : abyss ? [0.09, 0.13, 0.11]
        : cistern ? [0.30, 0.40, 0.48]
        : vault ? [0.24, 0.20, 0.22]
        : [0.54, 0.50, 0.45];
    // What the chronicle sealed on this floor dresses it (burdens.js): its
    // stone tinted, and its own marks on the walls and floors.
    const dress = outdoor ? null : burdenDresser(grid.burden, {
        addBox, addCylinder, isOpen, hb, H, lanterns, CELL, rig, omen,
        wallBox: (...a) => wallBox(...a),
    });
    // The dark passenger (dungeon_crawler folk.m), when it is on a wall here:
    // the cell of the wall, its side, and whether it will stay there.
    const shade = town ? null : (grid.places || []).flatMap(([name, x, y]) => {
        const m = /^shade:([0-3]):([01])$/.exec(name);
        return m ? [{ x, y, dir: +m[1], stays: m[2] === "1" }] : [];
    })[0] || null;
    function shadeOn({ x, y, dir, stays }) {
        const inst = omen("shade", x + "," + y + "," + dir + ":" + stays);
        if (inst) {
            const [bx, bz] = facePoint(x, y, dir, 0.5, 0.01), [ax, az] = facePoint(x, y, dir, 1.5, 0.01);
            inst.parts.push({ pos: [bx * CELL, bz * CELL], move: [(ax - bx) * CELL, (az - bz) * CELL], stays });
            rig(inst.slot, 0);
        }
        // The wall behind it is lit, from nowhere, so that it can be seen.
        const [lx, lz] = facePoint(x, y, dir, 0.5, 0.62);
        lanterns.push([lx, 1.7, lz, 1.0, 0.62, 0.30, 3.4, 5.5, 18]);
        // Somebody tall in a long coat, by the half-width of them at each
        // height; then the arms, held a little off, and too long.
        const dark = [0.003, 0.003, 0.005];
        const across = [[0, 0.115], [0.25, 0.085], [0.7, 0.070], [1.15, 0.058], [1.5, 0.078], [1.72, 0.085], [1.80, 0.030],
            [1.88, 0.028], [1.94, 0.044], [2.04, 0.050], [2.13, 0.040], [2.19, 0.012]];
        const strip = (u0, u1, v0, v1) => wallBox(x, y, dir, u0, u1, v0, v1, 0.0, 0.014, dark, MAT_PLASTER, 0, 0.2, 0.5);
        const STEP = 0.05;
        for (let v = 0; v < 2.19; v += STEP) {
            const i = across.findIndex(([h]) => h > v), [h0, w0] = across[i - 1], [h1, w1] = across[i];
            const w = w0 + (w1 - w0) * (v - h0) / (h1 - h0);
            strip(0.5 - w, 0.5 + w, v, v + STEP);
        }
        for (const s of [-1, 1])
            for (let v = 0.62; v < 1.70; v += STEP) {
                const k = (1.70 - v) / 1.08, mid = 0.5 + s * (0.078 + 0.075 * k), w = 0.016 - 0.004 * k;
                if (v > 0.82) strip(mid - w, mid + w, v, v + STEP);
                else for (const f of [-1, 0, 1]) strip(mid + f * 0.013 - 0.004, mid + f * 0.013 + 0.004, v, v + STEP);
            }
        if (inst) rig();
    }
    // The floor's torches, when its burden puts them out (omens.js snuff):
    // each flame drawn as a bone that shrinks to nothing.
    let snuffInst = null, snuffN = 0;
    function snuffRig(torch, cx, cz) {
        if (!dress || !dress.torchOmen) return false;
        if (!snuffInst || snuffInst.parts.length >= 14) snuffInst = omen("snuff", "torches#" + snuffN++);
        if (!snuffInst) return false;
        const bone = snuffInst.parts.push({ pos: [cx * CELL, cz * CELL], y: 1.79, torch }) - 1;
        rig(snuffInst.slot, bone);
        return true;
    }
    const dungeonWallCol = dress
        ? dungeonWallBase.map((v, i) => Math.min(1, v * dress.wallTint[i]))
        : dungeonWallBase;

    // A point given in a wall-face frame (u along the wall, v up, d out
    // into the open cell, as faceBox takes them), in world metres; and the
    // world direction d points in, by face.
    function faceWorld(x, y, dir, u, v, d) {
        let cx, cz;
        if (dir === 0) { cx = x + u; cz = y + d; }
        else if (dir === 2) { cx = x + 1 - u; cz = y + 1 - d; }
        else if (dir === 3) { cx = x + d; cz = y + u; }
        else { cx = x + 1 - d; cz = y + 1 - u; }
        return [cx * CELL, v, cz * CELL];
    }
    const FACE_D = [[0, 0, 1], [-1, 0, 0], [0, 0, -1], [1, 0, 0]];

    // A mechanism at cell (x, y): its animation slot, or -1 when every slot
    // is taken (then its parts are drawn still). Bones are added once its
    // parts are drawn.
    // An omen of the floor's burden (omens.js): its animation slot, or null
    // when every slot is taken. Its parts are added as they are drawn.
    function omen(type, id) {
        if (anim.length >= MAX_ANIM_INSTANCES) return null;
        const inst = { kind: "omen", type, key: floorKey + ":omen:" + type + ":" + id, parts: [] };
        inst.slot = anim.push(inst) - 1;
        return inst;
    }
    function mechanism(type, x, y, open, dur) {
        if (anim.length >= MAX_ANIM_INSTANCES) return { slot: -1, bones: [] };
        const inst = { kind: "mech", type, key: floorKey + ":" + type + ":" + x + "," + y,
            open, dur, bones: [] };
        return { slot: anim.push(inst) - 1, bones: inst.bones };
    }
    // Mechanisms on the floor still shut that have nothing to draw yet: an
    // unfound secret door is wall. Their keys let one found later be seen
    // opening rather than shown open.
    const shut = [];
    for (let y = 0; y < gh; y++)
        for (let x = 0; x < rows[y].length; x++)
            if (rows[y][x] === 'D') shut.push(floorKey + ":door:" + x + "," + y);

    // Modular Blender dungeon blocks enhance (never replace) procedural dungeon geometry
    const dungeonBiome = !outdoor ? biomeFromKind(grid.kind) : null;
    let blockPlan = null;
    // Every floor is kept, of blocks or not: somebody on it may have a body yet to come.
    if (!town) pending.dungeon = grid;
    if (dungeonBiome) {
        const manifest = blocks.getManifest(dungeonBiome);
        if (!manifest) {
            blocks.requestBiome(dungeonBiome);
        } else {
            const biomeSeed = cistern ? 202 : vault ? 303 : 101;
            blockPlan = planDungeonBlocks(rows, isOpen, manifest, biomeSeed);
            // A kit block brings its own walls, which would close a stair up
            // and hide the joint round a secret door.
            for (let y = 0; y < gh; y++)
                for (let x = 0; x < gw; x++)
                    if (at(x, y) === 'O' || isHigh(x, y) || isTall(x, y) || isAir(x, y) || at(x, y) === ')' || openOver(x, y)) blockPlan.delete(`${x},${y}`);
                    else if (isStair(x, y) || at(x, y) === 'D')
                        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]])
                            blockPlan.delete(`${x + dx},${y + dy}`);
            const needed = new Set();
            for (const p of blockPlan.values()) needed.add(p.block.slug);
            blocks.requestBiome(dungeonBiome, Array.from(needed));
        }
    }
    const blockCovered = (x, y) => {
        if (!blockPlan || !dungeonBiome) return false;
        const p = blockPlan.get(`${x},${y}`);
        return !!(p && blocks.getMesh(dungeonBiome, p.block.slug));
    };

    // Place a box in local (u, v, depth) coordinates on the interior face of wall-adjacent cell (x,y)
    // dir: 0=North wall (z=y), 1=East wall (x=x+1), 2=South wall (z=y+1), 3=West wall (x=x)
    // depth > 0 protrudes into the open cell (x,y).
    function faceBox(x, y, dir, u0, u1, v0, v1, d0, d1, col,
                     matId = MAT_STONE, emissive = 0, ao = 1.0, seed = 0, uvScale = 1.0) {
        const um = (u0 + u1) * 0.5, us = Math.abs(u1 - u0);
        const vm = (v0 + v1) * 0.5, vs = Math.abs(v1 - v0);
        const dm = (d0 + d1) * 0.5, ds = Math.abs(d1 - d0);
        if (dir === 0)
            addBox(x + um, vm, y + dm, us, vs, ds, col, matId, emissive, ao, seed, uvScale);
        else if (dir === 2)
            addBox(x + (1 - um), vm, y + 1 - dm, us, vs, ds, col, matId, emissive, ao, seed, uvScale);
        else if (dir === 3)
            addBox(x + dm, vm, y + um, ds, vs, us, col, matId, emissive, ao, seed, uvScale);
        else
            addBox(x + 1 - dm, vm, y + (1 - um), ds, vs, us, col, matId, emissive, ao, seed, uvScale);
    }

    // Quad on the wall face of an open cell (x,y) facing into the cell.
    function faceQuad(x, y, dir, u0, u1, v0, v1, col,
                      off = 0.02, matId = MAT_STONE, emissive = 0, ao = 1.0, seed = 0, unitUV = false) {
        if (dir === 0) {
            addQuad([x + u0, v0, y + off], [x + u1, v0, y + off],
                [x + u1, v1, y + off], [x + u0, v1, y + off],
                [0, 0, 1], 0.65, col, matId, emissive, ao, seed, unitUV);
        } else if (dir === 2) {
            addQuad([x + (1 - u0), v0, y + 1 - off], [x + (1 - u1), v0, y + 1 - off],
                [x + (1 - u1), v1, y + 1 - off], [x + (1 - u0), v1, y + 1 - off],
                [0, 0, -1], 0.65, col, matId, emissive, ao, seed, unitUV);
        } else if (dir === 3) {
            addQuad([x + off, v0, y + u0], [x + off, v0, y + u1],
                [x + off, v1, y + u1], [x + off, v1, y + u0],
                [1, 0, 0], 0.65, col, matId, emissive, ao, seed, unitUV);
        } else {
            addQuad([x + 1 - off, v0, y + (1 - u0)], [x + 1 - off, v0, y + (1 - u1)],
                [x + 1 - off, v1, y + (1 - u1)], [x + 1 - off, v1, y + (1 - u0)],
                [-1, 0, 0], 0.65, col, matId, emissive, ao, seed, unitUV);
        }
    }

    // Quad on the exterior face of wall cell (x,y) facing toward neighbor in direction dir.
    // dir: 0=-Z (north), 1=+X (east), 2=+Z (south), 3=-X (west)
    function wallQuad(x, y, dir, u0, u1, v0, v1, col,
                      off = 0, matId = MAT_STONE, emissive = 0, ao = 1.0, seed = 0, unitUV = false) {
        if (dir === 0) {
            addQuad([x + u0, v0, y - off], [x + u1, v0, y - off],
                [x + u1, v1, y - off], [x + u0, v1, y - off],
                [0, 0, -1], 0.65, col, matId, emissive, ao, seed, unitUV);
        } else if (dir === 1) {
            addQuad([x + 1 + off, v0, y + u0], [x + 1 + off, v0, y + u1],
                [x + 1 + off, v1, y + u1], [x + 1 + off, v1, y + u0],
                [1, 0, 0], 0.65, col, matId, emissive, ao, seed, unitUV);
        } else if (dir === 2) {
            addQuad([x + u0, v0, y + 1 + off], [x + u1, v0, y + 1 + off],
                [x + u1, v1, y + 1 + off], [x + u0, v1, y + 1 + off],
                [0, 0, 1], 0.65, col, matId, emissive, ao, seed, unitUV);
        } else {
            addQuad([x - off, v0, y + u0], [x - off, v0, y + u1],
                [x - off, v1, y + u1], [x - off, v1, y + u0],
                [-1, 0, 0], 0.65, col, matId, emissive, ao, seed, unitUV);
        }
    }

    function wallBox(x, y, dir, u0, u1, v0, v1, d0, d1, col,
                     matId = MAT_STONE, emissive = 0, ao = 1.0, seed = 0, uvScale = 1.0) {
        const um = (u0 + u1) * 0.5, us = Math.abs(u1 - u0);
        const vm = (v0 + v1) * 0.5, vs = Math.abs(v1 - v0);
        const dm = (d0 + d1) * 0.5, ds = Math.abs(d1 - d0);
        if (dir === 0)
            addBox(x + um, vm, y - dm, us, vs, ds, col, matId, emissive, ao, seed, uvScale);
        else if (dir === 1)
            addBox(x + 1 + dm, vm, y + um, ds, vs, us, col, matId, emissive, ao, seed, uvScale);
        else if (dir === 2)
            addBox(x + um, vm, y + 1 + dm, us, vs, ds, col, matId, emissive, ao, seed, uvScale);
        else
            addBox(x - dm, vm, y + um, ds, vs, us, col, matId, emissive, ao, seed, uvScale);
    }

    // The stair up: a flight of real steps rising into the rock of its own
    // wall cell, through an arch, to a landing lit from above. dir is the side
    // of the cell it is walked at from; depth below 0 is into the rock.
    function stairUp(x, y, dir) {
        const seed = hb(x, y) / 255.0;
        const day = at(x, y) === '<';
        const wallMat = dungeonWallMat, wallCol = dungeonWallCol;
        const trim = ruin || pens ? RUIN_RAIL : cistern ? [0.26, 0.38, 0.44] : vault ? [0.42, 0.22, 0.18] : [0.50, 0.46, 0.41];
        const light = day ? [0.80, 0.90, 1.0] : ruin ? RUIN_GLOW : [1.0, 0.70, 0.34];
        const U0 = 0.17, U1 = 0.83, ARCH = 2.55, TOP = grid.over ? H - 0.02 : 5.2, BACK = -0.97;
        const box = (u0, u1, v0, v1, d0, d1, col, mat, glow = 0, ao = 0.95) =>
            wallBox(x, y, dir, u0, u1, v0, v1, d0, d1, col, mat, glow, ao, seed);
        const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
        // The rock either side and over the arch, as thick as the cell, so
        // the well has walls of its own; and the shaft it climbs into.
        box(0.0, U0, 0, TOP, BACK, 0, wallCol, wallMat, 0, 0.9);
        box(U1, 1.0, 0, TOP, BACK, 0, wallCol, wallMat, 0, 0.9);
        box(U0, U1, ARCH, TOP, -0.16, 0, wallCol, wallMat, 0, 0.9);
        box(0.0, 1.0, 0, TOP, BACK - 0.02, BACK, shade(wallCol, 0.8), wallMat, 0, 0.8);
        // Steps: 11 risers of 22 cm, each a full block down to the floor.
        const STEPS = 11, RISE = 0.22, GOING = 0.072;
        for (let s = 0; s < STEPS; s++) {
            const front = -0.03 - s * GOING, top = RISE * (s + 1);
            box(U0, U1, 0, top - 0.05, BACK, front, shade(trim, 0.62 + 0.03 * s), MAT_STONE, 0, 0.75 + 0.02 * s);
            // the tread, proud of its riser, so every step has an edge
            box(U0, U1, top - 0.05, top, BACK, front + 0.012, shade(trim, 0.95 + 0.03 * s), MAT_TRIM);
        }
        // The landing's light: the sky, or the lamps of the floor above.
        box(U0, U1, STEPS * RISE + 0.02, TOP - 0.1, BACK, BACK + 0.012, light, MAT_PLASTER, day ? 2.8 : 1.3, 1.0);
        // The arch: jambs on footings, a stepped head and its keystone.
        for (const [a, b] of [[U0 - 0.09, U0 + 0.01], [U1 - 0.01, U1 + 0.09]]) {
            box(a, b, 0, ARCH - 0.2, -0.05, 0.07, trim, MAT_TRIM);
            box(a - 0.02, b + 0.02, 0, 0.26, -0.05, 0.10, shade(trim, 0.85), MAT_TRIM);
            box(a - 0.02, b + 0.02, ARCH - 0.34, ARCH - 0.2, -0.05, 0.10, trim, MAT_TRIM);
        }
        box(U0 - 0.09, U0 + 0.10, ARCH - 0.2, ARCH + 0.12, -0.05, 0.07, trim, MAT_TRIM);
        box(U1 - 0.10, U1 + 0.09, ARCH - 0.2, ARCH + 0.12, -0.05, 0.07, trim, MAT_TRIM);
        box(U0 + 0.10, U1 - 0.10, ARCH - 0.06, ARCH + 0.22, -0.05, 0.07, trim, MAT_TRIM);
        box(0.45, 0.55, ARCH - 0.12, ARCH + 0.30, -0.05, 0.10, shade(trim, 1.15), MAT_TRIM);
        const [ox, oz] = [[0, -1], [1, 0], [0, 1], [-1, 0]][dir];
        lanterns.push([x + 0.5 - ox * 0.25, 3.1, y + 0.5 - oz * 0.25, light[0], light[1], light[2], day ? 3.0 : 2.0]);
        lanterns.push([x + 0.5 + ox * 0.45, 1.5, y + 0.5 + oz * 0.45, light[0], light[1], light[2], 1.0]);
    }

    // The way into the vault, at the end of the forest trail: the head of a
    // lift shaft, half taken back by the wood. Its doors jammed open long ago,
    // its car is at the bottom, and someone has since built steps down the
    // shaft. It is of the same make as the buried works, far below, and is the
    // first that is seen of them.
    function liftHead(x, y) {
        const seed = hb(x, y) / 255.0, dir = wallDir(x, y);
        const box = (u0, u1, v0, v1, d0, d1, col, mat, glow = 0, ao = 0.95) =>
            faceBox(x, y, dir, u0, u1, v0, v1, d0, d1, col, mat, glow, ao, seed);
        const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
        const FAILING = 100, RUSTED = -0.62, EATEN = -0.95;
        const old = [0.46, 0.49, 0.46], dark = shade(RUIN_PANEL, 0.30), rib = shade(RUIN_RAIL, 0.45), wood = [0.36, 0.24, 0.13], red = [1.0, 0.20, 0.10], wire = [0.07, 0.06, 0.06];
        const TOP = 2.72, PIT = -3.4, FRONT = 0.70, L = 0.14, R = 0.86, HEAD = 2.18;
        // a box leaning by a, across the doorway, about its own middle
        const leaning = (u, v, d, w, h, t, a, col, mat, glow = 0, sd = seed) => {
            const co = Math.cos(a), si = Math.sin(a), at3 = (i, j, k) => {
                const p = i * w / 2, q = j * h / 2, f = faceWorld(x, y, dir, u + (p * co - q * si) / CELL, v + p * si + q * co, d + k * t / 2);
                return [f[0] / CELL, f[1], f[2] / CELL];
            };
            const n0 = faceWorld(x, y, dir, 0, 0, 0), n1 = faceWorld(x, y, dir, 0, 0, 1), nu = faceWorld(x, y, dir, 1, 0, 0);
            const D = [n1[0] - n0[0], 0, n1[2] - n0[2]], U = [nu[0] - n0[0], 0, nu[2] - n0[2]];
            const face = (c, n) => addQuad(c[0], c[1], c[2], c[3], n, 1.0, col, mat, glow, 0.95, sd);
            const neg = v3 => v3.map(q => -q), along = [U[0] * co, si * CELL, U[2] * co], up = [-U[0] * si, co * CELL, -U[2] * si];
            face([at3(-1, -1, 1), at3(1, -1, 1), at3(1, 1, 1), at3(-1, 1, 1)], D);
            face([at3(1, -1, -1), at3(-1, -1, -1), at3(-1, 1, -1), at3(1, 1, -1)], neg(D));
            face([at3(1, -1, 1), at3(1, -1, -1), at3(1, 1, -1), at3(1, 1, 1)], along);
            face([at3(-1, -1, -1), at3(-1, -1, 1), at3(-1, 1, 1), at3(-1, 1, -1)], neg(along));
            face([at3(-1, 1, 1), at3(1, 1, 1), at3(1, 1, -1), at3(-1, 1, -1)], up);
        };

        // The shaft: panelled, ribbed, its guide rails running down out of sight.
        box(0.0, 1.0, PIT, TOP, 0.0, 0.05, dark, MAT_PANEL, RUSTED, 0.45);
        for (const [a, b] of [[0.0, L - 0.06], [R + 0.06, 1.0]]) box(a, b, PIT, TOP, 0.05, FRONT, dark, MAT_PANEL, RUSTED, 0.45);
        box(0.0, 1.0, PIT, -0.02, FRONT, 1.0, RUIN_SEAM, MAT_PANEL, 0, 0.6);
        for (let v = PIT + 0.5; v < TOP - 0.3; v += 0.75) {
            box(L - 0.06, R + 0.06, v, v + 0.07, 0.05, 0.075, rib, MAT_IRON, EATEN, 0.6);
            for (const u of [L - 0.055, R + 0.03]) box(u, u + 0.025, v, v + 0.07, 0.05, FRONT, rib, MAT_IRON, EATEN, 0.6);
        }
        for (const u of [0.24, 0.72]) box(u, u + 0.035, PIT, TOP, 0.05, 0.10, shade(RUIN_RAIL, 0.7), MAT_IRON, 0, 0.6);
        box(0.0, 1.0, TOP - 0.03, TOP, 0.05, FRONT, RUIN_SEAM, MAT_IRON, 0, 0.4);
        // The car where it fell, a lamp in it not dead yet.
        box(0.10, 0.90, PIT, PIT + 0.05, 0.05, FRONT, RUIN_GLOW, MAT_PORTAL, 1.6, 1.0);
        leaning(0.52, PIT + 0.38, 0.24, 1.7, 0.10, 0.30, 0.16, shade(old, 0.7), MAT_IRON);
        lanterns.push([x + 0.5, -1.9, y + 0.5, RUIN_GLOW[0], RUIN_GLOW[1], RUIN_GLOW[2], 1.6]);
        // Its cables: one still taut, one parted and curled.
        box(0.47, 0.478, PIT, TOP, 0.12, 0.128, [0.10, 0.10, 0.11], MAT_IRON);
        box(0.53, 0.538, 1.25, TOP, 0.13, 0.138, [0.10, 0.10, 0.11], MAT_IRON);
        leaning(0.545, 1.14, 0.134, 0.022, 0.28, 0.008, 0.45, [0.12, 0.11, 0.11], MAT_IRON);
        leaning(0.575, 0.99, 0.134, 0.022, 0.16, 0.008, 1.1, [0.12, 0.11, 0.11], MAT_IRON);

        // The steps built since: planks on stringers, and a rope to hold.
        const STEPS = 9, GOING = (FRONT - 0.10) / STEPS;
        for (let i = 0; i < STEPS; i++) {
            const v = -0.20 * (i + 1), d1 = FRONT - i * GOING, w = ((i * 7) % 3) * 0.008;
            box(0.22 + w, 0.78 - w, v - 0.05, v, d1 - GOING - 0.02, d1, shade(wood, 0.92 + ((i * 5) % 4) * 0.07), MAT_WOOD);
            for (const u of [0.245, 0.735]) box(u, u + 0.02, v - 0.34, v - 0.05, d1 - GOING, d1, shade(wood, 0.6), MAT_WOOD);
            if (i % 2 === 0) box(0.785, 0.80, v - 0.05, v + 0.80, d1 - 0.04, d1 - 0.02, shade(wood, 0.8), MAT_WOOD);
            box(0.788, 0.797, v + 0.70, v + 0.73, d1 - GOING, d1, [0.55, 0.45, 0.28], MAT_CLOTH);
        }

        for (const u of [0.262, 0.60]) {
            box(u, u + 0.024, -0.3, 1.02, FRONT - 0.05, FRONT - 0.02, wood, MAT_WOOD);
            box(u - 0.004, u + 0.028, 1.02, 1.05, FRONT - 0.055, FRONT - 0.015, shade(wood, 1.2), MAT_WOOD);
            for (let i = 0; i < 9; i++)
                box(u + 0.007, u + 0.017, 0.92 - i * 0.21, 0.95 - i * 0.19, FRONT - 0.05 - (i + 1) * GOING, FRONT - 0.05 - i * GOING, [0.62, 0.50, 0.30], MAT_CLOTH);
        }
        // boards laid over the sill, onto the first step
        for (let i = 0; i < 3; i++)
            box(0.27 + (i % 2) * 0.012, 0.62 - ((i + 1) % 2) * 0.014, 0.022, 0.055, FRONT - 0.07 + i * 0.105, FRONT + 0.03 + i * 0.105, shade(wood, 1.0 + i * 0.09), MAT_WOOD);

        // The housing, its roof and lintel, and the sill the doors ran in.
        for (const [a, b] of [[-0.02, L], [R, 1.02]]) {
            box(a, b, -0.05, TOP, FRONT, FRONT + 0.07, old, MAT_PANEL, RUSTED);
            box(a + (a > 0.5 ? 0 : 0.10), b - (a > 0.5 ? 0.10 : 0), 0, HEAD, FRONT + 0.07, FRONT + 0.085, RUIN_RAIL, MAT_IRON, EATEN);
        }
        for (const u of [-0.02, 1.0]) box(u, u + 0.02, 0, TOP, 0.0, FRONT, shade(old, 0.8), MAT_PANEL, EATEN);
        box(L, R, HEAD, TOP, FRONT, FRONT + 0.07, old, MAT_PANEL, RUSTED);
        box(-0.05, 1.05, TOP, TOP + 0.13, -0.02, FRONT + 0.14, shade(old, 0.7), MAT_IRON, EATEN);
        box(L, R, -0.05, 0.015, FRONT - 0.01, FRONT + 0.12, RUIN_RAIL, MAT_IRON, RUSTED);
        for (const d of [0.02, 0.055]) box(L, R, 0.015, 0.022, FRONT + d, FRONT + d + 0.012, RUIN_SEAM, MAT_IRON);
        // One leaf went home into the wall but for its edge; the other has come
        // off its runner and leans across the way.
        box(L, L + 0.09, 0.02, HEAD, FRONT + 0.01, FRONT + 0.035, shade(old, 1.12), MAT_PANEL, RUSTED);
        box(L + 0.082, L + 0.09, 0.02, HEAD, FRONT + 0.008, FRONT + 0.037, RUIN_SEAM, MAT_IRON);
        leaning(0.765, 1.06, FRONT + 0.05, 0.56, 2.10, 0.022, 0.10, shade(old, 1.12), MAT_PANEL, -0.52);
        // a raised rim round the leaf and a kick plate at its foot
        for (const [du, dv, w, h] of [[-0.088, 0, 0.035, 2.06], [0.088, 0, 0.035, 2.06], [0, 1.01, 0.50, 0.035], [0, -1.01, 0.50, 0.035], [0, -0.80, 0.46, 0.34]])
            leaning(0.765 + (du * CELL * Math.cos(0.1) - dv * Math.sin(0.1)) / CELL, 1.06 + du * CELL * Math.sin(0.1) + dv * Math.cos(0.1),
                FRONT + 0.063, w, h, 0.007, 0.10, shade(old, h > 0.3 && w > 0.1 ? 0.8 : 0.95), MAT_PANEL, h > 0.3 && w > 0.1 ? EATEN : RUSTED);
        leaning(0.765, 1.16, FRONT + 0.064, 0.36, 0.05, 0.006, 0.10, [0.82, 0.62, 0.12], MAT_IRON, -0.45);
        leaning(0.755, 1.34, FRONT + 0.064, 0.36, 0.05, 0.006, 0.10, [0.82, 0.62, 0.12], MAT_IRON, -0.45);
        // Over the door, a lamp for every floor there is, on a strip that has
        // dropped at one end. Some have lost their glass, two hang by their
        // wires, one is gone; only the last still catches now and then, and
        // says the car is at the bottom.
        const DROP = -0.045, slope = u => 2.335 + (u - 0.5) * CELL * DROP;
        leaning(0.5, 2.335, FRONT + 0.078, 0.52 * CELL, 0.21, 0.016, DROP, RUIN_SEAM, MAT_IRON, EATEN);
        box(0.246, 0.262, 2.30, 2.46, FRONT + 0.07, FRONT + 0.092, RUIN_RAIL, MAT_IRON, EATEN);
        const glass = [0.23, 0.075, 0.06];
        for (let i = 0; i < 8; i++) {
            const u = 0.294 + i * 0.058, v = slope(u), d = FRONT + 0.09, w = 0.122, h = 0.12;
            // the socket, and a rim round it
            leaning(u, v, d - 0.002, w + 0.02, h + 0.02, 0.006, DROP, RUIN_RAIL, MAT_IRON, EATEN);
            leaning(u, v, d + 0.001, w, h, 0.006, DROP, [0.02, 0.02, 0.02], MAT_IRON);
            if (i === 2 || i === 5) {
                // out of its socket, on its wires
                const fall = i === 2 ? 0.20 : 0.31, sway = i === 2 ? 0.35 : -0.6;
                for (const k of [-0.006, 0.007])
                    box(u + k, u + k + 0.0035, v - fall + 0.03, v, d + 0.004, d + 0.009, k < 0 ? wire : [0.30, 0.06, 0.04], MAT_IRON);
                leaning(u, v - fall, d + 0.010, w * 0.9, h * 0.9, 0.012, sway, i === 2 ? glass : RUIN_DEAD, MAT_IRON);
            } else if (i === 3) {
                // gone, but for the ends of its wires
                leaning(u - 0.006, v - 0.03, d + 0.006, 0.010, 0.09, 0.005, 0.5, wire, MAT_IRON);
                leaning(u + 0.008, v - 0.02, d + 0.006, 0.010, 0.07, 0.005, -0.7, [0.30, 0.06, 0.04], MAT_IRON);
            } else if (i === 7) {
                // a crack across it, and the glow leaking through
                const half = (k, hgt, dv, a) => leaning(u + k, v + dv, d + 0.006, w * 0.42, hgt, 0.008, a, red, MAT_IRON, 1.1, FAILING);
                half(-0.012, h, 0, DROP); half(0.012, h * 0.62, -h * 0.17, DROP);
                leaning(u, v, d + 0.012, 0.012, h * 1.1, 0.003, 0.35, wire, MAT_IRON);
            } else {
                // broken glass, still in the bottom of the rim
                leaning(u - 0.012, v - h * 0.22, d + 0.006, w * 0.40, h * 0.52, 0.006, DROP + 0.18, glass, MAT_IRON);
                leaning(u + 0.012, v - h * 0.32, d + 0.006, w * 0.38, h * 0.32, 0.006, DROP - 0.25, shade(glass, 1.3), MAT_IRON);
                if (i % 2) leaning(u + 0.014, v + h * 0.36, d + 0.006, w * 0.25, h * 0.22, 0.006, 0.6, glass, MAT_IRON);
            }
        }
        // The call plate, hanging from one screw with its wires out; the lower
        // button is lit, on and off.
        leaning(0.062, 1.17, FRONT + 0.088, 0.17, 0.34, 0.014, 0.20, RUIN_RAIL, MAT_IRON, EATEN);
        leaning(0.070, 1.25, FRONT + 0.099, 0.08, 0.06, 0.010, 0.20, [0.02, 0.02, 0.02], MAT_IRON);
        leaning(0.057, 1.11, FRONT + 0.099, 0.08, 0.06, 0.010, 0.20, RUIN_GLOW, MAT_IRON, 1.5, FAILING);
        for (const [u, h, a] of [[0.074, 0.20, 0.25], [0.084, 0.13, -0.35], [0.05, 0.15, -0.1]])
            leaning(u, 1.0 - h / 2 + 0.03, FRONT + 0.084, 0.010, h, 0.006, a, u > 0.08 ? [0.30, 0.06, 0.04] : wire, MAT_IRON);
        // A lantern the last party in left hung by the door.
        box(0.105, 0.125, 1.86, 1.90, FRONT + 0.07, FRONT + 0.14, RUIN_SEAM, MAT_IRON);
        box(0.10, 0.13, 1.60, 1.82, FRONT + 0.105, FRONT + 0.135, [1.0, 0.50, 0.14], MAT_IRON, 0.75, 1.0);
        box(0.096, 0.134, 1.82, 1.86, FRONT + 0.10, FRONT + 0.14, RUIN_SEAM, MAT_IRON);
        const lamp = faceWorld(x, y, dir, 0.16, 1.7, FRONT + 0.16);
        lanterns.push([lamp[0] / CELL, 1.7, lamp[2] / CELL, 1.0, 0.72, 0.34, 1.8]);

        // What has grown over it: the forest's own leaves (ez-tree's sprigs),
        // in clumps on the roof and falling from its corners, thick at one
        // side and thin over the door, on stems that have found their way down.
        box(-0.05, 1.05, TOP + 0.13, TOP + 0.16, -0.02, FRONT + 0.12, [0.20, 0.16, 0.09], MAT_DIRT);
        let roll = hb(x * 7 + 3, y * 5 + 1) * 7919 + 17;
        const rnd = () => { roll = (Math.imul(roll, 1103515245) + 12345) & 0x7fffffff; return (roll >>> 8) % 4096 / 4096; };
        // a sprig with its stem at (u, v, d), growing the way a says (0 is up,
        // pi is hanging), its tip coming out by lean metres; side turns it to
        // lie along the housing's flank
        const sprig = (u, v, d, size, a, lean, side = 0) => {
            const sa = Math.sin(a), ca = Math.cos(a), w = size * 0.5, k = rnd(), layer = k < 0.62 ? 3 : 0;
            const at3 = (p, q) => {
                const l = (q * sa + p * ca) / CELL, o = q / size * lean / CELL;
                const g = side ? faceWorld(x, y, dir, u + side * o, v + q * ca - p * sa, d + l) : faceWorld(x, y, dir, u + l, v + q * ca - p * sa, d + o);
                return [g[0] / CELL, g[1], g[2] / CELL];
            };
            const c = faceWorld(x, y, dir, 0, 0, 0), e = side ? faceWorld(x, y, dir, side, 0, 0) : faceWorld(x, y, dir, 0, 0, 1);
            const t = 0.75 + rnd() * 0.5;
            addQuad(at3(-w, 0), at3(w, 0), at3(w, size), at3(-w, size), [e[0] - c[0], 1.2, e[2] - c[2]], 1.0,
                [0.17 * t, 0.34 * t, 0.10 * t], MAT_LEAF_CARD, layer + 1, 0.7 + rnd() * 0.3, seed, true);
        };
        for (let i = 0; i < 46; i++) {
            // the roof's own growth, crossed so that it has depth
            const u = -0.03 + rnd() * 1.06, d = 0.05 + rnd() * (FRONT + 0.04), thick = 0.55 + 0.45 * Math.abs(u - 0.42) * 2;
            const z = (0.34 + rnd() * 0.40) * thick, a = (rnd() - 0.5) * 1.3;
            sprig(u, TOP + 0.12, d, z, a, (rnd() - 0.3) * 0.3);
            if (i % 2) sprig(u, TOP + 0.12, d, z, a, 0.1, 1);
        }
        // a stem that wanders down from the eave, putting out leaves as it goes
        const stem = (u, d, len, size, side = 0) => {
            let v = TOP + 0.12, a = (rnd() - 0.5) * 0.5;
            const end = v - len;
            while (v > end) {
                const seg = 0.13 + rnd() * 0.08, left = (v - end) / len, nu = (side ? d : u) + Math.sin(a) * seg / CELL;
                if (side) box(u, u + 0.006, v - seg, v, Math.min(d, nu), Math.max(d, nu) + 0.006, [0.20, 0.14, 0.08], MAT_BARK);
                else leaning((u + nu) / 2, v - seg / 2, d, 0.016, seg * 1.15, 0.012, Math.sin(a), [0.20, 0.14, 0.08], MAT_BARK);
                const z = size * (0.55 + 0.45 * left) * (0.7 + rnd() * 0.6);
                sprig(u, v, d + 0.006, z, Math.PI + a + (rnd() - 0.5) * 1.5, 0.05 + rnd() * 0.16, side);
                if (rnd() < 0.7) sprig(u, v - seg / 2, d + 0.012, z * 0.8, Math.PI + (rnd() < 0.5 ? -1 : 1) * (0.7 + rnd() * 0.7), 0.04 + rnd() * 0.12, side);
                v -= seg;
                if (side) d = nu; else u = nu;
                a = a * 0.5 + (rnd() - 0.5) * 0.9;
            }
        };
        const EAVE = FRONT + 0.15;
        for (const [u, len, size] of [[-0.03, 1.9, 0.50], [0.02, 1.15, 0.46], [0.07, 0.62, 0.42], [0.15, 0.34, 0.36], [0.24, 0.20, 0.30],
            [0.43, 0.12, 0.26], [0.66, 0.16, 0.28], [0.90, 0.42, 0.36], [0.97, 0.95, 0.42], [1.03, 0.55, 0.44]])
            stem(u, EAVE, len, size);
        for (const u of [-0.026, 1.022])
            for (let k = 0; k < 6; k++) stem(u, 0.06 + k * 0.125 + rnd() * 0.05, 0.35 + rnd() * rnd() * 2.0, 0.50, u < 0 ? -1 : 1);
        for (const [u, d] of [[-0.02, FRONT + 0.16], [1.02, FRONT + 0.12]]) {
            const f = faceWorld(x, y, dir, u, 0, d);
            addBoulder(f[0] / CELL, f[2] / CELL, 0.12, 0.34, 0.10, seed);
            addFernCluster(f[0] / CELL, f[2] / CELL, 0.34, [0.16, 0.38, 0.11], seed);
            const g = faceWorld(x, y, dir, u + (u < 0.5 ? -0.12 : 0.12), 0, d - 0.22);
            addEzTree(g[0] / CELL, g[2] / CELL, EZ_BUSHES[u < 0.5 ? 0 : 2], u < 0.5 ? 1.15 : 0.8, [0.20, 0.15, 0.10], [0.16, 0.34, 0.10], 41 + Math.round(u * 10), seed);
        }
        // the ground before the door, trodden bare
        box(0.06, 0.94, -0.06, 0.004, FRONT + 0.10, 1.0, [0.24, 0.18, 0.11], MAT_DIRT);
    }

    // Crossed billboard-style animated procedural torch flame
    function addTorch(x, y, dir, seed) {
        // Wrought iron wall bracket + cup + wooden handle
        wallBox(x, y, dir, 0.46, 0.54, 1.48, 1.72, 0.0, 0.04, [0.16, 0.15, 0.15], MAT_IRON, 0, 0.9, seed);
        wallBox(x, y, dir, 0.48, 0.52, 1.56, 1.62, 0.03, 0.14, [0.16, 0.15, 0.15], MAT_IRON, 0, 0.9, seed);
        wallBox(x, y, dir, 0.475, 0.525, 1.45, 1.78, 0.11, 0.16, [0.32, 0.20, 0.10], MAT_WOOD, 0, 0.95, seed);
        wallBox(x, y, dir, 0.455, 0.545, 1.74, 1.81, 0.095, 0.175, [0.22, 0.20, 0.19], MAT_IRON, 0, 0.95, seed);

        let cx = x + 0.5, cz = y + 0.5;
        if (dir === 0) cz = y - 0.135;
        else if (dir === 1) cx = x + 1.135;
        else if (dir === 2) cz = y + 1.135;
        else cx = x - 0.135;

        const r = 0.085;
        const y0 = 1.79, y1 = 2.18;
        const snuffed = snuffRig(torches.length, cx, cz);
        // Two crossed vertical quads for 3D volumetric flame from any angle
        addQuad([cx - r, y0, cz], [cx + r, y0, cz], [cx + r, y1, cz], [cx - r, y1, cz],
            [0, 0, 1], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.2, 1.0, seed, true);
        addQuad([cx, y0, cz - r], [cx, y0, cz + r], [cx, y1, cz + r], [cx, y1, cz - r],
            [1, 0, 0], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.2, 1.0, seed + 0.37, true);
        if (snuffed) rig();
        torches.push([cx, 1.98, cz]);
    }

    // A wall of the buried works: seamed alloy panels, a skirting rail, a
    // lit strip at the waist (some long dead), here and there a dead
    // screen, and on some faces a lamp panel that still casts its light.
    // A wall of the works, as the ages left it: alloy panels between
    // ribs, a bundle of conduit at its foot, a cornice; most of it dead
    // and stained, some faces broken open with the earth slumped through,
    // and here and there something that still works, faintly: a lamp
    // panel, a console with a line of glyphs, a crack in a conduit that
    // still carries light.
    function ruinWall(x, y, dir, seed) {
        const h = hb(x * 31 + dir * 7, y * 17 + 3);
        const h2 = hb(y * 13 + dir * 3, x * 29 + 5);
        // The ribs at each side of the bay, and the cornice above.
        wallBox(x, y, dir, 0, 0.07, 0, H, 0, 0.16, RUIN_RAIL, MAT_PANEL, 0, 0.75, seed);
        wallBox(x, y, dir, 0.93, 1, 0, H, 0, 0.16, RUIN_RAIL, MAT_PANEL, 0, 0.75, seed);
        wallBox(x, y, dir, 0, 1, H - 0.22, H, 0, 0.12, RUIN_RAIL, MAT_PANEL, 0, 0.8, seed);
        // The conduit at the foot: three runs of pipe in brackets.
        wallBox(x, y, dir, 0, 1, 0.08, 0.26, 0.02, 0.20, RUIN_PIPE, MAT_IRON, 0, 0.7, seed);
        wallBox(x, y, dir, 0, 1, 0.30, 0.42, 0.02, 0.14, RUIN_RAIL, MAT_IRON, 0, 0.7, seed);
        wallBox(x, y, dir, 0, 1, 0.46, 0.54, 0.02, 0.10, RUIN_PIPE, MAT_IRON, 0, 0.7, seed);
        for (const u of [0.24, 0.74])
            wallBox(x, y, dir, u, u + 0.05, 0.04, 0.58, 0, 0.23, RUIN_SEAM, MAT_IRON, 0, 0.8, seed);
        // One conduit in a few still carries a little light, seen only
        // where its casing has cracked.
        if (h2 % 5 === 0)
            wallBox(x, y, dir, 0.40, 0.58, 0.31, 0.41, 0.14, 0.15, RUIN_GLOW, MAT_TRIM, 0.55, 1.0, seed);
        const breach = h % 4 === 0;
        if (breach) {
            // The wall has given way: plates gone, the earth slumped in
            // and spilled across the foot of it, a stone or two fallen.
            wallBox(x, y, dir, 0.12, 0.88, 0.55, 2.4, -0.02, 0.01, RUIN_DEAD, MAT_STONE, 0, 0.3, seed);
            wallBox(x, y, dir, 0.08, 0.92, 0, 0.9, 0, 0.30, RUIN_EARTH, MAT_PLASTER, 0, 0.6, seed);
            wallBox(x, y, dir, 0.18, 0.78, 0.9, 1.5, 0, 0.18, RUIN_EARTH, MAT_PLASTER, 0, 0.55, seed);
            wallBox(x, y, dir, 0.30, 0.62, 1.5, 1.95, 0, 0.08, RUIN_ROCK, MAT_STONE, 0, 0.5, seed);
            wallBox(x, y, dir, 0.55, 0.80, 0, 0.26, 0.30, 0.52, RUIN_ROCK, MAT_STONE, 0, 0.6, seed);
            wallBox(x, y, dir, 0.20, 0.34, 0, 0.16, 0.34, 0.48, RUIN_ROCK, MAT_STONE, 0, 0.6, seed);
            // Roots come down through the gap.
            for (let i = 0; i < 3; i++) {
                const u = 0.25 + ((h >> (i * 2)) & 3) * 0.14;
                const len = 0.5 + ((h2 >> i) & 3) * 0.3;
                wallBox(x, y, dir, u, u + 0.025, 2.4 - len, 2.4, 0.03, 0.06, RUIN_ROOT, MAT_WOOD, 0, 0.8, seed);
            }
        } else if (h % 9 === 1) {
            // A console that still shows a line of glyphs, faintly.
            wallBox(x, y, dir, 0.18, 0.82, 0.62, 1.05, 0, 0.30, RUIN_RAIL, MAT_PANEL, 0, 0.8, seed);
            wallBox(x, y, dir, 0.22, 0.78, 1.05, 1.75, 0, 0.06, RUIN_RAIL, MAT_PANEL, 0, 0.8, seed);
            wallBox(x, y, dir, 0.26, 0.74, 1.10, 1.70, 0.06, 0.065, RUIN_DEAD, MAT_WINDOW, 0, 1.0, seed);
            const glyph = RUIN_GLYPHS[h2 % RUIN_GLYPHS.length];
            const n = 3 + (h2 & 3);
            for (let i = 0; i < n; i++) {
                const u = 0.30 + i * 0.09;
                wallBox(x, y, dir, u, u + 0.05, 1.42, 1.48, 0.065, 0.07, glyph, MAT_TRIM, 0.9, 1.0, seed);
            }
            wallBox(x, y, dir, 0.30, 0.34, 0.98, 1.0, 0.30, 0.31, RUIN_GLYPHS[1], MAT_TRIM, 0.7, 1.0, seed);
        } else if (h % 9 === 2 || h % 9 === 5) {
            // A run of conduit up the face, its joints banded.
            for (const u of [0.30, 0.46, 0.60]) {
                wallBox(x, y, dir, u, u + 0.10, 0.54, H - 0.22, 0.02, 0.13, RUIN_PIPE, MAT_IRON, 0, 0.75, seed);
                wallBox(x, y, dir, u - 0.01, u + 0.11, 1.6, 1.7, 0.01, 0.15, RUIN_SEAM, MAT_IRON, 0, 0.8, seed);
            }
        } else {
            // A plate gone here and there, the dark showing behind it.
            if (h2 % 3 === 0)
                wallBox(x, y, dir, 0.52, 0.93, 1.0, 2.0, -0.03, 0.005, RUIN_DEAD, MAT_STONE, 0, 0.3, seed);
        }
        // The lamp panels high on the wall: most dead, one in a few lit.
        if (!breach && ((x * 3 + y * 5 + dir) & 3) === 0) {
            wallBox(x, y, dir, 0.30, 0.70, 2.10, 2.40, 0, 0.06, RUIN_RAIL, MAT_PANEL, 0, 0.9, seed);
            const lampLit = h % 3 === 0;
            wallBox(x, y, dir, 0.33, 0.67, 2.14, 2.36, 0.06, 0.07,
                lampLit ? RUIN_GLOW : RUIN_DEAD, MAT_TRIM, lampLit ? 1.1 : 0, 1.0, seed);
            if (lampLit) {
                let cx = x + 0.5, cz = y + 0.5;
                if (dir === 0) cz = y - 0.2;
                else if (dir === 1) cx = x + 1.2;
                else if (dir === 2) cz = y + 1.2;
                else cx = x - 0.2;
                lanterns.push([cx, 2.2, cz, RUIN_GLOW[0], RUIN_GLOW[1], RUIN_GLOW[2], 1.3]);
            }
        }
    }

    // The works' ceiling: conduit down each corridor, sagging where its
    // hangers gave; over open floor a grille, or the rock itself where
    // the plates came down, with roots through it.
    function ruinCeiling(x, y, seed) {
        const ns = isWall(x - 1, y) && isWall(x + 1, y);
        const ew = isWall(x, y - 1) && isWall(x, y + 1);
        const h = hb(x * 11 + 5, y * 7 + 2);
        const sag = (h % 4 === 0) ? 0.18 : 0;
        if (ew) {
            addBox(x + 0.5, H - 0.34 - sag, y + 0.30, 1.0, 0.16, 0.16, RUIN_PIPE, MAT_IRON, 0, 0.8, seed);
            addBox(x + 0.5, H - 0.30, y + 0.72, 1.0, 0.10, 0.10, RUIN_RAIL, MAT_IRON, 0, 0.8, seed);
        } else if (ns) {
            addBox(x + 0.30, H - 0.34 - sag, y + 0.5, 0.16, 0.16, 1.0, RUIN_PIPE, MAT_IRON, 0, 0.8, seed);
            addBox(x + 0.72, H - 0.30, y + 0.5, 0.10, 0.10, 1.0, RUIN_RAIL, MAT_IRON, 0, 0.8, seed);
        } else if (h % 3 === 0) {
            addBox(x + 0.5, H - 0.03, y + 0.5, 0.56, 0.04, 0.56, RUIN_RAIL, MAT_IRON, 0, 0.8, seed);
            for (let i = 0; i < 4; i++)
                addBox(x + 0.29 + i * 0.14, H - 0.06, y + 0.5, 0.03, 0.03, 0.50, RUIN_SEAM, MAT_TRIM, 0, 0.8, seed);
        }
        if (h % 5 === 1) {
            // Plates fallen: the rock shows above, and roots hang through.
            addBox(x + 0.5, H - 0.02, y + 0.5, 0.7, 0.05, 0.6, RUIN_ROCK, MAT_STONE, 0, 0.5, seed);
            for (let i = 0; i < 4; i++) {
                const rx = x + 0.25 + ((h >> i) & 3) * 0.16;
                const rz = y + 0.3 + ((h >> (i + 2)) & 3) * 0.12;
                const len = 0.4 + ((h >> (i + 1)) & 3) * 0.28;
                addBox(rx, H - len * 0.5, rz, 0.025, len, 0.025, RUIN_ROOT, MAT_WOOD, 0, 0.8, seed);
            }
        }
    }

    // The works' floor: the deck under a drift of earth along the walls,
    // and now and then a fallen plate or a heap of stone.
    function ruinFloor(x, y, seed) {
        const h = hb(x * 19 + 7, y * 23 + 1);
        if (isWall(x, y - 1) && h % 2 === 0)
            addBox(x + 0.5, 0.03, y + 0.14, 0.9, 0.06, 0.28, RUIN_EARTH, MAT_PLASTER, 0, 0.6, seed);
        if (isWall(x - 1, y) && h % 3 === 0)
            addBox(x + 0.14, 0.03, y + 0.5, 0.28, 0.06, 0.8, RUIN_EARTH, MAT_PLASTER, 0, 0.6, seed);
        if (h % 7 === 3) {
            addBox(x + 0.62, 0.02, y + 0.40, 0.42, 0.03, 0.30, RUIN_PANEL, MAT_PANEL, 0, 0.7, seed);
            addBox(x + 0.30, 0.07, y + 0.70, 0.18, 0.14, 0.16, RUIN_ROCK, MAT_STONE, 0, 0.6, seed);
        }
    }

    // A wall of the pens: the alloy shows at the foot and in a rail,
    // the skin grown over the rest, veined and bulging; some faces are
    // the grate of an empty pen, and some hold a vat, lit from within,
    // with a shape in it.
    function pensWall(x, y, dir, seed) {
        const h = hb(x * 37 + dir * 5, y * 19 + 11);
        wallBox(x, y, dir, 0, 1, 0, 0.16, 0, 0.05, RUIN_RAIL, MAT_IRON, 0, 0.8, seed);
        wallBox(x, y, dir, 0, 1, H - 0.12, H, 0, 0.05, RUIN_RAIL, MAT_IRON, 0, 0.8, seed);
        for (let i = 0; i < 3; i++) {
            const u = ((h >> (i * 2)) & 3) * 0.24 + 0.1;
            wallBox(x, y, dir, u, u + 0.03, 0.16, H - 0.12, 0, 0.018, PENS_VEIN, MAT_ORGANIC, 0, 0.9, seed);
        }
        if (h % 4 === 0) {
            // An empty pen: a dark stall behind iron bars.
            wallBox(x, y, dir, 0.12, 0.88, 0.16, 1.9, 0, 0.01, [0.03, 0.02, 0.02], MAT_STONE, 0, 0.3, seed);
            for (let b = 0; b < 6; b++) {
                const u = 0.16 + b * 0.136;
                wallBox(x, y, dir, u - 0.012, u + 0.012, 0.16, 1.9, 0.05, 0.075, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
            }
            wallBox(x, y, dir, 0.1, 0.9, 1.88, 1.96, 0, 0.08, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
        } else if (h % 4 === 1) {
            // A vat half sunk in the wall, its murk lit amber, a shape curled in it.
            wallBox(x, y, dir, 0.22, 0.78, 0.16, 2.55, 0, 0.20, RUIN_RAIL, MAT_IRON, 0, 0.85, seed);
            wallBox(x, y, dir, 0.26, 0.74, 0.30, 2.40, 0.20, 0.24, PENS_MURK, MAT_WINDOW, 0.5, 1.0, seed);
            wallBox(x, y, dir, 0.40, 0.58, 0.9, 1.6, 0.16, 0.20, [0.08, 0.06, 0.05], MAT_ORGANIC, 0, 0.6, seed);
            let cx = x + 0.5, cz = y + 0.5;
            if (dir === 0) cz = y + 0.3;
            else if (dir === 1) cx = x + 0.7;
            else if (dir === 2) cz = y + 0.7;
            else cx = x + 0.3;
            lanterns.push([cx, 1.4, cz, PENS_GLOW[0], PENS_GLOW[1], PENS_GLOW[2], 1.6]);
        } else {
            // The skin bulges where something grew under it.
            const v = 0.6 + ((h >> 3) & 3) * 0.4;
            wallBox(x, y, dir, 0.25, 0.75, v, v + 0.55, 0, 0.09, PENS_WET, MAT_ORGANIC, 0, 0.9, seed);
        }
    }

    // The pens' ceiling: the skin hangs between ribs of bone-pale growth.
    function pensCeiling(x, y, seed) {
        if (hb(x * 13 + 3, y * 5 + 1) % 3 === 0)
            addBox(x + 0.5, H - 0.10, y + 0.5, 0.30, 0.18, 0.30, PENS_WET, MAT_ORGANIC, 0, 0.8, seed);
    }

    // A sealed door to the lower pens: an alloy frame on the back wall,
    // its two leaves grown shut by a pale skin, an amber slit of light
    // down the seam.
    function sealedDoor(x, y, dir, seed) {
        faceBox(x, y, dir, 0.08, 0.22, 0.0, 2.55, 0.0, 0.14, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
        faceBox(x, y, dir, 0.78, 0.92, 0.0, 2.55, 0.0, 0.14, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
        faceBox(x, y, dir, 0.06, 0.94, 2.45, 2.70, 0.0, 0.16, RUIN_RAIL, MAT_IRON, 0, 0.95, seed);
        faceBox(x, y, dir, 0.22, 0.49, 0.0, 2.45, 0.0, 0.06, RUIN_PANEL, MAT_IRON, 0, 0.9, seed);
        faceBox(x, y, dir, 0.51, 0.78, 0.0, 2.45, 0.0, 0.06, RUIN_PANEL, MAT_IRON, 0, 0.9, seed);
        faceBox(x, y, dir, 0.40, 0.60, 0.2, 2.3, 0.06, 0.10, PENS_SKIN, MAT_ORGANIC, 0, 0.9, seed);
        faceBox(x, y, dir, 0.494, 0.506, 0.3, 2.2, 0.10, 0.104, PENS_GLOW, MAT_TRIM, 1.4, 1.0, seed);
        let lx = x + 0.5, lz = y + 0.5;
        if (dir === 0) lz = y + 0.3;
        else if (dir === 2) lz = y + 0.7;
        else if (dir === 3) lx = x + 0.3;
        else lx = x + 0.7;
        lanterns.push([lx, 1.3, lz, PENS_GLOW[0], PENS_GLOW[1], PENS_GLOW[2], 1.4]);
    }

    function wallDir(x, y) {
        if (isWall(x, y - 1)) return 0;
        if (isWall(x + 1, y)) return 1;
        if (isWall(x, y + 1)) return 2;
        if (isWall(x - 1, y)) return 3;
        return 0;
    }

    function openCount(x, y) {
        let n = 0;
        if (isOpen(x, y - 1)) n++;
        if (isOpen(x + 1, y)) n++;
        if (isOpen(x, y + 1)) n++;
        if (isOpen(x - 1, y)) n++;
        return n;
    }

    function facade(x, y, dir, gate, portal, awningCol, seed) {
        const timber = [0.15, 0.095, 0.055];
        const stoneTrim = [0.42, 0.38, 0.33];
        const iron = [0.12, 0.13, 0.15];

        if (gate) {
            // Heavy stone gatehouse archway + battlements + 3D iron portcullis
            faceBox(x, y, dir, 0.0, 0.18, 0.0, 2.75, 0.0, 0.12, stoneTrim, MAT_TRIM, 0, 0.92, seed);
            faceBox(x, y, dir, 0.82, 1.0, 0.0, 2.75, 0.0, 0.12, stoneTrim, MAT_TRIM, 0, 0.92, seed);
            faceBox(x, y, dir, 0.0, 1.0, 2.22, 2.78, 0.0, 0.13, stoneTrim, MAT_TRIM, 0, 0.95, seed);
            // Keystone + crenellated parapet
            faceBox(x, y, dir, 0.42, 0.58, 2.15, 2.52, 0.0, 0.16, [0.50, 0.45, 0.39], MAT_TRIM, 0, 1.0, seed);
            for (let m = 0; m < 4; m++) {
                faceBox(x, y, dir, 0.05 + m * 0.25, 0.20 + m * 0.25, 2.78, 3.06, 0.0, 0.14,
                    stoneTrim, MAT_TRIM, 0, 0.98, seed + m);
            }
            // Deep dark gateway passage (in front of backing wall mid-rail)
            faceQuad(x, y, dir, 0.17, 0.83, 0.0, 2.22, [0.015, 0.015, 0.02], 0.06, MAT_STONE, 0, 0.25, seed);
            // 3D wrought-iron portcullis bars
            for (let b = 0; b < 5; b++) {
                const u = 0.23 + b * 0.135;
                faceBox(x, y, dir, u - 0.014, u + 0.014, 0.0, 2.22, 0.075, 0.11, iron, MAT_IRON, 0, 0.95, seed);
            }
            for (let b = 0; b < 3; b++) {
                const v = 0.52 + b * 0.56;
                faceBox(x, y, dir, 0.17, 0.83, v - 0.018, v + 0.018, 0.07, 0.105, iron, MAT_IRON, 0, 0.95, seed);
            }
            // Flanking gate lanterns
            for (const lu of [0.10, 0.90]) {
                faceBox(x, y, dir, lu - 0.02, lu + 0.02, 1.80, 1.85, 0.08, 0.22, iron, MAT_IRON, 0, 0.9, seed);
                faceBox(x, y, dir, lu - 0.045, lu + 0.045, 1.60, 1.80, 0.15, 0.24, [1.0, 0.72, 0.28], MAT_WINDOW, 1.6, 1.0, seed);
            }
            let lx = x + 0.5, lz = y + 0.5;
            if (dir === 0) lz = y + 0.25;
            else if (dir === 2) lz = y + 0.75;
            else if (dir === 3) lx = x + 0.25;
            else lx = x + 0.75;
            lanterns.push([lx, 1.8, lz]);
        } else if (portal) {
            // Carved stone portal archway with animated arcane vortex
            faceBox(x, y, dir, 0.08, 0.20, 0.0, 2.45, 0.0, 0.12, [0.36, 0.38, 0.48], MAT_TRIM, 0, 0.9, seed);
            faceBox(x, y, dir, 0.80, 0.92, 0.0, 2.45, 0.0, 0.12, [0.36, 0.38, 0.48], MAT_TRIM, 0, 0.9, seed);
            faceBox(x, y, dir, 0.06, 0.94, 2.35, 2.58, 0.0, 0.14, [0.40, 0.42, 0.54], MAT_TRIM, 0, 0.95, seed);
            faceQuad(x, y, dir, 0.19, 0.81, 0.04, 2.36, [0.25, 0.55, 1.0], 0.04, MAT_PORTAL, 1.8, 1.0, seed, true);
            let px = x + 0.5, pz = y + 0.5;
            if (dir === 0) pz = y + 0.35;
            else if (dir === 2) pz = y + 0.65;
            else if (dir === 3) px = x + 0.35;
            else px = x + 0.65;
            lanterns.push([px, 1.3, pz, 0.35, 0.62, 1.0, 3.2]);
        } else {
            // Shop / Inn Tudor storefront facade
            // Stone base plinth + timber frame posts
            faceBox(x, y, dir, 0.0, 1.0, 0.0, 0.36, 0.0, 0.05, stoneTrim, MAT_TRIM, 0, 0.85, seed);
            faceBox(x, y, dir, 0.02, 0.08, 0.0, 2.75, 0.0, 0.07, timber, MAT_WOOD, 0, 0.92, seed);
            faceBox(x, y, dir, 0.92, 0.98, 0.0, 2.75, 0.0, 0.07, timber, MAT_WOOD, 0, 0.92, seed);
            faceBox(x, y, dir, 0.0, 1.0, 1.72, 1.80, 0.0, 0.065, timber, MAT_WOOD, 0, 0.95, seed);

            // The door, the plainest thing on the front to see: broad, its
            // planks painted in the shop's colour, a lit pane over it, a
            // brass ring, and a worn step.
            faceBox(x, y, dir, 0.27, 0.73, 0.0, 0.08, 0.0, 0.20, stoneTrim, MAT_TRIM, 0, 1.0, seed);
            faceBox(x, y, dir, 0.28, 0.34, 0.08, 1.74, 0.0, 0.10, timber, MAT_WOOD, 0, 0.9, seed);
            faceBox(x, y, dir, 0.66, 0.72, 0.08, 1.74, 0.0, 0.10, timber, MAT_WOOD, 0, 0.9, seed);
            const paint = awningCol.map((c) => Math.min(0.75, c * 1.15 + 0.05));
            for (let p = 0; p < 4; p++)
                faceBox(x, y, dir, 0.342 + p * 0.08, 0.418 + p * 0.08, 0.08, 1.40, 0.02, 0.05,
                    paint, MAT_WOOD, 0.10, 1.0, seed + p * 0.2);
            for (const v of [0.34, 1.10])
                faceBox(x, y, dir, 0.34, 0.60, v, v + 0.06, 0.05, 0.065, iron, MAT_IRON, 0, 0.95, seed);
            faceBox(x, y, dir, 0.60, 0.635, 0.70, 0.80, 0.05, 0.10, [0.95, 0.72, 0.28], MAT_IRON, 0.35, 1.0, seed);
            faceBox(x, y, dir, 0.34, 0.66, 1.40, 1.45, 0.0, 0.08, timber, MAT_WOOD, 0, 0.9, seed);
            faceQuad(x, y, dir, 0.34, 0.66, 1.45, 1.72, [1.0, 0.80, 0.42], 0.04, MAT_WINDOW, 1.44, 1.0, seed, true);

            // Small dark shop windows either side, so the lit door stands out
            for (const [wu0, wu1] of [[0.09, 0.23], [0.77, 0.91]]) {
                faceBox(x, y, dir, wu0 - 0.02, wu1 + 0.02, 0.94, 1.00, 0.0, 0.09, timber, MAT_WOOD, 0, 0.9, seed);
                faceBox(x, y, dir, wu0 - 0.02, wu1 + 0.02, 1.48, 1.54, 0.0, 0.07, timber, MAT_WOOD, 0, 0.9, seed);
                faceQuad(x, y, dir, wu0, wu1, 1.00, 1.48, [0.16, 0.20, 0.26], 0.035, MAT_WINDOW, 0.0, 1.0, seed + wu0 * 10, true);
            }

            // Carved framed wooden signboard above doorway
            faceBox(x, y, dir, 0.16, 0.84, 1.88, 2.34, 0.02, 0.07, timber, MAT_WOOD, 0, 0.95, seed);
            faceQuad(x, y, dir, 0.18, 0.82, 1.91, 2.31, [0.85, 0.62, 0.28], 0.075, MAT_SIGN, 0.65, 1.0, seed, true);

            // Protruding colorful fabric/timber awning + brackets
            faceBox(x, y, dir, 0.02, 0.98, 2.52, 2.68, 0.0, 0.34, awningCol, MAT_ROOF, 0, 0.96, seed);
            faceBox(x, y, dir, 0.08, 0.13, 2.32, 2.52, 0.0, 0.26, timber, MAT_WOOD, 0, 0.85, seed);
            faceBox(x, y, dir, 0.87, 0.92, 2.32, 2.52, 0.0, 0.26, timber, MAT_WOOD, 0, 0.85, seed);

            // Warm glowing shop lantern
            faceBox(x, y, dir, 0.48, 0.52, 2.36, 2.42, 0.05, 0.26, iron, MAT_IRON, 0, 0.9, seed);
            faceBox(x, y, dir, 0.455, 0.545, 2.18, 2.36, 0.18, 0.27, [1.0, 0.74, 0.32], MAT_WINDOW, 1.75, 1.0, seed);
            let lx = x + 0.5, lz = y + 0.5;
            if (dir === 0) lz = y + 0.28;
            else if (dir === 2) lz = y + 0.72;
            else if (dir === 3) lx = x + 0.28;
            else lx = x + 0.72;
            lanterns.push([lx, 2.25, lz]);
        }
    }

    // The pens' way out: the inside of the sealed door, an alloy frame
    // standing open on the cold light of the floor it came from.
    function pensDoorway(x, y, seed) {
        addBox(x + 0.18, 1.25, y + 0.5, 0.12, 2.5, 0.14, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
        addBox(x + 0.82, 1.25, y + 0.5, 0.12, 2.5, 0.14, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
        addBox(x + 0.5, 2.55, y + 0.5, 0.80, 0.16, 0.16, RUIN_RAIL, MAT_IRON, 0, 0.9, seed);
        addQuad([x + 0.24, 0.0, y + 0.5], [x + 0.76, 0.0, y + 0.5],
            [x + 0.76, 2.47, y + 0.5], [x + 0.24, 2.47, y + 0.5],
            [0, 0, 1], 1.0, [0.62, 0.96, 0.88], MAT_PORTAL, 0.5, 1.0, seed);
        lanterns.push([x + 0.5, 1.6, y + 0.5, RUIN_GLOW[0], RUIN_GLOW[1], RUIN_GLOW[2], 1.6]);
    }

    // A still model of the pipeline's, height metres tall, turned by yaw, at a
    // place in cells.  0 while it is still to come, and asked for.
    function prop(name, cx, cz, height, yaw, seed) {
        const mesh = models.get(name);
        if (!mesh) { models.load(name); return 0; }
        const s = height / mesh.height, cy = Math.cos(yaw), sy = Math.sin(yaw);
        // a prop has its own proportions; the grid's x and z are scaled later
        const across = name === "prop_portal" ? s : s / CELL;
        const base = vertices.length / VERTEX_FLOATS, v = mesh.verts;
        const baked = BAKED_PROPS.has(name);
        for (let k = 0; k < v.length; k += 16) {
            skin.push(0, 0, 0, 0, 0, 0, 0, 0, baked ? v[k + 6] : 0, baked ? v[k + 7] : 0);
            const px = v[k] * across, pz = v[k + 2] * across, nx = v[k + 3], nz = v[k + 5];
            vertices.push(cx + px * cy + pz * sy, v[k + 1] * s, cz - px * sy + pz * cy,
                nx * cy + nz * sy, v[k + 4], -nx * sy + nz * cy,
                v[k + 6], v[k + 7], v[k + 8], v[k + 9], v[k + 10], v[k + 11], MAT_ORGANIC, 0, seed, 0.0);
        }
        const ix = mesh.indices;
        for (let k = 0; k + 2 < ix.length; k += 3) indices.push(base + ix[k], base + ix[k + 1], base + ix[k + 2]);
        return 1;
    }

    // The town's kit (town-kit.js), and what of it stands: a front on a wall
    // cell's face, a door's front, a thing in the street.  Each is false until
    // the kit is in, and the boxes are drawn instead.
    const kit = town ? models.get("town_kit") : null;
    if (town && !kit) models.load("town_kit");
    const pen = { vertices, skin, indices };
    const quarters = town ? townPlaces(grid.places) : {};
    const styles = new Map();
    function styleAt(x, y) {
        const house = houseAt(x, y);
        if (!house) return null;
        if (!styles.has(house.id)) styles.set(house.id, styleOf(quarters, house, hb));
        return STYLES[styles.get(house.id)] || null;
    }
    const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    function front(name, x, y, dir, h, seed, extra = {}) {
        const [nx, nz] = OUT[dir];
        return putPart(pen, kit, name, { cx: x + 0.5 + nx * 0.5, cz: y + 0.5 + nz * 0.5, w: CELL, h, d: 0.42,
            yaw: Math.atan2(nx, nz), back: true, seed, cell: CELL, ...extra });
    }
    // A lamp on an iron arm, hung this far out (in cells) from the wall.
    function wallLamp(x, y, dir, out, seed) {
        const iron = [0.14, 0.14, 0.16];
        wallBox(x, y, dir, 0.49, 0.51, 2.17, 2.20, 0, out + 0.045, iron, MAT_IRON, 0, 0.9, seed);
        wallBox(x, y, dir, 0.465, 0.535, 2.11, 2.15, out, out + 0.07, iron, MAT_IRON, 0, 0.9, seed);
        wallBox(x, y, dir, 0.475, 0.525, 1.94, 2.11, out + 0.01, out + 0.06, [1.0, 0.58, 0.16], MAT_IRON, 0.7, 1.0, seed);
        wallBox(x, y, dir, 0.465, 0.535, 1.91, 1.94, out, out + 0.07, iron, MAT_IRON, 0, 0.9, seed);
    }
    // The door cell's front goes on the wall it is seen on; its lamp stays lit.
    function doorFront(x, y, seed) {
        const name = DOOR_FRONTS[at(x, y)];
        if (!town || !name) return false;
        const d = wallDir(x, y), [dx, dz] = OUT[d];
        const house = houseAt(x + dx, y + dz);
        if (!front(name, x + dx, y + dz, (d + 2) % 4, house ? house.h - (styleAt(x + dx, y + dz) ? roofFor(house, styleAt(x + dx, y + dz)).eave : 0) : H, seed, { d: 0.55, lit: () => true })) return false;
        lanterns.push([x + 0.5 + dx * 0.2, 2.2, y + 0.5 + dz * 0.2, 1.0, 0.74, 0.36, 2.2]);
        return true;
    }
    // Street furniture, out of the way of walking: a lamp at a house's corner,
    // a cart or a stall in a recess no one stands in.
    function furnish(x, y, seed) {
        const roll = hb(x * 17 + 5, y * 31 + 9);
        if (quarters.npcs.some((n) => n.x === x && n.y === y)) return;
        if (quarters.hatch && quarters.hatch[0] === x && quarters.hatch[1] === y) return;
        if (openCount(x, y) === 1) {
            const dir = OUT.findIndex(([dx, dz]) => isOpen(x + dx, y + dz));
            const [dx, dz] = OUT[dir];
            putPart(pen, kit, roll % 2 ? "prop_cart" : "prop_stall", { cx: x + 0.5 - dx * 0.2, cz: y + 0.5 - dz * 0.2,
                h: roll % 2 ? 1.5 : 2.3, yaw: Math.atan2(dx, dz), seed, cell: CELL });
            return;
        }
        if (roll % 5 !== 0) return;
        for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            if (!isWall(x + ax, y + az) || !isOpen(x + ax, y) || !isOpen(x, y + az)) continue;
            const cx = x + 0.5 + ax * 0.38, cz = y + 0.5 + az * 0.38;
            if (putPart(pen, kit, "prop_lamp", { cx, cz, h: 2.9, seed, cell: CELL }))
                lanterns.push([cx - ax * 0.05, 2.5, cz - az * 0.05, 1.0, 0.76, 0.38, 2.6]);
            return;
        }
    }

    // Whether the face d of a wall cell is the one a door is on.
    function doorOn(x, y, d) {
        const [dx, dz] = OUT[d];
        return !!DOOR_FRONTS[at(x + dx, y + dz)] && wallDir(x + dx, y + dz) === (d + 2) % 4;
    }

    const lost = [];	// people a quest is after, stood with the town's below
    const candle = (x, y, seed, light = [x + 0.72, 0.9, y + 0.60, 1.0, 0.72, 0.34, 2.2]) => {
        addBox(x + 0.72, 0.08, y + 0.60, 0.035, 0.16, 0.035, [0.86, 0.80, 0.64], MAT_PLASTER, 0.2, 1.0, seed);
        addBox(x + 0.72, 0.19, y + 0.60, 0.016, 0.06, 0.016, [1.0, 0.72, 0.30], MAT_WINDOW, 2.4, 1.0, seed);
        lanterns.push(light);
    };
    // Whoever is lost here goes about it, as the town's walkers do the streets.
    if (!town)
        for (const w of grid.walkers || [])
            if (WALKERS[w.look]) lost.push([WALKERS[w.look][0], w.x + 0.5, w.y + 0.5, 0, 1, 0, w.n]);
    // Those who live here, each by a light of their own: they look round at
    // whoever comes near, as the town's walkers do.
    if (!town)
        for (const { who, x, y } of townPlaces(grid.places).npcs) {
            const look = VAULT_LOOK[who];
            if (!look) continue;
            candle(x, y, hb(x, y) / 255.0, [x + 0.5, 2.3, y + 0.5, 1.0, 0.80, 0.50, 4.0]);
            lost.push([look.model, x + 0.5, y + 0.5, 0, look.scale, 1.3, who, look.dyes || 0, look.hair || null, look.wear, look.suit || null]);
        }

    function feature(x, y, c) {
        const seed = hb(x, y) / 255.0;
        if (pens && c === "X") {
            pensDoorway(x, y, seed);
            return;
        }
        if (c === 'S' && !town) {
            // A camp trader's stall in the dungeon: a plank
            // counter, a striped awning, a hanging lantern.
            addBox(x + 0.5, 0.55, y + 0.62, 0.92, 1.1, 0.30, [0.42, 0.28, 0.14], MAT_WOOD, 0, 0.9, seed);
            addBox(x + 0.5, 1.14, y + 0.60, 0.98, 0.08, 0.36, [0.66, 0.50, 0.26], MAT_WOOD, 0, 0.95, seed);
            addBox(x + 0.16, 1.55, y + 0.55, 0.07, 1.9, 0.07, [0.30, 0.19, 0.09], MAT_WOOD, 0, 0.9, seed);
            addBox(x + 0.84, 1.55, y + 0.55, 0.07, 1.9, 0.07, [0.30, 0.19, 0.09], MAT_WOOD, 0, 0.9, seed);
            addBox(x + 0.5, 2.52, y + 0.55, 1.06, 0.10, 0.62, [0.68, 0.20, 0.14], MAT_PLASTER, 0, 1.0, seed);
            addBox(x + 0.30, 0.92, y + 0.44, 0.16, 0.20, 0.16, [1.0, 0.80, 0.35], MAT_IRON, 1.4, 1.0, seed);
            addBox(x + 0.68, 0.98, y + 0.44, 0.22, 0.12, 0.18, [0.55, 0.42, 0.20], MAT_WOOD, 0, 0.9, seed);
            lanterns.push([x + 0.5, 2.0, y + 0.5, 1.0, 0.76, 0.34, 2.0]);
        }
        else if (doorFront(x, y, seed)) { /* the kit's own shop front */ }
        else if (c === 'I')
            facade(x, y, wallDir(x, y), false, false, [0.56, 0.36, 0.12], seed);
        else if (c === 'S')
            facade(x, y, wallDir(x, y), false, false, [0.68, 0.20, 0.14], seed);
        else if (c === 'W')
            facade(x, y, wallDir(x, y), false, false, [0.30, 0.26, 0.24], seed);
        else if (c === 'A' && !town) {
            // A dungeon shrine stands in the room, not on a
            // wall: a stone altar under a small arch, with a
            // warm light burning between the pillars.  It is
            // stepped on, so nothing here is a door, a window,
            // a signboard, or an awning.
            addBox(x + 0.5, 0.11, y + 0.5, 0.88, 0.22, 0.88, [0.46, 0.44, 0.40], MAT_STONE, 0, 0.9, seed);
            addBox(x + 0.5, 0.30, y + 0.5, 0.66, 0.16, 0.66, [0.52, 0.50, 0.45], MAT_STONE, 0, 0.9, seed);
            addBox(x + 0.5, 0.62, y + 0.5, 0.52, 0.48, 0.40, [0.48, 0.46, 0.42], MAT_STONE, 0, 0.9, seed);
            addBox(x + 0.22, 1.30, y + 0.5, 0.13, 1.85, 0.13, [0.50, 0.48, 0.43], MAT_STONE, 0, 0.9, seed);
            addBox(x + 0.78, 1.30, y + 0.5, 0.13, 1.85, 0.13, [0.50, 0.48, 0.43], MAT_STONE, 0, 0.9, seed);
            addBox(x + 0.5, 2.28, y + 0.5, 0.78, 0.14, 0.18, [0.54, 0.52, 0.47], MAT_STONE, 0, 0.95, seed);
            addBox(x + 0.5, 0.94, y + 0.5, 0.16, 0.18, 0.10, [1.0, 0.78, 0.34], MAT_WINDOW, 1.8, 1.0, seed);
            addBox(x + 0.30, 0.90, y + 0.38, 0.06, 0.10, 0.06, [1.0, 0.72, 0.30], MAT_WINDOW, 1.5, 1.0, seed);
            addBox(x + 0.70, 0.90, y + 0.38, 0.06, 0.10, 0.06, [1.0, 0.72, 0.30], MAT_WINDOW, 1.5, 1.0, seed);
            addQuad([x + 0.10, 0.03, y + 0.90], [x + 0.90, 0.03, y + 0.90],
                [x + 0.90, 0.03, y + 0.10], [x + 0.10, 0.03, y + 0.10],
                [0, 1, 0], 1.0, [1.0, 0.78, 0.34], MAT_PORTAL, 1.1, 1.0, seed);
            lanterns.push([x + 0.5, 1.35, y + 0.5, 1.0, 0.78, 0.34, 2.4]);
        }
        else if (c === 'A')
            facade(x, y, wallDir(x, y), false, false, [0.16, 0.45, 0.38], seed);
        else if (c === 'O' && !outdoor) {
            // A pillar the party goes round: a plinth, a drum of the floor's
            // own stone and a capital under the ceiling.
            const trim = ruin || pens ? RUIN_RAIL : cistern ? [0.26, 0.38, 0.44] : vault ? [0.42, 0.22, 0.18] : [0.50, 0.46, 0.41];
            const cx = x + 0.5, cz = y + 0.5, top = ceilingOf(x, y);
            addBox(cx, 0.12, cz, 0.62, 0.24, 0.62, trim, dungeonWallMat, 0, 0.8, seed);
            addCylinder(cx, 0.24, top - 0.24, cz, 0.24, 0.22, 12, dungeonWallCol, dungeonWallMat, seed);
            addCylinder(cx, 0.24, 0.38, cz, 0.28, 0.26, 12, trim, dungeonWallMat, seed);
            addCylinder(cx, top - 0.40, top - 0.24, cz, 0.24, 0.30, 12, trim, dungeonWallMat, seed);
            addBox(cx, top - 0.12, cz, 0.62, 0.24, 0.62, trim, dungeonWallMat, 0, 0.8, seed);
        }
        else if (c === 'O') {
            // The town's well: a stone ring, its water, the frame and
            // bucket over it. town-trouble.js may spoil the water.
            const cx = x + 0.5, cz = y + 0.5;
            const own = putPart(pen, kit, "prop_well", { cx, cz, h: 2.5, seed, cell: CELL });
            if (own) return;
            addCylinder(cx, 0, 0.75, cz, 0.26, 0.26, 14, [0.46, 0.44, 0.40], MAT_STONE, seed);
            addCylinder(cx, 0.70, 0.78, cz, 0.28, 0.28, 14, [0.36, 0.34, 0.31], MAT_STONE, seed);
            addBox(cx, 0.64, cz, 0.38, 0.01, 0.38, [0.16, 0.22, 0.24], MAT_WATER, 0.04, 1.0, seed);
            for (const dx of [-0.24, 0.24])
                addBox(cx + dx, 1.25, cz, 0.05, 1.0, 0.05, [0.30, 0.20, 0.10], MAT_WOOD, 0, 0.9, seed);
            addBox(cx, 1.75, cz, 0.54, 0.06, 0.06, [0.30, 0.20, 0.10], MAT_WOOD, 0, 0.9, seed);
            addBox(cx, 1.62, cz, 0.62, 0.04, 0.30, [0.28, 0.18, 0.10], MAT_ROOF, 0, 0.9, seed);
            addBox(cx, 1.35, cz, 0.07, 0.13, 0.07, [0.25, 0.24, 0.22], MAT_IRON, 0, 0.9, seed);
        }
        else if (c === 'K') {
            // The town board, free-standing in the square and turned to the
            // stair the party comes up by, a lantern lit on each post; and
            // at its foot the memorial stone cut with the keepers' names.
            // What they say is the game's (history.b).
            let ey = y + 1;
            for (let r = 0; r < gh; r++) if (rows[r].includes('E')) ey = r;
            const f = ey >= y ? 1 : -1;	// the way its face looks, along z
            if (!prop("prop_notice_board", x + 0.5, y + 0.5, 2.6, f > 0 ? 0 : Math.PI, seed)) {
                const wood = [0.34, 0.23, 0.12], paper = [0.78, 0.71, 0.55], ink = [0.10, 0.08, 0.07];
                for (const u of [0.08, 0.92]) addBox(x + u, 1.2, y + 0.5, 0.07, 2.4, 0.07, wood, MAT_WOOD, 0, 0.9, seed);
                addBox(x + 0.5, 1.45, y + 0.5, 0.80, 1.25, 0.04, [0.26, 0.18, 0.10], MAT_WOOD, 0, 0.9, seed);
                addBox(x + 0.5, 2.42, y + 0.5, 1.02, 0.10, 0.34, [0.48, 0.17, 0.12], MAT_ROOF, 0, 0.95, seed);
                for (const [u, v, du, dv] of [[0.24, 1.74, 0.17, 0.46], [0.50, 1.78, 0.24, 0.40], [0.75, 1.70, 0.16, 0.50],
                    [0.30, 1.16, 0.22, 0.44], [0.62, 1.18, 0.26, 0.48]]) {
                    for (const side of [f, -f]) {
                        addBox(x + u, v, y + 0.5 + side * 0.026, du, dv, 0.006, paper, MAT_PLASTER, 0.10, 1.0, seed);
                        for (let k = 0; k * 0.06 < dv - 0.14; k++)
                            addBox(x + u - (k % 3) * 0.008, v + dv / 2 - 0.08 - k * 0.06, y + 0.5 + side * 0.031,
                                du * (0.80 - (k % 3) * 0.10), 0.014, 0.003, ink, MAT_PLASTER, 0, 0.8, seed);
                    }
                }
                addBox(x + 0.54, 1.64, y + 0.5 + f * 0.034, 0.045, 0.07, 0.01, [0.62, 0.08, 0.06], MAT_PLASTER, 0, 1.0, seed);
                for (const u of [0.08, 0.92]) {
                    addBox(x + u, 2.02, y + 0.5 + f * 0.09, 0.09, 0.22, 0.09, [1.0, 0.76, 0.34], MAT_WINDOW, 2.0, 1.0, seed);
                    addBox(x + u, 2.16, y + 0.5 + f * 0.09, 0.11, 0.05, 0.11, [0.14, 0.13, 0.13], MAT_IRON, 0, 0.9, seed);
                }
            }
            for (const u of [0.08, 0.92]) lanterns.push([x + u, 2.0, y + 0.5 + f * 0.16, 1.0, 0.76, 0.36, 1.2]);
            addBox(x + 0.5, 0.30, y + 0.5 - f * 0.30, 0.34, 0.60, 0.10, [0.50, 0.49, 0.46], MAT_STONE, 0, 0.9, seed);
        }
        else if (c === 'h') {
            // The lair of what the board wants dead: what it has eaten,
            // and the claw marks it keeps count with.
            const bone = [0.74, 0.70, 0.58];
            for (let i = 0; i < 9; i++) {
                const a = i * 2.4 + seed * 6, r = 0.10 + 0.035 * i;
                const len = 0.10 + ((i * 7) % 5) * 0.03, along = i % 2;
                addBox(x + 0.5 + Math.cos(a) * r, 0.05 + (i % 3) * 0.05, y + 0.5 + Math.sin(a) * r,
                    along ? len : 0.025, 0.06, along ? 0.025 : len, bone, MAT_ORGANIC, 0, 0.9, seed);
            }
            for (const [u, v] of [[0.38, 0.44], [0.60, 0.58]]) {
                addBox(x + u, 0.17, y + v, 0.09, 0.22, 0.10, bone, MAT_ORGANIC, 0, 0.95, seed);
                addBox(x + u - 0.02, 0.19, y + v + 0.052, 0.022, 0.05, 0.004, [0.05, 0.03, 0.03], MAT_ORGANIC, 0, 0.9, seed);
                addBox(x + u + 0.02, 0.19, y + v + 0.052, 0.022, 0.05, 0.004, [0.05, 0.03, 0.03], MAT_ORGANIC, 0, 0.9, seed);
            }
            for (let i = 0; i < 4; i++)
                addBox(x + 0.29 + i * 0.05, 0.012, y + 0.80, 0.012, 0.012, 0.24, [0.30, 0.03, 0.02], MAT_ORGANIC, 0, 0.9, seed);
            lanterns.push([x + 0.5, 0.9, y + 0.5, 1.0, 0.22, 0.12, 1.8]);
        }
        else if (c === 'g') {
            // A lost thing in its wrappings, corded, with a tag, and a
            // lamp somebody left by it that has not gone out.
            addBox(x + 0.5, 0.16, y + 0.5, 0.22, 0.32, 0.17, [0.48, 0.38, 0.24], MAT_PLASTER, 0, 0.95, seed);
            addBox(x + 0.5, 0.35, y + 0.5, 0.10, 0.08, 0.09, [0.52, 0.42, 0.27], MAT_PLASTER, 0, 0.95, seed);
            addBox(x + 0.5, 0.17, y + 0.5, 0.228, 0.035, 0.178, [0.55, 0.12, 0.08], MAT_WOOD, 0, 0.95, seed);
            addBox(x + 0.5, 0.17, y + 0.5, 0.03, 0.33, 0.178, [0.55, 0.12, 0.08], MAT_WOOD, 0, 0.95, seed);
            addBox(x + 0.57, 0.24, y + 0.592, 0.06, 0.10, 0.004, [0.80, 0.74, 0.58], MAT_PLASTER, 0.1, 1.0, seed);
            addBox(x + 0.74, 0.11, y + 0.56, 0.06, 0.20, 0.06, [1.0, 0.78, 0.36], MAT_WINDOW, 2.0, 1.0, seed);
            addBox(x + 0.74, 0.23, y + 0.56, 0.08, 0.04, 0.08, [0.14, 0.13, 0.13], MAT_IRON, 0, 0.9, seed);
            lanterns.push([x + 0.74, 0.6, y + 0.56, 1.0, 0.78, 0.38, 2.0]);
        }
        else if (c === 'v') {
            // Somebody lost, standing by the last of a candle.
            candle(x, y, seed);
            let yaw = 0;	// towards the way in
            for (const [dx, dy, a] of [[0, 1, 0], [1, 0, Math.PI / 2], [0, -1, Math.PI], [-1, 0, -Math.PI / 2]])
                if (isOpen(x + dx, y + dy)) { yaw = a; break; }
            lost.push([seed < 0.34 ? "npc_townsfolk" : seed < 0.67 ? "npc_townsfolk_b" : "npc_townsfolk_c",
                x + 0.5, y + 0.5, yaw]);
        }
        else if (c === 'b') {
            // What a tale at the public house led to: bones laid along the
            // wall, a pack and a dead lamp.
            const bone = [0.70, 0.66, 0.55];
            const [dx, dz] = OUT[wallDir(x, y)];
            const cx = x + 0.5 + dx * 0.26, cz = y + 0.5 + dz * 0.26;
            const lay = (a, o, len, wide) => addBox(cx + dz * a + dx * o, 0.05, cz + dx * a + dz * o,
                dz ? len : wide, 0.05, dz ? wide : len, bone, MAT_ORGANIC, 0, 0.9, seed);
            lay(-0.02, 0.05, 0.24, 0.02); lay(-0.04, -0.02, 0.22, 0.02);
            for (let i = 0; i < 4; i++) lay(0.10 + i * 0.035, 0.015, 0.014, 0.12);
            addBox(cx + dz * 0.27, 0.10, cz + dx * 0.27, 0.075, 0.20, 0.075, bone, MAT_ORGANIC, 0, 0.95, seed);
            addBox(cx - dz * 0.24, 0.16, cz - dx * 0.24, 0.15, 0.32, 0.12, [0.34, 0.23, 0.13], MAT_WOOD, 0, 0.9, seed);
            addBox(cx - dz * 0.24, 0.33, cz - dx * 0.24, 0.16, 0.06, 0.13, [0.26, 0.17, 0.10], MAT_WOOD, 0, 0.95, seed);
            addBox(cx - dz * 0.09 - dx * 0.10, 0.09, cz - dx * 0.09 - dz * 0.10, 0.045, 0.18, 0.045, [0.42, 0.36, 0.20], MAT_IRON, 0.12, 0.9, seed);
        }
        else if (town && kit && c === '.')
            furnish(x, y, seed);
        else if (c === 'R')
            facade(x, y, wallDir(x, y), false, false, [0.18, 0.34, 0.62], seed);
        else if (c === 'G' || c === 'H')
            facade(x, y, wallDir(x, y), true, false, [0.58, 0.24, 0.16], seed);
        else if (c === 'Y')
            sealedDoor(x, y, wallDir(x, y), seed);
        else if (c === 'C' || c === 'T') {
            // Iron-bound wooden treasure chest with lid, brass bands & warm golden glint
            addBox(x + 0.5, 0.24, y + 0.5, 0.60, 0.48, 0.42, [0.40, 0.24, 0.12], MAT_WOOD, 0, 0.9, seed);
            addBox(x + 0.5, 0.53, y + 0.5, 0.62, 0.14, 0.44, [0.50, 0.31, 0.15], MAT_WOOD, 0, 1.0, seed);
            addBox(x + 0.28, 0.32, y + 0.5, 0.05, 0.58, 0.45, [0.78, 0.62, 0.24], MAT_IRON, 0.35, 0.95, seed);
            addBox(x + 0.72, 0.32, y + 0.5, 0.05, 0.58, 0.45, [0.78, 0.62, 0.24], MAT_IRON, 0.35, 0.95, seed);
            addBox(x + 0.5, 0.41, y + 0.72, 0.10, 0.12, 0.03, [1.0, 0.84, 0.30], MAT_IRON, 1.25, 1.0, seed);
            addBox(x + 0.5, 0.41, y + 0.28, 0.10, 0.12, 0.03, [1.0, 0.84, 0.30], MAT_IRON, 1.25, 1.0, seed);
            // Subtle pulsing golden interactive ring on the ground around unopened chests
            addQuad([x + 0.06, 0.03, y + 0.94], [x + 0.94, 0.03, y + 0.94],
                [x + 0.94, 0.03, y + 0.06], [x + 0.06, 0.03, y + 0.06],
                [0, 1, 0], 1.0, [1.0, 0.80, 0.24], MAT_PORTAL, 1.6, 1.0, seed);
        } else if (c === '(') {
            // The foot of a ladder to the level above, against the rock, up
            // through the hatch and a metre past it to hold on to.
            const dir = ladderSide(rows, x, y), top = H + 1.05;
            for (const u of [0.34, 0.66])
                faceBox(x, y, dir, u - 0.012, u + 0.012, 0, top, 0.13, 0.15, [0.36, 0.22, 0.11], MAT_WOOD, 0, 0.95, seed);
            for (let rY = 0.28; rY < top - 0.05; rY += 0.3)
                faceBox(x, y, dir, 0.34, 0.66, rY - 0.02, rY + 0.02, 0.133, 0.147, [0.55, 0.52, 0.48], MAT_IRON, 0.2, 0.95, seed);
            lanterns.push([x + 0.5, H - 0.7, y + 0.5, 1.0, 0.74, 0.40, 1.5]);
        } else if (c === ')') {
            // The rest of its floor is laid by holeFloor.
        } else if (c === 'U') {
            // A ladder: two rails and rungs. Climbing is slow and exposed,
            // so it reads as iron and old wood, not as part of the floor.
            // The end on the floor you enter by climbs to a hatch in the
            // ceiling; the gallery end comes up through a hatch in its floor.
            const rail = [0.36, 0.22, 0.11], rung = [0.55, 0.52, 0.48];
            const hole = [0.012, 0.012, 0.018], rim = [0.30, 0.21, 0.13];
            const high = ladder && ladder.high[0] === x && ladder.high[1] === y;
            const low = ladder && ladder.low[0] === x && ladder.low[1] === y;
            if (high && isHigh(x, y) && isTall(x, y + 1)) {
                // The head of a great hall's ladder: two posts at the gap in the rail.
                for (const u of [0.24, 0.76])
                    addBox(x + u, 0.55, y + 0.96, 0.05, 1.1, 0.05, rail, MAT_WOOD, 0, 0.95, seed);
                return;
            }
            if (low && isTall(x, y) && isHigh(x, y - 1)) {
                // Its foot: up the wall under the gallery, in the open.
                const z = y + 0.06, top = H + 0.12;
                for (const u of [0.32, 0.68])
                    addBox(x + u, top / 2, z, 0.05, top, 0.05, rail, MAT_WOOD, 0, 0.95, seed);
                for (let rY = 0.28; rY < top; rY += 0.3)
                    addBox(x + 0.5, rY, z, 0.36, 0.05, 0.03, rung, MAT_IRON, 0.2, 0.95, seed);
                return;
            }
            const top = high ? 1.1 : low ? H : 2.3;
            const hatchY = high ? 0.0 : H;
            if (high || low) {
                // The hatch: a dark square with a timber rim round it.
                addBox(x + 0.5, hatchY + (high ? 0.004 : -0.004), y + 0.5, 0.56, 0.006, 0.56, hole, MAT_STONE, 0, 0.2, seed);
                for (const [ox, oz, sx, sz] of [[0, -0.31, 0.68, 0.06], [0, 0.31, 0.68, 0.06],
                    [-0.31, 0, 0.06, 0.56], [0.31, 0, 0.06, 0.56]])
                    addBox(x + 0.5 + ox, hatchY + (high ? 0.03 : -0.03), y + 0.5 + oz, sx, 0.06, sz, rim, MAT_WOOD, 0, 0.85, seed);
            }
            addBox(x + 0.32, top * 0.5, y + 0.5, 0.07, top, 0.07, rail, MAT_WOOD, 0, 0.9, seed);
            addBox(x + 0.68, top * 0.5, y + 0.5, 0.07, top, 0.07, rail, MAT_WOOD, 0, 0.9, seed);
            for (let rY = 0.25; rY < top - 0.1; rY += 0.3)
                addBox(x + 0.5, rY, y + 0.5, 0.4, 0.05, 0.05, rung, MAT_IRON, 0.2, 0.9, seed);
        } else if ((c === 'L' || c === 'l') && !town) {
            // A rune-lever: a stone pedestal with a glowing rune band, an
            // iron slot, and an arm with a rune knob. Turned, the arm is
            // thrown over and the rune is spent. The pedestal is metres
            // across X and Z, so it is divided by CELL before the map is
            // scaled back up.
            const turned = c === 'l';
            const m = 1 / CELL;
            const cx = x + 0.5, cz = y + 0.5;
            const stone = ruin || pens ? RUIN_RAIL : cistern ? [0.26, 0.34, 0.38] : vault ? [0.30, 0.20, 0.19] : [0.44, 0.40, 0.36];
            const runeCol = ruin ? RUIN_GLOW : pens ? PENS_GLOW : cistern ? [0.35, 0.85, 1.0] : vault ? [1.0, 0.45, 0.18] : [1.0, 0.72, 0.30];
            const spent = [0.10, 0.09, 0.08], iron = [0.20, 0.19, 0.21];
            const PIV = 0.98;
            addBox(cx, 0.45, cz, 0.56 * m, 0.90, 0.42 * m, stone, MAT_TRIM, 0, 0.9, seed);
            addBox(cx, 0.06, cz, 0.70 * m, 0.12, 0.56 * m, stone, MAT_TRIM, 0, 0.8, seed);
            addBox(cx, 0.62, cz, 0.58 * m, 0.05, 0.44 * m, turned ? spent : runeCol, MAT_IRON,
                turned ? 0 : 1.4, 1.0, seed);
            addBox(cx, PIV - 0.02, cz, 0.62 * m, 0.04, 0.48 * m, iron, MAT_IRON, 0, 0.9, seed);
            const mech = mechanism("lever", x, y, turned, LEVER_SECONDS);
            if (mech.slot >= 0) rig(mech.slot, 0);
            addBox(cx, PIV + 0.40, cz, 0.05 * m, 0.80, 0.05 * m, iron, MAT_IRON, 0, 0.95, seed);
            addBox(cx, PIV + 0.84, cz, 0.12 * m, 0.12, 0.12 * m, turned ? spent : runeCol, MAT_IRON,
                turned ? 0.1 : 1.6, 1.0, seed);
            rig();
            // Up and leaning one way while it sleeps; thrown over the slot
            // when turned.
            mech.bones.push({ pivot: [cx * CELL, PIV, cz * CELL], axis: [0, 0, 1], from: 0.6, to: -0.6 });
            if (!turned)
                lanterns.push([cx, 1.6, cz, runeCol[0], runeCol[1], runeCol[2], 1.4]);
        } else if (c === '+' || c === '-' || (!town && c >= '1' && c <= '4')) {
            // A door: a timber frame across the passage and one iron-bound
            // leaf hung on it. Open, the leaf stands back along the wall.
            // A maze's one-way door (1-4, by the way it lets you through:
            // north, east, south, west) is plated iron, with a handle on
            // the near side only.
            const way = "1234".indexOf(c);
            const alongX = way >= 0 ? way % 2 === 1 : isOpen(x - 1, y) && isOpen(x + 1, y);
            const TOP = 2.35, wood = [0.34, 0.21, 0.11], frame = [0.22, 0.14, 0.08], iron = [0.24, 0.23, 0.25];
            // (a, b): along the passage and across it, from the cell's middle.
            const part = (a, y0, b, sa, sy, sb, col, mat, em = 0) =>
                addBox(x + 0.5 + (alongX ? a : b), y0, y + 0.5 + (alongX ? b : a),
                    alongX ? sa : sb, sy, alongX ? sb : sa, col, mat, em, 0.95, seed);
            part(0, TOP / 2, -0.45, 0.12, TOP, 0.10, frame, MAT_WOOD);
            part(0, TOP / 2, 0.45, 0.12, TOP, 0.10, frame, MAT_WOOD);
            part(0, TOP + 0.07, 0, 0.12, 0.14, 1.0, frame, MAT_WOOD);
            part(0, (TOP + 0.14 + H) / 2, 0, 0.12, H - TOP - 0.14, 1.0, dungeonWallCol, dungeonWallMat);
            const open = c === '-';
            const mech = mechanism("leaf", x, y, open, LEAF_SECONDS);
            // With no slot left to turn it, an open door is its frame alone.
            if (mech.slot >= 0 || !open) {
                if (mech.slot >= 0) rig(mech.slot, 0);
                part(0, TOP / 2, 0, 0.035, TOP - 0.04, 0.78, way >= 0 ? [0.36, 0.34, 0.33] : wood, way >= 0 ? MAT_IRON : MAT_WOOD);
                for (const v of [0.45, 1.2, 1.95]) part(0, v, 0, 0.05, 0.09, 0.78, iron, MAT_IRON);
                // The near side of a way east or south is the low one.
                const near = way < 0 ? 0 : way === 1 || way === 2 ? -0.03 : 0.03;
                part(near, 1.12, 0.30, way < 0 ? 0.09 : 0.03, 0.14, 0.05, [0.72, 0.56, 0.24], MAT_IRON, 0.25);
                rig();
                const hinge = alongX ? [(x + 0.5) * CELL, 0, (y + 0.10) * CELL] : [(x + 0.10) * CELL, 0, (y + 0.5) * CELL];
                mech.bones.push({ pivot: hinge, axis: [0, 1, 0], from: 0, to: alongX ? 1.5 : -1.5 });
            }
        } else if (c === '=' || c === '_') {
            // An iron gate: bars to see through, drawn up into the lintel.
            const alongX = isOpen(x - 1, y) && isOpen(x + 1, y);
            const TOP = 2.35, iron = [0.50, 0.47, 0.44];
            const part = (a, y0, b, sa, sy, sb, col, mat, em = 0) =>
                addBox(x + 0.5 + (alongX ? a : b), y0, y + 0.5 + (alongX ? b : a),
                    alongX ? sa : sb, sy, alongX ? sb : sa, col, mat, em, 0.95, seed);
            part(0, (TOP + H) / 2, 0, 0.16, H - TOP, 1.0, dungeonWallCol, dungeonWallMat);
            const open = c === '_';
            const mech = mechanism("gate", x, y, open, GATE_SECONDS);
            if (mech.slot >= 0 || !open) {
                if (mech.slot >= 0) rig(mech.slot, 0);
                for (let i = 0; i < 7; i++) part(0, TOP / 2, -0.42 + i * 0.14, 0.03, TOP, 0.036, iron, MAT_IRON, 0.16);
                for (const v of [0.35, 1.2, 2.05]) part(0, v, 0, 0.04, 0.09, 0.96, iron, MAT_IRON, 0.16);
                rig();
                mech.bones.push({ move: [0, TOP - 0.12, 0] });
            }
        } else if ((c === 'J' || c === 'j') && !town) {
            // A chain wheel: a capstan, its brass-rimmed wheel lying flat so it
            // reads from any side, and its chain up through the ceiling to
            // a gate above.
            const turned = c === 'j', m = 1 / CELL, cx = x + 0.5, cz = y + 0.5, TOPY = 1.02;
            const iron = [0.42, 0.40, 0.38], brass = turned ? [0.34, 0.28, 0.16] : [0.86, 0.64, 0.26];
            addBox(cx, 0.06, cz, 0.86 * m, 0.12, 0.86 * m, dungeonWallCol, MAT_TRIM, 0, 0.8, seed);
            addBox(cx, TOPY / 2, cz, 0.30 * m, TOPY, 0.30 * m, [0.30, 0.20, 0.11], MAT_WOOD, 0, 0.9, seed);
            addBox(cx, (TOPY + H) / 2, cz, 0.05 * m, H - TOPY, 0.05 * m, iron, MAT_IRON, 0.1, 0.9, seed);
            const mech = mechanism("wheel", x, y, turned, GATE_SECONDS);
            if (mech.slot >= 0) rig(mech.slot, 0);
            for (const [sx, sz] of [[1.24, 0.09], [0.09, 1.24]])
                addBox(cx, TOPY, cz, sx * m, 0.08, sz * m, iron, MAT_IRON, 0, 0.95, seed);
            for (const [ox, oz, sx, sz] of [[0, 0.5, 0.92, 0.09], [0, -0.5, 0.92, 0.09], [0.5, 0, 0.09, 0.92], [-0.5, 0, 0.09, 0.92]])
                addBox(cx + ox * m, TOPY, cz + oz * m, sx * m, 0.10, sz * m, brass, MAT_IRON, turned ? 0 : 0.5, 0.95, seed);
            for (const [ox, oz] of [[0.62, 0], [-0.62, 0], [0, 0.62], [0, -0.62]])
                addBox(cx + ox * m, TOPY + 0.12, cz + oz * m, 0.07 * m, 0.26, 0.07 * m, [0.34, 0.21, 0.11], MAT_WOOD, 0, 0.95, seed);
            rig();
            mech.bones.push({ pivot: [cx * CELL, TOPY, cz * CELL], axis: [0, 1, 0], from: 0, to: 4.4 });
            if (!turned) lanterns.push([cx, 1.7, cz, 1.0, 0.76, 0.36, 1.2]);
        } else if (c === 'd') {
            // A secret door found: the stone that was the wall sinks into a
            // slot across the passage. Watched, it sinks; found before, it
            // is already down out of sight.
            const alongX = isOpen(x - 1, y) || isOpen(x + 1, y);
            const sx = alongX ? 0.17 : 1.0, sz = alongX ? 1.0 : 0.17;
            addBox(x + 0.5, 0.003, y + 0.5, sx + 0.03, 0.006, sz + 0.03, [0.02, 0.02, 0.025], MAT_STONE, 0, 0.3, seed);
            const mech = mechanism("door", x, y, true, DOOR_SECONDS);
            if (mech.slot >= 0) {
                rig(mech.slot, 0);
                addBox(x + 0.5, H * 0.5, y + 0.5, sx, H, sz, dungeonWallCol, dungeonWallMat, 0, 1.0, seed);
                rig();
                mech.bones.push({ move: [0, -(H + 0.1), 0] });
            }
        } else if (c === 'P') {
            // A deep portal: carved stone archway (prop_portal.bin) with the
            // far-side destination floor preview framed inside the arch.
            if (!prop("prop_portal", x + 0.5, y + 0.5, 2.45, 0, seed)) {
                addBox(x + 0.12, 1.2, y + 0.5, 0.12, 2.4, 0.12, [0.20, 0.16, 0.26], MAT_TRIM, 0, 0.8, seed);
                addBox(x + 0.88, 1.2, y + 0.5, 0.12, 2.4, 0.12, [0.20, 0.16, 0.26], MAT_TRIM, 0, 0.8, seed);
                addBox(x + 0.5, 2.42, y + 0.5, 0.88, 0.12, 0.12, [0.20, 0.16, 0.26], MAT_TRIM, 0, 0.8, seed);
            }
            addQuad([x + 0.18, 0.05, y + 0.5], [x + 0.82, 0.05, y + 0.5],
                [x + 0.82, 2.35, y + 0.5], [x + 0.18, 2.35, y + 0.5],
                [0, 0, 1], 1.0, [0.45, 0.30, 0.85], MAT_PORTAL, 1.8, 1.0, seed);
            // The far side, in miniature: the drop-target
            // floor's own walls, tinted by its kind, framed
            // inside the portal so the drop can be read
            // before it is taken.
            if (Array.isArray(grid.dropRows) && grid.dropRows.length > 0) {
                const dRows = grid.dropRows;
                const dw = Math.max(...dRows.map((r) => r.length));
                const dh = dRows.length;
                const sc = Math.min(0.6 / dw, 1.9 / dh);
                const wallCol = grid.dropKind === "cistern" ? [0.4, 0.65, 0.85]
                    : grid.dropKind === "vault" ? [0.95, 0.5, 0.25]
                    : [0.65, 0.6, 0.55];
                for (let dy2 = 0; dy2 < dh; dy2++)
                    for (let dx2 = 0; dx2 < dRows[dy2].length; dx2++)
                        if (dRows[dy2][dx2] === '#')
                            addBox(x + 0.5 + (dx2 - dw / 2 + 0.5) * sc,
                                1.25 + (dh / 2 - dy2 - 0.5) * sc, y + 0.50,
                                sc * 0.95, sc * 0.95, 0.03, wallCol, MAT_IRON, 0.55, 0.9, seed);
            }
        } else if (c === '>' && trail) {
            liftHead(x, y);
        } else if (c === '>') {
            // A real descending flight: 8 treads with 19 cm risers drop
            // 1.5 m into an open pit toward the nearest wall, flanked by
            // stepped stone balustrades under a stepped stone arch (the
            // old prop was a 22 cm ribbed slab with a flat lintel).
            const stoneDark = ruin || pens ? RUIN_SEAM : cistern ? [0.16, 0.24, 0.30] : vault ? [0.22, 0.14, 0.14] : [0.34, 0.31, 0.28];
            const stoneTrim = ruin || pens ? RUIN_RAIL : cistern ? [0.26, 0.38, 0.44] : vault ? [0.42, 0.22, 0.18] : [0.48, 0.44, 0.39];
            const glowCol = ruin ? RUIN_GLOW : pens ? PENS_GLOW : cistern ? [0.30, 0.85, 1.0] : vault ? [1.0, 0.42, 0.14] : [1.0, 0.76, 0.32];
            const dir = wallDir(x, y);
            const STEPS = 8, RISE = 0.19, PIT = -1.62;
            // Pit floor (glowing depths) and pit side walls in face-local space
            faceBox(x, y, dir, 0.10, 0.90, PIT, PIT + 0.06, 0.0, 0.96, [0.015, 0.015, 0.025], MAT_STONE, 0, 0.25, seed);
            faceBox(x, y, dir, 0.16, 0.84, PIT + 0.03, PIT + 0.09, 0.08, 0.60, glowCol, MAT_PORTAL, 1.9, 1.0, seed);
            faceBox(x, y, dir, 0.02, 0.10, PIT, 0.0, 0.0, 0.96, stoneDark, MAT_STONE, 0, 0.55, seed);
            faceBox(x, y, dir, 0.90, 0.98, PIT, 0.0, 0.0, 0.96, stoneDark, MAT_STONE, 0, 0.55, seed);
            // Treads: lowest at the wall, rising to floor level at the open edge
            for (let s = 0; s < STEPS; s++) {
                const top = PIT + 0.10 + RISE * (s + 1);
                const shade = 0.55 + 0.06 * s;
                const d0 = 0.04 + s * 0.115, d1 = d0 + 0.125;
                faceBox(x, y, dir, 0.10, 0.90, PIT, top, d0, d1,
                    [stoneTrim[0] * shade, stoneTrim[1] * shade, stoneTrim[2] * shade], MAT_TRIM, 0, 0.95, seed);
                // Stepped balustrade cheeks following the flight down
                for (const u of [[0.10, 0.20], [0.80, 0.90]]) {
                    faceBox(x, y, dir, u[0], u[1], top, top + 0.52, d0, d1, stoneDark, MAT_TRIM, 0, 0.92, seed);
                }
            }
            // Threshold slab at floor level where the flight begins
            faceBox(x, y, dir, 0.10, 0.90, -0.07, 0.0, 0.90, 1.0, stoneTrim, MAT_TRIM, 0, 1.0, seed);
            // Newel posts with iron braziers at the top of the flight
            for (const u of [[0.10, 0.22], [0.78, 0.90]]) {
                faceBox(x, y, dir, u[0], u[1], 0.0, 0.62, 0.86, 0.98, stoneTrim, MAT_TRIM, 0, 0.95, seed);
                faceBox(x, y, dir, u[0] + 0.02, u[1] - 0.02, 0.62, 0.70, 0.88, 0.96, [0.18, 0.18, 0.20], MAT_IRON, 0, 0.95, seed);
            }
            // Stepped stone arch over the low (wall) end, replacing the flat lintel
            faceBox(x, y, dir, 0.06, 0.20, 0.0, 2.05, 0.0, 0.14, stoneTrim, MAT_TRIM, 0, 0.95, seed);
            faceBox(x, y, dir, 0.80, 0.94, 0.0, 2.05, 0.0, 0.14, stoneTrim, MAT_TRIM, 0, 0.95, seed);
            faceBox(x, y, dir, 0.06, 0.94, 2.05, 2.24, 0.0, 0.14, stoneTrim, MAT_TRIM, 0, 0.95, seed);
            faceBox(x, y, dir, 0.20, 0.80, 2.24, 2.42, 0.0, 0.14, stoneTrim, MAT_TRIM, 0, 0.95, seed);
            faceBox(x, y, dir, 0.38, 0.62, 2.42, 2.62, 0.0, 0.14, glowCol, MAT_IRON, 1.1, 1.0, seed);
            lanterns.push([x + 0.5, 1.15, y + 0.55, glowCol[0], glowCol[1], glowCol[2], 2.2]);
            if (leversAll > 0) {
                // The seal: two stone leaves over the flight, with a rune stud
                // for every lever on the floor, lit while that lever sleeps.
                // The leaves lie between the balustrades; when the last lever
                // turns they swing down into the pit on hinges along them.
                const open = leversLeft === 0;
                const mech = mechanism("seal", x, y, open, SEAL_SECONDS);
                const leaf = [stoneTrim[0] * 0.78, stoneTrim[1] * 0.78, stoneTrim[2] * 0.78];
                const band = [0.20, 0.19, 0.21], dead = [0.09, 0.08, 0.08];
                if (mech.slot >= 0 || !open) {
                    for (const [bone, u0, u1, hingeU] of [[0, 0.20, 0.50, 0.20], [1, 0.50, 0.80, 0.80]]) {
                        if (mech.slot >= 0) rig(mech.slot, bone);
                        faceBox(x, y, dir, u0 + 0.004, u1 - 0.004, -0.02, 0.09, 0.02, 0.84, leaf, MAT_TRIM, 0, 0.9, seed);
                        faceBox(x, y, dir, u0 + 0.03, u1 - 0.03, 0.09, 0.11, 0.38, 0.48, band, MAT_IRON, 0, 0.9, seed);
                        // Studs along the seam, alternating leaves.
                        for (let i = bone; i < leversAll; i += 2) {
                            const d = 0.10 + 0.66 * (i + 0.5) / leversAll;
                            const lit = i < leversLeft;
                            const su = bone === 0 ? 0.43 : 0.51;
                            faceBox(x, y, dir, su, su + 0.06, 0.09, 0.14, d - 0.03, d + 0.03,
                                lit ? glowCol : dead, MAT_IRON, lit ? 1.8 : 0, 1.0, seed);
                        }
                        rig();
                        // The inner edge falls: turn the way that takes it down.
                        const pivot = faceWorld(x, y, dir, hingeU, 0.0, 0.43);
                        const axis = FACE_D[dir];
                        const inner = faceWorld(x, y, dir, 0.50, 0.0, 0.43);
                        const sign = rotatePoint(inner, pivot, axis, 0.3)[1] < 0 ? 1 : -1;
                        mech.bones.push({ pivot, axis, from: 0, to: sign * 1.7 });
                    }
                }
            }
        } else if (c === 'A') {
            // Ancient Shrine: stepped stone altar dais, flanking candelabras, hovering glowing relic
            const altarStone = ruin || pens ? RUIN_PANEL : cistern ? [0.28, 0.38, 0.44] : vault ? [0.34, 0.22, 0.20] : [0.46, 0.43, 0.38];
            const goldTrim = [0.86, 0.70, 0.28];
            addBox(x + 0.5, 0.08, y + 0.5, 0.78, 0.16, 0.62, altarStone, MAT_TRIM, 0, 0.90, seed);
            addBox(x + 0.5, 0.46, y + 0.5, 0.56, 0.60, 0.36, altarStone, MAT_STONE, 0, 0.94, seed);
            addBox(x + 0.5, 0.80, y + 0.5, 0.64, 0.09, 0.42, goldTrim, MAT_IRON, 0.35, 0.98, seed);
            // Hovering glowing sanctuary relic crystal above altar
            addBox(x + 0.5, 1.18, y + 0.5, 0.14, 0.28, 0.14, [1.0, 0.86, 0.44], MAT_PORTAL, 2.2, 1.0, seed);
            // Flanking altar candles with flickering flames
            for (const cx of [x + 0.26, x + 0.74]) {
                addBox(cx, 0.92, y + 0.5, 0.05, 0.16, 0.05, [0.92, 0.88, 0.76], MAT_PLASTER, 0.2, 0.95, seed);
                addQuad([cx - 0.04, 1.00, y + 0.5], [cx + 0.04, 1.00, y + 0.5],
                    [cx + 0.04, 1.18, y + 0.5], [cx - 0.04, 1.18, y + 0.5],
                    [0, 0, 1], 1, [1.0, 0.78, 0.30], MAT_FLAME, 2.4, 1.0, seed, true);
            }
            lanterns.push([x + 0.5, 1.25, y + 0.5, 1.0, 0.82, 0.40, 2.4]);
        } else if (c === 'F') {
            // Stone Fountain (blessings & curses): stepped basin, central spout, shimmering water
            const basinCol = [0.42, 0.46, 0.50];
            const rimCol = [0.54, 0.58, 0.62];
            // Outer stone basin walls (4 sides around water pool)
            addBox(x + 0.5, 0.10, y + 0.5, 0.78, 0.20, 0.78, basinCol, MAT_TRIM, 0, 0.88, seed);
            addBox(x + 0.5, 0.34, y + 0.15, 0.76, 0.28, 0.10, rimCol, MAT_STONE, 0, 0.94, seed);
            addBox(x + 0.5, 0.34, y + 0.85, 0.76, 0.28, 0.10, rimCol, MAT_STONE, 0, 0.94, seed);
            addBox(x + 0.15, 0.34, y + 0.5, 0.10, 0.28, 0.62, rimCol, MAT_STONE, 0, 0.94, seed);
            addBox(x + 0.85, 0.34, y + 0.5, 0.10, 0.28, 0.62, rimCol, MAT_STONE, 0, 0.94, seed);
            // Shimmering animated water pool inside basin
            addQuad([x + 0.19, 0.42, y + 0.81], [x + 0.81, 0.42, y + 0.81],
                [x + 0.81, 0.42, y + 0.19], [x + 0.19, 0.42, y + 0.19],
                [0, 1, 0], 1.0, [0.22, 0.78, 0.98], MAT_PORTAL, 1.9, 1.0, seed);
            // Central carved stone spout & glowing water jet
            addBox(x + 0.5, 0.64, y + 0.5, 0.16, 0.54, 0.16, rimCol, MAT_TRIM, 0, 0.95, seed);
            addBox(x + 0.5, 0.94, y + 0.5, 0.26, 0.08, 0.26, basinCol, MAT_TRIM, 0, 0.95, seed);
            addBox(x + 0.5, 1.10, y + 0.5, 0.08, 0.24, 0.08, [0.40, 0.92, 1.0], MAT_PORTAL, 2.2, 1.0, seed);
            lanterns.push([x + 0.5, 0.95, y + 0.5, 0.30, 0.84, 1.0, 2.1]);
        } else if (c === 'N') {
            // A notice nailed to the wall: a sheet gone brown, lines of a
            // careful hand on it, a wax seal, four nails, and a candle stub
            // on a peg below it so that it can be read. What it says is
            // the game's to tell (history.b notice).
            const dir = wallDir(x, y);
            const paper = [0.62, 0.56, 0.42], ink = [0.10, 0.08, 0.07], iron = [0.14, 0.13, 0.13];
            faceBox(x, y, dir, 0.34, 0.66, 1.12, 1.78, 0.002, 0.010, paper, MAT_PLASTER, 0, 0.9, seed);
            // a corner curling away from the wall
            faceBox(x, y, dir, 0.60, 0.66, 1.12, 1.20, 0.010, 0.030, [paper[0] * 0.8, paper[1] * 0.8, paper[2] * 0.8], MAT_PLASTER, 0, 0.8, seed);
            for (let i = 0; i < 8; i++) {
                const v = 1.68 - i * 0.065;
                const u1 = 0.62 - ((hb(x + i, y * 7) >> 3) % 4) * 0.03 - (i === 0 ? 0.08 : 0);
                faceBox(x, y, dir, 0.38, u1, v, v + 0.014, 0.010, 0.012, ink, MAT_PLASTER, 0, 0.8, seed);
            }
            faceBox(x, y, dir, 0.40, 0.46, 1.16, 1.21, 0.010, 0.018, [0.50, 0.08, 0.06], MAT_PLASTER, 0, 0.9, seed);
            for (const [u, v] of [[0.36, 1.76], [0.64, 1.76], [0.36, 1.14], [0.64, 1.14]])
                faceBox(x, y, dir, u - 0.008, u + 0.008, v - 0.008, v + 0.008, 0.008, 0.022, iron, MAT_IRON, 0, 0.9, seed);
            faceBox(x, y, dir, 0.46, 0.54, 0.96, 0.99, 0.0, 0.10, [0.30, 0.20, 0.10], MAT_WOOD, 0, 0.9, seed);
            const [cx, , cz] = faceWorld(x, y, dir, 0.5, 0, 0.06).map((v, i) => i === 1 ? v : v / CELL);
            addCylinder(cx, 0.99, 1.06, cz, 0.010, 0.010, 6, [0.88, 0.84, 0.70], MAT_PLASTER, seed);
            addQuad([cx - 0.012, 1.06, cz], [cx + 0.012, 1.06, cz], [cx + 0.012, 1.12, cz], [cx - 0.012, 1.12, cz],
                [0, 0, 1], 1, [1.0, 0.75, 0.32], MAT_FLAME, 2.0, 1.0, seed, true);
            const [lx, , lz] = faceWorld(x, y, dir, 0.5, 0, 0.30).map((v, i) => i === 1 ? v : v / CELL);
            lanterns.push([lx, 1.35, lz, 1.0, 0.78, 0.42, 1.1]);
        } else if (c === '^') {
            // Subtle recessed iron pressure-plate trap flush to the dungeon floor
            addBox(x + 0.5, 0.015, y + 0.5, 0.52, 0.03, 0.52, [0.20, 0.18, 0.17], MAT_IRON, 0, 0.75, seed);
            addBox(x + 0.5, 0.025, y + 0.5, 0.36, 0.02, 0.36, [0.28, 0.22, 0.18], MAT_IRON, 0.15, 0.85, seed);
        }
    }

    // The town's houses: each block of house cells split into houses of
    // one to three cells, each its own style, height, roof and dressing.
    const houses = town ? townHouses(at, gw, gh, hb, H) : null;
    const houseAt = (x, y) => (houses ? houses.at(x, y) : null);
    // a house's roof, made once: no eave over a neighbour as tall or taller
    const roofs = new Map();
    function roofFor(house, own) {
        if (!roofs.has(house.id))
            roofs.set(house.id, roofOf(house, { pitch: own.pitch, gable: own.gable && house.roofKind !== 0,
                skip: (x, y) => { const o = houseAt(x, y); return !!o && o.h >= house.h; } }));
        return roofs.get(house.id);
    }

    // A small house window at sill height v0: frame, glass lit or dark,
    // shutters in the house's colour.
    function houseWindow(x, y, dir, v0, shut, seed) {
        const frame = [0.15, 0.095, 0.055];
        wallBox(x, y, dir, 0.36, 0.64, v0, v0 + 0.05, 0, 0.09, frame, MAT_WOOD, 0, 0.92, seed);
        wallBox(x, y, dir, 0.36, 0.64, v0 + 0.55, v0 + 0.60, 0, 0.07, frame, MAT_WOOD, 0, 0.92, seed);
        wallBox(x, y, dir, 0.35, 0.39, v0 + 0.05, v0 + 0.55, 0, 0.065, frame, MAT_WOOD, 0, 0.92, seed);
        wallBox(x, y, dir, 0.61, 0.65, v0 + 0.05, v0 + 0.55, 0, 0.065, frame, MAT_WOOD, 0, 0.92, seed);
        const lit = hb(Math.floor(v0 * 10) + x * 11 + dir, y * 17 + 3) % 3 === 0;
        wallQuad(x, y, dir, 0.39, 0.61, v0 + 0.05, v0 + 0.55, lit ? [1.0, 0.74, 0.34] : [0.14, 0.18, 0.24],
            0.032, MAT_WINDOW, lit ? 1.15 : 0.0, 1.0, seed, true);
        wallBox(x, y, dir, 0.27, 0.355, v0 + 0.03, v0 + 0.58, 0, 0.05, shut, MAT_WOOD, 0, 0.9, seed);
        wallBox(x, y, dir, 0.645, 0.73, v0 + 0.03, v0 + 0.58, 0, 0.05, shut, MAT_WOOD, 0, 0.9, seed + 0.1);
    }

    // A secret door ('D') is wall to look at: no frame, no glint, no torch. What
    // gives it away is a dark joint all round one door-sized stone, a finger
    // wide so that it is still there at the game's 240 lines, and the dust
    // it has pushed out along the floor.
    function secretJoint(x, y, dir) {
        const seed = hb(x, y) / 255.0;
        const dark = dungeonWallCol.map((v) => v * 0.30);
        const line = (u0, u1, v0, v1) => wallBox(x, y, dir, u0, u1, v0, v1, 0, 0.004, dark, dungeonWallMat, 0, 0.6, seed);
        line(0.200, 0.216, 0.0, 2.26);
        line(0.784, 0.800, 0.0, 2.26);
        line(0.200, 0.800, 2.225, 2.265);
        wallBox(x, y, dir, 0.22, 0.78, 0, 0.014, 0, 0.05, dungeonWallCol.map((v) => Math.min(1, v * 1.25)), MAT_STONE, 0, 0.8, seed);
    }

    // The upper storey of a great hall's walls: rock over the rock below, and
    // over any way out of it, which is only one storey high.
    function hallCell(x, y) {
        for (let d = 0; d < 4; d++) {
            const nx = d === 1 ? x + 1 : d === 3 ? x - 1 : x;
            const ny = d === 0 ? y - 1 : d === 2 ? y + 1 : y;
            if (!isTall(nx, ny) && !isHigh(nx, ny))
                lifted(true, () => wallFace(nx, ny, (d + 2) % 4));
        }
    }

    // The front of a gallery cell: the wall under it, the lip of its floor and
    // the rail along it, open where the ladder comes up.
    function galleryEdge(x, y) {
        const seed = hb(x * 5, y * 11) / 255.0;
        const trim = ruin || pens ? RUIN_RAIL : cistern ? [0.26, 0.38, 0.44] : vault ? [0.42, 0.22, 0.18] : [0.50, 0.46, 0.41];
        wallFace(x, y, 2);
        addBox(x + 0.5, H - 0.09, y + 1.02, 1.0, 0.20, 0.14, trim, MAT_TRIM, 0, 0.95, seed);
        if (at(x, y) === 'U') return;
        const z = y + 0.96;
        addBox(x + 0.5, H + 0.84, z, 1.0, 0.09, 0.07, trim, MAT_TRIM, 0, 1.0, seed);
        addBox(x + 0.5, H + 0.10, z, 1.0, 0.07, 0.05, trim, MAT_TRIM, 0, 0.9, seed);
        for (let i = 0; i < 5; i++)
            addBox(x + 0.1 + i * 0.2, H + 0.47, z, 0.028, 0.70, 0.028, trim, MAT_TRIM, 0, 0.9, seed);
        // A lamp stands on the rail at the middle of the gallery, so that the
        // hall is seen to have an upstairs from its door.
        let from = x, to = x;
        while (at(from - 1, y) === 'r') from--;
        while (at(to + 1, y) === 'r') to++;
        if (x === (from + to) >> 1) {
            const glow = ruin ? RUIN_GLOW : pens ? PENS_GLOW : cistern ? [0.45, 0.85, 1.0] : vault ? [1.0, 0.50, 0.20] : [1.0, 0.72, 0.36];
            addBox(x + 0.5, H + 0.94, z, 0.09, 0.10, 0.09, trim, MAT_IRON, 0, 1.0, seed);
            addBox(x + 0.5, H + 1.11, z, 0.07, 0.24, 0.07, glow, MAT_WINDOW, 1.6, 1.0, seed);
            addBox(x + 0.5, H + 1.26, z, 0.10, 0.06, 0.10, trim, MAT_IRON, 0, 1.0, seed);
            lanterns.push([x + 0.5, H + 1.2, z + 0.12, glow[0], glow[1], glow[2], 3.0]);
        }
        // a stouter post where two lengths of rail meet
        addBox(x, H + 0.48, z, 0.07, 0.96, 0.07, trim, MAT_TRIM, 0, 1.0, seed);
    }

    // The floor of a cell a ladder comes up in: boards about a hatch, with a rim.
    function hatchFloor(x, y, col, mat, seed) {
        const dir = grid.under ? ladderSide(grid.under, x, y) : 0;
        const rim = [0.30, 0.21, 0.13];
        for (const [u0, u1, d0, d1] of [[0, 0.26, 0, 1], [0.74, 1, 0, 1], [0.26, 0.74, 0.40, 1], [0.26, 0.74, 0, 0.04]])
            faceBox(x, y, dir, u0, u1, -0.10, 0, d0, d1, col, mat, 0, 1.0, seed, 0.5);
        for (const [u0, u1, d0, d1] of [[0.24, 0.27, 0.02, 0.42], [0.73, 0.76, 0.02, 0.42], [0.24, 0.76, 0.39, 0.42]])
            faceBox(x, y, dir, u0, u1, -0.10, 0.05, d0, d1, rim, MAT_WOOD, 0, 0.9, seed);
    }

    // A great basket of fire on a chain from the hall's ceiling, that lights the
    // hall from one side to the other.
    function fireBasket(x, y, storeys) {
        const cx = x + 0.5, cz = y + 0.5, y0 = 1.5, iron = [0.20, 0.19, 0.20], seed = hb(x, y) / 255.0;
        const glow = cistern ? [0.45, 0.85, 1.0] : ruin ? RUIN_GLOW : pens ? PENS_GLOW : vault ? [1.0, 0.46, 0.18] : [1.0, 0.70, 0.36];
        addCylinder(cx, y0, y0 + 0.06, cz, 0.20, 0.24, 10, iron, MAT_IRON, seed);
        addCylinder(cx, y0 + 0.30, y0 + 0.35, cz, 0.34, 0.34, 10, iron, MAT_IRON, seed);
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            addBox(cx + Math.cos(a) * 0.30, y0 + 0.20, cz + Math.sin(a) * 0.30, 0.025, 0.34, 0.025, iron, MAT_IRON, 0, 0.9, seed);
        }
        for (const [dx, dz, h] of [[0, 0, 0.62], [0.13, 0.06, 0.44], [-0.12, 0.08, 0.48], [0.02, -0.14, 0.40]])
            addBox(cx + dx, y0 + 0.06 + h / 2, cz + dz, 0.13, h, 0.13, glow, MAT_FLAME, 2.4, 1.0, seed);
        addBox(cx, (y0 + 0.35 + H * storeys) / 2, cz, 0.03, H * storeys - y0 - 0.35, 0.03, iron, MAT_IRON, 0, 0.9, seed);
        lanterns.push([cx, y0 + 0.5, cz, glow[0], glow[1], glow[2], 17, 20]);
    }

    // Where the floor stops at a hall below, on side dir of the cell: the lip of
    // the floor, a rail along it, and a lamp on the rail here and there.
    function overHall(x, y, dir) {
        const seed = hb(x * 5 + dir, y * 11) / 255.0;
        const trim = ruin || pens ? RUIN_RAIL : cistern ? [0.26, 0.38, 0.44] : vault ? [0.42, 0.22, 0.18] : [0.50, 0.46, 0.41];
        const box = (u0, u1, v0, v1, d0, d1, mat, glow = 0, col = trim) =>
            faceBox(x, y, dir, u0, u1, v0, v1, d0, d1, col, mat, glow, 1.0, seed);
        box(0, 1, -0.20, 0.03, -0.03, 0.05, MAT_TRIM);
        box(0, 1, 0.80, 0.89, 0.02, 0.06, MAT_TRIM);
        box(0, 1, 0.07, 0.13, 0.03, 0.05, MAT_TRIM);
        for (let i = 0; i < 5; i++) box(0.09 + i * 0.2, 0.11 + i * 0.2, 0.12, 0.82, 0.035, 0.05, MAT_TRIM);
        box(0, 0.05, 0, 0.98, 0.01, 0.06, MAT_TRIM);
        if ((x * 3 + y * 5 + dir) % 7 === 0) {
            const glow = ruin ? RUIN_GLOW : pens ? PENS_GLOW : cistern ? [0.45, 0.85, 1.0] : vault ? [1.0, 0.50, 0.20] : [1.0, 0.72, 0.36];
            box(0.93, 0.98, 0.89, 0.97, 0.01, 0.07, MAT_IRON);
            box(0.94, 0.97, 0.97, 1.20, 0.02, 0.06, MAT_FLAME, 2.2, glow);
            box(0.93, 0.98, 1.20, 1.25, 0.01, 0.07, MAT_IRON);
            const [lx, ly, lz] = faceWorld(x, y, dir, 0.955, 1.15, -0.05);
            lanterns.push([lx / CELL, ly, lz / CELL, glow[0], glow[1], glow[2], 2.4]);
        }
    }

    function wallFace(x, y, dir) {
        const seed = hb(x * 7 + dir, y * 13) / 255.0;
        if (!outdoor) {
            // Biome-styled dungeon wall + plinth + cornice + pilasters + wall torches
            const wallMat = dungeonWallMat;
            const wallCol = dungeonWallCol;
            const plinthCol = abyss ? [0.14, 0.20, 0.15]
                : cistern ? [0.18, 0.28, 0.32]
                : vault ? [0.34, 0.18, 0.15]
                : [0.34, 0.31, 0.29];
            const trimCol = abyss ? [0.30, 0.85, 0.45]
                : cistern ? [0.22, 0.32, 0.38]
                : vault ? [0.38, 0.22, 0.18]
                : [0.36, 0.33, 0.31];
            wallQuad(x, y, dir, 0, 1, 0, H, wallCol, 0, wallMat, 0, 1.0, seed);
            // Up in a hall's air nothing stands at a wall's foot: it is bare.
            if ((ruin || pens) && overAir(x, y, dir)) {
                wallBox(x, y, dir, 0, 1, H - 0.22, H, 0, 0.12, RUIN_RAIL, MAT_PANEL, 0, 0.8, seed);
                return;
            }
            // What the dark passenger is on is bare wall, and lit from beside.
            const here = shade && shade.dir === dir ? [x - shade.x, y - shade.y] : null;
            if (here && !here[0] && !here[1]) return;
            const beside = here && (dir % 2 ? here[1] === 1 && !here[0] : here[0] === 1 && !here[1]);
            if (ruin) {
                ruinWall(x, y, dir, seed);
                return;
            }
            if (pens) {
                pensWall(x, y, dir, seed);
                return;
            }
            wallBox(x, y, dir, 0, 1, 0, 0.24, 0, 0.04, plinthCol, MAT_TRIM, 0, 0.80, seed);
            wallBox(x, y, dir, 0, 1, H - 0.18, H, 0, 0.05, trimCol, MAT_TRIM, 0, 0.84, seed);

            if ((x + y) % 2 === 0) {
                // Protruding pilaster with base and capital
                wallBox(x, y, dir, 0.0, 0.11, 0.0, H, 0.0, 0.085, trimCol, MAT_TRIM, 0, 0.90, seed);
                wallBox(x, y, dir, 0.0, 0.13, 0.0, 0.30, 0.0, 0.11, plinthCol, MAT_TRIM, 0, 0.82, seed);
                wallBox(x, y, dir, 0.0, 0.13, H - 0.24, H, 0.0, 0.11, trimCol, MAT_TRIM, 0, 0.90, seed);
            }
            // Abyss mosaic: cut gems set into the dark wall in a
            // seeded band, some stones long since picked out.
            if (abyss) {
                const gemCols = [[0.30, 0.85, 0.45], [0.95, 0.30, 0.55],
                    [0.95, 0.70, 0.25], [0.45, 0.55, 0.95]];
                const mh = hb(x * 17 + dir * 3, y * 29 + 7);
                if (mh % 3 !== 0) {
                    for (let gy = 0; gy < 2; gy++)
                        for (let gx = 0; gx < 4; gx++) {
                            if ((mh + gx * 7 + gy * 13) % 5 === 0)
                                continue;
                            const gc = gemCols[(mh + gx + gy * 2) % 4];
                            wallBox(x, y, dir, 0.14 + gx * 0.19, 0.27 + gx * 0.19,
                                1.15 + gy * 0.22, 1.30 + gy * 0.22, 0, 0.035,
                                gc, MAT_IRON, 0.75, 1.0, seed + gx * 0.1 + gy);
                        }
                }
            }
            // Place torches at spaced intervals (alternating sides, not every wall)
            // and none where a maze is dark.
            const lit = at(dir === 1 ? x + 1 : dir === 3 ? x - 1 : x, dir === 0 ? y - 1 : dir === 2 ? y + 1 : y);
            if ((beside || ((x * 3 + y * 5 + dir) & 3) === 0) && lit !== ',' && at(x, y) !== 'D') {
                if (!dress || beside || dress.keepTorch(x, y, dir))
                    addTorch(x, y, dir, seed);
                else // a cold bracket where the torch was
                    wallBox(x, y, dir, 0.47, 0.53, 1.62, 1.80, 0, 0.12, [0.16, 0.15, 0.15], MAT_IRON, 0, 0.8, seed);
            }

        } else if (town) {
            const nx = dir === 1 ? x + 1 : dir === 3 ? x - 1 : x;
            const ny = dir === 0 ? y - 1 : dir === 2 ? y + 1 : y;
            const adj = at(nx, ny);
            const hasFeature = adj === 'G' || adj === 'H' || doorOn(x, y, dir);
            const isPerimeter = x === 0 || x === gw - 1 || y === 0 || y === gh - 1;

            const own = isPerimeter ? null : styleAt(x, y);
            if (kit && isPerimeter && !hasFeature && front("front_rampart", x, y, dir, H + 0.5, seed, { flip: (x + y) % 2 === 0 })) {
                wallQuad(x, y, dir, 0, 1, 0, H, [0.40, 0.38, 0.35], 0, MAT_STONE, 0, 0.9, seed);
                if (((x * 5 + y * 7 + dir) % 5) === 0) {
                    wallLamp(x, y, dir, 0.17, seed);
                    lanterns.push([x + 0.5 + OUT[dir][0] * 0.74, 1.96, y + 0.5 + OUT[dir][1] * 0.74]);
                }
            } else if (kit && own) {
                // The house's own front, on the plain wall of its style: one
                // house of many, so turned about and weathered cell by cell.
                const house = houseAt(x, y), hv = hb(x * 7 + dir * 3, y * 13 + 1);
                const wall = own.wall.map((c, i) => c * house.tint[i]);
                const roof = roofFor(house, own);
                wallQuad(x, y, dir, 0, 1, 0, house.h, wall, 0, own.mat, 0, 0.9, seed);
                if (!doorOn(x, y, dir)) {
                    const t = 0.90 + (hv % 9) / 45;
                    front(own.front, x, y, dir, house.h - roof.eave, seed, { flip: hv % 2 === 1, d: 0.34,
                        lit: (i) => hb(hv + i * 31, x + y * 7 + i) % 5 < 3,
                        tint: [t, t * (0.98 + (hv % 3) / 100), t * (0.96 + (hv % 5) / 100)].map((c, i) => c * (own.tint ? own.tint[i] : 1)) });
                    if (hv % 7 === 0) {
                        lanterns.push([x + 0.5 + OUT[dir][0] * 0.72, 1.96, y + 0.5 + OUT[dir][1] * 0.72]);
                        wallLamp(x, y, dir, 0.13, seed);
                    } else if (hv % 9 === 1) {
                        putPart(pen, kit, "prop_barrels", { cx: x + 0.5 + OUT[dir][0] * 0.67 + OUT[dir][1] * 0.24,
                            cz: y + 0.5 + OUT[dir][1] * 0.67 + OUT[dir][0] * 0.24, h: 1.05,
                            yaw: Math.atan2(OUT[dir][0], OUT[dir][1]), seed, cell: CELL });
                    }
                }
            } else if (isPerimeter && !hasFeature) {
                // Wall Type 0: Fortified Crenellated Stone Town Rampart (outer perimeter)
                const rampart = [0.46 + (seed - 0.5) * 0.05, 0.43 + (seed - 0.5) * 0.05, 0.39 + (seed - 0.5) * 0.04];
                const trim = [0.36, 0.33, 0.30];
                wallQuad(x, y, dir, 0, 1, 0, H, rampart, 0, MAT_STONE, 0, 1.0, seed);
                wallBox(x, y, dir, 0, 1, 0, 0.48, 0, 0.06, trim, MAT_TRIM, 0, 0.85, seed);
                wallBox(x, y, dir, 0, 1, H - 0.24, H, 0, 0.08, trim, MAT_TRIM, 0, 0.90, seed);
                // Stone buttresses on alternating bays
                if ((x + y) % 2 === 0) {
                    wallBox(x, y, dir, 0.0, 0.14, 0, H, 0, 0.10, trim, MAT_TRIM, 0, 0.92, seed);
                    wallBox(x, y, dir, 0.86, 1.0, 0, H, 0, 0.10, trim, MAT_TRIM, 0, 0.92, seed);
                }
                // Battlement merlons along the top of the rampart
                for (let m = 0; m < 3; m++) {
                    wallBox(x, y, dir, 0.06 + m * 0.34, 0.24 + m * 0.34, H, H + 0.34, 0, 0.10, trim, MAT_TRIM, 0, 0.96, seed + m);
                }
                // Arrow slit or hanging rampart lantern
                if (((x * 5 + y * 7 + dir) % 5) === 0) {
                    wallBox(x, y, dir, 0.48, 0.52, 2.08, 2.13, 0, 0.22, [0.14, 0.14, 0.16], MAT_IRON, 0, 0.9, seed);
                    wallBox(x, y, dir, 0.43, 0.57, 1.85, 2.07, 0.12, 0.26, [1.0, 0.78, 0.36], MAT_WINDOW, 1.85, 1.0, seed);
                    const lx = dir === 1 ? x + 1.24 : dir === 3 ? x - 0.24 : x + 0.5;
                    const lz = dir === 0 ? y - 0.24 : dir === 2 ? y + 1.24 : y + 0.5;
                    lanterns.push([lx, 1.96, lz]);
                } else if ((x + y) % 3 === 1) {
                    wallBox(x, y, dir, 0.46, 0.54, 1.45, 2.10, 0, 0.03, [0.05, 0.05, 0.06], MAT_STONE, 0, 0.4, seed);
                }
            } else {
                // Four kinds of medieval house, each house its own (townHouses):
                // its style, its height in storeys, its tint and shutters.
                const house = houseAt(x, y);
                const style = hasFeature ? 0 : house ? house.style : (hb(Math.floor(x / 3) * 7 + 3, Math.floor(y / 3) * 11 + 5) % 4);
                const hh = house ? house.h : H;
                const tint = house ? house.tint : [1, 1, 1];
                const tinted = (c) => [c[0] * tint[0], c[1] * tint[1], c[2] * tint[2]];
                const timber = [0.15, 0.095, 0.055];
                const plinth = [0.40, 0.36, 0.31];
                let hasWin = false;

                if (style === 0) {
                    // Style 0: Classic Cream Tudor Half-Timbered Cottage
                    const plaster = [0.64 + (seed - 0.5) * 0.06, 0.58 + (seed - 0.5) * 0.05, 0.49 + (seed - 0.5) * 0.05];
                    const roof = TOWN_ROOFS[0];
                    wallQuad(x, y, dir, 0, 1, 0, hh, tinted(plaster), 0, MAT_PLASTER, 0, 1.0, seed);
                    wallBox(x, y, dir, 0, 1, 0, 0.44, 0, 0.045, plinth, MAT_TRIM, 0, 0.86, seed);
                    wallBox(x, y, dir, 0.0, 0.07, 0.42, hh, 0, 0.05, timber, MAT_WOOD, 0, 0.94, seed);
                    wallBox(x, y, dir, 0.93, 1.0, 0.42, hh, 0, 0.05, timber, MAT_WOOD, 0, 0.94, seed);
                    wallBox(x, y, dir, 0, 1, 1.48, 1.58, 0, 0.055, timber, MAT_WOOD, 0, 0.94, seed);
                    wallBox(x, y, dir, 0, 1, hh - 0.14, hh, 0, 0.06, timber, MAT_WOOD, 0, 0.88, seed);
                    wallBox(x, y, dir, -0.02, 1.02, hh - 0.04, hh + 0.16, 0.0, 0.24, roof, MAT_ROOF, 0, 0.96, seed);
                    wallBox(x, y, dir, 0.22, 0.28, hh - 0.14, hh - 0.02, 0.04, 0.20, timber, MAT_WOOD, 0, 0.82, seed);
                    wallBox(x, y, dir, 0.72, 0.78, hh - 0.14, hh - 0.02, 0.04, 0.20, timber, MAT_WOOD, 0, 0.82, seed);
                } else if (style === 1) {
                    // Style 1: Warm Ochre Stucco Merchant House with Sandstone Quoins & Slate Eaves
                    const ochre = [0.58 + (seed - 0.5) * 0.06, 0.46 + (seed - 0.5) * 0.05, 0.33 + (seed - 0.5) * 0.04];
                    const quoin = [0.52, 0.48, 0.41];
                    const slate = TOWN_ROOFS[1];
                    wallQuad(x, y, dir, 0, 1, 0, hh, tinted(ochre), 0, MAT_PLASTER, 0, 1.0, seed);
                    wallBox(x, y, dir, 0, 1, 0, 0.50, 0, 0.05, quoin, MAT_TRIM, 0, 0.88, seed);
                    for (let q = 0; q < 5; q++) {
                        const qw = (q % 2 === 0) ? 0.12 : 0.08;
                        wallBox(x, y, dir, 0.0, qw, 0.50 + q * 0.48, 0.90 + q * 0.48, 0, 0.05, quoin, MAT_TRIM, 0, 0.92, seed + q);
                        wallBox(x, y, dir, 1.0 - qw, 1.0, 0.50 + q * 0.48, 0.90 + q * 0.48, 0, 0.05, quoin, MAT_TRIM, 0, 0.92, seed + q);
                    }
                    wallBox(x, y, dir, 0, 1, 1.56, 1.66, 0, 0.055, quoin, MAT_TRIM, 0, 0.92, seed);
                    wallBox(x, y, dir, -0.02, 1.02, hh - 0.04, hh + 0.16, 0.0, 0.24, slate, MAT_ROOF, 0, 0.96, seed);
                } else if (style === 2) {
                    // Style 2: Dressed Ashlar Stone Guildhall / Manor
                    const ashlarCol = [0.52 + (seed - 0.5) * 0.05, 0.50 + (seed - 0.5) * 0.05, 0.47 + (seed - 0.5) * 0.04];
                    const trimCol = [0.38, 0.36, 0.34];
                    const roofCol = TOWN_ROOFS[2];
                    wallQuad(x, y, dir, 0, 1, 0, hh, tinted(ashlarCol), 0, MAT_STONE, 0, 1.0, seed);
                    wallBox(x, y, dir, 0, 1, 0, 0.48, 0, 0.06, trimCol, MAT_TRIM, 0, 0.86, seed);
                    wallBox(x, y, dir, 0.0, 0.10, 0.46, hh, 0, 0.065, trimCol, MAT_TRIM, 0, 0.92, seed);
                    wallBox(x, y, dir, 0.90, 1.0, 0.46, hh, 0, 0.065, trimCol, MAT_TRIM, 0, 0.92, seed);
                    wallBox(x, y, dir, 0, 1, 1.50, 1.62, 0, 0.07, trimCol, MAT_TRIM, 0, 0.92, seed);
                    wallBox(x, y, dir, -0.02, 1.02, hh - 0.06, hh + 0.16, 0.0, 0.22, roofCol, MAT_ROOF, 0, 0.96, seed);
                } else {
                    // Style 3: Timber-Plank Lower Story + Sage-Cream Upper Story Tavern
                    const plankCol = [0.30, 0.20, 0.12];
                    const sagePlaster = [0.55 + (seed - 0.5) * 0.05, 0.54 + (seed - 0.5) * 0.05, 0.46 + (seed - 0.5) * 0.04];
                    const roofCol = TOWN_ROOFS[3];
                    wallQuad(x, y, dir, 0, 1, 0, 1.52, plankCol, 0, MAT_WOOD, 0, 0.92, seed);
                    wallQuad(x, y, dir, 0, 1, 1.52, hh, tinted(sagePlaster), 0, MAT_PLASTER, 0, 1.0, seed);
                    wallBox(x, y, dir, 0, 1, 0, 0.26, 0, 0.05, plinth, MAT_TRIM, 0, 0.86, seed);
                    wallBox(x, y, dir, 0, 1, 1.46, 1.58, 0, 0.08, timber, MAT_WOOD, 0, 0.95, seed);
                    wallBox(x, y, dir, 0.0, 0.08, 1.56, hh, 0, 0.06, timber, MAT_WOOD, 0, 0.94, seed);
                    wallBox(x, y, dir, 0.92, 1.0, 1.56, hh, 0, 0.06, timber, MAT_WOOD, 0, 0.94, seed);
                    wallBox(x, y, dir, -0.02, 1.02, hh - 0.04, hh + 0.16, 0.0, 0.25, roofCol, MAT_ROOF, 0, 0.96, seed);
                }

                // Shared kit cornice under the eaves (all styles)
                wallBox(x, y, dir, -0.03, 1.03, hh - 0.20, hh - 0.07, 0, 0.17, [0.35, 0.29, 0.23], MAT_TRIM, 0, 0.90, seed);

                // Upper-story mullioned window (never collides with lanterns or storefronts)
                // A house of one storey has its window low; a house of three
                // a second row above (houseWindow).
                if (!hasFeature && hh < 3.0 && hb(x * 3 + dir, y * 5) % 3 !== 0) {
                    hasWin = true;
                    houseWindow(x, y, dir, 0.86, house ? house.shutter : timber, seed);
                }
                if (!hasFeature && hh >= 4.0 && hb(x * 7 + dir, y * 3 + 1) % 3 !== 0)
                    houseWindow(x, y, dir, 2.92, house ? house.shutter : timber, seed + 0.3);
                // No house has a door drawn on it: every door in town is one
                // the party can go in at (the facades above).
                if (!hasFeature && hh >= 3.0 && hb(x * 3 + dir, y * 5) % 2 === 0) {
                    hasWin = true;
                    const wTrim = style === 2 ? [0.34, 0.32, 0.30] : timber;
                    wallBox(x, y, dir, 0.34, 0.66, 1.72, 1.78, 0, 0.08, wTrim, MAT_WOOD, 0, 0.92, seed);
                    wallBox(x, y, dir, 0.34, 0.66, 2.38, 2.44, 0, 0.07, wTrim, MAT_WOOD, 0, 0.92, seed);
                    wallBox(x, y, dir, 0.33, 0.37, 1.78, 2.38, 0, 0.065, wTrim, MAT_WOOD, 0, 0.92, seed);
                    wallBox(x, y, dir, 0.63, 0.67, 1.78, 2.38, 0, 0.065, wTrim, MAT_WOOD, 0, 0.92, seed);
                    const litWin = hb(x * 11 + dir, y * 17) % 3 !== 0;
                    wallQuad(x, y, dir, 0.37, 0.63, 1.78, 2.38,
                        litWin ? [1.0, 0.74, 0.34] : [0.16, 0.22, 0.30],
                        0.032, MAT_WINDOW, litWin ? 1.15 : 0.0, 1.0, seed, true);
                    // Kit window dressing: sill, shutters, and a
                    // flower box on some bays (seeded per face).
                    const shutCol = house ? house.shutter : style === 2 ? [0.34, 0.32, 0.30]
                        : [timber[0] * 0.75, timber[1] * 0.75, timber[2] * 0.75];
                    wallBox(x, y, dir, 0.30, 0.70, 1.66, 1.74, 0, 0.10, shutCol, MAT_WOOD, 0, 0.92, seed);
                    if (hb(x * 7 + dir, y * 3) % 3 !== 0) {
                        wallBox(x, y, dir, 0.235, 0.325, 1.76, 2.40, 0, 0.055, shutCol, MAT_WOOD, 0, 0.90, seed);
                        wallBox(x, y, dir, 0.675, 0.765, 1.76, 2.40, 0, 0.055, shutCol, MAT_WOOD, 0, 0.90, seed + 0.1);
                    }
                    if (hb(x * 5 + dir, y * 19) % 4 === 0) {
                        wallBox(x, y, dir, 0.33, 0.67, 1.50, 1.64, 0, 0.13, [0.30, 0.19, 0.10], MAT_WOOD, 0, 0.9, seed);
                        wallBox(x, y, dir, 0.35, 0.65, 1.60, 1.72, 0.02, 0.11, [0.20, 0.38, 0.12], MAT_FOLIAGE, 0, 1.0, seed + 0.2);
                    }
                }
                // Wrought-iron wall lantern placed cleanly on non-window bays or side posts
                if (!hasFeature && !hasWin && ((x * 5 + y * 7 + dir) % 5) === 0) {
                    wallBox(x, y, dir, 0.48, 0.52, 2.08, 2.13, 0, 0.22, [0.14, 0.14, 0.16], MAT_IRON, 0, 0.9, seed);
                    wallBox(x, y, dir, 0.43, 0.57, 1.85, 2.07, 0.12, 0.26, [1.0, 0.78, 0.36], MAT_WINDOW, 1.85, 1.0, seed);
                    const lx = dir === 1 ? x + 1.24 : dir === 3 ? x - 0.24 : x + 0.5;
                    const lz = dir === 0 ? y - 0.24 : dir === 2 ? y + 1.24 : y + 0.5;
                    lanterns.push([lx, 1.96, lz]);
                } else if (!hasFeature && ((x * 13 + y * 3 + dir) % 9) === 0) {
                    // Stacked market crate/barrel tucked against building plinth
                    wallBox(x, y, dir, 0.14, 0.40, 0.0, 0.34, 0.04, 0.28, [0.36, 0.23, 0.12], MAT_WOOD, 0, 0.9, seed);
                    wallBox(x, y, dir, 0.42, 0.62, 0.0, 0.24, 0.04, 0.24, [0.30, 0.19, 0.10], MAT_WOOD, 0, 0.88, seed + 0.2);
                }
            }
        } else {
            // Forest trail: no flat rectangular wall planes—let multi-species trees,
            // bushes, boulders, and the procedural horizon ridge form an organic treeline.
        }
    }

    if (trail) {
        // Seamless forest floor skirt stretching into the mist beyond the grid edges
        // but for the shaft the way down is in, which grass would close.
        const skirt = (x0, y0, x1, y1) => addQuad([x0, -0.02, y0], [x0, -0.02, y1], [x1, -0.02, y1], [x1, -0.02, y0],
            [0, 1, 0], 0.5, [0.14, 0.21, 0.09], MAT_DIRT, 0, 0.72, 0.4);
        const hy = rows.findIndex(r => r.includes('>'));
        if (hy < 0) skirt(-8, -8, gw + 8, gh + 8);
        else {
            const hx = rows[hy].indexOf('>');
            skirt(-8, -8, gw + 8, hy);
            skirt(-8, hy + 1, gw + 8, gh + 8);
            skirt(-8, hy, hx, hy + 1);
            skirt(hx + 1, hy, gw + 8, hy + 1);
        }

        // Dense procedural woodland ring outside the maze perimeter so no blank field ever shows
        const placeDeepTree = (gx, gz) => {
            const h1 = hb(gx * 19 + 7, gz * 23 + 13);
            const h2 = hb(gx * 31 + 5, gz * 17 + 11);
            const s0 = h1 / 255.0;
            const s1 = h2 / 255.0;
            const tx = gx + 0.18 + s0 * 0.64;
            const tz = gz + 0.18 + s1 * 0.64;
            const leanX = (s1 - 0.5) * 0.20;
            const leanZ = (s0 - 0.5) * 0.20;
            const sp = h1 % 3;
            if (sp === 0) {
                const th = 6.4 + s1 * 2.6;
                const lf1 = [0.09 + (h1 % 5) * 0.012, 0.24 + (h2 % 6) * 0.015, 0.07];
                const lf2 = [lf1[0] + 0.09, lf1[1] + 0.12, lf1[2] + 0.04];
                addEzTree(tx, tz, EZ_OAK, th, [0.19, 0.13, 0.08], lf2, Math.floor(s0 * 100000) + Math.floor(s1 * 1000), s0);
            } else if (sp === 1) {
                const th = 8.4 + s1 * 3.0;
                const p1 = [0.05, 0.18 + (h2 % 4) * 0.014, 0.07];
                const p2 = [0.08, 0.23 + (h1 % 4) * 0.014, 0.09];
                addEzTree(tx, tz, EZ_PINE, th, [0.22, 0.12, 0.07], p2, Math.floor(s0 * 100000) + Math.floor(s1 * 1000) + 7, s1);
            } else {
                const th = 6.6 + s0 * 2.4;
                const autumn = (h2 % 4) === 0;
                const lf = autumn ? [0.44, 0.30, 0.08] : [0.18, 0.37, 0.09];
                const lfHi = autumn ? [0.60, 0.42, 0.10] : [0.28, 0.47, 0.13];
                addEzTree(tx, tz, EZ_ASPEN, th, [0.78, 0.75, 0.68], lfHi, Math.floor(s0 * 100000) + Math.floor(s1 * 1000) + 3, s0);
            }
        };
        for (let y = -3; y < gh + 3; y++) {
            for (let x = -3; x < gw + 3; x++) {
                if (x >= 0 && x < gw && y >= 0 && y < gh) continue;
                const dist = Math.max(x < 0 ? -x : (x >= gw ? x - gw + 1 : 0),
                                      y < 0 ? -y : (y >= gh ? y - gh + 1 : 0));
                // Thin the far ring: ez-trees are thousands of verts
                // each, so a solid ring blew the scene vertex budget.
                const ringHash = hb(x * 41 + 3, y * 37 + 9) % 100;
                const keep = dist <= 1 ? ringHash < 85
                    : dist === 2 ? ringHash < 42
                    : ringHash < 18;
                if (keep)
                    placeDeepTree(x, y);
            }
        }
    }

    for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
            const c = at(x, y);
            const seed = hb(x, y) / 255.0;
            if (isWall(x, y)) {
                let anyOpen = false;
                for (let d = 0; d < 4; d++) {
                    const nx = d === 1 ? x + 1 : d === 3 ? x - 1 : x;
                    const ny = d === 0 ? y - 1 : d === 2 ? y + 1 : y;
                    if (isOpen(nx, ny)) {
                        anyOpen = true;
                        if (isStair(x, y)) {
                            stairUp(x, y, d);
                            continue;
                        }
                        if (!blockCovered(nx, ny)) {
                            lifted(isHigh(nx, ny), () => wallFace(x, y, d));
                        }
                        if (c === 'D') secretJoint(x, y, d);
                        // A burden marks the wall whether or not a block
                        // dresses it; a secret door is left plain.
                        if (shade && shade.x === x && shade.y === y && shade.dir === d) shadeOn(shade);
                        else if (dress && c !== 'D' && !overAir(x, y, d)) lifted(isHigh(nx, ny), () => dress.wall(x, y, d));
                    }
                }
                const townPerimeter = x === 0 || x === gw - 1 || y === 0 || y === gh - 1;
                // every house cell has its roof, the ones in the middle of a
                // block too (a generated town's blocks are deep); the town
                // wall has its parapet where it faces the town
                if (town && (anyOpen || !townPerimeter)) {
                    const isPerimeter = townPerimeter;
                    if (isPerimeter) {
                        // Stone rampart walkway parapet cap
                        addBox(x + 0.5, H + 0.06, y + 0.5, 1.02, 0.14, 1.02, [0.36, 0.33, 0.30], MAT_TRIM, 0, 0.94, seed);
                    } else {
                        // Roof color matched to each building block's architectural style
                        const style = hb(Math.floor(x / 3) * 7 + 3, Math.floor(y / 3) * 11 + 5) % 4;
                        // the house's own roof (townHouses): hipped, ridged along
                        // the house, or steep; and its chimney
                        const house = houseAt(x, y);
                        const hh = house ? house.h : H;
                        const rc = house ? house.roof : TOWN_ROOFS[style];
                        const roofCol = [rc[0] + (seed - 0.5) * 0.04, rc[1] + (seed - 0.5) * 0.03, rc[2] + (seed - 0.5) * 0.02];
                        const dark = [roofCol[0] * 0.9, roofCol[1] * 0.9, roofCol[2] * 0.9];
                        const kind = house ? house.roofKind : 0;
                        const own = styleAt(x, y);
                        const roof = house && own ? roofFor(house, own) : null;
                        if (roof) {
                            if (!roof.put) {
                                roof.put = true;
                                const wear = 0.9 + (hb(x * 11, y * 5) % 9) / 45;
                                putRoof(pen, roof, { h: hh, color: own.roof.map((c) => c * wear), wall: own.wall.map((c, i) => c * house.tint[i]),
                                    wallMat: own.mat, seed, cell: CELL });
                            }
                        } else addBox(x + 0.5, hh + 0.22, y + 0.5, 1.08, 0.28, 1.08, roofCol, MAT_ROOF, 0, 0.98, seed);
                        if (roof) { /* one roof, over all of the house */ }
                        else if (kind === 1) {
                            // a ridge: the tiers narrow across the house, not along it
                            const ax = house.axis === 0;
                            addBox(x + 0.5, hh + 0.50, y + 0.5, ax ? 1.0 : 0.66, 0.30, ax ? 0.66 : 1.0, dark, MAT_ROOF, 0, 1.0, seed);
                            addBox(x + 0.5, hh + 0.78, y + 0.5, ax ? 1.0 : 0.26, 0.26, ax ? 0.26 : 1.0, roofCol, MAT_ROOF, 0, 1.0, seed);
                        } else if (kind === 2) {
                            addBox(x + 0.5, hh + 0.52, y + 0.5, 0.80, 0.32, 0.80, dark, MAT_ROOF, 0, 1.0, seed);
                            addBox(x + 0.5, hh + 0.84, y + 0.5, 0.48, 0.32, 0.48, roofCol, MAT_ROOF, 0, 1.0, seed);
                            addBox(x + 0.5, hh + 1.06, y + 0.5, 0.18, 0.14, 0.18, dark, MAT_ROOF, 0, 1.0, seed);
                        } else {
                            addBox(x + 0.5, hh + 0.50, y + 0.5, 0.72, 0.30, 0.72, dark, MAT_ROOF, 0, 1.0, seed);
                        }
                        if (roof && house.chimney === y * gw + x) {
                            // beside the ridge, and clear of it
                            const foot = Math.max(0, roof.heightAt(x + 0.5, y + 0.5) - 0.9);
                            const tall = roof.rise + 0.8 - foot;
                            if (!putPart(pen, kit, "prop_chimney", { cx: x + 0.66, cz: y + 0.34, y: hh + foot, h: tall, w: 0.75, seed, cell: CELL })) {
                                addBox(x + 0.66, hh + foot + tall / 2, y + 0.34, 0.22, tall, 0.22, [0.38, 0.24, 0.18], MAT_STONE, 0, 0.95, seed);
                                addBox(x + 0.66, hh + foot + tall, y + 0.34, 0.28, 0.08, 0.28, [0.16, 0.15, 0.14], MAT_STONE, 0, 0.9, seed);
                            }
                        } else if (house && house.chimney === y * gw + x) {
                            const ccol = house.style === 2 ? [0.42, 0.40, 0.37] : [0.38, 0.22, 0.16];
                            addBox(x + 0.72, hh + 0.75, y + 0.30, 0.22, 1.10, 0.22, ccol, MAT_STONE, 0, 0.95, seed);
                            addBox(x + 0.72, hh + 1.33, y + 0.30, 0.28, 0.08, 0.28, [0.16, 0.15, 0.14], MAT_STONE, 0, 0.9, seed);
                        }
                        // a house standing over its lower neighbour shows its side wall above the other's roof
                        if (house)
                            for (let d = 0; d < 4; d++) {
                                const nx = d === 1 ? x + 1 : d === 3 ? x - 1 : x;
                                const ny = d === 0 ? y - 1 : d === 2 ? y + 1 : y;
                                const other = houseAt(nx, ny);
                                const low = other ? other.h + (roof ? 0.4 : 0.36) : (isWall(nx, ny) ? H + 0.4 : hh);
                                if (low >= hh + (roof ? 0.4 : 0) || (other && other.id === house.id)) continue;
                                if (roof) {
                                    wallQuad(x, y, d, 0, 1, low - 0.4, hh, own.wall.map((c, i) => c * house.tint[i]), 0, own.mat, 0, 0.95, seed);
                                    continue;
                                }
                                const sideCol = house.style === 2 ? [0.50 * house.tint[0], 0.48 * house.tint[1], 0.45 * house.tint[2]]
                                    : [0.58 * house.tint[0], 0.53 * house.tint[1], 0.45 * house.tint[2]];
                                wallQuad(x, y, d, 0, 1, low - 0.4, hh, sideCol, 0, house.style === 2 ? MAT_STONE : MAT_PLASTER, 0, 1.0, seed);
                                wallBox(x, y, d, -0.02, 1.02, hh - 0.04, hh + 0.16, 0.0, 0.2, roofCol, MAT_ROOF, 0, 0.96, seed);
                            }
                    }
                }
                if (trail && !anyOpen) {
                    // Interior forest wall cells behind the edge: fill with dense background canopy
                    const h1 = hb(x * 19 + 7, y * 23 + 13);
                    const h2 = hb(x * 31 + 5, y * 17 + 11);
                    const s0 = h1 / 255.0;
                    const s1 = h2 / 255.0;
                    const tx = x + 0.2 + s0 * 0.6;
                    const tz = y + 0.2 + s1 * 0.6;
                    const sp = h1 % 3;
                    if (sp === 0) {
                        addEzTree(tx, tz, EZ_OAK, 6.6 + s1 * 2.4, [0.19, 0.13, 0.08], [0.18, 0.36, 0.11], Math.floor(s0 * 100000) + Math.floor(s1 * 1000), s0);
                    } else if (sp === 1) {
                        addEzTree(tx, tz, EZ_PINE, 8.6 + s1 * 2.8, [0.22, 0.12, 0.07], [0.08, 0.24, 0.09], Math.floor(s0 * 100000) + Math.floor(s1 * 1000) + 5, s0);
                    } else {
                        addEzTree(tx, tz, EZ_ASPEN, 6.6 + s0 * 2.4, [0.78, 0.75, 0.68], [0.30, 0.48, 0.13], Math.floor(s0 * 100000) + Math.floor(s1 * 1000) + 3, s0);
                    }
                }
                if (trail && anyOpen) {
                    // Extend forest floor under the tree edge so recessed organic edge never shows sky gaps
                    addQuad([x, 0, y], [x, 0, y + 1], [x + 1, 0, y + 1], [x + 1, 0, y],
                        [0, 1, 0], 0.5, [0.16, 0.22, 0.10], MAT_DIRT, 0, 0.65, seed);

                    // Multi-species procedural forest: gnarled oak, tall layered pine, silver birch,
                    // leaning trunks, mossy boulders, ferns, and irregular undergrowth encroaching on the path.
                    const placeForestEdge = (ex, ez, nx, nz, salt) => {
                        const h1 = hb(x * 13 + salt * 7, y * 17 + salt * 11);
                        const h2 = hb(x * 29 + salt * 3, y * 23 + salt * 5);
                        const s0 = h1 / 255.0;
                        const s1 = h2 / 255.0;
                        // Push trunks organically into the forest edge so the road feels wide and open
                        const depthShift = -0.18 - s0 * 0.26;
                        const latShift = (s1 - 0.5) * 0.54;
                        const tx = ex + nx * depthShift + nz * latShift;
                        const tz = ez + nz * depthShift - nx * latShift;
                        const leanX = (s1 - 0.5) * 0.24;
                        const leanZ = (s0 - 0.5) * 0.24;
                        const species = h1 % 4;

                        if (species === 0) {
                            const th = 5.8 + s1 * 2.2;
                            const r = 0.14 + s0 * 0.05;
                            const bark = [0.20, 0.14, 0.09];
                            const lf1 = [0.10 + (h1 % 5) * 0.012, 0.26 + (h2 % 6) * 0.016, 0.08];
                            const lf2 = [lf1[0] + 0.10, lf1[1] + 0.13, lf1[2] + 0.04];
                            addEzTree(tx, tz, EZ_OAK, th, bark, lf2, Math.floor(s0 * 100000) + Math.floor(s1 * 1000), s0);
                        } else if (species === 1) {
                            const th = 7.6 + s1 * 2.6;
                            const bark = [0.23, 0.12, 0.07];
                            const pine1 = [0.06, 0.19 + (h2 % 4) * 0.014, 0.08];
                            const pine2 = [0.09, 0.24 + (h1 % 4) * 0.014, 0.10];
                            addEzTree(tx, tz, EZ_PINE, th, bark, pine2, Math.floor(s0 * 100000) + Math.floor(s1 * 1000) + 5, s0);
                        } else if (species === 2) {
                            const th = 6.2 + s0 * 2.2;
                            const autumn = (h2 % 3) === 0;
                            const lf = autumn ? [0.46, 0.32, 0.08] : [0.20, 0.40, 0.10];
                            const lfHi = autumn ? [0.64, 0.45, 0.10] : [0.32, 0.50, 0.14];
                            addEzTree(tx, tz, EZ_ASPEN, th, [0.78, 0.75, 0.68], lfHi, Math.floor(s0 * 100000) + Math.floor(s1 * 1000) + 3, s0);
                        } else {
                            // Mossy Stump + Boulder + Background Detailed Oak
                            const bark = [0.22, 0.17, 0.12];
                            addCylinder(tx, 0, 0.52 + s0 * 0.38, tz, 0.18, 0.13, 7, bark, MAT_BARK, s0);
                            addBoulder(tx + nz * 0.28, tz - nx * 0.28, 0.24, 0.36 + s1 * 0.18, 0.22, s1);
                            const bx = tx - nx * 0.30, bz = tz - nz * 0.30;
                            addEzTree(bx, bz, EZ_OAK, 6.4, [0.18, 0.12, 0.08], [0.16, 0.34, 0.10], Math.floor(s1 * 100000) + Math.floor(s0 * 1000), s1);
                        }

                        // Trail-edge serrated ferns & organic leafy undergrowth
                        if ((h2 % 2) === 0) {
                            const fx = ex + nx * (0.14 + s0 * 0.14) - nz * latShift * 0.7;
                            const fz = ez + nz * (0.14 + s0 * 0.14) + nx * latShift * 0.7;
                            addFernCluster(fx, fz, 0.26 + s1 * 0.14, [0.16, 0.38, 0.11], s1);
                        }
                        if ((h1 % 3) === 0) {
                            const bx = ex + nx * 0.08 + nz * (s0 - 0.5) * 0.45;
                            const bz = ez + nz * 0.08 - nx * (s0 - 0.5) * 0.45;
                            addEzTree(bx, bz, EZ_BUSHES[h2 % 3], 0.7 + s1 * 0.5, [0.20, 0.15, 0.10], [0.16, 0.34, 0.10], Math.floor(s0 * 100000) + h1, s0);
                        }
                    };

                    // None before the lift's doors, where a branch would hide them.
                    const lift = [0, 1, 2].some(k => at(x - 1, y - k) === '>' || at(x + 1, y - k) === '>');
                    // Edge trees are the densest cost in a maze;
                    // plant on ~45% of open faces (hash-varied).
                    if (lift) continue;
                    if (isOpen(x, y - 1) && (hb(x * 17 + 1, y * 23 + 5) % 100) < 45) placeForestEdge(x + 0.5, y, 0, -1, 1);
                    if (isOpen(x, y + 1) && (hb(x * 19 + 2, y * 29 + 6) % 100) < 45) placeForestEdge(x + 0.5, y + 1, 0, 1, 2);
                    if (isOpen(x - 1, y) && (hb(x * 23 + 3, y * 31 + 7) % 100) < 45) placeForestEdge(x, y + 0.5, -1, 0, 3);
                    if (isOpen(x + 1, y) && (hb(x * 29 + 4, y * 37 + 8) % 100) < 45) placeForestEdge(x + 1, y + 0.5, 1, 0, 4);
                }
            } else {
                if (isTall(x, y)) hallCell(x, y);
                if (isHigh(x, y) && isTall(x, y + 1)) galleryEdge(x, y);
                const roofY = ceilingOf(x, y);
                // a hall's air has nothing in it but the ceiling over it
                if (!outdoor)
                    [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(([dx, dy], d) => {
                        if (!isAir(x, y) && isAir(x + dx, y + dy)) overHall(x, y, d);
                    });
                if (!blockCovered(x, y)) lifted(isHigh(x, y), () => {
                    // Floor
                    const floorMat = town ? MAT_COBBLE
                        : trail ? MAT_DIRT
                        : ruin ? MAT_PANEL
                        : vault ? MAT_IRON
                        : pens ? MAT_ORGANIC
                        : MAT_FLAGSTONE;
                    const floorCol = town ? [0.42, 0.40, 0.37]
                        : trail ? [0.27, 0.20, 0.12]
                        : ruin ? [0.19, 0.20, 0.19]
                        : pens ? [0.24, 0.19, 0.16]
                        : abyss ? [0.07, 0.10, 0.08]
                        : cistern ? [0.16, 0.28, 0.36]
                        : vault ? [0.20, 0.16, 0.16]
                        : [0.36, 0.33, 0.30];
                    // Stair cells have no floor slab: the flight drops into
                    // an open pit (see the '>' feature builder).
                    if (c === ')') hatchFloor(x, y, floorCol, floorMat, seed);
                    else if (c !== '>' && !isAir(x, y)) {
                        addQuad([x, 0, y], [x, 0, y + 1],
                            [x + 1, 0, y + 1], [x + 1, 0, y], [0, 1, 0],
                            0.5, floorCol, floorMat, 0, 1.0, seed);
                    }

                    if (!outdoor && !openOver(x, y)) {
                        // Biome-styled ceiling + vaulted overhead ribs
                        const ceilCol = ruin ? [0.11, 0.13, 0.14]
                            : pens ? [0.16, 0.12, 0.10]
                            : abyss ? [0.04, 0.06, 0.05]
                            : cistern ? [0.14, 0.22, 0.28]
                            : vault ? [0.16, 0.12, 0.12]
                            : [0.24, 0.23, 0.24];
                        const ribCol = ruin ? [0.24, 0.28, 0.30]
                            : pens ? [0.52, 0.46, 0.38]
                            : cistern ? [0.20, 0.30, 0.36]
                            : vault ? [0.32, 0.18, 0.16]
                            : [0.34, 0.32, 0.30];
                        addQuad([x, roofY, y], [x + 1, roofY, y],
                            [x + 1, roofY, y + 1], [x, roofY, y + 1],
                            [0, -1, 0], 0.5, ceilCol, ruin ? MAT_PANEL : vault ? MAT_IRON : pens ? MAT_ORGANIC : MAT_STONE, 0, 0.80, seed);
                        if (ruin) lifted(roofY > H, () => ruinCeiling(x, y, seed));
                        if (pens) lifted(roofY > H, () => pensCeiling(x, y, seed));
                        if ((x + y) % 2 === 0) {
                            const alongX = isWall(x, y - 1) || isWall(x, y + 1);
                            if (alongX) {
                                addBox(x + 0.5, roofY - 0.14, y + 0.5, 0.18, 0.24, 1.0,
                                    ribCol, MAT_TRIM, 0, 0.84, seed);
                            } else {
                                addBox(x + 0.5, roofY - 0.14, y + 0.5, 1.0, 0.24, 0.18,
                                    ribCol, MAT_TRIM, 0, 0.84, seed);
                            }
                        }
                    }

                    if (ruin && !isAir(x, y) && c !== ')') ruinFloor(x, y, seed);

                    // Dead-end recessed alcove door in dungeon
                    if (!outdoor && c !== '>' && c !== '(' && c !== ')' && openCount(x, y) === 1
                        && !isStair(x, y - 1) && !isStair(x + 1, y) && !isStair(x, y + 1) && !isStair(x - 1, y)) {
                        const dd = wallDir(x, y);
                        faceQuad(x, y, dd, 0.32, 0.68, 0, 2.22, [0.05, 0.04, 0.035], 0.02, MAT_WOOD, 0, 0.45, seed);
                        faceBox(x, y, dd, 0.26, 0.33, 0, 2.30, 0, 0.08, [0.48, 0.43, 0.38], MAT_TRIM, 0, 0.9, seed);
                        faceBox(x, y, dd, 0.67, 0.74, 0, 2.30, 0, 0.08, [0.48, 0.43, 0.38], MAT_TRIM, 0, 0.9, seed);
                        faceBox(x, y, dd, 0.25, 0.75, 2.22, 2.36, 0, 0.09, [0.52, 0.47, 0.41], MAT_TRIM, 0, 0.95, seed);
                    }
                });

                lifted(isHigh(x, y), () => feature(x, y, c));
                if (dress) dress.cell(x, y, openOver(x, y) ? '_' : c);
            }
        }
    }

    // Wandering leaks: a shimmering column where the seal is
    // thin, drawn at the drift position the scene reports.
    // It is not in the map because it pays no mind to walls. Each is a bone of
    // its own, so that one drifting moves it and builds nothing again.
    if (Array.isArray(grid.leaks) && grid.leaks.length > 0) {
        const drift = { kind: "leak", at: grid.leaks.slice(0, 14).map(([lx, lz]) => [lx * CELL, lz * CELL]) };
        const slot = anim.push(drift) - 1;
        for (const [i, [lx, lz]] of grid.leaks.slice(0, 14).entries()) {
            if (slot < MAX_ANIM_INSTANCES) rig(slot, i);
            const seed = hb(Math.floor(lx * 7 + 3), Math.floor(lz * 7 + 5)) / 255.0;
            addBox(lx, 1.15, lz, 0.46, 2.3, 0.46, [0.48, 0.34, 0.92], MAT_PORTAL, 1.6, 1.0, seed);
            addQuad([lx - 0.4, 0.05, lz], [lx + 0.4, 0.05, lz],
                [lx + 0.4, 2.3, lz], [lx - 0.4, 2.3, lz],
                [0, 0, 1], 1.0, [0.55, 0.4, 1.0], MAT_PORTAL, 1.4, 1.0, seed);
            rig();
        }
    }

    // Cave dressing (Oblivion-style natural caves over the block
    // grid): seeded stalactites, stalagmites, rubble and rock
    // pillars tucked into cell corners so paths stay clear.
    if (!outdoor) {
        const rockCol = (s) => [0.34 + (s - 0.5) * 0.07, 0.32 + (s - 0.5) * 0.06, 0.29];
        for (let y = 0; y < gh; y++) {
            for (let x = 0; x < gw; x++) {
                const c = at(x, y);
                if (!isOpen(x, y) || c === '>' || c === 'O' || isAir(x, y) || c === '(' || c === ')') continue;
                const roll = hb(x * 7 + 1, y * 13 + 3) % 100;
                if (openOver(x, y) && (roll < 16 || roll >= 42)) continue;	// there is no ceiling to hang from
                if (isHigh(x, y) && roll >= 16) continue;	// a gallery is kept clear underfoot
                const s = hb(x * 3 + 9, y * 5 + 4) / 255.0;
                // In a corner, clear of the way through and of what lies in the middle.
                const cx = x + (hb(x + 31, y + 7) & 4 ? 0.85 : 0.15);
                const cz = y + (hb(x + 3, y + 41) & 4 ? 0.85 : 0.15);
                const col = rockCol(s), roofY = ceilingOf(x, y);
                lifted(isHigh(x, y), () => {
                if (roll < 16) {
                    // Stalactites hanging from the ceiling
                    const n = 1 + (hb(x + 5, y + 11) % 3);
                    for (let t = 0; t < n; t++) {
                        const ox = (hb(x + t * 3, y + 17) % 10 - 5) * 0.03;
                        const oz = (hb(x + 23, y + t * 5) % 10 - 5) * 0.03;
                        const len = 0.5 + (hb(x + t, y + 29) % 10) * 0.09;
                        addCylinder(cx + ox, roofY - len, roofY, cz + oz,
                            0.015, 0.07 + (t % 3) * 0.02, 6, col, MAT_STONE, s + t * 0.1);
                    }
                } else if (roll < 30) {
                    // Stalagmite rising from the floor
                    const h = 0.4 + (hb(x + 13, y + 2) % 10) * 0.08;
                    addCylinder(cx, 0, h, cz, 0.10 + s * 0.05, 0.015, 6, col, MAT_STONE, s);
                } else if (roll < 42) {
                    // Fallen rubble
                    addBoulder(cx, cz, 0.16 + s * 0.10, 0.10 + s * 0.06, 0.14, s);
                    addBoulder(cx + (cx < x + 0.5 ? 0.14 : -0.14), cz + (cz < y + 0.5 ? 0.06 : -0.06), 0.10, 0.07, 0.09, s + 0.3);
                } else if (roll < 48) {
                    // Floor-to-ceiling rock pillar (two leaning spans)
                    const r = 0.13 + s * 0.05;
                    addCylinder(cx, 0, roofY * 0.55, cz, r, r * 0.82, 7, col, MAT_STONE, s);
                    addCylinder(cx + 0.04, roofY * 0.55, roofY, cz - 0.03, r * 0.82, r * 0.9, 7, col, MAT_STONE, s + 0.2);
                }
                });
            }
        }
    }

    // The town's trouble (town-trouble.js), over the town as built, in cells like it.
    const trouble = town ? troubleDresser(grid.town, {
        addBox, addCylinder, isOpen, isWall, at, hb, H, lanterns, CELL, rig, omen, vertices, VERTEX_FLOATS,
        places: townPlaces(grid.places), gw, gh,
        wallBox: (...a) => wallBox(...a),
    }) : null;
    if (trouble) {
        trouble.build();
        // A lamp the trouble tints burns that colour, its glass too: the
        // lamp glass within a hand of the lamp's light.
        for (let i = 0; i < lanterns.length; i++) {
            const tint = trouble.lampTint(i);
            if (tint === 1) continue;
            const l = lanterns[i];
            // a town lamp is often only a place: give it the town's lamp strength
            if (l.length < 7) l[6] = 1.45;
            l[3] = tint[0]; l[4] = tint[1]; l[5] = tint[2];
            for (let v = 0; v < vertices.length; v += VERTEX_FLOATS) {
                // lamp glass glows 1.5 and over; a house's windows 1.35 and under
                if (vertices[v + 12] !== MAT_WINDOW || vertices[v + 13] < 1.45) continue;
                if (Math.abs(vertices[v] - l[0]) < 0.4 && Math.abs(vertices[v + 2] - l[2]) < 0.4 &&
                    Math.abs(vertices[v + 1] - l[1]) < 0.4) {
                    vertices[v + 8] = tint[0]; vertices[v + 9] = tint[1]; vertices[v + 10] = tint[2];
                }
            }
        }
    }

    // Scale grid X/Z by CELL (2.0 m per tile)
    for (const [, x, y, storeys] of grid.fires || []) fireBasket(x, y, storeys);
    for (let i = 0; i < vertices.length; i += VERTEX_FLOATS) {
        vertices[i] *= CELL;
        vertices[i + 2] *= CELL;
    }
    for (const t of torches) {
        t[0] *= CELL;
        t[2] *= CELL;
    }
    for (const l of lanterns) {
        l[0] *= CELL;
        l[2] *= CELL;
    }

    // Stamp loaded modular 3D Blender dungeon blocks in world meters
    if (blockPlan && dungeonBiome) {
        const scaleXZ = CELL / 8.4;
        const scaleY = H / 4.2;
        for (const p of blockPlan.values()) {
            const mesh = blocks.getMesh(dungeonBiome, p.block.slug);
            if (!mesh) continue;
            const cx = (p.x + 0.5) * CELL;
            const cz = (p.y + 0.5) * CELL;
            appendBlockToMesh(mesh, vertices, indices, {
                skin,
                cx, cy: 0, cz, yaw: p.yaw,
                scaleX: scaleXZ, scaleY, scaleZ: scaleXZ,
                upgradeWater: cistern,
            });
            appendBlockLights(p.block, torches, lanterns, {
                cx, cy: 0, cz, yaw: p.yaw,
                scaleX: scaleXZ, scaleY, scaleZ: scaleXZ,
                maxPerBlock: 1,
            });
        }
    }

    // The town's people, where its streets put them (grid.places), in
    // metres, with the cloth they and the town's banners wear.
    let cloth = null, caped = 0;
    const ownPaint = [];	// who among them has a texture of their own, by its layer
    if (town || lost.length) {
        if (town) pending.town = grid;
        const placeNpc = (name, gx, gz, yaw, scale = 0.96, phase = 0, walker = undefined, dyes = 0, hair = null, wear = name, suit = null) => {
            const mesh = models.get(name);
            if (!mesh) { if (!town) models.load(name); return; }
            const wx = gx * CELL;
            const wz = gz * CELL;
            const cy = Math.cos(yaw), sy = Math.sin(yaw);
            const base = vertices.length / VERTEX_FLOATS;
            const mv = mesh.verts;
            const uvCenter = wx;
            let layer = -1;
            if (!kit && OWN_TEXTURE.has(name) && mesh.image) {
                layer = ownPaint.findIndex((p) => p.name === name);
                if (layer < 0 && ownPaint.length < FOE_LAYERS) layer = ownPaint.push({ name, image: mesh.image }) - 1;
            }
            const paintU = (u) => (layer < 0 ? u : 2 + layer + Math.min(0.9995, Math.max(0.0005, u)));
            // Blender clip playback (tag 20) when this NPC has clips.
            let clipIdx = -1;
            if (mesh.clips && anim.length < MAX_ANIM_INSTANCES) {
                clipIdx = anim.length;
                anim.push({ kind: "npc", name, mesh, wx, wz, yaw, scale, phase, walker });
            }
            for (let k = 0; k < mv.length; k += 16) {
                if (mesh.skin) {
                    const so = (k / 16) * 10;
                    skin.push(mesh.skin[so], mesh.skin[so + 1], mesh.skin[so + 2], mesh.skin[so + 3],
                        mesh.skin[so + 4], mesh.skin[so + 5], mesh.skin[so + 6], mesh.skin[so + 7],
                        paintU(mesh.skin[so + 8]), mesh.skin[so + 9]);
                } else {
                    skin.push(Math.floor(Math.round(mv[k + 14]) / 100), 0, 0, 0, 1, (mesh.wingPivotY || 0) * scale, 0, 0, 0, 0);
                }
                const lx = mv[k + 0] * scale;
                const ly = mv[k + 1] * scale;
                const lz = mv[k + 2] * scale;
                const nx = mv[k + 3], ny = mv[k + 4], nz = mv[k + 5];
                const rawTag = Math.round(mv[k + 14]);
                const boneId = Math.floor(rawTag / 100);
                const finalTag = clipIdx >= 0 ? boneId * 100 + 20
                    : rawTag;
                vertices.push(
                    wx + lx * cy + lz * sy,
                    ly,
                    wz - lx * sy + lz * cy,
                    nx * cy + nz * sy, ny, -nx * sy + nz * cy,
                    uvCenter, clipIdx >= 0 ? clipIdx : phase,
                    mv[k + 8], mv[k + 9], mv[k + 10], mv[k + 11],
                    mv[k + 12], mv[k + 13],
                    finalTag,
                    mv[k + 15]
                );
            }
            const mi = mesh.indices;
            // Hair in another colour than its texture has it (hair), or what a
            // hero wears under their armour (suit): its triangles take corners of their own, which name no place on the
            // texture and so are painted by the colour they carry.
            const dyed = new Map();
            const isDyed = (v) => !!(hair && isHair(mv, v * 16) || suit && isSuit(mv, v * 16));
            const dyedCorner = (v, to) => {
                if (dyed.has(v)) return dyed.get(v);
                const from = (base + v) * VERTEX_FLOATS, so = (base + v) * 10, at = vertices.length / VERTEX_FLOATS;
                const lit = isHair(mv, v * 16) ? mv[v * 16 + 8] / 0.077 : isSuit(mv, v * 16) ? mv[v * 16 + 10] / 0.6 : 1;
                for (let n = 0; n < VERTEX_FLOATS; n++) vertices.push(n >= 8 && n < 11 ? to[n - 8] * lit : vertices[from + n]);
                for (let n = 0; n < 10; n++) skin.push(n < 8 ? skin[so + n] : 0);
                dyed.set(v, at);
                return at;
            };
            for (let k = 0; k < mi.length; k += 3) {
                const t = [mi[k], mi[k + 1], mi[k + 2]];
                const own = (hair || suit) && t.filter(isDyed).length > 1;
                const to = own && (hair && t.some((v) => isHair(mv, v * 16)) ? hair : suit);
                for (const v of t) indices.push(own ? dyedCorner(v, to) : base + v);
            }
            // Their clothes, on the same bones; what falls is cloth for as many
            // as the solver has room for, those who stand still first.
            const look = townLook(wear, dyes), gearName = "gear_" + name.replace("party_", "");
            const gear = clipIdx >= 0 && look.size ? models.get(gearName) : null;
            if (look.size && !gear) models.load(gearName);
            if (!gear) return;
            const cape = town && env.cloth && caped < MAX_WEARERS ? capeOf(gear, look, wx, wz, scale, yaw) : null;
            if (cape) { anim[clipIdx].cape = cape; look.delete(cape.part); caped++; }
            const gv = gear.verts, gi = gear.indices, put = new Map();
            const place = (v) => {
                if (put.has(v)) return put.get(v);
                const k = v * 16, so = v * 10, [r, g, b] = look.get(gv[k + 6])[gv[k + 8]], lit = gv[k + 9];
                for (let n = 0; n < 10; n++) skin.push(gear.skin[so + n]);
                const at = vertices.length / VERTEX_FLOATS;
                vertices.push(
                    wx + (gv[k] * cy + gv[k + 2] * sy) * scale, gv[k + 1] * scale, wz + (gv[k + 2] * cy - gv[k] * sy) * scale,
                    gv[k + 3] * cy + gv[k + 5] * sy, gv[k + 4], gv[k + 5] * cy - gv[k + 3] * sy,
                    uvCenter, clipIdx,
                    r * lit, g * lit, b * lit, 1,
                    MAT_ORGANIC, gv[k + 13], 20, 1
                );
                put.set(v, at);
                return at;
            };
            for (let k = 0; k < gi.length; k += 3)
                if (look.has(gv[gi[k] * 16 + 6])) indices.push(place(gi[k]), place(gi[k + 1]), place(gi[k + 2]));
        };

        for (const p of lost) placeNpc(...p);
        const pl = townPlaces(grid.places);
        if (town) cloth = townCloth(pl, grid.walkers || [], at, gw, gh, CELL, placeNpc, lanterns, addBox, kit ? 0.3 : 0,
            (x, y) => { const house = houseAt(x, y); return house ? house.h : H; });
    } else {
        pending.town = null;
    }
    return finish(torches, lanterns, { anim, pending, shut, foePaint: kit ? kit.sheet : ownPaint, torchColour: dress ? dress.torchColour || null : null,
        motes: trouble ? trouble.motes || null : null, cloth });
}

// The town's houses (townHouses): every house cell of a block (a wall cell
// not in the town wall), split along the block's longer side into houses of
// one to three cells. Each house has its style (0..3, the four kinds of
// house), its height (2.7, 3.4 or 4.4 m: one, two or three storeys; a house
// with a shop's or the inn's door on it two at least), a tint of its walls,
// its shutters' colour, its roof (TOWN_ROOFS, and hipped, ridged or steep),
// and the cell its chimney stands on.
const SHUTTERS = [[0.20, 0.26, 0.32], [0.34, 0.14, 0.10], [0.18, 0.26, 0.18], [0.24, 0.17, 0.11], [0.30, 0.28, 0.20]];
export function townHouses(at, gw, gh, hb, H) {
    const isHouse = (x, y) => x > 0 && y > 0 && x < gw - 1 && y < gh - 1 && at(x, y) === '#';
    const owner = new Int32Array(gw * gh).fill(-1);
    const list = [];
    for (let y0 = 1; y0 < gh - 1; y0++)
        for (let x0 = 1; x0 < gw - 1; x0++) {
            if (!isHouse(x0, y0) || owner[y0 * gw + x0] >= 0) continue;
            // the block
            const cells = [];
            const seen = new Set([y0 * gw + x0]);
            const st = [[x0, y0]];
            while (st.length) {
                const [x, y] = st.pop();
                cells.push([x, y]);
                for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
                    const k = (y + dy) * gw + x + dx;
                    if (isHouse(x + dx, y + dy) && !seen.has(k)) { seen.add(k); st.push([x + dx, y + dy]); }
                }
            }
            let bx0 = gw, bx1 = 0, by0 = gh, by1 = 0;
            for (const [x, y] of cells) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
            const axis = bx1 - bx0 >= by1 - by0 ? 0 : 1;
            const lo = axis === 0 ? bx0 : by0, hi = axis === 0 ? bx1 : by1;
            // cut the block's length into houses of one to three cells, mostly two
            const cutOf = new Map();
            let k = lo, n = 0;
            while (k <= hi) {
                const r = hb(x0 * 31 + n * 7, y0 * 17 + n * 3) % 8;
                const len = r < 2 ? 1 : r < 6 ? 2 : 3;
                for (let i = 0; i < len && k <= hi; i++, k++) cutOf.set(k, n);
                n++;
            }
            const base = list.length;
            for (let i = 0; i < n; i++) {
                const h1 = hb(x0 * 13 + i * 29 + 5, y0 * 7 + i * 11 + 1);
                const h2 = hb(x0 * 5 + i * 3 + 17, y0 * 23 + i * 13 + 9);
                const storeys = h1 % 10 < 2 ? 1 : h1 % 10 < 7 ? 2 : 3;
                const t = 0.92 + (h2 % 17) / 100;
                list.push({
                    id: base + i, axis,
                    style: (h1 >> 3) % 4,
                    storeys,
                    h: storeys === 1 ? 2.7 : storeys === 2 ? H : 4.4,
                    tint: [t, t * (0.97 + (h2 % 5) / 100), t * (0.95 + (h2 % 7) / 100)],
                    shutter: SHUTTERS[(h2 >> 2) % SHUTTERS.length],
                    roof: TOWN_ROOFS[(h1 + h2) % TOWN_ROOFS.length],
                    roofKind: (h2 >> 4) % 3,
                    chimney: -1,
                    cells: [],
                });
            }
            for (const [x, y] of cells) {
                const hid = base + cutOf.get(axis === 0 ? x : y);
                owner[y * gw + x] = hid;
                list[hid].cells.push([x, y]);
            }
        }
    for (const h of list) {
        if (h.cells.length === 0) continue;
        // a house with a shop's, the inn's or the gate's door on it stands two storeys at least
        for (const [x, y] of h.cells)
            for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]])
                if ("SWARIGHK".includes(at(x + dx, y + dy) || "#") && h.h < H) { h.h = H; h.storeys = 2; }
        if (hb(h.cells[0][0] * 3 + 1, h.cells[0][1] * 5 + 2) % 3 !== 0) {
            const [cx, cy] = h.cells[hb(h.cells[0][0], h.cells[0][1] + 7) % h.cells.length];
            h.chimney = cy * gw + cx;
        }
    }
    return {
        list,
        at: (x, y) => (x >= 0 && y >= 0 && x < gw && y < gh && owner[y * gw + x] >= 0 ? list[owner[y * gw + x]] : null),
    };
}

// The town's roofs, one weathered family for its four kinds of house:
// old terracotta, smoke-dark slate, brown tile, faded brick.
export const TOWN_ROOFS = [[0.40, 0.20, 0.14], [0.25, 0.22, 0.22], [0.31, 0.23, 0.18], [0.36, 0.21, 0.15]];

// The town scene's places ([name, x, y, x2, y2] each, from the game's
// towngen) by name: one place as [x, y, x2, y2], or a list for names that
// recur (the gate's two guards).
export function townPlaces(list) {
    const out = { npcs: [] };
    if (!Array.isArray(list)) return out;
    for (const p of list) {
        if (!Array.isArray(p) || p.length < 5 || typeof p[0] !== "string") continue;
        const [name, x, y, x2, y2] = p;
        if (![x, y, x2, y2].every(Number.isFinite)) continue;
        if (name.startsWith("npc:")) out.npcs.push({ who: name.slice(4), x, y });
        else out[name] = [x, y, x2, y2];
    }
    return out;
}

// Those who walk about the town, from the scene's places: "walk:2:4:n" is the
// one numbered 2, who looks like WALKERS[4], in the cell x, y. They are told
// apart from the rest, for they move and the town does not. Returns [places
// without them, them].
export function townWalkers(list) {
    const rest = [], walkers = [];
    for (const p of Array.isArray(list) ? list : []) {
        const m = Array.isArray(p) && /^walk:(\d+):(\d+):(\w)/.exec(p[0]);
        if (!m) rest.push(p);
        else if (WALKERS[+m[2]] && Number.isFinite(p[1]) && Number.isFinite(p[2]))
            walkers.push({ n: +m[1], look: +m[2], way: m[3], x: p[1], y: p[2] });
    }
    return [rest, walkers];
}

// Who walks about, but not where: a step of theirs builds nothing again.
// What is on a wall (shade) is built where it is, so its going elsewhere does.
export const walkersKey = (walkers, places) => (walkers || []).map((w) => w.n + ":" + w.look).join() +
    (places || []).filter((p) => String(p[0]).startsWith("shade:")).map((p) => "|" + p.slice(0, 3)).join("");

// What is on a banner (shaders.js emblem): the town's sealed gate, the smiths'
// hammer, the healers' sprig, and the warding eye that hangs where one fights.
export const EMBLEM = { gate: 1, smiths: 2, healers: 3, eye: 4 };

const NPC_LOOK = {
    "town-gate": { model: "npc_guard", scale: 1.02 },
    "town": { model: "npc_keeper", scale: 1.0 },
    "town-shop": { model: "npc_merchant", scale: 0.96 },
    "town-inn": { model: "npc_townsfolk", scale: 0.94 },
};
// Those who live in the vault (dungeon_crawler npcs.tab), as their portraits
// have them: the old warden of the stair, the child of the cistern, the pilgrim
// with ash on a shorn head, and the stranger in the brown coat.
export const VAULT_LOOK = {
    "stair-warden": { model: "npc_keeper", scale: 0.98 },
    "cistern-girl": { model: "npc_townsfolk_c", scale: 0.72, dyes: 1, hair: [0.018, 0.045, 0.055] },
    "ash-pilgrim": { model: "party_warden", scale: 0.96, hair: [0.40, 0.38, 0.36], suit: [0.16, 0.15, 0.14], wear: "ash-pilgrim" },
    "road-stranger": { model: "party_warden", scale: 0.97, suit: [0.10, 0.14, 0.09], wear: "road-stranger" },
};
// How those who walk about look, by trade (dungeon_crawler lore.b), and in
// which of their dyes (gear.js townLook): the lamplighter, the water carrier,
// the watch, the mason, the shroud maker, the clerk, whose hair is white.
const WALKERS = [["npc_townsfolk_b", 0], ["npc_townsfolk_c", 0], ["npc_guard", 0], ["npc_townsfolk_b", 2], ["npc_townsfolk", 1], ["npc_townsfolk_c", 2, [0.74, 0.74, 0.78]],
    // and those met lost below (nouns.tab): Ivo the mapmaker
    ["noun_ivo", 0]];

// Whether a corner of a townsperson's model, at k in v, is of their dark brown
// hair: by its colour, on the head.
function isHair(v, k) {
    return v[k + 1] > 1.27 && v[k + 8] > 0.03 && v[k + 8] < 0.12 && v[k + 8] > v[k + 9] * 2;
}

// And of the blue a hero wears under everything.
function isSuit(v, k) {
    return v[k + 10] > 0.12 && v[k + 10] > v[k + 8] * 2 && v[k + 10] > v[k + 9] * 1.4;
}

// Stand the town's people, those who walk about where they are now, and hang
// its banners: the gate's either side of it on the town wall, the guilds'
// on the houses about the square. Returns the cloth (banners and capes,
// in metres) and the gate's hero banner. proud is how far the houses' fronts
// stand out from their walls, and heightAt how high the house of a cell is.
function townCloth(pl, walkers, at, gw, gh, CELL, placeNpc, lanterns, addBox, proud = 0, heightAt = () => 3.4) {
    const open = (x, y) => { if (pl.npcs.some((n) => n.x === x && n.y === y)) return false; const c = at(x, y); return c !== undefined && c !== '#' && c !== '~' && c !== 'D' && c !== 'O'; };
    const pieces = [];
    let seedN = 0;
    // whoever stands by a door faces out of it, the rest face down the town
    const facing = (x, y) => {
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
            const c = at(x + dx, y + dy);
            if ("SWARI".includes(c || "#")) return Math.atan2(-dx, -dy);
        }
        return 0;
    };
    for (const n of pl.npcs) {
        const look = NPC_LOOK[n.who];
        if (!look) continue;
        const yaw = facing(n.x, n.y);
        const px = n.x + 0.5, pz = n.y + 0.5;
        placeNpc(look.model, px, pz, yaw, look.scale, (seedN * 1.7) % 5);
        if (n.who === "town") lanterns.push([px * CELL + 0.3, 1.85, pz * CELL + 0.15]);
        seedN++;
    }
    for (const w of walkers) {
        const [who, dyes, hair] = WALKERS[w.look];
        placeNpc(who, w.x + 0.5, w.y + 0.5, 0, 0.95, w.n * 1.3, w.n, dyes, hair);
    }
    // banners on wall faces, on iron rods: n is the face's outward normal
    const ironRod = [0.22, 0.23, 0.26];
    const banner = (fx, fz, nx, nz, y, w, h, color, emblem) => {
        const px = fx + nx * 0.34, pz = fz + nz * 0.34;
        const along = nx === 0 ? [1, 0] : [0, 1];
        addBox(px, y, pz, along[0] ? w * 1.12 : 0.07, 0.06, along[1] ? w * 1.12 : 0.07, ironRod, MAT_IRON, 0, 0.9, 0.2);
        for (const s of [-1, 1])
            addBox(fx + nx * 0.17 + along[0] * s * w * 0.39, y, fz + nz * 0.17 + along[1] * s * w * 0.39,
                nx ? 0.36 : 0.06, 0.06, nz ? 0.36 : 0.06, ironRod, MAT_IRON, 0, 0.9, 0.2);
        const plane = nx ? nx * (fx + nx * 0.28) : nz * (fz + nz * 0.28);
        pieces.push({ x: px, y, z: pz, w, h, yaw: nx ? Math.PI * 0.5 : 0.0, color, cols: 5, rows: 7,
            mass: 0.14, matId: MAT_CLOTH, seed: emblem + (0.1 + seedN++ * 0.1) % 1, wall: [nx, nz, plane] });
    };
    let hero = null;
    if (pl.gate) {
        const [gx] = pl.gate;
        for (const bx of [gx - 1, gx + 1])
            if (at(bx, 0) === '#' && open(bx, 1)) banner((bx + 0.5) * CELL, 1.0 * CELL, 0, 1, 3.05, 0.78, 1.55, [0.68, 0.16, 0.14], EMBLEM.gate);
        hero = { x: (gx + 0.5) * CELL, y: 3.25, z: 1.0 * CELL + 0.36, w: 1.50, h: 2.30, yaw: 0.0, color: [0.68, 0.16, 0.14],
            cols: 11, rows: 15, mass: 0.14, matId: MAT_CLOTH, seed: EMBLEM.gate + 0.9, wall: [0, 1, 1.0 * CELL + 0.28] };
    }
    if (pl.square) {
        // the guilds' banners: the two house fronts on the square farthest apart
        const [x0, y0, x1, y1] = pl.square;
        const faces = [];
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++)
                for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
                    const wx = x + dx, wy = y + dy;
                    if (at(wx, wy) !== '#' || wx <= 0 || wy <= 0 || wx >= gw - 1 || wy >= gh - 1) continue;
                    // not by a shop's door, where it would blow about the party's heads
                    if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => "SWARIK".includes(at(x + i, y + j) || "#"))) continue;
                    faces.push({ x, y, dx, dy });
                }
        let best = null, bd = -1;
        for (let i = 0; i < faces.length; i++)
            for (let j = i + 1; j < faces.length; j++) {
                const d = Math.abs(faces[i].x - faces[j].x) + Math.abs(faces[i].y - faces[j].y);
                if (d > bd) { bd = d; best = [faces[i], faces[j]]; }
            }
        for (const [i, f] of (best || []).entries()) {
            // the wall face between the square's cell and the house, seen from the square
            const fx = (f.x + 0.5 + f.dx * 0.5) * CELL, fz = (f.y + 0.5 + f.dy * 0.5) * CELL;
            banner(fx - f.dx * proud, fz - f.dy * proud, -f.dx, -f.dy, Math.min(3.1, heightAt(f.x + f.dx, f.y + f.dy) - 0.5), 0.72, 1.15, i ? [0.15, 0.40, 0.30] : [0.18, 0.34, 0.64], i ? EMBLEM.healers : EMBLEM.smiths);
        }
    }
    return { pieces, hero };
}

// The standalone /webgpu-scene corridor.
function corridorMesh(env) {
    const { anim, pending, w } = begin(env);
    const { addQuad, addBox, finish } = w;
    const W = 2.0;
    const H = 3.0;
    const Z0 = 2.0;
    const Z1 = -12.0;
    const DOOR = 0.9;
    const DOOR_H = 2.2;
    const DZ = -14.0;

    const wall = [0.76, 0.72, 0.65];
    const floor = [0.52, 0.48, 0.44];
    const ceil = [0.34, 0.32, 0.32];
    const frame = [0.56, 0.50, 0.43];
    const dark = [0.14, 0.13, 0.14];

    addQuad([-W, 0, Z0], [W, 0, Z0], [W, 0, Z1], [-W, 0, Z1], [0, 1, 0], 0.45, floor, MAT_FLAGSTONE);
    addQuad([-W, H, Z0], [-W, H, Z1], [W, H, Z1], [W, H, Z0], [0, -1, 0], 0.45, ceil, MAT_STONE);
    addQuad([-W, 0, Z0], [-W, 0, Z1], [-W, H, Z1], [-W, H, Z0], [1, 0, 0], 0.45, wall, MAT_STONE);
    addQuad([W, 0, Z0], [W, H, Z0], [W, H, Z1], [W, 0, Z1], [-1, 0, 0], 0.45, wall, MAT_STONE);

    addQuad([-W, 0, Z1], [-DOOR, 0, Z1], [-DOOR, H, Z1], [-W, H, Z1], [0, 0, 1], 0.45, wall, MAT_STONE);
    addQuad([DOOR, 0, Z1], [W, 0, Z1], [W, H, Z1], [DOOR, H, Z1], [0, 0, 1], 0.45, wall, MAT_STONE);
    addQuad([-DOOR, DOOR_H, Z1], [DOOR, DOOR_H, Z1], [DOOR, H, Z1], [-DOOR, H, Z1], [0, 0, 1], 0.45, wall, MAT_STONE);

    addQuad([-DOOR, 0, Z1], [-DOOR, 0, DZ], [-DOOR, DOOR_H, DZ], [-DOOR, DOOR_H, Z1], [1, 0, 0], 0.45, wall, MAT_STONE);
    addQuad([DOOR, 0, Z1], [DOOR, DOOR_H, Z1], [DOOR, DOOR_H, DZ], [DOOR, 0, DZ], [-1, 0, 0], 0.45, wall, MAT_STONE);
    addQuad([-DOOR, 0, DZ], [-DOOR, DOOR_H, DZ], [DOOR, DOOR_H, DZ], [DOOR, 0, DZ], [0, 0, 1], 0.45, dark, MAT_STONE);
    addQuad([-DOOR, 0, Z1], [DOOR, 0, Z1], [DOOR, 0, DZ], [-DOOR, 0, DZ], [0, 1, 0], 0.45, floor, MAT_FLAGSTONE);
    addQuad([-DOOR, DOOR_H, Z1], [-DOOR, DOOR_H, DZ], [DOOR, DOOR_H, DZ], [DOOR, DOOR_H, Z1], [0, -1, 0], 0.45, ceil, MAT_STONE);

    addBox(-DOOR - 0.10, DOOR_H * 0.5, Z1 + 0.06, 0.20, DOOR_H, 0.14, frame, MAT_TRIM);
    addBox(DOOR + 0.10, DOOR_H * 0.5, Z1 + 0.06, 0.20, DOOR_H, 0.14, frame, MAT_TRIM);
    addBox(0, DOOR_H + 0.10, Z1 + 0.07, DOOR * 2 + 0.44, 0.22, 0.16, frame, MAT_TRIM);

    for (const z of [-2.4, -6.2, -10.0]) {
        addBox(-1.82, H * 0.5, z, 0.30, H, 0.36, [0.58, 0.53, 0.47], MAT_TRIM);
        addBox(1.82, H * 0.5, z, 0.30, H, 0.36, [0.58, 0.53, 0.47], MAT_TRIM);
        addBox(0, H - 0.12, z, W * 2, 0.24, 0.32, [0.46, 0.42, 0.38], MAT_TRIM);
    }

    // Animated torch flames + arcane portal in recess
    addQuad([-1.90, 2.02, -4.22], [-1.90, 2.02, -3.78],
        [-1.90, 2.58, -3.78], [-1.90, 2.58, -4.22], [1, 0, 0], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.2, 1.0, 0.1, true);
    addQuad([1.90, 2.02, -8.22], [1.90, 2.58, -8.22],
        [1.90, 2.58, -7.78], [1.90, 2.02, -7.78], [-1, 0, 0], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.2, 1.0, 0.7, true);
    addQuad([-0.42, 0.75, -13.85], [0.42, 0.75, -13.85],
        [0.42, 1.95, -13.85], [-0.42, 1.95, -13.85], [0, 0, 1], 1, [0.4, 0.7, 1.0], MAT_PORTAL, 1.8, 1.0, 0.4, true);

    return finish([[-1.8, 2.3, -4.0], [1.8, 2.3, -8.0]], [], { anim, pending });
}
