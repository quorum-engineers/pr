// Two parts of the Timesheet page: dropping a spreadsheet to fill in the week, and the RSD Technology
// sheet (days, approval, signature, set-up). timesheet.js draws the page and passes itself in as "p":
//   el, fmt, r25, api, rsd, me(), projects(), catsFor(type), ts(), week(), locked(), rsdOn(),
//   open(week) -> goes to another week, draw() -> draws the page again, changed() -> saves.
(function () {
  'use strict';
  const T = window.qprTimesheets, I = window.qprSheetImport, R = window.qprRsd;
  const nice = w => new Date(w + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const r2 = x => Math.round(x * 100) / 100;

  // ----- pictures and downloads -----
  // Any picture as a JPEG on white. trim: cuts away the empty paper around a signature.
  async function jpeg(blob, maxWidth, trim) {
    let bmp; try { bmp = await createImageBitmap(blob); } catch (e) { throw new Error('That file is not a picture this page can read. Use a PNG or JPEG.'); }
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    let x0 = 0, y0 = 0, x1 = c.width, y1 = c.height;
    if (trim) {
      const px = g.getImageData(0, 0, c.width, c.height), d = px.data; let a = c.width, b = c.height, e = -1, f = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; const l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; if (l > 175) d[i] = d[i + 1] = d[i + 2] = 255; if (l < 140) { if (x < a) a = x; if (x > e) e = x; if (y < b) b = y; if (y > f) f = y; } }
      g.putImageData(px, 0, 0); // the paper itself becomes white
      if (e < 0) throw new Error('No signature can be seen in that picture. Use dark ink on white paper.');
      const m = 8; x0 = Math.max(0, a - m); y0 = Math.max(0, b - m); x1 = Math.min(c.width, e + m); y1 = Math.min(c.height, f + m);
    }
    const s = Math.min(1, maxWidth / (x1 - x0)), o = document.createElement('canvas'); o.width = Math.max(1, Math.round((x1 - x0) * s)); o.height = Math.max(1, Math.round((y1 - y0) * s));
    const h = o.getContext('2d'); h.fillStyle = '#fff'; h.fillRect(0, 0, o.width, o.height); h.drawImage(c, x0, y0, x1 - x0, y1 - y0, 0, 0, o.width, o.height);
    const out = await new Promise(ok => o.toBlob(ok, 'image/jpeg', 0.92));
    return { bytes: new Uint8Array(await out.arrayBuffer()), w: o.width, h: o.height, url: o.toDataURL('image/jpeg', 0.92) };
  }
  const fromDataUrl = u => new Blob([Uint8Array.from(atob(u.split(',')[1]), c => c.charCodeAt(0))], { type: 'image/jpeg' });
  function download(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // A button that opens the file chooser.
  function chooser(p, text, accept, onfile) {
    const f = p.el('input', { type: 'file', accept, hidden: true, 'aria-label': text });
    f.addEventListener('change', () => { const x = f.files[0]; f.value = ''; if (x) onfile(x); });
    return p.el('span', null, [p.el('button', { cls: 'btn', type: 'button', text, onclick: () => f.click() }), f]);
  }

  // ----- dropping a spreadsheet -----
  function sheetDrop(p, zone, box) {
    const { el, fmt } = p, input = zone.querySelector('input'); let names = null, list = null;
    const say = (text, cls) => { box.textContent = ''; box.hidden = false; box.appendChild(el('div', { cls: cls || 'err', text })); };
    const close = () => { box.hidden = true; box.textContent = ''; };

    async function take(file) {
      if (!file) return;
      if (p.locked()) { say('This week is already submitted. Reopen it first, then drop the file again.'); return; }
      say('Reading ' + file.name + '…', 'muted');
      try {
        const weeks = await I.read(file.name, new Uint8Array(await file.arrayBuffer()), p.week());
        if (!names) { const n = await p.api.readJson('People/' + p.me() + '/sheet-names.json').catch(() => null); names = (n && n.value && n.value.names) || {}; }
        if (!weeks.length) { say('No hours were found in ' + file.name + '. The sheet needs a row of days (Monday, Tuesday…) or a column called Hours, with a project on each row.'); return; }
        show(file.name, weeks);
      } catch (e) { say(e.message || String(e)); }
    }

    function show(name, weeks) {
      const here = weeks.filter(w => w.week === p.week()), undated = weeks.filter(w => !w.week);
      const now = here[0] || (weeks.length === 1 && undated[0]);
      if (now) { review(name, weeks, now); return; }
      box.textContent = ''; box.hidden = false;
      const dated = weeks.filter(w => w.week);
      box.appendChild(el('h3', { style: 'font-size:15px', text: name }));
      if (!dated.length) { box.appendChild(el('div', { cls: 'err', text: 'The file has several timesheets and none says which week it is for. Write the dates above each one, then drop it again.' })); return; }
      box.appendChild(el('div', { cls: 'muted', text: dated.length === 1 ? 'This file is for another week. Open that week to add it.' : 'This file has other weeks in it. Which one do you want to add?' }));
      box.appendChild(el('div', { cls: 'btns' }, others(name, weeks, dated)));
    }
    const others = (name, weeks, some) => some.map(w => el('button', { cls: 'btn', type: 'button', text: 'Week of ' + nice(w.week) + ' · ' + fmt(r2(w.rows.reduce((a, r) => a + r.hours, 0))), onclick: async () => {
      await p.open(w.week);
      if (p.locked()) say('The week of ' + nice(w.week) + ' is already submitted. Reopen it first, then drop the file again.'); else review(name, weeks, w);
    } }));

    // Every row with the project it is taken to be for. Nothing changes until "Add to timesheet".
    function review(name, weeks, w) {
      box.textContent = ''; box.hidden = false;
      const add = kids => kids.forEach(k => k && box.appendChild(k));
      add([el('h3', { style: 'font-size:15px', text: name }), el('div', { cls: 'muted', text: w.week ? 'Week of ' + nice(w.week) + '.' : 'The file does not say which week it is for. It will go into the week on screen, ' + nice(p.week()) + '.' })]);
      if (w.rsd) {
        if (!p.rsdOn()) { add([el('div', { cls: 'err', text: 'This is an RSD timesheet. It has hours by day but no projects, so it cannot fill in this page.' })]); return; }
        const go = el('button', { cls: 'btn primary', type: 'button', text: 'Fill in the RSD days' });
        go.addEventListener('click', () => { const d = days(); d.normal = [5, 6, 0, 1, 2, 3, 4].map(i => { const v = w.rsd[i]; return v === '' || v === 0 ? '' : String(v); }); close(); p.draw(); p.changed(); });
        add([el('div', { text: 'This is an RSD timesheet: it fills in the days below. Add the projects as well, because the two totals have to match.' }), el('div', { cls: 'btns' }, [go, shut()])]);
        return;
      }
      if (!list) { list = el('datalist', { id: 'projectnames' }, p.projects().map(x => el('option', { value: x.code, label: x.name }))); document.body.appendChild(list); }
      const find = v => { const s = v.trim().toLowerCase(); return s && p.projects().find(x => x.code.toLowerCase() === s || x.name.toLowerCase() === s || T.sheetCode(x.code).toLowerCase() === s); };
      const rows = w.rows.map(r => {
        const code = I.projectFor(r.label, p.projects(), names, 'Admin003'), was = find(code);
        const tick = el('input', { type: 'checkbox', checked: true, 'aria-label': 'Add ' + r.label }), pick = el('input', { list: 'projectnames', value: was ? was.code : '', placeholder: 'Type a project number or name', 'aria-label': 'Project for ' + r.label, autocomplete: 'off' });
        const note = el('div', { cls: 'why' }), x = { r, tick, pick, guessed: was ? was.code : '', node: null, project: () => find(pick.value), note };
        x.node = el('div', { cls: 'scanrow' }, [el('label', { cls: 'tickrow' }, [tick, el('span', null, [el('b', { text: fmt(r2(r.hours)) }), ' ' + r.label])]), el('div', null, [pick, note])]);
        pick.addEventListener('input', check); tick.addEventListener('change', check);
        return x;
      });
      const total = el('div', { role: 'status' }), err = el('div', { cls: 'err', role: 'alert' });
      const go = el('button', { cls: 'btn primary', type: 'button', text: 'Add to timesheet', onclick: apply });
      function check() {
        let sum = 0;
        rows.forEach(x => {
          const pr = x.project(), old = pr && p.ts().lines.find(l => l.code.toLowerCase() === pr.code.toLowerCase());
          if (x.tick.checked) sum += x.r.hours;
          x.note.textContent = !x.tick.checked ? 'Left out' : !pr ? (x.pick.value.trim() ? 'Not in the project list' : 'Choose the project') : pr.name + (old && +old.hours ? ' · replaces ' + fmt(+old.hours) : '');
          x.note.className = x.tick.checked && !pr ? 'why need' : 'why';
        });
        const all = r2(w.rows.reduce((a, r) => a + r.hours, 0));
        total.textContent = 'Adding ' + fmt(r2(sum)) + (r2(sum) === all ? ', all the hours in the file.' : ' of the ' + fmt(all) + ' in the file.');
      }
      function apply() {
        const on = rows.filter(x => x.tick.checked); err.textContent = '';
        if (!on.length) { err.textContent = 'Tick at least one row.'; return; }
        if (on.some(x => !x.project())) { err.textContent = 'Choose a project for each ticked row, or untick it.'; return; }
        const odd = on.find(x => x.r.over); if (odd) { err.textContent = 'The hours for "' + odd.r.label + '" cannot be right. Correct the file or untick the row.'; return; }
        const by = new Map(); on.forEach(x => { const c = x.project(); by.set(c.code, { c, h: (by.get(c.code) ? by.get(c.code).h : 0) + x.r.hours }); });
        const lines = p.ts().lines; let rounded = false;
        by.forEach(({ c, h }) => {
          const hours = p.r25(h); if (Math.abs(hours - h) > 0.001) rounded = true;
          const old = lines.find(l => l.code.toLowerCase() === c.code.toLowerCase());
          if (old) old.hours = hours; else { const cats = p.catsFor(c.type); lines.push({ code: c.code, name: c.name, type: c.type, hours, cats, split: cats.map((k, j) => (j ? 0 : 100)), note: '' }); }
        });
        let weekend = false;
        if (p.rsdOn() && on.every(x => x.r.days)) {
          const d = days(), sum = i => r2(on.reduce((a, x) => a + x.r.days[i], 0));
          d.normal = ['', ''].concat([0, 1, 2, 3, 4].map(i => (sum(i) ? String(sum(i)) : ''))); weekend = !!(sum(5) + sum(6));
        }
        // What was chosen by hand is remembered, so the same row is known next week.
        let learned = false; on.forEach(x => { const c = x.project().code; if (c !== x.guessed) { names[I.norm(x.r.label)] = c; learned = true; } });
        if (learned) p.api.writeJson('People/' + p.me() + '/sheet-names.json', { schema: 1, names }).catch(() => { /* asked again next time */ });
        p.draw(); p.changed();
        box.textContent = '';
        box.appendChild(el('div', { role: 'status', text: by.size + (by.size === 1 ? ' project' : ' projects') + ' added from ' + name + '. Check the hours and the split between categories, then submit.' + (rounded ? ' Hours were rounded to the nearest quarter.' : '') + (weekend ? ' Saturday and Sunday belong to the next RSD week, so they are not on this RSD sheet.' : '') }));
        const more = weeks.filter(x => x !== w && x.week);
        box.appendChild(el('div', { cls: 'btns' }, (more.length ? others(name, weeks, more) : []).concat(shut())));
      }
      rows.forEach(x => box.appendChild(x.node));
      add([total, err, el('div', { cls: 'btns' }, [go, shut()])]); check();
    }
    const shut = () => el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: close });
    const days = () => { const ts = p.ts(); ts.rsd = Object.assign(R.blank(), ts.rsd); return ts.rsd; };

    zone.addEventListener('click', e => { if (e.target !== input) input.click(); });
    zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; take(f); });
    // A file dropped anywhere on the page counts, and never opens in the browser instead of it.
    let over = 0; const files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', e => { if (files(e)) { over++; zone.classList.add('over'); } });
    window.addEventListener('dragleave', e => { if (files(e) && --over <= 0) { over = 0; zone.classList.remove('over'); } });
    window.addEventListener('dragover', e => { if (files(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    window.addEventListener('drop', e => { if (!files(e)) return; e.preventDefault(); over = 0; zone.classList.remove('over'); if (zone.offsetParent === null && !p.locked()) return; take(e.dataTransfer.files[0]); });
    return { close };
  }

  // ----- the RSD sheet: the person's own days -----
  // Returns { check() } to bring the totals up to date without drawing the boxes again.
  function rsdDays(p, box) {
    const { el, fmt } = p, ts = p.ts(), lock = p.locked(), d = Object.assign(R.blank(), ts.rsd), week = p.week();
    if (!lock) ts.rsd = d;
    box.textContent = ''; box.hidden = false;
    const totals = {}, head = el('tr', null, [el('th', { text: '' })].concat(R.DAYS.map((x, i) => el('th', { cls: 'c' }, [x, el('br'), el('span', { cls: 'muted', text: R.uk(R.dateOf(week, i)).slice(0, 5) })])), [el('th', { cls: 'c', text: 'TOTAL' })]));
    const body = R.ROWS.map(([k, name]) => el('tr', null, [el('th', { text: k === 'other' ? 'Other' : name })].concat(d[k].map((v, i) => {
      const x = el('input', { value: v, disabled: lock, inputmode: k === 'normal' || k === 'overtime' ? 'text' : null, maxlength: '8', 'aria-label': name + ', ' + R.DAYS[i] + ' ' + R.uk(R.dateOf(week, i)) });
      x.addEventListener('input', () => { d[k][i] = x.value.trim(); p.changed(); });
      return el('td', null, [x]);
    }), [totals[k] = el('td', { cls: 'c' })])));
    const what = el('input', { cls: 'note-in', value: d.otherWhat, disabled: lock, maxlength: '40', placeholder: 'What "Other" is for, e.g. car parking', 'aria-label': 'What Other is for' });
    const notes = el('textarea', { cls: 'note-in', rows: '2', disabled: lock, maxlength: '340', placeholder: 'Notes for the RSD sheet (optional)', 'aria-label': 'Notes for the RSD sheet' }); notes.value = d.notes;
    what.addEventListener('input', () => { d.otherWhat = what.value; p.changed(); }); notes.addEventListener('input', () => { d.notes = notes.value; p.changed(); });
    const state = el('div', { role: 'status' }), err = el('div', { cls: 'err', role: 'alert' });
    [el('h3', { style: 'font-size:15px', text: 'RSD timesheet, week ending Friday ' + R.uk(R.friday(week)) }),
      el('div', { cls: 'muted', text: 'Hours worked each day. Write H for a holiday and 0 for unpaid absence. The week starts on the Saturday before.' }),
      el('div', { cls: 'tbl' }, [el('table', { cls: 'rsd' }, [el('thead', null, [head]), el('tbody', null, body)])]), what, notes, state].forEach(x => box.appendChild(x));
    const done = ts.rsd && ts.rsd.approval;
    if (done) {
      const b = el('button', { cls: 'btn primary', type: 'button', text: 'Download signed RSD sheet' });
      b.addEventListener('click', async () => { b.disabled = true; err.textContent = ''; try { download(await p.rsd.sheet(null, week), R.fileName(week)); } catch (e) { err.textContent = 'Could not download it: ' + (e.message || e); } b.disabled = false; });
      box.appendChild(el('div', { cls: 'btns' }, [b])); box.appendChild(err);
    }
    function check() {
      R.ROWS.forEach(([k]) => { const n = R.sum(d[k]); totals[k].textContent = n ? String(n) : ''; });
      const bad = R.problems(p.ts());
      state.className = !done && bad.length ? 'why need' : 'muted';
      state.textContent = done ? 'Signed by ' + done.by + ' on ' + R.uk(done.at.slice(0, 10)) + (done.sentAt ? ' and emailed to ' + done.to + '.' : '.') : bad.length ? bad.join(' ') : lock ? 'Waiting for a director to sign it.' : 'The days match the project hours (' + fmt(T.totalHours(p.ts())) + ').';
    }
    check();
    return { check };
  }

  // ----- the RSD sheet: checking and signing (managers) -----
  // x: { person, ts } as read for the team. after(): draws the team again.
  function rsdApproval(p, cfg, x, box, after) {
    const { el } = p, who = cfg.people.find(a => a.upn === x.person.upn); if (!who) return;
    const d = Object.assign(R.blank(), x.ts.rsd), week = x.ts.week, by = cfg.approvers.find(a => a.upn === p.me());
    const card = el('div', { cls: 'tcard', style: 'margin-top:12px' }), say = el('div', { role: 'status' }), err = el('div', { cls: 'err', role: 'alert' }), act = el('div', { cls: 'btns' });
    const row = (name, v, total) => el('tr', null, [el('th', { text: name })].concat(v.map(c => el('td', { cls: 'c', text: c })), [el('td', { cls: 'c', text: total })]));
    [el('h3', { style: 'font-size:15px', text: 'RSD timesheet, week ending Friday ' + R.uk(R.friday(week)) }),
      el('div', { cls: 'tbl' }, [el('table', { cls: 'rsd' }, [el('thead', null, [el('tr', null, [''].concat(R.DAYS, 'TOTAL').map(t => el('th', { cls: 'c', text: t })))]), el('tbody', null, R.ROWS.map(([k, n]) => row(k === 'other' && d.otherWhat ? 'Other: ' + d.otherWhat : n, d[k], R.sum(d[k]) ? String(R.sum(d[k])) : '')))])]),
      d.notes ? el('div', { text: 'Notes: ' + d.notes }) : null, say, act, err].forEach(n => n && card.appendChild(n));
    box.appendChild(card);
    const fetchIt = () => { const b = el('button', { cls: 'btn', type: 'button', text: 'Download signed sheet' }); b.addEventListener('click', async () => { err.textContent = ''; try { download(await p.rsd.sheet(x.person.upn, week), R.fileName(week)); } catch (e) { err.textContent = 'Could not download it: ' + (e.message || e); } }); return b; };
    const sent = (how, to) => (how.sentAt ? ' Emailed to ' + to + '.' : how.draft ? ' It has NOT been emailed: the dashboard has no permission to send, so the email is waiting in your Outlook Drafts.' : '') + (how.unrecorded ? ' The timesheet could not be marked as emailed, so do not send it again from here.' : '');
    async function send(bytes) {
      say.textContent = 'Emailing it to ' + who.email + '…'; act.textContent = '';
      try { const r = await p.rsd.email(x.ts, x.person, who.name, bytes || await p.rsd.sheet(x.person.upn, week)); x.ts = r.ts; await after('RSD timesheet for ' + who.name + ' signed.' + sent(r.how, who.email)); draw(r.how); }
      catch (e) { draw(); err.textContent = 'The sheet is signed and saved, but the email failed: ' + (e.message || e) + ' Look in your Sent Items before you try again.'; }
    }
    function draw(how) {
      act.textContent = ''; err.textContent = '';
      const a = x.ts.rsd && x.ts.rsd.approval;
      if (a) {
        say.textContent = 'Signed by ' + a.by + ' on ' + R.uk(a.at.slice(0, 10)) + '.' + sent(how || a, a.to); act.appendChild(fetchIt());
        if (!how && !a.sentAt && !a.draft && a.upn === p.me()) act.appendChild(el('button', { cls: 'btn primary', type: 'button', text: 'Email it to ' + a.to, onclick: () => send() }));
        return;
      }
      if (x.ts.status === 'draft') { say.textContent = 'Not submitted yet.'; return; }
      const bad = R.problems(x.ts); if (bad.length) { say.textContent = bad.join(' ') + ' Ask ' + who.name + ' to reopen it and put it right.'; return; }
      if (!by) { say.textContent = 'Waiting for ' + (cfg.approvers.map(c => c.name).join(' or ') || 'an approver to be named under RSD setup') + ' to sign.'; return; }
      if (who.upn === p.me()) { say.textContent = 'Somebody else has to approve your own timesheet.'; return; }
      sign();
    }
    async function sign() {
      say.textContent = 'Looking for your signature…';
      let pic = null; try { const b = await p.rsd.signature(); if (b) pic = await jpeg(new Blob([b]), 900); } catch (e) { say.textContent = ''; err.textContent = 'Could not read your signature: ' + (e.message || e); return; }
      ready(pic);
    }
    function ready(pic) {
      act.textContent = ''; say.textContent = '';
      const choose = chooser(p, pic ? 'Change my signature' : 'Choose a picture of my signature', 'image/png,image/jpeg,image/webp', async f => {
        err.textContent = ''; try { const s = await jpeg(f, 900, true); await p.rsd.saveSignature(s.bytes); ready(s); } catch (e) { err.textContent = e.message || String(e); }
      });
      if (!pic) { say.textContent = 'To sign, add a picture of your signature first: dark ink on white paper. It is kept in your own OneDrive, where only you can open it.'; act.appendChild(choose); return; }
      say.appendChild(el('img', { src: pic.url, alt: 'Your signature', cls: 'signature' }));
      const go = el('button', { cls: 'btn primary', type: 'button', text: 'Approve, sign and email to ' + who.email });
      go.addEventListener('click', async () => {
        go.disabled = true; go.textContent = 'Signing…'; err.textContent = '';
        try {
          const logo = cfg.logo ? await jpeg(fromDataUrl(cfg.logo), 1400) : null;
          const r = await p.rsd.approve(cfg, x.person, x.ts, info => R.pdf(Object.assign(info, { logo, sign: pic })));
          x.ts = r.ts; await send(r.bytes);
        } catch (e) { err.textContent = e.message || String(e); go.disabled = false; go.textContent = 'Approve, sign and email to ' + who.email; }
      });
      act.appendChild(go); act.appendChild(choose);
    }
    draw();
  }

  // ----- the RSD sheet: set-up (managers) -----
  async function rsdSetup(p, box, saved) {
    const { el } = p; box.textContent = ''; box.hidden = false;
    const [cfg, staff] = await Promise.all([p.rsd.settings(), p.api.people()]); let logo = cfg.logo;
    const err = el('div', { cls: 'err', role: 'alert' });
    const client = el('input', { cls: 'note-in', value: cfg.client, 'aria-label': 'RSD client name' });
    const pic = el('div', { cls: 'btns' }); const showLogo = () => { pic.textContent = ''; pic.appendChild(logo ? el('img', { src: logo, alt: 'Logo for the RSD sheet', cls: 'signature' }) : el('span', { cls: 'muted', text: 'No logo yet.' })); pic.appendChild(chooser(p, 'Choose logo', '.xlsx,image/png,image/jpeg', takeLogo)); };
    async function takeLogo(f) {
      err.textContent = '';
      try {
        let b = f;
        if (/\.xlsx$/i.test(f.name)) { const z = await I.unzip(new Uint8Array(await f.arrayBuffer())), n = z.names.find(x => /^xl\/media\/.*\.(jpe?g|png)$/i.test(x)); if (!n) throw new Error('There is no picture in that spreadsheet.'); b = new Blob([await z.bytes(n)]); }
        logo = (await jpeg(b, 1400)).url; showLogo();
      } catch (e) { err.textContent = e.message || String(e); }
    }
    function grid(fields, rows) {
      const g = el('div', { cls: 'rsdgrid', style: '--n:' + fields.length }), all = [];
      const add = r => { const cells = fields.map(([k, ph]) => el('input', { value: (r && r[k]) || '', placeholder: ph, 'aria-label': ph })), one = { cells }, x = el('button', { cls: 'btn', type: 'button', text: 'Remove' }); x.addEventListener('click', () => { cells.concat(x).forEach(n => n.remove()); all.splice(all.indexOf(one), 1); }); cells.concat(x).forEach(n => g.appendChild(n)); all.push(one); };
      rows.forEach(add); if (!rows.length) add();
      return { g, add, read: () => all.map(o => Object.fromEntries(fields.map(([k], i) => [k, o.cells[i].value.trim()]))).filter(o => Object.values(o).some(Boolean)) };
    }
    const people = grid([['upn', 'name@qapm.com'], ['name', 'Name on the sheet'], ['payroll', 'Payroll no.'], ['task', 'Task no.'], ['email', 'Email, if different']], cfg.people);
    const approvers = grid([['upn', 'name@qapm.com'], ['name', 'Name on the sheet'], ['position', 'Position']], cfg.approvers);
    const go = el('button', { cls: 'btn primary', type: 'button', text: 'Save RSD setup' });
    go.addEventListener('click', async () => {
      err.textContent = ''; const list = people.read(), low = s => String(s || '').toLowerCase();
      const lost = list.find(x => !staff.some(s => s.upn === low(x.upn))); if (lost) { err.textContent = '"' + (lost.upn || lost.name) + '" is not under People yet. Add them there first.'; return; }
      go.disabled = true;
      try { await p.rsd.saveSettings({ client: client.value, logo, people: list, approvers: approvers.read() }); box.hidden = true; await saved(); } catch (e) { err.textContent = 'Could not save: ' + (e.message || e); }
      go.disabled = false;
    });
    const h = t => el('div', { style: 'font-weight:600', text: t });
    [el('h3', { style: 'font-size:15px', text: 'RSD setup' }), el('div', { cls: 'muted', text: 'Only managers can open this. People listed here fill in the RSD days with their timesheet. An approver signs with their own signature, and the signed sheet is emailed to the person: to their sign-in address, or to the other address if you give one.' }),
      h('People paid through RSD'), people.g, el('div', { cls: 'btns' }, [el('button', { cls: 'btn', type: 'button', text: 'Add a person', onclick: () => people.add() })]),
      h('Who can approve and sign'), approvers.g, el('div', { cls: 'btns' }, [el('button', { cls: 'btn', type: 'button', text: 'Add an approver', onclick: () => approvers.add() })]),
      h('Client name on the sheet'), client, h('Logo'), el('div', { cls: 'muted', text: 'Choose the RSD timesheet spreadsheet and the logo is taken from it, or choose a picture.' }), pic, err,
      el('div', { cls: 'btns' }, [go, el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: () => { box.hidden = true; } })])].forEach(n => box.appendChild(n));
    showLogo();
  }

  window.qprTimesheetParts = { sheetDrop, rsdDays, rsdApproval, rsdSetup };
})();
