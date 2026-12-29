/* Sequeno — horizon check before export (기울기 점검).
 *
 * Handheld phone footage is often rolled a few degrees. For each cut, three frames (start / middle / end)
 * are measured from their near-vertical lines (walls, door and window frames, screens, stands):
 * strong edges whose gradient is near-horizontal are projected onto x' = x + y·tan(a) for a in ±8°,
 * and the angle where those lines collapse into the sharpest spikes wins.
 *
 *   SQ.tiltOfFrame(gray, w, h) → {deg, conf} | null   deg = clockwise lean of the verticals on screen
 *   SQ.levelCheck(onProgress)  → report rows, one per cut (does not change the edit)
 *   SQ.applyLevel(rows)        → c.rot (steady roll) or c.rotKeys (roll changes during the cut)
 *
 * The fix is a rotation of +deg counter-clockwise (FCP convention) with a constant cover zoom.
 * Checked against hand measurements on real footage (interview window frame: 3.0° measured, −3.02° found).
 */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const LIMIT = 8, MIN_FIX = 0.6, MIN_CONF = 1.15, STEADY_SPREAD = 1.0, MAX_SPREAD = 6;

  SQ.tiltOfFrame = function (g, w, h) {
    const xs = [], ys = [], ms = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - 1] + g[i + w - 1]);
      const gy = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - w] + g[i - w + 1]);
      if (Math.abs(gy) > Math.abs(gx) * 0.16) continue;      // gradient within ~9° of horizontal → near-vertical line
      const m = Math.hypot(gx, gy); if (m < 60) continue;
      xs.push(x); ys.push(y); ms.push(m);
    }
    if (xs.length < 300) return null;
    const n = w + 2 * h, hist = new Float64Array(n);
    const score = (a) => {
      const k = Math.tan(a * Math.PI / 180); hist.fill(0);
      for (let j = 0; j < xs.length; j++) { const p = Math.round(xs[j] + ys[j] * k) + h; if (p >= 0 && p < n) hist[p] += ms[j]; }
      let s = 0; for (let p = 0; p < n; p++) s += hist[p] * hist[p]; return s;
    };
    let best = { a: 0, s: -1 }; const all = [];
    for (let a = -LIMIT; a <= LIMIT + 1e-9; a += 0.1) { const s = score(a); all.push(s); if (s > best.s) best = { a, s }; }
    let fine = best;
    for (let a = best.a - 0.1; a <= best.a + 0.1 + 1e-9; a += 0.02) { const s = score(a); if (s > fine.s) fine = { a, s }; }
    const med = all.slice().sort((p, q) => p - q)[all.length >> 1];
    return { deg: Math.round(fine.a * 100) / 100, conf: fine.s / Math.max(1, med) };
  };

  // grey frame of media m at source time t, long side 720 px (decoder per media, reused)
  const grabbers = new Map();
  function grab(m, t) {
    let gb = grabbers.get(m.id);
    if (!gb) {
      const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = m.url;
      const c = document.createElement('canvas');
      gb = { v, c, ready: new Promise(r => { v.addEventListener('loadeddata', r, { once: true }); v.addEventListener('error', r, { once: true }); }) };
      grabbers.set(m.id, gb);
    }
    return gb.ready.then(() => new Promise((res) => {
      const { v, c } = gb; if (!v.videoWidth) return res(null);
      const k = 720 / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
      v.addEventListener('seeked', () => {
        c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0, w, h);
        const px = x.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
        res({ gray, w, h });
      }, { once: true });
      v.currentTime = Math.max(0, Math.min(v.duration - 0.05, t));
    }));
  }

  // Decide what to do with three samples of one cut.
  SQ.levelDecision = function (samples) {
    const ok = samples.filter(Boolean);
    if (!ok.length) return { action: 'unknown', why: 'No vertical lines to measure' };
    const conf = Math.max(...ok.map(s => s.conf)), degs = ok.map(s => s.deg);
    if (ok.some(s => Math.abs(s.deg) >= LIMIT - 0.1)) return { action: 'review', why: 'Tilt looks intentional, check by eye', conf, degs };
    if (conf < MIN_CONF) return { action: 'unknown', why: 'Vertical lines too faint to measure', conf, degs };
    const spread = Math.max(...degs) - Math.min(...degs);
    if (spread > MAX_SPREAD) return { action: 'review', why: `Wobbles ${spread.toFixed(1)}° within the shot`, conf, degs };
    const w = ok.reduce((a, s) => a + s.conf, 0), mean = ok.reduce((a, s) => a + s.deg * s.conf, 0) / w;
    if (spread <= STEADY_SPREAD || ok.length < 3) {
      if (Math.abs(mean) < MIN_FIX) return { action: 'level', why: 'Level', conf, degs, rot: 0 };
      return { action: 'fix', why: `Tilted ${Math.abs(mean).toFixed(1)}° ${mean > 0 ? 'clockwise' : 'counterclockwise'}`, conf, degs, rot: Math.round(mean * 10) / 10 };
    }
    // ends agree, middle is the odd one out → a misread frame, not a roll: use the median
    const [a, b, c] = degs;
    if (Math.abs(a - c) <= STEADY_SPREAD && Math.abs(b - (a + c) / 2) > STEADY_SPREAD) {
      const med = [a, b, c].sort((p, q) => p - q)[1];
      if (Math.abs(med) < MIN_FIX) return { action: 'level', why: 'Level', conf, degs, rot: 0 };
      return { action: 'fix', why: `Tilted ${Math.abs(med).toFixed(1)}° ${med > 0 ? 'clockwise' : 'counterclockwise'}`, conf, degs, rot: Math.round(med * 10) / 10 };
    }
    if (Math.max(...degs.map(Math.abs)) < MIN_FIX) return { action: 'level', why: 'Level', conf, degs, rot: 0 };
    return { action: 'fix', why: `Tilt changes during the shot: ${degs.map(d => d.toFixed(1)).join(' → ')}°`, conf, degs, rotKeys: degs.map(d => Math.round(d * 10) / 10) };
  };

  SQ.levelCheck = async function (onProgress) {
    const L = SQ.layout(), rows = [];
    let k = 0;
    for (const it of L.cuts) {
      k++;
      if (!it.m || it.m.synthetic || !it.m.url) { rows.push({ it, d: { action: 'unknown', why: 'No source file' } }); continue; }
      const ts = [it.srcIn + Math.min(0.15, it.srcLen * 0.1), (it.srcIn + it.srcOut) / 2, it.srcOut - Math.min(0.15, it.srcLen * 0.1)];
      const samples = [];
      for (const t of ts) { const f = await grab(it.m, t); samples.push(f ? SQ.tiltOfFrame(f.gray, f.w, f.h) : null); }
      rows.push({ it, d: SQ.levelDecision(samples) });
      onProgress && onProgress(k, L.cuts.length);
    }
    return rows;
  };

  SQ.applyLevel = function (rows) {
    let n = 0;
    SQ.mutate('level horizon', () => {
      for (const { it, d } of rows) {
        if (d.action !== 'fix' && d.action !== 'level') continue;
        delete it.c.rot; delete it.c.rotKeys;
        if (d.rotKeys) it.c.rotKeys = d.rotKeys; else if (d.rot) it.c.rot = d.rot;
        it.c.levelChecked = true; if (d.action === 'fix') n++;
      }
    });
    return n;
  };
})(window.SQ);
