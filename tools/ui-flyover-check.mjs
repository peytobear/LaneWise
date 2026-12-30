// Frames from around the main page's 3D highway flyover, light and dark, plus timing.
// node tools/ui-flyover-check.mjs <outdir>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'shots'; mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errs = [];
const when = { light: null, dark: null, golden: '2026-12-29T23:40:00Z', night: '2026-12-30T05:00:00Z' };
for (const scheme of (process.argv[3] ?? 'light,dark,golden,night').split(',')) {
  const p = await b.newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme === 'dark' ? 'dark' : 'light' }]);
  const t0 = Date.now();
  await p.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelector('#road-scene.ready canvas'), { timeout: 30000 });
  console.log(scheme, 'flyover ready after', Date.now() - t0, 'ms');
  if (when[scheme]) { await p.evaluate((iso) => window.lanewise.flyAt(iso), when[scheme]); await sleep(500); }
  const stops = scheme !== 'dark' ? [0, 0.08, 0.17, 0.24, 0.33, 0.43, 0.55, 0.66, 0.74, 0.86] : [0.05, 0.24, 0.66];
  for (const u of stops) {
    await p.evaluate((u) => window.lanewise.flySeek(u), u);
    await sleep(250);
    await p.screenshot({ path: `${out}/${scheme}-${String(Math.round(u * 100)).padStart(2, '0')}.png` });
  }
  // fps check while running
  const fps = await p.evaluate(() => new Promise((res) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else res(Math.round(n / 2)); }; requestAnimationFrame(f); }));
  await p.focus('#search'); await sleep(600);
  console.log(scheme, 'raf fps (headless software GL):', fps, '| opacity while searching:', await p.$eval('#road-scene', (e) => getComputedStyle(e).opacity));
  await p.close();
}
console.log('errors:', errs.length ? errs : 'none');
await b.close();
