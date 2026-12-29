/* Sequeno — export: FCPXML (FCP), ExtendScript (AE), SRT, project JSON; alpha round-trip. */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const $ = (id) => document.getElementById(id);
  const X = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const FPS = {
    '23.976': { num: 1001, den: 24000, name: '2398' }, '24': { num: 100, den: 2400, name: '24' }, '25': { num: 100, den: 2500, name: '25' },
    '29.97': { num: 1001, den: 30000, name: '2997' }, '30': { num: 100, den: 3000, name: '30' }, '60': { num: 100, den: 6000, name: '60' },
  };
  const RES = { '16:9': [1920, 1080], '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080] };

  function timebase(fpsKey) {
    const f = FPS[fpsKey] || FPS['30'];
    const rate = f.den / f.num;
    return { ...f, rate, fr: (t) => Math.round(t * rate), rt: (n) => (n <= 0 ? '0s' : `${n * f.num}/${f.den}s`) };
  }
  // Exact source time inside a file: in the file's own timecode frames when known (23.976/24/25…),
  // so a 24 fps clip in a 29.97 project still lands on FCP's reading of its timecode.
  function srcRat(tb, info, fallbackSec, secFromFileStart) {
    if (info) return `${(info.frames + Math.round(secFromFileStart * info.ts / info.fd)) * info.fd}/${info.ts}s`;
    return tb.rt(tb.fr(fallbackSec + secFromFileStart));
  }
  // exact sums of FCPXML times ("1001/24000s"), so a start timecode never drifts
  const big = (v) => { const [n, d] = String(v).replace('s', '').split('/'); return [BigInt(n), BigInt(d || 1)]; };
  function addT(a, b) {
    const [n1, d1] = big(a), [n2, d2] = big(b); let n = n1 * d2 + n2 * d1, d = d1 * d2, x = n < 0n ? -n : n, y = d;
    while (y) [x, y] = [y, x % y];
    if (x > 1n) { n /= x; d /= x; }
    return n === 0n ? '0s' : d === 1n ? `${n}s` : `${n}/${d}s`;
  }
  const fileURL = (dir, name) => 'file://' + encodeURI((dir.endsWith('/') ? dir : dir + '/') + name);

  /**
   * FCPXML 1.10
   *  - o.loose: every shot is its own clip in the storyline, with its whole source behind it, ready to trim.
   *    Speed sits on the shot, titles connect to the shot they play over.
   *  - otherwise each Shot Folder → compound clip (<media> + <ref-clip>), cuts inside at 100 %,
   *    speed set outside the folder → <timeMap> on the ref-clip
   *  - music → connected clip (lane -1) with bar / DROP markers
   *  - texts → connected storyline(s) above: AE alpha file if matched, else Basic Title
   */
  SQ.buildFCPXML = function (o) {
    const tb = timebase(o.fps), L = SQ.layout();
    const [bw, bh] = RES[S.project.ratio]; const W = bw * o.scale, H = bh * o.scale;
    const res = [], fmtIds = {}; let nid = 1; const id = (p) => p + (nid++);
    const seqFmt = id('r');
    const stdName = S.project.ratio === '16:9' ? ` name="FFVideoFormat${H === 1080 ? '1080p' : W + 'x' + H + 'p'}${tb.name}"` : '';
    res.push(`<format id="${seqFmt}"${stdName} frameDuration="${tb.rt(1)}" width="${W}" height="${H}" colorSpace="1-1-1 (Rec. 709)"/>`);
    const warnings = [];

    // assets for footage
    const assetOf = {};
    const used = [...new Set(L.cuts.map(c => c.c.mediaId))].map(SQ.media).filter(Boolean);
    const stdDur = (fps) => {
      if (!fps) return tb.rt(1);
      const std = [[23.976, '1001/24000s'], [24, '1/24s'], [25, '1/25s'], [29.97, '1001/30000s'], [30, '1/30s'], [48, '1/48s'], [50, '1/50s'], [59.94, '1001/60000s'], [60, '1/60s'], [120, '1/120s']];
      const [r, d] = std.reduce((a, b) => (Math.abs(b[0] - fps) < Math.abs(a[0] - fps) ? b : a));
      return Math.abs(r - fps) / r < 0.01 ? d : tb.rt(1);
    };
    // Final Cut replays 23.976, 24 and 25 fps footage frame for frame when the project runs at another of
    // these rates (25 in 23.976 plays 4 % slow and starts frames early). Keep the shot at real time instead.
    const RATE = { '1001/24000s': '23.98', '1/24s': '24', '1/25s': '25', '1001/30000s': '29.97', '1/30s': '30', '1/48s': '48', '1/50s': '50', '1001/60000s': '59.94', '1/60s': '60' };
    const realTime = (m) => { const fd = stdDur(m.fps); return fd === tb.rt(1) ? '' : `<conform-rate scaleEnabled="0"${RATE[fd] ? ` srcFrameRate="${RATE[fd]}"` : ''}/>`; };
    for (const m of used) {
      const k = `${m.width}x${m.height}`, fd = stdDur(m.fps);
      if (!fmtIds[k + '@' + fd]) { fmtIds[k + '@' + fd] = id('r'); res.push(`<format id="${fmtIds[k + '@' + fd]}" frameDuration="${fd}" width="${m.width || 1920}" height="${m.height || 1080}"/>`); }
      fmtIds[m.id] = fmtIds[k + '@' + fd];
      const aid = id('r'); assetOf[m.id] = aid;
      const durF = Math.max(1, Math.floor(m.duration * tb.rate));
      const aud = m.hasAudio === false ? '' : ' hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"';
      res.push(`<asset id="${aid}" name="${X(m.name.replace(/\.[^.]+$/, ''))}" start="${srcRat(tb, m.tcInfo, m.tc || 0, 0)}" duration="${tb.rt(durF)}" hasVideo="1" format="${fmtIds[m.id]}" videoSources="1"${aud}>
      <media-rep kind="original-media" src="${X(fileURL(o.mediaRoot, m.name))}"/>
    </asset>`);
      if (m.synthetic) warnings.push(`Demo clip ${m.name} will show as offline in Final Cut Pro.`);
    }
    // music asset
    let musicId = null;
    if (S.song) {
      musicId = id('r');
      const durF = Math.floor(S.song.duration * tb.rate);
      res.push(`<asset id="${musicId}" name="${X(S.song.fileName.replace(/\.[^.]+$/, ''))}" start="0s" duration="${tb.rt(durF)}" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000">
      <media-rep kind="original-media" src="${X(fileURL(o.musicRoot, S.song.fileName))}"/>
    </asset>`);
    }
    // alpha assets
    const alphaOf = {};
    for (const tl of L.texts) if (tl.t.alphaFile) {
      const aid = id('r'); alphaOf[tl.t.id] = aid;
      if (!fmtIds.alpha) { fmtIds.alpha = id('r'); res.push(`<format id="${fmtIds.alpha}" frameDuration="${tb.rt(1)}" width="${W}" height="${H}"/>`); }
      const dF = tb.fr(tl.t.alphaDur || (tl.end - tl.start));
      res.push(`<asset id="${aid}" name="${X(tl.t.alphaFile.replace(/\.[^.]+$/, ''))}" start="0s" duration="${tb.rt(dF)}" hasVideo="1" format="${fmtIds.alpha}" videoSources="1">
      <media-rep kind="original-media" src="${X(fileURL(o.alphaRoot, tl.t.alphaFile))}"/>
    </asset>`);
    }
    // colour-graded files (DaVinci, used range + handles) — one asset per file, at its own timecode
    const gradeAsset = {};
    for (const it of L.cuts) {
      const r = SQ.gradeFor(it); if (!r) continue;
      const key = it.m.id + '|' + r.g.name; if (gradeAsset[key]) continue;
      const gw = r.g.width || it.m.width, gh = r.g.height || it.m.height, k = gw + 'x' + gh;
      if (!fmtIds[k]) { fmtIds[k] = id('r'); res.push(`<format id="${fmtIds[k]}" frameDuration="${tb.rt(1)}" width="${gw}" height="${gh}"/>`); }
      const startSec = r.g.tc != null ? r.g.tc : 0;            // file without TC starts at 0 in FCP
      gradeAsset[key] = { id: id('r'), fmt: fmtIds[k], startSec, info: r.g.tcInfo || null };
      const gdF = Math.max(1, Math.floor((r.g.duration || it.m.duration) * tb.rate));
      res.push(`<asset id="${gradeAsset[key].id}" name="${X(r.g.name.replace(/\.[^.]+$/, ''))}" start="${srcRat(tb, r.g.tcInfo, startSec, 0)}" duration="${tb.rt(gdF)}" hasVideo="1" format="${fmtIds[k]}" videoSources="1">
      <media-rep kind="original-media" src="${X(fileURL(o.gradeRoot || o.mediaRoot, r.g.name))}"/>
    </asset>`);
    }
    const titleFx = id('r');
    if (o.titles && L.texts.some(tl => !tl.t.alphaFile)) res.push(`<effect id="${titleFx}" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>`);

    // compound clips (folders)
    const spine = [];
    let cursor = 0; // frames on main timeline
    const first = L.folders.length ? tb.fr(L.folders[0].start) : 0;
    if (first > 0) { spine.push({ xml: (inner) => `<gap name="Lead-in" offset="0s" start="0s" duration="${tb.rt(first)}">${inner}</gap>` }); cursor = first; }

    // Adjustment layers → keyframed Transform on each covered folder (compound clip).
    // Values follow Sequeno's Custom curve; FCP: +Y is up and +rotation is counter-clockwise.
    const [pw, ph] = RES[S.project.ratio], pScale = W / pw;
    function layerTransformXML(fl, s0, dTl) {
      const cover = L.layers.filter(x => x.l.enabled && x.end > fl.start + 1e-6 && x.start < fl.end - 1e-6);
      if (!cover.length) return '';
      const times = new Set([0, dTl]);
      for (const x of cover) {
        const fx = { ...SQ.FX_DEFAULT, ...(x.l.fx || {}) };
        const a = tb.fr(x.start) - s0, b = tb.fr(x.end) - s0, m0 = tb.fr(x.start + (fx.delay || 0)) - s0, m1 = tb.fr(x.end - (fx.early || 0)) - s0;
        for (const f of [a - 1, a, m0, m1, b - 1, b]) if (f >= 0 && f <= dTl) times.add(f);
        const step = Math.max(1, Math.round(tb.rate / 5));            // sample the eased curve every ~0.2 s
        for (let f = Math.max(0, m0); f < Math.min(dTl, m1); f += step) times.add(f);
      }
      const fr = [...times].sort((p, q) => p - q);
      const val = (f) => SQ.activeFx(L, fl.start + f / tb.rate + 1e-6);
      const kf = (fn) => fr.map(f => `<keyframe time="${tb.rt(f)}" value="${fn(val(f))}" interp="linear" curve="linear"/>`).join('');
      const pos = (v) => `${+((v.x * pScale) / H * 100).toFixed(4)} ${+((-v.y * pScale) / H * 100).toFixed(4)}`;   // % of frame height (verified in FCP)
      return `<adjust-transform>` +
        `<param name="position"><keyframeAnimation>${kf(pos)}</keyframeAnimation></param>` +
        `<param name="scale"><keyframeAnimation>${kf(v => `${+v.scale.toFixed(4)} ${+v.scale.toFixed(4)}`)}</keyframeAnimation></param>` +
        `<param name="rotation"><keyframeAnimation>${kf(v => +(-v.rot).toFixed(3))}</keyframeAnimation></param>` +
        `</adjust-transform>`;
    }

    /* ---------- loose shots ---------- */
    const whole = (d) => Math.floor(d * tb.rate) / tb.rate;        // the same frame-exact length the assets are written with
    const loose = [];                                              // {it, a, b, start, lane} in spine order; anchors are added below
    const unit = o.posUnit ?? 100 / H;
    // framing of one shot (conform, reframe, punch, horizon) with any adjustment layer above it folded in
    function looseAdj(it, a, len, start) {
      const c = it.c, sw = it.m.width || 1920, sh = it.m.height || 1080; let conform = '', pos = 0;
      if (Math.abs(sw / sh - W / H) > 0.01) {
        const k = Math.max(W / sw, H / sh), room = Math.max(0, (sw * k - W) / 2);
        conform = '<adjust-conform type="fill"/>'; pos = -((c.reframe && c.reframe[S.project.ratio]) || 0) * room * unit;
      }
      const rMax = SQ.cutRotMax(c), pu = c.punch && c.punch.s > 1 ? c.punch : null, s0 = (pu ? pu.s : 1) * (rMax ? SQ.rotZoom(rMax, W, H) : 1);
      const px = pu ? pos * pu.s + (0.5 - pu.x) * W * pu.s * unit : pos, py = pu ? (pu.y - 0.5) * H * pu.s * unit : 0;
      const over = L.layers.filter(x => x.l.enabled && x.end > it.start + 1e-6 && x.start < it.end - 1e-6);
      const at = (f) => {
        const r = SQ.cutRot(c, len ? f / len : 0); if (!over.length) return { x: px, y: py, s: s0, r };
        const v = SQ.activeFx(L, Math.min(it.end - 1e-4, it.start + f / tb.rate + 1e-6)), th = -v.rot * Math.PI / 180, C = Math.cos(th), N = Math.sin(th);
        return { x: v.x * pScale / H * 100 + v.scale * (C * px - N * py), y: -v.y * pScale / H * 100 + v.scale * (N * px + C * py), s: s0 * v.scale, r: r - v.rot };
      };
      const n = (v) => +v.toFixed(4) + 0;
      if (!over.length && !(c.rotKeys && c.rotKeys.length === 3)) {
        const v = at(0), attrs = (n(v.x) || n(v.y) ? ` position="${n(v.x)} ${n(v.y)}"` : '') + (n(v.s) !== 1 ? ` scale="${n(v.s)} ${n(v.s)}"` : '') + (n(v.r) ? ` rotation="${n(v.r)}"` : '');
        return conform + (attrs ? `<adjust-transform${attrs}/>` : '');
      }
      const times = new Set([0, Math.round(len / 2), len]);
      for (const x of over) {
        const fx = { ...SQ.FX_DEFAULT, ...(x.l.fx || {}) }, p = tb.fr(x.start) - a, q = tb.fr(x.end) - a, m0 = tb.fr(x.start + (fx.delay || 0)) - a, m1 = tb.fr(x.end - (fx.early || 0)) - a;
        for (const f of [p - 1, p, m0, m1, q - 1, q]) if (f >= 0 && f <= len) times.add(f);
        for (let f = Math.max(0, m0), step = Math.max(1, Math.round(tb.rate / 5)); f < Math.min(len, m1); f += step) times.add(f);
      }
      const fr = [...times].sort((p, q) => p - q), kf = (fn) => fr.map(f => `<keyframe time="${addT(start, tb.rt(f))}" value="${fn(at(f))}" interp="linear" curve="linear"/>`).join('');
      return conform + '<adjust-transform>' +
        `<param name="position"><keyframeAnimation>${kf(v => `${n(v.x)} ${n(v.y)}`)}</keyframeAnimation></param>` +
        `<param name="scale"><keyframeAnimation>${kf(v => `${n(v.s)} ${n(v.s)}`)}</keyframeAnimation></param>` +
        `<param name="rotation"><keyframeAnimation>${kf(v => n(v.r))}</keyframeAnimation></param></adjust-transform>`;
    }
    // Where a shot starts in its clip, and its speed map. The map runs over the whole file, so both ends can be pulled out later.
    // time and value both count from the file's own start (its timecode when it has one).
    function looseTime(fl, it, a, len, info, fileStart, srcIn, fileDur) {
      const segs = fl.segs.filter(s => s.end > it.start + 1e-6 && s.start < it.end - 1e-6), T = [0], sp = [];
      segs.forEach((s, i) => { const t = i === segs.length - 1 ? len : Math.max(T[i], Math.min(len, tb.fr(s.end) - a)); T.push(t); sp.push(s.seg.speed / 100); });
      const zero = srcRat(tb, info, fileStart, 0);
      if (sp.every(x => x === 1)) return { start: srcRat(tb, info, fileStart, srcIn), map: '' };
      const in0 = (info ? Math.round(srcIn * info.ts / info.fd) * info.fd / info.ts : tb.fr(srcIn) / tb.rate) * tb.rate;    // source frames, on the timeline's rate
      const pre = Math.max(0, Math.floor(in0 / sp[0] + 1e-6)), V = [in0]; sp.forEach((x, i) => V.push(V[i] + (T[i + 1] - T[i]) * x));
      const post = Math.max(0, Math.floor((fileDur * tb.rate - V[V.length - 1]) / sp[sp.length - 1]));
      const pts = [[0, Math.max(0, in0 - pre * sp[0])], ...T.map((t, i) => [pre + t, V[i]]), [pre + len + post, V[V.length - 1] + post * sp[sp.length - 1]]];
      const keep = pts.filter((p, i) => !i || p[0] > pts[i - 1][0]).filter((p, i, all) => {                                   // drop points on a straight line
        const l = all[i - 1], r = all[i + 1]; return !l || !r || Math.abs((p[1] - l[1]) / (p[0] - l[0]) - (r[1] - p[1]) / (r[0] - p[0])) > 1e-6;
      });
      const val = (f) => (Math.abs(f - Math.round(f)) < 1e-9 ? tb.rt(Math.round(f)) : `${Math.round(f * tb.num * 100)}/${tb.den * 100}s`);
      return { start: addT(zero, tb.rt(pre)), map: `<timeMap>${keep.map(p => `<timept time="${addT(zero, tb.rt(p[0]))}" value="${addT(zero, val(p[1]))}" interp="linear"/>`).join('')}</timeMap>` };
    }
    if (o.loose) L.folders.forEach((fl) => fl.cuts.forEach((it) => {
      const a = tb.fr(it.start), b = tb.fr(it.end), len = b - a; cursor = b; if (len < 1) return;
      const nm = X(it.m ? it.m.name.replace(/\.[^.]+$/, '') : 'Missing clip');
      if (!it.m) { loose.push({ it, a, b, start: '0s', lane: 0 }); spine.push({ xml: (anch) => `<gap name="${nm}" offset="${tb.rt(a)}" start="0s" duration="${tb.rt(len)}">${anch}</gap>` }); return; }
      const t = looseTime(fl, it, a, len, it.m.tcInfo, it.m.tc || 0, it.srcIn, whole(it.m.duration)), gr = SQ.gradeFor(it), vol = SQ.cutVol(it.c); let grade = '';
      if (gr) {                                                    // the graded file rides above its original, same frames, same speed
        const ga = gradeAsset[it.m.id + '|' + gr.g.name], gIn = Math.max(0, it.srcIn - gr.srcStart), g = looseTime(fl, it, a, len, ga.info, ga.startSec, gIn, whole(gr.g.duration || it.m.duration));
        grade = `\n        <asset-clip ref="${ga.id}" lane="1" offset="${t.start}" name="${X(gr.g.name.replace(/\.[^.]+$/, ''))}" start="${g.start}" duration="${tb.rt(len)}" format="${ga.fmt}" tcFormat="NDF">${realTime(it.m)}${g.map}${looseAdj(it, a, len, g.start)}</asset-clip>`;
      }
      const v = vol != null && it.m.hasAudio !== false ? `<adjust-volume amount="${vol <= -96 ? -96 : +vol.toFixed(1)}dB"/>` : '';
      loose.push({ it, a, b, start: t.start, lane: gr ? 1 : 0 });
      spine.push({ xml: (anch) => `<asset-clip ref="${assetOf[it.m.id]}" offset="${tb.rt(a)}" name="${nm}" start="${t.start}" duration="${tb.rt(len)}" format="${fmtIds[it.m.id]}" tcFormat="NDF">${realTime(it.m)}${t.map}${looseAdj(it, a, len, t.start)}${v}${grade}${anch}</asset-clip>` });
      if (it.short) warnings.push(`Shot ${it.gi + 1} runs out of footage`);
    }));
    else L.folders.forEach((fl) => {
      const mid = id('r');
      let inner = [], off = 0;
      const s0 = tb.fr(fl.start), s1 = tb.fr(fl.end), dTl = s1 - s0;
      const plain = fl.segs.every(s => s.seg.speed === 100);
      // frame-exact retime map: per segment, source frames = round(timeline frames × speed),
      // so FCP reads back exactly the speed set in Sequeno (no 140% → 141% drift)
      const T = [0], V = [0];
      fl.segs.forEach((sg, i) => {
        const t = i === fl.segs.length - 1 ? dTl : tb.fr(sg.end) - s0;
        V.push(V[V.length - 1] + (t - T[T.length - 1]) * sg.seg.speed / 100); T.push(t);   // exact (sub-frame) source time
      });
      const mapF = (tf) => {
        for (let k = 1; k < T.length; k++) if (tf <= T[k] || k === T.length - 1) {
          const span = T[k] - T[k - 1]; return Math.round(V[k - 1] + (span ? (tf - T[k - 1]) / span : 0) * (V[k] - V[k - 1]));
        }
        return 0;
      };
      let prevB = 0;
      for (const it of fl.cuts) {
        // inner cut boundary = its timeline end mapped through the retime map
        const bnd = it === fl.cuts[fl.cuts.length - 1] ? Math.ceil(V[V.length - 1] - 1e-6) : mapF(tb.fr(it.end) - s0);
        const lenF = Math.max(1, bnd - prevB); prevB = bnd;
        if (!it.m) continue;
        const inF = tb.fr((it.m.tc || 0) + it.srcIn);
        const inRat = srcRat(tb, it.m.tcInfo, it.m.tc || 0, it.srcIn);   // exact source timecode of the cut's first frame
        // fill (crop) like the Sequeno viewer when the footage aspect differs from the project,
        // plus the per-ratio reframe offset as a horizontal position (FCP pixels in project space)
        const sw = it.m.width || 1920, sh = it.m.height || 1080;
        // conform + transform (reframe position, horizon rotation with its cover zoom) for a clip whose
        // local time starts at frame startF — shared by the original and the graded clip on lane 1
        const mkAdj = (startF) => {
          let conform = '', pos = 0;
          if (Math.abs(sw / sh - W / H) > 0.01) {
            const k = Math.max(W / sw, H / sh), maxShift = Math.max(0, (sw * k - W) / 2);
            const ref = (it.c.reframe && it.c.reframe[S.project.ratio]) || 0;
            conform = `<adjust-conform type="fill"/>`; pos = ref && maxShift ? +(-ref * maxShift * (o.posUnit ?? 100 / H)).toFixed(4) : 0;
          }
          const rMax = SQ.cutRotMax(it.c), pu = it.c.punch && it.c.punch.s > 1 ? it.c.punch : null;
          if (!pos && !rMax && !pu) return conform;
          const unit = o.posUnit ?? 100 / H;
          let px = pos, py = 0, zs = 1;
          if (pu) { zs = pu.s; px = +(pos * pu.s + (0.5 - pu.x) * W * pu.s * unit).toFixed(4); py = +((pu.y - 0.5) * H * pu.s * unit).toFixed(4); }
          let attrs = px || py ? ` position="${px} ${py}"` : '', inner = '';
          if (pu && !rMax) attrs += ` scale="${zs} ${zs}"`;
          if (rMax) {
            const z = +(SQ.rotZoom(rMax, W, H) * zs).toFixed(4);
            attrs += ` scale="${z} ${z}"`;
            if (it.c.rotKeys && it.c.rotKeys.length === 3) {
              const ks = [[0, 0], [Math.round(lenF / 2), 0.5], [lenF, 1]];
              inner = `<param name="rotation"><keyframeAnimation>${ks.map(([df, f]) => `<keyframe time="${tb.rt(startF + df)}" value="${+SQ.cutRot(it.c, f).toFixed(3)}" interp="linear" curve="linear"/>`).join('')}</keyframeAnimation></param>`;
            } else attrs += ` rotation="${+(it.c.rot || 0).toFixed(3)}"`;
          }
          return conform + (inner ? `<adjust-transform${attrs}>${inner}</adjust-transform>` : `<adjust-transform${attrs}/>`);
        };
        let adj = realTime(it.m) + mkAdj(inF);
        const ac = `asset-clip ref="${assetOf[it.m.id]}" offset="${tb.rt(off)}" name="${X(it.m.name.replace(/\.[^.]+$/, ''))}" start="${inRat}" duration="${tb.rt(lenF)}" format="${fmtIds[it.m.id]}" tcFormat="NDF"`;
        // graded file on lane 1, same source range as the original underneath (anchored at the cut's start)
        let gradeXml = '';
        const gr = SQ.gradeFor(it);
        if (gr) {
          const ga = gradeAsset[it.m.id + '|' + gr.g.name];
          const gStart = srcRat(tb, ga.info, ga.startSec, Math.max(0, it.srcIn - gr.srcStart));   // same source frame as the original underneath
          const gAdj = mkAdj(tb.fr(ga.startSec + Math.max(0, it.srcIn - gr.srcStart)));
          gradeXml = `<asset-clip ref="${ga.id}" lane="1" offset="${inRat}" name="${X(gr.g.name.replace(/\.[^.]+$/, ''))}" start="${gStart}" duration="${tb.rt(lenF)}" format="${ga.fmt}" tcFormat="NDF">${realTime(it.m)}${gAdj}</asset-clip>`;
        }
        const vol = SQ.cutVol(it.c);
        if (vol != null && it.m.hasAudio !== false) adj += `<adjust-volume amount="${vol <= -96 ? -96 : +vol.toFixed(1)}dB"/>`;
        inner.push(adj || gradeXml ? `<${ac}>${adj}${gradeXml}</asset-clip>` : `<${ac}/>`);
        if (it.short) warnings.push(`${fl.f.name} shot ${it.cutIndex + 1} runs out of footage`);
        off += lenF;
      }
      res.push(`<media id="${mid}" name="${X(fl.f.name)}">
      <sequence format="${seqFmt}" duration="${tb.rt(off)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
        <spine>
          ${inner.join('\n          ')}
        </spine>
      </sequence>
    </media>`);
      let tm = '';
      if (!plain) {
        // source values may fall between frames; express them on a 100× finer timescale
        const rtx = (f) => (Math.abs(f - Math.round(f)) < 1e-9 ? tb.rt(Math.round(f)) : `${Math.round(f * tb.num * 100)}/${tb.den * 100}s`);
        const pts = T.map((t, k) => `<timept time="${tb.rt(t)}" value="${rtx(V[k])}" interp="linear"/>`);
        tm = `<timeMap>\n          ${pts.join('\n          ')}\n        </timeMap>`;
      }
      const xf = layerTransformXML(fl, s0, dTl);
      spine.push({ xml: (anch) => `<ref-clip ref="${mid}" offset="${tb.rt(s0)}" name="${X(fl.f.name)}" start="0s" duration="${tb.rt(dTl)}">${tm ? '\n        ' + tm : ''}${xf ? '\n        ' + xf : ''}${anch}\n      </ref-clip>` });
      cursor = s1;
    });

    // anchored items attached to the first spine element at offset 0 (= timeline 0)
    let anchors = '';
    const over = new Map(), headAt = o.loose && first <= 0 && loose.length ? loose[0].start : '0s';      // a connected clip counts from its parent's own start
    if (musicId) {
      // music is trimmed to the edit length so the FCP project ends where the edit ends
      const g = S.song, durF = Math.min(Math.floor(g.duration * tb.rate), Math.max(cursor, 1));
      const mk = [];
      g.downbeats.forEach(d => { const t = g.beats[d]; if (t >= 0 && tb.fr(t) < durF && d >= g.startBeat) mk.push(`<marker start="${tb.rt(tb.fr(t))}" duration="${tb.rt(1)}" value="Bar ${Math.round((d - g.startBeat) / 4) + 1}"/>`); });
      if (g.dropBeat != null && tb.fr(g.beats[g.dropBeat]) < durF) {
        const dF = tb.fr(g.beats[g.dropBeat]), at = mk.findIndex(x => +/start="(\d+)/.exec(x)[1] > dF * tb.num);
        mk.splice(at < 0 ? mk.length : at, 0, `<marker start="${tb.rt(dF)}" duration="${tb.rt(1)}" value="DROP"/>`);
      }
      const voice = L.cuts.filter(it => SQ.isVoice(it.c)).map(it => [tb.fr(it.start), tb.fr(it.end)]);
      let duck = '';
      if (voice.length) {
        const r = Math.max(1, Math.round(tb.rate / 4)), kf = [];
        voice.forEach(([a, b]) => { kf.push([Math.max(0, a - r), 0], [a, SQ.DUCK_DB], [b, SQ.DUCK_DB], [Math.min(durF, b + r), 0]); });
        kf.sort((p, q) => p[0] - q[0]);
        duck = `<adjust-volume><param name="amount"><keyframeAnimation>${kf.map(([f, db]) => `<keyframe time="${tb.rt(f)}" value="${db}dB"/>`).join('')}</keyframeAnimation></param></adjust-volume>\n          `;
      }
      anchors += `\n        <asset-clip ref="${musicId}" lane="-1" offset="${headAt}" name="${X(g.fileName.replace(/\.[^.]+$/, ''))}" start="0s" duration="${tb.rt(durF)}" audioRole="music">\n          ${duck}${mk.join('\n          ')}\n        </asset-clip>`;
    }
    // texts → greedy non-overlapping connected storylines
    const items = L.texts.map((tl, i) => ({ tl, i, a: tb.fr(tl.start), b: tb.fr(tl.end) })).filter(x => x.b > x.a && (x.tl.t.alphaFile || o.titles)).sort((p, q) => p.a - q.a);
    const lanes = [];
    for (const it of items) { let ln = lanes.find(l => l.end <= it.a); if (!ln) { ln = { end: 0, list: [] }; lanes.push(ln); } ln.list.push(it); ln.end = it.b; }
    let tsN = 1;
    lanes.forEach((ln, li) => {
      const parts = []; let pos = 0;
      for (const it of ln.list) {
        if (it.a > pos && !o.loose) parts.push(`<gap name="Gap" offset="${tb.rt(pos)}" start="0s" duration="${tb.rt(it.a - pos)}"/>`);
        const nm = 'T' + String(it.i + 1).padStart(2, '0');
        // loose: the title hangs on the shot it starts over, so it moves with that shot
        const host = o.loose && (loose.find(x => it.a >= x.a && it.a < x.b) || loose[loose.length - 1]);
        const at = host ? `lane="${li + 2}" offset="${addT(host.start, tb.rt(it.a - host.a))}"` : `offset="${tb.rt(it.a)}"`;
        if (it.tl.t.alphaFile) parts.push(`<asset-clip ref="${alphaOf[it.tl.t.id]}" ${at} name="${nm} ${X(it.tl.t.text)}" start="0s" duration="${tb.rt(it.b - it.a)}" format="${fmtIds.alpha}"/>`);
        else {
          const ts = 'ts' + (tsN++), fs = it.tl.t.style === 'caption' ? 54 : it.tl.t.style === 'title' ? 110 : 90;
          parts.push(`<title ref="${titleFx}" ${at} name="${nm} ${X(it.tl.t.text)}" start="0s" duration="${tb.rt(it.b - it.a)}">
            <text><text-style ref="${ts}">${SQ.copyLines(it.tl.t.text).map(X).join('\n')}</text-style></text>
            <text-style-def id="${ts}"><text-style font="Helvetica Neue" fontSize="${fs * o.scale}" fontFace="Bold" fontColor="${SQ.titleRGB(it.tl).join(' ')} 1" alignment="center"/></text-style-def>
          </title>`);
        }
        if (host) over.set(host, (over.get(host) || '') + '\n        ' + parts.pop());
        pos = it.b;
      }
      if (!o.loose) anchors += `\n        <spine lane="${li + 1}" offset="0s" name="Sequeno Text ${li + 1}">\n          ${parts.join('\n          ')}\n        </spine>`;
    });

    const spineXml = spine.map((s, i) => s.xml((i === 0 ? anchors : '') + (o.loose ? over.get(loose[i - (spine.length - loose.length)]) || '' : ''))).join('\n      ');
    const total = Math.max(cursor, 1);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
    ${res.join('\n    ')}
  </resources>
  <library>
    <event name="Sequeno">
      <project name="${X(S.project.name)} (${S.project.ratio})">
        <sequence format="${seqFmt}" duration="${tb.rt(total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
      ${spineXml}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
    return { xml, warnings };
  };

  /* ---------- After Effects ExtendScript ---------- */
  SQ.buildJSX = function (o) {
    const L = SQ.layout(), g = SQ.grid();
    const [bw, bh] = RES[S.project.ratio]; const W = bw * o.scale, H = bh * o.scale;
    const fps = parseFloat(o.fps), dur = Math.max(1, L.end + 1);
    const r2 = (x) => Math.round(x * 100) / 100;
    const MT = SQ.MOTION;
    const texts = L.texts.map((tl, i) => {
      const tt = tl.t, o2 = { name: 'T' + String(i + 1).padStart(2, '0'), text: SQ.copyLines(tt.text).join('\r'), start: +tl.start.toFixed(4), dur: +(tl.end - tl.start).toFixed(4), style: tt.style, y: tt.y ?? 0.5, fill: SQ.titleRGB(tl), hold: tl.end >= L.end - 0.05 };
      if (['kinetic', 'title', 'caption'].includes(tt.style)) return o2;
      // same layout + timings as the Sequeno viewer (motion.js)
      const lay = SQ.layoutText(tt, W, H), u = lay.u;
      const left = tt.style === 'legal' || tt.style === 'callout';
      o2.delay = tt.style === 'callout' ? MT.T.calloutLine * 0.75 : 0;
      // each line → pieces (text layers). A count-up line becomes prefix | number | suffix so the
      // number can grow without moving the rest — exactly how the viewer lays it out.
      o2.lines = lay.lines.map((ln, li) => {
        // every piece is centre-justified at its measured centre (same Pretendard metrics as the viewer);
        // tested in AE 2026: centre placement is exact, left/right justification was not reliable here
        const piece = (run, cx, off) => ({ text: run.text, x: r2(cx), just: 'C', off, size: r2(MT.SIZE[run.size] * u), font: MT.FONT[MT.WEIGHT[run.size]] });
        let pieces;
        if (ln.count) {
          pieces = []; let off = 0;
          for (const run of ln.runs) {
            const chars = ln.chars.filter(c => c.run === run), x0 = ln.x0 + chars[0].x, w = chars.reduce((a, c) => a + c.w, 0);
            const p = piece(run, x0 + w / 2, off);
            if (run.count) p.count = { target: run.count.target, dec: run.count.dec };
            pieces.push(p); off += chars.length;
          }
        } else pieces = [piece(ln.runs[0], left ? ln.x0 + ln.width / 2 : W / 2, 0)];
        return { text: ln.text, li, px: r2(ln.px), base: r2(ln.base), pieces };
      });
      if (tt.style === 'callout') { const gm = SQ.calloutGeom(tt, W, H, lay); o2.callout = { ax: r2(gm.ax), ay: r2(gm.ay), ly: r2(gm.ly), lx: r2(gm.labelX), r: r2(gm.r), sw: r2(Math.max(1, u * 0.0022)) }; }
      return o2;
    });
    const TM = { stagger: MT.T.stagger, charDur: MT.T.charDur, lineGap: MT.T.lineGap, countDur: MT.T.countDur, exit: MT.T.exit, calloutLine: MT.T.calloutLine };
    const bars = (g.downbeats || []).filter(d => d >= (g.startBeat || 0)).map(d => ({ t: +SQ.beatTime(d).toFixed(4), n: Math.round((d - (g.startBeat || 0)) / 4) + 1 })).filter(b => b.t <= dur);
    const J = JSON.stringify;
    const music = S.song ? (o.musicRoot.endsWith('/') ? o.musicRoot : o.musicRoot + '/') + S.song.fileName : '';
    return `// Sequeno → After Effects  (${S.project.name}, ${S.project.ratio}, ${fps}fps)
// File > Scripts > Run Script File… to run this.
// Each title becomes a comp (T01, T02…) and is queued as High Quality with Alpha.
// Bring the rendered T01.mov files back into Sequeno and they are placed in the FCPXML.
(function () {
  app.beginUndoGroup("Sequeno import");
  var W = ${W}, H = ${H}, FPS = ${fps}, DUR = ${dur.toFixed(3)};
  var TEXTS = ${J(texts)};
  var BARS = ${J(bars)};
  var MUSIC = ${J(music)};
  var ALPHA_DIR = ${J(o.alphaRoot)};
  var folder = app.project.items.addFolder("Sequeno_${S.project.name.replace(/[^\w-]/g, '_')}");
  var master = app.project.items.addComp("SQ_MASTER_${S.project.ratio.replace(':', 'x')}", W, H, 1, DUR, FPS);
  master.parentFolder = folder;
  var beats = master.layers.addNull(DUR); beats.name = "BEATS"; beats.enabled = false;
  for (var b = 0; b < BARS.length; b++) beats.property("Marker").setValueAtTime(BARS[b].t, new MarkerValue("Bar " + BARS[b].n));
  if (MUSIC) { try { var mf = new File(MUSIC); if (mf.exists) { var mi = app.project.importFile(new ImportOptions(mf)); mi.parentFolder = folder; master.layers.add(mi).moveToEnd(); } } catch (e) {} }
  var TM = ${J(TM)};
  function setFont(td, name) { try { td.font = name; } catch (e) {} }
  function easeKeys(prop) { for (var k = 1; k <= prop.numKeys; k++) { try { var ez = new KeyframeEase(0, 75); prop.setTemporalEaseAtKey(k, prop.value instanceof Array ? [ez, ez, ez].slice(0, prop.value.length) : [ez]); } catch (e) {} } }
  // Motion templates (rise / countup / callout / legal): one text layer per line,
  // per-character rise via an Expression Selector, clipped by a mask under the line.
  function buildMotion(c, T) {
    for (var n = 0; n < T.lines.length; n++) {
      var Ln = T.lines[n];
      for (var q = 0; q < Ln.pieces.length; q++) {
      var P = Ln.pieces[q];
      var lyr = c.layers.addText(P.text); lyr.name = T.name + "_L" + (n + 1) + (Ln.pieces.length > 1 ? "_" + (q + 1) : "");
      var sp = lyr.property("Source Text"), td = sp.value;
      td.fontSize = P.size; setFont(td, P.font);
      td.applyFill = true; td.fillColor = T.fill; td.applyStroke = false;
      td.justification = ParagraphJustification.CENTER_JUSTIFY;
      sp.setValue(td);
      lyr.property("Position").setValue([P.x, Ln.base]);
      if (T.style === "legal") {
        var lo = lyr.property("Opacity"); lo.setValueAtTime(0, 0); lo.setValueAtTime(0.3, 100);
      } else {
        // count-up: the number layer grows 0 → target with an expo ease (right-aligned to its unit)
        if (P.count) {
          sp.expression = "var a = time - " + T.delay + " - " + Ln.li + " * " + TM.lineGap + ";\\n" +
            "var p = Math.min(Math.max(a / " + TM.countDur + ", 0), 1);\\n" +
            "var e = p >= 1 ? 1 : 1 - Math.pow(2, -10 * p);\\n" +
            "(" + P.count.target + " * e).toFixed(" + P.count.dec + ");";
        }
        var anim = lyr.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
        anim.name = "SQ Rise";
        anim.property("ADBE Text Animator Properties").addProperty("ADBE Text Position 3D").setValue([0, Ln.px * 1.05, 0]);
        var sel = anim.property("ADBE Text Selectors").addProperty("ADBE Text Expressible Selector");
        sel.property("ADBE Text Expressible Amount").expression =
          "var a = time - " + T.delay + " - " + Ln.li + " * " + TM.lineGap + " - (textIndex - 1 + " + P.off + ") * " + TM.stagger + ";\\n" +
          "var p = Math.min(Math.max(a / " + TM.charDur + ", 0), 1);\\n100 * Math.pow(1 - p, 3);";
        // mask: keep only the band above this line's baseline (characters rise out of it)
        var mk = lyr.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
        var shp = new Shape(), top = -Ln.px * 1.26, bot = Ln.px * 0.3;
        shp.vertices = [[-W * 2, top], [W * 2, top], [W * 2, bot], [-W * 2, bot]]; shp.closed = true;
        mk.property("ADBE Mask Shape").setValue(shp);
      }
      var op = lyr.property("Opacity");
      if (!T.hold) { op.setValueAtTime(Math.max(0, T.dur - TM.exit), 100); op.setValueAtTime(T.dur, 0); }
      }
    }
    if (T.callout) {
      var G = T.callout, sl = c.layers.addShape(); sl.name = T.name + "_callout";
      sl.property("Position").setValue([0, 0]);
      var root = sl.property("ADBE Root Vectors Group");
      var stroke = function (grp) { var s = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke"); s.property("ADBE Vector Stroke Color").setValue(T.fill); s.property("ADBE Vector Stroke Width").setValue(G.sw); };
      // crosshair marker
      var dot = root.addProperty("ADBE Vector Group"); dot.name = "marker";
      var el = dot.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Ellipse");
      el.property("ADBE Vector Ellipse Size").setValue([G.r * 2, G.r * 2]); el.property("ADBE Vector Ellipse Position").setValue([G.ax, G.ay]);
      var cr = dot.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group"), cs = new Shape();
      cs.vertices = [[G.ax - G.r * 0.55, G.ay], [G.ax + G.r * 0.55, G.ay]]; cs.closed = false; cr.property("ADBE Vector Shape").setValue(cs);
      var cr2 = dot.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group"), cs2 = new Shape();
      cs2.vertices = [[G.ax, G.ay - G.r * 0.55], [G.ax, G.ay + G.r * 0.55]]; cs2.closed = false; cr2.property("ADBE Vector Shape").setValue(cs2);
      stroke(dot);
      var dop = dot.property("ADBE Vector Transform Group").property("ADBE Vector Group Opacity"); dop.setValueAtTime(0, 0); dop.setValueAtTime(0.2, 100);
      // leader line drawn with Trim Paths
      var ld = root.addProperty("ADBE Vector Group"); ld.name = "leader";
      var lp = ld.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group"), ls = new Shape();
      ls.vertices = [[G.ax, G.ay - G.r], [G.ax, G.ly], [G.lx, G.ly]]; ls.closed = false; lp.property("ADBE Vector Shape").setValue(ls);
      stroke(ld);
      var tr = ld.property("ADBE Vectors Group").addProperty("ADBE Vector Filter - Trim");
      var te = tr.property("ADBE Vector Trim End"); te.setValueAtTime(0.1, 0); te.setValueAtTime(0.1 + TM.calloutLine, 100); easeKeys(te);
      var so = sl.property("Opacity"); so.setValueAtTime(Math.max(0, T.dur - TM.exit), 100); so.setValueAtTime(T.dur, 0);
    }
  }
  function JSON_str(s) { return '"' + String(s).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"') + '"'; }
  for (var i = 0; i < TEXTS.length; i++) {
    var T = TEXTS[i];
    var c = app.project.items.addComp(T.name, W, H, 1, Math.max(T.dur, 1 / FPS), FPS);
    c.parentFolder = folder;
    if (T.lines) {
      buildMotion(c, T);
      var inM = master.layers.add(c); inM.startTime = T.start; inM.name = T.name;
      var rq0 = app.project.renderQueue.items.add(c), om0 = rq0.outputModule(1);
      try { om0.applyTemplate("High Quality with Alpha"); } catch (e) {}
      try { var d0 = new Folder(ALPHA_DIR); if (!d0.exists) d0.create(); om0.file = new File(d0.fsName + "/" + T.name + ".mov"); } catch (e) {}
      continue;
    }
    var lyr = c.layers.addText(T.text);
    var sp = lyr.property("Source Text"), td = sp.value;
    td.fontSize = Math.round(H * (T.style === "title" ? 0.09 : T.style === "caption" ? 0.045 : 0.07));
    td.applyFill = true; td.fillColor = T.fill; td.justification = ParagraphJustification.CENTER_JUSTIFY;
    sp.setValue(td);
    lyr.property("Position").setValue([W / 2, T.style === "caption" ? H * 0.8 : H * T.y]);
    var op = lyr.property("Opacity");
    op.setValueAtTime(0, 0); op.setValueAtTime(Math.min(0.2, T.dur / 3), 100);
    op.setValueAtTime(Math.max(0, T.dur - 0.15), 100); op.setValueAtTime(T.dur, 0);
    var inMaster = master.layers.add(c); inMaster.startTime = T.start; inMaster.name = T.name;
    var rq = app.project.renderQueue.items.add(c), om = rq.outputModule(1);
    try { om.applyTemplate("High Quality with Alpha"); } catch (e) {}
    try { var d = new Folder(ALPHA_DIR); if (!d.exists) d.create(); om.file = new File(d.fsName + "/" + T.name + ".mov"); } catch (e) {}
  }
  master.openInViewer();
  app.endUndoGroup();
  var msg = "Sequeno: made " + TEXTS.length + " title comps and " + BARS.length + " bar markers.\\nCheck the render queue.";
  if ($.global.SEQUENO_SILENT) $.global.SEQUENO_LAST = msg; else alert(msg);   // silent when run from automation
})();
`;
  };

  // For the colourist: every source range the edit uses (+ handles), merged per clip, with timecodes.
  SQ.buildColorCSV = function (o, handleFrames = 12) {
    const tb = timebase(o.fps), L = SQ.layout(), h0 = SQ.handles ? SQ.handles() : handleFrames;
    const tc = (m, s) => SQ.fmtTC(Math.max(0, (m.tc || 0) + s), Math.round(m.fps || tb.rate));
    const byMedia = new Map();
    for (const it of L.cuts) {
      if (!it.m) continue;
      const h = h0 / (it.m.fps || tb.rate), a = Math.max(0, it.srcIn - h), b = Math.min(it.m.duration || 1e9, it.srcOut + h);
      const list = byMedia.get(it.m) || []; list.push([a, b, it]); byMedia.set(it.m, list);
    }
    const rows = [['source_file', 'range_in_tc', 'range_out_tc', 'duration_s', 'used_by_cuts', 'graded_file']];
    for (const [m, list] of byMedia) {
      list.sort((p, q) => p[0] - q[0]);
      const merged = [];
      for (const r of list) { const last = merged[merged.length - 1]; if (last && r[0] <= last[1]) { last[1] = Math.max(last[1], r[1]); last[2].push(r[2]); } else merged.push([r[0], r[1], [r[2]]]); }
      for (const [a, b, its] of merged) rows.push([m.name, tc(m, a), tc(m, b), (b - a).toFixed(2), its.map(i => `${i.folderIndex + 1}-${i.cutIndex + 1}`).join(' '), [...new Set(its.map(i => { const r = SQ.gradeFor(i); return r ? r.g.name : ''; }).filter(Boolean))].join(' ')]);
    }
    return rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n') + '\n';
  };

  SQ.buildSRT = function () {
    const L = SQ.layout();
    const ts = (t) => { const ms = Math.round(t * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, r = ms % 1000; const p = (n, k = 2) => String(n).padStart(k, '0'); return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`; };
    return L.texts.slice().sort((a, b) => a.start - b.start).map((tl, i) => `${i + 1}\n${ts(tl.start)} --> ${ts(tl.end)}\n${SQ.copyLines(tl.t.text).join('\n')}\n`).join('\n');
  };

  SQ.buildProject = function () {
    const song = S.song ? { ...S.song, url: undefined, peaks: Array.from(S.song.peaks, v => Math.round(v * 1000) / 1000) } : null;
    return JSON.stringify({ app: 'Sequeno', version: 1, project: S.project, brief: S.brief, board: S.board, media: S.media.map(m => ({ ...m, url: undefined, grades: m.grades ? m.grades.map(g => ({ ...g, url: undefined })) : undefined })), folders: S.folders, texts: S.texts, layers: S.layers, song }, null, 1);
  };
  SQ.loadProject = function (json) {
    let o; try { o = JSON.parse(json); } catch (e) { o = {}; }
    if (o.app !== 'Sequeno') throw new Error('This is not a Sequeno project file');
    SQ.mutate('open project', () => {
      Object.assign(S.project, o.project); S.brief = o.brief || S.brief;
      S.media = o.media; SQ.relinkDemo(); S.folders = o.folders; S.texts = o.texts || []; S.layers = o.layers || []; S.board = o.board || [];
      if (o.song) { o.song.peaks = Float32Array.from(o.song.peaks || []); S.song = o.song; } else S.song = null;
      S.sel = null;
    });
    SQ.showBrief(); SQ.clearHistory(); SQ.pause(); SQ.audioEl.removeAttribute('src');
    const demoSong = S.song && S.song.name === SQ.DEMO_SONG; if (demoSong) SQ.loadDemoSong();
    const missing = S.media.filter(m => !m.synthetic).length;
    return [missing ? `Add your ${missing === 1 ? 'clip' : missing + ' clips'} again and they link by name.` : '', S.song && !demoSong ? 'Add the track again too.' : ''].filter(Boolean).join(' ');
  };

  SQ.matchAlpha = function (files) {
    const out = [];
    SQ.mutate('alpha', () => {
      for (const f of files) {
        const mm = /T(\d{1,3})/i.exec(f.name); if (!mm) continue;
        const t = S.texts[+mm[1] - 1]; if (!t) continue;
        t.alphaFile = f.name; out.push(`T${mm[1]} ← ${f.name}`);
      }
    });
    return out;
  };

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  SQ.download = download;

  SQ.initExport = function () {
    const dlg = $('exportDlg');
    // horizon check: runs when the dialog opens (cuts not checked yet), fix is one click
    let lvRows = null, lvBusy = false;
    const lvLabel = (r) => `${r.it.folderIndex + 1}-${r.it.cutIndex + 1} ${r.it.m ? r.it.m.name.replace(/\.[^.]+$/, '').slice(-12) : ''}`;
    const runLevel = async () => {
      if (lvBusy || !S.folders.length) return; lvBusy = true; $('lvApply').disabled = true;
      lvRows = await SQ.levelCheck((k, n) => { $('lvStatus').textContent = `Checking ${k} of ${n}…`; });
      const fix = lvRows.filter(r => r.d.action === 'fix'), rev = lvRows.filter(r => r.d.action === 'review' || r.d.action === 'unknown');
      const own = lvRows.some(r => r.it.m && !r.it.m.synthetic);
      $('lvStatus').textContent = !own ? 'needs your own footage' : fix.length ? `${fix.length} tilted` : 'all level';
      $('lvList').innerHTML = (own ? [...fix, ...rev] : []).map(r => `<div class="${r.d.action === 'fix' ? '' : 'muted'}">${esc(lvLabel(r))}: ${esc(r.d.why)}</div>`).join('');
      $('lvApply').disabled = !fix.length; lvBusy = false;
    };
    const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    $('lvRun').onclick = runLevel;
    $('lvApply').onclick = () => { const n = SQ.applyLevel(lvRows || []); $('lvStatus').textContent = `${SQ.count(n, 'shot')} levelled`; $('lvApply').disabled = true; };
    $('btnExport').onclick = () => {
      $('exMsg').textContent = ''; dlg.showModal();
      const L = SQ.layout(); if (L.cuts.some(it => it.m && !it.c.levelChecked)) runLevel();
    };
    const opts = () => ({ mediaRoot: $('exMediaRoot').value, gradeRoot: $('exGradeRoot').value, musicRoot: $('exMusicRoot').value, alphaRoot: $('exAlphaRoot').value, fps: $('exFps').value, scale: +$('exRes').value, titles: $('exTitles').checked, loose: $('exShots').value === 'loose' });
    $('exShots').onchange = () => { dlg.querySelector('[data-ex=fcpxml] span').textContent = $('exShots').value === 'loose' ? 'Loose shots, ready to trim' : 'Groups, speed and titles'; };
    const base = () => `${S.project.name}_${S.project.ratio.replace(':', 'x')}`;
    dlg.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => {
      const k = b.dataset.ex, o = opts();
      if (!S.folders.length && k !== 'json') { $('exMsg').textContent = 'Make an edit first with Auto edit.'; return; }
      if (k === 'fcpxml' && (lvRows || []).some(r => r.d.action === 'fix' && !r.it.c.levelChecked) && !confirm('Some shots are tilted. Export without levelling them?')) return;
      if (k === 'fcpxml') { const r = SQ.buildFCPXML(o); download(base() + '.fcpxml', r.xml, 'application/xml'); $('exMsg').textContent = 'Saved. In Final Cut Pro choose File > Import > XML.' + (r.warnings.length ? '\n' + [...new Set(r.warnings)].slice(0, 4).join('\n') : ''); }
      if (k === 'jsx') { download(base() + '_AE.jsx', SQ.buildJSX(o), 'text/javascript'); $('exMsg').textContent = 'Saved. In After Effects choose File > Scripts > Run Script File. Titles use the Pretendard font.'; }
      if (k === 'srt') { download(base() + '.srt', SQ.buildSRT(), 'text/plain'); $('exMsg').textContent = 'Saved.'; }
      if (k === 'color') { download(base() + '_color_ranges.csv', SQ.buildColorCSV(o), 'text/csv'); $('exMsg').textContent = `Saved with ${SQ.handles()}-frame handles.`; }
      if (k === 'json') { download(S.project.name + '.sequeno.json', SQ.buildProject(), 'application/json'); $('exMsg').textContent = 'Saved.'; }
    });
    $('fileAlpha').onchange = (e) => { const r = SQ.matchAlpha([...e.target.files]); $('exMsg').textContent = r.length ? 'Matched:\n' + r.join('\n') : 'No match. File names need a number such as T01.'; e.target.value = ''; };
    $('fileProject').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { $('exMsg').textContent = 'Project opened. ' + SQ.loadProject(await f.text()); } catch (err) { $('exMsg').textContent = 'Could not open: ' + err.message; } e.target.value = ''; };
  };
})(window.SQ);
