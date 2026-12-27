// Timesheets: the data layer. Each person's week is one small JSON file in the "Quorum Dashboard"
// SharePoint site, in a folder only they and the managers can open. Managers (people who can open
// Timesheets/Admin) see everyone's weeks and post the hours into the timesheet workbook through
// Microsoft 365. The workbook itself is never opened for anyone else: it holds pay rates.
//
//   Timesheets/Shared/projects.json     project list for the picker (published from the workbook by a manager)
//   Timesheets/Shared/categories.json   time categories per project type
//   Timesheets/Admin/settings.json      where the workbook is
//   Timesheets/Admin/people.json        person <-> sheet name in the workbook
//   Timesheets/People/<sign-in name>/<week commencing>.json
//
// No browser objects are used here, so scripts/check.js can run it in Node with a fake Graph.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprTimesheets = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ROOT = 'Timesheets';
  const enc = p => String(p).split('/').map(encodeURIComponent).join('/');
  const lower = s => String(s || '').trim().toLowerCase();
  const r25 = x => Math.round(x * 4) / 4;

  // ----- weeks: a week is named by its Monday, "2026-11-23" -----
  function mondayOf(d) {
    const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
    return x.toISOString().slice(0, 10);
  }
  function addDays(week, n) { const x = new Date(week + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  // The number Excel stores for that date (the week headings in the workbook are dates).
  function weekSerial(week) { return Math.round(Date.parse(week + 'T00:00:00Z') / 86400000) + 25569; }
  function colLetter(i) { let s = ''; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; }
  // "PM2705-26" is "PM2705" in the workbook.
  const sheetCode = code => String(code || '').trim().replace(/-\d\d$/, '');

  // Hours per category for one line: the split is in percent, hours go to the nearest quarter.
  function hoursByCat(line) {
    const cats = line.cats || [];
    if (!cats.length) return [];
    return cats.map((k, j) => ({ k, h: r25((Number(line.hours) || 0) * ((line.split || [])[j] || 0) / 100) }));
  }
  const totalHours = ts => ((ts && ts.lines) || []).reduce((a, l) => a + (Number(l.hours) || 0), 0);

  // Default categories: what the first timesheet page used. Managers change them in categories.json.
  const DEFAULT_CATEGORIES = {
    schema: 1,
    sets: {
      project: [
        { k: 'Design & calcs', d: 'Design, analysis, calc packages, checking' },
        { k: 'Drafting', d: 'Drawings, details, mark-ups, CAD and Revit' },
        { k: 'Coordination', d: 'Architect, client and contractor emails, meetings, RFIs' },
        { k: 'Site & CDM', d: 'Site visits, inspections, permits to load, TW sign-off' },
        { k: 'Additional work', d: 'Outside the agreed scope: candidate for an additional fee' }
      ],
      admin: []
    }
  };

  // The Projects sheet (number, name, director) as the picker's list. Rows without a name are spare numbers.
  function projectsFromSheet(values) {
    const out = [];
    for (const r of values || []) {
      const code = String(r[0] == null ? '' : r[0]).trim(), name = String(r[1] == null ? '' : r[1]).trim(), director = String(r[2] == null ? '' : r[2]).trim();
      if (!code || !name || name === '0' || lower(code) === 'project number') continue;
      out.push({ code, name, director, type: /^PM\d/i.test(code) ? 'project' : 'admin' });
    }
    return out;
  }

  // Works out what posting one person's week would write. values: the person's sheet from row 7
  // (headings) down, columns A onwards. Returns { col, writes: [{ code, cell, row, hours, was, newRow }], errors }.
  // A project not yet on the sheet takes the first spare row (the sheet has formula rows ready).
  const FIRST_ROW = 7, LAST_SPARE = 199;
  function planPost(values, lines, week) {
    const head = (values && values[0]) || [];
    const serial = weekSerial(week);
    const c = head.findIndex((v, i) => i >= 5 && Number(v) === serial);
    if (c < 0) return { writes: [], errors: ['The spreadsheet has no column for the week commencing ' + week + '.'] };
    const rowOf = new Map(), spare = [];
    for (let i = 1; i < values.length; i++) {
      const code = lower(values[i][2]);
      if (code) { if (!rowOf.has(code)) rowOf.set(code, i); } else if (i + FIRST_ROW <= LAST_SPARE) spare.push(i);
    }
    const hours = new Map(), order = [];
    for (const l of lines || []) {
      const code = sheetCode(l.code); if (!code) continue;
      if (!hours.has(lower(code))) { hours.set(lower(code), 0); order.push(code); }
      hours.set(lower(code), hours.get(lower(code)) + (Number(l.hours) || 0));
    }
    const writes = [], errors = [];
    for (const code of order) {
      const h = r25(hours.get(lower(code)));
      let i = rowOf.get(lower(code)), newRow = false;
      if (i === undefined) {
        if (!h) continue;
        i = spare.shift(); newRow = true;
        if (i === undefined) { errors.push('No spare row left on the sheet for ' + code + '.'); continue; }
      }
      const was = values[i][c] === '' || values[i][c] == null ? null : Number(values[i][c]);
      if (!newRow && (was || 0) === h) continue;
      writes.push({ code, row: i + FIRST_ROW, cell: colLetter(c) + (i + FIRST_ROW), codeCell: 'C' + (i + FIRST_ROW), hours: h, was, newRow });
    }
    return { col: colLetter(c), writes, errors };
  }

  // deps: { graph, config { dataDrive }, now() -> Date, auth { status() } }
  function create(deps) {
    const { graph, config } = deps;
    const at = rel => '/drives/' + config.dataDrive + '/root:/' + enc(ROOT + '/' + rel);
    const me = () => { const s = deps.auth.status(); return { upn: lower(s.account), name: s.name || s.account }; };

    async function readJson(rel) {
      let f;
      try { f = await graph.get(at(rel)); } catch (e) { if (e.status === 404 || e.status === 403) return null; throw e; }
      let value = null;
      try { value = JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')); } catch (e) { value = null; }
      return { value, tag: f.eTag || '', id: f.id };
    }
    const writeJson = (rel, value) => graph.putText(at(rel) + ':/content', JSON.stringify(value, null, 2));

    // What every page needs first: the project list, the categories, and whether this person is a manager.
    async function setup() {
      const [projects, categories, settings, folder] = await Promise.all([readJson('Shared/projects.json'), readJson('Shared/categories.json'), readJson('Admin/settings.json'),
        graph.get(at('People/' + me().upn) + '?$select=id').then(() => true, e => { if (e.status === 404 || e.status === 403) return false; throw e; })]);
      return {
        me: me(),
        projects: (projects && projects.value && projects.value.projects) || [],
        projectsUpdated: (projects && projects.value && projects.value.updated) || '',
        categories: (categories && categories.value) || DEFAULT_CATEGORIES,
        manager: !!(settings && settings.value),
        // A person can save once a manager has added them under People (that makes their private folder).
        ready: folder || !!(settings && settings.value),
        settings: (settings && settings.value) || null
      };
    }

    const weekFile = (upn, week) => 'People/' + lower(upn) + '/' + week + '.json';
    async function getWeek(week, upn) { const r = await readJson(weekFile(upn || me().upn, week)); return r ? r.value : null; }
    async function saveWeek(ts) {
      const who = me();
      const out = Object.assign({ schema: 1 }, ts, { person: ts.person || who, updatedAt: deps.now().toISOString() });
      await writeJson(weekFile(out.person.upn, out.week), out);
      return out;
    }
    async function submitWeek(ts) { return saveWeek(Object.assign({}, ts, { status: 'submitted', submittedAt: deps.now().toISOString() })); }
    // Opening a submitted or posted week again makes it a draft; what was posted stays on record.
    // An RSD signature does not: it was for the hours as they were.
    async function reopenWeek(ts) {
      const out = Object.assign({}, ts, { status: 'draft' });
      if (out.rsd) { out.rsd = Object.assign({}, out.rsd); delete out.rsd.approval; }
      return saveWeek(out);
    }

    // ----- managers -----
    async function people() { const r = await readJson('Admin/people.json'); return (r && r.value && r.value.people) || []; }
    // Saves the list and makes sure each person has their own folder, shared with them alone.
    async function savePeople(list) {
      const clean = list.map(p => ({ upn: lower(p.upn), name: String(p.name || '').trim(), sheet: String(p.sheet || '').trim() })).filter(p => p.upn && p.sheet);
      const had = new Set((await people()).map(p => p.upn));
      await writeJson('Admin/people.json', { schema: 1, people: clean });
      const problems = [];
      for (const p of clean) {
        if (had.has(p.upn)) continue;
        try {
          let folder;
          try { folder = await graph.call('POST', at('People') + ':/children', { name: p.upn, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }); }
          catch (e) { if (e.status !== 409) throw e; folder = await graph.get(at('People/' + p.upn)); }
          // Their own folder, and nothing else on the site. No email is sent.
          if (p.upn !== me().upn) await graph.call('POST', '/drives/' + config.dataDrive + '/items/' + folder.id + '/invite', { recipients: [{ email: p.upn }], roles: ['write'], requireSignIn: true, sendInvitation: false });
        } catch (e) { problems.push(p.upn + ': ' + (e.message || e)); }
      }
      return { people: clean, problems };
    }

    // Everyone's timesheet for one week.
    async function team(week) {
      const list = await people();
      const res = await graph.batch(list.map(p => ({ id: p.upn, url: at(weekFile(p.upn, week)) })));
      return Promise.all(list.map(async p => {
        const r = res.get(p.upn);
        let ts = null;
        if (r && r.status === 200) { try { ts = JSON.parse((await graph.text(r.body['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')); } catch (e) { ts = null; } }
        return { person: p, ts };
      }));
    }

    // The workbook, through Excel in Microsoft 365. One session per job, so the changes are saved together.
    async function withWorkbook(settings, job) {
      const base = '/drives/' + settings.workbook.driveId + '/items/' + settings.workbook.itemId + '/workbook';
      const s = await graph.call('POST', base + '/createSession', { persistChanges: true });
      const head = { 'workbook-session-id': s.id };
      const sheet = name => base + "/worksheets('" + encodeURIComponent(String(name).replace(/'/g, "''")) + "')";
      try {
        return await job({
          read: async (name, address) => (await graph.call('GET', sheet(name) + "/range(address='" + address + "')?$select=values", undefined, undefined, head)).values,
          write: (name, address, value) => graph.call('PATCH', sheet(name) + "/range(address='" + address + "')", { values: [[value]] }, undefined, head)
        });
      } finally { graph.call('POST', base + '/closeSession', {}, undefined, head).catch(() => { /* it closes by itself after a while */ }); }
    }

    // Copies the Projects sheet's numbers and names to the list everyone's picker reads.
    async function publishProjects(settings) {
      const values = await withWorkbook(settings, wb => wb.read('Projects', 'A2:C3020'));
      const projects = projectsFromSheet(values);
      await writeJson('Shared/projects.json', { schema: 1, updated: deps.now().toISOString(), projects });
      return projects.length;
    }

    // What posting would change, without changing anything.
    async function postPlan(settings, person, ts) {
      const values = await withWorkbook(settings, wb => wb.read(person.sheet, 'A7:BE201'));
      return planPost(values, ts.lines, ts.week);
    }
    // Posts one person's week: reads the sheet again, writes the hours, then marks the timesheet as posted.
    async function post(settings, person, ts) {
      const done = await withWorkbook(settings, async wb => {
        const plan = planPost(await wb.read(person.sheet, 'A7:BE201'), ts.lines, ts.week);
        if (plan.errors.length) return plan;
        for (const w of plan.writes) {
          if (w.newRow) await wb.write(person.sheet, w.codeCell, w.code);
          await wb.write(person.sheet, w.cell, w.hours === 0 ? '' : w.hours);
        }
        return plan;
      });
      if (done.errors.length) return { ok: false, errors: done.errors };
      const out = Object.assign({}, ts, { status: 'posted', posted: { at: deps.now().toISOString(), by: me().name, sheet: person.sheet, cells: done.writes.map(w => ({ code: w.code, cell: w.cell, hours: w.hours, was: w.was })) }, updatedAt: deps.now().toISOString() });
      await writeJson(weekFile(person.upn, ts.week), out);
      return { ok: true, ts: out, writes: done.writes };
    }

    return { setup, getWeek, saveWeek, submitWeek, reopenWeek, people, savePeople, team, publishProjects, postPlan, post, writeJson, readJson };
  }

  return { create, mondayOf, addDays, weekSerial, colLetter, sheetCode, hoursByCat, totalHours, planPost, projectsFromSheet, DEFAULT_CATEGORIES };
});
