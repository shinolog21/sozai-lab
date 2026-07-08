// 自前GIFエンコーダ(フェーズ0でラウンドトリップ検証済みのコードのストリーミング版)
// 注意: LZWのビット幅切替は「次の空きスロットが 2^size に達した瞬間」に行う。
// KwKwKパターンで登録直後のエントリ番号が即コードとして飛ぶため、登録後判定にすると壊れる。

export function ByteBuf() {
  let a = new Uint8Array(1 << 16), n = 0;
  const need = (k) => {
    if (n + k > a.length) {
      let c = a.length;
      while (c < n + k) c *= 2;
      const b = new Uint8Array(c); b.set(a); a = b;
    }
  };
  return {
    u8(v) { need(1); a[n++] = v & 255; },
    u16(v) { need(2); a[n++] = v & 255; a[n++] = (v >> 8) & 255; },
    str(s) { need(s.length); for (let i = 0; i < s.length; i++) a[n++] = s.charCodeAt(i); },
    bytes(arr) { need(arr.length); a.set(arr, n); n += arr.length; },
    size() { return n; },
    get() { return a.slice(0, n); },
  };
}

// メディアンカット減色: samples = [[r,g,b],...] → palette(最大maxColors色)
export function buildPalette(samples, maxColors) {
  const range = (box) => {
    const mn = [255, 255, 255], mx = [0, 0, 0];
    for (const p of box.px) for (let i = 0; i < 3; i++) {
      if (p[i] < mn[i]) mn[i] = p[i];
      if (p[i] > mx[i]) mx[i] = p[i];
    }
    let axis = 0, span = -1;
    for (let i = 0; i < 3; i++) { const s = mx[i] - mn[i]; if (s > span) { span = s; axis = i; } }
    box.axis = axis; box.span = span;
    return box;
  };
  let boxes = [range({ px: samples })];
  while (boxes.length < maxColors) {
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.px.length > 1 && b.span > best) { best = b.span; bi = i; }
    }
    if (bi < 0) break;
    const b = boxes[bi];
    b.px.sort((p, q) => p[b.axis] - q[b.axis]);
    const mid = b.px.length >> 1;
    boxes.splice(bi, 1, range({ px: b.px.slice(0, mid) }), range({ px: b.px.slice(mid) }));
  }
  return boxes.map((b) => {
    let r = 0, g = 0, bl = 0;
    for (const p of b.px) { r += p[0]; g += p[1]; bl += p[2]; }
    const n = b.px.length || 1;
    return [Math.round(r / n), Math.round(g / n), Math.round(bl / n)];
  });
}

// 最近傍パレット探索(15bitキーのキャッシュ付き)
export function makeMapper(palette) {
  const cache = new Map();
  return (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = cache.get(key);
    if (idx !== undefined) return idx;
    let best = 0, bd = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i];
      const d = (p[0] - r) * (p[0] - r) + (p[1] - g) * (p[1] - g) + (p[2] - b) * (p[2] - b);
      if (d < bd) { bd = d; best = i; }
    }
    cache.set(key, best);
    return best;
  };
}

export function lzwEncode(minCodeSize, indices) {
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let size = minCodeSize + 1;
  let next = eoi + 1;
  let table = new Map();
  const stream = [];
  let bitBuf = 0, bitLen = 0;
  const emit = (code) => {
    bitBuf |= code << bitLen;
    bitLen += size;
    while (bitLen >= 8) { stream.push(bitBuf & 255); bitBuf >>>= 8; bitLen -= 8; }
  };
  emit(clear);
  let cur = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const px = indices[i];
    const key = (cur << 8) | px;
    const found = table.get(key);
    if (found !== undefined) { cur = found; continue; }
    emit(cur);
    if (next === 4096) {
      emit(clear);
      table = new Map();
      next = eoi + 1;
      size = minCodeSize + 1;
    } else {
      if (next >= (1 << size) && size < 12) size++;
      table.set(key, next++);
    }
    cur = px;
  }
  emit(cur);
  emit(eoi);
  if (bitLen > 0) stream.push(bitBuf & 255);
  return stream;
}

// フレームを1枚ずつ追加できるストリーミングGIFライター(全フレーム分のindicesを保持しない)
export class GifStream {
  constructor(width, height, palette, delayCs) {
    this.width = width;
    this.height = height;
    this.delayCs = delayCs;
    this.frameCount = 0;
    const b = this.b = ByteBuf();
    b.str('GIF89a');
    b.u16(width); b.u16(height);
    b.u8(0xF7); b.u8(0); b.u8(0); // GCT有・256色 / 背景0 / アスペクト0
    for (let i = 0; i < 256; i++) {
      const p = palette[i] || [0, 0, 0];
      b.u8(p[0]); b.u8(p[1]); b.u8(p[2]);
    }
    // NETSCAPE拡張(無限ループ)
    b.u8(0x21); b.u8(0xFF); b.u8(11); b.str('NETSCAPE2.0'); b.u8(3); b.u8(1); b.u16(0); b.u8(0);
  }
  addFrame(indices) {
    const b = this.b;
    b.u8(0x21); b.u8(0xF9); b.u8(4); b.u8(0x04); b.u16(this.delayCs); b.u8(0); b.u8(0); // GCE
    b.u8(0x2C); b.u16(0); b.u16(0); b.u16(this.width); b.u16(this.height); b.u8(0);      // Image Descriptor
    b.u8(8); // min code size
    const data = lzwEncode(8, indices);
    for (let i = 0; i < data.length; i += 255) {
      const len = Math.min(255, data.length - i);
      b.u8(len);
      b.bytes(Uint8Array.from(data.slice(i, i + len)));
    }
    b.u8(0);
    this.frameCount++;
  }
  bytesSoFar() { return this.b.size(); }
  finish() {
    this.b.u8(0x3B);
    return this.b.get();
  }
}
