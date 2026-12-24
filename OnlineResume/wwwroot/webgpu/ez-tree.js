// Procedural tree generation ported from ez-tree (MIT,
// (c) Daniel Greenheck, https://github.com/dgreenheck/ez-tree).
// Only the generation maths is ported - no three.js.  The
// quaternion/euler helpers mirror three.js formulas, so a seed
// grows the same tree as the original library (verified against
// it: identical skeleton, vertex counts and bounding boxes).

class EzRng {
    constructor(seed) {
        this.mask = 0xffffffff;
        this.m_w = (123456789 + seed) & this.mask;
        this.m_z = (987654321 - seed) & this.mask;
    }
    random(max = 1, min = 0) {
        this.m_z = (36969 * (this.m_z & 65535) + (this.m_z >> 16)) & this.mask;
        this.m_w = (18000 * (this.m_w & 65535) + (this.m_w >> 16)) & this.mask;
        let result = ((this.m_z << 16) + (this.m_w & 65535)) >>> 0;
        result /= 4294967296;
        return (max - min) * result + min;
    }
}

// Quaternions are [x, y, z, w]; eulers are [x, y, z] order 'XYZ',
// matching THREE.Euler / THREE.Quaternion conventions.
function ezQFromEuler(e) {
    const c1 = Math.cos(e[0] / 2), c2 = Math.cos(e[1] / 2), c3 = Math.cos(e[2] / 2);
    const s1 = Math.sin(e[0] / 2), s2 = Math.sin(e[1] / 2), s3 = Math.sin(e[2] / 2);
    return [
        s1 * c2 * c3 + c1 * s2 * s3,
        c1 * s2 * c3 - s1 * c2 * s3,
        c1 * c2 * s3 + s1 * s2 * c3,
        c1 * c2 * c3 - s1 * s2 * s3,
    ];
}

function ezEulerFromQuat(q) {
    const [x, y, z, w] = q;
    const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w),
          m13 = 2 * (x * z + y * w);
    const m23 = 2 * (y * z - x * w), m32 = 2 * (y * z + x * w),
          m22 = 1 - 2 * (x * x + z * z), m33 = 1 - 2 * (x * x + y * y);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const ey = Math.asin(clamp(m13, -1, 1));
    let ex, ez;
    if (Math.abs(m13) < 0.9999999) {
        ex = Math.atan2(-m23, m33);
        ez = Math.atan2(-m12, m11);
    } else {
        ex = Math.atan2(m32, m22);
        ez = 0;
    }
    return [ex, ey, ez];
}

function ezQMul(a, b) {  // a * b (THREE.Quaternion.multiplyQuaternions)
    return [
        a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
        a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
        a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
}

function ezQAxisAngle(axis, angle) {
    const s = Math.sin(angle / 2);
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

// THREE.Quaternion.slerp: mutate q toward other by t (slerpFlat).
function ezQSlerp(q, other, t) {
    if (t === 0) return q;
    if (t === 1) { q[0] = other[0]; q[1] = other[1]; q[2] = other[2]; q[3] = other[3]; return q; }
    let [x0, y0, z0, w0] = q;
    const [x1, y1, z1, w1] = other;
    if (w0 !== w1 || x0 !== x1 || y0 !== y1 || z0 !== z1) {
        let s = 1 - t;
        const cos = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
        const dir = cos >= 0 ? 1 : -1;
        const sqrSin = 1 - cos * cos;
        if (sqrSin > Number.EPSILON) {
            const sin = Math.sqrt(sqrSin);
            const len = Math.atan2(sin, cos * dir);
            s = Math.sin(s * len) / sin;
            t = Math.sin(t * len) / sin;
        }
        const tDir = t * dir;
        x0 = x0 * s + x1 * tDir;
        y0 = y0 * s + y1 * tDir;
        z0 = z0 * s + z1 * tDir;
        w0 = w0 * s + w1 * tDir;
        if (s === 1 - t) {
            const f = 1 / Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0 + w0 * w0);
            x0 *= f; y0 *= f; z0 *= f; w0 *= f;
        }
    }
    q[0] = x0; q[1] = y0; q[2] = z0; q[3] = w0;
    return q;
}

// THREE.Vector3.applyQuaternion
function ezApplyQuat(v, q) {
    const [x, y, z] = v;
    const [qx, qy, qz, qw] = q;
    const ix = qw * x + qy * z - qz * y;
    const iy = qw * y + qz * x - qx * z;
    const iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    return [
        ix * qw + iw * -qx + iy * -qz - iz * -qy,
        iy * qw + iw * -qy + iz * -qx - ix * -qz,
        iz * qw + iw * -qz + ix * -qy - iy * -qx,
    ];
}

function ezApplyEuler(v, e) {
    return ezApplyQuat(v, ezQFromEuler(e));
}

function ezDefaultOptions() {
    return {
        seed: 0,
        type: 'deciduous',
        bark: { textureScale: { x: 1, y: 1 } },
        branch: {
            levels: 3,
            angle: { 1: 70, 2: 60, 3: 60 },
            children: { 0: 7, 1: 7, 2: 5 },
            force: { direction: { x: 0, y: 1, z: 0 }, strength: 0.01 },
            gnarliness: { 0: 0.15, 1: 0.2, 2: 0.3, 3: 0.02 },
            length: { 0: 20, 1: 20, 2: 10, 3: 1 },
            radius: { 0: 1.5, 1: 0.7, 2: 0.7, 3: 0.7 },
            sections: { 0: 12, 1: 10, 2: 8, 3: 6 },
            segments: { 0: 8, 1: 6, 2: 4, 3: 3 },
            start: { 1: 0.4, 2: 0.3, 3: 0.3 },
            taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
            twist: { 0: 0, 1: 0, 2: 0, 3: 0 },
        },
        leaves: {
            billboard: 'double', angle: 10, count: 1, start: 0, size: 2.5,
            sizeVariance: 0.7, tint: 0xffffff, alphaTest: 0.5,
            roundedNormals: true,
        },
        trellis: { enabled: false },
    };
}

function ezCopyOptions(source, target) {
    for (const key in source) {
        if (Object.prototype.hasOwnProperty.call(source, key) &&
            Object.prototype.hasOwnProperty.call(target, key)) {
            const value = source[key];
            if (value !== null && typeof value === 'object' &&
                value.constructor === Object) {
                ezCopyOptions(value, target[key]);
            } else {
                target[key] = value;
            }
        }
    }
    return target;
}

// Returns { branches, leaves } flat geometry buffers
// ({ verts, normals, uvs, indices }) with origin at tree base.
export function generateEzTree(userOptions) {
    const options = ezCopyOptions(userOptions || {}, ezDefaultOptions());
    const rng = new EzRng(options.seed);
    const skeleton = { branches: [], leaves: [] };
    const queue = [{
        origin: [0, 0, 0], orientation: [0, 0, 0],
        length: options.branch.length[0], radius: options.branch.radius[0],
        level: 0, sectionCount: options.branch.sections[0],
        segmentCount: options.branch.segments[0],
    }];

    function shuffledIndices(count) {
        const arr = Array.from({ length: count }, (_, k) => k);
        for (let k = count - 1; k > 0; k--) {
            const r = Math.floor(rng.random() * (k + 1));
            [arr[k], arr[r]] = [arr[r], arr[k]];
        }
        return arr;
    }

    function recordLeaf(origin, orientation) {
        const size = options.leaves.size *
            (1 + rng.random(options.leaves.sizeVariance,
                            -options.leaves.sizeVariance));
        skeleton.leaves.push({
            origin: [...origin], orientation: [...orientation], size,
        });
    }

    function growBranch(branch) {
        let sectionOrientation = [...branch.orientation];
        let sectionOrigin = [...branch.origin];
        const sectionLength = branch.length / branch.sectionCount /
            (options.type === 'Deciduous' ? options.branch.levels - 1 : 1);
        const sections = [];

        for (let i = 0; i <= branch.sectionCount; i++) {
            let sectionRadius = branch.radius;
            if (i === branch.sectionCount &&
                branch.level === options.branch.levels) {
                sectionRadius = 0.001;
            } else if (options.type === 'deciduous') {
                sectionRadius *=
                    1 - options.branch.taper[branch.level] * (i / branch.sectionCount);
            } else if (options.type === 'evergreen') {
                sectionRadius *= 1 - (i / branch.sectionCount);
            }
            sections.push({
                origin: [...sectionOrigin],
                orientation: [...sectionOrientation],
                radius: sectionRadius,
            });
            const dir = ezApplyEuler([0, sectionLength, 0], sectionOrientation);
            sectionOrigin = [
                sectionOrigin[0] + dir[0],
                sectionOrigin[1] + dir[1],
                sectionOrigin[2] + dir[2],
            ];
            const gnarliness = Math.max(1, 1 / Math.sqrt(sectionRadius)) *
                options.branch.gnarliness[branch.level];
            sectionOrientation[0] += rng.random(gnarliness, -gnarliness);
            sectionOrientation[2] += rng.random(gnarliness, -gnarliness);

            let qSection = ezQFromEuler(sectionOrientation);
            const qTwist = ezQAxisAngle([0, 1, 0], options.branch.twist[branch.level]);
            qSection = ezQMul(qSection, qTwist);

            const sectionUp = ezApplyQuat([0, 1, 0], qSection);
            const fd = options.branch.force.direction;
            const fl = Math.sqrt(fd.x * fd.x + fd.y * fd.y + fd.z * fd.z) || 1;
            const target = [fd.x / fl, fd.y / fl, fd.z / fl];
            const axis = [
                sectionUp[1] * target[2] - sectionUp[2] * target[1],
                sectionUp[2] * target[0] - sectionUp[0] * target[2],
                sectionUp[0] * target[1] - sectionUp[1] * target[0],
            ];
            const sinFull = Math.sqrt(axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2);
            if (sinFull > 1e-6) {
                const a = [axis[0] / sinFull, axis[1] / sinFull, axis[2] / sinFull];
                const dot = sectionUp[0] * target[0] + sectionUp[1] * target[1] +
                            sectionUp[2] * target[2];
                const fullAngle = Math.atan2(sinFull, dot);
                const step = options.branch.force.strength / sectionRadius;
                const clamped = Math.max(-fullAngle, Math.min(fullAngle, step));
                qSection = ezQMul(ezQAxisAngle(a, clamped), qSection);
            }
            sectionOrientation = ezEulerFromQuat(qSection);
        }

        skeleton.branches.push({
            sections, segmentCount: branch.segmentCount, baseRadius: branch.radius,
        });

        if (options.type === 'deciduous') {
            const lastSection = sections[sections.length - 1];
            if (branch.level < options.branch.levels) {
                queue.push({
                    origin: lastSection.origin, orientation: lastSection.orientation,
                    length: options.branch.length[branch.level + 1],
                    radius: lastSection.radius, level: branch.level + 1,
                    sectionCount: branch.sectionCount,
                    segmentCount: branch.segmentCount,
                });
            } else {
                recordLeaf(lastSection.origin, lastSection.orientation);
            }
        }

        if (branch.level === options.branch.levels) {
            generateLeaves(sections);
        } else if (branch.level < options.branch.levels) {
            generateChildBranches(
                options.branch.children[branch.level], branch.level + 1, sections);
        }
    }

    function interpolateParent(sections, start) {
        const sectionIndex = Math.floor(start * (sections.length - 1));
        const sectionA = sections[sectionIndex];
        const sectionB = sectionIndex === sections.length - 1
            ? sectionA : sections[sectionIndex + 1];
        const alpha = (start - sectionIndex / (sections.length - 1)) /
                      (1 / (sections.length - 1));
        const origin = [0, 1, 2].map(c =>
            sectionA.origin[c] + (sectionB.origin[c] - sectionA.origin[c]) * alpha);
        const qA = ezQFromEuler(sectionA.orientation);
        const qB = ezQFromEuler(sectionB.orientation);
        ezQSlerp(qB, qA, alpha);
        return { origin, sectionA, sectionB, alpha,
                 orientation: ezEulerFromQuat(qB) };
    }

    function generateChildBranches(count, level, sections) {
        const radialOffset = rng.random();
        const startMin = options.branch.start[level];
        const heightStep = (1.0 - startMin) / count;
        const angleSlots = shuffledIndices(count);
        for (let i = 0; i < count; i++) {
            const childBranchStart = startMin + (i + rng.random()) * heightStep;
            const p = interpolateParent(sections, childBranchStart);
            const childBranchRadius = options.branch.radius[level] *
                ((1 - p.alpha) * p.sectionA.radius + p.alpha * p.sectionB.radius);
            const radialJitter = rng.random(0.5, -0.5);
            const radialAngle = 2.0 * Math.PI *
                (radialOffset + (angleSlots[i] + radialJitter) / count);
            const q1 = ezQAxisAngle([1, 0, 0], options.branch.angle[level] / (180 / Math.PI));
            const q2 = ezQAxisAngle([0, 1, 0], radialAngle);
            const q3 = ezQFromEuler(p.orientation);
            const childOrientation = ezEulerFromQuat(ezQMul(ezQMul(q3, q2), q1));
            const childLength = options.branch.length[level] *
                (options.type === 'evergreen' ? 1.0 - childBranchStart : 1.0);
            queue.push({
                origin: p.origin, orientation: childOrientation,
                length: childLength, radius: childBranchRadius, level,
                sectionCount: options.branch.sections[level],
                segmentCount: options.branch.segments[level],
            });
        }
    }

    function generateLeaves(sections) {
        const radialOffset = rng.random();
        const count = options.leaves.count;
        const startMin = options.leaves.start;
        const heightStep = (1.0 - startMin) / count;
        const angleSlots = shuffledIndices(count);
        for (let i = 0; i < count; i++) {
            const leafStart = startMin + (i + rng.random()) * heightStep;
            const p = interpolateParent(sections, leafStart);
            const radialJitter = rng.random(0.5, -0.5);
            const radialAngle = 2.0 * Math.PI *
                (radialOffset + (angleSlots[i] + radialJitter) / count);
            const q1 = ezQAxisAngle([1, 0, 0], options.leaves.angle / (180 / Math.PI));
            const q2 = ezQAxisAngle([0, 1, 0], radialAngle);
            const q3 = ezQFromEuler(p.orientation);
            const leafOrientation = ezEulerFromQuat(ezQMul(ezQMul(q3, q2), q1));
            recordLeaf(p.origin, leafOrientation);
        }
    }

    while (queue.length > 0) {
        growBranch(queue.shift());
    }

    const branches = { verts: [], normals: [], indices: [], uvs: [] };
    const leaves = { verts: [], normals: [], indices: [], uvs: [] };

    for (const sb of skeleton.branches) {
        const segments = Math.max(3, Math.round(sb.segmentCount));
        const wrapsX = Math.max(1, Math.round(sb.baseRadius *
                                              options.bark.textureScale.x));
        const sampled = sb.sections;
        const indexOffset = branches.verts.length / 3;
        for (let k = 0; k < sampled.length; k++) {
            const section = sampled[k];
            let first = null;
            for (let j = 0; j < segments; j++) {
                const angle = (2.0 * Math.PI * j) / segments;
                const ring = [Math.cos(angle), 0, Math.sin(angle)];
                const rotated = ezApplyEuler(ring, section.orientation);
                const vertex = [
                    rotated[0] * section.radius + section.origin[0],
                    rotated[1] * section.radius + section.origin[1],
                    rotated[2] * section.radius + section.origin[2],
                ];
                const nl = Math.sqrt(rotated[0] ** 2 + rotated[1] ** 2 + rotated[2] ** 2) || 1;
                const normal = [rotated[0] / nl, rotated[1] / nl, rotated[2] / nl];
                const uv = [(j / segments) * wrapsX, k % 2 === 0 ? 0 : 1];
                branches.verts.push(...vertex);
                branches.normals.push(...normal);
                branches.uvs.push(...uv);
                if (j === 0) first = { vertex, normal };
            }
            branches.verts.push(...first.vertex);
            branches.normals.push(...first.normal);
            branches.uvs.push(wrapsX, k % 2 === 0 ? 0 : 1);
        }
        const N = segments + 1;
        for (let i = 0; i < sampled.length - 1; i++) {
            for (let j = 0; j < segments; j++) {
                const v1 = indexOffset + i * N + j;
                const v2 = indexOffset + i * N + (j + 1);
                const v3 = v1 + N;
                const v4 = v2 + N;
                branches.indices.push(v1, v3, v2, v2, v3, v4);
            }
        }
    }

    for (const leaf of skeleton.leaves) {
        const W = leaf.size, L = leaf.size;
        const createLeaf = (rotation) => {
            const i = leaves.verts.length / 3;
            const local = [
                [-W / 2, L, 0], [-W / 2, 0, 0], [W / 2, 0, 0], [W / 2, L, 0],
            ];
            const vs = local.map(v =>
                ezApplyEuler(ezApplyEuler(v, [0, rotation, 0]), leaf.orientation)
                    .map((c, k) => c + leaf.origin[k]));
            for (const v of vs) leaves.verts.push(...v);
            const n = ezApplyEuler([0, 0, 1], leaf.orientation);
            for (const v of vs) {
                if (options.leaves.roundedNormals) {
                    const d = [n[0] + v[0] - leaf.origin[0],
                               n[1] + v[1] - leaf.origin[1],
                               n[2] + v[2] - leaf.origin[2]];
                    const l = Math.sqrt(d[0] ** 2 + d[1] ** 2 + d[2] ** 2) || 1;
                    leaves.normals.push(d[0] / l, d[1] / l, d[2] / l);
                } else {
                    leaves.normals.push(n[0], n[1], n[2]);
                }
            }
            leaves.uvs.push(0, 1, 0, 0, 1, 0, 1, 1);
            leaves.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
        };
        createLeaf(0);
        if (options.leaves.billboard === 'double') createLeaf(Math.PI / 2);
    }

    return { branches, leaves, skeletonCounts: {
        branches: skeleton.branches.length, leaves: skeleton.leaves.length } };
}

// ez-tree presets (Oak, Pine and Aspen Medium) as the library ships them;
// leaves.layer and bark.layer name their textures in FOLIAGE_LAYERS
// (the aspen wears ez-tree's birch bark, as the library's preset does).
export const EZ_OAK = {
    type: 'deciduous',
    bark: { textureScale: { x: 1, y: 10 }, layer: 4 },
    branch: {
        levels: 3,
        angle: { 1: 54, 2: 58, 3: 32 },
        children: { 0: 6, 1: 4, 2: 3 },
        force: { direction: { x: 0, y: 1, z: 0 }, strength: -0.01 },
        gnarliness: { 0: 0, 1: -0.1, 2: -0.15, 3: 0.09 },
        length: { 0: 37.24, 1: 11.08, 2: 12.39, 3: 7.16 },
        radius: { 0: 1.41, 1: 0.9, 2: 0.69, 3: 1.19 },
        sections: { 0: 8, 1: 6, 2: 3, 3: 1 },
        segments: { 0: 7, 1: 5, 2: 3, 3: 3 },
        start: { 1: 0.49, 2: 0.06, 3: 0.12 },
        taper: { 0: 0.73, 1: 0.42, 2: 0.69, 3: 0.75 },
        twist: { 0: -0.23, 1: 0.42, 2: 0, 3: 0 },
    },
    leaves: {
        billboard: 'double', angle: 42, count: 18, start: 0.16,
        size: 2.5, sizeVariance: 0.7, layer: 0,
    },
};
export const EZ_PINE = {
    type: 'evergreen',
    bark: { textureScale: { x: 1, y: 1 }, layer: 6 },
    branch: {
        levels: 1,
        angle: { 1: 110, 2: 16, 3: 60 },
        children: { 0: 82, 1: 3, 2: 5 },
        force: { direction: { x: 0, y: 1, z: 0 }, strength: -0.003 },
        gnarliness: { 0: 0.05, 1: 0.08, 2: 0, 3: 0 },
        length: { 0: 50, 1: 23.87, 2: 14.08, 3: 1 },
        radius: { 0: 1.05, 1: 0.36, 2: 0.7, 3: 0.7 },
        sections: { 0: 12, 1: 10, 2: 8, 3: 6 },
        segments: { 0: 8, 1: 6, 2: 4, 3: 3 },
        start: { 1: 0.27, 2: 0.14, 3: 0.3 },
        taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
        twist: { 0: 0, 1: 0, 2: 0, 3: 0 },
    },
    leaves: {
        billboard: 'double', angle: 39, count: 30, start: 0.09,
        size: 1.435, sizeVariance: 0.201, layer: 1,
    },
};

export const EZ_ASPEN = {
    type: 'deciduous',
    bark: { textureScale: { x: 1, y: 1 }, layer: 8 },
    branch: {
        levels: 2,
        angle: { 1: 75, 2: 32, 3: 7 },
        children: { 0: 10, 1: 3, 2: 3 },
        force: { direction: { x: 0, y: 1, z: 0 }, strength: 0.0148 },
        gnarliness: { 0: 0.05, 1: 0.12, 2: 0.12, 3: 0.02 },
        length: { 0: 50, 1: 6.07, 2: 11.19, 3: 1 },
        radius: { 0: 0.72, 1: 0.41, 2: 0.7, 3: 0.7 },
        sections: { 0: 12, 1: 10, 2: 8, 3: 6 },
        segments: { 0: 8, 1: 6, 2: 4, 3: 3 },
        start: { 1: 0.59, 2: 0.35, 3: 0 },
        taper: { 0: 0.37, 1: 0.13, 2: 0.7, 3: 0.7 },
        twist: { 0: 0, 1: 0, 2: 0, 3: 0 },
    },
    leaves: {
        billboard: 'double', angle: 30, count: 11, start: 0.124,
        size: 2.5, sizeVariance: 0.7, layer: 2,
    },
};

// ez-tree's Bush 1, 2 and 3 presets as the library ships them: ash, aspen and pine
// sprigs on oak bark.
const EZ_BUSH_1 = {
    type: 'deciduous',
    bark: { textureScale: { x: 0.5, y: 5 }, layer: 4 },
    branch: {
        levels: 3,
        angle: { 1: 21.521739, 2: 62.608696, 3: 60 },
        children: { 0: 7, 1: 3, 2: 2 },
        force: { direction: { x: 0, y: 1, z: 0 }, strength: -0.02 },
        gnarliness: { 0: 0.11, 1: 0.09, 2: 0.05, 3: 0.09 },
        length: { 0: 0.1, 1: 15.302174, 2: 5.59, 3: 4.6 },
        radius: { 0: 0.579348, 1: 0.952174, 2: 0.76, 3: 0.7 },
        sections: { 0: 6, 1: 6, 2: 10, 3: 10 },
        segments: { 0: 4, 1: 4, 2: 4, 3: 3 },
        start: { 1: 0.53, 2: 0.33, 3: 0 },
        taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
        twist: { 0: 0.3, 1: -0.07, 2: 0, 3: 0 },
    },
    leaves: { billboard: 'double', angle: 55, count: 12, start: 0, size: 2.445652, sizeVariance: 0.717, layer: 3 },
};
const EZ_BUSH_2 = {
    type: 'deciduous',
    bark: { textureScale: { x: 0.5, y: 5 }, layer: 4 },
    branch: {
        levels: 2,
        angle: { 1: 19.565217, 2: 27.391304, 3: 60 },
        children: { 0: 10, 1: 3, 2: 2 },
        force: { direction: { x: 0, y: 1, z: 0 }, strength: -0.02 },
        gnarliness: { 0: 0.021739, 1: 0.108696, 2: 0.05, 3: 0.09 },
        length: { 0: 0.1, 1: 19.645652, 2: 7.701087, 3: 4.6 },
        radius: { 0: 0.579348, 1: 0.952174, 2: 0.76, 3: 0.7 },
        sections: { 0: 3, 1: 4, 2: 10, 3: 10 },
        segments: { 0: 4, 1: 4, 2: 4, 3: 3 },
        start: { 1: 0.641304, 2: 0.706522, 3: 0 },
        taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
        twist: { 0: 0.358696, 1: -0.043478, 2: 0, 3: 0 },
    },
    leaves: { billboard: 'double', angle: 55, count: 7, start: 0, size: 2.445652, sizeVariance: 0.717, layer: 2 },
};
const EZ_BUSH_3 = {
    type: 'evergreen',
    bark: { textureScale: { x: 0.5, y: 5 }, layer: 4 },
    branch: {
        levels: 3,
        angle: { 1: 66.521739, 2: 52.826087, 3: 0 },
        children: { 0: 13, 1: 4, 2: 4 },
        force: { direction: { x: 0, y: 1, z: 0 }, strength: -0.007 },
        gnarliness: { 0: 0.054348, 1: 0.065217, 2: 0.05, 3: 0.09 },
        length: { 0: 10.958696, 1: 21.817391, 2: 13.130435, 3: 5.529348 },
        radius: { 0: 0.579348, 1: 0.952174, 2: 0.68587, 3: 0.73913 },
        sections: { 0: 4, 1: 3, 2: 3, 3: 10 },
        segments: { 0: 3, 1: 3, 2: 3, 3: 3 },
        start: { 1: 0.141304, 2: 0.293478, 3: 0 },
        taper: { 0: 0.7, 1: 0.7, 2: 0.7, 3: 0.7 },
        twist: { 0: 0.3, 1: -0.032609, 2: 0, 3: 0 },
    },
    leaves: { billboard: 'double', angle: 54, count: 3, start: 0.152174, size: 3.043478, sizeVariance: 0.456522, layer: 1 },
};
export const EZ_BUSHES = [EZ_BUSH_1, EZ_BUSH_2, EZ_BUSH_3];

// A tree away from the path is grown from a lighter preset: a share of the
// leaves, each larger so the crown covers as much, on fewer branches of half
// the sections. At the game's 200-odd lines such a tree is a few dozen pixels tall.
// Shares of the leaves by cells from the nearest open cell: 1 or less, 2, more.
export const EZ_DETAIL = [1, 0.35, 0.12];
// Vertices in the mesh so far below which a tree may keep each level of
// detail: past the first it is grown at most at the second, and so on.
export const EZ_BUDGET = [350_000, 500_000];
// Each preset's far versions, by share. Keyed by the preset itself: presets
// share leaf layers (Bush 3 wears the pine's needles), so a layer is no key.
const ezFarPresets = new Map();
export function ezFar(preset, share) {
    let byShare = ezFarPresets.get(preset);
    if (!byShare) ezFarPresets.set(preset, byShare = new Map());
    if (!byShare.has(share)) {
        const halve = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.max(1, Math.ceil(v / 2))]));
        byShare.set(share, {
            ...preset,
            branch: {
                ...preset.branch,
                // the trunk's own branches thin too (a pine's 82 most of all)
                children: { ...preset.branch.children,
                    0: Math.max(3, Math.round(preset.branch.children[0] * Math.sqrt(share))) },
                sections: halve(preset.branch.sections),
                segments: Object.fromEntries(Object.entries(preset.branch.segments).map(([k, v]) => [k, Math.max(3, Math.ceil(v / 2))])),
            },
            leaves: {
                ...preset.leaves,
                count: Math.max(2, Math.round(preset.leaves.count * share)),
                size: preset.leaves.size / Math.sqrt(share),
            },
        });
    }
    return byShare.get(share);
}
