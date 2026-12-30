// Turns on the natural voice, waits for the model, then times making lines and checks a
// simulated drive speaks through it. Downloads ~92 MB the first time (cached afterwards in
// the Chrome profile dir given as the 2nd argument).  node tools/ui-natural-check.mjs <outdir> [profileDir]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'shots'; mkdirSync(out, { recursive: true });
const profile = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, userDataDir: profile, args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage();
const errs = [], hosts = new Set();
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
p.on('request', (r) => { try { hosts.add(new URL(r.url()).host); } catch {} });
b.on('targetcreated', async (t) => { if (t.type() === 'worker') { const w = await t.worker(); w?.on?.('console', (m) => m.type() === 'error' && errs.push('worker: ' + m.text())); } });
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const SITE = process.env.URL ?? 'http://127.0.0.1:5173/';
await p.goto(SITE, { waitUntil: 'networkidle2' });
// Start from settings defaults each run (the downloaded model stays cached in the profile).
await p.evaluate(() => { localStorage.removeItem('lanewise.settings.v1'); localStorage.removeItem('lanewise.natural.loading'); return caches.delete('lanewise-voice-v1'); });
await p.reload({ waitUntil: 'networkidle2' });
await p.click('#btn-settings'); await sleep(500);
await p.evaluate(() => { const el = document.querySelector('input[name=naturalVoice]'); el.click(); });
const t0 = Date.now();
let last = '';
for (;;) {
  await sleep(1000);
  const st = await p.evaluate(() => ({ s: window.lanewise.natural()?.status ?? 'none', pr: window.lanewise.natural()?.progress, err: window.lanewise.natural()?.error, text: document.querySelector('#natural-status').textContent }));
  if (st.text !== last) { console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, st.s, st.text.slice(0, 90)); last = st.text; }
  if (st.s === 'ready' || st.s === 'failed' || Date.now() - t0 > 240000) break;
}
await p.screenshot({ path: `${out}/settings.png` });
console.log('ready after', ((Date.now() - t0) / 1000).toFixed(1), 's');
const timing = await p.evaluate(async () => {
  const n = window.lanewise.natural();
  const tag = Math.floor(Math.random() * 900 + 100);
  // queue background work first, then ask for a fresh urgent line: it should not wait behind it
  n.prefetch(Array.from({ length: 6 }, (_, i) => ({ text: `Background line number ${tag + i}, keep going.`, inSec: 60 + i })));
  const lines = [`In half a mile, turn right onto Maple ${tag} Street. Stay in the right lane.`, `Move to the left lane after ${tag} Oak Street.`, 'Turn right.'];
  const res = [];
  for (const t of lines) { const s = performance.now(); const c = await n.synth(t + ' ', true); res.push({ t, ms: Math.round(performance.now() - s), sec: c ? +(c.pcm.length / c.rate).toFixed(2) : null }); }
  const s2 = performance.now(); const c2 = await n.cached('Turn right.'); res.push({ t: 'cached stock "Turn right."', ms: Math.round(performance.now() - s2), sec: c2 ? +(c2.pcm.length / c2.rate).toFixed(2) : null });
  return res;
});
for (const r of timing) console.log(`  make: ${r.ms} ms for ${r.sec}s of speech — ${r.t}`);
// demo drive through the natural voice
await p.click('#btn-settings-back'); await sleep(300);
await p.evaluate(() => window.lanewise.openDemo('trap')); await sleep(Number(process.env.PREVIEW_MS ?? 15000)); // looking at the route
await p.click('#btn-simulate'); await sleep(200);
await p.click('#btn-sim-speed'); // 2x
const vias = [];
const said = [];
let prev = '';
for (let i = 0; i < 75; i++) {
  await sleep(1000);
  const v = await p.evaluate(() => { const n = window.lanewise.natural(); return JSON.stringify(window.lanewise.lastVoice());  });
  if (v !== prev) { said.push(v); prev = v; }
}
const q = await p.evaluate(() => window.lanewise.natural().constructor.name);
console.log('drive (line, and which voice said it):'); for (const s of said) console.log('  ', s);
console.log('hosts contacted:', [...hosts].join(', '));
console.log('errors:', errs.length ? errs.slice(0, 8) : 'none');
await b.close();
