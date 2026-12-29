/* Sequeno — music analysis (tempo, beats, downbeats, energy, drop) + demo track. */
(function (SQ) {
  'use strict';

  async function decodeFile(file) {
    const buf = await file.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    try {
      const ab = await ctx.decodeAudioData(buf);
      const n = ab.length, ch = ab.numberOfChannels;
      const mono = new Float32Array(n);
      for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
      return { samples: mono, sr: ab.sampleRate };
    } finally { ctx.close && ctx.close(); }
  }

  function analyze(samples, sr, opts = {}) {
    const hop = 512, win = 1024;
    const nF = Math.max(2, Math.floor((samples.length - win) / hop));
    const a = 1 - Math.exp(-2 * Math.PI * 160 / sr);   // one-pole low-pass ≈160 Hz (kick/bass)
    const low = new Float32Array(samples.length);
    let y = 0; for (let i = 0; i < samples.length; i++) { y += a * (samples[i] - y); low[i] = y; }

    const Ef = new Float32Array(nF), El = new Float32Array(nF);
    for (let f = 0; f < nF; f++) {
      let ef = 0, el = 0; const o = f * hop;
      for (let k = 0; k < win; k++) { const s = samples[o + k], l = low[o + k]; ef += s * s; el += l * l; }
      Ef[f] = Math.log(1e-9 + ef / win); El[f] = Math.log(1e-9 + el / win);
    }
    const onset = new Float32Array(nF), onLow = new Float32Array(nF);
    for (let f = 1; f < nF; f++) {
      const df = Math.max(0, Ef[f] - Ef[f - 1]), dl = Math.max(0, El[f] - El[f - 1]);
      onLow[f] = dl; onset[f] = df + 1.3 * dl;
    }
    // remove local mean, normalise by std
    const fps = sr / hop, mw = Math.round(fps * 0.4);
    const env = new Float32Array(nF);
    let run = 0; const pre = [];
    for (let f = 0; f < nF; f++) { run += onset[f]; pre.push(run); }
    for (let f = 0; f < nF; f++) {
      const lo = Math.max(0, f - mw), hi = Math.min(nF - 1, f + mw);
      const mean = (pre[hi] - (lo ? pre[lo - 1] : 0)) / (hi - lo + 1);
      env[f] = Math.max(0, onset[f] - mean);
    }
    let sd = 0; for (let f = 0; f < nF; f++) sd += env[f] * env[f]; sd = Math.sqrt(sd / nF) || 1;
    for (let f = 0; f < nF; f++) env[f] /= sd;

    // ---- tempo: weighted autocorrelation, 60–200 BPM, prior around 115 ----
    // Each candidate is scored at its beat, 2-beat and bar lag (comb): a real grid repeats at all
    // three, a 2:3 / 3:2 mistake (e.g. 79 vs 119 BPM) only at the beat lag.
    const acf = (lag) => {
      const l0 = Math.floor(lag), fr = lag - l0; if (l0 + 1 >= nF) return 0;
      let c = 0;
      for (let f = 0; f + l0 + 1 < nF; f++) c += env[f] * (env[f + l0] * (1 - fr) + env[f + l0 + 1] * fr);
      return c / (nF - l0);
    };
    let best = { bpm: 120, score: -1 };
    if (opts.bpm) best = { bpm: opts.bpm, score: 0 };    // tempo given by the editor (half / double fix)
    else for (let bpm = 60; bpm <= 200; bpm += 0.25) {
      const lag = 60 / bpm * fps;
      const c = acf(lag) + 0.5 * acf(2 * lag) + 0.5 * acf(4 * lag);
      const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.8, 2));
      const sc = c * w;
      if (sc > best.score) best = { bpm, score: sc };
    }
    let bpm = best.bpm; const P = 60 / bpm * fps;

    // ---- beat tracking: dynamic programming (Ellis 2007) ----
    const sig = Math.max(1, P / 32), gw = Math.ceil(sig * 3);
    const local = new Float32Array(nF);
    for (let f = 0; f < nF; f++) {
      let s = 0; for (let k = -gw; k <= gw; k++) { const i = f + k; if (i >= 0 && i < nF) s += env[i] * Math.exp(-0.5 * (k / sig) ** 2); }
      local[f] = s;
    }
    const score = new Float32Array(nF), back = new Int32Array(nF).fill(-1);
    const tight = opts.tight ?? 100, lo = Math.round(P / 2), hi = Math.round(P * 2);
    for (let t = 0; t < nF; t++) {
      let bestV = -Infinity, bestI = -1;
      for (let tau = t - hi; tau <= t - lo; tau++) {
        if (tau < 0) continue;
        const v = score[tau] - tight * Math.pow(Math.log((t - tau) / P), 2);
        if (v > bestV) { bestV = v; bestI = tau; }
      }
      score[t] = local[t] + (bestI >= 0 ? bestV : 0);
      back[t] = bestI;
    }
    let endI = nF - 1, endV = -Infinity;
    for (let t = Math.max(0, nF - Math.round(P)); t < nF; t++) if (score[t] > endV) { endV = score[t]; endI = t; }
    const bf = []; for (let t = endI; t >= 0; t = back[t]) { bf.push(t); if (back[t] < 0) break; }
    bf.reverse();
    // snap each beat to a clear nearby onset peak (fixes drift in sparse intros)
    const rad = Math.max(1, Math.round(P * (opts.snap ?? 0.2))), thr = opts.snapThr ?? 1.5;
    for (let i = 0; i < bf.length; i++) {
      let bi = bf[i], bv = env[bi] || 0;
      for (let k = bf[i] - rad; k <= bf[i] + rad; k++) if (k > 0 && k < nF && env[k] > bv) { bv = env[k]; bi = k; }
      if (bv > thr && bi !== bf[i]) bf[i] = bi;
    }
    // ---- steady tempo: most ad music is quantised. Fit one straight grid (tempo ±1.5 %, any phase)
    // to the onsets; if most tracked beats sit within 50 ms of it, use it — no jitter, no slipped
    // beats, and syncopated hits the tracker snapped to no longer pull the grid around.
    // (this test song 0.69, synthetic demo 0.97, same song with drifting tempo 0.27)
    let steady = false, steadyFit = null;
    if (!opts.noStraight && bf.length > 16) {
      const at = (f) => { const i = Math.round(f); return i >= 0 && i < nF ? local[i] : 0; };
      const f0 = bf[0], f1 = bf[bf.length - 1];
      let g = null;
      for (let b2 = bpm * 0.985; b2 <= bpm * 1.015; b2 += 0.01) {
        const Pf = 60 / b2 * fps;
        for (let ph = 0; ph < Pf; ph += 1) {
          let sum = 0, n = 0;
          for (let f = ph + Math.ceil((f0 - ph) / Pf) * Pf; f <= f1 + 1e-6; f += Pf) { sum += at(f); n++; }
          if (n && (!g || sum / n > g.mean)) g = { b2, Pf, ph, mean: sum / n };
        }
      }
      if (g) {
        const tol = 0.05 * fps, near = (f) => { const k = (f - g.ph) / g.Pf; return Math.abs(k - Math.round(k)) * g.Pf <= tol; };
        steadyFit = +(bf.filter(near).length / bf.length).toFixed(3);
        if (steadyFit >= (opts.straightMin ?? 0.55)) {
          steady = true; bpm = g.b2;
          bf.length = 0; for (let f = g.ph + Math.ceil((f0 - g.ph) / g.Pf) * g.Pf; f <= f1 + 1e-6; f += g.Pf) bf.push(f);
        }
      }
    }
    let beats = bf.map(f => (f * hop + win / 2) / sr);   // centre of the analysis window
    // extend grid backwards to 0 and forwards past the end so the timeline always has beats
    const per = 60 / bpm;
    while (beats.length && beats[0] - per > -1e-6) beats.unshift(beats[0] - per);
    const dur = samples.length / sr;
    while (beats[beats.length - 1] + per < dur + per * 8) beats.push(beats[beats.length - 1] + per);

    // ---- energy per beat ----
    const rmsAt = (t0, t1) => {
      const i0 = Math.max(0, Math.floor(t0 * sr)), i1 = Math.min(samples.length, Math.floor(t1 * sr));
      if (i1 <= i0) return 0; let s = 0, n = 0; for (let i = i0; i < i1; i += 4) { s += samples[i] * samples[i]; n++; }
      return Math.sqrt(s / Math.max(1, n));
    };
    let energy = beats.map((t, i) => rmsAt(t, beats[i + 1] !== undefined ? beats[i + 1] : t + per));
    energy = energy.map((_, i) => { let s = 0, n = 0; for (let k = i - 1; k <= i + 2; k++) if (energy[k] !== undefined) { s += energy[k]; n++; } return s / n; });
    const sorted = [...energy].sort((x, z) => x - z), p95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
    energy = energy.map(e => Math.min(1, e / (p95 || 1)));

    // ---- downbeat phase: where low-band onsets are strongest ----
    const lowAt = (t) => { const f = Math.round(t * fps); let m = 0; for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < nF) m = Math.max(m, onLow[k]); return m; };
    let phase = 0, ph = -1;
    for (let p = 0; p < 4; p++) {
      let s = 0; for (let k = p; k < beats.length; k += 4) if (beats[k] < dur) s += lowAt(beats[k]) * (1 + energy[k]);
      if (s > ph) { ph = s; phase = p; }
    }
    const downbeats = beats.map((_, i) => i).filter(i => (i - phase) % 4 === 0 && i >= phase);

    // first downbeat with real signal = where the edit starts
    let startBeat = downbeats.find(i => energy[i] > 0.12 && beats[i] >= 0) ?? downbeats[0] ?? 0;

    // drop: biggest jump of 2-bar energy after vs before a downbeat
    let dropBeat = null, dropScore = 0.12;
    for (const d of downbeats) {
      if (d < startBeat + 8 || beats[d] > dur - 2) continue;
      const mean = (a0, a1) => { let s = 0, n = 0; for (let k = a0; k < a1; k++) if (energy[k] !== undefined) { s += energy[k]; n++; } return n ? s / n : 0; };
      const sc = mean(d, d + 8) - mean(d - 8, d);
      if (sc > dropScore) { dropScore = sc; dropBeat = d; }
    }

    // waveform peaks (100 per second)
    const blk = Math.floor(sr / 100), np = Math.ceil(samples.length / blk), peaks = new Float32Array(np);
    for (let i = 0; i < np; i++) { let m = 0; for (let k = i * blk; k < Math.min(samples.length, (i + 1) * blk); k += 2) m = Math.max(m, Math.abs(samples[k])); peaks[i] = m; }

    return { bpm: Math.round(bpm * 100) / 100, steady, steadyFit, beats, downbeats, energy, startBeat, dropBeat, duration: dur, peaks, peaksRate: 100 };
  }

  /* ---------- demo track: 115 BPM ---------- */
  function synthDemo() {
    // structure: intro 2 bars → build 2 bars (riser) → DROP at bar 5 → 8 bars full → 2 bars outro
    const sr = 44100, bpm = 115, beat = 60 / bpm, lead = 0.35, bars = 14;
    const dur = lead + bars * 4 * beat + 1.0;
    const out = new Float32Array(Math.ceil(dur * sr));
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
    const add = (t0, len, fn) => { const i0 = Math.floor(t0 * sr), n = Math.floor(len * sr); for (let i = 0; i < n && i0 + i < out.length; i++) out[i0 + i] += fn(i / sr); };
    const kick = (t, g = 1) => add(t, 0.4, (x) => { const f = 45 + 90 * Math.exp(-x * 30); return g * 0.9 * Math.sin(2 * Math.PI * f * x - 0.3) * Math.exp(-x * 7); });
    const clap = (t, g = 1) => { let p = 0; add(t, 0.18, (x) => { const n = rnd(); const h = n - p; p = n; return g * 0.35 * h * Math.exp(-x * 22); }); };
    const hat = (t, g = 1) => { let p = 0; add(t, 0.05, (x) => { const n = rnd(); const h = n - p; p = n; return g * 0.12 * h * Math.exp(-x * 90); }); };
    const bass = (t, f, g = 1) => add(t, beat * 0.48, (x) => g * 0.28 * (Math.sin(2 * Math.PI * f * x) + 0.4 * Math.sin(4 * Math.PI * f * x) + 0.2 * Math.sin(6 * Math.PI * f * x)) * Math.exp(-x * 5));
    const pad = (t, len, fs, g = 1) => add(t, len, (x) => { const env = Math.min(1, x / 0.6) * Math.min(1, (len - x) / 0.4); let s = 0; for (const f of fs) s += Math.sin(2 * Math.PI * f * x) + 0.3 * Math.sin(2 * Math.PI * f * 2.003 * x); return g * 0.05 * s * env; });
    const chords = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 329.6]];
    const roots = [55, 49, 43.65, 49];
    for (let bar = 0; bar < bars; bar++) {
      const t0 = lead + bar * 4 * beat, ch = chords[bar % 4];
      pad(t0, 4 * beat, ch, bar < 4 ? 1 : 0.7);
      if (bar < 2) { for (let k = 0; k < 8; k++) hat(t0 + k * beat / 2, 0.6); }
      else if (bar < 4) {
        kick(t0, 0.8); kick(t0 + 2 * beat, 0.8);
        for (let k = 0; k < 8; k++) hat(t0 + k * beat / 2, 0.8);
        if (bar === 3) { for (let k = 0; k < 8; k++) clap(t0 + 2 * beat + k * beat / 4, 0.3 + k * 0.08); add(t0, 4 * beat, (x) => 0.06 * rnd() * (x / (4 * beat)) ** 2); }
      } else if (bar < 12) {
        for (let k = 0; k < 4; k++) { kick(t0 + k * beat, 1); bass(t0 + k * beat + beat / 2, roots[bar % 4]); }
        clap(t0 + beat); clap(t0 + 3 * beat);
        for (let k = 0; k < 16; k++) hat(t0 + k * beat / 4, k % 2 ? 0.6 : 1);
      } else { kick(t0, 1); }
    }
    let m = 0; for (let i = 0; i < out.length; i++) m = Math.max(m, Math.abs(out[i]));
    for (let i = 0; i < out.length; i++) out[i] = out[i] / m * 0.9;
    return { samples: out, sr };
  }

  function wavBlob(samples, sr) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Blob([buf], { type: 'audio/wav' });
  }

  SQ.loadSong = async function (file) {
    const { samples, sr } = await decodeFile(file);
    const a = analyze(samples, sr);
    SQ.setSong({ ...a, name: file.name, fileName: file.name, url: URL.createObjectURL(file) });
  };
  SQ.DEMO_SONG = 'Sequeno_demo_115bpm.wav';
  SQ.loadDemoSong = function () {
    const { samples, sr } = synthDemo();
    const a = analyze(samples, sr);
    SQ.setSong({ ...a, name: SQ.DEMO_SONG, fileName: SQ.DEMO_SONG, url: URL.createObjectURL(wavBlob(samples, sr)) });
  };
  SQ.setSong = function (song) {
    if (SQ.S.song && SQ.S.song.url) URL.revokeObjectURL(SQ.S.song.url);
    // folders are laid out from the grid's first downbeat; texts and layers store absolute beats,
    // so move them by the change of start beat to keep them on the same cuts (placeholder → real song)
    const oldStart = SQ.grid().startBeat || 0, newStart = (song.beats && song.beats.length > 1 ? song.startBeat : 0) || 0, d = newStart - oldStart;
    if (d) { for (const t of SQ.S.texts) t.beat += d; for (const l of SQ.S.layers || []) l.beat += d; }
    SQ.S.song = song;
    SQ.audioEl.src = song.url;
    SQ.render();
  };
  SQ._analyze = analyze; SQ._synthDemo = synthDemo;
})(window.SQ);
