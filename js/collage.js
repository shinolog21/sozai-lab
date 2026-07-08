// コラージュツール(テンプレート式・セル内でドラッグ/ピンチ/ホイール調整)
import { $, toast, saveBlob, segGroup, goHome, fileToImage } from './ui.js';

const W = 1600; // 出力幅は固定、比率で高さが決まる
const ASPECT_H = { '16:9': 900, '3:2': 1067, '4:3': 1200, '1:1': 1600 };

function grid(cols, rows) {
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({ x: c / cols, y: r / rows, w: 1 / cols, h: 1 / rows });
    }
  }
  return cells;
}
const TEMPLATES = [
  { id: '2h', label: '2枚', cells: grid(2, 1) },
  { id: '2v', label: '2枚 縦', cells: grid(1, 2) },
  { id: '3h', label: '3枚', cells: grid(3, 1) },
  { id: '1p2', label: '1+2', cells: [{ x: 0, y: 0, w: 2 / 3, h: 1 }, { x: 2 / 3, y: 0, w: 1 / 3, h: 0.5 }, { x: 2 / 3, y: 0.5, w: 1 / 3, h: 0.5 }] },
  { id: '4g', label: '4枚', cells: grid(2, 2) },
  { id: '1p3', label: '1+3', cells: [{ x: 0, y: 0, w: 0.7, h: 1 }, { x: 0.7, y: 0, w: 0.3, h: 1 / 3 }, { x: 0.7, y: 1 / 3, w: 0.3, h: 1 / 3 }, { x: 0.7, y: 2 / 3, w: 0.3, h: 1 / 3 }] },
  { id: '6g', label: '6枚', cells: grid(3, 2) },
  { id: '8g', label: '8枚', cells: grid(4, 2) },
  { id: '9g', label: '9枚', cells: grid(3, 3) },
  { id: '10g', label: '10枚', cells: grid(5, 2) },
  { id: '12g', label: '12枚', cells: grid(4, 3) },
];

const C = {
  template: TEMPLATES[0],
  aspect: '16:9',
  gap: 12,          // 0 | 12 | 24
  bg: '#ffffff',
  radius: 0,        // 0 | 16
  format: 'jpeg',
  cells: [null, null], // {img, iw, ih, uz, ox, oy} | null
  selCell: -1,
  targetCell: -1,   // ファイル選択で埋める先頭セル
  dirty: false,
};

const canvas = $('#co-canvas');
const wrap = $('#co-canvas-wrap');
const ctx = canvas.getContext('2d');
const fileInput = $('#co-input');

/* ---------- レイアウト ---------- */

function canvasH() { return ASPECT_H[C.aspect]; }

function cellRects() {
  const g = C.gap, H = canvasH();
  return C.template.cells.map((c) => ({
    x: g / 2 + c.x * (W - g) + g / 2,
    y: g / 2 + c.y * (H - g) + g / 2,
    w: c.w * (W - g) - g,
    h: c.h * (H - g) - g,
  }));
}

function roundRectPath(c, x, y, w, h, r) {
  if (r <= 0 || !c.roundRect) { c.rect(x, y, w, h); return; }
  c.roundRect(x, y, w, h, r);
}

/* ---------- 描画 ---------- */

function render() {
  const H = canvasH();
  if (canvas.height !== H) canvas.height = H;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const rects = cellRects();
  rects.forEach((r, i) => {
    const cell = C.cells[i];
    if (cell && cell.img) {
      const base = Math.max(r.w / cell.iw, r.h / cell.ih);
      const s = base * cell.uz;
      const sw = r.w / s, sh = r.h / s;
      cell.ox = cell.iw <= sw ? cell.iw / 2 : Math.max(sw / 2, Math.min(cell.iw - sw / 2, cell.ox));
      cell.oy = cell.ih <= sh ? cell.ih / 2 : Math.max(sh / 2, Math.min(cell.ih - sh / 2, cell.oy));
      ctx.save();
      ctx.beginPath();
      roundRectPath(ctx, r.x, r.y, r.w, r.h, C.radius);
      ctx.clip();
      ctx.drawImage(cell.img, cell.ox - sw / 2, cell.oy - sh / 2, sw, sh, r.x, r.y, r.w, r.h);
      ctx.restore();
    } else {
      // 空セル
      ctx.save();
      ctx.strokeStyle = 'rgba(125,145,165,.55)';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 9]);
      ctx.beginPath();
      roundRectPath(ctx, r.x + 5, r.y + 5, r.w - 10, r.h - 10, Math.max(0, C.radius - 4));
      ctx.stroke();
      ctx.setLineDash([]);
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      const a = Math.min(24, r.w * 0.12, r.h * 0.2);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - a, cy); ctx.lineTo(cx + a, cy);
      ctx.moveTo(cx, cy - a); ctx.lineTo(cx, cy + a);
      ctx.stroke();
      if (r.h > 130 && r.w > 200) {
        ctx.fillStyle = 'rgba(125,145,165,.8)';
        ctx.font = '600 26px system-ui, -apple-system, "Hiragino Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('タップして写真を追加', cx, cy + a + 40);
      }
      ctx.restore();
    }
    if (i === C.selCell) {
      ctx.save();
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2b6cb0';
      ctx.lineWidth = 7;
      ctx.beginPath();
      roundRectPath(ctx, r.x + 3, r.y + 3, r.w - 6, r.h - 6, Math.max(0, C.radius - 3));
      ctx.stroke();
      ctx.restore();
    }
  });
  updateUI();
}

/* ---------- 画像読み込み ---------- */

async function fileToCell(file) {
  let im;
  try {
    im = await fileToImage(file);
  } catch (e) {
    return null;
  }
  let w = im.w, h = im.h;
  const MAX = 1600; // セル表示には十分(メモリ対策)
  const long = Math.max(w, h);
  if (long > MAX) {
    const k = MAX / long;
    w = Math.round(w * k); h = Math.round(h * k);
  }
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(im.src, 0, 0, w, h);
  im.release();
  return { img: cv, iw: w, ih: h, uz: 1, ox: w / 2, oy: h / 2 };
}

async function addFiles(files, startCell = -1) {
  const list = [...files];
  if (!list.length) return;
  let idx = startCell;
  let placed = 0, failed = 0;
  for (const f of list) {
    // 次の配置先: 指定セル(空きに限らず差し替え) → 以降は空きセル
    let target = -1;
    if (idx >= 0 && placed === 0) target = idx;
    else target = C.cells.findIndex((c, i) => !c && (placed > 0 || startCell < 0 || i > idx));
    if (target < 0) target = C.cells.findIndex((c) => !c);
    if (target < 0) break; // 満杯
    const cell = await fileToCell(f);
    if (!cell) { failed++; continue; }
    C.cells[target] = cell;
    C.dirty = true;
    placed++;
  }
  if (failed) toast(`${failed}枚は読み込めませんでした`, 3200);
  const over = list.length - placed - failed;
  if (over > 0) toast(`セルが足りず${over}枚は配置しませんでした`, 3200);
  C.selCell = -1;
  render();
}

/* ---------- ポインタ操作(セル内 パン/ピンチ/ホイール) ---------- */

const pointers = new Map();
let drag = null;    // {id, cell, lastC:[x,y], startClient:[x,y], moved}
let gesture = null; // {cell, d0, uz0}

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left) * (W / r.width), (e.clientY - r.top) * (canvasH() / r.height)];
}
function cellAt(p) {
  const rects = cellRects();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h) return i;
  }
  return -1;
}
function activeTouches() {
  return [...pointers.values()].filter((p) => p.type === 'touch');
}

wrap.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* 合成イベント等 */ }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (e.pointerType === 'touch' && activeTouches().length === 2) {
    drag = null;
    const t = activeTouches().slice(0, 2);
    const mid = { clientX: (t[0].x + t[1].x) / 2, clientY: (t[0].y + t[1].y) / 2 };
    const ci = cellAt(canvasPos(mid));
    if (ci >= 0 && C.cells[ci]) {
      gesture = { cell: ci, d0: Math.max(10, Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y)), uz0: C.cells[ci].uz };
    }
    return;
  }
  if (gesture) return;
  const p = canvasPos(e);
  const ci = cellAt(p);
  drag = { id: e.pointerId, cell: ci, lastC: p, startClient: [e.clientX, e.clientY], moved: false };
});

wrap.addEventListener('pointermove', (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (gesture) {
    const t = activeTouches().slice(0, 2);
    if (t.length < 2) return;
    const d = Math.max(10, Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y));
    const cell = C.cells[gesture.cell];
    if (cell) {
      cell.uz = Math.min(4, Math.max(1, gesture.uz0 * d / gesture.d0));
      C.dirty = true;
      render();
    }
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  e.preventDefault();
  const p = canvasPos(e);
  if (!drag.moved && Math.hypot(e.clientX - drag.startClient[0], e.clientY - drag.startClient[1]) > 7) drag.moved = true;
  if (drag.moved && drag.cell >= 0 && C.cells[drag.cell]) {
    const cell = C.cells[drag.cell];
    const rects = cellRects();
    const r = rects[drag.cell];
    const base = Math.max(r.w / cell.iw, r.h / cell.ih);
    const s = base * cell.uz;
    cell.ox -= (p[0] - drag.lastC[0]) / s;
    cell.oy -= (p[1] - drag.lastC[1]) / s;
    C.dirty = true;
    render();
  }
  drag.lastC = p;
});

function pointerEnd(e) {
  pointers.delete(e.pointerId);
  if (gesture) {
    if (activeTouches().length < 2) gesture = null;
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  if (d.moved || d.cell < 0) return;
  // タップ: 空セル→写真選択 / 埋まったセル→選択
  if (!C.cells[d.cell]) {
    C.targetCell = d.cell;
    fileInput.click();
  } else {
    C.selCell = C.selCell === d.cell ? -1 : d.cell;
    render();
  }
}
wrap.addEventListener('pointerup', pointerEnd);
wrap.addEventListener('pointercancel', (e) => {
  pointers.delete(e.pointerId);
  if (gesture && activeTouches().length < 2) gesture = null;
  if (drag && e.pointerId === drag.id) drag = null;
});

wrap.addEventListener('wheel', (e) => {
  const ci = cellAt(canvasPos(e));
  if (ci < 0 || !C.cells[ci]) return;
  e.preventDefault();
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  const cell = C.cells[ci];
  cell.uz = Math.min(4, Math.max(1, cell.uz * Math.exp(-dy * 0.0022)));
  C.dirty = true;
  render();
}, { passive: false });

/* ---------- テンプレート・設定UI ---------- */

function buildTemplatePicker() {
  const box = $('#co-templates');
  TEMPLATES.forEach((t) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tpl-btn' + (t === C.template ? ' on' : '');
    btn.dataset.tpl = t.id;
    const prev = document.createElement('span');
    prev.className = 'tpl-prev';
    t.cells.forEach((c) => {
      const d = document.createElement('i');
      d.style.left = (c.x * 100) + '%';
      d.style.top = (c.y * 100) + '%';
      d.style.width = (c.w * 100) + '%';
      d.style.height = (c.h * 100) + '%';
      prev.appendChild(d);
    });
    const lb = document.createElement('span');
    lb.className = 'tpl-label';
    lb.textContent = t.label;
    btn.appendChild(prev);
    btn.appendChild(lb);
    btn.addEventListener('click', () => setTemplate(t));
    box.appendChild(btn);
  });
}

function setTemplate(t) {
  const filled = C.cells.filter(Boolean);
  const n = t.cells.length;
  if (filled.length > n) toast(`セルが減るため${filled.length - n}枚は外しました`, 3200);
  const next = new Array(n).fill(null);
  filled.slice(0, n).forEach((c, i) => { next[i] = c; });
  C.template = t;
  C.cells = next;
  C.selCell = -1;
  document.querySelectorAll('#co-templates .tpl-btn').forEach((b) => b.classList.toggle('on', b.dataset.tpl === t.id));
  render();
}

segGroup($('#co-aspect'), 'aspect', (v) => { C.aspect = v; render(); });
segGroup($('#co-gap'), 'gap', (v) => { C.gap = +v; render(); });
segGroup($('#co-bg'), 'bg', (v) => { C.bg = v; render(); });
segGroup($('#co-radius'), 'radius', (v) => { C.radius = +v; render(); });
segGroup($('#co-format'), 'format', (v) => { C.format = v; });

fileInput.addEventListener('change', () => {
  if (fileInput.files.length) addFiles(fileInput.files, C.targetCell);
  C.targetCell = -1;
  fileInput.value = '';
});
$('#co-add').addEventListener('click', () => {
  C.targetCell = C.cells.findIndex((c) => !c);
  fileInput.click();
});
$('#co-replace').addEventListener('click', () => {
  if (C.selCell < 0) return;
  C.targetCell = C.selCell;
  fileInput.click();
});
$('#co-remove').addEventListener('click', () => {
  if (C.selCell < 0) return;
  C.cells[C.selCell] = null;
  C.selCell = -1;
  render();
});
$('#co-clear').addEventListener('click', () => {
  if (C.cells.some(Boolean) && !confirm('すべての写真を外してやり直しますか?')) return;
  C.cells = new Array(C.template.cells.length).fill(null);
  C.selCell = -1;
  C.dirty = false;
  render();
});

function updateUI() {
  const filledN = C.cells.filter(Boolean).length;
  $('#co-count').textContent = `${filledN}/${C.cells.length}枚`;
  $('#co-cell-row').hidden = C.selCell < 0;
  $('#co-save').disabled = filledN === 0;
}

/* ---------- 保存 ---------- */

$('#co-save').addEventListener('click', () => {
  if (!C.cells.some(Boolean)) return;
  C.selCell = -1;
  render();
  const type = C.format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = C.format === 'png' ? '.png' : '.jpg';
  const d = new Date();
  const z = (v) => String(v).padStart(2, '0');
  const name = `collage-${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${ext}`;
  canvas.toBlob(async (blob) => {
    if (!blob) { toast('書き出しに失敗しました'); return; }
    const r = await saveBlob(blob, name);
    if (r === 'cancelled') return;
    C.dirty = false;
    toast('保存しました');
    setTimeout(() => {
      C.cells = new Array(C.template.cells.length).fill(null);
      C.selCell = -1;
      render();
      goHome();
    }, 600);
  }, type, 0.9);
});

buildTemplatePicker();
render();

export const collageApi = {
  addFiles: (files) => addFiles(files),
  state: () => ({
    template: C.template.id,
    cells: C.cells.map((c) => (c ? { uz: Math.round(c.uz * 100) / 100, ox: Math.round(c.ox), oy: Math.round(c.oy) } : null)),
    sel: C.selCell,
  }),
  canLeave() {
    return !C.dirty || confirm('作成中のコラージュを破棄してホームに戻りますか?');
  },
};
