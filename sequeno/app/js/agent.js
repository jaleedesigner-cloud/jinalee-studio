/* Sequeno: the command line. A typed request becomes a list of operations, shown first and applied on a click.
 * Requests are matched by rules in this file, in English or Korean. Nothing is sent anywhere. */
(function (SQ) {
  'use strict';
  const S = SQ.S;
  const $ = (id) => document.getElementById(id);

  /* ---------- executor ---------- */
  const fIdx = (n) => S.folders[(n | 0) - 1];
  function folderByTag(tag) { return S.folders.find(f => f.cuts.length && f.cuts.every(c => (SQ.media(c.mediaId) || {}).tag === tag)) || S.folders.find(f => f.cuts.some(c => (SQ.media(c.mediaId) || {}).tag === tag)); }
  function targetFolders(op) {
    if (op.folder) return fIdx(op.folder) ? [fIdx(op.folder)] : [];
    if (op.tag) { const f = folderByTag(op.tag); return f ? [f] : []; }
    return S.folders.slice();
  }

  function scaleCuts(op) {
    const g = SQ.grid(), L = SQ.layout(), k = op.value || 0.5;
    const fromB = op.scope === 'drop' && g.dropBeat != null ? g.dropBeat : -Infinity;
    const fs = new Set(targetFolders(op)), end = (L.cuts[L.cuts.length - 1] || {}).c; let changed = 0;
    for (const fl of L.folders) {
      if (!fs.has(fl.f)) continue;
      const pool = [...new Set(fl.f.cuts.map(c => c.mediaId))];
      const out = [], added = new Set(); let rel = 0;
      for (let i = 0; i < fl.f.cuts.length; i++) {
        const c = fl.f.cuts[i], abs = fl.startB + rel;
        if (abs < fromB - 1e-6) { out.push(c); rel += c.beats; continue; }
        if (k < 1 && c === end) { out.push(c); rel += c.beats; continue; }          // the closing shot holds
        if (k < 1 && c.beats >= 1) {
          // the shot put in between: not a clip already next to it, and a new one each time while there are any
          const next = fl.f.cuts[i + 1], at = pool.indexOf(c.mediaId), ring = pool.map((_, n) => pool[(at + 1 + n) % pool.length]);
          const near = [c.mediaId, next && next.mediaId], fits = ring.filter(id => !near.includes(id)), quiet = fits.filter(id => !end || id !== end.mediaId);
          const alt = quiet.find(id => !added.has(id)) || quiet[0] || fits[0] || ring[0], half = c.beats / 2, extra = { ...c, id: SQ.uid('c'), mediaId: alt, beats: half };
          delete extra.b; added.add(alt); out.push({ ...c, beats: half }, extra); changed++;
        } else if (k > 1 && fl.f.cuts[i + 1] && c.beats + fl.f.cuts[i + 1].beats <= 8) {
          out.push({ ...c, beats: c.beats + fl.f.cuts[i + 1].beats }); rel += fl.f.cuts[i + 1].beats; i++; changed++;
        } else out.push(c);
        rel += c.beats;
      }
      fl.f.cuts = out;
    }
    SQ.layout().folders.forEach(fl => SQ.assignIns(fl.f, fl.startB));
    return changed;
  }

  function exec(op) {
    switch (op.op) {
      case 'set_folder_speed': { const fs = targetFolders(op); fs.forEach(f => { SQ.normalizeRetime(f); f.retime = [{ beats: SQ.folderBeats(f), speed: Math.max(5, op.value) }]; }); SQ.fitIns(); return fs.length; }
      case 'set_cut_speed': { const f = fIdx(op.folder); return f && SQ.setCutSpeed(f, (op.cut | 0) - 1, Math.max(5, op.value)) ? 1 : 0; }
      case 'blade_speed': { const r = SQ.bladeSpeed(op.value != null ? op.value : S.playhead); if (r && op.beats) r.folder.retime[r.segIndex].speed = Math.max(5, op.beats); if (r) S.sel = { kind: 'retime', id: r.folder.id, sub: r.segIndex }; return r ? 1 : 0; }
      case 'group_cuts': { const f = fIdx(op.folder); if (!f) return 0; const g = SQ.groupCuts(f, (op.cut | 0) - 1, ((op.value || op.cut) | 0) - 1); if (g) S.sel = { kind: 'folder', id: g.id }; return g ? 1 : 0; }
      case 'set_segment_speed': { const f = fIdx(op.folder); if (!f || !f.retime[(op.segment | 0) - 1]) return 0; f.retime[(op.segment | 0) - 1].speed = Math.max(5, op.value); SQ.fitIns(); return 1; }
      case 'ramp_before_drop': { const r = SQ.applyDropRamp(op.value || 35, op.beats || 1); SQ.fitIns(); return r ? 1 : 0; }
      case 'scale_cut_unit': return scaleCuts(op);
      case 'set_cut_unit': { const fs = targetFolders(op); fs.forEach(f => SQ.resplitFolder(f, op.value || 1)); return fs.length; }
      case 'nudge_cut': {
        const f = fIdx(op.folder); if (!f) return 0; const i = (op.cut | 0) - 1, a = f.cuts[i - 1], c = f.cuts[i]; if (!a || !c) return 0;
        const d = op.value; if (a.beats + d < 0.5 || c.beats - d < 0.5) return 0;
        a.beats += d; c.beats -= d; c.in = Math.max(0, c.in); return 1;
      }
      case 'set_cut_in': { const c = fIdx(op.folder) && fIdx(op.folder).cuts[(op.cut | 0) - 1]; if (!c || op.value == null) return 0; c.in = Math.max(0, +op.value); c.inLocked = true; return 1; }
      case 'set_cut_audio': {
        if (op.folder == null) { if (op.value == null) delete S.project.clipVol; else S.project.clipVol = +op.value; return 1; }
        const f = fIdx(op.folder); if (!f) return 0;
        const cs = op.cut == null ? f.cuts : [f.cuts[(op.cut | 0) - 1]].filter(Boolean);
        cs.forEach(c => { if (op.value == null) delete c.vol; else c.vol = +op.value; }); return cs.length;
      }
      case 'add_text': {
        const t = op.value != null ? op.value : S.playhead;
        const b = Math.max(SQ.grid().startBeat || 0, Math.round(SQ.timeBeat(t) * 2) / 2);
        const tt = { id: SQ.uid('t'), text: op.text || 'Title', beat: b, beats: op.beats || 4, style: SQ.defaultStyle(op.text || ''), y: SQ.defaultTextY(), alphaFile: null };
        S.texts.push(tt); S.sel = { kind: 'text', id: tt.id }; return 1;
      }
      case 'edit_text': { const t = S.texts[(op.cut | 0) - 1]; if (!t) return 0; t.text = op.text; return 1; }
      case 'set_text_style': {
        if (!SQ.STYLES[op.text]) return 0;
        const ts = op.cut ? [S.texts[(op.cut | 0) - 1]].filter(Boolean) : S.texts;
        ts.forEach(t => { t.style = op.text; }); return ts.length;
      }
      case 'remove_text': { if (op.cut == null) { const n = S.texts.length; S.texts = []; return n; } const n0 = S.texts.length; S.texts.splice((op.cut | 0) - 1, 1); return n0 - S.texts.length; }
      case 'move_text': { const t = S.texts[(op.cut | 0) - 1]; if (!t || op.value == null) return 0; t.beat = Math.round(SQ.timeBeat(op.value) * 2) / 2; return 1; }
      case 'set_ratio': { if (!SQ.RATIOS[op.ratio]) return 0; S.project.ratio = op.ratio; return 1; }
      case 'move_folder': {
        const f = op.folder ? fIdx(op.folder) : folderByTag(op.tag); if (!f) return 0;
        const from = S.folders.indexOf(f); let to = op.value === -1 || op.value == null ? S.folders.length - 1 : (op.value | 0) - 1;
        to = Math.max(0, Math.min(S.folders.length - 1, to)); if (to === from) return 0;
        S.folders.splice(from, 1); S.folders.splice(to, 0, f);
        SQ.layout().folders.forEach(fl => SQ.assignIns(fl.f, fl.startB)); return 1;
      }
      case 'set_length': case 'auto_edit': {
        const len = op.op === 'set_length' ? op.value : S.brief.length;
        if (op.op === 'set_length') { S.brief.length = len; const sel = $('briefLen'), cu = $('briefLenCustom'); if ([...sel.options].some(o => +o.value === len)) { sel.value = String(len); if (cu) cu.value = ''; } else if (cu) cu.value = String(len); }
        SQ.autoEdit({ length: len, tempo: S.brief.tempo, copy: S.texts.length ? S.texts.map(t => t.text) : S.brief.copy }); return 1;
      }
      case 'seek': SQ.seek(op.value || 0); return 1;
      default: return 0;
    }
  }

  SQ.applyOps = function (ops) {
    if (ops.length === 1 && ops[0].op === 'undo') { return SQ.undo() ? 1 : 0; }
    let n = 0;
    SQ.mutate('agent', () => { for (const op of ops) n += exec(op) || 0; });
    if (!n) SQ.dropStep();
    return n;
  };

  function describe(op) {
    const F = (n) => { const f = fIdx(n); return f ? f.name : `group ${n} (missing)`; };
    const tgt = op.folder ? F(op.folder) : op.tag ? (SQ.TAGS[op.tag] || {}).label || op.tag : 'every group';
    switch (op.op) {
      case 'set_folder_speed': return `Set ${tgt} to ${op.value}% speed`;
      case 'set_cut_speed': return `Set shot ${op.cut} in ${F(op.folder)} to ${op.value}% speed`;
      case 'blade_speed': return `Split speed at ${SQ.fmtS(op.value != null ? op.value : S.playhead)}${op.beats ? `, then ${op.beats}%` : ''}`;
      case 'group_cuts': return `Group shots ${op.cut} to ${op.value || op.cut} in ${F(op.folder)}`;
      case 'set_segment_speed': return `Set part ${op.segment} of ${F(op.folder)} to ${op.value}% speed`;
      case 'ramp_before_drop': return `Slow to ${op.value || 35}% for ${op.beats || 1} beat before the drop`;
      case 'scale_cut_unit': return `Cut ${op.value < 1 ? 'twice as fast' : 'half as often'} ${op.scope === 'drop' ? 'after the drop' : 'in ' + tgt}`;
      case 'set_cut_unit': return `Recut ${tgt} every ${op.value} beats`;
      case 'nudge_cut': return `Start shot ${op.cut} in ${F(op.folder)} ${Math.abs(op.value)} beats ${op.value > 0 ? 'later' : 'earlier'}`;
      case 'set_cut_in': return `Start shot ${op.cut} in ${F(op.folder)} at ${SQ.fmtS(op.value)} of its clip`;
      case 'set_cut_audio': return `Clip sound for ${op.folder == null ? 'every shot' : (op.cut ? `shot ${op.cut} in ` : '') + F(op.folder)}: ${op.value == null ? 'default' : op.value <= -96 ? 'off' : op.value + ' dB'}`;
      case 'add_text': return `Add “${op.text}” at ${SQ.fmtS(op.value != null ? op.value : S.playhead)}`;
      case 'edit_text': return `Change title ${op.cut} to “${op.text}”`;
      case 'set_text_style': return `Set ${op.cut ? 'title ' + op.cut : 'every title'} to ${SQ.STYLES[op.text] || op.text}`;
      case 'remove_text': return op.cut == null ? 'Remove every title' : `Remove title ${op.cut}`;
      case 'move_text': return `Move title ${op.cut} to ${SQ.fmtS(op.value)}`;
      case 'set_ratio': return `Switch to ${op.ratio}`;
      case 'move_folder': return `Move ${op.folder ? F(op.folder) : tgt} to ${op.value === -1 || op.value == null ? 'the end' : op.value === 1 ? 'the start' : 'position ' + op.value}`;
      case 'set_length': return `Make a ${op.value} second version`;
      case 'auto_edit': return 'Run Auto edit again';
      case 'seek': return `Go to ${SQ.fmtS(op.value)}`;
      case 'undo': return 'Undo the last change';
      default: return op.op;
    }
  }

  /* ---------- Korean requests ---------- */
  const ORD = { 첫: 1, 한: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7 };
  const TAGWORDS = { texture: /텍스처|매크로|스와치/, product: /제품|히어로/, model: /모델|인물/, usage: /사용|바르는/, package: /패키지|로고|엔딩/ };
  function folderRef(t) {
    let m = /(\d+)\s*번?\s*(?:째|번째)?\s*폴더/.exec(t) || /폴더\s*(\d+)/.exec(t);
    if (m) return +m[1];
    m = /(첫|두|세|네|다섯|여섯|일곱)\s*번?째?\s*폴더/.exec(t); if (m) return ORD[m[1]];
    if (/마지막\s*폴더/.test(t)) return S.folders.length;
    const byName = S.folders.findIndex(f => f.name && t.includes(f.name)); if (byName >= 0) return byName + 1;
    return null;
  }
  function tagRef(t) { for (const [k, re] of Object.entries(TAGWORDS)) if (re.test(t)) return k; return null; }

  function parseRule(text) {
    const t = text.replace(/\s+/g, ' ').trim(); const ops = [];
    const pct = /(\d+(?:\.\d+)?)\s*%/.exec(t), times = /(\d+(?:\.\d+)?)\s*배속?/.exec(t);
    const sec = /(\d+(?:\.\d+)?)\s*초/.exec(t), bar = /(\d+)\s*마디/.exec(t);
    const fr = folderRef(t), tag = tagRef(t);
    if (/^(되돌|취소|undo|ctrl.?z)/i.test(t) || /되돌려|원래대로/.test(t)) return [{ op: 'undo' }];
    const quoted = /['"“”‘’「」『』](.+?)['"“”‘’「」『』]/.exec(t);
    if (quoted && /텍스트|자막|카피|문구|타이틀|넣/.test(t)) {
      let at = null; if (sec) at = +sec[1]; else if (bar) at = SQ.beatTime((SQ.grid().startBeat || 0) + (+bar[1] - 1) * 4);
      const len = /(\d+)\s*박/.exec(t);
      ops.push({ op: 'add_text', text: quoted[1], value: at, beats: len ? +len[1] : 4 });
      return ops;
    }
    const styleWord = /카운트|숫자/.test(t) ? 'countup' : /라이즈|올라오|마스크/.test(t) ? 'rise' : /콜아웃|라벨|지시선/.test(t) ? 'callout' : /고지|심의|법적|디스클레이머/.test(t) ? 'legal' : null;
    if (styleWord && /모션|템플릿|스타일|로|처럼|효과/.test(t)) { const n = /(\d+)\s*번?\s*(?:째)?\s*(?:텍스트|자막|카피)|(?:텍스트|자막|카피)\s*(\d+)/.exec(t); return [{ op: 'set_text_style', cut: n ? +(n[1] || n[2]) : null, text: styleWord }]; }
    if (/텍스트|자막/.test(t) && /지워|삭제|빼/.test(t)) { const n = /(\d+)\s*번?/.exec(t); ops.push({ op: 'remove_text', cut: /전부|모두|다 /.test(t) || !n ? null : +n[1] }); return ops; }
    if (/9\s*[:x]\s*16|세로|릴스|틱톡|쇼츠/.test(t)) return [{ op: 'set_ratio', ratio: '9:16' }];
    if (/16\s*[:x]\s*9|가로/.test(t)) return [{ op: 'set_ratio', ratio: '16:9' }];
    if (/1\s*[:x]\s*1|정사각/.test(t)) return [{ op: 'set_ratio', ratio: '1:1' }];
    if (/4\s*[:x]\s*5|피드/.test(t)) return [{ op: 'set_ratio', ratio: '4:5' }];
    if (sec && /(초|짜리)\s*(로|버전|짜리|맞춰)|줄여|늘려/.test(t) && !/속도/.test(t)) return [{ op: 'set_length', value: +sec[1] }];
    if (/자동\s*편집|다시\s*(편집|만들|짜)/.test(t)) return [{ op: 'auto_edit' }];
    if (/드롭/.test(t) && /슬로우|느리|램프|천천/.test(t)) return [{ op: 'ramp_before_drop', value: pct ? +pct[1] : 35, beats: /반\s*박/.test(t) ? 0.5 : /(\d+)\s*박/.test(t) ? +/(\d+)\s*박/.exec(t)[1] : 1 }];
    if (/컷/.test(t) && !/\d+\s*번?째?\s*컷/.test(t) && /빠르게|짧게|잘게|촘촘|많이|빨리/.test(t)) return [{ op: 'scale_cut_unit', value: 0.5, scope: /드롭|후반|하이라이트|클라이맥스/.test(t) ? 'drop' : null, folder: fr, tag: fr ? null : tag }];
    if (/컷/.test(t) && !/\d+\s*번?째?\s*컷/.test(t) && /느리게|길게|여유|천천|적게/.test(t)) return [{ op: 'scale_cut_unit', value: 2, scope: /드롭|후반/.test(t) ? 'drop' : null, folder: fr, tag: fr ? null : tag }];
    const cutN = /(\d+)\s*번?\s*(?:째|번째)?\s*컷/.exec(t);
    if (cutN && /당겨|앞으로|밀어|뒤로|늦게|빨리/.test(t) && fr) {
      const amt = /반\s*박/.test(t) ? 0.5 : /(\d+(?:\.\d+)?)\s*박/.test(t) ? +/(\d+(?:\.\d+)?)\s*박/.exec(t)[1] : 0.5;
      return [{ op: 'nudge_cut', folder: fr, cut: +cutN[1], value: /당겨|앞으로|빨리/.test(t) ? -amt : amt }];
    }
    if ((fr || tag) && /맨\s*앞|처음|앞으로/.test(t) && !/속도/.test(t)) return [{ op: 'move_folder', folder: fr, tag: fr ? null : tag, value: 1 }];
    if ((fr || tag) && /맨\s*뒤|마지막|끝/.test(t) && !/속도/.test(t)) return [{ op: 'move_folder', folder: fr, tag: fr ? null : tag, value: -1 }];
    if (/묶|그룹|컴파운드/.test(t) && fr) {
      const r = /(\d+)\s*[~\-–]\s*(\d+)\s*번?째?\s*컷/.exec(t) || /(\d+)\s*번?째?\s*컷/.exec(t);
      if (r) return [{ op: 'group_cuts', folder: fr, cut: +r[1], value: +(r[2] || r[1]) }];
    }
    if (/나눠|나누|블레이드|자르/.test(t) && /속도/.test(t)) return [{ op: 'blade_speed', value: sec ? +sec[1] : null, beats: pct ? +pct[1] : null }];
    if (cutN && fr && (pct || times || /빠르게|느리게|슬로우/.test(t))) {
      const v = pct ? +pct[1] : times ? +times[1] * 100 : /느리|슬로우/.test(t) ? 50 : 200;
      return [{ op: 'set_cut_speed', folder: fr, cut: +cutN[1], value: v }];
    }
    if (pct || times || /속도|느리게|빠르게|슬로우/.test(t)) {
      const fs = fr ? [fr] : tag && folderByTag(tag) ? [S.folders.indexOf(folderByTag(tag)) + 1] : null;
      let v = pct ? +pct[1] : times ? +times[1] * 100 : null;
      if (v == null) { const cur = fs ? fIdx(fs[0]).retime[0].speed : 100; v = Math.round(cur * (/느리|슬로우/.test(t) ? 0.75 : 1.25) / 5) * 5; }
      if (fs) return [{ op: 'set_folder_speed', folder: fs[0], value: v }];
      if (/전체|모든|다/.test(t)) return [{ op: 'set_folder_speed', folder: null, value: v }];
      const sel = S.sel && (S.sel.kind === 'folder' || S.sel.kind === 'retime') ? S.folders.findIndex(f => f.id === S.sel.id) + 1 : 0;
      if (sel) return [{ op: 'set_folder_speed', folder: sel, value: v }];
      return { ask: 'Which group? For example: “Product at 140%”.' };
    }
    if (sec && /가|이동|보여/.test(t)) return [{ op: 'seek', value: +sec[1] }];
    return { ask: 'I did not catch that. Try one of the suggestions below.' };
  }

  function parseEnglish(text) {
    const t = text.replace(/\s+/g, ' ').trim().toLowerCase();
    const num = (re) => { const m = re.exec(t); return m ? +m[1] : null; };
    const pct = num(/(\d+(?:\.\d+)?)\s*%/) ?? (num(/(\d+(?:\.\d+)?)\s*x\b/) != null ? num(/(\d+(?:\.\d+)?)\s*x\b/) * 100 : null);
    const sec = num(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/), bar = num(/\bbar\s*(\d+)/), shot = num(/\b(?:shot|cut)\s*(\d+)/), titleN = num(/\b(?:title|text)\s*(\d+)/);
    const named = S.folders.findIndex(f => f.name && t.includes(f.name.toLowerCase())) + 1, fr = num(/\b(?:group|folder)\s*(\d+)/) || named || (/\blast group\b/.test(t) ? S.folders.length : null) || null;
    const quoted = /["“'‘](.+?)["”'’](?=\s|$|[.,])/.exec(text), drop = /\bdrop\b/.test(t), quick = /\b(faster|quicker|shorter|tighter|more cuts)\b/.test(t), slow = /\b(slower|longer|calmer|fewer cuts)\b/.test(t);
    if (/^(undo|revert|go back)/.test(t)) return [{ op: 'undo' }];
    if (quoted && !titleN) return [{ op: 'add_text', text: quoted[1], value: sec ?? (bar ? SQ.beatTime((SQ.grid().startBeat || 0) + (bar - 1) * 4) : null), beats: 4 }];
    if (quoted) return [{ op: 'edit_text', cut: titleN, text: quoted[1] }];
    if (/\b(titles?|texts?)\b/.test(t) && /\b(remove|delete)\b/.test(t)) return [{ op: 'remove_text', cut: titleN }];
    const ratio = /\b(9|16|4|1)\s*[:x]\s*(16|9|5|1)\b/.exec(t);
    if (ratio && SQ.RATIOS[ratio[1] + ':' + ratio[2]]) return [{ op: 'set_ratio', ratio: ratio[1] + ':' + ratio[2] }];
    if (/\b(vertical|reels?|tiktok|shorts)\b/.test(t)) return [{ op: 'set_ratio', ratio: '9:16' }];
    if (/\b(square)\b/.test(t)) return [{ op: 'set_ratio', ratio: '1:1' }];
    if (/\b(horizontal|landscape|wide)\b/.test(t)) return [{ op: 'set_ratio', ratio: '16:9' }];
    if (drop && /\b(before|into)\b/.test(t) && /\b(slow|ramp)/.test(t)) return [{ op: 'ramp_before_drop', value: pct ?? 35, beats: 1 }];
    if (shot && fr && pct) return [{ op: 'set_cut_speed', folder: fr, cut: shot, value: pct }];
    if (shot && pct) { const it = (SQ._L || SQ.layout()).cuts[shot - 1]; if (it) return [{ op: 'set_cut_speed', folder: it.folderIndex + 1, cut: it.cutIndex + 1, value: pct }]; }
    if (fr && /\b(first|start|beginning)\b/.test(t)) return [{ op: 'move_folder', folder: fr, value: 1 }];
    if (fr && /\b(last|end)\b/.test(t)) return [{ op: 'move_folder', folder: fr, value: -1 }];
    if (pct) { if (fr) return [{ op: 'set_folder_speed', folder: fr, value: pct }]; if (/\b(all|everything|every)\b/.test(t)) return [{ op: 'set_folder_speed', folder: null, value: pct }]; return { ask: 'Which group? For example: “Product at 140%”.' }; }
    if (quick || slow) return [{ op: 'scale_cut_unit', value: quick ? 0.5 : 2, scope: drop ? 'drop' : null, folder: drop ? null : fr }];
    if (sec && /\b(go to|jump|show)\b/.test(t)) return [{ op: 'seek', value: sec }];
    if (sec) return [{ op: 'set_length', value: sec }];
    if (/\b(auto edit|again|recut|start over)\b/.test(t)) return [{ op: 'auto_edit' }];
    return { ask: 'I did not catch that. Try one of the suggestions below.' };
  }

  /* ---------- chat UI ---------- */
  function addMsg(cls, html) { const d = document.createElement('div'); d.className = 'msg ' + cls; d.innerHTML = html; $('chatLog').appendChild(d); $('chatLog').scrollTop = 1e9; return d; }
  SQ.agentSay = (text) => addMsg('bot', SQ.esc(text));
  SQ.agentSys = (text) => addMsg('sys', SQ.esc(text));

  function proposePlan(reply, ops) {
    const d = addMsg('bot', `${SQ.esc(reply || '')}<div class="plan"><ol>${ops.map(o => `<li>${SQ.esc(describe(o))}</li>`).join('')}</ol>
      <div class="plan-actions"><button class="small primary" data-a="ok">Apply</button><button class="small" data-a="no">Cancel</button></div></div>`);
    d.querySelector('[data-a=ok]').onclick = () => {
      let n = 0; try { n = SQ.applyOps(ops); } catch (e) { SQ.agentSay('Could not apply: ' + e.message); }
      d.querySelector('.plan-actions').innerHTML = n ? '<span class="small ok">Applied. ⌘Z to undo.</span>' : '<span class="small warn-txt">Nothing changed. The target is outside this edit.</span>';
    };
    d.querySelector('[data-a=no]').onclick = () => { d.querySelector('.plan-actions').innerHTML = '<span class="small muted">Cancelled</span>'; };
  }

  function handle(text) {
    addMsg('user', SQ.esc(text));
    if (!S.folders.length && !/자동|데모|auto|demo/i.test(text)) { SQ.agentSay('There is no edit yet. Run Auto edit first.'); return; }
    const r = /[ㄱ-힣]/.test(text) ? parseRule(text) : parseEnglish(text);
    if (r.ask) return SQ.agentSay(r.ask);
    if (r.length === 1 && r[0].op === 'undo') { SQ.agentSay(SQ.undo() ? 'Undone.' : 'Nothing to undo.'); return; }
    if (r.length === 1 && r[0].op === 'seek') { SQ.seek(r[0].value); SQ.agentSay(`At ${SQ.fmtS(r[0].value)}.`); return; }   // nothing to apply or undo
    proposePlan('', r);
  }

  SQ.initAgent = function () {
    const chips = ['Cut faster after the drop', 'Product at 140%', 'Slow before the drop', 'Add “Pure glow” at 3s', 'Make it 30 seconds'];
    $('chips').innerHTML = chips.map(c => `<button class="chip" type="button">${SQ.esc(c)}</button>`).join('');
    $('chips').onclick = (e) => { if (e.target.classList.contains('chip')) handle(e.target.textContent); };
    $('chatForm').onsubmit = (e) => { e.preventDefault(); const v = $('chatInput').value.trim(); if (!v) return; $('chatInput').value = ''; handle(v); };
    const talk = $('talk'); $('chatInput').onfocus = () => { talk.classList.add('open'); $('chatLog').scrollTop = 1e9; };
    document.addEventListener('pointerdown', (e) => { if (!talk.contains(e.target)) talk.classList.remove('open'); });
  };
  SQ._parseRule = parseRule; SQ._parseEnglish = parseEnglish; SQ._describe = describe;
})(window.SQ);
