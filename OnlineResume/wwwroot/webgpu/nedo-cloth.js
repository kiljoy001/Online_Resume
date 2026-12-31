import { MAX_WEARERS } from "./capes.js?v=4";
// Real-time WebGPU Compute implementation of NVIDIA/DUT's
// Neural Deformable Optimizer (NeDO — 113,574 pretrained parameters from zhojyu/nedo).
// Uses only 6 storage buffers and 2 uniform ones (strictly <= WebGPU's guaranteed maxStorageBuffersPerShaderStage=8)
// and validates with pushErrorScope so it can never poison the main 3D render pass.

const NEDO_WGSL = /* wgsl */ `
struct SimParams {
    numVerts: u32,
    numEdges: u32,
    dt: f32,
    time: f32,
    windX: f32,
    windY: f32,
    windZ: f32,
    stiffness: f32,
    blastX: f32,
    blastY: f32,
    blastZ: f32,
    blastStrength: f32,
    iterIndex: u32,
    numIters: u32,
    damping: f32,
    gravity: f32,
};

struct VertexState {
    pos: vec4f,      // xyz = current pos, w = pinned (1.0 = pinned, 0.0 = free)
    prevPos: vec4f,  // xyz = pos at start of frame, w = mass
    vel: vec4f,      // xyz = velocity, w = spare
    inert: vec4f,    // xyz = inertial target x_tilde, w = spare
    grad: vec4f,     // xyz = current analytical gradient, w = spare
    lastGrad: vec4f, // xyz = previous iter gradient, w = spare
    lastUpd: vec4f,  // xyz = previous iter update, w = spare
    color: vec4f,    // rgba tint for rendering
    uvMeta: vec4f,   // xy = uv, z = matId, w = seed
};

struct Edge {
    other: u32,
    restLen: f32,
    stiffScale: f32,
    pad: f32,
};

// Exact tensor offsets into nedo_weights.bin (113,574 float32s)
const OFF_ENC0_W: u32 = 0u;
const OFF_ENC0_B: u32 = 864u;
const OFF_ENC2_W: u32 = 960u;
const OFF_ENC2_B: u32 = 10176u;
const OFF_N1_W: u32   = 10272u;
const OFF_N1_B: u32   = 10368u;
const OFF_PROJ_W: u32 = 10464u;
const OFF_PROJ_B: u32 = 19680u;
const OFF_N2_W: u32   = 19776u;
const OFF_N2_B: u32   = 19872u;
const OFF_MLP0_W: u32 = 19968u;
const OFF_MLP0_B: u32 = 56832u;
const OFF_MLP2_W: u32 = 57216u;
const OFF_MLP2_B: u32 = 94080u;
const OFF_ON_W: u32   = 94176u;
const OFF_ON_B: u32   = 94272u;
const OFF_DIR0_W: u32 = 94368u;
const OFF_DIR0_B: u32 = 103584u;
const OFF_DIR2_W: u32 = 103680u;
const OFF_DIR2_B: u32 = 103968u;
const OFF_SCL0_W: u32 = 103971u;
const OFF_SCL0_B: u32 = 113187u;
const OFF_SCL2_W: u32 = 113283u;
const OFF_SCL2_B: u32 = 113571u;

// Only 6 storage buffers total (safe on every WebGPU adapter!)
// scratch layout:
//   [0..3]: gradRms, logScaleX, logScaleY, logScaleZ
//   [4 .. 4 + N*96): h0
//   [4 + N*96 .. 4 + 2*N*96): hNorm1
//   [4 + 2*N*96 .. 4 + 3*N*96): hOut
//   [4 + 3*N*96 .. 4 + 3*N*96 + N*3): dirs
@group(0) @binding(0) var<uniform> p: SimParams;
@group(0) @binding(1) var<storage, read> W: array<f32>;
@group(0) @binding(2) var<storage, read_write> verts: array<VertexState>;
@group(0) @binding(3) var<storage, read> rowPtr: array<u32>;
@group(0) @binding(4) var<storage, read> edges: array<Edge>;
@group(0) @binding(5) var<storage, read_write> scratch: array<f32>;
@group(0) @binding(6) var<storage, read_write> renderVerts: array<f32>;

// Who wears a cape: x = its first vertex, y = columns, z = rows, w = how many
// limbs; how far they have gone since the last step, and w = 1 when the last
// column is sewn to the first, as a skirt is; and the limbs, each two
// points with the body's thickness there.
struct Wearer {
    info: vec4f,
    shift: vec4f,
    limbs: array<vec4f, 18>,
};
@group(0) @binding(7) var<uniform> wearers: array<Wearer, 5>;

// Keep a point where it may be: above the floor, before its wall, no further
// from where it hangs than the cloth is long, and outside whoever wears it.
fn hold(i: u32, v: VertexState, to: vec3f) -> vec3f {
    var np = vec3f(to.x, max(0.08, to.y), to.z);
    let wn = vec2f(v.vel.w, v.grad.w);
    if (dot(wn, wn) > 0.5) {
        let d = np.x * wn.x + np.z * wn.y - v.lastGrad.w;
        if (d < 0.0) {
            np.x -= d * wn.x;
            np.z -= d * wn.y;
        }
    }
    let who = u32(v.lastUpd.w + 0.5);
    if (who == 0u) { return np; }
    let info = vec4u(wearers[who - 1u].info);
    let pin = verts[info.x + (i - info.x) % info.y].pos.xyz;
    let line = np - pin;
    let far = length(line);
    if (far > v.lastGrad.w) { np = pin + line * (v.lastGrad.w / far); }
    for (var k = 0u; k < info.w; k++) {
        let a = wearers[who - 1u].limbs[k * 2u];
        let b = wearers[who - 1u].limbs[k * 2u + 1u];
        let ab = b.xyz - a.xyz;
        let t = clamp(dot(np - a.xyz, ab) / max(1e-6, dot(ab, ab)), 0.0, 1.0);
        let off = np - (a.xyz + ab * t);
        let r = mix(a.w, b.w, t);
        let d = length(off);
        if (d < r && d > 1e-5) { np += off * ((r - d) / d); }
    }
    return np;
}

fn offH0(i: u32) -> u32 { return 4u + i * 96u; }
fn offHN1(i: u32) -> u32 { return 4u + p.numVerts * 96u + i * 96u; }
fn offHOut(i: u32) -> u32 { return 4u + p.numVerts * 192u + i * 96u; }
fn offDir(i: u32) -> u32 { return 4u + p.numVerts * 288u + i * 3u; }

fn silu(x: f32) -> f32 {
    return x / (1.0 + exp(-clamp(x, -20.0, 20.0)));
}

fn gelu(x: f32) -> f32 {
    let c = clamp(x, -10.0, 10.0);
    return 0.5 * c * (1.0 + tanh(0.7978845608 * (c + 0.044715 * c * c * c)));
}

fn softClip(v: vec3f) -> vec3f {
    return 10.0 * tanh(clamp(v / 10.0, vec3f(-8.0), vec3f(8.0)));
}

@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    var v = verts[i];
    // Cloth goes most of the way with who wears it, and trails the rest.
    let who = u32(v.lastUpd.w + 0.5);
    if (who > 0u && v.pos.w < 0.5) {
        // A short skirt keeps closer, or a lunge would throw it up.
        let gone = wearers[who - 1u].shift;
        v.pos = vec4f(v.pos.xyz + gone.xyz * mix(0.8, 0.97, gone.w), v.pos.w);
    }
    v.prevPos = vec4f(v.pos.xyz, v.prevPos.w);
    if (v.pos.w < 0.5) {
        // Heavy cloth, a banner on a wall, soon hangs still again: the gusts come
        // near its own swing, and would work it up to stand straight out.
        let keeps = select(p.damping, 0.90, v.prevPos.w > 0.12);
        let inert = v.pos.xyz + (p.dt * keeps) * v.vel.xyz;
        v.inert = vec4f(inert, v.inert.w);
        let np = hold(i, v, vec3f(inert.x, inert.y - p.gravity * p.dt * p.dt, inert.z));
        v.pos = vec4f(np, 0.0);
    } else {
        v.inert = vec4f(v.pos.xyz, v.inert.w);
    }
    v.lastGrad = vec4f(0.0, 0.0, 0.0, v.lastGrad.w);
    v.lastUpd = vec4f(0.0, 0.0, 0.0, v.lastUpd.w);
    verts[i] = v;
    if (i == 0u) {
        scratch[0] = 1.0;
        scratch[1] = -4.2;
        scratch[2] = -4.2;
        scratch[3] = -4.2;
    }
}

@compute @workgroup_size(64)
fn computeGrad(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    var v = verts[i];
    if (v.pos.w > 0.5) {
        v.grad = vec4f(0.0, 0.0, 0.0, v.grad.w);
        verts[i] = v;
        return;
    }

    let pos = v.pos.xyz;
    let mass = max(0.01, v.prevPos.w);
    let invDt2 = 1.0 / max(1e-5, p.dt * p.dt);

    var g = (mass * invDt2) * (pos - v.inert.xyz);
    g.y += mass * p.gravity;

    let phase = v.uvMeta.w * 6.28318;
    let gust = 0.60
        + 0.50 * sin(p.time * 1.45 + pos.x * 0.35 + phase)
        + 0.35 * sin(p.time * 3.10 - pos.y * 2.1 + pos.z * 0.45 + phase);
    let ripple = sin(p.time * 6.2 - pos.y * 3.8 + pos.x * 1.6 + phase) * 3.2 * select(1.0, 0.25, mass > 0.12);
    let lift = (0.35 + 0.35 * sin(p.time * 2.4 + pos.x * 0.8 + phase)) * abs(p.windX + p.windZ) * 0.14;
    let wind = vec3f(
        p.windX * gust + ripple * 0.75,
        p.windY + lift,
        p.windZ * gust + ripple
    );
    g -= mass * wind;

    if (p.blastStrength > 0.01) {
        let d = pos - vec3f(p.blastX, p.blastY, p.blastZ);
        let dist2 = dot(d, d) + 0.35;
        let dir = d * inverseSqrt(dist2);
        let f = p.blastStrength / dist2;
        g -= dir * (mass * f);
    } else if (p.blastStrength < -0.01) {
        // Swirling Windspirit / Healing Vortex (tangential cyclone + gentle upward lift!)
        let d = pos - vec3f(p.blastX, p.blastY, p.blastZ);
        let r2 = d.x * d.x + d.z * d.z + 0.25;
        let invR = inverseSqrt(r2);
        let tang = vec3f(-d.z * invR, 0.38, d.x * invR);
        let swirl = abs(p.blastStrength) * invR;
        g -= tang * (mass * swirl);
    }

    let e0 = rowPtr[i];
    let e1 = rowPtr[i + 1u];
    for (var e = e0; e < e1; e++) {
        let ed = edges[e];
        let diff = pos - verts[ed.other].pos.xyz;
        let len = length(diff);
        if (len > 1e-5) {
            let k = p.stiffness * ed.stiffScale;
            g += (k * (len - ed.restLen) / len) * diff;
        }
    }

    v.grad = vec4f(g, v.grad.w);
    verts[i] = v;
}

var<workgroup> rmsRed: array<f32, 64>;
var<workgroup> rmsCnt: array<f32, 64>;

@compute @workgroup_size(64)
fn computeRms(@builtin(local_invocation_index) lid: u32) {
    var sumSq: f32 = 0.0;
    var count: f32 = 0.0;
    for (var i = lid; i < p.numVerts; i += 64u) {
        let v = verts[i];
        if (v.pos.w < 0.5) {
            sumSq += dot(v.grad.xyz, v.grad.xyz);
            count += 3.0;
        }
    }
    rmsRed[lid] = sumSq;
    rmsCnt[lid] = count;
    workgroupBarrier();
    for (var s = 32u; s > 0u; s >>= 1u) {
        if (lid < s) {
            rmsRed[lid] += rmsRed[lid + s];
            rmsCnt[lid] += rmsCnt[lid + s];
        }
        workgroupBarrier();
    }
    if (lid == 0u) {
        scratch[0] = sqrt(max(1e-12, rmsRed[0] / max(1.0, rmsCnt[0])));
    }
}

var<workgroup> sh96: array<f32, 96>;
var<workgroup> sh384: array<f32, 384>;
var<workgroup> shRed: array<f32, 96>;

@compute @workgroup_size(96)
fn encodePass(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) r: u32) {
    let i = wid.x;
    if (i >= p.numVerts) { return; }
    if (r < 9u) {
        let v = verts[i];
        var val: f32 = 0.0;
        if (v.pos.w < 0.5) {
            if (r < 3u) {
                let gRms = max(1e-8, scratch[0]);
                val = softClip(v.grad.xyz / gRms)[r];
            } else if (r < 6u) {
                let gRms = max(1e-8, scratch[0]);
                val = softClip(v.lastGrad.xyz / gRms)[r - 3u];
            } else {
                let uScale = vec3f(
                    max(1e-9, exp(scratch[1])),
                    max(1e-9, exp(scratch[2])),
                    max(1e-9, exp(scratch[3]))
                );
                val = softClip(v.lastUpd.xyz / uScale)[r - 6u];
            }
        }
        sh96[r] = val;
    }
    workgroupBarrier();

    var acc0 = W[OFF_ENC0_B + r];
    let wOff0 = OFF_ENC0_W + r * 9u;
    for (var c = 0u; c < 9u; c++) {
        acc0 += W[wOff0 + c] * sh96[c];
    }
    let a0r = silu(acc0);
    workgroupBarrier();
    sh96[r] = a0r;
    workgroupBarrier();

    var acc1 = W[OFF_ENC2_B + r];
    let wOff1 = OFF_ENC2_W + r * 96u;
    for (var c = 0u; c < 96u; c++) {
        acc1 += W[wOff1 + c] * sh96[c];
    }

    shRed[r] = acc1;
    workgroupBarrier();
    if (r < 32u) { shRed[r] += shRed[r + 32u] + shRed[r + 64u]; }
    workgroupBarrier();
    if (r < 16u) { shRed[r] += shRed[r + 16u]; }
    workgroupBarrier();
    if (r < 8u) { shRed[r] += shRed[r + 8u]; }
    workgroupBarrier();
    if (r < 4u) { shRed[r] += shRed[r + 4u]; }
    workgroupBarrier();
    if (r < 2u) { shRed[r] += shRed[r + 2u]; }
    workgroupBarrier();
    let mean = (shRed[0] + shRed[1]) / 96.0;
    workgroupBarrier();

    let d = acc1 - mean;
    shRed[r] = d * d;
    workgroupBarrier();
    if (r < 32u) { shRed[r] += shRed[r + 32u] + shRed[r + 64u]; }
    workgroupBarrier();
    if (r < 16u) { shRed[r] += shRed[r + 16u]; }
    workgroupBarrier();
    if (r < 8u) { shRed[r] += shRed[r + 8u]; }
    workgroupBarrier();
    if (r < 4u) { shRed[r] += shRed[r + 4u]; }
    workgroupBarrier();
    if (r < 2u) { shRed[r] += shRed[r + 2u]; }
    workgroupBarrier();
    let invStd = inverseSqrt((shRed[0] + shRed[1]) / 96.0 + 1e-5);

    scratch[offH0(i) + r] = acc1;
    scratch[offHN1(i) + r] = (d * invStd) * W[OFF_N1_W + r] + W[OFF_N1_B + r];
}

@compute @workgroup_size(96)
fn blockPass(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_index) r: u32) {
    let i = wid.x;
    if (i >= p.numVerts) { return; }
    let b0 = offH0(i);
    let b1 = offHN1(i);

    var nbMean = scratch[b1 + r];
    let e0 = rowPtr[i];
    let e1 = rowPtr[i + 1u];
    let deg = f32(e1 - e0 + 1u);
    for (var e = e0; e < e1; e++) {
        nbMean += scratch[offHN1(edges[e].other) + r];
    }
    sh96[r] = nbMean / deg;
    workgroupBarrier();

    var accP = W[OFF_PROJ_B + r];
    let wOffP = OFF_PROJ_W + r * 96u;
    for (var c = 0u; c < 96u; c++) {
        accP += W[wOffP + c] * sh96[c];
    }
    var x = scratch[b0 + r] + accP;

    shRed[r] = x;
    workgroupBarrier();
    if (r < 32u) { shRed[r] += shRed[r + 32u] + shRed[r + 64u]; }
    workgroupBarrier();
    if (r < 16u) { shRed[r] += shRed[r + 16u]; }
    workgroupBarrier();
    if (r < 8u) { shRed[r] += shRed[r + 8u]; }
    workgroupBarrier();
    if (r < 4u) { shRed[r] += shRed[r + 4u]; }
    workgroupBarrier();
    if (r < 2u) { shRed[r] += shRed[r + 2u]; }
    workgroupBarrier();
    let mean2 = (shRed[0] + shRed[1]) / 96.0;
    workgroupBarrier();

    let d2 = x - mean2;
    shRed[r] = d2 * d2;
    workgroupBarrier();
    if (r < 32u) { shRed[r] += shRed[r + 32u] + shRed[r + 64u]; }
    workgroupBarrier();
    if (r < 16u) { shRed[r] += shRed[r + 16u]; }
    workgroupBarrier();
    if (r < 8u) { shRed[r] += shRed[r + 8u]; }
    workgroupBarrier();
    if (r < 4u) { shRed[r] += shRed[r + 4u]; }
    workgroupBarrier();
    if (r < 2u) { shRed[r] += shRed[r + 2u]; }
    workgroupBarrier();
    let invStd2 = inverseSqrt((shRed[0] + shRed[1]) / 96.0 + 1e-5);
    let xn2 = (d2 * invStd2) * W[OFF_N2_W + r] + W[OFF_N2_B + r];
    workgroupBarrier();
    sh96[r] = xn2;
    workgroupBarrier();

    for (var k = 0u; k < 4u; k++) {
        let mRow = k * 96u + r;
        var accM0 = W[OFF_MLP0_B + mRow];
        let wOffM0 = OFF_MLP0_W + mRow * 96u;
        for (var c = 0u; c < 96u; c++) {
            accM0 += W[wOffM0 + c] * sh96[c];
        }
        sh384[mRow] = gelu(accM0);
    }
    workgroupBarrier();

    var accM2 = W[OFF_MLP2_B + r];
    let wOffM2 = OFF_MLP2_W + r * 384u;
    for (var c = 0u; c < 384u; c++) {
        accM2 += W[wOffM2 + c] * sh384[c];
    }
    x = x + accM2;

    shRed[r] = x;
    workgroupBarrier();
    if (r < 32u) { shRed[r] += shRed[r + 32u] + shRed[r + 64u]; }
    workgroupBarrier();
    if (r < 16u) { shRed[r] += shRed[r + 16u]; }
    workgroupBarrier();
    if (r < 8u) { shRed[r] += shRed[r + 8u]; }
    workgroupBarrier();
    if (r < 4u) { shRed[r] += shRed[r + 4u]; }
    workgroupBarrier();
    if (r < 2u) { shRed[r] += shRed[r + 2u]; }
    workgroupBarrier();
    let mean3 = (shRed[0] + shRed[1]) / 96.0;
    workgroupBarrier();

    let d3 = x - mean3;
    shRed[r] = d3 * d3;
    workgroupBarrier();
    if (r < 32u) { shRed[r] += shRed[r + 32u] + shRed[r + 64u]; }
    workgroupBarrier();
    if (r < 16u) { shRed[r] += shRed[r + 16u]; }
    workgroupBarrier();
    if (r < 8u) { shRed[r] += shRed[r + 8u]; }
    workgroupBarrier();
    if (r < 4u) { shRed[r] += shRed[r + 4u]; }
    workgroupBarrier();
    if (r < 2u) { shRed[r] += shRed[r + 2u]; }
    workgroupBarrier();
    let invStd3 = inverseSqrt((shRed[0] + shRed[1]) / 96.0 + 1e-5);
    let normOut = (d3 * invStd3) * W[OFF_ON_W + r] + W[OFF_ON_B + r];
    scratch[offHOut(i) + r] = normOut;
    sh96[r] = normOut;
    workgroupBarrier();

    var accD0 = W[OFF_DIR0_B + r];
    let wOffD0 = OFF_DIR0_W + r * 96u;
    for (var c = 0u; c < 96u; c++) {
        accD0 += W[wOffD0 + c] * sh96[c];
    }
    let dh = silu(accD0);
    workgroupBarrier();
    sh96[r] = dh;
    workgroupBarrier();

    if (r < 3u) {
        var accD2 = W[OFF_DIR2_B + r];
        let wOffD2 = OFF_DIR2_W + r * 96u;
        for (var c = 0u; c < 96u; c++) {
            accD2 += W[wOffD2 + c] * sh96[c];
        }
        scratch[offDir(i) + r] = tanh(clamp(accD2, -10.0, 10.0));
    }
}

var<workgroup> avgSh: array<f32, 96>;

// One thread per hidden dim: average hOut over verts, then the
// scale-controller MLP.  Same sums in the same order as the old
// serial kernel; only the thread assignment changed.
@compute @workgroup_size(96)
fn scaleAvg(@builtin(local_invocation_index) lid: u32) {
    let r = lid;
    let invN = 1.0 / max(1.0, f32(p.numVerts));
    var acc: f32 = 0.0;
    for (var i = 0u; i < p.numVerts; i++) {
        acc += scratch[offHOut(i) + r];
    }
    avgSh[r] = acc * invN;
    workgroupBarrier();
    var sacc = W[OFF_SCL0_B + r];
    let wOff = OFF_SCL0_W + r * 96u;
    for (var c = 0u; c < 96u; c++) {
        sacc += W[wOff + c] * avgSh[c];
    }
    avgSh[r] = silu(sacc);
    workgroupBarrier();
    if (r < 3u) {
        var cacc = W[OFF_SCL2_B + r];
        let w2 = OFF_SCL2_W + r * 96u;
        for (var c = 0u; c < 96u; c++) {
            cacc += W[w2 + c] * avgSh[c];
        }
        let ctrl = 2.0 * tanh(clamp(cacc * 0.5, -10.0, 10.0)) - 1.0;
        scratch[1u + r] = clamp(scratch[1u + r] + ctrl, -12.0, -1.6);
    }
}

@compute @workgroup_size(64)
fn applyStep(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    var v = verts[i];
    if (v.pos.w < 0.5) {
        let sc = vec3f(exp(scratch[1]), exp(scratch[2]), exp(scratch[3]));
        let bDir = offDir(i);
        let d3 = vec3f(scratch[bDir], scratch[bDir + 1u], scratch[bDir + 2u]);
        var upd = clamp(sc * d3, vec3f(-0.18), vec3f(0.18));
        if (v.lastUpd.w > 0.5) {
            // The network's steps are sized by the whole cloth's need and
            // never grow small, which shivers.  A cape's point goes no
            // further than what pulls on it could take it.
            let most = 1.5 * length(v.grad.xyz) / (v.prevPos.w / max(1e-5, p.dt * p.dt) + p.stiffness * 5.0);
            let len = length(upd);
            if (len > most) { upd *= most / len; }
        }
        let np = hold(i, v, v.pos.xyz + upd);
        v.pos = vec4f(np, 0.0);
        v.lastGrad = vec4f(v.grad.xyz, v.lastGrad.w);
        v.lastUpd = vec4f(upd, v.lastUpd.w);
        verts[i] = v;
    }
}

// A cape is looked at closely, and few steps of the solver leave its threads
// long and short by turns: draw each point to where its threads would have
// it, all at once (easeTo finds the place, easeOn goes there).
@compute @workgroup_size(64)
fn easeTo(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    let v = verts[i];
    if (v.lastUpd.w < 0.5 || v.pos.w > 0.5) { return; }
    var sum = vec3f(0.0);
    var n = 0.0;
    for (var e = rowPtr[i]; e < rowPtr[i + 1u]; e++) {
        let ed = edges[e];
        let o = verts[ed.other].pos;
        let line = o.xyz - v.pos.xyz;
        let len = length(line);
        // The one that hangs fast does not come to meet it.
        let share = select(0.5, 1.0, o.w > 0.5) * ed.stiffScale;
        if (len > 1e-5) { sum += line * ((len - ed.restLen) / len * share); }
        n += ed.stiffScale;
    }
    verts[i].grad = vec4f(v.pos.xyz + sum * (1.6 / max(n, 1.0)), v.grad.w);
}

@compute @workgroup_size(64)
fn easeOn(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    let v = verts[i];
    if (v.lastUpd.w < 0.5 || v.pos.w > 0.5) { return; }
    verts[i].pos = vec4f(hold(i, v, v.grad.xyz), 0.0);
}

@compute @workgroup_size(64)
fn finalizeVel(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    var v = verts[i];
    if (v.pos.w < 0.5) {
        let invDt = 1.0 / max(1e-4, p.dt);
        let vel = clamp((v.pos.xyz - v.prevPos.xyz) * invDt, vec3f(-8.0), vec3f(8.0));
        // Heavy cloth close to a body soon comes to rest, a skirt sooner, and
        // that does not fly upwards.
        let who = u32(v.lastUpd.w + 0.5);
        var keep = vec3f(1.0);
        if (who > 0u) {
            let sewn = wearers[who - 1u].shift.w > 0.5;
            keep = select(vec3f(0.90), vec3f(0.80, select(0.80, 0.25, vel.y > 0.0), 0.80), sewn);
        }
        v.vel = vec4f(vel * keep, v.vel.w);
        verts[i] = v;
    }
}

@compute @workgroup_size(64)
fn writeRenderVerts(@builtin(global_invocation_id) gid: vec3u) {
    let i = gid.x;
    if (i >= p.numVerts) { return; }
    let v = verts[i];
    let pos = v.pos.xyz;

    var nrm = vec3f(0.0, 0.0, 0.0);
    let e0 = rowPtr[i];
    let e1 = rowPtr[i + 1u];
    let cnt = e1 - e0;
    if (cnt >= 2u) {
        let d0 = verts[edges[e0].other].pos.xyz - pos;
        let d1 = verts[edges[e0 + 1u].other].pos.xyz - pos;
        let c = cross(d0, d1);
        if (dot(c, c) > 1e-8) { nrm += normalize(c); }
        if (cnt >= 4u) {
            let d2 = verts[edges[e0 + 2u].other].pos.xyz - pos;
            let d3 = verts[edges[e0 + 3u].other].pos.xyz - pos;
            let c2 = cross(d2, d3);
            if (dot(c2, c2) > 1e-8) { nrm += normalize(c2); }
        }
    }
    if (dot(nrm, nrm) < 1e-6) {
        nrm = vec3f(0.0, 0.0, 1.0);
    } else {
        nrm = normalize(nrm);
    }

    // A cape's grid tells its own outside.
    let who = u32(v.lastUpd.w + 0.5);
    if (who > 0u) {
        let info = vec4u(wearers[who - 1u].info);
        let c = (i - info.x) % info.y;
        let r = (i - info.x) / info.y;
        let sewn = wearers[who - 1u].shift.w > 0.5;
        let row = info.x + r * info.y;
        let right = select(min(c + 1u, info.y - 1u), (c + 1u) % info.y, sewn);
        let left = select(max(c, 1u) - 1u, (c + info.y - 1u) % info.y, sewn);
        let east = verts[row + right].pos.xyz - verts[row + left].pos.xyz;
        let south = verts[i + select(0u, info.y, r + 1u < info.z)].pos.xyz - verts[i - select(0u, info.y, r > 0u)].pos.xyz;
        let outward = cross(south, east);
        if (dot(outward, outward) > 1e-12) { nrm = normalize(outward); }
    }

    let o = i * 16u;
    renderVerts[o + 0u] = pos.x;
    renderVerts[o + 1u] = pos.y;
    renderVerts[o + 2u] = pos.z;
    renderVerts[o + 3u] = nrm.x;
    renderVerts[o + 4u] = nrm.y;
    renderVerts[o + 5u] = nrm.z;
    renderVerts[o + 6u] = v.uvMeta.x;
    renderVerts[o + 7u] = v.uvMeta.y;
    renderVerts[o + 8u] = v.color.x;
    renderVerts[o + 9u] = v.color.y;
    renderVerts[o + 10u] = v.color.z;
    renderVerts[o + 11u] = v.color.w;
    renderVerts[o + 12u] = v.uvMeta.z;
    renderVerts[o + 13u] = v.inert.w;
    renderVerts[o + 14u] = v.uvMeta.w;
    renderVerts[o + 15u] = select(0.0, 1.0, who > 0u);
}
`;

// As Wearer is laid out in the shader.
const EASINGS = 12;
export const WEARER_FLOATS = (2 + 18) * 4;

export class NedoClothSystem {
    constructor(device) {
        this.device = device;
        this.ready = false;
        this.weightsBuffer = null;
        this.pipelines = null;
        this.bgl = null;
        this.scene = null;
        this.opened = this._init();
    }

    async _init() {
        try {
            const url = new URL("./nedo_weights.bin", import.meta.url);
            const resp = await fetch(url);
            if (!resp.ok) return;
            const buf = await resp.arrayBuffer();
            if (buf.byteLength < 113574 * 4) return;

            this.device.pushErrorScope("validation");
            this.weightsBuffer = this.device.createBuffer({
                size: buf.byteLength,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
            });
            this.device.queue.writeBuffer(this.weightsBuffer, 0, buf);

            const mod = this.device.createShaderModule({ code: NEDO_WGSL });
            this.bgl = this.device.createBindGroupLayout({
                entries: [
                    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
                    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
                    { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
                    { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
                    { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
                    { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
                    { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
                    { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
                ],
            });
            const layout = this.device.createPipelineLayout({ bindGroupLayouts: [this.bgl] });
            const mk = (entryPoint) => this.device.createComputePipeline({
                layout,
                compute: { module: mod, entryPoint },
            });
            const pipelines = {
                predict: mk("predict"),
                computeGrad: mk("computeGrad"),
                computeRms: mk("computeRms"),
                encodePass: mk("encodePass"),
                blockPass: mk("blockPass"),
                scaleAvg: mk("scaleAvg"),
                applyStep: mk("applyStep"),
                easeTo: mk("easeTo"),
                easeOn: mk("easeOn"),
                finalizeVel: mk("finalizeVel"),
                writeRenderVerts: mk("writeRenderVerts"),
            };
            const err = await this.device.popErrorScope();
            if (err) {
                console.warn("NedoClothSystem: WebGPU validation error, disabling cloth:", err.message);
                return;
            }
            this.pipelines = pipelines;
            this.ready = true;
            if (this._pendingBanners) {
                const b = this._pendingBanners;
                this._pendingBanners = null;
                this.setClothPieces(b);
            }
        } catch (err) {
            console.warn("NedoClothSystem: WebGPU init skipped:", err);
        }
    }

    destroyScene() {
        if (!this.scene) return;
        const s = this.scene;
        for (const k of ["paramBuf", "wearerBuf", "vertBuf", "rowPtrBuf", "edgeBuf", "scratchBuf", "renderVertBuf", "indexBuf"]) {
            if (s[k]) s[k].destroy();
        }
        this.scene = null;
    }

    setClothPieces(pieces) {
        this.pieces = pieces;       // to hang again on another device
        if (!this.ready) {
            this._pendingBanners = pieces;
            return;
        }
        this.destroyScene();
        if (!pieces || pieces.length === 0) return;

        const vStates = [];
        const adj = [];
        const indices = [];
        const wearers = [];

        for (const pc of pieces) {
            const cols = pc.cols || 5;
            const rows = pc.rows || 7;
            const base = vStates.length / 36;
            const cy = Math.cos(pc.yaw || 0);
            const sy = Math.sin(pc.yaw || 0);
            const cp = Math.cos(pc.pitch || 0);
            const sp = Math.sin(pc.pitch || 0);
            const crl = Math.cos(pc.roll || 0);
            const srl = Math.sin(pc.roll || 0);
            const shape = pc.shape || "banner";
            const pinMode = pc.pinMode || (shape === "ring" || shape === "canopy" ? "corners" : "top");
            const col = pc.color || [0.72, 0.18, 0.16];
            const seed = pc.seed || 0.25;
            const baseVel = pc.vel || [0, 0, 0];

            for (let r = 0; r < rows; r++) {
                const vf = rows > 1 ? r / (rows - 1) : 0;
                for (let c = 0; c < cols; c++) {
                    const uf = cols > 1 ? c / (cols - 1) : 0;
                    let wx, wy, wz;
                    let ivx = baseVel[0], ivy = baseVel[1], ivz = baseVel[2];

                    if (shape === "vortex") {
                        // Helical swirling ribbon rising around (pc.x, pc.y, pc.z)
                        const turns = pc.turns || 1.65;
                        const ang = (pc.yaw || 0) + uf * Math.PI * 2 * turns;
                        const rad0 = pc.innerRadius !== undefined ? pc.innerRadius : 0.42;
                        const rad1 = pc.outerRadius !== undefined ? pc.outerRadius : 1.15;
                        const rad = rad0 + (rad1 - rad0) * uf + vf * (pc.w || 0.45);
                        const rise = uf * (pc.h || 1.65);
                        wx = pc.x + Math.cos(ang) * rad;
                        wy = pc.y + rise + (vf - 0.5) * 0.35;
                        wz = pc.z + Math.sin(ang) * rad;
                        const swirl = pc.swirlSpeed !== undefined ? pc.swirlSpeed : 5.5;
                        ivx += -Math.sin(ang) * swirl;
                        ivy += 1.6;
                        ivz += Math.cos(ang) * swirl;
                    } else if (shape === "ring") {
                        // Horizontal expanding flame/shockwave annulus in XZ plane
                        const ang = (pc.yaw || 0) + uf * Math.PI * 2;
                        const rad0 = pc.innerRadius !== undefined ? pc.innerRadius : 0.35;
                        const rad1 = pc.outerRadius !== undefined ? pc.outerRadius : 1.45;
                        const rad = rad0 + (rad1 - rad0) * vf;
                        wx = pc.x + Math.cos(ang) * rad;
                        wy = pc.y + Math.sin(vf * Math.PI) * (pc.arc || 0.22);
                        wz = pc.z + Math.sin(ang) * rad;
                        const radial = pc.radialSpeed !== undefined ? pc.radialSpeed : 3.2;
                        const swirl = pc.swirlSpeed !== undefined ? pc.swirlSpeed : 2.8;
                        ivx += Math.cos(ang) * radial - Math.sin(ang) * swirl;
                        ivy += 0.9;
                        ivz += Math.sin(ang) * radial + Math.cos(ang) * swirl;
                    } else if (shape === "canopy") {
                        // Horizontal domed aurora / healing canopy billowing upward
                        const lx = (uf - 0.5) * (pc.w || 2.0);
                        const lz = (vf - 0.5) * (pc.h || 2.0);
                        const dist = Math.hypot(uf - 0.5, vf - 0.5);
                        const dome = Math.max(0, 1.0 - dist * 1.6) * (pc.arc || 0.55);
                        wx = pc.x + lx * cy + lz * sy;
                        wy = pc.y + dome;
                        wz = pc.z - lx * sy + lz * cy;
                        ivy += pc.liftSpeed !== undefined ? pc.liftSpeed : 2.4;
                    } else {
                        // "banner" or pitched/rolled "whip" ribbon
                        const lx0 = (uf - 0.5) * pc.w;
                        const ly0 = -vf * pc.h;
                        const lz0 = 0.0;
                        // Roll (Z), then Pitch (X), then Yaw (Y)
                        const lx1 = lx0 * crl - ly0 * srl;
                        const ly1 = lx0 * srl + ly0 * crl;
                        const ly2 = ly1 * cp - lz0 * sp;
                        const lz2 = ly1 * sp + lz0 * cp;
                        wx = pc.x + lx1 * cy + lz2 * sy;
                        wy = pc.y + ly2;
                        wz = pc.z - lx1 * sy + lz2 * cy;
                    }

                    const cape = pc.cape, spot = r * cols + c;
                    let fallen = 0;
                    if (cape) {
                        [wx, wy, wz] = cape.points[spot].p;
                        for (let q = r; q > 0; q--) {
                            const a = cape.points[q * cols + c].p, b = cape.points[(q - 1) * cols + c].p;
                            fallen += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
                        }
                    }

                    let pinned = 0.0;
                    if (pinMode === "top") pinned = (r === 0) ? 1.0 : 0.0;
                    else if (pinMode === "leading") pinned = (c === 0) ? 1.0 : 0.0;
                    else if (pinMode === "corners") pinned = ((r === 0 || r === rows - 1) && (c === 0 || c === cols - 1)) ? 1.0 : 0.0;
                    else if (pinMode === "inner") pinned = (r === 0 && (c % 2 === 0)) ? 1.0 : 0.0;
                    // pinMode === "none" leaves the entire cloth free-flowing!

                    const shade = 1.0 - vf * 0.18;
                    const isBorder = (c === 0 || c === cols - 1 || r === rows - 1);
                    const dyed = cape && cape.colors[spot];
                    const cr = dyed ? dyed[0] : isBorder ? Math.min(1.0, col[0] * 0.65 + 0.35) : col[0] * shade;
                    const cg = dyed ? dyed[1] : isBorder ? Math.min(1.0, col[1] * 0.65 + 0.28) : col[1] * shade;
                    const cb = dyed ? dyed[2] : isBorder ? Math.min(1.0, col[2] * 0.55 + 0.08) : col[2] * shade;

                    const matId = pc.matId !== undefined ? pc.matId : 5.0;
                    const emissive = pc.emissive !== undefined ? pc.emissive : 0.0;
                    const wnx = pc.wall ? pc.wall[0] : 0.0;
                    const wnz = pc.wall ? pc.wall[1] : 0.0;
                    const wdist = cape ? fallen * 1.03 : pc.wall ? pc.wall[2] : 0.0;
                    vStates.push(
                        wx, wy, wz, pinned,
                        wx, wy, wz, pc.mass || 0.08,
                        ivx, ivy, ivz, wnx,
                        wx, wy, wz, emissive,
                        0, 0, 0, wnz,
                        0, 0, 0, wdist,
                        0, 0, 0, cape ? wearers.length + 1 : 0,
                        cr, cg, cb, 0.95,
                        cape ? cape.x : uf, cape ? 0 : vf, matId, seed
                    );
                    adj.push([]);
                }
            }

            if (pc.cape) wearers.push({ base, cols, rows });

            const addEdge = (a, b, stiffScale) => {
                const ax = vStates[a * 36 + 0], ay = vStates[a * 36 + 1], az = vStates[a * 36 + 2];
                const bx = vStates[b * 36 + 0], by = vStates[b * 36 + 1], bz = vStates[b * 36 + 2];
                const len = Math.hypot(ax - bx, ay - by, az - bz);
                adj[a].push({ other: b, restLen: len, stiffScale });
                adj[b].push({ other: a, restLen: len, stiffScale });
            };

            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const id = base + r * cols + c;
                    const sewn = !!(pc.cape && pc.cape.round), more = c + 1 < cols || sewn;
                    const next = base + r * cols + (c + 1) % cols;
                    if (more) addEdge(id, next, 1.0);
                    if (r + 1 < rows) addEdge(id, id + cols, 1.0);
                    if (more && r + 1 < rows) {
                        addEdge(id, next + cols, 0.55);
                        addEdge(next, id + cols, 0.55);
                        const i00 = id, i10 = next, i01 = id + cols, i11 = next + cols;
                        indices.push(i00, i01, i11, i00, i11, i10);
                        indices.push(i00, i11, i01, i00, i10, i11);
                    }
                }
            }
        }

        const numVerts = vStates.length / 36;
        const rowPtr = new Uint32Array(numVerts + 1);
        let totalEdges = 0;
        for (let i = 0; i < numVerts; i++) {
            rowPtr[i] = totalEdges;
            totalEdges += adj[i].length;
        }
        rowPtr[numVerts] = totalEdges;

        const edgeBufData = new ArrayBuffer(Math.max(16, totalEdges * 16));
        const edgeU32 = new Uint32Array(edgeBufData);
        const edgeF32 = new Float32Array(edgeBufData);
        let eo = 0;
        for (let i = 0; i < numVerts; i++) {
            for (const e of adj[i]) {
                edgeU32[eo + 0] = e.other;
                edgeF32[eo + 1] = e.restLen;
                edgeF32[eo + 2] = e.stiffScale;
                edgeF32[eo + 3] = 0;
                eo += 4;
            }
        }

        const mkStorage = (byteSize, initData = null, extraUsage = 0) => {
            const b = this.device.createBuffer({
                size: Math.max(16, byteSize),
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extraUsage,
            });
            if (initData) this.device.queue.writeBuffer(b, 0, initData);
            return b;
        };

        const paramBuf = this.device.createBuffer({
            size: 64,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const wearerBuf = this.device.createBuffer({
            size: MAX_WEARERS * WEARER_FLOATS * 4,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const vertBuf = mkStorage(vStates.length * 4, new Float32Array(vStates));
        const rowPtrBuf = mkStorage(rowPtr.byteLength, rowPtr);
        const edgeBuf = mkStorage(edgeBufData.byteLength, edgeBufData);
        const scratchFloats = 4 + numVerts * (96 * 3 + 3);
        const scratchBuf = mkStorage(scratchFloats * 4);
        const renderVertBuf = mkStorage(numVerts * 16 * 4, null, GPUBufferUsage.VERTEX);
        const idxArr = new Uint32Array(indices);
        const indexBuf = this.device.createBuffer({
            size: Math.max(16, idxArr.byteLength),
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });
        this.device.queue.writeBuffer(indexBuf, 0, idxArr);

        const bindGroup = this.device.createBindGroup({
            layout: this.bgl,
            entries: [
                { binding: 0, resource: { buffer: paramBuf } },
                { binding: 1, resource: { buffer: this.weightsBuffer } },
                { binding: 2, resource: { buffer: vertBuf } },
                { binding: 3, resource: { buffer: rowPtrBuf } },
                { binding: 4, resource: { buffer: edgeBuf } },
                { binding: 5, resource: { buffer: scratchBuf } },
                { binding: 6, resource: { buffer: renderVertBuf } },
                { binding: 7, resource: { buffer: wearerBuf } },
            ],
        });

        this.scene = {
            numVerts,
            numEdges: totalEdges,
            indexCount: idxArr.length,
            paramBuf,
            wearerBuf,
            wearers,
            vertBuf,
            rowPtrBuf,
            edgeBuf,
            scratchBuf,
            renderVertBuf,
            indexBuf,
            bindGroup,
        };
    }

    /** Before a step: what wear() of capes.js tells of each wearer, in the
     *  order their pieces were set. */
    setWearers(told) {
        if (!this.ready || !this.scene || !told.length) return;
        const s = this.scene, all = new Float32Array(MAX_WEARERS * WEARER_FLOATS);
        told.slice(0, s.wearers.length).forEach((t, n) => {
            const { base, cols, rows } = s.wearers[n], o = n * WEARER_FLOATS;
            all.set([base, cols, rows, t.limbs.length >> 1, ...t.shift, t.round ? 1 : 0, ...t.limbs.flat()], o);
            // A hung point has a place and nothing else that changes.
            t.pins.forEach((p, c) => this.device.queue.writeBuffer(s.vertBuf, (base + c) * 36 * 4, new Float32Array([...p, 1])));
        });
        this.device.queue.writeBuffer(s.wearerBuf, 0, all);
    }

    step(encoder, dt, time, wind = [2.4, 0.2, 1.4], blast = [0, 1.2, -1.2, 0], numIters = 4) {
        if (!this.ready || !this.scene) return;
        const s = this.scene;
        const iters = Math.max(1, numIters | 0);
        const wg = Math.ceil(s.numVerts / 64);

        const ab = new ArrayBuffer(64);
        const u32 = new Uint32Array(ab);
        const f32 = new Float32Array(ab);
        u32[0] = s.numVerts;
        u32[1] = s.numEdges;
        f32[2] = Math.min(0.022, Math.max(0.008, dt));
        f32[3] = time;
        f32[4] = wind[0];
        f32[5] = wind[1];
        f32[6] = wind[2];
        f32[7] = 58.0;
        f32[8] = blast[0];
        f32[9] = blast[1];
        f32[10] = blast[2];
        f32[11] = blast[3];
        u32[12] = 0;
        u32[13] = iters;
        f32[14] = 0.985;
        f32[15] = 9.2;
        this.device.queue.writeBuffer(s.paramBuf, 0, ab);

        // One fused compute pass for the whole step: dispatches
        // in a pass run in order with storage visibility between
        // them, so the old seven pass boundaries were pure
        // overhead and GPU bubbles.
        const pass = encoder.beginComputePass();
        pass.setBindGroup(0, s.bindGroup);
        const disp = (pipe, n) => {
            pass.setPipeline(pipe);
            pass.dispatchWorkgroups(n);
        };
        disp(this.pipelines.predict, wg);
        for (let it = 0; it < iters; it++) {
            disp(this.pipelines.computeGrad, wg);
            disp(this.pipelines.computeRms, 1);
            disp(this.pipelines.encodePass, s.numVerts);
            disp(this.pipelines.blockPass, s.numVerts);
            disp(this.pipelines.scaleAvg, 1);
            disp(this.pipelines.applyStep, wg);
        }
        for (let k = 0; k < (s.wearers.length ? EASINGS : 0); k++) {
            disp(this.pipelines.easeTo, wg);
            disp(this.pipelines.easeOn, wg);
        }
        disp(this.pipelines.finalizeVel, wg);
        disp(this.pipelines.writeRenderVerts, wg);
        pass.end();
    }
}
