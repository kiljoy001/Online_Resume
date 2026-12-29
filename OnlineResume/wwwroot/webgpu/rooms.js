// The shops and the inn: a painted room seen straight on, its keeper behind
// the counter, in place of the 3D view.  The game names the room it is at
// ("shop-smith") and draws its windows over the picture.

export const ROOMS = ["smith", "goods", "relief", "camp", "inn"];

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

// The pictures, fetched once each, and the one shown as a texture the size
// the scene is drawn at.
export function createRooms({ open = fetchPicture } = {}) {
    const pictures = new Map();
    let texture = null, shown = "";
    const get = (room) => {
        if (!pictures.has(room)) {
            const entry = { image: null };
            pictures.set(room, entry);
            entry.ready = open(room).then((image) => { entry.image = image; },
                (err) => {
                    console.warn(`room ${room} not loaded:`, err);
                    pictures.delete(room);      // tried again at the next visit
                });
        }
        return pictures.get(room);
    };
    return {
        // Before the party gets to a door.
        preload() { return Promise.all(ROOMS.map((r) => get(r).ready)); },
        // The room's texture at w by h, or null until its picture is here.
        view(device, room, w, h) {
            const key = `${room}|${w}|${h}`;
            if (shown === key) return texture;
            const { image } = get(room);
            if (!image) return null;
            const c = new OffscreenCanvas(w, h);
            const g = c.getContext("2d");
            g.imageSmoothingQuality = "high";
            const { sx, sy, sw, sh } = cropFor(image.width, image.height, w, h);
            g.drawImage(image, sx, sy, sw, sh, 0, 0, w, h);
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
