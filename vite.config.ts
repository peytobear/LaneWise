import { defineConfig, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { networkInterfaces } from 'node:os';
// @ts-expect-error no types
import qrcode from 'qrcode-terminal';

/** Prints a QR code for the LAN address so a phone can open the dev server. */
function phoneQr(): Plugin {
  const show = (port: number) => {
    const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
    const ip = ips.find((a) => a.startsWith('192.168.') || a.startsWith('10.')) ?? ips[0];
    if (!ip) return;
    const url = `https://${ip}:${port}/`;
    console.log(`\n  Open on your phone (same Wi-Fi): ${url}\n  The certificate is self-signed: accept the warning once (see README).\n`);
    qrcode.generate(url, { small: true });
  };
  return {
    name: 'phone-qr',
    configureServer(s) { s.httpServer?.once('listening', () => setTimeout(() => show(s.config.server.port ?? 5173), 200)); },
    configurePreviewServer(s) { s.httpServer?.once('listening', () => setTimeout(() => show(s.config.preview.port ?? 4173), 200)); },
  };
}

// Content Security Policy for the built app: only our own scripts run, and the page may only
// talk to the map, routing, weather and search servers it uses. Not applied in dev (Vite needs inline
// scripts and a websocket there). If you point VITE_VALHALLA_URL / VITE_PHOTON_URL elsewhere,
// add that host to connect-src.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'", // the natural voice's speech engine is WebAssembly
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tiles.openfreemap.org",
  "font-src 'self'",
  "connect-src 'self' https://tiles.openfreemap.org https://valhalla1.openstreetmap.de https://photon.komoot.io https://overpass-api.de https://api.open-meteo.com https://huggingface.co https://*.huggingface.co https://*.hf.co", // hf: natural voice model download
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
const csp = (): Plugin => ({
  name: 'lanewise-csp',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
});

export default defineConfig(({ mode }) => ({
  // Relative paths: the same build works at github.io/LaneWise/, at / and inside the iPhone app.
  base: './',
  plugins: [csp(), ...(mode === 'phone' ? [basicSsl(), phoneQr()] : [])],
  server: { host: mode === 'phone' ? true : '127.0.0.1', port: 5173 },
  preview: { host: true, port: 4173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
}));
