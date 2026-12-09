/* One Studio Web v1 — browser render.
   Canvas frames (1080x1920 vertical) + voice, joined into a downloadable
   video. v1 records with MediaRecorder (WebM, VP8/VP9 + Opus) — that is
   what every current desktop/mobile browser can do without a server.
   WebCodecs MP4 is NOT produced in v1: VideoEncoder can encode frames,
   but there is no MP4 muxer in the browser, so an .mp4 file cannot be
   assembled without one. See getRenderInfo() / the bridge REPORT.
   No key = silent track; picture and timing still render. */

(function () {
  'use strict';

  var W = 1080;
  var H = 1920;

  var TEMPLATES = {
    'Default': {
      bg: '#f2f4f9', bg2: '#e3e8f2', card: '#ffffff', ink: '#182452',
      muted: '#68738f', accent: '#0f6e47', accentInk: '#ffffff',
      optionBg: '#f2f4f9', optionBorder: '#c9d1e2', correct: '#0f6e47',
      wrong: '#9aa5bd', bar: '#1b2a5e'
    },
    'Dark': {
      bg: '#141a29', bg2: '#1c2438', card: '#1c2438', ink: '#e9edf8',
      muted: '#9aa5bd', accent: '#1a8a5c', accentInk: '#ffffff',
      optionBg: '#141a29', optionBorder: '#2c3650', correct: '#1a8a5c',
      wrong: '#5b657f', bar: '#aebdf0'
    },
    'Green': {
      bg: '#e9f5ee', bg2: '#d3eadd', card: '#ffffff', ink: '#123524',
      muted: '#4c6b5a', accent: '#0f6e47', accentInk: '#ffffff',
      optionBg: '#eef7f1', optionBorder: '#b7d8c4', correct: '#0f6e47',
      wrong: '#9aa5bd', bar: '#0f6e47'
    }
  };

  var LETTERS = ['A', 'B', 'C', 'D'];

  function template(name) {
    return TEMPLATES[name] || TEMPLATES['Default'];
  }

  function templateNames() { return Object.keys(TEMPLATES); }

  /* ---------- text helpers ---------- */

  function wrapText(ctx, text, maxWidth) {
    var words = String(text).split(/\s+/);
    var lines = [];
    var line = '';
    words.forEach(function (word) {
      var test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ---------- one frame ---------- */

  // phase: 'question' | 'countdown' | 'answer'
  // state: { question, index, total, topic, countdownLeft, countdownTotal }
  function drawFrame(ctx, tpl, state) {
    var q = state.question;
    // Background.
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, tpl.bg);
    grad.addColorStop(1, tpl.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Top bar: topic + question number.
    ctx.fillStyle = tpl.muted;
    ctx.font = '600 34px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(state.topic || 'One Studio', 64, 96);
    ctx.textAlign = 'right';
    ctx.fillText('Question ' + (state.index + 1) + ' of ' + state.total, W - 64, 96);

    // Progress bar (questions).
    ctx.fillStyle = tpl.optionBorder;
    roundRect(ctx, 64, 128, W - 128, 12, 6);
    ctx.fill();
    ctx.fillStyle = tpl.bar;
    roundRect(ctx, 64, 128, (W - 128) * ((state.index + (state.phase === 'answer' ? 1 : 0)) / state.total), 12, 6);
    ctx.fill();

    // Question card.
    var cardX = 56, cardW = W - 112;
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, cardW - 96);
    var cardH = 120 + qLines.length * 78;
    var cardY = 190;
    ctx.fillStyle = tpl.card;
    ctx.shadowColor = 'rgba(24,36,82,0.18)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, cardX, cardY, cardW, cardH, 36);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = tpl.ink;
    ctx.textAlign = 'left';
    qLines.forEach(function (line, i) {
      ctx.fillText(line, cardX + 48, cardY + 100 + i * 78);
    });

    // Options.
    var optY = cardY + cardH + 48;
    var optH = 148;
    var optGap = 28;
    q.options.forEach(function (opt, i) {
      var y = optY + i * (optH + optGap);
      var isCorrect = LETTERS[i] === q.correct;
      var fill = tpl.optionBg;
      var border = tpl.optionBorder;
      var textColor = tpl.ink;
      if (state.phase === 'answer') {
        if (isCorrect) { fill = tpl.correct; border = tpl.correct; textColor = '#ffffff'; }
        else { fill = tpl.optionBg; textColor = tpl.wrong; }
      }
      ctx.fillStyle = fill;
      ctx.strokeStyle = border;
      ctx.lineWidth = 3;
      roundRect(ctx, cardX, y, cardW, optH, 28);
      ctx.fill();
      ctx.stroke();
      // Letter badge.
      var badgeFill = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
      var badgeText = state.phase === 'answer' && isCorrect ? tpl.correct : '#ffffff';
      ctx.fillStyle = badgeFill;
      ctx.beginPath();
      ctx.arc(cardX + 74, y + optH / 2, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = '800 52px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(LETTERS[i], cardX + 74, y + optH / 2 + 2);
      // Option text.
      ctx.fillStyle = textColor;
      ctx.font = '600 54px system-ui, sans-serif';
      ctx.textAlign = 'left';
      var oLines = wrapText(ctx, opt, cardW - 220);
      var startY = y + optH / 2 - ((oLines.length - 1) * 32);
      oLines.forEach(function (line, li) {
        ctx.fillText(line, cardX + 150, startY + li * 64);
      });
      ctx.textBaseline = 'alphabetic';
    });

    // Countdown overlay (think time).
    if (state.phase === 'countdown') {
      var cx = W / 2, cy = H - 260;
      ctx.fillStyle = tpl.card;
      ctx.beginPath();
      ctx.arc(cx, cy, 110, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = tpl.accent;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(cx, cy, 110, -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (state.countdownLeft / Math.max(1, state.countdownTotal)));
      ctx.stroke();
      ctx.fillStyle = tpl.ink;
      ctx.font = '800 110px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.ceil(state.countdownLeft)), cx, cy + 4);
      ctx.textBaseline = 'alphabetic';
    }

    // Answer label.
    if (state.phase === 'answer') {
      ctx.fillStyle = tpl.accent;
      ctx.font = '800 44px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Correct answer: ' + q.correct, W / 2, H - 180);
    }

    // Footer.
    ctx.fillStyle = tpl.muted;
    ctx.font = '500 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('One Studio Web · free, in your browser', W / 2, H - 64);
  }

  /* ---------- timing ---------- */

  function estimateSpeechSeconds(text) {
    var words = String(text || '').split(/\s+/).filter(Boolean).length;
    return Math.max(3, words * 0.38 + 0.5);
  }

  function pickMimeType() {
    if (typeof MediaRecorder === 'undefined') return null;
    var candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (e) { /* ignore */ }
    }
    return '';
  }

  function getRenderInfo() {
    return {
      width: W,
      height: H,
      mediaRecorder: typeof MediaRecorder !== 'undefined',
      mimeType: pickMimeType(),
      webcodecs: typeof window !== 'undefined' && typeof window.VideoEncoder !== 'undefined',
      mp4: false, // no in-browser MP4 muxer in v1 — WebM via MediaRecorder
      canvasCapture: typeof HTMLCanvasElement !== 'undefined' &&
        typeof document.createElement('canvas').captureStream === 'function'
    };
  }

  /* ---------- render ---------- */

  // opts: {
  //   questions, topic, templateName, format ('fast'|'classic'),
  //   thinkTime (seconds), narrationSettings,
  //   audio: [ { narration: AudioBuffer|null, answer: AudioBuffer|null } ],
  //   onProgress(fraction, statusText)
  // }
  // Resolves { blob, mimeType, renderMs, durationMs, format: 'webm' }.
  function renderVideo(opts) {
    return new Promise(function (resolve, reject) {
      var info = getRenderInfo();
      if (!info.mediaRecorder) return reject(new Error('MediaRecorder is not available in this browser.'));
      if (!info.canvasCapture) return reject(new Error('Canvas captureStream is not available in this browser.'));
      var questions = opts.questions || [];
      if (!questions.length) return reject(new Error('No questions to render.'));
      var tpl = template(opts.templateName || 'Default');
      var thinkTime = Math.max(2, Math.min(15, opts.thinkTime || 5));
      var startedAt = performance.now();

      var canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d');

      var audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var audioDest = audioCtx.createMediaStreamDestination();
      var videoStream = canvas.captureStream(30);
      var combined = new MediaStream(
        videoStream.getVideoTracks().concat(audioDest.stream.getAudioTracks()));

      var mimeType = info.mimeType || '';
      var recorder;
      try {
        recorder = new MediaRecorder(combined, mimeType ? { mimeType: mimeType, videoBitsPerSecond: 8000000 } : undefined);
      } catch (e) { return reject(e); }
      var chunks = [];
      recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };

      // Diagnostics for the empty-file guard below. audioMode/clockMode
      // are upgraded by the Android capture fix (Part 2); the guard only
      // needs them to exist and be truthful.
      var audioMode = 'silent';
      var clockMode = 'audio';
      function videoTrackState() {
        try {
          var tracks = videoStream.getVideoTracks();
          return tracks.length ? tracks[0].readyState : '(no video track)';
        } catch (e) { return '(unknown)'; }
      }

      // Build the timeline: per question, narration phase, countdown,
      // answer phase. Durations come from the real audio when present,
      // otherwise from a speech estimate (silent render).
      var N = window.OneStudioNarration;
      var timeline = [];
      var t = 0;
      questions.forEach(function (q, qi) {
        var a = (opts.audio && opts.audio[qi]) || {};
        var narrationText = N.buildNarration(q, Object.assign({ index: qi }, opts.narrationSettings));
        var answerText = N.buildAnswerLine(q, opts.narrationSettings);
        var narrationSecs = a.narration ? a.narration.duration : estimateSpeechSeconds(narrationText);
        var answerSecs = a.answer ? a.answer.duration : Math.max(2.5, estimateSpeechSeconds(answerText) * 0.8);
        var entry = {
          question: q, index: qi,
          narration: { start: t, dur: narrationSecs, buffer: a.narration || null },
          countdown: { start: t + narrationSecs, dur: thinkTime },
          answer: { start: t + narrationSecs + thinkTime, dur: answerSecs, buffer: a.answer || null }
        };
        timeline.push(entry);
        t = entry.answer.start + answerSecs + 0.4; // small gap between questions
      });
      var totalSecs = t;

      function playBuffer(buffer, when) {
        if (!buffer) return;
        var src = audioCtx.createBufferSource();
        src.buffer = buffer;
        src.connect(audioDest);
        src.start(when);
      }

      var startCtxTime = audioCtx.currentTime + 0.25;
      timeline.forEach(function (entry) {
        playBuffer(entry.narration.buffer, startCtxTime + entry.narration.start);
        playBuffer(entry.answer.buffer, startCtxTime + entry.answer.start);
      });

      recorder.onstop = function () {
        var totalBytes = 0;
        chunks.forEach(function (c) { totalBytes += c.size; });
        var blob = new Blob(chunks, { type: mimeType.split(';')[0] || 'video/webm' });
        // NEVER report success on an empty file: a 0-byte (or near-0) blob
        // means the browser's encoder got no frames at all. The old code
        // resolved it as a good video ("Video ready", 0.00 MB, broken
        // player). Reject with the reason instead, with diagnostics.
        if (!chunks.length || !blob.size) {
          return reject(new Error(
            'This browser recorded 0 bytes of video — the render ran but the ' +
            'encoder received no frames. (mimeType tried: ' + (mimeType || '(browser default)') +
            ', actual: ' + (recorder.mimeType || '(none)') +
            ', chunks: ' + chunks.length +
            ', video track: ' + videoTrackState() +
            ', audio: ' + audioMode + '). Try Chrome on Android or desktop Chrome.'));
        }
        if (blob.size < 1024 && totalSecs > 3) {
          return reject(new Error(
            'The recorded file is only ' + blob.size + ' bytes for a ' +
            totalSecs.toFixed(1) + 's video — too small to be a real video, ' +
            'so it was not offered as a download. (mimeType: ' +
            (recorder.mimeType || mimeType || '(none)') + ', chunks: ' + chunks.length +
            ', video track: ' + videoTrackState() + '). Try Chrome on Android or desktop Chrome.'));
        }
        resolve({
          blob: blob,
          mimeType: blob.type,
          renderMs: performance.now() - startedAt,
          durationMs: totalSecs * 1000,
          format: 'webm',
          chunks: chunks.length,
          bytesPerSecond: Math.round(totalBytes / Math.max(1, totalSecs)),
          recorderMimeType: recorder.mimeType || mimeType || '',
          audioTrack: audioMode,
          clock: clockMode
        });
      };
      recorder.onerror = function (e) { reject(new Error('Recorder error: ' + (e.error || e))); };

      function frameAt(elapsed) {
        for (var i = 0; i < timeline.length; i++) {
          var e = timeline[i];
          if (elapsed < e.narration.start) return { entry: e, phase: 'question', countdownLeft: thinkTime, countdownTotal: thinkTime };
          if (elapsed < e.countdown.start) return { entry: e, phase: 'question', countdownLeft: thinkTime, countdownTotal: thinkTime };
          if (elapsed < e.answer.start) {
            var left = e.answer.start - elapsed;
            return { entry: e, phase: 'countdown', countdownLeft: left, countdownTotal: thinkTime };
          }
          if (elapsed < e.answer.start + e.answer.dur) return { entry: e, phase: 'answer', countdownLeft: 0, countdownTotal: thinkTime };
        }
        var last = timeline[timeline.length - 1];
        return { entry: last, phase: 'answer', countdownLeft: 0, countdownTotal: thinkTime };
      }

      var stopped = false;
      function tick() {
        var elapsed = audioCtx.currentTime - startCtxTime;
        if (elapsed < 0) elapsed = 0;
        var f = frameAt(elapsed);
        drawFrame(ctx, tpl, {
          question: f.entry.question,
          index: f.entry.index,
          total: questions.length,
          topic: opts.topic || '',
          phase: f.phase,
          countdownLeft: f.countdownLeft,
          countdownTotal: f.countdownTotal
        });
        if (opts.onProgress) {
          opts.onProgress(Math.min(1, elapsed / totalSecs),
            'Rendering question ' + (f.entry.index + 1) + ' of ' + questions.length +
            ' — ' + f.phase + ' (' + Math.round(elapsed) + 's / ' + Math.round(totalSecs) + 's)');
        }
        if (elapsed >= totalSecs && !stopped) {
          stopped = true;
          setTimeout(function () { recorder.stop(); }, 300);
          return;
        }
        requestAnimationFrame(tick);
      }

      recorder.start(250);
      requestAnimationFrame(tick);
    });
  }

  // Static preview frame of one question (data URL) — used by the
  // Preview button's first paint before the 1-question video is ready.
  function previewFrameDataURL(question, templateName, topic) {
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    drawFrame(canvas.getContext('2d'), template(templateName || 'Default'), {
      question: question, index: 0, total: 1, topic: topic || '',
      phase: 'question', countdownLeft: 5, countdownTotal: 5
    });
    return canvas.toDataURL('image/png');
  }

  window.OneStudioRender = {
    WIDTH: W,
    HEIGHT: H,
    templateNames: templateNames,
    getRenderInfo: getRenderInfo,
    estimateSpeechSeconds: estimateSpeechSeconds,
    renderVideo: renderVideo,
    previewFrameDataURL: previewFrameDataURL,
    drawFrame: drawFrame
  };
})();
