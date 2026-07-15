// 変換・圧縮ツール: 画像(JPEG/PNG/WebP)とPDFをまとめてリサイズ・形式変換・圧縮
import { $, toast, saveBlob, segGroup, tick, fmtMB, fileToImage } from './ui.js';
import { loadPdfLibs, openPdf, parseRange, renderPageToCanvas } from './pdfvendor.js';

const V = {
  items: [],       // {file, kind:'image'|'pdf', name, size, status:'ready'|'busy'|'done'|'error', note:'', out:[{name,blob}]}
  edge: 1600,      // 長辺上限(0=そのまま)
  format: 'auto',  // auto|jpeg|png|webp
  quality: 'mid',  // high|mid|low
  busy: false,
  abort: false,
};
const QUALITY = { high: 0.9, mid: 0.8, low: 0.65 };
let webpOK = false;

const listEl = $('#cn-list');

/* ---------- ファイル追加・一覧 ---------- */

function isPdfFile(f) {
  return f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
}

function addFiles(files) {
  for (const f of files) {
    const kind = isPdfFile(f) ? 'pdf' : 'image';
    if (kind === 'image' && !/^image\//.test(f.type) && !/\.(png|jpe?g|webp|gif|heic|heif)$/i.test(f.name)) continue;
    V.items.push({ file: f, kind, name: f.name, size: f.size, status: 'ready', note: '', out: null });
  }
  renderList();
}

function renderList() {
  listEl.innerHTML = '';
  V.items.forEach((it, i) => {
    const row = document.createElement('div');
    row.className = 'cn-row';
    const outSize = it.out ? it.out.reduce((s, o) => s + o.blob.size, 0) : 0;
    const sizeTxt = it.out
      ? `${fmtMB(it.size)} → <b>${fmtMB(outSize)}</b>${it.out.length > 1 ? ` (${it.out.length}枚)` : ''}`
      : fmtMB(it.size);
    row.innerHTML = `
      <span class="cn-kind chip ${it.kind === 'pdf' ? 'warn' : 'ok'}">${it.kind === 'pdf' ? 'PDF' : '画像'}</span>
      <span class="cn-name">${it.name}${it.note ? ` <small>${it.note}</small>` : ''}</span>
      <span class="cn-size num">${sizeTxt}</span>
      ${it.status === 'done' ? `<button class="btn-mini cn-save" data-i="${i}" type="button">保存</button>` : ''}
      ${it.status === 'error' ? '<span class="chip bad">失敗</span>' : ''}
      <button class="iconbtn cn-del" data-i="${i}" type="button" aria-label="削除">✕</button>`;
    listEl.appendChild(row);
  });
  $('#cn-empty-note').hidden = V.items.length > 0;
  $('#cn-run').disabled = V.busy || !V.items.length;
  const doneOuts = V.items.filter((it) => it.status === 'done');
  $('#cn-saveall').hidden = !doneOuts.length;
}

listEl.addEventListener('click', async (e) => {
  const del = e.target.closest('.cn-del');
  if (del) {
    V.items.splice(+del.dataset.i, 1);
    renderList();
    return;
  }
  const save = e.target.closest('.cn-save');
  if (save) {
    const it = V.items[+save.dataset.i];
    if (!it || !it.out) return;
    if (it.out.length === 1) {
      const r = await saveBlob(it.out[0].blob, it.out[0].name);
      if (r !== 'cancelled') toast('保存しました');
    } else {
      await saveMany(it.out);
    }
  }
});

/* ---------- 変換処理 ---------- */

function outType(srcType) {
  if (V.format === 'jpeg') return 'image/jpeg';
  if (V.format === 'png') return 'image/png';
  if (V.format === 'webp') return webpOK ? 'image/webp' : 'image/png';
  // auto
  if (srcType === 'image/png') return 'image/png';
  if (srcType === 'image/webp') return webpOK ? 'image/webp' : 'image/png';
  return 'image/jpeg';
}
const extOf = (type) => (type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.jpg');
const stripExt = (n) => (n.lastIndexOf('.') > 0 ? n.slice(0, n.lastIndexOf('.')) : n);

function toBlobAsync(cv, type, q) {
  return new Promise((res) => cv.toBlob(res, type, q));
}

async function convertImage(it) {
  const im = await fileToImage(it.file);
  let w = im.w, h = im.h;
  if (V.edge > 0 && Math.max(w, h) > V.edge) {
    const k = V.edge / Math.max(w, h);
    w = Math.round(w * k);
    h = Math.round(h * k);
  }
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  cv.getContext('2d').drawImage(im.src, 0, 0, w, h);
  im.release();
  const type = outType(it.file.type);
  const blob = await toBlobAsync(cv, type, QUALITY[V.quality]);
  if (!blob) throw new Error('書き出しに失敗しました');
  it.out = [{ name: stripExt(it.name) + '_conv' + extOf(type), blob }];
}

async function convertPdf(it, setP) {
  await loadPdfLibs();
  const bytes = new Uint8Array(await it.file.arrayBuffer());
  const doc = await openPdf(bytes.slice());
  try {
    const range = parseRange($('#cn-range').value, doc.numPages);
    if (!range) throw new Error('ページ範囲の指定が正しくありません(例: 1-3,5)');
    const pages = range.slice(0, 200);
    if (range.length > 200) it.note = '(先頭200ページまで)';
    const type = V.format === 'png' ? 'image/png' : 'image/jpeg'; // PDFは自動=JPEG
    const target = V.edge > 0 ? V.edge : 2000;
    it.out = [];
    for (let k = 0; k < pages.length; k++) {
      if (V.abort) throw Object.assign(new Error('中断'), { name: 'AbortError' });
      const page = await doc.getPage(pages[k] + 1);
      const cv = await renderPageToCanvas(page, target);
      const blob = await toBlobAsync(cv, type, QUALITY[V.quality]);
      if (blob) {
        it.out.push({ name: `${stripExt(it.name)}_p${String(pages[k] + 1).padStart(2, '0')}${extOf(type)}`, blob });
      }
      setP((k + 1) / pages.length, `${it.name}: ${k + 1}/${pages.length}ページ`);
      await tick();
    }
  } finally {
    doc.destroy();
  }
}

async function run() {
  if (V.busy || !V.items.length) return;
  V.busy = true;
  V.abort = false;
  $('#cn-run').disabled = true;
  $('#cn-cancel').hidden = false;
  const prog = $('#cn-prog'), bar = $('#cn-bar'), txt = $('#cn-prog-text');
  prog.style.display = 'block';
  try {
    for (let i = 0; i < V.items.length; i++) {
      if (V.abort) break;
      const it = V.items[i];
      if (it.status === 'done') continue;
      it.status = 'busy';
      const setP = (r, t) => {
        bar.style.width = Math.round(((i + r) / V.items.length) * 100) + '%';
        txt.textContent = t;
      };
      setP(0, it.name + ' を処理中…');
      try {
        if (it.kind === 'pdf') await convertPdf(it, setP);
        else await convertImage(it);
        it.status = 'done';
      } catch (e) {
        if (e && e.name === 'AbortError') { it.status = 'ready'; break; }
        it.status = 'error';
        it.note = e && e.message ? e.message : '';
      }
      renderList();
      await tick();
    }
  } finally {
    V.busy = false;
    prog.style.display = 'none';
    txt.textContent = '';
    $('#cn-cancel').hidden = true;
    renderList();
    if (V.abort) toast('キャンセルしました');
  }
}

/* ---------- 保存 ---------- */

async function saveMany(outs) {
  try {
    const files = outs.map((o) => new File([o.blob], o.name, { type: o.blob.type }));
    if (navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ files });
      toast('保存しました');
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  for (const o of outs) {
    const url = URL.createObjectURL(o.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = o.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    await new Promise((r) => setTimeout(r, 350));
  }
  toast('ダウンロードしました');
}

/* ---------- 配線 ---------- */

segGroup($('#cn-edge'), 'edge', (v) => { V.edge = +v; });
segGroup($('#cn-format'), 'format', (v) => { V.format = v; });
segGroup($('#cn-quality'), 'quality', (v) => { V.quality = v; });
$('#cn-run').addEventListener('click', run);
$('#cn-cancel').addEventListener('click', () => { V.abort = true; });
$('#cn-saveall').addEventListener('click', () => saveMany(V.items.flatMap((it) => it.out || [])));
$('#cn-clear').addEventListener('click', () => {
  if (V.busy) return;
  V.items = [];
  renderList();
});
// 複数ファイル対応のドロップ/選択配線(wireDropは単発ファイル用のため使わない)
const cnDrop = $('#cn-drop');
const cnInput = $('#cn-input');
cnDrop.addEventListener('click', () => cnInput.click());
cnDrop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cnInput.click(); }
});
cnInput.addEventListener('change', () => {
  if (cnInput.files.length) addFiles([...cnInput.files]);
  cnInput.value = '';
});
['dragover', 'dragenter'].forEach((ev) =>
  cnDrop.addEventListener(ev, (e) => { e.preventDefault(); cnDrop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) =>
  cnDrop.addEventListener(ev, (e) => { e.preventDefault(); cnDrop.classList.remove('over'); }));
cnDrop.addEventListener('drop', (e) => {
  if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
});

// WebP書き出し対応の検出(Safariは非対応)
(async () => {
  try {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 2;
    const b = await toBlobAsync(cv, 'image/webp');
    webpOK = !!(b && b.type === 'image/webp');
    if (webpOK) $('#cn-fmt-webp').hidden = false;
  } catch (e) { /* 非対応 */ }
})();

renderList();

export const convertApi = {
  addFiles,
  run,
  state: () => ({
    items: V.items.map((it) => ({
      kind: it.kind, status: it.status, size: it.size,
      out: it.out ? it.out.map((o) => ({ name: o.name, size: o.blob.size, type: o.blob.type })) : null,
    })),
  }),
  canLeave: () => true,
};
