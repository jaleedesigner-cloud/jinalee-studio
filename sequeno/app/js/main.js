/* Sequeno — wiring. */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const $ = (id) => document.getElementById(id);

  SQ.render = function () {
    const L = SQ.layout(); SQ._L = L;
    SQ.renderLeft(L); SQ.renderTimeline(L); SQ.renderInspector(L);
    SQ.ui.enhance($('inspector')); SQ.ui.syncSegments();
    document.querySelectorAll('#ovSeg button').forEach(b => b.classList.toggle('on', b.dataset.ov === '1' ? S.view.safe : S.view.horizon));
    const hasGrade = S.media.some(m => m.grades && m.grades.length);
    $('btnGradeView').hidden = !hasGrade; $('btnGradeView').classList.toggle('on', !!S.view.showGrade);
    if (!S.sel) { $('inspMore').setAttribute('aria-expanded', 'false'); $('inspMore').textContent = 'More controls'; }
    $('tab-insp').hidden = !S.sel && !L.cuts.length; $('app').classList.toggle('no-sel', !S.sel); SQ.freshShot(); SQ.renderDial(L);
    const dialled = !$('dial').hidden; $('inspMore').hidden = !dialled; $('inspector').hidden = dialled && $('inspMore').getAttribute('aria-expanded') !== 'true';
    if ($('pVol')) $('pVol').value = S.project.clipVol ?? '';
    S.media.forEach(m => SQ.pickColor(m)); SQ.renderBoard();
    document.querySelectorAll('#ratioSeg button').forEach(b => b.classList.toggle('on', b.dataset.r === S.project.ratio));
    $('btnUndo').disabled = !SQ.canUndo(); $('btnRedo').disabled = !SQ.canRedo();
    const issues = SQ.safeIssues(); SQ._safeIssues = issues;
    $('safeWarn').textContent = issues.length ? issues[0].msg : '';
    $('safeWarn').title = issues.map(x => x.msg).join('\n');
    const shorts = L.cuts.filter(c => c.short).length;
    $('statusLine').textContent = L.cuts.length ? (shorts ? `${SQ.count(shorts, 'shot')} out of footage` : '') : '';
    $('app').classList.toggle('no-media', !S.media.length); $('app').classList.toggle('safe-on', !!S.view.safe);
    if ($('projName').value !== S.project.name && document.activeElement !== $('projName')) $('projName').value = S.project.name;
    if (SQ._lastRatio !== S.project.ratio) {
      const first = !SQ._lastRatio; SQ._lastRatio = S.project.ratio;
      // the workspace turns with the format: a vertical film gets a full-height stage
      const turn = () => { $('app').dataset.fmt = S.project.ratio; SQ.fitViewer(); if (SQ._L.cuts.length) SQ.zoomFit(); };
      if (!first && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(turn).ready.catch(() => {}); else turn();   // switching again mid-move just skips ahead
    } else SQ.draw();
  };

  function readBrief() {
    const custom = +$('briefLenCustom').value;
    S.brief.length = custom > 0 ? custom : +$('briefLen').value; S.brief.tempo = +$('briefTempo').value;
    S.brief.copy = $('briefCopy').value.split('\n').map(s => s.trim()).filter(Boolean);
  }

  // an opened project brings its own brief: show it, or the next Auto edit would use the old one
  SQ.showBrief = function () {
    const len = String(S.brief.length), preset = [...$('briefLen').options].some(o => o.value === len);
    if (preset) $('briefLen').value = len; $('briefLenCustom').value = preset ? '' : len;
    $('briefTempo').value = String(S.brief.tempo || 1); $('briefCopy').value = (S.brief.copy || []).join('\n'); SQ.ui.syncSegments();
  };

  async function addVideos(files) {
    const added = [], first = !S.media.length;
    for (const file of files) {
      const existing = S.media.find(m => m.name === file.name && !m.url && !m.synthetic);
      const m = existing || { id: SQ.uid('m'), name: file.name, tag: guessTag(file.name), duration: 0, width: 1920, height: 1080 };
      m.url = URL.createObjectURL(file);
      m._file = file;
      if (!existing) S.media.push(m);
      added.push(m);
    }
    SQ.render();
    await Promise.all(added.map(m => SQ.makeThumb(m)));
    await Promise.all(added.map(m => SQ.readMediaTC(m, m._file).then(() => { delete m._file; })));
    const bad = added.filter(m => m.error), good = added.filter(m => !m.error);
    if (first && good.length) S.project.ratio = good.filter(m => m.height > m.width).length * 2 >= good.length ? '9:16' : '16:9';   // start in the shape of the footage
    S.media = S.media.filter(m => !bad.includes(m) || S.folders.some(f => f.cuts.some(c => c.mediaId === m.id)) || S.board.some(r => r.mediaId === m.id));   // a file that cannot play would leave a hole in the edit
    SQ.render();
    const next = first && good.length && !S.folders.length && !S.board.length ? (S.song ? 'Now press Auto edit.' : 'Now add a song in Music, then press Auto edit.') : '';
    const no = bad.length ? `${bad.length === 1 ? bad[0].name + ' does' : bad.length + ' files do'} not open in this browser. MP4 files work.` : '';
    SQ.toast([good.length ? `${SQ.count(good.length, 'clip')} added.` : '', no, good.length && S.folders.length ? 'Select them to put them in a group.' : '', next].filter(Boolean).join(' '), next || bad.length ? 7000 : 3200);
    return good;
  }
  SQ.addVideos = addVideos;
  function guessTag(name) {
    const n = name.toLowerCase();
    if (/macro|texture|swatch|drop|puff|gel|텍스처/.test(n)) return 'texture';
    if (/hero|product|bottle|제품/.test(n)) return 'product';
    if (/model|cu|face|모델/.test(n)) return 'model';
    if (/apply|use|사용/.test(n)) return 'usage';
    if (/pack|logo|end|로고/.test(n)) return 'package';
    return 'other';
  }

  async function runAuto() {
    readBrief();
    // motion scan first, so in-points land on the steadiest part of each clip (cached per clip)
    await SQ.analyzeFolders((k, n) => SQ.toast(`Finding steady moments, ${k} of ${n}`, 1500));
    try {
      const log = SQ.mutate('auto edit', () => SQ.autoEdit({ length: S.brief.length, tempo: S.brief.tempo, copy: S.brief.copy }));
      S.playhead = SQ._L.start; SQ.render();
      if (S.brief.length && S.song && S.song.duration < SQ._L.start + S.brief.length - 2) SQ.toast(`The track ends at ${Math.round(S.song.duration)} s, so the edit does too`, 3600);
      SQ.fitDesk(); if ($('app').classList.contains('tight')) SQ.closePanel();
      SQ.zoomFit(); requestAnimationFrame(SQ.zoomFit);        // once more when the desk has its final width
      SQ._log = log; SQ.agentSay(`Your first cut is ready: ${SQ._L.cuts.length} shots in ${(SQ._L.end - SQ._L.start).toFixed(0)} seconds.\n${log.find(l => /drop/.test(l)) || log[log.length - 1]}.`);
    } catch (e) { SQ.toast(e.message, 3000); }
  }

  /* ---------- adjustment layers ---------- */
  SQ.addLayer = function (fx) {
    const L = SQ._L || SQ.layout();
    // span the selected folder if there is one, otherwise 2 bars from the beat at the playhead
    const fl = S.sel && (S.sel.kind === 'folder' || S.sel.kind === 'retime') ? L.folders.find(x => x.f.id === S.sel.id) : null;
    const beat = fl ? fl.startB : Math.max(SQ.grid().startBeat || 0, Math.round(SQ.timeBeat(S.playhead) * 2) / 2);
    const beats = fl ? fl.endB - fl.startB : 8;
    const l = { id: SQ.uid('l'), name: 'Adjustment ' + (S.layers.length + 1), beat, beats, enabled: true, fx: { ...SQ.FX_DEFAULT, ...(fx || {}) } };
    SQ.mutate('add layer', () => { S.layers.push(l); S.sel = { kind: 'layer', id: l.id }; });
    return l;
  };
  function deleteSelection() {
    const s = S.sel; if (!s) return;
    SQ.mutate('delete', () => {
      if (s.kind === 'text') S.texts = S.texts.filter(t => t.id !== s.id);
      if (s.kind === 'layer') S.layers = S.layers.filter(l => l.id !== s.id);
      if (s.kind === 'cut') for (const f of S.folders) { const i = f.cuts.findIndex(c => c.id === s.id); if (i >= 0) { f.cuts.splice(i, 1); SQ.normalizeRetime(f); } }
      if (s.kind === 'folder') S.folders = S.folders.filter(f => f.id !== s.id);
      S.folders = S.folders.filter(f => f.cuts.length);
      S.sel = null;
    });
  }

  /* ---------- colour grade files (DaVinci) ---------- */
  const base = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
  async function addGrades(files) {
    SQ.toast('Reading timecode…', 4000);
    const r = await SQ.addGrades(files);
    S.view.showGrade = true; SQ.render();
    const modes = [r.modes.tc && `${r.modes.tc} by timecode`, r.modes.order && `${r.modes.order} by order and handles`, r.modes.full && `${r.modes.full} by full length`].filter(Boolean).join(', ');
    SQ.agentSys(`${SQ.count(r.hit.length, 'graded file')} linked${modes ? ': ' + modes : ''}` + (r.hit.length ? ':\n' + r.hit.join('\n') : '') +
      (r.unmatched.length ? `\nShots without a match: ${r.unmatched.join(', ')}` : '') + (r.miss.length ? `\nFiles without an original: ${r.miss.join(', ')}` : ''));
    SQ.showTab('agent');
  }
  function toggleGrade() { S.view.showGrade = !S.view.showGrade; SQ.render(); SQ.toast(S.view.showGrade ? 'Showing grade' : 'Showing original', 1000); }

  /* ---------- speed parts (FCP: ⌥G compound, ⌘R retime editor, ⇧B blade speed) ---------- */
  function groupSelection() {
    let f = null, ids = S.selCuts && S.selCuts.length ? S.selCuts : (S.sel && S.sel.kind === 'cut' ? [S.sel.id] : []);
    if (!ids.length) return SQ.toast('Select shots to group (⇧ click for a range)', 1800);
    f = S.folders.find(x => x.cuts.some(c => c.id === ids[0]));
    const idx = ids.map(id => f.cuts.findIndex(c => c.id === id)).filter(i => i >= 0);
    const i0 = Math.min(...idx), i1 = Math.max(...idx);
    SQ.mutate('group', () => {
      const g = SQ.groupCuts(f, i0, i1);
      S.selCuts = []; S.sel = g ? { kind: 'folder', id: g.id } : null;
      SQ.layout().folders.forEach(x => SQ.fitIns());
    });
    SQ.toast(`${SQ.count(i1 - i0 + 1, 'shot')} grouped`, 1600);
  }
  function bladeSpeedHere() {
    const t = (S.view.skimming && S.view.skim != null) ? S.view.skim : S.playhead;
    let r = null;
    SQ.mutate('blade speed', () => { r = SQ.bladeSpeed(t); if (r) S.sel = { kind: 'retime', id: r.folder.id, sub: r.segIndex }; });
    if (!r) return SQ.toast('Place the playhead on a shot first', 1500);
    S.view.retime = true; SQ.render();
    SQ.toast('Speed split. Drag the Speed number to set the new part.', 1800);
  }
  SQ.groupSelection = groupSelection; SQ.bladeSpeedHere = bladeSpeedHere;

  function openHelp() {
    $('helpList').innerHTML = SQ.SHORTCUTS.map(([d, k]) => `<div><span class="d">${SQ.esc(d)}</span><span class="k">${SQ.esc(k)}</span></div>`).join('');
    $('helpDlg').showModal();
  }

  function init() {
    SQ.initViewer(); SQ.initTimeline(); SQ.initPanels(); SQ.initExport(); SQ.initAgent(); SQ.initBoard();
    SQ.ui.enhance(document);
    $('projName').onchange = (e) => { S.project.name = e.target.value.trim() || 'Untitled'; };
    $('btnUndo').onclick = () => SQ.undo(); $('btnRedo').onclick = () => SQ.redo();
    $('btnAuto').onclick = runAuto;
    $('btnDemo').onclick = () => {
      if (S.media.some(m => !m.synthetic) && !confirm('Replace your clips and edit with the demo film?')) return;
      SQ.loadFilmDemo(); SQ.clearHistory();
      if (!S.song) SQ.loadDemoSong();
      if (!$('briefCopy').value.trim()) $('briefCopy').value = SQ.DEMO_COPY;
    };
    $('btnDemoSong').onclick = () => { SQ.loadDemoSong(); SQ.toast('Demo track loaded'); };
    $('fileVideo').onchange = (e) => { addVideos([...e.target.files]); e.target.value = ''; };
    $('fileAudio').onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      SQ.toast('Listening for the beat…', 10000);
      try { await SQ.loadSong(f); SQ.toast(`${S.song.bpm} BPM`); }
      catch (err) { SQ.toast('Could not open this track: ' + err.message, 3500); }
    };
    ['briefLen', 'briefTempo', 'briefCopy', 'briefLenCustom'].forEach(id => $(id).addEventListener('change', readBrief));
    $('briefLen').addEventListener('change', () => { $('briefLenCustom').value = ''; readBrief(); });   // a preset clears the custom length
    $('ratioSeg').onclick = (e) => { const rb = e.target.closest('button'), r = rb && rb.dataset.r; if (r && r !== S.project.ratio) SQ.mutate('ratio', () => { S.project.ratio = r; }); };
    $('safeSel').innerHTML = Object.entries(SQ.SAFE).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
    $('safeSel').onchange = () => SQ.render();
    SQ.initStage();
    $('emptyDemo').onclick = async () => { $('emptyDemo').disabled = true; await SQ.leaveHero(); $('btnDemo').click(); await runAuto(); };
    // say what happens next before the system's file window covers the page
    const own = (on) => { document.querySelector('.hero-copy').classList.toggle('own', on); $('heroSteps').hidden = !on; $(on ? 'heroPick' : 'heroOwn').focus({ preventScroll: true }); };
    $('heroOwn').onclick = () => own(true); $('heroBack').onclick = () => own(false); $('heroPick').onclick = () => $('fileVideo').click();
    $('rail').onclick = (e) => { const b = e.target.closest('[data-panel]'); if (b) SQ.openPanel(b.dataset.panel); };
    $('inspClose').onclick = () => { SQ.select(null); SQ.closePanel(); };
    $('inspMore').onclick = () => { const on = $('inspMore').getAttribute('aria-expanded') !== 'true'; $('inspMore').setAttribute('aria-expanded', on); $('inspMore').textContent = on ? 'Fewer controls' : 'More controls'; if (on && !S.sel) SQ.select(SQ.focusSel(SQ._L)); else SQ.render(); };
    $('btnAddText').onclick = () => SQ.applyOps([{ op: 'add_text', text: 'New title', value: S.playhead, beats: 4 }]);
    $('pVol').onchange = (e) => SQ.mutate('clip audio default', () => { if (e.target.value === '') delete S.project.clipVol; else S.project.clipVol = +e.target.value; });
    $('optSkim').onclick = () => { S.view.skimming = !S.view.skimming; S.view.skim = null; SQ.render(); };
    $('optSnap').onclick = () => { S.view.snapping = !S.view.snapping; SQ.render(); };
    $('btnPlay').onclick = () => (SQ.isPlaying() ? SQ.pause() : SQ.play());
    // ---- overlays, grade view, layers, help ----
    $('ovSeg').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const safe = b.dataset.ov === '1' ? !S.view.safe : S.view.safe, hor = b.dataset.ov === '2' ? !S.view.horizon : S.view.horizon;
      SQ.setOverlay(safe && hor ? 3 : safe ? 1 : hor ? 2 : 4);
    };
    $('btnGradeView').onclick = () => toggleGrade();
    $('btnAddLayer').onclick = () => SQ.addLayer();
    $('btnHelp').onclick = () => openHelp();
    $('handles').onchange = (e) => SQ.mutate('handles', () => { S.project.handles = Math.max(0, Math.round(+e.target.value)); SQ.assignGradesByOrder(); });
    $('fileGrade').onchange = (e) => { addGrades([...e.target.files]); e.target.value = ''; };

    // start-of-gesture snapshot for live-editing controls (sliders, steppers, number fields)
    const editable = (t) => t && t.matches && t.matches('input[type=range], input[type=number], .sq-stepper button');
    document.addEventListener('pointerdown', (e) => { if (editable(e.target)) SQ.beginEdit(); }, true);
    document.addEventListener('focusin', (e) => { if (editable(e.target)) SQ.beginEdit(); }, true);
    document.addEventListener('input', (e) => { if (editable(e.target)) SQ.beginEdit(); }, true);      // arrow keys on a slider: before its own handler
    // Enter in a number field commits and leaves the field, so shortcuts work again
    document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches && e.target.matches('input[type=number]')) e.target.blur(); }, true);
    // ---- keyboard (Final Cut Pro style) ----
    const FPS = 29.97, frame = 1 / FPS;
    const editPoints = () => { const L = SQ._L || SQ.layout(); return [...new Set(L.cuts.flatMap(c => [c.start, c.end]).map(t => Math.round(t * 1000) / 1000))].sort((a, b) => a - b); };
    // Space = play/pause everywhere except while typing text. A focused button / slider / checkbox
    // must not swallow it or "press" itself a second time (that cancelled the toggle).
    const isTextEntry = (el) => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
      (el.tagName === 'INPUT' && /^(text|number|search|password|email|url|tel|)$/.test(el.type || '')));
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || isTextEntry(document.activeElement) || e.metaKey || e.ctrlKey) return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) {
        if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
        if (SQ.isPlaying()) SQ.pause();
        else { if (S.view.skimming && S.view.skim != null) { SQ.seek(S.view.skim); S.view.skim = null; } SQ.play(); }   // FCP: plays from the skimmer
      }
    }, true);
    window.addEventListener('keyup', (e) => { if (e.code === 'Space' && !isTextEntry(document.activeElement)) e.preventDefault(); }, true);
    window.addEventListener('keydown', (e) => {
      const typing = isTextEntry(document.activeElement) || document.activeElement.tagName === 'SELECT';
      const cmd = e.metaKey || e.ctrlKey;
      // ⌘+ / ⌘− zoom the timeline (and keep the browser from zooming the page)
      if (cmd && (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd')) { e.preventDefault(); SQ.zoomStep(1); return; }
      if (cmd && (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract')) { e.preventDefault(); SQ.zoomStep(-1); return; }
      // ⌘Z / ⇧⌘Z always undo the edit — except inside a free-text field (copy, chat), which keeps text undo
      const freeText = document.activeElement.tagName === 'TEXTAREA' || (document.activeElement.tagName === 'INPUT' && /^(text|search|)$/.test(document.activeElement.type || ''));
      if (cmd && e.key.toLowerCase() === 'z' && !freeText) {
        e.preventDefault(); if (typing) document.activeElement.blur();
        const ok = e.shiftKey ? SQ.redo() : SQ.undo();
        SQ.toast(ok ? (e.shiftKey ? 'Redone' : 'Undone') : (e.shiftKey ? 'Nothing to redo' : 'Nothing to undo'), 900);
        return;
      }
      if (typing) return;
      if (cmd && e.code === 'KeyR') { e.preventDefault(); S.view.retime = !S.view.retime; SQ.render(); SQ.toast('Speed ' + (S.view.retime ? 'shown' : 'hidden'), 900); return; }
      if (cmd) return;
      if (e.altKey && e.code === 'KeyG') { e.preventDefault(); groupSelection(); return; }
      if (e.shiftKey && e.code === 'KeyB') { e.preventDefault(); bladeSpeedHere(); return; }
      if (e.code === 'KeyL') SQ.play();
      else if (e.code === 'KeyK') SQ.pause();
      else if (e.code === 'ArrowRight') { e.preventDefault(); SQ.seek(S.playhead + frame * (e.shiftKey ? 10 : 1)); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); SQ.seek(Math.max(0, S.playhead - frame * (e.shiftKey ? 10 : 1))); }
      else if (e.code === 'ArrowDown') { e.preventDefault(); const p = editPoints().find(t => t > S.playhead + 1e-3); if (p != null) SQ.seek(p); }
      else if (e.code === 'ArrowUp') { e.preventDefault(); const p = editPoints().reverse().find(t => t < S.playhead - 1e-3); if (p != null) SQ.seek(p); }
      else if (e.code === 'KeyZ' && e.shiftKey) SQ.zoomFit();
      else if (/^(Digit|Numpad)[1-4]$/.test(e.code)) SQ.setOverlay(+e.code.slice(-1));
      else if (e.code === 'KeyS') { S.view.skimming = !S.view.skimming; S.view.skim = null; SQ.render(); SQ.toast('Skimming ' + (S.view.skimming ? 'on' : 'off'), 1000); }
      else if (e.code === 'KeyN') { S.view.snapping = !S.view.snapping; SQ.render(); SQ.toast('Snapping ' + (S.view.snapping ? 'on' : 'off'), 1000); }
      else if (e.code === 'KeyG') toggleGrade();
      else if (e.code === 'KeyA' && e.altKey) { e.preventDefault(); SQ.addLayer(); }
      else if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) openHelp();
      else if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); deleteSelection(); }
      else if (e.key === 'Escape') { SQ.closePanel(); $('talk').classList.remove('open'); SQ.select(null); }
    });
    SQ.render();
    // titles are drawn on a canvas: draw them again once their font is here
    if (document.fonts) ['400', '500', '700', '800'].forEach(w => document.fonts.load(`${w} 20px "Pretendard Variable"`, 'Aa1').then(f => { if (f.length) SQ.draw(); }).catch(() => {}));
  }
  document.addEventListener('DOMContentLoaded', init);
})(window.SQ);
