// The scene mesh's vertex layout, material ids, and the writer every scene
// builder draws with: quads, boxes, cylinders, leaf cards and ez-tree trees
// appended to one vertex, skin and index list.

import { vec3Normalize } from "./gpu-math.js?v=1";
import { generateEzTree, ezFar, EZ_DETAIL, EZ_BUDGET } from "./ez-tree.js?v=1";

export const MAT_STONE = 0;
export const MAT_FLAGSTONE = 1;
export const MAT_PLASTER = 2;
export const MAT_WOOD = 3;
export const MAT_COBBLE = 4;
export const MAT_ROOF = 5;
export const MAT_IRON = 6;
export const MAT_WINDOW = 7;
export const MAT_SIGN = 8;
export const MAT_DIRT = 9;
export const MAT_BARK = 10;
export const MAT_FOLIAGE = 11;
export const MAT_FLAME = 12;
export const MAT_PORTAL = 13;
export const MAT_TRIM = 14;
export const MAT_ORGANIC = 15;
export const MAT_LEAF_CARD = 16;
export const MAT_WATER = 17;
// Banded clouds of an open sky, lit by themselves (the trail's fights).
export const MAT_CLOUD = 18;
// The buried works' machined alloy: plates in raised frames, vents, tread.
export const MAT_PANEL = 19;
// Hung cloth: the whole of its seed is the emblem on it (shaders.js emblem), 0 for none.
export const MAT_CLOTH = 20;

// A surface that scrolls: its pattern slides along x at `speed` metres a
// second, carried in the vertex's spare slot (mat.w) as -(SCROLL_BASE +
// speed), below the zero that every other surface keeps there.
export const SCROLL_BASE = 1000;
export function scrollSlot(speed) { return -(SCROLL_BASE + speed); }
// Metres per grid cell: the map mesh is built in cells, then its X and Z are scaled by this.
export const GRID_CELL = 2.8;
// Mixed into every tree's seed: drawn at random once a page load, so each tree
// grows from a random seed, yet a map rebuilt in the same visit keeps its trees.
const TREE_SALT = crypto.getRandomValues(new Uint32Array(1))[0];

export const VERTEX_FLOATS = 16; // pos3, normal3, uv2, color4 (rgb+ao), mat4 (matId, emissive, seed, 0)

// treeSalt is mixed into every tree's seed (TREE_SALT unless a test fixes it).
export function createMeshWriter({ treeSalt = TREE_SALT } = {}) {
    const vertices = [];
    const skin = [];
    const indices = [];
    // Set by the map code: whether cell (x, y) is open ground. Without it every
    // tree is grown in full.
    let ezTreeOpen = null;
    // A moving part being drawn: its vertices carry [slot + 1, bone] in the
    // skin indices (weights 0), and the vertex shader moves them by that
    // bone of that animation slot. Null for scenery that never moves.
    let rig = null;
    // The scroll speed of the surfaces being drawn, or null (see scrollSlot).
    let scroll = null;

    function pushVert(p, n, u, v, col, ao, matId, emissive, seed) {
        if (rig) skin.push(rig[0] + 1, rig[1], 0, 0, 0, 0, 0, 0, 0, 0);
        else skin.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
        vertices.push(
            p[0], p[1], p[2],
            n[0], n[1], n[2],
            u, v,
            col[0], col[1], col[2], ao,
            matId, emissive, seed, scroll === null ? 0 : scrollSlot(scroll)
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

    // Three crossed cards, each wearing ez-tree's ash sprig as a frond. The map
    // is in cells until its X and Z are scaled by GRID_CELL, so the cards' spread
    // is given in cells to keep the frond its own shape.
    function addFernCluster(cx, cz, scale, color, seed = 0) {
        for (let i = 0; i < 3; i++) {
            const a = (i / 3) * Math.PI + seed * 3.1;
            const dx = Math.cos(a) * scale / GRID_CELL, dz = Math.sin(a) * scale / GRID_CELL;
            const h = scale * 1.25;
            addQuad([cx - dx, 0.0, cz - dz], [cx + dx, 0.0, cz + dz],
                [cx + dx * 1.15, h, cz + dz * 1.15], [cx - dx * 1.15, h, cz - dz * 1.15],
                [-dz, 0.45, dx], 1.0, color, MAT_LEAF_CARD, 3 + 1, 0.88, seed + i * 0.23, true);
        }
    }

    function ezDetail(preset, tx, tz) {
        if (!ezTreeOpen) return preset;
        const cx = Math.floor(tx), cz = Math.floor(tz);
        let near = 3;
        for (let dz = -2; dz <= 2; dz++)
            for (let dx = -2; dx <= 2; dx++)
                if (ezTreeOpen(cx + dx, cz + dz))
                    near = Math.min(near, Math.max(Math.abs(dx), Math.abs(dz)));
        // Past a share of the scene's vertex budget, every later tree steps down.
        const used = vertices.length / VERTEX_FLOATS;
        const spent = EZ_BUDGET.findIndex((limit) => used < limit);
        const tier = Math.max(near - 1, spent < 0 ? EZ_BUDGET.length : spent);
        const share = EZ_DETAIL[Math.min(tier, EZ_DETAIL.length - 1)];
        return share === 1 ? preset : ezFar(preset, share);
    }

    // Grow an ez-tree at (tx, tz), scaled so its full height is
    // targetHeight, and emit it into the world vertex buffer:
    // MAT_BARK branches, MAT_LEAF_CARD leaves.
    function addEzTree(tx, tz, preset, targetHeight, barkCol, leafCol,
                       seedInt, seedFloat) {
        let h = ((Math.round(tx * 100) * 374761393) ^ (Math.round(tz * 100) * 668265263) ^ (seedInt | 0) ^ treeSalt) >>> 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
        const treeSeed = ((h ^ (h >>> 16)) >>> 0) % 1000000 + 1;
        const yaw = ((treeSeed % 3600) / 3600) * Math.PI * 2;
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        preset = ezDetail(preset, tx, tz);
        const gen = generateEzTree({ ...preset, seed: treeSeed });
        let top = 0, bottom = 0;
        for (const geo of [gen.branches, gen.leaves])
            for (let i = 1; i < geo.verts.length; i += 3) {
                top = Math.max(top, geo.verts[i]);
                bottom = Math.min(bottom, geo.verts[i]);
            }
        // A bush's low branches and leaves droop below its root: lift it until a
        // fifth of the droop stays underground, and fit its whole span to the height.
        const lift = -bottom * 0.8;
        const s = targetHeight / Math.max(top + lift, 0.001);
        // The tree is grown in metres, but the map mesh is in cells until its X and Z
        // are scaled by GRID_CELL, so its X and Z are given in cells here to stay round.
        const sxz = s / GRID_CELL;
        const emit = (geo, col, ao, matId, emissive = 0, us = 1, vs = 1) => {
            const base = vertices.length / VERTEX_FLOATS;
            for (let i = 0; i < geo.verts.length; i += 3) {
                const lx = geo.verts[i] * sxz, ly = (geo.verts[i + 1] + lift) * s, lz = geo.verts[i + 2] * sxz;
                const nx = geo.normals[i], ny = geo.normals[i + 1], nz = geo.normals[i + 2];
                pushVert(
                    [tx + lx * cy - lz * sy, ly, tz + lx * sy + lz * cy],
                    [nx * cy - nz * sy, ny, nx * sy + nz * cy],
                    geo.uvs[(i / 3) * 2] * us, geo.uvs[(i / 3) * 2 + 1] * vs,
                    col, ao, matId, emissive, seedFloat);
            }
            for (let i = 0; i < geo.indices.length; i++)
                indices.push(base + geo.indices[i]);
        };
        const bark = preset.bark;
        emit(gen.branches, barkCol, 0.9, MAT_BARK, bark.layer + 1,
            bark.textureScale.x, bark.textureScale.y);
        emit(gen.leaves, leafCol, 1.0, MAT_LEAF_CARD, preset.leaves.layer + 1);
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

    return {
        vertices, skin, indices,
        pushVert, addQuad, addBox, addCylinder,
        addFernCluster, addEzTree, addBoulder, addCanopy,
        setTreeOpen(isOpen) { ezTreeOpen = isOpen; },
        // Draw what follows as bone `bone` of animation slot `slot`; rig()
        // with no slot goes back to scenery.
        rig(slot, bone = 0) { rig = slot === undefined ? null : [slot, bone]; },
        // Draw what follows as a surface whose pattern slides along x at
        // `speed` metres a second; scroll() with no speed stops.
        scrolling(speed) { scroll = speed === undefined ? null : speed; },
        // The finished mesh, with the lights the builder placed.
        finish(torches, lanterns, extra = {}) {
            return {
                vertices: new Float32Array(vertices),
                skin: new Float32Array(skin),
                indices: new Uint32Array(indices),
                torches,
                lanterns,
                ...extra,
            };
        },
    };
}
