// Starts the dashboard page. Inside the desktop app, window.qpr is already there (src/preload.js)
// and reads the synced folders on the PC, so the screen starts straight away. In a browser it
// finishes or asks for the Microsoft sign-in and sets up window.qpr from web/api.js. Either way
// the same screen code (app.js) then runs.
(async function () {
  'use strict';
  const auth = window.qprAuth;
  const $ = s => document.querySelector(s);
  const start = () => { $('#app').hidden = false; const s = document.createElement('script'); s.src = 'app.js?v=mx7lfix2'; document.body.appendChild(s); };
  // The red New PR button and each PR's "Client accepted" button are only for the people who may
  // create PRs and jobs (newpr-api.js checkAccess). The last answer is remembered so the buttons do
  // not flicker; it is checked again on every load.
  function canCreate(graph) {
    const show = ok => {
      window.qprCanCreate = ok;
      $('#newprbtn').hidden = !ok;
      try { localStorage.setItem('qpr-can-create', ok ? '1' : '0'); } catch (e) { /* storage blocked */ }
      window.dispatchEvent(new Event('qpr-can-create'));
    };
    let had = false;
    try { had = localStorage.getItem('qpr-can-create') === '1'; } catch (e) { /* storage blocked */ }
    show(had && auth.status().signedIn);
    if (!graph || !auth.status().signedIn || !window.qprNewPr) return;
    window.qprNewPr.checkAccess(graph, window.qprConfig, auth.status().account).then(r => show(r.allowed), () => { /* keep what was shown */ });
  }
  const graphOf = () => window.qprGraph.create({ fetch: (url, opts) => window.fetch(url, opts), token: () => auth.token() });
  // The Quote column of the Prospect register: a figure there means the proposal went out
  // (app.js moves those PRs out of To do). Needs the Microsoft sign-in.
  // The same read gives the PRs added to the register lately, which show before Claude has written their brief.
  const quotesFrom = graph => { window.qprRegister = () => window.qprNewPr.registerRead(graph, window.qprConfig); };

  if (window.qpr && window.qpr.native) {
    document.body.className = 'native';
    $('#settings').textContent = 'Settings'; $('#dlgtitle').textContent = 'Settings';
    // The Timesheet and Project finance pages open in the app window and use the Microsoft sign-in.
    // Microsoft sends a finished sign-in back to this page, which passes it on to the page that asked.
    // Apps before 0.2.3 (apiVersion 1) cannot show those pages, so there they open in the browser.
    if ((window.qpr.apiVersion || 1) < 2) document.querySelectorAll('.navlinks a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
    else if (/[?&](code|error)=/.test(location.search)) { const r = await auth.init(); if (r.redirecting) return; }
    // In the app the buttons need the Microsoft sign-in the Timesheet page uses; without it they stay hidden.
    canCreate(auth.status().signedIn ? graphOf() : null);
    if (auth.status().signedIn && window.qprNewPr) quotesFrom(graphOf());
    start();
    return;
  }
  const r = await auth.init();
  if (r.redirecting) return; // the sign-in was started from another page of the site
  if (!r.signedIn) {
    if (r.error) { $('#signerr').textContent = r.error; }
    $('#signbtn').addEventListener('click', () => auth.signIn());
    $('#signin').hidden = false;
    return;
  }
  const graph = window.qprGraph.create({
    fetch: (url, opts) => window.fetch(url, opts),
    // When Microsoft wants a fresh sign-in, reloading shows the sign-in screen.
    token: async () => { try { return await auth.token(); } catch (e) { if (e.code === 'not-signed-in') location.reload(); throw e; } }
  });
  window.qpr = window.qprWebApi.create({
    graph, rules: window.qprRules, config: window.qprConfig, auth,
    now: () => new Date(),
    storage: {
      get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
      set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } }
    },
    open: url => { window.open(url, '_blank', 'noopener'); },
    // A new tab opened straight away (browsers only allow that during a click) and pointed at its
    // page once that is ready: a PDF preview, or the reply draft in Outlook on the web.
    tab: () => {
      const w = window.open('', '_blank');
      if (w) { try { w.opener = null; w.document.title = 'Quorum PR Dashboard'; w.document.body.textContent = 'Preparing…'; w.document.body.style.fontFamily = 'Segoe UI, sans-serif'; } catch (e) { /* cosmetic only */ } }
      return {
        go: url => { if (w && !w.closed) w.location.replace(url); else window.open(url, '_blank', 'noopener'); },
        close: () => { if (w && !w.closed) w.close(); }
      };
    },
    blobUrl: (data, type) => URL.createObjectURL(new Blob([data], { type })),
    // Links that start a program on the PC (Claude desktop, Word, PowerPoint).
    launch: url => { location.assign(url); },
    copy: t => navigator.clipboard.writeText(t),
    hash: { get: () => location.hash, on: fn => window.addEventListener('hashchange', fn) }
  });
  // Optional: where OneDrive is synced on this PC, so prompts for Claude desktop can name the local folder.
  const lr = $('#localroot');
  try { lr.value = localStorage.getItem('qpr-local-root') || ''; } catch (e) { /* storage blocked */ }
  lr.addEventListener('change', () => { try { localStorage.setItem('qpr-local-root', lr.value.trim()); } catch (e) { /* storage blocked */ } });
  canCreate(graph);
  if (window.qprNewPr) quotesFrom(graph);
  start();
})();
