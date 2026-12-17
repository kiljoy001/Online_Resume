import { NedoClothSystem } from "./nedo-cloth.js?v=8";
import { createNesBgm } from "./nes-bgm.js?v=5";
import { FxBurstSystem, BellNoteSystem } from "./spell-vfx.js?v=6";
import { createBattleOverlay } from "./battle-overlay.js?v=1";
import { PROCEDURAL_MATERIALS_WGSL } from "./procedural-materials.js?v=4";
import {
    DungeonBlockCache,
    biomeFromKind,
    planDungeonBlocks,
    pickBattleBlock,
    appendBlockToMesh,
    appendBlockLights,
} from "./dungeon-blocks.js?v=2";

let canvas = null;
let statsEl = null;
let messageEl = null;
let driverEl = null;
let pendingScene = null;

const state = {
    device: null,
    context: null,
    format: null,
    width: 0,
    height: 0,
    aspect: 1,
    sceneTexture: null,
    sceneView: null,
    depthTexture: null,
    depthView: null,
    shadowTexture: null,
    shadowView: null,
    shadowSampler: null,
    shadowPipeline: null,
    shadowBindGroup: null,
    shadowBindGroupLayout: null,
    skyPipeline: null,
    scenePipeline: null,
    particlePipeline: null,
    postPipeline: null,
    uniformBuffer: null,
    sceneBindGroup: null,
    postBindGroup: null,
    sceneBindGroupLayout: null,
    postBindGroupLayout: null,
    sampler: null,
    vertexBuffer: null,
    indexBuffer: null,
    indexCount: 0,
    camera: { x: 0, y: 1.6, z: 1.5, yaw: 0, pitch: -0.02 },
    targetCamera: null,
    keys: new Set(),
    dragging: false,
    lastX: 0,
    lastY: 0,
    time: 0,
    lastFrame: performance.now(),
    frames: 0,
    fps: 0,
    lastFpsTime: performance.now(),
    running: true,
    driven: false,
    sceneQueue: [],
    sceneLight: null,
    room: 0,
    manual: false,
    locked: false,
    mapKey: null,
    kind: "dungeon",
    torches: [],
    lanterns: [],
    worldScale: 1,
    fx: { type: 0, startTime: -10, tx: 0, tz: -1.15 },
    lastFxId: null,
    trauma: 0,
    hitStopUntil: 0,
    animTime: 0,
    stepBob: 0,
    prevChestCount: -1,
};

// ---------------------------------------------------------------- Web Audio retro SFX synth (JUICE)
const sfx = (() => {
    let ctx = null;
    let noiseBuf = null;
    function ensure() {
        if (!ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            try { ctx = new AC(); } catch { return null; }
        }
        if (ctx.state === "suspended") ctx.resume().catch(() => {});
        if (!noiseBuf && ctx) {
            const len = Math.floor(ctx.sampleRate * 0.25);
            noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
            const d = noiseBuf.getChannelData(0);
            for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        }
        return ctx;
    }
    const unlock = (e) => {
        ensure();
        if (e && e.type === "keydown" && (e.key === "m" || e.key === "M")) {
            bgm.toggleMute();
            return;
        }
        if (!state.kind || state.kind === "title") bgm.setTrack("title");
        bgm.ensureStarted();
        if (e && e.type === "pointerdown" && e.target && e.target.classList && e.target.classList.contains("vault-canvas")) {
            tone(580, 420, 0.045, "triangle", 0.12);
        }
    };
    window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
    window.addEventListener("touchstart", unlock, { capture: true, passive: true });
    window.addEventListener("keydown", unlock, { capture: true, passive: true });

    // Authentic NES 2A03 multi-section chiptune engine (37-60s loops, sustain ties, vibrato, one-shot intros)
    const bgm = createNesBgm({ ensure, tone, noise });

    function tone(freq, freqEnd, dur, type, vol, delay = 0) {
        const c = ensure();
        if (!c) return;
        const t0 = c.currentTime + delay;
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (freqEnd !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(c.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
    }

    function noise(dur, cutoff, vol, delay = 0) {
        const c = ensure();
        if (!c || !noiseBuf) return;
        const t0 = c.currentTime + delay;
        const src = c.createBufferSource();
        src.buffer = noiseBuf;
        const f = c.createBiquadFilter();
        f.type = "bandpass";
        f.frequency.setValueAtTime(cutoff, t0);
        f.Q.setValueAtTime(1.2, t0);
        const g = c.createGain();
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(f);
        f.connect(g);
        g.connect(c.destination);
        src.start(t0);
        src.stop(t0 + dur + 0.02);
    }

    return {
        setTrack(kind) { bgm.setTrack(kind); },
        step(kind) {
            const j = 0.92 + Math.random() * 0.16;
            if (kind === "trail") {
                noise(0.07, 680 * j, 0.14);
                tone(95 * j, 55 * j, 0.065, "triangle", 0.12);
            } else if (kind === "town") {
                tone(165 * j, 85 * j, 0.06, "triangle", 0.14);
                noise(0.045, 1400 * j, 0.08);
            } else {
                tone(115 * j, 58 * j, 0.075, "sine", 0.16);
                noise(0.05, 900 * j, 0.07);
            }
        },
        turn() {
            noise(0.04, 1600, 0.055);
        },
        chest() {
            const notes = [523.25, 659.25, 783.99, 1046.5];
            notes.forEach((n, i) => tone(n, n * 1.01, 0.24, "triangle", 0.22, i * 0.065));
            tone(1046.5, 1046.5, 0.38, "sine", 0.16, 0.20);
        },
        battleStart() {
            tone(146.8, 142.0, 0.18, "sawtooth", 0.18, 0.00);
            tone(174.6, 170.0, 0.18, "sawtooth", 0.18, 0.09);
            tone(220.0, 212.0, 0.36, "sawtooth", 0.22, 0.18);
        },
        victory() {
            // Brief celebratory brass sparkle layered over the FF victory fanfare
            const notes = [523.25, 659.25, 783.99, 1046.5];
            notes.forEach((n, i) => tone(n, n, i === 3 ? 0.36 : 0.12, "triangle", 0.16, i * 0.07));
        },
        levelUp() {
            // Sparkling rising major-9th RPG level-up chime
            const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
            notes.forEach((n, i) => {
                tone(n, n * 1.005, i === notes.length - 1 ? 0.48 : 0.16, "triangle", 0.22, i * 0.055);
                tone(n * 0.5, n * 0.5, 0.18, "sine", 0.12, i * 0.055);
            });
        },
        statUp() {
            // Crisp stat-point boost chime
            tone(659.25, 880.0, 0.10, "triangle", 0.20, 0.00);
            tone(1046.5, 1046.5, 0.18, "sine", 0.18, 0.055);
        },
        fx(type) {
            if (type === 1) {
                noise(0.12, 2200, 0.26);
                tone(180, 48, 0.15, "sawtooth", 0.24, 0.02);
                tone(95, 38, 0.17, "triangle", 0.26, 0.02);
            } else if (type === 2) {
                noise(0.24, 1200, 0.20);
                tone(260, 680, 0.24, "sawtooth", 0.18);
                tone(520, 1040, 0.28, "sine", 0.16, 0.05);
            } else if (type === 3) {
                tone(440, 390, 0.44, "sine", 0.20);
                tone(453, 398, 0.44, "triangle", 0.18);
                tone(110, 62, 0.38, "sawtooth", 0.18);
            } else if (type === 4) {
                tone(440, 440, 0.22, "sine", 0.18, 0.00);
                tone(554.37, 554.37, 0.24, "sine", 0.18, 0.06);
                tone(659.25, 659.25, 0.32, "triangle", 0.20, 0.12);
            } else if (type === 5) {
                tone(520, 480, 0.22, "square", 0.14);
                tone(790, 740, 0.26, "triangle", 0.16);
            }
        },
        play(name) {
            // Exploration, item, waystone, shop, inn, and Wizardry dungeon event SFX
            if (name === "waystone") {
                // Ethereal shimmering warp-recall arpeggio + portal whoosh
                noise(0.42, 1600, 0.12, 0.0);
                [392.0, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
                    tone(f, f * 1.06, 0.18, "triangle", 0.17, i * 0.055);
                    tone(f * 2.0, f * 2.04, 0.14, "sine", 0.09, i * 0.055 + 0.02);
                });
            } else if (name === "use") {
                // Bright JRPG potion/item restore sparkle
                tone(523.25, 659.25, 0.11, "sine", 0.18, 0.00);
                tone(659.25, 783.99, 0.12, "triangle", 0.18, 0.065);
                tone(1046.5, 1046.5, 0.20, "sine", 0.17, 0.13);
            } else if (name === "equip") {
                // Crisp metallic armor/weapon latch clink
                noise(0.04, 4200, 0.12, 0.0);
                tone(620, 880, 0.06, "square", 0.12, 0.0);
                tone(980, 1240, 0.09, "triangle", 0.14, 0.045);
            } else if (name === "coin") {
                // Classic NES 2-note shop coin jingle (B5 -> E6)
                tone(987.77, 987.77, 0.075, "square", 0.13, 0.0);
                tone(1318.51, 1318.51, 0.22, "square", 0.13, 0.07);
            } else if (name === "rest") {
                // Warm inn lullaby harp chord
                [261.63, 329.63, 392.0, 523.25, 659.25].forEach((f, i) => {
                    tone(f, f, 0.34, "triangle", 0.15, i * 0.09);
                });
            } else if (name === "secret") {
                // Classic Wizardry/Zelda secret discovery chime + stone slide
                noise(0.30, 420, 0.16, 0.0);
                [392.0, 369.99, 311.13, 220.0, 207.65, 329.63, 415.30, 523.25].forEach((f, i) => {
                    tone(f, f, 0.11, "triangle", 0.15, i * 0.065);
                });
            } else if (name === "disarm") {
                // Wayfarer mechanical click + bright disarm chime
                noise(0.035, 3600, 0.14, 0.0);
                tone(740, 987.77, 0.09, "triangle", 0.16, 0.04);
                tone(1174.66, 1174.66, 0.16, "sine", 0.14, 0.11);
            } else if (name === "trap") {
                // Sharp iron snap + low pit thud
                noise(0.16, 1900, 0.26, 0.0);
                tone(220, 55, 0.22, "sawtooth", 0.22, 0.02);
                tone(110, 42, 0.24, "triangle", 0.24, 0.04);
            } else if (name === "shrine") {
                // Warm cathedral sanctuary chord
                [293.66, 440.0, 554.37, 659.25, 880.0].forEach((f, i) => {
                    tone(f, f, 0.42, "sine", 0.14, i * 0.06);
                });
            } else if (name === "fountain") {
                // Shimmering aqua water harp
                [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
                    tone(f, f * 1.02, 0.22, "sine", 0.14, i * 0.055);
                });
            } else if (name === "curse") {
                // Eerie descending tritone curse
                [392.0, 369.99, 277.18, 196.0].forEach((f, i) => {
                    tone(f, f * 0.94, 0.22, "sawtooth", 0.14, i * 0.085);
                });
            }
        },
    };
})();

let initialScene = window.webgpuScene && window.webgpuScene.pending;
if (initialScene) pendingScene = initialScene;

window.webgpuScene = {
    ready: () => !!state.device,
    hasScene: () => state.driven,
    setScene: (scene) => {
        if (!scene) return;
        if (!state.device) { pendingScene = scene; return; }
        if (state.manual) return;
        state.driven = true;
        if (driverEl) driverEl.textContent = "camera driven by DisVM · drag to take control";
        state.sceneQueue.push(scene);
        if (state.sceneQueue.length > 600) state.sceneQueue.shift();
    },
    clearScene: () => {
        state.manual = false;
        state.driven = false;
        state.sceneQueue.length = 0;
        state.sceneLight = null;
        state.targetCamera = null;
    },
    lock: () => { state.locked = true; },
    unlock: () => { state.locked = false; },
};

function showMessage(text) {
    if (!messageEl) { console.error(text); return; }
    messageEl.hidden = false;
    messageEl.textContent = text;
}

function fail(text) {
    console.error(text);
    showMessage(text);
}

// ---------------------------------------------------------------- material IDs

const MAT_STONE = 0;
const MAT_FLAGSTONE = 1;
const MAT_PLASTER = 2;
const MAT_WOOD = 3;
const MAT_COBBLE = 4;
const MAT_ROOF = 5;
const MAT_IRON = 6;
const MAT_WINDOW = 7;
const MAT_SIGN = 8;
const MAT_DIRT = 9;
const MAT_BARK = 10;
const MAT_FOLIAGE = 11;
const MAT_FLAME = 12;
const MAT_PORTAL = 13;
const MAT_TRIM = 14;
const MAT_ORGANIC = 15;
const MAT_LEAF_CARD = 16;
const MAT_WATER = 17;

// Preloaded Blender 3D monster meshes (.bin)
const MONSTER_MAP = {
    r: "rat",
    h: "hound",
    m: "moth",
    c: "crow",
    e: "eel",
    p: "pilgrim",
    s: "sentinel",
    w: "warden",
    b: "rat",
    f: "moth",
};
const monsterCache = Object.create(null);
// Instances animated by Blender clips (tag 20). Rebuilt with each scene mesh;
// the vertex shader reads bone matrices for instance index in uv.y.
let animInstances = [];
const MAX_ANIM_INSTANCES = 32;

function sampleClipBones(mesh, clipName, time, loop = true) {
    const clip = mesh && mesh.clips ? mesh.clips[clipName] : null;
    if (!clip) return null;
    let ft = time * clip.fps;
    if (loop) ft = ((ft % clip.nframes) + clip.nframes) % clip.nframes;
    else ft = Math.min(Math.max(ft, 0), clip.nframes - 1);
    const f0 = Math.floor(ft) % clip.nframes;
    const f1 = loop ? (f0 + 1) % clip.nframes : Math.min(f0 + 1, clip.nframes - 1);
    const fr = ft - Math.floor(ft);
    const nb = mesh.boneCount || 8, stride = nb * 7;
    const out = [];
    for (let b = 0; b < nb; b++) {
        const o0 = f0 * stride + b * 7, o1 = f1 * stride + b * 7;
        const F = clip.frames;
        // Quaternion slerp (shortest arc)
        let [w0, x0, y0, z0] = [F[o0], F[o0 + 1], F[o0 + 2], F[o0 + 3]];
        let [w1, x1, y1, z1] = [F[o1], F[o1 + 1], F[o1 + 2], F[o1 + 3]];
        let dot = w0 * w1 + x0 * x1 + y0 * y1 + z0 * z1;
        if (dot < 0) { w1 = -w1; x1 = -x1; y1 = -y1; z1 = -z1; dot = -dot; }
        let w, x, y, z;
        if (dot > 0.9995) {
            w = w0 + (w1 - w0) * fr; x = x0 + (x1 - x0) * fr; y = y0 + (y1 - y0) * fr; z = z0 + (z1 - z0) * fr;
            const il = 1 / Math.hypot(w, x, y, z); w *= il; x *= il; y *= il; z *= il;
        } else {
            const th = Math.acos(Math.min(1, dot)), st = Math.sin(th);
            const a = Math.sin((1 - fr) * th) / st, c = Math.sin(fr * th) / st;
            w = a * w0 + c * w1; x = a * x0 + c * x1; y = a * y0 + c * y1; z = a * z0 + c * z1;
        }
        out.push({
            q: [w, x, y, z],
            t: [F[o0 + 4] + (F[o1 + 4] - F[o0 + 4]) * fr, F[o0 + 5] + (F[o1 + 5] - F[o0 + 5]) * fr, F[o0 + 6] + (F[o1 + 6] - F[o0 + 6]) * fr],
        });
    }
    return out;
}

function quatToMat3(q) {
    const [w, x, y, z] = q;
    return [
        1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
        2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
        2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
    ];
}

// Bone world matrix (column-major mat4 into dst at float offset) for an
// instance whose bake transform is rotation Yaw (3x3 row-major) + centre C,
// with uniform model scale s: world = Yaw * S * Bone * S^-1 * Yaw^-1 about C.
function writeBoneMatrix(dst, off, yaw, C, s, bone) {
    const R = quatToMat3(bone.q);
    // R' = Yaw * R * Yaw^T
    const Rp = new Array(9);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) v += yaw[r * 3 + k] * R[k * 3 + j] * yaw[c * 3 + j];
        Rp[r * 3 + c] = v;
    }
    const st = [s * bone.t[0], s * bone.t[1], s * bone.t[2]];
    const yt = [
        yaw[0] * st[0] + yaw[1] * st[1] + yaw[2] * st[2],
        yaw[3] * st[0] + yaw[4] * st[1] + yaw[5] * st[2],
        yaw[6] * st[0] + yaw[7] * st[1] + yaw[8] * st[2],
    ];
    const tr = [
        C[0] - (Rp[0] * C[0] + Rp[1] * C[1] + Rp[2] * C[2]) + yt[0],
        C[1] - (Rp[3] * C[0] + Rp[4] * C[1] + Rp[5] * C[2]) + yt[1],
        C[2] - (Rp[6] * C[0] + Rp[7] * C[1] + Rp[8] * C[2]) + yt[2],
    ];
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) dst[off + c * 4 + r] = Rp[r * 3 + c];
    dst[off + 3] = 0; dst[off + 7] = 0; dst[off + 11] = 0;
    dst[off + 12] = tr[0]; dst[off + 13] = tr[1]; dst[off + 14] = tr[2]; dst[off + 15] = 1;
}
const NPC_MODELS = ["npc_guard", "npc_merchant", "npc_townsfolk", "npc_townsfolk_b", "npc_townsfolk_c", "npc_keeper"];
let pendingBattleGrid = null;
let pendingTownGrid = null;
let pendingDungeonGrid = null;
const dungeonBlocks = new DungeonBlockCache((biome) => {
    if (!state.device) return;
    if (pendingBattleGrid && biomeFromKind(state.kind) === biome && state.kind.startsWith("battle")) {
        setMesh(meshBuilder(pendingBattleGrid));
    } else if (pendingDungeonGrid && biomeFromKind(state.kind) === biome && !state.kind.startsWith("battle")) {
        setMesh(meshBuilder(pendingDungeonGrid));
    }
});

// Bump when any model .bin is rebuilt, so browsers drop cached meshes.
const MODEL_REV = "mpfb2";

async function loadMonsterMesh(name) {
    if (monsterCache[name]) return monsterCache[name];
    try {
        const url = new URL(`./models/${name}.bin?v=${MODEL_REV}`, import.meta.url);
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const buf = await resp.arrayBuffer();
        const hdr = new DataView(buf, 0, 16);
        const vcount = hdr.getUint32(8, true);
        const icount = hdr.getUint32(12, true);
        const verts = new Float32Array(buf, 16, vcount * 16);
        const indices = new Uint32Array(buf, 16 + vcount * 16 * 4, icount);
        let mnY = Infinity, mxY = -Infinity;
        for (let k = 1; k < verts.length; k += 16) {
            if (verts[k] < mnY) mnY = verts[k];
            if (verts[k] > mxY) mxY = verts[k];
        }
        // VMSH v2: Blender-authored animation clips after the index block.
        // VMSH v4: per-vertex skin indices+weights sit between indices and clips.
        let clips = null, boneCount = 8, skin = null;
        const version = hdr.getUint32(4, true);
        if (version >= 2) {
            try {
                const dv = new DataView(buf);
                let off = 16 + vcount * 16 * 4 + icount * 4;
                if (version >= 5) {
                    const s10 = new Float32Array(buf, off, vcount * 10); off += vcount * 10 * 4;
                    skin = new Float32Array(vcount * 8);
                    for (let vi = 0; vi < vcount; vi++) skin.set(s10.subarray(vi * 10, vi * 10 + 8), vi * 8);
                }
                else if (version >= 4) { skin = new Float32Array(buf, off, vcount * 8); off += vcount * 8 * 4; }
                if (version >= 3) { boneCount = dv.getUint32(off, true); off += 4; }
                const nclip = dv.getUint32(off, true); off += 4;
                const stride = boneCount * 7;
                clips = {};
                for (let ci = 0; ci < nclip; ci++) {
                    const nl = dv.getUint8(off); off += 1;
                    const cname = new TextDecoder().decode(new Uint8Array(buf, off, nl)); off += nl;
                    const dur = dv.getFloat32(off, true);
                    const nf = dv.getUint32(off + 4, true);
                    const fps = dv.getUint32(off + 8, true); off += 12;
                    const frames = new Float32Array(buf, off, nf * stride); off += nf * stride * 4;
                    clips[cname] = { duration: dur, nframes: nf, fps, frames };
                }
            } catch (e) {
                clips = null;
            }
        }
        // Wing pivot: the mean height of the innermost wing
        // vertices (tags 2/3), in model units.  The flap shader
        // rotates around this root; a fixed pivot sits above a
        // short flyer and turns the flap into a pendulum swing.
        let wingPivotY = 0;
        {
            const wings = [];
            for (let k = 0; k < verts.length; k += 16) {
                const tg = Math.round(verts[k + 14]) % 100;
                if (tg === 2 || tg === 3)
                    wings.push([Math.abs(verts[k]), verts[k + 1]]);
            }
            if (wings.length > 0) {
                wings.sort((a, b) => a[0] - b[0]);
                const roots = wings.slice(0, Math.max(4, wings.length >> 4));
                wingPivotY = roots.reduce((s, w) => s + w[1], 0) / roots.length;
            }
        }
        monsterCache[name] = { verts, indices, vcount, icount, height: Math.max(0.1, mxY - mnY), clips, boneCount, skin, wingPivotY };
        if (pendingBattleGrid && state.device && state.kind.startsWith("battle")) {
            setMesh(meshBuilder(pendingBattleGrid));
        } else if (pendingTownGrid && state.device && state.kind === "town" && name.startsWith("npc_")) {
            setMesh(meshBuilder(pendingTownGrid));
        }
        return monsterCache[name];
    } catch (e) {
        console.warn("vmesh load failed:", name, e);
        return null;
    }
}

function preloadMonsters() {
    for (const name of Object.values(MONSTER_MAP)) {
        loadMonsterMesh(name);
    }
    for (const name of NPC_MODELS) {
        loadMonsterMesh(name);
    }
}

// ---------------------------------------------------------------- shaders

const GLOBALS_WGSL = `
struct Light {
    posRange: vec4f,
    colorIntensity: vec4f,
};

struct Globals {
    viewProj: mat4x4f,
    lightViewProj: mat4x4f,
    camPos: vec4f,      // xyz = eye, w = time
    camForward: vec4f,  // xyz = forward, w = aspect
    camRight: vec4f,    // xyz = right, w = tanHalfFov
    camUp: vec4f,       // xyz = up, w = sceneMode (0=dungeon, 1=town, 2=trail)
    sunDir: vec4f,      // xyz = dir to sun, w = sunIntensity
    sunColor: vec4f,    // rgb = sun color, a = activeLightCount
    skyTop: vec4f,      // rgb = zenith/sky hemi, a = hemiStrength
    skyHorizon: vec4f,  // rgb = horizon/ground hemi, a = fogDensity
    fogColor: vec4f,    // rgb = fog color, a = fogHeightFalloff
    fx: vec4f,          // x = fxType (1=hit,2=magic,3=psycho,4=item,5=guard), y = prog 0..1, zw = target xz
    lights: array<Light, 6>,
};

@group(0) @binding(0) var<uniform> g: Globals;
`;

const SHADOW_WGSL = GLOBALS_WGSL + `
@vertex
fn vs(@location(0) pos: vec3f) -> @builtin(position) vec4f {
    return g.lightViewProj * vec4f(pos, 1.0);
}
`;

const PARTICLE_WGSL = GLOBALS_WGSL + `
struct POut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) color: vec4f,
};

fn phash(n: f32) -> f32 {
    return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> POut {
    let pid = vid / 6u;
    let cid = vid % 6u;
    var corners = array<vec2f, 6>(
        vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
        vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0)
    );
    let quad = corners[cid];
    let fid = f32(pid);
    let t = g.camPos.w;
    let mode = i32(g.camUp.w + 0.5);
    let r1 = phash(fid * 1.13 + 0.7);
    let r2 = phash(fid * 2.37 + 1.9);
    let r3 = phash(fid * 3.91 + 4.3);

    var wp = g.camPos.xyz;
    var sz = 0.025;
    var col = vec4f(1.0, 0.85, 0.55, 0.35);

    if (pid >= 96u) {
        // Phantasy Star 3D combat VFX particles (128 dedicated particles)
        let fxt = i32(g.fx.x + 0.5);
        let prog = g.fx.y;
        if (fxt == 0 || prog <= 0.0 || prog >= 1.0) {
            var dead: POut;
            dead.clip = vec4f(2.0, 2.0, 2.0, 1.0);
            dead.uv = vec2f(0.0);
            dead.color = vec4f(0.0);
            return dead;
        }
        let fi = f32(pid - 96u);
        let frac = fi / 128.0;
        let center = vec3f(g.fx.z, 1.15, g.fx.w);
        let a1 = phash(fi * 3.17 + 0.5) * 6.28318;
        let a2 = (phash(fi * 5.71 + 1.3) - 0.5) * 3.14159;
        let spd = 0.6 + phash(fi * 7.31 + 2.1) * 1.9;

        if (fxt == 1) {
            // HIT: Glowing diagonal blade slash arc + flying hot sparks
            if (pid < 144u) {
                let s = f32(pid - 96u) / 48.0;
                let sweep = smoothstep(s * 0.45, s * 0.45 + 0.25, prog);
                let fade = (1.0 - prog) * sweep;
                let arcX = (s - 0.5) * 1.85;
                let arcY = (0.5 - s) * 1.55 + sin(s * 3.14159) * 0.28;
                wp = center + vec3f(arcX, arcY, 0.55 + sin(s * 3.14159) * 0.22);
                sz = mix(0.14, 0.04, prog) * (0.45 + sin(s * 3.14159) * 0.85);
                col = vec4f(2.4, 2.0, 1.1, fade * 1.1);
            } else {
                let dir = vec3f(cos(a1) * cos(a2), sin(a2) + 0.35, sin(a1) * cos(a2));
                wp = center + vec3f(0.0, 0.0, 0.45) + dir * (prog * spd * 1.4) - vec3f(0.0, prog * prog * 1.3, 0.0);
                sz = mix(0.075, 0.015, prog);
                col = vec4f(2.6, 1.35, 0.35, (1.0 - prog) * 0.95);
            }
        } else if (fxt == 2) {
            // MAGIC: Fiery crimson-gold arcane burst + spiraling flame pillars
            let ringA = a1 + prog * 5.5;
            let rad = (0.15 + prog * 1.75) * (0.45 + 0.55 * frac);
            let rise = sin(prog * 3.14159) * 1.35 * (0.3 + frac) + (r2 - 0.5) * 0.8;
            wp = center + vec3f(cos(ringA) * rad, rise - 0.2, sin(ringA) * rad + 0.35);
            sz = mix(0.18, 0.04, prog) * (0.5 + 0.5 * r1);
            let hot = mix(vec3f(2.2, 0.45, 0.10), vec3f(2.6, 1.85, 0.55), r3);
            col = vec4f(hot, sin(prog * 3.14159) * 0.95);
        } else if (fxt == 3) {
            // PSYCHO: Counter-rotating electric violet & cyan psychic rings
            let sign = select(-1.0, 1.0, (pid % 2u) == 0u);
            let ringA = frac * 12.566 + prog * 7.5 * sign;
            let rad = (0.25 + sin(prog * 3.14159) * 1.45) * (0.5 + 0.5 * r1);
            let yOff = cos(ringA * 2.0) * 0.55 + (r2 - 0.5) * 0.9;
            wp = center + vec3f(cos(ringA) * rad, yOff, sin(ringA) * rad + 0.35);
            sz = mix(0.14, 0.03, prog);
            let pCol = mix(vec3f(1.6, 0.35, 2.6), vec3f(0.45, 2.2, 2.6), f32(pid % 2u));
            col = vec4f(pCol, sin(prog * 3.14159) * 0.95);
        } else if (fxt == 4) {
            // ITEM / HEAL: Rising emerald & gold Phantasy Star healing shimmer
            let ang = frac * 12.566 + prog * 4.5;
            let rad = 0.55 + r1 * 1.15;
            let yPos = 0.25 + fract(r2 + prog * 1.25) * 2.1;
            wp = vec3f(cos(ang) * rad, yPos, g.camPos.z - 1.7 + sin(ang) * 0.45);
            sz = (0.065 + r3 * 0.055) * sin(prog * 3.14159);
            let hCol = mix(vec3f(0.35, 2.2, 0.95), vec3f(2.4, 2.0, 0.65), f32(pid % 2u));
            col = vec4f(hCol, sin(prog * 3.14159) * 0.95);
        } else {
            // GUARD: Shimmering azure-gold protective ward ring
            let ang = frac * 6.28318 + prog * 2.5;
            let rad = 0.4 + prog * 1.1;
            wp = vec3f(cos(ang) * rad, 1.35 + sin(ang) * rad * 0.7, g.camPos.z - 1.5);
            sz = 0.08 * sin(prog * 3.14159);
            col = vec4f(0.65, 1.75, 2.5, sin(prog * 3.14159) * 0.9);
        }

        let world = wp + g.camRight.xyz * (quad.x * sz) + g.camUp.xyz * (quad.y * sz);
        var o: POut;
        o.clip = g.viewProj * vec4f(world, 1.0);
        o.uv = quad;
        o.color = col;
        return o;
    }

    if (mode == 0) {
        // Dungeon: rising embers near active torches (first 48) + ambient dust (last 48)
        let lcnt = i32(g.sunColor.a + 0.5);
        if (pid < 48u && lcnt > 1) {
            let li = 1 + i32(pid % u32(max(lcnt - 1, 1)));
            let lp = g.lights[li].posRange.xyz;
            let life = fract(t * (0.28 + r1 * 0.24) + r2);
            let ang = r3 * 6.28318 + t * (1.2 + r1);
            let rad = (0.04 + life * 0.24) * (0.5 + 0.5 * r1);
            wp = lp + vec3f(cos(ang) * rad, life * 0.95 - 0.05, sin(ang) * rad);
            sz = mix(0.026, 0.008, life);
            let fade = sin(life * 3.14159);
            col = vec4f(1.4, 0.65, 0.16, fade * 0.85);
        } else {
            let span = 9.0;
            let basePos = vec3f(
                (r1 - 0.5) * span + sin(t * 0.35 + fid) * 0.35,
                0.25 + fract(r2 + t * 0.025) * 2.5,
                (r3 - 0.5) * span + cos(t * 0.28 + fid * 1.3) * 0.35
            );
            wp = vec3f(g.camPos.x, 0.0, g.camPos.z) + basePos;
            sz = 0.018 + r1 * 0.012;
            col = vec4f(0.85, 0.78, 0.68, 0.22);
        }
    } else if (mode == 2) {
        // Forest trail: sunlit golden pollen motes drifting gently
        let span = 12.0;
        let basePos = vec3f(
            (r1 - 0.5) * span + sin(t * 0.45 + fid * 0.9) * 0.55,
            0.35 + fract(r2 + t * 0.03) * 2.6,
            (r3 - 0.5) * span + cos(t * 0.38 + fid * 1.1) * 0.55
        );
        wp = vec3f(g.camPos.x, 0.0, g.camPos.z) + basePos;
        sz = 0.024 + r1 * 0.018;
        let pulse = 0.55 + 0.45 * sin(t * 2.4 + fid * 3.1);
        col = vec4f(1.15, 1.05, 0.55, 0.38 * pulse);
    } else {
        // Town: warm sunlit dust motes
        let span = 12.0;
        let basePos = vec3f(
            (r1 - 0.5) * span + sin(t * 0.30 + fid) * 0.4,
            0.4 + fract(r2 + t * 0.02) * 2.8,
            (r3 - 0.5) * span + cos(t * 0.25 + fid) * 0.4
        );
        wp = vec3f(g.camPos.x, 0.0, g.camPos.z) + basePos;
        sz = 0.020 + r1 * 0.012;
        col = vec4f(1.0, 0.92, 0.74, 0.22);
    }

    let world = wp + g.camRight.xyz * (quad.x * sz) + g.camUp.xyz * (quad.y * sz);
    var o: POut;
    o.clip = g.viewProj * vec4f(world, 1.0);
    o.uv = quad;
    o.color = col;
    return o;
}

@fragment
fn fs(v: POut) -> @location(0) vec4f {
    let r2 = dot(v.uv, v.uv);
    if (r2 > 1.0) { discard; }
    let glow = exp(-r2 * 3.5);
    return vec4f(v.color.rgb * glow, v.color.a * glow);
}
`;

const NOISE_WGSL = `
fn hash21(p: vec2f) -> f32 {
    var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

fn hash22(p: vec2f) -> vec2f {
    var p3 = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}

fn vnoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2f(1.0, 0.0));
    let c = hash21(i + vec2f(0.0, 1.0));
    let d = hash21(i + vec2f(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm3(p: vec2f) -> f32 {
    var v = 0.0;
    var a = 0.5;
    var q = p;
    for (var i = 0; i < 3; i = i + 1) {
        v += a * vnoise(q);
        q = q * 2.03 + vec2f(17.1, 31.7);
        a *= 0.5;
    }
    return v;
}

fn fbm4(p: vec2f) -> f32 {
    var v = 0.0;
    var a = 0.5;
    var q = p;
    for (var i = 0; i < 4; i = i + 1) {
        v += a * vnoise(q);
        q = q * 2.02 + vec2f(13.7, 29.3);
        a *= 0.5;
    }
    return v;
}
`;

const SKY_WGSL = GLOBALS_WGSL + NOISE_WGSL + `
struct SkyOut {
    @builtin(position) pos: vec4f,
    @location(0) ndc: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) i: u32) -> SkyOut {
    var p = array<vec2f, 3>(
        vec2f(-1.0, -1.0),
        vec2f( 3.0, -1.0),
        vec2f(-1.0,  3.0)
    );
    var o: SkyOut;
    o.pos = vec4f(p[i], 0.9999, 1.0);
    o.ndc = p[i];
    return o;
}

@fragment
fn fs(v: SkyOut) -> @location(0) vec4f {
    let mode = i32(g.camUp.w + 0.5);
    if (mode == 0) {
        // Deep moody dungeon background
        let grad = clamp(v.ndc.y * 0.5 + 0.5, 0.0, 1.0);
        let c = mix(g.fogColor.rgb * 0.5, g.fogColor.rgb * 1.1, grad);
        return vec4f(c, 1.0);
    }

    let aspect = g.camForward.w;
    let tanHalf = g.camRight.w;
    let ray = normalize(
        g.camForward.xyz +
        g.camRight.xyz * (v.ndc.x * aspect * tanHalf) +
        g.camUp.xyz * (v.ndc.y * tanHalf)
    );

    let up = clamp(ray.y, 0.0, 1.0);
    let horizonT = pow(1.0 - up, 2.8);
    var sky = mix(g.skyTop.rgb, g.skyHorizon.rgb, horizonT);

    // Sun glow + crisp sun disc
    let sunD = normalize(g.sunDir.xyz);
    let sunCos = max(dot(ray, sunD), 0.0);
    let mie = pow(sunCos, 10.0) * 0.42 + pow(sunCos, 96.0) * 0.95;
    let disc = smoothstep(0.9975, 0.9993, sunCos) * 2.8;
    sky += g.sunColor.rgb * (mie + disc);

    // Soft drifting procedural cumulus clouds
    if (ray.y > 0.03) {
        let t = g.camPos.w * 0.015;
        let cloudUV = ray.xz / (ray.y + 0.18) * 1.45 + vec2f(t, t * 0.45);
        let n1 = fbm4(cloudUV);
        let n2 = fbm3(cloudUV * 2.3 - vec2f(t * 0.6, 0.0));
        let cov = smoothstep(0.46, 0.78, n1 * 0.75 + n2 * 0.25);
        let cloudLit = mix(vec3f(0.68, 0.74, 0.84), vec3f(1.08, 0.98, 0.86),
            clamp(0.45 + sunCos * 0.65, 0.0, 1.0));
        let fade = smoothstep(0.03, 0.22, ray.y);
        sky = mix(sky, cloudLit, cov * fade * 0.72);
    }

    // Distant hazy ridge silhouette along the horizon
    let az = atan2(ray.z, ray.x);
    let ridge = 0.015 + 0.032 * fbm3(vec2f(az * 3.5 + 4.2, 1.3));
    if (ray.y < ridge) {
        let ridgeCol = mix(g.fogColor.rgb * 0.55, g.fogColor.rgb * 0.88,
            smoothstep(-0.04, ridge, ray.y));
        sky = mix(ridgeCol, sky, smoothstep(ridge - 0.012, ridge, ray.y));
    }

    return vec4f(sky, 1.0);
}
`;

const SCENE_WGSL = GLOBALS_WGSL + NOISE_WGSL + PROCEDURAL_MATERIALS_WGSL + `
@group(0) @binding(1) var shadowTex: texture_depth_2d;
@group(0) @binding(2) var shadowSamp: sampler_comparison;

fn sampleShadow(worldPos: vec3f, normal: vec3f) -> f32 {
    let sp = g.lightViewProj * vec4f(worldPos + normal * 0.045, 1.0);
    let ndc = sp.xyz / max(sp.w, 0.0001);
    let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let inBounds = uv.x > 0.01 && uv.x < 0.99 && uv.y > 0.01 && uv.y < 0.99 && ndc.z > 0.0 && ndc.z < 1.0;
    let clampedUV = clamp(uv, vec2f(0.001), vec2f(0.999));
    let depth = clamp(ndc.z - 0.0012, 0.0, 1.0);
    let texel = 1.0 / 2048.0;
    var sum = 0.0;
    for (var dy = -1; dy <= 1; dy = dy + 1) {
        for (var dx = -1; dx <= 1; dx = dx + 1) {
            sum += textureSampleCompare(shadowTex, shadowSamp,
                clampedUV + vec2f(f32(dx), f32(dy)) * texel * 1.35, depth);
        }
    }
    return select(1.0, sum / 9.0, inBounds);
}

struct VSIn {
    @location(0) pos: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec4f, // rgb = tint, a = vertex AO
    @location(4) mat: vec4f,   // x = matId, y = emissive, z = seed, w = spare
    @location(5) skinIdx: vec4f,
    @location(6) skinW: vec4f,
};

struct VSOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) normal: vec3f,
    @location(2) world: vec3f,
    @location(3) color: vec4f,
    @location(4) mat: vec4f,
};

// Blender clip bone matrices, one mat4 per bone per animated instance.
@group(1) @binding(0) var<storage, read> boneMats: array<mat4x4f, 448>;
// Baked creature texture atlas (VMSH v5 Smart-UV bakes, one tile per model).
@group(2) @binding(0) var creatureTex: texture_2d<f32>;
@group(2) @binding(1) var creatureSamp: sampler;

@vertex
fn vs(v: VSIn) -> VSOut {
    var pos = v.pos;
    var nrm = v.normal;
    // Blender clip animation (tag 20) applies to every material, so armored
    // limbs move with organic ones. Scenery has mat.w == 0 and never enters.
    if (v.mat.w > 0.001 && i32(v.mat.z + 0.5) % 100 == 20) {
        let boneId0 = i32(v.mat.z + 0.5) / 100;
        let inst0 = i32(v.uv.y + 0.5);
        let wsum = v.skinW.x + v.skinW.y + v.skinW.z + v.skinW.w;
        if (wsum > 0.01) {
            // Smooth skinning: blend the four bone matrices weighted per
            // vertex, so elbows and knees bend instead of hinging whole
            // rigid chunks. Weights come from the VMSH v4 skin block.
            var sp = vec3f(0.0);
            var sn = vec3f(0.0);
            let sidx = array<i32, 4>(i32(v.skinIdx.x + 0.5), i32(v.skinIdx.y + 0.5), i32(v.skinIdx.z + 0.5), i32(v.skinIdx.w + 0.5));
            let swts = array<f32, 4>(v.skinW.x, v.skinW.y, v.skinW.z, v.skinW.w);
            for (var bi = 0; bi < 4; bi = bi + 1) {
                if (swts[bi] <= 0.001) { continue; }
                let bm = boneMats[inst0 * 14 + sidx[bi]];
                sp += swts[bi] * (bm * vec4f(pos, 1.0)).xyz;
                sn += swts[bi] * (bm * vec4f(nrm, 0.0)).xyz;
            }
            pos = sp;
            nrm = normalize(sn);
        } else {
            let bm0 = boneMats[inst0 * 14 + boneId0];
            pos = (bm0 * vec4f(pos, 1.0)).xyz;
            nrm = normalize((bm0 * vec4f(nrm, 0.0)).xyz);
        }
    }
    // Smooth 60fps procedural animation STRICTLY for MAT_ORGANIC (matId == 15) battle monsters
    let matId = i32(v.mat.x + 0.5);
    if (matId == 15 && v.mat.w > 0.001 && i32(v.mat.z + 0.5) % 100 != 20) {
        let t = g.camPos.w;
        let rawTag = i32(v.mat.z + 0.5);
        let boneId = rawTag / 100;
        let tag = rawTag % 100;
        let amp = v.mat.w;
        let mx = v.uv.x;
        let phase = v.uv.y;
        if (tag == 1) {
            // Skeletal idle articulation: breathing spine, predatory head nod, arm guard sway, tail whip
            let h = clamp(pos.y * 0.55, 0.0, 1.0);
            pos.y += sin(t * 3.4 + phase) * 0.036 * amp * h;
            pos.z += sin(t * 1.7 + phase) * 0.025 * amp * h;
            if (boneId == 2) {
                // Head Bone: subtle look-around tilt & predatory nod
                let nod = sin(t * 2.3 + phase * 1.7) * 0.06;
                let py = pos.y - 1.35;
                pos.z += py * nod;
                pos.x += sin(t * 1.1 + phase) * 0.035;
            } else if (boneId == 3 || boneId == 4) {
                // Left/Right Arm & Weapon Bones: shoulder-pivoted ready-stance sway
                let side = select(-1.0, 1.0, boneId == 3);
                let shY = 1.18;
                let ang = sin(t * 2.8 + phase) * 0.14 * side * amp;
                let ly = pos.y - shY;
                let ca = cos(ang); let sa = sin(ang);
                pos.y = shY + ly * ca;
                pos.z += ly * sa;
            } else if (boneId == 7) {
                // Tail / Cape Bone: trailing sinusoidal whip
                pos.x += sin(t * 4.2 + phase - pos.z * 2.0) * 0.11 * amp;
            }
        } else if (tag == 2 || tag == 3) {
            // True 3D hinged wingbeat rotation around the wing root.
            // The root height rides in skinW.y (scaled by the builder);
            // a fixed pivot sits above short flyers and turns the
            // flap into a pendulum swing.
            let side = select(-1.0, 1.0, tag == 2);
            let pivotY = select(1.05, v.skinW.y, v.skinW.y > 0.001);
            let lx = pos.x - mx;
            let ly = pos.y - pivotY;
            let beat = sin(t * 9.0 + phase);
            let ang = (beat * 0.58 + 0.10) * side * amp;
            let ca = cos(ang);
            let sa = sin(ang);
            let rx = lx * ca - ly * sa;
            let ry = lx * sa + ly * ca;
            // The body rises just after the downstroke, not on an
            // unrelated slow bob.
            let hov = sin(t * 9.0 + phase - 1.1) * 0.04 * amp;
            pos.x = mx + rx;
            pos.y = pivotY + ry + hov;
            pos.z += beat * 0.06 * amp * abs(lx);
            nrm = normalize(vec3f(nrm.x * ca - nrm.y * sa, nrm.x * sa + nrm.y * ca, nrm.z));
        } else if (tag == 4) {
            // Smooth serpentine coil sway (anchored at base, swaying upward)
            let h = clamp(pos.y * 0.65, 0.0, 1.2);
            pos.x += sin(t * 4.2 - pos.y * 2.2 + phase) * 0.10 * amp * h;
            pos.z += cos(t * 3.0 - pos.y * 1.8 + phase) * 0.05 * amp * h;
        } else if (tag == 5) {
            // Flyer body (has a wing root in skinW.y): rise just
            // after the downstroke.  Wingless floaters keep the
            // slow bob.
            let flyer = v.skinW.y > 0.001;
            pos.y += select(sin(t * 3.4 + phase) * 0.13,
                            sin(t * 9.0 + phase - 1.1) * 0.04, flyer) * amp;
        } else if (tag == 10) {
            // Skeletal Walking NPC patrolling East-West along an open avenue
            let cx = mx;
            let walkArg = t * 0.42 + phase;
            let disp = sin(walkArg) * amp;
            let vel = cos(walkArg);
            let facing = select(-1.0, 1.0, vel >= 0.0);
            let stride = t * 6.4 + phase * 3.0;
            var lx = (pos.x - cx) * facing;
            var ly = pos.y;
            if (boneId == 5 || boneId == 6) {
                // Hip-pivoted Left/Right Leg stride rotation
                let side = select(-1.0, 1.0, boneId == 5);
                let hipY = 0.76;
                let ang = sin(stride) * 0.46 * side;
                let dy = ly - hipY;
                let ca = cos(ang); let sa = sin(ang);
                lx = lx * ca - dy * sa;
                ly = hipY + lx * sa + dy * ca;
            } else if (boneId == 3 || boneId == 4) {
                // Shoulder-pivoted Left/Right Arm counter-swing
                let side = select(-1.0, 1.0, boneId == 3);
                let shY = 1.28;
                let ang = -sin(stride) * 0.38 * side;
                let dy = ly - shY;
                let ca = cos(ang); let sa = sin(ang);
                lx = lx * ca - dy * sa;
                ly = shY + lx * sa + dy * ca;
            } else if (boneId == 2) {
                // Head gentle look-around while strolling
                pos.z += sin(t * 1.6 + phase) * 0.03;
            }
            pos.x = cx + disp + lx;
            pos.y = ly + abs(sin(stride)) * 0.055;
            nrm = normalize(vec3f(nrm.x * facing, nrm.y, nrm.z));
        } else if (tag == 11) {
            // Skeletal Walking NPC patrolling North-South along an open street
            let cz = mx;
            let walkArg = t * 0.42 + phase;
            let disp = sin(walkArg) * amp;
            let vel = cos(walkArg);
            let facing = select(-1.0, 1.0, vel >= 0.0);
            let stride = t * 6.4 + phase * 3.0;
            var lz = (pos.z - cz) * facing;
            var ly = pos.y;
            if (boneId == 5 || boneId == 6) {
                let side = select(-1.0, 1.0, boneId == 5);
                let hipY = 0.76;
                let ang = sin(stride) * 0.46 * side;
                let dy = ly - hipY;
                let ca = cos(ang); let sa = sin(ang);
                lz = lz * ca - dy * sa;
                ly = hipY + lz * sa + dy * ca;
            } else if (boneId == 3 || boneId == 4) {
                let side = select(-1.0, 1.0, boneId == 3);
                let shY = 1.28;
                let ang = -sin(stride) * 0.38 * side;
                let dy = ly - shY;
                let ca = cos(ang); let sa = sin(ang);
                lz = lz * ca - dy * sa;
                ly = shY + lz * sa + dy * ca;
            } else if (boneId == 2) {
                pos.x += sin(t * 1.6 + phase) * 0.03;
            }
            pos.z = cz + disp + lz;
            pos.y = ly + abs(sin(stride)) * 0.055;
            nrm = normalize(vec3f(nrm.x, nrm.y, nrm.z * facing));
        }
        // Combat animations (battle monsters only: tag 1..5)
        if (tag >= 1 && tag <= 5) {
            let fxt = i32(g.fx.x + 0.5);
            // Phase 1 (fxt 1..3): Knockback recoil + squash-and-stretch on struck monster
            if ((fxt == 1 || fxt == 2 || fxt == 3) && g.fx.y > 0.0 && g.fx.y < 1.0 && abs(mx - g.fx.z) < 0.45) {
                let p = clamp(g.fx.y, 0.0, 1.0);
                let recoil = sin(p * 3.14159);
                pos.z -= recoil * 0.48;
                pos.x = mx + (pos.x - mx) * (1.0 + recoil * 0.16);
                pos.y = pos.y * (1.0 - recoil * 0.13);
            }
            // Phase 2 (fxt == 6): ONLY the single attacking monster winds up and lunges with skeletal arm cleave!
            if (fxt == 6 && g.fx.y > 0.0 && g.fx.y < 1.0 && abs(mx - g.fx.z) < 0.45) {
                let ap = clamp(g.fx.y, 0.0, 1.0);
                if (ap < 0.30) {
                    // Anticipation crouch, head roar tilt, and overhead arm/weapon wind-up!
                    let w = sin((ap / 0.30) * 1.5708);
                    pos.z -= w * 0.36;
                    if (boneId == 3 || boneId == 4) {
                        // Raise arms/weapons overhead around shoulder pivot
                        let shY = 1.15;
                        let dy = pos.y - shY;
                        let ang = -w * 0.85;
                        let ca = cos(ang); let sa = sin(ang);
                        pos.y = shY + dy * ca + w * 0.28;
                        pos.z += dy * sa - w * 0.18;
                    } else {
                        pos.y *= (1.0 - w * 0.15);
                    }
                } else if (ap < 0.72) {
                    // Explosive lunge forward + downward skeletal cleave swing!
                    let s = sin(((ap - 0.30) / 0.42) * 3.14159);
                    pos.z += s * 1.28 + pos.y * 0.22 * s;
                    pos.y += s * 0.22;
                    if (boneId == 3 || boneId == 4) {
                        // Downward forward strike arc
                        let shY = 1.15;
                        let dy = pos.y - shY;
                        let ang = s * 1.05;
                        let ca = cos(ang); let sa = sin(ang);
                        pos.y = shY + dy * ca;
                        pos.z += abs(dy) * sa * 0.65 + s * 0.35;
                    }
                } else {
                    // Crisp recovery snap back to stance
                    let r = 1.0 - ((ap - 0.72) / 0.28);
                    pos.z += r * 0.12;
                }
            }
        }
    }
    var o: VSOut;
    o.clip = g.viewProj * vec4f(pos, 1.0);
    o.uv = v.uv;
    o.normal = nrm;
    o.world = pos;
    o.color = v.color;
    o.mat = v.mat;
    return o;
}

struct MatSample {
    albedo: vec3f,
    bump: vec2f,
    rough: f32,
    metal: f32,
    emissive: vec3f,
};

// Staggered stone/brick ashlar pattern returning (mortarMask, cellId, bevelGrad)
fn ashlar(uv: vec2f, cols: f32, rows: f32) -> vec4f {
    let p = vec2f(uv.x * cols, uv.y * rows);
    let row = floor(p.y);
    let stagger = (row - floor(row * 0.5) * 2.0) * 0.5;
    let q = vec2f(p.x + stagger, p.y);
    let cell = floor(q);
    let f = fract(q);
    let j = hash21(cell);

    let mx = 0.055;
    let my = 0.085;
    let bx = smoothstep(0.0, mx, f.x) * smoothstep(0.0, mx, 1.0 - f.x);
    let by = smoothstep(0.0, my, f.y) * smoothstep(0.0, my, 1.0 - f.y);
    let mask = bx * by;

    let gx = (smoothstep(0.0, mx * 1.6, f.x) - smoothstep(1.0 - mx * 1.6, 1.0, f.x));
    let gy = (smoothstep(0.0, my * 1.6, f.y) - smoothstep(1.0 - my * 1.6, 1.0, f.y));
    return vec4f(mask, j, gx, gy);
}

fn evalMaterial(matId: i32, uv: vec2f, world: vec3f, n: vec3f, tint: vec3f,
                emissiveStr: f32, seed: f32, time: f32) -> MatSample {
    var m: MatSample;
    m.albedo = tint;
    m.bump = vec2f(0.0, 0.0);
    m.rough = 0.78;
    m.metal = 0.0;
    m.emissive = vec3f(0.0, 0.0, 0.0);

    if (matId == 0) {
        // MAT_STONE: Dungeon coursed ashlar stone with recessed mortar & dampness
        let warp = (fbm3(uv * 3.5) - 0.5) * 0.04;
        let a = ashlar(uv + vec2f(warp, warp * 0.7), 2.0, 4.0);
        let grain = fbm4(uv * 11.0 + vec2f(a.y * 17.0, a.y * 9.0));
        let fine = vnoise(uv * 34.0);
        let shade = 0.76 + a.y * 0.34 + (grain - 0.5) * 0.24 + (fine - 0.5) * 0.10;
        let warmCool = mix(vec3f(0.95, 0.96, 1.04), vec3f(1.06, 1.0, 0.92), hash21(vec2f(a.y * 71.0, seed)));
        let stoneCol = tint * shade * warmCool;
        let mortarCol = tint * vec3f(0.26, 0.24, 0.22);
        m.albedo = mix(mortarCol, stoneCol, a.x);

        // Damp moss/soot near floor
        let damp = smoothstep(0.85, 0.0, world.y) * smoothstep(0.35, 0.72, fbm3(world.xz * 1.8 + vec2f(world.y * 2.0)));
        m.albedo = mix(m.albedo, m.albedo * vec3f(0.58, 0.68, 0.52), damp * 0.55);

        let gx = (vnoise(uv * 18.0 + vec2f(0.05, 0.0)) - vnoise(uv * 18.0 - vec2f(0.05, 0.0)));
        let gy = (vnoise(uv * 18.0 + vec2f(0.0, 0.05)) - vnoise(uv * 18.0 - vec2f(0.0, 0.05)));
        m.bump = vec2f(a.z * 0.45 + gx * 0.35, a.w * 0.45 + gy * 0.35);
        m.rough = mix(0.92, mix(0.55, 0.28, damp), a.x);
    } else if (matId == 1) {
        // MAT_FLAGSTONE: Dungeon worn flagstones with damp specular puddles
        let a = ashlar(uv * 1.15, 2.0, 2.0);
        let wear = fbm4(world.xz * 2.2);
        let grit = vnoise(world.xz * 16.0);
        let stoneCol = tint * (0.78 + a.y * 0.28 + (wear - 0.5) * 0.24 + (grit - 0.5) * 0.08);
        let mortarCol = tint * 0.24;
        m.albedo = mix(mortarCol, stoneCol, a.x);
        let puddle = smoothstep(0.58, 0.76, fbm3(world.xz * 0.85 + vec2f(3.1, 7.4)));
        m.albedo *= mix(1.0, 0.70, puddle);
        m.bump = vec2f(a.z * 0.38, a.w * 0.38) * (1.0 - puddle * 0.75);
        m.rough = mix(0.68, 0.16, puddle);
    } else if (matId == 2) {
        // MAT_PLASTER: Warm hand-troweled limewash stucco
        let trowel = fbm4(uv * 4.5 + vec2f(seed * 3.1, 0.0));
        let fine = vnoise(uv * 28.0);
        let stain = smoothstep(0.65, 0.0, world.y) * 0.22;
        let streak = smoothstep(2.4, 3.0, world.y) * 0.14;
        m.albedo = tint * (0.88 + (trowel - 0.5) * 0.18 + (fine - 0.5) * 0.07) * (1.0 - stain - streak);
        let gx = vnoise(uv * 14.0 + vec2f(0.06, 0.0)) - vnoise(uv * 14.0 - vec2f(0.06, 0.0));
        let gy = vnoise(uv * 14.0 + vec2f(0.0, 0.06)) - vnoise(uv * 14.0 - vec2f(0.0, 0.06));
        m.bump = vec2f(gx * 0.22, gy * 0.22);
        m.rough = 0.86;
    } else if (matId == 3) {
        // MAT_WOOD: Dark oak timber beams & planks with wood grain
        let grainUV = vec2f(uv.x * 3.0, uv.y * 16.0);
        let rings = sin(grainUV.x * 12.0 + fbm3(grainUV * 0.6) * 6.5) * 0.5 + 0.5;
        let fiber = vnoise(vec2f(uv.x * 32.0, uv.y * 4.0));
        let plank = smoothstep(0.0, 0.06, fract(uv.x * 3.0)) * smoothstep(0.0, 0.06, 1.0 - fract(uv.x * 3.0));
        m.albedo = tint * (0.72 + rings * 0.26 + (fiber - 0.5) * 0.14) * mix(0.55, 1.0, plank);
        let gx = vnoise(vec2f(uv.x * 24.0 + 0.08, uv.y * 4.0)) - vnoise(vec2f(uv.x * 24.0 - 0.08, uv.y * 4.0));
        m.bump = vec2f(gx * 0.35, (rings - 0.5) * 0.14);
        m.rough = 0.62;
    } else if (matId == 4) {
        // MAT_COBBLE: Tightly laid rounded-rect medieval cobblestones
        let p = world.xz * 3.4;
        let row = floor(p.y);
        let st = (row - floor(row * 0.5) * 2.0) * 0.5;
        let q = vec2f(p.x + st, p.y);
        let cell = floor(q);
        let f = fract(q) - vec2f(0.5);
        let j = hash22(cell);
        let off = (j - vec2f(0.5)) * 0.06;
        let fp = abs(f - off);
        // Rounded box SDF for tight stone cobbles
        let boxD = length(max(fp - vec2f(0.32, 0.28), vec2f(0.0, 0.0)));
        let cobble = smoothstep(0.14, 0.04, boxD);
        let bevel = smoothstep(0.16, 0.0, boxD);
        let hue = mix(vec3f(0.84, 0.85, 0.90), vec3f(1.12, 1.02, 0.88), j.x);
        let grit = fbm4(world.xz * 12.0);
        let stoneCol = tint * hue * (0.72 + j.y * 0.34 + (grit - 0.5) * 0.24);
        let mortarCol = tint * vec3f(0.24, 0.22, 0.19);
        m.albedo = mix(mortarCol, stoneCol, cobble);
        let dir = sign(f - off) * smoothstep(vec2f(0.26), vec2f(0.44), fp) * cobble * 0.95;
        m.bump = vec2f(dir.x, dir.y);
        m.rough = mix(0.94, 0.44 - bevel * 0.12, cobble);
    } else if (matId == 5) {
        // MAT_ROOF: Terracotta barrel roof tiles
        let sc = uv * vec2f(4.5, 3.2);
        let col = floor(sc.x);
        let row = floor(sc.y);
        let fx = fract(sc.x);
        let fy = fract(sc.y);
        let arch = sin(fx * 3.14159);
        let lap = smoothstep(0.0, 0.16, fy);
        let j = hash21(vec2f(col, row));
        let grit = vnoise(uv * 16.0);
        m.albedo = tint * (0.74 + arch * 0.22 + (j - 0.5) * 0.18 + (grit - 0.5) * 0.08) * mix(0.52, 1.0, lap);
        m.bump = vec2f(cos(fx * 3.14159) * 0.55, (lap - 0.5) * 0.45);
        m.rough = 0.64;
    } else if (matId == 6) {
        // MAT_IRON: Wrought dark forged iron with metallic specular
        let hammer = fbm3(uv * 18.0);
        m.albedo = tint * (0.82 + (hammer - 0.5) * 0.28);
        let gx = vnoise(uv * 22.0 + vec2f(0.05, 0.0)) - vnoise(uv * 22.0 - vec2f(0.05, 0.0));
        let gy = vnoise(uv * 22.0 + vec2f(0.0, 0.05)) - vnoise(uv * 22.0 - vec2f(0.0, 0.05));
        m.bump = vec2f(gx * 0.25, gy * 0.25);
        m.rough = 0.34;
        m.metal = 0.82;
    } else if (matId == 7) {
        // MAT_WINDOW: Warm candlelit leaded-glass paned window
        let panes = vec2f(2.0, 3.0);
        let pf = fract(uv * panes);
        let mullionX = smoothstep(0.05, 0.10, pf.x) * smoothstep(0.05, 0.10, 1.0 - pf.x);
        let mullionY = smoothstep(0.05, 0.10, pf.y) * smoothstep(0.05, 0.10, 1.0 - pf.y);
        let border = smoothstep(0.03, 0.08, uv.x) * smoothstep(0.03, 0.08, 1.0 - uv.x)
                   * smoothstep(0.03, 0.08, uv.y) * smoothstep(0.03, 0.08, 1.0 - uv.y);
        let glass = mullionX * mullionY * border;
        let centerDist = length((uv - vec2f(0.5, 0.44)) * vec2f(1.2, 1.0));
        let warmth = exp(-centerDist * 1.45);
        let flicker = 0.94 + 0.06 * sin(time * 5.2 + seed * 11.3) * sin(time * 2.7 + seed * 5.1);
        let glassCol = mix(tint * vec3f(0.62, 0.34, 0.14), tint * vec3f(1.25, 0.95, 0.55), warmth);
        let frameCol = vec3f(0.11, 0.08, 0.06);
        m.albedo = mix(frameCol, glassCol, glass);
        m.emissive = glassCol * glass * (0.9 + warmth * 1.15) * max(emissiveStr, 0.7) * flicker;
        m.rough = mix(0.7, 0.15, glass);
    } else if (matId == 8) {
        // MAT_SIGN: Framed wooden shop/inn signboard with warm lantern illumination
        let bx = smoothstep(0.04, 0.09, uv.x) * smoothstep(0.04, 0.09, 1.0 - uv.x);
        let by = smoothstep(0.08, 0.16, uv.y) * smoothstep(0.08, 0.16, 1.0 - uv.y);
        let inner = bx * by;
        let grain = vnoise(vec2f(uv.x * 4.0, uv.y * 22.0));
        // Simple heraldic band across center
        let band = smoothstep(0.36, 0.40, uv.y) * smoothstep(0.64, 0.60, uv.y)
                 * smoothstep(0.14, 0.18, uv.x) * smoothstep(0.86, 0.82, uv.x);
        let boardCol = tint * (0.68 + grain * 0.24);
        let emblemCol = tint * vec3f(1.35, 1.15, 0.75);
        let frameCol = vec3f(0.14, 0.09, 0.05);
        m.albedo = mix(frameCol, mix(boardCol, emblemCol, band * 0.55), inner);
        m.emissive = m.albedo * inner * (0.35 + band * 0.45) * max(emissiveStr, 0.45);
        m.rough = 0.55;
    } else if (matId == 9) {
        // MAT_DIRT: Winding organic forest trail earth, grass verges, fallen leaves & pebbles
        let warp = (fbm3(world.xz * 0.26 + vec2f(2.3, 5.1)) - 0.5) * 1.15;
        let cellFrac = abs(fract((world.xz + vec2f(warp * 0.35, warp * 0.35)) * 0.5) - vec2f(0.5)) * 2.0;
        let edgeProx = max(cellFrac.x, cellFrac.y);
        let n1 = fbm4(world.xz * 1.6);
        let n2 = fbm4(world.xz * 6.8);
        let fine = vnoise(world.xz * 26.0);
        let peb = smoothstep(0.75, 0.84, vnoise(world.xz * 16.0));
        let dirtCol = tint * (0.62 + (n1 - 0.5) * 0.36 + (n2 - 0.5) * 0.22 + (fine - 0.5) * 0.12);
        // Lush mossy grass encroaching organically from the edges
        let grassN = fbm3(world.xz * 1.1 + vec2f(4.2, 1.7));
        let grassCol = mix(vec3f(0.09, 0.22, 0.06), vec3f(0.18, 0.34, 0.10), n2);
        let grassMask = smoothstep(0.42, 0.86, edgeProx * 0.72 + grassN * 0.58);
        // Scattered fallen autumn leaves & twigs
        let leafN = vnoise(world.xz * 11.0 + vec2f(7.1, 3.3));
        let leafMask = smoothstep(0.78, 0.86, leafN) * grassMask;
        let leafCol = mix(vec3f(0.42, 0.24, 0.09), vec3f(0.56, 0.36, 0.12), fine);
        m.albedo = mix(dirtCol, grassCol, grassMask * 0.82);
        m.albedo = mix(m.albedo, leafCol, leafMask * 0.75);
        m.albedo = mix(m.albedo, vec3f(0.34, 0.32, 0.28), peb * (1.0 - grassMask) * 0.55);
        let gx = fbm3(world.xz * 6.5 + vec2f(0.06, 0.0)) - fbm3(world.xz * 6.5 - vec2f(0.06, 0.0));
        let gy = fbm3(world.xz * 6.5 + vec2f(0.0, 0.06)) - fbm3(world.xz * 6.5 - vec2f(0.0, 0.06));
        m.bump = vec2f(gx * 0.75, gy * 0.75);
        m.rough = 0.90;
    } else if (matId == 10) {
        // MAT_BARK: Deeply furrowed vertical bark OR pale silver birch with dark horizontal lenticels
        if (tint.r > 0.55 && tint.g > 0.55) {
            let lent = smoothstep(0.72, 0.84, vnoise(vec2f(uv.x * 5.0, uv.y * 28.0)));
            let peel = fbm3(vec2f(uv.x * 6.0, uv.y * 12.0));
            let birch = tint * (0.86 + (peel - 0.5) * 0.18);
            m.albedo = mix(birch, vec3f(0.14, 0.13, 0.12), lent * 0.85);
            let moss = smoothstep(0.75, 0.05, world.y) * smoothstep(0.38, 0.70, fbm3(world.xz * 2.5));
            m.albedo = mix(m.albedo, vec3f(0.12, 0.24, 0.08), moss * 0.65);
            m.bump = vec2f((peel - 0.5) * 0.35, lent * 0.55);
            m.rough = 0.82;
        } else {
            let furrow = sin(uv.x * 48.0 + fbm3(vec2f(uv.x * 8.0, uv.y * 3.5)) * 6.5) * 0.5 + 0.5;
            let crack = smoothstep(0.22, 0.62, furrow);
            let roughN = fbm4(vec2f(uv.x * 22.0, uv.y * 9.0));
            let barkCol = tint * (0.36 + crack * 0.64) * (0.78 + (roughN - 0.5) * 0.34);
            let moss = smoothstep(1.05, 0.05, world.y) * smoothstep(0.34, 0.66, fbm3(world.xz * 2.8 + vec2f(world.y)));
            m.albedo = mix(barkCol, vec3f(0.10, 0.23, 0.07), moss * 0.72);
            m.bump = vec2f((furrow - 0.5) * 1.05, (roughN - 0.5) * 0.35);
            m.rough = 0.94;
        }
    } else if (matId == 11) {
        // MAT_FOLIAGE: Crisp layered forest leaves with dappled sunlight pockets
        let wind = vec2f(sin(time * 1.4 + world.x * 0.7) * 0.02, cos(time * 1.1 + world.z * 0.7) * 0.015);
        let leafA = fbm4(uv * 8.5 + wind);
        let leafB = vnoise(uv * 26.0 + wind * 2.0);
        let leafC = vnoise(uv * 52.0);
        let dapple = smoothstep(0.34, 0.76, leafA * 0.55 + leafB * 0.30 + leafC * 0.15);
        let deepCol = tint * vec3f(0.32, 0.48, 0.34);
        let tipCol = tint * vec3f(1.22, 1.32, 0.72);
        m.albedo = mix(deepCol, tipCol, dapple);
        let gx = vnoise(uv * 24.0 + vec2f(0.05, 0.0)) - vnoise(uv * 24.0 - vec2f(0.05, 0.0));
        let gy = vnoise(uv * 24.0 + vec2f(0.0, 0.05)) - vnoise(uv * 24.0 - vec2f(0.0, 0.05));
        m.bump = vec2f(gx * 0.85, gy * 0.85);
        m.rough = 0.74;
    } else if (matId == 12) {
        // MAT_FLAME: Animated flickering teardrop torch fire (alpha-clipped in fs)
        let sway = sin(time * 11.0 + seed * 7.0 + uv.y * 5.0) * 0.10 * uv.y;
        let x = abs((uv.x - 0.5) + sway) * 2.0;
        let y = clamp(uv.y, 0.0, 1.0);
        let turb = fbm3(vec2f(uv.x * 4.5, uv.y * 4.5 - time * 6.0 + seed * 3.0));
        let widthAtY = (1.0 - y * 0.92) * smoothstep(0.0, 0.22, y + 0.06);
        let shape = smoothstep(widthAtY, widthAtY * 0.15, x + (turb - 0.5) * 0.28);
        let core = exp(-((x * 2.8) * (x * 2.8) + (y - 0.26) * (y - 0.26) * 4.5));
        let fireCol = mix(vec3f(1.0, 0.18, 0.01), vec3f(1.0, 0.68, 0.14), clamp(shape, 0.0, 1.0));
        let hotCol = mix(fireCol, vec3f(1.5, 1.32, 0.85), clamp(core, 0.0, 1.0));
        m.albedo = hotCol;
        m.emissive = hotCol * (1.6 + core * 1.4) * shape;
        m.rough = shape; // carry silhouette mask in rough for flame discard
    } else if (matId == 13) {
        // MAT_PORTAL: Swirling arcane vortex OR circular golden target ring (when tint.r > 0.7)
        let d = uv - vec2f(0.5);
        let r = length(d) * 2.0;
        if (tint.r > 0.7) {
            let ring = smoothstep(0.98, 0.84, r) * smoothstep(0.62, 0.78, r);
            let pulse = 0.8 + 0.2 * sin(time * 6.0);
            m.albedo = tint;
            m.emissive = tint * ring * 2.2 * pulse;
            m.rough = ring; // carry alpha mask for discard
        } else {
            let ang = atan2(d.y, d.x);
            let swirl = sin(ang * 4.0 - r * 7.5 + time * 3.4) * 0.5 + 0.5;
            let n = fbm3(vec2f(ang * 1.5, r * 3.0 - time * 1.2));
            let rim = smoothstep(0.95, 0.65, r) * smoothstep(0.18, 0.75, r);
            let col = mix(vec3f(0.12, 0.30, 0.95), vec3f(0.55, 0.85, 1.4), swirl * 0.6 + n * 0.4);
            m.albedo = col;
            m.emissive = col * (1.2 + rim * 1.4);
            m.rough = 1.0;
        }
    } else if (matId == 14) {
        // MAT_TRIM: Chiseled dressed ashlar stone for plinths, pillars & lintels
        let a = ashlar(uv, 1.5, 2.0);
        let chisel = vnoise(vec2f(uv.x * 28.0, uv.y * 8.0));
        let stoneCol = tint * (0.82 + a.y * 0.20 + (chisel - 0.5) * 0.12);
        m.albedo = mix(tint * 0.34, stoneCol, a.x);
        m.bump = vec2f(a.z * 0.35, a.w * 0.35);
        m.rough = 0.62;
    } else if (matId == 15) {
        // MAT_ORGANIC: Smooth sculpted monster fur/chitin/scales/cloth with rim & emissive eyes
        let fine = fbm3(uv * 14.0);
        let micro = vnoise(uv * 36.0);
        m.albedo = tint * (0.86 + (fine - 0.5) * 0.24 + (micro - 0.5) * 0.10);
        let gx = vnoise(uv * 22.0 + vec2f(0.05, 0.0)) - vnoise(uv * 22.0 - vec2f(0.05, 0.0));
        let gy = vnoise(uv * 22.0 + vec2f(0.0, 0.05)) - vnoise(uv * 22.0 - vec2f(0.0, 0.05));
        m.bump = vec2f(gx * 0.32, gy * 0.32);
        m.rough = 0.48;
        if (emissiveStr > 0.05) {
            m.emissive = tint * emissiveStr;
        }
        // Bright impact hit-flash on the struck monster (decays smoothly over ~180ms)
        let fxt = i32(g.fx.x + 0.5);
        if ((fxt == 1 || fxt == 2 || fxt == 3) && g.fx.y > 0.0 && g.fx.y < 0.75 && abs(uv.x - g.fx.z) < 0.45) {
            let fl = pow(1.0 - g.fx.y / 0.75, 1.4);
            let fcol = select(vec3f(1.0, 0.95, 0.82), select(vec3f(1.0, 0.52, 0.15), vec3f(0.82, 0.40, 1.0), fxt == 3), fxt >= 2);
            m.emissive += fcol * fl * 2.2;
            m.albedo = mix(m.albedo, vec3f(1.0), fl * 0.55);
        }
    } else if (matId == 16) {
        // MAT_LEAF_CARD: Alpha-clipped organic multi-leaf / pine-needle botanical cluster
        let wind = sin(time * 1.9 + world.x * 0.8 + world.z * 0.7 + seed * 6.0) * 0.035;
        let p = (uv - vec2f(0.5, 0.5)) * 2.0 + vec2f(wind * (uv.y), wind * 0.4);
        let r = length(p);
        let ang = atan2(p.y, p.x);
        // Radiating cluster of 7 overlapping organic leaves/fronds with serrated edges
        let petals = abs(cos(ang * 3.5 + seed * 4.0)) * 0.28 + abs(sin(ang * 7.0 - seed * 2.0)) * 0.14;
        let serrate = (fbm3(uv * 9.0 + vec2f(seed * 5.0, 1.7)) - 0.5) * 0.36;
        let leafNoise = vnoise(uv * 22.0 + vec2f(seed * 11.0));
        let edge = 0.72 + petals + serrate;
        // Internal sky-peeking gaps between leaves
        let gap = smoothstep(0.18, 0.48, fbm3(uv * 6.5 + vec2f(seed * 9.0, 3.1)));
        let alpha = smoothstep(edge + 0.06, edge - 0.10, r) * mix(0.35, 1.0, gap);
        // Leaf veins & sunlit crown-to-core shading
        let vein = smoothstep(0.06, 0.0, abs(sin(ang * 3.5 + seed * 4.0))) * (1.0 - r * 0.6);
        let sunTip = clamp(1.0 - r * 0.4 + uv.y * 0.45 + (leafNoise - 0.5) * 0.3, 0.0, 1.3);
        let darkLeaf = tint * vec3f(0.36, 0.48, 0.32);
        let litLeaf = tint * vec3f(1.38, 1.42, 0.78);
        m.albedo = mix(darkLeaf, litLeaf, clamp(sunTip * 0.75, 0.0, 1.0)) + tint * vein * 0.18;
        m.bump = vec2f(cos(ang * 3.5) * 0.45, sin(ang * 3.5) * 0.45);
        m.rough = alpha; // carry alpha mask for discard
    }
    if (matId == 6 && emissiveStr > 0.05) {
        m.emissive = tint * emissiveStr;
    }

    return m;
}

@fragment
fn fs(v: VSOut) -> @location(0) vec4f {
    let baseN = normalize(v.normal);
    let matId = i32(v.mat.x + 0.5);
    let time = g.camPos.w;
    let mode = i32(g.camUp.w + 0.5);
    let camDelta = g.camPos.xyz - v.world;
    let camDist = length(camDelta);
    let viewDir = camDelta / max(camDist, 0.0001);

    // Unified triplanar POM + PBR material for architectural surfaces (0, 1, 3, 6, 14)
    // so stone/plank coloring and mortar/grout bump height align 1:1 with zero UV seams.
    let isPmMat = (matId == 0 || matId == 1 || matId == 3 || matId == 6 || matId == 14);
    var pmSurf: PmSurface;
    pmSurf.albedo = v.color.rgb;
    pmSurf.height = 0.5;
    pmSurf.rough = 0.7;
    pmSurf.metal = 0.0;
    if (isPmMat) {
        var pmPos = v.world;
        if (camDist < 14.0) {
            pmPos = pmPomOffset(v.world, baseN, viewDir, matId, 0.035);
        }
        pmSurf = pmEvalTriplanar(pmPos, baseN, matId, v.color.rgb, v.mat.z);
    }
    // Keep dpdx/dpdy in uniform control flow
    let pmNormal = pmPerturbNormal(v.world, baseN, pmSurf.height, 0.62);

    let ms = evalMaterial(matId, v.uv, v.world, baseN, v.color.rgb, v.mat.y, v.mat.z, time);
    if ((matId == 12 || matId == 13 || matId == 16) && ms.rough < 0.32) {
        discard;
    }

    // Orthonormal tangent frame for procedural bump perturbation
    let upRef = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(baseN.y) > 0.85);
    let T = normalize(cross(upRef, baseN));
    let B = cross(baseN, T);
    var n = normalize(baseN + T * ms.bump.x * 0.42 + B * ms.bump.y * 0.42);
    var albedo = ms.albedo;
    // Baked texture for creatures: vertices carry an atlas UV and an
    // animation weight (mat.w); scenery has neither and keeps the
    // procedural material colour untouched.
    // BISECT: baked-atlas sampling disabled to isolate the black-screen
    // regression. The bind group and UV plumbing stay in place.
    /*
    if (v.mat.w > 0.001 && (v.texuv.x > 0.0001 || v.texuv.y > 0.0001)) {
        let tex = textureSample(creatureTex, creatureSamp, v.texuv);
        let lumT = max(dot(v.color.rgb, vec3f(0.299, 0.587, 0.114)), 0.05);
        let lumA = dot(albedo, vec3f(0.299, 0.587, 0.114));
        albedo = tex.rgb * clamp(lumA / lumT, 0.55, 1.6);
    }
    */
    var rough = ms.rough;
    var metal = ms.metal;
    var emissive = ms.emissive;

    // Apply unified triplanar stone/flagstone/plank/iron/trim albedo + aligned POM normal map
    if (isPmMat) {
        let pmFade = clamp(1.0 - (camDist - 10.0) / 6.0, 0.0, 1.0);
        n = normalize(mix(baseN, pmNormal, 0.85 * pmFade));
        albedo = pmSurf.albedo;
        rough = pmSurf.rough;
        metal = pmSurf.metal;
        // Preserve damp floor moss on dungeon stone (matId == 0) & specular puddles on flagstone (matId == 1)
        if (matId == 0 && mode == 0) {
            let damp = smoothstep(0.85, 0.0, v.world.y) * smoothstep(0.35, 0.72, fbm3(v.world.xz * 1.8 + vec2f(v.world.y * 2.0)));
            albedo = mix(albedo, albedo * vec3f(0.58, 0.68, 0.52), damp * 0.55);
            rough = mix(rough, 0.28, damp * 0.7);
        } else if (matId == 1) {
            let puddle = smoothstep(0.58, 0.76, fbm3(v.world.xz * 0.85 + vec2f(3.1, 7.4)));
            albedo *= mix(1.0, 0.72, puddle);
            rough = mix(rough, 0.16, puddle);
            n = normalize(mix(n, baseN, puddle * 0.75));
        }
    }

    // Animated MAT_WATER (ID 17): dual-octave ripples, Schlick Fresnel, caustics
    if (matId == 17) {
        let ws = pmEvalWater(v.world, viewDir, time, v.color.rgb);
        n = ws.normal;
        albedo = ws.albedo;
        rough = ws.roughness;
        metal = 0.05;
        emissive += ws.albedo * ws.caustic * 0.22;
    }

    // Cistern splash-zone waterline wetness (darkened damp stone + low roughness sheen near floor)
    let isCistern = (mode == 0) && (g.fogColor.b > g.fogColor.r * 1.15);
    let wet = pmWaterlineWetness(v.world.y, isCistern);
    if (wet > 0.001 && (matId == 0 || matId == 1 || matId == 14)) {
        albedo *= mix(1.0, 0.70, wet);
        rough = mix(rough, 0.14, wet);
    }

    // Contact ambient occlusion near floor (y=0) and dungeon ceiling (y=3)
    var ao = clamp(v.color.a, 0.25, 1.0);
    let floorAO = smoothstep(0.0, 0.48, v.world.y);
    ao *= mix(0.62, 1.0, floorAO);
    if (mode == 0) {
        let ceilAO = smoothstep(3.0, 2.52, v.world.y);
        ao *= mix(0.68, 1.0, ceilAO);
    }

    // Hemisphere ambient (sky from above, bounced ground from below)
    let hemiT = n.y * 0.5 + 0.5;
    let hemi = mix(g.skyHorizon.rgb * 0.55, g.skyTop.rgb, hemiT) * g.skyTop.a;
    var lit = hemi * ao;
    var specTotal = vec3f(0.0, 0.0, 0.0);

    let shininess = mix(96.0, 8.0, rough * rough);
    let specScale = mix(0.04, 0.92, metal) * (1.0 - rough * 0.72);
    let specTint = mix(vec3f(1.0, 1.0, 1.0), albedo, metal);

    // Directional sunlight (outdoor town & trail) with 3x3 PCF soft shadow map
    let sunShadow = sampleShadow(v.world, baseN);
    if (g.sunDir.w > 0.001) {
        let lDir = normalize(g.sunDir.xyz);
        let ndotl = max(dot(n, lDir), 0.0);
        // Subtle wrap lighting for foliage translucency (both canopies and leaf cards)
        let wrap = select(0.0, 0.45, matId == 11 || matId == 16);
        let diff = max((dot(n, lDir) + wrap) / (1.0 + wrap), 0.0);
        let shadowVis = mix(0.22, 1.0, sunShadow);
        lit += g.sunColor.rgb * g.sunDir.w * diff * shadowVis;

        if (ndotl > 0.0) {
            let h = normalize(lDir + viewDir);
            let spec = pow(max(dot(n, h), 0.0), shininess) * specScale;
            specTotal += g.sunColor.rgb * g.sunDir.w * spec * specTint * sunShadow;
        }
    }

    // Dynamic point lights (torches, lanterns, player light, arcane portal)
    let count = i32(g.sunColor.a + 0.5);
    for (var i = 0; i < 6; i = i + 1) {
        if (i >= count) { break; }
        let light = g.lights[i];
        let toLight = light.posRange.xyz - v.world;
        let dist = length(toLight);
        let range = max(light.posRange.w, 0.001);
        if (dist >= range) { continue; }
        let lDir = toLight / max(dist, 0.0001);
        let attenLin = clamp(1.0 - dist / range, 0.0, 1.0);
        let atten = attenLin * attenLin / (1.0 + 0.14 * dist * dist);
        let ndotl = max(dot(n, lDir), 0.0);
        let lRad = light.colorIntensity.rgb * light.colorIntensity.a * atten;
        lit += lRad * ndotl;

        if (ndotl > 0.0) {
            let h = normalize(lDir + viewDir);
            let spec = pow(max(dot(n, h), 0.0), shininess) * specScale;
            specTotal += lRad * spec * specTint;
        }
    }

    var color = albedo * (1.0 - metal * 0.65) * lit + specTotal + emissive;

    // Distance + subtle height atmospheric fog
    let dist = length(g.camPos.xyz - v.world);
    let heightMod = exp(-max(v.world.y, 0.0) * g.fogColor.a);
    let fog = 1.0 - exp(-dist * g.skyHorizon.a * mix(0.65, 1.0, heightMod));
    color = mix(color, g.fogColor.rgb, clamp(fog, 0.0, 0.96));

    return vec4f(max(color, vec3f(0.0)), 1.0);
}
`;

const POST_WGSL = `
@group(0) @binding(0) var sceneTex: texture_2d<f32>;
@group(0) @binding(1) var sceneSamp: sampler;

struct VOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VOut {
    var p = array<vec2f, 3>(
        vec2f(-1.0, -1.0),
        vec2f( 3.0, -1.0),
        vec2f(-1.0,  3.0)
    );
    var o: VOut;
    o.pos = vec4f(p[i], 0.0, 1.0);
    o.uv = vec2f(p[i].x * 0.5 + 0.5, 0.5 - p[i].y * 0.5);
    return o;
}

fn acesFilm(x: vec3f) -> vec3f {
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

fn brightPass(c: vec3f) -> vec3f {
    let luma = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    let k = smoothstep(0.82, 1.75, luma);
    return c * k;
}

@fragment
fn fs(v: VOut) -> @location(0) vec4f {
    let dims = vec2f(textureDimensions(sceneTex));
    let texel = 1.0 / max(dims, vec2f(1.0));

    var c = textureSample(sceneTex, sceneSamp, v.uv).rgb;

    // Lightweight 9-tap soft bloom on HDR highlights (torches, windows, portal, sun)
    var bloom = brightPass(c) * 0.20;
    let r1 = texel * 3.5;
    let r2 = texel * 7.5;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f( r1.x,  r1.y)).rgb) * 0.12;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f(-r1.x,  r1.y)).rgb) * 0.12;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f( r1.x, -r1.y)).rgb) * 0.12;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f(-r1.x, -r1.y)).rgb) * 0.12;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f( r2.x,  0.0 )).rgb) * 0.08;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f(-r2.x,  0.0 )).rgb) * 0.08;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f( 0.0 ,  r2.y)).rgb) * 0.08;
    bloom += brightPass(textureSample(sceneTex, sceneSamp, v.uv + vec2f( 0.0 , -r2.y)).rgb) * 0.08;

    c += bloom * 0.42;

    // ACES filmic tone mapping
    c = acesFilm(c * 1.05);

    // Subtle cinematic vignette
    let d = v.uv - vec2f(0.5);
    let vignette = 1.0 - dot(d, d) * 0.48;
    c *= clamp(vignette, 0.55, 1.0);

    // sRGB gamma
    c = pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2));
    return vec4f(c, 1.0);
}
`;

// ---------------------------------------------------------------- matrices

function mat4Multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
            out[c * 4 + r] =
                a[0 * 4 + r] * b[c * 4 + 0] +
                a[1 * 4 + r] * b[c * 4 + 1] +
                a[2 * 4 + r] * b[c * 4 + 2] +
                a[3 * 4 + r] * b[c * 4 + 3];
        }
    }
    return out;
}

function mat4Perspective(fovY, aspect, near, far) {
    const f = 1.0 / Math.tan(fovY * 0.5);
    const out = new Float32Array(16);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = far / (near - far);
    out[11] = -1.0;
    out[14] = (far * near) / (near - far);
    return out;
}

function mat4Ortho(l, r, b, t, near, far) {
    const out = new Float32Array(16);
    out[0] = 2 / (r - l);
    out[5] = 2 / (t - b);
    out[10] = 1 / (near - far);
    out[12] = -(r + l) / (r - l);
    out[13] = -(t + b) / (t - b);
    out[14] = near / (near - far);
    out[15] = 1;
    return out;
}

function vec3Normalize(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
}

function vec3Cross(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function vec3Dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function mat4LookAt(eye, center, up) {
    const z = vec3Normalize([eye[0] - center[0], eye[1] - center[1], eye[2] - center[2]]);
    const x = vec3Normalize(vec3Cross(up, z));
    const y = vec3Cross(z, x);
    const out = new Float32Array(16);
    out[0] = x[0]; out[1] = y[0]; out[2] = z[0]; out[3] = 0;
    out[4] = x[1]; out[5] = y[1]; out[6] = z[1]; out[7] = 0;
    out[8] = x[2]; out[9] = y[2]; out[10] = z[2]; out[11] = 0;
    out[12] = -vec3Dot(x, eye);
    out[13] = -vec3Dot(y, eye);
    out[14] = -vec3Dot(z, eye);
    out[15] = 1;
    return out;
}

// ---------------------------------------------------------------- geometry

const VERTEX_FLOATS = 16; // pos3, normal3, uv2, color4 (rgb+ao), mat4 (matId, emissive, seed, 0)

function meshBuilder(grid) {
    const vertices = [];
    const skin = [];
    const indices = [];
    animInstances = [];

    function pushVert(p, n, u, v, col, ao, matId, emissive, seed) {
        skin.push(0, 0, 0, 0, 0, 0, 0, 0);
        vertices.push(
            p[0], p[1], p[2],
            n[0], n[1], n[2],
            u, v,
            col[0], col[1], col[2], ao,
            matId, emissive, seed, 0
        );
    }

    function addQuad(p0, p1, p2, p3, normal, uvScale, color,
                     matId = MAT_STONE, emissive = 0, ao = 1.0, seed = 0, unitUV = false) {
        const n = vec3Normalize(normal);
        const base = vertices.length / VERTEX_FLOATS;
        const pts = [p0, p1, p2, p3];
        const unitCoords = [[0, 0], [1, 0], [1, 1], [0, 1]];

        for (let i = 0; i < 4; i++) {
            const p = pts[i];
            let u, v;
            if (unitUV) {
                u = unitCoords[i][0];
                v = unitCoords[i][1];
            } else if (Math.abs(n[1]) > 0.5) {
                u = p[0] * uvScale;
                v = p[2] * uvScale;
            } else if (Math.abs(n[0]) > 0.5) {
                u = p[2] * uvScale;
                v = p[1] * uvScale;
            } else {
                u = p[0] * uvScale;
                v = p[1] * uvScale;
            }
            const vAo = Array.isArray(ao) ? ao[i] : ao;
            pushVert(p, n, u, v, color, vAo, matId, emissive, seed);
        }

        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    function addBox(cx, cy, cz, sx, sy, sz, color,
                    matId = MAT_STONE, emissive = 0, ao = 1.0, seed = 0, uvScale = 1.0) {
        const x0 = cx - sx * 0.5, x1 = cx + sx * 0.5;
        const y0 = cy - sy * 0.5, y1 = cy + sy * 0.5;
        const z0 = cz - sz * 0.5, z1 = cz + sz * 0.5;
        addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], uvScale, color, matId, emissive, ao, seed);
        addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], uvScale, color, matId, emissive, ao, seed);
        addQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], uvScale, color, matId, emissive, ao, seed);
        addQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], uvScale, color, matId, emissive, ao, seed);
        addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], uvScale, color, matId, emissive, ao, seed);
        addQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], uvScale, color, matId, emissive, ao * 0.78, seed);
    }

    function addCylinder(cx, y0, y1, cz, rBot, rTop, segs, color, matId, seed = 0) {
        for (let i = 0; i < segs; i++) {
            const a0 = (i / segs) * Math.PI * 2;
            const a1 = ((i + 1) / segs) * Math.PI * 2;
            const c0 = Math.cos(a0), s0 = Math.sin(a0);
            const c1 = Math.cos(a1), s1 = Math.sin(a1);
            const nm = vec3Normalize([(c0 + c1) * 0.5, 0.05, (s0 + s1) * 0.5]);
            const base = vertices.length / VERTEX_FLOATS;
            const u0 = i / segs, u1 = (i + 1) / segs;
            pushVert([cx + c0 * rBot, y0, cz + s0 * rBot], nm, u0, y0 * 0.5, color, 0.72, matId, 0, seed);
            pushVert([cx + c1 * rBot, y0, cz + s1 * rBot], nm, u1, y0 * 0.5, color, 0.72, matId, 0, seed);
            pushVert([cx + c1 * rTop, y1, cz + s1 * rTop], nm, u1, y1 * 0.5, color, 1.0, matId, 0, seed);
            pushVert([cx + c0 * rTop, y1, cz + s0 * rTop], nm, u0, y1 * 0.5, color, 1.0, matId, 0, seed);
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }

    function addTiltedTrunk(x0, y0, z0, x1, y1, z1, rBot, rTop, segs, color, matId, seed = 0) {
        for (let i = 0; i < segs; i++) {
            const a0 = (i / segs) * Math.PI * 2;
            const a1 = ((i + 1) / segs) * Math.PI * 2;
            const c0 = Math.cos(a0), s0 = Math.sin(a0);
            const c1 = Math.cos(a1), s1 = Math.sin(a1);
            const nm = vec3Normalize([(c0 + c1) * 0.5, 0.05, (s0 + s1) * 0.5]);
            const base = vertices.length / VERTEX_FLOATS;
            const u0 = i / segs, u1 = (i + 1) / segs;
            pushVert([x0 + c0 * rBot, y0, z0 + s0 * rBot], nm, u0, y0 * 0.5, color, 0.72, matId, 0, seed);
            pushVert([x0 + c1 * rBot, y0, z0 + s1 * rBot], nm, u1, y0 * 0.5, color, 0.72, matId, 0, seed);
            pushVert([x1 + c1 * rTop, y1, z1 + s1 * rTop], nm, u1, y1 * 0.5, color, 1.0, matId, 0, seed);
            pushVert([x1 + c0 * rTop, y1, z1 + s0 * rTop], nm, u0, y1 * 0.5, color, 1.0, matId, 0, seed);
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }

    function addFernCluster(cx, cz, scale, color, seed = 0) {
        for (let i = 0; i < 3; i++) {
            const a = (i / 3) * Math.PI + seed * 3.1;
            const dx = Math.cos(a) * scale, dz = Math.sin(a) * scale;
            const h = scale * 1.25;
            addQuad([cx - dx, 0.0, cz - dz], [cx + dx, 0.0, cz + dz],
                [cx + dx * 1.15, h, cz + dz * 1.15], [cx - dx * 1.15, h, cz - dz * 1.15],
                [-dz, 0.45, dx], 1.0, color, MAT_LEAF_CARD, 0, 0.88, seed + i * 0.23, true);
        }
    }

    // Lush 3D cluster of crossed & tilted alpha-clipped botanical leaf spray cards
    function addLeafCloud(cx, cy, cz, rad, color, seed = 0, layers = 4) {
        for (let i = 0; i < layers; i++) {
            const a = (i / layers) * Math.PI + seed * 5.7;
            const tilt = ((i % 2) ? 0.32 : -0.28) * rad;
            const dx = Math.cos(a) * rad, dz = Math.sin(a) * rad;
            const dy = rad * 0.78;
            const shade = 0.84 + (i / layers) * 0.30;
            const c = [color[0] * shade, color[1] * shade, color[2] * shade];
            addQuad(
                [cx - dx, cy - dy * 0.55, cz - dz],
                [cx + dx, cy - dy * 0.55, cz + dz],
                [cx + dx * 0.85 - dz * 0.25, cy + dy + tilt * 0.4, cz + dz * 0.85 + dx * 0.25],
                [cx - dx * 0.85 - dz * 0.25, cy + dy - tilt * 0.4, cz - dz * 0.85 + dx * 0.25],
                [0, 1, 0], 1.0, c, MAT_LEAF_CARD, 0, 0.92, seed + i * 0.31, true
            );
        }
        // Horizontal crown cap card for lush volume when looking up through the branches
        const hr = rad * 0.92;
        addQuad(
            [cx - hr, cy + rad * 0.15, cz - hr],
            [cx + hr, cy + rad * 0.15, cz - hr],
            [cx + hr, cy + rad * 0.22, cz + hr],
            [cx - hr, cy + rad * 0.22, cz + hr],
            [0, 1, 0], 1.0, color, MAT_LEAF_CARD, 0, 0.96, seed + 0.77, true
        );
    }

    // ==== ez-tree port begin ====
    // Procedural tree generation ported from ez-tree (MIT,
    // (c) Daniel Greenheck, https://github.com/dgreenheck/ez-tree).
    // Only the generation maths is ported - no three.js.  The
    // quaternion/euler helpers mirror three.js formulas, so a seed
    // grows the same tree as the original library (verified against
    // it: identical skeleton, vertex counts and bounding boxes).
    class EzRng {
        constructor(seed) {
            this.mask = 0xffffffff;
            this.m_w = (123456789 + seed) & this.mask;
            this.m_z = (987654321 - seed) & this.mask;
        }
        random(max = 1, min = 0) {
            this.m_z = (36969 * (this.m_z & 65535) + (this.m_z >> 16)) & this.mask;
            this.m_w = (18000 * (this.m_w & 65535) + (this.m_w >> 16)) & this.mask;
            let result = ((this.m_z << 16) + (this.m_w & 65535)) >>> 0;
            result /= 4294967296;
            return (max - min) * result + min;
        }
    }

    // Quaternions are [x, y, z, w]; eulers are [x, y, z] order 'XYZ',
    // matching THREE.Euler / THREE.Quaternion conventions.
    function ezQFromEuler(e) {
        const c1 = Math.cos(e[0] / 2), c2 = Math.cos(e[1] / 2), c3 = Math.cos(e[2] / 2);
        const s1 = Math.sin(e[0] / 2), s2 = Math.sin(e[1] / 2), s3 = Math.sin(e[2] / 2);
        return [
            s1 * c2 * c3 + c1 * s2 * s3,
            c1 * s2 * c3 - s1 * c2 * s3,
            c1 * c2 * s3 + s1 * s2 * c3,
            c1 * c2 * c3 - s1 * s2 * s3,
        ];
    }

    function ezEulerFromQuat(q) {
        const [x, y, z, w] = q;
        const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w),
              m13 = 2 * (x * z + y * w);
        const m23 = 2 * (y * z - x * w), m32 = 2 * (y * z + x * w),
              m22 = 1 - 2 * (x * x + z * z), m33 = 1 - 2 * (x * x + y * y);
        const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
        const ey = Math.asin(clamp(m13, -1, 1));
        let ex, ez;
        if (Math.abs(m13) < 0.9999999) {
            ex = Math.atan2(-m23, m33);
            ez = Math.atan2(-m12, m11);
        } else {
            ex = Math.atan2(m32, m22);
            ez = 0;
        }
        return [ex, ey, ez];
    }

    function ezQMul(a, b) {  // a * b (THREE.Quaternion.multiplyQuaternions)
        return [
            a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
            a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
            a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
            a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
        ];
    }

    function ezQAxisAngle(axis, angle) {
        const s = Math.sin(angle / 2);
        return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
    }

    // THREE.Quaternion.slerp: mutate q toward other by t (slerpFlat).
    function ezQSlerp(q, other, t) {
        if (t === 0) return q;
        if (t === 1) { q[0] = other[0]; q[1] = other[1]; q[2] = other[2]; q[3] = other[3]; return q; }
        let [x0, y0, z0, w0] = q;
        const [x1, y1, z1, w1] = other;
        if (w0 !== w1 || x0 !== x1 || y0 !== y1 || z0 !== z1) {
            let s = 1 - t;
            const cos = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
            const dir = cos >= 0 ? 1 : -1;
            const sqrSin = 1 - cos * cos;
            if (sqrSin > Number.EPSILON) {
                const sin = Math.sqrt(sqrSin);
                const len = Math.atan2(sin, cos * dir);
                s = Math.sin(s * len) / sin;
                t = Math.sin(t * len) / sin;
            }
            const tDir = t * dir;
            x0 = x0 * s + x1 * tDir;
            y0 = y0 * s + y1 * tDir;
            z0 = z0 * s + z1 * tDir;
            w0 = w0 * s + w1 * tDir;
            if (s === 1 - t) {
                const f = 1 / Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0 + w0 * w0);
                x0 *= f; y0 *= f; z0 *= f; w0 *= f;
            }
        }
        q[0] = x0; q[1] = y0; q[2] = z0; q[3] = w0;
        return q;
    }

    // THREE.Vector3.applyQuaternion
    function ezApplyQuat(v, q) {
        const [x, y, z] = v;
        const [qx, qy, qz, qw] = q;
        const ix = qw * x + qy * z - qz * y;
        const iy = qw * y + qz * x - qx * z;
        const iz = qw * z + qx * y - qy * x;
        const iw = -qx * x - qy * y - qz * z;
        return [
            ix * qw + iw * -qx + iy * -qz - iz * -qy,
            iy * qw + iw * -qy + iz * -qx - ix * -qz,
            iz * qw + iw * -qz + ix * -qy - iy * -qx,
        ];
    }

    function ezApplyEuler(v, e) {
        return ezApplyQuat(v, ezQFromEuler(e));
    }

    function ezDefaultOptions() {
        return {
            seed: 0,
            type: 'deciduous',
            bark: { textureScale: { x: 1, y: 1 } },
            branch: {
                levels: 3,
                angle: { 1: 70, 2: 60, 3: 60 },
                children: { 0: 7, 1: 7, 2: 5 },
                force: { direction: { x: 0, y: 1, z: 0 }, strength: 0.01 },
                gnarliness: { 0: 0.15, 1: 0.2, 2: 0.3, 3: 0.02 },
                length: { 0: 20, 1: 20, 2: 10, 3: 1 },
                radius: { 0: 1.5, 1: 0.7, 2: 0.7, 3: 0.7 },
                sections: { 0: 12, 1: 10, 2: 8, 3: 6 },
                segments: { 0: 8, 1: 6, 2: 4, 3: 3 },
                start: { 1: 0.4, 2: 0.3, 3: 0.3 },
                taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
                twist: { 0: 0, 1: 0, 2: 0, 3: 0 },
            },
            leaves: {
                billboard: 'double', angle: 10, count: 1, start: 0, size: 2.5,
                sizeVariance: 0.7, tint: 0xffffff, alphaTest: 0.5,
                roundedNormals: true,
            },
            trellis: { enabled: false },
        };
    }

    function ezCopyOptions(source, target) {
        for (const key in source) {
            if (Object.prototype.hasOwnProperty.call(source, key) &&
                Object.prototype.hasOwnProperty.call(target, key)) {
                const value = source[key];
                if (value !== null && typeof value === 'object' &&
                    value.constructor === Object) {
                    ezCopyOptions(value, target[key]);
                } else {
                    target[key] = value;
                }
            }
        }
        return target;
    }

    // Returns { branches, leaves } flat geometry buffers
    // ({ verts, normals, uvs, indices }) with origin at tree base.
    function generateEzTree(userOptions) {
        const options = ezCopyOptions(userOptions || {}, ezDefaultOptions());
        const rng = new EzRng(options.seed);
        const skeleton = { branches: [], leaves: [] };
        const queue = [{
            origin: [0, 0, 0], orientation: [0, 0, 0],
            length: options.branch.length[0], radius: options.branch.radius[0],
            level: 0, sectionCount: options.branch.sections[0],
            segmentCount: options.branch.segments[0],
        }];

        function shuffledIndices(count) {
            const arr = Array.from({ length: count }, (_, k) => k);
            for (let k = count - 1; k > 0; k--) {
                const r = Math.floor(rng.random() * (k + 1));
                [arr[k], arr[r]] = [arr[r], arr[k]];
            }
            return arr;
        }

        function recordLeaf(origin, orientation) {
            const size = options.leaves.size *
                (1 + rng.random(options.leaves.sizeVariance,
                                -options.leaves.sizeVariance));
            skeleton.leaves.push({
                origin: [...origin], orientation: [...orientation], size,
            });
        }

        function growBranch(branch) {
            let sectionOrientation = [...branch.orientation];
            let sectionOrigin = [...branch.origin];
            const sectionLength = branch.length / branch.sectionCount /
                (options.type === 'Deciduous' ? options.branch.levels - 1 : 1);
            const sections = [];

            for (let i = 0; i <= branch.sectionCount; i++) {
                let sectionRadius = branch.radius;
                if (i === branch.sectionCount &&
                    branch.level === options.branch.levels) {
                    sectionRadius = 0.001;
                } else if (options.type === 'deciduous') {
                    sectionRadius *=
                        1 - options.branch.taper[branch.level] * (i / branch.sectionCount);
                } else if (options.type === 'evergreen') {
                    sectionRadius *= 1 - (i / branch.sectionCount);
                }
                sections.push({
                    origin: [...sectionOrigin],
                    orientation: [...sectionOrientation],
                    radius: sectionRadius,
                });
                const dir = ezApplyEuler([0, sectionLength, 0], sectionOrientation);
                sectionOrigin = [
                    sectionOrigin[0] + dir[0],
                    sectionOrigin[1] + dir[1],
                    sectionOrigin[2] + dir[2],
                ];
                const gnarliness = Math.max(1, 1 / Math.sqrt(sectionRadius)) *
                    options.branch.gnarliness[branch.level];
                sectionOrientation[0] += rng.random(gnarliness, -gnarliness);
                sectionOrientation[2] += rng.random(gnarliness, -gnarliness);

                let qSection = ezQFromEuler(sectionOrientation);
                const qTwist = ezQAxisAngle([0, 1, 0], options.branch.twist[branch.level]);
                qSection = ezQMul(qSection, qTwist);

                const sectionUp = ezApplyQuat([0, 1, 0], qSection);
                const fd = options.branch.force.direction;
                const fl = Math.sqrt(fd.x * fd.x + fd.y * fd.y + fd.z * fd.z) || 1;
                const target = [fd.x / fl, fd.y / fl, fd.z / fl];
                const axis = [
                    sectionUp[1] * target[2] - sectionUp[2] * target[1],
                    sectionUp[2] * target[0] - sectionUp[0] * target[2],
                    sectionUp[0] * target[1] - sectionUp[1] * target[0],
                ];
                const sinFull = Math.sqrt(axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2);
                if (sinFull > 1e-6) {
                    const a = [axis[0] / sinFull, axis[1] / sinFull, axis[2] / sinFull];
                    const dot = sectionUp[0] * target[0] + sectionUp[1] * target[1] +
                                sectionUp[2] * target[2];
                    const fullAngle = Math.atan2(sinFull, dot);
                    const step = options.branch.force.strength / sectionRadius;
                    const clamped = Math.max(-fullAngle, Math.min(fullAngle, step));
                    qSection = ezQMul(ezQAxisAngle(a, clamped), qSection);
                }
                sectionOrientation = ezEulerFromQuat(qSection);
            }

            skeleton.branches.push({
                sections, segmentCount: branch.segmentCount, baseRadius: branch.radius,
            });

            if (options.type === 'deciduous') {
                const lastSection = sections[sections.length - 1];
                if (branch.level < options.branch.levels) {
                    queue.push({
                        origin: lastSection.origin, orientation: lastSection.orientation,
                        length: options.branch.length[branch.level + 1],
                        radius: lastSection.radius, level: branch.level + 1,
                        sectionCount: branch.sectionCount,
                        segmentCount: branch.segmentCount,
                    });
                } else {
                    recordLeaf(lastSection.origin, lastSection.orientation);
                }
            }

            if (branch.level === options.branch.levels) {
                generateLeaves(sections);
            } else if (branch.level < options.branch.levels) {
                generateChildBranches(
                    options.branch.children[branch.level], branch.level + 1, sections);
            }
        }

        function interpolateParent(sections, start) {
            const sectionIndex = Math.floor(start * (sections.length - 1));
            const sectionA = sections[sectionIndex];
            const sectionB = sectionIndex === sections.length - 1
                ? sectionA : sections[sectionIndex + 1];
            const alpha = (start - sectionIndex / (sections.length - 1)) /
                          (1 / (sections.length - 1));
            const origin = [0, 1, 2].map(c =>
                sectionA.origin[c] + (sectionB.origin[c] - sectionA.origin[c]) * alpha);
            const qA = ezQFromEuler(sectionA.orientation);
            const qB = ezQFromEuler(sectionB.orientation);
            ezQSlerp(qB, qA, alpha);
            return { origin, sectionA, sectionB, alpha,
                     orientation: ezEulerFromQuat(qB) };
        }

        function generateChildBranches(count, level, sections) {
            const radialOffset = rng.random();
            const startMin = options.branch.start[level];
            const heightStep = (1.0 - startMin) / count;
            const angleSlots = shuffledIndices(count);
            for (let i = 0; i < count; i++) {
                const childBranchStart = startMin + (i + rng.random()) * heightStep;
                const p = interpolateParent(sections, childBranchStart);
                const childBranchRadius = options.branch.radius[level] *
                    ((1 - p.alpha) * p.sectionA.radius + p.alpha * p.sectionB.radius);
                const radialJitter = rng.random(0.5, -0.5);
                const radialAngle = 2.0 * Math.PI *
                    (radialOffset + (angleSlots[i] + radialJitter) / count);
                const q1 = ezQAxisAngle([1, 0, 0], options.branch.angle[level] / (180 / Math.PI));
                const q2 = ezQAxisAngle([0, 1, 0], radialAngle);
                const q3 = ezQFromEuler(p.orientation);
                const childOrientation = ezEulerFromQuat(ezQMul(ezQMul(q3, q2), q1));
                const childLength = options.branch.length[level] *
                    (options.type === 'evergreen' ? 1.0 - childBranchStart : 1.0);
                queue.push({
                    origin: p.origin, orientation: childOrientation,
                    length: childLength, radius: childBranchRadius, level,
                    sectionCount: options.branch.sections[level],
                    segmentCount: options.branch.segments[level],
                });
            }
        }

        function generateLeaves(sections) {
            const radialOffset = rng.random();
            const count = options.leaves.count;
            const startMin = options.leaves.start;
            const heightStep = (1.0 - startMin) / count;
            const angleSlots = shuffledIndices(count);
            for (let i = 0; i < count; i++) {
                const leafStart = startMin + (i + rng.random()) * heightStep;
                const p = interpolateParent(sections, leafStart);
                const radialJitter = rng.random(0.5, -0.5);
                const radialAngle = 2.0 * Math.PI *
                    (radialOffset + (angleSlots[i] + radialJitter) / count);
                const q1 = ezQAxisAngle([1, 0, 0], options.leaves.angle / (180 / Math.PI));
                const q2 = ezQAxisAngle([0, 1, 0], radialAngle);
                const q3 = ezQFromEuler(p.orientation);
                const leafOrientation = ezEulerFromQuat(ezQMul(ezQMul(q3, q2), q1));
                recordLeaf(p.origin, leafOrientation);
            }
        }

        while (queue.length > 0) {
            growBranch(queue.shift());
        }

        const branches = { verts: [], normals: [], indices: [], uvs: [] };
        const leaves = { verts: [], normals: [], indices: [], uvs: [] };

        for (const sb of skeleton.branches) {
            const segments = Math.max(3, Math.round(sb.segmentCount));
            const wrapsX = Math.max(1, Math.round(sb.baseRadius *
                                                  options.bark.textureScale.x));
            const sampled = sb.sections;
            const indexOffset = branches.verts.length / 3;
            for (let k = 0; k < sampled.length; k++) {
                const section = sampled[k];
                let first = null;
                for (let j = 0; j < segments; j++) {
                    const angle = (2.0 * Math.PI * j) / segments;
                    const ring = [Math.cos(angle), 0, Math.sin(angle)];
                    const rotated = ezApplyEuler(ring, section.orientation);
                    const vertex = [
                        rotated[0] * section.radius + section.origin[0],
                        rotated[1] * section.radius + section.origin[1],
                        rotated[2] * section.radius + section.origin[2],
                    ];
                    const nl = Math.sqrt(rotated[0] ** 2 + rotated[1] ** 2 + rotated[2] ** 2) || 1;
                    const normal = [rotated[0] / nl, rotated[1] / nl, rotated[2] / nl];
                    const uv = [(j / segments) * wrapsX, k % 2 === 0 ? 0 : 1];
                    branches.verts.push(...vertex);
                    branches.normals.push(...normal);
                    branches.uvs.push(...uv);
                    if (j === 0) first = { vertex, normal };
                }
                branches.verts.push(...first.vertex);
                branches.normals.push(...first.normal);
                branches.uvs.push(wrapsX, k % 2 === 0 ? 0 : 1);
            }
            const N = segments + 1;
            for (let i = 0; i < sampled.length - 1; i++) {
                for (let j = 0; j < segments; j++) {
                    const v1 = indexOffset + i * N + j;
                    const v2 = indexOffset + i * N + (j + 1);
                    const v3 = v1 + N;
                    const v4 = v2 + N;
                    branches.indices.push(v1, v3, v2, v2, v3, v4);
                }
            }
        }

        for (const leaf of skeleton.leaves) {
            const W = leaf.size, L = leaf.size;
            const createLeaf = (rotation) => {
                const i = leaves.verts.length / 3;
                const local = [
                    [-W / 2, L, 0], [-W / 2, 0, 0], [W / 2, 0, 0], [W / 2, L, 0],
                ];
                const vs = local.map(v =>
                    ezApplyEuler(ezApplyEuler(v, [0, rotation, 0]), leaf.orientation)
                        .map((c, k) => c + leaf.origin[k]));
                for (const v of vs) leaves.verts.push(...v);
                const n = ezApplyEuler([0, 0, 1], leaf.orientation);
                for (const v of vs) {
                    if (options.leaves.roundedNormals) {
                        const d = [n[0] + v[0] - leaf.origin[0],
                                   n[1] + v[1] - leaf.origin[1],
                                   n[2] + v[2] - leaf.origin[2]];
                        const l = Math.sqrt(d[0] ** 2 + d[1] ** 2 + d[2] ** 2) || 1;
                        leaves.normals.push(d[0] / l, d[1] / l, d[2] / l);
                    } else {
                        leaves.normals.push(n[0], n[1], n[2]);
                    }
                }
                leaves.uvs.push(0, 1, 0, 0, 1, 0, 1, 1);
                leaves.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
            };
            createLeaf(0);
            if (options.leaves.billboard === 'double') createLeaf(Math.PI / 2);
        }

        return { branches, leaves, skeletonCounts: {
            branches: skeleton.branches.length, leaves: skeleton.leaves.length } };
    }

    // ez-tree presets (Oak Medium / Pine Medium), with leaf counts
    // reduced to fit the game's vertex budget.
    const EZ_OAK = {
        type: 'deciduous',
        bark: { textureScale: { x: 1, y: 10 } },
        branch: {
            levels: 3,
            angle: { 1: 54, 2: 58, 3: 32 },
            children: { 0: 5, 1: 3, 2: 2 },
            force: { direction: { x: 0, y: 1, z: 0 }, strength: 0.02 },
            gnarliness: { 0: 0, 1: -0.1, 2: -0.15, 3: 0.09 },
            length: { 0: 37.24, 1: 11.08, 2: 12.39, 3: 7.16 },
            radius: { 0: 1.41, 1: 0.9, 2: 0.69, 3: 1.19 },
            sections: { 0: 6, 1: 4, 2: 2, 3: 1 },
            segments: { 0: 5, 1: 4, 2: 3, 3: 3 },
            start: { 1: 0.49, 2: 0.06, 3: 0.12 },
            taper: { 0: 0.73, 1: 0.42, 2: 0.69, 3: 0.75 },
            twist: { 0: -0.23, 1: 0.42, 2: 0, 3: 0 },
        },
        leaves: {
            billboard: 'double', angle: 42, count: 2, start: 0.16,
            size: 2.5, sizeVariance: 0.7,
        },
    };
    const EZ_PINE = {
        type: 'evergreen',
        bark: { textureScale: { x: 1, y: 1 } },
        branch: {
            levels: 1,
            angle: { 1: 110, 2: 16, 3: 60 },
            children: { 0: 28, 1: 3, 2: 5 },
            force: { direction: { x: 0, y: 1, z: 0 }, strength: -0.003 },
            gnarliness: { 0: 0.05, 1: 0.08, 2: 0, 3: 0 },
            length: { 0: 50, 1: 23.87, 2: 14.08, 3: 1 },
            radius: { 0: 1.05, 1: 0.36, 2: 0.7, 3: 0.7 },
            sections: { 0: 8, 1: 6, 2: 8, 3: 6 },
            segments: { 0: 6, 1: 5, 2: 4, 3: 3 },
            start: { 1: 0.27, 2: 0.14, 3: 0.3 },
            taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
            twist: { 0: 0, 1: 0, 2: 0, 3: 0 },
        },
        leaves: {
            billboard: 'double', angle: 39, count: 4, start: 0.09,
            size: 1.435, sizeVariance: 0.201,
        },
    };

    const EZ_ASPEN = {
        type: 'deciduous',
        bark: { textureScale: { x: 1, y: 1 } },
        branch: {
            levels: 2,
            angle: { 1: 75, 2: 32, 3: 7 },
            children: { 0: 7, 1: 3, 2: 2 },
            force: { direction: { x: 0, y: 1, z: 0 }, strength: 0.0148 },
            gnarliness: { 0: 0.05, 1: 0.12, 2: 0.12, 3: 0.02 },
            length: { 0: 50, 1: 6.07, 2: 11.19, 3: 1 },
            radius: { 0: 0.72, 1: 0.41, 2: 0.7, 3: 0.7 },
            sections: { 0: 8, 1: 5, 2: 3, 3: 6 },
            segments: { 0: 6, 1: 4, 2: 3, 3: 3 },
            start: { 1: 0.59, 2: 0.35, 3: 0 },
            taper: { 0: 0.37, 1: 0.13, 2: 0.7, 3: 0.7 },
            twist: { 0: 0, 1: 0, 2: 0, 3: 0 },
        },
        leaves: {
            billboard: 'double', angle: 30, count: 2, start: 0.124,
            size: 2.5, sizeVariance: 0.7,
        },
    };

    // Grow an ez-tree at (tx, tz), scaled so its full height is
    // targetHeight, and emit it into the world vertex buffer:
    // MAT_BARK branches, MAT_LEAF_CARD leaves.
    function addEzTree(tx, tz, preset, targetHeight, barkCol, leafCol,
                       seedInt, seedFloat) {
        const gen = generateEzTree({ ...preset, seed: seedInt });
        let top = 0;
        for (let i = 1; i < gen.branches.verts.length; i += 3)
            top = Math.max(top, gen.branches.verts[i]);
        for (let i = 1; i < gen.leaves.verts.length; i += 3)
            top = Math.max(top, gen.leaves.verts[i]);
        const s = targetHeight / Math.max(top, 0.001);
        const emit = (geo, col, ao, matId) => {
            const base = vertices.length / VERTEX_FLOATS;
            for (let i = 0; i < geo.verts.length; i += 3) {
                pushVert(
                    [tx + geo.verts[i] * s, geo.verts[i + 1] * s,
                     tz + geo.verts[i + 2] * s],
                    [geo.normals[i], geo.normals[i + 1], geo.normals[i + 2]],
                    geo.uvs[(i / 3) * 2], geo.uvs[(i / 3) * 2 + 1],
                    col, ao, matId, 0, seedFloat);
            }
            for (let i = 0; i < geo.indices.length; i++)
                indices.push(base + geo.indices[i]);
        };
        emit(gen.branches, barkCol, 0.9, MAT_BARK);
        emit(gen.leaves, leafCol, 1.0, MAT_LEAF_CARD);
    }
    // ==== ez-tree port end ====

    // Recursive branching Oak: root buttresses -> 3-segment curving trunk -> 5 boughs -> sub-branches -> leaf clouds
    function addDetailedOak(tx, tz, th, r, leanX, leanZ, bark, lf1, lf2, s0, s1) {
        // 3 flared root buttresses gripping the forest floor
        for (let b = 0; b < 3; b++) {
            const ra = b * 2.094 + s0 * 6.28;
            const rx = tx + Math.cos(ra) * r * 2.3, rz = tz + Math.sin(ra) * r * 2.3;
            addTiltedTrunk(rx, 0, rz, tx, 0.58, tz, r * 0.52, r * 0.72, 5, bark, MAT_BARK, s0 + b * 0.1);
        }
        // 3-segment organic curving trunk
        const x1 = tx + leanX * 0.35, z1 = tz + leanZ * 0.35, y1 = th * 0.38;
        const x2 = tx + leanX * 0.85, z2 = tz + leanZ * 0.85, y2 = th * 0.74;
        const x3 = tx + leanX * 1.05, z3 = tz + leanZ * 1.05, y3 = th;
        addTiltedTrunk(tx, 0, tz, x1, y1, z1, r * 1.15, r * 0.90, 7, bark, MAT_BARK, s0);
        addTiltedTrunk(x1, y1, z1, x2, y2, z2, r * 0.90, r * 0.68, 7, bark, MAT_BARK, s0 + 0.1);
        addTiltedTrunk(x2, y2, z2, x3, y3, z3, r * 0.68, r * 0.42, 6, bark, MAT_BARK, s0 + 0.2);

        // 5 spreading primary boughs + forked sub-branches + billowing leaf clouds
        for (let i = 0; i < 5; i++) {
            const ang = (i / 5) * Math.PI * 2 + s1 * 4.5;
            const bh = y2 + (i % 3) * (th * 0.10);
            const reach = 0.45 + ((i * 37) % 10) * 0.032;
            const rise = 0.42 + (i % 2) * 0.25;
            const bx = x2 + Math.cos(ang) * reach;
            const bz = z2 + Math.sin(ang) * reach;
            const by = bh + rise;
            addTiltedTrunk(x2, bh, z2, bx, by, bz, r * 0.45, r * 0.20, 5, bark, MAT_BARK, s1 + i * 0.13);
            // Forked sub-branch reaching further out
            const ang2 = ang + ((i % 2) ? 0.55 : -0.55);
            const sx = bx + Math.cos(ang2) * reach * 0.62;
            const sz = bz + Math.sin(ang2) * reach * 0.62;
            const sy = by + 0.32;
            addTiltedTrunk(bx, by, bz, sx, sy, sz, r * 0.20, r * 0.08, 4, bark, MAT_BARK, s0 + i * 0.17);
            addLeafCloud(bx, by + 0.12, bz, 0.46 + s0 * 0.14, lf1, s0 + i * 0.21, 4);
            addLeafCloud(sx, sy + 0.10, sz, 0.40 + s1 * 0.12, lf2, s1 + i * 0.29, 3);
        }
        // Crown apex leaf cloud
        addLeafCloud(x3, y3 + 0.35, z3, 0.58, lf2, s0 + 0.88, 5);
    }

    // Detailed Towering Cathedral Pine: tall reddish trunk + 5 spiraling whorls of drooping boughs + pine needle sprays
    function addDetailedPine(tx, tz, th, leanX, leanZ, bark, pine1, pine2, s0, s1) {
        const xm = tx + leanX * 0.4, zm = tz + leanZ * 0.4;
        addTiltedTrunk(tx, 0, tz, xm, th * 0.55, zm, 0.14, 0.085, 7, bark, MAT_BARK, s0);
        addTiltedTrunk(xm, th * 0.55, zm, tx + leanX * 0.7, th, tz + leanZ * 0.7, 0.085, 0.025, 6, bark, MAT_BARK, s1);
        // 5 whorls of real wooden branches + cascading evergreen needle clusters
        for (let w = 0; w < 5; w++) {
            const frac = 0.42 + w * 0.135;
            const wy = th * frac;
            const wx = tx + leanX * 0.6 * frac, wz = tz + leanZ * 0.6 * frac;
            const bLen = (1.05 - w * 0.16) * 0.68;
            const branches = w < 3 ? 5 : 4;
            for (let b = 0; b < branches; b++) {
                const ang = (b / branches) * Math.PI * 2 + w * 0.68 + s0 * 4.0;
                const ex = wx + Math.cos(ang) * bLen;
                const ez = wz + Math.sin(ang) * bLen;
                const ey = wy - 0.12 + (w >= 3 ? 0.18 : 0.0);
                addTiltedTrunk(wx, wy, wz, ex, ey, ez, 0.036, 0.012, 4, bark, MAT_BARK, s0 + w * 0.1);
                addLeafCloud(ex, ey + 0.04, ez, 0.36 - w * 0.035, w % 2 === 0 ? pine1 : pine2, s1 + w * 0.2 + b * 0.17, 3);
            }
        }
        addLeafCloud(tx + leanX * 0.7, th + 0.18, tz + leanZ * 0.7, 0.32, pine2, s0 + 0.5, 3);
    }

    // Graceful Twin-Stemmed Silver Birch: slender curving white lenticel trunks + ascending twigs + airy sunlit leaves
    function addDetailedBirch(tx, tz, th, leanX, leanZ, lf, lfHi, s0, s1) {
        const bark = [0.76, 0.74, 0.68];
        for (let st = 0; st < 2; st++) {
            const sign = st === 0 ? 1 : -1;
            const h = th * (st === 0 ? 1.0 : 0.82);
            const ox = tx + sign * 0.08, oz = tz - sign * 0.06;
            const mx = ox + leanX * 0.7 + sign * 0.12, mz = oz + leanZ * 0.7 - sign * 0.08;
            const ex = ox + leanX * 1.4 + sign * 0.24, ez = oz + leanZ * 1.4 - sign * 0.14;
            addTiltedTrunk(ox, 0, oz, mx, h * 0.52, mz, 0.08, 0.055, 6, bark, MAT_BARK, s0 + st * 0.2);
            addTiltedTrunk(mx, h * 0.52, mz, ex, h, ez, 0.055, 0.022, 6, bark, MAT_BARK, s1 + st * 0.2);
            for (let b = 0; b < 3; b++) {
                const ang = b * 2.1 + st * 1.4 + s1 * 5.0;
                const by = h * (0.68 + b * 0.11);
                const bx = ex + Math.cos(ang) * 0.38, bz = ez + Math.sin(ang) * 0.38;
                addTiltedTrunk(mx * 0.4 + ex * 0.6, by, mz * 0.4 + ez * 0.6, bx, by + 0.36, bz, 0.025, 0.008, 4, bark, MAT_BARK, s0);
                addLeafCloud(bx, by + 0.38, bz, 0.38, b === 2 ? lfHi : lf, s0 + b * 0.31 + st * 0.5, 3);
            }
            addLeafCloud(ex, h + 0.22, ez, 0.42, lfHi, s1 + st * 0.4, 3);
        }
    }

    function addBoulder(cx, cz, rx, ry, rz, seed = 0) {
        const col = [0.30 + (seed - 0.5) * 0.08, 0.32 + (seed - 0.5) * 0.06, 0.27];
        addCanopy(cx, 0.0, ry, cz, rx * 0.95, rx, rx * 0.45, 6, col, seed);
        // Reuse MAT_STONE for mossy rock feel by adding a low faceted core
        addBox(cx + rx * 0.2, ry * 0.4, cz - rz * 0.15, rx * 0.9, ry * 0.75, rz * 0.9, col, MAT_STONE, 0, 0.82, seed);
    }

    function addCanopy(cx, y0, y1, cz, rBot, rMid, rTop, segs, color, seed = 0) {
        const ym = y0 + (y1 - y0) * 0.42;
        addCylinder(cx, y0, ym, cz, rBot, rMid, segs, [color[0] * 0.72, color[1] * 0.76, color[2] * 0.72], MAT_FOLIAGE, seed);
        addCylinder(cx, ym, y1, cz, rMid, rTop, segs, color, MAT_FOLIAGE, seed + 0.17);
        // Bottom & top caps
        for (let i = 0; i < segs; i++) {
            const a0 = (i / segs) * Math.PI * 2;
            const a1 = ((i + 1) / segs) * Math.PI * 2;
            const c0 = Math.cos(a0), s0 = Math.sin(a0);
            const c1 = Math.cos(a1), s1 = Math.sin(a1);
            const base = vertices.length / VERTEX_FLOATS;
            pushVert([cx, y0, cz], [0, -1, 0], 0.5, 0.5, [color[0] * 0.55, color[1] * 0.60, color[2] * 0.55], 0.55, MAT_FOLIAGE, 0, seed);
            pushVert([cx + c1 * rBot, y0, cz + s1 * rBot], [0, -1, 0], c1 * 0.5 + 0.5, s1 * 0.5 + 0.5, [color[0] * 0.65, color[1] * 0.68, color[2] * 0.65], 0.68, MAT_FOLIAGE, 0, seed);
            pushVert([cx + c0 * rBot, y0, cz + s0 * rBot], [0, -1, 0], c0 * 0.5 + 0.5, s0 * 0.5 + 0.5, [color[0] * 0.65, color[1] * 0.68, color[2] * 0.65], 0.68, MAT_FOLIAGE, 0, seed);
            indices.push(base, base + 1, base + 2);
        }
    }

    if (grid && typeof grid.kind === "string" && grid.kind.startsWith("battle")) {
        pendingBattleGrid = grid;
        const isTrail = grid.kind.startsWith("battle-trail");
        const isCistern = grid.kind.startsWith("battle-cistern");
        const isVault = grid.kind.startsWith("battle-vault");
        const rows = Array.isArray(grid.rows) ? grid.rows : String(grid.rows || "").split(/\r?\n/);
        const erow = (rows[0] || "").trim();
        const torches = [];
        const lanterns = [];

        let battleBlockUsed = false;
        if (!isTrail) {
            const battleBiome = biomeFromKind(grid.kind);
            if (battleBiome) {
                const manifest = dungeonBlocks.getManifest(battleBiome);
                if (!manifest) {
                    dungeonBlocks.requestBiome(battleBiome);
                } else {
                    const hero = pickBattleBlock(manifest);
                    if (hero) {
                        const heroMesh = dungeonBlocks.getMesh(battleBiome, hero.slug);
                        if (heroMesh) {
                            appendBlockToMesh(heroMesh, vertices, indices, {
                                skin,
                                cx: 0, cy: 0, cz: -0.4, yaw: 0,
                                scaleX: 1.28, scaleY: 1.0, scaleZ: 1.28,
                                upgradeWater: isCistern,
                            });
                            appendBlockLights(hero, torches, lanterns, {
                                cx: 0, cy: 0, cz: -0.4, yaw: 0,
                                scaleX: 1.28, scaleY: 1.0, scaleZ: 1.28,
                                maxPerBlock: 4,
                            });
                            battleBlockUsed = true;
                        } else {
                            dungeonBlocks.requestBiome(battleBiome, [hero.slug]);
                        }
                    }
                }
            }
        }

        if (isTrail) {
            // Sun-dappled forest clearing battle arena
            addQuad([-10, 0, 6], [-10, 0, -10], [10, 0, -10], [10, 0, 6],
                [0, 1, 0], 0.45, [0.28, 0.21, 0.13], MAT_DIRT, 0, 1.0, 0.2);
            const treeRing = [
                [-4.6, -2.6, 0.32], [-3.2, -5.2, 0.36], [-0.8, -6.2, 0.34],
                [1.4, -6.0, 0.38], [3.6, -4.8, 0.32], [4.8, -2.4, 0.34],
                [-5.4, 0.4, 0.30], [5.4, 0.4, 0.30],
            ];
            for (let i = 0; i < treeRing.length; i++) {
                const [tx, tz, tr] = treeRing[i];
                const seed = i * 0.17;
                if (i % 3 === 0)
                    addEzTree(tx, tz, EZ_OAK, 6.8, [0.20, 0.14, 0.09], [0.20, 0.38, 0.11], Math.floor(seed * 100000) + 11, seed + 0.3);
                else if (i % 3 === 1)
                    addEzTree(tx, tz, EZ_PINE, 9.0, [0.22, 0.12, 0.07], [0.10, 0.26, 0.10], Math.floor(seed * 100000) + 23, seed + 0.4);
                else
                    addEzTree(tx, tz, EZ_ASPEN, 7.2, [0.78, 0.75, 0.68], [0.36, 0.52, 0.14], Math.floor(seed * 100000) + 37, seed + 0.5);
            }
        } else if (battleBlockUsed) {
            // Sculpted 3D Blender battle chamber already appended above
        } else if (isCistern) {
            // Flooded subterranean aqueduct: weathered timber walkway over shimmering cistern water
            const W = 5.6, H = 4.2, Z0 = 5.2, Z1 = -5.6;
            addQuad([-3.2, 0.02, Z0], [3.2, 0.02, Z0], [3.2, 0.02, Z1], [-3.2, 0.02, Z1],
                [0, 1, 0], 0.45, [0.34, 0.27, 0.19], MAT_WOOD, 0, 0.92, 0.15);
            addQuad([-W, -0.06, Z0], [-3.2, -0.06, Z0], [-3.2, -0.06, Z1], [-W, -0.06, Z1],
                [0, 1, 0], 0.5, [0.16, 0.44, 0.52], MAT_WATER, 0.0, 0.85, 0.2);
            addQuad([3.2, -0.06, Z0], [W, -0.06, Z0], [W, -0.06, Z1], [3.2, -0.06, Z1],
                [0, 1, 0], 0.5, [0.16, 0.44, 0.52], MAT_WATER, 0.0, 0.85, 0.6);
            addQuad([-W, H, Z0], [-W, H, Z1], [W, H, Z1], [W, H, Z0],
                [0, -1, 0], 0.45, [0.16, 0.22, 0.22], MAT_STONE, 0, 0.78, 0.2);
            addQuad([-W, 0, Z0], [-W, 0, Z1], [-W, H, Z1], [-W, H, Z0],
                [1, 0, 0], 0.45, [0.28, 0.38, 0.36], MAT_STONE, 0, 0.90, 0.3);
            addQuad([W, 0, Z0], [W, H, Z0], [W, H, Z1], [W, 0, Z1],
                [-1, 0, 0], 0.45, [0.28, 0.38, 0.36], MAT_STONE, 0, 0.90, 0.4);
            addQuad([-W, 0, Z1], [W, 0, Z1], [W, H, Z1], [-W, H, Z1],
                [0, 0, 1], 0.45, [0.26, 0.36, 0.34], MAT_STONE, 0, 0.88, 0.5);
            for (const z of [-1.2, -4.4]) {
                addBox(-W + 0.35, H * 0.5, z, 0.70, H, 0.65, [0.26, 0.34, 0.32], MAT_TRIM, 0, 0.88, 0.1);
                addBox(W - 0.35, H * 0.5, z, 0.70, H, 0.65, [0.26, 0.34, 0.32], MAT_TRIM, 0, 0.88, 0.2);
                addBox(0, H - 0.22, z, W * 2, 0.44, 0.54, [0.22, 0.30, 0.28], MAT_TRIM, 0, 0.84, 0.3);
            }
            for (const [tx, tz] of [[-3.1, -5.2], [3.1, -5.2], [-4.8, -2.5], [4.8, -2.5]]) {
                addBox(tx, 2.55, tz, 0.16, 0.34, 0.16, [0.35, 0.92, 1.0], MAT_WINDOW, 1.8, 1.0, tx * 0.2);
                lanterns.push([tx, 2.55, tz]);
            }
        } else if (isVault) {
            // Ash Vault: forged obsidian-iron sanctum with glowing ember grates & braziers
            const W = 5.4, H = 4.4, Z0 = 5.2, Z1 = -5.6;
            addQuad([-W, 0, Z0], [W, 0, Z0], [W, 0, Z1], [-W, 0, Z1],
                [0, 1, 0], 0.45, [0.18, 0.16, 0.18], MAT_IRON, 0, 0.95, 0.1);
            addQuad([-4.4, 0.02, -0.4], [-3.2, 0.02, -0.4], [-3.2, 0.02, -4.2], [-4.4, 0.02, -4.2],
                [0, 1, 0], 0.5, [1.0, 0.38, 0.10], MAT_FLAME, 1.6, 1.0, 0.3);
            addQuad([3.2, 0.02, -0.4], [4.4, 0.02, -0.4], [4.4, 0.02, -4.2], [3.2, 0.02, -4.2],
                [0, 1, 0], 0.5, [1.0, 0.38, 0.10], MAT_FLAME, 1.6, 1.0, 0.7);
            addQuad([-W, H, Z0], [-W, H, Z1], [W, H, Z1], [W, H, Z0],
                [0, -1, 0], 0.45, [0.12, 0.11, 0.13], MAT_IRON, 0, 0.75, 0.2);
            addQuad([-W, 0, Z0], [-W, 0, Z1], [-W, H, Z1], [-W, H, Z0],
                [1, 0, 0], 0.45, [0.24, 0.21, 0.22], MAT_IRON, 0, 0.92, 0.3);
            addQuad([W, 0, Z0], [W, H, Z0], [W, H, Z1], [W, 0, Z1],
                [-1, 0, 0], 0.45, [0.24, 0.21, 0.22], MAT_IRON, 0, 0.92, 0.4);
            addQuad([-W, 0, Z1], [W, 0, Z1], [W, H, Z1], [-W, H, Z1],
                [0, 0, 1], 0.45, [0.22, 0.19, 0.20], MAT_IRON, 0, 0.90, 0.5);
            for (const z of [-1.2, -4.4]) {
                addBox(-W + 0.34, H * 0.5, z, 0.68, H, 0.68, [0.30, 0.25, 0.22], MAT_IRON, 0, 0.92, 0.1);
                addBox(W - 0.34, H * 0.5, z, 0.68, H, 0.68, [0.30, 0.25, 0.22], MAT_IRON, 0, 0.92, 0.2);
                addBox(0, H - 0.24, z, W * 2, 0.48, 0.56, [0.28, 0.23, 0.20], MAT_IRON, 0, 0.88, 0.3);
            }
            for (const [tx, tz] of [[-3.1, -5.2], [3.1, -5.2], [-4.8, -2.6], [4.8, -2.6]]) {
                addBox(tx, 0.9, tz, 0.46, 1.8, 0.46, [0.20, 0.18, 0.20], MAT_IRON, 0, 0.95, 0.2);
                const r = 0.24;
                addQuad([tx - r, 1.82, tz], [tx + r, 1.82, tz], [tx + r, 2.75, tz], [tx - r, 2.75, tz],
                    [0, 0, 1], 1, [1.0, 0.42, 0.12], MAT_FLAME, 2.8, 1.0, tx * 0.3, true);
                addQuad([tx, 1.82, tz - r], [tx, 1.82, tz + r], [tx, 2.75, tz + r], [tx, 2.75, tz - r],
                    [1, 0, 0], 1, [1.0, 0.42, 0.12], MAT_FLAME, 2.8, 1.0, tz * 0.3, true);
                torches.push([tx, 2.35, tz + (tz < -5 ? 0.35 : 0)]);
            }
        } else {
            // Dramatic vaulted Phantasy Star stone dungeon battle chamber
            const W = 5.4, H = 4.2, Z0 = 5.2, Z1 = -5.6;
            addQuad([-W, 0, Z0], [W, 0, Z0], [W, 0, Z1], [-W, 0, Z1],
                [0, 1, 0], 0.45, [0.36, 0.33, 0.31], MAT_FLAGSTONE, 0, 1.0, 0.1);
            addQuad([-W, H, Z0], [-W, H, Z1], [W, H, Z1], [W, H, Z0],
                [0, -1, 0], 0.45, [0.22, 0.21, 0.23], MAT_STONE, 0, 0.8, 0.2);
            addQuad([-W, 0, Z0], [-W, 0, Z1], [-W, H, Z1], [-W, H, Z0],
                [1, 0, 0], 0.45, [0.48, 0.44, 0.41], MAT_STONE, 0, 0.95, 0.3);
            addQuad([W, 0, Z0], [W, H, Z0], [W, H, Z1], [W, 0, Z1],
                [-1, 0, 0], 0.45, [0.48, 0.44, 0.41], MAT_STONE, 0, 0.95, 0.4);
            addQuad([-W, 0, Z1], [W, 0, Z1], [W, H, Z1], [-W, H, Z1],
                [0, 0, 1], 0.45, [0.44, 0.40, 0.38], MAT_STONE, 0, 0.92, 0.5);

            // Carved stone archways & flanking columns
            for (const z of [-1.2, -4.4]) {
                addBox(-W + 0.32, H * 0.5, z, 0.64, H, 0.64, [0.44, 0.41, 0.38], MAT_TRIM, 0, 0.92, 0.1);
                addBox(W - 0.32, H * 0.5, z, 0.64, H, 0.64, [0.44, 0.41, 0.38], MAT_TRIM, 0, 0.92, 0.2);
                addBox(0, H - 0.22, z, W * 2, 0.44, 0.54, [0.38, 0.35, 0.33], MAT_TRIM, 0, 0.88, 0.3);
            }
            // Flanking blazing battle torches
            for (const [tx, tz] of [[-3.1, -5.35], [3.1, -5.35], [-5.15, -2.8], [5.15, -2.8]]) {
                addBox(tx, 2.05, tz, 0.14, 0.52, 0.14, [0.22, 0.14, 0.08], MAT_WOOD, 0, 0.9, 0.1);
                addBox(tx, 2.34, tz, 0.20, 0.10, 0.20, [0.16, 0.16, 0.18], MAT_IRON, 0, 0.95, 0.1);
                const r = 0.18;
                addQuad([tx - r, 2.38, tz], [tx + r, 2.38, tz], [tx + r, 3.05, tz], [tx - r, 3.05, tz],
                    [0, 0, 1], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.4, 1.0, tx * 0.3, true);
                addQuad([tx, 2.38, tz - r], [tx, 2.38, tz + r], [tx, 3.05, tz + r], [tx, 3.05, tz - r],
                    [1, 0, 0], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.4, 1.0, tz * 0.3, true);
                torches.push([tx, 2.65, tz + (tz < -5 ? 0.35 : 0)]);
            }
        }

        // A raised dais for the enemy line: monsters stand
        // higher than the party so the whole line reads over
        // the party's backs, in a bigger arena.
        addBox(0, 0.25, -2.35, 9.6, 0.5, 2.3, [0.23, 0.20, 0.24], MAT_STONE, 0, 0.85, 0.3);
        addBox(0, 0.11, -1.05, 9.6, 0.22, 0.45, [0.30, 0.26, 0.30], MAT_STONE, 0, 0.85, 0.3);
        addBox(-4.35, 0.72, -2.35, 0.18, 0.55, 2.3, [0.85, 0.62, 0.25], MAT_TRIM, 1.2, 0.8, 0.3);
        addBox(4.35, 0.72, -2.35, 0.18, 0.55, 2.3, [0.85, 0.62, 0.25], MAT_TRIM, 1.2, 0.8, 0.3);

        // Place each living Blender 3D monster on the arena floor facing +Z (toward camera)
        const enemies = [];
        for (let i = 0; i < erow.length; i++) {
            const ch = erow[i];
            const lo = ch.toLowerCase();
            if (MONSTER_MAP[lo]) {
                enemies.push({ name: MONSTER_MAP[lo], targeted: ch !== lo });
            }
        }
        const n = enemies.length;
        const spacing = n <= 1 ? 0 : n === 2 ? 2.1 : 1.75;
        const scale = n <= 1 ? 1.25 : n === 2 ? 1.08 : 0.95;
        for (let i = 0; i < n; i++) {
            const e = enemies[i];
            const mx = (i - (n - 1) * 0.5) * spacing;
            const mz = -2.35 - Math.abs(i - (n - 1) * 0.5) * 0.32;
            const mesh = monsterCache[e.name];
            if (mesh) {
                // Normalize every sculpt to its target height so a
                // 3.1m warden and a 0.9m rat keep their right sizes
                // instead of one raw export scale for all.
                const TARGET_H = { rat: 0.55, hound: 0.95, moth: 1.0, crow: 0.75, eel: 1.1, pilgrim: 1.75, sentinel: 1.95, warden: 2.45 };
                const es = scale * ((TARGET_H[e.name] || 1.4) / mesh.height);
                const base = vertices.length / VERTEX_FLOATS;
                const mv = mesh.verts;
                // Blender clip playback (tag 20) when this model has clips.
                let clipIdx = -1;
                if (mesh.clips && animInstances.length < MAX_ANIM_INSTANCES) {
                    clipIdx = animInstances.length;
                    animInstances.push({ kind: "battle", name: e.name, mesh, mx, my: 0.5, mz, es, phase: i * 1.73 });
                }
                for (let k = 0; k < mv.length; k += 16) {
                    const packed = clipIdx >= 0
                        ? Math.floor(Math.round(mv[k + 14]) / 100) * 100 + 20
                        : mv[k + 14];
                    if (mesh.skin) {
                        const so = (k / 16) * 8;
                        skin.push(mesh.skin[so], mesh.skin[so + 1], mesh.skin[so + 2], mesh.skin[so + 3],
                            mesh.skin[so + 4], mesh.skin[so + 5], mesh.skin[so + 6], mesh.skin[so + 7]);
                    } else {
                        skin.push(Math.floor(Math.round(mv[k + 14]) / 100), 0, 0, 0, 1, (mesh.wingPivotY || 0) * es, 0, 0);
                    }
                    vertices.push(
                        mv[k + 0] * es + mx,
                        mv[k + 1] * es + 0.5,
                        mv[k + 2] * es + mz,
                        mv[k + 3], mv[k + 4], mv[k + 5],
                        mx, clipIdx >= 0 ? clipIdx : i * 1.73,
                        mv[k + 8], mv[k + 9], mv[k + 10], mv[k + 11],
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
                const r = 0.72 * scale;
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
            warden: "npc_guard", wayfarer: "npc_townsfolk",
            arcwright: "npc_keeper", cantor: "npc_merchant",
            mender: "pilgrim",
        };
        const PARTY_TINTS = {
            warden: [0.75, 0.85, 1.15], wayfarer: [0.75, 1.15, 0.8],
            arcwright: [1.2, 0.8, 0.6], cantor: [1.0, 0.8, 1.2],
            mender: [0.8, 1.15, 1.0],
        };
        const party = Array.isArray(state.party) ? state.party : [];
        const pn = Math.min(party.length, 5);
        const pspacing = pn <= 1 ? 0 : pn === 2 ? 1.5 : 1.25;
        for (let i = 0; i < pn; i++) {
            const calling = String(party[i]).toLowerCase();
            const modelName = PARTY_MODELS[calling];
            if (!modelName) continue;
            const mesh = monsterCache[modelName];
            if (!mesh) { loadMonsterMesh(modelName); continue; }
            const tint = PARTY_TINTS[calling] || [1, 1, 1];
            const mx = (i - (pn - 1) * 0.5) * pspacing;
            const mz = 2.30;
            const es = 1.75 / mesh.height;
            const base = vertices.length / VERTEX_FLOATS;
            const mv = mesh.verts;
            let clipIdx = -1;
            if (mesh.clips && animInstances.length < MAX_ANIM_INSTANCES) {
                clipIdx = animInstances.length;
                animInstances.push({ kind: "party", name: "", mesh, mx, mz, es, phase: i * 2.13 });
            }
            for (let k = 0; k < mv.length; k += 16) {
                const packed = clipIdx >= 0
                    ? Math.floor(Math.round(mv[k + 14]) / 100) * 100 + 20
                    : mv[k + 14];
                if (mesh.skin) {
                    const so = (k / 16) * 8;
                    skin.push(mesh.skin[so], mesh.skin[so + 1], mesh.skin[so + 2], mesh.skin[so + 3],
                        mesh.skin[so + 4], mesh.skin[so + 5], mesh.skin[so + 6], mesh.skin[so + 7]);
                } else {
                    skin.push(Math.floor(Math.round(mv[k + 14]) / 100), 0, 0, 0, 1, 0, 0, 0);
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
        }

        return {
            vertices: new Float32Array(vertices),
            skin: new Float32Array(skin),
            indices: new Uint32Array(indices),
            torches,
            lanterns,
        };
    }

    if (grid) {
        let rows = grid.rows || [];
        if (typeof rows === "string")
            rows = rows.split(/\r?\n/);
        rows = rows.map((r) => String(r)).filter((r) => r.length > 0);
        if (rows.length === 0)
            return meshBuilder();

        const gh = rows.length;
        const gw = Math.max(...rows.map((r) => r.length));
        const CELL = 2.8;
        const town = grid.kind === "town";
        const trail = grid.kind === "trail";
        const cistern = grid.kind === "cistern";
        const abyss = grid.kind === "abyss";
        const vault = grid.kind === "vault" || abyss;
        const outdoor = town || trail;
        const H = town ? 3.4 : 3.2;

        const torches = [];
        const lanterns = [];

        const at = (x, y) =>
            x >= 0 && y >= 0 && y < gh && x < rows[y].length
                ? rows[y][x] : '#';
        const isWall = (x, y) => at(x, y) === '#' || at(x, y) === '~' || at(x, y) === 'D';
        const isOpen = (x, y) => !isWall(x, y);
        const hb = (a, b) => (((a * 73856093) ^ (b * 19349663)) >>> 0) & 255;

        // Modular Blender dungeon blocks enhance (never replace) procedural dungeon geometry
        const dungeonBiome = !outdoor ? biomeFromKind(grid.kind) : null;
        let blockPlan = null;
        if (dungeonBiome) {
            pendingDungeonGrid = grid;
            const manifest = dungeonBlocks.getManifest(dungeonBiome);
            if (!manifest) {
                dungeonBlocks.requestBiome(dungeonBiome);
            } else {
                const biomeSeed = cistern ? 202 : vault ? 303 : 101;
                blockPlan = planDungeonBlocks(rows, isOpen, manifest, biomeSeed);
                const needed = new Set();
                for (const p of blockPlan.values()) needed.add(p.block.slug);
                dungeonBlocks.requestBiome(dungeonBiome, Array.from(needed));
            }
        }
        const blockCovered = (x, y) => {
            if (!blockPlan || !dungeonBiome) return false;
            const p = blockPlan.get(`${x},${y}`);
            return !!(p && dungeonBlocks.getMesh(dungeonBiome, p.block.slug));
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
            // Two crossed vertical quads for 3D volumetric flame from any angle
            addQuad([cx - r, y0, cz], [cx + r, y0, cz], [cx + r, y1, cz], [cx - r, y1, cz],
                [0, 0, 1], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.2, 1.0, seed, true);
            addQuad([cx, y0, cz - r], [cx, y0, cz + r], [cx, y1, cz + r], [cx, y1, cz - r],
                [1, 0, 0], 1, [1.0, 0.65, 0.2], MAT_FLAME, 2.2, 1.0, seed + 0.37, true);
            torches.push([cx, 1.98, cz]);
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

                // Recessed wooden door with heavy timber surround & step
                faceBox(x, y, dir, 0.34, 0.66, 0.0, 0.08, 0.0, 0.12, stoneTrim, MAT_TRIM, 0, 0.85, seed);
                faceBox(x, y, dir, 0.35, 0.40, 0.08, 1.74, 0.0, 0.07, timber, MAT_WOOD, 0, 0.9, seed);
                faceBox(x, y, dir, 0.60, 0.65, 0.08, 1.74, 0.0, 0.07, timber, MAT_WOOD, 0, 0.9, seed);
                faceQuad(x, y, dir, 0.39, 0.61, 0.08, 1.72, [0.16, 0.10, 0.06], 0.02, MAT_WOOD, 0, 0.65, seed);

                // Framed mullioned warm lit windows with sills & shutters
                for (const [wu0, wu1] of [[0.10, 0.30], [0.70, 0.90]]) {
                    faceBox(x, y, dir, wu0 - 0.02, wu1 + 0.02, 0.84, 0.90, 0.0, 0.09, timber, MAT_WOOD, 0, 0.9, seed);
                    faceBox(x, y, dir, wu0 - 0.02, wu1 + 0.02, 1.48, 1.54, 0.0, 0.07, timber, MAT_WOOD, 0, 0.9, seed);
                    faceQuad(x, y, dir, wu0, wu1, 0.90, 1.48, [1.0, 0.78, 0.42], 0.035, MAT_WINDOW, 1.35, 1.0, seed + wu0 * 10, true);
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

        function feature(x, y, c) {
            const seed = hb(x, y) / 255.0;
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
            else if (c === 'S')
                facade(x, y, wallDir(x, y), false, false, [0.68, 0.20, 0.14], seed);
            else if (c === 'W')
                facade(x, y, wallDir(x, y), false, false, [0.30, 0.26, 0.24], seed);
            else if (c === 'A')
                facade(x, y, wallDir(x, y), false, false, [0.16, 0.45, 0.38], seed);
            else if (c === 'R')
                facade(x, y, wallDir(x, y), false, false, [0.18, 0.34, 0.62], seed);
            else if (c === 'G' || c === 'H')
                facade(x, y, wallDir(x, y), true, false, [0.58, 0.24, 0.16], seed);
            else if (c === 'X') {
                // A waystone, not a portal: a grey standing stone
                // with a carved golden ring.  The vortex look
                // belongs to the deep portal ('P') alone; dressing
                // the exit as one taught players that every portal
                // leads outside.
                addBox(x + 0.5, 1.05, y + 0.5, 0.34, 2.1, 0.16, [0.52, 0.50, 0.46], MAT_STONE, 0, 0.9, seed);
                addBox(x + 0.5, 2.16, y + 0.5, 0.44, 0.14, 0.20, [0.44, 0.42, 0.38], MAT_STONE, 0, 0.9, seed);
                addBox(x + 0.5, 0.10, y + 0.5, 0.60, 0.20, 0.34, [0.40, 0.38, 0.34], MAT_STONE, 0, 0.9, seed);
                addQuad([x + 0.30, 0.85, y + 0.40], [x + 0.70, 0.85, y + 0.40],
                    [x + 0.70, 1.65, y + 0.40], [x + 0.30, 1.65, y + 0.40],
                    [0, 0, 1], 1.0, [1.0, 0.80, 0.30], MAT_PORTAL, 1.6, 1.0, seed);
                addQuad([x + 0.08, 0.04, y + 0.92], [x + 0.92, 0.04, y + 0.92],
                    [x + 0.92, 0.04, y + 0.08], [x + 0.08, 0.04, y + 0.08],
                    [0, 1, 0], 1.0, [1.0, 0.80, 0.30], MAT_PORTAL, 1.2, 1.0, seed);
                lanterns.push([x + 0.5, 1.6, y + 0.5, 1.0, 0.78, 0.30, 2.4]);
            }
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
            } else if (c === 'U') {
                // A ladder: two rails and rungs, standing in the
                // cell.  Climbing is slow and exposed, so it reads
                // as iron and old wood, not as part of the floor.
                addBox(x + 0.32, 1.15, y + 0.5, 0.07, 2.3, 0.07, [0.36, 0.22, 0.11], MAT_WOOD, 0, 0.9, seed);
                addBox(x + 0.68, 1.15, y + 0.5, 0.07, 2.3, 0.07, [0.36, 0.22, 0.11], MAT_WOOD, 0, 0.9, seed);
                for (let rI = 0; rI < 7; rI++)
                    addBox(x + 0.5, 0.25 + rI * 0.3, y + 0.5, 0.4, 0.05, 0.05, [0.55, 0.52, 0.48], MAT_IRON, 0.2, 0.9, seed);
            } else if (c === 'P') {
                // A deep portal: a standing frame with the far
                // side showing as a dark, moving shimmer.  What
                // you see in it is a deeper floor, not this one.
                addBox(x + 0.12, 1.2, y + 0.5, 0.12, 2.4, 0.12, [0.20, 0.16, 0.26], MAT_STONE, 0, 0.8, seed);
                addBox(x + 0.88, 1.2, y + 0.5, 0.12, 2.4, 0.12, [0.20, 0.16, 0.26], MAT_STONE, 0, 0.8, seed);
                addBox(x + 0.5, 2.42, y + 0.5, 0.88, 0.12, 0.12, [0.20, 0.16, 0.26], MAT_STONE, 0, 0.8, seed);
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
                                    1.25 + (dh / 2 - dy2 - 0.5) * sc, y + 0.49,
                                    sc * 0.95, sc * 0.95, 0.03, wallCol, MAT_STONE, 0, 0.9, seed);
                }
            } else if (c === '>') {
                // A real descending flight: 8 treads with 19 cm risers drop
                // 1.5 m into an open pit toward the nearest wall, flanked by
                // stepped stone balustrades under a stepped stone arch (the
                // old prop was a 22 cm ribbed slab with a flat lintel).
                const stoneDark = cistern ? [0.16, 0.24, 0.30] : vault ? [0.22, 0.14, 0.14] : [0.34, 0.31, 0.28];
                const stoneTrim = cistern ? [0.26, 0.38, 0.44] : vault ? [0.42, 0.22, 0.18] : [0.48, 0.44, 0.39];
                const glowCol = cistern ? [0.30, 0.85, 1.0] : vault ? [1.0, 0.42, 0.14] : [1.0, 0.76, 0.32];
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
                lanterns.push([(x + 0.5) * CELL, 1.15, (y + 0.55) * CELL, glowCol[0], glowCol[1], glowCol[2], 2.2]);
            } else if (c === 'A') {
                // Wizardry Ancient Shrine: stepped stone altar dais, flanking candelabras, hovering glowing relic
                const altarStone = cistern ? [0.28, 0.38, 0.44] : vault ? [0.34, 0.22, 0.20] : [0.46, 0.43, 0.38];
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
                // Wizardry Stone Fountain (blessings & curses): stepped basin, central spout, shimmering water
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
            } else if (c === '^') {
                // Subtle recessed iron pressure-plate trap flush to the dungeon floor
                addBox(x + 0.5, 0.015, y + 0.5, 0.52, 0.03, 0.52, [0.20, 0.18, 0.17], MAT_IRON, 0, 0.75, seed);
                addBox(x + 0.5, 0.025, y + 0.5, 0.36, 0.02, 0.36, [0.28, 0.22, 0.18], MAT_IRON, 0.15, 0.85, seed);
            }
        }

        function wallFace(x, y, dir) {
            const seed = hb(x * 7 + dir, y * 13) / 255.0;
            if (!outdoor) {
                // Biome-styled dungeon wall + plinth + cornice + pilasters + wall torches
                const wallMat = vault ? MAT_IRON : MAT_STONE;
                const wallCol = abyss ? [0.09, 0.13, 0.11]
                    : cistern ? [0.30, 0.40, 0.48]
                    : vault ? [0.24, 0.20, 0.22]
                    : [0.54, 0.50, 0.45];
                const plinthCol = abyss ? [0.14, 0.20, 0.15]
                    : cistern ? [0.18, 0.28, 0.32]
                    : vault ? [0.34, 0.18, 0.15]
                    : [0.34, 0.31, 0.29];
                const trimCol = abyss ? [0.30, 0.85, 0.45]
                    : cistern ? [0.22, 0.32, 0.38]
                    : vault ? [0.38, 0.22, 0.18]
                    : [0.36, 0.33, 0.31];
                wallQuad(x, y, dir, 0, 1, 0, H, wallCol, 0, wallMat, 0, 1.0, seed);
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
                // Secret Door ('D'): subtle recessed masonry seam + faint arcane glint so sharp eyes can spot it!
                if (at(x, y) === 'D') {
                    wallBox(x, y, dir, 0.22, 0.25, 0.22, 2.28, 0, 0.03, [0.16, 0.14, 0.13], MAT_IRON, 0, 0.65, seed);
                    wallBox(x, y, dir, 0.75, 0.78, 0.22, 2.28, 0, 0.03, [0.16, 0.14, 0.13], MAT_IRON, 0, 0.65, seed);
                    wallBox(x, y, dir, 0.22, 0.78, 2.24, 2.28, 0, 0.03, [0.16, 0.14, 0.13], MAT_IRON, 0, 0.65, seed);
                    wallBox(x, y, dir, 0.485, 0.515, 0.95, 1.45, 0, 0.025, [0.75, 0.68, 0.40], MAT_IRON, 0.65, 1.0, seed);
                }
                // Place torches at spaced intervals (alternating sides, not every wall)
                if (((x * 3 + y * 5 + dir) & 3) === 0) {
                    addTorch(x, y, dir, seed);
                }
            } else if (town) {
                const nx = dir === 1 ? x + 1 : dir === 3 ? x - 1 : x;
                const ny = dir === 0 ? y - 1 : dir === 2 ? y + 1 : y;
                const adj = at(nx, ny);
                const hasFeature = adj === 'S' || adj === 'R' || adj === 'G' || adj === 'H';
                const isPerimeter = x === 0 || x === gw - 1 || y === 0 || y === gh - 1;

                if (isPerimeter && !hasFeature) {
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
                    // 4 Distinct Medieval Building Wall Styles (consistent per building block)
                    const style = hasFeature ? 0 : (hb(Math.floor(x / 3) * 7 + 3, Math.floor(y / 3) * 11 + 5) % 4);
                    const timber = [0.15, 0.095, 0.055];
                    const plinth = [0.40, 0.36, 0.31];
                    let hasWin = false;

                    if (style === 0) {
                        // Style 0: Classic Cream Tudor Half-Timbered Cottage
                        const plaster = [0.72 + (seed - 0.5) * 0.06, 0.64 + (seed - 0.5) * 0.05, 0.52 + (seed - 0.5) * 0.05];
                        const roof = [0.48, 0.18, 0.11];
                        wallQuad(x, y, dir, 0, 1, 0, H, plaster, 0, MAT_PLASTER, 0, 1.0, seed);
                        wallBox(x, y, dir, 0, 1, 0, 0.44, 0, 0.045, plinth, MAT_TRIM, 0, 0.86, seed);
                        wallBox(x, y, dir, 0.0, 0.07, 0.42, H, 0, 0.05, timber, MAT_WOOD, 0, 0.94, seed);
                        wallBox(x, y, dir, 0.93, 1.0, 0.42, H, 0, 0.05, timber, MAT_WOOD, 0, 0.94, seed);
                        wallBox(x, y, dir, 0, 1, 1.48, 1.58, 0, 0.055, timber, MAT_WOOD, 0, 0.94, seed);
                        wallBox(x, y, dir, 0, 1, H - 0.14, H, 0, 0.06, timber, MAT_WOOD, 0, 0.88, seed);
                        wallBox(x, y, dir, -0.02, 1.02, H - 0.04, H + 0.16, 0.0, 0.24, roof, MAT_ROOF, 0, 0.96, seed);
                        wallBox(x, y, dir, 0.22, 0.28, H - 0.14, H - 0.02, 0.04, 0.20, timber, MAT_WOOD, 0, 0.82, seed);
                        wallBox(x, y, dir, 0.72, 0.78, H - 0.14, H - 0.02, 0.04, 0.20, timber, MAT_WOOD, 0, 0.82, seed);
                    } else if (style === 1) {
                        // Style 1: Warm Ochre Stucco Merchant House with Sandstone Quoins & Slate Eaves
                        const ochre = [0.70 + (seed - 0.5) * 0.06, 0.48 + (seed - 0.5) * 0.05, 0.30 + (seed - 0.5) * 0.04];
                        const quoin = [0.56, 0.50, 0.41];
                        const slate = [0.22, 0.26, 0.34];
                        wallQuad(x, y, dir, 0, 1, 0, H, ochre, 0, MAT_PLASTER, 0, 1.0, seed);
                        wallBox(x, y, dir, 0, 1, 0, 0.50, 0, 0.05, quoin, MAT_TRIM, 0, 0.88, seed);
                        for (let q = 0; q < 5; q++) {
                            const qw = (q % 2 === 0) ? 0.12 : 0.08;
                            wallBox(x, y, dir, 0.0, qw, 0.50 + q * 0.48, 0.90 + q * 0.48, 0, 0.05, quoin, MAT_TRIM, 0, 0.92, seed + q);
                            wallBox(x, y, dir, 1.0 - qw, 1.0, 0.50 + q * 0.48, 0.90 + q * 0.48, 0, 0.05, quoin, MAT_TRIM, 0, 0.92, seed + q);
                        }
                        wallBox(x, y, dir, 0, 1, 1.56, 1.66, 0, 0.055, quoin, MAT_TRIM, 0, 0.92, seed);
                        wallBox(x, y, dir, -0.02, 1.02, H - 0.04, H + 0.16, 0.0, 0.24, slate, MAT_ROOF, 0, 0.96, seed);
                    } else if (style === 2) {
                        // Style 2: Dressed Ashlar Stone Guildhall / Manor
                        const ashlarCol = [0.52 + (seed - 0.5) * 0.05, 0.50 + (seed - 0.5) * 0.05, 0.47 + (seed - 0.5) * 0.04];
                        const trimCol = [0.38, 0.36, 0.34];
                        const roofCol = [0.20, 0.28, 0.24];
                        wallQuad(x, y, dir, 0, 1, 0, H, ashlarCol, 0, MAT_STONE, 0, 1.0, seed);
                        wallBox(x, y, dir, 0, 1, 0, 0.48, 0, 0.06, trimCol, MAT_TRIM, 0, 0.86, seed);
                        wallBox(x, y, dir, 0.0, 0.10, 0.46, H, 0, 0.065, trimCol, MAT_TRIM, 0, 0.92, seed);
                        wallBox(x, y, dir, 0.90, 1.0, 0.46, H, 0, 0.065, trimCol, MAT_TRIM, 0, 0.92, seed);
                        wallBox(x, y, dir, 0, 1, 1.50, 1.62, 0, 0.07, trimCol, MAT_TRIM, 0, 0.92, seed);
                        wallBox(x, y, dir, -0.02, 1.02, H - 0.06, H + 0.16, 0.0, 0.22, roofCol, MAT_ROOF, 0, 0.96, seed);
                    } else {
                        // Style 3: Timber-Plank Lower Story + Sage-Cream Upper Story Tavern
                        const plankCol = [0.30, 0.20, 0.12];
                        const sagePlaster = [0.58 + (seed - 0.5) * 0.05, 0.60 + (seed - 0.5) * 0.05, 0.49 + (seed - 0.5) * 0.04];
                        const roofCol = [0.42, 0.19, 0.12];
                        wallQuad(x, y, dir, 0, 1, 0, 1.52, plankCol, 0, MAT_WOOD, 0, 0.92, seed);
                        wallQuad(x, y, dir, 0, 1, 1.52, H, sagePlaster, 0, MAT_PLASTER, 0, 1.0, seed);
                        wallBox(x, y, dir, 0, 1, 0, 0.26, 0, 0.05, plinth, MAT_TRIM, 0, 0.86, seed);
                        wallBox(x, y, dir, 0, 1, 1.46, 1.58, 0, 0.08, timber, MAT_WOOD, 0, 0.95, seed);
                        wallBox(x, y, dir, 0.0, 0.08, 1.56, H, 0, 0.06, timber, MAT_WOOD, 0, 0.94, seed);
                        wallBox(x, y, dir, 0.92, 1.0, 1.56, H, 0, 0.06, timber, MAT_WOOD, 0, 0.94, seed);
                        wallBox(x, y, dir, -0.02, 1.02, H - 0.04, H + 0.16, 0.0, 0.25, roofCol, MAT_ROOF, 0, 0.96, seed);
                    }

                    // Shared kit cornice under the eaves (all styles)
                    wallBox(x, y, dir, -0.03, 1.03, H - 0.20, H - 0.07, 0, 0.17, [0.35, 0.29, 0.23], MAT_TRIM, 0, 0.90, seed);

                    // Upper-story mullioned window (never collides with lanterns or storefronts)
                    if (!hasFeature && hb(x * 3 + dir, y * 5) % 2 === 0) {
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
                        const shutCol = style === 2 ? [0.34, 0.32, 0.30]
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
            addQuad([-8, -0.02, -8], [-8, -0.02, gh + 8], [gw + 8, -0.02, gh + 8], [gw + 8, -0.02, -8],
                [0, 1, 0], 0.5, [0.14, 0.21, 0.09], MAT_DIRT, 0, 0.72, 0.4);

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
                            if (!blockCovered(nx, ny)) {
                                wallFace(x, y, d);
                            }
                        }
                    }
                    if (town && anyOpen) {
                        const isPerimeter = x === 0 || x === gw - 1 || y === 0 || y === gh - 1;
                        if (isPerimeter) {
                            // Stone rampart walkway parapet cap
                            addBox(x + 0.5, H + 0.06, y + 0.5, 1.02, 0.14, 1.02, [0.36, 0.33, 0.30], MAT_TRIM, 0, 0.94, seed);
                        } else {
                            // Roof color matched to each building block's architectural style
                            const style = hb(Math.floor(x / 3) * 7 + 3, Math.floor(y / 3) * 11 + 5) % 4;
                            const roofCol = style === 1 ? [0.22, 0.26, 0.34]
                                : style === 2 ? [0.20, 0.28, 0.24]
                                : style === 3 ? [0.42, 0.19, 0.12]
                                : [0.48 + (seed - 0.5) * 0.06, 0.18, 0.11];
                            addBox(x + 0.5, H + 0.22, y + 0.5, 1.08, 0.28, 1.08, roofCol, MAT_ROOF, 0, 0.98, seed);
                            addBox(x + 0.5, H + 0.50, y + 0.5, 0.72, 0.30, 0.72, [roofCol[0] * 0.92, roofCol[1] * 0.92, roofCol[2] * 0.92], MAT_ROOF, 0, 1.0, seed);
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
                                addLeafCloud(bx, 0.28 + s1 * 0.14, bz, 0.32 + s1 * 0.12, [0.12, 0.30, 0.09], s0, 3);
                            }
                        };

                        // Edge trees are the densest cost in a maze;
                        // plant on ~45% of open faces (hash-varied).
                        if (isOpen(x, y - 1) && (hb(x * 17 + 1, y * 23 + 5) % 100) < 45) placeForestEdge(x + 0.5, y, 0, -1, 1);
                        if (isOpen(x, y + 1) && (hb(x * 19 + 2, y * 29 + 6) % 100) < 45) placeForestEdge(x + 0.5, y + 1, 0, 1, 2);
                        if (isOpen(x - 1, y) && (hb(x * 23 + 3, y * 31 + 7) % 100) < 45) placeForestEdge(x, y + 0.5, -1, 0, 3);
                        if (isOpen(x + 1, y) && (hb(x * 29 + 4, y * 37 + 8) % 100) < 45) placeForestEdge(x + 1, y + 0.5, 1, 0, 4);
                    }
                } else {
                    if (!blockCovered(x, y)) {
                        // Floor
                        const floorMat = town ? MAT_COBBLE
                            : trail ? MAT_DIRT
                            : vault ? MAT_IRON
                            : MAT_FLAGSTONE;
                        const floorCol = town ? [0.42, 0.40, 0.37]
                            : trail ? [0.27, 0.20, 0.12]
                            : abyss ? [0.07, 0.10, 0.08]
                            : cistern ? [0.16, 0.28, 0.36]
                            : vault ? [0.20, 0.16, 0.16]
                            : [0.36, 0.33, 0.30];
                        // Stair cells have no floor slab: the flight drops into
                        // an open pit (see the '>' feature builder).
                        if (c !== '>') {
                            addQuad([x, 0, y], [x, 0, y + 1],
                                [x + 1, 0, y + 1], [x + 1, 0, y], [0, 1, 0],
                                0.5, floorCol, floorMat, 0, 1.0, seed);
                        }

                        if (!outdoor) {
                            // Biome-styled ceiling + vaulted overhead ribs
                            const ceilCol = abyss ? [0.04, 0.06, 0.05]
                                : cistern ? [0.14, 0.22, 0.28]
                                : vault ? [0.16, 0.12, 0.12]
                                : [0.24, 0.23, 0.24];
                            const ribCol = cistern ? [0.20, 0.30, 0.36]
                                : vault ? [0.32, 0.18, 0.16]
                                : [0.34, 0.32, 0.30];
                            addQuad([x, H, y], [x + 1, H, y],
                                [x + 1, H, y + 1], [x, H, y + 1],
                                [0, -1, 0], 0.5, ceilCol, vault ? MAT_IRON : MAT_STONE, 0, 0.80, seed);
                            if ((x + y) % 2 === 0) {
                                const alongX = isWall(x, y - 1) || isWall(x, y + 1);
                                if (alongX) {
                                    addBox(x + 0.5, H - 0.14, y + 0.5, 0.18, 0.24, 1.0,
                                        ribCol, MAT_TRIM, 0, 0.84, seed);
                                } else {
                                    addBox(x + 0.5, H - 0.14, y + 0.5, 1.0, 0.24, 0.18,
                                        ribCol, MAT_TRIM, 0, 0.84, seed);
                                }
                            }
                        }

                        // Dead-end recessed alcove door in dungeon
                        if (!outdoor && c !== '>' && c !== 'X' && openCount(x, y) === 1) {
                            const dd = wallDir(x, y);
                            faceQuad(x, y, dd, 0.32, 0.68, 0, 2.22, [0.05, 0.04, 0.035], 0.02, MAT_WOOD, 0, 0.45, seed);
                            faceBox(x, y, dd, 0.26, 0.33, 0, 2.30, 0, 0.08, [0.48, 0.43, 0.38], MAT_TRIM, 0, 0.9, seed);
                            faceBox(x, y, dd, 0.67, 0.74, 0, 2.30, 0, 0.08, [0.48, 0.43, 0.38], MAT_TRIM, 0, 0.9, seed);
                            faceBox(x, y, dd, 0.25, 0.75, 2.22, 2.36, 0, 0.09, [0.52, 0.47, 0.41], MAT_TRIM, 0, 0.95, seed);
                        }
                    }

                    feature(x, y, c);
                }
            }
        }

        // Wandering leaks: a shimmering column where the seal is
        // thin, drawn at the drift position the scene reports.
        // It is not in the map because it pays no mind to walls.
        if (Array.isArray(grid.leaks)) {
            for (const [lx, lz] of grid.leaks) {
                addBox(lx, 1.15, lz, 0.46, 2.3, 0.46, [0.48, 0.34, 0.92], MAT_PORTAL, 1.6, 1.0, seed);
                addQuad([lx - 0.4, 0.05, lz], [lx + 0.4, 0.05, lz],
                    [lx + 0.4, 2.3, lz], [lx - 0.4, 2.3, lz],
                    [0, 0, 1], 1.0, [0.55, 0.4, 1.0], MAT_PORTAL, 1.4, 1.0, seed);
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
                    if (!isOpen(x, y) || c === '>') continue;
                    const roll = hb(x * 7 + 1, y * 13 + 3) % 100;
                    const s = hb(x * 3 + 9, y * 5 + 4) / 255.0;
                    const cx = x + 0.22 + (hb(x + 31, y + 7) % 3) * 0.28;
                    const cz = y + 0.22 + (hb(x + 3, y + 41) % 3) * 0.28;
                    const col = rockCol(s);
                    if (roll < 16) {
                        // Stalactites hanging from the ceiling
                        const n = 1 + (hb(x + 5, y + 11) % 3);
                        for (let t = 0; t < n; t++) {
                            const ox = (hb(x + t * 3, y + 17) % 10 - 5) * 0.03;
                            const oz = (hb(x + 23, y + t * 5) % 10 - 5) * 0.03;
                            const len = 0.5 + (hb(x + t, y + 29) % 10) * 0.09;
                            addCylinder(cx + ox, H - len, H, cz + oz,
                                0.015, 0.07 + (t % 3) * 0.02, 6, col, MAT_STONE, s + t * 0.1);
                        }
                    } else if (roll < 30) {
                        // Stalagmite rising from the floor
                        const h = 0.4 + (hb(x + 13, y + 2) % 10) * 0.08;
                        addCylinder(cx, 0, h, cz, 0.10 + s * 0.05, 0.015, 6, col, MAT_STONE, s);
                    } else if (roll < 42) {
                        // Fallen rubble
                        addBoulder(cx, cz, 0.16 + s * 0.10, 0.10 + s * 0.06, 0.14, s);
                        addBoulder(cx + 0.18, cz - 0.12, 0.10, 0.07, 0.09, s + 0.3);
                    } else if (roll < 48) {
                        // Floor-to-ceiling rock pillar (two leaning spans)
                        const r = 0.13 + s * 0.05;
                        addCylinder(cx, 0, H * 0.55, cz, r, r * 0.82, 7, col, MAT_STONE, s);
                        addCylinder(cx + 0.04, H * 0.55, H, cz - 0.03, r * 0.82, r * 0.9, 7, col, MAT_STONE, s + 0.2);
                    }
                }
            }
        }

        // Scale grid X/Z by CELL (2.0 m per tile)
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
                const mesh = dungeonBlocks.getMesh(dungeonBiome, p.block.slug);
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

        // Place sculpted Blender 3D NPCs around Threshold town (human 1:1 meter scale)
        if (town) {
            pendingTownGrid = grid;
            const placeNpc = (name, gx, gz, yaw, scale = 0.96, phase = 0, walkTag = 0, walkCells = 0) => {
                const mesh = monsterCache[name];
                if (!mesh) return;
                // Clamp the patrol to the open cells around the lane, so an
                // NPC can never stroll through a wall at either end.
                if (walkTag === 10 || walkTag === 11) {
                    const alongX = walkTag === 10;
                    const lane = Math.floor(alongX ? gz : gx);
                    const pos = alongX ? gx : gz;
                    const isWallAt = (c) => {
                        const ch = alongX ? at(c, lane) : at(lane, c);
                        return ch === '#' || ch === '~' || ch === 'D' || ch === undefined;
                    };
                    let lo = Math.floor(pos), hi = Math.floor(pos);
                    while (!isWallAt(lo - 1) && lo > -64) lo--;
                    while (!isWallAt(hi + 1) && hi < 256) hi++;
                    const safe = Math.max(0.2, Math.min(pos - lo - 0.62, hi + 1 - pos - 0.62));
                    walkCells = Math.min(walkCells, safe);
                }
                const wx = gx * CELL;
                const wz = gz * CELL;
                const cy = Math.cos(yaw), sy = Math.sin(yaw);
                const base = vertices.length / VERTEX_FLOATS;
                const mv = mesh.verts;
                const uvCenter = walkTag === 11 ? wz : wx;
                // Blender clip playback (tag 20) when this NPC has clips.
                let clipIdx = -1;
                if (mesh.clips && animInstances.length < MAX_ANIM_INSTANCES) {
                    clipIdx = animInstances.length;
                    animInstances.push({
                        kind: "npc", name, mesh, wx, wz, yaw, scale, phase,
                        walkTag, walkAmp: walkCells * CELL,
                    });
                }
                for (let k = 0; k < mv.length; k += 16) {
                    if (mesh.skin) {
                        const so = (k / 16) * 8;
                        skin.push(mesh.skin[so], mesh.skin[so + 1], mesh.skin[so + 2], mesh.skin[so + 3],
                            mesh.skin[so + 4], mesh.skin[so + 5], mesh.skin[so + 6], mesh.skin[so + 7]);
                    } else {
                        skin.push(Math.floor(Math.round(mv[k + 14]) / 100), 0, 0, 0, 1, (mesh.wingPivotY || 0) * scale, 0, 0);
                    }
                    const lx = mv[k + 0] * scale;
                    const ly = mv[k + 1] * scale;
                    const lz = mv[k + 2] * scale;
                    const nx = mv[k + 3], ny = mv[k + 4], nz = mv[k + 5];
                    const rawTag = Math.round(mv[k + 14]);
                    const boneId = Math.floor(rawTag / 100);
                    const finalTag = clipIdx >= 0 ? boneId * 100 + 20
                        : boneId * 100 + (walkTag > 0 ? walkTag : (rawTag % 100));
                    vertices.push(
                        wx + lx * cy + lz * sy,
                        ly,
                        wz - lx * sy + lz * cy,
                        nx * cy + nz * sy, ny, -nx * sy + nz * cy,
                        uvCenter, clipIdx >= 0 ? clipIdx : phase,
                        mv[k + 8], mv[k + 9], mv[k + 10], mv[k + 11],
                        mv[k + 12], mv[k + 13],
                        finalTag,
                        walkTag > 0 ? walkCells * CELL : mv[k + 15]
                    );
                }
                const mi = mesh.indices;
                for (let k = 0; k < mi.length; k++) {
                    indices.push(base + mi[k]);
                }
            };

            if (gw >= 11 && gh >= 11) {
                // Stationary landmark NPCs (Gate Guards, Keeper, Shop Merchant, Inn Greeter)
                placeNpc("npc_guard", 6.18, 2.38, 0.0, 1.02, 0.4);
                placeNpc("npc_guard", 8.82, 2.38, 0.0, 1.02, 2.1);
                placeNpc("npc_keeper", 7.50, 6.25, 0.0, 1.00, 1.2);
                lanterns.push([7.50 * CELL + 0.3, 1.85, 6.25 * CELL + 0.15]);
                placeNpc("npc_merchant", 2.28, 4.35, 1.15, 0.96, 3.0);
                placeNpc("npc_townsfolk", 12.72, 6.55, -1.25, 0.94, 4.4);

                // Walking Townsfolk & Patrolling Watch strolling along Threshold's open avenues!
                // North Market Avenue (row 4, open x=1..13) — Guard patrolling East-West
                placeNpc("npc_guard", 7.50, 4.50, Math.PI * 0.5, 0.98, 0.6, 10, 2.6);
                // Central Plaza Avenue (row 7, open x=1..13) — Villager strolling East-West
                placeNpc("npc_townsfolk_b", 4.50, 7.50, Math.PI * 0.5, 0.94, 2.3, 10, 2.1);
                // South Avenue (row 10, open x=1..13) — Traveling Merchant strolling East-West
                placeNpc("npc_merchant", 7.50, 10.50, Math.PI * 0.5, 0.96, 4.1, 10, 2.8);
                // West Street (col 3, open z=4..10) — Villager strolling North-South
                placeNpc("npc_townsfolk_c", 3.50, 7.50, 0.0, 0.94, 1.5, 11, 2.2);
                // East Street (col 11, open z=4..10) — Villager strolling North-South
                placeNpc("npc_townsfolk_b", 11.50, 7.50, 0.0, 0.94, 3.7, 11, 2.2);

                // Wrought-iron mounting brackets & crossbars for the 6 NeDO banners (proud of all wall trim/windows)
                const ironRod = [0.22, 0.23, 0.26];
                const addSouthRod = (cx, y, wallZ, w) => {
                    // Horizontal crossbar 0.34m proud of wall face (clears all 0.24m window/eave trim)
                    addBox(cx, y, wallZ + 0.34, w * 1.12, 0.06, 0.07, ironRod, MAT_IRON, 0, 0.9, 0.2);
                    // Two wrought-iron wall brackets anchoring crossbar into the stone face
                    addBox(cx - w * 0.39, y, wallZ + 0.17, 0.06, 0.06, 0.36, ironRod, MAT_IRON, 0, 0.9, 0.2);
                    addBox(cx + w * 0.39, y, wallZ + 0.17, 0.06, 0.06, 0.36, ironRod, MAT_IRON, 0, 0.9, 0.2);
                };
                const addSideRod = (wallX, dirX, y, cz, w) => {
                    const rx = wallX + dirX * 0.34;
                    const bx = wallX + dirX * 0.17;
                    addBox(rx, y, cz, 0.06, 0.06, w * 1.12, ironRod, MAT_IRON, 0, 0.9, 0.2);
                    addBox(bx, y, cz - w * 0.39, 0.36, 0.06, 0.06, ironRod, MAT_IRON, 0, 0.9, 0.2);
                    addBox(bx, y, cz + w * 0.39, 0.36, 0.06, 0.06, ironRod, MAT_IRON, 0, 0.9, 0.2);
                };
                // Gatehouse flanking crimson-gold banners (x=6,y=1 & x=8,y=1 south face z=2.0*CELL)
                addSouthRod(6.50 * CELL, 3.05, 2.0 * CELL, 0.78);
                addSouthRod(8.50 * CELL, 3.05, 2.0 * CELL, 0.78);
                // Town Square south archway guild banners (x=5,y=9 & x=9,y=9 south face z=10.0*CELL)
                addSouthRod(5.50 * CELL, 3.00, 10.0 * CELL, 0.76);
                addSouthRod(9.50 * CELL, 3.00, 10.0 * CELL, 0.76);
                // West Supply Shop wall pennant (x=1.0*CELL facing +X) & East Inn wall pennant (x=14.0*CELL facing -X)
                addSideRod(1.0 * CELL, 1.0, 2.95, 5.50 * CELL, 0.70);
                addSideRod(14.0 * CELL, -1.0, 2.95, 5.50 * CELL, 0.70);
            } else {
                // Compact town fallback
                placeNpc("npc_keeper", gw * 0.5, 2.4, 0.0, 0.98, 1.0);
            }
        } else {
            pendingTownGrid = null;
        }
        return {
            vertices: new Float32Array(vertices),
            skin: new Float32Array(skin),
            indices: new Uint32Array(indices),
            torches,
            lanterns,
        };
    }

    // Standalone /webgpu-scene corridor demo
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

    return {
        vertices: new Float32Array(vertices),
        skin: new Float32Array(skin),
        indices: new Uint32Array(indices),
        torches: [[-1.8, 2.3, -4.0], [1.8, 2.3, -8.0]],
        lanterns: [],
    };
}

function setMesh(mesh) {
    const device = state.device;
    if (!device || !mesh) return;
    if (state.vertexBuffer) state.vertexBuffer.destroy();
    if (state.skinBuffer) state.skinBuffer.destroy();
    if (state.indexBuffer) state.indexBuffer.destroy();
    state.vertexBuffer = device.createBuffer({
        size: mesh.vertices.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        mappedAtCreation: true,
    });
    new Float32Array(state.vertexBuffer.getMappedRange()).set(mesh.vertices);
    state.vertexBuffer.unmap();
    const skinData = mesh.skin && mesh.skin.length === (mesh.vertices.length / 16) * 8
        ? mesh.skin : new Float32Array((mesh.vertices.length / 16) * 8);
    state.skinBuffer = device.createBuffer({
        size: skinData.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        mappedAtCreation: true,
    });
    new Float32Array(state.skinBuffer.getMappedRange()).set(skinData);
    state.skinBuffer.unmap();
    state.indexBuffer = device.createBuffer({
        size: mesh.indices.byteLength,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        mappedAtCreation: true,
    });
    new Uint32Array(state.indexBuffer.getMappedRange()).set(mesh.indices);
    state.indexBuffer.unmap();
    state.indexCount = mesh.indices.length;
    state.torches = mesh.torches || [];
    state.lanterns = mesh.lanterns || [];
}

// ---------------------------------------------------------------- gpu init

async function init() {
    if (!navigator.gpu) {
        fail("WebGPU is not available in this browser. Open the page on localhost in a WebGPU-capable Chrome/Brave.");
        return;
    }

    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
        fail("No WebGPU adapter. The page needs a real or software WebGPU adapter.");
        return;
    }

    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });

    state.device = device;
    state.context = context;
    state.format = format;

    device.addEventListener("uncapturederror", (event) => {
        console.error("WebGPU validation:", event.error.message);
    });
    window.__wgpu = state;

    device.lost.then((info) => {
        state.running = false;
        fail("WebGPU device lost: " + info.message);
    });

    state.shadowBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
        ],
    });
    state.sceneBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
        ],
    });
    state.postBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        ],
    });

    const shadowModule = device.createShaderModule({ code: SHADOW_WGSL });
    const skyModule = device.createShaderModule({ code: SKY_WGSL });
    const sceneModule = device.createShaderModule({ code: SCENE_WGSL });
    const particleModule = device.createShaderModule({ code: PARTICLE_WGSL });
    const postModule = device.createShaderModule({ code: POST_WGSL });

    state.texBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        ],
    });
    {
        const white = device.createTexture({
            size: [1, 1], format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]),
            { bytesPerRow: 4 }, [1, 1]);
        const samp = device.createSampler({ magFilter: "linear", minFilter: "linear" });
        state.creatureSampler = samp;
        state.texBindGroup = device.createBindGroup({
            layout: state.texBindGroupLayout,
            entries: [
                { binding: 0, resource: white.createView() },
                { binding: 1, resource: samp },
            ],
        });
        // Swap in the real baked atlas as soon as it arrives.
        (async () => {
            try {
                const url = new URL("./models/creature_atlas.png", import.meta.url);
                const resp = await fetch(url);
                if (!resp.ok) return;
                const bmp = await createImageBitmap(await resp.blob());
                const tex = device.createTexture({
                    size: [bmp.width, bmp.height], format: "rgba8unorm",
                    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST |
                        GPUTextureUsage.RENDER_ATTACHMENT,
                });
                device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex },
                    [bmp.width, bmp.height]);
                state.texBindGroup = device.createBindGroup({
                    layout: state.texBindGroupLayout,
                    entries: [
                        { binding: 0, resource: tex.createView() },
                        { binding: 1, resource: state.creatureSampler },
                    ],
                });
            } catch (e) {
                console.warn("creature atlas unavailable:", e);
            }
        })();
    }
    state.boneBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        ],
    });
    state.skinDummy = device.createBuffer({
        size: 32,
        usage: GPUBufferUsage.VERTEX,
    });
    state.boneBuffer = device.createBuffer({
        size: 448 * 16 * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    state.boneBindGroup = device.createBindGroup({
        layout: state.boneBindGroupLayout,
        entries: [{ binding: 0, resource: { buffer: state.boneBuffer } }],
    });

    const shadowLayout = device.createPipelineLayout({ bindGroupLayouts: [state.shadowBindGroupLayout] });
    const sceneLayout = device.createPipelineLayout({ bindGroupLayouts: [state.sceneBindGroupLayout, state.boneBindGroupLayout] });
    // Sky and particles use group 0 only.  Giving them the two-group
    // scene layout makes every frame fail validation (no bind group
    // set at group index 1) and the whole 3D view stays black.
    const flatLayout = device.createPipelineLayout({ bindGroupLayouts: [state.sceneBindGroupLayout] });

    state.shadowPipeline = device.createRenderPipeline({
        layout: shadowLayout,
        vertex: {
            module: shadowModule,
            entryPoint: "vs",
            buffers: [{
                arrayStride: VERTEX_FLOATS * 4,
                attributes: [
                    { shaderLocation: 0, offset: 0, format: "float32x3" },
                ],
            }],
        },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: {
            format: "depth32float",
            depthWriteEnabled: true,
            depthCompare: "less",
            depthBias: 2,
            depthBiasSlopeScale: 2.0,
        },
    });

    state.skyPipeline = device.createRenderPipeline({
        layout: flatLayout,
        vertex: { module: skyModule, entryPoint: "vs" },
        fragment: {
            module: skyModule,
            entryPoint: "fs",
            targets: [{ format: "rgba16float" }],
        },
        primitive: { topology: "triangle-list" },
        depthStencil: {
            format: "depth24plus",
            depthWriteEnabled: false,
            depthCompare: "always",
        },
    });

    state.scenePipeline = device.createRenderPipeline({
        layout: sceneLayout,
        vertex: {
            module: sceneModule,
            entryPoint: "vs",
            buffers: [{
                arrayStride: VERTEX_FLOATS * 4,
                attributes: [
                    { shaderLocation: 0, offset: 0, format: "float32x3" },
                    { shaderLocation: 1, offset: 12, format: "float32x3" },
                    { shaderLocation: 2, offset: 24, format: "float32x2" },
                    { shaderLocation: 3, offset: 32, format: "float32x4" },
                    { shaderLocation: 4, offset: 48, format: "float32x4" },
                ],
            }, {
                arrayStride: 32,
                attributes: [
                    { shaderLocation: 5, offset: 0, format: "float32x4" },
                    { shaderLocation: 6, offset: 16, format: "float32x4" },
                ],
            }],
        },
        fragment: {
            module: sceneModule,
            entryPoint: "fs",
            targets: [{ format: "rgba16float" }],
        },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: {
            format: "depth24plus",
            depthWriteEnabled: true,
            depthCompare: "less",
        },
    });

    state.particlePipeline = device.createRenderPipeline({
        layout: flatLayout,
        vertex: { module: particleModule, entryPoint: "vs" },
        fragment: {
            module: particleModule,
            entryPoint: "fs",
            targets: [{
                format: "rgba16float",
                blend: {
                    color: { srcFactor: "src-alpha", dstFactor: "one", operation: "add" },
                    alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
                },
            }],
        },
        primitive: { topology: "triangle-list" },
        depthStencil: {
            format: "depth24plus",
            depthWriteEnabled: false,
            depthCompare: "less",
        },
    });

    state.postPipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [state.postBindGroupLayout] }),
        vertex: { module: postModule, entryPoint: "vs" },
        fragment: {
            module: postModule,
            entryPoint: "fs",
            targets: [{ format }],
        },
        primitive: { topology: "triangle-list" },
    });

    state.uniformBuffer = device.createBuffer({
        size: 480,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    state.shadowTexture = device.createTexture({
        size: [2048, 2048],
        format: "depth32float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    state.shadowView = state.shadowTexture.createView();
    state.shadowSampler = device.createSampler({
        compare: "less",
        magFilter: "linear",
        minFilter: "linear",
    });

    state.sampler = device.createSampler({
        magFilter: "linear",
        minFilter: "linear",
        addressModeU: "clamp-to-edge",
        addressModeV: "clamp-to-edge",
    });

    state.shadowBindGroup = device.createBindGroup({
        layout: state.shadowBindGroupLayout,
        entries: [
            { binding: 0, resource: { buffer: state.uniformBuffer } },
        ],
    });
    state.sceneBindGroup = device.createBindGroup({
        layout: state.sceneBindGroupLayout,
        entries: [
            { binding: 0, resource: { buffer: state.uniformBuffer } },
            { binding: 1, resource: state.shadowView },
            { binding: 2, resource: state.shadowSampler },
        ],
    });

    state.waitForScene = !!canvas.closest(".vault-3d");
    state.nedo = new NedoClothSystem(device);
    state.bellNotes = new BellNoteSystem(device, state.sceneBindGroupLayout);
    state.fxBursts = new FxBurstSystem(device, state.sceneBindGroupLayout);
    state.battleOverlay = createBattleOverlay(canvas);
    preloadMonsters();
    if (!state.waitForScene) {
        setMesh(meshBuilder());
    }

    configureInput();
    resize();
    new ResizeObserver(resize).observe(canvas);
    state.lastFrame = performance.now();
    state.lastFpsTime = performance.now();
    requestAnimationFrame(frame);
    if (statsEl) statsEl.textContent = "running";
    const queued = pendingScene;
    pendingScene = null;
    if (queued) window.webgpuScene.setScene(queued);
}

// ---------------------------------------------------------------- targets

function recreateTargets() {
    const device = state.device;
    if (!device || state.width === 0 || state.height === 0) return;

    if (state.sceneTexture) state.sceneTexture.destroy();
    if (state.depthTexture) state.depthTexture.destroy();

    state.sceneTexture = device.createTexture({
        size: [state.width, state.height],
        format: "rgba16float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    state.sceneView = state.sceneTexture.createView();

    state.depthTexture = device.createTexture({
        size: [state.width, state.height],
        format: "depth24plus",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    state.depthView = state.depthTexture.createView();

    state.postBindGroup = device.createBindGroup({
        layout: state.postBindGroupLayout,
        entries: [
            { binding: 0, resource: state.sceneView },
            { binding: 1, resource: state.sampler },
        ],
    });
}

function resize() {
    if (!state.device || !canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (w === state.width && h === state.height) return;
    state.width = w;
    state.height = h;
    state.aspect = w / h;
    canvas.width = w;
    canvas.height = h;
    if (state.battleBaseCam && state.targetCamera &&
        state.kind && state.kind.startsWith("battle")) {
        state.targetCamera = frameBattleCamera({...state.battleBaseCam});
    }
    if (state.battleOverlay) state.battleOverlay.resize();
    recreateTargets();
}

// ---------------------------------------------------------------- camera

function configureInput() {
    window.addEventListener("keydown", (e) => {
        if (state.locked) return;
        if (state.driven) takeControl();
        if (["w", "a", "s", "d", "W", "A", "S", "D", "Shift", "r", "R",
             "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
        }
        if (e.key === "r" || e.key === "R") {
            state.camera = { x: 0, y: 1.6, z: 1.5, yaw: 0, pitch: -0.02 };
            return;
        }
        state.keys.add(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    });

    window.addEventListener("keyup", (e) => {
        state.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    });

    canvas.addEventListener("pointerdown", (e) => {
        if (state.locked) return;
        if (state.driven) takeControl();
        state.dragging = true;
        state.lastX = e.clientX;
        state.lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener("pointermove", (e) => {
        const rawX = e.clientX - state.lastX;
        const rawY = e.clientY - state.lastY;
        state.lastX = e.clientX;
        state.lastY = e.clientY;
        if (state.driven || !state.dragging) return;

        const dx = Math.max(-90, Math.min(90, rawX));
        const dy = Math.max(-90, Math.min(90, rawY));
        state.camera.yaw += dx * 0.0026;
        state.camera.pitch = Math.max(-1.2, Math.min(1.2, state.camera.pitch - dy * 0.0026));
    });

    const stop = (e) => {
        state.dragging = false;
        if (e && e.pointerId !== undefined && canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("pointerleave", stop);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
}

function takeControl() {
    if (!state.driven || state.locked) return;
    state.manual = true;
    state.driven = false;
    state.sceneQueue.length = 0;
    state.targetCamera = null;
    if (driverEl) driverEl.textContent = "mouse look active";
}

function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

// Reactive battle framing: pull the camera back and up, tilted
// down over the party's backs, until both lines fit the current
// viewport aspect.  A fixed camera clipped the outer party
// members on anything narrower than a very wide screen, and
// hid the monsters behind the party entirely.
function frameBattleCamera(cam) {
    const aspect = Math.max(0.5, state.aspect || 1.4);
    const tanHalf = Math.tan(Math.PI / 6);
    const pn = Math.max(1, Math.min(5, (state.party || []).length || 1));
    const pspacing = pn <= 1 ? 0 : pn === 2 ? 1.5 : 1.25;
    const partyHalf = (pn - 1) * pspacing * 0.5 + 0.55;
    const enemyHalf = 4.1;
    const z = Math.max(cam.z,
        2.30 + partyHalf / (tanHalf * aspect),
        -2.67 + enemyHalf / (tanHalf * aspect));
    const lift = z - cam.z;
    return {
        ...cam, z,
        y: cam.y + lift * 0.42,
        pitch: Math.max(-0.62, cam.pitch - 0.26 - lift * 0.03),
    };
}

function updateCamera(dt) {
    if (state.driven) {
        let mapChanged = false;
        while (state.sceneQueue.length > 0) {
            const scene = state.sceneQueue.shift();
            const camera = scene.camera || scene.Camera;
            const light = scene.light || scene.Light;
            const room = scene.room !== undefined ? scene.room : scene.Room;
            const rows = scene.map || scene.Map;
            const kind = scene.kind || scene.Kind;
            const leaks = scene.leaks || scene.Leaks;
            if (Array.isArray(leaks)) state.leaks = leaks;
            const partyLine = scene.party || scene.Party;
            if (Array.isArray(partyLine)) state.party = partyLine;
            const drop = scene.drop || scene.Drop;
            if (Array.isArray(drop) && drop.length > 0) {
                state.dropRows = drop;
                state.dropKind = scene.dropKind || scene.DropKind || "";
            }
            const leakKey = Array.isArray(state.leaks)
                ? state.leaks.map((p) => p.join(",")).join("|") : "";
            if (kind === "title") {
                if (state.victoryTimer) { clearTimeout(state.victoryTimer); state.victoryTimer = null; }
                state.kind = "title";
                sfx.setTrack("title");
                continue;
            }
            if (typeof kind === "string" && (kind === "victory" || kind.startsWith("victory:"))) {
                if (state.victoryTimer) { clearTimeout(state.victoryTimer); state.victoryTimer = null; }
                sfx.setTrack("victory");
                if (kind === "victory" && state.lastVictoryTag !== "victory") {
                    state.lastVictoryTag = "victory";
                    sfx.levelUp();
                } else if (kind.startsWith("victory:stat:") && kind !== state.lastVictoryTag) {
                    state.lastVictoryTag = kind;
                    sfx.statUp();
                }
                continue;
            }
            state.lastVictoryTag = "";
            if (Array.isArray(rows) && rows.length > 0) {
                const rawKind = String(kind || "dungeon");
                const parts = rawKind.split(":");
                const baseKind = parts[0] || "dungeon";
                const fxName = parts[1] || "";
                const fxId = parts[2] || "";
                const fxEnemyMask = parseInt(parts[3] || "0", 10) || 0;
                const fxDmg = parseInt(parts[4] || "0", 10) || 0;
                const fxAbility = parts[5] || "";
                const key = baseKind + "|" + rows.join("|") +
                    "|" + (state.dropKind || "") + "|" + leakKey;
                if (fxId && !baseKind.startsWith("battle")) {
                    const sfxKey = fxName + ":" + fxId;
                    if (sfxKey !== state.lastSfxId) {
                        state.lastSfxId = sfxKey;
                        sfx.play(fxName);
                    }
                } else if (fxId && fxId !== state.lastFxId) {
                    state.lastFxId = fxId;
                    const fxMap = { hit: 1, magic: 2, psycho: 3, item: 4, guard: 5, windspirit: 7, bell: 8, chant: 8 };
                    const ftype = fxMap[fxName] || 0;
                    if (ftype > 0) {
                        // Compute targeted enemy world position + exact attacking enemy list
                        const erow = (rows[0] || "").trim();
                        const ens = [];
                        for (let i = 0; i < erow.length; i++) {
                            const ch = erow[i];
                            const lo = ch.toLowerCase();
                            if (MONSTER_MAP[lo]) ens.push({ targeted: ch !== lo });
                        }
                        const n = ens.length;
                        const spacing = n <= 1 ? 0 : n === 2 ? 2.1 : 1.75;
                        let tx = 0, tz = -1.15;
                        const attackers = [];
                        for (let i = 0; i < n; i++) {
                            const ex = (i - (n - 1) * 0.5) * spacing;
                            if (ens[i].targeted) {
                                tx = ex;
                                tz = -1.15 - Math.abs(i - (n - 1) * 0.5) * 0.32;
                            }
                            if ((fxEnemyMask & (1 << i)) !== 0) {
                                attackers.push(ex);
                            }
                        }
                        const shaderFxType = ftype === 7 ? 4 : (ftype === 8 ? 3 : ftype);
                        state.fx = { type: shaderFxType, startTime: state.time, tx, tz, attackers, move: fxAbility, name: fxName,
                            pslot: parts.length > 6 ? (parseInt(parts[6], 10) || 0) : -1 };
                        if (ftype === 8) sfx.play("shrine");
                        else sfx.fx(shaderFxType);
                        // Spawn pre-made effect models (Blender +
                        // Hunyuan) instead of the NeDO spell cloth:
                        // same shapes, no per-frame cloth sim.
                        if (state.fxBursts) {
                            state.fxBursts.spawn(ftype, tx, state.time, fxAbility);
                        }
                        if (ftype === 8 && state.bellNotes) {
                            state.bellNotes.spawnBurst(tx, tz, state.time);
                        }
                        if (state.battleOverlay) {
                            if (fxDmg > 0) state.battleOverlay.spawnDamage(fxDmg, tx, 1.65, tz, ftype);
                            else if (fxDmg < 0) state.battleOverlay.spawnHeal(-fxDmg);
                        }
                        if (ftype === 1) {
                            state.trauma = Math.min(1.0, state.trauma + 0.50);
                            state.hitStopUntil = state.time + 0.065;
                        } else if (ftype === 2 || ftype === 3 || ftype === 8) {
                            state.trauma = Math.min(1.0, state.trauma + 0.65);
                            state.hitStopUntil = state.time + 0.080;
                        } else if (ftype === 5) {
                            state.trauma = Math.min(1.0, state.trauma + 0.22);
                        }
                        // Fire hit SFX + camera shake ONLY for monsters that actually attacked, one at a time
                        for (let k = 0; k < attackers.length; k++) {
                            const delayMs = 450 + k * 500 + 210;
                            setTimeout(() => {
                                if (state.kind && state.kind.startsWith("battle")) {
                                    state.trauma = Math.min(1.0, state.trauma + 0.32);
                                    sfx.fx(1);
                                }
                            }, delayMs);
                        }
                    }
                }
                if (key !== state.mapKey) {
                    const prevKind = state.kind;
                    const wasBattle = prevKind && prevKind.startsWith("battle");
                    const chestCount = rows.reduce((acc, r) => acc + (String(r).match(/[CT]/g) || []).length, 0);
                    state.mapKey = key;
                    state.kind = baseKind;
                    const isBattle = state.kind.startsWith("battle");
                    if (!wasBattle && isBattle) {
                        if (state.victoryTimer) { clearTimeout(state.victoryTimer); state.victoryTimer = null; }
                        sfx.setTrack(baseKind);
                        sfx.battleStart();
                        state.trauma = Math.min(1.0, state.trauma + 0.30);
                    } else if (wasBattle && !isBattle) {
                        // Play the FF-style Victory Fanfare after battle, then return to biome music!
                        if (state.victoryTimer) clearTimeout(state.victoryTimer);
                        sfx.setTrack("victory");
                        sfx.victory();
                        const resumeKind = baseKind;
                        state.victoryTimer = setTimeout(() => {
                            state.victoryTimer = null;
                            // Resume to wherever the player is NOW:
                            // checking against resumeKind failed
                            // when they crossed a gate or stair
                            // inside the fanfare window, and the
                            // victory track then played forever.
                            if (!String(state.kind || "").startsWith("battle"))
                                sfx.setTrack(state.kind || resumeKind);
                        }, 3600);
                    } else {
                        // Leaving the victory screen for a new one
                        // ends the fanfare: cancel its resume timer
                        // and switch with the screen, not after it.
                        if (state.victoryTimer && baseKind !== prevKind) {
                            clearTimeout(state.victoryTimer);
                            state.victoryTimer = null;
                        }
                        if (!state.victoryTimer) sfx.setTrack(baseKind);
                        if (!isBattle && baseKind === prevKind && state.prevChestCount >= 0 && chestCount < state.prevChestCount) {
                            // A chest was just opened on this floor — chime + golden sparkle burst!
                            sfx.chest();
                            state.trauma = Math.min(1.0, state.trauma + 0.18);
                            const fwdX = Math.sin(state.camera.yaw);
                            const fwdZ = -Math.cos(state.camera.yaw);
                            state.fx = {
                                type: 4,
                                startTime: state.time,
                                tx: state.camera.x + fwdX * 1.4,
                                tz: state.camera.z + fwdZ * 1.4,
                            };
                        }
                    }
                    state.prevChestCount = isBattle ? -1 : chestCount;
                    state.worldScale = isBattle ? 1.0 : 2.8;
                    state.currentRows = rows;
                    state.leakKey = leakKey;
                    if (!isBattle) {
                        pendingBattleGrid = null;
                        if (state.battleOverlay) state.battleOverlay.clear();
                    }
                    setMesh(meshBuilder({
                        rows, kind: state.kind,
                        dropRows: state.dropRows,
                        dropKind: state.dropKind,
                        leaks: state.leaks
                    }));
                    if (state.nedo && (baseKind !== prevKind || !state.nedo.scene)) {
                        if (state.kind === "town") {
                            const C = 2.8;
                            state.nedo.setClothPieces([
                                // Flanking crimson-gold Threshold Gatehouse banners (0.34m proud of wall, 0.28m clearance plane)
                                { x: 6.50 * C, y: 3.05, z: 2.0 * C + 0.34, w: 0.78, h: 1.55, yaw: 0.0, color: [0.68, 0.16, 0.14], cols: 5, rows: 7, seed: 0.1, wall: [0, 1, 2.0 * C + 0.28] },
                                { x: 8.50 * C, y: 3.05, z: 2.0 * C + 0.34, w: 0.78, h: 1.55, yaw: 0.0, color: [0.68, 0.16, 0.14], cols: 5, rows: 7, seed: 0.2, wall: [0, 1, 2.0 * C + 0.28] },
                                // Town Square South Archway royal blue guild banners
                                { x: 5.50 * C, y: 3.00, z: 10.0 * C + 0.34, w: 0.76, h: 1.50, yaw: 0.0, color: [0.18, 0.34, 0.64], cols: 5, rows: 7, seed: 0.3, wall: [0, 1, 10.0 * C + 0.28] },
                                { x: 9.50 * C, y: 3.00, z: 10.0 * C + 0.34, w: 0.76, h: 1.50, yaw: 0.0, color: [0.18, 0.34, 0.64], cols: 5, rows: 7, seed: 0.4, wall: [0, 1, 10.0 * C + 0.28] },
                                // West Supply Shop & East Inn wall-mounted pennants
                                { x: 1.0 * C + 0.34, y: 2.95, z: 5.50 * C, w: 0.70, h: 1.40, yaw: Math.PI * 0.5, color: [0.74, 0.22, 0.14], cols: 5, rows: 7, seed: 0.5, wall: [1, 0, 1.0 * C + 0.28] },
                                { x: 14.0 * C - 0.34, y: 2.95, z: 5.50 * C, w: 0.70, h: 1.40, yaw: Math.PI * 0.5, color: [0.20, 0.52, 0.34], cols: 5, rows: 7, seed: 0.6, wall: [-1, 0, -(14.0 * C - 0.28)] },
                                // NeDO cloth capes on the standing town NPCs, pinned at
                                // shoulder height just behind each of them (positions
                                // match the placeNpc calls in the town mesh builder).
                                { x: 6.18 * C, y: 1.52, z: 2.38 * C - 0.26, w: 0.56, h: 1.02, yaw: 0.0, color: [0.58, 0.16, 0.14], cols: 5, rows: 7, seed: 0.11 },
                                { x: 8.82 * C, y: 1.52, z: 2.38 * C - 0.26, w: 0.56, h: 1.02, yaw: 0.0, color: [0.58, 0.16, 0.14], cols: 5, rows: 7, seed: 0.21 },
                                { x: 7.50 * C, y: 1.38, z: 6.25 * C - 0.26, w: 0.54, h: 0.96, yaw: 0.0, color: [0.24, 0.20, 0.44], cols: 5, rows: 7, seed: 0.31 },
                                { x: 2.28 * C - 0.24, y: 1.12, z: 4.35 * C - 0.11, w: 0.50, h: 0.76, yaw: 1.15, color: [0.50, 0.15, 0.20], cols: 5, rows: 7, seed: 0.41 },
                                { x: 12.72 * C + 0.25, y: 1.04, z: 6.55 * C - 0.08, w: 0.50, h: 0.80, yaw: -1.25, color: [0.24, 0.36, 0.28], cols: 5, rows: 7, seed: 0.51 },
                            ]);
                        } else if (isBattle) {
                            const colA = state.kind.startsWith("battle-cistern") ? [0.16, 0.42, 0.56]
                                : state.kind.startsWith("battle-vault") ? [0.64, 0.14, 0.10]
                                : [0.56, 0.16, 0.16];
                            const pieces = [
                                // Flanking arena war-banners + backdrop war-tapestry reacting to spell shockwaves!
                                { x: -3.75, y: 3.10, z: -3.60, w: 0.85, h: 1.95, yaw: 0.25, color: colA, cols: 5, rows: 7, seed: 0.7, wall: [0, 1, -4.70] },
                                { x: 3.75, y: 3.10, z: -3.60, w: 0.85, h: 1.95, yaw: -0.25, color: colA, cols: 5, rows: 7, seed: 0.8, wall: [0, 1, -4.70] },
                                { x: 0.0, y: 3.30, z: -4.85, w: 1.55, h: 2.15, yaw: 0.0, color: [0.72, 0.20, 0.14], cols: 6, rows: 8, seed: 0.9, wall: [0, 1, -4.92] },
                            ];
                            // Real NeDO cloth capes on the caped humanoids, pinned at
                            // shoulder height behind each monster (same placement
                            // math as the battle mesh), so spells and wind move them.
                            // Warden keeps its modeled cape; pilgrim and sentinel get live cloth.
                            const CAPES = { pilgrim: [0.30, 0.22, 0.52], sentinel: [0.46, 0.12, 0.16] };
                            const TARGET_H = { rat: 0.55, hound: 0.95, moth: 1.0, crow: 0.75, eel: 1.1, pilgrim: 1.75, sentinel: 1.95, warden: 2.45 };
                            const erowC = (rows[0] || "").trim();
                            const namesC = [];
                            for (let i = 0; i < erowC.length; i++) {
                                const lo = erowC[i].toLowerCase();
                                if (MONSTER_MAP[lo]) namesC.push(MONSTER_MAP[lo]);
                            }
                            const nC = namesC.length;
                            const spacingC = nC <= 1 ? 0 : nC === 2 ? 2.1 : 1.75;
                            const scaleC = nC <= 1 ? 1.12 : nC === 2 ? 0.96 : 0.84;
                            for (let i = 0; i < nC; i++) {
                                const capeCol = CAPES[namesC[i]];
                                if (!capeCol) continue;
                                const meshC = monsterCache[namesC[i]];
                                if (!meshC) continue;
                                const worldH = TARGET_H[namesC[i]] * scaleC;
                                const esC = worldH / meshC.height;
                                pieces.push({
                                    x: (i - (nC - 1) * 0.5) * spacingC,
                                    y: worldH * 0.74,
                                    z: -1.15 - Math.abs(i - (nC - 1) * 0.5) * 0.32 - 0.30 * esC,
                                    w: worldH * 0.34, h: worldH * 0.62, yaw: 0.0,
                                    color: capeCol, cols: 6, rows: 8, seed: 0.15 + i * 0.07,
                                });
                            }
                            state.nedo.setClothPieces(pieces);
                        } else {
                            state.nedo.setClothPieces([]);
                        }
                    }
                    const host = canvas && canvas.closest(".vault-3d");
                    // Only resize WebGPU render targets when entering/leaving battle
                    // (not on every battle button/target click, which caused audio/visual hitches!)
                    if (host && (wasBattle !== isBattle || !prevKind)) {
                        if (isBattle) {
                            host.style.left = "42.2%";
                            host.style.top = "8.7%";
                            host.style.width = "56.6%";
                            host.style.height = "75.0%";
                        } else {
                            host.style.left = "0";
                            host.style.top = "7%";
                            host.style.width = "66.6%";
                            host.style.height = "93%";
                        }
                        resize();
                    }
                    mapChanged = true;
                }
            }
            if (camera && camera.length >= 5) {
                const sc = state.worldScale || 1;
                let nextCam = {
                    x: camera[0] * sc,
                    y: camera[1],
                    z: camera[2] * sc,
                    yaw: camera[3],
                    pitch: camera[4],
                };
                const camKind = typeof kind === "string" ? kind : (state.kind || "");
                if (camKind.startsWith("battle")) {
                    state.battleBaseCam = { ...nextCam };
                    nextCam = frameBattleCamera(nextCam);
                } else if (camKind) {
                    state.battleBaseCam = null;
                }
                const jump = state.targetCamera
                    ? Math.hypot(nextCam.x - state.camera.x, nextCam.z - state.camera.z)
                    : 999;
                const yawDelta = state.targetCamera ? Math.abs(wrapAngle(nextCam.yaw - state.targetCamera.yaw)) : 0;
                if (!mapChanged && !state.kind.startsWith("battle")) {
                    if (jump > 0.35 && jump <= 4.2) {
                        sfx.step(state.kind);
                        state.stepBob = 1.0;
                    } else if (yawDelta > 0.25) {
                        sfx.turn();
                    }
                }
                state.targetCamera = nextCam;
                if (mapChanged || jump > 4.2) {
                    state.camera = { ...nextCam };
                }
            }
            if (light && light.length >= 7) state.sceneLight = light;
            if (typeof room === "number") state.room = room;
            // Leak drift on a camera-only scene: rebuild so the
            // shimmer columns move with the drift.
            if (state.device && state.currentRows &&
                leakKey !== (state.leakKey || "")) {
                state.leakKey = leakKey;
                setMesh(meshBuilder({
                    rows: state.currentRows, kind: state.kind,
                    dropRows: state.dropRows,
                    dropKind: state.dropKind,
                    leaks: state.leaks
                }));
            }
        }
        if (state.targetCamera) {
            const t = 1 - Math.exp(-15 * dt);
            const c = state.camera;
            const tc = state.targetCamera;
            c.x += (tc.x - c.x) * t;
            c.y += (tc.y - c.y) * t;
            c.z += (tc.z - c.z) * t;
            c.yaw += wrapAngle(tc.yaw - c.yaw) * t;
            c.pitch += (tc.pitch - c.pitch) * t;
        }
        return;
    }

    const c = state.camera;
    const forward = [Math.sin(c.yaw), 0, -Math.cos(c.yaw)];
    const right = [Math.cos(c.yaw), 0, Math.sin(c.yaw)];
    const speed = (state.keys.has("Shift") ? 4.2 : 2.2) * dt;

    let mx = 0, mz = 0;
    if (state.keys.has("w")) { mx += forward[0]; mz += forward[2]; }
    if (state.keys.has("s")) { mx -= forward[0]; mz -= forward[2]; }
    if (state.keys.has("d")) { mx += right[0]; mz += right[2]; }
    if (state.keys.has("a")) { mx -= right[0]; mz -= right[2]; }

    const len = Math.hypot(mx, mz);
    if (len > 0) {
        c.x += (mx / len) * speed;
        c.z += (mz / len) * speed;
    }

    if (state.keys.has("ArrowLeft")) c.yaw -= dt * 1.6;
    if (state.keys.has("ArrowRight")) c.yaw += dt * 1.6;
    if (state.keys.has("ArrowUp")) c.pitch = Math.min(1.2, c.pitch + dt * 1.2);
    if (state.keys.has("ArrowDown")) c.pitch = Math.max(-1.2, c.pitch - dt * 1.2);

    c.z = Math.max(-13.2, Math.min(1.55, c.z));
    if (c.z < -12.0) {
        c.x = Math.max(-0.68, Math.min(0.68, c.x));
    } else {
        c.x = Math.max(-1.65, Math.min(1.65, c.x));
    }
}

// ---------------------------------------------------------------- frame

// Per-frame Blender clip playback: sample each registered instance's clip
// and upload its 8 bone matrices for the tag-20 vertex path.
function updateBoneMats(time) {
    if (!state.boneBuffer) return;
    const data = new Float32Array(448 * 16);
    for (let i = 0; i < 448; i++) data[i * 16 + 0] = 1, data[i * 16 + 5] = 1, data[i * 16 + 10] = 1, data[i * 16 + 15] = 1;
    const fxAge = time - (state.fx ? state.fx.startTime : -10);
    let partySeen = -1;
    for (let idx = 0; idx < animInstances.length && idx < MAX_ANIM_INSTANCES; idx++) {
        const inst = animInstances[idx];
        const mesh = inst.mesh;
        if (!mesh || !mesh.clips) continue;
        let clipName = "idle", ct = time + (inst.phase || 0), loop = true;
        let patrol = null;
        if (inst.kind === "party") {
            partySeen++;
            // The acting member swings on the battle stage:
            // weapon clips by family, a cast raise for arts.
            if (state.fx && state.fx.pslot === partySeen && fxAge >= 0 && fxAge < 0.48 && mesh.clips.attack) {
                const fam = String(state.fx.move || "").toLowerCase();
                clipName = ({ maul: "smash", axe: "smash",
                    spear: "thrust", rapier: "thrust", knives: "thrust",
                    bow: "shoot", staff: "cast", wand: "cast",
                    orb: "cast", handbell: "cast", censer: "cast",
                    "chime-staff": "cast" })[fam] ||
                    (state.fx.type === 1 ? "attack" : "cast");
                if (!mesh.clips[clipName]) clipName = "attack";
                ct = (fxAge / 0.48) * mesh.clips[clipName].duration; loop = false;
            }
        }
        if (inst.kind === "battle") {
            if (state.fx && state.fx.type > 0 && fxAge >= 0) {
                if (fxAge < 0.42 && Math.abs(inst.mx - state.fx.tx) < 0.01 && mesh.clips.hit) {
                    clipName = "hit"; ct = (fxAge / 0.42) * mesh.clips.hit.duration; loop = false;
                } else if (state.fx.attackers && state.fx.attackers.length > 0) {
                    const rel = fxAge - 0.45;
                    const slot = Math.floor(rel / 0.50), slotAge = rel - slot * 0.50;
                    if (rel >= 0 && slot < state.fx.attackers.length && slotAge < 0.48 &&
                        Math.abs(inst.mx - state.fx.attackers[slot]) < 0.01 && mesh.clips.attack) {
                        // The swing matches the weapon family:
                        // blades slash, spears thrust, mauls
                        // smash, bows shoot, staves cast.
                        const fam = String(state.fx.move || "").toLowerCase();
                        clipName = ({ maul: "smash", axe: "smash",
                            spear: "thrust", rapier: "thrust", knives: "thrust",
                            bow: "shoot", staff: "cast", wand: "cast",
                            orb: "cast", handbell: "cast", censer: "cast",
                            "chime-staff": "cast" })[fam] || "attack";
                        if (!mesh.clips[clipName]) clipName = "attack";
                        ct = (slotAge / 0.48) * mesh.clips[clipName].duration; loop = false;
                    }
                }
            }
        } else if (inst.kind === "npc" && inst.walkTag > 0 && mesh.clips.walk) {
            clipName = "walk";
            // Replicate the patrol translation the old shader walk used, and
            // advance the walk cycle by distance travelled so feet do not
            // slide: cycle phase = distance / stride length, settling to
            // rest as the patrol slows at each end.
            const walkArg = time * 0.42 + inst.phase;
            const disp = Math.sin(walkArg) * inst.walkAmp;
            const facing = Math.cos(walkArg) >= 0 ? 1 : -1;
            const bob = 0; // the clip's own pelvis dip does this now
            patrol = { disp, facing, bob };
            const dt = Math.min(0.1, Math.max(0, time - (updateBoneMats._last ?? time)));
            const speed = Math.abs(Math.cos(walkArg)) * inst.walkAmp * 0.42;
            inst._acc = (inst._acc || 0) + dt * speed / (0.42 * (mesh.height || 1) * (inst.scale || 1));
            ct = inst._acc * mesh.clips.walk.duration;
            patrol.blend = Math.min(1, speed / 0.5);
        }
        const bones = sampleClipBones(mesh, clipName, ct, loop);
        if (!bones) continue;
        if (patrol && patrol.blend !== undefined && patrol.blend < 1) {
            const f = patrol.blend;
            for (const bn of bones) {
                // Ease the pose toward rest as patrol speed fades at lane ends.
                let w = bn.q[0], x = bn.q[1], y = bn.q[2], z = bn.q[3];
                w = 1 + (w - 1) * f; x *= f; y *= f; z *= f;
                const il = 1 / Math.hypot(w, x, y, z);
                bn.q = [w * il, x * il, y * il, z * il];
                bn.t = [bn.t[0] * f, bn.t[1] * f, bn.t[2] * f];
            }
        }
        let yaw, C, s;
        if (inst.kind === "battle") {
            yaw = [1, 0, 0, 0, 1, 0, 0, 0, 1]; C = [inst.mx, inst.my || 0, inst.mz]; s = inst.es;
        } else {
            const cy = Math.cos(inst.yaw), sy = Math.sin(inst.yaw);
            yaw = [cy, 0, sy, 0, 1, 0, -sy, 0, cy]; C = [inst.wx, 0, inst.wz]; s = inst.scale;
        }
        const nbones = Math.min(14, bones.length);
        for (let b = 0; b < nbones; b++) {
            const off = (idx * 14 + b) * 16;
            writeBoneMatrix(data, off, yaw, C, s, bones[b]);
            if (patrol) {
                // Turn the whole NPC 180 degrees at patrol ends instead of
                // mirroring: a mirror matrix inverts normals and lighting.
                const P = new Float32Array(16);
                const dx = inst.walkTag === 11 ? 0 : patrol.disp;
                const dz = inst.walkTag === 11 ? patrol.disp : 0;
                if (patrol.facing >= 0) {
                    P.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, dx, patrol.bob, dz, 1]);
                } else {
                    // Rotate PI about Y through the NPC centre, then patrol-shift.
                    P.set([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0,
                        2 * inst.wx + dx, patrol.bob, 2 * inst.wz + dz, 1]);
                }
                const W = mat4Multiply(P, data.subarray(off, off + 16));
                data.set(W, off);
            }
        }
    }
    updateBoneMats._last = time;
    state.device.queue.writeBuffer(state.boneBuffer, 0, data);
}

function writeUniforms(time) {
    const c = state.camera;
    // Phase 1 (0.00..0.42s): Player combat VFX & struck monster recoil
    // Phase 2 (0.45s+): Sequential single-monster attack lunges (ONLY for monsters that acted!)
    const fxAge = time - (state.fx ? state.fx.startTime : -10);
    let fxActive = false;
    let fxProg = 0;
    let fxType = 0;
    let fxTx = state.fx ? state.fx.tx : 0;
    let fxTz = state.fx ? state.fx.tz : -1.15;
    if (state.fx && state.fx.type > 0 && fxAge >= 0) {
        if (fxAge < 0.42) {
            fxActive = true;
            fxType = state.fx.type;
            fxProg = fxAge / 0.42;
        } else if (state.fx.attackers && state.fx.attackers.length > 0) {
            const rel = fxAge - 0.45;
            if (rel >= 0) {
                const slot = Math.floor(rel / 0.50);
                const slotAge = rel - slot * 0.50;
                if (slot < state.fx.attackers.length && slotAge < 0.48) {
                    fxType = 6;
                    fxProg = slotAge / 0.48;
                    fxTx = state.fx.attackers[slot];
                    fxTz = -1.15;
                }
            }
        }
    }
    const shake = state.trauma * state.trauma;
    const shakeX = shake > 0.0005 ? Math.sin(time * 47.0) * 0.14 * shake : 0;
    const shakeY = shake > 0.0005 ? Math.sin(time * 61.0 + 1.3) * 0.11 * shake : 0;
    // Subtle walking head-bob arch when stepping between cells
    const bobY = state.stepBob > 0.001 ? Math.sin(state.stepBob * Math.PI) * 0.065 : 0;
    const eye = [c.x + shakeX, c.y + shakeY + bobY, c.z];
    const forward = vec3Normalize([
        Math.sin(c.yaw) * Math.cos(c.pitch),
        Math.sin(c.pitch),
        -Math.cos(c.yaw) * Math.cos(c.pitch),
    ]);
    const right = vec3Normalize(vec3Cross(forward, [0, 1, 0]));
    const up = vec3Cross(right, forward);
    const center = [eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]];
    const fovY = Math.PI / 3;
    const tanHalf = Math.tan(fovY * 0.5);
    const view = mat4LookAt(eye, center, [0, 1, 0]);
    const proj = mat4Perspective(fovY, state.aspect, 0.05, 90);
    const viewProj = mat4Multiply(proj, view);
    state.lastViewProj = viewProj;

    const isBattle = state.kind.startsWith("battle");
    const town = state.kind === "town";
    const trail = state.kind === "trail" || state.kind.startsWith("battle-trail");
    const cistern = state.kind === "cistern" || state.kind.startsWith("battle-cistern");
    const vault = state.kind === "vault" || state.kind.startsWith("battle-vault");
    const outdoor = town || trail;
    const sceneMode = town ? 1 : trail ? 2 : 0;

    const sunDir = town ? vec3Normalize([0.62, 0.58, 0.53])
        : trail ? vec3Normalize([0.48, 0.76, 0.44])
        : vec3Normalize([0.3, 0.9, 0.2]);

    // Directional sun orthographic shadow matrix centered near the camera
    const scenter = [c.x + forward[0] * 4.0, 1.5, c.z + forward[2] * 4.0];
    const seye = [
        scenter[0] + sunDir[0] * 18.0,
        scenter[1] + sunDir[1] * 18.0,
        scenter[2] + sunDir[2] * 18.0,
    ];
    const lightView = mat4LookAt(seye, scenter, [0, 1, 0]);
    const lightProj = mat4Ortho(-14, 14, -14, 14, 1.0, 44.0);
    const lightViewProj = mat4Multiply(lightProj, lightView);

    const data = new Float32Array(120);
    data.set(viewProj, 0);
    data.set(lightViewProj, 16);

    // camPos + animTime (freezes briefly during combat hit-stop while particles & flash keep playing)
    data[32] = eye[0]; data[33] = eye[1]; data[34] = eye[2]; data[35] = state.animTime;
    // camForward + aspect
    data[36] = forward[0]; data[37] = forward[1]; data[38] = forward[2]; data[39] = state.aspect;
    // camRight + tanHalfFov
    data[40] = right[0]; data[41] = right[1]; data[42] = right[2]; data[43] = tanHalf;
    // camUp + sceneMode
    data[44] = up[0]; data[45] = up[1]; data[46] = up[2]; data[47] = sceneMode;

    // Directional sun + sky/ground hemisphere + atmospheric fog
    if (town) {
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 1.60;
        data[52] = 1.0; data[53] = 0.86; data[54] = 0.68; // sunColor
        data[56] = 0.14; data[57] = 0.34; data[58] = 0.72; data[59] = 0.28; // skyTop + hemiStrength
        data[60] = 0.78; data[61] = 0.66; data[62] = 0.52; data[63] = 0.022; // skyHorizon + fogDensity
        data[64] = 0.56; data[65] = 0.54; data[66] = 0.50; data[67] = 0.12; // fogColor + heightFalloff
    } else if (trail) {
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 1.40;
        data[52] = 1.0; data[53] = 0.90; data[54] = 0.68;
        data[56] = 0.14; data[57] = 0.36; data[58] = 0.66; data[59] = 0.30;
        data[60] = 0.60; data[61] = 0.66; data[62] = 0.52; data[63] = 0.036;
        data[64] = 0.32; data[65] = 0.40; data[66] = 0.34; data[67] = 0.16;
    } else if (cistern) {
        // Flooded Cistern (Floor 2): cool blue-teal subterranean mist + cyan sconces
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 0.0;
        data[52] = 0.45; data[53] = 0.78; data[54] = 1.0;
        data[56] = 0.07; data[57] = 0.16; data[58] = 0.26; data[59] = 0.62;
        data[60] = 0.06; data[61] = 0.13; data[62] = 0.18; data[63] = 0.082;
        data[64] = 0.014; data[65] = 0.036; data[66] = 0.056; data[67] = 0.09;
    } else if (vault) {
        // Ash Vault (Floor 3): forged iron sanctum + crimson-ember haze
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 0.0;
        data[52] = 1.0; data[53] = 0.42; data[54] = 0.20;
        data[56] = 0.18; data[57] = 0.07; data[58] = 0.06; data[59] = 0.56;
        data[60] = 0.16; data[61] = 0.06; data[62] = 0.05; data[63] = 0.072;
        data[64] = 0.058; data[65] = 0.016; data[66] = 0.012; data[67] = 0.08;
    } else {
        // Upper Stair / Dungeon: cool slate ambient contrast against warm flickering torches
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 0.0;
        data[52] = 0.6; data[53] = 0.7; data[54] = 0.9;
        data[56] = 0.09; data[57] = 0.12; data[58] = 0.20; data[59] = 0.58;
        data[60] = 0.11; data[61] = 0.09; data[62] = 0.08; data[63] = 0.078;
        const warm = state.room % 2 === 1;
        data[64] = warm ? 0.040 : 0.018;
        data[65] = warm ? 0.022 : 0.022;
        data[66] = warm ? 0.016 : 0.034;
        data[67] = 0.08;
    }

    // Build up to 6 dynamic point lights
    const lights = [];
    if (outdoor) {
        // Nearest glowing town shop/gate lanterns (warm pools of light on cobblestones)
        const nearL = (state.lanterns || [])
            .map((l) => ({ l, d: Math.hypot(l[0] - c.x, l[2] - c.z) }))
            .filter((x) => x.d < 12)
            .sort((a, b) => a.d - b.d)
            .slice(0, 5);
        for (const item of nearL) {
            const l = item.l;
            const col = l.length >= 7 ? [l[3], l[4], l[5]] : [1.0, 0.65, 0.26];
            const inten = l.length >= 7 ? l[6] : 1.45;
            lights.push({ pos: [l[0], l[1], l[2]], range: 5.5, color: col, intensity: inten, flicker: true });
        }
    } else {
        // Dungeon: player's carried torch + nearest 4 wall torches + cool fill or portal
        if (state.sceneLight && state.sceneLight.length >= 7) {
            const l = state.sceneLight;
            const sc = state.worldScale || 1;
            const playerCol = isBattle ? [1.0, 0.78, 0.52]
                : cistern ? [0.62, 0.88, 1.0]
                : vault ? [1.0, 0.44, 0.18]
                : [1.0, 0.60, 0.24];
            lights.push({
                pos: [l[0] * sc, l[1] - 0.35, l[2] * sc],
                range: isBattle ? 10.0 : 6.5,
                color: playerCol,
                intensity: isBattle ? 2.4 : 1.05,
                flicker: true,
            });
        }
        const nearT = (state.torches || [])
            .map((t) => ({ t, d: Math.hypot(t[0] - c.x, t[2] - c.z) }))
            .filter((x) => x.d < 11)
            .sort((a, b) => a.d - b.d)
            .slice(0, 4);
        const torchCol = cistern ? [0.34, 0.82, 1.0]
            : vault ? [1.0, 0.34, 0.10]
            : [1.0, 0.52, 0.16];
        for (const item of nearT) {
            const t = item.t;
            lights.push({
                pos: [t[0], t[1], t[2]],
                range: 6.2,
                color: torchCol,
                intensity: 2.35,
                flicker: true,
            });
        }
        // Any arcane portal light nearby
        for (const l of (state.lanterns || [])) {
            if (lights.length >= 6) break;
            if (Math.hypot(l[0] - c.x, l[2] - c.z) < 12) {
                lights.push({
                    pos: [l[0], l[1], l[2]],
                    range: 7.0,
                    color: l.length >= 7 ? [l[3], l[4], l[5]] : [0.35, 0.62, 1.0],
                    intensity: l.length >= 7 ? l[6] : 3.0,
                    flicker: false,
                });
            }
        }
        // Standalone corridor blue recess glow if no driven scene
        if (!state.driven && lights.length < 6) {
            lights.push({
                pos: [0.0, 1.55, -13.0],
                range: 6.5,
                color: [0.35, 0.60, 1.0],
                intensity: 2.2,
                flicker: false,
            });
        }
    }

    // Pack combat VFX uniform (floats 68..71) and inject dynamic VFX burst light
    data[68] = fxType;
    data[69] = fxProg;
    data[70] = fxTx;
    data[71] = fxTz;

    if (fxActive) {
        const env = Math.sin(fxProg * Math.PI);
        const fxCol = fxType === 1 ? [1.0, 0.88, 0.55]
            : fxType === 2 ? [1.0, 0.45, 0.14]
            : fxType === 3 ? [0.68, 0.32, 1.0]
            : fxType === 4 ? [0.32, 1.0, 0.58]
            : [0.45, 0.78, 1.0];
        const fxLight = {
            pos: [data[70], 1.5, fxType === 4 ? c.z - 1.2 : data[71] + 0.65],
            range: 9.0,
            color: fxCol,
            intensity: (fxType === 1 ? 6.5 * (1 - fxProg) : 7.5 * env),
            flicker: false,
        };
        if (lights.length < 6) lights.push(fxLight);
        else lights[5] = fxLight;
    }

    const activeCount = Math.min(lights.length, 6);
    data[55] = activeCount;

    for (let i = 0; i < 6; i++) {
        const base = 72 + i * 8;
        if (i < activeCount) {
            const l = lights[i];
            const phase = l.pos[0] * 1.7 + l.pos[2] * 2.3 + i * 1.9;
            const flick = l.flicker
                ? 0.90 + 0.10 * Math.sin(time * 8.3 + phase) * Math.sin(time * 3.7 + phase * 0.6)
                : 1.0;
            data[base + 0] = l.pos[0];
            data[base + 1] = l.pos[1];
            data[base + 2] = l.pos[2];
            data[base + 3] = l.range;
            data[base + 4] = l.color[0];
            data[base + 5] = l.color[1];
            data[base + 6] = l.color[2];
            data[base + 7] = l.intensity * flick;
        }
    }

    state.device.queue.writeBuffer(state.uniformBuffer, 0, data.buffer, data.byteOffset, data.byteLength);
}

function frame(now) {
    if (!state.running) return;
    requestAnimationFrame(frame);
    if (!state.device || !state.scenePipeline || !state.postBindGroup) return;

    const dt = Math.min((now - state.lastFrame) / 1000, 0.05);
    state.lastFrame = now;
    state.time += dt;
    if (state.time >= state.hitStopUntil) {
        state.animTime += dt;
    }
    if (state.trauma > 0) {
        state.trauma = Math.max(0, state.trauma - 1.85 * dt);
    }
    if (state.stepBob > 0) {
        state.stepBob = Math.max(0, state.stepBob - 4.8 * dt);
    }

    updateCamera(dt);

    if (state.waitForScene && (!state.driven || !state.vertexBuffer || state.indexCount === 0)) {
        const encoder = state.device.createCommandEncoder();
        const clearPass = encoder.beginRenderPass({
            colorAttachments: [{
                view: state.context.getCurrentTexture().createView(),
                clearValue: { r: 0.02, g: 0.02, b: 0.024, a: 1 },
                loadOp: "clear",
                storeOp: "store",
            }],
        });
        clearPass.end();
        state.device.queue.submit([encoder.finish()]);
    if (state.battleOverlay) state.battleOverlay.render(dt, state.lastViewProj);
        return;
    }

    writeUniforms(state.time);
    updateBoneMats(state.time);

    const encoder = state.device.createCommandEncoder();

    // NeDO (113K-param Neural Deformable Optimizer) WebGPU Compute Cloth Step
    // Ambient cloth steps at 30Hz everywhere (double dt on step
    // frames): banners and capes do not need 60Hz updates, and
    // it halves the cloth cost in battle too.
    if (state.nedo && state.nedo.scene) {
        state.nedoTick = (state.nedoTick || 0) + 1;
        const isTownBanners = state.kind === "town";
        if ((state.nedoTick & 1) === 0) {
            const fxAge = state.time - (state.fx ? state.fx.startTime : -10);
            const fxBlast = (state.fx && state.fx.type > 0 && fxAge >= 0 && fxAge < 0.42)
                ? 85.0 * Math.sin((fxAge / 0.42) * Math.PI)
                : 0.0;
            const gustSweep = 1.0 + 0.55 * Math.sin(state.time * 0.72);
            const wind = isTownBanners
                ? [9.2 * gustSweep, 0.85, 7.6 * gustSweep]
                : [5.4 * gustSweep, 0.55, -7.8 * gustSweep];
            const blast = [state.fx ? state.fx.tx : 0, 1.4, state.fx ? state.fx.tz : -1.2, fxBlast];
            state.nedo.step(encoder, dt * 2, state.time, wind, blast, isTownBanners ? 2 : 3);
        }
    }

    // 0. Directional shadow map pass (outdoor scenes cast real shadows)
    if (state.kind === "town" || state.kind === "trail" || state.kind.startsWith("battle-trail")) {
        const shadowPass = encoder.beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: {
                view: state.shadowView,
                depthClearValue: 1.0,
                depthLoadOp: "clear",
                depthStoreOp: "store",
            },
        });
        shadowPass.setPipeline(state.shadowPipeline);
        shadowPass.setBindGroup(0, state.shadowBindGroup);
        shadowPass.setVertexBuffer(0, state.vertexBuffer);
        shadowPass.setIndexBuffer(state.indexBuffer, "uint32");
        shadowPass.drawIndexed(state.indexCount);
        if (state.nedo && state.nedo.scene) {
            shadowPass.setVertexBuffer(0, state.nedo.scene.renderVertBuf);
            shadowPass.setIndexBuffer(state.nedo.scene.indexBuf, "uint32");
            shadowPass.drawIndexed(state.nedo.scene.indexCount);
        }
        shadowPass.end();
    }

    const scenePass = encoder.beginRenderPass({
        colorAttachments: [{
            view: state.sceneView,
            clearValue: { r: 0.02, g: 0.02, b: 0.03, a: 1.0 },
            loadOp: "clear",
            storeOp: "store",
        }],
        depthStencilAttachment: {
            view: state.depthView,
            depthClearValue: 1.0,
            depthLoadOp: "clear",
            depthStoreOp: "store",
        },
    });
    // 1. Procedural sky / atmospheric backdrop
    scenePass.setPipeline(state.skyPipeline);
    scenePass.setBindGroup(0, state.sceneBindGroup);
    scenePass.draw(3);

    // 2. Procedural multi-material PBR world geometry
    scenePass.setPipeline(state.scenePipeline);
    scenePass.setBindGroup(0, state.sceneBindGroup);
    scenePass.setBindGroup(1, state.boneBindGroup);
    scenePass.setVertexBuffer(0, state.vertexBuffer);
    scenePass.setVertexBuffer(1, state.skinBuffer);
    scenePass.setIndexBuffer(state.indexBuffer, "uint32");
    scenePass.drawIndexed(state.indexCount);
    scenePass.setVertexBuffer(1, state.skinDummy);
    if (state.nedo && state.nedo.scene) {
        scenePass.setVertexBuffer(0, state.nedo.scene.renderVertBuf);
        scenePass.setIndexBuffer(state.nedo.scene.indexBuf, "uint32");
        scenePass.drawIndexed(state.nedo.scene.indexCount);
    }
    if (state.bellNotes) {
        state.bellNotes.draw(scenePass, state.sceneBindGroup, state.time);
    }
    if (state.fxBursts) {
        state.fxBursts.draw(scenePass, state.sceneBindGroup, state.time);
    }

    // 3. Atmospheric particles + Phantasy Star combat VFX (96 ambient + 128 combat VFX)
    scenePass.setPipeline(state.particlePipeline);
    scenePass.setBindGroup(0, state.sceneBindGroup);
    scenePass.draw(224 * 6);
    scenePass.end();

    // 3. Soft HDR bloom + ACES filmic tone map + vignette
    const postPass = encoder.beginRenderPass({
        colorAttachments: [{
            view: state.context.getCurrentTexture().createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: "clear",
            storeOp: "store",
        }],
    });
    postPass.setPipeline(state.postPipeline);
    postPass.setBindGroup(0, state.postBindGroup);
    postPass.draw(3);
    postPass.end();

    state.device.queue.submit([encoder.finish()]);
    if (state.battleOverlay) state.battleOverlay.render(dt, state.lastViewProj);

    state.frames++;
    const elapsed = now - state.lastFpsTime;
    if (elapsed >= 500) {
        state.fps = Math.round((state.frames * 1000) / elapsed);
        state.frames = 0;
        state.lastFpsTime = now;
        if (statsEl) {
            statsEl.textContent =
                `${state.width}×${state.height} · ${state.fps} fps · ` +
                `${state.indexCount / 3} tris` +
                (state.driven ? " · VM scene" : "");
        }
    }
}

let bootAttempts = 0;

function boot() {
    if (state.device) return;
    canvas = document.getElementById("gpu");
    statsEl = document.getElementById("stats");
    messageEl = document.getElementById("message");
    driverEl = document.getElementById("driver");
    if (!canvas) {
        if (++bootAttempts > 600) {
            console.error("WebGPU: #gpu canvas never appeared");
            return;
        }
        setTimeout(boot, 50);
        return;
    }
    init().catch((e) => fail("WebGPU init failed: " + (e && e.message ? e.message : e)));
}

if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
else
    boot();
