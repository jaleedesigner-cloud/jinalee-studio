/* Sequeno: the shot card. The whole clip is laid out as film; the part in use is the window on it.
 * Drag the window to choose where the shot starts, its right edge to change the length. Every number can be dragged too. */
(function (SQ) {
  'use strict';
  const S = SQ.S, $ = (id) => document.getElementById(id);
  const beats = (v) => (v === 1 ? '1 beat' : v + ' beats');
  function speedAt(f, rel) { let a = 0; for (const s of f.retime) { if (rel < a + s.beats - 1e-6) return s.speed; a += s.beats; } return f.retime[f.retime.length - 1].speed; }

  // nothing selected: the card works on the shot under the playhead
  SQ.focusSel = function (L) { if (S.sel) return S.sel; const it = L.cuts.find(c => S.playhead < c.end - 1e-4) || L.cuts[L.cuts.length - 1]; return it ? { kind: 'cut', id: it.c.id } : null; };
  function params(L) {
    const s = SQ.focusSel(L); if (!s) return null;
    if (s.kind === 'cut') {
      const it = L.cuts.find(c => c.c.id === s.id); if (!it) return null;
      const f = it.f, c = it.c, r = S.project.ratio; let rel = 0; for (let i = 0; i < it.cutIndex; i++) rel += f.cuts[i].beats;
      return { title: `Shot ${it.gi + 1}`, sub: f.name, clip: it.m && it.m.duration ? { m: it.m, len: it.srcLen, per: it.srcLen / c.beats } : null, list: {
        speed: { label: 'Speed', min: 10, max: 400, step: 5, v: speedAt(f, rel), fmt: v => v + '%', mid: 100, set: v => SQ.setCutSpeed(f, it.cutIndex, v) },
        len: { label: 'Length', min: 0.5, max: 8, step: 0.5, v: c.beats, fmt: beats, set: v => { c.beats = v; SQ.normalizeRetime(f); SQ.fitIns(); } },
        start: { label: 'Start', min: 0, max: Math.max(0.05, Math.floor(((it.m ? it.m.duration : 1) - it.srcLen) * 20) / 20), step: 0.05, v: c.in, fmt: v => v.toFixed(2) + ' s', set: v => { c.in = v; c.inLocked = true; } },
        frame: { label: 'Framing', min: -1, max: 1, step: 0.05, v: (c.reframe && c.reframe[r]) || 0, fmt: v => (v > 0 ? '+' : '') + Math.round(v * 100), mid: 0, live: v => { c.reframe = { ...(c.reframe || {}), [r]: v }; SQ.draw(); }, set: v => { c.reframe = { ...(c.reframe || {}), [r]: v }; } },
      } };
    }
    if (s.kind === 'folder' || s.kind === 'retime') {
      const fl = L.folders.find(x => x.f.id === s.id); if (!fl) return null; const f = fl.f, seg = s.kind === 'retime' && f.retime[s.sub] ? s.sub : null;
      return { title: seg == null ? f.name : 'Speed', sub: seg == null ? `Group ${fl.index + 1}` : `${f.name}, part ${seg + 1}`, list: {
        speed: { label: 'Speed', min: 10, max: 400, step: 5, v: f.retime[seg || 0].speed, fmt: v => (seg == null && f.retime.some(s => s.speed !== v) && v === f.retime[0].speed ? 'Mixed' : v + '%'), mid: 100, set: v => { if (seg == null) f.retime = [{ beats: SQ.folderBeats(f), speed: v }]; else f.retime[seg].speed = v; SQ.fitIns(); } },
      } };
    }
    if (s.kind === 'text') {
      const tl = L.texts.find(x => x.t.id === s.id); if (!tl) return null; const t = tl.t;
      return { title: String(t.text).replace(/\s*[\/\n]\s*/g, ' '), sub: `Title ${S.texts.indexOf(t) + 1}`, list: {
        len: { label: 'Length', min: 0.5, max: 16, step: 0.5, v: t.beats, fmt: beats, set: v => { t.beats = v; } },
        y: { label: 'Height', min: 0.05, max: 0.95, step: 0.01, v: t.y ?? 0.5, fmt: v => Math.round(v * 100) + '%', live: v => { t.y = v; SQ.draw(); }, set: v => { t.y = v; } },
      } };
    }
    return null;
  }
  /* ---------- film strip of a clip: a few small frames, read once per clip ---------- */
  const CELLS = 9, strips = new Map(); let queue = Promise.resolve();
  function read(m) {
    return new Promise((res) => {
      const v = document.createElement('video'), c = document.createElement('canvas'), out = []; let i = 0; v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = m.url;
      const stop = setTimeout(() => res(out), 6000), next = () => { v.currentTime = Math.min(m.duration - 0.05, (i + 0.5) / CELLS * m.duration); };
      v.onloadeddata = () => { c.height = 150; c.width = Math.round(150 * Math.min(1, v.videoWidth / v.videoHeight)); next(); };
      v.onseeked = () => {
        const w = v.videoWidth, h = v.videoHeight, k = Math.max(c.width / w, c.height / h);
        try { c.getContext('2d').drawImage(v, (c.width - w * k) / 2, (c.height - h * k) / 2, w * k, h * k); out.push(c.toDataURL('image/jpeg', 0.72)); } catch (e) { clearTimeout(stop); return res(out); }
        if (++i < CELLS) next(); else { clearTimeout(stop); v.removeAttribute('src'); v.load(); res(out); }
      };
      v.onerror = () => { clearTimeout(stop); res(out); };
    });
  }
  function frames(m) {
    const have = strips.get(m.id); if (have) return have;
    strips.set(m.id, []); if (m.url) queue = queue.then(() => read(m)).then(f => { strips.set(m.id, f); document.querySelectorAll(`.film[data-m="${m.id}"] i`).forEach((el, i) => { if (f[i]) el.style.backgroundImage = `url(${f[i]})`; }); });
    return [];
  }

  SQ.renderDial = function (L) {
    const box = $('dial'), P = params(L); box.hidden = !P; if (!P) return;
    if (box.querySelector('.held')) return;                                    // a drag is in progress
    const keys = Object.keys(P.list), clip = P.clip, D = clip && clip.m.duration, lim = (p, x) => Math.max(p.min, Math.min(p.max, x));
    const val = (k) => { const p = P.list[k], v = lim(p, p.v); return `<div class="val" data-k="${k}" tabindex="0" role="slider" aria-label="${p.label}" aria-valuemin="${p.min}" aria-valuemax="${p.max}" aria-valuenow="${v}" aria-valuetext="${p.fmt(v)}"><span>${p.label}</span><output>${p.fmt(v)}</output></div>`; };
    const f = clip ? frames(clip.m) : [];
    box.innerHTML = `<div class="dl-t"><h2>${SQ.esc(P.title)}</h2><span>${SQ.esc(P.sub)}</span></div>
      ${clip ? `<div class="film" data-m="${clip.m.id}">${Array.from({ length: CELLS }, (_, i) => `<i style="background-image:url(${f[i] || clip.m.thumb || ''})"></i>`).join('')}<b class="win" title="Drag to choose the part of the clip"><u title="Drag to change the length"></u></b></div>` : ''}
      <div class="vals">${keys.map(val).join('')}</div>`;
    const film = box.querySelector('.film'), win = box.querySelector('.win');
    const place = (start, len) => { if (!win) return; win.style.left = start / D * 100 + '%'; win.style.width = Math.min(1 - start / D, len / D) * 100 + '%'; film.style.setProperty('--a', start / D * 100 + '%'); film.style.setProperty('--b', Math.min(1, (start + len) / D) * 100 + '%'); };
    if (clip) place(P.list.start.v, clip.len);
    const snap = (p, x) => +lim(p, Math.round((x - p.min) / p.step) * p.step + p.min).toFixed(3);
    const show = (k, x) => {
      const p = P.list[k]; box.querySelector(`[data-k=${k}] output`).textContent = p.fmt(x); if (p.live) p.live(x);
      if (clip && k === 'start') place(x, clip.len); if (clip && k === 'len') place(P.list.start.v, clip.per * x); if (clip && k === 'speed') place(P.list.start.v, clip.len * x / p.v);
    };
    const commit = (k, x, focus) => { const p = P.list[k]; if (x !== p.v || p.live) SQ.mutate('shot ' + k, () => p.set(x)); if (focus) { const el = $('dial').querySelector(`[data-k=${k}]`); if (el) el.focus(); } };
    // one drag for everything: px per step for the numbers, seconds per px on the film
    const drag = (el, k, dx) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); const p = P.list[k], x0 = e.clientX, v0 = lim(p, p.v); let v = v0, on = false;
        el.onpointermove = (m) => { if (!on && Math.abs(m.clientX - x0) < 3) return; if (!on) { on = true; el.classList.add('held'); if (p.live) SQ.beginEdit(); } v = snap(p, v0 + dx(m.clientX - x0, p)); show(k, v); };
        el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; el.classList.remove('held'); if (on) commit(k, v); else if (el.focus) el.focus(); };
      });
    };
    box.querySelectorAll('.val').forEach(el => {
      const k = el.dataset.k; drag(el, k, (d, p) => d / 5 * p.step);
      el.onkeydown = (e) => { const p = P.list[k], d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); if (p.live) SQ.beginEdit(); commit(k, snap(p, lim(p, p.v) + d * p.step), true); };
    });
    if (win) { drag(win, 'start', (d) => d / film.clientWidth * D); drag(win.querySelector('u'), 'len', (d) => d / film.clientWidth * D / clip.per); }
  };
})(window.SQ);
