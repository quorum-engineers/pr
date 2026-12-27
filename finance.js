// The Project finance page (managers only): for each project, the fee, what has been spent
// (salary + overhead) and what has been invoiced, over time; and who and what the money went on.
// Data layer: finance-api.js. The figures come from finance.json, which "Update figures" rebuilds.
(async function () {
  'use strict';
  const auth = window.qprAuth, T = window.qprTimesheets, F = window.qprFinance;
  const $ = s => document.querySelector(s);
  const SVG = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, kids) {
    const e = document.createElement(tag);
    return fill(e, attrs, kids);
  }
  function sv(tag, attrs, kids) { return fill(document.createElementNS(SVG, tag), attrs, kids); }
  function fill(e, attrs, kids) {
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') e.textContent = v; else if (k === 'cls') e.setAttribute('class', v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(c => c && e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }

  const r = await auth.init();
  if (r.redirecting) return;
  if (!r.signedIn) {
    if (r.error) $('#signerr').textContent = r.error;
    $('#signbtn').addEventListener('click', () => auth.signIn());
    $('#signin').hidden = false;
    return;
  }
  const graph = window.qprGraph.create({
    fetch: (url, opts) => window.fetch(url, opts),
    token: async () => { try { return await auth.token(); } catch (e) { if (e.code === 'not-signed-in') location.reload(); throw e; } }
  });
  const ts = T.create({ graph, config: window.qprConfig, now: () => new Date(), auth });
  $('#app').hidden = false;
  $('#signout').addEventListener('click', () => auth.signOut());

  // ----- formatting -----
  const gbp = x => '£' + Math.round(x).toLocaleString('en-GB');
  const gbpK = x => Math.abs(x) >= 1000 ? '£' + (Math.round(x / 100) / 10).toLocaleString('en-GB') + 'k' : '£' + Math.round(x);
  const pct = x => Math.round(x * 100) + '%';
  const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const hrs = x => (Math.round(x * 10) / 10).toLocaleString('en-GB') + ' h';

  // Colours (checked for colour-blind separation). The two lines, then the stacked columns.
  const C = { fee: '#16202A', spent: '#2a78d6', inv: '#eb6834', grid: '#E3E7EB', axis: '#55616D', other: '#B8C2CC' };
  const SLOTS = ['#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
  const ACT = { 'Design & calcs': '#1baf7a', 'Drafting': '#eda100', 'Drawings & calcs': '#e87ba4', 'Coordination': '#008300', 'Site & CDM': '#6250d6', 'Additional work': '#e34948' };
  const actColour = k => ACT[k] || C.other;
  const ACT_ORDER = ['Design & calcs', 'Drafting', 'Drawings & calcs', 'Coordination', 'Site & CDM', 'Additional work'];

  // ----- state -----
  let S = null, cache = null, rows = [], show = 'live', dir = 'All', sel = (location.hash || '').slice(1).toUpperCase() || '';

  function header() {
    const s = $('#stats'); s.textContent = '';
    if (!cache) return;
    const live = rows.filter(x => x.live);
    const over = live.filter(x => x.used > 1).length;
    const unbilled = live.reduce((a, x) => a + Math.max(0, x.spent - x.invoiced), 0);
    s.appendChild(el('div', null, [el('b', { text: String(live.length) }), el('span', { text: ' live projects' })]));
    s.appendChild(el('div', null, [el('b', { text: String(over) }), el('span', { text: ' over their fee' })]));
    s.appendChild(el('div', null, [el('b', { text: gbpK(unbilled) }), el('span', { text: ' spent, not yet invoiced' })]));
    const y = cache.years.map(x => x.year);
    $('#sub').textContent = 'Figures from ' + new Date(cache.updated).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + (cache.by ? ' by ' + cache.by : '') + ' · timesheets ' + y[0] + (y.length > 1 ? '–' + y[y.length - 1] : '');
  }

  // ----- the list -----
  function list() {
    const q = $('#q').value.trim().toLowerCase();
    let xs = rows.filter(x => (show === 'all' || x.live) && (dir === 'All' || x.director === dir));
    if (q) xs = xs.filter(x => (x.code + ' ' + x.name + ' ' + x.client).toLowerCase().includes(q));
    const by = $('#sort').value;
    const key = { used: x => x.used == null ? -1 : x.used, unbilled: x => x.spent - x.invoiced, spent: x => x.spent, code: x => +x.code.slice(2) }[by];
    xs.sort((a, b) => key(b) - key(a));
    $('#listlabel').textContent = xs.length + (xs.length === 1 ? ' project' : ' projects');
    const box = $('#list'); const keepTop = box.scrollTop; box.textContent = '';
    xs.slice(0, 200).forEach(x => {
      const top = Math.max(x.fee || 0, x.spent, x.invoiced) || 1;
      const meter = el('div', { cls: 'meter', 'aria-hidden': 'true' }, [
        el('div', { cls: 'sp' + (x.fee && x.spent > x.fee ? ' over' : ''), style: 'width:' + (100 * x.spent / top) + '%' }),
        x.invoiced ? el('div', { cls: 'iv', style: 'left:' + (100 * x.invoiced / top) + '%' }) : null
      ]);
      const b = el('button', { cls: 'item', type: 'button', 'aria-current': x.code === sel ? 'true' : 'false', onclick: () => pick(x.code) }, [
        el('div', { cls: 'row' }, [el('span', null, [el('span', { cls: 'num', text: x.code }), ' ' + x.name]), x.director ? el('span', { cls: 'pill p-grey', text: x.director }) : null]),
        meter,
        el('div', { cls: 'money', text: (x.fee ? gbpK(x.spent) + ' of ' + gbpK(x.fee) + ' fee (' + pct(x.used) + ')' : gbpK(x.spent) + ' spent · no fee on the job list') + ' · invoiced ' + gbpK(x.invoiced) })
      ]);
      box.appendChild(b);
    });
    if (xs.length > 200) box.appendChild(el('div', { cls: 'muted', text: 'Showing the first 200. Search to find others.' }));
    if (!xs.length) box.appendChild(el('div', { cls: 'empty', text: 'No projects match.' }));
    sizeList(keepTop);
  }
  // As on Fee proposals: the list fills the window's height, stays in view and scrolls on its own.
  // When the window is too narrow for two columns, it shows about four projects and scrolls.
  function sizeList(keepTop) {
    const l = $('#list'), nav = l.parentElement, main = $('#card');
    const it = l.querySelectorAll('.item'), n = it.length;
    const stacked = main.offsetTop > nav.offsetTop + 10;
    nav.classList.toggle('side', !stacked);
    if (stacked) {
      if (n > 4) { const r0 = it[0].getBoundingClientRect(), r3 = it[3].getBoundingClientRect(); l.style.maxHeight = Math.round(r3.top - r0.top + r3.height * 0.55) + 'px'; }
      else l.style.maxHeight = '';
    } else {
      // Sized for where it sits once the page is scrolled and the panel sticks to the top, because
      // the project beside it is long.
      const inNav = l.getBoundingClientRect().top - nav.getBoundingClientRect().top;
      l.style.maxHeight = Math.max(160, Math.floor(window.innerHeight - 16 - inNav - 16)) + 'px';
    }
    if (keepTop != null) l.scrollTop = keepTop;
    $('#listhint').textContent = l.scrollHeight > l.clientHeight + 4 ? 'scroll for more' : '';
  }
  function directors() {
    const box = $('#dirs'); box.textContent = '';
    const names = [...new Set(rows.filter(x => x.live && x.director).map(x => x.director))].sort();
    ['All'].concat(names).forEach(n => box.appendChild(el('button', { cls: 'chip', type: 'button', 'aria-pressed': n === dir ? 'true' : 'false', text: n, onclick: () => { dir = n; directors(); list(); } })));
  }
  function pick(code) { sel = code; history.replaceState(null, '', '#' + code); list(); card(); }

  // ----- the project -----
  function tile(k, v, d, colour) {
    return el('div', { cls: 'tile' }, [el('div', { cls: 'k', text: k }), el('div', { cls: 'v' }, [colour ? el('span', { cls: 'sw', style: 'background:' + colour }) : null, v]), d ? el('div', { cls: 'd', text: d }) : null]);
  }
  function card() {
    const m = $('#card'); m.textContent = '';
    const v = sel && F.projectView(cache, sel, new Date());
    if (!v) { m.appendChild(el('div', { cls: 'empty', text: sel ? sel + ' has no hours or invoices in these years.' : 'Choose a project.' })); return; }
    const pills = [v.status ? el('span', { cls: 'pill ' + (v.live ? 'p-draft' : 'p-grey'), text: v.status }) : null, v.type ? el('span', { cls: 'pill p-grey', text: v.type }) : null, v.director ? el('span', { cls: 'pill p-grey', text: 'Director: ' + v.director }) : null, v.client ? el('span', { cls: 'pill p-grey', text: v.client }) : null].filter(Boolean);
    m.appendChild(el('section', null, [el('div', { cls: 'num', text: v.code }), el('h1', { text: v.name || v.code }), el('div', { cls: 'btns', style: 'gap:8px' }, pills)]));

    const gap = v.spentTotal - v.invoicedTotal;
    m.appendChild(el('div', { cls: 'tiles' }, [
      tile('Fee', v.fee ? gbp(v.fee) : 'Not on the job list', v.fee ? 'Quoted, Master Job List' : 'Add it under "Quoted"'),
      tile('Spent (salary + overhead)', gbp(v.spentTotal), (v.fee ? pct(v.spentTotal / v.fee) + ' of the fee · ' : '') + hrs(v.hours), C.spent),
      tile('Invoiced', gbp(v.invoicedTotal), (v.fee ? pct(v.invoicedTotal / v.fee) + ' of the fee · ' : '') + v.invoices.length + (v.invoices.length === 1 ? ' invoice' : ' invoices'), C.inv),
      tile(gap >= 0 ? 'Spent, not yet invoiced' : 'Invoiced ahead of spend', gbp(Math.abs(gap)), gap >= 0 ? 'Work Quorum is funding' : 'Cash in hand'),
      v.fee ? tile(v.fee >= v.spentTotal ? 'Fee left' : 'Over the fee by', gbp(Math.abs(v.fee - v.spentTotal)), v.fee >= v.spentTotal ? 'Before the fee is used up' : 'Consider an additional fee') : null
    ].filter(Boolean)));

    const msg = verdict(v);
    if (msg) m.appendChild(el('div', { cls: 'callout' + (msg.bad ? ' bad' : ''), text: msg.text }));

    const box = el('div', { cls: 'chartbox' });
    m.appendChild(el('section', null, [el('h2', { cls: 'label', text: 'Fee, spend and invoices over time' }), legend(), box]));
    drawChart(box, v);
    m.appendChild(tables(v));
  }
  function verdict(v) {
    if (!v.fee) return null;
    if (v.spentTotal > v.fee) return { bad: true, text: 'Spend is ' + pct(v.spentTotal / v.fee - 1) + ' over the fee.' + (v.live ? ' The extra time may be an additional fee to claim.' : '') };
    if (v.runsOut && v.runsOut - v.now < 104 * 7 * 864e5) return { bad: v.runsOut - v.now < 8 * 7 * 864e5, text: 'At the last eight weeks’ rate (' + gbp(v.burn) + ' a week) the fee will be used up around ' + day(v.runsOut) + '.' };
    return null;
  }
  function legend() {
    const k = (colour, text, dash) => el('span', { cls: 'k' }, [el('i', { style: 'border-top-color:' + colour + (dash ? ';border-top-style:dashed' : '') }), text]);
    return el('div', { cls: 'legend' }, [k(C.fee, 'Fee', true), k(C.spent, 'Spent, cumulative'), k(C.inv, 'Invoiced, cumulative'), k(C.spent, 'Projection at the recent rate', true)]);
  }

  // The chart: time across, £ up. Two stacked columns on the right on the same £ scale.
  function drawChart(box, v) {
    const W = Math.max(320, box.clientWidth || 700), wide = W >= 620;
    const H = 360, padL = 58, padT = 16, padB = 32, colsW = wide ? 250 : 0, padR = 16 + colsW;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const tEndProj = v.runsOut && v.runsOut - v.now < 26 * 7 * 864e5 ? v.runsOut : 0;
    const t0 = v.t0, t1 = Math.max(v.t1, tEndProj || 0);
    const ymax = niceMax(Math.max(v.fee || 0, v.spentTotal, v.invoicedTotal, 1) * 1.08);
    const X = t => padL + (t1 === t0 ? 0 : (t - t0) / (t1 - t0) * plotW), Y = y => padT + plotH - y / ymax * plotH;
    const svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Fee ' + (v.fee ? gbp(v.fee) : 'not set') + ', spent ' + gbp(v.spentTotal) + ', invoiced ' + gbp(v.invoicedTotal) + '. Figures are in the tables below.' });
    // grid and £ axis
    const step = ymax / 4;
    for (let i = 0; i <= 4; i++) {
      const y = Y(i * step);
      svg.appendChild(sv('line', { x1: padL, x2: padL + plotW, y1: y, y2: y, stroke: i ? C.grid : '#8D99A5', 'stroke-width': 1 }));
      svg.appendChild(sv('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', 'font-size': 11.5, fill: C.axis, text: gbpK(i * step) }));
    }
    // month ticks
    const months = monthTicks(t0, t1, plotW);
    for (const m of months) {
      const x = X(m.t);
      svg.appendChild(sv('line', { x1: x, x2: x, y1: padT + plotH, y2: padT + plotH + 4, stroke: '#8D99A5' }));
      svg.appendChild(sv('text', { x, y: H - 10, 'text-anchor': 'middle', 'font-size': 11.5, fill: C.axis, text: m.label }));
    }
    // today
    if (v.now >= t0 && v.now <= t1) {
      svg.appendChild(sv('line', { x1: X(v.now), x2: X(v.now), y1: padT, y2: padT + plotH, stroke: '#8D99A5', 'stroke-dasharray': '2 3' }));
      svg.appendChild(sv('text', { x: X(v.now) + 4, y: padT + 10, 'font-size': 11, fill: C.axis, text: 'Today' }));
    }
    // fee
    if (v.fee) {
      svg.appendChild(sv('line', { x1: padL, x2: padL + plotW, y1: Y(v.fee), y2: Y(v.fee), stroke: C.fee, 'stroke-width': 1.5, 'stroke-dasharray': '7 5' }));
      svg.appendChild(sv('text', { x: padL + 6, y: Y(v.fee) - 6, 'font-size': 12, 'font-weight': 600, fill: C.fee, text: 'Fee ' + gbpK(v.fee) }));
    }
    // spent: light area and line
    const sp = v.spent.map(([t, y]) => [X(Math.min(t, t1)), Y(y)]);
    svg.appendChild(sv('path', { d: 'M' + sp.map(p => p.join(',')).join('L') + 'L' + sp[sp.length - 1][0] + ',' + Y(0) + 'L' + sp[0][0] + ',' + Y(0) + 'Z', fill: C.spent, 'fill-opacity': 0.08 }));
    svg.appendChild(sv('path', { d: 'M' + sp.map(p => p.join(',')).join('L'), fill: 'none', stroke: C.spent, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    // projection
    if (tEndProj) svg.appendChild(sv('line', { x1: X(v.now), y1: Y(v.spentTotal), x2: X(tEndProj), y2: Y(v.fee), stroke: C.spent, 'stroke-width': 2, 'stroke-dasharray': '2 4', 'stroke-linecap': 'round' }));
    // invoiced: steps
    const iv = v.inv.map(([t, y]) => [X(Math.min(t, t1)), Y(y)]);
    svg.appendChild(sv('path', { d: 'M' + iv.map(p => p.join(',')).join('L'), fill: 'none', stroke: C.inv, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    // end labels
    const ends = [{ y: Y(v.spentTotal), text: gbpK(v.spentTotal) + ' spent', c: C.spent }, { y: Y(v.invoicedTotal), text: gbpK(v.invoicedTotal) + ' invoiced', c: C.inv }].sort((a, b) => a.y - b.y);
    if (ends[1].y - ends[0].y < 14) ends[1].y = ends[0].y + 14;
    const xe = X(Math.min(v.t1, t1));
    ends.forEach(e => { svg.appendChild(sv('circle', { cx: xe, cy: e.c === C.spent ? Y(v.spentTotal) : Y(v.invoicedTotal), r: 4, fill: e.c, stroke: '#fff', 'stroke-width': 2 })); });
    if (!wide) ends.forEach(e => svg.appendChild(sv('text', { x: xe - 8, y: e.y - 6, 'text-anchor': 'end', 'font-size': 12, 'font-weight': 600, fill: '#16202A', text: e.text })));

    // stacked columns: by person, by activity
    const tip = el('div', { cls: 'tip', hidden: true });
    const showTip = (html, x, y) => { tip.innerHTML = html; tip.hidden = false; const bw = box.clientWidth; const tw = tip.offsetWidth; tip.style.left = Math.min(Math.max(0, x + 12), bw - tw) + 'px'; tip.style.top = Math.max(0, y - 10) + 'px'; };
    const hideTip = () => { tip.hidden = true; };
    if (wide) {
      const people = groupTop(v.byPerson, 6, 'Others');
      const acts = v.byActivity.slice().sort((a, b) => idx(a.name) - idx(b.name));
      const colX = [padL + plotW + 34, padL + plotW + 34 + 118];
      // Without £ per person the blocks are still drawn to each person's share of the spend, but
      // labelled with hours only.
      const hTot = v.hours || 1;
      column(svg, colX[0], 'By person', people.map((p, i) => ({ name: p.name, cost: v.withCost ? p.cost : v.spentTotal * p.share, hours: p.hours, hoursOnly: !v.withCost, hoursShare: p.hours / hTot, c: p.name === 'Others' ? C.other : SLOTS[i % SLOTS.length] })), Y, showTip, hideTip, box);
      column(svg, colX[1], 'By activity', acts.map(a => ({ name: a.name, cost: a.cost, hours: a.hours, c: actColour(a.name) })), Y, showTip, hideTip, box);
    }

    // hover: crosshair with the three values
    const cross = sv('line', { y1: padT, y2: padT + plotH, stroke: '#16202A', 'stroke-width': 1, visibility: 'hidden' });
    const d1 = sv('circle', { r: 4.5, fill: C.spent, stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' }), d2 = sv('circle', { r: 4.5, fill: C.inv, stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' });
    const hit = sv('rect', { x: padL, y: padT, width: plotW, height: plotH, fill: 'transparent' });
    svg.append(cross, d1, d2, hit);
    const scale = () => box.clientWidth / W;
    hit.addEventListener('pointermove', e => {
      const rect = svg.getBoundingClientRect(), px = (e.clientX - rect.left) / scale();
      const t = Math.min(v.t1, Math.max(t0, t0 + (px - padL) / plotW * (t1 - t0)));
      const s = at(v.spent, t, false), i = at(v.inv, t, true), x = X(t);
      [cross].forEach(n => { n.setAttribute('x1', x); n.setAttribute('x2', x); n.setAttribute('visibility', 'visible'); });
      d1.setAttribute('cx', x); d1.setAttribute('cy', Y(s)); d1.setAttribute('visibility', 'visible');
      d2.setAttribute('cx', x); d2.setAttribute('cy', Y(i)); d2.setAttribute('visibility', 'visible');
      showTip('<b>' + day(t) + '</b><br>Spent ' + gbp(s) + '<br>Invoiced ' + gbp(i) + (v.fee ? '<br>Fee ' + gbp(v.fee) : '') + '<br>' + (s >= i ? 'Not yet invoiced ' + gbp(s - i) : 'Invoiced ahead ' + gbp(i - s)), x * scale(), Y(Math.max(s, i)) * scale());
    });
    hit.addEventListener('pointerleave', () => { [cross, d1, d2].forEach(n => n.setAttribute('visibility', 'hidden')); hideTip(); });
    box.append(svg, tip);
  }
  const idx = n => { const i = ACT_ORDER.indexOf(n); return i < 0 ? 99 : i; };
  function groupTop(xs, n, label) {
    if (xs.length <= n) return xs;
    const rest = xs.slice(n);
    return xs.slice(0, n).concat([{ name: label, cost: rest.reduce((a, x) => a + (x.cost || 0), 0), share: rest.reduce((a, x) => a + (x.share || 0), 0), hours: rest.reduce((a, x) => a + x.hours, 0), names: rest.map(x => x.name) }]);
  }
  // One tall column of stacked blocks from £0 up, with names beside the blocks that are tall enough.
  function column(svg, x, title, parts, Y, showTip, hideTip, box) {
    const w = 30, total = parts.reduce((a, p) => a + p.cost, 0);
    svg.appendChild(sv('text', { x: x + w / 2, y: Y(0) + 18, 'text-anchor': 'middle', 'font-size': 11.5, 'font-weight': 600, fill: '#3F4A55', text: title }));
    let acc = 0, lastLabel = Infinity;
    parts.filter(p => p.cost > 0).forEach(p => {
      const yTop = Y(acc + p.cost), yBot = Y(acc), h = Math.max(0, yBot - yTop - 2);
      const rect = sv('rect', { x, y: yTop + 1, width: w, height: Math.max(h, 0.5), rx: Math.min(4, h / 2), fill: p.c, tabindex: 0, 'aria-label': p.name + ': ' + (p.hoursOnly ? hrs(p.hours) + ', ' + pct(p.hoursShare) + ' of the hours' : gbp(p.cost) + ', ' + hrs(p.hours) + ', ' + pct(p.cost / total)) });
      const html = '<b>' + esc(p.name) + '</b><br>' + (p.hoursOnly ? hrs(p.hours) + '<br>' + pct(p.hoursShare) + ' of the hours' : gbp(p.cost) + ' · ' + hrs(p.hours) + '<br>' + pct(p.cost / total) + ' of the spend');
      const on = () => { const k = box.clientWidth / svg.viewBox.baseVal.width; showTip(html, (x + w) * k, yTop * k); };
      rect.addEventListener('pointerenter', on); rect.addEventListener('focus', on);
      rect.addEventListener('pointerleave', hideTip); rect.addEventListener('blur', hideTip);
      svg.appendChild(rect);
      const mid = (yTop + yBot) / 2;
      if (h >= 13 && lastLabel - mid >= 13) {
        svg.appendChild(sv('text', { x: x + w + 6, y: mid + 4, 'font-size': 11.5, fill: '#16202A', text: short(p.name, 13) + ' ' + (p.hoursOnly ? hrs(p.hours) : gbpK(p.cost)) }));
        lastLabel = mid;
      }
      acc += p.cost;
    });
  }
  const short = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function at(pts, t, step) {
    let y = 0;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][0] > t) {
        if (step || i === 0) return y;
        const [ta, ya] = pts[i - 1], [tb, yb] = pts[i];
        return ya + (yb - ya) * (t - ta) / (tb - ta || 1);
      }
      y = pts[i][1];
    }
    return y;
  }
  function niceMax(x) { const p = Math.pow(10, Math.floor(Math.log10(x))); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= x) return m * p; return 10 * p; }
  function monthTicks(t0, t1, w) {
    const out = [], d = new Date(t0);
    let y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1;
    const span = (t1 - t0) / (30.4 * 864e5), every = Math.max(1, Math.ceil(span / Math.max(2, Math.floor(w / 70))));
    for (; ; mo++) {
      if (mo > 11) { mo = 0; y++; }
      const t = Date.UTC(y, mo, 1);
      if (t > t1) break;
      if ((y * 12 + mo) % every) continue;
      const nm = new Date(t).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
      out.push({ t, label: mo === 0 || !out.length ? nm + ' ’' + String(y).slice(2) : nm });
    }
    return out;
  }

  // The figures as tables: the table view of the chart.
  function tables(v) {
    const tbl = (head, body, foot) => el('div', { cls: 'tbl' }, [el('table', null, [
      el('thead', null, [el('tr', null, head.map((h, i) => el('th', { cls: i ? 'r' : null, text: h })))]),
      el('tbody', null, body.map(r => el('tr', null, r.map((c, i) => el('td', { cls: i ? 'r' : null }, [c]))))),
      foot ? el('tbody', null, [el('tr', { cls: 'total' }, foot.map((c, i) => el('td', { cls: i ? 'r' : null, text: c })))]) : null
    ])]);
    const sw = c => el('span', { style: 'display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:8px;background:' + c });
    const people = groupTop(v.byPerson, 6, 'Others');
    const acts = v.byActivity.slice().sort((a, b) => idx(a.name) - idx(b.name));
    const share = x => v.spentTotal ? pct(x / v.spentTotal) : '';
    const sec = [
      el('section', null, [el('h3', { cls: 'label', text: 'By person' }), v.withCost
        ? tbl(['Person', 'Hours', 'Spent', 'Share'],
          v.byPerson.map(p => { const i = people.findIndex(x => x.name === p.name); return [el('span', null, [sw(i < 0 ? C.other : people[i].name === 'Others' ? C.other : SLOTS[i % SLOTS.length]), p.name]), hrs(p.hours), gbp(p.cost), share(p.cost)]; }),
          ['Total', hrs(v.hours), gbp(v.spentTotal), ''])
        : tbl(['Person', 'Hours', 'Share of hours'],
          v.byPerson.map(p => { const i = people.findIndex(x => x.name === p.name); return [el('span', null, [sw(i < 0 ? C.other : people[i].name === 'Others' ? C.other : SLOTS[i % SLOTS.length]), p.name]), hrs(p.hours), v.hours ? pct(p.hours / v.hours) : '']; }),
          ['Total', hrs(v.hours), ''])]),
      el('section', null, [el('h3', { cls: 'label', text: 'By activity' }), tbl(['Activity', 'Hours', 'Spent', 'Share'],
        acts.map(a => [el('span', null, [sw(actColour(a.name)), a.name]), hrs(a.hours), gbp(a.cost), share(a.cost)])),
        el('div', { cls: 'muted', text: v.splitShare < 0.99 ? '"Not split" is time from before the timesheet page, or weeks entered without a split. Each new week adds to the split.' : '' })]),
      el('section', null, [el('h3', { cls: 'label', text: 'Invoices' }), v.invoices.length ? tbl(['Date', 'No.', 'Amount', 'Paid'],
        v.invoices.slice().reverse().map(x => [day(Date.parse(x.date)), x.no, gbp(x.amount), x.paid]), ['Total', '', gbp(v.invoicedTotal), '']) : el('div', { cls: 'muted', text: 'No invoices yet.' })])
    ];
    return el('div', { cls: 'split3' }, sec);
  }

  // ----- updating the figures -----
  async function update() {
    const b = $('#update'); b.disabled = true;
    const p = $('#prog'); p.hidden = false;
    const say = t => { p.textContent = ''; p.append(el('span', { cls: 'spin', 'aria-hidden': 'true' }), t); };
    try {
      cache = await fin().update(S.settings, say);
      if (window.qprDid) window.qprDid('finance-updated');
      p.textContent = cache.problems && cache.problems.length ? 'Figures updated, but some people’s copies failed: ' + cache.problems.join('; ') : 'Figures updated.';
      if (!(cache.problems && cache.problems.length)) setTimeout(() => { p.hidden = true; }, 4000);
      ready();
    } catch (e) { p.textContent = 'Could not update the figures: ' + (e.message || e); }
    b.disabled = false;
  }
  const fin = () => F.create({ graph, ts, config: window.qprConfig, now: () => new Date(), by: S.me.name, me: S.me.upn });

  // ----- rates missing from a year's Rates sheet (masters) -----
  // Hourly pay, kept in Timesheets/Admin/finance-rates.json; the year's overhead factor is added.
  async function ratesPanel() {
    const box = $('#ratesbox');
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false; box.textContent = 'Reading the rates entered so far…';
    let saved;
    try { saved = (await fin().loadRates()).rates || {}; } catch (e) { box.textContent = 'Could not read the rates: ' + (e.message || e); return; }
    box.textContent = '';
    const inputs = [];
    const rowsEl = el('tbody');
    for (const y of cache.years) {
      const names = [...new Set([].concat(y.unrated || y.missing || [], Object.keys(saved[y.year] || {})))];
      for (const n of names) {
        const i = el('input', { type: 'number', min: '0', step: '0.01', value: (saved[y.year] || {})[n] || '', 'aria-label': 'Hourly pay for ' + n + ' in ' + y.year, style: 'width:110px' });
        inputs.push({ year: y.year, name: n, i });
        rowsEl.appendChild(el('tr', null, [el('td', { text: String(y.year) }), el('td', { text: n }), el('td', null, ['£ ', i, ' an hour']), el('td', { cls: 'muted', text: '× ' + (y.factor || 1.6) + ' overhead' })]));
      }
    }
    const msg = el('div', { cls: 'muted', role: 'status' });
    const save = el('button', { cls: 'btn primary', type: 'button', text: 'Save and update the figures' });
    save.addEventListener('click', async () => {
      const rates = {};
      inputs.forEach(x => { const v = parseFloat(x.i.value); if (v > 0) (rates[x.year] = rates[x.year] || {})[x.name] = v; });
      save.disabled = true; msg.textContent = 'Saving…';
      try { await fin().saveRates(rates); box.hidden = true; await update(); }
      catch (e) { msg.textContent = 'Could not save: ' + (e.message || e); }
      save.disabled = false;
    });
    box.append(
      el('h2', { style: 'font-size:18px', text: 'Rates missing from the Rates sheet' }),
      el('p', { cls: 'muted', text: 'Hourly pay for people who booked time in a year whose Rates sheet does not list them. The year’s overhead factor is added, as for everyone else. Only managers can read these.' }),
      el('div', { cls: 'tbl' }, [el('table', null, [el('thead', null, [el('tr', null, ['Year', 'Sheet', 'Hourly pay', ''].map(h => el('th', { text: h })))]), rowsEl])]),
      el('div', { cls: 'btns' }, [save, el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: () => { box.hidden = true; } })]),
      msg
    );
  }

  // ----- access (masters) -----
  // One row per person on the timesheet's People list: the name the Project List uses for them as
  // director, all projects, other directors' projects, and single projects.
  async function accessPanel() {
    const box = $('#access');
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false; box.textContent = 'Reading the people and their access…';
    let people, access;
    try { [people, access] = await Promise.all([ts.people(), fin().loadAccess()]); } catch (e) { box.textContent = 'Could not read access: ' + (e.message || e); return; }
    const dirs = F.directorNames(cache);
    box.textContent = '';
    const dl = el('datalist', { id: 'dirlist' }, dirs.map(d => el('option', { value: d })));
    const rowsEl = el('tbody');
    const count = (rule) => F.allowed(cache, rule).length;
    const lines = people.filter(p => p.upn && p.upn.toLowerCase() !== S.me.upn).map(p => {
      const a = F.accessOf(access, p, dirs);
      const director = el('input', { value: a.director, list: 'dirlist', placeholder: 'Not a director', 'aria-label': 'Director name of ' + p.name });
      const all = el('input', { type: 'checkbox', 'aria-label': p.name + ' sees all projects' }); all.checked = a.all;
      const others = el('input', { value: a.directors.join(', '), list: 'dirlist', placeholder: 'e.g. Ifan, Alan', 'aria-label': 'Other directors whose projects ' + p.name + ' sees' });
      const projects = el('input', { value: a.projects.join(', '), placeholder: 'e.g. PM2705, PM2760', 'aria-label': 'Single projects ' + p.name + ' sees' });
      const n = el('td', { cls: 'r' });
      const rule = () => ({ director: director.value.trim(), all: all.checked, directors: others.value.split(',').map(x => x.trim()).filter(Boolean), projects: projects.value.split(',').map(F.jobCode).filter(Boolean) });
      const refresh = () => { n.textContent = String(count(rule())); };
      [director, others, projects].forEach(i => i.addEventListener('input', refresh)); all.addEventListener('change', refresh);
      refresh();
      rowsEl.appendChild(el('tr', null, [el('td', null, [el('b', { text: p.name || p.upn }), el('div', { cls: 'muted', text: p.upn })]), el('td', null, [director]), el('td', null, [all]), el('td', null, [others]), el('td', null, [projects]), n]));
      return { upn: p.upn.toLowerCase(), rule };
    });
    const msg = el('div', { cls: 'muted', role: 'status' });
    const save = el('button', { cls: 'btn primary', type: 'button', text: 'Save and give people their figures' });
    save.addEventListener('click', async () => {
      save.disabled = true;
      const next = Object.assign({}, access, { people: Object.assign({}, access.people) });
      lines.forEach(l => { next.people[l.upn] = l.rule(); });
      try {
        const res = await fin().saveAccess(cache, next, t => { msg.textContent = t; });
        access = res.access;
        msg.textContent = 'Saved. ' + res.done.filter(d => d.n).length + ' people have their own figures.' + (res.problems.length ? ' Problems: ' + res.problems.join('; ') : '');
      } catch (e) { msg.textContent = 'Could not save: ' + (e.message || e); }
      save.disabled = false;
    });
    box.append(
      el('h2', { style: 'font-size:18px', text: 'Who can see project finance' }),
      el('p', { cls: 'muted', text: 'Masters see every project with £ per person: they are the people who can open Timesheets/Admin on the Quorum Dashboard site. Everyone else sees the projects they direct and any you add here, with hours per person but not £ per person. Each person gets their own copy, shared with them alone, and it is refreshed by every Update figures.' }),
      dl,
      el('div', { cls: 'tbl' }, [el('table', null, [el('thead', null, [el('tr', null, ['Person', 'Director name on the job list', 'All projects', 'Also these directors’ projects', 'Also these projects', 'Projects'].map((h, i) => el('th', { cls: i === 5 ? 'r' : null, text: h })))]), rowsEl])]),
      el('div', { cls: 'btns' }, [save, el('button', { cls: 'btn', type: 'button', text: 'Missing rates', onclick: ratesPanel }), el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: () => { box.hidden = true; } })]),
      msg
    );
  }
  function ready() {
    rows = F.totals(cache);
    const missing = cache.years.filter(y => y.missing.length || y.error);
    $('#banner').hidden = !missing.length;
    $('#banner').textContent = missing.map(y => y.error ? y.year + ': ' + y.error : y.year + ': no rate on the Rates sheet for ' + y.missing.join(', ') + ', so their hours count as £0.').join(' ');
    if (missing.length && S.manager) $('#banner').append(' ', el('button', { cls: 'btn', type: 'button', style: 'min-height:32px;margin-left:8px', text: 'Fill in rates', onclick: ratesPanel }));
    $('#body').hidden = false;
    if (!sel || !cache.projects[sel]) { const first = rows.filter(x => x.live).sort((a, b) => (b.used || 0) - (a.used || 0))[0]; sel = first ? first.code : ''; }
    header(); directors(); list(); card();
  }

  // ----- start -----
  try { S = await ts.setup(); } catch (e) { $('#sub').textContent = 'Could not open the dashboard data: ' + (e.message || e); return; }
  document.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => { show = b.dataset.show; document.querySelectorAll('[data-show]').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); list(); }));
  $('#q').addEventListener('input', list);
  $('#sort').addEventListener('change', list);
  let rz = 0; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (cache) { card(); sizeList(); } }, 150); });
  const note = t => { $('#sub').textContent = S.me.name; $('#banner').hidden = false; $('#banner').textContent = t; };
  if (S.manager) {
    // A master: all the figures, and the buttons to update them and give access.
    $('#update').hidden = false; $('#accessbtn').hidden = false;
    $('#update').addEventListener('click', update);
    $('#accessbtn').addEventListener('click', () => { if (cache) accessPanel(); else note('Press Update figures first: access is given from the figures.'); });
    try { cache = await fin().load(); } catch (e) { $('#sub').textContent = 'Could not read the figures: ' + (e.message || e); return; }
    if (!cache) return note('No figures yet. Press Update figures: it reads the timesheet workbooks and the Master Job List, which takes a minute or two.');
  } else {
    // Everyone else: their own copy, if a master has given them one.
    try { cache = await fin().loadMine(S.me.upn); } catch (e) { $('#sub').textContent = 'Could not read the figures: ' + (e.message || e); return; }
    if (!cache || !Object.keys(cache.projects || {}).length) return note('You have no projects to see here yet. Directors see their own projects once Dmitry, Joel or Katie update the figures; ask them if you need others.');
  }
  ready();
})();
