// Rules shared by the desktop app and the web version. Pure functions and patterns only:
// no file system, no Electron, no browser objects. Loads with require() in Node and with a
// <script> tag in the browser (as window.qprRules).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DASH_DIR = '1. Admin/1.3 Dashboard';
  const CORR_DIR = '1. Admin/1.1 Client correspondence';
  const PR_RE = /^PR\d{3}-\d{2}/i;

  // Desk study (the qpm-desk-study skill): desk_study.json and the report, in the PR folder.
  const BRIEF_DIR = '2. Incoming/Brief';
  const DESK_FILE = 'desk_study.json';
  const DESK_REPORT = '00_Desk_Study_Report.pdf';
  // What the screen shows of desk_study.json, or null when there is none. The file is written by
  // Claude from web pages, so only known values and plain, shortened text are passed on.
  function deskStudy(j) {
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
    const s = (v, n) => String(v == null || typeof v === 'object' ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
    const one = (v, list) => { const x = s(v, 20).toLowerCase(); return list.includes(x) ? x : ''; };
    const status = one(j.status, ['complete', 'partial', 'needs_address']);
    const list = v => (Array.isArray(v) ? v : []).map(x => s(x, 80)).filter(Boolean);
    const loc = j.location && typeof j.location === 'object' ? j.location : null;
    return {
      status,
      risk: status === 'needs_address' ? '' : one(j.overall_risk, ['green', 'amber', 'red']),
      flags: list(j.flags).slice(0, 8),
      runDate: /^\d{4}-\d{2}-\d{2}$/.test(s(j.run_date, 10)) ? s(j.run_date, 10) : '',
      failed: list(j.sources_failed).length,
      // Where the desk study looked: usually the middle of the postcode, not the plot itself.
      location: loc && isFinite(loc.lat) && isFinite(loc.lon) && loc.lat !== null && loc.lon !== null ? { lat: Number(loc.lat), lon: Number(loc.lon), exact: !/postcode/i.test(s(loc.basis, 80) || 'postcode') } : null,
      // Only the file name is used: the report is looked for in the Brief folder itself.
      reportName: s(j.report, 300).split(/[\\/]/).pop() || DESK_REPORT
    };
  }

  // Dated PRs first by due date, then the rest by PR number.
  function comparePrs(a, b) {
    return ((a.due ? 0 : 1) - (b.due ? 0 : 1)) ||
      (a.due && b.due ? a.due.localeCompare(b.due) : 0) ||
      String(a.num).localeCompare(String(b.num));
  }

  // Fee proposal file names.
  // "Engineering Fees": some proposals are issued as "QPM Engineering Fees - <address>.pdf".
  const FEE_NAME = /(fee\s*proposal|quorum fee|fee quote|engineering fees?\b)/i;
  const FEE_PDF = /fee proposal.*\.pdf$/i;
  const TEMPLATE_NAME = /(RESIDENTIAL|COMMERCIAL) ADDRESS/i;
  function revOf(name) { const m = /rev(?:ision)?[\s_.-]*([A-Z])(?![a-z])/i.exec(name); return m ? m[1].toUpperCase() : ''; }

  // Issued proposals. files: what is in a PR's Client correspondence folder, each { name, mtimeMs, ... }.
  // Issued = a fee proposal PDF that is not a draft. Gives { pdfs (newest first), latest, rev, source }
  // or null when nothing has been issued. source is the Word or PowerPoint file the latest PDF came from.
  function issuedFrom(files) {
    const pdfs = (files || []).filter(f => /\.pdf$/i.test(f.name) && FEE_NAME.test(f.name) && !/draft/i.test(f.name))
      .map(f => Object.assign({}, f, { rev: revOf(f.name) }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (!pdfs.length) return null;
    const latest = pdfs[0];
    const base = latest.name.replace(/\.pdf$/i, '').toLowerCase();
    const srcs = files.filter(f => /\.(docx|pptx)$/i.test(f.name) && FEE_NAME.test(f.name) && !TEMPLATE_NAME.test(f.name) && !f.name.startsWith('~$'));
    const newest = list => list.slice().sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
    const source = srcs.find(f => f.name.replace(/\.(docx|pptx)$/i, '').toLowerCase() === base) ||
      newest(srcs.filter(f => !/draft/i.test(f.name))) || newest(srcs) || null;
    return { pdfs, latest, rev: latest.rev, source };
  }
  // "PR369-26_Example House" -> { num: "PR369-26", rest: "Example House" }
  function splitFolder(name) {
    const m = /^(PR\d{3}-\d{2})[\s_-]*(.*)$/i.exec(name);
    return m ? { num: m[1].toUpperCase(), rest: m[2] } : { num: name, rest: name };
  }
  // Issued list order, by PR number: year first (PR012-27 comes after PR380-26), then the number.
  function compareIssued(a, b) {
    const key = x => { const m = /^PR(\d{3})-(\d{2})/i.exec(x.num); return m ? Number(m[2]) * 1000 + Number(m[1]) : 0; };
    return (key(a) - key(b)) || String(a.folderName).localeCompare(String(b.folderName));
  }

  // " DRAFT" at the end of a file name, before the extension. Issuing takes it out.
  const DRAFT_TAG = /[\s_-]*DRAFT(?=\.[^.]+$)/i;
  function issuedName(name) { return String(name).replace(DRAFT_TAG, ''); }

  // Puts our text at the top of a reply body, above the quoted original.
  function mergeBody(existingHtml, ourHtml) {
    const b = String(existingHtml || '');
    const m = /<body[^>]*>/i.exec(b);
    return m ? b.slice(0, m.index + m[0].length) + ourHtml + b.slice(m.index + m[0].length) : ourHtml + b;
  }

  // Chooses the enquiry among mailbox search hits: subject contains the key, sender preferred, newest first.
  function pickEnquiry(messages, key, sender) {
    const k = String(key || '').toLowerCase(), s = String(sender || '').toLowerCase();
    const hits = (messages || []).filter(m => !m.isDraft && String(m.subject || '').toLowerCase().includes(k));
    const addr = m => String((m.from && m.from.emailAddress && m.from.emailAddress.address) || '').toLowerCase();
    const from = hits.filter(m => s && addr(m) === s);
    const pool = from.length ? from : hits;
    pool.sort((a, b) => String(b.receivedDateTime || '').localeCompare(String(a.receivedDateTime || '')));
    return pool[0] || null;
  }

  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  // The covering email never states the fee: it is in the attached proposal. Briefs written before
  // 27 December 2026 have it in the text, so a paragraph about the fee is left out here; where the
  // same paragraph also says thank you or that the proposal is attached, only its sentences with a
  // figure go. What is left always says that the proposal is attached.
  function coverText(text) {
    let cut = false;
    const out = String(text || '').split(/\r?\n[ \t]*\r?\n/).map(p => {
      if (!/£\s*\d/.test(p)) return p;
      cut = true;
      if (!/\b(attach|thank)/i.test(p)) return '';
      return p.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(s => !/£\s*\d/.test(s)).join(' ');
    }).filter(p => p.trim());
    if (cut && !/\battach/i.test(out.join(' '))) {
      const line = 'Please find our fee proposal attached.', thanks = out.findIndex(p => /\bthank(s| you)( very much)? for\b/i.test(p));
      if (thanks >= 0) out[thanks] += (/[.!?]\s*$/.test(out[thanks]) ? ' ' : '. ') + line;
      else out.splice(/^(hi|hello|dear|good)\b/i.test(out[0] || '') && out[0].length < 60 ? 1 : 0, 0, 'Thank you for your enquiry. ' + line);
    }
    return out.join('\n\n');
  }
  // The covering email as HTML, in the font Outlook uses.
  function bodyHtml(text) {
    return '<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">' +
      String(text).split(/\n\n+/).map(p => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
  }

  // ----- Prompts handed to Claude desktop. They point Claude at the PR folder and tell it to keep
  // 1. Admin\1.3 Dashboard\brief.json up to date, so the dashboard refreshes on its own.
  // "where" is a line or two saying where the PR folder is; each version writes its own.
  const BRIEF_RULES =
    'Dashboard file: 1. Admin\\1.3 Dashboard\\brief.json in the PR folder. Keep its existing structure (schema 1). ' +
    'After you change the fee proposal, update in brief.json: draft.file, draft.date, draft.pages (page images saved as ' +
    '1. Admin\\1.3 Dashboard\\previews\\fee-proposal-N.jpg, one per page, about 1100 px wide), fee.rows, fee.total, fee.basis, ' +
    'reply.body (a short covering email: thank you, the fee proposal is attached; never state the fee in it), updated (ISO time) and updatedBy ("Claude"). Do not touch decision.json.';

  function promptDraft(pr, where) {
    return [
      'Prepare a Quorum fee proposal draft for ' + pr.num + ' ' + pr.title + '.',
      'Client: ' + pr.client + (pr.contact ? ' (' + pr.contact + ')' : ''),
      where,
      '',
      'Please:',
      '1. Read the enquiry in 1. Admin\\1.1 Client correspondence and the drawings in 2. Incoming.',
      '2. Use the qpm-fee-proposal skill: it sets the format for this lead (' + (pr.lead || 'not stated') + '), the clauses, lump-sum fees and the file name.',
      '3. Save the draft in 1. Admin\\1.1 Client correspondence.',
      '4. ' + BRIEF_RULES,
      '5. List the assumptions I should check.',
      'Do not send anything to the client.'
    ].join('\n');
  }

  // Revising a proposal that has already been issued: a new revision beside the issued files.
  function nextRev(rev) { return rev ? String.fromCharCode(Math.min(90, rev.charCodeAt(0) + 1)) : 'A'; }
  function promptUprev(item, note, where) {
    const next = nextRev(item.rev);
    const src = item.source ? item.source.name : '(no Word or PowerPoint source found: rebuild from the PDF)';
    return [
      'Revise an issued Quorum fee proposal: ' + item.num + ' ' + item.title + '.',
      where,
      'Issued PDF: 1. Admin\\1.1 Client correspondence\\' + item.latest.name + (item.rev ? ' (Revision ' + item.rev + ')' : ' (first issue)'),
      'Source file: ' + src,
      '',
      'Change requested:',
      String(note || '').trim(),
      '',
      'Please:',
      '1. Use the qpm-fee-proposal skill for the format and wording.',
      '2. Leave every issued file untouched. Copy the source file to a new file whose name ends " - Rev ' + next + ' DRAFT" and work on the copy.',
      '3. Apply the change, set the revision to ' + next + ' and today\'s date wherever the document shows them, and recalculate the totals.',
      '4. ' + BRIEF_RULES,
      '5. Tell me exactly what changed from the issued version and the new total.',
      'Do not send anything to the client.'
    ].join('\n');
  }

  // A claude:// link that opens a new Claude desktop chat with the prompt filled in. Empty when the
  // prompt is too long for a link; it is then pasted from the clipboard.
  function claudeLink(text) {
    const url = 'claude://claude.ai/new?q=' + encodeURIComponent(text);
    return url.length > 14000 ? '' : url;
  }

  return { coverText, issuedFrom, splitFolder, compareIssued, promptDraft, promptUprev, nextRev, claudeLink, DASH_DIR, CORR_DIR, BRIEF_DIR, DESK_FILE, DESK_REPORT, deskStudy, PR_RE, comparePrs, FEE_NAME, FEE_PDF, TEMPLATE_NAME, revOf, DRAFT_TAG, issuedName, mergeBody, pickEnquiry, bodyHtml };
});
