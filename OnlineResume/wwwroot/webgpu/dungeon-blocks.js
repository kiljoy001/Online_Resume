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

/** Async WebGPU cache for modular biome dungeon blocks. */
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
