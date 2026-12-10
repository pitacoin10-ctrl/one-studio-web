/* One Studio Web v1 — browser render.
   Canvas frames (1080x1920 vertical) + voice, joined into a downloadable
   video. v1 records with MediaRecorder (WebM, VP8/VP9 + Opus) — that is
   what every current desktop/mobile browser can do without a server.
   WebCodecs MP4 is NOT produced in v1: VideoEncoder can encode frames,
   but there is no MP4 muxer in the browser, so an .mp4 file cannot be
   assembled without one. See getRenderInfo() / the bridge REPORT.
   No key = video-only stream (FIX2: a silent audio track stalled the
   muxer on the phone browser, so no audio track is attached when
   there is no voice); picture and timing still render.
   2026-12-09 fix (FIX-WEB-RENDER-EMPTY-FILE): the render canvas is
   attached to the document while recording — Android in-app browsers
   capture nothing from a detached canvas, which produced a 0-byte
   file reported as success. Empty blobs are now rejected, never
   reported as a good video; see the watchdog + guards in renderVideo.
   2026-12-10 fix (FIX2-WEB-RENDER-HANGS-AT-END): the recorder's
   onstop never fired in the owner's phone browser, so a finished
   render hung forever at 16s/16s. Finalization is now robust:
   requestData() before stop(), a guarded stop(), an 8s finalize
   fallback that settles from the chunks that arrived, and a hard
   overall deadline that ends the render with a plain error instead
   of hanging silently. See finalize() / settleFromChunks(). */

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
    // Order matters: opus audio first (best quality), then video-only
    // WebM, then plain webm, then mp4 (some Android browsers only
    // encode mp4). The old list stopped at 'video/webm' — on browsers
    // that support none of the three, the recorder fell back to the
    // browser default with no check, and on the phone's in-app browser
    // that default produced 0 bytes.
    var candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp8',
      'video/webm;codecs=vp9',
      'video/webm',
      'video/mp4'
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

      // ANDROID FIX (2026-12-09): the render canvas must be in the
      // document while recording. The old code kept it detached; desktop
      // Chrome still feeds captureStream from a detached canvas, but
      // Android WebView / in-app browsers only composite (and therefore
      // only capture) a canvas that is attached — a detached canvas
      // delivered zero frames, so the encoder emitted zero chunks and
      // the file came out 0 bytes. Attach it small and nearly
      // transparent in a corner; it is removed when the render ends.
      // It also doubles as a live "recording" preview.
      var canvasAttached = false;
      function detachCanvas() {
        if (canvasAttached && canvas.parentNode) canvas.parentNode.removeChild(canvas);
        canvasAttached = false;
      }
      canvas.style.cssText = 'position:fixed;right:8px;bottom:8px;width:108px;height:192px;opacity:0.05;pointer-events:none;z-index:1';
      if (document.body) { document.body.appendChild(canvas); canvasAttached = true; }

      var audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var audioDest = audioCtx.createMediaStreamDestination();
      var videoStream = canvas.captureStream(30);

      // The recorder is created in beginRecording(), after the
      // AudioContext resume check: whether the context runs decides
      // if the stream gets an audio track and which clock drives the
      // timeline (see below).
      var mimeType = info.mimeType || '';
      var recorder = null;
      var chunks = [];
      var settled = false;
      var audioMode = 'silent';
      var clockMode = 'audio';
      var startCtxTime = 0;
      var wallStart = 0;
      var watchdogTimer = null;
      var finalizeTimer = null;
      var overallTimer = null;
      var finalizeStarted = false;
      var totalChunkBytes = 0;
      // FIX2 (2026-12-10): finalization timers. The recorder's onstop
      // never fired in the owner's phone browser, so a finished render
      // hung forever at full progress. finalize() flushes + stops with
      // a fallback; the overall deadline is the last resort.
      var finalizeTimer = null;
      var overallTimer = null;
      var finalizing = false;
      var FINALIZE_TIMEOUT_MS = 8000; // onstop must fire within 8s of stop()
      var OVERALL_DEADLINE_EXTRA_MS = 30000; // past the video length, give up
      function videoTrackState() {
        try {
          var tracks = videoStream.getVideoTracks();
          return tracks.length ? tracks[0].readyState : '(no video track)';
        } catch (e) { return '(unknown)'; }
      }
      // Single failure path: mark settled, detach the canvas, stop the
      // recorder (its onstop then sees settled and stays quiet) and
      // reject with a plain error.
      function fail(err) {
        if (settled) return;
        settled = true;
        clearTimeout(watchdogTimer);
        clearTimeout(finalizeTimer);
        clearTimeout(overallTimer);
        detachCanvas();
        try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) { /* ignore */ }
        reject(err);
      }
      // Timeline clock: the AudioContext clock when the context runs,
      // the wall clock when it is suspended (a suspended context's
      // currentTime never advances, which used to stall the render).
      function elapsedNow() {
        if (clockMode === 'audio') return Math.max(0, audioCtx.currentTime - startCtxTime);
        return Math.max(0, (performance.now() - wallStart) / 1000);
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
      var hasVoice = timeline.some(function (e) { return e.narration.buffer || e.answer.buffer; });

      function playBuffer(buffer, when) {
        if (!buffer) return;
        var src = audioCtx.createBufferSource();
        src.buffer = buffer;
        src.connect(audioDest);
        src.start(when);
      }

      // Resume the AudioContext, then start recording. The old code
      // started the recorder immediately: in an in-app browser the
      // context is often created suspended (it is built inside a
      // promise, after the tap), so currentTime never advances and the
      // silent audio track can stall the muxer. If the context will
      // not run, record video-only and drive the timeline from the
      // wall clock instead of the frozen audio clock.
      function waitAudioRunning(timeoutMs) {
        return new Promise(function (done) {
          var deadline = Date.now() + timeoutMs;
          try {
            if (audioCtx.resume) audioCtx.resume().catch(function () { /* ignore */ });
          } catch (e) { /* ignore */ }
          (function check() {
            if (audioCtx.state === 'running') return done(true);
            if (Date.now() >= deadline) return done(false);
            setTimeout(check, 100);
          })();
        });
      }

      function beginRecording() {
        if (settled) return;
        // Warm-up: draw the first frame and give the capture track a
        // beat to go live before the recorder starts. A recorder
        // started before the track produces frames can record nothing.
        var f0 = frameAt(0);
        drawFrame(ctx, tpl, {
          question: f0.entry.question,
          index: f0.entry.index,
          total: questions.length,
          topic: opts.topic || '',
          phase: f0.phase,
          countdownLeft: f0.countdownLeft,
          countdownTotal: f0.countdownTotal
        });
        requestAnimationFrame(function () {
          setTimeout(function () {
            if (settled) return;
            if (videoTrackState() !== 'live') {
              return fail(new Error('The canvas video track is not live in this browser (' +
                videoTrackState() + ') — there is nothing to record. ' +
                'Try Chrome on Android or desktop Chrome.'));
            }
            var stream;
            // FIX2 (2026-12-10): attach the audio track ONLY when there
            // is real voice to play. The old code attached the
            // MediaStreamDestination's audio track whenever the context
            // ran — even with no key, when nothing is ever connected to
            // it, so the track carries pure silence. In the owner's phone
            // browser that silent track appears to stall the muxer: the
            // recorder never finalizes (onstop never fires) and the
            // render hangs at the last frame. With no voice there is
            // nothing to lose by leaving the audio track out entirely,
            // and the wall clock drives the timeline instead.
            var useAudio = audioCtx.state === 'running' && hasVoice;
            if (useAudio) {
              clockMode = 'audio';
              audioMode = 'voice';
              startCtxTime = audioCtx.currentTime + 0.25;
              stream = new MediaStream(
                videoStream.getVideoTracks().concat(audioDest.stream.getAudioTracks()));
              timeline.forEach(function (entry) {
                playBuffer(entry.narration.buffer, startCtxTime + entry.narration.start);
                playBuffer(entry.answer.buffer, startCtxTime + entry.answer.start);
              });
            } else {
              clockMode = 'wall';
              audioMode = hasVoice
                ? 'video-only — AudioContext suspended (voice could not play)'
                : 'video-only — no voice (no key), audio track omitted';
              wallStart = performance.now();
              stream = videoStream;
            }
            try {
              recorder = new MediaRecorder(stream, mimeType ? { mimeType: mimeType, videoBitsPerSecond: 8000000 } : undefined);
            } catch (e) { return fail(e); }
            recorder.ondataavailable = function (e) {
              if (e.data && e.data.size) {
                if (!chunks.length) clearTimeout(watchdogTimer);
                chunks.push(e.data);
              }
            };
            recorder.onstop = handleStop;
            recorder.onerror = function (e) { fail(new Error('Recorder error: ' + (e.error || e))); };
            try { recorder.start(250); } catch (e) { return fail(e); }
            // Watchdog: if the encoder emits nothing in the first 4
            // seconds, fail fast with a plain error instead of waiting
            // out the whole render for a 0-byte file.
            watchdogTimer = setTimeout(function () {
              if (!chunks.length) fail(new Error(
                'No video data arrived in the first 4 seconds — this browser is not ' +
                'recording the canvas. (mimeType: ' + (recorder.mimeType || mimeType || '(none)') +
                ', video track: ' + videoTrackState() + '). ' +
                'Try Chrome on Android or desktop Chrome.'));
            }, 4000);
            requestAnimationFrame(tick);
          }, 250);
        });
      }

      // FIX2 hard deadline: however the render stalls (frames stop,
      // the warm-up never runs, onstop never fires, stop() throws),
      // the page must never hang silently. Set here — at render start,
      // before the rAF-dependent warm-up chain — so even a stall before
      // the recorder exists is caught. Past the video length + 30s,
      // end it with a plain error. Cleared on settle.
      overallTimer = setTimeout(function () {
        if (!settled) fail(new Error(
          'Render timed out — the recorder did not finish within ' +
          Math.round(totalSecs + OVERALL_DEADLINE_EXTRA_MS / 1000) +
          's for a ' + totalSecs.toFixed(1) + 's video. ' +
          '(chunks: ' + chunks.length + ', recorder: ' +
          (recorder ? recorder.state : '(none)') + ', audio: ' + audioMode + '). ' +
          'Try Chrome on Android or desktop Chrome.'));
      }, totalSecs * 1000 + OVERALL_DEADLINE_EXTRA_MS);
      // FIX2: with no voice there is nothing for the AudioContext to
      // play, so skip the resume wait and record video-only straight
      // away (also removes a 1s delay from silent renders).
      if (hasVoice) waitAudioRunning(1000).then(beginRecording);
      else beginRecording();

      // FIX2 (2026-12-10): settle the render from the chunks collected
      // so far. Used by the recorder's onstop AND by the finalize
      // fallback when onstop never fires. Resolves with the video when
      // the chunks hold a real file; rejects with a plain error when
      // they do not. `finalizedBy` tells the report which path ran:
      // 'onstop' (normal), 'watchdog' (onstop never fired — the live
      // bug), 'stop-threw' (stop() itself threw).
      function settleFromChunks(finalizedBy) {
        if (settled) return;
        settled = true;
        clearTimeout(watchdogTimer);
        clearTimeout(finalizeTimer);
        clearTimeout(overallTimer);
        detachCanvas();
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
            ', actual: ' + ((recorder && recorder.mimeType) || '(none)') +
            ', chunks: ' + chunks.length +
            ', video track: ' + videoTrackState() +
            ', audio: ' + audioMode + '). Try Chrome on Android or desktop Chrome.'));
        }
        if (blob.size < 1024 && totalSecs > 3) {
          return reject(new Error(
            'The recorded file is only ' + blob.size + ' bytes for a ' +
            totalSecs.toFixed(1) + 's video — too small to be a real video, ' +
            'so it was not offered as a download. (mimeType: ' +
            ((recorder && recorder.mimeType) || mimeType || '(none)') + ', chunks: ' + chunks.length +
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
          recorderMimeType: (recorder && recorder.mimeType) || mimeType || '',
          audioTrack: audioMode,
          clock: clockMode,
          finalizedBy: finalizedBy
        });
      }

      function handleStop() { settleFromChunks('onstop'); }

      // FIX2 (2026-12-10): robust finalization. The old code did a bare
      // recorder.stop() in a setTimeout and waited on onstop forever —
      // in the owner's phone browser onstop never fired, so the render
      // hung at full progress with no error. Now: flush the final chunk
      // with requestData(), stop with a guard (a throwing stop() settles
      // from the chunks at once), and if onstop still has not fired 8s
      // after stop(), settle from the chunks anyway. Idempotent.
      function finalize() {
        if (finalizing || settled) return;
        finalizing = true;
        try { if (recorder && recorder.requestData) recorder.requestData(); } catch (e) { /* ignore */ }
        setTimeout(function () {
          if (settled) return;
          var threw = false;
          try {
            if (recorder && recorder.state !== 'inactive') recorder.stop();
          } catch (e) { threw = true; }
          if (threw) { settleFromChunks('stop-threw'); return; }
          finalizeTimer = setTimeout(function () {
            settleFromChunks('watchdog');
          }, FINALIZE_TIMEOUT_MS);
        }, 150);
      }

      // FIX2 (2026-12-10): live diagnostics for the progress line, so
      // the next live test shows exactly where a render stops (chunks
      // received, bytes so far, recorder state) instead of a frozen %.
      function totalBytesSoFar() {
        var b = 0;
        chunks.forEach(function (c) { b += c.size; });
        return b;
      }
      function diagText() {
        return 'Recorder: ' + (recorder ? recorder.state : 'starting') +
          ' · ' + chunks.length + ' chunks · ' + Math.round(totalBytesSoFar() / 1024) + ' KB' +
          ' · audio: ' + audioMode;
      }
      function diagObject() {
        return {
          chunks: chunks.length,
          bytes: totalBytesSoFar(),
          recorderState: recorder ? recorder.state : 'starting',
          audioMode: audioMode,
          clockMode: clockMode
        };
      }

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
        var elapsed = elapsedNow();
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
            ' — ' + f.phase + ' (' + Math.round(elapsed) + 's / ' + Math.round(totalSecs) + 's)' +
            ' · ' + diagText(), diagObject());
        }
        if (elapsed >= totalSecs && !stopped) {
          stopped = true;
          setTimeout(finalize, 300);
          return;
        }
        requestAnimationFrame(tick);
      }

      // Recording starts in beginRecording() (after the AudioContext
      // resume check + warm-up frame), not here.
    });
  }

  /* ---------- finance "Number Questions" ---------- */

  // Finance template (PLAN-FINANCE-NUMBER-WEB.md): navy bg #0a2346,
  // gold #f0b428 accents, white text. Same 1080x1920 canvas.
  // state: { item, index, total, lang ('ur'|'en'), phase: 'question'|'answer', channel }
  var FIN = { bg: '#0a2346', bg2: '#071a36', gold: '#f0b428', white: '#ffffff' };

  function drawFinanceFrame(ctx, state) {
    var item = state.item;
    var F = window.OneStudioFinance;
    // Background: navy gradient.
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, FIN.bg);
    grad.addColorStop(1, FIN.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Top pill: "Sawal 1/8" / "Question 1/8" — gold pill, navy text.
    var pillText = F.pillLabel(state.index, state.total, state.lang);
    ctx.font = '800 44px system-ui, sans-serif';
    var pillW = ctx.measureText(pillText).width + 90;
    var pillH = 84;
    var pillX = (W - pillW) / 2;
    var pillY = 72;
    ctx.fillStyle = FIN.gold;
    roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = FIN.bg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, W / 2, pillY + pillH / 2 + 2);
    ctx.textBaseline = 'alphabetic';

    // Thin gold rule under the pill.
    ctx.fillStyle = FIN.gold;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(140, pillY + pillH + 36, W - 280, 3);
    ctx.globalAlpha = 1;

    if (state.phase === 'question') {
      // Question screen: big white question, centred.
      ctx.fillStyle = FIN.white;
      ctx.font = '700 76px system-ui, sans-serif';
      ctx.textAlign = 'center';
      var qLines = wrapText(ctx, item.question, W - 200);
      var lineH = 100;
      var blockH = qLines.length * lineH;
      var startY = H / 2 - blockH / 2 + 40;
      qLines.forEach(function (line, i) {
        ctx.fillText(line, W / 2, startY + i * lineH);
      });
    } else {
      // Answer screen: HUGE gold number, reason line below.
      var numSize = 220;
      ctx.font = '800 ' + numSize + 'px system-ui, sans-serif';
      while (numSize > 120 && ctx.measureText(item.number).width > W - 120) {
        numSize -= 10;
        ctx.font = '800 ' + numSize + 'px system-ui, sans-serif';
      }
      ctx.fillStyle = FIN.gold;
      ctx.textAlign = 'center';
      ctx.fillText(item.number, W / 2, H / 2 - 40);
      ctx.fillStyle = FIN.white;
      ctx.font = '600 54px system-ui, sans-serif';
      var rLines = wrapText(ctx, item.reason, W - 200);
      var rStartY = H / 2 + 110;
      rLines.forEach(function (line, i) {
        ctx.fillText(line, W / 2, rStartY + i * 68);
      });
    }

    // Footer: channel name on every screen.
    var channel = (state.channel || '').trim() || 'One Studio';
    ctx.fillStyle = FIN.gold;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(140, H - 150, W - 280, 2);
    ctx.globalAlpha = 1;
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(channel, W / 2, H - 84);
  }

  // Finance render — same recorder machinery and FIX2 guards as
  // renderVideo (requestData before stop, guarded stop, 8s finalize
  // fallback, hard overall deadline, live diagnostics, video-only
  // when there is no voice), applied to the finance timeline:
  // per item, a question phase then an answer phase.
  // opts: { items, lang ('ur'|'en'), channel,
  //   audio: [ { question: AudioBuffer|null, answer: AudioBuffer|null } ],
  //   onProgress(fraction, statusText) }
  // Resolves the same shape as renderVideo.
  function renderFinanceVideo(opts) {
    return new Promise(function (resolve, reject) {
      var info = getRenderInfo();
      if (!info.mediaRecorder) return reject(new Error('MediaRecorder is not available in this browser.'));
      if (!info.canvasCapture) return reject(new Error('Canvas captureStream is not available in this browser.'));
      var items = opts.items || [];
      if (!items.length) return reject(new Error('No finance items to render.'));
      var lang = opts.lang === 'en' ? 'en' : 'ur';
      var channel = opts.channel || '';
      var startedAt = performance.now();
      var F = window.OneStudioFinance;

      var canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d');

      var canvasAttached = false;
      function detachCanvas() {
        if (canvasAttached && canvas.parentNode) canvas.parentNode.removeChild(canvas);
        canvasAttached = false;
      }
      canvas.style.cssText = 'position:fixed;right:8px;bottom:8px;width:108px;height:192px;opacity:0.05;pointer-events:none;z-index:1';
      if (document.body) { document.body.appendChild(canvas); canvasAttached = true; }

      var audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var audioDest = audioCtx.createMediaStreamDestination();
      var videoStream = canvas.captureStream(30);
      var mimeType = info.mimeType || '';
      var recorder = null;
      var chunks = [];
      var settled = false;
      var audioMode = 'silent';
      var clockMode = 'audio';
      var startCtxTime = 0;
      var wallStart = 0;
      var watchdogTimer = null;
      var finalizeTimer = null;
      var overallTimer = null;
      var finalizing = false;
      var FINALIZE_TIMEOUT_MS = 8000;
      var OVERALL_DEADLINE_EXTRA_MS = 30000;
      function videoTrackState() {
        try {
          var tracks = videoStream.getVideoTracks();
          return tracks.length ? tracks[0].readyState : '(no video track)';
        } catch (e) { return '(unknown)'; }
      }
      function fail(err) {
        if (settled) return;
        settled = true;
        clearTimeout(watchdogTimer);
        clearTimeout(finalizeTimer);
        clearTimeout(overallTimer);
        detachCanvas();
        try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) { /* ignore */ }
        reject(err);
      }
      function elapsedNow() {
        if (clockMode === 'audio') return Math.max(0, audioCtx.currentTime - startCtxTime);
        return Math.max(0, (performance.now() - wallStart) / 1000);
      }

      var timeline = [];
      var t = 0;
      items.forEach(function (item, ii) {
        var a = (opts.audio && opts.audio[ii]) || {};
        var qText = F.questionSpeech(item, lang, ii);
        var aText = F.answerSpeech(item, lang);
        var qSecs = a.question ? a.question.duration : estimateSpeechSeconds(qText);
        var aSecs = a.answer ? a.answer.duration : Math.max(3, estimateSpeechSeconds(aText));
        var entry = {
          item: item, index: ii,
          question: { start: t, dur: qSecs, buffer: a.question || null },
          answer: { start: t + qSecs, dur: aSecs, buffer: a.answer || null }
        };
        timeline.push(entry);
        t = entry.answer.start + aSecs + 0.4;
      });
      var totalSecs = t;
      var hasVoice = timeline.some(function (e) { return e.question.buffer || e.answer.buffer; });

      function playBuffer(buffer, when) {
        if (!buffer) return;
        var src = audioCtx.createBufferSource();
        src.buffer = buffer;
        src.connect(audioDest);
        src.start(when);
      }

      function waitAudioRunning(timeoutMs) {
        return new Promise(function (done) {
          var deadline = Date.now() + timeoutMs;
          try {
            if (audioCtx.resume) audioCtx.resume().catch(function () { /* ignore */ });
          } catch (e) { /* ignore */ }
          (function check() {
            if (audioCtx.state === 'running') return done(true);
            if (Date.now() >= deadline) return done(false);
            setTimeout(check, 100);
          })();
        });
      }

      function beginRecording() {
        if (settled) return;
        drawFinanceFrame(ctx, {
          item: timeline[0].item, index: 0, total: items.length,
          lang: lang, phase: 'question', channel: channel
        });
        requestAnimationFrame(function () {
          setTimeout(function () {
            if (settled) return;
            if (videoTrackState() !== 'live') {
              return fail(new Error('The canvas video track is not live in this browser (' +
                videoTrackState() + ') — there is nothing to record. ' +
                'Try Chrome on Android or desktop Chrome.'));
            }
            var stream;
            var useAudio = audioCtx.state === 'running' && hasVoice;
            if (useAudio) {
              clockMode = 'audio';
              audioMode = 'voice';
              startCtxTime = audioCtx.currentTime + 0.25;
              stream = new MediaStream(
                videoStream.getVideoTracks().concat(audioDest.stream.getAudioTracks()));
              timeline.forEach(function (entry) {
                playBuffer(entry.question.buffer, startCtxTime + entry.question.start);
                playBuffer(entry.answer.buffer, startCtxTime + entry.answer.start);
              });
            } else {
              clockMode = 'wall';
              audioMode = hasVoice
                ? 'video-only — AudioContext suspended (voice could not play)'
                : 'video-only — no voice (no key), audio track omitted';
              wallStart = performance.now();
              stream = videoStream;
            }
            try {
              recorder = new MediaRecorder(stream, mimeType ? { mimeType: mimeType, videoBitsPerSecond: 8000000 } : undefined);
            } catch (e) { return fail(e); }
            recorder.ondataavailable = function (e) {
              if (e.data && e.data.size) {
                if (!chunks.length) clearTimeout(watchdogTimer);
                chunks.push(e.data);
              }
            };
            recorder.onstop = handleStop;
            recorder.onerror = function (e) { fail(new Error('Recorder error: ' + (e.error || e))); };
            try { recorder.start(250); } catch (e) { return fail(e); }
            watchdogTimer = setTimeout(function () {
              if (!chunks.length) fail(new Error(
                'No video data arrived in the first 4 seconds — this browser is not ' +
                'recording the canvas. (mimeType: ' + (recorder.mimeType || mimeType || '(none)') +
                ', video track: ' + videoTrackState() + '). ' +
                'Try Chrome on Android or desktop Chrome.'));
            }, 4000);
            requestAnimationFrame(tick);
          }, 250);
        });
      }

      overallTimer = setTimeout(function () {
        if (!settled) fail(new Error(
          'Render timed out — the recorder did not finish within ' +
          Math.round(totalSecs + OVERALL_DEADLINE_EXTRA_MS / 1000) +
          's for a ' + totalSecs.toFixed(1) + 's video. ' +
          '(chunks: ' + chunks.length + ', recorder: ' +
          (recorder ? recorder.state : '(none)') + ', audio: ' + audioMode + '). ' +
          'Try Chrome on Android or desktop Chrome.'));
      }, totalSecs * 1000 + OVERALL_DEADLINE_EXTRA_MS);
      if (hasVoice) waitAudioRunning(1000).then(beginRecording);
      else beginRecording();

      function settleFromChunks(finalizedBy) {
        if (settled) return;
        settled = true;
        clearTimeout(watchdogTimer);
        clearTimeout(finalizeTimer);
        clearTimeout(overallTimer);
        detachCanvas();
        var totalBytes = 0;
        chunks.forEach(function (c) { totalBytes += c.size; });
        var blob = new Blob(chunks, { type: mimeType.split(';')[0] || 'video/webm' });
        if (!chunks.length || !blob.size) {
          return reject(new Error(
            'This browser recorded 0 bytes of video — the render ran but the ' +
            'encoder received no frames. (mimeType tried: ' + (mimeType || '(browser default)') +
            ', actual: ' + ((recorder && recorder.mimeType) || '(none)') +
            ', chunks: ' + chunks.length +
            ', video track: ' + videoTrackState() +
            ', audio: ' + audioMode + '). Try Chrome on Android or desktop Chrome.'));
        }
        if (blob.size < 1024 && totalSecs > 3) {
          return reject(new Error(
            'The recorded file is only ' + blob.size + ' bytes for a ' +
            totalSecs.toFixed(1) + 's video — too small to be a real video, ' +
            'so it was not offered as a download. (mimeType: ' +
            ((recorder && recorder.mimeType) || mimeType || '(none)') + ', chunks: ' + chunks.length +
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
          recorderMimeType: (recorder && recorder.mimeType) || mimeType || '',
          audioTrack: audioMode,
          clock: clockMode,
          finalizedBy: finalizedBy
        });
      }

      function handleStop() { settleFromChunks('onstop'); }

      function finalize() {
        if (finalizing || settled) return;
        finalizing = true;
        try { if (recorder && recorder.requestData) recorder.requestData(); } catch (e) { /* ignore */ }
        setTimeout(function () {
          if (settled) return;
          var threw = false;
          try {
            if (recorder && recorder.state !== 'inactive') recorder.stop();
          } catch (e) { threw = true; }
          if (threw) { settleFromChunks('stop-threw'); return; }
          finalizeTimer = setTimeout(function () {
            settleFromChunks('watchdog');
          }, FINALIZE_TIMEOUT_MS);
        }, 150);
      }

      function totalBytesSoFar() {
        var b = 0;
        chunks.forEach(function (c) { b += c.size; });
        return b;
      }
      function diagText() {
        return 'Recorder: ' + (recorder ? recorder.state : 'starting') +
          ' · ' + chunks.length + ' chunks · ' + Math.round(totalBytesSoFar() / 1024) + ' KB' +
          ' · audio: ' + audioMode;
      }
      function diagObject() {
        return {
          chunks: chunks.length,
          bytes: totalBytesSoFar(),
          recorderState: recorder ? recorder.state : 'starting',
          audioMode: audioMode,
          clockMode: clockMode
        };
      }

      function frameAt(elapsed) {
        for (var i = 0; i < timeline.length; i++) {
          var e = timeline[i];
          if (elapsed < e.answer.start) return { entry: e, phase: 'question' };
          if (elapsed < e.answer.start + e.answer.dur) return { entry: e, phase: 'answer' };
        }
        var last = timeline[timeline.length - 1];
        return { entry: last, phase: 'answer' };
      }

      var stopped = false;
      function tick() {
        var elapsed = elapsedNow();
        var f = frameAt(elapsed);
        drawFinanceFrame(ctx, {
          item: f.entry.item, index: f.entry.index, total: items.length,
          lang: lang, phase: f.phase, channel: channel
        });
        if (opts.onProgress) {
          opts.onProgress(Math.min(1, elapsed / totalSecs),
            'Rendering number ' + (f.entry.index + 1) + ' of ' + items.length +
            ' — ' + f.phase + ' (' + Math.round(elapsed) + 's / ' + Math.round(totalSecs) + 's)' +
            ' · ' + diagText(), diagObject());
        }
        if (elapsed >= totalSecs && !stopped) {
          stopped = true;
          setTimeout(finalize, 300);
          return;
        }
        requestAnimationFrame(tick);
      }
    });
  }

  // Static preview frame of one finance item (data URL).
  function previewFinanceFrameDataURL(item, lang, channel, phase) {
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    drawFinanceFrame(canvas.getContext('2d'), {
      item: item, index: 0, total: 1, lang: lang || 'ur',
      phase: phase || 'answer', channel: channel || ''
    });
    return canvas.toDataURL('image/png');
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
    drawFrame: drawFrame,
    renderFinanceVideo: renderFinanceVideo,
    drawFinanceFrame: drawFinanceFrame,
    previewFinanceFrameDataURL: previewFinanceFrameDataURL
  };
})();
