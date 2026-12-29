/* Sequeno: the storyboard. One row per number: what the shot is, its clip, how long it holds, the words on it.
 * Every clip offers three moments to compare; the edit is laid out in the order of the board, on the beat.
 * S.board = [{id, no, what, copy, beats, mediaId, pick}] · a cut or title made from a row carries its id as .b */
(function (SQ) {
  'use strict';
  const S = SQ.S, $ = (id) => document.getElementById(id), esc = SQ.esc;
  const STEPS = [0.5, 1, 2, 3, 4, 6, 8, 12, 16];
  const near = (v) => STEPS.reduce((a, x) => (Math.abs(x - v) < Math.abs(a - v) ? x : a));
  const stem = (n) => String(n).replace(/\.[^.]+$/, '').toLowerCase().trim();
  const beatsText = (v) => (v === 1 ? '1 beat' : v + ' beats');
  S.board = [];

  /* ---------- reading pasted lines ----------
   * Columns from a sheet (tab or |), or plain sentences. Understood wherever they stand: a number, "2 beats", "1.5 s", a clip's file name, "quoted copy". */
  const LEN = /(\d+(?:\.\d+)?)\s*(beats?|박자|박|seconds?|secs?|s|초)(?![a-z가-힣])/i;
  function toBeats(m) {
    const n = +m[1]; if (/^(b|박)/i.test(m[2])) return near(n);
    const g = SQ.grid(), b0 = g.startBeat || 0; return near(SQ.timeBeat(SQ.beatTime(b0) + n) - b0);
  }
  SQ.readBoard = function (text) {
    const rows = []; let pos = SQ.grid().startBeat || 0;
    for (const raw of String(text || '').split(/\r?\n/)) {
      let line = raw.trim(); if (!line) continue;
      const r = { id: SQ.uid('b'), no: '', what: '', copy: '', beats: 0, mediaId: null, pick: null };
      const byName = (s) => S.media.find(m => stem(m.name) === stem(s));
      const cols = line.split(/\t|\|/).map(s => s.trim());
      if (cols.length > 1) {
        if (!rows.length && !/\d/.test(line)) continue;                                   // the heading row of a sheet
        const rest = [];
        cols.forEach((c, i) => {
          const q = /^["“”'‘](.+)["“”'’]$/.exec(c), n = /^(?:#|cut|shot|scene|컷|씬)?\s*(\d+(?:-\d+)?[a-z]?)\s*[.):]?$/i.exec(c), l = LEN.exec(c);
          if (!c) return; if (i === 0 && n) r.no = n[1]; else if (byName(c)) r.mediaId = byName(c).id; else if (l && l[0] === c) r.beats = toBeats(l);
          else if (n && !r.beats && +n[1] <= 16) r.beats = near(+n[1]); else if (q) r.copy = q[1]; else rest.push(c);
        });
        r.what = rest.shift() || ''; if (!r.copy) r.copy = rest.shift() || ''; if (rest.length) r.what += ', ' + rest.join(', ');
      } else {
        const n = /^(?:(#|cut|shot|scene|컷|씬)\s*)?(\d+(?:-\d+)?[a-z]?)(\s*[.):]|번|컷)?\s+(.+)$/i.exec(line);
        if (n && (n[1] || n[3] || +n[2] === rows.length + 1)) { r.no = n[2]; line = n[4]; }
        const q = /["“”](.+?)["“”]/.exec(line); if (q) { r.copy = q[1].trim(); line = line.replace(q[0], ' '); }
        const l = LEN.exec(line); if (l) { r.beats = toBeats(l); line = line.replace(l[0], ' '); }
        const m = S.media.find(x => line.toLowerCase().split(/[\s,]+/).some(w => stem(w) === stem(x.name))); if (m) { r.mediaId = m.id; line = line.split(/\s+/).filter(w => stem(w.replace(/,$/, '')) !== stem(m.name)).join(' '); }
        r.what = line.replace(/\s+/g, ' ').replace(/^[\s,.:-]+|[\s,:-]+$/g, '');
      }
      if (!r.beats) r.beats = near(SQ.unitAt(pos, S.brief.tempo || 1));                    // no length given: the song decides
      if (!r.no) r.no = String(rows.length + 1);
      pos += r.beats; rows.push(r);
    }
    return rows;
  };

  /* ---------- rows, cuts and moments ---------- */
  const linkOf = (r) => { for (const f of S.folders) { const i = f.cuts.findIndex(c => c.b === r.id); if (i >= 0) return { f, i, c: f.cuts[i] }; } return null; };
  const built = () => S.board.some(linkOf);
  function lengths() {                                                                      // seconds of source each row needs
    const L = SQ._L || SQ.layout(), out = new Map(); let b = SQ.grid().startBeat || 0;
    for (const r of S.board) { const it = L.cuts.find(x => x.c.b === r.id); out.set(r.id, it ? it.srcLen : SQ.beatTime(b + r.beats) - SQ.beatTime(b)); if (r.mediaId) b += r.beats; }
    return out;
  }
  const best = (ms) => Math.max(0, ms.findIndex(x => x.best));
  const chosen = (r, ms) => ms[Math.min(ms.length - 1, r.pick == null ? best(ms) : r.pick)];

  SQ.buildBoard = function () {
    const rows = S.board.filter(r => SQ.media(r.mediaId)); if (!rows.length) return 0;
    const len = lengths(), start = SQ.grid().startBeat || 0, texts = []; let b = start;
    const total = rows.reduce((a, r) => a + r.beats, 0);
    const cuts = rows.map((r, i) => {
      const m = SQ.media(r.mediaId), pos = SQ.beatTime(b + r.beats) - SQ.beatTime(b), at = chosen(r, SQ.moments(m, pos)).t;
      if (r.copy) {
        let room = r.beats; for (let k = i + 1; k < rows.length && !rows[k].copy; k++) room += rows[k].beats;    // a short shot's title may run on, never into the next one
        texts.push({ id: SQ.uid('t'), b: r.id, text: r.copy, beat: b, beats: Math.max(r.beats, Math.min(4, room)), style: SQ.defaultStyle(r.copy), y: SQ.defaultTextY(), alphaFile: null });
      }
      b += r.beats; return { id: SQ.uid('c'), b: r.id, mediaId: m.id, in: at, inLocked: true, beats: r.beats, reframe: {} };
    });
    SQ.mutate('storyboard', () => {
      S.folders = [{ id: SQ.uid('f'), name: 'Storyboard', color: SQ.FOLDER_COLORS[0], cuts, retime: [{ beats: total, speed: 100 }] }];
      S.texts = texts; S.layers = []; S.sel = null; S.selCuts = [];
    });
    SQ.seek(SQ._L.start); SQ.zoomFit();
    return cuts.length;
  };

  // a change on the board reaches the shot it made
  function refit(r) {
    const k = linkOf(r), m = SQ.media(r.mediaId); if (!k || !m) return; k.c.mediaId = m.id;
    const it = SQ.layout().cuts.find(x => x.c === k.c); k.c.in = chosen(r, SQ.moments(m, it.srcLen)).t; k.c.inLocked = true;
  }
  const show = (r) => { const it = SQ._L.cuts.find(x => x.c.b === r.id); if (it) { SQ.pause(); SQ.seek(it.start + 0.001); } };
  function setBeats(r, v) {
    SQ.mutate('storyboard length', () => {
      const k = linkOf(r);
      if (k) {
        const it = SQ.layout().cuts.find(x => x.c === k.c), d = v - k.c.beats, end = it.endB, own = S.texts.find(t => t.b === r.id);
        if (own && Math.abs(own.beats - k.c.beats) < 1e-6) own.beats = v;
        S.texts.forEach(t => { if (t.beat >= end - 1e-6) t.beat += d; });
        k.c.beats = v; k.f.retime.length === 1 ? (k.f.retime = [{ beats: SQ.folderBeats(k.f), speed: k.f.retime[0].speed }]) : SQ.normalizeRetime(k.f);
      }
      r.beats = v; refit(r);
    });
  }
  function setClip(r, id) { SQ.mutate('storyboard clip', () => { r.mediaId = id; r.pick = null; refit(r); }); show(r); }
  function setText(r, key, v) {
    SQ.mutate('storyboard text', () => {
      r[key] = v; if (key !== 'copy') return; const t = S.texts.find(x => x.b === r.id), k = linkOf(r);
      if (t && v) t.text = v; else if (t) S.texts = S.texts.filter(x => x !== t);
      else if (v && k) { const it = SQ.layout().cuts.find(x => x.c === k.c); S.texts.push({ id: SQ.uid('t'), b: r.id, text: v, beat: it.startB, beats: Math.max(2, r.beats), style: SQ.defaultStyle(v), y: SQ.defaultTextY(), alphaFile: null }); S.texts.sort((a, b) => a.beat - b.beat); }
    });
  }

  /* ---------- frames for the three moments ---------- */
  const stills = new Map(), asked = new Set(), scanning = new Set(); let queue = Promise.resolve();
  function still(m, t) {
    const key = m.id + '@' + t.toFixed(2); if (stills.has(key)) return stills.get(key);
    if (!m.url || asked.has(key)) return null; asked.add(key);
    queue = queue.then(() => new Promise((res) => {
      const v = document.createElement('video'), stop = setTimeout(res, 5000), end = () => { clearTimeout(stop); v.removeAttribute('src'); v.load(); res(); };
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = m.url; v.onerror = () => { asked.delete(key); clearTimeout(stop); res(); };
      v.onloadeddata = () => { v.currentTime = Math.min(m.duration - 0.05, t); };
      v.onseeked = () => {
        const c = document.createElement('canvas'), k = 300 / Math.max(v.videoWidth, v.videoHeight, 1); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); stills.set(key, c.toDataURL('image/jpeg', 0.8)); document.querySelectorAll(`.mo[data-k="${CSS.escape(key)}"]`).forEach(e => { e.style.backgroundImage = `url(${stills.get(key)})`; }); } catch (e) { /* no picture: the time still tells */ }
        end();
      };
    }));
    return null;
  }
  // own clips are scanned for steady parts once; until then their three places stay empty
  function ready(m) {
    if (!m.url || m.synthetic || m.motion || !(m.duration > 1.5) || scanning.has(m.id + '!')) return true;
    if (!scanning.has(m.id)) { scanning.add(m.id); SQ.analyzeMotion(m).then(() => { scanning.add(m.id + '!'); S.board.filter(r => r.mediaId === m.id && r.pick == null).forEach(refit); SQ.render(); }); }
    return false;
  }

  /* ---------- the panel ---------- */
  let pasting = false, forRow = null;
  const HINT = '1 | Drop falls on the fingertip | 4 beats | Skin, / but softer\n2 | Cream, close up | 2 beats\n3 | Dropper over the palm | 3 s | One drop / is enough';
  function rowHTML(r, len) {
    const m = SQ.media(r.mediaId), k = linkOf(r); let mos;
    if (!m) mos = '<button type="button" class="mo-none" data-a="clip">Choose a clip</button>';
    else if (!ready(m)) mos = '<span class="mo wait"></span>'.repeat(3);
    else {
      const ms = SQ.moments(m, len), on = k ? ms.findIndex(x => Math.abs(x.t - k.c.in) < 0.03) : ms.indexOf(chosen(r, ms));
      mos = ms.map((x, i) => { const t = x.t + Math.min(len / 2, 0.6), key = m.id + '@' + t.toFixed(2), im = still(m, t); return `<button type="button" class="mo${i === on ? ' on' : ''}" data-a="pick" data-i="${i}" data-t="${x.t}" data-k="${esc(key)}" aria-pressed="${i === on}" aria-label="Start at ${x.t.toFixed(1)} seconds"${im ? ` style="background-image:url(${im})"` : ''}><span>${x.t.toFixed(1)} s</span></button>`; }).join('') + (ms.length === 1 ? '<small class="mo-note">Only one part is long enough</small>' : '');
    }
    const short = m && len > m.duration + 0.02;
    return `<li class="b-row${m ? '' : ' empty'}" data-id="${r.id}"><button type="button" class="b-no" data-a="show" aria-label="Show shot ${esc(r.no)}">${esc(r.no)}</button>` +
      `<div class="b-t"><input data-f="what" value="${esc(r.what)}" placeholder="What the shot shows" aria-label="Shot ${esc(r.no)}"><input data-f="copy" value="${esc(r.copy)}" placeholder="Words on screen" aria-label="Words on shot ${esc(r.no)}">` +
      `<div class="b-c">${m ? `<button type="button" class="text-btn" data-a="clip" title="Change the clip">${esc(m.name.replace(/\.[^.]+$/, ''))}</button>` : ''}<button type="button" class="text-btn b-x" data-a="del" aria-label="Remove shot ${esc(r.no)}">Remove</button></div></div>` +
      `<div class="mos" data-m="${m ? m.id : ''}" data-len="${len}">${mos}</div>` +
      `<div class="b-l"><button type="button" data-a="less" aria-label="Shorter">−</button><output>${beatsText(r.beats)}</output><button type="button" data-a="more" aria-label="Longer">+</button><small class="${short ? 'warn-txt' : ''}">${short ? 'Clip is too short' : len.toFixed(1) + ' s'}</small></div></li>`;
  }
  SQ.renderBoard = function () {
    const box = $('board'), open = $('app').classList.contains('boarding'); if (!open) return;
    const paste = pasting || !S.board.length, ae = document.activeElement, host = ae && ae.closest && ae.closest('.b-row');
    const keep = host && box.contains(ae) ? { id: host.dataset.id, f: ae.dataset.f, a: ae.dataset.a, i: ae.dataset.i, v: ae.value, s: ae.selectionStart, e: ae.selectionEnd } : null;
    $('boardPaste').hidden = !paste; $('boardList').hidden = paste; $('btnPaste').hidden = paste; $('btnBuild').hidden = paste;
    $('btnPasteBack').hidden = !S.board.length;
    if (paste) { $('boardSum').textContent = ''; return; }
    const len = lengths(), have = S.board.filter(r => SQ.media(r.mediaId)), sec = have.reduce((a, r) => a + len.get(r.id), 0), miss = S.board.length - have.length;
    $('boardSum').textContent = `${SQ.count(S.board.length, 'shot')}, ${sec.toFixed(1)} s` + (miss ? `, ${miss} without a clip` : '');
    $('btnBuild').disabled = !have.length; $('btnBuild').textContent = built() ? 'Build again' : 'Build the edit';
    stopLoops(); $('boardList').innerHTML = S.board.map(r => rowHTML(r, len.get(r.id))).join('') + '<li class="b-add"><button type="button" class="text-btn" data-add>Add a shot</button></li>';
    if (keep) {
      const el = box.querySelector(`.b-row[data-id="${keep.id}"] ` + (keep.f ? `[data-f="${keep.f}"]` : `[data-a="${keep.a}"]${keep.i != null ? `[data-i="${keep.i}"]` : ''}`));
      if (el) { el.focus({ preventScroll: true }); if (keep.f) { el.value = keep.v; try { el.setSelectionRange(keep.s, keep.e); } catch (e) { /* not a text field */ } } }
    }
    markShot();
  };
  // the row of the shot on screen
  function markShot() { const it = SQ._L && SQ._L.cuts.find(x => S.playhead >= x.start && S.playhead < x.end), id = it && it.c.b; document.querySelectorAll('#boardList .b-row').forEach(e => e.classList.toggle('now', e.dataset.id === id)); }
  SQ.markBoard = () => { if ($('app').classList.contains('boarding')) markShot(); };

  SQ.openBoard = function (on) {
    const app = $('app'); on = on == null ? !app.classList.contains('boarding') : on; app.classList.toggle('boarding', on); $('board').hidden = !on; $('btnBoard').setAttribute('aria-pressed', on);
    if (!on) { stopLoops(); return; }
    pasting = false; SQ.renderBoard(); if (!S.board.length) $('boardText').focus();
  };

  /* ---------- compare: pointing at a row plays its three moments together ---------- */
  let loops = [], loopRow = null;
  function stopLoops() { loops.forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); }); loops = []; loopRow = null; }
  function startLoops(mos) {
    if (loopRow === mos) return; stopLoops(); const m = SQ.media(mos.dataset.m), len = Math.max(0.4, +mos.dataset.len);
    if (!m || !m.url || SQ.isPlaying() || matchMedia('(prefers-reduced-motion: reduce)').matches) return; loopRow = mos;
    mos.querySelectorAll('.mo[data-t]').forEach((el) => {
      const v = document.createElement('video'), t = +el.dataset.t, z = Math.min(m.duration - 0.05, t + len); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = m.url;
      v.onloadedmetadata = () => { v.currentTime = t; }; v.onseeked = () => { v.classList.add('on'); const p = v.play(); if (p) p.catch(() => {}); };
      v.ontimeupdate = () => { if (v.currentTime >= z || v.ended) v.currentTime = t; }; v.onended = () => { v.currentTime = t; };
      el.prepend(v); loops.push(v);
    });
  }

  function openPicker(r) {
    forRow = r.id; $('pickTitle').textContent = `Clip for shot ${r.no}`;
    $('pickList').innerHTML = S.media.map(m => `<button type="button" data-id="${m.id}" class="${m.id === r.mediaId ? 'on' : ''}"><i style="${m.thumb ? `background-image:url(${m.thumb})` : ''}"></i><span>${esc(m.name.replace(/\.[^.]+$/, ''))}</span></button>`).join('');
    if (!$('pickDlg').open) $('pickDlg').showModal();
  }
  // several files at once fill this row and the empty ones after it
  async function take(files, r) {
    const vids = [...files].filter(f => /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm)$/i.test(f.name)); if (!vids.length) return SQ.toast('Drop video files here');
    const added = await SQ.addVideos(vids); if (!added.length) return;
    const from = r ? S.board.indexOf(S.board.find(x => x.id === r)) : 0, spots = S.board.slice(Math.max(0, from)).filter((x, i) => (r && i === 0) || !SQ.media(x.mediaId));
    SQ.mutate('storyboard clip', () => added.slice(0, spots.length).forEach((m, i) => { spots[i].mediaId = m.id; spots[i].pick = null; refit(spots[i]); }));
  }

  SQ.initBoard = function () {
    const box = $('board'), rowOf = (e) => { const el = e.target.closest('.b-row'); return el && S.board.find(r => r.id === el.dataset.id); };
    $('boardText').placeholder = HINT;
    $('btnBoard').onclick = () => SQ.openBoard(); $('briefBoard').onclick = () => { SQ.closePanel(); SQ.openBoard(true); }; $('boardClose').onclick = () => SQ.openBoard(false);
    $('btnPaste').onclick = () => { pasting = true; $('boardText').value = S.board.map(r => { const m = SQ.media(r.mediaId); return [r.no, r.what, beatsText(r.beats), r.copy ? `"${r.copy}"` : '', m ? m.name.replace(/\.[^.]+$/, '') : ''].filter(Boolean).join(' | '); }).join('\n'); SQ.renderBoard(); $('boardText').focus(); };
    $('btnPasteBack').onclick = () => { pasting = false; SQ.renderBoard(); };
    $('btnRead').onclick = () => {
      const rows = SQ.readBoard($('boardText').value); if (!rows.length) return SQ.toast('Write one shot per line');
      SQ.mutate('storyboard', () => {
        const old = S.board.slice(); pasting = false;                                      // a line that is still there keeps its clip, moment and shot
        S.board = rows.map(r => { const i = old.findIndex(o => o.no === r.no && o.what === r.what); if (i < 0) return r; const o = old.splice(i, 1)[0]; return { ...r, id: o.id, mediaId: r.mediaId || o.mediaId, pick: r.mediaId && r.mediaId !== o.mediaId ? null : o.pick }; });
      });
    };
    const addRow = () => { const last = S.board[S.board.length - 1]; SQ.mutate('storyboard row', () => S.board.push({ id: SQ.uid('b'), no: String((parseInt(last && last.no, 10) || S.board.length) + 1), what: '', copy: '', beats: 2, mediaId: null, pick: null })); const l = $('boardList'); l.scrollTop = l.scrollHeight; [...l.querySelectorAll('.b-row')].pop().querySelector('input').focus({ preventScroll: true }); };
    $('btnBuild').onclick = () => { const had = S.folders.length && !built(), n = SQ.buildBoard(), miss = S.board.length - n; SQ.toast(`${SQ.count(n, 'shot')} laid out` + (miss ? `, ${miss} left out without a clip` : '') + (had ? '. Undo brings the last edit back.' : ''), 3200); };
    $('boardList').addEventListener('click', (e) => {
      if (e.target.closest('[data-add]')) return addRow();
      const b = e.target.closest('[data-a]'), r = rowOf(e); if (!b || !r) return; const a = b.dataset.a;
      if (a === 'clip') openPicker(r); else if (a === 'show') show(r);
      else if (a === 'pick') { SQ.mutate('storyboard moment', () => { r.pick = +b.dataset.i; refit(r); }); show(r); }
      else if (a === 'less' || a === 'more') { const i = STEPS.indexOf(near(r.beats)) + (a === 'more' ? 1 : -1); if (STEPS[i]) setBeats(r, STEPS[i]); }
      else if (a === 'del') SQ.mutate('storyboard row', () => { S.board = S.board.filter(x => x !== r); });
    });
    $('boardList').addEventListener('change', (e) => { const r = rowOf(e), f = e.target.dataset.f; if (r && f && r[f] !== e.target.value.trim()) { const v = e.target.value.trim(); setTimeout(() => setText(r, f, v)); } });   // after focus has moved on
    $('boardList').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.f) e.target.blur(); });
    $('boardList').addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const m = e.target.closest('.mos'); if (m) startLoops(m); else stopLoops(); });
    $('boardList').addEventListener('pointerleave', stopLoops);
    $('pickList').onclick = (e) => { const b = e.target.closest('[data-id]'), r = S.board.find(x => x.id === forRow); if (!b || !r) return; $('pickDlg').close(); setClip(r, b.dataset.id); };
    $('pickFile').onchange = async (e) => { const f = [...e.target.files]; e.target.value = ''; $('pickDlg').close(); await take(f, forRow); };
    // files dropped from the Finder: on a row they land there, anywhere else they must not replace the page
    const files = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const mark = (el) => box.querySelectorAll('.b-row').forEach(x => x.classList.toggle('over', x === el));
    window.addEventListener('dragover', (e) => { if (!files(e)) return; e.preventDefault(); mark(e.target.closest && e.target.closest('.b-row')); });
    window.addEventListener('drop', (e) => { if (!files(e)) return; e.preventDefault(); mark(null); const r = rowOf(e); if (S.board.length && box.contains(e.target)) take(e.dataTransfer.files, r && r.id); else SQ.addVideos([...e.dataTransfer.files].filter(f => /^video\//.test(f.type))); });
  };
})(window.SQ);
