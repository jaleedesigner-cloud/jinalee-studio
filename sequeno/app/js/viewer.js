/* Sequeno — viewer: playback clock, frame drawing, ratio reframe, text overlay. */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const RATIOS = { '16:9': 16 / 9, '9:16': 9 / 16, '4:5': 4 / 5, '1:1': 1 };
  SQ.RATIOS = RATIOS;
  SQ.audioEl = new Audio(); SQ.audioEl.preload = 'auto';

  let canvas, ctx, playing = false, t0Wall = 0, t0Play = 0, raf = 0, activeVideo = null;
  const videos = new Map();

  // Two decoders per clip (slot 0/1 alternate by cut index), so the next cut can be
  // pre-seeked while the current one plays, even when consecutive cuts use the same clip.
  SQ.videoFor = function (m, slot = 0) {
    if (!m.url) return null;
    const key = m.id + ':' + slot;
    let v = videos.get(key);
    if (!v) {
      v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = m.url;
      v.addEventListener('seeked', () => {
        // coalesce: while a seek was running more targets may have arrived; jump to the latest one
        if (v._want != null && Math.abs(v.currentTime - v._want) > 0.02) { const w = v._want; v._want = null; v.currentTime = w; return; }
        v._want = null;
        if (!playing) SQ.draw();
      });
      videos.set(key, v); v._srcUrl = m.url;
    }
    // same clip, new file (e.g. a re-delivered grade with the same name): reload the decoder
    if (v._srcUrl !== m.url) { v._srcUrl = m.url; v.src = m.url; }
    return v;
  };
  // Seek without piling up requests: if a seek is in flight, remember only the newest target.
  function seekTo(v, t) {
    if (v.seeking) { v._want = t; return; }
    if (Math.abs(v.currentTime - t) > 0.02) v.currentTime = t;
  }
  const slotOf = (it) => it.gi % 2;
  // stand-in media object for a graded file (its own decoders, same reframe/size as the original)
  const gradeCache = new Map();
  SQ.gradeMedia = function (m, g) {
    const key = m.id + '|' + g.name; let gm = gradeCache.get(key);
    if (!gm || gm.url !== g.url) { gm = { ...m, id: 'g_' + key, name: g.name, url: g.url, duration: g.duration || m.duration, width: g.width || m.width, height: g.height || m.height, grades: null }; gradeCache.set(key, gm); }
    return gm;
  };

  /* ---------- synthetic clip renderer (demo footage) ---------- */
  function drawSynth(c, m, s, w, h) {
    const hue = m.hue ?? 30;
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, `hsl(${hue},55%,${m.tag === 'package' ? 92 : 78}%)`);
    g.addColorStop(1, `hsl(${(hue + 30) % 360},45%,${m.tag === 'package' ? 84 : 58}%)`);
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.save();
    const u = Math.min(w, h);
    if (m.tag === 'texture') {
      for (let i = 0; i < 9; i++) {
        c.beginPath(); c.strokeStyle = `hsla(${hue},70%,${40 + i * 4}%,.55)`; c.lineWidth = u * 0.05;
        for (let x = -20; x <= w + 20; x += 12) { const y = h * (0.1 + i * 0.1) + Math.sin(x / w * 7 + s * 1.6 + i) * u * 0.05; x === -20 ? c.moveTo(x, y) : c.lineTo(x, y); }
        c.stroke();
      }
      c.fillStyle = 'rgba(255,255,255,.7)';
      for (let i = 0; i < 14; i++) { const px = ((i * 97 + s * 60) % w), py = (i * 53 % h); c.beginPath(); c.arc(px, py, u * 0.012 * (1 + i % 3), 0, 7); c.fill(); }
    } else if (m.tag === 'product') {
      c.translate(w * 0.5, h * 0.55); c.rotate(Math.sin(s * 0.9) * 0.25);
      c.fillStyle = `hsl(${hue},40%,22%)`; c.fillRect(-u * 0.11, -u * 0.32, u * 0.22, u * 0.58);
      c.fillStyle = `hsl(${hue},30%,85%)`; c.fillRect(-u * 0.05, -u * 0.42, u * 0.1, u * 0.1);
      c.fillStyle = 'rgba(255,255,255,.85)'; c.font = `700 ${u * 0.045}px sans-serif`; c.textAlign = 'center'; c.fillText('SERUM', 0, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 2; c.beginPath(); c.moveTo((s * 0.4 % 1) * w, 0); c.lineTo(w, h * 0.7); c.stroke();
    } else if (m.tag === 'model' || m.tag === 'usage') {
      const cx = w * (0.45 + Math.sin(s * 0.5) * 0.06), cy = h * 0.5;
      c.fillStyle = `hsl(${hue},35%,88%)`; c.beginPath(); c.ellipse(cx, cy, u * 0.22, u * 0.3, 0, 0, 7); c.fill();
      c.fillStyle = `hsl(${hue},25%,25%)`; c.beginPath(); c.ellipse(cx, cy - u * 0.2, u * 0.25, u * 0.16, 0, Math.PI, 0); c.fill();
      c.fillStyle = '#3a2b2b'; c.beginPath(); c.arc(cx - u * 0.08, cy - u * 0.02, u * 0.018, 0, 7); c.arc(cx + u * 0.08, cy - u * 0.02, u * 0.018, 0, 7); c.fill();
      c.strokeStyle = '#c2575f'; c.lineWidth = u * 0.015; c.beginPath(); c.arc(cx, cy + u * 0.08, u * 0.06, 0.2, Math.PI - 0.2); c.stroke();
      if (m.tag === 'usage') { c.fillStyle = `hsl(${hue + 20},35%,80%)`; c.beginPath(); c.ellipse(cx + u * 0.25, cy + u * 0.05 + Math.sin(s * 2.4) * u * 0.06, u * 0.07, u * 0.12, -0.4, 0, 7); c.fill(); }
    } else {
      c.fillStyle = '#fff'; c.fillRect(w * 0.32, h * 0.28, w * 0.36, h * 0.44);
      c.fillStyle = '#111'; c.font = `800 ${u * 0.09}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.globalAlpha = Math.min(1, 0.3 + s * 0.4); c.fillText('LOGO', w * 0.5, h * 0.5);
    }
    c.restore();
  }

  SQ.synthThumb = function (m) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 72;
    drawSynth(c.getContext('2d'), m, 1, 128, 72); return c.toDataURL('image/jpeg', 0.8);
  };
  SQ.makeThumb = function (m) {
    return new Promise((res) => {
      const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = m.url;
      v.addEventListener('loadedmetadata', () => { m.duration = v.duration; m.width = v.videoWidth; m.height = v.videoHeight; v.currentTime = Math.min(1, v.duration / 3); });
      v.addEventListener('seeked', () => {
        const c = document.createElement('canvas'); const k = 270 / Math.max(v.videoWidth, v.videoHeight, 1); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);   // keep the clip's own shape
        try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); m.thumb = c.toDataURL('image/jpeg', 0.75); } catch (e) { /* ignore */ }
        res(m);
      }, { once: true });
      v.addEventListener('error', () => { m.error = true; res(m); }, { once: true });
    });
  };

  /* ---------- canvas sizing ---------- */
  function fit() {
    const wrap = document.getElementById('viewerWrap');
    const r = RATIOS[S.project.ratio] || 16 / 9;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    let w = W, h = W / r; if (h > H) { h = H; w = H * r; }
    w = Math.max(80, Math.floor(w)); h = Math.max(80, Math.floor(h));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  SQ.fitViewer = () => { fit(); SQ.draw(); SQ.fitDesk && SQ.fitDesk(); };

  /* ---------- drawing ---------- */
  function drawSource(it, src, W, H, t) {
    const pu = it.c.punch;
    if (pu && pu.s > 1) {
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(pu.s, pu.s); ctx.translate(-pu.x * W, -pu.y * H);
      const ok = drawSourceLevel(it, src, W, H, t); ctx.restore(); return ok;
    }
    return drawSourceLevel(it, src, W, H, t);
  }
  function drawSourceLevel(it, src, W, H, t) {
    const rot = SQ.cutRot(it.c, t != null ? (t - it.start) / Math.max(1e-6, it.end - it.start) : 0.5);
    if (rot) {
      // level the horizon: rotate about the centre (canvas +angle = clockwise) and zoom to cover
      const z = SQ.rotZoom(SQ.cutRotMax(it.c), W, H);
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(-rot * Math.PI / 180); ctx.scale(z, z); ctx.translate(-W / 2, -H / 2);
      const ok = drawSourcePlain(it, src, W, H); ctx.restore(); return ok;
    }
    return drawSourcePlain(it, src, W, H);
  }
  function drawSourcePlain(it, src, W, H) {
    const m = it.m; const r = W / H;
    const sw = m.width || 1920, sh = m.height || 1080, sr = sw / sh;
    // cover crop + per-ratio reframe offset (-1..1)
    let cw, ch; if (sr > r) { ch = sh; cw = sh * r; } else { cw = sw; ch = sw / r; }
    const off = (it.c.reframe && it.c.reframe[S.project.ratio]) || 0;
    const cx = (sw - cw) / 2 * (1 + off), cy = (sh - ch) / 2;
    if (m.synthetic && !m.url) {
      // render synthetic frame at source size then crop
      const tmp = SQ._tmp || (SQ._tmp = document.createElement('canvas'));
      tmp.width = 480; tmp.height = 270;
      drawSynth(tmp.getContext('2d'), m, src, 480, 270);
      const k = 480 / sw;
      ctx.drawImage(tmp, cx * k, cy * k, cw * k, ch * k, 0, 0, W, H);
      return true;
    }
    const v = SQ.videoFor(m, slotOf(it));
    // only draw a decoded, settled frame; otherwise the caller keeps the last good frame
    if (v && v.readyState >= 2 && !v.seeking) { const k = (v.videoWidth || sw) / sw; ctx.drawImage(v, cx * k, cy * k, cw * k, ch * k, 0, 0, W, H); return true; }   // k: the file may be a lighter proxy
    return false;
  }
  // last successfully drawn picture (without overlays) — shown while a seek/decode is pending
  let hold = null;
  function keepFrame(W, H) {
    if (!hold) hold = document.createElement('canvas');
    if (hold.width !== W || hold.height !== H) { hold.width = W; hold.height = H; }
    hold.getContext('2d').drawImage(canvas, 0, 0);
  }

  function drawText(tl, t, W, H) {
    const tt = tl.t, k = (t - tl.start) / Math.max(0.01, tl.end - tl.start), age = t - tl.start, left = tl.end - t;
    const a = Math.max(0, Math.min(1, age / 0.18, left / 0.18));
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const y = H * (tt.y ?? 0.5);
    const lines = SQ.copyLines(tt.text);
    if (tt.style === 'caption') {
      // subtitle box in the lower third, one box per line (same line breaks as the FCP title)
      const fs = H * 0.04, lh = fs * 1.5, y0 = H * 0.8 - (lines.length - 1) * lh;
      ctx.font = `700 ${fs}px "Pretendard Variable", sans-serif`;
      lines.forEach((ln, i) => {
        const tw = ctx.measureText(ln).width, ly = y0 + i * lh;
        ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(W / 2 - tw / 2 - fs * 0.45, ly - lh / 2, tw + fs * 0.9, lh);
        ctx.fillStyle = '#fff'; ctx.fillText(ln, W / 2, ly);
      });
    } else {
      const fs = H * (tt.style === 'title' ? 0.09 : 0.07) * (tt.style === 'kinetic' ? 1 + 0.15 * Math.max(0, 1 - age / 0.25) : 1);
      ctx.font = `800 ${fs}px "Pretendard Variable", sans-serif`;
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = fs * 0.3;
      ctx.fillStyle = '#fff'; lines.forEach((ln, i) => ctx.fillText(ln, W / 2, y + (i - (lines.length - 1) / 2) * fs * 1.15));
      if (tt.alphaFile) { ctx.shadowBlur = 0; ctx.font = `600 ${H * 0.022}px sans-serif`; ctx.fillStyle = '#9be3ff'; ctx.fillText('ALPHA · ' + tt.alphaFile, W / 2, y + fs * 0.8); }
    }
    ctx.restore();
    return k;
  }

  // Pre-seek the decoder of the next cut so the cut change has a frame ready.
  function preroll(L, it) {
    const nx = L.cuts[it.gi + 1];
    if (!nx || !nx.m || (nx.m.synthetic && !nx.m.url)) return;
    const v = SQ.videoFor(nx.m, slotOf(nx));
    if (v && v.paused && !v.seeking && Math.abs(v.currentTime - nx.srcIn) > 0.04) v.currentTime = nx.srcIn;
  }

  SQ.draw = function () {
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    const L = SQ._L || SQ.layout();
    const t = Math.max(L.cuts.length ? L.start + 1e-4 : 0, playing ? S.playhead : S.view.skim != null ? S.view.skim : S.playhead);   // before the first bar: the first frame, never black
    // skimmer previews without moving the playhead; the audio clock may start a hair early
    const smp = SQ.sampleAt(L, t);
    if (smp && smp.it.m) {
      // graded file from DaVinci replaces the original in the viewer (G toggles)
      if (S.view.showGrade) {
        const r = SQ.gradeFor(smp.it);
        // source time in the graded file = original source time − where the graded file starts
        if (r && r.g.url) { smp.it = { ...smp.it, m: SQ.gradeMedia(smp.it.m, r.g) }; smp.src -= r.srcStart; }
      }
      const m = smp.it.m;
      if (!m.synthetic || m.url) {
        const v = SQ.videoFor(m, slotOf(smp.it));
        if (v) {
          if (activeVideo && activeVideo !== v) activeVideo.pause();
          activeVideo = v;
          const vol = SQ.cutVol(smp.it.c);
          v.muted = !(playing && vol != null && vol > -60);
          if (!v.muted) v.volume = Math.min(1, Math.pow(10, vol / 20));
          SQ.audioEl.volume = playing && SQ.isVoice(smp.it.c) ? Math.pow(10, SQ.DUCK_DB / 20) : 1;
          if (playing) {
            v.playbackRate = Math.max(0.0625, Math.min(16, smp.speed / 100));
            if (Math.abs(v.currentTime - smp.src) > 0.25 && !v.seeking) v.currentTime = smp.src;
            if (v.paused) v.play().catch(() => {});
          } else {
            if (!v.paused) v.pause();
            seekTo(v, smp.src);
          }
          preroll(L, smp.it);
        }
      }
      // adjustment layers: same Custom move for everything underneath
      const fx = SQ.activeFx(L, t);
      if (fx.any) {
        const [pw] = SQ.projectSize(), k = W / pw;
        ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
        ctx.translate(W / 2 + fx.x * k, H / 2 + fx.y * k); ctx.rotate(fx.rot * Math.PI / 180); ctx.scale(fx.scale, fx.scale); ctx.translate(-W / 2, -H / 2);
      }
      const ok = drawSource(smp.it, smp.src, W, H, t);
      if (fx.any) ctx.restore();
      if (ok) keepFrame(W, H);
      else if (hold && hold.width === W && hold.height === H) ctx.drawImage(hold, 0, 0);   // no black flash
      else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
      if (smp.speed !== 100) {
        const d = devicePixelRatio; ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.roundRect(W - 66 * d, 14 * d, 52 * d, 26 * d, 13 * d); ctx.fill();
        ctx.fillStyle = '#0c0c0d'; ctx.font = `500 ${12 * d}px "Inter Tight", sans-serif`; ctx.textAlign = 'center';
        ctx.fillText(smp.speed + '%', W - 40 * d, 31.5 * d);
        ctx.textAlign = 'start';
      }
      if (smp.it.short) { ctx.fillStyle = '#f0a07c'; ctx.font = `700 ${12 * devicePixelRatio}px sans-serif`; ctx.fillText('Out of footage', 10 * devicePixelRatio, H - 12 * devicePixelRatio); }
    } else {
      ctx.fillStyle = '#242527'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#a9abaf'; ctx.font = `400 ${15 * devicePixelRatio}px "Inter Tight", sans-serif`; ctx.textAlign = 'center';
      const say = S.folders.length ? 'End of edit' : 'Auto edit makes the first cut', d = devicePixelRatio;
      (ctx.measureText(say).width > W - 24 * d ? ['Auto edit makes', 'the first cut'] : [say]).forEach((l, i, a) => ctx.fillText(l, W / 2, H / 2 + (i - (a.length - 1) / 2) * 21 * d)); ctx.textAlign = 'start';
    }
    for (const tl of L.texts) if (t >= tl.start && t < tl.end) {
      if (['kinetic', 'title', 'caption'].includes(tl.t.style)) drawText(tl, t, W, H);
      else SQ.drawMotion(ctx, tl, t, W, H);
    }
    SQ.drawOverlays(ctx, W, H);
  };

  /* ---------- clock ---------- */
  function songActive(t) { return S.song && SQ.audioEl.src && t < (S.song.duration || 0); }
  function clock() {
    if (songActive(S.playhead) && !SQ.audioEl.paused) return SQ.audioEl.currentTime;
    return t0Play + (performance.now() - t0Wall) / 1000;
  }
  function loop() {
    if (!playing) return;
    S.playhead = clock();
    const L = SQ._L || SQ.layout();
    if (S.playhead >= Math.max(L.end, 0.5)) { S.playhead = Math.max(L.start, L.end - 0.02); SQ.pause(); return; }   // stop on the last frame, not on black
    SQ.draw(); SQ.updatePlayhead && SQ.updatePlayhead();
    raf = requestAnimationFrame(loop);
  }
  SQ.isPlaying = () => playing;
  SQ.play = function () {
    if (playing) return;
    const L = SQ._L || SQ.layout();
    if (S.playhead >= L.end - 0.05 || S.playhead < L.start) S.playhead = L.start;
    playing = true; t0Wall = performance.now(); t0Play = S.playhead;
    if (songActive(S.playhead)) { SQ.audioEl.currentTime = S.playhead; SQ.audioEl.play().catch(() => {}); }
    document.getElementById('btnPlay').classList.add('on'); SQ.draw();
    raf = requestAnimationFrame(loop);
  };
  SQ.pause = function () {
    playing = false; cancelAnimationFrame(raf); SQ.audioEl.pause();
    if (activeVideo) activeVideo.pause();
    document.getElementById('btnPlay').classList.remove('on');
    SQ.draw(); SQ.updatePlayhead && SQ.updatePlayhead();
  };
  SQ.seek = function (t) {
    S.playhead = Math.max(0, t);
    if (playing) { t0Wall = performance.now(); t0Play = S.playhead; if (songActive(S.playhead)) SQ.audioEl.currentTime = S.playhead; }
    SQ.draw(); SQ.updatePlayhead && SQ.updatePlayhead();
  };

  SQ.initViewer = function () {
    canvas = document.getElementById('viewer'); ctx = canvas.getContext('2d');
    new ResizeObserver(() => SQ.fitViewer()).observe(document.getElementById('viewerWrap'));
    fit();
  };
})(window.SQ);
