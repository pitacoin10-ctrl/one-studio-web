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

  /* ---- shared render state (2026-12-24 fixes) ----
     W/H are the CURRENT canvas size: 1080x1920 for '9:16' (default),
     1920x1080 for '16:9'. Every draw function reads W/H, and each
     render/preview sets them from opts.aspect (or the canvas size)
     before drawing, so no template hard-codes one orientation.
     CUR carries the per-render options the draw functions need
     (lang, channelName, tagline, photo image, explicit styles). */
  var CUR = { lang: 'en', channelName: '', tagline: '', photoImg: null,
              optionStyle: '', timerStyle: '', rtl: false };
  var URDU_LETTERS = ['\u0627\u0644\u0641', '\u0628', '\u062c', '\u062f']; // الف ب ج د
  // Nastaleeq lazmi (owner 2026-12-24): 'PDMS Jauhar' repo ke fonts/
  // se @font-face (css/style.css) load hota hai. Sirf naam likhne se
  // phone par font maujood na ho to browser aam Naskh par gir jata
  // tha — screenshot mein yehi hua. Naskh sirf aakhri fallback hai.
  var URDU_FONT = "'PDMS Jauhar', 'Noto Nastaliq Urdu', 'Noto Naskh Arabic', serif";
  var urduFontPromise = null;
  function ensureUrduFont() {
    if (urduFontPromise) return urduFontPromise;
    if (!document.fonts || !document.fonts.load) {
      urduFontPromise = Promise.resolve(false);
      return urduFontPromise;
    }
    var sample = '\u0627\u0631\u062f\u0648 \u0633\u0648\u0627\u0644';
    var loads = [400, 700, 800].map(function (w) {
      return document.fonts.load(w + ' 54px "PDMS Jauhar"', sample)
        .catch(function () { return []; });
    });
    var timeout = new Promise(function (done) {
      setTimeout(function () { done(false); }, 4000);
    });
    urduFontPromise = Promise.race([
      Promise.all(loads).then(function () { return true; }),
      timeout
    ]).catch(function () { return false; });
    return urduFontPromise;
  }
  function isUrdu() { return CUR.lang === 'ur'; }
  // Option badge/text side: Urdu (Arabic-script) sawal ya options
  // hon to A/B/C/D badge hamesha RIGHT side par, chahe video
  // language setting English hi kyun na ho (owner 2026-12-24).
  function isRtl() { return isUrdu() || !!CUR.rtl; }
  function hasArabic(t) { return /[\u0600-\u06FF]/.test(String(t || '')); }
  function fontStr(weight, size) {
    return weight + ' ' + size + 'px ' +
      (isUrdu() ? URDU_FONT : 'system-ui, sans-serif');
  }
  function letterFor(i) { return isUrdu() ? URDU_LETTERS[i] : LETTERS[i]; }
  function alignStart(ctx) {
    ctx.textAlign = isRtl() ? 'right' : 'left';
    ctx.direction = isRtl() ? 'rtl' : 'ltr';
  }
  function correctLetter(q) {
    var i = LETTERS.indexOf(q && q.correct);
    return i >= 0 ? letterFor(i) : String((q && q.correct) || '');
  }
  function channelName() {
    // Content ke mutabiq naam app.js se aata hai (exam = Exam Quiz,
    // money = Money Quiz). Yahan koi naam na mile to generic exam
    // naam, galat Money Quiz kabhi nahi (owner 2026-12-24).
    return (CUR.channelName || '').trim() || 'EXAM QUIZ';
  }
  function channelTagline() {
    if ((CUR.tagline || '').trim()) return CUR.tagline.trim();
    if (/money/i.test(channelName())) return isUrdu()
      ? '\u06a9\u0631\u06cc\u0688\u0679 \u0627\u0633\u06a9\u0648\u0631  \u2022  \u0642\u0631\u0636  \u2022  \u0628\u062c\u0679'
      : 'CREDIT SCORE  \u2022  DEBT  \u2022  BUDGETING';
    return isUrdu()
      ? '\u067e\u0631\u06cc\u06a9\u0679\u0633 \u0633\u0648\u0627\u0644\u0627\u062a'
      : 'PRACTICE QUESTIONS';
  }
  function dimsForAspect(aspect) {
    return aspect === '16:9' ? { width: 1920, height: 1080 }
                             : { width: 1080, height: 1920 };
  }
  function isWide() { return W > H; }
  function setDims(opts) {
    var d = dimsForAspect(opts && opts.aspect);
    W = d.width; H = d.height;
    return d;
  }
  function setCur(opts) {
    opts = opts || {};
    CUR.lang = opts.lang === 'ur' ? 'ur' : 'en';
    CUR.channelName = opts.channelName || opts.channel || '';
    CUR.tagline = opts.tagline || opts.introTagline || '';
    CUR.photoImg = opts._photoImg || null;
    CUR.optionStyle = opts.optionStyle ||
      (opts.design && (opts.design.optStyle || opts.design.optionStyle)) || '';
    CUR.timerStyle = opts.timerStyle ||
      (opts.design && opts.design.timerStyle) || '';
  }
  // Photo background: opts.photoBg is a data URL (or an Image). Loaded
  // once before encoding so every frame draws the same cover image.
  function ensurePhotoBg(opts) {
    if (!opts || !opts.photoBg) return Promise.resolve(null);
    if (opts._photoImg) return Promise.resolve(opts._photoImg);
    if (typeof opts.photoBg !== 'string') {
      opts._photoImg = opts.photoBg; return Promise.resolve(opts._photoImg);
    }
    return new Promise(function (done) {
      var img = new Image();
      img.onload = function () { opts._photoImg = img; done(img); };
      img.onerror = function () { done(null); }; // bad photo = plain bg, never a failed render
      img.src = opts.photoBg;
    });
  }
  function drawPhotoBg(ctx) {
    var img = CUR.photoImg;
    if (!img || !img.width) return false;
    var scale = Math.max(W / img.width, H / img.height);
    var dw = img.width * scale, dh = img.height * scale;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.fillStyle = 'rgba(4,10,28,0.62)'; // dark overlay keeps text readable
    ctx.fillRect(0, 0, W, H);
    return true;
  }
  // Cancel support: opts.cancelFlag may be {cancelled:true}, a
  // function returning true, or an AbortSignal-like {aborted:true}.
  function isCancelled(opts) {
    var f = opts && opts.cancelFlag;
    if (!f) return !!(opts && opts.signal && opts.signal.aborted);
    if (typeof f === 'function') return !!f();
    return !!(f.cancelled || f.aborted || (f._fn && f._fn()));
  }
  function cancelledError() {
    var e = new Error('Render cancelled.');
    e.code = 'RENDER_CANCELLED'; e.cancelled = true;
    return e;
  }
  /* Render progress/resume state, kept in memory and exposed as
     Render.lastRenderState. Honest limit: a canvas/WebCodecs encode
     cannot resume across a page refresh — the encoder and its
     samples live only in this page. What IS kept: chunked encode
     with progress, cancel via opts.cancelFlag, and this state
     object so the UI can show exactly where a render stopped. */
  var lastRenderState = {
    kind: null, status: 'idle', progress: 0, stage: '', format: null,
    aspect: '9:16', totalSecs: 0, count: 0, startedAt: 0, updatedAt: 0,
    error: null, canResume: false,
    resumeNote: 'Encode state is in-memory only; a refresh loses the render (no true resume for canvas encode).'
  };
  var currentCancelFlag = null;
  function beginRenderState(kind, opts, totalSecs, count) {
    lastRenderState.kind = kind;
    lastRenderState.status = 'rendering';
    lastRenderState.progress = 0;
    lastRenderState.stage = 'starting';
    lastRenderState.format = (opts && opts.format) || 'classic';
    lastRenderState.aspect = (opts && opts.aspect) || '9:16';
    lastRenderState.totalSecs = totalSecs || 0;
    lastRenderState.count = count || 0;
    lastRenderState.startedAt = Date.now();
    lastRenderState.updatedAt = Date.now();
    lastRenderState.error = null;
    if (opts && opts.cancelFlag && typeof opts.cancelFlag === 'object') {
      currentCancelFlag = opts.cancelFlag;
    } else {
      currentCancelFlag = { cancelled: false, _fn: (opts && opts.cancelFlag) || null };
      if (opts) opts.cancelFlag = currentCancelFlag;
    }
  }
  function updateRenderState(progress, stage, status) {
    if (progress != null) lastRenderState.progress = progress;
    if (stage) lastRenderState.stage = stage;
    if (status) lastRenderState.status = status;
    lastRenderState.updatedAt = Date.now();
  }
  function reportProgress(opts, fraction, text) {
    updateRenderState(fraction, text);
    if (opts && opts.onProgress) opts.onProgress(fraction, text);
  }
  function optRadius(tpl, def) {
    var v = tpl && tpl.fixedOptStyle;
    if (v === 'pill' || v === 'chip') return 999;
    if (v === 'list' || v === 'bar') return 10;
    if (v === 'diamond') return 6;
    if (v === 'circle') return 999;
    return def;
  }
  // Badge shape variant for fixed looks: circle by default, diamond
  // or rounded-square when the Design Studio option style asks.
  function badgePath(ctx, tpl, cx, cy, r) {
    var v = tpl && tpl.fixedOptStyle;
    ctx.beginPath();
    if (v === 'diamond') {
      ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath();
    } else if (v === 'tile' || v === 'card' || v === 'list' || v === 'bar') {
      roundRect(ctx, cx - r, cy - r, r * 2, r * 2, Math.round(r * 0.35));
    } else {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
  }

  // Template fields (web model): bg/bg2 (background gradient),
  // card (question banner fill), ink (question text), optInk (option
  // text — the app keeps questionText and optionText separate),
  // muted (top bar / footer), accent (letter circle), accentInk,
  // optionBg / optionBorder, correct (reveal fill — always FAST_GREEN
  // #2FBF71 on the web, the app's standing correct colour), wrong,
  // bar (progress bar), layout ('stack'|'grid'|'row'),
  // qStyle ('bar'|'pill'|'bubble'|'card'|'ribbon'|'diamond'|'plain'|'frame'),
  // optStyle ('bar'|'pill'|'card'|'tile'|'diamond'|'list'|'chip'|'circle'),
  // timerStyle ('bar'|'ring'|'number'), bgStyle ('gradient'|'flat'|'radial'|
  // 'dots'|'stripes'|'split'|'waves'|'sunset'), look (null, or a fixed
  // look name: 'bubble'|'kbc'|'comic'|'photocards'|'centred'|'ringtimer'|
  // 'top100').
  // bg2 omitted = derived with darker(bg, 0.82), the way the app's
  // renderer derives a preset's gradient bottom.
  var TEMPLATES = {
    'Default': {
      bg: '#f2f4f9', bg2: '#e3e8f2', card: '#ffffff', ink: '#182452',
      optInk: '#182452',
      muted: '#68738f', accent: '#0f6e47', accentInk: '#ffffff',
      optionBg: '#f2f4f9', optionBorder: '#c9d1e2', correct: '#0f6e47',
      wrong: '#9aa5bd', bar: '#1b2a5e',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Dark': {
      bg: '#141a29', bg2: '#1c2438', card: '#1c2438', ink: '#e9edf8',
      optInk: '#e9edf8',
      muted: '#9aa5bd', accent: '#1a8a5c', accentInk: '#ffffff',
      optionBg: '#141a29', optionBorder: '#2c3650', correct: '#1a8a5c',
      wrong: '#5b657f', bar: '#aebdf0',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Green': {
      bg: '#e9f5ee', bg2: '#d3eadd', card: '#ffffff', ink: '#123524',
      optInk: '#123524',
      muted: '#4c6b5a', accent: '#0f6e47', accentInk: '#ffffff',
      optionBg: '#eef7f1', optionBorder: '#b7d8c4', correct: '#0f6e47',
      wrong: '#9aa5bd', bar: '#0f6e47',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    // ---- App built-in presets (QuizTemplate.PRESETS, exact colours) ----
    'QuizBlitz Red': {
      bg: '#1E8AE0', card: '#E62117', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#BFE0F7', accent: '#E62117', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFC400',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'bar', bgStyle: 'gradient', look: null
    },
    'Sunburst Cyan': {
      bg: '#00B4D8', card: '#FF8500', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#C2ECF5', accent: '#0077B6', accentInk: '#FFFFFF',
      optionBg: '#FFD60A', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFC400',
      layout: 'grid', qStyle: 'pill', optStyle: 'pill', timerStyle: 'bar', bgStyle: 'sunset', look: null
    },
    'Purple Pop': {
      bg: '#7B2FBE', card: '#FFC400', ink: '#1A2B4A', optInk: '#1A2B4A',
      muted: '#E3C9F5', accent: '#7B2FBE', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FF8500',
      layout: 'stack', qStyle: 'bubble', optStyle: 'card', timerStyle: 'ring', bgStyle: 'radial', look: null
    },
    'Jungle Green': {
      bg: '#2FBF71', card: '#FF9D00', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#C8F0DA', accent: '#1E7A46', accentInk: '#FFFFFF',
      optionBg: '#FFF59D', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFC400',
      layout: 'row', qStyle: 'card', optStyle: 'tile', timerStyle: 'bar', bgStyle: 'waves', look: null
    },
    'Midnight Gold': {
      bg: '#16265C', card: '#FFB020', ink: '#16265C', optInk: '#1A2B4A',
      muted: '#AEBDF0', accent: '#16265C', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFB020',
      layout: 'stack', qStyle: 'ribbon', optStyle: 'diamond', timerStyle: 'ring', bgStyle: 'dots', look: null
    },
    'Dark Neon': {
      bg: '#0F172A', bg2: '#0F172A', card: '#1E293B', ink: '#FFFFFF', optInk: '#FFFFFF',
      muted: '#94A3B8', accent: '#22D3EE', accentInk: '#0F172A',
      optionBg: '#334155', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#5b657f', bar: '#22D3EE',
      layout: 'grid', qStyle: 'frame', optStyle: 'list', timerStyle: 'bar', bgStyle: 'flat', look: null
    },
    // Named 'Green — App preset' because the web already has a
    // 'Green' template (kept unchanged) — same app colours.
    'Green — App preset': {
      bg: '#065F46', card: '#FFFFFF', ink: '#065F46', optInk: '#1A2B4A',
      muted: '#A7F3D0', accent: '#16A34A', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#16A34A',
      layout: 'stack', qStyle: 'diamond', optStyle: 'chip', timerStyle: 'ring', bgStyle: 'stripes', look: null
    },
    'Sunset Red': {
      bg: '#DC2626', card: '#7F1D1D', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#FECACA', accent: '#DC2626', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FACC15',
      layout: 'row', qStyle: 'plain', optStyle: 'circle', timerStyle: 'bar', bgStyle: 'split', look: null
    },
    // JV Purple: the app's JV Quiz colour preset (not a separate
    // template there — ported here as a full template so it is pickable).
    'JV Purple': {
      bg: '#6B4E8E', card: '#4A2E6E', ink: '#FFFFFF', optInk: '#141414',
      muted: '#D8C9EC', accent: '#DC2828', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFC400',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'bar', bgStyle: 'gradient', look: null
    },
    // ---- App fast palettes (QuizSlide.FAST_PALETTES, exact colours;
    // the app rotates one per question — here each is a pickable template) ----
    'Ocean Blue': {
      bg: '#1E8AE0', bg2: '#0F63C0', card: '#FF9D00', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#BFE0F7', accent: '#7B2FBE', accentInk: '#FFFFFF',
      optionBg: '#FFC400', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFC46B',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Royal Violet': {
      bg: '#8E24AA', bg2: '#5E1485', card: '#E91E63', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#E9B8DC', accent: '#1A237E', accentInk: '#FFFFFF',
      optionBg: '#FFE082', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#F48FB1',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Emerald Teal': {
      bg: '#00897B', bg2: '#00695C', card: '#F57C00', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#B2DFDB', accent: '#4A148C', accentInk: '#FFFFFF',
      optionBg: '#FFF59D', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFCC80',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Crimson Blaze': {
      bg: '#D32F2F', bg2: '#8E1616', card: '#F4511E', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#FFCDD2', accent: '#004D40', accentInk: '#FFFFFF',
      optionBg: '#C8E6C9', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FFAB91',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Indigo Night': {
      bg: '#3949AB', bg2: '#1A237E', card: '#7E57C2', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#C5CAE9', accent: '#B71C1C', accentInk: '#FFFFFF',
      optionBg: '#B3E5FC', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#B39DDB',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    'Amber Dusk': {
      bg: '#F57F17', bg2: '#E65100', card: '#7B1FA2', ink: '#FFFFFF', optInk: '#1A2B4A',
      muted: '#FFE0B2', accent: '#00695C', accentInk: '#FFFFFF',
      optionBg: '#E1BEE7', optionBorder: 'transparent', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#CE93D8',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: null
    },
    // ---- App fixed looks (TemplateLayout BUBBLE / KBC / COMIC_POP /
    // PHOTO_CARDS — their colours are fixed in the app, not templated) ----
    'Bubble Circles': {
      bg: '#EAF2FB', bg2: '#DCE8F7', card: '#FFFFFF', ink: '#1A2B4A', optInk: '#1A2B4A',
      muted: '#68738f', accent: '#FB7185', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: '#c9d1e2', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#FB7185',
      layout: 'grid', qStyle: 'bubble', optStyle: 'circle', timerStyle: 'bar', bgStyle: 'gradient', look: 'bubble'
    },
    'KBC Diamond': {
      bg: '#1E3A5F', bg2: '#050810', card: '#FBBF24', ink: '#0B1E3A', optInk: '#FFFFFF',
      muted: '#9aa5bd', accent: '#FBBF24', accentInk: '#0B1E3A',
      optionBg: '#0B1E3A', optionBorder: '#FBBF24', correct: '#2FBF71',
      wrong: '#5b657f', bar: '#FBBF24',
      layout: 'stack', qStyle: 'diamond', optStyle: 'diamond', timerStyle: 'bar', bgStyle: 'gradient', look: 'kbc'
    },
    'Comic Pop': {
      bg: '#FACC15', bg2: '#EAB308', card: '#FFFFFF', ink: '#1A2B4A', optInk: '#1A2B4A',
      muted: '#5b4a00', accent: '#EF4444', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: '#000000', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#000000',
      layout: 'grid', qStyle: 'bubble', optStyle: 'card', timerStyle: 'bar', bgStyle: 'flat', look: 'comic'
    },
    'Photo Cards': {
      bg: '#FEF3C7', bg2: '#FDE68A', card: '#FFFFFF', ink: '#1A2B4A', optInk: '#1A2B4A',
      muted: '#78716c', accent: '#16A34A', accentInk: '#FFFFFF',
      optionBg: '#FFFFFF', optionBorder: '#d6c9a8', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#16A34A',
      layout: 'grid', qStyle: 'plain', optStyle: 'card', timerStyle: 'bar', bgStyle: 'gradient', look: 'photocards'
    },
    // ---- App layouts CENTRED_CARD / RING_TIMER (ported as templates
    // on the Default-like light theme — the app draws them on the
    // template's own background) ----
    'Centred Card': {
      bg: '#f2f4f9', bg2: '#e3e8f2', card: '#ffffff', ink: '#182452', optInk: '#182452',
      muted: '#68738f', accent: '#0f6e47', accentInk: '#ffffff',
      optionBg: '#f2f4f9', optionBorder: '#c9d1e2', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#1b2a5e',
      layout: 'grid', qStyle: 'card', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: 'centred'
    },
    'Timer Ring': {
      bg: '#f2f4f9', bg2: '#e3e8f2', card: '#ffffff', ink: '#182452', optInk: '#182452',
      muted: '#68738f', accent: '#0f6e47', accentInk: '#ffffff',
      optionBg: '#f2f4f9', optionBorder: '#c9d1e2', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#1b2a5e',
      layout: 'grid', qStyle: 'bar', optStyle: 'bar', timerStyle: 'ring', bgStyle: 'gradient', look: 'ringtimer'
    },
    // ---- Top 100 long-list MCQ (ADDENDUM-WEB-TEMPLATE-TOP100-MCQ,
    // 2026-12-10; format of the owner's "Top 100 Most Repeated
    // Pakistan Study Questions" video — format only, NOT its
    // questions/content). Exam-prep look: deep navy, gold counter
    // pill, white question card, stacked options. The structure is
    // what makes it different from the other quiz templates: a
    // full-width header bar with the EDITABLE video title, a "Q n/100"
    // counter pill, and a long-list progress bar — built for 50–100
    // questions in one video. Answer reveal is the same FAST_GREEN
    // correct highlight as every other template.
    'Top 100': {
      bg: '#0b1e3a', bg2: '#071426', card: '#ffffff', ink: '#0b1e3a', optInk: '#0b1e3a',
      muted: '#9db4d0', accent: '#f0b428', accentInk: '#0b1e3a',
      optionBg: '#f2f6fb', optionBorder: '#c9d6e6', correct: '#2FBF71',
      wrong: '#9aa5bd', bar: '#f0b428',
      layout: 'stack', qStyle: 'bar', optStyle: 'bar', timerStyle: 'bar', bgStyle: 'gradient', look: 'top100'
    },
    // Money Quiz channel look (owner 2026-12-23): navy glass question
    // card, gold QUESTION pill, attractive 2x2 coloured option cards
    // (A blue, B purple, C amber, D pink) with round letter badges,
    // gradient + shadow; correct turns green with a check, rest dim.
    // Same design as the approved sample, drawn by the web renderer so
    // voice and picture share one clock (sync by construction).
    'Money Quiz': {
      bg: '#122a60', bg2: '#07122c', card: '#173069', ink: '#ffffff',
      optInk: '#141c36',
      muted: '#c9d4f5', accent: '#f5b731', accentInk: '#1e1804',
      optionBg: '#ffffff', optionBorder: 'transparent', correct: '#22c55e',
      wrong: '#5b6b96', bar: '#22c55e',
      layout: 'grid', qStyle: 'card', optStyle: 'card', timerStyle: 'ring', bgStyle: 'gradient', look: 'moneyquiz'
    }
  };

  // Colour helpers: the app derives a preset's gradient bottom with
  // darker() (x0.82) from the top colour — same here for templates
  // that omit bg2.
  function hexRgb(hex) {
    var h = String(hex || '#000000').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    return {
      r: parseInt(h.substr(0, 2), 16) || 0,
      g: parseInt(h.substr(2, 2), 16) || 0,
      b: parseInt(h.substr(4, 2), 16) || 0
    };
  }

  function isLightColour(hex) {
    var rgb = hexRgb(hex);
    return (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) > 170;
  }
  function rgbHex(r, g, b) {
    function c(v) { var s = Math.max(0, Math.min(255, Math.round(v))).toString(16); return s.length < 2 ? '0' + s : s; }
    return '#' + c(r) + c(g) + c(b);
  }
  function darker(hex, f) {
    var c = hexRgb(hex);
    return rgbHex(c.r * f, c.g * f, c.b * f);
  }
  function lighter(hex, f) {
    var c = hexRgb(hex);
    return rgbHex(c.r + (255 - c.r) * f, c.g + (255 - c.g) * f, c.b + (255 - c.b) * f);
  }
  function luminance(hex) {
    var c = hexRgb(hex);
    return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  }
  Object.keys(TEMPLATES).forEach(function (name) {
    var t = TEMPLATES[name];
    if (!t.bg2) t.bg2 = darker(t.bg, 0.82);
    if (t.optInk === undefined) t.optInk = t.ink;
  });

  var LETTERS = ['A', 'B', 'C', 'D'];

  // Design Studio overrides (owner mock v5, applied 2026-12-24):
  // background colour, option style and timer style chosen in the
  // Design Studio merge over the picked template. Fixed-look
  // templates (Money Quiz, KBC, ...) keep their own option style.
  function template(name, design, opts) {
    var base = TEMPLATES[name] || TEMPLATES['Default'];
    design = design || {};
    var optStyle = (opts && opts.optionStyle) || design.optStyle || design.optionStyle || '';
    var timerStyle = (opts && opts.timerStyle) || design.timerStyle || '';
    if (!design.bg && !optStyle && !timerStyle) return base;
    var t = Object.assign({}, base);
    if (design.bg) { t.bg = design.bg; t.bg2 = darker(design.bg, 0.82); }
    if (timerStyle) { t.timerStyle = timerStyle; t.timerExplicit = true; }
    if (optStyle && base.look) {
      // Fixed look: keep its layout, but honour the chosen option
      // style as a corner/badge variant (see optRadius/badgePath and
      // the Money Quiz look) instead of ignoring it entirely.
      t.fixedOptStyle = optStyle === '2x2' ? 'card' : optStyle;
    }
    if (optStyle && !base.look) {
      design = Object.assign({}, design, { optStyle: optStyle });
      // Design Studio option styles (mock applied 2026-12-24):
      // 2x2/Card/Tile/Chip/Circle/Diamond read as a 2x2 grid,
      // Bar/Pill/List as one column — same as the approved mock.
      if (design.optStyle === '2x2') { t.layout = 'grid'; t.optStyle = 'card'; }
      else if (['card', 'tile', 'chip', 'circle', 'diamond'].indexOf(design.optStyle) >= 0) {
        t.layout = 'grid'; t.optStyle = design.optStyle;
      } else { t.layout = 'stack'; t.optStyle = design.optStyle; }
    }
    return t;
  }

  function templateNames() { return Object.keys(TEMPLATES); }

  // Design Studio categories (approved mock 2026-12-24):
  // Dark 9, Bright 11, Light 6 — kul 26 templates.
  var TEMPLATE_CATS = {
    'Default': 'light', 'Dark': 'dark', 'Green': 'light',
    'QuizBlitz Red': 'bright', 'Sunburst Cyan': 'bright',
    'Purple Pop': 'bright', 'Jungle Green': 'bright',
    'Midnight Gold': 'dark', 'Dark Neon': 'dark',
    'Green — App preset': 'dark', 'Sunset Red': 'bright',
    'JV Purple': 'dark', 'Ocean Blue': 'bright',
    'Royal Violet': 'bright', 'Emerald Teal': 'bright',
    'Crimson Blaze': 'bright', 'Indigo Night': 'dark',
    'Amber Dusk': 'bright', 'Bubble Circles': 'light',
    'KBC Diamond': 'dark', 'Comic Pop': 'bright',
    'Photo Cards': 'light', 'Centred Card': 'light',
    'Timer Ring': 'light', 'Top 100': 'dark', 'Money Quiz': 'dark'
  };
  // Colours only, for the Design Studio CSS mini tiles — drawing
  // these needs no canvas, which is what stops the hang (pehle har
  // template ki 1080x1920 canvas image banti thi).
  function templateMeta() {
    return Object.keys(TEMPLATES).map(function (name) {
      var t = TEMPLATES[name];
      return {
        name: name, bg: t.bg, bg2: t.bg2, card: t.card,
        accent: t.accent, cat: TEMPLATE_CATS[name] || 'bright',
        look: t.look || null
      };
    });
  }

  /* ---------- text helpers ---------- */

  function wrapText(ctx, text, maxWidth) {
    var words = String(text == null ? '' : text).split(/\s+/).filter(Boolean);
    // Akela lamba lafz (URL/formula) bhi line ke andar toote.
    var splitWords = [];
    words.forEach(function (word) {
      while (word.length > 1 && ctx.measureText(word).width > maxWidth) {
        var cut = word.length - 1;
        while (cut > 1 && ctx.measureText(word.slice(0, cut)).width > maxWidth) cut--;
        splitWords.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      splitWords.push(word);
    });
    words = splitWords;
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

  /* Text fit (owner 2026-12-24): text kam ho ya zyada, Urdu ho ya
     English, box se bahir na nikle aur kata bhi na ho. Font khud
     chhota hota hai jab tak tamam lines box ke andar na aa jayen.
     Nastaliq ki asal oonchai font size se dugni se zyada hai
     (naap: 54px par oopar 125px, neeche 23px), is liye Urdu ke
     liye oopar/neeche ki jagah aur line-height alag rakhi hai. */
  function textUrdu(text) { return isUrdu() || hasArabic(text); }
  function fontFor(text, weight, size) {
    return weight + ' ' + size + 'px ' +
      (textUrdu(text) ? URDU_FONT : 'system-ui, sans-serif');
  }
  function fitLines(ctx, text, maxW, maxH, baseSize, weight, minSize) {
    var ur = textUrdu(text);
    var min = minSize || 20;
    var fit = null;
    for (var size = baseSize; size >= min; size -= 2) {
      ctx.font = fontFor(text, weight, size);
      var lines = wrapText(ctx, text, Math.max(40, maxW));
      // PDMS Jauhar naap (54px par asc 56, desc 12): Noto Nastaliq
      // se bohat kam oonchai, is liye purani 2.05 wali jagah se text
      // ghair-zaroori chhota ho jata tha. Margin ke sath ye naap hai.
      var lh = Math.round(size * (ur ? 1.7 : 1.24));
      var asc = size * (ur ? 1.3 : 0.82);
      var desc = size * (ur ? 0.42 : 0.28);
      var height = asc + desc + Math.max(0, lines.length - 1) * lh;
      fit = { size: size, lines: lines, lh: lh, asc: asc, desc: desc,
              height: height, urdu: ur, weight: weight };
      if (height <= maxH) break;
    }
    ctx.font = fontFor(text, weight, fit.size);
    return fit;
  }
  // Lines ko cy (darmiyan) par rakho; textAlign pehle se set ho.
  function drawFit(ctx, fit, x, cy) {
    var first = cy - fit.height / 2 + fit.asc;
    fit.lines.forEach(function (line, i) {
      ctx.fillText(line, x, first + i * fit.lh);
    });
    return cy + fit.height / 2;
  }
  // Lines ko top se shuru karo, neeche ka kinara wapas do.
  function drawFitTop(ctx, fit, x, top) {
    fit.lines.forEach(function (line, i) {
      ctx.fillText(line, x, top + fit.asc + i * fit.lh);
    });
    return top + fit.height;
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

  /* ---------- Money Quiz channel intro + logo (owner 2026-12-23) ----------
     Style 3 "Clean Corporate Chart" chosen by owner: rising chart bars
     + arrow, MONEY QUIZ name letter by letter, USA tagline. Plays at
     the start of EVERY rendered video (quiz + finance); the logo pill
     stays on every quiz frame so the channel name is always visible.
     Content is USA-only, so the tagline is credit/debt/budgeting. */
  var INTRO_SECS = 3.6;
  function clamp01(x) { return Math.max(0, Math.min(1, x)); }
  function easeOut(x) { x = clamp01(x); return 1 - Math.pow(1 - x, 3); }
  function backOut(x) {
    x = clamp01(x); var c = 1.70158;
    return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
  }
  function drawChannelLogo(ctx, cx, y) {
    ctx.save();
    var word = channelName();
    var size = 40;
    ctx.font = fontStr(800, size);
    while (size > 22 && ctx.measureText(word).width > W - 320) {
      size -= 2; ctx.font = fontStr(800, size);
    }
    var tw = ctx.measureText(word).width;
    var w = 150 + tw + 34, h = 78, x = cx - w / 2;
    ctx.fillStyle = 'rgba(8,20,48,0.88)';
    roundRect(ctx, x, y, w, h, h / 2); ctx.fill();
    ctx.strokeStyle = '#f5b731'; ctx.lineWidth = 3;
    roundRect(ctx, x, y, w, h, h / 2); ctx.stroke();
    var cols = ['#f5b731', '#22c55e', '#93c5fd'], hs = [20, 34, 50];
    for (var i = 0; i < 3; i++) {
      ctx.fillStyle = cols[i];
      roundRect(ctx, x + 30 + i * 26, y + h - 16 - hs[i], 18, hs[i], 5); ctx.fill();
    }
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(x + 112, y + 30); ctx.lineTo(x + 132, y + 16); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(x + 132, y + 16); ctx.lineTo(x + 116, y + 17); ctx.lineTo(x + 125, y + 31); ctx.closePath(); ctx.fill();
    ctx.textBaseline = 'middle';
    if (hasArabic(word)) {
      // Urdu joins its letters: draw the whole word, never per-letter.
      ctx.direction = 'rtl'; ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff';
      ctx.fillText(word, x + 150, y + h / 2 + 2);
    } else {
      ctx.textAlign = 'left';
      var tx = x + 150, split = word.lastIndexOf(' ') + 1;
      for (var j = 0; j < word.length; j++) {
        ctx.fillStyle = split > 0 && j >= split ? '#f5b731' : '#ffffff';
        ctx.fillText(word[j], tx, y + h / 2 + 2);
        tx += ctx.measureText(word[j]).width;
      }
    }
    ctx.restore();
  }
  function drawIntroFrame(ctx, t, tagline) {
    // tagline may be a string (old callers) or an opts object.
    if (tagline && typeof tagline === 'object') setCur(tagline);
    else if (tagline) CUR.tagline = tagline;
    var wide = isWide();
    var cyMid = wide ? H / 2 : 860;           // chart baseline
    var nameY = wide ? H / 2 + 170 : 1030;
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#14326e'); grad.addColorStop(1, '#0a3a34');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    drawPhotoBg(ctx);
    var glow = ctx.createRadialGradient(W / 2, cyMid - 240, 60, W / 2, cyMid - 240, 780);
    glow.addColorStop(0, 'rgba(56,110,220,0.55)'); glow.addColorStop(1, 'rgba(56,110,220,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, Math.min(H, cyMid + 540));
    var heights = wide ? [110, 185, 275] : [150, 255, 380];
    var cols = ['#f5b731', '#22c55e', '#93c5fd'], baseY = cyMid;
    for (var i = 0; i < 3; i++) {
      var pr = easeOut((t - i * 0.18) / 0.9);
      var bh = Math.max(12, heights[i] * pr), bx = W / 2 - 190 + i * 142;
      ctx.fillStyle = cols[i];
      roundRect(ctx, bx, baseY - bh, 94, bh, 16); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(W / 2 - 245, baseY + 6); ctx.lineTo(W / 2 + 275, baseY + 6); ctx.stroke();
    var ap = easeOut((t - 0.85) / 0.7);
    if (ap > 0) {
      var x0 = W / 2 - 220, y0 = baseY - 70, x1 = x0 + 490 * ap, y1 = y0 - (wide ? 215 : 300) * ap;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 12; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      if (ap > 0.85) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - 56, y1 + 4); ctx.lineTo(x1 - 14, y1 + 50); ctx.closePath(); ctx.fill();
      }
    }
    // Channel name. Urdu is drawn whole (letters join); Latin names
    // keep the letter-by-letter rise, sized to fit the canvas.
    var word = channelName();
    var size = wide ? 96 : 118;
    ctx.font = fontStr(800, size);
    while (size > 40 && ctx.measureText(word).width + word.length * 8 > W - 120) {
      size -= 6; ctx.font = fontStr(800, size);
    }
    ctx.textBaseline = 'alphabetic';
    if (hasArabic(word)) {
      var np = backOut((t - 1.0) / 0.7);
      if (np > 0.01) {
        ctx.save(); ctx.direction = 'rtl'; ctx.textAlign = 'center';
        ctx.globalAlpha = clamp01(np); ctx.fillStyle = '#ffffff';
        ctx.fillText(word, W / 2, nameY + (1 - np) * 70);
        ctx.restore();
      }
    } else {
      ctx.textAlign = 'left';
      var total = 0, widths = [], split = word.lastIndexOf(' ') + 1;
      for (var k = 0; k < word.length; k++) { widths.push(ctx.measureText(word[k]).width + 8); total += widths[k]; }
      var x = (W - total) / 2;
      for (var m = 0; m < word.length; m++) {
        var lp = backOut((t - 1.0 - m * 0.07) / 0.55);
        if (lp > 0.01) {
          ctx.globalAlpha = clamp01(lp);
          ctx.fillStyle = split > 0 && m >= split ? '#f5b731' : '#ffffff';
          ctx.fillText(word[m], x, nameY + (1 - lp) * 70);
          ctx.globalAlpha = 1;
        }
        x += widths[m];
      }
    }
    var tp = easeOut((t - 1.9) / 0.7);
    if (tp > 0) {
      var lw = Math.min(700, W - 240) * easeOut((t - 1.65) / 0.8);
      ctx.fillStyle = 'rgba(34,197,94,' + (0.9 * tp) + ')';
      roundRect(ctx, W / 2 - lw / 2, nameY + 48, lw, 8, 4); ctx.fill();
      ctx.save();
      ctx.globalAlpha = tp; ctx.fillStyle = '#c9d4f5';
      ctx.font = fontStr(700, 42); ctx.textAlign = 'center';
      if (isUrdu()) ctx.direction = 'rtl';
      ctx.fillText(channelTagline(), W / 2, nameY + 130 + (1 - tp) * 24);
      ctx.restore();
    }
    var sp = clamp01((t - 2.3) / 1.1);
    if (sp > 0 && sp < 1) {
      var sx = -500 + (W + 700) * sp;
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.beginPath();
      ctx.moveTo(sx, 0); ctx.lineTo(sx + 260, 0); ctx.lineTo(sx + 40, H); ctx.lineTo(sx - 220, H);
      ctx.closePath(); ctx.fill();
    }
  }

  /* ---------- one frame ---------- */

  // phase: 'question' | 'countdown' | 'answer'
  // state: { question, index, total, topic, title, countdownLeft, countdownTotal }
  // (title is the Top 100 header-bar title; other looks ignore it)

  function hexagonPath(ctx, x, y, w, h, cut) {
    ctx.beginPath();
    ctx.moveTo(x + cut, y);
    ctx.lineTo(x + w - cut, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w - cut, y + h);
    ctx.lineTo(x + cut, y + h);
    ctx.lineTo(x, y + h / 2);
    ctx.closePath();
  }

  // White speech bubble: rounded rect + a tail triangle at the bottom.
  function speechBubble(ctx, x, y, w, h, r, tailX) {
    roundRect(ctx, x, y, w, h, r);
    ctx.moveTo(tailX - 26, y + h - 4);
    ctx.lineTo(tailX + 26, y + h - 4);
    ctx.lineTo(tailX, y + h + 34);
    ctx.closePath();
  }

  function halftoneDots(ctx, colour, spacing, radius) {
    ctx.fillStyle = colour;
    for (var yy = spacing / 2; yy < H; yy += spacing) {
      for (var xx = spacing / 2; xx < W; xx += spacing) {
        ctx.beginPath();
        ctx.arc(xx, yy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawBackground(ctx, tpl) {
    if (drawPhotoBg(ctx)) return;
    var grad;
    switch (tpl.bgStyle || 'gradient') {
      case 'flat':
        ctx.fillStyle = tpl.bg;
        ctx.fillRect(0, 0, W, H);
        break;
      case 'radial':
        grad = ctx.createRadialGradient(W / 2, H * 0.32, 60, W / 2, H * 0.32, H * 0.72);
        grad.addColorStop(0, lighter(tpl.bg, 0.3));
        grad.addColorStop(1, tpl.bg);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        break;
      case 'dots':
        ctx.fillStyle = tpl.bg;
        ctx.fillRect(0, 0, W, H);
        halftoneDots(ctx, luminance(tpl.bg) > 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)', 90, 7);
        break;
      case 'stripes': {
        ctx.fillStyle = tpl.bg;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = tpl.bg2;
        for (var sx = -H; sx < W; sx += 120) {
          ctx.beginPath();
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx + 60, 0);
          ctx.lineTo(sx + 60 + H, H);
          ctx.lineTo(sx + H, H);
          ctx.closePath();
          ctx.fill();
        }
        break;
      }
      case 'split':
        ctx.fillStyle = tpl.bg;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = tpl.bg2;
        ctx.beginPath();
        ctx.moveTo(0, H);
        ctx.lineTo(W, 0);
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
        break;
      case 'waves': {
        ctx.fillStyle = tpl.bg;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = tpl.bg2;
        ctx.globalAlpha = 0.55;
        for (var k = 0; k < 3; k++) {
          var wy = 480 + k * 380;
          ctx.beginPath();
          ctx.moveTo(0, wy);
          for (var wx = 0; wx <= W; wx += 135) {
            ctx.quadraticCurveTo(wx + 67, wy - 70, wx + 135, wy);
          }
          ctx.lineTo(W, wy + 130);
          ctx.lineTo(0, wy + 130);
          ctx.closePath();
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        break;
      }
      case 'sunset':
        grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, tpl.bg);
        grad.addColorStop(1, tpl.bg2);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        grad = ctx.createRadialGradient(W / 2, 0, 0, W / 2, 0, 950);
        grad.addColorStop(0, 'rgba(255,180,80,0.4)');
        grad.addColorStop(1, 'rgba(255,180,80,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        break;
      default: // gradient
        grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, tpl.bg);
        grad.addColorStop(1, tpl.bg2);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        break;
    }
  }

  function drawTopBar(ctx, tpl, state) {
    var y = isWide() ? 64 : 96;
    ctx.fillStyle = tpl.muted;
    ctx.textBaseline = 'alphabetic';
    // Logo pill darmiyan mein hai; topic/count us ke neeche na jayen,
    // font khud chhota ho jaye (screenshot: Class 9 Chemistry logo
    // ke neeche chala gaya tha).
    var sideMax = isWide() ? 620 : 250;
    function fitSide(text, weight) {
      var size = isWide() ? 30 : 34;
      ctx.font = fontStr(weight, size);
      while (size > 19 && ctx.measureText(text).width > sideMax) {
        size -= 2; ctx.font = fontStr(weight, size);
      }
      var shown = text;
      while (shown.length > 4 && ctx.measureText(shown).width > sideMax) {
        shown = shown.slice(0, -1);
      }
      return shown;
    }
    ctx.save();
    if (isUrdu()) {
      ctx.direction = 'rtl'; ctx.textAlign = 'right';
      ctx.fillText(fitSide(state.topic || channelName(), 600), W - 64, y);
      ctx.textAlign = 'left'; ctx.direction = 'rtl';
      ctx.fillText(fitSide('\u0633\u0648\u0627\u0644 ' + (state.index + 1) + ' / ' + state.total, 600), 64, y);
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(fitSide(state.topic || 'Exam Quiz', 600), 64, y);
      ctx.textAlign = 'right';
      ctx.fillText(fitSide('Question ' + (state.index + 1) + ' of ' + state.total, 600), W - 64, y);
    }
    ctx.restore();
  }

  function drawProgress(ctx, tpl, state) {
    var y = isWide() ? 84 : 128;
    ctx.fillStyle = tpl.optionBorder;
    roundRect(ctx, 64, y, W - 128, 12, 6);
    ctx.fill();
    ctx.fillStyle = tpl.bar;
    var frac = (state.index + (state.phase === 'answer' ? 1 : 0)) / state.total;
    if (isUrdu()) roundRect(ctx, W - 64 - (W - 128) * frac, y, (W - 128) * frac, 12, 6);
    else roundRect(ctx, 64, y, (W - 128) * frac, 12, 6);
    ctx.fill();
  }

  // Draws the question per tpl.qStyle. Returns the bottom Y of the
  // question area. cardX/cardW are the shared content column.
  function drawQuestion(ctx, tpl, state) {
    var q = state.question;
    var cardX = 56, cardW = W - 112;
    var wide = isWide();
    var style = tpl.qStyle || 'bar';
    // Pill/ribbon/diamond ke kinare tang hain, text wahan se door rakho.
    var textW = cardW - ((style === 'pill' || style === 'ribbon' || style === 'diamond') ? 210 : 96);
    var fit = fitLines(ctx, q.question, textW, wide ? 250 : 460,
      wide ? 48 : 62, 700, 26);
    var pad = wide ? 26 : 34;
    var cardY = wide ? 120 : 190;
    var cardH = fit.height + pad * 2;
    var cy = cardY + cardH / 2;
    ctx.direction = isRtl() ? 'rtl' : 'ltr';
    ctx.textAlign = isRtl() ? 'right' : 'left';
    ctx.textBaseline = 'alphabetic';
    var textX = isRtl() ? cardX + cardW - 48 : cardX + 48;
    switch (style) {
      case 'pill':
        ctx.fillStyle = tpl.card;
        roundRect(ctx, cardX, cardY, cardW, cardH, Math.min(cardH / 2, 90));
        ctx.fill();
        ctx.fillStyle = tpl.ink;
        ctx.textAlign = 'center';
        drawFit(ctx, fit, W / 2, cy);
        ctx.textAlign = isRtl() ? 'right' : 'left';
        return cardY + cardH;
      case 'bubble':
        ctx.fillStyle = '#ffffff';
        speechBubble(ctx, cardX, cardY, cardW, cardH, 36, isRtl() ? cardX + cardW - 180 : cardX + 180);
        ctx.fill();
        ctx.fillStyle = tpl.ink;
        drawFit(ctx, fit, textX, cy);
        return cardY + cardH + 34;
      case 'card':
        ctx.fillStyle = tpl.card;
        ctx.shadowColor = 'rgba(24,36,82,0.18)';
        ctx.shadowBlur = 30;
        ctx.shadowOffsetY = 8;
        roundRect(ctx, cardX, cardY, cardW, cardH + 14, 36);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = tpl.accent;
        ctx.fillRect(cardX + 4, cardY + 4, cardW - 8, 14);
        ctx.fillStyle = tpl.ink;
        drawFit(ctx, fit, textX, cy + 7);
        return cardY + cardH + 14;
      case 'ribbon': {
        var darkerCard = darker(tpl.card, 0.7);
        ctx.fillStyle = darkerCard;
        ctx.beginPath();
        ctx.moveTo(cardX, cardY + 26);
        ctx.lineTo(cardX + 44, cardY + 26);
        ctx.lineTo(cardX + 44, cardY + cardH - 26);
        ctx.lineTo(cardX, cardY + cardH);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cardX + cardW, cardY + 26);
        ctx.lineTo(cardX + cardW - 44, cardY + 26);
        ctx.lineTo(cardX + cardW - 44, cardY + cardH - 26);
        ctx.lineTo(cardX + cardW, cardY + cardH);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = tpl.card;
        hexagonPath(ctx, cardX + 22, cardY, cardW - 44, cardH, 44);
        ctx.fill();
        ctx.fillStyle = tpl.ink;
        ctx.textAlign = 'center';
        drawFit(ctx, fit, W / 2, cy);
        ctx.textAlign = isRtl() ? 'right' : 'left';
        return cardY + cardH;
      }
      case 'diamond':
        ctx.fillStyle = tpl.card;
        hexagonPath(ctx, cardX, cardY, cardW, cardH, 48);
        ctx.fill();
        ctx.strokeStyle = tpl.bar;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = tpl.ink;
        ctx.textAlign = 'center';
        drawFit(ctx, fit, W / 2, cy);
        ctx.textAlign = isRtl() ? 'right' : 'left';
        return cardY + cardH;
      case 'plain': {
        ctx.fillStyle = tpl.ink;
        var plainBottom = drawFitTop(ctx, fit, textX, cardY + 10);
        ctx.fillStyle = tpl.accent;
        ctx.fillRect(cardX + 48, plainBottom + 14, 200, 8);
        return plainBottom + 34;
      }
      case 'frame':
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 5;
        roundRect(ctx, cardX, cardY, cardW, cardH, 28);
        ctx.stroke();
        ctx.fillStyle = tpl.ink;
        drawFit(ctx, fit, textX, cy);
        return cardY + cardH;
      default: // bar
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
        drawFit(ctx, fit, textX, cy);
        return cardY + cardH;
    }
  }

  // Option rectangles for the template's layout. TILE and CIRCLE
  // need a 2x2 grid to read, so they force grid whatever the layout
  // says (the app's looks do the same).
  function optionRects(tpl, qBottom, state) {
    var cardX = 56, cardW = W - 112;
    var layout = tpl.layout || 'stack';
    if (tpl.optStyle === 'tile' || tpl.optStyle === 'circle') layout = 'grid';
    var rects = [];
    var i, x, y;
    var topGap = isWide() ? 28 : 48;
    if (layout === 'grid') {
      var gw = (cardW - 28) / 2, gh = isWide() ? 205 : 300, gg = 28;
      for (i = 0; i < 4; i++) {
        x = cardX + (i % 2) * (gw + gg);
        y = qBottom + topGap + Math.floor(i / 2) * (gh + gg);
        rects.push({ x: x, y: y, w: gw, h: gh });
      }
    } else if (layout === 'row') {
      var rw = (cardW - 3 * 20) / 4, rh = isWide() ? 280 : 420;
      for (i = 0; i < 4; i++) {
        x = cardX + i * (rw + 20);
        y = qBottom + topGap;
        rects.push({ x: x, y: y, w: rw, h: rh });
      }
    } else { // stack
      var sh = isWide() ? (tpl.optStyle === 'chip' ? 76 : 94)
                        : (tpl.optStyle === 'chip' ? 110 : 148);
      var sg = isWide() ? 14 : (tpl.optStyle === 'chip' ? 20 : 28);
      // Lambay options hon to box ooncha ho jaye taake font parhne
      // ke qabil rahe (frame ke andar rehte hue).
      if (state && state.question && !isWide()) {
        var probe = document.createElement('canvas').getContext('2d');
        var need = sh;
        (state.question.options || []).forEach(function (opt) {
          var f = fitLines(probe, opt, cardW - 220, 320, 54, 600, 20);
          need = Math.max(need, f.height + 28);
        });
        var avail = (H - 300 - qBottom - topGap - 3 * sg) / 4;
        sh = Math.max(sh, Math.min(need, Math.max(sh, avail)));
      }
      for (i = 0; i < 4; i++) {
        rects.push({ x: cardX, y: qBottom + topGap + i * (sh + sg), w: cardW, h: sh });
      }
    }
    return rects;
  }

  function drawOptions(ctx, tpl, state, qBottom) {
    var q = state.question;
    var rects = optionRects(tpl, qBottom, state);
    var layout = tpl.layout || 'stack';
    if (tpl.optStyle === 'tile' || tpl.optStyle === 'circle') layout = 'grid';
    q.options.forEach(function (opt, i) {
      var r = rects[i];
      if (layout === 'row') drawRowOption(ctx, tpl, state, opt, i, r);
      else drawOption(ctx, tpl, state, opt, i, r);
    });
  }

  // Narrow single-row option: letter badge on top, text below, centred.
  function drawRowOption(ctx, tpl, state, opt, i, r) {
    var q = state.question;
    var isCorrect = LETTERS[i] === q.correct;
    var fill = tpl.optionBg;
    var textColor = tpl.optInk || tpl.ink;
    if (state.phase === 'answer') {
      if (isCorrect) { fill = tpl.correct; textColor = '#ffffff'; }
      else { textColor = tpl.wrong; }
    }
    ctx.fillStyle = fill;
    ctx.strokeStyle = tpl.optionBorder;
    ctx.lineWidth = 3;
    roundRect(ctx, r.x, r.y, r.w, r.h, 28);
    ctx.fill();
    if (tpl.optionBorder && tpl.optionBorder !== 'transparent') ctx.stroke();
    var badgeFill = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
    var badgeText = state.phase === 'answer' && isCorrect ? tpl.correct : (tpl.accentInk || '#ffffff');
    ctx.fillStyle = badgeFill;
    ctx.beginPath();
    ctx.arc(isRtl() ? r.x + r.w - 62 : r.x + r.w / 2, r.y + 62, 40, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = badgeText;
    ctx.font = fontStr(800, 48);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letterFor(i), isRtl() ? r.x + r.w - 62 : r.x + r.w / 2, r.y + 64);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    if (textUrdu(opt)) ctx.direction = 'rtl';
    var rowFit = fitLines(ctx, opt, r.w - 36, r.h - 140, 44, 600, 20);
    drawFit(ctx, rowFit, r.x + r.w / 2, r.y + 118 + (r.h - 118) / 2);
    ctx.direction = 'ltr';
  }

  function drawOption(ctx, tpl, state, opt, i, r) {
    var q = state.question;
    var isCorrect = LETTERS[i] === q.correct;
    var fill = tpl.optionBg;
    var border = tpl.optionBorder;
    var textColor = tpl.optInk || tpl.ink;
    if (state.phase === 'answer') {
      if (isCorrect) { fill = tpl.correct; border = tpl.correct; textColor = '#ffffff'; }
      else { textColor = tpl.wrong; }
    }
    var style = tpl.optStyle || 'bar';
    ctx.textBaseline = 'alphabetic';

    if (style === 'circle') {
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      var rad = Math.min(r.w, r.h) / 2 - 6;
      if (state.phase === 'answer' && !isCorrect) ctx.globalAlpha = 0.5;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#ffffff'
        : (isLightColour(fill) ? '#122a60' : (tpl.accentInk || '#ffffff'));
      ctx.font = fontStr(800, Math.min(64, rad * 0.46));
      ctx.textAlign = 'center';
      ctx.fillText(letterFor(i), isRtl() ? cx + rad * 0.45 : cx, cy - rad * 0.38);
      ctx.fillStyle = textColor;
      if (textUrdu(opt)) ctx.direction = 'rtl';
      var cFit = fitLines(ctx, opt, rad * 1.42, rad * 1.02, 44, 600, 18);
      drawFit(ctx, cFit, cx, cy + rad * 0.34);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
      return;
    }

    if (style === 'tile') {
      ctx.fillStyle = fill;
      ctx.strokeStyle = border;
      ctx.lineWidth = 3;
      roundRect(ctx, r.x, r.y, r.w, r.h, 28);
      ctx.fill();
      if (border && border !== 'transparent') ctx.stroke();
      var badgeFillT = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
      var badgeTextT = state.phase === 'answer' && isCorrect ? tpl.correct : (tpl.accentInk || '#ffffff');
      ctx.fillStyle = badgeFillT;
      ctx.beginPath();
      ctx.arc(isRtl() ? r.x + r.w - 76 : r.x + r.w / 2, r.y + 76, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeTextT;
      ctx.font = fontStr(800, 52);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letterFor(i), isRtl() ? r.x + r.w - 76 : r.x + r.w / 2, r.y + 78);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      if (textUrdu(opt)) ctx.direction = 'rtl';
      var tFit = fitLines(ctx, opt, r.w - 48, r.h - 150, 52, 600, 20);
      drawFit(ctx, tFit, r.x + r.w / 2, r.y + 132 + (r.h - 132) / 2);
      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
      return;
    }

    // Bar-family shapes: bar / pill / card / diamond / list / chip.
    if (style === 'diamond') {
      ctx.fillStyle = fill;
      hexagonPath(ctx, r.x, r.y, r.w, r.h, 40);
      ctx.fill();
      ctx.strokeStyle = tpl.accent;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      ctx.fillStyle = fill;
      ctx.strokeStyle = border;
      ctx.lineWidth = 3;
      var radius = style === 'pill' ? r.h / 2 : 28;
      roundRect(ctx, r.x, r.y, r.w, r.h, radius);
      ctx.fill();
      if (border && border !== 'transparent') ctx.stroke();
      if (style === 'card') {
        ctx.fillStyle = tpl.accent;
        ctx.fillRect(r.x + 4, r.y + 4, r.w - 8, 12);
      }
      if (style === 'list') {
        ctx.fillStyle = tpl.accent;
        ctx.fillRect(isRtl() ? r.x + r.w - 12 : r.x, r.y, 12, r.h);
      }
    }
    var badgeFill = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
    var badgeText = state.phase === 'answer' && isCorrect ? tpl.correct : (tpl.accentInk || '#ffffff');
    var badgeR = style === 'chip' ? 34 : 44;
    var badgeX = isRtl() ? r.x + r.w - 74 : r.x + (style === 'list' ? 76 : 74);
    ctx.fillStyle = badgeFill;
    ctx.beginPath();
    ctx.arc(badgeX, r.y + r.h / 2, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = badgeText;
    ctx.font = fontStr(800, 52);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letterFor(i), badgeX, r.y + r.h / 2 + 2);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = textColor;
    ctx.direction = isRtl() ? 'rtl' : 'ltr';
    ctx.textAlign = isRtl() ? 'right' : 'left';
    var textX = isRtl() ? r.x + r.w - 150 : r.x + 150;
    var oFit = fitLines(ctx, opt, r.w - 220, r.h - 22,
      isWide() ? 44 : 54, 600, 20);
    drawFit(ctx, oFit, textX, r.y + r.h / 2);
    ctx.direction = 'ltr';
  }

  // Countdown phase: RING keeps the v1 ring overlay; BAR draws the
  // app's thin bottom timer bar instead.
  function drawTimer(ctx, tpl, state) {
    if (state.phase !== 'countdown') return;
    var wide = isWide();
    if (tpl.timerStyle === 'number') {
      ctx.fillStyle = tpl.ink;
      ctx.font = fontStr(900, wide ? 92 : 150);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.ceil(state.countdownLeft)), W / 2, H - (wide ? 92 : 260));
      ctx.textBaseline = 'alphabetic';
      return;
    }
    if ((tpl.timerStyle || 'ring') === 'bar') {
      var by = H - (wide ? 58 : 150);
      ctx.fillStyle = tpl.optionBorder && tpl.optionBorder !== 'transparent' ? tpl.optionBorder : 'rgba(0,0,0,0.25)';
      roundRect(ctx, 64, by, W - 128, 18, 9); ctx.fill();
      ctx.fillStyle = '#2FBF71';
      var bw = (W - 128) * (state.countdownLeft / Math.max(1, state.countdownTotal));
      roundRect(ctx, isUrdu() ? W - 64 - bw : 64, by, bw, 18, 9); ctx.fill();
      return;
    }
    var cx = W / 2, cy = H - (wide ? 112 : 260), rr = wide ? 78 : 110;
    ctx.fillStyle = tpl.card;
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = tpl.accent; ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, rr, -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * (state.countdownLeft / Math.max(1, state.countdownTotal)));
    ctx.stroke();
    ctx.fillStyle = tpl.ink;
    ctx.font = fontStr(800, wide ? 76 : 110);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.ceil(state.countdownLeft)), cx, cy + 4);
    ctx.textBaseline = 'alphabetic';
  }

  function drawAnswerLabel(ctx, tpl, state) {
    if (state.phase !== 'answer') return;
    ctx.save();
    ctx.fillStyle = tpl.accent;
    ctx.font = fontStr(800, isWide() ? 40 : 44);
    ctx.textAlign = 'center';
    if (isUrdu()) ctx.direction = 'rtl';
    ctx.fillText(isUrdu()
      ? '\u0635\u062d\u06cc\u062d \u062c\u0648\u0627\u0628 \u06c1\u06d2: ' + correctLetter(state.question)
      : 'Correct answer: ' + state.question.correct,
      W / 2, H - (isWide() ? 56 : 180));
    ctx.restore();
  }

  function drawFooter(ctx, tpl, state) {
    // Owner 2026-12-24: neeche wala "One Studio Web" text tamam
    // templates/video se remove hai — footer ab kuch nahi likhta.
    return;
  }

  function displayQuestion(q) {
    if (!q) return q;
    if (isUrdu() && (q.questionUr || q.optionsUr)) {
      return Object.assign({}, q, {
        question: q.questionUr || q.question,
        options: q.optionsUr || q.options
      });
    }
    return q;
  }
  function drawFrame(ctx, tpl, state) {
    if (ctx.canvas && ctx.canvas.width) { W = ctx.canvas.width; H = ctx.canvas.height; }
    state = Object.assign({}, state, { question: displayQuestion(state.question) });
    if (state.lang) CUR.lang = state.lang === 'ur' ? 'ur' : 'en';
    CUR.rtl = hasArabic(state.question && state.question.question) ||
      ((state.question && state.question.options) || []).some(hasArabic);
    if (state.channelName || state.channel) CUR.channelName = state.channelName || state.channel;
    if (state.tagline) CUR.tagline = state.tagline;
    if (state.photoImg) CUR.photoImg = state.photoImg;
    ctx.save();
    ctx.direction = isUrdu() ? 'rtl' : 'ltr';
    if (tpl.look) {
      drawLookFrame(ctx, tpl, state);
      ctx.restore(); ctx.save();
      drawChannelLogo(ctx, W / 2, isWide() ? 12 : 22);
      ctx.restore();
      return;
    }
    drawBackground(ctx, tpl);
    drawTopBar(ctx, tpl, state);
    drawProgress(ctx, tpl, state);
    var qBottom = drawQuestion(ctx, tpl, state);
    drawOptions(ctx, tpl, state, qBottom);
    drawTimer(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
    drawChannelLogo(ctx, W / 2, isWide() ? 12 : 22);
    ctx.restore();
  }

  /* ---------- fixed looks (app TemplateLayout, fixed colours) ---------- */

  function drawLookTop(ctx, tpl, state) {
    drawTopBar(ctx, tpl, state);
    drawProgress(ctx, tpl, state);
  }

  function drawLookFrame(ctx, tpl, state) {
    if (isWide() && tpl.look !== 'moneyquiz') {
      // Fixed looks are composed for 1080x1920. At 16:9 they are
      // drawn at their true proportions, centred on a full-frame
      // background (photo bg if set) — never stretched, never
      // overflowing. Money Quiz + generic templates have a real
      // 1920x1080 layout instead.
      var fullW = W, fullH = H;
      drawBackground(ctx, tpl);
      var scale = fullH / 1920;
      ctx.save();
      ctx.translate((fullW - 1080 * scale) / 2, 0);
      ctx.scale(scale, scale);
      W = 1080; H = 1920;
      drawLookFrameInner(ctx, tpl, state);
      W = fullW; H = fullH;
      ctx.restore();
      return;
    }
    drawLookFrameInner(ctx, tpl, state);
  }
  function drawLookFrameInner(ctx, tpl, state) {
    switch (tpl.look) {
      case 'bubble': drawBubbleLook(ctx, tpl, state); break;
      case 'kbc': drawKbcLook(ctx, tpl, state); break;
      case 'comic': drawComicLook(ctx, tpl, state); break;
      case 'photocards': drawPhotoCardsLook(ctx, tpl, state); break;
      case 'centred': drawCentredLook(ctx, tpl, state); break;
      case 'ringtimer': drawRingTimerLook(ctx, tpl, state); break;
      case 'top100': drawTop100Look(ctx, tpl, state); break;
      case 'moneyquiz': drawMoneyQuizLook(ctx, tpl, state); break;
      default: drawBackground(ctx, tpl); drawTopBar(ctx, tpl, state); break;
    }
  }

  // Money Quiz look: approved sample design in the web renderer.
  function drawMoneyQuizLook(ctx, tpl, state) {
    var q = state.question;
    var wide = isWide();
    var ACCENTS = ['#3b82f6', '#a855f7', '#f59e0b', '#ec4899'];
    // Static background cached once: redrawing gradient+dots every
    // frame starves the audio clock on weak CPUs and breaks sync.
    var bgKey = W + 'x' + H + (CUR.photoImg
      ? ':photo:' + String(CUR.photoImg.src || '').length + ':' +
        String(CUR.photoImg.src || '').slice(-24) : '');
    if (drawMoneyQuizLook.bgKey !== bgKey) {
      var bc = document.createElement('canvas'); bc.width = W; bc.height = H;
      var b = bc.getContext('2d');
      var grad = b.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#122a60'); grad.addColorStop(1, '#07122c');
      b.fillStyle = grad; b.fillRect(0, 0, W, H);
      var glow = b.createRadialGradient(W / 2, 120, 40, W / 2, 120, 760);
      glow.addColorStop(0, 'rgba(56,110,220,0.45)'); glow.addColorStop(1, 'rgba(56,110,220,0)');
      b.fillStyle = glow; b.fillRect(0, 0, W, 900);
      b.fillStyle = 'rgba(255,255,255,0.06)';
      for (var dy = 60; dy < H; dy += 72) for (var dx = 60; dx < W; dx += 72) {
        b.beginPath(); b.arc(dx, dy, 3, 0, Math.PI * 2); b.fill();
      }
      b.strokeStyle = 'rgba(245,183,49,0.8)'; b.lineWidth = 5;
      [[24,24,1,1],[W-24,24,-1,1],[24,H-24,1,-1],[W-24,H-24,-1,-1]].forEach(function (c) {
        b.beginPath(); b.moveTo(c[0] + c[2] * 54, c[1]); b.lineTo(c[0], c[1]);
        b.lineTo(c[0], c[1] + c[3] * 54); b.stroke();
      });
      if (CUR.photoImg) { var keepW = W, keepH = H; drawPhotoBg(b); }
      drawMoneyQuizLook.bgCache = bc;
      drawMoneyQuizLook.bgKey = bgKey;
    }
    ctx.drawImage(drawMoneyQuizLook.bgCache, 0, 0);
    // Gold QUESTION pill (logo pill is drawn above by drawFrame).
    var pill = isUrdu()
      ? '\u0633\u0648\u0627\u0644 ' + (state.index + 1) + ' / ' + state.total
      : 'QUESTION ' + (state.index + 1) + ' OF ' + state.total;
    var pillY = wide ? 104 : 126, pillH = wide ? 60 : 72;
    ctx.font = fontStr(800, wide ? 34 : 40);
    var pw = ctx.measureText(pill).width + 72;
    ctx.fillStyle = '#f5b731';
    roundRect(ctx, (W - pw) / 2, pillY, pw, pillH, pillH / 2); ctx.fill();
    ctx.fillStyle = '#1e1804'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (isUrdu()) ctx.direction = 'rtl';
    ctx.fillText(pill, W / 2, pillY + pillH / 2 + 2);
    ctx.direction = 'ltr';
    // Progress bar.
    var progY = wide ? 180 : 224;
    ctx.fillStyle = '#33456e'; roundRect(ctx, 90, progY, W - 180, 14, 7); ctx.fill();
    var prog = (state.index + (state.phase === 'answer' ? 1 : 0.5)) / Math.max(1, state.total);
    ctx.fillStyle = '#22c55e';
    roundRect(ctx, isUrdu() ? W - 90 - (W - 180) * prog : 90, progY, (W - 180) * prog, 14, 7); ctx.fill();
    // Glass question card.
    var qFit = fitLines(ctx, q.question, W - 220, wide ? 220 : 400,
      wide ? 48 : 56, 700, 26);
    var cardY = wide ? 212 : 272, cardH = qFit.height + (wide ? 44 : 60);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 10;
    var cg = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
    cg.addColorStop(0, '#173069'); cg.addColorStop(1, '#0d1e48');
    ctx.fillStyle = cg; roundRect(ctx, 64, cardY, W - 128, cardH, 32); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(147,197,253,0.6)'; ctx.lineWidth = 3;
    roundRect(ctx, 64, cardY, W - 128, cardH, 32); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    if (textUrdu(q.question)) ctx.direction = 'rtl';
    drawFit(ctx, qFit, W / 2, cardY + cardH / 2);
    ctx.direction = 'ltr';
    // Attractive 2x2 option cards.
    var oy = cardY + cardH + (wide ? 30 : 44), ow = (W - 128 - 32) / 2, oh = wide ? 238 : 330;
    var oRad = Math.min(optRadius(tpl, 30), oh / 2);
    q.options.forEach(function (opt, i) {
      var x = 64 + (i % 2) * (ow + 32), y = oy + Math.floor(i / 2) * (oh + 32);
      var isCorrect = state.phase === 'answer' && LETTERS[i] === q.correct;
      var isDim = state.phase === 'answer' && !isCorrect;
      ctx.save();
      ctx.shadowColor = isCorrect ? 'rgba(34,197,94,0.75)' : 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = isCorrect ? 36 : 24; ctx.shadowOffsetY = 10;
      var og = ctx.createLinearGradient(0, y, 0, y + oh);
      if (isCorrect) { og.addColorStop(0, '#22c55e'); og.addColorStop(1, '#15803d'); }
      else if (isDim) { og.addColorStop(0, '#1e2948'); og.addColorStop(1, '#141e3a'); }
      else { og.addColorStop(0, '#ffffff'); og.addColorStop(1, '#dbe4f8'); }
      ctx.fillStyle = og; roundRect(ctx, x, y, ow, oh, oRad); ctx.fill();
      ctx.restore();
      if (!isCorrect) {
        ctx.strokeStyle = isDim ? 'rgba(90,105,150,0.6)' : ACCENTS[i]; ctx.lineWidth = 5;
        roundRect(ctx, x, y, ow, oh, oRad); ctx.stroke();
      }
      // Accent stripe.
      ctx.fillStyle = isCorrect ? '#ffffff' : (isDim ? '#5a6996' : ACCENTS[i]);
      ctx.save(); roundRect(ctx, x, y, ow, oh, oRad); ctx.clip();
      ctx.fillRect(isRtl() ? x + ow - 22 : x, y, 22, oh); ctx.restore();
      // Round letter badge, gradient.
      var bx = isRtl() ? x + ow - (wide ? 68 : 78) : x + ow / 2, by = y + (wide ? 60 : 78), br = wide ? 40 : 46;
      var bg2 = ctx.createLinearGradient(0, by - br, 0, by + br);
      if (isCorrect) { bg2.addColorStop(0, '#ffffff'); bg2.addColorStop(1, '#d1fae5'); }
      else if (isDim) { bg2.addColorStop(0, '#475578'); bg2.addColorStop(1, '#33415f'); }
      else { bg2.addColorStop(0, lighter(ACCENTS[i], 0.25)); bg2.addColorStop(1, darker(ACCENTS[i], 0.65)); }
      ctx.fillStyle = bg2;
      badgePath(ctx, tpl, bx, by, br); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
      badgePath(ctx, tpl, bx, by, br); ctx.stroke();
      ctx.fillStyle = isCorrect ? '#15803d' : '#ffffff';
      ctx.font = fontStr(800, isUrdu() ? 40 : 52); ctx.textBaseline = 'middle';
      if (isUrdu()) ctx.direction = 'rtl';
      ctx.fillText(letterFor(i), bx, by + 3);
      ctx.direction = 'ltr';
      // Option text.
      ctx.fillStyle = isCorrect ? '#ffffff' : (isDim ? '#94a3c4' : '#141c36');
      ctx.textAlign = 'center';
      if (textUrdu(opt)) ctx.direction = 'rtl';
      var mqFit = fitLines(ctx, opt, ow - 72, oh - (wide ? 128 : 156),
        wide ? 40 : 46, 700, 20);
      drawFit(ctx, mqFit, x + ow / 2, y + (wide ? 112 : 140) + (oh - (wide ? 112 : 140)) / 2);
      ctx.direction = 'ltr';
      ctx.textBaseline = 'alphabetic';
      if (isCorrect) {
        var cx = isRtl() ? x + 52 : x + ow - 52, cy = y + 52;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#f5b731'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#15803d'; ctx.lineWidth = 9; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx - 16, cy + 1); ctx.lineTo(cx - 5, cy + 14);
        ctx.lineTo(cx + 18, cy - 15); ctx.stroke();
      }
    });
    var bottomY = oy + oh * 2 + 32;
    if (state.phase === 'countdown' && tpl.timerExplicit && tpl.timerStyle !== 'ring') {
      drawTimer(ctx, tpl, state); // bar / number as chosen
    } else if (state.phase === 'countdown') {
      var cx2 = W / 2, cy2 = Math.min(H - (wide ? 84 : 150), bottomY + (wide ? 84 : 130));
      var rr = wide ? 64 : 92;
      ctx.fillStyle = 'rgba(8,20,48,0.92)';
      ctx.beginPath(); ctx.arc(cx2, cy2, rr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#f5b731'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(cx2, cy2, rr, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(cx2, cy2, rr, -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (state.countdownLeft / Math.max(1, state.countdownTotal)));
      ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.font = fontStr(800, wide ? 60 : 84);
      ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText(String(Math.ceil(state.countdownLeft)), cx2, cy2 + 4);
      ctx.textBaseline = 'alphabetic';
    } else if (state.phase === 'answer') {
      ctx.save();
      ctx.fillStyle = '#22c55e'; ctx.font = fontStr(800, wide ? 42 : 48);
      ctx.textAlign = 'center';
      if (isUrdu()) ctx.direction = 'rtl';
      ctx.fillText(isUrdu()
        ? '\u0635\u062d\u06cc\u062d \u062c\u0648\u0627\u0628 \u06c1\u06d2: ' + correctLetter(q)
        : 'CORRECT ANSWER: ' + q.correct,
        W / 2, Math.min(H - (wide ? 44 : 90), bottomY + (wide ? 72 : 110)));
      ctx.restore();
    }
  }

  // Look A — "Bubble Circles": white speech bubble question, 4
  // circles in 2x2 (coral / sky / amber / violet), letter + name
  // inside. Reveal: correct circle FAST_GREEN, wrong ones dim.
  function drawBubbleLook(ctx, tpl, state) {
    var CIRCLE_COLOURS = ['#FB7185', '#38BDF8', '#FBBF24', '#A78BFA'];
    var q = state.question;
    drawBackground(ctx, tpl);
    drawLookTop(ctx, tpl, state);
    var qFit = fitLines(ctx, q.question, W - 112 - 96, 460, 62, 700, 26);
    var cardY = 190, cardH = qFit.height + 68;
    ctx.fillStyle = '#ffffff';
    speechBubble(ctx, 56, cardY, W - 112, cardH, 36, isRtl() ? W - 236 : 236);
    ctx.fill();
    ctx.fillStyle = tpl.ink;
    alignStart(ctx);
    drawFit(ctx, qFit, isRtl() ? W - 104 : 104, cardY + cardH / 2);
    var gw = (W - 112 - 28) / 2, gh = 300;
    q.options.forEach(function (opt, i) {
      var x = 56 + (i % 2) * (gw + 28);
      var y = cardY + cardH + 34 + 48 + Math.floor(i / 2) * (gh + 28);
      var cx = x + gw / 2, cy = y + gh / 2;
      var isCorrect = LETTERS[i] === q.correct;
      if (state.phase === 'answer' && !isCorrect) ctx.globalAlpha = 0.35;
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#2FBF71' : CIRCLE_COLOURS[i];
      ctx.beginPath();
      ctx.arc(cx, cy, 144, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.font = fontStr(800, 60);
      ctx.textAlign = 'center';
      ctx.fillText(letterFor(i), isRtl() ? cx + 64 : cx, cy - 52);
      if (textUrdu(opt)) ctx.direction = 'rtl';
      var bFit = fitLines(ctx, opt, 208, 148, 44, 600, 18);
      drawFit(ctx, bFit, cx, cy + 48);
      ctx.direction = 'ltr';
      alignStart(ctx);
    });
    drawTimerBar(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Standard bottom timer bar (used by the fixed looks in their
  // countdown phase; the generic path uses drawTimer instead).
  function drawTimerBar(ctx, tpl, state) {
    if (state.phase !== 'countdown') return;
    // Fixed looks default to their bar; an explicit Design Studio
    // timer style (ring/number) replaces it.
    if (tpl.timerExplicit && tpl.timerStyle !== 'bar') {
      drawTimer(ctx, tpl, state);
      return;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    roundRect(ctx, 64, H - 150, W - 128, 18, 9);
    ctx.fill();
    ctx.fillStyle = '#2FBF71';
    var bw = (W - 128) * (state.countdownLeft / Math.max(1, state.countdownTotal));
    roundRect(ctx, isUrdu() ? W - 64 - bw : 64, H - 150, bw, 18, 9);
    ctx.fill();
  }

  // Look B — "KBC Diamond": near-black radial bg, gold gradient bar
  // with angled ends, dark navy frames with a gold border. Reveal:
  // correct frame FAST_GREEN, wrong ones dim.
  function drawKbcLook(ctx, tpl, state) {
    var q = state.question;
    var grad = ctx.createRadialGradient(W / 2, H * 0.4, 60, W / 2, H * 0.4, H * 0.7);
    grad.addColorStop(0, '#1E3A5F');
    grad.addColorStop(1, '#050810');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    drawPhotoBg(ctx);
    drawLookTop(ctx, tpl, state);
    var qFit = fitLines(ctx, q.question, W - 112 - 210, 460, 62, 700, 26);
    var cardY = 190, cardH = qFit.height + 64;
    var gold = ctx.createLinearGradient(56, 0, W - 56, 0);
    gold.addColorStop(0, '#FBBF24');
    gold.addColorStop(1, '#F59E0B');
    ctx.fillStyle = gold;
    hexagonPath(ctx, 56, cardY, W - 112, cardH, 48);
    ctx.fill();
    ctx.fillStyle = '#0B1E3A';
    ctx.textAlign = 'center';
    if (textUrdu(q.question)) ctx.direction = 'rtl';
    drawFit(ctx, qFit, W / 2, cardY + cardH / 2);
    ctx.direction = 'ltr';
    alignStart(ctx);
    q.options.forEach(function (opt, i) {
      var y = cardY + cardH + 48 + i * 176;
      var isCorrect = LETTERS[i] === q.correct;
      if (state.phase === 'answer' && !isCorrect) ctx.globalAlpha = 0.5;
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#2FBF71' : '#0B1E3A';
      hexagonPath(ctx, 56, y, W - 112, 148, 40);
      ctx.fill();
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#FBBF24';
      ctx.font = fontStr(800, 54);
      ctx.fillText(letterFor(i) + ': ', isRtl() ? W - 130 : 130, y + 96);
      ctx.fillStyle = '#ffffff';
      alignStart(ctx);
      var kFit = fitLines(ctx, opt, W - 112 - 300, 126, 54, 600, 20);
      drawFit(ctx, kFit, isRtl() ? W - 250 : 250, y + 74);
    });
    drawTimerBar(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Look F — "Comic Pop": bright yellow bg with halftone dots, white
  // speech bubble (thick black border, offset shadow), white comic
  // boxes with coloured offset shadows, black letter chips.
  function drawComicLook(ctx, tpl, state) {
    var SHADOWS = ['#EF4444', '#3B82F6', '#22C55E', '#A855F7'];
    var q = state.question;
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(0, 0, W, H);
    if (!drawPhotoBg(ctx)) halftoneDots(ctx, 'rgba(0,0,0,0.16)', 64, 5);
    drawLookTop(ctx, tpl, state);
    var qFit = fitLines(ctx, q.question, W - 112 - 96, 460, 62, 700, 26);
    var cardY = 190, cardH = qFit.height + 68;
    ctx.fillStyle = '#000000';
    speechBubble(ctx, 56 + 14, cardY + 14, W - 112, cardH, 36, isRtl() ? W - 250 : 250);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    speechBubble(ctx, 56, cardY, W - 112, cardH, 36, isRtl() ? W - 236 : 236);
    ctx.fill();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = tpl.ink;
    alignStart(ctx);
    drawFit(ctx, qFit, isRtl() ? W - 104 : 104, cardY + cardH / 2);
    var gw = (W - 112 - 28) / 2, gh = 300;
    q.options.forEach(function (opt, i) {
      var x = 56 + (i % 2) * (gw + 28);
      var y = cardY + cardH + 34 + 48 + Math.floor(i / 2) * (gh + 28);
      var isCorrect = LETTERS[i] === q.correct;
      ctx.fillStyle = SHADOWS[i];
      roundRect(ctx, x + 10, y + 10, gw, gh, 28);
      ctx.fill();
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#2FBF71' : '#ffffff';
      roundRect(ctx, x, y, gw, gh, 28);
      ctx.fill();
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(x + gw - 66, y + gh / 2, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = fontStr(800, 52);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letterFor(i), x + gw - 66, y + gh / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = tpl.ink;
      alignStart(ctx);
      var cFit2 = fitLines(ctx, opt, gw - 190, gh - 28, 52, 600, 20);
      drawFit(ctx, cFit2, isRtl() ? x + gw - 150 : x + 40, y + gh / 2);
    });
    drawTimerBar(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Look C — "Photo Cards": cream bg, plain bold question (no bar),
  // 4 cards in 2x2: coloured scene panel on top, name + letter below.
  function drawPhotoCardsLook(ctx, tpl, state) {
    var SCENES = [
      ['#4ADE80', '#16A34A'], ['#38BDF8', '#0284C7'],
      ['#FB923C', '#EA580C'], ['#A78BFA', '#6D28D9']
    ];
    var q = state.question;
    drawBackground(ctx, tpl);
    drawLookTop(ctx, tpl, state);
    var qFit = fitLines(ctx, q.question, W - 112 - 96, 430, 62, 700, 26);
    ctx.fillStyle = tpl.ink;
    alignStart(ctx);
    var qTop = 220;
    var qTextBottom = drawFitTop(ctx, qFit, isRtl() ? W - 104 : 104, qTop);
    ctx.fillStyle = tpl.accent;
    ctx.fillRect(104, qTextBottom + 14, 200, 8);
    var qBottom = qTextBottom + 44;
    var gw = (W - 112 - 28) / 2, gh = 330;
    q.options.forEach(function (opt, i) {
      var x = 56 + (i % 2) * (gw + 28);
      var y = qBottom + 48 + Math.floor(i / 2) * (gh + 28);
      var isCorrect = LETTERS[i] === q.correct;
      if (state.phase === 'answer' && !isCorrect) ctx.globalAlpha = 0.5;
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#2FBF71' : '#ffffff';
      roundRect(ctx, x, y, gw, gh, 28);
      ctx.fill();
      ctx.strokeStyle = tpl.optionBorder;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!(state.phase === 'answer' && isCorrect)) {
        var sg = ctx.createLinearGradient(0, y, 0, y + 190);
        sg.addColorStop(0, SCENES[i][0]);
        sg.addColorStop(1, SCENES[i][1]);
        ctx.fillStyle = sg;
        ctx.fillRect(x + 4, y + 4, gw - 8, 128);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(x + gw - 60, y + 46, 26, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.ink;
      ctx.font = fontStr(800, 46);
      ctx.textAlign = 'center';
      ctx.fillText(letterFor(i), isRtl() ? x + gw - 56 : x + gw / 2, y + 178);
      if (textUrdu(opt)) ctx.direction = 'rtl';
      var pFit = fitLines(ctx, opt, gw - 48, gh - 208, 50, 600, 19);
      drawFit(ctx, pFit, x + gw / 2, y + 192 + (gh - 192) / 2);
      ctx.direction = 'ltr';
      alignStart(ctx);
    });
    drawTimerBar(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Layout 5 — "Centred Card": white rounded card (~82% width),
  // countdown bar on the card's top edge, question + 2x2 options
  // inside the card on light-grey bars.
  function drawCentredLook(ctx, tpl, state) {
    var q = state.question;
    drawBackground(ctx, tpl);
    drawLookTop(ctx, tpl, state);
    var cardW = Math.round(W * 0.9);
    var cardX = Math.round((W - cardW) / 2);
    var qFit = fitLines(ctx, q.question, cardW - 96, 420, 60, 700, 26);
    var qH = qFit.height + 56;
    var optGap = 28;
    var ow0 = (cardW - 96 - optGap) / 2;
    var needH = 148;
    q.options.forEach(function (opt) {
      var f0 = fitLines(ctx, opt, ow0 - 150, 300, 48, 600, 20);
      needH = Math.max(needH, Math.min(250, f0.height + 30));
    });
    var optH = needH;
    var cardH = 90 + qH + 40 + 2 * optH + optGap + 60;
    var cardY = Math.max(190, Math.min(300, (H - cardH) / 2));
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(24,36,82,0.18)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, cardX, cardY, cardW, cardH, 36);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    // Countdown bar rides the card's top edge (countdown phase only).
    ctx.fillStyle = '#e3e8f2';
    roundRect(ctx, cardX + 20, cardY + 8, cardW - 40, 10, 5);
    ctx.fill();
    if (state.phase === 'countdown' && !(tpl.timerExplicit && tpl.timerStyle !== 'bar')) {
      ctx.fillStyle = '#2FBF71';
      roundRect(ctx, cardX + 20, cardY + 8, (cardW - 40) * (state.countdownLeft / Math.max(1, state.countdownTotal)), 10, 5);
      ctx.fill();
    }
    ctx.fillStyle = tpl.ink;
    alignStart(ctx);
    drawFit(ctx, qFit, isRtl() ? cardX + cardW - 48 : cardX + 48,
      cardY + 90 + qH / 2);
    var ow = (cardW - 96 - optGap) / 2;
    q.options.forEach(function (opt, i) {
      var x = cardX + 48 + (i % 2) * (ow + optGap);
      var y = cardY + 90 + qH + 40 + Math.floor(i / 2) * (optH + optGap);
      var isCorrect = LETTERS[i] === q.correct;
      var fill = '#f2f4f9';
      var textColor = tpl.ink;
      if (state.phase === 'answer') {
        if (isCorrect) { fill = '#2FBF71'; textColor = '#ffffff'; }
        else { textColor = tpl.wrong; }
      }
      ctx.fillStyle = fill;
      ctx.strokeStyle = '#c9d1e2';
      ctx.lineWidth = 3;
      roundRect(ctx, x, y, ow, optH, 28);
      ctx.fill();
      ctx.stroke();
      var badgeFill = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
      var badgeText = state.phase === 'answer' && isCorrect ? '#2FBF71' : (tpl.accentInk || '#ffffff');
      ctx.fillStyle = badgeFill;
      ctx.beginPath();
      ctx.arc(isRtl() ? x + ow - 62 : x + 62, y + optH / 2, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = fontStr(800, 48);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letterFor(i), isRtl() ? x + ow - 62 : x + 62, y + optH / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = textColor;
      alignStart(ctx);
      var ceFit = fitLines(ctx, opt, ow - 150, optH - 24, 48, 600, 20);
      drawFit(ctx, ceFit, isRtl() ? x + ow - 122 : x + 122, y + optH / 2);
    });
    if (tpl.timerExplicit && tpl.timerStyle !== 'bar') drawTimer(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Layout 6 — "Timer Ring Centre": question bar on top, a BIG
  // circular timer ring in the middle (seconds inside), options 2x2
  // below the ring. The ring replaces the bottom timer bar.
  function drawRingTimerLook(ctx, tpl, state) {
    var q = state.question;
    drawBackground(ctx, tpl);
    drawLookTop(ctx, tpl, state);
    var qFit = fitLines(ctx, q.question, W - 112 - 96, 380, 62, 700, 26);
    var cardY = 190, cardH = qFit.height + 64;
    ctx.fillStyle = tpl.card;
    ctx.shadowColor = 'rgba(24,36,82,0.18)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, 56, cardY, W - 112, cardH, 36);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = tpl.ink;
    alignStart(ctx);
    drawFit(ctx, qFit, isRtl() ? W - 104 : 104, cardY + cardH / 2);
    // Big ring in the middle (sawal lamba ho to ring chhota/neeche
    // jagah ke hisab se, options frame se bahir nahi jate).
    var ringR = Math.max(130, Math.min(210, (H - 240 - (cardY + cardH) - 2 * 220 - 28 - 90) / 2));
    var cx = W / 2, cy = cardY + cardH + 40 + ringR;
    ctx.strokeStyle = tpl.optionBorder && tpl.optionBorder !== 'transparent' ? tpl.optionBorder : '#c9d1e2';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();
    var frac = state.phase === 'countdown'
      ? state.countdownLeft / Math.max(1, state.countdownTotal)
      : (state.phase === 'answer' ? 1 : 1);
    ctx.strokeStyle = '#2FBF71';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    ctx.stroke();
    ctx.fillStyle = tpl.ink;
    ctx.font = fontStr(800, Math.round(ringR * 0.72));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.phase === 'countdown'
      ? String(Math.ceil(state.countdownLeft))
      : (state.phase === 'answer' ? letterFor(LETTERS.indexOf(q.correct)) : '?'), cx, cy + 6);
    ctx.textBaseline = 'alphabetic';
    // Options 2x2 below the ring.
    var gw = (W - 112 - 28) / 2, gh = 220;
    var oy = cy + ringR + 50;
    q.options.forEach(function (opt, i) {
      var x = 56 + (i % 2) * (gw + 28);
      var y = oy + Math.floor(i / 2) * (gh + 28);
      var isCorrect = LETTERS[i] === q.correct;
      var fill = tpl.optionBg;
      var textColor = tpl.optInk || tpl.ink;
      if (state.phase === 'answer') {
        if (isCorrect) { fill = '#2FBF71'; textColor = '#ffffff'; }
        else { textColor = tpl.wrong; }
      }
      ctx.fillStyle = fill;
      ctx.strokeStyle = tpl.optionBorder;
      ctx.lineWidth = 3;
      roundRect(ctx, x, y, gw, gh, 28);
      ctx.fill();
      if (tpl.optionBorder && tpl.optionBorder !== 'transparent') ctx.stroke();
      var badgeFill = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
      var badgeText = state.phase === 'answer' && isCorrect ? '#2FBF71' : (tpl.accentInk || '#ffffff');
      ctx.fillStyle = badgeFill;
      ctx.beginPath();
      ctx.arc(isRtl() ? x + gw - 74 : x + 74, y + gh / 2, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = fontStr(800, 52);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letterFor(i), isRtl() ? x + gw - 74 : x + 74, y + gh / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = textColor;
      alignStart(ctx);
      var rFit = fitLines(ctx, opt, gw - 200, gh - 24, 52, 600, 20);
      drawFit(ctx, rFit, isRtl() ? x + gw - 150 : x + 150, y + gh / 2);
    });
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Look 7 — "Top 100" long-list MCQ (ADDENDUM-WEB-TEMPLATE-TOP100-MCQ):
  // exam-prep format for 50–100 questions in one video. A full-width
  // header bar carries the EDITABLE video title (state.title, from the
  // "Video title" field; falls back to the topic, then "Top 100 MCQs")
  // and a gold "Q n/100" counter pill; a gold progress bar tracks the
  // long list; the question sits in a white card with a gold stripe;
  // options are stacked bars, and the answer phase highlights the
  // correct option FAST_GREEN like every other template. Question and
  // option text render exactly as given, so Urdu and English banks
  // both work unchanged.
  function drawTop100Look(ctx, tpl, state) {
    var q = state.question;
    drawBackground(ctx, tpl);
    // Header bar: full-width darker navy band + gold bottom edge.
    ctx.fillStyle = tpl.bg2;
    ctx.fillRect(0, 0, W, 150);
    ctx.fillStyle = tpl.accent;
    ctx.fillRect(0, 150, W, 5);
    // "Q n/100" counter pill (right) + title (left). Long titles are
    // cut with an ellipsis so they never run into the pill.
    var counterText = isUrdu() ? '\u0633\u0648\u0627\u0644 ' + (state.index + 1) + '/' + state.total : 'Q ' + (state.index + 1) + '/' + state.total;
    ctx.font = fontStr(800, 40);
    var pillW = ctx.measureText(counterText).width + 64;
    var pillH = 76;
    var pillX = W - 64 - pillW;
    var pillY = (150 - pillH) / 2;
    var title = (state.title || state.topic || 'Top 100 MCQs').trim() || 'Top 100 MCQs';
    ctx.font = fontStr(700, 46);
    var titleMax = Math.min(pillX - 64 - 24, 320);
    var shown = title;
    if (ctx.measureText(shown).width > titleMax) {
      while (shown.length > 1 && ctx.measureText(shown + '…').width > titleMax) {
        shown = shown.slice(0, -1);
      }
      shown += '…';
    }
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left'; ctx.direction = 'ltr';
    ctx.textBaseline = 'middle';
    ctx.fillText(shown, 64, 78);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = tpl.accent;
    roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = tpl.accentInk;
    ctx.font = fontStr(800, 40);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(counterText, pillX + pillW / 2, pillY + pillH / 2 + 2);
    ctx.textBaseline = 'alphabetic';
    alignStart(ctx);
    // Long-list progress bar under the header.
    var frac = (state.index + (state.phase === 'answer' ? 1 : 0)) / Math.max(1, state.total);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    roundRect(ctx, 64, 178, W - 128, 12, 6);
    ctx.fill();
    ctx.fillStyle = tpl.bar;
    roundRect(ctx, 64, 178, (W - 128) * frac, 12, 6);
    ctx.fill();
    // Question card: white, gold left stripe.
    var qFit = fitLines(ctx, q.question, W - 112 - 96 - 24, 430, 62, 700, 26);
    var cardY = 220, cardH = qFit.height + 64;
    ctx.fillStyle = tpl.card;
    ctx.shadowColor = 'rgba(0,0,0,0.30)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, 56, cardY, W - 112, cardH, 36);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = tpl.accent;
    ctx.fillRect(56, cardY + 24, 12, cardH - 48);
    ctx.fillStyle = tpl.ink;
    alignStart(ctx);
    drawFit(ctx, qFit, isRtl() ? W - 104 : 104, cardY + cardH / 2);
    var qBottom = cardY + cardH;
    drawOptions(ctx, tpl, state, qBottom);
    drawTimer(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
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
      aspects: { '9:16': dimsForAspect('9:16'), '16:9': dimsForAspect('16:9') },
      mediaRecorder: typeof MediaRecorder !== 'undefined',
      mimeType: pickMimeType(),
      webcodecs: typeof window !== 'undefined' && typeof window.VideoEncoder !== 'undefined',
      mp4: offlineSupported(), // WebCodecs offline MP4 (H.264+AAC/Opus); else WebM realtime
      canvasCapture: typeof HTMLCanvasElement !== 'undefined' &&
        typeof document.createElement('canvas').captureStream === 'function'
    };
  }

  /* ---------- app-style timeline (shared: offline + realtime) ----------
     Owner order 2026-12-23: awaz aur scenes app (Quiz Studio) ki
     tarah same. The app builds ONE timeline from the real measured
     voice durations, then renders frame-by-frame offline — no
     realtime clock, so voice and picture cannot drift apart.
     Per question: question clip, 0.5s gap, options clip, 0.5s gap,
     countdown (owner pick: 3, 5 or 10s — default 5s, tick each
     second + drumroll), answer clip (ding on reveal), 0.8s tail.
     Intro voice holds the intro; outro voice holds the end card. */

  var GAP_SECS = 0.5;
  var TAIL_SECS = 0.8;

  // Think time is exactly the Settings pick (3 / 5 / 10 seconds).
  // Anything else falls back to 5 — never a hidden 10.
  function normalizeThinkTime(value) {
    var n = parseInt(value, 10);
    return (n === 3 || n === 5 || n === 10) ? n : 5;
  }

  // Format difference (measurable in the timeline):
  //  fast    — 2.0s intro, 0.25s gaps, 0.4s tail, NO music bed
  //            (tick + ding kept), think time exactly as chosen.
  //  classic — 3.6s intro, 0.5s gaps, 0.8s tail, music bed + ding
  //            (the current app timeline, unchanged).
  function formatParams(opts) {
    return (opts && opts.format) === 'fast'
      ? { format: 'fast', gap: 0.25, tail: 0.4, intro: 2.0, music: false }
      : { format: 'classic', gap: GAP_SECS, tail: TAIL_SECS, intro: INTRO_SECS, music: true };
  }
  function buildTimeline(opts) {
    var N = window.OneStudioNarration;
    var questions = opts.questions || [];
    var thinkTime = normalizeThinkTime(opts.thinkTime);
    var fp = formatParams(opts);
    var introSecs = fp.intro;
    if (opts.introAudio) introSecs = Math.max(fp.intro, 0.8 + opts.introAudio.duration + 0.3);
    var timeline = [];
    var t = introSecs;
    questions.forEach(function (q, qi) {
      var a = (opts.audio && opts.audio[qi]) || {};
      var settings = Object.assign({ index: qi }, opts.narrationSettings,
        { lang: opts.lang || (opts.narrationSettings && opts.narrationSettings.lang) || 'en' });
      var qBuf = a.question || a.narration || null;
      var oBuf = a.options || null;
      var aBuf = a.answer || null;
      var qSecs = qBuf ? qBuf.duration
        : estimateSpeechSeconds(N.buildQuestionLine(q, settings));
      var oSecs = oBuf ? oBuf.duration : 0;
      // No separate options clip and no question clip either: the
      // silent estimate already covers question+options in qSecs
      // only when there is no voice at all.
      if (!qBuf && !oBuf) qSecs = estimateSpeechSeconds(N.buildNarration(q, settings));
      var aSecs = aBuf ? aBuf.duration
        : Math.max(2.5, estimateSpeechSeconds(N.buildAnswerLine(q, settings)) * 0.8);
      var entry = { question: q, index: qi, start: t };
      entry.questionSeg = { start: t, dur: qSecs, buffer: qBuf };
      t += qSecs;
      if (oSecs > 0) {
        t += fp.gap;
        entry.optionsSeg = { start: t, dur: oSecs, buffer: oBuf };
        t += oSecs;
      } else {
        entry.optionsSeg = null;
      }
      t += fp.gap;
      entry.countdown = { start: t, dur: thinkTime };
      t += thinkTime;
      entry.answer = { start: t, dur: aSecs, buffer: aBuf };
      t += aSecs + fp.tail;
      entry.end = t;
      timeline.push(entry);
    });
    var outro = null;
    if (opts.outroAudio || opts.outroSecs) {
      var oDur = opts.outroAudio ? 0.3 + opts.outroAudio.duration + 0.5 : opts.outroSecs;
      outro = { start: t, dur: oDur, buffer: opts.outroAudio || null, voiceAt: t + 0.3 };
      t += oDur;
    }
    return {
      timeline: timeline, totalSecs: t, introSecs: introSecs,
      outro: outro, thinkTime: thinkTime,
      format: fp.format, gapSecs: fp.gap, tailSecs: fp.tail, music: fp.music
    };
  }

  // Which scene is on screen at `elapsed` seconds of the timeline.
  function sceneAt(built, elapsed) {
    if (elapsed < built.introSecs) return { kind: 'intro', entry: built.timeline[0] || null };
    for (var i = 0; i < built.timeline.length; i++) {
      var e = built.timeline[i];
      if (elapsed < e.countdown.start) return { kind: 'question', entry: e };
      if (elapsed < e.answer.start) {
        return { kind: 'countdown', entry: e, countdownLeft: e.answer.start - elapsed };
      }
      if (elapsed < e.end) return { kind: 'answer', entry: e };
    }
    if (built.outro && elapsed < built.outro.start + built.outro.dur) {
      return { kind: 'outro', entry: built.timeline[built.timeline.length - 1] || null };
    }
    var last = built.timeline[built.timeline.length - 1];
    return { kind: 'answer', entry: last };
  }

  function drawScene(ctx, tpl, opts, built, elapsed) {
    setCur(opts);
    var s = sceneAt(built, elapsed);
    // Intro animation is authored over INTRO_SECS; scale it to the
    // actual intro length (fast = 2s) so it always completes.
    var introT = built.introSecs > 0
      ? Math.min(elapsed, built.introSecs) / built.introSecs * INTRO_SECS : INTRO_SECS;
    if (s.kind === 'intro') {
      drawIntroFrame(ctx, Math.min(introT, INTRO_SECS - 0.05), opts);
      return s;
    }
    if (s.kind === 'outro') {
      drawIntroFrame(ctx, INTRO_SECS - 0.05, opts);
      return s;
    }
    drawFrame(ctx, tpl, {
      question: s.entry.question,
      index: s.entry.index,
      total: (opts.questions || []).length,
      topic: opts.topic || '',
      title: opts.title || '',
      lang: opts.lang, channelName: opts.channelName || opts.channel,
      tagline: opts.tagline || opts.introTagline, photoImg: opts._photoImg,
      phase: s.kind === 'countdown' ? 'countdown' : s.kind,
      countdownLeft: s.kind === 'countdown' ? s.countdownLeft : (s.kind === 'answer' ? 0 : built.thinkTime),
      countdownTotal: built.thinkTime
    });
    return s;
  }

  /* ---------- offline audio mix ----------
     Voice clips placed sample-exactly on the timeline, plus the
     app's synthesized tick / drumroll / ding and a soft music bed
     ducked under the voice. One mixed buffer = sync by construction. */

  function mixAudioOffline(opts, built, sampleRate) {
    var totalSamples = Math.ceil(built.totalSecs * sampleRate);
    var left = new Float32Array(totalSamples);
    var right = new Float32Array(totalSamples);
    var voiceSpans = [];

    function place(buffer, atSecs, gain) {
      if (!buffer) return;
      voiceSpans.push([atSecs, atSecs + buffer.duration]);
      var srcRate = buffer.sampleRate;
      var ch0 = buffer.getChannelData(0);
      var ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
      var start = Math.round(atSecs * sampleRate);
      var count = Math.floor(buffer.duration * sampleRate);
      for (var i = 0; i < count; i++) {
        var pos = i * srcRate / sampleRate;
        var i0 = Math.floor(pos);
        var frac = pos - i0;
        var i1 = Math.min(ch0.length - 1, i0 + 1);
        var l = (ch0[i0] * (1 - frac) + ch0[i1] * frac) * gain;
        var r = (ch1[i0] * (1 - frac) + ch1[i1] * frac) * gain;
        var o = start + i;
        if (o >= 0 && o < totalSamples) { left[o] += l; right[o] += r; }
      }
    }

    if (opts.introAudio) place(opts.introAudio, 0.8, 0.95);
    built.timeline.forEach(function (e) {
      place(e.questionSeg.buffer, e.questionSeg.start, 0.95);
      if (e.optionsSeg) place(e.optionsSeg.buffer, e.optionsSeg.start, 0.95);
      place(e.answer.buffer, e.answer.start, 0.95);
    });
    if (built.outro && built.outro.buffer) place(built.outro.buffer, built.outro.voiceAt, 0.95);

    function voiceAt(secs) {
      for (var i = 0; i < voiceSpans.length; i++) {
        if (secs >= voiceSpans[i][0] - 0.15 && secs <= voiceSpans[i][1] + 0.15) return true;
      }
      return false;
    }

    // Music bed (classic only; fast has no bed): soft alternating
    // pad chords, ducked under voice.
    var chords = [[220, 261.63, 329.63], [174.61, 220, 261.63],
                  [196, 246.94, 293.66], [164.81, 196, 246.94]];
    var bedGain = 0;
    for (var n = 0; built.music !== false && n < totalSamples; n++) {
      var secs = n / sampleRate;
      var target = voiceAt(secs) ? 0.016 : 0.042;
      bedGain += (target - bedGain) * 0.0004;
      var chord = chords[Math.floor(secs / 4) % chords.length];
      var v = 0;
      for (var c = 0; c < chord.length; c++) {
        v += Math.sin(2 * Math.PI * chord[c] * secs + c * 1.3);
      }
      v = v / chord.length * bedGain;
      left[n] += v; right[n] += v;
    }

    // Tick each countdown second, drumroll in the last 0.5s, ding
    // on the answer reveal — same cues as the app.
    function tone(atSecs, freq, durSecs, gain) {
      var start = Math.round(atSecs * sampleRate);
      var count = Math.floor(durSecs * sampleRate);
      for (var i = 0; i < count; i++) {
        var o = start + i;
        if (o < 0 || o >= totalSamples) continue;
        var env = Math.exp(-i / (sampleRate * durSecs * 0.35));
        var v = Math.sin(2 * Math.PI * freq * i / sampleRate) * gain * env;
        left[o] += v; right[o] += v;
      }
    }
    var seed = 22222;
    function noise() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x40000000 - 1; }
    built.timeline.forEach(function (e) {
      for (var k = 0; k < built.thinkTime; k++) {
        tone(e.countdown.start + k, 1000, 0.07, 0.10);
      }
      var rollStart = e.answer.start - 0.5;
      if (built.music === false) { tone(e.answer.start, 1318.5, 0.6, 0.13); tone(e.answer.start, 1760, 0.45, 0.07); return; }
      var start = Math.round(rollStart * sampleRate);
      var count = Math.floor(0.5 * sampleRate);
      var lp = 0;
      for (var i = 0; i < count; i++) {
        var o = start + i;
        if (o < 0 || o >= totalSamples) continue;
        lp += 0.25 * (noise() - lp);
        var v = lp * 0.10 * (i / count);
        left[o] += v; right[o] += v;
      }
      tone(e.answer.start, 1318.5, 0.6, 0.13);
      tone(e.answer.start, 1760, 0.45, 0.07);
    });

    for (var m = 0; m < totalSamples; m++) {
      left[m] = Math.max(-0.98, Math.min(0.98, left[m]));
      right[m] = Math.max(-0.98, Math.min(0.98, right[m]));
    }
    return { left: left, right: right, sampleRate: sampleRate, totalSamples: totalSamples };
  }

  /* ---------- minimal MP4 muxer (H.264 + AAC/Opus) ----------
     Samples are interleaved by timestamp in mdat; moov comes first
     (faststart). Frame durations come straight from the timeline,
     so a static scene is one frame held for its exact duration. */

  function mp4Box(type, parts) {
    var size = 8;
    parts.forEach(function (p) { size += p.length; });
    var out = new Uint8Array(size);
    var dv = new DataView(out.buffer);
    dv.setUint32(0, size);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    var off = 8;
    parts.forEach(function (p) { out.set(p, off); off += p.length; });
    return out;
  }
  function mp4FullBox(type, version, flags, parts) {
    var head = new Uint8Array(4);
    head[0] = version;
    head[1] = (flags >> 16) & 255; head[2] = (flags >> 8) & 255; head[3] = flags & 255;
    return mp4Box(type, [head].concat(parts));
  }
  function u8arr(list) { return new Uint8Array(list); }
  function u16arr(list) {
    var out = new Uint8Array(list.length * 2);
    var dv = new DataView(out.buffer);
    list.forEach(function (v, i) { dv.setUint16(i * 2, v); });
    return out;
  }
  function u32arr(list) {
    var out = new Uint8Array(list.length * 4);
    var dv = new DataView(out.buffer);
    list.forEach(function (v, i) { dv.setUint32(i * 4, v >>> 0); });
    return out;
  }
  function strBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
    return out;
  }
  var MP4_MATRIX = u32arr([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]);

  function sttsBox(deltas) {
    var runs = [];
    deltas.forEach(function (d) {
      if (runs.length && runs[runs.length - 1][1] === d) runs[runs.length - 1][0]++;
      else runs.push([1, d]);
    });
    var flat = [];
    runs.forEach(function (r) { flat.push(r[0], r[1]); });
    return mp4FullBox('stts', 0, 0, [u32arr([runs.length].concat(flat))]);
  }

  function muxMp4(video, audio, totalSecs) {
    // video: {samples:[{data,key,timestampUs,durationUs}], avcC, width, height}
    // audio: {samples:[...], codec:'aac'|'opus', description, sampleRate, channels}
    var all = [];
    video.samples.forEach(function (s, i) { all.push({ track: 0, index: i, sample: s }); });
    audio.samples.forEach(function (s, i) { all.push({ track: 1, index: i, sample: s }); });
    all.sort(function (a, b) { return a.sample.timestampUs - b.sample.timestampUs; });

    var ftyp = mp4Box('ftyp', [strBytes('isom'), u32arr([512]),
      strBytes('isomiso2avc1mp41')]);

    function buildMoov(offsets) {
      var totalMs = Math.round(totalSecs * 1000);
      function trak(trackId, isVideo) {
        var samples = isVideo ? video.samples : audio.samples;
        var timescale = isVideo ? 1000000 : audio.sampleRate;
        var deltas = samples.map(function (s, i) {
          var next = samples[i + 1];
          var durUs = next ? (next.timestampUs - s.timestampUs) : (s.durationUs || 0);
          return Math.max(1, Math.round(durUs * timescale / 1000000));
        });
        var duration = deltas.reduce(function (a, b) { return a + b; }, 0);
        var stsd;
        if (isVideo) {
          var avc1 = mp4Box('avc1', [
            u8arr([0, 0, 0, 0, 0, 0]), u16arr([1]),
            u16arr([0, 0]), u32arr([0, 0, 0]),
            u16arr([video.width, video.height]),
            u32arr([72 << 16, 72 << 16, 0]), u16arr([1]),
            u8arr(new Array(32).fill(0)), u16arr([0x18, 0xffff]),
            mp4Box('avcC', [video.avcC])
          ]);
          stsd = mp4FullBox('stsd', 0, 0, [u32arr([1]), avc1]);
        } else if (audio.codec === 'aac') {
          var esds = mp4FullBox('esds', 0, 0, [u8arr([
            0x03, 0x19, 0x00, 0x02, 0x00, 0x04, 0x11, 0x40, 0x15,
            0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x05, 0x02
          ].concat(Array.from(audio.description)).concat([0x06, 0x01, 0x02]))]);
          var mp4a = mp4Box('mp4a', [
            u8arr([0, 0, 0, 0, 0, 0]), u16arr([1]),
            u32arr([0, 0]), u16arr([audio.channels, 16]),
            u16arr([0, 0]), u32arr([audio.sampleRate << 16]), esds
          ]);
          stsd = mp4FullBox('stsd', 0, 0, [u32arr([1]), mp4a]);
        } else {
          var dOps = mp4Box('dOps', [u8arr([0, audio.channels]),
            u16arr([0]), u32arr([audio.sampleRate]), u16arr([0]), u8arr([0])]);
          var opus = mp4Box('Opus', [
            u8arr([0, 0, 0, 0, 0, 0]), u16arr([1]),
            u32arr([0, 0]), u16arr([audio.channels, 16]),
            u16arr([0, 0]), u32arr([audio.sampleRate << 16]), dOps
          ]);
          stsd = mp4FullBox('stsd', 0, 0, [u32arr([1]), opus]);
        }
        var stblParts = [stsd, sttsBox(deltas)];
        if (isVideo) {
          var keys = [];
          samples.forEach(function (s, i) { if (s.key) keys.push(i + 1); });
          stblParts.push(mp4FullBox('stss', 0, 0, [u32arr([keys.length].concat(keys))]));
        }
        stblParts.push(mp4FullBox('stsc', 0, 0, [u32arr([1, 1, 1, 1])]));
        stblParts.push(mp4FullBox('stsz', 0, 0, [
          u32arr([0, samples.length].concat(samples.map(function (s) { return s.data.length; })))
        ]));
        stblParts.push(mp4FullBox('stco', 0, 0, [
          u32arr([samples.length].concat(offsets[isVideo ? 0 : 1]))
        ]));
        var minf = mp4Box('minf', [
          isVideo
            ? mp4FullBox('vmhd', 0, 1, [u16arr([0, 0, 0, 0])])
            : mp4FullBox('smhd', 0, 0, [u16arr([0, 0])]),
          mp4Box('dinf', [mp4FullBox('dref', 0, 0, [u32arr([1]),
            mp4FullBox('url ', 0, 1, [])])]),
          mp4Box('stbl', stblParts)
        ]);
        var mdia = mp4Box('mdia', [
          mp4FullBox('mdhd', 0, 0, [u32arr([0, 0, timescale, duration]),
            u16arr([0x55c4, 0])]),
          mp4FullBox('hdlr', 0, 0, [u32arr([0]),
            strBytes(isVideo ? 'vide' : 'soun'), u32arr([0, 0, 0]),
            strBytes(isVideo ? 'VideoHandler\0' : 'SoundHandler\0')]),
          minf
        ]);
        var tkhd = mp4FullBox('tkhd', 0, 3, [
          u32arr([0, 0, trackId, 0, totalMs]),
          u32arr([0, 0]), u16arr([0, 0, isVideo ? 0 : 0x100, 0]),
          MP4_MATRIX,
          u32arr([isVideo ? video.width << 16 : 0, isVideo ? video.height << 16 : 0])
        ]);
        return mp4Box('trak', [tkhd, mdia]);
      }
      return mp4Box('moov', [
        mp4FullBox('mvhd', 0, 0, [
          u32arr([0, 0, 1000, totalMs, 0x00010000]),
          u16arr([0x100, 0]), u32arr([0, 0]), MP4_MATRIX,
          u32arr([0, 0, 0, 0, 0, 0, 3])
        ]),
        trak(1, true),
        trak(2, false)
      ]);
    }

    // Two passes: moov size is offset-independent (u32 offsets), so
    // measure it once, then rebuild with the real sample offsets.
    var zeroOffsets = [video.samples.map(function () { return 0; }),
                       audio.samples.map(function () { return 0; })];
    var moovSize = buildMoov(zeroOffsets).length;
    var mdatHeader = 8;
    var pos = ftyp.length + moovSize + mdatHeader;
    var offsets = [[], []];
    all.forEach(function (item) {
      offsets[item.track][item.index] = pos;
      pos += item.sample.data.length;
    });
    var moov = buildMoov(offsets);
    var mdatSize = mdatHeader + all.reduce(function (a, x) { return a + x.sample.data.length; }, 0);
    var out = new Uint8Array(ftyp.length + moov.length + mdatSize);
    out.set(ftyp, 0);
    out.set(moov, ftyp.length);
    var dv = new DataView(out.buffer);
    dv.setUint32(ftyp.length + moov.length, mdatSize);
    var mdatType = 'mdat';
    for (var i = 0; i < 4; i++) out[ftyp.length + moov.length + 4 + i] = mdatType.charCodeAt(i);
    all.forEach(function (item) {
      out.set(item.sample.data, offsets[item.track][item.index]);
    });
    return out;
  }

  /* ---------- offline render (WebCodecs) ----------
     Frames are drawn and encoded only when the scene changes, each
     with its exact timeline timestamp + duration. The machine can
     take as long as it needs — the file's timing never stretches.
     Resolves null when WebCodecs H.264 is unavailable (caller then
     falls back to the realtime recorder). */

  function offlineSupported() {
    return typeof window !== 'undefined' &&
      typeof window.VideoEncoder !== 'undefined' &&
      typeof window.AudioEncoder !== 'undefined' &&
      typeof window.VideoFrame !== 'undefined' &&
      typeof window.AudioData !== 'undefined';
  }

  /* Generic offline encoder shared by quiz + finance: slices are
     [start,end] static-scene spans, drawAt(elapsed) paints one
     frame, mixed is {left,right,totalSamples}. Chunked with
     progress + cancel checks between chunks; timestamps come
     straight from the timeline, so sync is exact by construction.
     Resolves null when WebCodecs H.264/AAC is unavailable. */
  function encodeOffline(opts, job) {
    if (!offlineSupported()) return Promise.resolve(null);
    if (isCancelled(opts)) return Promise.reject(cancelledError());
    var sampleRate = 48000;
    var width = job.width, height = job.height;
    var avcCodecs = ['avc1.640033', 'avc1.640032', 'avc1.640028', 'avc1.4D4032'];
    function pickVideoCodec(i) {
      if (i >= avcCodecs.length) return Promise.resolve(null);
      var config = {
        codec: avcCodecs[i], width: width, height: height,
        bitrate: 5000000, framerate: 30, avc: { format: 'avc' }
      };
      return window.VideoEncoder.isConfigSupported(config).then(function (r) {
        return r.supported ? config : pickVideoCodec(i + 1);
      }).catch(function () { return pickVideoCodec(i + 1); });
    }
    function pickAudioConfig() {
      var aac = { codec: 'mp4a.40.2', sampleRate: sampleRate, numberOfChannels: 2, bitrate: 128000 };
      var opus = { codec: 'opus', sampleRate: sampleRate, numberOfChannels: 2, bitrate: 128000 };
      return window.AudioEncoder.isConfigSupported(aac).then(function (r) {
        if (r.supported) return { config: aac, codec: 'aac' };
        return window.AudioEncoder.isConfigSupported(opus).then(function (r2) {
          return r2.supported ? { config: opus, codec: 'opus' } : null;
        });
      }).catch(function () { return null; });
    }
    return Promise.all([pickVideoCodec(0), pickAudioConfig()]).then(function (picked) {
      var videoConfig = picked[0], audioPick = picked[1];
      if (!videoConfig || !audioPick) return null;
      if (isCancelled(opts)) throw cancelledError();
      var slices = job.slices.filter(function (x) { return x[1] - x[0] > 0.001; });
      var canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      var ctx = canvas.getContext('2d');
      var videoSamples = [], audioSamples = [];
      var avcC = null, audioDescription = null, encodeError = null;
      var videoEncoder = new window.VideoEncoder({
        output: function (chunk, metadata) {
          if (metadata && metadata.decoderConfig && metadata.decoderConfig.description) {
            avcC = new Uint8Array(metadata.decoderConfig.description);
          }
          var data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          videoSamples.push({ data: data, key: chunk.type === 'key',
            timestampUs: chunk.timestamp, durationUs: chunk.duration || 0 });
        },
        error: function (e) { encodeError = e; }
      });
      videoEncoder.configure(videoConfig);
      var audioEncoder = new window.AudioEncoder({
        output: function (chunk, metadata) {
          if (metadata && metadata.decoderConfig && metadata.decoderConfig.description) {
            audioDescription = new Uint8Array(metadata.decoderConfig.description);
          }
          var data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          audioSamples.push({ data: data, key: true,
            timestampUs: chunk.timestamp, durationUs: chunk.duration || 0 });
        },
        error: function (e) { encodeError = e; }
      });
      audioEncoder.configure(audioPick.config);
      function waitQueue(encoder) {
        return new Promise(function (done, fail) {
          var waited = 0;
          (function check() {
            if (encodeError || encoder.encodeQueueSize <= 6) return done();
            if (isCancelled(opts)) return fail(cancelledError());
            waited += 5;
            if (waited > 60000) return fail(new Error('Encoder atak gaya — render rok diya. Dobara koshish karein.'));
            setTimeout(check, 5);
          })();
        });
      }
      function flushWithTimeout(encoder) {
        return Promise.race([
          encoder.flush(),
          new Promise(function (_, fail) {
            setTimeout(function () {
              fail(new Error('Encoder flush atak gaya — render rok diya.'));
            }, 60000);
          })
        ]);
      }
      function yieldUi() {
        return new Promise(function (done) { setTimeout(done, 0); });
      }
      var chain = Promise.resolve();
      slices.forEach(function (slice, si) {
        chain = chain.then(function () {
          if (encodeError) throw encodeError;
          if (isCancelled(opts)) throw cancelledError();
          W = width; H = height;
          var scene = job.drawAt(ctx, slice[0] + 0.001);
          var frame = new window.VideoFrame(canvas, {
            timestamp: Math.round(slice[0] * 1000000),
            duration: Math.round((slice[1] - slice[0]) * 1000000)
          });
          var keyFrame = si === 0 || (scene && (scene.kind === 'answer' ||
            scene.kind === 'question' || scene.kind === 'outro' || scene.key));
          videoEncoder.encode(frame, { keyFrame: !!keyFrame });
          frame.close();
          reportProgress(opts, (si + 1) / slices.length * 0.8,
            'Offline render (MP4) — frame ' + (si + 1) + ' of ' + slices.length +
            ' (' + Math.round(slice[0]) + 's / ' + Math.round(job.totalSecs) + 's)');
          // Yield regularly so progress paints and Cancel can land.
          return waitQueue(videoEncoder).then(function () {
            return si % 12 === 11 ? yieldUi() : null;
          });
        });
      });
      return chain.then(function () {
        if (isCancelled(opts)) throw cancelledError();
        reportProgress(opts, 0.85, 'Offline render (MP4) — mixing voice…');
        var mixed = job.mixAudio(sampleRate);
        var chunkFrames = 1024;
        var audioChain = Promise.resolve();
        for (var off = 0; off < mixed.totalSamples; off += chunkFrames) {
          (function (offset) {
            audioChain = audioChain.then(function () {
              if (encodeError) throw encodeError;
              if (isCancelled(opts)) throw cancelledError();
              var count = Math.min(chunkFrames, mixed.totalSamples - offset);
              var data = new Float32Array(count * 2);
              data.set(mixed.left.subarray(offset, offset + count), 0);
              data.set(mixed.right.subarray(offset, offset + count), count);
              var audioData = new window.AudioData({
                format: 'f32-planar', sampleRate: sampleRate,
                numberOfFrames: count, numberOfChannels: 2,
                timestamp: Math.round(offset / sampleRate * 1000000),
                data: data
              });
              audioEncoder.encode(audioData);
              audioData.close();
              return waitQueue(audioEncoder);
            });
          })(off);
        }
        return audioChain;
      }).then(function () {
        return Promise.all([flushWithTimeout(videoEncoder), flushWithTimeout(audioEncoder)]);
      }).then(function () {
        videoEncoder.close(); audioEncoder.close();
        if (encodeError) throw encodeError;
        if (isCancelled(opts)) throw cancelledError();
        if (!videoSamples.length || !audioSamples.length || !avcC) {
          throw new Error('Offline encoder produced no ' +
            (!videoSamples.length ? 'video' : !audioSamples.length ? 'audio' : 'codec config') + '.');
        }
        videoSamples.sort(function (x, y) { return x.timestampUs - y.timestampUs; });
        audioSamples.sort(function (x, y) { return x.timestampUs - y.timestampUs; });
        reportProgress(opts, 0.95, 'Offline render (MP4) — assembling MP4…');
        var bytes = muxMp4(
          { samples: videoSamples, avcC: avcC, width: width, height: height },
          { samples: audioSamples, codec: audioPick.codec,
            description: audioDescription || new Uint8Array([0x11, 0x90]),
            sampleRate: sampleRate, channels: 2 },
          job.totalSecs);
        var blob = new Blob([bytes], { type: 'video/mp4' });
        reportProgress(opts, 1, 'Done — offline MP4 render, voice and picture locked.');
        updateRenderState(1, 'done', 'done');
        return {
          blob: blob, mimeType: 'video/mp4',
          renderMs: performance.now() - job.startedAt,
          durationMs: job.totalSecs * 1000, format: 'mp4',
          width: width, height: height,
          chunks: videoSamples.length,
          bytesPerSecond: Math.round(blob.size / Math.max(1, job.totalSecs)),
          recorderMimeType: videoConfig.codec + ' + ' + audioPick.codec + ' (WebCodecs offline)',
          audioTrack: job.audioTrack || 'voice+sfx+bed (offline mix)',
          clock: 'offline timeline', finalizedBy: 'offline',
          timeline: job.timeline || null
        };
      }).catch(function (err) {
        try { videoEncoder.close(); } catch (e) { /* ignore */ }
        try { audioEncoder.close(); } catch (e) { /* ignore */ }
        updateRenderState(null, err.message,
          err.cancelled ? 'cancelled' : 'error');
        lastRenderState.error = err.message;
        throw err;
      });
    });
  }

  function renderVideoOffline(opts) {
    var questions = opts.questions || [];
    if (!questions.length) return Promise.reject(new Error('No questions to render.'));
    var dims = setDims(opts);
    setCur(opts);
    var tpl = template(opts.templateName || 'Default', opts.design, opts);
    var built = buildTimeline(opts);
    beginRenderState('quiz', opts, built.totalSecs, questions.length);
    var slices = [];
    var introStep = 1 / 15;
    for (var it = 0; it < built.introSecs; it += introStep) {
      slices.push([it, Math.min(built.introSecs, it + introStep)]);
    }
    built.timeline.forEach(function (e, ei) {
      slices.push([e.start, e.countdown.start]);
      var step = 0.25;
      for (var ct = e.countdown.start; ct < e.answer.start; ct += step) {
        slices.push([ct, Math.min(e.answer.start, ct + step)]);
      }
      var nextStart = ei + 1 < built.timeline.length
        ? built.timeline[ei + 1].start
        : (built.outro ? built.outro.start : built.totalSecs);
      slices.push([e.answer.start, nextStart]);
    });
    if (built.outro) slices.push([built.outro.start, built.totalSecs]);
    return Promise.all([ensurePhotoBg(opts), ensureUrduFont()]).then(function () {
      setCur(opts);
      return encodeOffline(opts, {
        width: dims.width, height: dims.height, slices: slices,
        totalSecs: built.totalSecs, startedAt: performance.now(),
        timeline: built,
        audioTrack: built.music ? 'voice+sfx+bed (offline mix)'
                                : 'voice+tick+ding, no music bed (fast, offline mix)',
        drawAt: function (ctx, elapsed) {
          return drawScene(ctx, tpl, opts, built, elapsed);
        },
        mixAudio: function (sampleRate) {
          return mixAudioOffline(opts, built, sampleRate);
        }
      });
    });
  }

  /* ---------- render ---------- */

  // opts: {
  //   questions, topic, templateName, format ('fast'|'classic'),
  //   thinkTime (3, 5 or 10 seconds — Settings pick, default 5), narrationSettings,
  //   audio: [ { question, options, answer } AudioBuffer|null ],
  //   introAudio, outroAudio, introTagline,
  //   onProgress(fraction, statusText)
  // }
  // Offline WebCodecs MP4 first (app-style, sync by construction);
  // realtime MediaRecorder WebM only as fallback for browsers
  // without WebCodecs H.264.
  function validateQuestions(questions) {
    (questions || []).forEach(function (q, i) {
      if (!q || !String(q.question || '').trim() ||
          !Array.isArray(q.options) || q.options.length !== 4 ||
          q.options.some(function (o) { return !String(o == null ? '' : o).trim(); }) ||
          'ABCD'.indexOf(String(q.correct || '').trim().toUpperCase()) < 0) {
        throw new Error('Sawal ' + (i + 1) + ' kharab hai — question, exactly 4 options aur correct A-D lazmi hain.');
      }
      q.correct = String(q.correct).trim().toUpperCase();
    });
  }
  function renderVideo(opts) {
    opts = opts || {};
    validateQuestions(opts.questions);
    setDims(opts); setCur(opts);
    return Promise.all([ensurePhotoBg(opts), ensureUrduFont()]).then(function () {
      setCur(opts);
      return renderVideoOffline(opts);
    }).then(function (result) {
      if (result) return result;
      if (isCancelled(opts)) throw cancelledError();
      reportProgress(opts, 0,
        'Offline encoder not available in this browser — realtime WebM fallback (sync not guaranteed).');
      return renderVideoRealtime(opts);
    }).catch(function (err) {
      if (err && err.cancelled) {
        updateRenderState(null, 'cancelled', 'cancelled');
        throw err; // a cancel never falls back to another render
      }
      // Asal ghalti (draw/mux/crash) par realtime dobara nahi chalega —
      // wohi ghalti wahan bhi aayegi aur quota/waqt zaya hoga.
      updateRenderState(null, err.message, 'failed');
      throw err;
    });
  }

  function renderVideoRealtime(opts) {
    return new Promise(function (resolve, reject) {
      var info = getRenderInfo();
      if (!info.mediaRecorder) return reject(new Error('MediaRecorder is not available in this browser.'));
      if (!info.canvasCapture) return reject(new Error('Canvas captureStream is not available in this browser.'));
      var questions = opts.questions || [];
      if (!questions.length) return reject(new Error('No questions to render.'));
      var dims = setDims(opts); setCur(opts);
      var tpl = template(opts.templateName || 'Default', opts.design, opts);
      var thinkTime = normalizeThinkTime(opts.thinkTime);
      var startedAt = performance.now();
      beginRenderState('quiz-realtime', opts, 0, questions.length);

      var canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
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
      canvas.style.cssText = 'position:fixed;right:8px;bottom:8px;width:' + (isWide() ? '192px;height:108px' : '108px;height:192px') + ';opacity:0.05;pointer-events:none;z-index:1';
      if (document.body) { document.body.appendChild(canvas); canvasAttached = true; }

      var audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var audioDest = audioCtx.createMediaStreamDestination();
      var videoStream = canvas.captureStream(15);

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
        // Audio clock ONLY when voice plays: visual phase and voice
        // share it, so they cannot drift apart. (A wall-clock floor
        // was tried and removed — it ran the picture ahead of a
        // lagging audio clock and broke sync.)
        if (clockMode === 'audio') return Math.max(0, audioCtx.currentTime - startCtxTime);
        return Math.max(0, (performance.now() - wallStart) / 1000);
      }

      // Same app-style timeline as the offline render.
      var built = buildTimeline(opts);
      lastRenderState.totalSecs = built.totalSecs;
      var timeline = built.timeline;
      var introSecs = built.introSecs;
      var totalSecs = built.totalSecs;
      var hasVoice = !!opts.introAudio || !!opts.outroAudio || timeline.some(function (e) {
        return e.questionSeg.buffer || (e.optionsSeg && e.optionsSeg.buffer) || e.answer.buffer;
      });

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
        setCur(opts); drawIntroFrame(ctx, 0, opts); // first frame = channel intro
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
              wallStart = performance.now();
              startCtxTime = audioCtx.currentTime + 0.25;
              stream = new MediaStream(
                videoStream.getVideoTracks().concat(audioDest.stream.getAudioTracks()));
              if (opts.introAudio) playBuffer(opts.introAudio, startCtxTime + 0.8);
              timeline.forEach(function (entry) {
                playBuffer(entry.questionSeg.buffer, startCtxTime + entry.questionSeg.start);
                if (entry.optionsSeg) playBuffer(entry.optionsSeg.buffer, startCtxTime + entry.optionsSeg.start);
                playBuffer(entry.answer.buffer, startCtxTime + entry.answer.start);
              });
              if (built.outro && built.outro.buffer) {
                playBuffer(built.outro.buffer, startCtxTime + built.outro.voiceAt);
              }
            } else {
              clockMode = 'wall';
              audioMode = hasVoice
                ? 'video-only — AudioContext suspended (voice could not play)'
                : 'video-only — no voice (no key), audio track omitted';
              wallStart = performance.now();
              stream = videoStream;
            }
            try {
              recorder = new MediaRecorder(stream, mimeType ? { mimeType: mimeType, videoBitsPerSecond: 2200000 } : undefined);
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
        // Never throw away a recorded video: settle from chunks.
        if (!settled && chunks.length) { settleFromChunks('deadline'); return; }
        if (!settled) fail(new Error(
          'Render timed out — the recorder did not finish within ' +
          Math.round(totalSecs + OVERALL_DEADLINE_EXTRA_MS / 1000) +
          's for a ' + totalSecs.toFixed(1) + 's video. ' +
          '(chunks: ' + chunks.length + ', recorder: ' +
          (recorder ? recorder.state : '(none)') + ', audio: ' + audioMode + '). ' +
          'Try Chrome on Android or desktop Chrome.'));
      }, totalSecs * 1600 + 60000);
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
        updateRenderState(1, 'done (realtime WebM)', 'done');
        resolve({
          blob: blob,
          mimeType: blob.type,
          width: dims.width, height: dims.height,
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
        var scene = sceneAt(built, elapsed);
        return {
          entry: scene.entry,
          phase: scene.kind === 'countdown' ? 'countdown'
            : scene.kind === 'answer' || scene.kind === 'outro' ? 'answer' : 'question',
          countdownLeft: scene.countdownLeft || thinkTime,
          countdownTotal: thinkTime
        };
      }

      var stopped = false;
      function tick() {
        if (isCancelled(opts)) {
          updateRenderState(null, 'cancelled', 'cancelled');
          return fail(cancelledError());
        }
        var elapsed = elapsedNow();
        var f = frameAt(elapsed);
        W = dims.width; H = dims.height;
        drawScene(ctx, tpl, opts, built, elapsed);
        reportProgress(opts, Math.min(1, elapsed / totalSecs),
            'Realtime WebM fallback — rendering question ' + (f.entry.index + 1) + ' of ' + questions.length +
            ' — ' + f.phase + ' (' + Math.round(elapsed) + 's / ' + Math.round(totalSecs) + 's)' +
            ' · ' + diagText());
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
    if (ctx.canvas && ctx.canvas.width) { W = ctx.canvas.width; H = ctx.canvas.height; }
    if (state.lang) CUR.lang = state.lang === 'ur' ? 'ur' : 'en';
    if (state.channelName || state.channel) CUR.channelName = state.channelName || state.channel;
    if (state.tagline) CUR.tagline = state.tagline;
    if (state.photoImg) CUR.photoImg = state.photoImg;
    var item = state.item;
    var F = window.OneStudioFinance;
    // Background: navy gradient.
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, FIN.bg);
    grad.addColorStop(1, FIN.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    drawPhotoBg(ctx);

    // Rich, NOT plain (owner order 2026-12-10 "Finance ka design
    // SADA ni rkhna"): radial gold glow behind the top, a subtle dot
    // pattern, and a decorative double gold frame with corner
    // ornaments. All decoration stays low-alpha so the question and
    // the number keep full contrast.
    var glow = ctx.createRadialGradient(W / 2, 110, 40, W / 2, 110, 760);
    glow.addColorStop(0, 'rgba(240,180,40,0.22)');
    glow.addColorStop(1, 'rgba(240,180,40,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, 900);
    ctx.fillStyle = 'rgba(240,180,40,0.05)';
    for (var dy = 240; dy < H - 200; dy += 110) {
      for (var dx = 90; dx < W; dx += 110) {
        ctx.beginPath();
        ctx.arc(dx, dy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Double gold frame.
    ctx.strokeStyle = 'rgba(240,180,40,0.55)';
    ctx.lineWidth = 3;
    roundRect(ctx, 28, 28, W - 56, H - 56, 28);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(240,180,40,0.25)';
    ctx.lineWidth = 2;
    roundRect(ctx, 44, 44, W - 88, H - 88, 20);
    ctx.stroke();
    // Corner ornaments: gold L-corners on the outer frame.
    ctx.strokeStyle = FIN.gold;
    ctx.lineWidth = 8;
    var cl = 84, ci = 28;
    [[ci, ci, 1, 1], [W - ci, ci, -1, 1], [ci, H - ci, 1, -1], [W - ci, H - ci, -1, -1]].forEach(function (c) {
      ctx.beginPath();
      ctx.moveTo(c[0] + c[2] * cl, c[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(c[0], c[1] + c[3] * cl);
      ctx.stroke();
    });

    // Top pill: "Sawal 1/8" / "Question 1/8" — gold pill, navy text.
    var pillText = state.lang === 'ur'
      ? '\u0633\u0648\u0627\u0644 ' + (state.index + 1) + '/' + state.total
      : F.pillLabel(state.index, state.total, state.lang);
    ctx.font = fontStr(800, 44);
    var pillW = ctx.measureText(pillText).width + 90;
    var pillH = 84;
    var pillX = (W - pillW) / 2;
    var pillY = 72;
    // Richer pill: gold gradient + soft shadow.
    var pillGrad = ctx.createLinearGradient(0, pillY, 0, pillY + pillH);
    pillGrad.addColorStop(0, '#f7c948');
    pillGrad.addColorStop(0.55, FIN.gold);
    pillGrad.addColorStop(1, '#d99a06');
    ctx.fillStyle = pillGrad;
    ctx.shadowColor = 'rgba(0,0,0,0.40)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 6;
    roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = FIN.bg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, W / 2, pillY + pillH / 2 + 2);
    ctx.textBaseline = 'alphabetic';

    // Progress dots for Q n/total under the pill (gold filled up to
    // the current item, outlined after) — replaces the plain rule.
    var dotN = Math.max(1, state.total || 1);
    var dotGap = 30, dotR = 9;
    var dotsW = dotN * dotGap - (dotGap - dotR * 2);
    var dotX0 = (W - dotsW) / 2 + dotR;
    var dotY = pillY + pillH + 42;
    for (var di = 0; di < dotN; di++) {
      var done = di < state.index + (state.phase === 'answer' ? 1 : 0);
      ctx.beginPath();
      ctx.arc(dotX0 + di * dotGap, dotY, dotR, 0, Math.PI * 2);
      if (done) {
        ctx.fillStyle = FIN.gold;
        ctx.fill();
      } else {
        ctx.strokeStyle = 'rgba(240,180,40,0.55)';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }

    if (state.phase === 'question') {
      // Question screen: big white question, centred, with a soft
      // shadow for depth over the glow + a gold rule under the block.
      ctx.fillStyle = FIN.white;
      ctx.textAlign = 'center';
      if (textUrdu(item.question)) ctx.direction = 'rtl';
      var finFit = fitLines(ctx, item.question, W - 200, isWide() ? 420 : 900,
        isWide() ? 62 : 76, 700, 28);
      var blockH = finFit.height;
      var startY = H / 2 - blockH / 2 + 40;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
      drawFitTop(ctx, finFit, W / 2, startY);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = FIN.gold;
      ctx.globalAlpha = 0.8;
      ctx.fillRect(W / 2 - 110, startY + blockH + 44, 220, 5);
      ctx.globalAlpha = 1;
    } else {
      // Answer screen: HUGE number in a gold-framed card, reason line
      // below the card. The number gets a gold gradient + shadow.
      var cardY = isWide() ? 300 : 560, cardH = isWide() ? 380 : 560;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.strokeStyle = FIN.gold;
      ctx.lineWidth = 4;
      roundRect(ctx, 80, cardY, W - 160, cardH, 36);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(240,180,40,0.35)';
      ctx.lineWidth = 2;
      roundRect(ctx, 96, cardY + 16, W - 192, cardH - 32, 28);
      ctx.stroke();
      var numSize = 220;
      ctx.font = fontStr(800, numSize);
      while (numSize > 120 && ctx.measureText(item.number).width > W - 120) {
        numSize -= 10;
        ctx.font = fontStr(800, numSize);
      }
      var numGrad = ctx.createLinearGradient(0, cardY + 90, 0, cardY + 90 + numSize);
      numGrad.addColorStop(0, '#ffe08a');
      numGrad.addColorStop(0.55, FIN.gold);
      numGrad.addColorStop(1, '#d99a06');
      ctx.fillStyle = numGrad;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.textAlign = 'center';
      ctx.fillText(item.number, W / 2, cardY + cardH / 2 + numSize * 0.36);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = FIN.white;
      ctx.textAlign = 'center';
      if (textUrdu(item.reason)) ctx.direction = 'rtl';
      var rFit2 = fitLines(ctx, item.reason, W - 200,
        Math.max(90, H - 300 - (cardY + cardH)), isWide() ? 44 : 54, 600, 22);
      drawFitTop(ctx, rFit2, W / 2, cardY + cardH + (isWide() ? 36 : 48));
      ctx.direction = 'ltr';
    }

    drawChannelLogo(ctx, W / 2, H - (isWide() ? 168 : 262));
    // Footer: channel name on every screen.
    var channel = (state.channel || state.channelName || '').trim() || channelName();
    ctx.fillStyle = FIN.gold;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(140, H - 150, W - 280, 2);
    ctx.globalAlpha = 1;
    ctx.font = fontStr(700, 34);
    ctx.textAlign = 'center';
    var chW = ctx.measureText(channel).width;
    ctx.fillStyle = FIN.gold;
    ctx.fillText('◆', W / 2 - chW / 2 - 44, H - 84);
    ctx.fillText('◆', W / 2 + chW / 2 + 44, H - 84);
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
  function buildFinanceTimeline(opts) {
    var items = opts.items || [];
    var lang = opts.lang === 'en' ? 'en' : 'ur';
    var F = window.OneStudioFinance;
    var fp = formatParams(opts);
    var introSecs = fp.intro;
    if (opts.introAudio) introSecs = Math.max(fp.intro, 0.8 + opts.introAudio.duration + 0.3);
    var timeline = [];
    var t = introSecs;
    items.forEach(function (item, ii) {
      var a = (opts.audio && opts.audio[ii]) || {};
      var qSecs = a.question ? a.question.duration
        : estimateSpeechSeconds(F.questionSpeech(item, lang, ii));
      var aSecs = a.answer ? a.answer.duration
        : Math.max(3, estimateSpeechSeconds(F.answerSpeech(item, lang)));
      var entry = {
        item: item, index: ii, start: t,
        question: { start: t, dur: qSecs, buffer: a.question || null },
        answer: { start: t + qSecs + fp.gap, dur: aSecs, buffer: a.answer || null }
      };
      timeline.push(entry);
      t = entry.answer.start + aSecs + fp.tail;
    });
    var outro = null;
    if (opts.outroAudio || opts.outroSecs) {
      var oDur = opts.outroAudio ? 0.3 + opts.outroAudio.duration + 0.5 : opts.outroSecs;
      outro = { start: t, dur: oDur, buffer: opts.outroAudio || null, voiceAt: t + 0.3 };
      t += oDur;
    }
    return { timeline: timeline, totalSecs: t, introSecs: introSecs,
             outro: outro, format: fp.format, gapSecs: fp.gap,
             tailSecs: fp.tail, music: fp.music, lang: lang };
  }
  function financeSceneAt(built, elapsed) {
    if (elapsed < built.introSecs) return { kind: 'intro', entry: built.timeline[0] || null };
    for (var i = 0; i < built.timeline.length; i++) {
      var e = built.timeline[i];
      if (elapsed < e.answer.start) return { kind: 'question', entry: e };
      if (elapsed < e.answer.start + e.answer.dur + built.tailSecs) {
        return { kind: 'answer', entry: e };
      }
    }
    if (built.outro && elapsed < built.outro.start + built.outro.dur) {
      return { kind: 'outro', entry: built.timeline[built.timeline.length - 1] || null };
    }
    return { kind: 'answer', entry: built.timeline[built.timeline.length - 1] };
  }
  function drawFinanceScene(ctx, opts, built, elapsed) {
    setCur(opts);
    var sc = financeSceneAt(built, elapsed);
    var introT = built.introSecs > 0
      ? Math.min(elapsed, built.introSecs) / built.introSecs * INTRO_SECS : INTRO_SECS;
    if (sc.kind === 'intro' || sc.kind === 'outro') {
      drawIntroFrame(ctx, sc.kind === 'outro' ? INTRO_SECS - 0.05
        : Math.min(introT, INTRO_SECS - 0.05), opts);
      return sc;
    }
    drawFinanceFrame(ctx, {
      item: sc.entry.item, index: sc.entry.index,
      total: (opts.items || []).length, lang: built.lang,
      phase: sc.kind, channel: opts.channel || opts.channelName || '',
      channelName: opts.channelName, tagline: opts.tagline,
      photoImg: opts._photoImg
    });
    return sc;
  }
  // Offline finance audio: voice placed sample-exactly on the same
  // timeline the frames use; classic adds the soft bed + answer
  // ding, fast keeps the ding only. One mixed buffer = exact sync.
  function mixFinanceAudioOffline(opts, built, sampleRate) {
    var totalSamples = Math.ceil(built.totalSecs * sampleRate);
    var left = new Float32Array(totalSamples);
    var right = new Float32Array(totalSamples);
    var voiceSpans = [];
    function place(buffer, atSecs, gain) {
      if (!buffer) return;
      voiceSpans.push([atSecs, atSecs + buffer.duration]);
      var srcRate = buffer.sampleRate;
      var ch0 = buffer.getChannelData(0);
      var ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
      var start = Math.round(atSecs * sampleRate);
      var count = Math.floor(buffer.duration * sampleRate);
      for (var i = 0; i < count; i++) {
        var pos = i * srcRate / sampleRate;
        var i0 = Math.floor(pos), frac = pos - i0;
        var i1 = Math.min(ch0.length - 1, i0 + 1);
        var o = start + i;
        if (o >= 0 && o < totalSamples) {
          left[o] += (ch0[i0] * (1 - frac) + ch0[i1] * frac) * gain;
          right[o] += (ch1[i0] * (1 - frac) + ch1[i1] * frac) * gain;
        }
      }
    }
    if (opts.introAudio) place(opts.introAudio, 0.8, 0.95);
    built.timeline.forEach(function (e) {
      place(e.question.buffer, e.question.start, 0.95);
      place(e.answer.buffer, e.answer.start, 0.95);
    });
    if (built.outro && built.outro.buffer) place(built.outro.buffer, built.outro.voiceAt, 0.95);
    if (built.music) {
      var chords = [[220, 261.63, 329.63], [174.61, 220, 261.63],
                    [196, 246.94, 293.66], [164.81, 196, 246.94]];
      var bedGain = 0;
      for (var n = 0; n < totalSamples; n++) {
        var secs = n / sampleRate;
        var inVoice = voiceSpans.some(function (sp) {
          return secs >= sp[0] - 0.15 && secs <= sp[1] + 0.15;
        });
        bedGain += ((inVoice ? 0.016 : 0.042) - bedGain) * 0.0004;
        var chord = chords[Math.floor(secs / 4) % chords.length];
        var v = 0;
        for (var c = 0; c < chord.length; c++) {
          v += Math.sin(2 * Math.PI * chord[c] * secs + c * 1.3);
        }
        v = v / chord.length * bedGain;
        left[n] += v; right[n] += v;
      }
    }
    built.timeline.forEach(function (e) {
      var start = Math.round(e.answer.start * sampleRate);
      var count = Math.floor(0.6 * sampleRate);
      for (var i = 0; i < count; i++) {
        var o = start + i;
        if (o < 0 || o >= totalSamples) continue;
        var env = Math.exp(-i / (sampleRate * 0.6 * 0.35));
        var v = Math.sin(2 * Math.PI * 1318.5 * i / sampleRate) * 0.10 * env;
        left[o] += v; right[o] += v;
      }
    });
    for (var m = 0; m < totalSamples; m++) {
      left[m] = Math.max(-0.98, Math.min(0.98, left[m]));
      right[m] = Math.max(-0.98, Math.min(0.98, right[m]));
    }
    return { left: left, right: right, sampleRate: sampleRate, totalSamples: totalSamples };
  }
  function renderFinanceVideoOffline(opts) {
    var items = opts.items || [];
    if (!items.length) return Promise.reject(new Error('No finance items to render.'));
    var dims = setDims(opts);
    if (!opts.lang) opts.lang = 'ur';
    setCur(opts);
    var built = buildFinanceTimeline(opts);
    beginRenderState('finance', opts, built.totalSecs, items.length);
    var slices = [];
    var introStep = 1 / 15;
    for (var it = 0; it < built.introSecs; it += introStep) {
      slices.push([it, Math.min(built.introSecs, it + introStep)]);
    }
    built.timeline.forEach(function (e) {
      slices.push([e.question.start, e.answer.start]);
      var next = built.timeline[e.index + 1]
        ? built.timeline[e.index + 1].start
        : (built.outro ? built.outro.start : built.totalSecs);
      slices.push([e.answer.start, next]);
    });
    if (built.outro) slices.push([built.outro.start, built.totalSecs]);
    return Promise.all([ensurePhotoBg(opts), ensureUrduFont()]).then(function () {
      setCur(opts);
      return encodeOffline(opts, {
        width: dims.width, height: dims.height, slices: slices,
        totalSecs: built.totalSecs, startedAt: performance.now(),
        timeline: built,
        audioTrack: built.music ? 'voice+ding+bed (offline mix)'
                                : 'voice+ding, no music bed (fast, offline mix)',
        drawAt: function (ctx, elapsed) {
          var sc = drawFinanceScene(ctx, opts, built, elapsed);
          return { kind: sc.kind, key: sc.kind === 'answer' || sc.kind === 'question' };
        },
        mixAudio: function (sampleRate) {
          return mixFinanceAudioOffline(opts, built, sampleRate);
        }
      });
    });
  }
  // Finance: offline frame-by-frame MP4 first (same WebCodecs path
  // as quiz, exact sync); realtime WebM only when WebCodecs is
  // unavailable, and the progress line says so.
  function renderFinanceVideo(opts) {
    opts = opts || {};
    setDims(opts); setCur(opts);
    return Promise.all([ensurePhotoBg(opts), ensureUrduFont()]).then(function () {
      setCur(opts);
      return renderFinanceVideoOffline(opts);
    }).then(function (result) {
      if (result) return result;
      if (isCancelled(opts)) throw cancelledError();
      reportProgress(opts, 0,
        'Offline encoder not available in this browser — realtime WebM fallback (sync not guaranteed).');
      return renderFinanceVideoRealtime(opts);
    }).catch(function (err) {
      if (err && err.cancelled) {
        updateRenderState(null, 'cancelled', 'cancelled');
        throw err;
      }
      updateRenderState(null, err.message, 'failed');
      throw err;
    });
  }
  function renderFinanceVideoRealtime(opts) {
    return new Promise(function (resolve, reject) {
      var info = getRenderInfo();
      if (!info.mediaRecorder) return reject(new Error('MediaRecorder is not available in this browser.'));
      if (!info.canvasCapture) return reject(new Error('Canvas captureStream is not available in this browser.'));
      var items = opts.items || [];
      if (!items.length) return reject(new Error('No finance items to render.'));
      var lang = opts.lang === 'en' ? 'en' : 'ur';
      opts.lang = lang;
      var channel = opts.channel || opts.channelName || '';
      var startedAt = performance.now();
      var F = window.OneStudioFinance;
      var dims = setDims(opts); setCur(opts);
      beginRenderState('finance-realtime', opts, 0, items.length);

      var canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      var ctx = canvas.getContext('2d');

      var canvasAttached = false;
      function detachCanvas() {
        if (canvasAttached && canvas.parentNode) canvas.parentNode.removeChild(canvas);
        canvasAttached = false;
      }
      canvas.style.cssText = 'position:fixed;right:8px;bottom:8px;width:' + (isWide() ? '192px;height:108px' : '108px;height:192px') + ';opacity:0.05;pointer-events:none;z-index:1';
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

      var built = buildFinanceTimeline(opts);
      var timeline = built.timeline;
      var introSecs = built.introSecs;
      var totalSecs = built.totalSecs;
      lastRenderState.totalSecs = totalSecs;
      var hasVoice = !!opts.introAudio || !!opts.outroAudio ||
        timeline.some(function (e) { return e.question.buffer || e.answer.buffer; });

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
        setCur(opts); drawIntroFrame(ctx, 0, opts);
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
              if (opts.introAudio) playBuffer(opts.introAudio, startCtxTime + 0.8);
              timeline.forEach(function (entry) {
                playBuffer(entry.question.buffer, startCtxTime + entry.question.start);
                playBuffer(entry.answer.buffer, startCtxTime + entry.answer.start);
              });
              if (built.outro && built.outro.buffer) {
                playBuffer(built.outro.buffer, startCtxTime + built.outro.voiceAt);
              }
            } else {
              clockMode = 'wall';
              audioMode = hasVoice
                ? 'video-only — AudioContext suspended (voice could not play)'
                : 'video-only — no voice (no key), audio track omitted';
              wallStart = performance.now();
              stream = videoStream;
            }
            try {
              recorder = new MediaRecorder(stream, mimeType ? { mimeType: mimeType, videoBitsPerSecond: 2200000 } : undefined);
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
        updateRenderState(1, 'done (realtime WebM)', 'done');
        resolve({
          blob: blob,
          mimeType: blob.type,
          width: dims.width, height: dims.height,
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

      var stopped = false;
      function tick() {
        if (isCancelled(opts)) {
          updateRenderState(null, 'cancelled', 'cancelled');
          return fail(cancelledError());
        }
        var elapsed = elapsedNow();
        W = dims.width; H = dims.height;
        var sc = drawFinanceScene(ctx, opts, built, elapsed);
        var idx = sc.entry ? sc.entry.index : 0;
        reportProgress(opts, Math.min(1, elapsed / totalSecs),
          'Realtime WebM fallback — rendering number ' + (idx + 1) + ' of ' + items.length +
          ' — ' + sc.kind + ' (' + Math.round(elapsed) + 's / ' + Math.round(totalSecs) + 's)' +
          ' · ' + diagText());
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
  function previewFinanceFrameDataURL(item, lang, channel, phase, opts) {
    opts = opts || {};
    var dims = setDims(opts);
    setCur(Object.assign({}, opts, { lang: lang || opts.lang || 'ur',
      channelName: channel || opts.channelName }));
    var canvas = document.createElement('canvas');
    canvas.width = dims.width;
    canvas.height = dims.height;
    drawFinanceFrame(canvas.getContext('2d'), {
      item: item, index: 0, total: 1, lang: lang || 'ur',
      phase: phase || 'answer', channel: channel || '',
      channelName: opts.channelName, tagline: opts.tagline,
      photoImg: opts._photoImg
    });
    return canvas.toDataURL('image/png');
  }

  /* Light single-frame preview: draws ONE frame onto the caller's
     canvas — no audio, no encode, no voice request. opts:
     { templateName, design, aspect ('9:16'|'16:9'), lang,
       channelName, tagline, photoBg (data URL/Image), topic, title,
       phase ('question'|'countdown'|'answer'), thinkTime,
       countdownLeft, index, total }
     Returns the canvas. If photoBg is a data URL that has not
     loaded yet, the frame redraws itself once the image arrives. */
  function previewFrame(canvas, question, opts) {
    opts = opts || {};
    canvas = canvas || document.createElement('canvas');
    var dims = setDims(opts);
    canvas.width = dims.width;
    canvas.height = dims.height;
    setCur(opts);
    var tt = normalizeThinkTime(opts.thinkTime);
    function draw() {
      W = dims.width; H = dims.height;
      setCur(opts);
      drawFrame(canvas.getContext('2d'),
        template(opts.templateName || 'Default', opts.design, opts), {
          question: question,
          index: opts.index || 0, total: opts.total || 1,
          topic: opts.topic || '', title: opts.title || opts.topic || '',
          lang: opts.lang, channelName: opts.channelName || opts.channel,
          tagline: opts.tagline || opts.introTagline,
          photoImg: opts._photoImg,
          phase: opts.phase || 'question',
          countdownLeft: opts.countdownLeft == null ? tt : opts.countdownLeft,
          countdownTotal: tt
        });
    }
    draw();
    if (opts.photoBg && !opts._photoImg) {
      ensurePhotoBg(opts).then(function (img) { if (img) draw(); });
    }
    // Nastaleeq load hote hi preview dobara bane, taake pehla
    // aam-font wala frame na reh jaye (owner 2026-12-24).
    ensureUrduFont().then(function () { draw(); });
    return canvas;
  }

  // Static preview frame of one question (data URL) — used by the
  // Preview button's first paint before the 1-question video is ready.
  // For the Top 100 look the topic doubles as the header title.
  // Optional 8th arg opts carries aspect/lang/channelName/tagline/
  // photoBg/optionStyle/timerStyle (see previewFrame).
  function previewFrameDataURL(question, templateName, topic, thinkTime, design, phase, countdownLeft, opts) {
    var canvas = previewFrame(document.createElement('canvas'), question,
      Object.assign({}, opts, {
        templateName: templateName, topic: topic, title: topic,
        thinkTime: thinkTime, design: design, phase: phase,
        countdownLeft: countdownLeft
      }));
    // JPEG preview: PNG se bohat halki, phone par hang nahi karti.
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  window.OneStudioRender = {
    WIDTH: 1080,
    HEIGHT: 1920,
    templateNames: templateNames,
    templateMeta: templateMeta,
    getRenderInfo: getRenderInfo,
    estimateSpeechSeconds: estimateSpeechSeconds,
    renderVideo: renderVideo,
    renderVideoOffline: renderVideoOffline,
    renderVideoRealtime: renderVideoRealtime,
    buildTimeline: buildTimeline,
    buildFinanceTimeline: buildFinanceTimeline,
    formatParams: formatParams,
    dimsForAspect: dimsForAspect,
    normalizeThinkTime: normalizeThinkTime,
    offlineSupported: offlineSupported,
    previewFrame: previewFrame,
    previewFrameDataURL: previewFrameDataURL,
    drawFrame: drawFrame,
    renderFinanceVideo: renderFinanceVideo,
    renderFinanceVideoOffline: renderFinanceVideoOffline,
    renderFinanceVideoRealtime: renderFinanceVideoRealtime,
    drawFinanceFrame: drawFinanceFrame,
    previewFinanceFrameDataURL: previewFinanceFrameDataURL,
    drawIntroFrame: drawIntroFrame,
    drawChannelLogo: drawChannelLogo,
    INTRO_SECS: INTRO_SECS,
    // In-memory progress of the current/last render. NOTE: true
    // resume across a refresh is impossible for a canvas encode —
    // this state only reports where a render is/stopped, and
    // cancelCurrent() (or opts.cancelFlag) stops it cleanly.
    lastRenderState: lastRenderState,
    cancelCurrent: function () {
      if (currentCancelFlag) currentCancelFlag.cancelled = true;
      updateRenderState(null, 'cancel requested', 'cancelling');
    }
  };
})();
