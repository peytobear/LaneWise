// Generates the PWA icons (simple lane-strip glyph) without any image dependencies.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
function crc32(buf) { let c, crc = 0xffffffff; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(size) {
  const px = (x, y) => {
    const u = x / size, v = y / size;
    const bg = [15, 23, 32];
    // three lanes; middle lane green with an up arrow; right lane red dashed
    const laneW = 0.2, gap = 0.06, left = 0.5 - (3 * laneW + 2 * gap) / 2;
    for (let i = 0; i < 3; i++) {
      const x0 = left + i * (laneW + gap);
      if (u >= x0 && u <= x0 + laneW && v > 0.18 && v < 0.82) {
        if (i === 1) {
          const cx = x0 + laneW / 2;
          const inStem = Math.abs(u - cx) < 0.025 && v > 0.42 && v < 0.74;
          const inHead = v > 0.26 && v < 0.44 && Math.abs(u - cx) < (v - 0.26) * 0.55;
          return inStem || inHead ? [255, 255, 255] : [22, 163, 74];
        }
        if (i === 2) return Math.floor(v * 14) % 2 ? [198, 40, 40] : [120, 30, 30];
        return [70, 82, 96];
      }
    }
    return bg;
  };
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 3 + 1)] = 0; for (let x = 0; x < size; x++) { const [r, g, b] = px(x, y); const o = y * (size * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [192, 512]) writeFileSync(new URL(`../public/icons/icon-${s}.png`, import.meta.url), png(s));
console.log('icons written');
// iPhone app icon: 1024×1024, no transparency (iOS requires an opaque icon).
writeFileSync(new URL('../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', import.meta.url), png(1024));
