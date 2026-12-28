#!/usr/bin/env node
// Make the party's models from heroes.json.
//
//   MAZAT=~/Repo/mazat CONVERT=~/Repo/hunyuan-sycl/tools/glb_to_game.py \
//       node scripts/build_heroes.mjs [party_warden ...]
//
// Mazat makes the body, its hair and a plain suit; glb_to_game.py turns it into
// party_NAME.bin with its texture, and build_gear.py fits every piece of armour
// to it as gear_NAME.bin; build_clips.py gives it its motions; and its texture
// goes on creature_atlas.png.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const mazat = process.env.MAZAT || path.join(homedir(), "Repo/mazat");
const convert = process.env.CONVERT || path.join(homedir(), "Repo/hunyuan-sycl/tools/glb_to_game.py");
const models = path.resolve(here, "../OnlineResume/wwwroot/webgpu/models");
const heroes = JSON.parse(readFileSync(path.join(here, "heroes.json"), "utf8"));
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(heroes);
const { createCharacter } = await import(path.join(mazat, "tools/create.mjs"));
const tmp = mkdtempSync(path.join(tmpdir(), "heroes-"));

for (const name of names) {
    const { height, tile, recipe: { suit, ...recipe } } = heroes[name];
    const dye = (id, ...colours) => Object.fromEntries(["primary", "secondary", "tertiary"].map((c, i) => [`${id}.0.${c}`, colours[i] || colours[0]]));
    recipe.tints = { ...dye("Onepiece-Initial_1001", suit), ...dye("Shoes-Initial_070", "#3a3d48"), "AccessoryArm-101.layer": "#3a3d48" };
    const made = await createCharacter(recipe, name);
    const vrm = path.join(tmp, name + ".vrm");
    copyFileSync(made.vrm, vrm);
    rmSync(path.dirname(made.vrm), { recursive: true });
    const log = execFileSync("blender", ["--background", "--python-exit-code", "1", "--python", convert, "--", vrm,
        path.join(models, name + ".bin"), "--rig", "--height", String(height), "--tile", String(tile),
        "--gear", path.join(models, name.replace("party_", "gear_") + ".bin")],
    { encoding: "utf8", env: { ...process.env, VAULT_SCRIPTS: here }, maxBuffer: 1 << 26 });
    console.log(log.split("\n").filter((l) => /^(glb_to_game|build_gear):/.test(l)).join("\n"));
}
rmSync(tmp, { recursive: true });
execFileSync("python3", [path.join(here, "build_clips.py"), ...names.map((n) => n + ".bin")], { cwd: models, stdio: "inherit" });
execFileSync("python3", [path.join(here, "make_creature_atlas.py"), ...names], { stdio: "inherit" });
