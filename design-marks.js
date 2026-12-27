// Markup for the design view: turns pen strokes and notes on a plan into changes to the structure.
//   request()  what is sent to Claude: the marks, and the members and walls near them, in plan millimetres
//   read()     a plain reading without Claude, for clear marks only: a line, a cross, an arrow, a typed size
//   build()    fits the changes to the model: ends moved on to walls and beams, new marks numbered, joists kept with
//              their beams. Whoever read the marks, nothing reaches the model except through here.
//   carry()    takes the same changes through the Eurobeam items and the reactions between them
// No page or network code, so scripts/check.js can test it.
(function (root, make) {
  const node = typeof module === 'object' && module.exports, m = node ? make(require('./design-model'), require('./design-calc')) : make(root.qprDesignModel, root.qprDesignCalc);
  if (node) module.exports = m; else root.qprDesignMarks = m;
})(typeof self !== 'undefined' ? self : this, function (M, C) {
  'use strict';
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], xy = p => [p[0], p[1]];
  const r0 = Math.round, rp = p => [r0(p[0]), r0(p[1])], m2 = mm => (r0(mm / 10) / 100).toFixed(2) + ' m';
  const boxOf = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];

  // ===== strokes =====
  function thin(pts, tol) {
    if (pts.length < 3) return pts.slice();
    const a = pts[0], b = pts[pts.length - 1]; let far = 0, at = 0;
    for (let i = 1; i < pts.length - 1; i++) { const d = offLine(pts[i], a, b).off; if (d > far) { far = d; at = i; } }
    return far <= tol ? [a, b] : [...thin(pts.slice(0, at + 1), tol).slice(0, -1), ...thin(pts.slice(at), tol)];
  }
  function offLine(p, a, b) {
    const l = dist(a, b), t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l * l))) : 0, q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return { off: dist(p, q), t, q };
  }
  const run = pts => pts.reduce((t, p, i) => i ? t + dist(p, pts[i - 1]) : 0, 0);
  // What one stroke looks like by itself: line, arrow, loop, scribble or other.
  function shapeOf(raw) {
    const box = boxOf(raw), size = Math.hypot(box[2] - box[0], box[3] - box[1]), pts = thin(raw, Math.max(12, size * .025)), len = run(pts), a = pts[0], b = pts[pts.length - 1], at = mid([box[0], box[1]], [box[2], box[3]]), s = { len, size, box, at, from: a, to: b };
    if (size < 80) return { ...s, kind: 'dot' };
    if (dist(a, b) > .93 * len) return { ...s, kind: 'line' };
    const t = thin(pts, Math.max(25, size * .05)), first = dist(t[0], t[1]);
    // one long straight part, then a short hook turning back: an arrow drawn in one go
    if (t.length >= 3 && t.length <= 6 && first > .6 * size) { const tail = t.slice(2); if (tail.every(p => dist(p, t[1]) < .45 * first) && dist(b, t[0]) < first * 1.02) return { ...s, kind: 'arrow', to: t[1] }; }
    if (len > 2.6 * size) return { ...s, kind: 'scribble' };
    if (dist(a, b) < .3 * size && len > 2 * size) return { ...s, kind: 'loop' };
    return { ...s, kind: 'other' };
  }
  // Strokes that belong together: two lines crossing are a cross, a short hook at a line's end is an arrow head.
  function shapes(marks) {
    const out = marks.map((m, i) => m.t === 'note' ? { kind: 'note', marks: [i], text: m.text, at: m.at, box: [...m.at, ...m.at], size: 0 } : { ...shapeOf(m.pts), marks: [i] }), gone = new Set();
    for (const a of out) for (const b of out) {
      if (a === b || gone.has(a) || gone.has(b)) continue;
      if (a.kind === 'line' && b.kind === 'line' && a.marks[0] < b.marks[0] && Math.max(a.len, b.len) < 1600 && Math.min(a.len, b.len) > .45 * Math.max(a.len, b.len)) {
        const d = (a.to[0] - a.from[0]) * (b.to[1] - b.from[1]) - (a.to[1] - a.from[1]) * (b.to[0] - b.from[0]); if (Math.abs(d) < .4 * a.len * b.len) continue;
        const t = ((b.from[0] - a.from[0]) * (b.to[1] - b.from[1]) - (b.from[1] - a.from[1]) * (b.to[0] - b.from[0])) / d, q = [a.from[0] + (a.to[0] - a.from[0]) * t, a.from[1] + (a.to[1] - a.from[1]) * t];
        if (t > .15 && t < .85 && offLine(q, b.from, b.to).t > .15 && offLine(q, b.from, b.to).t < .85) { a.kind = 'cross'; a.at = q; a.marks.push(...b.marks); gone.add(b); }
      } else if (['line', 'arrow'].includes(a.kind) && ['line', 'other', 'arrow'].includes(b.kind) && b.size < .4 * a.size) {
        const near = p => Math.min(dist(b.box.slice(0, 2), p), dist(b.box.slice(2), p), dist(b.at, p)), e = near(a.to) < near(a.from) ? a.to : a.from;
        if (near(e) < .2 * a.size && b.marks[0] > a.marks[0]) { if (e === a.from) { a.from = a.to; a.to = e; } a.kind = 'arrow'; a.marks.push(...b.marks); gone.add(b); }
      }
    }
    return out.filter(s => !gone.has(s));
  }

  // ===== the model near the marks =====
  const lineOff = (m, p) => M.project({ path: m.path }, p);                                  // { off, d }
  const inPoly = (p, w) => { let c = false; for (let i = 0, j = w.length - 1; i < w.length; j = i++) if ((w[i][1] > p[1]) !== (w[j][1] > p[1]) && p[0] < (w[j][0] - w[i][0]) * (p[1] - w[i][1]) / (w[j][1] - w[i][1]) + w[i][0]) c = !c; return c; };
  const wallsOf = (D, level) => { const w = (D.walls || {})[level] || {}; return w.proposed || w.existing || []; };
  const inWall = (walls, p) => walls.some(w => inPoly(p, w));
  const nearWall = (walls, p, r) => inWall(walls, p) || [0, 1, 2, 3, 4, 5, 6, 7].some(k => inWall(walls, [p[0] + r * Math.cos(k * Math.PI / 4), p[1] + r * Math.sin(k * Math.PI / 4)]));
  const kindName = m => m.kind === 'joists' ? 'joists' : m.kind;
  // What a member's end stands on: a mark, 'wall' or ''.
  function restsOn(D, members, m, end, what) {
    const s = M.isUpright(m) ? M.carrier(members, m, 1) : M.support(members, m, end); if (s) return (s.member || s.beam)[what || 'mark'];
    return (M.isUpright(m) ? baseLevel(D, m.level, m.path[0]) : nearWall(wallsOf(D, m.level), M.reactionAt(m, end), 150)) ? 'wall' : '';
  }
  // A column's foot can stand on the wall of the storey below, or on the ground at the lowest level.
  function baseLevel(D, level, p) { const i = D.levels.findIndex(l => l.id === level), low = D.levels.filter(l => l.structure)[0]; return !!low && low.id === level || (i > 0 && nearWall(wallsOf(D, D.levels[i - 1].id), p, 150)); }

  const near = (members, p, reach) => members.filter(m => m.kind !== 'existing').map(m => ({ m, off: m.kind === 'joists' ? (p[0] > m.rect[0] && p[0] < m.rect[2] && p[1] > m.rect[1] && p[1] < m.rect[3] ? 0 : 1e9) : lineOff(m, p).off })).filter(x => x.off <= reach).sort((a, b) => a.off - b.off);

  // ===== what Claude is told =====
  const WORDS = { line: 'straight line', arrow: 'arrow', loop: 'closed loop', cross: 'cross', scribble: 'scribble', dot: 'dot', other: 'freehand, may be handwriting' };
  function request(D, members, level, marks) {
    const L = D.levels.find(l => l.id === level), here = members.filter(m => m.level === level), groups = shapes(marks), of = i => groups.find(g => g.marks.includes(i));
    const desc = m => m.kind === 'joists' ? { id: m.id, mark: m.mark, kind: 'joists', section: m.section, rect: m.rect.map(r0), dir: m.dir, spacing: m.spacing } : { id: m.id, mark: m.mark, kind: m.kind, section: m.section || '', path: m.path.map(rp), ...(M.isLine(m) ? { restsOn: [1, 2].map(e => restsOn(D, members, m, e, 'id') || 'nothing drawn') } : {}), ...(m.note ? { note: m.note } : {}) };
    const pts = marks.flatMap(m => m.t === 'note' ? [m.at] : m.pts), b = pts.length ? boxOf(pts) : [0, 0, 0, 0], at = D.levels.indexOf(L), under = D.levels[at - 1];
    return {
      level: { name: L.name, structure: L.structure || '' }, markArea: b.map(r0),
      members: here.map(desc), columnsAndBeamsBelow: under ? members.filter(m => m.level === under.id && ['beam', 'column', 'post'].includes(m.kind)).map(m => ({ mark: m.mark, kind: m.kind, path: m.path.map(rp) })) : [],
      walls: wallsOf(D, level).map(w => w.map(rp)),
      marks: marks.map((m, i) => {
        if (m.t === 'note') return { n: i + 1, type: 'typed note', text: String(m.text).slice(0, 300), at: rp(m.at), near: near(here, m.at, 900).slice(0, 3).map(x => ({ id: x.m.id, off: r0(x.off) })) };
        const g = of(i), t = thin(m.pts, Math.max(15, g.size * .02)), s = t.length > 24 ? t.filter((_, k) => k % Math.ceil(t.length / 24) === 0 || k === t.length - 1) : t;
        return { n: i + 1, type: 'pen', looksLike: WORDS[g.kind] + (g.marks.length > 1 ? ' with mark ' + g.marks.filter(k => k !== i).map(k => k + 1).join(', ') : ''), points: s.map(rp), near: near(here, m.pts[r0(m.pts.length / 2)] || m.pts[0], 500).slice(0, 4).map(x => ({ id: x.m.id, off: r0(x.off) })), startsNear: near(here, m.pts[0], 300).slice(0, 2).map(x => x.m.id), endsNear: near(here, m.pts[m.pts.length - 1], 300).slice(0, 2).map(x => x.m.id) };
      })
    };
  }

  // ===== a plain reading, without Claude =====
  const SIZE = /(\d+\s*x\s*\d+\s*x\s*\d+\s*(?:UB|UC)\b|\d+\s*UC\s*\d+|(?:\d+\s*(?:no\.?|\/)\s*)?\d+\s*x\s*\d+(?:\s*C\d+)?)/i;
  const sizeIn = t => { const m = SIZE.exec(String(t || '').replace(/×/g, 'x')); return m ? m[1].replace(/^(\d+)\s*\/\s*/, '$1no ') : ''; };
  function read(D, members, level, marks) {
    const here = members.filter(m => m.level === level), G = shapes(marks), changes = [], questions = [], used = new Set(), walls = wallsOf(D, level), nos = g => g.marks.map(i => i + 1), use = (...gs) => gs.forEach(g => used.add(g));
    const notes = G.filter(g => g.kind === 'note'), solid = here.filter(m => M.isLine(m) || M.isUpright(m));
    const held = p => near(solid, p, 350).length > 0 || nearWall(walls, p, 300);
    const noteAt = (a, b, reach) => notes.filter(n => !used.has(n)).map(n => ({ n, off: offLine(n.at, a, b).off })).filter(x => x.off < reach).sort((x, y) => x.off - y.off)[0];
    for (const g of G.filter(x => x.kind === 'cross' || x.kind === 'scribble')) {
      const t = near(solid, g.at, Math.max(220, g.size * .3)); if (!t.length) continue; use(g);
      if (t.length > 1 && t[1].off - t[0].off < 60) questions.push({ marks: nos(g), text: 'This mark is on both ' + t[0].m.mark + ' and ' + t[1].m.mark + '. Which one should go?' }); else changes.push({ action: 'remove', member: t[0].m.id, marks: nos(g), reason: 'Crossed out' });
    }
    for (const g of G.filter(x => x.kind === 'arrow')) {
      const t = near(solid, g.from, 260)[0]; if (!t) continue; use(g); let d = [g.to[0] - g.from[0], g.to[1] - g.from[1]];
      if (M.isLine(t.m)) { const a = t.m.path[0], b = t.m.path[t.m.path.length - 1], l = dist(a, b), n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], k = d[0] * n[0] + d[1] * n[1]; if (Math.abs(k) < .5 * Math.hypot(...d)) { questions.push({ marks: nos(g), text: 'This arrow runs along ' + t.m.mark + '. Should an end move, or the whole beam?' }); continue; } d = [n[0] * k, n[1] * k]; }
      changes.push({ action: 'move', member: t.m.id, path: (M.isLine(t.m) ? t.m.path : [t.m.path[0]]).map(p => rp([p[0] + d[0], p[1] + d[1]])), marks: nos(g), reason: 'Arrow from ' + t.m.mark });
    }
    for (const g of G.filter(x => x.kind === 'line' && x.len > 500)) {
      const along = solid.find(m => M.isLine(m) && lineOff(m, g.from).off < 120 && lineOff(m, g.to).off < 120); if (along) continue; use(g);
      if (!held(g.from) || !held(g.to)) { questions.push({ marks: nos(g), text: 'This line doesn’t reach a wall, beam or column at ' + (held(g.from) || held(g.to) ? 'one end' : 'either end') + '. Draw it to its supports if it is a new beam.' }); continue; }
      const n = noteAt(g.from, g.to, 700), s = n && sizeIn(n.n.text); if (s) use(n.n);
      changes.push({ action: 'add_beam', path: [rp(g.from), rp(g.to)], section: s || '', marks: [...nos(g), ...(s ? nos(n.n) : [])], reason: 'New line drawn between supports' });
    }
    for (const n of notes) {
      if (used.has(n)) continue; const s = sizeIn(n.text), ring = G.find(g => g.kind === 'loop' && dist(g.at, n.at) < g.size / 2 + 700), what = /\b(post|col(?:umn)?)\b/i.exec(n.text), t = near(solid, ring ? ring.at : n.at, 700)[0];
      if (s && what && /\b(new|add)\b/i.test(n.text)) { const p = ring ? ring.at : n.at; changes.push({ action: 'add_upright', kind: /post/i.test(what[1]) ? 'post' : 'column', path: [rp(p)], section: s, marks: [...nos(n), ...(ring ? nos(ring) : [])], reason: 'Note: ' + n.text }); use(n); if (ring) use(ring); }
      else if (s && t) { changes.push({ action: 'section', member: t.m.id, section: s, marks: [...nos(n), ...(ring ? nos(ring) : [])], reason: 'Note: ' + n.text }); use(n); if (ring) use(ring); }
    }
    return { summary: '', changes, questions, unread: G.filter(g => !used.has(g)).map(g => ({ marks: nos(g), text: g.kind === 'note' ? 'The note “' + g.text + '” needs Claude to read it.' : 'Not a line between supports, a cross or an arrow from a member.' })) };
  }

  // ===== fitting the changes to the model =====
  const top = m => m.path[0][2], flat = m => M.isLine(m) && m.path.length === 2;
  const usual = list => { const n = {}; list.forEach(x => { n[x] = (n[x] || 0) + 1; }); return Object.entries(n).sort((a, b) => b[1] - a[1]).map(x => x[0])[0]; };
  // The top of this level's beams.
  function beamTop(D, members, level) {
    const z = usual(members.filter(m => m.level === level && flat(m)).map(m => r0(top(m)))) || usual(members.filter(m => m.level === level && m.kind === 'joists').map(m => r0(m.z))); if (z) return Number(z);
    const i = D.levels.findIndex(l => l.id === level), up = D.levels[i + 1]; return up && up.z !== undefined ? up.z - 25 : (D.levels[i].top || 2700) + 200;
  }
  function sectionFor(text) {
    let s = M.sectionOf(text); if (!s && /\d+\s*x\s*\d+\s*$/i.test(text)) s = M.sectionOf(text + ' C24');
    if (!s) throw new Error(text ? '“' + text + '” is not a size this page can draw. It knows UB, UC and timber sizes' : 'no size was given'); if (s.steel && !C.ROLLED[s.name]) throw new Error(s.name + ' is not in the steel tables here'); if (!s.steel && !(s.h >= 75 && s.h <= 400 && s.b >= 25 && s.n <= 6)) throw new Error('“' + text + '” is not a likely timber size'); return s.name;
  }
  function nextMark(D, all, level, kind) {
    const here = all.filter(m => m.level === level).map(m => /^(L\w+)-/.exec(m.mark)).filter(Boolean).map(m => m[1]), i = D.levels.filter(l => l.structure).findIndex(l => l.id === level), pre = usual(here) || 'L' + (i + 1 || D.levels.findIndex(l => l.id === level)), k = kind === 'beam' ? '' : kind === 'column' ? 'C' : 'P';
    const n = Math.max(0, ...all.map(m => new RegExp('^' + pre + '-' + k + '(\\d+)').exec(m.mark)).filter(Boolean).map(m => Number(m[1]))) + 1; return pre + '-' + k + (k ? n : String(n).padStart(2, '0'));
  }
  // Where the line of a beam goes through walls, as [start, end] distances from p along unit d.
  function wallRuns(walls, p, d, from, to) { const out = []; let on = null; for (let t = from; t <= to; t += 10) { const i = inWall(walls, [p[0] + d[0] * t, p[1] + d[1] * t]); if (i && on === null) on = t; if (!i && on !== null) { out.push([on, t]); on = null; } } if (on !== null) out.push([on, to]); return out; }
  const REACH = 450;
  // Puts a beam's ends on what they are meant to reach. Ends listed in fixed stay.
  function snap(D, members, m, fixed) {
    const others = members.filter(x => x !== m && x.level === m.level && (flat(x) || M.isUpright(x))), walls = wallsOf(D, m.level); let a = xy(m.path[0]), b = xy(m.path[1]);
    const dx = b[0] - a[0], dy = b[1] - a[1], ax = Math.abs(dy) < .14 * Math.abs(dx) ? 1 : Math.abs(dx) < .14 * Math.abs(dy) ? 0 : -1;   // within 8 degrees of square: made square
    if (ax >= 0) {
      let c = (a[ax] + b[ax]) / 2; if (fixed.length) c = (fixed[0] === 1 ? a : b)[ax];
      const cols = others.filter(M.isUpright).filter(u => Math.abs(u.path[0][ax] - c) < 260 && [a, b].some(e => Math.abs(u.path[0][1 - ax] - e[1 - ax]) < REACH)); if (!fixed.length && cols.length) c = cols[0].path[0][ax]; a[ax] = b[ax] = c;
    }
    const len = dist(a, b); if (len < 300) throw new Error('the beam would be only ' + m2(len) + ' long');
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], got = [];
    const end = (e, sign) => {                                                                // e: distance from a of the drawn end; sign: outwards
      const c = [];
      others.forEach(o => {
        if (M.isUpright(o)) { const q = o.path[0], t = (q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1], off = Math.abs((q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0]); if (off < 130 && Math.abs(t - e) < REACH) c.push({ t, cost: Math.abs(t - e) - 200 }); return; }
        const p = o.path[0], q = o.path[1], l = dist(p, q), u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], x = d[0] * u[1] - d[1] * u[0]; if (Math.abs(x) < .5) return;
        const t = ((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]) / x, s = ((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) / x; if (s > -150 && s < l + 150 && Math.abs(t - e) < REACH) c.push({ t, cost: Math.abs(t - e) });
      });
      // 100 mm on to a wall from the face the beam comes from
      wallRuns(walls, a, d, e - REACH, e + REACH).forEach(([s, f]) => { const face = sign > 0 ? s : f, t = face + sign * Math.min(100, (f - s) / 2); if (f - s >= 60 && Math.abs(t - e) < REACH) c.push({ t, cost: Math.abs(t - e) + 40 }); });
      c.sort((p, q) => p.cost - q.cost); return c.length ? c[0].t : e;
    };
    const ta = fixed.includes(1) ? 0 : end(0, -1), tb = fixed.includes(2) ? len : end(len, 1), z = m.path.map(p => p[2]), at = t => [a[0] + d[0] * t, a[1] + d[1] * t]; got.push(at(ta), at(tb));
    if (tb - ta < 300) throw new Error('the beam would be only ' + m2(tb - ta) + ' long');
    m.path = got.map((p, i) => [r0(p[0]), r0(p[1]), z[i]]);
  }
  // A column or post: under the beam it carries, and on the beam or floor below.
  function stand(D, members, m) {
    const s = M.sectionOf(m.section), at = xy(m.path[0]), L = D.levels.find(l => l.id === m.level), above = members.filter(x => x.level === m.level && flat(x)).map(x => ({ x, q: M.project(x, at) })).filter(q => q.q.off < 260).sort((a, b) => a.q.off - b.q.off)[0], onto = (x, d) => { const l = M.planLength(x), t = Math.max(0, Math.min(1, d / l)); return mix(x.path[0], x.path[1], t); };
    let p = at, head = beamTop(D, members, m.level) - 200; if (above) { const e = [above.x.path[0], above.x.path[1]].find(q => dist(q, at) < 260); p = e ? xy(e) : xy(onto(above.x, above.q.d)); head = above.x.path[0][2] - (M.sectionOf(above.x.section) || { h: 200 }).h; }
    const floor = L.z || 0, below = members.filter(x => flat(x) && x !== m && Math.abs(top(x) - floor) < 400 && (!above || x !== above.x)).map(x => ({ x, q: M.project(x, p) })).filter(q => q.q.off < 200).sort((a, b) => a.q.off - b.q.off)[0];
    if (below && !above) p = xy(onto(below.x, below.q.d)); m.path = [[r0(p[0]), r0(p[1]), below ? top(below.x) : floor], [r0(p[0]), r0(p[1]), head]]; m.turn = undefined; return { above: above && above.x, below: below && below.x, s };
  }
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const name = m => m.kind === 'joists' ? 'the joists (' + m.id.replace(/^(floor|flat roof) joists, /i, '') + ')' : m.mark;
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  // Applies changes to a copy of the members. on: which of them are switched on. Returns
  // { members, rows: [{ ok, title, warn, ids }], also: [text], loose: [text] }; the caller's members are not touched.
  function build(D, before, level, changes, on) {
    let ms = before.map(m => ({ ...m, ...(m.path ? { path: m.path.map(p => p.slice()) } : {}), ...(m.rect ? { rect: m.rect.slice() } : {}) }));
    const all0 = [...before, ...((D.drawn || []))], find = id => ms.find(m => m.id === id), old = id => before.find(m => m.id === id), touched = new Set(), also = [], zTop = beamTop(D, before, level);
    const rows = changes.map(c => ({ c, ok: false, title: '', warn: [], ids: [], off: on && !on[changes.indexOf(c)] }));
    const target = (r, kinds) => { const m = find(r.c.member); if (!m) throw new Error(old(r.c.member) ? old(r.c.member).mark + ' has already been removed' : 'I can’t tell which member this is'); if (m.level !== level) throw new Error(m.mark + ' is on another level'); if (!kinds.includes(m.kind)) throw new Error('that doesn’t apply to ' + name(m)); return m; };
    const step = (acts, fn) => rows.forEach(r => { if (!acts.includes(r.c.action)) return; const save = ms.slice(); try { fn(r); r.ok = true; } catch (e) { ms = save; r.title = r.title || label(r.c, before); r.error = cap(e.message) + '.'; } });
    const act = (acts, fn) => step(acts, r => { if (r.off) { r.title = label(r.c, before); return; } fn(r); });
    const placed = [];

    act(['remove'], r => { const m = target(r, ['beam', 'column', 'post', 'joists']); r.title = 'Remove ' + name(m) + (m.section && m.kind !== 'joists' ? ', ' + m.section : ''); r.ids = [m.id]; ms = ms.filter(x => x !== m); touched.add(m.id); });
    act(['section'], r => {
      const m = target(r, ['beam', 'column', 'post', 'joists']), s = sectionFor(r.c.section), same = ms.filter(x => x.mark === m.mark && x.kind === m.kind && x.section === m.section && x.kind !== 'joists' && x.level === level), list = m.kind === 'joists' ? [m] : same;
      if ((M.sectionOf(m.section) || {}).name === s) throw new Error(m.mark + ' is already ' + s); if (m.kind === 'joists' && M.sectionOf(s).steel) throw new Error('joists can’t be a steel section here');
      r.title = cap(name(m)) + ': ' + m.section + ' to ' + s; r.ids = list.map(x => x.id); if (list.length > 1) r.warn.push(m.mark + ' is drawn ' + (list.length === 2 ? 'twice; both change.' : list.length + ' times; all change.')); list.forEach(x => { x.section = s; touched.add(x.id); });
    });
    act(['joists'], r => {
      const m = target(r, ['joists']), was = m.section + ' at ' + m.spacing + ', ' + (m.dir === 'x' ? 'left to right' : 'up and down the plan'); if (r.c.section) m.section = sectionFor(r.c.section); if (r.c.spacing) { if (!(r.c.spacing >= 200 && r.c.spacing <= 800)) throw new Error('a joist spacing of ' + r.c.spacing + ' mm is outside 200 to 800'); m.spacing = r.c.spacing; } if (r.c.dir) m.dir = r.c.dir;
      const is = m.section + ' at ' + m.spacing + ', ' + (m.dir === 'x' ? 'left to right' : 'up and down the plan'); if (is === was) throw new Error('nothing about ' + name(m) + ' would change'); r.title = cap(name(m)) + ': now ' + is; r.ids = [m.id]; touched.add(m.id);
    });
    act(['move'], r => {
      const m = target(r, ['beam', 'column', 'post']), p = (r.c.path || []).map(xy); r.ids = [m.id];
      if (M.isUpright(m)) { if (!p.length) throw new Error('no new position was given'); m.path = m.path.map(q => [p[0][0], p[0][1], q[2]]); }
      else {
        const o = m.path, ends = p.length >= 2 ? [p[0], p[p.length - 1]] : null; if (!ends) throw new Error('no new position was given'); let d = [0, 1].map(i => { const w = i ? o[o.length - 1] : o[0]; return [ends[i][0] - w[0], ends[i][1] - w[1]]; });
        // given the other way round
        if (dist(ends[0], xy(o[o.length - 1])) + dist(ends[1], xy(o[0])) < dist(ends[0], xy(o[0])) + dist(ends[1], xy(o[o.length - 1])) - 1) d = [1, 0].map((i, k) => { const w = k ? o[o.length - 1] : o[0]; return [ends[i][0] - w[0], ends[i][1] - w[1]]; });
        const whole = o.length > 2 || m.designSpan || (m.overhang && m.overhangEnd), avg = mix(d[0], d[1], .5); if (whole && dist(d[0], d[1]) > 300) throw new Error(m.mark + (o.length > 2 ? ' is cranked' : ' runs past its supports') + ', so only the whole beam can be moved here'); if (whole) d = [avg, avg];
        m.path = o.map((q, i) => { const v = i ? d[1] : d[0]; return [r0(q[0] + v[0]), r0(q[1] + v[1]), q[2]]; });
      }
      placed.push({ r, m }); touched.add(m.id);
    });
    const fresh = (r, kind) => {
      const mark = nextMark(D, [...all0, ...ms], level, kind), like = before.filter(m => m.level === level && m.kind === kind && (M.sectionOf(m.section) || {}).known !== false && M.sectionOf(m.section)); let s;
      if (r.c.section) s = sectionFor(r.c.section); else { const steel = like.filter(m => M.sectionOf(m.section).steel), t = usual((steel.length ? steel : like).map(m => M.sectionOf(m.section).name)); s = sectionFor(t || (kind === 'post' ? '100x100 C24' : kind === 'column' ? '152x152x23 UC' : '203x133x25 UB')); r.warn.push('No size was written. It starts as ' + s + (t ? ', the usual size here' : '') + ': choose the size from the checks.'); }
      const m = { id: mark, mark, level, kind, section: s, calc: null, note: 'Added by markup' }; r.ids = [m.id]; return m;
    };
    act(['add_upright'], r => { const p = (r.c.path || [])[0]; if (!p) throw new Error('no position was given'); const m = fresh(r, r.c.kind === 'post' ? 'post' : 'column'); m.path = [[...xy(p), 0], [...xy(p), 0]]; ms.push(m); placed.push({ r, m, isNew: true }); touched.add(m.id); });
    act(['add_beam'], r => { const p = r.c.path || []; if (p.length < 2) throw new Error('no line was given'); const m = fresh(r, 'beam'); m.path = [[...rp(p[0]), zTop], [...rp(p[p.length - 1]), zTop]]; if (dist(m.path[0], m.path[1]) < 300) throw new Error('the line is only ' + m2(dist(m.path[0], m.path[1])) + ' long'); ms.push(m); placed.push({ r, m, isNew: true }); touched.add(m.id); });

    // beams that ran up to a moved beam follow it
    const lead = placed.filter(x => !x.isNew && x.r.ok !== false && flat(x.m)).map(x => x.m.id), follow = [];
    for (const m of ms) if (flat(m) && !touched.has(m.id)) { const o = old(m.id); for (const e of [1, 2]) { const s = M.support(before, o, e); if (s && lead.includes(s.member.id) && !(e === 1 ? o.overhang : o.overhangEnd)) follow.push({ m, e, to: s.member.id }); } }
    // twice, so ends that meet other changed beams settle
    for (let pass = 0; pass < 2; pass++) for (const x of placed) { if (x.r.error) continue; try { if (M.isUpright(x.m)) x.found = stand(D, ms, x.m); else if (flat(x.m)) { const o = x.m, shift = !x.isNew && (o.overhang || o.overhangEnd); snap(D, ms, o, shift ? [o.overhang ? 1 : 0, o.overhangEnd ? 2 : 0].filter(Boolean) : []); } } catch (e) { x.r.ok = false; x.r.error = cap(e.message) + '.'; x.r.title = label(x.r.c, before); ms = x.isNew ? ms.filter(q => q !== x.m) : ms.map(q => q === x.m ? { ...old(q.id) } : q); } }
    for (const f of follow) {
      const b = find(f.to), i = f.e - 1, p = f.m.path, a = p[0], l = dist(p[0], p[1]), d = [(p[1][0] - a[0]) / l, (p[1][1] - a[1]) / l], u = [b.path[1][0] - b.path[0][0], b.path[1][1] - b.path[0][1]], x = d[0] * u[1] - d[1] * u[0]; if (Math.abs(x) < .3 * Math.hypot(...u)) continue;
      const t = ((b.path[0][0] - a[0]) * u[1] - (b.path[0][1] - a[1]) * u[0]) / x, was = M.drawnSpan(old(f.m.id)), q = [r0(a[0] + d[0] * t), r0(a[1] + d[1] * t), p[i][2]]; if (dist(q, p[i]) < 10 || (i ? t : l - t) < 300) continue;
      p[i] = q; touched.add(f.m.id); also.push(f.m.mark + ' follows ' + b.mark + ': ' + was.toFixed(2) + ' to ' + M.drawnSpan(f.m).toFixed(2) + ' m');
    }
    // joist areas: an edge on a moved beam goes with it, and a new beam under the joists divides them
    for (const x of placed) {
      if (x.r.error || !flat(x.m)) continue; const p = x.m.path, alongX = Math.abs(p[1][0] - p[0][0]) >= Math.abs(p[1][1] - p[0][1]), i = alongX ? 0 : 1, j = 1 - i; if (Math.abs(p[1][j] - p[0][j]) > 60) continue;
      const lo = Math.min(p[0][i], p[1][i]), hi = Math.max(p[0][i], p[1][i]), o = x.isNew ? null : old(x.m.id).path;
      for (const J of ms.filter(q => q.kind === 'joists' && q.level === level && Math.abs(q.z - top(x.m)) < 120)) {
        const cover = (Math.min(hi, J.rect[i + 2]) - Math.max(lo, J.rect[i])) / (J.rect[i + 2] - J.rect[i]);
        if (o) for (const k of [j, j + 2]) { const ocover = (Math.min(Math.max(o[0][i], o[1][i]), J.rect[i + 2]) - Math.max(Math.min(o[0][i], o[1][i]), J.rect[i])) / (J.rect[i + 2] - J.rect[i]); if (Math.abs(J.rect[k] - o[0][j]) <= 160 && ocover > .55 && Math.abs(p[0][j] - o[0][j]) > 10 && (k === j ? J.rect[j + 2] - p[0][j] > 300 : p[0][j] - J.rect[j] > 300)) { J.rect[k] = p[0][j]; touched.add(J.id); also.push(cap(name(J)) + ' now run to ' + x.m.mark); } }
        else if (x.isNew && J.dir === (alongX ? 'y' : 'x') && cover > .85 && p[0][j] - J.rect[j] > 300 && J.rect[j + 2] - p[0][j] > 300) {
          let n = 2; while (find(J.id + ' (' + n + ')')) n++; const half = { ...J, id: J.id + ' (' + n + ')', rect: J.rect.slice() }; half.rect[j] = p[0][j]; J.rect[j + 2] = p[0][j]; ms.splice(ms.indexOf(J) + 1, 0, half); touched.add(J.id); touched.add(half.id); also.push(cap(name(J)) + ' now stop at ' + x.m.mark + ' from both sides');
        } else if (x.isNew && J.dir === (alongX ? 'y' : 'x') && cover > .2 && p[0][j] - J.rect[j] > 300 && J.rect[j + 2] - p[0][j] > 300) x.r.warn.push('It is under only part of ' + name(J) + ', so no floor load is put on it. Add the load.');
      }
    }
    for (const x of placed) if (!x.r.error) {
      const m = x.m, o = old(m.id), span = M.isLine(m) ? M.drawnSpan(m).toFixed(2) + ' m' : '';
      x.r.title = x.isNew ? 'Add ' + kindName(m) + ' ' + m.mark + ', ' + m.section + (span ? ', ' + span : '') : 'Move ' + m.mark + (M.isUpright(m) ? ' ' + r0(dist(m.path[0], o.path[0])) + ' mm' : (() => { const a = dist(m.path[0], o.path[0]), b = dist(m.path[m.path.length - 1], o.path[o.path.length - 1]), was = M.drawnSpan(o).toFixed(2), is = M.drawnSpan(m).toFixed(2); return (Math.abs(a - b) < 60 ? ' ' + r0((a + b) / 2) + ' mm' : '') + (was !== is ? ', ' + was + ' to ' + is + ' m' : ''); })());
      if (!x.isNew && m.path.every((p, i) => dist(p, o.path[i]) < 10)) { x.r.ok = false; x.r.error = 'It would end up where it is now.'; }
      if (M.isLine(m)) { const free = [1, 2].filter(e => !restsOn(D, ms, m, e)); if (free.length) x.r.warn.push((free.length === 2 ? 'Neither end is' : 'One end is not') + ' on a wall, beam or column on the drawing.'); }
      else { if (x.found && !x.found.above) x.r.warn.push('No beam is drawn over it.'); if (!restsOn(D, ms, m, 1)) x.r.warn.push('Nothing is drawn under it: it needs a beam, wall or foundation below.'); }
      if (o && (M.sectionOf(m.section) || {}).name && !x.isNew && m.overhang > 400) x.r.warn.push('It keeps its ' + m2(m.overhang) + ' cantilever.');
    }
    // beams through each other, and columns under a beam that carries on over them
    for (const x of placed) {
      if (x.r.error) continue; const m = x.m, beams = ms.filter(q => q !== m && q.level === level && flat(q));
      if (flat(m)) { const hits = beams.filter(q => { const a = m.path, b = q.path, l1 = M.planLength(m), l2 = M.planLength(q), u = [(a[1][0] - a[0][0]) / l1, (a[1][1] - a[0][1]) / l1], v = [(b[1][0] - b[0][0]) / l2, (b[1][1] - b[0][1]) / l2], d = u[0] * v[1] - u[1] * v[0]; if (Math.abs(d) < .3 || Math.abs(top(q) - top(m)) > 120) return false; const w = [b[0][0] - a[0][0], b[0][1] - a[0][1]], p = (w[0] * v[1] - w[1] * v[0]) / d, s = (w[0] * u[1] - w[1] * u[0]) / d; return p > 160 && p < l1 - 160 && s > 160 && s < l2 - 160; });
        if (hits.length) x.r.warn.push('It crosses ' + [...new Set(hits.map(q => q.mark))].join(' and ') + ' at the same height: one of them has to stop there or go under.'); }
      else { const over = beams.filter(q => { const s = M.project(q, m.path[0]); return s.off < 130 && s.d > 200 && s.d < M.planLength(q) - 200 && ![1, 2].some(e => dist(M.reactionAt(q, e), m.path[0]) < 200); });
        if (over.length) x.r.warn.push(over.map(q => q.mark).join(' and ') + (over.length > 1 ? ' carry on' : ' carries on') + ' over it and is still calculated as one span, so the load on this ' + m.kind + ' is too low. To rest the beam on it, draw the beam as two.'); }
    }
    // what lost its support
    const loose = [], ends = m => M.isUpright(m) ? [1] : [1, 2];
    for (const m of ms) if (M.isLine(m) || M.isUpright(m)) { const o = old(m.id); if (!o || placed.some(x => x.m === m)) continue; for (const e of ends(m)) if (restsOn(D, before, o, e) && !restsOn(D, ms, m, e)) loose.push(m.mark + (M.isUpright(m) ? '' : ' (end R' + e + ')') + ' was on ' + restsOn(D, before, o, e) + ' and now has nothing drawn under it'); }
    const under = (list, J, k) => { const j = J.dir === 'x' ? 0 : 1, i = 1 - j, w = (J.rect[i] + J.rect[i + 2]) / 2, p = j ? [w, J.rect[k]] : [J.rect[k], w]; return list.some(b => M.isLine(b) && M.project(b, p).off < 200) || nearWall(wallsOf(D, J.level), p, 300); };
    for (const J of ms.filter(q => q.kind === 'joists')) { const o = old(J.id); if (o) for (const k of J.dir === 'x' ? [0, 2] : [1, 3]) if (under(before, o, k) && !under(ms, J, k)) loose.push(cap(name(J)) + ' now have nothing drawn under one end'); }
    return { members: ms, rows, also: [...new Set(also)], loose: [...new Set(loose)], touched: [...touched] };
  }
  function label(c, members) {
    const m = members.find(x => x.id === c.member), n = m ? name(m) : 'a member'; return { remove: 'Remove ' + n, section: cap(n) + ' to ' + (c.section || 'another size'), joists: 'Change ' + n, move: 'Move ' + n, add_beam: 'Add a beam' + (c.section ? ', ' + c.section : ''), add_upright: 'Add a ' + (c.kind === 'post' ? 'post' : 'column') + (c.section ? ', ' + c.section : '') }[c.action] || 'Change';
  }

  // ===== taking the changes through the calculations =====
  const sig = l => [l.type, l.cls, l.desc, String(l.w1).replace(/\s/g, ''), l.type === 'U' ? '' : l.from || '', l.type === 'R' ? l.to || '' : ''].join('|');
  const width = (D, ms, m) => { const ls = C.areaLoads({ ...D, members: ms }, { ...m, overhang: m.overhang || 0 }).filter(l => l.cls === 'G'), s = M.drawnSpan(m); return ls.reduce((t, l) => t + C.evaluate(l.w1.split('*').slice(1).join('*')) * (l.type === 'U' ? 1 : ((l.to === 'L' ? s : Number(l.to)) - Number(l.from)) / s), 0); };
  // doc is changed in place; links (member id -> item) too. Returns the loads an engineer should look at.
  function carry(D, before, after, doc, links) {
    const say = [], old = id => before.find(m => m.id === id), now = id => after.find(m => m.id === id), users = (list, item) => list.filter(m => String(links[m.id] || '') === String(item)), geo = m => JSON.stringify([m.path, m.overhang, m.overhangEnd]), has = id => links[id] && C.itemsOf(doc).some(i => i.id === String(links[id]));
    const linked = after.filter(m => (M.isLine(m) || M.isUpright(m)) && old(m.id) && has(m.id)), first = { ...links };
    // where every reaction went before and goes now
    const goes = (list, m, e) => { const s = M.isUpright(m) ? M.carrier(list, m, 1) : M.support(list, m, e); return s ? { id: (s.member || s.beam).id, at: s.at } : null; };
    // sizes and lengths; a moved member that shares its item with others gets its own copy
    for (const m of linked) {
      const o = old(m.id), len = x => M.isUpright(x) ? Math.abs(x.path[1][2] - x.path[0][2]) / 1000 : M.drawnSpan(x);
      if (geo(m) !== geo(o) && Math.abs(len(m) - len(o)) > .005) {
        const mates = users(after, links[m.id]).filter(x => x.id !== m.id && geo(x) === geo(old(x.id) || x)); if (mates.length) { links[m.id] = C.copyItem(doc, links[m.id]); say.push(m.mark + ' shared its calculation with ' + (mates[0].mark === m.mark ? 'another ' + m.mark : mates[0].mark) + '; it now has its own'); }
        const it = C.itemsOf(doc).find(i => i.id === String(links[m.id])), v = Math.round((it.span + len(m) - len(o)) * 1000) / 1000; if (Math.abs(it.span - len(o)) < .3) C.setSpan(doc, links[m.id], Math.round(len(m) * 100) / 100); else { C.setSpan(doc, links[m.id], Math.max(.1, v)); say.push(m.mark + ' was calculated at ' + it.span + ' m and drawn at ' + len(o).toFixed(2) + ' m; the calculation is changed by the same amount, to ' + v.toFixed(2) + ' m'); }
      }
      if (m.section !== o.section) { const it = C.itemsOf(doc).find(i => i.id === String(links[m.id])), a = M.sectionOf(it.section), b = M.sectionOf(m.section); if (!a || a.name !== b.name) C.swapSection(doc, links[m.id], m.section, m.mark); }
    }
    // floor loads that this page wrote are written again; others are left and listed
    for (const m of linked.filter(M.isLine)) {
      const o = old(m.id), a = C.areaLoads({ ...D, members: before }, { ...o, overhang: o.overhang || 0 }), b = C.areaLoads({ ...D, members: after }, { ...m, overhang: m.overhang || 0 }); if (JSON.stringify(a) === JSON.stringify(b)) continue;
      const loads = C.itemsOf(doc).find(i => i.id === String(links[m.id])).loads, hits = a.map(x => loads.find(l => sig(l) === sig(x)));
      if (hits.every(Boolean) && (a.length || !loads.some(l => /floor|roof/i.test(l.desc)))) { hits.map(l => l.n).sort((x, y) => y - x).forEach(n => C.removeLoad(doc, links[m.id], n)); b.forEach(l => C.addLoad(doc, links[m.id], l)); }
      else { const w0 = width(D, before, o), w1 = width(D, after, m); if (Math.abs(w0 - w1) > .04) say.push(m.mark + ': floor width about ' + w0.toFixed(2) + ' to ' + w1.toFixed(2) + ' m, but its floor loads are as they were'); }
    }
    // removed members: their items go when nothing else uses them
    for (const o of before) if (!now(o.id) && links[o.id]) { const item = links[o.id]; delete links[o.id]; if (!users(after, item).length && C.itemsOf(doc).some(i => i.id === String(item))) C.removeItem(doc, item); }
    // reactions that now land somewhere else
    const loadsOf = id => C.itemsOf(doc).find(i => i.id === String(id)).loads, r2 = x => String(Math.round(x * 100) / 100);
    for (const m of linked) for (const e of M.isUpright(m) ? [1] : [1, 2]) {
      const a = goes(before, old(m.id), e), b = goes(after, m, e); if (a && b && a.id === b.id && Math.abs(a.at - b.at) < .01 && first[m.id] === links[m.id]) continue;
      const ref = '#' + links[m.id] + 'R' + e, was = '#' + first[m.id] + 'R' + e, from = a && now(a.id) && has(a.id) ? links[a.id] : null, to = b && has(b.id) ? links[b.id] : null; if (!a && !b) continue;
      const hit = from && loadsOf(from).filter(l => l.w1.trim() === was).sort((x, y) => Math.abs(Number(x.from) - a.at) - Math.abs(Number(y.from) - a.at))[0], up = b && M.isUpright(now(b.id));
      if (hit && from === to) C.setLoad(doc, from, hit.n, { w1: ref, ...(up ? {} : { from: r2(b.at) }) });
      else { if (hit) C.removeLoad(doc, from, hit.n); if (to && now(b.id) && old(b.id) && !loadsOf(to).some(l => l.w1.trim() === ref)) C.addLoad(doc, to, { desc: m.mark + ': R' + e, w1: ref, from: r2(b.at) }); }
    }
    // new members, with their loads, and what they put on the ones already there
    const D2 = { ...D, members: after.map(m => ({ ...m, calc: links[m.id] || null })) }, made = C.addMissing({ ...D2, members: D2.members.map(m => old(m.id) && !links[m.id] ? { ...m, section: '' } : m) }, doc); made.forEach(x => { links[x.member] = x.item; });
    for (const x of made) { const m = now(x.member); for (const e of M.isUpright(m) ? [1] : [1, 2]) { const b = goes(after, m, e); if (b && old(b.id) && has(b.id) && !loadsOf(links[b.id]).some(l => l.w1.trim() === '#' + x.item + 'R' + e)) C.addLoad(doc, links[b.id], { desc: m.mark + ': R' + e, w1: '#' + x.item + 'R' + e, from: r2(b.at) }); } }
    return say;
  }

  return { shapes, shapeOf, thin, request, read, build, carry, restsOn, sectionFor, boxOf };
});
