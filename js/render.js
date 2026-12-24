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
  function template(name, design) {
    var base = TEMPLATES[name] || TEMPLATES['Default'];
    if (!design) return base;
    var t = Object.assign({}, base);
    if (design.bg) { t.bg = design.bg; t.bg2 = darker(design.bg, 0.82); }
    if (design.timerStyle) t.timerStyle = design.timerStyle;
    if (design.optStyle && !base.look) {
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
    ctx.font = '800 40px system-ui, sans-serif';
    var tw = ctx.measureText('MONEY QUIZ').width;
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
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    var tx = x + 150, word = 'MONEY QUIZ';
    for (var j = 0; j < word.length; j++) {
      ctx.fillStyle = j >= 6 ? '#f5b731' : '#ffffff';
      ctx.fillText(word[j], tx, y + h / 2 + 2);
      tx += ctx.measureText(word[j]).width;
    }
    ctx.restore();
  }
  function drawIntroFrame(ctx, t, tagline) {
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#14326e'); grad.addColorStop(1, '#0a3a34');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W / 2, 620, 60, W / 2, 620, 780);
    glow.addColorStop(0, 'rgba(56,110,220,0.55)'); glow.addColorStop(1, 'rgba(56,110,220,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, 1400);
    // Rising chart bars + arrow (Style 3).
    var heights = [150, 255, 380], cols = ['#f5b731', '#22c55e', '#93c5fd'], baseY = 860;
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
      var x0 = W / 2 - 220, y0 = 790, x1 = x0 + 490 * ap, y1 = y0 - 300 * ap;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 12; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      if (ap > 0.85) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - 56, y1 + 4); ctx.lineTo(x1 - 14, y1 + 50); ctx.closePath(); ctx.fill();
      }
    }
    // Channel name, letter by letter.
    ctx.font = '800 118px system-ui, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    var word = 'MONEY QUIZ', total = 0, widths = [];
    for (var k = 0; k < word.length; k++) { widths.push(ctx.measureText(word[k]).width + 8); total += widths[k]; }
    var x = (W - total) / 2;
    for (var m = 0; m < word.length; m++) {
      var lp = backOut((t - 1.0 - m * 0.07) / 0.55);
      if (lp > 0.01) {
        ctx.globalAlpha = clamp01(lp);
        ctx.fillStyle = m >= 6 ? '#f5b731' : '#ffffff';
        ctx.fillText(word[m], x, 1030 + (1 - lp) * 70);
        ctx.globalAlpha = 1;
      }
      x += widths[m];
    }
    // Tagline + green rule.
    var tp = easeOut((t - 1.9) / 0.7);
    if (tp > 0) {
      var lw = 700 * easeOut((t - 1.65) / 0.8);
      ctx.fillStyle = 'rgba(34,197,94,' + (0.9 * tp) + ')';
      roundRect(ctx, W / 2 - lw / 2, 1078, lw, 8, 4); ctx.fill();
      ctx.globalAlpha = tp;
      ctx.fillStyle = '#c9d4f5';
      ctx.font = '700 42px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tagline || 'CREDIT SCORE  \u2022  DEBT  \u2022  BUDGETING', W / 2, 1160 + (1 - tp) * 24);
      ctx.globalAlpha = 1;
    }
    // Shine sweep.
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
    ctx.fillStyle = tpl.muted;
    ctx.font = '600 34px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(state.topic || 'One Studio', 64, 96);
    ctx.textAlign = 'right';
    ctx.fillText('Question ' + (state.index + 1) + ' of ' + state.total, W - 64, 96);
  }

  function drawProgress(ctx, tpl, state) {
    ctx.fillStyle = tpl.optionBorder;
    roundRect(ctx, 64, 128, W - 128, 12, 6);
    ctx.fill();
    ctx.fillStyle = tpl.bar;
    roundRect(ctx, 64, 128, (W - 128) * ((state.index + (state.phase === 'answer' ? 1 : 0)) / state.total), 12, 6);
    ctx.fill();
  }

  // Draws the question per tpl.qStyle. Returns the bottom Y of the
  // question area. cardX/cardW are the shared content column.
  function drawQuestion(ctx, tpl, state) {
    var q = state.question;
    var cardX = 56, cardW = W - 112;
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, cardW - 96);
    var cardY = 190;
    var cardH = 120 + qLines.length * 78;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    switch (tpl.qStyle || 'bar') {
      case 'pill':
        ctx.fillStyle = tpl.card;
        roundRect(ctx, cardX, cardY, cardW, cardH, cardH / 2);
        ctx.fill();
        ctx.fillStyle = tpl.ink;
        ctx.textAlign = 'center';
        qLines.forEach(function (line, i) {
          ctx.fillText(line, W / 2, cardY + 100 + i * 78);
        });
        ctx.textAlign = 'left';
        return cardY + cardH;
      case 'bubble':
        ctx.fillStyle = '#ffffff';
        speechBubble(ctx, cardX, cardY, cardW, cardH, 36, cardX + 180);
        ctx.fill();
        ctx.fillStyle = tpl.ink;
        qLines.forEach(function (line, i) {
          ctx.fillText(line, cardX + 48, cardY + 100 + i * 78);
        });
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
        qLines.forEach(function (line, i) {
          ctx.fillText(line, cardX + 48, cardY + 114 + i * 78);
        });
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
        qLines.forEach(function (line, i) {
          ctx.fillText(line, W / 2, cardY + 100 + i * 78);
        });
        ctx.textAlign = 'left';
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
        qLines.forEach(function (line, i) {
          ctx.fillText(line, W / 2, cardY + 100 + i * 78);
        });
        ctx.textAlign = 'left';
        return cardY + cardH;
      case 'plain': {
        ctx.fillStyle = tpl.ink;
        qLines.forEach(function (line, i) {
          ctx.fillText(line, cardX + 48, cardY + 60 + i * 78);
        });
        var plainH = 60 + qLines.length * 78;
        ctx.fillStyle = tpl.accent;
        ctx.fillRect(cardX + 48, cardY + plainH + 10, 200, 8);
        return cardY + plainH + 30;
      }
      case 'frame':
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 5;
        roundRect(ctx, cardX, cardY, cardW, cardH, 28);
        ctx.stroke();
        ctx.fillStyle = tpl.ink;
        qLines.forEach(function (line, i) {
          ctx.fillText(line, cardX + 48, cardY + 100 + i * 78);
        });
        return cardY + cardH;
      default: // bar — the v1 question card, unchanged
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
        qLines.forEach(function (line, i) {
          ctx.fillText(line, cardX + 48, cardY + 100 + i * 78);
        });
        return cardY + cardH;
    }
  }

  // Option rectangles for the template's layout. TILE and CIRCLE
  // need a 2x2 grid to read, so they force grid whatever the layout
  // says (the app's looks do the same).
  function optionRects(tpl, qBottom) {
    var cardX = 56, cardW = W - 112;
    var layout = tpl.layout || 'stack';
    if (tpl.optStyle === 'tile' || tpl.optStyle === 'circle') layout = 'grid';
    var rects = [];
    var i, x, y;
    if (layout === 'grid') {
      var gw = (cardW - 28) / 2, gh = 300, gg = 28;
      for (i = 0; i < 4; i++) {
        x = cardX + (i % 2) * (gw + gg);
        y = qBottom + 48 + Math.floor(i / 2) * (gh + gg);
        rects.push({ x: x, y: y, w: gw, h: gh });
      }
    } else if (layout === 'row') {
      var rw = (cardW - 3 * 20) / 4, rh = 420;
      for (i = 0; i < 4; i++) {
        x = cardX + i * (rw + 20);
        y = qBottom + 48;
        rects.push({ x: x, y: y, w: rw, h: rh });
      }
    } else { // stack
      var sh = tpl.optStyle === 'chip' ? 110 : 148;
      var sg = tpl.optStyle === 'chip' ? 20 : 28;
      for (i = 0; i < 4; i++) {
        rects.push({ x: cardX, y: qBottom + 48 + i * (sh + sg), w: cardW, h: sh });
      }
    }
    return rects;
  }

  function drawOptions(ctx, tpl, state, qBottom) {
    var q = state.question;
    var rects = optionRects(tpl, qBottom);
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
    ctx.arc(r.x + r.w / 2, r.y + 62, 40, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = badgeText;
    ctx.font = '800 48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(LETTERS[i], r.x + r.w / 2, r.y + 64);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = textColor;
    ctx.font = '600 44px system-ui, sans-serif';
    var oLines = wrapText(ctx, opt, r.w - 32);
    var startY = r.y + 150;
    oLines.slice(0, 5).forEach(function (line, li) {
      ctx.fillText(line, r.x + r.w / 2, startY + li * 54);
    });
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
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#ffffff' : (tpl.accentInk || '#ffffff');
      ctx.font = '800 72px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(LETTERS[i], cx, cy - 8);
      ctx.fillStyle = textColor;
      ctx.font = '600 44px system-ui, sans-serif';
      var cLines = wrapText(ctx, opt, rad * 1.5);
      var cStartY = cy + 52;
      cLines.slice(0, 3).forEach(function (line, li) {
        ctx.fillText(line, cx, cStartY + li * 52);
      });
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
      ctx.arc(r.x + r.w / 2, r.y + 76, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeTextT;
      ctx.font = '800 52px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(LETTERS[i], r.x + r.w / 2, r.y + 78);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = textColor;
      ctx.font = '600 52px system-ui, sans-serif';
      var tLines = wrapText(ctx, opt, r.w - 48);
      var tStartY = r.y + 168;
      tLines.slice(0, 3).forEach(function (line, li) {
        ctx.fillText(line, r.x + r.w / 2, tStartY + li * 62);
      });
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
        ctx.fillRect(r.x, r.y, 12, r.h);
      }
    }
    var badgeFill = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.accent;
    var badgeText = state.phase === 'answer' && isCorrect ? tpl.correct : (tpl.accentInk || '#ffffff');
    var badgeR = style === 'chip' ? 34 : 44;
    var badgeX = r.x + (style === 'list' ? 76 : 74);
    ctx.fillStyle = badgeFill;
    ctx.beginPath();
    ctx.arc(badgeX, r.y + r.h / 2, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = badgeText;
    ctx.font = '800 52px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(LETTERS[i], badgeX, r.y + r.h / 2 + 2);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = textColor;
    ctx.font = '600 54px system-ui, sans-serif';
    ctx.textAlign = 'left';
    var textX = r.x + (style === 'list' ? 150 : 150);
    var oLines = wrapText(ctx, opt, r.w - 220);
    var startY = r.y + r.h / 2 - ((oLines.length - 1) * 32);
    oLines.forEach(function (line, li) {
      ctx.fillText(line, textX, startY + li * 64);
    });
  }

  // Countdown phase: RING keeps the v1 ring overlay; BAR draws the
  // app's thin bottom timer bar instead.
  function drawTimer(ctx, tpl, state) {
    if (state.phase !== 'countdown') return;
    if (tpl.timerStyle === 'number') {
      // Sirf bara number — na ring, na bar (Design Studio mock).
      ctx.fillStyle = tpl.ink;
      ctx.font = '900 150px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.ceil(state.countdownLeft)), W / 2, H - 260);
      ctx.textBaseline = 'alphabetic';
      return;
    }
    if ((tpl.timerStyle || 'ring') === 'bar') {
      ctx.fillStyle = tpl.optionBorder && tpl.optionBorder !== 'transparent' ? tpl.optionBorder : 'rgba(0,0,0,0.25)';
      roundRect(ctx, 64, H - 150, W - 128, 18, 9);
      ctx.fill();
      ctx.fillStyle = '#2FBF71';
      roundRect(ctx, 64, H - 150, (W - 128) * (state.countdownLeft / Math.max(1, state.countdownTotal)), 18, 9);
      ctx.fill();
      return;
    }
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

  function drawAnswerLabel(ctx, tpl, state) {
    if (state.phase !== 'answer') return;
    ctx.fillStyle = tpl.accent;
    ctx.font = '800 44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Correct answer: ' + state.question.correct, W / 2, H - 180);
  }

  function drawFooter(ctx, tpl, state) {
    ctx.fillStyle = tpl.muted;
    ctx.font = '500 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('One Studio Web · free, in your browser', W / 2, H - 64);
  }

  function drawFrame(ctx, tpl, state) {
    if (tpl.look) { drawLookFrame(ctx, tpl, state); drawChannelLogo(ctx, W / 2, 22); return; }
    drawBackground(ctx, tpl);
    drawTopBar(ctx, tpl, state);
    drawProgress(ctx, tpl, state);
    var qBottom = drawQuestion(ctx, tpl, state);
    drawOptions(ctx, tpl, state, qBottom);
    drawTimer(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
    drawChannelLogo(ctx, W / 2, 22);
  }

  /* ---------- fixed looks (app TemplateLayout, fixed colours) ---------- */

  function drawLookTop(ctx, tpl, state) {
    drawTopBar(ctx, tpl, state);
    drawProgress(ctx, tpl, state);
  }

  function drawLookFrame(ctx, tpl, state) {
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
    var ACCENTS = ['#3b82f6', '#a855f7', '#f59e0b', '#ec4899'];
    // Static background cached once: redrawing gradient+dots every
    // frame starves the audio clock on weak CPUs and breaks sync.
    if (!drawMoneyQuizLook.bgCache) {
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
      drawMoneyQuizLook.bgCache = bc;
    }
    ctx.drawImage(drawMoneyQuizLook.bgCache, 0, 0);
    // Gold QUESTION pill (logo pill is drawn above by drawFrame).
    var pill = 'QUESTION ' + (state.index + 1) + ' OF ' + state.total;
    ctx.font = '800 40px system-ui, sans-serif';
    var pw = ctx.measureText(pill).width + 72;
    ctx.fillStyle = '#f5b731';
    roundRect(ctx, (W - pw) / 2, 126, pw, 72, 36); ctx.fill();
    ctx.fillStyle = '#1e1804'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(pill, W / 2, 164);
    // Progress bar.
    ctx.fillStyle = '#33456e'; roundRect(ctx, 90, 224, W - 180, 14, 7); ctx.fill();
    var prog = (state.index + (state.phase === 'answer' ? 1 : 0.5)) / Math.max(1, state.total);
    ctx.fillStyle = '#22c55e'; roundRect(ctx, 90, 224, (W - 180) * prog, 14, 7); ctx.fill();
    // Glass question card.
    ctx.font = '700 56px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 220);
    var cardY = 272, cardH = 64 + qLines.length * 72;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 10;
    var cg = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
    cg.addColorStop(0, '#173069'); cg.addColorStop(1, '#0d1e48');
    ctx.fillStyle = cg; roundRect(ctx, 64, cardY, W - 128, cardH, 32); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(147,197,253,0.6)'; ctx.lineWidth = 3;
    roundRect(ctx, 64, cardY, W - 128, cardH, 32); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'alphabetic';
    qLines.forEach(function (line, i) { ctx.fillText(line, W / 2, cardY + 78 + i * 72); });
    // Attractive 2x2 option cards.
    var oy = cardY + cardH + 44, ow = (W - 128 - 32) / 2, oh = 330;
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
      ctx.fillStyle = og; roundRect(ctx, x, y, ow, oh, 30); ctx.fill();
      ctx.restore();
      if (!isCorrect) {
        ctx.strokeStyle = isDim ? 'rgba(90,105,150,0.6)' : ACCENTS[i]; ctx.lineWidth = 5;
        roundRect(ctx, x, y, ow, oh, 30); ctx.stroke();
      }
      // Accent stripe.
      ctx.fillStyle = isCorrect ? '#ffffff' : (isDim ? '#5a6996' : ACCENTS[i]);
      ctx.save(); roundRect(ctx, x, y, ow, oh, 30); ctx.clip();
      ctx.fillRect(x, y, 22, oh); ctx.restore();
      // Round letter badge, gradient.
      var bx = x + ow / 2, by = y + 78, br = 46;
      var bg2 = ctx.createLinearGradient(0, by - br, 0, by + br);
      if (isCorrect) { bg2.addColorStop(0, '#ffffff'); bg2.addColorStop(1, '#d1fae5'); }
      else if (isDim) { bg2.addColorStop(0, '#475578'); bg2.addColorStop(1, '#33415f'); }
      else { bg2.addColorStop(0, lighter(ACCENTS[i], 0.25)); bg2.addColorStop(1, darker(ACCENTS[i], 0.65)); }
      ctx.fillStyle = bg2;
      ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = isCorrect ? '#15803d' : '#ffffff';
      ctx.font = '800 52px system-ui, sans-serif'; ctx.textBaseline = 'middle';
      ctx.fillText(LETTERS[i], bx, by + 3);
      // Option text.
      ctx.fillStyle = isCorrect ? '#ffffff' : (isDim ? '#94a3c4' : '#141c36');
      ctx.font = '700 46px system-ui, sans-serif';
      var lines = wrapText(ctx, opt, ow - 72).slice(0, 4);
      lines.forEach(function (line, li) {
        ctx.fillText(line, bx, y + 178 + li * 58);
      });
      ctx.textBaseline = 'alphabetic';
      if (isCorrect) {
        var cx = x + ow - 52, cy = y + 52;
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
    if (state.phase === 'countdown') {
      var cx2 = W / 2, cy2 = Math.min(H - 150, bottomY + 130), rr = 92;
      ctx.fillStyle = 'rgba(8,20,48,0.92)';
      ctx.beginPath(); ctx.arc(cx2, cy2, rr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#f5b731'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(cx2, cy2, rr, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(cx2, cy2, rr, -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (state.countdownLeft / Math.max(1, state.countdownTotal)));
      ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.font = '800 84px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.ceil(state.countdownLeft)), cx2, cy2 + 4);
      ctx.textBaseline = 'alphabetic';
    } else if (state.phase === 'answer') {
      ctx.fillStyle = '#22c55e'; ctx.font = '800 48px system-ui, sans-serif';
      ctx.fillText('CORRECT ANSWER: ' + q.correct, W / 2, Math.min(H - 90, bottomY + 110));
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
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 112 - 96);
    var cardY = 190, cardH = 130 + qLines.length * 78;
    ctx.fillStyle = '#ffffff';
    speechBubble(ctx, 56, cardY, W - 112, cardH, 36, 236);
    ctx.fill();
    ctx.fillStyle = tpl.ink;
    ctx.textAlign = 'left';
    qLines.forEach(function (line, i) {
      ctx.fillText(line, 104, cardY + 100 + i * 78);
    });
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
      ctx.font = '800 72px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(LETTERS[i], cx, cy - 8);
      ctx.font = '600 44px system-ui, sans-serif';
      var lines = wrapText(ctx, opt, 220);
      lines.slice(0, 3).forEach(function (line, li) {
        ctx.fillText(line, cx, cy + 52 + li * 52);
      });
      ctx.textAlign = 'left';
    });
    drawTimerBar(ctx, tpl, state);
    drawAnswerLabel(ctx, tpl, state);
    drawFooter(ctx, tpl, state);
  }

  // Standard bottom timer bar (used by the fixed looks in their
  // countdown phase; the generic path uses drawTimer instead).
  function drawTimerBar(ctx, tpl, state) {
    if (state.phase !== 'countdown') return;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    roundRect(ctx, 64, H - 150, W - 128, 18, 9);
    ctx.fill();
    ctx.fillStyle = '#2FBF71';
    roundRect(ctx, 64, H - 150, (W - 128) * (state.countdownLeft / Math.max(1, state.countdownTotal)), 18, 9);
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
    drawLookTop(ctx, tpl, state);
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 112 - 140);
    var cardY = 190, cardH = 120 + qLines.length * 78;
    var gold = ctx.createLinearGradient(56, 0, W - 56, 0);
    gold.addColorStop(0, '#FBBF24');
    gold.addColorStop(1, '#F59E0B');
    ctx.fillStyle = gold;
    hexagonPath(ctx, 56, cardY, W - 112, cardH, 48);
    ctx.fill();
    ctx.fillStyle = '#0B1E3A';
    ctx.textAlign = 'center';
    qLines.forEach(function (line, i) {
      ctx.fillText(line, W / 2, cardY + 100 + i * 78);
    });
    ctx.textAlign = 'left';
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
      ctx.font = '800 54px system-ui, sans-serif';
      ctx.fillText(LETTERS[i] + ': ', 130, y + 96);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 54px system-ui, sans-serif';
      var lines = wrapText(ctx, opt, W - 112 - 260);
      var startY = y + 74 - ((lines.length - 1) * 32);
      lines.forEach(function (line, li) {
        ctx.fillText(line, 250, startY + li * 64);
      });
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
    halftoneDots(ctx, 'rgba(0,0,0,0.16)', 64, 5);
    drawLookTop(ctx, tpl, state);
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 112 - 96);
    var cardY = 190, cardH = 130 + qLines.length * 78;
    ctx.fillStyle = '#000000';
    speechBubble(ctx, 56 + 14, cardY + 14, W - 112, cardH, 36, 250);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    speechBubble(ctx, 56, cardY, W - 112, cardH, 36, 236);
    ctx.fill();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = tpl.ink;
    ctx.textAlign = 'left';
    qLines.forEach(function (line, i) {
      ctx.fillText(line, 104, cardY + 100 + i * 78);
    });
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
      ctx.font = '800 52px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(LETTERS[i], x + gw - 66, y + gh / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = tpl.ink;
      ctx.font = '600 52px system-ui, sans-serif';
      ctx.textAlign = 'left';
      var lines = wrapText(ctx, opt, gw - 190);
      var startY = y + gh / 2 - ((lines.length - 1) * 32);
      lines.forEach(function (line, li) {
        ctx.fillText(line, x + 40, startY + li * 64);
      });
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
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 112 - 96);
    ctx.fillStyle = tpl.ink;
    ctx.textAlign = 'left';
    var qTop = 230;
    qLines.forEach(function (line, i) {
      ctx.fillText(line, 104, qTop + 60 + i * 78);
    });
    ctx.fillStyle = tpl.accent;
    ctx.fillRect(104, qTop + 60 + qLines.length * 78 + 10, 200, 8);
    var qBottom = qTop + 60 + qLines.length * 78 + 40;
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
        ctx.fillRect(x + 4, y + 4, gw - 8, 190);
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(x + gw - 60, y + 56, 30, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = state.phase === 'answer' && isCorrect ? '#ffffff' : tpl.ink;
      ctx.font = '800 52px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(LETTERS[i], x + gw / 2, y + 258);
      ctx.font = '600 50px system-ui, sans-serif';
      var lines = wrapText(ctx, opt, gw - 48);
      lines.slice(0, 2).forEach(function (line, li) {
        ctx.fillText(line, x + gw / 2, y + 258 + 62 + li * 58);
      });
      ctx.textAlign = 'left';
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
    ctx.font = '700 60px system-ui, sans-serif';
    var cardW = Math.round(W * 0.82);
    var cardX = Math.round((W - cardW) / 2);
    var qLines = wrapText(ctx, q.question, cardW - 96);
    var qH = 100 + qLines.length * 72;
    var optH = 148, optGap = 28;
    var cardH = 90 + qH + 40 + 2 * optH + optGap + 60;
    var cardY = 300;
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
    if (state.phase === 'countdown') {
      ctx.fillStyle = '#2FBF71';
      roundRect(ctx, cardX + 20, cardY + 8, (cardW - 40) * (state.countdownLeft / Math.max(1, state.countdownTotal)), 10, 5);
      ctx.fill();
    }
    ctx.fillStyle = tpl.ink;
    ctx.textAlign = 'left';
    qLines.forEach(function (line, i) {
      ctx.fillText(line, cardX + 48, cardY + 90 + 72 + i * 72);
    });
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
      ctx.arc(x + 62, y + optH / 2, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = '800 48px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(LETTERS[i], x + 62, y + optH / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = textColor;
      ctx.font = '600 48px system-ui, sans-serif';
      ctx.textAlign = 'left';
      var lines = wrapText(ctx, opt, ow - 150);
      var startY = y + optH / 2 - ((lines.length - 1) * 30);
      lines.forEach(function (line, li) {
        ctx.fillText(line, x + 122, startY + li * 58);
      });
    });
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
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 112 - 96);
    var cardY = 190, cardH = 120 + qLines.length * 78;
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
    ctx.textAlign = 'left';
    qLines.forEach(function (line, i) {
      ctx.fillText(line, 104, cardY + 100 + i * 78);
    });
    // Big ring in the middle.
    var cx = W / 2, cy = cardY + cardH + 260;
    ctx.strokeStyle = tpl.optionBorder && tpl.optionBorder !== 'transparent' ? tpl.optionBorder : '#c9d1e2';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, 210, 0, Math.PI * 2);
    ctx.stroke();
    var frac = state.phase === 'countdown'
      ? state.countdownLeft / Math.max(1, state.countdownTotal)
      : (state.phase === 'answer' ? 1 : 1);
    ctx.strokeStyle = '#2FBF71';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, 210, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    ctx.stroke();
    ctx.fillStyle = tpl.ink;
    ctx.font = '800 150px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.phase === 'countdown' ? String(Math.ceil(state.countdownLeft)) : q.correct, cx, cy + 6);
    ctx.textBaseline = 'alphabetic';
    // Options 2x2 below the ring.
    var gw = (W - 112 - 28) / 2, gh = 220;
    var oy = cy + 260;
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
      ctx.arc(x + 74, y + gh / 2, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = '800 52px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(LETTERS[i], x + 74, y + gh / 2 + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = textColor;
      ctx.font = '600 52px system-ui, sans-serif';
      ctx.textAlign = 'left';
      var lines = wrapText(ctx, opt, gw - 200);
      var startY = y + gh / 2 - ((lines.length - 1) * 30);
      lines.forEach(function (line, li) {
        ctx.fillText(line, x + 150, startY + li * 58);
      });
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
    var counterText = 'Q ' + (state.index + 1) + '/' + state.total;
    ctx.font = '800 40px system-ui, sans-serif';
    var pillW = ctx.measureText(counterText).width + 64;
    var pillH = 76;
    var pillX = W - 64 - pillW;
    var pillY = (150 - pillH) / 2;
    var title = (state.title || state.topic || 'Top 100 MCQs').trim() || 'Top 100 MCQs';
    ctx.font = '700 46px system-ui, sans-serif';
    var titleMax = pillX - 64 - 24;
    var shown = title;
    if (ctx.measureText(shown).width > titleMax) {
      while (shown.length > 1 && ctx.measureText(shown + '…').width > titleMax) {
        shown = shown.slice(0, -1);
      }
      shown += '…';
    }
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(shown, 64, 78);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = tpl.accent;
    roundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = tpl.accentInk;
    ctx.font = '800 40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(counterText, pillX + pillW / 2, pillY + pillH / 2 + 2);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    // Long-list progress bar under the header.
    var frac = (state.index + (state.phase === 'answer' ? 1 : 0)) / Math.max(1, state.total);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    roundRect(ctx, 64, 178, W - 128, 12, 6);
    ctx.fill();
    ctx.fillStyle = tpl.bar;
    roundRect(ctx, 64, 178, (W - 128) * frac, 12, 6);
    ctx.fill();
    // Question card: white, gold left stripe.
    ctx.font = '700 62px system-ui, sans-serif';
    var qLines = wrapText(ctx, q.question, W - 112 - 96 - 24);
    var cardY = 220, cardH = 120 + qLines.length * 78;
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
    qLines.forEach(function (line, i) {
      ctx.fillText(line, 104, cardY + 100 + i * 78);
    });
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

  function buildTimeline(opts) {
    var N = window.OneStudioNarration;
    var questions = opts.questions || [];
    var thinkTime = normalizeThinkTime(opts.thinkTime);
    var introSecs = INTRO_SECS;
    if (opts.introAudio) introSecs = Math.max(INTRO_SECS, 0.8 + opts.introAudio.duration + 0.3);
    var timeline = [];
    var t = introSecs;
    questions.forEach(function (q, qi) {
      var a = (opts.audio && opts.audio[qi]) || {};
      var settings = Object.assign({ index: qi }, opts.narrationSettings);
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
        t += GAP_SECS;
        entry.optionsSeg = { start: t, dur: oSecs, buffer: oBuf };
        t += oSecs;
      } else {
        entry.optionsSeg = null;
      }
      t += GAP_SECS;
      entry.countdown = { start: t, dur: thinkTime };
      t += thinkTime;
      entry.answer = { start: t, dur: aSecs, buffer: aBuf };
      t += aSecs + TAIL_SECS;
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
      outro: outro, thinkTime: thinkTime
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
    var s = sceneAt(built, elapsed);
    if (s.kind === 'intro') {
      drawIntroFrame(ctx, Math.min(elapsed, INTRO_SECS - 0.05), opts.introTagline);
      return s;
    }
    if (s.kind === 'outro') {
      drawIntroFrame(ctx, INTRO_SECS - 0.05, opts.introTagline);
      return s;
    }
    drawFrame(ctx, tpl, {
      question: s.entry.question,
      index: s.entry.index,
      total: (opts.questions || []).length,
      topic: opts.topic || '',
      title: opts.title || '',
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

    // Music bed: soft alternating pad chords, ducked under voice.
    var chords = [[220, 261.63, 329.63], [174.61, 220, 261.63],
                  [196, 246.94, 293.66], [164.81, 196, 246.94]];
    var bedGain = 0;
    for (var n = 0; n < totalSamples; n++) {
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

  function renderVideoOffline(opts) {
    if (!offlineSupported()) return Promise.resolve(null);
    var questions = opts.questions || [];
    if (!questions.length) return Promise.reject(new Error('No questions to render.'));
    var tpl = template(opts.templateName || 'Default', opts.design);
    var startedAt = performance.now();
    var built = buildTimeline(opts);
    var sampleRate = 48000;

    var avcCodecs = ['avc1.640033', 'avc1.640032', 'avc1.640028', 'avc1.4D4032'];
    function pickVideoCodec(i) {
      if (i >= avcCodecs.length) return Promise.resolve(null);
      var config = {
        codec: avcCodecs[i], width: W, height: H,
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
      var videoConfig = picked[0];
      var audioPick = picked[1];
      if (!videoConfig || !audioPick) return null;

      // Visual schedule: [startSecs, endSecs] slices where the scene
      // is static. Intro animates at 15fps; countdown ring updates
      // 4x/sec; everything else is one held frame.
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
      slices = slices.filter(function (s) { return s[1] - s[0] > 0.001; });

      var canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext('2d');

      var videoSamples = [];
      var audioSamples = [];
      var avcC = null;
      var audioDescription = null;
      var encodeError = null;

      var videoEncoder = new window.VideoEncoder({
        output: function (chunk, metadata) {
          if (metadata && metadata.decoderConfig && metadata.decoderConfig.description) {
            avcC = new Uint8Array(metadata.decoderConfig.description);
          }
          var data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          videoSamples.push({
            data: data, key: chunk.type === 'key',
            timestampUs: chunk.timestamp, durationUs: chunk.duration || 0
          });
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
          audioSamples.push({
            data: data, key: true,
            timestampUs: chunk.timestamp, durationUs: chunk.duration || 0
          });
        },
        error: function (e) { encodeError = e; }
      });
      audioEncoder.configure(audioPick.config);

      function waitQueue(encoder) {
        return new Promise(function (done) {
          (function check() {
            if (encodeError || encoder.encodeQueueSize <= 6) return done();
            setTimeout(check, 5);
          })();
        });
      }

      var chain = Promise.resolve();
      slices.forEach(function (slice, si) {
        chain = chain.then(function () {
          if (encodeError) throw encodeError;
          var scene = drawScene(ctx, tpl, opts, built, slice[0] + 0.001);
          var frame = new window.VideoFrame(canvas, {
            timestamp: Math.round(slice[0] * 1000000),
            duration: Math.round((slice[1] - slice[0]) * 1000000)
          });
          var keyFrame = si === 0 || scene.kind === 'answer' ||
            scene.kind === 'question' || scene.kind === 'outro';
          videoEncoder.encode(frame, { keyFrame: keyFrame });
          frame.close();
          if (opts.onProgress) {
            opts.onProgress((si + 1) / slices.length * 0.8,
              'Offline render — frame ' + (si + 1) + ' of ' + slices.length +
              ' (' + Math.round(slice[0]) + 's / ' + Math.round(built.totalSecs) + 's)');
          }
          return waitQueue(videoEncoder);
        });
      });

      return chain.then(function () {
        if (opts.onProgress) opts.onProgress(0.85, 'Offline render — mixing voice…');
        var mixed = mixAudioOffline(opts, built, sampleRate);
        var chunkFrames = 1024;
        var audioChain = Promise.resolve();
        for (var off = 0; off < mixed.totalSamples; off += chunkFrames) {
          (function (offset) {
            audioChain = audioChain.then(function () {
              if (encodeError) throw encodeError;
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
        return Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
      }).then(function () {
        videoEncoder.close();
        audioEncoder.close();
        if (encodeError) throw encodeError;
        if (!videoSamples.length || !audioSamples.length || !avcC) {
          throw new Error('Offline encoder produced no ' +
            (!videoSamples.length ? 'video' : !audioSamples.length ? 'audio' : 'codec config') + '.');
        }
        videoSamples.sort(function (a, b) { return a.timestampUs - b.timestampUs; });
        audioSamples.sort(function (a, b) { return a.timestampUs - b.timestampUs; });
        if (opts.onProgress) opts.onProgress(0.95, 'Offline render — assembling MP4…');
        var bytes = muxMp4(
          { samples: videoSamples, avcC: avcC, width: W, height: H },
          { samples: audioSamples, codec: audioPick.codec,
            description: audioDescription || new Uint8Array([0x11, 0x90]),
            sampleRate: sampleRate, channels: 2 },
          built.totalSecs);
        var blob = new Blob([bytes], { type: 'video/mp4' });
        if (opts.onProgress) opts.onProgress(1, 'Done — offline render, voice and picture locked.');
        return {
          blob: blob,
          mimeType: 'video/mp4',
          renderMs: performance.now() - startedAt,
          durationMs: built.totalSecs * 1000,
          format: 'mp4',
          chunks: videoSamples.length,
          bytesPerSecond: Math.round(blob.size / Math.max(1, built.totalSecs)),
          recorderMimeType: videoConfig.codec + ' + ' + audioPick.codec + ' (WebCodecs offline)',
          audioTrack: 'voice+sfx+bed (offline mix)',
          clock: 'offline timeline',
          finalizedBy: 'offline',
          timeline: built
        };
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
  function renderVideo(opts) {
    return renderVideoOffline(opts).then(function (result) {
      if (result) return result;
      if (opts.onProgress) opts.onProgress(0,
        'Offline encoder not available in this browser — realtime fallback (sync not guaranteed).');
      return renderVideoRealtime(opts);
    }).catch(function (err) {
      if (opts.onProgress) opts.onProgress(0,
        'Offline render failed (' + err.message + ') — realtime fallback.');
      return renderVideoRealtime(opts);
    });
  }

  function renderVideoRealtime(opts) {
    return new Promise(function (resolve, reject) {
      var info = getRenderInfo();
      if (!info.mediaRecorder) return reject(new Error('MediaRecorder is not available in this browser.'));
      if (!info.canvasCapture) return reject(new Error('Canvas captureStream is not available in this browser.'));
      var questions = opts.questions || [];
      if (!questions.length) return reject(new Error('No questions to render.'));
      var tpl = template(opts.templateName || 'Default', opts.design);
      var thinkTime = normalizeThinkTime(opts.thinkTime);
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
        drawIntroFrame(ctx, 0); // first frame = channel intro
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
        var elapsed = elapsedNow();
        var f = frameAt(elapsed);
        drawScene(ctx, tpl, opts, built, elapsed);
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
    var pillText = F.pillLabel(state.index, state.total, state.lang);
    ctx.font = '800 44px system-ui, sans-serif';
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
      ctx.font = '700 76px system-ui, sans-serif';
      ctx.textAlign = 'center';
      var qLines = wrapText(ctx, item.question, W - 200);
      var lineH = 100;
      var blockH = qLines.length * lineH;
      var startY = H / 2 - blockH / 2 + 40;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
      qLines.forEach(function (line, i) {
        ctx.fillText(line, W / 2, startY + i * lineH);
      });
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
      var cardY = 560, cardH = 560;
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
      ctx.font = '800 ' + numSize + 'px system-ui, sans-serif';
      while (numSize > 120 && ctx.measureText(item.number).width > W - 120) {
        numSize -= 10;
        ctx.font = '800 ' + numSize + 'px system-ui, sans-serif';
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
      ctx.fillText(item.number, W / 2, H / 2 - 40);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = FIN.white;
      ctx.font = '600 54px system-ui, sans-serif';
      var rLines = wrapText(ctx, item.reason, W - 200);
      var rStartY = cardY + cardH + 70;
      rLines.forEach(function (line, i) {
        ctx.fillText(line, W / 2, rStartY + i * 68);
      });
    }

    drawChannelLogo(ctx, W / 2, H - 262);
    // Footer: channel name on every screen.
    var channel = (state.channel || '').trim() || 'One Studio';
    ctx.fillStyle = FIN.gold;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(140, H - 150, W - 280, 2);
    ctx.globalAlpha = 1;
    ctx.font = '700 34px system-ui, sans-serif';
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
      var t = INTRO_SECS; // channel intro plays first, every video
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
        drawIntroFrame(ctx, 0);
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
        if (elapsed < INTRO_SECS) drawIntroFrame(ctx, elapsed);
        else drawFinanceFrame(ctx, {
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
  // For the Top 100 look the topic doubles as the header title.
  function previewFrameDataURL(question, templateName, topic, thinkTime, design, phase, countdownLeft) {
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var tt = normalizeThinkTime(thinkTime);
    drawFrame(canvas.getContext('2d'), template(templateName || 'Default', design), {
      question: question, index: 0, total: 1, topic: topic || '', title: topic || '',
      phase: phase || 'question',
      countdownLeft: countdownLeft == null ? tt : countdownLeft,
      countdownTotal: tt
    });
    // JPEG preview: PNG se bohat halki, phone par hang nahi karti.
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  window.OneStudioRender = {
    WIDTH: W,
    HEIGHT: H,
    templateNames: templateNames,
    templateMeta: templateMeta,
    getRenderInfo: getRenderInfo,
    estimateSpeechSeconds: estimateSpeechSeconds,
    renderVideo: renderVideo,
    renderVideoOffline: renderVideoOffline,
    buildTimeline: buildTimeline,
    normalizeThinkTime: normalizeThinkTime,
    offlineSupported: offlineSupported,
    previewFrameDataURL: previewFrameDataURL,
    drawFrame: drawFrame,
    renderFinanceVideo: renderFinanceVideo,
    drawFinanceFrame: drawFinanceFrame,
    previewFinanceFrameDataURL: previewFinanceFrameDataURL,
    drawIntroFrame: drawIntroFrame,
    drawChannelLogo: drawChannelLogo,
    INTRO_SECS: INTRO_SECS
  };
})();
