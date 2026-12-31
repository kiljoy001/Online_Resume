// How the town is built: each quarter in the style its history left it
// (the game's "place build:brick x y x2 y2"), true roofs over its houses, and
// the modelled fronts, shop fronts and street furniture, all in one file
// (models/town_kit.bin) with one picture (models/town_kit.webp).
// Until that file is in, the houses are drawn by the boxes of scene-mesh.js.
import { MAT_ORGANIC, MAT_ROOF, MAT_PLASTER, MAT_STONE, MAT_WOOD, MAT_IRON } from "./mesh-writer.js?v=5";
import { KIT_PARTS } from "./town-kit-parts.js?v=3";

// A style's front (and the tint on it), the wall behind it, and its roof: the colour and how steep.
export const STYLES = {
    timber: { front: "front_timber", wall: [0.60, 0.55, 0.46], mat: MAT_PLASTER, roof: [0.30, 0.19, 0.14], pitch: 1.35, gable: true },
    cob: { front: "front_cob", wall: [0.68, 0.62, 0.52], mat: MAT_PLASTER, roof: [0.46, 0.36, 0.19], pitch: 1.55, gable: false },
    plank: { front: "front_plank", wall: [0.40, 0.31, 0.23], mat: MAT_WOOD, roof: [0.17, 0.16, 0.17], pitch: 1.25, gable: true },
    brick: { front: "front_brick", tint: [0.52, 1.05, 1.05], wall: [0.46, 0.22, 0.16], mat: MAT_STONE, roof: [0.42, 0.18, 0.12], pitch: 1.45, gable: true },
    iron: { front: "front_iron", tint: [1.8, 1.8, 1.75], wall: [0.42, 0.42, 0.43], mat: MAT_IRON, roof: [0.24, 0.27, 0.26], pitch: 0.80, gable: false },
    lamp: { front: "front_lamp", wall: [0.66, 0.60, 0.48], mat: MAT_PLASTER, roof: [0.20, 0.24, 0.31], pitch: 1.35, gable: false },
    stone: { front: "front_stone", wall: [0.48, 0.46, 0.43], mat: MAT_STONE, roof: [0.24, 0.24, 0.28], pitch: 1.10, gable: false },
    elven: { front: "front_elven", wall: [0.58, 0.62, 0.60], mat: MAT_STONE, roof: [0.20, 0.32, 0.31], pitch: 1.70, gable: false },
};

// A door's front, by the letter of its cell.
export const DOOR_FRONTS = { S: "shop_goods", W: "shop_smith", A: "shop_relief", R: "shop_inn", I: "shop_pub" };

// The style a house stands in: that of the first quarter to cover any of it
// (the square's comes first), or null when the game names none.  A few houses in every town are
// older than any quarter, and elven.
export function styleOf(places, house, hash) {
    if (!house || !house.cells.length) return null;
    const [x, y] = house.cells[0];
    let found = null;
    for (const name of Object.keys(places)) {
        if (!name.startsWith("build:") || !STYLES[name.slice(6)]) continue;
        const [x0, y0, x1, y1] = places[name];
        if (house.cells.some(([a, b]) => a >= x0 && a <= x1 && b >= y0 && b <= y1)) { found = name.slice(6); break; }
    }
    return found && hash(x * 37 + 11, y * 53 + 29) % 29 === 0 ? "elven" : found;
}

// The parts of the kit's one mesh, by name: which vertices, which triangles,
// and how big it stands.  A thinned mesh keeps its vertices, so its parts are
// found by them; indices count along used, the vertices its triangles have.
const partsOf = new WeakMap();
export function kitPart(mesh, name) {
    if (!mesh) return null;
    let parts = partsOf.get(mesh);
    if (!parts) {
        parts = {};
        const names = Object.keys(KIT_PARTS);
        for (const n of names) parts[n] = { ...KIT_PARTS[n], indices: [] };
        const owner = (v) => {
            let lo = 0, hi = names.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (KIT_PARTS[names[mid]].from <= v) lo = mid; else hi = mid - 1;
            }
            return parts[names[lo]];
        };
        const ix = mesh.indices;
        for (let k = 0; k + 2 < ix.length; k += 3) owner(ix[k]).indices.push(ix[k], ix[k + 1], ix[k + 2]);
        // a thinned part leaves out the vertices no triangle of it has
        for (const n of names) {
            const place = new Map();
            parts[n].indices = parts[n].indices.map((i) => {
                if (!place.has(i)) place.set(i, place.size);
                return place.get(i);
            });
            parts[n].used = [...place.keys()];
        }
        partsOf.set(mesh, parts);
    }
    return parts[name] || null;
}

// What a lit pane has for its glow: the shader then draws only the glass of
// it, by the kit's picture, and leaves the bars and the frame as they are.
export const LIT_PANE = 4;

// Stand a part of the kit in the mesh being written.  (cx, cz) is its middle
// in cells and y its foot; w, h and d are its size in metres, d kept in
// proportion when left out.  back puts its back at (cx, cz), not its middle.
// lit(i) says whether there is a light behind its window i.
export function putPart(out, mesh, name, { cx, cz, y = 0, w, h, d, yaw = 0, flip = false, tint = [1, 1, 1], seed = 0, back = false, lit = () => false, cell }) {
    const part = kitPart(mesh, name);
    if (!part) return false;
    const [pw, ph, pd] = part.size;
    const sy = h / ph, sx = (w || pw * sy) / pw, sz = (d || pd * (w ? Math.min(sx, sy) : sy)) / pd;
    const c = Math.cos(yaw), s = Math.sin(yaw), f = flip ? -1 : 1;
    const base = out.vertices.length / 16, v = mesh.verts;
    for (const i of part.used) {
        const k = i * 16;
        const px = v[k] * sx * f / cell, pz = (v[k + 2] + (back ? pd / 2 : 0)) * sz / cell;
        // a normal goes by the inverse of the stretch
        let nx = v[k + 3] / sx * f, ny = v[k + 4] / sy, nz = v[k + 5] / sz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        out.skin.push(0, 0, 0, 0, 0, 0, 0, 0, v[k + 6], v[k + 7]);
        out.vertices.push(cx + px * c + pz * s, y + v[k + 1] * sy, cz - px * s + pz * c,
            nx * c + nz * s, ny, -nx * s + nz * c, v[k + 6], v[k + 7],
            v[k + 8] * tint[0], v[k + 9] * tint[1], v[k + 10] * tint[2], v[k + 11], MAT_ORGANIC, 0, seed, 0);
    }
    for (const i of part.indices) out.indices.push(base + i);
    (part.panes || []).forEach(([l, r, foot, top, z], i) => {
        if (!lit(i)) return;
        const at = out.vertices.length / 16, pz = (z + (back ? pd / 2 : 0)) * sz / cell;
        const [layer, ax, ay, side] = part.at;
        // where a point of the front is in its picture, whose rows run down
        const across = (x) => 2 + layer + ax + side * (x / pw + 0.5), down = (py) => ay + side * (1 - py / ph);
        for (const [x, py] of [[l, foot], [r, foot], [r, top], [l, top]]) {
            const px = x * sx * f / cell;
            out.skin.push(0, 0, 0, 0, 0, 0, 0, 0, across(x), down(py));
            out.vertices.push(cx + px * c + pz * s, y + py * sy, cz - px * s + pz * c, s, 0, c, across(x), down(py),
                1.0, 0.60, 0.20, 1.0, MAT_ORGANIC, LIT_PANE, seed, 0);
        }
        out.indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    });
    return true;
}

// ---- roofs ------------------------------------------------------------------

export const EAVE = 0.11;	// how far a roof hangs over its walls, in cells

// The roof of a house as triangles: { tris: [[p, p, p, "roof" | "gable" | "eave"]],
// heightAt(x, y), rise }, its points in cells across and metres up from the
// wall's top.  Every slope climbs inward from the house's own edges, so a
// roof fits any shape of house; a gabled one climbs from the two long edges
// only, and has its ends walled up.  skip(x, y) says of a cell outside that
// no eave is to hang over it.
export function roofOf(house, { pitch = 1.3, gable = false, skip = () => false, most = 2.4 } = {}) {
    const cells = new Set(house.cells.map(([x, y]) => x + "," + y));
    const inside = (hx, hy) => cells.has((hx >> 1) + "," + (hy >> 1));      // by half cells
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of house.cells) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const wide = x1 - x0 + 1, deep = y1 - y0 + 1;
    const gabled = gable && wide * deep === house.cells.length;
    const alongX = wide > deep || (wide === deep && house.axis === 0);     // the ridge's way
    const dist = (vx, vy) => {
        if (gabled) return alongX ? Math.min(vy - 2 * y0, 2 * y1 + 2 - vy) : Math.min(vx - 2 * x0, 2 * x1 + 2 - vx);
        for (let r = 1; ; r++)
            for (let hy = vy - r; hy < vy + r; hy++)
                for (let hx = vx - r; hx < vx + r; hx++) {
                    if (hy > vy - r && hy < vy + r - 1 && hx > vx - r && hx < vx + r - 1) continue;
                    if (!inside(hx, hy)) return r - 1;
                }
    };
    let far = 1;
    for (let vy = 2 * y0; vy <= 2 * y1 + 2; vy++)
        for (let vx = 2 * x0; vx <= 2 * x1 + 2; vx++) far = Math.max(far, dist(vx, vy));
    const step = Math.min(pitch, most / far);
    const up = (vx, vy) => dist(vx, vy) * step;
    const tris = [];
    const pt = (vx, vy) => [vx / 2, up(vx, vy), vy / 2];
    for (const [cx, cy] of house.cells)
        for (let k = 0; k < 4; k++) {
            const hx = 2 * cx + (k & 1), hy = 2 * cy + (k >> 1);
            const a = pt(hx, hy), b = pt(hx + 1, hy), c = pt(hx + 1, hy + 1), d = pt(hx, hy + 1);
            // folded along the hip or the valley, where there is one
            if (Math.abs(a[1] - c[1]) >= Math.abs(b[1] - d[1])) tris.push([a, b, c, "roof"], [a, c, d, "roof"]);
            else tris.push([a, b, d, "roof"], [b, c, d, "roof"]);
            for (const [ox, oy, p, q] of [[0, -1, [hx, hy], [hx + 1, hy]], [1, 0, [hx + 1, hy], [hx + 1, hy + 1]],
                [0, 1, [hx + 1, hy + 1], [hx, hy + 1]], [-1, 0, [hx, hy + 1], [hx, hy]]]) {
                if (inside(hx + ox, hy + oy)) continue;
                const hp = up(...p), hq = up(...q);
                const low = [p[0] / 2, 0, p[1] / 2], lowq = [q[0] / 2, 0, q[1] / 2];
                const top = [low[0], hp, low[2]], topq = [lowq[0], hq, lowq[2]];
                if (hp > 0 || hq > 0) tris.push([low, lowq, topq, "gable"], [low, topq, top, "gable"]);
                if (skip((hx + ox) >> 1, (hy + oy) >> 1)) continue;
                // the eave, mitred where the house turns a corner
                const fall = hp > 0 || hq > 0 ? 0 : 2 * EAVE * step;
                const tx = (q[0] - p[0]), ty = (q[1] - p[1]);
                const ep = !inside(hx - tx, hy - ty) ? EAVE : 0, eq = !inside(hx + tx, hy + ty) ? EAVE : 0;
                const drop = (e) => (fall ? fall : e * 2 * step);
                const op = [low[0] + ox * EAVE - tx * ep, hp - drop(ep), low[2] + oy * EAVE - ty * ep];
                const oq = [lowq[0] + ox * EAVE + tx * eq, hq - drop(eq), lowq[2] + oy * EAVE + ty * eq];
                tris.push([top, topq, oq, "roof"], [top, oq, op, "roof"]);
                const fp = [op[0], op[1] - 0.12, op[2]], fq = [oq[0], oq[1] - 0.12, oq[2]];
                tris.push([op, oq, fq, "eave"], [op, fq, fp, "eave"]);
            }
        }
    // how far below the walls' top its lowest eave hangs, to the foot of its board
    const eave = tris.reduce((low, [a, b, c, kind]) => (kind === "eave" ? Math.min(low, a[1], b[1], c[1]) : low), 0);
    return { tris, eave: -eave, rise: far * step, heightAt: (x, y) => up(Math.round(x * 2), Math.round(y * 2)) };
}

// Write a roof on top of walls h metres high.
export function putRoof(out, roof, { h, color, wall, wallMat, seed = 0, cell }) {
    const dark = color.map((c) => c * 0.55);
    for (const [a, b, c, kind] of roof.tris) {
        const m = [a, b, c].map((p) => [p[0] * cell, p[1], p[2] * cell]);
        const e = [0, 1, 2].map((i) => m[1][i] - m[0][i]), f = [0, 1, 2].map((i) => m[2][i] - m[0][i]);
        let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
        const l = Math.hypot(...n);
        if (l < 1e-6) continue;
        n = n.map((v) => v / l);
        if (kind === "roof" && n[1] < 0) n = n.map((v) => -v);
        const base = out.vertices.length / 16;
        const flat = Math.hypot(n[0], n[2]);
        [a, b, c].forEach((p, i) => {
            let u, v;
            if (kind === "roof" && flat > 0.05) {
                // the courses run along the eave, whichever way it faces
                u = (m[i][0] * n[2] - m[i][2] * n[0]) / flat * 0.62;
                v = p[1] / flat * 0.72;
            } else {
                u = Math.abs(n[0]) > 0.5 ? m[i][2] : m[i][0];
                v = Math.abs(n[1]) > 0.7 ? m[i][2] : p[1] + h;
            }
            const col = kind === "gable" ? wall : kind === "eave" ? dark : color;
            const mat = kind === "gable" ? wallMat : kind === "eave" ? MAT_WOOD : MAT_ROOF;
            out.skin.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
            // the weather sits in the valleys and along the eaves
            const ao = kind === "roof" ? 0.86 + 0.14 * Math.min(1, Math.max(0, p[1]) / Math.max(0.1, roof.rise)) : 0.92;
            out.vertices.push(p[0], p[1] + h, p[2], ...n, u, v, ...col, ao, mat, 0, seed, 0);
        });
        out.indices.push(base, base + 1, base + 2);
    }
}
