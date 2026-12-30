// Serves dist/ under /LaneWise/ (like GitHub Pages) and loads it in headless Chrome.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import puppeteer from 'puppeteer-core';
const root = new URL('../dist', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]);
  if (!p.startsWith('/LaneWise/')) { r.writeHead(404); return r.end('outside'); }
  p = p.slice('/LaneWise'.length); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(4180, '127.0.0.1');
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const pg = await b.newPage();
const bad = [];
pg.on('response', (r) => { if (r.status() >= 400 && r.url().includes('127.0.0.1')) bad.push(r.status() + ' ' + r.url()); });
pg.on('pageerror', (e) => bad.push('JS ' + e.message));
await pg.goto('http://127.0.0.1:4180/LaneWise/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 4000));
const s = await pg.evaluate(async () => ({ canvas: !!document.querySelector('.maplibregl-canvas'), sw: (await navigator.serviceWorker?.getRegistration())?.scope ?? 'none' }));
await pg.evaluate(() => document.querySelector('[data-demo], #btn-demo, button[id*=demo]')?.click());
console.log(JSON.stringify(s), 'errors:', bad.length ? bad : 'none');
await b.close(); srv.close();
