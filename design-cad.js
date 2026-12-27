// The CAD button of the design view: turns the members, plans and calculations on screen into an AutoLISP
// file. Loaded in GstarCAD or AutoCAD, that file copies Quorum's residential drawing template from the
// person's own OneDrive and draws one A2 sheet for each floor in the copy, with the template's own layers,
// text styles, blocks, member schedule, notes and title block. No page or network code, so scripts/check.js can test it.
//
// Plan coordinates are millimetres with y down the sheet; CAD coordinates have y up.
(function (root, make) {
  const node = typeof module === 'object' && module.exports, m = node ? make(require('./design-model')) : make(root.qprDesignModel);
  if (node) module.exports = m; else root.qprDesignCad = m;
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';
  const r0 = Math.round, r1 = n => Math.round(n * 10) / 10, dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const STATUS = ['PRELIMINARY', 'DESIGN', 'FOR TENDER', 'CONSTRUCTION', 'AS BUILT'];
  // The A2 sheet in paper millimetres, as in the template: the view window, and where the schedule goes in it.
  const PAPER = { w: 579, h: 381.87, plan: [8, 10, 394, 340], schedule: [413.9, 31.6] };

  // ----- LISP text -----
  const plain = s => String(s === undefined || s === null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[×]/g, 'x').replace(/[\u0000-\u001f]+/g, ' ');
  // A string for AutoLISP. Anything outside ASCII goes in as \U+XXXX, which MText shows as the character.
  const q = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, c => '\\\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')) + '"';
  // Text from the job shown in an MText: its own backslashes and braces must not act as formatting.
  const mt = s => plain(s).replace(/\\/g, '\\\\').replace(/([{}])/g, '\\$1');
  const n = x => { const v = Number(x); if (!isFinite(v)) throw new Error('A coordinate is not a number'); return String(r1(v)); };
  const list = a => '(' + a.join(' ') + ')';

  // ----- the architect's plan: path runs to joined lines, cut to the sheet -----
  function segments(runs) {
    const out = [];
    for (const r of runs || []) {
      if (!r.s || /^#f{3}(f{3})?$/i.test(r.s)) continue;                    // white fills and white lines only cover others
      let at = null, start = null;
      String(r.d).replace(/([MLCZ])([^MLCZ]*)/g, (_, c, a) => {
        const v = a.trim() ? a.trim().split(/[\s,]+/).map(Number) : [];
        if (c === 'M') { at = start = v; return ''; }
        if (c === 'C' && at) { const p = at; for (let i = 1; i <= 6; i++) { const t = i / 6, u = 1 - t, f = k => u * u * u * p[k] + 3 * u * u * t * v[k] + 3 * u * t * t * v[2 + k] + t * t * t * v[4 + k], b = [f(0), f(1)]; out.push([at, b]); at = b; } return ''; }
        const to = c === 'Z' ? start : v; if (at && to) out.push([at, to]); at = to; return '';
      });
    }
    return out;
  }
  function clip([a, b], [x0, y0, x1, y1]) {
    let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const [p, d] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
      if (!p) { if (d < 0) return null; continue; }
      const t = d / p; if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
  }
  // Each line once, then joined end to end so that the drawing holds outlines and not thousands of short pieces.
  function outlines(runs, box) {
    const seen = new Set(), at = new Map(), segs = [], key = p => p[0] + ',' + p[1];
    for (const s of segments(runs)) {
      const c = clip(s, box); if (!c) continue;
      const a = c[0].map(r0), b = c[1].map(r0), ka = key(a), kb = key(b); if (ka === kb) continue;
      const k = ka < kb ? ka + ' ' + kb : kb + ' ' + ka; if (seen.has(k)) continue; seen.add(k);
      const g = { a, b, used: false }; segs.push(g); for (const x of [ka, kb]) { if (!at.has(x)) at.set(x, []); at.get(x).push(g); }
    }
    const next = p => { const l = at.get(key(p)); return l.length === 2 ? l.find(g => !g.used) : null; }, out = [];   // stop where three or more meet
    for (const g of segs) {
      if (g.used) continue; g.used = true; const line = [g.a, g.b];
      for (let s; (s = next(line[line.length - 1]));) { s.used = true; line.push(key(s.a) === key(line[line.length - 1]) ? s.b : s.a); }
      for (let s; (s = next(line[0]));) { s.used = true; line.unshift(key(s.a) === key(line[0]) ? s.b : s.a); }
      const thin = [line[0]];                                               // drop points in the middle of a straight line
      for (let i = 1; i < line.length - 1; i++) { const p = thin[thin.length - 1], c = line[i], d = line[i + 1]; if (Math.abs((c[0] - p[0]) * (d[1] - p[1]) - (c[1] - p[1]) * (d[0] - p[0])) > dist(p, d) * .5 || (c[0] - p[0]) * (d[0] - c[0]) + (c[1] - p[1]) * (d[1] - c[1]) < 0) thin.push(c); }
      thin.push(line[line.length - 1]); out.push(thin);
    }
    return out;
  }

  // ----- keeping labels apart: every shape is a rectangle that may be turned -----
  const rect = (x, y, w, h, a) => { const c = Math.cos(a || 0), s = Math.sin(a || 0); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [x + i * w / 2 * c - j * h / 2 * s, y + i * w / 2 * s + j * h / 2 * c]); };
  const lineRect = (a, b, t) => rect((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, dist(a, b), t, Math.atan2(b[1] - a[1], b[0] - a[0]));
  function hit(p, k) {
    for (const s of [p, k]) for (let i = 0; i < 2; i++) {
      const nx = s[i + 1][1] - s[i][1], ny = s[i][0] - s[i + 1][0], f = z => { const v = z.map(c => c[0] * nx + c[1] * ny); return [Math.min(...v), Math.max(...v)]; }, A = f(p), B = f(k);
      if (A[1] <= B[0] || B[1] <= A[0]) return false;
    }
    return true;
  }

  // ----- what the template calls a section -----
  function steelBlock(text) {
    const s = M.sectionOf(text); if (s && s.steel) return { state: 'Steel ' + s.name.slice(-2), size: s.name.slice(0, -3), h: s.h, b: s.b, top: true };
    const m = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*(PFC|SHS|RHS)/i.exec(text || ''), c = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*CHS/i.exec(text || '');
    if (m) { const k = m[4].toUpperCase(); return { state: 'Steel ' + k + (k === 'PFC' ? '' : ' 355'), size: [m[1], m[2], m[3]].join('x'), h: Number(m[1]), b: Number(m[2]) }; }
    return c ? { state: 'Steel CHS 355', size: c[1] + 'x' + c[2], h: Number(c[1]), b: Number(c[1]) } : null;
  }
  // Quorum's schedules give the fixing of double and triple members with the section.
  const specOf = m => { const s = M.sectionOf(m.section); return plain(m.section).trim() + (m.kind === 'beam' && s && !s.steel && s.n > 1 && !/bolt/i.test(m.section) ? ' + T/C + M12 bolts @ 600c/c' : ''); };
  const refOf = m => (m.kind === 'column' ? 'Col ' : m.kind === 'post' ? 'Post ' : 'Beam ') + plain(m.mark);
  const numberOf = L => { const m = /\((?:QPM-DR-)?(S-[A-Z]?\d+)\)/i.exec(L.structure || ''); return m ? m[1].toUpperCase() : ''; };
  // The template's own titles; each also sets the drawing number.
  const TITLES = [[/^ground/i, 'Ground Floor Structure on Basement Plan', /basement/i, 'S-001'], [/^first/i, 'First Floor Structure on Ground Floor Plan', /ground/i, 'S-010'], [/^second/i, 'Second Floor Structure on First Floor Plan', /first/i, 'S-020'], [/^roof/i, 'Roof Structure on Second Floor Plan', /second|loft/i, 'S-030']];

  // Which way a column or post is turned: as the model says, or with the beam it carries. a: angle of its depth.
  function depthAngle(members, m) {
    if (m.turn !== undefined && m.turn !== null) return { a: m.turn ? 0 : Math.PI / 2, sure: true };
    const p = m.path[m.path.length - 1], s = M.sectionOf(m.section), post = m.kind === 'post' || (s && !s.steel);
    const on = members.filter(b => M.isLine(b) && b.level === m.level).map(b => ({ b, q: M.project(b, p) })).filter(x => x.q.off < 150 && x.q.d > -200 && x.q.d < M.planLength(x.b) + 200).sort((a, b) => a.q.off - b.q.off)[0];
    if (!on) return { a: Math.PI / 2, sure: false };
    const a = on.b.path[0], b = on.b.path[on.b.path.length - 1], along = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : Math.PI / 2;
    return { a: post ? Math.PI / 2 - along : along, sure: !!(s && s.b === s.h) };
  }
  const inPoly = (p, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

  // ===== the sheets, worked out in CAD coordinates =====
  // design: the design view's data with the members as they now are. items: the calculations (qprDesignCalc.itemsOf).
  // info: { by, rev, status, date, results }. Gives { sheets, todo, file, scale }: todo is what a person still has to add or check.
  function plan(design, items, info) {
    info = info || {}; const all = design.members || [], calc = new Map((items || []).map(i => [String(i.id), i])), todo = [], results = info.results || new Map();
    const floors = design.levels.map((L, i) => ({ L, i, no: numberOf(L) })).filter(f => f.L.structure && all.some(m => m.level === f.L.id && m.kind !== 'existing'));
    if (!floors.length) throw new Error('There are no floors with structure to draw.');
    const nos = new Set(); floors.forEach(f => { if (!f.no || nos.has(f.no)) { const t = TITLES.find(t => t[0].test(f.L.structure)); f.no = t && !nos.has(t[3]) ? t[3] : 'S-0' + (10 * f.i + 1); todo.push({ sheet: f.no, text: 'The drawing number was not in the design file. Check it.' }); } nos.add(f.no); });
    // One window for every sheet, so that the floors sit in the same place on paper.
    const own = all.filter(m => floors.some(f => f.L.id === m.level)).flatMap(m => m.rect ? [[m.rect[0], m.rect[1]], [m.rect[2], m.rect[3]]] : m.path), xs = own.map(p => p[0]), ys = own.map(p => p[1]), need = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const P = PAPER.plan, S = [50, 100].find(s => need[2] - need[0] + 5000 <= (P[2] - P[0]) * s && need[3] - need[1] + 1500 <= (P[3] - P[1]) * s);
    if (!S) throw new Error('The structure is too large for an A2 sheet at 1:100.');
    const k = S / 50, runsOf = L => { const p = (design.plans || {})[L.id] || {}; return p.proposed || p.existing; };
    let ext = null; for (const f of floors) for (const s of segments((runsOf(f.L) || {}).runs)) for (const p of s) ext = ext ? [Math.min(ext[0], p[0]), Math.min(ext[1], p[1]), Math.max(ext[2], p[0]), Math.max(ext[3], p[1])] : [p[0], p[1], p[0], p[1]];
    ext = ext || need; const size = [(P[2] - P[0]) * S, (P[3] - P[1]) * S], start = i => ext[i + 2] - ext[i] <= size[i] - (i ? 0 : 1500 * k) ? (i ? ext[i] : ext[i] - 200 * k) : Math.max(need[i + 2] + (i ? 700 : 2600) * k - size[i], Math.min(need[i] - 700 * k, (need[i] + need[i + 2] - size[i]) / 2));
    const win = [start(0), start(1)], box = [win[0], win[1], win[0] + size[0], win[1] + size[1]];
    const W = PAPER.w * S, H = PAPER.h * S, sheets = [];

    floors.forEach((f, si) => {
      const X0 = 60000 + si * (W + 4000), Y1 = 40000, X = x => X0 + P[0] * S + x - win[0], Y = y => Y1 - P[1] * S - (y - win[1]), c = p => [X(p[0]), Y(p[1])];
      const ops = [], L = f.L, ms = all.filter(m => m.level === L.id), beams = ms.filter(M.isLine), ups = ms.filter(M.isUpright), say = text => todo.push({ sheet: f.no, text });
      const lines = [], blocks = [], words = [];                             // what labels keep clear of: member lines, symbols, other labels
      const cost = z => lines.reduce((t, l) => t + (hit(z, l) ? 5 : 0), 0) + blocks.reduce((t, l) => t + (hit(z, l) ? 8 : 0), 0) + words.reduce((t, l) => t + (hit(z, l) ? 12 : 0), 0);
      const best = opts => { let b = null; opts.forEach((o, i) => { const v = cost(o.z) + i * .01 + (o.worse || 0); if (!b || v < b.v) b = { v, o }; }); words.push(b.o.z); return b.o; };
      const wide = s => s.length * 78 * k;

      // beams, drawn along their centre lines and stopped just short of a beam that carries them
      const stop = (m, e) => { const p = M.isLine(m) && m.path[e === 1 ? 0 : m.path.length - 1], s = !(e === 1 ? m.overhang : m.overhangEnd) && M.support(all, m, e); return p && s && M.isLine(s.member) ? 50 * k : 0; };
      for (const m of beams) {
        let pts = m.path.map(c); const a = pts[0], b = pts[pts.length - 1], len = dist(a, b); if (len < 20) continue;
        const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]; if (pts.every(p => Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]) < 5)) pts = [a, b];
        const s1 = stop(m, 1), s2 = stop(m, 2); if (len > s1 + s2 + 100) { pts[0] = [a[0] + u[0] * s1, a[1] + u[1] * s1]; pts[pts.length - 1] = [b[0] - u[0] * s2, b[1] - u[1] * s2]; }
        ops.push(['ln', len < 1000 * k ? .5 : 1, ...pts.flat()]); lines.push(...pts.slice(1).map((p, i) => lineRect(pts[i], p, 20)));
      }
      for (const m of ms.filter(m => m.kind === 'existing' && m.path)) { const pts = m.path.map(c); ops.push(['ln', 1, ...pts.flat()]); lines.push(...pts.slice(1).map((p, i) => lineRect(pts[i], p, 20))); }

      // columns and posts, then those of the storey above that stand on this floor
      const above = (() => { const g = floors[si + 1]; if (!g || L.z === undefined) return []; const tops = beams.flatMap(b => b.path.map(p => p[2])); const z = tops.length ? Math.max(...tops) : null; return all.filter(m => m.level === g.L.id && M.isUpright(m) && (z === null || Math.abs(m.path[0][2] - z) < 400)); })();
      const pins = [], turned = new Set();
      for (const m of [...ups, ...above]) {
        const p = c(m.path[0]), over = m.level !== L.id, t = depthAngle(all, m), s = M.sectionOf(m.section), steel = steelBlock(m.section);
        if (pins.some(z => dist(z.p, p) < 60 && z.over === over)) continue;
        if (steel) {
          const o = steel.top ? steel.h / 2 : 0;                             // the block's own point is on its top flange
          ops.push(['st', steel.state, steel.size, p[0] + (t.a === 0 ? -o : 0), p[1] + (t.a === 0 ? 0 : o), t.a === 0 ? 90 : 0, steel.top ? 1 : 0, steel.b, steel.h]); blocks.push(rect(p[0], p[1], t.a === 0 ? steel.h : steel.b, t.a === 0 ? steel.b : steel.h));
        } else {
          const d = s ? [s.b * s.n, s.h] : [100, 100], w = t.a === 0 ? d[1] : d[0], h = t.a === 0 ? d[0] : d[1];
          ops.push(['po', d[0] + 'x' + d[1], p[0], p[1], t.a === 0 ? 90 : 0, w, h]); blocks.push(rect(p[0], p[1], w, h));
          if (!s) say(refOf(m) + ' has no size I can read; it is drawn as a 100x100 box.');
        }
        if (!t.sure && !over) turned.add(refOf(m));
        pins.push({ m, p, over, r: Math.max(...[steel ? steel.h : s ? Math.max(s.b * s.n, s.h) : 100]) / 2 });
      }

      if (turned.size) say('Check which way these are turned: ' + [...turned].join(', ') + '. The drawing turns them to suit the beam they carry.');

      // padstones and bearing plates where a beam ends on a wall, with the sizes in its calculation
      const pads = [], missing = [], differs = [];
      for (const m of beams) for (const e of [1, 2]) {
        if (M.support(all, m, e)) continue;
        const it = calc.get(String(m.calc)), odd = it && it.span && Math.abs(M.drawnSpan(m) - it.span) > Math.max(.25, it.span * .1), br = it && !odd && ((it.steel || it.timber || {}).bearings || [])[e - 1];
        if (!br || !br.l || !br.w) { (odd ? differs : missing).push(m.mark + ' R' + e); continue; }
        const at = c(M.reactionAt(m, e)), end = c(m.path[e === 1 ? 0 : m.path.length - 1]), other = c(m.path[e === 1 ? m.path.length - 1 : 0]), len = dist(end, other) || 1, u = [(end[0] - other[0]) / len, (end[1] - other[1]) / len], over = e === 1 ? m.overhang : m.overhangEnd;
        const ang = Math.atan2(u[1], u[0]), mid = over ? at : [end[0] - u[0] * br.w / 2, end[1] - u[1] * br.w / 2], walls = ((design.walls || {})[L.id] || {}).proposed || [];
        const inWall = z => { let t = 0; for (let i = -4; i <= 4; i++) { const p = [mid[0] + Math.cos(z) * i / 9 * br.l, mid[1] + Math.sin(z) * i / 9 * br.l], b = [p[0] - X0 - P[0] * S + win[0], Y1 - P[1] * S - p[1] + win[1]]; if (walls.some(w => inPoly(b, w))) t++; } return t; };
        const turn = walls.length && inWall(ang) > inWall(ang + Math.PI / 2) ? ang : ang + Math.PI / 2, shape = rect(mid[0], mid[1], br.l, br.w, turn);
        if (pads.some(z => dist(z.mid, mid) < 60)) continue;
        ops.push(['pl', 'QPM_Bearings', 1, ...shape.flat()]); blocks.push(shape);
        const plate = /plate/i.test(br.type || ''), res = (results.get(String(m.calc)) || []).find(t => new RegExp('^Bearing R' + e + ':.*plate', 'i').test(t)), th = plate && res && /(\d+)\s*mm S\d+/.exec(res);
        if (plate && !th) say('Add the thickness of the bearing plate at ' + m.mark + ' R' + e + '.');
        pads.push({ mid, u, shape, text: [br.l + '(l)x' + br.w + '(w)' + (plate ? (th ? 'x' + th[1] + '(t)' : '') : br.h ? 'x' + br.h + '(d)' : ''), plate ? 'MS bearing plate' : 'Concrete padstone'] });
      }
      if (differs.length) say('Add the bearing at ' + differs.join(', ') + ': the span drawn is not the span calculated, so the size in the calculation was not used.');
      if (missing.length) say('Add the bearing (padstone, plate or hanger) at ' + missing.join(', ') + ': there is none to draw from the calculations.');

      // text goes in the order that leaves the least choice: leaders, cantilevers, spans, then the marks
      for (const p of pads) {
        const w = Math.max(...p.text.map(wide)), xs = p.shape.map(z => z[0]), ys = p.shape.map(z => z[1]), R = Math.max(...xs), l = Math.min(...xs), T = Math.max(...ys), B = Math.min(...ys), opts = [];
        for (const side of p.u[0] < -.5 ? [-1, 1] : [1, -1]) for (const dy of [0, 300, -300, 600, -600]) { const a = dy ? [p.mid[0], dy > 0 ? T : B] : [side > 0 ? R : l, p.mid[1]], b = [(side > 0 ? R : l) + side * (dy ? 100 : 270) * k, a[1] + dy * k], tx = b[0] + side * 250 * k; opts.push({ a, b, side, z: rect(tx + side * w / 2, b[1], w, 300 * k), worse: dy ? .5 : 0 }); }
        const o = best(opts); ops.push(['ml', p.text.join('\\P'), o.a[0], o.a[1], o.b[0], o.b[1], o.side]); lines.push(lineRect(o.a, o.b, 20));
      }
      for (const m of beams) for (const e of [1, 2]) {
        const over = e === 1 ? m.overhang : m.overhangEnd; if (!(over > 400)) continue;
        const a = c(m.path[e === 1 ? 0 : m.path.length - 1]), b = c(M.reactionAt(m, e)), ang = Math.atan2(b[1] - a[1], b[0] - a[0]), opts = [];
        for (const g of [380, -380, 600, -600]) { const x = (a[0] + b[0]) / 2 - Math.sin(ang) * g * k, y = (a[1] + b[1]) / 2 + Math.cos(ang) * g * k; opts.push({ x, y, z: rect(x, y, Math.max(over, wide('Cantilever')), 220 * k, ang) }); }
        const o = best(opts); ops.push(['dm', a[0], a[1], b[0], b[1], o.x, o.y, ang * 180 / Math.PI, 'Cantilever']);
      }

      // joist spans: one symbol in each bay between the beams that run with the joists
      const key = [], tick = { F: [2, 1, 3], J: [2, 1, 3], R: [2, 1, 3] }, NAME = { F: ['F - Floor joists ', 'Floor joists'], J: ['J - Flat roof joists ', 'Flat roof joists'], R: ['R - Pitched rafters ', 'Pitched rafters'] };
      for (const m of ms.filter(m => m.kind === 'joists')) {
        const t = /rafter/i.test(m.id + m.mark) ? 'R' : /roof/i.test(m.id + ' ' + L.structure) ? 'J' : 'F', text = NAME[t][1] + ' - ' + plain(m.section) + ' @ ' + (m.spacing || 400) + 'c/c';
        let g = key.find(z => z.text === text); if (!g) { const no = tick[t][key.filter(z => z.t === t).length]; if (!no) { say('There are more than three kinds of ' + NAME[t][1].toLowerCase() + '; add the symbol for ' + text + '.'); continue; } g = { t, text, state: NAME[t][0] + no }; key.push(g); }
        const R = m.rect, v = m.dir === 'y', lo = v ? R[0] : R[1], hi = v ? R[2] : R[3], s0 = v ? R[1] : R[0], s1 = v ? R[3] : R[2], cuts = [lo, hi];
        for (const b of beams) { const p = b.path[0], z = b.path[b.path.length - 1], i = v ? 0 : 1; if (Math.abs(p[i] - z[i]) > 30) continue; const o = 1 - i, len = Math.min(s1, Math.max(p[o], z[o])) - Math.max(s0, Math.min(p[o], z[o])); if (len > .5 * (s1 - s0) && p[i] > lo + 100 && p[i] < hi - 100) cuts.push(p[i]); }
        cuts.sort((a, b) => a - b);
        for (let i = 1; i < cuts.length; i++) {
          if (cuts[i] - cuts[i - 1] < 600) continue; const opts = [];
          for (const a of [.5, .4, .6, .3, .7]) for (const b of [.5, .35, .65, .25, .75]) { const x = cuts[i - 1] + (cuts[i] - cuts[i - 1]) * a, y = s0 + (s1 - s0) * b, p = c(v ? [x, y] : [y, x]); opts.push({ p, z: rect(p[0], p[1], (v ? 172 : 606) * k, (v ? 606 : 172) * k) }); }
          const o = best(opts); ops.push(['sp', g.state, o.p[0], o.p[1], v ? 90 : 0]);
        }
      }

      // marks, short beams first
      for (const m of [...beams].sort((a, b) => M.planLength(a) - M.planLength(b))) {
        const a = c(m.path[0]), b = c(m.path[m.path.length - 1]), len = dist(a, b); if (len < 20) continue;
        let ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2 + .01) ang -= Math.PI; if (ang <= -Math.PI / 2 + .01) ang += Math.PI;
        const s = refOf(m), two = wide(s) > len - 100, w = two ? Math.max(wide('Beam'), wide(plain(m.mark))) : wide(s), h = (two ? 270 : 110) * k, nx = -Math.sin(ang), ny = Math.cos(ang), opts = [];
        for (const t of [.5, .4, .6, .3, .7, .2, .8]) for (const side of [1, -1]) { const g = side * (h / 2 + 55 * k), x = a[0] + (b[0] - a[0]) * t + nx * g, y = a[1] + (b[1] - a[1]) * t + ny * g; opts.push({ x, y, z: rect(x, y, w, h, ang) }); }
        const o = best(opts); ops.push(['tx', two ? 'Beam\\P' + mt(m.mark) : mt(s), o.x, o.y, ang * 180 / Math.PI, 5, 0]);
      }
      for (const m of ms.filter(m => m.kind === 'existing' && m.path)) {
        const a = c(m.path[0]), b = c(m.path[m.path.length - 1]); let ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2 + .01) ang -= Math.PI; if (ang <= -Math.PI / 2 + .01) ang += Math.PI;
        const name = plain(m.mark).split(',')[0].trim(), s = 'Existing ' + (/^(hip|valley|ridge)$/i.test(name) ? name + ' Beam' : name.replace(/^existing\s*/i, '')) + ' (assumed) TBC', w = wide(s), opts = [];
        for (const t of [.5, .4, .6, .3, .7]) for (const side of [1, -1]) { const g = side * 110 * k, x = a[0] + (b[0] - a[0]) * t - Math.sin(ang) * g, y = a[1] + (b[1] - a[1]) * t + Math.cos(ang) * g; opts.push({ x, y, z: rect(x, y, w, 110 * k, ang) }); }
        const o = best(opts); ops.push(['tx', mt(s), o.x, o.y, ang * 180 / Math.PI, 5, 0]);
      }
      for (const z of pins) {
        const s = z.over ? (z.m.kind === 'post' ? 'Post over' : 'Col over') : refOf(z.m), w = wide(s), opts = [], d = z.r + 30 * k;
        for (const [sx, sy] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) { const x = z.p[0] + sx * d, y = z.p[1] + sy * d, ang = sx * sy * Math.PI / 4; opts.push({ x, y, ang, att: sx > 0 ? 4 : 6, z: rect(x + sx * w * .354, y + sy * w * .354, w, 110 * k, ang) }); }
        const o = best(opts); ops.push(['tx', mt(s), o.x, o.y, (o.ang * 180 / Math.PI + 360) % 360, o.att, 0]);
      }

      // the schedule: beams, then columns and posts, each mark once
      const rows = (ks, sort) => { const by = new Map(); for (const m of ms.filter(m => ks.includes(m.kind))) { const id = refOf(m) + '|' + specOf(m); if (!by.has(id)) by.set(id, [refOf(m), specOf(m), plain(m.note || '').split(';')[0]]); } return [...by.values()].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })); };
      const B = rows(['beam']), U = [...rows(['column']), ...rows(['post'])], up = floors[si + 1], twice = B.concat(U).filter((r, i, a) => a.findIndex(z => z[0] === r[0]) !== i);
      twice.forEach(r => say(r[0] + ' is used for two different sections. Give one of them a new mark.'));
      const sched = [...B, ...(U.length ? [['', '', ''], ...U] : []), ...(above.length ? [['', '', ''], [[...new Set(above.map(m => m.kind === 'post' ? 'Post' : 'Col'))].sort().join(' / ') + ' over', 'Refer to drawing QPM-DR-' + up.no + ' for specifications', '']] : [])];
      ops.push(['co', X0 + PAPER.schedule[0] * S, Y1 - PAPER.schedule[1] * S, sched.map(r => r.map(mt)), key.map(z => [z.state, mt(z.text)])]);

      // the title from the template that names this floor, and a note when it names another plan or number
      const t = TITLES.find(t => t[0].test(L.structure)); if (!t) say('The template has no title for “' + L.structure + '”. Set the drawing title and number by hand.');
      else { if (!t[2].test(L.name)) say('The template’s title is “' + t[1] + '”, but the plan is the ' + L.name.toLowerCase() + ' floor. Correct the title.'); if (t[3] !== f.no) say('The template’s number for this title is QPM-DR-' + t[3] + ', but the design file says ' + f.no + '. Correct the number.'); }
      if (!runsOf(L)) say('There is no architect’s plan for this floor in the design file.');
      const back = outlines((runsOf(L) || {}).runs, box).map(l => l.map(c));
      if (ext[2] - ext[0] > size[0] || ext[3] - ext[1] > size[1]) say('The architect’s plan is wider than the sheet and was cut around the structure.');
      sheets.push({ no: f.no, level: L.id, title: t ? t[1] : '', back, ops, view: [X0 + W / 2, Y1 - H / 2] });
    });
    // What a design model does not hold and an issued plan needs.
    todo.push({ sheet: '', text: 'Add steel connections, column base plates and any frame details. The steel notes refer to QPM-DR-S-300.' }, { sheet: '', text: 'Tidy the architect’s background (its dimensions, section marks and furniture are still there), and add the spans of existing joists and rafters, dimensions and wall hatching where they are needed.' }, { sheet: '', text: 'Confirm the architect’s plan is the latest revision.' }, { sheet: '', text: 'Fill in the revision table (date and description) when the drawing is issued.' });
    const place = plain(design.title || '').split(',')[0].replace(/[\\/:*?"<>|]/g, ' ').replace(/[^\x20-\x7e]/g, '').trim();
    return { job: plain(design.job), title: plain(design.title || ''), sheets, todo, scale: S, file: (plain(design.job) + '_' + place + ' - Structural Drawings (dashboard)').replace(/[\\/:*?"<>|]/g, '-') };
  }

  // ===== the LISP file =====
  function write(p, info) {
    info = info || {}; const d = info.date || new Date(), st = STATUS.includes(info.status) ? info.status : 'PRELIMINARY', short = s => mt(s || '').replace(/[^\w .\-/]/g, '').slice(0, 6).trim();
    const yy = (/-(\d\d)$/.exec(p.job) || [])[1] || String(d.getFullYear()).slice(2), out = [];
    const op = o => '(' + q(o[0]) + ' ' + o.slice(1).map(v => typeof v === 'number' ? n(v) : Array.isArray(v) ? list(v.map(r => list(r.map(q)))) : q(v)).join(' ') + ')';
    out.push(';; ' + plain(p.job).replace(/[^\x20-\x7e]/g, '') + ' structural plans, made by the Quorum dashboard design view.', ';; Load this file in GstarCAD: type APPLOAD. It draws in a new copy of the Quorum template and changes no other drawing.', ';; The drawing is a draft: an engineer must check it before it is issued.', '(vl-load-com)');
    out.push('(setq *qdv-job* ' + q(p.job) + ' *qdv-title* ' + q(mt(p.title).toUpperCase()) + ' *qdv-file* ' + q(p.file) + ' *qdv-yy* ' + q(yy) + ' *qdv-scale* ' + p.scale + ')', '(setq *qdv-by* ' + q(short(info.by).toUpperCase() || '-') + ' *qdv-rev* ' + q(short(info.rev).toUpperCase() || '-') + ' *qdv-status* ' + q(st) + ' *qdv-month* ' + q(MONTHS[d.getMonth()]) + ' *qdv-year* ' + q(String(d.getFullYear())) + ')', '(setq *qdv-sheets* nil)');
    for (const s of p.sheets) {
      out.push('(setq *qdv-ops* nil *qdv-back* nil)');
      // Short lists only: AutoCAD limits how much one quoted list can hold.
      const part = (name, rows, by) => { for (let i = 0; i < rows.length; i += by) out.push("(setq " + name + " (append (reverse '(" + rows.slice(i, i + by).join('\n') + ')) ' + name + '))'); };
      part('*qdv-back*', s.back.map(l => list(l.flat().map(n))), 60); part('*qdv-ops*', s.ops.map(op), 20);
      out.push('(setq *qdv-sheets* (cons (list ' + [q(s.no), q(s.title), list(['list', ...s.view.map(n)]), '*qdv-back*', '(reverse *qdv-ops*)'].join(' ') + ') *qdv-sheets*))');
    }
    out.push(LISP.trim(), '(if (not *qdv-hold*) (qdv-go))', '(princ)');
    return out.join('\r\n').replace(/\r?\n/g, '\r\n') + '\r\n';
  }

  // The drawing program itself. Everything goes through the drawing's own objects, so nothing depends on
  // snaps, the current layer or which drawing is on screen.
  const LISP = String.raw`
(defun qdv-try (f a) (vl-catch-all-apply f a))
(defun qdv-bad (r) (vl-catch-all-error-p r))
(defun qdv-warn (s) (if (not (member s *qdv-warnings*)) (setq *qdv-warnings* (cons s *qdv-warnings*))))
(defun qdv-p (x y) (vlax-3d-point (list (float x) (float y) 0.0)))
(defun qdv-rad (a) (* pi (/ a 180.0)))
(defun qdv-lay (o l) (vla-put-layer o l) o)
(defun qdv-k () (/ *qdv-scale* 50.0))
(defun qdv-sty (s) (strcat s " 1-" (itoa (fix *qdv-scale*))))
(defun qdv-box (o / a b) (vla-getboundingbox o 'a 'b) (list (vlax-safearray->list a) (vlax-safearray->list b)))
(defun qdv-mid (b) (list (/ (+ (caar b) (car (cadr b))) 2.0) (/ (+ (cadar b) (cadr (cadr b))) 2.0)))
(defun qdv-shift (o dx dy) (vla-move o (qdv-p 0 0) (qdv-p dx dy)) o)
(defun qdv-norm (s / out i c) ; "203 x 203 x 46" and "203x203x46.0" are the same size
  (setq out "" i 1 s (strcase (vl-princ-to-string s)))
  (while (<= i (strlen s)) (setq c (substr s i 1)) (if (/= c " ") (setq out (strcat out c))) (setq i (1+ i)))
  (while (vl-string-search ".0X" out) (setq out (vl-string-subst "X" ".0X" out)))
  (if (= (substr out (max 1 (- (strlen out) 1))) ".0") (substr out 1 (- (strlen out) 2)) out))
(defun qdv-state (o prop want / hit) ; sets a dynamic block property to one of its own values; nil when it has no such value
  (foreach p (vlax-invoke o 'getdynamicblockproperties)
    (if (and (not hit) (= (strcase (vla-get-propertyname p)) (strcase prop)))
      (foreach v (vlax-get p 'allowedvalues)
        (if (and (not hit) (= (qdv-norm v) (qdv-norm want)))
          (progn (if (/= (vl-princ-to-string (vlax-get p 'value)) (vl-princ-to-string v)) (vlax-put p 'value v)) (setq hit T))))))
  hit)
(defun qdv-pline (sp pts closed / o)
  (setq o (vlax-invoke sp 'addlightweightpolyline (mapcar 'float pts)))
  (if closed (vla-put-closed o :vlax-true)) o)
(defun qdv-text (sp s x y rot att w / o)
  (if *qdv-mask* (progn (setq o (vla-copy *qdv-mask*)) (vla-put-textstring o s) (vla-put-width o (float w)))
    (setq o (vla-addmtext sp (qdv-p x y) (float w) s)))
  (vla-put-stylename o (qdv-sty "NOTES")) (vla-put-height o (* 100.0 (qdv-k)))
  (vla-put-attachmentpoint o att) (vla-put-insertionpoint o (qdv-p x y)) (vla-put-rotation o (qdv-rad rot))
  (vla-put-backgroundfill o :vlax-true) (qdv-lay o "QPM_Text"))
(defun qdv-copy (o x y / c b) ; a copy of one of the template's own objects, by its top left corner
  (setq c (vla-copy o) b (qdv-box c)) (qdv-shift c (- x (caar b)) (- y (cadr (cadr b)))) c)
(defun qdv-block (sp name x y rot / o k)
  (setq k (if (= name "Steel-Sections") 1.0 (if (= name "100x100 C24 post") 1.0 (qdv-k))))
  (setq o (vla-insertblock sp (qdv-p x y) name k k k (qdv-rad rot))) o)
(defun qdv-centre (o x y / m) (setq m (qdv-mid (qdv-box o))) (qdv-shift o (- x (car m)) (- y (cadr m))))
(defun qdv-outline (sp x y w h) ; a plain rectangle for a size the template's blocks don't have
  (qdv-lay (qdv-pline sp (list (- x (/ w 2.0)) (- y (/ h 2.0)) (+ x (/ w 2.0)) (- y (/ h 2.0)) (+ x (/ w 2.0)) (+ y (/ h 2.0)) (- x (/ w 2.0)) (+ y (/ h 2.0))) T) "QPM_Bearings"))
(defun qdv-frame (sp x y w h) (qdv-lay (qdv-pline sp (list x y (+ x w) y (+ x w) (- y h) x (- y h)) T) "QPM_Text"))
(defun qdv-find (sp kind pat / hit)
  (vlax-for o sp (if (and (not hit) (= (vla-get-objectname o) kind)
      (wcmatch (strcase (if (= kind "AcDbTable") (vla-gettext o 0 0) (vla-get-textstring o))) pat)) (setq hit o))) hit)

(defun qdv-leader (sp a lx left / o)
  (setq o (vlax-invoke sp 'addmleader (mapcar 'float (list (nth 1 a) (nth 2 a) 0 lx (nth 4 a) 0)) 0))
  (vla-put-stylename o (if (= *qdv-scale* 50) "4. Padstone (1-50)" "7. Padstone (1-100)"))
  (vla-put-textstring o (car a))
  (if left (vlax-invoke o 'setdoglegdirection 0 '(-1.0 0.0 0.0)))
  (qdv-lay o "QPM_Text"))
(defun qdv-joint (o / v) (setq v (reverse (vlax-invoke o 'getleaderlinevertices 0))) (caddr v))

(defun qdv-op (sp a / f o b k h)
  (setq f (car a) a (cdr a) k (qdv-k))
  (cond
    ((= f "ln") (setq o (if (= (length a) 5) (vla-addline sp (qdv-p (nth 1 a) (nth 2 a)) (qdv-p (nth 3 a) (nth 4 a))) (qdv-pline sp (cdr a) nil)))
      (qdv-lay o "QPM_Steel & Timber") (if (/= (car a) 1) (vla-put-linetypescale o (float (car a)))))
    ((= f "pl") (qdv-lay (qdv-pline sp (cddr a) (= (cadr a) 1)) (car a)))
    ((= f "tx") (qdv-text sp (nth 0 a) (nth 1 a) (nth 2 a) (nth 3 a) (nth 4 a) (nth 5 a)))
    ((= f "st") (setq o (qdv-block sp "Steel-Sections" (nth 2 a) (nth 3 a) (nth 4 a)))
      (qdv-lay o "QPM_Steel & Timber")
      (if (and (qdv-state o "Visibility" (car a)) (qdv-state o (car a) (cadr a)))
        (if (/= (nth 5 a) 1) (qdv-centre o (nth 2 a) (nth 3 a)))
        (progn (vla-delete o) (if (= (nth 5 a) 1) (setq a (if (= (nth 4 a) 90) (list (car a) (cadr a) (+ (nth 2 a) (/ (nth 7 a) 2.0)) (nth 3 a) 90 1 (nth 6 a) (nth 7 a)) (list (car a) (cadr a) (nth 2 a) (- (nth 3 a) (/ (nth 7 a) 2.0)) 0 1 (nth 6 a) (nth 7 a)))))
          (if (= (nth 4 a) 90) (qdv-outline sp (nth 2 a) (nth 3 a) (nth 7 a) (nth 6 a)) (qdv-outline sp (nth 2 a) (nth 3 a) (nth 6 a) (nth 7 a)))
          (qdv-warn (strcat "The template has no " (cadr a) " (" (car a) "). It is drawn as a rectangle.")))))
    ((= f "po") (setq o (qdv-block sp "100x100 C24 post" 0 0 (nth 3 a))) (qdv-lay o "QPM_Steel & Timber")
      (if (qdv-state o "Visibility1" (car a)) (qdv-centre o (nth 1 a) (nth 2 a))
        (progn (vla-delete o) (qdv-outline sp (nth 1 a) (nth 2 a) (nth 4 a) (nth 5 a)) (qdv-warn (strcat "The template has no " (car a) " post. It is drawn as a rectangle.")))))
    ((= f "sp") (setq o (qdv-block sp "Joist&Rafter Spans" 0 0 (nth 3 a)))
      (if (not (qdv-state o "Visibility1" (car a))) (qdv-warn (strcat "The template has no span symbol called " (car a) ".")))
      (qdv-centre o (nth 1 a) (nth 2 a)))
    ((= f "dm") (setq o (vla-adddimrotated sp (qdv-p (nth 0 a) (nth 1 a)) (qdv-p (nth 2 a) (nth 3 a)) (qdv-p (nth 4 a) (nth 5 a)) (qdv-rad (nth 6 a))))
      (vla-put-stylename o (qdv-sty "DIMS")) (vla-put-textoverride o (nth 7 a)) (qdv-lay o "QPM_Text"))
    ((= f "ml") (if (= (nth 5 a) 1) (qdv-leader sp a (nth 3 a) nil)
      ; text to the left: the leader is turned round after its text is written, which leaves the text where it
      ; was and moves the joint to its far end, so a first try measures how far that is
      (progn (setq o (qdv-leader sp a (nth 3 a) T) h (- (qdv-joint o) (nth 3 a))) (vla-delete o) (qdv-leader sp a (- (nth 3 a) h) T))))
    ((= f "co") (qdv-column sp a))))

(defun qdv-column (sp a / x y k tb rows r o b n src h) ; schedule, key and notes, one under the other
  (setq x (nth 0 a) y (nth 1 a) rows (nth 2 a) k (qdv-k) src *qdv-table*)
  (setq tb (vla-copy src)) (vla-put-insertionpoint tb (qdv-p x y))
  (setq n (- (+ 2 (length rows)) (vla-get-rows tb)) h 224.752)
  (if (> n 0) (vla-insertrows tb (vla-get-rows tb) h n))
  (if (< n 0) (vla-deleterows tb (+ 2 (length rows)) (- n)))
  (if (/= k 1.0) (progn (vla-scaleentity tb (qdv-p x y) k) (setq h (* h k)))) ; after the rows, so the added ones are scaled too
  (vla-setcolumnwidth tb 0 (* 1050.0 k)) (vla-setcolumnwidth tb 1 (* 3600.0 k)) (vla-setcolumnwidth tb 2 (* 1567.0 k))
  (setq r 2)
  (foreach w rows
    (vla-settext tb r 0 (nth 0 w)) (vla-settext tb r 1 (nth 1 w)) (vla-settext tb r 2 (nth 2 w))
    (foreach n '(0 1 2) (vla-setcellalignment tb r n 4) (vla-setcelltextheight tb r n (* 100.0 k))) ; middle left
    (vla-setrowheight tb r (if (or (> (strlen (nth 2 w)) 21) (> (strlen (nth 1 w)) 52)) (* 360.0 k) h)) (setq r (1+ r)))
  (qdv-try 'vla-recomputetableblock (list tb :vlax-true))
  (setq y (- (cadar (qdv-box tb)) (* 250 k)))
  (if (nth 3 a) (progn
    (qdv-text sp "{\\LKEY:}" (+ x (* 100 k)) (- y (* 100 k)) 0 1 0)
    (setq n 0)
    (foreach w (nth 3 a)
      (qdv-op sp (list "sp" (car w) (+ x (* 447 k)) (- y (* (+ 463 (* 367 n)) k)) 0))
      (qdv-text sp (cadr w) (+ x (* 885 k)) (- y (* (+ 463 (* 367 n)) k)) 0 4 0) (setq n (1+ n)))
    (setq h (* (+ 385 (* 367 n)) k)) (qdv-frame sp x y (* 4749 k) h) (setq y (- y h (* 250 k)))))
  (foreach s *qdv-notes*
    (setq o (vla-copy s)) (vla-put-width o (* 4550.0 k)) (vla-put-stylename o (qdv-sty "NOTES")) (vla-put-height o (* 100.0 k))
    (vla-put-insertionpoint o (qdv-p (+ x (* 100 k)) (- y (* 100 k))))
    (setq h (+ (- y (cadar (qdv-box o))) (* 110 k))) (qdv-frame sp x y (* 4749 k) h) (setq y (- y h (* 250 k)))))

(defun qdv-titleblock (sp s / t1 r)
  (vlax-for o sp
    (cond
      ((= (vla-get-objectname o) "AcDbMText")
        (setq t1 (strcase (vla-get-textstring o)) r (vlax-get o 'insertionpoint))
        (cond ((wcmatch t1 "PM*XX*") (vla-put-textstring o *qdv-job*))
          ((= t1 "SITE ADDRESS") (vla-put-textstring o *qdv-title*))
          ((wcmatch t1 "20##") (vla-put-textstring o *qdv-year*))
          ((and (equal (cadr r) 25.8 1.5) (> (car r) 560)) (vla-put-textstring o *qdv-rev*))
          ((and (equal (car r) 494.4 3) (equal (cadr r) 17.8 1.5)) (vla-put-textstring o *qdv-by*))
          ((and (equal (car r) 494.4 3) (equal (cadr r) 12.0 1.5)) (vla-put-textstring o "-"))))
      ((= (vla-get-objectname o) "AcDbBlockReference")
        (setq t1 (vla-get-effectivename o) r T)
        (cond ((= t1 "Drawing name A2") (if (/= (nth 1 s) "") (setq r (qdv-state o "Visibility1" (nth 1 s)))))
          ((= t1 "DATE") (setq r (qdv-state o "Visibility1" *qdv-month*)))
          ((= t1 "Drawing Status") (setq r (qdv-state o "Visibility1" *qdv-status*)))
          ((wcmatch t1 "Scale*") (setq r (qdv-state o "Visibility1" (strcat "1:" (itoa *qdv-scale*) " @ A2")))))
        (if (not r) (qdv-warn (strcat "Set \"" t1 "\" in the title block of " (car s) " by hand.")))))))

(defun qdv-sheet (d s / ms lay src objs vp blk o b)
  (setq ms (vla-get-modelspace d))
  (princ (strcat "\nDrawing " (car s) " ...")) (setq *qdv-step* (strcat (car s) " background"))
  (if (nth 3 s) (progn
    (setq blk (vla-add (vla-get-blocks d) (qdv-p 0 0) (strcat "Architectural background " (car s))))
    (foreach l (nth 3 s) (qdv-lay (qdv-pline blk l nil) "QPM_Architectural"))
    (qdv-lay (vla-insertblock ms (qdv-p 0 0) (vla-get-name blk) 1.0 1.0 1.0 0.0) "QPM_Architectural")))
  (foreach a (nth 4 s) (setq *qdv-step* (strcat (car s) " " (vl-princ-to-string (list (car a) (cadr a))))) (qdv-op ms a))
  ; the sheet: the template's A2 layout without its views, then one new view
  (setq *qdv-step* (strcat (car s) " layout") src (vla-item (vla-get-layouts d) "A2") lay (vla-add (vla-get-layouts d) (car s)) objs nil)
  (vla-copyfrom lay src)
  (vlax-for o (vla-get-block src) (if (/= (vla-get-objectname o) "AcDbViewport") (setq objs (cons o objs))))
  (vlax-invoke d 'copyobjects (reverse objs) (vla-get-block lay))
  (setq *qdv-step* (strcat (car s) " title block"))
  (qdv-titleblock (vla-get-block lay) s)
  (setq *qdv-step* (strcat (car s) " view"))
  (vla-put-activelayout d lay)
  (vla-setvariable d "PSLTSCALE" (vlax-make-variant 0 vlax-vbInteger)) ; as the template's own layouts, or the beam lines plot solid
  (setq vp (vla-addpviewport (vla-get-paperspace d) (qdv-p 297.0 221.566) 579.0 381.87))
  (qdv-lay vp "QPM_Defpoints") (vla-display vp :vlax-true)
  (vlax-put vp 'target (append (mapcar 'float (nth 2 s)) '(0.0)))
  (vla-put-customscale vp (/ 1.0 *qdv-scale*)) (vla-put-displaylocked vp :vlax-true)
  (vla-put-activelayout d (vla-item (vla-get-layouts d) "Model")))

(defun qdv-draw (file / app d ms r names)
  (setq app (vlax-get-acad-object) d (vla-open (vla-get-documents app) file :vlax-false) *qdv-doc* d ms (vla-get-modelspace d))
  (setq *qdv-table* (qdv-find ms "AcDbTable" "MEMBER SCHEDULE*")
        *qdv-notes* (vl-remove nil (list (qdv-find ms "AcDbMText" "*TIMBER NOTES:*") (qdv-find ms "AcDbMText" "*STEEL NOTES:*"))))
  (setq *qdv-mask* (qdv-find ms "AcDbMText" "ROOFLIGHT"))
  (if (not *qdv-table*) (error "the template has no member schedule in model space"))
  (foreach s (reverse *qdv-sheets*) (qdv-sheet d s))
  ; keep the template's other sheet sizes out of the job drawing
  (vlax-for l (vla-get-layouts d) (setq names (cons (vla-get-name l) names)))
  (foreach l names (if (and (/= l "Model") (not (assoc l *qdv-sheets*))) (qdv-try 'vla-delete (list (vla-item (vla-get-layouts d) l)))))
  (qdv-try 'vla-put-activelayout (list d (vla-item (vla-get-layouts d) (car (last *qdv-sheets*)))))
  (vla-save d) d)

(defun qdv-year (/ r) (setq r (strcat (getenv "USERPROFILE") "\\OneDrive - Quorum Associates\\" *qdv-yy* "000 (20" *qdv-yy* ")")) (if (vl-file-directory-p r) r))
(defun qdv-template (/ y f d)
  (if (setq y (qdv-year)) (progn
    (setq f (car (vl-directory-files y "PMXXX-*BLANK FOLDER*" -1)))
    (if f (setq d (strcat y "\\" f "\\5. Drawings\\5.2 CAD") f (car (vl-directory-files d "PM----*Structural Drawings.dwg" 1))))))
  (if f (strcat d "\\" f) (getfiled "Quorum structural drawing template" "" "dwg" 0)))
(defun qdv-folder (/ y f d)
  (if (setq y (qdv-year)) (setq f (car (vl-directory-files y (strcat *qdv-job* "*") -1))))
  (if f (setq d (strcat y "\\" f "\\5. Drawings\\5.2 CAD")))
  (if (and d (vl-file-directory-p d)) (strcat d "\\") (strcat (getenv "USERPROFILE") "\\Documents\\")))

(defun qdv-go (/ tpl out r)
  (setq *qdv-warnings* nil *qdv-doc* nil r nil)
  (if *qdv-out* (setq out *qdv-out*)
    (progn (setq out (getfiled "Save the new structural drawing as" (strcat (qdv-folder) *qdv-file* ".dwg") "dwg" 1))
      (while (and out (findfile out)) (alert "There is already a drawing with that name. Choose another name; this button never replaces a drawing.")
        (setq out (getfiled "Save the new structural drawing as" out "dwg" 1)))))
  (cond
    ((not out) (setq r "Nothing was drawn."))
    ((findfile out) (setq r (strcat "Not drawn: there is already a file " out)))
    ((not (setq tpl (cond (*qdv-tpl*) ((qdv-template))))) (setq r "Nothing was drawn: no template was chosen."))
    ((not (vl-file-copy tpl out)) (setq r (strcat "The template could not be copied to " out)))
    (T (setq r (qdv-try 'qdv-draw (list out)))
      (if (qdv-bad r)
        (progn (setq r (strcat "Not finished (" *qdv-step* "): " (vl-catch-all-error-message r)))
          (if *qdv-doc* (qdv-try 'vla-close (list *qdv-doc* :vlax-false))) (vl-file-delete out))
        (setq r (strcat "Drawn: " out "\n\nThis is a draft. Go through the list on the dashboard and have it checked before it is issued."
            (apply 'strcat (mapcar '(lambda (w) (strcat "\n- " w)) (reverse *qdv-warnings*))))))))
  (princ (strcat "\n" r "\n"))
  (if (not *qdv-out*) (progn (alert r) (if *qdv-doc* (qdv-try 'vla-activate (list *qdv-doc*)))))
  r)
`;
  return { plan, write, outlines, segments, clip, steelBlock, specOf, STATUS };
});
