// window.qpr for the browser: the same functions src/preload.js gives the screen in the desktop
// app, answered from the PR folders in OneDrive through Microsoft Graph.
// No browser objects are used directly, so scripts/check.js can run this in Node with a fake Graph.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.qprWebApi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Microsoft 365 limits how many requests one person may send and asks the page to wait when it
  // goes over; checking every PR folder of a year (about 400 requests) a few times in a row is
  // enough to trip it. So new briefs are found with Microsoft Search (one request), the known
  // PRs are re-read every half minute (three requests each, and a fourth every five minutes for
  // the desk study), and every folder is only checked
  // when someone presses Refresh or opens the Issued tab, and then not again for a while.
  const QUICK_MS = 30 * 1000;            // re-read the known briefs at most this often
  const DISCOVER_MS = 5 * 60 * 1000;     // ask Microsoft Search for new briefs this often
  const RESCAN_MS = 5 * 60 * 1000;       // Refresh checks every PR folder at most this often
  const ISSUED_MS = 30 * 60 * 1000;      // the Issued list of this year is kept this long
  const ISSUED_OLD_MS = 12 * 3600 * 1000; // ...and of earlier years this long
  const LINK_MS = 40 * 60 * 1000;    // download links are good for about an hour
  const DESK_MS = 5 * 60 * 1000;     // a PR's desk study folder is looked at this often (it is written once)

  const enc = p => String(p).split('/').map(encodeURIComponent).join('/');
  const lower = s => String(s || '').toLowerCase();
  const baseName = p => String(p || '').split(/[\\/]/).pop();
  const dirName = p => String(p || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  // "26000 (2026)" for 2026.
  const yearFolder = y => String(y).slice(2) + '000 (' + y + ')';

  // deps: { graph, rules, config, now() -> Date, storage {get(key), set(key, value)},
  //         open(url), launch(url), copy(text), hash { get(), on(fn) }, auth { status(), signOut() } }
  function create(deps) {
    const { graph, rules, config } = deps;
    const years = new Map();   // year -> { driveId, id, webUrl, label } or null when the folder does not exist
    const known = new Map();   // PR folder id -> { year, id, name, webUrl }
    const jsons = new Map();   // file id -> { tag, value }
    const links = new Map();   // file id + tag -> { url, at }
    const corrOf = new Map();  // PR folder id -> the files in its Client correspondence folder
    const deskOf = new Map();  // PR folder id -> the files in its 2. Incoming/Brief folder (empty when there is none)
    let lastDesk = 0;
    let prs = [], started = false, lastQuick = 0, lastFull = 0, lastDiscover = 0, dirty = true, scanning = null, discovering = null, reading = null;

    const item = (driveId, rel) => '/drives/' + driveId + '/items/' + rel;
    const thisYear = () => deps.now().getFullYear();

    async function yearRoot(y) {
      if (years.has(y)) return years.get(y);
      let r = null;
      try {
        const it = await graph.get('/users/' + encodeURIComponent(config.owner) + '/drive/root:/' + enc(yearFolder(y) + '/Prospects') + '?$select=id,name,webUrl,parentReference');
        r = { driveId: it.parentReference.driveId, id: it.id, webUrl: it.webUrl, label: yearFolder(y) + '\\Prospects' };
      } catch (e) { if (e.status !== 404) throw e; }
      years.set(y, r);
      return r;
    }

    function remember() {
      deps.storage.set('qpr-known', JSON.stringify([...known.values()]));
    }
    function restore() {
      try { for (const k of JSON.parse(deps.storage.get('qpr-known') || '[]')) if (k && k.id && k.year) known.set(k.id, k); } catch (e) { /* start empty */ }
    }

    // Looks in every PR folder of one year for a brief.json and updates the known list.
    async function scanYear(y) {
      const yr = await yearRoot(y);
      if (!yr) return;
      const folders = (await graph.all(item(yr.driveId, yr.id + '/children?$select=id,name,folder,webUrl&$top=200')))
        .filter(x => x.folder && rules.PR_RE.test(x.name));
      const res = await graph.batch(folders.map(f => ({ id: f.id, url: item(yr.driveId, f.id + ':/' + enc(rules.DASH_DIR) + ':/children?$select=id,name') })));
      const found = new Set();
      for (const f of folders) {
        const r = res.get(f.id);
        if (r && r.status === 200 && (r.body.value || []).some(x => lower(x.name) === 'brief.json')) {
          found.add(f.id);
          known.set(f.id, { year: y, id: f.id, name: f.name, webUrl: f.webUrl });
        } else if (r && r.status === 429) found.add(f.id); // not answered: keep what we knew
      }
      for (const k of [...known.values()]) if (k.year === y && !found.has(k.id)) known.delete(k.id);
      remember();
      dirty = true;
    }
    // Finds briefs with Microsoft Search: one request for all years. The search index can be some
    // minutes behind, so this only ever adds PRs; the Refresh button checks the folders themselves.
    async function discover() {
      let yr = await yearRoot(thisYear());
      if (!yr) yr = await yearRoot(thisYear() - 1);
      if (!yr) return;
      // "https://.../Documents/26000 (2026)/Prospects" -> "https://.../Documents"
      const docs = decodeURIComponent(yr.webUrl).replace(/\/[^/]+\/Prospects\/?$/, '');
      const hits = [];
      for (let from = 0; from < 2000; from += 200) {
        const r = await graph.call('POST', '/search/query', { requests: [{ entityTypes: ['driveItem'], query: { queryString: 'filename:brief.json path:"' + docs + '"' }, from, size: 200, fields: ['name', 'webUrl'] }] });
        const hc = r && r.value && r.value[0] && r.value[0].hitsContainers && r.value[0].hitsContainers[0];
        for (const h of (hc && hc.hits) || []) hits.push(decodeURIComponent((h.resource && h.resource.webUrl) || ''));
        if (!hc || !hc.moreResultsAvailable || !(hc.hits || []).length) break;
      }
      const have = new Set([...known.values()].map(k => k.year + '|' + lower(k.name)));
      const fresh = [];
      for (const u of hits) {
        if (!u.startsWith(docs + '/')) continue;
        // <year folder>/Prospects/<PR folder>/1. Admin/1.3 Dashboard/brief.json
        const parts = u.slice(docs.length + 1).split('/');
        const y = Number((/\((20\d\d)\)/.exec(parts[0]) || [])[1]);
        if (parts.length !== 6 || !y || y < firstYear() || parts[1] !== 'Prospects' || !rules.PR_RE.test(parts[2]) || parts.slice(3, 5).join('/') !== rules.DASH_DIR || lower(parts[5]) !== 'brief.json') continue;
        if (have.has(y + '|' + lower(parts[2]))) continue;
        have.add(y + '|' + lower(parts[2]));
        fresh.push({ year: y, name: parts[2] });
      }
      if (fresh.length) {
        const reqs = [];
        for (const f of fresh) { const r = await yearRoot(f.year); if (r) reqs.push({ id: f.year + '|' + f.name, url: item(r.driveId, r.id + ':/' + enc(f.name) + '?$select=id,name,webUrl') }); }
        const res = await graph.batch(reqs);
        for (const f of fresh) {
          const r = res.get(f.year + '|' + f.name);
          if (r && r.status === 200 && r.body && r.body.id) known.set(r.body.id, { year: f.year, id: r.body.id, name: r.body.name, webUrl: r.body.webUrl });
        }
        remember();
        dirty = true;
      }
      lastDiscover = deps.now().getTime();
    }
    function findNew() {
      if (!discovering) discovering = discover().finally(() => { discovering = null; });
      return discovering;
    }
    function fullScan() {
      if (!scanning) {
        scanning = (async () => {
          await scanYear(thisYear());
          // Last year's enquiries can still be open in the first months of a year.
          if (deps.now().getMonth() < 3) await scanYear(thisYear() - 1);
          lastFull = deps.now().getTime();
        })().finally(() => { scanning = null; });
      }
      return scanning;
    }

    // A download link that stays the same while the file is unchanged, so images are not fetched again every minute.
    function linkOf(f) {
      if (!f) return '';
      const key = f.id + ':' + (f.eTag || f.lastModifiedDateTime || '');
      const had = links.get(key), t = deps.now().getTime();
      if (had && t - had.at < LINK_MS) return had.url;
      const url = f['@microsoft.graph.downloadUrl'] || '';
      if (url) links.set(key, { url, at: t });
      return url;
    }
    async function jsonOf(f) {
      if (!f) return null;
      const tag = f.eTag || f.lastModifiedDateTime || '';
      const had = jsons.get(f.id);
      if (had && had.tag === tag) return had.value;
      let value = null;
      try { value = JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, '')); } catch (e) { value = null; }
      jsons.set(f.id, { tag, value });
      return value;
    }
    // A folder listing from a batch answer, with any further pages (folders with hundreds of files).
    async function wholeListing(body) {
      const out = (body && body.value) || [];
      return body && body['@odata.nextLink'] ? out.concat(await graph.all(body['@odata.nextLink'])) : out;
    }
    const byName = (files, name) => (files || []).find(f => lower(f.name) === lower(name)) || null;

    // The same shape data.loadPr gives the screen in the desktop app.
    async function buildPr(k, yr, dash, previews, corr, briefDir) {
      const briefFile = byName(dash, 'brief.json');
      const [brief, decision, info, deskJson] = await Promise.all([jsonOf(briefFile), jsonOf(byName(dash, 'decision.json')), jsonOf(byName(dash, 'info.json')), jsonOf(byName(briefDir, rules.DESK_FILE))]);
      if (!brief) return null;
      // Files named in the brief are relative to the dashboard folder: "previews/369-site.jpg".
      const dashFile = rel => (lower(dirName(rel)) === 'previews' ? byName(previews, baseName(rel)) : byName(dash, baseName(rel)));
      const pr = Object.assign({}, brief);
      pr.dir = k.webUrl;
      pr.dirLabel = yr.label + '\\' + k.name;
      pr.folderName = k.name;
      pr.root = yr.webUrl;
      pr.itemId = k.id;
      pr.driveId = yr.driveId;
      pr.corrDir = k.webUrl + '/' + enc(rules.CORR_DIR);
      pr.dashDir = k.webUrl + '/' + enc(rules.DASH_DIR);
      pr.drawings = (brief.drawings || []).map(d => { const f = dashFile(d.file); return Object.assign({}, d, { url: linkOf(f), exists: !!f }); });
      if (brief.draft) {
        const name = baseName(brief.draft.file);
        // The screen looks for the draft in Client correspondence. If it was renamed for issue
        // (DRAFT taken out of the name), follow it.
        const inCorr = lower(dirName(brief.draft.file)) === lower(rules.CORR_DIR);
        const f = inCorr ? (byName(corr, name) || byName(corr, rules.issuedName(name))) : null;
        // Word and PowerPoint on the PC open a file from its plain address with an ms-word: link.
        const office = /\.pptx?$/i.test(name) ? 'ms-powerpoint' : /\.docx?$/i.test(name) ? 'ms-word' : '';
        pr.draft = Object.assign({}, brief.draft, {
          appUrl: f && office ? office + ':ofe|u|' + pr.corrDir + '/' + encodeURIComponent(f.name) : '',
          path: f ? f.webUrl : '', name: f ? f.name : name, exists: !!f, itemId: f ? f.id : '',
          modified: f ? Date.parse(f.lastModifiedDateTime) || 0 : 0,
          pageUrls: (brief.draft.pages || []).map(p => linkOf(dashFile(p))).filter(Boolean)
        });
      }
      const pdfs = (corr || []).filter(f => f.file && rules.FEE_PDF.test(f.name))
        .sort((a, b) => String(b.lastModifiedDateTime).localeCompare(String(a.lastModifiedDateTime)));
      pr.pdf = pdfs.length ? { path: pdfs[0].webUrl, name: pdfs[0].name, mtimeMs: Date.parse(pdfs[0].lastModifiedDateTime) || 0, itemId: pdfs[0].id } : null;
      pr.msgs = [];
      pr.decision = decision;
      pr.info = info && info.requested ? info : null;
      pr.briefMtime = Date.parse(briefFile.lastModifiedDateTime) || 0;
      // The desk study, in the shape data.loadDesk gives.
      const desk = rules.deskStudy(deskJson);
      if (desk) {
        const rf = [desk.reportName, rules.DESK_REPORT].map(n => byName(briefDir, n)).find(f => f && f.file);
        desk.dir = k.webUrl + '/' + enc(rules.BRIEF_DIR);
        desk.report = rf ? { path: rf.webUrl, name: rf.name } : null;
      }
      pr.desk = desk;
      return pr;
    }

    // Reads the dashboard, previews and correspondence folders of every known PR: three batch
    // requests per PR, then the JSON files that changed.
    async function readKnown() {
      const list = [...known.values()];
      const reqs = [];
      // The desk study folder is asked for only now and then, and for PRs not looked at yet.
      const t0 = deps.now().getTime(), deskDue = t0 - lastDesk > DESK_MS;
      for (const k of list) {
        const yr = await yearRoot(k.year);
        if (!yr) continue;
        const at = sub => item(yr.driveId, k.id + ':/' + enc(sub) + ':/children?$top=999');
        reqs.push({ id: k.id + '|d', url: at(rules.DASH_DIR) }, { id: k.id + '|p', url: at(rules.DASH_DIR + '/previews') }, { id: k.id + '|c', url: at(rules.CORR_DIR) });
        if (deskDue || !deskOf.has(k.id)) reqs.push({ id: k.id + '|b', url: at(rules.BRIEF_DIR) });
      }
      const res = await graph.batch(reqs);
      if (deskDue) lastDesk = t0;
      const files = id => { const r = res.get(id); return r && r.status === 200 ? (r.body.value || []) : null; };
      for (const k of list) {
        // No folder (404) means no desk study; any other failure keeps what was known.
        const r = res.get(k.id + '|b');
        if (r && (r.status === 200 || r.status === 404)) deskOf.set(k.id, r.status === 200 ? (r.body.value || []) : []);
      }
      const out = [];
      let dropped = false;
      await Promise.all(list.map(async k => {
        const yr = years.get(k.year);
        const dash = files(k.id + '|d');
        if (!yr) return;
        if (!dash) {
          // The folder has gone (404): forget it. Any other answer: keep showing what we had.
          const r = res.get(k.id + '|d');
          if (r && r.status === 404) { known.delete(k.id); dropped = true; }
          else { const old = prs.find(p => p.itemId === k.id); if (old) out.push(old); }
          return;
        }
        const cr = res.get(k.id + '|c');
        corrOf.set(k.id, cr && cr.status === 200 ? await wholeListing(cr.body) : []);
        const pr = await buildPr(k, yr, dash, files(k.id + '|p') || [], corrOf.get(k.id), deskOf.get(k.id) || []);
        if (pr) out.push(pr); else if (!byName(dash, 'brief.json')) { known.delete(k.id); dropped = true; }
      }));
      if (dropped) remember();
      prs = out.sort(rules.comparePrs);
      lastQuick = deps.now().getTime();
      dirty = false;
    }
    function refresh() {
      if (!reading) reading = readKnown().finally(() => { reading = null; });
      return reading;
    }

    // full = true (the Refresh button) looks for new briefs before answering.
    async function list(full) {
      const t = deps.now().getTime();
      if (!started) {
        started = true;
        restore();
        // First visit in this browser: nothing is known yet. Ask Microsoft Search; if it knows of
        // no briefs at all, check the folders themselves.
        if (!known.size) {
          try {
            await findNew().catch(e => { if (e.throttled) throw e; });
            if (!known.size) await fullScan();
          } catch (e) { started = false; throw e; }
        } else findNew().catch(() => { /* tried again on the next round */ });
      } else if (full === true) {
        // Refresh: the search first; the exact check of every PR folder at most every five minutes.
        lastDesk = 0; // Refresh also looks for new desk studies
        await findNew().catch(() => { /* the folder check below still runs */ });
        if (t - lastFull > RESCAN_MS) await fullScan();
      } else if (t - lastDiscover > DISCOVER_MS) {
        findNew().catch(() => { /* tried again on the next round */ });
      }
      if (dirty || full === true || t - lastQuick > QUICK_MS) await refresh();
      const who = deps.auth.status();
      return {
        roots: [...years.values()].filter(Boolean).map(y => y.label),
        name: who.name || who.account,
        version: '',
        caps: { native: false, years: yearList() },
        prs
      };
    }

    // ----- Decisions, saved in the PR folder exactly as the desktop app saves them -----
    function find(dir) {
      const pr = prs.find(p => p.dir === dir);
      if (!pr) throw new Error('This PR is no longer in the list. Press Refresh.');
      return pr;
    }
    const dashFile = (pr, name) => item(pr.driveId, pr.itemId + ':/' + enc(rules.DASH_DIR + '/' + name));
    async function writeJson(pr, name, value) {
      const up = await graph.putText(dashFile(pr, name) + ':/content', JSON.stringify(value, null, 2));
      if (up && up.id) jsons.set(up.id, { tag: up.eTag || up.lastModifiedDateTime || '', value });
    }
    // decision-history.jsonl gets one more line. Graph cannot append, so the file is read and
    // written back, and only if nobody else changed it in between (tried twice).
    async function addHistory(pr, entry) {
      for (let attempt = 0; ; attempt++) {
        let old = '', tag = '';
        try {
          const f = await graph.get(dashFile(pr, 'decision-history.jsonl'));
          tag = f.eTag || '';
          old = await graph.text(f['@microsoft.graph.downloadUrl']);
        } catch (e) { if (e.status !== 404) throw e; }
        if (old && !old.endsWith('\n')) old += '\n';
        try { await graph.putText(dashFile(pr, 'decision-history.jsonl') + ':/content', old + JSON.stringify(entry) + '\n', tag); return; }
        catch (e) { if (e.status !== 412 || attempt >= 1) throw e; }
      }
    }
    const me = () => { const s = deps.auth.status(); return s.name || s.account || ''; };

    async function decide(dir, status, note) {
      const pr = find(dir);
      const at = deps.now().toISOString();
      const d = status === 'reset' ? null : { status, note: String(note || ''), by: me(), at };
      // "Reset" keeps the file but marks it cleared, so the history stays in one place.
      const saved = d || { status: 'open', note: '', by: '', at };
      await writeJson(pr, 'decision.json', saved);
      await addHistory(pr, d || { status: 'reset', at });
      pr.decision = saved;
      lastQuick = 0;
      return saved;
    }

    async function toggleInfo(dir) {
      const pr = find(dir);
      const rec = { requested: !pr.info, by: me(), at: deps.now().toISOString() };
      await writeJson(pr, 'info.json', rec);
      await addHistory(pr, { status: rec.requested ? 'info-requested' : 'info-cleared', by: rec.by, at: rec.at });
      pr.info = rec.requested ? rec : null;
      lastQuick = 0;
      return pr.info;
    }

    // ----- Claude desktop -----
    function where(pr) {
      const cloud = pr.dirLabel.replace(/\\/g, '/') + ' (Joel Saunders\' OneDrive, shared)';
      const local = String(deps.storage.get('qpr-local-root') || '').trim().replace(/[\\/]+$/, '');
      return (local ? 'PR folder on this computer: ' + local + '\\' + pr.dirLabel + '\nSame folder on OneDrive: ' + cloud : 'PR folder on OneDrive: ' + cloud) +
        '\nFolder link: ' + pr.dir;
    }
    async function hand(text) {
      let copied = true;
      try { await deps.copy(text); } catch (e) { copied = false; }
      const url = rules.claudeLink(text);
      if (!url) return { ok: true, copiedOnly: true };
      deps.launch(url);
      return { ok: true, copied };
    }
    async function claude(kind, dir, note) {
      const pr = find(dir);
      return hand(kind === 'change' ? rules.promptChange(pr, note, where(pr)) : rules.promptDraft(pr, where(pr)));
    }

    // ----- The fee proposal as a PDF -----
    // Reads the folders again, after anything already being read has finished.
    async function reread() {
      if (reading) await reading.catch(() => {});
      lastQuick = 0;
      return refresh();
    }
    const pdfNameOf = name => String(name).replace(/\.[^.]+$/, '') + '.pdf';
    const corrFile = (pr, name) => item(pr.driveId, pr.itemId + ':/' + enc(rules.CORR_DIR + '/' + name));

    // Makes sure a PDF of the current draft sits beside it in Client correspondence, with the same
    // name, as the desktop app does. Microsoft 365 converts the document; it is converted again
    // only when the draft is newer than the PDF. Gives { ok, id, name, built, data? } or { ok: false, error }.
    async function ensurePdf(pr) {
      if (!pr.draft || !pr.draft.exists) {
        return pr.pdf ? { ok: true, id: pr.pdf.itemId, name: pr.pdf.name, built: false } : { ok: false, error: 'There is no Word draft to make a PDF from.' };
      }
      const name = pdfNameOf(pr.draft.name);
      const have = byName(corrOf.get(pr.itemId), name);
      if (have && (Date.parse(have.lastModifiedDateTime) || 0) >= pr.draft.modified) return { ok: true, id: have.id, name: have.name, built: false };
      try {
        const data = await graph.bytes(item(pr.driveId, pr.draft.itemId + '/content?format=pdf'));
        const up = await graph.put(corrFile(pr, name) + ':/content', data, 'application/pdf');
        lastQuick = 0;
        return { ok: true, id: up.id, name: up.name || name, built: true, data };
      } catch (e) {
        if (e.throttled) return { ok: false, error: e.message };
        return { ok: false, error: 'Microsoft 365 could not make the PDF. ' + (e.message || e) };
      }
    }
    async function pdfData(pr, made) {
      if (made.data) return made.data;
      const f = await graph.get(item(pr.driveId, made.id));
      return graph.bytes(f['@microsoft.graph.downloadUrl']);
    }

    // Opens the fee proposal as a PDF in a new browser tab.
    async function preview(dir) {
      // The tab is opened now, while the click still counts, and filled when the PDF is ready.
      const tab = deps.tab();
      try {
        const pr = find(dir);
        const made = await ensurePdf(pr);
        if (!made.ok) { tab.close(); return made; }
        tab.go(deps.blobUrl(await pdfData(pr, made), 'application/pdf'));
        return { ok: true, built: made.built };
      } catch (e) { tab.close(); return { ok: false, error: String(e.message || e) }; }
    }

    // ----- Issuing: DRAFT comes out of the names of the document and its PDF -----
    const isLocked = e => e && (e.status === 423 || e.code === 'resourceLocked' || /locked/i.test(String(e.message)));
    async function supersededFolder(pr) {
      try { return await graph.call('POST', corrFile(pr, '').replace(/\/$/, '') + ':/children', { name: 'Superseded', folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }); }
      catch (e) { if (e.status !== 409) throw e; return graph.get(corrFile(pr, 'Superseded')); }
    }
    // A different file already using the clean name is moved into Superseded, never overwritten.
    async function park(pr, f) {
      const sup = await supersededFolder(pr);
      const ext = (/\.[^.]+$/.exec(f.name) || [''])[0], base = f.name.slice(0, f.name.length - ext.length);
      const stamp = deps.now().toISOString().slice(0, 10);
      for (let i = 1; ; i++) {
        const name = base + ' (replaced ' + stamp + (i > 1 ? ' ' + i : '') + ')' + ext;
        try { await graph.call('PATCH', item(pr.driveId, f.id), { parentReference: { id: sup.id }, name }); return; }
        catch (e) { if (e.status !== 409 || i >= 9) throw e; }
      }
    }
    async function finalizeDraft(pr) {
      if (!pr.draft || !pr.draft.exists) return { ok: true, renamed: false };
      const from = pr.draft.name;
      if (!rules.DRAFT_TAG.test(from)) return { ok: true, renamed: false };
      const to = rules.issuedName(from);
      const corr = corrOf.get(pr.itemId) || [];
      try {
        const clash = byName(corr, to);
        if (clash) await park(pr, clash);
        await graph.call('PATCH', item(pr.driveId, pr.draft.itemId), { name: to });
      } catch (e) {
        if (e.throttled) return { ok: false, error: e.message };
        return { ok: false, error: isLocked(e) ? 'The draft is open in Word or PowerPoint. Close it and try again.' : 'Could not rename the draft: ' + (e.message || e) };
      }
      // The PDF follows its document. A stale or missing PDF is made again by the caller.
      try {
        const pdf = byName(corr, pdfNameOf(from));
        if (pdf) {
          const clash = byName(corr, pdfNameOf(to));
          if (clash) await park(pr, clash);
          await graph.call('PATCH', item(pr.driveId, pdf.id), { name: pdfNameOf(to) });
        }
      } catch (e) { /* the PDF is made again under the new name */ }
      // Point the brief at the renamed file.
      try {
        const f = await graph.get(dashFile(pr, 'brief.json'));
        const brief = JSON.parse((await graph.text(f['@microsoft.graph.downloadUrl'])).replace(/^﻿/, ''));
        if (brief && brief.draft) {
          brief.draft.file = dirName(brief.draft.file) + '/' + to;
          await graph.putText(dashFile(pr, 'brief.json') + ':/content', JSON.stringify(brief, null, 2), f.eTag);
        }
      } catch (e) { /* the list still follows the renamed file */ }
      return { ok: true, renamed: true, name: to };
    }

    // ----- Reply to the client: a draft in the signed-in person's mailbox. Nothing is sent. -----
    const SIMPLE_ATTACH = 3 * 1024 * 1024; // larger attachments go up in pieces
    const PIECE = 3 * 1024 * 1024;
    function base64(u8) {
      let s = '';
      for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      return btoa(s);
    }
    async function attach(messageId, name, data) {
      const limit = config.simpleAttachMax == null ? SIMPLE_ATTACH : config.simpleAttachMax;
      if (data.length <= limit) {
        await graph.call('POST', '/me/messages/' + messageId + '/attachments', { '@odata.type': '#microsoft.graph.fileAttachment', name, contentType: 'application/pdf', contentBytes: base64(data) });
        return;
      }
      const s = await graph.call('POST', '/me/messages/' + messageId + '/attachments/createUploadSession', { AttachmentItem: { attachmentType: 'file', name, size: data.length, contentType: 'application/pdf' } });
      for (let at = 0; at < data.length; at += PIECE) await graph.uploadPiece(s.uploadUrl, data.subarray(at, Math.min(data.length, at + PIECE)), at, data.length);
    }

    async function reply(dir, body, wantPdf) {
      // Opened now, while the click still counts; it shows the draft in Outlook on the web at the end.
      const tab = deps.tab();
      try {
        let pr = find(dir);
        if (!pr.reply) { tab.close(); return { ok: false, error: 'No email text in the brief.' }; }
        const subject = pr.num + ' ' + pr.title + ' – Fee Proposal';
        const text = body || pr.reply.body;
        const enq = pr.reply.enquiry || {};
        // Sending is the point of issue: DRAFT comes out of the document and PDF names.
        const fin = await finalizeDraft(pr);
        if (!fin.ok) { tab.close(); return { ok: false, error: fin.error }; }
        if (fin.renamed) { await reread(); pr = find(dir); }
        const made = wantPdf ? await ensurePdf(pr) : null;

        let enquiry = null;
        if (enq.key) {
          const q = encodeURIComponent('"' + String(enq.key).replace(/"/g, '') + '"');
          const found = await graph.get('/me/messages?$search=' + q + '&$top=25&$select=id,subject,from,receivedDateTime,isDraft');
          enquiry = rules.pickEnquiry(found.value, enq.key, enq.sender || pr.email || '');
        }
        const html = rules.bodyHtml(text);
        let draft;
        if (enquiry) {
          draft = await graph.call('POST', '/me/messages/' + enquiry.id + '/createReplyAll', {});
          draft = await graph.call('PATCH', '/me/messages/' + draft.id, { body: { contentType: 'html', content: rules.mergeBody(draft.body && draft.body.content, html) } });
        } else {
          draft = await graph.call('POST', '/me/messages', { subject, body: { contentType: 'html', content: html }, toRecipients: pr.email ? [{ emailAddress: { address: pr.email } }] : [] });
        }
        let attached = false, pdfError = made && !made.ok ? made.error : '';
        if (made && made.ok) {
          try { await attach(draft.id, made.name, await pdfData(pr, made)); attached = true; }
          catch (e) { pdfError = String(e.message || e); }
        }
        if (draft.webLink) tab.go(draft.webLink); else tab.close();
        lastQuick = 0;
        return { ok: true, m365: true, replied: !!enquiry, attached, pdfError: pdfError || undefined, issuedAs: fin.renamed ? fin.name : undefined, account: deps.auth.status().account };
      } catch (e) { tab.close(); return { ok: false, error: 'Microsoft 365: ' + String(e.message || e) }; }
    }

    // ----- Issued proposals: every PR folder of one year with an issued fee proposal PDF -----
    const issuedCache = new Map(); // year -> { at, items }
    const firstYear = () => config.firstYear || 2021;
    const yearList = () => { const out = []; for (let y = thisYear(); y >= firstYear(); y--) out.push(y); return out; };
    // Files of a Client correspondence folder, in the shape rules.issuedFrom wants.
    const corrFiles = (corrDir, listing) => (listing || []).filter(x => x.file).map(x => {
      const office = /\.pptx$/i.test(x.name) ? 'ms-powerpoint' : /\.docx$/i.test(x.name) ? 'ms-word' : '';
      return { name: x.name, path: x.webUrl, mtimeMs: Date.parse(x.lastModifiedDateTime) || 0, itemId: x.id, appUrl: office ? office + ':ofe|u|' + corrDir + '/' + encodeURIComponent(x.name) : '' };
    });
    // PRs on the dashboard are read every half minute, so for them the kept list is brought up to
    // date: a proposal issued a moment ago shows at once.
    function withLive(y, items) {
      const out = items.filter(x => !prs.some(p => p.itemId === x.itemId));
      for (const p of prs) {
        const k = known.get(p.itemId);
        if (!k || k.year !== y) continue;
        const found = rules.issuedFrom(corrFiles(p.corrDir, corrOf.get(p.itemId)));
        if (!found) continue;
        out.push({
          id: 'issued:' + p.folderName.toLowerCase(), num: rules.splitFolder(p.folderName).num, title: p.title || rules.splitFolder(p.folderName).rest, client: p.client || '', lead: p.lead || '',
          dir: p.dir, dirLabel: p.dirLabel, root: p.root, folderName: p.folderName, corrDir: p.corrDir, itemId: p.itemId, driveId: p.driveId,
          pdfs: found.pdfs, latest: found.latest, rev: found.rev, source: found.source
        });
      }
      return out.sort(rules.compareIssued);
    }
    // force = true (the Refresh button) reads the folders again, at most every five minutes.
    async function issued(year, force) {
      const y = Number(year) || thisYear();
      const t = deps.now().getTime();
      let had = issuedCache.get(y);
      if (!had) {
        try { const s = JSON.parse(deps.storage.get('qpr-issued-' + y) || 'null'); if (s && s.at && Array.isArray(s.items)) { had = s; issuedCache.set(y, s); } } catch (e) { /* read the folders */ }
      }
      const keep = force === true ? RESCAN_MS : (y === thisYear() ? ISSUED_MS : ISSUED_OLD_MS);
      if (had && t - had.at < keep) return withLive(y, had.items);
      const yr = await yearRoot(y);
      if (!yr) return [];
      const folders = (await graph.all(item(yr.driveId, yr.id + '/children?$select=id,name,folder,webUrl&$top=200')))
        .filter(x => x.folder && rules.PR_RE.test(x.name));
      const res = await graph.batch(folders.map(f => ({ id: f.id, url: item(yr.driveId, f.id + ':/' + enc(rules.CORR_DIR) + ':/children?$select=id,name,file,lastModifiedDateTime,webUrl&$top=999') })));
      const items = [];
      let unanswered = 0;
      for (const f of folders) {
        const r = res.get(f.id);
        if (r && r.status === 429) unanswered++;
        if (!r || r.status !== 200) continue;
        const corrDir = f.webUrl + '/' + enc(rules.CORR_DIR);
        const found = rules.issuedFrom(corrFiles(corrDir, await wholeListing(r.body)));
        if (!found) continue;
        const m = rules.splitFolder(f.name);
        const brief = prs.find(p => p.itemId === f.id);
        items.push({
          id: 'issued:' + f.name.toLowerCase(), num: m.num, title: (brief && brief.title) || m.rest, client: (brief && brief.client) || '', lead: (brief && brief.lead) || '',
          dir: f.webUrl, dirLabel: yr.label + '\\' + f.name, root: yr.webUrl, folderName: f.name, corrDir, itemId: f.id, driveId: yr.driveId,
          pdfs: found.pdfs, latest: found.latest, rev: found.rev, source: found.source
        });
      }
      items.sort(rules.compareIssued);
      // An incomplete answer (Microsoft 365 asked us to slow down) is shown but not kept.
      if (!unanswered) {
        issuedCache.set(y, { at: t, items });
        // Kept in the browser for this year and last, so reopening the page does not read 400 folders again.
        if (y >= thisYear() - 1) deps.storage.set('qpr-issued-' + y, JSON.stringify({ at: t, items }));
      }
      return withLive(y, items);
    }
    // "Revise in Claude desktop" for an issued proposal.
    async function uprev(dir, note) {
      let it = null;
      for (const c of issuedCache.values()) it = it || c.items.find(x => x.dir === dir);
      if (!it) return { ok: false, error: 'No issued proposal was found in this folder. Press Refresh.' };
      return hand(rules.promptUprev(it, note, where(it)));
    }

    // The folder of a PR that has no brief yet ("PR401-26" -> its folder in that year's Prospects), or null.
    // Folder lists are kept for two minutes.
    const folderLists = new Map(); // year -> { at, list }
    async function folderOf(num) {
      const m = /^PR\d{3,4}-(\d\d)$/i.exec(String(num || '').trim());
      if (!m) return null;
      const y = 2000 + Number(m[1]);
      const yr = await yearRoot(y);
      if (!yr) return null;
      let had = folderLists.get(y);
      if (!had || deps.now().getTime() - had.at > 2 * 60 * 1000) {
        had = { at: deps.now().getTime(), list: (await graph.all(item(yr.driveId, yr.id + '/children?$select=id,name,folder,webUrl&$top=200'))).filter(x => x.folder) };
        folderLists.set(y, had);
      }
      const f = had.list.find(x => lower(x.name).startsWith(lower(num) + '_'));
      return f ? { dir: f.webUrl, corrDir: f.webUrl + '/' + enc(rules.CORR_DIR), dirLabel: yr.label + '\\' + f.name } : null;
    }

    const mail = () => { const s = deps.auth.status(); return { mode: 'm365', signedIn: s.signedIn, account: s.account }; };
    const prInHash = () => { const m = /PR\d{3}-\d{2}/i.exec(decodeURIComponent(deps.hash.get() || '')); return m ? m[0].toUpperCase() : null; };

    return {
      list,
      openPath: async p => {
        p = String(p || '');
        if (/^ms-(word|powerpoint):ofe\|u\|https:\/\//i.test(p)) { deps.launch(p); return { ok: true }; }
        if (!/^https:\/\//i.test(p)) return { ok: false, error: 'This file is not in the folder.' };
        deps.open(p);
        return { ok: true };
      },
      copy: async t => { await deps.copy(String(t || '')); return true; },
      pendingPr: async () => prInHash(),
      onOpenPr: fn => deps.hash.on(() => { const n = prInHash(); if (n) fn(n); }),
      m365: { status: async () => mail(), signIn: async () => Object.assign({ ok: true }, mail()), signOut: async () => { deps.auth.signOut(); return mail(); }, setMode: async () => mail() },
      // A website is always the latest version, so there is nothing to update.
      checkUpdate: async () => ({ ok: true, available: false, current: '', latest: '' }),
      installUpdate: async () => ({ ok: false, error: 'The web version updates itself.' }),
      onUpdateProgress: () => {},
      pickRoot: async () => [...years.values()].filter(Boolean).map(y => y.label),
      setName: async () => deps.auth.status().name,
      decide, toggleInfo, claude,
      preview, reply, issued, uprev, folderOf,
    };
  }

  return { create, yearFolder };
});
