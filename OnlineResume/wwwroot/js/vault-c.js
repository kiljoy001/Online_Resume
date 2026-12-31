/*
 * Vaultfall on the C Dis machine: no .NET, one small wasm file.
 * The page keeps the saves, shows the pixels and hands the scenes to the
 * same WebGPU view; the game is the same Limbo source as /vault, compiled
 * for 32 bits.  Saves are shared with /vault.
 */
import { createApp } from "../disvm/apphost.js?v=1";
import { newScene, applyScene, sceneRecord } from "./vault-scene.js?v=3";

const VERSION = "5";
const MIN_WIDTH = 1024, HEIGHT = 600;
const MODULES = ["rng", "vtab", "rules", "data", "battle", "explore", "material",
    "room", "view", "creature", "trail", "loot", "save", "input", "draw9", "icons",
    "keepers", "ui", "screen", "game", "flow", "dialog", "battleui", "rumor", "spice", "history", "pub", "lore", "folk", "event"];
const TABLES = ["abilities.tab", "affixes.tab", "callings.tab", "combos.tab", "dialog.tab",
    "effects.tab", "encounters.tab", "enemies.tab", "floors.tab", "items.tab", "materials.tab",
    "names.tab", "npcs.tab", "spice.tab", "events.tab", "nouns.tab", "rarities.tab", "rumors.tab", "town.tab", "portraits.bin"];
const SAVES = ["save.0", "save.1", "save.cur", "deeds"];
const SAVE_DIR = "/n/private/vaultfall/", PREFIX = "vaultfall/";
const KEYS = {
    ArrowUp: "up", w: "up", ArrowDown: "down", s: "down", ArrowLeft: "left", a: "left",
    ArrowRight: "right", d: "right", e: "interact", " ": "interact", Enter: "interact",
    b: "bag", i: "bag", p: "party", l: "log", r: "recall", Backspace: "back", Escape: "menu",
};

const canvas = document.getElementById("vault-c");
const hud = document.getElementById("vault-hud");
const statusLine = document.getElementById("vault-status");
const graphics = document.getElementById("vault-graphics");
const WIDTH = canvas.width;
const ctx = canvas.getContext("2d", { alpha: true, willReadFrequently: true });   // in the page's own memory, so a lost graphics device leaves it be
let app = null, shown = MIN_WIDTH, starting = false, files = null;

const say = (text) => window.vaultFrame.loading(text);

async function get(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(path + ": " + r.status);
    return new Uint8Array(await r.arrayBuffer());
}

/* Everything the game reads, fetched together and kept for a restart. */
async function fetchAll() {
    if (files) return files;
    const list = [
        ["wasm", "/disvm/disvm.wasm?v=" + VERSION],
        ["/dis/vaultfall.dis", "/dis/vault32/vaultfall.dis?v=" + VERSION],
        ...MODULES.map((m) => [`/dis/lib/vault/${m}.dis`, `/dis/vault32/lib/${m}.dis?v=${VERSION}`]),
        ...TABLES.map((t) => [`/data/${t}`, `/data/vaultfall/${t}`]),
    ];
    let done = 0;
    const got = await Promise.all(list.map(async ([name, path]) => {
        const data = await get(path);
        done++;
        say(done < list.length ? `Loading the game… ${done} of ${list.length}` : "Starting the game…");
        return [name, data];
    }));
    files = new Map(got);
    files.set("wasm", await WebAssembly.compile(files.get("wasm")));
    return files;
}

async function hasGpu() {
    try {
        return !!(navigator.gpu && await navigator.gpu.requestAdapter());
    } catch {
        return false;
    }
}

function kept(name) {
    try {
        return localStorage.getItem(PREFIX + name) ?? "";
    } catch {
        // Storage the browser refuses: play on, and let the first save say so.
        return "";
    }
}

async function start() {
    if (starting) return;
    starting = true;
    try {
        if (app) app.stop();
        app = null;
        hud.classList.remove("vault-stopped");
        say("Loading the game…");
        const [all, gpu] = await Promise.all([fetchAll(), hasGpu()]);
        const scene = newScene(), sent = { map: "", drop: "" };
        let first = true;
        ctx.clearRect(0, 0, WIDTH, HEIGHT);
        const next = await createApp(all.get("wasm"), {
            console: (s) => console.info(s.trimEnd()),
            draw: (px, w, h, x0, y0, x1, y1) => {
                ctx.putImageData(new ImageData(
                    new Uint8ClampedArray(px.buffer, px.byteOffset, px.length), w, h),
                    0, 0, x0, y0, x1 - x0, y1 - y0);
                if (first) {
                    first = false;
                    say(null);
                    window.dispatchEvent(new Event("draw9first"));
                }
            },
            scene: (text) => {
                if (applyScene(scene, text)) window.webgpuScene?.setScene(sceneRecord(scene, sent));
            },
            kept: (path, data) => {
                if (path.startsWith(SAVE_DIR))
                    localStorage.setItem(PREFIX + path.slice(SAVE_DIR.length), new TextDecoder().decode(data));
            },
            exit: (why) => {
                hud.classList.add("vault-stopped");
                statusLine.textContent = "Vaultfall · exited" + (why ? ": " + why : "");
            },
        });
        for (const [name, data] of all)
            if (name !== "wasm") next.file(name, data);
        for (const name of SAVES) next.file(SAVE_DIR + name, kept(name), true);
        const seed = 1 + Math.floor(Math.random() * 2147483646);
        next.begin(["/dis/vaultfall.dis", "-seed=" + seed, ...(gpu ? ["-3d"] : [])], WIDTH, HEIGHT);
        app = next;
        next.input(`screen ${shown} ${HEIGHT}`);
        canvas.focus({ preventScroll: true });
        if (gpu) {
            window.webgpuScene?.lock?.();
            graphics.hidden = false;
            graphics.textContent = "Graphics: " + (window.webgpuScene?.profile?.() ?? "");
        }
        statusLine.textContent = `Vaultfall · ${shown}×${HEIGHT} · ${gpu ? "WebGPU" : "CPU fallback"}`;
    } catch (error) {
        console.error(error);
        hud.classList.add("vault-stopped");
        statusLine.textContent = "fault: " + error.message;
        say("The game could not start. Check your connection, then press Restart.");
    } finally {
        starting = false;
    }
}

const send = (what, e) => {
    const [x, y] = window.draw9.point(canvas, Math.trunc(e.offsetX), Math.trunc(e.offsetY));
    app?.input(`${what} ${Math.max(0, x)} ${Math.max(0, y)}`);
};
canvas.addEventListener("pointerdown", (e) => {
    send("down", e);
    canvas.focus({ preventScroll: true });
});
for (const type of ["pointerup", "pointerleave", "pointercancel"])
    canvas.addEventListener(type, (e) => send("up", e));
canvas.addEventListener("keydown", (e) => {
    const key = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    e.preventDefault();
    if (key) app?.input("key " + key);
});
document.getElementById("vault-restart").addEventListener("click", start);
graphics.addEventListener("click", () => {
    graphics.textContent = "Graphics: " + window.webgpuScene.nextProfile();
});

shown = window.vaultFrame.watch(canvas, {
    // The room for the game changed shape: a phone was turned.
    invokeMethodAsync: async (_, w) => {
        shown = w;
        app?.input(`screen ${w} ${HEIGHT}`);
    },
}, HEIGHT, MIN_WIDTH, WIDTH);
start();
