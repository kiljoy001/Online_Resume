// The C machine's page (/vault/c): its scene records, and the game itself run
// in Node on the shipped wasm and 32-bit modules.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createApp } from "../OnlineResume/wwwroot/disvm/apphost.js";
import { newScene, applyScene, sceneRecord } from "../OnlineResume/wwwroot/js/vault-scene.js";

const www = path.resolve(import.meta.dirname, "../OnlineResume/wwwroot");
const read = (f) => fs.readFileSync(path.join(www, f));
const page = read("js/vault-c.js").toString();
const list = (name) => JSON.parse(new RegExp(`const ${name} = (\\[[^\\]]*\\])`).exec(page)[1]);
const wasm = await WebAssembly.compile(read("disvm/disvm.wasm"));

async function game(args, on = {}) {
    let out = "";
    const app = await createApp(wasm, { console: (s) => { out += s; }, ...on });
    app.file("/dis/vaultfall.dis", read("dis/vault32/vaultfall.dis"));
    for (const m of list("MODULES")) app.file(`/dis/lib/vault/${m}.dis`, read(`dis/vault32/lib/${m}.dis`));
    for (const t of list("TABLES")) app.file(`/data/${t}`, read(`data/vaultfall/${t}`));
    for (const s of list("SAVES")) app.file(`/n/private/vaultfall/${s}`, "", true);
    app.begin(["/dis/vaultfall.dis", ...args], 1400, 600);
    return { app, text: () => out };
}
const settle = (app) => {
    for (let i = 0; i < 1000; i++) if (app.step(50) !== 0) return;
    assert.fail("the game never waited");
};

test("a scene write becomes the renderer's record", () => {
    const s = newScene(), sent = { map: "", drop: "" };
    assert.ok(applyScene(s, "kind Town\nmap 3 2\nrow ###\nrow #.#\nplace npc:town-gate 1 1 1 1\n" +
        "place BAD 1 1 1 1\nplace back 2 2 1 1\nburden rust-choir\nhp 50 40\nodds 140\nleak 1500 -500\n" +
        "party warden Mender\ncamera 1500 1600 99000 0 0\n"));
    const r = sceneRecord(s, sent);
    assert.equal(r.kind, "town");
    assert.deepEqual(r.map, ["###", "#.#"]);
    assert.deepEqual(r.places, [["npc:town-gate", 1, 1, 1, 1]]);
    assert.deepEqual(r.hp, [40, 40]);
    assert.equal(r.odds, 100);
    assert.deepEqual(r.leaks, [[1.5, -0.5]]);
    assert.deepEqual(r.party, ["warden", "mender"]);
    assert.deepEqual(r.camera, [1.5, 1.6, 64, 0, 0]);
    assert.equal(sceneRecord(s, sent).map, null, "the same map is sent once");
    assert.ok(applyScene(s, "kind town\ncamera 2500 1600 1500 0 0\n"));
    const next = sceneRecord(s, sent);
    assert.deepEqual([next.places, next.burden, next.hp, next.odds], [[], "", [0, 0], -1], "what lasts one write is gone");
});

test("the game plays itself on the C machine", async () => {
    const { app, text } = await game(["-soak=600", "-seed=1"]);
    let r;
    while ((r = app.step(1000)) !== -2) assert.ok(r >= 0, "a game playing itself waits for nobody");
    assert.match(text(), /^soak: seed 1 ok, 600 actions/m);
});

test("the game waits for input without holding the page, draws, and keeps its save", async () => {
    let frames = 0;
    const kept = new Map(), scenes = [];
    const { app, text } = await game(["-seed=7", "-3d"], {
        draw: () => { frames++; }, scene: (s) => scenes.push(s), kept: (n, d) => kept.set(n, d),
    });
    settle(app);
    assert.ok(frames > 0, "the title is drawn");
    // step() is called here by hand, so input only has to be queued
    const tap = (x, y) => { app.input(`down ${x} ${y}`); app.input(`up ${x} ${y}`); settle(app); };
    app.input("screen 1024 600");
    settle(app);
    tap(512, 383);      // new run
    tap(512, 565);      // begin
    app.stop();
    assert.ok(kept.has("/n/private/vaultfall/save.0"), "the new run is saved");
    assert.match(scenes.at(-1), /^kind town/, "the party stands in the town");
    assert.equal(text(), "", "nothing complained");
});

test("a page that cannot keep a file makes the write fail, not the machine", async () => {
    const { app } = await game(["-seed=7"], { kept: () => { throw new Error("full"); } });
    const log = console.error;
    console.error = () => {};
    try {
        settle(app);
        for (const [x, y] of [[512, 383], [512, 565]]) {
            app.input(`down ${x} ${y}`);
            app.input(`up ${x} ${y}`);
            settle(app);
        }
        assert.equal(app.over, false);
    } finally {
        console.error = log;
        app.stop();
    }
});
