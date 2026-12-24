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
  function getPassword() {
    try { return localStorage.getItem(PASSWORD_STORAGE) || ''; } catch (e) { return ''; }
  }
  function setPassword(pw) {
    try {
      localStorage.setItem(PASSWORD_STORAGE, pw || '');
      localStorage.removeItem(TOKEN_STORAGE);
    } catch (e) { /* blocked */ }
  }
  // Voice is available when the Worker password is set, or a backup key is.
  function hasVoice() { return Boolean(getPassword() || getKey()); }

  function workerLogin() {
    var cached = '';
    try { cached = localStorage.getItem(TOKEN_STORAGE) || ''; } catch (e) { /* blocked */ }
    if (cached) return Promise.resolve(cached);
    return fetch(WORKER_URL + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: getPassword() })
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (json) {
        if (!resp.ok || !json.token) throw new Error(json.error || ('Voice login HTTP ' + resp.status));
        try { localStorage.setItem(TOKEN_STORAGE, json.token); } catch (e) { /* blocked */ }
        return json.token;
      });
    });
  }

  /* Separate Gemini keys per language/topic (owner order 2026-12-24):
     keys are typed in Settings boxes and saved on the Cloudflare
     Worker (encrypted), never kept in this browser. Each voice call
     names its key box (slot): topic box first, then the language box
     (english/urdu), then the Worker's default secret key. */
  function slugifySlot(name) {
    return String(name || '').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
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
    return workerCall('/keys', { method: 'POST', body: { slot: slot, key: key } });
  }
  function deleteKey(slot) {
    return workerCall('/keys?slot=' + encodeURIComponent(slot), { method: 'DELETE' });
  }

  function synthesizeViaWorkerOnce(text, model, voice, token, slot, fallbackSlot) {
    return fetch(WORKER_URL + '/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({
        text: text, model: model, voice: voice,
        slot: slot || '', fallbackSlot: fallbackSlot || ''
      })
    }).then(function (resp) {
      if (resp.ok) return resp.blob();
      return resp.json().catch(function () { return {}; }).then(function (json) {
        var err = new Error(json.error || ('Voice server HTTP ' + resp.status));
        err.status = resp.status;
        throw err;
      });
    });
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
    var len = binary.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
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
      encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      if (!resp.ok) throw new Error('Gemini HTTP ' + resp.status);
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

  // Synthesize one narration text. Tries the selected model, then the
  // next model in the chain. Resolves with a WAV Blob.
  function synthesize(text, opts) {
    opts = opts || {};
    var apiKey = opts.apiKey || getKey();
    var useWorker = !opts.apiKey && Boolean(getPassword());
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
      return call.catch(function (err) {
        if (attempt < models.length) return next();
        throw err;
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
    return fetch(WORKER_URL + '/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({
        segments: segments, model: batchModel(), voice: voice,
        slot: slot || '', fallbackSlot: fallbackSlot || ''
      })
    }).then(function (resp) {
      if (resp.ok) return resp.blob();
      return resp.json().catch(function () { return {}; }).then(function (json) {
        var err = new Error(json.error || ('Voice server HTTP ' + resp.status));
        err.status = resp.status;
        throw err;
      });
    });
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
      if (!resp.ok) throw new Error('Gemini HTTP ' + resp.status);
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

  // One request for a whole batch of narration segments. No model
  // fallback: a second attempt would spend another daily request.
  function synthesizeBatch(segments, opts) {
    opts = opts || {};
    var clean = (segments || []).map(function (t) { return String(t || '').trim(); })
      .filter(function (t) { return t.length > 0; });
    if (!clean.length) return Promise.reject(new Error('No narration text for voice batch.'));
    var apiKey = opts.apiKey || getKey();
    var useWorker = !opts.apiKey && Boolean(getPassword());
    if (!useWorker && !apiKey) {
      return Promise.reject(new Error('No voice set — add the voice password in Settings, or render silent.'));
    }
    var voice = opts.voice || getVoice();
    return useWorker
      ? synthesizeBatchViaWorker(clean, voice, opts.slot, opts.fallbackSlot)
      : synthesizeBatchDirect(clean, voice, apiKey);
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
          take = {
            score: Math.min(runs[idx].len, 1.8) - fit * 2 + rest.score,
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
    return clips;
  }

  // Synthesize a batch and split it into one AudioBuffer per segment.
  function synthesizeBatchSegments(texts, audioCtx, opts) {
    return synthesizeBatch(texts, opts)
      .then(function (blob) { return decodeWav(blob, audioCtx); })
      .then(function (buffer) { return splitBatchBuffer(buffer, texts, audioCtx); });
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
    deleteKey: deleteKey
  };
})();
