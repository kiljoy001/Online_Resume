// Test the ez-tree port as shipped (ez-tree.js, drawn by mesh-writer.js):
// emit an oak, a pine, an aspen and the three bushes into a mesh writer.
// The game uses ez-tree's Oak, Pine and Aspen Medium and Bush 1-3 presets
// as the library ships them, so the expected counts are the library's own:
// @dgreenheck/ez-tree 1.1.0, generating each preset with the seed addEzTree
// derives for that tree, gives these vertex and index counts.
//
// Run: node scripts/test_ez_tree.mjs
import { createMeshWriter, VERTEX_FLOATS, MAT_BARK, MAT_LEAF_CARD }
  from '../OnlineResume/wwwroot/webgpu/mesh-writer.js?v=2';
import { EZ_OAK, EZ_PINE, EZ_ASPEN, EZ_BUSHES, EZ_DETAIL, ezFar }
  from '../OnlineResume/wwwroot/webgpu/ez-tree.js?v=1';

// The page salts every tree's seed at random; the test fixes the salt at 0
// so it grows the trees the library's counts were taken from.
let vertices, indices;
function grow(...args) {
  const w = createMeshWriter({ treeSalt: 0 });
  w.addEzTree(...args);
  ({ vertices, indices } = w);
}

let fails = 0;
function check(name, cond) {
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) fails++;
}

for (const [label, preset, height, seedInt, wantVerts, wantIdx] of [
  ['oak', EZ_OAK, 3.6, 12345, 24060, 41418],
  ['pine', EZ_PINE, 4.6, 777, 26111, 59616],
  ['aspen', EZ_ASPEN, 3.8, 999, 7600, 21600],
  ['bush 1', EZ_BUSHES[0], 0.9, 41, 16315, 41616],
  ['bush 2', EZ_BUSHES[1], 0.9, 42, 5191, 14280],
  ['bush 3', EZ_BUSHES[2], 0.9, 43, 15204, 48510],
]) {
  grow(2.5, -1.5, preset, height, [0.2, 0.14, 0.09],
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
  // A tree stands on its root; a bush is lifted until only a fifth of its
  // droop is underground, so it touches the ground without sinking into it.
  if (label.startsWith('bush'))
    check(`${label}: rests on the ground (bottom ${bottom.toFixed(3)})`,
          bottom <= 0 && bottom > -0.25 * height);
  else
    check(`${label}: base at y=0 (bottom ${bottom.toFixed(3)})`, Math.abs(bottom) < 1e-6);
  check(`${label}: indices in range`, badIndex === 0);
  check(`${label}: materials bark/leaf only`, badMat === 0);
}

// A far tree is its own preset grown thinner. Presets share leaf layers
// (Bush 3 wears the pine's needles, Bush 2 the aspen's leaves), so asking
// for one's far version must never hand back another's.
for (const share of EZ_DETAIL.slice(1)) {
  const presets = [['oak', EZ_OAK], ['pine', EZ_PINE], ['aspen', EZ_ASPEN],
    ...EZ_BUSHES.map((p, i) => [`bush ${i + 1}`, p])];
  for (const [label, preset] of [...presets, ...presets.slice().reverse()]) {
    const far = ezFar(preset, share);
    check(`${label} at ${share}: far version keeps its own trunk and leaves`,
          far.type === preset.type && far.branch.levels === preset.branch.levels
          && far.leaves.count === Math.max(2, Math.round(preset.leaves.count * share))
          && far.leaves.angle === preset.leaves.angle);
  }
}

console.log(fails === 0 ? 'PASS' : 'FAIL');
process.exit(fails === 0 ? 0 : 1);
