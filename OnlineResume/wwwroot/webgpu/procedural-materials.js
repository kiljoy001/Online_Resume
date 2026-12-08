// Modular Procedural Materials Library for Vaultfall WebGPU:
// - Triplanar world-space mapping (zero UV seams on modular Blender blocks)
// - Procedural Normal / Bump Mapping via screen-space derivatives (dpdx/dpdy)
// - Parallax Occlusion Mapping (POM) for recessed stone/brick mortar joints
// - Animated MAT_WATER (ID 17) ripples + Schlick Fresnel + Cistern wet-stone waterline

export const MAT_IDS = Object.freeze({
    STONE: 0,
    FLAGSTONE: 1,
    PLANK: 3,
    METAL: 6,
    TRIM: 14,
    ORGANIC: 15,
    LEAF_CARD: 16,
    WATER: 17,
});

/**
 * WGSL library chunk providing triplanar projection, procedural bump/normal
 * perturbation, lightweight Parallax Occlusion Mapping (POM), animated water,
 * and automatic cistern wet-stone waterline shading.
 *
 * Designed to be concatenated into a scene fragment shader that defines `g.camPos`
 * (with `g.camPos.w` = elapsed seconds).
 */
export const PROCEDURAL_MATERIALS_WGSL = /* wgsl */`
fn pmHash21(p: vec2f) -> f32 {
    var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

fn pmNoise2(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = pmHash21(i);
    let b = pmHash21(i + vec2f(1.0, 0.0));
    let c = pmHash21(i + vec2f(0.0, 1.0));
    let d = pmHash21(i + vec2f(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn pmFbm2(p: vec2f) -> f32 {
    var v = 0.0;
    var a = 0.5;
    var q = p;
    for (var i = 0; i < 3; i++) {
        v += a * pmNoise2(q);
        q = q * 2.03 + vec2f(17.1, 31.7);
        a *= 0.5;
    }
    return v;
}

// Triplanar blend weights from world normal (sharpness pow 4 avoids muddy seams)
fn pmTriplanarWeights(n: vec3f) -> vec3f {
    let w = pow(abs(n), vec3f(4.0));
    return w / max(w.x + w.y + w.z, 1e-4);
}

// Procedural masonry block height (0 = deep mortar groove, 1 = raised stone face)
fn pmStoneHeight2D(uv: vec2f) -> f32 {
    let row = floor(uv.y * 2.2);
    let xOff = fract(row * 0.5) * 0.5;
    let cell = fract(vec2f(uv.x * 1.1 + xOff, uv.y * 2.2));
    let edgeX = smoothstep(0.0, 0.06, cell.x) * smoothstep(1.0, 0.94, cell.x);
    let edgeY = smoothstep(0.0, 0.09, cell.y) * smoothstep(1.0, 0.91, cell.y);
    let grain = pmFbm2(uv * 5.5) * 0.35;
    return clamp(edgeX * edgeY * (0.72 + grain), 0.0, 1.0);
}

// Procedural timber plank height (long grain + plank seams)
fn pmPlankHeight2D(uv: vec2f) -> f32 {
    let plank = fract(uv.y * 3.5);
    let seam = smoothstep(0.0, 0.05, plank) * smoothstep(1.0, 0.95, plank);
    let grain = pmFbm2(vec2f(uv.x * 1.8, uv.y * 14.0));
    return clamp(seam * (0.65 + grain * 0.35), 0.0, 1.0);
}

// Procedural hammered forged iron height (rivets + dimples)
fn pmMetalHeight2D(uv: vec2f) -> f32 {
    let dimple = pmFbm2(uv * 9.0);
    let g = fract(uv * 2.0) - vec2f(0.5);
    let rivet = smoothstep(0.14, 0.06, length(g));
    return clamp(0.45 + dimple * 0.35 + rivet * 0.25, 0.0, 1.0);
}

// Triplanar height sample for any material ID
fn pmTriplanarHeight(worldPos: vec3f, n: vec3f, matId: i32) -> f32 {
    let w = pmTriplanarWeights(n);
    var hx = 0.5;
    var hy = 0.5;
    var hz = 0.5;
    if (matId == 3) {
        hx = pmPlankHeight2D(worldPos.zy);
        hy = pmPlankHeight2D(worldPos.xz);
        hz = pmPlankHeight2D(worldPos.xy);
    } else if (matId == 6) {
        hx = pmMetalHeight2D(worldPos.zy);
        hy = pmMetalHeight2D(worldPos.xz);
        hz = pmMetalHeight2D(worldPos.xy);
    } else {
        hx = pmStoneHeight2D(worldPos.zy);
        hy = pmStoneHeight2D(worldPos.xz);
        hz = pmStoneHeight2D(worldPos.xy);
    }
    return hx * w.x + hy * w.y + hz * w.z;
}

// Fast single-octave masonry/plank/metal height for the inner POM raymarch loop
fn pmFastHeight2D(uv: vec2f, matId: i32) -> f32 {
    if (matId == 3) {
        let plank = fract(uv.y * 3.5);
        return smoothstep(0.0, 0.05, plank) * smoothstep(1.0, 0.95, plank);
    } else if (matId == 6) {
        let g = fract(uv * 2.0) - vec2f(0.5);
        return 0.55 + smoothstep(0.14, 0.06, length(g)) * 0.35;
    }
    let row = floor(uv.y * 2.2);
    let xOff = fract(row * 0.5) * 0.5;
    let cell = fract(vec2f(uv.x * 1.1 + xOff, uv.y * 2.2));
    let edgeX = smoothstep(0.0, 0.06, cell.x) * smoothstep(1.0, 0.94, cell.x);
    let edgeY = smoothstep(0.0, 0.09, cell.y) * smoothstep(1.0, 0.91, cell.y);
    return edgeX * edgeY;
}

// Fast triplanar height for POM raymarching (avoids 3-octave fbm inside the 4-step loop)
fn pmTriplanarHeightFast(worldPos: vec3f, n: vec3f, matId: i32) -> f32 {
    let w = pmTriplanarWeights(n);
    return pmFastHeight2D(worldPos.zy, matId) * w.x
         + pmFastHeight2D(worldPos.xz, matId) * w.y
         + pmFastHeight2D(worldPos.xy, matId) * w.z;
}

// Lightweight 4-step Parallax Occlusion Mapping (POM) offset along tangent view ray
fn pmPomOffset(worldPos: vec3f, n: vec3f, viewDir: vec3f, matId: i32, depthScale: f32) -> vec3f {
    let tangentView = viewDir - n * dot(viewDir, n);
    var p = worldPos;
    let step = tangentView * (depthScale * 0.25);
    for (var i = 0; i < 4; i++) {
        let h = pmTriplanarHeightFast(p, n, matId);
        let layer = 1.0 - f32(i + 1) * 0.25;
        if (h >= layer) {
            break;
        }
        p -= step;
    }
    return p;
}

// Screen-space derivative bump / normal mapping (zero tangent attribute required)
fn pmPerturbNormal(worldPos: vec3f, n: vec3f, height: f32, strength: f32) -> vec3f {
    let dPosX = dpdx(worldPos);
    let dPosY = dpdy(worldPos);
    let dHx = dpdx(height);
    let dHy = dpdy(height);
    let r1 = cross(dPosY, n);
    let r2 = cross(n, dPosX);
    let det = dot(dPosX, r1);
    if (abs(det) < 1e-6) {
        return n;
    }
    let surfGrad = sign(det) * (dHx * r1 + dHy * r2);
    return normalize(abs(det) * n - strength * surfGrad);
}

// Animated MAT_WATER (ID 17): dual-octave ripples, Schlick Fresnel, underwater caustics
struct WaterSurface {
    normal: vec3f,
    albedo: vec3f,
    roughness: f32,
    fresnel: f32,
    caustic: f32,
};

fn pmEvalWater(worldPos: vec3f, viewDir: vec3f, time: f32, baseTint: vec3f) -> WaterSurface {
    let p1 = worldPos.xz * 2.1 + vec2f(time * 0.42, -time * 0.31);
    let p2 = worldPos.xz * 3.7 + vec2f(-time * 0.29, time * 0.51);
    let w1 = sin(p1.x * 2.6 + cos(p1.y * 2.1));
    let w2 = cos(p2.y * 3.1 - sin(p2.x * 2.4));
    let nx = (cos(p1.x * 2.6) * 0.08 + sin(p2.x * 2.4) * 0.05);
    let nz = (sin(p1.y * 2.1) * 0.08 + cos(p2.y * 3.1) * 0.05);
    let n = normalize(vec3f(nx, 1.0, nz));

    let ndotv = max(dot(n, viewDir), 0.0);
    let fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 5.0);
    let caustic = smoothstep(0.55, 0.95, 0.5 + 0.25 * (w1 + w2));
    let deep = baseTint * vec3f(0.16, 0.30, 0.38);
    let shallow = baseTint * vec3f(0.32, 0.56, 0.68);
    let albedo = mix(deep, shallow, clamp(fresnel * 0.7 + caustic * 0.3, 0.0, 1.0));

    var out: WaterSurface;
    out.normal = n;
    out.albedo = albedo;
    out.roughness = 0.08;
    out.fresnel = fresnel;
    out.caustic = caustic;
    return out;
}

// Cistern splash-zone waterline wetness (darkens albedo + lowers roughness below Y = 0.35m)
fn pmWaterlineWetness(worldY: f32, isCistern: bool) -> f32 {
    if (!isCistern) {
        return 0.0;
    }
    return clamp(1.0 - smoothstep(-0.05, 0.35, worldY), 0.0, 1.0);
}
`;

// Pure-JS mirrors of the core shader math for deterministic unit tests & tooling

export function triplanarWeights(nx, ny, nz) {
    const wx = Math.pow(Math.abs(nx), 4);
    const wy = Math.pow(Math.abs(ny), 4);
    const wz = Math.pow(Math.abs(nz), 4);
    const sum = Math.max(wx + wy + wz, 1e-4);
    return [wx / sum, wy / sum, wz / sum];
}

export function fresnelSchlick(ndotv, f0 = 0.04) {
    const c = Math.max(0, Math.min(1, ndotv));
    return f0 + (1 - f0) * Math.pow(1 - c, 5);
}

export function waterlineWetness(worldY, isCistern) {
    if (!isCistern) return 0;
    const t = Math.max(0, Math.min(1, (worldY - (-0.05)) / (0.35 - (-0.05))));
    const smooth = t * t * (3 - 2 * t);
    return Math.max(0, Math.min(1, 1 - smooth));
}
