/* Sequeno: demo footage. A launch film for Halvine, a skincare brand that does not exist, cut from real stock footage
 * that is free for commercial use (docs/demo_footage/SOURCES.md, make_clips.py). No client footage, no generated images.
 * `synthetic` keeps every "no source file" rule (export warning, motion scan, level check) the same as for the drawn clips. */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const CLIPS = [
    ['01_drop', 'texture', 3.2], ['02_cream', 'texture', 3.2], ['03_gel', 'texture', 3.2], ['04_swatch', 'texture', 3.2],
    ['05_bottle', 'product', 3.2], ['06_tube', 'product', 2.28], ['07_dropper', 'product', 3.2], ['08_jar', 'product', 3.2],
    ['09_squeeze', 'usage', 2.1], ['10_blend', 'usage', 3.2], ['11_apply', 'usage', 3.2], ['12_skin', 'usage', 3.2],
    ['13_close', 'package', 4.8],
  ];
  SQ.DEMO_COPY = 'Skin, / but softer\nOne drop / is enough\nHalvine / Out in spring';
  const BOARD = `1 | Drop falls on the fingertip | 4 beats | "Skin, / but softer" | 01_drop
2 | Cream, close up | 2 beats | 02_cream
3 | Bubbles in the gel | 2 beats | 03_gel
4 | Dropper over the palm | 4 beats | "One drop / is enough" | 07_dropper
5 | Cream onto a finger | 2 beats | 09_squeeze
6 | Blend into the hand | 2 beats | 10_blend
7 | Strokes of cream | 2 beats | 04_swatch
8 | Hand and shoulder | 2 beats | 11_apply
9 | Bottle between two hands | 8 beats | "Halvine / Out in spring" | 13_close`;
  SQ.loadFilmDemo = function () {
    S.media = CLIPS.map(([n, tag, duration]) => ({ id: SQ.uid('m'), name: n + '.mp4', tag, duration, width: 900, height: 1600, synthetic: true, url: `demo/${n}.mp4?c=3`, thumb: `demo/${n}.jpg?c=3` }));
    S.folders = []; S.texts = []; S.layers = []; S.sel = null; S.board = SQ.readBoard(BOARD);
    S.project.ratio = '9:16'; S.project.name = 'Halvine launch film';
    S.media.forEach(m => film(m.url).then(u => { m.url = u; SQ.draw(); }));
  };
  // Whole clip in memory: skimming needs to jump anywhere, and simple static servers cannot serve byte ranges.
  const blobs = new Map();
  function film(url) {
    if (!blobs.has(url)) blobs.set(url, fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(b => URL.createObjectURL(b)).catch(() => url));
    return blobs.get(url);
  }

  // an opened project keeps names only: find the demo clips again
  SQ.relinkDemo = () => S.media.forEach(m => {
    if (!m.synthetic || m.url || !CLIPS.some(c => c[0] + '.mp4' === m.name)) return;
    m.url = `demo/${m.name}?c=3`; film(m.url).then(u => { m.url = u; SQ.draw(); });
  });
  SQ.film = film;      // the first screen plays the same downloads

  /* The tone of a shot, used by the titles on it. */
  const cache = new Map();
  SQ.pickColor = function (m) {
    if (!m || !m.thumb) return null;
    if (cache.has(m.id)) return cache.get(m.id);
    cache.set(m.id, null);
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 24, 24);
      let r = 0, g = 0, b = 0, w = 0, all = 0; const d = x.getImageData(0, 0, 24, 24).data;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]), k = Math.pow((mx - mn) / 255, 2); all += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
      }
      m.tone = { lum: all / (d.length / 4) / 255, rgb: w > 0.01 ? [r / w / 255, g / w / 255, b / w / 255] : [0.5, 0.5, 0.5] }; SQ.draw();
      if (w < 1.2) { cache.set(m.id, '#0c0c0d'); return; }              // a grey shot lends nothing: stay ink
      r /= w; g /= w; b /= w;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, f = lum > 0.4 ? 0.4 / lum : 1;   // readable on white
      cache.set(m.id, `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`); SQ.updatePlayhead();
    };
    im.src = m.thumb;
    return null;
  };
})(window.SQ);
