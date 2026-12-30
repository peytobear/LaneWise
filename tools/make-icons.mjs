// Renders public/icons/icon.svg to every PNG size the app needs, using local headless Chrome:
//   public/icons/icon-192.png, icon-512.png   (web app / Android)
//   public/icons/apple-touch-icon.png (180)    (iPhone home screen)
//   ios/.../AppIcon-512@2x.png (1024, opaque)  (installed iPhone app)
// node tools/make-icons.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const svg = readFileSync(new URL('../public/icons/icon.svg', import.meta.url), 'utf8');
const targets = [
  [192, '../public/icons/icon-192.png'],
  [512, '../public/icons/icon-512.png'],
  [180, '../public/icons/apple-touch-icon.png'],
  [1024, '../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'],
];
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
for (const [size, rel] of targets) {
  await p.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await p.setContent(`<html><body style="margin:0;background:#0a1022">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  const path = new URL(rel, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  await p.screenshot({ path, omitBackground: false, clip: { x: 0, y: 0, width: size, height: size } });
}
await b.close();
console.log('icons written');
