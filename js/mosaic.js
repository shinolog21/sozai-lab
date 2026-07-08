// モザイクツール(矩形/ブラシ × モザイク/黒塗り、Undo/Redo付き)
import { $, toast, saveBlob, wireDrop, segGroup, goHome, baseName } from './ui.js';

const M = {
  original: null,       // 元画像を保持するオフスクリーンcanvas
  w: 0, h: 0,
  ops: [], redoStack: [],
  mode: 'rect', effect: 'mosaic', strength: 'mid',
  brushDisp: 32,        // ブラシ直径(表示px)
  format: 'png',
  fileName: '',
  dirty: false,
  drawing: null,
};

const canvas = $('#mo-canvas');
const overlay = $('#mo-overlay');
const wrap = $('#mo-canvas-wrap');
const stage = $('#mo-stage');
const octx = canvas.getContext('2d', { willReadFrequently: true });
const ovctx = overlay.getContext('2d');

// 「強さ」→ ブロックサイズ(画像の長辺に比例。小さすぎると文字が復元されうるため下限10px)
const DIVISOR = { weak: 160, mid: 95, strong: 55 };
function blockSize() {
  return Math.max(10, Math.round(Math.max(M.w, M.h) / DIVISOR[M.strength]));
}

/* ---------- 読み込み ---------- */

async function loadFile(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    toast('この画像は読み込めませんでした(対応形式: PNG/JPEG/WebP)', 4200);
    return;
  }
  let w = img.naturalWidth, h = img.naturalHeight;
  const MAX_EDGE = 4096; // iPad Safariのcanvas面積制限対策
  let note = '';
  const long = Math.max(w, h);
  if (long > MAX_EDGE) {
    const k = MAX_EDGE / long;
    w = Math.round(w * k);
    h = Math.round(h * k);
    note = `大きい画像のため長辺${MAX_EDGE}pxに縮小して編集します`;
  }
  M.original = document.createElement('canvas');
  M.original.width = w;
  M.original.height = h;
  M.original.getContext('2d').drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  M.w = w; M.h = h;
  M.ops = []; M.redoStack = []; M.dirty = false;
  M.fileName = file.name;
  canvas.width = w; canvas.height = h;
  overlay.width = w; overlay.height = h;
  const noteEl = $('#mo-note');
  noteEl.textContent = note;
  noteEl.hidden = !note;
  $('#mo-empty').hidden = true;
  $('#mo-edit').hidden = false;
  resetView();
  renderAll();
  updateUndoButtons();
}

/* ---------- 描画(効果の適用) ---------- */

function renderAll() {
  octx.drawImage(M.original, 0, 0);
  for (const op of M.ops) applyOp(op);
}

function applyOp(op) {
  if (op.type === 'rect') {
    if (op.effect === 'black') {
      octx.fillStyle = '#000';
      octx.fillRect(op.x, op.y, op.w, op.h);
    } else {
      pixelateRect(op.x, op.y, op.w, op.h, op.bs);
    }
  } else if (op.effect === 'black') {
    octx.strokeStyle = '#000';
    octx.lineWidth = op.r * 2;
    octx.lineJoin = octx.lineCap = 'round';
    octx.beginPath();
    octx.moveTo(op.pts[0][0], op.pts[0][1]);
    if (op.pts.length === 1) octx.lineTo(op.pts[0][0] + 0.01, op.pts[0][1]);
    for (let i = 1; i < op.pts.length; i++) octx.lineTo(op.pts[i][0], op.pts[i][1]);
    octx.stroke();
  } else {
    pixelateBrush(op.pts, op.r, op.bs);
  }
}

// 矩形領域をグローバル格子でモザイク化(複数回かけても格子がズレない)
function pixelateRect(x, y, w, h, bs) {
  x = Math.max(0, Math.round(x));
  y = Math.max(0, Math.round(y));
  w = Math.min(M.w - x, Math.round(w));
  h = Math.min(M.h - y, Math.round(h));
  if (w <= 0 || h <= 0) return;
  const im = octx.getImageData(x, y, w, h);
  const d = im.data;
  const gx0 = Math.floor(x / bs) * bs;
  const gy0 = Math.floor(y / bs) * bs;
  for (let by = gy0; by < y + h; by += bs) {
    for (let bx = gx0; bx < x + w; bx += bs) {
      const sx = Math.max(bx, x) - x, sy = Math.max(by, y) - y;
      const ex = Math.min(bx + bs, x + w) - x, ey = Math.min(by + bs, y + h) - y;
      if (ex <= sx || ey <= sy) continue;
      fillBlockAvg(d, w, sx, sy, ex, ey);
    }
  }
  octx.putImageData(im, x, y);
}

// なぞった軌跡が通るセルだけモザイク化
function pixelateBrush(pts, r, bs) {
  const cols = Math.ceil(M.w / bs), rows = Math.ceil(M.h / bs);
  const marked = new Uint8Array(cols * rows);
  const rr = (r + bs * 0.6) * (r + bs * 0.6);
  const mark = (px, py) => {
    const c0 = Math.max(0, Math.floor((px - r) / bs) - 1), c1 = Math.min(cols - 1, Math.floor((px + r) / bs) + 1);
    const r0 = Math.max(0, Math.floor((py - r) / bs) - 1), r1 = Math.min(rows - 1, Math.floor((py + r) / bs) + 1);
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) {
        const dx = cx * bs + bs / 2 - px, dy = cy * bs + bs / 2 - py;
        if (dx * dx + dy * dy <= rr) marked[cy * cols + cx] = 1;
      }
    }
  };
  let prev = pts[0];
  mark(prev[0], prev[1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    const dist = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, r / 2)));
    for (let s = 1; s <= steps; s++) mark(prev[0] + (p[0] - prev[0]) * s / steps, prev[1] + (p[1] - prev[1]) * s / steps);
    prev = p;
  }
  let minC = cols, maxC = -1, minR = rows, maxR = -1;
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (marked[cy * cols + cx]) {
        if (cx < minC) minC = cx;
        if (cx > maxC) maxC = cx;
        if (cy < minR) minR = cy;
        if (cy > maxR) maxR = cy;
      }
    }
  }
  if (maxC < 0) return;
  const x = minC * bs, y = minR * bs;
  const w = Math.min(M.w, (maxC + 1) * bs) - x;
  const h = Math.min(M.h, (maxR + 1) * bs) - y;
  const im = octx.getImageData(x, y, w, h);
  const d = im.data;
  for (let cy = minR; cy <= maxR; cy++) {
    for (let cx = minC; cx <= maxC; cx++) {
      if (!marked[cy * cols + cx]) continue;
      const sx = cx * bs - x, sy = cy * bs - y;
      fillBlockAvg(d, w, sx, sy, Math.min(sx + bs, w), Math.min(sy + bs, h));
    }
  }
  octx.putImageData(im, x, y);
}

function fillBlockAvg(d, rowW, sx, sy, ex, ey) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let yy = sy; yy < ey; yy++) {
    let p = (yy * rowW + sx) * 4;
    for (let xx = sx; xx < ex; xx++, p += 4) { r += d[p]; g += d[p + 1]; b += d[p + 2]; n++; }
  }
  if (!n) return;
  r = (r / n) | 0; g = (g / n) | 0; b = (b / n) | 0;
  for (let yy = sy; yy < ey; yy++) {
    let p = (yy * rowW + sx) * 4;
    for (let xx = sx; xx < ex; xx++, p += 4) { d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255; }
  }
}

/* ---------- ポインタ操作(マウス/指/Pencil共通) ---------- */

function imgPos(e) {
  const rect = overlay.getBoundingClientRect();
  return [
    (e.clientX - rect.left) * (M.w / rect.width),
    (e.clientY - rect.top) * (M.h / rect.height),
  ];
}
function dispToImg(v) {
  const rect = overlay.getBoundingClientRect();
  return v * (M.w / rect.width);
}

function accentColor() {
  return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2b6cb0';
}

function drawOverlay() {
  const d = M.drawing;
  ovctx.clearRect(0, 0, M.w, M.h);
  if (!d) return;
  const accent = accentColor();
  if (d.kind === 'rect') {
    const x = Math.min(d.sx, d.ex), y = Math.min(d.sy, d.ey);
    const w = Math.abs(d.ex - d.sx), h = Math.abs(d.ey - d.sy);
    ovctx.fillStyle = accent + '33';
    ovctx.fillRect(x, y, w, h);
    ovctx.strokeStyle = accent;
    ovctx.lineWidth = Math.max(2, dispToImg(1.5));
    ovctx.setLineDash([dispToImg(6), dispToImg(4)]);
    ovctx.strokeRect(x, y, w, h);
    ovctx.setLineDash([]);
  } else {
    ovctx.strokeStyle = accent;
    ovctx.globalAlpha = 0.4;
    ovctx.lineWidth = d.r * 2;
    ovctx.lineJoin = ovctx.lineCap = 'round';
    ovctx.beginPath();
    ovctx.moveTo(d.pts[0][0], d.pts[0][1]);
    if (d.pts.length === 1) ovctx.lineTo(d.pts[0][0] + 0.01, d.pts[0][1]);
    for (let i = 1; i < d.pts.length; i++) ovctx.lineTo(d.pts[i][0], d.pts[i][1]);
    ovctx.stroke();
    ovctx.globalAlpha = 1;
  }
}

/* ---------- ビュー変形(ピンチズーム/パン) ---------- */

const view = { s: 1, tx: 0, ty: 0 };
const ZOOM_MAX = 8;

function applyView() {
  stage.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`;
  $('#mo-zoom-label').textContent = Math.round(view.s * 100) + '%';
  $('#mo-zoom-out').disabled = view.s <= 1;
  $('#mo-zoom-in').disabled = view.s >= ZOOM_MAX;
}
function clampView() {
  const w = wrap.clientWidth, h = wrap.clientHeight; // = 等倍時のステージサイズ
  view.s = Math.min(ZOOM_MAX, Math.max(1, view.s));
  view.tx = Math.min(0, Math.max(w - w * view.s, view.tx));
  view.ty = Math.min(0, Math.max(h - h * view.s, view.ty));
}
function resetView() {
  view.s = 1; view.tx = 0; view.ty = 0;
  applyView();
}
// (cx,cy)=wrap内ローカル座標を不動点にして倍率をfactor倍する
function zoomAt(factor, cx, cy) {
  const px = (cx - view.tx) / view.s;
  const py = (cy - view.ty) / view.s;
  view.s = Math.min(ZOOM_MAX, Math.max(1, view.s * factor));
  view.tx = cx - px * view.s;
  view.ty = cy - py * view.s;
  clampView();
  applyView();
}

$('#mo-zoom-in').addEventListener('click', () => zoomAt(1.5, wrap.clientWidth / 2, wrap.clientHeight / 2));
$('#mo-zoom-out').addEventListener('click', () => zoomAt(1 / 1.5, wrap.clientWidth / 2, wrap.clientHeight / 2));
$('#mo-zoom-label').addEventListener('click', resetView);
window.addEventListener('resize', () => { clampView(); applyView(); });

// Ctrl(⌘)+ホイール=ズーム(トラックパッドのピンチ含む)、ズーム中の素のホイール=パン
wrap.addEventListener('wheel', (e) => {
  if (!M.original) return;
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    const rect = wrap.getBoundingClientRect();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    zoomAt(Math.exp(-dy * 0.0022), e.clientX - rect.left, e.clientY - rect.top);
  } else if (view.s > 1) {
    e.preventDefault();
    view.tx -= e.deltaX;
    view.ty -= e.deltaY;
    clampView();
    applyView();
  }
}, { passive: false });

// Safariのページズームへのフォールバックを防ぐ
['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) =>
  wrap.addEventListener(ev, (e) => e.preventDefault()));

/* ---------- ポインタ操作(1本=描画 / 2本指=ピンチ・移動) ---------- */

const pointers = new Map();  // pointerId -> {x, y, type}
const spent = new Set();     // ジェスチャ後に残った指(描画に使わない)
let gesture = null;          // {d0, m0, s0, tx0, ty0}

function activeTouches() {
  return [...pointers.entries()].filter(([, p]) => p.type === 'touch');
}
function startGesture() {
  const t = activeTouches().slice(0, 2).map(([, p]) => p);
  if (t.length < 2) return;
  const rect = wrap.getBoundingClientRect();
  gesture = {
    d0: Math.max(10, Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y)),
    m0: { x: (t[0].x + t[1].x) / 2 - rect.left, y: (t[0].y + t[1].y) / 2 - rect.top },
    s0: view.s, tx0: view.tx, ty0: view.ty,
  };
}
function updateGesture() {
  if (!gesture) return;
  const t = activeTouches().slice(0, 2).map(([, p]) => p);
  if (t.length < 2) return;
  const rect = wrap.getBoundingClientRect();
  const d = Math.max(10, Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y));
  const m = { x: (t[0].x + t[1].x) / 2 - rect.left, y: (t[0].y + t[1].y) / 2 - rect.top };
  // ジェスチャ開始時に中点直下にあった点を、新しい中点直下に保つ
  const px = (gesture.m0.x - gesture.tx0) / gesture.s0;
  const py = (gesture.m0.y - gesture.ty0) / gesture.s0;
  view.s = Math.min(ZOOM_MAX, Math.max(1, gesture.s0 * d / gesture.d0));
  view.tx = m.x - px * view.s;
  view.ty = m.y - py * view.s;
  clampView();
  applyView();
}
function cancelDrawing() {
  M.drawing = null;
  ovctx.clearRect(0, 0, M.w, M.h);
}
function finishDrawing() {
  const d = M.drawing;
  M.drawing = null;
  ovctx.clearRect(0, 0, M.w, M.h);
  if (d.kind === 'rect') {
    const x = Math.min(d.sx, d.ex), y = Math.min(d.sy, d.ey);
    const w = Math.abs(d.ex - d.sx), h = Math.abs(d.ey - d.sy);
    const minSel = dispToImg(5); // 表示上5px未満は誤タップ扱い(ズーム中は画像上でより小さい選択も可)
    if (w < minSel || h < minSel) return;
    commit({ type: 'rect', x, y, w, h, effect: M.effect, bs: blockSize() });
  } else {
    commit({ type: 'brush', pts: d.pts, r: d.r, effect: M.effect, bs: blockSize() });
  }
}

wrap.addEventListener('pointerdown', (e) => {
  if (!M.original) return;
  if (e.target.closest('.zoom-ctrl')) return; // ズームボタンは通常のクリックに任せる
  e.preventDefault();
  try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* 合成イベント等 */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

  if (e.pointerType === 'touch' && activeTouches().length === 2) {
    // 2本目の指: Pencil描画中ならパームとして無視、指描画中なら破棄してジェスチャへ
    if (M.drawing && M.drawing.ptype !== 'touch') return;
    cancelDrawing();
    startGesture();
    return;
  }
  if (gesture || spent.has(e.pointerId) || M.drawing) return;

  const p = imgPos(e);
  if (M.mode === 'rect') {
    M.drawing = { id: e.pointerId, ptype: e.pointerType, kind: 'rect', sx: p[0], sy: p[1], ex: p[0], ey: p[1] };
  } else {
    M.drawing = { id: e.pointerId, ptype: e.pointerType, kind: 'brush', pts: [p], r: Math.max(3, dispToImg(M.brushDisp / 2)) };
  }
  drawOverlay();
});

wrap.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  }
  if (gesture) {
    if (e.pointerType === 'touch') updateGesture();
    return;
  }
  if (!M.drawing || e.pointerId !== M.drawing.id) return;
  e.preventDefault();
  const p = imgPos(e);
  if (M.drawing.kind === 'rect') {
    M.drawing.ex = p[0];
    M.drawing.ey = p[1];
  } else {
    M.drawing.pts.push(p);
  }
  drawOverlay();
});

wrap.addEventListener('pointerup', (e) => {
  const hadGesture = !!gesture;
  const wasSpent = spent.has(e.pointerId);
  pointers.delete(e.pointerId);
  spent.delete(e.pointerId);
  if (hadGesture) {
    if (activeTouches().length >= 2) {
      startGesture(); // 3本→2本など: 基準を取り直す
    } else {
      gesture = null;
      activeTouches().forEach(([id]) => spent.add(id)); // 残った指では描画を始めない
    }
    return;
  }
  if (wasSpent) return;
  if (M.drawing && e.pointerId === M.drawing.id) finishDrawing();
});

wrap.addEventListener('pointercancel', (e) => {
  pointers.delete(e.pointerId);
  spent.delete(e.pointerId);
  if (gesture) {
    if (activeTouches().length >= 2) startGesture();
    else {
      gesture = null;
      activeTouches().forEach(([id]) => spent.add(id));
    }
    return;
  }
  if (M.drawing && e.pointerId === M.drawing.id) cancelDrawing();
});

/* ---------- 履歴 ---------- */

function commit(op) {
  M.ops.push(op);
  M.redoStack = [];
  M.dirty = true;
  applyOp(op); // 追加分だけ適用
  updateUndoButtons();
}
function undo() {
  if (!M.ops.length) return;
  M.redoStack.push(M.ops.pop());
  renderAll();
  M.dirty = M.ops.length > 0;
  updateUndoButtons();
}
function redo() {
  const op = M.redoStack.pop();
  if (!op) return;
  M.ops.push(op);
  applyOp(op);
  M.dirty = true;
  updateUndoButtons();
}
function updateUndoButtons() {
  $('#mo-undo').disabled = M.ops.length === 0;
  $('#mo-redo').disabled = M.redoStack.length === 0;
}
$('#mo-undo').addEventListener('click', undo);
$('#mo-redo').addEventListener('click', redo);
document.addEventListener('keydown', (e) => {
  if ($('#view-mosaic').hidden || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
  e.preventDefault();
  if (e.shiftKey) redo(); else undo();
});

/* ---------- 設定・保存 ---------- */

segGroup($('#mo-mode'), 'mode', (v) => {
  M.mode = v;
  $('#mo-brush-row').hidden = v !== 'brush';
});
segGroup($('#mo-effect'), 'effect', (v) => {
  M.effect = v;
  $('#mo-strength-row').hidden = v !== 'mosaic';
});
segGroup($('#mo-strength'), 'strength', (v) => { M.strength = v; });
segGroup($('#mo-format'), 'format', (v) => { M.format = v; });
$('#mo-brush-size').addEventListener('input', (e) => {
  M.brushDisp = +e.target.value;
  const dot = $('#mo-brush-dot');
  dot.style.width = M.brushDisp + 'px';
  dot.style.height = M.brushDisp + 'px';
});

function reset() {
  M.original = null;
  M.ops = [];
  M.redoStack = [];
  M.dirty = false;
  resetView();
  $('#mo-edit').hidden = true;
  $('#mo-empty').hidden = false;
  updateUndoButtons();
}

$('#mo-new').addEventListener('click', () => {
  if (M.dirty && !confirm('編集内容を破棄して別の画像を読み込みますか?')) return;
  reset();
});

$('#mo-save').addEventListener('click', () => {
  if (!M.original) return;
  const type = M.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const ext = M.format === 'jpeg' ? '.jpg' : '.png';
  canvas.toBlob(async (blob) => {
    if (!blob) { toast('書き出しに失敗しました'); return; }
    const r = await saveBlob(blob, baseName(M.fileName) + '_mosaic' + ext);
    if (r === 'cancelled') return;
    M.dirty = false;
    toast('保存しました');
    setTimeout(() => { reset(); goHome(); }, 600);
  }, type, 0.9);
});

wireDrop($('#mo-drop'), $('#mo-input'), loadFile);

export const mosaicApi = {
  loadFile,
  viewState: () => ({ ...view }),
  canLeave() {
    return !M.dirty || confirm('編集内容を破棄してホームに戻りますか?');
  },
};
