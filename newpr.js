// The New PR page: start a fee proposal from an enquiry email, and turn a won proposal into a job.
// Data layer: newpr-api.js.
(async function () {
  'use strict';
  const auth = window.qprAuth, T = window.qprTimesheets, N = window.qprNewPr;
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
  const api = N.create({ graph, config: window.qprConfig, ts, now: () => new Date(), me });
  $('#app').hidden = false;
  $('#signout').addEventListener('click', () => auth.signOut());
  // Older desktop apps cannot show this page's links in the window.
  if (window.qpr && window.qpr.native && (window.qpr.apiVersion || 1) < 3) document.querySelectorAll('.navlinks a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });

  const day = iso => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
  const showErr = e => { $('#err').textContent = e ? (e.message || String(e)) : ''; };
  let S = null, sugs = [], picked = null, showAll = false, hidden = new Set(store.get('qpr-newpr-hidden') || []), doneBy = new Set(store.get('qpr-newpr-done') || []);

  // The page has two uses: the red "New PR" button on Fee proposals opens it as it is, and a PR's
  // "Client accepted: create job" button opens it as newpr.html#job=PR390-26.
  const jobOf = () => ((/#job=(PR\d{3,4}-\d\d)/i.exec(location.hash) || [])[1] || '').toUpperCase();
  function mode() {
    const num = jobOf();
    $('#tab-pr').hidden = !!num; $('#tab-job').hidden = !num;
    $('#pagetitle').textContent = num ? 'Create the job for ' + num : 'New PR';
    document.title = num ? 'Quorum · Create job ' + num : 'Quorum · New PR';
    return num;
  }

  // ----- loading -----
  async function start() {
    showErr(null);
    const num = mode();
    $('#sub').textContent = 'Reading the Master Job List and the PR folders…';
    try { S = await api.load(); }
    catch (e) {
      $('#sub').textContent = 'Signed in as ' + me.name; showErr(e); $('#sugs').textContent = '';
      // Not one of the people who may create PRs and jobs: nothing to fill in.
      if (e.code === 'no-access') { $('#tab-pr').hidden = true; $('#tab-job').hidden = true; try { localStorage.setItem('qpr-can-create', '0'); } catch (x) { /* storage blocked */ } }
      return;
    }
    try { localStorage.setItem('qpr-can-create', '1'); } catch (x) { /* storage blocked */ }
    $('#sub').textContent = 'Signed in as ' + me.name;
    $('#accessbtn').hidden = !S.manager;
    fillLists();
    updateName();
    stats();
    if (num) choosePr(num); else loadSuggestions();
  }
  function stats() {
    const s = $('#stats'); s.textContent = '';
    s.append(el('div', null, [el('b', { text: S.nextPr }), el('span', { text: ' next PR' })]), el('div', null, [el('b', { text: api.nextJob().code }), el('span', { text: ' next job' })]));
  }
  function fillLists() {
    const dl = $('#clientlist'); dl.textContent = '';
    S.clients.forEach(c => dl.appendChild(el('option', { value: c.name })));
    const opts = (sel, list, blank) => { const s = $(sel); s.textContent = ''; if (blank) s.appendChild(el('option', { value: '', text: blank })); list.forEach(x => s.appendChild(el('option', { value: x, text: x }))); };
    opts('#source', N.SOURCES, 'Choose…');
    opts('#source2', N.SOURCES, 'Not recorded');
    opts('#director', S.directors, 'Choose…');
    opts('#jdir', S.directors, 'Choose…');
    opts('#jtype', S.types, 'Choose…');
    const first = String(me.name || '').split(/\s+/)[0].toLowerCase();
    const mine = S.directors.find(d => d.toLowerCase() === first);
    if (mine) $('#director').value = mine;
  }

  // ----- suggestions -----
  async function loadSuggestions() {
    try { sugs = await api.suggestions(21); }
    catch (e) { $('#sugs').textContent = ''; $('#sugs').appendChild(el('div', { cls: 'err', text: 'Your Inbox could not be read: ' + (e.message || e) })); return; }
    renderSugs();
    readClients(sugs);
  }
  // Claude reads the whole emails for the jobs in them and who each is for (the function app, config
  // enquiryUrl); the cards fill in, and an email with several jobs becomes several, as the answers come. Each email is read once: the answers are kept in this browser.
  const READ = 'qpr-newpr-clients';
  async function readClients(list) {
    const say = $('#readsay');
    say.textContent = '';
    if (!window.qprConfig.enquiryUrl || !list.length) return;
    const known = store.get(READ) || {};
    say.textContent = 'Reading the emails to find each job and its client…';
    const failed = await api.readClients(list, known, async body => {
      const res = await fetch(window.qprConfig.enquiryUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await auth.token() }, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) throw new Error(out.error || 'error ' + res.status);
      return out;
    }, got => { Object.assign(known, got); store.set(READ, Object.fromEntries(Object.entries(known).slice(-300))); if (list === sugs) refreshClients(); }, id => hidden.has(id) || doneBy.has(id));
    if (list !== sugs) return; // refreshed meanwhile
    say.textContent = failed ? 'Some emails could not be read in full (' + (failed.message || failed) + '). For those, the client comes from the sender\'s address, and several jobs are only found in a list.' : '';
    refreshClients();
  }
  // The form too, when the chosen email's client has not been changed by hand.
  function refreshClients() {
    renderSugs();
    if (!picked) return;
    // The same suggestion, or the whole email when what looked like several jobs is one.
    const s = sugs.find(x => x.id === picked.id) || sugs.find(x => x.id === picked.emailId), parts = s ? [] : sugs.filter(x => x.emailId === (picked.emailId || picked.id));
    if (s) {
      picked = s;
      if ($('#client').value === filled && clientOf(s) !== filled) fillClient(s);
      if ($('#address').value === filledAt[0] && $('#postcode').value === filledAt[1] && (s.address || s.postcode)) { fillAddress(s); updateName(); }
    }
    $('#jobsnote').hidden = !parts.length;
    $('#jobsnote').textContent = parts.length ? 'This email asks about ' + parts.length + ' jobs. Choose one of them on the left, so each gets its own PR.' : '';
  }
  let filledAt = ['', ''];
  function fillAddress(s) {
    filledAt = [s.address || '', s.postcode || ''];
    $('#address').value = filledAt[0]; $('#postcode').value = filledAt[1];
  }
  const clientOf = s => s.client ? s.client.name : (s.clientName || s.jobClient || '');
  let filled = '';
  function fillClient(s) {
    filled = clientOf(s);
    $('#client').value = filled;
    $('#individual').checked = !!s.individual;
    clientChanged();
  }
  function renderSugs() {
    const box = $('#sugs'); box.textContent = '';
    const off = s => !!s.already || hidden.has(s.id) || doneBy.has(s.id);
    const fresh = sugs.filter(s => !off(s)), rest = sugs.filter(off);
    $('#sugcount').textContent = fresh.length + (fresh.length === 1 ? ' enquiry' : ' enquiries');
    const xs = showAll ? fresh.concat(rest) : fresh;
    if (!xs.length) box.appendChild(el('div', { cls: 'empty', text: 'No new enquiries found. Fill in the form by hand.' }));
    xs.forEach(s => box.appendChild(sugCard(s)));
    const b = $('#showall');
    b.hidden = !rest.length;
    b.textContent = showAll ? 'Hide those already done or hidden' : 'Show ' + rest.length + ' more (already done, or hidden)';
  }
  $('#showall').addEventListener('click', () => { showAll = !showAll; renderSugs(); });
  // Marks kept in this browser: "Not an enquiry" (hidden) and "Already done" (a PR was made for it
  // another way, such as typed straight into the Prospect register).
  function mark(set, key, id) {
    if (set.has(id)) set.delete(id); else { hidden.delete(id); doneBy.delete(id); set.add(id); }
    store.set('qpr-newpr-hidden', [...hidden].slice(-500)); store.set('qpr-newpr-done', [...doneBy].slice(-500)); renderSugs();
  }
  function sugCard(s) {
    const isDone = doneBy.has(s.id), isHidden = hidden.has(s.id);
    const done = !!s.already || isHidden || isDone;
    const who = clientOf(s);
    return el('div', { cls: 'sug' + (done ? ' done' : ''), 'aria-current': picked && picked.id === s.id ? 'true' : 'false' }, [
      // One email that lists several jobs gives one suggestion per job.
      s.parts ? el('div', { cls: 'part', text: 'Job ' + s.part + ' of ' + s.parts + ' in this email' + (s.jobClient ? ' · ' + s.jobClient : '') }) : null,
      el('h3', { text: s.subject || '(no subject)' }),
      el('div', { cls: 'meta' }, [el('span', { text: s.fromName || s.from }), el('span', { text: day(s.received) }), who ? el('span', { text: (s.clientSure === 'low' ? 'Client, perhaps: ' : 'Client: ') + who + (s.clientName ? ' (new)' : '') }) : null, s.hasAttachments ? el('span', { text: 'Attachments' }) : null]),
      s.address || s.postcode ? el('div', { cls: 'prev', text: [s.address, s.postcode].filter(Boolean).join(', ') }) : null,
      !s.postcode || s.parts ? el('div', { cls: 'prev', text: s.preview.slice(0, s.parts ? 220 : 160) + (s.preview.length > (s.parts ? 220 : 160) ? '…' : '') }) : null,
      !s.postcode && !s.already ? el('div', { cls: 'hint', text: 'No full address in the email: Use this looks one up.' }) : null,
      s.already ? el('div', { cls: 'hint', text: 'Already: ' + s.already }) : isDone ? el('div', { cls: 'hint', text: 'Marked already done' }) : isHidden ? el('div', { cls: 'hint', text: 'Marked not an enquiry' }) : null,
      el('div', { cls: 'btns' }, [
        el('button', { cls: 'btn' + (done ? '' : ' primary'), type: 'button', text: 'Use this', onclick: () => usePick(s) }),
        s.already || isDone ? null : el('button', { cls: 'linkbtn', type: 'button', text: isHidden ? 'Show again' : 'Not an enquiry', onclick: () => mark(hidden, 'hidden', s.id) }),
        s.already || isHidden ? null : el('button', { cls: 'btn', type: 'button', style: 'margin-left:auto', text: isDone ? 'Not done yet' : 'Already done',
          title: isDone ? 'Put it back with the new enquiries' : 'A PR was made for this another way, such as straight in the Prospect register', onclick: () => mark(doneBy, 'done', s.id) })
      ])
    ]);
  }
  async function usePick(s) {
    picked = s;
    $('#prdone').textContent = '';
    fillAddress(s);
    $('#jobsnote').hidden = true;
    $('#emailbox').hidden = false;
    $('#emailtext').textContent = 'Email: ' + (s.subject || '(no subject)') + ' · ' + (s.fromName || s.from) + ' · ' + day(s.received) + (s.parts ? ' · job ' + s.part + ' of ' + s.parts : '');
    $('#addrs').textContent = ''; $('#addrsay').textContent = '';
    renderSugs(); updateName(); fillClient(s);
    $('#address').focus();
    // No postcode: look the exact address up.
    if (!s.postcode) lookUp(N.addressTries(s));
  }
  $('#noemail').addEventListener('click', () => { picked = null; $('#emailbox').hidden = true; $('#jobsnote').hidden = true; renderSugs(); });

  // ----- finding an exact address -----
  // OpenStreetMap's address search for what the email says (the address, else who it is for); the
  // addresses found are offered to click. "Search Google" opens the same search in Google.
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let lookFor = 0;
  async function lookUp(tries) {
    const n = ++lookFor, say = $('#addrsay'), box = $('#addrs');
    box.textContent = '';
    tries = (tries || []).filter(Boolean);
    $('#googleaddr').href = 'https://www.google.com/search?q=' + encodeURIComponent((tries[0] || $('#address').value || '') + ' address');
    if (!tries.length) { say.textContent = 'Type part of the address or a business name first.'; return; }
    say.textContent = 'Looking up the address…';
    const found = await N.findAddress(tries, async url => { const r = await fetch(url, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(r.status); return r.json(); }, wait);
    if (n !== lookFor) return; // another search started meanwhile
    if (!found.length) return webSearch(n, tries);
    say.textContent = found.length === 1 ? 'Found one address. Check it, then click it:' : 'Found ' + found.length + ' addresses. Click the right one:';
    found.forEach(f => {
      const there = api.alreadyFor(f.address, f.postcode);
      box.appendChild(el('button', { type: 'button', text: f.label + (there ? '  (already: ' + there + ')' : ''), title: 'Found by searching "' + f.from + '"',
        onclick: () => {
          $('#address').value = f.address; if (f.postcode) $('#postcode').value = f.postcode;
          box.textContent = ''; say.textContent = there ? 'Careful: ' + there + ' is at this address already.' : 'Address filled in from the search. Check the house number.';
          updateName();
        } }));
    });
  }
  // Nothing on the map (a business known only by name, like "Example Plastics Ltd"): Claude searches
  // the web (the function app, config addressUrl). What it finds is filled in when the address is
  // still empty, marked as suggested from a web search, with its source. Search Google stays for more.
  async function webSearch(n, tries) {
    const say = $('#addrsay'), box = $('#addrs');
    if (!window.qprConfig.addressUrl) { say.textContent = 'No address found for "' + tries.join('", "') + '". Try Search Google.'; return; }
    say.textContent = 'Not on the map. Searching the web for the address (this can take up to a minute)…';
    const p = picked || {};
    let out = {};
    try {
      const res = await fetch(window.qprConfig.addressUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await auth.token() },
        body: JSON.stringify({ client: p.jobClient || $('#client').value, alias: p.alias || '', place: p.place || '', address: $('#address').value, postcode: $('#postcode').value, text: p.job || p.preview || p.subject || tries.join(', ') })
      });
      out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) out = { error: out.error || 'error ' + res.status };
    } catch (e) { out = { error: 'the search could not be reached' }; }
    if (n !== lookFor) return;
    if (out.error) { say.textContent = 'The web search did not work (' + out.error + '). Try Search Google.'; return; }
    if (!out.found) { say.textContent = 'No address found on the web' + (out.note ? ': ' + out.note : '.') + ' Try Search Google.'; return; }
    const there = api.alreadyFor(out.address, out.postcode);
    const fill = () => { $('#address').value = out.address; if (out.postcode) $('#postcode').value = out.postcode; updateName(); };
    if (!$('#address').value.trim() && !$('#postcode').value.trim()) fill();
    say.textContent = '';
    box.textContent = '';
    box.appendChild(el('div', { cls: 'note' }, [
      el('b', { text: 'Suggested from a web search' }), ' (' + out.confidence + ' confidence): ' + [out.address, out.postcode].filter(Boolean).join(', ') + '. ',
      out.note ? out.note + ' ' : '',
      out.source ? el('a', { href: out.source, target: '_blank', rel: 'noopener', text: 'Source' }) : null,
      there ? el('div', { text: 'Careful: ' + there + ' is at this address already.' }) : null,
      $('#address').value === out.address ? null : el('button', { type: 'button', cls: 'linkbtn', text: 'Use this address', onclick: fill })
    ]));
  }
  $('#findaddr').addEventListener('click', () => {
    const typed = [$('#address').value, $('#postcode').value].map(x => x.trim()).filter(Boolean).join(', ');
    const fromPick = picked ? N.addressTries(picked) : [];
    lookUp([...new Set([typed].concat(fromPick).filter(Boolean))]);
  });

  // ----- the new PR form -----
  function updateName() {
    if (!S) return;
    $('#nextnum').textContent = S.nextPr;
    $('#foldername').textContent = N.prFolderName(S.nextPr, $('#address').value || '…', $('#postcode').value);
    $('#pcwarn').hidden = !$('#address').value || !!$('#postcode').value.trim();
  }
  $('#address').addEventListener('input', () => {
    // A postcode typed or pasted into the address goes to its own box.
    const a = $('#address').value, pc = N.postcodeOf(a);
    if (pc && !$('#postcode').value && /\d[A-Z]{2}\s*$/i.test(a)) { $('#postcode').value = pc; $('#address').value = a.slice(0, a.toUpperCase().lastIndexOf(pc.split(' ')[0])).replace(/[\s,]+$/, ''); }
    updateName();
  });
  $('#postcode').addEventListener('input', updateName);
  $('#postcode').addEventListener('blur', () => { const pc = N.postcodeOf($('#postcode').value); if (pc) { $('#postcode').value = pc; updateName(); } });

  const findClient = name => S && S.clients.find(c => c.name.toLowerCase() === String(name || '').trim().toLowerCase());
  function clientChanged() {
    const v = $('#client').value.trim(), c = findClient(v);
    $('#newclient').hidden = !v || !!c;
    $('#sourcebox').hidden = !c || !!c.source;
    const h = $('#clienthint');
    const why = picked && picked.clientWhy && v === clientOf(picked) ? (picked.clientSure === 'low' ? 'A guess, please check: ' : 'From the email: ') + picked.clientWhy.replace(/\.?$/, '. ') : '';
    if (!v) h.textContent = '';
    else if (c) h.textContent = (why ? why : picked && picked.client && picked.client.name === c.name ? (picked.parts ? 'Matched from the job in the email. ' : 'Matched from the sender\'s email. ') : '') + (c.source ? 'Found us through: ' + c.source + '.' : '');
    else h.textContent = why + 'Not on the client list yet: it will be added.';
    newName();
  }
  function newName() {
    const v = $('#client').value.trim(), src = $('#source').value, ind = $('#individual').checked;
    $('#newname').textContent = !v && !ind ? '' : 'On the client list as: ' + (ind ? N.individualName(src) : N.clientName(v, src));
  }
  $('#client').addEventListener('input', clientChanged);
  $('#source').addEventListener('change', newName);
  $('#individual').addEventListener('change', newName);

  $('#prform').addEventListener('submit', async ev => {
    ev.preventDefault();
    showErr(null);
    const v = $('#client').value.trim(), c = findClient(v);
    const isNew = !c, individual = isNew && $('#individual').checked;
    if (isNew && !$('#source').value) { showErr('Say how the new client found us.'); $('#source').focus(); return; }
    const client = c ? { name: c.name, isNew: false, source: $('#source2').value || '' } : { name: v || $('#source').value, isNew: true, individual, source: $('#source').value };
    // A private person is listed as "Individual Client- Google" (as the sheet does): their own name goes in the notes.
    const listed = isNew ? (individual ? N.individualName(client.source) : N.clientName(client.name, client.source)) : c.name;
    const notes = individual && v ? v + ($('#notes').value.trim() ? '; ' + $('#notes').value.trim() : '') : $('#notes').value;
    const name = N.prFolderName(S.nextPr, $('#address').value, $('#postcode').value);
    const lines = ['Create ' + name + '?', '', '• Copies the blank PR folder into Prospects',
      picked ? '• Saves the email' + (picked.hasAttachments ? ' and its attachments' : '') + ' in the folder' : '',
      '• Adds the PR to the Prospect register, client: ' + listed,
      isNew && !findClient(listed) ? '• Adds ' + listed + ' to the client list' : ''].filter(Boolean);
    if (!window.confirm(lines.join('\n'))) return;
    const btn = $('#create'); btn.disabled = true;
    try {
      const res = await api.createPr({ address: $('#address').value, postcode: $('#postcode').value, client, director: $('#director').value, due: $('#due').value, notes,
        // A job split from an email that lists several: the email itself (saved in each job's PR folder).
        email: picked ? { id: picked.emailId || picked.id, from: picked.from, subject: picked.subject, received: picked.received,
          // The client's own address, to know them by next time, when the client is the one read from the email.
          contact: picked.contact !== undefined && (v === clientOf(picked)) ? picked.contact : undefined } : null }, t => { $('#prsay').textContent = t; });
      $('#prsay').textContent = '';
      $('#prdone').textContent = '';
      $('#prdone').appendChild(el('div', { cls: 'ok' }, [
        el('b', { text: res.num + ' created' }),
        el('div', { text: res.name + ' · Prospect register row ' + res.row + (res.saved.length ? ' · ' + res.saved.length + (res.saved.length === 1 ? ' file saved' : ' files saved') : '') }),
        el('div', { cls: 'btns' }, [el('a', { cls: 'btn', href: res.webUrl, target: '_blank', rel: 'noopener', text: 'Open in OneDrive' })])
      ]));
      // Marked in this browser too: the email's other jobs stay on the list, this one does not come back.
      if (picked) { picked.already = res.name; doneBy.add(picked.id); store.set('qpr-newpr-done', [...doneBy].slice(-500)); picked = null; $('#emailbox').hidden = true; $('#jobsnote').hidden = true; }
      ['#address', '#postcode', '#client', '#due', '#notes'].forEach(s => { $(s).value = ''; });
      $('#source').value = ''; $('#source2').value = ''; $('#individual').checked = false;
      fillLists(); clientChanged(); updateName(); stats(); renderSugs();
    } catch (e) { $('#prsay').textContent = ''; showErr(e); }
    finally { btn.disabled = false; }
  });

  // ----- won -> job -----
  let chosen = null;
  function choosePr(num) {
    const p = api.openPrs().find(x => x.num === num);
    if (!p) {
      const r = S.register.find(x => x.num === num);
      showErr(r && r.job ? num + ' is already job ' + r.job + '.' : num + ' already has a job, or its folder is not in this year\'s Prospects.');
      $('#jobform').hidden = true;
      return;
    }
    chosen = p;
    $('#pagetitle').textContent = 'Create the job for ' + p.num + ' · ' + p.rest;
    const job = api.nextJob(), parts = N.jobNameParts(p.rest);
    $('#jobnum').textContent = job.code;
    $('#jobfolder').textContent = job.code + '-' + String(new Date().getFullYear()).slice(2) + '_' + N.folderSafe(p.rest);
    $('#jname').value = parts.name; $('#jpc').value = parts.postcode;
    $('#jclient').value = p.client; $('#jdir').value = S.directors.includes(p.director) ? p.director : '';
    $('#jfee').value = p.quote || ''; $('#jtype').value = ''; $('#jstatus').value = 'Not Started';
    $('#jobform').hidden = false; $('#jobfields').hidden = false; $('#jobdone').textContent = ''; $('#mkjob').disabled = false;
  }
  $('#jobform').addEventListener('submit', async ev => {
    ev.preventDefault();
    showErr(null);
    if (!chosen) return;
    if (!$('#jdir').value) { showErr('Choose the project director.'); $('#jdir').focus(); return; }
    if (!$('#jtype').value) { showErr('Choose the project type.'); $('#jtype').focus(); return; }
    const job = api.nextJob();
    if (!window.confirm('Create ' + job.code + ' from ' + chosen.num + '?\n\n• Copies ' + chosen.folder + ' to ' + $('#jobfolder').textContent + '\n• Fills in ' + job.code + ' on the Project List\n• Marks ' + chosen.num + ' as converted on the Prospect register\n\nThe PR folder stays where it is.')) return;
    const btn = $('#mkjob'); btn.disabled = true;
    try {
      const res = await api.createJob({ num: chosen.num, name: $('#jname').value, postcode: $('#jpc').value, client: $('#jclient').value, director: $('#jdir').value, type: $('#jtype').value, fee: $('#jfee').value, status: $('#jstatus').value }, t => { $('#jobsay').textContent = t; });
      $('#jobsay').textContent = '';
      $('#jobdone').appendChild(el('div', { cls: 'ok' }, [
        el('b', { text: res.code + ' created from ' + chosen.num }),
        el('div', { text: res.name + ' · Project List row ' + res.row }),
        el('div', { cls: 'btns' }, [el('a', { cls: 'btn', href: res.webUrl, target: '_blank', rel: 'noopener', text: 'Open in OneDrive' })])
      ]));
      chosen = null; stats();
    } catch (e) { $('#jobsay').textContent = ''; showErr(e); }
    finally { btn.disabled = !chosen; }
  });

  // ----- who can create PRs and jobs (masters) -----
  async function accessPanel() {
    const box = $('#access');
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false; box.textContent = 'Reading the People list…';
    let people;
    try { people = await api.team(); } catch (e) { box.textContent = 'Could not read the People list: ' + (e.message || e); return; }
    const have = new Set(S.access || []);
    const boxes = people.filter(p => p.upn).sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => {
      const id = 'acc-' + p.upn.replace(/[^a-z0-9]/gi, '-');
      return { p, input: el('input', { type: 'checkbox', id, checked: have.has(p.upn.toLowerCase()) || undefined }), id };
    });
    const say = el('span', { cls: 'muted', role: 'status' });
    box.textContent = '';
    box.append(
      el('h2', { id: 'accessh', text: 'Who can create PRs and jobs' }),
      el('p', { cls: 'hint', text: 'Dmitry, Joel and Katie (the people who can open Timesheets/Admin) always can, and only they can change this list. Everyone ticked here also sees the red New PR button and the Client accepted button.' }),
      el('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px' }, boxes.map(b => el('div', { cls: 'check' }, [b.input, el('label', { for: b.id, text: (b.p.name || b.p.upn) })]))),
      el('div', { cls: 'btns' }, [
        el('button', { cls: 'btn primary', type: 'button', text: 'Save', onclick: async ev => {
          ev.target.disabled = true; say.textContent = 'Saving…';
          try { const list = await api.saveAccess(boxes.filter(b => b.input.checked).map(b => b.p.upn)); say.textContent = 'Saved: ' + (list.length ? list.length + (list.length === 1 ? ' person' : ' people') + ' besides the masters.' : 'only the masters.'); }
          catch (e) { say.textContent = ''; showErr(e); }
          finally { ev.target.disabled = false; }
        } }),
        el('button', { cls: 'btn', type: 'button', text: 'Close', onclick: () => { box.hidden = true; } }),
        say
      ])
    );
  }
  $('#accessbtn').addEventListener('click', accessPanel);

  $('#refresh').addEventListener('click', start);
  window.addEventListener('hashchange', () => { showErr(null); const num = mode(); if (!S) return; if (num) choosePr(num); else if (!sugs.length) loadSuggestions(); });
  start();
})();
