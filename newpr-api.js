// New PR and Won -> job: the data layer.
//
// New PR: a fee proposal folder is a copy of "PRXXX-26_BLANK FOLDER PLEASE COPY" in the year's
// Prospects folder, named "PR391-26_<address>, <postcode>", with a row on the Prospect register
// sheet of the Master Job List. Suggestions come from the person's own Inbox: emails from outside
// Quorum that look like an enquiry and do not match a PR that already exists.
//
// Clients: the client list stays where it has always been, column F of the List Data sheet of the
// Master Job List, so the spreadsheet and its reports keep working. Two columns are added beside it:
//   G "Found us through"   Crannull, ABC, Google, Word of mouth, ... (worked out from the name's
//                          prefix for existing clients: "Crannull-Example Builders" came through Crannull)
//   H "Contact emails"     addresses and domains seen on their enquiries, so the next email from
//                          them picks the right client by itself
//
// Won -> job: the PR folder is copied into the year folder as "PM2856-26_<same name>", the job's
// row on the Project List is filled in (the sheet has spare numbered rows waiting) and the PR's
// row on the Prospect register is marked converted, as people do by hand today.
//
// No browser objects are used here, so scripts/check.js can run it in Node with a fake Graph.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprNewPr = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const lower = s => String(s == null ? '' : s).trim().toLowerCase();
  const str = v => String(v == null ? '' : v).trim();
  const enc = p => String(p).split('/').map(encodeURIComponent).join('/');
  const yearFolder = y => String(y).slice(2) + '000 (' + y + ')';
  const yy = y => String(y).slice(2);
  // The number Excel stores for a date (as the timesheet week headings).
  const serial = d => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) + 25569;
  const serialOfIso = iso => (/^\d{4}-\d\d-\d\d$/.test(iso || '') ? Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000) + 25569 : null);

  const SHEETS = { register: 'Prospect register', list: 'Project List', data: 'List Data' };
  const BLANK_RE = /^PRXXX-\d\d_BLANK/i;
  const DASH = '1. Admin/1.3 Dashboard';
  const CORR = '1. Admin/1.1 Client correspondence';

  // ----- addresses and folder names -----
  const PC_RE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
  function postcodeOf(text) {
    const m = PC_RE.exec(String(text || '').toUpperCase());
    return m ? m[1] + ' ' + m[2] : '';
  }
  const STREET = '(road|street|lane|avenue|close|drive|gardens|grove|place|square|crescent|way|walk|terrace|hill|mews|rise|park|court|row|villas|vale|green|parade|gate|end)';
  // The address in a subject or a line of text: what comes before the postcode, from the house
  // number (or "Flat 3", "Unit 2") on. "REF EX401  12-14 Example Road London AB1 2CD" gives
  // { address: "12-14 Example Road, London", postcode: "AB1 2CD" }.
  function addressOf(text) {
    const t = String(text || '').replace(/\s+/g, ' ');
    const m = PC_RE.exec(t.toUpperCase());
    if (!m) return { address: '', postcode: '' };
    const before = t.slice(0, m.index).replace(/^\s*(re|fw|fwd)\s*:\s*/ig, '');
    const a = /(?:\b(?:flat|unit|apartment|apt|plot)\s+[\w]+,?\s+)?\b\d+[a-z]?(?:\s*[-–&]\s*\d+[a-z]?)?,?\s+[a-z][\s\S]*$/i.exec(before);
    let address = a ? a[0] : '';
    address = address.replace(/[\s,;:–-]+$/, '').trim();
    // "12-14 Example Road London" -> "12-14 Example Road, London"
    if (address && !address.includes(',')) address = address.replace(new RegExp('\\b' + STREET + '\\s+(?=[A-Z])', 'i'), '$1, ');
    return { address: address.slice(0, 90), postcode: m[1] + ' ' + m[2] };
  }
  // What OneDrive allows in a name, with the firm's spacing.
  function folderSafe(s) {
    return String(s || '').replace(/[\\/:*?"<>|#%]+/g, '-').replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').replace(/^[\s.,-]+|[\s.,-]+$/g, '');
  }
  // "PR391-26_12-14 Example Road, London, AB1 2CD". The postcode is left out only when there is none.
  function prFolderName(num, address, postcode) {
    const pc = postcodeOf(postcode) || str(postcode).toUpperCase();
    let a = folderSafe(address);
    if (pc && postcodeOf(a) === pc) a = folderSafe(a.slice(0, a.toUpperCase().lastIndexOf(pc.split(' ')[0])));
    return num + '_' + folderSafe([a, pc].filter(Boolean).join(', ')).slice(0, 150);
  }
  // The part after the number: "PR391-26_12-14 Example Road, London, AB1 2CD" -> "12-14 Example Road, London, AB1 2CD"
  const restOf = name => String(name || '').replace(/^P[RM][\dX-]+?(-\d\d)+_\s*/i, '');
  // The Project List keeps the address without the postcode, and the postcode in its own column.
  function jobNameParts(rest) {
    const pc = postcodeOf(rest);
    if (!pc) return { name: str(rest), postcode: '' };
    const i = rest.toUpperCase().lastIndexOf(pc.split(' ')[0]);
    // Anything after the postcode ("-Roof Design", "-Phase 2") stays with the name.
    const after = rest.slice(i + pc.replace(' ', '').length + (rest.toUpperCase().includes(pc) ? 1 : 0)).trim();
    return { name: (rest.slice(0, i).replace(/[\s,;-]+$/, '').trim() + (after ? (after[0] === '-' ? '' : ' ') + after : '')).trim(), postcode: pc };
  }

  // ----- numbers -----
  // The next PR number of the year, after the highest in the folder names and on the register.
  function nextPr(names, year) {
    let max = 0;
    const re = new RegExp('^PR(\\d{3,4})-' + yy(year) + '(?!\\d)', 'i');
    for (const n of names || []) { const m = re.exec(str(n)); if (m) max = Math.max(max, +m[1]); }
    return 'PR' + String(max + 1).padStart(3, '0') + '-' + yy(year);
  }
  // The next job number: after the highest PM folder of the year and the highest job on the
  // Project List that has a name. Its row is the spare row with that number when there is one.
  // listRows: values of columns B:D from row 1 (B = "PM2856", D = project name).
  function nextPm(folderNames, listRows) {
    let max = 0;
    for (const n of folderNames || []) { const m = /^PM(\d{3,5})-\d\d/i.exec(str(n)); if (m) max = Math.max(max, +m[1]); }
    let lastUsed = -1;
    (listRows || []).forEach((r, i) => {
      const m = /^PM(\d{3,5})$/i.exec(str(r[0]));
      if (m && str(r[2])) { max = Math.max(max, +m[1]); lastUsed = i; }
    });
    const code = 'PM' + (max + 1);
    let i = (listRows || []).findIndex(r => lower(r[0]) === lower(code) && !str(r[2]));
    let prefilled = i >= 0;
    if (i < 0) { i = (listRows || []).findIndex((r, j) => j > lastUsed && !str(r[0]) && !str(r[2])); if (i < 0) i = Math.max((listRows || []).length, lastUsed + 1); }
    return { code, row: i + 1, prefilled };
  }

  // ----- clients -----
  const SOURCES = ['Crannull', 'ABC', 'Google', 'Word of mouth', 'Returning client', 'Direct mail', 'Website', 'Architect or contractor referral', 'Other'];
  // Where a client came from, read from the way the list names them.
  function sourceOf(name) {
    const n = lower(name);
    if (/^cran+[eu]l+\b/.test(n)) return 'Crannull';
    if (/^abc\b/.test(n)) return 'ABC';
    if (/google/.test(n) && /individual/.test(n)) return 'Google';
    if (/word of mouth/.test(n)) return 'Word of mouth';
    if (/^returning client/.test(n)) return 'Returning client';
    if (/^direct mail/.test(n)) return 'Direct mail';
    return '';
  }
  // A client's name as the list writes it: those from Crannull and ABC carry their prefix.
  function clientName(base, source) {
    const b = str(base).replace(/^(cran+[eu]l+|abc)\s*(ltd)?\s*-\s*/i, '');
    if (source === 'Crannull') return 'Crannull-' + b;
    if (source === 'ABC') return 'ABC - ' + b;
    return b;
  }
  // A private person (no company) is recorded under how they found us, as the list does today.
  function individualName(source) {
    if (source === 'Google') return 'Individual Client- Google';
    if (source === 'Word of mouth' || !source) return 'Individual Client- Word of Mouth';
    if (source === 'Returning client') return 'Returning client';
    if (source === 'Direct mail') return 'Direct mail';
    return 'Individual Client- ' + source;
  }
  // List Data F:H from row `first` -> [{ name, source, stated, emails, row }]
  function parseClients(values, first) {
    const out = [];
    (values || []).forEach((r, i) => {
      const name = str(r[0]);
      if (!name || lower(name) === 'clients') return;
      const stated = str(r[1]);
      out.push({ name, source: stated || sourceOf(name), stated, emails: str(r[2]).split(/[;,\s]+/).map(lower).filter(Boolean), row: first + i });
    });
    return out;
  }
  const GENERIC = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|mac|aol|btinternet|btopenworld|sky|virginmedia|talktalk|protonmail|msn|ntlworld|blueyonder)\./i;
  const squash = s => lower(s).replace(/^(cran+[eu]l+|abc|individual client)\s*-?\s*/, '').replace(/\b(ltd|limited|llp|plc|uk|group|the|and|architects?|architecture|studio|design|designs|construction|consulting|associates|services|property|properties|developments?)\b/g, '').replace(/[^a-z0-9]/g, '');
  // The client an email is most likely from: one that has had email from this address or domain
  // before, then one named like the sender or their company's web address. home: our own domain, whose
  // people are never the client.
  function matchClient(clients, address, displayName, home) {
    const a = lower(address), dom = a.split('@')[1] || '';
    if (!a || (home && dom === lower(home))) return null;
    const exact = clients.find(c => c.emails.includes(a));
    if (exact) return exact;
    // A domain kept for two clients or more (an architect who passes on work) does not say which.
    const same = GENERIC.test(dom) ? [] : clients.filter(c => c.emails.includes(dom));
    if (same.length === 1) return same[0];
    const person = squash(displayName);
    if (person.length >= 6) { const c = clients.find(c => squash(c.name) === person); if (c) return c; }
    if (!dom || GENERIC.test(dom)) return null;
    // "examplearchitects.com" is "Example Architects", "smithjones.co.uk" is "Smith Jones".
    const label = dom.replace(/\.(co|org|ac|gov|ltd|plc)?\.?[a-z]{2,3}$/, '').split('.').pop().replace(/[^a-z0-9]/g, '');
    const whole = s => lower(s).replace(/^(cran+[eu]l+|abc|individual client)\s*-?\s*/, '').replace(/\b(ltd|limited|llp|plc|uk|the)\b/g, '').replace(/[^a-z0-9]/g, '');
    const base = squash(label);
    if (label.length < 4) return null;
    const hits = clients.filter(c => {
      const w = whole(c.name), n = squash(c.name);
      if (w.length >= 4 && w === label) return true;
      return n.length >= 4 && (n === base || (Math.min(n.length, base.length) >= 6 && (n.startsWith(base) || base.startsWith(n))));
    });
    // The shortest name: "Example" over a longer firm that only starts the same way.
    return hits.length ? hits.sort((x, y) => x.name.length - y.name.length)[0] : null;
  }
  // What to remember for a client from an email: the address for webmail senders, else the domain.
  function emailKey(address) {
    const a = lower(address), dom = a.split('@')[1] || '';
    return !dom ? '' : GENERIC.test(dom) ? a : dom;
  }

  // ----- suggestions from emails -----
  const SKIP_SENDER = /(no-?reply|do-?not-?reply|newsletter|notification|mailer-daemon|postmaster|marketing|news@|info@email|@email\.|@e\.|@news\.|@mail\.|linkedin|microsoft|quickbooks|intuit)/i;
  const ENQUIRY = /\b(quote|quotation|fee|proposal|structural|engineer|engineering|calc|calcs|calculations?|beam|steel|rsj|extension|loft|basement|survey|enquiry|inquiry|inspection|drawings|tender|rfq|underpin|subsidence|crack|party wall|temporary works|foundation|chimney|knock through|load bearing|wall removal)\b/ig;
  // A PR is there already when one has the same postcode and (if both say one) the same house number.
  function existingKey(name) {
    const rest = restOf(name), pc = postcodeOf(rest);
    if (!pc) return null;
    const num = (/\b(\d+[a-z]?)\b/i.exec(rest.slice(0, rest.toUpperCase().lastIndexOf(pc.split(' ')[0]))) || [])[1] || '';
    return { pc: pc.replace(' ', ''), num: lower(num), name };
  }
  function alreadyThere(keys, address, postcode) {
    const pc = postcodeOf(postcode).replace(' ', '');
    if (!pc) return null;
    const num = lower((/\b(\d+[a-z]?)\b/i.exec(address || '') || [])[1] || '');
    return keys.find(k => k.pc === pc && (!k.num || !num || k.num === num)) || null;
  }
  // Words that ask for a price: an email needs one of these (or a postcode and an engineering word).
  const ASKS = /\b(quote|quotation|quoting|fee proposal|fee for|your fee|fees for|price|pricing|enquiry|inquiry|rfq|tender|tendering|appoint|could you provide a fee|cost for)\b/i;
  // Not work: recruiters, alumni, accounts, mailings.
  const NOT_WORK = /\b(candidate|recruit\w*|vacanc\w*|cv attached|job (spec|opportunit\w*)|role\b.*\bsalary|webinar|newsletter|unsubscribe|alumni|pension|invoice|remittance|statement of account|payment (run|advice)|subscription|renewal|cpd|event|seminar)\b/i;
  // Words of a site name that say nothing on their own.
  const STOP = new Set(('road street lane avenue close drive court house park place square gardens garden hill green way walk terrace crescent grove mews row view rise ' +
    'london the and for with from flat flats unit units block phase project works structural survey design report building site centre center school hospital ' +
    'farm barn extension basement loft roof wall walls floor steel timber north south east west upper lower great little saint limited ltd quote enquiry fee proposal ' +
    'new beam beams repair repairs review revised calcs calc calculations drawings drawing inspection temporary cancelled surrey middlesex herts kent essex cardiff').split(' '));
  const words = s => lower(s).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => w.length >= 5 && !STOP.has(w) && !/\d/.test(w));
  // An email whose subject names an existing PR or job is about that one: "Example Court" -> "PM2801-26_Example Court ..."
  function nameIndex(names) {
    const by = new Map();
    for (const n of names || []) for (const w of new Set(words(restOf(n)))) { if (!by.has(w)) by.set(w, []); by.get(w).push(n); }
    return by;
  }
  function namedIn(index, subject) {
    for (const w of words(subject)) { const hit = index.get(w); if (hit && hit.length <= 3) return hit[hit.length - 1]; }
    return '';
  }
  // Our own office: its postcode is in every signature, so it is never a site.
  const OWN_PC = new Set(['CF35 5HZ']);
  const siteOf = text => { const w = addressOf(text); return OWN_PC.has(w.postcode) ? { address: '', postcode: '' } : w; };
  // A colleague passing on new work ("Yesterday I met with 2 future clients...", "can you advise PR numbers").
  const NEW_WORK = /\b(new (projects?|jobs?|enquir\w*|clients?|work)|future clients?|pr numbers?|fee proposals? (shortly|to follow|for))\b/i;
  const ENQUIRY1 = new RegExp(ENQUIRY.source, 'i');
  const looksLikePlace = s => /\d/.test(s) && new RegExp('\\b' + STREET + '\\b', 'i').test(s);
  // Several jobs in one email: the email's first bulleted or numbered list ("*Bakerlite Ltd ( formerly
  // Barry Plastics )  they want a report...", "1. 12 Example Road, London ...") when two or more of its
  // items read like a job. Each item: who it is for, where, and the item's text.
  // text -> [{ text, client, alias, address, postcode, place }] (two or more), or []
  function jobsOf(text) {
    const items = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      const m = /^\s*(?:[*•·▪●◦–-]|\(?\d{1,2}[.)])\s*(\S.{14,})$/.exec(line);
      if (m) { items.push(m[1].trim()); continue; }
      const l = line.trim();
      if (!l || !items.length) continue;
      // A wrapped item goes on in lower case; anything else ends the list.
      if (/^[a-z(]/.test(l) && items.length) { items[items.length - 1] += ' ' + l; continue; }
      if (items.length >= 2) break;
      items.length = 0;
    }
    const jobs = items.filter(t => ENQUIRY1.test(t) || siteOf(t).postcode || looksLikePlace(t)).map(t => {
      // The opening words name the job: up to a double space, a dash, "they", or the first engineering word.
      let head = t.split(/\s{2,}|\s[–-]\s|\.\s/)[0];
      const cut = /\s(they|who|want|wants|need|needs|require|requires)\b/i.exec(head) || ENQUIRY1.exec(head);
      if (cut && cut.index > 3) head = head.slice(0, cut.index);
      head = head.replace(/[\s,:;]+$/, '').trim();
      const where = siteOf(t);
      const alias = ((/\(\s*(?:formerly|previously|was|t\/a|trading as)?\s*([^)]+?)\s*\)/i.exec(head) || [])[1] || '').trim();
      const parts = head.replace(/\([^)]*\)/g, ' ').split(',').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
      let client = '', place = '';
      if (parts.length && looksLikePlace(parts[0])) place = parts.join(', ');
      else { client = parts[0] || ''; place = parts.slice(1).join(', '); }
      const address = where.address || (looksLikePlace(place) ? place.replace(new RegExp(',?\\s*' + (where.postcode || '#').replace(' ', '\\s*') + '$', 'i'), '') : '');
      return { text: t.slice(0, 400), client: client.slice(0, 80), alias, address, postcode: where.postcode, place };
    });
    return jobs.length >= 2 ? jobs : [];
  }
  // Who wrote the email that a colleague forwarded: the first "From:" (or "On ... wrote:") line in the
  // text that is not one of ours. -> { name, email } or null
  function forwardedFrom(text, home) {
    const re = /^[ \t>*]*(?:From:|On\b(?=.*\bwrote:))(.*)$/gim;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const mail = /[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/.exec(m[1]);
      if (!mail || lower(mail[0]).endsWith('@' + lower(home)) || SKIP_SENDER.test(mail[0])) continue;
      const name = m[1].slice(0, mail.index).replace(/^.*\d{1,2}[:.]\d\d(?:\s*[ap]m)?,?/i, '').replace(/mailto:|[<>[\]"*(]/gi, '').trim();
      return { name, email: lower(mail[0]) };
    }
    return null;
  }
  // Names on the list that stand for many people: never offered as the client an email is from.
  const SHARED = /^individual client|^returning client|^direct mail/i;
  const READ_MAX = 25, READ_DONE = 15, READ_TEXT = 12000;
  // The emails read in full: the newest 25 enquiries, and the newest 15 that have a PR already, since an
  // email can ask about two jobs when only one of them has its PR.
  const toRead = list => list.filter(s => !s.already).slice(0, READ_MAX).concat(list.filter(s => s.already).slice(0, READ_DONE));
  // What Claude is given to say which jobs an email asks about and for whom: each email once, whole.
  function enquiryItems(list, bodies) {
    const whole = new Map();
    for (const s of list || []) { const w = s.whole || s; if (!whole.has(w.id)) whole.set(w.id, w); }
    return toRead([...whole.values()]).map(s => ({ id: s.id, from: s.from, fromName: s.fromName, subject: s.subject, received: s.received,
      senderMatch: s.client ? s.client.name : '', text: str((bodies && bodies[s.id]) || s.preview).slice(0, READ_TEXT) }));
  }
  // Puts Claude's answer ({ onList, client, kind, contactEmail, confidence, reason }) on a suggestion.
  // A guess does not replace a client the sender's address already gave.
  function applyClient(s, a, clients) {
    if (!a || (!a.onList && !a.client)) return s;
    const usable = (clients || []).filter(c => !SHARED.test(c.name));
    const n = squash(a.client);
    const c = usable.find(x => lower(x.name) === lower(a.onList)) || usable.find(x => lower(x.name) === lower(a.client)) ||
      (a.kind !== 'person' && n.length >= 6 ? usable.find(x => squash(x.name) === n) : null) || null;
    if (a.confidence === 'low' && s.client && (!c || c.name !== s.client.name)) return s;
    return Object.assign(s, { client: c, clientName: c ? '' : a.client, individual: !c && a.kind === 'person', contact: lower(a.contactEmail), clientWhy: a.reason || '', clientSure: a.confidence });
  }
  // Puts Claude's answer for one email ({ id, jobs }) in the list of suggestions: one job stays one
  // suggestion, several become one each ("<email id>#<n>", as expandJobs), with its own client, address
  // and PR made already. One job where our own split saw several puts the email back together.
  function applyJobs(list, a, opts) {
    const group = list.filter(s => (s.emailId || s.id) === (a && a.id));
    const jobs = ((a && a.jobs) || []).filter(j => j.onList || j.client || j.address || j.postcode || j.title);
    if (!group.length) return false;
    if (!jobs.length) return true; // read, and nothing to add
    const existing = (opts && opts.existing) || [], keys = existing.map(existingKey).filter(Boolean), clients = opts && opts.clients;
    const place = j => { const pc = postcodeOf(j.postcode); return OWN_PC.has(pc) ? { address: '', postcode: '' } : { address: str(j.address), postcode: pc }; };
    // The same place in a folder name: by postcode, else (no postcode) by house number and street.
    const madeFor = w => {
      const k = alreadyThere(keys, w.address, w.postcode);
      if (k) return k.name;
      const street = lower(w.address.split(',')[0]).replace(/[^a-z0-9]+/g, ' ').trim();
      if (w.postcode || !/^\d+[a-z]? [a-z]/.test(street)) return '';
      return existing.find(n => (' ' + lower(restOf(n)).replace(/[^a-z0-9]+/g, ' ') + ' ').includes(' ' + street + ' ')) || '';
    };
    const base = group[0].whole || group[0];
    let now;
    if (jobs.length === 1) {
      const w = place(jobs[0]);
      if (!base.already && (w.postcode || (w.address && !base.postcode))) Object.assign(base, w, { already: madeFor(w) });
      now = [applyClient(base, jobs[0], clients)];
    } else {
      now = jobs.map((j, i) => {
        const w = place(j);
        return applyClient(Object.assign({}, base, w, { id: base.id + '#' + (i + 1), emailId: base.id, whole: base, part: i + 1, parts: jobs.length, job: j.title, preview: j.title,
          // A firm with no address given: its name is what the address is looked up by.
          jobClient: j.kind === 'company' && !w.address && !w.postcode ? j.client : '', alias: '', place: '', already: madeFor(w) }), j, clients);
      });
    }
    list.splice(list.indexOf(group[0]), 0, ...now.filter(s => !group.includes(s)));
    for (const s of group) if (!now.includes(s)) list.splice(list.indexOf(s), 1);
    list.sort(newestFirst);
    return true;
  }
  const newestFirst = (a, b) => (!!a.already - !!b.already) || String(b.received).localeCompare(String(a.received));
  // After the suggestions are found, their whole text (bodies: { id: text }) splits an email that lists
  // several jobs into one suggestion per job, and gives a forwarded email the forwarded part as its preview.
  // A job's suggestion keeps the email's id as emailId; its own id is "<email id>#<n>".
  function expandJobs(list, bodies, opts) {
    const keys = ((opts && opts.existing) || []).map(existingKey).filter(Boolean);
    const out = [];
    for (const s of list || []) {
      const body = str(bodies && bodies[s.id]);
      if (!body) { out.push(s); continue; }
      // A forward starts with our own signature: the forwarded email is after its "Subject:" line.
      const fwd = /\n\s*Subject:[^\n]*\n([\s\S]*)/i.exec(body);
      const preview = (fwd ? fwd[1] : body).replace(/\s+/g, ' ').trim().slice(0, 400) || s.preview;
      const jobs = jobsOf(fwd ? fwd[1] : body);
      const where = s.postcode ? null : siteOf(fwd ? fwd[1] : body);
      // Passed on by a colleague: the client is matched from whoever wrote to them.
      const home = lower((opts && opts.home) || 'qapm.com');
      const wrote = lower(s.from).endsWith('@' + home) ? forwardedFrom(body, home) : null;
      const whole = Object.assign({}, s, { preview }, where && where.postcode ? { address: s.address || where.address, postcode: where.postcode } : {},
        wrote ? { contact: wrote.email, client: opts && opts.clients ? matchClient(opts.clients, wrote.email, wrote.name, home) : null } : {});
      // An email with a PR already is only split when Claude finds several jobs in it (applyJobs).
      if (!jobs.length || s.already) { out.push(whole); continue; }
      jobs.forEach((j, i) => {
        const byPlace = alreadyThere(keys, j.address, j.postcode);
        const named = j.client && opts && opts.clients ? opts.clients.find(c => squash(c.name).includes(squash(j.client)) && squash(j.client).length >= 6) : null;
        out.push(Object.assign({}, s, { id: s.id + '#' + (i + 1), emailId: s.id, whole, part: i + 1, parts: jobs.length, job: j.text, jobClient: j.client, alias: j.alias, place: j.place,
          preview: j.text, address: j.address, postcode: j.postcode, client: named || null, already: byPlace ? byPlace.name : '' }));
      });
    }
    return out;
  }
  // messages: Inbox messages (subject, from, receivedDateTime, bodyPreview, conversationId, hasAttachments)
  // opts: { home: 'qapm.com', existing: [folder names], clients }
  // -> [{ id, subject, from, fromName, received, preview, address, postcode, client, score, already }]
  function suggest(messages, opts) {
    const home = lower(opts.home || 'qapm.com');
    const keys = (opts.existing || []).map(existingKey).filter(Boolean);
    const index = nameIndex(opts.existing);
    const byConv = new Map();
    for (const m of messages || []) {
      const from = lower(m.from && m.from.emailAddress && m.from.emailAddress.address);
      const subject = str(m.subject), preview = str(m.bodyPreview);
      if (!from || SKIP_SENDER.test(from)) continue;
      const forwarded = /^\s*(fw|fwd)\s*:/i.test(subject);
      // A reply is part of a conversation already going on, not a new enquiry.
      if (/^\s*(re|aw)\s*:/i.test(subject)) continue;
      // From a colleague: only a forward, or new work passed on ("2 future clients", "advise PR numbers").
      if (from.endsWith('@' + home) && !forwarded && !NEW_WORK.test(subject + ' ' + preview)) continue;
      // Our own numbers: it is about a PR or job we already have.
      if (/\bP[RM][\s-]?\d{3,4}\b/i.test(subject + ' ' + preview)) continue;
      if (NOT_WORK.test(subject) || NOT_WORK.test(preview.slice(0, 300))) continue;
      const k = m.conversationId || subject;
      const had = byConv.get(k);
      if (!had || String(m.receivedDateTime) < String(had.receivedDateTime)) byConv.set(k, m);
    }
    const out = [];
    for (const m of byConv.values()) {
      const subject = str(m.subject), preview = str(m.bodyPreview).slice(0, 400);
      let where = siteOf(subject);
      if (!where.postcode) where = siteOf(preview);
      const asks = ASKS.test(subject) || ASKS.test(preview) || NEW_WORK.test(subject + ' ' + preview);
      const eng = (subject.match(ENQUIRY) || []).length + (preview.match(ENQUIRY) || []).length;
      if (!asks && !(where.postcode && eng)) continue;
      const score = (asks ? 4 : 0) + eng + (where.postcode ? 3 : 0) + (m.hasAttachments ? 1 : 0);
      const fromA = lower(m.from.emailAddress.address), fromName = str(m.from.emailAddress.name);
      const byPlace = alreadyThere(keys, where.address, where.postcode);
      const already = byPlace ? byPlace : (where.postcode ? null : (n => n ? { name: n } : null)(namedIn(index, subject.replace(/^\s*((fw|fwd)\s*:\s*)+/i, ''))));
      out.push({ id: m.id, subject, from: fromA, fromName, received: m.receivedDateTime, preview, address: where.address, postcode: where.postcode,
        client: opts.clients ? matchClient(opts.clients, fromA, fromName, home) : null, score, already: already ? already.name : '', hasAttachments: !!m.hasAttachments });
    }
    return out.sort(newestFirst);
  }

  // ----- Prospect register -----
  // Rows of the register (values of A:Q from row `first`) -> [{ row, num, title, client, quote, director, converted, job }]
  function parseRegister(values, first) {
    const out = [];
    (values || []).forEach((r, i) => {
      const num = str(r[0]).toUpperCase();
      if (!/^PR\d{3,4}-\d\d/.test(num)) return;
      out.push({ row: first + i, num: num.slice(0, num.indexOf('-') + 3), title: str(r[1]), client: str(r[4]), quote: r[5], director: str(r[6]), converted: str(r[11]) === '1' || lower(r[11]) === 'yes', job: str(r[14]) });
    });
    return out;
  }
  // A figure in the register's Quote column means the PR was quoted and the proposal went out.
  // values of the sheet -> { 'PR390-26': 1450, ... } (only PRs with a figure above 0).
  const money = v => typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/[^0-9.]/g, '')) || 0;
  function quotesOf(values) {
    const out = {};
    parseRegister(values, 1).forEach(x => { const q = money(x.quote); if (q > 0) out[x.num] = Math.round(q * 100) / 100; });
    return out;
  }
  // PRs added to the register in the last `days` days, so the Fee proposals page can show a PR as soon
  // as it is on the register, before Claude's scheduled run has written its brief.
  // values of the sheet, today (Date) -> [{ num, title, client, director, created, due }] (dates 'yyyy-mm-dd')
  const isoOfSerial = v => (typeof v === 'number' && v > 40000 && v < 80000 ? new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10) : '');
  function recentOf(values, today, days) {
    const from = isoOfSerial(serial(today) - (days || 30));
    const seen = new Set(), out = [];
    (values || []).forEach((r, i) => {
      const x = parseRegister([r], i + 1)[0];
      if (!x || seen.has(x.num)) return; // a PR typed twice keeps its first row
      seen.add(x.num);
      const created = isoOfSerial(r[2]);
      if (!created || created < from || x.converted) return;
      out.push({ num: x.num, title: x.title, client: x.client, director: x.director, created, due: isoOfSerial(r[3]) });
    });
    return out;
  }
  // Every PR on the register of this year and last, for the All proposals list: the register is the
  // one place every PR is, with its lead, whether a brief or an issued PDF exists or not.
  // values, today -> [{ num, title, client, director, created, due, quote, job }] (quote a number, job 'PM2653' when converted)
  function rowsOf(values, today) {
    const yy = today.getFullYear() % 100, keep = new Set([yy, yy - 1].map(n => String(n).padStart(2, '0')));
    const seen = new Set(), out = [];
    (values || []).forEach((r, i) => {
      const x = parseRegister([r], i + 1)[0];
      if (!x || seen.has(x.num) || !keep.has(x.num.slice(-2))) return;
      seen.add(x.num);
      const job = x.converted ? (str(x.job) || str(r[12]) || 'job') : '';
      out.push({ num: x.num, title: x.title, client: x.client, director: x.director, created: isoOfSerial(r[2]), due: isoOfSerial(r[3]), quote: Math.round(money(x.quote) * 100) / 100, job });
    });
    return out;
  }
  // Reads the register for the Fee proposals page: { quotes, recent, rows } as quotesOf, recentOf and rowsOf give them.
  // null when the Master Job List has not been found yet or this person cannot open it.
  async function registerRead(graph, config, today) {
    const values = await registerValues(graph, config);
    today = today || new Date();
    return values && { quotes: quotesOf(values), recent: recentOf(values, today), rows: rowsOf(values, today) };
  }
  // Only the quotes (pages made before registerRead).
  async function registerQuotes(graph, config) { const v = await registerValues(graph, config); return v && quotesOf(v); }
  async function registerValues(graph, config) {
    const at = rel => '/drives/' + config.dataDrive + '/root:/' + enc('Timesheets/' + rel);
    let master = null;
    try {
      const f = await graph.get(at('Shared/joblist.json'));
      master = (JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')) || {}).master || null;
      if (!master) return null;
      const r = await graph.call('GET', '/drives/' + master.driveId + '/items/' + master.itemId + "/workbook/worksheets('" + encodeURIComponent(SHEETS.register.replace(/'/g, "''")) + "')/usedRange(valuesOnly=true)?$select=values");
      return (r && r.values) || [];
    } catch (e) { if (e.status === 404 || e.status === 403) return null; throw e; }
  }
  const lastFilled = (values) => { let n = 0; (values || []).forEach((r, i) => { if (str(r[0])) n = i + 1; }); return n; };
  // The last row of the register itself. A row typed far below it, after 20 or more empty rows
  // (someone adding a PR at the bottom of the sheet by hand), is not the end: new PRs still go
  // straight after the real last one.
  const REGISTER_GAP = 20;
  function registerEnd(values) {
    let n = 0;
    for (let i = 0; i < (values || []).length; i++) {
      if (str(values[i][0])) n = i + 1;
      else if (n && i + 1 - n >= REGISTER_GAP) break;
    }
    return n;
  }

  // ----- who may create PRs and jobs -----
  // Masters (the people who can open Timesheets/Admin: Dmitry, Joel and Katie) always may, and
  // they can add other people. The list is Timesheets/Shared/newpr-access.json, which everyone
  // can read so the Fee proposals page knows whether to show the buttons. This only decides what
  // the dashboard offers: what a person can really change is set by their rights on the Prospects
  // folders and the Master Job List.
  const ACCESS = 'Shared/newpr-access.json';
  // -> { allowed, manager, people: [sign-in names] }
  async function checkAccess(graph, config, upn) {
    const at = rel => '/drives/' + config.dataDrive + '/root:/' + enc('Timesheets/' + rel);
    const u = lower(upn);
    const manager = await graph.get(at('Admin/settings.json') + '?$select=id').then(() => true, e => { if (e.status === 404 || e.status === 403) return false; throw e; });
    let people = [];
    try {
      const f = await graph.get(at(ACCESS));
      const v = JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^\uFEFF/, ''));
      people = ((v && v.people) || []).map(lower).filter(Boolean);
    } catch (e) { if (e.status && e.status !== 404 && e.status !== 403) throw e; }
    return { allowed: manager || (!!u && people.includes(u)), manager, people };
  }
  const noAccess = () => { const e = new Error('Creating PRs and jobs is limited to the people Dmitry, Joel or Katie have chosen. Ask one of them to add you.'); e.code = 'no-access'; return e; };

  // ----- talking to Microsoft 365 -----
  // deps: { graph, config { owner, dataDrive }, ts (qprTimesheets api), now(), me { upn, name } }
  function create(deps) {
    const { graph, config } = deps;
    const drive = '/users/' + encodeURIComponent(config.owner) + '/drive';
    const byPath = p => drive + '/root:/' + enc(p);
    const year = () => deps.now().getFullYear();
    let S = null; // what load() found

    async function children(path) {
      try { return await graph.all(byPath(path) + ':/children?$select=id,name,folder,webUrl,parentReference&$top=500'); }
      catch (e) { if (e.status === 404) return null; throw e; }
    }

    // Where the Master Job List is. Managers find it next to the timesheet workbook and leave its
    // address in Timesheets/Shared/joblist.json for everyone else.
    async function findMaster(setup) {
      const shared = await deps.ts.readJson('Shared/joblist.json');
      if (shared && shared.value && shared.value.master) return shared.value.master;
      const st = setup.settings;
      if (!st) return null;
      let master = st.master || null;
      if (!master && st.workbook) {
        const item = await graph.get('/drives/' + st.workbook.driveId + '/items/' + st.workbook.itemId + '?$select=name,parentReference');
        const folder = decodeURIComponent(String(item.parentReference.path || '').replace(/^.*?root:/, ''));
        const up = folder.replace(/\/[^/]*$/, '');
        try { const m = await graph.get('/drives/' + st.workbook.driveId + '/root:' + enc(up + '/01 - Project Admin - Job Nos/Master Job List Project Management.xlsx') + '?$select=id'); master = { driveId: st.workbook.driveId, itemId: m.id }; }
        catch (e) { if (e.status !== 404) throw e; }
      }
      if (master) await deps.ts.writeJson('Shared/joblist.json', { schema: 1, master, by: deps.me.name, at: deps.now().toISOString() });
      return master;
    }

    // One Excel session. save: false only reads.
    async function withBook(save, job) {
      const base = '/drives/' + S.master.driveId + '/items/' + S.master.itemId + '/workbook';
      const s = await graph.call('POST', base + '/createSession', { persistChanges: !!save });
      const head = { 'workbook-session-id': s.id };
      const sheet = name => base + "/worksheets('" + encodeURIComponent(String(name).replace(/'/g, "''")) + "')";
      try {
        return await job({
          read: async (name, address) => (await graph.call('GET', sheet(name) + "/range(address='" + address + "')?$select=values", undefined, undefined, head)).values || [],
          // Cells one row at a time: { F: value, ... }. Empty values are left alone.
          row: async (name, row, cells) => {
            for (const col of Object.keys(cells)) {
              const v = cells[col];
              if (v === undefined || v === null || v === '') continue;
              await graph.call('PATCH', sheet(name) + "/range(address='" + col + row + "')", { values: [[v]] }, undefined, head);
            }
          }
        });
      } finally { graph.call('POST', base + '/closeSession', {}, undefined, head).catch(() => { /* closes by itself */ }); }
    }

    // Reads what the page needs: the client list, people, types, and the PR and job folders.
    async function load() {
      const acc = await checkAccess(graph, config, deps.me.upn);
      if (!acc.allowed) { S = null; throw noAccess(); }
      const setup = await deps.ts.setup();
      S = { me: setup.me, manager: setup.manager, allowed: true, access: acc.people, master: await findMaster(setup) };
      if (!S.master) throw new Error('The Master Job List has not been found yet. A manager (Dmitry, Joel or Katie) needs to open this page once.');
      const y = year();
      const [pros, prosOld, root] = await Promise.all([children(yearFolder(y) + '/Prospects'), deps.now().getMonth() < 3 ? children(yearFolder(y - 1) + '/Prospects') : Promise.resolve([]), children(yearFolder(y))]);
      if (!pros) throw new Error('There is no ' + yearFolder(y) + '\\Prospects folder in OneDrive yet.');
      S.prospects = pros.filter(x => x.folder);
      S.prospectsOld = (prosOld || []).filter(x => x.folder);
      S.jobs = (root || []).filter(x => x.folder && /^PM\d/i.test(x.name));
      let blank = S.prospects.find(x => BLANK_RE.test(x.name));
      if (!blank) { const old = await children(yearFolder(y - 1) + '/Prospects'); blank = (old || []).find(x => BLANK_RE.test(x.name)); }
      S.blank = blank || null;
      S.prospectsId = (pros[0] && pros[0].parentReference && pros[0].parentReference.id) || (await graph.get(byPath(yearFolder(y) + '/Prospects') + '?$select=id')).id;
      S.driveId = (pros[0] && pros[0].parentReference && pros[0].parentReference.driveId) || '';
      await withBook(false, async wb => {
        const data = await wb.read(SHEETS.data, 'B4:H1000');
        S.dataHead = data[0] || [];
        // The People table (directors) is B5:B18, project types sit below it.
        S.directors = data.slice(1, 15).map(r => str(r[0])).filter(n => n && !/\s-|-\s|^abc/i.test(n));
        const types = data.slice(15, 30).map(r => str(r[0])).filter(n => n && !/^abc/i.test(n) && !/-/.test(n));
        S.types = types.length ? types : ['Residential', 'Industrial', 'Commercial', 'Temp Works', 'Civil', 'Survey Report'];
        S.clients = parseClients(data.map(r => [r[4], r[5], r[6]]), 4).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
        S.clientsEnd = lastFilled(data.map(r => [r[4]])) + 4; // first free row of column F (data starts at row 4)
        const a = await wb.read(SHEETS.register, 'A1:A6000');
        S.registerNext = registerEnd(a) + 1;
        // This year's and last year's rows only.
        const firstOld = Math.max(1, a.findIndex(r => new RegExp('-(' + yy(y - 1) + '|' + yy(y) + ')$', 'i').test(str(r[0]).slice(0, 9))) + 1);
        S.register = parseRegister(await wb.read(SHEETS.register, 'A' + firstOld + ':Q' + Math.max(firstOld, S.registerNext - 1)), firstOld);
        S.listRows = await wb.read(SHEETS.list, 'B1:D3500');
      });
      S.nextPr = nextPr(S.prospects.map(x => x.name).concat(S.register.map(r => r.num)), y);
      return S;
    }

    // ----- suggestions -----
    const allNames = () => S.prospects.concat(S.jobs).map(x => x.name).concat(S.oldNames || []);
    async function suggestions(days) {
      const from = new Date(deps.now().getTime() - (days || 21) * 86400000).toISOString().slice(0, 19) + 'Z';
      const out = [];
      let url = '/me/mailFolders/inbox/messages?$filter=' + encodeURIComponent('receivedDateTime ge ' + from) +
        '&$select=id,subject,from,receivedDateTime,bodyPreview,conversationId,hasAttachments&$orderby=receivedDateTime desc&$top=100';
      while (url && out.length < 500) { const r = await graph.get(url); out.push(...(r.value || [])); url = r['@odata.nextLink'] || ''; }
      const home = (lower(deps.me.upn).split('@')[1]) || 'qapm.com';
      // Last year's PRs and jobs too: work carries on from one year into the next.
      if (!S.oldNames) {
        const [p, j] = await Promise.all([children(yearFolder(year() - 1) + '/Prospects'), children(yearFolder(year() - 1))]);
        S.oldNames = (p || []).concat((j || []).filter(x => /^PM\d/i.test(x.name))).filter(x => x.folder).map(x => x.name);
      }
      const opts = { home, clients: S.clients, existing: allNames() };
      const found = suggest(out, opts);
      // The whole text of the newest: an email may list several jobs, and the preview may stop
      // before the address. Kept, since an email's text does not change.
      S.bodies = S.bodies || {};
      await Promise.all(toRead(found).filter(s => !(s.id in S.bodies)).map(s =>
        emailText(s.id).then(t => { S.bodies[s.id] = t; }, () => { /* the preview will do */ })));
      return expandJobs(found, S.bodies, opts);
    }
    // Has the whole emails read for the jobs in them and who each is for. ask({ clients, emails }) ->
    // { emails: [answer] } or throws; known: answers kept from before { email id: answer }; done(answers):
    // after each part, with its new answers; marked(id): the person has dealt with this suggestion, so its
    // email is left as it is. The list is changed as the answers come. -> the first error, or null
    async function readClients(list, known, ask, done, marked) {
      const todo = [], opts = { clients: S.clients, existing: allNames() };
      const settled = id => !!marked && list.some(s => (s.emailId || s.id) === id && marked(s.id));
      for (const it of enquiryItems(list, S.bodies)) { if (known && known[it.id]) applyJobs(list, known[it.id], opts); else if (!settled(it.id)) todo.push(it); }
      const names = S.clients.map(c => c.name).filter(n => !SHARED.test(n)), parts = [];
      for (let i = 0; i < todo.length; i += 5) parts.push(todo.slice(i, i + 5));
      let failed = null;
      // Four requests at a time.
      const lane = async () => { while (parts.length) await one(parts.shift()); };
      const one = async emails => {
        try {
          const r = await ask({ clients: names, emails }), got = {};
          for (const a of r.emails || []) if (!settled(a.id) && applyJobs(list, a, opts)) got[a.id] = a;
          if (done) done(got);
        } catch (e) { failed = failed || e; }
      };
      await Promise.all([lane(), lane(), lane(), lane()]);
      return failed;
    }
    // The whole text of an email, to find the address when the subject does not say it.
    async function emailText(id) {
      const m = await graph.call('GET', '/me/messages/' + encodeURIComponent(id) + '?$select=body,subject', undefined, undefined, { Prefer: 'outlook.body-content-type="text"' });
      return str(m && m.body && m.body.content).slice(0, 12000);
    }

    // ----- new PR -----
    // form: { address, postcode, client: { name, isNew, source }, director, due ('2026-12-04'), notes, email: { id, from, subject, received, contact } | null }
    // email.contact: the client's own address when the email was read for it ('' when it shows none).
    // say(text): progress for the screen.
    async function createPr(form, say) {
      say = say || (() => {});
      if (!S) await load();
      if (!S.allowed) throw noAccess();
      if (!S.blank) throw new Error('The blank PR folder ("PRXXX-' + yy(year()) + '_BLANK FOLDER PLEASE COPY") is not in the Prospects folder.');
      const address = folderSafe(form.address), postcode = postcodeOf(form.postcode) || str(form.postcode).toUpperCase();
      if (!address) throw new Error('Give the site address.');
      const clientIn = form.client || {};
      if (!str(clientIn.name)) throw new Error('Choose the client, or add a new one.');
      if (!str(form.director)) throw new Error('Choose who leads the proposal.');

      say('Checking the next PR number…');
      const fresh = await children(yearFolder(year()) + '/Prospects');
      const num = await withBook(false, async wb => {
        const a = await wb.read(SHEETS.register, 'A' + Math.max(1, S.registerNext - 400) + ':A' + (S.registerNext + 50));
        return nextPr((fresh || []).map(x => x.name).concat(a.map(r => str(r[0]))).concat(S.register.map(r => r.num)), year());
      });
      const name = prFolderName(num, address, postcode);
      if ((fresh || []).some(x => lower(x.name) === lower(name))) throw new Error('A folder called ' + name + ' is there already.');

      say('Copying the blank PR folder as ' + name + '…');
      const target = yearFolder(year()) + '/Prospects/' + name;
      await graph.copyAndWait('/drives/' + S.blank.parentReference.driveId + '/items/' + S.blank.id + '/copy?@microsoft.graph.conflictBehavior=fail',
        { parentReference: { driveId: S.driveId || S.blank.parentReference.driveId, id: S.prospectsId }, name },
        async () => {
          try { const f = await graph.get(byPath(target + '/' + CORR) + '?$select=id'); return !!f.id; } catch (e) { if (e.status === 404) return false; throw e; }
        });
      const folder = await graph.get(byPath(target) + '?$select=id,webUrl');

      // The enquiry email and its attachments.
      const saved = [];
      if (form.email && form.email.id) {
        say('Saving the email into the PR folder…');
        const day = str(form.email.received).slice(0, 10) || deps.now().toISOString().slice(0, 10);
        const subj = folderSafe(str(form.email.subject).replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, '')).slice(0, 80) || 'Enquiry';
        const mime = await graph.bytes('/me/messages/' + encodeURIComponent(form.email.id) + '/$value');
        await graph.put(byPath(target + '/' + CORR + '/' + day + ' ' + subj + '.eml') + ':/content', mime, 'message/rfc822');
        saved.push(CORR + '/' + day + ' ' + subj + '.eml');
        const atts = await graph.all('/me/messages/' + encodeURIComponent(form.email.id) + '/attachments?$select=id,name,size,isInline,contentType');
        const files = atts.filter(x => !x.isInline && x['@odata.type'] !== '#microsoft.graph.itemAttachment' && x['@odata.type'] !== '#microsoft.graph.referenceAttachment' && x.name);
        if (files.length) {
          const who = folderSafe(clientIn.name.replace(/^(cran+[eu]l+|abc)\s*-\s*/i, '').replace(/^individual client-\s*/i, '')).slice(0, 40);
          const dir = '2. Incoming/' + day + '-' + who + '- Enquiry';
          for (const x of files) {
            say('Saving ' + x.name + '…');
            const b = await graph.bytes('/me/messages/' + encodeURIComponent(form.email.id) + '/attachments/' + encodeURIComponent(x.id) + '/$value');
            await graph.put(byPath(target + '/' + dir + '/' + folderSafe(x.name)) + ':/content', b, x.contentType || 'application/octet-stream');
            saved.push(dir + '/' + folderSafe(x.name));
          }
        }
      }

      say('Adding ' + num + ' to the Prospect register…');
      const client = clientIn.isNew ? (clientIn.individual ? individualName(clientIn.source) : clientName(clientIn.name, clientIn.source)) : str(clientIn.name);
      const known = S.clients.find(c => lower(c.name) === lower(client));
      // Remembered for the client: their own address, never one of ours (an enquiry a colleague forwarded).
      const wrote = form.email ? (form.email.contact !== undefined ? form.email.contact : form.email.from) : '';
      const key = lower(wrote).endsWith('@' + (lower(deps.me.upn).split('@')[1] || 'qapm.com')) ? '' : emailKey(wrote);
      const rec = await withBook(true, async wb => {
        // The row may have been taken while this was being filled in: look again.
        const a = await wb.read(SHEETS.register, 'A' + S.registerNext + ':A' + (S.registerNext + 60));
        let row = S.registerNext; while (a[row - S.registerNext] && str(a[row - S.registerNext][0])) row++;
        await wb.row(SHEETS.register, row, { A: num, B: restOf(name), C: serial(deps.now()), D: serialOfIso(form.due), E: client, G: str(form.director), H: str(form.notes).slice(0, 250) });
        // The client list: a new client at the end of column F, and how they found us and their email beside it.
        if (!str(S.dataHead[5])) await wb.row(SHEETS.data, 4, { G: 'Found us through' });
        if (!str(S.dataHead[6])) await wb.row(SHEETS.data, 4, { H: 'Contact emails' });
        let clientRow = known ? known.row : 0;
        if (!known) {
          const f = await wb.read(SHEETS.data, 'F' + S.clientsEnd + ':F' + (S.clientsEnd + 60));
          clientRow = S.clientsEnd; while (f[clientRow - S.clientsEnd] && str(f[clientRow - S.clientsEnd][0])) clientRow++;
          await wb.row(SHEETS.data, clientRow, { F: client, G: clientIn.source || sourceOf(client), H: key });
          S.clients.push({ name: client, source: clientIn.source || sourceOf(client), stated: clientIn.source || '', emails: key ? [key] : [], row: clientRow });
          S.clientsEnd = clientRow + 1;
        } else {
          if (!known.stated && clientIn.source) { await wb.row(SHEETS.data, known.row, { G: clientIn.source }); known.stated = known.source = clientIn.source; }
          // Shared names ("Individual Client- Google") are many people: their emails are not kept.
          if (key && !known.emails.includes(key) && !SHARED.test(known.name)) {
            known.emails.push(key);
            await wb.row(SHEETS.data, known.row, { H: known.emails.join(', ') });
          }
        }
        return { row, clientRow };
      });
      S.registerNext = rec.row + 1;

      const pr = { schema: 1, num, folder: name, address, postcode, client, source: (S.clients.find(c => c.name === client) || {}).source || '', director: str(form.director), due: str(form.due), notes: str(form.notes),
        enquiry: form.email ? { id: form.email.id, from: form.email.from, subject: form.email.subject, received: form.email.received } : null, saved,
        register: { sheet: SHEETS.register, row: rec.row }, createdBy: deps.me.name, createdAt: deps.now().toISOString() };
      await graph.putText(byPath(target + '/' + DASH + '/pr.json') + ':/content', JSON.stringify(pr, null, 2));
      S.prospects.push({ id: folder.id, name, webUrl: folder.webUrl, folder: {} });
      S.register.push({ row: rec.row, num, title: restOf(name), client, quote: '', director: str(form.director), converted: false, job: '' });
      S.nextPr = nextPr(S.prospects.map(x => x.name).concat(S.register.map(r => r.num)), year());
      return { num, name, webUrl: folder.webUrl, row: rec.row, client, saved };
    }

    // ----- won -> job -----
    // PRs that have no job yet, newest first: this year's (and last year's until April).
    function openPrs() {
      const jobsRest = new Set(S.jobs.map(j => lower(restOf(j.name))));
      const reg = new Map(S.register.map(r => [lower(r.num), r]));
      const out = [];
      for (const [list, y] of [[S.prospects, year()], [S.prospectsOld, year() - 1]]) {
        for (const f of list) {
          const m = /^(PR\d{3,4}-\d\d)/i.exec(f.name);
          if (!m || BLANK_RE.test(f.name)) continue;
          const r = reg.get(lower(m[1])) || null;
          if ((r && (r.converted || r.job)) || jobsRest.has(lower(restOf(f.name)))) continue;
          if (/cancel/i.test(f.name)) continue;
          out.push({ num: m[1].toUpperCase(), folder: f.name, year: y, webUrl: f.webUrl, rest: restOf(f.name), client: r ? r.client : '', director: r ? r.director : '', quote: r && Number(r.quote) > 0 ? Number(r.quote) : null, row: r ? r.row : 0 });
        }
      }
      return out.sort((a, b) => b.year - a.year || b.num.localeCompare(a.num, 'en', { numeric: true }));
    }
    function nextJob() { return nextPm(S.jobs.map(j => j.name), S.listRows); }

    // form: { num, folder, year, name, postcode, client, director, type, fee, status }
    async function createJob(form, say) {
      say = say || (() => {});
      if (!S) await load();
      if (!S.allowed) throw noAccess();
      const pr = openPrs().find(p => p.num === form.num) || null;
      if (!pr) throw new Error(form.num + ' already has a job, or its folder is not in Prospects.');
      if (!str(form.name)) throw new Error('Give the job a name.');

      say('Checking the next job number…');
      const root = await children(yearFolder(year()));
      S.jobs = (root || []).filter(x => x.folder && /^PM\d/i.test(x.name));
      const job = await withBook(false, async wb => { S.listRows = await wb.read(SHEETS.list, 'B1:D3500'); return nextPm(S.jobs.map(j => j.name), S.listRows); });
      const folderName = job.code + '-' + yy(year()) + '_' + folderSafe(pr.rest);
      if (S.jobs.some(j => lower(j.name) === lower(folderName))) throw new Error('A folder called ' + folderName + ' is there already.');

      say('Copying ' + pr.folder + ' to ' + folderName + '…');
      const src = await graph.get(byPath(yearFolder(pr.year) + '/Prospects/' + pr.folder) + '?$select=id,folder,parentReference');
      const yearRoot = await graph.get(byPath(yearFolder(year())) + '?$select=id,parentReference');
      const want = (src.folder && src.folder.childCount) || 1;
      await graph.copyAndWait('/drives/' + src.parentReference.driveId + '/items/' + src.id + '/copy?@microsoft.graph.conflictBehavior=fail',
        { parentReference: { driveId: yearRoot.parentReference.driveId, id: yearRoot.id }, name: folderName },
        async () => {
          try { const f = await graph.get(byPath(yearFolder(year()) + '/' + folderName) + '?$select=id,folder'); return ((f.folder && f.folder.childCount) || 0) >= want; } catch (e) { if (e.status === 404) return false; throw e; }
        }, 600000);
      const made = await graph.get(byPath(yearFolder(year()) + '/' + folderName) + '?$select=id,webUrl');

      say('Filling in ' + job.code + ' on the Project List…');
      const today = serial(deps.now());
      await withBook(true, async wb => {
        await wb.row(SHEETS.list, job.row, Object.assign(job.prefilled ? {} : { A: Number(job.code.slice(2)), B: job.code },
          { C: today, D: str(form.name), E: postcodeOf(form.postcode) || str(form.postcode), F: str(form.status) || 'Not Started', G: str(form.type), H: str(form.director), J: Number(form.fee) > 0 ? Number(form.fee) : '', M: str(form.client) }));
        if (pr.row) await wb.row(SHEETS.register, pr.row, { L: 1, O: job.code, P: str(form.name), Q: today });
      });
      // The PR folder's record says where the job went.
      let prj = null;
      try {
        const f = await graph.get(byPath(yearFolder(pr.year) + '/Prospects/' + pr.folder + '/' + DASH + '/pr.json'));
        prj = JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, ''));
      } catch (e) { if (e.status && e.status !== 404) throw e; }
      prj = Object.assign(prj || { schema: 1, num: pr.num, folder: pr.folder }, { job: { code: job.code, folder: folderName, row: job.row, by: deps.me.name, at: deps.now().toISOString() } });
      await graph.putText(byPath(yearFolder(pr.year) + '/Prospects/' + pr.folder + '/' + DASH + '/pr.json') + ':/content', JSON.stringify(prj, null, 2));

      S.jobs.push({ id: made.id, name: folderName, webUrl: made.webUrl, folder: {} });
      const r = S.register.find(x => x.num === pr.num); if (r) { r.converted = true; r.job = job.code; }
      S.listRows[job.row - 1] = [job.code, '', str(form.name)];
      return { code: job.code, name: folderName, webUrl: made.webUrl, row: job.row };
    }

    // Masters: everyone on the timesheet People list, to choose who else may create PRs and jobs.
    async function team() {
      if (!S || !S.manager) throw new Error('Only Dmitry, Joel and Katie can change who creates PRs and jobs.');
      return deps.ts.people();
    }
    async function saveAccess(people) {
      if (!S || !S.manager) throw new Error('Only Dmitry, Joel and Katie can change who creates PRs and jobs.');
      const list = [...new Set((people || []).map(lower).filter(p => p.includes('@')))].sort();
      await deps.ts.writeJson(ACCESS, { schema: 1, people: list, by: deps.me.name, at: deps.now().toISOString() });
      S.access = list;
      return list;
    }

    // The PR folder or job there already for an address found later (a looked-up postcode), or ''.
    function alreadyFor(address, postcode) {
      if (!S) return '';
      const keys = S.prospects.concat(S.jobs).map(x => x.name).concat(S.oldNames || []).map(existingKey).filter(Boolean);
      const k = alreadyThere(keys, address, postcode);
      return k ? k.name : '';
    }

    return { load, suggestions, readClients, emailText, createPr, openPrs, nextJob, createJob, team, saveAccess, alreadyFor, state: () => S };
  }

  // ----- finding an exact address -----
  // OpenStreetMap's address search (Nominatim): free, no key, at most one search a second. A place
  // record -> { address: "29A Station Road, Penarth", postcode: "CF64 3EP", label } in the firm's style.
  // A business found by name keeps its name in front ("Example Works, 3 Dock Road, Barry").
  function osmAddress(r, wantNumber) {
    const a = r.address || {};
    const town = a.town || a.city || a.village || a.suburb || a.hamlet || a.municipality || '';
    const num = a.house_number || (a.road ? wantNumber : '') || '';
    const street = [num, a.road].filter(Boolean).join(' ');
    const name = r.name && r.name !== a.road && !/^\d/.test(r.name) && r.addresstype !== 'road' ? r.name : '';
    const address = [name, street, town].filter(Boolean).join(', ');
    const postcode = postcodeOf(a.postcode || '');
    return { address, postcode, label: [address, postcode].filter(Boolean).join(', ') };
  }
  // tries: what to search for, in order ("29A Station Road, Penarth", "Bakerlite Ltd", "Barry Plastics").
  // fetchJson(url) -> parsed JSON; wait(ms) between searches. -> [{ address, postcode, label, from }] (up to 3, each once)
  async function findAddress(tries, fetchJson, wait) {
    const out = [];
    for (const q of (tries || []).map(str).filter(Boolean)) {
      const number = (/^\s*(\d+[a-z]?)\b/i.exec(q) || [])[1] || '';
      let rows = [];
      try { rows = await fetchJson('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=gb&limit=3&q=' + encodeURIComponent(q)); }
      catch (e) { rows = []; }
      for (const r of rows || []) {
        const x = osmAddress(r, number);
        if (x.address && !out.some(o => o.label === x.label)) out.push(Object.assign(x, { from: q }));
      }
      if (out.length) break;
      if (wait) await wait(1100);
    }
    return out.slice(0, 3);
  }
  // The searches for a suggestion: its address, else who it is for and any other name they go by.
  function addressTries(s) {
    const t = [];
    if (s.address) t.push(s.address + (s.postcode ? ', ' + s.postcode : ''));
    if (s.place && s.place !== s.address) t.push(s.place);
    if (s.jobClient) t.push(s.jobClient, s.jobClient.replace(/\b(ltd|limited|plc|llp)\.?$/i, '').trim());
    if (s.alias) t.push(s.alias);
    return [...new Set(t)];
  }

  return { create, forwardedFrom, enquiryItems, applyClient, applyJobs, checkAccess, findAddress, addressTries, osmAddress, registerQuotes, registerRead, quotesOf, recentOf, rowsOf, ACCESS, postcodeOf, addressOf, folderSafe, prFolderName, restOf, jobNameParts, nextPr, nextPm, sourceOf, clientName, individualName, parseClients, matchClient, emailKey, suggest, existingKey, parseRegister, registerEnd, jobsOf, expandJobs, serial, SOURCES, SHEETS };
});
