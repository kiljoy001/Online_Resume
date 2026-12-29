// The shops and the inn: a painted room seen straight on, its keeper behind
// the counter, in place of the 3D view.  The game names the room it is at
// ("shop-smith") and draws its windows over the picture.

export const ROOMS = ["smith", "goods", "relief", "camp", "inn",
    // the public house: its bar, and each of its regulars at a table
    "pub", "pub-hunter", "pub-delver", "pub-gambler", "pub-singer", "pub-clerk"];

// The room a scene's kind asks for, or "" when it is of somewhere else.
export function roomOf(kind) {
    const base = String(kind || "").split(":")[0];
    if (!base.startsWith("shop-")) return "";
    const room = base.slice(5);
    return ROOMS.includes(room) ? room : "goods";
}

// The part of a picture iw by ih that fills w by h, nothing stretched.  What
// is cut is cut from the foot, which the game's windows cover, and from the
// left: the keeper stands to the right.
export const KEEPER_X = 0.72;
export function cropFor(iw, ih, w, h) {
    const k = Math.min(iw / w, ih / h);
    const sw = Math.min(iw, w * k), sh = Math.min(ih, h * k);
    return { sx: Math.max(0, Math.min(iw - sw, iw * KEEPER_X - sw * KEEPER_X)), sy: 0, sw, sh };
}

// How far the light in a room is from its usual at a time, about -1 to 1,
// changing some seven times a second as a drawn flame does.
export function flicker(time) {
    const t = Math.floor(time * 7);
    const h = Math.sin(t * 127.1) * 43758.5453;
    return (h - Math.floor(h)) * 1.4 - 0.7 + 0.3 * Math.sin(time * 1.7);
}

// Going from one picture to the next, the new one is drawn over the old from
// left to right, a column at a time, as the old machines did it.
export const SWEEP_SECONDS = 0.45;
export const SWEEP_COLUMNS = 24;
// How much of the width the new picture has at a time after the change, 0 to 1.
export function sweepAt(seconds) {
    if (!(seconds > 0)) return 0;
    return Math.min(1, Math.ceil(seconds / SWEEP_SECONDS * SWEEP_COLUMNS) / SWEEP_COLUMNS);
}

const RETRY_MS = 5000;

// The pictures, fetched once each, and the one shown as a texture the size
// the scene is drawn at.
export function createRooms({ open = fetchPicture, retryMs = RETRY_MS } = {}) {
    const pictures = new Map();
    let texture = null, shown = "";
    let now = "", before = "", since = 0;       // the room, the one it is sweeping from, and when
    const get = (room) => {
        if (!pictures.has(room)) {
            const entry = { image: null };
            pictures.set(room, entry);
            entry.ready = open(room).then((image) => { entry.image = image; },
                (err) => {
                    console.warn(`room ${room} not loaded:`, err);
                    setTimeout(() => pictures.delete(room), retryMs).unref?.();      // then asked for again
                });
        }
        return pictures.get(room);
    };
    return {
        // The device is lost, and the texture with it.
        lost() { texture = null; shown = ""; },
        // Before the party gets to a door.
        preload() { return Promise.all(ROOMS.map((r) => get(r).ready)); },
        // Out of doors again: the next room is come into, not swept to.
        leave() { now = before = ""; },
        // The room's texture at w by h, or null until its picture is here.
        // time is the scene's, in seconds.
        view(device, room, w, h, time = 0) {
            const { image } = get(room);
            // the last picture stays up until the next has come
            if (!image) { if (!now || !get(now).image) return null; room = now; }
            if (room !== now) { before = now; now = room; since = time; }
            const part = before ? sweepAt(time - since) : 1;
            if (part >= 1) before = "";
            const key = `${room}|${w}|${h}|${before}|${part}`;
            if (shown === key) return texture;
            const c = new OffscreenCanvas(w, h);
            const g = c.getContext("2d");
            g.imageSmoothingQuality = "high";
            const draw = (name) => {
                const im = get(name).image;
                if (!im) return;
                const { sx, sy, sw, sh } = cropFor(im.width, im.height, w, h);
                g.drawImage(im, sx, sy, sw, sh, 0, 0, w, h);
            };
            if (before) {
                draw(before);
                const edge = Math.round(w * part);
                g.save();
                g.beginPath();
                g.rect(0, 0, edge, h);
                g.clip();
                draw(room);
                g.restore();
                g.fillStyle = "#050406";
                g.fillRect(edge, 0, Math.max(2, Math.round(w / SWEEP_COLUMNS / 3)), h);
            } else draw(room);
            if (texture) texture.destroy();
            texture = device.createTexture({ size: [w, h], format: "rgba8unorm",
                usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
            device.queue.copyExternalImageToTexture({ source: c }, { texture }, [w, h]);
            shown = key;
            return texture;
        },
    };
}

async function fetchPicture(room) {
    const resp = await fetch(new URL(`./rooms/${room}.webp?v=1`, import.meta.url));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return createImageBitmap(await resp.blob());
}
