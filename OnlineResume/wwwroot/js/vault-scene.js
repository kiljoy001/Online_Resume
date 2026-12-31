/*
 * The scene text Vaultfall writes, made into the record webgpuScene.setScene
 * takes: what Draw9Scene.cs and VaultGame.razor do for the C# machine.
 */
const int = (s) => /^[+-]?\d+$/.test(s) && Math.abs(Number(s)) < 2 ** 31 ? Number(s) : null;
const milli = (s) => (int(s) ?? 0) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const slug = (s) => s.length <= 32 && /^[a-z-]+$/.test(s);
const MAX_PLACES = 64;
const MAX_LEVELS = 10;

export function newScene() {
    return {
        kind: "dungeon", mapW: 0, mapH: 0, map: [], mapRow: 0,
        dropKind: "", drop: [], dropRow: 0, leaks: [], party: [], hp: [0, 0], odds: -1,
        burden: "", town: "", places: [], levels: [],
        camera: [0, 1.6, 1.5, 0, -0.02],
        light: [-1.8, 2.3, -4, 1, 0.55, 0.2, 2.9],
    };
}

/* Apply one write; true if it changed anything. */
export function applyScene(s, text) {
    let changed = false;
    for (const raw of text.split("\n")) {
        const p = raw.trim().split(/\s+/);
        const n = p.length;
        if (p[0] === "kind" && n >= 2) {
            const kind = p[1].toLowerCase();
            changed ||= kind !== s.kind;
            // A write starts with its kind, so what lasts one write starts over.
            Object.assign(s, { kind, leaks: [], party: [], hp: [0, 0], odds: -1, burden: "", town: "", places: [], levels: [] });
        } else if (p[0] === "party" && n >= 2) {
            s.party = p.slice(1).map((t) => t.toLowerCase());
            changed = true;
        } else if (p[0] === "hp" && n >= 3) {
            const hp = int(p[1]), max = int(p[2]);
            if (hp !== null && max > 0) {
                s.hp = [clamp(hp, 0, max), max];
                changed = true;
            }
        } else if (p[0] === "odds" && n >= 2) {
            const odds = int(p[1]);
            if (odds !== null) {
                s.odds = clamp(odds, 0, 100);
                changed = true;
            }
        } else if ((p[0] === "burden" || p[0] === "town") && n >= 2) {
            if (slug(p[1])) {
                s[p[0]] = p[1];
                changed = true;
            }
        } else if (p[0] === "place" && n >= 6) {
            const c = p.slice(2, 6).map((v) => (/^\d+$/.test(v) && Number(v) < 256 ? Number(v) : null));
            if (p[1].length <= 32 && /^[a-z0-9:-]+$/.test(p[1]) && !c.includes(null) &&
                c[2] >= c[0] && c[3] >= c[1] && s.places.length < MAX_PLACES) {
                s.places.push([p[1], ...c]);
                changed = true;
            }
        } else if (p[0] === "level" && n >= 7) {
            const c = p.slice(1, 7).map((v) => (/^\d+$/.test(v) && Number(v) <= 96 ? Number(v) : null));
            if (!c.includes(null) && c[2] > 0 && c[3] > 0 && s.levels.length < MAX_LEVELS) {
                s.levels.push(c);
                changed = true;
            }
        } else if (p[0] === "leak" && n >= 3) {
            const x = int(p[1]), z = int(p[2]);
            if (x !== null && z !== null) {
                s.leaks.push([x / 1000, z / 1000]);
                changed = true;
            }
        } else if ((p[0] === "map" || p[0] === "dmap") && n >= 3) {
            const w = int(p[1]), h = int(p[2]);
            if (!(w > 0 && h > 0 && w <= 96 && h <= 96)) continue;
            const rows = new Array(h).fill(null);
            if (p[0] === "map") Object.assign(s, { mapW: w, mapH: h, map: rows, mapRow: 0 });
            else Object.assign(s, { dropKind: (p[3] ?? "").toLowerCase(), drop: rows, dropRow: 0 });
            changed = true;
        } else if (p[0] === "row" && n >= 2 && s.mapRow < s.mapH) {
            s.map[s.mapRow++] = p[1];
            changed = true;
        } else if (p[0] === "drow" && n >= 2 && s.dropRow < s.drop.length) {
            s.drop[s.dropRow++] = p[1];
            changed = true;
        } else if (p[0] === "camera" && n >= 6) {
            const [x, y, z, yaw, pitch] = p.slice(1, 6).map(milli);
            const c = [clamp(x, -64, 64), clamp(y, 0, 40), clamp(z, -64, 64),
                clamp(yaw, -6.3, 6.3), clamp(pitch, -1.2, 1.2)];
            changed ||= c.some((v, i) => v !== s.camera[i]);
            s.camera = c;
        } else if (p[0] === "light" && n >= 8) {
            const v = p.slice(1, 8).map(milli);
            const l = [...v.slice(0, 3).map((a) => clamp(a, -100, 100)),
                ...v.slice(3, 6).map((a) => clamp(a, 0, 4)), clamp(v[6], 0, 20)];
            changed ||= l.some((a, i) => a !== s.light[i]);
            s.light = l;
        }
    }
    return changed;
}

/* The record for the renderer.  A map goes only when it is not the last one sent. */
export function sceneRecord(s, sent) {
    const key = s.map.length ? s.kind + "|" + s.map.join("|") : "";
    const dkey = s.drop.length ? s.dropKind + "|" + s.drop.join("|") : "";
    const map = key !== "" && key !== sent.map ? [...s.map] : null;
    const drop = dkey !== "" && dkey !== sent.drop ? [...s.drop] : null;
    if (map) sent.map = key;
    if (drop) sent.drop = dkey;
    return {
        kind: s.kind, map, drop, dropKind: s.dropKind,
        leaks: s.leaks.map((l) => [...l]), party: [...s.party], hp: [...s.hp], odds: s.odds,
        burden: s.burden, town: s.town, places: s.places.map((p) => [...p]), levels: s.levels.map((l) => [...l]),
        mapW: s.mapW, mapH: s.mapH, camera: [...s.camera], light: [...s.light],
    };
}
