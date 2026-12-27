// Suggestions: the data layer. Anyone on the timesheet's People list can suggest something, vote and
// comment; masters (people who can open Timesheets/Admin) set a status and reply.
//
//   Timesheets/Shared/Suggestions/<id>.json   one suggestion, with its votes, comments and reply
//   Timesheets/Admin/suggestions.json         who the folder has been shared with
//
// The folder is shared, with edit rights, with everyone on the People list when a master opens the
// page (no email is sent). Changes to a suggestion are made only if nobody changed it meanwhile
// (If-Match), and tried again if they did, so two votes at once are both kept.
//
// No browser objects are used here, so scripts/check.js can run it in Node with a fake Graph.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprSuggestions = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FOLDER = 'Shared/Suggestions';
  const AREAS = ['Fee proposals', 'Timesheet', 'Project finance', 'Desktop app', 'Something new'];
  const STATUSES = [
    { k: 'new', label: 'New', open: true },
    { k: 'planned', label: 'Planned', open: true },
    { k: 'doing', label: 'In progress', open: true },
    { k: 'done', label: 'Done', open: false },
    { k: 'not-now', label: 'Not now', open: false }
  ];
  const s = (v, n) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, n || 4000);
  const lower = v => String(v || '').trim().toLowerCase();
  const isOpen = x => (STATUSES.find(t => t.k === x.status) || STATUSES[0]).open;

  function newSuggestion(input, me, now, rand) {
    const title = s(input.title, 140), text = s(input.text, 4000);
    if (!title) throw new Error('Give the suggestion a short title.');
    const id = now.getTime().toString(36) + '-' + (rand || Math.random).call(Math).toString(36).slice(2, 7);
    return { schema: 1, id, title, text, area: AREAS.includes(input.area) ? input.area : 'Something new', by: { upn: lower(me.upn), name: s(me.name, 120) }, at: now.toISOString(), votes: [lower(me.upn)], status: 'new', reply: '', replyBy: '', comments: [] };
  }
  function toggleVote(x, upn) {
    const u = lower(upn), v = (x.votes || []).filter(Boolean);
    x.votes = v.includes(u) ? v.filter(y => y !== u) : v.concat(u);
    return x;
  }
  function addComment(x, me, text, now) {
    const t = s(text, 2000);
    if (!t) throw new Error('Write a comment first.');
    x.comments = (x.comments || []).concat({ by: lower(me.upn), name: s(me.name, 120), at: now.toISOString(), text: t });
    return x;
  }
  function setStatus(x, status, reply, me) {
    if (!STATUSES.some(t => t.k === status)) throw new Error('Unknown status.');
    x.status = status;
    if (reply !== undefined && s(reply) !== s(x.reply)) { x.reply = s(reply, 4000); x.replyBy = s(me.name, 120); }
    return x;
  }
  // Open ones first, then the most votes, then the newest.
  function order(list, by) {
    return list.slice().sort((a, b) => by === 'newest' ? (a.at < b.at ? 1 : -1)
      : (isOpen(b) - isOpen(a)) || ((b.votes || []).length - (a.votes || []).length) || (a.at < b.at ? 1 : -1));
  }

  // deps: { graph, config { dataDrive }, ts (qprTimesheets api), me { upn, name }, now() }
  function create(deps) {
    const { graph } = deps;
    const enc = p => String(p).split('/').map(encodeURIComponent).join('/');
    const at = rel => '/drives/' + deps.config.dataDrive + '/root:/' + enc('Timesheets/' + rel);
    const file = id => FOLDER + '/' + id + '.json';

    // Every suggestion. null when the folder is not there yet or not shared with this person.
    async function list() {
      let kids;
      try { kids = await graph.all(at(FOLDER) + ':/children?$top=500'); }
      catch (e) { if (e.status === 404 || e.status === 403) return null; throw e; }
      const files = kids.filter(k => /\.json$/i.test(k.name) && k['@microsoft.graph.downloadUrl']);
      const out = [];
      for (let i = 0; i < files.length; i += 8) {
        const got = await Promise.all(files.slice(i, i + 8).map(async k => {
          try { const v = JSON.parse((await graph.text(k['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')); return v && v.id ? v : null; } catch (e) { return null; }
        }));
        out.push(...got.filter(Boolean));
      }
      return out;
    }
    async function add(input) {
      const x = newSuggestion(input, deps.me, deps.now());
      await graph.putText(at(file(x.id)) + ':/content', JSON.stringify(x, null, 2));
      return x;
    }
    // Reads the suggestion, changes it and saves it only if nobody saved it meanwhile; else again.
    async function change(id, fn) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await deps.ts.readJson(file(id));
        if (!r || !r.value) throw new Error('That suggestion has been removed.');
        const next = fn(r.value);
        try { await graph.putText(at(file(id)) + ':/content', JSON.stringify(next, null, 2), r.tag); return next; }
        catch (e) { if (e.status !== 412 && e.status !== 409) throw e; }
      }
      throw new Error('Several people changed this at once. Try again.');
    }
    const vote = id => change(id, x => toggleVote(x, deps.me.upn));
    const comment = (id, text) => change(id, x => addComment(x, deps.me, text, deps.now()));
    const status = (id, st, reply) => change(id, x => setStatus(x, st, reply, deps.me));
    async function remove(id) { await graph.call('DELETE', at(file(id))); }

    // Masters: make the folder and share it, with edit rights, with everyone on the People list who
    // does not have it yet. Returns { added, problems }.
    async function setup() {
      let folder;
      try { folder = await graph.get(at(FOLDER)); }
      catch (e) {
        if (e.status !== 404) throw e;
        folder = await graph.call('POST', at('Shared') + ':/children', { name: 'Suggestions', folder: {}, '@microsoft.graph.conflictBehavior': 'fail' });
      }
      const rec = (await deps.ts.readJson('Admin/suggestions.json')) || null;
      const shared = new Set(((rec && rec.value && rec.value.shared) || []).map(lower));
      const people = await deps.ts.people(), added = [], problems = [];
      for (const p of people) {
        const u = lower(p.upn);
        if (!u || shared.has(u) || u === lower(deps.me.upn)) continue;
        try {
          await graph.call('POST', '/drives/' + deps.config.dataDrive + '/items/' + folder.id + '/invite', { recipients: [{ email: u }], roles: ['write'], requireSignIn: true, sendInvitation: false });
          shared.add(u); added.push(p.name || u);
        } catch (e) { problems.push((p.name || u) + ': ' + (e.message || e)); }
      }
      if (added.length || !rec) await deps.ts.writeJson('Admin/suggestions.json', { schema: 1, shared: [...shared] });
      return { added, problems };
    }

    return { list, add, vote, comment, status, remove, setup };
  }

  return { create, newSuggestion, toggleVote, addComment, setStatus, order, isOpen, AREAS, STATUSES };
});
