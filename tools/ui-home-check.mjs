// Checks the minimal main screen: empty, with recents, place menu, From chip, search expand, dark.
import puppeteer from 'puppeteer-core';
const out = process.argv[2] ?? 'shots';
(await import('node:fs')).mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await b.defaultBrowserContext().overridePermissions('http://127.0.0.1:5173', ['geolocation']);
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
await p.setGeolocation({ latitude: 47.6101, longitude: -122.2015, accuracy: 10 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle2' });
await p.evaluate(() => localStorage.clear()); await p.reload({ waitUntil: 'networkidle2' }); await wait(1500);
await p.screenshot({ path: `${out}/1-empty.png` });
console.log('empty screen text:', JSON.stringify(await p.$eval('#screen-search', (e) => e.innerText.trim())));
await p.evaluate(() => localStorage.setItem('lanewise.places.v1', JSON.stringify({ recent: [
  { name: 'Redmond Town Center', detail: '7525 166th Ave NE, Redmond, Washington', coord: [-122.1203, 47.6713] },
  { name: 'Seattle Center', detail: 'Seattle, Washington', coord: [-122.3510, 47.6205] },
  { name: 'Bellevue Square', detail: 'Bellevue, Washington', coord: [-122.2034, 47.6157] } ] })));
await p.reload({ waitUntil: 'networkidle2' }); await wait(1500);
await p.screenshot({ path: `${out}/2-recents.png` });
console.log('with recents:', JSON.stringify(await p.$eval('#screen-search', (e) => e.innerText.trim())));
await p.click('#recent .more-btn'); await wait(450); await p.screenshot({ path: `${out}/3-menu.png` });
console.log('menu:', await p.$$eval('.menu button', (bs) => bs.map((x) => x.textContent)));
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent === 'Start from here').click()); await wait(400);
await p.screenshot({ path: `${out}/4-from-chip.png` });
console.log('chip after Start from here:', await p.$eval('#from-chip', (e) => e.innerText.replace(/\s+/g, ' ')));
await p.click('#from-chip'); await wait(400);
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent.endsWith('Current location')).click()); await wait(300);
console.log('chip after choosing current location:', await p.$eval('#from-chip', (e) => e.innerText.replace(/\s+/g, ' ')));
await p.click('#recent .more-btn'); await wait(400);
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent === 'Remove from recents').click()); await wait(400);
console.log('recents after remove:', await p.$$eval('#recent li', (l) => l.length));
await p.focus('#search'); await wait(450); await p.screenshot({ path: `${out}/5-focused.png` });
console.log('focused: gear width', await p.$eval('#btn-settings', (e) => e.getBoundingClientRect().width), 'cancel width', await p.$eval('#btn-search-cancel', (e) => e.getBoundingClientRect().width));
await p.click('#btn-search-cancel'); await wait(450);
console.log('after cancel: gear width', await p.$eval('#btn-settings', (e) => e.getBoundingClientRect().width));
// From button: menu, recents as starts, choose by search, back to current location.
const chip = () => p.$eval('#from-chip', (e) => e.innerText.replace(/\s+/g, ' ').trim());
console.log('from (default):', await chip());
await p.click('#from-chip'); await wait(450); await p.screenshot({ path: `${out}/7-from-menu.png` });
console.log('from menu:', await p.$$eval('.menu button', (bs) => bs.map((x) => x.textContent)));
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent === 'Seattle Center').click()); await wait(400);
console.log('from after recent pick:', await chip());
await p.click('#from-chip'); await wait(400);
console.log('menu now:', await p.$$eval('.menu button', (bs) => bs.map((x) => x.textContent)));
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent.startsWith('Choose')).click()); await wait(400);
console.log('picking:', await chip(), '| placeholder:', await p.$eval('#search', (e) => e.placeholder), '| focused:', await p.evaluate(() => document.activeElement.id));
await p.type('#search', 'Kirkland');
await p.waitForFunction(() => document.querySelectorAll('#results li button.main').length > 0, { timeout: 20000 }); await wait(300);
await p.screenshot({ path: `${out}/8-picking-results.png` });
const picked = await p.evaluate(() => { const b = document.querySelector('#results li button.main'); const n = b.childNodes[0].textContent; b.click(); return n; }); await wait(400);
console.log('picked', picked, '-> from:', await chip(), '| placeholder:', await p.$eval('#search', (e) => e.placeholder), '| screen still search:', await p.$eval('#screen-search', (e) => !e.hidden));
await p.click('#from-chip'); await wait(400);
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent.endsWith('Current location')).click()); await wait(400);
console.log('back to:', await chip());
// Picking, then Cancel, should leave the start point unchanged.
await p.click('#from-chip'); await wait(400);
await p.evaluate(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent.startsWith('Choose')).click()); await wait(400);
await p.click('#btn-search-cancel'); await wait(400);
console.log('after cancel:', await chip(), '| placeholder:', await p.$eval('#search', (e) => e.placeholder));
await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]); await p.reload({ waitUntil: 'networkidle2' }); await wait(1200);
await p.screenshot({ path: `${out}/6-dark.png` });
console.log('errors:', errs.length ? errs : 'none');
await b.close();
