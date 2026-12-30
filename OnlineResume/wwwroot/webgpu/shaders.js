// WGSL for every render pass: shadow, particles, sky, scene and post.

import { PROCEDURAL_MATERIALS_WGSL } from "./procedural-materials.js?v=5";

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
    omen: vec4f,        // x = the floor's burden (burdens.js BURDEN_SLUGS, 1-based; 0 none); y = 1 for the short path (profiles.js lite); zw = the scene's size in pixels
    foes: array<vec4f, 8>, // the monsters on the stage (scene-mesh.js foeMarks): x; the z its effects play at while struck, or 0; how far dissolved, 0..1; height
    fxTint: vec4f,      // rgb = the colour of the move being shown
};

@group(0) @binding(0) var<uniform> g: Globals;

// The marks of the monster that stands at x; none has a height of 0.
fn foeAt(x: f32) -> vec4f {
    for (var i = 0; i < 8; i = i + 1) {
        if (g.foes[i].w > 0.0 && abs(g.foes[i].x - x) < 0.02) { return g.foes[i]; }
    }
    return vec4f(0.0);
}

// Whether a point of a monster has dissolved.  A band climbs it from the feet,
// and in the band a checker of cells goes, more of it the lower down.
fn dissolved(x: f32, world: vec3f) -> bool {
    let f = foeAt(x);
    if (f.z <= 0.0 || world.z > 1.0) { return false; }
    let band = f.w * 0.22;
    let row = f.w / 80.0;
    let cell = vec2i(floor(world.xy / row));
    let front = floor(f.z * (f.w * 1.1 + band) / (row * 2.0)) * row * 2.0;
    let eaten = clamp((front - f32(cell.y) * row) / band, 0.0, 1.0);
    let a = cell.x & 3;
    let b = cell.y & 3;
    // 4 by 4 ordered dither
    let e = (a ^ b);
    let rank = ((e & 1) << 3) | ((b & 1) << 2) | ((e & 2)) | ((b & 2) >> 1);
    return eaten >= (f32(rank) + 1.0) / 16.0;
}
`;

export const SHADOW_WGSL = GLOBALS_WGSL + `
@group(0) @binding(3) var foliageTex: texture_2d_array<f32>;
@group(0) @binding(4) var foliageSamp: sampler;

struct ShadowOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    // x = material, y = the vertex's emissive value (an ez-tree leaf's layer + 1)
    @location(1) mat: vec2f,
};

@vertex
fn vs(@location(0) pos: vec3f, @location(1) uv: vec2f, @location(2) mat: vec2f) -> ShadowOut {
    var o: ShadowOut;
    o.clip = g.lightViewProj * vec4f(pos, 1.0);
    o.uv = uv;
    o.mat = mat;
    return o;
}

// An ez-tree leaf card casts the shadow of its sprig, not of the whole card.
@fragment
fn fs(v: ShadowOut) {
    if (i32(v.mat.x + 0.5) == 16 && v.mat.y > 0.5) {
        let layer = i32(v.mat.y - 0.5);
        let a = textureSampleLevel(foliageTex, foliageSamp, vec2f(v.uv.x, 1.0 - v.uv.y), layer, 2.0).a;
        if (a < 0.32) {
            discard;
        }
    }
}
`;

export const PARTICLE_WGSL = GLOBALS_WGSL + `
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
        // A monster's attack (6) is drawn by moves.js alone.
        if (fxt == 0 || fxt == 6 || prog <= 0.0 || prog >= 1.0) {
            var dead: POut;
            dead.clip = vec4f(2.0, 2.0, 2.0, 1.0);
            dead.uv = vec2f(0.0);
            dead.color = vec4f(0.0);
            return dead;
        }
        let fi = f32(pid - 96u);
        let frac = fi / 128.0;
        // The sparks are shared out among all the monsters struck.
        var center = vec3f(g.fx.z, 1.15, g.fx.w);
        var hit = 0u;
        for (var k = 0; k < 8; k = k + 1) { if (g.foes[k].y != 0.0) { hit += 1u; } }
        if (hit > 1u) {
            var turn = pid % hit;
            for (var k = 0; k < 8; k = k + 1) {
                if (g.foes[k].y == 0.0) { continue; }
                if (turn == 0u) { center = vec3f(g.foes[k].x, 1.15, g.foes[k].y); break; }
                turn -= 1u;
            }
        }
        let a1 = phash(fi * 3.17 + 0.5) * 6.28318;
        let a2 = (phash(fi * 5.71 + 1.3) - 0.5) * 3.14159;
        let spd = 0.6 + phash(fi * 7.31 + 2.1) * 1.9;

        if (fxt >= 1 && fxt <= 3) {
            // What strikes is drawn by moves.js; here are only the sparks of
            // it, in its own colour.
            let dir = vec3f(cos(a1) * cos(a2), sin(a2) + 0.35, sin(a1) * cos(a2));
            wp = center + vec3f(0.0, 0.0, 0.45) + dir * (prog * spd * 1.4) - vec3f(0.0, prog * prog * 1.3, 0.0);
            sz = mix(0.075, 0.015, prog) * select(1.0, 0.0, pid % 2u == 0u && fxt != 1);
            col = vec4f(g.fxTint.rgb * mix(1.6, 2.6, r3), (1.0 - prog) * 0.95);
        } else if (fxt == 4) {
            // ITEM / HEAL: Rising emerald & gold Phantasy Star healing shimmer
            let ang = frac * 12.566 + prog * 4.5;
            let rad = 0.55 + r1 * 1.15;
            let yPos = 0.25 + fract(r2 + prog * 1.25) * 2.1;
            wp = vec3f(cos(ang) * rad, yPos, g.camPos.z - 1.7 + sin(ang) * 0.45);
            sz = (0.065 + r3 * 0.055) * sin(prog * 3.14159);
            let hCol = mix(vec3f(0.35, 2.2, 0.95), g.fxTint.rgb * 1.8, f32(pid % 2u));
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
            let burden = i32(g.omen.x + 0.5);
            let around = vec3f(g.camPos.x, 0.0, g.camPos.z);
            if (burden == 1) {
                // The Rust Choir: flakes of rust sifting down out of the iron
                let life = fract(r2 - t * 0.05);
                wp = around + vec3f((r1 - 0.5) * span + sin(t * 0.9 + fid) * 0.12,
                    0.1 + life * 2.9, (r3 - 0.5) * span + cos(t * 0.7 + fid) * 0.12);
                sz = 0.012 + r1 * 0.010;
                col = vec4f(0.70, 0.28, 0.10, 0.30);
            } else if (burden == 2) {
                // The Pale Brood: spores, rising, each one pulsing
                let life = fract(r2 + t * 0.018);
                wp = around + vec3f((r1 - 0.5) * span + sin(t * 0.25 + fid) * 0.5,
                    0.1 + life * 2.8, (r3 - 0.5) * span + cos(t * 0.21 + fid * 1.7) * 0.5);
                sz = 0.016 + r1 * 0.014;
                let pulse = 0.5 + 0.5 * sin(t * 1.3 + fid * 2.9);
                col = vec4f(0.75, 0.95, 0.85, 0.30 * pulse * sin(life * 3.14159));
            } else if (burden == 3) {
                // The Drowned Saint: "rain that fell upward off the stones"
                let life = fract(r2 + t * (0.35 + r1 * 0.2));
                wp = around + vec3f((r1 - 0.5) * span * 0.8, life * 3.0, (r3 - 0.5) * span * 0.8);
                sz = 0.010;
                col = vec4f(0.55, 0.85, 1.0, 0.45 * sin(life * 3.14159));
            } else if (burden == 4) {
                // The Ash Parliament: "ash falling indoors, with no fire lit"
                let life = fract(r2 - t * 0.035);
                let tumble = t * (0.6 + r3) + fid;
                wp = around + vec3f((r1 - 0.5) * span + sin(tumble) * 0.25,
                    0.05 + life * 3.0, (r3 - 0.5) * span + cos(tumble * 0.8) * 0.25);
                sz = 0.020 + r1 * 0.016;
                col = vec4f(0.55, 0.52, 0.50, 0.34);
            } else if (burden == 5) {
                // The Hollow Engine: cold sparks off machines no one runs
                let life = fract(r2 + t * 0.4 + r1);
                wp = around + vec3f((r1 - 0.5) * span, 2.6 - life * life * 2.4, (r3 - 0.5) * span);
                sz = mix(0.012, 0.004, life);
                col = vec4f(0.45, 0.85, 1.6, select(0.0, 0.8 * (1.0 - life), r3 > 0.6));
            } else if (burden == 6) {
                // The Unlit Flock: the dark keeps even the dust down
                wp = around + vec3f((r1 - 0.5) * span, 0.25 + fract(r2 + t * 0.01) * 2.5, (r3 - 0.5) * span);
                sz = 0.012;
                col = vec4f(0.5, 0.5, 0.6, 0.05);
            } else {
                let basePos = vec3f(
                    (r1 - 0.5) * span + sin(t * 0.35 + fid) * 0.35,
                    0.25 + fract(r2 + t * 0.025) * 2.5,
                    (r3 - 0.5) * span + cos(t * 0.28 + fid * 1.3) * 0.35
                );
                wp = around + basePos;
                sz = 0.018 + r1 * 0.012;
                col = vec4f(0.85, 0.78, 0.68, 0.22);
            }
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
    } else if (i32(g.omen.x + 0.5) == 4) {
        // Town, its well gone to ash: ash falling in the streets, out of a clear sky
        let span = 12.0;
        let life = fract(r2 - t * 0.03);
        let tumble = t * (0.5 + r3) + fid;
        wp = vec3f(g.camPos.x, 0.0, g.camPos.z) + vec3f((r1 - 0.5) * span + sin(tumble) * 0.3,
            0.05 + life * 4.0, (r3 - 0.5) * span + cos(tumble * 0.8) * 0.3);
        sz = 0.022 + r1 * 0.016;
        col = vec4f(0.62, 0.60, 0.58, 0.30);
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

export const SKY_WGSL = GLOBALS_WGSL + NOISE_WGSL + `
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

export const SCENE_WGSL = GLOBALS_WGSL + NOISE_WGSL + PROCEDURAL_MATERIALS_WGSL + `
@group(0) @binding(1) var shadowTex: texture_depth_2d;
@group(0) @binding(2) var shadowSamp: sampler_comparison;
// ez-tree's leaf sprigs and bark, by layer: 0 oak, 1 pine, 2 aspen and 3 ash leaves;
// then each bark's colour and normal map: 4 and 5 oak, 6 and 7 pine, 8 and 9 birch
@group(0) @binding(3) var foliageTex: texture_2d_array<f32>;
@group(0) @binding(4) var foliageSamp: sampler;

fn sampleShadow(worldPos: vec3f, normal: vec3f) -> f32 {
    let sp = g.lightViewProj * vec4f(worldPos + normal * 0.045, 1.0);
    let ndc = sp.xyz / max(sp.w, 0.0001);
    let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let inBounds = uv.x > 0.01 && uv.x < 0.99 && uv.y > 0.01 && uv.y < 0.99 && ndc.z > 0.0 && ndc.z < 1.0;
    let clampedUV = clamp(uv, vec2f(0.001), vec2f(0.999));
    let depth = clamp(ndc.z - 0.0012, 0.0, 1.0);
    let texel = 1.0 / f32(textureDimensions(shadowTex).x);
    if (g.omen.y > 0.5) {
        return select(1.0, textureSampleCompareLevel(shadowTex, shadowSamp, clampedUV, depth), inBounds);
    }
    var sum = 0.0;
    for (var dy = -1; dy <= 1; dy = dy + 1) {
        for (var dx = -1; dx <= 1; dx = dx + 1) {
            sum += textureSampleCompareLevel(shadowTex, shadowSamp,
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
    @location(7) texuv: vec2f,
};

struct VSOut {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) normal: vec3f,
    @location(2) world: vec3f,
    @location(3) color: vec4f,
    @location(4) mat: vec4f,
    @location(5) texuv: vec2f,
};

// Blender clip bone matrices, one mat4 per bone per animated instance.
@group(1) @binding(0) var<storage, read> boneMats: array<mat4x4f, 448>;
// Baked creature texture atlas (VMSH v5 Smart-UV bakes, one tile per model).
@group(2) @binding(0) var creatureTex: texture_2d<f32>;
@group(2) @binding(1) var creatureSamp: sampler;
// The monsters of this fight that have a texture of their own, a layer each.
@group(2) @binding(2) var foeTex: texture_2d_array<f32>;

// The paint at a creature's UV: 2 + layer + u for one with its own texture,
// else a place on the atlas.  px is the UV's change across a pixel.
fn paintOf(uv: vec2f, px: f32) -> vec4f {
    if (uv.x >= 2.0) {
        let layer = i32(floor(uv.x)) - 2;
        let lod = log2(max(px * f32(textureDimensions(foeTex).x), 1.0));
        return textureSampleLevel(foeTex, creatureSamp, vec2f(fract(uv.x), uv.y), layer, lod);
    }
    return textureSampleLevel(creatureTex, creatureSamp, uv, 0.0);
}

fn sceneVert(v: VSIn) -> VSOut {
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
    // Moving scenery (levers, the stair's seal, secret walls): the skin
    // indices carry [slot + 1, bone] with no weights, and that bone of that
    // animation slot moves the part whole.
    if (v.mat.w <= 0.001 && v.skinIdx.x > 0.5) {
        let bmM = boneMats[(i32(v.skinIdx.x + 0.5) - 1) * 14 + i32(v.skinIdx.y + 0.5)];
        pos = (bmM * vec4f(pos, 1.0)).xyz;
        nrm = normalize((bmM * vec4f(nrm, 0.0)).xyz);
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
            if ((fxt == 1 || fxt == 2 || fxt == 3) && g.fx.y > 0.0 && g.fx.y < 1.0 && foeAt(mx).y != 0.0) {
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
    o.texuv = v.texuv;
    o.normal = nrm;
    o.world = pos;
    o.color = v.color;
    o.mat = v.mat;
    return o;
}

@vertex
fn vs(v: VSIn) -> VSOut {
    return sceneVert(v);
}

// Ink: a creature (anything animated, mat.w above 0) is drawn a second
// time pushed out along its normal by INK_PX scene pixels, and only the
// side turned from the eye is kept, so a dark line rings it as a cel
// drawing's does.  Scenery is sent past the near plane and never drawn.
const INK_PX: f32 = 2.0;
const INK_BACK: f32 = 0.06;

@vertex
fn vsInk(v: VSIn) -> VSOut {
    var o = sceneVert(v);
    if (v.mat.w <= 0.001) {
        o.clip = vec4f(0.0, 0.0, -2.0, 1.0);
        return o;
    }
    // Set back from the eye by INK_BACK, so the ink shows only at the
    // figure's edge, not through clothes laid close over a body.
    let away = normalize(o.world - g.camPos.xyz);
    o.clip = g.viewProj * vec4f(o.world + away * INK_BACK, 1.0);
    let res = max(g.omen.zw, vec2f(1.0));
    let cn = (g.viewProj * vec4f(o.normal, 0.0)).xy;
    let len = length(cn);
    if (len > 0.0001) {
        o.clip = vec4f(o.clip.xy + cn / len * (2.0 * INK_PX / res) * o.clip.w, o.clip.zw);
    }
    return o;
}

@fragment
fn fsInk(v: VSOut) -> @location(0) vec4f {
    if ((v.texuv.x > 0.0001 || v.texuv.y > 0.0001) && dissolved(v.uv.x, v.world)) { discard; }
    let viewDir = normalize(g.camPos.xyz - v.world);
    if (dot(normalize(v.normal), viewDir) > 0.0) {
        discard;
    }
    var color = vec3f(0.018, 0.012, 0.028);
    let dist = length(g.camPos.xyz - v.world);
    let heightMod = exp(-max(v.world.y, 0.0) * g.fogColor.a);
    let fog = 1.0 - exp(-dist * g.skyHorizon.a * mix(0.65, 1.0, heightMod));
    color = mix(color, g.fogColor.rgb, clamp(fog, 0.0, 0.96));
    return vec4f(color, 1.0);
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

// How far p is from a line between a and b.
fn sdLine(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let q = p - a;
    let d = b - a;
    return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0));
}

fn sdBox(p: vec2f, c: vec2f, half: vec2f) -> f32 {
    let q = abs(p - c) - half;
    return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
}

// What is sewn on a banner (scene-mesh.js EMBLEM), as the distance to it, below
// 0 inside: p is across from -0.5 to 0.5 and down from the emblem's middle,
// both in the banner's widths.
fn emblem(which: i32, p: vec2f) -> f32 {
    if (which == 1) {
        // the sealed gate: an arch, barred, with a lozenge for its seal
        let arch = select(abs(sdBox(p, vec2f(0.0, 0.13), vec2f(0.235, 0.17))), abs(length(p - vec2f(0.0, -0.04)) - 0.235), p.y < -0.04) - 0.038;
        let frame = select(arch, max(arch, p.y - 0.30), p.y > 0.2);
        let bar = sdBox(p, vec2f(0.0, 0.02), vec2f(0.018, 0.27));
        let seal = (abs(p.x) + abs(p.y - 0.03) - 0.125) * 0.707;
        return min(min(frame, bar), seal);
    }
    if (which == 2) {
        // the smiths' hammer over its anvil's line
        let head = sdBox(p, vec2f(0.0, -0.17), vec2f(0.215, 0.085));
        let haft = sdBox(p, vec2f(0.0, 0.06), vec2f(0.040, 0.22));
        let foot = sdBox(p, vec2f(0.0, 0.31), vec2f(0.20, 0.028));
        return min(min(head, haft), foot);
    }
    if (which == 3) {
        // the healers' sprig: a stem and five leaves
        var d = sdLine(p, vec2f(0.0, 0.33), vec2f(0.0, -0.14)) - 0.020;
        let q = vec2f(abs(p.x), p.y);
        for (var i = 0; i < 2; i++) {
            let y = 0.16 - f32(i) * 0.19;
            let l = q - vec2f(0.125, y - 0.075);
            let r = vec2f(l.x * 0.80 - l.y * 0.60, l.x * 0.60 + l.y * 0.80);
            d = min(d, (length(r * vec2f(1.0, 2.1)) - 0.125) * 0.6);
        }
        return min(d, (length((p - vec2f(0.0, -0.22)) * vec2f(2.1, 1.0)) - 0.125) * 0.6);
    }
    // the warding eye
    let lid = max(length(p - vec2f(0.0, 0.17)), length(p + vec2f(0.0, 0.17))) - 0.32;
    let ring = abs(lid) - 0.030;
    let iris = length(p) - 0.075;
    let rays = sdLine(vec2f(abs(p.x), p.y), vec2f(0.10, -0.24), vec2f(0.15, -0.33)) - 0.022;
    return min(min(ring, iris), min(rays, sdBox(p, vec2f(0.0, -0.29), vec2f(0.022, 0.06))));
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
    } else if (matId == 10 && emissiveStr > 0.5) {
        // An ez-tree branch: its bark's colour and normal map (the colour layer is
        // emissiveStr - 1, the normal map the next), at a distance's level of detail.
        let layer = i32(emissiveStr - 0.5);
        let dist = length(g.camPos.xyz - world);
        let lod = clamp(log2(max(dist, 0.25) * 6.0), 0.0, 9.0);
        let bark = textureSampleLevel(foliageTex, foliageSamp, uv, layer, lod).rgb;
        let nrm = textureSampleLevel(foliageTex, foliageSamp, uv, layer + 1, lod).rgb * 2.0 - 1.0;
        let hue = tint / max(dot(tint, vec3f(0.3333)), 0.01);
        m.albedo = pow(bark, vec3f(2.2)) * mix(vec3f(1.0), hue, 0.3);
        m.bump = nrm.xy * 1.4;
        m.rough = 0.9;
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
            let deep = tint * vec3f(0.30, 0.30, 0.38);
            let glow = tint * 1.15 + vec3f(0.08, 0.05, 0.20);
            let col = mix(deep, glow, swirl * 0.55 + n * 0.45);
            m.albedo = col;
            m.emissive = col * (0.55 + rim * 0.75);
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
    } else if (matId == 20) {
        // MAT_CLOTH: heavy woven cloth, hemmed and cut to a swallow's tail,
        // with an emblem sewn on in thread of gold.  uv is the cloth's own.
        let which = i32(floor(seed));
        let tail = 1.0 - 0.13 * (1.0 - abs(uv.x * 2.0 - 1.0));
        m.rough = select(0.9, 0.0, uv.y > tail);     // below the cut: discarded in fs
        let weave = 0.92 + 0.08 * sin(uv.x * 190.0) * sin(uv.y * 330.0) + (fbm3(uv * vec2f(5.0, 8.0) + seed) - 0.5) * 0.16;
        var col = tint * weave;
        let gold = vec3f(0.86, 0.62, 0.22);
        let aspect = 1.85;
        let p = vec2f(uv.x - 0.5, (uv.y - 0.45) * aspect);
        let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y * aspect, (tail - uv.y) * aspect * 0.8));
        let soft = 0.006;
        let hem = smoothstep(0.035 - soft, 0.035 + soft, edge) * (1.0 - smoothstep(0.075 - soft, 0.075 + soft, edge));
        let d = select(1.0, emblem(which, p), which > 0);
        // a dark line of stitches round the gold
        col = mix(col, col * 0.32, max(1.0 - smoothstep(0.022, 0.030, d), 0.0));
        let sewn = max(hem, 1.0 - smoothstep(-soft, soft, d));
        let thread = 0.86 + 0.14 * sin((uv.x + uv.y * 1.6) * 150.0);
        m.albedo = mix(col, gold * thread, sewn);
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
        if ((fxt == 1 || fxt == 2 || fxt == 3) && g.fx.y > 0.0 && g.fx.y < 0.75 && world.z < 1.0 && foeAt(uv.x).y != 0.0) {
            let fl = pow(1.0 - g.fx.y / 0.75, 1.4);
            let fcol = select(vec3f(1.0, 0.95, 0.82), select(vec3f(1.0, 0.52, 0.15), vec3f(0.82, 0.40, 1.0), fxt == 3), fxt >= 2);
            m.emissive += fcol * fl * 2.2;
            m.albedo = mix(m.albedo, vec3f(1.0), fl * 0.55);
        }
    } else if (matId == 16 && emissiveStr > 0.5) {
        // An ez-tree leaf card: its sprig texture (the layer is emissiveStr - 1),
        // cut out by alpha. The level of detail follows distance, as this branch
        // is not in uniform control flow.
        let layer = i32(emissiveStr - 0.5);
        let dist = length(g.camPos.xyz - world);
        let lod = clamp(log2(max(dist, 0.25) * 3.0), 0.0, 9.0);
        let sprig = textureSampleLevel(foliageTex, foliageSamp, vec2f(uv.x, 1.0 - uv.y), layer, lod);
        let hue = tint / max(dot(tint, vec3f(0.3333)), 0.01);
        m.albedo = pow(sprig.rgb, vec3f(2.2)) * mix(vec3f(1.0), hue, 0.3);
        m.rough = sprig.a; // carry alpha mask for discard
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
    if (matId == 18) {
        // MAT_CLOUD: long bands of cloud over an open sky, streaked along
        // x, pale where thick and the sky's own blue between; lit by
        // themselves, as a painted sky is.
        let band = fbm3(vec2f(world.x * 0.035, world.z * 0.42));
        let streak = fbm3(vec2f(world.x * 0.11, world.z * 1.6) + vec2f(3.7, 1.1));
        let cover = smoothstep(0.38, 0.70, band * 0.7 + streak * 0.45);
        let skyCol = tint * vec3f(0.42, 0.48, 0.92);
        let cloudCol = mix(tint * vec3f(0.78, 0.76, 0.92), tint * vec3f(1.05, 1.04, 1.10), streak);
        m.albedo = mix(skyCol, cloudCol, cover);
        m.emissive = m.albedo * 0.85;
        m.bump = vec2f(0.0);
        m.rough = 1.0;
    }
    if (matId == 19) {
        // MAT_PANEL: the machined alloy of the buried works (procedural-materials)
        m.rough = 0.40;
        m.metal = 0.55;
    }
    if ((matId == 6 || matId == 19) && emissiveStr > 0.05) {
        m.emissive = tint * emissiveStr;
    }

    return m;
}

// A cel drawing's two tones: the shadow side keeps CEL_SHADE of the
// light, the lit side all of it, and the edge between is a pixel wide.
const CEL_SHADE: f32 = 0.34;
fn celTone(x: f32) -> f32 {
    return mix(CEL_SHADE, 1.0, smoothstep(0.24, 0.30, x));
}
// A highlight is a hard spot of paint or none.
fn celSpec(s: f32, toon: bool) -> f32 {
    return select(s, smoothstep(0.30, 0.36, s) * 0.45, toon);
}

@fragment
fn fs(v: VSOut) -> @location(0) vec4f {
    let baseN = normalize(v.normal);
    let matId = i32(v.mat.x + 0.5);
    let time = g.camPos.w;
    // A scrolling surface (mat.w below -500, as scrollSlot writes it) has
    // its pattern read from a point slid along x by speed * time, wrapped
    // every 4096 m; its light and shadow stay where the surface is.
    var mw = v.world;
    if (v.mat.w < -500.0) {
        let sx = (-v.mat.w - 1000.0) * time;
        mw.x += sx - 4096.0 * floor(sx / 4096.0);
    }
    let mode = i32(g.camUp.w + 0.5);
    let camDelta = g.camPos.xyz - v.world;
    let camDist = length(camDelta);
    let viewDir = camDelta / max(camDist, 0.0001);

    // Unified triplanar POM + PBR material for architectural surfaces (0, 1, 3, 6, 14)
    // so stone/plank coloring and mortar/grout bump height align 1:1 with zero UV seams.
    let isPmMat = (matId == 0 || matId == 1 || matId == 3 || matId == 6 || matId == 14 || matId == 19);
    var pmSurf: PmSurface;
    pmSurf.albedo = v.color.rgb;
    pmSurf.height = 0.5;
    pmSurf.rough = 0.7;
    pmSurf.metal = 0.0;
    if (isPmMat) {
        var pmPos = mw;
        if (camDist < 14.0 && g.omen.y < 0.5) {
            pmPos = pmPomOffset(mw, baseN, viewDir, matId, 0.035);
        }
        pmSurf = pmEvalTriplanar(pmPos, baseN, matId, v.color.rgb, v.mat.z);
    }
    // Keep dpdx/dpdy in uniform control flow
    let pmNormal = pmPerturbNormal(mw, baseN, pmSurf.height, 0.62);

    let ms = evalMaterial(matId, v.uv, mw, baseN, v.color.rgb, v.mat.y, v.mat.z, time);
    if ((matId == 12 || matId == 13 || matId == 16 || matId == 20) && ms.rough < 0.32) {
        discard;
    }
    if ((v.texuv.x > 0.0001 || v.texuv.y > 0.0001) && dissolved(v.uv.x, v.world)) {
        discard;
    }

    // Orthonormal tangent frame for procedural bump perturbation
    let upRef = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(baseN.y) > 0.85);
    let T = normalize(cross(upRef, baseN));
    let B = cross(baseN, T);
    var n = normalize(baseN + T * ms.bump.x * 0.42 + B * ms.bump.y * 0.42);
    var albedo = ms.albedo;
    // Baked texture, for what carries an atlas UV: creatures, and a prop
    // seen up close.  Other scenery has none and keeps the procedural
    // material colour untouched.
    // The texture is seen at half its sharpest: some shimmer for some edge.
    let texPx = 0.5 * max(length(dpdx(v.texuv)), length(dpdy(v.texuv)));
    let paint = paintOf(v.texuv, texPx);
    let tex = paint.rgb;
    // A lit pane (town-kit.js LIT_PANE) hangs before a window: only its glass
    // is seen, which the kit's picture marks by its alpha.
    let pane = matId == 15 && v.mat.y > 3.0;
    if (pane && paint.a > 0.9) { discard; }
    if (v.texuv.x > 0.0001 || v.texuv.y > 0.0001) {
        albedo = pow(max(tex, vec3f(0.0)), vec3f(2.2));
        // A figure kept in the dark: its paint is as dim as it is.
        if (v.color.a < 0.05) { albedo *= 0.55; }
    }
    var rough = ms.rough;
    var metal = ms.metal;
    var emissive = ms.emissive;
    if (pane) {
        let glow = 0.75 + 0.6 * dot(tex, vec3f(0.3, 0.5, 0.2));
        emissive = v.color.rgb * glow * 0.62;
        albedo = vec3f(0.02);
    }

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
        let ws = pmEvalWater(mw, viewDir, time, v.color.rgb);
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

    // Cel shading: a creature (mat.w above 0) is lit in two flat tones, the
    // lit side and the shadow side, with a hard edge between, as the
    // manuals' cel art is; scenery keeps its painted, graded light.
    let toon = v.mat.w > 0.001;

    // Contact ambient occlusion near floor (y=0) and dungeon ceiling (y=3)
    var ao = clamp(v.color.a, 0.25, 1.0);
    if (toon) { ao = mix(1.0, ao, 0.25); }
    let floorAO = smoothstep(0.0, 0.48, v.world.y);
    ao *= mix(0.62, 1.0, floorAO);
    if (mode == 0) {
        let ceilAO = smoothstep(3.0, 2.52, v.world.y);
        ao *= mix(0.68, 1.0, ceilAO);
    }

    // Hemisphere ambient (sky from above, bounced ground from below)
    let hemiT = select(n.y * 0.5 + 0.5, 0.62, toon);
    let hemi = mix(g.skyHorizon.rgb * 0.55, g.skyTop.rgb, hemiT) * g.skyTop.a;
    var lit = hemi * ao;
    var specTotal = vec3f(0.0, 0.0, 0.0);

    let shininess = mix(96.0, 8.0, rough * rough);
    // A figure kept in the dark (no light of its own in alpha) does not shine.
    let shine = select(1.0, 0.0, toon && v.color.a < 0.05);
    let specScale = mix(0.04, 0.92, metal) * (1.0 - rough * 0.72) * shine;
    let specTint = mix(vec3f(1.0, 1.0, 1.0), albedo, metal);

    // Directional sunlight (outdoor town & trail) with 3x3 PCF soft shadow map
    // A creature reads its shadow from further off its skin, so the hard
    // cel edge does not turn the map's speckle into black blots.
    if (g.sunDir.w > 0.001) {
        let sunShadow = sampleShadow(v.world + baseN * select(0.0, 0.09, v.mat.w > 0.001), baseN);
        let lDir = normalize(g.sunDir.xyz);
        let ndotl = max(dot(n, lDir), 0.0);
        // Subtle wrap lighting for foliage translucency (both canopies and leaf cards)
        let wrap = select(0.0, 0.45, matId == 11 || matId == 16);
        let diff = max((dot(n, lDir) + wrap) / (1.0 + wrap), 0.0);
        let shadowVis = mix(0.22, 1.0, sunShadow);
        if (toon) {
            lit += g.sunColor.rgb * g.sunDir.w * celTone(diff * sunShadow);
        } else {
            lit += g.sunColor.rgb * g.sunDir.w * diff * shadowVis;
        }

        if (ndotl > 0.0) {
            let h = normalize(lDir + viewDir);
            let spec = celSpec(pow(max(dot(n, h), 0.0), shininess) * specScale, toon);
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
        lit += lRad * select(ndotl, celTone(ndotl), toon);

        if (ndotl > 0.0) {
            let h = normalize(lDir + viewDir);
            let spec = celSpec(pow(max(dot(n, h), 0.0), shininess) * specScale, toon);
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

export const POST_WGSL = `
@group(0) @binding(0) var sceneTex: texture_2d<f32>;
@group(0) @binding(1) var sceneSamp: sampler;
// x = how many canvas pixels each scene pixel covers, y = the fade to black,
// z = 1 for a painted room, whose colours are final, w = its light's flicker
@group(0) @binding(2) var<uniform> post: vec4f;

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

// Snap to a 512-colour palette (eight levels a channel) through a 4x4
// Bayer matrix, cell by cell of the low-resolution scene.
fn palette(c: vec3f, texelAt: vec2u) -> vec3f {
    let cell = texelAt % vec2u(4u);
    var bayer = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
                               3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
    let threshold = ((bayer[cell.y * 4u + cell.x] + 0.5) / 16.0 - 0.5) * 0.6;
    let p = floor(clamp(c, vec3f(0.0), vec3f(1.0)) * 7.0 + 0.5 + threshold) / 7.0;
    return clamp(p, vec3f(0.0), vec3f(1.0));
}

@fragment
fn fs(v: VOut) -> @location(0) vec4f {
    let dims = vec2f(textureDimensions(sceneTex));
    let texel = 1.0 / max(dims, vec2f(1.0));

    // Each scene pixel covers a whole square of canvas pixels.
    let texelAt = min(vec2u(v.pos.xy / post.x), vec2u(dims) - vec2u(1u));
    var c = textureLoad(sceneTex, texelAt, 0).rgb;

    // A painted room is only put through the palette; what glows in it flickers.
    if (post.z > 0.5) {
        let glow = smoothstep(0.55, 0.95, c.r) * smoothstep(0.0, 0.35, c.r - c.b);
        return vec4f(palette(c * (1.0 + post.w * glow), texelAt), 1.0);
    }

    // Lightweight 9-tap soft bloom on HDR highlights (torches, windows, portal, sun).
    // The scene is drawn at a low resolution, so the taps are a few of its texels.
    var bloom = brightPass(c) * 0.20;
    let r1 = texel * 1.0;
    let r2 = texel * 2.0;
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

    // Vignette: the dark closes in at the edges of the view
    let d = v.uv - vec2f(0.5);
    let vignette = 1.0 - dot(d, d) * 0.9;
    c *= clamp(vignette, 0.35, 1.0);

    // sRGB gamma
    c = pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2));

    // 16-bit grade: richer colour, deeper shadows, highlights kept
    let luma = dot(c, vec3f(0.299, 0.587, 0.114));
    c = mix(vec3f(luma), c, 1.3);
    c = clamp(c, vec3f(0.0), vec3f(1.0));
    c = c * c * (3.0 - 2.0 * c) * 0.35 + c * 0.65;
    c = pow(c, vec3f(1.12));

    // A fade to black (post.y), for the climb between a ladder's ends.
    c *= 1.0 - clamp(post.y, 0.0, 1.0);

    return vec4f(palette(c, texelAt), 1.0);
}
`;
