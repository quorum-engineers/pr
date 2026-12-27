// Quick beam, column and post checks for the design view, and reading, changing and writing Eurobeam files.
// Follows the method Eurobeam prints: EN 1990 eq. 6.10, EN 1993-1-1 and EN 1995-1-1 with the UK national annexes,
// simply supported spans with cantilevers, and reactions passed from member to member as unfactored loads by class.
// These are quick checks for sketching a scheme. The calculations that are issued come from Eurobeam.
// No page or network code, so scripts/check.js can test it.
(function (root, make) {
  const m = make(typeof module === 'object' && module.exports ? require('./design-model') : root.qprDesignModel);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.qprDesignCalc = m;
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  // ===== Eurobeam files: a small tree that writes back exactly what it read =====
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');
  // A node: { name, attrs: [[key, raw value]], kids: [node | { text }] }. Raw values keep the file's own escaping.
  function parse(text) {
    const at = text.indexOf('<EUROBEAM'); if (at < 0) throw new Error('This is not a Eurobeam file');
    const head = text.slice(0, at), top = { kids: [] }, stack = [top], re = /<(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)|<!--[\s\S]*?-->/g;
    re.lastIndex = at; let m;
    while ((m = re.exec(text))) {
      const here = stack[stack.length - 1];
      if (m[5] !== undefined) { if (m[5].trim()) here.kids.push({ text: m[5] }); continue; }
      if (!m[2]) continue;
      if (m[1]) { if (here.name !== m[2]) throw new Error('The Eurobeam file is damaged near ' + m[2]); stack.pop(); continue; }
      const n = { name: m[2], attrs: [], kids: [] }; m[3].replace(/([\w.:-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { n.attrs.push([k, v]); });
      here.kids.push(n); if (!m[4]) stack.push(n);
    }
    if (stack.length !== 1) throw new Error('The Eurobeam file ends too early');
    return { head: head.replace(/[ \t]+$/, ''), root: top.kids.find(k => k.name === 'EUROBEAM') };
  }
  function write(doc) {
    const NL = '\r\n', out = [doc.head];
    const go = (n, pad) => {
      if (n.text !== undefined) { out[out.length - 1] = out[out.length - 1].replace(/\r\n$/, ''); out.push(n.text.replace(/\r?\n[ \t]*$/, '') + NL); return; }
      out.push(pad + '<' + n.name + n.attrs.map(([k, v]) => NL + pad + ' ' + k + '="' + v + '"').join('') + '>' + NL);
      n.kids.forEach(k => go(k, pad + (n.name === 'EUROBEAM' ? '' : ' ')));
      out.push((n.name === 'EUROBEAM' ? ' ' : pad) + '</' + n.name + '>' + NL);
    };
    go(doc.root, '  ');
    return out.join('');
  }
  const get = (n, k) => { const a = n && n.attrs.find(x => x[0] === k); return a ? unesc(a[1]) : ''; };
  const set = (n, k, v, after) => { const a = n.attrs.find(x => x[0] === k); if (a) a[1] = esc(v); else { const i = after ? n.attrs.findIndex(x => x[0] === after) + 1 : 0; n.attrs.splice(i || n.attrs.length, 0, [k, esc(v)]); } };
  const kid = (n, name) => n && n.kids.find(k => k.name === name);
  const node = (name, attrs, kids) => ({ name, attrs: Object.entries(attrs || {}).map(([k, v]) => [k, esc(v)]), kids: kids || [] });
  const itemNodes = doc => doc.root.kids.filter(k => /^ITEM_\d+$/.test(k.name || ''));
  const loadNodes = n => n.kids.filter(k => /^LOAD_\d+$/.test(k.name || ''));
  const itemNode = (doc, id) => itemNodes(doc).find(n => n.name === 'ITEM_' + id);

  // The items as the page and the checks use them (the same shape as design-model's parseEub, with more in it).
  function itemsOf(doc) {
    return itemNodes(doc).map(n => {
      const a = k => get(n, k), S = kid(n, 'STEEL'), T = kid(n, 'TIMBER'), type = a('ItemType'), kind = type === 'Beam' ? 'beam' : type === 'Column' ? 'column' : /^Post/.test(type) ? 'post' : 'other';
      const bearing = (p, e) => { const b = kid(p, 'BEARING_R' + e); return b && get(b, 'Type') && get(b, 'Type') !== 'None' ? { type: get(b, 'Type'), w: Number(get(b, 'Width')), l: Number(get(b, 'Length')), h: Number(get(b, 'PadstoneHt')) || null, strength: Number(get(b, 'MasonryStrength')) } : null; };
      const it = { id: n.name.slice(5), type, kind, name: a('Location').trim(), span: parseFloat(a('Span') || a('Length')) || null, loads: loadNodes(n).map((l, i) => ({ n: i, type: get(l, 'LoadType') || 'P', cls: get(l, 'LoadClass') || get(l, 'LoadDur'), desc: (get(l, 'Desc') || get(l, 'LoadName')).trim(), w1: get(l, 'LoadXPw1') || get(l, 'LoadXP'), w2: get(l, 'LoadXPw2'), from: get(l, 'LoadStartPos'), to: get(l, 'LoadEndPos'), ow: get(l, 'IsOWLoad') === 'Y', offset: get(l, 'LoadOffset') })) };
      if (kind === 'beam') {
        if (S && a('Steel') === 'Y') it.steel = { name: get(S, 'Section'), grade: get(S, 'Grade'), n: Number(get(S, 'Sections')) || 1, limit: get(S, 'MaxDefSpan'), cant: [get(S, 'MaxDefCantR1'), get(S, 'MaxDefCantR2')], ends: [get(S, 'EndRestraint1'), get(S, 'EndRestraint2')], restrained: get(S, 'Restrained') !== 'No' || Number(get(S, 'Restraints')) > 0, destab: get(S, 'Destabilising') === 'Y', bearings: [bearing(S, 1), bearing(S, 2)] };
        if (T && a('Timber') === 'Y') { const w = /(?:(\d+)\s*no\s*)?(\d+)/i.exec(get(T, 'Width')); it.timber = { n: Number(w && w[1]) || 1, b: Number(w && w[2]), h: parseFloat(get(T, 'Depth')), grade: get(T, 'Grade'), sharing: get(T, 'LoadSharing') === 'Y', sc: Number(get(T, 'ServiceClass')) || 1, dur: get(T, 'LoadDur'), limit: get(T, 'MaxDefSpan'), cant: [get(T, 'MaxDefCantR1'), get(T, 'MaxDefCantR2')], odd: get(T, 'Glulam') === 'Y' ? 'glulam' : get(T, 'Flitched') === 'Y' ? 'a flitched beam' : '', bearings: [bearing(T, 1), bearing(T, 2)] }; }
      } else if (kind === 'column') it.steel = { name: get(n, 'Section'), grade: get(n, 'Grade'), n: 1, le: [a('LeMajor'), a('LeMinor')] };
      else if (kind === 'post') it.timber = { n: 1, b: Number(a('Width')), h: Number(a('Depth')), grade: a('Grade'), sharing: a('LoadSharing') === 'Y', sc: Number(a('ServiceClass')) || 1, dur: a('LoadDur'), le: [a('LeMajor'), a('LeMinor')] };
      it.section = sectionText(it);
      return it;
    });
  }
  const timberText = t => (t.n > 1 ? t.n + 'no ' : '') + t.b + 'x' + t.h + ' ' + t.grade;
  const sectionText = it => [it.steel && it.steel.name + ' [' + it.steel.grade + ']', it.timber && timberText(it.timber)].filter(Boolean).join(' + ');

  // ===== section properties, from the rolled sizes (h, b, tw, tf, root radius in mm) =====
  const ROLLED = {};
  ('127x76x13 UB,127,76,4,7.6,7.6;152x89x16 UB,152.4,88.7,4.5,7.7,7.6;178x102x19 UB,177.8,101.2,4.8,7.9,7.6;203x102x23 UB,203.2,101.8,5.4,9.3,7.6;203x133x25 UB,203.2,133.2,5.7,7.8,7.6;203x133x30 UB,206.8,133.9,6.4,9.6,7.6;'
    + '254x102x22 UB,254,101.6,5.7,6.8,7.6;254x102x25 UB,257.2,101.9,6,8.4,7.6;254x102x28 UB,260.4,102.2,6.3,10,7.6;254x146x31 UB,251.4,146.1,6,8.6,7.6;254x146x37 UB,256,146.4,6.3,10.9,7.6;254x146x43 UB,259.6,147.3,7.2,12.7,7.6;'
    + '305x102x25 UB,305.1,101.6,5.8,7,7.6;305x102x28 UB,308.7,101.8,6,8.8,7.6;305x102x33 UB,312.7,102.4,6.6,10.8,7.6;305x127x37 UB,304.4,123.4,7.1,10.7,8.9;305x127x42 UB,307.2,124.3,8,12.1,8.9;305x127x48 UB,311,125.3,9,14,8.9;'
    + '305x165x40 UB,303.4,165,6,10.2,8.9;305x165x46 UB,306.6,165.7,6.7,11.8,8.9;305x165x54 UB,310.4,166.9,7.9,13.7,8.9;356x127x33 UB,349,125.4,6,8.5,10.2;356x127x39 UB,353.4,126,6.6,10.7,10.2;356x171x45 UB,351.4,171.1,7,9.7,10.2;'
    + '356x171x51 UB,355,171.5,7.4,11.5,10.2;356x171x57 UB,358,172.2,8.1,13,10.2;356x171x67 UB,363.4,173.2,9.1,15.7,10.2;406x140x39 UB,398,141.8,6.4,8.6,10.2;406x140x46 UB,403.2,142.2,6.8,11.2,10.2;406x178x54 UB,402.6,177.7,7.7,10.9,10.2;'
    + '406x178x60 UB,406.4,177.9,7.9,12.8,10.2;406x178x67 UB,409.4,178.8,8.8,14.3,10.2;406x178x74 UB,412.8,179.5,9.5,16,10.2;457x152x52 UB,449.8,152.4,7.6,10.9,10.2;457x152x60 UB,454.6,152.9,8.1,13.3,10.2;457x191x67 UB,453.4,189.9,8.5,12.7,10.2;'
    + '152x152x23 UC,152.4,152.2,5.8,6.8,7.6;152x152x30 UC,157.6,152.9,6.5,9.4,7.6;152x152x37 UC,161.8,154.4,8,11.5,7.6;203x203x46 UC,203.2,203.6,7.2,11,10.2;203x203x52 UC,206.2,204.3,7.9,12.5,10.2;203x203x60 UC,209.6,205.8,9.4,14.2,10.2;'
    + '203x203x71 UC,215.8,206.4,10,17.3,10.2;203x203x86 UC,222.2,209.1,12.7,20.5,10.2;254x254x73 UC,254.1,254.6,8.6,14.2,12.7;254x254x89 UC,260.3,256.3,10.3,17.3,12.7;254x254x107 UC,266.7,258.8,12.8,20.5,12.7;305x305x97 UC,307.9,305.3,9.9,15.4,15.2;305x305x118 UC,314.5,307.4,12,18.7,15.2')
    .split(';').forEach(t => { const [name, ...d] = t.split(','); ROLLED[name] = d.map(Number); });
  const known = {};
  function rolled(name) {
    if (known[name]) return known[name];
    const d = ROLLED[name]; if (!d) return null;
    const [h, b, tw, tf, r] = d, hw = h - 2 * tf, PI = Math.PI, fil = (1 - PI / 4) * r * r, yc = r * (10 - 3 * PI) / (12 - 3 * PI);      // one root fillet: its area, and its centroid from the corner
    const A = 2 * b * tf + hw * tw + 4 * fil, own = r ** 4 * (1 / 3 - PI / 16 - 1 / (9 * (4 - PI)));
    const Iy = (b * h ** 3 - (b - tw) * hw ** 3) / 12 + 4 * (own + fil * (hw / 2 - yc) ** 2), Iz = (2 * tf * b ** 3 + hw * tw ** 3) / 12 + 4 * (own + fil * (tw / 2 + yc) ** 2);
    const Wpl = b * tf * (h - tf) + tw * hw * hw / 4 + 4 * fil * (hw / 2 - yc);
    const al = -0.042 + 0.2204 * tw / tf + 0.1355 * r / tf - 0.0865 * r * tw / tf ** 2 - 0.0725 * tw * tw / tf ** 2, D1 = ((tf + r) ** 2 + (r + tw / 4) * tw) / (2 * r + tf);
    const IT = 2 / 3 * b * tf ** 3 + hw * tw ** 3 / 3 + 2 * al * D1 ** 4 - 0.42 * tf ** 4, Iw = Iz * (h - tf) ** 2 / 4;
    return (known[name] = { name, h, b, tw, tf, r, A, Iy, Iz, Wel: Iy / (h / 2), Wpl, IT, Iw, iy: Math.sqrt(Iy / A), iz: Math.sqrt(Iz / A), mass: A * 7.85e-3 });
  }
  // Hot finished square, rectangular and round tubes: outer corners 1.5t, inner corners 1.0t (EN 10210-2).
  function hollow(name) {
    if (known[name]) return known[name]; const PI = Math.PI;
    let m = /^(\d+\.?\d*)x(\d+\.?\d*)x(\d+\.?\d*)\s*[SR]HS$/.exec(name);
    if (m) {
      const [h, b, t] = m.slice(1).map(Number), solid = (H, B, r) => { const c = (1 - PI / 4) * r * r, y = r * (10 - 3 * PI) / (12 - 3 * PI), own = r ** 4 * (1 / 3 - PI / 16 - 1 / (9 * (4 - PI))); return { A: B * H - 4 * c, Iy: B * H ** 3 / 12 - 4 * (own + c * (H / 2 - y) ** 2), Iz: H * B ** 3 / 12 - 4 * (own + c * (B / 2 - y) ** 2), W: B * H * H / 4 - 4 * c * (H / 2 - y) }; };
      const o = solid(h, b, 1.5 * t), i = solid(h - 2 * t, b - 2 * t, t), A = o.A - i.A, Iy = o.Iy - i.Iy, Iz = o.Iz - i.Iz;
      return (known[name] = { name, tube: true, h, b, tf: t, A, Iy, Iz, Wel: Iy / (h / 2), Wpl: o.W - i.W, iy: Math.sqrt(Iy / A), iz: Math.sqrt(Iz / A), mass: A * 7.85e-3, ratio: [(b - 3 * t) / t, (h - 3 * t) / t], Av: A * h / (b + h) });
    }
    m = /^(\d+\.?\d*)x(\d+\.?\d*)\s*CHS$/.exec(name); if (!m) return null;
    const D = Number(m[1]), t = Number(m[2]), d = D - 2 * t, A = PI * (D * D - d * d) / 4, I = PI * (D ** 4 - d ** 4) / 64;
    return (known[name] = { name, tube: true, round: true, h: D, b: D, tf: t, A, Iy: I, Iz: I, Wel: I / (D / 2), Wpl: (D ** 3 - d ** 3) / 6, iy: Math.sqrt(I / A), iz: Math.sqrt(I / A), mass: A * 7.85e-3, ratio: [D / t, D / t], Av: 2 * A / PI });
  }
  const steelOf = name => { const s = rolled(name) || hollow(name); if (!s) throw new Error(name + ' is not in my section table'); return s; };
  const yieldOf = (grade, tf) => { const g = Number((/\d+/.exec(grade) || [])[0]); return { 235: tf <= 16 ? 235 : 225, 275: tf <= 16 ? 275 : 265, 355: tf <= 16 ? 355 : 345 }[g] || null; };
  const TIMBER = { C16: { fm: 16, fv: 3.2, fc: 17, E: 8000, E05: 5400 }, C24: { fm: 24, fv: 4, fc: 21, E: 11000, E05: 7400 } };
  const KMOD = { perm: [.6, .6, .5], long: [.7, .7, .55], med: [.8, .8, .65], short: [.9, .9, .7], inst: [1.1, 1.1, .9] };
  const PSI2 = { QA: .3, QB: .3, QC: .6, QD: .6, QE: .8, QH: 0 };

  // ===== loads =====
  // Sums such as 1.5*4.1/2 or 0.6*(2.4+0.3); L is the span and #16R2 the reaction of another item.
  function evaluate(text, names) {
    const s = String(text || '').replace(/\s+/g, '').replace(/\[/g, '(').replace(/\]/g, ')'); let i = 0;
    const bad = () => { throw new Error('“' + text + '” is not a sum I can read'); };
    const atom = () => {
      if (s[i] === '(') { i++; const v = sum(); if (s[i++] !== ')') bad(); return v; }
      if (s[i] === '-') { i++; return -atom(); } if (s[i] === '+') { i++; return atom(); }
      let m = /^#\d+R\d/.exec(s.slice(i)) || /^L/i.exec(s.slice(i)); if (m) { i += m[0].length; const v = names && names(m[0]); if (typeof v !== 'number') bad(); return v; }
      m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) bad(); i += m[0].length; return Number(m[0]);
    };
    const prod = () => { let v = atom(); while (s[i] === '*' || s[i] === '/') { const o = s[i++], w = atom(); v = o === '*' ? v * w : v / w; } return v; };
    const sum = () => { let v = prod(); while (s[i] === '+' || s[i] === '-') { const o = s[i++], w = prod(); v = o === '+' ? v + w : v - w; } return v; };
    if (!s) bad(); const v = sum(); if (i !== s.length || !isFinite(v)) bad(); return v;
  }
  const refs = w => [...String(w || '').matchAll(/#(\d+)R(\d)/g)].map(m => ({ item: m[1], end: Number(m[2]) }));

  // The loads of one item as numbers: distributed { cls, a, b, wa, wb } and point { cls, a, p }, split at the supports.
  function resolve(it, solved) {
    const L = it.span, out = [];
    for (const l of it.loads) {
      const pos = (t, d) => t === '' || t === undefined ? d : evaluate(t, n => /^L$/i.test(n) ? L : undefined);
      const from = refs(l.w1), classes = from.length ? [...new Set(from.flatMap(r => { const s = solved.get(r.item); if (!s) throw new Error('it needs item ' + r.item + ', which is not in the file'); if (s.error) throw new Error('it needs item ' + r.item + ' (' + s.name + '), which could not be worked out'); return Object.keys(s.R[r.end] || {}); }))] : [l.cls || 'G'];
      if (!from.length && !(l.cls in PSI2) && l.cls !== 'G') throw new Error('I don’t know the load class “' + l.cls + '”');
      for (const cls of classes) {
        const val = t => evaluate(t, n => { const r = refs(n)[0]; return r ? (solved.get(r.item).R[r.end] || {})[cls] || 0 : /^L$/i.test(n) ? L : undefined; });
        if (it.kind !== 'beam' || l.type === 'P') { const a = it.kind === 'beam' ? pos(l.from, null) : 0; if (a === null) throw new Error('the point load “' + l.desc + '” has no position'); out.push({ cls, a, p: val(l.w1), load: l }); continue; }
        if (!['U', 'R', 'V'].includes(l.type)) throw new Error('I don’t know the load type “' + l.type + '”');
        const a = l.type === 'U' ? 0 : pos(l.from, 0), b = l.type === 'U' ? L : pos(l.to, L), wa = val(l.w1), wb = l.type === 'V' ? val(l.w2 || '0') : wa;
        if (b <= a) throw new Error('the load “' + l.desc + '” ends before it starts');
        const w = x => wa + (wb - wa) * (x - a) / (b - a), cuts = [a, ...[0, L].filter(x => x > a + 1e-9 && x < b - 1e-9), b];
        for (let i = 1; i < cuts.length; i++) out.push({ cls, a: cuts[i - 1], b: cuts[i], wa: w(cuts[i - 1]), wb: w(cuts[i]), load: l });
      }
    }
    return out;
  }
  const total = q => q.p !== undefined ? q.p : (q.wa + q.wb) / 2 * (q.b - q.a);
  const first = q => q.p !== undefined ? q.p * q.a : (q.b - q.a) * ((q.wa + q.wb) / 2 * q.a + (q.b - q.a) * (q.wa + 2 * q.wb) / 6);     // moment about R1
  const region = (q, L) => (q.b !== undefined ? q.b <= 1e-9 : q.a < -1e-9) ? 'left' : (q.a >= L - 1e-9 && (q.b !== undefined || q.a > L + 1e-9)) ? 'right' : 'span';

  // A beam under loads multiplied by f(load): support reactions, moment and shear anywhere, deflection x EI.
  function beam(loads, L, ca, cb, f) {
    const qs = loads.map(q => ({ q, k: f(q) })).filter(x => x.k), W = qs.reduce((t, x) => t + x.k * total(x.q), 0), R2 = qs.reduce((t, x) => t + x.k * first(x.q), 0) / L, R1 = W - R2;
    const cuts = [...new Set([-ca, 0, L / 2, L, L + cb, ...qs.flatMap(({ q }) => [q.a, q.b === undefined ? q.a : q.b])].map(x => Math.round(x * 1e6) / 1e6))].sort((a, b) => a - b);
    const moment = x => {
      let m = (x > 0 ? R1 * x : 0) + (x > L ? R2 * (x - L) : 0);
      for (const { q, k } of qs) { if (q.p !== undefined) { if (x > q.a) m -= k * q.p * (x - q.a); } else if (x > q.a) { const e = Math.min(x, q.b), d = e - q.a, we = q.wa + (q.wb - q.wa) * d / (q.b - q.a); m -= k * (d * (q.wa + we) / 2 * (x - e) + d * d * (2 * q.wa + we) / 6); } }
      return m;
    };
    const shear = (x, right) => { const on = a => right ? x >= a - 1e-9 : x > a + 1e-9; let v = (on(0) ? R1 : 0) + (on(L) ? R2 : 0); for (const { q, k } of qs) { if (q.p !== undefined) { if (on(q.a)) v -= k * q.p; } else if (x > q.a) { const d = Math.min(x, q.b) - q.a; v -= k * d * (q.wa + q.wa + (q.wb - q.wa) * d / (q.b - q.a)) / 2; } } return v; };
    // virtual work: unit load at mid-span or at a cantilever tip
    const unit = { mid: x => x <= 0 || x >= L ? 0 : Math.min(x, L - x) / 2, left: x => x < 0 ? -(x + ca) : x < L ? -ca * (1 - x / L) : 0, right: x => x > L ? -(L + cb - x) : x > 0 ? -cb * x / L : 0 };
    const defl = at => { let t = 0; for (let i = 1; i < cuts.length; i++) { const a = cuts[i - 1], n = 8, h = (cuts[i] - a) / n; for (let j = 0; j < n; j++) { const p = a + h * j; for (const [g, w] of [[.0694318442, .1739274226], [.3300094782, .3260725774], [.6699905218, .3260725774], [.9305681558, .1739274226]]) { const x = p + h * g; t += w * h * moment(x) * unit[at](x); } } } return t; };
    const pts = []; for (let i = 1; i < cuts.length; i++) for (let j = 0; j <= 40; j++) pts.push(cuts[i - 1] + (cuts[i] - cuts[i - 1]) * j / 40);
    // A load right over a support counts as shear at that support, as Eurobeam takes it.
    const edge = p => { const l = Math.abs(shear(0) + R1), r = Math.abs(R2 - qs.reduce((t, { q, k }) => t + (region(q, L) === 'right' ? k * total(q) : 0), 0)); return l > p.v ? { v: l, x: 0 } : r > p.v ? { v: r, x: L } : p; };
    const inSpan = pts.filter(x => x >= 0 && x <= L), peak = (xs, g) => xs.reduce((b, x) => g(x) > b.v ? { v: g(x), x } : b, { v: 0, x: 0 });
    return { R1, R2, moment, defl, sag: peak(inSpan, moment), hog: peak(pts, x => -moment(x)), V: edge(peak(pts, x => Math.max(Math.abs(shear(x)), Math.abs(shear(x, true))))) };
  }

  // ===== checks =====
  const limitOf = (t, L) => { const s = String(t || ''), out = []; let m = /L\s*\/\s*(\d+\.?\d*)/i.exec(s); if (m) out.push(L * 1000 / Number(m[1])); m = /(\d*\.?\d+)\s*L/i.exec(s); if (m) out.push(L * 1000 * Number(m[1])); m = /(\d+\.?\d*)\s*mm/i.exec(s); if (m) out.push(Number(m[1])); return out.length ? Math.min(...out) : null; };
  const leOf = (t, L) => { const m = /(\d*\.?\d+)\s*L/i.exec(t || ''); return m ? Number(m[1]) * L : parseFloat(t) || L; };
  const check = (group, name, value, limit, unit, note) => ({ group, name, value, limit, unit, note: note || '', use: limit > 0 ? value / limit : Infinity });
  const buckle = (lam, al) => { const p = .5 * (1 + al * (lam - .2) + lam * lam); return Math.min(1, 1 / (p + Math.sqrt(Math.max(0, p * p - lam * lam)))); };

  function steelBeam(st, r, L, ca, cb) {
    const s = steelOf(st.name), fy = yieldOf(st.grade, s.tf); if (!fy) throw new Error('I don’t know steel grade ' + st.grade);
    const e = Math.sqrt(235 / fy), flange = s.tube ? 0 : (s.b - s.tw - 2 * s.r) / 2 / s.tf, web = s.tube ? 0 : (s.h - 2 * s.tf - 2 * s.r) / s.tw, n = st.n, E = 210000, G = 81000, PI = Math.PI;
    if (s.tube && s.ratio[0] > (s.round ? 50 * e * e : 33 * e)) throw new Error(st.name + ' has thin walls, which needs Eurobeam');
    if (flange > 14 * e || web > 124 * e) throw new Error(st.name + ' is class 4, which needs Eurobeam');
    const W = flange <= 10 * e && web <= 83 * e ? s.Wpl : s.Wel, Mc = n * W * fy / 1e6, out = [];
    const Av = s.tube ? s.Av : Math.max(s.A - 2 * s.b * s.tf + (s.tw + 2 * s.r) * s.tf, (s.h - 2 * s.tf) * s.tw), Vc = n * Av * fy / Math.sqrt(3) / 1000;
    const Mb = le => { const Le = le * 1000, a = PI * PI * E * s.Iz / (Le * Le), Mcr = a * Math.sqrt(s.Iw / s.Iz + G * s.IT / a), lam = Math.sqrt(W * fy / Mcr), ratio = s.h / s.b, al = ratio <= 2 ? .34 : ratio <= 3.1 ? .49 : .76, p = .5 * (1 + al * (lam - .4) + .75 * lam * lam); return Mc * (lam <= .4 ? 1 : Math.min(1, 1 / (lam * lam), 1 / (p + Math.sqrt(p * p - .75 * lam * lam)))); };
    // Eurobeam's end restraints: A 0.7L, E 1.0L, G 1.2L + 2D. The others are taken on the safe side.
    const end = c => c === 'A' ? .7 * L : 'BCDE'.includes(c || 'E') ? L : 1.2 * L + 2 * s.h / 1000, le = (end(st.ends[0]) + end(st.ends[1])) / 2 * (st.destab ? 1.2 : 1);
    out.push(check('Steel', 'Bending', Math.max(r.sag, r.hog), Mc, 'kNm'));
    if (!s.tube) out.push(check('Steel', 'Buckling (held at supports only)', r.sag, Mb(le), 'kNm'));
    if (!s.tube && r.hog > .005) out.push(check('Steel', 'Buckling at cantilever', r.hog, Mb(Math.max(le, 2.5 * Math.max(ca, cb))), 'kNm', 'Approximate; Eurobeam does not check this'));
    out.push(check('Steel', 'Shear', r.V, Vc, 'kN'));
    if (r.V > Vc / 2) out[out.length - 1].note = 'Over half the shear strength: check bending with shear in Eurobeam';
    const mm = x => Math.abs(x) * 1e8 / (E * n * s.Iy / 1e4);
    out.push(check('Steel', 'Deflection, imposed', mm(r.dQ), limitOf(st.limit, L) || L * 1000 / 360, 'mm'));
    if (ca) out.push(check('Steel', 'Cantilever deflection, imposed', mm(r.tipL), limitOf(st.cant[0], ca) || ca * 1000 / 180, 'mm'));
    if (cb) out.push(check('Steel', 'Cantilever deflection, imposed', mm(r.tipR), limitOf(st.cant[1], cb) || cb * 1000 / 180, 'mm'));
    return { checks: out, info: { Mb: s.tube ? null : Mb(le), Mc, Vc, dQ: mm(r.dQ), dT: mm(r.dT) } };
  }
  function strength(t) {
    const g = TIMBER[t.grade]; if (!g) throw new Error('I don’t know timber grade ' + t.grade);
    if (t.odd) throw new Error('it is ' + t.odd + ', which needs Eurobeam');
    const d = /perm/i.test(t.dur) ? 'perm' : /long/i.test(t.dur) ? 'long' : /med/i.test(t.dur) ? 'med' : /short/i.test(t.dur) ? 'short' : /inst/i.test(t.dur) ? 'inst' : 'perm';
    return { ...g, k: KMOD[d][t.sc - 1] * (t.sharing ? 1.1 : 1) / 1.3, kdef: [.6, .8, 2][t.sc - 1] };
  }
  function timberBeam(t, r, L, ca, cb) {
    const g = strength(t), b = t.n * t.b, A = b * t.h, W = b * t.h * t.h / 6, I = b * t.h ** 3 / 12e4, kh = t.h < 150 ? Math.min(1.3, (150 / t.h) ** .2) : 1;
    const mm = x => x * 1e8 / (g.E * I), final = pick => { let inst = 0, fin = 0; for (const [c, d] of Object.entries(pick)) { inst += mm(d); fin += mm(d) * (1 + (c === 'G' ? 1 : PSI2[c]) * g.kdef); } return [inst, fin]; };
    const [inst, fin] = final(r.byClass), v = 1.2 * Math.abs(r.Mmid) * 1e6 / (g.E / 16 * A), out = [
      check('Timber', 'Bending', Math.max(r.sag, r.hog), g.fm * g.k * kh * W / 1e6, 'kNm'),
      check('Timber', 'Shear', r.V, g.fv * g.k * .67 * A * 2 / 3 / 1000, 'kN'),
      check('Timber', 'Deflection, final', Math.abs(fin) + v * (inst ? Math.abs(fin / inst) : 1), limitOf(t.limit, L) || L * 1000 / 250, 'mm')];
    if (ca) out.push(check('Timber', 'Cantilever deflection, final', Math.abs(final(r.tipLclass)[1]), limitOf(t.cant[0], ca) || ca * 6, 'mm'));
    if (cb) out.push(check('Timber', 'Cantilever deflection, final', Math.abs(final(r.tipRclass)[1]), limitOf(t.cant[1], cb) || cb * 6, 'mm'));
    return { checks: out, info: {} };
  }

  function solveBeam(it, loads) {
    const L = it.span, ends = loads.flatMap(q => [q.a, q.b === undefined ? q.a : q.b]), ca = Math.max(0, -Math.min(0, ...ends)), cb = Math.max(0, Math.max(L, ...ends) - L), G = q => q.cls === 'G';
    const full = q => G(q) ? 1.35 : 1.5, low = q => G(q) ? 1 : 0, reg = q => region(q, L);
    // Load arrangements: everything; the span loaded and the cantilevers light; the cantilevers loaded and the span light.
    const cases = [beam(loads, L, ca, cb, full)]; if (ca || cb) cases.push(beam(loads, L, ca, cb, q => (reg(q) === 'span' ? full : low)(q)), beam(loads, L, ca, cb, q => (reg(q) === 'span' ? low : full)(q)));
    const R = { 1: {}, 2: {} };
    for (const q of loads) { const r2 = first(q) / L; R[2][q.cls] = (R[2][q.cls] || 0) + r2; R[1][q.cls] = (R[1][q.cls] || 0) + total(q) - r2; }
    const worst = end => { let fac = 0, unf = 0, up = 0; for (const g of ['left', 'span', 'right']) { let d = 0, v = 0; for (const q of loads) if (reg(q) === g) { const r2 = first(q) / L, x = end === 2 ? r2 : total(q) - r2; if (G(q)) d += x; else v += x; } const all = d + v; fac += all >= 0 ? 1.35 * d + 1.5 * v : d; unf += all >= 0 ? all : d; up += all >= 0 ? d : 1.35 * d + 1.5 * v; } return { fac, unf, up }; };
    const only = f => beam(loads, L, ca, cb, f), dG = only(q => G(q) ? 1 : 0), dQ = only(q => !G(q) && reg(q) === 'span' ? 1 : 0), cl = [...new Set(loads.map(q => q.cls))], each = (at, where) => Object.fromEntries(cl.map(c => [c, only(q => q.cls === c && (c === 'G' || reg(q) === where) ? 1 : 0).defl(at)]));
    const r = { sag: Math.max(...cases.map(c => c.sag.v)), hog: Math.max(...cases.map(c => c.hog.v)), V: Math.max(...cases.map(c => c.V.v)), at: cases[0].sag.x, dG: dG.defl('mid'), dQ: dQ.defl('mid'), byClass: each('mid', 'span'), Mmid: only(() => 1).moment(L / 2) };
    r.dT = r.dG + r.dQ;
    if (ca) { r.tipLclass = each('left', 'left'); r.tipL = Object.entries(r.tipLclass).reduce((t, [c, v]) => c === 'G' ? t : t + v, 0); }
    if (cb) { r.tipRclass = each('right', 'right'); r.tipR = Object.entries(r.tipRclass).reduce((t, [c, v]) => c === 'G' ? t : t + v, 0); }
    const w = [worst(1), worst(2)], checks = [], info = {};
    let skip = it.steel || it.timber ? '' : 'no section is chosen';                          // the reactions still pass on when the section can't be checked
    for (const [k, fn] of [['steel', steelBeam], ['timber', timberBeam]]) if (it[k]) try { const x = fn(it[k], r, L, ca, cb); checks.push(...x.checks); Object.assign(info, x.info); } catch (e) { skip = e.message; }
    ((it.steel || it.timber || {}).bearings || []).forEach((b, i) => { if (b && b.w && b.l && b.strength) checks.push(check('Bearing', 'Masonry under R' + (i + 1), w[i].fac * 1000 / (b.w * b.l), b.strength, 'N/mm²', b.l + 'x' + b.w + (b.h ? 'x' + b.h : '') + ' ' + b.type.toLowerCase())); });
    const warn = []; if (w[1].up < -.005) warn.push('R2 can lift: hold it down for ' + (-w[1].up).toFixed(1) + ' kN'); if (w[0].up < -.005) warn.push('R1 can lift: hold it down for ' + (-w[0].up).toFixed(1) + ' kN');
    if (it.steel && it.steel.restrained) warn.push('Eurobeam has this beam restrained; the quick check ignores that');
    return { R, worst: w, checks, warn, r, info, ca, cb, skip };
  }
  function solveUpright(it, loads) {
    if (it.loads.some(l => l.offset && l.offset !== 'N/A' && Number(l.offset) !== 0)) throw new Error('its loads are off centre, which needs Eurobeam');
    const R = { 1: {} }; loads.forEach(q => { R[1][q.cls] = (R[1][q.cls] || 0) + q.p; });
    const N = Object.entries(R[1]).reduce((t, [c, v]) => t + v * (c === 'G' ? 1.35 : 1.5), 0), unf = Object.values(R[1]).reduce((a, b) => a + b, 0), checks = [], L = it.span;
    let skip = ''; try { if (it.steel) {
      const s = steelOf(it.steel.name), fy = yieldOf(it.steel.grade, s.tf); if (!fy) throw new Error('I don’t know steel grade ' + it.steel.grade);
      const e = Math.sqrt(235 / fy), l1 = 93.9 * e, tall = s.tube || s.h / s.b > 1.2, weak = s.tube ? .21 : tall ? .34 : .49; if (s.tube ? Math.max(...s.ratio) > (s.round ? 90 * e * e : 42 * e) : (s.h - 2 * s.tf - 2 * s.r) / s.tw > 42 * e || (s.b - s.tw - 2 * s.r) / 2 / s.tf > 14 * e) throw new Error(it.steel.name + ' is class 4 in compression, which needs Eurobeam');
      const cap = (i, le, al) => buckle(leOf(le, L) * 1000 / i / l1, al) * s.A * fy / 1000;
      checks.push(check('Steel', 'Buckling, strong way', N, cap(s.iy, it.steel.le[0], tall ? .21 : .34), 'kN'), check('Steel', 'Buckling, weak way', N, cap(s.iz, it.steel.le[1], weak), 'kN'));
    } else {
      const t = it.timber, g = strength(t), A = t.n * t.b * t.h, cap = (d, le) => { const lam = leOf(le, L) * 1000 / (d / Math.sqrt(12)) / Math.PI * Math.sqrt(g.fc / g.E05), k = .5 * (1 + .2 * (lam - .3) + lam * lam); return Math.min(1, 1 / (k + Math.sqrt(k * k - lam * lam))) * g.fc * g.k * A / 1000; };
      checks.push(check('Timber', 'Buckling, one way', N, cap(t.h, t.le[0]), 'kN'), check('Timber', 'Buckling, other way', N, cap(t.n * t.b, t.le[1]), 'kN'));
    } } catch (e) { skip = e.message; }
    return { R, worst: [{ fac: N, unf, up: unf }], checks, warn: [], N, skip };
  }

  // Every item, in the order the loads flow. Map of id -> { name, R, worst, checks, use, error }.
  function solve(items) {
    const byId = new Map(items.map(i => [i.id, i])), out = new Map(), busy = new Set();
    const go = id => {
      if (out.has(id)) return; const it = byId.get(id); if (!it) return;
      if (busy.has(id)) { out.set(id, { name: it.name, error: 'its loads go round in a circle', R: {} }); return; }
      busy.add(id); it.loads.forEach(l => refs(l.w1 + ' ' + l.w2).forEach(r => go(r.item)));
      if (out.has(id)) return;
      try {
        if (it.kind === 'other') throw new Error('I don’t check “' + it.type + '” items'); if (!(it.span > 0)) throw new Error('it has no span');
        const q = resolve(it, out), r = (it.kind === 'beam' ? solveBeam : solveUpright)(it, q);
        r.name = it.name; r.use = r.checks.length ? Math.max(...r.checks.map(c => c.use)) : null; r.governs = r.checks.find(c => c.use === r.use); out.set(id, r);
      } catch (e) { out.set(id, { name: it.name, error: e.message, R: {}, checks: [], warn: [] }); }
    };
    items.forEach(i => go(i.id)); return out;
  }
  // The lightest sections that pass for this item, one per kind. The reactions don't change with the section.
  function lightest(items, id, solved) {
    const it = items.find(i => i.id === id), out = [], S = solved || solve(items); if (!it || it.kind === 'other' || !S.get(id) || S.get(id).error) return out;
    const q = resolve(it, S), tryOne = x => { const r = (it.kind === 'beam' ? solveBeam : solveUpright)({ ...it, ...x }, q); return r.skip ? null : Math.max(...r.checks.map(c => c.use)); };
    if (it.steel) { if (!ROLLED[it.steel.name]) return out; for (const k of ['UB', 'UC']) { const all = Object.keys(ROLLED).filter(n => n.endsWith(k)).map(rolled).sort((a, b) => a.mass - b.mass); for (const s of all) { const u = tryOne({ steel: { ...it.steel, name: s.name }, timber: null }); if (u !== null && u <= 1) { out.push({ name: s.name, use: u }); break; } } } }
    else if (it.kind === 'beam' && it.timber && !it.timber.odd) { const all = []; for (const n of [1, 2, 3, 4]) for (const h of [150, 175, 200, 225]) all.push({ n, b: 47, h }); all.sort((a, b) => a.n * a.h - b.n * b.h || a.h - b.h); for (const s of all) { const t = { ...it.timber, ...s }, u = tryOne({ timber: t }); if (u !== null && u <= 1) { out.push({ name: timberText(t), use: u }); break; } } }
    return out;
  }

  // ===== changing a file =====
  function relabel(doc) {
    const list = kid(doc.root, 'ITEMLIST'), its = itemsOf(doc), old = new Map(list.attrs), KIND = { beam: 'Beam', column: 'Column', post: 'Timber post/stud' };
    list.attrs = its.map(it => {
      const k = 'Item_' + it.id, name = get(itemNode(doc, it.id), 'Location'), head = it.id + ': ' + (KIND[it.kind] || it.type) + ': ' + name + ' [', st = it.steel, t = it.timber && (it.timber.n > 1 ? it.timber.n + 'no ' : '') + it.timber.b + ' x ' + it.timber.h + ' ' + it.timber.grade;
      const text = head + it.span.toFixed(1) + ' m.] ' + (it.kind === 'column' ? st.name.replace(/x/g, ' x ') : [st && st.name + ' [' + st.grade + ']', t].filter(Boolean).join(' '));
      return [k, old.has(k) && unesc(old.get(k)) === text ? old.get(k) : esc(text)];
    });
    const p = kid(doc.root, 'PROJECT'); set(p, 'Count', String(its.length));
  }
  const renumber = n => { loadNodes(n).forEach((l, i) => { l.name = 'LOAD_' + (i + 1); }); set(n, 'Loads', String(loadNodes(n).length)); };
  function setSpan(doc, id, v) { const n = itemNode(doc, id); set(n, get(n, 'Span') ? 'Span' : 'Length', Number(v).toFixed(3));
    // Eurobeam names a reaction after its beam and span, "Bm: L2-05 [1.4 m.] : R2"; keep the span in the name right.
    const mine = new RegExp('^#' + id + 'R\\d$'); itemNodes(doc).forEach(x => loadNodes(x).forEach(l => { if (mine.test(get(l, 'LoadXPw1') || get(l, 'LoadXP')) && /\[[\d.]+ m\.\]/.test(get(l, 'Desc'))) set(l, 'Desc', get(l, 'Desc').replace(/\[[\d.]+ m\.\]/, '[' + String(Number(Number(v).toFixed(2))).replace(/^(\d+)$/, '$1.0') + ' m.]')); }));
    relabel(doc);
  }
  function setSection(doc, id, text) {
    const n = itemNode(doc, id), it = itemsOf(doc).find(i => i.id === String(id)), s = M.sectionOf(text); if (!s) throw new Error('“' + text + '” is not a section I can read');
    if (s.steel) { if (!it.steel) throw new Error('Change this item to steel in Eurobeam'); const S = kid(n, 'STEEL') || n; set(S, 'Section', s.name); }
    else if (!it.timber) throw new Error('Change this item to timber in Eurobeam');
    else if (it.kind === 'post') { set(n, 'Width', String(s.n * s.b)); set(n, 'Depth', String(s.h)); }
    else { const T = kid(n, 'TIMBER'); set(T, 'Width', (s.n > 1 ? s.n + 'no ' : '') + s.b); set(T, 'Depth', s.h + 'mm'); }
    relabel(doc);
  }
  function setLoad(doc, id, i, v) { const l = loadNodes(itemNode(doc, id))[i], up = get(l, 'LoadXP') !== ''; for (const [k, a] of [['w1', up ? 'LoadXP' : 'LoadXPw1'], ['w2', 'LoadXPw2'], ['from', 'LoadStartPos'], ['to', 'LoadEndPos'], ['desc', up ? 'LoadName' : 'Desc']]) if (v[k] !== undefined) set(l, a, v[k]); }
  function removeLoad(doc, id, i) { const n = itemNode(doc, id), l = loadNodes(n)[i]; n.kids.splice(n.kids.indexOf(l), 1); renumber(n); }
  function addLoad(doc, id, v) {
    const n = itemNode(doc, id), ls = loadNodes(n), at = ls.length ? n.kids.indexOf(ls[ls.length - 1]) + 1 : 0, up = get(n, 'ItemType') !== 'Beam';
    const a = up ? { LoadActsAt: 'A', LoadDur: v.cls || 'BF', LoadName: v.desc, LoadXP: v.w1, LoadOffset: 'N/A' } : { LoadType: v.type || 'P', LoadClass: v.cls || 'BF', Desc: v.desc, LoadXPw1: v.w1, ...(v.type === 'U' ? {} : { LoadStartPos: v.from }), ...(v.type === 'R' || v.type === 'V' ? { LoadEndPos: v.to } : {}) };
    n.kids.splice(at, 0, node('LOAD_0', a)); renumber(n);
  }
  // ----- whole items: for members added, removed or changed on the plan -----
  const eachRef = (doc, fn) => itemNodes(doc).forEach(n => loadNodes(n).forEach(l => ['LoadXPw1', 'LoadXPw2', 'LoadXP'].forEach(k => { const v = get(l, k); if (/#\d+R\d/.test(v)) { const w = v.replace(/#(\d+)R(\d)/g, (all, i, e) => fn(i, e, all)); if (w !== v) set(l, k, w); } })));
  // Takes an item out, with the reactions it gave to others. Its number stays unused until compact().
  function removeItem(doc, id) {
    id = String(id);
    for (const n of itemNodes(doc)) loadNodes(n).map((l, i) => [i, get(l, 'LoadXPw1') || get(l, 'LoadXP')]).reverse().forEach(([i, w]) => { if (new RegExp('^\\s*#' + id + 'R\\d\\s*$').test(w)) removeLoad(doc, n.name.slice(5), i); });
    eachRef(doc, (i, e, all) => i === id ? '0' : all);
    doc.root.kids.splice(doc.root.kids.indexOf(itemNode(doc, id)), 1); relabel(doc);
  }
  const nextId = doc => String(Math.max(0, ...itemNodes(doc).map(n => Number(n.name.slice(5)))) + 1), nextUid = doc => String(Math.max(3000, ...itemNodes(doc).map(n => Number(get(n, 'UniqueID')) || 0)) + 1);
  function copyItem(doc, id) {
    const n = JSON.parse(JSON.stringify(itemNode(doc, id))), to = nextId(doc); n.name = 'ITEM_' + to; set(n, 'UniqueID', nextUid(doc)); doc.root.kids.push(n); relabel(doc); return to;
  }
  // A section change that also goes between steel and timber: the item is made again and keeps its loads.
  function swapSection(doc, id, text, mark) {
    const it = itemsOf(doc).find(i => i.id === String(id)), s = M.sectionOf(text), old = itemNode(doc, id); if (!s) throw new Error('“' + text + '” is not a section I can read');
    if (s.steel ? it.steel && !it.timber : !it.steel && it.timber) return setSection(doc, id, text);
    if (it.steel && it.timber) throw new Error('it is steel and timber together, so change it in Eurobeam');
    const uid = get(old, 'UniqueID'), n = it.kind === 'beam' ? beamNode(id, uid, mark || it.name, it.span, s) : uprightNode(id, uid, { mark: mark || it.name }, s, it.span), at = doc.root.kids.indexOf(old);
    n.kids.push(...loadNodes(old)); doc.root.kids[at] = n; renumber(n); relabel(doc);
  }
  // Eurobeam numbers its items 1, 2, 3 with no gaps, and refuses a load that points to an item further down the
  // file. So when the file is saved, an item moves up to just before the first one it loads, and gaps are closed.
  function compact(doc) {
    const nodes = itemNodes(doc), byNo = new Map(nodes.map(n => [n.name.slice(5), n])), needs = new Map(itemsOf(doc).map(i => [i.id, i.loads.flatMap(l => [...String(l.w1 || '').matchAll(/#(\d+)R/g)].map(m => m[1]))]));
    const order = [], seen = new Set(), visit = n => { if (!n || seen.has(n)) return; seen.add(n); (needs.get(n.name.slice(5)) || []).forEach(i => visit(byNo.get(i))); order.push(n); }; nodes.forEach(visit);
    const slots = nodes.map(n => doc.root.kids.indexOf(n)); order.forEach((n, i) => { doc.root.kids[slots[i]] = n; });
    const to = new Map(itemNodes(doc).map((n, i) => [n.name.slice(5), String(i + 1)])); if ([...to].every(([a, b]) => a === b)) return false;
    eachRef(doc, (i, e, all) => to.has(i) ? '#' + to.get(i) + 'R' + e : all); itemNodes(doc).forEach(n => { n.name = 'ITEM_' + to.get(n.name.slice(5)); }); relabel(doc); return true;
  }
  // Says who last changed the file, so changes made here are not put down to the person who saved it in Eurobeam.
  function stamp(doc, when) {
    const d = when.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace('Sept', 'Sep'), f = kid(doc.root, 'FILE');
    set(f, 'FileDate', d); set(f, 'FileTime', when.toLocaleTimeString('en-GB')); set(f, 'Author', 'Dashboard'); set(kid(doc.root, 'PROJECT'), 'LastSaved', d + ' by Dashboard');
  }

  // ===== a new file from the model =====
  // Load build-ups in kN/m2: Quorum's flat roof; the standard domestic floor.
  const BUILD = { floor: { g: '0.5', q: '1.5', cls: 'QA', name: 'Floor' }, roof: { g: '0.8', q: '0.75', cls: 'QH', name: 'Roof - flat' } };
  function blank(design, when) {
    const d = when.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace('Sept', 'Sep');
    const file = node('FILE', { Producer: 'Quorum dashboard design view', ProgramCode: 'EU100', Originator: 'Quorum dashboard', FileDate: d, FileTime: when.toLocaleTimeString('en-GB'), Author: 'Dashboard' });
    const project = node('PROJECT', { ProjectId: 'EB-' + when.toISOString().slice(0, 10).replace(/-/g, '') + '-00001', Count: '0', LastSaved: d + ' by Dashboard', FieldDesc1: 'Site address', FieldDesc2: 'Job', FieldDesc3: 'Client', FieldDesc4: 'Job number', Field1: design.title || '', Field2: '', Field3: '', Field4: design.job || '', PrintCopies: '0', PrtPrjIncSumm: 'N', SummIncNotes: 'Y', MakeQAFile: 'N', AdvanceSteel: 'Use', LogPgNums: 'N', NewBeamAutoOW: 'N', DesignEquation: '6.10', NoteLines: '0' });
    return { head: '<?xml version="1.0" encoding="UTF-8"?>\r\n', root: { name: 'EUROBEAM', attrs: [], kids: [file, project, node('ITEMLIST')] } };
  }
  const r2 = x => (Math.round(x * 100) / 100).toString(), r1 = x => (Math.round(x * 10) / 10).toString();
  const NONE = e => node('BEARING_R' + e, { Type: 'None' });
  function beamNode(id, uid, name, span, sec) {
    const steel = sec.steel, n = node('ITEM_' + id, { ItemType: 'Beam', UniqueID: uid, Location: name, Span: span.toFixed(3), AutoOW: 'Y', PrintPrjOps: '4', PrintLoadDiag: 'N', PrintBMSFDiag: 'N', Steel: steel ? 'Y' : 'N', Timber: steel ? 'N' : 'Y', RC: 'N', Loads: '0', NoteLines: '0', NoteFormat: 'Text', WebOpenings: '0', Splices: 'N' });
    n.kids.push(steel ? node('STEEL', { Grade: 'S355', Sections: '1', MinW: '0', MaxW: '500', MaxDefSpan: 'L/360', MaxDefCantR1: 'L/180', MaxDefCantR2: 'L/180', C1: '1.0', C1Value0: '1.000', C1Value1: '1.000', C1Value2: '1.000', C1Value3: '1.000', C1Value4: '1.000', C1Value5: '1.000', Restrained: 'No', Restraints: '0', EndRestraint1: 'E', EndRestraint2: 'E', LeffCantR1: '2.5L', LeffCantR2: '2.5L', Destabilising: 'N', CheckOrder: 'Check', Section: sec.name, ConsiderSecTypes: '', WebCheckR1: 'N', WebCheckR2: 'N', SBLR1: '0', SBLR2: '0', Exposure: '0:Omit', Flag: '99', ShowDetails: 'N', Spliced: 'N', NoteLines: '0' }, [NONE(1), NONE(2)])
      : node('TIMBER', { Members: '4', Width: (sec.n > 1 ? sec.n + 'no ' : '') + (sec.b === 50 ? 47 : sec.b), Depth: sec.h + 'mm', MaxDefSpan: 'L/250', MaxDefCantR1: '0.006L', MaxDefCantR2: '0.006L', Glulam: 'N', Grade: (/C\d+/.exec(sec.name) || ['C24'])[0], Flitched: 'N', ShowDetails: 'N', PrtPrjOps: '64', Flag: '99', NoteLines: '0', LoadSharing: 'N', ServiceClass: '1', LoadDur: 'Permanent' }, [NONE(1), NONE(2), node('NOTES')]));
    return n;
  }
  const uprightNode = (id, uid, m, sec, len) => sec.steel ? node('ITEM_' + id, { ItemType: 'Column', UniqueID: uid, Location: m.mark, Grade: 'S355', Length: len.toFixed(3), LeMajor: '1.0L', LeMinor: '1.0L', LengthAbove: '0', C1Factor: '0.000', ShowDetails: 'N', CheckOrder: 'Check', Section: sec.name, ConsiderSecTypes: '', PrintPrjOps: '2', Flag: '0', Base: 'N', Loads: '0', NoteLines: '0' })
    : node('ITEM_' + id, { ItemType: 'Post or stud', UniqueID: uid, Location: m.mark, Length: len.toFixed(3), LoadSharing: 'N', Width: String(sec.n * sec.b), Depth: String(sec.h), ServiceClass: '1', Grade: (/C\d+/.exec(sec.name) || ['C24'])[0], LoadDur: 'Long term', LeMajor: '1.0L', LeMinor: '1.0L', ShowDetails: 'N', PrtPrjOps: '2', Flag: '0', NoteLines: '0', Loads: '0' }, [node('NOTES')]);

  // Floor and flat roof loads on a beam from the joist areas beside it.
  function areaLoads(design, m) {
    const out = [], s = m.path[0], e = m.path[m.path.length - 1], alongX = Math.abs(e[0] - s[0]) > Math.abs(e[1] - s[1]), i = alongX ? 0 : 1, j = 1 - i, over = m.overhang || 0, flip = e[i] < s[i], span = M.drawnSpan(m);
    for (const J of design.members.filter(x => x.kind === 'joists')) {
      const top = J.z - (m.path.length > 2 ? m.path[1][2] : s[2]); if (Math.abs(top) > 120) continue;                                                     // a beam under another beam gets its load from that beam
      const lo = [J.rect[0], J.rect[1]], hi = [J.rect[2], J.rect[3]], across = J.dir === (alongX ? 'y' : 'x'), c = s[j], a = Math.max(lo[i], Math.min(s[i], e[i])), b = Math.min(hi[i], Math.max(s[i], e[i]));
      if (b - a < 150 || c < lo[j] - 150 || c > hi[j] + 150) continue;
      const B = design.levels.findIndex(l => l.id === J.level) > 0 && /roof/i.test(J.id) ? BUILD.roof : BUILD.floor, edge = Math.min(Math.abs(c - lo[j]), Math.abs(c - hi[j])) <= 150;
      if (across && !edge) continue;                                                        // joists run over it: not measured as a support
      const width = across ? r1((hi[j] - lo[j]) / 1000) + '/2' : r1((J.spacing || 400) / 1000) + (edge ? '/2' : ''), p = x => ((flip ? s[i] - x : x - s[i]) - over) / 1000, f = Math.min(p(a), p(b)), t = Math.max(p(a), p(b)), whole = !!m.designSpan || f < .1 && f > -.1 && t > span - .1 && t < span + .1;
      for (const [k, cls, nm] of [['g', 'G', B.name], ['q', B.cls, B.name + ' - imposed']]) out.push({ type: whole ? 'U' : 'R', cls, desc: nm, w1: B[k] + '*' + width, ...(whole ? {} : { from: r2(Math.abs(f) < .1 ? 0 : f), to: t > span - .1 && t < span + .1 ? 'L' : r2(t) }) });
    }
    return out;
  }
  // Adds an item for every member that has none, with own weight, joist loads and the reactions that land on it.
  // Returns what it made. Roof slopes, walls and partitions are not in the model, so the page says to add them.
  function addMissing(design, doc) {
    const members = design.members, made = [], has = new Set(itemsOf(doc).map(i => i.id)), todo = members.filter(m => (M.isLine(m) || M.isUpright(m)) && !has.has(String(m.calc || '')) && M.sectionOf(m.section));
    // what rests on what: { id: [{ from, end, at }] }
    const on = new Map(members.map(m => [m, []]));
    for (const m of members) { if (M.isLine(m)) for (const end of [1, 2]) { const s = M.support(members, m, end); if (s) on.get(s.member).push({ from: m, end, at: s.at }); } else if (M.isUpright(m)) { const c = M.carrier(members, m, 1); if (c) on.get(c.beam).push({ from: m, end: 1, at: c.at }); } }
    const order = [], seen = new Set(), visit = m => { if (seen.has(m)) return; seen.add(m); on.get(m).forEach(x => visit(x.from)); if (todo.includes(m)) order.push(m); }; todo.forEach(visit);
    let next = Math.max(0, ...[...has].map(Number)) + 1, uid = Math.max(3000, ...itemNodes(doc).map(n => Number(get(n, 'UniqueID')) || 0)) + 1;
    const ref = new Map(members.filter(m => has.has(String(m.calc || ''))).map(m => [m, String(m.calc)]));
    for (const m of order) {
      const sec = M.sectionOf(m.section), up = M.isUpright(m); if (up && !on.get(m).some(x => ref.get(x.from))) continue;   // nothing drawn lands on it
      const id = String(next++);
      doc.root.kids.push(up ? uprightNode(id, String(uid++), m, sec, Math.abs(m.path[1][2] - m.path[0][2]) / 1000) : beamNode(id, String(uid++), m.mark, Math.max(.1, Number(r1(M.drawnSpan(m)))), sec));
      if (!up) {
        const cant = (m.overhang || 0) > 400 ? r2(m.overhang / 1000) : '', kg = sec.steel ? (rolled(sec.name) || { mass: sec.mass }).mass : sec.area * 4.2e-4, w = r2(Math.max(.05, Math.ceil(kg * 9.81 / 1000 / .05 - 1e-6) * .05));
        addLoad(doc, id, cant ? { type: 'R', cls: 'G', desc: 'o.w.', w1: w, from: '-' + cant, to: 'L' } : { type: 'U', cls: 'G', desc: 'o.w.', w1: w });
        // Eurobeam only passes own weight on to columns and posts when its start and end are written too, in this order.
        loadNodes(itemNode(doc, id))[0].attrs = Object.entries({ LoadType: cant ? 'R' : 'U', LoadStartPos: cant ? '-' + cant : '0', LoadEndPos: 'L', IsOWLoad: 'Y', LoadClass: 'G', Desc: 'o.w.', LoadXPw1: w }).map(([k, v]) => [k, String(v)]);
        areaLoads(design, { ...m, overhang: m.overhang || 0 }).forEach(v => addLoad(doc, id, v));
      }
      for (const x of on.get(m)) { const r = ref.get(x.from); if (r) addLoad(doc, id, { desc: x.from.mark + ': R' + x.end, w1: '#' + r + 'R' + x.end, from: r2(x.at) }); }
      ref.set(m, id); made.push({ member: m.id, item: id });
    }
    relabel(doc); return made;
  }

  // ===== putting a finding right =====
  // What a finding's button would do, or null when only the engineer can say.
  function fixFor(design, doc, f) {
    const its = itemsOf(doc), item = id => its.find(i => i.id === String(id)), x = f.fix; if (!x) return null;
    const near = (id, at) => { const it = item(id), c = Math.max(0, ...it.loads.map(l => -parseFloat(l.from) || 0)), p = at < 0 && Math.abs(-at - c) < .1 ? -c : at; return r2(p); };
    if (x.do === 'link') return { label: 'Add this load', run: () => addLoad(doc, x.item, { desc: x.name, w1: x.ref, from: near(x.item, x.at) }) };
    if (x.do === 'move') { const i = item(x.item).loads.findIndex(l => l.w1 === x.ref && l.from === x.was); return i < 0 ? null : { label: 'Use the drawn position', run: () => setLoad(doc, x.item, i, { from: near(x.item, x.at) }) }; }
    if (x.do === 'section') return { label: 'Use the drawn section', run: () => setSection(doc, x.item, x.section) };
    if (x.do === 'span') return { label: 'Use the drawn span', run: () => setSpan(doc, x.item, x.span) };
    if (x.do === 'relink') { const i = item(x.item).loads.findIndex(l => l.w1 === x.was); return i < 0 ? null : { label: 'Take it from ' + x.from, run: () => setLoad(doc, x.item, i, { w1: x.ref, desc: x.name }) }; }
    return null;
  }

  return { parse, write, itemsOf, evaluate, rolled, ROLLED, hollow, solve, lightest, setSpan, setSection, swapSection, removeItem, copyItem, compact, areaLoads, setLoad, addLoad, removeLoad, stamp, blank, addMissing, fixFor, sectionText };
});
