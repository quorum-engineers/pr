// The design view of one job: the architect's existing and proposed plans, Quorum's structure over them,
// the same members in 3D, and the calculation behind each. Data: 1. Admin/1.3 Dashboard/design.json.
(async function () {
  'use strict';
  const M = window.qprDesignModel, C = window.qprDesignCalc, K = window.qprDesignMarks, X = window.qprDesignCad, NS = 'http://www.w3.org/2000/svg';
  const $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)];
  const el = (tag, attrs, kids) => { const e = document.createElement(tag); for (const k in attrs || {}) { const v = attrs[k]; if (v === undefined || v === null || v === false) continue; if (k === 'text') e.textContent = v; else if (k === 'cls') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); } (kids || []).forEach(c => c && e.append(c)); return e; };
  const sv = (tag, attrs, kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]); (kids || []).forEach(c => c && e.append(c)); return e; };
  const say = t => { $('#message').hidden = false; $('#message').textContent = t; $('#view').hidden = true; };

  // ----- the job's data -----
  let token = null;                                                      // once signed in, gives the token for asking Claude
  async function load() {
    if (window.qprDesignData) return window.qprDesignData;
    // On this computer only: ?demo=PM0000-00 opens demo/PM0000-00.json, which is never published.
    const demo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get('demo');
    if (demo) { if (new URLSearchParams(location.search).has('ask')) token = async () => 'demo'; const r = await fetch('demo/' + encodeURIComponent(demo) + '.json'); if (!r.ok) throw new Error('There is no demo data for ' + demo + '.'); return r.json(); }
    const [code, drive, folder] = location.hash.slice(1).split('|').map(decodeURIComponent);
    if (!code || !drive || !folder) throw new Error('Open this page from a job on Live projects.');
    $('#back').href = 'live.html#' + code;
    const auth = window.qprAuth, r = await auth.init();
    if (r.redirecting) return null;
    if (!r.signedIn) throw new Error('Sign in on Live projects first, then open the design view from the job.');
    token = () => auth.token();
    const graph = window.qprGraph.create({ fetch: (u, o) => window.fetch(u, o), token: () => auth.token() });
    let item;
    try { item = await graph.get('/drives/' + encodeURIComponent(drive) + '/items/' + encodeURIComponent(folder) + ':/' + '1. Admin/1.3 Dashboard/design.json'.split('/').map(encodeURIComponent).join('/')); }
    catch (e) { if (e.status === 404) throw new Error(code + ' has no design file yet.'); throw e; }
    return JSON.parse((await graph.text(item['@microsoft.graph.downloadUrl'])).replace(/^\uFEFF/, ''));
  }
  let D;
  try { D = await load(); } catch (e) { say(e.message || String(e)); return; }
  if (!D) return;
  if (D.schema !== 1 || !Array.isArray(D.members)) { say('This design file is in a format this page does not know.'); return; }

  // ----- the calculations: a working copy of the Eurobeam file, kept on this device until it is saved as a file -----
  // Steps made by markup also hold the members as they then were; D.drawn is the drawing as issued.
  D.drawn = D.members; let byId = new Map(D.members.map(m => [m.id, m])); const issued = (D.calc && D.calc.source) || '', links0 = Object.fromEntries(D.members.map(m => [m.id, m.calc || null])), KEEP = 'qpr-design-' + D.job;
  const results = new Map(((D.calc && D.calc.items) || []).map(i => [i.id, i.result])), first0 = { text: issued, links: links0, what: '', made: false };
  let steps = [first0], doc = null, items = new Map(), solved = new Map(), findings = [], base = new Map(), notice = '';
  const now = () => steps[steps.length - 1];
  const hash = s => s.length + ':' + [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7), sameFile = hash(issued) + '/' + hash(JSON.stringify(D.drawn));
  try { const k = JSON.parse(localStorage.getItem(KEEP) || 'null'); if (k && k.of === sameFile && Array.isArray(k.steps) && k.steps.every(s => (s.text || s.members) && s.links)) steps = [first0, ...k.steps]; } catch (e) { /* nothing kept */ }
  function work() {
    const s = now(); D.members = s.members || D.drawn; byId = new Map(D.members.map(m => [m.id, m])); D.members.forEach(m => { m.calc = s.links[m.id] || null; });
    doc = s.text ? C.parse(s.text) : null; const list = doc ? C.itemsOf(doc) : [];
    items = new Map(list.map(i => [i.id, i])); solved = C.solve(list); findings = M.compare({ ...D, calc: { items: list } });
  }
  work(); if (issued) base = steps.length > 1 ? C.solve(C.itemsOf(C.parse(issued))) : solved;
  const keep = () => { try { if (steps.length > 1) localStorage.setItem(KEEP, JSON.stringify({ of: sameFile, steps: steps.slice(1).slice(-30) })); else localStorage.removeItem(KEEP); } catch (e) { /* private window or full: the changes last until the page closes */ } };
  // One change to the file. It is tried on a copy; if the item can't be worked out afterwards, nothing changes.
  function change(what, id, fn, more) {
    const d = now().text ? C.parse(now().text) : C.blank(D, new Date()), links = { ...now().links };
    try {
      fn(d, links); const list = C.itemsOf(d), r = id && C.solve(list).get(String(id)); if (r && r.error) throw new Error('That can’t be worked out: ' + r.error + '.');
      steps.push({ text: C.write(d), links, what, made: now().made, members: now().members, ...more }); keep(); work(); notice = ''; return '';
    } catch (e) { return e.message; }
  }
  const lvl = id => D.levels.find(l => l.id === id);
  // markup: marks by level, those taken back, the stroke being drawn, the note being typed, the request under way, the proposal on screen
  const marks = {}; let past = [], stroke = null, multi = false, sawPen = false, noting = null, busy = null, prop = null, tell = '';
  const COL = { steel: '#1F4E79', timber: '#B4690E', existing: '#7A8590' };
  const RGB = { steel: [.16, .38, .60], timber: [.80, .55, .24], existing: [.60, .64, .68], sel: [.80, .10, .45], wall: [.70, .72, .75], fresh: [.45, .62, .58], change: [.04, .55, .34] };
  const matOf = m => m.kind === 'existing' ? 'existing' : (M.sectionOf(m.section) || {}).steel ? 'steel' : 'timber';
  const first = D.levels.find(l => l.id === 'FF' && l.structure) || D.levels.find(l => l.structure) || D.levels[0];
  const st = { edit: null, marking: false, tool: 'pen', mine: true, mode: window.innerWidth >= 1200 ? 'split' : 'plan', level: first.id, state: 'proposed', sel: null, tab: 'member', structure: true, issued: false, joists: true, walls: true, marks: true, all: true };

  $('#title').textContent = D.job + ' · ' + D.title;
  $('#sub').textContent = 'Test version · Drawings ' + D.drawings + (D.calc ? ' · Eurobeam saved ' + D.calc.saved : '');
  if (window.qprDesignData) $('#back').hidden = true;                      // the single-file copy has no other pages
  document.title = D.job + ' design view';
  $('#view').hidden = false;

  // ----- plan -----
  const svg = sv('svg', { role: 'img', 'aria-label': 'Plan' }), gArch = sv('g', { class: 'arch' }), gIss = sv('g', { class: 'issued' }), gOld = sv('g', { class: 'ghost' }), gMem = sv('g'), gMark = sv('g');
  svg.append(gArch, gIss, gOld, gMem, gMark); $('#plan').prepend(svg);
  let vb = null, home = null;
  const cache = new Map();
  function planGroup(level, state, tint) {
    const key = level + state + (tint || '');
    if (cache.has(key)) return cache.get(key);
    const p = (D.plans[level] || {})[state], g = sv('g');
    if (p) {
      for (const r of p.runs) {
        if (tint && !r.s) continue;
        g.append(sv('path', { d: r.d, fill: tint ? 'none' : r.f || 'none', stroke: tint || r.s || 'none', 'stroke-width': r.w ? Math.max(.6, Math.min(2, r.w * 2.4)) : undefined }));
      }
      if (tint !== '#C0392B') for (const t of p.text) g.append(sv('text', { x: t.x, y: t.y, 'font-size': t.h, transform: t.r ? 'rotate(' + t.r + ' ' + t.x + ' ' + t.y + ')' : undefined }, [document.createTextNode(t.t)]));
    }
    cache.set(key, g); return g;
  }
  // The area worth showing: what the structure and the building cover, not the neighbours.
  function extent() {
    const xs = [], ys = [];
    Object.values(D.walls || {}).forEach(s => Object.values(s).forEach(ws => ws.forEach(w => w.forEach(p => { xs.push(p[0]); ys.push(p[1]); }))));
    D.members.forEach(m => (m.path || []).forEach(p => { xs.push(p[0]); ys.push(p[1]); }));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  const EXT = extent();
  function fit(box, pad) {
    const w = svg.clientWidth || 800, h = svg.clientHeight || 600, bw = (box[2] - box[0]) * (1 + pad), bh = (box[3] - box[1]) * (1 + pad), k = Math.max(bw / w, bh / h);
    vb = [(box[0] + box[2]) / 2 - k * w / 2, (box[1] + box[3]) / 2 - k * h / 2, k * w, k * h]; setView();
  }
  function setView() {
    svg.setAttribute('viewBox', vb.map(x => x.toFixed(1)).join(' '));
    const k = vb[2] / (svg.clientWidth || 800), fs = Math.max(95, Math.min(260, 11.5 * k));
    gMem.querySelectorAll('text').forEach(t => { t.setAttribute('font-size', fs); t.setAttribute('stroke-width', fs * .3); t.setAttribute('dy', -fs * .75); });
    gMark.querySelectorAll('.note').forEach(g => { const t = g.lastChild, c = g.firstChild; c.setAttribute('r', 6 * k); t.setAttribute('font-size', 14 * k); t.setAttribute('stroke-width', 4 * k); t.setAttribute('dx', 11 * k); t.setAttribute('dy', 5 * k); });
  }
  const pct = u => (u < .01 ? '<1' : u > 9.99 ? '>999' : Math.round(u * 100)) + '%';
  const useOf = m => { const r = m.calc && solved.get(String(m.calc)); return r && r.use !== null && r.use !== undefined ? r.use : null; };
  const useText = (m, pre) => { const u = useOf(m); return u === null ? '' : pre + pct(u) + (u > 1 ? ', over the limit' : ''); };
  // What is picked, said on the drawing too: on a phone the side panel is below the fold.
  function caption(box, text) {
    const m = byId.get(st.sel); box.textContent = '';
    if (m) box.append(el('b', { text: m.mark === 'Joists' ? m.id : m.mark }), ' · ' + [m.section, M.isLine(m) ? M.drawnSpan(m).toFixed(2) + ' m' : ''].filter(Boolean).join(' · ') + useText(m, ' · ') + (findings.some(f => f.level === 'check' && f.ids.includes(m.id)) ? ' · see To check' : ''));
    else box.textContent = text;
  }
  function drawPlan() {
    const L = lvl(st.level), plans = D.plans[st.level] || {};
    gArch.textContent = ''; gIss.textContent = ''; gMem.textContent = ''; gOld.textContent = '';
    if (st.state === 'changes') { gArch.append(planGroup(st.level, 'existing', '#C0392B'), planGroup(st.level, 'proposed', '#16202A')); }
    else gArch.append(planGroup(st.level, st.state));
    if (st.issued) gIss.append(planGroup(st.level, 'issued'));
    svg.classList.toggle('dim', !!L.structure && st.structure);
    if (st.structure) {
      const diff = changed(); if (diff) diff.gone.filter(m => m.level === st.level && (st.joists || m.kind !== 'joists')).forEach(m => gOld.append(ghost(m)));
      const ms = shown().filter(m => m.level === st.level && (st.joists || m.kind !== 'joists')), rank = { joists: 0, existing: 1, beam: 2, column: 3, post: 3 };
      ms.sort((a, b) => rank[a.kind] - rank[b.kind]).forEach(m => gMem.append(memberShape(m)));
    }
    const src = st.state === 'changes' ? 'Existing in red, proposed in black' : (st.state === 'existing' ? 'Existing' : 'Proposed') + (plans[st.state] ? ' · architect’s ' + plans[st.state].source : ' · no plan');
    caption($('#plancap'), L.name + ' · ' + src + (st.structure ? ' · ' + (L.structure || 'no new structure drawn here') + (prop ? ', changes proposed in green' : D.members !== D.drawn ? ', changed on this device' : '') : ''));
    drawMarks(); if (vb) setView();
  }
  function memberShape(m) {
    const mine = isChange(m), c = prop && mine ? '#0B7A4B' : COL[matOf(m)], sel = !prop && st.sel === m.id, stroke = sel ? '#C2185B' : c, s = M.sectionOf(m.section) || { b: 60, h: 150, n: 1 };
    const g = sv('g', { class: 'mem' + (sel ? ' sel' : '') });
    if (m.kind === 'joists') {
      const [x0, y0, x1, y1] = m.rect, a = m.dir === 'x', d = [];
      for (let t = (a ? y0 : x0) + 50; t < (a ? y1 : x1); t += m.spacing) d.push(a ? 'M' + x0 + ' ' + t + 'H' + x1 : 'M' + t + ' ' + y0 + 'V' + y1);
      g.append(sv('path', { class: 'body', d: d.join(''), stroke, 'stroke-width': sel ? 2 : 1, 'stroke-opacity': sel ? .9 : .4, 'vector-effect': 'non-scaling-stroke', fill: 'none' }), sv('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: '#fff', 'fill-opacity': 0 }));
    } else if (M.isUpright(m)) {
      const [x, y] = m.path[0], w = m.turn ? s.h : Math.max(s.b * s.n, 90), h = m.turn ? s.b * s.n : Math.max(s.h, 90);
      g.append(sv('rect', { class: 'body', x: x - w / 2, y: y - h / 2, width: w, height: h, fill: stroke, stroke: '#fff', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }), sv('circle', { class: 'hit sq', cx: x, cy: y, r: 190 }));
    } else {
      const d = 'M' + m.path.map(p => p[0] + ' ' + p[1]).join('L'), w = m.kind === 'existing' ? 0 : s.steel ? s.b : s.b * s.n;
      if (w) g.append(sv('path', { d, stroke, 'stroke-width': w, 'stroke-opacity': .28, fill: 'none' }));
      g.append(sv('path', { class: 'body', d, stroke, 'stroke-width': sel ? 4 : 2.4, 'vector-effect': 'non-scaling-stroke', fill: 'none', 'stroke-dasharray': m.kind === 'existing' ? '8 5' : undefined }), sv('path', { class: 'hit', d }));
      if (m.kind === 'beam' && (st.marks || sel)) {
        const q = m.path, a = q.length > 2 ? q[1] : q[0], b = q.length > 2 ? q[2] : q[1], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, v = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]);
        g.append(sv('text', { x, y, fill: sel ? '#C2185B' : mine ? '#0B7A4B' : c, transform: v ? 'rotate(-90 ' + x + ' ' + y + ')' : undefined }, [document.createTextNode(m.mark)]));
      }
    }
    g.append(sv('title', null, [document.createTextNode(m.mark + (m.section ? ' · ' + m.section : ''))]));
    g.addEventListener('click', () => { if (dragged < 8 && !st.marking && !prop) select(m.id); });
    return g;
  }
  // one finger or mouse drags, wheel or two fingers zoom
  let dragged = 0, pinch = 0; const pts = new Map();
  let moved = false;                                                   // once moved or zoomed, a resize keeps the place
  const zoomAt = (k, cx, cy) => { moved = true; const b = svg.getBoundingClientRect(), fx = (cx - b.left) / b.width, fy = (cy - b.top) / b.height, w = Math.max(900, Math.min(60000, vb[2] * k)), r = w / vb[2]; vb = [vb[0] + vb[2] * fx * (1 - r), vb[1] + vb[3] * fy * (1 - r), w, vb[3] * r]; setView(); };
  svg.addEventListener('pointerdown', e => { if (markDown(e)) return; if (!pts.size) dragged = 0; pts.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
  svg.addEventListener('pointermove', e => {
    if (markMove(e)) return;
    const was = pts.get(e.pointerId); if (!was) return;
    const dx = e.clientX - was[0], dy = e.clientY - was[1]; pts.set(e.pointerId, [e.clientX, e.clientY]); dragged += Math.abs(dx) + Math.abs(dy);
    if (dragged > 8 && !svg.hasPointerCapture(e.pointerId)) try { svg.setPointerCapture(e.pointerId); } catch (x) { /* the pointer has already gone */ }
    const k = vb[2] / svg.clientWidth, n = pts.size; vb[0] -= dx * k / n; vb[1] -= dy * k / n; if (dragged > 8) moved = true;
    if (n === 2) { const [a, b] = [...pts.values()], g = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch && g) zoomAt(pinch / g, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = g; }
    setView();
  });
  const drop = e => { markUp(e); pts.delete(e.pointerId); pinch = 0; }; svg.addEventListener('pointerup', drop); svg.addEventListener('pointercancel', drop); svg.addEventListener('pointerleave', e => { if (!svg.hasPointerCapture(e.pointerId)) drop(e); });
  svg.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * .004), e.clientX, e.clientY); }, { passive: false });

  // ----- 3D -----
  let three = null;
  const threeEl = $('#three');
  const mid = [(EXT[0] + EXT[2]) / 2, (EXT[1] + EXT[3]) / 2];
  const steelBox = (() => { const p = D.members.filter(m => m.path && m.kind !== 'existing').flatMap(m => m.path); return [0, 1, 2].map(i => (Math.min(...p.map(q => q[i])) + Math.max(...p.map(q => q[i]))) / 2); })();
  const LOOK = { iso: { yaw: -.6, pitch: .42, dist: 17500, fit: 13500, at: [steelBox[0], -steelBox[1], steelBox[2]] }, front: { yaw: 0, pitch: .04, dist: 24000, fit: EXT[2] - EXT[0] + 3500, at: [mid[0], -mid[1], 4200] }, top: { yaw: 0, pitch: 1.5, dist: 24000, fit: EXT[2] - EXT[0] + 3500, at: [mid[0], -mid[1], 4200] } };
  const lineCache = new Map();
  function planLines(level, state) {
    const key = level + state; if (lineCache.has(key)) return lineCache.get(key);
    const p = (D.plans[level] || {})[state], pts = [], [x0, y0, x1, y1] = [EXT[0] - 700, EXT[1] - 700, EXT[2] + 700, EXT[3] + 700];
    if (p) for (const r of p.runs) {
      if (!r.s || r.w < .45) continue;                                   // the heavier lines are enough on a 3D floor
      let at = null, start = null;
      r.d.replace(/([MLCZ])([^MLCZ]*)/g, (_, c, a) => {
        const n = a.trim() ? a.trim().split(/\s+/).map(Number) : [];
        if (c === 'M') { at = start = n; return ''; }
        const to = c === 'Z' ? start : n.slice(-2);
        if (at && to && [at, to].every(q => q[0] > x0 && q[0] < x1 && q[1] > y0 && q[1] < y1)) pts.push(at[0], at[1], to[0], to[1]);
        at = to; return '';
      });
    }
    lineCache.set(key, pts); return pts;
  }
  function draw3d() {
    if (st.mode === 'plan') return;
    if (!three) { three = window.qprDesign3d.create(threeEl, { onPick: m => { if (!prop) select(m ? m.id : null); } }); if (!three) return; three.look(LOOK.iso); }
    const order = D.levels.map(l => l.id), upTo = order.indexOf(st.level), on = id => st.all || order.indexOf(id) <= upTo;
    const members = [], walls = [], lines = [], state = st.state === 'existing' ? 'existing' : 'proposed';
    if (st.structure) for (const m of shown()) {
      if (!on(m.level) || (m.kind === 'joists' && !st.joists)) continue;
      const sel = !prop && st.sel === m.id;
      members.push({ m, colour: sel ? RGB.sel : prop && isChange(m) ? RGB.change : RGB[matOf(m)], selected: sel, faint: m.kind === 'existing' || (m.kind === 'joists' && !sel), label: sel || (st.marks && m.kind === 'beam') ? m.mark : '' });
    }
    if (st.walls) for (const L of D.levels) if (L.z !== undefined && on(L.id)) for (const poly of ((D.walls[L.id] || {})[state] || [])) walls.push({ poly, z0: L.z, z1: L.top, colour: L.id === 'LF' ? RGB.fresh : RGB.wall, alpha: .16 });
    const L = lvl(st.level); if (L.z !== undefined) lines.push({ pts: planLines(L.id, state), z: L.z, colour: [.45, .50, .55] });
    three.setScene({ members, walls, lines });
    caption($('#threecap'), (st.all ? 'All levels' : 'Up to ' + L.name.toLowerCase()) + ' · tap a member for its details');
  }

  // ----- side panel -----
  const pos = s => s === '' ? '' : /^L$/i.test(s) ? 'R2' : /^-/.test(s) ? s.slice(1) + ' m outside R1' : s + ' m';
  const CLS = { G: 'Permanent', QA: 'Imposed (floor)', QH: 'Imposed (roof)', BF: 'From another member' };
  const worth = s => { try { return C.evaluate(s); } catch (e) { return null; } };
  const goto = (m, text) => el('button', { cls: 'rowbtn', type: 'button', text: text || m.mark, onclick: () => select(m.id, true) });
  function findingCard(f) {
    const open = f.ids.length && !f.here, fix = doc && C.fixFor(D, doc, f);
    return el('div', { cls: 'finding ' + f.level }, [open ? el('button', { type: 'button', cls: 'rowbtn', text: f.title, onclick: () => select(f.ids[0], true) }) : el('b', { text: f.title }), el('span', { text: f.text }),
      fix ? el('div', { cls: 'fixrow' }, [el('button', { type: 'button', cls: 'sbtn', text: fix.label, onclick: () => { notice = change(f.title + ': ' + fix.label.toLowerCase(), f.fix.item, d => C.fixFor(D, d, f).run()); render(); } })]) : null]);
  }
  function checkBlock(m, it) {
    const r = solved.get(it.id), box = el('div'); if (!r) return box;
    if (r.error) { box.append(el('h3', { text: 'Quick check' }), el('p', { cls: 'err', text: 'Not worked out: ' + r.error + '.' })); return box; }
    const over = r.use > 1;
    box.append(el('div', { cls: 'headline' }, [el('h3', { text: 'Quick check' }), el('span', { cls: 'verdict' + (r.use === null ? ' none' : over ? ' over' : ''), text: r.use === null ? 'Not checked' : (over ? (r.use < 1.005 ? 'At the limit' : 'Over by ' + pct(r.use - 1)) : r.use > .995 ? 'At the limit, ' + pct(r.use) : 'Within limits, ' + pct(r.use)) })]));
    if (r.skip) box.append(el('p', { cls: 'muted', text: 'The section was not checked: ' + r.skip + '.' }));
    for (const c of r.checks) box.append(el('div', { cls: 'checkrow' + (c.use > 1 ? ' over' : c.use > .9 ? ' near' : ''), title: c.note }, [el('span', { text: (it.steel && it.timber && c.group !== 'Bearing' ? c.group + ': ' : '') + c.name }), el('b', { text: num(c.value) + ' / ' + num(c.limit) + ' ' + c.unit + ' · ' + pct(c.use) }), el('div', { cls: 'bar2' }, [el('i', { style: 'width:' + Math.min(100, c.use * 100).toFixed(1) + '%' })])]));
    r.warn.forEach(w => box.append(el('p', { cls: 'err', text: w + '.' })));
    box.append(el('p', { cls: 'muted', text: 'Reactions, unfactored / factored: ' + r.worst.map((w, i) => (r.worst.length > 1 ? 'R' + (i + 1) + ' ' : '') + w.unf.toFixed(1) + ' / ' + w.fac.toFixed(1)).join(', ') + ' kN' }));
    return box;
  }
  const num = v => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
  function editBlock(m, it) {
    const box = el('div'), steel = it.steel && C.ROLLED[it.steel.name], timber = !it.steel && it.timber && it.kind === 'beam', err = el('p', { cls: 'err', role: 'alert' });
    const apply = (what, fn) => { const e = change(m.mark + ': ' + what, it.id, fn); if (e) err.textContent = e; else render(); };
    const opts = steel ? Object.keys(C.ROLLED) : timber ? [1, 2, 3, 4].flatMap(n => [150, 175, 200, 225].map(h => (n > 1 ? n + 'no ' : '') + '47x' + h + ' ' + it.timber.grade)) : [], cur = steel ? it.steel.name : timber ? (it.timber.n > 1 ? it.timber.n + 'no ' : '') + it.timber.b + 'x' + it.timber.h + ' ' + it.timber.grade : '';
    if (cur && !opts.includes(cur)) opts.unshift(cur);
    const sec = opts.length ? el('select', { onchange: e => apply('section ' + e.target.value, d => C.setSection(d, it.id, e.target.value)) }, opts.map(o => el('option', { value: o, text: o, selected: o === cur }))) : null;
    const span = el('input', { type: 'text', inputmode: 'decimal', value: it.span, onchange: e => { const v = Number(e.target.value); if (!(v > 0 && v < 30)) { err.textContent = 'Enter a length in metres.'; return; } apply((it.kind === 'beam' ? 'span ' : 'height ') + v + ' m', d => C.setSpan(d, it.id, v)); } });
    box.append(el('div', { cls: 'ctl' }, [sec ? el('label', { cls: 'w' }, ['Section', sec]) : null, el('label', { cls: 'n' }, [it.kind === 'beam' ? 'Span, m' : 'Height, m', span])]));
    const light = (steel || timber) ? C.lightest([...items.values()], it.id, solved).filter(x => x.name !== cur) : [];
    if (light.length) box.append(el('p', { cls: 'muted', style: 'margin:8px 0 4px', text: 'Lightest that passes' }), el('div', { cls: 'ctl' }, light.map(x => el('button', { type: 'button', cls: 'sbtn', text: x.name + ' · ' + pct(x.use), onclick: () => apply('section ' + x.name, d => C.setSection(d, it.id, x.name)) }))));
    box.append(err); return box;
  }
  function loadForm(m, it, l) {
    const beam = it.kind === 'beam', err = el('p', { cls: 'err all', role: 'alert' }), v = l || { type: beam ? 'U' : 'P', cls: 'G', desc: '', w1: '', w2: '', from: '', to: '' }, inp = (k, t, a) => el('label', a || null, [t, el('input', { type: 'text', name: k, value: v[k] || '', autocomplete: 'off' })]);
    const f = el('form', { cls: 'form', onsubmit: e => {
      e.preventDefault(); const g = k => f.elements[k] ? f.elements[k].value.trim() : undefined, o = { desc: g('desc') || 'Load', w1: g('w1'), w2: g('w2'), from: g('from'), to: g('to') };
      const type = l ? l.type : g('type') || 'P'; if (type === 'P' && beam && !o.from) { err.textContent = 'Enter where the point load is, in metres from R1.'; return; }
      if (type === 'U') { delete o.from; delete o.to; } if (type !== 'V') delete o.w2; if (!beam) { delete o.from; delete o.to; } if (type === 'P') delete o.to; if (type === 'R') { o.from = o.from || '0'; o.to = o.to || 'L'; }
      const e2 = change(m.mark + ': ' + (l ? 'load changed' : 'load added') + ' (' + o.desc + ')', it.id, d => l ? C.setLoad(d, it.id, l.n, o) : C.addLoad(d, it.id, { ...o, type, cls: M.refOf(o.w1) ? 'BF' : g('cls') }));
      if (e2) err.textContent = e2; else { st.edit = null; render(); }
    } }, [
      inp('desc', 'Name', { cls: 'all' }),
      !l && beam ? el('label', null, ['Type', el('select', { name: 'type' }, [['U', 'Whole span'], ['R', 'Part of span'], ['P', 'Point load']].map(([a, t]) => el('option', { value: a, text: t })))]) : null,
      !l ? el('label', null, ['Kind', el('select', { name: 'cls' }, [['G', 'Permanent'], ['QA', 'Imposed, floor'], ['QH', 'Imposed, roof']].map(([a, t]) => el('option', { value: a, text: t })))]) : null,
      inp('w1', !beam || v.type === 'P' && l ? 'kN' : l ? 'kN/m' : 'kN/m, or kN'), l && l.type === 'V' ? inp('w2', 'kN/m at end') : null,
      beam && (!l || l.type !== 'U') ? inp('from', !l || l.type !== 'P' ? 'From, m' : 'Position, m') : null, beam && (!l || !['U', 'P'].includes(l.type)) ? inp('to', 'To, m (L = R2)') : null,
      el('p', { cls: 'muted all', text: 'Sums work: 1.5*4.1/2. #16R2 takes reaction R2 of item 16. Positions are from R1; minus is on the cantilever.' }), err,
      el('div', { cls: 'ctl all' }, [el('button', { type: 'submit', cls: 'sbtn main', text: l ? 'Save' : 'Add' }), el('button', { type: 'button', cls: 'sbtn', text: 'Cancel', onclick: () => { st.edit = null; render(); } }), l ? el('button', { type: 'button', cls: 'sbtn', text: 'Remove load', onclick: () => { const e2 = change(m.mark + ': load removed (' + l.desc + ')', it.id, d => C.removeLoad(d, it.id, l.n)); if (e2) err.textContent = e2; else { st.edit = null; render(); } } }) : null])]);
    return f;
  }
  function memberPanel(box) {
    const m = byId.get(st.sel);
    if (!m) {
      box.append(el('p', { text: 'Tap a beam, column or post on the plan or in 3D to see its section, span and loads.' }), el('div', { cls: 'key' }, [['steel', 'Steel'], ['timber', 'Timber'], ['existing', 'Existing (assumed)']].map(([k, t]) => el('span', null, [el('i', { style: 'background:' + COL[k] }), t]))));
      if (D.heights) box.append(el('p', { cls: 'muted', text: D.heights }));
      return;
    }
    const it = items.get(String(m.calc)), rows = [], span = M.isLine(m) ? M.drawnSpan(m).toFixed(2) + ' m' : '';
    if (m.section) rows.push(['On the drawing', m.section]);
    if (it && it.section) rows.push(['In Eurobeam', it.section]);
    if (span) rows.push(['Span, drawn', span + (m.overhang > 400 ? ' + ' + (m.overhang / 1000).toFixed(2) + ' m cantilever' : '')]);
    if (it && it.span) rows.push([M.isLine(m) ? 'Span, calculated' : 'Height, calculated', it.span + ' m']);
    box.append(el('div', null, [el('h2', { text: m.mark === 'Joists' ? m.id : m.mark }), m.note ? el('p', { cls: 'muted', text: m.note }) : null]));
    if (rows.length) box.append(el('dl', null, rows.flatMap(([a, b]) => [el('dt', { text: a }), el('dd', { text: b })])));
    if (D.members !== D.drawn && isChange(m)) { const o = D.drawn.find(x => x.id === m.id); box.append(el('p', { cls: 'muted', text: o ? 'Changed on this device. On the issued drawing: ' + [o.section, M.isLine(o) ? M.drawnSpan(o).toFixed(2) + ' m' : ''].filter(Boolean).join(', ') + '.' : 'Added on this device; not on the issued drawing.' })); }
    findings.filter(f => f.ids.includes(m.id)).forEach(f => box.append(findingCard({ ...f, here: true })));
    if (it) box.append(checkBlock(m, it), editBlock(m, it));
    if (M.isLine(m) || M.isUpright(m)) {
      const sits = (M.isUpright(m) ? [1] : [1, 2]).map(e => [e, M.carrier(D.members, m, e)]).filter(x => x[1]);
      const takes = D.members.filter(x => x !== m && (M.isLine(x) || M.isUpright(x)) && (M.isUpright(x) ? [1] : [1, 2]).some(e => { const c = M.carrier(D.members, x, e); return c && c.beam === m; }));
      if (sits.length) box.append(el('div', null, [el('h3', { text: 'Sits on' })].concat(sits.map(([e, c]) => el('div', null, [goto(c.beam), c.at < -.02 ? ' on its cantilever, ' + (-c.at).toFixed(2) + ' m outside R1' : ' at ' + c.at.toFixed(2) + ' m from its R1', (M.isUpright(m) ? '' : ' (end R' + e + ')')])))));
      if (takes.length) box.append(el('div', null, [el('h3', { text: 'Carries' }), el('div', null, takes.flatMap((x, i) => [i ? ', ' : '', goto(x)]))]));
    }
    if (it) {
      const res = !now().made && results.get(it.id);
      if (res && res.length) box.append(el('div', null, [el('h3', { text: 'Result in the issued calculations' })].concat(res.map(t => el('div', { cls: 'muted', text: t })))));
      box.append(el('div', null, [el('h3', { text: 'Loads in Eurobeam item ' + it.id }), el('table', null, [el('thead', null, [el('tr', null, [el('th', { text: 'Load' }), el('th', { cls: 'r', text: 'kN, kN/m' })])]), el('tbody', null, it.loads.flatMap(l => {
        if (st.edit === it.id + ':' + l.n) return [el('tr', null, [el('td', { colspan: '2' }, [loadForm(m, it, l)])])];
        const r = M.refOf(l.w1), v = worth(l.w1), v2 = l.w2 && worth(l.w2), from = r && D.members.find(x => String(x.calc) === r.item);
        const where = l.type === 'P' && l.from !== '' ? 'at ' + pos(l.from) : l.from !== '' && !(l.from === '0' && /^L$/i.test(l.to)) ? 'from ' + pos(l.from) + ' to ' + (/^L$/i.test(l.to) ? 'R2' : pos(l.to)) : '';
        return el('tr', null, [el('td', null, [el('button', { type: 'button', cls: 'rowbtn', title: 'Change this load', text: r && from ? 'R' + r.end + ' of ' + from.mark : l.desc || 'Load', onclick: () => { st.edit = it.id + ':' + l.n; render(); } }), el('div', { cls: 'muted', text: [CLS[l.cls] || l.cls, where].filter(Boolean).join(' · ') })]), el('td', { cls: 'r', title: l.w1 + (l.w2 ? ' to ' + l.w2 : ''), text: r ? linked(it, l, r) : v === null ? l.w1 : v.toFixed(2) + (l.w2 ? ' to ' + v2.toFixed(2) : '') })]);
      }))]), st.edit === it.id + ':new' ? loadForm(m, it, null) : el('button', { type: 'button', cls: 'sbtn', style: 'margin-top:8px', text: 'Add a load', onclick: () => { st.edit = it.id + ':new'; render(); } })]));
    }
  }
  // A reaction from another member: its unfactored total.
  const linked = (it, l, r) => { const s = solved.get(r.item), R = s && s.R && s.R[r.end]; return R ? Object.values(R).reduce((a, b) => a + b, 0).toFixed(2) : 'linked'; };
  function listPanel(box) {
    for (const L of D.levels) {
      const ms = D.members.filter(m => m.level === L.id && !['joists', 'existing'].includes(m.kind)); if (!ms.length) continue;
      box.append(el('div', null, [el('h3', { text: L.structure || L.name }), el('table', null, [el('thead', null, [el('tr', null, [el('th', { text: 'Mark' }), el('th', { text: 'Section' }), el('th', { cls: 'r', text: 'Span' }), el('th', { cls: 'r', text: 'Used' })])]), el('tbody', null, ms.map(m => el('tr', { cls: 'go' + (st.sel === m.id ? ' on' : ''), onclick: () => select(m.id, true) }, [el('td', null, [el('button', { cls: 'rowbtn', type: 'button', text: m.mark })]), el('td', { text: m.section }), el('td', { cls: 'r', text: M.isLine(m) ? M.drawnSpan(m).toFixed(2) : '' }), el('td', { cls: 'r' + (useOf(m) > 1 ? ' over' : '') }, [el('b', { text: useOf(m) === null ? '–' : pct(useOf(m)) })])])))])]));
    }
  }
  function checksPanel(box) {
    const c = findings.filter(f => f.level === 'check'), n = findings.filter(f => f.level !== 'check');
    box.append(el('p', { cls: 'muted', text: 'Differences found by comparing the drawing with the Eurobeam file. They are for an engineer to judge; some may be deliberate.' }), el('p', { cls: 'muted', text: 'The quick checks cover bending, buckling, shear, deflection, columns and the masonry stress under a given bearing. They don’t cover connections, webs under point loads, vibration, foundations or overall stability.' }));
    const fails = [...items.values()].filter(i => solved.get(i.id).use > 1), nameOf = i => { const m = D.members.find(x => String(x.calc) === i.id); return m ? goto(m) : i.name; };
    if (fails.length) box.append(el('h3', { text: 'Over the limit in the quick check (' + fails.length + ')' }), ...fails.map(i => el('div', { cls: 'finding check' }, [el('b', null, [nameOf(i)]), ...solved.get(i.id).checks.filter(k => k.use > 1).map(k => el('span', { text: k.name + ': ' + num(k.value) + ' against ' + num(k.limit) + ' ' + k.unit + ' (' + pct(k.use) + ')' }))])));
    if (steps.length > 1 && !now().made && base.size) {
      const moved = [...items.values()].map(i => ({ i, a: base.get(i.id), b: solved.get(i.id) })).filter(x => x.a && x.a.use !== null && x.b.use !== null && Math.abs((x.a.use || 0) - x.b.use) > .005);
      if (moved.length) box.append(el('div', null, [el('h3', { text: 'What your changes do' }), el('table', null, [el('tbody', null, moved.map(x => el('tr', null, [el('td', null, [nameOf(x.i)]), el('td', { cls: 'r' + (x.b.use > 1 ? ' over' : '') }, [pct(x.a.use) + ' → ', el('b', { text: pct(x.b.use) })])])))])]));
    }
    if (c.length) box.append(el('h3', { text: 'Worth checking (' + c.length + ')' }), ...c.map(findingCard));
    if (n.length) box.append(el('h3', { text: 'For information (' + n.length + ')' }), ...n.map(findingCard));
    if (!findings.length) box.append(el('p', { text: 'No differences found.' }));
  }
  function drawPanel() {
    all('.tabs button').forEach(b => { b.hidden = prop ? b.dataset.tab !== 'markup' : b.dataset.tab === 'markup' || (b.dataset.tab === 'cad' && st.tab !== 'cad'); b.setAttribute('aria-selected', String(b.dataset.tab === 'markup' || b.dataset.tab === st.tab)); if (b.dataset.tab === 'checks') b.textContent = 'To check (' + findings.filter(f => f.level === 'check').length + ')'; });
    if (prop) { const box = $('#panel'), top = box.dataset.for === 'markup' ? box.scrollTop : 0; box.textContent = ''; box.dataset.for = 'markup'; $('#calcbar').hidden = true; proposalPanel(box); box.scrollTop = top; return; }
    $('#calcbar').hidden = false;
    const box = $('#panel'), same = box.dataset.for === st.tab + st.sel, top = box.scrollTop; box.textContent = ''; box.dataset.for = st.tab + st.sel;
    if (notice) box.append(el('p', { cls: 'err', role: 'alert', text: notice }));
    ({ member: memberPanel, list: listPanel, checks: checksPanel, cad: cadPanel })[st.tab](box);
    drawCalcBar();
    box.scrollTop = same ? top : 0;
  }
  // Says which calculation is on screen, with undo and the Eurobeam file.
  function drawCalcBar() {
    const bar = $('#calcbar'), n = steps.length - 1; bar.textContent = '';
    const text = now().made ? 'Calculations made from the drawing: own weight, floors, flat roofs and what each beam carries. Walls, partitions, pitched roofs, stairs and wall bearings are not included; add them.' : n ? n + (n === 1 ? ' change' : ' changes') + ' to the ' + (D.members !== D.drawn ? 'drawing and the ' : '') + 'Eurobeam file, on this device only. Last: ' + now().what + '.' : issued ? 'Eurobeam file as saved ' + D.calc.saved + '.' : 'No Eurobeam file yet.';
    bar.append(el('div', { cls: now().made ? 'err' : 'muted', text }), el('div', { cls: 'row' }, [
      doc ? el('button', { type: 'button', cls: 'sbtn main', text: 'Save Eurobeam file', onclick: saveFile }) : null,
      n ? el('button', { type: 'button', cls: 'sbtn', text: 'Undo', onclick: () => { restore([steps.pop()]); keep(); work(); st.edit = null; notice = ''; render(); } }) : null,
      n > 1 ? el('button', { type: 'button', cls: 'sbtn', text: 'Undo all', onclick: () => { restore(steps.slice(1)); steps = [first0]; keep(); work(); st.edit = null; notice = ''; render(); } }) : null,
      !now().made ? el('button', { type: 'button', cls: 'sbtn', text: 'New from drawing', title: 'Make a new set of calculations from the drawn members. Undo brings these back.', onclick: makeNew }) : null]),
      el('div', { cls: 'muted', text: 'Quick checks are for trying ideas. Check the file in Eurobeam before anything is issued.' }));
  }
  function makeNew() {
    const d = C.blank(D, new Date()), D2 = { ...D, members: D.members.map(m => ({ ...m, calc: null })) }, links = Object.fromEntries(D.members.map(m => [m.id, null]));
    C.addMissing(D2, d).forEach(x => { links[x.member] = x.item; });
    steps.push({ text: C.write(d), links, what: 'made from the drawing', made: true, members: now().members }); keep(); work(); st.edit = null; notice = ''; st.tab = 'list'; render();
  }
  const two = x => String(x).padStart(2, '0');
  function saveFile() {
    const d = C.parse(now().text), t = new Date(); C.compact(d); const day = two(t.getFullYear() % 100) + two(t.getMonth() + 1) + two(t.getDate()); C.stamp(d, t);
    const stem = D.calc && D.calc.file ? D.calc.file.replace(/\.eub$/i, '').replace(/^\d{6}_/, '') : D.job + '_' + D.title.split(',')[0] + ' - Structural Calculations', a = el('a', { href: URL.createObjectURL(new Blob([C.write(d)], { type: 'application/octet-stream' })), download: (day + '_' + stem + ' (dashboard).eub').replace(/[\\/:*?"<>|]/g, '-') });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ----- the CAD drawing: a file that draws these plans in a new copy of the Quorum template -----
  const BY = 'qpr-drawn-by', sheet = { by: '', rev: '', status: 'PRELIMINARY' }; let made = '';
  try { sheet.by = (localStorage.getItem(BY) || '').slice(0, 6); } catch (e) { /* asked for each time */ }
  // Results printed in the issued calculations, for items that have not changed since.
  function printed() {
    if (now().made) return new Map(); const was = new Map(((D.calc && D.calc.items) || []).map(i => [i.id, i]));
    return new Map([...results].filter(([id]) => { const i = items.get(id), o = was.get(id), a = base.get(id), b = solved.get(id); return i && o && i.name === o.name && i.section === o.section && a && b && Math.abs((a.use || 0) - (b.use || 0)) < .005; }));
  }
  function cadPanel(box) {
    box.append(el('h2', { text: 'CAD drawing' })); let p; try { p = X.plan(D, [...items.values()], { results: printed() }); } catch (e) { box.append(el('p', { cls: 'err', role: 'alert', text: e.message })); return; }
    const n = steps.length - 1, over = [...items.values()].filter(i => (solved.get(i.id) || {}).use > 1), c = findings.filter(f => f.level === 'check').length;
    const none = D.members.filter(m => ['beam', 'column', 'post'].includes(m.kind) && !(m.calc && solved.get(String(m.calc)))), li = xs => el('ul', null, xs.map(x => el('li', null, [].concat(x)))), comma = ms => ms.filter((m, i) => ms.findIndex(x => x.mark === m.mark) === i).flatMap((m, i) => [i ? ', ' : '', goto(m)]);
    const left = D.levels.filter(L => (marks[L.id] || []).length), names = over.map(i => D.members.find(m => String(m.calc) === i.id) || i), warn = [
      over.length ? [names.length === 1 ? 'Over the limit in the quick check: ' : names.length + ' members are over the limit in the quick check: ', ...names.flatMap((m, i) => [i ? ', ' : '', m.path ? goto(m) : m.name]), '.'] : null,
      none.length ? ['No calculation: ', ...comma(none), '.'] : null,
      c ? [c + (c === 1 ? ' difference' : ' differences') + ' between the drawing and the calculations. ', el('button', { type: 'button', cls: 'rowbtn', text: 'See them', onclick: () => { st.tab = 'checks'; render(); } })] : null,
      left.length ? ['Marks on ' + left.map(L => 'the ' + L.name.toLowerCase() + ' plan').join(' and ') + ' have not been turned into changes, so they are not drawn.'] : null,
      n ? ['This draws your changed version (' + n + (n === 1 ? ' change' : ' changes') + ' on this device), not the issued one.' + (doc ? ' Save the Eurobeam file as well, so they match.' : '')] : null].filter(Boolean);
    const field = (label, input) => el('label', null, [label, input]), text = (k, max, eg) => el('input', { type: 'text', value: sheet[k], maxlength: String(max), placeholder: eg, autocomplete: 'off', oninput: e => { sheet[k] = e.target.value; if (k === 'by') try { localStorage.setItem(BY, sheet.by); } catch (x) { /* asked for each time */ } } });
    box.append(el('p', { cls: 'muted', text: p.sheets.length + (p.sheets.length === 1 ? ' A2 sheet' : ' A2 sheets') + ' at 1:' + p.scale + ' in the Quorum template, with the member schedule, key and standard notes.' }));
    box.append(el('table', null, [el('tbody', null, p.sheets.map(s => el('tr', null, [el('td', null, [el('b', { text: s.no })]), el('td', { text: s.title })])))]));
    if (warn.length) box.append(el('div', { cls: 'finding check' }, [el('b', { text: 'Before you draw it' }), li(warn)]));
    const pick = el('select', { onchange: e => { sheet.status = e.target.value; } }, X.STATUS.map(s => el('option', { value: s, text: s.charAt(0) + s.slice(1).toLowerCase() }))); pick.value = sheet.status;
    box.append(el('form', { cls: 'form cadform', onsubmit: e => { e.preventDefault(); saveCad(p); } }, [field('Drawn by', text('by', 6, 'Initials')), field('Revision', text('rev', 6, 'For example P01')), field('Status', pick), el('button', { type: 'submit', cls: 'sbtn main', text: 'Make the CAD drawing' })]));
    if (made) box.append(el('div', { cls: 'finding', role: 'status', id: 'cadmade' }, [el('b', { text: 'Downloaded: ' + made }), el('span', { text: 'On a PC with GstarCAD:' }), el('ol', null, ['Open GstarCAD, type APPLOAD and press Enter. Press Load, choose this file from Downloads, then press Close. Dragging the file onto the drawing area should do the same.', 'Choose where to save the drawing. It suggests the job’s 5.2 CAD folder. It is always a new file; nothing is overwritten.', 'Leave it for about half a minute. It says when it is done and lists anything it could not draw.'].map(t => el('li', { text: t })))]));
    const by = new Map(); p.todo.forEach(t => by.set(t.sheet, [...(by.get(t.sheet) || []), t.text]));
    box.append(el('div', null, [el('h3', { text: 'To finish by hand' }), ...[...by].sort((a, b) => (a[0] || 'Z') < (b[0] || 'Z') ? -1 : 1).flatMap(([no, ts]) => [el('p', { cls: 'cadno', text: no || 'All sheets' }), li(ts)])]), el('p', { cls: 'muted', text: 'The drawing is a draft. “Checked by” is left blank for the engineer who checks it.' }));
  }
  function saveCad(p) {
    const name = p.file + '.lsp', a = el('a', { href: URL.createObjectURL(new Blob([X.write(p, sheet)], { type: 'application/octet-stream' })), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); made = name; drawPanel(); const x = $('#cadmade'); if (x) x.scrollIntoView({ block: 'nearest' });
  }

  // ----- markup: marks on the plan, read into proposed changes, kept or discarded by the person -----
  const MARKS = 'qpr-marks-' + D.job, GEO = m => JSON.stringify([m.path, m.rect, m.section, m.dir, m.spacing]);
  try { const k = JSON.parse(localStorage.getItem(MARKS) || 'null'); if (k && typeof k === 'object') for (const l in k) if (Array.isArray(k[l])) marks[l] = k[l].filter(m => m && (m.t === 'note' ? m.at && m.text : Array.isArray(m.pts) && m.pts.length > 1)); } catch (e) { /* nothing kept */ }
  const saveMarks = () => { try { localStorage.setItem(MARKS, JSON.stringify(marks)); } catch (e) { /* the marks last until the page closes */ } };
  const mine = () => marks[st.level] || [];
  function setMarks(list) { past.push([st.level, mine()]); if (past.length > 60) past.shift(); marks[st.level] = list; saveMarks(); drawMarks(); setView(); drawTools(); }
  // Marks used by a change come back when it is undone.
  function restore(list) { for (const s of list) if (s && s.marks) { const l = s.marks.level, have = new Set((marks[l] || []).map(m => JSON.stringify(m))); marks[l] = [...s.marks.list.filter(m => !have.has(JSON.stringify(m))), ...(marks[l] || [])]; } past = []; saveMarks(); }
  function markShape(m) {
    if (m.t !== 'note') return sv('path', { class: 'pen', d: 'M' + m.pts.map(p => p[0].toFixed(0) + ' ' + p[1].toFixed(0)).join('L') });
    return sv('g', { class: 'note' }, [sv('circle', { cx: m.at[0], cy: m.at[1], r: 40 }), sv('text', { x: m.at[0], y: m.at[1] }, [document.createTextNode(m.text)])]);
  }
  function drawMarks() { gMark.textContent = ''; gMark.setAttribute('opacity', prop ? .4 : 1); mine().forEach(m => gMark.append(markShape(m))); }
  const spot = e => { const b = svg.getBoundingClientRect(); return [vb[0] + (e.clientX - b.left) / b.width * vb[2], vb[1] + (e.clientY - b.top) / b.height * vb[3]]; };
  const markable = () => st.marking && !prop && !busy;
  // One finger, a pen or the mouse draws; a second finger stops the stroke and moves the plan. Once a pen
  // has been used, fingers only move the plan, so a resting hand leaves no marks.
  function markDown(e) {
    if (!markable()) return false; if (e.pointerType === 'pen') sawPen = true;
    if (stroke) { if (e.pointerType === 'touch' && stroke.type === 'touch') { pts.set(stroke.id, stroke.at); stroke.line.remove(); stroke = null; multi = true; dragged = 99; } return false; }
    if (pts.size || (e.pointerType === 'mouse' && e.button !== 0) || (e.pointerType === 'touch' && sawPen)) return false;
    e.preventDefault(); const p = spot(e); stroke = { id: e.pointerId, type: e.pointerType, at: [e.clientX, e.clientY], from: [e.clientX, e.clientY], pts: [p], far: 0, line: sv('path', { class: 'pen' }), before: mine(), rubbed: false }; try { svg.setPointerCapture(e.pointerId); } catch (x) { /* the pointer has already gone */ }
    if (st.tool === 'pen') gMark.append(stroke.line); if (st.tool === 'rub') rub(p); return true;
  }
  function rub(p) { const r = 14 * vb[2] / (svg.clientWidth || 800), left = mine().filter(m => m.t === 'note' ? Math.hypot(m.at[0] - p[0], m.at[1] - p[1]) > 1.6 * r : !m.pts.some((q, i) => i ? segment(p, m.pts[i - 1], q) < r : Math.hypot(q[0] - p[0], q[1] - p[1]) < r)); if (left.length !== mine().length) { marks[st.level] = left; stroke.rubbed = true; drawMarks(); setView(); } }
  const segment = (p, a, b) => { const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)) : 0; return Math.hypot(a[0] + (b[0] - a[0]) * t - p[0], a[1] + (b[1] - a[1]) * t - p[1]); };
  function markMove(e) {
    if (!stroke || e.pointerId !== stroke.id) return false;
    for (const c of e.getCoalescedEvents ? [...e.getCoalescedEvents(), e] : [e]) {
      if (Math.hypot(c.clientX - stroke.at[0], c.clientY - stroke.at[1]) < 1.2) continue;
      stroke.far = Math.max(stroke.far, Math.hypot(c.clientX - stroke.from[0], c.clientY - stroke.from[1])); stroke.at = [c.clientX, c.clientY]; const p = spot(c); stroke.pts.push(p); if (st.tool === 'rub') rub(p);
    }
    if (st.tool === 'pen') stroke.line.setAttribute('d', 'M' + stroke.pts.map(p => p[0].toFixed(0) + ' ' + p[1].toFixed(0)).join('L')); return true;
  }
  function markUp(e) {
    if (multi && pts.size <= 1) multi = false; if (!stroke || e.pointerId !== stroke.id) return; const s = stroke; stroke = null; s.line.remove();
    if (s.rubbed) { const left = mine(); marks[st.level] = s.before; setMarks(left); return; }
    if (e.type === 'pointercancel') return;
    if (st.tool === 'pen' && s.far > 3) setMarks([...mine(), { t: 'pen', pts: s.pts.map(p => [Math.round(p[0]), Math.round(p[1])]) }]);
    if (st.tool === 'note' && s.far < 10) { const p = s.pts[0], r = 26 * vb[2] / (svg.clientWidth || 800), i = mine().findIndex(m => m.t === 'note' && Math.hypot(m.at[0] - p[0], m.at[1] - p[1]) < r); noting = { i, at: i < 0 ? p.map(Math.round) : mine()[i].at, text: i < 0 ? '' : mine()[i].text }; drawTools(); }
  }
  const tool = (text, on, press, more) => el('button', { type: 'button', cls: 'sbtn', text, 'aria-pressed': press === undefined ? null : String(press), onclick: on, ...more });
  function drawTools() {
    const box = $('#marktools'); box.hidden = !(st.marking || prop); box.textContent = ''; if (box.hidden) return; const n = mine().length;
    if (busy) { box.append(el('div', { role: 'status' }, [el('span', { cls: 'say', id: 'marksay', text: 'Claude is reading your marks…' }), tool('Stop', () => { if (busy) busy.abort(); })])); return; }
    if (prop) {
      const good = prop.built.rows.filter(r => r.ok && !r.off).length;
      box.append(el('div', { role: 'status' }, [el('span', { cls: 'say', text: good ? good + (good === 1 ? ' change' : ' changes') + ' proposed, in green' : 'Nothing to change yet' }), good && !prop.fault ? tool('Keep', keepChanges, undefined, { cls: 'sbtn main' }) : null, tool(good ? 'Discard' : 'Back to marks', discard), window.innerWidth < 900 ? tool('Details', () => $('#side').scrollIntoView({ block: 'start', behavior: 'smooth' })) : null])); return;
    }
    if (noting) {
      const inp = el('input', { type: 'text', value: noting.text, maxlength: '200', placeholder: 'For example 203x203x46 UC', 'aria-label': 'Note', autocomplete: 'off' }), done = e => { e.preventDefault(); const t = inp.value.trim(), q = noting, list = mine().slice(); noting = null; if (q.i >= 0) list.splice(q.i, 1); if (t) list.push({ t: 'note', at: q.at, text: t }); setMarks(list); };
      box.append(el('form', { onsubmit: done }, [inp, el('button', { type: 'submit', cls: 'sbtn main', text: 'Add note' }), tool('Cancel', () => { noting = null; drawTools(); })])); inp.focus(); return;
    }
    const pick = t => () => { st.tool = t; drawTools(); };
    if (tell) box.append(el('div', { role: 'status' }, [el('span', { cls: 'say', text: tell })]));
    box.append(el('div', { role: 'toolbar', 'aria-label': 'Markup tools' }, [tool('Pen', pick('pen'), st.tool === 'pen'), tool('Note', pick('note'), st.tool === 'note'), tool('Rub out', pick('rub'), st.tool === 'rub'),
      tool('Undo mark', () => { const p = past.pop(); if (!p) return; marks[p[0]] = p[1]; saveMarks(); if (p[0] !== st.level) st.level = p[0]; render(); }, undefined, { disabled: !past.length }), tool('Clear', () => setMarks([]), undefined, { disabled: !n }), tool('Update drawing', readMarks, undefined, { cls: 'sbtn main', disabled: !n })]));
  }
  // The marked part of the plan as a picture, for handwriting and context. It holds the plan, not the title block.
  async function picture(list) {
    const pts = list.flatMap(m => m.t === 'note' ? [m.at] : m.pts), b = K.boxOf(pts), c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], w = Math.max(5000, b[2] - b[0] + 2600), h = Math.max(4000, b[3] - b[1] + 2600), a = [c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2].map(Math.round), k = 1540 / Math.max(w, h), W = Math.round(w * k), H = Math.round(h * k), fs = 17 / k;
    const plans = D.plans[st.level] || {}, arch = planGroup(st.level, plans.proposed ? 'proposed' : 'existing').cloneNode(true), mem = sv('g'), ink = sv('g'); arch.setAttribute('class', 'arch'); mem.setAttribute('class', 'mem');
    D.members.filter(m => m.level === st.level).forEach(m => mem.append(memberShape(m))); mem.querySelectorAll('text').forEach(t => { t.setAttribute('font-size', fs); t.setAttribute('stroke-width', fs * .3); t.setAttribute('dy', -fs * .75); }); mem.querySelectorAll('.hit').forEach(x => x.remove());
    // numbers stand just off the start of each mark; a run of handwriting is numbered once
    const small = list.map(m => { const q = m.t === 'pen' && K.boxOf(m.pts); return q && Math.max(q[2] - q[0], q[3] - q[1]) < 700 ? q : null; }), runs = i => i && small[i] && small[i - 1] && Math.max(small[i][0] - small[i - 1][2], small[i - 1][0] - small[i][2], small[i][1] - small[i - 1][3], small[i - 1][1] - small[i][3]) < 350;
    list.forEach((m, i) => { ink.append(markShape(m)); if (m.t === 'note') { const t = ink.lastChild.lastChild; t.setAttribute('font-size', fs * 1.1); t.setAttribute('stroke-width', fs * .3); t.setAttribute('dx', fs * .8); t.setAttribute('dy', fs * .35); ink.lastChild.firstChild.setAttribute('r', fs * .4); return; } if (runs(i)) return; const z = K.boxOf(m.pts), o = m.pts[0], u = [o[0] - (z[0] + z[2]) / 2, o[1] - (z[1] + z[3]) / 2], ul = Math.hypot(...u) || 1, p = [o[0] + u[0] / ul * fs * 1.1, o[1] + u[1] / ul * fs * 1.1]; ink.append(sv('circle', { cx: p[0], cy: p[1], r: fs * .62, fill: '#1257B8' }), sv('text', { x: p[0], y: p[1], dy: fs * .3, 'font-size': fs * .85, fill: '#fff', 'text-anchor': 'middle' }, [document.createTextNode(i + 1)])); });
    const css = '*{font-family:Segoe UI,Arial,sans-serif}.arch path{vector-effect:non-scaling-stroke}.arch text{fill:#55616D;text-anchor:middle;dominant-baseline:central}.mem text{font-weight:600;text-anchor:middle;paint-order:stroke;stroke:#fff}.pen{fill:none;stroke:#D4380D;stroke-width:4;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}.note circle{fill:#D4380D}.note text{fill:#A82A08;font-weight:600;paint-order:stroke;stroke:#fff}';
    const s = sv('svg', { xmlns: NS, width: W, height: H, viewBox: [a[0], a[1], w, h].join(' ') }, [sv('style', null, [document.createTextNode(css)]), arch, mem, ink]), img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('no picture')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(s)); });
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H); return { image: cv.toDataURL('image/jpeg', .85).split(',')[1], imageArea: a };
  }
  async function asked(list) { const p = await picture(list).catch(() => ({})); return { ...K.request(D, D.members, st.level, list), ...p }; }
  async function readMarks() {
    const list = mine(), url = window.qprConfig && window.qprConfig.markupUrl; if (!list.length) return; tell = ''; noting = null; let answer = null, why = '';
    if (url && token) {
      const stop = busy = new AbortController(), t0 = Date.now(), limit = setTimeout(() => stop.abort('slow'), 200000), tick = setInterval(() => { const s = $('#marksay'); if (s) s.textContent = 'Claude is reading your marks… ' + Math.round((Date.now() - t0) / 1000) + ' s'; }, 1000); drawTools();
      try {
        const res = await fetch(url, { method: 'POST', signal: stop.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await token() }, body: JSON.stringify(await asked(list)) }), out = await res.json().catch(() => ({}));
        if (res.ok && out.ok) answer = { ...out, source: 'claude' }; else why = res.status === 404 ? 'the markup service is not switched on yet' : (out.error || 'error ' + res.status).replace(/\.$/, '');
      } catch (e) { why = stop.signal.aborted ? (stop.signal.reason === 'slow' ? 'it took too long' : 'stopped') : 'it could not be reached'; }
      clearTimeout(limit); clearInterval(tick); busy = null; if (why === 'stopped') { drawTools(); return; }
    }
    propose(answer || { ...K.read(D, D.members, st.level, list), source: 'device', why }, list);
  }
  function propose(answer, list) { prop = { level: st.level, answer, list, on: answer.changes.map(() => true) }; st.sel = null; st.edit = null; refit(); render(); }
  // Works the switched-on changes through the drawing and a copy of the calculations.
  function refit() {
    prop.built = K.build(D, D.members, prop.level, prop.answer.changes, prop.on); prop.fault = ''; prop.say = []; prop.text = now().text; prop.links = { ...now().links }; prop.solved = solved;
    if (now().text) try { const d = C.parse(now().text); prop.say = K.carry(D, D.members, prop.built.members, d, prop.links); prop.text = C.write(d); prop.solved = C.solve(C.itemsOf(d)); } catch (e) { prop.fault = e.message; }
    const was = new Map(D.members.map(m => [m.id, GEO(m)])); prop.ids = new Set(prop.built.members.filter(m => was.get(m.id) !== GEO(m)).map(m => m.id));
  }
  const shown = () => prop ? prop.built.members : D.members;
  const isChange = m => prop ? prop.ids.has(m.id) : D.members !== D.drawn && st.mine && !D.drawn.some(o => o.id === m.id && GEO(o) === GEO(m));
  // Where things were: before this proposal, or on the issued drawing.
  function changed() { const a = prop ? D.members : D.members !== D.drawn && st.mine ? D.drawn : null; if (!a) return null; const b = new Map(shown().map(m => [m.id, m])); return { gone: a.filter(m => { const n = b.get(m.id); return !n || JSON.stringify([m.path, m.rect]) !== JSON.stringify([n.path, n.rect]); }) }; }
  function ghost(m) { if (m.kind === 'joists') return sv('rect', { x: m.rect[0], y: m.rect[1], width: m.rect[2] - m.rect[0], height: m.rect[3] - m.rect[1], 'stroke-opacity': .5 }); if (M.isUpright(m)) return sv('rect', { x: m.path[0][0] - 90, y: m.path[0][1] - 90, width: 180, height: 180 }); return sv('path', { d: 'M' + m.path.map(p => p[0] + ' ' + p[1]).join('L') }); }
  function discard() { prop = null; st.marking = true; render(); }
  function keepChanges() {
    const rows = prop.built.rows.filter(r => r.ok && !r.off), used = new Set(rows.flatMap(r => r.c.marks || [])), l = prop.level, list = prop.list;
    steps.push({ text: prop.text, links: prop.links, what: rows.length === 1 ? 'markup, ' + rows[0].title.charAt(0).toLowerCase() + rows[0].title.slice(1) : rows.length + ' changes from markup', made: now().made, members: prop.built.members, marks: { level: l, list: list.filter((m, i) => used.has(i + 1)) } });
    marks[l] = list.filter((m, i) => !used.has(i + 1)); past = []; saveMarks(); prop = null; keep(); work(); notice = ''; st.level = l; st.sel = (rows.flatMap(r => r.ids).find(id => byId.has(id))) || null; st.tab = st.sel ? 'member' : 'checks'; tell = marks[l].length ? 'Kept. The marks still here were not used.' : 'Kept.'; render();
  }
  const bullets = list => el('ul', null, list.map(t => el('li', { text: t })));
  function proposalPanel(box) {
    const a = prop.answer, b = prop.built, good = b.rows.filter(r => r.ok && !r.off);
    box.append(el('p', { cls: a.why ? 'err' : 'muted', text: a.source === 'claude' ? 'Read by Claude. Check each change before you keep it.' : (a.why ? 'Claude didn’t read these marks: ' + a.why + '. ' : '') + 'Read on this device, without AI: lines between supports, crosses, arrows and typed sizes only.' }), ...(a.summary ? [el('p', { text: a.summary })] : []));
    b.rows.forEach((r, i) => box.append(el('label', { cls: 'change' + (r.off ? ' off' : r.ok ? '' : ' no') }, [!r.ok && !r.off ? el('i') : el('input', { type: 'checkbox', checked: prop.on[i], onchange: e => { prop.on[i] = e.target.checked; refit(); render(); } }), el('b', { text: r.title }), r.c.reason ? el('span', { text: r.c.reason }) : null, r.error ? el('span', { cls: 'err', text: 'Not possible: ' + r.error }) : null, ...(r.off ? [] : r.warn.map(w => el('span', { cls: 'warn', text: w })))])));
    a.questions.forEach(q => box.append(el('div', { cls: 'finding check' }, [el('b', { text: q.text }), el('span', { text: 'Discard, add a note by the mark to answer, then press Update drawing again.' })])));
    if (a.unread.length) box.append(el('div', null, [el('h3', { text: 'Not acted on' }), bullets(a.unread.map(u => u.text))]));
    if (prop.fault) box.append(el('p', { cls: 'err', role: 'alert', text: 'The calculations can’t follow this: ' + prop.fault + '. Switch off the change that causes it.' }));
    if (b.also.length) box.append(el('div', null, [el('h3', { text: 'Moves with it' }), bullets(b.also)]));
    if (b.loose.length) box.append(el('div', { cls: 'finding check' }, [el('b', { text: 'Left without support' }), ...b.loose.map(t => el('span', { text: t + '.' }))]));
    const names = new Map(b.members.map(m => [String(prop.links[m.id] || ''), m.mark])), moved = [...prop.solved].map(([id, r]) => ({ name: names.get(id) || r.name, a: solved.get(id), b: r, id })).filter(x => x.b.error ? !(x.a && x.a.error) : x.b.use !== null && (!x.a || Math.abs((x.a.use || 0) - x.b.use) > .005));
    if (moved.length) box.append(el('div', null, [el('h3', { text: 'What it does to the quick checks' }), b.loose.length ? el('p', { cls: 'warn', text: 'These figures leave out the load from anything left without support, so they can look better than they are.' }) : null, el('table', null, [el('tbody', null, moved.map(x => el('tr', null, [el('td', { text: x.name }), el('td', { cls: 'r' + (x.b.use > 1 ? ' over' : '') }, x.b.error ? ['can’t be worked out'] : [(x.a && x.a.use !== null && x.a.use !== undefined ? pct(x.a.use) : 'new') + ' → ', el('b', { text: pct(x.b.use) })])])))])]));
    if (prop.say.length) box.append(el('div', null, [el('h3', { text: 'Loads to look at' }), bullets(prop.say.map(t => t + '.'))]));
    box.append(el('div', { cls: 'ctl' }, [good.length && !prop.fault ? el('button', { type: 'button', cls: 'sbtn main', text: good.length === 1 ? 'Keep this change' : 'Keep ' + good.length + ' changes', onclick: keepChanges }) : null, el('button', { type: 'button', cls: 'sbtn', text: good.length ? 'Discard' : 'Back to marks', onclick: discard })]), el('p', { cls: 'muted', text: 'Kept changes stay on this device and can be undone. The issued drawing and the job folder are not touched.' }));
  }

  // ----- controls -----
  function select(id, show) {
    if (id !== st.sel) { st.edit = null; notice = ''; }
    st.sel = id;
    if (id) { st.tab = 'member'; const m = byId.get(id); if (show && m.level !== st.level) st.level = m.level; }
    render();
    if (show && window.innerWidth < 900) $('#work').scrollIntoView({ block: 'start' });
  }
  function render() {
    const wide = window.innerWidth >= 900; if (!wide && st.mode === 'split') st.mode = 'plan';
    $('#plan').hidden = st.mode === '3d'; $('#three').hidden = st.mode === 'plan';
    all('#modes button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === st.mode)));
    all('#states button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.state === st.state)); const p = D.plans[st.level] || {}; b.disabled = b.dataset.state === 'changes' ? !(p.existing && p.proposed) : !p[b.dataset.state]; });
    all('#levels button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.level === st.level)));
    all('#toggles label').forEach(l => { const k = l.dataset.key; l.querySelector('input').checked = st[k]; l.hidden = (k === 'mine' && D.members === D.drawn) || (['issued'].includes(k) && st.mode === '3d') || (['walls', 'all'].includes(k) && st.mode === 'plan'); });
    $('#cad').disabled = !!(prop || busy); $('#markup').setAttribute('aria-pressed', String(st.marking)); $('#plan').classList.toggle('marking', st.marking && !prop); drawTools();
    drawPlan(); draw3d(); drawPanel();
    if (st.mode !== '3d' && !vb) fit(EXT, .06);
  }
  $('#cad').addEventListener('click', () => { if (busy || prop) return; st.tab = 'cad'; st.marking = false; made = ''; render(); if (window.innerWidth < 900) $('#side').scrollIntoView({ block: 'start' }); });
  $('#markup').addEventListener('click', () => { if (busy) return; if (prop) { discard(); return; } st.marking = !st.marking; tell = noting = ''; if (st.marking) st.mode = 'plan'; render(); if (st.marking && window.innerWidth < 900) $('#plan').scrollIntoView({ block: 'end' }); });
  D.levels.forEach(L => $('#levels').append(el('button', { type: 'button', 'data-level': L.id, text: L.name, onclick: () => { if (busy) return; st.level = L.id; noting = null; tell = ''; render(); } })));
  [['structure', 'Structure'], ['joists', 'Joists'], ['marks', 'Marks'], ['issued', 'Issued drawing'], ['walls', 'Walls'], ['all', 'All levels'], ['mine', 'My changes']].forEach(([k, t]) => $('#toggles').append(el('label', { 'data-key': k }, [el('input', { type: 'checkbox', onchange: e => { st[k] = e.target.checked; render(); } }), t])));
  all('#modes button').forEach(b => b.addEventListener('click', () => { st.mode = b.dataset.mode; render(); }));
  all('#states button').forEach(b => b.addEventListener('click', () => { st.state = b.dataset.state; render(); }));
  all('.tabs button').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.tab; drawPanel(); }));
  all('[data-z]').forEach(b => b.addEventListener('click', () => { const r = svg.getBoundingClientRect(); if (b.dataset.z === 'fit') { moved = false; fit(EXT, .06); } else zoomAt(b.dataset.z === 'in' ? .75 : 1.33, r.left + r.width / 2, r.top + r.height / 2); }));
  all('[data-c]').forEach(b => b.addEventListener('click', () => { if (!three) return; const c = b.dataset.c; if (c === 'in' || c === 'out') three.zoom(c === 'in' ? .8 : 1.25); else three.look(LOOK[c]); }));
  let was = 0; new ResizeObserver(() => { const w = svg.clientWidth; if (!w || !vb || Math.abs(w - was) <= 4) return; was = w; if (!moved) { fit(EXT, .06); return; } const h = vb[2] * svg.clientHeight / w; vb = [vb[0], vb[1] + (vb[3] - h) / 2, vb[2], h]; setView(); }).observe($('#plan'));
  window.qprDesignTest = { state: st, select, render, members: D.members, solved: () => solved, asked: () => asked(mine()), propose: a => propose({ ...a, source: 'claude' }, mine()), proposal: () => prop, marks: () => marks, file: () => C.write(doc), screenOf: p => three && three.screenOf(p) };
  render();
})();
