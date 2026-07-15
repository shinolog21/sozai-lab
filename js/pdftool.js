// PDFツール: 結合・分割(ページ抽出)・圧縮
import { $, toast, saveBlob, segGroup, tick, fmtMB, baseName } from './ui.js';
import { loadPdfLibs, openPdf, renderPageToCanvas } from './pdfvendor.js';

const P = {
  files: [],        // {id, name, bytes(Uint8Array), doc(pdfjs), pageCount, el}
  sel: new Set(),   // `${fileId}:${pageIdx}`
  cmode: 'light',   // light(再保存軽量化) | image(画像化)
  dpi: '96',
  cq: 'mid',        // high|mid|low
  busy: false,
  abort: false,
};
const CQ = { high: 0.85, mid: 0.75, low: 0.6 };
const THUMB_LIMIT = 300;
let idSeq = 1;

const filesEl = $('#pd-files');

/* ---------- 追加・サムネイル ---------- */

async function addFiles(files) {
  const list = [...files].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!list.length) { toast('PDFファイルを選んでください'); return; }
  try {
    await loadPdfLibs();
  } catch (e) {
    toast(e.message, 4200);
    return;
  }
  for (const f of list) {
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const doc = await openPdf(bytes.slice());
      const entry = { id: idSeq++, name: f.name, bytes, doc, pageCount: doc.numPages, el: null };
      P.files.push(entry);
      buildFileGroup(entry);
      renderThumbs(entry); // 非同期で描いていく
    } catch (e) {
      toast(`${f.name} を読み込めませんでした(パスワード付き等)`, 4200);
    }
  }
  updateUI();
}

function buildFileGroup(entry) {
  const box = document.createElement('div');
  box.className = 'pd-file';
  box.dataset.id = entry.id;
  box.innerHTML = `
    <div class="pd-file-head">
      <span class="pd-file-name">${entry.name}</span>
      <span class="pd-file-pages num">${entry.pageCount}ページ</span>
      <span class="pd-file-btns">
        <button class="iconbtn pd-up" type="button" aria-label="上へ">↑</button>
        <button class="iconbtn pd-down" type="button" aria-label="下へ">↓</button>
        <button class="btn-mini pd-toggle" type="button">全選択</button>
        <button class="iconbtn pd-remove" type="button" aria-label="削除">✕</button>
      </span>
    </div>
    <div class="pd-thumbs"></div>
    <p class="hint pd-limit" hidden>大きいPDFのため先頭${THUMB_LIMIT}ページのみ表示しています</p>`;
  filesEl.appendChild(box);
  entry.el = box;

  box.querySelector('.pd-remove').addEventListener('click', () => removeFile(entry.id));
  box.querySelector('.pd-up').addEventListener('click', () => moveFile(entry.id, -1));
  box.querySelector('.pd-down').addEventListener('click', () => moveFile(entry.id, 1));
  box.querySelector('.pd-toggle').addEventListener('click', () => {
    const keys = [...Array(entry.pageCount).keys()].map((i) => `${entry.id}:${i}`);
    const allOn = keys.every((k) => P.sel.has(k));
    keys.forEach((k) => (allOn ? P.sel.delete(k) : P.sel.add(k)));
    box.querySelectorAll('.page-thumb').forEach((t) => t.classList.toggle('on', P.sel.has(t.dataset.key)));
    updateUI();
  });
  box.querySelector('.pd-thumbs').addEventListener('click', (e) => {
    const t = e.target.closest('.page-thumb');
    if (!t) return;
    const k = t.dataset.key;
    if (P.sel.has(k)) P.sel.delete(k); else P.sel.add(k);
    t.classList.toggle('on', P.sel.has(k));
    updateUI();
  });
}

async function renderThumbs(entry) {
  const grid = entry.el.querySelector('.pd-thumbs');
  const n = Math.min(entry.pageCount, THUMB_LIMIT);
  entry.el.querySelector('.pd-limit').hidden = entry.pageCount <= THUMB_LIMIT;
  for (let i = 0; i < n; i++) {
    if (!P.files.includes(entry)) return; // 途中で削除された
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'page-thumb';
    btn.dataset.key = `${entry.id}:${i}`;
    const num = document.createElement('span');
    num.className = 'pnum num';
    num.textContent = i + 1;
    try {
      const page = await entry.doc.getPage(i + 1);
      const cv = await renderPageToCanvas(page, 150, 300);
      btn.appendChild(cv);
    } catch (e) { /* 個別ページの描画失敗は無視 */ }
    btn.appendChild(num);
    grid.appendChild(btn);
    if (i % 4 === 3) await tick();
  }
}

function removeFile(id) {
  const i = P.files.findIndex((f) => f.id === id);
  if (i < 0) return;
  try { P.files[i].doc.destroy(); } catch (e) { /* noop */ }
  P.files[i].el.remove();
  [...P.sel].forEach((k) => { if (k.startsWith(id + ':')) P.sel.delete(k); });
  P.files.splice(i, 1);
  updateUI();
}

function moveFile(id, dir) {
  const i = P.files.findIndex((f) => f.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= P.files.length) return;
  [P.files[i], P.files[j]] = [P.files[j], P.files[i]];
  const el = P.files[j].el; // 移動したファイルのDOMを並べ替え
  if (dir < 0) filesEl.insertBefore(el, P.files[j + 1].el);
  else filesEl.insertBefore(P.files[j - 1].el, el);
  updateUI();
}

function updateUI() {
  const total = P.files.reduce((s, f) => s + f.pageCount, 0);
  $('#pd-count').textContent = P.files.length ? `${P.files.length}ファイル / ${total}ページ` : '';
  $('#pd-selinfo').textContent = `${P.sel.size}ページ選択中`;
  $('#pd-extract').disabled = P.busy || P.sel.size === 0;
  $('#pd-merge').disabled = P.busy || P.files.length === 0;
  $('#pd-compress').disabled = P.busy || P.files.length === 0;
  $('#pd-empty-note').hidden = P.files.length > 0;
  $('#pd-imgopts').hidden = P.cmode !== 'image';
}

/* ---------- 進捗 ---------- */

function setProgress(show, ratio, text) {
  $('#pd-prog').style.display = show ? 'block' : 'none';
  if (show) $('#pd-bar').style.width = Math.round(ratio * 100) + '%';
  $('#pd-prog-text').textContent = text || '';
  $('#pd-cancel').hidden = !show;
}

const abortErr = () => Object.assign(new Error('中断'), { name: 'AbortError' });

async function withBusy(fn) {
  if (P.busy) return;
  P.busy = true;
  P.abort = false;
  updateUI();
  try {
    await fn();
  } catch (e) {
    if (e && e.name === 'AbortError') toast('キャンセルしました');
    else toast('処理に失敗しました: ' + (e && e.message ? e.message : e), 4200);
  }
  P.busy = false;
  setProgress(false, 0, '');
  updateUI();
}

/* ---------- 抽出・結合 ---------- */

// 表示順(ファイル順)で選択ページを集める
function selectedInOrder() {
  const out = [];
  for (const f of P.files) {
    for (let i = 0; i < f.pageCount; i++) {
      if (P.sel.has(`${f.id}:${i}`)) out.push({ f, i });
    }
  }
  return out;
}

async function extract() {
  await withBusy(async () => {
    const picks = selectedInOrder();
    setProgress(true, 0.1, 'ページを抽出中…');
    const { PDFDocument } = window.PDFLib;
    const outDoc = await PDFDocument.create();
    // ファイルごとにまとめてcopyPages
    for (const f of P.files) {
      const idxs = picks.filter((p) => p.f === f).map((p) => p.i);
      if (!idxs.length) continue;
      if (P.abort) throw abortErr();
      const src = await PDFDocument.load(f.bytes);
      const pages = await outDoc.copyPages(src, idxs);
      pages.forEach((pg) => outDoc.addPage(pg));
      await tick();
    }
    setProgress(true, 0.8, '書き出し中…');
    const bytes = await outDoc.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    setProgress(false, 0, '');
    const name = (P.files.length === 1 ? baseName(P.files[0].name) : 'extract') + `_${picks.length}p.pdf`;
    const r = await saveBlob(blob, name);
    if (r !== 'cancelled') toast(`${picks.length}ページを抽出しました (${fmtMB(blob.size)})`);
  });
}

async function merge() {
  await withBusy(async () => {
    const { PDFDocument } = window.PDFLib;
    const outDoc = await PDFDocument.create();
    for (let k = 0; k < P.files.length; k++) {
      if (P.abort) throw abortErr();
      const f = P.files[k];
      setProgress(true, (k + 0.5) / (P.files.length + 1), `${f.name} を結合中…`);
      const src = await PDFDocument.load(f.bytes);
      const pages = await outDoc.copyPages(src, src.getPageIndices());
      pages.forEach((pg) => outDoc.addPage(pg));
      await tick();
    }
    setProgress(true, 0.9, '書き出し中…');
    const bytes = await outDoc.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    setProgress(false, 0, '');
    const name = P.files.length === 1 ? baseName(P.files[0].name) + '_copy.pdf' : 'merged.pdf';
    const r = await saveBlob(blob, name);
    if (r !== 'cancelled') toast(`結合しました (${fmtMB(blob.size)})`);
  });
}

/* ---------- 圧縮 ---------- */

async function compress() {
  await withBusy(async () => {
    const { PDFDocument } = window.PDFLib;
    const outs = [];
    for (let k = 0; k < P.files.length; k++) {
      const f = P.files[k];
      if (P.abort) throw abortErr();
      if (P.cmode === 'light') {
        setProgress(true, (k + 0.5) / P.files.length, `${f.name} を軽量化中…`);
        const src = await PDFDocument.load(f.bytes);
        const bytes = await src.save({ useObjectStreams: true });
        outs.push({ name: baseName(f.name) + '_min.pdf', blob: new Blob([bytes], { type: 'application/pdf' }), from: f.bytes.length });
        await tick();
      } else {
        // 画像化圧縮: 各ページをJPEG化して同サイズのページに貼り直す(文字は選択不可になる)
        const outDoc = await PDFDocument.create();
        const srcLib = await PDFDocument.load(f.bytes);
        const dpiScale = +P.dpi / 72;
        for (let i = 0; i < f.pageCount; i++) {
          if (P.abort) throw abortErr();
          const page = await f.doc.getPage(i + 1);
          const vp1 = page.getViewport({ scale: 1 });
          const target = Math.max(vp1.width, vp1.height) * dpiScale;
          const cv = await renderPageToCanvas(page, target);
          const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', CQ[P.cq]));
          const jpg = await outDoc.embedJpg(await blob.arrayBuffer());
          const srcPage = srcLib.getPage(i);
          const pw = srcPage.getWidth(), ph = srcPage.getHeight();
          const np = outDoc.addPage([pw, ph]);
          np.drawImage(jpg, { x: 0, y: 0, width: pw, height: ph });
          setProgress(true, (k + (i + 1) / f.pageCount) / P.files.length, `${f.name}: ${i + 1}/${f.pageCount}ページを画像化中…`);
          await tick();
        }
        const bytes = await outDoc.save();
        outs.push({ name: baseName(f.name) + '_img.pdf', blob: new Blob([bytes], { type: 'application/pdf' }), from: f.bytes.length });
      }
    }
    setProgress(false, 0, '');
    for (const o of outs) {
      const r = await saveBlob(o.blob, o.name);
      if (r === 'cancelled') return;
      toast(`${o.name}: ${fmtMB(o.from)} → ${fmtMB(o.blob.size)}`, 3600);
      await new Promise((res) => setTimeout(res, 400));
    }
  });
}

/* ---------- 配線 ---------- */

segGroup($('#pd-cmode'), 'cmode', (v) => { P.cmode = v; updateUI(); });
segGroup($('#pd-dpi'), 'dpi', (v) => { P.dpi = v; });
segGroup($('#pd-cq'), 'cq', (v) => { P.cq = v; });
$('#pd-extract').addEventListener('click', extract);
$('#pd-merge').addEventListener('click', merge);
$('#pd-compress').addEventListener('click', compress);
$('#pd-cancel').addEventListener('click', () => { P.abort = true; });
$('#pd-selnone').addEventListener('click', () => {
  P.sel.clear();
  filesEl.querySelectorAll('.page-thumb.on').forEach((t) => t.classList.remove('on'));
  updateUI();
});
$('#pd-selall').addEventListener('click', () => {
  for (const f of P.files) for (let i = 0; i < f.pageCount; i++) P.sel.add(`${f.id}:${i}`);
  filesEl.querySelectorAll('.page-thumb').forEach((t) => t.classList.add('on'));
  updateUI();
});
$('#pd-clear').addEventListener('click', () => {
  if (P.busy) return;
  if (P.files.length && !confirm('読み込んだPDFをすべてクリアしますか?')) return;
  [...P.files].forEach((f) => removeFile(f.id));
});
const pdInput = $('#pd-input');
$('#pd-addbtn').addEventListener('click', () => pdInput.click());
pdInput.addEventListener('change', () => {
  if (pdInput.files.length) addFiles([...pdInput.files]);
  pdInput.value = '';
});
const pdDropzone = $('#pd-dropzone');
['dragover', 'dragenter'].forEach((ev) =>
  pdDropzone.addEventListener(ev, (e) => { e.preventDefault(); pdDropzone.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) =>
  pdDropzone.addEventListener(ev, (e) => { e.preventDefault(); pdDropzone.classList.remove('over'); }));
pdDropzone.addEventListener('drop', (e) => {
  if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
});

updateUI();

export const pdfApi = {
  addFiles,
  state: () => ({
    files: P.files.map((f) => ({ name: f.name, pages: f.pageCount })),
    sel: P.sel.size,
    cmode: P.cmode,
  }),
  canLeave() {
    return P.files.length === 0 || confirm('読み込んだPDFを破棄してホームに戻りますか?');
  },
};
