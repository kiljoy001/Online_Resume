// Vaultfall 3D render regression test.
//
// Starts a run in Chromium with a working WebGPU (Vulkan flags),
// enters town, then checks that the 3D view (#gpu) actually
// presents lit pixels and that no WebGPU validation errors fired.
// This fails when a render pipeline's layout demands a bind group
// the pass never sets: every frame is invalid and the view is black.
//
// Usage:
//   node test_vault_3d.mjs [URL]
// Default URL: https://scottjguyton.dev/vault/
import { createRequire } from 'node:module';

let chromium = null;
for (const name of [process.env.PLAYWRIGHT_MODULE, 'playwright',
    'playwright-core'].filter(Boolean)) {
    try {
        ({ chromium } = await import(name));
        if (chromium) break;
    } catch { /* try next */ }
}
if (!chromium) {
    const require = createRequire(import.meta.url);
    ({ chromium } = require(process.env.PLAYWRIGHT_MODULE ||
        '/home/scott/Repo/halatha/node_modules/playwright'));
}
if (!chromium) {
    console.error('FAIL: no Playwright module available');
    process.exit(2);
}

const url = process.argv[2] || 'https://scottjguyton.dev/vault/';
const browser = await chromium.launch({
    args: ['--enable-unsafe-webgpu', '--use-angle=vulkan',
        '--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan',
        '--disable-vulkan-surface', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
const validation = [];
page.on('console', m => {
    if (m.text().includes('WebGPU validation') ||
        m.text().includes('uncaught WebGPU'))
        validation.push(m.text().slice(0, 200));
});
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(10000);
await page.mouse.click(515, 470); // new run
await page.waitForTimeout(2500);
await page.mouse.click(890, 677); // begin
await page.waitForTimeout(5000);

// Count lit pixels in the 3D region (left two thirds) of a real
// screenshot: drawImage on a WebGPU canvas reads back blank, but
// the composited page shows the truth.
const shot = await page.screenshot({ path: '/tmp/vault_3d_test.png' });
const result = await page.evaluate(async (b64) => {
    const img = new Image();
    await new Promise((ok, bad) => {
        img.onload = ok; img.onerror = bad;
        img.src = 'data:image/png;base64,' + b64;
    });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const w = Math.floor(c.width * 0.62), h = c.height;
    const d = ctx.getImageData(0, 0, w, h).data;
    let lit = 0, sampled = 0;
    for (let i = 0; i < d.length; i += 4096) {
        sampled++;
        if (d[i] + d[i + 1] + d[i + 2] > 30) lit++;
    }
    return { lit, sampled,
             draw9: window.draw9gpu ? window.draw9gpu.stats() : null,
             wgpuRunning: window.__wgpu ? !!window.__wgpu.running : false };
}, shot.toString('base64'));
await browser.close();

console.log('draw9:', JSON.stringify(result.draw9));
console.log(`3d lit samples: ${result.lit}/${result.sampled}`);
console.log(`validation errors: ${validation.length}`);
for (const v of validation.slice(0, 3)) console.log(' ', v);
if (!result.wgpuRunning) { console.log('FAIL: 3d renderer not running'); process.exit(1); }
if (validation.length > 0) { console.log('FAIL: WebGPU validation errors'); process.exit(1); }
if (result.lit < 20) { console.log('FAIL: 3d view is black'); process.exit(1); }
console.log('PASS');
