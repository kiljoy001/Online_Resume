// Lightweight Main-Thread Bridge for Vaultfall's Off-Thread NPC LLM Worker
// + Persistent Story Chronicle (localStorage).
// All model downloads, P2P WebTorrent/WebRTC chunking, Cache API storage,
// and WebGPU/WASM inference run in /js/vault-npc-worker.js so the game
// page loads instantly and never stutters.
(() => {
    const STORAGE_KEY = "vaultfall.story.v1";
    const WORKER_URL = "/js/vault-npc-worker.js?v=2";

    let worker = null;
    let ready = false;
    let statusText = "NPC AI: idle";
    let statusListeners = [];
    let nextId = 1;
    const pending = new Map();

    function notifyStatus(msg) {
        statusText = msg;
        for (const fn of statusListeners) {
            try { fn(msg); } catch {}
        }
    }

    function loadStory() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    }

    function saveStory(entries) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-40)));
        } catch {}
    }

    function extractField(world, key) {
        if (!world) return "";
        const lines = String(world).split(/\r?\n/);
        const prefixEq = key.toLowerCase() + "=";
        const prefixCol = key.toLowerCase() + ":";
        for (const line of lines) {
            const t = line.trim();
            const tl = t.toLowerCase();
            if (tl.startsWith(prefixEq)) return t.slice(prefixEq.length).trim();
            if (tl.startsWith(prefixCol)) return t.slice(prefixCol.length).trim();
        }
        return "";
    }

    function ensureWorker() {
        if (worker) return worker;
        if (typeof Worker === "undefined") {
            notifyStatus("NPC AI: unsupported");
            return null;
        }
        try {
            worker = new Worker(WORKER_URL, { type: "module" });
            worker.onmessage = (ev) => {
                const msg = ev.data || {};
                if (msg.type === "status") {
                    ready = !!msg.ready;
                    if (msg.text) notifyStatus(msg.text);
                    return;
                }
                if (msg.type === "result") {
                    const resolver = pending.get(msg.id);
                    if (resolver) {
                        pending.delete(msg.id);
                        resolver(msg.reply || "");
                    }
                }
            };
            worker.onerror = (err) => {
                console.warn("vaultNpcLlm: worker error:", err);
                ready = false;
                notifyStatus("NPC AI: offline");
                for (const [, resolve] of pending) resolve("");
                pending.clear();
            };
            return worker;
        } catch (err) {
            console.warn("vaultNpcLlm: failed to start worker:", err);
            notifyStatus("NPC AI: offline");
            return null;
        }
    }

    function init() {
        const w = ensureWorker();
        if (w) {
            w.postMessage({ type: "init" });
        }
    }

    async function generate(world, persona, prompt) {
        if (!ready || !worker) {
            return "";
        }
        const story = loadStory();
        const npc = extractField(world, "npc") || "Townsfolk";
        const location = extractField(world, "floor") || "Threshold";
        const topic = extractField(world, "topic") || "the Vault";

        const id = nextId++;
        const reply = await new Promise((resolve) => {
            const timer = setTimeout(() => {
                if (pending.delete(id)) resolve("");
            }, 9000);
            pending.set(id, (text) => {
                clearTimeout(timer);
                resolve(text || "");
            });
            worker.postMessage({
                type: "generate",
                id,
                world,
                persona,
                prompt,
                story,
            });
        });

        if (!reply) {
            return "";
        }

        story.push({
            at: new Date().toISOString(),
            npc,
            location,
            topic,
            text: reply,
        });
        saveStory(story);
        return reply;
    }

    window.vaultNpcLlm = {
        init,
        isReady: () => ready,
        generate,
        getStory: loadStory,
        clearStory: () => { try { localStorage.removeItem(STORAGE_KEY); } catch {} },
        status: () => statusText,
        onStatus: (fn) => { statusListeners.push(fn); fn(statusText); },
    };
})();
