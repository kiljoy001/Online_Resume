import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

// The browser LLM is gone: rumors are phrased by the game's
// procgen templates and chronicle, with no model in the loop.
assert.ok(!fs.existsSync(path.join(repoRoot,
    "OnlineResume/wwwroot/js/vault-npc-llm.js")), "llm bridge deleted");
assert.ok(!fs.existsSync(path.join(repoRoot,
    "OnlineResume/wwwroot/js/vault-npc-worker.js")), "llm worker deleted");

const app = read("OnlineResume/Components/App.razor");
assert.ok(!app.includes("vault-npc-llm"), "page does not load the llm bridge");

const vaultGame = read("OnlineResume.Client/Components/VaultGame.razor");
assert.ok(!vaultGame.includes("vaultNpcLlm"), "host does not call the llm");
assert.ok(!vaultGame.includes("NpcLlm"), "host has no llm status");

const session = read("OnlineResume.Client/VaultfallSession.cs");
assert.ok(!session.includes("npcGenerator"), "session takes no generator");
assert.ok(!session.includes("RumorBridge"), "no rumor bridge to a model");
assert.ok(!session.includes("VAULT_RUMOR9P"), "no llm address env file");

console.log("PASS: vault LLM removal tests (8/8)");
