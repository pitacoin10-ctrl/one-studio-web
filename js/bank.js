/* One Studio Web v1 — question bank.
   CSV import (same header as the Android app CSVs) and a built-in
   sample set of 10 Class 9 Chemistry questions so the app works
   with no import. No dependencies.
   Owner order 2026-12-24: bank Cloudflare par ho, wahin se questions
   show hon. Asal bank ab Cloudflare Worker (one-studio-voice) ke
   /bank par save hota hai — voice password lazmi hai. Page khulte
   hi bank Cloudflare se aa kar show hota hai, aur har change
   (import/add/edit/clear/review) wapas Cloudflare save ho jata hai,
   is liye doosri device/browser par bhi wohi bank milta hai.
   localStorage wali copy sirf cache hai: foran show karne aur
   offline ke liye. Password na ho to bank sirf local rehta hai.
   Refresh fix 2026-12-24: 16,828 sawalon ka bank ~9.2 MB hai,
   localStorage mein fit nahi hota tha — refresh par purana
   10-sawal sample reh jata tha aur Cloudflare se poora bank
   dobara aane mein der/fail ho to data khatam lagta tha. Ab asal
   cache IndexedDB mein hai (bari storage): refresh par bank
   foran wahin se show hota hai, Cloudflare check peeche chalta
   hai, aur woh fail ho jaye to bhi bank screen par rehta hai. */

(function () {
  'use strict';

  var STORAGE_KEY = 'one-studio-web-bank-v1';
  // Chhoti si meta copy: multi-tab ko pata chale ke bank badla hai
  // (poora bank localStorage mein nahi aata, IndexedDB mein hai).
  var META_KEY = 'one-studio-web-bank-meta-v1';
  var IDB_NAME = 'one-studio-web-bank-db';
  var IDB_STORE = 'kv';
  var IDB_KEY = 'bank-v1';

  // App CSV header, in order. The first 14 columns are the original
  // app header, unchanged; class/subject/chapter and the used-tracking
  // fields are appended after `notes` so old CSVs still import and
  // old readers simply ignore the extra columns. On import, `class`
  // and `classLevel` are both accepted, and `topic` is accepted as an
  // alias of `domain` (domain is the topic).
  var HEADER = [
    'certificate', 'domain', 'objective', 'question',
    'option_a', 'option_b', 'option_c', 'option_d',
    'correct', 'explanation', 'source',
    'formulanames', 'formulanamesur', 'notes',
    'classLevel', 'subject', 'chapter', 'usedCount', 'lastUsedAt'
  ];

  // Cloudflare Worker bank cap (worker side). The bank itself is not
  // truncated here; over-cap is surfaced in the status text instead.
  var CLOUD_CAP = 30000;

  /* ---------- CSV parsing (quoted fields, embedded commas/newlines) ---------- */

  function parseCSV(text) {
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    var i = 0;
    text = text.replace(/^\uFEFF/, ''); // strip BOM
    while (i < text.length) {
      var c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; }
          else { inQuotes = false; i++; }
        } else { field += c; i++; }
      } else if (c === '"' && field === '') {
        inQuotes = true; i++;
      } else if (c === ',') {
        row.push(field); field = ''; i++;
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        rows.push(row); row = [];
        i++;
      } else { field += c; i++; }
    }
    if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
    // Drop trailing empty rows.
    while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
      rows.pop();
    }
    return rows;
  }

  function csvEscape(value) {
    value = value == null ? '' : String(value);
    if (/^[=+\-@\t]/.test(value)) value = "'" + value; // Excel formula na bane
    if (/[",\n\r]/.test(value)) return '"' + value.replace(/"/g, '""') + '"';
    return value;
  }

  function textField(value) {
    return value == null ? '' : String(value).trim();
  }

  // Every question that enters the bank (CSV, Cloudflare, local cache,
  // add/edit) goes through here so classLevel/subject/chapter and the
  // used-tracking fields always exist and survive save/load round-trips.
  function normalizeQuestion(q) {
    q = q || {};
    var used = parseInt(q.usedCount, 10);
    return {
      certificate: textField(q.certificate),
      domain: textField(q.domain || q.topic),
      objective: textField(q.objective),
      question: textField(q.question),
      options: Array.isArray(q.options) ? q.options.map(textField) : [],
      correct: (function () {
        var m = textField(q.correct).toUpperCase().match(/^([A-D])[).]?$/);
        return m ? m[1] : '';
      })(),
      explanation: textField(q.explanation),
      source: textField(q.source),
      formulanames: textField(q.formulanames),
      formulanamesur: textField(q.formulanamesur),
      notes: textField(q.notes),
      classLevel: textField(q.classLevel != null && q.classLevel !== '' ? q.classLevel : q['class']),
      subject: textField(q.subject),
      chapter: textField(q.chapter),
      usedCount: isNaN(used) || used < 0 ? 0 : used,
      lastUsedAt: textField(q.lastUsedAt)
    };
  }

  // Dedupe identity: normalized question + options (in order, because
  // the correct letter points into them) + correct letter. Case,
  // punctuation and extra spacing do not make a new question.
  function normalizeForKey(text) {
    return String(text == null ? '' : text)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}=\u2261+\-]+/gu, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function dedupeKey(q) {
    return [normalizeForKey(q.domain || q.certificate), normalizeForKey(q.classLevel),
      normalizeForKey(q.question)]
      .concat((q.options || []).map(normalizeForKey))
      .concat([String(q.correct || '').toUpperCase()])
      .join('\u0001');
  }

  function rowsToQuestions(rows) {
    if (!rows.length) return { questions: [], errors: ['Empty file.'] };
    // Header names match ignoring case, spaces, underscores and hyphens,
    // so class / classLevel / class_level and usedCount / used_count
    // all land in the same field. `topic` aliases `domain`.
    var header = rows[0].map(function (h) {
      return h.trim().toLowerCase().replace(/[\s_-]+/g, '');
    });
    var idx = {};
    HEADER.forEach(function (name) {
      idx[name] = header.indexOf(name.toLowerCase().replace(/[\s_-]+/g, ''));
    });
    if (idx.classLevel < 0) idx.classLevel = header.indexOf('class');
    if (idx.domain < 0) idx.domain = header.indexOf('topic');
    if (idx.question < 0 || idx.option_a < 0 || idx.correct < 0) {
      return { questions: [], errors: ['Header must include at least question, option_a..option_d, correct.'] };
    }
    var questions = [];
    var errors = [];
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      var get = function (name) {
        var i = idx[name];
        return i >= 0 && i < row.length ? row[i].trim() : '';
      };
      var q = get('question');
      if (!q) continue; // skip blank lines
      var correctMatch = get('correct').toUpperCase().match(/^([A-D])[).]?$/);
      var correct = correctMatch ? correctMatch[1] : '';
      if (!correct) { errors.push('Row ' + (r + 1) + ': correct sirf A, B, C ya D ho (masalan "Answer: B" nahi chalega), skipped.'); continue; }
      if (q.length > 3000) { errors.push('Row ' + (r + 1) + ': question 3000 huroof se lamba hai, skipped.'); continue; }
      var options = [get('option_a'), get('option_b'), get('option_c'), get('option_d')];
      if (options.some(function (o) { return !o; })) {
        errors.push('Row ' + (r + 1) + ': missing option text, skipped.'); continue;
      }
      if (options.some(function (o) { return o.length > 1000; })) {
        errors.push('Row ' + (r + 1) + ': ek option 1000 huroof se lamba hai, skipped.'); continue;
      }
      questions.push(normalizeQuestion({
        certificate: get('certificate'),
        domain: get('domain'),
        objective: get('objective'),
        question: q,
        options: options,
        correct: correct,
        explanation: get('explanation'),
        source: get('source'),
        formulanames: get('formulanames'),
        formulanamesur: get('formulanamesur'),
        notes: get('notes'),
        classLevel: get('classLevel'),
        subject: get('subject'),
        chapter: get('chapter'),
        usedCount: get('usedCount'),
        lastUsedAt: get('lastUsedAt')
      }));
    }
    return { questions: questions, errors: errors };
  }

  function questionsToCSV(questions) {
    var lines = [HEADER.join(',')];
    questions.forEach(function (q) {
      q = normalizeQuestion(q);
      var vals = [
        q.certificate, q.domain, q.objective, q.question,
        q.options[0], q.options[1], q.options[2], q.options[3],
        q.correct, q.explanation, q.source,
        q.formulanames, q.formulanamesur, q.notes,
        q.classLevel, q.subject, q.chapter, q.usedCount, q.lastUsedAt
      ];
      lines.push(vals.map(csvEscape).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  /* ---------- sample set (10 Class 9 Chemistry questions) ---------- */

  // Written for v1: short, unambiguous, and includes the bond-option
  // cases (C-C, Cl-Cl, O-O, F-F) the narration rules must speak as names.
  var SAMPLE = [
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Symbols',
      question: 'What is the chemical symbol of sodium?',
      options: ['Na', 'So', 'Sd', 'N'], correct: 'A',
      explanation: 'Sodium is Na, from its Latin name natrium.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Compounds',
      question: 'Which of the following is a compound?',
      options: ['O2', 'H2O', 'N2', 'H2'], correct: 'B',
      explanation: 'Water is made of hydrogen and oxygen, so it is a compound.',
      source: 'PECTAA Chemistry 9', formulanames: 'water', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Bonds',
      question: 'Which bond is present in an ethane molecule?',
      options: ['C-C', 'C=C', 'C≡C', 'O-O'], correct: 'A',
      explanation: 'Ethane has a single bond between its two carbon atoms.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Atomic number',
      question: 'What is the atomic number of carbon?',
      options: ['4', '6', '8', '12'], correct: 'B',
      explanation: 'Carbon has 6 protons, so its atomic number is 6.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Bonds',
      question: 'Which molecule has a Cl-Cl bond?',
      options: ['HCl', 'Cl2', 'NaCl', 'KCl'], correct: 'B',
      explanation: 'A chlorine molecule is two chlorine atoms joined by a Cl-Cl bond.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Bonds',
      question: 'Which molecule has an O-O single bond?',
      options: ['O2', 'H2O', 'H2O2', 'CO2'], correct: 'C',
      explanation: 'Hydrogen peroxide has a single bond between its two oxygen atoms.',
      source: 'PECTAA Chemistry 9', formulanames: 'hydrogen peroxide', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Bonds',
      question: 'Which molecule has an F-F bond?',
      options: ['HF', 'F2', 'NaF', 'CaF2'], correct: 'B',
      explanation: 'A fluorine molecule is two fluorine atoms joined by an F-F bond.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Formulae',
      question: 'What is the chemical formula of water?',
      options: ['CO2', 'H2O', 'O2', 'NaCl'], correct: 'B',
      explanation: 'A water molecule has two hydrogen atoms and one oxygen atom.',
      source: 'PECTAA Chemistry 9', formulanames: 'water', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Atomic structure',
      question: 'The mass number of an atom is the sum of the number of:',
      options: ['protons and electrons', 'protons and neutrons', 'neutrons and electrons', 'protons only'], correct: 'B',
      explanation: 'Mass number = protons + neutrons.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    },
    {
      certificate: 'class-9-chemistry-2026-27', domain: 'Chemistry 9', objective: 'Isotopes',
      question: 'Which pair is a pair of isotopes?',
      options: ['Carbon-12 and Carbon-14', 'Hydrogen and Oxygen', 'Sodium and Chlorine', 'Nitrogen-14 and Oxygen-16'], correct: 'A',
      explanation: 'Isotopes are atoms of the same element with different numbers of neutrons.',
      source: 'PECTAA Chemistry 9', formulanames: '', formulanamesur: '', notes: ''
    }
  ];

  /* ---------- bank state ---------- */

  var bank = []; // array of question objects, as above
  var bankVersion = 0; // har tabdeeli par barhta hai — app cache isi se taza rakhta hai
  function bumpVersion() { bankVersion++; }

  /* ---------- Cloudflare bank (asal bank wahin hai) ---------- */

  var WORKER_URL = 'https://one-studio-voice.shahid-saaqib.workers.dev';
  // Wohi password/token jo voice ke liye Settings mein likha jata hai
  // (js/gemini.js wali hi localStorage keys).
  var PASSWORD_STORAGE = 'one-studio-web-voice-password';
  var TOKEN_STORAGE = 'one-studio-web-voice-token';
  var REVIEW_STORAGE = 'one-studio-web-review-v1';

  var cloud = {
    state: 'local', // local | loading | cloud | saving | error
    message: '',
    updatedAt: '',   // Cloudflare par aakhri save ka waqt
    ready: false,    // pehla Cloudflare load khatam ho gaya
    lastSyncAt: 0,
    dirtyWhileLoading: false,
    version: 0,        // Cloudflare bank ka version (race hifazat)
    dirty: false,      // local tabdeeli jo abhi cloud save nahi hui
    syncSeq: 0,        // purani sync response nayi ko na mitaye
    knownCount: 0,     // Cloudflare/cache mein asal bank kitna bara hai
    cacheSavedAt: 0    // IndexedDB cache kab save hua tha
  };
  var pushTimer = null;
  var pushInFlight = false;
  var pushAgain = false;

  function getPassword() {
    try { return localStorage.getItem(PASSWORD_STORAGE) || ''; } catch (e) { return ''; }
  }
  // Password-yaad: valid token ho to password ki zaroorat nahi.
  function hasAuth() {
    var token = '';
    try { token = localStorage.getItem(TOKEN_STORAGE) || ''; } catch (e) { /* blocked */ }
    var exp = Number(String(token).split('.')[0]);
    return (isFinite(exp) && exp > Date.now()) || Boolean(getPassword());
  }

  function notifyUpdated() {
    try {
      window.dispatchEvent(new CustomEvent('one-studio-bank-updated', {
        detail: { state: cloud.state, count: bank.length }
      }));
    } catch (e) { /* purana browser */ }
  }

  function setCloudState(state, message) {
    cloud.state = state;
    cloud.message = message || '';
    notifyUpdated();
  }

  function capWarning() {
    if (bank.length <= CLOUD_CAP) return '';
    return ' ⚠ Bank mein ' + bank.length + ' sawal hain — Cloudflare par zyada se zyada ' +
      CLOUD_CAP + ' save hote hain, is se zyada par save fail ho sakta hai.';
  }

  function cloudStatusText() {
    var warning = capWarning();
    if (!hasAuth()) {
      return '☁ Bank abhi sirf is browser mein hai. Page refresh karke password likhein — phir bank Cloudflare par save hoga aur wahin se show hoga.' + warning;
    }
    if (cloud.state === 'loading') return '☁ ' + (cloud.message || 'Cloudflare se bank la raha hoon…') + warning;
    if (cloud.state === 'saving') return '☁ Bank Cloudflare par save ho raha hai…' + warning;
    if (cloud.state === 'cloud') {
      return '☁ Bank Cloudflare par hai — ' + bank.length + ' sawal show ho rahe hain.' +
        (cloud.message ? ' ' + cloud.message : '') +
        (cloud.updatedAt ? ' Aakhri save: ' + new Date(cloud.updatedAt).toLocaleString() + '.' : '') + warning;
    }
    if (cloud.state === 'error') {
      return '☁ Cloudflare bank: ' + (cloud.message || 'masla aa gaya') +
        ' Abhi is browser wali copy show ho rahi hai.' + warning;
    }
    return '☁ Bank Cloudflare par save hoga.' + warning;
  }

  function workerLogin() {
    var cached = '';
    try { cached = localStorage.getItem(TOKEN_STORAGE) || ''; } catch (e) { /* blocked */ }
    var exp = Number(String(cached).split('.')[0]);
    if (cached && isFinite(exp) && exp > Date.now()) return Promise.resolve(cached);
    if (!getPassword()) {
      return Promise.reject(new Error('Login khatam ho gaya hai — page refresh karke password likhein.'));
    }
    return fetch(WORKER_URL + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: getPassword() })
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (json) {
        if (!resp.ok || !json.token) throw new Error(json.error || ('Login HTTP ' + resp.status));
        try { localStorage.setItem(TOKEN_STORAGE, json.token); localStorage.removeItem(PASSWORD_STORAGE); } catch (e) { /* blocked */ }
        return json.token;
      });
    });
  }

  function workerBankCall(method, body) {
    function attempt(token) {
      return fetch(WORKER_URL + '/bank', {
        method: method,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: body ? JSON.stringify(body) : undefined
      }).then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (json) {
          if (!resp.ok) {
            var err = new Error(json.error || ('Bank server HTTP ' + resp.status));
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

  function validQuestions(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(function (q) {
        return q && q.question && Array.isArray(q.options) && q.options.length === 4 &&
          /^[A-D][).]?$/i.test(String(q.correct || '').trim()) &&
          q.options.every(function (o) { return String(o || '').trim(); });
      })
      .map(normalizeQuestion);
  }

  function sampleQuestions() {
    return SAMPLE.map(function (q) {
      var copy = JSON.parse(JSON.stringify(q));
      copy.classLevel = '9';
      copy.subject = 'Chemistry';
      copy.chapter = '';
      return normalizeQuestion(copy);
    });
  }

  function readReview() {
    try {
      var parsed = JSON.parse(localStorage.getItem(REVIEW_STORAGE) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }

  function isSampleOnly() {
    return JSON.stringify(bank.map(normalizeQuestion)) ===
      JSON.stringify(sampleQuestions());
  }

  /* ---------- IndexedDB cache (refresh par bank yahin se aata hai) ----------
     Bara bank localStorage mein fit nahi hota, is liye asal cache
     IndexedDB mein hai. Chhota bank localStorage mein bhi rehta hai
     (purana rasta), aur META_KEY wali chhoti copy doosri tab ko
     khabar deti hai ke bank badal gaya hai. */
  var idbPromise = null;
  function openIDB() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve) {
      try {
        if (!window.indexedDB) { resolve(null); return; }
        var req = window.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function () {
          try { req.result.createObjectStore(IDB_STORE); } catch (e) { /* pehle se hai */ }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return idbPromise;
  }

  function idbPut(record) {
    return openIDB().then(function (db) {
      if (!db) return false;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(record, IDB_KEY);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
          tx.onabort = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
    });
  }

  function idbGet() {
    return openIDB().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var req = db.transaction(IDB_STORE, 'readonly')
            .objectStore(IDB_STORE).get(IDB_KEY);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    });
  }

  var cacheWarned = false;
  var idbWriting = false;
  var idbPending = null;
  function writeCacheRecord(record) {
    if (idbWriting) { idbPending = record; return; }
    idbWriting = true;
    idbPut(record).then(function (ok) {
      idbWriting = false;
      if (!ok && !cacheWarned && record.questions.length > 2000) {
        cacheWarned = true;
        cloud.message = 'Is browser ki copy save nahi hui — asal bank Cloudflare par hai, refresh par wahin se aayega.';
      }
      // Meta tab likho jab IndexedDB copy tayyar ho, taake doosri
      // tab purani copy na parh le.
      try {
        localStorage.setItem(META_KEY, JSON.stringify({
          count: record.questions.length,
          version: record.version,
          updatedAt: record.updatedAt,
          savedAt: record.savedAt
        }));
      } catch (e) { /* blocked */ }
      if (idbPending) {
        var next = idbPending;
        idbPending = null;
        writeCacheRecord(next);
      }
    });
  }

  var cacheTimer = null;
  function saveLocalCache() {
    // Lagatar saves (Review Keep waghera) ek hi cache write mein
    // jayen — 16,828 sawalon ki copy har click par phone hang karti thi.
    if (cacheTimer) clearTimeout(cacheTimer);
    cacheTimer = setTimeout(writeLocalCacheNow, 1200);
  }
  function writeLocalCacheNow() {
    cacheTimer = null;
    var record = {
      questions: bank.slice(),
      review: readReview(),
      version: cloud.version,
      updatedAt: cloud.updatedAt,
      savedAt: Date.now()
    };
    cloud.cacheSavedAt = record.savedAt;
    if (bank.length > cloud.knownCount) cloud.knownCount = bank.length;
    // Chhota bank localStorage mein bhi; bara ho to purani chhoti
    // copy hata do taake refresh par sample asal bank na lage.
    try {
      if (bank.length <= 2000) {
        var text = JSON.stringify(bank);
        if (text.length < 1500000) localStorage.setItem(STORAGE_KEY, text);
        else localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (e) {
      try { localStorage.removeItem(STORAGE_KEY); } catch (e2) { /* blocked */ }
    }
    writeCacheRecord(record);
  }

  // IndexedDB cache parho aur screen par lagao. Cloudflare se asal
  // bank aa chuka ho ya owner ki local tabdeeli pending ho to cache
  // usay nahi mitata. Wapas record (ya null) deta hai.
  function loadCacheFromIDB() {
    return idbGet().then(function (record) {
      if (!record || !Array.isArray(record.questions)) return null;
      var cached = validQuestions(record.questions);
      if (!cached.length) return null;
      if (cloud.dirty) return record;
      if (cloud.ready && bank.length > 10) return record;
      if (cached.length < bank.length) return record;
      bank = cached; bumpVersion();
      if (record.review && typeof record.review === 'object') {
        try { localStorage.setItem(REVIEW_STORAGE, JSON.stringify(record.review)); } catch (e) { /* blocked */ }
      }
      if (Number(record.version) > cloud.version) cloud.version = Number(record.version);
      if (cached.length > cloud.knownCount) cloud.knownCount = cached.length;
      if (record.updatedAt) cloud.updatedAt = record.updatedAt;
      cloud.cacheSavedAt = Number(record.savedAt) || 0;
      notifyUpdated();
      return record;
    }).catch(function () { return null; });
  }

  // Bank Cloudflare par bhejo (thoda ruk kar, taake lagatar changes
  // ek hi save mein jayen). Pehla Cloudflare load khatam honay se
  // pehle push nahi hota — warna khaali/sample local copy asal
  // Cloudflare bank ko mita sakti thi.
  function scheduleCloudPush() {
    cloud.dirty = true;
    if (!hasAuth()) return;
    if (!cloud.ready) { cloud.dirtyWhileLoading = true; return; }
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(pushToCloud, 800);
  }

  var allowEmptyOnce = false;
  var allowShrinkOnce = false; // sirf owner ke confirm wale Load sample/Clear par
  function pushToCloud() {
    pushTimer = null;
    if (!hasAuth() || !cloud.ready) return Promise.resolve(false);
    // Hifazat: asal bank bara ho aur local copy sample jitni chhoti
    // reh gayi ho (refresh/cache masla) to woh Cloudflare par kabhi
    // save na ho — pehle asal bank wapas lao.
    if (bank.length <= 10 && cloud.knownCount > 100 &&
        !allowEmptyOnce && !allowShrinkOnce) {
      cloud.dirty = false;
      setCloudState('error', 'Local copy chhoti reh gayi thi, asal bank (' +
        cloud.knownCount + ' sawal) Cloudflare se wapas la raha hoon — kuch mita nahi.');
      return syncFromCloud(false, true);
    }
    if (pushInFlight) { pushAgain = true; return Promise.resolve(false); }
    pushInFlight = true;
    setCloudState('saving');
    var sentCount = bank.length;
    return workerBankCall('POST', {
      questions: bank, review: readReview(),
      baseVersion: cloud.version, allowEmpty: allowEmptyOnce
    })
      .then(function (json) {
        allowEmptyOnce = false;
        allowShrinkOnce = false;
        cloud.version = Number(json.version) || cloud.version;
        cloud.updatedAt = json.updatedAt || cloud.updatedAt;
        cloud.lastSyncAt = Date.now();
        cloud.knownCount = bank.length;
        cloud.dirty = bank.length !== sentCount;
        saveLocalCache(); // cache ka version/waqt bhi taza rahe
        setCloudState('cloud', json.rejected
          ? json.rejected + ' ghalat sawal Cloudflare par save nahi hue (question/options/correct check karein).'
          : '');
        if (cloud.dirty) scheduleCloudPush();
        return true;
      })
      .catch(function (err) {
        if (err.status === 409) {
          // Doosri device ne save kiya tha: taza bank la kar local
          // sawal us mein mila do, phir dobara save — kuch mitay nahi.
          pushInFlight = false;
          return mergeFromCloudThenPush();
        }
        setCloudState('error', err.message + ' Local tabdeeli is browser mein mehfooz hai, dobara koshish hogi.');
        return false;
      })
      .then(function (ok) {
        pushInFlight = false;
        if (pushAgain) { pushAgain = false; scheduleCloudPush(); }
        return ok;
      });
  }

  function mergeFromCloudThenPush() {
    return workerBankCall('GET').then(function (json) {
      var cloudQs = validQuestions(json.questions);
      var seen = {};
      cloudQs.forEach(function (q) { seen[dedupeKey(q)] = true; });
      var merged = cloudQs.slice();
      bank.forEach(function (q) {
        var key = dedupeKey(q);
        if (!seen[key]) { seen[key] = true; merged.push(q); }
      });
      bank = merged.slice(0, CLOUD_CAP); bumpVersion();
      cloud.version = Number(json.version) || 0;
      cloud.knownCount = bank.length;
      saveLocalCache();
      notifyUpdated();
      return pushToCloud();
    }).catch(function (err) {
      setCloudState('error', err.message);
      return false;
    });
  }


  // GitHub se MCQs import (owner order 2026-12-24): Cloudflare bank
  // sirf sample jitna ho to GitHub Pages par rakhi encrypted file
  // Worker ko bhej do; Worker khol kar bank bana deta hai, phir
  // taza bank wahin se aa jata hai.
  // Fix 2026-12-24 (owner ko sirf 10 sawal show hue): pehle ek
  // session mein sirf ek koshish hoti thi aur import ke foran baad
  // Cloudflare KV purana 10-sawal wala bank wapas de deta tha
  // (KV har jagah show honay mein ~1 minute le sakta hai), to page
  // 10 par hi ruk jata tha. Ab: import ke baad bank show honay tak
  // thodi thodi der baad dobara parha jata hai, ghalti ho to khud
  // dobara koshish hoti hai (zyada se zyada 3 dafa), aur haalat
  // Dashboard par bhi likhi aati hai.
  var githubImportPromise = null;
  var githubImportRetries = 0;
  function waitForImportedBank(triesLeft, targetCount) {
    return syncFromCloud(true, true).then(function () {
      if (bank.length > 10 && (!targetCount || bank.length >= targetCount)) { githubImportRetries = 0; return true; }
      if (triesLeft <= 1) {
        setCloudState('error', 'MCQs import ho gaye hain lekin Cloudflare se show honay mein der ho rahi hai — thodi der baad Bank screen par ☁ refresh dabayen.');
        return false;
      }
      setCloudState('loading', 'MCQs import ho gaye — Cloudflare se bank show ho raha hai, thoda intezar karein…');
      return new Promise(function (resolve) { setTimeout(resolve, 4000); })
        .then(function () { return waitForImportedBank(triesLeft - 1, targetCount); });
    });
  }
  function importFromGithub() {
    if (githubImportPromise) return githubImportPromise;
    setCloudState('loading', 'GitHub se MCQs import ho rahe hain…');
    githubImportPromise = fetch('bank-import.enc?v=chem9-66-20261224', { cache: 'no-store' })
      .then(function (resp) {
        if (!resp.ok) throw new Error('GitHub import file HTTP ' + resp.status);
        return resp.arrayBuffer();
      })
      .then(function (buf) {
        return workerLogin().then(function (token) {
          return fetch(WORKER_URL + '/bank-import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'Authorization': 'Bearer ' + token },
            body: buf
          });
        });
      })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (json) {
          if (!resp.ok) throw new Error(json.error || ('Import HTTP ' + resp.status));
          return json;
        });
      })
      .then(function (json) {
        // imported ho ya pehle se import shuda (skipped) — dono
        // haalaton mein asal bank show honay tak intezar karo.
        if (json.imported || json.skipped) return waitForImportedBank(12, Number(json.count) || 0);
        return false;
      })
      .catch(function (err) {
        githubImportRetries++;
        if (githubImportRetries <= 3) {
          setCloudState('error', 'MCQs import nahi hue: ' + err.message + ' — 15 second baad khud dobara koshish hogi.');
          setTimeout(function () { syncFromCloud(false, true); }, 15000);
        } else {
          setCloudState('error', 'MCQs import nahi hue: ' + err.message + ' — Bank screen par ☁ refresh dabayen.');
        }
        return false;
      })
      .then(function (ok) {
        githubImportPromise = null;
        return ok;
      });
    return githubImportPromise;
  }

  // Cloudflare se bank lao aur show karo. Cloudflare khaali ho aur
  // is browser mein asal bank ho to pehli dafa wohi bank Cloudflare
  // par chala jata hai (migration) — sample set nahi bheja jata.
  // Refresh fix: ek waqt mein sirf ek sync chalti hai (pehle load
  // aur unlock dono alag alag poora bank download karte thay),
  // fail ho to khud dobara koshish hoti hai, aur IndexedDB cache
  // taza ho to refresh par poora bank dobara download nahi hota —
  // cache wala bank hi show rehta hai.
  var syncInFlight = null;
  var syncRetries = 0;
  var initialLoadPromise = null;
  var initialSettled = false;
  function syncFromCloud(skipImport, force) {
    if (!hasAuth()) {
      setCloudState('local');
      return Promise.resolve(false);
    }
    // Force wali sync hamesha nayi chalti hai: import ke baad wala
    // intezar isi par hai, warna woh pehli sync ka intezar karta
    // rahega jo khud import ka intezar kar rahi hai (deadlock).
    if (syncInFlight && !force) return syncInFlight;
    if (!force && initialLoadPromise && !initialSettled) {
      return initialLoadPromise;
    }
    if (!force && cloud.ready && bank.length > 10 &&
        Date.now() - cloud.lastSyncAt < 120000) {
      return Promise.resolve(true); // taza cache/sync — dobara download nahi
    }
    setCloudState('loading');
    var seq = ++cloud.syncSeq;
    var wrapped;
    wrapped = workerBankCall('GET')
      .then(function (json) {
        if (seq !== cloud.syncSeq) return false; // purani response
        var firstLoad = !cloud.ready;
        cloud.ready = true;
        syncRetries = 0;
        if (json.exists) {
          var prevVersion = cloud.version;
          cloud.version = Number(json.version) || 0;
          if ((json.questions || []).length > cloud.knownCount) {
            cloud.knownCount = json.questions.length;
          }
          if (cloud.dirty && !firstLoad) {
            // Local tabdeeli abhi save nahi hui — cloud copy usay
            // nahi mitayegi; pehle local save hoga (409 par merge).
            return pushToCloud();
          }
          if (firstLoad && cloud.dirtyWhileLoading && bank.length && !isSampleOnly()) {
            // Load ke doran owner ne local bank badal diya tha —
            // usi ko Cloudflare par bhejo, purana wapas na lao.
            cloud.dirtyWhileLoading = false;
            return pushToCloud();
          }
          if ((json.questions || []).length <= 10) {
            // Import ke baad KV der se show kare to purana 10 wala
            // bank local par na likho — intezar wala rasta chalega.
            // IndexedDB cache mein asal bank ho to wohi show rahega.
            if (bank.length > 10 && Number(json.version) > prevVersion) {
              // Doosri device par owner ne confirm karke bank
              // chhota/clear kiya hai (version aage hai) — wohi mano,
              // purani cache wapas na lao.
              bank = validQuestions(json.questions); bumpVersion(); bumpVersion();
              cloud.knownCount = bank.length;
              cloud.updatedAt = json.updatedAt || '';
              cloud.lastSyncAt = Date.now();
              saveLocalCache();
              setCloudState('cloud');
              return true;
            }
            if (bank.length > 10) {
              cloud.lastSyncAt = Date.now();
              setCloudState('cloud',
                'Is browser ki copy show ho rahi hai — Cloudflare par naya bank show honay mein der ho rahi hai.');
              return true;
            }
            return skipImport ? false : importFromGithub();
          }
          bank = validQuestions(json.questions); bumpVersion();
          cloud.knownCount = bank.length;
          if (!skipImport && json.importTag !== 'chem9-66-20261224') {
            // GitHub par naye sawal (Chem 9 ke 66 MCQ) — Worker sirf
            // naye merge karega, purana bank overwrite nahi hoga.
            saveLocalCache();
            return importFromGithub();
          }
          if (json.review && typeof json.review === 'object') {
            try { localStorage.setItem(REVIEW_STORAGE, JSON.stringify(json.review)); } catch (e) { /* blocked */ }
          }
          cloud.updatedAt = json.updatedAt || '';
          cloud.lastSyncAt = Date.now();
          saveLocalCache();
          setCloudState('cloud');
          return true;
        }
        // Cloudflare par abhi bank nahi hai.
        cloud.updatedAt = '';
        if (bank.length && !isSampleOnly()) return pushToCloud();
        return skipImport ? false : importFromGithub();
      })
      .catch(function (err) {
        // ready nahi hota: jab tak Cloudflare bank parha na jaye,
        // local copy us par nahi bheji jati (asal bank mit sakta tha).
        // IndexedDB cache wala bank screen par rehta hai, aur sync
        // khud dobara koshish karti hai (zyada se zyada 3 dafa).
        cloud.lastSyncAt = Date.now();
        syncRetries++;
        if (syncRetries <= 3) {
          setCloudState('error', err.message +
            ' — 15 second baad khud dobara koshish hogi.' +
            (bank.length > 10 ? ' Bank is browser ki copy se show ho raha hai.' : ''));
          setTimeout(function () {
            if (hasAuth() && cloud.state === 'error') syncFromCloud(false, true);
          }, 15000);
        } else {
          setCloudState('error', err.message +
            (bank.length > 10 ? ' Bank is browser ki copy se show ho raha hai.' : ''));
        }
        return false;
      })
      .then(function (ok) {
        if (syncInFlight === wrapped) syncInFlight = null;
        return ok;
      });
    syncInFlight = wrapped;
    return wrapped;
  }

  // Bank screen khulne par: aakhri sync ko 2 minute se zyada ho
  // gaya ho, ya pichli sync fail hui ho, to Cloudflare se taza
  // bank le ao (doosri device ki tabdeeli).
  function syncIfStale() {
    if (!hasAuth() || cloud.state === 'loading' || cloud.state === 'saving') return;
    if (cloud.state === 'error' || Date.now() - cloud.lastSyncAt > 120000) {
      syncFromCloud(false, true);
    }
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) bank = validQuestions(parsed);
      }
    } catch (e) { bank = []; }
    // Browser ko kaho ke is site ka data (IndexedDB bank cache)
    // khud saaf na kare.
    try {
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(function () { /* ignore */ });
      }
    } catch (e) { /* ignore */ }
    // Pehle IndexedDB cache (refresh par bank foran show), phir
    // zaroorat ho to Cloudflare check peeche chalta hai.
    initialSettled = false;
    initialLoadPromise = loadCacheFromIDB().then(function (record) {
      initialSettled = true;
      if (!hasAuth()) {
        setCloudState('local');
        return false;
      }
      var cacheAge = record && record.savedAt
        ? Date.now() - Number(record.savedAt) : Infinity;
      if (record && bank.length > 10 && cacheAge < 120000 && !cloud.dirty) {
        // Taza cache hai — refresh par poora bank dobara download
        // karne ki zaroorat nahi. Bank screen khulne par ya
        // cloud refresh dabane par Cloudflare se taza check hoga.
        cloud.ready = true;
        cloud.lastSyncAt = Number(record.savedAt) || Date.now();
        setCloudState('cloud',
          'Is browser ki taza copy show ho rahi hai — asal bank Cloudflare par hai.');
        return true;
      }
      return syncFromCloud(false, true);
    });
    return bank.slice();
  }

  function save() {
    bumpVersion();
    saveLocalCache();
    scheduleCloudPush();
  }

  // Multi-tab: doosri tab ne bank badla to cache se dobara parho —
  // Cloudflare ko dobara nahi bulana (woh tab khud save kar rahi
  // hai), warna har tabdeeli par sync ka shor hoga.
  function reloadLocal() {
    loadCacheFromIDB().then(function (record) {
      if (record) return;
      try {
        var raw = localStorage.getItem(STORAGE_KEY);
        var parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed) && parsed.length) {
          bank = validQuestions(parsed); bumpVersion();
          notifyUpdated();
        }
      } catch (e) { /* purana bank barqarar */ }
    });
    return bank.slice();
  }

  // Import CSV. Default mode is 'merge': new questions are appended
  // to the existing bank and duplicates (same normalized question +
  // options + correct, whether already in the bank or repeated inside
  // the file) are skipped and counted — an import can no longer wipe
  // the old bank by accident. The bank is replaced only when the
  // caller explicitly passes { mode: 'replace' }, and even then an
  // import with no valid questions leaves the bank untouched.
  // Returns { questions (the bank after import), errors, added,
  // duplicates, total, warning }.
  function importCSVText(text, options) {
    var mode = options && options.mode === 'replace' ? 'replace' : 'merge';
    var result = rowsToQuestions(parseCSV(String(text || '')));
    var added = 0;
    var duplicates = 0;
    if (result.questions.length) {
      var base = mode === 'replace' ? [] : bank.slice();
      var seen = {};
      base.forEach(function (q) { seen[dedupeKey(q)] = true; });
      var overCap = 0;
      result.questions.forEach(function (q) {
        var key = dedupeKey(q);
        if (seen[key]) { duplicates++; return; }
        if (base.length >= CLOUD_CAP) { overCap++; return; }
        seen[key] = true;
        base.push(q);
        added++;
      });
      if (overCap) {
        result.errors.push('Bank ki hadd ' + CLOUD_CAP + ' sawal hai — ' + overCap +
          ' sawal import nahi hue. Pehle kuch sawal delete karein ya alag bank rakhein.');
      }
      bank = base;
      save();
    }
    return {
      questions: bank.slice(),
      errors: result.errors,
      added: added,
      duplicates: duplicates,
      total: bank.length,
      warning: capWarning().trim()
    };
  }

  function loadSample() {
    allowShrinkOnce = true; // owner confirm karke sample lagata hai
    cloud.knownCount = 10;
    bank = sampleQuestions();
    save();
    return bank.slice();
  }

  function clear() { bank = []; allowEmptyOnce = true; allowShrinkOnce = true; cloud.knownCount = 0; save(); }

  function add(q) { bank.push(normalizeQuestion(q)); save(); return bank.slice(); }

  function replaceAt(index, q) {
    if (index >= 0 && index < bank.length) {
      // Fields the caller did not supply at all keep their old values,
      // so an edit form without class/subject/chapter/used fields does
      // not erase them.
      var merged = Object.assign({}, bank[index], q || {});
      bank[index] = normalizeQuestion(merged);
      save();
    }
    return bank.slice();
  }

  // Delete one question. Returns the removed question, or null when
  // the index is out of range (bank untouched then).
  function removeAt(index) {
    if (!(index >= 0 && index < bank.length)) return null;
    var removed = bank.splice(index, 1)[0];
    save();
    return removed;
  }

  // Mark questions as used in a video: usedCount + 1 and lastUsedAt =
  // now, matched by normalized question text (objects or plain strings
  // both accepted). Returns how many bank entries were updated.
  function markUsed(questions) {
    if (!Array.isArray(questions) || !questions.length) return 0;
    var wanted = {};
    var wantedText = {};
    questions.forEach(function (q) {
      if (typeof q === 'string') {
        var tk = normalizeForKey(q);
        if (tk) wantedText[tk] = true;
      } else if (q && q.question) {
        wanted[dedupeKey(normalizeQuestion(q))] = true;
      }
    });
    var now = new Date().toISOString();
    var marked = 0;
    bank.forEach(function (q) {
      if (!wanted[dedupeKey(q)] && !wantedText[normalizeForKey(q.question)]) return;
      q.usedCount = (parseInt(q.usedCount, 10) || 0) + 1;
      q.lastUsedAt = now;
      marked++;
    });
    if (marked) save();
    return marked;
  }

  // Forget all used-tracking. Returns how many entries had been used.
  function resetUsed() {
    var cleared = 0;
    bank.forEach(function (q) {
      if (q.usedCount || q.lastUsedAt) cleared++;
      q.usedCount = 0;
      q.lastUsedAt = '';
    });
    if (bank.length) save();
    return cleared;
  }

  function topics() {
    var seen = {};
    bank.forEach(function (q) {
      var t = (q.domain || q.certificate || 'General').trim() || 'General';
      seen[t] = true;
    });
    return Object.keys(seen).sort();
  }

  // Filter values compare loosely: case/spacing/punctuation do not
  // matter, and a leading class/chapter word does not either, so
  // classLevel '9' matches 'Class 9' and chapter '1' matches
  // 'Chapter 1'.
  function normalizeFilter(value) {
    return normalizeForKey(value).replace(/^(class|chapter|ch|unit)\s+/, '');
  }

  function shuffleInPlace(list) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    }
    return list;
  }

  // pick(count, topic, shuffle[, filters]) — the original signature —
  // or pick(count, filters) with filters =
  // { topic, classLevel (or class), subject, chapter, shuffle,
  //   unusedFirst }. unusedFirst orders least-used first (then
  // longest-ago used), so repeat videos stop reusing the first
  // questions; combined with shuffle, each equal-usedCount group is
  // shuffled internally. Status/verified filtering stays in app.js.
  function pick(count, topic, shuffle, filters) {
    if (topic && typeof topic === 'object') {
      filters = topic;
      topic = filters.topic;
      shuffle = filters.shuffle;
    }
    filters = filters || {};
    var wantClass = normalizeFilter(
      filters.classLevel != null ? filters.classLevel : filters['class']);
    var wantSubject = normalizeFilter(filters.subject);
    var wantChapter = normalizeFilter(filters.chapter);
    var pool = bank.filter(function (q) {
      if (topic && topic !== 'All topics' &&
          normalizeForKey(q.domain || q.certificate || 'General') !== normalizeForKey(topic)) return false;
      if (wantClass && normalizeFilter(q.classLevel) !== wantClass) return false;
      if (wantSubject && normalizeFilter(q.subject) !== wantSubject) return false;
      if (wantChapter && normalizeFilter(q.chapter) !== wantChapter) return false;
      return true;
    });
    var unusedFirst = filters.unusedFirst || filters.order === 'unused-first';
    if (unusedFirst) {
      pool = pool
        .map(function (q, i) { return { q: q, i: i }; })
        .sort(function (a, b) {
          var usedDiff = (a.q.usedCount || 0) - (b.q.usedCount || 0);
          if (usedDiff) return usedDiff;
          var aAt = a.q.lastUsedAt || '';
          var bAt = b.q.lastUsedAt || '';
          if (aAt !== bAt) return aAt < bAt ? -1 : 1;
          return a.i - b.i;
        })
        .map(function (entry) { return entry.q; });
      if (shuffle) {
        // Shuffle inside each equal-usedCount run only, so unused
        // questions still come before used ones.
        var start = 0;
        while (start < pool.length) {
          var end = start + 1;
          while (end < pool.length &&
                 (pool[end].usedCount || 0) === (pool[start].usedCount || 0)) end++;
          var group = shuffleInPlace(pool.slice(start, end));
          for (var g = 0; g < group.length; g++) pool[start + g] = group[g];
          start = end;
        }
      }
    } else if (shuffle) {
      pool = shuffleInPlace(pool.slice());
    }
    var n = parseInt(count, 10);
    return pool.slice(0, Math.max(1, isNaN(n) ? 10 : n));
  }

  window.OneStudioBank = {
    HEADER: HEADER,
    CLOUD_CAP: CLOUD_CAP,
    load: load,
    reloadLocal: reloadLocal,
    save: save,
    importCSVText: importCSVText,
    questionsToCSV: questionsToCSV,
    loadSample: loadSample,
    clear: clear,
    add: add,
    replaceAt: replaceAt,
    removeAt: removeAt,
    markUsed: markUsed,
    resetUsed: resetUsed,
    topics: topics,
    pick: pick,
    sampleCSV: function () { return questionsToCSV(sampleQuestions()); },
    syncFromCloud: syncFromCloud,
    whenCacheLoaded: function () {
      return initialLoadPromise || Promise.resolve(false);
    },
    syncIfStale: syncIfStale,
    pushToCloud: pushToCloud,
    cloudStatusText: cloudStatusText,
    get cloudState() { return cloud.state; },
    get all() { return bank.slice(); },
    get count() { return bank.length; },
    get version() { return bankVersion; }
  };
})();
