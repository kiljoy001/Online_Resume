const { test } = require("node:test");
const assert = require("node:assert/strict");
// The real scene mesh builder, imported as the page imports it. The page
// salts tree seeds with crypto.getRandomValues; Node has the same crypto.
const scene = import("../../OnlineResume/wwwroot/webgpu/scene-mesh.js?v=7");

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

test("outside path mesh builds and stays inside the vertex budget", async () => {
  const { meshBuilder } = await scene;
  const mesh = meshBuilder({ rows: TRAIL_ROWS, kind: "trail" });
  const verts = checkMesh(mesh, "trail");
  // ez-tree's full presets by the path cost more than the old cut-down ones;
  // the budget stays well under the 1.35M at which the scene never rendered.
  assert.ok(verts <= 500_000,
    `trail verts ${verts} <= 500000 (was 1.35M: scene never rendered)`);
  assert.ok(mesh.indices.length <= 1_350_000,
    `trail indices ${mesh.indices.length} <= 1350000`);
});

test("outside path trees tower over the walls, not shrub height", async () => {
  const { meshBuilder } = await scene;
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

test("dense 21x15 outdoor maze stays inside the vertex budget", async () => {
  const { meshBuilder } = await scene;
  const mesh = meshBuilder({ rows: stressRows(), kind: "trail" });
  const verts = checkMesh(mesh, "stress");
  assert.ok(verts <= 1_000_000,
    `stress verts ${verts} <= 1000000`);
});
