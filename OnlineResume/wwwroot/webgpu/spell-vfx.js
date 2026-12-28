// Modular WebGPU Spell VFX:
// 1) Translucent additive NeDO magical silk cloth ribbons
// 2) Instanced 3D Blender-sculpted musical notes (eighth, beamed, treble clef) for Bellringer spells

const VERTEX_BUFFER_LAYOUT = [{
    arrayStride: 64,
    attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x2" },
        { shaderLocation: 3, offset: 32, format: "float32x4" },
        { shaderLocation: 4, offset: 48, format: "float32x4" },
    ],
}];

// ---------------------------------------------------------------- Translucent NeDO Spell Cloth

const SPELL_CLOTH_WGSL = /* wgsl */`
struct Globals {
    viewProj: mat4x4f,
    lightViewProj: mat4x4f,
    camPos: vec4f,
    camForward: vec4f,
    camRight: vec4f,
    camUp: vec4f,
    sunDir: vec4f,
    sunColor: vec4f,
    skyTop: vec4f,
    skyHorizon: vec4f,
    fogColor: vec4f,
    lights: array<vec4f, 12>,
    fx: vec4f,
};
@group(0) @binding(0) var<uniform> g: Globals;

struct VSIn {
    @location(0) pos: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec4f,
    @location(4) mat: vec4f,
};

struct VSOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec4f,
    @location(4) mat: vec4f,
};

@vertex
fn vsSpell(i: VSIn) -> VSOut {
    var o: VSOut;
    o.world = i.pos;
    o.normal = normalize(i.normal);
    o.uv = i.uv;
    o.color = i.color;
    o.mat = i.mat;
    o.clip = g.viewProj * vec4f(i.pos, 1.0);
    return o;
}

@fragment
fn fsSpell(v: VSOut) -> @location(0) vec4f {
    let time = g.camPos.w;
    let viewDir = normalize(g.camPos.xyz - v.world);
    let n = normalize(v.normal);
    let ndotv = abs(dot(n, viewDir));
    let fresnel = pow(1.0 - ndotv, 2.0);

    // Feathered silk edges so ribbons dissolve softly into air
    let edgeU = smoothstep(0.0, 0.22, v.uv.x) * smoothstep(1.0, 0.78, v.uv.x);
    let edgeV = smoothstep(0.0, 0.14, v.uv.y) * smoothstep(1.0, 0.68, v.uv.y);
    let feather = edgeU * edgeV;

    // Flowing harmonic energy ribbons + shimmering weave
    let flow1 = 0.5 + 0.5 * sin(v.uv.y * 16.0 - time * 8.5 + v.uv.x * 5.0 + v.mat.z * 6.0);
    let flow2 = 0.5 + 0.5 * sin(v.uv.x * 20.0 + time * 5.0 - v.uv.y * 9.0);
    let shimmer = mix(0.65, 1.35, flow1 * 0.65 + flow2 * 0.35);

    // High transparency core, luminous silk Fresnel rim
    let alpha = clamp(feather * (0.16 + fresnel * 0.38 + flow1 * 0.14), 0.0, 0.62);
    let glow = v.color.rgb * (1.25 + fresnel * 1.45) * shimmer;
    return vec4f(glow, alpha);
}
`;

export function createSpellClothPipeline(device, sceneBindGroupLayout) {
    const module = device.createShaderModule({ code: SPELL_CLOTH_WGSL });
    return device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [sceneBindGroupLayout] }),
        vertex: { module, entryPoint: "vsSpell", buffers: VERTEX_BUFFER_LAYOUT },
        fragment: {
            module,
            entryPoint: "fsSpell",
            targets: [{
                format: "rgba16float",
                blend: {
                    color: { srcFactor: "src-alpha", dstFactor: "one", operation: "add" },
                    alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
                },
            }],
        },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
    });
}

export function triggerSpellCloth(nedoSpell, ftype, targetX, time) {
    if (!nedoSpell) return null;
    if (ftype === 8) {
        // Bellringer: rising golden harmonic canopy + swirling violet resonance vortex
        nedoSpell.setClothPieces([
            {
                shape: "canopy", pinMode: "none",
                x: targetX, y: 0.75, z: -1.15, w: 2.1, h: 2.1, arc: 0.65, liftSpeed: 2.2,
                color: [1.0, 0.84, 0.28], cols: 7, rows: 7, seed: 1.4, mass: 0.06,
            },
            {
                shape: "vortex", pinMode: "inner",
                x: targetX, y: 0.35, z: -1.15, w: 0.42, h: 1.85,
                innerRadius: 0.48, outerRadius: 1.18, turns: 1.75, swirlSpeed: 6.4,
                color: [0.74, 0.42, 1.0], cols: 10, rows: 4, seed: 2.7, mass: 0.06,
            },
        ]);
        return { expireAt: time + 0.9, impulse: { cx: targetX, cy: 1.4, cz: -1.15, strength: 13.0, radius: 4.5 } };
    }
    if (ftype === 2) {
        // Emberwright Fire: swirling flame cyclone + expanding horizontal ground fire ring
        nedoSpell.setClothPieces([
            {
                shape: "vortex", pinMode: "none",
                x: targetX, y: 0.25, z: -1.15, w: 0.48, h: 1.95,
                innerRadius: 0.38, outerRadius: 1.12, turns: 1.85, swirlSpeed: 7.5,
                color: [1.0, 0.44, 0.12], cols: 10, rows: 4, seed: 3.1, mass: 0.05,
            },
            {
                shape: "ring", pinMode: "none",
                x: targetX, y: 0.42, z: -1.15,
                innerRadius: 0.32, outerRadius: 1.45, arc: 0.28, radialSpeed: 3.8, swirlSpeed: 4.2,
                color: [1.0, 0.80, 0.24], cols: 10, rows: 4, seed: 4.2, mass: 0.05,
            },
        ]);
        return { expireAt: time + 0.85, impulse: { cx: targetX, cy: 1.35, cz: -1.15, strength: 18.0, radius: 4.2 } };
    }
    if (ftype === 3) {
        // Wayfarer/Warden Arcane: twin counter-sweeping horizontal/diagonal plasma whips
        nedoSpell.setClothPieces([
            {
                shape: "whip", pinMode: "leading",
                x: targetX - 0.65, y: 1.55, z: -1.10, w: 2.15, h: 0.48,
                yaw: 0.25, pitch: 1.15, roll: 0.42, vel: [5.5, 0.8, 0.4],
                color: [0.68, 0.28, 1.0], cols: 8, rows: 4, seed: 5.0, mass: 0.06,
            },
            {
                shape: "whip", pinMode: "leading",
                x: targetX + 0.65, y: 1.25, z: -1.20, w: 2.15, h: 0.48,
                yaw: Math.PI - 0.25, pitch: 1.15, roll: -0.42, vel: [-5.5, 1.1, -0.4],
                color: [0.28, 0.86, 1.0], cols: 8, rows: 4, seed: 6.1, mass: 0.06,
            },
        ]);
        return { expireAt: time + 0.85, impulse: { cx: targetX, cy: 1.4, cz: -1.15, strength: 15.0, radius: 4.2 } };
    }
    if (ftype === 4) {
        // Heal / Sanctuary: horizontal emerald-gold aurora canopy billowing gently upward
        nedoSpell.setClothPieces([
            {
                shape: "canopy", pinMode: "none",
                x: 0.0, y: 0.55, z: -0.35, w: 2.35, h: 1.95, arc: 0.68, liftSpeed: 2.8,
                color: [0.30, 0.98, 0.62], cols: 7, rows: 7, seed: 7.0, mass: 0.05,
            },
        ]);
        return { expireAt: time + 0.9, impulse: { cx: 0.0, cy: 1.3, cz: -0.35, strength: 10.0, radius: 3.8 } };
    }
    if (ftype === 1) {
        // Physical attack: crisp horizontal shockwave ring bursting outward from impact
        nedoSpell.setClothPieces([
            {
                shape: "ring", pinMode: "none",
                x: targetX, y: 1.15, z: -1.08,
                innerRadius: 0.22, outerRadius: 1.15, arc: 0.16, radialSpeed: 4.8, swirlSpeed: 1.6,
                color: [1.0, 0.92, 0.72], cols: 8, rows: 4, seed: 9.2, mass: 0.05,
            },
        ]);
        return { expireAt: time + 0.65, impulse: { cx: targetX, cy: 1.2, cz: -1.10, strength: 16.0, radius: 3.5 } };
    }
    return null;
}

// ---------------------------------------------------------------- Instanced 3D Blender Musical Notes

const MAX_NOTES = 32;
const NOTE_FILES = ["note_eighth", "note_beamed", "note_clef"];

const NOTE_WGSL = /* wgsl */`
struct Globals {
    viewProj: mat4x4f,
    lightViewProj: mat4x4f,
    camPos: vec4f,
    camForward: vec4f,
    camRight: vec4f,
    camUp: vec4f,
    sunDir: vec4f,
    sunColor: vec4f,
    skyTop: vec4f,
    skyHorizon: vec4f,
    fogColor: vec4f,
    lights: array<vec4f, 12>,
    fx: vec4f,
};
@group(0) @binding(0) var<uniform> g: Globals;

struct NoteInstance {
    posScale: vec4f, // xyz = world pos, w = uniform scale
    rotAlpha: vec4f, // x = yaw, y = pitch, z = roll, w = alpha
    tint: vec4f,     // rgb = tint multiplier, w = pulse
};
@group(1) @binding(0) var<storage, read> instances: array<NoteInstance>;

struct VSIn {
    @location(0) pos: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec4f,
    @location(4) mat: vec4f,
};

struct VSOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) color: vec3f,
    @location(3) alpha: f32,
    @location(4) emissive: f32,
    @location(5) solid: f32,
};

fn rotY(p: vec3f, a: f32) -> vec3f {
    let c = cos(a);
    let s = sin(a);
    return vec3f(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}

fn rotZ(p: vec3f, a: f32) -> vec3f {
    let c = cos(a);
    let s = sin(a);
    return vec3f(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
}

@vertex
fn vsNote(i: VSIn, @builtin(instance_index) idx: u32) -> VSOut {
    let inst = instances[idx];
    let sc = inst.posScale.w;
    let p0 = rotY(rotZ(i.pos * sc, inst.rotAlpha.z), inst.rotAlpha.x);
    let n0 = normalize(rotY(rotZ(i.normal, inst.rotAlpha.z), inst.rotAlpha.x));
    let world = p0 + inst.posScale.xyz;

    var o: VSOut;
    o.world = world;
    o.normal = n0;
    o.color = i.color.rgb * inst.tint.rgb;
    o.alpha = inst.rotAlpha.w;
    o.emissive = i.mat.y * inst.tint.w;
    o.solid = inst.rotAlpha.y;
    o.clip = g.viewProj * vec4f(world, 1.0);
    return o;
}

@fragment
fn fsNote(v: VSOut) -> @location(0) vec4f {
    let viewDir = normalize(g.camPos.xyz - v.world);
    let n = normalize(v.normal);
    let ndotv = abs(dot(n, viewDir));
    let fresnel = pow(1.0 - ndotv, 1.8);
    let keyLight = max(dot(n, normalize(vec3f(0.4, 0.8, 0.5))), 0.0);
    let lit = v.color * (0.65 + keyLight * 0.75 + v.emissive * 0.55) + v.color * fresnel * 1.15;
    return vec4f(lit, clamp(v.alpha, 0.0, 0.96));
}

// Attack effects: colour kept under white so a tint still reads as one, and
// already multiplied by alpha, for one blend that both adds and covers.
@fragment
fn fsFx(v: VSOut) -> @location(0) vec4f {
    let viewDir = normalize(g.camPos.xyz - v.world);
    let n = normalize(v.normal);
    let fresnel = pow(1.0 - abs(dot(n, viewDir)), 1.8);
    let key = max(dot(n, normalize(vec3f(0.4, 0.8, 0.5))), 0.0);
    let glow = v.color * (0.22 + key * 0.18 + v.emissive * 0.12 + fresnel * 0.55);
    let body = v.color * (0.42 + key * 0.3 + v.emissive * 0.16 + fresnel * 0.2);
    let a = clamp(v.alpha, 0.0, 0.96);
    return vec4f(mix(glow, body, v.solid) * a, a * v.solid * 0.92);
}
`;

export class BellNoteSystem {
    constructor(device, sceneBindGroupLayout) {
        this.device = device;
        this.meshes = new Map();
        this.notes = [];
        this.instData = new Float32Array(MAX_NOTES * 12);

        this.instLayout = device.createBindGroupLayout({
            entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
        });
        this.instBuf = device.createBuffer({
            size: this.instData.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.instBindGroup = device.createBindGroup({
            layout: this.instLayout,
            entries: [{ binding: 0, resource: { buffer: this.instBuf } }],
        });

        const module = device.createShaderModule({ code: NOTE_WGSL });
        this.pipeline = device.createRenderPipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [sceneBindGroupLayout, this.instLayout] }),
            vertex: { module, entryPoint: "vsNote", buffers: VERTEX_BUFFER_LAYOUT },
            fragment: {
                module,
                entryPoint: "fsNote",
                targets: [{
                    format: "rgba16float",
                    blend: {
                        color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
                        alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                    },
                }],
            },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
        });

        this._preload();
    }

    _preload() {
        for (const name of NOTE_FILES) {
            fetch(`/webgpu/models/${name}.bin?v=1`)
                .then((r) => (r.ok ? r.arrayBuffer() : null))
                .then((buf) => {
                    if (!buf || buf.byteLength < 16) return;
                    const dv = new DataView(buf);
                    if (dv.getUint32(0, true) !== 0x48534d56) return; // "VMSH"
                    const vcount = dv.getUint32(8, true);
                    const icount = dv.getUint32(12, true);
                    const vBytes = vcount * 16 * 4;
                    const iBytes = icount * 4;
                    if (16 + vBytes + iBytes > buf.byteLength) return;
                    const vBuf = this.device.createBuffer({
                        size: vBytes,
                        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
                    });
                    const iBuf = this.device.createBuffer({
                        size: iBytes,
                        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
                    });
                    this.device.queue.writeBuffer(vBuf, 0, new Uint8Array(buf, 16, vBytes));
                    this.device.queue.writeBuffer(iBuf, 0, new Uint8Array(buf, 16 + vBytes, iBytes));
                    this.meshes.set(name, { vBuf, iBuf, icount });
                })
                .catch(() => {});
        }
    }

    spawnBurst(targetX, targetZ, time) {
        const count = 11;
        for (let i = 0; i < count; i++) {
            const angle = (i / count) * Math.PI * 2.0 + (Math.random() - 0.5) * 0.35;
            const radius = 0.25 + (i % 3) * 0.38;
            const meshName = i === 0 || i === 6 ? "note_clef" : (i % 2 === 0 ? "note_beamed" : "note_eighth");
            const isGold = i % 2 === 0;
            this.notes.push({
                mesh: meshName,
                startTime: time + i * 0.028,
                life: 0.8 + (i % 3) * 0.1,
                x0: targetX + Math.cos(angle) * radius * 0.85,
                y0: 0.72 + (i % 4) * 0.22,
                z0: targetZ + 0.25 + Math.sin(angle) * 0.35,
                vx: Math.cos(angle) * (0.85 + (i % 3) * 0.3),
                vy: 1.9 + (i % 3) * 0.35,
                vz: 0.15 + Math.sin(angle) * 0.20,
                swayAmp: 0.18 + (i % 2) * 0.10,
                swayFreq: 4.5 + (i % 3) * 1.1,
                phase: angle,
                spin: (i % 2 === 0 ? 1 : -1) * (3.2 + (i % 3) * 0.6),
                baseScale: meshName === "note_clef" ? 0.54 : 0.44 + (i % 3) * 0.06,
                tint: isGold ? [1.15, 0.96, 0.55] : [0.92, 0.68, 1.25],
            });
        }
        if (this.notes.length > MAX_NOTES) {
            this.notes.splice(0, this.notes.length - MAX_NOTES);
        }
    }

    draw(pass, sceneBindGroup, time) {
        if (this.notes.length === 0 || this.meshes.size === 0) return;
        // Prune expired notes
        const alive = [];
        for (const n of this.notes) {
            const age = time - n.startTime;
            if (age < n.life) alive.push(n);
        }
        this.notes = alive;
        if (alive.length === 0) return;

        // Bucket by mesh type so each Blender model renders in one instanced draw call
        const buckets = new Map();
        for (const n of alive) {
            const age = time - n.startTime;
            if (age < 0) continue;
            const m = this.meshes.get(n.mesh);
            if (!m) continue;
            let list = buckets.get(n.mesh);
            if (!list) { list = []; buckets.set(n.mesh, list); }
            list.push({ n, age });
        }
        if (buckets.size === 0) return;

        // Pack all visible instances into one contiguous storage buffer slice
        let cursor = 0;
        const draws = [];
        for (const [meshName, items] of buckets.entries()) {
            const first = cursor;
            for (const { n, age } of items) {
                if (cursor >= MAX_NOTES) break;
                const u = age / n.life;
                const popIn = Math.min(1.0, age / 0.14);
                const easePop = 1.0 - Math.pow(1.0 - popIn, 3.0);
                const fadeOut = u > 0.62 ? Math.max(0.0, 1.0 - (u - 0.62) / 0.38) : 1.0;
                const sc = n.baseScale * (0.45 + 0.65 * easePop) * (1.0 - u * 0.15);

                const x = n.x0 + n.vx * age + Math.sin(age * n.swayFreq + n.phase) * n.swayAmp;
                const y = n.y0 + n.vy * age - 0.45 * age * age;
                const z = n.z0 + n.vz * age;

                const o = cursor * 12;
                this.instData[o + 0] = x;
                this.instData[o + 1] = y;
                this.instData[o + 2] = z;
                this.instData[o + 3] = sc;
                this.instData[o + 4] = n.phase * 0.4 + age * n.spin;
                this.instData[o + 5] = 0.0;
                this.instData[o + 6] = Math.sin(age * 4.0 + n.phase) * 0.24;
                this.instData[o + 7] = fadeOut * easePop * 0.94;
                this.instData[o + 8] = n.tint[0];
                this.instData[o + 9] = n.tint[1];
                this.instData[o + 10] = n.tint[2];
                this.instData[o + 11] = 1.15 + 0.35 * Math.sin(age * 11.0 + n.phase);
                cursor++;
            }
            const count = cursor - first;
            if (count > 0) draws.push({ mesh: this.meshes.get(meshName), first, count });
        }
        if (cursor === 0) return;

        this.device.queue.writeBuffer(this.instBuf, 0, this.instData.subarray(0, cursor * 12));
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, sceneBindGroup);
        pass.setBindGroup(1, this.instBindGroup);
        for (const d of draws) {
            pass.setVertexBuffer(0, d.mesh.vBuf);
            pass.setIndexBuffer(d.mesh.iBuf, "uint32");
            pass.drawIndexed(d.mesh.icount, d.count, 0, 0, d.first);
        }
    }
}

// ---------------------------------------------------------------- Pre-made Attack Effect Models
// Blender-sculpted (build_effects.py) and Hunyuan-generated
// (fx_orb) meshes, drawn instanced with grow/spin/fade
// transforms.  This replaces the NeDO spell cloth for attack
// effects: the cloth looked good but cost a full cloth sim per
// spell; these are a handful of instanced draws.

const MAX_FX = 128;
const FX_FILES = ["fx_ring", "fx_burst", "fx_arc", "fx_canopy", "fx_orb", "fx_slash", "fx_spike", "fx_bolt", "fx_fang",
    "fx_shield", "fx_wings", "fx_leaves", "fx_sun", "fx_moon", "fx_knives", "fx_cage", "fx_pillar", "fx_shards", "fx_skull",
    "fx_boomerang", "fx_greatboomerang", "fx_vortex", "fx_cross", "fx_hand"];

// Shapes that are a thing, not a light: drawn over what is behind them, so
// their own colours show.  The rest are added to it, and glow.
const SOLID = new Set(["fx_shield", "fx_wings", "fx_leaves", "fx_sun", "fx_moon", "fx_knives",
    "fx_cage", "fx_pillar", "fx_shards", "fx_skull", "fx_boomerang", "fx_greatboomerang",
    "fx_vortex", "fx_cross", "fx_hand"]);

// Every special move gets its own visual, in line with its
// description.  Keys are ability ids (player skills) or enemy
// attack names normalised the same way ("Ember lance" ->
// "ember-lance").  Each entry is a list of burst templates;
// "at: party" centres the effect on the party instead of the
// targeted enemy, and "at: foes" on the middle of the enemy side,
// for the moves that reach all of it.  "roll" turns a flat shape
// in the plane of the screen.
export const MOVE_FX = {
    "cleave": [
        { m: "fx_slash", y: 1.35, g0: 1.2, g1: 2.3, spin: -7, yaw: 0.15, pitch: 0.1, life: 0.55, t: [1.35, 1.30, 1.15] },
        { m: "fx_ring", y: 1.0, g0: 0.4, g1: 2.0, spin: 0.5, life: 0.55, t: [1.2, 1.1, 0.9] },
    ],
    "sunder": [
        { m: "fx_slash", y: 1.5, g0: 1.1, g1: 2.0, spin: 6, yaw: -0.2, pitch: -0.9, life: 0.5, t: [1.3, 1.2, 0.8] },
        { m: "fx_spike", y: 0.45, g0: 0.5, g1: 1.6, spin: 0, life: 0.55, t: [1.3, 0.95, 0.5] },
    ],
    "slipstep": [
        { m: "fx_arc", dx: -0.2, y: 1.3, g0: 0.75, g1: 1.5, spin: -11, yaw: 0.2, life: 0.36, t: [0.55, 1.3, 0.6] },
        { m: "fx_arc", dx: 0.2, y: 1.3, g0: 0.75, g1: 1.5, spin: 11, yaw: 3.34, d: 0.06, life: 0.36, t: [0.55, 1.3, 0.6] },
    ],
    "phantom-rend": [
        { m: "fx_slash", y: 1.4, g0: 0.9, g1: 1.9, spin: -8, yaw: 0.3, pitch: 0.3, life: 0.6, t: [0.95, 0.6, 1.3] },
        { m: "fx_slash", dx: 0.25, y: 1.3, g0: 0.8, g1: 1.7, spin: 8, yaw: -0.4, pitch: -0.2, d: 0.13, life: 0.6, t: [0.7, 0.85, 1.3] },
    ],
    "throat-cut": [
        { m: "fx_slash", y: 1.05, g0: 0.8, g1: 1.5, spin: -13, yaw: 0.1, life: 0.4, t: [1.35, 0.55, 0.45] },
        { m: "fx_fang", y: 0.95, g0: 0.5, g1: 1.0, spin: -2, d: 0.1, life: 0.45, t: [1.3, 0.4, 0.3] },
    ],
    "ash-ward": [
        { m: "fx_canopy", at: "party", y: 0.9, g0: 0.6, g1: 1.6, spin: 0.5, rise: 0.4, life: 0.95, t: [0.75, 0.95, 1.3] },
    ],
    "iron-oath": [
        { m: "fx_canopy", at: "party", y: 0.9, g0: 0.7, g1: 1.9, spin: 0.5, rise: 0.4, life: 0.95, t: [1.3, 1.1, 0.6] },
        { m: "fx_ring", at: "party", y: 0.4, g0: 0.4, g1: 2.4, spin: 0.4, life: 0.8, t: [1.3, 1.1, 0.6] },
    ],
    "last-stand": [
        { m: "fx_canopy", at: "party", y: 0.8, g0: 0.5, g1: 1.3, spin: 0.6, rise: 0.6, life: 0.95, t: [0.8, 1.25, 0.7] },
        { m: "fx_spike", at: "party", y: 0.4, g0: 0.4, g1: 1.2, spin: 0, life: 0.7, t: [0.8, 1.25, 0.7] },
    ],
    "ember-lance": [
        { m: "fx_bolt", y: 1.25, g0: 0.45, g1: 1.7, spin: 0, yaw: 0.2, life: 0.42, t: [1.3, 0.85, 0.4] },
        { m: "fx_ring", y: 1.1, g0: 0.25, g1: 1.3, spin: 0.4, d: 0.08, life: 0.5, t: [1.25, 0.7, 0.3] },
    ],
    "cinder-burst": [
        { m: "fx_burst", y: 1.25, g0: 0.6, g1: 2.2, spin: 5.5, rise: 0.25, life: 0.9, t: [1.2, 1.05, 0.9] },
        { m: "fx_ring", y: 0.45, g0: 0.4, g1: 2.8, spin: 0.4, life: 0.9, t: [1.2, 0.75, 0.35] },
    ],
    "immolate": [
        { m: "fx_orb", y: 1.25, g0: 0.4, g1: 1.4, spin: -5, rise: 0.3, life: 0.85, t: [1.35, 1.3, 1.1] },
        { m: "fx_burst", y: 1.25, g0: 0.5, g1: 1.9, spin: 6, rise: 0.3, life: 0.85, t: [1.35, 1.25, 1.05] },
    ],
    "soulfire-ruin": [
        { m: "fx_burst", y: 1.3, g0: 0.6, g1: 2.3, spin: 5, rise: 0.3, life: 0.95, t: [1.2, 0.95, 1.3] },
        { m: "fx_orb", y: 1.3, g0: 0.45, g1: 1.6, spin: -4.5, rise: 0.3, life: 0.95, t: [1.2, 1.05, 1.35] },
        { m: "fx_arc", y: 1.45, g0: 0.9, g1: 1.9, spin: -7, yaw: 0.3, pitch: 0.3, life: 0.7, t: [1.05, 0.75, 1.3] },
    ],
    "dread-note": [
        { m: "fx_canopy", y: 1.05, g0: 0.6, g1: 1.9, spin: 0.8, rise: 0.45, life: 0.95, t: [1.3, 0.75, 1.15] },
        { m: "fx_arc", y: 1.4, g0: 0.8, g1: 1.6, spin: -5, yaw: 0.3, pitch: 0.3, d: 0.1, life: 0.7, t: [1.3, 0.75, 1.15] },
    ],
    "hollow-chime": [
        { m: "fx_orb", y: 1.2, g0: 1.3, g1: 0.25, spin: -4, life: 0.8, t: [0.65, 1.1, 1.2] },
    ],
    "requiem": [
        { m: "fx_arc", y: 1.4, g0: 0.8, g1: 1.6, spin: 5, yaw: -0.3, pitch: -0.3, life: 0.7, t: [0.95, 0.7, 1.3] },
        { m: "fx_ring", y: 0.5, g0: 0.3, g1: 1.7, spin: -0.4, d: 0.08, life: 0.75, t: [0.95, 0.7, 1.3] },
    ],
    "sanctuary-bell": [
        { m: "fx_canopy", y: 0.9, g0: 0.7, g1: 2.0, spin: 0.5, rise: 0.55, life: 1.0, t: [0.75, 1.3, 0.85] },
        { m: "fx_ring", y: 0.4, g0: 0.4, g1: 2.4, spin: 0.4, d: 0.06, life: 0.85, t: [0.75, 1.3, 0.85] },
    ],
    "mend": [
        { m: "fx_orb", at: "party", y: 0.9, g0: 0.35, g1: 1.0, spin: -3, rise: 0.7, life: 0.9, t: [0.6, 1.3, 0.8] },
    ],
    "field-dressing": [
        { m: "fx_canopy", at: "party", y: 0.9, g0: 0.6, g1: 1.8, spin: 0.45, rise: 0.4, life: 0.95, t: [0.65, 1.25, 0.8] },
        { m: "fx_arc", at: "party", y: 1.3, g0: 0.7, g1: 1.4, spin: 5, yaw: -0.3, d: 0.08, life: 0.7, t: [0.65, 1.25, 0.8] },
    ],
    "threshold-grace": [
        { m: "fx_ring", at: "party", y: 0.35, g0: 0.3, g1: 2.0, spin: 1.0, life: 1.0, t: [1.1, 1.3, 0.75] },
        { m: "fx_arc", at: "party", y: 1.5, g0: 0.8, g1: 1.6, spin: 6, yaw: 0.4, pitch: 0.4, rise: 0.5, d: 0.1, life: 0.9, t: [1.1, 1.3, 0.75] },
    ],
    "recall-chant": [
        { m: "fx_ring", at: "party", y: 0.3, g0: 0.3, g1: 2.2, spin: 1.2, life: 1.1, t: [1.2, 1.05, 0.55] },
        { m: "fx_canopy", at: "party", y: 1.2, g0: 0.7, g1: 1.2, spin: 0.8, rise: 1.6, life: 1.1, t: [1.2, 1.05, 0.55] },
        { m: "fx_arc", at: "party", y: 1.8, g0: 0.7, g1: 1.4, spin: 6, yaw: 0.4, pitch: 0.4, life: 0.9, t: [1.2, 1.05, 0.55] },
    ],
    "windspirit": [
        { m: "fx_arc", at: "party", dx: -0.2, y: 1.2, g0: 0.7, g1: 1.5, spin: -9, yaw: 0.2, life: 0.6, t: [0.6, 1.2, 0.95] },
        { m: "fx_arc", at: "party", dx: 0.2, y: 1.2, g0: 0.7, g1: 1.5, spin: 9, yaw: 3.34, d: 0.06, life: 0.6, t: [0.6, 1.2, 0.95] },
    ],
    "bite": [
        { m: "fx_fang", y: 1.25, g0: 0.7, g1: 1.3, spin: -2, yaw: 0.2, life: 0.35, t: [1.1, 1.0, 0.85] },
    ],
    "rend": [
        { m: "fx_fang", y: 1.2, g0: 0.85, g1: 1.6, spin: 3, yaw: -0.2, life: 0.45, t: [1.35, 0.5, 0.4] },
        { m: "fx_ring", y: 0.5, g0: 0.3, g1: 1.3, spin: 0.4, d: 0.12, life: 0.7, t: [1.3, 0.4, 0.3] },
    ],
    "maul": [
        { m: "fx_spike", y: 0.7, g0: 0.7, g1: 2.0, spin: 0, life: 0.6, t: [1.3, 0.95, 0.5] },
        { m: "fx_ring", y: 0.25, g0: 0.5, g1: 2.8, spin: 0.3, life: 0.7, t: [1.25, 0.9, 0.45] },
    ],
    "coil": [
        { m: "fx_arc", y: 1.2, g0: 0.9, g1: 1.7, spin: 7, yaw: 0.4, life: 0.6, t: [0.6, 1.2, 0.6] },
        { m: "fx_ring", y: 1.0, g0: 2.0, g1: 0.6, spin: -0.5, d: 0.1, life: 0.7, t: [0.55, 1.1, 0.55] },
    ],
    "latch": [
        { m: "fx_burst", y: 1.1, g0: 0.35, g1: 1.1, spin: 4, life: 0.6, t: [1.25, 0.6, 0.45] },
        { m: "fx_fang", y: 1.1, g0: 0.4, g1: 0.9, spin: -2, d: 0.14, life: 0.45, t: [1.25, 0.6, 0.45] },
    ],
    "screech": [
        { m: "fx_canopy", y: 1.15, g0: 0.6, g1: 2.0, spin: 2.2, rise: 0.3, life: 0.8, t: [1.15, 0.8, 1.3] },
        { m: "fx_burst", y: 1.2, g0: 0.4, g1: 1.4, spin: -5, d: 0.08, life: 0.6, t: [1.15, 0.8, 1.3] },
    ],
    "dust-wing": [
        { m: "fx_arc", y: 1.1, g0: 0.8, g1: 1.6, spin: -6, yaw: 0.5, life: 0.65, t: [1.25, 1.15, 0.75] },
        { m: "fx_burst", y: 1.0, g0: 0.5, g1: 1.5, spin: 3, d: 0.07, life: 0.7, t: [1.25, 1.15, 0.75] },
    ],
};

// The later skills.  As in Phantasy Star, a skill keeps its shape as it
// grows and gains to it: each form is the one before, larger, with more.
const across = (m, xs, b) => xs.map((dx, i) => ({ m, at: "foes", dx, d: i * 0.07, ...b }));
const GOLD = [1.35, 1.1, 0.55], STEEL = [1.1, 1.2, 1.35], WHITE = [1.3, 1.3, 1.25];
const FIRE = [1.35, 0.8, 0.35], GREEN = [0.65, 1.3, 0.75], SKY = [0.55, 1.05, 1.35];
const VIOLET = [1.0, 0.6, 1.35], DUSK = [0.7, 0.45, 1.2], BLOOD = [1.35, 0.4, 0.35];

Object.assign(MOVE_FX, {
    // Warden
    "wide-swing": across("fx_slash", [-1.3, 0, 1.3],
        { y: 1.2, g0: 1.0, g1: 1.8, spin: -5, life: 0.5, t: STEEL }),
    "hew-the-root": [
        { m: "fx_slash", y: 1.5, g0: 1.4, g1: 2.8, pitch: -1.3, life: 0.6, t: GOLD },
        { m: "fx_shards", y: 0.7, g0: 0.5, g1: 2.4, roll: 1.5, d: 0.15, life: 0.9, t: [1.2, 0.9, 0.6] },
        { m: "fx_ring", y: 0.2, g0: 0.5, g1: 3.0, d: 0.15, life: 0.8, t: GOLD },
        { m: "fx_leaves", y: 0.9, g0: 0.5, g1: 2.2, roll: -2, d: 0.2, life: 0.9, t: [1.2, 0.7, 0.35] },
    ],
    "stand-fast": [
        { m: "fx_shield", at: "party", dx: -1.2, y: 1.1, g0: 0.5, g1: 0.9, life: 1.1, t: GOLD },
        { m: "fx_shield", at: "party", y: 1.2, g0: 0.7, g1: 1.25, d: 0.08, life: 1.1, t: GOLD },
        { m: "fx_shield", at: "party", dx: 1.2, y: 1.1, g0: 0.5, g1: 0.9, d: 0.16, life: 1.1, t: GOLD },
    ],
    "lay-hands": [
        { m: "fx_sun", at: "party", y: 1.0, g0: 0.2, g1: 0.7, roll: 0.8, rise: 0.3, life: 0.9, t: GOLD },
    ],
    "on-your-feet": [
        { m: "fx_shield", at: "party", y: 0.6, g0: 0.4, g1: 0.9, rise: 0.8, life: 1.0, t: GOLD },
        { m: "fx_ring", at: "party", y: 0.3, g0: 0.3, g1: 2.0, life: 0.9, t: GOLD },
    ],
    // Wayfarer
    "knife-rain": across("fx_knives", [-1.0, 1.0],
        { y: 2.6, g0: 0.8, g1: 0.9, rise: -2.0, life: 0.6, t: [0.9, 1.3, 1.1] }),
    "vanishing-stroke": [
        { m: "fx_moon", y: 1.5, g0: 0.6, g1: 1.7, life: 0.9, t: SKY },
        { m: "fx_slash", y: 1.3, g0: 0.6, g1: 2.9, pitch: 0.5, d: 0.2, life: 0.4, t: WHITE },
    ],
    "poultice": [
        { m: "fx_leaves", at: "party", y: 1.0, g0: 0.5, g1: 1.1, roll: 1.4, rise: 0.3, life: 0.95, t: GREEN },
    ],
    "call-them-home": [
        { m: "fx_leaves", at: "party", y: 0.6, g0: 0.6, g1: 1.6, roll: 2.0, rise: 0.8, life: 1.1, t: GREEN },
        { m: "fx_moon", at: "party", y: 1.7, g0: 0.3, g1: 0.8, life: 1.1, t: WHITE },
    ],
    "homeward-wind": [
        { m: "fx_leaves", at: "party", y: 1.0, g0: 0.8, g1: 2.4, roll: 2.4, life: 1.1, t: GREEN },
        { m: "fx_wings", at: "party", y: 1.2, g0: 0.6, g1: 1.6, rise: 0.4, life: 1.1, t: [0.7, 1.25, 1.1] },
    ],
    // Arcwright
    "coil-snare": [
        { m: "fx_cage", y: 1.1, g0: 1.7, g1: 0.9, spin: 3, life: 0.9, t: SKY },
    ],
    "coil-cage": [
        ...across("fx_cage", [-1.4, 0, 1.4], { y: 1.1, g0: 2.0, g1: 1.0, spin: 3, life: 1.0, t: SKY }),
        { m: "fx_bolt", at: "foes", y: 1.6, g0: 0.8, g1: 2.2, d: 0.2, life: 0.5, t: WHITE },
    ],
    "arc-screen": [
        { m: "fx_cage", at: "party", y: 1.0, g0: 0.6, g1: 1.8, spin: 1.2, life: 0.95, t: SKY },
    ],
    "noon": [
        { m: "fx_sun", y: 2.4, g0: 0.5, g1: 2.6, roll: 0.9, rise: -0.6, life: 1.15, t: GOLD },
        { m: "fx_pillar", y: 1.1, g0: 0.7, g1: 1.7, spin: 2, d: 0.2, life: 0.9, t: WHITE },
        { m: "fx_ring", y: 0.3, g0: 0.5, g1: 3.4, d: 0.25, life: 0.8, t: GOLD },
    ],
    // Cantor
    "lullaby": [
        { m: "fx_moon", at: "foes", y: 1.8, g0: 0.7, g1: 1.6, rise: 0.2, life: 1.1, t: SKY },
        { m: "fx_ring", at: "foes", y: 0.4, g0: 0.6, g1: 3.2, life: 1.0, t: DUSK },
    ],
    "mercy-hymn": [
        { m: "fx_wings", at: "party", y: 1.1, g0: 0.5, g1: 1.3, rise: 0.4, life: 1.0, t: [1.1, 1.3, 0.9] },
    ],
    "dirge": [
        { m: "fx_skull", at: "foes", y: 1.6, g0: 0.5, g1: 1.5, life: 0.95, t: VIOLET },
        { m: "fx_ring", at: "foes", y: 0.4, g0: 0.6, g1: 3.0, life: 0.9, t: DUSK },
    ],
    "the-last-note": [
        { m: "fx_ring", y: 1.3, g0: 3.0, g1: 0.2, life: 0.6, t: VIOLET },
        { m: "fx_skull", y: 1.5, g0: 0.3, g1: 2.2, d: 0.3, life: 0.9, t: WHITE },
        { m: "fx_shards", y: 1.2, g0: 0.4, g1: 2.6, roll: 1.2, d: 0.35, life: 0.8, t: DUSK },
    ],
    // Mender
    "rebuke": [
        { m: "fx_sun", y: 1.3, g0: 0.4, g1: 1.4, roll: 1.2, life: 0.6, t: WHITE },
    ],
    "cauterise": [
        { m: "fx_pillar", y: 1.0, g0: 0.4, g1: 1.0, spin: 3, life: 0.7, t: [1.2, 1.1, 1.0] },
    ],
    "vigil": [
        { m: "fx_moon", at: "party", y: 1.6, g0: 0.5, g1: 1.1, life: 1.1, t: WHITE },
        { m: "fx_canopy", at: "party", y: 0.8, g0: 0.8, g1: 1.7, spin: 0.3, life: 1.0, t: [0.8, 0.9, 1.2] },
    ],
    "morning": [
        { m: "fx_sun", at: "party", y: 0.7, g0: 0.5, g1: 2.0, roll: 0.5, rise: 1.2, life: 1.2, t: GOLD },
        { m: "fx_wings", at: "party", y: 1.1, g0: 0.5, g1: 1.5, d: 0.2, life: 1.0, t: WHITE },
    ],
});

// id, the form before it, and what this form adds.
const FORMS = [
    ["deep-cleave", "cleave", { m: "fx_shards", y: 1.1, g0: 0.4, g1: 1.6, roll: 1, d: 0.1, life: 0.6, t: STEEL }],
    ["world-cleave", "deep-cleave", { m: "fx_slash", y: 1.3, g0: 1.2, g1: 2.6, pitch: 1.4, d: 0.14, life: 0.55, t: GOLD }],
    ["break-plate", "sunder", { m: "fx_shield", y: 1.2, g0: 1.0, g1: 1.3, life: 0.3, t: STEEL }],
    ["break-gate", "break-plate", { m: "fx_shards", y: 1.2, g0: 0.6, g1: 2.6, roll: 0.8, d: 0.2, life: 0.85, t: STEEL }],
    ["steel-oath", "iron-oath", { m: "fx_shield", at: "party", y: 1.2, g0: 0.5, g1: 1.0, d: 0.1, life: 1.0, t: STEEL }],
    ["vault-oath", "steel-oath", { m: "fx_wings", at: "party", y: 1.2, g0: 0.7, g1: 1.6, d: 0.15, life: 1.0, t: GOLD }],
    ["long-stand", "last-stand", { m: "fx_shield", at: "party", y: 1.1, g0: 0.5, g1: 1.2, d: 0.1, life: 1.0, t: GREEN }],
    ["reaping-swing", "wide-swing", { m: "fx_moon", at: "foes", y: 1.4, g0: 0.9, g1: 2.4, roll: -5, life: 0.65, t: STEEL }],
    ["firm-hands", "lay-hands", { m: "fx_ring", at: "party", y: 0.4, g0: 0.3, g1: 1.6, life: 0.9, t: GOLD }],
    ["warm-hands", "firm-hands", { m: "fx_wings", at: "party", y: 1.1, g0: 0.4, g1: 1.1, d: 0.1, life: 1.0, t: GOLD }],
    ["slipstream", "slipstep", { m: "fx_knives", y: 1.3, g0: 0.5, g1: 0.9, d: 0.1, life: 0.4, t: GREEN }],
    ["nowhere-step", "slipstream", { m: "fx_moon", y: 1.4, g0: 0.5, g1: 1.5, d: 0.12, life: 0.6, t: SKY }],
    ["second-smile", "throat-cut", { m: "fx_moon", y: 1.1, g0: 0.6, g1: 1.3, pitch: 1.57, d: 0.1, life: 0.5, t: BLOOD }],
    ["last-smile", "second-smile", { m: "fx_skull", y: 1.4, g0: 0.4, g1: 1.3, d: 0.2, life: 0.7, t: BLOOD }],
    ["phantom-flense", "phantom-rend", { m: "fx_knives", y: 1.3, g0: 0.6, g1: 1.2, d: 0.15, life: 0.55, t: VIOLET }],
    ["phantom-host", "phantom-flense", { m: "fx_skull", y: 1.5, g0: 0.5, g1: 1.7, d: 0.2, life: 0.75, t: DUSK }],
    ["gale-spirit", "windspirit", { m: "fx_leaves", at: "party", y: 1.1, g0: 0.6, g1: 1.7, roll: 3, life: 0.9, t: GREEN }],
    ["storm-spirit", "gale-spirit", { m: "fx_bolt", at: "party", y: 1.8, g0: 0.5, g1: 1.6, d: 0.15, life: 0.55, t: SKY }],
    ["knife-storm", "knife-rain", { m: "fx_knives", at: "foes", y: 3.0, g0: 1.2, g1: 1.4, rise: -2.4, d: 0.18, life: 0.6, t: WHITE },
        { m: "fx_leaves", at: "foes", y: 1.2, g0: 0.8, g1: 2.6, roll: 5, life: 0.8, t: GREEN }],
    ["road-medicine", "poultice", { m: "fx_ring", at: "party", y: 0.4, g0: 0.3, g1: 1.6, life: 0.9, t: GREEN }],
    ["old-remedy", "road-medicine", { m: "fx_sun", at: "party", y: 1.2, g0: 0.2, g1: 0.8, roll: 0.8, d: 0.1, life: 0.95, t: GREEN }],
    ["great-arc-lance", "ember-lance", { m: "fx_shards", y: 1.2, g0: 0.3, g1: 1.6, roll: 2, d: 0.1, life: 0.55, t: FIRE }],
    ["white-arc-lance", "great-arc-lance", { m: "fx_sun", y: 1.25, g0: 0.4, g1: 2.0, roll: 1.5, d: 0.1, life: 0.6, t: WHITE }],
    ["cinder-storm", "cinder-burst", ...across("fx_pillar", [-1.4, 1.4], { y: 1.0, g0: 0.5, g1: 1.3, spin: 3, life: 0.85, t: FIRE })],
    ["cinder-sea", "cinder-storm", ...across("fx_pillar", [-0.7, 0, 0.7], { y: 1.1, g0: 0.6, g1: 1.7, spin: -3, life: 1.0, t: FIRE })],
    ["pyre", "immolate", { m: "fx_pillar", y: 1.0, g0: 0.5, g1: 1.5, spin: 3, life: 0.95, t: FIRE }],
    ["star-pyre", "pyre", { m: "fx_sun", y: 3.2, g0: 0.5, g1: 1.6, roll: 3, rise: -2.0, life: 0.7, t: GOLD }],
    ["soulfire-storm", "soulfire-ruin", ...across("fx_pillar", [-1.3, 1.3], { y: 1.0, g0: 0.6, g1: 1.6, spin: 3, life: 0.95, t: VIOLET })],
    ["soulfire-end", "soulfire-storm", { m: "fx_skull", at: "foes", y: 1.8, g0: 0.6, g1: 2.6, d: 0.2, life: 1.0, t: VIOLET },
        { m: "fx_ring", at: "foes", y: 1.2, g0: 3.6, g1: 0.3, life: 0.7, t: DUSK }],
    ["arc-wall", "arc-screen", { m: "fx_shield", at: "party", y: 1.2, g0: 0.6, g1: 1.1, d: 0.1, life: 1.0, t: SKY }],
    ["arc-fortress", "arc-wall", { m: "fx_canopy", at: "party", y: 0.9, g0: 0.9, g1: 2.3, spin: 0.5, life: 1.1, t: SKY }],
    ["dread-verse", "dread-note", { m: "fx_skull", y: 1.5, g0: 0.4, g1: 1.1, d: 0.1, life: 0.8, t: VIOLET }],
    ["dread-choir", "dread-verse", { m: "fx_skull", dx: -0.8, y: 1.3, g0: 0.3, g1: 0.9, d: 0.2, life: 0.8, t: DUSK },
        { m: "fx_skull", dx: 0.8, y: 1.3, g0: 0.3, g1: 0.9, d: 0.25, life: 0.8, t: DUSK }],
    ["hollow-peal", "hollow-chime", { m: "fx_ring", y: 1.2, g0: 2.4, g1: 0.3, life: 0.8, t: SKY }],
    ["hollow-knell", "hollow-peal", { m: "fx_shards", y: 1.2, g0: 2.8, g1: 0.3, roll: -3, life: 0.85, t: DUSK }],
    ["great-requiem", "requiem", { m: "fx_moon", y: 1.6, g0: 0.6, g1: 1.6, life: 0.9, t: VIOLET }],
    ["mercy-psalm", "mercy-hymn", { m: "fx_canopy", at: "party", y: 0.9, g0: 0.6, g1: 1.7, spin: 0.4, life: 1.0, t: GREEN }],
    ["mercy-mass", "mercy-psalm", { m: "fx_sun", at: "party", y: 1.9, g0: 0.3, g1: 1.2, roll: 0.6, d: 0.1, life: 1.1, t: GOLD }],
    ["black-dirge", "dirge", { m: "fx_moon", at: "foes", y: 2.0, g0: 1.0, g1: 2.4, life: 1.0, t: DUSK },
        { m: "fx_shards", at: "foes", y: 1.2, g0: 3.2, g1: 0.4, roll: -2.5, life: 0.9, t: VIOLET }],
    ["deep-mend", "mend", { m: "fx_leaves", at: "party", y: 1.0, g0: 0.4, g1: 1.1, roll: 1.2, life: 0.9, t: WHITE }],
    ["whole-mend", "deep-mend", { m: "fx_wings", at: "party", y: 1.2, g0: 0.4, g1: 1.3, d: 0.1, life: 1.0, t: WHITE }],
    ["field-surgery", "field-dressing", { m: "fx_leaves", at: "party", y: 1.0, g0: 0.5, g1: 1.6, roll: 1.4, life: 0.9, t: GREEN }],
    ["field-hospital", "field-surgery", { m: "fx_sun", at: "party", y: 1.7, g0: 0.4, g1: 1.3, roll: 0.7, d: 0.1, life: 1.1, t: WHITE }],
    ["threshold-mercy", "threshold-grace", { m: "fx_wings", at: "party", y: 0.8, g0: 0.5, g1: 1.5, rise: 0.9, life: 1.1, t: GOLD }],
    ["bright-rebuke", "rebuke", { m: "fx_wings", y: 1.4, g0: 0.5, g1: 1.6, d: 0.1, life: 0.75, t: WHITE }],
    ["clean-flame", "cauterise", { m: "fx_ring", y: 0.4, g0: 0.4, g1: 2.0, life: 0.8, t: WHITE }],
    ["lamp-of-the-dead", "clean-flame", { m: "fx_skull", y: 1.7, g0: 0.4, g1: 1.3, d: 0.2, life: 0.9, t: GOLD }],
];
for (const [id, before, ...more] of FORMS)
    MOVE_FX[id] = MOVE_FX[before].map((b) => ({ ...b, g0: b.g0 * 1.12, g1: b.g1 * 1.12 })).concat(more);

// Skills of two or three heroes that meet (data/combos.tab), each across the
// whole stage and longer than a skill of one hero's.
Object.assign(MOVE_FX, {
    "threefold-ruin": [
        { m: "fx_sun", at: "foes", y: 2.2, g0: 0.6, g1: 3.2, roll: 1.2, life: 1.4, t: GOLD },
        ...across("fx_pillar", [-1.6, -0.5, 0.5, 1.6], { y: 1.1, g0: 0.6, g1: 2.0, spin: 3, life: 1.2, t: FIRE }),
        ...across("fx_bolt", [-1.1, 1.1], { y: 1.8, g0: 0.9, g1: 2.6, life: 0.7, t: SKY }),
        { m: "fx_cross", at: "foes", y: 1.4, g0: 0.6, g1: 2.4, pitch: 0.78, d: 0.35, life: 0.9, t: WHITE },
        { m: "fx_ring", at: "foes", y: 0.3, g0: 0.6, g1: 5.0, d: 0.35, life: 1.0, t: GOLD },
    ],
    "firestorm": [
        ...across("fx_pillar", [-1.8, -0.9, 0, 0.9, 1.8], { y: 1.0, g0: 0.5, g1: 1.7, spin: 5, life: 1.0, t: FIRE }),
        { m: "fx_leaves", at: "foes", y: 1.3, g0: 0.9, g1: 3.0, roll: 4, life: 1.2, t: FIRE },
    ],
    "falling-embers": [
        ...across("fx_knives", [-1.2, 0, 1.2], { y: 3.0, g0: 0.9, g1: 1.1, rise: -2.3, life: 0.7, t: FIRE }),
        ...across("fx_burst", [-1.2, 0, 1.2], { y: 0.7, g0: 0.2, g1: 1.3, spin: 4, life: 1.1, t: FIRE }),
    ],
    "thunderhead": [
        { m: "fx_vortex", at: "foes", y: 2.7, g0: 1.2, g1: 2.0, roll: 3, life: 1.3, t: SKY },
        ...across("fx_bolt", [-1.4, -0.4, 0.6, 1.5], { y: 1.5, g0: 0.9, g1: 2.0, life: 0.6, t: SKY }),
        { m: "fx_ring", at: "foes", y: 0.3, g0: 0.6, g1: 3.6, d: 0.2, life: 0.9, t: SKY },
    ],
    "lightning-rod": [
        { m: "fx_slash", y: 1.3, g0: 1.0, g1: 2.0, pitch: -1.3, life: 0.45, t: STEEL },
        { m: "fx_bolt", y: 2.0, g0: 1.0, g1: 3.2, d: 0.2, life: 0.7, t: WHITE },
        { m: "fx_cage", y: 1.1, g0: 0.8, g1: 1.7, spin: 6, d: 0.25, life: 0.9, t: SKY },
    ],
    "white-heat": [
        { m: "fx_sun", y: 1.3, g0: 2.2, g1: 0.5, roll: 4, life: 0.6, t: WHITE },
        { m: "fx_pillar", y: 1.3, g0: 0.6, g1: 2.6, spin: 5, d: 0.3, life: 1.0, t: WHITE },
        { m: "fx_ring", y: 0.3, g0: 0.4, g1: 3.0, d: 0.3, life: 0.8, t: WHITE },
    ],
    "morning-cross": [
        { m: "fx_cross", at: "foes", y: 1.7, g0: 0.5, g1: 2.7, life: 1.4, t: WHITE },
        { m: "fx_slash", at: "foes", y: 1.5, g0: 1.4, g1: 3.0, pitch: 0.2, life: 0.4, t: GOLD },
        { m: "fx_ring", at: "foes", y: 0.3, g0: 0.6, g1: 4.2, d: 0.25, life: 1.0, t: GOLD },
    ],
    "dead-star": [
        { m: "fx_vortex", at: "foes", y: 1.6, g0: 0.4, g1: 3.0, roll: -5, life: 1.5, t: VIOLET },
        { m: "fx_shards", at: "foes", y: 1.6, g0: 3.6, g1: 0.2, roll: -3, life: 1.1, t: FIRE },
        { m: "fx_ring", at: "foes", y: 1.6, g0: 4.0, g1: 0.2, d: 0.2, life: 1.0, t: DUSK },
    ],
    "silent-wave": [
        ...across("fx_ring", [0, 0, 0], { y: 1.0, g0: 0.4, g1: 4.4, life: 1.0, t: DUSK }),
        { m: "fx_moon", at: "foes", y: 1.4, g0: 0.8, g1: 2.8, roll: -3, life: 0.9, t: STEEL },
    ],
    "borrowed-face": [
        { m: "fx_skull", dx: -1.3, y: 1.5, g0: 0.7, g1: 1.2, life: 0.8, t: VIOLET },
        { m: "fx_skull", dx: 1.3, y: 1.5, g0: 0.7, g1: 1.2, d: 0.1, life: 0.8, t: VIOLET },
        { m: "fx_skull", y: 1.6, g0: 0.6, g1: 2.4, d: 0.35, life: 1.0, t: WHITE },
        { m: "fx_slash", y: 1.3, g0: 1.0, g1: 2.6, pitch: 0.4, d: 0.45, life: 0.45, t: BLOOD },
    ],
    "last-rites": [
        { m: "fx_cross", y: 1.6, g0: 2.4, g1: 1.3, life: 1.3, t: GOLD },
        { m: "fx_skull", y: 1.2, g0: 0.4, g1: 1.2, rise: 1.4, d: 0.25, life: 1.1, t: DUSK },
        { m: "fx_ring", y: 0.3, g0: 2.8, g1: 0.4, life: 0.9, t: VIOLET },
    ],
    "many-hands": [
        { m: "fx_hand", at: "party", dx: -1.3, y: 0.9, g0: 0.4, g1: 0.9, pitch: -0.3, rise: 0.5, life: 1.3, t: WHITE },
        { m: "fx_hand", at: "party", y: 1.0, g0: 0.5, g1: 1.1, rise: 0.5, d: 0.1, life: 1.3, t: GOLD },
        { m: "fx_hand", at: "party", dx: 1.3, y: 0.9, g0: 0.4, g1: 0.9, pitch: 0.3, rise: 0.5, d: 0.2, life: 1.3, t: WHITE },
        { m: "fx_ring", at: "party", y: 0.3, g0: 0.5, g1: 3.2, life: 1.0, t: GREEN },
    ],
    "hearth-wall": [
        ...[-1.5, -0.5, 0.5, 1.5].map((dx, i) => ({ m: "fx_shield", at: "party", dx, y: 1.0,
            g0: 0.4, g1: 0.75, d: i * 0.07, life: 1.3, t: GOLD })),
        { m: "fx_pillar", at: "party", y: 0.8, g0: 0.5, g1: 1.2, spin: 2, d: 0.2, life: 1.0, t: FIRE },
    ],
});

// Basic attacks read by weapon family, Phantasy Star style:
// each weapon swings and lands differently, not one same
// slash for everything.  Keys are weapon types.
const WEAPON_FX = {
    // "orbit": out from the thrower, along the row and back, this wide.
    boomerang: [
        { m: "fx_boomerang", at: "row", y: 1.3, g0: 0.5, g1: 0.5, roll: -26, orbit: 2.3, life: 0.85, t: [1.1, 1.15, 1.0] },
        { m: "fx_ring", at: "row", y: 1.0, g0: 0.4, g1: 2.6, d: 0.35, life: 0.5, t: [0.6, 1.2, 0.8] },
    ],
    "great-boomerang": [
        { m: "fx_greatboomerang", at: "row", y: 1.2, g0: 0.85, g1: 0.85, roll: 17, orbit: 2.3, life: 1.05, t: [1.1, 1.1, 1.15] },
        { m: "fx_shards", at: "row", y: 0.6, g0: 0.5, g1: 2.6, roll: 1, d: 0.42, life: 0.6, t: [1.2, 1.0, 0.7] },
        { m: "fx_ring", at: "row", y: 0.3, g0: 0.5, g1: 3.0, d: 0.42, life: 0.6, t: [1.3, 1.0, 0.55] },
    ],
    blade: [
        { m: "fx_slash", y: 1.35, g0: 1.1, g1: 2.2, spin: -8, yaw: 0.15, pitch: 0.1, life: 0.5, t: [0.85, 1.05, 1.35] },
        { m: "fx_ring", y: 0.9, g0: 0.35, g1: 1.7, spin: 0.4, life: 0.55, t: [0.8, 0.95, 1.25] },
    ],
    axe: [
        { m: "fx_slash", y: 1.3, g0: 1.3, g1: 2.5, spin: -4, yaw: 0.0, pitch: -0.9, life: 0.62, t: [1.35, 1.0, 0.55] },
        { m: "fx_ring", y: 0.4, g0: 0.4, g1: 2.2, spin: 0.4, life: 0.6, t: [1.3, 0.9, 0.45] },
    ],
    maul: [
        { m: "fx_spike", y: 0.7, g0: 0.7, g1: 2.0, spin: 0, life: 0.6, t: [1.3, 0.95, 0.5] },
        { m: "fx_ring", y: 0.25, g0: 0.5, g1: 2.8, spin: 0.3, life: 0.7, t: [1.25, 0.9, 0.45] },
    ],
    spear: [
        { m: "fx_bolt", y: 1.25, g0: 0.45, g1: 1.6, spin: 0, yaw: 0.2, life: 0.38, t: [1.1, 1.15, 0.85] },
        { m: "fx_ring", y: 1.1, g0: 0.25, g1: 1.2, spin: 0.4, life: 0.45, t: [1.0, 1.05, 0.8] },
    ],
    rapier: [
        { m: "fx_arc", dx: -0.15, y: 1.3, g0: 0.7, g1: 1.5, spin: -12, life: 0.32, t: [0.6, 1.3, 0.65] },
        { m: "fx_slash", dx: 0.15, y: 1.2, g0: 0.6, g1: 1.3, spin: 12, d: 0.11, life: 0.3, t: [0.6, 1.3, 0.65] },
    ],
    knives: [
        { m: "fx_arc", dx: -0.2, y: 1.3, g0: 0.75, g1: 1.6, spin: -11, yaw: 0.2, life: 0.36, t: [0.55, 1.3, 0.6] },
        { m: "fx_arc", dx: 0.2, y: 1.3, g0: 0.75, g1: 1.6, spin: 11, yaw: 3.34, d: 0.07, life: 0.36, t: [0.55, 1.3, 0.6] },
    ],
    bow: [
        { m: "fx_bolt", at: "party", y: 1.3, g0: 0.4, g1: 1.2, spin: 0, life: 0.3, t: [1.15, 1.1, 0.7] },
        { m: "fx_bolt", y: 1.25, g0: 0.5, g1: 1.7, spin: 0, d: 0.1, life: 0.34, t: [1.2, 1.15, 0.75] },
        { m: "fx_ring", y: 1.1, g0: 0.25, g1: 1.3, spin: 0.4, d: 0.1, life: 0.45, t: [1.15, 1.1, 0.7] },
    ],
    staff: [
        { m: "fx_burst", y: 1.25, g0: 0.5, g1: 1.9, spin: 4, life: 0.7, t: [1.2, 0.6, 0.35] },
        { m: "fx_orb", y: 1.35, g0: 0.4, g1: 1.3, spin: 2.5, life: 0.6, t: [1.3, 0.55, 0.3] },
    ],
    wand: [
        { m: "fx_bolt", y: 1.35, g0: 0.4, g1: 1.3, spin: 0, life: 0.4, t: [0.85, 0.6, 1.3] },
    ],
    orb: [
        { m: "fx_orb", y: 1.3, g0: 0.6, g1: 1.7, spin: -3, life: 0.75, t: [0.55, 0.95, 1.3] },
        { m: "fx_ring", y: 0.8, g0: 0.3, g1: 1.6, spin: 0.5, life: 0.6, t: [0.5, 0.9, 1.25] },
    ],
    handbell: [
        { m: "fx_canopy", y: 1.1, g0: 0.55, g1: 1.9, spin: 1.2, rise: 0.3, life: 0.8, t: [1.3, 0.95, 1.1] },
    ],
    censer: [
        { m: "fx_canopy", y: 1.1, g0: 0.55, g1: 1.9, spin: 1.2, rise: 0.3, life: 0.8, t: [0.75, 1.2, 0.65] },
    ],
    "chime-staff": [
        { m: "fx_canopy", y: 1.2, g0: 0.6, g1: 2.0, spin: 1.4, rise: 0.3, life: 0.85, t: [1.15, 0.9, 1.3] },
    ],
    scalpel: [
        { m: "fx_slash", y: 1.2, g0: 0.65, g1: 1.4, spin: -13, life: 0.3, t: [0.8, 1.25, 0.95] },
    ],
    beads: [
        { m: "fx_canopy", y: 1.05, g0: 0.5, g1: 1.7, spin: 1.0, rise: 0.35, life: 0.8, t: [0.7, 1.2, 0.75] },
    ],
};

// Skills struck with the weapon in hand: the weapon's own stroke, and the
// caster's school in its wake.  Three forms each of a blow and of a sweep,
// and each form gains a part: the last two of a line name them.
const ARM_LINES = [
    ["blade", "attack", "fx_burst", FIRE, "fx_bolt", "fx_sun",
        ["coil-cut", "arc-cut", "furnace-cut"], ["live-wire", "storm-wire", "lightning-reap"]],
    ["bell-mace", "smash", "fx_shards", VIOLET, "fx_canopy", "fx_skull",
        ["knell-blow", "tolling-blow", "last-knell"], ["grave-swing", "funeral-swing", "great-knell"]],
    ["censer", "attack", "fx_canopy", GREEN, "fx_orb", "fx_moon",
        ["smoke-lash", "ash-lash", "pyre-lash"], ["smoke-ring", "low-pall", "burning-pall"]],
];
const ARM_CLIP = new Map();
for (const [, clip, wake, t, second, third, blows, sweeps] of ARM_LINES) {
    const gain = [null, second, third];
    const parts = (k, at) => gain.slice(1, k + 1).map((m, i) => ({
        m, ...at, y: 1.4, g0: 0.4, g1: 1.2 + 0.3 * i, spin: 1.5, d: 0.15 + 0.05 * i, life: 0.8, t }));
    blows.forEach((id, k) => {
        ARM_CLIP.set(id, clip);
        const g = 1 + 0.12 * k;
        MOVE_FX[id] = [
            { m: "fx_slash", y: 1.3, g0: 0.8 * g, g1: 1.6 * g, spin: -11, life: 0.4, t },
            { m: wake, y: 1.15, g0: 0.4 * g, g1: 1.7 * g, spin: 2, rise: 0.2, d: 0.1, life: 0.7, t },
            ...parts(k, {}),
        ];
    });
    sweeps.forEach((id, k) => {
        ARM_CLIP.set(id, clip);
        const g = 1 + 0.12 * k;
        MOVE_FX[id] = [-1.1, 0, 1.1].flatMap((dx, i) => [
            { m: "fx_slash", at: "row", dx, y: 1.2, g0: 0.7 * g, g1: 1.5 * g, spin: -9, d: 0.07 * i, life: 0.4, t },
            { m: wake, at: "row", dx, y: 1.05, g0: 0.35 * g, g1: 1.4 * g, spin: 2, rise: 0.2, d: 0.1 + 0.07 * i, life: 0.7, t },
        ]).concat(parts(k, { at: "row" }));
    });
}
WEAPON_FX["bell-mace"] = [
    { m: "fx_slash", y: 1.3, g0: 0.8, g1: 1.6, spin: -9, life: 0.4, t: [1.3, 1.1, 0.7] },
    { m: "fx_ring", y: 1.1, g0: 0.35, g1: 1.8, spin: 0.5, d: 0.08, life: 0.6, t: [1.1, 0.75, 1.3] },
];

// How a hero moves to strike with such a skill, or undefined.
export function armClip(move) {
    return ARM_CLIP.get(move);
}

export class FxBurstSystem {
    constructor(device, sceneBindGroupLayout) {
        this.device = device;
        this.meshes = new Map();
        this.bursts = [];
        this.instData = new Float32Array(MAX_FX * 12);

        this.instLayout = device.createBindGroupLayout({
            entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
        });
        this.instBuf = device.createBuffer({
            size: this.instData.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.instBindGroup = device.createBindGroup({
            layout: this.instLayout,
            entries: [{ binding: 0, resource: { buffer: this.instBuf } }],
        });

        const module = device.createShaderModule({ code: NOTE_WGSL });
        this.pipeline = device.createRenderPipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [sceneBindGroupLayout, this.instLayout] }),
            vertex: { module, entryPoint: "vsNote", buffers: VERTEX_BUFFER_LAYOUT },
            fragment: {
                module,
                entryPoint: "fsFx",
                targets: [{
                    format: "rgba16float",
                    blend: {
                        color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                        alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                    },
                }],
            },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
        });

        this._preload();
    }

    _preload() {
        for (const name of FX_FILES) {
            fetch(`/webgpu/models/${name}.bin?v=1`)
                .then((r) => (r.ok ? r.arrayBuffer() : null))
                .then((buf) => {
                    if (!buf || buf.byteLength < 16) return;
                    const dv = new DataView(buf);
                    if (dv.getUint32(0, true) !== 0x48534d56) return; // "VMSH"
                    const vcount = dv.getUint32(8, true);
                    const icount = dv.getUint32(12, true);
                    const vBytes = vcount * 16 * 4;
                    const iBytes = icount * 4;
                    if (16 + vBytes + iBytes > buf.byteLength) return;
                    const vBuf = this.device.createBuffer({
                        size: vBytes,
                        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
                    });
                    const iBuf = this.device.createBuffer({
                        size: iBytes,
                        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
                    });
                    this.device.queue.writeBuffer(vBuf, 0, new Uint8Array(buf, 16, vBytes));
                    this.device.queue.writeBuffer(iBuf, 0, new Uint8Array(buf, 16 + vBytes, iBytes));
                    this.meshes.set(name, { vBuf, iBuf, icount });
                })
                .catch(() => {});
        }
    }

    _push(b) {
        this.bursts.push(b);
        if (this.bursts.length > MAX_FX)
            this.bursts.splice(0, this.bursts.length - MAX_FX);
    }

    _spawnSpec(spec, targetX, time, targetZ, first = true) {
        for (const b of spec) {
            const party = b.at === "party", foes = b.at === "foes" || b.at === "row";
            // What plays over the whole row or the party is played once.
            if (!first && (party || foes)) continue;
            this._push({
                mesh: b.m,
                x: (party || foes ? 0 : targetX) + (b.dx || 0),
                y: b.y,
                z: (party ? -0.35 : b.at === "foes" ? -1.15 : targetZ) + (b.dz || 0),
                start: time + (b.d || 0),
                life: b.life || 0.8,
                g0: b.g0, g1: b.g1,
                spin: b.spin || 0,
                yaw: b.yaw || 0,
                pitch: b.pitch || 0,
                rise: b.rise || 0,
                roll: b.roll || 0,
                orbit: b.orbit || 0,
                tint: b.t,
            });
        }
    }

    // ftype follows triggerSpellCloth: 1 hit, 2 ember, 3 arcane,
    // 4 heal/item, 7 wind spirit, 8 bell.  A named move uses its
    // own visual from MOVE_FX when it has one.
    // A move that reaches several is spawned on each, first on one of them.
    spawn(ftype, targetX, time, move = "", targetZ = -1.15, first = true) {
        const key = String(move || "").toLowerCase().replace(/\s+/g, "-");
        if (key && MOVE_FX[key]) {
            this._spawnSpec(MOVE_FX[key], targetX, time, targetZ, first);
            return;
        }
        if (key && WEAPON_FX[key]) {
            this._spawnSpec(WEAPON_FX[key], targetX, time, targetZ, first);
            return;
        }
        if (ftype === 4 && !first) return;
        const Z = targetZ;
        if (ftype === 1) {
            // A weapon hit is a sword slash across the target:
            // the broad crescent blade sweeps once, then the
            // shock ring.  (Was two fx_arc ribbons, which read
            // as a magic swirl, not a cut.)
            this._push({ mesh: "fx_slash", x: targetX, y: 1.32, z: Z + 0.14,
                start: time, life: 0.42, g0: 0.9, g1: 1.7, spin: -10.0,
                yaw: 0.15, pitch: 0.1, rise: -0.08, tint: [1.35, 1.30, 1.15] });
            this._push({ mesh: "fx_ring", x: targetX, y: 1.15, z: Z + 0.07,
                start: time, life: 0.55, g0: 0.35, g1: 1.9, spin: 0.6,
                yaw: 0, pitch: 0, rise: 0, tint: [1.15, 1.05, 0.85] });
        } else if (ftype === 2) {
            this._push({ mesh: "fx_burst", x: targetX, y: 1.25, z: Z,
                start: time, life: 0.85, g0: 0.5, g1: 1.9, spin: 5.5,
                yaw: 0, pitch: 0, rise: 0.25, tint: [1.2, 1.05, 0.9] });
            if (this.meshes.has("fx_orb"))
                this._push({ mesh: "fx_orb", x: targetX, y: 1.25, z: Z,
                    start: time, life: 0.85, g0: 0.45, g1: 1.65, spin: -4.0,
                    yaw: 0, pitch: 0, rise: 0.25, tint: [1.25, 1.1, 0.95] });
            this._push({ mesh: "fx_ring", x: targetX, y: 0.45, z: Z,
                start: time, life: 0.85, g0: 0.4, g1: 2.5, spin: 0.4,
                yaw: 0, pitch: 0, rise: 0, tint: [1.2, 0.75, 0.35] });
        } else if (ftype === 3 || ftype === 7) {
            const cyan = ftype === 7;
            this._push({ mesh: cyan ? "fx_arc" : "fx_bolt", x: targetX - 0.35, y: 1.45, z: Z,
                start: time, life: 0.8, g0: 0.7, g1: 1.5, spin: 3.6,
                yaw: 0.3, pitch: 0.35, rise: 0,
                tint: cyan ? [0.55, 1.15, 0.85] : [1.05, 0.75, 1.25] });
            this._push({ mesh: "fx_arc", x: targetX + 0.35, y: 1.30, z: Z,
                start: time + 0.07, life: 0.8, g0: 0.7, g1: 1.5, spin: -3.6,
                yaw: -0.3 + Math.PI, pitch: -0.35, rise: 0,
                tint: cyan ? [0.5, 1.0, 0.8] : [0.6, 1.05, 1.25] });
        } else if (ftype === 4) {
            this._push({ mesh: "fx_canopy", x: 0.0, y: 0.85, z: -0.35,
                start: time, life: 0.95, g0: 0.6, g1: 1.7, spin: 0.5,
                yaw: 0, pitch: 0, rise: 0.55, tint: [0.55, 1.25, 0.8] });
        } else if (ftype === 8) {
            this._push({ mesh: "fx_canopy", x: targetX, y: 1.05, z: Z,
                start: time, life: 0.95, g0: 0.6, g1: 1.9, spin: 0.7,
                yaw: 0, pitch: 0, rise: 0.5, tint: [1.25, 1.05, 0.5] });
        }
    }

    draw(pass, sceneBindGroup, time) {
        if (this.bursts.length === 0 || this.meshes.size === 0) return;
        const alive = [];
        for (const b of this.bursts)
            if (time - b.start < b.life) alive.push(b);
        this.bursts = alive;
        if (alive.length === 0) return;

        const buckets = new Map();
        for (const b of alive) {
            if (time - b.start < 0) continue;
            if (!this.meshes.has(b.mesh)) continue;
            let list = buckets.get(b.mesh);
            if (!list) { list = []; buckets.set(b.mesh, list); }
            list.push(b);
        }
        if (buckets.size === 0) return;

        let cursor = 0;
        const draws = [];
        for (const [meshName, items] of buckets.entries()) {
            const first = cursor;
            for (const b of items) {
                if (cursor >= MAX_FX) break;
                const age = time - b.start;
                const u = age / b.life;
                const ease = 1.0 - Math.pow(1.0 - u, 3.0);
                const sc = b.g0 + (b.g1 - b.g0) * ease;
                const o = cursor * 12;
                const turn = u * Math.PI * 2;
                this.instData[o + 0] = b.x - (b.orbit || 0) * Math.sin(turn);
                this.instData[o + 1] = b.y + (b.rise || 0) * u;
                this.instData[o + 2] = b.z + (b.orbit ? 0.75 * (1 + Math.cos(turn)) : 0);
                this.instData[o + 3] = sc;
                this.instData[o + 4] = b.yaw + age * b.spin;
                this.instData[o + 5] = SOLID.has(b.mesh) ? 1 : 0;
                this.instData[o + 6] = b.pitch + age * (b.roll || 0);
                this.instData[o + 7] = (b.orbit ? Math.min(1, (1 - u) * 8)
                    : SOLID.has(b.mesh) ? Math.min(1, (1 - u) * 2.2) : Math.pow(1.0 - u, 1.4)) * 0.95;
                this.instData[o + 8] = b.tint[0];
                this.instData[o + 9] = b.tint[1];
                this.instData[o + 10] = b.tint[2];
                this.instData[o + 11] = 1.25 + 0.4 * Math.sin(age * 12.0);
                cursor++;
            }
            const count = cursor - first;
            if (count > 0) draws.push({ mesh: this.meshes.get(meshName), first, count });
        }
        if (cursor === 0) return;

        this.device.queue.writeBuffer(this.instBuf, 0, this.instData.subarray(0, cursor * 12));
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, sceneBindGroup);
        pass.setBindGroup(1, this.instBindGroup);
        for (const d of draws) {
            pass.setVertexBuffer(0, d.mesh.vBuf);
            pass.setIndexBuffer(d.mesh.iBuf, "uint32");
            pass.drawIndexed(d.mesh.icount, d.count, 0, 0, d.first);
        }
    }
}
