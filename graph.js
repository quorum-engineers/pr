// Small Microsoft Graph helper for the web version: calls with the sign-in token, paging,
// batches of 20, and waiting when Microsoft 365 asks us to slow down.
(function () {
  'use strict';
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // deps: { fetch, token() -> Promise<string> }
  function create(deps) {
    // When Microsoft 365 says "slow down" (429) it also says for how long. Short waits are sat
    // out here; for a long one nothing more is sent until the time is up, because every request
    // sent meanwhile makes the wait longer.
    let pausedUntil = 0;
    function slowDown(seconds) {
      if (seconds) pausedUntil = Math.max(pausedUntil, Date.now() + seconds * 1000);
      const left = Math.max(1, Math.ceil((pausedUntil - Date.now()) / 1000));
      const e = new Error('Microsoft 365 has asked the dashboard to slow down. It will carry on in about ' + left + ' seconds.');
      e.status = 429; e.throttled = true;
      return e;
    }
    // The answer as it comes, for the callers that want something other than JSON.
    async function raw(method, url, body, type, extra) {
      for (let attempt = 0; ; attempt++) {
        if (Date.now() < pausedUntil) throw slowDown();
        const headers = Object.assign({ Authorization: 'Bearer ' + await deps.token() }, extra || {});
        let payload;
        if (body !== undefined) { headers['Content-Type'] = type || 'application/json'; payload = type ? body : JSON.stringify(body); }
        const res = await deps.fetch(url.startsWith('http') ? url : GRAPH + url, { method, headers, body: payload });
        if (res.status === 429 || res.status === 503) {
          const wait = Number(res.headers.get('Retry-After')) || 5;
          if (wait > 10 || attempt >= 2) throw slowDown(wait);
          await sleep(wait * 1000);
          continue;
        }
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          const e = new Error((j.error && j.error.message) || 'Microsoft 365 answered with error ' + res.status + '.');
          e.status = res.status; e.code = j.error && j.error.code;
          throw e;
        }
        return res;
      }
    }
    async function call(method, url, body, type, extra) {
      const res = await raw(method, url, body, type, extra);
      if (res.status === 204 || res.status === 202) return null;
      return res.json().catch(() => ({}));
    }
    const get = url => call('GET', url);
    // Writes a file. tag: only if the file still has this version (412 otherwise).
    const put = (url, body, type, tag) => call('PUT', url, body, type, tag ? { 'If-Match': tag } : undefined);
    const putText = (url, text, tag) => put(url, text, 'text/plain', tag);
    // A file's bytes: a Graph address (with the sign-in token) or a direct download link (without).
    async function bytes(url) {
      const res = url.startsWith('/') ? await raw('GET', url) : await deps.fetch(url);
      if (!res.ok) throw new Error('Download failed (' + res.status + ').');
      return new Uint8Array(await res.arrayBuffer());
    }
    // One piece of a large mail attachment, sent to the upload address Outlook gave us (no token).
    async function uploadPiece(url, piece, start, total) {
      const res = await deps.fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': 'bytes ' + start + '-' + (start + piece.length - 1) + '/' + total }, body: piece });
      if (!res.ok) throw new Error('The attachment upload failed (' + res.status + ').');
    }

    // Every page of a listing.
    async function all(url) {
      const out = [];
      while (url) { const r = await get(url); out.push(...(r.value || [])); url = r['@odata.nextLink'] || ''; }
      return out;
    }

    // requests: [{ id, url, method? }]. Returns a Map id -> { status, body }.
    async function batch(requests) {
      const out = new Map();
      let todo = requests.map(r => ({ id: String(r.id), method: r.method || 'GET', url: r.url }));
      for (let round = 0; todo.length && round < 3; round++) {
        const chunks = [];
        for (let i = 0; i < todo.length; i += 20) chunks.push(todo.slice(i, i + 20));
        const again = [];
        let next = 0, wait = 0, stopped = false;
        const worker = async () => {
          while (next < chunks.length) {
            const c = chunks[next++];
            // A long run of batches is spaced out a little, so it does not look like a flood.
            if (chunks.length > 4) await sleep(250);
            let r;
            try { r = await call('POST', '/$batch', { requests: c }); }
            catch (e) { if (!e.throttled) throw e; again.push(...c); stopped = true; continue; }
            for (const x of r.responses || []) {
              if (x.status === 429 || x.status === 503) { again.push(c.find(q => q.id === x.id)); wait = Math.max(wait, Number(x.headers && x.headers['Retry-After']) || 2); }
              else out.set(x.id, { status: x.status, body: x.body });
            }
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        todo = again.filter(Boolean);
        if (!todo.length) break;
        // A long wait: stop here and leave the unanswered ones marked 429 for the caller.
        if (wait > 10) { slowDown(wait); stopped = true; }
        if (stopped) { if (!out.size) throw slowDown(); break; }
        await sleep(wait * 1000);
      }
      for (const r of todo) out.set(r.id, { status: 429, body: null });
      return out;
    }

    // A file by its direct download link (already authorised, so no token is sent).
    async function text(url) {
      const res = await deps.fetch(url);
      if (!res.ok) throw new Error('Download failed (' + res.status + ').');
      return res.text();
    }

    // Copies a file or folder (OneDrive does it in the background) and waits until it is done.
    // done(): asked every couple of seconds when OneDrive gives no progress address, true once the
    // copy can be seen to be complete. Returns the new item's id when OneDrive says it.
    async function copyAndWait(url, body, done, maxMs) {
      const res = await raw('POST', url, body);
      const monitor = res.headers && res.headers.get && res.headers.get('Location');
      const until = Date.now() + (maxMs || 180000);
      while (Date.now() < until) {
        await sleep(2000);
        if (monitor) {
          // The progress address needs no sign-in. When the copy is finished it may send us on to
          // the new item, which does: that counts as finished.
          let r;
          try { r = await deps.fetch(monitor, { redirect: 'manual' }); } catch (e) { r = null; }
          if (r && (r.type === 'opaqueredirect' || r.status === 303 || r.status === 302)) { if (!done || await done()) return ''; continue; }
          const j = r && r.ok ? await r.json().catch(() => ({})) : {};
          if (j.status === 'completed') return j.resourceId || '';
          if (j.status === 'failed') throw new Error('OneDrive could not copy the folder' + (j.error && j.error.message ? ': ' + j.error.message : '.'));
          if (r && !r.ok && done && await done()) return '';
        } else if (done && await done()) return '';
      }
      throw new Error('OneDrive is still copying the folder. Wait a minute and look in OneDrive before trying again.');
    }

    return { call, get, put, putText, bytes, uploadPiece, all, batch, text, copyAndWait };
  }

  window.qprGraph = { create };
})();
