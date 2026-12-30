// Screenshots of the motion UI states at phone size: search expand, skeletons, results,
// origin-aware menu (top and bottom of screen), settings pills and switches, route preview.
// node tools/ui-motion-check.mjs <outdir>
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'shots'; mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await b.defaultBrowserContext().overridePermissions('http://127.0.0.1:5173', ['geolocation']);
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await p.setGeolocation({ latitude: 47.6101, longitude: -122.2015, accuracy: 10 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle2' }); await wait(1500);
await shot('01-search');
await p.focus('#search'); await wait(450); await shot('02-search-expanded');
await p.type('#search', 'Redmond Town'); await wait(150); await shot('03-results-skeleton');
await p.waitForFunction(() => document.querySelectorAll('#results .more-btn').length > 0, { timeout: 20000 }); await wait(80); await shot('04-results-handoff'); await wait(700); await shot('05-results');
const r = await p.evaluate(() => ({ expanded: document.querySelector('#screen-search').classList.contains('searching'), gearW: document.querySelector('#btn-settings').getBoundingClientRect().width, cancelW: document.querySelector('#btn-search-cancel').getBoundingClientRect().width }));
console.log('search expand:', JSON.stringify(r));
await p.click('#results .more-btn'); await wait(60); await shot('06-menu-opening'); await wait(400); await shot('07-menu-open');
const menu = await p.evaluate(() => { const m = document.querySelector('.menu'); const a = document.querySelector('#results .more-btn').getBoundingClientRect(); const r = m.getBoundingClientRect(); return { origin: m.style.transformOrigin, below: r.top >= a.bottom, rightAligned: Math.abs(r.right - a.right) < 2, items: [...m.querySelectorAll('button')].map((x) => x.textContent) }; });
console.log('menu (top row):', JSON.stringify(menu));
await p.keyboard.press('Escape'); await wait(300);
console.log('menu closed:', await p.evaluate(() => !document.querySelector('.menu')));
// Menu near the bottom of the screen should open upwards.
await p.evaluate(() => { const l = [...document.querySelectorAll('#results .more-btn')].pop(); const li = l.closest('li'); li.style.position = 'fixed'; li.style.left = '16px'; li.style.right = '16px'; li.style.bottom = '20px'; window.__last = l; }); await wait(200);
await p.evaluate(() => window.__last.click()); await wait(450); await shot('08-menu-bottom');
console.log('menu (bottom row):', JSON.stringify(await p.evaluate(() => { const m = document.querySelector('.menu'); const a = window.__last.getBoundingClientRect(); const r = m.getBoundingClientRect(); return { above: r.bottom <= a.top, origin: m.style.transformOrigin, anchorTop: Math.round(a.top), vh: innerHeight }; })));
await p.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await wait(300);
// Cancel collapses search.
await p.click('#btn-search-cancel'); await wait(450); await shot('09-search-cancelled');
console.log('after cancel:', JSON.stringify(await p.evaluate(() => ({ expanded: document.querySelector('#screen-search').classList.contains('searching'), q: document.querySelector('#search').value, quick: !document.querySelector('#quick').hidden }))));
// Settings: pills and switches.
await p.click('#btn-settings'); await wait(500); await shot('10-settings');
const seg0 = await p.evaluate(() => { const g = document.querySelector('.seg'); return getComputedStyle(g).getPropertyValue('--pill-x') + ' w=' + getComputedStyle(g).getPropertyValue('--pill-w'); });
await p.evaluate(() => document.querySelector('input[name=theme][value=dark]').click()); await wait(120); await shot('11-pill-gliding'); await wait(500); await shot('12-settings-dark');
const seg1 = await p.evaluate(() => { const g = document.querySelectorAll('.seg')[2]; const l = document.querySelector('input[name=theme]:checked').closest('label'); return { pillX: getComputedStyle(g).getPropertyValue('--pill-x'), labelX: l.offsetLeft + 'px', theme: document.documentElement.dataset.theme, saved: JSON.parse(localStorage.getItem('lanewise.settings.v1')).theme }; });
console.log('pill: first group', seg0, '| theme group', JSON.stringify(seg1));
await p.evaluate(() => document.querySelector('input[name=theme][value=auto]').click()); await wait(300);
// Switch press (squash) mid-press.
const sw = await p.$('input[name=carpool]'); const bb = await sw.boundingBox();
await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down(); await wait(250);
const knobW = await p.evaluate(() => getComputedStyle(document.querySelector('input[name=carpool]'), '::before').width);
await shot('13-switch-squash'); await p.mouse.up(); await wait(500);
console.log('switch knob width while pressed:', knobW, '| checked after:', await p.evaluate(() => document.querySelector('input[name=carpool]').checked));
await p.evaluate(() => document.querySelector('input[name=carpool]').click()); await wait(200);
// Route preview: skeleton, then handoff.
await p.click('#btn-settings-back'); await wait(300);
await p.focus('#search'); await p.type('#search', 'Redmond Town Center');
await p.waitForFunction(() => document.querySelectorAll('#results li button.main').length > 0, { timeout: 20000 }); await wait(300);
await p.evaluate(() => document.querySelector('#results li button.main').click()); await wait(120); await shot('14-preview-skeleton');
await p.waitForFunction(() => document.querySelectorAll('#route-options li button').length > 0, { timeout: 30000 }); await wait(60); await shot('15-preview-routes');
await p.waitForFunction(() => /Lane info:/.test(document.querySelector('#route-lanes').textContent), { timeout: 60000 }); await wait(700); await shot('16-preview-lanes');
console.log('preview:', await p.$eval('#route-lanes', (e) => e.innerText.split('\n')[0]));
console.log('errors:', errs.length ? errs : 'none');
await b.close();
