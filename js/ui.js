// 共通UIユーティリティ

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// 非表示タブでもスロットリングされないイベントループ譲り(setTimeout不可)
export const tick = () => new Promise((r) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => r();
  ch.port2.postMessage(0);
});

export const fmtMB = (bytes) => (bytes / 1048576).toFixed(2) + 'MB';

export function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

let toastTimer = null;
export function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// 保存: 共有シートが使えれば共有、なければダウンロード
// 戻り値: 'shared' | 'downloaded' | 'cancelled'
export async function saveBlob(blob, filename) {
  try {
    const f = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try {
        await navigator.share({ files: [f] });
        return 'shared';
      } catch (e) {
        if (e && e.name === 'AbortError') return 'cancelled';
        // 共有自体に失敗した場合はダウンロードへフォールバック
      }
    }
  } catch (e) { /* File非対応など → ダウンロードへ */ }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}

export function goHome() {
  location.hash = '#/';
}

// チップ/セグメントグループの選択制御(data-*属性で値を持つボタン群)
export function segGroup(container, attr, onChange) {
  const btns = $$('button', container);
  const api = {
    get value() {
      const on = btns.find((b) => b.classList.contains('on'));
      return on ? on.dataset[attr] : null;
    },
    set(value) {
      btns.forEach((b) => b.classList.toggle('on', b.dataset[attr] === String(value)));
    },
  };
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn || !container.contains(btn)) return;
    api.set(btn.dataset[attr]);
    if (onChange) onChange(btn.dataset[attr]);
  });
  return api;
}

// ドロップゾーン+ファイル入力の配線
export function wireDrop(dropEl, inputEl, onFile) {
  dropEl.addEventListener('click', () => inputEl.click());
  dropEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputEl.click(); }
  });
  inputEl.addEventListener('change', () => {
    if (inputEl.files[0]) onFile(inputEl.files[0]);
    inputEl.value = '';
  });
  ['dragover', 'dragenter'].forEach((ev) =>
    dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) =>
    dropEl.addEventListener(ev, (e) => { e.preventDefault(); dropEl.classList.remove('over'); }));
  dropEl.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) onFile(f);
  });
}

export function baseName(filename) {
  const i = filename.lastIndexOf('.');
  return i > 0 ? filename.slice(0, i) : filename;
}

// 画像ファイル → 描画可能ソース。img.decode()は非表示タブで完了しないことがあるため、
// 可視性に依存しないcreateImageBitmapを優先し、onloadベースにフォールバックする。
export async function fileToImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    return { src: bmp, w: bmp.width, h: bmp.height, release: () => { try { bmp.close(); } catch (e) { /* noop */ } } };
  } catch (e) { /* HEIC等でビットマップ化に失敗 → <img>で再挑戦 */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('画像の読み込みに失敗しました'));
      img.src = url;
    });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}
