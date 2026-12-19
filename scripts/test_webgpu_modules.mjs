import test from "node:test";
import assert from "node:assert/strict";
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
import { createNesBgm, FM_PATCHES, TRACKS, planMoodLayers } from "../OnlineResume/wwwroot/webgpu/nes-bgm.js";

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

test("spell-vfx: every special move has its own visual", () => {
    const fx = Object.create(FxBurstSystem.prototype);
    fx.bursts = [];
    fx.meshes = new Map();
    const sig = (move, ftype = 2) => {
        fx.bursts = [];
        fx.spawn(ftype, 0.5, 10.0, move);
        assert.ok(fx.bursts.length > 0, `${move} spawns a visual`);
        return JSON.stringify(fx.bursts.map((b) =>
            [b.mesh, b.x.toFixed(2), b.y, b.g1, b.spin, b.tint.join(",")]));
    };
    const moves = ["cleave", "sunder", "slipstep", "phantom-rend",
        "throat-cut", "ash-ward", "iron-oath", "last-stand",
        "ember-lance", "cinder-burst", "immolate", "soulfire-ruin",
        "dread-note", "hollow-chime", "requiem", "sanctuary-bell",
        "mend", "field-dressing", "threshold-grace", "recall-chant"];
    const seen = new Set(moves.map((mv) => sig(mv)));
    assert.equal(seen.size, moves.length,
        "no two special moves share the same visual");
    // Sword moves slash with the sword model, not the arcane arc.
    for (const mv of ["cleave", "sunder", "phantom-rend", "throat-cut"]) {
        fx.bursts = [];
        fx.spawn(1, 0.5, 10.0, mv);
        assert.ok(fx.bursts.some((b) => b.mesh === "fx_slash"),
            `${mv} uses fx_slash`);
        assert.ok(!fx.bursts.some((b) => b.mesh === "fx_arc"),
            `${mv} no longer borrows fx_arc`);
    }
    // Slipstep is a wind move: the green swirl arc.  The Yuan
    // wind mesh came out as a solid slab, so it is not used.
    fx.bursts = [];
    fx.spawn(1, 0.5, 10.0, "slipstep");
    assert.ok(fx.bursts.some((b) => b.mesh === "fx_arc"),
        "slipstep uses the wind swirl");
    // Teeth and claws use the fang model; a maul crushes.
    for (const mv of ["bite", "rend"]) {
        fx.bursts = [];
        fx.spawn(1, 0.5, 10.0, mv);
        assert.ok(fx.bursts.some((b) => b.mesh === "fx_fang"),
            `${mv} uses fx_fang`);
    }
    fx.bursts = [];
    fx.spawn(1, 0.5, 10.0, "maul");
    assert.ok(fx.bursts.some((b) => b.mesh === "fx_spike"),
        "maul crushes with fx_spike");
    // The lance is a line of heat, not a floating orb.
    fx.bursts = [];
    fx.spawn(2, 0.5, 10.0, "ember-lance");
    assert.ok(fx.bursts.some((b) => b.mesh === "fx_bolt"),
        "ember-lance strikes with fx_bolt");
    // Enemy attack names land on the same table.
    fx.bursts = [];
    fx.spawn(3, 0.5, 10.0, "Rend");
    assert.ok(fx.bursts.some((b) => b.mesh === "fx_fang" &&
        b.tint[0] > b.tint[1]), "enemy Rend is a red slash");
    // A ward blooms over the party, not the enemy.
    fx.bursts = [];
    fx.spawn(2, 0.5, 10.0, "ash-ward");
    assert.ok(fx.bursts.every((b) => Math.abs(b.x) < 0.01 &&
        b.mesh === "fx_canopy"), "ash-ward covers the party");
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
    assert.ok(app.includes("webgpu3d.js?v=35"),
        "renderer module URL carries the new cache version");
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes('window.addEventListener("pointerdown", unlock, { capture: true, passive: true })'),
        "audio unlock runs before the game consumes the click");
    assert.ok(src.includes('window.addEventListener("touchstart", unlock, { capture: true, passive: true })'),
        "touch also unlocks title music");
    assert.ok(src.includes('if (!state.kind || state.kind === "title") bgm.setTrack("title");'),
        "a gesture on the title screen explicitly selects the title song");
    assert.ok(src.includes('state.kind = "title";'),
        "title scenes record the title as the current screen");
});

test("webgpu3d: specialized shop doors and the dungeon camp stall render", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes("c === 'W'"), "smithy door gets a facade");
    assert.ok(src.includes("c === 'A'"), "relief door gets a facade");
    assert.ok(src.includes("c === 'S' && !town"), "dungeon stall is not a town facade");
    assert.ok(src.includes("camp trader's stall"), "dungeon trader renders as a stall");
});

test("webgpu3d: the dungeon shrine is a shrine, not a shop front", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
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
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("Wandering leaks")[1].split("Cave dressing")[0];
    assert.ok(seg.includes("const seed ="),
        "the leak column defines its own seed (a bare seed throws and strands the renderer)");
    assert.ok(seg.includes("MAT_PORTAL"), "the leak column still draws");
});

test("webgpu3d: a failed floor build does not strand the battle layout", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("setMesh(meshBuilder({")[1].split("state.nedo")[0];
    assert.ok(seg.includes("catch"),
        "mesh build errors are caught instead of escaping the frame loop");
    assert.ok(seg.includes('state.mapKey = ""'),
        "a failed build clears the map key so the next scene retries");
});

test("webgpu3d: indoor battle stages are closed rooms with light over the enemy line", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("Phantasy Star II framing")[1].split("Place each living")[0];
    assert.ok(seg.includes("closed ceiling"),
        "indoor battles get a ceiling, not a void over the back wall");
    assert.ok(seg.includes("-4.4"),
        "lanterns hang over the enemy line, inside light range of the camera");
    assert.ok(seg.includes("MAT_FLAME"),
        "wall torches are drawn fixtures, not bare light positions");
});

test("webgpu3d: cloth hangs still underground and steps cheap", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("NeDO (113K-param")[1].split("Directional shadow map")[0];
    assert.ok(seg.includes("[0, 0, 0]"),
        "no wind indoors: only spell blasts move dungeon cloth");
    assert.ok(seg.includes("nedoTick % 4"),
        "still indoor cloth steps at quarter rate, not every other frame");
});

test("webgpu3d: cloth has a cheap play tier and a full-solver intro showcase", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const townSeg = src.split("state.clothPlayPieces = townPieces")[1] || "";
    assert.ok(townSeg.includes("showcaseUntil"),
        "entering town from the title opens a timed cloth showcase");
    assert.ok(townSeg.includes("cols: 11, rows: 15"),
        "the showcase adds one high-resolution hero banner at the gate");
    const stepSeg = src.split("NeDO (113K-param")[1].split("Directional shadow map")[0];
    assert.ok(stepSeg.includes("showcase ? 5"),
        "the showcase runs the full solver at five iterations");
    assert.ok(stepSeg.includes("nedoTick % 3"),
        "ordinary outdoor play steps cloth at a cheaper third rate");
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

test("fm-bgm: battle layers follow how the fight is going", () => {
    const start = planMoodLayers({ screen: "battle", party: 3, partyAtStart: 3, foes: 3, foesAtStart: 3 });
    assert.ok(start.lead > 0 && start.bass > 0 && start.harm > 0 && start.drum > 0,
        "an even fight plays the full band");
    const winning = planMoodLayers({ screen: "battle", party: 3, partyAtStart: 3, foes: 1, foesAtStart: 3 });
    assert.ok(winning.drum >= start.drum && winning.harm > 0,
        "foes falling lifts the drums and keeps the harmony");
    const losing = planMoodLayers({ screen: "battle", party: 2, partyAtStart: 3, foes: 1, foesAtStart: 3 });
    assert.equal(losing.harm, 0, "a fallen member thins the song to lead and bass");
    assert.ok(losing.drum < start.drum, "losing softens the drums even while winning on foes");
});

test("webgpu3d: scenes feed party size and battle status to the music", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes("sfx.setMood(state.lastMood)"), "renderer hands mood to the music facade");
    assert.ok(src.includes("setMood(input) { bgm.setMood(input); }"),
        "the facade forwards mood to the engine (bgm itself is factory-scoped)");
    assert.ok(src.includes("battleStart"), "the renderer remembers how the fight began");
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
    const renderer = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(!renderer.includes("Math.abs(Math.sin(time * 6.4"),
        "no second pelvis bob fights the clip's own dip");
});

test("models: the browser parser actually reads clips from a bin", async () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const a = src.indexOf("async function loadMonsterMesh");
    const b = src.indexOf("// ---------------------------------------------------------------- shaders");
    assert.ok(a > 0 && b > a, "parser found");
    let code = src.slice(a, b).replaceAll("import.meta.url", '"file:///x/"');
    const modelsDir = path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/models");
    const sandbox = {
        monsterCache: {},
        pendingBattleGrid: null, pendingTownGrid: null,
        pendingDungeonGrid: null,
        state: { device: null, kind: "" },
        setMesh: () => {},
        TextDecoder,
        MODEL_REV: "test",
        URL: class { constructor(u) { this.u = u; } },
        fetch: async (url) => {
            const m = /models\/([\w-]+\.bin)/.exec(url.u);
            const file = path.join(modelsDir, m[1]);
            const data = fs.readFileSync(file);
            return { ok: true, arrayBuffer: async () =>
                data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
        },
        console,
    };
    vm.createContext(sandbox);
    vm.runInContext(code + "\nthis.__load = loadMonsterMesh;", sandbox);
    const mesh = await sandbox.__load("npc_townsfolk");
    assert.ok(mesh, "mesh parsed");
    assert.ok(mesh.clips, "clips parsed (unaligned clip data must not throw)");
    assert.ok(mesh.clips.walk, "walk clip present");
    assert.ok(Math.abs(mesh.clips.walk.duration - 1.2) < 0.01,
        "walk duration is the learned 1.2 s");
    assert.ok(mesh.skin && mesh.skin.length > 0, "skin weights parsed");
});

test("walk-cycle: patrols move at walking speed, not a sprint", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes("const speed = 0.9 * (inst.scale || 1)"),
        "patrol speed is a constant natural walk");
    assert.ok(src.includes("dt * speed / (0.73 * (mesh.height || 1)"),
        "leg phase follows the distance actually travelled");
});

test("walk-cycle: gait learned from the Rocketbox walk clip", () => {
    for (const rel of ["../scripts/build_npcs.py", "../scripts/build_monsters.py"]) {
        const src = fs.readFileSync(path.resolve(import.meta.dirname, rel), "utf8");
        assert.ok(src.includes("RB_WALK"), `${rel} embeds the Rocketbox gait table`);
        assert.ok(src.includes("rb_walk_sample"), `${rel} samples the learned gait`);
        assert.ok(src.includes("1.200"), `${rel} walks at the measured 1.2 s cycle`);
    }
    const renderer = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(renderer.includes("0.73 * (mesh.height || 1)"),
        "walk phase advances by the learned stride length");
});

test("webgpu3d: battle uses the Phantasy Star II framing", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes("Phantasy Star II framing, Vaultfall ground"),
        "only the view angle is borrowed, not the backdrop");
    assert.ok(!src.includes("raised dais"), "no stone dais under the enemies");
    assert.ok(!src.includes("my: 0.5"), "monsters stand on the ground, not raised");
    assert.ok(src.includes("const mz = -2.35 - Math.abs(i - (n - 1) * 0.5) * 0.32"),
        "enemy line stays centred and well back");
    assert.ok(src.includes("const mz = 2.30;"), "party line stays in the foreground");
    assert.ok(src.includes("-2.67 + enemyHalf / (tanHalf * aspect)"),
        "camera framing accounts for the deeper enemy line");
});

test("webgpu3d: battle camera frames party and enemies to the viewport", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes("function frameBattleCamera"), "framing helper exists");
    assert.ok(src.includes("state.battleBaseCam"), "raw scene camera is kept for reframing");
    assert.ok(src.includes("partyHalf / (tanHalf * aspect)"),
        "pull-back is driven by viewport aspect");
    assert.ok(src.includes("frameBattleCamera({...state.battleBaseCam})"),
        "resize reframes the battle camera");
    assert.ok(src.includes("cam.pitch - 0.07"), "camera sits low behind the party, near level");
});

test("webgpu3d: victory music resume follows the current scene", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(!src.includes("victoryTimer"),
        "no fanfare timer: a cleared timer strands the victory loop");
    const seg = src.split("wasBattle && !isBattle")[1].split("} else {")[0];
    assert.ok(seg.includes("sfx.setTrack(baseKind)"),
        "the first scene back in the world restarts its own music");
});

test("webgpu3d: battle stands the party with backs to camera", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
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

test("webgpu3d: the waystone is not dressed as a portal", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const xSeg = src.split("c === 'X'")[1].split("else if")[0];
    assert.ok(!xSeg.includes("facade("), "waystone must not use the vortex facade");
    assert.ok(xSeg.includes("MAT_PORTAL") && xSeg.includes("1.0, 0.80, 0.30"),
        "waystone shows the golden exit ring");
    const pSeg = src.split("c === 'P'")[1].split("else if")[0];
    assert.ok(pSeg.includes("dropRows"), "deep portal still shows its far side");
});

test("webgpu3d: the portal vortex wears its tint, not a hardcoded blue", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("matId == 13")[1].split("matId == 14")[0];
    assert.ok(!seg.includes("0.12, 0.30, 0.95"),
        "vortex must not hardcode the washed-out blue");
    assert.ok(seg.includes("tint *"), "vortex colour comes from the cell tint");
    assert.ok(!seg.includes("1.2 + rim * 1.4"),
        "vortex emissive must not blow out to a white slab");
});

test("webgpu3d: the far-side miniature straddles the portal plane and glows", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const pSeg = src.split("c === 'P'")[1].split("else if")[0];
    assert.ok(pSeg.includes("y + 0.50"),
        "miniature sits on the portal plane, visible from both sides");
    assert.ok(pSeg.includes("MAT_IRON, 0.55"),
        "miniature blocks carry emissive so they read in the dark");
});

test("webgpu3d: battles keep our biome backdrops, not the borrowed grid void", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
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
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("function updateBoneMats")[1].split("updateBoneMats._last = time")[0];
    assert.ok(seg.includes("inst.kind === \"party\""),
        "party instances get their own bone placement branch");
    assert.ok(seg.includes("C = [inst.mx, 0, inst.mz]; s = inst.es"),
        "party bones are placed at the stage slot with the stage scale");
});

test("webgpu3d: patrols walk at a constant speed and never collapse to bind pose", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    const seg = src.split("inst.kind === \"npc\" && inst.walkTag > 0")[1]
        .split("const bones = sampleClipBones")[0];
    assert.ok(!seg.includes("Math.sin(walkArg)"),
        "patrol position must not ride a sine (fast middle, dead ends)");
    assert.ok(seg.includes("inst._dist"),
        "patrol advances by distance at a constant speed");
    assert.ok(!src.includes("bn.t = [bn.t[0] * f"),
        "bone translations must not be scaled toward bind pose at lane ends");
    assert.ok(!src.includes("patrol.blend"),
        "the walk pose must not fade out as the patrol turns");
});

test("spell-vfx: every ability has its own effect signature", async () => {
    const { MOVE_FX } = await import(
        "../OnlineResume/wwwroot/webgpu/spell-vfx.js");
    const tab = fs.readFileSync(path.resolve(import.meta.dirname,
        "../../dungeon_crawler/data/abilities.tab"), "utf8");
    const ids = [...tab.matchAll(/^id=(\S+)/gm)].map((m) => m[1]);
    assert.ok(ids.length >= 28, "ability list read from the game data");
    const sig = (spec) => spec.map((b) => [
        b.m, b.at || "enemy", b.g1 < b.g0 ? "shrink" : "grow",
    ].join(":")).sort().join("|");
    const seen = new Map();
    for (const id of ids) {
        assert.ok(MOVE_FX[id], `ability ${id} has an effect recipe`);
        const s = sig(MOVE_FX[id]);
        assert.ok(!seen.has(s),
            `ability ${id} repeats the effect of ${seen.get(s)}`);
        seen.set(s, id);
    }
});

test("mpfb: every NPC skin comes from the rig, not distance guesses", () => {
    for (const model of ["npc_guard", "npc_merchant", "npc_townsfolk",
        "npc_townsfolk_b", "npc_townsfolk_c", "npc_keeper"]) {
        const buf = fs.readFileSync(path.resolve(import.meta.dirname,
            `../OnlineResume/wwwroot/webgpu/models/${model}.bin`));
        const vc = buf.readUInt32LE(8), ic = buf.readUInt32LE(12);
        const skinOff = 16 + vc * 64 + ic * 4;
        let blended = 0;
        for (let i = 0; i < vc; i++) {
            const x = buf.readFloatLE(16 + i * 64), y = buf.readFloatLE(16 + i * 64 + 4),
                z = buf.readFloatLE(16 + i * 64 + 8);
            if (y < 0.38 || y > 0.62 || Math.abs(x) < 0.04 || Math.abs(x) > 0.28 || Math.abs(z) > 0.22)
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
    for (const model of ["npc_townsfolk", "pilgrim", "sentinel", "warden"]) {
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
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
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

test("attacks: every weapon family has its own visual and swing", () => {
    const vfx = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/spell-vfx.js"), "utf8");
    assert.ok(vfx.includes("WEAPON_FX"), "weapon-family fx table exists");
    for (const fam of ["blade", "axe", "maul", "spear", "rapier", "knives",
        "bow", "staff", "wand", "orb", "handbell", "scalpel"])
        assert.ok(vfx.includes(`${fam}:`), `fx spec for ${fam}`);
    assert.ok(vfx.includes("WEAPON_FX[key]"), "spawn consults the weapon table");
    const renderer = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(renderer.includes("move: fxAbility"), "fx state carries the weapon family");
    assert.ok(renderer.includes("\"smash\"") && renderer.includes("\"thrust\""),
        "renderer picks smash and thrust clips by family");
    assert.ok(renderer.includes("\"shoot\"") && renderer.includes("\"cast\""),
        "renderer picks shoot and cast clips by family");
    for (const rel of ["../scripts/build_npcs.py", "../scripts/build_monsters.py"]) {
        const src = fs.readFileSync(path.resolve(import.meta.dirname, rel), "utf8");
        for (const clip of ["thrust", "smash", "shoot", "cast"])
            assert.ok(src.includes(`"${clip}"`), `${rel} authors the ${clip} clip`);
    }
    const game = fs.readFileSync(path.resolve(import.meta.dirname,
        "../../dungeon_crawler/appl/cmd/vaultfall.b"), "utf8");
    assert.ok(game.includes("battlemod->weapontype"), "game sends the attacker's weapon family");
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
    const src2 = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src2.includes("npc_townsfolk_b") && src2.includes("npc_townsfolk_c"),
        "town walkers use the variant models");
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
    assert.ok(src.includes("MODEL_REV"), "model fetch carries a revision");
    assert.ok(src.includes("models/${name}.bin?v=${MODEL_REV}"),
        "model URL is cache-busted by revision");
});

test("webgpu3d: abyss walls carry a seeded mosaic gem inlay", () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname,
        "../OnlineResume/wwwroot/webgpu/webgpu3d.js"), "utf8");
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
