/* One Studio Web — Gemini TTS client.
   Preferred route: the owner's Cloudflare Worker (one-studio-voice)
   holds the Gemini key as a secret; this page only sends the text and
   the owner's voice password login, and receives a WAV back. The key
   never reaches the browser.
   Backup route: a key pasted in Settings (localStorage, this browser
   only) sent straight to Google, as before.
   Model chain: try the selected model, fall back to the next one on error. */

(function () {
  'use strict';

  var SAMPLE_RATE = 24000;

  var BATCH_MODEL = 'gemini-3.8-flash-tts';
  // Owner order 2026-12-24: 3.8, 3.5 aur 3.1 models bhi dalo. Gemini
  // ki asal TTS list check ki (models API, 2026-12-24): 3.5 ka koi
  // TTS model hai hi nahi (3.5 sirf text/transcribe hai), is liye
  // voice models ye hain — 3.8, 3.8 Lite, 3.1, phir purane 2.5.
  var MODELS = [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
    'gemini-3.1-flash-tts-preview',
    'gemini-2.5-flash-preview-tts',
    'gemini-2.5-pro-preview-tts'
  ];
  // Batch (5 sawal = 1 request) in models par chalta hai; 2.5 par
  // lambi batch awaz ka volume gir jata tha, is liye woh batch mein
  // nahi. Settings mein jo model chuna ho, batch usi se banti hai.
  var BATCH_MODELS = [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
    'gemini-3.1-flash-tts-preview'
  ];
  function batchModel() {
    var m = getModel();
    return BATCH_MODELS.indexOf(m) >= 0 ? m : BATCH_MODEL;
  }

  // Worker /tts batch hadd (worker.js se same): ek segment 1200 chars,
  // ek batch 16 segments / 4200 chars. Is se lamba sawal poori batch
  // girata tha; ab planner khud chhoti batches bana leta hai (neeche
  // planBatches) — pehle sawal (group) ke hisaab se, phir segment,
  // phir lamba segment jumlon mein toot kar.
  var MAX_SEGMENT_CHARS = 1200;
  var MAX_BATCH_SEGMENTS = 16;
  var MAX_BATCH_CHARS = 4200;
  // Text check model (voice nahi): 3.5 ka voice model nahi hai, aur
  // gemini-3.5-flash ka exact text naam code/reports se confirm nahi
  // hua, is liye pakka maujood gemini-2.5-flash istemal hota hai.
  var CHECK_MODEL = 'gemini-2.5-flash';
  var lastBatchReport = null;
  // Bani hui awaz is session mein yaad rehti hai (text + voice +
  // model ke hisaab se). Video dobara banani pare (masalan pehli
  // dafa kuch batches fail ho gayin) to jo clips ban chuke hain woh
  // dobara Gemini se nahi bante — quota zaya nahi hota, sirf
  // khamosh reh gaye hisse bante hain.
  var voiceClipCache = {};
  // Awaz ki requests hamesha ek ke baad ek (queue) — aik sath zyada
  // requests bhejne se load/rate par reject hota hai (owner ki
  // tashkhees 2026-12-24: khamoshi load par request reject honay se
  // aayi thi).
  var voiceQueue = Promise.resolve();
  function sleepMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }
  function voiceCacheKey(text, opts) {
    opts = opts || {};
    return [batchModel(), opts.voice || getVoice(), text].join('|');
  }

  // Owner order 2026-12-24: English ahista, jaisay Urdu bolta hai,
  // taake Pakistan ke students samajh saken. Urdu script wali awaz
  // waisi hi; English slow + clear style mein.
  var ENGLISH_SLOW_STYLE = 'Speaking slowly and clearly in simple English for Pakistani school students, slow steady pace, clear pauses between phrases, pronounce every word fully, do not rush';
  function voiceStyleFor(text) {
    return /[\u0600-\u06FF]/.test(text || '')
      ? 'Clear, friendly quiz host, steady pace'
      : ENGLISH_SLOW_STYLE;
  }

  var VOICES = [
    'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede',
    'Zephyr', 'Leda', 'Callirrhoe', 'Autonoe', 'Enceladus'
  ];

  var WORKER_URL = 'https://one-studio-voice.shahid-saaqib.workers.dev';

  var KEY_STORAGE = 'one-studio-web-gemini-key';
  var PASSWORD_STORAGE = 'one-studio-web-voice-password';
  var TOKEN_STORAGE = 'one-studio-web-voice-token';
  var MODEL_STORAGE = 'one-studio-web-gemini-model';
  var VOICE_STORAGE = 'one-studio-web-gemini-voice';

  function getKey() {
    try { return localStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; }
  }
  function setKey(key) {
    try { localStorage.setItem(KEY_STORAGE, key || ''); } catch (e) { /* blocked */ }
  }
  // Backup key is browser ke localStorage mein plain rehti hai (sirf
  // backup rasta; asal keys Cloudflare par encrypted hain). Settings
  // se saaf karne ke liye ye do function hain.
  function hasBackupKey() { return Boolean(getKey()); }
  function clearBackupKey() {
    try { localStorage.removeItem(KEY_STORAGE); } catch (e) { /* blocked */ }
  }
  function getPassword() {
    try { return localStorage.getItem(PASSWORD_STORAGE) || ''; } catch (e) { return ''; }
  }
  function setPassword(pw) {
    try {
      localStorage.setItem(PASSWORD_STORAGE, pw || '');
      localStorage.removeItem(TOKEN_STORAGE);
    } catch (e) { /* blocked */ }
  }
  // Password-yaad (owner order 2026-12-24): jis browser par aik dafa
  // password lag jaye, dobara na mange. Plain password browser mein
  // NAHI rakha jata — sirf Cloudflare ka 180-din token rehta hai,
  // jo har app khulne par /refresh se aage barh jata hai.
  function getToken() {
    try { return localStorage.getItem(TOKEN_STORAGE) || ''; } catch (e) { return ''; }
  }
  function tokenExpiry(token) {
    var exp = Number(String(token || '').split('.')[0]);
    return isFinite(exp) ? exp : 0;
  }
  function hasValidToken() { return tokenExpiry(getToken()) > Date.now(); }
  function hasAuth() { return hasValidToken() || Boolean(getPassword()); }
  function clearAuth() {
    try {
      localStorage.removeItem(TOKEN_STORAGE);
      localStorage.removeItem(PASSWORD_STORAGE);
    } catch (e) { /* blocked */ }
  }
  // Voice is available with the remembered login, a typed password,
  // or a backup key.
  function hasVoice() { return Boolean(hasAuth() || getKey()); }

  function loginWithPassword(password) {
    return fetch(WORKER_URL + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password })
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (json) {
        if (!resp.ok || !json.token) {
          var err = new Error(json.error || ('Voice login HTTP ' + resp.status));
          err.status = resp.status;
          throw err;
        }
        try {
          localStorage.setItem(TOKEN_STORAGE, json.token);
          // Plain password browser se hata do — token hi yaad hai.
          localStorage.removeItem(PASSWORD_STORAGE);
        } catch (e) { /* blocked */ }
        return json.token;
      });
    });
  }

  function refreshToken() {
    var token = getToken();
    if (!token) return Promise.reject(new Error('No saved login.'));
    return fetch(WORKER_URL + '/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token }
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (json) {
        if (!resp.ok || !json.token) {
          var err = new Error(json.error || ('Refresh HTTP ' + resp.status));
          err.status = resp.status;
          throw err;
        }
        try { localStorage.setItem(TOKEN_STORAGE, json.token); } catch (e) { /* blocked */ }
        return json.token;
      });
    });
  }

  function workerLogin() {
    if (hasValidToken()) return Promise.resolve(getToken());
    var pw = getPassword();
    if (pw) return loginWithPassword(pw); // purana plain password token mein badal jata hai
    return Promise.reject(new Error('Login khatam ho gaya hai — page refresh karke password likhein.'));
  }

  /* Separate Gemini keys per language/topic (owner order 2026-12-24):
     keys are typed in Settings boxes and saved on the Cloudflare
     Worker (encrypted), never kept in this browser. Each voice call
     names its key box (slot): topic box first, then the language box
     (english/urdu), then the Worker's default secret key. */
  function slugifySlot(name) {
    return String(name || '').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  }

  function workerCall(path, options) {
    options = options || {};
    function attempt(token) {
      var headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token };
      return fetch(WORKER_URL + path, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      }).then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (json) {
          if (!resp.ok) {
            var err = new Error(json.error || ('Voice server HTTP ' + resp.status));
            err.status = resp.status;
            if (json.upstreamStatus) err.upstreamStatus = json.upstreamStatus;
            if (json.keyBox) err.keyBox = json.keyBox;
            if (json.model) err.model = json.model;
            throw err;
          }
          return json;
        });
      });
    }
    return workerLogin().then(function (token) {
      return attempt(token).catch(function (err) {
        if (err.status !== 401) throw err;
        try { localStorage.removeItem(TOKEN_STORAGE); } catch (e) { /* blocked */ }
        return workerLogin().then(attempt);
      });
    });
  }

  // -> { slots: [{slot, hint, updatedAt}], defaultKey: bool }
  function listKeys() { return workerCall('/keys'); }
  function saveKey(slot, key) {
    return workerCall('/keys', { method: 'POST', body: { slot: slugifySlot(slot), key: key } });
  }
  function deleteKey(slot) {
    return workerCall('/keys?slot=' + encodeURIComponent(slugifySlot(slot)), { method: 'DELETE' });
  }

  /* ---------- ElevenLabs awaz (owner order 2026-12-24) ----------
     Key Settings ke alag box se Cloudflare Worker par encrypted
     save hoti hai, browser mein kabhi nahi rehti. Awaz Worker ke
     zariye banti hai, har segment (sawal/options/jawab) alag
     request — timing saaf, charon options timer se pehle khatam.
     Urdu sirf Eleven v3/v4 par hai. Fail ho to asal error aata
     hai, chup chaap Gemini par switch kabhi nahi hota. */
  var ELEVEN_MODELS = [
    { id: 'eleven_v4', name: 'Eleven v4 (Urdu)' },
    { id: 'eleven_v3', name: 'Eleven v3 (Urdu)' }
  ];
  var elevenClipCache = {};
  function elevenKeyStatus() { return workerCall('/elevenlabs/key'); }
  function saveElevenKey(key) {
    return workerCall('/elevenlabs/key', { method: 'POST', body: { key: key } });
  }
  function deleteElevenKey() {
    return workerCall('/elevenlabs/key', { method: 'DELETE' });
  }
  // Nayi key bheji jaye to wohi test hoti hai, save nahi hoti.
  function testElevenKey(key) {
    return workerCall('/elevenlabs/test', {
      method: 'POST', body: key ? { key: key } : {}
    });
  }
  function listElevenVoices() { return workerCall('/elevenlabs/voices'); }

  function elevenTtsOnce(text, voiceId, modelId, token) {
    return fetch(WORKER_URL + '/elevenlabs/tts', {
      method: 'POST',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(180000) : undefined,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({ text: text, voiceId: voiceId, modelId: modelId })
    }).then(function (resp) {
      if (resp.ok) return resp.blob();
      return resp.json().catch(function () { return {}; }).then(function (json) {
        var err = new Error(json.error || ('ElevenLabs voice server HTTP ' + resp.status));
        err.status = resp.status;
        if (json.upstreamStatus) err.upstreamStatus = json.upstreamStatus;
        throw err;
      });
    });
  }
  function elevenTts(text, voiceId, modelId) {
    return workerLogin().then(function (token) {
      return elevenTtsOnce(text, voiceId, modelId, token).catch(function (err) {
        if (err.status !== 401 || err.upstreamStatus) throw err;
        try { localStorage.removeItem(TOKEN_STORAGE); } catch (e) { /* blocked */ }
        return workerLogin().then(function (fresh) {
          return elevenTtsOnce(text, voiceId, modelId, fresh);
        });
      });
    });
  }

  function workerTtsOnce(body, token) {
    return fetch(WORKER_URL + '/tts', {
      method: 'POST',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(180000) : undefined,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify(body)
    }).then(function (resp) {
      if (resp.ok) {
        return resp.blob().then(function (blob) {
          blob.keyBox = resp.headers.get('X-Key-Box') || '';
          blob.model = resp.headers.get('X-Model') || '';
          return blob;
        });
      }
      return resp.json().catch(function () { return {}; }).then(function (json) {
        var err = new Error(json.error || ('Voice server HTTP ' + resp.status));
        err.status = resp.status;
        if (json.upstreamStatus) err.upstreamStatus = json.upstreamStatus;
        if (json.keyBox) err.keyBox = json.keyBox;
        if (json.model) err.model = json.model;
        throw err;
      });
    });
  }

  function synthesizeViaWorkerOnce(text, model, voice, token, slot, fallbackSlot) {
    return workerTtsOnce({
      text: text, model: model, voice: voice,
      slot: slot || '', fallbackSlot: fallbackSlot || ''
    }, token);
  }

  function synthesizeViaWorker(text, model, voice, slot, fallbackSlot) {
    return workerLogin().then(function (token) {
      return synthesizeViaWorkerOnce(text, model, voice, token, slot, fallbackSlot)
        .catch(function (err) {
          if (err.status !== 401) throw err;
          // Token expired — clear it, log in again, retry once.
          try { localStorage.removeItem(TOKEN_STORAGE); } catch (e) { /* blocked */ }
          return workerLogin().then(function (fresh) {
            return synthesizeViaWorkerOnce(text, model, voice, fresh, slot, fallbackSlot);
          });
        });
    });
  }
  function getModel() {
    try { return localStorage.getItem(MODEL_STORAGE) || MODELS[0]; } catch (e) { return MODELS[0]; }
  }
  function setModel(m) {
    try { localStorage.setItem(MODEL_STORAGE, m); } catch (e) { /* blocked */ }
  }
  function getVoice() {
    try { return localStorage.getItem(VOICE_STORAGE) || VOICES[0]; } catch (e) { return VOICES[0]; }
  }
  function setVoice(v) {
    try { localStorage.setItem(VOICE_STORAGE, v); } catch (e) { /* blocked */ }
  }

  function pcmToWavBlob(base64) {
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // Kuch models WAV container dete hain — asal PCM hissa nikalo,
    // warna double header se awaz kharab hoti hai.
    if (bytes.length > 44 && bytes[0] === 0x52 && bytes[1] === 0x49) {
      var dv = new DataView(bytes.buffer);
      var off = 12;
      while (off + 8 <= bytes.length) {
        var id = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
        var size = dv.getUint32(off + 4, true);
        if (id === 'data') { bytes = bytes.slice(off + 8, off + 8 + size); break; }
        off += 8 + size + (size % 2);
      }
    }
    var len = bytes.length;
    // 16-bit PCM mono, 24000 Hz.
    var header = new ArrayBuffer(44);
    var view = new DataView(header);
    function wstr(off, s) { for (var i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); }
    wstr(0, 'RIFF');
    view.setUint32(4, 36 + len, true);
    wstr(8, 'WAVE');
    wstr(12, 'fmt ');
    view.setUint32(16, 16, true);      // subchunk size
    view.setUint16(20, 1, true);       // PCM
    view.setUint16(22, 1, true);       // mono
    view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, SAMPLE_RATE * 2, true); // byte rate
    view.setUint16(32, 2, true);       // block align
    view.setUint16(34, 16, true);      // bits per sample
    wstr(36, 'data');
    view.setUint32(40, len, true);
    return new Blob([header, bytes], { type: 'audio/wav' });
  }

  function synthesizeOnce(text, model, voice, apiKey) {
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) + ':generateContent';
    return fetch(url, {
      method: 'POST',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(180000) : undefined,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ parts: [model.indexOf('gemini-3.8') === 0
          ? { text: text, speechMetadata: { style: voiceStyleFor(text) } }
          : { text: text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
          }
        }
      })
    }).then(function (resp) {
      if (!resp.ok) {
        var err = new Error('Gemini HTTP ' + resp.status);
        err.status = resp.status;
        err.upstreamStatus = resp.status;
        throw err;
      }
      return resp.json();
    }).then(function (json) {
      var parts = (((json.candidates || [])[0] || {}).content || {}).parts || [];
      var audio = null;
      parts.forEach(function (p) {
        if (p.inlineData && p.inlineData.data) audio = p.inlineData.data;
      });
      if (!audio) throw new Error('Gemini returned no audio');
      return pcmToWavBlob(audio);
    });
  }

  /* ---------- ghalti ki pehchan: quota / network / 5xx ----------
     Batch fail par sirf network ya 5xx par ek dafa wohi model dobara
     chalta hai. Quota (429) par dobara nahi — aur doosri key bhi
     khud nahi chalti (owner rule), jab tak opts.allowFallbackKey
     true na ho. Har error mein key box aur model ka naam aata hai. */
  function isQuotaError(err) {
    if (!err) return false;
    if (err.status === 429 || err.upstreamStatus === 429) return true;
    return /quota|rate.?limit|resource.?exhausted|too many requests/i
      .test(String(err.message || ''));
  }
  // Load/rate reject: 429, 503, ya "overloaded / try again" wala
  // jawab. Aisi ghalti par foran dobara nahi — thoda ruk kar,
  // chhoti batch se koshish hoti hai.
  function isLoadError(err) {
    if (!err) return false;
    if (isQuotaError(err)) return true;
    var status = err.upstreamStatus || err.status || 0;
    if (status === 503 || status === 502) return true;
    return /overload|try again|temporarily|unavailable|high demand/i
      .test(String(err.message || ''));
  }
  function isRetryableError(err) {
    if (!err || isQuotaError(err)) return false;
    var status = err.upstreamStatus || err.status || 0;
    if (status >= 500) return true;
    // fetch ka network fail: status hi nahi hota (TypeError).
    return !status && /fetch|network|load failed|failed to/i
      .test(String(err.message || ''));
  }
  function isBatchUnsupportedError(err) {
    if (!err) return false;
    var status = err.upstreamStatus || err.status || 0;
    return (status === 404 || status === 501) &&
      /batch|segment|unsupported|not supported/i.test(String(err.message || ''));
  }
  function boxNameFor(opts, err) {
    if (err && err.keyBox) return err.keyBox;
    if (opts && opts.apiKey) return 'backup key';
    if (opts && opts.slot) return opts.slot;
    if (opts && opts.fallbackSlot) return opts.fallbackSlot;
    return hasAuth() ? 'default' : 'backup key';
  }
  function decorateError(err, opts, model) {
    var box = boxNameFor(opts, err);
    var msg = String((err && err.message) || err || 'Voice failed.');
    if (msg.indexOf('key box:') < 0) {
      msg += ' (key box: ' + box + ', model: ' + (model || batchModel()) + ')';
    } else if (msg.indexOf('model:') < 0 && model) {
      msg = msg.replace(/\)\s*$/, ', model: ' + model + ')');
    }
    var out = new Error(msg);
    if (err) {
      out.status = err.status;
      out.upstreamStatus = err.upstreamStatus;
      out.keyBox = box;
      out.model = model || (err && err.model);
    }
    return out;
  }

  // Synthesize one narration text. Tries the selected model, then the
  // next model in the chain. Resolves with a WAV Blob. Worker ki
  // single-text hadd 1000 chars hai, is liye lamba text jumlon mein
  // toot kar hisso mein banta hai aur WAV jud jata hai.
  function synthesize(text, opts) {
    opts = opts || {};
    var clean = String(text || '').trim();
    if (clean.length > 950 && !opts._piece) {
      var pieces = splitLongText(clean, 900);
      var chain = Promise.resolve([]);
      pieces.forEach(function (piece) {
        chain = chain.then(function (blobs) {
          var pieceOpts = Object.assign({}, opts, { _piece: true });
          return synthesize(piece, pieceOpts).then(function (blob) {
            blobs.push(blob);
            return blobs;
          });
        });
      });
      return chain.then(function (blobs) { return joinWavBlobs(blobs); });
    }
    return synthesizeOneText(clean, opts);
  }

  function synthesizeOneText(text, opts) {
    opts = opts || {};
    var apiKey = opts.apiKey || getKey();
    var useWorker = !opts.apiKey && hasAuth();
    if (!useWorker && !apiKey) {
      return Promise.reject(new Error('No voice set — add the voice password in Settings, or render silent.'));
    }
    var voice = opts.voice || getVoice();
    var models = [];
    var preferred = opts.model || getModel();
    models.push(preferred);
    // Key test aik hi request mein hota hai (quota bacha kar) —
    // fail ho to saaf error, chup chaap doosra model nahi.
    if (!opts.singleModel) {
      MODELS.forEach(function (m) { if (models.indexOf(m) < 0) models.push(m); });
    }
    var attempt = 0;
    function next() {
      if (attempt >= models.length) return Promise.reject(new Error('All Gemini TTS models failed.'));
      var model = models[attempt++];
      var call = useWorker
        ? synthesizeViaWorker(text, model, voice, opts.slot, opts.fallbackSlot)
        : synthesizeOnce(text, model, voice, apiKey);
      return call.then(function (blob) {
        blob.attempts = attempt;
        return blob;
      }).catch(function (err) {
        // Quota (429) ya 400/401/403 par agla model bhi wohi jawab
        // dega — chain rok do, quota burn na karo. Sirf 404/5xx/
        // network par agla model chalta hai.
        var status = (err && (err.upstreamStatus || err.status)) || 0;
        var stop = isQuotaError(err) || status === 400 || status === 401 || status === 403;
        if (!stop && attempt < models.length) return next();
        throw decorateError(err, opts, model);
      });
    }
    return next();
  }


  /* ---------- batch voice: 5 questions in ONE Gemini request ----------
     Owner order 2026-12-23: Gemini quota is about 20 requests/day, so
     one request must carry 5 questions. Proven live the same night:
     gemini-3.8-flash-tts, 15 turns (question / options / answer x5),
     one <long pause> between turns, returned one WAV whose 14 long
     silences split cleanly back into the 15 clips. The old 2.5 model
     in one long text collapsed in volume after the first segment, so
     batch voice always uses 3.8 and never falls back to another model
     (a fallback would spend a second request). */
  function synthesizeBatchViaWorkerOnce(segments, voice, token, slot, fallbackSlot) {
    return workerTtsOnce({
      segments: segments, model: batchModel(), voice: voice,
      slot: slot || '', fallbackSlot: fallbackSlot || ''
    }, token);
  }

  function synthesizeBatchViaWorker(segments, voice, slot, fallbackSlot) {
    return workerLogin().then(function (token) {
      return synthesizeBatchViaWorkerOnce(segments, voice, token, slot, fallbackSlot)
        .catch(function (err) {
          if (err.status !== 401) throw err;
          try { localStorage.removeItem(TOKEN_STORAGE); } catch (e) { /* blocked */ }
          return workerLogin().then(function (fresh) {
            return synthesizeBatchViaWorkerOnce(segments, voice, fresh, slot, fallbackSlot);
          });
        });
    });
  }

  function pcmBytesFromBase64(base64) {
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // 3.8 may return a WAV container instead of raw PCM; strip it.
    if (bytes.length > 44 && bytes[0] === 0x52 && bytes[1] === 0x49 &&
        bytes[2] === 0x46 && bytes[3] === 0x46) {
      var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      var off = 12;
      while (off + 8 <= bytes.length) {
        var id = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
        var size = view.getUint32(off + 4, true);
        if (id === 'data') return bytes.slice(off + 8, off + 8 + size);
        off += 8 + size + (size % 2);
      }
    }
    return bytes;
  }

  function wavBlobFromPcmBytes(bytes) {
    var header = new ArrayBuffer(44);
    var view = new DataView(header);
    function wstr(off, str) { for (var i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); }
    wstr(0, 'RIFF'); view.setUint32(4, 36 + bytes.length, true); wstr(8, 'WAVE');
    wstr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, SAMPLE_RATE * 2, true); view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); wstr(36, 'data'); view.setUint32(40, bytes.length, true);
    return new Blob([header, bytes], { type: 'audio/wav' });
  }

  function batchContent(segments) {
    return segments.map(function (segment, i) {
      return {
        type: 'text',
        text: i === segments.length - 1 ? segment : segment + ' <long pause>',
        annotations: [{
          type: 'speech_metadata',
          speaker: 'Speaker ' + (1 + (i % 2)),
          style: voiceStyleFor(segment)
        }]
      };
    });
  }

  function synthesizeBatchDirect(segments, voice, apiKey) {
    return fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        model: batchModel(),
        input: [{ type: 'user_input', content: batchContent(segments) }],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: {
            speakers: [
              { speaker: 'Speaker 1', voice: voice },
              { speaker: 'Speaker 2', voice: voice }
            ]
          }
        }
      })
    }).then(function (resp) {
      if (!resp.ok) {
        var err = new Error('Gemini batch voice failed (HTTP ' + resp.status + ').');
        err.status = resp.status;
        err.upstreamStatus = resp.status;
        throw err;
      }
      return resp.json();
    }).then(function (json) {
      var blocks = [];
      (json.steps || []).forEach(function (step) {
        (step.content || []).forEach(function (item) {
          if (item.type === 'audio' && item.data) blocks.push(pcmBytesFromBase64(item.data));
        });
      });
      if (!blocks.length) throw new Error('Gemini returned no audio');
      var total = blocks.reduce(function (sum, b) { return sum + b.length; }, 0);
      var joined = new Uint8Array(total);
      var at = 0;
      blocks.forEach(function (b) { joined.set(b, at); at += b.length; });
      return wavBlobFromPcmBytes(joined);
    });
  }

  /* ---------- lamba segment / batch planner ----------
     1200 chars se lamba segment pehle jumlon, phir clause, phir
     lafzon par tootta hai (aakhri hal hard cut). Phir batches banti
     hain: pehle poora sawal (opts.groups mein har segment ka group
     number; na ho to har segment apna group), sawal hadd se bara ho
     to us ke segments, segment bara ho to us ke hisse. Har batch
     worker ki hadd ke andar: 16 segments, 4200 chars (opts se kam
     ho sakta hai). Ek lamba sawal ab poori batch nahi girata. */
  function splitLongText(text, maxChars) {
    var clean = String(text || '').trim();
    if (!clean) return [];
    if (clean.length <= maxChars) return [clean];
    function pack(parts) {
      var out = [];
      var cur = '';
      parts.forEach(function (part) {
        var p = String(part || '').trim();
        if (!p) return;
        if (p.length > maxChars) {
          if (cur) { out.push(cur); cur = ''; }
          splitLongText(p, maxChars).forEach(function (sub) { out.push(sub); });
          return;
        }
        if (cur && cur.length + 1 + p.length > maxChars) {
          out.push(cur);
          cur = p;
        } else {
          cur = cur ? cur + ' ' + p : p;
        }
      });
      if (cur) out.push(cur);
      return out;
    }
    var sentences = clean.match(/[^.!?؟۔]+[.!?؟۔]*/g) || [clean];
    if (sentences.length > 1) return pack(sentences);
    var clauses = clean.match(/[^,;:،]+[,;:،]*/g) || [clean];
    if (clauses.length > 1) return pack(clauses);
    var words = clean.split(/\s+/);
    if (words.length > 1) return pack(words);
    var hard = [];
    for (var i = 0; i < clean.length; i += maxChars) {
      hard.push(clean.slice(i, i + maxChars));
    }
    return hard;
  }

  // texts: segment strings. opts.groups[i] = sawal/group number.
  // -> { batches: [{pieces:[{orig,text,group}], chars}], requestCount }
  function planBatches(texts, opts) {
    opts = opts || {};
    var maxChars = Math.min(opts.maxBatchChars || MAX_BATCH_CHARS, MAX_BATCH_CHARS);
    var maxSegments = Math.min(opts.maxBatchSegments || MAX_BATCH_SEGMENTS,
      MAX_BATCH_SEGMENTS);
    var pieces = [];
    (texts || []).forEach(function (text, orig) {
      var group = opts.groups && opts.groups[orig] !== undefined
        ? opts.groups[orig] : orig;
      splitLongText(text, MAX_SEGMENT_CHARS).forEach(function (piece) {
        pieces.push({ orig: orig, text: piece, group: group });
      });
    });
    // Units: lagataar ek group ke pieces (poora sawal) ek unit.
    var units = [];
    pieces.forEach(function (piece) {
      var last = units[units.length - 1];
      if (last && last.group === piece.group) last.pieces.push(piece);
      else units.push({ group: piece.group, pieces: [piece] });
    });
    var batches = [];
    var cur = null;
    function flush() { if (cur && cur.pieces.length) batches.push(cur); cur = null; }
    function addPieces(list) {
      var chars = list.reduce(function (s, p) { return s + p.text.length; }, 0);
      if (cur && (cur.pieces.length + list.length > maxSegments ||
          cur.chars + chars > maxChars)) flush();
      if (!cur) cur = { pieces: [], chars: 0 };
      list.forEach(function (p) { cur.pieces.push(p); });
      cur.chars += chars;
    }
    units.forEach(function (unit) {
      var unitChars = unit.pieces.reduce(function (s, p) { return s + p.text.length; }, 0);
      if (unit.pieces.length <= maxSegments && unitChars <= maxChars) {
        addPieces(unit.pieces);
      } else {
        // Sawal hadd se bara: us ke segments/hisse alag alag pack hon.
        unit.pieces.forEach(function (piece) { addPieces([piece]); });
      }
    });
    flush();
    return { batches: batches, requestCount: batches.length, pieces: pieces };
  }

  function silentSecondsFor(text) {
    // Takreeban 13 chars/second bolne ki raftaar; hadd 0.8–30s.
    return Math.max(0.8, Math.min(30, String(text || '').length / 13));
  }
  function silentPcmBytes(text) {
    var frames = Math.round(silentSecondsFor(text) * SAMPLE_RATE);
    return new Uint8Array(frames * 2); // 16-bit mono khamoshi
  }
  function silentBuffer(text, audioCtx) {
    var rate = (audioCtx && audioCtx.sampleRate) || SAMPLE_RATE;
    var frames = Math.max(1, Math.round(silentSecondsFor(text) * rate));
    return audioCtx.createBuffer(1, frames, rate);
  }
  function concatBuffers(buffers, audioCtx) {
    if (buffers.length === 1) return buffers[0];
    var channels = buffers[0].numberOfChannels;
    var rate = buffers[0].sampleRate;
    var total = buffers.reduce(function (s, b) { return s + b.length; }, 0);
    var out = audioCtx.createBuffer(channels, total, rate);
    for (var c = 0; c < channels; c++) {
      var at = 0;
      var target = out.getChannelData(c);
      buffers.forEach(function (b) {
        var data = b.getChannelData(Math.min(c, b.numberOfChannels - 1));
        target.set(data, at);
        at += b.length;
      });
    }
    return out;
  }
  function pcmBytesFromWavBlob(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      if (bytes.length > 44 && bytes[0] === 0x52 && bytes[1] === 0x49) {
        var view = new DataView(buf);
        var off = 12;
        while (off + 8 <= bytes.length) {
          var id = String.fromCharCode(bytes[off], bytes[off + 1],
            bytes[off + 2], bytes[off + 3]);
          var size = view.getUint32(off + 4, true);
          if (id === 'data') return bytes.slice(off + 8, off + 8 + size);
          off += 8 + size + (size % 2);
        }
      }
      return bytes;
    });
  }
  function joinWavBlobs(blobs) {
    var chain = Promise.resolve([]);
    blobs.forEach(function (blob) {
      chain = chain.then(function (parts) {
        return pcmBytesFromWavBlob(blob).then(function (pcm) {
          parts.push(pcm);
          return parts;
        });
      });
    });
    return chain.then(function (parts) {
      var total = parts.reduce(function (s, p) { return s + p.length; }, 0);
      var joined = new Uint8Array(total);
      var at = 0;
      parts.forEach(function (p) { joined.set(p, at); at += p.length; });
      var blob = wavBlobFromPcmBytes(joined);
      blob.attempts = blobs.reduce(function (s, b) { return s + (b.attempts || 1); }, 0);
      return blob;
    });
  }

  /* Ek sub-batch ki koshish. Qaidah:
     - network/5xx fail: wohi model, wohi key box, sirf EK retry.
     - quota (429): retry nahi; opts.allowFallbackKey true ho tab hi
       agli key (topic -> language -> default), warna saaf error
       jismein box aur model ka naam hai. Default false (owner rule:
       chup chaap doosri key nahi).
     - baqi fail: koi retry nahi.
     report.requests mein asal koshishen ginti hain (retry samet). */
  function attemptBatch(pieces, opts, report) {
    var voice = opts.voice || getVoice();
    var apiKey = opts.apiKey || getKey();
    var useWorker = !opts.apiKey && hasAuth();
    var model = batchModel();
    var candidates = [{ slot: opts.slot || '', fallbackSlot: opts.fallbackSlot || '' }];
    if (opts.allowFallbackKey && useWorker) {
      if (opts.fallbackSlot && opts.fallbackSlot !== opts.slot) {
        candidates.push({ slot: opts.fallbackSlot, fallbackSlot: '' });
      }
      candidates.push({ slot: '', fallbackSlot: '' });
    }
    var texts = pieces.map(function (p) { return p.text; });
    function tryCandidate(index, retried) {
      var cand = candidates[index];
      report.requests++;
      if (opts.onRequest) {
        opts.onRequest({
          attempt: report.requests, planned: report.plannedRequests,
          slot: cand.slot || 'default', model: model, segments: texts.length
        });
      }
      var call = useWorker
        ? synthesizeBatchViaWorker(texts, voice, cand.slot, cand.fallbackSlot)
        : synthesizeBatchDirect(texts, voice, apiKey);
      return call.then(function (blob) {
        return { blob: blob, slotUsed: blob.keyBox || cand.slot || 'default', model: blob.model || model };
      }).catch(function (err) {
        if (isQuotaError(err) && index + 1 < candidates.length) {
          // Wohi key dobara na chalao: asal box default tha to
          // baqi candidates bhi wohi key hain; asal box fallback
          // tha to seedha default par jao.
          var usedBox = err.keyBox || '';
          var nextIndex = index + 1;
          if (usedBox === 'default') nextIndex = candidates.length;
          else if (usedBox && candidates[nextIndex] &&
                   candidates[nextIndex].slot === usedBox) nextIndex++;
          if (nextIndex < candidates.length) {
            // Load/rate reject ke baad foran nahi — ruk kar agli
            // koshish, taake load guzar jaye.
            return sleepMs(4000).then(function () {
              return tryCandidate(nextIndex, false);
            });
          }
        }
        if (!retried && isRetryableError(err)) {
          return sleepMs(isLoadError(err) ? 4000 : 2000).then(function () {
            return tryCandidate(index, true);
          });
        }
        var decorated = decorateError(err,
          { slot: cand.slot, fallbackSlot: cand.fallbackSlot, apiKey: opts.apiKey },
          model);
        decorated.unsupported = isBatchUnsupportedError(err);
        decorated.segments = pieces.map(function (p) { return p.orig; });
        throw decorated;
      });
    }
    return tryCandidate(0, false);
  }

  function voiceRouteOrThrow(opts) {
    var apiKey = opts.apiKey || getKey();
    if (!opts.apiKey && !hasAuth() && !apiKey) {
      throw new Error('No voice set — add the voice password in Settings, or render silent.');
    }
  }

  // Batch awaz ek WAV mein. Jo batch fail ho woh chhoti batches
  // mein dobara banti hai; aakhir mein bhi fail ho to asal error
  // throw hota hai — khamoshi bhar kar WAV kabhi nahi banti.
  function synthesizeBatch(segments, opts) {
    opts = opts || {};
    var texts = (segments || []).map(function (t) { return String(t || '').trim(); });
    if (!texts.some(function (t) { return t.length > 0; })) {
      return Promise.reject(new Error('No narration text for voice batch.'));
    }
    try { voiceRouteOrThrow(opts); } catch (err) { return Promise.reject(err); }
    var plan = planBatches(texts, opts);
    var report = {
      plannedRequests: plan.requestCount, requests: 0,
      errors: [], silentSegments: [], model: batchModel()
    };
    function processPieces(pieces, depth) {
      return attemptBatch(pieces, opts, report)
        .then(function (result) { return pcmBytesFromWavBlob(result.blob); })
        .catch(function (err) {
          var quota = isQuotaError(err);
          if (pieces.length > 1 && !(quota && depth >= 1)) {
            var half = Math.ceil(pieces.length / 2);
            return new Promise(function (resolve) {
              setTimeout(resolve, quota ? 6000 : (isLoadError(err) ? 4000 : 0));
            }).then(function () {
              return processPieces(pieces.slice(0, half), depth + 1);
            }).then(function (firstPcm) {
              return processPieces(pieces.slice(half), depth + 1)
                .then(function (secondPcm) {
                  var joined = new Uint8Array(firstPcm.length + secondPcm.length);
                  joined.set(firstPcm, 0);
                  joined.set(secondPcm, firstPcm.length);
                  return joined;
                });
            });
          }
          report.errors.push(err);
          pieces.forEach(function (piece) {
            if (report.silentSegments.indexOf(piece.orig) < 0) {
              report.silentSegments.push(piece.orig);
            }
          });
          err.silentSegments = report.silentSegments.slice();
          err.requestCount = report.requests;
          throw err;
        });
    }
    var chain = Promise.resolve([]);
    plan.batches.forEach(function (batch) {
      chain = chain.then(function (pcmParts) {
        return processPieces(batch.pieces, 0).then(function (pcm) {
          pcmParts.push(pcm);
          return pcmParts;
        });
      });
    });
    return chain.then(function (pcmParts) {
      var total = pcmParts.reduce(function (s, p) { return s + p.length; }, 0);
      var joined = new Uint8Array(total);
      var at = 0;
      pcmParts.forEach(function (p) { joined.set(p, at); at += p.length; });
      var blob = wavBlobFromPcmBytes(joined);
      blob.requestCount = report.requests;
      blob.plannedRequests = report.plannedRequests;
      blob.errors = report.errors;
      blob.silentSegments = report.silentSegments;
      lastBatchReport = report;
      return blob;
    });
  }

  /* Split one batch WAV back into its segment clips on the long
     silences. The <long pause> separators measured 1.18-1.98s in the
     live test while natural sentence pauses stayed under 0.95s, so
     the splitter picks exactly (segments - 1) boundaries, scoring
     each candidate silence by length and by how close it sits to the
     position the segment text lengths predict. If it cannot find
     enough boundaries it throws instead of guessing a cut — a wrong
     cut is what put options C/D after the answer in the old sample. */
  function splitBatchBuffer(buffer, texts, audioCtx) {
    var count = texts.length;
    if (count === 1) return [buffer];
    var sr = buffer.sampleRate;
    var channels = buffer.numberOfChannels;
    var frames = buffer.length;
    var mono = new Float32Array(frames);
    for (var c = 0; c < channels; c++) {
      var data = buffer.getChannelData(c);
      for (var i = 0; i < frames; i++) mono[i] += data[i] / channels;
    }
    var totalRms = 0;
    for (var j = 0; j < frames; j++) totalRms += mono[j] * mono[j];
    totalRms = Math.sqrt(totalRms / Math.max(1, frames));
    if (totalRms < 0.03) {
      throw new Error('Batch voice came back too quiet (volume collapsed) — not using it.');
    }
    var win = Math.max(1, Math.round(sr * 0.02));
    var windows = Math.floor(frames / win);
    var rms = new Float32Array(windows);
    for (var w = 0; w < windows; w++) {
      var sum = 0;
      for (var k = 0; k < win; k++) { var v = mono[w * win + k]; sum += v * v; }
      rms[w] = Math.sqrt(sum / win);
    }
    var threshold = 0.012;
    var duration = buffer.duration;
    var runs = [];
    var runStart = -1;
    for (var r = 0; r <= windows; r++) {
      var silent = r < windows && rms[r] < threshold;
      if (silent && runStart < 0) runStart = r;
      if (!silent && runStart >= 0) {
        var start = runStart * 0.02;
        var end = r * 0.02;
        if (end - start >= 0.6 && start > 0.25 && end < duration - 0.25) {
          runs.push({ start: start, end: end, mid: (start + end) / 2, len: end - start });
        }
        runStart = -1;
      }
    }
    var need = count - 1;
    if (runs.length < need) {
      throw new Error('Batch voice split failed: found ' + runs.length +
        ' long pauses, needed ' + need + '.');
    }
    var weights = texts.map(function (t) { return String(t).length + 12; });
    var totalWeight = weights.reduce(function (a, b) { return a + b; }, 0);
    var expected = [];
    var acc = 0;
    for (var e = 0; e < need; e++) {
      acc += weights[e];
      expected.push((acc / totalWeight) * duration);
    }
    // Dynamic programming: choose `need` runs in order, each clip at
    // least 0.7s, maximising silence length + expected-position fit.
    var memo = {};
    function best(idx, chosen, lastCut) {
      if (chosen === need) return { score: 0, picks: [] };
      if (idx >= runs.length) return null;
      if (runs.length - idx < need - chosen) return null;
      var key = idx + '|' + chosen + '|' + Math.round(lastCut * 10);
      if (memo[key]) return memo[key];
      var skip = best(idx + 1, chosen, lastCut);
      var take = null;
      if (runs[idx].mid - lastCut >= 0.7 &&
          duration - runs[idx].mid >= 0.7 * (need - chosen)) {
        var rest = best(idx + 1, chosen + 1, runs[idx].mid);
        if (rest) {
          var fit = Math.abs(runs[idx].mid - expected[chosen]) / duration;
          // Separator (<long pause>) ki khamoshi sab se lambi hoti
          // hai; options ke beech wali qudrati khamoshi us se chhoti.
          // Lambai ko zyada wazan do — pehle fit ka wazan itna tha
          // ke options ke beech (B ke baad) wali khamoshi separator
          // samajh kar cut lag jata tha, phir pehle 2 options bol
          // kar timer chal jata aur C/D jawab ke baad aate thay
          // (owner shikayat 2026-12-24, dobara aayi hui ghalti).
          take = {
            score: Math.min(runs[idx].len, 2.2) * 3 - fit * 1.5 + rest.score,
            picks: [runs[idx]].concat(rest.picks)
          };
        }
      }
      var winner = take && (!skip || take.score > skip.score) ? take : skip;
      memo[key] = winner;
      return winner;
    }
    var chosenRuns = best(0, 0, 0);
    if (!chosenRuns || chosenRuns.picks.length !== need) {
      throw new Error('Batch voice split failed: no clean cut points.');
    }
    var cuts = [0].concat(chosenRuns.picks.map(function (run) { return run.mid; }), [duration]);
    var clips = [];
    for (var s = 0; s < count; s++) {
      var from = cuts[s];
      var to = cuts[s + 1];
      // Trim separator silence, keeping a small pad.
      var firstWin = Math.max(0, Math.floor(from / 0.02));
      var lastWin = Math.min(windows - 1, Math.ceil(to / 0.02));
      while (firstWin < lastWin && rms[firstWin] < threshold) firstWin++;
      while (lastWin > firstWin && rms[lastWin] < threshold) lastWin--;
      var clipFrom = Math.max(from, firstWin * 0.02 - 0.08);
      var clipTo = Math.min(to, (lastWin + 1) * 0.02 + 0.08);
      if (clipTo - clipFrom < 0.4) {
        throw new Error('Batch voice split failed: segment ' + (s + 1) + ' is empty.');
      }
      var startFrame = Math.floor(clipFrom * sr);
      var endFrame = Math.min(frames, Math.ceil(clipTo * sr));
      var clip = audioCtx.createBuffer(channels, endFrame - startFrame, sr);
      for (var ch = 0; ch < channels; ch++) {
        clip.copyToChannel(buffer.getChannelData(ch).slice(startFrame, endFrame), ch);
      }
      clips.push(clip);
    }
    // Har clip ki lambai us ke text se naapo. Galat cut (masalan
    // options wala clip sirf pehle 2 options par kat gaya) to woh
    // clip apne text ke hisaab se ghair-mamooli tez (chars/second
    // bohat zyada) hoga aur agla clip ghair-mamooli sust. Aisi
    // surat mein guess nahi — split fail, caller chhoti batch se
    // dobara banayega (aakhir mein har segment alag request, jahan
    // cut lagta hi nahi).
    var rates = clips.map(function (clip, i) {
      var chars = String(texts[i] || '').replace(/<long pause>/g, ' ').trim().length;
      return chars / Math.max(0.4, clip.duration);
    });
    var sorted = rates.slice().sort(function (a, b) { return a - b; });
    var median = sorted[Math.floor(sorted.length / 2)] || 0;
    for (var v = 0; v < clips.length; v++) {
      var charsV = String(texts[v] || '').replace(/<long pause>/g, ' ').trim().length;
      if (charsV >= 25 && clips[v].duration < charsV / 30) {
        throw new Error('Batch voice split failed: segment ' + (v + 1) +
          ' ka clip text ke hisaab se bohat chhota hai (' +
          clips[v].duration.toFixed(1) + 's, ' + charsV + ' chars) — galat cut ka shak.');
      }
      if (median > 0 && charsV >= 25 &&
          (rates[v] > median * 1.9 || rates[v] < median * 0.42)) {
        throw new Error('Batch voice split failed: segment ' + (v + 1) +
          ' ki raftaar baqi clips se mel nahi khati (' +
          rates[v].toFixed(1) + ' chars/s, darmiyani ' + median.toFixed(1) +
          ') — galat cut ka shak.');
      }
    }
    return clips;
  }

  // Batch awaz, har asal segment ke liye ek AudioBuffer. Planner
  // lambi batch ko chhoti batches mein bant deta hai.
  // Owner order 2026-12-24 (31 sawal wali video mein 15 khamosh):
  // jo batch fail ho, us ke segments khamoshi se NAHI bharay
  // jayenge — batch aadhi, phir aur chhoti, aakhir mein har
  // segment alag request se dobara banta hai. Quota/limit par ek
  // dafa chhoti batch ki koshish (thodi dair ruk kar), phir asal
  // error saaf report mein. Jo awaz ban chuki hai woh cache se
  // aati hai, dobara nahi banti. Aakhir mein bhi jo segment na
  // bane woh silentSegments + errors mein aata hai aur caller
  // video banane se pehle ruk jata hai — khamosh video nahi banti.
  // clips.requestCount = asal Gemini koshishen (retry samet),
  // clips.plannedRequests = planner ki ginti.
  // Queue wrapper: awaz ki requests aik sath nahi jayengi, ek ke
  // baad ek chalengi — load/rate reject kam hoga.
  function synthesizeBatchSegments(texts, audioCtx, opts) {
    var run = voiceQueue.then(function () {
      return synthesizeBatchSegmentsInner(texts, audioCtx, opts);
    });
    voiceQueue = run.then(function () {}, function () {});
    return run;
  }
  function synthesizeBatchSegmentsInner(texts, audioCtx, opts) {
    opts = opts || {};
    var clean = (texts || []).map(function (t) { return String(t || '').trim(); });
    if (!clean.some(function (t) { return t.length > 0; })) {
      return Promise.reject(new Error('No narration text for voice batch.'));
    }
    try { voiceRouteOrThrow(opts); } catch (err) { return Promise.reject(err); }
    var plan = planBatches(clean, opts);
    var report = {
      plannedRequests: plan.requestCount, requests: 0,
      errors: [], silentSegments: [], model: batchModel()
    };
    var pieceClips = {}; // piece index -> buffer
    function assign(piece, clip) {
      pieceClips[plan.pieces.indexOf(piece)] = clip;
    }
    function recordFailure(pieces, err) {
      var decorated = err && err.segments ? err
        : decorateError(err, opts, batchModel());
      if (err && err.unsupported) decorated.unsupported = true;
      if (!decorated.segments) {
        decorated.segments = pieces.map(function (p) { return p.orig; });
      }
      report.errors.push(decorated);
      pieces.forEach(function (piece) {
        assign(piece, silentBuffer(piece.text, audioCtx));
        if (report.silentSegments.indexOf(piece.orig) < 0) {
          report.silentSegments.push(piece.orig);
        }
      });
    }
    function processPieces(pieces, depth) {
      var missing = [];
      pieces.forEach(function (piece) {
        var cached = voiceClipCache[voiceCacheKey(piece.text, opts)];
        if (cached) assign(piece, cached);
        else missing.push(piece);
      });
      if (!missing.length) return Promise.resolve();
      return attemptBatch(missing, opts, report)
        .then(function (result) { return decodeWav(result.blob, audioCtx); })
        .then(function (buffer) {
          return splitBatchBuffer(buffer,
            missing.map(function (p) { return p.text; }), audioCtx);
        })
        .then(function (clips) {
          missing.forEach(function (piece, i) {
            voiceClipCache[voiceCacheKey(piece.text, opts)] = clips[i];
            assign(piece, clips[i]);
          });
        })
        .catch(function (err) {
          var quota = isQuotaError(err);
          if (missing.length > 1 && !(quota && depth >= 1)) {
            // Chhoti batch se dobara: aadha aadha kar ke. Limit
            // wali ghalti par thoda ruk kar, taake rate limit
            // guzar jaye.
            var wait = quota ? 6000 : (isLoadError(err) ? 4000 : 0);
            var half = Math.ceil(missing.length / 2);
            var first = missing.slice(0, half);
            var second = missing.slice(half);
            return new Promise(function (resolve) {
              setTimeout(resolve, wait);
            }).then(function () {
              return processPieces(first, depth + 1);
            }).then(function () {
              return processPieces(second, depth + 1);
            });
          }
          recordFailure(missing, err);
        });
    }
    var chain = Promise.resolve();
    plan.batches.forEach(function (batch, batchIdx) {
      chain = chain.then(function () {
        // Batches ke beech chhota waqfa — rate/load reject kam ho.
        return batchIdx ? sleepMs(800) : null;
      }).then(function () { return processPieces(batch.pieces, 0); });
    });
    return chain.then(function () {
      var byOrig = clean.map(function () { return []; });
      plan.pieces.forEach(function (piece, i) {
        byOrig[piece.orig].push(pieceClips[i] || silentBuffer(piece.text, audioCtx));
      });
      var clips = clean.map(function (text, orig) {
        if (!byOrig[orig].length) return silentBuffer(text || ' ', audioCtx);
        return concatBuffers(byOrig[orig], audioCtx);
      });
      clips.requestCount = report.requests;
      clips.plannedRequests = report.plannedRequests;
      clips.errors = report.errors;
      clips.silentSegments = report.silentSegments;
      clips.report = report;
      lastBatchReport = report;
      return clips;
    });
  }

  /* ElevenLabs segments: har segment alag request, ek ke baad ek
     (queue — load reject kam ho). Load/limit reject (429/503) par
     ruk kar dobara koshish (4s, phir 6s); key/credits wali ghalti
     par retry nahi, asal error report mein. Bani hui awaz cache
     mein — dobara wohi text par credits zaya nahi hote. Jo
     segment phir bhi na bane woh silentSegments + errors mein
     aata hai aur caller video banane se pehle ruk jata hai.
     clips.characters = asal lage characters (cache walay nahi). */
  function synthesizeElevenSegments(texts, audioCtx, opts) {
    opts = opts || {};
    var run = voiceQueue.then(function () {
      return synthesizeElevenSegmentsInner(texts, audioCtx, opts);
    });
    voiceQueue = run.then(function () {}, function () {});
    return run;
  }
  function synthesizeElevenSegmentsInner(texts, audioCtx, opts) {
    var clean = (texts || []).map(function (t) { return String(t || '').trim(); });
    if (!clean.some(function (t) { return t.length > 0; })) {
      return Promise.reject(new Error('No narration text for ElevenLabs voice.'));
    }
    if (!hasAuth()) {
      return Promise.reject(new Error('Unlock nahi hai — page refresh karke password likhein, phir ElevenLabs awaz chalegi.'));
    }
    var voiceId = String(opts.voiceId || '').trim();
    var modelId = ELEVEN_MODELS.some(function (m) { return m.id === opts.modelId; })
      ? opts.modelId : ELEVEN_MODELS[0].id;
    if (!voiceId) {
      return Promise.reject(new Error('ElevenLabs voice chunein — New Video ke Voice hisse mein voice select karein.'));
    }
    var report = { requests: 0, characters: 0, errors: [], silentSegments: [] };
    var clips = clean.map(function () { return null; });

    function cacheKey(text) { return [modelId, voiceId, text].join('|'); }
    function onePiece(text, attempt) {
      var cached = elevenClipCache[cacheKey(text)];
      if (cached) return Promise.resolve(cached);
      report.requests++;
      return elevenTts(text, voiceId, modelId)
        .then(function (blob) { return decodeWav(blob, audioCtx); })
        .then(function (buffer) {
          report.characters += text.length;
          elevenClipCache[cacheKey(text)] = buffer;
          return buffer;
        })
        .catch(function (err) {
          var status = err.upstreamStatus || err.status || 0;
          var retryable = status === 429 || status === 503 || status === 502 ||
            (!status && /fetch|network|load failed|failed to/i.test(String(err.message || '')));
          // Credits/key wali ghalti par retry ka faida nahi.
          if (/credits|key ghalat/i.test(String(err.message || ''))) retryable = false;
          if (retryable && attempt < 2) {
            return sleepMs(attempt === 0 ? 4000 : 6000)
              .then(function () { return onePiece(text, attempt + 1); });
          }
          throw err;
        });
    }
    function oneSegment(text, index) {
      if (!text) {
        clips[index] = silentBuffer(' ', audioCtx);
        return Promise.resolve();
      }
      var pieces = splitLongText(text, 1400);
      var buffers = [];
      var chain = Promise.resolve();
      pieces.forEach(function (piece) {
        chain = chain.then(function () {
          return onePiece(piece, 0).then(function (buf) { buffers.push(buf); });
        });
      });
      return chain.then(function () {
        clips[index] = concatBuffers(buffers, audioCtx);
      }).catch(function (err) {
        report.errors.push(err);
        report.silentSegments.push(index);
        clips[index] = silentBuffer(text, audioCtx);
      });
    }
    var chain = Promise.resolve();
    clean.forEach(function (text, index) {
      chain = chain.then(function () { return oneSegment(text, index); });
    });
    return chain.then(function () {
      clips.requestCount = report.requests;
      clips.characters = report.characters;
      clips.errors = report.errors;
      clips.silentSegments = report.silentSegments;
      clips.report = report;
      return clips;
    });
  }

  /* ---------- Finance voice batch: items per request option ----------
     Owner order 2026-12-24: wahi Questions-per-request pick yahan
     bhi lagta hai (1/2/3/5 proven, 10 try combined segment se,
     fail par 5+5 fallback).
     items: [{question, answer}] ya {qText, aText} ya strings; ya
     opts.speechFor(item, index) -> {question, answer}. Har item ke
     do segments (sawal, jawab) ek group hain; planner lambi batch
     khud bant deta hai. Sirf jab batch route unsupported ho (400/
     404/501 batch error) tab un items ki awaz per-item banti hai —
     quota/network fail par per-item nahi (quota bachana hai), woh
     item khamosh rehta hai aur error report mein aata hai.
     -> { results: [{question, answer}], requestCount,
          plannedRequests, errors, silentItems } */
  function financeVoiceBatchChunk(items, lang, opts) {
    opts = opts || {};
    var list = items || [];
    var audioCtx = opts.audioCtx || null;
    if (!audioCtx && typeof window !== 'undefined' &&
        (window.AudioContext || window.webkitAudioContext)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (!audioCtx) {
      return Promise.reject(new Error('Finance voice needs an AudioContext (opts.audioCtx).'));
    }
    var perRequest = [1, 2, 3, 5, 10].indexOf(parseInt(opts.itemsPerRequest, 10)) >= 0
      ? parseInt(opts.itemsPerRequest, 10) : 5;
    var combined = perRequest > 8;
    var slotOpts = {
      slot: opts.slot || (lang === 'ur' ? 'urdu' : 'personal-finance'),
      fallbackSlot: opts.fallbackSlot || (lang === 'ur' ? 'urdu' : 'english'),
      allowFallbackKey: Boolean(opts.allowFallbackKey),
      voice: opts.voice,
      apiKey: opts.apiKey,
      onRequest: opts.onRequest,
      maxBatchChars: opts.maxBatchChars || (combined ? 4000
        : perRequest === 5 ? 3000
        : Math.min(4200, Math.max(1200, perRequest * 600))),
      maxBatchSegments: combined ? 16 : Math.min(16, perRequest * 2)
    };
    var texts = [];
    var groups = [];
    list.forEach(function (item, i) {
      var speech = opts.speechFor ? opts.speechFor(item, i) : item;
      var q = '';
      var a = '';
      if (typeof speech === 'string') { q = speech; }
      else if (speech) {
        q = speech.question || speech.qText || speech.questionText || '';
        a = speech.answer || speech.aText || speech.answerText || '';
      }
      texts.push(String(q || '').trim());
      groups.push(i);
      texts.push(String(a || '').trim());
      groups.push(i);
    });
    var results = list.map(function () { return { question: null, answer: null }; });
    if (!list.length) {
      return Promise.resolve({
        results: results, requestCount: 0, plannedRequests: 0,
        errors: [], silentItems: []
      });
    }
    if (!hasVoice() && !opts.apiKey) {
      list.forEach(function (item, i) {
        results[i] = {
          question: silentBuffer(texts[i * 2], audioCtx),
          answer: silentBuffer(texts[i * 2 + 1], audioCtx)
        };
      });
      return Promise.resolve({
        results: results, requestCount: 0, plannedRequests: 0,
        errors: [new Error('No voice set — finance voice is silent.')],
        silentItems: list.map(function (_, i) { return i; })
      });
    }
    var combinedTexts = list.map(function (item, i) {
      return (texts[i * 2] + ' <long pause> ' + texts[i * 2 + 1]).trim();
    });
    if (combined && (combinedTexts.some(function (t) { return t.length > 1150; }) ||
        combinedTexts.reduce(function (sum, t) { return sum + t.length; }, 0) > 4000)) {
      // Lambay items ek request mein saaf nahi jayenge — 5+5 route.
      return financeVoiceBatch(list, lang,
        Object.assign({}, opts, { itemsPerRequest: 5 }));
    }
    var batchTexts = combined ? combinedTexts : texts;
    var batchGroups = combined ? list.map(function (item, i) { return i; }) : groups;
    var batchOpts = Object.assign({}, slotOpts, { groups: batchGroups });
    return synthesizeBatchSegments(batchTexts, audioCtx, batchOpts)
      .then(function (clips) {
        if (combined) {
          var quotaFail = (clips.errors || []).some(isQuotaError);
          var combinedBad = (clips.errors && clips.errors.length) ||
            (clips.silentSegments && clips.silentSegments.length);
          if (!combinedBad) {
            try {
              list.forEach(function (item, i) {
                var pair = splitBatchBuffer(clips[i],
                  [texts[i * 2], texts[i * 2 + 1]], audioCtx);
                results[i] = { question: pair[0], answer: pair[1] };
              });
              return {
                results: results, requestCount: clips.requestCount,
                plannedRequests: clips.plannedRequests,
                errors: [], silentItems: []
              };
            } catch (splitErr) {
              combinedBad = true;
              clips.errors.push(splitErr);
            }
          }
          if (combinedBad && !quotaFail) {
            // 10 try fail: khamoshi ke bajaye proven 5+5 route.
            return financeVoiceBatch(list, lang,
              Object.assign({}, opts, { itemsPerRequest: 5 }))
              .then(function (fallback) {
                fallback.requestCount += clips.requestCount || 0;
                fallback.plannedRequests += clips.plannedRequests || 0;
                fallback.errors = (clips.errors || []).concat(fallback.errors || []);
                return fallback;
              });
          }
          return {
            results: list.map(function (item, i) {
              return {
                question: silentBuffer(texts[i * 2], audioCtx),
                answer: silentBuffer(texts[i * 2 + 1], audioCtx)
              };
            }),
            requestCount: clips.requestCount,
            plannedRequests: clips.plannedRequests,
            errors: clips.errors.slice(),
            silentItems: list.map(function (item, i) { return i; })
          };
        }
        var report = {
          requestCount: clips.requestCount,
          plannedRequests: clips.plannedRequests,
          errors: clips.errors.slice(),
          silentItems: []
        };
        list.forEach(function (item, i) {
          results[i] = { question: clips[i * 2], answer: clips[i * 2 + 1] };
        });
        var unsupportedItems = {};
        clips.errors.forEach(function (err) {
          if (err.unsupported) {
            (err.segments || []).forEach(function (seg) {
              unsupportedItems[Math.floor(seg / 2)] = true;
            });
          }
        });
        var silent = {};
        (clips.silentSegments || []).forEach(function (seg) {
          silent[Math.floor(seg / 2)] = true;
        });
        var chain = Promise.resolve();
        Object.keys(unsupportedItems).forEach(function (key) {
          var i = Number(key);
          chain = chain.then(function () {
            // Batch unsupported: sirf in items ki per-item awaz.
            var perOpts = {
              slot: slotOpts.slot, fallbackSlot: slotOpts.fallbackSlot,
              voice: slotOpts.voice, apiKey: slotOpts.apiKey
            };
            return synthesize(texts[i * 2], perOpts)
              .then(function (blob) {
                report.requestCount += blob.attempts || 1;
                return decodeWav(blob, audioCtx);
              })
              .then(function (buf) {
                results[i].question = buf;
                return synthesize(texts[i * 2 + 1], perOpts)
                  .then(function (blob2) {
                    report.requestCount += blob2.attempts || 1;
                    return decodeWav(blob2, audioCtx);
                  })
                  .then(function (buf2) {
                    results[i].answer = buf2;
                    delete silent[i];
                  });
              })
              .catch(function (err) {
                report.errors.push(decorateError(err, perOpts, getModel()));
              });
          });
        });
        return chain.then(function () {
          report.silentItems = Object.keys(silent).map(Number)
            .sort(function (a, b) { return a - b; });
          report.results = results;
          return report;
        });
      });
  }

  // Items ko perRequest ke chunks mein baant kar chalata hai taake
  // planner do chunks ko ek request mein na mila de (pick ka matlab
  // wahi rahe jo owner ne chuna hai).
  function financeVoiceBatch(items, lang, opts) {
    opts = opts || {};
    var list = items || [];
    var perRequest = [1, 2, 3, 5, 10].indexOf(parseInt(opts.itemsPerRequest, 10)) >= 0
      ? parseInt(opts.itemsPerRequest, 10) : 5;
    if (list.length <= perRequest) return financeVoiceBatchChunk(list, lang, opts);
    var aggregate = {
      results: [], requestCount: 0, plannedRequests: 0,
      errors: [], silentItems: []
    };
    var chain = Promise.resolve();
    for (var start = 0; start < list.length; start += perRequest) {
      (function (offset) {
        chain = chain.then(function () {
          var chunkOpts = Object.assign({}, opts);
          if (opts.speechFor) {
            chunkOpts.speechFor = function (item, i) {
              return opts.speechFor(item, offset + i);
            };
          }
          return financeVoiceBatchChunk(
            list.slice(offset, offset + perRequest), lang, chunkOpts)
            .then(function (r) {
              aggregate.results = aggregate.results.concat(r.results || []);
              aggregate.requestCount += r.requestCount || 0;
              aggregate.plannedRequests += r.plannedRequests || 0;
              aggregate.errors = aggregate.errors.concat(r.errors || []);
              (r.silentItems || []).forEach(function (i) {
                aggregate.silentItems.push(offset + i);
              });
            });
        });
      })(start);
    }
    return chain.then(function () { return aggregate; });
  }

  /* ---------- AI question check (Review Queue) ----------
     Worker /check par jata hai (password token lazmi), key box wohi
     tartib: topic -> language -> default. Jawab hamesha
     { ok, issues, suggestedCorrect } — kuch bhi ghalat ho to
     { ok:false, issues:['AI check unavailable'], suggestedCorrect:null }
     wapas aata hai, throw nahi hota. */
  function checkQuestion(q, opts) {
    opts = opts || {};
    q = q || {};
    var unavailable = {
      ok: false, unavailable: true,
      issues: ['AI check ke liye unlock chahiye (page refresh karke password likhein).'],
      suggestedCorrect: null
    };
    if (!hasAuth()) return Promise.resolve(unavailable);
    var topic = q.domain || q.topic || '';
    var urdu = /[\u0600-\u06FF]/.test(String(q.question || ''));
    var slot = opts.slot || (topic ? slugifySlot(topic) : '');
    var fallbackSlot = opts.fallbackSlot || (urdu ? 'urdu' : 'english');
    return workerCall('/check', {
      method: 'POST',
      body: {
        question: String(q.question || ''),
        options: Array.isArray(q.options) ? q.options.map(String) : [],
        correct: String(q.correct || ''),
        explanation: String(q.explanation || ''),
        slot: slot,
        fallbackSlot: fallbackSlot
      }
    }).then(function (json) {
      if (!json || typeof json.ok !== 'boolean' || !Array.isArray(json.issues)) {
        return unavailable;
      }
      var suggested = typeof json.suggestedCorrect === 'string'
        ? json.suggestedCorrect.trim().toUpperCase().charAt(0) : '';
      return {
        ok: json.ok,
        issues: json.issues.filter(function (x) { return typeof x === 'string'; })
          .slice(0, 10),
        suggestedCorrect: 'ABCD'.indexOf(suggested) >= 0 ? suggested : null,
        model: json.model || CHECK_MODEL,
        keyBox: json.keyBox || slot || fallbackSlot || 'default'
      };
    }).catch(function (err) {
      return {
        ok: false, suggestedCorrect: null, unavailable: true,
        issues: ['AI check nahi ho saka: ' + String((err && err.message) || err) +
          (err && err.keyBox ? ' (key box: ' + err.keyBox + ')' : '')]
      };
    });
  }

  /* ---------- Settings cloud sync (Worker /settings) ----------
     UI/settings/selection/saved looks/history-meta/finance text
     Cloudflare KV mein save hota hai taake doosri device par bhi
     mile. Password, backup key, token, secret aur blob/data-URL
     kabhi nahi jate — client bhi rokta hai, Worker bhi. */
  var SETTINGS_MAX_BYTES = 180 * 1024;
  function cleanSettingsValue(value, depth) {
    if (depth > 8) return undefined;
    if (value === null || typeof value === 'boolean' ||
        typeof value === 'number') return value;
    if (typeof value === 'string') {
      if (value.indexOf('data:') === 0 || value.indexOf('blob:') === 0) return undefined;
      return value.slice(0, 60000);
    }
    if (Array.isArray(value)) {
      return value.slice(0, 1000)
        .map(function (v) { return cleanSettingsValue(v, depth + 1); })
        .filter(function (v) { return v !== undefined; });
    }
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (key) {
        if (/password|passwd|api[-_]?key|backup[-_]?key|token|secret|credential|auth|__proto__|constructor|prototype/i.test(key) ||
            /(^|[^a-z])key([^a-z]|$)|key$|(^|[^a-z])pw([^a-z]|$)|pw$/i.test(key)) return;
        var cleaned = cleanSettingsValue(value[key], depth + 1);
        if (cleaned !== undefined) out[key] = cleaned;
      });
      return out;
    }
    return undefined;
  }
  function saveSettings(settings) {
    var cleaned = cleanSettingsValue(settings || {}, 0) || {};
    var text = JSON.stringify(cleaned);
    if (text.length > SETTINGS_MAX_BYTES) {
      return Promise.reject(new Error(
        'Settings boht bare hain (' + text.length + ' chars), Cloudflare par save nahi hue.'));
    }
    return workerCall('/settings', {
      method: 'POST', body: { settings: cleaned }
    });
  }
  // -> { settings, updatedAt, exists }
  function loadSettings() {
    return workerCall('/settings');
  }

  /* ---------- Video Sets (Worker /sets, owner 2026-12-24) ----------
     Owner ke banaye hue sawal sets Cloudflare KV mein save hote
     hain (login token lazmi), taake video baad mein kisi bhi
     device se ban sakay. Local copy sirf cache hai. */
  // -> { sets, updatedAt, exists }
  function loadSets() {
    return workerCall('/sets');
  }
  function saveSets(sets, confirmEmpty) {
    return workerCall('/sets', {
      method: 'POST',
      body: { sets: Array.isArray(sets) ? sets : [], confirmEmpty: Boolean(confirmEmpty) }
    });
  }

  // Decode a WAV blob to an AudioBuffer for mixing into the render.
  function decodeWav(blob, audioCtx) {
    return blob.arrayBuffer().then(function (buf) { return audioCtx.decodeAudioData(buf); });
  }

  // Small key test: synthesize one short word. Resolves true/false-ish.
  function testKey(apiKey) {
    var opts = apiKey ? { apiKey: apiKey, singleModel: true } : { singleModel: true };
    return synthesize('Hello.', opts)
      .then(function () { return { ok: true, message: 'Voice works — sound came back from the voice server.' }; })
      .catch(function (err) { return { ok: false, message: 'Voice test failed: ' + err.message }; });
  }

  window.OneStudioGemini = {
    MODELS: MODELS,
    VOICES: VOICES,
    SAMPLE_RATE: SAMPLE_RATE,
    getKey: getKey,
    setKey: setKey,
    getPassword: getPassword,
    setPassword: setPassword,
    hasVoice: hasVoice,
    hasAuth: hasAuth,
    hasValidToken: hasValidToken,
    clearAuth: clearAuth,
    loginWithPassword: loginWithPassword,
    refreshToken: refreshToken,
    WORKER_URL: WORKER_URL,
    getModel: getModel,
    setModel: setModel,
    getVoice: getVoice,
    setVoice: setVoice,
    synthesize: synthesize,
    BATCH_MODEL: BATCH_MODEL,
    BATCH_MODELS: BATCH_MODELS,
    batchModel: batchModel,
    synthesizeBatch: synthesizeBatch,
    splitBatchBuffer: splitBatchBuffer,
    synthesizeBatchSegments: synthesizeBatchSegments,
    decodeWav: decodeWav,
    testKey: testKey,
    slugifySlot: slugifySlot,
    voiceStyleFor: voiceStyleFor,
    listKeys: listKeys,
    saveKey: saveKey,
    deleteKey: deleteKey,
    ELEVEN_MODELS: ELEVEN_MODELS,
    elevenKeyStatus: elevenKeyStatus,
    saveElevenKey: saveElevenKey,
    deleteElevenKey: deleteElevenKey,
    testElevenKey: testElevenKey,
    listElevenVoices: listElevenVoices,
    synthesizeElevenSegments: synthesizeElevenSegments,
    hasBackupKey: hasBackupKey,
    clearBackupKey: clearBackupKey,
    CHECK_MODEL: CHECK_MODEL,
    MAX_SEGMENT_CHARS: MAX_SEGMENT_CHARS,
    MAX_BATCH_SEGMENTS: MAX_BATCH_SEGMENTS,
    MAX_BATCH_CHARS: MAX_BATCH_CHARS,
    splitLongText: splitLongText,
    planBatches: planBatches,
    financeVoiceBatch: financeVoiceBatch,
    checkQuestion: checkQuestion,
    saveSettings: saveSettings,
    loadSettings: loadSettings,
    loadSets: loadSets,
    saveSets: saveSets,
    lastBatchReport: function () { return lastBatchReport; }
  };
})();
