// Blender-built models (.bin, VMSH v1-v5): the letter each enemy takes in a
// battle row, the town and party models, the loader and cache, and the
// sampling of their animation clips into bone matrices.

import { simplifyIndices } from "./profiles.js?v=2";

// Preloaded Blender 3D monster meshes (.bin)
export const MONSTER_MAP = {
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
    // the Rust Works' and the pens' own
    k: "pen_whelp",
    d: "stitched_hound",
    v: "vat_born",
    g: "graft_mother",
    l: "first_litter",
    t: "rust_tender",
    o: "lens_wisp",
    a: "pale_attendant",
    z: "custodian",
    n: "dark_passenger",
};

// Monsters with a texture of their own (NAME_tex.webp) in place of a tile on
// creature_atlas.png.  They are fetched when met, and at most FOE_LAYERS kinds
// in a fight are textured; past that a kind is painted by the vertex.
export const OWN_TEXTURE = new Set(["pen_whelp", "stitched_hound", "vat_born", "graft_mother",
    "first_litter", "rust_tender", "lens_wisp", "pale_attendant", "custodian", "dark_passenger",
    "rat", "hound", "moth", "crow", "eel", "pilgrim", "sentinel", "warden",
    // and the people met lost below, one to a floor
    "noun_ivo"]);
// The road's and the first floor's, had ready before the first fight.
const FIRST_FOES = ["rat", "moth", "hound", "crow"];
export const FOE_LAYERS = 4;
export const FOE_TEXTURE = 1024;

// The battle stage, framed as Phantasy Star II's: the camera looks over the
// heads of the party, which stands along the bottom of the picture, and each
// monster fills a column of its own above them, whatever its size in life.
export const STAGE_WIDTH = 11.6;
export const PARTY_Z = 2.30;
const STAGE_HEIGHT = {
    rat: 2.4, hound: 2.9, moth: 2.9, crow: 2.6, eel: 3.1, pilgrim: 3.4, sentinel: 3.6, warden: 4.1,
    pen_whelp: 2.3, stitched_hound: 3.0, vat_born: 3.2, graft_mother: 3.9, first_litter: 4.2,
    rust_tender: 3.1, lens_wisp: 2.6, pale_attendant: 3.4, custodian: 4.2, dark_passenger: 4.0,
};

/** How much of the stage's light a monster takes: the hollow pilgrim keeps to
 *  the dark of the cistern, with only what glows on it to be seen by. */
export function stageShade(name, kind) {
    return name === "pilgrim" && String(kind).startsWith("battle-cistern") ? 0.22 : 1;
}

/** Where monster i of n stands. One in the back row is further off, and set
 *  wider by as much, so that it keeps its column of the picture. */
export function stageSpot(i, n, back = false) {
    const off = i - (n - 1) * 0.5;
    const x = off * (STAGE_WIDTH / Math.max(2, n)), z = -2.35 - Math.abs(off) * 0.12;
    return back ? { x: x * 1.24, z: z - 2.3 } : { x, z };
}

/** The scale that gives a monster its height on the stage, or fits its column. */
export function stageScale(name, mesh, n) {
    if (mesh.width === undefined) {
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < mesh.verts.length; k += 16) {
            lo = Math.min(lo, mesh.verts[k]);
            hi = Math.max(hi, mesh.verts[k]);
        }
        mesh.width = Math.max(0.1, hi - lo);
    }
    const room = Math.min(4.6, STAGE_WIDTH / Math.max(2, n)) * 0.94;
    return Math.min((STAGE_HEIGHT[name] || 2.6) * (n <= 1 ? 1.15 : 1) / mesh.height, room / mesh.width);
}

/** How far forward one who acts has stepped, age seconds into a move of life. */
export function stageStep(age, life) {
    if (age <= 0 || age >= life) return 0;
    const p = age / life;
    const e = p < 0.25 ? p / 0.25 : p < 0.65 ? 1 : (1 - p) / 0.35;
    return e * e * (3 - 2 * e);
}

// Instances animated by Blender clips (tag 20) at most, per scene mesh;
// the vertex shader reads bone matrices for instance index in uv.y.
export const MAX_ANIM_INSTANCES = 64;

export function sampleClipBones(mesh, clipName, time, loop = true) {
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

/** Bones between two poses: k of the way from a to b. */
export function blendBones(a, b, k) {
    if (!a) return b;
    return b.map((to, i) => {
        const from = a[i] || to;
        const near = from.q.reduce((m, v, j) => m + v * to.q[j], 0) < 0 ? -1 : 1;
        const q = from.q.map((v, j) => v * near * (1 - k) + to.q[j] * k), l = Math.hypot(...q);
        return { q: q.map((v) => v / l), t: from.t.map((v, j) => v + (to.t[j] - v) * k) };
    });
}

/** Turns what a bone carries about a point of it, by an angle about x. */
export function turnBone(bone, [px, py, pz], angle) {
    if (!angle) return;
    const c = Math.cos(angle), s = Math.sin(angle), R = quatToMat3(bone.q);
    const d = [0, py - (py * c - pz * s), pz - (py * s + pz * c)];
    bone.t = bone.t.map((v, i) => v + R[i * 3] * d[0] + R[i * 3 + 1] * d[1] + R[i * 3 + 2] * d[2]);
    const [w, x, y, z] = bone.q, h = Math.cos(angle / 2), g = Math.sin(angle / 2);
    bone.q = [w * h - x * g, x * h + w * g, y * h + z * g, z * h - y * g];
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
export function writeBoneMatrix(dst, off, yaw, C, s, bone) {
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
const NPC_MODELS = [
    "npc_guard", "npc_merchant", "npc_townsfolk", "npc_townsfolk_b", "npc_townsfolk_c", "npc_keeper",
    "gear_npc_guard", "gear_npc_merchant", "gear_npc_townsfolk", "gear_npc_townsfolk_b", "gear_npc_townsfolk_c", "gear_npc_keeper",
    "party_warden", "party_wayfarer", "party_arcwright", "party_cantor", "party_mender",
    "gear_warden", "gear_wayfarer", "gear_arcwright", "gear_cantor", "gear_mender",
    "prop_portal", "prop_notice_board", "town_kit",
];

// Four squares of a picture, a layer of the texture array each, that a place's
// models share as a fight's monsters do (NAME.webp beside NAME.bin).
const SHEETS = new Set(["town_kit"]);

// Props with a tile of their own on creature_atlas.png; the rest are painted
// by the vertex.
export const BAKED_PROPS = new Set(["prop_notice_board"]);

// Bump when any model .bin is rebuilt, so browsers drop cached meshes.
export const MODEL_REV = "mazat19";

// The model cache. onLoaded(name) runs once a model is in, so a scene
// built while it was loading can be built again with it.
// cells() is the profile's modelCells: models are handed out thinned to it.
// One that did not come is asked for again, waiting longer each time.
export function createModelCache(onLoaded = () => {}, cells = () => 0, { retryMs = 2000, tries = 6 } = {}) {
    const cache = Object.create(null);

    // The model with its triangles thinned for this profile, made once.
    function thinned(name) {
        const model = cache[name], n = cells();
        if (!model || !n) return model;
        if (!model.thin || model.thin.cells !== n)
            model.thin = { cells: n, model: { ...model, indices: simplifyIndices(model, n) } };
        return model.thin.model;
    }

    // One fetch a model, however many ask for it while it is on its way.
    const coming = Object.create(null);
    function load(name) {
        if (cache[name]) return Promise.resolve(cache[name]);
        return coming[name] ??= fetchModel(name).then((mesh) => {
            delete coming[name];
            if (mesh) delete failed[name];
            else again(name);
            return mesh;
        });
    }

    const failed = Object.create(null);     // how often each has failed to come
    function again(name) {
        const n = failed[name] = (failed[name] || 0) + 1;
        if (n < tries) setTimeout(() => load(name), retryMs * 2 ** (n - 1)).unref?.();
        else delete failed[name];           // until it is next wanted
    }

    // A monster's texture; without it the model is painted by the vertex.
    async function fetchPaint(name) {
        try {
            const resp = await fetch(new URL(`./models/${name}_tex.webp?v=${MODEL_REV}`, import.meta.url));
            return resp.ok ? await createImageBitmap(await resp.blob()) : null;
        } catch (e) {
            console.warn("monster texture unavailable:", name, e);
            return null;
        }
    }

    // A sheet's four squares.
    async function fetchSheet(name) {
        const resp = await fetch(new URL(`./models/${name}.webp?v=${MODEL_REV}`, import.meta.url));
        if (!resp.ok) throw new Error(`${name}.webp: HTTP ${resp.status}`);
        const whole = await createImageBitmap(await resp.blob());
        const half = whole.width / 2;
        return Promise.all([0, 1, 2, 3].map(async (i) => ({ name: `${name}:${i}`,
            image: await createImageBitmap(whole, (i & 1) * half, (i >> 1) * half, half, half) })));
    }

    async function fetchModel(name) {
        try {
            const sheet = SHEETS.has(name) ? fetchSheet(name) : null;
            if (sheet) sheet.catch(() => {});       // answered for below
            const url = new URL(`./models/${name}.bin?v=${MODEL_REV}`, import.meta.url);
            const paint = OWN_TEXTURE.has(name) ? fetchPaint(name) : null;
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
                        skin = new Float32Array(buf, off, vcount * 10); off += vcount * 10 * 4;
                    }
                    else if (version >= 4) {
                        const s8 = new Float32Array(buf, off, vcount * 8); off += vcount * 8 * 4;
                        skin = new Float32Array(vcount * 10);
                        for (let vi = 0; vi < vcount; vi++) skin.set(s8.subarray(vi * 8, vi * 8 + 8), vi * 10);
                    }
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
                        // Copy, not a view: the clip header leaves
                        // this offset unaligned, and a Float32Array
                        // view there throws, which used to null out
                        // every clip and freeze all models in bind pose.
                        const frames = new Float32Array(buf.slice(off, off + nf * stride * 4)); off += nf * stride * 4;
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
            const image = await paint;
            cache[name] = { image, sheet: await sheet, verts, indices, vcount, icount, height: Math.max(0.1, mxY - mnY), clips, boneCount, skin, wingPivotY };
            onLoaded(name);
            return cache[name];
        } catch (e) {
            console.warn("vmesh load failed:", name, e);
            return null;
        }
    }

    return {
        get: thinned,
        load,
        // Load the town, party and first enemy models; resolves when all are in.
        // `serial` takes them one at a time, the town's people first, so a
        // phone is not downloading and unpacking them all at once.
        preload: async (serial = false) => {
            if (!serial) return Promise.all([...NPC_MODELS, ...FIRST_FOES].map(load));
            for (const name of [...NPC_MODELS, ...FIRST_FOES]) await load(name);
        },
    };
}
