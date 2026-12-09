/* One Studio Web v1 — Gemini TTS client (browser only).
   The API key is stored in this browser only (localStorage) and is sent
   to Google — and nowhere else — when making a voice. No key = silent
   track; the picture and timing still render.
   Model chain: try the selected model, fall back to the next one on error.
   Gemini returns 16-bit PCM mono at 24000 Hz; we wrap it in a WAV blob
   so it can be played and mixed into the render. */

(function () {
  'use strict';

  var SAMPLE_RATE = 24000;

  var MODELS = [
    'gemini-2.5-flash-preview-tts',
    'gemini-2.5-pro-preview-tts'
  ];

  var VOICES = [
    'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede',
    'Zephyr', 'Leda', 'Callirrhoe', 'Autonoe', 'Enceladus'
  ];

  var KEY_STORAGE = 'one-studio-web-gemini-key';
  var MODEL_STORAGE = 'one-studio-web-gemini-model';
  var VOICE_STORAGE = 'one-studio-web-gemini-voice';

  function getKey() {
    try { return localStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; }
  }
  function setKey(key) {
    try { localStorage.setItem(KEY_STORAGE, key || ''); } catch (e) { /* blocked */ }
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
        contents: [{ parts: [{ text: text }] }],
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
    if (!apiKey) return Promise.reject(new Error('No Gemini key set — add one in Settings, or render silent.'));
    var voice = opts.voice || getVoice();
    var models = [];
    var preferred = opts.model || getModel();
    models.push(preferred);
    MODELS.forEach(function (m) { if (models.indexOf(m) < 0) models.push(m); });
    var attempt = 0;
    function next() {
      if (attempt >= models.length) return Promise.reject(new Error('All Gemini TTS models failed.'));
      var model = models[attempt++];
      return synthesizeOnce(text, model, voice, apiKey).catch(function (err) {
        if (attempt < models.length) return next();
        throw err;
      });
    }
    return next();
  }

  // Decode a WAV blob to an AudioBuffer for mixing into the render.
  function decodeWav(blob, audioCtx) {
    return blob.arrayBuffer().then(function (buf) { return audioCtx.decodeAudioData(buf); });
  }

  // Small key test: synthesize one short word. Resolves true/false-ish.
  function testKey(apiKey) {
    return synthesize('Hello.', { apiKey: apiKey || getKey() })
      .then(function () { return { ok: true, message: 'Key works — voice played back from Gemini.' }; })
      .catch(function (err) { return { ok: false, message: 'Key test failed: ' + err.message }; });
  }

  window.OneStudioGemini = {
    MODELS: MODELS,
    VOICES: VOICES,
    SAMPLE_RATE: SAMPLE_RATE,
    getKey: getKey,
    setKey: setKey,
    getModel: getModel,
    setModel: setModel,
    getVoice: getVoice,
    setVoice: setVoice,
    synthesize: synthesize,
    decodeWav: decodeWav,
    testKey: testKey
  };
})();
