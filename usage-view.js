// How the Usage page (usage.js) and the page behind a share link (stats.js) draw their figures.
(function () {
  'use strict';
  const U = window.qprUsage;
  function el(tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') e.textContent = v; else if (k === 'cls') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(c => c && e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }

  const day = (iso, year) => iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: year ? 'numeric' : undefined, timeZone: 'UTC' }) : '';
  const r1 = x => x == null ? '–' : String(Math.round(x * 10) / 10);
  const n = (k, one, many) => k + ' ' + (k === 1 ? one : many);
  const table = (head, rows) => el('div', { cls: 'tbl' }, [el('table', null, [
    el('thead', null, [el('tr', null, head.map(h => el('th', { scope: 'col', cls: h[1] ? 'r' : null, text: h[0] })))]),
    el('tbody', null, rows)])]);
  const tile = (k, v, d) => el('div', { cls: 'tile' }, [el('span', { cls: 'k', text: k }), el('span', { cls: 'v', text: v }), el('span', { cls: 'd', text: d })]);

  // ----- columns, one series: bars [{ label, value, tip: [lines] }] -----
  function columns(bars, name, top) {
    const W = 960, H = 210, L = 34, B = 24, T0 = 18, SVG = 'http://www.w3.org/2000/svg';
    const s = (tag, a, text) => { const e = document.createElementNS(SVG, tag); for (const k in a) e.setAttribute(k, a[k]); if (text !== undefined) e.textContent = text; return e; };
    const max = Math.max(top || 0, ...bars.map(b => b.value || 0), 1);
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(x => max / x <= 4) || 1000, high = Math.ceil(max / step) * step;
    const y = v => T0 + (H - T0 - B) * (1 - v / high), w = (W - L) / bars.length, bw = Math.min(44, w * 0.62);
    const box = el('div', { cls: 'chartbox' }), svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'group', 'aria-label': name });
    for (let v = 0; v <= high; v += step) { svg.append(s('line', { x1: L, x2: W, y1: y(v), y2: y(v), stroke: v ? '#E3E7EB' : '#8D99A5' }), s('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: '#55616D' }, v)); }
    const tip = el('div', { cls: 'tip', hidden: true });
    bars.forEach((b, i) => {
      const cx = L + w * (i + 0.5), h = y(0) - y(b.value || 0), g = s('g', { class: 'bar', tabindex: 0, role: 'img', 'aria-label': b.tip.join(', ') });
      g.append(s('rect', { x: L + w * i, y: T0, width: w, height: H - T0 - B, fill: 'transparent' }));
      if (h > 0) { const q = Math.min(4, h); const m = s('path', { d: 'M' + (cx - bw / 2) + ' ' + y(0) + 'v' + -(h - q) + 'q0 ' + -q + ' ' + q + ' ' + -q + 'h' + (bw - 2 * q) + 'q' + q + ' 0 ' + q + ' ' + q + 'v' + (h - q) + 'z', fill: '#2a78d6' }); g.append(m); }
      if (i === bars.length - 1) g.append(s('text', { x: cx, y: y(b.value || 0) - 6, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 600, fill: '#16202A' }, r1(b.value)));
      svg.append(g, s('text', { x: cx, y: H - 6, 'text-anchor': 'middle', 'font-size': 12, fill: '#55616D' }, b.label));
      const show = () => { tip.textContent = ''; b.tip.forEach((t, k) => tip.append(k ? el('div', { text: t }) : el('b', { text: t }))); tip.hidden = false; const f = box.clientWidth / W; tip.style.left = Math.max(80, Math.min(box.clientWidth - 80, cx * f)) + 'px'; tip.style.top = (y(b.value || 0) * f - 8) + 'px'; };
      const hide = () => { tip.hidden = true; };
      g.addEventListener('mouseenter', show); g.addEventListener('mouseleave', hide); g.addEventListener('focus', show); g.addEventListener('blur', hide);
    });
    box.append(svg, tip);
    return box;
  }

  // ----- whether jobs take less time -----
  const WORDS = { less: ['Less than before', 'p-ok'], more: ['More than before', 'p-late'], same: ['No clear change', 'p-grey'], few: ['Too few jobs', 'p-grey'] };
  const pct = x => { const p = Math.round(x * 100) || 0; return (p > 0 ? '+' : '') + p + '%'; };
  const pill = v => el('span', { cls: 'pill ' + WORDS[v][1], text: WORDS[v][0] });
  const type = (t, i) => el('td', { style: 'white-space:nowrap' }, [el(i ? 'span' : 'b', { text: t })]);
  // One measure, a column for each year. rows: U.years(), or the same from a share link (without the
  // middle for hours per fee: only its change).
  function yearsTable(rows, k, thisYear) {
    const m = r => r.measures.find(x => x.k === k), years = rows.length ? m(rows[0]).years.map(y => y.year) : [];
    return table([['Jobs finished in']].concat(years.map(y => [y === thisYear ? y + ' so far' : y, 1]), [[years[0] + ' to ' + years[years.length - 1]]]), rows.map((r, i) => el('tr', null, [type(r.type, i)].concat(
      m(r).years.map((y, j) => el('td', { cls: 'r' }, [el('div', { text: y.median != null ? r1(y.median) : j === 0 && y.n ? 'start' : y.change != null ? pct(y.change) : '–' }), el('div', { cls: 'sub', text: n(y.n, 'job', 'jobs') })])),
      [el('td', null, [pill(m(r).verdict)])]))));
  }
  // Jobs finished before and since a date. rows: U.flat(U.compare()), or the same from a share link.
  function compareTable(rows) {
    const cell = x => el('td', null, [el('div', { text: (x.before != null && x.after != null ? r1(x.before) + ' → ' + r1(x.after) + (x.change == null || x.verdict === 'few' ? '' : ' (' + pct(x.change) + ')') : x.change == null || x.verdict === 'few' ? '–' : pct(x.change)) }), pill(x.verdict)]);
    return table([['Finished jobs'], ['Jobs, before → since', 1]].concat(U.MEASURES.map(m => [m.label])), rows.map((t, i) => el('tr', null, [type(t.type, i), el('td', { cls: 'r', text: t.before + ' → ' + t.after })].concat(t.measures.map(cell)))));
  }

  window.qprUsageView = { el, day, r1, n, table, tile, columns, yearsTable, compareTable };
})();
