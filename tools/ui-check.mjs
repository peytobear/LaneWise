// Drives the app in headless Chrome on this PC: phone-sized viewport, fake GPS position,
// speech captured instead of played. Screenshots go to the folder given as argv[2].
// Run with the dev server up:  node tools/ui-check.mjs <outdir> [demo|real|dark|all]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'ui-shots';
const which = process.argv[3] ?? 'all';
mkdirSync(out, { recursive: true });
const URL = 'http://127.0.0.1:5173/';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = browser.defaultBrowserContext();
await ctx.overridePermissions(URL, ['geolocation']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage(dark = false) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
  await page.setGeolocation({ latitude: 47.6150, longitude: -122.2010, accuracy: 10 }); // Bellevue, WA
  await page.evaluateOnNewDocument(() => {
    window.__said = [];
    const fake = { speak: (u) => window.__said.push(u.text), cancel() {}, getVoices: () => [], addEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: fake });
  });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  await page.goto(URL, { waitUntil: 'networkidle2' });
  await sleep(1500);
  return page;
}
const text = (page, sel) => page.$eval(sel, (e) => e.innerText).catch(() => '');
const said = (page) => page.evaluate(() => window.__said.splice(0));

if (which === 'demo' || which === 'all') {
  const page = await newPage();
  await page.screenshot({ path: `${out}/1-search.png` });
  await page.evaluate(() => [...document.querySelectorAll('#demos button')][0].click());
  await sleep(1500);
  await page.screenshot({ path: `${out}/2-demo-preview.png` });
  console.log('PREVIEW:', (await text(page, '#route-lanes')).replace(/\n/g, ' | '));
  await page.click('#btn-simulate');
  for (let i = 0; i < 3; i++) await page.click('#btn-sim-speed'); // 8x
  let shot = 3;
  for (let t = 0; t < 40; t++) {
    await sleep(1000);
    const s = await said(page);
    for (const x of s) console.log('SAID:', x.trim() || '(unlock)');
    const adv = await text(page, '#advice-primary');
    const dist = await text(page, '#man-dist');
    if ([2, 8, 14, 20].includes(t)) { await page.screenshot({ path: `${out}/${shot++}-demo-drive-t${t}.png` }); console.log(`t=${t}`, dist, '|', adv, '|', (await text(page, '#advice-details')).replace(/\n/g, ' / ')); }
    if ((await text(page, '#banner')).includes('finished')) { console.log('demo finished at t', t); break; }
  }
  await page.close();
}

if (which === 'real' || which === 'all') {
  const page = await newPage();
  await page.type('#search', 'Redmond Town Center', { delay: 30 });
  await sleep(2500);
  console.log('RESULTS:', (await text(page, '#results')).split('\n').slice(0, 6).join(' | '));
  await page.evaluate(() => document.querySelector('#results li button.main')?.click());
  await page.waitForFunction(() => document.querySelectorAll('#route-options li').length > 0 || /Couldn't/.test(document.querySelector('#route-status')?.textContent ?? ''), { timeout: 60000 });
  await sleep(2500);
  await page.screenshot({ path: `${out}/7-real-preview.png` });
  console.log('OPTIONS:', (await text(page, '#route-options')).replace(/\n/g, ' | '));
  console.log('LANES:', (await text(page, '#route-lanes')).replace(/\n/g, ' | '));
  await page.click('#btn-simulate');
  for (let i = 0; i < 3; i++) await page.click('#btn-sim-speed');
  for (let t = 0; t < 30; t++) {
    await sleep(1000);
    for (const x of await said(page)) console.log('SAID:', x.trim() || '(unlock)');
    if ([6, 20].includes(t)) { await page.screenshot({ path: `${out}/8-real-drive-t${t}.png` }); console.log(`t=${t}`, await text(page, '#man-dist'), await text(page, '#man-road'), '|', await text(page, '#advice-primary')); }
  }
  await page.close();
}

if (which === 'reroute' || which === 'all') {
  const page = await newPage();
  await page.type('#search', 'Bellevue Square', { delay: 30 });
  await sleep(2500);
  await page.evaluate(() => document.querySelector('#results li button.main')?.click());
  await page.waitForFunction(() => document.querySelectorAll('#route-options li').length > 0, { timeout: 60000 });
  await page.click('#btn-simulate');
  await page.click('#btn-sim-speed'); await page.click('#btn-sim-speed'); // 4x
  await sleep(1500);
  await page.click('#btn-sim-miss');
  let rerouted = false;
  for (let t = 0; t < 40; t++) {
    await sleep(1000);
    for (const x of await said(page)) { console.log('SAID:', x.trim() || '(unlock)'); if (x === 'Rerouting.') rerouted = true; }
    const b = await text(page, '#banner');
    if (b) console.log('BANNER:', b);
    if (rerouted && t % 5 === 0) console.log(`t=${t}`, await text(page, '#man-dist'), await text(page, '#man-road'), '|', await text(page, '#advice-primary'));
    if (t === 25) await page.screenshot({ path: `${out}/10-after-reroute.png` });
  }
  console.log('REROUTED:', rerouted);
  await page.close();
}

if (which === 'dark' || which === 'all') {
  const page = await newPage(true);
  await page.evaluate(() => [...document.querySelectorAll('#demos button')][1].click());
  await sleep(1000);
  await page.click('#btn-simulate');
  for (let i = 0; i < 2; i++) await page.click('#btn-sim-speed');
  await sleep(9000);
  await page.screenshot({ path: `${out}/9-dark-drive.png` });
  await page.close();
}
await browser.close();
