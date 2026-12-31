import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";

import {
    MAT_IDS,
    PROCEDURAL_MATERIALS_WGSL,
    triplanarWeights,
    fresnelSchlick,
    waterlineWetness,
} from "../OnlineResume/wwwroot/webgpu/procedural-materials.js";

import {
    SOCKET_N,
    SOCKET_E,
    SOCKET_S,
    SOCKET_W,
    socketsToMask,
    rotateMask,
    parseBlocksTab,
    matchBlock,
    parseVmsh,
    biomeFromKind,
    computeCellMask,
    planDungeonBlocks,
    pickBattleBlock,
    appendBlockToMesh,
    appendBlockLights,
} from "../OnlineResume/wwwroot/webgpu/dungeon-blocks.js";

import { triggerSpellCloth, FxBurstSystem } from "../OnlineResume/wwwroot/webgpu/spell-vfx.js";
import { fightSongs } from "../OnlineResume/wwwroot/webgpu/burden-songs.js";
import { createNesBgm, scaleTone, FM_PATCHES, TRACKS, planMoodLayers, planBattleSong, BATTLE_SONGS, CHIP_SONGS } from "../OnlineResume/wwwroot/webgpu/nes-bgm.js";
import { Ym2612 } from "../OnlineResume/wwwroot/webgpu/md-chip.js";
import { MdDriver, BANDS } from "../OnlineResume/wwwroot/webgpu/md-driver.js";
import { townWalkers as townWalkersOf, walkersKey, meshBuilder, rankOf, strikeSpots, foeMarks, FALL_START, FALL_SECONDS } from "../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12";
import { VERTEX_FLOATS } from "../OnlineResume/wwwroot/webgpu/mesh-writer.js?v=4";
import {
    hallLevels,
    levelMaps, ladderSide, hallFires, STOREY, mechProgress, boneMatrix, trackMechanisms, ladderEnds, climbCamera, layoutKey,
    CLIMB_SECONDS, LEVER_SECONDS, rotatePoint,
    stepAside, ASIDE_ROOM, ASIDE_REACH,
} from "../OnlineResume/wwwroot/webgpu/mechanisms.js?v=4";

import { PROFILES, PROFILE_ORDER, pickProfile, createGovernor, nextLower, simplifyIndices } from "../OnlineResume/wwwroot/webgpu/profiles.js?v=2";

// The renderer: webgpu3d.js and the modules it is built from. Source checks
// read them all, wherever in them the code they look for sits.
const RENDERER_FILES = ["webgpu3d.js", "scene-mesh.js", "mesh-writer.js", "ez-tree.js",
    "models.js", "shaders.js", "retro-sfx.js", "gpu-math.js", "mechanisms.js", "burdens.js", "omens.js", "town-trouble.js"];
function rendererSource() {
    return RENDERER_FILES.map((f) => fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu", f), "utf8")).join("\n");
}

const BLOCKS_DIR = path.resolve(
    import.meta.dirname,
    "../OnlineResume/wwwroot/webgpu/models/blocks"
);

test("procedural-materials: WGSL library exposes triplanar, bump/normal, POM, water, and waterline", () => {
    assert.equal(MAT_IDS.WATER, 17);
    assert.equal(MAT_IDS.LEAF_CARD, 16);
    assert.match(PROCEDURAL_MATERIALS_WGSL, /fn pmTriplanarWeights/);
    assert.match(PROCEDURAL_MATERIALS_WGSL, /fn pmPerturbNormal/);
    assert.match(PROCEDURAL_MATERIALS_WGSL, /fn pmPomOffset/);
    assert.match(PROCEDURAL_MATERIALS_WGSL, /fn pmEvalWater/);
    assert.match(PROCEDURAL_MATERIALS_WGSL, /fn pmWaterlineWetness/);

    // Balanced braces sanity check
    const opens = (PROCEDURAL_MATERIALS_WGSL.match(/\{/g) || []).length;
    const closes = (PROCEDURAL_MATERIALS_WGSL.match(/\}/g) || []).length;
    assert.equal(opens, closes, "WGSL braces must be balanced");
});

test("procedural-materials: triplanarWeights normalize to 1 and favor dominant axis", () => {
    const [wx, wy, wz] = triplanarWeights(0.0, 1.0, 0.0);
    assert.ok(Math.abs(wx + wy + wz - 1.0) < 1e-6);
    assert.ok(wy > 0.99);

    const [dx, dy, dz] = triplanarWeights(0.577, 0.577, 0.577);
    assert.ok(Math.abs(dx + dy + dz - 1.0) < 1e-6);
    assert.ok(Math.abs(dx - dy) < 1e-6 && Math.abs(dy - dz) < 1e-6);
});

test("procedural-materials: Fresnel & cistern waterline wetness bounds", () => {
    assert.ok(Math.abs(fresnelSchlick(1.0) - 0.04) < 1e-6);
    assert.ok(Math.abs(fresnelSchlick(0.0) - 1.0) < 1e-6);
    assert.equal(waterlineWetness(0.0, false), 0);
    assert.equal(waterlineWetness(-0.1, true), 1);
    assert.equal(waterlineWetness(0.5, true), 0);
    const mid = waterlineWetness(0.15, true);
    assert.ok(mid > 0.4 && mid < 0.6);
});

test("dungeon-blocks: socket rotation is 4-fold cyclic", () => {
    assert.equal(rotateMask(SOCKET_N, 1), SOCKET_E);
    assert.equal(rotateMask(SOCKET_N, 2), SOCKET_S);
    assert.equal(rotateMask(SOCKET_N, 3), SOCKET_W);
    assert.equal(rotateMask(SOCKET_N | SOCKET_E, 1), SOCKET_E | SOCKET_S);
    assert.equal(rotateMask(socketsToMask("NSW"), 4), socketsToMask("NSW"));
});

test("dungeon-blocks: parseBlocksTab + matchBlock covers all 15 non-empty N/S/E/W topologies across all 3 biomes", () => {
    for (const subdir of ["", "cistern", "ash-vault"]) {
        const dir = subdir ? path.join(BLOCKS_DIR, subdir) : BLOCKS_DIR;
        const tabPath = path.join(dir, "blocks.tab");
        const blocks = parseBlocksTab(fs.readFileSync(tabPath, "utf8"));
        assert.equal(blocks.length, 16, `expected 16 blocks in ${subdir || "upper-stair"}, got ${blocks.length}`);

        for (let mask = 1; mask <= 15; mask++) {
            const hit = matchBlock(blocks, mask, mask * 17);
            assert.ok(hit, `expected exact match for mask ${mask} in ${subdir || "upper-stair"}`);
            assert.equal(rotateMask(hit.block.socketMask, hit.rotation), mask);
        }
    }
});

test("dungeon-blocks: built arches match declared sockets on every block", () => {
    // Cast nine rays inward through each side's arch rectangle from
    // outside the boundary.  A declared socket must be open in the
    // built geometry (at most trim and door hardware in the way);
    // an undeclared side must be walled.  A block that declares an
    // opening its geometry blocks reads in game as a clear passage
    // the party cannot use, or a wall where the map says open.
    const hitTri = (V, I, k, ox, oy, oz, dx, dy, dz) => {
        const a = I[k] * 16, b = I[k + 1] * 16, c = I[k + 2] * 16;
        const ax = V[a], ay = V[a + 1], az = V[a + 2];
        const e1x = V[b] - ax, e1y = V[b + 1] - ay, e1z = V[b + 2] - az;
        const e2x = V[c] - ax, e2y = V[c + 1] - ay, e2z = V[c + 2] - az;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) return -1;
        const inv = 1 / det;
        const tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < -1e-9 || u > 1 + 1e-9) return -1;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        return t > 1e-6 ? t : -1;
    };
    const blockedCount = (mesh, side) => {
        const V = mesh.verts, I = mesh.indices;
        let blocked = 0;
        for (const off of [-0.7, 0, 0.7]) {
            for (const y of [0.7, 1.5, 2.3]) {
                let o, d;
                if (side === "N") { o = [off, y, -5.2]; d = [0, 0, 1]; }
                else if (side === "S") { o = [off, y, 5.2]; d = [0, 0, -1]; }
                else if (side === "E") { o = [5.2, y, off]; d = [-1, 0, 0]; }
                else { o = [-5.2, y, off]; d = [1, 0, 0]; }
                let best = Infinity;
                for (let k = 0; k < I.length; k += 3) {
                    const t = hitTri(V, I, k, o[0], o[1], o[2], d[0], d[1], d[2]);
                    if (t > 0 && t < best) best = t;
                }
                if (best < 2.2) blocked++;
            }
        }
        return blocked;
    };
    for (const subdir of ["", "cistern", "ash-vault"]) {
        const dir = subdir ? path.join(BLOCKS_DIR, subdir) : BLOCKS_DIR;
        const blocks = parseBlocksTab(fs.readFileSync(path.join(dir, "blocks.tab"), "utf8"));
        for (const b of blocks) {
            const raw = fs.readFileSync(path.join(dir, `${b.slug}.bin`));
            const mesh = parseVmsh(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
            for (const side of ["N", "E", "S", "W"]) {
                const blocked = blockedCount(mesh, side);
                if (b.sockets.includes(side)) {
                    assert.ok(blocked <= 2,
                        `${subdir || "upper-stair"}/${b.slug}: declared ${side} arch is blocked in geometry (${blocked}/9 rays)`);
                } else {
                    assert.ok(blocked >= 7,
                        `${subdir || "upper-stair"}/${b.slug}: undeclared ${side} side is open in geometry (${blocked}/9 rays blocked)`);
                }
            }
        }
    }
});

test("dungeon-blocks: parseVmsh validates all 48 exported .bin blocks on disk", () => {
    let totalBlocks = 0;
    for (const subdir of ["", "cistern", "ash-vault"]) {
        const dir = subdir ? path.join(BLOCKS_DIR, subdir) : BLOCKS_DIR;
        const tabPath = path.join(dir, "blocks.tab");
        const blocks = parseBlocksTab(fs.readFileSync(tabPath, "utf8"));
        for (const block of blocks) {
            const binPath = path.join(dir, `${block.slug}.bin`);
            const raw = fs.readFileSync(binPath);
            const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
            const parsed = parseVmsh(ab);
            assert.equal(parsed.version, 1);
            assert.ok(parsed.vcount > 0);
            assert.equal(parsed.icount % 3, 0);
            assert.equal(parsed.icount / 3, block.tris, `${subdir}/${block.slug} tri count matches blocks.tab`);
            totalBlocks++;
        }
    }
    assert.equal(totalBlocks, 48, "expected 48 validated blocks across 3 biomes");
});

test("spell-vfx: triggerSpellCloth uses distinct non-banner NeDO shapes per spell type", () => {
    const shapesSeen = new Set();
    for (const ftype of [1, 2, 3, 4, 8]) {
        let captured = null;
        const mockNedo = { setClothPieces(pieces) { captured = pieces; } };
        const cfg = triggerSpellCloth(mockNedo, ftype, 0.0, 10.0);
        assert.ok(cfg && cfg.expireAt > 10.0, `ftype ${ftype} returned valid config`);
        assert.ok(Array.isArray(captured) && captured.length > 0, `ftype ${ftype} spawned cloth`);
        for (const pc of captured) {
            assert.notEqual(pc.shape, "banner", `ftype ${ftype} should not look like a vertical banner`);
            shapesSeen.add(pc.shape);
        }
    }
    for (const expected of ["vortex", "ring", "whip", "canopy"]) {
        assert.ok(shapesSeen.has(expected), `expected shape ${expected} to be used`);
    }
});

test("spell-vfx: FxBurstSystem maps spell types to pre-made effect models", () => {
    const fx = Object.create(FxBurstSystem.prototype);
    fx.bursts = [];
    fx.meshes = new Map();
    const want = new Map([
        [1, ["fx_slash", "fx_ring"]],
        [2, ["fx_burst", "fx_ring"]],
        [3, ["fx_bolt", "fx_arc"]],
        [4, ["fx_canopy"]],
        [7, ["fx_arc", "fx_arc"]],
        [8, ["fx_canopy"]],
    ]);
    for (const [ftype, meshes] of want.entries()) {
        fx.bursts = [];
        fx.spawn(ftype, 0.5, 10.0);
        assert.deepEqual(fx.bursts.map((b) => b.mesh), meshes,
            `ftype ${ftype} spawns ${meshes}`);
        for (const b of fx.bursts)
            assert.ok(b.life > 0 && b.g1 > b.g0, "burst grows and lives");
    }
    // The Hunyuan orb joins ember bursts only once it has loaded.
    fx.meshes.set("fx_orb", {});
    fx.bursts = [];
    fx.spawn(2, 0.5, 10.0);
    assert.ok(fx.bursts.some((b) => b.mesh === "fx_orb"),
        "ember burst uses the Hunyuan orb when loaded");
});

test("moves: every skill, combination and weapon is shown in a way of its own", async () => {
    const m = await import("../OnlineResume/wwwroot/webgpu/moves.js");
    const table = (name) => fs.readFileSync(path.resolve(import.meta.dirname, "../../dungeon_crawler/data", name), "utf8");
    const skills = table("abilities.tab").split(/^(?=id=)/m).filter((b) => b.startsWith("id=")).map((b) => ({
        id: b.match(/^id=(\S+)/)[1], name: b.match(/^\tname=(.*)$/m)[1], prior: b.match(/^\tprior=(\S+)/m)?.[1] }));
    const combos = [...table("combos.tab").matchAll(/^id=(\S+)/gm)].map((x) => x[1]);
    const kinds = new Set([...table("items.tab").matchAll(/^\twtype=(\S+)/gm)].map((x) => x[1]));
    assert.ok(skills.length >= 115 && combos.length >= 13 && kinds.size >= 18, "all are read from the game's data");
    const models = path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/models");
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/spell-vfx.js"), "utf8");
    // Which shapes go which way: size, speed and colour alone make nothing new.
    const ways = (id, all = m.MOVES) => all[id].slice(3).map((b) => `${b.m} ${b.p} ${b.at || "each"}`);
    const seen = new Map();
    for (const id of [...skills.map((s) => s.id).filter((id) => id !== "maul"), ...combos, ...kinds]) {
        assert.ok(m.MOVES[id], `${id} has a move`);
        for (const b of m.MOVES[id].slice(3)) {
            assert.ok(m.PATHS[b.p], `${id}: ${b.p} is a way of going`);
            assert.ok(src.includes(`"${b.m}"`) && fs.existsSync(path.join(models, `${b.m}.bin`)), `${id}: ${b.m} is there and fetched`);
        }
        const key = ways(id).sort().join("|");
        assert.ok(!seen.has(key), `${id} is shown as ${seen.get(key)} is`);
        seen.set(key, id);
    }
    for (const id of Object.keys(m.FOE_MOVES)) {
        const key = ways(id, m.FOE_MOVES).sort().join("|");
        assert.ok(!seen.has(key) || seen.get(key) === id && id !== "maul", `a monster's ${id} is shown as ${seen.get(key)} is`);
    }
    // A greater form is not the lesser one with something added.
    for (const { id, prior } of skills) {
        if (!prior) continue;
        const now = new Set(ways(id));
        assert.ok(!ways(prior).every((w) => now.has(w)), `${id} is more than ${prior} over again`);
    }
    // A monster's move is sent by the name on the page.
    for (const s of skills) assert.equal(m.moveOf(s.name, true), m.FOE_MOVES[s.id] || m.MOVES[s.id], `${s.name} is found by name`);
    // Each kind of weapon asks something else of the hero.
    const clips = [...kinds].map((k) => m.moveClip(k));
    assert.equal(new Set(clips).size, clips.length, `each weapon has its own swing: ${clips}`);
    for (const who of ["warden", "wayfarer", "arcwright", "cantor", "mender"]) {
        const has = (await loadModel(`party_${who}`)).clips;
        for (const [id, [clip]] of Object.entries(m.MOVES)) assert.ok(has[clip], `${who} can ${clip} (${id})`);
    }
});

test("moves: what flies leaves the hand and comes to each in turn", async () => {
    const m = await import("../OnlineResume/wwwroot/webgpu/moves.js");
    const from = [-1.9, 1.25, 1.35], targets = [{ x: 3, z: -1.2 }, { x: -3, z: -1.2 }, { x: 0, z: -1.1 }];
    const near = (p, x, y, z, by) => Math.hypot(p.x - x, p.y - y, p.z - z) < by;
    for (const kind of ["boomerang", "great-boomerang"]) {
        const b = m.stageMove(kind, { targets, from }, 10).find((x) => x.p === "slice");
        assert.ok(near(m.pose(b, 10), ...from, 0.05), `${kind} starts in the hand`);
        assert.ok(near(m.pose(b, 10 + m.flightOf(kind) - 0.001), ...from, 0.1), `${kind} comes home to it`);
        const when = m.reachOf(kind, 3);
        assert.ok(when[0] < when[1] && when[1] < when[2] && when[2] <= m.THROWN + 1e-9, "one after another");
        [-3, 0, 3].forEach((x, k) => assert.ok(Math.abs(m.pose(b, 10 + when[k]).x - x) < 0.05, `${kind} is on the ${k + 1}. as it is struck`));
        const all = m.stageMove(kind, { targets, from }, 10).filter((x) => x.p === "slice");
        assert.equal(all.length, 1, "there is one of it");
        // It spins flat, and goes round in one curve: no corner, and no jump.
        const [w] = all, P = [];
        assert.ok(m.pose(w, 10.3).lay > 0.9, `${kind} lies flat`);
        for (let t = 0; t <= w.life; t += 0.005) P.push(m.pose(w, 10 + t));
        for (let i = 2; i < P.length; i++) {
            const a = [P[i - 1].x - P[i - 2].x, P[i - 1].z - P[i - 2].z], c = [P[i].x - P[i - 1].x, P[i].z - P[i - 1].z];
            const la = Math.hypot(...a), lc = Math.hypot(...c);
            assert.ok(lc < 0.4, `${kind} jumps`);
            if (la > 0.03 && lc > 0.03) assert.ok((a[0] * c[0] + a[1] * c[1]) / la / lc > 0.8, `${kind} turns a corner at ${i * 5} ms`);
        }
    }
    // A strike with a bow or a boomerang in the hand is a shot or a throw: every
    // skill of the body has one of its own, done from where the hero stands.
    const own = fs.readFileSync(path.resolve(import.meta.dirname, "../../dungeon_crawler/data/abilities.tab"), "utf8").split(/^(?=id=)/m)
        .filter((b) => /^\tclass=physical$/m.test(b) && /^\towner=(Warden|Wayfarer)$/m.test(b) && !/^\tarm=/m.test(b)).map((b) => b.match(/^id=(\S+)/)[1]);
    assert.ok(own.length >= 17, `${own.length} of them`);
    for (const id of [...own, "phantom-rend", "phantom-flense", "phantom-host"]) for (const kind of ["bow", "boomerang", "great-boomerang"]) {
        const name = m.doneWith(id, kind), parts = m.moveOf(name).slice(3);
        assert.notEqual(name, id, `${id} has a way of its own with a ${kind}`);
        assert.ok(m.staysBack(m.moveClip(name)), `${id} with a ${kind} is done from afar`);
        assert.ok(!parts.some((b) => ["fx_sword", "fx_maul", "fx_axe", "fx_knives"].includes(b.m)), `${id} with a ${kind} swings nothing else`);
        if (kind === "bow") assert.equal(m.flightOf(name), 0, "a bow stays in the hand");
        else if (own.includes(id)) assert.ok(m.flightOf(name) > 0 && m.flightOf(name) <= 1.05, `${id} throws the ${kind}, and it comes back`);
        const w = m.reachOf(name, 3);
        assert.ok(w[2] <= (m.flightOf(name) ? m.THROWN : m.LONGEST) + 1e-9, `${id} with a ${kind} has them all struck in time`);
    }
    for (const kind of ["bow", "boomerang", "great-boomerang"]) {
        const seen = new Map([[m.moveOf(kind).slice(3).map((b) => `${b.m} ${b.p} ${b.at}`).sort().join("|"), "a plain attack"]]);
        for (const name of Object.keys(m.FAR).filter((n) => n.endsWith("@" + kind))) {
            const key = m.FAR[name].slice(3).map((b) => `${b.m} ${b.p} ${b.at}`).sort().join("|");
            assert.ok(!seen.has(key), `${name} is shown as ${seen.get(key)} is`);
            seen.set(key, name);
        }
    }
    assert.equal(m.doneWith("Throat cut", "bow"), "throat-cut@bow", "by the name on the page as well");
    assert.equal(m.doneWith("cleave", "axe"), "cleave", "what is swung is swung");
    assert.equal(m.doneWith("ember-lance", "bow"), "ember-lance", "and a spell is a spell");
    const arrow = m.stageMove("bow", { targets: [targets[0]], from }, 0)[0];
    assert.ok(near(m.pose(arrow, 0), ...from, 0.05) && near(m.pose(arrow, 0.14), 3, 1.3, -1.2, 0.1), "an arrow goes from the hand to the mark");
    // All of them, all the way through, are somewhere, and on the stage.
    for (const id of Object.keys(m.MOVES)) {
        const parts = m.stageMove(id, { targets, from, heroes: [-1.9, -0.6, 0.6, 1.9] }, 5);
        assert.ok(parts.length > 0 && parts.length <= 80, `${id}: ${parts.length} parts`);
        for (const b of parts) for (let k = 0; k <= 10; k++) {
            const p = m.pose(b, b.start + b.life * k / 10);
            for (const v of [p.x, p.y, p.z, p.size, p.yaw, p.roll, p.long, p.f]) assert.ok(Number.isFinite(v), `${id}: ${b.m} ${b.p}`);
            assert.ok(Math.abs(p.x) < 9 && p.y > -2.5 && p.y < 7 && p.size >= 0 && p.size < 6, `${id}: ${b.m} goes to ${p.x}, ${p.y}`);
        }
        const end = Math.max(...parts.map((b) => b.start + b.life)) - 5;
        assert.ok(end < 2.2, `${id} is over in ${end} s`);
    }
    // The knives of Knife rain are the burning ones, over every monster.
    const rain = m.stageMove("knife-rain", { targets, from }, 0).filter((b) => b.m === "fx_knives");
    assert.equal(rain.length, 3);
    assert.ok(rain.every((b) => b.tint[0] > 1.2 && b.tint[2] < 0.5) && !m.MOVE_FX["falling-embers"].some((b) => b.m === "fx_knives"));
    // What only helps the heroes is not a blow at a monster.
    for (const id of ["ash-ward", "field-dressing", "draw-out", "clean-linen", "iron-oath", "arc-screen", "hearth-wall"]) assert.ok(m.helps(id), `${id} helps`);
    for (const id of ["cleave", "knife-rain", "dirge", "bow", ""]) assert.ok(!m.helps(id), `${id} does not`);
    // What a monster took from the heroes is not shown as given back, nor its attack as a guard.
    const main = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.match(main, /if \(!foe && hurts\.some\(\(v\) => v > 0\)\)\s+hurts\.forEach\(\(v, i\) => \{\s+state\.battleOverlay\.spawnHeal/);
    assert.match(fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/shaders.js"), "utf8"), /fxt == 0 \|\| fxt == 6/);
    // Healing one hero is seen on that hero.
    assert.ok(m.stageMove("mend", { targets: [targets[2]], from, one: 1.9 }, 0).every((b) => b.x === 1.9));
});

test("spell-vfx: Blender effect model files are valid VMSH bins", () => {
    const dir = path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/models");
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/spell-vfx.js"), "utf8");
    for (const name of ["fx_ring", "fx_burst", "fx_arc", "fx_canopy",
        "fx_slash", "fx_spike", "fx_bolt", "fx_fang"]) {
        assert.ok(src.includes(`"${name}"`), `${name} is in FX_FILES`);
        const buf = fs.readFileSync(path.join(dir, `${name}.bin`));
        assert.ok(buf.length > 16, `${name} has content`);
        assert.equal(buf.toString("ascii", 0, 4), "VMSH", `${name} magic`);
        const vcount = buf.readUInt32LE(8);
        const icount = buf.readUInt32LE(12);
        assert.ok(vcount > 100 && vcount < 20000, `${name} verts ${vcount}`);
        assert.equal(icount % 3, 0, `${name} indices are triangles`);
        assert.equal(buf.length, 16 + vcount * 64 + icount * 4,
            `${name} size matches header`);
    }
});

test("flyer idle clips twist as well as flap", () => {
    const dir = path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/models");
    for (const name of ["moth", "crow"]) {
        const buf = fs.readFileSync(path.join(dir, `${name}.bin`));
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        const vc = dv.getUint32(8, true), ic = dv.getUint32(12, true);
        let off = 16 + vc * 16 * 4 + ic * 4 + vc * 10 * 4;
        const nb = dv.getUint32(off, true); off += 4;
        const nclip = dv.getUint32(off, true); off += 4;
        let idle = null;
        for (let ci = 0; ci < nclip; ci++) {
            const nl = dv.getUint8(off); off += 1;
            const cn = new TextDecoder().decode(
                new Uint8Array(buf.buffer, buf.byteOffset + off, nl)); off += nl;
            const nf = dv.getUint32(off + 4, true); off += 12;
            if (cn === "idle") idle = { off, nf };
            off += nf * nb * 7 * 4;
        }
        assert.ok(idle, `${name} has an idle clip`);
        // Wing bones 3/4: a real beat does not spin on one fixed
        // axis.  Flap plus twist makes the rotation axis itself
        // wander over the cycle; a single-axis sine cannot.
        for (const b of [3, 4]) {
            let first = null, wander = 0, amp = 0;
            for (let f = 0; f < idle.nf; f++) {
                const o = idle.off + (f * nb + b) * 7 * 4;
                const q = [dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true),
                    dv.getFloat32(o + 12, true)];
                const m = Math.hypot(...q);
                amp = Math.max(amp, m);
                if (m < 0.08) continue;
                const ax = q.map((v) => v / m);
                if (!first) first = ax;
                else {
                    // Quaternions double-cover: a and -a are the
                    // same axis, so measure against both.
                    const d = Math.min(
                        Math.hypot(ax[0] - first[0], ax[1] - first[1], ax[2] - first[2]),
                        Math.hypot(ax[0] + first[0], ax[1] + first[1], ax[2] + first[2]));
                    wander = Math.max(wander, d);
                }
            }
            assert.ok(amp > 0.15, `${name} wing bone ${b} flaps (${amp})`);
            assert.ok(wander > 0.35, `${name} wing bone ${b} twists (axis wander ${wander})`);
        }
    }
});

test("nes-bgm: scene kinds map to tracks and the track is readable", () => {
    const bgm = createNesBgm({
        ensure: () => ({ currentTime: 0, state: "running", destination: {} }),
        tone() {}, noise() {},
    });
    bgm.setTrack("victory");
    assert.equal(bgm.track(), "victory");
    bgm.setTrack("abyss");
    assert.equal(bgm.track(), "dungeon", "deep floors fall back to dungeon");
    bgm.setTrack("battle-dungeon:hit:3");
    assert.equal(bgm.track(), "battle");
    bgm.setTrack("town");
    assert.equal(bgm.track(), "town");
    bgm.setTrack("ruin");
    assert.equal(bgm.track(), "works", "the buried works has its own song");
    assert.notDeepEqual(TRACKS.works.lead, TRACKS.dungeon.lead, "not the first floor's");
    assert.ok(TRACKS.works.lead.length % 8 === 0, "whole bars");
    assert.ok(TRACKS.works.tempo < TRACKS.dungeon.tempo, "and slower than it");
});

test("town: those who can be talked to have a speech mark, in plain sight only", async () => {
    const { talkMarks, SIGHT } = await import("../OnlineResume/wwwroot/webgpu/battle-overlay.js");
    const rows = ["############", "#....#.....#", "#..........#", "############"];
    const at = (...places) => talkMarks(places, rows, 1.5, 1.5).map((m) => [m.x, m.z]);
    assert.deepEqual(at(["npc:town-gate", 4, 1, 4, 1]), [[4.5, 1.5]], "over one up the street");
    assert.deepEqual(at(["npc:town-shop", 6, 1, 6, 1]), [], "not through a house");
    assert.deepEqual(at(["well", 3, 1, 3, 1]), [], "nor over a well");
    assert.deepEqual(talkMarks([["npc:town", 10, 2, 10, 2]], rows, 1.5, 2.5), [], `nor from more than ${SIGHT} steps off`);
});

test("rooms: the shops have music of their own, and all of its band", () => {
    const bgm = createNesBgm({
        ensure: () => ({ currentTime: 0, state: "running", destination: {} }),
        tone() {}, noise() {},
    });
    bgm.setTrack("town");
    for (const [room, song] of [["smith", "smithFair"], ["smith:low", "smithLow"], ["smith:high", "smithHigh"], ["smith:lively", "smithLively"],
        ["goods", "shop"], ["goods:lively", "goodsLively"], ["relief", "reliefFair"], ["relief:low", "reliefLow"], ["camp", "camp"], ["camp:high", "campHigh"],
        ["smith:nonsense", "smithFair"], ["inn", "inn"], ["inn:low", "inn"], ["pub", "pub"], ["pub-singer", "pub"]]) {
        bgm.setTrack("shop-" + room);
        assert.equal(bgm.track(), song, `${room} plays ${song}`);
    }
    bgm.setTrack("town");
    assert.equal(bgm.track(), "town", "and the street its own again");
    const kinds = ["smith", "goods", "relief", "camp"], airs = ["low", "fair", "high", "lively"];
    const played = kinds.flatMap((k) => airs.map((a) => { bgm.setTrack(`shop-${k}:${a}`); return bgm.track(); }));
    assert.equal(new Set(played).size, 16, "each trade has a song of its own for each state of its shelves");
    for (const k of kinds) {
        const beat = (a) => { bgm.setTrack(`shop-${k}:${a}`); return TRACKS[bgm.track()].tempo; };
        assert.ok(beat("lively") > Math.max(beat("low"), beat("fair"), beat("high")), `${k}: a good haul to sell is the quickest`);
    }
    for (const song of ["inn", "pub", ...played]) {
        const t = TRACKS[song];
        assert.equal(t.lead.length % (song === "inn" || song === "pub" ? 6 : 8), 0, `${song} is whole bars`);
        assert.notEqual(t.lead[0], -1, `${song} does not open on a held note`);
        for (const other of Object.keys(TRACKS))
            if (other !== song) assert.notDeepEqual(t.lead, TRACKS[other].lead, `${song} is not ${other}`);
    }
    assert.deepEqual(planMoodLayers({ screen: "shop" }), planMoodLayers({ screen: "battle" }),
        "a keeper's band plays in full for a party of one");
});

test("rooms: a counter is a picture of its room, the keeper always in it", async () => {
    const { roomOf, cropFor, flicker, ROOMS, KEEPER_X, createRooms } = await import("../OnlineResume/wwwroot/webgpu/rooms.js");
    assert.equal(roomOf("shop-smith"), "smith");
    assert.equal(roomOf("shop-inn:rest:4"), "inn", "with a sound to be heard in it");
    assert.equal(roomOf("shop-other"), "goods", "a trade without a picture has the trader's");
    for (const k of ["town", "title", "battle-town", "", undefined]) assert.equal(roomOf(k), "", `${k} is no room`);
    for (const r of ROOMS) {
        const b = fs.readFileSync(path.resolve(import.meta.dirname, `../OnlineResume/wwwroot/webgpu/rooms/${r}.webp`));
        assert.equal(b.toString("latin1", 8, 12), "WEBP", `${r} has its picture`);
        assert.ok(b.length < 150000, `${r} is soon fetched`);
    }
    // a desktop's view, a wide phone's, and one taller than the picture
    for (const [w, h] of [[438, 240], [600, 240], [240, 240]]) {
        const c = cropFor(854, 480, w, h);
        assert.ok(Math.abs(c.sw / c.sh - w / h) < 1e-6, "nothing is stretched");
        assert.ok(c.sx >= 0 && c.sx + c.sw <= 854 + 1e-6 && c.sh <= 480 + 1e-6, "and all of it is picture");
        assert.equal(c.sy, 0, "the keeper's head is not cut off");
        assert.ok(c.sx < 854 * (KEEPER_X - 0.12) && c.sx + c.sw > 854 * (KEEPER_X + 0.12), "nor the keeper left out");
    }
    for (let t = 0; t < 20; t += 0.05) assert.ok(Math.abs(flicker(t)) <= 1.01);
    let asked = 0, fails = true;
    const warn = console.warn;
    console.warn = () => {};
    const rooms = createRooms({ open: async () => { asked++; if (fails) throw new Error("no line"); return { width: 1, height: 1 }; }, retryMs: 20 });
    await rooms.preload();
    fails = false;
    await rooms.preload();
    assert.equal(asked, ROOMS.length, "a picture that did not come is not asked for again at once");
    await new Promise((r) => setTimeout(r, 60));
    await rooms.preload();
    console.warn = warn;
    await rooms.preload();
    assert.equal(asked, 2 * ROOMS.length, "but after a while, and one that did come is not");
});

test("rooms: from one table to the next the picture sweeps over from the left", async () => {
    const { createRooms, sweepAt, SWEEP_SECONDS, SWEEP_COLUMNS } = await import("../OnlineResume/wwwroot/webgpu/rooms.js");
    assert.equal(sweepAt(0), 0);
    assert.equal(sweepAt(SWEEP_SECONDS), 1);
    const steps = new Set();
    let last = 0;
    for (let t = 0; t <= SWEEP_SECONDS; t += 0.002) { const p = sweepAt(t); assert.ok(p >= last); last = p; steps.add(p); }
    assert.ok(steps.size >= SWEEP_COLUMNS, "a column at a time");
    // what is drawn, by a canvas that writes it down
    let drawn = [];
    globalThis.OffscreenCanvas = class { getContext() { let clip = null, r = null; return {
        save() {}, restore() { clip = null; }, beginPath() {}, rect(x, y, w) { r = w; }, clip() { clip = r; },
        drawImage(im) { drawn.push([im.name, clip]); }, fillRect(x) { drawn.push(["bar", x]); } }; } };
    globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 };
    const device = { createTexture: () => ({ destroy() {} }), queue: { copyExternalImageToTexture() {} } };
    const pics = createRooms({ open: async (name) => ({ name, width: 854, height: 480 }) });
    await pics.preload();
    pics.view(device, "pub", 480, 240, 10);
    assert.deepEqual(drawn, [["pub", null]], "come in from the street, the bar is just there");
    drawn = [];
    pics.view(device, "pub-singer", 480, 240, 11);
    pics.view(device, "pub-singer", 480, 240, 11 + SWEEP_SECONDS / 2);
    const mid = drawn.slice(-3);
    assert.equal(mid[0][0], "pub", "the old picture under it");
    assert.equal(mid[1][0], "pub-singer");
    assert.ok(Math.abs(mid[1][1] - 240) <= 480 / SWEEP_COLUMNS, "the new one over the left half, half way through");
    drawn = [];
    const a = pics.view(device, "pub-singer", 480, 240, 12);
    assert.deepEqual(drawn, [["pub-singer", null]], "then the new one alone");
    assert.equal(pics.view(device, "pub-singer", 480, 240, 13), a, "and it is not drawn again");
    pics.leave();
    drawn = [];
    pics.view(device, "smith", 480, 240, 20);
    assert.deepEqual(drawn, [["smith", null]], "the next door in the street does not sweep");
    delete globalThis.OffscreenCanvas;
});

test("town: each quarter is built in its own style, under roofs that fit its houses", async () => {
    const { townHouses, townPlaces } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const { STYLES, styleOf, roofOf, EAVE } = await import("../OnlineResume/wwwroot/webgpu/town-kit.js?v=1");
    const { rows } = GENERATED_TOWN;
    const gw = rows[0].length, gh = rows.length;
    const at = (x, y) => (y >= 0 && y < gh && x >= 0 && x < gw ? rows[y][x] : undefined);
    const hb = (a, b) => (((a * 73856093) ^ (b * 19349663)) >>> 0) & 255;
    const all = townHouses(at, gw, gh, hb, 3.4).list.filter((h) => h.cells.length);
    const mx = gw >> 1, my = gh >> 1;
    const pl = townPlaces([["build:stone", mx - 2, my - 2, mx + 2, my + 2], ["build:timber", 0, 0, mx, my], ["build:cob", mx, 0, gw - 1, my],
        ["build:plank", 0, my, mx, gh - 1], ["build:brick", mx, my, gw - 1, gh - 1]]);
    const seen = new Set();
    for (const h of all) {
        const style = styleOf(pl, h, hb);
        assert.ok(STYLES[style], `a house has a style (${style})`);
        seen.add(style);
        const [x, y] = h.cells[0];
        if (style !== "elven" && x < mx - 2 && y < my - 2) assert.equal(style, "timber", "its quarter's own");
    }
    for (const s of ["stone", "timber", "cob", "plank", "brick"]) assert.ok(seen.has(s), `there is ${s} in the town`);
    assert.equal(styleOf({ npcs: [] }, all[0], hb), null, "a town whose game says nothing of its quarters keeps the old houses");
    for (const gable of [false, true])
        for (const h of all) {
            const r = roofOf(h, { pitch: 1.4, gable });
            const cells = new Set(h.cells.map(([x, y]) => `${x},${y}`));
            assert.ok(r.rise > 0.5 && r.rise <= 2.4 + 1e-9, `a roof has a slope, and is no spire (${r.rise})`);
            // from above it covers the house, all of it, once
            let area = 0;
            for (const [a, b, c, kind] of r.tris) {
                for (const p of [a, b, c]) assert.ok(p.every(Number.isFinite));
                if (kind !== "roof") continue;
                const mid = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3);
                if (!cells.has(`${Math.floor(mid[0])},${Math.floor(mid[2])}`)) {
                    assert.ok(Math.max(a[1], b[1], c[1]) <= r.rise + 1e-9);
                    continue;
                }
                area += Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / 2;
            }
            assert.ok(Math.abs(area - h.cells.length) < 1e-6, `the roof covers its house (${area} of ${h.cells.length})`);
            for (const [a, b, c] of r.tris)
                for (const p of [a, b, c])
                    assert.ok(h.cells.some(([x, y]) => p[0] >= x - EAVE - 1e-9 && p[0] <= x + 1 + EAVE + 1e-9 && p[2] >= y - EAVE - 1e-9 && p[2] <= y + 1 + EAVE + 1e-9),
                        "and hangs over it no further than its eaves");
        }
});

test("town: every front and shop front is in the kit, and a town built of it stays inside the budget", async () => {
    const { STYLES, DOOR_FRONTS, kitPart } = await import("../OnlineResume/wwwroot/webgpu/town-kit.js?v=1");
    const { KIT_PARTS } = await import("../OnlineResume/wwwroot/webgpu/town-kit-parts.js?v=1");
    const models = new URL("../OnlineResume/wwwroot/webgpu/models/", import.meta.url);
    const bin = fs.readFileSync(new URL("town_kit.bin", models));
    assert.ok(fs.statSync(new URL("town_kit.webp", models)).size > 100000, "the kit has its picture");
    const buf = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
    const [vcount, icount] = new Uint32Array(buf, 8, 2);
    const kit = { verts: new Float32Array(buf, 16, vcount * 16), indices: new Uint32Array(buf, 16 + vcount * 64, icount), vcount, icount };
    let end = 0;
    for (const [name, part] of Object.entries(KIT_PARTS)) {
        assert.equal(part.from, end, `${name} follows the part before it`);
        end = part.to;
        assert.ok(kitPart(kit, name).indices.length > 300, `${name} has its triangles`);
    }
    assert.equal(end, vcount, "the table and the mesh are of one making");
    for (const name of [...Object.values(STYLES).map((s) => s.front), ...Object.values(DOOR_FRONTS), "front_rampart"])
        assert.ok(KIT_PARTS[name], `${name} is in the kit`);
    // The boat-plank house was black, with a net on it: it is weathered wood with a porthole to each storey.
    assert.equal(KIT_PARTS.front_plank.panes.length, 2, "a porthole up and a porthole down");
    for (const [name, style] of Object.entries(STYLES))
        assert.ok(style.wall.reduce((a, b) => a + b) / 3 > 0.25, `${name}: no house's walls are black`);
    const { rows } = GENERATED_TOWN;
    const gw = rows[0].length, gh = rows.length;
    // the square and four quarters about it, as the game lays them out, in every style by turns
    const names = Object.keys(STYLES), mx = gw >> 1, my = gh >> 1;
    for (let k = 0; k < names.length; k++) {
        const of = (i) => `build:${names[(k + i) % names.length]}`;
        const grid = { kind: "town", rows, places: [[of(0), mx - 4, my - 3, mx + 4, my + 3], [of(1), 0, 0, mx, my],
            [of(2), mx, 0, gw - 1, my], [of(3), 0, my, mx, gh - 1], [of(4), mx, my, gw - 1, gh - 1]] };
        const plain = meshBuilder(grid);
        const m = meshBuilder(grid, { models: { get: (n) => (n === "town_kit" ? kit : undefined), load() {} } });
        const count = m.vertices.length / VERTEX_FLOATS;
        assert.ok(count > plain.vertices.length / VERTEX_FLOATS + 10000, `${of(0)}: the houses are built of the kit`);
        assert.ok(count < 500000, `${of(0)}: ${count} vertices`);
        assert.ok(m.indices.length < 1350000, `${of(0)}: ${m.indices.length} indices`);
        assert.ok(m.indices.every((i) => i < count), "every triangle has its corners");
    }
});

test("rooms: a shop is shown full width and the street is as it was after", () => {
    const src = rendererSource();
    const enter = src.slice(src.indexOf("function enterRoom("), src.indexOf("function renderRoom("));
    assert.ok(!enter.includes("mapKey") && !enter.includes("state.kind ="), "the floor outside is kept");
    assert.ok(enter.includes('sfx.setTrack("shop-" + room + ":" + air)'));
    assert.ok(src.includes("if (outside) sfx.setTrack(baseKind, state.burden);"), "leaving brings the street's song back");
    assert.ok(src.includes('state.shop ? "100%" : "var(--view-w)"'), "no panel stands beside a room");
});

test("burden songs: every burden has a song to walk to and one to fight to", async () => {
    const { SONGS, fieldSong, fightSongs, tune, chord } = await import("../OnlineResume/wwwroot/webgpu/burden-songs.js");
    const { BURDEN_SLUGS } = await import("../OnlineResume/wwwroot/webgpu/burdens.js");
    assert.deepEqual(tune("C4/2 -/2 | A#4"), [60, -1, 0, 0, 70]);
    assert.deepEqual(chord("Am"), { root: 45, notes: [57, 60, 64, 69] });
    assert.throws(() => tune("H4/2")); assert.throws(() => chord("Xm"));
    const places = ["dungeon", "cistern", "vault", "works", "pens"], floors = new Map();
    for (const place of places) for (const b of ["", ...BURDEN_SLUGS]) {
        const name = fieldSong(place, b);
        assert.ok(TRACKS[name], name);
        assert.ok(!floors.has(name) || floors.get(name) === place, `${name} is one floor's and no other's`);
        floors.set(name, place);
    }
    assert.equal(fieldSong("cistern", "drowned-saint"), "saintField", "a burden at home has its own song");
    assert.equal(fieldSong("cistern", "rust-choir"), "cistern", "one that is not leaves the floor its own");
    for (const n of Object.keys(SONGS).filter((n) => n.endsWith("Field"))) assert.ok(floors.has(n), `${n} is heard`);
    const leads = Object.values(TRACKS).map((t) => t.lead.join());
    assert.equal(new Set(leads).size, leads.length, "no two songs have one tune");
    for (const [name, t] of Object.entries(SONGS)) {
        assert.equal(t.lead.length % t.bar, 0, `${name} is whole bars`);
        assert.notEqual(t.lead[0], -1, `${name} does not open on a held note`);
        assert.ok(t.lead.length * 60 / t.tempo / t.div > 22, `${name} is long enough to live with`);
    }
    // Every way a fight can stand has a song of its own, wherever it is fought.
    const all = new Set();
    for (const place of [...places, "trail"]) for (const b of ["", ...BURDEN_SLUGS]) {
        const s = Object.values(fightSongs(place, b));
        assert.equal(new Set(s).size, 4, `${place} ${b}`);
        for (const n of s) { assert.ok(TRACKS[n], n); all.add(n); }
    }
    for (const n of Object.keys(TRACKS).filter((n) => /[bB]attle/.test(n))) assert.ok(all.has(n), `${n} is heard`);
    assert.equal(fightSongs("dungeon", "unlit-flock").battle, "flockBattle");
    assert.equal(fightSongs("trail", "").battle, "battleTrail");
});

test("music: one song to a floor, round and round, taken up again after a fight", async () => {
    const { SongOrder } = await import("../OnlineResume/wwwroot/webgpu/burden-songs.js");
    const o = new SongOrder(TRACKS);
    o.play("dungeon", true);
    for (let i = 0; i < 3 * TRACKS.dungeon.lead.length + 18; i++) {
        o.advance();
        assert.equal(o.song, "dungeon", "it never gives way to another");
    }
    o.play("battle");
    assert.equal(o.advance(), 0, "a fight's song is from the top");
    o.play("dungeon", true);
    assert.equal(o.advance(), 16, "and the floor's goes on from the bar it was in");
    o.play("engineBattle");
    o.advance(); o.then("battleLosing");
    let steps = 1;
    while (o.song === "engineBattle") { o.advance(); steps++; }
    assert.equal(steps, 8, "a song of seven to the bar gives way after seven");

    const sent = [];
    const bgm = createNesBgm({ ensure: () => ({ currentTime: 0, state: "suspended", destination: {} }), tone() {}, noise() {},
        open: async () => ({ post: (m) => sent.push(m) }) });
    bgm.ensureStarted();
    await new Promise((r) => setTimeout(r, 5));
    bgm.setTrack("cistern", "drowned-saint");
    assert.deepEqual([sent.at(-1).play, sent.at(-1).keep], ["saintField", true]);
    const n = sent.length;
    bgm.setTrack("cistern", "drowned-saint");
    assert.equal(sent.length, n, "a step does not start it again");
    for (const [odds, song] of [[90, "battleWinning"], [50, "saintBattle"], [30, "battleSteel"], [10, "battleLosing"]]) {
        bgm.setTrack("battle-cistern", "drowned-saint", { odds, boss: 0 });
        assert.deepEqual([sent.at(-1).play, sent.at(-1).keep], [song, false], `a fight at ${odds} opens with ${song}`);
        bgm.setTrack("cistern", "drowned-saint");
        assert.equal(sent.at(-1).play, "saintField");
    }
    bgm.setTrack("battle-cistern", "drowned-saint", { odds: 50, boss: 0 });
    const say = (odds) => bgm.setMood({ screen: "battle", party: 3, odds, boss: 0 });
    const m = sent.length;
    say(37); say(61);
    assert.ok(sent.slice(m).every((x) => !x.then), "one blow over the edge changes nothing");
    say(12);
    assert.equal(sent.at(-1).then, "battleLosing", "it turns to dread");
    say(50);
    assert.equal(sent.at(-1).then, "saintBattle", "and back");
    bgm.setTrack("pens");
    assert.equal(sent.at(-1).play, "broodField", "the pens are the brood's");
    bgm.stop();
    const src = rendererSource();
    assert.ok(src.includes("{ odds: state.odds, boss: bossIn(rows) }"), "a fight opens by its odds");
});

test("burden sounds: steps, a fight's opening and far-off sounds are each burden's own", async () => {
    const { BURDEN_SOUNDS, createFarOff, FAR_FIRST, FAR_LEAST } = await import("../OnlineResume/wwwroot/webgpu/burden-sounds.js");
    const { BURDEN_SLUGS } = await import("../OnlineResume/wwwroot/webgpu/burdens.js");
    assert.deepEqual(Object.keys(BURDEN_SOUNDS).sort(), [...BURDEN_SLUGS].sort());
    const made = new Set();
    for (const b of BURDEN_SLUGS) {
        const { step, fight, far } = BURDEN_SOUNDS[b];
        for (const [name, play, most] of [["step", step, 0.12], ["fight", fight, 0.3], ...Object.entries(far).map(([n, f]) => [n, f, 0.1])]) {
            const calls = [];
            play({
                tone: (f, t, d, w, v, at = 0) => { calls.push(["tone", f, t, d, v, at]); assert.ok(f > 0 && t > 0 && d > 0 && at >= 0 && v > 0 && v <= most, `${b} ${name}`); },
                noise: (d, c, v, at = 0) => { calls.push(["noise", d, c, v, at]); assert.ok(d > 0 && c > 0 && at >= 0 && v > 0 && v <= most, `${b} ${name}`); },
                swell: (ns, d, v, at = 0) => { calls.push(["swell", ...ns, d, v, at]); assert.ok(d > 0 && at >= 0 && v > 0 && v <= most, `${b} ${name}`); },
            }, 1);
            assert.ok(calls.length, `${b} ${name} makes a sound`);
            made.add(JSON.stringify(calls));
        }
    }
    assert.equal(made.size, BURDEN_SLUGS.length * 5, "none is another's");

    const far = createFarOff(() => 0);
    assert.equal(far(100, "rust-choir"), "", "not on the first step in");
    const first = far(100 + FAR_FIRST, "rust-choir");
    assert.ok(first);
    assert.equal(far(100 + FAR_FIRST + FAR_LEAST - 1, "rust-choir"), "", "then quiet for a while");
    assert.notEqual(far(100 + FAR_FIRST + FAR_LEAST, "rust-choir"), first, "and never the same twice running");
    for (let t = 200; t < 400; t++) assert.equal(far(t, ""), "", "nothing where nothing is sealed");
    const src = rendererSource();
    for (const call of ["sfx.step(state.kind, state.burden)", "sfx.battleStart(state.burden)", "sfx.listen(state.time,"])
        assert.ok(src.includes(call), call);
});

test("nes-bgm: a boss has its own song, and a final form", () => {
    const say = { screen: "battle", party: 4, partyAtStart: 4, foes: 1, foesAtStart: 1, hp: 90, hpMax: 100 };
    const bgm = createNesBgm({
        ensure: () => ({ currentTime: 0, state: "running", destination: {} }),
        tone() {}, noise() {},
    });
    bgm.setTrack("battle-dungeon");
    bgm.setMood({ ...say, boss: 1 });
    assert.equal(bgm.track(), "boss", "the boss's song opens the fight at once");
    bgm.setMood({ ...say, boss: 2 });
    assert.equal(bgm.battleSong(), "bossFinal", "under half its health, the final form");
    assert.equal(planBattleSong({ ...say, boss: 1 }, "bossFinal"), "bossFinal", "and it does not go back");
    assert.equal(planBattleSong({ ...say, hp: 10, boss: 1 }, "boss"), "boss", "losing to a boss keeps its song");
    assert.equal(planBattleSong({ ...say, boss: 0 }), "battle", "a common fight does not get it");
    for (const name of ["boss", "bossFinal"]) {
        const tr = TRACKS[name];
        assert.equal(tr.bend.length, tr.lead.length, `${name}: a bend for each step`);
        assert.equal(tr.lead.length % 16, 0, `${name}: whole bars`);
        tr.bend.forEach((b, i) => {
            if (b) assert.ok(tr.lead[(i + 1) % tr.lead.length] > 0, `${name}: the bend at ${i} has a note to reach`);
        });
    }
    const hymn = TRACKS.bossFinal.lead.slice(0, 128);
    const at = TRACKS.boss.lead.length - 128;
    assert.deepEqual(TRACKS.boss.lead.slice(at - 128, at), hymn, "the melody is heard once without drums");
    assert.ok(TRACKS.boss.drum.slice(at - 128, at - 16).every((d) => d === 0), "bare");
    assert.ok([0, 4, 8, 12].every((k) => TRACKS.boss.drum[at + k] === 4), "and returns with a kick on every beat");
});

test("battle: a foe's digit tells its row and whether it is a boss", () => {
    assert.deepEqual([..."012345"].map((_, i) => rankOf("012345", i)), [
        { back: false, boss: 0 }, { back: true, boss: 0 },
        { back: false, boss: 1 }, { back: true, boss: 1 },
        { back: false, boss: 2 }, { back: true, boss: 2 }]);
    assert.deepEqual(rankOf(undefined, 0), { back: false, boss: 0 });
});

test("md-chip: the YM2612 matches a reference emulator, sample for sample", () => {
    // Every voice on random settings, with the tremolo, the split third voice
    // and the sample channel, against the output of ymfm's YM2612 for the same
    // writes (its quiet-note shortcut off, its clip at the chip's nine bits).
    let seed = 20;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const y = new Ym2612(), out = [];
    const W = (p, r, v) => y.write(p, r, v);
    const run = (n) => { while (n--) { y.clock(); out.push(`${Math.trunc(y.left * 8192 / 390)} ${Math.trunc(y.right * 8192 / 390)}\n`); } };
    W(0, 0x22, 8 | rnd(8)); W(0, 0x27, 64);
    for (let p = 0; p < 2; p++) for (let r = 0x30; r < 0xb8; r++)
        if ((r & 3) !== 3 && (r < 0x90 || r >= 0xb0))
            W(p, r, (r & 0xf0) === 0x40 ? rnd(50) : (r & 0xf0) === 0x50 ? rnd(4) << 6 | 20 + rnd(12) : rnd(256));
    for (let p = 0; p < 2; p++) for (let c = 0; c < 3; c++) { W(p, 0xa4 + c, rnd(64)); W(p, 0xa0 + c, rnd(256)); }
    for (let k = 0; k < 3; k++) { W(0, 0xac + k, rnd(64)); W(0, 0xa8 + k, rnd(256)); }
    for (let k = 0; k < 60; k++) {
        W(0, 0x28, rnd(16) << 4 | [0, 1, 2, 4, 5, 6][rnd(6)]);
        if (k === 30) W(0, 0x2b, 128);
        W(0, 0x2a, rnd(256));
        run(1 + rnd(1500));
    }
    assert.equal(out.length, 49308);
    assert.equal(createHash("sha256").update(out.join("")).digest("hex"),
        "b35c291697c1c52f6f51638371c05c5ce711235e622da217664b171501c685f8");
});

test("md-driver: the songs come out of the chips, in tune and in level", () => {
    const N = 32, tuneOf = (note) => {
        // One long bass-free note; its strongest partial near the pitch asked.
        const row = (n) => [n, ...Array(N - 1).fill(-1)];
        const tr = { tempo: 60, div: 4, lead: row(note), harm: Array(N).fill(0), bass: Array(N).fill(0), drum: Array(N).fill(0) };
        const d = new MdDriver({ t: tr });
        d.play("t");
        const L = new Float32Array(48000), R = new Float32Array(48000);
        d.render(L, R, 48000);
        const want = 440 * Math.pow(2, (note - 69) / 12);
        let best = 0, at = 0;
        for (let f = want * 0.94; f < want * 1.06; f += want * 0.001) {
            let re = 0, im = 0;
            for (let i = 2000; i < 8600; i++) { re += L[i] * Math.cos(2 * Math.PI * f * i / 48000); im += L[i] * Math.sin(2 * Math.PI * f * i / 48000); }
            const m = Math.hypot(re, im);
            if (m > best) { best = m; at = f; }
        }
        return at / want;
    };
    for (const n of [50, 62, 81]) assert.ok(Math.abs(tuneOf(n) - 1) < 0.012, `note ${n} is in tune (${tuneOf(n)})`);

    const level = (name, levels) => {
        const d = new MdDriver(TRACKS);
        if (levels) d.levels = levels;
        d.play(name);
        const L = new Float32Array(48000 * 6), R = new Float32Array(48000 * 6);
        d.render(L, R, 48000);
        const tail = L.subarray(24000);
        return { peak: tail.reduce((m, x) => Math.max(m, Math.abs(x)), 0),
            rms: Math.sqrt(tail.reduce((m, x) => m + x * x, 0) / tail.length) };
    };
    assert.deepEqual(Object.keys(BANDS).sort(), Object.keys(TRACKS).sort(), "every song has a band");
    for (const name of CHIP_SONGS) {
        const l = level(name);
        assert.ok(l.peak < 0.9 && l.rms > 0.03, `${name} is heard and does not clip (${l.peak}, ${l.rms})`);
    }
    assert.ok(level("boss", { lead: 0, harm: 0, bass: 0, drum: 0 }).rms < 0.002, "no layer, no sound");

    const d = new MdDriver(TRACKS), L = new Float32Array(480), R = new Float32Array(480);
    d.play("boss");
    for (let i = 0; i < 250; i++) d.render(L, R, 48000);
    d.then("bossFinal");
    const before = d.step;
    while (d.song === "boss") { d.render(L, R, 48000); assert.ok(d.step < before + 32, "it does change"); }
    assert.ok(before % 16 !== 0 && d.step === 1, "the final form comes in on a bar line, from its first step");
});

test("nes-bgm: the songs go to the chips, or to the plain voices without them", async () => {
    const say = { screen: "battle", party: 4, partyAtStart: 4, foes: 1, foesAtStart: 1, hp: 90, hpMax: 100 };
    const settle = () => new Promise((r) => setTimeout(r, 5));
    const sent = [];
    const parts = { ensure: () => ({ currentTime: 0, state: "suspended", destination: {} }), tone() {}, noise() {} };
    const bgm = createNesBgm({ ...parts, open: async () => ({ post: (m) => sent.push(m) }) });
    bgm.ensureStarted();
    await settle();
    assert.equal(sent.at(-1).play, "title", "the title song is theirs once they have loaded");
    bgm.setMood({ screen: "field", party: 1 });
    assert.equal(sent.at(-1).levels.drum, 0, "a band that is not there is not heard");
    bgm.setTrack("battle-vault");
    assert.equal(sent.at(-1).play, "battleSteel", "and so is every other");
    bgm.setMood({ ...say, boss: 1 });
    assert.equal(sent.at(-1).play, "boss");
    bgm.setMood({ ...say, boss: 2 });
    assert.equal(sent.at(-1).then, "bossFinal", "the change waits for the bar on the chips' own clock");
    const n = sent.length;
    bgm.setMood({ ...say, boss: 2 });
    assert.equal(sent.length, n, "and is asked for once");
    bgm.toggleMute();
    assert.ok(sent.at(-1).stop, "muting stops the chips");
    bgm.toggleMute();
    assert.equal(sent.at(-1).play, "bossFinal", "and unmuting starts them");
    bgm.setTrack("victory");
    assert.ok(sent.at(-2).stop, "leaving the fight cuts its song");
    assert.equal(sent.at(-1).play, "victory");
    bgm.stop();
    assert.ok(sent.at(-1).stop, "stopping the music stops the chips");

    const warn = console.warn;
    console.warn = () => {};
    const plain = createNesBgm({ ...parts, open: async () => { throw new Error("none"); } });
    plain.ensureStarted();
    await settle();
    console.warn = warn;
    plain.setTrack("battle-vault");
    plain.setMood({ ...say, boss: 1 });
    assert.equal(plain.track(), "boss", "the song plays on without them");
    plain.stop();
});

test("nes-bgm: one line of arithmetic makes the scales", () => {
    const mode = (turn) => [0, 1, 2, 3, 4, 5, 6, 7].map((d) => scaleTone(d, turn));
    assert.deepEqual(mode(5), [0, 2, 4, 5, 7, 9, 11, 12], "major");
    assert.deepEqual(mode(3), [0, 2, 3, 5, 7, 9, 10, 12], "dorian");
    assert.deepEqual(mode(2), [0, 2, 3, 5, 7, 8, 10, 12], "minor");
    assert.deepEqual(mode(1), [0, 1, 3, 5, 7, 8, 10, 12], "phrygian");
    assert.equal(scaleTone(-1, 2), -2, "and below the root");
});

test("fm-bgm: Mega Drive FM patches drive the tracks, no NES pulse waves", () => {
    assert.ok(FM_PATCHES, "FM patch table is exported");
    for (const role of ["lead", "pluck", "harm", "bass"]) {
        assert.ok(FM_PATCHES[role], `patch for ${role}`);
        assert.ok(FM_PATCHES[role].ratios.length >= 3,
            `${role} is a multi-operator FM voice`);
    }
    assert.ok(FM_PATCHES.bass.ratios[1] === 1,
        "FM bass stacks a same-ratio modulator for the Genesis punch");
    assert.ok(FM_PATCHES.lead.detune >= 6,
        "lead patch has a detuned twin carrier for FM chorus width");
    assert.ok(FM_PATCHES.pad.detune >= FM_PATCHES.lead.detune,
        "pad patch is even wider than the lead");
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/nes-bgm.js"), "utf8");
    assert.ok(!src.includes("createPeriodicWave"), "NES duty waves are gone");
    assert.ok(src.includes("fmVoice"), "notes are played by the FM voice");
    assert.ok(src.includes("createStereoPanner"), "voices are placed in stereo");
    assert.ok(src.includes("stepDur * 3"), "lead has a dotted-eighth FM echo");
    assert.ok(src.includes("hz(nb) * 2"), "FM bass gets an octave snap");
});

test("title music: first gesture starts the hymn and the module is cache-busted", () => {
    const app = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/Components/App.razor"), "utf8");
    assert.ok(!app.includes("webgpu3d.js?v=15"),
        "the week-long browser cache must not keep serving the old renderer");
    assert.ok(app.includes("webgpu3d.js?v=94"),
        "renderer module URL carries the new cache version");
    const src = rendererSource();
    assert.ok(src.includes('window.addEventListener("pointerdown", unlock, { capture: true, passive: true })'),
        "audio unlock runs before the game consumes the click");
    assert.ok(src.includes('window.addEventListener("touchstart", unlock, { capture: true, passive: true })'),
        "touch also unlocks title music");
    assert.ok(src.includes('if (!kind || kind === "title") bgm.setTrack("title");')
        && src.includes("createRetroSfx({ screenKind: () => state.shop ? \"shop\" : state.kind })"),
        "a gesture on the title screen explicitly selects the title song");
    assert.ok(src.includes('state.kind = "title";'),
        "title scenes record the title as the current screen");
});

test("webgpu3d: specialized shop doors and the dungeon camp stall render", () => {
    const src = rendererSource();
    assert.ok(src.includes("c === 'W'"), "smithy door gets a facade");
    assert.ok(src.includes("c === 'A'"), "relief door gets a facade");
    assert.ok(src.includes("c === 'S' && !town"), "dungeon stall is not a town facade");
    assert.ok(src.includes("camp trader's stall"), "dungeon trader renders as a stall");
});

test("webgpu3d: the dungeon shrine is a shrine, not a shop front", () => {
    const src = rendererSource();
    assert.ok(src.includes("c === 'A' && !town"),
        "dungeon shrine has its own non-town branch");
    const seg = src.split("c === 'A' && !town")[1].split("else if")[0];
    assert.ok(!seg.includes("facade("),
        "dungeon shrine must not use the Tudor shop facade");
    assert.ok(!seg.includes("MAT_SIGN"),
        "dungeon shrine has no shop signboard");
    assert.ok(seg.includes("MAT_STONE"), "shrine is built of stone");
    assert.ok(seg.includes("lanterns.push"), "shrine carries its own warm light");
    assert.ok(src.includes("c === 'A')"),
        "the town relief door keeps its shop facade");
});

test("webgpu3d: wandering leaks build without an out-of-scope seed", () => {
    const src = rendererSource();
    const seg = src.split("Wandering leaks")[1].split("Cave dressing")[0];
    assert.ok(seg.includes("const seed ="),
        "the leak column defines its own seed (a bare seed throws and strands the renderer)");
    assert.ok(seg.includes("MAT_PORTAL"), "the leak column still draws");
});

test("webgpu3d: a failed floor build does not strand the battle layout", () => {
    const src = rendererSource();
    const seg = src.split("setMesh(buildMesh(gridNow()")[1].split("state.nedo")[0];
    assert.ok(seg.includes("catch"),
        "mesh build errors are caught instead of escaping the frame loop");
    assert.ok(seg.includes('state.mapKey = ""'),
        "a failed build clears the map key so the next scene retries");
});

test("webgpu3d: indoor battle stages are closed rooms with light over the enemy line", () => {
    const src = rendererSource();
    const seg = src.split("Phantasy Star II framing")[1].split("Place each living")[0];
    assert.ok(seg.includes("closed ceiling"),
        "indoor battles get a ceiling, not a void over the back wall");
    assert.ok(seg.includes("-4.4"),
        "lanterns hang over the enemy line, inside light range of the camera");
    assert.ok(seg.includes("MAT_FLAME"),
        "wall torches are drawn fixtures, not bare light positions");
});

test("profiles: thinning a model does not join what glows to what does not", () => {
    const v = (x, y, glow) => [x, y, 0, 0, 0, 1, 0, 0, 1, 1, 1, 1, 15, glow, 0, 0];
    const verts = [v(0, 0.99, 3), v(0.3, 0.99, 3), v(0, 0.8, 3), v(0.001, 0.991, 0), v(0.5, 0, 0), v(-0.5, 0, 0)].flat();
    const out = simplifyIndices({ verts, indices: [0, 1, 2, 3, 4, 5, 2, 3, 4], skin: null, height: 1 }, 10);
    const hem = [];
    for (let k = 0; k < out.length; k += 3) if (out[k + 1] === 4 && out[k + 2] === 5) hem.push(out[k]);
    assert.deepEqual(hem, [3], "the dark triangle keeps its dark corner");
});

test("battle stage: every monster has a column of its own, large and clear of the party", async () => {
    const m = await import("../OnlineResume/wwwroot/webgpu/models.js");
    const box = (w, h) => ({ height: h, verts: [-w / 2, ...Array(15).fill(0), w / 2, ...Array(15).fill(0)] });
    for (let n = 1; n <= 5; n++) {
        const column = m.STAGE_WIDTH / Math.max(2, n);
        for (let i = 0; i < n; i++) {
            const at = m.stageSpot(i, n);
            assert.ok(Math.abs(at.x) + column / 2 <= m.STAGE_WIDTH / 2 + 1e-9, "a column keeps to the stage");
            for (const mesh of [box(0.4, 0.9), box(5, 1)]) {
                const s = m.stageScale("rat", mesh, n);
                assert.ok(mesh.width * s <= column, "a monster keeps to its column");
            }
        }
    }
    assert.ok(0.9 * m.stageScale("rat", box(0.4, 0.9), 3) >= 1.5, "a rat is as tall as a hero");
    // over the party's heads: a head's line of sight is below a monster's feet
    const eye = { y: 3.1, z: 6.0 }, drop = (y, z) => (y - eye.y) / (eye.z - z);
    assert.ok(drop(1.75, m.PARTY_Z) <= drop(0, m.stageSpot(0, 1).z) + 0.02, "the party does not hide the monsters");
    const front = m.stageSpot(0, 3), back = m.stageSpot(0, 3, true);
    assert.ok(back.z < front.z - 2, "the back row stands behind the front");
    assert.ok(Math.abs(back.x / (7.5 - back.z) - front.x / (7.5 - front.z)) < 0.02, "and in the same column of the picture");
    assert.ok(m.stageShade("pilgrim", "battle-cistern:1") < 0.5, "the pilgrim keeps to the dark of the cistern");
    assert.equal(m.stageShade("pilgrim", "battle-vault"), 1, "and is lit elsewhere");
    assert.equal(m.stageShade("eel", "battle-cistern"), 1, "as its companions are");
    assert.equal(m.stageStep(0, 0.75), 0);
    assert.equal(m.stageStep(0.3, 0.75), 1, "who acts stands forward of the line");
    assert.equal(m.stageStep(0.75, 0.75), 0, "and is back in it after");
});

test("webgpu3d: cloth hangs still underground and steps cheap", () => {
    const src = rendererSource();
    const seg = src.split("NeDO (113K-param")[1].split("Directional shadow map")[0];
    assert.ok(seg.includes("[0, 0, 0]"),
        "no wind indoors: only spell blasts move dungeon cloth");
    assert.ok(seg.includes("(state.nedoTick & 1) === 0"),
        "still indoor cloth steps at half rate, not every frame");
});

test("webgpu3d: cloth has a smooth play tier and a full-solver intro showcase", () => {
    const src = rendererSource();
    const townSeg = src.split("state.clothPlayPieces = state.stagePieces = townPieces")[1] || "";
    assert.ok(townSeg.includes("showcaseUntil"),
        "entering town from the title opens a timed cloth showcase");
    assert.ok(townSeg.includes("cols: 11, rows: 15"),
        "the showcase adds one high-resolution hero banner at the gate");
    const stepSeg = src.split("NeDO (113K-param")[1].split("Directional shadow map")[0];
    assert.ok(stepSeg.includes("showcase ? 5"),
        "the showcase runs the full solver at five iterations");
    assert.ok(stepSeg.includes("(showcase || isOutdoor || fxBlast > 0) ? true"),
        "outdoor play and blasts step cloth every frame");
});

test("fm-bgm: field layers grow with the party, Phantasy Star III style", () => {
    const solo = planMoodLayers({ screen: "field", party: 1 });
    assert.ok(solo.lead > 0 && solo.bass === 0 && solo.harm === 0 && solo.drum === 0,
        "a lone walker hears the lead alone");
    const duo = planMoodLayers({ screen: "field", party: 2 });
    assert.ok(duo.bass > 0 && duo.harm === 0, "the second member adds the bass");
    const trio = planMoodLayers({ screen: "field", party: 3 });
    assert.ok(trio.harm > 0 && trio.drum === 0, "the third adds harmony");
    const full = planMoodLayers({ screen: "field", party: 4 });
    assert.ok(full.drum > 0, "a full party marches with drums");
    const unknown = planMoodLayers({ screen: "field", party: 0 });
    assert.ok(unknown.bass > 0 && unknown.drum > 0,
        "with no party known (the title), the song plays whole");
});

test("fm-bgm: the battle song changes as the fight turns, Phantasy Star III style", () => {
    const fight = (odds, current) => planBattleSong({ screen: "battle", odds }, current);
    assert.equal(fight(50), "battle", "an even fight plays the place's song");
    assert.equal(fight(80), "battleWinning", "one the party is far too strong for cheers from the start");
    assert.equal(fight(30), "battleHard", "one against the odds is harder");
    assert.equal(fight(12), "battleLosing", "and one all but lost is dread");
    // A song holds until the odds move past its edge by a margin.
    assert.equal(fight(27, "battleLosing"), "battleLosing", "a little healing keeps the dread");
    assert.equal(fight(50, "battleLosing"), "battle", "real recovery ends it");
    assert.equal(fight(54, "battleWinning"), "battleWinning", "a blow taken while winning keeps the cheer");
    assert.equal(fight(10, "battleWinning"), "battleLosing", "but a party near the end loses it");
    for (const s of ["battleLosing", "battleHard", "battle", "battleWinning"])
        for (let o = 0, was = s; o <= 100; o++) { const now = fight(o, was); assert.equal(fight(o, now), now, "it settles"); was = now; }
    assert.equal(planBattleSong({ screen: "battle" }), "battle", "with no odds sent the even song plays");
    for (const name of BATTLE_SONGS) {
        const tr = TRACKS[fightSongs("dungeon")[name] || name];
        assert.ok(tr, `${name} exists`);
        assert.ok(tr.lead.length % 8 === 0, `${name} is whole bars, so a switch lands on a bar line`);
    }
    assert.notDeepEqual(TRACKS.battleLosing.lead, TRACKS.battle.lead, "losing is its own song");
    assert.notDeepEqual(TRACKS.battleWinning.lead, TRACKS.battle.lead, "winning is its own song");
    const band = planMoodLayers({ screen: "battle", party: 2, partyAtStart: 3, foes: 1, foesAtStart: 3 });
    assert.ok(band.lead > 0 && band.harm > 0 && band.bass > 0 && band.drum > 0,
        "in battle the song carries the mood, so the band plays in full");

    const bgm = createNesBgm({ ensure: () => null, tone() {}, noise() {} });
    bgm.setTrack("battle-dungeon");
    assert.equal(bgm.track(), "battle");
    bgm.setMood({ screen: "battle", party: 3, odds: 15 });
    assert.equal(bgm.battleSong(), "battleLosing", "the engine queues the losing song");
    bgm.setTrack("battle-dungeon:hit:7:1:12::0");
    assert.equal(bgm.battleSong(), "battleLosing", "a later battle scene does not restart the normal song");
    bgm.setTrack("victory");
    assert.equal(bgm.track(), "victory", "winning the fight still plays the victory song");
    assert.equal(bgm.battleSong(), null, "and drops any battle song still waiting");
});

test("webgpu3d: scenes feed party size, health and battle status to the music", () => {
    const src = rendererSource();
    assert.ok(src.includes("sfx.setMood(state.lastMood)"), "renderer hands mood to the music facade");
    assert.ok(src.includes("setMood(input) { bgm.setMood(input); }"),
        "the facade forwards mood to the engine (bgm itself is factory-scoped)");
    assert.ok(src.includes("battleStart"), "the renderer remembers how the fight began");
    assert.ok(src.includes("odds: state.odds, boss: bossIn(rows)"), "the battle mood carries the odds");
    const bgm = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/nes-bgm.js"), "utf8");
    assert.ok(bgm.includes("silenced mood layer"),
        "a zero mood layer schedules no voice (zero would break the FM envelope)");
});

test("fm-bgm: new title song, and changing screen cuts the old song", () => {
    // New title composition: a slow D-minor bell theme, not the old fanfare.
    assert.equal(TRACKS.title.tempo, 100, "title song is slower and spacious");
    assert.equal(TRACKS.title.lead[0], 62, "title theme opens on D5");
    assert.equal(TRACKS.title.lead.length, 192, "title song is a full 3-section loop");
    assert.equal(TRACKS.title.bass[0], 38, "title bass pedals on D");

    // Fake audio context: every master bus the engine creates is recorded.
    const masters = [];
    const param = () => ({
        value: 0,
        setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}, setTargetAtTime() { this.faded = true; },
        cancelScheduledValues() {},
    });
    class Osc { constructor() { this.frequency = param(); this.detune = param(); } connect() {} start() {} stop() {} }
    class Gain {
        constructor() { this.gain = param(); this.isMaster = false; }
        connect(node) { if (node === ctx.destination) { this.isMaster = true; masters.push(this); } }
        disconnect() { this.cut = true; }
    }
    const ctx = {
        currentTime: 0, state: "running", destination: {},
        createOscillator: () => new Osc(),
        createGain: () => new Gain(),
        createStereoPanner: () => ({ pan: param(), connect() {} }),
    };
    const bgm = createNesBgm({ ensure: () => ctx, tone() {}, noise() {} });
    bgm.ensureStarted();
    assert.ok(masters.length >= 1, "music runs through a master bus");
    bgm.setTrack("town");
    assert.ok(masters[0].gain.faded, "track change fades the old bus out at once");
    assert.ok(masters.length >= 2, "new track starts a fresh bus");
    assert.equal(typeof bgm.stop, "function", "engine exposes stop()");
    bgm.stop();
    assert.ok(masters[masters.length - 1].gain.faded, "stop() silences the bus");
});

test("walk-cycle: planted feet solved with two-bone IK in both builders", () => {
    for (const rel of ["../scripts/build_npcs.py", "../scripts/build_monsters.py"]) {
        const src = fs.readFileSync(path.resolve(import.meta.dirname, rel), "utf8");
        assert.ok(src.includes("def leg_solve"), `${rel} solves two-bone leg IK`);
        assert.ok(src.includes("Planted-feet gait"), `${rel} plants the stance foot`);
        assert.ok(src.includes("\"Foot_L\""), `${rel} articulates the feet`);
        assert.ok(!src.includes("WALK_GAIT"), `${rel} no longer rotates hips on a curve`);
    }
    const renderer = rendererSource();
    assert.ok(!renderer.includes("Math.abs(Math.sin(time * 6.4"),
        "no second pelvis bob fights the clip's own dip");
});

test("models: the browser parser actually reads clips from a bin", async () => {
    const modelsDir = path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/models");
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        const m = /models\/([\w-]+\.bin)/.exec(String(url));
        const data = fs.readFileSync(path.join(modelsDir, m[1]));
        return { ok: true, arrayBuffer: async () =>
            data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
    };
    const loaded = [];
    let mesh;
    try {
        const { createModelCache } = await import("../OnlineResume/wwwroot/webgpu/models.js?v=3");
        const models = createModelCache((name) => loaded.push(name));
        mesh = await models.load("npc_townsfolk");
        assert.equal(models.get("npc_townsfolk"), mesh, "the cache keeps the model");
    } finally {
        globalThis.fetch = realFetch;
    }
    assert.deepEqual(loaded, ["npc_townsfolk"], "a loaded model is announced, so a waiting scene rebuilds");
    assert.ok(mesh, "mesh parsed");
    assert.ok(mesh.clips, "clips parsed (unaligned clip data must not throw)");
    assert.ok(mesh.clips.walk, "walk clip present");
    assert.ok(Math.abs(mesh.clips.walk.duration - 1.2) < 0.01,
        "walk duration is the learned 1.2 s");
    assert.ok(mesh.skin && mesh.skin.length > 0, "skin weights parsed");
});

test("town: those who walk about walk where the game says, at a walking pace", async () => {
    const { stroll, STROLL, HAIL } = await import("../OnlineResume/wwwroot/webgpu/mechanisms.js?v=4");
    const CELL = 2.8, BEAT = 2.4, FPS = 1 / 60, away = { x: 90, z: 90 };
    const inst = {};
    stroll(inst, { x: 1, z: 1 }, CELL, away, FPS);
    assert.ok(inst._x === 1 && inst._z === 1 && inst._gait === 0, "first seen where they are, standing");
    // five cells one way, a turn, and five more: a cell at a beat
    let goal = { x: 1, z: 1 }, last = { x: 1, z: 1 }, quick = 0, behind = 0, stood = 0;
    for (let b = 0; b < 10; b++) {
        goal = b < 5 ? { x: goal.x + CELL, z: goal.z } : { x: goal.x, z: goal.z + CELL };
        for (let t = 0; t < BEAT; t += FPS) {
            stroll(inst, goal, CELL, away, FPS);
            quick = Math.max(quick, Math.hypot(inst._x - last.x, inst._z - last.z) / FPS);
            last = { x: inst._x, z: inst._z };
            behind = Math.max(behind, Math.hypot(goal.x - inst._x, goal.z - inst._z));
            if (b > 0 && inst._gait < 0.8) stood++;
        }
        if (b === 4) assert.ok(Math.abs(inst._yaw - Math.PI / 2) < 0.02, "they face the way they go");
    }
    assert.ok(quick < STROLL * 1.3, `never at a run: ${quick}`);
    assert.ok(behind < CELL * 1.3, `and never far behind: ${behind}`);
    assert.equal(stood, 0, "nor do they stop between one cell and the next");
    assert.ok(Math.abs(inst._dist - Math.hypot(10 * CELL, 0)) < CELL * 0.3, "their feet go as far as they do");
    // then they stand, and turn to whoever stops by them
    const eye = { x: goal.x + HAIL - 1, z: goal.z };
    for (let t = 0; t < 3; t += FPS) stroll(inst, goal, CELL, eye, FPS);
    assert.ok(inst._gait < 0.01 && Math.hypot(goal.x - inst._x, goal.z - inst._z) < 0.01, "they come to a stand there");
    assert.ok(Math.abs(inst._yaw - Math.PI / 2) < 0.02, "and look at the party");
    const src = rendererSource();
    assert.ok(src.includes("inst._dist / (0.73 * (mesh.height || 1)"), "leg phase follows the distance actually travelled");
});

test("walk-cycle: gait learned from the Rocketbox walk clip", () => {
    for (const rel of ["../scripts/build_npcs.py", "../scripts/build_monsters.py"]) {
        const src = fs.readFileSync(path.resolve(import.meta.dirname, rel), "utf8");
        assert.ok(src.includes("RB_WALK"), `${rel} embeds the Rocketbox gait table`);
        assert.ok(src.includes("rb_walk_sample"), `${rel} samples the learned gait`);
        assert.ok(src.includes("1.200"), `${rel} walks at the measured 1.2 s cycle`);
    }
    const renderer = rendererSource();
    assert.ok(renderer.includes("0.73 * (mesh.height || 1)"),
        "walk phase advances by the learned stride length");
});

test("webgpu3d: battle uses the Phantasy Star II framing", () => {
    const src = rendererSource();
    assert.ok(src.includes("Phantasy Star II framing, Vaultfall ground"),
        "only the view angle is borrowed, not the backdrop");
    assert.ok(!src.includes("raised dais"), "no stone dais under the enemies");
    assert.ok(!src.includes("my: 0.5"), "monsters stand on the ground, not raised");
    assert.ok(src.includes("const { x: mx, z: mz } = stageSpot(i, n, e.back)"),
        "the enemy line stands where the effects and the capes look for it");
    assert.ok(src.includes("const mz = PARTY_Z;"), "party line stays in the foreground");
    assert.ok(src.includes("(STAGE_WIDTH * 0.5 + 0.2) / (tanHalf * aspect)"),
        "camera framing accounts for the whole enemy line");
});

test("webgpu3d: battle camera frames party and enemies to the viewport", () => {
    const src = rendererSource();
    assert.ok(src.includes("function frameBattleCamera"), "framing helper exists");
    assert.ok(src.includes("state.battleBaseCam"), "raw scene camera is kept for reframing");
    assert.ok(src.includes("partyHalf / (tanHalf * aspect)"),
        "pull-back is driven by viewport aspect");
    assert.ok(src.includes("frameBattleCamera({...state.battleBaseCam})"),
        "resize reframes the battle camera");
    assert.ok(src.includes("pitch: -0.2"), "camera looks down over the party's heads");
});

test("webgpu3d: victory music resume follows the current scene", () => {
    const src = rendererSource();
    assert.ok(!src.includes("victoryTimer"),
        "no fanfare timer: a cleared timer strands the victory loop");
    const seg = src.split("wasBattle && !isBattle")[1].split("} else {")[0];
    assert.ok(seg.includes("sfx.setTrack(baseKind, state.burden)"),
        "the first scene back in the world restarts its own music");
});

test("webgpu3d: battle stands the party with backs to camera", () => {
    const src = rendererSource();
    assert.ok(src.includes("PARTY_MODELS"), "calling to model map");
    assert.ok(src.includes("npc_guard") && src.includes("pilgrim"),
        "party uses the humanoid models");
    assert.ok(src.includes("mx - mv[k + 0] * es"),
        "party rotated to face the enemy line");
    assert.ok(src.includes("base + mi[k + 2], base + mi[k + 1]"),
        "party winding reversed with the rotation");
    assert.ok(src.includes("state.party = partyLine"),
        "scene party reaches the stage state");
});

test("webgpu3d: the deep portal shows its far side", () => {
    const pSeg = rendererSource().split("c === 'P'")[1].split("else if")[0];
    assert.ok(pSeg.includes("dropRows"), "deep portal still shows its far side");
});

test("webgpu3d: the portal vortex wears its tint, not a hardcoded blue", () => {
    const src = rendererSource();
    const seg = src.split("matId == 13")[1].split("matId == 14")[0];
    assert.ok(!seg.includes("0.12, 0.30, 0.95"),
        "vortex must not hardcode the washed-out blue");
    assert.ok(seg.includes("tint *"), "vortex colour comes from the cell tint");
    assert.ok(!seg.includes("1.2 + rim * 1.4"),
        "vortex emissive must not blow out to a white slab");
});

test("webgpu3d: the far-side miniature straddles the portal plane and glows", () => {
    const src = rendererSource();
    const pSeg = src.split("c === 'P'")[1].split("else if")[0];
    assert.ok(pSeg.includes("y + 0.50"),
        "miniature sits on the portal plane, visible from both sides");
    assert.ok(pSeg.includes("MAT_IRON, 0.55"),
        "miniature blocks carry emissive so they read in the dark");
});

test("webgpu3d: battles keep our biome backdrops, not the borrowed grid void", () => {
    const src = rendererSource();
    const seg = src.split("grid.kind.startsWith(\"battle\")")[1]
        .split("// Place each living Blender 3D monster")[0];
    assert.ok(!seg.includes("black void"),
        "battle backdrop must not be the Phantasy Star void");
    assert.ok(!seg.includes("0.10, 0.30, 0.95"),
        "battle floor must not be the blue perspective grid");
    assert.ok(seg.includes("isTrail") && seg.includes("MAT_DIRT"),
        "trail battles fight on dirt under a tree line");
    assert.ok(seg.includes("isCistern") && seg.includes("MAT_WATER"),
        "cistern battles fight beside the water channel");
    assert.ok(seg.includes("isVault") && seg.includes("MAT_IRON"),
        "vault battles fight against the metal wall");
});

test("webgpu3d: party bone matrices use the party bake, not NPC fields", () => {
    const src = rendererSource();
    const seg = src.split("function updateBoneMats")[1].split("updateBoneMats._last = time")[0];
    assert.ok(seg.includes("inst.kind === \"party\""),
        "party instances get their own bone placement branch");
    assert.ok(seg.includes("C = [inst.mx, 0, inst.mz]; s = inst.es"),
        "party bones are placed at the stage slot with the stage scale");
});

test("town: a walker and the party do not go through each other", () => {
    // meet them head on, up a lane, on their line and a little off it
    for (const off of [0, 0.3, -0.3]) {
        for (const lane of [0, 1]) {
            const inst = {};
            let least = 9, last = null, jump = 0;
            for (let a = 6; a > -6; a -= 0.04) {    // 2.4 m/s together, at 60 a second
                const p = lane ? [off, a] : [a, off];
                const o = stepAside(inst, p[0], p[1], 0, 0, 1 / 60);
                least = Math.min(least, Math.hypot(p[0] + o[0], p[1] + o[1]));
                assert.ok(Math.abs(o[0]) + Math.abs(o[1]) <= ASIDE_ROOM + 1e-6, "they stay in the street");
                if (last) jump = Math.max(jump, Math.hypot(o[0] - last[0], o[1] - last[1]));
                last = [...o];
            }
            assert.ok(least > 0.8, `they pass with room between: ${least}`);
            assert.ok(jump < 0.08, `and move over smoothly: ${jump}`);
            assert.ok(Math.hypot(...last) < 0.01, "then go back to their line");
        }
    }
    const far = {};
    assert.deepEqual(stepAside(far, ASIDE_REACH + 1, 0, 0, 0, 1 / 60), [0, 0], "no one far off moves over");
});

test("town: only a door that opens is drawn as a door", () => {
    const src = rendererSource();
    assert.ok(!src.includes("house.door"), "no plain house has a door drawn on it");
});

test("mpfb: every NPC skin comes from the rig, not distance guesses", () => {
    for (const model of ["npc_guard", "npc_merchant", "npc_townsfolk",
        "npc_townsfolk_b", "npc_townsfolk_c", "npc_keeper"]) {
        const buf = fs.readFileSync(path.resolve(import.meta.dirname,
            `../OnlineResume/wwwroot/webgpu/models/${model}.bin`));
        const vc = buf.readUInt32LE(8), ic = buf.readUInt32LE(12);
        const skinOff = 16 + vc * 64 + ic * 4;
        let blended = 0, tall = 0;
        for (let i = 0; i < vc; i++) tall = Math.max(tall, buf.readFloatLE(16 + i * 64 + 4));
        for (let i = 0; i < vc; i++) {
            const x = buf.readFloatLE(16 + i * 64), y = buf.readFloatLE(16 + i * 64 + 4),
                z = buf.readFloatLE(16 + i * 64 + 8);
            if (y < tall * 0.21 || y > tall * 0.36 || Math.abs(x) < 0.04 || Math.abs(x) > 0.28 || Math.abs(z) > 0.22)
                continue;
            const o = skinOff + i * 40;
            const idx = [0, 1, 2, 3].map(k => buf.readFloatLE(o + k * 4));
            const wts = [0, 1, 2, 3].map(k => buf.readFloatLE(o + 16 + k * 4));
            const pair = (a, b) => idx.some((v, k) => v === a && wts[k] >= 0.2) &&
                idx.some((v, k) => v === b && wts[k] >= 0.2);
            if (pair(5, 8) || pair(6, 9)) blended++;
        }
        assert.ok(blended >= 8,
            `${model}: knee verts blend thigh and shin weights (found ${blended})`);
    }
    const build = fs.readFileSync(path.resolve(import.meta.dirname,
        "../scripts/build_npcs.py"), "utf8");
    assert.ok(build.includes("add_builtin_rig"), "MPFB rig is added");
    assert.ok(build.includes("usegroups"), "exporter reads vertex groups");
});

test("walk: every humanoid model articulates its feet (heel strike to toe-off)", () => {
    for (const model of ["npc_townsfolk", "npc_guard"]) {
        const buf = fs.readFileSync(path.resolve(import.meta.dirname,
            `../OnlineResume/wwwroot/webgpu/models/${model}.bin`));
        const vc = buf.readUInt32LE(8), ic = buf.readUInt32LE(12);
        let off = 16 + vc * 64 + ic * 4 + vc * 40;
        const boneCount = buf.readUInt32LE(off); off += 4;
        const clipCount = buf.readUInt32LE(off); off += 4;
        assert.strictEqual(boneCount, 14, `${model}: fourteen bones (feet included)`);
        let walk = null;
        for (let c = 0; c < clipCount; c++) {
            const nl = buf.readUInt8(off); off += 1;
            const name = buf.toString("utf8", off, off + nl); off += nl;
            off += 4; // duration
            const nf = buf.readUInt32LE(off); off += 4;
            off += 4; // fps
            if (name === "walk") walk = { off, nf };
            off += nf * boneCount * 7 * 4;
        }
        assert.ok(walk, `${model}: walk clip present`);
        const pitch = (frame, bone) => {
            const o = walk.off + (frame * boneCount + bone) * 7 * 4;
            const w = buf.readFloatLE(o), x = buf.readFloatLE(o + 4);
            return 2 * Math.atan2(x, w) * 180 / Math.PI;
        };
        for (const bone of [12, 13]) {
            let mn = 1e9, mx = -1e9, flat = 0;
            for (let f = 0; f < walk.nf; f++) {
                const p = pitch(f, bone);
                mn = Math.min(mn, p); mx = Math.max(mx, p);
                if (Math.abs(p) <= 8) flat++;
            }
            assert.ok(mx - mn >= 25,
                `${model}: foot bone ${bone} swings heel-to-toe (got ${(mx - mn).toFixed(1)} deg)`);
            assert.ok(mx >= 28,
                `${model}: foot bone ${bone} pushes off (peak ${mx.toFixed(1)} deg)`);
            assert.ok(flat >= 3,
                `${model}: foot bone ${bone} is flat through stance (${flat} frames)`);
        }
    }
    const src = rendererSource();
    assert.ok(src.includes("inst0 * 14 + sidx[bi]"), "shader reads 14-bone stride");
    assert.ok(src.includes("Math.min(14, bones.length)"), "bone writer uses 14 bones");
});

test("walk: exported clip does not squat (knee near-straight at contact)", () => {
    const buf = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/models/npc_townsfolk.bin"));
    const vc = buf.readUInt32LE(8), ic = buf.readUInt32LE(12);
    const skinOff = 16 + vc * 64 + ic * 4;
    let off = skinOff + vc * 40;
    const boneCount = buf.readUInt32LE(off); off += 4;
    const clipCount = buf.readUInt32LE(off); off += 4;
    let walk = null;
    for (let c = 0; c < clipCount; c++) {
        const nl = buf.readUInt8(off); off += 1;
        const name = buf.toString("utf8", off, off + nl); off += nl;
        off += 4;
        const nf = buf.readUInt32LE(off); off += 4;
        off += 4;
        if (name === "walk") walk = { off, nf };
        off += nf * boneCount * 7 * 4;
    }
    assert.ok(walk, "walk clip present");
    const cents = (frame) => {
        const acc = new Map();
        for (let i = 0; i < vc; i++) {
            const so = skinOff + i * 40;
            let dom = 0, dw = -1;
            for (let k = 0; k < 4; k++) {
                const w = buf.readFloatLE(so + 16 + k * 4);
                if (w > dw) { dw = w; dom = buf.readFloatLE(so + k * 4); }
            }
            if (![0, 8, 12].includes(dom)) continue;
            const px = buf.readFloatLE(16 + i * 64), py = buf.readFloatLE(16 + i * 64 + 4),
                pz = buf.readFloatLE(16 + i * 64 + 8);
            let ax = 0, ay = 0, az = 0;
            for (let k = 0; k < 4; k++) {
                const w = buf.readFloatLE(so + 16 + k * 4);
                if (w <= 0.001) continue;
                const bo = walk.off + (frame * boneCount + buf.readFloatLE(so + k * 4)) * 28;
                const qw = buf.readFloatLE(bo), qx = buf.readFloatLE(bo + 4),
                    qy = buf.readFloatLE(bo + 8), qz = buf.readFloatLE(bo + 12);
                const tx = buf.readFloatLE(bo + 16), ty = buf.readFloatLE(bo + 20),
                    tz = buf.readFloatLE(bo + 24);
                ax += w * ((1 - 2 * (qy * qy + qz * qz)) * px + 2 * (qx * qy - qw * qz) * py + 2 * (qx * qz + qw * qy) * pz + tx);
                ay += w * (2 * (qx * qy + qw * qz) * px + (1 - 2 * (qx * qx + qz * qz)) * py + 2 * (qy * qz - qw * qx) * pz + ty);
                az += w * (2 * (qx * qz - qw * qy) * px + 2 * (qy * qz + qw * qx) * py + (1 - 2 * (qx * qx + qy * qy)) * pz + tz);
            }
            const a = acc.get(dom) || [0, 0, 0, 0];
            a[0] += ax; a[1] += ay; a[2] += az; a[3]++;
            acc.set(dom, a);
        }
        const out = {};
        for (const [b, a] of acc) out[b] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
        return out;
    };
    const c = cents(0);
    const hip = c[0], knee = c[8], ankle = c[12];
    assert.ok(hip && knee && ankle, "joint clusters found");
    const v1 = [hip[0] - knee[0], hip[1] - knee[1], hip[2] - knee[2]];
    const v2 = [ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]];
    const dot = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
    const m1 = Math.hypot(...v1), m2 = Math.hypot(...v2);
    const flex = 180 - Math.acos(Math.max(-1, Math.min(1, dot / (m1 * m2)))) * 180 / Math.PI;
    assert.ok(flex < 35,
        `contact knee flex is ${flex.toFixed(1)} deg (squat would be 50+)`);
});

test("mpfb: every town NPC model is MPFB-built and model fetches are cache-busted", () => {
    const build = fs.readFileSync(path.resolve(import.meta.dirname,
        "../scripts/build_npcs.py"), "utf8");
    for (const n of ["guard", "merchant", "townsfolk", "keeper"]) {
        assert.ok(build.includes(`build_mpfb_${n}`), `${n} has an MPFB builder`);
        assert.ok(build.includes(`"npc_${n}"`), `${n} exports its model name`);
    }
    assert.ok(build.includes("build_mpfb_townsfolk_b"), "second townsfolk variant");
    assert.ok(build.includes("build_mpfb_townsfolk_c"), "third townsfolk variant");
    assert.ok(build.includes('"gender": 0.0'), "some townsfolk are women");
    const src2 = rendererSource();
    assert.ok(src2.includes("npc_townsfolk_b") && src2.includes("npc_townsfolk_c"),
        "town walkers use the variant models");
    const src = rendererSource();
    assert.ok(src.includes("MODEL_REV"), "model fetch carries a revision");
    assert.ok(src.includes("models/${name}.bin?v=${MODEL_REV}"),
        "model URL is cache-busted by revision");
});

test("webgpu3d: abyss walls carry a seeded mosaic gem inlay", () => {
    const src = rendererSource();
    const wallSeg = src.split("function wallFace")[1].split("} else if (town)")[0];
    assert.ok(wallSeg.includes("gemCols"), "abyss mosaic uses a gem palette");
    assert.ok(wallSeg.includes("hb(x * 17 + dir * 3, y * 29 + 7)"),
        "mosaic pattern is seeded per wall face");
    assert.ok(wallSeg.includes("[0.95, 0.30, 0.55]"),
        "mosaic includes a cut-gem magenta");
});

test("nedo-cloth: no single-thread kernels, one compute pass per step", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/nedo-cloth.js"), "utf8");
    assert.ok(!src.includes("@workgroup_size(1)"),
        "serial one-thread reduction kernels are gone");
    const stepBody = src.slice(src.indexOf("    step(encoder,"));
    assert.equal((stepBody.match(/beginComputePass/g) || []).length, 1,
        "a step is one fused compute pass, not seven");
});

test("dungeon-blocks: biomeFromKind, planDungeonBlocks, and pickBattleBlock cover all 3 biomes", () => {
    assert.equal(biomeFromKind("dungeon"), "upper-stair");
    assert.equal(biomeFromKind("battle-dungeon"), "upper-stair");
    assert.equal(biomeFromKind("cistern"), "cistern");
    assert.equal(biomeFromKind("battle-cistern"), "cistern");
    assert.equal(biomeFromKind("vault"), "ash-vault");
    assert.equal(biomeFromKind("battle-vault"), "ash-vault");
    assert.equal(biomeFromKind("town"), null);
    assert.equal(biomeFromKind("trail"), null);

    const rows = [
        "#######",
        "#E...##",
        "#.##.##",
        "#....>#",
        "#######",
    ];
    const isOpen = (x, y) =>
        y >= 0 && y < rows.length && x >= 0 && x < rows[y].length && rows[y][x] !== "#";

    for (const subdir of ["", "cistern", "ash-vault"]) {
        const dir = subdir ? path.join(BLOCKS_DIR, subdir) : BLOCKS_DIR;
        const blocks = parseBlocksTab(fs.readFileSync(path.join(dir, "blocks.tab"), "utf8"));
        const plan = planDungeonBlocks(rows, isOpen, blocks, 101);
        assert.equal(plan.size, 11);
        for (const p of plan.values()) {
            const expectedMask = computeCellMask(isOpen, p.x, p.y);
            assert.equal(rotateMask(p.block.socketMask, p.rotation), expectedMask);
        }
        const hero = pickBattleBlock(blocks);
        assert.ok(hero && hero.height >= 6.0, `expected vaulted hero block for ${subdir || "upper-stair"}`);
    }
});

test("dungeon-blocks: appendBlockToMesh rotates N->E clockwise, scales normals, and upgrades cistern water to MAT_WATER", () => {
    // Single-vertex synthetic mesh: point at North (0, -0.5, -1), normal up (0, 1, 0), matId = 1 (flagstone)
    const verts = new Float32Array([
        0, -0.5, -1,   0, 1, 0,   0.5, 0.5,
        0.2, 0.4, 0.5, 1.0,   1, 0, 0, 0,
    ]);
    const indices = new Uint32Array([0, 0, 0]);
    const outV = [];
    const outI = [];

    appendBlockToMesh({ verts, indices, vcount: 1, icount: 3 }, outV, outI, {
        cx: 10, cy: 0, cz: 20,
        yaw: Math.PI * 0.5, // 90 deg clockwise: N(0,-1) -> E(+1,0)
        scaleX: 0.5, scaleY: 1.0, scaleZ: 0.5,
        upgradeWater: true,
    });

    assert.equal(outV.length, 16);
    assert.ok(Math.abs(outV[0] - 10.5) < 1e-5, `expected X=10.5, got ${outV[0]}`);
    assert.ok(Math.abs(outV[1] - (-0.5)) < 1e-5);
    assert.ok(Math.abs(outV[2] - 20.0) < 1e-5, `expected Z=20.0, got ${outV[2]}`);
    assert.equal(outV[12], MAT_IDS.WATER, "submerged flat cistern flagstone should upgrade to MAT_WATER (17)");

    const torches = [];
    const lanterns = [];
    appendBlockLights({ markers: [{ type: "torch", x: 0, y: 2, z: -1 }, { type: "light", x: 1, y: 3, z: 0 }] }, torches, lanterns, {
        cx: 10, cy: 0, cz: 20, yaw: Math.PI * 0.5, scaleX: 1, scaleY: 1, scaleZ: 1, maxPerBlock: 2,
    });
    assert.equal(torches.length, 1);
    assert.equal(lanterns.length, 1);
    assert.ok(Math.abs(torches[0][0] - 11) < 1e-5 && Math.abs(torches[0][2] - 20) < 1e-5);
});

test("walk: human feet stay in their lanes and arms swing fore-aft", () => {
    // Clip keys swing limbs about each bone's local X; that only works
    // when every bone is rolled so local X is the body's lateral axis.
    // Blender's auto roll on the MPFB joints tilted it, and the feet
    // scissored ~0.3 m across each other while the arms twisted.
    const npcs = ["npc_guard", "npc_merchant", "npc_townsfolk",
        "npc_townsfolk_b", "npc_townsfolk_c", "npc_keeper"];
    for (const name of npcs) {
        const buf = fs.readFileSync(path.resolve(import.meta.dirname,
            `../OnlineResume/wwwroot/webgpu/models/${name}.bin`));
        const vc = buf.readUInt32LE(8), ic = buf.readUInt32LE(12);
        const skinOff = 16 + vc * 64 + ic * 4;
        let off = skinOff + vc * 40;
        const boneCount = buf.readUInt32LE(off); off += 4;
        const clipCount = buf.readUInt32LE(off); off += 4;
        let walk = null;
        for (let c = 0; c < clipCount; c++) {
            const nl = buf.readUInt8(off); off += 1;
            const cname = buf.toString("utf8", off, off + nl); off += nl;
            off += 4;
            const nf = buf.readUInt32LE(off); off += 4;
            off += 4;
            if (cname === "walk") walk = { off, nf };
            off += nf * boneCount * 7 * 4;
        }
        assert.ok(walk, `${name}: walk clip present`);
        // Bind centroid of the verts each bone dominates.
        const bind = {};
        for (let i = 0; i < vc; i++) {
            const so = skinOff + i * 40;
            let dom = 0, dw = -1;
            for (let k = 0; k < 4; k++) {
                const w = buf.readFloatLE(so + 16 + k * 4);
                if (w > dw) { dw = w; dom = Math.round(buf.readFloatLE(so + k * 4)); }
            }
            const a = bind[dom] || (bind[dom] = [0, 0, 0, 0]);
            for (let k = 0; k < 3; k++) a[k] += buf.readFloatLE(16 + i * 64 + k * 4);
            a[3]++;
        }
        const posed = (bone, frame) => {
            const a = bind[bone], p = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
            const bo = walk.off + (frame * boneCount + bone) * 28;
            const [qw, qx, qy, qz, tx, ty, tz] = [0, 1, 2, 3, 4, 5, 6].map((k) => buf.readFloatLE(bo + k * 4));
            return [
                (1 - 2 * (qy * qy + qz * qz)) * p[0] + 2 * (qx * qy - qw * qz) * p[1] + 2 * (qx * qz + qw * qy) * p[2] + tx,
                2 * (qx * qy + qw * qz) * p[0] + (1 - 2 * (qx * qx + qz * qz)) * p[1] + 2 * (qy * qz - qw * qx) * p[2] + ty,
                2 * (qx * qz - qw * qy) * p[0] + 2 * (qy * qz + qw * qx) * p[1] + (1 - 2 * (qx * qx + qy * qy)) * p[2] + tz,
            ];
        };
        for (const foot of [12, 13]) {
            let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
            for (let f = 0; f < walk.nf; f++) {
                const [x, , z] = posed(foot, f);
                mnx = Math.min(mnx, x); mxx = Math.max(mxx, x);
                mnz = Math.min(mnz, z); mxz = Math.max(mxz, z);
            }
            assert.ok(mxx - mnx < 0.06,
                `${name}: foot ${foot} drifts ${(mxx - mnx).toFixed(2)} m sideways in the walk`);
            assert.ok(mxz - mnz > 0.4, `${name}: foot ${foot} strides fore-aft`);
        }
        // Step width: the MPFB bind straddles ~0.35-0.4 m; a walk lands
        // the feet just inside the hips, not a waddle.
        let width = 0;
        for (let f = 0; f < walk.nf; f++) width += Math.abs(posed(12, f)[0] - posed(13, f)[0]);
        width /= walk.nf;
        assert.ok(width < 0.2, `${name}: feet land ${width.toFixed(2)} m apart (waddle)`);
        // Shoes stay on the floor: no foot vertex sinks below the
        // grounded bind (y = 0) by more than a centimetre.
        for (let f = 0; f < walk.nf; f++) {
            let low = Infinity;
            for (let i = 0; i < vc; i++) {
                const so = skinOff + i * 40;
                let y = 0, onFoot = false;
                for (let k = 0; k < 4; k++) {
                    const w = buf.readFloatLE(so + 16 + k * 4);
                    if (w <= 0.001) continue;
                    const bone = Math.round(buf.readFloatLE(so + k * 4));
                    if (bone === 12 || bone === 13) onFoot = true;
                    const bo = walk.off + (f * boneCount + bone) * 28;
                    const [qw, qx, qy, qz, , ty] = [0, 1, 2, 3, 4, 5].map((j) => buf.readFloatLE(bo + j * 4));
                    const px = buf.readFloatLE(16 + i * 64), py = buf.readFloatLE(16 + i * 64 + 4),
                        pz = buf.readFloatLE(16 + i * 64 + 8);
                    y += w * (2 * (qx * qy + qw * qz) * px + (1 - 2 * (qx * qx + qz * qz)) * py + 2 * (qy * qz - qw * qx) * pz + ty);
                }
                if (onFoot && y < low) low = y;
            }
            assert.ok(low > -0.01, `${name}: frame ${f} shoe sinks ${(-low).toFixed(3)} m into the floor`);
        }
        for (const hand of [10, 11]) {
            let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
            for (let f = 0; f < walk.nf; f++) {
                const [x, , z] = posed(hand, f);
                mnx = Math.min(mnx, x); mxx = Math.max(mxx, x);
                mnz = Math.min(mnz, z); mxz = Math.max(mxz, z);
            }
            assert.ok(mxz - mnz > 2 * (mxx - mnx),
                `${name}: hand ${hand} swings across the body instead of fore-aft`);
        }
    }
});

// ---- floor mechanisms: levers, the stair's seal, secret doors, ladders

const applyBone = (m, p) => [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
const near = (a, b, eps = 1e-4) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const mechs = (mesh, type) => mesh.anim.filter((a) => a.kind === "mech" && (!type || a.type === type));

test("mechanisms: a lever turns about its pivot, eased, and only when watched", () => {
    const bone = { pivot: [1, 1, 1], axis: [0, 0, 1], from: 0.6, to: -0.6 };
    const tip = [1, 2, 1];
    const shut = applyBone(boneMatrix(bone, 0), tip);
    assert.ok(near(shut, [1 - Math.sin(0.6), 1 + Math.cos(0.6), 1]), "shut, the arm leans one way about the pivot");
    const thrown = applyBone(boneMatrix(bone, 1), tip);
    assert.ok(near(thrown, [1 + Math.sin(0.6), 1 + Math.cos(0.6), 1]), "turned, it leans the other way");
    assert.ok(near(applyBone(boneMatrix({ move: [0, -3, 0] }, 0.5), [2, 1, 2]), [2, -0.5, 2]), "a slide moves by its share");

    const seen = new Map();
    const lever = (open) => ({ kind: "mech", key: "f:lever:3,1", open, dur: LEVER_SECONDS, bones: [bone] });
    const first = lever(false);
    trackMechanisms(seen, [first], 10);
    assert.equal(mechProgress(first, 10), 0, "a sleeping lever is shut");
    const turned = lever(true);
    trackMechanisms(seen, [turned], 20);
    assert.equal(turned.startTime, 20, "a lever turned between two meshes starts moving then");
    assert.equal(mechProgress(turned, 20), 0);
    assert.ok(mechProgress(turned, 20 + LEVER_SECONDS / 2) > 0.3 && mechProgress(turned, 20 + LEVER_SECONDS / 2) < 0.7);
    assert.equal(mechProgress(turned, 20 + LEVER_SECONDS), 1);
    const rebuilt = lever(true);
    trackMechanisms(seen, [rebuilt], 20.2);
    assert.equal(rebuilt.startTime, 20, "a rebuild mid-pull keeps the pull going");
    const found = lever(true);
    trackMechanisms(new Map(), [found], 30);
    assert.equal(mechProgress(found, 30), 1, "a lever first seen turned is shown turned, not replayed");
});

test("mechanisms: a ladder's ends tell the gallery from the floor you enter by", () => {
    const rows = ["#######", "#E..U.#", "#######", "#.U.T.#", "#######"];
    assert.deepEqual(ladderEnds(rows), { low: [4, 1], high: [2, 3] });
    assert.equal(ladderEnds(["#####", "#EU.#", "#.U.#", "#####"]), null, "both ends on foot: no gallery to tell");
    assert.equal(ladderEnds(["#####", "#E.U#", "#####"]), null, "one end is no ladder");
    assert.equal(layoutKey(["#L.D#"]), layoutKey(["#l.d#"]), "turning a lever or finding a door keeps the floor's key");
    assert.notEqual(layoutKey(["#L.##"]), layoutKey(["#L.D#"]).replace(/x.*/, "x9"));
});

test("mechanisms: a climb goes through the hatch in the dark and out at the far end", () => {
    const from = { x: 3, y: 1.6, z: 3, yaw: 0.5, pitch: 0 };
    const to = { x: 20, y: 1.6, z: 9, yaw: 0.5, pitch: 0 };
    const climb = { from, ladder: [4, 3], to, up: true, start: 100 };
    const first = climbCamera(climb, 100);
    assert.ok(near([first.camera.x, first.camera.y, first.camera.z], [3, 1.6, 3]) && first.fade === 0,
        "it starts where the party stood, in full view");
    const rising = climbCamera(climb, 100 + CLIMB_SECONDS * 0.5);
    assert.ok(rising.camera.y > 3.0 && rising.camera.x === 4, "it climbs the ladder up past the ceiling");
    assert.ok(rising.fade > 0.9, "and the view goes dark at the hatch");
    for (const k of [0.42, 0.5, 0.6, 0.7])
        assert.equal(climbCamera(climb, 100 + CLIMB_SECONDS * k).fade, 1, `dark through the hatches (at ${k})`);
    const out = climbCamera(climb, 100 + CLIMB_SECONDS * 0.6);
    assert.ok(out.camera.x === 20 && out.camera.y < 1.6, "it comes up through the gallery's floor");
    const done = climbCamera(climb, 100 + CLIMB_SECONDS * 0.999);
    assert.ok(Math.abs(done.camera.y - 1.6) < 0.01 && done.fade === 0, "standing, in full view");
    assert.equal(climbCamera(climb, 100 + CLIMB_SECONDS + 0.01), null, "then the climb is over");
    const down = climbCamera({ ...climb, up: false }, 100 + CLIMB_SECONDS * 0.5);
    assert.ok(down.camera.y < 0.5, "climbing down goes down through the floor");
});

const sealFloor = (a, b) => ({ kind: "dungeon", rows: ["#########", "#E." + a + "..." + b + "#", "#.#####>#", "#########"] });
const rigged = (mesh, slot) => {
    let n = 0;
    for (let i = 0; i < mesh.skin.length; i += 10) if (mesh.skin[i] === slot + 1) n++;
    return n;
};

test("scene-mesh: rune-levers are drawn, glow while they sleep, and seal the stair", () => {
    const sleeping = meshBuilder(sealFloor("L", "L"));
    const levers = mechs(sleeping, "lever"), seal = mechs(sleeping, "seal");
    assert.equal(levers.length, 2, "both levers are on the floor");
    assert.equal(seal.length, 1, "the stair carries a seal while levers sleep");
    assert.ok(levers.every((l) => !l.open) && !seal[0].open, "nothing is turned yet");
    assert.equal(seal[0].bones.length, 2, "the seal is two leaves");
    for (const inst of [...levers, ...seal])
        assert.ok(rigged(sleeping, sleeping.anim.indexOf(inst)) > 0, `the ${inst.type}'s parts move with its slot`);
    assert.equal(sleeping.lanterns.length - meshBuilder(sealFloor(".", ".")).lanterns.length, 2,
        "each sleeping lever lights its corner of the floor");

    const half = meshBuilder(sealFloor("l", "L"));
    assert.ok(!mechs(half, "seal")[0].open, "one lever left keeps the seal shut");
    const turned = meshBuilder(sealFloor("l", "l"));
    assert.ok(mechs(turned, "lever").every((l) => l.open), "turned levers are down");
    assert.ok(mechs(turned, "seal")[0].open, "the last lever opens the seal");
    const leaves = mechs(turned, "seal")[0].bones;
    assert.ok(leaves[0].to * leaves[1].to < 0, "the two leaves swing apart");
    assert.equal(mechs(meshBuilder(sealFloor(".", ".")), "seal").length, 0, "a floor without levers has no seal");
});

const doorFloor = (c) => ({ kind: "dungeon", rows: ["#######", "#E." + c + ".T#", "#######"] });

test("scene-mesh: a secret door is wall to look at, and sinks away when found", () => {
    const wall = meshBuilder(doorFloor("#")), hidden = meshBuilder(doorFloor("D"));
    const extra = (hidden.vertices.length - wall.vertices.length) / VERTEX_FLOATS;
    assert.ok(extra > 0 && extra <= 2 * 4 * 24, "only a joint and its dust on each face set it apart");
    let glints = 0;
    const doorX = [3 * 2.8, 4 * 2.8];
    for (let i = 0; i < hidden.vertices.length; i += VERTEX_FLOATS) {
        const x = hidden.vertices[i], emissive = hidden.vertices[i + 13];
        if (x >= doorX[0] - 0.3 && x <= doorX[1] + 0.3 && emissive > 0) glints++;
    }
    assert.equal(glints, 0, "no glint gives the door away");
    assert.equal(mechs(hidden, "door").length, 0, "an unfound door has nothing to move");
    assert.deepEqual(hidden.shut, [layoutKey(doorFloor("D").rows) + ":door:3,1"], "but it is known to be shut");

    const found = meshBuilder(doorFloor("d"));
    const door = mechs(found, "door");
    assert.equal(door.length, 1, "a found door is a slab that sinks");
    assert.ok(door[0].open && door[0].bones[0].move[1] < -3, "it sinks below the floor, out of sight");
    assert.ok(rigged(found, found.anim.indexOf(door[0])) > 0, "the slab moves with its slot");
    const seen = new Map();
    trackMechanisms(seen, hidden.anim, 5, hidden.shut);
    trackMechanisms(seen, found.anim, 9, found.shut);
    assert.equal(door[0].startTime, 9, "a door found while watched sinks then, not before");
});

test("scene-mesh: a door swings, a gate lifts and a wheel turns, each when it is opened", () => {
    for (const [shut, opened, type] of [["+", "-", "leaf"], ["=", "_", "gate"], ["J", "j", "wheel"]]) {
        const before = meshBuilder(doorFloor(shut)), after = meshBuilder(doorFloor(opened));
        const was = mechs(before, type), now = mechs(after, type);
        assert.equal(was.length, 1, `a ${type} is drawn shut`);
        assert.ok(!was[0].open && now[0].open, `the ${type} opens`);
        assert.equal(was[0].key, now[0].key, `the ${type} is the same one after`);
        assert.ok(rigged(after, after.anim.indexOf(now[0])) > 0, `the ${type} moves with its slot`);
        const seen = new Map();
        trackMechanisms(seen, before.anim, 5, before.shut);
        trackMechanisms(seen, after.anim, 9, after.shut);
        assert.equal(now[0].startTime, 9, `the ${type} is seen to open`);
    }
    // The leaf stands across the passage shut, and along the wall open.
    const leaf = mechs(meshBuilder(doorFloor("-")), "leaf")[0].bones[0];
    const edge = [3.5 * 2.8, 1, 1.88 * 2.8];
    const [px, , pz] = rotatePoint(edge, leaf.pivot, leaf.axis, leaf.to);
    assert.ok(Math.abs(px - edge[0]) > 2 && Math.abs(pz - leaf.pivot[2]) < 0.3, "an open door leaves the way clear");
    const bone = mechs(meshBuilder(doorFloor("_")), "gate")[0].bones[0];
    assert.ok(bone.move[1] > 2, "an open gate is over the party's heads");
});

test("scene-mesh: a maze's one-way door has its handle on the near side, and its dark stretch no torch", () => {
    const handleX = (c) => {
        const mesh = meshBuilder(doorFloor(c));
        let sum = 0, n = 0;
        for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS)
            if (Math.abs(mesh.vertices[i + 13] - 0.25) < 1e-6 && Math.abs(mesh.vertices[i] - 3.5 * 2.8) < 0.5) { sum += mesh.vertices[i]; n++; }
        assert.ok(n > 0, "it has a handle");
        return sum / n - 3.5 * 2.8;
    };
    assert.ok(handleX("2") < -0.02, "the way east is opened from the west");
    assert.ok(handleX("4") > 0.02, "the way west is opened from the east");
    const hall = (c) => meshBuilder({ kind: "dungeon", rows: ["##########", "#E" + c.repeat(7) + "#", "##########"] });
    assert.ok(hall(".").torches.length > hall(",").torches.length, "the dark has fewer torches");
});

test("scene-mesh: a stair up is a flight of steps rising into the wall", () => {
    const build = (c) => meshBuilder({ kind: "dungeon", rows: ["###" + c + "###", "#E....#", "#######"] });
    // the tops drawn within the stair's own cell, by how far into the rock
    const tops = (mesh) => {
        const out = new Map();
        for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS) {
            const [x, y, z] = [mesh.vertices[i] / 2.8, mesh.vertices[i + 1], mesh.vertices[i + 2] / 2.8];
            if (Math.abs(x - 3.17) < 1e-3 && z > 0.01 && z < 0.99 && y > 0.1 && y < 2.5 && mesh.vertices[i + 4] > 0.9)
                out.set(y.toFixed(2), Math.max(out.get(y.toFixed(2)) || 0, z));
        }
        return [...out].map(([y, z]) => [Number(y), z]).sort((a, b) => a[0] - b[0]);
    };
    for (const c of ["<", "u"]) {
        const steps = tops(build(c));
        assert.ok(steps.length >= 20, `a flight of steps (got ${steps.length})`);
        // each tread lies on a block of its own, a finger behind its edge
        for (let i = 2; i < steps.length; i++)
            assert.ok(steps[i][0] - steps[i - 2][0] < 0.3 && steps[i][1] < steps[i - 2][1], "each a step up, and further in");
    }
    assert.strictEqual(tops(build("#")).length, 0, "plain wall has none");
    const blue = (mesh) => mesh.lanterns.some((l) => l[5] > l[3]);
    assert.ok(blue(build("<")) && !blue(build("u")), "only the way out is lit by the sky");
});

test("scene-mesh: the notice board wears its baked texture", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/scene-mesh.js"), "utf8");
    assert.ok(/import \{[^}]*BAKED_PROPS[^}]*\} from "\.\/models\.js/.test(src), "the list of baked props is imported");
    assert.ok(src.includes("baked ? v[k + 6] : 0, baked ? v[k + 7] : 0"), "a baked prop hands on its place on the sheet");
    const buf = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/models/prop_notice_board.bin"));
    // its own tile is the last: a quarter across from the right, a fifth down from the bottom
    for (let v = 0, n = buf.readUInt32LE(8); v < n; v++) {
        const u = buf.readFloatLE(16 + v * 64 + 24), w = buf.readFloatLE(16 + v * 64 + 28);
        assert.ok(u >= 0.75 && u <= 1 && w >= 0.8 && w <= 1, `vertex ${v} is on the board's tile (${u}, ${w})`);
    }
});

test("clips: nobody hangs from the ceiling: knees and elbows bend at rest", () => {
    const dir = path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/models");
    const people = fs.readdirSync(dir).filter((f) => /^(party|npc)_.*\.bin$/.test(f));
    assert.ok(people.length >= 11, "the party and the townspeople");
    // bones: 3 4 upper arms, 10 11 forearms, 5 6 thighs, 8 9 shins
    const JOINTS = [[3, 10, "left elbow"], [4, 11, "right elbow"], [5, 8, "left knee"], [6, 9, "right knee"]];
    for (const f of people) {
        const buf = fs.readFileSync(path.join(dir, f));
        let off = 16 + buf.readUInt32LE(8) * 104 + buf.readUInt32LE(12) * 4;
        const bones = buf.readUInt32LE(off), clips = buf.readUInt32LE(off + 4);
        off += 8;
        let idle = null;
        for (let c = 0; c < clips; c++) {
            const nl = buf.readUInt8(off), name = buf.toString("utf8", off + 1, off + 1 + nl);
            off += 1 + nl + 4;
            const nf = buf.readUInt32LE(off); off += 8;
            if (name === "idle") idle = { off, nf };
            off += nf * bones * 28;
        }
        assert.ok(idle, `${f}: idles`);
        // the angle between two bones' turns
        const bend = (fr, a, b) => {
            const q = (k) => [0, 1, 2, 3].map((i) => buf.readFloatLE(idle.off + (fr * bones + k) * 28 + i * 4));
            const [p, r] = [q(a), q(b)];
            return 2 * Math.acos(Math.min(1, Math.abs(p.reduce((s, v, i) => s + v * r[i], 0)))) * 180 / Math.PI;
        };
        for (let fr = 0; fr < idle.nf; fr += 5)
            for (const [upper, lower, what] of JOINTS)
                assert.ok(bend(fr, upper, lower) > 8, `${f}: ${what} is bent at frame ${fr} (${bend(fr, upper, lower).toFixed(1)})`);
    }
});

test("scene-mesh: a ladder climbs to a ceiling hatch, and its gallery end rises from a floor hatch", () => {
    const rows = ["#######", "#E..U.#", "#######", "#.U.T.#", "#######"];
    const mesh = meshBuilder({ kind: "dungeon", rows });
    const topAt = (cx, cz) => {
        let top = 0;
        for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS) {
            const x = mesh.vertices[i] / 2.8, z = mesh.vertices[i + 2] / 2.8, m = mesh.vertices[i + 12];
            if (x > cx + 0.25 && x < cx + 0.75 && z > cz + 0.4 && z < cz + 0.6 && (m === 3)) top = Math.max(top, mesh.vertices[i + 1]);
        }
        return top;
    };
    assert.ok(topAt(4, 1) > 3.0, "the low end's rails run up to the ceiling");
    assert.ok(topAt(2, 3) > 0.9 && topAt(2, 3) < 1.3, "the gallery end's rails stand out of its floor");
});

test("webgpu3d: moving scenery follows its bone, a climb can fade the view, and each has its sound", () => {
    const src = rendererSource();
    assert.ok(src.includes("v.mat.w <= 0.001 && v.skinIdx.x > 0.5"), "the vertex shader moves rigged scenery");
    assert.ok(src.includes("c *= 1.0 - clamp(post.y, 0.0, 1.0);"), "the post pass fades to black");
    assert.ok(src.includes('if (fxName === "climb") climbing = true;'), "a climb event starts the climb");
    for (const name of ["lever", "seal", "sealed", "climb", "door", "gate", "spin"])
        assert.ok(src.includes(`} else if (name === "${name}") {`), `the ${name} event has its own sound`);
    assert.ok(src.includes("trackMechanisms(state.mechSeen, mesh.anim, state.time, mesh.shut)"),
        "each mesh carries on what the last one showed");
});

// ---- burdens: a floor dressed for what the chronicle sealed there

const burdenFloor = ["#########", "#E......#", "#.......#", "#...C...#", "#.......#", "#......>#", "#########"];
const fingerprint = (m) => {
    let h = 0;
    for (let i = 0; i < m.vertices.length; i++) h = (h * 31 + Math.round(m.vertices[i] * 1000)) | 0;
    return m.vertices.length + ":" + h;
};

test("burdens: each burden dresses its floor its own way, and no burden leaves it as it was", async () => {
    const { BURDEN_SLUGS } = await import("../OnlineResume/wwwroot/webgpu/burdens.js?v=2");
    const plain = meshBuilder({ kind: "dungeon", rows: burdenFloor });
    assert.equal(fingerprint(meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: "" })), fingerprint(plain),
        "an empty burden is the plain floor");
    assert.equal(fingerprint(meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: "no-such-thing" })), fingerprint(plain),
        "an unknown burden is the plain floor");
    const prints = new Set();
    for (const slug of BURDEN_SLUGS) {
        const m = meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: slug });
        assert.ok(m.vertices.length > plain.vertices.length, `${slug} adds its own marks`);
        assert.equal(fingerprint(meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: slug })), fingerprint(m),
            `${slug} dresses the same floor the same way every time`);
        prints.add(fingerprint(m));
    }
    assert.equal(prints.size, BURDEN_SLUGS.length, "no two burdens look alike");
    const trail = { kind: "trail", rows: ["#########", "###....>#", "#HE.....#", "#########"] };
    assert.equal(fingerprint(meshBuilder({ ...trail, burden: "rust-choir" })), fingerprint(meshBuilder(trail)),
        "the surface is never dressed");
});

test("burdens: the stone takes the burden's tint, and the Unlit Flock keeps it dark", () => {
    const wallColour = (m) => {
        // the colour of the first wall-face vertex: stone, facing sideways, at the top
        for (let i = 0; i < m.vertices.length; i += VERTEX_FLOATS)
            if (m.vertices[i + 12] === 0 && Math.abs(m.vertices[i + 4]) < 0.1 && Math.abs(m.vertices[i + 1] - 3.2) < 1e-6)
                return [m.vertices[i + 8], m.vertices[i + 9], m.vertices[i + 10]];
        return null;
    };
    const plain = meshBuilder({ kind: "dungeon", rows: burdenFloor });
    const ash = meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: "ash-parliament" });
    assert.ok(wallColour(plain) && wallColour(ash), "the walls are found");
    assert.ok(wallColour(ash)[0] < wallColour(plain)[0] * 0.8, "the Ash Parliament's stone is charred");
    const unlit = meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: "unlit-flock" });
    assert.ok(plain.torches.length >= 4, "the plain floor has its torches");
    assert.ok(unlit.torches.length < plain.torches.length / 2, "the Unlit Flock leaves few torches burning");
    const drowned = meshBuilder({ kind: "dungeon", rows: burdenFloor, burden: "drowned-saint" });
    let water = 0;
    for (let i = 0; i < drowned.vertices.length; i += VERTEX_FLOATS) if (drowned.vertices[i + 12] === 17) water++;
    assert.ok(water > 0, "the Drowned Saint's floor stands in water");
});

test("burdens: the widest floor stays inside the vertex budget however it is dressed", async () => {
    const { BURDEN_SLUGS } = await import("../OnlineResume/wwwroot/webgpu/burdens.js?v=2");
    // 39 x 29, the widest floor the game makes, all rooms and pillars: as
    // many open cells and wall faces as a floor can have.
    const rows = [];
    for (let y = 0; y < 29; y++) {
        let r = "";
        for (let x = 0; x < 39; x++)
            r += (x === 0 || y === 0 || x === 38 || y === 28 || (x % 3 === 0 && y % 3 === 0)) ? "#" : ".";
        rows.push(r);
    }
    rows[1] = "#E" + rows[1].slice(2);
    for (const slug of ["", ...BURDEN_SLUGS]) {
        const m = meshBuilder({ kind: "dungeon", rows, burden: slug });
        assert.ok(m.vertices.length / VERTEX_FLOATS < 500000, `${slug || "plain"}: ${m.vertices.length / VERTEX_FLOATS} vertices`);
        assert.ok(m.indices.length < 1350000, `${slug || "plain"}: ${m.indices.length} indices`);
    }
});

test("webgpu3d: a floor's burden reaches its mesh and rebuilds it when it changes", () => {
    const src = rendererSource();
    assert.ok(src.includes('"|" + leakKey + "|" + state.burden + "|"'), "the burden is part of the mesh key");
    assert.ok(src.includes("burden: state.burden"), "the burden is handed to the mesh builder");
    const razor = fs.readFileSync(new URL("../OnlineResume.Client/Components/VaultGame.razor", import.meta.url), "utf8");
    assert.ok(razor.includes("burden = scene.Burden,"), "the game page passes the scene's burden on");
});

test("burdens: every burden has its own air, set below ground only, and a battle keeps its floor's", async () => {
    const { BURDEN_SLUGS, BURDEN_AIR } = await import("../OnlineResume/wwwroot/webgpu/burdens.js?v=2");
    const fogs = new Set();
    for (const slug of BURDEN_SLUGS) {
        const air = BURDEN_AIR[slug];
        assert.ok(air && air.sky.length === 3 && air.horizon.length === 3 && air.fog.length === 3, `${slug} has its air`);
        assert.ok(air.density > 0 && air.density < 0.2 && air.hemi > 0 && air.hemi <= 1, `${slug}'s air is in range`);
        fogs.add(air.fog.join(","));
    }
    assert.equal(fogs.size, BURDEN_SLUGS.length, "no two burdens share a fog");
    const src = rendererSource();
    assert.ok(src.includes("const air = !town && !trail ? BURDEN_AIR[state.burden] : null;"), "the air is the floor's, below ground only");
    assert.ok(src.includes('if (!String(sceneKind).startsWith("battle"))'), "a battle keeps the burden of its floor");
    assert.ok(src.includes("state.torchColour = mesh.torchColour || null;"), "a burden's torches burn its colour");
});

// ---------------------------------------------------------------- omens

const omensModule = () => import("../OnlineResume/wwwroot/webgpu/omens.js?v=2");
// Where a bone takes a point (column-major mat4, as the shader reads it).
const boneApply = (m, p) => [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
const near3 = (a, b, eps = 1e-4) => a.every((v, i) => Math.abs(v - b[i]) < eps);
// A view from (x, z) looking toward (tx, tz).
const viewAt = (x, z, tx, tz) => {
    const d = Math.hypot(tx - x, tz - z);
    return { x, z, fx: (tx - x) / d, fz: (tz - z) / d };
};
const omenInst = (type, parts) => ({ kind: "omen", type, key: "f:omen:" + type, parts });
// The 39 x 29 floor of rooms and pillars: room for every omen to be placed.
const wideFloor = (() => {
    const rows = [];
    for (let y = 0; y < 29; y++) {
        let r = "";
        for (let x = 0; x < 39; x++)
            r += (x === 0 || y === 0 || x === 38 || y === 28 || (x % 3 === 0 && y % 3 === 0)) ? "#" : ".";
        rows.push(r);
    }
    rows[1] = "#E" + rows[1].slice(2);
    return rows;
})();

test("omens: a bone can shrink a part about its pivot, and a part is in view only ahead", async () => {
    const { inView, yawBetween } = await omensModule();
    const m = boneMatrix({ pivot: [1, 2, 3], scale: [1, 0.5] }, 1);
    assert.ok(near3(boneApply(m, [1, 2, 3]), [1, 2, 3]), "the pivot stays put");
    assert.ok(near3(boneApply(m, [3, 2, 3]), [2, 2, 3]), "a point twice as near the pivot");
    assert.ok(near3(boneApply(boneMatrix({ pivot: [1, 2, 3], scale: [1, 0.5] }, 0), [3, 2, 3]), [3, 2, 3]), "unscaled at the start");
    const v = viewAt(0, 0, 0, -1);
    assert.ok(inView(v, [0, -5]), "straight ahead is in view");
    assert.ok(!inView(v, [0, 5]), "behind is not");
    assert.ok(!inView(v, [5, 0]), "square to one side is not");
    assert.ok(!inView(v, [0, -30]), "too far ahead is not");
    // yawBetween's angle, about +y, turns its first direction onto its second
    for (const [a, b] of [[[1, 0], [0, 1]], [[0, -1], [1, 0]], [[1, 0], [-1, 0.001]], [[0.6, 0.8], [-0.8, 0.6]]]) {
        const p = boneApply(boneMatrix({ pivot: [0, 0, 0], axis: [0, 1, 0], from: yawBetween(a[0], a[1], b[0], b[1]), to: 0 }, 0), [a[0], 0, a[1]]);
        const n = Math.hypot(b[0], b[1]);
        assert.ok(near3(p, [b[0] / n, 0, b[1] / n], 1e-3), `turns ${a} onto ${b}: ${p}`);
    }
});

test("omens: the torch ahead goes out as the party nears it, and lights again once they are past", async () => {
    const { trackOmens, stepOmens, omenBones, SNUFF_NEAR, SNUFF_FAR, SNUFF_SECONDS } = await omensModule();
    const seen = new Map();
    const inst = omenInst("snuff", [{ pos: [10, 0], y: 1.8, torch: 3 }]);
    trackOmens(seen, [inst]);
    let out = stepOmens(seen, [inst], 0, viewAt(10 + SNUFF_NEAR + 2, 0, 10, 0));
    assert.equal(out.torch.get(3), 1, "far off, the torch burns");
    assert.deepEqual(out.sounds, [], "and nothing is heard");
    out = stepOmens(seen, [inst], 1, viewAt(10 + SNUFF_NEAR - 0.5, 0, 10, 0));
    assert.deepEqual(out.sounds, ["snuff"], "near it, it is heard going out");
    out = stepOmens(seen, [inst], 1 + SNUFF_SECONDS + 0.01, viewAt(10 + SNUFF_NEAR - 1, 0, 10, 0));
    assert.equal(out.torch.get(3), 0, "and it is out");
    assert.deepEqual(out.sounds, [], "once");
    const flame = boneApply(omenBones(inst, 1 + SNUFF_SECONDS + 0.01)[0], [10, 2.2, 0]);
    assert.ok(Math.abs(flame[1] - 1.8) < 0.02, "its flame has shrunk to the cup");
    out = stepOmens(seen, [inst], 3, viewAt(10 - SNUFF_FAR - 1, 0, 0, 0));
    assert.equal(out.torch.get(3), 0, "just past, it stays out");
    out = stepOmens(seen, [inst], 6, viewAt(10 - SNUFF_FAR - 1, 0, 0, 0));
    out = stepOmens(seen, [inst], 6 + SNUFF_SECONDS + 0.01, viewAt(10 - SNUFF_FAR - 1, 0, 0, 0));
    assert.equal(out.torch.get(3), 1, "well past and a while after, it burns again");
    // a rebuilt mesh's torch under the same key remembers
    const again = omenInst("snuff", [{ pos: [10, 0], y: 1.8, torch: 3 }]);
    trackOmens(seen, [again]);
    assert.equal(again.st, inst.st, "the rebuilt floor's torch has the same state");
});

test("omens: a head turns toward the party only while nobody looks at it", async () => {
    const { trackOmens, stepOmens, omenBones } = await omensModule();
    const seen = new Map();
    // a head at (0, 0) whose face looks along +x
    const inst = omenInst("follow", [{ pos: [0, 0], y: 1.4, face: 0 }]);
    trackOmens(seen, [inst]);
    const facing = () => {
        const m = omenBones(inst, 0)[0];
        const p = boneApply(m, [1, 1.4, 0]);
        return [p[0], p[2]];
    };
    stepOmens(seen, [inst], 0, viewAt(0, 6, 0, 0));
    assert.ok(near3(facing(), [1, 0]), "watched, it keeps looking where it looked");
    stepOmens(seen, [inst], 1, viewAt(0, 6, 0, 12));
    assert.ok(near3(facing(), [0, 1], 1e-3), "turn away, and it looks at the party");
    stepOmens(seen, [inst], 2, viewAt(6, 0, 12, 0));
    assert.ok(near3(facing(), [1, 0], 1e-3), "and follows while the party's back is turned");
    stepOmens(seen, [inst], 3, viewAt(-6, 0, 0, 0));
    assert.ok(near3(facing(), [1, 0], 1e-3), "look back, and it has not moved while watched");
});

test("omens: the machine's gears all turn a tooth together, once, then rest", async () => {
    const { trackOmens, stepOmens, omenBones, TURN_NEAR, TURN_SECONDS, TURN_STEP, TURN_REST } = await omensModule();
    const seen = new Map();
    const inst = omenInst("turn", [{ pos: [0, 0], y: 3 }, { pos: [20, 0], y: 3 }]);
    trackOmens(seen, [inst]);
    const spoke = (b, now) => boneApply(omenBones(inst, now)[b], [inst.parts[b].pos[0] + 1, 3, 0]);
    let out = stepOmens(seen, [inst], 0, viewAt(TURN_NEAR + 2, 0, 0, 0));
    assert.deepEqual(out.sounds, [], "still, far off");
    assert.ok(near3(spoke(0, 0), [1, 3, 0]), "the gear is where it was made");
    out = stepOmens(seen, [inst], 1, viewAt(TURN_NEAR - 1, 0, 0, 0));
    assert.deepEqual(out.sounds, ["clunk"], "near one gear, the machine turns, and is heard");
    const a = TURN_STEP;
    assert.ok(near3(spoke(0, 1 + TURN_SECONDS), [Math.cos(a), 3, -Math.sin(a)], 1e-3), "this gear has turned a tooth");
    assert.ok(near3(spoke(1, 1 + TURN_SECONDS), [20 + Math.cos(a), 3, -Math.sin(a)], 1e-3), "and the far one with it");
    out = stepOmens(seen, [inst], 2, viewAt(TURN_NEAR - 1, 0, 0, 0));
    assert.deepEqual(out.sounds, [], "it does not turn again at once");
    assert.ok(near3(spoke(0, 5), [Math.cos(a), 3, -Math.sin(a)], 1e-3), "and stays turned");
    out = stepOmens(seen, [inst], 1 + TURN_REST + 1, viewAt(TURN_NEAR - 1, 0, 0, 0));
    assert.deepEqual(out.sounds, ["clunk"], "after its rest it can turn again");
    assert.ok(near3(spoke(0, 2 + TURN_REST + TURN_SECONDS), [Math.cos(2 * a), 3, -Math.sin(2 * a)], 1e-3), "a tooth further on");
});

test("omens: the litter runs for the wall and is gone; the shadow walks only once it is seen", async () => {
    const { trackOmens, stepOmens, omenBones, SCURRY_NEAR, SCURRY_SECONDS, SHADOW_NEAR, SHADOW_SECONDS } = await omensModule();
    const seen = new Map();
    const run = omenInst("scurry", [{ pos: [0, 0], move: [2, 0] }, { pos: [0.2, 0], move: [1.8, 0] }]);
    const walk = omenInst("shadow", [{ pos: [0, 10], move: [2.8, 0] }]);
    trackOmens(seen, [run, walk]);
    let out = stepOmens(seen, [run, walk], 0, viewAt(0, -SCURRY_NEAR - 1, 0, 0));
    assert.deepEqual(out.sounds, [], "nothing stirs at a distance");
    assert.ok(near3(boneApply(omenBones(run, 0)[0], [0, 0.1, 0]), [0, 0.1, 0]), "the litter huddles where it was");
    out = stepOmens(seen, [run, walk], 1, viewAt(0, -SCURRY_NEAR + 1, 0, 0));
    assert.deepEqual(out.sounds, ["scurry"], "come near and it runs");
    const mid = boneApply(omenBones(run, 1 + SCURRY_SECONDS * 0.4)[0], [0, 0.1, 0]);
    assert.ok(mid[0] > 0.5 && mid[0] < 2, "running for the wall");
    const done = boneApply(omenBones(run, 1 + SCURRY_SECONDS + 0.2)[0], [0.05, 0.1, 0]);
    assert.ok(done[1] < 0, "gone into the crack at the wall's foot");
    out = stepOmens(seen, [run, walk], 9, viewAt(0, 0, 0, -1));
    assert.deepEqual(out.sounds, [], "it runs only once");
    // the shadow: near but not looked at, it waits
    out = stepOmens(seen, [run, walk], 10, viewAt(0, 10 - SHADOW_NEAR + 2, 0, -20));
    assert.deepEqual(out.sounds, [], "unseen, the shadow waits");
    out = stepOmens(seen, [run, walk], 11, viewAt(0, 10 - SHADOW_NEAR + 2, 0, 10));
    assert.deepEqual(out.sounds, ["breath"], "seen, it goes");
    const head = boneApply(omenBones(walk, 11 + SHADOW_SECONDS * 0.6)[0], [0, 1.6, 10]);
    assert.ok(head[0] > 0.3 && head[0] < 2.8, "walking on along the wall");
    const gone = boneApply(omenBones(walk, 11 + SHADOW_SECONDS + 0.1)[0], [0, 1.6, 10]);
    assert.ok(gone[1] < 0.05, "and gone");
});

test("omens: the dark passenger goes off along the wall when it is looked at, until the time it stays", async () => {
    const { trackOmens, stepOmens, omenBones, SHADE_NEAR, SHADE_SECONDS } = await omensModule();
    const seen = new Map();
    const goes = omenInst("shade", [{ pos: [0, 10], move: [2.8, 0], stays: false }]);
    const stays = { ...omenInst("shade", [{ pos: [0, 10], move: [2.8, 0], stays: true }]), key: "stays" };
    trackOmens(seen, [goes, stays]);
    let out = stepOmens(seen, [goes], 0, viewAt(0, 10 - SHADE_NEAR - 1, 0, 10));
    assert.deepEqual(out.sounds, [], "far off it only stands there");
    out = stepOmens(seen, [goes], 1, viewAt(0, 10 - SHADE_NEAR + 1, 0, -20));
    assert.deepEqual(out.sounds, [], "nor does it stir behind them");
    out = stepOmens(seen, [goes], 2, viewAt(0, 10 - SHADE_NEAR + 1, 0, 10));
    assert.deepEqual(out.sounds, ["breath"], "near and looked at, it breathes");
    assert.ok(near3(boneApply(omenBones(goes, 2.2)[0], [0, 1.9, 10]), [0, 1.9, 10]), "is still a moment");
    const head = boneApply(omenBones(goes, 2.35 + SHADE_SECONDS * 0.7)[0], [0, 1.9, 10]);
    assert.ok(head[0] > 0.5 && head[0] < 2.8 && head[2] === 10, "goes off along the wall");
    assert.ok(boneApply(omenBones(goes, 2.4 + SHADE_SECONDS)[0], [0, 1.9, 10])[1] < 0.05, "and is gone");
    const tall = (d) => { stepOmens(seen, [stays], 9, viewAt(0, 10 - d, 0, 10)); return boneApply(omenBones(stays, 20)[0], [0, 2, 10]); };
    assert.ok(near3(tall(SHADE_NEAR + 1), [0, 2, 10]), "the time it stays, it does not go");
    assert.ok(tall(4)[1] > 2.05 && tall(2)[1] > tall(4)[1], "and is the taller the nearer they come");
});

test("floor: the dark passenger is on the wall the scene says, and its going elsewhere builds the floor again", async () => {
    const { walkersKey, townPlaces, townWalkers } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const env = { models: { get: () => undefined, load() {} } };
    const build = (places) => meshBuilder({ kind: "dungeon:hall", rows: wideFloor, places }, env);
    const shades = (m) => m.anim.filter((a) => a.type === "shade");
    assert.equal(shades(build([])).length, 0, "no wall has a shadow of its own accord");
    // the pillar at 6,6, seen from the south
    const m = build([["shade:2:0", 6, 6, 6, 6]]), [one] = shades(m);
    assert.ok(one && shades(m).length === 1, "one wall has it");
    assert.ok(near3([...one.parts[0].pos, 0], [6.5 * 2.8, 7.01 * 2.8, 0], 1e-3), "on the side of the cell it was put");
    assert.equal(one.parts[0].stays, false);
    assert.equal(m.lanterns.length, build([]).lanterns.length + 1, "and there is light on that wall to see it by");
    assert.equal(shades(build([["shade:2:1", 6, 6, 6, 6]]))[0].parts[0].stays, true, "and whether it will go is the game's to say");
    assert.equal(shades(build([["shade:9:1", 6, 6, 6, 6]])).length, 0, "a side there is not has nothing");
    const [rest, walking] = townWalkers([["shade:2:0", 6, 6, 6, 6]]);
    assert.equal(walking.length, 0);
    assert.deepEqual(townPlaces(rest).npcs, [], "it is nobody to talk to");
    assert.notEqual(walkersKey([], [["shade:2:0", 6, 6, 6, 6]]), walkersKey([], [["shade:2:0", 9, 6, 9, 6]]), "elsewhere is another floor to build");
    assert.equal(walkersKey([], [["npc:town-gate", 6, 6, 6, 6]]), "", "but not for those who do not move");
});

test("omens: the pipes swell and sing when the party stands near; the water creeps up while it stays", async () => {
    const { trackOmens, stepOmens, omenBones, HUM_NEAR, HUM_SECONDS, HUM_REST, RISE_SECONDS, RISE_METRES } = await omensModule();
    const seen = new Map();
    const hum = omenInst("hum", [{ pos: [0, 0], lantern: 5 }]);
    const rise = omenInst("rise", [{ pos: [0, 0] }]);
    trackOmens(seen, [hum, rise]);
    let out = stepOmens(seen, [hum, rise], 0, viewAt(HUM_NEAR + 1, 0, 0, 0));
    assert.equal(out.lantern.get(5), 1, "quiet, far off");
    out = stepOmens(seen, [hum, rise], 1, viewAt(HUM_NEAR - 1, 0, 0, 0));
    assert.deepEqual(out.sounds, ["hum"], "near, the iron sings");
    out = stepOmens(seen, [hum, rise], 1 + HUM_SECONDS / 2, viewAt(HUM_NEAR - 1, 0, 0, 0));
    assert.ok(out.lantern.get(5) > 2, "and its heat swells with the note");
    assert.deepEqual(out.sounds, [], "one note at a time");
    out = stepOmens(seen, [hum, rise], 1 + HUM_SECONDS + 0.1, viewAt(HUM_NEAR - 1, 0, 0, 0));
    assert.equal(out.lantern.get(5), 1, "and dies back");
    out = stepOmens(seen, [hum, rise], 2 + HUM_REST, viewAt(HUM_NEAR - 1, 0, 0, 0));
    assert.deepEqual(out.sounds, ["hum"], "and sings again after a rest");
    const level = (now) => boneApply(omenBones(rise, now)[0], [0, 0.03, 0])[1];
    assert.ok(Math.abs(level(0) - 0.03) < 1e-6, "the water stands where it was laid at first");
    assert.ok(Math.abs(level(RISE_SECONDS / 2) - (0.03 + RISE_METRES / 2)) < 1e-4, "higher, the longer the party stays");
    assert.ok(Math.abs(level(RISE_SECONDS * 3) - (0.03 + RISE_METRES)) < 1e-4, "and no higher than an inch or so more");
});

test("omens: every burden puts its own omens on its floor, their parts drawn on their bones", async () => {
    const { BURDEN_SLUGS } = await import("../OnlineResume/wwwroot/webgpu/burdens.js?v=2");
    const want = {
        "rust-choir": ["hum"], "pale-brood": ["scurry"], "drowned-saint": ["follow", "rise"],
        "ash-parliament": ["follow"], "hollow-engine": ["turn"], "unlit-flock": ["snuff", "shadow"],
    };
    assert.deepEqual(Object.keys(want).sort(), [...BURDEN_SLUGS].sort(), "every burden is checked");
    const plain = meshBuilder({ kind: "dungeon", rows: wideFloor });
    assert.equal(plain.anim.filter((a) => a.kind === "omen").length, 0, "an unburdened floor has none");
    for (const slug of BURDEN_SLUGS) {
        const m = meshBuilder({ kind: "dungeon", rows: wideFloor, burden: slug });
        const omens = m.anim.filter((a) => a.kind === "omen");
        const types = new Set(omens.map((o) => o.type));
        for (const t of want[slug]) assert.ok(types.has(t), `${slug} has its ${t}`);
        assert.ok(m.anim.length <= 32, `${slug} keeps inside the animation slots`);
        for (const o of omens) {
            assert.ok(o.parts.length > 0 && o.parts.length <= 14, `${slug} ${o.type}: ${o.parts.length} parts`);
            assert.ok(new Set(omens.map((x) => x.key)).size === omens.length, `${slug}: each omen has its own key`);
            if (o.type === "hum" || o.type === "rise") continue;	// a light, and one bone for all the water
            // every part has vertices on its bone
            const slot = m.anim.indexOf(o) + 1;
            const onBone = new Set();
            for (let v = 0; v < m.skin.length; v += 10) if (m.skin[v] === slot) onBone.add(m.skin[v + 1]);
            for (let b = 0; b < o.parts.length; b++) assert.ok(onBone.has(b), `${slug} ${o.type}: part ${b} is drawn on its bone`);
        }
        const torchOmens = omens.filter((o) => o.type === "snuff").flatMap((o) => o.parts.map((p) => p.torch));
        if (slug === "unlit-flock")
            assert.deepEqual(torchOmens.sort((a, b) => a - b), m.torches.map((_, i) => i).slice(0, torchOmens.length),
                "each burning torch of the Unlit Flock can go out");
        const lanterns = omens.filter((o) => o.type === "hum").flatMap((o) => o.parts.map((p) => p.lantern));
        for (const l of lanterns) assert.ok(l >= 0 && l < m.lanterns.length, "a singing pipe names its glow");
    }
});

test("webgpu3d: omens run every frame, dim the lights they put out, and each has its sound and motes", () => {
    const src = rendererSource();
    assert.ok(src.includes("state.omenLight = stepOmens(state.omenSeen, animInstances, state.time,"), "omens step each frame");
    assert.ok(src.includes("trackOmens(state.omenSeen, mesh.anim);"), "a rebuilt mesh keeps what its omens did");
    assert.ok(src.includes('if (inst.kind === "omen")'), "omens move their bones");
    assert.ok(src.includes(".filter((x) => x.d < 11 && x.k > 0.02)"), "a torch put out gives no light");
    assert.ok(src.includes("intensity: (l.length >= 7 ? l[6] : 3.0) * k,"), "a singing pipe's glow swells");
    const omens = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/omens.js"), "utf8");
    const sfx = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/retro-sfx.js"), "utf8");
    const names = [...omens.matchAll(/out\.sounds\.push\("([a-z]+)"\)/g)].map((m) => m[1]);
    assert.ok(names.length >= 5, "omens make sounds");
    for (const n of names) assert.ok(sfx.includes(`name === "${n}"`), `the ${n} is heard`);
    const shaders = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/shaders.js"), "utf8");
    assert.ok(shaders.includes("omen: vec4f,"), "the shader is told the floor's burden");
    for (let b = 1; b <= 6; b++) assert.ok(shaders.includes(`burden == ${b}`), `burden ${b} has its own motes`);
    assert.ok(src.includes("size: 640,") && src.includes("new Float32Array(160)"), "the uniforms have room for it");
});

test("scene-mesh: a notice is nailed to the wall beside its cell, with a candle to read it by", () => {
    const rows = ["#######", "#..N..#", "#.....#", "#..E..#", "#######"];
    const plain = meshBuilder({ kind: "dungeon", rows: rows.map((r) => r.replace("N", ".")) });
    const m = meshBuilder({ kind: "dungeon", rows });
    assert.ok(m.vertices.length > plain.vertices.length, "the notice is drawn");
    // its sheet: pale plaster on the north wall of cell (3, 1), facing south, at reading height
    let sheet = 0;
    for (let i = 0; i < m.vertices.length; i += VERTEX_FLOATS) {
        const x = m.vertices[i], y = m.vertices[i + 1], z = m.vertices[i + 2];
        if (m.vertices[i + 12] === 2 && m.vertices[i + 5] > 0.9 && y > 1.1 && y < 1.8 &&
            x > 3.3 * 2.8 && x < 3.7 * 2.8 && z > 1.0 * 2.8 && z < 1.05 * 2.8) sheet++;
    }
    assert.ok(sheet >= 4, `the sheet faces the room from its wall (${sheet} vertices)`);
    const candle = m.lanterns.find((l) => Math.abs(l[0] - 3.5 * 2.8) < 0.1 && l[2] > 1.0 * 2.8 && l[2] < 1.5 * 2.8);
    assert.ok(candle, "a candle burns below it");
    assert.ok(!plain.lanterns.some((l) => Math.abs(l[0] - 3.5 * 2.8) < 0.1 && l[2] > 1.0 * 2.8 && l[2] < 1.5 * 2.8),
        "and is the notice's own");
    const sfx = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/retro-sfx.js"), "utf8");
    assert.ok(sfx.includes('name === "notice"'), "reading it is heard");
});

// ---------------------------------------------------------------- the town

// Threshold as the game has it (dungeon_crawler/data/town.tab).
const thresholdRows = (() => {
    const tab = fs.readFileSync(path.resolve(import.meta.dirname, "../../dungeon_crawler/data/town.tab"), "utf8");
    return tab.match(/map="([^"]*)"/)[1].split("&#10;");
})();

test("town-trouble: each trouble dresses the town its own way, and the board stands in every town", async () => {
    const { TOWN_TROUBLES } = await import("../OnlineResume/wwwroot/webgpu/town-trouble.js?v=2");
    assert.ok(thresholdRows.length === 15 && thresholdRows.some((r) => r.includes("K")), "the town map has its board");
    const plain = meshBuilder({ kind: "town", rows: thresholdRows });
    assert.equal(fingerprint(meshBuilder({ kind: "town", rows: thresholdRows, town: "" })), fingerprint(plain), "no trouble is the town as it was");
    assert.equal(fingerprint(meshBuilder({ kind: "town", rows: thresholdRows, town: "no-such" })), fingerprint(plain), "an unknown trouble too");
    const prints = new Set();
    for (const slug of TOWN_TROUBLES) {
        const m = meshBuilder({ kind: "town", rows: thresholdRows, town: slug });
        assert.notEqual(fingerprint(m), fingerprint(plain), `${slug} shows`);
        assert.equal(fingerprint(meshBuilder({ kind: "town", rows: thresholdRows, town: slug })), fingerprint(m), `${slug} the same each time`);
        prints.add(fingerprint(m));
    }
    assert.equal(prints.size, TOWN_TROUBLES.length, "no two troubles look alike");
    const floor = ["#######", "#..N..#", "#.....#", "#..E..#", "#######"];
    assert.equal(fingerprint(meshBuilder({ kind: "dungeon", rows: floor, town: "flood" })), fingerprint(meshBuilder({ kind: "dungeon", rows: floor })),
        "only the town has a town's trouble");
    // the board: papered timber standing free, its notices to the stair, a
    // lantern lit on each post
    const ky = thresholdRows.findIndex((r) => r.includes("K")), kx = thresholdRows[ky].indexOf("K");
    const ey = thresholdRows.findIndex((r) => r.includes("E"));
    const noBoard = meshBuilder({ kind: "town", rows: thresholdRows.map((r) => r.replace("K", ".")) });
    assert.ok(plain.vertices.length > noBoard.vertices.length, "the board is drawn");
    assert.equal(plain.lanterns.length, noBoard.lanterns.length + 2, "with two lanterns of its own");
    let paper = 0;
    for (let i = 0; i < plain.vertices.length; i += VERTEX_FLOATS) {
        const x = plain.vertices[i] / 2.8, y = plain.vertices[i + 1], z = plain.vertices[i + 2] / 2.8;
        if (plain.vertices[i + 12] === 2 && plain.vertices[i + 5] * (ey >= ky ? 1 : -1) > 0.9 &&
            x > kx && x < kx + 1 && z > ky + 0.4 && z < ky + 0.6 && y > 0.9 && y < 2.1) paper++;
    }
    assert.ok(paper >= 20, `its notices face the stair (${paper})`);
});

test("town-trouble: blue lamps burn blue, glass and light; wolves and the voice are heard; ash falls", async () => {
    const { BLUE_LAMP } = await import("../OnlineResume/wwwroot/webgpu/town-trouble.js?v=2");
    const plain = meshBuilder({ kind: "town", rows: thresholdRows });
    const blue = meshBuilder({ kind: "town", rows: thresholdRows, town: "blue-lamps" });
    const isBlue = (l) => l[3] === BLUE_LAMP[0] && l[4] === BLUE_LAMP[1] && l[5] === BLUE_LAMP[2];
    const nBlue = blue.lanterns.filter(isBlue).length;
    assert.ok(nBlue > 0 && nBlue < blue.lanterns.length, `half the lamps burn blue (${nBlue} of ${blue.lanterns.length})`);
    assert.equal(plain.lanterns.filter(isBlue).length, 0, "and none do in a town without the trouble");
    let blueGlass = 0;
    for (let i = 0; i < blue.vertices.length; i += VERTEX_FLOATS)
        if (blue.vertices[i + 12] === 7 && Math.abs(blue.vertices[i + 8] - BLUE_LAMP[0]) < 1e-6 && Math.abs(blue.vertices[i + 10] - BLUE_LAMP[2]) < 1e-6) blueGlass++;
    assert.ok(blueGlass > 0, "their glass is blue too");
    for (const [slug, sound] of [["wolves", "howl"], ["sealed-voice", "voice"]]) {
        const m = meshBuilder({ kind: "town", rows: thresholdRows, town: slug });
        const calls = m.anim.filter((a) => a.kind === "omen" && a.type === "call");
        assert.equal(calls.length, 1, `${slug} is heard`);
        assert.equal(calls[0].sound, sound, `as the ${sound}`);
        assert.ok(calls[0].parts.length === 1, "from one place");
    }
    assert.equal(meshBuilder({ kind: "town", rows: thresholdRows, town: "ash-well" }).motes, "ash", "ash falls on the town whose well is ash");
    const { trackOmens, stepOmens, CALL_NEAR, CALL_REST } = await omensModule();
    const seen = new Map();
    const call = { kind: "omen", type: "call", key: "t:call", sound: "howl", parts: [{ pos: [0, 0] }] };
    trackOmens(seen, [call]);
    assert.deepEqual(stepOmens(seen, [call], 0, viewAt(CALL_NEAR + 1, 0, 0, 0)).sounds, [], "far off, nothing");
    assert.deepEqual(stepOmens(seen, [call], 1, viewAt(CALL_NEAR - 1, 0, 0, 0)).sounds, ["howl"], "near, it is heard");
    assert.deepEqual(stepOmens(seen, [call], 2, viewAt(CALL_NEAR - 1, 0, 0, 0)).sounds, [], "once");
    assert.deepEqual(stepOmens(seen, [call], 2 + CALL_REST, viewAt(CALL_NEAR - 1, 0, 0, 0)).sounds, ["howl"], "and again after a while");
    const src = rendererSource();
    assert.ok(src.includes('"|" + (state.townTrouble || "")'), "the trouble is part of the mesh key");
    assert.ok(src.includes('town: state.townTrouble || ""'), "and handed to the builder");
    assert.ok(src.includes('if (town && state.motes === "ash")'), "the ash reaches the motes");
    const sfx = fs.readFileSync(path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/retro-sfx.js"), "utf8");
    for (const n of ["howl", "voice"]) assert.ok(sfx.includes(`name === "${n}"`), `the ${n} has its sound`);
    const razor = fs.readFileSync(new URL("../OnlineResume.Client/Components/VaultGame.razor", import.meta.url), "utf8");
    assert.ok(razor.includes("town = scene.Town,"), "the game page passes the town's trouble on");
});


// A town the game generated (dungeon_crawler game->towngen, seed 77), with
// the places its scene sends.
const GENERATED_TOWN = {"rows": ["#######################", "####.####.G.#####.#####", "####.####...#####.#####", "#..........######.#####", "####.#####.######.#####", "####.#####............#", "####.......##.###.#####", "#....#####.##.###.#####", "####.##..S...R###.#####", "####.##K......###.#.###", "#.....................#", "####.##.O.....#.##.####", "####.##A.....W#.##..###", "#....#.###.........####", "####.......####.##....#", "####.#####.####.##.####", "####.#####.####.##.####", "#.........E...........#", "#######################"], "places": [["barn", 18, 2, 19, 3], ["npc:town", 11, 9, 11, 9], ["well", 8, 11, 8, 11], ["npc:town-inn", 12, 8, 12, 8], ["npc:town-shop", 10, 8, 10, 8], ["hatch", 12, 9, 12, 9], ["square", 7, 8, 13, 12], ["lowstreet", 1, 17, 21, 17], ["stair", 10, 17, 10, 17], ["gate", 10, 1, 10, 1], ["npc:town-gate", 11, 2, 11, 2], ["npc:town-gate", 9, 2, 9, 2]]};

test("vault: whoever lives on a floor stands there, dressed, by a light, on the ground level alone", async () => {
    const { VAULT_LOOK, townWalkers } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const { VAULT_WEAR, PARTS, townLook } = await import("../OnlineResume/wwwroot/webgpu/gear.js?v=5");
    const got = {};
    const models = { get: (n) => got[n], load(n) { (this.asked ||= new Set()).add(n); } };
    const rows = ["##########", "#E.......#", "#........#", "##########"];
    const floor = (places, more = {}) => meshBuilder({ kind: "stair", rows, places, ...more }, { models });
    floor([["npc:ash-pilgrim", 4, 2, 4, 2]]);
    assert.ok(models.asked.has("party_warden"), "a body not yet here is asked for");
    for (const look of Object.values(VAULT_LOOK))
        for (const n of [look.model, "gear_" + look.model.replace("party_", "")]) got[n] ||= await loadModel(n);
    for (const [id, look] of Object.entries(VAULT_LOOK)) {
        const place = ["npc:" + id, 4, 2, 4, 2];
        assert.deepEqual(townWalkers([place]), [[place], []]);
        const m = floor([place]), none = floor([]);
        const who = m.anim.filter((a) => a.kind === "npc");
        assert.equal(who.length, 1, id);
        assert.equal(who[0].walker, id, "they turn to whoever comes near");
        assert.ok(Math.abs(who[0].wx - 4.5 * 2.8) < 1e-6 && Math.abs(who[0].wz - 2.5 * 2.8) < 1e-6, "where the game has them");
        assert.equal(m.lanterns.length, none.lanterns.length + 1, "by a light");
        const body = got[look.model].verts.length;
        const blue = m.indices.filter((v) => m.vertices[v * 16 + 14] % 100 === 20 && m.skin[v * 10 + 8] > 0 &&
            m.vertices[v * 16 + 10] > 0.12 && m.vertices[v * 16 + 10] > m.vertices[v * 16 + 8] * 2.5).length;
        assert.ok(!look.suit || blue < 60, id + " is not seen in a hero's blue: " + blue);
        assert.ok(m.vertices.length > none.vertices.length + body + 5000, "and dressed");
        const gear = new Set(), g = got["gear_" + look.model.replace("party_", "")];
        for (let k = 0; k < g.verts.length; k += 16) gear.add(g.verts[k + 6]);
        for (const part of townLook(look.wear || look.model, look.dyes || 0).keys())
            assert.ok(gear.has(part), id + " wears a " + PARTS[part] + " that their body has");
    }
    assert.deepEqual(Object.keys(VAULT_WEAR).filter((w) => !Object.values(VAULT_LOOK).some((l) => l.wear === w)), []);
    assert.equal(floor([["npc:nobody", 4, 2, 4, 2]]).anim.filter((a) => a.kind === "npc").length, 0, "nobody is made up");
    const two = floor([["npc:stair-warden", 4, 2, 4, 2]], { rows: rows.map((r) => r + r), levels: [[0, 0, 10, 4, 0, 0], [10, 0, 10, 4, 0, 0]] });
    assert.equal(two.anim.filter((a) => a.kind === "npc").length, 1, "not once on every level");
    const src = rendererSource();
    assert.ok(src.includes("(pendingDungeonGrid.places || []).length"), "a body that comes in late is stood in its place");
    assert.ok(src.includes('!state.kind.startsWith("battle") && state.currentRows && state.camera.y < 3.2'), "their speech mark is seen, and not through the floor above");
});

test("town: the old clerk's hair is white, and the water carrier's of the same model is not", async () => {
    // two triangles, one of hair and one of skin, each with its place on the
    // texture; the skin's shares a corner with the hair
    const verts = new Float32Array(5 * 16), skin = new Float32Array(5 * 10).fill(0.5);
    [[1.6, 0.077, 0.032, 0.015], [1.6, 0.060, 0.021, 0.007], [1.5, 0.077, 0.032, 0.015], [1.5, 0.889, 0.636, 0.493], [1.45, 0.889, 0.636, 0.493]]
        .forEach(([y, ...c], i) => { verts[i * 16 + 1] = y; verts.set([...c, 0.92, 15], i * 16 + 8); });
    const env = { models: { get: (n) => (n === "npc_townsfolk_c" ? { verts, skin, indices: new Uint32Array([0, 1, 2, 2, 3, 4]), clips: [{}] } : undefined), load() {} } };
    // each corner drawn: whether the texture paints it, and its own colour
    const drawn = (look) => {
        const m = meshBuilder({ kind: "town", rows: GENERATED_TOWN.rows, places: [], walkers: [{ n: 0, look, x: 5, y: 10 }] }, env);
        assert.equal(m.skin.length / 10, m.vertices.length / 16, "a skin for every corner");
        const at = m.anim.findIndex((a) => a.walker === 0), out = [];
        for (const v of m.indices)
            if (m.vertices[v * 16 + 14] % 100 === 20 && m.vertices[v * 16 + 7] === at && m.vertices[v * 16 + 12] === 15)
                out.push([m.skin[v * 10 + 8] > 0, m.vertices[v * 16 + 8] > 0.5]);
        return out;
    };
    const clerk = drawn(5), carrier = drawn(1);
    assert.deepEqual(clerk.slice(0, 3), [[false, true], [false, true], [false, true]], "white, and not painted over by the texture");
    assert.deepEqual(clerk.slice(3), carrier.slice(3), "nothing else of them is changed");
    assert.ok(carrier.every(([painted]) => painted), "the carrier is as the texture has them");
});

test("town: a generated town stands its people, hangs its cloth and dresses its troubles where its places say", async () => {
    const { rows, places } = GENERATED_TOWN;
    const CELL = 2.8;
    // a stand-in for the model cache: every NPC model, one vertex, with clips
    const one = { verts: new Float32Array(16), indices: new Uint32Array(0), clips: [{}] };
    const env = { models: { get: (n) => (n === "town_kit" ? undefined : one), load() {} } };
    const { townWalkers } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const about = [["walk:0:2:n", 5, 10, 5, 10], ["walk:3:5:o", 9, 13, 9, 13], ["walk:1:99:o", 9, 14, 9, 14]];
    const [rest, walking] = townWalkers([...places, ...about]);
    assert.deepEqual(rest, places, "those who walk about are told apart from the town");
    assert.deepEqual(walking.map((w) => [w.n, w.x, w.y]), [[0, 5, 10], [3, 9, 13]], "and one who looks like nobody is left out");
    assert.deepEqual(townWalkers(undefined), [[], []]);
    const m = meshBuilder({ kind: "town", rows, places, walkers: walking }, env);
    const npcs = m.anim.filter((a) => a.kind === "npc");
    const standing = npcs.filter((a) => a.walker === undefined);
    const wantStand = places.filter((p) => p[0].startsWith("npc:"));
    assert.equal(standing.length, wantStand.length, "one of the town's people for each place");
    for (const p of wantStand)
        assert.ok(standing.some((a) => Math.abs(a.wx - (p[1] + 0.5) * CELL) < 1e-6 && Math.abs(a.wz - (p[2] + 0.5) * CELL) < 1e-6),
            `someone stands at ${p[0]}`);
    const walkers = npcs.filter((a) => a.walker !== undefined);
    assert.deepEqual(walkers.map((a) => [a.walker, a.wx, a.wz]), walking.map((w) => [w.n, (w.x + 0.5) * CELL, (w.y + 0.5) * CELL]),
        "and those who walk about are where the game has them");
    assert.ok(/"\|" \+ walkersKey\(state\.walkers, state\.townPlaces\);/.test(rendererSource()), "a step of theirs does not build the town again");
    assert.ok(m.cloth && m.cloth.pieces.length >= 4, "banners");
    const { MAT_CLOTH } = await import("../OnlineResume/wwwroot/webgpu/mesh-writer.js?v=5");
    const { EMBLEM } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    for (const c of [...m.cloth.pieces, m.cloth.hero]) {
        assert.equal(c.matId, MAT_CLOTH, "a banner is cloth, not roof tiles");
        assert.ok(Object.values(EMBLEM).includes(Math.floor(c.seed)), "with an emblem on it");
    }
    assert.ok(m.cloth.pieces.some((c) => Math.floor(c.seed) === EMBLEM.smiths) && m.cloth.pieces.some((c) => Math.floor(c.seed) === EMBLEM.healers), "each guild its own");
    const gate = places.find((p) => p[0] === "gate");
    assert.ok(Math.abs(m.cloth.hero.x - (gate[1] + 0.5) * CELL) < 1e-6, "the hero banner hangs over the gate");
    assert.ok(m.cloth.pieces.filter((c) => c.wall).length >= 3, "banners on the gate's wall and the square's houses");
    // the well is the town's own, whatever the trouble
    const well = places.find((p) => p[0] === "well");
    const near = (mesh, x, z, r, mat) => {
        let n = 0;
        for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS)
            if ((mat === undefined || mesh.vertices[i + 12] === mat) &&
                Math.hypot(mesh.vertices[i] / CELL - x, mesh.vertices[i + 2] / CELL - z) < r) n++;
        return n;
    };
    assert.ok(near(m, well[1] + 0.5, well[2] + 0.5, 0.4) > 40, "the well stands in the square");
    const noWell = meshBuilder({ kind: "town", rows: rows.map((r) => r.replace("O", ".")), places }, env);
    assert.ok(near(m, well[1] + 0.5, well[2] + 0.5, 0.4) > near(noWell, well[1] + 0.5, well[2] + 0.5, 0.4), "and is drawn for its cell");
    // the troubles, at the places
    const barn = places.find((p) => p[0] === "barn");
    const burned = meshBuilder({ kind: "town", rows, places, town: "burned-barn" }, env);
    const dark = (mesh) => {
        let sum = 0, n = 0;
        for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS) {
            const x = mesh.vertices[i] / CELL, z = mesh.vertices[i + 2] / CELL;
            if (x > barn[1] && x < barn[3] + 1 && z > barn[2] && z < barn[4] + 1 && mesh.vertices[i + 1] > 0.5) {
                sum += mesh.vertices[i + 8] + mesh.vertices[i + 9] + mesh.vertices[i + 10]; n++;
            }
        }
        return n ? sum / n : 1;
    };
    assert.ok(dark(burned) < dark(m) * 0.5, "the barn the town names is the one burned");
    const flood = meshBuilder({ kind: "town", rows, places, town: "flood" });
    const low = places.find((p) => p[0] === "lowstreet");
    let wet = 0;
    for (let i = 0; i < flood.vertices.length; i += VERTEX_FLOATS)
        if (flood.vertices[i + 12] === MAT_IDS.WATER && flood.vertices[i + 2] / CELL > low[2] - 0.01 && flood.vertices[i + 2] / CELL < low[2] + 1.01) wet++;
    assert.ok(wet > 0, "the low street is under water");
    for (const slug of ["wolves", "sealed-voice", "ash-well", "blue-lamps"])
        assert.notEqual(fingerprint(meshBuilder({ kind: "town", rows, places, town: slug }, env)), fingerprint(m), `${slug} shows in a generated town`);
    // a town given no places still builds, its troubles at Threshold's cells
    assert.ok(meshBuilder({ kind: "town", rows: thresholdRows, town: "wolves" }).vertices.length > 0, "a town without places builds");
    const src = rendererSource();
    assert.ok(src.includes("places: state.townPlaces || []"), "the scene's places reach the builder");
    assert.ok(src.includes("state.townCloth ? state.townCloth.pieces"), "and the cloth hangs where the builder says");
    const razor = fs.readFileSync(new URL("../OnlineResume.Client/Components/VaultGame.razor", import.meta.url), "utf8");
    assert.ok(razor.includes("places = scene.Places"), "the game page passes the places on");
});

test("town: its blocks are many houses, and no two neighbours need look alike", async () => {
    const { townHouses } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const { rows } = GENERATED_TOWN;
    const gw = rows[0].length, gh = rows.length;
    const at = (x, y) => (y >= 0 && y < gh && x >= 0 && x < gw ? rows[y][x] : undefined);
    const hb = (a, b) => (((a * 73856093) ^ (b * 19349663)) >>> 0) & 255;
    const H = 3.4;
    const hs = townHouses(at, gw, gh, hb, H);
    const all = hs.list.filter((h) => h.cells.length > 0);
    for (let y = 1; y < gh - 1; y++)
        for (let x = 1; x < gw - 1; x++)
            if (rows[y][x] === "#") assert.ok(hs.at(x, y), `the house cell ${x},${y} belongs to a house`);
    assert.equal(hs.at(0, 0), null, "the town wall is no house");
    assert.ok(all.length >= 25, `a town of many houses (${all.length})`);
    for (const h of all) {
        const along = new Set(h.cells.map(([x, y]) => (h.axis === 0 ? x : y)));
        assert.ok(along.size <= 3, "a house is one to three cells along its block");
        for (const [x, y] of h.cells)
            for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]])
                if ("SWARGK".includes(at(x + dx, y + dy) || "#")) assert.ok(h.h >= H, "a house with a door on it stands two storeys at least");
        if (h.chimney >= 0) assert.ok(h.cells.some(([x, y]) => y * gw + x === h.chimney), "its chimney is on its own roof");
    }
    const kinds = (f) => new Set(all.map(f)).size;
    assert.ok(kinds((h) => h.h) === 3, "houses of one, two and three storeys");
    assert.ok(kinds((h) => h.style) === 4, "all four kinds of house");
    assert.ok(kinds((h) => h.roofKind) === 3, "hipped, ridged and steep roofs");
    assert.ok(kinds((h) => String(h.shutter)) >= 4, "shutters of many colours");
    assert.ok(all.some((h) => h.chimney >= 0) && all.some((h) => h.chimney < 0), "some chimneys, not on every house");
    // next-door houses differ in something you can see
    let same = 0, pairs = 0;
    for (const h of all)
        for (const [x, y] of h.cells)
            for (const [dx, dy] of [[1, 0], [0, 1]]) {
                const o = hs.at(x + dx, y + dy);
                if (!o || o.id === h.id) continue;
                pairs++;
                if (o.h === h.h && o.style === h.style && String(o.roof) === String(h.roof)) same++;
            }
    assert.ok(pairs > 0 && same / pairs < 0.25, `neighbours mostly differ (${same} of ${pairs} alike)`);
    // and the mesh draws the step where a house stands over its neighbour
    const tall = all.find((h) => h.h === 4.4);
    const m = meshBuilder({ kind: "town", rows, places: GENERATED_TOWN.places });
    let high = 0;
    for (let i = 0; i < m.vertices.length; i += VERTEX_FLOATS) {
        const cx = Math.floor(m.vertices[i] / 2.8 - 1e-4), cz = Math.floor(m.vertices[i + 2] / 2.8 - 1e-4);
        if (tall.cells.some(([x, y]) => x === cx && y === cz) && m.vertices[i + 1] > 4.4) high++;
    }
    assert.ok(high > 0, "a three-storey house rises above the rest");
});

// A lamp hangs in the map it lights: inside the floor's bounds, in metres,
// and within a cell of a cell the party can stand in.
function lampsInPlace(mesh, rows) {
    const CELL = 2.8;
    const open = (x, y) => y >= 0 && y < rows.length && x >= 0 && x < rows[y].length && rows[y][x] !== "#";
    return mesh.lanterns.filter((l) => {
        const gx = Math.floor(l[0] / CELL), gy = Math.floor(l[2] / CELL);
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++)
                if (open(gx + dx, gy + dy)) return false;
        return true;
    });
}

test("scene-mesh: the lower pens are skin over alloy, lit by their vats, behind a sealed door", async () => {
    const { PENS_GLOW } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const rows = ["#############", "#E.X#.......#", "#.###.#.###.#", "#.....!.....#", "#############"];
    const pens = meshBuilder({ kind: "pens", rows });
    const stone = meshBuilder({ kind: "dungeon", rows });
    assert.ok(pens.vertices.length > stone.vertices.length, "the pens' walls carry their grates, vats and veins");
    assert.equal(pens.torches.length, 0, "no torch burns in the pens");
    const amber = pens.lanterns.filter((l) => l[3] === PENS_GLOW[0] && l[4] === PENS_GLOW[1] && l[5] === PENS_GLOW[2]);
    assert.ok(amber.length >= 1, `the vats light the pens (${amber.length})`);
    assert.deepEqual(lampsInPlace(pens, rows), [], "every lamp of the pens hangs where it lights");
    const fight = meshBuilder({ kind: "battle-pens", rows: ["s"] });
    assert.ok(fight.lanterns.length > 0 && fight.lanterns.every((l) => l[3] === PENS_GLOW[0] && l[5] === PENS_GLOW[2]),
        "a fight in the pens is lit by the vats' amber");
    assert.equal(fight.torches.length, 0, "and no torch burns there either");
    // On the floor it opens from, the sealed door is drawn on its back wall.
    const before = ["#######", "#E....#", "#.....#", "#..>..#", "#######"];
    const after = ["#######", "#E.Y..#", "#.....#", "#..>..#", "#######"];
    const plain = meshBuilder({ kind: "dungeon", rows: before });
    const door = meshBuilder({ kind: "dungeon", rows: after });
    assert.ok(door.vertices.length > plain.vertices.length, "the sealed door is drawn");
    const slit = door.lanterns.filter((l) => l[3] === PENS_GLOW[0] && l[4] === PENS_GLOW[1]);
    assert.equal(slit.length, 1, "its seam lets out the pens' amber");
    assert.ok(Math.abs(slit[0][0] - 3.5 * 2.8) < 0.5 && slit[0][2] < 2 * 2.8, "at the door, by the back wall");
});

test("mechanisms: whoever is lost feels along a wall, looks about, and jumps at once", async () => {
    const { strayGoal, strayClip, stroll, TO_WALL } = await import("../OnlineResume/wwwroot/webgpu/mechanisms.js?v=4");
    const rows = ["#####", "#...#", "#...#", "#####"], cell = 2.8;
    const mid = strayGoal(rows, { x: 2, y: 2, way: "k" }, cell);
    assert.deepEqual([mid.x, mid.z, mid.yaw], [2.5 * cell, 2.5 * cell, null], "they look about from the middle of their cell");
    const wall = strayGoal(rows, { x: 2, y: 2, way: "h" }, cell);
    assert.ok(Math.abs(wall.z - (2.5 + TO_WALL) * cell) < 1e-9 && wall.yaw === 0, "up to the wall that is there, and facing it");
    assert.equal(strayGoal(rows, { x: 2, y: 2, way: "j" }, cell).yaw, undefined, "one who jumps turns to the party");
    const inst = { _gait: 0 }, eye = { x: 2.5 * cell, z: 1.5 * cell };
    for (let i = 0; i < 60; i++) stroll(inst, wall, cell, eye, 0.05);
    assert.ok(Math.abs(inst._yaw) < 0.01, "the party beside them is not seen while they feel along it");
    for (let i = 0; i < 60; i++) stroll(inst, strayGoal(rows, { x: 2, y: 2, way: "j" }, cell), cell, eye, 0.05);
    assert.ok(Math.abs(Math.abs(inst._yaw) - Math.PI) < 0.1, "till they jump");

    const one = { _gait: 0 };
    assert.deepEqual([strayClip(one, "i", 10).does, strayClip(one, "i", 12).age], ["sit", 2], "a clip runs from when it began");
    const up = strayClip(one, "k", 13);
    assert.deepEqual([up.does, up.was[0], up.ease], ["look", "sit", 0], "one thing goes over into the next");
    assert.equal(strayClip(one, "j", 13.1).does, "startle");
    assert.equal(strayClip(one, "j", 13.2).ease, 1, "a jump is not waited for");
    one._gait = 1;
    assert.equal(strayClip(one, "h", 14).does, "adrift", "who is on the way still walks");
});

test("scene-mesh: whoever is lost on a floor stands there in a paint of their own", async () => {
    const [rest, walkers] = townWalkersOf([["walk:0:6:h", 2, 1, 2, 1]]);
    assert.deepEqual([rest.length, walkers], [0, [{ n: 0, look: 6, way: "h", x: 2, y: 1 }]]);
    assert.equal(walkersKey(walkers), walkersKey([{ ...walkers[0], way: "w", x: 3 }]), "a step of theirs is the same floor");
    assert.notEqual(walkersKey(walkers), walkersKey([]), "one gone is not");
    const verts = new Float32Array(3 * 16), skin = new Float32Array(3 * 10).fill(0.25);
    for (let i = 0; i < 3; i++) verts.set([i, i === 2 ? 1.7 : 0, 0, 0, 0, 1, 0.25, 0.25, 1, 1, 1, 1, 15, 0, 0, 1], i * 16);
    const asked = [], image = {};
    const env = { models: { get: (n) => (n === "noun_ivo" ? { verts, skin, indices: new Uint32Array([0, 1, 2]), clips: { idle: {}, adrift: {} }, image } : undefined), load: (n) => asked.push(n) } };
    const m = meshBuilder({ kind: "dungeon", rows: ["#####", "#...#", "#####"], walkers }, env);
    const his = m.anim.find((a) => a.name === "noun_ivo");
    assert.ok(his && his.walker === 0 && Math.abs(his.wx - 2.5 * 2.8) < 1e-6, "in the cell the game says");
    assert.deepEqual(m.foePaint.map((p) => p.name), ["noun_ivo"], "with his picture on a layer");
    assert.ok([...m.skin].some((v) => v > 2 && v < 3), "which his corners name");
    assert.equal(meshBuilder({ kind: "dungeon", rows: ["#####", "#...#", "#####"], walkers: [] }, env).anim.length, 0, "and nobody where there is nobody");
    // A body that has yet to come is asked for, and the floor kept to be built again with it, whatever floor it is.
    for (const kind of ["stair", "cistern", "vault", "ruin", "pens", "abyss", "trail"]) {
        const grid = { kind, rows: ["#####", "#...#", "#####"], walkers }, none = { models: { get: () => undefined, load: (n) => asked.push(n) } };
        asked.length = 0;
        assert.equal(meshBuilder(grid, none).pending.dungeon, grid, `${kind} is kept`);
        assert.ok(asked.includes("noun_ivo"), `and he is asked for in ${kind}`);
    }
});

test("scene-mesh: the way into the vault is a lift shaft, open to the bottom, with steps built down it", async () => {
    const { MAT_DIRT, MAT_IRON, MAT_PANEL, MAT_LEAF_CARD } = await import("../OnlineResume/wwwroot/webgpu/mesh-writer.js?v=4");
    const rows = ["#########", "###...#>#", "###.....#", "#HE.....#", "#########"];
    const m = meshBuilder({ kind: "trail", rows }), CELL = 2.8;
    const lit = [];
    let steps = 0, cover = 0, sprigs = 0, clean = 0, rusted = 0;
    for (let i = 0; i < m.indices.length; i += 3) {
        const v = [0, 1, 2].map(k => m.vertices.slice(m.indices[i + k] * VERTEX_FLOATS, (m.indices[i + k] + 1) * VERTEX_FLOATS));
        const xs = v.map(p => p[0] / CELL), ys = v.map(p => p[1]), zs = v.map(p => p[2] / CELL);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
        const inside = cx > 7 && cx < 8 && cz > 1 && cz < 1.6;
        if (inside && Math.max(...ys) < -1.5 && v[0][4] > 0.9) steps++;
        // grass over the shaft: earth, facing up, at the ground, across its middle
        if (v[0][12] === MAT_DIRT && Math.abs(ys[0]) < 0.05 && Math.min(...xs) < 7.4 && Math.max(...xs) > 7.6
            && Math.min(...zs) < 1.2 && Math.max(...zs) > 1.5) cover++;
        const near = cx > 6.9 && cx < 8.1 && cz > 1 && cz < 2;
        if (near && v[0][12] === MAT_LEAF_CARD && v[0][13] > 0.5 && Math.min(...ys) > 1) sprigs++;
        if (near && v[0][12] === MAT_PANEL && Math.min(...ys) >= 0) v[0][13] < 0 ? rusted++ : clean++;
        if (v[0][12] === MAT_IRON && !inside && cx > 7.2 && cx < 7.8 && ys[0] > 2.2 && ys[0] < 2.5 && v[0][13] > 1) lit.push(cx);
    }
    assert.equal(cover, 0, "no grass lies over it");
    assert.ok(steps > 4, "steps go down it");
    assert.ok(lit.length > 0 && lit.every(u => u > 7.65), "of the lamps for its floors only the last is lit");
    assert.ok(sprigs > 100, "the forest's own leaves hang from it");
    assert.ok(rusted > 0 && clean === 0, "all its sheet metal has rusted");
});

test("scene-mesh: a trail fight is fought under a moving sky, the ground one way and the clouds the other", async () => {
    const { TRAIL_PARALLAX } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const { MAT_CLOUD, MAT_DIRT, SCROLL_BASE, scrollSlot } = await import("../OnlineResume/wwwroot/webgpu/mesh-writer.js?v=4");
    const fight = meshBuilder({ kind: "battle-trail", rows: ["sh"] });
    const V = VERTEX_FLOATS;
    const speeds = new Map();
    let farthest = 0;
    for (let i = 0; i < fight.vertices.length; i += V) {
        const slot = fight.vertices[i + 15];
        if (slot < -500) {
            const mat = Math.round(fight.vertices[i + 12]);
            speeds.set(mat, -slot - SCROLL_BASE);
            farthest = Math.min(farthest, fight.vertices[i + 2]);
        }
    }
    assert.equal(speeds.get(MAT_DIRT), TRAIL_PARALLAX.ground, "the ground slides at its own speed");
    assert.equal(speeds.get(MAT_CLOUD), TRAIL_PARALLAX.clouds, "the clouds slide at theirs");
    assert.ok(Math.sign(TRAIL_PARALLAX.ground) === -Math.sign(TRAIL_PARALLAX.clouds), "the two go opposite ways");
    assert.ok(farthest <= TRAIL_PARALLAX.horizon, "both reach the horizon");
    assert.equal(scrollSlot(0), -SCROLL_BASE, "a still scroll is still below every other surface's zero");
    // Only the trail moves: a fight on stone keeps its back wall still.
    const stone = meshBuilder({ kind: "battle-dungeon", rows: ["sh"] });
    let moving = 0;
    for (let i = 0; i < stone.vertices.length; i += V) if (stone.vertices[i + 15] < -500) moving++;
    assert.equal(moving, 0, "a fight under a roof has no moving sky");
    // Out on the plain no war-banner hangs from nothing.
    const src = rendererSource();
    assert.ok(src.includes('state.kind.startsWith("battle-trail") ? [] : ['), "the trail's fights hang no banners");
});

test("scene-mesh: the buried works are halls of alloy under cold lamps, with no torch burning", async () => {
    const { RUIN_GLOW } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const rows = ["#############", "#E....#.....#", "#.###.#.###.#", "#.....!...>.#", "#############"];
    const works = meshBuilder({ kind: "ruin", rows });
    const stone = meshBuilder({ kind: "dungeon", rows });
    assert.ok(works.vertices.length > stone.vertices.length, "the works' walls carry their panels, rails and pipe");
    assert.equal(works.torches.length, 0, "no torch burns in the works");
    const cold = works.lanterns.filter((l) => l[3] === RUIN_GLOW[0] && l[4] === RUIN_GLOW[1] && l[5] === RUIN_GLOW[2]);
    assert.ok(cold.length >= 2, `the works' own lamps light them (${cold.length})`);
    assert.equal(cold.length, works.lanterns.length, "and only their own lamps");
    assert.deepEqual(lampsInPlace(works, rows), [], "every lamp of the works hangs where it lights");
    const fight = meshBuilder({ kind: "battle-ruin", rows: ["s"] });
    assert.ok(fight.lanterns.length > 0 && fight.lanterns.every((l) => l[3] === RUIN_GLOW[0] && l[5] === RUIN_GLOW[2]),
        "a fight in the works is lit by the same cold lamps");
    assert.equal(fight.torches.length, 0, "and no torch burns there either");
});

test("renderer: creatures are cel-shaded in two tones and ringed in ink; scenery is not", () => {
    const dir = path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu");
    const sh = fs.readFileSync(path.join(dir, "shaders.js"), "utf8");
    const r3 = fs.readFileSync(path.join(dir, "webgpu3d.js"), "utf8");
    // Two tones: the shadow side keeps a fixed share of the light, and the
    // edge between is a hard step, for anything animated.
    assert.match(sh, /let toon = v\.mat\.w > 0\.001;/, "toon is the animated creatures");
    assert.match(sh, /fn celTone\(x: f32\) -> f32 \{\s*return mix\(CEL_SHADE, 1\.0, smoothstep\(0\.24, 0\.30, x\)\);/,
        "the cel tone is two flat tones with a narrow edge");
    assert.match(sh, /lit \+= lRad \* select\(ndotl, celTone\(ndotl\), toon\);/, "point lights are cel-toned for creatures");
    assert.match(sh, /celTone\(diff \* sunShadow\)/, "the sun is cel-toned for creatures");
    // Ink: scenery never reaches the ink pass, and only the side turned
    // from the eye is drawn, pushed out by whole scene pixels.
    const vsInk = sh.slice(sh.indexOf("fn vsInk("), sh.indexOf("fn fsInk("));
    assert.match(vsInk, /if \(v\.mat\.w <= 0\.001\) \{\s*o\.clip = vec4f\(0\.0, 0\.0, -2\.0, 1\.0\);/,
        "scenery is sent past the near plane in the ink pass");
    assert.match(vsInk, /2\.0 \* INK_PX \/ res/, "the ink is sized in scene pixels");
    assert.match(sh, /const INK_PX: f32 = 2\.0;/, "the ink line is two scene pixels");
    const fsInk = sh.slice(sh.indexOf("fn fsInk("), sh.indexOf("fn fsInk(") + 600);
    assert.match(fsInk, /if \(dot\(normalize\(v\.normal\), viewDir\) > 0\.0\) \{\s*discard;/,
        "ink faces the eye nowhere");
    assert.match(r3, /entryPoint: "vsInk"/, "the ink pipeline runs vsInk");
    assert.match(r3, /entryPoint: "fsInk"/, "the ink pipeline runs fsInk");
    assert.match(r3, /scenePass\.setPipeline\(state\.inkPipeline\);\s*scenePass\.setIndexBuffer\(state\.inkBuffer, "uint32"\);\s*scenePass\.drawIndexed\(state\.inkCount\);/,
        "the ink is drawn over the scene's vertices, by the creatures' own triangles");
    assert.match(r3, /data\[122\] = state\.renderWidth \|\| 1;\s*data\[123\] = state\.renderHeight \|\| 1;/,
        "the shader is told the scene's size in pixels");
});

test("profiles: a phone starts low, a desktop high, and the player's choice wins", () => {
    assert.deepEqual(pickProfile({ coarse: true }), { name: "low", chosen: false });
    assert.deepEqual(pickProfile({}), { name: "high", chosen: false });
    assert.deepEqual(pickProfile({ memory: 4 }), { name: "medium", chosen: false });
    assert.deepEqual(pickProfile({ coarse: true, saved: "high" }), { name: "high", chosen: true });
    assert.deepEqual(pickProfile({ search: "?gfx=medium", saved: "high" }), { name: "medium", chosen: true });
    assert.deepEqual(pickProfile({ search: "?gfx=constructor", saved: "no such" }), { name: "high", chosen: false });
    assert.deepEqual(Object.keys(PROFILES), PROFILE_ORDER);
    assert.equal(nextLower("high"), "medium");
    assert.equal(nextLower("low"), null);
});

test("profiles: the governor goes down only after two slow windows running", () => {
    const run = (g, fps, seconds) => {
        let downs = 0;
        for (let i = 0; i < fps * seconds; i++) if (g.frame(1 / fps)) downs++;
        return downs;
    };
    assert.equal(run(createGovernor(), 60, 30), 0, "60 frames a second is left alone");
    assert.equal(run(createGovernor(), 30, 30), 0, "the low profile's own cap is not slowness");
    assert.equal(run(createGovernor(), 12, 5), 0, "one slow window is not enough");
    assert.equal(run(createGovernor(), 12, 7), 1);
    const g = createGovernor();
    for (let i = 0; i < 100; i++) assert.equal(g.frame(5), false, "a hidden tab is not a slow frame");
});

test("profiles: thinning a townsperson keeps its bones and texture islands", () => {
    const dir = path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/models");
    const file = fs.readFileSync(path.join(dir, "npc_guard.bin"));
    const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
    const dv = new DataView(buf);
    const n = dv.getUint32(8, true), ic = dv.getUint32(12, true);
    const verts = new Float32Array(buf, 16, n * 16);
    const indices = new Uint32Array(buf, 16 + n * 64, ic);
    const skin = new Float32Array(buf, 16 + n * 64 + ic * 4, n * 10);
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < verts.length; i += 16) { lo = Math.min(lo, verts[i]); hi = Math.max(hi, verts[i]); }
    const model = { verts, indices, skin, height: hi - lo };
    const low = simplifyIndices(model, PROFILES.low.modelCells);
    assert.ok(low.length < ic * 0.3, `low draws ${low.length / 3} of ${ic / 3}`);
    assert.ok(simplifyIndices(model, PROFILES.medium.modelCells).length > low.length);
    const up = Array.from({ length: n }, (_, i) => i);
    const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    for (let k = 0; k < ic; k += 3) { up[root(indices[k])] = root(indices[k + 1]); up[root(indices[k])] = root(indices[k + 2]); }
    const bones = (list) => new Set(Array.from(list, (i) => skin[i * 10]));
    assert.deepEqual([...bones(low)].sort(), [...bones(indices)].sort(), "no bone lost its part");
    for (let k = 0; k < low.length; k += 3) {
        assert.ok(low[k] !== low[k + 1] && low[k + 1] !== low[k + 2] && low[k] !== low[k + 2]);
        assert.equal(root(low[k]), root(low[k + 1]), "a triangle spans two texture islands");
        assert.equal(root(low[k]), root(low[k + 2]), "a triangle spans two texture islands");
    }
});

test("battle fx: a move lands on the monster it was aimed at", () => {
    const spots = (o) => strikeSpots("rrr", "001", o);
    const left = spots({ aimed: 0, struck: 1 });
    const back = spots({ aimed: 2, struck: 4 });
    assert.ok(left.tx < -0.5, "the one on the left takes it there, not in the middle");
    assert.deepEqual(left.struck, [left.tx], "and it alone flinches");
    assert.ok(back.tx > 0.5 && back.tz < left.tz, "one in the back row takes it further off");
    const all = spots({ struck: 7 });
    assert.equal(all.tx, 0, "what is aimed at no one plays in the middle");
    assert.equal(all.struck.length, 3, "and all it reached flinch");
    assert.deepEqual(spots({ acted: 2 }).attackers, [0], "a foe's own turn is played from where it stands");
    const src = rendererSource();
    assert.ok(src.includes("foe: 6"), "a foe's turn has a mark of its own");
    assert.ok(/lead: foe \? 0 : 0\.45/.test(src), "and does not wait for a hero's blow");
});

test("battle fx: all a move reaches are struck, and the beaten dissolve", () => {
    const fx = { type: 2, foe: false, ...strikeSpots("rrrr", "0011", { struck: 0b1011, fell: 0b1000 }) };
    const stage = [0, 1, 2, 3].map((i) => ({ ...strikeSpots("rrrr", "0011", { aimed: i }), i }))
        .map((s) => ({ x: s.tx, h: 2.5 }));
    assert.equal(fx.spots.length, 3, "the effect has a place on each it reached");
    assert.ok(fx.spots[2].z < fx.spots[0].z, "further off for one in the back row");
    const early = foeMarks(fx, stage, 0.1);
    assert.deepEqual(early.map((m) => m[1] !== 0), [true, true, false, true], "each of them flinches and flashes");
    assert.ok(early.every((m) => m[2] === 0), "none dissolves before the blow has landed");
    const mid = foeMarks(fx, stage, FALL_START + FALL_SECONDS / 2);
    assert.deepEqual(mid.map((m) => +m[2].toFixed(3)), [0, 0, 0, 0.5], "then the beaten one goes, and it alone");
    assert.equal(foeMarks(fx, stage, 9)[3][2], 1, "and stays gone");
    assert.ok(foeMarks(fx, stage.slice(0, 3), 1).every((m) => m[2] === 0), "the line-up after it has no mark of it");
    const src = rendererSource();
    assert.ok(/on\.forEach\(\(p, k\) => state\.fxBursts\.spawn/.test(src), "the move's own effect plays on every one");
    assert.ok(src.includes('sfx.play("fell")'), "and a monster's end is heard");
});

test("quests: what the board sends the party after is on the floor to be seen", () => {
    const with_ = (c) => meshBuilder({ kind: "dungeon", rows: ["#######", `#..${c}..#`, "#.....#", "#..E..#", "#######"] });
    const bare = with_(".");
    for (const c of ["h", "g", "v"]) {
        const m = with_(c);
        assert.ok(m.vertices.length > bare.vertices.length, `${c} is drawn`);
        assert.equal(m.lanterns.length, bare.lanterns.length + 1, `${c} is lit`);
    }
    const asked = [];
    meshBuilder({ kind: "dungeon", rows: ["#####", "#.v.#", "#.E.#", "#####"] },
        { models: { get: () => undefined, load: (n) => { asked.push(n); } } });
    assert.ok(asked.some((n) => n.startsWith("npc_townsfolk")), "somebody lost has a townsperson's body");
});

test("battle fx: a lost party has a song of its own", () => {
    const t = TRACKS.gameover;
    for (const part of ["harm", "bass", "drum"]) assert.equal(t[part].length, t.lead.length);
    assert.equal(t.lead.length % 16, 0, "it is whole bars");
    const bgm = createNesBgm({ audioContext: () => null, output: () => null });
    bgm.setTrack("battle-vault");
    bgm.setTrack("gameover");
    assert.equal(bgm.track(), "gameover");
    bgm.setTrack("town");
    assert.equal(bgm.track(), "town", "and going back to a save ends it");
});

// A model's bones and skin as the page reads them.
const heroModel = (calling) => loadModel(`party_${calling}`);
async function loadModel(name) {
    const { createModelCache } = await import("../OnlineResume/wwwroot/webgpu/models.js?v=5");
    const buf = fs.readFileSync(path.resolve(import.meta.dirname, `../OnlineResume/wwwroot/webgpu/models/${name}.bin`));
    const old = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });
    try {
        return await createModelCache(() => {}).load(name);
    } finally { globalThis.fetch = old; }
}
const HEROES = ["warden", "wayfarer", "arcwright", "cantor", "mender"];

test("attacks: a hero's limbs keep their length and the blow goes forward as it lands", async () => {
    const m = await import("../OnlineResume/wwwroot/webgpu/models.js?v=5");
    const { handOf } = await import("../OnlineResume/wwwroot/webgpu/weapons.js?v=1");
    const src = rendererSource();
    const LAND = Number(src.match(/LAND = ([0-9.]+);/)[1]);
    const SWING = Number(src.match(/SWING = ([0-9.]+),/)[1]);
    for (const calling of HEROES) {
        const mesh = await heroModel(calling);
        const hand = handOf(mesh), left = handOf(mesh, true);
        const at = (bones, b, p) => {
            const M = new Float32Array(16);
            m.writeBoneMatrix(M, 0, [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0], 1, bones[b]);
            return [0, 1, 2].map((r) => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r]);
        };
        const elbow = [hand[0] * 0.8, 1.2, hand[2]];
        for (const clip of ["attack", "smash", "thrust", "shoot", "cast"]) {
            for (let t = 0; t <= SWING; t += 0.03) {
                const bones = m.sampleClipBones(mesh, clip, t, false);
                const held = at(bones, 7, hand), palm = at(bones, 11, hand);
                assert.ok(Math.hypot(...held.map((v, i) => v - palm[i])) < 0.06, `${calling} ${clip}: the weapon stays in the hand`);
                // the forearm and the arm agree about where the elbow is, to a few cm
                const a = at(bones, 4, elbow), b = at(bones, 11, elbow);
                assert.ok(Math.hypot(...a.map((v, i) => v - b[i])) < 0.2, `${calling} ${clip}: the arm is in one piece`);
                assert.ok(Math.hypot(...palm) < 2.6, `${calling} ${clip}: a hand keeps to its body`);
            }
        }
        for (const clip of ["attack", "smash", "thrust"]) {
            const reach = (t) => at(m.sampleClipBones(mesh, clip, t, false), 11, hand)[2];
            assert.ok(reach(LAND) > 0.45, `${calling} ${clip}: the hand is out in front when the blow lands`);
            assert.ok(reach(0.23) < reach(LAND) - 0.3, `${calling} ${clip}: having been drawn back first`);
        }
        const bow = at(m.sampleClipBones(mesh, "shoot", LAND, false), 10, left);
        assert.ok(bow[2] > 0.35, `${calling}: the bow is held out at the mark`);
    }
});

test("attacks: who steps out to strike goes whole, and the blow waits for the swing", () => {
    const src = rendererSource();
    assert.ok(src.includes("data[off + 14] += step;"), "a step carries every bone alike");
    assert.ok(!/inst\.mz \+ step/.test(src), "and does not move the point the bones turn about");
    assert.ok(src.includes("state.hits.push({ at: state.fx.startTime, land })"), "the effect and number are held");
    assert.ok(src.includes("settle(true);"), "and none is lost to the next");
});

test("gear: every item worn has parts and colours, and each hero a fitted copy of every part", async () => {
    const g = await import("../OnlineResume/wwwroot/webgpu/gear.js?v=3");
    const root = path.resolve(import.meta.dirname, "..");
    const py = fs.readFileSync(path.join(root, "scripts/build_gear.py"), "utf8");
    assert.deepEqual([...py.match(/PARTS = \[([^\]]*)\]/)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]), g.PARTS, "both number the parts alike");
    const items = fs.readFileSync(path.join(root, "OnlineResume/wwwroot/data/vaultfall/items.tab"), "utf8").split(/^(?=id=)/m).slice(1);
    const worn = items.filter((i) => /^\tslot=(armor|helm|gloves|boots)$/m.test(i)).map((i) => i.match(/^id=(\S+)/)[1]);
    assert.deepEqual(worn.sort(), g.wornIds().sort(), "every armour, helm, pair of gloves and boots in the game has a look");
    const looks = new Set();
    for (const id of worn) {
        const look = g.gearLook([id]);
        assert.ok(look.size > 0 && !look.has(-1), `${id} is made of parts there are`);
        looks.add(JSON.stringify([...look]));
    }
    assert.equal(looks.size, worn.length, "no two items look the same");
    const trim = (w) => JSON.stringify([...g.gearLook([w]).values()][0][2]);
    assert.equal(new Set(["", "*uncommon", "*rare", "*epic", "*legendary"].map((r) => trim("vault-harness" + r))).size, 5, "a rarer find has another trim");
    for (const calling of ["warden", "wayfarer", "arcwright", "cantor", "mender"]) {
        const m = await loadModel(`gear_${calling}`);
        const have = new Set();
        for (let k = 0; k < m.verts.length; k += 16) {
            have.add(m.verts[k + 6]);
            assert.ok(m.verts[k + 8] >= 0 && m.verts[k + 8] <= 3 && Number.isFinite(m.verts[k]), `${calling}: a sound dye`);
        }
        assert.ok(have.delete(g.PARTS.length), `${calling} has limbs for a cape to feel`);
        assert.equal(have.size, g.PARTS.length, `${calling} has every part`);
        for (let v = 0; v < m.skin.length; v += 10)
            assert.ok(Math.abs(m.skin[v + 4] + m.skin[v + 5] + m.skin[v + 6] + m.skin[v + 7] - 1) < 1e-4, `${calling}: gear moves with the body`);
    }
});

test("gear: a hero on the stage is dressed in what they wear, and only that", async () => {
    const mesh = await heroModel("warden"), gear = await loadModel("gear_warden");
    const asked = [];
    const build = (who, got = gear) => meshBuilder({ rows: ["r", "0"], kind: "battle-dungeon" }, { party: [who],
        models: { get: (n) => (n === "party_warden" ? mesh : n === "gear_warden" ? got : undefined), load: (n) => { asked.push(n); } } }).vertices.length / 16;
    const bare = build("warden/////");
    const plain = build("warden//scale-coat///"), grand = build("warden//vault-harness/vault-helm/works-gauntlets/vault-sabatons");
    assert.ok(bare < plain && plain < grand, "more is worn, more is drawn");
    assert.equal(build("warden//no-such-thing///"), bare, "what the view does not know is not drawn");
    assert.equal(build("warden//scale-coat///", null), bare, "a hero is drawn before their gear has come");
    assert.ok(asked.includes("gear_warden"), "and it is sent for");
});

test("capes: a hero's cape is cloth hung from the shoulders and kept off the body", async () => {
    const { wear } = await import("../OnlineResume/wwwroot/webgpu/capes.js?v=2");
    const { NedoClothSystem, WEARER_FLOATS } = await import("../OnlineResume/wwwroot/webgpu/nedo-cloth.js?v=11");
    for (const calling of ["warden", "wayfarer", "arcwright", "cantor", "mender"]) {
        const mesh = await heroModel(calling), gear = await loadModel(`gear_${calling}`);
        const build = (worn, cloth) => meshBuilder({ rows: ["r", "0"], kind: "battle-dungeon" }, { party: [`${calling}//${worn}///`], cloth,
            models: { get: (n) => (n === `party_${calling}` ? mesh : n === `gear_${calling}` ? gear : undefined), load: () => null } });
        for (const [worn, round] of [["quilted-robe", true], ["ward-plate", true], ["choir-mantle", false]]) {
            const skirt = build(worn, true).anim.find((a) => a.kind === "party").cape;
            assert.ok(skirt && skirt.points.length === skirt.cols * skirt.rows && skirt.rows > 3, `${calling}: the skirt of a ${worn} is cloth too`);
            assert.equal(skirt.round, round, "a tunic's goes all round, a robe's is open before");
            const c0 = skirt.points[0].p, c1 = skirt.points[1].p, last = skirt.points[skirt.cols - 1].p;
            const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            if (round) assert.ok(gap(last, c0) < gap(c0, c1) * 2 && gap(last, c0) > 1e-3, "its last column is sewn to its first");
        }
        const caped = build("eelskin-coat", true), baked = build("eelskin-coat", false);
        const hero = caped.anim.find((a) => a.kind === "party"), cape = hero.cape;
        assert.ok(cape && cape.cols * cape.rows === cape.points.length && cape.rows > 3, `${calling}: a whole grid of cloth`);
        assert.equal(baked.vertices.length / 16 - caped.vertices.length / 16, cape.points.length, "without a solver it is drawn as it was made");
        assert.ok(!baked.anim.some((a) => a.cape), "and is no cloth");
        assert.ok(!build("scale-coat", true).anim.some((a) => a.cape), "who wears no cape has none");
        const still = new Float32Array(14 * 16), gone = new Float32Array(14 * 16);
        for (let b = 0; b < 14; b++) for (const m of [still, gone]) for (const d of [0, 5, 10, 15]) m[b * 16 + d] = 1;
        for (let b = 0; b < 14; b++) gone[b * 16 + 14] = -1.5;
        const first = wear(cape, still, 0), next = wear(cape, gone, 0);
        assert.ok(Math.hypot(...first.shift) < 1e-6 && Math.abs(next.shift[2] + 1.5) < 1e-5, "the cloth is told how far its wearer went");
        assert.ok(next.pins.every((p, i) => Math.abs(p[2] - first.pins[i][2] + 1.5) < 1e-5), "and hangs from where the shoulders are");
        assert.ok(first.limbs.length % 2 === 0 && first.limbs.length <= 18 && first.limbs.every((l) => l[3] > 0.05 && l[3] < 0.3), "limbs are pairs, as thick as a body");
        // As it was made it lies outside them all.
        for (const { p } of cape.points) for (let k = 0; k < first.limbs.length; k += 2) {
            const a = first.limbs[k], b = first.limbs[k + 1], ab = [0, 1, 2].map((n) => b[n] - a[n]);
            const t = Math.max(0, Math.min(1, ab.reduce((q, x, n) => q + x * (p[n] - a[n]), 0) / ab.reduce((q, x) => q + x * x, 0)));
            const d = Math.hypot(...[0, 1, 2].map((n) => p[n] - a[n] - ab[n] * t));
            assert.ok(d > a[3] + (b[3] - a[3]) * t - 0.03, `${calling}: the cape is made to go round the body`);
        }
        const wrote = [];
        const sys = Object.assign(Object.create(NedoClothSystem.prototype), { ready: true,
            device: { queue: { writeBuffer: (buf, at, d) => wrote.push([buf, at, d]) } },
            scene: { vertBuf: "verts", wearerBuf: "wearers", wearers: [{ base: 40, cols: cape.cols, rows: cape.rows }] } });
        sys.setWearers([next]);
        const told = wrote.find((w) => w[0] === "wearers")[2];
        assert.deepEqual([...told.slice(0, 4)], [40, cape.cols, cape.rows, next.limbs.length / 2]);
        assert.ok(8 + next.limbs.length * 4 <= WEARER_FLOATS, "the limbs fit what the shader keeps for one wearer");
        assert.deepEqual(wrote.filter((w) => w[0] === "verts").map((w) => w[1]), next.pins.map((_, c) => (40 + c) * 144), "only the first row is put in its place");
    }
    const src = rendererSource().split("NeDO (113K-param")[1].split("Directional shadow map")[0];
    assert.ok(src.includes("const stepDue = acting ||"), "a cape keeps up with a hero who moves");
});

test("town: its people wear what they are given, and a guard's cape is cloth whichever way they face", async () => {
    const { TOWN_WEAR, PARTS, townLook } = await import("../OnlineResume/wwwroot/webgpu/gear.js?v=5");
    const { capeOf, wear, MAX_WEARERS } = await import("../OnlineResume/wwwroot/webgpu/capes.js?v=4");
    const got = {};
    for (const name of Object.keys(TOWN_WEAR)) {
        got[name] = await loadModel(name);
        const gear = got["gear_" + name] = await loadModel("gear_" + name);
        const have = new Set();
        for (let k = 0; k < gear.verts.length; k += 16) have.add(gear.verts[k + 6]);
        have.delete(PARTS.length);
        assert.deepEqual([...have].sort(), [...townLook(name).keys()].sort(), `${name}: the file holds what they wear and no more`);
        assert.notDeepEqual([...townLook(name, 1).values()][0], [...townLook(name).values()][0], "the same clothes in another dye");
    }
    const { rows, places } = GENERATED_TOWN;
    const build = (dressed, cloth = true) => meshBuilder({ kind: "town", rows, places }, { cloth, models: { load() {},
        get: (n) => (n.startsWith("gear_") && !dressed ? undefined : got[n]) } });
    const bare = build(false), worn = build(true), baked = build(true, false);
    assert.ok(worn.vertices.length > bare.vertices.length, "they are dressed");
    const caped = worn.anim.filter((a) => a.cape);
    assert.ok(caped.some((a) => a.name === "npc_guard") && caped.length <= MAX_WEARERS, "what falls is cloth, for as many as there is room for");
    assert.ok(!baked.anim.some((a) => a.cape) && baked.vertices.length > worn.vertices.length, "without a solver it is drawn as it was made");
    const still = new Float32Array(14 * 16);
    for (let b = 0; b < 14; b++) for (const d of [0, 5, 10, 15]) still[b * 16 + d] = 1;
    const gear = got.gear_npc_guard, look = townLook("npc_guard");
    for (const yaw of [0, 0.7, Math.PI]) {
        const cape = capeOf(gear, look, 3, 5, 1, yaw);
        const mean = cape.points.reduce((q, { p }) => [q[0] + p[0], q[1] + p[2]], [0, 0]).map((v) => v / cape.points.length);
        // forward is +z turned by yaw; a cape is behind
        assert.ok((mean[0] - 3) * Math.sin(yaw) + (mean[1] - 5) * Math.cos(yaw) < -0.05, `behind them at ${yaw}`);
        assert.ok(wear(cape, still, 0).limbs.length > 0, "and is kept off them");
    }
});

test("battle: the fallen of one fight are not missing from the next", async () => {
    const { lineUp, clearFallen, carryWalks } = await import("../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=12");
    const fell = () => [[0, 0]];
    assert.ok(lineUp("r").length === 1 && lineUp(". r ") === lineUp("r"), "a line-up is its monsters");
    let fx = { fell: fell(), line: lineUp("r") };
    clearFallen(fx, "r");
    assert.equal(fx.fell.length, 1, "within a fight whoever fell stays down");
    fx.over = true;
    clearFallen(fx, "r");
    assert.equal(fx.fell.length, 0, "the next fight with the same monsters starts with them all");
    fx = { fell: fell(), line: lineUp("rr") };
    clearFallen(fx, "r");
    assert.equal(fx.fell.length, 0, "and so does one with others");
    clearFallen(null, "r");
    const walker = { kind: "npc", name: "npc_guard", walker: 2, wx: 1, wz: 2 };
    const now = [{ ...walker, wx: 9 }, { ...walker, walker: 3 }];
    carryWalks([{ ...walker, _x: 4, _z: 5, _yaw: 1, _dist: 4.5, _gait: 1 }], now);
    assert.ok(now[0]._dist === 4.5 && now[0]._x === 4 && now[1]._dist === undefined, "a walker goes on from where they were when the town is built again");
});

test("models: one that fails to come is asked for again", async () => {
    const { createModelCache } = await import("../OnlineResume/wwwroot/webgpu/models.js?v=12");
    const real = globalThis.fetch, warn = console.warn;
    let asked = 0;
    console.warn = () => {};
    globalThis.fetch = async (url) => {
        if (++asked < 3) throw new Error("no network");
        const b = fs.readFileSync(new URL(String(url).split("?")[0]));
        return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    };
    try {
        const come = await new Promise((done) => {
            createModelCache(done, () => 0, { retryMs: 1 }).load("npc_guard");
            setTimeout(() => done(null), 3000).unref();
        });
        assert.equal(come, "npc_guard", "it came in the end, and the scene was told");
        assert.equal(asked, 3);
        asked = -1e9;
        let tries = 0;
        globalThis.fetch = async () => { tries++; return { ok: false }; };
        createModelCache(() => {}, () => 0, { retryMs: 1, tries: 3 }).load("npc_guard");
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(tries, 3, "but not for ever");
    } finally {
        globalThis.fetch = real;
        console.warn = warn;
    }
});

test("music: the victory song is our own, from the first note", () => {
    const { lead, loopStart, bar } = TRACKS.victory;
    const notes = lead.filter((x) => x > 0), opening = lead.slice(0, loopStart).filter((x) => x > 0);
    assert.ok(loopStart > 0 && loopStart % bar === 0, "a call, played once, and then a round");
    for (let i = 2; i < notes.length; i++)
        assert.ok(!(notes[i] === notes[i - 1] && notes[i] === notes[i - 2]), "no hammered note");
    assert.ok(notes.every((x) => ![8, 10].includes(x % 12)), "and no climb by A flat and B flat");
    assert.equal(bar, 6, "three in a bar");
    assert.ok(opening[0] < opening.at(-1), "it climbs");
});

test("impact: a blow is felt by its size beside the others of the fight", async () => {
    const { weigh, punch } = await import("../OnlineResume/wwwroot/webgpu/battle-overlay.js?v=4");
    const seen = {};
    const first = weigh(seen, 10), small = weigh(seen, 3), big = weigh(seen, 40);
    assert.ok(small < first && first < big && small > 0 && big <= 1, "small, usual, heavy");
    assert.ok(weigh(seen, 1, { fell: true }) >= 0.8, "a kill is always felt");
    assert.equal(weigh(seen, 1, { fell: true, last: true }), 1, "the last of them most");
    const late = {};
    for (let i = 0; i < 20; i++) weigh(late, 300);
    assert.ok(Math.abs(weigh(late, 300) - weigh({}, 10)) < 0.05, "what is usual grows with the party");
    assert.ok(punch(-0.1) === 0 && punch(0.045) > 0.95 && punch(0.2) < 0.5 && punch(0.38) === 0, "the view goes in at once and is let back");
});

test("impact: a miss is said, and whoever is missed neither flinches nor lights up", () => {
    const src = rendererSource();
    assert.ok(src.includes("state.fx.spots = spots.filter((p) => !missedAt.includes(p.x));"));
    assert.ok(src.includes("!state.fx.foe && !state.fx.whiff && own >= 0"));
    const game = fs.existsSync(path.resolve(import.meta.dirname, "../../dungeon_crawler/appl/cmd/vaultfall.b"));
    if (game) assert.ok(fs.readFileSync(path.resolve(import.meta.dirname, "../../dungeon_crawler/appl/cmd/vaultfall.b"), "utf8")
        .includes('":" + fxheroes + ":" + string fxmiss + ":" + string fxmissed;'), "the game sends whom, after what each hero lost");
});

test("impact: a won fight's results have their fanfare once and a sound a line", () => {
    const src = rendererSource();
    assert.ok(src.includes("if (!fanfared) sfx.victory();"), "not again on the way out");
    assert.ok(src.includes("sfx.tell(what, state.told);"));
    assert.ok(/shake = calm\(\) \? 0/.test(src), "no shaking for who has asked for less movement");
});

test("attacks: a hero holds what they have equipped", async () => {
    const w = await import("../OnlineResume/wwwroot/webgpu/weapons.js?v=1");
    const { appended, bones } = await (async () => {
        const mesh = await heroModel("warden");
        const models = { get: (n) => (n === "party_warden" ? mesh : undefined), load: () => null };
        const build = (who) => meshBuilder({ rows: ["r", "0"], kind: "battle-dungeon" }, { models, party: [who] });
        const bare = build("warden"), armed = build("warden/maul");
        const from = bare.vertices.length / 16;
        return { appended: armed.vertices.length / 16 - from,
            bones: new Set([...armed.anim].map((a) => a.holds)) };
    })();
    assert.equal(appended, w.weaponShape("maul").length * 3, "the weapon is drawn, and nothing else changes");
    assert.ok(bones.has("maul"));
    const kinds = new Set([...fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/data/vaultfall/items.tab"), "utf8").matchAll(/^\twtype=(\S+)/gm)].map((k) => k[1]));
    assert.ok(kinds.size >= 15);
    for (const kind of kinds) {
        const shape = w.weaponShape(kind);
        assert.ok(shape && shape.length > 0, `${kind} has a shape`);
        assert.ok(shape.every((t) => t.p.every(Number.isFinite) && Math.abs(Math.hypot(...t.n) - 1) < 1e-6), `${kind} is sound`);
        assert.ok(Math.max(...shape.flatMap((t) => t.p.map(Math.abs))) < 1.3, `${kind} is of a size to be held`);
    }
    assert.equal(w.weaponShape(""), null, "bare hands are bare");
    assert.equal(w.carry("maul", 0.5), 0);
    assert.ok(Math.abs(w.carry("spear", -1)) > 1.5 && Math.abs(w.carry("spear", 0.45)) < 1e-9, "a spear stands upright until it is used");
    assert.ok(!w.away("boomerang", -0.1) && w.away("boomerang", 0.3) && !w.away("boomerang", 0.95) && !w.away("blade", 0.3), "what is thrown leaves the hand");
    // The thrower waits for it, and one who throws nothing is no slower.
    assert.deepEqual(w.throwing(0.5, 0.72, 0.3, 0), { end: 0.72, at: 0.5 });
    const { end } = w.throwing(0, 0.72, 0.3, 0.95);
    assert.ok(end > 1.25 && Math.abs(w.throwing(end, 0.72, 0.3, 0.95).at - 0.72) < 1e-9 && w.throwing(0.3, 0.72, 0.3, 0.95).at === 0.3);
});

test("creatures: each has its model, its texture, its clips, and a letter to be sent by", async () => {
    const m = await import("../OnlineResume/wwwroot/webgpu/models.js?v=5");
    const letters = Object.values(m.MONSTER_MAP);
    const dir = path.resolve(import.meta.dirname, "../OnlineResume/wwwroot/webgpu/models");
    assert.ok(letters.every((name) => m.OWN_TEXTURE.has(name)), "every monster is one of these");
    for (const name of m.OWN_TEXTURE) {
        if (name.startsWith("noun_")) continue;     // people, who are not fought
        assert.ok(letters.includes(name), `${name} has a letter`);
        assert.equal(fs.readFileSync(path.join(dir, `${name}_tex.webp`)).toString("latin1", 8, 12), "WEBP", `${name} has a texture`);
        const mesh = await loadModel(name);
        assert.ok(mesh.skin && mesh.clips, `${name} has bones and clips`);
        for (const clip of ["idle", "attack", "hit"]) {
            const c = mesh.clips[clip];
            assert.ok(c && c.nframes > 1 && c.frames.every(Number.isFinite), `${name} has a ${clip} clip`);
            const n = mesh.boneCount * 7;
            assert.ok(c.frames.some((v, i) => i >= n && Math.abs(v - c.frames[i % n]) > 0.01), `${name}'s ${clip} moves`);
        }
        for (let v = 0; v < mesh.vcount; v++) {
            const s = mesh.skin.subarray(v * 10, v * 10 + 10);
            assert.ok(Math.abs(s[4] + s[5] + s[6] + s[7] - 1) < 0.01, `${name}: a vertex's weights come to one`);
            assert.ok(s.subarray(0, 4).every((b) => b >= 0 && b < mesh.boneCount), `${name}: a vertex hangs on bones it has`);
            assert.ok(s[8] >= 0 && s[8] <= 1 && s[9] >= 0 && s[9] <= 1, `${name}: its UV is on its texture`);
        }
    }
});

test("creatures: a fight gives each kind a layer, and past the last paints by the vertex", async () => {
    const m = await import("../OnlineResume/wwwroot/webgpu/models.js?v=5");
    const models = {};
    for (const l of "kdvgt") models[m.MONSTER_MAP[l]] = { ...await loadModel(m.MONSTER_MAP[l]), image: { of: l } };
    const layersOf = (row) => {
        const mesh = meshBuilder({ kind: "battle-pens", rows: [row] }, { models: { get: (n) => models[n], load: () => {} } });
        // u of 2 and up is a texture layer (shaders.js: paintOf)
        const used = new Set();
        for (let i = 8; i < mesh.skin.length; i += 10) if (mesh.skin[i] >= 2) used.add(Math.floor(mesh.skin[i]) - 2);
        return { mesh, used: [...used].sort() };
    };
    const pair = layersOf("kkd");
    assert.deepEqual(pair.mesh.foePaint.map((p) => p.name), ["pen_whelp", "stitched_hound"], "two of a kind share a layer");
    assert.deepEqual(pair.used, [0, 1]);
    const five = layersOf("kdvgt");
    assert.equal(five.mesh.foePaint.length, m.FOE_LAYERS);
    assert.deepEqual(five.used, [0, 1, 2, 3], "the fifth kind takes no layer");
});

test("webgpu3d: a graphics device the browser drops is opened again, and tried for until it comes", async () => {
    const { runInNewContext } = await import("node:vm");
    const src = fs.readFileSync(new URL("../OnlineResume/wwwroot/js/draw9-webgpu.js", import.meta.url), "utf8");
    const heard = {}, waits = [];
    let due = null;
    const on = (what, fn) => { heard[what] = fn; }, off = (what) => { delete heard[what]; };
    const document = { hidden: true, addEventListener: on, removeEventListener: off };
    const window = { addEventListener: on, removeEventListener: off };
    runInNewContext(src, { window, document, navigator: {}, console: { warn() {} },
        setTimeout: (fn, ms) => { due = fn; waits.push(ms); return 1; }, clearTimeout: () => { due = null; } });
    let tries = 0, back = false, done = false;
    window.gpuAgain(async () => { tries++; if (tries === 1) throw new Error("no instance"); return back; }).then(() => { done = true; });
    const turn = () => new Promise((r) => setImmediate(r));
    await turn();
    assert.equal(tries, 0, "not while the page is hidden");
    document.hidden = false;
    heard.visibilitychange();
    await turn();
    assert.equal(tries, 1, "but as soon as it is seen");
    for (let i = 0; i < 9; i++) { due(); await turn(); }
    assert.equal(tries, 10);
    assert.ok(waits.every((w, i) => i === 0 || w >= waits[i - 1]) && waits.at(-1) === 30000, `less and less often, and never given up (${waits})`);
    assert.equal(done, false);
    back = true;
    heard.pointerdown();
    await turn();
    assert.ok(done, "a click tries at once");
    assert.equal(tries, 11);
    assert.deepEqual(Object.keys(heard), [], "and then it is left be");
    // both canvases ask for it, and the 3D view builds again the scene it had
    assert.ok(src.includes("gpuAgain(() => reopen(canvas))"));
    const view = rendererSource();
    assert.ok(view.includes("window.gpuAgain(reopen)") && !view.includes("state.running = false"), "the view does not stop for good");
    assert.ok(view.includes("setMesh(buildMesh(state.grid))"), "from the scene as last built, not from a shop's");
});

test("burdens: the darkest floor below ground is dim and never black", async () => {
    const { BURDEN_AIR, DIMMEST, dimAtLeast } = await import("../OnlineResume/wwwroot/webgpu/burdens.js?v=4");
    const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (const kind of ["pale", "cistern", "vault", "abyss", "ruin", "pens"])
        assert.ok(DIMMEST[kind], `${kind} floors have a least light`);
    for (const [name, air] of Object.entries(BURDEN_AIR))
        for (const least of Object.values(DIMMEST)) {
            const lit = dimAtLeast(air.sky, least.above / air.hemi);
            assert.ok(luma(lit) * air.hemi >= least.above - 1e-6, `${name} is raised to the least light`);
        }
    assert.ok(Math.abs(luma(dimAtLeast([0, 0, 0], 0.2)) - 0.2) < 1e-9, "black itself is raised");
    assert.deepEqual(dimAtLeast([0.5, 0.5, 0.5], 0.2), [0.5, 0.5, 0.5], "what is bright enough is left alone");
});

test("scene-mesh: a pillar stands floor to ceiling where the map has one", () => {
    for (const kind of ["stair", "cistern", "vault", "abyss", "ruin", "pens"]) {
        const room = (c) => ({ rows: ["#####", "#...#", `#.${c}.#`, "#...#", "#####"], kind });
        const bare = meshBuilder(room(".")), held = meshBuilder(room("O"));
        const inCell = (m) => {
            let top = 0, n = 0;
            for (let i = 0; i < m.vertices.length; i += VERTEX_FLOATS) {
                const [x, y, z] = m.vertices.slice(i, i + 3);
                const r = Math.hypot(x - 2.5 * 2.8, z - 2.5 * 2.8);
                if (r > 0.4 && r < 0.8 && y > 0.3 && y < 3.0) { n++; top = Math.max(top, y); }
            }
            return { top, n };
        };
        assert.ok(inCell(held).n > inCell(bare).n && inCell(held).top > 2.7, `${kind}: the pillar reaches the ceiling`);
    }
});

// ---- great halls: two storeys, a gallery and its ladder

const HALL = ["#########", "#########", "##UrrrT##", "##U...###", "##....###", "##.E..###", "#########"];

test("scene-mesh: a great hall is two storeys high, and its gallery has a rail over the drop", () => {
    const { high, tall } = hallLevels(HALL);
    assert.deepEqual([...high].sort(), ["2,2", "3,2", "4,2", "5,2", "6,2"], "the gallery is its row, ladder and chest too");
    assert.equal(tall.size, 12, "and the floor under it is all of the hall");
    assert.equal(hallLevels(["###", "#.#", "###"]).tall.size, 0, "a plain room has one storey");
    for (const kind of ["stair", "cistern", "vault", "abyss", "ruin", "pens"]) {
        const hall = meshBuilder({ rows: HALL, kind }), V = hall.vertices;
        const has = (f) => { for (let i = 0; i < V.length; i += VERTEX_FLOATS) if (f(V[i] / 2.8, V[i + 1], V[i + 2] / 2.8)) return true; return false; };
        assert.ok(has((x, y, z) => Math.abs(y - 6.4) < 0.01 && z > 4 && x > 3 && x < 5), `${kind}: the hall's ceiling is two storeys up`);
        assert.ok(has((x, y, z) => y > 4.0 && y < 4.2 && x > 3.2 && x < 4.8 && z > 2.9 && z < 3.0), `${kind}: the rail is at the gallery's edge`);
        assert.ok(has((x, y, z) => Math.abs(y - 3.2) < 0.01 && x > 2.9 && x < 6.1 && z > 1.99 && z < 2.1), `${kind}: the gallery has a floor`);
        assert.ok(!has((x, y, z) => y < 0.05 && x > 3.3 && x < 5.7 && z > 2.2 && z < 2.8), `${kind}: and nothing of it is left on the ground`);
    }
});

test("mechanisms: a hall's ladder is climbed in sight", () => {
    const ends = ladderEnds(HALL);
    assert.deepEqual(ends, { low: [2, 3], high: [2, 2] }, "the ladder's foot is in the hall, its head on the gallery");
    const from = { x: 7, y: 1.6, z: 12.6, yaw: 0, pitch: 0 }, to = { x: 7, y: 4.8, z: 7, yaw: 0, pitch: 0 };
    const climb = { from, to, ladder: [7, 9.4], face: 0, up: true, start: 0 };
    let last = 0;
    for (let t = 0; t < CLIMB_SECONDS; t += 0.02) {
        const { camera, fade } = climbCamera(climb, t);
        assert.equal(fade, 0, "the view never goes dark");
        assert.ok(camera.y >= last - 0.03 && camera.y <= 4.9, "and only rises");
        last = Math.max(last, camera.y);
    }
    assert.ok(Math.abs(last - 4.8) < 0.05, "to the gallery's height");
    assert.equal(climbCamera(climb, CLIMB_SECONDS), null, "then the game's camera has it");
});

// ---- floors of many levels: side by side on the map, one over another in the view

// Two levels: the second, five cells by six, lies over the ground from its cell (1, 0).
const TOWER = {
    rows: [
        "#############",
        "##(....##)..#",
        "##.....##ooo#",
        "##.....##ooo#",
        "##.....##...#",
        "##..E..##L###",
        "#############",
    ],
    levels: [[0, 0, 8, 7, 0, 0], [8, 0, 5, 7, 1, 0]],
};

test("levels: each is laid over the ground, ladder over ladder", () => {
    const maps = levelMaps(TOWER.rows, TOWER.levels);
    assert.equal(maps.length, 2);
    assert.ok(maps.every((m) => m.length === 7 && m.every((r) => r.length === 8)), "each as wide as the ground");
    assert.equal(maps[0][1][2], "(");
    assert.equal(maps[1][1][2], ")", "the ladder's head is right over its foot");
    assert.equal(maps[1][3][3], "o");
    assert.equal(maps[1][3][7], "#", "all is rock about the upper level");
    assert.equal(ladderSide(maps[0], 2, 1), 0, "the ladder stands against the rock to its north");
    assert.deepEqual(hallFires(maps).map(([k, , , up]) => [k, up]), [[1, 1]], "one fire hangs in the hall, from the ceiling over it");
});

test("levels: a tall hall has a fire on every other level of it", () => {
    const hole = ["#####", "#ooo#", "#ooo#", "#ooo#", "#####"], floor = hole.map((r) => r.replaceAll("o", "."));
    assert.deepEqual(hallFires([floor, hole, hole, hole, hole]), [[2, 2, 2, 3], [4, 2, 2, 1]]);
});

test("levels: the upper stands on the lower, open to it over the hall", () => {
    for (const kind of ["stair", "cistern", "vault", "abyss", "ruin", "pens"]) {
        const anim = [], m = meshBuilder({ kind, ...TOWER }, { anim }), V = m.vertices;
        const has = (f) => { for (let i = 0; i < V.length; i += VERTEX_FLOATS) if (f(V[i] / 2.8, V[i + 1], V[i + 2] / 2.8)) return true; return false; };
        const near = (a, b) => Math.abs(a - b) < 0.02;
        assert.ok(m.indices.every((i) => i < V.length / VERTEX_FLOATS), `${kind}: every triangle has its corners`);
        assert.equal(m.skin.length * VERTEX_FLOATS, V.length * 10, `${kind}: every corner has its bones`);
        assert.ok(has((x, y, z) => near(y, STOREY) && x > 1.9 && x < 5.1 && z > 3.9 && z < 5.1), `${kind}: the second level has a floor`);
        assert.ok(!has((x, y, z) => y > STOREY - 0.15 && y < STOREY + 0.02 && x > 2.2 && x < 4.8 && z > 2.2 && z < 3.8), `${kind}: but none over the hall`);
        assert.ok(has((x, y, z) => near(y, STOREY * 2) && x > 2 && x < 5 && z > 2 && z < 4), `${kind}: the hall's ceiling is the top level's`);
        assert.ok(has((x, y, z) => y > STOREY + 0.75 && y < STOREY + 0.95 && x > 2 && x < 5 && z > 1.9 && z < 2.05), `${kind}: a rail runs along the drop`);
        const lever = m.anim.find((i) => i.kind === "mech");
        assert.ok(lever && lever.bones.some((b) => b.pivot[1] > STOREY), `${kind}: a lever upstairs turns where it stands`);
        assert.ok(m.lanterns.some((l) => l[7] > 12 && l[1] > STOREY), `${kind}: a great fire lights the hall`);
        assert.ok(m.torches.every((t) => t[1] < STOREY * 2), `${kind}: torches are on their own levels`);
    }
});

test("levels: a floor of one level is built as it was", () => {
    const grid = { kind: "stair", rows: HALL }, a = meshBuilder(grid), b = meshBuilder({ ...grid, levels: [] });
    assert.deepEqual(a.vertices, b.vertices);
});

test("levels: the scene's lines are read, and forgotten with the floor", async () => {
    const { newScene, applyScene, sceneRecord } = await import("../OnlineResume/wwwroot/js/vault-scene.js");
    const s = newScene();
    applyScene(s, "kind stair\nlevel 0 0 8 7 0 0\nlevel 8 0 5 7 1 0\nlevel 0 0 0 7 0 0\nlevel x 0 5 7 1 0\ncamera 1500 30400 2500 0 0\n");
    const r = sceneRecord(s, {});
    assert.deepEqual(r.levels, TOWER.levels);
    assert.ok(r.camera.some((v) => Math.abs(v - 30.4) < 1e-6), "the eye may be at the top of a tower");
    applyScene(s, "kind stair\n");
    assert.deepEqual(sceneRecord(s, {}).levels, []);
    const src = rendererSource();
    assert.ok(src.includes("JSON.stringify(state.levels || [])"), "a floor's levels are part of the mesh key");
    const razor = fs.readFileSync(new URL("../OnlineResume.Client/Components/VaultGame.razor", import.meta.url), "utf8");
    assert.ok(razor.includes("levels = scene.Levels"), "the game page passes them on");
});

test("leaks: a wandering leak drifts without the floor being built again", async () => {
    const { leakBones, DRIFT_SECONDS } = await import("../OnlineResume/wwwroot/webgpu/mechanisms.js");
    const m = meshBuilder({ kind: "stair", rows: HALL, leaks: [[4.5, 4.5]] });
    const slot = m.anim.findIndex((a) => a.kind === "leak"), inst = m.anim[slot];
    assert.ok(inst, "it is a moving part of the scene");
    assert.ok(m.skin.some((v, i) => i % 10 === 0 && v === slot + 1), "its corners go with it");
    const from = inst.at[0], to = [from[0] + 2.8, from[1]];
    const x = (t, p) => leakBones(inst, [p], t)[0][12];
    assert.equal(x(10, from), 0, "it starts where it was built");
    assert.equal(x(11, to), 0, "it glides");
    const half = x(11 + DRIFT_SECONDS / 2, to);
    assert.ok(half > 1.2 && half < 1.6, "on its way: " + half);
    assert.ok(Math.abs(x(12, to) - 2.8) < 1e-6, "and is there");
    assert.ok(rendererSource().includes("const leakKey = Array.isArray(state.leaks) ? state.leaks.length : 0;"), "where it is does not rebuild the floor");
    // a place with no leaks has 0 of them, which is what it had: nothing to build again
    assert.ok(rendererSource().includes("leakKey !== (state.leakKey || 0)"), "and a place without any is not built at every step");
});
