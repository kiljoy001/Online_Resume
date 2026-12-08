// Dedicated Web Worker for Vaultfall's 100% client-side NPC LLM.
// Keeps model download, P2P (WebTorrent/WebRTC + HTTP WebSeed), SHA-256
// verification, Cache API persistence, and WebGPU/WASM inference completely
// off the main UI/game thread.

const CACHE_NAME = "vaultfall-llm-v1";
const DEFAULT_MANIFEST = {
    source: "default",
    height: 0,
    modelId: "HuggingFaceTB/SmolLM2-135M-Instruct",
    dtypeWebGpu: "q4f16",
    dtypeWasm: "q4",
    transformersUrl: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1",
    webTorrentUrl: "https://esm.sh/webtorrent@2.5.10/dist/webtorrent.min.js",
    magnetUri: "",
    trackers: [
        "wss://tracker.openwebtorrent.com",
        "wss://tracker.webtorrent.dev",
        "wss://tracker.btorrent.xyz",
    ],
    webSeeds: [],
    sha256: {},
};

let generator = null;
let loadingPromise = null;
let torrentClient = null;
let activeTorrent = null;
let manifest = DEFAULT_MANIFEST;
let peerCount = 0;

function postStatus(text, ready = !!generator) {
    self.postMessage({
        type: "status",
        text,
        ready,
        peers: peerCount,
        source: manifest.source || "default",
        height: manifest.height || 0,
    });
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

function cleanReply(raw, npcName) {
    if (!raw) return "";
    let s = String(raw)
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/[\r\n]+/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();
    // Strip leading quotes or echoed "NPC Name:" / "(x, y)" prefixes
    if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
        s = s.slice(1, -1).trim();
    }
    s = s.replace(/^\(\s*\d+\s*,\s*\d+\s*\)\s*[,:-]?\s*/i, "");
    if (npcName) {
        const esc = npcName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        s = s.replace(new RegExp(`^${esc}\\s*:\\s*`, "i"), "");
    }
    s = s.replace(/^["']+|["']+$/g, "").trim();

    // Trim cleanly to the last complete sentence so replies never cut off mid-clause
    if (s.length > 210) {
        s = s.slice(0, 210);
    }
    const lastEnd = Math.max(s.lastIndexOf("."), s.lastIndexOf("!"), s.lastIndexOf("?"));
    if (lastEnd >= 18) {
        s = s.slice(0, lastEnd + 1).trim();
    } else if (s.length > 0 && !/[.!?]$/.test(s)) {
        // Incomplete fragment without a single finished sentence -> reject
        return "";
    }

    // Reject obvious meta/telemetry leakage from tiny models
    if (s.length < 16 || /\b(the engine|as an ai|coordinates|world state)\b/i.test(s) || /\(\d+,\s*\d+\)/.test(s)) {
        return "";
    }
    return s;
}

function buildMessages(world, persona, prompt, story) {
    const npc = extractField(world, "npc") || "a townsfolk";
    const location = extractField(world, "floor") || "Threshold";
    const topic = extractField(world, "topic") || "the Vault";
    const isFalse = /rumor is FALSE/i.test(world || "");
    const recent = Array.isArray(story) ? story.slice(-3) : [];

    let sys = `You are ${npc} in the dark-fantasy town of ${location}.`;
    if (persona && persona.trim()) {
        sys += ` ${persona.trim()}`;
    }
    sys += " Speak directly to the adventurers in first person using 1 or 2 short, complete atmospheric sentences.";
    sys += " Never repeat coordinates, numbers, or meta notes.";
    sys += ' Example: "The iron gate groaned before dawn, and cold ash drifted up from the upper stair. Keep your steel close if you descend."';

    let user = `Location: ${location}. Topic: ${topic}. `;
    user += isFalse
        ? `Share an unconfirmed tavern whisper you heard about ${topic}.`
        : `Share a firsthand warning about ${topic} that you know is true.`;
    if (recent.length > 0) {
        user += "\nEarlier rumors in town:";
        for (const e of recent) {
            user += `\n- ${e.npc} said: ${e.text}`;
        }
        user += "\nConnect your reply to what was said earlier if it fits.";
    }
    return [
        { role: "system", content: sys },
        { role: "user", content: user },
    ];
}

async function fetchManifest() {
    try {
        const resp = await fetch("/api/vault/llm-manifest", { cache: "no-store" });
        if (resp.ok) {
            const data = await resp.json();
            if (data && typeof data === "object") {
                return { ...DEFAULT_MANIFEST, ...data };
            }
        }
    } catch {
        // Use built-in defaults if manifest endpoint is unreachable.
    }
    return DEFAULT_MANIFEST;
}

async function verifySha256(buf, expectedHex) {
    if (!expectedHex || typeof crypto === "undefined" || !crypto.subtle) return true;
    const digest = await crypto.subtle.digest("SHA-256", buf);
    const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    return hex.toLowerCase() === String(expectedHex).toLowerCase();
}

function filenameFromKey(key) {
    try {
        const u = new URL(key, self.location.origin);
        const parts = u.pathname.split("/").filter(Boolean);
        return parts.slice(-2).join("/");
    } catch {
        return String(key);
    }
}

async function initWebTorrentSwarm(m) {
    if (!m.magnetUri) return null;
    try {
        postStatus(`NPC AI: joining P2P swarm (${m.source})…`, false);
        const mod = await import(m.webTorrentUrl);
        const WebTorrent = mod.default || mod.WebTorrent || self.WebTorrent;
        if (!WebTorrent) return null;

        torrentClient = new WebTorrent();
        const opts = {
            announce: Array.isArray(m.trackers) ? m.trackers : [],
            urlList: Array.isArray(m.webSeeds) ? m.webSeeds : [],
        };

        return await new Promise((resolve) => {
            const timeout = setTimeout(() => resolve(null), 6000);
            try {
                const torrent = torrentClient.add(m.magnetUri, opts, (t) => {
                    clearTimeout(timeout);
                    activeTorrent = t;
                    peerCount = t.numPeers || 0;
                    t.on("wire", () => {
                        peerCount = t.numPeers || 0;
                    });
                    resolve(t);
                });
                torrent.on("error", () => {
                    clearTimeout(timeout);
                    resolve(null);
                });
            } catch {
                clearTimeout(timeout);
                resolve(null);
            }
        });
    } catch {
        return null;
    }
}

function findTorrentFile(torrent, reqKey) {
    if (!torrent || !Array.isArray(torrent.files)) return null;
    const keyStr = String(reqKey);
    const suffix = filenameFromKey(keyStr);
    const base = suffix.split("/").pop();
    return torrent.files.find((f) =>
        keyStr.endsWith(f.path)
        || f.path.endsWith(suffix)
        || (base && f.name === base)
    ) || null;
}

function readTorrentFile(file) {
    return new Promise((resolve, reject) => {
        if (typeof file.arrayBuffer === "function") {
            file.arrayBuffer().then(resolve, reject);
            return;
        }
        if (typeof file.getBuffer === "function") {
            file.getBuffer((err, buf) => {
                if (err) reject(err);
                else resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
            });
            return;
        }
        reject(new Error("Unsupported WebTorrent file reader"));
    });
}

function createHybridCache(m) {
    let cachePromise = null;
    function getCache() {
        if (!cachePromise && typeof caches !== "undefined") {
            cachePromise = caches.open(CACHE_NAME).catch(() => null);
        }
        return cachePromise || Promise.resolve(null);
    }

    return {
        async match(request) {
            const key = typeof request === "string" ? request : request.url;
            const cache = await getCache();
            if (cache) {
                const hit = await cache.match(key);
                if (hit) return hit;
            }

            // Try P2P WebTorrent swarm (which also uses manifest.webSeeds as HTTP WebSeeds).
            const tFile = findTorrentFile(activeTorrent, key);
            if (tFile) {
                try {
                    const buf = await readTorrentFile(tFile);
                    const shaMap = m.sha256 || {};
                    const expected = shaMap[tFile.path] || shaMap[tFile.name] || shaMap[filenameFromKey(key)];
                    const ok = await verifySha256(buf, expected);
                    if (ok) {
                        const resp = new Response(buf, {
                            status: 200,
                            headers: { "Content-Type": "application/octet-stream" },
                        });
                        if (cache) {
                            cache.put(key, resp.clone()).catch(() => {});
                        }
                        return resp;
                    }
                    console.warn("vault-npc-worker: SHA-256 mismatch from peer for", tFile.path);
                } catch {
                    // Fall through to standard HTTP fetch.
                }
            }
            return undefined;
        },

        async put(request, response) {
            const key = typeof request === "string" ? request : request.url;
            const cache = await getCache();
            if (!cache) return;
            try {
                const shaMap = m.sha256 || {};
                const suffix = filenameFromKey(key);
                const base = suffix.split("/").pop();
                const expected = shaMap[suffix] || (base ? shaMap[base] : undefined);
                if (expected) {
                    const clone = response.clone();
                    const buf = await clone.arrayBuffer();
                    const ok = await verifySha256(buf, expected);
                    if (!ok) {
                        console.warn("vault-npc-worker: SHA-256 mismatch on HTTP fetch for", suffix);
                        return;
                    }
                }
                await cache.put(key, response);
            } catch {
                // Ignore quota / opaque cache errors.
            }
        },
    };
}

async function ensureModel() {
    if (generator) return generator;
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
        try {
            manifest = await fetchManifest();
            const srcTag = manifest.source === "9mint"
                ? `9mint#${manifest.height}`
                : "cdn";
            postStatus(`NPC AI: loading (${srcTag})…`, false);

            // Join WebTorrent swarm if a magnet URI was attested in 9mint / env.
            await initWebTorrentSwarm(manifest);

            const tf = await import(manifest.transformersUrl);
            if (tf.env) {
                tf.env.allowLocalModels = false;
                tf.env.useBrowserCache = false;
                tf.env.useCustomCache = true;
                tf.env.customCache = createHybridCache(manifest);
            }

            const hasWebGPU = typeof navigator !== "undefined" && !!navigator.gpu;
            const device = hasWebGPU ? "webgpu" : "wasm";
            const dtype = hasWebGPU
                ? (manifest.dtypeWebGpu || "q4f16")
                : (manifest.dtypeWasm || "q4");

            const pipe = await tf.pipeline("text-generation", manifest.modelId, {
                device,
                dtype,
                progress_callback: (p) => {
                    if (p && typeof p.progress === "number") {
                        const peerSuffix = activeTorrent ? `, ${peerCount}p` : "";
                        postStatus(
                            `NPC AI: ${Math.round(p.progress)}% (${device}${peerSuffix})`,
                            false
                        );
                    }
                },
            });

            // Verify the runtime can actually execute before enabling the rumor system.
            postStatus(`NPC AI: warming up (${device})…`, false);
            await pipe([{ role: "user", content: "Hi" }], {
                max_new_tokens: 1,
                do_sample: false,
                return_full_text: false,
            });
            generator = pipe;

            const readyTag = activeTorrent
                ? `${device}, P2P ${peerCount}p`
                : `${device}, ${srcTag}`;
            postStatus(`NPC AI: ready (${readyTag})`, true);
            return generator;
        } catch (err) {
            console.warn("vault-npc-worker: model load/warmup failed (game continues without rumors):", err);
            generator = null;
            postStatus("NPC AI: offline", false);
            loadingPromise = null;
            return null;
        }
    })();
    return loadingPromise;
}

self.onmessage = async (ev) => {
    const msg = ev.data || {};
    if (msg.type === "init") {
        await ensureModel();
        return;
    }
    if (msg.type === "generate") {
        const { id, world, persona, prompt, story } = msg;
        if (!generator) {
            self.postMessage({ type: "result", id, reply: "" });
            return;
        }
        try {
            const npcName = extractField(world, "npc");
            const messages = buildMessages(world, persona, prompt, story);
            const genPromise = generator(messages, {
                max_new_tokens: 72,
                temperature: 0.58,
                top_p: 0.9,
                repetition_penalty: 1.18,
                do_sample: true,
                return_full_text: false,
            });
            const timeoutPromise = new Promise((res) => setTimeout(() => res(null), 8000));
            const out = await Promise.race([genPromise, timeoutPromise]);
            let reply = "";
            if (out) {
                const item = Array.isArray(out) ? out[0] : out;
                const generated = item && item.generated_text;
                if (typeof generated === "string") {
                    reply = cleanReply(generated, npcName);
                } else if (Array.isArray(generated) && generated.length > 0) {
                    const last = generated[generated.length - 1];
                    reply = cleanReply(last && last.content ? last.content : "", npcName);
                }
            }
            self.postMessage({ type: "result", id, reply });
        } catch (err) {
            console.warn("vault-npc-worker: generation error:", err);
            self.postMessage({ type: "result", id, reply: "" });
        }
    }
};
