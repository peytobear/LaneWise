// Checks the production build (npm run build, then vite preview on 127.0.0.1:4173) loads: map, service worker, manifest.
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
await p.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle2' });
await p.evaluate(() => [...document.querySelectorAll('#demos button')][2].click());
await new Promise((r) => setTimeout(r, 4000));
console.log('canvas drawn:', await p.evaluate(() => !!document.querySelector('.maplibregl-canvas')));
console.log('sw:', await p.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? 'none'));
console.log('manifest:', await p.evaluate(async () => (await fetch('/manifest.webmanifest')).status));
await p.screenshot({ path: (process.argv[2] ?? '.') + '/prod-preview.png' });
await b.close();
