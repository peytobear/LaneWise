// Real route, simulated drive: screenshots of the sun-driven sky at several times of day,
// and the speed / speed-limit gauge.   node tools/ui-sky-check.mjs <outdir>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'shots'; mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await b.defaultBrowserContext().overridePermissions('http://127.0.0.1:5173', ['geolocation']);
const p = await b.newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const scheme = process.argv[3] ?? 'light';
await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await p.setGeolocation({ latitude: 47.6101, longitude: -122.2015, accuracy: 10 });
await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle2' });
await p.type('#search', 'Redmond Town Center', { delay: 30 });
await sleep(2500);
await p.evaluate(() => document.querySelector('#results li button.main')?.click());
await p.waitForFunction(() => document.querySelectorAll('#route-options li').length > 0, { timeout: 60000 });
await sleep(6000); // let lane/speed-limit enrichment arrive
await p.click('#btn-simulate');
for (let i = 0; i < 2; i++) await p.click('#btn-sim-speed'); // 4x
const gauge = () => p.evaluate(() => ({ speed: document.querySelector('#st-speed').textContent, limit: document.querySelector('#limit').hidden ? null : document.querySelector('#limit-val').textContent, cls: document.querySelector('#speedo').className, p: document.querySelector('#speedo').style.getPropertyValue('--p'), sky: document.documentElement.dataset.sky }));
const seen = [];
for (let t = 0; t < 40; t++) { await sleep(1000); const g = await gauge(); seen.push(`${g.speed}/${g.limit ?? '-'}${g.cls.includes('over') ? '!' : ''}`); if (t === 8) await p.screenshot({ path: `${out}/${scheme}-limit.png` }); }
console.log('speed/limit each second:', seen.join(' '));
// Seattle times (UTC): noon, golden, sunset, blue hour, night
const times = { noon: '2026-12-29T20:10:00Z', golden: '2026-12-29T23:35:00Z', sunset: '2026-12-30T00:22:00Z', dusk: '2026-12-30T00:50:00Z', night: '2026-12-30T04:00:00Z', sunrise: '2026-12-29T15:55:00Z' };
await p.click('#btn-sim-pause');
for (const [name, iso] of Object.entries(times)) {
  await p.evaluate((iso) => window.lanewise.skyAt(iso), iso);
  await sleep(1500);
  await p.screenshot({ path: `${out}/${scheme}-sky-${name}.png` });
  console.log(name, (await gauge()).sky);
}
// force an over-limit look for the screenshot
await p.evaluate(() => { const s = document.querySelector('#st-speed'); });
console.log('errors:', errs.length ? errs : 'none');
await b.close();
