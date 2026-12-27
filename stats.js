// The page behind a share link: the dashboard's statistics for people outside Quorum. Nobody signs in. The key
// is the part of the address after #, which browsers do not send to the website. What it shows comes from the
// function app (functions/src/share-core.js), which holds numbers only.
(function () {
  'use strict';
  const U = window.qprUsage, { el, day, n, table, tile, columns, yearsTable, compareTable } = window.qprUsageView;
  const $ = s => document.querySelector(s);
  let measure = 'perK', shown = '';

  function renderUse(u) {
    const box = $('#use'), full = u.weeks.slice(0, -1), last = full[full.length - 1]; box.hidden = false; box.textContent = '';
    box.append(el('h2', { text: 'Who uses it' }), el('div', { cls: 'tiles' }, [
      tile('People, last four weeks', u.active + ' of ' + u.people, 'opened a page or did something in it'),
      last ? tile('Timesheets, week of ' + day(last.week), last.sheets + ' of ' + u.people, 'filled in here') : null,
      tile('New enquiries set up here', u.prs.all ? u.prs.made + ' of ' + u.prs.all : '0', u.prs.first ? 'since ' + day(u.prs.first, true) : ''),
      tile('Fee proposals decided here', String(u.decisions), 'in twelve weeks')
    ].filter(Boolean)), el('h3', { text: 'People using it each week' }),
    columns(u.weeks.map(w => ({ label: day(w.week), value: w.people, tip: ['Week of ' + day(w.week), n(w.people, 'person', 'people') + ' used it', n(w.sheets, 'timesheet', 'timesheets') + ' for that week'] })), 'People using the dashboard each week'));
    if (u.counting) box.append(el('p', { cls: 'muted', text: 'Page visits have been counted since ' + day(u.counting, true) + ', so earlier weeks look quieter than they were.' }));
    if (u.pages.length) box.append(el('h3', { text: 'Pages, last four weeks' }), table([['Page'], ['People', 1], ['Visits', 1]], u.pages.map(p => el('tr', null, [el('td', { text: U.PAGES[p.page] || p.page }), el('td', { cls: 'r', text: String(p.people) }), el('td', { cls: 'r', text: String(p.visits) })]))));
  }
  function renderSpeed(v, thisYear) {
    const box = $('#speed'); box.textContent = ''; box.hidden = !v;
    if (!v) return;
    box.append(el('h2', { text: 'Time spent on jobs' }));
    if (v.years.length) {
      const sm = el('select', null, U.MEASURES.map(m => el('option', { value: m.k, text: m.k === 'perK' ? 'Hours against the fee, change' : m.label, selected: m.k === measure }))), out = el('div');
      const draw = () => { measure = sm.value; out.textContent = ''; out.append(yearsTable(v.years, measure, thisYear)); };
      sm.addEventListener('change', draw); draw();
      box.append(el('h3', { text: 'Year by year' }), el('div', { cls: 'ctl' }, [el('label', null, ['Show', sm])]), out);
    }
    if (v.rows.length) box.append(el('h3', { text: 'Jobs finished since ' + day(v.from, true) + ', against the year before' }), compareTable(v.rows));
    box.append(el('p', { cls: 'muted', text: 'Each figure is the middle job of its group, from the timesheets. ' + (v.estimated ? 'Hours include an estimate for weeks in which a timesheet was not filled in. ' : '') + '“No clear change” means the difference is no bigger than jobs normally vary. Jobs differ in size and kind, and many things changed over this time, so a difference does not show its cause.' }));
  }

  async function load() {
    const key = location.hash.slice(1), stop = t => { $('#banner').hidden = false; $('#banner').textContent = t; $('#sub').textContent = ''; $('#use').hidden = $('#speed').hidden = true; shown = ''; };
    if (!key) { stop('This page needs the whole link you were sent.'); return; }
    let r, v;
    try { r = await fetch(window.qprConfig.shareUrl + '/' + encodeURIComponent(key), { cache: 'no-store' }); v = await r.json(); } catch (e) { r = null; }
    if (r && r.status === 404) { stop((v && v.error) || 'This link does not work any more.'); return; }
    // A hiccup leaves the figures that are on the screen.
    if (!r || !r.ok) { if (!shown) stop('The statistics could not be loaded. Try again in a minute.'); return; }
    $('#banner').hidden = true;
    const at = new Date(v.at);
    $('#sub').textContent = 'Figures as of ' + at.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (shown === v.at) return;
    shown = v.at;
    renderUse(v.stats.usage); renderSpeed(v.stats.speed, String(at.getFullYear()));
  }
  window.addEventListener('hashchange', load);
  // Kept up to date while it is open.
  setInterval(() => { if (!document.hidden) load(); }, 5 * 60000);
  load();
})();
