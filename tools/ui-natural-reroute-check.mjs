// Natural voice through a missed turn on a live route: fast-forwards to the first turn, then
// runs at real speed.  node tools/ui-natural-reroute-check.mjs <profileDir with the model cached>   (URL=... to override)
import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, userDataDir: process.argv[2], args: ['--autoplay-policy=no-user-gesture-required'] });
await b.defaultBrowserContext().overridePermissions(new URL(process.env.URL ?? 'http://127.0.0.1:5173/').origin, ['geolocation']);
const p = await b.newPage(); const errs = [];
await p.setGeolocation({ latitude: 47.6769, longitude: -122.2060, accuracy: 5 });
p.on('pageerror', (e) => errs.push(e.message));
await p.evaluateOnNewDocument(() => {
  window.__tick = 250; // the simulator's tick; shrink it to fast-forward
  const real = window.setInterval.bind(window), stops = new Map(); let n = 1e6;
  window.setInterval = (f, d, ...a) => {
    if (d !== 250) return real(f, d, ...a);
    const id = ++n; let on = true; stops.set(id, () => { on = false; });
    const loop = () => { if (!on) return; f(); setTimeout(loop, window.__tick); };
    setTimeout(loop, d); return id;
  };
  const clr = window.clearInterval.bind(window);
  window.clearInterval = (id) => (stops.has(id) ? stops.get(id)() : clr(id));
});
await p.goto(process.env.URL ?? 'http://127.0.0.1:5173/', { waitUntil: 'networkidle2' });
await p.evaluate(() => { localStorage.setItem('lanewise.settings.v1', JSON.stringify({ naturalVoice: true })); return caches.delete('lanewise-voice-v1'); });
await p.reload({ waitUntil: 'networkidle2' });
await p.waitForFunction(() => window.lanewise.natural()?.status === 'ready', { timeout: 40000 });
console.log('ready by itself on open');
await p.type('#search', 'Bellevue Square', { delay: 30 });
await p.waitForSelector('#results li button.main', { timeout: 15000 });
await p.$eval('#results li button.main', (e) => e.click());
try { await p.waitForFunction(() => document.querySelectorAll('#route-options li').length > 0, { timeout: 30000 }); }
catch { console.log('no route:', await p.evaluate(() => document.body.innerText.slice(0, 400))); await b.close(); process.exit(1); }
await sleep(3000);
await p.$eval('#btn-simulate', (e) => e.click()); await sleep(500);
await p.$eval('#btn-sim-miss', (e) => e.click());
await p.evaluate(() => { window.__tick = 25; });
const t0 = Date.now(); let prev = '', missed = 0, after = 0;
while (Date.now() - t0 < 75000) {
  await sleep(150);
  const v = await p.evaluate(() => {
    const d = document.querySelector('#man-dist').textContent, l = window.lanewise.lastVoice();
    if (/\bft\b/.test(d) && parseFloat(d) <= 500) window.__tick = 250;
    return { d, l: JSON.stringify(l), text: l?.text };
  });
  if (v.l === prev) continue;
  prev = v.l;
  if (v.text === 'Rerouting.') missed = Date.now();
  console.log(missed ? `+${((Date.now() - missed) / 1000).toFixed(1)}s after reroute` : 'before the turn', v.l);
  if (missed && ++after >= 4) break;
}
console.log('rerouted:', !!missed, '| errors:', errs.length ? errs : 'none');
await b.close();
