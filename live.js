// The Live projects page: every live job's latest drawings, calcs, emails and open actions, laid
// out by the job's Project type. Data layer: live-api.js.
(async function () {
  'use strict';
  const auth = window.qprAuth, T = window.qprTimesheets, L = window.qprLive;
  const $ = s => document.querySelector(s);
  function el(tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') e.textContent = v; else if (k === 'cls') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(c => c !== null && c !== undefined && c !== false && e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }
  const store = {
    get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } }
  };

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
  const st = auth.status();
  const me = { upn: String(st.account || '').toLowerCase(), name: st.name || st.account };
  const api = L.create({ graph, config: window.qprConfig, ts, now: () => new Date(), me, finance: window.qprFinance });
  $('#app').hidden = false;
  $('#signout').addEventListener('click', () => auth.signOut());
  if (window.qpr && window.qpr.native && (window.qpr.apiVersion || 1) < 3) document.querySelectorAll('.navlinks a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });

  // ----- small things -----
  const todayIso = () => new Date().toISOString().slice(0, 10);
  // '19 Nov', or '19 Nov 2025' when it is not this year.
  const day = iso => { if (!iso) return ''; const d = new Date(String(iso).length === 10 ? iso + 'T12:00:00' : iso); return d.toLocaleDateString('en-GB', d.getFullYear() === new Date().getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }); };
  const daysAgo = iso => iso ? Math.max(0, Math.floor((Date.parse(todayIso()) - Date.parse(String(iso).slice(0, 10))) / 86400000)) : null;
  const ago = iso => { const d = daysAgo(iso); return d === null ? '' : d === 0 ? 'today' : d === 1 ? '1 day' : d + ' days'; };
  const initials = n => String(n || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
  const money = x => '£' + Math.round(x || 0).toLocaleString('en-GB');
  const TYPE_CLS = { design: 't-design', report: 't-report', tw: 't-tw' };
  const LEVEL_ICON = { email: '✉', incoming: '📐', visit: '📍', report: '📄', permit: '⚑', investigation: '🔎' };
  const myFirst = String(me.name || '').split(/\s+/)[0].toLowerCase();
  function showErr(where, e) { const box = el('div', { cls: 'err', role: 'alert', text: e ? (e.message || String(e)) : '' }); where.prepend(box); }
  function link(text, href, cls) { return href ? el('a', { cls: cls || 'btn sm', href, target: '_blank', rel: 'noopener', text }) : null; }
  function card(title, extra, kids, cnt) {
    return el('section', { cls: 'card' }, [el('div', { cls: 'row' }, [el('h2', null, [title, cnt ? el('span', { cls: 'cnt', text: cnt }) : null]), extra || null])].concat(kids));
  }
  const pill = (text, cls) => el('span', { cls: 'pill ' + (cls || 'p-grey'), text });
  const ageCls = d => d === null ? 'p-grey' : d >= 5 ? 'p-red' : d >= 2 ? 'p-amb' : 'p-grey';

  // ----- state -----
  let S = null;                        // api.load()
  let filter = store.get('qpr-live-filter') || 'mine';
  let query = '';
  let actions = null;                  // all-actions result for the scanned set: [{...}]
  let scannedFor = '';                 // which filter the actions were read for
  let current = null;                  // api.job() of the open job

  // ----- loading -----
  async function start() {
    $('#sub').textContent = 'Reading the Project List, the job folders and your emails…';
    $('#main').textContent = ''; $('#main').append(el('div', { cls: 'loading', text: 'Loading the live jobs…' }));
    try { S = await api.load(t => { $('#sub').textContent = t; }); }
    catch (e) { $('#sub').textContent = 'Signed in as ' + me.name; $('#main').textContent = ''; showErr($('#main'), e); return; }
    $('#sub').textContent = 'Signed in as ' + me.name + ' · ' + S.jobs.length + ' live jobs';
    $('#supbtn').hidden = false;
    actions = null; scannedFor = '';
    // The pins saved in OneDrive win; pins made in this browser before there was a file are saved there.
    if (Array.isArray(S.pins)) { pins = new Set(S.pins); store.set('qpr-live-pins', S.pins); }
    else if (pins.size) api.savePins([...pins]).catch(() => { /* kept in this browser */ });
    renderFilters(); renderList(); stats(); route();
  }
  $('#refresh').addEventListener('click', start);
  $('#supbtn').addEventListener('click', () => suppliersDialog());

  function isMine(j) {
    return String(j.director || '').toLowerCase() === myFirst || String(j.director || '').toLowerCase().startsWith(myFirst + ' ') || j.threads.some(t => t.last.from === me.upn || t.waiting);
  }
  const matches = (j, q) => (j.code + ' ' + j.name + ' ' + j.client + ' ' + j.director + ' ' + j.type).toLowerCase().includes(q);
  // Completed jobs: only when searching (two characters or more), whoever directs them, newest first.
  function finishedFound() {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return S.finished.filter(j => matches(j, q) && (!['design', 'report', 'tw'].includes(filter) || j.layout === filter))
      .sort((a, b) => b.code.localeCompare(a.code, 'en', { numeric: true }));
  }
  function visible() {
    const q = query.trim().toLowerCase();
    // Pinned jobs are always listed (search still narrows them) and come first, in the order pinned.
    const order = [...pins];
    return S.jobs.filter(j => {
      if (q && !matches(j, q)) return false;
      if (pins.has(j.code)) return true;
      if (filter === 'mine' && !isMine(j)) return false;
      if (['design', 'report', 'tw'].includes(filter) && j.layout !== filter) return false;
      return true;
    }).sort((a, b) => {
      const pa = pins.has(a.code), pb = pins.has(b.code);
      if (pa !== pb) return pa ? -1 : 1;
      if (pa) return order.indexOf(a.code) - order.indexOf(b.code);
      return (actionCount(b) - actionCount(a)) || b.code.localeCompare(a.code, 'en', { numeric: true });
    });
  }

  // ----- pins -----
  // Kept in the person's own OneDrive (so the app, the browser and the phone agree), and in this
  // browser for a quick start.
  let pins = new Set(store.get('qpr-live-pins') || []);
  function pinButton(j, big) {
    const on = pins.has(j.code);
    return el('button', { cls: 'pin' + (on ? ' on' : '') + (big ? ' big' : ''), type: 'button', 'aria-pressed': String(on),
      title: on ? 'Unpin ' + j.code : 'Pin ' + j.code + ' to the top of the list', 'aria-label': (on ? 'Unpin ' : 'Pin ') + j.code,
      onclick: e => { e.preventDefault(); e.stopPropagation(); togglePin(j.code); } }, [pinIcon()]);
  }
  function pinIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16'); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', 'M14 3l7 7-2 2-1-1-4 4 1 4-2 2-4-4-5 5-1-1 5-5-4-4 2-2 4 1 4-4-1-1z');
    svg.appendChild(p); return svg;
  }
  let pinSave = Promise.resolve();
  function togglePin(code) {
    if (pins.has(code)) pins.delete(code); else pins.add(code);
    store.set('qpr-live-pins', [...pins]);
    renderList();
    if (current && current.job && current.job.code === code) { const b = document.querySelector('.phead .pin'); if (b) b.replaceWith(pinButton(current.job, true)); }
    const list = [...pins];
    pinSave = pinSave.then(() => api.savePins(list)).catch(() => { /* kept in this browser; saved next time */ });
  }
  const actionCount = j => actions ? actions.filter(a => a.code === j.code).length : j.threads.filter(t => t.waiting).length;

  function stats() {
    const s = $('#stats'); s.textContent = '';
    const waiting = S.jobs.reduce((a, j) => a + j.threads.filter(t => t.waiting).length, 0);
    const over = S.jobs.filter(j => j.money && j.money.used !== null && j.money.used >= 0.85).length;
    const add = (n, t) => s.append(el('div', null, [el('b', { text: String(n) }), el('span', { text: t })]));
    add(S.jobs.length, 'live jobs');
    add(waiting, 'emails waiting');
    if (actions) add(actions.length, 'open actions');
    if (S.jobs.some(j => j.money)) add(over, 'over 85% of fee');
  }

  // ----- left: the list -----
  function renderFilters() {
    document.querySelectorAll('#filters .chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === filter)));
  }
  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    filter = b.dataset.f; store.set('qpr-live-filter', filter);
    renderFilters(); renderList();
    if (!current) route();
  });
  $('#q').addEventListener('input', e => { query = e.target.value; renderList(); });

  function renderList() {
    const box = $('#list'); box.textContent = '';
    const list = visible(), done = finishedFound();
    if (!list.length && !done.length) { box.append(el('div', { cls: 'empty', text: filter === 'mine' ? 'No jobs found for you. Try “All”.' : query.trim() ? 'No jobs match.' : 'No live jobs match.' })); return; }
    for (const j of list.slice(0, 150)) {
      const n = actionCount(j);
      const badges = [el('span', { cls: 'type ' + TYPE_CLS[j.layout], text: j.type || 'No type' })];
      if (j.status && !/in progress/i.test(j.status)) badges.push(pill(j.status, 'p-grey'));
      if (!j.folder) badges.push(pill('No folder found', 'p-red'));
      const kids = [
        el('div', { cls: 'row' }, [el('span', { cls: 'num', text: j.code }), n ? pill(n + (actions ? ' action' : ' waiting') + (n > 1 && actions ? 's' : ''), n >= 3 ? 'p-red' : 'p-amb') : (actions ? pill('Up to date', 'p-grey') : null)]),
        el('div', { cls: 't', text: j.name }),
        el('div', { cls: 'badges' }, badges)
      ];
      if (j.money && j.money.fee) {
        const u = Math.min(1, j.money.used || 0);
        kids.push(el('div', { cls: 'bar' }, [el('i', { cls: u >= 0.9 ? 'hot' : u >= 0.7 ? 'warm' : '', style: 'width:' + Math.round(u * 100) + '%' })]));
        kids.push(el('div', { cls: 'muted', text: Math.round((j.money.used || 0) * 100) + '% of fee used' }));
      } else if (j.director) kids.push(el('div', { cls: 'muted', text: j.director + (j.client ? ' · ' + j.client : '') }));
      const first = j === list[0], pinned = pins.has(j.code);
      if (pinned && first) box.append(el('div', { cls: 'label', text: 'Pinned' }));
      if (!pinned && pins.size && list.indexOf(j) > 0 && pins.has(list[list.indexOf(j) - 1].code)) box.append(el('div', { cls: 'label', text: 'Other jobs' }));
      box.append(el('div', { cls: 'itemwrap' }, [
        el('a', { cls: 'item' + (pinned ? ' pinned' : ''), href: '#' + j.code, 'aria-current': current && current.job.code === j.code ? 'true' : 'false' }, kids),
        pinButton(j)
      ]));
    }
    if (list.length > 150) box.append(el('div', { cls: 'muted', text: '+ ' + (list.length - 150) + ' more: search to find them' }));
    if (!done.length) return;
    box.append(el('div', { cls: 'label', text: 'Completed jobs' }));
    for (const j of done.slice(0, 50)) box.append(el('div', { cls: 'itemwrap' }, [
      el('a', { cls: 'item', href: '#' + j.code, 'aria-current': current && current.job.code === j.code ? 'true' : 'false' }, [
        el('div', { cls: 'row' }, [el('span', { cls: 'num', text: j.code })]),
        el('div', { cls: 't', text: j.name }),
        el('div', { cls: 'badges' }, [el('span', { cls: 'type ' + TYPE_CLS[j.layout], text: j.type || 'No type' }), pill(j.status, 'p-grey'), j.folder ? null : pill('No folder found', 'p-red')]),
        j.director ? el('div', { cls: 'muted', text: j.director + (j.client ? ' · ' + j.client : '') }) : null
      ])
    ]));
    if (done.length > 50) box.append(el('div', { cls: 'muted', text: '+ ' + (done.length - 50) + ' more completed: type more to narrow it' }));
  }

  // ----- routing -----
  window.addEventListener('hashchange', route);
  function route() {
    if (!S) return;
    const h = decodeURIComponent(location.hash.slice(1));
    const code = L.jobCode(h);
    document.body.className = code ? 'view-job' : 'view-jobs';
    if (code) openJob(code);
    else { current = null; renderList(); showActions(); }
  }

  // ----- No job open: the open actions of the listed jobs, beside the list. On a phone only the list
  // shows, and reading the folders fills in each job's number of actions. -----
  async function showActions(force) {
    const main = $('#main'); main.textContent = '';
    const jobs = visible().filter(j => j.folder);
    const key = filter + '|' + query;
    if (!actions || scannedFor !== key || force) {
      if (jobs.length > 40 && !force && scannedFor !== key) {
        main.append(card('Open actions', null, [
          el('p', { cls: 'muted', text: 'Reading ' + jobs.length + ' job folders takes a minute or two. Choose “Mine” or a type to narrow it, or read them all.' }),
          el('div', null, [el('button', { cls: 'btn primary', type: 'button', text: 'Read all ' + jobs.length + ' jobs', onclick: () => showActions(true) })])
        ]));
        return;
      }
      const say = el('div', { cls: 'loading', text: 'Reading job folders…' });
      main.append(say);
      try { actions = await api.allActions(jobs, t => { say.textContent = t; }); scannedFor = key; }
      catch (e) { main.textContent = ''; showErr(main, e); return; }
      if (current) return; // a job was opened meanwhile
      main.textContent = '';
      renderList(); stats();
    }
    const groups = [
      ['email', 'Emails waiting for a reply', 'Last email in the conversation came from outside Quorum (your mailbox)'],
      ['incoming', 'New information received', 'Newest folder in 2. Incoming is later than our last issue and calcs'],
      ['permit', 'Permits to sign', 'Contractor photos in 7. CDM with no permit of that number'],
      ['visit', 'Site visits and reports', ''],
      ['investigation', 'Investigations', '']
    ];
    const byCode = new Map(S.jobs.map(j => [j.code, j]));
    const wrap = el('div', { cls: 'grid2 gridA' });
    const left = el('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' });
    if (!actions.length) left.append(card('Open actions', null, [el('p', { cls: 'empty', text: 'Nothing open on these jobs. Well done.' })]));
    for (const [kind, title, hint] of groups) {
      const list = actions.filter(a => kind === 'visit' ? (a.kind === 'visit' || a.kind === 'report') : a.kind === kind);
      if (!list.length) continue;
      left.append(card(title, hint ? el('span', { cls: 'muted', text: hint }) : null, [el('div', { cls: 'agrp' }, list.map(a => actionRow(a, byCode.get(a.code), true)))], String(list.length)));
    }
    // By director, and quiet jobs.
    const right = el('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' });
    const per = new Map();
    for (const a of actions) { const d = (byCode.get(a.code) || {}).director || 'No director'; per.set(d, (per.get(d) || 0) + 1); }
    const max = Math.max(1, ...per.values());
    right.append(card('By director', null, [el('div', { cls: 'who' }, [...per].sort((a, b) => b[1] - a[1]).map(([d, n]) => el('div', { cls: 'whorow' }, [el('span', { cls: 'av', text: initials(d) }), el('div', { cls: 'main', text: d }), el('b', { text: String(n) }), el('div', { cls: 'bar' }, [el('i', { cls: n / max > 0.7 ? 'hot' : '', style: 'width:' + Math.round(n / max * 100) + '%' })])])))]));
    const quiet = jobs.filter(j => j.scanned && j.scanned.sum).map(j => {
      const last = [j.scanned.sum.dates.in, j.scanned.sum.dates.out, j.scanned.sum.dates.calcs, j.scanned.sum.dates.visit, j.threads[0] ? j.threads[0].last.at.slice(0, 10) : ''].sort().pop();
      return { j, last };
    }).filter(x => !x.last || daysAgo(x.last) >= 28).sort((a, b) => (a.last || '').localeCompare(b.last || '')).slice(0, 8);
    if (quiet.length) right.append(card('Quiet jobs', null, [el('div', { cls: 'list' }, quiet.map(x => el('a', { cls: 'li', href: '#' + x.j.code, style: 'text-decoration:none;color:inherit' }, [el('div', { cls: 'main' }, [el('div', { text: x.j.code + ' · ' + x.j.name }), el('div', { text: x.last ? 'Nothing new since ' + day(x.last) : 'Nothing in the folder yet' })])]))), el('p', { cls: 'muted', text: 'Live on the Project List, but no files or emails for four weeks: close them, or chase.' })]));
    wrap.append(left, right);
    main.append(wrap);
  }

  function actionRow(a, job, withJob) {
    const d = daysAgo(a.since);
    const buttons = el('div', { cls: 'btns' }, [
      a.href ? link('Open', a.href, 'btn sm primary') : null,
      a.inv && withJob ? el('a', { cls: 'btn sm primary', href: '#' + a.code, text: 'Open job' }) : null,
      el('button', { cls: 'btn sm', type: 'button', text: 'Done', onclick: e => clear(a, 'done', e.target) }),
      el('button', { cls: 'btn sm ghost', type: 'button', text: 'Not needed', title: 'Hide this for everyone', onclick: e => clear(a, 'not-needed', e.target) })
    ]);
    if (withJob) {
      return el('div', { cls: 'arow' }, [
        el('a', { cls: 'num', href: '#' + a.code, text: a.code }),
        el('div', { cls: 'what' }, [el('b', { text: a.title }), el('div', { text: [a.detail, job ? job.name : ''].filter(Boolean).join(' · ') })]),
        pill(d === null ? '—' : ago(a.since), ageCls(d)),
        el('span', { cls: 'av', title: job && job.director, text: initials(job && job.director) }),
        buttons
      ]);
    }
    return el('div', { cls: 'act' }, [
      el('div', { cls: 'ic ' + a.level, text: LEVEL_ICON[a.kind] || '•' }),
      el('div', { cls: 'body' }, [el('b', { text: a.title + (d ? ' · ' + ago(a.since) : '') }), el('span', { cls: 'muted', text: a.detail || '' })]),
      buttons
    ]);
  }
  async function clear(a, how, btn) {
    btn.disabled = true;
    try {
      await api.markDone(a.code, a.key, how);
      if (window.qprDid) window.qprDid('action-cleared');
      if (actions) actions = actions.filter(x => !(x.code === a.code && x.key === a.key));
      if (current && current.job.code === a.code) current.actions = current.actions.filter(x => x.key !== a.key);
      const row = btn.closest('.arow, .act'); if (row) row.remove();
      renderList(); stats();
    } catch (e) { btn.disabled = false; alert(e.message || e); }
  }

  // ----- one job -----
  async function openJob(code) {
    const main = $('#main'); main.textContent = '';
    const j = S.jobs.find(x => x.code === code) || S.finished.find(x => x.code === code);
    if (!j) { showErr(main, new Error(code + ' is not a live or completed job on the Project List.')); return; }
    current = { job: j, actions: [] };
    renderList();
    main.append(el('div', { cls: 'loading', text: 'Reading ' + code + '’s folder…' }));
    let d;
    try { d = await api.job(code); }
    catch (e) { main.textContent = ''; showErr(main, e); return; }
    if (!current || current.job.code !== code) return;
    current = d;
    renderJob();
  }

  function renderJob() {
    const d = current, j = d.job, sum = d.sum, main = $('#main');
    main.textContent = '';
    main.append(el('div', null, [el('a', { cls: 'btn sm back', href: '#jobs', text: '← Jobs' })]));
    main.append(headCard(j, sum));
    if (!sum) {
      main.append(card('Job folder', null, [el('p', { cls: 'muted', text: 'No folder starting with ' + j.code + ' was found in this year’s folder or the four years before.' })]));
      if (j.threads.length) main.append(emailsCard(j));
      return;
    }
    main.append(j.finished ? card('Completed job', null, [el('p', { cls: 'muted', text: 'This job is “' + j.status + '” on the Project List, so it is here to look at only: no emails or actions are followed for it. To work on it again, change its Status on the Project List and press Refresh.' })]) : actionsCard(d));
    if (j.layout === 'design') {
      main.append(el('div', { cls: 'grid3' }, [incomingCard(sum), drawingsCard(sum), calcsCard(sum)]));
      if (d.state.investigations.length) main.append(investigationsCard(d));
      if (sum.cdm.permits.length || sum.cdm.photos.length) main.append(permitsCard(sum));
      if (sum.reports.drafts.length || sum.reports.issued.length) main.append(reportHistoryCard(sum));
      main.append(el('div', { cls: 'grid2' }, [emailsCard(j), foldersCard(j, sum)]));
      main.append(pair(recentCard(sum), moneyCard(j)));
    } else if (j.layout === 'report') {
      main.append(el('div', { cls: 'grid2' }, [stepsCard(j, sum, d.state), el('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' }, [visitsCard(sum), reportCard(sum)])]));
      main.append(investigationsCard(d));
      main.append(el('div', { cls: 'grid2' }, [emailsCard(j), foldersCard(j, sum)]));
      main.append(pair(recentCard(sum), moneyCard(j)));
    } else {
      main.append(el('div', { cls: 'grid2' }, [permitsCard(sum), el('div', { style: 'display:flex;flex-direction:column;gap:16px;min-width:0' }, [drawingsCard(sum, 'TW drawings (ours)'), outgoingCard(sum)])]));
      if (d.state.investigations.length) main.append(investigationsCard(d));
      main.append(el('div', { cls: 'grid2' }, [emailsCard(j), foldersCard(j, sum)]));
      main.append(pair(recentCard(sum), moneyCard(j)));
    }
    if (!j.finished && j.layout !== 'report' && !d.state.investigations.length) {
      main.append(el('div', null, [el('button', { cls: 'linkbtn', type: 'button', text: '+ Add an investigation (drain survey, trial pits, opening-up…)', onclick: () => investigationDialog(d) })]));
    }
  }

  function headCard(j, sum) {
    const facts = [['Client', j.client], ['Director', j.director], ['Status', j.status], ['Created', j.created ? day(j.created) : '']];
    if (j.money && j.money.fee) facts.push(['Fee used', money(j.money.spent) + ' of ' + money(j.money.fee) + ' · ' + Math.round((j.money.used || 0) * 100) + '%']);
    else if (j.money) facts.push(['Hours booked', String(j.money.hours)]);
    const slots = sum ? current.slots || {} : {};
    return el('section', { cls: 'card phead' }, [
      el('div', { cls: 'row' }, [
        el('div', { cls: 'row', style: 'gap:10px' }, [el('span', { cls: 'num', style: 'font-size:15px', text: j.code }), typeControl(j), j.finished ? null : pinButton(j, true)]),
        el('div', { cls: 'row', style: 'gap:6px' }, [
          sum && sum.design && j.folder ? el('a', { cls: 'btn sm primary', href: 'design.html#' + [j.code, j.folder.driveId, j.folder.id].map(encodeURIComponent).join('|'), text: 'Design view' }) : null,
          j.folder ? link('📁 Job folder', j.folder.webUrl) : null,
          slots.incoming ? link('2. Incoming', slots.incoming.webUrl) : null,
          slots.outgoing ? link('3. Outgoing', slots.outgoing.webUrl) : null,
          j.layout === 'tw' && slots.cdm ? link('7. CDM', slots.cdm.webUrl) : null,
          j.layout === 'report' && slots.reports ? link('6. Reports', slots.reports.webUrl) : null
        ])
      ]),
      el('h1', { text: j.name }), window.qprPlaces.tools(el, j.name, j.postcode, 'btn sm'),
      el('div', { cls: 'facts' }, facts.filter(f => f[1]).map(f => el('div', { cls: 'fact' }, [el('div', { text: f[0] }), el('div', { text: f[1] })])))
    ]);
  }

  // The job's Project type. People who may change it (masters and those chosen on the New PR page)
  // get a dropdown that writes it to the Project List; the page then shows the new layout.
  function typeControl(j) {
    const title = 'Project type on the Project List; it picks this layout';
    if (!S.canEdit || j.finished) return el('span', { cls: 'type ' + TYPE_CLS[j.layout], title, text: j.type || 'No type' });
    const types = S.types.slice();
    if (j.type && !types.includes(j.type)) types.unshift(j.type);
    const sel = el('select', { cls: 'type typesel ' + TYPE_CLS[j.layout], title: title + '. Change it here to update the Project List.', 'aria-label': 'Project type' },
      (j.type ? [] : [el('option', { value: '', text: 'No type' })]).concat(types.map(t => el('option', { value: t, text: t, selected: t === j.type }))));
    sel.addEventListener('change', async () => {
      const to = sel.value, from = j.type;
      if (!to || to === from) return;
      if (!confirm('Change ' + j.code + ' from ' + (from || 'no type') + ' to ' + to + ' on the Project List?')) { sel.value = from; return; }
      sel.disabled = true;
      try {
        await api.setType(j.code, to);
        if (actions) actions = actions.filter(a => a.code !== j.code);
        renderList();
        if (current && current.job.code === j.code) { current.actions = L.actionsFor(j, current.sum, j.threads, current.state, todayIso()); if (actions) actions = actions.concat(current.actions); renderJob(); }
      } catch (e) { sel.value = from; sel.disabled = false; alert(e.message || e); }
    });
    return sel;
  }

  function actionsCard(d) {
    const list = d.actions;
    return card('Needs action', el('span', { cls: 'muted', text: 'From the job folder, your emails and the investigations. “Done” clears it for everyone.' }),
      list.length ? list.map(a => actionRow(a, d.job, false)) : [el('p', { cls: 'empty', text: 'Nothing open on this job.' })], list.length ? String(list.length) : '');
  }

  function fileList(items, revKey, max) {
    if (!items.length) return el('p', { cls: 'empty', text: 'Nothing here yet.' });
    return el('ul', { cls: 'files' }, items.slice(0, max || 8).map(x => el('li', null, [el('a', { href: x.webUrl, target: '_blank', rel: 'noopener', title: x.name, text: x.name }), el('span', { text: revKey && x.rev ? x.rev : day(x.date || x.modified) })]))
      .concat(items.length > (max || 8) ? [el('li', null, [el('span', { text: '+ ' + (items.length - (max || 8)) + ' more' })])] : []));
  }

  function incomingCard(sum) {
    const set = sum.latestArch || sum.latestIn;
    const kids = [];
    if (!set) kids.push(el('p', { cls: 'empty', text: 'No dated folders in 2. Incoming yet.' }));
    else {
      kids.push(el('div', { cls: 'muted', text: set.name + ' · ' + day(set.date) + (set.count ? ' · ' + set.count + ' files' : '') }));
      if (set === sum.latestIn && sum.latestInSet.length) kids.push(fileList(sum.latestInSet.filter(x => !/\.(png|jpe?g|gif)$/i.test(x.name)), true, 6));
      const ours = [sum.dates.out, sum.dates.calcs].sort().pop();
      if (ours && set.date > ours) kids.push(el('div', { cls: 'warnline', text: 'Newer than our last issue (' + day(sum.dates.out) + ') and calcs (' + day(sum.dates.calcs) + ')' }));
      kids.push(el('div', { cls: 'row', style: 'justify-content:flex-start;gap:6px' }, [link('Open folder', set.webUrl, 'btn sm primary')]));
      const others = sum.incoming.filter(x => x !== set).slice(0, 4);
      if (others.length) kids.push(el('div', { cls: 'label', text: 'Earlier' }), fileList(others, false, 4));
    }
    return el('section', { cls: 'card doc' }, [el('div', { cls: 'row' }, [el('h2', { text: sum.latestArch ? 'Architectural (latest in)' : 'Latest received' }), set && daysAgo(set.date) <= 7 ? pill('New', 'p-amb') : null])].concat(kids));
  }
  function drawingsCard(sum, title) {
    const kids = [];
    if (sum.drawings.length) {
      const revs = [...new Set(sum.drawings.map(x => x.rev).filter(Boolean))];
      kids.push(el('div', { cls: 'muted', text: sum.drawings.length + ' current drawings in 5.1 PDFs' + (revs.length === 1 ? ' · all ' + revs[0] : '') }));
      kids.push(el('ul', { cls: 'files' }, sum.drawings.slice(0, 8).map(x => el('li', null, [el('a', { href: x.webUrl, target: '_blank', rel: 'noopener', title: x.name, text: x.no || x.name }), el('span', { text: x.rev || day(x.modified) })]))));
      if (sum.drawings.length > 8) kids.push(el('div', { cls: 'muted', text: '+ ' + (sum.drawings.length - 8) + ' more' }));
    } else kids.push(el('p', { cls: 'empty', text: 'No PDFs in 5. Drawings / 5.1 PDFs yet.' }));
    if (sum.latestOut) kids.push(el('div', { cls: 'okline', text: 'Last issue: ' + sum.latestOut.name + ' · ' + day(sum.latestOut.date) }));
    return el('section', { cls: 'card doc' }, [el('div', { cls: 'row' }, [el('h2', { text: title || 'Structural (ours)' })])].concat(kids));
  }
  function calcsCard(sum) {
    return el('section', { cls: 'card doc' }, [el('div', { cls: 'row' }, [el('h2', { text: 'Calculations' }), sum.dates.calcs ? pill('Changed ' + day(sum.dates.calcs), 'p-grey') : null]),
      sum.calcs.length ? el('ul', { cls: 'files' }, sum.calcs.slice(0, 8).map(x => el('li', null, [el('a', { href: x.webUrl, target: '_blank', rel: 'noopener', title: x.name + (x.by ? ' · ' + x.by : ''), text: x.name }), el('span', { text: day(x.modified) })]))) : el('p', { cls: 'empty', text: 'No files in 4. Calculations yet.' })]);
  }
  function outgoingCard(sum) {
    return card('Issued (3. Outgoing)', null, [sum.outgoing.length ? fileList(sum.outgoing, false, 6) : el('p', { cls: 'empty', text: 'Nothing issued yet.' })]);
  }
  function reportHistoryCard(sum) {
    return card('Reports on this job', el('span', { cls: 'muted', text: '6. Reports' }), [fileList(sum.reports.issued.concat(sum.reports.drafts), false, 6)]);
  }

  function emailsCard(j) {
    if (j.finished) return card('Emails on this job', null, [el('p', { cls: 'empty', text: 'Emails are only matched to live jobs.' })]);
    const waiting = j.threads.filter(t => t.waiting).length;
    const kids = j.threads.length ? [el('div', { cls: 'list' }, j.threads.slice(0, 8).map(t => el('div', { cls: 'li' }, [
      el('span', { cls: 'av ' + (t.last.outside ? 'c' : 'b'), text: initials(t.last.fromName || t.last.from) }),
      el('div', { cls: 'main' }, [el('div', { text: t.subject || '(no subject)' }), el('div', { text: (t.last.fromName || t.last.from) + ' · ' + day(t.last.at) + (t.count > 1 ? ' · ' + t.count + ' emails' : '') })]),
      t.waiting ? pill('No reply · ' + ago(t.last.at), ageCls(daysAgo(t.last.at))) : pill(t.last.outside ? 'Theirs' : 'Replied', t.last.outside ? 'p-grey' : 'p-ok'),
      t.webLink ? link('Open', t.webLink) : null
    ])))] : [el('p', { cls: 'empty', text: 'No emails about this job in your mailbox in the last 45 days.' })];
    kids.push(el('p', { cls: 'muted', text: 'Your Inbox and Sent of the last 45 days, matched by job number, postcode or house number and street.' }));
    return card('Emails on this job', null, kids, waiting ? waiting + ' waiting for us' : '');
  }
  function foldersCard(j, sum) {
    return card('Folders', j.folder ? link('Open', j.folder.webUrl) : null, [el('div', { cls: 'tree' }, sum.folders.map(f => el('a', { href: f.webUrl, target: '_blank', rel: 'noopener' }, [el('span', { text: '📁 ' + f.name }), el('span', { cls: 'n', text: f.count ? String(f.count) : '' })])))]);
  }
  function recentCard(sum) {
    return card('Recently changed files', null, [sum.recent.length ? el('div', { cls: 'list' }, sum.recent.map(x => el('div', { cls: 'li' }, [
      el('span', { cls: 'av d', text: initials(x.by) }),
      el('div', { cls: 'main' }, [el('div', null, [el('a', { href: x.webUrl, target: '_blank', rel: 'noopener', style: 'color:inherit;text-decoration:none', text: x.name })]), el('div', { text: (x.by || 'Someone') + ' · ' + day(x.modified) + ' · ' + x.where })])
    ]))) : el('p', { cls: 'empty', text: 'No files yet.' })]);
  }
  // Two cards side by side, or the first alone at full width when the second is not shown.
  const pair = (a, b) => b ? el('div', { cls: 'grid2' }, [a, b]) : a;
  function moneyCard(j) {
    const m = j.money;
    // Figures follow Project finance access: people who may not see this job's figures get no card.
    if (!m) return S.financeAll ? card('Time & fee', link('Project finance', 'finance.html#' + j.code), [el('p', { cls: 'empty', text: 'This job is not in the figures yet. Press Update figures on Project finance.' })]) : null;
    const u = m.used || 0;
    return card('Time & fee', link('Project finance', 'finance.html#' + j.code), [
      el('div', { cls: 'facts', style: 'grid-template-columns:repeat(auto-fit,minmax(120px,1fr))' }, [
        el('div', { cls: 'fact' }, [el('div', { text: 'Hours booked' }), el('div', { text: String(m.hours) })]),
        m.fee ? el('div', { cls: 'fact' }, [el('div', { text: 'Fee left' }), el('div', { text: money(Math.max(0, m.fee - m.spent)) })]) : null,
        el('div', { cls: 'fact' }, [el('div', { text: 'Invoiced' }), el('div', { text: money(m.invoiced) })])
      ]),
      m.fee ? el('div', { cls: 'bar' }, [el('i', { cls: u >= 0.9 ? 'hot' : u >= 0.7 ? 'warm' : '', style: 'width:' + Math.round(Math.min(1, u) * 100) + '%' })]) : null,
      m.fee ? el('div', { cls: 'muted', text: Math.round(u * 100) + '% of the ' + money(m.fee) + ' fee used' }) : null
    ]);
  }

  // Report layout
  function stepsCard(j, sum, state) {
    const steps = L.reportSteps(j, sum, state);
    return card('Where it stands', el('span', { cls: 'muted', text: 'Ticks come from the folder' }), [el('div', { cls: 'steps' }, steps.map(x => el('div', { cls: 'step' + (x.done ? ' done' : '') + (x.now ? ' now' : '') }, [
      el('span', { cls: 'dot', text: x.done ? '✓' : '' }), el('div', { cls: 'b' }, [el('b', { text: x.label }), el('div', { cls: 'muted', text: x.detail || '' })])
    ])))]);
  }
  function visitsCard(sum) {
    return card('Site visits', sum.visits.length ? pill('Visited ' + day(sum.visits[0].date), 'p-ok') : pill('Not visited', 'p-amb'),
      [sum.visits.length ? fileList(sum.visits.map(v => Object.assign({}, v, { name: v.name + (v.count ? ' (' + v.count + ')' : '') })), false, 4) : el('p', { cls: 'empty', text: 'Save site photos in a dated folder in 8. Photos (“2026-11-25 JS Site visit”) and the visit shows here.' })]);
  }
  function reportCard(sum) {
    const r = sum.reports;
    const status = r.issued.length ? pill('Issued ' + day(r.issued[0].date), 'p-ok') : r.drafts.length ? pill('Draft · not issued', 'p-amb') : pill('Not started', 'p-grey');
    return card('Report', status, [r.drafts.length || r.issued.length ? fileList(r.issued.concat(r.drafts), false, 5) : el('p', { cls: 'empty', text: 'No report in 6. Reports yet.' })]);
  }

  // Temp Works layout
  function permitsCard(sum) {
    const c = sum.cdm;
    const kids = [];
    if (c.waiting.length) kids.push(...c.waiting.map(p => el('div', { cls: 'flag' }, [el('span', { text: '⚑' }), el('div', null, [el('b', { text: 'Photos for permit ' + p.no + ' — not signed' }), el('div', { style: 'font-size:13px', text: p.name + (p.count ? ' · ' + p.count + ' photos' : '') + (p.date ? ' · ' + day(p.date) : '') })]), link('Photos', p.webUrl)])));
    if (c.permits.length) kids.push(el('div', { cls: 'list' }, c.permits.map(p => el('div', { cls: 'li' }, [
      el('span', { cls: 'av ' + (p.kind === 'unload' ? 'd' : 'b'), text: p.kind === 'unload' ? 'U' : 'L' }),
      el('div', { cls: 'main' }, [el('div', { text: 'Permit to ' + (p.kind === 'unload' ? 'Unload' : 'Load') + (p.no ? ' ' + p.no : '') + (p.title ? ' · ' + p.title : '') }), el('div', { text: p.name })]),
      pill('Signed', 'p-ok'), link('Open', p.webUrl)
    ]))));
    if (!kids.length) kids.push(el('p', { cls: 'empty', text: 'No permits or “Photo Permit” folders in 7. CDM yet.' }));
    return card('Permits (7. CDM)', null, kids, c.permits.length ? c.permits.length + ' signed' : '');
  }

  // ----- investigations -----
  function investigationsCard(d) {
    const list = d.state.investigations;
    const kids = [el('p', { cls: 'muted', text: 'Surveys and investigations for this job: recommended in our report, by a subconsultant, or intrusive work we specify. Saved in the job folder, so everyone sees the same list.' })];
    for (const inv of list) kids.push(invBox(d, inv));
    if (!list.length) kids.push(el('p', { cls: 'empty', text: 'None recorded.' }));
    return card('Further investigations', d.job.finished ? null : el('button', { cls: 'btn sm', type: 'button', text: '+ Add investigation', onclick: () => investigationDialog(d) }), kids, list.length ? String(list.length) : '');
  }
  function invBox(d, inv) {
    const code = d.job.code;
    const idx = L.INV_STEPS.findIndex(x => x.key === inv.status);
    const next = L.INV_STEPS[idx + 1];
    const track = inv.status === 'not-needed' ? el('div', { cls: 'track' }, [el('span', { text: 'Not needed' })])
      : el('div', { cls: 'track' }, L.INV_STEPS.map((x, i) => el('span', { cls: i < idx ? 'done' : i === idx ? 'now' : '', title: inv.dates && inv.dates[x.key] ? day(inv.dates[x.key]) : '', text: x.label })));
    const save = async (patch, btn) => {
      if (btn) btn.disabled = true;
      try { const st2 = await api.updateInvestigation(code, inv.id, patch); d.state = st2; refreshJobActions(); renderJob(); }
      catch (e) { if (btn) btn.disabled = false; alert(e.message || e); }
    };
    return el('div', { cls: 'inv' }, [
      el('div', { cls: 'row' }, [el('b', { text: inv.type }), el('span', { cls: 'muted', text: [inv.supplier, inv.quote].filter(Boolean).join(' · ') })]),
      inv.why ? el('div', { cls: 'muted', text: inv.why }) : null,
      track,
      inv.notes ? el('div', { style: 'font-size:13px', text: inv.notes }) : null,
      d.job.finished ? null : el('div', { cls: 'row', style: 'justify-content:flex-start;gap:6px' }, [
        inv.status !== 'not-needed' && ['recommended', 'requested'].includes(inv.status) ? el('button', { cls: 'btn sm primary', type: 'button', text: 'Request quotes', onclick: () => requestDialog(d, inv) }) : null,
        next && inv.status !== 'not-needed' ? el('button', { cls: 'btn sm', type: 'button', text: 'Mark: ' + next.label, onclick: e => save({ status: next.key }, e.target) }) : null,
        el('button', { cls: 'btn sm', type: 'button', text: 'Edit', onclick: () => investigationDialog(d, inv) }),
        inv.status !== 'not-needed' ? el('button', { cls: 'btn sm ghost', type: 'button', text: 'Not needed', onclick: e => save({ status: 'not-needed' }, e.target) }) : null
      ])
    ]);
  }
  function refreshJobActions() {
    if (!current) return;
    current.actions = L.actionsFor(current.job, current.sum, current.job.threads, current.state, todayIso());
    if (actions) { actions = actions.filter(a => a.code !== current.job.code).concat(current.actions); }
    renderList(); stats();
  }

  // ----- dialogs -----
  const dlg = $('#dlg');
  function openDialog(title, kids) {
    const body = $('#dlgbody'); body.textContent = '';
    body.append(el('div', { cls: 'row' }, [el('h2', { text: title }), el('button', { cls: 'btn sm ghost', type: 'button', text: 'Close', onclick: () => dlg.close() })]), ...kids);
    if (!dlg.open) dlg.showModal();
  }
  function field(label, input) { return el('label', { cls: 'field' }, [label, input]); }

  function investigationDialog(d, inv) {
    const type = el('select', null, L.INV_TYPES.map(t => el('option', { value: t, text: t, selected: inv ? inv.type === t : false })));
    const why = el('input', { value: inv ? inv.why : '', placeholder: 'e.g. cracking near the drain run, section 6.2 of our report' });
    const status = el('select', null, L.INV_STEPS.map(x => el('option', { value: x.key, text: x.label, selected: inv ? inv.status === x.key : x.key === 'recommended' })).concat([el('option', { value: 'not-needed', text: 'Not needed', selected: inv ? inv.status === 'not-needed' : false })]));
    const supplier = el('input', { value: inv ? inv.supplier : '', placeholder: 'Who is doing it (optional)' });
    const quote = el('input', { value: inv ? inv.quote : '', placeholder: 'e.g. £450 + VAT, 5 days' });
    const notes = el('textarea', { rows: '2' }); notes.value = inv ? inv.notes : '';
    const say = el('div', { cls: 'err' });
    const code = d.job.code;
    const go = async btn => {
      btn.disabled = true; say.textContent = '';
      try {
        const f = { type: type.value, why: why.value, status: status.value, supplier: supplier.value, quote: quote.value, notes: notes.value };
        d.state = inv ? await api.updateInvestigation(code, inv.id, f) : await api.addInvestigation(code, f);
        dlg.close(); refreshJobActions(); renderJob();
      } catch (e) { btn.disabled = false; say.textContent = e.message || String(e); }
    };
    openDialog(inv ? 'Edit investigation' : 'Add an investigation · ' + code, [
      el('div', { cls: 'form' }, [field('Investigation', type), field('Status', status), field('Supplier', supplier), field('Quote', quote)]),
      field('Why it is needed', why), field('Notes', notes), say,
      el('div', { cls: 'row', style: 'justify-content:flex-start;gap:6px' }, [
        el('button', { cls: 'btn primary', type: 'button', text: inv ? 'Save' : 'Add', onclick: e => go(e.target) }),
        inv ? el('button', { cls: 'btn ghost', type: 'button', text: 'Delete', onclick: async e => { if (!confirm('Delete this investigation from the job?')) return; e.target.disabled = true; try { d.state = await api.removeInvestigation(code, inv.id); dlg.close(); refreshJobActions(); renderJob(); } catch (x) { e.target.disabled = false; say.textContent = x.message; } } }) : null
      ])
    ]);
  }

  function requestDialog(d, inv) {
    const all = (api.state().suppliers || []);
    const fit = all.filter(x => x.types.some(t => t.toLowerCase() === inv.type.toLowerCase()));
    const rest = all.filter(x => !fit.includes(x));
    const boxes = [];
    const row = (x, on) => { const cb = el('input', { type: 'checkbox', value: x.id }); cb.checked = !!on; boxes.push(cb); return el('label', null, [cb, el('div', { cls: 'main' }, [el('div', { text: x.name + (x.contact ? ' · ' + x.contact : '') }), el('div', { text: [x.email || 'no email address', x.types.join(', '), x.notes].filter(Boolean).join(' · ') })])]); };
    const say = el('div', { cls: 'say' });
    const out = el('div', { cls: 'list' });
    const kids = [el('p', { cls: 'muted', text: 'One email per supplier is drafted in your Outlook Drafts, with the address, the reason and our reference. Check and send them from Outlook. The investigation is then marked “Quote requested”.' })];
    if (!all.length) kids.push(el('p', { cls: 'warn', text: 'The supplier list is empty. ' + (api.state().manager ? 'Add suppliers with the Suppliers button at the top.' : 'Ask Dmitry, Joel or Katie to add suppliers.') }));
    if (fit.length) kids.push(el('div', { cls: 'label', text: 'For ' + inv.type }), el('div', { cls: 'sup' }, fit.map((x, i) => row(x, i === 0))));
    if (rest.length) kids.push(el('div', { cls: 'label', text: fit.length ? 'Other suppliers' : 'Suppliers' }), el('div', { cls: 'sup' }, rest.map(x => row(x, false))));
    kids.push(say, out, el('div', { cls: 'row', style: 'justify-content:flex-start;gap:6px' }, [el('button', { cls: 'btn primary', type: 'button', text: 'Draft request emails', disabled: !all.length, onclick: async e => {
      const ids = boxes.filter(b => b.checked).map(b => b.value);
      if (!ids.length) { say.textContent = 'Choose at least one supplier.'; return; }
      e.target.disabled = true; say.textContent = 'Drafting…';
      try {
        const res = await api.requestQuotes(d.job.code, inv.id, ids);
        if (window.qprDid) window.qprDid('quotes-drafted');
        d.state = d.job.scanned.state;
        say.textContent = 'Drafted ' + res.length + ' email' + (res.length > 1 ? 's' : '') + ' in your Outlook Drafts:';
        res.forEach(x => out.append(el('div', { cls: 'li' }, [el('div', { cls: 'main', text: x.supplier }), x.webLink ? link('Open draft', x.webLink, 'btn sm primary') : null])));
        refreshJobActions(); renderJob();
      } catch (x) { e.target.disabled = false; say.textContent = x.message || String(x); }
    } })]));
    openDialog('Request quotes · ' + inv.type, kids);
  }

  function suppliersDialog() {
    const manager = !!(S && S.manager);
    let list = (api.state().suppliers || []).map(x => Object.assign({}, x, { types: x.types.slice() }));
    const tbody = el('tbody');
    const say = el('div', { cls: 'say' });
    const draw = () => {
      tbody.textContent = '';
      list.forEach((x, i) => {
        const inp = (k, ph) => manager ? el('input', { value: k === 'types' ? x.types.join(', ') : x[k] || '', placeholder: ph, oninput: e => { if (k === 'types') x.types = e.target.value.split(',').map(t => t.trim()).filter(Boolean); else x[k] = e.target.value; } }) : document.createTextNode(k === 'types' ? x.types.join(', ') : x[k] || '');
        tbody.append(el('tr', null, [el('td', null, [inp('name', 'Firm')]), el('td', null, [inp('contact', 'Contact')]), el('td', null, [inp('email', 'Email')]), el('td', null, [inp('phone', 'Phone')]), el('td', null, [inp('types', 'CCTV drain survey, …')]), el('td', null, [inp('notes', 'Turnaround, area…')]),
          manager ? el('td', null, [el('button', { cls: 'btn sm ghost', type: 'button', text: '✕', title: 'Remove', onclick: () => { list.splice(i, 1); draw(); } })]) : null]));
      });
      if (!list.length) tbody.append(el('tr', null, [el('td', { colspan: '7', cls: 'empty', text: 'No suppliers yet.' })]));
    };
    draw();
    const types = el('datalist', { id: 'invtypes' }, L.INV_TYPES.map(t => el('option', { value: t })));
    openDialog('Suppliers', [
      el('p', { cls: 'muted', text: manager ? 'Used for “Request quotes” on investigations. Types are the investigation names, separated by commas: ' + L.INV_TYPES.slice(0, -1).join(', ') + '.' : 'The firms we ask for surveys and investigations. Dmitry, Joel and Katie keep this list.' }),
      types,
      el('div', { cls: 'tbl suptbl' }, [el('table', null, [el('thead', null, [el('tr', null, ['Firm', 'Contact', 'Email', 'Phone', 'Types', 'Notes'].map(h => el('th', { text: h })).concat(manager ? [el('th')] : []))]), tbody])]),
      say,
      manager ? el('div', { cls: 'row', style: 'justify-content:flex-start;gap:6px' }, [
        el('button', { cls: 'btn', type: 'button', text: '+ Add supplier', onclick: () => { list.push({ id: '', name: '', contact: '', email: '', phone: '', types: [], notes: '' }); draw(); } }),
        el('button', { cls: 'btn primary', type: 'button', text: 'Save list', onclick: async e => {
          e.target.disabled = true; say.textContent = 'Saving…';
          try { list = await api.saveSuppliers(list); say.textContent = 'Saved.'; draw(); } catch (x) { say.textContent = x.message || String(x); }
          e.target.disabled = false;
        } })
      ]) : null
    ]);
  }

  start();
})();
