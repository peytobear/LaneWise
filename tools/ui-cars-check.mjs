// Renders tools/showroom (the four procedural car body styles). Dev server must be running.
// node tools/ui-cars-check.mjs <out-prefix>
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message)); p.on('console', (m) => m.type() === 'error' && console.log('CON', m.text()));
await p.setViewport({ width: 1200, height: 500 });
for (const v of ['side', 'three']) { await p.goto('http://127.0.0.1:5173/tools/showroom/index.html?view=' + v); await p.waitForFunction('window.done', { timeout: 30000 }).catch(() => console.log('timeout')); await p.screenshot({ path: process.argv[2] + '-' + v + '.png' }); }
await b.close();
