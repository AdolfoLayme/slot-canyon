// Renders the built page in headless Chromium and saves captures.
// Usage: node scripts/capture.mjs [url] [outDir]   (CHROME_PATH=... to pick a browser)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:4173/';
const out = process.argv[3] || 'captures';
fs.mkdirSync(out, { recursive: true });
const shots = (process.env.SHOTS || 'morning:0.1,noon:0.46,dusk:0.96').split(',').map(s => { const [name, t] = s.split(':'); return { name, t: Number(t) }; });
const viewports = (process.env.VIEWPORTS || '1440x900,390x844').split(',').map(v => { const [w, h] = v.split('x').map(Number); return { width: w, height: h }; });
const z = Number(process.env.Z || 48);
const look = (process.env.LOOK || '0.3,1.15').split(',').map(Number);
const settle = Number(process.env.FRAMES || 16);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--in-process-gpu'],
});
const report = [];
for (const viewport of viewports) {
  const mobile = viewport.width < 640;
  const context = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  const q = process.env.QUALITY || (mobile ? 'low' : 'medium');
  await page.goto(`${url}?capture&tour=0&quality=${q}&z=${z}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__canyon?.ready, null, { timeout: 120000 });
  for (const shot of shots) {
    await page.evaluate(([t, z, yaw, pitch]) => { window.__canyon.setTime(t); window.__canyon.goToZ(z); window.__canyon.look(yaw, pitch); }, [shot.t, z, look[0], look[1]]);
    // Let the dense mesh arrive, then give the fog history and the meter time to settle.
    await page.waitForFunction(() => window.__canyon.terrain.settled, null, { timeout: 300000 });
    const start = await page.evaluate(() => window.__canyon.frames);
    await page.waitForFunction(([s, n]) => window.__canyon.frames > s + n, [start, settle], { timeout: 600000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__canyon.freeze(true));
    const file = path.join(out, `${shot.name}-${viewport.width}.png`);
    await page.screenshot({ path: file, timeout: 300000 });
    const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bw: document.body.scrollWidth }));
    report.push({ file, ...overflow, fps: await page.evaluate(() => window.__canyon.fps) });
    await page.evaluate(() => window.__canyon.freeze(false));
  }
  if (errors.length) report.push({ viewport: viewport.width, errors: [...new Set(errors)].slice(0, 10) });
  await context.close();
}
await browser.close();
console.log(JSON.stringify(report, null, 2));
