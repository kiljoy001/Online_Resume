// Test the ez-tree port as shipped in webgpu3d.js: extract the
// marked section, stub the world vertex buffer, and emit one oak
// and one pine.  Expected counts are for the game's tuned presets
// (fewer branches/leaves than upstream ez-tree defaults, to fit
// the scene vertex budget); the port itself matches the library
// for the same options.
//
// Run: node scripts/test_ez_tree.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(
  join(root, 'OnlineResume/wwwroot/webgpu/webgpu3d.js'), 'utf8');
const begin = src.indexOf('// ==== ez-tree port begin ====');
const end = src.indexOf('// ==== ez-tree port end ====');
if (begin < 0 || end < 0) {
  console.log('FAIL: ez-tree section markers not found');
  process.exit(1);
}
const section = src.slice(begin, end);

const vertices = [], indices = [];
const VERTEX_FLOATS = 16, MAT_BARK = 10, MAT_LEAF_CARD = 16;
function pushVert(p, n, u, v, col, ao, matId, emissive, seed) {
  vertices.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v,
                col[0], col[1], col[2], ao, matId, emissive, seed, 0);
}

const api = new Function(
  'vertices', 'indices', 'VERTEX_FLOATS', 'MAT_BARK', 'MAT_LEAF_CARD',
  'pushVert',
  section + '\nreturn { addEzTree, EZ_OAK, EZ_PINE, EZ_ASPEN };',
)(vertices, indices, VERTEX_FLOATS, MAT_BARK, MAT_LEAF_CARD, pushVert);

let fails = 0;
function check(name, cond) {
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) fails++;
}

for (const [label, preset, height, seedInt, wantVerts, wantIdx] of [
  ['oak', api.EZ_OAK, 3.6, 12345, 3087, 6912],
  ['pine', api.EZ_PINE, 4.6, 777, 2135, 6672],
  ['aspen', api.EZ_ASPEN, 3.8, 999, 1761, 4992],
]) {
  vertices.length = 0;
  indices.length = 0;
  api.addEzTree(2.5, -1.5, preset, height, [0.2, 0.14, 0.09],
                [0.2, 0.38, 0.11], seedInt, 0.5);
  const gotVerts = vertices.length / VERTEX_FLOATS;
  check(`${label}: vertex count ${gotVerts} == ${wantVerts}`,
        gotVerts === wantVerts);
  check(`${label}: index count ${indices.length} == ${wantIdx}`,
        indices.length === wantIdx);
  let top = -1e30, bottom = 1e30, badIndex = 0, badMat = 0;
  for (let i = 0; i < vertices.length; i += VERTEX_FLOATS) {
    top = Math.max(top, vertices[i + 1]);
    bottom = Math.min(bottom, vertices[i + 1]);
    const m = vertices[i + 12];
    if (m !== MAT_BARK && m !== MAT_LEAF_CARD) badMat++;
  }
  for (const ix of indices) if (ix >= gotVerts) badIndex++;
  check(`${label}: top y ${top.toFixed(3)} ~= ${height}`,
        Math.abs(top - height) < 0.15 * height);
  check(`${label}: base at y=0`, Math.abs(bottom) < 1e-6);
  check(`${label}: indices in range`, badIndex === 0);
  check(`${label}: materials bark/leaf only`, badMat === 0);
}

console.log(fails === 0 ? 'PASS' : 'FAIL');
process.exit(fails === 0 ? 0 : 1);
