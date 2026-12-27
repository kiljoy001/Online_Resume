// Rendering profiles: what the renderer spends on a frame, by device.
//
//   lines      about how many lines tall the scene is drawn
//   dpr        the most canvas pixels per CSS pixel
//   fps        the frame cap, 0 for none
//   shadow     the sun's shadow map's side in texels
//   shadowHeld draw the shadow map again only when its view or mesh changes
//   lite       the scene shader's short path: no parallax, one shadow tap
//   showcase   the first town entry's full cloth solve
//   modelCells a model's height in clusters when its triangles are thinned
//              (simplifyIndices), 0 to draw every triangle
//   serial     load models one at a time, the town's people first
export const PROFILES = {
    high: { lines: 240, dpr: 2, fps: 0, shadow: 2048, shadowHeld: false, lite: false, showcase: true, modelCells: 0, serial: false },
    medium: { lines: 240, dpr: 2, fps: 0, shadow: 1024, shadowHeld: false, lite: true, showcase: false, modelCells: 56, serial: false },
    low: { lines: 200, dpr: 1, fps: 30, shadow: 1024, shadowHeld: true, lite: true, showcase: false, modelCells: 28, serial: true },
};
export const PROFILE_ORDER = ["high", "medium", "low"];
const KEY = "vaultfall.gfx";

// The profile to start in: ?gfx= in the address, else the player's saved
// choice, else by device: a phone or tablet (its main pointer is a finger)
// low, a small desktop medium.  `chosen` is false for a guess, which the
// governor may lower.
export function pickProfile({ search = "", saved = null, coarse = false, memory = 8, cores = 8 } = {}) {
    const asked = new URLSearchParams(search).get("gfx");
    if (Object.hasOwn(PROFILES, asked)) return { name: asked, chosen: true };
    if (Object.hasOwn(PROFILES, saved)) return { name: saved, chosen: true };
    if (coarse) return { name: "low", chosen: false };
    return { name: memory <= 4 || cores <= 2 ? "medium" : "high", chosen: false };
}

export function detectProfile() {
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage refused */ }
    return pickProfile({
        search: location.search, saved,
        coarse: matchMedia("(pointer: coarse)").matches,
        memory: navigator.deviceMemory, cores: navigator.hardwareConcurrency,
    });
}

// Save the player's choice; null forgets it, for the device's own.
export function saveProfile(name) {
    try {
        if (name) localStorage.setItem(KEY, name);
        else localStorage.removeItem(KEY);
    } catch { /* storage refused */ }
}

// Watches frame times and says when to go down a profile: two windows of
// `seconds` running under `floor` frames a second.  A gap over a quarter of
// a second (a hidden tab, a mesh being built) is not counted as a frame.
export function createGovernor({ seconds = 3, floor = 24, strikes = 2 } = {}) {
    let time = 0, frames = 0, slow = 0;
    return {
        reset() { time = frames = slow = 0; },
        frame(dt) {
            if (!(dt > 0) || dt > 0.25) return false;
            time += dt;
            frames++;
            if (time < seconds) return false;
            slow = frames / time < floor ? slow + 1 : 0;
            time = frames = 0;
            if (slow < strikes) return false;
            slow = 0;
            return true;
        },
    };
}

export function nextLower(name) {
    return PROFILE_ORDER[PROFILE_ORDER.indexOf(name) + 1] || null;
}

// A model's triangles thinned by vertex clustering: its vertices fall in a
// grid of cubes `cells` to its height, each cube's first vertex stands for
// the rest, and a triangle left without three corners, or drawn already,
// goes.  Vertices of different texture islands (parts of the mesh that share
// no vertex), materials or bones are kept apart, so the texture does not
// smear and joints still bend.  The vertices are not changed: a new index
// list is returned.
export function simplifyIndices(model, cells) {
    const { verts, indices, skin, height } = model;
    const n = verts.length / 16;
    const inv = cells / height;
    const up = Uint32Array.from({ length: n }, (_, i) => i);
    const island = (i) => {
        while (up[i] !== i) i = up[i] = up[up[i]];
        return i;
    };
    for (let k = 0; k < indices.length; k += 3) {
        up[island(indices[k])] = island(indices[k + 1]);
        up[island(indices[k])] = island(indices[k + 2]);
    }
    const first = new Map();
    const stand = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
        const o = i * 16;
        const key = [
            Math.floor(verts[o] * inv), Math.floor(verts[o + 1] * inv), Math.floor(verts[o + 2] * inv),
            island(i), verts[o + 12], verts[o + 14], verts[o + 13] > 0.05 ? 1 : 0, skin ? skin[i * 10] : 0,
        ].join();
        if (!first.has(key)) first.set(key, i);
        stand[i] = first.get(key);
    }
    const out = [], drawn = new Set();
    for (let k = 0; k < indices.length; k += 3) {
        const a = stand[indices[k]], b = stand[indices[k + 1]], c = stand[indices[k + 2]];
        if (a === b || b === c || a === c) continue;
        const key = [a, b, c].sort((x, y) => x - y).join();
        if (drawn.has(key)) continue;
        drawn.add(key);
        out.push(a, b, c);
    }
    return new Uint32Array(out);
}
