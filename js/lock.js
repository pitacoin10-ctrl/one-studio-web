/* One Studio Web — owner password lock.
   App khulte hi lock screen aati hai. Password wohi hai jo
   Cloudflare Worker par OWNER_PASSWORD secret hai; check Worker
   ke /login par hota hai, password page/code mein nahi hai.
   Sahi password par Worker ka token milta hai (12 ghante) aur
   wohi password voice/bank ke liye set ho jata hai, taake
   Settings mein dobara na likhna pare. */
(function () {
  'use strict';
  var WORKER_URL = 'https://one-studio-voice.shahid-saaqib.workers.dev';
  var TOKEN_STORAGE = 'one-studio-web-voice-token';

  function $(id) { return document.getElementById(id); }

  function showLock() {
    document.body.classList.add('locked');
    var input = $('lockPassword');
    if (input) { input.value = ''; setTimeout(function () { input.focus(); }, 50); }
  }

  function unlock(password, token) {
    try { localStorage.setItem(TOKEN_STORAGE, token); } catch (e) { /* blocked */ }
    if (window.OneStudioGemini && window.OneStudioGemini.setPassword) {
      // setPassword token saaf karta hai, is liye token us ke baad rakho
      window.OneStudioGemini.setPassword(password);
      try { localStorage.setItem(TOKEN_STORAGE, token); } catch (e) { /* blocked */ }
    }
    var field = $('voicePassword');
    if (field) field.value = password;
    document.body.classList.remove('locked');
    if (window.OneStudioBank && window.OneStudioBank.syncFromCloud) window.OneStudioBank.syncFromCloud();
  }

  function init() {
    var form = $('lockForm');
    if (!form) return;
    showLock();
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var password = $('lockPassword').value.trim();
      var btn = $('lockUnlockBtn');
      var err = $('lockError');
      err.textContent = '';
      if (!password) { err.textContent = 'Password likhein.'; return; }
      btn.disabled = true;
      btn.textContent = 'Check ho raha hai…';
      fetch(WORKER_URL + '/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: password })
      }).then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (json) {
          if (!resp.ok || !json.token) {
            throw new Error(resp.status === 401
              ? 'Password ghalat hai. Dobara likhein.'
              : (json.error || ('Login HTTP ' + resp.status)));
          }
          unlock(password, json.token);
        });
      }).catch(function (e) {
        err.textContent = e.message === 'Failed to fetch'
          ? 'Internet nahi hai — password check nahi ho saka.'
          : e.message;
      }).then(function () {
        btn.disabled = false;
        btn.textContent = 'Unlock';
      });
    });
    var lockBtn = $('lockBtn');
    if (lockBtn) lockBtn.addEventListener('click', function () {
      try { localStorage.removeItem(TOKEN_STORAGE); } catch (e) { /* blocked */ }
      showLock();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
