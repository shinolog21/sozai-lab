// 2本指ピンチズーム/パン + 単一ポインタ描画の共通基盤(モザイク・注釈で共用)
// wrap上の全ポインタをここで一元管理し、2本指(touch)はズーム/パン、
// それ以外の1本(マウス/Pencil/1本目の指)を tool コールバックへ委譲する。
//
// tool = {
//   start(e),                 // 描画/選択の開始(必要なら自分でポインタidを覚える)
//   move(e), end(e), cancel(e),
//   activePointer(): {id, isTouch} | null,  // 進行中の描画ポインタ
//   cancelActive(),           // 描きかけの破棄(2本目の指が来たとき)
// }

export function createPinchView({ wrap, stage, btnIn, btnOut, btnLabel, maxScale = 8, ignoreSelector = '.zoom-ctrl', enabled = () => true, tool }) {
  const view = { s: 1, tx: 0, ty: 0 };
  const pointers = new Map(); // pointerId -> {x, y, type}
  const spent = new Set();    // ジェスチャ後に残った指(描画に使わない)
  let gesture = null;

  function applyView() {
    stage.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`;
    if (btnLabel) btnLabel.textContent = Math.round(view.s * 100) + '%';
    if (btnOut) btnOut.disabled = view.s <= 1;
    if (btnIn) btnIn.disabled = view.s >= maxScale;
  }
  function clampView() {
    const w = wrap.clientWidth, h = wrap.clientHeight; // = 等倍時のステージサイズ
    view.s = Math.min(maxScale, Math.max(1, view.s));
    view.tx = Math.min(0, Math.max(w - w * view.s, view.tx));
    view.ty = Math.min(0, Math.max(h - h * view.s, view.ty));
  }
  function reset() {
    view.s = 1; view.tx = 0; view.ty = 0;
    applyView();
  }
  // (cx,cy)=wrap内ローカル座標を不動点にして倍率をfactor倍する
  function zoomAt(factor, cx, cy) {
    const px = (cx - view.tx) / view.s;
    const py = (cy - view.ty) / view.s;
    view.s = Math.min(maxScale, Math.max(1, view.s * factor));
    view.tx = cx - px * view.s;
    view.ty = cy - py * view.s;
    clampView();
    applyView();
  }

  if (btnIn) btnIn.addEventListener('click', () => zoomAt(1.5, wrap.clientWidth / 2, wrap.clientHeight / 2));
  if (btnOut) btnOut.addEventListener('click', () => zoomAt(1 / 1.5, wrap.clientWidth / 2, wrap.clientHeight / 2));
  if (btnLabel) btnLabel.addEventListener('click', reset);
  window.addEventListener('resize', () => { clampView(); applyView(); });

  // Ctrl(⌘)+ホイール=ズーム(トラックパッドのピンチ含む)、ズーム中の素のホイール=パン
  wrap.addEventListener('wheel', (e) => {
    if (!enabled()) return;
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
    const px = (gesture.m0.x - gesture.tx0) / gesture.s0;
    const py = (gesture.m0.y - gesture.ty0) / gesture.s0;
    view.s = Math.min(maxScale, Math.max(1, gesture.s0 * d / gesture.d0));
    view.tx = m.x - px * view.s;
    view.ty = m.y - py * view.s;
    clampView();
    applyView();
  }
  function endGesturePointer() {
    if (activeTouches().length >= 2) {
      startGesture(); // 3本→2本など: 基準を取り直す
    } else {
      gesture = null;
      activeTouches().forEach(([id]) => spent.add(id)); // 残った指では描画を始めない
    }
  }

  wrap.addEventListener('pointerdown', (e) => {
    if (!enabled()) return;
    if (ignoreSelector && e.target.closest(ignoreSelector)) return;
    e.preventDefault();
    try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* 合成イベント等 */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    if (e.pointerType === 'touch' && activeTouches().length === 2) {
      const act = tool.activePointer();
      if (act && !act.isTouch) return; // Pencil描画中の指はパームとして無視
      tool.cancelActive();
      startGesture();
      return;
    }
    if (gesture || spent.has(e.pointerId) || tool.activePointer()) return;
    tool.start(e);
  });

  wrap.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    }
    if (gesture) {
      if (e.pointerType === 'touch') updateGesture();
      return;
    }
    tool.move(e);
  });

  wrap.addEventListener('pointerup', (e) => {
    const hadGesture = !!gesture;
    const wasSpent = spent.has(e.pointerId);
    pointers.delete(e.pointerId);
    spent.delete(e.pointerId);
    if (hadGesture) { endGesturePointer(); return; }
    if (wasSpent) return;
    tool.end(e);
  });

  wrap.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    spent.delete(e.pointerId);
    if (gesture) { endGesturePointer(); return; }
    tool.cancel(e);
  });

  applyView();
  return { reset, zoomAt, state: () => ({ ...view }) };
}
