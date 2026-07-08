// GIFエンコーダ回帰テスト: GifStream(ストリーミング版)の出力を
// 構造パース+LZWデコードして、入力インデックスと完全一致するか検証する。
// 使い方: node tools/test-gifenc.mjs
import { buildPalette, makeMapper, GifStream } from '../js/gifenc.js';

/* ---------- 検証用LZWデコーダ(エンコーダとは独立実装) ---------- */
function lzwDecode(minCodeSize, bytes) {
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let size = minCodeSize + 1;
  let pos = 0, buf = 0, bits = 0;
  const read = () => {
    while (bits < size) {
      if (pos >= bytes.length) return -1;
      buf |= bytes[pos++] << bits;
      bits += 8;
    }
    const code = buf & ((1 << size) - 1);
    buf >>>= size; bits -= size;
    return code;
  };
  let table, next;
  const reset = () => {
    table = [];
    for (let i = 0; i < clear; i++) table[i] = [i];
    next = eoi + 1;
    size = minCodeSize + 1;
  };
  reset();
  const out = [];
  let prev = null;
  for (;;) {
    const code = read();
    if (code < 0) throw new Error('unexpected end of stream');
    if (code === clear) { reset(); prev = null; continue; }
    if (code === eoi) break;
    let seq;
    if (table[code] !== undefined) seq = table[code];
    else if (code === next && prev) seq = prev.concat(prev[0]);
    else throw new Error(`bad code ${code} (next=${next}, size=${size})`);
    for (const v of seq) out.push(v);
    if (prev) {
      table[next++] = prev.concat(seq[0]);
      if (next >= (1 << size) && size < 12) size++;
    }
    prev = seq;
  }
  return out;
}

/* ---------- GIF構造パーサ ---------- */
function parseGif(bytes) {
  let p = 0;
  const u8 = () => bytes[p++];
  const u16 = () => { const v = bytes[p] | (bytes[p + 1] << 8); p += 2; return v; };
  const sig = String.fromCharCode(...bytes.slice(0, 6)); p = 6;
  if (sig !== 'GIF89a') throw new Error('bad signature: ' + sig);
  const width = u16(), height = u16();
  const packed = u8(); u8(); u8();
  const gctSize = packed & 0x80 ? 2 << (packed & 7) : 0;
  const palette = [];
  for (let i = 0; i < gctSize; i++) palette.push([u8(), u8(), u8()]);
  const images = [];
  let loopExt = false;
  for (;;) {
    const block = u8();
    if (block === 0x3B) break;
    if (block === 0x21) {
      const label = u8();
      if (label === 0xFF) loopExt = true;
      for (;;) { const len = u8(); if (len === 0) break; p += len; }
    } else if (block === 0x2C) {
      u16(); u16();
      const w = u16(), h = u16();
      const ipacked = u8();
      if (ipacked & 0x80) p += 3 * (2 << (ipacked & 7));
      const minCode = u8();
      const data = [];
      for (;;) { const len = u8(); if (len === 0) break; for (let i = 0; i < len; i++) data.push(u8()); }
      images.push({ w, h, minCode, data });
    } else {
      throw new Error(`unknown block 0x${block.toString(16)} at ${p - 1}`);
    }
    if (p > bytes.length) throw new Error('overran file');
  }
  return { width, height, palette, images, loopExt };
}

/* ---------- テスト ---------- */
const W = 220, H = 140, FRAMES = 5;
let seed = 7;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

// グラデ+移動矩形。frame 2 は全面ノイズ(辞書4096→クリアコード経路を通す)
const rgbFrames = [];
for (let f = 0; f < FRAMES; f++) {
  const px = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (f === 2) {
        px[i] = (rnd() * 256) | 0; px[i + 1] = (rnd() * 256) | 0; px[i + 2] = (rnd() * 256) | 0;
        continue;
      }
      px[i] = (x / W) * 255 | 0;
      px[i + 1] = (y / H) * 255 | 0;
      px[i + 2] = 150;
      const rx = 8 + f * 40;
      if (x >= rx && x < rx + 26 && y >= 18 && y < 58) { px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; }
    }
  }
  rgbFrames.push(px);
}

const samples = [];
for (const fi of [0, 2]) {
  const src = rgbFrames[fi];
  for (let i = 0; i < W * H; i += 7) samples.push([src[i * 3], src[i * 3 + 1], src[i * 3 + 2]]);
}
const palette = buildPalette(samples, 256);
const mapper = makeMapper(palette);

const stream = new GifStream(W, H, palette, 10);
const idxFrames = [];
const idx = new Uint8Array(W * H); // 本番同様バッファ再利用でaddFrameの同期性も検証
for (const src of rgbFrames) {
  for (let i = 0; i < W * H; i++) idx[i] = mapper(src[i * 3], src[i * 3 + 1], src[i * 3 + 2]);
  idxFrames.push(Uint8Array.from(idx));
  stream.addFrame(idx);
}
const gif = stream.finish();
console.log(`gif: ${gif.length} bytes, ${FRAMES} frames ${W}x${H}`);

const parsed = parseGif(gif);
if (parsed.width !== W || parsed.height !== H) throw new Error('size mismatch');
if (!parsed.loopExt) throw new Error('NETSCAPE loop extension missing');
if (parsed.images.length !== FRAMES) throw new Error(`frame count mismatch: ${parsed.images.length}`);
parsed.images.forEach((img, fi) => {
  const decoded = lzwDecode(img.minCode, img.data);
  if (decoded.length !== W * H) throw new Error(`frame ${fi}: pixel count ${decoded.length} != ${W * H}`);
  const orig = idxFrames[fi];
  for (let i = 0; i < orig.length; i++) {
    if (decoded[i] !== orig[i]) throw new Error(`frame ${fi}: mismatch at px ${i}`);
  }
});
for (let i = 0; i < palette.length; i++) {
  const a = palette[i], b = parsed.palette[i];
  if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) throw new Error(`palette mismatch at ${i}`);
}
console.log('ALL OK: 全フレームLZWラウンドトリップ一致・ループ拡張・パレット検証済み');
