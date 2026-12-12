// Vaultfall render regression test.
//
// Loads the vault page in Chromium with WebGPU enabled, waits for
// the game to boot, then checks that the presented frame is not
// black and that the HUD reports draw commands. This fails when
// the WebGPU presenter loses its device and never falls back.
//
// Usage:
//   node test_vault_render.mjs [URL]
// Default URL: https://scottjguyton.dev/vault/
// Needs a Playwright Chromium install (playwright or playwright-core
// resolvable, or $PLAYWRIGHT_MODULE set to a module path).
import { createRequire } from 'node:module';

let chromium = null;
const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright',
    'playwright-core'].filter(Boolean);
for (const name of candidates) {
    try {
        ({ chromium } = await import(name));
        if (chromium) break;
    } catch { /* try next */ }
}
if (!chromium) {
    try {
        const require = createRequire(import.meta.url);
        ({ chromium } = require(process.env.PLAYWRIGHT_MODULE ||
            '/home/scott/Repo/halatha/node_modules/playwright'));
    } catch { /* fall through */ }
}
if (!chromium) {
    console.error('FAIL: no Playwright module available');
    process.exit(2);
}

const url = process.argv[2] || 'https://scottjguyton.dev/vault/';
const browser = await chromium.launch({
    args: ['--enable-unsafe-webgpu', '--use-angle=swiftshader-webgpu',
        '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message.slice(0, 160)));
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(15000);

const result = await page.evaluate(() => {
    const hud = document.querySelector('.vault-hud span');
    const frame = document.querySelector('.vault-frame');
    const out = document.createElement('canvas');
    out.width = 1024; out.height = 600;
    const ctx = out.getContext('2d');
    let lit = 0, sampled = 0;
    if (frame) {
        for (const c of frame.querySelectorAll('canvas')) {
            try { ctx.drawImage(c, 0, 0, out.width, out.height); } catch { }
        }
        const d = ctx.getImageData(0, 0, out.width, out.height).data;
        for (let i = 0; i < d.length; i += 4096) {
            sampled++;
            if (d[i] + d[i + 1] + d[i + 2] > 30) lit++;
        }
    }
    return { hud: hud ? hud.textContent : '', lit, sampled,
             draw9: window.draw9gpu ? window.draw9gpu.stats() : null };
});
await browser.close();

console.log('hud:', result.hud);
console.log('draw9:', JSON.stringify(result.draw9));
console.log(`lit samples: ${result.lit}/${result.sampled}`);
const booted = /commands=\d+/.test(result.hud);
if (!booted) { console.log('FAIL: game did not boot (no draw commands)'); process.exit(1); }
if (result.lit < 20) { console.log('FAIL: presented frame is black'); process.exit(1); }
console.log('PASS');
