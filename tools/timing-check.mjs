// Times the search → routes → lane details flow in headless Chrome, from a fake LA location.
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await b.defaultBrowserContext().overridePermissions('http://127.0.0.1:5173/', ['geolocation']);
const p = await b.newPage();
await p.setViewport({ width: 390, height: 844 });
await p.setGeolocation({ latitude: 34.0522, longitude: -118.2437, accuracy: 10 });
await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 1500));
const results = async () => p.$eval('#results', (e) => e.innerText.split('\n').filter(Boolean).slice(0, 8).join(' | '));
for (const q of ['Santa Monica Pier', 'Portland']) {
  await p.$eval('#search', (e) => { e.value = ''; });
  await p.type('#search', q);
  await new Promise((r) => setTimeout(r, 2500));
  console.log(`SEARCH "${q}":`, await results());
}
await p.$eval('#search', (e) => { e.value = ''; });
await p.type('#search', 'Santa Monica Pier');
await new Promise((r) => setTimeout(r, 2500));
const t0 = Date.now();
await p.evaluate(() => document.querySelector('#results li button.main')?.click());
await p.waitForFunction(() => document.querySelectorAll('#route-options li').length > 0, { timeout: 60000 });
const tRoutes = Date.now() - t0;
await p.waitForFunction(() => /Lane info:/.test(document.querySelector('#route-lanes')?.textContent ?? ''), { timeout: 60000 });
console.log(`routes on screen: ${tRoutes} ms; lane details: ${Date.now() - t0} ms`);
console.log('LANES:', await p.$eval('#route-lanes', (e) => e.innerText.replace(/\n/g, ' | ')));
await b.close();
