// The Usage page: the data layer. Two questions: who uses the dashboard and for what, and whether jobs take
// less time than they did. Masters only (it reads everyone's counts and Timesheets/Admin).
//
// Who uses it comes from
//   Timesheets/People/<person>/usage-<month>.json    pages opened, counted by usage-log.js
//   Timesheets/People/<person>/<week>.json           timesheets
//   <year>/Prospects/<PR>/1. Admin/1.3 Dashboard/    pr.json (who made the PR or job in the dashboard, and
//                                                    when) and decision-history.jsonl (decisions on proposals)
// The last two go back to before the counting began. Speed comes from Timesheets/Admin/finance.json, the
// summary Project finance makes of the timesheet workbooks: hours by job and week since 2023.
//
// No browser objects are used here, so scripts/check.js can run it in Node with fake data.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprUsage = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000, WEEKS = 12;
  const DASH = '1. Admin/1.3 Dashboard', SETTINGS = 'Admin/usage.json';
  const PAGES = { proposals: 'Fee proposals', newpr: 'New PR', live: 'Live projects', design: 'Design view', timesheet: 'Timesheet', finance: 'Project finance', suggestions: 'Suggestions', usage: 'Usage' };
  const DID = { 'timesheet-scan': 'timesheet scans with Claude', 'reply-drafted': 'client replies drafted', 'action-cleared': 'live project actions cleared', 'quotes-drafted': 'rounds of quote requests drafted', 'finance-updated': 'updates of the finance figures' };
  const lower = v => String(v || '').trim().toLowerCase();
  const enc = p => String(p).split('/').map(encodeURIComponent).join('/');
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
  const mondayOf = day => { const d = new Date(day + 'T00:00:00Z'); return addDays(day, -((d.getUTCDay() + 6) % 7)); };
  // The day of a saved time ("2026-12-07T23:30:00Z"), on the reader's clock.
  const pad = n => String(n).padStart(2, '0');
  const localDay = v => { const d = new Date(v); return isNaN(d) ? '' : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

  // ----- who uses it -----
  // Records carry a name ("Dmitry Sidorenko", or just "Dmitry"): the person on the People list, or null.
  function personOf(people, name) {
    const n = lower(name);
    if (!n) return null;
    const full = people.filter(p => lower(p.name) === n || lower(p.upn) === n);
    if (full.length === 1) return full[0];
    const first = people.filter(p => lower(p.name).split(' ')[0] === n);
    return first.length === 1 ? first[0] : null;
  }

  // raw: { people: [{ upn, name }], logs: [{ upn, days }], sheets: [{ upn, week, status, hours, at }],
  //        prs: [{ num, opened, by, at, jobBy, jobAt }], decisions: [{ by, at, status }] }
  // today: "2026-12-28". Counts the twelve weeks up to and including this one.
  function summarise(raw, today) {
    const thisWeek = mondayOf(today), weeks = [];
    for (let i = WEEKS - 1; i >= 0; i--) weeks.push(addDays(thisWeek, -7 * i));
    const from = weeks[0], since = addDays(today, -27);
    const P = new Map(raw.people.map(p => [lower(p.upn), { upn: lower(p.upn), name: p.name || p.upn, days: new Set(), pages: {}, last: '', prs: 0, decisions: 0, sheets: [] }]));
    const touch = (p, day) => { if (!p || !day || day < from || day > today) return; p.days.add(day); if (day > p.last) p.last = day; };
    const byName = name => { const x = personOf(raw.people, name); return x ? P.get(lower(x.upn)) : null; };
    const pages = {}, did = {};
    let counting = '';
    for (const l of raw.logs) {
      const p = P.get(lower(l.upn));
      if (!p) continue;
      for (const day in l.days || {}) {
        if (day > today) continue;
        if (!counting || day < counting) counting = day;
        touch(p, day);
        if (day < since) continue;
        const v = l.days[day].visits || {}, d = l.days[day].did || {};
        for (const k in v) {
          p.pages[k] = (p.pages[k] || 0) + v[k];
          const g = pages[k] || (pages[k] = { page: k, label: PAGES[k] || k, opens: 0, people: new Set() });
          g.opens += v[k]; g.people.add(p.upn);
        }
        for (const k in d) did[k] = (did[k] || 0) + d[k];
      }
    }
    // Timesheets: a week counts once it has hours. Submitted (or posted) is counted apart from a draft.
    const sheetWeeks = weeks.map(week => ({ week, saved: 0, submitted: 0 }));
    for (const s of raw.sheets) {
      const p = P.get(lower(s.upn));
      if (!p || !(s.hours > 0)) continue;
      touch(p, localDay(s.at));
      p.sheets.push(s.week);
      const w = sheetWeeks.find(x => x.week === s.week);
      if (w) { w.saved++; if (s.status !== 'draft') w.submitted++; }
    }
    // PRs made with the New PR page, out of all PR folders made since the first one.
    const made = raw.prs.filter(x => x.at).sort((a, b) => a.at < b.at ? -1 : 1);
    const first = made.length ? localDay(made[0].at) : '';
    const inWindow = d => d && d >= from && d <= today;
    const prs = { made: 0, all: 0, first: first && first > from ? first : from, byMonth: {} };
    for (const x of raw.prs) {
      if (x.at) { const p = byName(x.by); if (p && inWindow(localDay(x.at))) p.prs++; touch(p, localDay(x.at)); }
      if (x.jobAt) touch(byName(x.jobBy), localDay(x.jobAt));
      const opened = localDay(x.at || x.opened);
      if (first && inWindow(opened) && opened >= first) { prs.all++; if (x.at) prs.made++; }
    }
    const decisions = { approved: 0, changes: 0, declined: 0 };
    for (const d of raw.decisions) {
      const day = localDay(d.at), p = byName(d.by);
      touch(p, day);
      if (inWindow(day) && d.status in decisions) { decisions[d.status]++; if (p) p.decisions++; }
    }
    const list = [...P.values()].map(p => ({
      upn: p.upn, name: p.name, last: p.last, days: [...p.days].filter(d => d >= since).length, weeks: new Set([...p.days].map(mondayOf)),
      pages: Object.keys(p.pages).sort((a, b) => p.pages[b] - p.pages[a]).map(k => PAGES[k] || k),
      sheets: new Set(p.sheets.filter(w => w >= addDays(thisWeek, -28) && w < thisWeek)).size, everSheet: p.sheets.length > 0, prs: p.prs, decisions: p.decisions
    })).sort((a, b) => b.days - a.days || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0) || a.name.localeCompare(b.name));
    return {
      today, from, since, counting, people: list, prs, decisions, did, sheetWeeks,
      active: weeks.map(week => ({ week, n: list.filter(p => p.weeks.has(week)).length })),
      activeNow: list.filter(p => p.days > 0).length, everSheet: list.filter(p => p.everSheet).length,
      pages: Object.values(pages).map(g => ({ page: g.page, label: g.label, opens: g.opens, people: g.people.size })).sort((a, b) => b.people - a.people || b.opens - a.opens)
    };
  }

  // ----- whether jobs take less time -----
  const quantile = (xs, q) => { const a = xs.slice().sort((x, y) => x - y); if (!a.length) return null; const i = (a.length - 1) * q, k = Math.floor(i); return a[k] + (a[Math.min(k + 1, a.length - 1)] - a[k]) * (i - k); };
  const median = xs => quantile(xs, 0.5);
  const FINISHED = /^(complete|invoiced awaiting payment)$/i;
  const MIN = 10;

  // Finished jobs: { code, type, ended (Monday of the last week with time on it), hours, weeks, perK }.
  // perK: hours for each £1,000 of fee, so that a small job and a big one can be put side by side.
  function finishedJobs(cache) {
    const out = [];
    for (const code in (cache && cache.projects) || {}) {
      const p = cache.projects[code];
      if (!FINISHED.test(String(p.status || '').trim())) continue;
      const h = (p.h || []).filter(x => x[2] > 0);
      const hours = h.reduce((a, x) => a + x[2], 0);
      if (!(hours > 0)) continue;
      const w = h.map(x => x[0]).sort(), start = w[0], ended = w[w.length - 1];
      out.push({ code, type: p.type || 'No type', ended, hours, weeks: Math.round((Date.parse(ended) - Date.parse(start)) / (7 * DAY)) + 1, perK: p.fee > 0 ? hours / (p.fee / 1000) : null });
    }
    return out;
  }

  // How sure one can be that two groups of jobs differ (Mann-Whitney, as a z score). Jobs vary a lot, so
  // two medians nearly always differ a little; beyond about 2 it is unlikely to be chance.
  function zScore(a, b) {
    const all = a.map(v => [v, 0]).concat(b.map(v => [v, 1])).sort((x, y) => x[0] - y[0]), n = all.length;
    let rank = 0, ties = 0;
    for (let i = 0; i < n;) {
      let j = i; while (j < n && all[j][0] === all[i][0]) j++;
      const t = j - i, r = (i + 1 + j) / 2;
      ties += t * t * t - t;
      for (let k = i; k < j; k++) if (all[k][1] === 1) rank += r;
      i = j;
    }
    const u = rank - b.length * (b.length + 1) / 2, mean = a.length * b.length / 2;
    const sd = Math.sqrt(a.length * b.length / 12 * ((n + 1) - ties / (n * (n - 1))));
    return sd ? (u - mean) / sd : 0;
  }

  const MEASURES = [
    { k: 'hours', label: 'Hours per job', unit: 'hours' },
    { k: 'perK', label: 'Hours for each £1,000 of fee', unit: 'hours' },
    { k: 'weeks', label: 'Weeks from first to last hour', unit: 'weeks' }
  ];
  function compareOne(before, after, k) {
    const b = before.map(j => j[k]).filter(v => v != null), a = after.map(j => j[k]).filter(v => v != null);
    const side = xs => ({ n: xs.length, median: median(xs), low: quantile(xs, 0.25), high: quantile(xs, 0.75) });
    const out = { k, before: side(b), after: side(a), change: null, verdict: 'few' };
    if (b.length && a.length && out.before.median) out.change = out.after.median / out.before.median - 1;
    if (b.length >= MIN && a.length >= MIN) { const z = zScore(b, a); out.verdict = z <= -1.96 ? 'less' : z >= 1.96 ? 'more' : 'same'; }
    return out;
  }
  // Jobs finished since `from` against those finished in the twelve months before it, for all jobs and
  // for each project type. Jobs are taken by when they finished: by when they started, the latest group
  // would hold only the quick ones.
  function compare(cache, from) {
    const jobs = finishedJobs(cache);
    const start = (Number(from.slice(0, 4)) - 1) + from.slice(4);
    const before = jobs.filter(j => j.ended >= start && j.ended < from), after = jobs.filter(j => j.ended >= from);
    const types = [...new Set(before.concat(after).map(j => j.type))];
    const row = (type, f) => { const b = before.filter(f), a = after.filter(f); return { type, before: b.length, after: a.length, measures: MEASURES.map(m => compareOne(b, a, m.k)) }; };
    return { from, start, updated: cache.updated || '', all: row('All jobs', () => true), types: types.map(t => row(t, j => j.type === t)).sort((x, y) => (y.before + y.after) - (x.before + x.after)) };
  }
  // The same with a plain number for each side, as it goes on a page.
  const flat = cmp => [cmp.all].concat(cmp.types).map(t => ({ type: t.type, before: t.before, after: t.after, measures: t.measures.map(m => ({ k: m.k, before: m.before.median, after: m.after.median, change: m.change, verdict: m.verdict })) }));

  // Blank timesheet weeks. Someone who leaves weeks out has worked more than their hours say. So each hour is
  // scaled by how many of the weeks around it (thirteen either side, between their first and last timesheet)
  // that person filled in: three quarters filled means the hours stand for more. Holidays are weeks off, not
  // missing ones: about six in fifty-two are allowed. Never more than doubled. added: the share this puts on
  // the hours of each year. It cannot find a job on which nobody ever booked time.
  const WINDOW = 13, WEEKS_OFF = 0.12, MOST = 2;
  function withEstimates(cache) {
    const wk = w => Math.round(Date.parse(w) / (7 * DAY)), filled = new Map(), known = new Map(), sums = {}, projects = {};
    for (const c in cache.projects) for (const x of cache.projects[c].h || []) if (x[2] > 0) { if (!filled.has(x[1])) filled.set(x[1], new Set()); filled.get(x[1]).add(wk(x[0])); }
    const ends = new Map([...filled].map(([p, s]) => { const a = [...s].sort((x, y) => x - y); return [p, [a[0], a[a.length - 1]]]; }));
    const factor = (p, week) => {
      const t = wk(week), id = p + '|' + t;
      if (!known.has(id)) {
        const lo = Math.max(ends.get(p)[0], t - WINDOW), hi = Math.min(ends.get(p)[1], t + WINDOW), s = filled.get(p); let got = 0;
        for (let k = lo; k <= hi; k++) if (s.has(k)) got++;
        known.set(id, Math.max(1, Math.min(MOST, (1 - WEEKS_OFF) * (hi - lo + 1) / got)));
      }
      return known.get(id);
    };
    for (const c in cache.projects) {
      const p = cache.projects[c];
      projects[c] = Object.assign({}, p, { h: (p.h || []).map(x => {
        if (!(x[2] > 0)) return x;
        const f = factor(x[1], x[0]), y = sums[x[0].slice(0, 4)] || (sums[x[0].slice(0, 4)] = [0, 0]);
        y[0] += x[2]; y[1] += x[2] * f;
        return [x[0], x[1], x[2] * f, x[3]];
      }) });
    }
    return { cache: Object.assign({}, cache, { projects }), added: Object.fromEntries(Object.keys(sums).map(y => [y, sums[y][1] / sums[y][0] - 1])) };
  }

  // Finished jobs by the year they finished, for all jobs and each type: { type, n, measures: [{ k, verdict,
  // years: [{ year, n, median, change (from the first year) }] }] }. The verdict sets the last year against the
  // first. The first year read is left out, as in the chart.
  function years(cache) {
    const read = ((cache && cache.years) || []).map(y => y.year), first = read.length ? Math.min(...read) + 1 : 0;
    const jobs = finishedJobs(cache).filter(j => Number(j.ended.slice(0, 4)) >= first), all = [...new Set(jobs.map(j => j.ended.slice(0, 4)))].sort();
    const row = (type, mine) => ({ type, n: mine.length, measures: MEASURES.map(m => {
      const g = all.map(y => mine.filter(j => j.ended.startsWith(y) && j[m.k] != null).map(j => j[m.k])), a = g[0] || [], b = g[g.length - 1] || [];
      let verdict = 'few';
      if (all.length > 1 && a.length >= MIN && b.length >= MIN) { const z = zScore(a, b); verdict = z <= -1.96 ? 'less' : z >= 1.96 ? 'more' : 'same'; }
      return { k: m.k, verdict, years: all.map((year, i) => ({ year, n: g[i].length, median: median(g[i]), change: i && a.length && g[i].length ? median(g[i]) / median(a) - 1 : null })) };
    }) });
    return [row('All jobs', jobs)].concat([...new Set(jobs.map(j => j.type))].map(t => row(t, jobs.filter(j => j.type === t))).sort((x, y) => y.n - x.n));
  }
  // The middle job of every quarter, for the chart. The first year read is left out: jobs that were already
  // under way when the workbooks begin look shorter than they were.
  function quarters(cache, k, type) {
    const g = new Map(), years = ((cache && cache.years) || []).map(y => y.year), first = years.length ? Math.min(...years) + 1 : 0;
    for (const j of finishedJobs(cache)) {
      if (type && j.type !== type || j[k] == null || Number(j.ended.slice(0, 4)) < first) continue;
      const q = j.ended.slice(0, 4) + ' Q' + Math.ceil(Number(j.ended.slice(5, 7)) / 3);
      if (!g.has(q)) g.set(q, []);
      g.get(q).push(j[k]);
    }
    return [...g.keys()].sort().map(q => ({ q, n: g.get(q).length, median: median(g.get(q)) }));
  }

  // ----- the summary for people outside Quorum: no names, clients, jobs or fees -----
  const r1 = x => x == null ? '–' : String(Math.round(x * 10) / 10);
  const longDay = d => d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
  const VERDICT = { less: 'lower than before', more: 'higher than before', same: 'no clear change', few: 'too few jobs to tell' };
  // What a share link shows, as numbers. The function app keeps only what it knows from this
  // (functions/src/share-core.js), so anything new has to be added there too.
  function shareStats(u, cmp, yrs, estimated) {
    const out = { usage: {
      people: u.people.length, active: u.activeNow, counting: u.counting, from: u.from,
      pages: u.pages.filter(p => p.page !== 'usage').map(p => ({ page: p.page, people: p.people, visits: p.opens })),
      weeks: u.active.map((w, i) => ({ week: w.week, people: w.n, sheets: u.sheetWeeks[i].saved })), prs: { made: u.prs.made, all: u.prs.all, first: u.prs.first }, decisions: u.decisions.approved + u.decisions.changes + u.decisions.declined
    } };
    if (cmp) {
      // Hours against the fee would give the rate away, so only the change is shared.
      const enough = (yrs || []).filter(r => r.n >= 3 * MIN && r.type !== 'No type'), hide = (k, v) => k === 'perK' ? null : v;
      out.speed = { from: cmp.from, estimated: !!estimated,
        rows: flat(cmp).filter((t, i) => !i || t.before >= MIN && t.after >= MIN).map(t => Object.assign(t, { measures: t.measures.map(m => Object.assign(m, { before: hide(m.k, m.before), after: hide(m.k, m.after) })) })),
        years: enough.map(r => ({ type: r.type, measures: r.measures.map(m => ({ k: m.k, verdict: m.verdict, years: m.years.map(y => ({ year: y.year, n: y.n, median: hide(m.k, y.median), change: y.change })) })) })) };
    }
    return out;
  }
  function shareText(u, cmp, yrs, estimated) {
    const out = ['Quorum dashboard: usage and speed, ' + longDay(u.today), ''];
    out.push('USAGE, LAST FOUR WEEKS', '- ' + u.activeNow + ' of ' + u.people.length + ' people used it');
    u.pages.filter(p => p.page !== 'usage').forEach(p => out.push('- ' + p.label + ': ' + p.people + (p.people === 1 ? ' person, ' : ' people, ') + p.opens + (p.opens === 1 ? ' visit' : ' visits')));
    if (u.counting) out.push('- Page visits have been counted since ' + longDay(u.counting));
    out.push('', 'WORK DONE IN IT, SINCE ' + longDay(u.from).toUpperCase());
    if (u.prs.all) out.push('- New enquiries set up in the dashboard: ' + u.prs.made + ' of ' + u.prs.all + ' since ' + longDay(u.prs.first));
    out.push('- Fee proposals decided: ' + (u.decisions.approved + u.decisions.changes + u.decisions.declined));
    const full = u.sheetWeeks.slice(0, -1).slice(-4);
    out.push('- Timesheets saved in the last four full weeks: ' + full.map(w => w.saved).join(', ') + ' (of ' + u.people.length + ' people)');
    if (cmp) {
      out.push('', 'SPEED: JOBS FINISHED SINCE ' + longDay(cmp.from).toUpperCase() + ' (' + cmp.all.after + ') AGAINST THE YEAR BEFORE (' + cmp.all.before + ')');
      const line = (row, m) => {
        const x = row.measures.find(y => y.k === m.k), pct = x.change == null ? '' : (x.change > 0 ? '+' : '') + Math.round(x.change * 100) + '%';
        // Hours against the fee would give the rate away, so only the change is shared.
        return m.label + ': ' + (m.k === 'perK' ? (pct || '–') : r1(x.before.median) + ' before, ' + r1(x.after.median) + ' now' + (pct ? ' (' + pct + ')' : '')) + ', ' + VERDICT[x.verdict];
      };
      MEASURES.forEach(m => out.push('- ' + line(cmp.all, m)));
      cmp.types.filter(t => t.before >= MIN && t.after >= MIN).forEach(t => out.push('- ' + t.type + ' jobs. ' + MEASURES.map(m => line(t, m)).join('; ')));
      const all = (yrs || [])[0];
      if (all && all.measures[0].years.length > 1) {
        out.push('', 'SPEED: ALL JOBS BY THE YEAR THEY FINISHED');
        MEASURES.forEach(m => {
          const x = all.measures.find(y => y.k === m.k), pct = c => (c > 0 ? '+' : '') + Math.round(c * 100) + '%';
          out.push('- ' + m.label + ': ' + x.years.map((y, i) => y.year + ' ' + (m.k !== 'perK' ? r1(y.median) : i ? pct(y.change) : '(start)')).join(', ') + ', ' + VERDICT[x.verdict]);
        });
      }
      if (estimated) out.push('', 'Hours include an estimate for weeks in which a timesheet was not filled in.');
      out.push('', 'Figures are for the middle job of each group, from the timesheets. Jobs differ in size and kind, and many things changed over this time, so a difference does not show its cause.');
    }
    return out.join('\n');
  }

  // ----- reading from Microsoft 365 -----
  // deps: { graph, config { dataDrive, owner, shareUrl }, ts (qprTimesheets api), now() -> Date, token(), fetch() }
  function create(deps) {
    const { graph, config } = deps;
    const json = t => JSON.parse(String(t).replace(/^\uFEFF/, ''));
    const url = f => f['@microsoft.graph.downloadUrl'];
    // fn for every item, eight at a time.
    async function each(items, fn) { let i = 0; const lane = async () => { while (i < items.length) await fn(items[i++]); }; await Promise.all(Array.from({ length: 8 }, lane)); }
    async function listing(body) { const out = (body.value || []).slice(); let next = body['@odata.nextLink']; while (next) { const r = await graph.get(next); out.push(...(r.value || [])); next = r['@odata.nextLink']; } return out; }

    // Everything summarise() needs. missed: how many files or folders could not be read.
    async function read(progress) {
      const say = progress || (() => {}), today = localDay(deps.now());
      const from = addDays(mondayOf(today), -7 * (WEEKS - 1));
      const raw = { people: await deps.ts.people(), logs: [], sheets: [], prs: [], decisions: [], missed: 0 };
      say('Reading the counts and the timesheets…');
      // Someone with a folder but not on the People list (a master who fills in no timesheet) is counted too.
      const had = new Set(raw.people.map(p => lower(p.upn)));
      const folders = await graph.all('/drives/' + config.dataDrive + '/root:/' + enc('Timesheets/People') + ':/children?$select=id,name,folder&$top=200');
      for (const f of folders) if (f.folder && !had.has(lower(f.name))) raw.people.push({ upn: lower(f.name), name: f.name.split('@')[0].split('.').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') });
      const got = await graph.batch(raw.people.map(p => ({ id: p.upn, url: '/drives/' + config.dataDrive + '/root:/' + enc('Timesheets/People/' + lower(p.upn)) + ':/children?$top=200' })));
      const files = [];
      for (const p of raw.people) {
        const r = got.get(p.upn);
        if (!r || r.status !== 200) { if (!r || r.status !== 404) raw.missed++; continue; }
        for (const f of await listing(r.body)) {
          const u = /^usage-(\d{4}-\d\d)\.json$/.exec(f.name), w = /^(\d{4}-\d\d-\d\d)\.json$/.exec(f.name);
          if (u && u[1] >= from.slice(0, 7) || w) files.push({ upn: p.upn, f, log: !!u });
        }
      }
      await each(files, async x => {
        try {
          const v = json(await graph.text(url(x.f)));
          if (x.log) raw.logs.push({ upn: x.upn, days: v.days || {} });
          else raw.sheets.push({ upn: x.upn, week: v.week, status: v.status, hours: (v.lines || []).reduce((a, l) => a + (Number(l.hours) || 0), 0), at: v.submittedAt || v.updatedAt });
        } catch (e) { raw.missed++; }
      });
      // This year's PR folders, and last year's while the twelve weeks reach back into it.
      for (let y = Number(from.slice(0, 4)); y <= Number(today.slice(0, 4)); y++) {
        say('Reading the ' + y + ' PR folders…');
        let root;
        try { root = await graph.get('/users/' + encodeURIComponent(config.owner) + '/drive/root:/' + enc(String(y).slice(2) + '000 (' + y + ')/Prospects') + '?$select=id,parentReference'); }
        catch (e) { if (e.status === 404) continue; throw e; }
        const base = '/drives/' + root.parentReference.driveId + '/items/';
        const folders = (await graph.all(base + root.id + '/children?$select=id,name,folder,createdDateTime&$top=200')).filter(x => x.folder && /^PR\d{3}-\d\d/i.test(x.name));
        const res = await graph.batch(folders.map(f => ({ id: f.id, url: base + f.id + ':/' + enc(DASH) + ':/children' })));
        const reads = [];
        for (const f of folders) {
          const pr = { num: f.name.slice(0, 8).toUpperCase(), opened: f.createdDateTime }, r = res.get(f.id);
          raw.prs.push(pr);
          if (!r || r.status !== 200) { if (!r || r.status !== 404) raw.missed++; continue; }
          for (const k of r.body.value || []) if (/^(pr\.json|decision-history\.jsonl)$/i.test(k.name)) reads.push({ pr, k });
        }
        await each(reads, async ({ pr, k }) => {
          try {
            const t = await graph.text(url(k));
            if (/^pr\.json$/i.test(k.name)) { const v = json(t); if (v.createdAt) { pr.by = v.createdBy; pr.at = v.createdAt; } if (v.job) { pr.jobBy = v.job.by; pr.jobAt = v.job.at; } }
            else for (const line of t.split('\n')) { if (!line.trim()) continue; try { const d = json(line); raw.decisions.push({ by: d.by, at: d.at, status: d.status }); } catch (e) { /* half a line */ } }
          } catch (e) { raw.missed++; }
        });
      }
      return raw;
    }
    const today = () => localDay(deps.now());
    async function finance() { const r = await deps.ts.readJson('Admin/finance.json'); return r ? r.value : null; }
    // The day the comparison is made from and the share link in use, the same for all masters.
    async function saved() { const r = await deps.ts.readJson(SETTINGS), v = (r && r.value) || {}; return { from: v.from || '2026-10-01', link: v.link || null }; }
    async function save(change) { await deps.ts.writeJson(SETTINGS, Object.assign({ schema: 1 }, await saved(), change)); }
    // Makes, updates or turns off a share link: { action: 'make', days, stats }, { action: 'update', key, stats }, { action: 'off', key }.
    async function share(body) {
      let r;
      try { r = await deps.fetch(config.shareUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await deps.token() }, body: JSON.stringify(body) }); }
      catch (e) { throw new Error('The share service did not answer. Try again in a minute.'); }
      const v = await r.json().catch(() => ({}));
      if (!r.ok || !v.ok) { const e = new Error(v.error || 'The share service did not answer (' + r.status + ').'); e.status = r.status; throw e; }
      return v;
    }
    return { read, today, finance, saved, save, share };
  }

  return { create, summarise, personOf, compare, flat, years, withEstimates, quarters, finishedJobs, zScore, median, shareText, shareStats, mondayOf, addDays, MEASURES, VERDICT, PAGES, DID, MIN };
});
