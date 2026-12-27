// Usage counts: how many times a day somebody opened each dashboard page, and a few things done there
// that leave no other record. Each person's counts are in their own folder, which only they and the
// masters (people who can open Timesheets/Admin) can open:
//
//   Timesheets/People/<sign-in name>/usage-2026-12.json
//   { schema, month, days: { "2026-12-28": { visits: { newpr: 2 }, did: { "reply-drafted": 1 } } } }
//
// Only counts are kept: no times, no clients or jobs, nothing that was typed or looked at. Opening a page
// again within half an hour is the same visit. PRs created, decisions and timesheets are not counted here,
// because they leave a dated record already (usage-api.js reads those). Nothing here may ever get in the
// way of a page: every failure is quiet, and counts that could not be saved wait for the next page.
//
// create() uses no browser objects, so scripts/check.js can run it in Node with a fake Graph.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); return; }
  root.qprUsageLog = factory();
  root.qprUsageLog.start(root);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PAGES = ['proposals', 'live', 'timesheet', 'finance', 'suggestions', 'newpr', 'design', 'usage'];
  const VISIT = 30 * 60000, WAITING = 'qpr-usage-waiting', SEEN = 'qpr-usage-seen';
  const lower = v => String(v || '').trim().toLowerCase();
  const pad = n => String(n).padStart(2, '0');
  const dayOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const pageOf = path => { const f = lower(String(path).split(/[?#]/)[0].split('/').pop()).replace(/\.html$/, ''); return !f || f === 'index' ? 'proposals' : f; };

  // Adds the days of `more` to `days`.
  function merge(days, more) {
    for (const d in more) for (const kind in more[d]) for (const k in more[d][kind]) {
      const day = days[d] || (days[d] = {}), m = day[kind] || (day[kind] = {});
      m[k] = (Number(m[k]) || 0) + more[d][kind][k];
    }
    return days;
  }

  // deps: { graph, config { dataDrive }, account, now() -> Date, store { get(key), set(key, value) } }
  function create(deps) {
    const { graph, store } = deps, who = lower(deps.account);
    const at = rel => '/drives/' + deps.config.dataDrive + '/root:/' + ('Timesheets/' + rel).split('/').map(encodeURIComponent).join('/');
    const waiting = () => { const w = store.get(WAITING); return w && w.who === who ? w.days : {}; };
    const keep = days => store.set(WAITING, Object.keys(days).length ? { who, days } : null);

    function count(kind, key) { keep(merge(waiting(), { [dayOf(deps.now())]: { [kind]: { [key]: 1 } } })); }
    function visit(page) {
      if (!PAGES.includes(page)) return false;
      const seen = store.get(SEEN) || {}, t = deps.now().getTime(), last = seen[page] || 0;
      seen[page] = t; store.set(SEEN, seen);
      if (t - last < VISIT) return false;
      count('visits', page);
      return true;
    }
    const did = what => count('did', what);

    // One month's counts into its file: only if nobody (another tab) saved it meanwhile, else again.
    async function add(month, more) {
      const file = at('People/' + who + '/usage-' + month + '.json');
      for (let attempt = 0; attempt < 4; attempt++) {
        let f = null, had = {};
        try { f = await graph.get(file); } catch (e) { if (e.status !== 404) throw e; }
        if (f) { const t = await graph.text(f['@microsoft.graph.downloadUrl']); try { had = JSON.parse(t.replace(/^\uFEFF/, '')).days || {}; } catch (e) { had = {}; } }
        try { await graph.putText(file + ':/content' + (f ? '' : '?@microsoft.graph.conflictBehavior=fail'), JSON.stringify({ schema: 1, month, days: merge(had, more) }), f ? f.eTag : undefined); return; }
        catch (e) { if (e.status !== 412 && e.status !== 409) throw e; }
      }
      const e = new Error('busy'); e.status = 409; throw e;
    }
    let saving = null;
    async function save() {
      const days = waiting(), months = {};
      if (!who || !Object.keys(days).length) return;
      keep({});
      for (const d in days) (months[d.slice(0, 7)] = months[d.slice(0, 7)] || {})[d] = days[d];
      for (const m in months) {
        try { await add(m, months[m]); }
        // 403: no folder of their own yet (not on the People list), so there is nowhere to keep counts.
        catch (e) { if (e.status !== 403) keep(merge(waiting(), months[m])); }
      }
    }
    const flush = () => { saving = (saving || Promise.resolve()).then(save).catch(() => {}); return saving; };
    // Whether this person is a master: they get the link to the Usage page.
    const master = () => graph.get(at('Admin/settings.json') + '?$select=id').then(() => true, e => { if (e.status === 403 || e.status === 404) return false; throw e; });
    return { visit, did, flush, master };
  }

  // On a page: counts the visit a few seconds after it opens, once somebody is signed in.
  function start(win) {
    const doc = win.document, auth = win.qprAuth;
    if (!doc || !auth || !win.qprGraph) return;
    const store = {
      get: k => { try { return JSON.parse(win.localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
      set: (k, v) => { try { if (v === null) win.localStorage.removeItem(k); else win.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } }
    };
    let log = null;
    const ready = () => {
      if (log) return log;
      const s = auth.status();
      if (!s.signedIn || !s.account) return null;
      const graph = win.qprGraph.create({ fetch: (u, o) => win.fetch(u, o), token: () => auth.token() });
      log = create({ graph, config: win.qprConfig, account: s.account, now: () => new Date(), store });
      return log;
    };
    // Called by the pages: qprDid('reply-drafted').
    win.qprDid = what => { try { const l = ready(); if (l) { l.did(what); l.flush(); } } catch (e) { /* never in the way */ } };
    const link = () => {
      const nav = doc.querySelector('.navlinks');
      if (!nav || nav.querySelector('a[href="usage.html"]')) return;
      const a = doc.createElement('a'); a.href = 'usage.html'; a.textContent = 'Usage';
      if (win.qpr && win.qpr.native && (win.qpr.apiVersion || 1) < 3) { a.target = '_blank'; a.rel = 'noopener'; }
      nav.style.flexWrap = 'wrap';
      nav.appendChild(a);
    };
    const note = () => {
      const app = doc.getElementById('app');
      if (!app || doc.getElementById('usagenote')) return;
      const p = doc.createElement('p'); p.id = 'usagenote'; p.className = 'muted'; p.style.cssText = 'text-align:center;padding:0 24px 24px;margin:0';
      p.textContent = 'The dashboard counts which pages you open and how often, to see what is useful. Dmitry, Joel and Katie can see the counts. It does not record what you type or which jobs you look at.';
      app.appendChild(p);
    };
    if (auth.status().signedIn) { note(); if (store.get('qpr-master')) link(); }
    let tries = 0;
    const begin = async () => {
      let l = null;
      try { l = ready(); } catch (e) { return; }
      if (!l) { if (++tries < 20) win.setTimeout(begin, 3000); return; }
      note();
      try { l.visit(pageOf(win.location.pathname)); await l.flush(); const m = await l.master(); store.set('qpr-master', m); if (m) link(); } catch (e) { /* never in the way */ }
    };
    win.setTimeout(begin, 4000);
  }

  return { create, start, merge, pageOf, dayOf, PAGES };
});
