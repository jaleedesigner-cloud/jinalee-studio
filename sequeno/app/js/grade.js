/* Sequeno — DaVinci colour-grade round trip (used range + handles).
 *
 * m.tc            start timecode of the original, seconds (0 when the file has none)
 * m.grades[]      graded files for that original: {name, url, tc, tcLabel, duration, width, height}
 *
 * For each cut, SQ.gradeFor(it) finds its graded file and srcStart = the original's source time
 * (seconds from the original file start) at the graded file's first frame:
 *   1. timecode   — graded file carries source TC (DaVinci keeps it): srcStart = g.tc − m.tc.
 *                   The file whose range covers the cut is used, whatever its name.
 *   2. order      — no TC: files sorted by name ↔ that original's cuts in timeline order,
 *                   srcStart = cut in − handles (project handle setting, frames).
 *   3. full clip  — one file as long as the original: srcStart = 0 for every cut.
 */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const EPS = 0.05;
  SQ.handles = () => (S.project.handles ?? 12);
  const fpsOf = (m) => m.fps || 24;

  function migrate(m) {   // v0.2 single grade → list
    if (m.grade && !m.grades) { m.grades = [{ ...m.grade, tc: null, full: true }]; }
    delete m.grade;
  }

  SQ.gradeFor = function (it) {
    const m = it.m; if (!m) return null; migrate(m);
    if (!m.grades || !m.grades.length) return null;
    // 1. timecode — of the files covering the cut, take the one with the most handle on its tighter side
    //    (DaVinci renders overlap when cuts reuse a take; the first match could end a frame early).
    let best = null;
    for (const g of m.grades) {
      if (g.tc == null) continue;
      const srcStart = g.tc - (m.tc || 0), dur = g.duration || 0;
      const room = Math.min(it.srcIn - srcStart, srcStart + dur - it.srcOut);
      if (room >= -EPS && (!best || room > best.room)) best = { g, srcStart, room };
    }
    if (best) return { g: best.g, srcStart: best.srcStart, mode: 'tc' };
    // 2. order (assignment stored on the cut at import time)
    if (it.c.gradeFile) {
      const g = m.grades.find(x => x.name === it.c.gradeFile);
      if (g) return { g, srcStart: it.c.gradeSrcStart ?? 0, mode: 'order' };
    }
    // 3. full-length file
    const full = m.grades.find(x => x.tc == null && (x.full || (x.duration && m.duration && x.duration >= m.duration - 0.1)));
    if (full) return { g: full, srcStart: full.offset ? -full.offset : 0, mode: 'full' };
    return null;
  };

  // Pair TC-less, shorter graded files with cuts in timeline order (DaVinci "individual clips").
  SQ.assignGradesByOrder = function () {
    const L = SQ.layout(), h = SQ.handles();
    const byMedia = new Map();
    for (const it of L.cuts) { if (!it.m || !it.m.grades) continue; const l = byMedia.get(it.m) || []; l.push(it); byMedia.set(it.m, l); }
    let n = 0;
    for (const [m, cuts] of byMedia) {
      const files = m.grades.filter(g => g.tc == null && !(g.full || (g.duration && m.duration && g.duration >= m.duration - 0.1))).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (!files.length) continue;
      cuts.forEach((it, i) => { const g = files[i]; if (!g) return; it.c.gradeFile = g.name; it.c.gradeSrcStart = Math.max(0, it.srcIn - h / fpsOf(m)); n++; });
    }
    return n;
  };

  const base = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
  // Import graded files; returns a log for the agent panel.
  SQ.addGrades = async function (files) {
    const hit = [], miss = [];
    for (const f of files) {
      const b = base(f.name);
      const m = S.media.filter(x => b.includes(base(x.name))).sort((p, q) => q.name.length - p.name.length)[0];
      if (!m) { miss.push(f.name); continue; }
      migrate(m); m.grades = m.grades || [];
      const tc = await SQ.readTimecode(SQ.blobReader(f)).catch(() => null);
      const g = { name: f.name, url: URL.createObjectURL(f), tc: tc ? tc.seconds : null, tcLabel: tc ? tc.label : null, tcInfo: tc ? { frames: tc.frames, ts: tc.timescale, fd: tc.frameDuration } : null };
      await new Promise((res) => { const v = document.createElement('video'); v.preload = 'metadata'; v.src = g.url; v.onloadedmetadata = () => { g.width = v.videoWidth; g.height = v.videoHeight; g.duration = v.duration; res(); }; v.onerror = res; });
      m.grades = m.grades.filter(x => x.name !== f.name); m.grades.push(g);
      hit.push(`${m.name} ← ${f.name}${g.tcLabel ? ' [TC ' + g.tcLabel + ']' : ''}`);
    }
    const ordered = SQ.assignGradesByOrder();
    const L = SQ.layout(), modes = { tc: 0, order: 0, full: 0 }, unmatched = [];
    for (const it of L.cuts) { if (!it.m || !it.m.grades || !it.m.grades.length) continue; const r = SQ.gradeFor(it); if (r) modes[r.mode]++; else unmatched.push(`${it.folderIndex + 1}-${it.cutIndex + 1}`); }
    return { hit, miss, ordered, modes, unmatched };
  };

  // Timecode of originals on import
  SQ.readMediaTC = async function (m, file) {
    const tc = await SQ.readTimecode(SQ.blobReader(file)).catch(() => null);
    if (tc) { m.tc = tc.seconds; m.tcLabel = tc.label; m.fps = tc.fps; m.tcInfo = { frames: tc.frames, ts: tc.timescale, fd: tc.frameDuration }; } else { m.tc = 0; m.tcLabel = null; m.tcInfo = null; }
    const tracks = await SQ.probeTracks(SQ.blobReader(file)).catch(() => null);
    if (tracks) m.hasAudio = tracks.includes('soun');
    if (!m.fps) { const r = await SQ.probeVideoRate(SQ.blobReader(file)).catch(() => null); if (r) m.fps = r; }
  };
})(window.SQ);
