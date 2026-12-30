// Frames of the main page's fly-in intro and road scene, light and dark.
// node tools/ui-intro-check.mjs <outdir>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'shots'; mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await b.defaultBrowserContext().overridePermissions('http://127.0.0.1:5173', ['geolocation']);
const errs = [];
for (const scheme of ['light', 'dark']) {
  const p = await b.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
  await p.setGeolocation({ latitude: 47.6101, longitude: -122.2015, accuracy: 10 });
  await p.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  const frames = [];
  for (let i = 0; i < 14; i++) {
    const t = Date.now() - t0;
    await p.screenshot({ path: `${out}/${scheme}-${String(i).padStart(2, '0')}.png`, clip: { x: 0, y: 0, width: 390, height: 170 } });
    frames.push(t);
    const dirt = await p.evaluate(() => document.querySelectorAll('.dirt').length);
    if (dirt) frames[frames.length - 1] += `(dirt ${dirt})`;
  }
  console.log(scheme, 'frames at ms:', frames.join(' '));
  await new Promise((r) => setTimeout(r, 1500));
  await p.screenshot({ path: `${out}/${scheme}-full.png` });
  const state = await p.evaluate(() => ({
    flyingLeft: document.querySelectorAll('.fly-in').length,
    layer: !!document.querySelector('.dirt-layer'),
    flyover: !!document.querySelector('#road-scene.ready canvas'),
    searchBox: Math.round(document.querySelector('#search').getBoundingClientRect().left),
  }));
  console.log(scheme, JSON.stringify(state));
  await p.focus('#search'); await new Promise((r) => setTimeout(r, 600));
  console.log(scheme, 'scene opacity while searching:', await p.$eval('#road-scene', (e) => getComputedStyle(e).opacity));
  await p.close();
}
// Reduce Motion: no fly-in, flyover shows a still frame.
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844 });
await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 2500));
console.log('reduce motion:', JSON.stringify(await p.evaluate(() => ({ flying: document.querySelectorAll('.fly-in').length, flyover: !!document.querySelector('#road-scene.ready canvas') }))));
console.log('errors:', errs.length ? errs : 'none');
await b.close();
