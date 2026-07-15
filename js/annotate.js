// 注釈ツール(オブジェクト式: 矢印・直線・四角・楕円・テキスト・番号バッジ)
// 描いた後もタップで選択して移動・端点/角の変形・文字打ち直し・削除ができる。
import { $, toast, saveBlob, wireDrop, segGroup, goHome, baseName, fileToImage } from './ui.js';
import { createPinchView } from './viewzoom.js';
import { loadPdfLibs, openPdf, renderPageToCanvas } from './pdfvendor.js';

const A = {
  base: null, w: 0, h: 0,
  fileName: '',
  // PDFモード
  isPdf: false, srcBytes: null, doc: null,
  pageIdx: 0, pageCount: 1, pageStore: [], pageLoading: false,
  objs: [],
  history: [], future: [],   // objsのJSONスナップショット
  tool: 'arrow',
  color: '#e5484d',
  swLevel: 'mid',            // 線の太さ
  tsLevel: 'mid',            // 文字/バッジのサイズ
  format: 'png',
  sel: null,                 // 選択中オブジェクトid
  drag: null,                // {kind:'create'|'move'|'p1'|'p2'|'nw'|'ne'|'sw'|'se', id, start:[x,y], base, pre, pointerId, isTouch}
  dirty: false,
  lastTap: { t: 0, id: null },
  editing: null,             // テキスト編集中 {obj|null, pos, el}
};

const canvas = $('#an-canvas');
const overlay = $('#an-overlay');
const wrap = $('#an-canvas-wrap');
const stage = $('#an-stage');
const actx = canvas.getContext('2d');
const ovctx = overlay.getContext('2d');

const SW_K = { thin: 0.0045, mid: 0.0075, bold: 0.0115 };
const TS_K = { small: 0.032, mid: 0.048, large: 0.068 };
const longEdge = () => Math.max(A.w, A.h);
const swPx = (level) => Math.max(3, Math.round(longEdge() * SW_K[level]));
const tsPx = (level) => Math.max(14, Math.round(longEdge() * TS_K[level]));
let idSeq = 1;

/* ---------- 読み込み ---------- */

function clearPdfState() {
  if (A.doc) { try { A.doc.destroy(); } catch (e) { /* noop */ } }
  A.isPdf = false;
  A.srcBytes = null;
  A.doc = null;
  A.pageIdx = 0;
  A.pageCount = 1;
  A.pageStore = [];
  $('#an-pagenav').hidden = true;
  $('#an-savepage').hidden = true;
}

async function loadFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    await loadPdf(file);
    return;
  }
  let im;
  try {
    im = await fileToImage(file);
  } catch (e) {
    toast('この画像は読み込めませんでした(対応形式: PNG/JPEG/WebP/PDF)', 4200);
    return;
  }
  clearPdfState();
  let w = im.w, h = im.h;
  const MAX_EDGE = 4096;
  const long = Math.max(w, h);
  if (long > MAX_EDGE) {
    const k = MAX_EDGE / long;
    w = Math.round(w * k); h = Math.round(h * k);
  }
  A.base = document.createElement('canvas');
  A.base.width = w; A.base.height = h;
  A.base.getContext('2d').drawImage(im.src, 0, 0, w, h);
  im.release();
  A.w = w; A.h = h;
  A.objs = []; A.history = []; A.future = [];
  A.sel = null; A.drag = null; A.dirty = false;
  A.fileName = file.name;
  canvas.width = w; canvas.height = h;
  overlay.width = w; overlay.height = h;
  closeTextEditor(false);
  $('#an-empty').hidden = true;
  $('#an-edit').hidden = false;
  pinch.reset();
  render();
  updateUI();
}

/* ---------- PDFモード ---------- */

async function loadPdf(file) {
  try {
    await loadPdfLibs();
  } catch (e) {
    toast(e.message, 4200);
    return;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let doc;
  try {
    doc = await openPdf(bytes.slice());
  } catch (e) {
    toast('このPDFは開けませんでした(パスワード付き等)', 4200);
    return;
  }
  clearPdfState();
  A.isPdf = true;
  A.srcBytes = bytes;
  A.doc = doc;
  A.pageCount = doc.numPages;
  A.pageStore = new Array(doc.numPages);
  A.objs = []; A.history = []; A.future = [];
  A.sel = null; A.drag = null; A.dirty = false;
  A.fileName = file.name;
  closeTextEditor(true);
  $('#an-empty').hidden = true;
  $('#an-edit').hidden = false;
  $('#an-pagenav').hidden = doc.numPages <= 1;
  $('#an-savepage').hidden = false;
  await openPage(0);
}

function storeCurrentPage() {
  if (!A.isPdf) return;
  A.pageStore[A.pageIdx] = { objs: A.objs, history: A.history, future: A.future, w: A.w, h: A.h };
}

async function openPage(i) {
  A.pageLoading = true;
  updatePageNav();
  try {
    const page = await A.doc.getPage(i + 1);
    const cv = await renderPageToCanvas(page, 1600, 4096);
    A.pageIdx = i;
    A.base = cv;
    A.w = cv.width; A.h = cv.height;
    canvas.width = A.w; canvas.height = A.h;
    overlay.width = A.w; overlay.height = A.h;
    const st = A.pageStore[i];
    A.objs = st ? st.objs : [];
    A.history = st ? st.history : [];
    A.future = st ? st.future : [];
    A.sel = null; A.drag = null;
    pinch.reset();
    render();
    updateUI();
  } catch (e) {
    toast('ページの表示に失敗しました', 3600);
  }
  A.pageLoading = false;
  updatePageNav();
}

async function gotoPage(i) {
  if (!A.isPdf || A.pageLoading || i < 0 || i >= A.pageCount || i === A.pageIdx) return;
  commitTextEditor();
  storeCurrentPage();
  await openPage(i);
}

function updatePageNav() {
  $('#an-page-label').textContent = `${A.pageIdx + 1} / ${A.pageCount}`;
  $('#an-prev').disabled = A.pageLoading || A.pageIdx === 0;
  $('#an-next').disabled = A.pageLoading || A.pageIdx >= A.pageCount - 1;
}

// 注釈をページに焼き込んでPDFとして書き出す
async function savePdf() {
  commitTextEditor();
  A.sel = null;
  renderSel();
  storeCurrentPage();
  const { PDFDocument, degrees } = window.PDFLib;
  const pdfDoc = await PDFDocument.load(A.srcBytes);
  const pages = pdfDoc.getPages();
  let annotated = 0;
  for (let i = 0; i < A.pageCount; i++) {
    const st = A.pageStore[i];
    if (!st || !st.objs.length) continue;
    annotated++;
    const ov = document.createElement('canvas');
    ov.width = st.w; ov.height = st.h;
    const c = ov.getContext('2d');
    for (const o of st.objs) drawObj(c, o);
    const p = pages[i];
    const rot = ((p.getRotation().angle % 360) + 360) % 360;
    if (rot === 0) {
      const blob = await new Promise((r) => ov.toBlob(r, 'image/png'));
      const png = await pdfDoc.embedPng(await blob.arrayBuffer());
      p.drawImage(png, { x: 0, y: 0, width: p.getWidth(), height: p.getHeight() });
    } else {
      // 回転ページ: 表示見た目どおりに背景+注釈を合成し、回転なしの画像ページに置き換える
      const page = await A.doc.getPage(i + 1);
      const baseCv = await renderPageToCanvas(page, Math.max(st.w, st.h), 4096);
      const comp = document.createElement('canvas');
      comp.width = st.w; comp.height = st.h;
      const cc = comp.getContext('2d');
      cc.drawImage(baseCv, 0, 0, st.w, st.h);
      cc.drawImage(ov, 0, 0);
      const jb = await new Promise((r) => comp.toBlob(r, 'image/jpeg', 0.87));
      const jpg = await pdfDoc.embedJpg(await jb.arrayBuffer());
      const dispW = rot === 90 || rot === 270 ? p.getHeight() : p.getWidth();
      const dispH = rot === 90 || rot === 270 ? p.getWidth() : p.getHeight();
      p.setRotation(degrees(0));
      p.setSize(dispW, dispH);
      p.drawImage(jpg, { x: 0, y: 0, width: dispW, height: dispH });
    }
  }
  if (!annotated) { toast('注釈がまだありません'); return; }
  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const r = await saveBlob(blob, baseName(A.fileName) + '_annot.pdf');
  if (r === 'cancelled') return;
  A.dirty = false;
  toast(`保存しました(注釈${annotated}ページ / ${A.pageCount}ページ)`);
  setTimeout(() => { reset(); goHome(); }, 600);
}

/* ---------- 履歴 ---------- */

function snapshot() {
  A.history.push(JSON.stringify(A.objs));
  if (A.history.length > 60) A.history.shift();
  A.future = [];
  A.dirty = true;
}
function undo() {
  if (!A.history.length) return;
  A.future.push(JSON.stringify(A.objs));
  A.objs = JSON.parse(A.history.pop());
  A.sel = null; A.drag = null;
  render(); updateUI();
}
function redo() {
  if (!A.future.length) return;
  A.history.push(JSON.stringify(A.objs));
  A.objs = JSON.parse(A.future.pop());
  A.sel = null; A.drag = null;
  render(); updateUI();
}

/* ---------- 描画 ---------- */

function drawObj(ctx, o) {
  ctx.save();
  ctx.strokeStyle = o.color;
  ctx.fillStyle = o.color;
  ctx.lineJoin = ctx.lineCap = 'round';
  if (o.type === 'line' || o.type === 'arrow') {
    ctx.lineWidth = o.sw;
    const ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
    let ex = o.x2, ey = o.y2;
    if (o.type === 'arrow') {
      const hl = Math.max(o.sw * 4, 12);
      ex = o.x2 - Math.cos(ang) * hl * 0.7;
      ey = o.y2 - Math.sin(ang) * hl * 0.7;
    }
    ctx.beginPath();
    ctx.moveTo(o.x1, o.y1);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    if (o.type === 'arrow') {
      const hl = Math.max(o.sw * 4, 12), hw = Math.max(o.sw * 2.4, 7);
      ctx.beginPath();
      ctx.moveTo(o.x2, o.y2);
      ctx.lineTo(o.x2 - Math.cos(ang) * hl - Math.sin(ang) * hw * -1, o.y2 - Math.sin(ang) * hl + Math.cos(ang) * hw * -1);
      ctx.lineTo(o.x2 - Math.cos(ang) * hl + Math.sin(ang) * hw * -1, o.y2 - Math.sin(ang) * hl - Math.cos(ang) * hw * -1);
      ctx.closePath();
      ctx.fill();
    }
  } else if (o.type === 'rect') {
    ctx.lineWidth = o.sw;
    ctx.strokeRect(o.x, o.y, o.w, o.h);
  } else if (o.type === 'ellipse') {
    ctx.lineWidth = o.sw;
    ctx.beginPath();
    ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, Math.max(1, o.w / 2), Math.max(1, o.h / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (o.type === 'text') {
    const lines = String(o.text).split('\n');
    ctx.font = `700 ${o.size}px system-ui, -apple-system, "Hiragino Sans", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0,0,0,.4)';
    ctx.shadowBlur = o.size * 0.12;
    let mw = 0;
    lines.forEach((ln, i) => {
      ctx.fillText(ln, o.x, o.y + i * o.size * 1.3);
      mw = Math.max(mw, ctx.measureText(ln).width);
    });
    o._w = mw;
    o._h = lines.length * o.size * 1.3;
  } else if (o.type === 'badge') {
    ctx.beginPath();
    ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, o.r * 0.13);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(o.r * 1.15)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(o.n), o.x, o.y + o.r * 0.06);
  }
  ctx.restore();
}

function render() {
  if (!A.base) return;
  actx.clearRect(0, 0, A.w, A.h);
  actx.drawImage(A.base, 0, 0);
  for (const o of A.objs) drawObj(actx, o);
  renderSel();
}

function getBBox(o) {
  if (o.type === 'line' || o.type === 'arrow') {
    const p = o.sw;
    return { x: Math.min(o.x1, o.x2) - p, y: Math.min(o.y1, o.y2) - p, w: Math.abs(o.x2 - o.x1) + p * 2, h: Math.abs(o.y2 - o.y1) + p * 2 };
  }
  if (o.type === 'rect' || o.type === 'ellipse') return { x: o.x, y: o.y, w: o.w, h: o.h };
  if (o.type === 'text') return { x: o.x, y: o.y, w: o._w || o.size * 4, h: o._h || o.size * 1.3 };
  return { x: o.x - o.r, y: o.y - o.r, w: o.r * 2, h: o.r * 2 }; // badge
}

function handlePoints(o) {
  if (o.type === 'line' || o.type === 'arrow') {
    return [{ k: 'p1', x: o.x1, y: o.y1 }, { k: 'p2', x: o.x2, y: o.y2 }];
  }
  if (o.type === 'rect' || o.type === 'ellipse') {
    return [
      { k: 'nw', x: o.x, y: o.y }, { k: 'ne', x: o.x + o.w, y: o.y },
      { k: 'sw', x: o.x, y: o.y + o.h }, { k: 'se', x: o.x + o.w, y: o.y + o.h },
    ];
  }
  return [];
}

function renderSel() {
  ovctx.clearRect(0, 0, A.w, A.h);
  const o = selObj();
  if (!o) return;
  const b = getBBox(o);
  const pad = dispToImg(6);
  ovctx.save();
  ovctx.strokeStyle = accentColor();
  ovctx.lineWidth = Math.max(1.5, dispToImg(1.5));
  ovctx.setLineDash([dispToImg(5), dispToImg(4)]);
  ovctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
  ovctx.setLineDash([]);
  const hr = dispToImg(7);
  for (const hp of handlePoints(o)) {
    ovctx.beginPath();
    ovctx.arc(hp.x, hp.y, hr, 0, Math.PI * 2);
    ovctx.fillStyle = '#ffffff';
    ovctx.fill();
    ovctx.stroke();
  }
  ovctx.restore();
}

/* ---------- 座標・当たり判定 ---------- */

function imgPos(e) {
  const rect = overlay.getBoundingClientRect();
  return [
    (e.clientX - rect.left) * (A.w / rect.width),
    (e.clientY - rect.top) * (A.h / rect.height),
  ];
}
function dispToImg(v) {
  const rect = overlay.getBoundingClientRect();
  return v * (A.w / rect.width);
}
function accentColor() {
  return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2b6cb0';
}
const selObj = () => A.objs.find((o) => o.id === A.sel) || null;

function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

function hitTest(p) {
  const tol = Math.max(dispToImg(10), 8);
  for (let i = A.objs.length - 1; i >= 0; i--) {
    const o = A.objs[i];
    if (o.type === 'line' || o.type === 'arrow') {
      if (segDist(p[0], p[1], o.x1, o.y1, o.x2, o.y2) <= Math.max(tol, o.sw)) return o;
    } else {
      const b = getBBox(o);
      if (p[0] >= b.x - tol && p[0] <= b.x + b.w + tol && p[1] >= b.y - tol && p[1] <= b.y + b.h + tol) return o;
    }
  }
  return null;
}

function handleAt(p) {
  const o = selObj();
  if (!o) return null;
  const hr = Math.max(dispToImg(14), 10);
  for (const hp of handlePoints(o)) {
    if (Math.hypot(p[0] - hp.x, p[1] - hp.y) <= hr) return hp.k;
  }
  return null;
}

/* ---------- テキスト編集 ---------- */

function stageScale() { return wrap.clientWidth / A.w; } // 等倍時のcss px / 画像px

function openTextEditor(obj, pos) {
  closeTextEditor(true);
  const k = stageScale();
  const size = obj ? obj.size : tsPx(A.tsLevel);
  const box = document.createElement('div');
  box.className = 'txt-edit';
  const x = obj ? obj.x : pos[0];
  const y = obj ? obj.y : pos[1];
  box.style.left = (x * k) + 'px';
  box.style.top = (y * k - 4) + 'px';
  const ta = document.createElement('textarea');
  ta.rows = 1;
  ta.value = obj ? obj.text : '';
  ta.style.fontSize = (size * k) + 'px';
  ta.style.color = obj ? obj.color : A.color;
  const done = document.createElement('button');
  done.type = 'button';
  done.textContent = '完了';
  box.appendChild(ta);
  box.appendChild(done);
  stage.appendChild(box);
  A.editing = { obj, pos: [x, y], el: box, committed: false };
  const grow = () => { ta.rows = Math.max(1, ta.value.split('\n').length); };
  ta.addEventListener('input', grow);
  grow();
  setTimeout(() => ta.focus(), 30);
  const commit = () => commitTextEditor();
  done.addEventListener('click', commit);
  ta.addEventListener('blur', () => setTimeout(commit, 80)); // 完了ボタンのclickを先に通す
}

function commitTextEditor() {
  const ed = A.editing;
  if (!ed || ed.committed) return;
  ed.committed = true;
  const ta = ed.el.querySelector('textarea');
  const text = ta.value.replace(/\s+$/, '');
  if (ed.obj) {
    if (text === ed.obj.text) { /* 変更なし */ }
    else {
      snapshot();
      if (!text) A.objs = A.objs.filter((o) => o.id !== ed.obj.id);
      else ed.obj.text = text;
    }
  } else if (text) {
    snapshot();
    const o = { id: idSeq++, type: 'text', x: ed.pos[0], y: ed.pos[1], text, size: tsPx(A.tsLevel), color: A.color };
    A.objs.push(o);
    A.sel = o.id;
  }
  closeTextEditor(false);
  render(); updateUI();
}

function closeTextEditor(silent) {
  if (A.editing) {
    if (!silent && !A.editing.committed) { A.editing.committed = true; }
    A.editing.el.remove();
    A.editing = null;
  }
}

/* ---------- ポインタツール ---------- */

function beginDrag(kind, o, p, e) {
  A.drag = {
    kind, id: o.id, start: p,
    base: JSON.parse(JSON.stringify(o)),
    pre: JSON.stringify(A.objs),
    pointerId: e.pointerId, isTouch: e.pointerType === 'touch',
  };
  A.history.push(A.drag.pre);
  if (A.history.length > 60) A.history.shift();
  A.future = [];
}

function toolStart(e) {
  if (!A.base || A.editing) { if (A.editing) commitTextEditor(); return; }
  const p = imgPos(e);

  if (A.tool === 'select') {
    const hk = handleAt(p);
    if (hk) { beginDrag(hk, selObj(), p, e); return; }
    const hit = hitTest(p);
    if (hit) {
      const now = performance.now();
      if (hit.type === 'text' && A.lastTap.id === hit.id && now - A.lastTap.t < 380) {
        A.sel = hit.id;
        renderSel();
        openTextEditor(hit, null);
        A.lastTap = { t: 0, id: null };
        return;
      }
      A.lastTap = { t: now, id: hit.id };
      A.sel = hit.id;
      beginDrag('move', hit, p, e);
      renderSel(); updateUI();
    } else {
      A.sel = null;
      A.lastTap = { t: 0, id: null };
      renderSel(); updateUI();
    }
    return;
  }

  if (A.tool === 'text') {
    openTextEditor(null, p);
    return;
  }
  if (A.tool === 'badge') {
    snapshot();
    const r = Math.round(tsPx(A.tsLevel) * 0.72);
    const n = A.objs.filter((o) => o.type === 'badge').reduce((m, o) => Math.max(m, o.n), 0) + 1;
    const o = { id: idSeq++, type: 'badge', x: p[0], y: p[1], n, r, color: A.color };
    A.objs.push(o);
    A.sel = o.id;
    render(); updateUI();
    return;
  }

  // 図形の新規ドラッグ作成
  let o;
  const sw = swPx(A.swLevel);
  if (A.tool === 'arrow' || A.tool === 'line') {
    o = { id: idSeq++, type: A.tool, x1: p[0], y1: p[1], x2: p[0], y2: p[1], sw, color: A.color };
  } else {
    o = { id: idSeq++, type: A.tool, x: p[0], y: p[1], w: 1, h: 1, sw, color: A.color };
  }
  A.objs.push(o);
  A.sel = o.id;
  beginDrag('create', o, p, e);
  render(); updateUI();
}

function toolMove(e) {
  if (!A.drag || e.pointerId !== A.drag.pointerId) return;
  e.preventDefault();
  const o = selObj();
  if (!o) return;
  const p = imgPos(e);
  const d = A.drag;
  const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
  if (d.kind === 'create') {
    if (o.type === 'line' || o.type === 'arrow') { o.x2 = p[0]; o.y2 = p[1]; }
    else { o.x = Math.min(d.base.x, p[0]); o.y = Math.min(d.base.y, p[1]); o.w = Math.abs(p[0] - d.base.x); o.h = Math.abs(p[1] - d.base.y); }
  } else if (d.kind === 'move') {
    if (o.type === 'line' || o.type === 'arrow') {
      o.x1 = d.base.x1 + dx; o.y1 = d.base.y1 + dy;
      o.x2 = d.base.x2 + dx; o.y2 = d.base.y2 + dy;
    } else {
      o.x = d.base.x + dx; o.y = d.base.y + dy;
    }
  } else if (d.kind === 'p1') { o.x1 = p[0]; o.y1 = p[1]; }
  else if (d.kind === 'p2') { o.x2 = p[0]; o.y2 = p[1]; }
  else {
    // 角リサイズ: 反対側の角を固定
    const b = d.base;
    const fx = d.kind.includes('w') ? b.x + b.w : b.x; // 固定x
    const fy = d.kind.includes('n') ? b.y + b.h : b.y; // 固定y
    o.x = Math.min(fx, p[0]); o.y = Math.min(fy, p[1]);
    o.w = Math.abs(p[0] - fx); o.h = Math.abs(p[1] - fy);
  }
  render();
}

function toolEnd(e) {
  if (!A.drag || e.pointerId !== A.drag.pointerId) return;
  const d = A.drag;
  A.drag = null;
  const o = selObj();
  if (o && d.kind === 'create') {
    const min = dispToImg(6);
    const tiny = (o.type === 'line' || o.type === 'arrow')
      ? Math.hypot(o.x2 - o.x1, o.y2 - o.y1) < min
      : (o.w < min && o.h < min);
    if (tiny) { // 誤タップ: 作成を取り消し
      A.objs = JSON.parse(A.history.pop());
      A.sel = null;
      render(); updateUI();
      return;
    }
  }
  // 実質変化なしのドラッグは履歴に残さない
  if (JSON.stringify(A.objs) === d.pre) A.history.pop();
  else A.dirty = true;
  renderSel(); updateUI();
}

function toolCancel(e) {
  if (!A.drag || e.pointerId !== A.drag.pointerId) return;
  A.objs = JSON.parse(A.history.pop());
  A.drag = null;
  A.sel = null;
  render(); updateUI();
}

const pinch = createPinchView({
  wrap, stage,
  btnIn: $('#an-zoom-in'), btnOut: $('#an-zoom-out'), btnLabel: $('#an-zoom-label'),
  ignoreSelector: '.zoom-ctrl, .txt-edit',
  enabled: () => !!A.base,
  tool: {
    start: toolStart,
    move: toolMove,
    end: toolEnd,
    cancel: toolCancel,
    activePointer: () => (A.drag ? { id: A.drag.pointerId, isTouch: A.drag.isTouch } : null),
    cancelActive: () => { if (A.drag) toolCancel({ pointerId: A.drag.pointerId }); },
  },
});

/* ---------- UI ---------- */

const toolSeg = segGroup($('#an-tools'), 'tool', (v) => {
  A.tool = v;
  if (v !== 'select') { A.sel = null; renderSel(); }
  updateUI();
});

document.querySelectorAll('#an-colors .color-dot').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#an-colors .color-dot').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    A.color = btn.dataset.color;
    const o = selObj();
    if (o) { snapshot(); o.color = A.color; render(); }
  });
});

segGroup($('#an-sw'), 'sw', (v) => {
  A.swLevel = v;
  const o = selObj();
  if (o && (o.type === 'arrow' || o.type === 'line' || o.type === 'rect' || o.type === 'ellipse')) {
    snapshot(); o.sw = swPx(v); render();
  }
});
segGroup($('#an-ts'), 'ts', (v) => {
  A.tsLevel = v;
  const o = selObj();
  if (o && o.type === 'text') { snapshot(); o.size = tsPx(v); render(); }
  if (o && o.type === 'badge') { snapshot(); o.r = Math.round(tsPx(v) * 0.72); render(); }
});
segGroup($('#an-format'), 'format', (v) => { A.format = v; });

$('#an-delete').addEventListener('click', () => {
  if (!A.sel) return;
  snapshot();
  A.objs = A.objs.filter((o) => o.id !== A.sel);
  A.sel = null;
  render(); updateUI();
});

const TYPE_LABEL = { arrow: '矢印', line: '直線', rect: '四角枠', ellipse: '楕円枠', text: 'テキスト', badge: '番号バッジ' };
function updateUI() {
  $('#an-undo').disabled = A.history.length === 0;
  $('#an-redo').disabled = A.future.length === 0;
  const o = selObj();
  $('#an-sel-row').hidden = !o;
  if (o) $('#an-sel-label').textContent = TYPE_LABEL[o.type] + 'を選択中';
}

$('#an-undo').addEventListener('click', undo);
$('#an-redo').addEventListener('click', redo);
document.addEventListener('keydown', (e) => {
  if ($('#view-annotate').hidden) return;
  const typing = document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT');
  if (typing) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && A.sel) {
    e.preventDefault();
    $('#an-delete').click();
  }
});

/* ---------- 保存・リセット ---------- */

function reset() {
  A.base = null;
  A.objs = []; A.history = []; A.future = [];
  A.sel = null; A.drag = null; A.dirty = false;
  clearPdfState();
  closeTextEditor(true);
  pinch.reset();
  $('#an-edit').hidden = true;
  $('#an-empty').hidden = false;
}

$('#an-new').addEventListener('click', () => {
  if (A.dirty && !confirm('編集内容を破棄して別の画像を読み込みますか?')) return;
  reset();
});

$('#an-save').addEventListener('click', () => {
  if (!A.base) return;
  if (A.isPdf) {
    savePdf().catch((e) => toast('保存に失敗しました: ' + (e && e.message ? e.message : e), 4200));
    return;
  }
  commitTextEditor();
  A.sel = null;
  renderSel();
  const type = A.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const ext = A.format === 'jpeg' ? '.jpg' : '.png';
  canvas.toBlob(async (blob) => {
    if (!blob) { toast('書き出しに失敗しました'); return; }
    const r = await saveBlob(blob, baseName(A.fileName) + '_annot' + ext);
    if (r === 'cancelled') return;
    A.dirty = false;
    toast('保存しました');
    setTimeout(() => { reset(); goHome(); }, 600);
  }, type, 0.9);
});

$('#an-savepage').addEventListener('click', () => {
  if (!A.base) return;
  commitTextEditor();
  A.sel = null;
  renderSel();
  canvas.toBlob(async (blob) => {
    if (!blob) { toast('書き出しに失敗しました'); return; }
    const r = await saveBlob(blob, `${baseName(A.fileName)}_p${A.pageIdx + 1}_annot.png`);
    if (r !== 'cancelled') toast('このページを画像で保存しました');
  }, 'image/png');
});

$('#an-prev').addEventListener('click', () => gotoPage(A.pageIdx - 1));
$('#an-next').addEventListener('click', () => gotoPage(A.pageIdx + 1));

wireDrop($('#an-drop'), $('#an-input'), loadFile);

export const annotateApi = {
  loadFile,
  gotoPage,
  state: () => ({
    objs: A.objs.length, sel: A.sel, tool: A.tool, types: A.objs.map((o) => o.type),
    isPdf: A.isPdf, pageIdx: A.pageIdx, pageCount: A.pageCount,
  }),
  objAt: (i) => JSON.parse(JSON.stringify(A.objs[i] || null)),
  canLeave() {
    return !A.dirty || confirm('編集内容を破棄してホームに戻りますか?');
  },
};
