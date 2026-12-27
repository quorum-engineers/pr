// Suggestions for a timesheet from the person's own emails of that week.
// The emails are grouped by conversation, and each group is matched to a Quorum project:
//   1. by a job number in the subject or text (PM2705, PM2705-26; PR369-26 counts as fee proposal time)
//   2. by something this person matched before (a client's own reference such as C12345, or the
//      same subject): kept in their folder as aliases.json, so each match is only asked once
//   3. otherwise by words of the project's name, as suggestions for the person to choose from
// Nothing here calls Claude; that step (hours and a narrative) comes on top of these groups.
// No browser objects are used, so scripts/check.js can run it in Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprEmailScan = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const lower = s => String(s || '').toLowerCase();
  const PROPOSALS = 'Admin003'; // "Project Bidding/ Proposals" in the workbook

  function cleanSubject(s) {
    let t = String(s || '').replace(/\[(ext|external)\]/ig, ' ');
    for (let i = 0; i < 6; i++) t = t.replace(/^\s*(re|fw|fwd|aw|tr)\s*:\s*/i, '');
    return t.replace(/\s+/g, ' ').trim();
  }
  // Quorum job numbers in a text: { pm: ['PM2705'], pr: ['PR369-26'] }
  function findCodes(text) {
    const t = String(text || ''), pm = new Set(), pr = new Set();
    for (const m of t.matchAll(/\bPM[\s-]?(\d{3,4})(?:[-/]\d{2})?\b/gi)) pm.add('PM' + m[1]);
    for (const m of t.matchAll(/\bPR[\s-]?(\d{3})-(\d{2})\b/gi)) pr.add('PR' + m[1] + '-' + m[2]);
    return { pm: [...pm], pr: [...pr] };
  }
  // Other people's references in a subject: C12345, 012ABC, X12-345. Not postcodes, not our own numbers.
  function findRefs(subject) {
    const out = new Set();
    for (const m of String(subject || '').toUpperCase().matchAll(/\b[A-Z0-9][A-Z0-9-]{3,11}\b/g)) {
      const t = m[0].replace(/-+$/, '');
      if (!/\d/.test(t) || !/[A-Z]/.test(t)) continue;
      if (/^P[MR]\d/.test(t) || /^[A-Z]{1,2}\d{1,2}[A-Z]?$/.test(t) || /^\d[A-Z]{2}$/.test(t) || /^\d+(ST|ND|RD|TH|MM|KN|M|H)$/.test(t)) continue;
      out.add(t);
      // "X148-95" is job X148 at number 95: the part before the hyphen is the reference too.
      const stem = /^([A-Z]+\d+)-\d+$/.exec(t); if (stem && stem[1].length >= 4) out.add(stem[1]);
    }
    return [...out].sort((a, b) => a.length - b.length || a.localeCompare(b));
  }

  // ----- matching by the words of a project's name -----
  const STOP = new Set(('road street lane avenue close drive court house park place square gardens garden hill green way walk terrace crescent grove mews row view ' +
    'london the and for with from flat flats unit block phase new project works work structural survey design report building site centre center school hospital hotel ' +
    'farm barn extension basement loft roof wall walls floor steel timber north south east west upper lower great little saint limited ltd quote enquiry re fw fee proposal').split(' '));
  const words = s => lower(s).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
  function buildIndex(projects) {
    const byWord = new Map();
    // Only real projects are suggested by name; admin codes (leave, training) are chosen by hand.
    (projects || []).forEach((p, i) => { if (p.type !== 'project') return; for (const w of new Set(words(p.name))) { if (!byWord.has(w)) byWord.set(w, []); byWord.get(w).push(i); } });
    return { projects: projects || [], byWord, byCode: new Map((projects || []).map(p => [lower(p.code), p])) };
  }
  // Up to three projects whose names share distinctive words with the text. A word that appears
  // in many project names counts for little.
  // The subject line is what names the job, so its words count in full; words from the text of
  // the emails (which is full of people's names and small talk) count for a fifth, and on their
  // own they suggest a project only when two or more of its name's words appear.
  function suggest(index, subject, body) {
    const score = new Map(), named = new Set(), bodyHits = new Map(), inSubject = new Set(words(subject));
    const add = (w, weight) => {
      const hits = index.byWord.get(w); if (!hits || hits.length > 60) return;
      for (const i of hits) {
        score.set(i, (score.get(i) || 0) + weight / Math.sqrt(hits.length));
        if (weight === 1) named.add(i); else bodyHits.set(i, (bodyHits.get(i) || 0) + 1);
      }
    };
    inSubject.forEach(w => add(w, 1));
    new Set(words(body)).forEach(w => { if (!inSubject.has(w)) add(w, 0.2); });
    // An address: "95 Example Road" should prefer the Example Road project at number 95.
    const numbers = new Set(lower(subject).match(/\b\d{1,4}[a-z]?\b/g) || []);
    for (const [i, s] of score) {
      const own = lower(index.projects[i].name).match(/\b\d{1,4}[a-z]?\b/g) || [];
      if (own.some(n => numbers.has(n))) score.set(i, s + 1);
    }
    return [...score.entries()].filter(e => (named.has(e[0]) && e[1] >= 0.2) || (bodyHits.get(e[0]) || 0) >= 2).sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, 4).map(e => index.projects[e[0]]);
  }

  // ----- the week's emails -----
  const SKIP_SENDER = /(no-?reply|do-?not-?reply|newsletter|notification|mailer-daemon|postmaster|@email\.|@e\.|@news\.|@mail\.)/i;
  // Sent and received, every folder, for the week commencing `week` (Monday, "2026-11-23").
  async function fetchWeek(graph, week, limit) {
    const from = week + 'T00:00:00Z', to = new Date(Date.parse(from) + 7 * 86400000).toISOString().slice(0, 19) + 'Z';
    const out = [];
    let url = '/me/messages?$filter=' + encodeURIComponent('receivedDateTime ge ' + from + ' and receivedDateTime lt ' + to) +
      '&$select=id,subject,from,toRecipients,receivedDateTime,bodyPreview,conversationId,isDraft&$orderby=receivedDateTime&$top=100';
    while (url && out.length < (limit || 600)) {
      const r = await graph.get(url);
      out.push(...(r.value || []));
      url = r['@odata.nextLink'] || '';
    }
    return out;
  }

  // The week's meetings from the person's own calendar, with their lengths. Cancelled, all-day,
  // free-time and private entries are left out.
  async function fetchCalendar(graph, week) {
    const from = week + 'T00:00:00Z', to = new Date(Date.parse(from) + 7 * 86400000).toISOString().slice(0, 19) + 'Z';
    const out = [];
    let url = '/me/calendarView?startDateTime=' + encodeURIComponent(from) + '&endDateTime=' + encodeURIComponent(to) +
      '&$select=subject,start,end,isAllDay,isCancelled,showAs,sensitivity,location,attendees,bodyPreview&$orderby=start/dateTime&$top=100';
    while (url && out.length < 300) {
      const r = await graph.get(url);
      out.push(...(r.value || []));
      url = r['@odata.nextLink'] || '';
    }
    return out.filter(e => !e.isCancelled && !e.isAllDay && e.showAs !== 'free' && e.sensitivity !== 'private' && e.subject).map(e => {
      const a = Date.parse(e.start.dateTime + 'Z'), b = Date.parse(e.end.dateTime + 'Z');
      return {
        subject: e.subject, date: e.start.dateTime.slice(0, 16), hours: Math.round(Math.max(0, b - a) / 900000) / 4,
        where: String((e.location && e.location.displayName) || '').slice(0, 80), preview: String(e.bodyPreview || '').slice(0, 300),
        people: (e.attendees || []).map(x => lower(x.emailAddress && x.emailAddress.address)).filter(Boolean)
      };
    }).filter(e => e.hours > 0 && e.hours <= 12);
  }

  // The files the person saved that week in OneDrive and SharePoint, found with Microsoft Search.
  // Only files inside a job folder count (the folder name starts with the job number, so the
  // project is certain). It shows what was saved and on which days, not how long it took.
  const WORKING = /^(docx?|xlsx?|xlsm|pptx?|dwg|dxf|rvt|rfa|rtd|ifc|skp|mpp|ted|tcd|csv|vsdx?)$/;
  const IGNORED = /^(json|jsonl|md|html?|tmp|bak|dwl2?|lnk|ini|db|msg|log|xml)$/;
  async function fetchFiles(graph, week, name) {
    const to = new Date(Date.parse(week + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
    const query = 'LastModifiedTime>=' + week + ' AND LastModifiedTime<' + to + ' AND ModifiedBy:"' + String(name || '').replace(/"/g, '') + '" AND IsDocument:true';
    const out = [];
    for (let from = 0; from < 1000; from += 200) {
      const r = await graph.call('POST', '/search/query', { requests: [{ entityTypes: ['driveItem'], query: { queryString: query }, from, size: 200, fields: ['name', 'webUrl', 'lastModifiedDateTime', 'id', 'parentReference'] }] });
      const hc = r && r.value && r.value[0] && r.value[0].hitsContainers && r.value[0].hitsContainers[0];
      for (const h of (hc && hc.hits) || []) out.push(h.resource || {});
      if (!hc || !hc.moreResultsAvailable || !(hc.hits || []).length) break;
    }
    // Search can return the same file twice.
    const seen = new Set();
    return out.filter(f => { const k = f.id || f.webUrl; if (!k || seen.has(k)) return !k; seen.add(k); return true; }).map(f => {
      const x = fileOf(f.name, f.webUrl, f.lastModifiedDateTime);
      if (x && f.id && f.parentReference && f.parentReference.driveId) { x.drive = f.parentReference.driveId; x.item = f.id; }
      return x;
    }).filter(Boolean);
  }
  // Microsoft 365 does not record how long a file was open. It does keep the time of every saved
  // version, so for the working files this adds the times the person saved them that week
  // (f.saves, oldest first). Forty files at most; a file that cannot be read is left as it was.
  async function fetchSaves(graph, files, week, who) {
    const from = new Date(week + 'T00:00:00').getTime(), to = from + 7 * 86400000;
    const name = lower(who && who.name), mail = lower(who && who.mail);
    const todo = (files || []).filter(f => f.kind === 'working' && f.drive && f.item).slice(0, 40);
    if (!todo.length) return files;
    const res = await graph.batch(todo.map((f, i) => ({ id: 'v' + i, url: '/drives/' + f.drive + '/items/' + f.item + '/versions?$select=id,lastModifiedDateTime,lastModifiedBy&$top=200' })));
    todo.forEach((f, i) => {
      const r = res.get('v' + i);
      if (!r || r.status !== 200 || !r.body) return;
      f.saves = (r.body.value || []).filter(v => {
        const u = (v.lastModifiedBy && v.lastModifiedBy.user) || {}, t = Date.parse(v.lastModifiedDateTime);
        return t >= from && t < to && ((mail && lower(u.email) === mail) || (name && lower(u.displayName) === name));
      }).map(v => v.lastModifiedDateTime).sort();
    });
    return files;
  }
  // One entry per file and day: the first and last save in the person's own time, and how many.
  // The span is the longest the work can have taken, not the time it took.
  function sessionsOf(files) {
    const two = n => String(n).padStart(2, '0'), out = new Map();
    for (const f of files || []) for (const iso of f.saves || []) {
      const d = new Date(iso), day = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()), at = two(d.getHours()) + ':' + two(d.getMinutes());
      const key = f.name + '|' + day;
      if (!out.has(key)) out.set(key, { name: f.name, day, first: at, last: at, saves: 0 });
      const s = out.get(key); s.saves++; if (at < s.first) s.first = at; if (at > s.last) s.last = at;
    }
    return [...out.values()].sort((a, b) => a.day.localeCompare(b.day) || a.first.localeCompare(b.first)).slice(0, 30);
  }
  // { code, folder, name, kind: working|pdf|other, day } for a file in a job folder; null for the rest.
  function fileOf(name, url, modified) {
    let path = ''; try { path = decodeURIComponent(String(url || '')); } catch (e) { path = String(url || ''); }
    const m = /\/((PM|PR)[\s-]?(\d{3,4})-(\d{2})[^/]*)\//i.exec(path);
    name = String(name || path.split('/').pop() || '');
    const ext = lower((/\.([a-z0-9]+)$/i.exec(name) || [])[1]);
    if (!m || !ext || IGNORED.test(ext) || name.startsWith('~$') || /\/1\.3 Dashboard\//i.test(path)) return null;
    const pm = m[2].toUpperCase() === 'PM';
    return { code: pm ? 'PM' + m[3] : PROPOSALS, folder: m[1], name, kind: WORKING.test(ext) ? 'working' : ext === 'pdf' ? 'pdf' : 'other', day: String(modified || '').slice(0, 10) };
  }

  // opts: { index, aliases: [{ ref | subject, code }], me: sign-in address, domain: 'qapm.com', events: from fetchCalendar, files: from fetchFiles }
  // Gives groups, most emails first:
  // { id, label, n, sent, domains, refs, subjects, text, code, name, source: number|proposal|remembered|suggested|none, candidates }
  function group(messages, opts) {
    const index = opts.index, mine = lower(opts.me), home = '@' + lower(opts.domain || '');
    const convs = new Map();
    for (const m of messages || []) {
      const from = lower(m.from && m.from.emailAddress && m.from.emailAddress.address);
      if (m.isDraft || !m.subject || (from !== mine && SKIP_SENDER.test(from))) continue;
      const subject = cleanSubject(m.subject);
      const key = m.conversationId || lower(subject);
      if (!convs.has(key)) convs.set(key, { subject, n: 0, sent: 0, domains: new Set(), text: subject, body: '', emails: [], meetings: [] });
      const c = convs.get(key);
      c.n++; if (from === mine) c.sent++;
      // Kept for Claude: who, when, and the first lines. The newest twenty of a thread are enough.
      c.emails.push({ from: from === mine ? 'me' : from, date: String(m.receivedDateTime || '').slice(0, 16), subject: String(m.subject || '').slice(0, 200), preview: String(m.bodyPreview || '').slice(0, 400) });
      if (c.emails.length > 20) c.emails.shift();
      const others = [from].concat((m.toRecipients || []).map(r => lower(r.emailAddress && r.emailAddress.address)));
      for (const a of others) if (a && a.includes('@') && !a.endsWith(home)) c.domains.add(a.split('@')[1]);
      if (c.text.length < 1500) { const b = ' ' + String(m.bodyPreview || '').slice(0, 300); c.text += b; c.body += b; }
    }
    // Meetings join the emails: one with the same subject as a thread belongs with that thread,
    // and every meeting is then matched to a project in the same way.
    const bySubjectKey = new Map([...convs.entries()].map(([k, c]) => [lower(c.subject), k]));
    for (const e of opts.events || []) {
      const subject = cleanSubject(e.subject);
      const key = bySubjectKey.get(lower(subject)) || 'meeting:' + lower(subject);
      if (!convs.has(key)) convs.set(key, { subject, n: 0, sent: 0, domains: new Set(), text: subject, body: '', emails: [], meetings: [] });
      const c = convs.get(key);
      c.meetings.push({ subject: e.subject, date: e.date, hours: e.hours, where: e.where });
      for (const a of e.people) if (a.includes('@') && !a.endsWith(home)) c.domains.add(a.split('@')[1]);
      if (c.text.length < 1500) { const b = ' ' + e.preview + ' ' + e.where; c.text += b; c.body += b; }
    }
    const byRef = new Map(), bySubject = new Map();
    for (const a of opts.aliases || []) { if (a.ref) byRef.set(String(a.ref).toUpperCase(), a.code); if (a.subject) bySubject.set(lower(a.subject), a.code); }
    const groups = new Map();
    for (const c of convs.values()) {
      const codes = findCodes(c.text), refs = findRefs(c.subject);
      let code = '', source = 'none', candidates = [];
      if (codes.pm.length) { code = codes.pm[0]; source = 'number'; }
      else if (codes.pr.length) { code = PROPOSALS; source = 'proposal'; }
      else {
        const known = refs.map(r => byRef.get(r)).find(Boolean) || bySubject.get(lower(c.subject));
        if (known) { code = known; source = 'remembered'; }
        else { candidates = suggest(index, c.subject, c.body); if (candidates.length) source = 'suggested'; }
      }
      // Threads with the same job number are one group; so are threads sharing a client's reference.
      const id = code ? 'code:' + lower(code) : refs.length ? 'ref:' + refs[0] : 'conv:' + lower(c.subject);
      if (!groups.has(id)) groups.set(id, { id, label: c.subject, n: 0, sent: 0, domains: new Set(), refs: new Set(), subjects: [], text: '', emails: [], meetings: [], files: [], code, source, candidates });
      const g = groups.get(id);
      if (!g.candidates.length && candidates.length) { g.candidates = candidates; if (g.source === 'none') g.source = 'suggested'; }
      g.n += c.n; g.sent += c.sent;
      c.domains.forEach(d => g.domains.add(d)); refs.forEach(r => g.refs.add(r));
      if (g.subjects.length < 6 && !g.subjects.includes(c.subject)) g.subjects.push(c.subject);
      if (g.text.length < 3000) g.text += c.text + '\n';
      g.emails = g.emails.concat(c.emails).sort((a, b) => a.date.localeCompare(b.date)).slice(-20);
      g.meetings = g.meetings.concat(c.meetings).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 15);
    }
    // Files join the row of their project; a project with files and nothing else gets a row of its own.
    for (const f of opts.files || []) {
      const id = 'code:' + lower(f.code);
      if (!groups.has(id)) groups.set(id, { id, label: f.folder.replace(/^P[MR][\s-]?\d{3,4}-\d{2}[\s_-]*/i, '') || f.folder, n: 0, sent: 0, domains: new Set(), refs: new Set(), subjects: [], text: '', emails: [], meetings: [], files: [], code: f.code, source: 'files', candidates: [] });
      groups.get(id).files.push({ name: f.name, kind: f.kind, day: f.day, saves: f.saves || [] });
    }
    return [...groups.values()].map(g => {
      const p = g.code ? index.byCode.get(lower(g.code)) : null;
      return Object.assign(g, { domains: [...g.domains], refs: [...g.refs], name: p ? p.name : '', label: p ? p.name : g.label, meetingHours: g.meetings.reduce((s, m) => s + m.hours, 0),
        fileDays: [...new Set(g.files.map(f => f.day))].sort(), workingFiles: g.files.filter(f => f.kind === 'working').length, fileSessions: sessionsOf(g.files) });
    }).sort((a, b) => rank(a) - rank(b) || (b.n + b.meetings.length * 20 + b.workingFiles * 3 + b.files.length) - (a.n + a.meetings.length * 20 + a.workingFiles * 3 + a.files.length));
  }

  // Matched groups first, then those with suggestions, then the rest.
  // Anything with a meeting is always worth a row: it is time that was certainly spent.
  const rank = g => (g.code ? 0 : g.candidates.length || g.meetings.length ? 1 : 2);

  // After the person confirms a group belongs to a project: remember the client's references and
  // the subject, so the same thing is matched without asking next time.
  function learn(aliases, g, code) {
    const out = (aliases || []).slice(), has = a => out.some(x => (a.ref && x.ref === a.ref) || (a.subject && x.subject === a.subject));
    for (const ref of g.refs || []) if (!has({ ref })) out.push({ ref, code });
    for (const s of g.subjects || []) { const subject = lower(s); if (subject && !has({ subject })) out.push({ subject, code }); }
    for (const a of out) if (((g.refs || []).includes(a.ref)) || (g.subjects || []).map(lower).includes(a.subject)) a.code = code;
    return out.slice(-800);
  }

  // A starting note for the timesheet line, until Claude writes a proper one.
  function note(g) {
    const m = g.meetings && g.meetings.length ? g.meetings.length + (g.meetings.length === 1 ? ' meeting (' : ' meetings (') + g.meetingHours + ' h)' : '';
    const e = g.n ? g.n + (g.n === 1 ? ' email' : ' emails') : '';
    const f = g.files && g.files.length ? g.files.length + (g.files.length === 1 ? ' file saved' : ' files saved') : '';
    const what = g.subjects.length ? g.subjects.slice(0, 3) : (g.files || []).filter(x => x.kind === 'working').concat((g.files || []).filter(x => x.kind !== 'working')).slice(0, 3).map(x => x.name);
    return [m, e, f].filter(Boolean).join(', ') + ': ' + what.join('; ');
  }

  return { cleanSubject, findCodes, findRefs, buildIndex, suggest, fetchWeek, fetchCalendar, fetchFiles, fetchSaves, sessionsOf, fileOf, group, learn, note, PROPOSALS };
});
