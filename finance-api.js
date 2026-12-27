// Project finance: the data layer. For each project it puts side by side
//   - the fee: "Quoted" on the Project List sheet of the Master Job List,
//   - what has been spent: hours from the timesheet workbooks (this year's and the ones in
//     "Previous Years") x each person's salary + overhead rate, the flat "SAL+O/H" column of that
//     year's Rates sheet (total hourly cost x the overhead factor, 1.6 in 2026),
//   - what has been invoiced: the Invoicing sheet of the Master Job List (imported from QuickBooks),
//   - what the time went on: the category split people give on the timesheet page.
//
// Reading every workbook takes a minute, so a manager presses "Update figures" and the result is
// saved to Timesheets/Admin/finance.json, which only managers can open (rates are derived from pay).
// Past years do not change, so each is read once and kept in Timesheets/Admin/finance-years/.
//
// No browser objects are used here, so scripts/check.js can run it in Node with fake data.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprFinance = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const s = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const num = v => typeof v === 'number' ? v : (parseFloat(String(v == null ? '' : v).replace(/[£,\s]/g, '')) || 0);
  const r2 = x => Math.round(x * 100) / 100;
  const isoOfSerial = n => new Date((Math.round(n) - 25569) * DAY).toISOString().slice(0, 10);
  // "PM2705-26" and "pm2705" are both "PM2705".
  const jobCode = c => { const m = /^\s*(PM)\s*(\d+)/i.exec(String(c || '')); return m ? 'PM' + m[2] : ''; };
  const LIVE = ['in progress', 'not started', 'delayed', 'ongoing'];
  const isLive = status => LIVE.includes(s(status).toLowerCase());
  const NOT_SPLIT = 'Not split';

  // First row (of the first `within`) that has a cell matching `re`; and the column of a heading.
  function headRow(values, re, within) {
    for (let i = 0; i < Math.min(values.length, within || 15); i++) if ((values[i] || []).some(v => re.test(s(v)))) return i;
    return -1;
  }
  const col = (row, re, last) => { let k = -1; (row || []).forEach((v, j) => { if (re.test(s(v)) && (last || k < 0)) k = j; }); return k; };

  // Rates sheet -> { rates: { sheetName: £/h }, factor }. The rate is the last column headed
  // "SAL+O/H" (the flat-overhead one; 2025 on also has an itemised one before it).
  function parseRates(values) {
    values = values || [];
    const h = headRow(values, /^employee$/i);
    if (h < 0) return { rates: {}, factor: 0, error: 'The Rates sheet has no "Employee" heading.' };
    const head = values[h], who = col(head, /^employee$/i), cost = col(head, /total hourly cost/i), rate = col(head, /^sal ?\+ ?o\/h$/i, true);
    if (rate < 0) return { rates: {}, factor: 0, error: 'The Rates sheet has no "SAL+O/H" column.' };
    const rates = {}, ratios = [];
    for (let i = h + 1; i < values.length; i++) {
      const name = s(values[i][who]), r = values[i][rate];
      if (!name || typeof r !== 'number' && !/^[\d.]+$/.test(s(r))) continue;
      if (num(r) <= 0) continue;
      rates[name] = num(r);
      if (cost >= 0 && num(values[i][cost]) > 0) ratios.push(num(r) / num(values[i][cost]));
    }
    ratios.sort((a, b) => a - b);
    return { rates, factor: ratios.length ? r2(ratios[Math.floor(ratios.length / 2)]) : 0 };
  }

  // A person's sheet -> [{ code, week, hours }] for job numbers only. Null when it is not a person's
  // sheet (no "Project Number" heading followed by week dates).
  function parsePersonSheet(values) {
    values = values || [];
    const h = headRow(values, /^project number$/i, 12);
    if (h < 0) return null;
    const head = values[h], c = col(head, /^project number$/i);
    const weeks = [];
    head.forEach((v, j) => { if (j > c && (typeof v === 'number' || /^\d{5}$/.test(s(v))) && num(v) > 40000) weeks.push([j, isoOfSerial(num(v))]); });
    if (!weeks.length) return null;
    const out = [];
    for (let i = h + 1; i < values.length; i++) {
      const code = jobCode(values[i][c]);
      if (!code) continue;
      for (const [j, week] of weeks) { const x = num(values[i][j]); if (x) out.push({ code, week, hours: x }); }
    }
    return out;
  }

  // Project List -> { PM2705: { name, status, type, director, client, fee, created } }
  function parseProjectList(values) {
    values = values || [];
    const h = headRow(values, /^job no/i);
    if (h < 0) return {};
    const hd = values[h];
    const c = { code: col(hd, /^job no/i), name: col(hd, /^project name/i), status: col(hd, /^status$/i), type: col(hd, /^project type$/i), dir: col(hd, /^project director$/i), fee: col(hd, /^quoted$/i), client: col(hd, /^client$/i), created: col(hd, /^date created$/i) };
    const at = (r, k) => c[k] < 0 ? '' : r[c[k]];
    const out = {};
    for (let i = h + 1; i < values.length; i++) {
      const r = values[i], code = jobCode(at(r, 'code'));
      if (!code || !s(at(r, 'name'))) continue;
      const cr = at(r, 'created');
      out[code] = { name: s(at(r, 'name')), status: s(at(r, 'status')), type: s(at(r, 'type')), director: s(at(r, 'dir')), client: s(at(r, 'client')), fee: num(at(r, 'fee')) || null, created: typeof cr === 'number' && cr > 30000 ? isoOfSerial(cr) : '' };
    }
    return out;
  }

  // Invoicing -> [{ code, no, date, amount, paid }] (amounts before VAT).
  function parseInvoices(values) {
    values = values || [];
    const h = headRow(values, /^job number$/i);
    if (h < 0) return [];
    const hd = values[h];
    const c = { no: col(hd, /^no\.?$/i), date: col(hd, /^date$/i), amount: col(hd, /^amount$/i), paid: col(hd, /a\/r paid/i), job: col(hd, /^job number$/i) };
    const out = [];
    for (let i = h + 1; i < values.length; i++) {
      const r = values[i], code = jobCode(r[c.job]), d = r[c.date];
      if (!code || !(num(d) > 30000)) continue;
      const amount = num(r[c.amount]);
      if (!amount) continue;
      out.push({ code, no: s(r[c.no]), date: isoOfSerial(num(d)), amount: r2(amount), paid: s(r[c.paid]) });
    }
    return out;
  }

  // One timesheet workbook (already read) -> its part of the summary:
  //   { year, factor, hours: [{ code, week, sheet, hours, cost }], missing: [sheet names with hours but no rate] }
  function yearPart(year, ratesValues, sheets) {
    const R = parseRates(ratesValues);
    const hours = [], missing = new Set();
    for (const sh of sheets) {
      const rows = parsePersonSheet(sh.values);
      if (!rows) continue;
      const rate = R.rates[sh.name];
      if (!rate && rows.length) missing.add(sh.name);
      for (const x of rows) hours.push({ code: x.code, week: x.week, sheet: sh.name, hours: x.hours, cost: r2(x.hours * (rate || 0)) });
    }
    return { year, factor: R.factor, error: R.error || '', hours, missing: [...missing] };
  }

  // Shares of each category for a project, person and week, from the timesheet page:
  // Map "code|sheet|week" -> Map category -> share (summing to 1).
  function activityShares(weeks) {
    const acc = new Map();
    for (const w of weeks || []) {
      if (!w || !w.ts || !w.sheet) continue;
      for (const l of w.ts.lines || []) {
        const code = jobCode(l.code), hrs = num(l.hours);
        if (!code || hrs <= 0) continue;
        const key = code + '|' + w.sheet + '|' + w.ts.week;
        if (!acc.has(key)) acc.set(key, new Map());
        const m = acc.get(key), cats = l.cats || [];
        const tot = cats.reduce((a, k, j) => a + num((l.split || [])[j]), 0);
        if (!cats.length || !tot) { m.set(NOT_SPLIT, (m.get(NOT_SPLIT) || 0) + hrs); continue; }
        cats.forEach((k, j) => { const x = hrs * num((l.split || [])[j]) / tot; if (x) m.set(k, (m.get(k) || 0) + x); });
      }
    }
    for (const m of acc.values()) { const t = [...m.values()].reduce((a, b) => a + b, 0); for (const [k, v] of m) m.set(k, v / t); }
    return acc;
  }

  // Everything -> the summary saved as finance.json.
  //   parts: yearPart() results; list: parseProjectList(); invoices: parseInvoices(); weeks: [{ sheet, ts }]
  // rates: { "2023": { "Josh": 15 } }, hourly pay for people the Rates sheet of that year lacks.
  // The year's overhead factor is added, as for everyone on the Rates sheet.
  function build({ parts, list, invoices, weeks, now, by, rates }) {
    parts = parts.map(part => {
      const fix = (rates && rates[part.year]) || {};
      if (!Object.keys(fix).length) return part;
      const k = part.factor || 1.6;
      return Object.assign({}, part, {
        hours: part.hours.map(x => num(fix[x.sheet]) > 0 ? Object.assign({}, x, { cost: r2(x.hours * num(fix[x.sheet]) * k) }) : x),
        missing: part.missing.filter(n => !(num(fix[n]) > 0))
      });
    });
    const people = [], pIdx = new Map();
    const person = n => { if (!pIdx.has(n)) { pIdx.set(n, people.length); people.push(n); } return pIdx.get(n); };
    const P = {};
    const proj = code => P[code] || (P[code] = { h: [], a: [], inv: [] });
    const shares = activityShares(weeks);
    const cats = [];
    for (const part of parts) for (const x of part.hours) {
      const p = proj(x.code), pi = person(x.sheet);
      p.h.push([x.week, pi, r2(x.hours), x.cost]);
      const m = shares.get(x.code + '|' + x.sheet + '|' + x.week);
      if (m) for (const [k, v] of m) { if (!cats.includes(k)) cats.push(k); p.a.push([x.week, pi, cats.indexOf(k), r2(x.hours * v), r2(x.cost * v)]); }
    }
    const from = parts.reduce((a, p) => Math.min(a, p.year), 9999);
    for (const v of invoices) if (P[v.code] || +v.date.slice(0, 4) >= from) proj(v.code).inv.push([v.date, v.amount, v.no, v.paid]);
    for (const code in P) {
      const l = list[code] || {};
      Object.assign(P[code], { name: l.name || '', status: l.status || '', type: l.type || '', director: l.director || '', client: l.client || '', fee: l.fee || null });
      P[code].h.sort((a, b) => a[0] < b[0] ? -1 : 1); P[code].inv.sort((a, b) => a[0] < b[0] ? -1 : 1);
    }
    return {
      schema: 1, updated: now.toISOString(), by: by || '',
      years: parts.map(p => ({ year: p.year, factor: p.factor, missing: p.missing, error: p.error })).sort((a, b) => a.year - b.year),
      people, cats, projects: P
    };
  }

  // ----- who may see what -----
  // Masters are the people who can open Timesheets/Admin: they see everything. Everyone else gets
  // their own copy of the figures, Timesheets/Finance/<sign-in>/finance.json, shared with them alone,
  // holding only the projects they may see: those they direct, plus what a master grants.
  //   access: { schema, people: { upn: { director, all, directors: [], projects: [] } } }
  // A person's director name is how the Project List names them ("Joel"); by default the first word
  // of their name, when that is a director on the list.
  function directorNames(cache) { return [...new Set(Object.values((cache && cache.projects) || {}).map(p => p.director).filter(Boolean))].sort(); }
  function accessOf(access, person, dirs) {
    const a = ((access && access.people) || {})[s(person.upn).toLowerCase()];
    const first = s(person.name).split(' ')[0];
    const director = a && a.director !== undefined ? s(a.director) : (dirs.includes(first) ? first : '');
    return { director, all: !!(a && a.all), directors: ((a && a.directors) || []).map(s).filter(Boolean), projects: ((a && a.projects) || []).map(jobCode).filter(Boolean) };
  }
  function allowed(cache, rule) {
    const dirs = new Set([rule.director].concat(rule.directors).filter(Boolean).map(x => x.toLowerCase()));
    const want = new Set(rule.projects);
    return Object.keys(cache.projects).filter(c => rule.all || want.has(c) || dirs.has(s(cache.projects[c].director).toLowerCase()));
  }
  // The figures for one person: only their projects, and no £ per person. Spend is kept per week for
  // the whole project; per person there are only total hours and each person's share of the spend
  // (so the "By person" column can be drawn to the right height without a £ figure per person).
  function viewFor(cache, codes) {
    const P = {};
    for (const code of codes) {
      const p = cache.projects[code];
      if (!p) continue;
      const wk = new Map(), ph = new Map(), act = new Map();
      let total = 0;
      for (const x of p.h) {
        const w = wk.get(x[0]) || [x[0], -1, 0, 0]; w[2] += x[2]; w[3] += x[3]; wk.set(x[0], w);
        const o = ph.get(x[1]) || [0, 0]; o[0] += x[2]; o[1] += x[3]; ph.set(x[1], o); total += x[3];
      }
      for (const x of p.a) { const k = x[0] + '|' + x[2]; const w = act.get(k) || [x[0], -1, x[2], 0, 0]; w[3] += x[3]; w[4] += x[4]; act.set(k, w); }
      P[code] = Object.assign({}, p, {
        h: [...wk.values()].map(w => [w[0], -1, r2(w[2]), r2(w[3])]),
        ph: [...ph].map(([pi, o]) => [pi, r2(o[0]), total ? Math.round(o[1] / total * 1000) / 1000 : 0]),
        a: [...act.values()].map(w => [w[0], -1, w[2], r2(w[3]), r2(w[4])])
      });
    }
    return { schema: 1, view: true, updated: cache.updated, by: cache.by, years: cache.years.map(y => ({ year: y.year, missing: [], unrated: [], error: '' })), people: cache.people, cats: cache.cats, projects: P };
  }

  // ----- what the page shows -----
  const mondayMs = t => { const d = new Date(t); const x = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); return x - ((new Date(x).getUTCDay() + 6) % 7) * DAY; };
  const ms = iso => Date.parse(iso + 'T00:00:00Z');

  // Totals for the list: { code, name, ..., fee, spent, invoiced, hours, used (share of fee), live }
  function totals(cache) {
    const out = [];
    for (const code in (cache && cache.projects) || {}) {
      const p = cache.projects[code];
      const spent = p.h.reduce((a, x) => a + x[3], 0), hours = p.h.reduce((a, x) => a + x[2], 0), invoiced = p.inv.reduce((a, x) => a + x[1], 0);
      const last = [p.h.length ? p.h[p.h.length - 1][0] : '', p.inv.length ? p.inv[p.inv.length - 1][0] : ''].sort().pop();
      out.push({ code, name: p.name, director: p.director, status: p.status, type: p.type, client: p.client, fee: p.fee, spent: r2(spent), invoiced: r2(invoiced), hours: r2(hours), used: p.fee ? spent / p.fee : null, live: isLive(p.status), last });
    }
    return out;
  }

  // One project, ready to draw. today: Date.
  function projectView(cache, code, today) {
    const p = cache.projects[code];
    if (!p) return null;
    const now = mondayMs(today.getTime());
    const t0 = Math.min(...p.h.map(x => ms(x[0])), ...p.inv.map(x => mondayMs(ms(x[0]))), now);
    const lastData = Math.max(...p.h.map(x => ms(x[0])), ...p.inv.map(x => ms(x[0])), t0);
    const t1 = isLive(p.status) ? Math.max(now, lastData) : lastData;
    // Weekly cumulative spend, plotted at the end of each week.
    const byWeek = new Map();
    for (const x of p.h) byWeek.set(ms(x[0]), (byWeek.get(ms(x[0])) || 0) + x[3]);
    const spent = [[t0, 0]];
    let cum = 0;
    for (let t = t0; t <= t1; t += 7 * DAY) { cum += byWeek.get(t) || 0; spent.push([Math.min(t + 7 * DAY, Math.max(t1, now) + 7 * DAY), r2(cum)]); }
    // Invoices: a step on each invoice date.
    const inv = [[t0, 0]];
    let ci = 0;
    for (const x of p.inv) { const t = ms(x[0]); inv.push([t, r2(ci)]); ci += x[1]; inv.push([t, r2(ci)]); }
    const tEnd = spent[spent.length - 1][0];
    inv.push([Math.max(tEnd, inv[inv.length - 1][0]), r2(ci)]);
    // Who and what.
    const pm = new Map();
    // A person's own copy has, per person, hours and share of the spend (ph), no £ per person.
    // share: that person's part of the spend, 0..1. Copies made before shares were kept fall back
    // to the share of the hours.
    const withCost = !p.ph;
    const hoursAll = p.h.reduce((a, x) => a + x[2], 0);
    if (p.ph) for (const x of p.ph) pm.set(cache.people[x[0]], { name: cache.people[x[0]], hours: x[1], cost: 0, share: x[2] != null ? x[2] : (hoursAll ? x[1] / hoursAll : 0) });
    else for (const x of p.h) { const n = cache.people[x[1]]; const o = pm.get(n) || { name: n, hours: 0, cost: 0 }; o.hours += x[2]; o.cost += x[3]; pm.set(n, o); }
    const byPerson = [...pm.values()].map(o => ({ name: o.name, hours: r2(o.hours), cost: withCost ? r2(o.cost) : null, share: withCost ? (cum ? o.cost / cum : 0) : o.share }))
      .sort((a, b) => b.share - a.share || b.hours - a.hours);
    const am = new Map();
    for (const x of p.a) { const k = cache.cats[x[2]]; const o = am.get(k) || { name: k, hours: 0, cost: 0 }; o.hours += x[3]; o.cost += x[4]; am.set(k, o); }
    const splitCost = [...am.values()].reduce((a, o) => a + o.cost, 0), splitHours = [...am.values()].reduce((a, o) => a + o.hours, 0);
    const totalHours = p.h.reduce((a, x) => a + x[2], 0);
    const rest = am.get(NOT_SPLIT) || { name: NOT_SPLIT, hours: 0, cost: 0 };
    rest.cost += Math.max(0, cum - splitCost); rest.hours += Math.max(0, totalHours - splitHours); am.set(NOT_SPLIT, rest);
    const byActivity = [...am.values()].filter(o => o.cost > 0.5).map(o => ({ name: o.name, hours: r2(o.hours), cost: r2(o.cost) }));
    // Burn over the last eight weeks, and when the fee runs out at that rate.
    let burn = 0;
    for (let k = 1; k <= 8; k++) burn += byWeek.get(now - k * 7 * DAY) || 0;
    burn /= 8;
    let runsOut = null;
    if (isLive(p.status) && p.fee && cum < p.fee && burn > 0) runsOut = now + Math.ceil((p.fee - cum) / burn) * 7 * DAY;
    return {
      code, name: p.name, status: p.status, type: p.type, director: p.director, client: p.client, live: isLive(p.status),
      fee: p.fee, spentTotal: r2(cum), invoicedTotal: r2(ci), hours: r2(totalHours), spent, inv, t0, t1: tEnd, now,
      invoices: p.inv.map(x => ({ date: x[0], amount: x[1], no: x[2], paid: x[3] })),
      byPerson, withCost, byActivity, splitShare: totalHours ? splitHours / totalHours : 0, burn: r2(burn), runsOut
    };
  }

  // ----- reading from Microsoft 365 -----
  // deps: { graph, ts (qprTimesheets api), now() }
  function create(deps) {
    const { graph } = deps;
    const enc = p => String(p).split('/').map(encodeURIComponent).join('/');

    async function usedRange(base, head, sheet) {
      const r = await graph.call('GET', base + "/worksheets('" + encodeURIComponent(String(sheet).replace(/'/g, "''")) + "')/usedRange(valuesOnly=true)?$select=values", undefined, undefined, head);
      return r.values || [];
    }
    // Reads several sheets of one workbook in one (non-saving) session.
    async function readBook(driveId, itemId, pick) {
      const base = '/drives/' + driveId + '/items/' + itemId + '/workbook';
      const ses = await graph.call('POST', base + '/createSession', { persistChanges: false });
      const head = { 'workbook-session-id': ses.id };
      try {
        const names = ((await graph.call('GET', base + '/worksheets?$select=name', undefined, undefined, head)).value || []).map(w => w.name);
        const out = [];
        for (const n of names.filter(pick)) out.push({ name: n, values: await usedRange(base, head, n) });
        return out;
      } finally { graph.call('POST', base + '/closeSession', {}, undefined, head).catch(() => {}); }
    }

    // Where things are, worked out from the timesheet workbook's own folder:
    //   <Quorum Management>/02 - Timesheets/Time Sheets - Projects 2026.xlsx
    //   <Quorum Management>/02 - Timesheets/Previous Years/Time Sheets - Projects 2025.xlsx
    //   <Quorum Management>/01 - Project Admin - Job Nos/Master Job List Project Management.xlsx
    // settings.master { driveId, itemId } overrides the last one.
    async function locate(settings) {
      const wb = settings.workbook;
      const item = await graph.get('/drives/' + wb.driveId + '/items/' + wb.itemId + '?$select=name,parentReference');
      const folder = decodeURIComponent(String(item.parentReference.path || '').replace(/^.*?root:/, ''));
      const up = folder.replace(/\/[^/]*$/, '');
      const yearOf = n => +((/(\d{4})\.xls[xm]$/i.exec(n) || [])[1] || 0);
      const books = [{ year: yearOf(item.name) || deps.now().getFullYear(), driveId: wb.driveId, itemId: wb.itemId, current: true }];
      try {
        const kids = await graph.all('/drives/' + wb.driveId + '/root:' + enc(folder + '/Previous Years') + ':/children?$select=name,id&$top=200');
        for (const k of kids) if (/^time sheets - projects \d{4}\.xls[xm]$/i.test(k.name)) books.push({ year: yearOf(k.name), driveId: wb.driveId, itemId: k.id });
      } catch (e) { if (e.status !== 404) throw e; }
      let master = settings.master;
      if (!master) {
        try { const m = await graph.get('/drives/' + wb.driveId + '/root:' + enc(up + '/01 - Project Admin - Job Nos/Master Job List Project Management.xlsx') + '?$select=id'); master = { driveId: wb.driveId, itemId: m.id }; }
        catch (e) { if (e.status !== 404) throw e; }
      }
      return { books: books.sort((a, b) => a.year - b.year), master };
    }

    async function readYear(book) {
      const sheets = await readBook(book.driveId, book.itemId, n => !/^(projects|totals_page|time by department|sheet\d*)$/i.test(n));
      const rates = (sheets.find(x => /^rates$/i.test(x.name)) || {}).values;
      return yearPart(book.year, rates, sheets.filter(x => !/^rates$/i.test(x.name)));
    }

    // Everyone's weeks from the timesheet page, with their sheet name, for the category split.
    async function pageWeeks() {
      const people = await deps.ts.people(), out = [];
      for (const p of people) {
        let kids = [];
        try { kids = await graph.all('/drives/' + deps.config.dataDrive + '/root:/' + enc('Timesheets/People/' + p.upn) + ':/children?$top=200'); } catch (e) { if (e.status !== 404 && e.status !== 403) throw e; }
        for (const k of kids) {
          if (!/^\d{4}-\d\d-\d\d\.json$/.test(k.name) || !k['@microsoft.graph.downloadUrl']) continue;
          try { out.push({ sheet: p.sheet, ts: JSON.parse((await graph.text(k['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')) }); } catch (e) { /* a file being written: skipped */ }
        }
      }
      return out;
    }

    async function load() { const r = await deps.ts.readJson('Admin/finance.json'); return r ? r.value : null; }
    // A person's own copy (for people who are not masters).
    async function loadMine(upn) { const r = await deps.ts.readJson('Finance/' + s(upn).toLowerCase() + '/finance.json'); return r ? r.value : null; }
    // Hourly pay for people missing from a year's Rates sheet (managers only: it is pay).
    async function loadRates() { const r = await deps.ts.readJson('Admin/finance-rates.json'); return (r && r.value) || { schema: 1, rates: {} }; }
    async function saveRates(rates) { await deps.ts.writeJson('Admin/finance-rates.json', { schema: 1, rates }); }
    async function loadAccess() { const r = await deps.ts.readJson('Admin/finance-access.json'); return (r && r.value) || { schema: 1, people: {}, shared: {} }; }

    // Writes everyone's own copy. A person who may see nothing gets an empty one, so taking access
    // away takes effect. Each folder is shared once, with that person only, and no email is sent.
    async function publishViews(cache, access, progress) {
      const say = progress || (() => {});
      const people = await deps.ts.people(), dirs = directorNames(cache), me = s(deps.me).toLowerCase();
      access = Object.assign({ schema: 1, people: {}, shared: {} }, access);
      access.shared = access.shared || {};
      const done = [], problems = [];
      for (const person of people) {
        const upn = s(person.upn).toLowerCase();
        if (!upn || upn === me) continue;
        const codes = allowed(cache, accessOf(access, person, dirs));
        if (!codes.length && !access.shared[upn]) continue;
        say('Giving ' + (person.name || upn) + ' their figures…');
        try {
          if (codes.length && !access.shared[upn]) {
            let folder;
            const parent = '/drives/' + deps.config.dataDrive + '/root:/' + enc('Timesheets/Finance');
            try { folder = await graph.call('POST', parent + ':/children', { name: upn, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }); }
            catch (e) {
              if (e.status === 404) { await graph.call('POST', '/drives/' + deps.config.dataDrive + '/root:/' + enc('Timesheets') + ':/children', { name: 'Finance', folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }).catch(() => {}); folder = await graph.call('POST', parent + ':/children', { name: upn, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }); }
              else if (e.status === 409) folder = await graph.get(parent + '/' + encodeURIComponent(upn));
              else throw e;
            }
            await graph.call('POST', '/drives/' + deps.config.dataDrive + '/items/' + folder.id + '/invite', { recipients: [{ email: upn }], roles: ['read'], requireSignIn: true, sendInvitation: false });
            access.shared[upn] = true;
          }
          await deps.ts.writeJson('Finance/' + upn + '/finance.json', viewFor(cache, codes));
          done.push({ upn, name: person.name, n: codes.length });
        } catch (e) { problems.push((person.name || upn) + ': ' + (e.message || e)); }
      }
      await deps.ts.writeJson('Admin/finance-access.json', access);
      return { done, problems, access };
    }
    async function saveAccess(cache, access, progress) { return publishViews(cache, access, progress); }

    // progress(text) is told what is being read. from: the first year to include.
    async function update(settings, progress, opts) {
      const say = progress || (() => {});
      const from = (opts && opts.from) || settings.financeFrom || 2023;
      say('Finding the timesheet workbooks and the Master Job List…');
      const where = await locate(settings);
      if (!where.master) throw new Error('The Master Job List was not found next to the timesheet folder. A manager can add its location as "master" in Timesheets/Admin/settings.json.');
      const parts = [];
      for (const b of where.books.filter(b => b.year >= from)) {
        let part = null;
        if (!b.current && !(opts && opts.rebuild)) { const r = await deps.ts.readJson('Admin/finance-years/' + b.year + '.json'); part = r && r.value; }
        if (!part) {
          say('Reading the ' + b.year + ' timesheets (one sheet per person, this takes a while)…');
          part = await readYear(b);
          if (!b.current) await deps.ts.writeJson('Admin/finance-years/' + b.year + '.json', part);
        }
        parts.push(part);
      }
      say('Reading fees and invoices from the Master Job List…');
      const ml = await readBook(where.master.driveId, where.master.itemId, n => /^(project list|invoicing)$/i.test(n));
      const list = parseProjectList((ml.find(x => /^project list$/i.test(x.name)) || {}).values);
      const invoices = parseInvoices((ml.find(x => /^invoicing$/i.test(x.name)) || {}).values);
      say('Reading the activity split from the timesheet page…');
      const weeks = await pageWeeks();
      const out = build({ parts, list, invoices, weeks, now: deps.now(), by: deps.by || '', rates: (await loadRates()).rates });
      // Who is missing from a Rates sheet, before any rate entered here (for the form).
      out.years.forEach(y => { const p = parts.find(q => q.year === y.year); y.unrated = (p && p.missing) || []; });
      say('Saving…');
      await deps.ts.writeJson('Admin/finance.json', out);
      const pub = await publishViews(out, await loadAccess(), say);
      out.problems = pub.problems;
      return out;
    }

    return { load, loadMine, loadRates, saveRates, loadAccess, saveAccess, publishViews, update, locate };
  }

  return { create, parseRates, parsePersonSheet, parseProjectList, parseInvoices, yearPart, activityShares, build, totals, projectView, jobCode, isLive, directorNames, accessOf, allowed, viewFor, NOT_SPLIT };
});
