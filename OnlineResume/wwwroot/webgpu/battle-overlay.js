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

export function createBattleOverlay(gpuCanvas) {
    const host = gpuCanvas && gpuCanvas.parentElement;
    if (!host) {
        return {
            resize() {},
            spawnDamage() {},
            spawnHeal() {},
            render() {},
            clear() {},
        };
    }

    const el = document.createElement("canvas");
    el.className = "vault-fx-overlay";
    el.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;";
    host.appendChild(el);
    const ctx = el.getContext("2d");

    const floaters = [];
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

    function spawnDamage(amount, worldX, worldY = 1.65, worldZ = -1.15, ftype = 1) {
        if (!amount || amount <= 0) return;
        const isBig = amount >= 28;
        const fill = ftype === 8 ? "#ffd966"
            : ftype === 2 ? "#ff8c42"
            : ftype === 3 ? "#d48cff"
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
            size: (isBig ? 36 : 30) * dpr,
        });
        dirty = true;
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
        floaters.length = 0;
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
        if (floaters.length === 0 && marks.length > 0 && viewProj) {
            ctx.clearRect(0, 0, width, height);
            drawMarks(marks, viewProj);
            dirty = true;
            return;
        }
        if (floaters.length === 0) {
            if (dirty) {
                ctx.clearRect(0, 0, width, height);
                dirty = false;
            }
            return;
        }

        ctx.clearRect(0, 0, width, height);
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
            const pop = u < 0.14 ? 0.55 + (u / 0.14) * 0.68
                : u < 0.28 ? 1.23 - ((u - 0.14) / 0.14) * 0.23
                : 1.0;
            const alpha = u > 0.66 ? Math.max(0, 1 - (u - 0.66) / 0.34) : 1.0;
            const lift = (1 - Math.pow(1 - Math.min(1, u * 1.15), 2.2)) * f.risePx;

            const pt = f.screenFixed
                ? { x: f.sx * width, y: f.sy * height }
                : project(f.wx, f.wy, f.wz, viewProj);

            const x = Math.max(48 * dpr, Math.min(width - 48 * dpr, pt.x));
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
        dirty = true;
    }

    resize();
    return { resize, spawnDamage, spawnHeal, render, clear };
}
