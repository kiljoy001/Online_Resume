// Lightweight 2D HUD overlay for floating JRPG damage & heal numbers.
// Projects 3D battle world coordinates into screen space and stays completely idle when empty.

// Who in the town can be talked to and is in sight: within SIGHT cells of
// (cx, cz), both in cells, with no wall between.  places are the scene's.
export const SIGHT = 6;
export function talkMarks(places, rows, cx, cz) {
    const out = [];
    for (const [name, x, y] of places || []) {
        if (!String(name).startsWith("npc:")) continue;
        const px = x + 0.5, pz = y + 0.5, d = Math.hypot(px - cx, pz - cz);
        if (d > SIGHT) continue;
        let clear = true;
        for (let t = 0.2; t < d && clear; t += 0.2) {
            const ch = (rows[Math.floor(cz + (pz - cz) * t / d)] || "")[Math.floor(cx + (px - cx) * t / d)];
            clear = ch !== undefined && ch !== "#";
        }
        if (clear) out.push({ x: px, z: pz, d });
    }
    return out;
}

// A speech mark, in the scene's own big pixels: # ink, o paper.
const BUBBLE = [
    " ######### ",
    "#ooooooooo#",
    "#ooooooooo#",
    "#oo#o#o#oo#",
    "#ooooooooo#",
    "#ooooooooo#",
    " ###oo#### ",
    "   #o#     ",
    "   ##      ",
];

// How hard a blow of n is felt, 0 to 1, beside those of the fight so far, whose
// going rate `usual` is kept in; a kill is always felt, the last one most.
export function weigh(seen, n, { fell = false, last = false } = {}) {
    const usual = seen.usual || n || 1;
    const force = Math.max(0.1, Math.min(1, (n / usual - 0.4) / 1.6));
    if (n > 0) seen.usual = usual * 0.75 + n * 0.25;
    return last ? 1 : fell ? Math.max(0.8, force) : force;
}

// How far in the view is pushed, 0 to 1, age seconds after a blow: in at once,
// and let back slowly.
export function punch(age, seconds = 0.38) {
    if (!(age >= 0) || age >= seconds) return 0;
    const u = age / seconds;
    return u < 0.12 ? u / 0.12 : Math.pow(1 - (u - 0.12) / 0.88, 2);
}

// Who has asked their machine for less movement is spared the shaking, the
// flashes and the wipe.
export const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const WIPE_SECONDS = 0.55, HURT_SECONDS = 0.45, MAX_SPARKS = 220;

export function createBattleOverlay(gpuCanvas) {
    const host = gpuCanvas && gpuCanvas.parentElement;
    if (!host) {
        return {
            resize() {},
            spawnDamage() {},
            spawnHeal() {},
            spawnMiss() {},
            burst() {},
            hurt() {},
            wipe() {},
            render() {},
            clear() {},
        };
    }

    const el = document.createElement("canvas");
    el.className = "vault-fx-overlay";
    el.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;";
    host.appendChild(el);
    const ctx = el.getContext("2d");

    const floaters = [], sparks = [];
    let hurtAge = HURT_SECONDS, hurtForce = 0, wipeAge = WIPE_SECONDS;
    let dirty = false;
    let width = 1;
    let height = 1;
    let dpr = 1;

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cw = Math.max(1, Math.floor(gpuCanvas.clientWidth * dpr));
        const ch = Math.max(1, Math.floor(gpuCanvas.clientHeight * dpr));
        if (cw === width && ch === height) return;
        width = cw;
        height = ch;
        el.width = cw;
        el.height = ch;
    }

    function project(wx, wy, wz, viewProj) {
        if (!viewProj) return { x: width * 0.5, y: height * 0.42 };
        const cx = viewProj[0] * wx + viewProj[4] * wy + viewProj[8] * wz + viewProj[12];
        const cy = viewProj[1] * wx + viewProj[5] * wy + viewProj[9] * wz + viewProj[13];
        const cw = viewProj[3] * wx + viewProj[7] * wy + viewProj[11] * wz + viewProj[15];
        if (Math.abs(cw) < 1e-4) return { x: width * 0.5, y: height * 0.42 };
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        return {
            x: (ndcX * 0.5 + 0.5) * width,
            y: (0.5 - ndcY * 0.5) * height,
        };
    }

    function spawnDamage(amount, worldX, worldY = 1.65, worldZ = -1.15, ftype = 1, force = 0.3) {
        if (!amount || amount <= 0) return;
        const fill = ftype === 8 ? "#ffd966"
            : ftype === 2 ? "#ff8c42"
            : ftype === 3 ? "#d48cff"
            : force > 0.6 ? "#ffd45e"
            : "#fff3d6";
        const glow = ftype === 8 ? "rgba(186,104,255,0.85)"
            : ftype === 2 ? "rgba(255,80,20,0.85)"
            : ftype === 3 ? "rgba(160,80,255,0.85)"
            : "rgba(255,190,80,0.75)";
        floaters.push({
            text: `-${amount}`,
            wx: worldX + (Math.random() - 0.5) * 0.22,
            wy: worldY,
            wz: worldZ,
            screenFixed: false,
            age: 0,
            life: 1.08,
            risePx: 72 * dpr,
            fill,
            glow,
            size: (24 + 26 * force) * dpr,
            slam: force,
        });
        dirty = true;
    }

    function spawnMiss(worldX, worldY = 2.0, worldZ = -1.15) {
        floaters.push({ text: "MISS", wx: worldX, wy: worldY, wz: worldZ, screenFixed: false, age: 0, life: 0.8,
            risePx: 34 * dpr, driftPx: 46 * dpr, fill: "#b9c4d6", glow: "rgba(90,110,150,0.6)", size: 22 * dpr });
        dirty = true;
    }

    // Sparks thrown from a place in the world: `up` for how much they rise
    // rather than fly apart, and `fall` for how they are pulled down again.
    function burst(wx, wy, wz, { n = 16, colours = ["#fff3d6", "#ffb347"], force = 0.5, up = 0.4, fall = 1, life = 0.5, wide = 0 } = {}) {
        for (let i = 0; i < n && sparks.length < MAX_SPARKS; i++) {
            const a = Math.random() * Math.PI * 2, v = (0.25 + Math.random() * 0.75) * (0.35 + force * 0.65);
            sparks.push({ wx: wx + (Math.random() - 0.5) * wide, wy: wy + (Math.random() - 0.5) * wide, wz, x: 0, y: 0,
                vx: Math.cos(a) * v, vy: Math.sin(a) * v * (1 - up) - up * (0.4 + Math.random() * 0.6) * (0.5 + force * 0.5),
                fall, age: 0, life: life * (0.6 + Math.random() * 0.7), big: Math.random() < 0.25 + force * 0.3,
                colour: colours[Math.floor(Math.random() * colours.length)] });
        }
        dirty = true;
    }

    // The party is struck: the edges of the view go red.
    function hurt(force) {
        if (calm()) return;
        hurtAge = 0;
        hurtForce = Math.max(0.25, Math.min(1, force));
    }

    // A fight begins: the dark over the view draws apart in bars.
    function wipe() {
        if (!calm()) wipeAge = 0;
    }

    function drawSparks(dt, viewProj) {
        const px = Math.max(1, Math.round(height / 240));
        for (let i = sparks.length - 1; i >= 0; i--) {
            const s = sparks[i];
            s.age += dt;
            if (s.age >= s.life) { sparks.splice(i, 1); continue; }
            s.x += s.vx * dt * height;
            s.y += s.vy * dt * height;
            s.vy += s.fall * 1.5 * dt;
            s.vx *= 1 - 1.6 * dt;
            const at = project(s.wx, s.wy, s.wz, viewProj), left = 1 - s.age / s.life;
            const size = px * (s.big && left > 0.45 ? 3 : left > 0.25 ? 2 : 1);
            ctx.fillStyle = left > 0.8 ? "#ffffff" : s.colour;
            ctx.fillRect(Math.round((at.x + s.x) / px) * px, Math.round((at.y + s.y) / px) * px, size, size);
        }
    }

    function drawHurt(dt) {
        hurtAge += dt;
        const left = 1 - hurtAge / HURT_SECONDS;
        if (left <= 0) return;
        const g = ctx.createRadialGradient(width / 2, height / 2, height * 0.32, width / 2, height / 2, Math.max(width, height) * 0.62);
        g.addColorStop(0, "rgba(150,0,0,0)");
        g.addColorStop(1, `rgba(190,14,8,${(0.75 * hurtForce * left).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
    }

    function drawWipe(dt) {
        wipeAge = wipeAge + Math.min(dt, 0.05);
        const bars = 12, h = Math.ceil(height / bars);
        ctx.fillStyle = "#08060c";
        for (let i = 0; i < bars; i++) {
            const u = Math.max(0, Math.min(1, (wipeAge / WIPE_SECONDS) * 1.5 - i / bars * 0.5)), gone = u * u * width;
            ctx.fillRect(i % 2 ? gone : -gone, i * h, width, h);
        }
    }

    // Over the one who got it back, or in the middle when it is not said who did.
    function spawnHeal(amount, worldX, worldY = 2.0, worldZ = 2.3) {
        if (!amount || amount <= 0) return;
        if (worldX !== undefined) {
            floaters.push({
                text: `+${amount}`, wx: worldX, wy: worldY, wz: worldZ, screenFixed: false,
                age: 0, life: 1.15, risePx: 64 * dpr, fill: "#6bffb0", glow: "rgba(60,235,140,0.85)", size: 28 * dpr,
            });
            dirty = true;
            return;
        }
        floaters.push({
            text: `+${amount}`,
            sx: 0.50 + (Math.random() - 0.5) * 0.14,
            sy: 0.72,
            screenFixed: true,
            age: 0,
            life: 1.15,
            risePx: 64 * dpr,
            fill: "#6bffb0",
            glow: "rgba(60,235,140,0.85)",
            size: 32 * dpr,
        });
        dirty = true;
    }

    function clear() {
        floaters.length = sparks.length = 0;
        hurtAge = HURT_SECONDS;
        wipeAge = WIPE_SECONDS;
        if (dirty && ctx) {
            ctx.clearRect(0, 0, width, height);
            dirty = false;
        }
    }

    // The bubbles over those who can be talked to, bobbing a pixel.
    let clock = 0;
    function drawMarks(marks, viewProj) {
        const px = Math.max(1, Math.round(height / 240));
        for (const m of marks) {
            if (viewProj[3] * m.wx + viewProj[7] * m.wy + viewProj[11] * m.wz + viewProj[15] < 0.2) continue;
            const pt = project(m.wx, m.wy, m.wz, viewProj);
            const bob = Math.floor(clock * 2 + m.wx) % 2;
            const x0 = (Math.round(pt.x / px) - 5) * px;
            const y0 = Math.max(px * 2, (Math.round(pt.y / px) - BUBBLE.length - bob) * px);
            BUBBLE.forEach((line, j) => {
                for (let i = 0; i < line.length; i++) {
                    if (line[i] === " ") continue;
                    ctx.fillStyle = line[i] === "#" ? "#181420" : "#ffe9a8";
                    ctx.fillRect(x0 + i * px, y0 + j * px, px, px);
                }
            });
        }
    }

    function render(dt, viewProj, marks = []) {
        if (!ctx) return;
        clock += dt;
        const still = sparks.length === 0 && hurtAge >= HURT_SECONDS && wipeAge >= WIPE_SECONDS;
        if (still && floaters.length === 0 && marks.length > 0 && viewProj) {
            ctx.clearRect(0, 0, width, height);
            drawMarks(marks, viewProj);
            dirty = true;
            return;
        }
        if (still && floaters.length === 0) {
            if (dirty) {
                ctx.clearRect(0, 0, width, height);
                dirty = false;
            }
            return;
        }

        ctx.clearRect(0, 0, width, height);
        if (hurtAge < HURT_SECONDS) drawHurt(dt);
        drawSparks(dt, viewProj);
        if (marks.length > 0 && viewProj) drawMarks(marks, viewProj);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        for (let i = floaters.length - 1; i >= 0; i--) {
            const f = floaters[i];
            f.age += dt;
            if (f.age >= f.life) {
                floaters.splice(i, 1);
                continue;
            }
            const u = f.age / f.life;
            // Snappy JRPG pop-in bounce + smooth float upward + soft fade out
            // The harder the blow, the larger its number comes down.
            const pop = f.slam > 0.5 && u < 0.16 ? 1 + (1 - u / 0.16) * 1.6 * f.slam
                : f.slam > 0.5 ? 1
                : u < 0.14 ? 0.55 + (u / 0.14) * 0.68
                : u < 0.28 ? 1.23 - ((u - 0.14) / 0.14) * 0.23
                : 1.0;
            const alpha = u > 0.66 ? Math.max(0, 1 - (u - 0.66) / 0.34) : 1.0;
            const lift = (1 - Math.pow(1 - Math.min(1, u * 1.15), 2.2)) * f.risePx;

            const pt = f.screenFixed
                ? { x: f.sx * width, y: f.sy * height }
                : project(f.wx, f.wy, f.wz, viewProj);

            const x = Math.max(48 * dpr, Math.min(width - 48 * dpr, pt.x + (f.driftPx || 0) * u));
            const y = Math.max(36 * dpr, Math.min(height - 32 * dpr, pt.y - lift));

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(x, y);
            ctx.scale(pop, pop);
            ctx.font = `900 ${Math.round(f.size)}px "Cinzel", "Georgia", serif`;
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(4, 5 * dpr);
            ctx.strokeStyle = "rgba(12, 8, 18, 0.92)";
            ctx.shadowColor = f.glow;
            ctx.shadowBlur = 12 * dpr;
            ctx.strokeText(f.text, 0, 0);
            ctx.fillStyle = f.fill;
            ctx.fillText(f.text, 0, 0);
            ctx.restore();
        }
        if (wipeAge < WIPE_SECONDS) drawWipe(dt);
        dirty = true;
    }

    resize();
    return { resize, spawnDamage, spawnHeal, spawnMiss, burst, hurt, wipe, render, clear };
}
