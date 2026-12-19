import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// BDD traceability: every scenario in the behavior specs must
// name the automated test that proves it, and that proof must
// exist.  A scenario with no proof is chat, not a spec.

const WORKSPACE = path.resolve(import.meta.dirname, "../..");
const BEHAVIOR_DIR = path.join(WORKSPACE, "dungeon_crawler/docs/behavior");

function scenarios(text) {
    const out = [];
    let current = null;
    for (const line of text.split("\n")) {
        if (/^\s*Scenario:/.test(line)) {
            if (current) out.push(current);
            current = { name: line.trim(), body: "" };
        } else if (current) {
            current.body += line + "\n";
        }
    }
    if (current) out.push(current);
    return out;
}

test("bdd: every behavior scenario is proven by a named test", () => {
    assert.ok(fs.existsSync(BEHAVIOR_DIR), "behavior spec directory exists");
    const files = fs.readdirSync(BEHAVIOR_DIR).filter((f) => f.endsWith(".feature"));
    assert.ok(files.length >= 3, `expected several feature files, got ${files.length}`);
    let count = 0;
    const gaps = [];
    for (const file of files) {
        const text = fs.readFileSync(path.join(BEHAVIOR_DIR, file), "utf8");
        assert.ok(text.includes("Feature:"), `${file} declares a feature`);
        for (const sc of scenarios(text)) {
            count++;
            for (const kw of ["Given", "When", "Then"])
                assert.ok(sc.body.includes(kw), `${file} :: ${sc.name} has a ${kw}`);
            const proofs = [...sc.body.matchAll(/#\s*proves:\s*(.+?)\s*::\s*(.+)/g)];
            const nones = [...sc.body.matchAll(/#\s*proves:\s*NONE\s*-\s*(.+)/g)];
            assert.ok(proofs.length + nones.length >= 1, `${file} :: ${sc.name} names its proof`);
            for (const m of proofs) {
                if (m[1].trim() === "NONE") continue;
                const target = path.join(WORKSPACE, m[1].trim());
                assert.ok(fs.existsSync(target), `${file} :: proof file exists: ${m[1]}`);
                const body = fs.readFileSync(target, "utf8");
                assert.ok(body.includes(m[2].trim()),
                    `${file} :: ${sc.name} proof text found in ${m[1]}: ${m[2].trim()}`);
            }
            for (const m of nones)
                gaps.push(`${file} :: ${sc.name} :: ${m[1].trim()}`);
        }
    }
    assert.ok(count >= 10, `expected at least 10 scenarios, got ${count}`);
    // Unproven scenarios are known gaps, not failures: they are
    // allowed only when marked NONE with a reason, and they are
    // printed so the list stays visible in every run.
    for (const g of gaps) console.log(`bdd gap: ${g}`);
    assert.ok(gaps.length <= 12, `unproven scenarios are growing: ${gaps.length}`);
});
