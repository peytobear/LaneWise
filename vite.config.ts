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

export default defineConfig(({ mode }) => ({
  // Relative paths: the same build works at github.io/LaneWise/, at / and inside the iPhone app.
  base: './',
  plugins: mode === 'phone' ? [basicSsl(), phoneQr()] : [],
  server: { host: mode === 'phone' ? true : '127.0.0.1', port: 5173 },
  preview: { host: true, port: 4173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
}));
