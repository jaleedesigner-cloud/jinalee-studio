/* Sequeno — timeline.
 * Lanes: ruler · text · adjustment layers · colour grade (on top of originals) · shot folders · retime · music.
 * FCP-style interaction: skimming (S), snapping (N), trackpad two-finger pan + pinch zoom, ⌘± zoom,
 * magnetic drag (cuts reorder inside a folder, folders reorder, the rest closes up), cut-edge trim (ripple).
 */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const $ = (id) => document.getElementById(id);
  let pps = 70; // pixels per second
  const PAD = 18, SNAP_PX = 8;
  const calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  SQ.x = (t) => PAD + t * pps;
  SQ.tAtX = (x) => (x - PAD) / pps;
  SQ.pps = () => pps;

  function el(tag, cls, style, html) {
    const e = document.createElement(tag); if (cls) e.className = cls;
    if (style) Object.assign(e.style, style); if (html != null) e.innerHTML = html; return e;
  }
  const isSel = (kind, id) => (S.sel && S.sel.kind === kind && S.sel.id === id) || (kind === 'cut' && (S.selCuts || []).includes(id));
  const LANES = ['laneText', 'laneLayers', 'laneGrade', 'laneFolders', 'laneRetime'];

  /* ---------- zoom ---------- */
  function setZoom(next, anchorT, anchorClientX) {
    const sc = $('tlScroll');
    const tAnchor = anchorT ?? S.playhead;
    const px = anchorClientX != null ? anchorClientX - sc.getBoundingClientRect().left : SQ.x(tAnchor) - sc.scrollLeft;
    pps = Math.max(8, Math.min(600, next));
    const z = $('zoom'); if (z) { z.value = Math.round(Math.min(+z.max, Math.max(+z.min, pps))); z.dispatchEvent(new Event('sq-sync')); }
    SQ.render();
    sc.scrollLeft = Math.max(0, SQ.x(tAnchor) - px);
  }
  SQ.zoomStep = (dir) => setZoom(pps * (dir > 0 ? 1.3 : 1 / 1.3));
  SQ.zoomFit = () => {
    const L = SQ._L || SQ.layout(), sc = $('tlScroll');
    setZoom((sc.clientWidth - PAD * 2 - 14) / Math.max(4, L.end + 0.5), 0); sc.scrollLeft = 0;
  };

  /* ---------- snapping ---------- */
  function snapTargets(L, exclude) {
    const pts = [S.playhead];
    for (const fl of L.folders) { pts.push(fl.start, fl.end); for (const c of fl.cuts) if (c.c !== exclude) pts.push(c.start, c.end); }
    for (const tl of L.texts) if (tl.t !== exclude) pts.push(tl.start, tl.end);
    for (const ll of L.layers) if (ll.l !== exclude) pts.push(ll.start, ll.end);
    const g = SQ.grid(); for (const d of g.downbeats || []) pts.push(g.beats[d]);
    return pts;
  }
  SQ.snapTime = function (t, exclude) {
    if (!S.view.snapping) return t;
    const L = SQ._L || SQ.layout(); let best = t, bd = SNAP_PX / pps;
    for (const p of snapTargets(L, exclude)) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; } }
    return best;
  };

  /* ---------- render ---------- */
  function placeNames() {
    const box = $('tlScroll').offsetTop + $('tlInner').offsetTop;                 // lane names sit outside the scroll, level with their lane
    document.querySelectorAll('.tl-names span').forEach(n => { const lane = $(n.dataset.l); n.hidden = lane.hidden; n.style.top = box + lane.offsetTop + (n.dataset.l === 'ruler' ? 0 : n.dataset.l === 'laneFolders' ? 62 : (lane.offsetHeight - 20) / 2) + 'px'; });
  }
  window.addEventListener('resize', () => requestAnimationFrame(placeNames));      // short windows use lower lanes

  SQ.renderTimeline = function (L) {
    const g = SQ.grid();
    const songDur = S.song ? S.song.duration : 0;
    const total = Math.max(L.end + 4, songDur, 20);
    const W = Math.ceil(PAD * 2 + total * pps);
    $('tlInner').style.width = W + 'px';

    const ruler = $('ruler'); ruler.innerHTML = '';
    LANES.forEach(id => { $(id).innerHTML = ''; });
    const dbs = new Set(g.downbeats || []), start = g.startBeat || 0, maxB = Math.ceil(SQ.timeBeat(total));
    const tickFrag = document.createDocumentFragment(), barPx = (SQ.beatTime(start + 4) - SQ.beatTime(start)) * pps;
    for (let b = Math.max(0, Math.floor(SQ.timeBeat(0))); b <= maxB; b++) {
      const t = SQ.beatTime(b); if (t < 0) continue;
      const isBar = dbs.has(b);
      if (!isBar && pps < 40) continue;
      tickFrag.appendChild(el('div', 'tick' + (isBar ? ' bar' : ''), { left: SQ.x(t) + 'px' }));
      if (isBar) { const barNo = Math.round((b - start) / 4) + 1; if (barNo >= 1) if (barPx > 34 || (barNo - 1) % 4 === 0) { const nl = el('div', 'tick-lbl' + (t >= L.end - 1e-3 ? ' after' : ''), { left: SQ.x(t) + 'px' }, String(barNo)); nl.dataset.bar = barNo; ruler.appendChild(nl); }; }
    }
    ruler.appendChild(tickFrag.cloneNode(true));
    LANES.forEach(id => $(id).appendChild(tickFrag.cloneNode(true)));
    if (g.dropBeat != null && barPx > 70) ruler.appendChild(el('div', 'drop-flag', { left: SQ.x(SQ.beatTime(g.dropBeat)) + 'px' }, 'Drop'));

    // folders + cuts
    const lf = $('laneFolders');
    for (const fl of L.folders) {
      const f = fl.f;
      const fb = el('div', 'blk folder-blk' + (isSel('folder', f.id) ? ' sel' : ''), { left: SQ.x(fl.start) + 'px', width: Math.max(4, (fl.end - fl.start) * pps) + 'px' });
      fb.dataset.fid = f.id;
      const hd = el('div', 'f-h', null, `<b>${fl.index + 1}</b>${SQ.esc(f.name)}`);
      hd.title = 'Drag to reorder';
      hd.addEventListener('mousedown', (e) => dragFolder(e, fl, fb));
      fb.appendChild(hd);
      for (const it of fl.cuts) {
        const cb = el('div', 'cut-blk' + ((it.end - it.start) * pps < 28 ? ' thin' : '') + (it.short ? ' short' : '') + (isSel('cut', it.c.id) ? ' sel' : '') + (SQ.gradeFor(it) ? ' graded' : ''), {
          left: (it.start - fl.start) * pps + 'px', width: Math.max(2, (it.end - it.start) * pps) + 'px',
          backgroundImage: it.m && it.m.thumb ? `url(${it.m.thumb})` : 'none',
        });
        cb.dataset.cid = it.c.id;
        cb.title = `${it.m ? it.m.name : 'No clip'}\nDrag to reorder, drag the right edge to trim`;
        if ((it.end - it.start) * pps > 32) cb.appendChild(el('span', '', null, `${L.cuts.indexOf(it) + 1}`));
        cb.appendChild(el('i', 'trim-h'));
        cb.addEventListener('mousedown', (e) => dragCut(e, it, fl, cb));
        fb.appendChild(cb);
      }
      lf.appendChild(fb);
    }

    // colour grade lane: graded file sits on top of the original, per cut
    const lgr = $('laneGrade');
    for (const it of L.cuts) {
      const gr = SQ.gradeFor(it); if (!gr) continue;
      const b = el('div', 'blk grade-blk' + (isSel('cut', it.c.id) ? ' sel' : ''), { left: SQ.x(it.start) + 'px', width: Math.max(2, (it.end - it.start) * pps) + 'px' },
        (it.end - it.start) * pps > 40 ? SQ.esc(gr.g.name.replace(/\.[^.]+$/, '')) : '');
      b.title = `Grade: ${gr.g.name}\nOriginal: ${it.m.name}\nMatched by ${{ tc: 'timecode', order: 'order and handles', full: 'full length' }[gr.mode]}`;
      b.addEventListener('mousedown', (e) => { e.stopPropagation(); SQ.select({ kind: 'cut', id: it.c.id }); });
      lgr.appendChild(b);
    }

    // retime (outside the folders)
    const lr = $('laneRetime');
    for (const fl of L.folders) {
      fl.segs.forEach((sg, si) => {
        const sp = sg.seg.speed;
        // drawn like a speed graph: height = speed (log scale, 100% in the middle)
        const lvl = Math.max(0.1, Math.min(1, 0.5 + Math.log2(sp / 100) * 0.26));
        const b = el('div', 'blk rt-blk' + (sp === 100 ? '' : sp > 160 ? ' changed fast' : ' changed') + (isSel('retime', fl.f.id) && S.sel.sub === si ? ' sel' : ''), {
          left: SQ.x(sg.start) + 'px', width: Math.max(2, (sg.end - sg.start) * pps) + 'px',
        }, `<u></u><em>${sp === 100 ? '' : sp + '%'}</em>`);
        b.style.setProperty('--lvl', lvl);
        b.title = `${fl.f.name}, ${sp}%\nDrag the right edge to move the change, ⇧B to split`;
        if (si < fl.segs.length - 1) b.appendChild(el('i', 'trim-h'));
        b.addEventListener('mousedown', (e) => dragRetimeEdge(e, fl, si, b));
        lr.appendChild(b);
      });
    }

    // adjustment layers
    const ll = $('laneLayers');
    for (const x of L.layers) {
      const l = x.l, fx = { ...SQ.FX_DEFAULT, ...(l.fx || {}) };
      const b = el('div', 'blk layer-blk' + (l.enabled ? '' : ' off') + (isSel('layer', l.id) ? ' sel' : ''), { left: SQ.x(x.start) + 'px', width: Math.max(6, (x.end - x.start) * pps) + 'px' },
        `<b>${SQ.esc(l.name || 'Adjustment')}</b>${fx.s0}% → ${fx.s1}%${l.enabled ? '' : ' off'}<i class="trim-h"></i>`);
      b.addEventListener('mousedown', (e) => dragSpan(e, l, b, 'layer'));
      ll.appendChild(b);
    }

    // texts
    const lt = $('laneText');
    for (const tl of L.texts) {
      const tt = tl.t;
      const b = el('div', 'blk text-blk' + (tt.alphaFile ? ' alpha' : '') + (isSel('text', tt.id) ? ' sel' : ''), {
        left: SQ.x(tl.start) + 'px', width: Math.max(4, (tl.end - tl.start) * pps) + 'px',
      }, SQ.esc(SQ.copyLines(tt.text).join(' ')) + '<i class="trim-h"></i>');
      b.addEventListener('mousedown', (e) => dragSpan(e, tt, b, 'text'));
      lt.appendChild(b);
    }

    $('laneRetime').hidden = !S.view.retime;   // ⌘R
    $('laneLayers').hidden = !L.layers.length;      // empty lanes take no room
    $('laneGrade').hidden = !lgr.querySelector('.grade-blk');
    placeNames();
    drawWave(total, W);
    SQ.updatePlayhead();
    const n = L.cuts.length;
    $('tlSummary').textContent = (n ? `${SQ.count(n, 'shot')}, ${(L.end - L.start).toFixed(1)} s` : '');
    $('optSkim').classList.toggle('on', S.view.skimming); $('optSnap').classList.toggle('on', S.view.snapping);
  };

  /* ---------- drag helpers ---------- */
  function track(e, onMove, onUp) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX; let moved = false;
    const mv = (ev) => { const dx = ev.clientX - x0; if (!moved && Math.abs(dx) < 4) return; moved = true; onMove(dx, ev); };
    const up = (ev) => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); document.body.classList.remove('dragging'); onUp(moved, ev); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    document.body.classList.add('dragging');
  }
  const halfBeat = (b) => Math.round(b * 2) / 2;
  const nearRightEdge = (e, elx) => elx.getBoundingClientRect().right - e.clientX <= 7;

  // Text / adjustment layer: move along the grid (snap), or drag the right edge to change length.
  function dragSpan(e, obj, blk, kind) {
    const trim = nearRightEdge(e, blk), b0 = obj.beat, len0 = obj.beats, t0 = SQ.beatTime(b0);
    let nb = b0, nl = len0;
    track(e, (dx) => {
      if (trim) {
        const end = SQ.snapTime(SQ.beatTime(b0 + len0) + dx / pps, obj);
        nl = Math.max(0.5, halfBeat(SQ.timeBeat(end) - b0)); blk.style.width = (SQ.beatTime(b0 + nl) - t0) * pps + 'px';
      } else {
        const st = SQ.snapTime(t0 + dx / pps, obj);
        nb = Math.max(0, halfBeat(SQ.timeBeat(st))); blk.style.left = SQ.x(SQ.beatTime(nb)) + 'px';
      }
    }, (moved) => {
      if (!moved) return SQ.select({ kind, id: obj.id });
      SQ.mutate(kind + ' drag', () => { obj.beat = nb; obj.beats = nl; S.sel = { kind, id: obj.id }; });
    });
  }

  // Cut: magnetic reorder inside its folder, or ripple-trim its length from the right edge.
  function dragCut(e, it, fl, blk) {
    const cuts = fl.f.cuts, from = cuts.indexOf(it.c);
    if (nearRightEdge(e, blk)) {
      const b0 = it.c.beats, endT = it.end; let nb = b0;
      track(e, (dx) => {
        const end = SQ.snapTime(endT + dx / pps, it.c);
        nb = Math.max(0.5, halfBeat(SQ.timeBeat(end) - it.startB)); blk.style.width = (SQ.beatTime(it.startB + nb) - it.start) * pps + 'px';
        blk.dataset.tip = nb + (nb === 1 ? ' beat' : ' beats');
      }, (moved) => {
        if (!moved) return SQ.select({ kind: 'cut', id: it.c.id });
        SQ.mutate('trim cut', () => { it.c.beats = nb; SQ.normalizeRetime(fl.f); SQ.fitIns(); S.sel = { kind: 'cut', id: it.c.id }; });   // ripple: later cuts/folders follow
      });
      return;
    }
    const others = [...blk.parentElement.querySelectorAll('.cut-blk')];
    const centers = others.map(o => { const r = o.getBoundingClientRect(); return r.left + r.width / 2; });
    let to = from;
    track(e, (dx, ev) => {
      blk.style.transform = `translateX(${dx}px)`; blk.classList.add('lift');
      to = centers.filter((c, i) => i !== from && c < ev.clientX).length;
      others.forEach((o, i) => { if (i === from) return; const shift = (from < to && i > from && i <= to) ? -1 : (from > to && i >= to && i < from) ? 1 : 0; o.style.transform = shift ? `translateX(${shift * blk.offsetWidth}px)` : ''; });
    }, (moved, ev) => {
      if (!moved) return selectCut(it, fl, ev);
      if (to === from) return SQ.render();
      SQ.mutate('reorder cut', () => { const [c] = cuts.splice(from, 1); cuts.splice(to, 0, c); SQ.fitIns(); S.sel = { kind: 'cut', id: c.id }; });
    });
  }


  // click = select one cut; ⇧-click = select the contiguous range inside the same folder (for ⌥G)
  function selectCut(it, fl, ev) {
    const prev = S.sel && S.sel.kind === 'cut' ? S.sel.id : null;
    const ids = fl.f.cuts.map(c => c.id), a = ids.indexOf(prev), b = ids.indexOf(it.c.id);
    if (ev && ev.shiftKey && a >= 0) { S.selCuts = ids.slice(Math.min(a, b), Math.max(a, b) + 1); S.sel = { kind: 'cut', id: prev, folder: fl.f.id }; SQ.render(); return; }
    S.selCuts = [];
    SQ.select({ kind: 'cut', id: it.c.id });
  }
  // drag the boundary between speed part i and i+1 (total folder length stays the same)
  function dragRetimeEdge(e, fl, si, blk) {
    if (!(si < fl.segs.length - 1 && nearRightEdge(e, blk))) { e.stopPropagation(); return SQ.select({ kind: 'retime', id: fl.f.id, sub: si }); }
    const sA = fl.f.retime[si], sB = fl.f.retime[si + 1], a0 = sA.beats, both = sA.beats + sB.beats, startT = fl.segs[si].start, startB = fl.segs[si].startB;
    let na = a0;
    track(e, (dx) => {
      const end = SQ.snapTime(fl.segs[si].end + dx / pps);
      na = Math.max(0.125, Math.min(both - 0.125, Math.round((SQ.timeBeat(end) - startB) * 8) / 8));
      blk.style.width = (SQ.beatTime(startB + na) - startT) * pps + 'px';
    }, (moved) => {
      if (!moved) return SQ.select({ kind: 'retime', id: fl.f.id, sub: si });
      SQ.mutate('speed boundary', () => { sA.beats = na; sB.beats = both - na; SQ.fitIns(); S.sel = { kind: 'retime', id: fl.f.id, sub: si }; });
    });
  }

  // Folder: drag its header to reorder folders (magnetic; everything after closes up).
  function dragFolder(e, fl, blk) {
    const from = S.folders.indexOf(fl.f);
    const blocks = [...$('laneFolders').querySelectorAll('.folder-blk')];
    const centers = blocks.map(o => { const r = o.getBoundingClientRect(); return r.left + r.width / 2; });
    let to = from;
    track(e, (dx, ev) => {
      blk.style.transform = `translateX(${dx}px)`; blk.classList.add('lift');
      to = centers.filter((c, i) => i !== from && c < ev.clientX).length;
    }, (moved) => {
      if (!moved) return SQ.select({ kind: 'folder', id: fl.f.id });
      if (to === from) return SQ.render();
      SQ.mutate('reorder folder', () => { const [f] = S.folders.splice(from, 1); S.folders.splice(to, 0, f); SQ.layout().folders.forEach(x => SQ.assignIns(x.f, x.startB)); S.sel = { kind: 'folder', id: f.id }; });
    });
  }

  function drawWave(total, W) {
    const cv = $('waveCanvas'), lane = $('laneMusic');
    const h = lane.clientHeight || 78, dpr = window.devicePixelRatio || 1;
    cv.style.width = W + 'px'; cv.width = Math.min(32000, Math.round(W * dpr)); cv.height = Math.round(h * dpr);
    const c = cv.getContext('2d'); const k = cv.width / W;
    c.setTransform(k, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, h);
    const g = SQ.grid();
    if (S.song && S.song.peaks) {
      const en = g.energy;
      for (let i = 0; i < g.beats.length - 1; i++) {
        const t0 = g.beats[i], t1 = g.beats[i + 1]; if (t0 > S.song.duration) break;
        const e = en[i] || 0; c.fillStyle = `rgba(13,13,12,0)`;   // louder beat = darker ground
        c.fillRect(SQ.x(t0), 0, (t1 - t0) * pps + 0.5, h);
      }
      const p = S.song.peaks, rate = S.song.peaksRate, mid = h / 2, endX = SQ.x((SQ._L || SQ.layout()).end);
      for (let x = PAD; x < Math.min(W, SQ.x(S.song.duration)); x++) {
        const i0 = Math.floor(SQ.tAtX(x) * rate), i1 = Math.max(i0 + 1, Math.floor(SQ.tAtX(x + 1) * rate));
        let m = 0; for (let i = i0; i < i1 && i < p.length; i++) if (p[i] > m) m = p[i];
        if (x % 3) continue; c.fillStyle = x < endX ? '#d6d7d8' : 'rgba(255,255,255,.22)';               // past the edit: faded
        c.fillRect(x, mid - m * mid * .92, 1, Math.max(1, m * mid * 1.84));
      }

    } else {
      c.fillStyle = '#a9abaf'; c.font = '12px "Pretendard Variable", sans-serif'; c.fillText('No track yet. Cutting to 120 BPM.', PAD + 10, h / 2 + 4);
    }
  }

  let shown = -1; SQ.freshShot = () => { shown = -1; };
  SQ.updatePlayhead = function () {
    SQ.markBoard && SQ.markBoard();
    $('playhead').style.left = SQ.x(S.playhead) + 'px';
    const sk = $('skimmer');
    if (S.view.skim != null && S.view.skimming && !SQ.isPlaying()) { sk.hidden = false; sk.style.left = SQ.x(S.view.skim) + 'px'; } else sk.hidden = true;
    $('tc').textContent = SQ.fmtTC(S.playhead);
    // the bar under the playhead is bright, the others wait in grey; while playing its weight falls with the beat
    const rel = SQ.timeBeat(S.playhead) - (SQ.grid().startBeat || 0), bar = Math.max(1, Math.floor(rel / 4 + 1e-6) + 1);
    document.querySelectorAll('#ruler .tick-lbl').forEach(n => {
      const on = +n.dataset.bar === bar; n.classList.toggle('on', on);
      n.style.fontWeight = on ? (SQ.isPlaying() && !calm.matches ? Math.round(800 - 380 * (rel - Math.floor(rel))) : 600) : '';
    });
    const L0 = SQ._L, under = L0 && L0.cuts.find(c => S.playhead >= c.start && S.playhead < c.end);
    if (under && under.gi !== shown) { shown = under.gi; $('shotNo').textContent = `Shot ${under.gi + 1} of ${L0.cuts.length}`; if (!S.sel) SQ.renderDial(L0); }
    if (SQ.isPlaying()) {
      const sc = $('tlScroll'), x = SQ.x(S.playhead);
      if (x > sc.scrollLeft + sc.clientWidth - 60 || x < sc.scrollLeft) sc.scrollLeft = Math.min(x - 80, Math.max(0, SQ.x(L0 ? L0.end : 0) + 40 - sc.clientWidth));
    }
  };

  SQ.initTimeline = function () {
    const zoom = $('zoom');
    zoom.addEventListener('input', () => { pps = +zoom.value; SQ.render(); });
    const inner = $('tlInner'), sc = $('tlScroll');
    const tAt = (e) => Math.max(0, SQ.tAtX(e.clientX - inner.getBoundingClientRect().left));
    const seekFrom = (e) => SQ.seek(SQ.snapTime(tAt(e)));

    // ruler: click / drag to scrub
    $('ruler').addEventListener('pointerdown', (e) => {
      seekFrom(e);
      const mv = (ev) => seekFrom(ev), up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
    // click on empty timeline space moves the playhead to the skimmer (FCP behaviour)
    inner.addEventListener('mousedown', (e) => {
      if (e.target.closest('.blk, .ruler')) return;
      seekFrom(e);
    });

    // skimming: hover previews the frame under the pointer
    inner.addEventListener('mousemove', (e) => {
      if (!S.view.skimming || SQ.isPlaying() || document.body.classList.contains('dragging')) return;
      S.view.skim = SQ.snapTime(tAt(e)); SQ.draw(); SQ.updatePlayhead();
    });
    inner.addEventListener('mouseleave', () => { if (S.view.skim == null) return; S.view.skim = null; SQ.draw(); SQ.updatePlayhead(); });

    // trackpad: two-finger swipe pans, pinch (ctrl+wheel in browsers) zooms around the pointer
    sc.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { setZoom(pps * Math.exp(-e.deltaY * 0.012), tAt(e), e.clientX); return; }
      sc.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (S.view.skimming && !SQ.isPlaying()) { S.view.skim = SQ.snapTime(tAt(e)); SQ.draw(); SQ.updatePlayhead(); }
    }, { passive: false });
  };
})(window.SQ);
