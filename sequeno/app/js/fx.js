/* Sequeno — adjustment layers ("Custom" move), viewer overlays (FCP style), shortcuts table.
 *
 * Adjustment layer = a range on its own lane. Its Custom effect mirrors the parameters editors use in
 * FCP's "Quick & Easy Ken Burns → Custom": Ease, Start/End Scale, X/Y Start/End Position,
 * Start/End Rotation, Start.Delay, End.Early. Everything under the layer gets the same move.
 * Exported to FCPXML as keyframed built-in Transform on the covered folders (no plugin needed).
 */
(function (SQ) {
  'use strict';
  const S = SQ.S;

  SQ.FX_DEFAULT = { ease: 50, s0: 100, s1: 110, x0: 0, y0: 0, x1: 0, y1: 0, r0: 0, r1: 0, delay: 0, early: 0 };
  SQ.FX_PRESETS = {
    push_in:  { label: 'Push in', fx: { s0: 100, s1: 110, x0: 0, x1: 0, y0: 0, y1: 0, r0: 0, r1: 0 } },
    push_out: { label: 'Pull out', fx: { s0: 112, s1: 100, x0: 0, x1: 0, y0: 0, y1: 0, r0: 0, r1: 0 } },
    pan_lr:   { label: 'Pan right', fx: { s0: 115, s1: 115, x0: -60, x1: 60, y0: 0, y1: 0, r0: 0, r1: 0 } },
    tilt_up:  { label: 'Tilt up', fx: { s0: 115, s1: 115, x0: 0, x1: 0, y0: 60, y1: -60, r0: 0, r1: 0 } },
    zoom_rot: { label: 'Zoom and turn', fx: { s0: 100, s1: 115, x0: 0, x1: 0, y0: 0, y1: 0, r0: 0, r1: 3 } },
  };
  // FX params in project pixels (1080-wide base for 9:16/4:5/1:1, 1920 for 16:9), degrees, %, seconds.

  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const inOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  SQ.fxProgress = function (fx, local, dur) {
    const a = Math.max(0, fx.delay || 0), b = Math.max(a + 1e-3, dur - Math.max(0, fx.early || 0));
    const p = clamp01((local - a) / (b - a)), k = clamp01((fx.ease ?? 50) / 100);
    return p + (inOut(p) - p) * k;                      // Ease 0 = linear, 100 = full ease-in-out
  };
  SQ.fxAt = function (layer, t, start, end) {
    const fx = { ...SQ.FX_DEFAULT, ...(layer.fx || {}) }, e = SQ.fxProgress(fx, t - start, end - start);
    const lerp = (a, b) => a + (b - a) * e;
    return { scale: lerp(fx.s0, fx.s1) / 100, x: lerp(fx.x0, fx.x1), y: lerp(fx.y0, fx.y1), rot: lerp(fx.r0, fx.r1) };
  };
  // Combined move of every enabled layer covering time t (scales multiply, offsets add).
  SQ.activeFx = function (L, t) {
    let r = { scale: 1, x: 0, y: 0, rot: 0, any: false };
    for (const ll of L.layers || []) {
      if (!ll.l.enabled || t < ll.start || t >= ll.end) continue;
      const f = SQ.fxAt(ll.l, t, ll.start, ll.end);
      r = { scale: r.scale * f.scale, x: r.x + f.x, y: r.y + f.y, rot: r.rot + f.rot, any: true };
    }
    return r;
  };
  SQ.projectSize = () => ({ '16:9': [1920, 1080], '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080] }[S.project.ratio]);

  /* ---------- viewer overlays, FCP style (keys 1–4) ---------- */
  // 1 = Title/Action safe zones (Instagram Reels top/bottom/left/right on 9:16), 2 = horizon, 3 = both, 4 = off
  SQ.setOverlay = function (n) {
    const v = S.view;
    if (n === 1) { v.safe = true; v.horizon = false; }
    if (n === 2) { v.safe = false; v.horizon = true; }
    if (n === 3) { v.safe = true; v.horizon = true; }
    if (n === 4) { v.safe = false; v.horizon = false; }
    SQ.render();
    SQ.toast(['', 'Title safe on', 'Centre lines on', 'Both guides on', 'Guides off'][n], 1200);
  };

  const YEL = 'rgba(250, 204, 21, .95)', YEL2 = 'rgba(250, 204, 21, .55)';
  SQ.drawOverlays = function (ctx, W, H) {
    const v = S.view, dpr = window.devicePixelRatio || 1;
    if (v.safe) {
      const key = SQ.safeKey(), z = SQ.SAFE[key] || {};
      // action = platform safe rect (IG Reels 14/35/6 %), title = action inset by 5 % of the short side
      const a = SQ.safeRect(W, H), ins = 0.05 * Math.min(W, H);
      const ax = a.x0 * W, ay = a.y0 * H, aw = (a.x1 - a.x0) * W, ah = (a.y1 - a.y0) * H;
      ctx.save();
      if (z.ui) {   // platform UI area, lightly shaded
        ctx.fillStyle = 'rgba(250, 204, 21, .10)';
        ctx.fillRect(0, 0, W, ay); ctx.fillRect(0, ay + ah, W, H - ay - ah); ctx.fillRect(0, ay, ax, ah); ctx.fillRect(ax + aw, ay, W - ax - aw, ah);
      }
      ctx.lineWidth = Math.max(1, dpr); ctx.strokeStyle = YEL; ctx.strokeRect(ax, ay, aw, ah);
      ctx.strokeStyle = YEL2; ctx.strokeRect(ax + ins, ay + ins, aw - ins * 2, ah - ins * 2);
      ctx.fillStyle = YEL; ctx.font = `500 ${13 * dpr}px "Inter Tight", sans-serif`;
      ctx.fillText(z.ui ? 'Action safe, ' + (z.label || '').split('·')[0].trim() : 'Action safe', ax + 6 * dpr, ay + 15 * dpr);
      ctx.fillStyle = YEL2; ctx.fillText('Title safe', ax + ins + 6 * dpr, ay + ins + 16 * dpr);
      if (z.grid) {
        const g = SQ.gridCrop(W, H);
        if (g) { ctx.setLineDash([3 * dpr, 4 * dpr]); ctx.strokeStyle = 'rgba(6,182,212,.9)'; ctx.strokeRect(g.x0 * W, g.y0 * H, (g.x1 - g.x0) * W, (g.y1 - g.y0) * H); ctx.setLineDash([]); ctx.fillStyle = 'rgba(6,182,212,.95)'; ctx.fillText('Grid 3:4', g.x0 * W + 4 * dpr, g.y1 * H - 6 * dpr); }
      }
      ctx.restore();
    }
    if (v.horizon) {
      ctx.save(); ctx.strokeStyle = YEL; ctx.lineWidth = Math.max(1, dpr);
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
      const tick = Math.min(W, H) * 0.025;
      for (const f of [0.05, 0.2, 0.35, 0.65, 0.8, 0.95]) { const x = W * f, big = f === 0.2 || f === 0.8; ctx.beginPath(); ctx.moveTo(x, H / 2 - tick * (big ? 1.4 : 0.8)); ctx.lineTo(x, H / 2 + tick * (big ? 1.4 : 0.8)); ctx.stroke(); }
      ctx.restore();
    }
  };

  /* ---------- shortcuts (shown with ?) ---------- */
  SQ.SHORTCUTS = [
    ['Play or pause', 'Space'], ['Play', 'L'], ['Pause', 'K'],
    ['Move 1 frame', '← / →'], ['Move 10 frames', '⇧ ← / ⇧ →'], ['Previous or next cut', '↑ / ↓'],
    ['Zoom timeline', '⌘ + / ⌘ −  ·  pinch'], ['Fit timeline', '⇧ Z'],
    ['Scroll timeline', 'two-finger swipe'], ['Skimming', 'S'], ['Snapping', 'N'],
    ['Title safe', '1'], ['Centre lines', '2'], ['Both guides', '3'], ['No guides', '4'],
    ['Group shots', '⌥ G'], ['Show or hide speed', '⌘ R'], ['Split speed at playhead', '⇧ B'], ['Select a range of shots', '⇧ click'],
    ['Original or grade', 'G'], ['Add adjustment layer', '⌥ A'],
    ['Delete selection', 'Delete'], ['Undo or redo', '⌘ Z / ⇧ ⌘ Z'], ['Clear selection', 'Esc'], ['Shortcuts', '?'],
  ];
})(window.SQ);
