// 動画→GIFツール
import { buildPalette, makeMapper, GifStream } from './gifenc.js';
import { $, tick, fmtMB, fmtTime, toast, saveBlob, wireDrop, segGroup, goHome, baseName } from './ui.js';

const S = {
  file: null, url: null,
  dur: 0, start: 0, end: 0,
  widthMode: '480', fps: 10,
  busy: false, abort: false,
  blob: null, blobUrl: null,
  previewing: false,
};

const video = $('#gif-video');
const track = $('#gif-track');
const selEl = $('#gif-sel');
const hStart = $('#gif-h-start');
const hEnd = $('#gif-h-end');
const previewBtn = $('#gif-preview-btn');

function show(section) {
  for (const id of ['gif-empty', 'gif-edit', 'gif-busy', 'gif-result'])
    $('#' + id).hidden = id !== section;
}

/* ---------- 読み込み ---------- */

function mediaErrMsg() {
  const c = video.error && video.error.code;
  if (c === 3 || c === 4) return 'この動画はこのブラウザで再生できません(HEVCの可能性)。iPadのSafariで試すか、iPhoneの「互換性優先」設定をご確認ください';
  return '動画の読み込みに失敗しました (code=' + c + ')';
}

function waitMeta(timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; cleanup(); resolve(r); } };
    const onOk = () => finish({ ok: true });
    const onErr = () => finish({ ok: false, err: mediaErrMsg() });
    const t = setTimeout(() => finish({ ok: false, err: '読み込みがタイムアウトしました' }), timeoutMs);
    const cleanup = () => {
      clearTimeout(t);
      video.removeEventListener('loadedmetadata', onOk);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadedmetadata', onOk, { once: true });
    video.addEventListener('error', onErr, { once: true });
  });
}

// MediaRecorder産WebM等はdurationがInfinityになるため、末尾へシークして確定させる
async function fixInfiniteDuration() {
  if (isFinite(video.duration)) return;
  video.currentTime = 1e7;
  const t0 = performance.now();
  while (!isFinite(video.duration) && performance.now() - t0 < 4000) await tick();
  video.currentTime = 0;
}

async function loadFile(file) {
  resetOutput();
  S.file = file;
  if (S.url) URL.revokeObjectURL(S.url);
  S.url = URL.createObjectURL(file);
  video.src = S.url;
  show('gif-edit');
  const meta = await waitMeta(12000);
  if (!meta.ok) {
    toast(meta.err, 4200);
    show('gif-empty');
    return;
  }
  await fixInfiniteDuration();
  S.dur = isFinite(video.duration) ? video.duration : 10;
  S.start = 0;
  S.end = Math.min(S.dur, 10);
  const portrait = video.videoHeight > video.videoWidth;
  S.widthMode = portrait ? '320' : '480';
  widthChips.set(S.widthMode);
  $('#gif-width-custom').hidden = true;
  updateRangeUI();
}

/* ---------- 範囲スライダー ---------- */

function updateRangeUI() {
  const p = (t) => (S.dur > 0 ? (t / S.dur) * 100 : 0);
  selEl.style.left = p(S.start) + '%';
  selEl.style.width = Math.max(0, p(S.end) - p(S.start)) + '%';
  hStart.style.left = p(S.start) + '%';
  hEnd.style.left = p(S.end) + '%';
  $('#gif-time-label').textContent = fmtTime(S.start) + ' – ' + fmtTime(S.end);
  const span = S.end - S.start;
  $('#gif-span-label').textContent = span.toFixed(1) + '秒';
  $('#gif-warn').hidden = span <= 10;
  updateEstimate();
}

function wireHandle(handle, isStart) {
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stopPreview();
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* 合成イベント等 */ }
    const rect = track.getBoundingClientRect();
    const minSpan = Math.min(0.2, S.dur);
    const move = (ev) => {
      let t = ((ev.clientX - rect.left) / rect.width) * S.dur;
      t = Math.max(0, Math.min(S.dur, t));
      if (isStart) {
        S.start = Math.max(0, Math.max(S.end - 30, Math.min(t, S.end - minSpan)));
        video.currentTime = S.start;
      } else {
        S.end = Math.min(S.dur, Math.min(S.start + 30, Math.max(t, S.start + minSpan)));
        video.currentTime = S.end;
      }
      updateRangeUI();
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
}
wireHandle(hStart, true);
wireHandle(hEnd, false);

/* ---------- プレビューループ ---------- */

function stopPreview() {
  if (!S.previewing) return;
  S.previewing = false;
  video.pause();
  previewBtn.textContent = '▶ 選択範囲を再生';
}
previewBtn.addEventListener('click', () => {
  if (S.previewing) { stopPreview(); return; }
  S.previewing = true;
  previewBtn.textContent = '⏸ 停止';
  video.currentTime = S.start;
  video.play().catch(() => { S.previewing = false; previewBtn.textContent = '▶ 選択範囲を再生'; });
});
video.addEventListener('timeupdate', () => {
  if (S.previewing && video.currentTime >= S.end - 0.03) video.currentTime = S.start;
});

/* ---------- 設定 ---------- */

const widthChips = segGroup($('#gif-width-chips'), 'w', (v) => {
  S.widthMode = v;
  $('#gif-width-custom').hidden = v !== 'custom';
  updateEstimate();
});
segGroup($('#gif-fps-chips'), 'fps', (v) => { S.fps = +v; updateEstimate(); });
$('#gif-width-custom').addEventListener('input', updateEstimate);

function effWidth() {
  if (S.widthMode === 'custom') {
    const v = parseInt($('#gif-width-custom').value, 10);
    return Math.max(100, Math.min(1280, isNaN(v) ? 480 : v));
  }
  return +S.widthMode;
}

// フェーズ0実測(480px/10fpsで約0.2〜0.6MB/秒)ベースの目安
function updateEstimate() {
  const span = S.end - S.start;
  const k = (span * S.fps / 10) * Math.pow(effWidth() / 480, 2);
  const lo = k * 0.2, hi = k * 0.6;
  $('#gif-estimate').textContent = span > 0 ? `目安 約${lo.toFixed(1)}〜${hi.toFixed(1)}MB` : '';
}

/* ---------- フレーム取得 ---------- */

function seekTo(t) {
  return new Promise((resolve, reject) => {
    const target = Math.max(0, Math.min(t, S.dur - 0.05));
    if (Math.abs(video.currentTime - target) < 0.01 && video.readyState >= 2) {
      tick().then(resolve); // rAFは非表示タブで発火しないため使わない
      return;
    }
    let done = false;
    const to = setTimeout(() => { if (!done) { done = true; cleanup(); reject(new Error('シークがタイムアウトしました')); } }, 8000);
    const onSeeked = () => {
      if ('requestVideoFrameCallback' in video) {
        let fired = false;
        const fb = setTimeout(() => { if (!fired) { fired = true; finish(); } }, 250);
        video.requestVideoFrameCallback(() => { if (!fired) { fired = true; clearTimeout(fb); finish(); } });
      } else {
        setTimeout(finish, 60);
      }
    };
    const finish = () => { if (!done) { done = true; cleanup(); resolve(); } };
    const cleanup = () => { clearTimeout(to); video.removeEventListener('seeked', onSeeked); };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.currentTime = target;
  });
}

const abortErr = () => { const e = new Error('中断'); e.name = 'AbortError'; return e; };

/* ---------- 生成 ---------- */

async function run() {
  S.busy = true;
  S.abort = false;
  stopPreview();
  show('gif-busy');
  const setP = (r, t) => {
    $('#gif-bar').style.width = Math.round(r * 100) + '%';
    $('#gif-busy-text').textContent = t;
  };
  try {
    const w0 = video.videoWidth, h0 = video.videoHeight;
    const w = Math.min(effWidth(), w0);
    const h = Math.max(2, Math.round(h0 * w / w0));
    const span = S.end - S.start;
    const n = Math.min(450, Math.max(2, Math.round(span * S.fps)));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const total = w * h;

    // 1) パレット: 範囲の先頭・中間・末尾からサンプリング
    setP(0.02, 'パレットを作成中…');
    const samples = [];
    for (const t of [S.start, S.start + span / 2, Math.max(S.start, S.end - 0.15)]) {
      if (S.abort) throw abortErr();
      await seekTo(t);
      ctx.drawImage(video, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      const stride = Math.max(1, Math.ceil(total / 8000));
      for (let i = 0; i < total; i += stride) samples.push([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
      await tick();
    }
    const palette = buildPalette(samples, 256);
    const mapper = makeMapper(palette);
    const stream = new GifStream(w, h, palette, Math.round(100 / S.fps));
    const idx = new Uint8Array(total);

    // 2) フレームを1枚ずつ 取得→量子化→圧縮 (メモリに生フレームを溜めない)
    for (let i = 0; i < n; i++) {
      if (S.abort) throw abortErr();
      await seekTo(S.start + i / S.fps);
      ctx.drawImage(video, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      for (let p = 0; p < total; p++) idx[p] = mapper(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
      stream.addFrame(idx);
      setP(0.05 + 0.95 * (i + 1) / n, `フレーム ${i + 1}/${n} を処理中…`);
      await tick();
    }

    const bytes = stream.finish();
    S.blob = new Blob([bytes], { type: 'image/gif' });
    if (S.blobUrl) URL.revokeObjectURL(S.blobUrl);
    S.blobUrl = URL.createObjectURL(S.blob);
    $('#gif-out').src = S.blobUrl;
    $('#gif-size').textContent = fmtMB(S.blob.size);
    const over = S.blob.size > 3 * 1048576;
    const chipEl = $('#gif-size-chip');
    chipEl.textContent = over ? 'サイズ大きめ' : '目安サイズ内';
    chipEl.className = 'chip ' + (over ? 'warn' : 'ok');
    $('#gif-size-hint').hidden = !over;
    show('gif-result');
  } catch (e) {
    if (e && e.name === 'AbortError') {
      toast('キャンセルしました');
    } else {
      toast('生成に失敗しました: ' + (e && e.message ? e.message : e), 4200);
    }
    show('gif-edit');
  }
  S.busy = false;
}

/* ---------- リセット・保存 ---------- */

function resetOutput() {
  S.blob = null;
  if (S.blobUrl) { URL.revokeObjectURL(S.blobUrl); S.blobUrl = null; }
  $('#gif-out').removeAttribute('src');
}

function resetAll() {
  stopPreview();
  resetOutput();
  S.file = null;
  if (S.url) { URL.revokeObjectURL(S.url); S.url = null; }
  video.removeAttribute('src');
  video.load();
  show('gif-empty');
}

/* ---------- 配線 ---------- */

wireDrop($('#gif-drop'), $('#gif-input'), loadFile);
$('#gif-run').addEventListener('click', run);
$('#gif-cancel').addEventListener('click', () => { S.abort = true; });
$('#gif-change-video').addEventListener('click', resetAll);
$('#gif-new').addEventListener('click', resetAll);
$('#gif-redo').addEventListener('click', () => { resetOutput(); show('gif-edit'); });
$('#gif-save').addEventListener('click', async () => {
  if (!S.blob) return;
  const r = await saveBlob(S.blob, baseName(S.file ? S.file.name : 'animation') + '.gif');
  if (r === 'cancelled') return;
  toast('保存しました');
  setTimeout(() => { resetAll(); goHome(); }, 600);
});

export const gifApi = {
  loadFile,
  canLeave() {
    if (S.busy && !confirm('GIFの生成を中止してホームに戻りますか?')) return false;
    if (S.busy) S.abort = true;
    return true;
  },
  onLeave() { stopPreview(); },
};
