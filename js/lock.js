/* One Studio Web — owner password lock + password-yaad.
   Owner order 2026-12-24: jis browser par aik dafa password lag
   jaye, us par dobara na mange. Is liye sahi password par
   Cloudflare ka 180-din token is browser mein save rehta hai
   (plain password NAHI), har khulne par /refresh se token aage
   barh jata hai aur app khud khul jati hai. Lock button dabane
   se yaad khatam ho jati hai aur dobara password mangti hai.
   Password wohi hai jo Cloudflare Worker par OWNER_PASSWORD
   secret hai; check Worker par hota hai, page/code mein nahi. */
(function () {
  'use strict';
  var WORKER_URL = 'https://one-studio-voice.shahid-saaqib.workers.dev';
  var TOKEN_STORAGE = 'one-studio-web-voice-token';
  var PASSWORD_STORAGE = 'one-studio-web-voice-password';

  function $(id) { return document.getElementById(id); }
  function stored(key) {
    try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }
  function tokenValid(token) {
    var exp = Number(String(token || '').split('.')[0]);
    return isFinite(exp) && exp > Date.now();
  }

  function showLock(message) {
    document.body.classList.add('locked');
    var input = $('lockPassword');
    var err = $('lockError');
    if (err && message) err.textContent = message;
    if (input) { input.value = ''; setTimeout(function () { input.focus(); }, 50); }
  }

  function unlock() {
    document.body.classList.remove('locked');
    var field = $('voicePassword');
    if (field) {
      field.value = '';
      field.placeholder = 'Password yaad hai is browser par — dobara likhne ki zaroorat nahi';
    }
    if (window.OneStudioBank && window.OneStudioBank.syncFromCloud) {
      window.OneStudioBank.syncFromCloud();
    }
  }

  function clearRemembered() {
    try {
      localStorage.removeItem(TOKEN_STORAGE);
      localStorage.removeItem(PASSWORD_STORAGE);
    } catch (e) { /* blocked */ }
    var field = $('voicePassword');
    if (field) {
      field.value = '';
      field.placeholder = 'Your voice password — key stays hidden';
    }
  }

  function login(password) {
    if (window.OneStudioGemini && window.OneStudioGemini.loginWithPassword) {
      return window.OneStudioGemini.loginWithPassword(password);
    }
    return fetch(WORKER_URL + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password })
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (json) {
        if (!resp.ok || !json.token) {
          var err = new Error(json.error || ('Login HTTP ' + resp.status));
          err.status = resp.status;
          throw err;
        }
        try {
          localStorage.setItem(TOKEN_STORAGE, json.token);
          localStorage.removeItem(PASSWORD_STORAGE);
        } catch (e) { /* blocked */ }
        return json.token;
      });
    });
  }

  // Yaad wala login: token ho to khud khul jaye, password na mange.
  function tryRemembered() {
    var token = stored(TOKEN_STORAGE);
    var oldPassword = stored(PASSWORD_STORAGE); // purana plain password
    if (tokenValid(token)) {
      unlock();
      // Token ko aage barhao; fail ho to bhi app khuli rahe
      // (offline par local bank chalega, voice ko internet chahiye).
      if (window.OneStudioGemini && window.OneStudioGemini.refreshToken) {
        window.OneStudioGemini.refreshToken().catch(function (err) {
          if (err && err.status === 401) {
            // Token server par manzoor nahi (password badal gaya hoga)
            clearRemembered();
            showLock('Password badal gaya lagta hai — naya password likhein.');
          }
        });
      }
      return true;
    }
    if (oldPassword) {
      // Purana save password token mein badal do, phir plain hata do.
      login(oldPassword).then(unlock).catch(function (err) {
        clearRemembered();
        showLock(err && err.status === 401
          ? 'Save password ghalat hai — sahi password likhein.'
          : '');
      });
      // Jawab aane tak lock screen par "check ho raha" dikhao
      var btn = $('lockUnlockBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Check ho raha hai…'; }
      return true;
    }
    return false;
  }

  function init() {
    var form = $('lockForm');
    if (!form) return;
    if (!tryRemembered()) showLock();
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var password = $('lockPassword').value.trim();
      var btn = $('lockUnlockBtn');
      var err = $('lockError');
      err.textContent = '';
      if (!password) { err.textContent = 'Password likhein.'; return; }
      btn.disabled = true;
      btn.textContent = 'Check ho raha hai…';
      login(password).then(function () {
        unlock();
      }).catch(function (e) {
        err.textContent = e.message === 'Failed to fetch'
          ? 'Internet nahi hai — password check nahi ho saka.'
          : (e.status === 401 ? 'Password ghalat hai. Dobara likhein.' : e.message);
      }).then(function () {
        btn.disabled = false;
        btn.textContent = 'Unlock';
      });
    });
    var lockBtn = $('lockBtn');
    if (lockBtn) lockBtn.addEventListener('click', function () {
      clearRemembered();
      showLock();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
