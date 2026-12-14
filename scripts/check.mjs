// Behaviour checks in a real browser: fallback, reduced motion, audio gating,
// resize/pixel ratio and narrow-screen overflow. Usage: node scripts/check.mjs [url]
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:4173/';
const gl = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--in-process-gpu'];
const results = {};
const ok = (name, pass, detail = '') => { results[name] = pass ? 'pass' : `FAIL ${detail}`; };

// 1. No WebGL → readable message.
{
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-webgl', '--disable-3d-apis'] });
  const p = await b.newPage();
  await p.goto(url);
  await p.waitForTimeout(800);
  ok('webgl-fallback', await p.isVisible('#fallback'));
  await b.close();
}

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: gl });
// 2. Reduced motion: the camera must not move on its own while idle.
{
  const ctx = await b.newContext({ viewport: { width: 1000, height: 700 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => {
    window.__audioContexts = 0;
    const Orig = window.AudioContext;
    window.AudioContext = class extends Orig { constructor(...a) { super(...a); window.__audioContexts++; } };
  });
  const p = await ctx.newPage();
  await p.goto(url + '?quality=low');
  await p.waitForFunction(() => window.__canyon?.ready, null, { timeout: 120000 });
  const pos = () => p.evaluate(() => window.__canyon.camera.position.toArray().map(v => +v.toFixed(3)));
  const a = await pos();
  await p.waitForTimeout(9000);
  const c = await pos();
  ok('reduced-motion-no-auto-camera', JSON.stringify(a) === JSON.stringify(c), `${a} -> ${c}`);
  ok('reduced-motion-tour-disabled', await p.isDisabled('#tour'));
  // 3. Sound only after a deliberate click.
  ok('no-audio-before-click', (await p.evaluate(() => window.__audioContexts)) === 0);
  await p.click('#sound');
  await p.waitForTimeout(300);
  ok('audio-after-click', (await p.evaluate(() => window.__audioContexts)) === 1);
  // 4. Resize updates size and pixel ratio.
  await p.setViewportSize({ width: 640, height: 480 });
  await p.waitForFunction(() => window.__canyon.renderer.domElement.width !== 1000, null, { timeout: 15000 }).catch(() => {});
  const s1 = await p.evaluate(() => { const r = window.__canyon.renderer; return { w: r.domElement.width, pr: r.getPixelRatio() }; });
  ok('resize-updates-canvas', s1.w === Math.round(640 * s1.pr), JSON.stringify(s1));
  await ctx.close();
}
// 5. 390 px phone: no horizontal overflow with the panel open or closed; pixel ratio capped on low.
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(url);
  await p.waitForFunction(() => window.__canyon?.ready, null, { timeout: 120000 });
  const overflow = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok('mobile-no-overflow-closed', (await overflow()) === 0);
  await p.click('#panel-toggle');
  await p.waitForTimeout(300);
  ok('mobile-no-overflow-open', (await overflow()) === 0);
  const panel = await p.evaluate(() => { const r = document.getElementById('panel').getBoundingClientRect(); return { left: r.left, right: r.right }; });
  ok('mobile-panel-inside', panel.left >= 0 && panel.right <= 390, JSON.stringify(panel));
  ok('mobile-starts-low', (await p.evaluate(() => window.__canyon.quality())) === 'low');
  ok('mobile-pixel-ratio-capped', (await p.evaluate(() => window.__canyon.renderer.getPixelRatio())) === 1);
  await ctx.close();
}
await b.close();
console.log(JSON.stringify(results, null, 2));
if (Object.values(results).some(v => v !== 'pass')) process.exitCode = 1;
