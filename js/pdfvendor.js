// PDFライブラリ(pdf.js / pdf-lib)の遅延ローダーと共通ヘルパー
// vendor/ に同梱したファイルを、PDF機能を初めて使う瞬間にだけ読み込む。
// (既存の画像ツールの起動を重くしないため)

let loading = null;

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error('PDFライブラリの読み込みに失敗しました'));
    document.head.appendChild(s);
  });
}

export function loadPdfLibs() {
  if (!loading) {
    loading = (async () => {
      if (!window.pdfjsLib) await loadScript('./vendor/pdfjs/pdf.min.js');
      if (!window.PDFLib) await loadScript('./vendor/pdf-lib/pdf-lib.min.js');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';
    })().catch((e) => {
      loading = null; // 失敗時は再試行できるように
      throw e;
    });
  }
  return loading;
}

// dataは必ずコピー(bytes.slice())を渡すこと。pdf.jsはバッファを取り込むため。
export function openPdf(data) {
  return window.pdfjsLib.getDocument({
    data,
    cMapUrl: './vendor/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './vendor/pdfjs/standard_fonts/',
  }).promise;
}

// "1-3,5" → 0始まりのページ番号配列。空欄=全ページ。不正はnull
export function parseRange(text, max) {
  const t = (text || '').trim();
  if (!t) return [...Array(max).keys()];
  const set = new Set();
  for (const part of t.split(/[,、]/)) {
    const m = part.trim().match(/^(\d+)(?:\s*[-−–〜]\s*(\d+))?$/);
    if (!m) return null;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    for (let i = a; i <= b; i++) if (i >= 1 && i <= max) set.add(i - 1);
  }
  return set.size ? [...set].sort((x, y) => x - y) : null;
}

// ページを指定の長辺サイズでcanvasに描画
export async function renderPageToCanvas(page, targetLong, cap = 4096) {
  const vp1 = page.getViewport({ scale: 1 });
  const long = Math.max(vp1.width, vp1.height);
  const scale = Math.max(0.1, Math.min(cap / long, targetLong / long));
  const vp = page.getViewport({ scale });
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(vp.width));
  cv.height = Math.max(1, Math.round(vp.height));
  // intent:'print' — 通常intentはrequestAnimationFrame駆動のため、
  // バックグラウンドタブで描画が止まる。printはrAFを使わず、ラスタライズ用途にも適切
  await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, intent: 'print' }).promise;
  return cv;
}
