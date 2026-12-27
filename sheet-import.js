// Reads a timesheet somebody keeps in their own spreadsheet (.xlsx or .csv) and turns it into weeks
// of project hours. It copes with the layouts people here use: one or several weeks on a sheet, a
// column per day or one column of hours, the project's number and name in one cell or two.
// The file is read in this browser and is not sent anywhere. No browser objects are used apart from
// DecompressionStream, so scripts/check.js can run it in Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./timesheets-api'));
  else root.qprSheetImport = factory(root.qprTimesheets);
})(typeof self !== 'undefined' ? self : this, function (T) {
  'use strict';
  const MAX_BYTES = 15e6, MAX_PART = 60e6;

  // ----- the .xlsx file: a zip of XML parts -----
  async function unzip(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = bytes.length;
    let e = n - 22; while (e >= 0 && e > n - 65558 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0 || v.getUint32(e, true) !== 0x06054b50) throw new Error('This is not an Excel file.');
    const parts = new Map(); let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
      const nameLen = v.getUint16(p + 28, true), name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
      parts.set(name, { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), full: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) });
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return {
      names: [...parts.keys()],
      async bytes(name) {
        const f = parts.get(name); if (!f) return null;
        if (f.full > MAX_PART) throw new Error('The spreadsheet is too large to read here.');
        const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = bytes.subarray(from, from + f.size);
        if (f.method === 0) return raw;
        if (f.method !== 8) throw new Error('This Excel file is packed in a way the page cannot read.');
        return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      },
      async text(name) { const b = await this.bytes(name); return b ? new TextDecoder().decode(b) : ''; }
    };
  }
  const plain = s => String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const texts = x => [...x.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => plain(m[1])).join('');
  const colIndex = s => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;

  // -> [{ name, rows: [[value]] }], numbers as numbers and everything else as text.
  async function readXlsx(bytes) {
    const zip = await unzip(bytes);
    const book = await zip.text('xl/workbook.xml'), rels = await zip.text('xl/_rels/workbook.xml.rels');
    if (!book) throw new Error('This is not an Excel timesheet (.xlsx).');
    const target = new Map([...rels.matchAll(/<Relationship\s[^>]*>/g)].map(m => [(/\sId="([^"]+)"/.exec(m[0]) || [])[1], (/\sTarget="([^"]+)"/.exec(m[0]) || [])[1]]));
    const shared = [...(await zip.text('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
    const out = [];
    for (const m of book.matchAll(/<sheet\s[^>]*>/g)) {
      if (/\sstate="(hidden|veryHidden)"/.test(m[0])) continue;
      const t = target.get((/\sr:id="([^"]+)"/.exec(m[0]) || [])[1]); if (!t) continue;
      const xml = await zip.text(t.startsWith('/') ? t.slice(1) : 'xl/' + t), rows = [];
      for (const c of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = /(?:^|\s)r="([A-Z]+)(\d+)"/.exec(c[1]); if (!at || c[2] === undefined) continue;
        const type = (/(?:^|\s)t="(\w+)"/.exec(c[1]) || [])[1] || 'n', raw = (/<v[^>]*>([\s\S]*?)<\/v>/.exec(c[2]) || [])[1];
        let v = type === 'inlineStr' ? texts(c[2]) : raw === undefined ? '' : type === 's' ? shared[+raw] : type === 'n' ? Number(raw) : type === 'e' ? '' : plain(raw);
        if (typeof v === 'string') v = v.replace(/\s+/g, ' ').trim();
        if (v === '' || v === undefined || Number(at[2]) > 5000) continue;
        const r = Number(at[2]) - 1; while (rows.length <= r) rows.push([]);
        rows[r][colIndex(at[1])] = v;
      }
      out.push({ name: plain((/\sname="([^"]*)"/.exec(m[0]) || [])[1] || ''), rows });
    }
    return out;
  }
  function readCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0], sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [[]]; let cell = '', q = false;
    const end = () => { const s = cell.replace(/\s+/g, ' ').trim(); rows[rows.length - 1].push(s === '' ? undefined : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s); cell = ''; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && !cell) q = true;
      else if (c === sep) end();
      else if (c === '\n') { end(); rows.push([]); }
      else if (c !== '\r') cell += c;
    }
    end();
    return [{ name: '', rows }];
  }

  // ----- which week -----
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const weekOf = (y, m, d) => { const x = new Date(y, m, d); return x.getMonth() === m && x.getDate() === d ? T.mondayOf(x) : ''; };
  // The first date in the text -> the Monday of its week. near: a week to take the year from when
  // the text has none ("December 14-20").
  function weekFrom(text, near) {
    const s = String(text || ''); let m;
    if ((m = /\b(20\d\d)[-./](\d{1,2})[-./](\d{1,2})\b/.exec(s))) return weekOf(+m[1], +m[2] - 1, +m[3]);
    if ((m = /\b(\d{1,2})[-./](\d{1,2})[-./](20\d\d|\d\d)\b/.exec(s))) return weekOf(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]);
    const mon = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(s);
    if (mon) {
      const year = (/\b(20\d\d)\b/.exec(s) || [])[1], days = [...s.matchAll(/(?:^|[^\d])(\d{1,2})(?:st|nd|rd|th)?(?!\d)/g)].map(x => ({ d: +x[1], i: x.index }));
      const day = days.length && days[0].i < mon.index ? days[0] : days.find(x => x.i > mon.index);
      if (!day) return '';
      const month = MONTHS.indexOf(mon[1].toLowerCase());
      if (year) {
        // "28 Dec - 3 Jan 2027": the year belongs to the end of the week.
        const turn = month === 11 && /\bjan/i.test(s.slice(mon.index)) && s.indexOf(year) > s.search(/\bjan/i);
        return weekOf(+year - (turn ? 1 : 0), month, day.d);
      }
      const ref = Date.parse(near + 'T00:00:00Z'), y0 = Number(String(near).slice(0, 4));
      return [y0 - 1, y0, y0 + 1].map(y => weekOf(y, month, day.d)).filter(Boolean).sort((a, b) => Math.abs(Date.parse(a) - ref) - Math.abs(Date.parse(b) - ref))[0] || '';
    }
    // A date cell is a day count in the file.
    if ((m = /(?:^|\s)(4[4-9]\d{3}|5\d{4})(?:\.\d+)?(?:\s|$)/.exec(s))) {
      const x = new Date((+m[1] - 25569) * 864e5);
      // Within two years of the week on screen: a payroll number is not a date.
      if (Math.abs(x - Date.parse(near + 'T00:00:00Z')) > 750 * 864e5) return '';
      return weekOf(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
    }
    return '';
  }

  // ----- the hours -----
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const dayIn = v => (typeof v === 'string' && v.length < 24 ? DAYS.indexOf(v.slice(0, 3).toLowerCase()) : -1);
  function hoursIn(v) {
    if (typeof v === 'number') return isFinite(v) && v > 0 ? v : 0;
    const s = String(v || '').trim(); let m;
    if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(s))) return +m[1] + m[2] / 60;
    return (m = /^(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?)?$/i.exec(s)) ? parseFloat(m[1].replace(',', '.')) : 0;
  }
  const isTotal = t => /^(grand |sub-?|weekly )?total\b/i.test(t);

  // One sheet -> its weeks: [{ week, title, rows: [{ label, days: [7] | null, hours, over }], rsd }].
  function weeksIn(rows, near) {
    const heads = [];
    rows.forEach((r, i) => {
      const cols = new Array(7).fill(-1); let n = 0;
      (r || []).forEach((v, c) => { const d = dayIn(v); if (d >= 0 && cols[d] < 0) { cols[d] = c; n++; } });
      if (n >= 3) heads.push({ i, cols, first: Math.min(...cols.filter(c => c >= 0)) });
      else { const c = (r || []).findIndex((v, k) => k > 0 && typeof v === 'string' && /^(total )?(hours|hrs)\b/i.test(v)); if (c > 0) heads.push({ i, cols: null, first: c }); }
    });
    // A heading for hours directly above or below the row of days belongs to the same table.
    const list = heads.filter(h => h.cols || !heads.some(x => x.cols && Math.abs(x.i - h.i) <= 1));
    const label = (r, upto) => (r || []).slice(0, upto).filter(v => typeof v === 'string' || (typeof v === 'number' && v > 0)).map(String).join(' ').trim();
    const out = [];
    list.forEach((h, k) => {
      const end = k + 1 < list.length ? list[k + 1].i : rows.length, got = []; let last = h.i, rsd = null;
      for (let i = h.i + 1; i < end; i++) {
        const r = rows[i] || [], name = label(r, h.first);
        if (isTotal(name)) { last = i; break; }
        if (!name) continue;
        const days = h.cols ? h.cols.map(c => (c < 0 ? 0 : hoursIn(r[c]))) : null;
        const hours = days ? days.reduce((a, b) => a + b, 0) : hoursIn(r[h.first]);
        if (/^normal time/i.test(name) && h.cols) { rsd = h.cols.map(c => (c < 0 ? '' : typeof r[c] === 'number' ? r[c] : String(r[c] || ''))); last = i; continue; }
        if (rsd || !hours) continue;
        got.push({ label: name, days, hours, over: days ? days.some(d => d > 24) : hours > 80 }); last = i;
      }
      // The week is written above the table, or in its heading row.
      let week = '', title = '';
      const stop = k ? out.length && out[out.length - 1].last + 1 : 0;
      for (let i = h.i; i >= Math.max(stop || 0, h.i - 12) && !week; i--) { const t = (rows[i] || []).filter(v => v !== undefined && (typeof v === 'string' || v > 44000)).join(' '); week = weekFrom(t, near); if (week) title = t.slice(0, 80); }
      if (got.length || rsd) out.push({ week, title, rows: got, rsd, last });
    });
    if (out.length) return out;
    // No table headings: every row with a job number and one number of hours.
    const loose = rows.map(r => { const t = (r || []).filter(v => typeof v === 'string').join(' '), n = (r || []).filter(v => typeof v === 'number' && v > 0 && v <= 80); return /\bP[MR]\s?\d{3,}/i.test(t) && n.length ? { label: t, days: null, hours: n[n.length - 1], over: false } : null; }).filter(Boolean);
    return loose.length ? [{ week: rows.slice(0, 12).map(r => weekFrom((r || []).join(' '), near)).find(Boolean) || '', title: '', rows: loose, rsd: null, last: 0 }] : [];
  }

  // The whole file. Weeks without a date take it from the sheet's or the file's name.
  async function read(name, bytes, near) {
    if (bytes.length > MAX_BYTES) throw new Error('The file is too large for a timesheet.');
    let sheets;
    if (/\.csv$/i.test(name) || /\.txt$/i.test(name)) sheets = readCsv(new TextDecoder().decode(bytes));
    else if (/\.xlsx$|\.xlsm$/i.test(name)) sheets = await readXlsx(bytes);
    else throw new Error(/\.xls$|\.ods$|\.numbers$/i.test(name) ? 'Save the file as .xlsx or .csv first, then drop it here again.' : 'Drop an Excel (.xlsx) or .csv timesheet.');
    const weeks = [];
    for (const s of sheets) {
      const found = weeksIn(s.rows, near);
      for (const w of found) {
        if (!w.week && found.length === 1) w.week = weekFrom(s.name, near) || (sheets.length === 1 ? weekFrom(name.replace(/\.\w+$/, ''), near) : '');
        weeks.push({ week: w.week, title: w.title, rows: w.rows, rsd: w.rsd, sheet: s.name });
      }
    }
    return weeks;
  }

  // The project a row is for: its job number, a name this person placed before, or exactly the name
  // of a project. Anything less certain is left for the person to choose.
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function projectFor(label, projects, names, proposals) {
    const m = /\bPM\s?-?(\d{3,5})/i.exec(label);
    if (m) { const p = projects.find(x => T.sheetCode(x.code).toLowerCase() === 'pm' + m[1]); return p ? p.code : ''; }
    if (names && names[norm(label)]) return names[norm(label)];
    if (/\bPR\s?-?\d{3,4}\b/i.test(label)) return proposals || '';
    const n = norm(label), p = projects.find(x => norm(x.code) === n || norm(x.name) === n);
    return p ? p.code : '';
  }

  return { read, readXlsx, readCsv, unzip, weekFrom, weeksIn, projectFor, norm };
});
