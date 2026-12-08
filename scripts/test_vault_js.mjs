import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const bridgePath = path.join(repoRoot, "OnlineResume", "wwwroot", "js", "vault-npc-llm.js");
const bridgeCode = fs.readFileSync(bridgePath, "utf8");

// Minimal localStorage + Worker mock for testing the main-thread LLM bridge.
const store = new Map();
const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
};

let lastWorker = null;
class MockWorker {
    constructor(url, opts) {
        this.url = url;
        this.opts = opts;
        this.posted = [];
        this.onmessage = null;
        this.onerror = null;
        lastWorker = this;
    }
    postMessage(msg) {
        this.posted.push(msg);
    }
}

const sandbox = {
    window: {},
    localStorage,
    Worker: MockWorker,
    console,
    setTimeout,
    clearTimeout,
};
vm.createContext(sandbox);
vm.runInContext(bridgeCode, sandbox);

const api = sandbox.window.vaultNpcLlm;
assert.ok(api, "vaultNpcLlm exported on window");

// 1. Before init / warmup, isReady() is false and generate() returns "" without starting rumors.
assert.equal(api.isReady(), false, "not ready before init");
const early = await api.generate("npc=Mira\nfloor=Threshold", "keeper", "Speak");
assert.equal(early, "", "generate returns empty when offline");
assert.equal(api.getStory().length, 0, "no story saved when offline");

// 2. Init starts the module worker and posts { type: "init" }.
api.init();
assert.ok(lastWorker, "worker constructed");
assert.equal(lastWorker.opts.type, "module", "module worker");
assert.equal(lastWorker.posted[0].type, "init");
assert.equal(api.isReady(), false, "still not ready while downloading/warming up");

// 3. Worker failure keeps isReady() false and never breaks the game.
lastWorker.onmessage({ data: { type: "status", ready: false, text: "NPC AI: offline" } });
assert.equal(api.isReady(), false, "offline status keeps ready false");
assert.equal(api.status(), "NPC AI: offline");
assert.equal(await api.generate("npc=Mira", "", "Speak"), "", "offline generate returns empty");

// 4. Worker ready enables generation and persists story chronicle in localStorage.
lastWorker.onmessage({ data: { type: "status", ready: true, text: "NPC AI: ready (webgpu)" } });
assert.equal(api.isReady(), true, "ready becomes true after warmup");

const genPromise = api.generate("npc=Mira\nfloor=Threshold\ntopic=Ash Stair", "keeper", "Speak");
const req = lastWorker.posted[lastWorker.posted.length - 1];
assert.equal(req.type, "generate");
lastWorker.onmessage({ data: { type: "result", id: req.id, reply: "The stair hummed before dawn." } });
const reply = await genPromise;
assert.equal(reply, "The stair hummed before dawn.");

const story = api.getStory();
assert.equal(story.length, 1, "story persisted");
assert.equal(story[0].npc, "Mira");
assert.equal(story[0].location, "Threshold");
assert.equal(story[0].text, "The stair hummed before dawn.");

// 5. Worker crash resets ready=false and resolves pending calls cleanly with "".
const p2 = api.generate("npc=Mira", "", "Again");
lastWorker.onerror(new Error("boom"));
assert.equal(await p2, "", "worker error resolves pending generate cleanly");
assert.equal(api.isReady(), false, "worker error resets ready=false");

api.clearStory();
assert.equal(api.getStory().length, 0, "clearStory empties chronicle");

console.log("PASS: vault-npc-llm.js bridge tests (5/5)");
