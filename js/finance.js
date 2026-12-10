/* One Studio Web — Finance "Number Questions" mode (2026-12-10).
   Owner plan (PLAN-FINANCE-NUMBER-WEB.md): one video = 8-10 short
   questions, each a different topic; question -> big number -> one
   line reason. Two language sets, same template: Urdu/Roman + rupees
   (Pakistan channel) and English + dollars (America channel).
   Template: navy bg #0a2346, gold #f0b428 accents, white text.
   Voice: the existing Gemini-key TTS path reads question then
   answer+reason; silent preview works without a key (same as quiz).
   This file is data + narration only — the canvas drawing and the
   recorder live in render.js (drawFinanceFrame / renderFinanceVideo),
   the wiring in app.js. No video is made here.
   This part is the template only: the first video's 8 questions are
   plan step 2, a separate task — nothing here invents questions. */

(function () {
  'use strict';

  var NAVY = '#0a2346';
  var NAVY_DEEP = '#071a36';
  var GOLD = '#f0b428';
  var WHITE = '#ffffff';

  var STORAGE_KEY = 'one-studio-web-finance-v1';

  var MAX_ITEMS = 10;
  var MIN_ITEMS = 8;

  // One item, one language set:
  //   { question: '...', number: '...', reason: '...' }
  // Input format (one item per line, fields split by '|'):
  //   question | number | reason
  // e.g.  "Pakistan mein ek litre petrol kitne ka hai? | 268 rupees | Tax aur import cost"
  // Empty lines are skipped. Extra fields after the 3rd are folded
  // into the reason (so a '|' inside a reason survives).
  function parseItems(text) {
    var items = [];
    var errors = [];
    String(text || '').split(/\r?\n/).forEach(function (rawLine, li) {
      var line = rawLine.trim();
      if (!line) return;
      var parts = line.split('|').map(function (p) { return p.trim(); });
      if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) {
        errors.push('Line ' + (li + 1) + ': need "question | number | reason", skipped.');
        return;
      }
      items.push({
        question: parts[0],
        number: parts[1],
        reason: parts.slice(2).join(' | ')
      });
    });
    if (items.length > MAX_ITEMS) {
      errors.push('Only the first ' + MAX_ITEMS + ' items are used (' + items.length + ' given).');
      items = items.slice(0, MAX_ITEMS);
    }
    return { items: items, errors: errors };
  }

  function itemsToText(items) {
    return (items || []).map(function (it) {
      return it.question + ' | ' + it.number + ' | ' + it.reason;
    }).join('\n');
  }

  // lang: 'ur' (Urdu/Roman + rupees) or 'en' (English + dollars).
  function pillLabel(index, total, lang) {
    if (lang === 'ur') return 'Sawal ' + (index + 1) + '/' + total;
    return 'Question ' + (index + 1) + '/' + total;
  }

  // Spoken script for one item: question first, then answer+reason.
  // The number is spoken as written (it already carries its unit,
  // e.g. "268 rupees" / "$1,000,000") — the voice never guesses a
  // number and no number is invented here.
  function questionSpeech(item, lang, index) {
    var prefix = lang === 'ur' ? 'Sawal ' + (index + 1) + '. ' : 'Question ' + (index + 1) + '. ';
    return prefix + item.question;
  }

  function answerSpeech(item, lang) {
    if (lang === 'ur') return 'Jawab: ' + item.number + '. ' + item.reason;
    return 'The answer is ' + item.number + '. ' + item.reason;
  }

  function loadState() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return {
        lang: saved.lang === 'en' ? 'en' : 'ur',
        channel: typeof saved.channel === 'string' ? saved.channel : '',
        textUr: typeof saved.textUr === 'string' ? saved.textUr : '',
        textEn: typeof saved.textEn === 'string' ? saved.textEn : ''
      };
    } catch (e) {
      return { lang: 'ur', channel: '', textUr: '', textEn: '' };
    }
  }

  function saveState(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  window.OneStudioFinance = {
    NAVY: NAVY,
    NAVY_DEEP: NAVY_DEEP,
    GOLD: GOLD,
    WHITE: WHITE,
    MAX_ITEMS: MAX_ITEMS,
    MIN_ITEMS: MIN_ITEMS,
    parseItems: parseItems,
    itemsToText: itemsToText,
    pillLabel: pillLabel,
    questionSpeech: questionSpeech,
    answerSpeech: answerSpeech,
    loadState: loadState,
    saveState: saveState
  };
})();
