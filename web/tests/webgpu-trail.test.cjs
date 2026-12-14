const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

// Load the real meshBuilder (and its nested ez-tree port) out of
// webgpu3d.js without running the browser/WebGPU bootstrap code.
const source = readFileSync(
  join(__dirname, "..", "..", "OnlineResume", "wwwroot", "webgpu", "webgpu3d.js"),
  "utf8");

function sliceBetween(startMarker, endMarker) {
  const a = source.indexOf(startMarker);
  const b = source.indexOf(endMarker, a);
  assert.ok(a >= 0 && b > a, `markers found: ${startMarker} .. ${endMarker}`);
  return source.slice(a, b);
}

const harness =
  sliceBetween("const MAT_STONE = 0;", "const MAT_WATER = 17;") +
  "const MAT_WATER = 17;\n" +
  "let animInstances = [];\n" +
  sliceBetween("function vec3Normalize", "function setMesh") +
  "\nglobalThis.__meshBuilder = meshBuilder;\n";

const context = vm.createContext({ console });
vm.runInContext(harness, context);
const meshBuilder = context.__meshBuilder;
assert.equal(typeof meshBuilder, "function");

// The actual outside-path map from the game (trail.b generate, mode 0).
const TRAIL_ROWS = [
  "#########",
  "###....>#",
  "###.....#",
  "#HE.....#",
  "#########",
];

// Worst-case stress grid, denser than the 21x15 return maze.
function stressRows() {
  const rows = [];
  for (let y = 0; y < 15; y++) {
    let row = "";
    for (let x = 0; x < 21; x++) {
      const border = x === 0 || y === 0 || x === 20 || y === 14;
      row += border || (x % 2 === 0 && y % 2 === 0) ? "#" : ".";
    }
    rows.push(row);
  }
  return rows;
}

function checkMesh(mesh, label) {
  assert.ok(mesh.vertices.length > 0, `${label}: vertices produced`);
  let nan = 0;
  let floorVerts = 0;
  for (let i = 0; i < mesh.vertices.length; i += 16) {
    const x = mesh.vertices[i], y = mesh.vertices[i + 1], z = mesh.vertices[i + 2];
    if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) nan++;
    if (y === 0 && mesh.vertices[i + 3] === 0 &&
        mesh.vertices[i + 4] === 1 && mesh.vertices[i + 5] === 0) floorVerts++;
  }
  assert.equal(nan, 0, `${label}: no NaN vertices`);
  assert.ok(floorVerts > 0, `${label}: ground/path vertices exist`);
  return mesh.vertices.length / 16;
}

test("outside path mesh builds and stays inside the vertex budget", () => {
  const mesh = meshBuilder({ rows: TRAIL_ROWS, kind: "trail" });
  const verts = checkMesh(mesh, "trail");
  assert.ok(verts <= 300_000,
    `trail verts ${verts} <= 300000 (was 1.35M: scene never rendered)`);
  assert.ok(mesh.indices.length <= 800_000,
    `trail indices ${mesh.indices.length} <= 800000`);
});

test("outside path trees tower over the walls, not shrub height", () => {
  const mesh = meshBuilder({ rows: TRAIL_ROWS, kind: "trail" });
  let maxY = 0;
  let aboveWall = 0;
  for (let i = 0; i < mesh.vertices.length; i += 16) {
    const y = mesh.vertices[i + 1];
    if (y > maxY) maxY = y;
    if (y > 3.2) aboveWall++;
  }
  // Explore walls/ceilings are 3.2 cells high; a forest canopy should
  // reach at least twice that, with real mass above wall height.
  assert.ok(maxY >= 6.5, `canopy maxY ${maxY.toFixed(2)} >= 6.5`);
  assert.ok(aboveWall > 5000, `verts above wall height ${aboveWall} > 5000`);
});

test("dense 21x15 outdoor maze stays inside the vertex budget", () => {
  const mesh = meshBuilder({ rows: stressRows(), kind: "trail" });
  const verts = checkMesh(mesh, "stress");
  assert.ok(verts <= 700_000,
    `stress verts ${verts} <= 700000`);
});
