/* Sequeno — read the start timecode of a QuickTime / MP4 file (tmcd track).
 * Works on any random-access reader, so the same code runs on a browser File and in Node tests.
 *   SQ.readTimecode(reader) → { seconds, frames, fps, timescale, frameDuration, dropFrame, label } | null
 *   reader = { size, read(offset, length) → Promise<ArrayBuffer> }
 * seconds is real time (frames × frameDuration / timescale), the value FCPXML uses for an asset's start.
 */
(function (root) {
  'use strict';
  const SQ = root.SQ || (root.SQ = {});
  const fourcc = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta']);

  function* boxes(dv, start, end) {
    let o = start;
    while (o + 8 <= end) {
      let size = dv.getUint32(o), type = fourcc(dv, o + 4), hdr = 8;
      if (size === 1) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; } else if (size === 0) size = end - o;
      if (size < hdr || o + size > end) return;
      yield { type, start: o, body: o + hdr, end: o + size };
      o += size;
    }
  }
  function find(dv, start, end, path) {
    for (const b of boxes(dv, start, end)) {
      if (b.type !== path[0]) continue;
      if (path.length === 1) return b;
      const r = find(dv, b.body, b.end, path.slice(1)); if (r) return r;
    }
    return null;
  }

  SQ.readTimecode = async function (reader) {
    // 1. locate moov at the top level (it may sit after mdat)
    let off = 0, moov = null;
    while (off + 16 <= reader.size) {
      const h = new DataView(await reader.read(off, 16));
      let size = h.getUint32(0); const type = fourcc(h, 4);
      if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = reader.size - off;
      if (size < 8) break;
      if (type === 'moov') { moov = { off, size }; break; }
      off += size;
    }
    if (!moov) return null;
    const dv = new DataView(await reader.read(moov.off, moov.size));
    // 2. find a track whose handler is 'tmcd'
    for (const trak of boxes(dv, 8, dv.byteLength)) {
      if (trak.type !== 'trak') continue;
      const hdlr = find(dv, trak.body, trak.end, ['mdia', 'hdlr']);
      if (!hdlr || fourcc(dv, hdlr.body + 8) !== 'tmcd') continue;
      const stsd = find(dv, trak.body, trak.end, ['mdia', 'minf', 'stbl', 'stsd']);
      if (!stsd) continue;
      const e = stsd.body + 8;                                     // first sample entry
      if (fourcc(dv, e + 4) !== 'tmcd') continue;
      const flags = dv.getUint32(e + 20), timescale = dv.getUint32(e + 24), frameDuration = dv.getUint32(e + 28), nominal = dv.getUint8(e + 32);
      const stco = find(dv, trak.body, trak.end, ['mdia', 'minf', 'stbl', 'stco']) || find(dv, trak.body, trak.end, ['mdia', 'minf', 'stbl', 'co64']);
      if (!stco) continue;
      const chunk = stco.type === 'co64' ? Number(dv.getBigUint64(stco.body + 8)) : dv.getUint32(stco.body + 8);
      const frames = new DataView(await reader.read(chunk, 4)).getInt32(0);
      const fps = timescale / frameDuration, df = !!(flags & 1);
      const n = nominal || Math.round(fps);
      const ff = frames % n, ss = Math.floor(frames / n) % 60, mm = Math.floor(frames / n / 60) % 60, hh = Math.floor(frames / n / 3600);
      const p = (x) => String(x).padStart(2, '0');
      return { seconds: frames * frameDuration / timescale, frames, fps, timescale, frameDuration, dropFrame: df, label: `${p(hh)}:${p(mm)}:${p(ss)}${df ? ';' : ':'}${p(ff)}` };
    }
    return null;
  };

  // Track handlers present in the file (vide / soun / tmcd …) — used to know whether a file has audio.
  SQ.probeTracks = async function (reader) {
    let off = 0;
    while (off + 16 <= reader.size) {
      const h = new DataView(await reader.read(off, 16));
      let size = h.getUint32(0); const type = fourcc(h, 4);
      if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = reader.size - off;
      if (size < 8) break;
      if (type === 'moov') {
        const dv = new DataView(await reader.read(off, size)), out = [];
        for (const trak of boxes(dv, 8, dv.byteLength)) { if (trak.type !== 'trak') continue; const hd = find(dv, trak.body, trak.end, ['mdia', 'hdlr']); if (hd) out.push(fourcc(dv, hd.body + 8)); }
        return out;
      }
      off += size;
    }
    return null;
  };

  // Nominal frame rate of the first video track (mdhd timescale / first stts delta), e.g. 24, 30, 29.97.
  // Phone footage has no timecode track, so this is the only place its rate comes from.
  SQ.probeVideoRate = async function (reader) {
    let off = 0;
    while (off + 16 <= reader.size) {
      const h = new DataView(await reader.read(off, 16));
      let size = h.getUint32(0); const type = fourcc(h, 4);
      if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = reader.size - off;
      if (size < 8) break;
      if (type === 'moov') {
        const dv = new DataView(await reader.read(off, size));
        for (const trak of boxes(dv, 8, dv.byteLength)) {
          if (trak.type !== 'trak') continue;
          const hd = find(dv, trak.body, trak.end, ['mdia', 'hdlr']); if (!hd || fourcc(dv, hd.body + 8) !== 'vide') continue;
          const md = find(dv, trak.body, trak.end, ['mdia', 'mdhd']), st = find(dv, trak.body, trak.end, ['mdia', 'minf', 'stbl', 'stts']);
          if (!md || !st) return null;
          const ts = dv.getUint8(md.body) === 1 ? dv.getUint32(md.body + 20) : dv.getUint32(md.body + 12);
          const n = dv.getUint32(st.body + 4); if (!n) return null;
          // most common delta (variable-rate phone clips: first entry can be an odd one)
          let best = 0, bestN = 0;
          for (let i = 0; i < Math.min(n, 64); i++) { const c = dv.getUint32(st.body + 8 + i * 8), d = dv.getUint32(st.body + 12 + i * 8); if (c > bestN) { bestN = c; best = d; } }
          return best ? ts / best : null;
        }
        return null;
      }
      off += size;
    }
    return null;
  };

  // Browser convenience: reader over a File/Blob
  SQ.blobReader = (blob) => ({ size: blob.size, read: (o, l) => blob.slice(o, o + l).arrayBuffer() });
})(typeof window !== 'undefined' ? window : globalThis);
