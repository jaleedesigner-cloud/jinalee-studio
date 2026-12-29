/* Sequeno — reusable UI components (design guideline §3).
 *   SQ.ui.slider(input)      range input → filled track (#2C2C30 / cyan) + value pill
 *   SQ.ui.stepper(input)     number input → dark pill  [−] value unit [+]
 *   SQ.ui.segmented(select)  <select data-seg> → segmented control (active = inverted)
 *   SQ.ui.collapsible(root)  .sec[data-collapse] → collapsible panel, state remembered per viewer
 *   SQ.ui.enhance(root)      apply all of the above inside root (idempotent)
 */
(function (SQ) {
  'use strict';
  const ui = {};

  function fmt(inp) {
    const v = +inp.value, max = +inp.max, min = +inp.min;
    if (inp.dataset.fmt === 'pct' || (max <= 1 && min >= -1)) return Math.round(v * 100) + (min < 0 ? '' : '%');
    return String(Math.round(v * 100) / 100);
  }
  ui.slider = function (inp) {
    if (inp.dataset.sq) return; inp.dataset.sq = '1';
    inp.classList.add('sq-slider');
    const row = document.createElement('span'); row.className = 'sq-slider-row';
    const pill = document.createElement('span'); pill.className = 'sq-pill';
    inp.replaceWith(row); row.append(inp, pill);
    const sync = () => {
      const p = ((+inp.value - +inp.min) / ((+inp.max - +inp.min) || 1)) * 100;
      inp.style.setProperty('--p', p + '%'); pill.textContent = fmt(inp);
    };
    inp.addEventListener('input', sync); inp.addEventListener('sq-sync', sync); sync();
  };

  function unitOf(inp) {
    if (inp.dataset.unit != null) return inp.dataset.unit;
    const label = (inp.closest('label') || {}).textContent || '';
    if (/beats/i.test(label)) return '';
    if (/%/.test(label) || inp.dataset.rtS != null) return '%';
    if (/\(s\)/.test(label)) return 's';
    if (inp.dataset.rtB != null) return '';
    return '';
  }
  ui.stepper = function (inp) {
    if (inp.dataset.sq) return; inp.dataset.sq = '1';
    const wrap = document.createElement('span'); wrap.className = 'sq-stepper';
    const dec = document.createElement('button'); dec.type = 'button'; dec.textContent = '−'; dec.setAttribute('aria-label', 'Decrease');
    const inc = document.createElement('button'); inc.type = 'button'; inc.textContent = '+'; inc.setAttribute('aria-label', 'Increase');
    const unit = document.createElement('span'); unit.className = 'unit'; unit.textContent = unitOf(inp);
    inp.replaceWith(wrap); wrap.append(dec, inp, unit, inc);
    const bump = (d) => (e) => {
      e.preventDefault();
      try { d > 0 ? inp.stepUp() : inp.stepDown(); } catch (_) { inp.value = (+inp.value || 0) + d * (+inp.step || 1); }
      inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
    };
    dec.addEventListener('click', bump(-1)); inc.addEventListener('click', bump(1));
  };

  // Keeps the <select> as the source of truth (other code reads/writes it) and mirrors it.
  ui.segmented = function (sel) {
    if (sel.dataset.sq) return; sel.dataset.sq = '1';
    const seg = document.createElement('div'); seg.className = 'sq-seg'; seg.setAttribute('role', 'radiogroup');
    const draw = () => {
      seg.innerHTML = [...sel.options].map(o => `<button type="button" role="radio" aria-checked="${o.value === sel.value}" class="${o.value === sel.value ? 'on' : ''}" data-v="${SQ.esc(o.value)}">${SQ.esc(o.dataset.short || o.textContent)}</button>`).join('');
    };
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      sel.value = b.dataset.v; sel.dispatchEvent(new Event('change', { bubbles: true })); draw();
    });
    sel.addEventListener('change', draw);
    sel.hidden = true; sel.after(seg); draw();
    // re-sync when code changes the value programmatically
    ui._segs.push({ sel, draw, last: sel.value });
  };
  ui._segs = [];
  ui.syncSegments = () => ui._segs.forEach(s => { if (s.sel.value !== s.last) { s.last = s.sel.value; s.draw(); } });

  const KEY = 'sq_collapsed';
  const readState = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { return {}; } };
  const writeState = (o) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (_) { /* storage unavailable */ } };
  ui.collapsible = function (root = document) {
    const st = readState();
    root.querySelectorAll('.sec[data-collapse]').forEach(sec => {
      if (sec.dataset.sq) return; sec.dataset.sq = '1';
      const k = sec.dataset.collapse, title = sec.querySelector('.sec-title');
      if (st[k]) sec.classList.add('collapsed');
      title.setAttribute('aria-expanded', String(!st[k]));
      title.addEventListener('click', () => {
        const c = sec.classList.toggle('collapsed'); title.setAttribute('aria-expanded', String(!c));
        const s = readState(); s[k] = c; writeState(s);
      });
    });
  };

  ui.enhance = function (root = document) {
    root.querySelectorAll('input[type=range]').forEach(ui.slider);
    root.querySelectorAll('input[type=number]').forEach(ui.stepper);
    root.querySelectorAll('select[data-seg]').forEach(ui.segmented);
    ui.collapsible(root);
  };
  SQ.ui = ui;
})(window.SQ);
