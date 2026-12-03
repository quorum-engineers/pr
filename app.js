'use strict';
const $ = s => document.querySelector(s);
const api = window.qpr;
let PRS = [], info = {}, current = null, tab = 'todo', loading = false;
const replyState = {}; // per PR: {busy, msg, err}
const emailEdits = {}; // per PR: edited email text

function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v === undefined || v === null) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'cls') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  (kids || []).forEach(c => c && e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
  return e;
}
function today() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function dueInfo(p) {
  if (!p.due) return null;
  const d = Math.round((new Date(p.due + 'T00:00:00') - today()) / 864e5);
  if (d < 0) return { txt: 'Overdue ' + (-d) + (d === -1 ? ' day' : ' days'), cls: 'p-late' };
  if (d === 0) return { txt: 'Due today', cls: 'p-chg' };
  return { txt: 'Due in ' + d + (d === 1 ? ' day' : ' days'), cls: 'p-chg' };
}
// Quoted = a figure in the Quote column of the Prospect register (Master Job List): the proposal
// went out, so the PR leaves To do. £1 is how the register records "declined to quote".
// The last list read is kept so it shows at once.
let QUOTES = {};
try { QUOTES = JSON.parse(localStorage.getItem('qpr-quotes') || '{}') || {}; } catch (e) { /* no storage */ }
function quoteOf(p) { return Number(QUOTES[String(p.num || '').toUpperCase()]) || Number((regOf(p) || {}).quote) || 0; }
const DECLINED_QUOTE = 1;
const quoteDeclined = p => quoteOf(p) === DECLINED_QUOTE;
const quoted = p => quoteOf(p) > 0 && !quoteDeclined(p);
const gbp = n => '£' + Number(n).toLocaleString('en-GB', { maximumFractionDigits: 0 });
// The brief's "Quote in Master Job List" was written when the brief was made; once the register
// has a figure, that figure is shown instead.
function liveFact(p, f) {
  if (!/quote/i.test(String(f[0])) || !quoteOf(p)) return f[1];
  return quoteDeclined(p) ? 'Declined to quote (£1 in the Prospect register)' : gbp(quoteOf(p)) + ' in the Prospect register';
}
// Every PR on the register of this year and last (registerRead's rows): lead, quote and job for PRs
// with no brief, and the job number of a won PR.
let REGROWS = [], regBy = new Map();
function setRegRows(rows) { REGROWS = rows || []; regBy = new Map(REGROWS.map(r => [r.num, r])); }
try { setRegRows(JSON.parse(localStorage.getItem('qpr-register-rows') || '[]')); } catch (e) { /* no storage */ }
const regOf = p => regBy.get(String(p.num || '').toUpperCase()) || null;
const jobOf = p => { const r = regOf(p); return r ? r.job : ''; };
function decided(p) { const s = p.decision && p.decision.status; return s === 'approved' || s === 'declined' || quoteOf(p) > 0 || !!jobOf(p); }
function statusOf(p) {
  const s = p.decision && p.decision.status;
  if (quoteDeclined(p)) return { txt: 'Declined to quote', cls: 'p-grey' };
  if (jobOf(p)) return { txt: 'Won' + (/^PM/i.test(jobOf(p)) ? ' · ' + jobOf(p) : ''), cls: 'p-ok' };
  if (p.reg) return { txt: 'Awaiting Claude', cls: 'p-grey' };
  if (quoted(p)) return { txt: 'Quoted ' + gbp(quoteOf(p)) + (p.rec ? '' : ' · sent'), cls: 'p-ok' };
  if (p.rec) return { txt: 'Not quoted', cls: 'p-grey' };
  if (s === 'approved') return { txt: 'Approved', cls: 'p-ok' };
  if (s === 'changes') return { txt: 'Changes requested', cls: 'p-chg' };
  if (s === 'declined') return { txt: 'Declined to quote', cls: 'p-grey' };
  return p.draft ? { txt: 'Draft ready', cls: 'p-draft' } : { txt: 'No draft yet', cls: 'p-grey' };
}
// Desk study (2. Incoming\Brief\desk_study.json): the overall site risk as a coloured tag.
const RISK = { red: 'Red', amber: 'Amber', green: 'Green' };
function riskPill(p) {
  const d = p.desk;
  if (!d || !d.risk) return null;
  return el('span', { cls: 'pill risk r-' + d.risk, text: 'Site risk · ' + RISK[d.risk], title: d.flags.length ? 'Desk study flags: ' + d.flags.join(', ') : 'Desk study: overall site risk' });
}
function deskSection(p) {
  const d = p.desk;
  if (!d) return null;
  const err = el('div', { cls: 'err', role: 'alert' });
  const sec = el('section', null, [el('h2', { cls: 'label', text: 'Desk study' })]);
  if (d.status === 'needs_address') sec.appendChild(el('div', { cls: 'note', text: 'The desk study did not run: no site postcode was found for this PR.' }));
  else {
    const day = d.runDate ? new Date(d.runDate + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    sec.appendChild(el('div', { cls: 'btns', style: 'gap:10px' }, [
      riskPill(p) || el('span', { cls: 'pill p-grey', text: 'No overall rating' }),
      el('span', { cls: 'muted', text: ['Overall rating = the worst topic', day ? 'run ' + day : ''].filter(Boolean).join(' · ') })]));
    if (d.flags.length) sec.appendChild(el('ul', { cls: 'flags', 'aria-label': 'Flags' }, d.flags.map(f => el('li', { text: f }))));
    else sec.appendChild(el('div', { cls: 'muted', text: 'No flags.' }));
    if (d.status === 'partial' || d.failed) sec.appendChild(el('div', { cls: 'note', text: 'Partial desk study' + (d.failed ? ': ' + d.failed + (d.failed === 1 ? ' source' : ' sources') + ' could not be read' : '') + '. The report lists what is missing.' }));
  }
  sec.appendChild(el('div', { cls: 'btns' }, [
    d.report ? openBtn('Open desk study report', d.report.path, true, err) : null,
    openBtn('Open desk study folder', d.dir, false, err)]));
  if (!d.report && d.status !== 'needs_address') sec.appendChild(el('div', { cls: 'muted', text: 'The report file is not in 2. Incoming\\Brief yet.' }));
  sec.appendChild(err);
  sec.appendChild(el('div', { cls: 'muted', text: 'Desk study only, for internal use: it does not replace a site investigation.' }));
  return sec;
}
function fmtWhen(iso) { try { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
// Lead filter: none ticked means all leads.
let leadSel = new Set();
try { leadSel = new Set(JSON.parse(localStorage.getItem('qpr-leads') || '[]')); } catch (e) { /* no storage */ }
// The lead: from the brief, else the register's Project director.
const leadTxt = p => (leadOf(p) === 'No lead' ? '' : 'Lead ' + leadOf(p));
function leadOf(p) { const r = p.lead ? null : regOf(p); return p.lead || (r && r.director) || 'No lead'; }
// PRs on the Prospect register in the last 30 days whose folder has no brief yet (Claude's scheduled
// run writes it). They show at once, as cards awaiting that run. REG comes with the register quotes.
let REG = [];
try { REG = JSON.parse(localStorage.getItem('qpr-register-recent') || '[]') || []; } catch (e) { /* no storage */ }
const waiting = new Map(); // num -> card, kept so a selected card stays selected
function awaiting() {
  const have = new Set(PRS.map(p => String(p.num).toUpperCase()));
  return REG.filter(r => !have.has(r.num)).map(r => {
    let p = waiting.get(r.num);
    if (!p) { p = { id: 'reg:' + r.num.toLowerCase(), num: r.num, reg: true }; waiting.set(r.num, p); }
    return Object.assign(p, { title: r.title || r.num, client: r.client, lead: r.director, due: r.due, dueText: r.due ? fmtDay(Date.parse(r.due + 'T00:00:00')) : '', created: r.created });
  }).filter(p => !decided(p) && !issuedFor(p));
}
// The PRs with a brief and those awaiting one.
function allPrs() { return PRS.concat(awaiting()); }
function byLead(list) { list = list || allPrs(); return leadSel.size ? list.filter(p => leadSel.has(leadOf(p))) : list; }

// ----- Issued proposals: every PR folder with an issued fee proposal PDF -----
// ISS[year] is the list read for that year. The web version reads one year at a time
// (info.caps.years lists them, this year first); the desktop app reads them all at once, under 'all'.
let ISS = {}, issuedErr = '', issuedYear = null;
function issuedYears() { return (info.caps && info.caps.years) || null; }
const yearKey = y => String(y || 'all');
const yearOfNum = num => { const m = /^PR\d+-(\d{2})/i.exec(num || ''); return m ? m[1] : ''; };
// The years All proposals can show, newest first: the web version's list, else (the desktop app,
// which reads every year at once) the years of the PRs it knows.
function listYears() {
  const ys = issuedYears();
  if (ys) return ys;
  const set = new Set();
  PRS.concat(REGROWS, ISS.all || []).forEach(p => { const yy = yearOfNum(p.num); if (yy) set.add(2000 + Number(yy)); });
  return set.size ? [...set].sort((a, b) => b - a) : null;
}
const chosenYear = () => { const ys = listYears(); return ys ? (ys.includes(issuedYear) ? issuedYear : ys[0]) : null; };
// The issued proposals of a year: read for that year (web), or picked from all of them (desktop).
const issuedOfYear = y => (issuedYears() || !y ? ISS[yearKey(y)] : ISS.all && ISS.all.filter(x => yearOfNum(x.num) === String(y).slice(2)));
function fmtDay(ms) { try { return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } }
// The issued proposal of a PR, if its folder has one.
function issuedFor(p) {
  if (p.iss) return p.iss;
  const n = String(p.num || '').toUpperCase();
  for (const k in ISS) { const x = ISS[k].find(i => String(i.num).toUpperCase() === n); if (x) return x; }
  return null;
}
// To do: not quoted, approved or declined, and no issued fee proposal in the folder.
function isTodo(p) { return !decided(p) && !issuedFor(p); }
// All proposals of the chosen year: the PRs with a brief, every other PR folder with an issued
// proposal, and every other PR on the Prospect register (the one place every PR is).
const recCards = new Map(); // num -> card, kept so a selected card stays selected
function allItems() {
  const y = chosenYear();
  const yy = y ? String(y).slice(2) : '';
  const inYear = num => !yy || !yearOfNum(num) || yearOfNum(num) === yy;
  const prs = allPrs().filter(p => inYear(p.num));
  const have = new Set(prs.map(p => String(p.num).toUpperCase()));
  const iss = (issuedOfYear(y) || []).filter(x => !have.has(String(x.num).toUpperCase()))
    .map(x => { have.add(String(x.num).toUpperCase()); return { id: x.id, num: x.num, title: x.title, client: x.client || (regOf(x) || {}).client || '', lead: x.lead, iss: x }; });
  const rec = REGROWS.filter(r => inYear(r.num) && !have.has(r.num)).map(r => {
    let p = recCards.get(r.num);
    if (!p) { p = { id: 'rec:' + r.num.toLowerCase(), num: r.num, rec: true }; recCards.set(r.num, p); }
    return Object.assign(p, { title: r.title || r.num, client: r.client, lead: r.director, due: r.due, dueText: r.due ? fmtDay(Date.parse(r.due + 'T00:00:00')) : '', created: r.created });
  });
  return prs.concat(iss, rec);
}
const onlyIssued = p => !!p.iss && !PRS.includes(p);
function tabItems() { return tab === 'all' ? allItems() : allPrs().filter(isTodo); }
let searchQ = '';
function matches(p) { const q = searchQ.trim().toLowerCase(); return !q || [p.num, p.title, p.client, leadOf(p)].join(' ').toLowerCase().includes(q); }
// List order: by due date (soonest first, no date last) or by PR number (highest first). Clicking the chosen one reverses it.
let prOrder = 'due', prRev = false;
try { prOrder = localStorage.getItem('qpr-order') === 'num' ? 'num' : 'due'; prRev = localStorage.getItem('qpr-order-rev') === '1'; } catch (e) { /* no storage */ }
// "PR369-26" -> 26 * 100000 + 369, so numbers sort within their year.
function prKey(p) { const m = /^PR(\d+)-(\d{2})/i.exec(p.num || ''); return m ? Number(m[2]) * 100000 + Number(m[1]) : -1; }
// Once a proposal is issued, quoted, approved or declined its due date no longer counts: it goes with the undated ones.
const dueOf = p => (!onlyIssued(p) && !p.rec && isTodo(p) && p.due) || '';
function compareShown(a, b) {
  if (prOrder === 'num') return (prRev ? prKey(a) - prKey(b) : prKey(b) - prKey(a)) || String(a.num).localeCompare(String(b.num));
  const da = dueOf(a), db = dueOf(b);
  if (!da || !db) return ((da ? 0 : 1) - (db ? 0 : 1)) || prKey(b) - prKey(a);
  return (prRev ? db.localeCompare(da) : da.localeCompare(db)) || prKey(b) - prKey(a);
}
function setOrder(o, rev) {
  prOrder = o; prRev = !!rev;
  try { localStorage.setItem('qpr-order', prOrder); localStorage.setItem('qpr-order-rev', prRev ? '1' : '0'); } catch (e) { /* ignore */ }
  $('#list').scrollTop = 0; renderList();
}
function shown() { return byLead(tabItems()).filter(matches).sort(compareShown); }
function setLeads() { try { localStorage.setItem('qpr-leads', JSON.stringify([...leadSel])); } catch (e) { /* ignore */ } renderAll(); }
function renderLeads() {
  const box = $('#leads'); box.textContent = '';
  const inThisTab = tabItems();
  const names = [...new Set(allPrs().concat(inThisTab).map(leadOf))].sort();
  [...leadSel].forEach(n => { if (!names.includes(n)) leadSel.delete(n); });
  // Leads as initials with, in brackets, how many fee proposals each has outstanding (To do),
  // whichever tab is open. The full name shows on hover. None ticked means all.
  const ab = abbrevs(names);
  const todo = allPrs().filter(isTodo);
  const outstanding = n => todo.filter(p => leadOf(p) === n).length;
  const leads = el('div', { cls: 'leadrow' }, [el('span', { cls: 'label', text: 'Lead' }),
    el('button', { cls: 'chip', type: 'button', 'aria-pressed': String(!leadSel.size), text: 'All (' + todo.length + ')', title: 'All leads · ' + todo.length + ' outstanding', 'aria-label': 'All leads, ' + todo.length + ' outstanding', onclick: () => { leadSel.clear(); setLeads(); } })]);
  names.forEach(n => { const k = outstanding(n);
    if (n === 'No lead' && !k && !leadSel.has(n)) return; // only worth a button when something is waiting
    leads.appendChild(el('button', { cls: 'chip av', type: 'button', 'aria-pressed': String(leadSel.has(n)), text: ab[n] + ' (' + k + ')', title: n + ' · ' + k + ' outstanding', 'aria-label': n + ', ' + k + ' outstanding',
      onclick: () => { if (leadSel.has(n)) leadSel.delete(n); else leadSel.add(n); setLeads(); } })); });
  box.appendChild(leads);
  // Order, and on All proposals the year, as dropdowns on one line.
  const ORDERS = [['due', false, 'Due date, soonest first'], ['due', true, 'Due date, latest first'], ['num', false, 'PR number, highest first'], ['num', true, 'PR number, lowest first']];
  const ord = el('select', { cls: 'sel', 'aria-label': 'Order', onchange: e => { const o = ORDERS[Number(e.target.value)]; setOrder(o[0], o[1]); } },
    ORDERS.map((o, i) => el('option', { value: String(i), text: o[2] })));
  ord.value = String(ORDERS.findIndex(o => o[0] === prOrder && o[1] === prRev));
  const row = el('div', { cls: 'selrow' }, [ord]);
  const ys = listYears();
  if (tab === 'all' && ys) {
    const cur = chosenYear();
    // The web version reads a year's issued proposals when it is chosen; the desktop app has them all.
    const yr = el('select', { cls: 'sel', 'aria-label': 'Year', onchange: e => { const y = Number(e.target.value); issuedYear = y; current = null; $('#list').scrollTop = 0; renderList(); renderCard(); if (issuedYears() && !ISS[yearKey(y)]) loadIssued(false, y); } },
      ys.map(y => el('option', { value: String(y), text: String(y) })));
    yr.value = String(cur);
    row.appendChild(yr);
  }
  box.appendChild(row);
}
// The leads' initials, from their full names. Anyone else: two letters from the name ("Sam" -> "SA";
// where two would clash, first and last letter). "No lead" -> "–".
const LEAD_INITIALS = { alan: 'AF', dmitry: 'DS', ifan: 'IH', joel: 'JS', peter: 'PH' };
function abbrevs(names) {
  const out = {}, used = new Set(Object.values(LEAD_INITIALS));
  names.forEach(n => {
    if (n === 'No lead') { out[n] = '–'; return; }
    const known = LEAD_INITIALS[n.trim().split(/\s+/)[0].toLowerCase()];
    if (known) { out[n] = known; return; }
    const w = n.replace(/[^A-Za-z ]/g, '').trim().split(/\s+/);
    const tries = [w.length > 1 ? w[0][0] + w[w.length - 1][0] : w[0].slice(0, 2), w[0][0] + w[0].slice(-1), w[0].slice(0, 3)].map(s => s.toUpperCase());
    out[n] = tries.find(t => t && !used.has(t)) || n.slice(0, 3).toUpperCase();
    used.add(out[n]);
  });
  return out;
}
// One pill for where a proposal stands. Once a fee proposal PDF is in the folder it is "Issued".
function statusPill(p) {
  const x = issuedFor(p);
  if (x && !quoteDeclined(p) && !jobOf(p)) return el('span', { cls: 'pill p-ok', text: 'Issued' + (x.rev ? ' · Rev ' + x.rev : '') + (quoted(p) ? ' · ' + gbp(quoteOf(p)) : '') });
  const st = statusOf(p);
  return el('span', { cls: 'pill ' + st.cls, text: st.txt });
}

// The draft's file name. The web version gives it as draft.name, because there draft.path is a web address.
function draftName(p) { return p.draft.name || p.draft.path.split(/[\\/]/).pop(); }
function flash(btn, txt, ms) { const o = btn.textContent; btn.textContent = txt; setTimeout(() => { btn.textContent = o; }, ms || 1800); }
function copyBtn(label, text) { const b = el('button', { cls: 'btn', type: 'button', text: label }); b.addEventListener('click', async () => { await api.copy(text); flash(b, 'Copied'); }); return b; }
function openBtn(label, p, primary, errEl) {
  const b = el('button', { cls: 'btn' + (primary ? ' primary' : ''), type: 'button', text: label });
  b.addEventListener('click', async () => { const r = await api.openPath(p); if (!r.ok && errEl) errEl.textContent = r.error; });
  return b;
}

function renderStats() {
  const s = $('#stats'); s.textContent = '';
  const mine = byLead();
  const open = mine.filter(isTodo);
  const od = open.filter(p => p.due && new Date(p.due + 'T00:00:00') < today()).length;
  const ap = mine.filter(p => p.decision && p.decision.status === 'approved' && !quoteOf(p)).length;
  const qu = mine.filter(p => quoted(p)).length;
  [[open.length, 'to do'], [od, 'overdue'], [ap, 'approved'], [qu, 'quoted']].forEach(x => s.appendChild(el('div', null, [el('b', { text: String(x[0]) }), ' ', el('span', { text: x[1] })])));
  const aw = awaiting().length;
  $('#sub').textContent = PRS.length + ' PRs with a brief' + (aw ? ' · ' + aw + ' awaiting Claude' : '') + ' · read ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + (quoteNote ? ' · ' + quoteNote : '');
}

// The list uses the full height of the window and scrolls inside it when there are more PRs
// than fit. If the window is too narrow for two columns, it shows about four and scrolls.
function sizeList(keepTop) {
  const l = $('#list'), nav = l.parentElement, main = $('#card');
  const it = l.querySelectorAll('.item'); const n = it.length;
  const stacked = main.offsetTop > nav.offsetTop + 10;
  nav.classList.toggle('side', !stacked);
  if (stacked) {
    if (n > 4) { const r0 = it[0].getBoundingClientRect(), r3 = it[3].getBoundingClientRect(); l.style.maxHeight = Math.round(r3.top - r0.top + r3.height * 0.55) + 'px'; }
    else l.style.maxHeight = '';
  } else {
    const inNav = l.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    const top = Math.max(l.getBoundingClientRect().top, 16 + inNav);
    l.style.maxHeight = Math.max(160, Math.floor(window.innerHeight - top - 16)) + 'px';
  }
  if (keepTop != null) l.scrollTop = keepTop;
  $('#listhint').textContent = l.scrollHeight > l.clientHeight + 4 ? n + ' in total · scroll for more' : '';
}
// Reads the issued proposals of a year (the chosen one when y is not given), and redraws only when they changed.
async function loadIssued(force, y) {
  const ys = issuedYears();
  const asked = y !== undefined ? y : (ys ? (issuedYear || ys[0]) : null);
  let got, err = '';
  try { got = await api.issued(asked || undefined, force === true); } catch (e) { err = String(e.message || e); }
  const k = yearKey(asked);
  const changed = err !== issuedErr || (got && JSON.stringify(got) !== JSON.stringify(ISS[k]));
  if (got) ISS[k] = got;
  issuedErr = err;
  if (!changed) return;
  const a = document.activeElement;
  if (a && (a.id === 'chg' || a.id === 'mailtxt' || a.id === 'upchg') && a.value) { renderStats(); renderList(); }
  else renderAll();
}
// This year's issued proposals, and those of any other year a PR on the dashboard belongs to,
// so To do can leave out what has been issued.
function loadIssuedNeeded(force) {
  const ys = issuedYears();
  if (!ys) return loadIssued(force);
  const want = new Set([ys[0], issuedYear || ys[0]]);
  PRS.forEach(p => { const yy = yearOfNum(p.num); const y = ys.find(v => String(v).slice(2) === yy); if (y) want.add(y); });
  return Promise.all([...want].map(y => loadIssued(force, y)));
}
// The issued files, and revising to the next revision. withFiles: also the folder buttons
// (the card of a PR with a brief has those already).
function issuedSections(x, keep, withFiles) {
  const out = [];
  const errF = el('div', { cls: 'err', role: 'alert' });
  const next = x.rev ? String.fromCharCode(Math.min(90, x.rev.charCodeAt(0) + 1)) : 'A';
  const isPpt = x.source && /\.pptx?$/i.test(x.source.name);
  const tb = el('tbody');
  x.pdfs.forEach(f => tb.appendChild(el('tr', null, [el('td', { text: f.name }), el('td', { text: f.rev ? 'Rev ' + f.rev : 'First issue' }), el('td', { text: fmtDay(f.mtimeMs) }),
    el('td', { cls: 'r' }, [openBtn('Open', f.path, false, errF)])])));
  out.push(el('section', null, [el('h2', { cls: 'label', text: 'Issued files' }),
    el('div', { cls: 'tbl' }, [el('table', null, [el('thead', null, [el('tr', null, [el('th', { text: 'File' }), el('th', { text: 'Revision' }), el('th', { text: 'Date' }), el('th')])]), tb])]),
    x.source ? el('div', { cls: 'btns' }, [openBtn(isPpt ? 'Open source in PowerPoint' : 'Open source in Word', x.source.appUrl || x.source.path, false, errF)]) : null,
    x.source ? el('div', { cls: 'muted', text: 'Source file: ' + x.source.name }) : el('div', { cls: 'note', text: 'No Word or PowerPoint source was found beside the PDF.' }),
    el('div', { cls: 'muted', text: 'Found by file name: fee proposal PDFs in Client correspondence that are not drafts. The date is when the file was last saved.' }), withFiles ? null : errF]));
  if (withFiles) out.push(el('section', null, [el('h2', { cls: 'label', text: 'Files' }), el('div', { cls: 'path', text: x.dirLabel || x.dir }),
    el('div', { cls: 'btns' }, [openBtn('Open PR folder', x.dir, true, errF), openBtn('Open client correspondence', x.corrDir, false, errF), copyBtn('Copy folder path', x.dirLabel || x.dir)]), errF]));
  const ta = el('textarea', { id: 'upchg', rows: '3', placeholder: 'e.g. Add Stage 5 site visits, reduce the Stage 4 fee, client name changed' }); ta.value = keep || '';
  const err = el('div', { cls: 'err', role: 'alert' });
  const hint = el('div', { cls: 'statebox', role: 'status', style: 'display:none' });
  out.push(el('section', { style: 'border-top:1px solid #D5DBE1;padding-top:24px' }, [
    el('h2', { cls: 'label', text: 'Revise to Rev ' + next }),
    el('label', { for: 'upchg', style: 'font-weight:500', text: 'What needs to change' }), ta,
    el('div', { cls: 'btns' }, [el('button', { cls: 'btn primary', type: 'button', text: 'Revise in Claude desktop', onclick: async () => {
      if (!ta.value.trim()) { err.textContent = 'Write the change first.'; ta.focus(); return; }
      err.textContent = ''; const r = await api.uprev(x.dir, ta.value.trim());
      if (!r.ok) { err.textContent = r.error; return; } claudeHint(hint, r);
    } })]), err, hint,
    el('div', { cls: 'muted', text: 'Claude copies the source to a new "Rev ' + next + ' DRAFT" file and leaves the issued files untouched. Nothing is sent to the client.' })]));
  return out;
}
// A PR folder with an issued proposal and no brief.
function renderIssuedCard(x) {
  const c = $('#card');
  const old = $('#upchg'); const keep = old && c.dataset.pr === x.id ? old.value : '';
  c.textContent = ''; current = x.id; c.dataset.pr = x.id;
  c.appendChild(el('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [
    el('div', { cls: 'btns', style: 'gap:10px' }, [el('span', { cls: 'num', text: x.num }), statusPill({ num: x.num, iss: x })]),
    el('h1', { text: x.title }),
    el('div', { cls: 'muted', text: [x.client ? 'Client ' + x.client : '', leadTxt(x), 'Last issued ' + fmtDay(x.latest.mtimeMs)].filter(Boolean).join(' · ') }),
    wonButton(x)
  ]));
  issuedSections(x, keep, true).forEach(s => c.appendChild(s));
}

function renderList() {
  renderLeads();
  const l = $('#list'); const keepTop = l.scrollTop; l.textContent = '';
  const list = shown();
  const yr = chosenYear();
  $('#listlabel').textContent = tab === 'all' ? 'All proposals' + (yr ? ' · ' + yr : '') : 'Proposals to issue';
  if (tab === 'all' && issuedErr) l.appendChild(el('div', { cls: 'err', role: 'alert', text: 'Could not read the issued proposals: ' + issuedErr }));
  else if (tab === 'all' && !issuedOfYear(yr)) l.appendChild(el('div', { cls: 'muted', text: 'Reading the PR folders for issued proposals…' }));
  if (!list.length) l.appendChild(el('div', { cls: 'muted', text: searchQ.trim() ? 'Nothing matches the search.' : tab === 'all' ? 'No proposals found.' : 'Nothing to do.' }));
  list.forEach(p => {
    const pick = () => { current = p.id; renderList(); renderCard(); };
    if (onlyIssued(p) || p.rec) {
      const when = p.rec ? (p.created ? 'On the register ' + fmtDay(Date.parse(p.created + 'T00:00:00')) : '') : 'Issued ' + fmtDay(p.iss.latest.mtimeMs);
      l.appendChild(el('button', { cls: 'item', type: 'button', 'aria-current': String(p.id === current), onclick: pick }, [
        el('div', { cls: 'row' }, [el('span', { cls: 'num', text: p.num }), statusPill(p)]),
        el('div', { text: p.title, style: 'font-weight:500' }),
        el('div', { cls: 'muted', text: [p.client, when, leadTxt(p)].filter(Boolean).join(' · ') })
      ]));
      return;
    }
    const du = isTodo(p) ? dueInfo(p) : null;
    l.appendChild(el('button', { cls: 'item', type: 'button', 'aria-current': String(p.id === current), onclick: pick }, [
      el('div', { cls: 'row' }, [el('span', { cls: 'num', text: p.num }), el('span', { style: 'display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end' }, [riskPill(p), p.info ? el('span', { cls: 'pill p-info', text: 'Info requested' }) : null, statusPill(p)])]),
      el('div', { text: p.title, style: 'font-weight:500' }),
      p.desk && p.desk.flags.length ? el('div', { cls: 'muted', text: 'Flags: ' + p.desk.flags.slice(0, 3).join(' · ') + (p.desk.flags.length > 3 ? ' · +' + (p.desk.flags.length - 3) : '') }) : null,
      el('div', { cls: 'row' }, [el('span', { cls: 'muted', text: [p.client, leadTxt(p)].filter(Boolean).join(' · ') }), du ? el('span', { cls: 'pill ' + du.cls, text: du.txt }) : null])
    ]));
  });
  sizeList(keepTop);
}

function openViewer(title, srcs) {
  $('#ovtitle').textContent = title; const b = $('#ovbody'); b.textContent = ''; b.className = 'ovbody fit'; $('#ovzoom').textContent = 'Actual size';
  srcs.forEach((s, i) => b.appendChild(el('img', { src: s, alt: title + (srcs.length > 1 ? ' page ' + (i + 1) : ''), loading: i > 1 ? 'lazy' : 'eager' })));
  $('#ov').classList.add('on'); $('#ovclose').focus();
}
$('#ovclose').addEventListener('click', () => $('#ov').classList.remove('on'));
$('#ovzoom').addEventListener('click', () => { const b = $('#ovbody'); const fit = b.classList.toggle('fit'); $('#ovzoom').textContent = fit ? 'Actual size' : 'Fit to width'; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#ov').classList.remove('on'); });

function claudeHint(box, res) {
  box.style.display = 'block';
  box.textContent = res.copiedOnly
    ? 'The prompt is on your clipboard. Open Claude desktop, start a new chat and paste it.'
    : 'Claude desktop is opening a new chat with the prompt filled in. Check it and press Enter. The prompt is also on your clipboard.';
}

// "Info requested from client": a toggle saved in the PR folder, shown as a tag on the card.
function infoButton(p, errEl) {
  const on = !!p.info;
  return el('button', { cls: 'btn', type: 'button', 'aria-pressed': String(on), text: (on ? '✓ ' : '') + 'Info requested from client',
    title: on ? 'Click to clear' : 'Mark that you have asked the client for more information',
    onclick: async () => { try { p.info = await api.toggleInfo(p.dir); renderList(); renderCard(); } catch (e) { if (errEl) errEl.textContent = 'Could not save: ' + (e.message || e); } } });
}
function infoNote(p) { return p.info ? el('div', { cls: 'muted', text: 'More information requested from the client · ' + (p.info.by || 'Someone') + ' · ' + fmtWhen(p.info.at) }) : null; }

function reviewSection(p) {
  const d = p.decision && p.decision.status !== 'open' ? p.decision : null;
  const sec = el('section', { style: 'border-top:1px solid #D5DBE1;padding-top:24px' }, [el('h2', { cls: 'label', text: 'Review' })]);
  const err = el('div', { cls: 'err', role: 'alert' });
  if (d) {
    const verb = d.status === 'approved' ? 'approved this proposal' : d.status === 'changes' ? 'requested changes' : 'marked this as declined';
    const box = el('div', { cls: 'statebox' }, [el('div', { style: 'font-weight:600', text: (d.by || 'Someone') + ' ' + verb + ' · ' + fmtWhen(d.at) })]);
    if (d.note) box.appendChild(el('div', { style: 'white-space:pre-wrap;margin-top:4px', text: d.note }));
    sec.appendChild(box);
  }
  const ta = el('textarea', { id: 'chg', rows: '3', placeholder: 'e.g. Reduce the Stage 4 fee, add a site visit, exclude drainage' });
  { const n = infoNote(p); if (n) sec.appendChild(n); }
  sec.appendChild(el('label', { for: 'chg', style: 'font-weight:500', text: 'Changes for Claude' })); sec.appendChild(ta);
  const save = async (status, note) => { err.textContent = ''; try { p.decision = await api.decide(p.dir, status, note); renderStats(); renderList(); renderCard(); } catch (e) { err.textContent = 'Could not save: ' + (e.message || e); } };
  const hint = el('div', { cls: 'statebox', role: 'status', style: 'display:none' });
  const kids = [
    el('button', { cls: 'btn primary', type: 'button', text: 'Approve', onclick: () => save('approved', ta.value.trim()) }),
    el('button', { cls: 'btn', type: 'button', text: 'Apply change in Claude desktop', onclick: async () => {
      const n = ta.value.trim() || (d && d.status === 'changes' ? d.note : '');
      if (!n) { err.textContent = 'Write the change first.'; ta.focus(); return; }
      const r = await api.claude('change', p.dir, n); claudeHint(hint, r);
      if (ta.value.trim()) save('changes', n);
    } }),
    infoButton(p, err),
    el('button', { cls: 'btn', type: 'button', text: 'Decline to quote', onclick: () => save('declined', ta.value.trim()) })
  ];
  if (d) kids.push(el('button', { cls: 'btn', type: 'button', text: 'Reset', onclick: () => save('reset') }));
  ta.addEventListener('input', () => { err.textContent = ''; });
  sec.appendChild(el('div', { cls: 'btns' }, kids)); sec.appendChild(err); sec.appendChild(hint);
  sec.appendChild(el('div', { cls: 'muted', text: 'Decisions are saved in the PR folder (1. Admin\\1.3 Dashboard), so everyone with the Prospects folder sees them. Nothing is sent to the client.' }));
  return sec;
}

function emailSection(p) {
  const subj = p.num + ' ' + p.title + ' – Fee Proposal';
  const st = replyState[p.id] || {};
  const ta = el('textarea', { id: 'mailtxt', rows: '9' }); ta.value = emailEdits[p.id] != null ? emailEdits[p.id] : p.reply.body;
  ta.addEventListener('input', () => { emailEdits[p.id] = ta.value; });
  const canAttach = !!(p.pdf || (p.draft && p.draft.exists));
  const attach = canAttach ? el('input', { type: 'checkbox', id: 'att', checked: 'checked' }) : null;
  const go = el('button', { cls: 'btn primary', type: 'button', text: st.busy ? 'Opening Outlook…' : 'Create reply in Outlook' });
  if (st.busy) go.disabled = true;
  go.addEventListener('click', async () => {
    replyState[p.id] = { busy: true }; renderCard();
    const r = await api.reply(p.dir, ta.value, attach ? attach.checked : false);
    let msg;
    if (r.web) msg = 'Classic Outlook was not available, so a new message opened in Outlook on the web with the text filled in. It is not threaded to the client\'s email: reply from their email instead and paste (the text is on your clipboard).' + (r.canSignIn ? ' To get a proper reply draft with the new Outlook, sign in to Microsoft 365 in Settings.' : '');
    else if (r.ok && r.m365) msg = (r.replied ? 'A reply-all to the client\'s email' : 'The client\'s email was not found in your mailbox, so a new message') + ' was saved to your Drafts in Microsoft 365' + (r.attached ? ', with the fee proposal PDF attached' : '') + ', and opened in Outlook on the web. Check it and press Send.';
    else if (r.ok && r.replied) msg = 'A reply-all to the client\'s email is open in Outlook' + (r.attached ? ', with the fee proposal PDF attached' : '') + '. Check it and press Send.';
    else if (r.ok) msg = 'The client\'s email was not found in Outlook, so a new message is open instead' + (r.attached ? ', with the PDF attached' : '') + '. Check it and press Send.';
    if (r.ok && r.pdfError) msg += ' The PDF was not attached: ' + r.pdfError;
    if (r.ok && r.issuedAs) msg += ' DRAFT was removed from the file names: the proposal is now "' + r.issuedAs + '".';
    replyState[p.id] = r.ok ? { msg } : { err: r.error || 'Outlook did not respond.' };
    if (r.ok && r.issuedAs) { loading = false; await load(); }
    renderCard();
  });
  const enq = p.reply.enquiry;
  return el('section', null, [
    el('h2', { cls: 'label', text: 'Email to client' }),
    enq ? el('div', { cls: 'muted', text: 'Replies to: "' + enq.subject + '" from ' + enq.from + ', ' + enq.sent }) : null,
    el('div', null, [el('span', { style: 'font-weight:600', text: 'To: ' }), p.email || 'not on file']),
    el('div', null, [el('span', { style: 'font-weight:600', text: 'Subject (if not a reply): ' }), subj]),
    el('label', { for: 'mailtxt', style: 'font-weight:500', text: 'Email text (you can edit it here)' }), ta,
    attach ? el('label', { cls: 'chk', for: 'att' }, [attach, 'Attach the fee proposal as a PDF (' + (p.draft && p.draft.exists ? draftName(p).replace(/\.[^.]+$/, '').replace(/[\s_-]*DRAFT$/i, '') + '.pdf, made from the current document and saved beside it' : p.pdf.name) + ')']) : el('div', { cls: 'muted', text: 'There is no fee proposal draft yet, so nothing will be attached.' }),
    el('div', { cls: 'btns' }, [go, (() => { const b = el('button', { cls: 'btn', type: 'button', text: 'Copy email text' }); b.addEventListener('click', async () => { await api.copy(ta.value); flash(b, 'Copied'); }); return b; })(), p.email ? copyBtn('Copy address', p.email) : null]),
    st.msg ? el('div', { cls: 'statebox', role: 'status', text: st.msg }) : null,
    st.err ? el('div', { cls: 'err', role: 'alert', text: st.err }) : null,
    el('div', { cls: 'muted', text: 'Creating the reply takes DRAFT out of the names of the document and its PDF. The email opens in Outlook for you to check; nothing is sent automatically.' })
  ]);
}

// Signed appointment form or go-ahead by email: copy the PR folder to a new job (newpr.html#job=...).
// Only for the people who may create PRs and jobs (worked out in boot.js).
function wonButton(p) {
  if (!p.num || !window.qprCanCreate) return null;
  const old = window.qpr && window.qpr.native && (window.qpr.apiVersion || 1) < 3;
  return el('div', { cls: 'btns', style: 'margin-top:6px' }, [el('a', Object.assign({ cls: 'btn won', href: 'newpr.html#job=' + encodeURIComponent(p.num), text: 'Client accepted: create job' }, old ? { target: '_blank', rel: 'noopener' } : {}))]);
}

function renderCard() {
  const c = $('#card');
  const list = shown();
  const p = list.find(x => x.id === current) || list[0];
  if (!p) { c.textContent = ''; c.dataset.pr = ''; c.appendChild(el('div', { cls: 'empty', text: PRS.length || tab === 'all' ? 'Nothing here.' : 'No PR briefs found. Check Settings: the app reads 1. Admin\\1.3 Dashboard\\brief.json in each PR folder.' })); return; }
  if (onlyIssued(p)) return renderIssuedCard(p.iss);
  if (p.reg || p.rec) return renderAwaitingCard(p);
  current = p.id;
  const old = $('#chg'); const keep = old && c.dataset.pr === p.id ? old.value : null; const hadFocus = old && document.activeElement === old;
  const oldUp = $('#upchg'); const keepUp = oldUp && c.dataset.pr === p.id ? oldUp.value : '';
  const todo = isTodo(p), du = todo ? dueInfo(p) : null, iss = issuedFor(p);
  c.dataset.pr = p.id; c.textContent = '';
  c.appendChild(el('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [
    el('div', { cls: 'btns', style: 'gap:10px' }, [el('span', { cls: 'num', text: p.num }), statusPill(p), riskPill(p), p.info ? el('span', { cls: 'pill p-info', text: 'Info requested' }) : null, du ? el('span', { cls: 'pill ' + du.cls, text: du.txt + ' · ' + p.dueText }) : todo ? el('span', { cls: 'pill p-grey', text: 'No due date' }) : null]),
    el('h1', { text: p.title }),
    el('div', { cls: 'muted', text: ['Client ' + p.client, p.contact, p.received ? 'Received ' + p.received : '', p.lead ? 'Lead ' + p.lead : ''].filter(Boolean).join(' · ') }),
    wonButton(p)
  ]));
  c.appendChild(el('section', null, [
    el('h2', { cls: 'label', text: 'Project brief' }),
    el('div', { cls: 'facts' }, (p.facts || []).map(f => el('div', { cls: 'fact' }, [el('div', { text: f[0] }), el('div', { text: liveFact(p, f) })]))),
    el('div', { cls: 'cols' }, [
      el('div', null, [el('h3', { text: p.draft ? 'Scope in the draft' : 'Scope requested' }), el('ul', null, (p.scope || []).map(t => el('li', { text: t })))]),
      el('div', null, [el('h3', { text: 'Check before sending' }), el('ul', null, (p.risks || []).map(t => el('li', { text: t })))])
    ])
  ]));
  { const ds = deskSection(p); if (ds) c.appendChild(ds); }
  const dr = el('section', null, [el('h2', { cls: 'label', text: 'Key drawings' })]);
  const dws = (p.drawings || []).filter(d => d.exists);
  if (dws.length) dr.appendChild(el('div', { cls: 'thumbs' }, dws.map(d => el('button', { cls: 'thumb', type: 'button', onclick: () => openViewer(p.num + ' · ' + d.label, [d.url]) }, [el('img', { src: d.url, alt: d.label, loading: 'lazy' }), el('span', { text: d.label })]))));
  else dr.appendChild(el('div', { cls: 'muted', text: 'No drawing previews for this enquiry.' }));
  dr.appendChild(el('div', { cls: 'muted', text: 'Previews of the first sheet only. Full sets are in the PR folder under 2. Incoming.' }));
  c.appendChild(dr);

  const errF = el('div', { cls: 'err', role: 'alert' });
  if (!p.draft && iss) { /* issued: the issued files show below instead */ } else if (!p.draft) {
    const hint = el('div', { cls: 'statebox', role: 'status', style: 'display:none' });
    c.appendChild(el('section', null, [el('h2', { cls: 'label', text: 'Fee proposal' }), el('div', { cls: 'note', text: 'There is no fee proposal draft yet.' }),
      el('div', { cls: 'btns' }, [el('button', { cls: 'btn primary', type: 'button', text: 'Draft it in Claude desktop', onclick: async () => claudeHint(hint, await api.claude('draft', p.dir)) }), infoButton(p, errF)]), infoNote(p), hint]));
  } else {
    const pages = p.draft.pageUrls || [];
    const fee = el('section', null, [el('div', { cls: 'row' }, [el('h2', { cls: 'label', text: 'Fee proposal · draft of ' + (p.draft.date || '') }),
      (() => { const b = el('button', { cls: 'btn', type: 'button', text: 'Preview' }); b.addEventListener('click', async () => {
        b.disabled = true; b.textContent = 'Preparing preview…';
        const r = await api.preview(p.dir);
        b.disabled = false; b.textContent = 'Preview';
        // If Word could not make a PDF, fall back to the page images Claude saved.
        if (!r.ok) { if (pages.length) openViewer(p.num + ' Fee Proposal DRAFT (saved images)', pages); else errF.textContent = r.error; }
      }); return b; })()])]);
    if (p.fee) {
      const tb = el('tbody'); (p.fee.rows || []).forEach(r => tb.appendChild(el('tr', null, [el('td', { text: r[0] }), el('td', { text: r[1] }), el('td', { cls: 'r', text: r[2] })])));
      if (p.fee.total) tb.appendChild(el('tr', { cls: 'total' }, [el('td', { text: 'Total, excl. VAT' }), el('td'), el('td', { cls: 'r', text: p.fee.total })]));
      const h = p.fee.head || ['Stage', 'Deliverables', 'Fee'];
      fee.appendChild(el('div', { cls: 'tbl' }, [el('table', null, [el('thead', null, [el('tr', null, [el('th', { text: h[0] }), el('th', { text: h[1] }), el('th', { cls: 'r', text: h[2] })])]), tb])]));
      if (p.fee.basis) fee.appendChild(el('div', null, [el('span', { style: 'font-weight:600', text: 'Basis: ' }), p.fee.basis]));
    }
    if (!p.draft.exists) fee.appendChild(el('div', { cls: 'note', text: 'The draft file named in the brief is not in the folder: ' + p.draft.file }));
    c.appendChild(fee);
  }

  c.appendChild(el('section', null, [
    el('h2', { cls: 'label', text: 'Files' }),
    el('div', { cls: 'path', text: p.dirLabel || p.dir }),
    el('div', { cls: 'btns' }, [
      openBtn('Open PR folder', p.dir, true, errF),
      openBtn('Open client correspondence', p.corrDir, false, errF),
      // The web version gives draft.appUrl, a link that opens the file in Word or PowerPoint on the PC;
      // there draft.path opens it in the browser.
      p.draft && p.draft.exists ? openBtn(/\.pptx?$/i.test(draftName(p)) ? 'Open draft in PowerPoint' : 'Open draft in Word', p.draft.appUrl || p.draft.path, true, errF) : null,
      p.draft && p.draft.exists && p.draft.appUrl ? openBtn('Open draft in browser', p.draft.path, false, errF) : null,
      p.pdf ? openBtn('Open PDF', p.pdf.path, false, errF) : null,
      copyBtn('Copy folder path', p.dirLabel || p.dir)
    ]), errF
  ]));
  if (iss) issuedSections(iss, keepUp, false).forEach(s => c.appendChild(s));
  if (p.draft) c.appendChild(reviewSection(p));
  if (p.reply && p.reply.body) c.appendChild(emailSection(p));
  if (keep !== null) { const t = $('#chg'); if (t) { t.value = keep; if (hadFocus) t.focus(); } }
}

// A PR known only from the register: one awaiting Claude's brief (p.reg), or an older one that never
// had a brief and has no issued PDF found (p.rec). What the register says, and its folder.
function renderAwaitingCard(p) {
  const c = $('#card');
  current = p.id;
  const st = statusOf(p).txt;
  const key = [p.id, p.due, leadOf(p), st].join('|');
  if (c.dataset.pr === p.id && c.dataset.key === key) return; // already shown: keep the folder buttons
  c.dataset.pr = p.id; c.dataset.key = key; c.textContent = '';
  const du = p.reg ? dueInfo(p) : null;
  const r = regOf(p) || {};
  c.appendChild(el('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [
    el('div', { cls: 'btns', style: 'gap:10px' }, [el('span', { cls: 'num', text: p.num }), statusPill(p), du ? el('span', { cls: 'pill ' + du.cls, text: du.txt + ' · ' + p.dueText }) : p.reg ? el('span', { cls: 'pill p-grey', text: 'No due date' }) : null]),
    el('h1', { text: p.title }),
    el('div', { cls: 'muted', text: [p.client ? 'Client ' + p.client : '', leadTxt(p), p.created ? 'On the Prospect register since ' + fmtDay(Date.parse(p.created + 'T00:00:00')) : ''].filter(Boolean).join(' · ') }),
    jobOf(p) ? null : wonButton(p)
  ]));
  if (p.reg) c.appendChild(el('section', null, [el('h2', { cls: 'label', text: 'Project brief' }),
    el('div', { cls: 'note', text: 'Awaiting Claude scheduled run to give you a summary.' }),
    el('div', { cls: 'muted', text: 'This PR is on the Prospect register but Claude has not written its brief yet. The brief, drawings and fee proposal draft show here after the next scheduled run.' })]));
  else c.appendChild(el('section', null, [el('h2', { cls: 'label', text: 'From the Prospect register' }),
    el('div', { cls: 'facts' }, [['Quote', quoteDeclined(p) ? 'Declined to quote (£1)' : quoteOf(p) ? gbp(quoteOf(p)) : 'None yet'], ['Job', jobOf(p) || 'Not converted'], ['Due date', r.due ? fmtDay(Date.parse(r.due + 'T00:00:00')) : 'None']]
      .map(f => el('div', { cls: 'fact' }, [el('div', { text: f[0] }), el('div', { text: f[1] })]))),
    el('div', { cls: 'muted', text: 'No Claude brief and no issued fee proposal PDF was found for this PR, so this is what the register says.' })]));
  const files = el('section', null, [el('h2', { cls: 'label', text: 'Files' })]);
  c.appendChild(files);
  if (!api.folderOf) { files.appendChild(el('div', { cls: 'muted', text: 'The PR folder is in the Prospects folder of ' + (2000 + Number(yearOfNum(p.num))) + '.' })); return; }
  const wait = el('div', { cls: 'muted', text: 'Looking for the PR folder…' }); files.appendChild(wait);
  api.folderOf(p.num).then(f => {
    if (c.dataset.pr !== p.id) return;
    wait.remove();
    if (!f) { files.appendChild(el('div', { cls: 'note', text: 'No folder starting ' + p.num + '_ was found in the Prospects folder yet.' })); return; }
    const errF = el('div', { cls: 'err', role: 'alert' });
    files.appendChild(el('div', { cls: 'path', text: f.dirLabel }));
    files.appendChild(el('div', { cls: 'btns' }, [openBtn('Open PR folder', f.dir, true, errF), openBtn('Open client correspondence', f.corrDir, false, errF), copyBtn('Copy folder path', f.dirLabel)]));
    files.appendChild(errF);
  }, e => { if (c.dataset.pr === p.id) wait.textContent = 'Could not look for the PR folder: ' + (e.message || e); });
}

function renderAll() { renderStats(); renderList(); renderCard(); }

// full = true (the Refresh button) asks the web version to look for new briefs first.
async function load(full) {
  if (loading) return; loading = true;
  try {
    // Don't redraw while someone is typing.
    const a = document.activeElement;
    info = await api.list(full === true); PRS = info.prs || [];
    if (a && (a.id === 'chg' || a.id === 'mailtxt' || a.id === 'upchg') && a.value) { renderStats(); renderList(); }
    else renderAll();
  } catch (e) { $('#sub').textContent = 'Could not read the PR folders: ' + (e.message || e); }
  loading = false;
  loadQuotes(full === true);
  // Issued proposals: on opening and Refresh, and at most every two minutes otherwise.
  if (full === true || Date.now() - issuedAt > 2 * 60 * 1000) { issuedAt = Date.now(); loadIssuedNeeded(full === true); }
}
let issuedAt = 0;
// The Prospect register (quotes, and PRs added lately) is read on opening and on Refresh, and at most
// every two minutes otherwise. quoteNote says, next to the read time, when it could not be read.
let quotesAt = 0, quoteNote = '';
async function loadQuotes(force) {
  const shown = quoteNote;
  const say = t => { quoteNote = t; if (t !== shown) renderStats(); };
  const read = window.qprRegister || window.qprQuotes;
  if (!read) return say('quotes and new PRs from the Prospect register need the Microsoft sign-in (open Timesheet once to sign in)');
  if (!force && Date.now() - quotesAt < 2 * 60 * 1000) return;
  quotesAt = Date.now();
  let r;
  // On failure the last list read stays, and the next load tries again.
  try { r = await read(); } catch (e) { quotesAt = 0; return say('the Prospect register could not be read: ' + (e.message || e)); }
  if (!r) { quotesAt = 0; return say('the Prospect register could not be opened, so quotes and new PRs are not shown'); }
  say('');
  // registerRead gives { quotes, recent, rows }; the older registerQuotes gives the quotes alone.
  const q = r.quotes || (r.recent ? {} : r), recent = r.recent || REG, rows = r.rows || REGROWS;
  const same = JSON.stringify(q) === JSON.stringify(QUOTES) && JSON.stringify(recent) === JSON.stringify(REG) && JSON.stringify(rows) === JSON.stringify(REGROWS);
  QUOTES = q; REG = recent; setRegRows(rows);
  try { localStorage.setItem('qpr-quotes', JSON.stringify(q)); localStorage.setItem('qpr-register-recent', JSON.stringify(recent)); localStorage.setItem('qpr-register-rows', JSON.stringify(rows)); } catch (e) { /* storage blocked */ }
  if (same) return;
  const a = document.activeElement;
  if (a && (a.id === 'chg' || a.id === 'mailtxt' || a.id === 'upchg') && a.value) { renderStats(); renderList(); }
  else renderAll();
}

document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
  tab = b.dataset.tab; document.querySelectorAll('.tab').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  current = null; $('#list').scrollTop = 0; renderAll();
}));
$('#refresh').addEventListener('click', () => load(true));
$('#isearch').addEventListener('input', e => { searchQ = e.target.value; renderList(); renderCard(); });
$('#settings').addEventListener('click', () => {
  api.m365.status().then(showMail);
  $('#nm').value = info.name || ''; $('#roots').textContent = (info.roots || []).join('\n') || 'None found';
  $('#ver').textContent = updTxt(); $('#dlg').showModal();
});
$('#addroot').addEventListener('click', async () => { info.roots = await api.pickRoot(); $('#roots').textContent = info.roots.join('\n'); });
// Microsoft 365 sign-in (Settings)
function showMail(s) {
  if (!s) return;
  document.querySelectorAll('input[name=mailmode]').forEach(r => { r.checked = r.value === s.mode; });
  $('#msin').textContent = s.signedIn ? 'Sign out of Microsoft 365' : 'Sign in to Microsoft 365';
  $('#msin').dataset.in = s.signedIn ? '1' : '';
  if (!$('#mstat').dataset.busy) $('#mstat').textContent = s.signedIn ? 'Signed in as ' + (s.account || 'your Quorum account') : 'Not signed in';
}
$('#msin').addEventListener('click', async () => {
  const st = $('#mstat');
  if ($('#msin').dataset.in) { showMail(await api.m365.signOut()); return; }
  st.dataset.busy = '1'; st.textContent = 'Finish signing in in your browser…'; $('#msin').disabled = true;
  const r = await api.m365.signIn();
  delete st.dataset.busy; $('#msin').disabled = false; showMail(r);
  if (!r.ok) st.textContent = 'Sign-in failed: ' + r.error;
});
document.querySelectorAll('input[name=mailmode]').forEach(r => r.addEventListener('change', async () => { if (r.checked) showMail(await api.m365.setMode(r.value)); }));

$('#dlg').addEventListener('close', async () => { if ($('#dlg').returnValue === 'save') { info.name = await api.setName($('#nm').value); load(); } });
// Opening a PR from a link (quorum-pr://open/PR369-26)
function selectPr(num) {
  const p = allPrs().find(x => String(x.num).toUpperCase() === String(num || '').toUpperCase());
  if (!p) return;
  if (leadSel.size && !leadSel.has(leadOf(p))) leadSel.clear();
  tab = isTodo(p) ? 'todo' : 'all';
  searchQ = ''; $('#isearch').value = '';
  document.querySelectorAll('.tab').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tab === tab)));
  current = p.id; renderAll();
}
api.onOpenPr(selectPr);

// Updates
let upd = null, updBusy = false;
function updTxt() {
  if (!upd) return 'Version ' + (info.version || '');
  if (!upd.ok) return 'Version ' + upd.current + '. ' + upd.error;
  return upd.available ? 'Version ' + upd.current + '. Version ' + upd.latest + ' is available.' : 'Version ' + upd.current + ' is the latest.';
}
function showUpd() {
  const b = $('#update');
  $('#vertxt').textContent = 'v' + ((upd && upd.current) || info.version || '');
  b.hidden = !(upd && upd.ok && upd.available);
  if (!b.hidden && !updBusy) b.textContent = 'Update to ' + upd.latest;
  $('#ver').textContent = updTxt();
}
async function checkUpd() { try { upd = await api.checkUpdate(); } catch (e) { upd = null; } showUpd(); }
$('#chk').addEventListener('click', async () => { $('#ver').textContent = 'Checking…'; await checkUpd(); });
$('#update').addEventListener('click', async () => {
  if (updBusy) return;
  const b = $('#update'); updBusy = true; b.disabled = true; b.textContent = 'Downloading…';
  const r = await api.installUpdate();
  if (r.ok && r.page) { updBusy = false; b.disabled = false; b.textContent = 'Update to ' + upd.latest; $('#sub').textContent = 'The download page is open in your browser. Download the new version from there.'; }
  else if (r.ok) b.textContent = 'Installing, the app will restart…';
  else { updBusy = false; b.disabled = false; b.textContent = 'Update to ' + upd.latest; $('#sub').textContent = 'Update failed: ' + r.error; }
});
api.onUpdateProgress(pct => { if (updBusy) $('#update').textContent = 'Downloading ' + pct + '%'; });
checkUpd(); setInterval(checkUpd, 4 * 3600 * 1000);

// A newer web version: the build writes version.json and window.qprVersion (config.js). When the
// published one differs, a button offers to reload (not by itself, so nothing being typed is lost).
let verAt = 0;
async function checkVersion() {
  if (!window.qprVersion || Date.now() - verAt < 5 * 60 * 1000) return;
  verAt = Date.now();
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const v = r.ok ? (await r.json()).version : '';
    $('#newver').hidden = !v || v === window.qprVersion;
  } catch (e) { /* offline or a local copy: nothing to say */ }
}
$('#newver').addEventListener('click', () => location.reload());
window.addEventListener('focus', checkVersion);
setInterval(checkVersion, 5 * 60 * 1000);
checkVersion();

window.addEventListener('focus', load);
// Who may create jobs is known a moment after the page opens: show or hide the button then.
window.addEventListener('qpr-can-create', () => { if (PRS.length) renderCard(); });
window.addEventListener('resize', () => sizeList());
window.addEventListener('scroll', () => sizeList(), { passive: true });
setInterval(load, 60000);
load().then(async () => { const want = await api.pendingPr(); if (want) selectPr(want); });
