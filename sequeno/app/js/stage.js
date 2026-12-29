/* Sequeno: the first screen (a film playing over its own cuts), and the panel tabs. */
(function (SQ) {
  'use strict';
  const S = SQ.S, $ = (id) => document.getElementById(id);
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)'), phone = window.matchMedia('(max-width: 760px)');

  /* ---------- first screen: a 16-beat edit, playing ----------
   * [shot, beats, title]. The film, the strip and the beat dots all read the same clock, so a cut can only land on a beat. */
  const BEAT = 60 / 115;
  const EDIT = [['07_dropper', 4, 'One drop\nis enough'], ['01_drop', 1], ['02_cream', 1], ['04_swatch', 1], ['06_tube', 1], ['09_squeeze', 2], ['12_skin', 1], ['11_apply', 1], ['13_close', 4, 'Halvine\nOut in spring']];
  const BEATS = EDIT.reduce((a, e) => a + e[1], 0);
  let reel = [], cells = [], dots = [], line, cap, t0 = 0, cur = -1;
  const roll = (v) => { if (!v.src) return; v.currentTime = 0; const p = v.play(); if (p) p.catch(() => {}); };
  function show(k) {
    if (k === cur) return; const old = reel[cur]; cur = k;
    reel.forEach((v, i) => v.classList.toggle('on', i === k)); cells.forEach((c, i) => c.classList.toggle('on', i === k)); cap.textContent = EDIT[k][2] || '';
    if (calm.matches) return;
    roll(reel[k]); if (old) old.pause();
  }
  function tick(now) {
    if (!$('app').classList.contains('no-media')) { reel.forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); }); return; }
    const b = ((now - t0) / 1000 / BEAT) % BEATS; let k = 0, s = 0; while (k < EDIT.length - 1 && b >= s + EDIT[k][1]) s += EDIT[k++][1];
    show(k); line.style.transform = `translateX(${b / BEATS * 100}%)`; const d = Math.floor(b); dots.forEach((x, i) => x.classList.toggle('on', i === d));
    requestAnimationFrame(tick);
  }
  SQ.initStage = function () {
    $('reel').innerHTML = EDIT.map(([f]) => `<video poster="demo/${f}.jpg?c=3" muted playsinline></video>`).join('') + '<b></b>';
    const st = $('strip'); st.querySelector('.cells').innerHTML = EDIT.map(([f, n]) => `<i style="flex:${n};background-image:url(demo/${f}.jpg?c=3)"></i>`).join(''); st.querySelector('.dots').innerHTML = '<i></i>'.repeat(BEATS);
    reel = [...$('reel').querySelectorAll('video')]; reel.forEach((v, i) => { v.muted = true; SQ.film(`demo/${EDIT[i][0]}.mp4?c=3`).then(u => { if (!$('app').classList.contains('no-media')) return; v.src = u; if (i === cur && !calm.matches) roll(v); }); }); cells = [...st.querySelectorAll('.cells i')]; dots = [...st.querySelectorAll('.dots i')]; line = st.querySelector('u'); cap = $('reel').querySelector('b');
    if (calm.matches) show(0); else requestAnimationFrame((t) => { t0 = t; tick(t); });
  };
  SQ.leaveHero = () => new Promise(res => { if (calm.matches) return res(); $('hero').classList.add('leaving'); setTimeout(res, 400); });

  /* ---------- panel tabs ----------
   * Wide desk: the panel sits beside the shot. 'tight': they share the space and Shot becomes a tab. Phone: tabs open a sheet. */
  let last = 'clips';
  SQ.openPanel = function (name) {
    const app = $('app'), dr = $('drawer');
    if (phone.matches && app.dataset.tab === name) name = '';
    if (name && name !== 'shot') last = name;
    app.dataset.tab = name || ''; dr.hidden = !name || name === 'shot';
    document.querySelectorAll('#rail [data-panel]').forEach(b => { const on = b.dataset.panel === name; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    dr.querySelectorAll('section').forEach(s => { s.hidden = s.dataset.panel !== name; });
  };
  SQ.closePanel = () => { if (phone.matches) SQ.openPanel(''); };
  SQ.showShot = () => { if ($('app').classList.contains('tight')) { if ($('app').dataset.tab !== 'shot') SQ.openPanel('shot'); } };
  SQ.fitDesk = function () {
    const app = $('app'), tight = phone.matches || $('desk').clientWidth < 700; app.classList.toggle('tight', tight);
    if (!phone.matches && (!app.dataset.tab || (!tight && app.dataset.tab === 'shot'))) SQ.openPanel(last);
  };
})(window.SQ);
