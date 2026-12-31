import { NedoClothSystem } from "./nedo-cloth.js?v=13";
import { wear } from "./capes.js?v=4";
import { planMoodLayers } from "./nes-bgm.js?v=17";
import { FxBurstSystem, BellNoteSystem } from "./spell-vfx.js?v=15";
import { moveClip, staysBack, reachOf, helps, colourOf, flightOf, doneWith } from "./moves.js?v=3";
import { createBattleOverlay, talkMarks, weigh, punch, calm } from "./battle-overlay.js?v=4";
import { DungeonBlockCache, biomeFromKind } from "./dungeon-blocks.js?v=2";
import { createRetroSfx } from "./retro-sfx.js?v=16";
import { SHADOW_WGSL, PARTICLE_WGSL, SKY_WGSL, SCENE_WGSL, POST_WGSL } from "./shaders.js?v=20";
import { mat4Multiply, mat4Perspective, mat4Ortho, vec3Normalize, vec3Cross, mat4LookAt } from "./gpu-math.js?v=1";
import {
    MONSTER_MAP, MODEL_REV, MAX_ANIM_INSTANCES, FOE_LAYERS, FOE_TEXTURE,
    createModelCache, sampleClipBones, blendBones, turnBone, writeBoneMatrix,
    PARTY_Z, STAGE_WIDTH, stageSpot, stageScale, stageShade, stageStep,
} from "./models.js?v=16";
import { PROFILES, PROFILE_ORDER, detectProfile, saveProfile, createGovernor, nextLower } from "./profiles.js?v=2";
import { VERTEX_FLOATS, GRID_CELL } from "./mesh-writer.js?v=5";
import { meshBuilder, walkersKey, partySpot, bossIn, strikeSpots, foeMarks, clearFallen, carryWalks, townWalkers, lineUp, struckAt, fallAt } from "./scene-mesh.js?v=37";
import { mechBones, trackMechanisms, climbCamera, ladderEnds, stepAside, stroll, strayGoal, strayClip, STOREY, levelMaps, ladderSide, leakBones } from "./mechanisms.js?v=8";
import { handOf, carry, away, throwing } from "./weapons.js?v=4";
import { trackOmens, stepOmens, omenBones } from "./omens.js?v=5";
import { roomOf, createRooms, flicker } from "./rooms.js?v=3";
import { BURDEN_AIR, BURDEN_SLUGS, DIMMEST, dimAtLeast } from "./burdens.js?v=4";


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
    // Each mechanism's last shown state, by key, so one opened between two
    // meshes animates open (mechanisms.js trackMechanisms).
    mechSeen: new Map(),
    // What each omen on a floor has done (omens.js), by key, and this
    // frame's torch and lantern brightness from them.
    levels: [],
    omenSeen: new Map(),
    omenLight: null,
    // The burden sealed on the floor in view (burdens.js), "" for none.
    burden: "",
    // A ladder climb under way (mechanisms.js climbCamera), and the fade to
    // black it puts over the view.
    climb: null,
    fade: 0,
    fx: { type: 0, startTime: -10, tx: 0, tz: -1.15 },
    lastFxId: null,
    trauma: 0,
    hitStopUntil: 0,
    // The last blow's push of the view: when, how far, and toward what x and z.
    punch: { at: -10, force: 0, x: 0, z: -1.15 },
    // The going rate of the party's blows in this fight (battle-overlay.js weigh).
    blows: {},
    hits: [],
    animTime: 0,
    stepBob: 0,
    prevChestCount: -1,
    shop: "",
};

// The rendering profile (profiles.js), and whether the player chose it.
let { name: profileName, chosen: profileChosen } = detectProfile();
let profile = PROFILES[profileName];
const governor = createGovernor();

// Draw by another profile from the next frame on.
function setProfile(name) {
    if (!PROFILES[name] || name === profileName) return;
    profileName = name;
    profile = PROFILES[name];
    governor.reset();
    if (!state.device) return;
    makeShadowMap();
    bindScene();
    state.width = 0; // resize() skips a size it has
    resize();
    rebuildForModels();
}

const sfx = createRetroSfx({ screenKind: () => state.shop ? "shop" : state.kind });

// The painted rooms, and the one the party is in ("" for none).  The floor
// outside is kept as it was, to come back to.
const rooms = createRooms();

function placeView(battle) {
    const host = canvas && canvas.closest(".vault-3d");
    if (!host) return;
    state.placedForBattle = !!battle;
    host.style.left = battle ? "42.2%" : "0";
    host.style.top = battle ? "8.7%" : "7%";
    host.style.width = battle ? "56.6%" : state.shop ? "100%" : "var(--view-w)";
    host.style.height = battle ? "75.0%" : "93%";
    resize();
}

function enterRoom(room, kind) {
    // the game: shop-ROOM:sound:which sound:the shop's mood
    const [, fxName, fxId, air = ""] = String(kind).split(":");
    const sfxKey = fxName + ":" + fxId;
    if (fxId && sfxKey !== state.lastSfxId) {
        state.lastSfxId = sfxKey;
        sfx.play(fxName);
    }
    if (state.shop === room) return;
    state.shop = room;
    if (state.battleOverlay) state.battleOverlay.clear();
    placeView(false);
    sfx.setTrack("shop-" + room + ":" + air);
    // The keeper's own band: all of it, however few the party are.
    sfx.setMood({ screen: "shop" });
}

// A room is one picture through the last pass alone, its lamps flickering.
function renderRoom() {
    const { device } = state;
    const painted = rooms.view(device, state.shop, state.renderWidth, state.renderHeight, state.time);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
        colorAttachments: [{
            view: state.context.getCurrentTexture().createView(),
            clearValue: { r: 0.02, g: 0.02, b: 0.024, a: 1 },
            loadOp: "clear",
            storeOp: "store",
        }],
    });
    if (painted) {
        device.queue.writeBuffer(state.postUniform, 0,
            new Float32Array([state.pixelScale, 0, 1, 0.09 * flicker(state.time)]));
        if (state.paintedTexture !== painted) {
            state.paintedTexture = painted;
            state.paintedBindGroup = device.createBindGroup({
                layout: state.postBindGroupLayout,
                entries: [
                    { binding: 0, resource: painted.createView() },
                    { binding: 1, resource: state.pointSampler },
                    { binding: 2, resource: { buffer: state.postUniform } },
                ],
            });
        }
        pass.setPipeline(state.postPipeline);
        pass.setBindGroup(0, state.paintedBindGroup);
        pass.draw(3);
    }
    pass.end();
    device.queue.submit([encoder.finish()]);
}

function leaveRoom() {
    state.shop = "";
    rooms.leave();
    placeView(false);
}

let initialScene = window.webgpuScene && window.webgpuScene.pending;
if (initialScene) pendingScene = initialScene;

// Resolved at the game's first picture, so the models, some forty times the
// size of the game's own files, do not hold it up on a phone: neither its
// connection nor, as they are unpacked, its one busy thread.
let gameLoaded;
const gameReady = new Promise((resolve) => { gameLoaded = resolve; });
window.addEventListener("draw9first", () => gameLoaded(), { once: true });

window.webgpuScene = {
    ready: () => !!state.device,
    hasScene: () => state.driven,
    setScene: (scene) => {
        if (!scene) return;
        // once it has begun, a scene waits its turn, though the device be lost
        if (!state.begun) { pendingScene = scene; return; }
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
    profile: () => profileName,
    // The player's next choice of profile; the last goes round to the first.
    nextProfile: () => {
        const name = PROFILE_ORDER[(PROFILE_ORDER.indexOf(profileName) + 1) % PROFILE_ORDER.length];
        profileChosen = true;
        saveProfile(name);
        setProfile(name);
        return name;
    },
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

// Instances animated by Blender clips (tag 20), from the last scene mesh.
let animInstances = [];

let pendingBattleGrid = null;
let pendingTownGrid = null;
let pendingDungeonGrid = null;
const dungeonBlocks = new DungeonBlockCache((biome) => {
    if (!state.device) return;
    try {
        if (pendingBattleGrid && biomeFromKind(state.kind) === biome && state.kind.startsWith("battle")) {
            setMesh(buildMesh(pendingBattleGrid));
        } else if (pendingDungeonGrid && biomeFromKind(state.kind) === biome && !state.kind.startsWith("battle")) {
            setMesh(buildMesh(pendingDungeonGrid));
        }
    } catch (buildErr) {
        console.error("vaultfall: block rebuild failed", buildErr);
        state.mapKey = "";
    }
});

// The scene in view built again: for models that have come in, by name, or for
// any reason when no names are given.
const OF_TOWN = /^(npc_|gear_npc_|prop_|town_kit)/, OF_PEOPLE = /^(npc_|gear_|party_|noun_)/;
function rebuildForModels(names = null) {
    if (!state.device) return;
    const some = (kind) => !names || names.some((n) => kind.test(n));
    if (pendingBattleGrid && state.kind.startsWith("battle")) {
        setMesh(buildMesh(pendingBattleGrid));
    } else if (pendingTownGrid && state.kind === "town" && some(OF_TOWN)) {
        setMesh(buildMesh(pendingTownGrid));
    } else if (pendingDungeonGrid && state.driven && !state.kind.startsWith("battle") && state.kind !== "town" &&
        some(OF_PEOPLE) && ((pendingDungeonGrid.places || []).length || (pendingDungeonGrid.walkers || []).length || pendingDungeonGrid.rows.some((r) => r.includes("v")))) {
        // somebody is on the floor, lost or at home, and has a body now
        setMesh(buildMesh(pendingDungeonGrid));
    }
}

// Models that arrive close together are one rebuild: a town's mesh is long
// work on a phone, and a rebuild for each of its people held off its input.
let modelTimer = 0;
let come = [];
const models = createModelCache((name) => {
    come.push(name);
    if (modelTimer) return;
    modelTimer = setTimeout(() => {
        const names = come;
        modelTimer = 0;
        come = [];
        rebuildForModels(names);
    }, 250);
}, () => profile.modelCells);

// ---------------------------------------------------------------- scene mesh

// The scene mesh for a grid, with this page's models, blocks and party. A grid
// built before a model or block it wanted had loaded is kept, to be built
// again when that arrives.
function buildMesh(grid) {
    const mesh = meshBuilder(grid, { models, blocks: dungeonBlocks, party: state.party, cloth: !!(state.nedo && state.nedo.ready) });
    carryWalks(animInstances, mesh.anim);
    animInstances = mesh.anim;
    state.stage = mesh.stage || [];
    trackMechanisms(state.mechSeen, mesh.anim, state.time, mesh.shut);
    trackOmens(state.omenSeen, mesh.anim);
    if ("battle" in mesh.pending) pendingBattleGrid = mesh.pending.battle;
    if ("town" in mesh.pending) pendingTownGrid = mesh.pending.town;
    if ("dungeon" in mesh.pending) pendingDungeonGrid = mesh.pending.dungeon;
    return mesh;
}

// The grid of the scene that has come. Kept as state.grid, the scene in view:
// a shop's scene says nothing of the town outside, which is there still.
function gridNow() {
    return state.grid = { rows: state.currentRows, kind: state.kind, dropRows: state.dropRows, dropKind: state.dropKind,
        levels: state.levels || [], leaks: state.leaks, burden: state.burden, town: state.townTrouble || "", places: state.townPlaces || [], walkers: state.walkers || [] };
}

function bindPaint() {
    state.texBindGroup = state.device.createBindGroup({
        layout: state.texBindGroupLayout,
        entries: [
            { binding: 0, resource: state.atlasTexture.createView() },
            { binding: 1, resource: state.creatureSampler },
            { binding: 2, resource: state.foeTexture.createView({ dimension: "2d-array" }) },
        ],
    });
}

// Puts the textures of a fight's monsters on their layers.  The texture is
// made at the first fight that needs it, and a layer is kept while the same
// monster stands on it.
function setFoePaint(paint) {
    if (!paint || !paint.length) return;
    const device = state.device, levels = Math.log2(FOE_TEXTURE) - 3;
    if (state.foeTexture.width !== FOE_TEXTURE) {
        state.foeTexture = device.createTexture({
            size: [FOE_TEXTURE, FOE_TEXTURE, FOE_LAYERS], format: "rgba8unorm", mipLevelCount: levels,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        });
        state.foeLayers = [];
        bindPaint();
    }
    paint.forEach(({ name, image }, layer) => {
        if (state.foeLayers[layer] === name) return;
        state.foeLayers[layer] = name;
        for (let level = 0; level < levels; level++) {
            const size = FOE_TEXTURE >> level;
            const c = new OffscreenCanvas(size, size), g = c.getContext("2d");
            g.imageSmoothingQuality = "high";
            g.drawImage(image, 0, 0, size, size);
            device.queue.copyExternalImageToTexture({ source: c },
                { texture: state.foeTexture, mipLevel: level, origin: [0, 0, layer] }, [size, size]);
        }
    });
}

function setMesh(mesh) {
    const device = state.device;
    if (!device || !mesh) return;
    setFoePaint(mesh.foePaint);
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
    const skinData = mesh.skin && mesh.skin.length === (mesh.vertices.length / 16) * 10
        ? mesh.skin : new Float32Array((mesh.vertices.length / 16) * 10);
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
    // The ink line is drawn round creatures alone (mat.w above 0): their
    // triangles in a buffer of their own, so the scenery's are not sent
    // through the vertex shader again only to be thrown away.
    const ink = inkIndices(mesh.vertices, mesh.indices);
    if (state.inkBuffer) state.inkBuffer.destroy();
    state.inkBuffer = null;
    state.inkCount = ink.length;
    if (ink.length > 0) {
        state.inkBuffer = device.createBuffer({
            size: ink.byteLength,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(state.inkBuffer, 0, ink);
    }
    state.shadowStale = true;
    state.torches = mesh.torches || [];
    state.lanterns = mesh.lanterns || [];
    // A burden's torches may burn their own colour (burdens.js torchColour).
    state.torchColour = mesh.torchColour || null;
    // Motes a town's trouble makes ("ash"), if any.
    state.motes = mesh.motes || null;
    // The town's banners and its people's capes, hung where its streets put them.
    state.townCloth = mesh.cloth || null;
}

// How far a lamp is from the eye. One on another level counts for further: there
// is a floor between, but for a hall's.
function awayOf(lamp, c) {
    return Math.hypot(lamp[0] - c.x, Math.max(0, Math.abs(lamp[1] - c.y) - 1.7) * 2.2, lamp[2] - c.z);
}

function inkIndices(vertices, indices) {
    const out = [];
    const lit = (i) => vertices[indices[i] * VERTEX_FLOATS + 15] > 0.001;
    for (let k = 0; k < indices.length; k += 3)
        if (lit(k) || lit(k + 1) || lit(k + 2)) out.push(indices[k], indices[k + 1], indices[k + 2]);
    return new Uint32Array(out);
}

// ---------------------------------------------------------------- gpu init

function makeShadowMap() {
    if (state.shadowTexture) state.shadowTexture.destroy();
    state.shadowTexture = state.device.createTexture({
        size: [profile.shadow, profile.shadow],
        format: "depth32float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    state.shadowView = state.shadowTexture.createView();
    state.shadowStale = true;
}

// The view on a new device, once the browser has dropped the last (a machine
// left on overnight, a driver reset): what the scene is drawn with, and then
// the scene that was in view.
async function reopen() {
    const cloth = state.nedo && state.nedo.pieces;
    if (!await openDevice()) return false;
    const { device, nedo } = state;
    state.vertexBuffer = state.skinBuffer = state.indexBuffer = state.inkBuffer = null;
    state.indexCount = state.inkCount = 0;
    state.paintedTexture = null;
    rooms.lost();
    if (cloth) nedo.setClothPieces(cloth);
    loadFoliage();
    state.width = 0;    // resize() skips a size it has
    resize();
    // whether capes are cloth or part of the mesh goes by the cloth being in
    await nedo.opened;
    if (state.device !== device) return true;      // lost again, and seen to
    if (state.grid) setMesh(buildMesh(state.grid));
    else if (!state.waitForScene) setMesh(buildMesh());
    if (messageEl) messageEl.hidden = true;
    return true;
}

async function init() {
    if (!navigator.gpu) {
        fail("WebGPU is not available in this browser. Open the page on localhost in a WebGPU-capable Chrome/Brave.");
        return;
    }

    if (!await openDevice()) {
        fail("No WebGPU adapter. The page needs a real or software WebGPU adapter.");
        return;
    }
    begin();
}

// A device, and everything on it that does not go by the scene. False when
// there is none to be had.
async function openDevice() {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return false;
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
        if (state.device !== device) return;
        console.warn("WebGPU device lost, opening another:", info.message);
        state.device = null;        // frame() waits
        window.gpuAgain(reopen);
    });

    state.shadowBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        ],
    });
    state.sceneBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        ],
    });
    state.postBindGroupLayout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        ],
    });
    state.postUniform = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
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
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
        ],
    });
    {
        const white = device.createTexture({
            size: [1, 1], format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        device.queue.writeTexture({ texture: white }, new Uint8Array([255, 255, 255, 255]),
            { bytesPerRow: 4 }, [1, 1]);
        state.creatureSampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
        state.atlasTexture = white;
        state.foeTexture = device.createTexture({
            size: [1, 1, 1], format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        state.foeLayers = [];
        bindPaint();
        // Swap in the real baked atlas as soon as it arrives.
        (async () => {
            try {
                const url = new URL(`./models/creature_atlas.png?v=${MODEL_REV}`, import.meta.url);
                const resp = await fetch(url);
                if (!resp.ok) return;
                const bmp = await createImageBitmap(await resp.blob());
                if (state.device !== device) return;
                const tex = device.createTexture({
                    size: [bmp.width, bmp.height], format: "rgba8unorm",
                    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST |
                        GPUTextureUsage.RENDER_ATTACHMENT,
                });
                device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex },
                    [bmp.width, bmp.height]);
                state.atlasTexture = tex;
                bindPaint();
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
        size: 40,
        usage: GPUBufferUsage.VERTEX,
    });
    state.boneBuffer = device.createBuffer({
        size: MAX_ANIM_INSTANCES * 14 * 16 * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    state.boneBindGroup = device.createBindGroup({
        layout: state.boneBindGroupLayout,
        entries: [{ binding: 0, resource: { buffer: state.boneBuffer } }],
    });

    const shadowLayout = device.createPipelineLayout({ bindGroupLayouts: [state.shadowBindGroupLayout] });
    const sceneLayout = device.createPipelineLayout({ bindGroupLayouts: [state.sceneBindGroupLayout, state.boneBindGroupLayout, state.texBindGroupLayout] });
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
                    { shaderLocation: 1, offset: 6 * 4, format: "float32x2" },
                    { shaderLocation: 2, offset: 12 * 4, format: "float32x2" },
                ],
            }],
        },
        fragment: { module: shadowModule, entryPoint: "fs", targets: [] },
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

    state.scenePipelineVertex = {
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
            arrayStride: 40,
            attributes: [
                { shaderLocation: 5, offset: 0, format: "float32x4" },
                { shaderLocation: 6, offset: 16, format: "float32x4" },
                { shaderLocation: 7, offset: 32, format: "float32x2" },
            ],
        }],
    };
    state.scenePipeline = device.createRenderPipeline({
        layout: sceneLayout,
        vertex: state.scenePipelineVertex,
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

    // Ink: the scene's vertices again, pushed out along their normals,
    // drawn only for creatures (shaders.js vsInk / fsInk).
    state.inkPipeline = device.createRenderPipeline({
        layout: sceneLayout,
        vertex: { ...state.scenePipelineVertex, entryPoint: "vsInk" },
        fragment: {
            module: sceneModule,
            entryPoint: "fsInk",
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
        size: 640,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    makeShadowMap();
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
    // The low-resolution scene is scaled up with hard pixel edges.
    state.pointSampler = device.createSampler({
        magFilter: "nearest",
        minFilter: "nearest",
        addressModeU: "clamp-to-edge",
        addressModeV: "clamp-to-edge",
    });

    // Bark repeats along and around its branch; leaf sprigs have clear borders.
    state.foliageSampler = device.createSampler({
        magFilter: "linear",
        minFilter: "linear",
        mipmapFilter: "linear",
        addressModeU: "repeat",
        addressModeV: "repeat",
    });
    state.foliageTexture = device.createTexture({
        size: [1, 1, FOLIAGE_LAYERS.length], format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    bindScene();

    state.nedo = new NedoClothSystem(device);
    state.bellNotes = new BellNoteSystem(device, state.sceneBindGroupLayout);
    state.fxBursts = new FxBurstSystem(device, state.sceneBindGroupLayout);
    return true;
}

// The first device is open: the page's own part, done once.
function begin() {
    state.begun = true;
    state.waitForScene = !!canvas.closest(".vault-3d");
    state.battleOverlay = createBattleOverlay(canvas);
    if (!state.waitForScene) gameLoaded();
    else setTimeout(gameLoaded, 60000);
    gameReady.then(() => {
        loadFoliage();
        models.preload(profile.serial);
    });
    if (!state.waitForScene) {
        setMesh(buildMesh());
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

// ---------------------------------------------------------------- foliage

// ez-tree's leaf sprigs and bark maps (MIT, (c) Daniel Greenheck; models/foliage/LICENSE.ez-tree),
// in the layer order the scene shader names them.
const FOLIAGE_LAYERS = ["oak.png", "pine.png", "aspen.png", "ash.png",
    "oak_bark.jpg", "oak_bark_normal.jpg", "pine_bark.jpg", "pine_bark_normal.jpg",
    "birch_bark.jpg", "birch_bark_normal.jpg"];
const FOLIAGE_SIZE = 512;

function bindScene() {
    const foliage = state.foliageTexture.createView({ dimension: "2d-array" });
    state.shadowBindGroup = state.device.createBindGroup({
        layout: state.shadowBindGroupLayout,
        entries: [
            { binding: 0, resource: { buffer: state.uniformBuffer } },
            { binding: 3, resource: foliage },
            { binding: 4, resource: state.foliageSampler },
        ],
    });
    state.sceneBindGroup = state.device.createBindGroup({
        layout: state.sceneBindGroupLayout,
        entries: [
            { binding: 0, resource: { buffer: state.uniformBuffer } },
            { binding: 1, resource: state.shadowView },
            { binding: 2, resource: state.shadowSampler },
            { binding: 3, resource: foliage },
            { binding: 4, resource: state.foliageSampler },
        ],
    });
}

// Load the sprigs into one array texture, each mip level resized from the
// full image, and rebind the scene once they are in.
async function loadFoliage() {
    const device = state.device;
    if (!device) return;        // lost; the next loads its own
    try {
        const images = await Promise.all(FOLIAGE_LAYERS.map(async (name) => {
            const url = new URL(`./models/foliage/${name}?v=${MODEL_REV}`, import.meta.url);
            const resp = await fetch(url);
            if (!resp.ok) throw new Error(`${name}: ${resp.status}`);
            return createImageBitmap(await resp.blob(), { premultiplyAlpha: "none" });
        }));
        const levels = Math.floor(Math.log2(FOLIAGE_SIZE)) + 1;
        const tex = device.createTexture({
            size: [FOLIAGE_SIZE, FOLIAGE_SIZE, images.length], format: "rgba8unorm",
            mipLevelCount: levels,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });
        for (let layer = 0; layer < images.length; layer++) {
            for (let level = 0; level < levels; level++) {
                const size = Math.max(1, FOLIAGE_SIZE >> level);
                const bmp = await createImageBitmap(images[layer], {
                    resizeWidth: size, resizeHeight: size, resizeQuality: "high",
                    premultiplyAlpha: "none",
                });
                device.queue.copyExternalImageToTexture({ source: bmp },
                    { texture: tex, mipLevel: level, origin: [0, 0, layer] }, [size, size]);
            }
        }
        if (state.device !== device) { tex.destroy(); return; }
        state.foliageTexture.destroy();
        state.foliageTexture = tex;
        bindScene();
    } catch (err) {
        console.warn("foliage textures not loaded:", err);
    }
}

// ---------------------------------------------------------------- targets

function recreateTargets() {
    const device = state.device;
    if (!device || state.width === 0 || state.height === 0) return;

    if (state.sceneTexture) state.sceneTexture.destroy();
    if (state.depthTexture) state.depthTexture.destroy();

    state.sceneTexture = device.createTexture({
        size: [state.renderWidth, state.renderHeight],
        format: "rgba16float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    state.sceneView = state.sceneTexture.createView();

    state.depthTexture = device.createTexture({
        size: [state.renderWidth, state.renderHeight],
        format: "depth24plus",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    state.depthView = state.depthTexture.createView();
    device.queue.writeBuffer(state.postUniform, 0, new Float32Array([state.pixelScale, 0, 0, 0]));

    state.postBindGroup = device.createBindGroup({
        layout: state.postBindGroupLayout,
        entries: [
            { binding: 0, resource: state.sceneView },
            { binding: 1, resource: state.pointSampler },
            { binding: 2, resource: { buffer: state.postUniform } },
        ],
    });
}

function resize() {
    if (!state.device || !canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, profile.dpr);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (w === state.width && h === state.height) return;
    state.width = w;
    state.height = h;
    state.aspect = w / h;
    // The scene is drawn about profile.lines tall, as a 16-bit console drew
    // its screen, and each of its pixels covers a whole square of the canvas.
    state.pixelScale = Math.max(1, Math.round(h / profile.lines));
    state.renderWidth = Math.ceil(w / state.pixelScale);
    state.renderHeight = Math.ceil(h / state.pixelScale);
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

// Those who walk about, as places, where they have got to.
function strollers(cell) {
    return animInstances.filter((a) => a.walker !== undefined && a._x !== undefined && !a.mesh.clips.adrift)
        .map((a) => ["npc:walk", a._x / cell - 0.5, a._z / cell - 0.5]);
}

function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

// Reactive battle framing: from above and behind the party, whose
// heads come up no higher than the monsters' feet, and far enough
// back for both lines to fit the viewport's aspect.
function frameBattleCamera(cam) {
    const aspect = Math.max(0.5, state.aspect || 1.4);
    const tanHalf = Math.tan(Math.PI / 6);
    const pn = Math.max(1, Math.min(5, (state.party || []).length || 1));
    const pspacing = pn <= 1 ? 0 : pn === 2 ? 1.5 : 1.25;
    const partyHalf = (pn - 1) * pspacing * 0.5 + 0.55;
    const z = Math.max(6.0,
        PARTY_Z + partyHalf / (tanHalf * aspect),
        -2.35 + (STAGE_WIDTH * 0.5 + 0.2) / (tanHalf * aspect));
    return { ...cam, z, y: 3.1 + (z - 6.0) * 0.25, pitch: -0.2 };
}

function updateCamera(dt) {
    if (state.driven) {
        let mapChanged = false;
        // Set by a scene whose event is a climb; its camera is the far end.
        let climbing = false;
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
            // [hp, max] of the whole party in a battle; max 0 when the game sent none.
            const hpLine = scene.hp || scene.Hp;
            state.partyHp = Array.isArray(hpLine) && hpLine.length >= 2 ? hpLine : [0, 0];
            // The party's part of the strength in a fight, in a hundred; null out of one.
            const oddsLine = scene.odds ?? scene.Odds;
            state.odds = Number.isFinite(oddsLine) && oddsLine >= 0 ? oddsLine : null;
            // The burden the chronicle sealed on this floor ("rust-choir"),
            // which dresses it; "" for the surface and battles.
            const burdenLine = scene.burden ?? scene.Burden;
            // A battle keeps the burden of the floor it was fought on.
            const sceneKind = scene.kind || scene.Kind || "";
            if (!String(sceneKind).startsWith("battle"))
                state.burden = typeof burdenLine === "string" ? burdenLine : "";
            // The town's trouble ("ash-well"), which dresses the town.
            const townLine = scene.town ?? scene.Town;
            if (!String(sceneKind).startsWith("battle"))
                state.townTrouble = typeof townLine === "string" ? townLine : "";
            // Where the town's people and landmarks stand ([name, x, y, x2, y2]).
            const placeLines = scene.places ?? scene.Places;
            if (!String(sceneKind).startsWith("battle"))
                [state.townPlaces, state.walkers] = townWalkers(placeLines);
            const levelLines = scene.levels ?? scene.Levels;
            if (!String(sceneKind).startsWith("battle"))
                state.levels = Array.isArray(levelLines) && levelLines.length > 1 ? levelLines : [];
            const drop = scene.drop || scene.Drop;
            if (Array.isArray(drop) && drop.length > 0) {
                state.dropRows = drop;
                state.dropKind = scene.dropKind || scene.DropKind || "";
            }
            // Another scene than a battle: that fight's fallen are done with.
            if (state.fx && !String(kind || "").startsWith("battle")) state.fx.over = true;
            const counter = roomOf(kind);
            if (counter) {
                enterRoom(counter, kind);
                continue;
            }
            const outside = state.shop !== "";
            if (outside) leaveRoom();
            // How many there are is the floor's; where they are is drawn as they go.
            const leakKey = Array.isArray(state.leaks) ? state.leaks.length : 0;
            if (kind === "title") {
                state.kind = "title";
                sfx.setTrack("title");
                continue;
            }
            if (kind === "gameover") {
                state.lastVictoryTag = "";
                state.kind = "gameover";
                state.mapKey = "";
                sfx.setTrack("gameover");
                continue;
            }
            if (typeof kind === "string" && (kind === "victory" || kind.startsWith("victory:"))) {
                sfx.setTrack("victory");
                const [, what] = kind.split(":");
                if (what && what !== "stat") {
                    // The results of a won fight, told line by line.
                    if (kind !== state.lastVictoryTag) {
                        state.told = what === "won" ? 0 : (state.told || 0) + 1;
                        sfx.tell(what, state.told);
                    }
                    state.lastVictoryTag = kind;
                    continue;
                }
                if (kind === "victory" && state.lastVictoryTag !== "victory") {
                    state.lastVictoryTag = "victory";
                    sfx.levelUp();
                } else if (kind.startsWith("victory:stat:") && kind !== state.lastVictoryTag) {
                    state.lastVictoryTag = kind;
                    sfx.statUp();
                }
                continue;
            }
            const fanfared = state.lastVictoryTag !== "";
            state.lastVictoryTag = "";
            if (Array.isArray(rows) && rows.length > 0) {
                const rawKind = String(kind || "dungeon");
                const parts = rawKind.split(":");
                const baseKind = parts[0] || "dungeon";
                if (baseKind.startsWith("battle")) clearFallen(state.fx, rows[0]);
                const fxName = parts[1] || "";
                const fxId = parts[2] || "";
                const fxEnemyMask = parseInt(parts[3] || "0", 10) || 0;
                const fxDmg = parseInt(parts[4] || "0", 10) || 0;
                // "skill+combination" when two heroes' skills met: the one
                // is seen, and then what it became.
                const [ability, joined] = (parts[5] || "").split("+");
                // The fallen leave the stage, so a fight's party is part of it.
                const line = baseKind.startsWith("battle") ? (scene.party || scene.Party || []).join(",") : "";
                const key = baseKind + "|" + rows.join("|") + "|" + line +
                    "|" + (state.dropKind || "") + "|" + JSON.stringify(state.levels || []) + "|" + leakKey + "|" + state.burden + "|" + (state.townTrouble || "") + "|" + JSON.stringify(state.townPlaces || []) +
                    "|" + walkersKey(state.walkers, state.townPlaces);
                if (fxId && !baseKind.startsWith("battle")) {
                    const sfxKey = fxName + ":" + fxId;
                    if (sfxKey !== state.lastSfxId) {
                        state.lastSfxId = sfxKey;
                        sfx.play(fxName);
                        if (fxName === "climb") climbing = true;
                    }
                } else if (fxId && fxId !== state.lastFxId) {
                    state.lastFxId = fxId;
                    const fxMap = { hit: 1, magic: 2, psycho: 3, item: 4, guard: 5, windspirit: 7, bell: 8, chant: 8, foe: 6 };
                    const ftype = fxMap[fxName] || 0;
                    if (ftype > 0) {
                        // Compute targeted enemy world position + exact attacking enemy list
                        const erow = (rows[0] || "").trim();
                        const { tx, tz, n, struck, spots, fell, attackers } = strikeSpots(erow, rows[1], {
                            aimed: parts.length > 7 ? parseInt(parts[7], 10) : -1,
                            struck: parseInt(parts[8] || "0", 10) || 0,
                            acted: fxEnemyMask,
                            fell: parseInt(parts[9] || "0", 10) || 0,
                        });
                        const foe = ftype === 6;
                        // With a bow, or something to throw, a strike goes from where they stand.
                        const doer = foe || !(parts.length > 6) ? "" : (scene.party || scene.Party || [])[parseInt(parts[6], 10) || 0];
                        const fxAbility = doneWith(ability, String(doer || "").toLowerCase().split("/")[1]);
                        const each = (parts[10] || "").split(",").map((v) => parseInt(v, 10) || 0);
                        // Every monster reached has the effect; the aimed at, or the middle, when none was.
                        const on = spots.length ? spots : [{ x: tx, z: tz, i: -1 }];
                        // What only helps the heroes is no blow, whatever school it is of.
                        const kind = !foe && !joined && helps(fxAbility) ? 7 : ftype;
                        const shaderFxType = kind === 7 ? 4 : (kind === 8 ? 3 : kind);
                        // A hero's blow lands when their swing does.  One still
                        // on its way lands now.
                        const slot = parts.length > 6 ? (parseInt(parts[6], 10) || 0) : -1;
                        const swings = !foe && slot >= 0;
                        settle(true);
                        // Each is reached in its own time: what flies along a row
                        // comes to one after another.
                        const line = [...spots].sort((a, b) => a.x - b.x);
                        reachOf(foe ? "" : joined || fxAbility, line.length).forEach((w, k) => { line[k].when = w + (joined ? JOIN : 0); });
                        const first = line.length ? line[0].when : 0;
                        state.fx = { type: shaderFxType, startTime: state.time + (swings ? LAND : 0), tx, tz, n, struck, spots, fell, line: lineUp(rows[0]),
                            first, last: line.length ? line[line.length - 1].when : 0,
                            tint: colourOf(joined || fxAbility),
                            attackers, lead: foe ? 0 : 0.45, foe, move: fxAbility, name: fxName,
                            pslot: swings ? slot : -1,
                            // What a monster's turn cost each hero on the stage, or
                            // a hero's gave back to each.
                            heroes: (parts[11] || "").split(",").map((v) => parseInt(v, 10) || 0) };
                        const hurts = state.fx.heroes;
                        // Whom it missed, of the monsters and of the heroes, a bit each.
                        const missed = parseInt(parts[12] || "0", 10) || 0, dodged = parseInt(parts[13] || "0", 10) || 0;
                        const force = foe || fxDmg <= 0 ? 0 : weigh(state.blows, Math.max(fxDmg / Math.max(1, spots.length), ...each),
                            { fell: fell.length > 0, last: n > 0 && fell.length === n });
                        const colours = sparkColours(state.fx.tint);
                        // Whoever it missed neither flinches nor is lit by it.
                        const missedAt = spots.filter((p) => (missed & (1 << p.i)) && !(each[p.i] > 0)).map((p) => p.x);
                        if (missedAt.length) {
                            state.fx.spots = spots.filter((p) => !missedAt.includes(p.x));
                            state.fx.struck = struck.filter((x) => !missedAt.includes(x));
                            state.fx.whiff = state.fx.spots.length === 0;
                        }
                        const party = Math.max(1, (scene.party || scene.Party || []).length);
                        const heroes = Array.from({ length: party }, (_, i) => partySpot(i, party));
                        if (foe && state.fxBursts && attackers.length) {
                            const hit = heroes.filter((_, i) => hurts[i] > 0);
                            const from = [attackers[0], 1.3, -1.15];
                            if (hit.length) state.hits.push({ at: state.time + FOE_LAND, land: () => state.fxBursts.play(fxAbility,
                                { targets: hit.map((x) => ({ x, z: 1.25 })), from, heroes, small: true }, state.time) });
                        }
                        if (foe && (hurts.some((v) => v > 0) || dodged)) state.hits.push({ at: state.time + FOE_LAND, land: () => {
                            // a tenth of all the party has is a hard one
                            const cost = hurts.reduce((q, v) => q + v, 0), hard = Math.min(1, cost / Math.max(1, state.partyHp[1]) * 10);
                            if (cost > 0) {
                                sfx.hurt(hard);
                                state.trauma = Math.min(1.0, state.trauma + 0.30 + 0.45 * hard);
                                state.hitStopUntil = state.time + 0.04 + 0.06 * hard;
                                if (hard > 0.3 && !calm() && navigator.vibrate) navigator.vibrate(Math.round(20 + 50 * hard));
                            } else sfx.miss();
                            if (!state.battleOverlay) return;
                            if (cost > 0) state.battleOverlay.hurt(hard);
                            heroes.forEach((x, i) => {
                                if (hurts[i] > 0) {
                                    state.battleOverlay.spawnDamage(hurts[i], x, 2.0, PARTY_Z, 1, hard);
                                    state.battleOverlay.burst(x, 1.2, PARTY_Z, { n: 8 + Math.round(10 * hard), colours: HURT_SPARKS, force: hard });
                                } else if (dodged & (1 << i)) state.battleOverlay.spawnMiss(x, 2.0, PARTY_Z);
                            });
                        } });
                        // What the blow does, when it lands.
                        const land = () => {
                            if (kind === 8) sfx.play("shrine");
                            else if (!foe && !(missed && fxDmg <= 0)) sfx.fx(shaderFxType, force);
                            // Spawn pre-made effect models (Blender +
                            // Hunyuan) instead of the NeDO spell cloth:
                            // same shapes, no per-frame cloth sim.
                            if (state.fxBursts && !foe) {
                                const from = [slot >= 0 ? partySpot(slot, party) : 0, 1.25, 1.35];
                                const got = heroes.filter((_, i) => hurts[i] > 0);
                                if (!state.fxBursts.play(fxAbility, { targets: on, from, heroes,
                                    one: got.length === 1 ? got[0] : undefined }, state.time))
                                    on.forEach((p, k) => state.fxBursts.spawn(ftype, p.x, state.time, "", p.z, k === 0));
                            }
                            if (kind === 8 && state.bellNotes) {
                                for (const p of on) state.bellNotes.spawnBurst(p.x, p.z, state.time);
                            }
                            if (joined && state.fxBursts) state.hits.push({ at: state.time + JOIN, land: () => {
                                sfx.fx(2);
                                state.fxBursts.play(joined, { targets: on, heroes, from: [slot >= 0 ? partySpot(slot, party) : 0, 1.25, 1.35] }, state.time);
                            } });
                            if (state.battleOverlay) {
                                // Each one's number comes as it is struck.
                                const after = (when, tell) => state.hits.push({ at: state.time + when, land: tell });
                                if (fxDmg > 0 && spots.length > 1) {
                                    for (const p of spots) after(p.when, () => {
                                        state.battleOverlay.spawnDamage(each[p.i] || 0, p.x, 2.3, p.z, ftype, force);
                                        if (each[p.i] > 0) state.battleOverlay.burst(p.x, 1.3, p.z, { n: 8 + Math.round(16 * force), colours, force });
                                    });
                                } else if (fxDmg > 0) after(first, () => {
                                    state.battleOverlay.spawnDamage(fxDmg, tx, 2.3, tz, ftype, force);
                                    state.battleOverlay.burst(tx, 1.3, tz, { n: 10 + Math.round(26 * force), colours, force });
                                });
                                // Whom it went by.
                                if (!foe) for (const p of spots) if (missedAt.includes(p.x)) after(p.when, () => {
                                    if (fxDmg <= 0) sfx.miss();
                                    state.battleOverlay.spawnMiss(p.x, 2.3, p.z);
                                });
                                // The beaten throw off embers as they come apart.
                                if (!foe) for (const x of fell) after(fallAt(state.fx, x), () => {
                                    const at = spots.find((p) => Math.abs(p.x - x) < 0.01);
                                    state.battleOverlay.burst(x, 1.1, at ? at.z : tz, { n: 34, colours, force: 0.7, up: 0.7, fall: 0.12, life: 0.95, wide: 0.9 });
                                });
                                // On a monster's turn they are what each lost, told above.
                                if (!foe && hurts.some((v) => v > 0))
                                    hurts.forEach((v, i) => {
                                        state.battleOverlay.spawnHeal(v, partySpot(i, party), 2.0, PARTY_Z);
                                        if (v > 0) state.battleOverlay.burst(partySpot(i, party), 0.7, PARTY_Z, { n: 14, colours: HEAL_SPARKS, force: 0.4, up: 0.85, fall: -0.15, life: 0.9, wide: 0.7 });
                                    });
                                else if (fxDmg < 0) state.battleOverlay.spawnHeal(-fxDmg);
                            }
                            state.hits.push({ at: state.time + first, land: strike });
                            // And a jolt for each one after.
                            for (const p of line.slice(1)) if (p.when > first + 0.03) state.hits.push({ at: state.time + p.when, land: () => {
                                state.trauma = Math.min(1.0, state.trauma + 0.15);
                                sfx.fx(1);
                            } });
                            if (fell.length) setTimeout(() => {
                                if (state.kind && state.kind.startsWith("battle")) sfx.play("fell");
                            }, Math.min(...fell.map((x) => fallAt(state.fx, x))) * 1000);
                        };
                        const strike = () => {
                            if (kind === 5) state.trauma = Math.min(1.0, state.trauma + 0.22);
                            if (!(force > 0)) return;       // missed, or no blow
                            state.trauma = Math.min(1.0, state.trauma + 0.30 + 0.45 * force);
                            state.hitStopUntil = state.time + 0.04 + 0.12 * force;
                            state.punch = { at: state.time, force, x: tx, z: tz };
                            if (fell.length && !calm() && navigator.vibrate) navigator.vibrate(30);
                        };
                        if (swings) state.hits.push({ at: state.fx.startTime, land });
                        else land();
                        settle();
                        // Fire hit SFX + camera shake ONLY for monsters that actually attacked, one at a time
                        for (let k = 0; k < attackers.length; k++) {
                            const delayMs = state.fx.lead * 1000 + k * 500 + FOE_LAND * 1000;
                            setTimeout(() => {
                                if (state.kind && state.kind.startsWith("battle")) {
                                    if (k > 0 || !(hurts.some((v) => v > 0) || dodged)) sfx.fx(1);
                                }
                            }, delayMs);
                        }
                    }
                }
                if (outside) sfx.setTrack(baseKind, state.burden);
                if (key !== state.mapKey) {
                    const prevKind = state.kind;
                    const wasBattle = prevKind && prevKind.startsWith("battle");
                    const chestCount = rows.reduce((acc, r) => acc + (String(r).match(/[CT]/g) || []).length, 0);
                    state.mapKey = key;
                    state.kind = baseKind;
                    const isBattle = state.kind.startsWith("battle");
                    if (!wasBattle && isBattle) {
                        sfx.setTrack(baseKind, state.burden, { odds: state.odds, boss: bossIn(rows) });
                        sfx.battleStart(state.burden);
                        state.trauma = Math.min(1.0, state.trauma + 0.30);
                        state.blows = {};
                        if (state.battleOverlay) state.battleOverlay.wipe();
                    } else if (wasBattle && !isBattle) {
                        // The fanfare is a one-shot jingle; the
                        // world scene restarts its own music at
                        // once.  A timed resume here stranded
                        // the victory loop whenever anything
                        // cleared the timer first.
                        if (!fanfared) sfx.victory();
                        sfx.setTrack(baseKind, state.burden);
                    } else {
                        sfx.setTrack(baseKind, state.burden);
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
                            if (state.battleOverlay) state.battleOverlay.burst(state.fx.tx, 0.9, state.fx.tz,
                                { n: 40, colours: GOLD_SPARKS, force: 0.6, up: 0.75, fall: 0.8, life: 0.9, wide: 0.4 });
                        }
                    }
                    state.prevChestCount = isBattle ? -1 : chestCount;
                    if (baseKind === "town") rooms.preload();
                    state.worldScale = isBattle ? 1.0 : 2.8;
                    state.currentRows = rows;
                    state.leakKey = leakKey;
                    if (!isBattle) state.walkKey = walkersKey(state.walkers, state.townPlaces);
                    if (!isBattle) {
                        pendingBattleGrid = null;
                        if (state.battleOverlay) state.battleOverlay.clear();
                    }
                    try {
                        setMesh(buildMesh(gridNow()));
                    } catch (buildErr) {
                        // A failed build must not strand the
                        // renderer on the previous scene: clear
                        // the key so the next scene rebuilds.
                        console.error("vaultfall: scene build failed", buildErr);
                        state.mapKey = "";
                    }
                    // a new run's town is another town: its cloth hangs elsewhere
                    const clothKey = state.kind === "town" ? JSON.stringify(state.townPlaces || []) : "";
                    if (state.nedo && (baseKind !== prevKind || !state.nedo.scene || clothKey !== state.clothKey)) {
                        state.clothKey = clothKey;
                        if (state.kind === "town") {
                            const townPieces = state.townCloth ? state.townCloth.pieces : [];
                            state.clothPlayPieces = state.stagePieces = townPieces;
                            state.capeKey = null;
                            if (prevKind === "title" && profile.showcase) {
                                // The intro: coming off the
                                // title, the gate gets one
                                // high-resolution hero banner and
                                // twelve seconds of the full
                                // solver.  Play after that runs
                                // the cheap tier below.
                                state.showcaseUntil = state.time + 12;
                                const hero = state.townCloth && state.townCloth.hero;
                                state.stagePieces = hero ? [...townPieces, hero] : townPieces;
                                state.nedo.setClothPieces(state.stagePieces);
                            } else {
                                state.nedo.setClothPieces(townPieces);
                            }
                        } else if (isBattle) {
                            const colA = state.kind.startsWith("battle-cistern") ? [0.16, 0.42, 0.56]
                                : state.kind.startsWith("battle-vault") ? [0.64, 0.14, 0.10]
                                : [0.56, 0.16, 0.16];
                            // Flanking arena war-banners + backdrop war-tapestry reacting
                            // to spell shockwaves; out on the open trail there is nothing
                            // to hang them from.
                            const pieces = state.kind.startsWith("battle-trail") ? [] : [
                                { x: -6.8, y: 4.5, z: -8.6, w: 0.85, h: 1.95, yaw: 0.25, color: colA, cols: 5, rows: 7, matId: 20, seed: 4.7, wall: [0, 1, -9.2] },
                                { x: 6.8, y: 4.5, z: -8.6, w: 0.85, h: 1.95, yaw: -0.25, color: colA, cols: 5, rows: 7, matId: 20, seed: 4.8, wall: [0, 1, -9.2] },
                                { x: 0.0, y: 4.6, z: -8.8, w: 1.55, h: 2.15, yaw: 0.0, color: [0.72, 0.20, 0.14], cols: 6, rows: 8, matId: 20, seed: 4.9, wall: [0, 1, -9.2] },
                            ];
                            state.showcaseUntil = 0;
                            // The heroes' capes join these as they are drawn.
                            state.stagePieces = pieces;
                            state.capeKey = null;
                            state.nedo.setClothPieces(pieces);
                        } else {
                            state.showcaseUntil = 0;
                            state.nedo.setClothPieces([]);
                        }
                    }
                    // Only resize WebGPU render targets when entering/leaving battle
                    // (not on every battle button/target click, which caused audio/visual hitches!)
                    // By where it stands, not by what was last seen: a battle that is lost
                    // is followed by the game's end, and then by a floor.
                    if (state.placedForBattle !== isBattle || !prevKind) placeView(isBattle);
                    mapChanged = true;
                }
                // Adaptive music, Phantasy Star III style: the
                // field song fills in as the party grows, and in
                // battle the song changes with the odds.
                {
                    const partyN = Array.isArray(state.party) ? state.party.length : 0;
                    if (state.kind && state.kind.startsWith("battle")) {
                        state.lastMood = { screen: "battle", party: partyN, odds: state.odds, boss: bossIn(rows) };
                    } else {
                        state.lastMood = { screen: "field", party: partyN };
                    }
                    sfx.setMood(state.lastMood);
                    state.moodLayers = planMoodLayers(state.lastMood);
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
                        sfx.step(state.kind, state.burden);
                        state.stepBob = 1.0;
                    } else if (yawDelta > 0.25) {
                        sfx.turn();
                    }
                }
                if (climbing && !mapChanged && Array.isArray(rows)) {
                    // Climb from the ladder end the party stood on to the end the
                    // game has put it at: up to the gallery, or back down.
                    const ends = state.levels.length > 1 ? null : ladderEnds(rows);
                    const at = [Math.floor(camera[0]), Math.floor(camera[2])];
                    const src = !ends ? null
                        : ends.high[0] === at[0] && ends.high[1] === at[1] ? ends.low : ends.high;
                    // The eye climbs a fifth of a cell in front of each end's
                    // ladder, clear of its rungs and inside its hatch.
                    const lc = src ? [(src[0] + 0.5) * sc, (src[1] + 0.5) * sc] : [state.camera.x, state.camera.z];
                    const bx = state.camera.x - lc[0], bz = state.camera.z - lc[1], bl = Math.hypot(bx, bz);
                    const ladderAt = bl > 0.01
                        ? [lc[0] + bx / bl * 0.2 * sc, lc[1] + bz / bl * 0.2 * sc]
                        : [lc[0] - Math.sin(state.camera.yaw) * 0.2 * sc, lc[1] + Math.cos(state.camera.yaw) * 0.2 * sc];
                    // A great hall's ladder stands in the open under its gallery.
                    const hall = ends && ends.high[0] === ends.low[0] && ends.high[1] === ends.low[1] - 1;
                    state.climb = {
                        from: { ...state.camera },
                        ladder: hall ? [(ends.low[0] + 0.5) * sc, (ends.low[1] + 0.34) * sc] : ladderAt,
                        face: 0,
                        to: { ...nextCam },
                        exit: [nextCam.x - Math.sin(nextCam.yaw) * 0.2 * sc, nextCam.z + Math.cos(nextCam.yaw) * 0.2 * sc],
                        up: !ends || src === ends.low,
                        start: state.time,
                    };
                    if (state.levels.length > 1) {
                        // Between levels the ladder goes straight up through the
                        // floor, and is climbed in sight all the way.
                        const up = nextCam.y > state.camera.y;
                        const low = Math.round((Math.min(nextCam.y, state.camera.y) - 1.6) / STOREY);
                        const side = ladderSide(levelMaps(rows, state.levels)[low] || rows, at[0], at[1]);
                        const [dx, dz] = [[0, -1], [1, 0], [0, 1], [-1, 0]][side];
                        Object.assign(state.climb, { up, face: [0, Math.PI / 2, Math.PI, -Math.PI / 2][side],
                            ladder: [(at[0] + 0.5 + dx * 0.12) * sc, (at[1] + 0.5 + dz * 0.12) * sc] });
                    }
                } else if (mapChanged) {
                    state.climb = null;
                }
                state.targetCamera = nextCam;
                if ((mapChanged || jump > 4.2) && !state.climb) {
                    state.camera = { ...nextCam };
                }
            }
            if (light && light.length >= 7) state.sceneLight = light;
            if (typeof room === "number") state.room = room;
            // A leak come or gone on a camera-only scene, or somebody who walks
            // about: build the floor with as many as there are.
            const walkKey = walkersKey(state.walkers, state.townPlaces);
            if (state.device && state.currentRows && !state.kind.startsWith("battle") &&
                (leakKey !== (state.leakKey || 0) || walkKey !== (state.walkKey || ""))) {
                try {
                    setMesh(buildMesh(gridNow()));
                    state.leakKey = leakKey;
                    state.walkKey = walkKey;
                } catch (buildErr) {
                    console.error("vaultfall: rebuild failed", buildErr);
                }
            }
        }
        if (state.climb) {
            const cc = climbCamera(state.climb, state.time);
            if (cc) {
                state.camera = { ...cc.camera };
                state.fade = cc.fade;
                return;
            }
            state.climb = null;
            state.fade = 0;
            if (state.targetCamera) state.camera = { ...state.targetCamera };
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

// A hero's move, in seconds, and when in it the blow lands: the clips of
// scripts/build_clips.py are made to these.
const SWING = 0.72, LAND = 0.30;
// And when a monster's does.
const FOE_LAND = 0.21;

const GOLD_SPARKS = ["#fff0a8", "#ffd45e", "#e09a2c"], HEAL_SPARKS = ["#c8ffe0", "#6bffb0", "#2fae74"],
    HURT_SPARKS = ["#ff8a6a", "#e0301c", "#8c1410"];
// The sparks of a move, from its light's colour: that, paler, and white-hot.
function sparkColours(tint) {
    if (!tint) return ["#fff3d6", "#ffc85a", "#ff8c42"];
    const top = Math.max(...tint, 0.01);
    const at = (k) => "#" + tint.map((v) => Math.round(255 * Math.min(1, v / top * (1 - k) + k)).toString(16).padStart(2, "0")).join("");
    return [at(0), at(0.4), at(0.8)];
}
// How long after a skill what it became with another's is seen (JOINSHOW, vaultfall.b).
const JOIN = 0.45;

// What is on its way: blows let go, and those they reach.  Those that are due
// are done, or all of them, when the next turn is upon them.
function settle(all = false) {
    for (let k = 0; k < state.hits.length;) {
        if (!all && state.hits[k].at > state.time) { k++; continue; }
        const { land } = state.hits.splice(k, 1)[0];
        if (all || (state.kind && state.kind.startsWith("battle"))) land();
    }
}

// Per-frame Blender clip playback: sample each registered instance's clip
// and upload its 8 bone matrices for the tag-20 vertex path.
function updateBoneMats(time) {
    if (!state.boneBuffer) return;
    const data = new Float32Array(MAX_ANIM_INSTANCES * 14 * 16);
    for (let i = 0; i < MAX_ANIM_INSTANCES * 14; i++) data[i * 16 + 0] = 1, data[i * 16 + 5] = 1, data[i * 16 + 10] = 1, data[i * 16 + 15] = 1;
    const fxAge = time - (state.fx ? state.fx.startTime : -10);
    let partySeen = -1;
    for (let idx = 0; idx < animInstances.length && idx < MAX_ANIM_INSTANCES; idx++) {
        const inst = animInstances[idx];
        if (inst.kind === "mech") {
            // Levers, seals and secret walls: rigid bones from mechanisms.js.
            const ms = mechBones(inst, time);
            for (let b = 0; b < ms.length && b < 14; b++) data.set(ms[b], (idx * 14 + b) * 16);
            continue;
        }
        if (inst.kind === "leak") {
            const ms = leakBones(inst, (state.leaks || []).map(([x, z]) => [x * GRID_CELL, z * GRID_CELL]), time);
            ms.forEach((m, b) => data.set(m, (idx * 14 + b) * 16));
            continue;
        }
        if (inst.kind === "omen") {
            const ms = omenBones(inst, time);
            for (let b = 0; b < ms.length && b < 14; b++) data.set(ms[b], (idx * 14 + b) * 16);
            continue;
        }
        const mesh = inst.mesh;
        if (!mesh || !mesh.clips) continue;
        let clipName = "idle", ct = time + (inst.phase || 0), loop = true;
        let walk = null, before = null;	// what a walker does, and did before it
        // Who acts steps out of the line to do it, and back again.
        let step = 0, aside = 0;
        // How far into its move it is from standing.
        let ease = 1;
        if (inst.kind === "party") {
            partySeen++;
            const acts = state.fx && state.fx.type > 0 && state.fx.pslot === partySeen;
            const actAge = acts ? fxAge + LAND : -1;
            // The acting member swings on the battle stage:
            // weapon clips by family, a cast raise for arts.
            const turn = acts ? throwing(actAge, SWING, LAND, flightOf(String(state.fx.move))) : null;
            if (turn && actAge >= 0 && actAge < turn.end && mesh.clips.attack) {
                clipName = moveClip(state.fx.move) ||
                    ({ 1: "attack", 5: "brace" })[state.fx.type] || "cast";
                if (!mesh.clips[clipName]) clipName = "attack";
                ct = turn.at; loop = false;
                // Archers and casters need not walk up to their mark.
                const far = staysBack(clipName);
                const k = stageStep(turn.at, SWING);
                step = (far ? -0.5 : -1.5) * k;
                // The rest close with the one they strike.
                if (!far && (state.fx.type === 1 || state.fx.struck.length)) aside = Math.max(-1.6, Math.min(1.6, (state.fx.tx - inst.mx) * 0.55)) * k;
                ease = Math.min(1, actAge / 0.10, (turn.end - actAge) / 0.14);
            }
        }
        if (inst.kind === "party" && state.fx && state.fx.foe && state.fx.heroes[partySeen] > 0 &&
            fxAge >= FOE_LAND && fxAge < FOE_LAND + 0.42 && mesh.clips.hit) {
            const k = (fxAge - FOE_LAND) / 0.42;
            clipName = "hit"; ct = k * mesh.clips.hit.duration; loop = false;
            ease = Math.min(1, k / 0.1, (1 - k) / 0.25);
        }
        if (inst.kind === "battle") {
            // One that dissolves holds the pose the blow left it in.
            const falls = fxAge >= 0 && state.fx && state.fx.n === (state.stage || []).length &&
                state.fx.fell?.some((x) => Math.abs(inst.mx - x) < 0.01);
            if (falls && mesh.clips.hit) {
                const own = fxAge - struckAt(state.fx, inst.mx);
                if (own >= 0) { clipName = "hit"; ct = Math.min(own / 0.42, 0.5) * mesh.clips.hit.duration; loop = false; }
            } else if (state.fx && state.fx.type > 0 && fxAge >= 0) {
                const own = fxAge - struckAt(state.fx, inst.mx);
                if (!state.fx.foe && !state.fx.whiff && own >= 0 && own < 0.42 && mesh.clips.hit && (state.fx.struck?.length
                    ? state.fx.struck.some((x) => Math.abs(inst.mx - x) < 0.01)
                    : Math.abs(inst.mx - state.fx.tx) < 0.01)) {
                    clipName = "hit"; ct = (own / 0.42) * mesh.clips.hit.duration; loop = false;
                    ease = Math.min(1, own / 0.04, (0.42 - own) / 0.10);
                } else if (state.fx.attackers && state.fx.attackers.length > 0) {
                    const rel = fxAge - state.fx.lead;
                    const slot = Math.floor(rel / 0.50), slotAge = rel - slot * 0.50;
                    if (rel >= 0 && slot < state.fx.attackers.length &&
                        Math.abs(inst.mx - state.fx.attackers[slot]) < 0.01)
                        step = 0.8 * stageStep(slotAge, 0.50);
                    if (rel >= 0 && slot < state.fx.attackers.length && slotAge < 0.48 &&
                        Math.abs(inst.mx - state.fx.attackers[slot]) < 0.01 && mesh.clips.attack) {
                        // The swing matches the weapon family:
                        // blades slash, spears thrust, mauls
                        // smash, bows shoot, staves cast.
                        const fam = String(state.fx.move || "").toLowerCase();
                        clipName = ({ maul: "smash", axe: "smash", "bell-mace": "smash",
                            spear: "thrust", rapier: "thrust", knives: "thrust",
                            bow: "shoot", staff: "cast", wand: "cast",
                            orb: "cast", handbell: "cast", censer: "attack",
                            "chime-staff": "cast" })[fam] || "attack";
                        if (!mesh.clips[clipName]) clipName = "attack";
                        ct = (slotAge / 0.48) * mesh.clips[clipName].duration; loop = false;
                        ease = Math.min(1, slotAge / 0.08, (0.48 - slotAge) / 0.10);
                    }
                }
            }
        } else if (inst.kind === "npc" && inst.walker !== undefined && mesh.clips.walk) {
            const w = (state.walkers || []).find((o) => o.n === inst.walker);
            const dt = Math.min(0.1, Math.max(0, time - (updateBoneMats._last ?? time)));
            const cell = state.worldScale || 1;
            const stray = !!mesh.clips.adrift;
            const goal = !w ? { x: inst.wx, z: inst.wz } : stray ? strayGoal(pendingDungeonGrid?.rows || [], w, cell)
                : { x: (w.x + 0.5) * cell, z: (w.y + 0.5) * cell };
            stroll(inst, goal, cell, state.camera, dt);
            walk = stepAside(inst, inst._x, inst._z, state.camera.x, state.camera.z, dt);
            // Their feet go by the way they have come, so feet and ground stay in step.
            clipName = "walk";
            ct = inst._dist / (0.73 * (mesh.height || 1) * (inst.scale || 1)) * mesh.clips.walk.duration;
            ease = inst._gait;
            if (stray) {
                const now = strayClip(inst, w ? w.way : "o", time);
                clipName = now.does; ease = now.ease;
                if (clipName === "adrift") ct = inst._ct = inst._dist / (0.73 * (mesh.height || 1) * (inst.scale || 1)) * mesh.clips.adrift.duration;
                else ct = now.age;
                loop = clipName !== "startle";
                if (now.was) before = sampleClipBones(mesh, now.was[0], now.was[1], now.was[0] !== "startle");
            }
        }
        let bones = sampleClipBones(mesh, clipName, ct, loop);
        if (!bones) continue;
        if (ease < 1)
            bones = blendBones(before || sampleClipBones(mesh, "idle", time + (inst.phase || 0)), bones, Math.max(0, ease));
        if (inst.kind === "party" && inst.holds && bones.length > 7) {
            const at = loop || clipName === "hit" ? -1 : ct / SWING;
            turnBone(bones[7], handOf(mesh), carry(inst.holds, at));
            // It is out of the hand for as long as it is seen to fly.
            inst.away = state.fx && state.fx.type > 0 && !state.fx.foe && state.fx.pslot === partySeen &&
                away(state.fx.move, fxAge);
        }
        let yaw, C, s;
        if (inst.kind === "battle") {
            yaw = [1, 0, 0, 0, 1, 0, 0, 0, 1]; C = [inst.mx, inst.my || 0, inst.mz]; s = inst.es;
        } else if (inst.kind === "party") {
            // The party bake turns each member 180 degrees to
            // face the enemy line: the same turn about the slot.
            yaw = [-1, 0, 0, 0, 1, 0, 0, 0, -1]; C = [inst.mx, 0, inst.mz]; s = inst.es;
        } else {
            const cy = Math.cos(inst.yaw), sy = Math.sin(inst.yaw);
            yaw = [cy, 0, sy, 0, 1, 0, -sy, 0, cy]; C = [inst.wx, inst.wy || 0, inst.wz]; s = inst.scale;
        }
        const nbones = Math.min(14, bones.length);
        for (let b = 0; b < nbones; b++) {
            const off = (idx * 14 + b) * 16;
            // The bones turn about where the model was baked; a step
            // forward then carries all of them alike.
            writeBoneMatrix(data, off, yaw, C, s, bones[b]);
            data[off + 12] += aside;
            data[off + 14] += step;
            // What has been thrown is not in the hand.
            if (b === 7 && inst.away) data.fill(0, off, off + 12);
            if (walk) {
                // Turned about where they were built, and set down where they are.
                const cy = Math.cos(inst._yaw), sy = Math.sin(inst._yaw);
                const P = new Float32Array([cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0,
                    inst._x + walk[0] - (cy * inst.wx + sy * inst.wz), 0,
                    inst._z + walk[1] - (cy * inst.wz - sy * inst.wx), 1]);
                const W = mat4Multiply(P, data.subarray(off, off + 16));
                data.set(W, off);
            }
        }
    }
    updateBoneMats._last = time;
    state.device.queue.writeBuffer(state.boneBuffer, 0, data);
    state.boneData = data;
}

// The animation slots of the heroes, or the town's people, whose capes or skirts are cloth.  When they, or what
// they wear, are others than before, the stage's cloth is hung anew.
function capedPeople() {
    if (!state.nedo || !state.nedo.ready || !(state.kind === "town" || state.kind.startsWith("battle"))) return [];
    const slots = [];
    animInstances.forEach((a, slot) => { if (a.cape && slot < MAX_ANIM_INSTANCES) slots.push(slot); });
    const key = slots.map((s) => [s, animInstances[s].cape.x, animInstances[s].cape.part, ...animInstances[s].cape.colors[0]].join()).join(";");
    if (key !== (state.capeKey || "")) {
        state.capeKey = key;
        state.nedo.setClothPieces([...(state.stagePieces || []), ...slots.map((s) => {
            const cape = animInstances[s].cape;
            cape.mid = null;
            return { cape, cols: cape.cols, rows: cape.rows, mass: 0.04, matId: 15, seed: 0.1 + s * 0.05 };
        })]);
    }
    return slots;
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
        const { first = 0, last = 0 } = state.fx;
        if (fxAge < last + 0.42 && !state.fx.foe) {
            // From the first it reaches to the last.
            fxActive = fxAge >= first;
            fxType = fxActive ? state.fx.type : 0;
            fxProg = Math.max(0, fxAge - first) / (last - first + 0.42);
        } else if (state.fx.attackers && state.fx.attackers.length > 0) {
            const rel = fxAge - state.fx.lead;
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
    const shake = calm() ? 0 : state.trauma * state.trauma;
    const shakeX = shake > 0.0005 ? Math.sin(time * 47.0) * 0.14 * shake : 0;
    const shakeY = shake > 0.0005 ? Math.sin(time * 61.0 + 1.3) * 0.11 * shake : 0;
    // Subtle walking head-bob arch when stepping between cells
    const bobY = state.stepBob > 0.001 ? Math.sin(state.stepBob * Math.PI) * 0.065 : 0;
    const eye = [c.x + shakeX, c.y + shakeY + bobY, c.z];
    // A blow pushes the view in, and a little toward whom it struck.
    const push = state.kind.startsWith("battle") && !calm() ? punch(time - state.punch.at) * state.punch.force : 0;
    const yaw = c.yaw + push * 0.35 * Math.atan2(state.punch.x - c.x, c.z - state.punch.z);
    const forward = vec3Normalize([
        Math.sin(yaw) * Math.cos(c.pitch),
        Math.sin(c.pitch),
        -Math.cos(yaw) * Math.cos(c.pitch),
    ]);
    const right = vec3Normalize(vec3Cross(forward, [0, 1, 0]));
    const up = vec3Cross(right, forward);
    const center = [eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]];
    const fovY = Math.PI / 3 * (1 - 0.16 * push);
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
    const ruin = state.kind === "ruin" || state.kind.startsWith("battle-ruin");
    const pens = state.kind === "pens" || state.kind.startsWith("battle-pens");
    const outdoor = town || trail;
    const sceneMode = town ? 1 : trail ? 2 : 0;

    // The town at dusk: a low sun out of the west, so the streets lie in
    // long shadow and its lamps carry the warmth.
    const sunDir = town ? vec3Normalize([0.82, 0.24, 0.30])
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
    state.lightViewProj = Array.from(lightViewProj);

    const data = new Float32Array(160);
    // The monsters on the stage: struck, dissolving, how tall.
    if (state.kind.startsWith("battle"))
        foeMarks(state.fx, state.stage || [], fxAge).forEach((m, i) => data.set(m, 124 + i * 4));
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
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 1.15;
        data[52] = 1.0; data[53] = 0.60; data[54] = 0.36; // sunColor: amber, low
        data[56] = 0.10; data[57] = 0.14; data[58] = 0.30; data[59] = 0.44; // skyTop + hemiStrength: the shaded side of a street is dusk, not night
        data[60] = 0.64; data[61] = 0.44; data[62] = 0.42; data[63] = 0.040; // skyHorizon (rose) + fogDensity
        data[64] = 0.32; data[65] = 0.32; data[66] = 0.38; data[67] = 0.16; // fogColor (blue mist) + heightFalloff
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
    } else if (ruin) {
        // The buried works (depth 4): cold lamp light on pale alloy, a
        // still, thin air, darker than the floors above.
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 0.0;
        data[52] = 0.62; data[53] = 0.96; data[54] = 0.88;
        data[56] = 0.06; data[57] = 0.09; data[58] = 0.10; data[59] = 0.50;
        data[60] = 0.07; data[61] = 0.10; data[62] = 0.10; data[63] = 0.070;
        data[64] = 0.016; data[65] = 0.030; data[66] = 0.030; data[67] = 0.08;
    } else if (pens) {
        // The lower pens: the vats' warm amber in a close, damp air,
        // brown-dark where no vat is lit.
        data[48] = sunDir[0]; data[49] = sunDir[1]; data[50] = sunDir[2]; data[51] = 0.0;
        data[52] = 1.0; data[53] = 0.64; data[54] = 0.32;
        data[56] = 0.10; data[57] = 0.07; data[58] = 0.05; data[59] = 0.46;
        data[60] = 0.12; data[61] = 0.08; data[62] = 0.06; data[63] = 0.090;
        data[64] = 0.040; data[65] = 0.026; data[66] = 0.018; data[67] = 0.10;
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
    // Below ground, the burden sealed on this floor sets the air.
    const air = !town && !trail ? BURDEN_AIR[state.burden] : null;
    // The burden's own motes (shaders.js particles): which burden, 1-based.
    data[122] = state.renderWidth || 1;
    data[123] = state.renderHeight || 1;
    data[121] = (profile.lite ? 1 : 0) + ((state.levels || []).length > 1 ? 2 : 0);
    data[120] = air && !state.kind.startsWith("battle") ? BURDEN_SLUGS.indexOf(state.burden) + 1 : 0;
    // Ash falls in a town whose well has gone to ash (the Ash Parliament's motes).
    if (town && state.motes === "ash") data[120] = BURDEN_SLUGS.indexOf("ash-parliament") + 1;
    if (air) {
        data[56] = air.sky[0]; data[57] = air.sky[1]; data[58] = air.sky[2]; data[59] = air.hemi;
        data[60] = air.horizon[0]; data[61] = air.horizon[1]; data[62] = air.horizon[2]; data[63] = air.density;
        data[64] = air.fog[0]; data[65] = air.fog[1]; data[66] = air.fog[2];
    }

    // However dark its air, a floor can be made out (burdens.js DIMMEST).
    const dimmest = DIMMEST[state.kind === "abyss" ? "abyss" : cistern ? "cistern" : ruin ? "ruin" : pens ? "pens" : vault ? "vault" : "pale"];
    if (!town && !trail && !state.kind.startsWith("battle")) {
        const hemi = data[59] || 1;
        data.set(dimAtLeast([data[56], data[57], data[58]], dimmest.above / hemi), 56);
        data.set(dimAtLeast([data[60], data[61], data[62]], dimmest.around / hemi), 60);
        data.set(dimAtLeast([data[64], data[65], data[66]], dimmest.far), 64);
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
                range: isBattle ? 12.0 : 6.5,
                color: playerCol,
                intensity: isBattle ? 3.0 : dimmest.carry,
                flicker: true,
            });
            // A light on the monsters' fronts: the room's own lamps are behind them.
            if (isBattle) lights.push({
                pos: [0, 4.4, 1.6], range: 16.0, color: [1.0, 0.94, 0.86], intensity: 9.0, flicker: false,
            });
        }
        // Whoever is lost here has a small lamp by them, to be seen by from afar.
        // It has the place of the furthest torch, not of a candle by the party.
        const carried = lights.length;
        for (const a of isBattle ? [] : animInstances)
            if (a.walker !== undefined && a._x !== undefined && a.mesh.clips.adrift && Math.hypot(a._x - c.x, a._z - c.z) < 15)
                lights.push({ pos: [a._x + 0.55 * Math.sin(a._yaw), 1.25, a._z + 0.55 * Math.cos(a._yaw)], range: 4.2, color: [1.0, 0.74, 0.38], intensity: 2.4, flicker: true });
        // A torch an omen has put out gives no light (omens.js snuff).
        const om = state.omenLight;
        const nearT = (state.torches || [])
            .map((t, i) => ({ t, d: awayOf(t, c), k: om && om.torch.has(i) ? om.torch.get(i) : 1 }))
            .filter((x) => x.d < 11 && x.k > 0.02)
            .sort((a, b) => a.d - b.d)
            .slice(0, 4 - (lights.length - carried));
        const torchCol = state.torchColour ? state.torchColour
            : cistern ? [0.34, 0.82, 1.0]
            : vault ? [1.0, 0.34, 0.10]
            : [1.0, 0.52, 0.16];
        for (const item of nearT) {
            const t = item.t;
            lights.push({
                pos: [t[0], t[1], t[2]],
                range: 6.2,
                color: torchCol,
                intensity: 2.35 * item.k,
                flicker: true,
            });
        }
        // The nearest lanterns (portals, levers, a burden's candles and
        // glows) take the slots that are left.
        const nearL = (state.lanterns || [])
            .map((l, i) => ({ l, d: awayOf(l, c), k: om && om.lantern.has(i) ? om.lantern.get(i) : 1 }))
            .filter((x) => x.d < (x.l[8] || x.l[7] || 12))
            .sort((a, b) => a.d - b.d);
        // A hall's great fire is seen by from all over it, so it has its place first.
        // Two of them, in a hall so tall that it has more.
        const fires = nearL.filter((x) => x.l[7]).slice(0, 2);
        if (fires.length) {
            nearL.unshift(...fires.map((f) => nearL.splice(nearL.indexOf(f), 1)[0]));
            lights.length = Math.min(lights.length, 6 - fires.length);
        }
        for (const { l, k } of nearL) {
            if (lights.length >= 6) break;
            {
                lights.push({
                    pos: [l[0], l[1], l[2]],
                    range: l[7] || 7.0,
                    color: l.length >= 7 ? [l[3], l[4], l[5]] : [0.35, 0.62, 1.0],
                    intensity: (l.length >= 7 ? l[6] : 3.0) * k,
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

    data.set(state.fx && state.fx.tint || [1.0, 0.7, 0.35], 156);
    if (fxActive) {
        const env = Math.sin(fxProg * Math.PI);
        const fxCol = state.fx.tint ? state.fx.tint : fxType === 1 ? [1.0, 0.88, 0.55]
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
    // The profile's cap: leave this turn to the game and the player's input.
    if (profile.fps && now - state.lastFrame < 1000 / profile.fps - 4) return;

    const dt = Math.min((now - state.lastFrame) / 1000, 0.05);
    // A device that cannot keep up goes down a profile, unless the player
    // chose the one it is in.
    if (!profileChosen && state.driven && state.indexCount > 0 &&
        governor.frame((now - state.lastFrame) / 1000)) {
        const lower = nextLower(profileName);
        if (lower) setProfile(lower);
    }
    state.lastFrame = now;
    state.time += dt;
    settle();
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

    if (state.shop) {
        renderRoom();
        return;
    }

    if (!state.vertexBuffer || state.indexCount === 0 || (state.waitForScene && !state.driven)) {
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

    // On a burden's floor, and nowhere else, something is heard far off.
    sfx.listen(state.time, state.shop || /^(town|trail|title|battle|victory|gameover)/.test(state.kind || "title")
        ? "" : state.burden);
    // The burden's omens: what the party's coming near sets off.
    if (animInstances.some((a) => a.kind === "omen")) {
        const cam = state.camera;
        state.omenLight = stepOmens(state.omenSeen, animInstances, state.time,
            { x: cam.x, z: cam.z, fx: Math.sin(cam.yaw), fz: -Math.cos(cam.yaw) });
        for (const name of state.omenLight.sounds) sfx.play(name);
    } else state.omenLight = null;
    writeUniforms(state.time);
    updateBoneMats(state.time);
    state.device.queue.writeBuffer(state.postUniform, 0,
        new Float32Array([state.pixelScale, state.fade || 0, 0, 0]));

    const encoder = state.device.createCommandEncoder();

    // NeDO (113K-param Neural Deformable Optimizer) WebGPU Compute Cloth Step
    // Ambient cloth steps at 30Hz everywhere (double dt on step
    // frames): banners and capes do not need 60Hz updates, and
    // it halves the cloth cost in battle too.
    const caped = capedPeople();
    if (state.nedo && state.nedo.scene) {
        state.nedoTick = (state.nedoTick || 0) + 1;
        const isTownBanners = state.kind === "town";
        const isOutdoor = isTownBanners || state.kind === "trail" ||
            state.kind.startsWith("battle-trail");
        const fxAge = state.time - (state.fx ? state.fx.startTime : -10);
        const fxBlast = (state.fx && state.fx.type > 0 && !state.fx.foe && fxAge >= 0 && fxAge < 0.42)
            ? 85.0 * Math.sin((fxAge / 0.42) * Math.PI)
            : 0.0;
        // Two cloth tiers.  The intro showcase (first town
        // entry off the title) runs the full solver every frame
        // on the hero banner.  Ordinary play is the smooth tier:
        // two iterations, stepped every frame outdoors.
        // Underground there is no wind to step for at all:
        // still cloth steps every other frame, and only a spell
        // blast hurries it back up.
        const showcase = state.kind === "town" &&
            state.time < (state.showcaseUntil || 0);
        if (state.showcaseUntil && !showcase && state.kind === "town") {
            state.showcaseUntil = 0;
            if (state.clothPlayPieces) {
                state.nedo.setClothPieces(state.stagePieces = state.clothPlayPieces);
                state.capeKey = null;
            }
        }
        // A cape keeps up with a hero who moves.
        const acting = caped.length > 0 && fxAge >= 0 && fxAge < 1.6;
        const stepDue = acting || (showcase || isOutdoor || fxBlast > 0) ? true
            : (state.nedoTick & 1) === 0;
        if (stepDue) {
            const gustSweep = 1.0 + 0.55 * Math.sin(state.time * 0.72);
            const wind = isTownBanners
                ? [0.7 * gustSweep, 0.1, 1.0 * gustSweep]     // enough to stir a banner, and leave its emblem to be read
                : isOutdoor
                    ? [5.4 * gustSweep, 0.55, -7.8 * gustSweep]
                    : [0, 0, 0];
            const blast = [state.fx ? state.fx.tx : 0, 1.4, state.fx ? state.fx.tz : -1.2, fxBlast];
            const iters = showcase ? 5 : fxBlast > 0 || acting ? 3 : 2;
            state.nedo.setWearers(caped.map((s) => wear(animInstances[s].cape, state.boneData, s)));
            state.nedo.step(encoder,
                dt * ((acting || showcase || isOutdoor || fxBlast > 0) ? 1 : 2),
                state.time, wind, blast, iters);
        }
    }

    // 0. Directional shadow map pass (outdoor scenes cast real shadows)
    // A held map is drawn again only when the light's view or the mesh changes.
    const outdoorShadow = state.kind === "town" || state.kind === "trail" || state.kind.startsWith("battle-trail");
    const lightKey = profile.shadowHeld && outdoorShadow ? state.lightViewProj.map((v) => v.toFixed(3)).join() : "";
    if (outdoorShadow && (!profile.shadowHeld || state.shadowStale || lightKey !== state.shadowKey)) {
        state.shadowKey = lightKey;
        state.shadowStale = false;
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
    scenePass.setBindGroup(2, state.texBindGroup);
    scenePass.setVertexBuffer(0, state.vertexBuffer);
    scenePass.setVertexBuffer(1, state.skinBuffer);
    scenePass.setIndexBuffer(state.indexBuffer, "uint32");
    scenePass.drawIndexed(state.indexCount);
    // The creatures' ink line, over the same buffers.
    if (state.inkCount > 0) {
        scenePass.setPipeline(state.inkPipeline);
        scenePass.setIndexBuffer(state.inkBuffer, "uint32");
        scenePass.drawIndexed(state.inkCount);
    }
    scenePass.setPipeline(state.scenePipeline);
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
    if (state.battleOverlay) {
        const cell = state.worldScale || 1;
        // not through the floor, to a party up on another level
        const marks = !state.kind.startsWith("battle") && state.currentRows && state.camera.y < 3.2
            ? talkMarks([...(state.townPlaces || []), ...strollers(cell)], state.currentRows, state.camera.x / cell, state.camera.z / cell)
                .map((m) => ({ wx: m.x * cell, wy: 1.9, wz: m.z * cell }))
            : [];
        state.battleOverlay.render(dt, state.lastViewProj, marks);
    }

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
                ` · ${profileName}` + (state.driven ? " · VM scene" : "");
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
