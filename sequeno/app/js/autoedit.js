/* Sequeno — auto edit: folders → beat-synced cuts, retime outside folders, text slots. */
(function (SQ) {
  'use strict';
  const S = SQ.S;

  // Cut length (beats) for a position, from song energy and the brief tempo multiplier.
  function unitAt(absB, tempo) {
    const e = SQ.energyAt(absB);
    let u = e > 0.66 ? 1 : e > 0.36 ? 2 : 4;     // high energy → 1 beat, mid → 2, low → 1 bar
    u *= tempo;
    return Math.max(0.5, Math.min(8, u));
  }
  SQ.unitAt = unitAt;

  function uniqueMedia(f) {
    const seen = new Set(), out = [];
    for (const c of f.cuts) if (!seen.has(c.mediaId) && SQ.media(c.mediaId)) { seen.add(c.mediaId); out.push(c.mediaId); }
    return out;
  }

  // Rebuild a folder's cuts to fill `totalBeats`, starting at absolute beat `startB`.
  function fillFolder(f, startB, totalBeats, tempo, fixedUnit) {
    const ids = f._pool || uniqueMedia(f);
    if (!ids.length) return;
    const cuts = []; let p = 0, k = 0;
    // make room for every clip in the folder at least once when the folder is short
    const roomUnit = [4, 2, 1, 0.5].find(u => u <= totalBeats / ids.length) || 0.5;
    while (p < totalBeats - 1e-6) {
      const u = fixedUnit || Math.min(unitAt(startB + p, tempo), Math.max(roomUnit, 0.5 * tempo));
      let len = u - (p % u); if (len < 0.25) len = u;
      len = Math.min(len, totalBeats - p);
      const mediaId = ids[k % ids.length];
      const old = f.cuts.find(c => c.mediaId === mediaId);
      cuts.push({ id: SQ.uid('c'), mediaId, in: 0, beats: len, reframe: old ? { ...(old.reframe || {}) } : {} });
      p += len; k++;
    }
    f.cuts = cuts;
    SQ.normalizeRetime(f);
  }

  /* ---------- motion scan: steadiest part of each clip ----------
   * Handheld event footage starts and ends with the camera moving. m.motion = {step, d[]}:
   * d[i] = mean luma change between samples i and i+1 (32×18 grey), i.e. pan / shake / big action. */
  const MOTION_STEP = 0.5;
  SQ.analyzeMotion = function (m) {
    if (m.motion || m.synthetic || !m.url || !(m.duration > 1.5)) return Promise.resolve(m.motion);
    if (m._motionP) return m._motionP;
    m._motionP = new Promise((res) => {
      const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = m.url;
      const c = document.createElement('canvas'); c.width = 32; c.height = 18;
      const g = c.getContext('2d', { willReadFrequently: true });
      // long takes (interviews, whole sessions): ~120 samples at most, so a 4-min clip scans in seconds
      const step = Math.max(MOTION_STEP, Math.round(m.duration / 120 * 4) / 4);
      const n = Math.floor((m.duration - 0.05) / step) + 1, d = []; let prev = null, i = 0;
      const done = () => { m.motion = { step, d }; v.removeAttribute('src'); v.load(); delete m._motionP; res(m.motion); };
      v.addEventListener('error', () => { delete m._motionP; res(null); }, { once: true });
      v.addEventListener('seeked', () => {
        g.drawImage(v, 0, 0, 32, 18);
        const px = g.getImageData(0, 0, 32, 18).data, lum = new Float32Array(576);
        for (let k = 0; k < 576; k++) lum[k] = 0.299 * px[k * 4] + 0.587 * px[k * 4 + 1] + 0.114 * px[k * 4 + 2];
        if (prev) { let s = 0; for (let k = 0; k < 576; k++) s += Math.abs(lum[k] - prev[k]); d.push(s / 576); }
        prev = lum; i++;
        if (i < n) v.currentTime = i * step; else done();
      });
      v.addEventListener('loadeddata', () => { v.currentTime = 0.01; }, { once: true });
    });
    return m._motionP;
  };
  // Scan every clip used in folders (cached). onProgress(done, total).
  SQ.analyzeFolders = async function (onProgress) {
    const inFolders = S.folders.flatMap(f => f.cuts.map(c => SQ.media(c.mediaId)));
    const ms = [...new Set(inFolders.length ? inFolders : S.media)].filter(m => m && !m.motion && !m.synthetic && m.url);
    let k = 0;
    for (const m of ms) { await SQ.analyzeMotion(m); onProgress && onProgress(++k, ms.length); }
    return ms.length;
  };
  // Best start for a window of `len` s: lowest mean + peak motion, away from the head and tail,
  // not overlapping parts already used by earlier cuts of the same clip.
  function steadyStart(m, len, used) {
    const mo = m.motion; if (!mo || !mo.d.length) return null;
    const head = Math.min(0.5, m.duration * 0.08), last = m.duration - len - Math.min(0.3, m.duration * 0.05);
    if (last < head) return null;
    let best = null;
    for (let s = head; s <= last + 1e-6; s += 0.25) {
      if (used.some(([a, b]) => s < b + 0.15 && s + len > a - 0.15)) continue;
      const i0 = Math.floor(s / mo.step), i1 = Math.max(i0 + 1, Math.ceil((s + len) / mo.step));
      const w = mo.d.slice(i0, Math.min(i1, mo.d.length)); if (!w.length) continue;
      const score = w.reduce((a, b) => a + b, 0) / w.length + 0.5 * Math.max(...w);
      if (!best || score < best.score - 1e-9) best = { s, score };
    }
    return best ? best.s : null;
  }

  // Three places a shot could start: the steadiest window in the early, middle and late part of the clip.
  SQ.moments = function (m, len) {
    const head = Math.min(0.3, m.duration * 0.08), last = Math.max(head, m.duration - len - Math.min(0.3, m.duration * 0.05)), room = last - head, mo = m.motion, out = [];
    if (m.duration - len < 0.05) return [{ t: 0, best: true }];                    // the shot needs the whole clip
    if (room < 0.3) return [{ t: Math.round(Math.max(0, (m.duration - len) / 2) * 100) / 100, best: true }];
    const score = (s) => { const w = mo.d.slice(Math.floor(s / mo.step), Math.max(Math.floor(s / mo.step) + 1, Math.ceil((s + len) / mo.step))); return w.length ? w.reduce((a, b) => a + b, 0) / w.length + 0.5 * Math.max(...w) : 1e9; };
    for (let i = 0; i < 3; i++) {
      let t = head + room * i / 2, sc = i === 1 ? 0 : 1;
      if (mo && mo.d.length) {
        sc = Infinity; const a = head + room * i / 3, b = head + room * (i + 1) / 3, step = Math.max(0.05, Math.min(0.25, (b - a) / 6));
        for (let s = a; s <= b + 1e-6; s += step) { const v = score(s); if ((!out.length || s - out[out.length - 1].t >= Math.min(0.3, room / 4)) && v < sc - 1e-9) { sc = v; t = s; } }
        if (sc === Infinity) continue;
      }
      out.push({ t: Math.round(t * 100) / 100, sc });
    }
    const lo = Math.min(...out.map(x => x.sc)); let hit = false;
    return out.map(x => { const best = !hit && x.sc === lo; hit = hit || best; return { t: x.t, best }; });
  };

  // Assign source in-points so repeated media use different parts and nothing runs past the end.
  // With a motion scan the steadiest window is used; cuts marked c.inLocked keep their in-point.
  SQ.assignIns = function (f, startB) {
    const cursor = {}, used = {};
    let rel = 0;
    for (const c of f.cuts) {
      const m = SQ.media(c.mediaId); if (!m) { rel += c.beats; continue; }
      const len = SQ.srcElapsed(f, startB, rel + c.beats) - SQ.srcElapsed(f, startB, rel);
      const u = used[m.id] = used[m.id] || [];
      if (c.inLocked) { u.push([c.in, c.in + len]); cursor[m.id] = c.in + len + 0.15; rel += c.beats; continue; }
      const steady = steadyStart(m, len, u);
      let cur;
      if (steady != null) cur = steady;
      else {
        const head = Math.min(0.3, m.duration * 0.08);       // skip slate / camera shake at the head
        cur = cursor[m.id] ?? head;
        if (cur + len > m.duration) cur = Math.max(0, Math.min(head, m.duration - len));
      }
      c.in = Math.round(cur * 100) / 100;
      u.push([c.in, c.in + len]);
      cursor[m.id] = cur + len + 0.15;
      rel += c.beats;
    }
  };

  // After a speed change keep beats fixed; slide in-points back if the source would run out.
  SQ.fitIns = function () {
    const L = SQ.layout();
    for (const it of L.cuts) {
      if (it.m && it.c.in + it.srcLen > it.m.duration) it.c.in = Math.max(0, Math.round((it.m.duration - it.srcLen) * 100) / 100);
    }
  };

  // Set a constant speed on [r0, r1) beats relative to folder start, splitting segments.
  SQ.setRetimeRange = function (f, r0, r1, speed) {
    SQ.normalizeRetime(f);
    const total = SQ.folderBeats(f);
    r0 = Math.max(0, Math.min(total, r0)); r1 = Math.max(r0, Math.min(total, r1));
    if (r1 - r0 < 1e-6) return;
    const out = []; let a = 0;
    for (const s of f.retime) {
      const b = a + s.beats;
      if (b <= r0 || a >= r1) out.push({ ...s });
      else {
        if (a < r0) out.push({ beats: r0 - a, speed: s.speed });
        out.push({ beats: Math.min(b, r1) - Math.max(a, r0), speed, _new: true });
        if (b > r1) out.push({ beats: b - r1, speed: s.speed });
      }
      a = b;
    }
    f.retime = out.map(({ _new, ...s }) => s);
    SQ.normalizeRetime(f); SQ.mergeRetime(f);
  };

  // Slow-motion ramp right before the drop.
  SQ.applyDropRamp = function (speed = 35, beats = 1) {
    const g = SQ.grid(); if (g.dropBeat == null) return null;
    const L = SQ.layout();
    const at = g.dropBeat - beats / 2;
    const fl = L.folders.find(x => at >= x.startB && at < x.endB);
    if (!fl) return null;
    SQ.setRetimeRange(fl.f, g.dropBeat - beats - fl.startB, g.dropBeat - fl.startB, speed);
    return fl;
  };

  function foldersFromTags() {
    const groups = {};
    for (const m of S.media) (groups[m.tag || 'other'] = groups[m.tag || 'other'] || []).push(m);
    let ci = 0;
    return SQ.TAG_ORDER.filter(t => groups[t]).map(t => ({
      id: SQ.uid('f'), name: SQ.TAGS[t].label, color: SQ.FOLDER_COLORS[ci++ % SQ.FOLDER_COLORS.length],
      cuts: groups[t].map(m => ({ id: SQ.uid('c'), mediaId: m.id, in: 0, beats: 4, reframe: {} })),
      retime: [{ beats: 4 * groups[t].length, speed: 100 }],
    }));
  }

  /**
   * Full auto edit. Returns log lines describing what was done.
   * opts: {length (s, 0 = whole song), tempo (multiplier), copy: [strings]}
   */
  SQ.autoEdit = function (opts) {
    const log = [];
    if (!S.media.length) throw new Error('No clips yet. Add footage or load the demo film.');
    const g = SQ.grid();
    if (!S.folders.length || S.folders.every(f => !f.cuts.length)) { S.folders = foldersFromTags(); log.push(`Sorted into ${S.folders.length} groups: ${S.folders.map(f => f.name).join(', ')}`); }
    S.folders = S.folders.filter(f => f.cuts.length);
    const start = g.startBeat || 0, t0 = SQ.beatTime(start);
    const songEnd = g.virtual ? t0 + 60 : g.duration;
    const wantEnd = opts.length ? Math.min(songEnd, t0 + opts.length) : songEnd;
    let totalBeats = Math.floor((SQ.timeBeat(wantEnd) - start) / 4 + 0.35) * 4;   // snap to whole bars
    totalBeats = Math.max(4 * S.folders.length, totalBeats);
    const bars = totalBeats / 4;
    log.push(`${bars} bars at ${g.virtual ? '120 BPM (no track yet)' : g.bpm + ' BPM'}, ${SQ.fmtS(SQ.beatTime(start + totalBeats) - t0)} in total`);

    // bars per folder ∝ usable source seconds (each clip counts up to 6 s)
    const w = S.folders.map(f => uniqueMedia(f).reduce((a, id) => a + Math.min(6, (SQ.media(id) || {}).duration || 0), 0) || 1), W = w.reduce((a, b) => a + b, 0);
    const alloc = w.map(x => Math.max(1, Math.round(bars * x / W)));
    let diff = bars - alloc.reduce((a, b) => a + b, 0);
    while (diff !== 0) {
      const i = diff > 0 ? alloc.indexOf(Math.max(...alloc)) : alloc.findIndex(a => a === Math.max(...alloc));
      if (diff < 0 && alloc[i] <= 1) break;
      alloc[i] += diff > 0 ? 1 : -1; diff += diff > 0 ? -1 : 1;
    }

    let b = start;
    S.folders.forEach((f, i) => {
      f._pool = uniqueMedia(f);
      fillFolder(f, b, alloc[i] * 4, opts.tempo || 1);
      // the sign-off: the last bar holds one shot under the last title
      if (i === S.folders.length - 1 && (opts.copy || []).filter(Boolean).length > 1) {
        const last = f.cuts[f.cuts.length - 1]; let left = 4;
        while (left > 0 && f.cuts.length) { const c = f.cuts.pop(); if (c.beats > left) { c.beats -= left; f.cuts.push(c); left = 0; } else left -= c.beats; }
        f.cuts.push({ ...last, beats: 4 });
      }
      f.retime = [{ beats: alloc[i] * 4, speed: 100 }];          // speeds are set per part below, not per folder
      delete f._pool;
      b += alloc[i] * 4;
    });
    log.push('Quiet bars hold one shot, loud bars cut on every beat');
    SQ.applySpeedAccents().forEach(l => log.push(l));
    const ramp = SQ.applyDropRamp(35, 1);
    if (ramp) log.push(`Slows to 35% for the beat before the drop at ${SQ.fmtS(SQ.beatTime(g.dropBeat))}`);
    const L = SQ.layout();
    L.folders.forEach(fl => SQ.assignIns(fl.f, fl.startB));

    // text slots from copy lines
    const copy = (opts.copy || []).filter(Boolean);
    if (copy.length) {
      S.texts = copy.map((text, j) => {
        const last = copy.length > 1 && j === copy.length - 1;                       // the last line signs off over the closing shots
        const bar = last ? bars - 1 : Math.min(bars - 1, Math.floor((j + 0.5) * bars / copy.length));
        return { id: SQ.uid('t'), text, beat: start + bar * 4, beats: 4, style: SQ.defaultStyle(text), y: SQ.defaultTextY(), alphaFile: null };
      });
      log.push(`${SQ.count(copy.length, 'title')} placed on bar lines`);
    }
    const shorts = SQ.layout().cuts.filter(c => c.short).length;
    if (shorts) log.push(`${SQ.count(shorts, 'shot')} short of footage, marked on the timeline. Slow down or swap the clip.`);
    return log;
  };

  SQ.resplitFolder = function (f, unit) {
    const fl = SQ.layout().folders.find(x => x.f === f); if (!fl) return;
    const total = SQ.folderBeats(f), keep = f.retime.map(s => ({ ...s }));
    fillFolder(f, fl.startB, total, 1, unit);
    f.retime = keep; SQ.normalizeRetime(f);
    SQ.assignIns(f, fl.startB);
  };

  /* ---------- demo media (synthetic clips, so the prototype runs without footage) ---------- */
  SQ.loadDemoMedia = function () {
    const spec = [
      ['A001_C003_cushion_puff_macro.mov', 'texture', 6.2, 22], ['A001_C007_gel_drop_slowmo.mov', 'texture', 5.0, 180], ['A002_C001_lip_swatch_macro.mov', 'texture', 4.4, 350],
      ['A003_C002_bottle_spin_hero.mov', 'product', 7.0, 40], ['A003_C005_cushion_open_hero.mov', 'product', 5.6, 30], ['A003_C009_tube_light_beam.mov', 'product', 6.0, 220],
      ['B001_C004_model_cu_smile.mov', 'model', 8.0, 300], ['B001_C006_model_side_profile.mov', 'model', 6.5, 280], ['B002_C002_model_hand_face.mov', 'model', 5.8, 320],
      ['B003_C001_apply_cushion.mov', 'usage', 6.4, 15], ['B003_C004_apply_serum_drop.mov', 'usage', 5.2, 160],
      ['C001_C001_package_logo.mov', 'package', 5.0, 200],
    ];
    S.media = spec.map(([name, tag, duration, hue]) => ({ id: SQ.uid('m'), name, tag, duration, width: 3840, height: 2160, synthetic: true, hue }));
    S.media.forEach(m => { m.thumb = SQ.synthThumb(m); });
    S.folders = []; S.texts = [];
  };
})(window.SQ);

/* ---------- partial-speed editing (FCP: ⇧B Blade Speed, ⌥G compound) ---------- */
(function (SQ) {
  'use strict';
  const S = SQ.S;

  // Retime segments of folder f restricted to relative beats [b0, b1)
  function sliceRetime(f, b0, b1) {
    const out = []; let a = 0;
    for (const s of f.retime) {
      const b = a + s.beats, lo = Math.max(a, b0), hi = Math.min(b, b1);
      if (hi - lo > 1e-6) out.push({ beats: hi - lo, speed: s.speed });
      a = b;
    }
    return out.length ? out : [{ beats: b1 - b0, speed: 100 }];
  }

  // ⇧B — split the speed segment of the folder under time t. Returns {folder, segIndex} of the part after the cut.
  SQ.bladeSpeed = function (t) {
    const L = SQ.layout(), b = SQ.timeBeat(t);
    const fl = L.folders.find(x => b > x.startB + 1e-3 && b < x.endB - 1e-3);
    if (!fl) return null;
    const rel = Math.round((b - fl.startB) * 8) / 8;          // 1/8-beat grid
    let a = 0;
    for (let i = 0; i < fl.f.retime.length; i++) {
      const s = fl.f.retime[i], e = a + s.beats;
      if (rel > a + 1e-6 && rel < e - 1e-6) {
        fl.f.retime.splice(i, 1, { beats: rel - a, speed: s.speed }, { beats: e - rel, speed: s.speed });
        return { folder: fl.f, segIndex: i + 1 };
      }
      if (Math.abs(rel - e) < 1e-6) return { folder: fl.f, segIndex: i + 1, existed: true };
      a = e;
    }
    return null;
  };

  // Speed for one cut only (splits the retime around that cut)
  SQ.setCutSpeed = function (f, cutIndex, speed) {
    let rel = 0; for (let i = 0; i < cutIndex; i++) rel += f.cuts[i].beats;
    const c = f.cuts[cutIndex]; if (!c) return false;
    SQ.setRetimeRange(f, rel, rel + c.beats, speed); SQ.fitIns(); return true;
  };

  // ⌥G — make a new folder from contiguous cuts [i0..i1] of folder f, keeping each part's speeds
  SQ.groupCuts = function (f, i0, i1, name) {
    const n = f.cuts.length; if (i0 < 0 || i1 >= n || i0 > i1) return null;
    if (i0 === 0 && i1 === n - 1) return f;                      // already one folder
    SQ.normalizeRetime(f);
    let b0 = 0; for (let i = 0; i < i0; i++) b0 += f.cuts[i].beats;
    let b1 = b0; for (let i = i0; i <= i1; i++) b1 += f.cuts[i].beats;
    const total = SQ.folderBeats(f);
    const mk = (cuts, rt, nm, color) => ({ id: SQ.uid('f'), name: nm, color, cuts, retime: rt });
    const before = i0 > 0 ? mk(f.cuts.slice(0, i0), sliceRetime(f, 0, b0), f.name, f.color) : null;
    const group = mk(f.cuts.slice(i0, i1 + 1), sliceRetime(f, b0, b1), name || 'Group ' + (S.folders.length + 1), SQ.FOLDER_COLORS[(S.folders.length + 2) % SQ.FOLDER_COLORS.length]);
    const after = i1 < n - 1 ? mk(f.cuts.slice(i1 + 1), sliceRetime(f, b1, total), f.name + ' B', f.color) : null;
    const at = S.folders.indexOf(f);
    S.folders.splice(at, 1, ...[before, group, after].filter(Boolean));
    if (before) before.id = f.id;                                // keep the original folder's identity on the first part
    return group;
  };

  // Default speed accents the auto edit applies (partial, never the whole folder):
  //   texture macro → first cut slow 60 % · product hero → ½-beat 300 % whip-in · drop → 1 beat 35 % before it
  SQ.applySpeedAccents = function () {
    const log = [], L = SQ.layout();
    for (const fl of L.folders) {
      const tags = fl.f.cuts.map(c => (SQ.media(c.mediaId) || {}).tag);
      if (tags.every(t => t === 'texture') && fl.f.cuts.length > 1) { SQ.setCutSpeed(fl.f, 0, 60); log.push(`${fl.f.name}: first shot slowed to 60%`); }
      else if (tags.every(t => t === 'product') && SQ.folderBeats(fl.f) >= 2) { SQ.setRetimeRange(fl.f, 0, 0.5, 300); log.push(`${fl.f.name}: opens with a 300% whip`); }
    }
    return log;
  };
})(window.SQ);
