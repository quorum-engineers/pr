// Live projects: the data layer.
//
// Which jobs: the live rows of the Project List sheet of the Master Job List (status In Progress,
// Not Started, Delayed or Ongoing), with their Project type, which picks the page layout:
//   Survey Report -> "report"   (site visit, investigations, report issued)
//   Temp Works    -> "tw"       (hold points, permits to load / unload)
//   anything else -> "design"   (latest drawings in and out, calcs)
//
// Where their files are: the job folders "PM2789-26_<address>" in the year folders of the OneDrive
// that holds them ("26000 (2026)", and the four years before, as jobs run on). Each job folder is a
// copy of PMXXX-26_BLANK FOLDER PLEASE COPY:
//   1. Admin / 1.1 Client correspondence, 1.2 Quality Assurance, 1.3 Dashboard (job.json, made here)
//   2. Incoming      dated folders of what others sent: "2026-07-27 Architectural"
//   3. Outgoing      dated folders of what we issued: "2026-08-12 Malci - TW Methodology P01"
//   4. Calculations  (Superseded inside)
//   5. Drawings      5.0 Drawing Register, 5.1 PDFs ("PM2789-26_S001 C03.pdf", Superseded), 5.2 CAD
//   6. Reports       inspection reports (.docx draft, .pdf issued)
//   7. CDM           "..._PERMIT TO LOAD_001_Stairs.pdf", "Photo Permit 002" folders of contractor photos
//   8. Photos        dated site visit folders: "2026-11-25 JS Site visit"
//   9. E-mails, 10. Misc info, 11. RFI's
//
// Emails: the person's own mailbox (Inbox and Sent) of the last weeks, matched to a job by its
// number, its postcode (with the house number when two jobs share a postcode) or "95 Lansdowne".
// A conversation is "waiting for a reply" when its last email came from outside Quorum.
//
// What is saved: 1. Admin/1.3 Dashboard/job.json in each job folder (actions marked done, the
// investigations list) and Timesheets/Shared/suppliers.json (the supplier list, edited by masters).
//
// No browser objects are used here, so scripts/check.js can run it in Node with a fake Graph.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprLive = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const s = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const lower = v => s(v).toLowerCase();
  const enc = p => String(p).split('/').map(encodeURIComponent).join('/');
  const yearFolder = y => String(y).slice(2) + '000 (' + y + ')';
  const isoOfSerial = n => new Date((Math.round(n) - 25569) * DAY).toISOString().slice(0, 10);
  const jobCode = c => { const m = /^\s*PM\s*-?\s*(\d{3,5})/i.exec(String(c || '')); return m ? 'PM' + m[1] : ''; };
  const LIVE = ['in progress', 'not started', 'delayed', 'ongoing'];
  const isLive = status => LIVE.includes(lower(status));
  // Finished jobs, which only a search shows. Cancelled ones are left out.
  const isFinished = status => /^complete/.test(lower(status)) || lower(status) === 'invoiced awaiting payment';
  const STATE_DIR = '1. Admin/1.3 Dashboard';
  const STATE_FILE = STATE_DIR + '/job.json';
  const TYPES = ['Residential', 'Industrial', 'Commercial', 'Temp Works', 'Civil', 'Survey Report'];
  const SUPPLIERS = 'Shared/suppliers.json';

  // ----- the job list -----
  function layoutOf(type) {
    const t = lower(type);
    if (/survey|report|inspection/.test(t)) return 'report';
    if (/temp/.test(t)) return 'tw';
    return 'design';
  }
  const PC_RE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
  const postcodeOf = t => { const m = PC_RE.exec(String(t || '').toUpperCase()); return m ? m[1] + ' ' + m[2] : ''; };

  // Column letters: 0 -> A, 27 -> AB.
  function colLetter(i) { let x = '', n = i + 1; while (n > 0) { const m = (n - 1) % 26; x = String.fromCharCode(65 + m) + x; n = Math.floor((n - 1) / 26); } return x; }
  // "'Project List'!B3:AC3500" -> { row: 3, col: 1 } (where the values start on the sheet)
  function originOf(address) {
    const m = /!\$?([A-Z]+)\$?(\d+)/i.exec(String(address || ''));
    if (!m) return { row: 1, col: 0 };
    let col = 0; for (const ch of m[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
    return { row: Number(m[2]), col: col - 1 };
  }
  // Project List values -> [{ code, name, status, type, layout, director, client, postcode, created, row, typeCell, codeCell }] (live ones,
  // or those whose status passes the test given)
  // origin: where the values start on the sheet, for the cell addresses.
  function parseJobs(values, origin, wanted) {
    const o = origin || { row: 1, col: 0 };
    values = values || [];
    let h = -1;
    for (let i = 0; i < Math.min(values.length, 15); i++) if ((values[i] || []).some(v => /^job no/i.test(s(v)))) { h = i; break; }
    if (h < 0) return [];
    const hd = values[h];
    const col = re => hd.findIndex(v => re.test(s(v)));
    const c = { code: col(/^job no/i), name: col(/^project name/i), status: col(/^status$/i), type: col(/^project type$/i), dir: col(/^project director$/i), client: col(/^client$/i), pc: col(/^post ?code$/i), created: col(/^date created$/i) };
    const at = (r, k) => c[k] < 0 ? '' : r[c[k]];
    const out = [], seen = new Set();
    for (let i = h + 1; i < values.length; i++) {
      const r = values[i], code = jobCode(at(r, 'code')), name = s(at(r, 'name'));
      if (!code || !name || seen.has(code) || !(wanted || isLive)(at(r, 'status'))) continue;
      seen.add(code);
      const cr = at(r, 'created'), type = s(at(r, 'type'));
      out.push({ code, name, status: s(at(r, 'status')), type, layout: layoutOf(type), director: s(at(r, 'dir')), client: s(at(r, 'client')),
        postcode: postcodeOf(at(r, 'pc')) || postcodeOf(name), created: typeof cr === 'number' && cr > 30000 ? isoOfSerial(cr) : '',
        row: o.row + i, codeCell: colLetter(o.col + c.code) + (o.row + i), typeCell: c.type < 0 ? '' : colLetter(o.col + c.type) + (o.row + i) });
    }
    return out;
  }

  // Year folder listings -> Map code -> { name, id, driveId, webUrl, year }. The newest year wins.
  function jobFolders(byYear) {
    const out = new Map();
    for (const { year, items } of [...(byYear || [])].sort((a, b) => a.year - b.year)) {
      for (const f of items || []) {
        if (!f.folder || /^PMX/i.test(f.name)) continue;
        const code = jobCode(f.name);
        if (code) out.set(code, { name: f.name, id: f.id, driveId: (f.parentReference && f.parentReference.driveId) || '', webUrl: f.webUrl || '', year });
      }
    }
    return out;
  }

  // ----- reading names -----
  // The date a folder or file name starts with: "2026-07-24-Malci", "260527 - DS site visit", "20260122 -Site".
  function dateOf(name) {
    const t = s(name);
    let m = /^(20\d\d)[-._ ]?(\d\d)[-._ ]?(\d\d)(?!\d)/.exec(t);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) return m[1] + '-' + m[2] + '-' + m[3];
    m = /^(\d\d)(\d\d)(\d\d)(?!\d)/.exec(t);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) return '20' + m[1] + '-' + m[2] + '-' + m[3];
    return '';
  }
  // A drawing's or document's revision: "S001 C03" -> C03, "Rev.A" -> A, "RevB" -> B, "P01" -> P01, "Issue 9" -> Issue 9, "Rev -" -> -.
  function revOf(name) {
    const t = s(name).replace(/\.[a-z0-9]{2,4}$/i, '');
    let m = /(?:^|[^a-z])rev(?:ision)?[ ._]*(-|[A-Z]\d{0,2}|\d{1,2})(?=$|[\s_)\]-])/i.exec(t);
    if (m) return m[1].toUpperCase();
    m = /\bissue[ ._-]*(\d{1,3})\b/i.exec(t);
    if (m) return 'Issue ' + m[1];
    m = /(?:^|[\s_-])([CPT]\d{1,2})(?=$|[\s_)(.-])/.exec(t);
    if (m) return m[1];
    return '';
  }
  // A drawing number in a file name: "QPM-DR-S-100", "PM2789-26_S001 C03" -> S001, "A-100".
  function drawingNo(name) {
    const t = s(name);
    let m = /(?:^|[^A-Za-z0-9])(QPM-DR-[A-Z]-?[A-Z]?\d{2,4})(?!\d)/i.exec(t);
    if (m) return m[1].toUpperCase();
    // ISO 19650 names: "11RAVEN-QPM-SC-A00-DP-C-0950_P02_..." -> QPM-SC-A00-DP-C-0950
    m = /(?:^|[^A-Za-z0-9])(QPM(?:-[A-Z0-9]+){2,7})(?=[-_][PTC]\d{2}(?:\D|$))/i.exec(t);
    if (m) return m[1].toUpperCase();
    m = /(?:^|[\s_])([A-Z]{1,2}-?\d{3,4})(?=$|[\s_.-])/.exec(t.replace(/^PM\d+-\d\d_?/i, ' '));
    return m ? m[1] : '';
  }
  // Order of revisions: preliminary P01 < tender T01 < construction C01; plain letters A < B; numbers.
  function revRank(rev) {
    const m = /^([PTC])(\d+)$/i.exec(rev || '');
    if (m) return { P: 1000, T: 2000, C: 3000 }[m[1].toUpperCase()] + Number(m[2]);
    if (/^[A-Z]$/i.test(rev || '')) return 100 + rev.toUpperCase().charCodeAt(0);
    if (/^\d+$/.test(rev || '')) return 10 + Number(rev);
    return 0;
  }
  const isSuperseded = name => /supersed/i.test(name);
  const isArch = name => /archit|\barch\b|planning|layout|\bga\b|design (team|pack)/i.test(name);
  const byNewest = (a, b) => (b.date || b.modified || '').localeCompare(a.date || a.modified || '');

  // A Graph item -> what the page uses.
  function itemOf(x) {
    return { id: x.id, name: x.name, folder: !!x.folder, count: x.folder ? x.folder.childCount || 0 : 0, size: x.size || 0, webUrl: x.webUrl || '',
      modified: s(x.lastModifiedDateTime), by: s(x.lastModifiedBy && x.lastModifiedBy.user && x.lastModifiedBy.user.displayName),
      driveId: (x.parentReference && x.parentReference.driveId) || '', date: dateOf(x.name) || s(x.lastModifiedDateTime).slice(0, 10) };
  }

  // The job folder's top level -> which subfolder is which.
  const SLOTS = { admin: /^1\.?\s*admin/i, incoming: /^2\.?\s*incoming/i, outgoing: /^3\.?\s*outgoing/i, calcs: /^4\.?\s*calc/i, drawings: /^5\.?\s*drawing/i,
    reports: /^6\.?\s*report/i, cdm: /^7\.?\s*cdm/i, photos: /^8\.?\s*photo/i, emails: /^9\.?\s*e-?mail/i, misc: /^10\.?\s*misc/i, rfis: /^11\.?\s*rfi/i };
  function slotsOf(items) {
    const out = {};
    for (const x of items || []) if (x.folder) for (const k in SLOTS) if (!out[k] && SLOTS[k].test(s(x.name))) out[k] = x;
    return out;
  }

  // Permits in 7. CDM: files "..._PERMIT TO LOAD_004_2nd floor RMD supports.pdf" and photo folders
  // "Photo Permit 002". A photo folder with no permit of its number is waiting to be signed.
  function permitsOf(items) {
    const permits = [], photos = [];
    for (const x of items || []) {
      const n = s(x.name);
      if (x.folder) {
        const m = /photos?\s*permit[\s_-]*(\d{1,3})/i.exec(n);
        if (m) photos.push({ no: m[1].padStart(3, '0'), name: n, webUrl: x.webUrl, date: x.date, modified: x.modified, count: x.count });
        continue;
      }
      if (!/\.pdf$/i.test(n)) continue;
      const m = /permit\s*to\s*(un)?load/i.exec(n);
      if (!m) continue;
      const after = n.slice(m.index + m[0].length).replace(/\.pdf$/i, '');
      const num = /(?:^|[\s_-])(\d{1,3})(?=$|[\s_-])/.exec(after);
      // A permit without a number and without the job number is the blank form.
      if (!num && !/^PM\d/i.test(n)) continue;
      const title = s(after.replace(num ? num[0] : '', ' ').replace(/\((reduced|compressed)[^)]*\)|\bcopy\b|reduced file size/ig, ' ').replace(/_+/g, ' ').replace(/[()]/g, ' ').replace(/^[\s-]+|[\s-]+$/g, ''));
      const p = { kind: m[1] ? 'unload' : 'load', no: num ? num[1].padStart(3, '0') : '', title, name: n, webUrl: x.webUrl, date: x.date, modified: x.modified };
      // Copies and smaller versions of the same permit count once; the plainest name is kept.
      // OneDrive's conflict copies add the computer's name: '..._Demolition-DS-Laptop.pdf'.
      const twin = permits.find(q => q.kind === p.kind && q.no === p.no && (q.title === p.title || (q.title && p.title.startsWith(q.title + '-')) || (p.title && q.title.startsWith(p.title + '-'))));
      if (twin) { if (n.length < twin.name.length) Object.assign(twin, p); continue; }
      permits.push(p);
    }
    const signed = new Set(permits.map(p => p.no).filter(Boolean));
    const waiting = photos.filter(p => !signed.has(p.no));
    return { permits: permits.sort((a, b) => a.no.localeCompare(b.no) || byNewest(a, b)), photos: photos.sort((a, b) => a.no.localeCompare(b.no)), waiting };
  }

  // Inspection reports in 6. Reports (and issued PDFs in 3. Outgoing).
  function reportsOf(items) {
    const docs = (items || []).filter(x => !x.folder && /\.(docx?|pdf)$/i.test(x.name) && /report/i.test(x.name));
    // Issued: a PDF that is not a draft, or any file named "ISSUED". A Word file is still open when
    // it was changed more than a day after the newest issued one; only the newest open one counts.
    const when = x => x.modified || x.date || '';
    const issued = docs.filter(x => (/\.pdf$/i.test(x.name) && !/draft|markup/i.test(x.name)) || /(^|[^a-z])issued([^a-z]|$)/i.test(x.name)).sort((a, b) => when(b).localeCompare(when(a)));
    const drafts = docs.filter(x => /\.docx?$/i.test(x.name) && !issued.includes(x)).sort((a, b) => when(b).localeCompare(when(a)));
    const lastIssued = issued[0] ? when(issued[0]) : '';
    const dayAfter = t => t ? new Date(Date.parse(t.length === 10 ? t + 'T00:00:00Z' : t) + DAY).toISOString() : '';
    const open = drafts.filter(d => !lastIssued || when(d) > dayAfter(lastIssued)).slice(0, 1);
    return { drafts, issued, open };
  }

  // Everything read for one job -> what the page shows.
  //   lists: { root, incoming, outgoing, calcs, drawings, pdfs, reports, cdm, photos, rfis, admin, corr } (itemOf lists)
  //   sets: { incoming: [items of the newest incoming set], outgoing: [items of the newest issue] }
  function summarise(lists, sets) {
    const L = k => (lists && lists[k]) || [];
    const incoming = L('incoming').filter(x => x.folder).sort(byNewest);
    const incomingLoose = L('incoming').filter(x => !x.folder);
    const outgoing = L('outgoing').filter(x => x.folder).sort(byNewest);
    const outgoingLoose = L('outgoing').filter(x => !x.folder);
    const latestArch = incoming.find(x => isArch(x.name)) || null;
    const calcs = L('calcs').filter(x => !x.folder && !isSuperseded(x.name) && !/^~|\.~|\.tmp$|\.bak$/i.test(x.name)).sort((a, b) => b.modified.localeCompare(a.modified));
    // One line per drawing number, at its highest revision (older ones are often left beside it).
    const best = new Map();
    for (const x of L('pdfs')) {
      if (x.folder || !/\.pdf$/i.test(x.name) || isSuperseded(x.name) || /mark-?up|comments?/i.test(x.name)) continue;
      const d = Object.assign({}, x, { no: drawingNo(x.name), rev: revOf(x.name) });
      const k = d.no || d.name;
      const had = best.get(k);
      if (!had || revRank(d.rev) > revRank(had.rev) || (revRank(d.rev) === revRank(had.rev) && d.modified > had.modified)) best.set(k, d);
    }
    const drawings = [...best.values()].sort((a, b) => (a.no || a.name).localeCompare(b.no || b.name, 'en', { numeric: true }));
    const visits = L('photos').filter(x => x.folder).sort(byNewest);
    const reports = reportsOf(L('reports').concat(outgoingLoose).concat((sets && sets.outgoing) || []));
    const cdm = permitsOf(L('cdm'));
    const files = [];
    for (const k of ['incoming', 'outgoing', 'calcs', 'pdfs', 'reports', 'cdm', 'photos', 'rfis', 'corr']) for (const x of L(k)) if (!x.folder) files.push(Object.assign({ where: k }, x));
    for (const x of (sets && sets.incoming) || []) if (!x.folder) files.push(Object.assign({ where: 'incoming' }, x));
    for (const x of (sets && sets.outgoing) || []) if (!x.folder) files.push(Object.assign({ where: 'outgoing' }, x));
    const seen = new Set();
    const recent = files.filter(x => x.modified && !seen.has(x.id) && seen.add(x.id)).sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, 10);
    const newest = arr => arr.reduce((m, x) => (x.date > m ? x.date : m), '');
    return {
      incoming: incoming.slice(0, 6), incomingLoose: incomingLoose.length, latestIn: incoming[0] || null, latestArch,
      latestInSet: ((sets && sets.incoming) || []).filter(x => !x.folder).map(x => Object.assign({}, x, { rev: revOf(x.name) })),
      outgoing: outgoing.slice(0, 6), latestOut: outgoing[0] || null,
      latestOutSet: ((sets && sets.outgoing) || []).filter(x => !x.folder).map(x => Object.assign({}, x, { rev: revOf(x.name) })),
      calcs: calcs.slice(0, 8), drawings, visits: visits.slice(0, 6), reports, cdm,
      rfis: L('rfis').sort(byNewest).slice(0, 6),
      folders: L('root').filter(x => x.folder).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })),
      recent,
      design: L('dash').some(x => !x.folder && x.name === 'design.json'),
      dates: { in: newest(incoming), out: newest(outgoing.concat(outgoingLoose)), calcs: calcs.length ? calcs[0].modified.slice(0, 10) : '', visit: visits[0] ? visits[0].date : '' }
    };
  }

  // ----- emails -----
  const SKIP_SENDER = /(no-?reply|do-?not-?reply|newsletter|notification|mailer-daemon|postmaster|marketing|linkedin|microsoft|quickbooks|intuit)/i;
  const clean = subj => s(subj).replace(/^\s*((re|fw|fwd|aw)\s*:\s*)+/i, '');
  // "95 Lansdowne Road, London" -> "95 lansdowne": what a subject usually says.
  function placeKey(name) {
    const m = /\b(\d+[a-z]?)\s*,?\s+([a-z][a-z']{3,})/i.exec(String(name || '').replace(/^(flat|unit|apartment|plot)\s+\w+,?\s*/i, ''));
    return m ? lower(m[1] + ' ' + m[2]) : '';
  }
  // messages: Graph messages; jobs: parseJobs() rows; home: Quorum's mail domain(s); me: the person's address(es).
  // -> Map code -> [{ conversationId, subject, count, last: { from, fromName, at, outside }, first, waiting, webLink }] newest first
  function matchEmails(messages, jobs, home, me) {
    const homes = [].concat(home || 'qapm.com').map(lower).filter(Boolean);
    const mine = new Set([].concat(me || []).map(lower).filter(Boolean));
    const ours = a => homes.some(h => a.endsWith('@' + h));
    const byCode = new Map(jobs.map(j => [j.code, j]));
    const byPc = new Map();
    for (const j of jobs) if (j.postcode) { const k = j.postcode.replace(' ', ''); if (!byPc.has(k)) byPc.set(k, []); byPc.get(k).push(j); }
    const byPlace = new Map();
    for (const j of jobs) { const k = placeKey(j.name); if (k) { if (!byPlace.has(k)) byPlace.set(k, []); byPlace.get(k).push(j); } }
    const which = (subject, preview) => {
      const t = subject + ' ' + preview;
      for (const m of t.matchAll(/\bPM[\s-]?(\d{3,5})\b/gi)) if (byCode.has('PM' + m[1])) return 'PM' + m[1];
      const pc = postcodeOf(subject) || postcodeOf(preview.slice(0, 600));
      if (pc) {
        const c = byPc.get(pc.replace(' ', '')) || [];
        if (c.length === 1) return c[0].code;
        if (c.length > 1) { const hit = c.find(j => { const k = placeKey(j.name); return k && lower(t).includes(k); }); if (hit) return hit.code; }
      }
      const lt = lower(subject);
      for (const [k, js] of byPlace) if (js.length === 1 && new RegExp('(^|\\W)' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\W|$)').test(lt)) return js[0].code;
      return '';
    };
    const conv = new Map();
    for (const m of messages || []) {
      if (m.isDraft) continue;
      const from = lower(m.from && m.from.emailAddress && m.from.emailAddress.address);
      const subject = s(m.subject), preview = s(m.bodyPreview);
      const key = m.conversationId || lower(clean(subject));
      const at = s(m.receivedDateTime || m.sentDateTime);
      let c = conv.get(key);
      if (!c) { c = { conversationId: key, subject: clean(subject), msgs: [], code: '' }; conv.set(key, c); }
      // Sent Items give our own address as an Exchange name (/O=EXCHANGELABS/...), not an email address.
      c.msgs.push({ sent: !!m.sent || (!!from && !from.includes('@')), from, fromName: s(m.from && m.from.emailAddress && m.from.emailAddress.name), at, webLink: m.webLink || '', id: m.id });
      if (!c.code) c.code = which(subject, preview);
    }
    const out = new Map();
    for (const c of conv.values()) {
      if (!c.code) continue;
      c.msgs.sort((a, b) => a.at.localeCompare(b.at));
      const last = c.msgs[c.msgs.length - 1];
      const outside = !last.sent && !!last.from && !ours(last.from) && !mine.has(last.from);
      const t = { conversationId: c.conversationId, subject: c.subject, count: c.msgs.length, first: c.msgs[0].at,
        last: { from: last.from, fromName: last.fromName, at: last.at, outside }, waiting: outside && !SKIP_SENDER.test(last.from), webLink: last.webLink, id: last.id };
      if (!out.has(c.code)) out.set(c.code, []);
      out.get(c.code).push(t);
    }
    for (const list of out.values()) list.sort((a, b) => b.last.at.localeCompare(a.last.at));
    return out;
  }

  // ----- investigations -----
  const INV_TYPES = ['CCTV drain survey', 'Trial pits / foundation exposure', 'Intrusive opening-up', 'Boreholes & soil testing', 'Arboricultural (tree) survey',
    'Timber decay / damp survey', 'Measured / topographical survey', 'Crack monitoring', 'Asbestos survey', 'Other'];
  // In order. "not-needed" sits outside the line.
  const INV_STEPS = [
    { key: 'recommended', label: 'Recommended' }, { key: 'requested', label: 'Quote requested' }, { key: 'quoted', label: 'Quote received' },
    { key: 'approved', label: 'Client approved' }, { key: 'booked', label: 'Booked' }, { key: 'done', label: 'Results in' }
  ];
  const stepIndex = st => INV_STEPS.findIndex(x => x.key === st);
  function newInvestigation(f, by, now) {
    const at = now.toISOString().slice(0, 10);
    return { id: 'i' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), type: s(f.type) || 'Other', why: s(f.why), supplier: s(f.supplier),
      status: f.status && (stepIndex(f.status) >= 0 || f.status === 'not-needed') ? f.status : 'recommended', dates: { [f.status || 'recommended']: at }, quote: s(f.quote), notes: s(f.notes), by, at };
  }
  // Moves an investigation to a status, dating the step.
  function setStatus(inv, status, now) {
    const at = now.toISOString().slice(0, 10);
    return Object.assign({}, inv, { status, dates: Object.assign({}, inv.dates, { [status]: (inv.dates && inv.dates[status]) || at }) });
  }

  // ----- actions -----
  const daysBetween = (a, b) => Math.max(0, Math.floor((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY));
  // One job -> its open actions: [{ key, kind, level ('red'|'amb'|'blue'|'grey'), title, detail, since, href }]
  // job: parseJobs() row; sum: summarise(); threads: matchEmails() list; state: job.json; today: 'YYYY-MM-DD'
  function actionsFor(job, sum, threads, state, today) {
    const done = (state && state.done) || {};
    const out = [];
    const add = a => { if (!done[a.key]) out.push(Object.assign({ code: job.code }, a)); };
    for (const t of threads || []) {
      if (!t.waiting) continue;
      const d = daysBetween(t.last.at, today);
      add({ key: 'mail:' + t.conversationId, kind: 'email', level: d >= 3 ? 'red' : 'amb', title: 'Email from ' + (t.last.fromName || t.last.from) + ' not answered', detail: t.subject, since: t.last.at.slice(0, 10), href: t.webLink });
    }
    if (sum) {
      const ourLast = [sum.dates.out, sum.dates.calcs].sort().pop() || '';
      if (sum.latestIn && sum.latestIn.date && sum.latestIn.date > ourLast && daysBetween(sum.latestIn.date, today) <= 60) {
        add({ key: 'in:' + sum.latestIn.name, kind: 'incoming', level: 'amb', title: 'New information received since our last issue', detail: sum.latestIn.name + (sum.latestIn.count ? ' · ' + sum.latestIn.count + ' files' : ''), since: sum.latestIn.date, href: sum.latestIn.webUrl });
      }
      if (job.layout === 'report') {
        const started = job.created || '';
        if (!sum.visits.length) {
          if (started && daysBetween(started, today) >= 3) add({ key: 'visit', kind: 'visit', level: daysBetween(started, today) >= 7 ? 'red' : 'amb', title: 'No site visit recorded', detail: 'No dated folder in 8. Photos yet', since: started });
        } else if (!sum.reports.drafts.length && !sum.reports.issued.length) {
          add({ key: 'draft:' + sum.visits[0].name, kind: 'report', level: daysBetween(sum.visits[0].date, today) >= 5 ? 'red' : 'amb', title: 'Site visited, report not started', detail: sum.visits[0].name, since: sum.visits[0].date });
        }
        for (const d of sum.reports.open) add({ key: 'issue:' + d.name, kind: 'report', level: 'blue', title: 'Report drafted, not issued', detail: d.name, since: d.modified.slice(0, 10), href: d.webUrl });
      }
      if (job.layout === 'tw' || sum.cdm.permits.length || sum.cdm.photos.length) {
        for (const p of sum.cdm.waiting) add({ key: 'permit:' + p.no, kind: 'permit', level: 'red', title: 'Contractor photos for permit ' + p.no + ' — permit not signed', detail: p.name + (p.count ? ' · ' + p.count + ' photos' : ''), since: p.date, href: p.webUrl });
      }
    }
    for (const inv of (state && state.investigations) || []) {
      const since = (inv.dates && inv.dates[inv.status]) || inv.at || today;
      if (inv.status === 'recommended') add({ key: 'inv:' + inv.id + ':recommended', kind: 'investigation', level: 'amb', title: inv.type + ' recommended — not requested', detail: inv.why, since, inv: inv.id });
      else if (inv.status === 'requested' && daysBetween(since, today) >= 5) add({ key: 'inv:' + inv.id + ':requested', kind: 'investigation', level: 'grey', title: inv.type + ' — no quote yet', detail: 'Requested from ' + (inv.supplier || 'supplier') + ' ' + daysBetween(since, today) + ' days ago', since, inv: inv.id });
      else if (inv.status === 'quoted' && daysBetween(since, today) >= 3) add({ key: 'inv:' + inv.id + ':quoted', kind: 'investigation', level: 'amb', title: inv.type + ' — quote waiting for client approval', detail: inv.quote || inv.supplier, since, inv: inv.id });
      else if (inv.status === 'booked' && inv.dates && inv.dates.booked && daysBetween(inv.dates.booked, today) >= 14) add({ key: 'inv:' + inv.id + ':booked', kind: 'investigation', level: 'grey', title: inv.type + ' — results not in yet', detail: inv.supplier, since, inv: inv.id });
    }
    const rank = { red: 0, amb: 1, blue: 2, grey: 3 };
    return out.sort((a, b) => rank[a.level] - rank[b.level] || (a.since || '').localeCompare(b.since || ''));
  }

  // Report jobs: where they stand. -> [{ label, done, now, detail }]
  function reportSteps(job, sum, state) {
    const inv = ((state && state.investigations) || []).filter(x => x.status !== 'not-needed');
    const invOpen = inv.filter(x => x.status !== 'done');
    const visited = sum && sum.visits[0];
    const drafted = sum && (sum.reports.drafts[0] || sum.reports.issued[0]);
    const issued = sum && sum.reports.issued[0];
    const steps = [
      { label: 'Instructed', done: true, detail: job.created ? 'Job created ' + job.created : '' },
      { label: 'Structure visited', done: !!visited, detail: visited ? visited.name : 'No dated folder in 8. Photos yet' },
      { label: 'Further investigations', done: inv.length > 0 && !invOpen.length, detail: inv.length ? (invOpen.length ? invOpen.length + ' open of ' + inv.length : 'All ' + inv.length + ' done') : 'None recorded', optional: !inv.length },
      { label: 'Report drafted', done: !!drafted, detail: drafted ? drafted.name : 'No report in 6. Reports yet' },
      { label: 'Report issued', done: !!issued && !(sum && sum.reports.open.length), detail: sum && sum.reports.open.length ? 'A newer revision is drafted, not issued' + (issued ? ' (last issued: ' + issued.name + ')' : '') : issued ? issued.name : 'Not issued' }
    ];
    const i = steps.findIndex(x => !x.done && !x.optional);
    if (i >= 0) steps[i].now = true;
    return steps;
  }

  // ----- job.json -----
  const emptyState = () => ({ schema: 1, done: {}, investigations: [] });
  function cleanState(v) {
    const o = Object.assign(emptyState(), v && typeof v === 'object' ? v : {});
    if (!o.done || typeof o.done !== 'object') o.done = {};
    if (!Array.isArray(o.investigations)) o.investigations = [];
    return o;
  }

  // ----- request emails -----
  function requestEmail(job, folderName, inv, supplier, me) {
    const where = String(folderName || '').replace(/^PM[\dX-]+?(-\d\d)+_\s*/i, '') || job.name;
    const ref = (/^(PM\d+-\d\d)/i.exec(folderName || '') || [])[1] || job.code;
    const first = s(supplier.contact || '').split(' ')[0];
    return {
      subject: ref + ' ' + where + ' — request for quotation: ' + inv.type,
      body: [
        'Dear ' + (first || 'Sir or Madam') + ',', '',
        'Please could you provide a quotation for a ' + inv.type.toLowerCase() + ' at ' + where + '.', '',
        inv.why ? 'Why it is needed: ' + inv.why + '\n' : '',
        'Access is to be arranged with us; please let us know your earliest availability and how long the results usually take.', '',
        'Please quote our reference ' + ref + ' on your quotation.', '',
        'Kind regards,', s(me && me.name), 'Quorum Consulting Engineers'
      ].filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n')
    };
  }

  // ----- talking to Microsoft 365 -----
  // deps: { graph, config { owner, dataDrive }, ts (qprTimesheets api), now(), me { upn, name } }
  function create(deps) {
    const { graph, config } = deps;
    const drive = '/users/' + encodeURIComponent(config.owner) + '/drive';
    const byPath = p => drive + '/root:/' + enc(p);
    const SEL = '$select=id,name,folder,file,size,webUrl,lastModifiedDateTime,lastModifiedBy,parentReference&$top=999';
    const kidsOf = (driveId, id) => '/drives/' + driveId + '/items/' + id + '/children?' + SEL;
    const now = () => deps.now();
    let S = null;
    // The person's own addresses (aliases too) and the firm's mail domains, so a reply sent from
    // another Quorum address does not count as an email waiting for us.
    async function addresses() {
      const mine = [lower(deps.me.upn)], domains = [(lower(deps.me.upn).split('@')[1]) || 'qapm.com'];
      try {
        const u = await graph.get('/me?$select=mail,userPrincipalName,proxyAddresses');
        for (const a of [u.mail, u.userPrincipalName].concat((u.proxyAddresses || []).map(p => String(p).replace(/^smtp:/i, '')))) if (a && a.includes('@')) { mine.push(lower(a)); domains.push(lower(a).split('@')[1]); }
      } catch (e) { /* fall back to the sign-in address */ }
      try {
        const o = await graph.get('/organization?$select=verifiedDomains');
        for (const org of o.value || []) for (const d of org.verifiedDomains || []) if (d.name && !/onmicrosoft\.com$/i.test(d.name)) domains.push(lower(d.name));
      } catch (e) { /* not allowed: own domains are enough */ }
      return { mine: [...new Set(mine)], domains: [...new Set(domains)] };
    }

    async function children(path) {
      try { return await graph.all(byPath(path) + ':/children?$select=id,name,folder,webUrl,parentReference&$top=999'); }
      catch (e) { if (e.status === 404) return []; throw e; }
    }

    // The Master Job List: its address is left in Timesheets/Shared/joblist.json by a manager.
    async function masterAddress() {
      const r = await deps.ts.readJson('Shared/joblist.json');
      if (r && r.value && r.value.master) return r.value.master;
      throw new Error('The Master Job List has not been found yet. A manager (Dmitry, Joel or Katie) needs to open the New PR page once.');
    }
    // One Excel session on the Master Job List. save: false only reads.
    async function withBook(master, save, job) {
      const base = '/drives/' + master.driveId + '/items/' + master.itemId + '/workbook';
      const ses = await graph.call('POST', base + '/createSession', { persistChanges: !!save });
      const head = { 'workbook-session-id': ses.id };
      const sheet = name => base + "/worksheets('" + encodeURIComponent(String(name).replace(/'/g, "''")) + "')";
      try {
        return await job({
          used: async name => { const r = await graph.call('GET', sheet(name) + '/usedRange(valuesOnly=true)?$select=values,address', undefined, undefined, head); return { values: r.values || [], origin: originOf(r.address) }; },
          read: async (name, address) => (await graph.call('GET', sheet(name) + "/range(address='" + address + "')?$select=values", undefined, undefined, head)).values || [],
          write: (name, address, value) => graph.call('PATCH', sheet(name) + "/range(address='" + address + "')", { values: [[value]] }, undefined, head)
        });
      } finally { graph.call('POST', base + '/closeSession', {}, undefined, head).catch(() => {}); }
    }
    // The Project List, and the project types listed under the People table on List Data (as the New PR page reads them).
    async function readProjectList(master) {
      return withBook(master, false, async wb => {
        const list = await wb.used('Project List');
        let types = [];
        try { types = (await wb.read('List Data', 'B19:B33')).map(r => s(r[0])).filter(n => n && !/^abc/i.test(n) && !/-/.test(n)); } catch (e) { /* keep the usual ones */ }
        return { values: list.values, origin: list.origin, types: types.length ? types : TYPES };
      });
    }
    // Who may change a job's Project type: the masters and the people they chose on the New PR page.
    async function mayEdit(setup) {
      if (setup.manager) return true;
      const r = await deps.ts.readJson('Shared/newpr-access.json');
      return !!(r && r.value && (r.value.people || []).map(lower).includes(lower(deps.me.upn)));
    }

    // Emails of the last `days` days, Inbox and Sent, as one list.
    async function mail(days) {
      const from = new Date(now().getTime() - (days || 45) * DAY).toISOString().slice(0, 19) + 'Z';
      const sel = '$select=id,subject,from,receivedDateTime,sentDateTime,bodyPreview,conversationId,webLink,isDraft&$top=100';
      const get = async (folder, field) => {
        const out = [];
        let url = '/me/mailFolders/' + folder + '/messages?$filter=' + encodeURIComponent(field + ' ge ' + from) + '&' + sel + '&$orderby=' + field + ' desc';
        while (url && out.length < 1500) { const r = await graph.get(url); out.push(...(r.value || [])); url = r['@odata.nextLink'] || ''; }
        return out;
      };
      const [inbox, sent] = await Promise.all([get('inbox', 'receivedDateTime'), get('sentitems', 'sentDateTime').catch(() => [])]);
      return inbox.concat(sent.map(m => Object.assign({}, m, { sent: true })));
    }

    // Fee and spend, with the same rule as Project finance: a master (who can open Timesheets/Admin)
    // reads every project; everyone else reads their own copy, which holds only the projects they
    // direct and those a master gave them under Access on Project finance. Everyone sees every job;
    // only the figures are limited. -> { map: code -> totals, all: true for a master }
    async function finance() {
      const F = deps.finance;
      if (!F) return { map: new Map(), all: false };
      try {
        const api = F.create({ graph, ts: deps.ts, now: deps.now, config, me: deps.me.upn });
        const full = await api.load();
        const cache = full || (await api.loadMine(deps.me.upn));
        return { map: new Map(F.totals(cache).map(t => [t.code, t])), all: !!full };
      } catch (e) { return { map: new Map(), all: false }; }
    }

    // The list of live jobs, their folders, emails and fee used.
    async function load(progress) {
      const say = progress || (() => {});
      say('Reading the Project List…');
      const setup = await deps.ts.setup();
      const master = await masterAddress();
      const y = now().getFullYear();
      const [list, folders, msgs, money, suppliers, canEdit, pins] = await Promise.all([
        readProjectList(master),
        Promise.all([y, y - 1, y - 2, y - 3, y - 4].map(async year => ({ year, items: await children(yearFolder(year)) }))),
        mail(45).catch(e => { if (e.status === 403) return []; throw e; }),
        finance(),
        loadSuppliers(),
        mayEdit(setup).catch(() => false),
        loadPins()
      ]);
      const jobs = parseJobs(list.values, list.origin);
      const where = jobFolders(folders);
      const who = await addresses();
      const threads = matchEmails(msgs, jobs, who.domains, who.mine);
      for (const j of jobs) {
        j.folder = where.get(j.code) || null;
        j.threads = threads.get(j.code) || [];
        j.money = money.map.get(j.code) || null;
      }
      // Finished jobs: found by search and opened to look at. They take no part in emails, actions or counts.
      const live = new Set(jobs.map(j => j.code));
      const finished = parseJobs(list.values, list.origin, isFinished).filter(j => !live.has(j.code));
      for (const j of finished) Object.assign(j, { finished: true, folder: where.get(j.code) || null, threads: [], money: money.map.get(j.code) || null });
      S = { jobs, finished, manager: setup.manager, financeAll: money.all, canEdit, types: list.types, master, suppliers, pins, at: now().toISOString() };
      return S;
    }

    // Changes a job's Project type on the Project List (which picks its layout here). The job's row
    // is checked first, and looked for again when rows have moved since the list was read.
    async function setType(code, type) {
      const j = S && S.jobs.find(x => x.code === code);
      if (!j) throw new Error(code + ' is not a live job on the Project List.');
      if (!S.canEdit) throw new Error('Changing the project type is limited to Dmitry, Joel, Katie and the people they chose on the New PR page.');
      type = s(type);
      if (!type) throw new Error('Choose a project type.');
      await withBook(S.master, true, async wb => {
        let cell = j.typeCell;
        const here = cell ? await wb.read('Project List', j.codeCell) : [];
        if (!cell || jobCode((here[0] || [])[0]) !== code) {
          const list = await wb.used('Project List');
          const again = parseJobs(list.values, list.origin).find(x => x.code === code);
          if (!again || !again.typeCell) throw new Error(code + ' was not found on the Project List, or the list has no "Project Type" column.');
          Object.assign(j, { row: again.row, codeCell: again.codeCell, typeCell: again.typeCell });
          cell = again.typeCell;
        }
        await wb.write('Project List', cell, type);
      });
      j.type = type; j.layout = layoutOf(type);
      return j;
    }

    // The folders of many jobs. deep: also 5.1 PDFs, 1.1 correspondence and the newest incoming
    // and outgoing sets (for the job page; the all-jobs scan does without).
    async function scan(jobs, deep, progress) {
      const say = progress || (() => {});
      const withFolder = jobs.filter(j => j.folder);
      const out = new Map();
      // 1: each job's top level, and its job.json
      const r1 = await graph.batch(withFolder.flatMap(j => [
        { id: j.code + '|root', url: kidsOf(j.folder.driveId, j.folder.id) },
        { id: j.code + '|state', url: byPath(yearFolder(j.folder.year) + '/' + j.folder.name + '/' + STATE_FILE) }
      ]));
      const lists = new Map(), states = new Map();
      for (const j of withFolder) {
        const root = r1.get(j.code + '|root');
        lists.set(j.code, { root: ((root && root.status === 200 && root.body.value) || []).map(itemOf) });
        const st = r1.get(j.code + '|state');
        states.set(j.code, st && st.status === 200 ? { url: st.body['@microsoft.graph.downloadUrl'], tag: st.body.eTag } : null);
      }
      // 2: the subfolders that matter
      say('Reading the job folders…');
      const want = deep ? ['incoming', 'outgoing', 'calcs', 'drawings', 'reports', 'cdm', 'photos', 'rfis', 'admin'] : ['incoming', 'outgoing', 'calcs', 'reports', 'cdm', 'photos'];
      const q2 = [];
      for (const j of withFolder) {
        const slots = slotsOf(lists.get(j.code).root);
        lists.get(j.code).slots = slots;
        for (const k of want) if (slots[k]) q2.push({ id: j.code + '|' + k, url: kidsOf(slots[k].driveId, slots[k].id) });
      }
      const r2 = await graph.batch(q2);
      for (const j of withFolder) for (const k of want) { const r = r2.get(j.code + '|' + k); lists.get(j.code)[k] = ((r && r.status === 200 && r.body.value) || []).map(itemOf); }
      // job.json files
      await Promise.all(withFolder.map(async j => {
        const st = states.get(j.code);
        let value = emptyState(), tag = '';
        if (st && st.url) { try { value = cleanState(JSON.parse((await graph.text(st.url)).replace(/^﻿/, ''))); tag = st.tag || ''; } catch (e) { /* unreadable: start empty */ } }
        states.set(j.code, { value, tag });
      }));
      const sets = new Map();
      if (deep) {
        // 3: 5.1 PDFs, 1.1 correspondence, the newest incoming set and the newest issue
        const q3 = [];
        for (const j of withFolder) {
          const L = lists.get(j.code);
          const pdfs = (L.drawings || []).find(x => x.folder && /^5\.1|pdf/i.test(x.name));
          const corr = (L.admin || []).find(x => x.folder && /^1\.1|correspond/i.test(x.name));
          const inn = (L.incoming || []).filter(x => x.folder).sort(byNewest)[0];
          const outn = (L.outgoing || []).filter(x => x.folder).sort(byNewest)[0];
          if (pdfs) q3.push({ id: j.code + '|pdfs', url: kidsOf(pdfs.driveId, pdfs.id) });
          const dash = (L.admin || []).find(x => x.folder && /^1\.3/.test(x.name));
          if (dash) q3.push({ id: j.code + '|dash', url: kidsOf(dash.driveId, dash.id) });
          if (corr) q3.push({ id: j.code + '|corr', url: kidsOf(corr.driveId, corr.id) });
          if (inn) q3.push({ id: j.code + '|setin', url: kidsOf(inn.driveId, inn.id) });
          if (outn) q3.push({ id: j.code + '|setout', url: kidsOf(outn.driveId, outn.id) });
        }
        const r3 = q3.length ? await graph.batch(q3) : new Map();
        const got = id => { const r = r3.get(id); return ((r && r.status === 200 && r.body.value) || []).map(itemOf); };
        for (const j of withFolder) {
          lists.get(j.code).pdfs = got(j.code + '|pdfs');
          lists.get(j.code).corr = got(j.code + '|corr');
          lists.get(j.code).dash = got(j.code + '|dash');
          sets.set(j.code, { incoming: got(j.code + '|setin'), outgoing: got(j.code + '|setout') });
        }
      }
      for (const j of withFolder) out.set(j.code, { sum: summarise(lists.get(j.code), sets.get(j.code)), state: states.get(j.code).value, tag: states.get(j.code).tag, slots: lists.get(j.code).slots });
      return out;
    }

    // One job, everything the page shows.
    async function job(code) {
      const j = S && (S.jobs.find(x => x.code === code) || S.finished.find(x => x.code === code));
      if (!j) throw new Error(code + ' is not a live or completed job on the Project List.');
      if (!j.folder) return { job: j, sum: null, state: emptyState(), actions: j.finished ? [] : actionsFor(j, null, j.threads, null, today()) };
      const r = (await scan([j], true)).get(code);
      j.scanned = { sum: r.sum, state: r.state, at: now().toISOString() };
      return { job: j, sum: r.sum, state: r.state, tag: r.tag, slots: r.slots, actions: j.finished ? [] : actionsFor(j, r.sum, j.threads, r.state, today()) };
    }
    const today = () => now().toISOString().slice(0, 10);

    // Open actions of many jobs (the view with no job open). Scans in groups of 15 jobs.
    async function allActions(jobs, progress) {
      const say = progress || (() => {});
      const out = [];
      for (let i = 0; i < jobs.length; i += 15) {
        const part = jobs.slice(i, i + 15);
        say('Reading job folders ' + (i + 1) + '–' + Math.min(jobs.length, i + 15) + ' of ' + jobs.length + '…');
        const r = await scan(part, false);
        for (const j of part) {
          const x = r.get(j.code);
          if (x) j.scanned = { sum: x.sum, state: x.state, at: now().toISOString() };
          out.push(...actionsFor(j, x ? x.sum : null, j.threads, x ? x.state : null, today()));
        }
      }
      return out;
    }

    // Changes job.json: change(state) -> state. Tried again when someone saved meanwhile.
    async function saveState(code, change) {
      const j = S && S.jobs.find(x => x.code === code);
      if (!j || !j.folder) throw new Error('The job folder of ' + code + ' was not found.');
      const path = byPath(yearFolder(j.folder.year) + '/' + j.folder.name + '/' + STATE_FILE);
      for (let attempt = 0; attempt < 4; attempt++) {
        let cur = emptyState(), tag = '';
        try {
          const f = await graph.get(path);
          cur = cleanState(JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')));
          tag = f.eTag || '';
        } catch (e) { if (e.status !== 404) throw e; }
        const next = cleanState(change(JSON.parse(JSON.stringify(cur))));
        next.updated = now().toISOString(); next.by = deps.me.name;
        try { await graph.putText(path + ':/content', JSON.stringify(next, null, 2), tag || undefined); if (j.scanned) j.scanned.state = next; return next; }
        catch (e) { if (e.status !== 412 && e.status !== 409) throw e; }
      }
      throw new Error('Someone else keeps saving this job at the same moment. Try again.');
    }
    const markDone = (code, key, how) => saveState(code, st => { st.done[key] = { how: how || 'done', by: deps.me.name, at: now().toISOString() }; return st; });
    const undoDone = (code, key) => saveState(code, st => { delete st.done[key]; return st; });
    const addInvestigation = (code, f) => saveState(code, st => { st.investigations.push(newInvestigation(f, deps.me.name, now())); return st; });
    const updateInvestigation = (code, id, patch) => saveState(code, st => {
      st.investigations = st.investigations.map(x => {
        if (x.id !== id) return x;
        let y = patch.status && patch.status !== x.status ? setStatus(x, patch.status, now()) : x;
        const p = Object.assign({}, patch); delete p.status;
        return Object.assign({}, y, p);
      });
      return st;
    });
    const removeInvestigation = (code, id) => saveState(code, st => { st.investigations = st.investigations.filter(x => x.id !== id); return st; });

    // ----- pinned jobs -----
    // Each person's own pins, kept in their own OneDrive (Apps/Quorum Dashboard/live-pins.json) so
    // they are the same in the app, the browser and on the phone. Nobody else sees them.
    const PINS = '/me/drive/root:/' + enc('Apps/Quorum Dashboard/live-pins.json');
    const cleanPins = list => [...new Set((list || []).map(jobCode).filter(Boolean))];
    async function loadPins() {
      try {
        const f = await graph.get(PINS);
        const v = JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, ''));
        return cleanPins(v && v.pins);
      } catch (e) { return null; } // none saved yet (or unreadable): the page keeps what this browser has
    }
    async function savePins(list) {
      const pins = cleanPins(list);
      await graph.putText(PINS + ':/content', JSON.stringify({ schema: 1, pins, at: now().toISOString() }, null, 2));
      if (S) S.pins = pins;
      return pins;
    }

    // ----- suppliers -----
    // Timesheets/Shared/suppliers.json: { schema, suppliers: [{ id, name, contact, email, phone, types: [], notes }] }
    async function loadSuppliers() {
      const r = await deps.ts.readJson(SUPPLIERS);
      const list = (r && r.value && Array.isArray(r.value.suppliers)) ? r.value.suppliers : [];
      return list.map(x => ({ id: s(x.id) || 's' + Math.random().toString(36).slice(2, 8), name: s(x.name), contact: s(x.contact), email: lower(x.email), phone: s(x.phone), types: (x.types || []).map(s).filter(Boolean), notes: s(x.notes), used: Number(x.used) || 0 })).filter(x => x.name);
    }
    async function saveSuppliers(list) {
      if (!S || !S.manager) throw new Error('Only Dmitry, Joel and Katie can change the supplier list.');
      const clean = (list || []).map(x => ({ id: s(x.id) || 's' + Math.random().toString(36).slice(2, 8), name: s(x.name), contact: s(x.contact), email: lower(x.email), phone: s(x.phone), types: (x.types || []).map(s).filter(Boolean), notes: s(x.notes), used: Number(x.used) || 0 })).filter(x => x.name);
      await deps.ts.writeJson(SUPPLIERS, { schema: 1, suppliers: clean, by: deps.me.name, at: now().toISOString() });
      S.suppliers = clean;
      return clean;
    }

    // Drafts one request email per supplier in the person's Outlook Drafts, and marks the
    // investigation as requested. Returns [{ supplier, webLink }].
    async function requestQuotes(code, invId, supplierIds) {
      const j = S && S.jobs.find(x => x.code === code);
      const inv = j && j.scanned && j.scanned.state.investigations.find(x => x.id === invId);
      if (!inv) throw new Error('That investigation was not found. Refresh and try again.');
      const chosen = S.suppliers.filter(x => supplierIds.includes(x.id));
      if (!chosen.length) throw new Error('Choose at least one supplier.');
      const out = [];
      for (const sup of chosen) {
        const m = requestEmail(j, j.folder && j.folder.name, inv, sup, deps.me);
        const d = await graph.call('POST', '/me/messages', { subject: m.subject, body: { contentType: 'Text', content: m.body }, toRecipients: sup.email ? [{ emailAddress: { address: sup.email, name: sup.contact || sup.name } }] : [] });
        out.push({ supplier: sup.name, webLink: d && d.webLink });
      }
      await updateInvestigation(code, invId, { status: inv.status === 'recommended' ? 'requested' : inv.status, supplier: chosen.map(x => x.name).join(', ') });
      return out;
    }

    return { load, setType, savePins, job, allActions, markDone, undoDone, addInvestigation, updateInvestigation, removeInvestigation, loadSuppliers, saveSuppliers, requestQuotes, state: () => S };
  }

  return { create, parseJobs, layoutOf, jobFolders, dateOf, revOf, drawingNo, slotsOf, permitsOf, reportsOf, summarise, itemOf, placeKey, matchEmails, actionsFor, reportSteps,
    newInvestigation, setStatus, cleanState, requestEmail, isLive, isFinished, jobCode, colLetter, originOf, TYPES, INV_TYPES, INV_STEPS, STATE_FILE, SUPPLIERS };
});
