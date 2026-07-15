// 素材ラボ — エントリポイント(ハッシュルーター + SW登録)
import { $ } from './ui.js';
import { gifApi } from './gif.js';
import { mosaicApi } from './mosaic.js';
import { collageApi } from './collage.js';
import { annotateApi } from './annotate.js';
import { convertApi } from './convert.js';
import { pdfApi } from './pdftool.js';

const views = {
  home: $('#view-home'),
  gif: $('#view-gif'),
  mosaic: $('#view-mosaic'),
  collage: $('#view-collage'),
  annotate: $('#view-annotate'),
  convert: $('#view-convert'),
  pdf: $('#view-pdf'),
};
const modules = { gif: gifApi, mosaic: mosaicApi, collage: collageApi, annotate: annotateApi, convert: convertApi, pdf: pdfApi };
let current = null;
let revertGuard = false;

function routeName() {
  const h = location.hash;
  if (h.startsWith('#/gif')) return 'gif';
  if (h.startsWith('#/mosaic')) return 'mosaic';
  if (h.startsWith('#/collage')) return 'collage';
  if (h.startsWith('#/annotate')) return 'annotate';
  if (h.startsWith('#/convert')) return 'convert';
  if (h.startsWith('#/pdf')) return 'pdf';
  return 'home';
}

function apply(name) {
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  current = name;
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => {
  if (revertGuard) { revertGuard = false; return; }
  const next = routeName();
  if (next === current) return;
  const mod = modules[current];
  if (mod && mod.canLeave && !mod.canLeave()) {
    revertGuard = true;
    location.hash = '#/' + current;
    return;
  }
  if (mod && mod.onLeave) mod.onLeave();
  apply(next);
});

apply(routeName());

// PWA: 本番(https)のみ登録。ローカル開発時はキャッシュを挟まない
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* 登録失敗は致命的でない */ });
}

// E2Eテスト用フック(ファイル選択ダイアログを介さずにFileを注入する)
window.__sozai = {
  gifLoadFile: (f) => modules.gif.loadFile(f),
  mosaicLoadFile: (f) => modules.mosaic.loadFile(f),
  mosaicViewState: () => modules.mosaic.viewState(),
  collageAddFiles: (fs) => modules.collage.addFiles(fs),
  collageState: () => modules.collage.state(),
  annotateLoadFile: (f) => modules.annotate.loadFile(f),
  annotateState: () => modules.annotate.state(),
  annotateObjAt: (i) => modules.annotate.objAt(i),
  annotateGotoPage: (i) => modules.annotate.gotoPage(i),
  convertAddFiles: (fs) => modules.convert.addFiles(fs),
  convertRun: () => modules.convert.run(),
  convertState: () => modules.convert.state(),
  pdfAddFiles: (fs) => modules.pdf.addFiles(fs),
  pdfState: () => modules.pdf.state(),
  state: () => ({ current }),
};
