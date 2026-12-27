// Microsoft 365 sign-in for the web version: authorisation code with PKCE, the same method
// src/graph.js uses in the desktop app, done by the browser. No client secret exists.
// The app can read and write the signed-in person's files and mail drafts. It can send mail only
// through sendToken(), used for one thing: the signed RSD timesheet a director approves.
(function () {
  'use strict';
  const C = window.qprConfig;
  const AUTH = 'https://login.microsoftonline.com/' + C.tenant + '/oauth2/v2.0';
  const KEY = 'qpr-auth';
  // The folder this page is served from, e.g. https://quorum-engineers.github.io/pr/
  const here = new URL('./', location.href);
  const REDIRECT = here.origin + here.pathname;

  const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function write(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { /* storage blocked */ } }
  function fail(code, message) { const e = new Error(message || code); e.code = code; return e; }

  async function tokenRequest(params) {
    const res = await fetch(AUTH + '/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(Object.assign({ client_id: C.client, scope: C.scope }, params)).toString()
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(j.error || 'token-error', j.error_description ? String(j.error_description).split('\n')[0] : 'Sign-in failed (' + res.status + ').');
    return j;
  }
  function keep(j) {
    const old = read() || {};
    const now = { access: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000, refresh: j.refresh_token || old.refresh, account: old.account || '', name: old.name || '' };
    write(now);
    return now;
  }

  let refreshing = null;
  // A valid access token, renewed when it has run out. Throws code "not-signed-in" when the person
  // has to sign in again (about once a day in a browser).
  // fresh = true asks Microsoft for a new token even if the current one has not run out (needed
  // once after the site is given a new permission, such as reading the calendar).
  async function token(fresh) {
    let c = read();
    if (!c || !c.refresh) throw fail('not-signed-in');
    if (fresh !== true && c.access && c.exp > Date.now()) return c.access;
    if (!refreshing) {
      refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: c.refresh }).then(keep)
        .finally(() => { refreshing = null; });
    }
    try { c = await refreshing; }
    catch (e) {
      // Only a refusal from Microsoft ends the sign-in; a network hiccup does not.
      if (e.code === 'invalid_grant' || e.code === 'interaction_required' || e.code === 'invalid_client') { write(null); throw fail('not-signed-in'); }
      throw e;
    }
    return c.access;
  }

  // A token that may send mail as the signed-in person. It is asked for separately, so that a
  // refusal never ends the sign-in: code "cannot-send" means the permission has not been given.
  let sending = null;
  async function sendToken() {
    if (sending && sending.exp > Date.now() && sending.account === status().account) return sending.access;
    await token();
    const c = read();
    let j;
    try { j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: c.refresh, scope: 'https://graph.microsoft.com/Mail.Send' }); }
    catch (e) { throw e.code ? fail('cannot-send', 'The dashboard has not been given permission to send email.') : e; }
    if (j.scope && !/\bMail\.Send\b/i.test(j.scope)) throw fail('cannot-send', 'The dashboard has not been given permission to send email.');
    sending = { access: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000, account: status().account };
    return sending.access;
  }

  async function signIn() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    // Microsoft sends the person back to the site's front page; remember which page asked.
    sessionStorage.setItem('qpr-pkce', JSON.stringify({ verifier, state, hash: location.hash, page: location.pathname }));
    const q = new URLSearchParams({
      client_id: C.client, response_type: 'code', redirect_uri: REDIRECT, response_mode: 'query', scope: C.scope,
      code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account', domain_hint: C.domain
    });
    location.assign(AUTH + '/authorize?' + q.toString());
  }

  // Run once when the page loads. Finishes a sign-in that is coming back from Microsoft.
  async function init() {
    const u = new URL(location.href);
    if (u.searchParams.has('code') || u.searchParams.has('error')) {
      let pk = null;
      try { pk = JSON.parse(sessionStorage.getItem('qpr-pkce')); } catch (e) { /* none */ }
      sessionStorage.removeItem('qpr-pkce');
      history.replaceState(null, '', REDIRECT + ((pk && pk.hash) || ''));
      if (u.searchParams.has('error')) return { signedIn: false, error: String(u.searchParams.get('error_description') || 'Sign-in was cancelled.').split('\n')[0] };
      if (!pk || pk.state !== u.searchParams.get('state')) return { signedIn: false, error: 'The sign-in could not be checked. Try again.' };
      try {
        const c = keep(await tokenRequest({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: REDIRECT, code_verifier: pk.verifier }));
        const res = await fetch('https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName', { headers: { Authorization: 'Bearer ' + c.access } });
        const me = res.ok ? await res.json() : {};
        c.account = me.mail || me.userPrincipalName || '';
        c.name = me.displayName || c.account;
        write(c);
        if (pk.page && pk.page !== location.pathname && pk.page.startsWith(here.pathname)) {
          location.replace(here.origin + pk.page + (pk.hash || ''));
          return { signedIn: true, redirecting: true };
        }
      } catch (e) { write(null); return { signedIn: false, error: String(e.message || e) }; }
    }
    const c = read();
    return { signedIn: !!(c && c.refresh) };
  }

  function status() { const c = read(); return { signedIn: !!(c && c.refresh), account: (c && c.account) || '', name: (c && c.name) || '' }; }
  function signOut() { write(null); location.reload(); }

  window.qprAuth = { init, signIn, signOut, status, token, sendToken };

  // In the desktop app, a page link marked data-app="N" needs app apiVersion N to open in the app
  // window; an older app opens it in the browser instead.
  if (window.qpr && window.qpr.native) document.querySelectorAll('a[data-app]').forEach(a => {
    if ((window.qpr.apiVersion || 1) < Number(a.dataset.app)) { a.target = '_blank'; a.rel = 'noopener'; }
  });
})();
