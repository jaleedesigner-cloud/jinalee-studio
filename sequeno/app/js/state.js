/* Sequeno — state, model helpers, layout math, undo. */
window.SQ = window.SQ || {};
(function (SQ) {
  'use strict';

  const TAGS = {
    texture: { label: 'Texture', color: '#ffb59e' },
    product: { label: 'Product', color: '#ffd98a' },
    model:   { label: 'Model', color: '#b9a4ff' },
    usage:   { label: 'In use', color: '#8fe3c4' },
    package: { label: 'Packshot', color: '#9cc8ff' },
    other:   { label: 'Other', color: '#c7c9cf' },
  };
  const FOLDER_COLORS = ['#ff8a6b', '#ffc65c', '#9a86ff', '#5fd3a6', '#6fb4ff', '#8d9aa6', '#c6d36a'];
  // Order used when the auto editor builds folders from tags (beauty spot structure).
  const TAG_ORDER = ['texture', 'product', 'model', 'usage', 'package', 'other'];

  let _id = 1;
  const uid = (p) => p + (_id++).toString(36) + Math.random().toString(36).slice(2, 5);

  const S = {
    project: { name: 'Untitled', ratio: '16:9' },
    media: [],          // {id,name,duration,width,height,tag,url,synthetic,hue,thumb}
    folders: [],        // {id,name,color,cuts:[{id,mediaId,in,beats,reframe:{}}],retime:[{beats,speed}]}
    texts: [],          // {id,text,beat,beats,style,y,alphaFile,alphaDur}
    layers: [],         // adjustment layers {id,name,beat,beats,enabled,fx:{ease,s0,s1,x0,y0,x1,y1,r0,r1,delay,early}}
    song: null,         // {name,url,duration,bpm,beats:[t],downbeats:[idx],energy:[0..1 per beat],dropBeat,startBeat,peaks,fileName}
    brief: { length: 15, tempo: 1, copy: [] },
    sel: null,          // {kind:'folder'|'cut'|'retime'|'text', id, sub}
    playhead: 0,
    // viewer / timeline view state (not part of undo)
    view: { safe: false, horizon: false, skimming: true, snapping: true, showGrade: true, skim: null, retime: true },
    selCuts: [],        // ⇧-click range of cuts inside one folder (for ⌥G)
  };
  SQ.S = S; SQ.TAGS = TAGS; SQ.TAG_ORDER = TAG_ORDER; SQ.FOLDER_COLORS = FOLDER_COLORS; SQ.uid = uid;

  /* ---------- beat grid ---------- */
  // Virtual 120 BPM grid used before a song is loaded.
  function grid() {
    if (S.song && S.song.beats && S.song.beats.length > 1) return S.song;
    if (!SQ._virtual) {
      const beats = []; for (let i = 0; i < 480; i++) beats.push(i * 0.5);
      SQ._virtual = { beats, downbeats: beats.map((_, i) => i).filter(i => i % 4 === 0), energy: beats.map(() => 0.5), startBeat: 0, bpm: 120, dropBeat: null, duration: 240, virtual: true };
    }
    return SQ._virtual;
  }
  SQ.grid = grid;

  // Time (s) of a fractional absolute beat index.
  function beatTime(b) {
    const g = grid().beats; const n = g.length;
    if (b <= 0) { const p = g[1] - g[0]; return g[0] + b * p; }
    if (b >= n - 1) { const p = g[n - 1] - g[n - 2]; return g[n - 1] + (b - (n - 1)) * p; }
    const i = Math.floor(b), f = b - i;
    return g[i] + (g[i + 1] - g[i]) * f;
  }
  // Fractional beat index at time t.
  function timeBeat(t) {
    const g = grid().beats; const n = g.length;
    if (t <= g[0]) return (t - g[0]) / (g[1] - g[0]);
    if (t >= g[n - 1]) return (n - 1) + (t - g[n - 1]) / (g[n - 1] - g[n - 2]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (g[m] <= t) lo = m; else hi = m; }
    return lo + (t - g[lo]) / (g[lo + 1] - g[lo]);
  }
  SQ.beatTime = beatTime; SQ.timeBeat = timeBeat;
  SQ.beatsPerBar = 4;
  SQ.energyAt = function (b) {
    const e = grid().energy; if (!e || !e.length) return 0.5;
    return e[Math.max(0, Math.min(e.length - 1, Math.floor(b)))];
  };

  /* ---------- model helpers ---------- */
  SQ.media = (id) => S.media.find(m => m.id === id);
  // Horizon fix per cut, degrees counter-clockwise (FCP convention). c.rot = one angle for the cut,
  // c.rotKeys = [start, middle, end] when the camera rolls during the shot (linear in between).
  SQ.cutRot = (c, f) => {
    const k = c && c.rotKeys;
    if (k && k.length === 3) { const x = Math.max(0, Math.min(1, f)); return x < 0.5 ? k[0] + (k[1] - k[0]) * x * 2 : k[1] + (k[2] - k[1]) * (x - 0.5) * 2; }
    return (c && c.rot) || 0;
  };
  SQ.cutRotMax = (c) => Math.max(Math.abs((c && c.rot) || 0), ...((c && c.rotKeys) || [0]).map(Math.abs));
  // constant zoom so the rotated picture still covers a W×H frame (no black corners, no zoom pumping)
  SQ.rotZoom = (deg, W, H) => { const a = Math.abs(deg) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return Math.max(c + (H / W) * s, c + (W / H) * s); };
  // Copy lines: newline or " / " starts a new line (same rule as the motion templates).
  SQ.copyLines = (s) => String(s || '').split(/\n|\s\/\s/).map(x => x.trim()).filter(Boolean);
  // Source (camera) audio level of a cut in dB: c.vol, else the project default; null = leave as shot.
  // −96 = off, around −20 = ambience under the music, 0 = interview / dialogue (music ducks under it).
  SQ.AUDIO_LEVELS = [[null, 'Default'], [-96, 'Off'], [-20, 'Ambience −20 dB'], [0, 'Dialogue 0 dB']];
  SQ.cutVol = (c) => (c && c.vol != null ? c.vol : (S.project.clipVol ?? null));
  SQ.isVoice = (c) => { const v = SQ.cutVol(c); return v != null && v > -6; };
  SQ.DUCK_DB = -14;
  SQ.folder = (id) => S.folders.find(f => f.id === id);
  SQ.folderBeats = (f) => f.cuts.reduce((a, c) => a + c.beats, 0);

  // Keep retime segments summing to the folder length (last segment absorbs drift).
  SQ.normalizeRetime = function (f) {
    const total = SQ.folderBeats(f);
    if (!f.retime || !f.retime.length) f.retime = [{ beats: total, speed: 100 }];
    let acc = 0; const out = [];
    for (const s of f.retime) {
      if (acc >= total - 1e-6) break;
      const b = Math.min(s.beats, total - acc);
      if (b > 1e-6) { out.push({ beats: b, speed: s.speed }); acc += b; }
    }
    if (acc < total - 1e-6) {
      if (out.length) out[out.length - 1].beats += total - acc; else out.push({ beats: total - acc, speed: 100 });
    }
    f.retime = out.length ? out : [{ beats: total, speed: 100 }];
  };
  // Merge neighbouring segments that ended up with the same speed.
  SQ.mergeRetime = function (f) {
    const merged = [];
    for (const s of f.retime) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last.speed - s.speed) < 1e-6) last.beats += s.beats; else merged.push({ ...s });
    }
    f.retime = merged;
  };

  /* ---------- layout: beats → seconds, timeline → source ---------- */
  // Source seconds consumed by a folder between relative beats [0, x].
  function srcElapsed(f, fStartB, x) {
    let acc = 0, segStart = 0;
    for (const s of f.retime) {
      const a = segStart, b = segStart + s.beats;
      const lo = Math.max(a, 0), hi = Math.min(b, x);
      if (hi > lo) acc += (beatTime(fStartB + hi) - beatTime(fStartB + lo)) * s.speed / 100;
      segStart = b;
      if (segStart >= x) break;
    }
    return acc;
  }
  SQ.srcElapsed = srcElapsed;

  SQ.layout = function () {
    const g = grid();
    let b = g.startBeat || 0;
    const folders = [], cuts = [];
    S.folders.forEach((f, fi) => {
      SQ.normalizeRetime(f);
      const fb = SQ.folderBeats(f);
      const fStartB = b, fEndB = b + fb;
      const fl = { f, index: fi, startB: fStartB, endB: fEndB, start: beatTime(fStartB), end: beatTime(fEndB), segs: [], cuts: [] };
      let sb = 0;
      for (const s of f.retime) {
        fl.segs.push({ seg: s, startB: fStartB + sb, endB: fStartB + sb + s.beats, start: beatTime(fStartB + sb), end: beatTime(fStartB + sb + s.beats) });
        sb += s.beats;
      }
      let cb = 0;
      f.cuts.forEach((c, ci) => {
        const m = SQ.media(c.mediaId);
        const s0 = srcElapsed(f, fStartB, cb), s1 = srcElapsed(f, fStartB, cb + c.beats);
        const srcLen = s1 - s0;
        const it = {
          c, f, folderIndex: fi, cutIndex: ci, m,
          startB: fStartB + cb, endB: fStartB + cb + c.beats,
          start: beatTime(fStartB + cb), end: beatTime(fStartB + cb + c.beats),
          srcIn: c.in, srcOut: c.in + srcLen, srcLen, relB: cb,
          short: m ? (c.in + srcLen > m.duration + 0.02) : true,
          gi: cuts.length,   // global cut index (viewer alternates decoders by it)
        };
        fl.cuts.push(it); cuts.push(it);
        cb += c.beats;
      });
      folders.push(fl);
      b = fEndB;
    });
    const end = folders.length ? folders[folders.length - 1].end : beatTime(g.startBeat || 0);
    const texts = S.texts.map(t => ({ t, start: beatTime(t.beat), end: beatTime(t.beat + t.beats) }));
    const layers = S.layers.map(l => ({ l, start: beatTime(l.beat), end: beatTime(l.beat + l.beats) }));
    return { folders, cuts, texts, layers, start: beatTime(g.startBeat || 0), end, endB: b };
  };

  // Source time + speed for the active cut at timeline time t.
  SQ.sampleAt = function (L, t) {
    const it = L.cuts.find(x => t >= x.start && t < x.end);
    if (!it) return null;
    const fl = L.folders[it.folderIndex];
    const bRel = timeBeat(t) - fl.startB;
    const src = it.c.in + (srcElapsed(it.f, fl.startB, bRel) - srcElapsed(it.f, fl.startB, it.relB));
    const seg = fl.segs.find(s => t >= s.start && t < s.end) || fl.segs[fl.segs.length - 1];
    return { it, src, speed: seg ? seg.seg.speed : 100 };
  };

  /* ---------- undo ---------- */
  const undo = [], redo = [];
  const snap = () => JSON.stringify({ folders: S.folders, board: S.board || [], texts: S.texts, layers: S.layers, ratio: S.project.ratio, clipVol: S.project.clipVol ?? null, handles: S.project.handles ?? null, media: S.media.map(m => ({ id: m.id, tag: m.tag, grades: m.grades || null })) });
  function restore(js) {
    const o = JSON.parse(js);
    S.folders = o.folders; S.board = o.board || []; S.texts = o.texts; S.layers = o.layers || []; S.project.ratio = o.ratio;
    if (o.clipVol == null) delete S.project.clipVol; else S.project.clipVol = o.clipVol;
    if (o.handles == null) delete S.project.handles; else S.project.handles = o.handles;
    o.media.forEach(x => { const m = SQ.media(x.id); if (m) { m.tag = x.tag; m.grades = x.grades || undefined; } });
    if (S.sel && !selExists()) S.sel = null;
  }
  function selExists() {
    const s = S.sel; if (!s) return false;
    if (s.kind === 'folder' || s.kind === 'retime') return !!SQ.folder(s.id);
    if (s.kind === 'cut') return S.folders.some(f => f.cuts.some(c => c.id === s.id));
    if (s.kind === 'text') return S.texts.some(t => t.id === s.id);
    if (s.kind === 'layer') return S.layers.some(l => l.id === s.id);
    return false;
  }
  // Wrap a mutation: snapshot, mutate, re-render.
  // Sliders/steppers change values live while dragging; beginEdit() takes the "before" snapshot
  // at the start of the gesture so the following mutate() can be undone to the real previous state.
  let pending = null;
  SQ.beginEdit = function () { if (!pending) pending = snap(); };
  SQ.mutate = function (label, fn) {
    undo.push(pending || snap()); pending = null; if (undo.length > 80) undo.shift(); redo.length = 0;
    const r = fn();
    SQ.render && SQ.render();
    return r;
  };
  SQ.undo = function () { pending = null; if (!undo.length) return false; redo.push(snap()); restore(undo.pop()); SQ.render(); return true; };
  SQ.redo = function () { pending = null; if (!redo.length) return false; undo.push(snap()); restore(redo.pop()); SQ.render(); return true; };
  SQ.dropStep = function () { undo.pop(); SQ.render(); };                                  // the last step changed nothing
  SQ.clearHistory = function () { undo.length = redo.length = 0; pending = null; SQ.render(); };   // other footage: older steps no longer fit it
  SQ.canUndo = () => undo.length > 0; SQ.canRedo = () => redo.length > 0;

  /* ---------- formatting ---------- */
  SQ.fmtTC = function (t, fps = 30) {
    t = Math.max(0, t);
    const fr = Math.floor(t * fps + 1e-6);
    const f = fr % fps, s = Math.floor(fr / fps) % 60, m = Math.floor(fr / fps / 60) % 60, h = Math.floor(fr / fps / 3600);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
  };
  SQ.count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  SQ.fmtS = (t) => (Math.round(t * 100) / 100).toFixed(2) + 's';
  SQ.esc = (s) => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  SQ.toast = function (msg, ms = 2200) {
    const el = document.getElementById('toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(SQ._tt); SQ._tt = setTimeout(() => { el.hidden = true; }, ms);
  };
})(window.SQ);
