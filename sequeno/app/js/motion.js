/* Sequeno — text motion templates + platform safe zones.
 * One definition is shared by the viewer (canvas) and the After Effects export,
 * so what you see in Sequeno is what AE builds.
 *
 * Templates:
 *   rise     letters rise from behind a mask, each line a little later
 *   countup  rise, and the number counts up to its value, slowing down
 *   callout  a crosshair, a leader line, then the label
 *   legal    small print, left aligned, fades in
 *   kinetic / title / caption  plain styles
 * Every template fades out as one block in its last 0.25 s.
 */
(function (SQ) {
  'use strict';

  const T = {
    stagger: 0.028,   // s between characters
    charDur: 0.32,    // s for one character to rise
    lineGap: 0.12,    // s between lines
    countDur: 0.75,   // s for the count-up
    exit: 0.25,       // s block fade-out
    calloutLine: 0.4, // s to draw the leader line
  };
  const SIZE = { S: 0.036, L: 0.056, XL: 0.106, legal: 0.017 };      // × unit
  const WEIGHT = { S: 500, L: 700, XL: 500, legal: 400 };
  const FONT = { 400: 'Pretendard-Regular', 500: 'Pretendard-Medium', 700: 'Pretendard-Bold' };
  const LEAD = 1.32;
  SQ.MOTION = { T, SIZE, WEIGHT, FONT };

  SQ.STYLES = {
    rise: 'Masked rise',
    countup: 'Count up',
    callout: 'Callout',
    legal: 'Disclaimer',
    kinetic: 'Kinetic',
    title: 'Title',
    caption: 'Caption box',
  };

  // copy with a number (17.8%, 72시간 …) counts up; everything else rises
  SQ.defaultStyle = (text) => (/\d/.test(text) && /%|배|시간|위|만|개|명|일/.test(text) ? 'countup' : 'rise');
  // vertical formats: upper third inside the safe zone; landscape: centre
  SQ.defaultTextY = () => (['9:16', '4:5'].includes(SQ.S.project.ratio) ? 0.215 : 0.5);

  // size unit: frame width, but never wider than a 3:4 slice of the height (keeps 16:9 sane)
  SQ.unit = (W, H) => Math.min(W, H * 0.75);
  const ease3 = (p) => 1 - Math.pow(1 - p, 3);
  const easeExpo = (p) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p));
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  SQ.ease3 = ease3; SQ.easeExpo = easeExpo;

  const NUM_RE = /(\d+(?:\.\d+)?)/;

  /* ---------- structure: text → lines → runs ---------- */
  // Lines are split by newline or " / ". Default sizes:
  // 1 line → L · 2 lines → S,L · 3+ lines → S,L,…,S. A count-up line keeps L but its number is XL.
  SQ.textLines = function (tt) {
    const raw = String(tt.text || '').split(/\n|\s\/\s/).map(s => s.trim()).filter(Boolean);
    const n = raw.length || 1;
    const poster = tt.style === 'rise' && n <= 2 && raw.every(l => l.length <= 14 && !/[ㄱ-힣]/.test(l));   // a few short words: set them large
    const auto = (i) => (poster ? 'XL' : tt.style === 'legal' ? 'legal' : tt.style === 'callout' ? 'S' : n === 1 ? 'L' : i === 0 ? 'S' : i === n - 1 && n >= 3 ? 'S' : 'L');
    let countLine = -1;
    if (tt.style === 'countup') {
      // the claim number: one followed by a unit (17.8%, 4.7배, 72시간…); else the last line with a number
      countLine = raw.findIndex(l => /\d+(?:\.\d+)?\s*(%|배|시간|만|위|개|명|일|p)/i.test(l));
      if (countLine < 0) for (let i = raw.length - 1; i >= 0; i--) if (NUM_RE.test(raw[i])) { countLine = i; break; }
    }
    return raw.map((text, i) => {
      const size = (tt.sizes && tt.sizes[i]) || (i === countLine ? 'L' : auto(i));
      const runs = [];
      if (i === countLine) {
        const m = /(\d+(?:\.\d+)?)(?=\s*(%|배|시간|만|위|개|명|일|p))/i.exec(text) || NUM_RE.exec(text);
        if (m.index) runs.push({ text: text.slice(0, m.index), size });
        runs.push({ text: m[1], size: 'XL', count: { target: parseFloat(m[1]), dec: (m[1].split('.')[1] || '').length } });
        if (m.index + m[1].length < text.length) runs.push({ text: text.slice(m.index + m[1].length), size });
      } else runs.push({ text, size });
      return { text, size, runs, count: i === countLine };
    });
  };

  // Layout in pixels for a frame W×H. Returns lines with baselines and per-char x.
  const mctx = document.createElement('canvas').getContext('2d');
  const fontOf = (size, u) => `${WEIGHT[size]} ${SIZE[size] * u}px "Pretendard Variable", Pretendard, sans-serif`;
  SQ.layoutText = function (tt, W, H) {
    const u = SQ.unit(W, H), lines = SQ.textLines(tt);
    const align = tt.style === 'legal' ? 'left' : 'center';
    let y = 0;
    for (const ln of lines) {
      const big = Math.max(...ln.runs.map(r => SIZE[r.size])) * u;
      ln.px = big; ln.top = y; ln.base = y + big * 0.86; y += big * (ln.lead = ln.size === 'XL' ? 1.12 : LEAD);
      let x = 0; ln.chars = [];
      for (const r of ln.runs) {
        mctx.font = fontOf(r.size, u);
        for (const ch of Array.from(r.text)) { const w = mctx.measureText(ch).width; ln.chars.push({ ch, x, w, size: r.size, run: r }); x += w; }
      }
      ln.width = x;
    }
    const blockH = y - (lines.length ? lines[lines.length - 1].px * (lines[lines.length - 1].lead - 1) : 0);
    const safe = SQ.safeRect(W, H);
    const cy = (tt.y ?? 0.5) * H;
    let top = cy - blockH / 2;
    if (tt.style === 'legal') top = (tt.y != null ? tt.y * H : safe.y1 * H) - blockH;   // legal: y = bottom of block
    const left = tt.style === 'legal' ? safe.x0 * W + u * 0.01 : null;
    if (tt.style === 'callout') {
      // label sits beside and above the anchor; y (if set) is the label's centre
      const ax = (tt.ax ?? 0.5) * W, ay = (tt.ay ?? 0.6) * H;
      top = (tt.y != null ? tt.y * H : ay - H * 0.1) - blockH / 2;
      const right = (tt.side || 'right') === 'right', maxW = Math.max(...lines.map(l => l.width));
      for (const ln of lines) { ln.x0 = right ? ax + u * 0.08 : ax - u * 0.08 - maxW; ln.top += top; ln.base += top; }
    } else for (const ln of lines) { ln.x0 = align === 'left' ? left : (W - ln.width) / 2; ln.top += top; ln.base += top; }
    const x0 = Math.min(...lines.map(l => l.x0)), x1 = Math.max(...lines.map(l => l.x0 + l.width));
    return { lines, u, align, box: { x0: x0 / W, y0: top / H, x1: x1 / W, y1: (top + blockH) / H } };
  };

  /* ---------- per-frame state (shared math) ---------- */
  // global char index → rise progress 0..1
  SQ.riseAt = (age, lineIdx, charIdx) => ease3(clamp01((age - lineIdx * T.lineGap - charIdx * T.stagger) / T.charDur));
  SQ.countAt = (age, lineIdx, target, dec) => (target * easeExpo(clamp01((age - lineIdx * T.lineGap) / T.countDur))).toFixed(dec);
  // a title that runs to the last frame stays: the film ends on it
  SQ.holdsEnd = (tl) => { const L = SQ._L || SQ.layout(); return tl.end >= L.end - 0.05; };
  SQ.exitAt = (left) => clamp01(left / T.exit);

  /* Titles are white on dark shots. On light ones they take a deep tone of the shot's own colour. */
  SQ.titleRGB = function (tl) {
    const L = SQ._L, it = L && L.cuts.find(c => tl.start + 0.05 < c.end), tone = it && it.m && it.m.tone;
    if (!tone || tone.lum < 0.58) return [1, 1, 1];
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], l = lum(tone.rgb);
    const rich = tone.rgb.map(c => Math.max(0, l + (c - l) * 2.2)), k = 0.12 / Math.max(0.05, lum(rich));
    return rich.map(c => +Math.min(1, c * k).toFixed(3));
  };

  /* ---------- canvas drawing ---------- */
  SQ.drawMotion = function (ctx, tl, t, W, H) {
    const tt = tl.t, age = t - tl.start, left = SQ.holdsEnd(tl) ? 9 : tl.end - t;
    const L = SQ.layoutText(tt, W, H), u = L.u;
    ctx.save();
    ctx.globalAlpha = SQ.exitAt(left);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const rgb = SQ.titleRGB(tl), light = rgb[0] === 1 && rgb[1] === 1; ctx.fillStyle = ctx.strokeStyle = `rgb(${rgb.map(c => Math.round(c * 255))})`;
    ctx.shadowColor = light ? 'rgba(0,0,0,.25)' : 'transparent'; ctx.shadowBlur = u * 0.01;

    if (tt.style === 'callout') drawCalloutLine(ctx, tt, age, W, H, u, L);
    const textAge = tt.style === 'callout' ? age - T.calloutLine * 0.75 : age;

    L.lines.forEach((ln, li) => {
      if (tt.style === 'legal') {
        ctx.globalAlpha = SQ.exitAt(left) * clamp01(age / 0.3);
        ctx.font = fontOf(ln.size, u); ctx.fillText(ln.text, ln.x0, ln.base); return;
      }
      // mask: nothing below this line's descender is drawn
      ctx.save();
      ctx.beginPath(); ctx.rect(0, ln.top - ln.px * 0.4, W, ln.px * 1.56); ctx.clip();
      // count-up: replace the number run text, keep its slot centred
      const live = {};
      if (ln.count) {
        const r = ln.runs.find(x => x.count);
        live.text = SQ.countAt(textAge, li, r.count.target, r.count.dec);
      }
      let numDrawn = false;
      ln.chars.forEach((c, ci) => {
        const p = SQ.riseAt(textAge, li, ci);
        if (p <= 0) return;
        const dy = (1 - p) * ln.px * 1.05;
        ctx.font = fontOf(c.size, u);
        if (c.run.count) {
          if (numDrawn) return; numDrawn = true;
          const runChars = ln.chars.filter(x => x.run === c.run);
          const slotX = runChars[0].x, slotW = runChars.reduce((a, x) => a + x.w, 0);
          const w = ctx.measureText(live.text).width;
          ctx.fillText(live.text, ln.x0 + slotX + (slotW - w) / 2, ln.base + dy);   // centred in its slot (same as AE)
          return;
        }
        ctx.fillText(c.ch, ln.x0 + c.x, ln.base + dy);
      });
      ctx.restore();
    });
    ctx.restore();
    return L.box;
  };

  // Callout: crosshair at anchor (ax, ay) → vertical leader up to the label row → short horizontal tick.
  SQ.calloutGeom = function (tt, W, H, L) {
    const ax = (tt.ax ?? 0.5) * W, ay = (tt.ay ?? 0.6) * H;
    const ln = L.lines[0], ly = ln.base - ln.px * 0.35;
    const right = (tt.side || 'right') === 'right';
    const labelX = right ? ln.x0 - L.u * 0.015 : ln.x0 + ln.width + L.u * 0.015;
    return { ax, ay, ly, labelX, r: L.u * 0.022 };
  };
  function drawCalloutLine(ctx, tt, age, W, H, u, L) {
    const g = SQ.calloutGeom(tt, W, H, L);
    const dot = ease3(clamp01(age / 0.2));
    ctx.save(); ctx.globalAlpha *= dot; ctx.lineWidth = Math.max(1, u * 0.0022);
    ctx.beginPath(); ctx.arc(g.ax, g.ay, g.r * (0.6 + 0.4 * dot), 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(g.ax - g.r * 0.55, g.ay); ctx.lineTo(g.ax + g.r * 0.55, g.ay); ctx.moveTo(g.ax, g.ay - g.r * 0.55); ctx.lineTo(g.ax, g.ay + g.r * 0.55); ctx.stroke();
    // leader length-based reveal
    const p = ease3(clamp01((age - 0.1) / T.calloutLine));
    const seg1 = Math.abs(g.ay - g.r - g.ly), seg2 = Math.abs(g.labelX - g.ax), total = seg1 + seg2, d = p * total;
    ctx.beginPath(); ctx.moveTo(g.ax, g.ay - g.r);
    const dir = g.ly < g.ay ? -1 : 1;
    ctx.lineTo(g.ax, g.ay - g.r + dir * Math.min(d, seg1));
    if (d > seg1) ctx.lineTo(g.ax + Math.sign(g.labelX - g.ax) * (d - seg1), g.ly);
    ctx.stroke(); ctx.restore();
  }

  /* ---------- platform safe zones ---------- */
  // Margins as fractions of the frame. Instagram Reels numbers follow Meta's creative guidance
  // as reported by multiple 2026 spec guides (top 14 %, bottom 35 %, sides 6 %; bottom 40 % for ads with a disclaimer).
  SQ.SAFE = {
    auto:        { label: 'Match the format' },
    none:        { label: 'Off' },
    ig_reels:    { label: 'Instagram Reels', m: [0.14, 0.06, 0.35, 0.06], grid: true, ui: true },
    ig_reels_ad: { label: 'Instagram Reels ad', m: [0.14, 0.06, 0.40, 0.06], grid: true, ui: true },
    ig_feed:     { label: 'Instagram feed 4:5', m: [0.03, 0.06, 0.03, 0.06], grid: true },
    title:       { label: 'Title safe 90%', m: [0.05, 0.05, 0.05, 0.05] },
  };
  SQ.safeKey = function () {
    const sel = document.getElementById('safeSel'); const k = sel ? sel.value : 'auto';
    if (k !== 'auto') return k;
    const r = SQ.S.project.ratio;
    return r === '9:16' ? 'ig_reels' : r === '4:5' ? 'ig_feed' : 'title';
  };
  SQ.safeRect = function () {
    const z = SQ.SAFE[SQ.safeKey()] || {}; const m = z.m || [0.05, 0.05, 0.05, 0.05];
    return { x0: m[3], y0: m[0], x1: 1 - m[1], y1: 1 - m[2] };
  };
  // Instagram profile grid previews a centred 3:4 crop.
  SQ.gridCrop = function (W, H) {
    const r = W / H, g = 3 / 4;
    if (Math.abs(r - g) < 0.01) return null;
    if (r < g) { const h = W / g; return { x0: 0, y0: (H - h) / 2 / H, x1: 1, y1: (H + h) / 2 / H }; }
    const w = H * g; return { x0: (W - w) / 2 / W, y0: 0, x1: (W + w) / 2 / W, y1: 1 };
  };

  SQ.drawSafe = function (ctx, W, H) {
    const key = SQ.safeKey(), z = SQ.SAFE[key]; if (!z || key === 'none') return;
    const s = SQ.safeRect(W, H), dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.fillStyle = 'rgba(245,158,11,.30)';
    ctx.fillRect(0, 0, W, s.y0 * H); ctx.fillRect(0, s.y1 * H, W, H - s.y1 * H);
    ctx.fillRect(0, s.y0 * H, s.x0 * W, (s.y1 - s.y0) * H); ctx.fillRect(s.x1 * W, s.y0 * H, W - s.x1 * W, (s.y1 - s.y0) * H);
    ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = dpr; ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.strokeRect(s.x0 * W, s.y0 * H, (s.x1 - s.x0) * W, (s.y1 - s.y0) * H);
    ctx.setLineDash([]);
    ctx.font = `600 ${11 * dpr}px sans-serif`; ctx.fillStyle = '#fff';
    if (z.ui) { ctx.fillText('Profile and audio', 8 * dpr, s.y0 * H - 6 * dpr); ctx.fillText('Caption and buttons', 8 * dpr, s.y1 * H + 16 * dpr); }
    if (z.grid) {
      const g = SQ.gridCrop(W, H);
      if (g) {
        ctx.strokeStyle = 'rgba(6,182,212,.95)'; ctx.setLineDash([2 * dpr, 3 * dpr]);
        ctx.strokeRect(g.x0 * W, g.y0 * H, (g.x1 - g.x0) * W, (g.y1 - g.y0) * H);
        ctx.fillStyle = 'rgba(6,182,212,.95)'; ctx.fillText('Grid 3:4', g.x0 * W + 6 * dpr, g.y0 * H + 14 * dpr);
      }
    }
    ctx.restore();
  };

  // QC: text blocks that leave the safe area (checked at their final state).
  SQ.safeIssues = function () {
    const key = SQ.safeKey(); if (key === 'none') return [];
    const [W, H] = { '16:9': [1920, 1080], '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080] }[SQ.S.project.ratio];
    const s = SQ.safeRect(W, H), out = [];
    SQ.S.texts.forEach((tt, i) => {
      if (['kinetic', 'title', 'caption'].includes(tt.style)) return;
      const b = SQ.layoutText(tt, W, H).box, miss = [];
      if (b.y0 < s.y0 - 0.002) miss.push('top'); if (b.y1 > s.y1 + 0.002) miss.push('bottom');
      if (b.x0 < s.x0 - 0.002) miss.push('left'); if (b.x1 > s.x1 + 0.002) miss.push('right');
      if (miss.length) out.push({ i, id: tt.id, msg: `Title ${i + 1} crosses the ${miss.join(' and ')} safe line` });
    });
    return out;
  };
})(window.SQ);
