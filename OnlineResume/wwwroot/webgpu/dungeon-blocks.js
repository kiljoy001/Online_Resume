// Standalone Daggerfall-style Modular 3D Dungeon Block Loader & Socket Stitcher
// Enhances Vaultfall's procedural floors by loading biome-specific VMSH v1 blocks
// (upper-stair, cistern, ash-vault) and matching N/S/E/W archway sockets with rotation.

export const SOCKET_N = 1;
export const SOCKET_E = 2;
export const SOCKET_S = 4;
export const SOCKET_W = 8;

export const BIOME_PATHS = Object.freeze({
    "upper-stair": "/webgpu/models/blocks",
    "cistern": "/webgpu/models/blocks/cistern",
    "ash-vault": "/webgpu/models/blocks/ash-vault",
});

/** Converts a socket string like "NSW" into a 4-bit N/E/S/W mask. */
export function socketsToMask(str) {
    let mask = 0;
    const s = (str || "").toUpperCase();
    if (s.includes("N")) mask |= SOCKET_N;
    if (s.includes("E")) mask |= SOCKET_E;
    if (s.includes("S")) mask |= SOCKET_S;
    if (s.includes("W")) mask |= SOCKET_W;
    return mask;
}

/** Rotates a 4-bit N/E/S/W socket mask clockwise by quarterTurns (0..3). */
export function rotateMask(mask, quarterTurns) {
    const turns = ((quarterTurns % 4) + 4) % 4;
    let m = mask & 0x0f;
    for (let i = 0; i < turns; i++) {
        let next = 0;
        if (m & SOCKET_N) next |= SOCKET_E;
        if (m & SOCKET_E) next |= SOCKET_S;
        if (m & SOCKET_S) next |= SOCKET_W;
        if (m & SOCKET_W) next |= SOCKET_N;
        m = next;
    }
    return m;
}

/** Parses a `blocks.tab` manifest into structured block descriptors. */
export function parseBlocksTab(text) {
    const blocks = [];
    for (const rawLine of (text || "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const cols = line.split("\t");
        if (cols.length < 5) continue;
        const slug = cols[0].trim();
        const sockets = cols[1].trim();
        const height = Number.parseFloat(cols[2]) || 4.2;
        const ceiling = Number.parseFloat(cols[3]) || 4.48;
        const tris = Number.parseInt(cols[4], 10) || 0;
        const markers = parseMarkers(cols[5] || "");
        blocks.push({
            slug,
            sockets,
            socketMask: socketsToMask(sockets),
            height,
            ceiling,
            tris,
            markers,
        });
    }
    return blocks;
}

function parseMarkers(raw) {
    const out = [];
    for (const item of raw.split(";")) {
        const trimmed = item.trim();
        if (!trimmed) continue;
        const sep = trimmed.indexOf(":");
        if (sep < 0) continue;
        const type = trimmed.slice(0, sep).trim();
        const coords = trimmed.slice(sep + 1).split(",").map(Number);
        if (coords.length === 3 && coords.every(Number.isFinite)) {
            out.push({ type, x: coords[0], y: coords[1], z: coords[2] });
        }
    }
    return out;
}

/**
 * Deterministically picks a `(block, rotation)` whose rotated N/S/E/W socket
 * mask matches `requiredMask`. Prefers exact socket matches, then falls back
 * to minimal superset matches so a dungeon grid never fails to stitch.
 */
export function matchBlock(blocks, requiredMask, seed = 0) {
    const target = requiredMask & 0x0f;
    if (!blocks || blocks.length === 0 || target === 0) return null;

    const exact = [];
    const superset = [];
    for (const block of blocks) {
        for (let rot = 0; rot < 4; rot++) {
            const rotated = rotateMask(block.socketMask, rot);
            if (rotated === target) {
                exact.push({ block, rotation: rot, yaw: rot * (Math.PI * 0.5) });
            } else if ((rotated & target) === target) {
                superset.push({ block, rotation: rot, yaw: rot * (Math.PI * 0.5), extra: popcount(rotated ^ target) });
            }
        }
    }

    const hash = Math.abs((seed * 2654435761) | 0);
    if (exact.length > 0) {
        return exact[hash % exact.length];
    }
    if (superset.length > 0) {
        superset.sort((a, b) => a.extra - b.extra);
        const minExtra = superset[0].extra;
        const best = superset.filter((c) => c.extra === minExtra);
        return best[hash % best.length];
    }
    return null;
}

function popcount(n) {
    let c = 0;
    let x = n & 0x0f;
    while (x) {
        c += x & 1;
        x >>= 1;
    }
    return c;
}

/** Validates and slices a VMSH v1 binary buffer (16 floats/vert, uint32 indices). */
export function parseVmsh(buffer) {
    if (!buffer || buffer.byteLength < 16) {
        throw new Error("VMSH buffer too small");
    }
    const dv = new DataView(buffer);
    const magic = dv.getUint32(0, true);
    if (magic !== 0x48534d56) { // "VMSH"
        throw new Error(`Invalid VMSH magic: 0x${magic.toString(16)}`);
    }
    const version = dv.getUint32(4, true);
    if (version !== 1) {
        throw new Error(`Unsupported VMSH version: ${version}`);
    }
    const vcount = dv.getUint32(8, true);
    const icount = dv.getUint32(12, true);
    const vBytes = vcount * 16 * 4;
    const iBytes = icount * 4;
    if (16 + vBytes + iBytes !== buffer.byteLength) {
        throw new Error(`VMSH size mismatch: expected ${16 + vBytes + iBytes}, got ${buffer.byteLength}`);
    }
    return {
        version,
        vcount,
        icount,
        verts: new Float32Array(buffer, 16, vcount * 16),
        indices: new Uint32Array(buffer, 16 + vBytes, icount),
    };
}

/** Maps a Vaultfall scene `grid.kind` to a modular block biome name, or null for outdoor scenes. */
export function biomeFromKind(kind) {
    if (typeof kind !== "string") return null;
    if (kind === "cistern" || kind.startsWith("battle-cistern")) return "cistern";
    if (kind === "vault" || kind.startsWith("battle-vault")) return "ash-vault";
    if (kind === "abyss" || kind.startsWith("battle-abyss")) return "ash-vault";
    if (kind === "dungeon" || kind.startsWith("battle-dungeon") || kind === "battle") return "upper-stair";
    return null;
}

/** Computes the 4-bit N/E/S/W open-neighbor socket mask for dungeon cell (x, y). */
export function computeCellMask(isOpen, x, y) {
    let mask = 0;
    if (isOpen(x, y - 1)) mask |= SOCKET_N;
    if (isOpen(x + 1, y)) mask |= SOCKET_E;
    if (isOpen(x, y + 1)) mask |= SOCKET_S;
    if (isOpen(x - 1, y)) mask |= SOCKET_W;
    return mask;
}

/**
 * Plans deterministic `(block, rotation, yaw)` placements for all open cells
 * in a dungeon grid. Returns a Map keyed by `"x,y"`.
 */
export function planDungeonBlocks(rows, isOpen, blocks, biomeSeed = 101) {
    const placements = new Map();
    if (!rows || !rows.length || !blocks || !blocks.length) return placements;
    const gh = rows.length;
    const gw = Math.max(...rows.map((r) => r.length));
    for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
            if (!isOpen(x, y)) continue;
            const mask = computeCellMask(isOpen, x, y);
            const seed = ((x * 73856093) ^ (y * 19349663) ^ (biomeSeed * 83492791)) >>> 0;
            const hit = matchBlock(blocks, mask || SOCKET_S, seed);
            if (hit) {
                placements.set(`${x},${y}`, {
                    x,
                    y,
                    mask,
                    block: hit.block,
                    rotation: hit.rotation,
                    yaw: hit.yaw,
                });
            }
        }
    }
    return placements;
}

/** Picks a grand vaulted hero block (rotunda / nave / boss / 4-way) for a biome battle arena. */
export function pickBattleBlock(blocks) {
    if (!blocks || blocks.length === 0) return null;
    const preferred = blocks.find((b) => /rotunda|nave|boss/.test(b.slug) && b.height >= 6.0);
    if (preferred) return preferred;
    const fourWay = blocks.find((b) => b.socketMask === 0x0f);
    return fourWay || blocks[0];
}

/**
 * Appends a parsed VMSH v1 block mesh into interleaved `vertices` (16 floats/vert)
 * and `indices` arrays with translation `(cx, cy, cz)`, clockwise Y-rotation `yaw`,
 * and optional non-uniform scaling `(scaleX, scaleY, scaleZ)`.
 *
 * When `upgradeWater` is true (Cistern biome), flat upward-facing flagstone quads
 * submerged below `y < -0.15` are upgraded to `MAT_WATER` (17) so they receive
 * animated ripples, Fresnel reflection, and caustics.
 */
export function appendBlockToMesh(mesh, vertices, indices, opts = {}) {
    if (!mesh || !mesh.verts || !mesh.indices) return 0;
    const {
        cx = 0,
        cy = 0,
        cz = 0,
        yaw = 0,
        scaleX = 1,
        scaleY = 1,
        scaleZ = 1,
        upgradeWater = false,
        waterMatId = 17,
    } = opts;

    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const invSX = 1 / (scaleX || 1);
    const invSY = 1 / (scaleY || 1);
    const invSZ = 1 / (scaleZ || 1);
    const base = vertices.length / 16;
    const mv = mesh.verts;
    const mi = mesh.indices;

    for (let k = 0; k < mv.length; k += 16) {
        const lx = mv[k + 0];
        const ly = mv[k + 1];
        const lz = mv[k + 2];
        // Clockwise Y-up rotation: N(0,-1) -> E(+1,0) -> S(0,+1) -> W(-1,0)
        const rx = (lx * c - lz * s) * scaleX + cx;
        const ry = ly * scaleY + cy;
        const rz = (lx * s + lz * c) * scaleZ + cz;

        const onx = mv[k + 3];
        const ony = mv[k + 4];
        const onz = mv[k + 5];
        const rnx = (onx * c - onz * s) * invSX;
        const rny = ony * invSY;
        const rnz = (onx * s + onz * c) * invSZ;
        const nLen = Math.hypot(rnx, rny, rnz) || 1;

        let matId = mv[k + 12];
        if (upgradeWater && Math.round(matId) === 1 && ly < -0.15 && ony > 0.92) {
            matId = waterMatId;
        }

        vertices.push(
            rx, ry, rz,
            rnx / nLen, rny / nLen, rnz / nLen,
            mv[k + 6], mv[k + 7],
            mv[k + 8], mv[k + 9], mv[k + 10], mv[k + 11],
            matId, mv[k + 13], mv[k + 14], mv[k + 15]
        );
        if (opts.skin) opts.skin.push(0, 0, 0, 0, 0, 0, 0, 0);
    }

    for (let k = 0; k < mi.length; k++) {
        indices.push(base + mi[k]);
    }
    return mesh.vcount;
}

/** Transforms block `torch` and `light` markers from `blocks.tab` into world-space lights. */
export function appendBlockLights(block, torches, lanterns, opts = {}) {
    if (!block || !block.markers || block.markers.length === 0) return;
    const { cx = 0, cy = 0, cz = 0, yaw = 0, scaleX = 1, scaleY = 1, scaleZ = 1, maxPerBlock = 2 } = opts;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let added = 0;
    for (const m of block.markers) {
        if (added >= maxPerBlock) break;
        if (m.type !== "torch" && m.type !== "light") continue;
        const wx = (m.x * c - m.z * s) * scaleX + cx;
        const wy = m.y * scaleY + cy;
        const wz = (m.x * s + m.z * c) * scaleZ + cz;
        if (m.type === "torch" && torches) {
            torches.push([wx, wy, wz]);
            added++;
        } else if (m.type === "light" && lanterns) {
            lanterns.push([wx, wy, wz]);
            added++;
        }
    }
}

/**
 * Async CPU-side cache for modular biome dungeon blocks (parsed VMSH v1).
 * Downloads `blocks.tab` and lazily fetches only the `.bin` meshes needed for
 * the active floor, invoking `onReady(biome)` once a batch completes so the
 * WebGPU scene can seamlessly upgrade from procedural fallback to sculpted blocks.
 */
export class DungeonBlockCache {
    constructor(onReady = null, fetchFn = globalThis.fetch) {
        this.onReady = onReady;
        this.fetchFn = fetchFn;
        this.manifests = new Map();
        this.meshes = new Map();
        this.pending = new Set();
    }

    getManifest(biome) {
        return this.manifests.get(biome) || null;
    }

    getMesh(biome, slug) {
        return this.meshes.get(`${biome}/${slug}`) || null;
    }

    requestBiome(biome, slugs = null) {
        if (!biome || !BIOME_PATHS[biome]) return;
        const base = BIOME_PATHS[biome];
        const manifestKey = `manifest:${biome}`;
        if (!this.manifests.has(biome)) {
            if (this.pending.has(manifestKey)) return;
            this.pending.add(manifestKey);
            this.fetchFn(`${base}/blocks.tab`)
                .then((r) => (r.ok ? r.text() : ""))
                .then((txt) => {
                    const blocks = parseBlocksTab(txt);
                    this.manifests.set(biome, blocks);
                    this.pending.delete(manifestKey);
                    if (blocks.length > 0 && this.onReady) this.onReady(biome);
                })
                .catch(() => {
                    this.pending.delete(manifestKey);
                });
            return;
        }
        if (!slugs || slugs.length === 0) return;
        const missing = [];
        for (const slug of slugs) {
            const key = `${biome}/${slug}`;
            if (!this.meshes.has(key) && !this.pending.has(key)) {
                this.pending.add(key);
                missing.push({ slug, key });
            }
        }
        if (missing.length === 0) return;
        Promise.all(
            missing.map(({ slug, key }) =>
                this.fetchFn(`${base}/${slug}.bin`)
                    .then((r) => (r.ok ? r.arrayBuffer() : null))
                    .then((ab) => {
                        if (ab) this.meshes.set(key, parseVmsh(ab));
                    })
                    .catch(() => {})
                    .finally(() => {
                        this.pending.delete(key);
                    })
            )
        ).then(() => {
            if (this.onReady) this.onReady(biome);
        });
    }
}

/** Async WebGPU GPU-buffer cache for standalone instanced block rendering. */
export class DungeonBlockLibrary {
    constructor(device, fetchFn = globalThis.fetch) {
        this.device = device;
        this.fetchFn = fetchFn;
        this.biomes = new Map();
        this.meshes = new Map();
    }

    async loadBiome(biome) {
        if (this.biomes.has(biome)) return this.biomes.get(biome);
        const base = BIOME_PATHS[biome] || BIOME_PATHS["upper-stair"];
        const resp = await this.fetchFn(`${base}/blocks.tab`);
        if (!resp.ok) return [];
        const blocks = parseBlocksTab(await resp.text());
        this.biomes.set(biome, blocks);
        return blocks;
    }

    async loadMesh(biome, slug) {
        const key = `${biome}/${slug}`;
        if (this.meshes.has(key)) return this.meshes.get(key);
        const base = BIOME_PATHS[biome] || BIOME_PATHS["upper-stair"];
        const resp = await this.fetchFn(`${base}/${slug}.bin`);
        if (!resp.ok) return null;
        const parsed = parseVmsh(await resp.arrayBuffer());
        const vBuf = this.device.createBuffer({
            size: parsed.verts.byteLength,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        const iBuf = this.device.createBuffer({
            size: parsed.indices.byteLength,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });
        this.device.queue.writeBuffer(vBuf, 0, parsed.verts);
        this.device.queue.writeBuffer(iBuf, 0, parsed.indices);
        const entry = { vBuf, iBuf, vcount: parsed.vcount, icount: parsed.icount };
        this.meshes.set(key, entry);
        return entry;
    }
}
