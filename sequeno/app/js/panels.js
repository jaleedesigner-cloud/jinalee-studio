/* Sequeno — left panel (media, folders, song, brief) and inspector. */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const $ = (id) => document.getElementById(id);
  const esc = SQ.esc;
  SQ.mediaSel = new Set();

  SQ.select = function (sel) {
    S.sel = sel;
    if (sel) {
      SQ.showTab('insp'); SQ.showShot();
      // move playhead into the selection for instant preview
      const L = SQ.layout();
      let t = null;
      if (sel.kind === 'cut') { const it = L.cuts.find(c => c.c.id === sel.id); if (it && !(S.playhead >= it.start && S.playhead < it.end)) t = Math.min(it.start + 0.9, (it.start + it.end) / 2); }   // already inside: stay
      if (sel.kind === 'folder') { const fl = L.folders.find(x => x.f.id === sel.id); if (fl) t = fl.start + 0.01; }
      if (sel.kind === 'retime') { const fl = L.folders.find(x => x.f.id === sel.id); if (fl && fl.segs[sel.sub]) t = fl.segs[sel.sub].start + 0.01; }
      if (sel.kind === 'text') { const tl = L.texts.find(x => x.t.id === sel.id); if (tl) t = Math.min(tl.start + 0.9, (tl.start + tl.end) / 2); }
      if (sel.kind === 'layer') { const ll = L.layers.find(x => x.l.id === sel.id); if (ll) t = ll.start + 0.05; }
      if (t != null && !SQ.isPlaying()) S.playhead = t;
    }
    SQ.render();
  };
  SQ.showTab = function (name) { document.getElementById('talk').classList.toggle('open', name === 'agent'); };

  /* ---------- left panel ---------- */
  SQ.renderLeft = function (L) {
    $('binActions').hidden = !SQ.mediaSel.size; $('binCount').textContent = SQ.mediaSel.size + ' selected';
    $('handlesRow').hidden = !S.media.some(m => m.grades && m.grades.length);
    const ml = $('mediaList');
    if (!S.media.length) ml.innerHTML = '<div class="empty">Add footage and it is sorted by file name into texture, product and model shots.</div>';
    else {
      ml.innerHTML = S.media.map(m => `
        <div class="media-item ${SQ.mediaSel.has(m.id) ? 'sel' : ''}" data-id="${m.id}">
          <input type="checkbox" ${SQ.mediaSel.has(m.id) ? 'checked' : ''} data-chk="${m.id}" aria-label="Select clip">
          <div class="thumb${m.height > m.width ? ' tall' : ''}" style="background-image:url(${m.thumb || ''})"></div>
          <div class="media-meta"><div class="media-name" title="${esc(m.name)}">${esc(m.name)}</div>
            <div class="media-sub"><span>${m.duration ? m.duration.toFixed(1) + 's' : '…'}</span>
              <select data-tag="${m.id}">${Object.entries(SQ.TAGS).map(([k, v]) => `<option value="${k}" ${m.tag === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
              ${m.tcLabel ? `<span title="Start timecode">${m.tcLabel}</span>` : ''}${m.grades && m.grades.length ? `<span class="grade-tag" title="${esc(m.grades.map(g => g.name).join('\n'))}">Graded</span>` : ''}</div></div>
        </div>`).join('');
    }
    const fl = $('folderList');
    fl.innerHTML = S.folders.length ? L.folders.map(x => `
      <div class="folder-item ${S.sel && (S.sel.kind === 'folder' || S.sel.kind === 'retime') && S.sel.id === x.f.id ? 'sel' : ''}" data-fid="${x.f.id}">
        <span class="swatch" style="background:${x.f.color}"></span><span class="f-name">${esc(x.f.name)}</span>
        <span class="f-meta">${SQ.count(x.f.cuts.length, 'shot')}</span>
      </div>`).join('') : '<div class="empty">Select clips to group them, or run Auto edit.</div>';

    const si = $('songInfo');
    if (S.song) {
      const g = S.song;
      si.innerHTML = `<div class="bpm">${Math.round(g.bpm)}<small>BPM</small></div><div class="kv"><span class="muted">Track</span><span>${esc(g.name)}</span>
        <span class="muted">Bar length</span><span>${(240 / g.bpm).toFixed(2)} s</span>
        <span class="muted">Drop</span><span>${g.dropBeat != null ? 'Bar ' + (Math.round((g.dropBeat - g.startBeat) / 4) + 1) : 'None found'}</span></div>`;
    } else si.innerHTML = '<p class="muted">Add a track to find its tempo, bars and drop.</p>';
  };

  function bindLeft() {
    $('mediaList').addEventListener('change', (e) => {
      const id = e.target.dataset.chk, tag = e.target.dataset.tag;
      if (id) { e.target.checked ? SQ.mediaSel.add(id) : SQ.mediaSel.delete(id); SQ.render(); }
      if (tag) SQ.mutate('tag', () => { SQ.media(tag).tag = e.target.value; });
    });
    $('mediaList').addEventListener('click', (e) => {
      const row = e.target.closest('.media-item'); if (!row || e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
      const id = row.dataset.id; SQ.mediaSel.has(id) ? SQ.mediaSel.delete(id) : SQ.mediaSel.add(id); SQ.render();
    });
    $('folderList').addEventListener('click', (e) => { const r = e.target.closest('[data-fid]'); if (r) SQ.select({ kind: 'folder', id: r.dataset.fid }); });
    $('btnNewFolder').addEventListener('click', () => {
      const ids = [...SQ.mediaSel]; if (!ids.length) return SQ.toast('Select clips first');
      SQ.mutate('new folder', () => {
        const m0 = SQ.media(ids[0]);
        const f = { id: SQ.uid('f'), name: (SQ.TAGS[m0.tag] || SQ.TAGS.other).label, color: SQ.FOLDER_COLORS[S.folders.length % SQ.FOLDER_COLORS.length],
          cuts: ids.map(id => ({ id: SQ.uid('c'), mediaId: id, in: 0.3, beats: 4, reframe: {} })), retime: [] };
        SQ.normalizeRetime(f); S.folders.push(f); S.sel = { kind: 'folder', id: f.id };
        const fl = SQ.layout().folders.find(x => x.f === f); SQ.assignIns(f, fl.startB);
      });
      SQ.mediaSel.clear(); SQ.render(); SQ.analyzeFolders();
    });
    $('btnAddToFolder').addEventListener('click', () => {
      const ids = [...SQ.mediaSel]; const f = S.sel && SQ.folder(S.sel.id);
      if (!ids.length || !f) return SQ.toast('Select clips and a group first');
      SQ.mutate('add to folder', () => { ids.forEach(id => f.cuts.push({ id: SQ.uid('c'), mediaId: id, in: 0.3, beats: 4, reframe: {} })); SQ.normalizeRetime(f); });
      SQ.mediaSel.clear(); SQ.render(); SQ.analyzeFolders();
    });
  }

  /* ---------- inspector ---------- */
  const fld = (label, html) => `<label class="field"><span>${label}</span>${html}</label>`;
  function retimeTable(f, selSub) {
    return `<table class="seg-table"><tr><th></th><th>Beats</th><th>Speed</th><th></th></tr>${f.retime.map((s, i) => `
      <tr ${i === selSub ? 'style="font-weight:600"' : ''}><td>${i + 1}</td>
      <td><input type="number" step="0.5" min="0.5" value="${Math.round(s.beats * 100) / 100}" data-rt-b="${i}"></td>
      <td><input type="number" step="5" min="5" max="1000" value="${s.speed}" data-rt-s="${i}"></td>
      <td><button class="small" data-rt-split="${i}" title="Split in half">÷2</button></td></tr>`).join('')}</table>`;
  }

  SQ.renderInspector = function (L) {
    const box = $('inspector'); const sel = S.sel;
    if (!sel) { box.innerHTML = '';
      return;
    }
    if (sel.kind === 'folder' || sel.kind === 'retime') {
      const fl = L.folders.find(x => x.f.id === sel.id); if (!fl) return;
      const f = fl.f;
      box.innerHTML = `<h4><span class="swatch" style="background:${f.color}"></span>${esc(f.name)}</h4>
        ${fld('Name', `<input id="iName" value="${esc(f.name)}">`)}
        <div class="note">${SQ.count(f.cuts.length, 'shot')} over ${SQ.count(SQ.folderBeats(f) / 4, 'bar')}</div>
        <div class="row gap"><button class="small" id="iLeft">Move earlier</button><button class="small" id="iRight">Move later</button><button class="small" id="iDel">Delete group</button></div>
        <h4 style="margin-top:8px">Speed</h4>
        <div class="row gap"><input id="iUni" type="number" step="5" value="${f.retime[0].speed}" style="width:70px"><button class="small" id="iUniBtn">Set whole group</button><button class="small" id="iDrop">Slow before the drop</button></div>
        ${sel.kind === 'retime' && f.retime[sel.sub] ? `<div class="note">Part ${sel.sub + 1}, ${Math.round(f.retime[sel.sub].beats * 100) / 100} beats</div>
          <div class="row gap">${[[10, 'Slow 10%'], [25, '25%'], [50, '50%'], [100, 'Normal'], [200, 'Fast 2×'], [400, '4×'], [800, '8×'], [2000, '20×']].map(([v, l]) => `<button class="small${f.retime[sel.sub].speed === v ? ' on' : ''}" data-sp="${v}">${l}</button>`).join('')}</div>
          <div class="row gap"><button class="small" id="iBlade">Split at playhead</button><button class="small" id="iMergeNext" ${sel.sub < f.retime.length - 1 ? '' : 'disabled'}>Merge with next</button></div>` : `<div class="row gap"><button class="small" id="iBlade">Split speed at playhead</button></div>`}
        ${retimeTable(f, sel.kind === 'retime' ? sel.sub : -1)}
        <div class="note">Cuts stay on the beat when speed changes.</div>
        <h4 style="margin-top:8px">Recut</h4>
        <div class="row gap"><select id="iUnit"><option value="0.5">Half beat</option><option value="1">1 beat</option><option value="2" selected>2 beats</option><option value="4">1 bar</option></select><button class="small" id="iUnitBtn">Apply</button></div>`;
      $('iName').onchange = (e) => SQ.mutate('rename', () => { f.name = e.target.value; });
      $('iLeft').onclick = () => SQ.applyOps([{ op: 'move_folder', folder: fl.index + 1, value: fl.index }]);
      $('iRight').onclick = () => SQ.applyOps([{ op: 'move_folder', folder: fl.index + 1, value: fl.index + 2 }]);
      $('iDel').onclick = () => SQ.mutate('del folder', () => { S.folders = S.folders.filter(x => x !== f); S.sel = null; });
      $('iUniBtn').onclick = () => SQ.applyOps([{ op: 'set_folder_speed', folder: fl.index + 1, value: +$('iUni').value }]);
      $('iDrop').onclick = () => { const r = SQ.applyOps([{ op: 'ramp_before_drop', value: 35 }]); if (!r) SQ.toast('The drop is outside this edit'); };
      $('iUnitBtn').onclick = () => SQ.applyOps([{ op: 'set_cut_unit', folder: fl.index + 1, value: +$('iUnit').value }]);
      box.querySelectorAll('[data-rt-b],[data-rt-s]').forEach(inp => inp.onchange = () => SQ.mutate('retime', () => {
        const i = +(inp.dataset.rtB ?? inp.dataset.rtS);
        if (inp.dataset.rtB != null) {
          // changing a segment length moves the boundary with the next segment
          const nb = Math.max(0.5, +inp.value), d = nb - f.retime[i].beats, nx = f.retime[i + 1];
          if (nx && nx.beats - d >= 0.5) { f.retime[i].beats = nb; nx.beats -= d; }
        } else f.retime[i].speed = Math.max(5, +inp.value);
        SQ.normalizeRetime(f); SQ.fitIns();
      }));
      box.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => SQ.mutate('segment speed', () => { f.retime[sel.sub].speed = +b.dataset.sp; SQ.fitIns(); }));
      $('iBlade').onclick = () => SQ.bladeSpeedHere();
      if ($('iMergeNext')) $('iMergeNext').onclick = () => SQ.mutate('merge speed', () => { const a = f.retime[sel.sub], n = f.retime[sel.sub + 1]; if (!n) return; a.beats += n.beats; f.retime.splice(sel.sub + 1, 1); SQ.fitIns(); });
      box.querySelectorAll('[data-rt-split]').forEach(b => b.onclick = () => SQ.mutate('split', () => {
        const i = +b.dataset.rtSplit, s = f.retime[i]; if (s.beats < 1) return;
        f.retime.splice(i, 1, { beats: s.beats / 2, speed: s.speed }, { beats: s.beats / 2, speed: s.speed });
      }));
      return;
    }
    if (sel.kind === 'cut') {
      const it = L.cuts.find(c => c.c.id === sel.id); if (!it) return;
      const c = it.c, r = S.project.ratio;
      box.innerHTML = `<h4>Shot ${it.gi + 1} <span class="muted small">${esc(it.f.name)}</span></h4>
        ${fld('Clip', `<select id="cMedia">${S.media.map(m => `<option value="${m.id}" ${m.id === c.mediaId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`)}
        ${fld('Clip start (s)', `<input id="cIn" type="number" step="0.05" min="0" value="${c.in}">`)}
        ${fld('Beats', `<input id="cBeats" type="number" step="0.5" min="0.5" value="${c.beats}">`)}
        ${fld(`Framing ${r}`, `<input id="cRef" type="range" min="-1" max="1" step="0.05" value="${(c.reframe && c.reframe[r]) || 0}">`)}
        ${fld('Clip sound', `<select id="cVol">${SQ.AUDIO_LEVELS.map(([v, l]) => `<option value="${v ?? ''}" ${(c.vol ?? null) === v ? 'selected' : ''}>${l}${v == null ? ` (${S.project.clipVol == null ? 'as recorded' : S.project.clipVol + 'dB'})` : ''}</option>`).join('')}</select>`)}
        <div class="note">Uses ${SQ.fmtS(it.srcLen)} of ${it.m ? SQ.fmtS(it.m.duration) : 'a missing clip'}
        ${it.short ? '<br><span class="warn-txt">This shot runs out of footage. Start earlier or slow it down.</span>' : ''}</div>
        ${(() => { const gr = SQ.gradeFor(it); return gr ? `<div class="note">Grade: ${esc(gr.g.name)}<br>Matched by ${{ tc: 'timecode', order: 'order and handles', full: 'full length' }[gr.mode]}</div>
          ${gr.mode !== 'tc' ? fld('Grade start', `<input id="cGOff" type="number" data-unit="s" step="0.0417" value="${+(gr.srcStart).toFixed(3)}" title="Where the graded file begins in the original, in seconds">`) : ''}
          <div class="row gap"><button class="small" id="cGDel">Remove grade</button></div>` : (it.m && it.m.grades && it.m.grades.length ? `<div class="note warn-txt">No graded file covers this shot.</div>` : ''); })()}
        <div class="row gap"><button class="small" id="cPrev">Swap with previous</button><button class="small" id="cNext">Swap with next</button><button class="small" id="cDel">Delete</button></div>`;
      const gr0 = SQ.gradeFor(it);
      if (gr0) {
        if ($('cGOff')) $('cGOff').onchange = (e) => SQ.mutate('grade start', () => { c.gradeFile = gr0.g.name; c.gradeSrcStart = +e.target.value; });
        $('cGDel').onclick = () => SQ.mutate('grade off', () => { if (gr0.mode === 'tc' || gr0.mode === 'full') it.m.grades = it.m.grades.filter(g => g !== gr0.g); delete c.gradeFile; delete c.gradeSrcStart; });
      }
      $('cMedia').onchange = (e) => SQ.mutate('media', () => { c.mediaId = e.target.value; SQ.fitIns(); });
      $('cIn').onchange = (e) => SQ.mutate('in', () => { c.in = Math.max(0, +e.target.value); c.inLocked = true; });
      $('cBeats').onchange = (e) => SQ.mutate('beats', () => { c.beats = Math.max(0.5, Math.round(+e.target.value * 2) / 2); SQ.normalizeRetime(it.f); });
      $('cRef').oninput = (e) => { c.reframe = c.reframe || {}; c.reframe[r] = +e.target.value; SQ.draw(); };
      $('cRef').onchange = () => SQ.mutate('reframe', () => {});
      $('cVol').onchange = (e) => SQ.mutate('cut audio', () => { if (e.target.value === '') delete c.vol; else c.vol = +e.target.value; });
      const swap = (d) => SQ.mutate('swap', () => { const a = it.f.cuts, i = it.cutIndex, j = i + d; if (j < 0 || j >= a.length) return; [a[i].mediaId, a[j].mediaId] = [a[j].mediaId, a[i].mediaId]; [a[i].in, a[j].in] = [a[j].in, a[i].in]; SQ.fitIns(); });
      $('cPrev').onclick = () => swap(-1); $('cNext').onclick = () => swap(1);
      $('cDel').onclick = () => SQ.mutate('del cut', () => { it.f.cuts.splice(it.cutIndex, 1); if (!it.f.cuts.length) S.folders = S.folders.filter(x => x !== it.f); SQ.normalizeRetime(it.f); S.sel = null; });
      return;
    }
    if (sel.kind === 'layer') {
      const ll = L.layers.find(x => x.l.id === sel.id); if (!ll) return;
      const l = ll.l, fx = l.fx = { ...SQ.FX_DEFAULT, ...(l.fx || {}) }, st = SQ.grid().startBeat || 0;
      const num = (k, label, unit, step, min, max) => fld(label, `<input type="number" data-fx="${k}" data-unit="${unit}" step="${step}" ${min != null ? `min="${min}"` : ''} ${max != null ? `max="${max}"` : ''} value="${fx[k]}">`);
      box.innerHTML = `<h4><span class="swatch" style="background:#8d9aa6"></span>${esc(l.name)}</h4>
        ${fld('Name', `<input id="lName" value="${esc(l.name)}">`)}
        <div class="field col"><span>Layer</span><select id="lOn" data-seg><option value="1" ${l.enabled ? 'selected' : ''}>On</option><option value="0" ${l.enabled ? '' : 'selected'}>Off</option></select></div>
        ${fld('Start beat', `<input id="lBeat" type="number" data-unit="" step="0.5" value="${l.beat - st}">`)}
        ${fld('Beats', `<input id="lLen" type="number" data-unit="" step="0.5" min="0.5" value="${l.beats}">`)}
        <h4 style="margin-top:6px">Move</h4>
        <div class="row gap">${Object.entries(SQ.FX_PRESETS).map(([k, p]) => `<button class="small" data-preset="${k}">${p.label}</button>`).join('')}</div>
        ${fld('Ease', `<input type="range" data-fx="ease" min="0" max="100" step="1" value="${fx.ease}" data-fmt="int">`)}
        ${num('s0', 'Scale from', '%', 1, 10, 400)}${num('s1', 'Scale to', '%', 1, 10, 400)}
        ${num('x0', 'X from', 'px', 5)}${num('y0', 'Y from', 'px', 5)}
        ${num('x1', 'X to', 'px', 5)}${num('y1', 'Y to', 'px', 5)}
        ${num('r0', 'Rotate from', '°', 0.5)}${num('r1', 'Rotate to', '°', 0.5)}
        ${num('delay', 'Start delay', 's', 0.1, 0)}${num('early', 'End early', 's', 0.1, 0)}
        <div class="note">Every shot under this layer moves together. In Final Cut Pro it opens as Transform keyframes.</div>
        <div class="row gap"><button class="small" id="lFit">Cover the whole edit</button><button class="small" id="lDel">Delete</button></div>`;
      $('lName').onchange = (e) => SQ.mutate('layer name', () => { l.name = e.target.value; });
      $('lOn').onchange = (e) => SQ.mutate('layer on', () => { l.enabled = e.target.value === '1'; });
      $('lBeat').onchange = (e) => SQ.mutate('layer beat', () => { l.beat = st + Math.round(+e.target.value * 2) / 2; });
      $('lLen').onchange = (e) => SQ.mutate('layer len', () => { l.beats = Math.max(0.5, +e.target.value); });
      box.querySelectorAll('[data-fx]').forEach(inp => {
        inp.oninput = () => { fx[inp.dataset.fx] = +inp.value; SQ.draw(); };
        inp.onchange = () => SQ.mutate('fx', () => { fx[inp.dataset.fx] = +inp.value; });
      });
      box.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => SQ.mutate('preset', () => { Object.assign(fx, SQ.FX_PRESETS[b.dataset.preset].fx); }));
      $('lFit').onclick = () => SQ.mutate('layer fit', () => { if (L.folders.length) { l.beat = L.folders[0].startB; l.beats = L.endB - L.folders[0].startB; } });
      $('lDel').onclick = () => SQ.mutate('del layer', () => { S.layers = S.layers.filter(x => x !== l); S.sel = null; });
      return;
    }
    if (sel.kind === 'text') {
      const tl = L.texts.find(x => x.t.id === sel.id); if (!tl) return;
      const t = tl.t, st = SQ.grid().startBeat || 0, rel = t.beat - st;
      const issue = (SQ._safeIssues || []).find(x => x.id === t.id);
      const lines = SQ.textLines(t);
      box.innerHTML = `<h4>Title ${S.texts.indexOf(t) + 1}</h4>
        <label class="field col"><span>Copy</span><textarea id="tText" rows="${Math.max(2, lines.length)}">${esc(String(t.text).split(/\s\/\s/).join('\n'))}</textarea></label>
        ${fld('Motion', `<select id="tStyle">${Object.entries(SQ.STYLES).map(([k, v]) => `<option value="${k}" ${t.style === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
        
        ${fld('Start beat', `<input id="tBeat" type="number" step="0.5" value="${rel}" title="Beats from the start of the edit">`)}
        ${fld('Beats', `<input id="tLen" type="number" step="0.5" min="0.5" value="${t.beats}">`)}
        ${fld(t.style === 'legal' ? 'Bottom edge' : 'Height', `<input id="tY" type="range" min="0.05" max="0.95" step="0.01" value="${t.y ?? (t.style === 'legal' ? SQ.safeRect().y1 : 0.5)}">`)}
        ${t.style === 'callout' ? `${fld('Anchor X', `<input id="tAx" type="range" min="0" max="1" step="0.01" value="${t.ax ?? 0.5}">`)}
          ${fld('Anchor Y', `<input id="tAy" type="range" min="0" max="1" step="0.01" value="${t.ay ?? 0.6}">`)}
          ${fld('Label side', `<select id="tSide"><option value="right" ${t.side !== 'left' ? 'selected' : ''}>Right</option><option value="left" ${t.side === 'left' ? 'selected' : ''}>Left</option></select>`)}` : ''}
        ${issue ? `<div class="note warn-txt">${esc(issue.msg)}. Move it or shorten a line.</div>` : ''}
        <div class="note">Bar ${Math.floor(rel / 4) + 1}, beat ${Math.floor(rel % 4) + 1}${t.alphaFile ? '<br>After Effects render: ' + esc(t.alphaFile) : ''}</div>
        <button class="small" id="tDel">Delete</button>`;
      $('tText').onchange = (e) => SQ.mutate('text', () => { t.text = e.target.value.split('\n').map(s => s.trim()).filter(Boolean).join(' / '); });
      if (t.style === 'callout') {
        $('tAx').oninput = (e) => { t.ax = +e.target.value; SQ.draw(); };
        $('tAy').oninput = (e) => { t.ay = +e.target.value; SQ.draw(); };
        $('tAx').onchange = $('tAy').onchange = () => SQ.mutate('callout anchor', () => {});
        $('tSide').onchange = (e) => SQ.mutate('side', () => { t.side = e.target.value; });
      }
      $('tBeat').onchange = (e) => SQ.mutate('text beat', () => { t.beat = st + Math.round(+e.target.value * 2) / 2; });
      $('tLen').onchange = (e) => SQ.mutate('text len', () => { t.beats = Math.max(0.5, +e.target.value); });
      $('tStyle').onchange = (e) => SQ.mutate('style', () => { t.style = e.target.value; });
      $('tY').oninput = (e) => { t.y = +e.target.value; SQ.draw(); };
      $('tY').onchange = () => SQ.mutate('text y', () => {});   // records undo + re-runs the safe-zone check
      $('tDel').onclick = () => SQ.mutate('del text', () => { S.texts = S.texts.filter(x => x !== t); S.sel = null; });
    }
  };

  SQ.initPanels = function () {
    bindLeft();
  };
})(window.SQ);
