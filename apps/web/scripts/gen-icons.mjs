// Generates public/icon-192.png, icon-512.png and icon-maskable-512.png (a white "Q" ring on the brand color).
// Run: node apps/web/scripts/gen-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
mkdirSync(out, { recursive: true });
const BG = [0x43, 0x38, 0xca], FG = [255, 255, 255];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

function png(size, scale) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const cx = size / 2, R = size * 0.5 * scale, r = R * 0.72;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cx);
      // tail of the Q: a diagonal bar at the lower right
      const u = ((x + 0.5 - cx) + (y + 0.5 - cx)) / Math.SQRT2;
      const v = ((x + 0.5 - cx) - (y + 0.5 - cx)) / Math.SQRT2;
      const tail = u > r * 0.6 && u < R * 1.25 && Math.abs(v) < R * 0.09;
      const ring = d <= R && d >= r;
      const c = ring || tail ? FG : BG;
      raw.set(c, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync(path.join(out, 'icon-192.png'), png(192, 0.62));
writeFileSync(path.join(out, 'icon-512.png'), png(512, 0.62));
// Maskable: keep the glyph inside the central 80% safe zone.
writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, 0.5));
console.log('icons written to', out);
