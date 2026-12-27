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

// Unified masonry block sample: returns vec2f(height, cellHash) so grout & block color match 100%
fn pmStoneCell2D(uv: vec2f, scale: vec2f) -> vec2f {
    let p = uv * scale;
    let row = floor(p.y);
    let xOff = fract(row * 0.5) * 0.5;
    let q = vec2f(p.x + xOff, p.y);
    let cell = floor(q);
    let f = fract(q);
    let edgeX = smoothstep(0.0, 0.055, f.x) * smoothstep(1.0, 0.945, f.x);
    let edgeY = smoothstep(0.0, 0.085, f.y) * smoothstep(1.0, 0.915, f.y);
    let mask = edgeX * edgeY;
    let id = pmHash21(cell);
    return vec2f(mask, id);
}

// Procedural masonry block height (0 = deep mortar groove, 1 = raised stone face)
fn pmStoneHeight2D(uv: vec2f) -> f32 {
    let c = pmStoneCell2D(uv, vec2f(1.1, 2.2));
    let grain = pmFbm2(uv * 5.5) * 0.30;
    return clamp(c.x * (0.74 + grain), 0.0, 1.0);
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

// Machined panels of the buried works (19): flat plates in a grid of
// half-metre bays, each plate set in a raised frame with a dark recessed
// seam; some plates are vents of thin slats, and a tread of raised
// diamonds marks the deck.  Little noise: the surface reads as made.
fn pmPanelCell(uv: vec2f) -> vec4f {
    let bay = uv * vec2f(2.0, 1.0);
    let cell = floor(bay);
    let f = fract(bay);
    let edge = min(min(f.x, 1.0 - f.x) * 0.5, min(f.y, 1.0 - f.y));
    let seam = smoothstep(0.004, 0.016, edge);
    let frame = smoothstep(0.035, 0.05, edge);
    return vec4f(seam, frame, pmHash21(cell + vec2f(17.0, 3.0)), edge);
}

fn pmPanelHeight2D(uv: vec2f) -> f32 {
    let c = pmPanelCell(uv);
    var h = c.x * mix(0.78, 0.60, c.y);
    if (c.z > 0.82) {
        let slat = fract(uv.y * 18.0);
        h = mix(h, h * smoothstep(0.2, 0.5, slat), c.y);
    }
    return clamp(h, 0.0, 1.0);
}

// Unified triplanar PBR material (albedo + grout + height + roughness) so coloring & mortar align 1:1
struct PmSurface {
    albedo: vec3f,
    height: f32,
    rough: f32,
    metal: f32,
};

fn pmSamplePlane(uv: vec2f, matId: i32, tint: vec3f, seed: f32) -> PmSurface {
    var s: PmSurface;
    s.metal = 0.0;
    if (matId == 3) {
        // Timber planks: seams + longitudinal wood grain + per-plank tint
        let pRow = floor(uv.y * 3.5);
        let pId = pmHash21(vec2f(pRow, seed * 7.0));
        let plank = fract(uv.y * 3.5);
        let seam = smoothstep(0.0, 0.05, plank) * smoothstep(1.0, 0.95, plank);
        let grain = pmFbm2(vec2f(uv.x * 1.8, uv.y * 14.0));
        let woodCol = tint * (0.72 + pId * 0.24 + (grain - 0.5) * 0.22);
        s.albedo = mix(tint * 0.26, woodCol, seam);
        s.height = clamp(seam * (0.65 + grain * 0.35), 0.0, 1.0);
        s.rough = mix(0.88, 0.58, seam);
        return s;
    }
    if (matId == 6) {
        // Hammered dark forged iron with rivets
        let dimple = pmFbm2(uv * 9.0);
        let g = fract(uv * 2.0) - vec2f(0.5);
        let rivet = smoothstep(0.14, 0.06, length(g));
        s.albedo = tint * (0.78 + (dimple - 0.5) * 0.26 + rivet * 0.16);
        s.height = clamp(0.45 + dimple * 0.35 + rivet * 0.25, 0.0, 1.0);
        s.rough = clamp(0.36 - rivet * 0.10, 0.18, 0.55);
        s.metal = 0.82;
        return s;
    }
    if (matId == 19) {
        let c = pmPanelCell(uv);
        let brushed = pmFbm2(vec2f(uv.x * 40.0, uv.y * 1.5));
        // A plate is one of a few shades of the same alloy.
        let plate = tint * (0.90 + floor(c.z * 3.0) * 0.06 + (brushed - 0.5) * 0.05);
        var col = mix(tint * 0.18, mix(tint * 1.12, plate, c.y), c.x);
        var h = pmPanelHeight2D(uv);
        if (c.z > 0.82) {
            let slat = smoothstep(0.2, 0.5, fract(uv.y * 18.0));
            col = mix(col, mix(tint * 0.10, col * 0.86, slat), c.y);
        }
        // Thousands of years under the earth: patches of corrosion eat
        // the plates, verdigris blooms in them, and grime runs down.
        let rot = smoothstep(0.42, 0.78, pmFbm2(uv * 1.7 + vec2f(seed * 3.1, 0.0)));
        let bloom = smoothstep(0.55, 0.85, pmFbm2(uv * 3.3 + vec2f(11.0, seed)));
        let runs = smoothstep(0.55, 0.95, pmFbm2(vec2f(uv.x * 9.0, uv.y * 0.6)));
        col = mix(col, col * vec3f(0.55, 0.42, 0.34), rot * 0.75);
        col = mix(col, vec3f(0.12, 0.24, 0.20) * length(tint), bloom * rot * 0.8);
        col *= 1.0 - runs * 0.35;
        h = h * (1.0 - rot * 0.4) + pmFbm2(uv * 12.0) * rot * 0.25;
        s.albedo = col;
        s.height = clamp(h, 0.0, 1.0);
        s.rough = mix(mix(0.62, 0.34, c.x), 0.9, rot);
        s.metal = mix(0.55, 0.15, rot);
        return s;
    }
    // Stone (0), Flagstone (1), and Ashlar Trim (14) — shared cell grid for color & grout!
    let scale = select(
        select(vec2f(1.1, 2.2), vec2f(1.15, 1.15), matId == 1),
        vec2f(0.85, 1.4),
        matId == 14
    );
    let c = pmStoneCell2D(uv, scale);
    let grain = pmFbm2(uv * 5.5);
    let warmCool = mix(vec3f(0.94, 0.96, 1.04), vec3f(1.06, 1.00, 0.92), pmHash21(vec2f(c.y * 71.0, seed)));
    let shade = 0.76 + c.y * 0.30 + (grain - 0.5) * 0.22;
    let stoneCol = tint * shade * warmCool;
    let mortarCol = tint * vec3f(0.24, 0.22, 0.20);
    s.albedo = mix(mortarCol, stoneCol, c.x);
    s.height = clamp(c.x * (0.74 + grain * 0.26), 0.0, 1.0);
    s.rough = mix(0.92, select(0.58, 0.66, matId == 1), c.x);
    return s;
}

fn pmEvalTriplanar(worldPos: vec3f, n: vec3f, matId: i32, tint: vec3f, seed: f32) -> PmSurface {
    let w = pmTriplanarWeights(n);
    var out: PmSurface;
    out.albedo = vec3f(0.0);
    out.height = 0.0;
    out.rough = 0.0;
    out.metal = 0.0;
    if (w.x > 0.01) {
        let sx = pmSamplePlane(worldPos.zy, matId, tint, seed);
        out.albedo += sx.albedo * w.x;
        out.height += sx.height * w.x;
        out.rough += sx.rough * w.x;
        out.metal += sx.metal * w.x;
    }
    if (w.y > 0.01) {
        let sy = pmSamplePlane(worldPos.xz, matId, tint, seed);
        out.albedo += sy.albedo * w.y;
        out.height += sy.height * w.y;
        out.rough += sy.rough * w.y;
        out.metal += sy.metal * w.y;
    }
    if (w.z > 0.01) {
        let sz = pmSamplePlane(worldPos.xy, matId, tint, seed);
        out.albedo += sz.albedo * w.z;
        out.height += sz.height * w.z;
        out.rough += sz.rough * w.z;
        out.metal += sz.metal * w.z;
    }
    return out;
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
    } else if (matId == 19) {
        hx = pmPanelHeight2D(worldPos.zy);
        hy = pmPanelHeight2D(worldPos.xz);
        hz = pmPanelHeight2D(worldPos.xy);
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
    } else if (matId == 19) {
        return pmPanelHeight2D(uv);
    }
    let scale = select(
        select(vec2f(1.1, 2.2), vec2f(1.15, 1.15), matId == 1),
        vec2f(0.85, 1.4),
        matId == 14
    );
    return pmStoneCell2D(uv, scale).x;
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
