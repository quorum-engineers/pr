// The RSD Technology weekly timesheet for people who work through that agency. They fill in the days
// on the Timesheet page; when a director approves the week this makes RSD's own sheet as a one-page
// PDF with the director's signature on it.
//
// RSD's week runs Saturday to Friday, so its Saturday and Sunday are the two days BEFORE the Monday
// our week is named by. Nothing personal is in this file: payroll numbers, the logo and who may
// approve are in Timesheets/Admin/rsd.json, and a signature is in its owner's own OneDrive.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./timesheets-api'));
  else root.qprRsd = factory(root.qprTimesheets);
})(typeof self !== 'undefined' ? self : this, function (T) {
  'use strict';
  const DAYS = ['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THUR', 'FRI'];
  const ROWS = [['normal', 'Normal Time'], ['overtime', 'Overtime'], ['other', 'Other (please specify)'], ['travel', 'Travel/Mileage']];
  const blank = () => ({ normal: ['', '', '', '', '', '', ''], overtime: ['', '', '', '', '', '', ''], other: ['', '', '', '', '', '', ''], travel: ['', '', '', '', '', '', ''], otherWhat: '', notes: '' });
  const dateOf = (week, i) => T.addDays(week, i - 2);
  const friday = week => dateOf(week, 6);
  const uk = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
  const r2 = x => Math.round(x * 100) / 100;
  // Hours in a cell; "H" (holiday) and "0" (unpaid absence) are RSD's own marks and count as none.
  const num = v => { const s = String(v == null ? '' : v).trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : 0; };
  const sum = row => r2((row || []).reduce((a, v) => a + num(v), 0));

  // What has to be right before the week can be submitted or signed. [] when all is well.
  function problems(ts) {
    const d = (ts && ts.rsd) || blank(), out = [];
    for (const k of ['normal', 'overtime']) for (let i = 0; i < 7; i++) {
      const s = String(d[k][i] == null ? '' : d[k][i]).trim();
      if (s && !/^h$/i.test(s) && !/^\d+([.,]\d+)?$/.test(s)) out.push(DAYS[i] + ': write hours as a number, or H for holiday.');
      else if (num(s) > 24) out.push(DAYS[i] + ': more than 24 hours.');
    }
    const days = r2(sum(d.normal) + sum(d.overtime)), proj = r2(T.totalHours(ts));
    if (!days && !d.normal.some(v => /^h$/i.test(String(v).trim()))) out.push('Fill in the days on the RSD sheet.');
    else if (Math.abs(days - proj) > 0.01) out.push('The RSD days add up to ' + days + ' h and the projects to ' + proj + ' h. They have to match.');
    if ((d.other || []).some(v => String(v || '').trim()) && !String(d.otherWhat || '').trim()) out.push('Say what "Other" is for, for example car parking.');
    return out;
  }

  // ----- a small PDF: Helvetica text, lines and JPEG pictures -----
  const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const B = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  // Letters the PDF's own fonts do not have are written without their accent, or as "?".
  const latin = s => String(s == null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7e\xa1-\xff]/g, c => { const x = c.normalize('NFD').replace(/[^\x20-\x7e]/g, ''); return x || '?'; });
  const width = (s, size, bold) => [...s].reduce((a, c) => a + ((bold ? B : W)[c.charCodeAt(0) - 32] || 556), 0) * size / 1000;

  // o: { name, payroll, task, week, client, order, rsd (the rows), logo, sign: { bytes, w, h } JPEGs or
  //      null, by, position, signedOn "2026-12-18" }. Returns the file's bytes.
  function pdf(o) {
    const K = 595.28 / 909, PH = 841.89, y = v => PH - v * K, ops = [];
    const f = n => String(Math.round(n * 100) / 100);
    const line = (x1, y1, x2, y2, w) => ops.push(f(w || 0.9) + ' w ' + f(x1 * K) + ' ' + f(y(y1)) + ' m ' + f(x2 * K) + ' ' + f(y(y2)) + ' l S');
    const box = (x1, y1, x2, y2) => { line(x1, y1, x2, y1); line(x1, y2, x2, y2); line(x1, y1, x1, y2); line(x2, y1, x2, y2); };
    // Text by its baseline, in points; it is made smaller when it would not fit.
    const text = (s, x1, x2, base, size, bold, align) => {
      s = latin(s); if (!s) return;
      const room = (x2 - x1) * K - 4; let z = size, n = width(s, z, bold); if (n > room) { z = Math.max(4, z * room / n); n = width(s, z, bold); }
      const x = align === 'c' ? (x1 + x2) / 2 * K - n / 2 : x1 * K + 2;
      ops.push('BT /' + (bold ? 'B' : 'R') + ' ' + f(z) + ' Tf ' + f(x) + ' ' + f(y(base)) + ' Td (' + s.replace(/[\\()]/g, c => '\\' + c) + ') Tj ET');
    };
    const para = (s, x1, x2, top, size, bold, step) => { let row = ''; const rows = []; for (const w of latin(s).split(' ')) { if (row && width(row + ' ' + w, size, bold) > (x2 - x1) * K - 5) { rows.push(row); row = w; } else row = row ? row + ' ' + w : w; } rows.push(row); rows.forEach((r, i) => text(r, x1, x2, top + 13 + i * step, size, bold)); return rows.length; };
    const pics = [];
    // A picture inside a box, as large as fits, centred.
    const pic = (p, x1, y1, x2, y2) => { if (!p) return; const s = Math.min((x2 - x1) / p.w, (y2 - y1) / p.h), w = p.w * s, h = p.h * s, id = 'P' + pics.length; pics.push(p); ops.push('q ' + f(w * K) + ' 0 0 ' + f(h * K) + ' ' + f((x1 + x2 - w) / 2 * K) + ' ' + f(y((y1 + y2 + h) / 2)) + ' cm /' + id + ' Do Q'); };

    const L = 84, R = 832, M = 263, C = [263, 333, 402, 472, 541, 611, 680, 750, 832];
    pic(o.logo, L + 2, 70, R - 2, 166);
    if (!o.logo) text('RSD TECHNOLOGY', L, R, 128, 20, true, 'c');
    box(L, 67, R, 1205); line(L, 168, R, 168); line(L, 205, R, 205); line(L, 250, R, 250); line(L, 267, R, 267);
    text('WEEKLY TIMESHEET', L, R, 200, 26, true, 'c');
    text('Payroll/Admin Office: 134 Nantwich Road, Crewe, CW2 6AX.     Tel. 01270 215910      Fax. 01270 253831', L, R, 221, 9, true);
    text('Email: admin@rsd.uk.com', L, R, 245, 9, true);
    [['NAME:', o.name, 267, 307, R], ['PAYROLL NO:', o.payroll, 307, 346, 541], ['W/E Friday:', uk(friday(o.week)), 346, 385, 541], ['RSD Client:', o.client, 385, 433, 541], ['Order no./Job ref:', o.order, 433, 473, 541]].forEach(r => {
      const mid = (r[2] + r[3]) / 2; text(r[0], L, M, mid + 4, 9, true); text(r[1], M, r[4], mid + 8, 14, false, 'c');
      line(L, r[3], r[4], r[3]); line(r[4], r[2], r[4], r[3]);
    });
    line(M, 267, M, 473); line(680, 307, 680, 346); line(680, 346, R, 346); line(750, 307, 750, 346);
    text('Task No.', 680, 750, 330, 9, true); text(o.task, 750, R, 336, 16, false, 'c');
    line(L, 490, R, 490); line(L, 507, R, 507);
    DAYS.concat('TOTAL').forEach((d, i) => text(d, C[i], C[i + 1], 503, 9, true, 'c'));
    const d = Object.assign(blank(), o.rsd);
    ROWS.forEach(([k, name], i) => {
      const top = 507 + i * 50.25, bot = top + 50.25, mid = (top + bot) / 2, hours = k === 'normal' || k === 'overtime';
      text(name, L, M, k === 'other' && d.otherWhat ? mid - 6 : mid + 4, 9, true); if (k === 'other') text(d.otherWhat, L, M, mid + 14, 9, false);
      d[k].forEach((v, j) => { const s = String(v == null ? '' : v).trim(); text(hours && /^\d/.test(s) ? num(s).toFixed(2) : s.toUpperCase() === 'H' ? 'H' : s, C[j], C[j + 1], mid + 9, 16, false, 'c'); });
      const filled = d[k].filter(v => String(v == null ? '' : v).trim());
      if (hours ? filled.length : filled.length && filled.every(v => /^\d+([.,]\d+)?$/.test(String(v).trim()))) text(hours ? sum(d[k]).toFixed(2) : String(sum(d[k])), C[7], C[8], mid + 9, 16, false, 'c');
      line(L, bot, R, bot);
    });
    C.slice(0, 8).forEach(x => line(x, 490, x, 708));
    line(L, 725, R, 725); text('Notes/Additional Information:', L, R, 740, 9, true); para(d.notes, L, R, 744, 10, false, 16);
    line(L, 815, R, 815); line(M, 815, M, 991);
    text("Auth'd Client Signature:", L, M, 857, 9, true); pic(o.sign, M + 10, 819, R - 10, 889);
    [['Print Client Name:', o.by, 893, 928], ['Position:', o.position, 928, 959], ['Date:', o.signedOn ? uk(o.signedOn) : '', 959, 991]].forEach(r => { const mid = (r[2] + r[3]) / 2; line(L, r[2], R, r[2]); text(r[0], L, M, mid + 4, 9, true); text(r[1], M, R, mid + 7, 13, false, 'c'); });
    line(L, 991, R, 991); line(L, 1008, R, 1008); text('NOTE TO CLIENT - PLEASE RETAIN A COPY  FOR YOUR RECORDS', L, R, 1004, 9, true, 'c');
    [['TIMESHEETS MUST REACH RSD PAYROLL OFFICE, CREWE, BY 12NOON TUESDAY TO ENSURE YOUR PAY/REMITTANCE IS PAID INTO YOUR BANK/BUILDING SOCIETY ACCOUNT BY FRIDAY (or next working day if a Bank Holiday).  Only timesheets sent via email will be acknowledged if received.', 1008, 1076],
      ['ALL TIME WORKED MUST BE STATED IN DAYS, OR HOURS, OR PART THEREOF (excluding breaks) AND TOTALS CORRECTLY COMPLETED.', 1076, 1128],
      ['ABSENCES MUST BE RECORDED CLEARLY - H = HOLIDAY, 0 = UNPAID ABSENCES - AND MUST BE NOTIFIED IN ADVANCE - ALL ACCRUED HOLIDAYS MUST BE TAKEN BY 31 DECEMBER', 1128, 1179],
      ['PLEASE RETAIN A COPY OF YOUR COMPLETED & AUTHORISED TIMESHEET FOR YOUR RECORDS', 1179, 1205]].forEach(p => { para(p[0], L, R, p[1], 9, true, 18); line(L, p[1], R, p[1]); });

    // The file itself. Offsets are counted in bytes, so everything is one byte per character.
    const parts = [], at = []; let size = 0;
    const add = x => { const b = typeof x === 'string' ? Uint8Array.from(x, c => c.charCodeAt(0) & 255) : x; parts.push(b); size += b.length; };
    const obj = (n, head, body) => { at[n] = size; add(n + ' 0 obj\n' + head); if (body) { add('\nstream\n'); add(body); add('\nendstream'); } add('\nendobj\n'); };
    const content = ops.join('\n');
    add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Contents 4 0 R /Resources << /Font << /R 5 0 R /B 6 0 R >> /XObject << ' + pics.map((p, i) => '/P' + i + ' ' + (8 + i) + ' 0 R').join(' ') + ' >> >> >>');
    obj(4, '<< /Length ' + content.length + ' >>', content);
    obj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); obj(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    obj(7, '<< /Title (' + latin('RSD timesheet, week ending ' + uk(friday(o.week))).replace(/[\\()]/g, '') + ') /Producer (Quorum Dashboard) >>');
    pics.forEach((p, i) => obj(8 + i, '<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.bytes.length + ' >>', p.bytes));
    const n = 8 + pics.length, xref = size;
    add('xref\n0 ' + n + '\n0000000000 65535 f \n' + at.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + n + ' /Root 1 0 R /Info 7 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    const all = new Uint8Array(size); let k = 0; parts.forEach(b => { all.set(b, k); k += b.length; });
    return all;
  }

  // ----- the data: settings, approving and emailing -----
  const lower = s => String(s || '').trim().toLowerCase();
  const fileName = week => 'Week Ending ' + friday(week) + '.pdf';
  const base64 = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
  // The approver's own OneDrive: nobody else can open it, managers included.
  const SIGN = '/me/drive/root:/Quorum%20Dashboard/RSD%20signature.jpg';

  // deps: { graph, api (timesheets-api), config, auth, now() }
  function create(deps) {
    const { graph, api } = deps, me = () => lower(deps.auth.status().account);
    const at = rel => '/drives/' + deps.config.dataDrive + '/root:/' + ('Timesheets/' + rel).split('/').map(encodeURIComponent).join('/');
    const folder = upn => 'People/' + lower(upn) + '/RSD/';

    async function isRsd() { const r = await api.readJson('People/' + me() + '/rsd.json'); return !!(r && r.value && r.value.on); }
    async function settings() {
      const r = await api.readJson('Admin/rsd.json'), v = (r && r.value) || {};
      return { client: v.client || 'Quorum', logo: v.logo || '', approvers: v.approvers || [], people: v.people || [] };
    }
    async function saveSettings(s) {
      const had = (await settings()).people.map(p => p.upn);
      const clean = {
        schema: 1, client: String(s.client || 'Quorum').trim(), logo: s.logo || '',
        approvers: s.approvers.map(a => ({ upn: lower(a.upn), name: String(a.name || '').trim(), position: String(a.position || '').trim() })).filter(a => a.upn && a.name),
        people: s.people.map(p => ({ upn: lower(p.upn), name: String(p.name || '').trim(), payroll: String(p.payroll || '').trim(), task: String(p.task || '').trim(), email: lower(p.email) || lower(p.upn) })).filter(p => p.upn && p.name)
      };
      const bad = clean.people.map(p => p.email).concat(clean.approvers.map(a => a.upn)).find(x => !/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/.test(x));
      if (bad) throw new Error('"' + bad + '" is not an email address.');
      await api.writeJson('Admin/rsd.json', clean);
      const now = clean.people.map(p => p.upn);
      for (const u of now) await api.writeJson('People/' + u + '/rsd.json', { on: true });
      for (const u of had.filter(x => !now.includes(x))) await api.writeJson('People/' + u + '/rsd.json', { on: false });
      return clean;
    }

    async function signature() { try { const f = await graph.get(SIGN); return await graph.bytes(f['@microsoft.graph.downloadUrl']); } catch (e) { if (e.status === 404) return null; throw e; } }
    const saveSignature = bytes => graph.put(SIGN + ':/content', bytes, 'image/jpeg');

    const weekAt = (upn, week) => 'People/' + lower(upn) + '/' + week + '.json';
    const save = (upn, ts, tag) => graph.putText(at(weekAt(upn, ts.week)) + ':/content', JSON.stringify(ts, null, 2), tag);

    // Signs one person's submitted week. seen: the timesheet as the approver has it on screen; when
    // the person has changed it since, nothing is signed. make(details) returns the PDF's bytes.
    async function approve(cfg, person, seen, make) {
      const who = cfg.people.find(p => p.upn === lower(person.upn)), by = cfg.approvers.find(a => a.upn === me());
      if (!who) throw new Error('This person is not set up for RSD timesheets.');
      if (!by) throw new Error('Only the approvers named under RSD setup can sign.');
      if (who.upn === me()) throw new Error('Somebody else has to approve your own timesheet.');
      const now = await api.readJson(weekAt(person.upn, seen.week)), ts = now && now.value;
      if (!ts || ts.status === 'draft') throw new Error('The timesheet has been reopened. Wait until it is submitted again.');
      if (ts.updatedAt !== seen.updatedAt) throw new Error('The timesheet changed after you opened it. Press Refresh and look at it again.');
      const wrong = problems(ts); if (wrong.length) throw new Error(wrong.join(' '));
      const when = deps.now(), day = [when.getFullYear(), String(when.getMonth() + 1).padStart(2, '0'), String(when.getDate()).padStart(2, '0')].join('-');
      const bytes = make({ name: who.name, payroll: who.payroll, task: who.task, week: ts.week, client: cfg.client, order: '', rsd: ts.rsd, by: by.name, position: by.position, signedOn: day });
      const out = Object.assign({}, ts, { rsd: Object.assign({}, ts.rsd, { approval: { at: when.toISOString(), upn: by.upn, by: by.name, file: fileName(ts.week), to: who.email } }), updatedAt: when.toISOString() });
      // The timesheet is marked first, and only if it is still the version that was checked. So a
      // signed sheet never exists for hours the approver has not seen.
      try { await save(person.upn, out, now.tag); }
      catch (e) { if (e.status === 412) throw new Error('The timesheet changed while you were signing. Press Refresh and look at it again.'); throw e; }
      try { await graph.put(at(folder(person.upn) + fileName(ts.week)) + ':/content', bytes, 'application/pdf'); }
      catch (e) { await save(person.upn, Object.assign({}, ts, { updatedAt: when.toISOString() })).catch(() => {}); throw new Error('The signed sheet could not be saved: ' + (e.message || e)); }
      return { ts: out, bytes, who };
    }

    const letter = (name, to, week, bytes) => ({
      subject: 'RSD timesheet, week ending ' + uk(friday(week)),
      body: { contentType: 'Text', content: 'Hi ' + name.split(' ')[0] + ',\n\nPlease find attached your approved RSD timesheet for the week ending ' + uk(friday(week)) + '.\n\nKind regards,\n' + deps.auth.status().name },
      toRecipients: [{ emailAddress: { address: to } }],
      attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: fileName(week), contentType: 'application/pdf', contentBytes: base64(bytes) }]
    });
    // Sends the signed sheet from the approver's own mailbox. Without the permission to send, it is
    // left in their Drafts instead. Any other failure is passed on and nothing is tried again by
    // itself, because the first message may have gone.
    async function email(ts, person, name, bytes) {
      const to = ts.rsd.approval.to, m = letter(name, to, ts.week, bytes); let token = '';
      try { token = await deps.auth.sendToken(); } catch (e) { if (e.code !== 'cannot-send') throw e; }
      const how = {};
      if (token) {
        try { await graph.call('POST', '/me/sendMail', { message: m, saveToSentItems: true }, undefined, { Authorization: 'Bearer ' + token }); how.sentAt = deps.now().toISOString(); }
        catch (e) { if (e.status !== 403) throw e; token = ''; }
      }
      if (!token) { const d = await graph.call('POST', '/me/messages', m); how.draft = (d && d.webLink) || 'yes'; }
      const out = Object.assign({}, ts, { rsd: Object.assign({}, ts.rsd, { approval: Object.assign({}, ts.rsd.approval, how) }) });
      // The note that it was sent is only a record: failing to write it must not look like not sending.
      // It is not written over a timesheet that has been reopened in the meantime.
      try { const now = await api.readJson(weekAt(person.upn, ts.week)); if (!now || !now.value || now.value.updatedAt !== ts.updatedAt) throw new Error('changed'); await save(person.upn, out, now.tag); }
      catch (e) { how.unrecorded = true; }
      return { ts: out, how };
    }
    // The signed sheet, for the person themself or a manager.
    async function sheet(upn, week) { const f = await graph.get(at(folder(upn || me()) + fileName(week))); return graph.bytes(f['@microsoft.graph.downloadUrl']); }

    return { isRsd, settings, saveSettings, signature, saveSignature, approve, email, sheet };
  }

  return { DAYS, ROWS, blank, dateOf, friday, uk, num, sum, problems, pdf, fileName, create };
});
