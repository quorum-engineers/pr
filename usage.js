// The Usage page: who uses the dashboard and for what, and whether jobs take less time than they did.
// For masters (people who can open Timesheets/Admin). Data layer: usage-api.js; the counting: usage-log.js.
(async function () {
  'use strict';
  const auth = window.qprAuth, T = window.qprTimesheets, U = window.qprUsage;
  const { el, day, r1, n, table, tile, columns, yearsTable, compareTable } = window.qprUsageView;
  const $ = s => document.querySelector(s);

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
  const api = U.create({ graph, config: window.qprConfig, ts, now: () => new Date(), token: () => auth.token(), fetch: (url, opts) => window.fetch(url, opts) });
  $('#app').hidden = false;
  $('#signout').addEventListener('click', () => auth.signOut());

  let use = null, recorded = null, cmp = null, years = [], from = '', link = null, measure = 'perK', type = '', estimate = true;

  // ----- who uses it -----
  function renderUse() {
    const u = use, box = $('#use'), full = u.sheetWeeks.slice(0, -1), last = full[full.length - 1], total = u.people.length;
    box.hidden = false; box.textContent = '';
    const decided = u.decisions.approved + u.decisions.changes + u.decisions.declined;
    box.append(el('h2', { text: 'Who uses it' }),
      el('div', { cls: 'tiles' }, [
        tile('People, last four weeks', u.activeNow + ' of ' + total, 'opened a page or did something in it'),
        tile('Timesheets, week of ' + day(last.week), last.saved + ' of ' + total, last.submitted + ' submitted'),
        tile('New PRs made here', u.prs.all ? u.prs.made + ' of ' + u.prs.all : '0', 'since ' + day(u.prs.first, true)),
        tile('Proposals decided here', String(decided), u.decisions.approved + ' approved, ' + u.decisions.changes + ' for changes, ' + u.decisions.declined + ' declined, in 12 weeks')
      ]),
      el('h3', { text: 'People using it each week' }),
      columns(u.active.map((w, i) => ({ label: day(w.week), value: w.n, tip: ['Week of ' + day(w.week), n(w.n, 'person', 'people') + ' used it', n(u.sheetWeeks[i].saved, 'timesheet', 'timesheets') + ' for that week'] })), 'People using the dashboard each week'),
      el('p', { cls: 'muted', text: u.counting ? 'Page visits have been counted since ' + day(u.counting, true) + '. Before that only people who made a PR, decided on a proposal or saved a timesheet show, so earlier weeks look quieter than they were.' : 'Page visits have not been counted yet. So far this shows only people who made a PR, decided on a proposal or saved a timesheet.' }));
    if (u.pages.length) box.append(el('h3', { text: 'Pages, last four weeks' }), table([['Page'], ['People', 1], ['Visits', 1]], u.pages.map(p => el('tr', null, [el('td', { text: p.label }), el('td', { cls: 'r', text: String(p.people) }), el('td', { cls: 'r', text: String(p.opens) })]))));
    const also = Object.keys(u.did).filter(k => U.DID[k]).map(k => u.did[k] + ' ' + U.DID[k]);
    if (also.length) box.append(el('p', { text: 'Also done in the last four weeks: ' + also.join(', ') + '.' }));
    box.append(el('h3', { text: 'People' }), table([['Person'], ['Last used'], ['Days used, last 4 weeks', 1], ['Timesheets, last 4 full weeks', 1], ['PRs made', 1], ['Decisions', 1], ['Pages they open']],
      u.people.map(p => el('tr', null, [el('td', { style: 'white-space:nowrap', text: p.name }), el('td', { style: 'white-space:nowrap' }, [p.last ? document.createTextNode(day(p.last)) : el('span', { cls: 'pill p-late', text: p.everSheet ? 'Not in 12 weeks' : 'Never' })]),
        el('td', { cls: 'r', text: String(p.days) }), el('td', { cls: 'r', text: p.sheets + ' of 4' }), el('td', { cls: 'r', text: String(p.prs) }), el('td', { cls: 'r', text: String(p.decisions) }), el('td', { text: p.pages.join(', ') || '–' })]))));
  }

  // ----- whether jobs take less time -----
  function renderSpeed() {
    const box = $('#speed'); box.hidden = false; box.textContent = '';
    box.append(el('h2', { text: 'Do jobs take less time?' }));
    if (!recorded) { box.append(el('p', { text: 'There are no figures yet. Open Project finance and press Update figures, then come back.' })); return; }
    const est = U.withEstimates(recorded), cache = estimate ? est.cache : recorded;
    cmp = U.compare(cache, from); years = U.years(cache);
    const thisYear = api.today().slice(0, 4), age = Math.floor((Date.now() - Date.parse(recorded.updated)) / 86400000);
    const tick = el('input', { type: 'checkbox', checked: estimate });
    tick.addEventListener('change', () => { estimate = tick.checked; renderSpeed(); });
    const sm = el('select', null, U.MEASURES.map(m => el('option', { value: m.k, text: m.label, selected: m.k === measure })));
    box.append(el('p', { cls: 'muted', text: 'Hours come from the timesheet workbooks, as read by Project finance ' + (age > 0 ? n(age, 'day', 'days') + ' ago' : 'today') + (age > 7 ? '. Press Update figures there for the latest.' : '.') }),
      el('h3', { text: 'Year by year' }),
      el('div', { cls: 'ctl' }, [el('label', null, ['Show', sm]), el('label', { cls: 'tick' }, [tick, 'Allow for missing timesheets'])]));
    const yearly = el('div'), chart = el('div', { style: 'display:flex;flex-direction:column;gap:10px' });
    const st = el('select', null, [el('option', { value: '', text: 'All jobs' })].concat(cmp.types.map(t => el('option', { value: t.type, text: t.type, selected: t.type === type }))));
    const draw = () => {
      measure = sm.value; type = st.value; chart.textContent = ''; yearly.textContent = '';
      yearly.append(yearsTable(years.filter(r => r.n >= 3 * U.MIN), measure, thisYear));
      const m = U.MEASURES.find(x => x.k === measure), qs = U.quarters(cache, measure, type);
      if (!qs.length) { chart.append(el('p', { cls: 'muted', text: 'No finished jobs of this type.' })); return; }
      chart.append(columns(qs.map(q => ({ label: q.q, value: q.median, tip: [q.q, r1(q.median) + ' ' + m.unit, 'middle of ' + n(q.n, 'finished job', 'finished jobs')] })), m.label + ' by quarter'),
        el('details', null, [el('summary', { text: 'Show as a table' }), table([['Quarter finished'], [m.label, 1], ['Jobs', 1]], qs.map(q => el('tr', null, [el('td', { text: q.q }), el('td', { cls: 'r', text: r1(q.median) }), el('td', { cls: 'r', text: String(q.n) })])))]));
    };
    sm.addEventListener('change', draw); st.addEventListener('change', draw);
    const added = Object.keys(est.added).filter(y => years[0] && years[0].measures[0].years.some(q => q.year === y)).map(y => y + ': ' + Math.round(est.added[y] * 100) + '%');
    box.append(yearly, el('p', { cls: 'muted', text: 'Each figure is the middle job of the year it finished in. Hours for each £1,000 of fee is the fairest measure: hours per job also go up when the jobs get bigger. ' + (estimate
      ? 'These are estimates: where someone has blank timesheet weeks, beyond the usual holidays, their other hours around that time are scaled up to make good. Hours added: ' + added.join(', ') + '.'
      : 'These are the hours as recorded, without making good for blank timesheet weeks.') }));
    const date = el('input', { type: 'date', value: from, max: api.today(), min: '2024-01-01' });
    date.addEventListener('change', async () => {
      if (!/^20\d\d-\d\d-\d\d$/.test(date.value) || date.value < '2024-01-01') return;
      from = date.value; renderSpeed();
      try { await api.save({ from }); } catch (e) { fail('Could not save the date: ' + (e.message || e)); }
    });
    box.append(el('h3', { text: 'By quarter' }), el('div', { cls: 'ctl' }, [el('label', null, ['Jobs', st])]), chart,
      el('h3', { text: 'Before and after a date' }), el('div', { cls: 'ctl' }, [el('label', null, ['Compare jobs finished since', date])]), compareTable(U.flat(cmp)),
      el('p', { cls: 'muted', text: 'Before: the twelve months up to ' + day(from, true) + '. “No clear change” means the difference is no bigger than jobs normally vary; under ' + U.MIN + ' jobs on either side is too few to tell. A difference does not show its cause.' }));
    draw();
  }

  // ----- the share link -----
  const linkUrl = key => new URL('stats.html', location.href).href.split(/[?#]/)[0] + '#' + key;
  const stats = withSpeed => U.shareStats(use, withSpeed && cmp ? cmp : null, years, estimate);
  function renderLink(say) {
    const box = $('#link'), l = link; box.textContent = '';
    const note = el('span', { cls: 'muted', role: 'status', text: say || '' });
    const run = async (btn, words, fn) => { btn.disabled = true; note.textContent = words; try { renderLink(await fn()); } catch (e) { btn.disabled = false; note.textContent = e.message || String(e); } };
    const shut = el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: () => { box.hidden = true; $('#linkbtn').focus(); } });
    box.append(el('h2', { text: 'Share link' }), el('p', { cls: 'muted', text: 'A page for people outside Quorum, without signing in. It shows how many people use each page and how much is done in the dashboard, with no names, clients, jobs or fees. Anyone who has the link can open it and pass it on. The figures on it are brought up to date each time Dmitry, Joel or Katie opens the Usage page.' }));
    if (l) {
      const url = el('input', { id: 'linkurl', readonly: true, value: linkUrl(l.key), 'aria-label': 'Share link' });
      const off = el('button', { cls: 'btn', type: 'button', text: 'Turn off', onclick: () => run(off, 'Turning it off…', async () => { await api.share({ action: 'off', key: l.key }); link = null; await api.save({ link: null }); return 'Turned off. The old link shows nothing now.'; }) });
      box.append(el('div', { cls: 'ctl' }, [url, el('button', { cls: 'btn primary', type: 'button', text: 'Copy', onclick: async () => { try { await navigator.clipboard.writeText(url.value); note.textContent = 'Copied.'; } catch (e) { url.select(); note.textContent = 'Press Ctrl+C to copy.'; } } }), el('a', { cls: 'btn', href: url.value, target: '_blank', rel: 'noopener', text: 'Open' }), off, shut]),
        el('p', { cls: 'muted', text: 'Works until ' + day(l.until.slice(0, 10), true) + '. ' + (l.speed ? 'It includes the speed figures.' : 'It does not include the speed figures.') }), note);
      return;
    }
    const days = el('select', null, [[7, '7 days'], [30, '30 days'], [90, '90 days']].map(d => el('option', { value: d[0], text: d[1], selected: d[0] === 30 })));
    const speed = el('input', { type: 'checkbox' });
    const make = el('button', { cls: 'btn primary', type: 'button', text: 'Make a link', onclick: () => run(make, 'Making the link…', async () => {
      const r = await api.share({ action: 'make', days: Number(days.value), stats: stats(speed.checked) });
      const made = { key: r.key, until: r.until, speed: speed.checked };
      // If it cannot be remembered here nobody could turn it off again, so it is not left working.
      try { await api.save({ link: made }); } catch (e) { await api.share({ action: 'off', key: r.key }); throw e; }
      link = made; return 'Ready.';
    }) });
    box.append(el('div', { cls: 'ctl' }, [el('label', null, ['Works for', days]), el('label', { cls: 'tick' }, [speed, 'Include the speed figures']), make, shut]), note);
  }
  $('#linkbtn').addEventListener('click', () => { renderLink(); $('#link').hidden = false; $('#link').scrollIntoView({ block: 'start' }); });
  // A link that is in use gets the figures just read.
  async function refreshLink() {
    // Without the hours (they could not be read) the link keeps what it has.
    if (!link || (link.speed && !cmp)) return;
    if (!(Date.parse(link.until) > Date.now())) { link = null; return; }
    try { await api.share({ action: 'update', key: link.key, stats: stats(link.speed) }); }
    catch (e) { if (e.status === 404) link = null; else fail('The share link still shows the older figures: ' + (e.message || e)); }
  }

  // ----- the summary to share -----
  $('#sharebtn').addEventListener('click', () => { $('#sharetext').value = U.shareText(use, cmp, years, estimate); $('#copied').textContent = ''; $('#share').hidden = false; $('#sharetext').focus(); $('#share').scrollIntoView({ block: 'start' }); });
  $('#closeshare').addEventListener('click', () => { $('#share').hidden = true; $('#sharebtn').focus(); });
  $('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#sharetext').value); $('#copied').textContent = 'Copied.'; }
    catch (e) { $('#sharetext').select(); $('#copied').textContent = 'Press Ctrl+C to copy.'; }
  });

  // ----- start -----
  const errs = [];
  function fail(t) { errs.push(t); $('#banner').hidden = false; $('#banner').textContent = errs.join(' '); }
  async function load() {
    errs.length = 0; $('#banner').hidden = true; $('#refresh').disabled = true;
    const speed = (async () => {
      try { const [f, s] = await Promise.all([api.finance(), api.saved()]); recorded = f; from = s.from; link = s.link; renderSpeed(); } catch (e) { fail('Could not read the hours: ' + (e.message || e)); }
    })();
    try {
      const raw = await api.read(t => { $('#sub').textContent = t; });
      use = U.summarise(raw, api.today());
      renderUse();
      if (raw.missed) fail(n(raw.missed, 'file or folder', 'files or folders') + ' could not be read, so the counts may be a little low. Refresh to try again.');
      $('#sub').textContent = me.name + ' · up to ' + day(use.today, true);
    } catch (e) { fail('Could not read the usage: ' + (e.message || e)); $('#sub').textContent = me.name; }
    await speed;
    $('#sharebtn').disabled = $('#linkbtn').disabled = !use; $('#refresh').disabled = false;
    if (use) await refreshLink();
  }
  let me;
  try {
    const S = await ts.setup(); me = S.me;
    if (!S.manager) { $('#sub').textContent = me.name; fail('This page is for Dmitry, Joel and Katie.'); $('#refresh').disabled = true; return; }
  } catch (e) { $('#sub').textContent = 'Could not open the dashboard data: ' + (e.message || e); return; }
  $('#refresh').addEventListener('click', load);
  await load();
})();
