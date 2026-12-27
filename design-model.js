// The design view's shared model: reads Eurobeam files, knows section sizes, makes the 3D shapes and
// compares the calculations with the drawing. No page or network code, so scripts/check.js can test it.
//
// Coordinates are millimetres: x to the right and y down the drawing sheet, z up from ground floor level.
// A beam's path runs from its R1 end to its R2 end along its top; a column's runs from base to head.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.qprDesignModel = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ----- Eurobeam files (.eub is XML; read without DOMParser so it also works in Node) -----
  const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');
  const attrs = s => { const o = {}; s.replace(/([\w.:-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { o[k] = unesc(v); }); return o; };
  const tag = (text, name) => { const m = new RegExp('<' + name + '(\\s[^>]*)?>').exec(text); return m ? attrs(m[1] || '') : null; };

  function parseEub(text) {
    if (!/<EUROBEAM>/.test(text)) throw new Error('This is not a Eurobeam file');
    const file = tag(text, 'FILE') || {}, project = tag(text, 'PROJECT') || {}, list = tag(text, 'ITEMLIST') || {};
    const items = [];
    const re = /<ITEM_(\d+)(\s[^>]*)>([\s\S]*?)<\/ITEM_\1>/g;
    let m;
    while ((m = re.exec(text))) {
      const a = attrs(m[2]), id = m[1], loads = [];
      const lr = /<LOAD_(\d+)(\s[^>]*)>/g;
      let l;
      while ((l = lr.exec(m[3]))) {
        const b = attrs(l[2]);
        loads.push({ type: b.LoadType || 'P', cls: b.LoadClass || b.LoadDur || '', desc: (b.Desc || b.LoadName || '').trim(), w1: b.LoadXPw1 || b.LoadXP || '', w2: b.LoadXPw2 || '', from: b.LoadStartPos || '', to: b.LoadEndPos || '', ow: b.IsOWLoad === 'Y' });
      }
      const label = list['Item_' + id] || '';
      const sec = /\[[^\]]*\]\s*(.*)$/.exec(label);
      items.push({ id, type: a.ItemType || '', name: (a.Location || '').trim(), span: num(a.Span || a.Length), section: sec ? sec[1].trim() : '', loads });
    }
    return { program: file.Originator || '', date: file.FileDate || '', by: file.Author || '', saved: project.LastSaved || '', equation: project.DesignEquation || '', items };
  }
  const num = s => { const n = parseFloat(s); return isFinite(n) ? n : null; };
  const refOf = w => { const m = /#(\d+)R(\d)/.exec(w || ''); return m ? { item: m[1], end: Number(m[2]) } : null; };
  // '0.7', '-0.7', 'L' -> metres from R1
  const posOf = (s, span) => /^\s*L\s*$/i.test(s) ? span : num(s);

  // ----- sections -----
  // h, b, tw, tf in mm (steel section tables)
  const STEEL = {
    '178x102x19 UB': [177.8, 101.2, 4.8, 7.9], '203x102x23 UB': [203.2, 101.8, 5.4, 9.3], '203x133x25 UB': [203.2, 133.2, 5.7, 7.8], '203x133x30 UB': [206.8, 133.9, 6.4, 9.6],
    '254x102x22 UB': [254, 101.6, 5.7, 6.8], '254x146x31 UB': [251.4, 146.1, 6, 8.6], '254x146x37 UB': [256, 146.4, 6.3, 10.9], '254x146x43 UB': [259.6, 147.3, 7.2, 12.7],
    '305x165x40 UB': [303.4, 165, 6, 10.2], '152x152x23 UC': [152.4, 152.2, 5.8, 6.8], '152x152x30 UC': [157.6, 152.9, 6.5, 9.4], '152x152x37 UC': [161.8, 154.4, 8, 11.5],
    '203x203x46 UC': [203.2, 203.6, 7.2, 11], '203x203x52 UC': [206.2, 204.3, 7.9, 12.5], '203x203x60 UC': [209.6, 205.8, 9.4, 14.2], '254x254x73 UC': [254.1, 254.6, 8.6, 14.2]
  };
  // Reads a section however it is written: '203UC46', '203x102x23UB', '203x203x46 UC [S355]', '2No. 50x200 C24 + ...'
  function sectionOf(text) {
    const s = String(text || '');
    let m = /(\d+)\s*x\s*(\d+)\s*x\s*(\d+)\s*(UB|UC)/i.exec(s), name = null;
    if (m) name = m[1] + 'x' + m[2] + 'x' + m[3] + ' ' + m[4].toUpperCase();
    else if ((m = /(\d+)\s*UC\s*(\d+)/i.exec(s))) name = m[1] + 'x' + m[1] + 'x' + m[2] + ' UC';
    if (name) { const d = STEEL[name]; return { steel: true, name, n: 1, h: d ? d[0] : Number(m[1]), b: d ? d[1] : Number(m[1]), tw: d ? d[2] : 7, tf: d ? d[3] : 10, known: !!d, mass: Number(name.split('x')[2].split(' ')[0]) }; }
    m = /(?:(\d+)\s*no\.?\s*)?(\d+)\s*x\s*(\d+)\s*(C\d+)/i.exec(s);
    if (m) { const n = Number(m[1]) || 1, b = Number(m[2]), h = Number(m[3]); return { steel: false, name: (n > 1 ? n + 'no ' : '') + b + 'x' + h + ' ' + m[4].toUpperCase(), n, b, h, known: true, area: n * b * h }; }
    return null;
  }

  // ----- where things are -----
  const len2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const planLength = m => { let t = 0; for (let i = 1; i < m.path.length; i++) t += len2(m.path[i - 1], m.path[i]); return t; };
  const isLine = m => m.kind === 'beam';
  const isUpright = m => m.kind === 'column' || m.kind === 'post';
  // metres between supports as drawn
  const drawnSpan = m => m.designSpan ? m.designSpan / 1000 : (planLength(m) - (m.overhang || 0) - (m.overhangEnd || 0)) / 1000;
  function along(m, d) {
    for (let i = 1; i < m.path.length; i++) {
      const a = m.path[i - 1], b = m.path[i], l = len2(a, b);
      if (d <= l || i === m.path.length - 1) { const t = l ? d / l : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
      d -= l;
    }
    return m.path[0];
  }
  // The plan points of a member's reactions: R1, and R2 for a beam. A column has its base only.
  const reactionAt = (m, end) => isUpright(m) ? m.path[0] : end === 1 ? along(m, m.overhang || 0) : along(m, planLength(m) - (m.overhangEnd || 0));
  // Nearest point of beam b to p: how far off, and how far along from R1.
  function project(b, p) {
    let best = null, run = 0;
    for (let i = 1; i < b.path.length; i++) {
      const a = b.path[i - 1], c = b.path[i], l = len2(a, c);
      const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (c[0] - a[0]) + (p[1] - a[1]) * (c[1] - a[1])) / (l * l))) : 0;
      const q = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t], off = len2(q, p);
      if (!best || off < best.off) best = { off, d: run + l * t, z: q[2] };
      run += l;
    }
    return best;
  }
  // The beam that a reaction lands on, or null when it lands on a wall, a post or nothing drawn.
  function carrier(members, m, end) {
    const p = reactionAt(m, end), s = sectionOf(m.section), under = p[2] - (isUpright(m) || !s ? 0 : s.h);
    // a column or post under the end carries it straight down
    if (!isUpright(m) && members.some(c => isUpright(c) && len2(c.path[c.path.length - 1], p) < 200 && Math.abs(c.path[c.path.length - 1][2] - under) < 300)) return null;
    let best = null;
    for (const b of members) {
      if (b === m || !isLine(b)) continue;
      const q = project(b, p);
      if (q.off > 130) continue;
      if (Math.min(Math.abs(p[2] - q.z), Math.abs(under - q.z)) > 350) continue;
      const total = planLength(b);
      if ((q.d < 130 && !b.overhang) || (q.d > total - 130 && !b.overhangEnd)) continue;   // both meet at the same support
      if (!best || q.off < best.off) best = { beam: b, off: q.off, at: (q.d - (b.overhang || 0)) / 1000 };
    }
    return best;
  }

  // What an end rests on: the column or post under it, or the beam it frames into; null for a wall.
  function support(members, m, end) {
    const p = reactionAt(m, end), s = sectionOf(m.section), under = p[2] - (s ? s.h : 0);
    const up = members.find(c => c !== m && isUpright(c) && len2(c.path[c.path.length - 1], p) < 200 && Math.abs(c.path[c.path.length - 1][2] - under) < 300);
    if (up) return { member: up, at: 0 };
    const c = carrier(members, m, end);
    return c && { member: c.beam, at: c.at };
  }

  // ----- calculations against drawing -----
  // Each finding: { level: 'check' | 'note', marks, title, text }. They are prompts for the engineer, not verdicts.
  function compare(design) {
    const out = [], items = new Map(((design.calc && design.calc.items) || []).map(i => [i.id, i])), members = design.members || [];
    const add = (level, ms, title, text, fix) => { const key = title + '|' + text; if (!out.some(f => f.key === key)) out.push({ key, level, ids: ms.map(m => m.id), title, text, ...(fix ? { fix } : {}) }); };
    const m1 = x => (Math.round(x * 100) / 100).toString() + ' m';
    const from = x => x < -.02 ? 'on the cantilever, ' + m1(-x) + ' outside R1' : m1(Math.max(0, x)) + ' from R1';
    const byItem = id => members.filter(m => String(m.calc) === String(id));
    // One calculation used for two beams of different length: only the one it fits is compared further.
    const spanOff = (m, it) => { const d = drawnSpan(m) - it.span; return Math.abs(d) > Math.max(.25, it.span * .1) ? d : 0; };
    const odd = new Set();
    for (const it of items.values()) {
      const ms = byItem(it.id).filter(isLine), fits = ms.filter(m => it.span && !spanOff(m, it));
      if (!fits.length || fits.length === ms.length) continue;
      const rest = ms.filter(m => !fits.includes(m)); rest.forEach(m => odd.add(m));
      add('check', ms, rest[0].mark + ': one calculation, two different beams', 'The mark is on beams drawn at ' + m1(drawnSpan(fits[0])) + ' and ' + rest.map(m => m1(drawnSpan(m))).join(', ') + '. The calculation is for ' + m1(it.span) + '.');
    }
    for (const m of members) {
      if (!isLine(m) && !isUpright(m)) continue;
      const it = items.get(String(m.calc));
      if (!it) { add('note', [m], m.mark + ': no calculation found', 'No item in the Eurobeam file is linked to this member.'); continue; }
      const a = sectionOf(m.section), b = sectionOf(it.section);
      if (a && b) {
        const same = a.steel === b.steel && (a.steel ? a.name === b.name : a.h === b.h && Math.abs(a.n * a.b - b.n * b.b) <= 3 * a.n);
        if (!same) {
          const smaller = a.steel === b.steel && (a.steel ? a.mass < b.mass : a.area < b.area * .94);
          add(smaller || a.steel !== b.steel ? 'check' : 'note', [m], m.mark + ': section differs', 'Drawing: ' + a.name + '. Eurobeam: ' + b.name + '.' + (smaller ? ' The drawing is lighter than the calculation.' : a.steel === b.steel ? ' The drawing is heavier.' : ''), a.steel === b.steel && !byItem(it.id).some(x => (sectionOf(x.section) || {}).name !== a.name) ? { do: 'section', item: it.id, section: a.steel ? a.name : (a.n > 1 ? a.n + 'no ' : '') + (a.b === 50 ? 47 : a.b) + 'x' + a.h + ' ' + (/C\d+/.exec(a.name) || [''])[0] } : null);
        }
      }
      if (isLine(m) && it.span) {
        const d = drawnSpan(m), diff = odd.has(m) ? 0 : spanOff(m, it);
        if (diff) add(diff > 0 ? 'check' : 'note', [m], m.mark + ': span differs', 'Drawn ' + m1(d) + ', calculated ' + m1(it.span) + '.', { do: 'span', item: it.id, span: Math.round(d * 100) / 100 });
      }
      for (const end of isUpright(m) ? [1] : [1, 2]) {
        const c = carrier(members, m, end);
        if (!c || odd.has(m) || odd.has(c.beam) || !items.has(String(c.beam.calc))) continue;
        const bi = items.get(String(c.beam.calc)), hits = bi.loads.filter(l => { const r = refOf(l.w1); return r && r.item === it.id && r.end === end; });
        const what = m.mark + (isUpright(m) ? '' : ' (end R' + end + ')');
        if (!hits.length) { add('check', [c.beam, m], c.beam.mark + ': load from ' + m.mark + ' not found', what + ' sits on ' + c.beam.mark + (c.at < -.02 ? ' ' : ' at ') + from(c.at) + ', on the drawing, but its reaction is not in the loads for ' + c.beam.mark + '.', { do: 'link', item: bi.id, ref: '#' + it.id + 'R' + end, at: c.at, name: m.mark + ': R' + end }); continue; }
        const hit = hits.filter(l => posOf(l.from, bi.span) !== null).sort((x, y) => Math.abs(posOf(x.from, bi.span) - c.at) - Math.abs(posOf(y.from, bi.span) - c.at))[0], near = hit && posOf(hit.from, bi.span);
        if (near !== undefined && Math.abs(near - c.at) > .3) add('check', [c.beam, m], c.beam.mark + ': position of ' + m.mark + ' differs', what + ' is ' + from(c.at) + ' on the drawing and ' + from(near) + ' in the calculation.', { do: 'move', item: bi.id, ref: '#' + it.id + 'R' + end, was: hit.from, at: c.at });
      }
    }
    // a column's load should come from something above it
    for (const it of items.values()) {
      const at = byItem(it.id).filter(isUpright);
      if (!at.length) continue;
      for (const l of it.loads) {
        const r = refOf(l.w1);
        if (!r) continue;
        const src = byItem(r.item);
        if (!src.length) continue;
        const gap = Math.min(...at.map(c => Math.min(...src.map(f => len2(reactionAt(f, r.end), c.path[0])))));
        // the beam end that does rest on this column, if the drawing shows just one with a calculation
        const rests = members.filter(b => isLine(b) && items.has(String(b.calc))).flatMap(b => [1, 2].map(e => ({ b, e, s: support(members, b, e) }))).filter(z => z.s && at.includes(z.s.member));
        if (gap > 500) add('check', [...at, ...src], at[0].mark + ': load taken from the wrong end?', 'Item ' + it.id + ' (' + it.name + ') uses reaction R' + r.end + ' of ' + src[0].mark + ', which is ' + m1(gap / 1000) + ' away on the drawing.' + (rests.length === 1 ? ' The drawing shows ' + rests[0].b.mark + ' (end R' + rests[0].e + ') on this column.' : ''), rests.length === 1 ? { do: 'relink', item: it.id, was: l.w1, ref: '#' + rests[0].b.calc + 'R' + rests[0].e, from: rests[0].b.mark, name: rests[0].b.mark + ': R' + rests[0].e } : null);
      }
    }
    // the same build-up entered with a different permanent load
    const groups = {};
    for (const it of items.values()) for (const l of it.loads) {
      if (l.cls !== 'G' || l.ow || /^o\.?w/i.test(l.desc) || /#/.test(l.w1)) continue;
      const v = num(l.w1);
      if (v) (groups[l.desc.toLowerCase()] = groups[l.desc.toLowerCase()] || []).push({ v, it, desc: l.desc, w: l.w1 });
    }
    for (const g of Object.values(groups)) {
      const count = {}; g.forEach(x => { count[x.v] = (count[x.v] || 0) + 1; });
      const [usual, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
      if (n < 3) continue;
      g.filter(x => x.v !== Number(usual)).forEach(x => add('check', byItem(x.it.id), (byItem(x.it.id)[0] || { mark: x.it.name }).mark + ': unusual permanent load', '“' + x.desc + '” is entered as ' + x.w + ' here; the other items use ' + usual + ' kN/m².'));
    }
    return out.map(({ key, ...f }) => f).sort((a, b) => (a.level === 'check' ? 0 : 1) - (b.level === 'check' ? 0 : 1));
  }

  // ----- 3D shapes -----
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  // One box: a rectangle (u0..u1 across, v0..v1 up) carried from p to q. Returns 8 corners.
  function bar(p, q, u, v, u0, u1, v0, v1) {
    const c = (o, s, t) => [o[0] + u[0] * s + v[0] * t, o[1] + u[1] * s + v[1] * t, o[2] + u[2] * s + v[2] * t];
    return [c(p, u0, v0), c(p, u1, v0), c(p, u1, v1), c(p, u0, v1), c(q, u0, v0), c(q, u1, v0), c(q, u1, v1), c(q, u0, v1)];
  }
  const FACES = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  // The boxes that make up a member: an I shape for steel, one block for timber.
  function boxesOf(m) {
    const s = sectionOf(m.section) || { h: 150, b: 100, n: 1, steel: false }, out = [];
    if (m.kind === 'joists') {
      const [x0, y0, x1, y1] = m.rect, alongX = m.dir === 'x', a = alongX ? y0 : x0, b = alongX ? y1 : x1;
      for (let t = a + 50; t <= b - 25; t += m.spacing || 400) {
        const p = alongX ? [x0, t, m.z] : [t, y0, m.z], q = alongX ? [x1, t, m.z] : [t, y1, m.z];
        out.push(bar(p, q, alongX ? [0, 1, 0] : [1, 0, 0], [0, 0, 1], -s.b / 2, s.b / 2, -s.h, 0));
      }
      return out;
    }
    if (m.kind === 'existing') s.h = 150, s.b = 75, s.steel = false, s.n = 1;
    for (let i = 1; i < m.path.length; i++) {
      const p = m.path[i - 1], q = m.path[i], d = unit(sub(q, p));
      const up = isUpright(m);
      const u = up ? (m.turn ? [0, 1, 0] : [1, 0, 0]) : unit(cross(d, [0, 0, 1])), v = up ? (m.turn ? [1, 0, 0] : [0, 1, 0]) : unit(cross(u, d));
      const t = up ? s.h / 2 : 0, w = s.steel ? s.b : s.b * s.n;               // beams hang from their top line, columns are centred
      if (s.steel) {
        out.push(bar(p, q, u, v, -s.b / 2, s.b / 2, t - s.tf, t), bar(p, q, u, v, -s.b / 2, s.b / 2, t - s.h, t - s.h + s.tf), bar(p, q, u, v, -s.tw / 2, s.tw / 2, t - s.h + s.tf, t - s.tf));
      } else out.push(bar(p, q, u, v, -w / 2, w / 2, t - s.h, t));
    }
    return out;
  }
  // Ear clipping for a wall's plan outline. Returns triangles as index triples.
  function triangulate(poly) {
    const area = poly.reduce((t, p, i) => { const q = poly[(i + 1) % poly.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0);
    const idx = poly.map((_, i) => i); if (area < 0) idx.reverse();
    const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const inside = (p, a, b, c) => cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0;
    const out = []; let guard = 0;
    while (idx.length > 3 && guard++ < 5000) {
      let cut = false;
      for (let i = 0; i < idx.length; i++) {
        const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length], a = poly[ia], b = poly[ib], c = poly[ic], t = cr(a, b, c);
        if (t < 0) continue;
        if (t > 0 && idx.some(j => j !== ia && j !== ib && j !== ic && inside(poly[j], a, b, c) && !(poly[j][0] === a[0] && poly[j][1] === a[1]) && !(poly[j][0] === c[0] && poly[j][1] === c[1]))) continue;
        if (t > 0) out.push([ia, ib, ic]);
        idx.splice(i, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
    return out;
  }

  return { parseEub, sectionOf, refOf, posOf, planLength, drawnSpan, reactionAt, project, carrier, support, compare, boxesOf, triangulate, isLine, isUpright, FACES, EDGES };
});
