// PWAアイコン生成(依存なし: 自前PNGエンコーダ + node:zlib)
// 使い方: node tools/make-icons.mjs
import { deflateSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'icons');

/* ---------- PNG書き出し ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function writePng(file, w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
  console.log(path.basename(file), w + 'x' + h, png.length, 'bytes');
}

/* ---------- 描画 ---------- */
const TOP = [63, 134, 200], BOTTOM = [28, 78, 133]; // 寒色グラデ
const TRI = [[0.27, 0.31], [0.27, 0.69], [0.56, 0.50]]; // 再生マーク
const BLOCKS = [ // モザイクの市松(x, y, alpha)
  [0.615, 0.385, 0.95], [0.740, 0.385, 0.55],
  [0.615, 0.510, 0.55], [0.740, 0.510, 0.95],
];
const BS = 0.11;

function inTriangle(px, py) {
  const [a, b, c] = TRI;
  const s = (p, q) => (px - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (py - q[1]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}
function sample(u, v, rounded) {
  if (rounded) {
    const r = 0.22;
    const dx = Math.max(r - u, u - (1 - r), 0);
    const dy = Math.max(r - v, v - (1 - r), 0);
    if (dx * dx + dy * dy > r * r) return [0, 0, 0, 0];
  }
  let R = TOP[0] + (BOTTOM[0] - TOP[0]) * v;
  let G = TOP[1] + (BOTTOM[1] - TOP[1]) * v;
  let B = TOP[2] + (BOTTOM[2] - TOP[2]) * v;
  let white = 0;
  if (inTriangle(u, v)) white = 1;
  for (const [bx, by, a] of BLOCKS) {
    if (u >= bx && u < bx + BS && v >= by && v < by + BS) white = Math.max(white, a);
  }
  if (white > 0) {
    R = R + (255 - R) * white;
    G = G + (255 - G) * white;
    B = B + (255 - B) * white;
  }
  return [R, G, B, 255];
}
function render(size, rounded) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 3; // 3x3スーパーサンプリング
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [r, g, b, a] = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, rounded);
          R += r * (a / 255); G += g * (a / 255); B += b * (a / 255); A += a;
        }
      }
      const n = SS * SS;
      A = A / n;
      const p = (y * size + x) * 4;
      const k = A > 0 ? 255 / A / (n / n) : 0; // 事前乗算を戻す
      rgba[p] = Math.min(255, Math.round(R / n * (A > 0 ? 255 / A : 0)));
      rgba[p + 1] = Math.min(255, Math.round(G / n * (A > 0 ? 255 / A : 0)));
      rgba[p + 2] = Math.min(255, Math.round(B / n * (A > 0 ? 255 / A : 0)));
      rgba[p + 3] = Math.round(A);
    }
  }
  return rgba;
}

writePng(path.join(OUT, 'icon-192.png'), 192, 192, render(192, true));
writePng(path.join(OUT, 'icon-512.png'), 512, 512, render(512, true));
writePng(path.join(OUT, 'icon-512-maskable.png'), 512, 512, render(512, false));
writePng(path.join(OUT, 'apple-touch-icon.png'), 180, 180, render(180, false));
console.log('done');
