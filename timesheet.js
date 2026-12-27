// The Timesheet page: a person fills in their week, project by project, splits each project's hours
// between that project type's categories by dragging the dividers, and submits. Managers also see
// the team's weeks and post them to the timesheet spreadsheet. Data layer: timesheets-api.js.
(async function () {
  'use strict';
  const auth = window.qprAuth, T = window.qprTimesheets;
  const $ = s => document.querySelector(s);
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
  const api = T.create({ graph, config: window.qprConfig, now: () => new Date(), auth });
  const rsd = window.qprRsd.create({ graph, api, config: window.qprConfig, auth, now: () => new Date() });
  const Parts = window.qprTimesheetParts;
  $('#app').hidden = false;
  $('#signout').addEventListener('click', () => auth.signOut());

  const WEEK_HOURS = 37.5;
  const COLORS = ['#1F4E79', '#4FB3E8', '#9DB7CF', '#F2B544', '#6B55B5', '#0F5A4C', '#8E2A1E'];
  const INK = ['#fff', '#0B1A2E', '#10223A', '#16202A', '#fff', '#fff', '#fff'];
  const fmt = x => (Math.round(x * 100) / 100).toString() + ' h';
  const r25 = x => Math.round(x * 4) / 4;

  let S = null;                        // setup: projects, categories, manager
  let wk = /^#\d{4}-\d\d-\d\d$/.test(location.hash) ? T.mondayOf(new Date(location.hash.slice(1) + 'T12:00:00')) : T.mondayOf(new Date());
  let ts = null, dirty = false, timer = null, chain = Promise.resolve();
  const blank = () => ({ week: wk, status: 'draft', lines: [] });
  const locked = () => ts.status !== 'draft';
  let rsdOn = false, rsdPart = null;   // this person is paid through RSD, and the days as drawn
  const catsFor = type => ((S.categories.sets || {})[type] || []).map(c => c.k);

  // ----- saving: a moment after the last change, one save at a time -----
  function changed() {
    dirty = true; $('#saved').textContent = 'Not saved yet…';
    clearTimeout(timer); timer = setTimeout(flush, 1200);
    totals();
  }
  function flush() {
    clearTimeout(timer);
    if (!dirty) return chain;
    dirty = false;
    const snapshot = JSON.parse(JSON.stringify(ts));
    chain = chain.then(async () => {
      try {
        const out = await api.saveWeek(snapshot);
        ts.person = out.person; ts.updatedAt = out.updatedAt;
        if (!dirty) $('#saved').textContent = 'Saved ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      } catch (e) { dirty = true; $('#saved').textContent = ''; $('#err').textContent = 'Could not save: ' + (e.message || e); }
    });
    return chain;
  }
  window.addEventListener('beforeunload', e => { if (dirty) { flush(); e.preventDefault(); } });

  // ----- drawing -----
  function label() {
    const a = new Date(wk + 'T00:00:00Z'), b = new Date(T.addDays(wk, 4) + 'T00:00:00Z');
    const o = { day: 'numeric', month: 'short', timeZone: 'UTC' };
    $('#wklabel').textContent = 'WC ' + a.toLocaleDateString('en-GB', o) + ' – ' + b.toLocaleDateString('en-GB', Object.assign({ year: 'numeric' }, o));
  }
  function totals() {
    const all = T.totalHours(ts), proj = ts.lines.filter(l => l.type === 'project').reduce((a, l) => a + (+l.hours || 0), 0);
    const s = $('#stats'); s.textContent = '';
    const pill = ts.status === 'posted' ? ['Posted', 'p-ok'] : ts.status === 'submitted' ? ['Submitted', 'p-draft'] : ['Draft', 'p-grey'];
    [[fmt(all), all > WEEK_HOURS ? fmt(all - WEEK_HOURS) + ' over ' + WEEK_HOURS : 'of ' + WEEK_HOURS + ' h week'], [fmt(proj), 'on projects']].forEach(x => s.appendChild(el('div', null, [el('b', { text: x[0] }), ' ', el('span', { text: x[1] })])));
    s.appendChild(el('span', { cls: 'pill ' + pill[1], text: pill[0] }));
    document.querySelectorAll('.tcard[data-i]').forEach(c => drawCats(+c.dataset.i));
    if (rsdPart) rsdPart.check();
  }
  function drawCats(i) {
    const card = document.querySelector('.tcard[data-i="' + i + '"]'), l = ts.lines[i];
    if (!card || !l) return;
    const box = card.querySelector('.cats'); if (!box) return;
    box.textContent = '';
    T.hoursByCat(l).forEach((c, j) => box.appendChild(el('div', null, [el('span', { cls: 'sw', style: 'background:' + COLORS[j % COLORS.length] }), el('b', { text: fmt(c.h) }), ' ' + c.k + ' ', el('span', { cls: 'muted', text: l.split[j] + '%' })])));
  }
  function drawSplit(i) {
    const card = document.querySelector('.tcard[data-i="' + i + '"]'), l = ts.lines[i];
    const bar = card && card.querySelector('.split'); if (!bar) return;
    bar.textContent = '';
    let acc = 0;
    l.split.forEach((v, j) => {
      if (v > 0) bar.appendChild(el('div', { cls: 'seg', style: 'left:' + acc + '%;width:' + v + '%;background:' + COLORS[j % COLORS.length] + ';color:' + INK[j % INK.length], text: v >= 12 ? v + '%' : '' }));
      acc += v;
    });
    let c = 0;
    for (let j = 0; j < l.split.length - 1; j++) {
      c += l.split[j];
      bar.appendChild(el('div', { cls: 'hd', tabindex: '0', role: 'slider', 'aria-label': 'Divider between ' + l.cats[j] + ' and ' + l.cats[j + 1], 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(c), 'data-h': String(j), style: 'left:' + c + '%' }));
    }
    drawCats(i);
  }
  function render() {
    label();
    const box = $('#lines'); box.textContent = '';
    if (!ts.lines.length) box.appendChild(el('div', { cls: 'empty', text: 'Nothing entered for this week yet. Add a project below, or start from last week.' }));
    ts.lines.forEach((l, i) => {
      const hours = el('input', { inputmode: 'decimal', value: String(l.hours), 'aria-label': 'Hours for ' + l.code });
      hours.addEventListener('change', () => { l.hours = Math.max(0, r25(parseFloat(hours.value) || 0)); hours.value = l.hours; changed(); });
      const bump = d => () => { l.hours = Math.max(0, r25((+l.hours || 0) + d)); hours.value = l.hours; changed(); };
      const note = el('input', { cls: 'note-in', value: l.note || '', placeholder: 'What was done (optional)', 'aria-label': 'Note for ' + l.code });
      note.addEventListener('input', () => { l.note = note.value; changed(); });
      box.appendChild(el('div', { cls: 'tcard' + (locked() ? ' disabled' : ''), 'data-i': String(i) }, [
        el('div', { cls: 'thead' }, [
          el('div', null, [el('span', { cls: 'code', text: l.code }), el('h3', { text: l.name || '' })]),
          el('div', { cls: 'step' }, [
            el('button', { cls: 'btn', type: 'button', text: '−', 'aria-label': 'Half an hour less', onclick: bump(-0.5) }), hours, el('span', { cls: 'u', text: 'h' }),
            el('button', { cls: 'btn', type: 'button', text: '+', 'aria-label': 'Half an hour more', onclick: bump(0.5) }),
            el('button', { cls: 'btn', type: 'button', text: '×', 'aria-label': 'Remove ' + l.code, onclick: () => { ts.lines.splice(i, 1); render(); changed(); } })
          ])
        ]),
        l.cats && l.cats.length > 1 ? el('div', { cls: 'split', 'data-i': String(i) }) : null,
        l.cats && l.cats.length > 1 ? el('div', { cls: 'cats' }) : null,
        note
      ]));
      if (l.cats && l.cats.length > 1) drawSplit(i);
    });
    const lock = locked();
    $('#submit').hidden = lock; $('#copylast').hidden = lock || ts.lines.length > 0; $('#reopen').hidden = !lock;
    $('#scanbtn').hidden = lock; if (lock) $('#scan').hidden = true;
    $('#find').disabled = lock; $('#drop').hidden = lock;
    rsdPart = rsdOn ? Parts.rsdDays(page, $('#rsd')) : null;
    const b = $('#banner');
    b.hidden = !lock;
    if (ts.status === 'submitted') b.textContent = 'Submitted' + (ts.submittedAt ? ' on ' + new Date(ts.submittedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '') + '. Reopen it if something needs to change.';
    if (ts.status === 'posted') b.textContent = 'Posted to the timesheet spreadsheet' + (ts.posted ? ' by ' + ts.posted.by : '') + '. If you reopen and change it, tell the office so they can post it again.';
    totals();
  }

  // ----- dividers: drag, or arrow keys, in steps of 5% -----
  function setDivider(i, j, pos) {
    const l = ts.lines[i], c = [];
    l.split.reduce((a, v, k) => (c[k] = a + v), 0);
    const lo = j ? c[j - 1] : 0, hi = j < c.length - 2 ? c[j + 1] : 100;
    c[j] = Math.max(lo, Math.min(hi, Math.round(pos / 5) * 5));
    l.split = c.map((v, k) => (k === c.length - 1 ? 100 : v) - (k ? c[k - 1] : 0));
    drawSplit(i); changed();
    return document.querySelector('.tcard[data-i="' + i + '"] .hd[data-h="' + j + '"]');
  }
  let drag = null;
  $('#lines').addEventListener('pointerdown', e => {
    const sp = e.target.closest('.split'); if (!sp || locked()) return;
    const i = +sp.dataset.i, rect = sp.getBoundingClientRect(), pos = (e.clientX - rect.left) / rect.width * 100, l = ts.lines[i];
    const c = []; l.split.slice(0, -1).reduce((a, v, k) => (c[k] = a + v), 0);
    const d = c.map(x => Math.abs(x - pos)), m = Math.min(...d), ties = c.map((x, k) => k).filter(k => d[k] - m < 0.01);
    drag = { i, rect, ties, j: ties.length === 1 ? ties[0] : null, x0: e.clientX };
    sp.setPointerCapture(e.pointerId); e.preventDefault();
  });
  $('#lines').addEventListener('pointermove', e => {
    if (!drag) return;
    // Dividers on the same spot: the direction of the drag picks which one moves.
    if (drag.j === null) { if (Math.abs(e.clientX - drag.x0) < 3) return; drag.j = e.clientX > drag.x0 ? Math.max(...drag.ties) : Math.min(...drag.ties); }
    setDivider(drag.i, drag.j, (e.clientX - drag.rect.left) / drag.rect.width * 100);
  });
  const endDrag = () => { drag = null; };
  $('#lines').addEventListener('pointerup', endDrag); $('#lines').addEventListener('pointercancel', endDrag);
  $('#lines').addEventListener('keydown', e => {
    const h = e.target.closest('.hd'); if (!h || locked()) return;
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 0; if (!d) return;
    e.preventDefault();
    const again = setDivider(+h.closest('.split').dataset.i, +h.dataset.h, +h.getAttribute('aria-valuenow') + d); if (again) again.focus();
  });

  // ----- adding a project -----
  function addLine(p) {
    $('#find').value = ''; $('#results').hidden = true;
    const at = ts.lines.findIndex(l => l.code.toLowerCase() === p.code.toLowerCase());
    if (at < 0) {
      const cats = catsFor(p.type);
      ts.lines.push({ code: p.code, name: p.name, type: p.type, hours: 0, cats, split: cats.map((k, j) => (j ? 0 : 100)), note: '' });
      render(); changed();
    }
    const inputs = document.querySelectorAll('#lines .step input'); const t = inputs[at < 0 ? inputs.length - 1 : at]; if (t) { t.focus(); t.select(); }
  }
  $('#find').addEventListener('input', () => {
    const q = $('#find').value.trim().toLowerCase(), box = $('#results'); box.textContent = '';
    if (q.length < 2) { box.hidden = true; return; }
    const hits = S.projects.filter(p => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 8);
    hits.forEach(p => box.appendChild(el('button', { type: 'button', onclick: () => addLine(p) }, [el('span', { cls: 'num', text: p.code }), '  ' + p.name])));
    if (!hits.length) {
      const code = $('#find').value.trim();
      box.appendChild(el('button', { type: 'button', onclick: () => addLine({ code, name: 'Not in the project list', type: /^PM\d/i.test(code) ? 'project' : 'admin' }) }, ['Not in the project list. Add "' + code + '" as typed']));
    }
    box.hidden = false;
  });

  // ----- suggestions from the week's emails -----
  // Each group of emails is matched to a project where that is certain (a job number, or a match
  // this person confirmed before); otherwise the person chooses from suggestions. What they
  // choose is remembered in their own folder, so a client's reference is only asked about once.
  const Scan = window.qprEmailScan;
  let INDEX = null, ALIASES = null, CAL = null, FILES = null;
  const WHY = { files: 'files you saved in the project folder', number: 'job number in the emails', proposal: 'PR number in the emails', remembered: 'matched as you chose before', suggested: 'suggested from the project name', none: 'no project found' };
  $('#scanbtn').addEventListener('click', async () => {
    const box = $('#scan'); box.hidden = false; box.textContent = '';
    box.appendChild(el('div', { cls: 'muted', role: 'status', text: 'Reading your emails for this week…' }));
    try {
      INDEX = INDEX || Scan.buildIndex(S.projects);
      if (!ALIASES) { const a = await api.readJson('People/' + S.me.upn + '/aliases.json'); ALIASES = (a && a.value && a.value.aliases) || []; }
      const msgs = await Scan.fetchWeek(graph, wk);
      // The calendar: meetings and site visits with their lengths. The sign-in may predate the
      // calendar permission, so a refusal is retried once with a fresh token, then skipped.
      let events = [];
      try { events = await Scan.fetchCalendar(graph, wk); }
      catch (e) { try { await auth.token(true); events = await Scan.fetchCalendar(graph, wk); } catch (e2) { events = null; } }
      CAL = events;
      // Files saved in the job folders that week. Optional: the scan carries on without them.
      try { FILES = await Scan.fetchFiles(graph, wk, S.me.name); } catch (e) { FILES = null; }
      // When the working files were saved (their version history). Also optional.
      if (FILES) try { await Scan.fetchSaves(graph, FILES, wk, { name: S.me.name, mail: S.me.upn }); } catch (e) { /* the days alone are used */ }
      const groups = Scan.group(msgs, { index: INDEX, aliases: ALIASES, me: S.me.upn, domain: window.qprConfig.domain, events: events || [], files: FILES || [] });
      drawScan(groups, msgs.length, null);
      if (window.qprConfig.scanUrl) askClaude(groups, msgs.length);
    } catch (e) { box.textContent = ''; box.appendChild(el('div', { cls: 'err', role: 'alert', text: 'Could not read your emails: ' + (e.message || e) })); }
  });
  // Claude reads the same groups and adds hours, the split, a sentence on what was done, the stage
  // and anything that looks outside the scope. The key is in the function, not in this page.
  async function askClaude(groups, count) {
    if (window.qprDid) window.qprDid('timesheet-scan');
    const shown = groups.filter(g => g.code || g.n > 1 || g.candidates.length || g.meetings.length).slice(0, 36);
    const clock = el('span', { 'aria-hidden': 'true', text: '' }), words = el('span', { role: 'status', text: 'Claude is still working out the hours and a note for each project. This takes one to two minutes. ' });
    const note = el('div', { cls: 'working' }, [el('span', { cls: 'spin', 'aria-hidden': 'true' }), words, clock]);
    const began = Date.now();
    const tick = setInterval(() => { const s = Math.round((Date.now() - began) / 1000); clock.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' so far'; }, 1000);
    $('#scan').insertBefore(note, $('#scan').children[2] || null);
    // Every row says so too, until its hours arrive.
    const waiting = on => {
      const b = $('#scan-go'); if (b) b.textContent = on ? 'Add now, without hours' : 'Add to timesheet';
      document.querySelectorAll('#scan .pending').forEach(x => x.remove());
      if (on) document.querySelectorAll('#scan .scanrow').forEach(r => r.lastElementChild.appendChild(el('div', { cls: 'why pending' }, [el('span', { cls: 'spin', 'aria-hidden': 'true' }), 'Claude is working out the hours…'])));
      else { clearInterval(tick); note.className = 'muted'; note.textContent = ''; note.appendChild(words); }
    };
    waiting(true);
    const week = wk;
    try {
      const res = await fetch(window.qprConfig.scanUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await auth.token() },
        body: JSON.stringify({ week: wk, weekHours: WEEK_HOURS, categories: catsFor('project'),
          groups: shown.map(g => ({ id: g.id, label: g.label, code: g.code, name: g.name, candidates: g.candidates.map(p => ({ code: p.code, name: p.name })), n: g.n, sent: g.sent, domains: g.domains, refs: g.refs, emails: g.emails, meetings: g.meetings,
            files: g.files.length ? { count: g.files.length, working: g.workingFiles, days: g.fileDays, names: g.files.filter(f => f.kind === 'working').concat(g.files.filter(f => f.kind !== 'working')).slice(0, 20).map(f => f.name), sessions: g.fileSessions } : null })) })
      });
      const out = await res.json().catch(() => ({}));
      clearInterval(tick);
      if (week !== wk || $('#scan').hidden) return; // the person moved on meanwhile
      if (!res.ok || !out.ok) { waiting(false); words.textContent = 'Claude could not help this time: ' + (out.error || 'error ' + res.status) + ' You can still choose the projects below.'; return; }
      drawScan(groups, count, { byId: new Map(out.groups.map(g => [g.id, g])), projects: new Map((out.projects || []).map(x => [x.code.toLowerCase(), x])), summary: out.summary });
    } catch (e) { waiting(false); words.textContent = 'Claude could not be reached. You can still choose the projects below.'; }
  }
  // One row per project. Threads that are certainly the same project (a job number, a match
  // remembered from before, or Claude being at least fairly sure) are shown together as one row;
  // the rest get a row each for the person to place. Rows given the same project are added as
  // one timesheet line.
  function drawScan(groups, count, ai) {
    const box = $('#scan'); box.textContent = '';
    const shown = groups.filter(g => g.code || g.n > 1 || g.candidates.length || g.meetings.length).slice(0, 36);
    box.appendChild(el('h3', { style: 'font-size:15px', text: 'From your emails, calendar and files this week' }));
    const meetings = CAL ? CAL.length : 0;
    box.appendChild(el('div', { cls: 'muted', text: count + ' emails' + (CAL ? ', ' + meetings + (meetings === 1 ? ' meeting' : ' meetings') : '') + (FILES ? ', ' + FILES.length + ' saved files' : '') + ' in ' + groups.length + ' threads. ' + (CAL ? '' : 'Your calendar could not be read; sign out and in again to allow it. ') + 'Check the project against each row, then add them. Your choices are remembered for next time. ' + (ai ? 'The hours and notes are Claude\'s estimate from the emails: correct them on the timesheet.' : 'Hours are yours to enter.') }));
    if (ai && ai.summary) box.appendChild(el('div', { cls: 'statebox', text: ai.summary }));
    if (!shown.length) { box.appendChild(el('div', { cls: 'muted', text: 'Nothing that looks like project work was found.' })); return; }

    // Put the threads into rows.
    const rows = [], byCode = new Map();
    shown.forEach(g => {
      const a = ai ? ai.byId.get(g.id) : null;
      const sure = g.code || (a && a.code && a.confidence !== 'low' ? a.code : '');
      if (!sure) { rows.push({ code: '', groups: [g], claude: a && a.code ? a : null }); return; }
      const key = sure.toLowerCase();
      if (!byCode.has(key)) { const row = { code: sure, groups: [], claude: null }; byCode.set(key, row); rows.push(row); }
      byCode.get(key).groups.push(g);
    });
    // Claude's combined figures for a project; failing that, its figures for the threads added up.
    rows.forEach(row => {
      if (!row.code || !ai) return;
      const whole = ai.projects.get(row.code.toLowerCase());
      const parts = row.groups.map(g => ai.byId.get(g.id)).filter(a => a && a.code && a.code.toLowerCase() === row.code.toLowerCase());
      if (whole) row.claude = Object.assign({ confidence: parts.some(a => a.confidence === 'medium') ? 'medium' : 'high' }, whole);
      else if (parts.length) row.claude = { code: row.code, confidence: parts[0].confidence, hours: parts[0].hours, split: parts[0].split, narrative: parts[0].narrative, stage: parts[0].stage, additional: parts[0].additional };
    });
    rows.sort((x, y) => (x.code ? 0 : 1) - (y.code ? 0 : 1) || y.groups.reduce((s, g) => s + g.n, 0) - x.groups.reduce((s, g) => s + g.n, 0));

    const picks = [];
    rows.forEach(row => {
      const first = row.groups[0], n = row.groups.reduce((s, g) => s + g.n, 0), sent = row.groups.reduce((s, g) => s + g.sent, 0);
      const meets = row.groups.reduce((s, g) => s + g.meetings.length, 0), meetHours = row.groups.reduce((s, g) => s + g.meetingHours, 0);
      const files = row.groups.reduce((s, g) => s + g.files.length, 0), fileDays = new Set(row.groups.flatMap(g => g.fileDays)).size;
      const sessions = row.groups.flatMap(g => g.fileSessions || []), DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const known = row.code ? INDEX.byCode.get(row.code.toLowerCase()) : null;
      const label = known ? known.name : first.label;
      const sel = el('select', { 'aria-label': 'Project for ' + label });
      const opt = (v, t) => { const o = el('option', { value: v, text: t }); sel.appendChild(o); return o; };
      if (row.code) opt(row.code, row.code + (known ? ' · ' + known.name : ''));
      const seen = new Set([row.code.toLowerCase()]);
      const offer = p => { if (p && !seen.has(p.code.toLowerCase())) { seen.add(p.code.toLowerCase()); opt(p.code, p.code + ' · ' + p.name); } };
      if (row.claude && !row.code) offer(INDEX.byCode.get(row.claude.code.toLowerCase()));
      row.groups.forEach(g => g.candidates.forEach(offer));
      if (!seen.has(Scan.PROPOSALS.toLowerCase())) opt(Scan.PROPOSALS, 'Fee proposal time');
      opt('?', 'Another project…');
      opt('', 'Not project work (leave out)');
      sel.value = row.code || '';
      const find = el('input', { type: 'search', placeholder: 'Project number or name', hidden: true, 'aria-label': 'Find a project for ' + label });
      const hits = el('div', { cls: 'results', hidden: true });
      sel.addEventListener('change', () => { find.hidden = sel.value !== '?'; hits.hidden = true; if (!find.hidden) find.focus(); });
      find.addEventListener('input', () => {
        const q = find.value.trim().toLowerCase(); hits.textContent = '';
        if (q.length < 2) { hits.hidden = true; return; }
        S.projects.filter(p => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 6).forEach(p => hits.appendChild(el('button', { type: 'button', onclick: () => {
          const o = opt(p.code, p.code + ' · ' + p.name); sel.insertBefore(o, sel.firstChild); sel.value = p.code; find.hidden = true; hits.hidden = true;
        } }, [el('span', { cls: 'num', text: p.code }), '  ' + p.name])));
        hits.hidden = !hits.children.length;
      });
      picks.push({ row, sel });
      const domains = [...new Set(row.groups.flatMap(g => g.domains))], refs = [...new Set(row.groups.flatMap(g => g.refs))];
      const subjects = [...new Set(row.groups.flatMap(g => g.subjects))];
      const why = row.groups.length > 1 ? row.groups.length + ' threads put together' : WHY[first.source];
      const c = row.claude;
      box.appendChild(el('div', { cls: 'scanrow' }, [
        el('div', null, [
          el('div', { style: 'font-weight:600', text: label }),
          el('div', { cls: 'why', text: [n ? n + (n === 1 ? ' email' : ' emails') + (sent ? ', ' + sent + ' sent by you' : '') : '', meets ? meets + (meets === 1 ? ' meeting, ' : ' meetings, ') + meetHours + ' h' : '', files ? files + (files === 1 ? ' file saved' : ' files saved') + (fileDays > 1 ? ' over ' + fileDays + ' days' : '') : ''].filter(Boolean).join(' · ') + (domains.length ? ' · ' + domains.slice(0, 3).join(', ') : '') + (refs.length ? ' · ref ' + refs.slice(0, 2).join(', ') : '') }),
          sessions.length ? el('div', { cls: 'why', text: 'Saved: ' + sessions.slice(0, 3).map(s => s.name + ' ' + DAYS[new Date(s.day + 'T12:00:00').getDay()] + ' ' + (s.first === s.last ? s.first : s.first + ' to ' + s.last + ' (' + s.saves + ' saves)')).join(' | ') + (sessions.length > 3 ? ' | and ' + (sessions.length - 3) + ' more' : '') }) : null,
          subjects.length > 1 || subjects[0] !== label ? el('div', { cls: 'why', text: subjects.slice(0, 4).join(' | ') + (subjects.length > 4 ? ' | and ' + (subjects.length - 4) + ' more' : '') }) : null
        ]),
        el('div', null, [sel, find, hits,
          el('div', { cls: 'why', text: why + (c && !first.code ? ' · Claude: ' + c.confidence + ' confidence' : '') }),
          c ? el('div', { cls: 'why', style: 'color:#16202A', text: (row.code ? '' : 'If ' + c.code + ': ') + c.hours + ' h · ' + c.narrative + (c.additional ? ' Possible extra: ' + c.additional : '') }) : null])
      ]));
    });
    if (groups.length > shown.length) box.appendChild(el('div', { cls: 'muted', text: (groups.length - shown.length) + ' single emails with no project found are not shown.' }));
    const go = el('button', { cls: 'btn primary', type: 'button', id: 'scan-go', text: 'Add to timesheet' });
    go.addEventListener('click', async () => {
      let added = 0, learned = false; const applied = new Set();
      for (const { row, sel } of picks) {
        const code = sel.value; if (!code || code === '?') continue;
        const p = INDEX.byCode.get(code.toLowerCase()) || { code, name: row.groups[0].label, type: /^PM\d/i.test(code) ? 'project' : 'admin' };
        let line = ts.lines.find(l => l.code.toLowerCase() === p.code.toLowerCase());
        if (!line) { const cats = catsFor(p.type); line = { code: p.code, name: p.name, type: p.type, hours: 0, cats, split: cats.map((k, j) => (j ? 0 : 100)), note: '' }; ts.lines.push(line); added++; }
        // Claude's figures apply only if the project it meant is the one chosen.
        // They are the whole project's figures, so they are used once however many rows chose it.
        const use = row.claude && row.claude.code.toLowerCase() === p.code.toLowerCase() && !applied.has(p.code.toLowerCase()) ? row.claude : null;
        if (use) applied.add(p.code.toLowerCase());
        if (use) {
          line.hours = Math.round(((+line.hours || 0) + use.hours) * 4) / 4;
          if (use.split.length === line.cats.length && line.cats.length > 1 && !line.note) line.split = use.split.slice();
          line.note = [line.note, use.narrative].filter(Boolean).join(' ');
          if (use.stage) line.stage = use.stage;
          if (use.additional) line.additional = [line.additional, use.additional].filter(Boolean).join(' ');
        } else if (!line.note) line.note = row.groups.map(g => Scan.note(g)).join(' ');
        for (const g of row.groups) if (g.source !== 'number' && g.source !== 'proposal') { ALIASES = Scan.learn(ALIASES, g, p.code); learned = true; }
      }
      box.hidden = true; render(); changed();
      $('#saved').textContent = added + (added === 1 ? ' project added' : ' projects added') + ' from your week. ' + (ai ? 'Check the hours and notes.' : 'Enter the hours.');
      if (learned) api.writeJson('People/' + S.me.upn + '/aliases.json', { schema: 1, aliases: ALIASES }).catch(() => { /* asked again next time */ });
    });
    box.appendChild(el('div', { cls: 'btns' }, [go, el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: () => { box.hidden = true; } })]));
  }

  // ----- a dropped spreadsheet, and the RSD sheet (timesheet-parts.js) -----
  const page = {
    el, fmt, r25, api, rsd, catsFor, locked, me: () => S.me.upn, projects: () => S.projects, ts: () => ts, week: () => wk, rsdOn: () => rsdOn,
    open: async w => { if (w !== wk) { wk = w; await loadWeek(); } }, draw: () => render(), changed: () => changed()
  };
  const drop = Parts.sheetDrop(page, $('#drop'), $('#sheetbox'));
  let RSD = null;                      // the RSD set-up, managers only
  $('#rsdsetup').addEventListener('click', async () => {
    const box = $('#rsdbox'); if (!box.hidden) { box.hidden = true; return; }
    try { await Parts.rsdSetup(page, box, async () => { RSD = await rsd.settings(); rsdOn = await rsd.isRsd(); render(); $('#teamnote').textContent = 'RSD setup saved.'; }); }
    catch (e) { box.hidden = true; $('#teamnote').textContent = 'Could not open the RSD setup: ' + (e.message || e); }
  });

  // ----- week, submit, reopen -----
  async function loadWeek() {
    await flush();
    $('#err').textContent = ''; $('#saved').textContent = '';
    history.replaceState(null, '', '#' + wk);
    try { ts = (await api.getWeek(wk)) || blank(); } catch (e) { ts = blank(); $('#err').textContent = 'Could not read this week: ' + (e.message || e); }
    ts.lines = ts.lines || [];
    render();
    if (S.manager) loadTeam();
  }
  $('#prev').addEventListener('click', () => { drop.close(); wk = T.addDays(wk, -7); loadWeek(); });
  $('#next').addEventListener('click', () => { drop.close(); wk = T.addDays(wk, 7); loadWeek(); });
  $('#submit').addEventListener('click', async () => {
    $('#err').textContent = '';
    const holiday = rsdOn && ts.rsd && ts.rsd.normal.some(v => /^h$/i.test(v));
    if (!T.totalHours(ts) && !holiday) { $('#err').textContent = 'Enter some hours first.'; return; }
    if (rsdOn) { const bad = window.qprRsd.problems(ts); if (bad.length) { $('#err').textContent = 'The RSD sheet is not ready. ' + bad.join(' '); return; } }
    await flush();
    try { ts = await api.submitWeek(ts); render(); if (S.manager) loadTeam(); } catch (e) { $('#err').textContent = 'Could not submit: ' + (e.message || e); }
  });
  $('#reopen').addEventListener('click', async () => {
    try { ts = await api.reopenWeek(ts); render(); if (S.manager) loadTeam(); } catch (e) { $('#err').textContent = 'Could not reopen: ' + (e.message || e); }
  });
  $('#copylast').addEventListener('click', async () => {
    const last = await api.getWeek(T.addDays(wk, -7)).catch(() => null);
    if (!last || !(last.lines || []).length) { $('#err').textContent = 'There is no timesheet for last week to start from.'; return; }
    ts.lines = last.lines.map(l => Object.assign({}, l, { note: '' }));
    render(); changed();
  });

  // ----- managers: the team's week, and posting to the spreadsheet -----
  let TEAM = [];
  const statusOf = t => !t ? ['Missing', 'p-late'] : t.status === 'posted' ? ['Posted', 'p-ok'] : t.status === 'submitted' ? ['Submitted', 'p-draft'] : ['Draft, not submitted', 'p-grey'];
  async function loadTeam() {
    $('#teamlabel').textContent = 'Team · ' + $('#wklabel').textContent;
    const body = $('#teamrows'); $('#teamdetail').textContent = '';
    try { TEAM = await api.team(wk); } catch (e) { $('#teamnote').textContent = 'Could not read the team: ' + (e.message || e); return; }
    body.textContent = '';
    if (!TEAM.length) $('#teamnote').textContent = 'Nobody is set up yet. Press People to add them.';
    else $('#teamnote').textContent = TEAM.filter(x => x.ts && x.ts.status !== 'draft').length + ' of ' + TEAM.length + ' submitted';
    TEAM.forEach(x => {
      const st = statusOf(x.ts);
      body.appendChild(el('tr', null, [
        el('td', { text: x.person.name || x.person.upn }), el('td', null, [el('span', { cls: 'pill ' + st[1], text: st[0] })]),
        el('td', { cls: 'r', text: x.ts ? fmt(T.totalHours(x.ts)) : '' }),
        el('td', { cls: 'r' }, [x.ts ? el('button', { cls: 'btn', type: 'button', text: x.ts.status === 'submitted' ? 'Check and post' : 'View', onclick: () => showPerson(x) }) : null])
      ]));
    });
  }
  async function showPerson(x) {
    const box = $('#teamdetail'); box.textContent = '';
    const rows = el('tbody');
    x.ts.lines.forEach(l => rows.appendChild(el('tr', null, [
      el('td', null, [el('span', { cls: 'num', text: l.code }), ' ' + (l.name || '')]),
      el('td', { text: T.hoursByCat(l).filter(c => c.h).map(c => c.k + ' ' + fmt(c.h)).join(', ') + (l.note ? (l.cats && l.cats.length ? ' · ' : '') + l.note : '') + (l.stage ? ' · Stage: ' + l.stage : '') + (l.additional ? ' · Possible extra: ' + l.additional : '') }),
      el('td', { cls: 'r', text: fmt(+l.hours || 0) })
    ])));
    const out = el('div', { cls: 'plan', role: 'status', text: x.ts.status === 'submitted' ? 'Checking what would be written to the spreadsheet…' : '' });
    const card = el('div', { cls: 'tcard', style: 'margin-top:12px' }, [
      el('h3', { style: 'font-size:15px', text: (x.person.name || x.person.upn) + ' · sheet "' + x.person.sheet + '"' }),
      el('div', { cls: 'tbl' }, [el('table', null, [el('thead', null, [el('tr', null, [el('th', { text: 'Project' }), el('th', { text: 'Split and note' }), el('th', { cls: 'r', text: 'Hours' })])]), rows])]),
      out
    ]);
    box.appendChild(card);
    if (RSD) Parts.rsdApproval(page, RSD, x, box, async text => { const own = x.person.upn === S.me.upn && x.ts.week === wk; if (own) { ts = x.ts; render(); } $('#teamnote').textContent = text; });
    if (x.ts.status !== 'submitted') { out.hidden = !x.ts.posted; if (x.ts.posted) out.textContent = 'Posted ' + new Date(x.ts.posted.at).toLocaleString('en-GB') + ' by ' + x.ts.posted.by + ': ' + x.ts.posted.cells.map(c => c.code + ' ' + c.cell + ' = ' + c.hours).join(', '); return; }
    try {
      const plan = await api.postPlan(S.settings, x.person, x.ts);
      out.textContent = '';
      if (plan.errors.length) { out.appendChild(el('div', { cls: 'err', text: plan.errors.join(' ') })); return; }
      if (!plan.writes.length) out.appendChild(el('div', { text: 'The spreadsheet already has these hours. Posting will only mark the timesheet as posted.' }));
      plan.writes.forEach(w => out.appendChild(el('div', { text: w.code + ': cell ' + w.cell + ' becomes ' + w.hours + (w.newRow ? ' (new row ' + w.row + ' on the sheet)' : w.was === null ? ' (empty now)' : ' (now ' + w.was + ')') })));
      const go = el('button', { cls: 'btn primary', type: 'button', style: 'margin-top:8px', text: plan.writes.length ? 'Write ' + plan.writes.length + (plan.writes.length === 1 ? ' cell' : ' cells') + ' to the spreadsheet' : 'Mark as posted' });
      go.addEventListener('click', async () => {
        go.disabled = true; go.textContent = 'Posting…';
        try {
          const done = await api.post(S.settings, x.person, x.ts);
          if (!done.ok) { out.appendChild(el('div', { cls: 'err', text: done.errors.join(' ') })); go.disabled = false; return; }
          if (x.person.upn === S.me.upn && x.ts.week === wk) { ts = done.ts; render(); }
          await loadTeam();
          $('#teamnote').textContent = (x.person.name || x.person.upn) + ': ' + done.writes.length + ' cells written to the spreadsheet.';
        } catch (e) { out.appendChild(el('div', { cls: 'err', text: 'Posting failed: ' + (e.message || e) })); go.disabled = false; go.textContent = 'Try again'; }
      });
      out.appendChild(go);
    } catch (e) { out.textContent = ''; out.appendChild(el('div', { cls: 'err', text: 'Could not read the spreadsheet: ' + (e.message || e) })); }
  }
  $('#teamrefresh').addEventListener('click', loadTeam);
  $('#pubprojects').addEventListener('click', async () => {
    const b = $('#pubprojects'); b.disabled = true; $('#teamnote').textContent = 'Reading the Projects sheet…';
    try { const n = await api.publishProjects(S.settings); S = await api.setup(); $('#teamnote').textContent = 'Project list updated: ' + n + ' projects and codes.'; }
    catch (e) { $('#teamnote').textContent = 'Could not update the project list: ' + (e.message || e); }
    b.disabled = false;
  });

  // People: name, sign-in address, sheet name.
  function personRow(p) {
    const g = $('#peoplegrid');
    const mk = (v, ph) => el('input', { value: v || '', placeholder: ph });
    const a = mk(p.name, 'Name'), b = mk(p.upn, 'name@qapm.com'), c = mk(p.sheet, 'Sheet name'), x = el('button', { cls: 'btn', type: 'button', text: 'Remove' });
    [a, b, c, x].forEach(n => { n.dataset.row = '1'; g.appendChild(n); });
    x.addEventListener('click', () => [a, b, c, x].forEach(n => n.remove()));
  }
  $('#editpeople').addEventListener('click', async () => {
    const box = $('#peoplebox'); box.hidden = !box.hidden; if (box.hidden) return;
    $('#peoplegrid').textContent = ''; $('#peopleerr').textContent = '';
    (await api.people()).forEach(personRow);
  });
  $('#addperson').addEventListener('click', () => personRow({}));
  $('#savepeople').addEventListener('click', async () => {
    const cells = [...document.querySelectorAll('#peoplegrid input')], list = [];
    for (let i = 0; i < cells.length; i += 3) list.push({ name: cells[i].value, upn: cells[i + 1].value, sheet: cells[i + 2].value });
    $('#peopleerr').textContent = 'Saving…';
    try { const res = await api.savePeople(list); $('#peopleerr').textContent = res.problems.length ? 'Saved, but: ' + res.problems.join('; ') : ''; if (!res.problems.length) $('#peoplebox').hidden = true; loadTeam(); }
    catch (e) { $('#peopleerr').textContent = 'Could not save: ' + (e.message || e); }
  });

  // ----- start -----
  try { S = await api.setup(); } catch (e) { $('#sub').textContent = 'Could not open the timesheet data: ' + (e.message || e); return; }
  $('#sub').textContent = S.me.name + (S.projects.length ? '' : ' · the project list has not been published yet');
  $('#team').hidden = !S.manager;
  if (!S.ready) {
    $('#mine').hidden = true; $('#banner').hidden = false;
    $('#banner').textContent = 'Your timesheet is not set up yet. Ask Katie or Dmitry to add you under People on this page.';
    label();
    return;
  }
  try { rsdOn = await rsd.isRsd(); if (S.manager) RSD = await rsd.settings(); }
  catch (e) { $('#err').textContent = 'The RSD part of this page could not be opened: ' + (e.message || e); }
  await loadWeek();
})();
