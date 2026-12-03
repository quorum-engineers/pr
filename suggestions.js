// The Suggestions page: anyone can suggest an improvement, vote and comment; masters (people who
// can open Timesheets/Admin) set a status and reply. Data layer: suggestions-api.js.
(async function () {
  'use strict';
  const auth = window.qprAuth, T = window.qprTimesheets, SG = window.qprSuggestions;
  const $ = s => document.querySelector(s);
  function el(tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') e.textContent = v; else if (k === 'cls') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(c => c && e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }

  const r = await auth.init();
  if (r.redirecting) return;
  if (!r.signedIn) {
    if (r.error) $('#signerr').textContent = r.error;
    $('#signbtn').addEventListener('click', () => auth.signIn());
    $('#signin').hidden = false;
    return;
  }
  const graph = window.qprGraph.create({
    fetch: (url, opts) => window.fetch(url, opts),
    token: async () => { try { return await auth.token(); } catch (e) { if (e.code === 'not-signed-in') location.reload(); throw e; } }
  });
  const ts = T.create({ graph, config: window.qprConfig, now: () => new Date(), auth });
  $('#app').hidden = false;
  $('#signout').addEventListener('click', () => auth.signOut());

  const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const label = k => (SG.STATUSES.find(t => t.k === k) || SG.STATUSES[0]).label;
  let S = null, api = null, items = [], show = 'open', openComments = new Set();

  function stats() {
    const s = $('#stats'); s.textContent = '';
    const open = items.filter(SG.isOpen).length, done = items.filter(x => x.status === 'done').length;
    s.append(el('div', null, [el('b', { text: String(open) }), el('span', { text: ' open' })]), el('div', null, [el('b', { text: String(done) }), el('span', { text: ' done' })]));
  }

  function render() {
    stats();
    let xs = items;
    if (show === 'open') xs = xs.filter(SG.isOpen);
    else if (show === 'mine') xs = xs.filter(x => x.by && x.by.upn === S.me.upn);
    else xs = xs.filter(x => x.status === show);
    xs = SG.order(xs, $('#sort').value);
    const box = $('#list'); box.textContent = '';
    if (!xs.length) box.appendChild(el('div', { cls: 'empty', text: show === 'open' ? 'No open suggestions. Be the first.' : 'Nothing here yet.' }));
    xs.forEach(x => box.appendChild(card(x)));
  }

  function card(x) {
    const mine = x.by && x.by.upn === S.me.upn, voted = (x.votes || []).includes(S.me.upn), n = (x.votes || []).length;
    const vote = el('button', { cls: 'vote', type: 'button', 'aria-pressed': voted ? 'true' : 'false', 'aria-label': (voted ? 'Remove your vote for ' : 'Vote for ') + x.title + ', ' + n + (n === 1 ? ' vote' : ' votes'),
      onclick: () => act(() => api.vote(x.id)) }, ['▲ ' + n, el('small', { text: n === 1 ? 'vote' : 'votes' })]);
    const kids = [
      el('div', { cls: 'head' }, [vote, el('div', { style: 'display:flex;flex-direction:column;gap:6px;min-width:0;flex:1' }, [
        el('h3', { text: x.title }),
        el('div', { cls: 'meta' }, [el('span', { cls: 'pill st-' + x.status, text: label(x.status) }), el('span', { cls: 'pill p-grey', text: x.area }), el('span', { text: (x.by && x.by.name ? x.by.name : 'Someone') + ' · ' + day(x.at) })]),
        x.text ? el('div', { cls: 'text', text: x.text }) : null
      ])])
    ];
    if (x.reply) kids.push(el('div', { cls: 'reply' }, [el('b', { text: (x.replyBy || 'Reply') + ': ' }), x.reply]));
    // Comments, folded until asked for.
    const nc = (x.comments || []).length, isOpenC = openComments.has(x.id);
    kids.push(el('div', { class: 'btns', style: 'gap:16px' }, [
      el('button', { cls: 'linkbtn', type: 'button', 'aria-expanded': isOpenC ? 'true' : 'false', text: nc ? (isOpenC ? 'Hide comments' : nc + (nc === 1 ? ' comment' : ' comments')) : 'Comment', onclick: () => { isOpenC ? openComments.delete(x.id) : openComments.add(x.id); render(); } }),
      mine || S.manager ? el('button', { cls: 'linkbtn', type: 'button', text: 'Delete', onclick: () => { if (confirm('Delete "' + x.title + '"? This cannot be undone.')) act(() => api.remove(x.id)); } }) : null
    ]));
    if (isOpenC) {
      const t = el('textarea', { rows: 2, maxlength: 2000, placeholder: 'Add a comment', 'aria-label': 'Comment on ' + x.title });
      kids.push(el('div', { cls: 'comments' }, (x.comments || []).map(c => el('div', { cls: 'comment' }, [el('b', { text: c.name }), el('span', { cls: 'muted', text: ' · ' + day(c.at) }), el('div', { text: c.text })])).concat([
        t, el('div', { cls: 'btns' }, [el('button', { cls: 'btn', type: 'button', text: 'Post comment', onclick: () => { if (t.value.trim()) act(() => api.comment(x.id, t.value)); } })])
      ])));
    }
    // Masters: status and reply.
    if (S.manager) {
      const st = el('select', { 'aria-label': 'Status of ' + x.title }, SG.STATUSES.map(t => { const o = el('option', { value: t.k, text: t.label }); if (t.k === x.status) o.selected = true; return o; }));
      const rp = el('textarea', { rows: 2, maxlength: 4000, placeholder: 'Reply everyone can see (optional)', 'aria-label': 'Reply to ' + x.title }); rp.value = x.reply || '';
      kids.push(el('div', { cls: 'mgr' }, [el('div', { cls: 'label', text: 'Masters' }), st, rp, el('div', { cls: 'btns' }, [el('button', { cls: 'btn', type: 'button', text: 'Save status and reply', onclick: () => act(() => api.status(x.id, st.value, rp.value)) })])]));
    }
    return el('article', { cls: 'tcard sg' }, kids);
  }

  // Runs a change, then reads everything again so everyone's latest votes and comments show.
  async function act(fn) {
    $('#err').textContent = '';
    try { await fn(); await load(); } catch (e) { $('#err').textContent = e.message || String(e); }
  }
  async function load() {
    const got = await api.list();
    if (got === null) {
      $('#banner').hidden = false;
      $('#banner').textContent = S.manager ? 'Suggestions could not be set up: the folder is missing.' : 'Suggestions are not open to you yet. They open for everyone on the timesheet People list once Dmitry, Joel or Katie visit this page; ask them.';
      $('#new').hidden = true; items = []; render();
      return;
    }
    $('#new').hidden = false; items = got; render();
  }

  $('#area').append(...SG.AREAS.map(a => el('option', { value: a, text: a })));
  document.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => { show = b.dataset.show; document.querySelectorAll('[data-show]').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); render(); }));
  $('#sort').addEventListener('change', render);
  $('#refresh').addEventListener('click', () => act(() => null));
  $('#new').addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('#send'); b.disabled = true; $('#sent').textContent = 'Sending…';
    try {
      await api.add({ title: $('#title').value, text: $('#text').value, area: $('#area').value });
      $('#title').value = ''; $('#text').value = ''; $('#sent').textContent = 'Thank you. Your suggestion is on the list.';
      show = 'open'; document.querySelectorAll('[data-show]').forEach(x => x.setAttribute('aria-pressed', x.dataset.show === 'open' ? 'true' : 'false'));
      await load();
    } catch (err) { $('#sent').textContent = ''; $('#err').textContent = 'Could not send: ' + (err.message || err); }
    b.disabled = false;
  });

  // ----- start -----
  try { S = await ts.setup(); } catch (e) { $('#sub').textContent = 'Could not open the dashboard data: ' + (e.message || e); return; }
  $('#sub').textContent = S.me.name + (S.manager ? ' · master: you can set a status and reply' : '');
  api = SG.create({ graph, config: window.qprConfig, ts, me: S.me, now: () => new Date() });
  // A master's visit makes sure everyone on the People list can open the suggestions.
  if (S.manager) {
    try { const res = await api.setup(); if (res.problems.length) { $('#banner').hidden = false; $('#banner').textContent = 'Could not share suggestions with: ' + res.problems.join('; '); } }
    catch (e) { $('#banner').hidden = false; $('#banner').textContent = 'Could not set up suggestions: ' + (e.message || e); }
  }
  try { await load(); } catch (e) { $('#err').textContent = 'Could not read the suggestions: ' + (e.message || e); }
})();
