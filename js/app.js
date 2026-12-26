/* One Studio Web v1 — app wiring.
   Connects the New Video screen, the question bank and Settings to
   bank.js / narration.js / gemini.js / render.js. Plain DOM, no framework. */

(function () {
  'use strict';

  var Bank = window.OneStudioBank;
  var N = window.OneStudioNarration;
  var Gemini = window.OneStudioGemini;
  var Render = window.OneStudioRender;

  var SETTINGS_KEY = 'one-studio-web-ui-v1';

  function $(id) { return document.getElementById(id); }

  var ui = {
    topic: 'All topics',
    count: 10,
    shuffle: false,
    template: 'Default',
    top100Title: 'Top 100 MCQs',
    format: 'fast',
    speakLetter: true,
    speakNumber: true,
    speakOptions: true,
    thinkTime: 5,
    questionsPerRequest: 5,
    voiceProvider: 'gemini', // 'gemini' | 'elevenlabs'
    elevenModel: 'eleven_v4',
    elevenVoiceId: '',
    elevenVoiceName: '',
    pickMode: 'auto',
    aspect: '9:16',
    includeDraft: false,
    alpMode: 'alp', // 'alp' sirf ALP | 'all' tamam | 'non' sirf Non-ALP
    classLevel: '',
    subject: '',
    chapter: '',
    channelName: '', // khali = content ke mutabiq khud (Exam/Money)
    tagline: '',
    lang: 'en',
    photoBg: '',
    finAspect: '9:16',
    finFormat: 'fast',
    design: { bg: '', optStyle: '', timerStyle: '' }
  };

  // Owner order 2026-12-24: think time is a pick of 3, 5 or
  // 10 seconds only — what Settings shows is exactly what the
  // video countdown uses (no hidden 10s default anywhere).
  function normalizeThinkTime(value) {
    var n = parseInt(value, 10);
    return (n === 3 || n === 5 || n === 10) ? n : 5;
  }
  // Owner order 2026-12-24: questions per Gemini request ka option.
  // 1/2/3/5 proven batch route hai; 10 "try" hai — 10 sawal ek
  // request mein bhejne ki koshish, fail/lamba ho to khud 5+5
  // fallback (awaz khamosh nahi hogi). Default 5 hi rehta hai.
  function normalizeQuestionsPerRequest(value) {
    var n = parseInt(value, 10);
    return [1, 2, 3, 5, 10].indexOf(n) >= 0 ? n : 5;
  }

  /* ---------- Professional mock v5 shell (applied 2026-12-24) ----------
     Dashboard / New Video / Bank / Review / Videos / Design /
     Finance / Settings in one app shell. Selection, review
     decisions, video history and saved looks live in this browser;
     questions themselves stay in bank.js storage. Nothing here
     deletes a question: Reject only flags it out of auto-pick. */
  var SELECTION_KEY = 'one-studio-web-selection-v1';
  var REVIEW_KEY = 'one-studio-web-review-v1';
  var VIDEOS_KEY = 'one-studio-web-videos-v1';
  var LOOKS_KEY = 'one-studio-web-looks-v1';
  var bankFilter = 'all';
  var bankSearchText = '';
  var bankTopic = 'All topics';
  var bankCollapsedTopics = {};
  var previewIndex = 0;
  var editingIndex = -1;
  var editReturnView = ''; // Review se Edit khule to save ke baad wapas Review
  var currentView = 'dashboard';
  // Design Studio mock state (applied 2026-12-24): tab, category,
  // page — templates 12-12 ke pages mein, scrolling khatam.
  var designTab = 'template';
  var designCat = 'all';
  var designPage = 0;
  var designPlayTimer = null;
  var keyEditingSlot = '';
  var bankClass = '';
  var bankSubject = '';
  var bankChapter = '';
  var bankLang = ''; // '' dono | 'ur' | 'en' (mock step 2)
  var bankSource = ''; // '' | Exercise | Additional | Past Paper
  var bankAlp = ''; // '' tamam | 'alp' sirf ALP | 'non' sirf Non-ALP
  var bankUnusedFirst = false;
  var bankShown = 50; // ek waqt mein sirf 50 cards — 200 phone hang karte thay
  var reviewShown = 50;
  var importMode = 'merge';
  var exactQuestions = null; // re-render: purani video ke exact sawal
  var currentCancelFlag = null;
  var lastYtEntry = null;
  var lastSessionVideoId = '';
  var renderRunning = false;
  var CHECKS_KEY = 'one-studio-web-ai-checks-v1';
  var SETS_KEY = 'one-studio-web-sets-v1'; // sirf cache, asal Cloudflare par
  var videoSets = null; // null = abhi load nahi hue
  var setsFilter = 'all'; // all | pending | done
  var setsCloudBusy = false;
  var guardCache = {};
  var statusVersion = 0; // review/AI faisla badle to bank index taza bane

  function loadJSON(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(key) || 'null');
      if (v == null) return fallback;
      if (Array.isArray(fallback) && !Array.isArray(v)) return fallback;
      if (fallback && typeof fallback === 'object' && !Array.isArray(fallback) &&
          (typeof v !== 'object' || Array.isArray(v))) return fallback;
      return v;
    } catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* blocked */ }
    if (!applyingCloudSettings) {
      touchSettingsStamp();
      scheduleCloudSync();
    }
  }
  var keyCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  function questionKey(q) {
    if (q && typeof q === 'object' && keyCache && keyCache.has(q)) return keyCache.get(q);
    var o = q || {};
    var key = [String(o.domain || o.certificate || ''), String(o.question || ''),
      (Array.isArray(o.options) ? o.options : []).join('|')].join('::');
    if (q && typeof q === 'object' && keyCache) keyCache.set(q, key);
    return key;
  }
  var cachedSelection = null;
  var cachedSelectionSet = null;
  function selectionSet() {
    if (!cachedSelection) {
      cachedSelection = loadJSON(SELECTION_KEY, []);
      cachedSelectionSet = {};
      cachedSelection.forEach(function (k) { cachedSelectionSet[k] = true; });
    }
    return cachedSelection;
  }
  function setSelection(list) {
    cachedSelection = list;
    cachedSelectionSet = {};
    list.forEach(function (k) { cachedSelectionSet[k] = true; });
    saveJSON(SELECTION_KEY, list);
  }
  function isSelected(q) {
    selectionSet();
    return Boolean(cachedSelectionSet[questionKey(q)]);
  }
  var cachedReviewMap = null;
  var cachedAiMap = null;
  var statusCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  function reviewMap() {
    if (!cachedReviewMap) cachedReviewMap = loadJSON(REVIEW_KEY, {});
    return cachedReviewMap;
  }
  function aiCheckMap() {
    if (!cachedAiMap) cachedAiMap = loadJSON(CHECKS_KEY, {});
    return cachedAiMap;
  }
  function setAiCheck(q, result) {
    var map = aiCheckMap();
    map[questionKey(q)] = {
      ok: Boolean(result && result.ok),
      issues: (result && result.issues) || [],
      suggestedCorrect: (result && result.suggestedCorrect) || null,
      at: new Date().toISOString()
    };
    cachedAiMap = map;
    statusVersion++;
    statusCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
    saveJSON(CHECKS_KEY, map);
  }
  // Local heuristic check (AI check ka fallback bhi, verified ki
  // sakht tareef bhi): guardProblems + duplicate options + missing
  // source/explanation + bunyadi structure.
  function localIssues(q, includeGuard) {
    var issues = [];
    if (!q || !String(q.question || '').trim()) issues.push('Question text missing hai.');
    var opts = (q && q.options) || [];
    if (opts.length !== 4) issues.push('Exactly 4 options chahiyein.');
    var seen = {};
    opts.forEach(function (o, i) {
      var t = String(o == null ? '' : o).trim();
      if (!t) issues.push('Option ' + 'ABCD'[i] + ' khaali hai.');
      var k = t.toLowerCase();
      if (k && seen[k]) issues.push('Duplicate option: "' + t + '" do dafa hai.');
      seen[k] = true;
    });
    if ('ABCD'.indexOf(q && q.correct) < 0) issues.push('Correct answer A-D mein nahi hai.');
    if (!String((q && q.source) || '').trim()) issues.push('Source missing hai.');
    if (!String((q && q.explanation) || '').trim()) issues.push('Explanation missing hai.');
    if (includeGuard === false) return issues;
    try {
      var cacheKey = questionKey(q) + '::' + q.correct + '::' + (q.explanation || '');
      if (!guardCache[cacheKey]) {
        guardCache[cacheKey] = (N.guardProblems ? N.guardProblems(q, narrationSettings()) : []);
      }
      guardCache[cacheKey].forEach(function (g) {
        if (issues.indexOf(g) < 0) issues.push(g);
      });
    } catch (e) { /* guard best-effort */ }
    return issues;
  }
  function basicValid(q) {
    return Boolean(q && String(q.question || '').trim() &&
      Array.isArray(q.options) && q.options.length === 4 &&
      q.options.every(function (o) { return String(o || '').trim(); }) &&
      'ABCD'.indexOf(q.correct) >= 0);
  }
  // Verified (sakht): source + explanation + 4 alag options + sahi
  // structure + koi local issue nahi. Owner ka Keep faisla structure
  // theek honay par verified rakhta hai; AI check fail ho to draft.
  function questionStatus(q) {
    if (statusCache && q && typeof q === 'object' && statusCache.has(q)) {
      return statusCache.get(q);
    }
    var result = computeQuestionStatus(q);
    if (statusCache && q && typeof q === 'object') statusCache.set(q, result);
    return result;
  }
  function computeQuestionStatus(q) {
    var decided = reviewMap()[questionKey(q)];
    if (decided === 'flagged') return 'flagged';
    if (q.notes && /flag|doubt|check/i.test(q.notes) && decided !== 'verified') return 'flagged';
    if (!basicValid(q)) return 'draft';
    var ai = aiCheckMap()[questionKey(q)];
    if (ai && ai.ok === false && decided !== 'verified') return 'draft';
    if (decided === 'verified') return 'verified';
    var opts = q.options.map(function (o) { return String(o).trim().toLowerCase(); });
    var distinct = opts.filter(function (o, i) { return opts.indexOf(o) === i; }).length === 4;
    // Guard (narration) maslay verified nahi girate — woh Review
    // Queue mein dikhte hain; structure/source/explanation girate hain.
    // Examly bank ke MCQ (owner order 2026-12-24, tamam classes
    // class/chapter wise): un mein explanation hoti hi nahi, is liye
    // sirf explanation ki kami unhein draft nahi karti — source +
    // saaf structure par auto-pick ke qabil hain. ALP smart=no walay
    // notes mein flag ke saath aate hain, woh oopar flagged ho jate
    // hain aur auto video mein kabhi nahi aate.
    var examly = /^examly-/.test(String(q.certificate || ''));
    var issues = localIssues(q, false).filter(function (issue) {
      return !(examly && issue === 'Explanation missing hai.');
    });
    return (distinct && q.source && (q.explanation || examly) && issues.length === 0)
      ? 'verified' : 'draft';
  }
  function setQuestionStatus(q, status) {
    var map = reviewMap();
    map[questionKey(q)] = status;
    cachedReviewMap = map;
    statusVersion++;
    statusCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
    saveJSON(REVIEW_KEY, map);
    Bank.save(); // review faisla bhi Cloudflare bank ke saath jata hai
  }
  function videoHistory() { return loadJSON(VIDEOS_KEY, []); }
  function addVideoHistory(entry) {
    if (!entry.id) entry.id = 'v' + Date.now().toString(36) +
      Math.random().toString(36).slice(2, 8);
    var list = videoHistory();
    list.unshift(entry);
    list.slice(60).forEach(function (old) {
      if (old.id) deleteVideoBlob(old.id).catch(function () { /* ignore */ });
    });
    saveJSON(VIDEOS_KEY, list.slice(0, 60));
    renderDashboard();
    renderVideos();
    return entry;
  }
  function updateVideoHistory(id, patch) {
    var list = videoHistory().map(function (v) {
      return v.id === id ? Object.assign({}, v, patch) : v;
    });
    saveJSON(VIDEOS_KEY, list);
    renderVideos();
    renderDashboard();
  }
  function esc(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function topicOf(q) { return String((q && (q.domain || q.certificate)) || 'General').trim() || 'General'; }
  // New Video par topic/class/subject controls nahi hain (owner
  // 2026-12-24) — selection Bank/Sets mein hoti hai. Video ka
  // title/intro/key topic chune hue sawalon se khud banta hai.
  function videoTopicFor(questions) {
    var list = (questions || []).filter(Boolean);
    if (!list.length) return 'Quiz';
    function uniq(values) {
      var seen = {}, out = [];
      values.forEach(function (v) {
        v = String(v || '').trim();
        if (v && !seen[v]) { seen[v] = true; out.push(v); }
      });
      return out;
    }
    var topics = uniq(list.map(topicOf));
    if (topics.length === 1 && topics[0] !== 'General') return topics[0];
    var classes = uniq(list.map(function (q) {
      return String(q.classLevel || '').replace(/^class\s+/i, '').trim();
    }));
    var subjects = uniq(list.map(function (q) { return q.subject; }));
    if (classes.length === 1 && subjects.length === 1) {
      return 'Class ' + classes[0] + ' ' + subjects[0];
    }
    if (subjects.length === 1) return subjects[0];
    return 'Quiz';
  }
  // Channel naam content ke mutabiq (owner 2026-12-24): exam/class/
  // subject sawal par "Exam Quiz", money/finance/real-estate/
  // insurance par "Money Quiz", galat naam kabhi nahi. User ne apna
  // alag naam likha ho to wohi rehta hai.
  function channelForContent(questions, topic, explicit) {
    var name = String(explicit == null ? ui.channelName : explicit).trim();
    var known = ['', 'money quiz', 'exam quiz', 'one studio', 'one studio web'];
    if (known.indexOf(name.toLowerCase()) < 0) return name;
    var list = (questions || []).filter(Boolean);
    var text = [topic || ''].concat(list.map(function (q) {
      return [q.domain, q.certificate, q.subject, q.classLevel, q.source, q.topic]
        .filter(Boolean).join(' ');
    })).join(' ').toLowerCase();
    var money = /real estate|insurance|personal finance|finance|credit score|debt|budget|mortgage|money quiz|banking|loan|invest/.test(text);
    var exam = /class\s*\d|chemistry|physics|biology|mathematics|math|english|urdu|islamiat|pakistan studies|computer science|general science|board|exam|chapter/.test(text) ||
      list.some(function (q) { return q.classLevel || q.subject; });
    if (money && !exam) return 'Money Quiz';
    return 'Exam Quiz';
  }
  function langOf(q) {
    var d = String((q && q.domain) || '');
    if (/\(Urdu\)\s*$/.test(d)) return 'ur';
    if (/\(English\)\s*$/.test(d)) return 'en';
    var c = String((q && q.certificate) || '');
    if (/-ur$/.test(c)) return 'ur';
    if (/-en$/.test(c)) return 'en';
    return '';
  }
  function sourceKind(q) {
    var src = String((q && q.source) || '');
    if (/past paper/i.test(src)) return 'Past Paper';
    if (/additional/i.test(src)) return 'Additional';
    if (/exercise/i.test(src)) return 'Exercise';
    return '';
  }
  // ALP option (owner order 2026-12-24): Examly se aaye sawalon mein
  // ALP smart=no walay notes mein 'flag: ALP smart=no' ke saath hain
  // (deleted/outside syllabus). Baqi Examly sawal ALP hain. Jo sawal
  // Examly ke nahi (Money Quiz waghera) un par ALP lagu nahi — woh
  // 'ALP only' mein bhi chalte hain, 'Non-ALP' mein nahi aate.
  function alpStatus(q) {
    if (q && /ALP smart=no/i.test(String(q.notes || ''))) return 'non';
    if (q && /^examly-/i.test(String(q.certificate || ''))) return 'alp';
    return '';
  }
  function matchesAlp(q, mode) {
    if (!mode || mode === 'all') return true;
    var st = alpStatus(q);
    if (mode === 'non') return st === 'non';
    return st !== 'non'; // 'alp': ALP + jin par ALP lagu nahi
  }
  function alpLabel(mode) {
    return mode === 'non' ? 'Non-ALP (deleted/outside syllabus)'
      : mode === 'all' ? 'ALP + Non-ALP tamam' : 'sirf ALP';
  }
  // Video ke liye sawal chal sakta hai ya nahi: flagged aam tor par
  // nahi, lekin Non-ALP sawal owner ke ALP option par chalta hai
  // (all/non mode) — woh sirf syllabus se bahir hai, kharab nahi.
  function blockedForVideo(q) {
    if (!basicValid(q)) return true;
    if (questionStatus(q) !== 'flagged') return false;
    if (alpStatus(q) === 'non' && ui.alpMode !== 'alp' &&
        !(reviewMap()[questionKey(q)] === 'flagged')) return false;
    return true;
  }

  /* Bank index: 16,828 sawalon ki tamam ginti EK dafa, phir cache.
     Pehle har render par dashboard/bank/review alag alag poora bank
     scan karte thay aur har tick par sab dobara banta tha — yahi
     full hang ki asal wajah thi. Index sirf bank ya status badalne
     par dobara banta hai. */
  var bankIndexCache = null;
  function bankIndex() {
    var version = (Bank.version || 0) + ':' + Bank.count + ':' + statusVersion;
    if (bankIndexCache && bankIndexCache.version === version) return bankIndexCache;
    var idx = {
      version: version, topics: {}, classCounts: {}, langCounts: {},
      subjectCounts: {}, chapterCounts: {}, subjects: {}, chapters: {},
      statusCounts: { verified: 0, draft: 0, flagged: 0 },
      alpCounts: { alp: 0, non: 0, neutral: 0 },
      reviewList: [], unused: 0
    };
    Bank.all.forEach(function (q) {
      var t = topicOf(q);
      idx.topics[t] = (idx.topics[t] || 0) + 1;
      var cls = String(q.classLevel || '').replace(/^class\s+/i, '').trim();
      var lang = langOf(q);
      var subj = String(q.subject || '').trim();
      var ch = String(q.chapter || '').trim();
      if (cls) idx.classCounts[cls] = (idx.classCounts[cls] || 0) + 1;
      if (lang) idx.langCounts[lang] = (idx.langCounts[lang] || 0) + 1;
      if (subj) {
        idx.subjects[subj] = true;
        var sk = cls + '|' + lang + '|' + subj;
        idx.subjectCounts[sk] = (idx.subjectCounts[sk] || 0) + 1;
        var sk2 = cls + '||' + subj;
        idx.subjectCounts[sk2] = (idx.subjectCounts[sk2] || 0) + 1;
        var sk3 = '|' + lang + '|' + subj;
        idx.subjectCounts[sk3] = (idx.subjectCounts[sk3] || 0) + 1;
        var sk4 = '||' + subj;
        idx.subjectCounts[sk4] = (idx.subjectCounts[sk4] || 0) + 1;
      }
      if (ch) {
        idx.chapters[ch] = true;
        var ck = cls + '|' + lang + '|' + subj + '|' + ch;
        idx.chapterCounts[ck] = (idx.chapterCounts[ck] || 0) + 1;
      }
      var st = questionStatus(q);
      idx.statusCounts[st] = (idx.statusCounts[st] || 0) + 1;
      idx.alpCounts[alpStatus(q) || 'neutral']++;
      if (st !== 'verified') idx.reviewList.push(q);
      if (!(q.usedCount > 0)) idx.unused++;
    });
    idx.topicNames = Object.keys(idx.topics).sort(function (a, b) { return a.localeCompare(b); });
    idx.subjectNames = Object.keys(idx.subjects).sort(function (a, b) { return a.localeCompare(b); });
    idx.chapterNames = Object.keys(idx.chapters).sort(function (a, b) {
      return a.localeCompare(b, undefined, { numeric: true });
    });
    bankIndexCache = idx;
    return idx;
  }
  function subjectCount(cls, lang, subj) {
    return bankIndex().subjectCounts[(cls || '') + '|' + (lang || '') + '|' + subj] || 0;
  }
  function chapterCountsFor(cls, lang, subj) {
    var idx = bankIndex();
    var out = {};
    Object.keys(idx.chapterCounts).forEach(function (k) {
      var parts = k.split('|');
      if (cls && parts[0] !== cls) return;
      if (lang && parts[1] !== lang) return;
      if (subj && parts[2] !== subj) return;
      out[parts[3]] = (out[parts[3]] || 0) + idx.chapterCounts[k];
    });
    return out;
  }

  function countCap() { return ui.aspect === '16:9' ? 100 : 10; }
  function manualQuestions() {
    if (exactQuestions && exactQuestions.length) return exactQuestions.slice();
    var byKey = {};
    Bank.all.forEach(function (q) { byKey[questionKey(q)] = q; });
    return selectionSet().map(function (k) { return byKey[k]; })
      .filter(function (q) { return Boolean(q); });
  }
  // Auto/shuffle pool: sirf verified (Include draft on ho tab draft
  // bhi), flagged kabhi nahi, unused pehle (Bank.pick unusedFirst).
  var autoPoolCache = null;
  function autoPool() {
    var shuffle = ui.pickMode === 'shuffle' || ui.shuffle;
    var key = [ui.includeDraft, ui.alpMode, shuffle,
      Bank.count, Bank.version || 0, statusVersion].join('|');
    if (autoPoolCache && autoPoolCache.key === key) return autoPoolCache.pool;
    var pool;
    if (!shuffle) {
      // Hang fix: poora pool sort karne ki bajaye ek scan — kul
      // ginti bhi mil jati hai aur unused sawal pehle bhi.
      var unused = [], used = [], total = 0;
      Bank.all.forEach(function (q) {
        if (!matchesAlp(q, ui.alpMode)) return;
        if (blockedForVideo(q)) return;
        var st = questionStatus(q);
        if (!ui.includeDraft && st !== 'verified' &&
            !(alpStatus(q) === 'non' && ui.alpMode !== 'alp')) return;
        total++;
        if ((q.usedCount || 0) > 0) { if (used.length < 200) used.push(q); }
        else if (unused.length < 200) unused.push(q);
      });
      used.sort(function (a, b) { return (a.usedCount || 0) - (b.usedCount || 0); });
      pool = unused.concat(used);
      pool.totalCount = total;
    } else {
      pool = Bank.pick(100000, 'All topics', shuffle, {
        unusedFirst: true
      }).filter(function (q) {
        if (!matchesAlp(q, ui.alpMode) || blockedForVideo(q)) return false;
        var st = questionStatus(q);
        return ui.includeDraft || st === 'verified' ||
          (alpStatus(q) === 'non' && ui.alpMode !== 'alp');
      });
      pool.totalCount = pool.length;
    }
    autoPoolCache = { key: key, pool: pool };
    return pool;
  }
  // The questions a video will actually use, by pick mode.
  function pickedQuestions() {
    if (ui.pickMode === 'manual') {
      return manualQuestions().slice(0, countCap());
    }
    return autoPool().slice(0, Math.min(countCap(), Math.max(1, ui.count || 10)));
  }
  // Make se pehle ki sakht jaanch — khamoshi se draft/kam sawal kabhi nahi.
  function pickProblem() {
    if (ui.pickMode === 'manual') {
      var manual = manualQuestions();
      if (!manual.length) {
        return 'Manual pick khaali hai — pehle Bank mein sawal select karein. Auto sawal khamoshi se nahi lagaye jayenge.';
      }
      var nonAlpManual = ui.alpMode === 'alp'
        ? manual.filter(function (q) { return alpStatus(q) === 'non'; }) : [];
      if (nonAlpManual.length) {
        return nonAlpManual.length + ' select sawal Non-ALP hain aur ALP option "sirf ALP" par hai — ' +
          'New Video mein ALP option "Tamam" ya "Non-ALP" karein, ya woh sawal selection se hatayen.';
      }
      var badManual = manual.filter(function (q) { return blockedForVideo(q); });
      if (badManual.length) {
        return badManual.length + ' select sawal flagged ya structure-kharab hain — ' +
          'pehle Bank/Review mein theek karein ya selection se hatayen. Video nahi banegi.';
      }
      if (manual.length > countCap()) {
        return manual.length + ' sawal select hain lekin ' +
          (ui.aspect === '16:9' ? 'Long 16:9 mein zyada se zyada 100' : 'Shorts 9:16 mein zyada se zyada 10') +
          ' chal sakte hain — selection kam karein ya Long 16:9 chunein. Koi sawal khamoshi se nahi kata jayega.';
      }
      return '';
    }
    var pool = autoPool();
    var want = Math.min(countCap(), Math.max(1, ui.count || 10));
    if ((pool.totalCount != null ? pool.totalCount : pool.length) < want) {
      return 'Sirf ' + (pool.totalCount != null ? pool.totalCount : pool.length) + ' ' + (ui.includeDraft ? 'verified+draft' : 'verified') +
        ' sawal mile (' + alpLabel(ui.alpMode) + '), ' + want + ' chahiyein. Count kam karein, ALP option badlein, ya Bank se sawal select karein' +
        (ui.includeDraft ? '.' : ', ya "Include draft" on karein — draft khamoshi se shamil nahi honge.');
    }
    return '';
  }
  function renderOptsBase(questions, topic) {
    return {
      format: ui.format === 'classic' ? 'classic' : 'fast',
      aspect: ui.aspect === '16:9' ? '16:9' : '9:16',
      lang: ui.lang === 'ur' ? 'ur' : 'en',
      channelName: channelForContent(questions, topic),
      tagline: (ui.tagline || '').trim(),
      photoBg: ui.photoBg || '',
      optionStyle: ui.design.optStyle || '',
      timerStyle: ui.design.timerStyle || ''
    };
  }
  function voiceRequestsFor(count, per) {
    var qpr = normalizeQuestionsPerRequest(per == null ? ui.questionsPerRequest : per);
    return Math.max(1, Math.ceil((Number(count) || 0) / qpr));
  }
  // ElevenLabs characters ka andaza: intro + har sawal ke segments
  // (sawal/options/jawab) + outro, asal narration text se.
  function elevenCharsFor(questions) {
    if (!questions || !questions.length) return 0;
    var topic = videoTopicFor(questions);
    var total = introText(questions, topic).length + outroText(questions, topic).length;
    questions.forEach(function (q, qi) {
      questionParts(questions, qi).forEach(function (part) { total += part.text.length; });
    });
    return total;
  }

  /* ---------- Gemini key boxes: Urdu / English / topics ----------
     Owner order 2026-12-24: separate key per language and per topic.
     Keys typed here are saved on the Cloudflare Worker (encrypted,
     behind the voice password) and can be deleted from here too.
     Only custom topic NAMES are kept in this browser, never keys. */
  var KEY_TOPICS_STORAGE = 'one-studio-web-key-topics';
  var BUILTIN_KEY_BOXES = [
    { group: 'English', slot: 'english', name: 'English — general' },
    { group: 'English', slot: 'real-estate', name: 'Real Estate' },
    { group: 'English', slot: 'insurance', name: 'Insurance' },
    { group: 'English', slot: 'personal-finance', name: 'Personal Finance' },
    { group: 'Urdu', slot: 'urdu', name: 'Urdu — general' }
  ];
  var keyBoxStatus = {}; // slot -> {hint} when saved on Cloudflare

  function loadCustomKeyTopics() {
    try {
      var list = JSON.parse(localStorage.getItem(KEY_TOPICS_STORAGE) || '[]');
      return Array.isArray(list) ? list.filter(function (t) {
        return t && t.name && t.slot;
      }) : [];
    } catch (e) { return []; }
  }
  function saveCustomKeyTopics(list) {
    try { localStorage.setItem(KEY_TOPICS_STORAGE, JSON.stringify(list)); }
    catch (e) { /* blocked */ }
  }

  function keyBoxesResult(text) {
    var out = $('keyBoxesResult');
    if (out) out.textContent = text || '';
  }

  function renderKeyBoxes() {
    var wrap = $('keyBoxes');
    if (!wrap) return;
    wrap.innerHTML = '';
    var custom = loadCustomKeyTopics();
    var boxes = BUILTIN_KEY_BOXES.concat(custom.map(function (t) {
      return { group: 'My topics', slot: t.slot, name: t.name, custom: true };
    }));
    var lastGroup = '';
    boxes.forEach(function (box) {
      if (box.group !== lastGroup) {
        lastGroup = box.group;
        var label = document.createElement('div');
        label.className = 'key-group-label';
        label.textContent = box.group;
        wrap.appendChild(label);
      }
      var saved = keyBoxStatus[box.slot];
      var editing = keyEditingSlot === box.slot;
      var card = document.createElement('div');
      card.className = 'key-box';
      var head = document.createElement('div');
      head.className = 'key-box-head';
      var name = document.createElement('span');
      name.className = 'key-box-name';
      name.textContent = box.name;
      var status = document.createElement('span');
      status.className = 'key-box-status' + (saved ? ' saved' : '');
      status.textContent = !Gemini.hasAuth()
        ? 'Unlock first (refresh karke password likhein)'
        : (saved ? 'Saved on Cloudflare ••••' + saved.hint : 'Not saved');
      head.appendChild(name);
      head.appendChild(status);
      card.appendChild(head);

      function deleteButton() {
        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn danger';
        delBtn.textContent = 'Delete';
        delBtn.setAttribute('aria-label', box.name + ' ki key delete karein');
        delBtn.addEventListener('click', function () {
          if (!Gemini.hasAuth()) {
            keyBoxesResult('Pehle unlock karen (page refresh karke password likhen), phir Delete karen.');
            return;
          }
          if (!window.confirm(box.name + ' ki key Cloudflare se delete kar dein?')) return;
          delBtn.disabled = true;
          Gemini.deleteKey(box.slot).then(function () {
            delete keyBoxStatus[box.slot];
            if (keyEditingSlot === box.slot) keyEditingSlot = '';
            if (box.custom) {
              saveCustomKeyTopics(loadCustomKeyTopics().filter(function (t) {
                return t.slot !== box.slot;
              }));
            }
            keyBoxesResult(box.name + ' key delete ho gayi.');
            renderKeyBoxes();
          }).catch(function (err) {
            keyBoxesResult(box.name + ' key delete nahi hui: ' + err.message);
          }).then(function () { delBtn.disabled = false; });
        });
        return delBtn;
      }

      if (!editing) {
        // Saved key par Edit, khaali box par Add key (mock 2026-12-24).
        var row = document.createElement('div');
        row.className = 'key-box-row';
        var editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = saved ? 'btn primary' : 'btn navy';
        editBtn.textContent = saved ? '✎ Edit' : 'Add key';
        editBtn.addEventListener('click', function () {
          if (!Gemini.hasAuth()) {
            keyBoxesResult('Pehle unlock karen (page refresh karke password likhen), phir key ' +
              (saved ? 'edit' : 'add') + ' karen.');
            $('voicePassword').focus();
            return;
          }
          keyEditingSlot = box.slot;
          renderKeyBoxes();
          var inp = wrap.querySelector('.key-edit-input');
          if (inp) inp.focus();
        });
        row.appendChild(editBtn);
        if (saved) row.appendChild(deleteButton());
        card.appendChild(row);
        wrap.appendChild(card);
        return;
      }

      // Edit mode: purani key nazar nahi aati (Cloudflare par
      // encrypted hai, sirf aakhri 4 huroof) — nayi key paste karke
      // Test key, phir Save new key; purani khud badal jati hai.
      var note = document.createElement('p');
      note.className = 'key-edit-note';
      note.textContent = saved
        ? 'Purani key (••••' + saved.hint + ') dikhai nahi ja sakti — woh Cloudflare par encrypted save hai. Neeche nayi key likhein, woh purani ki jagah save ho jayegi.'
        : 'Is topic ki key Cloudflare par encrypted save hogi. Voice password lazmi hai — usi se key khulti hai.';
      card.appendChild(note);
      var editRow = document.createElement('div');
      editRow.className = 'key-box-row';
      var input = document.createElement('input');
      input.className = 'key-edit-input';
      input.type = 'password';
      input.autocomplete = 'off';
      input.placeholder = saved ? 'Nayi key yahan paste karein' : 'Gemini key yahan paste karein';
      input.setAttribute('aria-label', box.name + ' nayi Gemini key');
      var eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.className = 'btn key-eye';
      eyeBtn.textContent = '👁';
      eyeBtn.setAttribute('aria-label', 'Key dikhao ya chhupao');
      eyeBtn.addEventListener('click', function () {
        input.type = input.type === 'password' ? 'text' : 'password';
        eyeBtn.textContent = input.type === 'password' ? '👁' : '🙈';
      });
      editRow.appendChild(input);
      editRow.appendChild(eyeBtn);
      card.appendChild(editRow);

      var btnRow = document.createElement('div');
      btnRow.className = 'key-box-row';
      btnRow.style.marginTop = '8px';
      function keyProblem() {
        if (!Gemini.hasAuth()) return 'Pehle unlock karen (page refresh karke password likhen).';
        if (input.value.trim().length < 12) {
          return box.name + ': poori Gemini key paste karein (kam az kam 12 huroof).';
        }
        return '';
      }
      var testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'btn';
      testBtn.textContent = 'Test key';
      testBtn.addEventListener('click', function () {
        var problem = keyProblem();
        if (problem) { keyBoxesResult(problem); return; }
        testBtn.disabled = true;
        keyBoxesResult(box.name + ' key test ho rahi hai (1 request)…');
        Gemini.testKey(input.value.trim()).then(function (r) {
          keyBoxesResult(r.ok
            ? '✓ ' + box.name + ' key theek hai — ab Save new key dabayein.'
            : '✗ ' + box.name + ' key test fail: ' + r.message);
        }).then(function () { testBtn.disabled = false; });
      });
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn primary';
      saveBtn.textContent = saved ? 'Save new key' : 'Save key';
      saveBtn.addEventListener('click', function () {
        var problem = keyProblem();
        if (problem) { keyBoxesResult(problem); return; }
        var key = input.value.trim();
        saveBtn.disabled = true;
        keyBoxesResult(box.name + ' key Cloudflare par save ho rahi hai…');
        Gemini.saveKey(box.slot, key).then(function (r) {
          keyBoxStatus[box.slot] = { hint: r.hint || key.slice(-4) };
          keyEditingSlot = '';
          keyBoxesResult(box.name + ' key save ho gayi (••••' +
            keyBoxStatus[box.slot].hint + '). Ab is topic ki video isi key se banegi.');
          renderKeyBoxes();
        }).catch(function (err) {
          keyBoxesResult(box.name + ' key save nahi hui: ' + err.message);
        }).then(function () { saveBtn.disabled = false; });
      });
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () {
        keyEditingSlot = '';
        renderKeyBoxes();
      });
      btnRow.appendChild(testBtn);
      btnRow.appendChild(saveBtn);
      btnRow.appendChild(cancelBtn);
      if (saved) btnRow.appendChild(deleteButton());
      card.appendChild(btnRow);
      wrap.appendChild(card);
    });
  }

  function refreshKeyBoxes() {
    renderKeyBoxes();
    if (!Gemini.hasAuth()) return;
    Gemini.listKeys().then(function (r) {
      keyBoxStatus = {};
      var custom = loadCustomKeyTopics();
      var known = {};
      BUILTIN_KEY_BOXES.concat(custom).forEach(function (b) { known[b.slot] = true; });
      (r.slots || []).forEach(function (s) {
        keyBoxStatus[s.slot] = { hint: s.hint || '' };
        // A topic key saved from another device gets its box back here.
        if (!known[s.slot]) {
          custom.push({ name: s.slot.replace(/-/g, ' '), slot: s.slot });
          known[s.slot] = true;
        }
      });
      saveCustomKeyTopics(custom);
      renderKeyBoxes();
    }).catch(function (err) {
      keyBoxesResult('Saved keys check nahi huin: ' + err.message);
    });
  }

  /* ---------- ElevenLabs key box + voice list ---------- */
  var elevenKeyState = { saved: false, hint: '' };
  var elevenEditing = false;
  var elevenVoices = [];

  function elevenKeyResult(text) {
    var out = $('elevenKeyResult');
    if (out) out.textContent = text || '';
  }
  function renderElevenKeyBox() {
    var wrap = $('elevenKeyBox');
    if (!wrap) return;
    wrap.innerHTML = '';
    var card = document.createElement('div');
    card.className = 'key-box';
    var head = document.createElement('div');
    head.className = 'key-box-head';
    var name = document.createElement('span');
    name.className = 'key-box-name';
    name.textContent = 'ElevenLabs API key';
    var status = document.createElement('span');
    status.className = 'key-box-status' + (elevenKeyState.saved ? ' saved' : '');
    status.textContent = !Gemini.hasAuth()
      ? 'Unlock first (refresh karke password likhein)'
      : (elevenKeyState.saved ? 'Saved on Cloudflare ••••' + elevenKeyState.hint : 'Not saved');
    head.appendChild(name);
    head.appendChild(status);
    card.appendChild(head);

    function deleteButton() {
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () {
        if (!Gemini.hasAuth()) { elevenKeyResult('Pehle unlock karen, phir Delete karen.'); return; }
        if (!window.confirm('ElevenLabs key Cloudflare se delete kar dein?')) return;
        delBtn.disabled = true;
        Gemini.deleteElevenKey().then(function () {
          elevenKeyState = { saved: false, hint: '' };
          elevenEditing = false;
          elevenVoices = [];
          elevenKeyResult('ElevenLabs key delete ho gayi.');
          renderElevenKeyBox(); syncElevenVoiceSelect();
        }).catch(function (err) {
          elevenKeyResult('Key delete nahi hui: ' + err.message);
        }).then(function () { delBtn.disabled = false; });
      });
      return delBtn;
    }

    if (!elevenEditing) {
      var row = document.createElement('div');
      row.className = 'key-box-row';
      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = elevenKeyState.saved ? 'btn primary' : 'btn navy';
      editBtn.textContent = elevenKeyState.saved ? '✎ Edit' : 'Add key';
      editBtn.addEventListener('click', function () {
        if (!Gemini.hasAuth()) {
          elevenKeyResult('Pehle unlock karen (page refresh karke password likhen), phir key lagayen.');
          return;
        }
        elevenEditing = true;
        renderElevenKeyBox();
        var inp = wrap.querySelector('.key-edit-input');
        if (inp) inp.focus();
      });
      row.appendChild(editBtn);
      if (elevenKeyState.saved) row.appendChild(deleteButton());
      card.appendChild(row);
      wrap.appendChild(card);
      return;
    }

    var note = document.createElement('p');
    note.className = 'key-edit-note';
    note.textContent = elevenKeyState.saved
      ? 'Purani key (••••' + elevenKeyState.hint + ') dikhai nahi ja sakti — woh Cloudflare par encrypted save hai. Neeche nayi key likhein, woh purani ki jagah save ho jayegi.'
      : 'Key Cloudflare par encrypted save hogi. Voice password lazmi hai — usi se key khulti hai.';
    card.appendChild(note);
    var editRow = document.createElement('div');
    editRow.className = 'key-box-row';
    var input = document.createElement('input');
    input.className = 'key-edit-input';
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = 'ElevenLabs API key yahan paste karein';
    input.setAttribute('aria-label', 'ElevenLabs API key');
    var eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'btn key-eye';
    eyeBtn.textContent = '👁';
    eyeBtn.setAttribute('aria-label', 'Key dikhao ya chhupao');
    eyeBtn.addEventListener('click', function () {
      input.type = input.type === 'password' ? 'text' : 'password';
      eyeBtn.textContent = input.type === 'password' ? '👁' : '🙈';
    });
    editRow.appendChild(input);
    editRow.appendChild(eyeBtn);
    card.appendChild(editRow);

    var btnRow = document.createElement('div');
    btnRow.className = 'key-box-row';
    btnRow.style.marginTop = '8px';
    function keyProblem() {
      if (!Gemini.hasAuth()) return 'Pehle unlock karen (page refresh karke password likhen).';
      if (input.value.trim().length < 16) return 'Poori ElevenLabs key paste karein.';
      return '';
    }
    var testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'btn';
    testBtn.textContent = 'Test key';
    testBtn.addEventListener('click', function () {
      var problem = keyProblem();
      if (problem) { elevenKeyResult(problem); return; }
      testBtn.disabled = true;
      elevenKeyResult('ElevenLabs key test ho rahi hai…');
      Gemini.testElevenKey(input.value.trim()).then(function (r) {
        var sub = r.subscription;
        elevenKeyResult('✓ Key theek hai — ' + (r.voices || 0) + ' voices milin' +
          (sub && sub.characterLimit
            ? ', plan ' + (sub.tier || '') + ', credits ' +
              sub.characterCount.toLocaleString() + '/' + sub.characterLimit.toLocaleString() + ' istemal hue'
            : '') + '. Ab Save dabayein.');
      }).catch(function (err) {
        elevenKeyResult('✗ Key test fail: ' + err.message);
      }).then(function () { testBtn.disabled = false; });
    });
    var saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn primary';
    saveBtn.textContent = elevenKeyState.saved ? 'Save new key' : 'Save key';
    saveBtn.addEventListener('click', function () {
      var problem = keyProblem();
      if (problem) { elevenKeyResult(problem); return; }
      var key = input.value.trim();
      saveBtn.disabled = true;
      elevenKeyResult('Key Cloudflare par save ho rahi hai…');
      Gemini.saveElevenKey(key).then(function (r) {
        elevenKeyState = { saved: true, hint: r.hint || key.slice(-4) };
        elevenEditing = false;
        elevenKeyResult('ElevenLabs key save ho gayi (••••' + elevenKeyState.hint +
          '). Ab New Video ke Voice hisse mein ElevenLabs chun kar voice list lao dabayein.');
        renderElevenKeyBox();
        loadElevenVoices();
      }).catch(function (err) {
        elevenKeyResult('Key save nahi hui: ' + err.message);
      }).then(function () { saveBtn.disabled = false; });
    });
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', function () {
      elevenEditing = false;
      renderElevenKeyBox();
    });
    btnRow.appendChild(testBtn);
    btnRow.appendChild(saveBtn);
    btnRow.appendChild(cancelBtn);
    if (elevenKeyState.saved) btnRow.appendChild(deleteButton());
    card.appendChild(btnRow);
    wrap.appendChild(card);
  }

  function refreshElevenKeyBox() {
    renderElevenKeyBox();
    if (!Gemini.hasAuth()) return;
    Gemini.elevenKeyStatus().then(function (r) {
      elevenKeyState = { saved: Boolean(r.saved), hint: r.hint || '' };
      renderElevenKeyBox();
      if (elevenKeyState.saved && ui.voiceProvider === 'elevenlabs' && !elevenVoices.length) {
        loadElevenVoices();
      }
    }).catch(function (err) {
      elevenKeyResult('ElevenLabs key check nahi hui: ' + err.message);
    });
  }

  function syncElevenVoiceSelect() {
    var sel = $('elevenVoiceSelect');
    if (!sel) return;
    sel.innerHTML = '';
    if (!elevenVoices.length) {
      var o = document.createElement('option');
      o.value = ui.elevenVoiceId || '';
      o.textContent = ui.elevenVoiceName
        ? ui.elevenVoiceName + ' (saved)'
        : 'Pehle key lagao, phir Voice list lao';
      sel.appendChild(o);
      sel.value = o.value;
      return;
    }
    elevenVoices.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v.voiceId;
      var urdu = /urdu|^ur$/i.test(v.language || '') ||
        (v.languages || []).some(function (l) { return /^ur/i.test(l); });
      o.textContent = v.name +
        (urdu ? ' · Urdu' : '') +
        (v.gender ? ' · ' + v.gender : '') +
        (v.category && v.category !== 'premade' ? ' · ' + v.category + ' (free plan par API se shayad na chale)' : '');
      sel.appendChild(o);
    });
    var known = elevenVoices.some(function (v) { return v.voiceId === ui.elevenVoiceId; });
    if (!known) {
      // Urdu wali pehli voice default; na ho to pehli premade.
      var pick = elevenVoices[0];
      ui.elevenVoiceId = pick.voiceId;
      ui.elevenVoiceName = pick.name;
      saveUI();
    }
    sel.value = ui.elevenVoiceId;
  }

  function loadElevenVoices() {
    var status = $('elevenVoiceStatus');
    if (!Gemini.hasAuth()) {
      if (status) status.textContent = 'Unlock nahi hai — page refresh karke password likhein.';
      return Promise.resolve();
    }
    if (status) status.textContent = 'ElevenLabs voice list aa rahi hai…';
    return Gemini.listElevenVoices().then(function (r) {
      elevenVoices = r.voices || [];
      syncElevenVoiceSelect();
      if (status) {
        status.textContent = elevenVoices.length + ' voices milin. Urdu sirf Eleven v3/v4 par hai; ' +
          'har segment ki awaz alag banti hai — charon options timer se pehle khatam honge.';
      }
      updateQuestionsRow();
    }).catch(function (err) {
      if (status) status.textContent = 'Voice list nahi aayi: ' + err.message;
    });
  }

  function syncVoiceProvider() {
    document.querySelectorAll('#voiceProviderSeg button').forEach(function (b) {
      var on = b.getAttribute('data-provider') === ui.voiceProvider;
      b.classList.toggle('active', on);
      b.classList.toggle('gold-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    var el = ui.voiceProvider === 'elevenlabs';
    if ($('elevenVoiceBox')) $('elevenVoiceBox').hidden = !el;
    if ($('qprField')) $('qprField').hidden = el;
    if ($('batchBox')) $('batchBox').hidden = el;
    if ($('voiceBadge')) {
      $('voiceBadge').textContent = el
        ? 'Voice: ElevenLabs'
        : 'Voice: ' + ui.questionsPerRequest + ' sawal = 1 request' +
          (ui.questionsPerRequest === 10 ? ' (try)' : '');
    }
    var ms = $('elevenModelSelect');
    if (ms && !ms.options.length) {
      Gemini.ELEVEN_MODELS.forEach(function (m) {
        var o = document.createElement('option');
        o.value = m.id; o.textContent = m.name;
        ms.appendChild(o);
      });
    }
    if (ms) ms.value = ui.elevenModel;
    syncElevenVoiceSelect();
    syncDropSummaries();
  }

  // Which key box a video uses: topic box, else language box.
  function voiceSlotFor(topic, questions) {
    var text = (questions || []).map(function (q) {
      return (q && (q.question || q.q)) || '';
    }).join(' ');
    var langSlot = /[\u0600-\u06FF]/.test(text) ? 'urdu' : 'english';
    var topicSlot = topic && topic !== 'All topics'
      ? Gemini.slugifySlot(topic) : '';
    return { slot: topicSlot || langSlot, fallbackSlot: langSlot };
  }

  function normalizeUI() {
    ui.thinkTime = normalizeThinkTime(ui.thinkTime);
    ui.questionsPerRequest = normalizeQuestionsPerRequest(ui.questionsPerRequest);
    ui.format = ui.format === 'classic' ? 'classic' : 'fast';
    ui.voiceProvider = ui.voiceProvider === 'elevenlabs' ? 'elevenlabs' : 'gemini';
    ui.elevenModel = ui.elevenModel === 'eleven_v3' ? 'eleven_v3' : 'eleven_v4';
    ui.elevenVoiceId = String(ui.elevenVoiceId || '');
    ui.elevenVoiceName = String(ui.elevenVoiceName || '');
    ui.aspect = ui.aspect === '16:9' ? '16:9' : '9:16';
    ui.finAspect = ui.finAspect === '16:9' ? '16:9' : '9:16';
    ui.finFormat = ui.finFormat === 'classic' ? 'classic' : 'fast';
    ui.lang = ui.lang === 'ur' ? 'ur' : 'en';
    ui.includeDraft = Boolean(ui.includeDraft);
    ui.alpMode = (ui.alpMode === 'all' || ui.alpMode === 'non') ? ui.alpMode : 'alp';
    // New Video par topic/class/subject/chapter controls khatam hain;
    // purani saved values chhupa filter na banen.
    ui.topic = 'All topics';
    ui.classLevel = '';
    ui.subject = '';
    ui.chapter = '';
    if (!ui.design || typeof ui.design !== 'object') ui.design = { bg: '', optStyle: '', timerStyle: '' };
  }
  function loadUI() {
    try {
      var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      Object.keys(ui).forEach(function (k) { if (saved[k] !== undefined) ui[k] = saved[k]; });
    } catch (e) { /* ignore */ }
    normalizeUI();
  }
  function saveUI() {
    normalizeUI();
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(ui)); } catch (e) { /* ignore */ }
    if (!applyingCloudSettings) {
      touchSettingsStamp();
      scheduleCloudSync();
    }
  }

  /* ---------- Settings cloud sync (Gemini.saveSettings) ----------
     UI/selection/review/looks/history-meta/finance text Cloudflare
     par debounced save hota hai; unlock ke baad load hota hai.
     Password, backup key aur photo background (data URL) kabhi
     cloud par nahi jate. */
  var applyingCloudSettings = false;
  var cloudSyncTimer = null;
  var cloudLoadedForUnlock = false;
  var SETTINGS_STAMP_KEY = 'one-studio-web-settings-stamp';
  function touchSettingsStamp() {
    try { localStorage.setItem(SETTINGS_STAMP_KEY, new Date().toISOString()); }
    catch (e) { /* ignore */ }
  }
  function cloudSyncStatus(text) {
    var el = $('cloudSyncStatus');
    if (el) el.textContent = text || '';
  }
  function cloudSettingsPayload() {
    var uiCopy = JSON.parse(JSON.stringify(ui));
    delete uiCopy.photoBg; // data URL cloud par nahi
    var checks = aiCheckMap();
    var checkKeys = Object.keys(checks).sort(function (a, b) {
      return String(checks[b].at || '').localeCompare(String(checks[a].at || ''));
    }).slice(0, 500);
    var trimmedChecks = {};
    checkKeys.forEach(function (k) { trimmedChecks[k] = checks[k]; });
    var payload = {
      version: 2,
      ui: uiCopy,
      voice: Gemini.getVoice ? Gemini.getVoice() : '',
      model: Gemini.getModel ? Gemini.getModel() : '',
      selection: selectionSet(),
      review: reviewMap(),
      aiChecks: trimmedChecks,
      looks: loadJSON(LOOKS_KEY, []).slice(0, 12),
      videos: videoHistory().slice(0, 60),
      keyTopics: loadCustomKeyTopics(),
      finance: {
        lang: finState.lang, channel: finState.channel,
        textUr: finState.textUr, textEn: finState.textEn
      }
    };
    // Worker cap ~180KB: bari history ho to purani videos ke exact
    // sawal cloud copy se hata do (is browser ki history mehfooz hai).
    if (JSON.stringify(payload).length > 150000) {
      payload.videos = payload.videos.map(function (v, i) {
        if (i < 5) return v;
        var copy = Object.assign({}, v);
        delete copy.questions;
        delete copy.items;
        return copy;
      });
    }
    if (JSON.stringify(payload).length > 150000) {
      payload.videos = payload.videos.slice(0, 10).map(function (v) {
        var copy = Object.assign({}, v);
        delete copy.questions;
        delete copy.items;
        return copy;
      });
      payload.aiChecks = {};
    }
    return payload;
  }
  // KV writes ka free hal (owner order 2026-12-26): pehle har chhoti
  // tabdeeli 1.2 second baad Cloudflare par likhi jati thi aur har
  // save par KV write kharch hoti thi (roz had 1000). Ab: 8 second
  // ruk kar, aur payload wohi ho jo aakhri save mein gaya tha to
  // save hi nahi hota. Asal tabdeeli phir bhi save hoti hai, sirf
  // dair se — doosri device par wohi settings milti hain.
  var lastCloudPayloadText = '';
  function scheduleCloudSync() {
    if (applyingCloudSettings) return;
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(function () {
      if (!Gemini.hasAuth() || !Gemini.saveSettings) return;
      var payload = cloudSettingsPayload();
      var payloadText = JSON.stringify(payload);
      if (payloadText === lastCloudPayloadText) return;
      cloudSyncStatus('Settings Cloudflare par save ho rahi hain…');
      Gemini.saveSettings(payload).then(function () {
        lastCloudPayloadText = payloadText;
        cloudSyncStatus('Settings Cloudflare par save hain — doosri device par unlock ke baad mil jayengi.');
      }).catch(function (err) {
        cloudSyncStatus('Settings cloud save nahi huin: ' + err.message);
      });
    }, 8000);
  }
  function applyCloudSettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    applyingCloudSettings = true;
    try {
      if (settings.ui) {
        var photo = ui.photoBg;
        Object.keys(ui).forEach(function (k) {
          if (settings.ui[k] !== undefined) ui[k] = settings.ui[k];
        });
        ui.photoBg = photo || '';
        normalizeUI();
        try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(ui)); } catch (e) { /* ignore */ }
      }
      if (Array.isArray(settings.selection)) {
        cachedSelection = settings.selection;
        try { localStorage.setItem(SELECTION_KEY, JSON.stringify(settings.selection)); } catch (e) { /* ignore */ }
      }
      if (settings.review) {
        cachedReviewMap = settings.review;
        try { localStorage.setItem(REVIEW_KEY, JSON.stringify(settings.review)); } catch (e) { /* ignore */ }
      }
      if (settings.aiChecks) {
        cachedAiMap = settings.aiChecks;
        try { localStorage.setItem(CHECKS_KEY, JSON.stringify(settings.aiChecks)); } catch (e) { /* ignore */ }
      }
      statusCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
      if (Array.isArray(settings.looks)) {
        // Local + cloud dono ke looks mehfooz (union, cap 12).
        var seenLook = {};
        var mergedLooks = settings.looks.concat(loadJSON(LOOKS_KEY, []))
          .filter(function (l) {
            var k = (l.name || '') + '::' + (l.template || '');
            if (seenLook[k]) return false;
            seenLook[k] = true; return true;
          }).slice(0, 12);
        try { localStorage.setItem(LOOKS_KEY, JSON.stringify(mergedLooks)); } catch (e) { /* ignore */ }
      }
      if (Array.isArray(settings.videos)) {
        var seenVideo = {};
        var mergedVideos = settings.videos.concat(videoHistory())
          .filter(function (v) {
            var k = v.id || ((v.title || '') + '::' + (v.date || '') + '::' + (v.count || ''));
            if (seenVideo[k]) return false;
            seenVideo[k] = true; return true;
          }).slice(0, 60);
        try { localStorage.setItem(VIDEOS_KEY, JSON.stringify(mergedVideos)); } catch (e) { /* ignore */ }
      }
      if (Array.isArray(settings.keyTopics)) saveCustomKeyTopics(settings.keyTopics);
      if (settings.voice && Gemini.setVoice) {
        Gemini.setVoice(settings.voice);
        if ($('voiceSelect')) $('voiceSelect').value = settings.voice;
      }
      if (settings.model && Gemini.setModel) {
        Gemini.setModel(settings.model);
        if ($('modelSelect')) $('modelSelect').value = settings.model;
      }
      if (settings.finance) {
        finState.lang = settings.finance.lang === 'en' ? 'en' : 'ur';
        finState.channel = settings.finance.channel || finState.channel || '';
        if (typeof settings.finance.textUr === 'string') finState.textUr = settings.finance.textUr;
        if (typeof settings.finance.textEn === 'string') finState.textEn = settings.finance.textEn;
        Fin.saveState(finState);
        if ($('finChannel')) $('finChannel').value = finState.channel || '';
        if ($('finItemsUr')) $('finItemsUr').value = finState.textUr;
        if ($('finItemsEn')) $('finItemsEn').value = finState.textEn;
        document.querySelectorAll('[data-fin-lang]').forEach(function (b) {
          var on = b.getAttribute('data-fin-lang') === finState.lang;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        finUpdateCount();
      }
    } finally {
      applyingCloudSettings = false;
    }
    syncAllControls();
    updateNavCounts();
    if (currentView === 'bank') renderBank();
    else if (currentView === 'videos') renderVideos();
    else if (currentView === 'dashboard') renderDashboard();
    renderKeyBoxes();
    if (currentView === 'design') renderDesignStudio();
  }
  function loadCloudSettings() {
    if (!Gemini.hasAuth() || !Gemini.loadSettings) return Promise.resolve(false);
    cloudSyncStatus('Settings Cloudflare se aa rahi hain…');
    return Gemini.loadSettings().then(function (r) {
      if (!r || !r.exists || !r.settings) {
        cloudSyncStatus('Cloudflare par settings nahi hain — pehli save yahin se hogi.');
        scheduleCloudSync();
        return false;
      }
      var stamp = '';
      try { stamp = localStorage.getItem(SETTINGS_STAMP_KEY) || ''; } catch (e) { /* ignore */ }
      var cloudAt = Date.parse(r.updatedAt || '');
      var localAt = Date.parse(stamp || '');
      if (stamp && !isNaN(cloudAt) && !isNaN(localAt) && localAt > cloudAt + 2000) {
        // Is browser ki settings cloud se nayi hain — wohi bhejo.
        cloudSyncStatus('Is browser ki settings nayi hain — Cloudflare par bhej raha hoon.');
        scheduleCloudSync();
        return false;
      }
      applyCloudSettings(r.settings);
      cloudSyncStatus('Settings Cloudflare se aa gayin' +
        (r.updatedAt ? ' (' + r.updatedAt + ')' : '') + '.');
      return true;
    }).catch(function (err) {
      cloudSyncStatus('Settings Cloudflare se nahi aayin: ' + err.message);
      return false;
    });
  }
  // Lock screen khulte hi (body.locked hat-te hi) settings load.
  function watchUnlock() {
    function check() {
      var locked = document.body.classList.contains('locked');
      if (locked) { cloudLoadedForUnlock = false; return; }
      if (!cloudLoadedForUnlock && Gemini.hasAuth()) {
        cloudLoadedForUnlock = true;
        loadCloudSettings();
        refreshSetsFromCloud();
        refreshKeyBoxes(); refreshElevenKeyBox();
        updateBackupKeyUI();
      }
    }
    if (window.MutationObserver) {
      new MutationObserver(check).observe(document.body,
        { attributes: true, attributeFilter: ['class'] });
    }
    check();
  }

  /* ---------- My Videos blob store (IndexedDB) ----------
     Video file isi browser ke IndexedDB mein save rehti hai, taake
     purani quiz/finance video bhi My Videos se download ho. */
  function videoDb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('IndexedDB nahi hai')); return; }
      var req = indexedDB.open('one-studio-web-videos', 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('blobs')) {
          req.result.createObjectStore('blobs');
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function putVideoBlob(id, blob, filename) {
    return videoDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('blobs', 'readwrite');
        tx.objectStore('blobs').put(
          { blob: blob, filename: filename, savedAt: new Date().toISOString() }, id);
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function deleteVideoBlob(id) {
    return videoDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('videos', 'readwrite');
        tx.objectStore('videos').delete(id);
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }
  function getVideoBlob(id) {
    return videoDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction('blobs', 'readonly').objectStore('blobs').get(id);
        req.onsuccess = function () { db.close(); resolve(req.result || null); };
        req.onerror = function () { db.close(); reject(req.error); };
      });
    });
  }
  function downloadBlob(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename || 'one-studio-video.mp4';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }
  // Copy ka sach: clipboard fail ho to purana tareeqa try hota hai,
  // woh bhi fail ho to asal field select karke saaf toast aata hai —
  // jhoota "copy ho gaya" kabhi nahi (chhota bug fix 2026-12-24).
  function copyText(text, label, sourceEl) {
    function done() { toast(label + ' copy ho gaya.'); return true; }
    function failed() {
      if (sourceEl && sourceEl.select) {
        try { sourceEl.focus(); sourceEl.select(); } catch (e) { /* ignore */ }
      }
      toast('Copy nahi hua — text select ho gaya hai, ab khud copy karein.', true);
      return false;
    }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok ? done() : failed();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(done, fallback);
    }
    return Promise.resolve(fallback());
  }

  /* ---------- YouTube pack ---------- */
  function youtubePackFor(entry) {
    var topic = entry.topic || 'Quiz';
    var count = entry.count || (entry.questions ? entry.questions.length : 0);
    var channel = entry.kind === 'finance' ? channelForContent(null, 'Finance', entry.channelName || entry.channel) : channelForContent(entry.questions, entry.topic, entry.channelName);
    var title = entry.title || (topic + ' — ' + count + ' Practice Questions');
    if (entry.kind !== 'finance' && title.length < 30) {
      title += ' | ' + channel;
    }
    var lines = [];
    if (entry.questions && entry.questions.length) {
      entry.questions.forEach(function (q, i) {
        lines.push((i + 1) + '. ' + q.question);
      });
    }
    if (entry.items && entry.items.length) {
      entry.items.forEach(function (it, i) {
        lines.push((i + 1) + '. ' + it.question + ' — ' + it.number);
      });
    }
    var desc = title + '\n\n' + count + ' practice questions — har sawal ka jawab timer ke baad.\n' +
      (lines.length ? '\nQuestions:\n' + lines.join('\n') + '\n' : '') +
      '\nApna score comments mein batayen aur ' + channel + ' ko subscribe karein.';
    var tags = [topic, 'practice questions', 'quiz', channel,
      entry.subject || '', entry.chapter ? 'chapter ' + entry.chapter : '',
      entry.classLevel ? 'class ' + entry.classLevel : '']
      .filter(function (t) { return t; }).join(', ');
    return { title: title.slice(0, 100), description: desc, tags: tags };
  }
  // Quiz pack New Video screen par, Finance pack Finance screen
  // par — pehle finance video ka pack bhi New Video par khulta tha
  // aur Finance screen par pack tha hi nahi (chhota bug fix).
  function showYoutubePack(entry) {
    lastYtEntry = entry;
    var pack = entry.yt || youtubePackFor(entry);
    entry.yt = pack;
    var prefix = entry.kind === 'finance' ? 'finYt' : 'yt';
    if ($(prefix + 'Title')) $(prefix + 'Title').value = pack.title;
    if ($(prefix + 'Desc')) $(prefix + 'Desc').value = pack.description;
    if ($(prefix + 'Tags')) $(prefix + 'Tags').value = pack.tags;
    if ($(prefix + 'Pack')) $(prefix + 'Pack').hidden = false;
    return prefix + 'Pack';
  }
  function downloadThumbnail(entry) {
    var canvas = document.createElement('canvas');
    canvas.width = 1280; canvas.height = 720;
    var ctx = canvas.getContext('2d');
    var q = entry.questions && entry.questions[0];
    function finish() {
      canvas.toBlob(function (blob) {
        if (blob) downloadBlob(blob, 'thumbnail-1280x720.png');
        else toast('Thumbnail nahi bana.', true);
      }, 'image/png');
    }
    // Frame ko 1280x720 mein stretch NAHI karna: asal ratio barqarar
    // rakh kar beech mein fit karo, aas paas navy bhar do.
    function drawContain(frame) {
      var grad0 = ctx.createLinearGradient(0, 0, 1280, 720);
      grad0.addColorStop(0, '#0a2346'); grad0.addColorStop(1, '#122a60');
      ctx.fillStyle = grad0; ctx.fillRect(0, 0, 1280, 720);
      var scale = Math.min(1280 / frame.width, 720 / frame.height);
      var w = Math.round(frame.width * scale);
      var h = Math.round(frame.height * scale);
      ctx.drawImage(frame, Math.round((1280 - w) / 2),
        Math.round((720 - h) / 2), w, h);
    }
    if (entry.kind === 'finance' && entry.items && entry.items[0] &&
        Render.previewFinanceFrameDataURL) {
      try {
        var finImg = new Image();
        finImg.onload = function () { drawContain(finImg); finish(); };
        finImg.onerror = function () { toast('Thumbnail nahi bana.', true); };
        finImg.src = Render.previewFinanceFrameDataURL(entry.items[0],
          entry.lang || finState.lang,
          channelForContent(null, 'Finance', entry.channelName || entry.channel),
          'question', {
            aspect: '16:9', lang: entry.lang || finState.lang,
            channelName: channelForContent(null, 'Finance', entry.channelName || entry.channel),
            tagline: entry.tagline || ui.tagline,
            photoBg: ui.photoBg || ''
          });
        return;
      } catch (e) { /* text thumbnail fallback */ }
    }
    if (q && Render.previewFrame) {
      try {
        var frame = Render.previewFrame(document.createElement('canvas'), q,
          Object.assign(renderOptsBase(entry.questions, entry.topic), {
            aspect: '16:9', templateName: entry.template || ui.template,
            design: entry.design || ui.design, topic: entry.topic || '',
            thinkTime: entry.thinkTime || ui.thinkTime,
            channelName: channelForContent(entry.questions, entry.topic, entry.channelName),
            tagline: entry.tagline || ui.tagline, phase: 'question',
            index: 0, total: entry.count || 1
          }));
        drawContain(frame);
        finish();
        return;
      } catch (e) { /* text thumbnail fallback */ }
    }
    var grad = ctx.createLinearGradient(0, 0, 1280, 720);
    grad.addColorStop(0, '#0a2346'); grad.addColorStop(1, '#122a60');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = '#f5b301'; ctx.fillRect(0, 640, 1280, 80);
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
    ctx.font = '900 64px system-ui, sans-serif';
    var title = entry.title || entry.topic || 'Quiz';
    var words = String(title).split(' ');
    var lines = ['']; 
    words.forEach(function (w) {
      if ((lines[lines.length - 1] + ' ' + w).trim().length > 28) lines.push(w);
      else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + w).trim();
    });
    lines.slice(0, 4).forEach(function (line, i) {
      ctx.fillText(line, 640, 260 + i * 84);
    });
    ctx.font = '700 40px system-ui, sans-serif';
    ctx.fillStyle = '#f5b301';
    ctx.fillText(channelForContent(entry.questions, entry.topic, entry.channelName), 640, 180);
    finish();
  }

  var toastTimer = null;
  function toast(msg, isError) {
    var el = $('toast');
    el.textContent = msg;
    el.setAttribute('role', isError ? 'alert' : 'status');
    el.setAttribute('aria-live', isError ? 'assertive' : 'polite');
    el.classList.toggle('error', Boolean(isError));
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function setProgress(frac, text) {
    $('renderBox').hidden = false;
    var pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    $('renderBar').style.width = pct + '%';
    if ($('renderProgress')) $('renderProgress').setAttribute('aria-valuenow', String(pct));
    $('renderStatus').textContent = text;
  }

  /* ---------- pickers ---------- */

  function closePickers(except) {
    [['questionsPicker', 'questionsRow'],
     ['templatePicker', 'templateRow']].forEach(function (pair) {
      if (pair[0] !== except) {
        $(pair[0]).hidden = true;
        if ($(pair[1])) $(pair[1]).setAttribute('aria-expanded', 'false');
      }
    });
  }
  function syncPickerExpanded() {
    [['questionsPicker', 'questionsRow'],
     ['templatePicker', 'templateRow']].forEach(function (pair) {
      if ($(pair[1])) $(pair[1]).setAttribute('aria-expanded',
        String(!$(pair[0]).hidden));
    });
  }

  function renderTemplateList() {
    var list = $('templateList');
    list.innerHTML = '';
    Render.templateNames().forEach(function (name) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'picker-item';
      b.textContent = 'Template: ' + name;
      b.setAttribute('aria-pressed', String(ui.template === name));
      b.addEventListener('click', function () {
        ui.template = name;
        $('templateValue').textContent = 'Template: ' + name;
        saveUI();
        renderTemplateList();
        updateTop100TitleRow();
        renderLivePreview();
        closePickers();
      });
      list.appendChild(b);
    });
  }

  // The Top 100 header title field only applies to the Top 100
  // template — hidden for every other template.
  function updateTop100TitleRow() {
    var row = $('top100TitleRow');
    if (row) row.hidden = ui.template !== 'Top 100';
  }

  function syncDropSummaries(pickedCount) {
    var q = $('dropSumQuestions'), t = $('dropSumThink'), v = $('dropSumVoice');
    if (pickedCount === undefined) {
      pickedCount = ui.pickMode === 'manual' ? manualQuestions().length : ui.count;
    }
    if (q) q.textContent = pickedCount + ' sawal · ' +
      (ui.pickMode === 'manual' ? 'Manual' : ui.pickMode === 'shuffle' ? 'Shuffle' : 'Auto');
    if (t) t.textContent = ui.thinkTime + ' sec';
    if (v) v.textContent = ui.voiceProvider === 'elevenlabs'
      ? 'ElevenLabs' + (ui.elevenVoiceName ? ' · ' + ui.elevenVoiceName : '')
      : ui.questionsPerRequest + ' / request';
  }

  function updateQuestionsRow() {
    var picked = pickedQuestions();
    syncDropSummaries(picked.length);
    $('questionsValue').textContent = picked.length + ' selected · ' + Bank.count + ' in bank';
    var math = $('sceneMath');
    if (math) {
      math.innerHTML = '<b>' + picked.length + ' sawal</b> · think time <b>' + ui.thinkTime +
        ' sec</b> har sawal · countdown kul <b>' + (picked.length * ui.thinkTime) + ' sec</b>';
    }
    var warn = $('pickWarning');
    if (warn) warn.textContent = pickProblem();
    var batch = $('batchBox');
    if (batch) {
      batch.innerHTML = 'Awaz: <b>' + picked.length + ' sawal = takreeban ' +
        voiceRequestsFor(picked.length) + ' Gemini request' +
        (voiceRequestsFor(picked.length) === 1 ? '' : 's') + '</b> (' +
        ui.questionsPerRequest + ' sawal = 1 request, intro/outro shamil' +
        (ui.questionsPerRequest === 10
          ? '; 10 try fail/lamba ho to 5+5 fallback, requests zyada lag sakti hain'
          : '; boht lambay sawal par request zyada lag sakti hai') + ')';
    }
    var elBox = $('elevenCharsBox');
    if (elBox) {
      var chars = elevenCharsFor(picked);
      elBox.innerHTML = 'ElevenLabs hisab: <b>' + picked.length + ' sawal = takreeban ' +
        chars.toLocaleString() + ' characters</b> (intro/outro shamil, har segment alag request). ' +
        'Free plan 10,000 credits/month hai — is video par taqreeban ' +
        Math.round(chars / 100) + '% free credits lageinge. Bani hui awaz cache se aati hai, dobara credits nahi lagte.';
    }
    renderLivePreview();
  }

  function renderQuestionList() {
    var list = $('questionList');
    list.innerHTML = '';
    var picked = pickedQuestions();
    if (!picked.length) {
      list.innerHTML = '<p class="muted">' + esc(pickProblem() ||
        'No questions in the bank yet — load the sample set or import a CSV below.') + '</p>';
      return;
    }
    picked.forEach(function (q, i) {
      var div = document.createElement('div');
      div.className = 'bank-item';
      var qEl = document.createElement('div');
      qEl.className = 'q';
      qEl.textContent = (i + 1) + '. ' + q.question;
      var mEl = document.createElement('div');
      mEl.className = 'meta';
      mEl.textContent = 'A) ' + q.options[0] + '  ·  B) ' + q.options[1] + '  ·  C) ' + q.options[2] + '  ·  D) ' + q.options[3] + '  ·  Answer: ' + q.correct;
      div.appendChild(qEl);
      div.appendChild(mEl);
      list.appendChild(div);
    });
  }

  /* ---------- bank section ---------- */

  var haystackCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  function haystack(q) {
    if (haystackCache && haystackCache.has(q)) return haystackCache.get(q);
    var text = [q.question, topicOf(q), (q.options || []).join(' '),
      q.explanation, q.source, q.chapter, q.subject,
      q.classLevel, q.objective, q.certificate, q.notes]
      .join(' ').toLowerCase();
    if (haystackCache) haystackCache.set(q, text);
    return text;
  }
  /* Counts ka scope fix (owner 2026-12-24: "Non alp 37 hn aur alp 35
     hn kbi show hoty hn kbi ni"): pehle chapter chip kul ginti (37),
     ALP button poori bank ki ginti (14,450) aur selection path sirf
     filtered ginti (5) dikhata tha — teeno alag scope, is liye ghalat
     lagte thay. Ab har count maujooda selection ke hisaab se hai:
     jis cheez ka count hai, sirf wohi filter chhor kar baqi sab lagte
     hain, taake button par likhi ginti = click karne par show honay
     walay sawal. */
  function bankMatch(q, except) {
    var skip = ',' + (except || '') + ',';
    function off(name) { return skip.indexOf(',' + name + ',') >= 0; }
    var text = bankSearchText.trim().toLowerCase();
    if (!off('topic') && bankTopic !== 'All topics' && topicOf(q) !== bankTopic) return false;
    if (!off('class') && bankClass &&
        String(q.classLevel || '').replace(/^class\s+/i, '').trim() !== bankClass) return false;
    if (!off('lang') && bankLang && langOf(q) !== bankLang) return false;
    if (!off('subject') && bankSubject &&
        String(q.subject || '').trim() !== bankSubject) return false;
    if (!off('chapter') && bankChapter &&
        String(q.chapter || '').trim() !== bankChapter) return false;
    if (!off('source') && bankSource && sourceKind(q) !== bankSource) return false;
    if (!off('alp') && !matchesAlp(q, bankAlp || 'all')) return false;
    if (!off('status') && bankFilter !== 'all' &&
        questionStatus(q) !== bankFilter) return false;
    if (!off('search') && text && haystack(q).indexOf(text) < 0) return false;
    return true;
  }
  function bankTally(except, keyOf) {
    var out = {};
    Bank.all.forEach(function (q) {
      if (!bankMatch(q, except)) return;
      var k = keyOf(q);
      if (k === null || k === undefined) return;
      out[k] = (out[k] || 0) + 1;
    });
    return out;
  }
  function shownBankQuestions() {
    var all = Bank.all;
    var rows = [];
    for (var i = 0; i < all.length; i++) {
      var q = all[i];
      if (!bankMatch(q, '')) continue;
      rows.push({ q: q, index: i });
    }
    if (bankUnusedFirst) {
      rows.sort(function (a, b) {
        return ((a.q.usedCount || 0) - (b.q.usedCount || 0)) || (a.index - b.index);
      });
    }
    return rows;
  }

  /* Bank mock apply (owner approve 2026-12-24): step-wise select —
     1 Class, 2 Language, 3 Subject (sheet), 4 Chapter chips, phir
     search/filters, path box, quick select. Purani lambi topic-pill
     list khatam. Sirf 50 cards ek waqt mein (hang fix). */
  function bankResetShown() { bankShown = 50; }
  function renderBankSteps() {
    var idx = bankIndex();
    var classSeg = $('bankClassSeg');
    if (classSeg) {
      classSeg.innerHTML = '';
      var classScoped = bankTally('class', function (q) {
        return String(q.classLevel || '').replace(/^class\s+/i, '').trim() || 'none';
      });
      var classAll = Object.keys(classScoped).reduce(function (a, k) {
        return a + classScoped[k];
      }, 0);
      [['', 'All', classAll], ['9', 'Class 9', classScoped['9'] || 0],
       ['10', 'Class 10', classScoped['10'] || 0],
       ['11', 'Class 11', classScoped['11'] || 0],
       ['12', 'Class 12', classScoped['12'] || 0]].forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = bankClass === item[0] ? 'active' : '';
        b.setAttribute('aria-pressed', String(bankClass === item[0]));
        b.innerHTML = esc(item[1]) + '<small>' + item[2].toLocaleString() + '</small>';
        b.addEventListener('click', function () {
          bankClass = item[0];
          if (item[0] === '12' && !item[2]) {
            toast('Class 12 ke sawal jald aa rahe hain — abhi bank mein 0 hain.');
          }
          bankResetShown(); renderBank();
        });
        classSeg.appendChild(b);
      });
    }
    var langSeg = $('bankLangSeg');
    if (langSeg) {
      langSeg.innerHTML = '';
      [['', 'Both'], ['ur', 'اردو Urdu'], ['en', 'English']].forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = bankLang === item[0] ? 'active' : '';
        b.setAttribute('aria-pressed', String(bankLang === item[0]));
        b.textContent = item[1];
        b.addEventListener('click', function () {
          bankLang = item[0]; bankResetShown(); renderBank();
        });
        langSeg.appendChild(b);
      });
    }
    var subjBtn = $('bankSubjectBtn');
    if (subjBtn) {
      var subjCount = bankSubject
        ? (bankTally('subject,chapter', function (q) {
            return String(q.subject || '').trim() || null;
          })[bankSubject] || 0) : 0;
      subjBtn.innerHTML = '<span class="s-name">' +
        esc(bankSubject || 'All subjects') + '</span>' +
        '<span class="s-sub">' + (bankSubject
          ? subjCount.toLocaleString() + ' sawal — badalne ke liye dabayen'
          : 'Subject chunein — counts ke sath list khulegi') + '</span>' +
        '<span class="s-chev">⌄</span>';
    }
    var chWrap = $('bankChapterChips');
    if (chWrap) {
      var counts = bankTally('chapter', function (q) {
        return String(q.chapter || '').trim() || null;
      });
      var chapters = Object.keys(counts).sort(function (a, b) {
        return a.localeCompare(b, undefined, { numeric: true });
      });
      if (bankChapter && chapters.indexOf(bankChapter) < 0) {
        chapters.push(bankChapter);
        chapters.sort(function (a, b) {
          return a.localeCompare(b, undefined, { numeric: true });
        });
        counts[bankChapter] = 0;
      }
      var chapterAll = Object.keys(counts).reduce(function (a, k) {
        return a + counts[k];
      }, 0);
      chWrap.innerHTML = '';
      [['', 'All chapters · ' + chapterAll.toLocaleString()]].concat(chapters.map(function (c) {
        return [c, 'Ch ' + c + ' · ' + counts[c].toLocaleString()];
      })).forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'topic-chip' + (bankChapter === item[0] ? ' active' : '');
        b.setAttribute('aria-pressed', String(bankChapter === item[0]));
        b.textContent = item[1];
        b.addEventListener('click', function () {
          bankChapter = item[0]; bankResetShown(); renderBank();
        });
        chWrap.appendChild(b);
      });
    }
    var alpScoped = bankTally('alp', function (q) {
      return alpStatus(q) || 'neutral';
    });
    document.querySelectorAll('#bankAlpSeg button').forEach(function (b) {
      var mode = b.getAttribute('data-alp') || '';
      var on = mode === bankAlp;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      var n = mode === 'alp' ? (alpScoped.alp || 0) + (alpScoped.neutral || 0)
        : mode === 'non' ? (alpScoped.non || 0)
        : (alpScoped.alp || 0) + (alpScoped.neutral || 0) + (alpScoped.non || 0);
      b.innerHTML = esc(mode === 'alp' ? 'ALP only' : mode === 'non' ? 'Non-ALP' : 'All') +
        '<small>' + n.toLocaleString() + '</small>';
    });
    document.querySelectorAll('#bankSourceSeg button').forEach(function (b) {
      var on = (b.getAttribute('data-source') || '') === bankSource;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if ($('bankUnusedFirst')) $('bankUnusedFirst').checked = bankUnusedFirst;
  }
  function openSubjectSheet() {
    var sheet = $('subjectSheet');
    var grid = $('subjectSheetGrid');
    if (!sheet || !grid) return;
    var idx = bankIndex();
    grid.innerHTML = '';
    var items = [];
    var allCount = 0;
    var subjScoped = bankTally('subject,chapter', function (q) {
      return String(q.subject || '').trim() || null;
    });
    idx.subjectNames.forEach(function (name) {
      var n = subjScoped[name] || 0;
      if (n > 0) { items.push([name, name, n]); allCount += n; }
    });
    items.unshift(['', 'All subjects', allCount]);
    items.forEach(function (item) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'subject-tile' + (bankSubject === item[0] ? ' active' : '');
      b.innerHTML = '<span class="t-name">' + esc(item[1]) + '</span>' +
        '<span class="t-count">' + item[2].toLocaleString() + ' sawal</span>';
      b.addEventListener('click', function () {
        bankSubject = item[0];
        bankChapter = '';
        closeSubjectSheet();
        bankResetShown(); renderBank();
      });
      grid.appendChild(b);
    });
    sheet.hidden = false;
    if ($('sheetBackdrop')) $('sheetBackdrop').hidden = false;
  }
  function closeSubjectSheet() {
    if ($('subjectSheet')) $('subjectSheet').hidden = true;
    if ($('sheetBackdrop') && $('moreSheet').hidden) $('sheetBackdrop').hidden = true;
  }
  function bankPathText(rowsLength) {
    var parts = [];
    parts.push(bankClass ? 'Class ' + bankClass : 'Tamam classes');
    parts.push(bankLang === 'ur' ? 'اردو' : bankLang === 'en' ? 'English' : 'Urdu + English');
    parts.push(bankSubject || 'All subjects');
    parts.push(bankChapter ? 'Chapter ' + bankChapter : 'All chapters');
    parts.push(bankAlp === 'alp' ? 'ALP only' : bankAlp === 'non' ? 'Non-ALP' : 'ALP + Non-ALP');
    if (bankSource) parts.push(bankSource);
    if (bankFilter !== 'all') parts.push(bankFilter);
    if (bankSearchText.trim()) parts.push('"' + bankSearchText.trim() + '"');
    /* Web bank mein sirf MCQ hain — Examly ki ginti mein Short/Long bhi
       shamil hotay hain (masalan Chem 9 Ch 1 ALP kul 42 = MCQ 5 +
       Short 28 + Long 9), is liye yahan saaf likha hai ke ye MCQ ginti hai. */
    return parts.join(' → ') + '  =  ' + rowsLength.toLocaleString() +
      ' MCQ sawal (sirf MCQ — Short/Long is bank mein nahi)';
  }
  function updateSelectionTray() {
    var selected = selectionSet().length;
    if ($('selectedCount')) $('selectedCount').textContent = selected + ' selected';
    if ($('bankSelectionBar')) $('bankSelectionBar').hidden = selected === 0;
    /* bottom-fixed pop ke liye neeche jagah (aakhri sawal peeche na chhupe) */
    document.body.classList.toggle('has-selection', selected > 0);
    if ($('selectionBarText')) {
      /* compact pop: "6 selected · 2 req" (Gemini requests); mobile par
         Unselect all button ke saath ek line rakhne ke liye chhota label */
      var small = window.innerWidth <= 480;
      $('selectionBarText').textContent = selected + (small ? ' sel · ' : ' selected · ') +
        voiceRequestsFor(selected) + ' req';
      if ($('useSelectedBtn')) {
        $('useSelectedBtn').textContent = small ? '▶ Use' : '▶ Use in video';
      }
      if ($('saveSetBtn')) {
        $('saveSetBtn').textContent = small ? '💾 Set' : '💾 Save set';
      }
      if ($('exportSelectedBtn')) {
        $('exportSelectedBtn').textContent = small ? '⬇' : 'Export';
      }
      if ($('unselectAllBtn')) {
        $('unselectAllBtn').textContent = small ? '✕' : '✕ Unselect all';
      }
    }
  }
  function quickSelectBank(n) {
    var rows = shownBankQuestions().filter(function (r) {
      return questionStatus(r.q) !== 'flagged' ||
        (bankAlp === 'non' && alpStatus(r.q) === 'non');
    });
    rows.sort(function (a, b) {
      return ((a.q.usedCount || 0) - (b.q.usedCount || 0)) || (a.index - b.index);
    });
    var picked = rows.slice(0, n);
    if (!picked.length) { toast('Is selection mein koi sawal nahi.'); return; }
    exactQuestions = null;
    setSelection(picked.map(function (r) { return questionKey(r.q); }));
    renderBank();
    toast(picked.length + ' sawal select ho gaye (unused pehle) — ' +
      voiceRequestsFor(picked.length) + ' Gemini requests.');
  }

  function bankQuestionRow(row, localNo) {
    var q = row.q;
    var status = questionStatus(q);
    var urdu = langOf(q) === 'ur';
    var letters = urdu ? ['الف', 'ب', 'ج', 'د'] : ['A', 'B', 'C', 'D'];
    var div = document.createElement('div');
    div.className = 'qrow' + (isSelected(q) ? ' selected' : '');
    div.innerHTML =
      '<input type="checkbox" class="tick" aria-label="Select question" ' + (isSelected(q) ? 'checked' : '') + ' />' +
      '<div class="body"' + (urdu ? ' dir="rtl" lang="ur"' : '') + '><div class="q">' + localNo + '. ' + esc(q.question) + '</div>' +
      '<div class="opts opts-2x2">' + q.options.map(function (o, i) {
        var correct = 'ABCD'[i] === q.correct;
        return '<span class="opt' + (correct ? ' correct' : '') + '"><b>' + letters[i] +
          (urdu ? '' : ')') + '</b> ' + esc(o) + (correct ? ' ✓' : '') + '</span>';
      }).join('') + '</div>' +
      '<div class="meta"><span class="badge ' + status + '">' + status + '</span>' +
      '<span class="badge ready">Answer: ' + esc(q.correct) + '</span>' +
      (q.classLevel ? '<span class="badge topic">Class ' + esc(q.classLevel) + '</span>' : '') +
      (q.subject ? '<span class="badge topic">' + esc(q.subject) + '</span>' : '') +
      (q.chapter ? '<span class="badge topic">Ch ' + esc(q.chapter) + '</span>' : '') +
      (sourceKind(q) ? '<span class="badge topic">' + esc(sourceKind(q)) + '</span>' : '') +
      (alpStatus(q) === 'alp' ? '<span class="badge alp">ALP</span>'
        : alpStatus(q) === 'non' ? '<span class="badge nonalp">Non-ALP</span>' : '') +
      ((q.usedCount || 0) > 0
        ? '<span class="badge used">Used ×' + q.usedCount +
          (q.lastUsedAt ? ' · ' + esc(String(q.lastUsedAt).slice(0, 10)) : '') + '</span>'
        : '<span class="badge unused">Unused</span>') +
      '<span class="acts"><button type="button" class="mini-btn use-one" title="Use in video">▶ Use</button>' +
      '<button type="button" class="mini-btn edit-one" title="Edit question">✎ Edit</button>' +
      '<button type="button" class="mini-btn delete-one" title="Delete question">🗑 Delete</button></span></div></div>';
    div.querySelector('input[type=checkbox]').addEventListener('change', function (ev) {
      exactQuestions = null;
      var keys = selectionSet().slice();
      var key = questionKey(q);
      if (ev.target.checked && keys.indexOf(key) < 0) keys.push(key);
      if (!ev.target.checked) keys = keys.filter(function (k) { return k !== key; });
      setSelection(keys);
      div.classList.toggle('selected', ev.target.checked);
      updateSelectionTray(); // poora bank dobara nahi banta — hang fix
    });
    div.querySelector('.use-one').addEventListener('click', function () {
      var keys = selectionSet().slice();
      if (keys.indexOf(questionKey(q)) < 0) keys.push(questionKey(q));
      setSelection(keys);
      ui.pickMode = 'manual';
      saveUI(); syncPickSeg();
      showView('new');
      toast('Sawal select ho gaya — Manual pick mein hai.');
    });
    div.querySelector('.edit-one').addEventListener('click', function () { openQuestionForm(row.index); });
    div.querySelector('.delete-one').addEventListener('click', function () {
      if (!window.confirm('Ye sawal bank se delete kar dein?\n\n' + q.question)) return;
      var removed = Bank.removeAt(row.index);
      if (removed) {
        setSelection(selectionSet().filter(function (k) { return k !== questionKey(removed); }));
        toast('Sawal delete ho gaya.');
      }
      renderBank();
    });
    return div;
  }

  function renderBank() {
    if (currentView !== 'bank') { updateNavCounts(); return; }
    renderBankSteps();
    var rows = shownBankQuestions();
    var idx = bankIndex();
    $('bankSummary').textContent = Bank.count.toLocaleString() + ' sawal bank mein · ' +
      idx.topicNames.length + ' topics · is selection mein ' +
      rows.length.toLocaleString() + '.';
    if ($('bankPath')) $('bankPath').textContent = bankPathText(rows.length);
    if ($('bankCloudStatus')) $('bankCloudStatus').textContent = Bank.cloudStatusText();
    var list = $('bankRows');
    list.innerHTML = '';
    if (!rows.length) {
      list.innerHTML = '<p class="empty">Is selection mein koi sawal nahi — class/language/subject/chapter badal kar dekhein.</p>';
    }
    var frag = document.createDocumentFragment();
    rows.slice(0, bankShown).forEach(function (row, i) {
      frag.appendChild(bankQuestionRow(row, i + 1));
    });
    list.appendChild(frag);
    var moreBtn = $('bankShowMoreBtn');
    if (moreBtn) {
      moreBtn.hidden = rows.length <= bankShown;
      moreBtn.textContent = 'Show more (' + Math.min(bankShown, rows.length).toLocaleString() +
        ' / ' + rows.length.toLocaleString() + ' dikh rahe hain)';
    }
    updateSelectionTray();
    var shownKeys = rows.slice(0, bankShown).map(function (r) { return questionKey(r.q); });
    selectionSet();
    var shownSelected = shownKeys.filter(function (k) { return cachedSelectionSet[k]; }).length;
    var allBox = $('selectAllShown');
    if (allBox) {
      allBox.checked = shownKeys.length > 0 && shownSelected === shownKeys.length;
      allBox.indeterminate = shownSelected > 0 && shownSelected < shownKeys.length;
    }
    updateNavCounts();
  }
  function updateNavCounts() {
    var idx = bankIndex();
    if ($('navBankCount')) $('navBankCount').textContent = Bank.count.toLocaleString();
    var reviewCount = idx.reviewList.length + guardFoundList.length;
    ['navReviewCount', 'sheetReviewCount'].forEach(function (id) {
      if ($(id)) $(id).textContent = reviewCount;
    });
    updateSetsBadge();
  }

  /* ---------- Video Sets (owner order 2026-12-24) ----------
     "Aik tab bnao js pr videos k set save hn" + sets Cloudflare
     par save hon taake video baad mein ban sakay. Set = naam +
     select kiye hue sawal (bank keys) + settings snapshot +
     pending/done status. Asal copy Cloudflare Worker /sets (KV)
     par hai; is browser mein sirf cache hai. Kuch delete nahi
     hota jab tak owner khud set delete na kare. */
  function loadSetsLocal() {
    if (!videoSets) {
      var saved = loadJSON(SETS_KEY, []);
      videoSets = Array.isArray(saved) ? saved.filter(function (x) {
        return x && x.id && x.name && Array.isArray(x.keys) && x.keys.length;
      }) : [];
    }
    return videoSets;
  }
  function cacheSetsLocal() {
    try { localStorage.setItem(SETS_KEY, JSON.stringify(videoSets || [])); }
    catch (e) { /* cache best-effort, asal Cloudflare par hai */ }
  }
  function setsStatus(text) {
    if ($('setsStatus')) $('setsStatus').textContent = text || '';
  }
  function updateSetsBadge() {
    var pending = loadSetsLocal().filter(function (x) {
      return x.status !== 'done';
    }).length;
    ['navSetsCount', 'sheetSetsCount'].forEach(function (id) {
      if ($(id)) $(id).textContent = pending;
    });
  }
  function persistSets(confirmEmpty) {
    cacheSetsLocal();
    updateSetsBadge();
    if (!Gemini.hasAuth() || !Gemini.saveSets) {
      setsStatus('Set is browser mein save hai — Cloudflare ke liye pehle unlock karein.');
      return Promise.resolve(false);
    }
    setsStatus('☁ Sets Cloudflare par save ho rahe hain…');
    return Gemini.saveSets(videoSets, confirmEmpty).then(function (r) {
      setsStatus('☁ ' + (r.count != null ? r.count : videoSets.length) +
        ' set Cloudflare par save hain — doosri device par bhi milenge.');
      return true;
    }).catch(function (err) {
      setsStatus('Cloudflare par save nahi hue: ' + err.message +
        ' (set is browser ke cache mein hai, dobara try karein)');
      toast('Set Cloudflare par save nahi hua: ' + err.message, true);
      return false;
    });
  }
  function refreshSetsFromCloud() {
    if (setsCloudBusy || !Gemini.hasAuth() || !Gemini.loadSets) {
      return Promise.resolve(false);
    }
    setsCloudBusy = true;
    return Gemini.loadSets().then(function (r) {
      setsCloudBusy = false;
      if (r && Array.isArray(r.sets)) {
        // Cloudflare asal hai; local cache sirf tab rakho jab cloud
        // khaali ho aur local mein sets hon (pehli save yahin se).
        if (r.sets.length || !loadSetsLocal().length) {
          videoSets = r.sets;
          cacheSetsLocal();
        } else {
          persistSets(false);
        }
        updateSetsBadge();
        if (currentView === 'sets') renderSets();
        setsStatus('☁ ' + videoSets.length + ' set Cloudflare par hain.');
        return true;
      }
      return false;
    }).catch(function (err) {
      setsCloudBusy = false;
      setsStatus('Sets Cloudflare se nahi aaye: ' + err.message +
        ' — cache wale sets dikh rahe hain.');
      return false;
    });
  }
  function setMetaFromQuestions(questions) {
    function uniq(values) {
      var seen = {}, out = [];
      values.forEach(function (v) {
        v = String(v || '').trim();
        if (v && !seen[v]) { seen[v] = true; out.push(v); }
      });
      return out;
    }
    var classes = uniq(questions.map(function (q) { return q.classLevel; }));
    var subjects = uniq(questions.map(function (q) { return q.subject; }));
    var chapters = uniq(questions.map(function (q) { return q.chapter; }));
    var topics = uniq(questions.map(topicOf));
    var langs = uniq(questions.map(langOf));
    return {
      topic: topics.length === 1 ? topics[0] : '',
      classLevel: classes.length === 1 ? classes[0] : '',
      subject: subjects.length === 1 ? subjects[0] : '',
      chapter: chapters.length === 1 ? chapters[0] : '',
      lang: langs.length === 1 ? langs[0] : '',
      channelName: channelForContent(questions, topics.length === 1 ? topics[0] : ''),
      tagline: ui.tagline || '',
      thinkTime: ui.thinkTime,
      questionsPerRequest: ui.questionsPerRequest,
      voiceProvider: ui.voiceProvider,
      elevenModel: ui.elevenModel,
      elevenVoiceId: ui.elevenVoiceId,
      elevenVoiceName: ui.elevenVoiceName,
      aspect: ui.aspect,
      format: ui.format,
      template: ui.template,
      alpMode: ui.alpMode
    };
  }
  function defaultSetName(meta, count) {
    var parts = [];
    if (meta.classLevel) parts.push('Class ' + meta.classLevel);
    if (meta.subject) parts.push(meta.subject);
    else if (meta.topic) parts.push(meta.topic);
    if (meta.lang === 'ur') parts.push('Urdu');
    else if (meta.lang === 'en') parts.push('English');
    if (meta.chapter) parts.push('Ch ' + meta.chapter);
    parts.push(count + ' sawal');
    return parts.join(' ');
  }
  function createSetFromSelection(name) {
    var keys = selectionSet().slice();
    if (!keys.length) {
      toast('Pehle Bank mein sawal select karein, phir set save hoga.', true);
      return null;
    }
    if (keys.length > 200) {
      toast(keys.length + ' sawal select hain — ek set mein zyada se zyada 200 sawal. Selection kam karein.', true);
      return null;
    }
    var questions = manualQuestions();
    var meta = setMetaFromQuestions(questions);
    var now = new Date().toISOString();
    var set = {
      id: 'set-' + Date.now().toString(36) + '-' +
        Math.floor(Math.random() * 1e6).toString(36),
      name: String(name || '').trim() || defaultSetName(meta, keys.length),
      keys: keys,
      meta: meta,
      status: 'pending',
      note: '',
      createdAt: now,
      updatedAt: now,
      doneAt: ''
    };
    loadSetsLocal().unshift(set);
    persistSets(false);
    renderSets();
    toast('Set save ho gaya: "' + set.name + '" (' + keys.length +
      ' sawal) — Video Sets tab mein hai.');
    return set;
  }
  function setDateLabel(iso) {
    var d = new Date(iso || '');
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-GB',
      { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function renderSets() {
    var list = $('setsList');
    if (!list) return;
    var sets = loadSetsLocal();
    var selected = selectionSet().length;
    if ($('setSelectionHint')) {
      $('setSelectionHint').textContent = selected
        ? selected + ' sawal select hain (' + voiceRequestsFor(selected) +
          ' Gemini requests) — naam likh kar save karein, ya naam khaali chhor dein, naam khud ban jayega.'
        : 'Bank mein sawal select karein, phir yahan naam likh kar save karein.';
    }
    var pending = sets.filter(function (x) { return x.status !== 'done'; }).length;
    if ($('setsSummary')) {
      $('setsSummary').textContent = sets.length
        ? sets.length + ' set kul · ' + pending + ' pending · ' +
          (sets.length - pending) + ' done — Cloudflare par save hote hain.'
        : '';
    }
    document.querySelectorAll('#setsFilter button').forEach(function (b) {
      var on = b.getAttribute('data-sets-filter') === setsFilter;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    var shown = sets.filter(function (x) {
      return setsFilter === 'all' ||
        (setsFilter === 'done' ? x.status === 'done' : x.status !== 'done');
    });
    if (!shown.length) {
      list.innerHTML = '<p class="empty">' + (sets.length
        ? 'Is filter mein koi set nahi hai.'
        : 'Abhi koi set nahi hai. Bank mein sawal select karke 💾 Save set dabayein — set Cloudflare par save ho jayega.') +
        '</p>';
      return;
    }
    var bankKeys = {};
    Bank.all.forEach(function (q) { bankKeys[questionKey(q)] = true; });
    list.innerHTML = shown.map(function (set) {
      var meta = set.meta || {};
      var missing = set.keys.filter(function (k) { return !bankKeys[k]; }).length;
      var bits = [set.keys.length + ' sawal',
        meta.voiceProvider === 'elevenlabs'
          ? 'ElevenLabs' + (meta.elevenVoiceName ? ' · ' + meta.elevenVoiceName : '')
          : voiceRequestsFor(set.keys.length, meta.questionsPerRequest) + ' requests',
        meta.voiceProvider === 'elevenlabs'
          ? (meta.elevenModel || 'eleven_v4')
          : normalizeQuestionsPerRequest(meta.questionsPerRequest) + ' sawal/request'];
      if (meta.classLevel) bits.push('Class ' + meta.classLevel);
      if (meta.subject) bits.push(meta.subject);
      else if (meta.topic) bits.push(meta.topic);
      if (meta.lang === 'ur') bits.push('Urdu');
      else if (meta.lang === 'en') bits.push('English');
      if (meta.chapter) bits.push('Ch ' + meta.chapter);
      if (meta.aspect) bits.push(meta.aspect);
      if (meta.thinkTime) bits.push('think ' + meta.thinkTime + 's');
      if (meta.channelName) bits.push(meta.channelName);
      if (set.createdAt) bits.push(setDateLabel(set.createdAt));
      if (missing) bits.push('⚠ ' + missing + ' sawal bank mein nahi mile');
      var done = set.status === 'done';
      return '<div class="set-card' + (done ? ' done' : '') + '">' +
        '<div class="set-top"><b class="set-name">' + esc(set.name) + '</b>' +
        '<span class="set-status ' + (done ? 'done' : 'pending') + '">' +
        (done ? '✓ Done' : '⏳ Pending') + '</span></div>' +
        '<p class="meta">' + esc(bits.join(' · ')) + '</p>' +
        (set.note ? '<p class="set-note">' + esc(set.note) + '</p>' : '') +
        '<div class="acts">' +
        '<button type="button" class="btn primary" data-set-use="' + esc(set.id) +
        '">▶ Video banao</button>' +
        '<div class="row3">' +
        '<button type="button" class="btn small" data-set-toggle="' + esc(set.id) +
        '">' + (done ? '↩ Pending' : '✓ Done') + '</button>' +
        '<button type="button" class="btn small" data-set-rename="' + esc(set.id) +
        '">✎ Rename</button>' +
        '<button type="button" class="btn small danger" data-set-delete="' + esc(set.id) +
        '">🗑 Delete</button>' +
        '</div></div></div>';
    }).join('');
  }
  function findSet(id) {
    var sets = loadSetsLocal();
    for (var i = 0; i < sets.length; i++) {
      if (sets[i].id === id) return sets[i];
    }
    return null;
  }
  function applySet(set) {
    if (!set) return;
    var bankKeys = {};
    Bank.all.forEach(function (q) { bankKeys[questionKey(q)] = true; });
    var present = set.keys.filter(function (k) { return bankKeys[k]; });
    var missing = set.keys.length - present.length;
    if (!present.length) {
      toast('Is set ke sawal bank mein nahi mile — pehle bank Cloudflare se refresh karein.', true);
      return;
    }
    exactQuestions = null;
    setSelection(present);
    var meta = set.meta || {};
    ui.pickMode = 'manual';
    ui.count = present.length;
    if ($('questionCount')) $('questionCount').value = present.length;
    if (meta.channelName) ui.channelName = meta.channelName;
    if (meta.tagline != null) ui.tagline = meta.tagline;
    if (meta.thinkTime) ui.thinkTime = normalizeThinkTime(meta.thinkTime);
    if (meta.questionsPerRequest) {
      ui.questionsPerRequest = normalizeQuestionsPerRequest(meta.questionsPerRequest);
    }
    if (meta.voiceProvider === 'elevenlabs' || meta.voiceProvider === 'gemini') {
      ui.voiceProvider = meta.voiceProvider;
    }
    if (meta.elevenModel) ui.elevenModel = meta.elevenModel;
    if (meta.elevenVoiceId) ui.elevenVoiceId = meta.elevenVoiceId;
    if (meta.elevenVoiceName) ui.elevenVoiceName = meta.elevenVoiceName;
    if (meta.aspect === '9:16' || meta.aspect === '16:9') ui.aspect = meta.aspect;
    if (meta.format) ui.format = meta.format;
    if (meta.template) ui.template = meta.template;
    if (meta.alpMode) ui.alpMode = meta.alpMode;
    if (meta.lang === 'ur' || meta.lang === 'en') ui.lang = meta.lang;
    saveUI();
    syncAllControls();
    updateQuestionsRow();
    showView('new');
    toast('Set load ho gaya: "' + set.name + '" — ' + present.length +
      ' sawal Manual pick mein hain.' +
      (missing ? ' ' + missing + ' sawal bank mein nahi mile.' : ''));
  }

  function openQuestionForm(index, returnView) {
    editReturnView = returnView || '';
    editingIndex = typeof index === 'number' ? index : -1;
    var q = editingIndex >= 0 ? Bank.all[editingIndex] : null;
    $('addQuestionTitle').textContent = q ? 'Edit question' : 'Add question';
    $('aqTopic').value = q ? topicOf(q) : '';
    $('aqQuestion').value = q ? q.question : '';
    $('aqA').value = q ? q.options[0] : '';
    $('aqB').value = q ? q.options[1] : '';
    $('aqC').value = q ? q.options[2] : '';
    $('aqD').value = q ? q.options[3] : '';
    $('aqCorrect').value = q ? q.correct : 'A';
    $('aqExplanation').value = q ? (q.explanation || '') : '';
    $('aqClass').value = q ? String(q.classLevel || '').replace(/^class\s+/i, '') : '';
    $('aqSubject').value = q ? (q.subject || '') : '';
    $('aqChapter').value = q ? (q.chapter || '') : '';
    $('aqSource').value = q ? (q.source || '') : '';
    $('aqObjective').value = q ? (q.objective || '') : '';
    $('aqCertificate').value = q ? (q.certificate || '') : '';
    $('aqFormula').value = q ? (q.formulanames || '') : '';
    $('aqFormulaUr').value = q ? (q.formulanamesur || '') : '';
    $('aqNotes').value = q ? (q.notes || '') : '';
    $('addQuestionCard').hidden = false;
    $('addQuestionCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if ($('aqQuestion')) $('aqQuestion').focus();
  }

  // Ek sawal ka check: pehle local heuristic, phir Gemini AI check.
  // AI unavailable ho to local issues hi dikhte hain (fallback).
  function checkOneQuestion(q) {
    var local = localIssues(q);
    if (!Gemini.checkQuestion || !Gemini.hasAuth()) {
      var localResult = {
        ok: local.length === 0,
        issues: local.length ? local : ['Local check theek hai (AI check ke liye unlock chahiye).'],
        suggestedCorrect: null, localOnly: true
      };
      setAiCheck(q, localResult);
      return Promise.resolve(localResult);
    }
    return Gemini.checkQuestion(q, {}).then(function (r) {
      var unavailable = !r || (r.issues || []).indexOf('AI check unavailable') >= 0;
      var issues = [];
      local.forEach(function (i) { if (issues.indexOf(i) < 0) issues.push(i); });
      ((r && r.issues) || []).forEach(function (i) {
        if (i !== 'AI check unavailable' && issues.indexOf(i) < 0) issues.push(i);
      });
      var result = {
        ok: unavailable ? local.length === 0 : Boolean(r.ok) && local.length === 0,
        issues: issues.length ? issues
          : [unavailable ? 'Local check theek hai; AI check unavailable tha.'
                         : 'AI + local check theek hai.'],
        suggestedCorrect: (r && r.suggestedCorrect) || null,
        localOnly: unavailable
      };
      setAiCheck(q, result);
      return result;
    }).catch(function () {
      var result = { ok: local.length === 0, issues: local, suggestedCorrect: null, localOnly: true };
      setAiCheck(q, result);
      return result;
    });
  }

  // Review queue: draft/flagged foran (index se). Verified sawalon
  // ka narration-guard check pehle har render par 16,828 sawalon par
  // chalta tha — full hang. Ab woh sirf Review khulne par chhote
  // hisson mein peeche chalta hai, screen rukti nahi.
  var guardFoundList = [];
  var guardScanVersion = '';
  var guardScanTimer = null;
  function reviewQueue() {
    return bankIndex().reviewList.concat(guardFoundList);
  }
  function startGuardScan() {
    var version = bankIndex().version;
    if (guardScanVersion === version) return;
    guardScanVersion = version;
    guardFoundList = [];
    if (guardScanTimer) clearTimeout(guardScanTimer);
    var all = Bank.all;
    var decided = reviewMap();
    var i = 0;
    function step() {
      guardScanTimer = null;
      if (guardScanVersion !== bankIndex().version) return;
      var end = Math.min(all.length, i + 200);
      for (; i < end; i++) {
        var q = all[i];
        if (questionStatus(q) !== 'verified') continue;
        if (decided[questionKey(q)] === 'verified') continue;
        if (localIssues(q).length > localIssues(q, false).length) {
          guardFoundList.push(q);
        }
      }
      if (i < all.length) {
        guardScanTimer = setTimeout(step, 50);
      } else {
        updateNavCounts();
        if (currentView === 'review') renderReview();
        if (currentView === 'dashboard') renderDashboard();
      }
    }
    guardScanTimer = setTimeout(step, 50);
  }
  function renderReview() {
    var wrap = $('reviewRows');
    if (!wrap || currentView !== 'review') return;
    startGuardScan();
    var queue = reviewQueue();
    updateNavCounts();
    wrap.innerHTML = '';
    if (!queue.length) {
      wrap.innerHTML = '<p class="empty">Review queue khaali hai — tamam sawal verified hain. ✓</p>';
      if ($('reviewShowMoreBtn')) $('reviewShowMoreBtn').hidden = true;
      return;
    }
    var checks = aiCheckMap();
    queue.slice(0, reviewShown).forEach(function (q) {
      var status = questionStatus(q);
      var check = checks[questionKey(q)];
      var div = document.createElement('div');
      div.className = 'qrow review-row';
      div.innerHTML = '<div class="body"><div class="q">' + esc(q.question) + '</div>' +
        '<div class="opts">A) ' + esc(q.options[0]) + ' · B) ' + esc(q.options[1]) +
        ' · C) ' + esc(q.options[2]) + ' · D) ' + esc(q.options[3]) + '</div>' +
        '<div class="meta"><span class="badge topic">' + esc(topicOf(q)) + '</span>' +
        (q.classLevel ? '<span class="badge topic">Class ' + esc(q.classLevel) + '</span>' : '') +
        (q.subject ? '<span class="badge topic">' + esc(q.subject) + '</span>' : '') +
        (q.chapter ? '<span class="badge topic">Ch ' + esc(q.chapter) + '</span>' : '') +
        '<span class="badge ' + status + '">' + status + '</span>' +
        '<span class="badge ready">Answer: ' + esc(q.correct) + '</span>' +
        (q.explanation ? '<span class="muted">' + esc(q.explanation) + '</span>' : '<span class="muted">Explanation nahi hai</span>') +
        (q.source ? '<span class="muted">Source: ' + esc(q.source) + '</span>' : '<span class="muted">Source nahi hai</span>') +
        '</div>' +
        (check
          ? '<div class="check-result ' + (check.ok ? 'ok' : 'bad') + '"><b>' +
            (check.ok ? '✓ Check theek' : '✗ Check mein maslay') + ':</b><ul>' +
            (check.issues || []).map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') +
            '</ul>' + (check.suggestedCorrect && check.suggestedCorrect !== q.correct
              ? '<div>Suggested correct: <b>' + esc(check.suggestedCorrect) + '</b> (bank mein abhi ' + esc(q.correct) + ' hai)</div>' : '') +
            '</div>'
          : '<div class="check-result muted">Abhi check nahi hua — AI check dabayen.</div>') +
        '</div>' +
        '<div class="acts"><button type="button" class="btn small ai-check">AI check</button>' +
        '<button type="button" class="btn small edit-review" aria-label="Edit this question">✎ Edit</button>' +
        (check && check.suggestedCorrect && check.suggestedCorrect !== q.correct
          ? '<button type="button" class="btn small navy apply-suggested">Apply suggested ' +
            esc(check.suggestedCorrect) + '</button>' : '') +
        '<button type="button" class="btn small primary keep">Keep ✓</button>' +
        '<button type="button" class="btn small danger reject">Reject</button></div>';
      div.querySelector('.ai-check').addEventListener('click', function (ev) {
        ev.target.disabled = true;
        ev.target.textContent = 'Check ho raha hai…';
        checkOneQuestion(q).then(function (r) {
          toast(r.ok ? 'Check theek hai.' : 'Check mein ' + r.issues.length + ' masla/maslay mile.');
          renderReview();
        });
      });
      div.querySelector('.edit-review').addEventListener('click', function () {
        var idx = Bank.all.indexOf(q);
        if (idx < 0) { toast('Sawal bank mein nahi mila — page refresh karein.', true); return; }
        showView('bank');
        openQuestionForm(idx, 'review');
      });
      var applyBtn = div.querySelector('.apply-suggested');
      if (applyBtn) applyBtn.addEventListener('click', function () {
        var idx = Bank.all.indexOf(q);
        var suggested = check && check.suggestedCorrect;
        if (idx < 0 || 'ABCD'.indexOf(suggested) < 0) {
          toast('Suggested jawab apply nahi hua — dobara AI check karein.', true);
          return;
        }
        Bank.replaceAt(idx, Object.assign({}, q, { correct: suggested }));
        // Tajweez lag gayi; purana check ab is sawal par nahi lagta.
        var map = aiCheckMap();
        delete map[questionKey(q)];
        cachedAiMap = map;
        statusCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
        saveJSON(CHECKS_KEY, map);
        toast('Sahi jawab ' + suggested + ' lag gaya — Keep karne se pehle khud bhi dekh lein.');
        renderReview();
      });
      div.querySelector('.keep').addEventListener('click', function () {
        setQuestionStatus(q, 'verified');
        toast(basicValid(q)
          ? 'Verified — ab video mein chalega.'
          : 'Keep save ho gaya, lekin structure theek nahi (4 options/correct) — sawal draft hi rahega.');
        renderReview();
      });
      div.querySelector('.reject').addEventListener('click', function () {
        setQuestionStatus(q, 'flagged');
        toast('Flagged — auto-pick se bahir, delete nahi hua.');
        renderReview();
      });
      wrap.appendChild(div);
    });
    var moreBtn = $('reviewShowMoreBtn');
    if (moreBtn) {
      moreBtn.hidden = queue.length <= reviewShown;
      moreBtn.textContent = 'Show more (' + Math.min(reviewShown, queue.length) +
        ' / ' + queue.length + ' dikh rahe hain)';
    }
  }

  // Purani video ki poori config + exact sawal wapas lagana.
  function restoreVideoConfig(v, aspectOverride) {
    if (v.kind === 'finance') {
      finState.lang = v.lang === 'en' ? 'en' : 'ur';
      finState.channel = v.channel || v.channelName || finState.channel || '';
      if (v.items && v.items.length) {
        var text = Fin.itemsToText(v.items);
        if (finState.lang === 'en') finState.textEn = text; else finState.textUr = text;
      }
      if (v.aspect) ui.finAspect = v.aspect;
      if (aspectOverride) ui.finAspect = aspectOverride;
      if (v.format) ui.finFormat = v.format;
      if ($('finChannel')) $('finChannel').value = finState.channel || '';
      if ($('finItemsUr')) $('finItemsUr').value = finState.textUr;
      if ($('finItemsEn')) $('finItemsEn').value = finState.textEn;
      finSaveState();
      document.querySelectorAll('[data-fin-lang]').forEach(function (b) {
        var on = b.getAttribute('data-fin-lang') === finState.lang;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      saveUI(); syncAllControls(); finUpdateCount();
      showView('finance');
      toast('Finance video ki settings wapas lag gayin — Make Finance Video dabayen.');
      return;
    }
    if (v.template) ui.template = v.template;
    if (v.design) ui.design = JSON.parse(JSON.stringify(v.design));
    if (v.format) ui.format = v.format;
    ui.aspect = aspectOverride || v.aspect || ui.aspect;
    if (v.thinkTime) ui.thinkTime = normalizeThinkTime(v.thinkTime);
    if (v.questionsPerRequest) {
      ui.questionsPerRequest = normalizeQuestionsPerRequest(v.questionsPerRequest);
    }
    if (v.channelName) ui.channelName = v.channelName;
    if (typeof v.tagline === 'string') ui.tagline = v.tagline;
    if (v.lang) ui.lang = v.lang;
    if (typeof v.speakLetter === 'boolean') ui.speakLetter = v.speakLetter;
    if (typeof v.speakNumber === 'boolean') ui.speakNumber = v.speakNumber;
    if (typeof v.speakOptions === 'boolean') ui.speakOptions = v.speakOptions;
    if (v.top100Title) ui.top100Title = v.top100Title;
    ui.includeDraft = Boolean(v.includeDraft);
    if (v.alpMode) ui.alpMode = v.alpMode;
    var questions = (v.questions && v.questions.length) ? v.questions : null;
    if (questions && aspectOverride === '9:16') questions = questions.slice(0, 10);
    if (questions) {
      exactQuestions = JSON.parse(JSON.stringify(questions));
      ui.pickMode = 'manual';
      ui.count = aspectOverride === '9:16'
        ? Math.min(10, questions.length) : questions.length;
      setSelection(questions.map(questionKey));
    } else {
      exactQuestions = null;
      ui.pickMode = v.pickMode || 'auto';
      ui.count = v.count || ui.count;
      if (aspectOverride === '9:16') ui.count = Math.min(10, ui.count);
    }
    $('questionCount').value = ui.count;
    $('templateValue').textContent = 'Template: ' + ui.template;
    saveUI(); syncAllControls(); renderTemplateList(); updateTop100TitleRow();
    updateQuestionsRow(); renderQuestionList();
    showView('new');
    toast('Wahi settings + ' + (questions ? questions.length + ' exact sawal' : ui.count + ' sawal') +
      ' New Video mein laga diye hain — Make Video dabayen.');
  }

  function renderVideos() {
    var grid = $('videoGrid');
    if (!grid) return;
    var list = videoHistory();
    grid.innerHTML = '';
    if (!list.length) {
      grid.innerHTML = '<div class="card"><p class="empty">Abhi koi video nahi bani. New Video se pehli video banayen.</p></div>';
      return;
    }
    list.forEach(function (v) {
      var card = document.createElement('div');
      card.className = 'video-card';
      card.innerHTML = '<div class="thumb">' + esc(channelForContent(v.questions, v.topic, v.channelName).toUpperCase()) + '<br/>' + esc(v.topic || 'Quiz') + '</div>' +
        '<b>' + esc(v.title || v.topic || 'Quiz video') + '</b>' +
        '<div class="meta">' + (Number(v.count) || 0) + ' sawal · ' + esc(v.template || '') +
        (v.aspect ? ' · ' + esc(v.aspect) : '') +
        (v.format ? ' · ' + esc(v.format) : '') +
        (v.thinkTime ? ' · think ' + (Number(v.thinkTime) || 5) + 's' : '') + ' · ' +
        (v.durationSec ? Math.round(v.durationSec) + ' sec · ' : '') + esc(v.date || '') +
        (v.blobStored ? ' · file is browser mein save hai' : '') + '</div>' +
        '<div class="acts"><button type="button" class="btn navy dl">Download</button>' +
        '<div class="row2"><button type="button" class="btn re">Re-render</button>' +
        '<button type="button" class="btn shorts">Shorts 9:16</button></div>' +
        '<div class="row2"><button type="button" class="btn long">Long 16:9</button>' +
        '<button type="button" class="btn yt">YouTube pack</button></div>' +
        '<div class="row2"><button type="button" class="btn danger del">Delete video</button></div></div>';
      card.querySelector('.dl').addEventListener('click', function () {
        if (v.id) {
          getVideoBlob(v.id).then(function (rec) {
            if (rec && rec.blob) {
              downloadBlob(rec.blob, rec.filename || v.filename || 'one-studio-video.mp4');
              return;
            }
            var dl = v.kind === 'finance' ? $('finDownloadBtn') : $('downloadBtn');
            if (v.session && lastSessionVideoId === v.id && dl && !dl.hidden && dl.href) { dl.click(); return; }
            toast('Is video ki file is browser mein save nahi hai — Re-render se dobara banayen.');
          }).catch(function () {
            toast('Download nahi hua — Re-render se dobara banayen.');
          });
          return;
        }
        toast('Is video ki file save nahi hai — Re-render se dobara banayen.');
      });
      card.querySelector('.del').addEventListener('click', function () {
        if (!window.confirm('Ye video My Videos se delete kar dein? File bhi is browser se hat jayegi.')) return;
        saveJSON(VIDEOS_KEY, videoHistory().filter(function (x) { return x.id !== v.id; }));
        if (v.id) deleteVideoBlob(v.id).catch(function () { /* ignore */ });
        renderVideos(); renderDashboard();
        toast('Video delete ho gayi.');
      });
      card.querySelector('.re').addEventListener('click', function () {
        restoreVideoConfig(v, null);
      });
      card.querySelector('.shorts').addEventListener('click', function () {
        restoreVideoConfig(v, '9:16');
        toast('Shorts 9:16 set ho gaya — zyada se zyada 10 sawal.');
      });
      card.querySelector('.long').addEventListener('click', function () {
        restoreVideoConfig(v, '16:9');
        toast('Long 16:9 set ho gaya.');
      });
      card.querySelector('.yt').addEventListener('click', function () {
        var packId = showYoutubePack(v);
        showView(v.kind === 'finance' ? 'finance' : 'new');
        var pack = $(packId);
        if (pack) pack.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      grid.appendChild(card);
    });
  }

  function renderDashboard() {
    var stats = $('dashStats');
    if (!stats || currentView !== 'dashboard') return;
    // Bank/import ki haalat Dashboard par bhi dikhe — owner ko
    // sirf "10 sawal" dekh kar andaza na lagana pare.
    if ($('dashBankStatus')) $('dashBankStatus').textContent = Bank.cloudStatusText();
    var idx = bankIndex();
    var verified = idx.statusCounts.verified || 0;
    var queue = idx.reviewList.length + guardFoundList.length;
    var videos = videoHistory();
    var picked = pickedQuestions().length;
    stats.innerHTML =
      '<div class="stat"><div class="k">Question Bank</div><div class="v">' + Bank.count + '</div><div class="d">' + idx.topicNames.length + ' topics</div></div>' +
      '<div class="stat"><div class="k">Verified</div><div class="v">' + verified + '</div><div class="d">' + queue + ' review mein</div></div>' +
      '<div class="stat"><div class="k">Videos bani</div><div class="v">' + videos.length + '</div><div class="d">is browser mein</div></div>' +
      '<div class="stat"><div class="k">Agli video</div><div class="v">' + picked + ' <small>sawal</small></div><div class="d">' +
        (ui.voiceProvider === 'elevenlabs'
          ? 'ElevenLabs · ' + elevenCharsFor(pickedQuestions()).toLocaleString() + ' characters'
          : voiceRequestsFor(picked) + ' Gemini requests') +
        ' · think ' + ui.thinkTime + 's</div></div>';
    var quick = $('quickTopics');
    quick.innerHTML = '';
    ['Real Estate', 'Insurance', 'Personal Finance'].concat(idx.topicNames).filter(function (t, i, a) {
      return a.indexOf(t) === i;
    }).slice(0, 8).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.setAttribute('aria-pressed', 'false');
      b.textContent = t;
      b.addEventListener('click', function () {
        var want = Math.min(countCap(), Math.max(1, ui.count || 10));
        var eligible = Bank.all.filter(function (q) {
          if (topicOf(q) !== t || !matchesAlp(q, ui.alpMode) ||
              blockedForVideo(q)) return false;
          var st = questionStatus(q);
          return ui.includeDraft || st === 'verified' ||
            (alpStatus(q) === 'non' && ui.alpMode !== 'alp');
        }).sort(function (a, b2) {
          return (a.usedCount || 0) - (b2.usedCount || 0);
        }).slice(0, want);
        if (!eligible.length) {
          toast('Is topic ke video ke qabil sawal bank mein nahi mile — Bank se select karein.', true);
          return;
        }
        exactQuestions = null;
        setSelection(eligible.map(questionKey));
        ui.pickMode = 'manual';
        ui.count = eligible.length;
        if ($('questionCount')) $('questionCount').value = eligible.length;
        saveUI(); syncPickSeg(); syncCountSeg(); updateQuestionsRow();
        showView('new');
        toast(eligible.length + ' sawal Manual pick mein lag gaye.');
      });
      quick.appendChild(b);
    });
    var recent = $('recentList');
    recent.innerHTML = videos.length ? '' : '<p class="empty">Abhi koi video nahi bani.</p>';
    videos.slice(0, 3).forEach(function (v) {
      var row = document.createElement('div');
      row.className = 'recent-row';
      row.innerHTML = '<div class="t"><b>' + esc(v.title || v.topic || 'Quiz video') + '</b>' +
        '<span>' + v.count + ' sawal · ' + esc(v.date || '') + '</span></div>' +
        '<span class="badge ready">Ready</span>';
      recent.appendChild(row);
    });
  }

  function designStyleLabel(v) {
    return { '': 'Template style', '2x2': '2×2 cards', bar: 'Bar', pill: 'Pill',
      card: 'Card', tile: 'Tile', chip: 'Chip', circle: 'Circle',
      diamond: 'Diamond', list: 'List' }[v] || v;
  }
  function designTimerLabel(v) {
    return { '': 'Template timer', ring: 'Ring timer', bar: 'Bar timer',
      number: 'Number timer' }[v] || v;
  }
  function renderDesignMeta() {
    if ($('designSelName')) $('designSelName').textContent = ui.template;
    if ($('designMetaThink')) $('designMetaThink').textContent = 'Think ' + ui.thinkTime + 's';
    if ($('designMetaStyle')) $('designMetaStyle').textContent = designStyleLabel(ui.design.optStyle);
    if ($('designMetaTimer')) $('designMetaTimer').textContent = designTimerLabel(ui.design.timerStyle);
    var dcap = $('designCaption');
    if (dcap) dcap.textContent = ui.template +
      (ui.design.bg ? ' · rang ' + ui.design.bg : '') +
      (ui.design.optStyle ? ' · options ' + designStyleLabel(ui.design.optStyle) : '') +
      (ui.design.timerStyle ? ' · timer ' + designTimerLabel(ui.design.timerStyle) : '');
  }

  function renderLivePreview() {
    var picked = pickedQuestions();
    var q = picked[previewIndex % Math.max(1, picked.length)] || Bank.all[0];
    var topic = videoTopicFor(picked.length ? picked : (q ? [q] : []));
    // Sirf jo screen khuli hai usi ka aik preview banta hai —
    // pehle dono (New + Design) har click par bante thay.
    var imgId = currentView === 'design' ? 'designPreview'
      : currentView === 'new' ? 'livePreview' : '';
    var img = imgId ? $(imgId) : null;
    if (img && q) {
      try {
        img.src = Render.previewFrameDataURL(q, ui.template, topic, ui.thinkTime, ui.design,
          'question', ui.thinkTime, Object.assign(renderOptsBase(picked, topic), {
            index: previewIndex % Math.max(1, picked.length),
            total: Math.max(1, picked.length)
          }));
      } catch (e) { /* preview is best-effort */ }
      img.classList.toggle('wide', ui.aspect === '16:9');
    }
    var cap = $('previewCaption');
    if (cap && q) cap.textContent = 'Light preview (no voice) — ' + ui.template + ' · ' + ui.aspect +
      ' · sawal ' + ((previewIndex % Math.max(1, picked.length)) + 1) + '/' + picked.length +
      ' · think ' + ui.thinkTime + 's';
    renderDesignMeta();
  }

  var VIEW_TITLES = {
    dashboard: ['Dashboard', 'Money Quiz — Real Estate & Insurance practice questions'],
    new: ['New Video', 'Sawal, think time, awaz — phir Make Video'],
    bank: ['Question Bank', 'Search, filter, multiple selection, import/export'],
    review: ['Review Queue', 'Draft/flagged sawal verify karein'],
    videos: ['My Videos', 'Is browser mein bani hui videos'],
    sets: ['Video Sets', 'Cloudflare par save sets — video baad mein banayein'],
    design: ['Design Studio', 'Template, rang, option/timer style, saved looks'],
    finance: ['Finance', 'Number Questions — Urdu/English sets'],
    settings: ['Settings', 'Voice password, keys, video defaults']
  };
  function showView(name) {
    if (name !== 'design') stopDesignPlay();
    currentView = name;
    document.querySelectorAll('.view').forEach(function (v) {
      v.classList.toggle('active', v.id === 'view-' + name);
    });
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      var on = b.getAttribute('data-nav') === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    var titles = VIEW_TITLES[name] || [name, ''];
    $('pageTitle').textContent = titles[0];
    $('pageSub').textContent = titles[1];
    if ($('moreBtn')) $('moreBtn').classList.toggle('active',
      ['sets', 'review', 'design', 'finance', 'settings'].indexOf(name) >= 0);
    $('moreSheet').hidden = true;
    $('sheetBackdrop').hidden = true;
    if ($('moreBtn')) $('moreBtn').setAttribute('aria-expanded', 'false');
    $('mainScroll').scrollTop = 0;
    if (name === 'dashboard') renderDashboard();
    if (name === 'bank') { renderBank(); Bank.syncIfStale(); }
    if (name === 'review') renderReview();
    if (name === 'videos') renderVideos();
    if (name === 'sets') { renderSets(); refreshSetsFromCloud(); }
    if (name === 'design') {
      // Design khulte hi Template tab, selected template wale page par.
      designTab = 'template';
      designCat = 'all';
      var meta = Render.templateMeta();
      var idx = meta.map(function (t) { return t.name; }).indexOf(ui.template);
      designPage = idx >= 0 ? Math.floor(idx / 12) : 0;
      renderDesignStudio(); renderLivePreview();
    }
    if (name === 'new') {
      updateQuestionsRow();
      renderLivePreview();
    }
  }

  function syncThinkSegs() {
    document.querySelectorAll('#thinkSeg button, #thinkSeg2 button').forEach(function (b) {
      var on = parseInt(b.getAttribute('data-think'), 10) === ui.thinkTime;
      b.classList.toggle('active', on);
      b.classList.toggle('gold-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if ($('thinkTime')) $('thinkTime').value = ui.thinkTime;
  }
  function syncQprSegs() {
    syncVoiceProvider();
    document.querySelectorAll('#qprSeg button, #qprSeg2 button').forEach(function (b) {
      var on = parseInt(b.getAttribute('data-qpr'), 10) === ui.questionsPerRequest;
      b.classList.toggle('active', on);
      b.classList.toggle('gold-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if ($('voiceBadge')) {
      $('voiceBadge').textContent = 'Voice: ' + ui.questionsPerRequest +
        ' sawal = 1 request' + (ui.questionsPerRequest === 10 ? ' (try)' : '');
    }
    if ($('qprHint')) {
      $('qprHint').textContent = ui.questionsPerRequest === 10
        ? '10 try: 10 sawal ek Gemini request mein bhejne ki koshish hogi. Lambay sawal ya fail par khud 5+5 fallback chalega — awaz khamosh nahi hogi, lekin requests zyada lag sakti hain.'
        : ui.questionsPerRequest + ' sawal = 1 Gemini request. 5 mehfooz hai; 10 try mein 10 sawal ek request mein bhejne ki koshish hoti hai.';
    }
  }
  function syncCountSeg() {
    document.querySelectorAll('#qprSeg button, #qprSeg2 button').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.questionsPerRequest = normalizeQuestionsPerRequest(b.getAttribute('data-qpr'));
        saveUI(); syncQprSegs(); updateQuestionsRow(); updateSelectionTray();
        if (currentView === 'dashboard') renderDashboard();
        if (currentView === 'sets') renderSets();
        toast(ui.questionsPerRequest === 10
          ? 'Questions per request: 10 try — fail/lamba ho to 5+5 fallback chalega.'
          : 'Questions per request: ' + ui.questionsPerRequest +
            ' sawal = 1 Gemini request.');
      });
    });
    document.querySelectorAll('#countSeg button').forEach(function (b) {
      var v = b.getAttribute('data-count');
      var on = v !== 'custom' && parseInt(v, 10) === ui.count;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  function syncPickSeg() {
    document.querySelectorAll('#pickSeg button').forEach(function (b) {
      var on = b.getAttribute('data-pick') === ui.pickMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('#alpSeg button').forEach(function (b) {
      var on = b.getAttribute('data-alp') === ui.alpMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    var hint = $('pickHint');
    if (hint) hint.textContent = ui.pickMode === 'manual'
      ? 'Manual: sirf select kiye hue ' + manualQuestions().length + ' sawal chalenge (' + alpLabel(ui.alpMode) + ') — khaali selection par video nahi banegi.'
      : ui.pickMode === 'shuffle'
        ? 'Shuffle: ' + (ui.includeDraft ? 'verified+draft' : 'sirf verified') + ', ' + alpLabel(ui.alpMode) + ' sawal, unused pehle, order ulta-seedha.'
        : 'Auto: sirf verified, ' + alpLabel(ui.alpMode) + ' sawal, unused pehle' + (ui.includeDraft ? ' (draft bhi shamil hain — toggle on hai).' : '.');
  }
  function updateBackupKeyUI() {
    var has = Gemini.hasBackupKey ? Gemini.hasBackupKey() : Boolean(Gemini.getKey());
    if ($('backupKeyWarn')) $('backupKeyWarn').hidden = !has;
    if ($('removeBackupKeyBtn')) $('removeBackupKeyBtn').hidden = !has;
  }
  function syncAllControls() {
    normalizeUI();
    syncThinkSegs(); syncQprSegs(); syncCountSeg(); syncPickSeg(); syncSwitches();
    document.querySelectorAll('[data-format]').forEach(function (b) {
      var on = b.getAttribute('data-format') === ui.format;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('[data-aspect]').forEach(function (b) {
      var on = b.getAttribute('data-aspect') === ui.aspect;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('[data-fin-aspect]').forEach(function (b) {
      var on = b.getAttribute('data-fin-aspect') === ui.finAspect;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('[data-fin-format]').forEach(function (b) {
      var on = b.getAttribute('data-fin-format') === ui.finFormat;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if ($('includeDraft')) $('includeDraft').checked = ui.includeDraft;
    if ($('channelName')) $('channelName').value = ui.channelName || '';
    if ($('channelTagline')) $('channelTagline').value = ui.tagline || '';
    if ($('videoLang')) $('videoLang').value = ui.lang;
    if ($('photoBgStatus')) {
      $('photoBgStatus').textContent = ui.photoBg
        ? 'Photo background lagaa hua hai (sirf is browser mein, cloud settings mein nahi jata).'
        : 'Photo background nahi hai. Photo sirf is browser mein rehti hai (cloud settings mein nahi jati), zyada se zyada 2 MB.';
    }
    if ($('photoBgRemoveBtn')) $('photoBgRemoveBtn').hidden = !ui.photoBg;
    if ($('questionCount')) $('questionCount').value = ui.count;
    if ($('templateValue')) $('templateValue').textContent = 'Template: ' + ui.template;
    syncDropSummaries();
    updateBackupKeyUI();
  }
  function syncSwitches() {
    [['swSpeakLetter', 'speakLetter'], ['sw2SpeakLetter', 'speakLetter'],
     ['swSpeakNumber', 'speakNumber'], ['sw2SpeakNumber', 'speakNumber'],
     ['swSpeakOptions', 'speakOptions'], ['sw2SpeakOptions', 'speakOptions']].forEach(function (pair) {
      if ($(pair[0])) $(pair[0]).setAttribute('aria-checked', String(ui[pair[1]]));
    });
  }

  /* ---------- Design Studio (approved mock applied 2026-12-24) ----------
     Hang ki wajah: pehle khulte hi 26 templates ki 1080x1920 canvas
     images banti theen aur har rang/style click par saari dobara.
     Ab tiles sirf CSS mini preview hain (template ke rangon se),
     sirf selected template ka aik live preview banta hai, tabs
     Template/Colour/Style/Saved hain aur templates 12-12 ke pages
     mein hain — lambi scrolling khatam. */
  var DESIGN_BGS = ['#122a60', '#0a1c38', '#065f46', '#7c3aed', '#dc2626', '#0f766e', '#b45309', '#f2f4f9', '#f5b301'];
  var OPT_STYLES = ['', '2x2', 'bar', 'pill', 'card', 'tile', 'chip', 'circle', 'diamond', 'list'];
  var TIMER_STYLES = ['', 'ring', 'bar', 'number'];
  var DESIGN_CATS = [['all', 'All'], ['dark', 'Dark'], ['bright', 'Bright'], ['light', 'Light']];

  function stopDesignPlay() {
    if (designPlayTimer) { clearInterval(designPlayTimer); designPlayTimer = null; }
    var btn = $('designPlayBtn');
    if (btn && btn.textContent.indexOf('Stop') >= 0) btn.innerHTML = '▶&nbsp; Play preview';
  }

  function designTemplates() {
    var meta = Render.templateMeta();
    return designCat === 'all' ? meta : meta.filter(function (t) { return t.cat === designCat; });
  }

  function renderDesignStudio() {
    var grid = $('templateGrid');
    if (!grid) return;
    // Tabs
    document.querySelectorAll('[data-design-tab]').forEach(function (b) {
      var on = b.getAttribute('data-design-tab') === designTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    ['template', 'colour', 'style', 'saved'].forEach(function (tab) {
      var panel = $('designPanel-' + tab);
      if (panel) panel.classList.toggle('active', tab === designTab);
    });
    // Category chips with counts (All 26 / Dark 9 / Bright 11 / Light 6)
    var meta = Render.templateMeta();
    var cats = $('designCatChips');
    cats.innerHTML = '';
    DESIGN_CATS.forEach(function (pair) {
      var count = pair[0] === 'all' ? meta.length
        : meta.filter(function (t) { return t.cat === pair[0]; }).length;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'design-cat' + (designCat === pair[0] ? ' active' : '');
      b.textContent = pair[1] + ' ' + count;
      b.setAttribute('aria-pressed', String(designCat === pair[0]));
      b.addEventListener('click', function () {
        designCat = pair[0]; designPage = 0; renderDesignStudio();
      });
      cats.appendChild(b);
    });
    // Template tiles: CSS mini preview only — koi canvas nahi.
    var list = designTemplates();
    var pages = Math.max(1, Math.ceil(list.length / 12));
    if (designPage >= pages) designPage = pages - 1;
    if (designPage < 0) designPage = 0;
    grid.innerHTML = '';
    list.slice(designPage * 12, designPage * 12 + 12).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tpl' + (ui.template === t.name ? ' active' : '');
      b.setAttribute('aria-label', 'Template ' + t.name);
      b.setAttribute('aria-pressed', String(ui.template === t.name));
      b.innerHTML =
        '<span class="mini" style="background:linear-gradient(180deg,' + t.bg + ',' + t.bg2 + ')">' +
          '<span class="mdot" style="background:' + t.accent + '"></span>' +
          '<span class="mcard" style="background:' + t.card + '"></span>' +
          '<span class="mbar"></span><span class="mbar short"></span></span>' +
        '<span class="tname">' + esc(t.name) + '</span>';
      b.addEventListener('click', function () {
        stopDesignPlay();
        ui.template = t.name;
        ui.design.bg = '';
        $('templateValue').textContent = 'Template: ' + t.name;
        saveUI(); renderTemplateList(); updateTop100TitleRow();
        renderDesignStudio(); renderLivePreview();
      });
      grid.appendChild(b);
    });
    // Aakhri page par grid ki shakl waisi hi rahe (12 khane).
    for (var i = grid.children.length; i < 12; i++) {
      grid.appendChild(document.createElement('span'));
    }
    $('designPageLabel').textContent = 'Page ' + (designPage + 1) + ' / ' + pages;
    var dots = $('designPageDots');
    dots.innerHTML = '';
    for (var d = 0; d < pages; d++) {
      var dot = document.createElement('i');
      if (d === designPage) dot.className = 'on';
      dots.appendChild(dot);
    }
    $('designPrevPage').disabled = designPage === 0;
    $('designNextPage').disabled = designPage >= pages - 1;
    // Colour tab: Template ka apna rang pehle, phir swatches.
    var current = meta.filter(function (t) { return t.name === ui.template; })[0] || meta[0];
    var sw = $('swatches');
    sw.innerHTML = '';
    [{ bg: '', label: 'Template', colour: current.bg }]
      .concat(DESIGN_BGS.map(function (bg) { return { bg: bg, label: bg, colour: bg }; }))
      .forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'swatch-wrap' + (ui.design.bg === item.bg ? ' active' : '');
        b.setAttribute('aria-label', 'Background colour ' + item.label);
        b.setAttribute('aria-pressed', String(ui.design.bg === item.bg));
        b.innerHTML = '<span class="swatch" style="background:' + item.colour + '"></span>' +
          '<span>' + esc(item.label) + '</span>';
        b.addEventListener('click', function () {
          stopDesignPlay();
          ui.design.bg = item.bg;
          if (item.bg) $('customColour').value = item.bg;
          saveUI(); renderDesignStudio(); renderLivePreview();
        });
        sw.appendChild(b);
      });
    if (ui.design.bg) $('customColour').value = ui.design.bg;
    // Style tab
    function styleChips(wrapId, values, key, labelFn) {
      var wrap = $(wrapId);
      wrap.innerHTML = '';
      values.forEach(function (v) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (ui.design[key] === v ? ' active' : '');
        b.textContent = labelFn(v);
        b.setAttribute('aria-pressed', String(ui.design[key] === v));
        b.addEventListener('click', function () {
          stopDesignPlay();
          ui.design[key] = v; saveUI(); renderDesignStudio(); renderLivePreview();
        });
        wrap.appendChild(b);
      });
    }
    styleChips('optStyleChips', OPT_STYLES, 'optStyle', designStyleLabel);
    styleChips('timerStyleChips', TIMER_STYLES, 'timerStyle', designTimerLabel);
    var thinkWrap = $('designThinkChips');
    thinkWrap.innerHTML = '';
    [3, 5, 10].forEach(function (sec) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (ui.thinkTime === sec ? ' active' : '');
      b.textContent = sec + ' sec';
      b.setAttribute('aria-pressed', String(ui.thinkTime === sec));
      b.addEventListener('click', function () {
        stopDesignPlay();
        ui.thinkTime = sec;
        saveUI(); syncThinkSegs(); updateQuestionsRow();
        renderDesignStudio(); renderLivePreview();
      });
      thinkWrap.appendChild(b);
    });
    // Saved looks (zyada se zyada 12; purane zyada hon to woh
    // bhi dikhte hain, kuch delete nahi hota).
    var looks = loadJSON(LOOKS_KEY, []);
    var wrap = $('savedLooks');
    wrap.innerHTML = looks.length ? '' : '<p class="empty">Koi saved look nahi — current design save karein.</p>';
    looks.forEach(function (look, i) {
      var lookMeta = meta.filter(function (t) { return t.name === look.template; })[0];
      var row = document.createElement('div');
      row.className = 'look-row';
      row.innerHTML = '<span class="look-dot" style="background:' +
        esc((look.design && look.design.bg) || (lookMeta ? lookMeta.bg : '#122a60')) + '"></span>' +
        '<div class="t"><b>' + esc(look.name) + '</b><span>' + esc(look.template) +
        ' · think ' + look.thinkTime + 's</span></div>';
      var apply = document.createElement('button');
      apply.type = 'button'; apply.className = 'btn small primary'; apply.textContent = 'Apply';
      apply.addEventListener('click', function () {
        stopDesignPlay();
        ui.template = look.template;
        ui.design = look.design || { bg: '', optStyle: '', timerStyle: '' };
        ui.thinkTime = normalizeThinkTime(look.thinkTime);
        $('templateValue').textContent = 'Template: ' + ui.template;
        saveUI(); syncThinkSegs(); renderTemplateList(); updateTop100TitleRow();
        renderDesignStudio(); renderLivePreview(); updateQuestionsRow();
        toast('Look lag gaya: ' + look.name);
      });
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'btn small danger'; del.textContent = '🗑';
      del.setAttribute('aria-label', look.name + ' delete karein');
      del.addEventListener('click', function () {
        var list2 = loadJSON(LOOKS_KEY, []);
        list2.splice(i, 1);
        saveJSON(LOOKS_KEY, list2);
        renderDesignStudio();
        toast('Saved look delete ho gaya: ' + look.name);
      });
      row.appendChild(apply); row.appendChild(del);
      wrap.appendChild(row);
    });
    renderDesignMeta();
  }

  /* ---------- settings ---------- */

  function fillSelects() {
    var vs = $('voiceSelect');
    Gemini.VOICES.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v; o.textContent = v;
      vs.appendChild(o);
    });
    vs.value = Gemini.getVoice();
    var ms = $('modelSelect');
    Gemini.MODELS.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m; o.textContent = m;
      ms.appendChild(o);
    });
    ms.value = Gemini.getModel();
  }

  /* ---------- voice ---------- */

  function narrationSettings() {
    return { speakNumber: ui.speakNumber, speakOptions: ui.speakOptions, speakLetter: ui.speakLetter, lang: ui.lang };
  }

  // Synthesize app-style voice in batches of ui.questionsPerRequest
  // questions per ONE Gemini request (owner orders 2026-12-23/24 —
  // daily quota is about 20 requests, so batching saves quota).
  // 1/2/3/5: har sawal ke teen clips (question / options / answer)
  // alag turns hain, long pauses par wapas kat-te hain. 10 try:
  // har sawal ek combined segment hai (neeche dekhein), fail par
  // proven 5+5 fallback hai. Lambay text wala batch chhota ho
  // jata hai taake generation adhoori na aaye.
  function introText(questions, topic) {
    var channel = channelForContent(questions, topic);
    if (ui.lang === 'ur') {
      return channel + ' mein khush aamdeed! ' + questions.length +
        ' sawal hain. Timer khatam honay se pehle apna jawab chunein. Shuru karte hain.';
    }
    var label = topic && topic !== 'All topics' ? topic.toLowerCase() + ' ' : '';
    return 'Welcome to ' + channel + '! ' + questions.length + ' ' + label +
      'practice questions. Choose your answer before the timer ends. Let\'s begin.';
  }
  function outroText(questions, topic) {
    var channel = channelForContent(questions, topic);
    if (ui.lang === 'ur') {
      return 'Quiz khatam ho gaya. Aap ke kitne jawab sahi hue? ' +
        'Comments mein apna score batayen aur ' + channel + ' ko subscribe karein!';
    }
    return 'That is the end of today\'s quiz. How many did you get right? ' +
      'Tell us your score in the comments, and subscribe for the next ' + channel + '!';
  }
  function introTagline(topic, questions) {
    if ((ui.tagline || '').trim()) return ui.tagline.trim();
    if (topic && topic !== 'All topics' && topic !== 'Quiz') {
      return topic.toUpperCase() + ' \u2022 PRACTICE QUESTIONS';
    }
    return channelForContent(questions, topic) === 'Money Quiz'
      ? 'CREDIT SCORE \u2022 DEBT \u2022 BUDGETING'
      : 'PRACTICE QUESTIONS';
  }

  var VOICE_BATCH_MAX_CHARS = 2100; // 5 sawal wali proven hadd

  function questionParts(questions, qi) {
    var settings = Object.assign({ index: qi }, narrationSettings());
    var parts = [{ kind: 'question', qi: qi, text: N.buildQuestionLine(questions[qi], settings) }];
    var options = N.buildOptionsLine(questions[qi], settings);
    if (options) parts.push({ kind: 'options', qi: qi, text: options });
    parts.push({ kind: 'answer', qi: qi, text: N.buildAnswerLine(questions[qi], settings) });
    return parts;
  }

  function batchSegments(questions, topic, start, end) {
    var segments = [];
    if (start === 0) segments.push({ kind: 'intro', qi: -1, text: introText(questions, topic) });
    for (var qi = start; qi < end; qi++) {
      questionParts(questions, qi).forEach(function (part) { segments.push(part); });
    }
    if (end === questions.length) segments.push({ kind: 'outro', qi: -1, text: outroText(questions, topic) });
    return segments;
  }

  // 10 try: har sawal EK segment (question <long pause> options
  // <long pause> answer), taake 10 sawal + intro/outro worker ki
  // 16-segment hadd ke andar ek hi request mein jayein. Wapas aayi
  // awaz pehle sawal-wise, phir har sawal ke andar unhi long
  // pauses par kaati jati hai. Cut saaf na mile to guess nahi —
  // poora group proven 5+5 route se dobara banta hai.
  function combinedSegments(questions, topic, start, end) {
    var segments = [];
    if (start === 0) segments.push({ kind: 'intro', qi: -1, text: introText(questions, topic) });
    for (var qi = start; qi < end; qi++) {
      var parts = questionParts(questions, qi);
      segments.push({
        kind: 'combined', qi: qi, parts: parts,
        text: parts.map(function (part) { return part.text; }).join(' <long pause> ')
      });
    }
    if (end === questions.length) segments.push({ kind: 'outro', qi: -1, text: outroText(questions, topic) });
    return segments;
  }

  // ElevenLabs: har segment alag request, tartib sawal -> options
  // -> timer -> jawab render timeline se pakki rehti hai (options
  // clip khatam honay par hi timer shuru hota hai). Fail par asal
  // error, khamosh hisse silentSegments mein — caller video rok
  // deta hai. Gemini par chup chaap switch kabhi nahi.
  function makeAudioEleven(questions, topic, audioCtx, onStep) {
    var perQuestion = questions.map(function () {
      return { question: null, options: null, answer: null };
    });
    var intro = null;
    var outro = null;
    var requestCount = 0;
    var characters = 0;
    var voiceErrors = [];
    var silentSegments = [];
    if (!ui.elevenVoiceId) {
      return Promise.reject(new Error(
        'ElevenLabs voice nahi chuni — New Video ke Voice hisse mein Voice list lao daba kar voice select karein.'));
    }
    var groups = [];
    for (var start = 0; start < questions.length; start += 5) {
      var end = Math.min(start + 5, questions.length);
      groups.push({ start: start, end: end, segments: batchSegments(questions, topic, start, end) });
    }
    var chain = Promise.resolve();
    groups.forEach(function (group) {
      chain = chain.then(function () {
        if (currentCancelFlag && currentCancelFlag.cancelled) {
          throw new Error('Render cancel ho gaya — voice requests rok di gayin.');
        }
        if (onStep) onStep(group.start, questions.length,
          'ElevenLabs awaz ban rahi hai, sawal ' + (group.start + 1) + '–' + group.end +
          ' of ' + questions.length + '…');
        return Gemini.synthesizeElevenSegments(
          group.segments.map(function (seg) { return seg.text; }), audioCtx,
          { voiceId: ui.elevenVoiceId, modelId: ui.elevenModel })
          .then(function (clips) {
            requestCount += clips.requestCount || 0;
            characters += clips.characters || 0;
            (clips.errors || []).forEach(function (e) { voiceErrors.push(e); });
            (clips.silentSegments || []).forEach(function (segIdx) {
              var seg = group.segments[segIdx];
              silentSegments.push(seg ? (seg.kind + ' Q' + (seg.qi + 1)) : segIdx);
            });
            clips.forEach(function (clip, i) {
              var seg = group.segments[i];
              if (!seg) return;
              if (seg.kind === 'intro') intro = clip;
              else if (seg.kind === 'outro') outro = clip;
              else perQuestion[seg.qi][seg.kind] = clip;
            });
          });
      });
    });
    return chain.then(function () {
      return {
        intro: intro, outro: outro, perQuestion: perQuestion,
        requestCount: requestCount, characters: characters,
        errors: voiceErrors, silentSegments: silentSegments
      };
    });
  }

  function makeAudio(questions, topic, audioCtx, onStep) {
    if (ui.voiceProvider === 'elevenlabs') {
      return makeAudioEleven(questions, topic, audioCtx, onStep);
    }
    var perQuestion = questions.map(function () {
      return { question: null, options: null, answer: null };
    });
    var intro = null;
    var outro = null;
    var requestCount = 0;
    var voiceErrors = [];
    var silentSegments = [];
    if (!Gemini.hasVoice()) {
      return Promise.resolve({
        intro: intro, outro: outro, perQuestion: perQuestion, requestCount: 0,
        errors: [], silentSegments: []
      });
    }
    var perRequest = normalizeQuestionsPerRequest(ui.questionsPerRequest);

    function segmentsChars(segments) {
      return segments.reduce(function (sum, seg) { return sum + seg.text.length; }, 0);
    }
    function planGroups() {
      var groups = [];
      var start = 0;
      while (start < questions.length) {
        var end = Math.min(start + perRequest, questions.length);
        var combined = perRequest > 5;
        var segments = combined
          ? combinedSegments(questions, topic, start, end)
          : batchSegments(questions, topic, start, end);
        // 10 try: worker hadd 4200 chars / segment 1200 — safety
        // margin ke sath group chhota kar lo, warna planner khud
        // do requests bana dega aur "10 = 1" jhoota ho jayega.
        var maxChars = combined ? 4000
          : Math.max(900, Math.min(VOICE_BATCH_MAX_CHARS, perRequest * 420));
        while (end - start > 1 &&
            (segmentsChars(segments) > maxChars ||
             (combined && segments.some(function (seg) { return seg.text.length > 1150; })))) {
          end--;
          segments = combined
            ? combinedSegments(questions, topic, start, end)
            : batchSegments(questions, topic, start, end);
        }
        if (combined && segments.some(function (seg) { return seg.text.length > 1150; })) {
          // Ek hi sawal itna lamba hai ke combined segment hadd se
          // bahir hai — is group ko proven alag-alag route do.
          combined = false;
          segments = batchSegments(questions, topic, start, end);
        }
        groups.push({ start: start, end: end, segments: segments, combined: combined });
        start = end;
      }
      return groups;
    }

    function assignClips(group, clips) {
      clips.forEach(function (clip, i) {
        var seg = group.segments[i];
        if (!seg) return;
        if (seg.kind === 'intro') intro = clip;
        else if (seg.kind === 'outro') outro = clip;
        else if (seg.kind === 'combined') {
          var partClips = Gemini.splitBatchBuffer(
            clip, seg.parts.map(function (part) { return part.text; }), audioCtx);
          seg.parts.forEach(function (part, pi) {
            perQuestion[part.qi][part.kind] = partClips[pi];
          });
        } else perQuestion[seg.qi][seg.kind] = clip;
      });
    }

    function isQuotaFailure(err) {
      if (!err) return false;
      if (err.status === 429 || err.upstreamStatus === 429) return true;
      return /quota|rate.?limit|resource.?exhausted|too many requests/i
        .test(String(err.message || ''));
    }

    function runGroup(group, allowFallback) {
      if (currentCancelFlag && currentCancelFlag.cancelled) {
        throw new Error('Render cancel ho gaya — voice requests rok di gayin.');
      }
      if (onStep) onStep(group.start, questions.length,
        'Making voice for questions ' + (group.start + 1) + '–' + group.end +
        ' of ' + questions.length + ' (1 Gemini request' +
        (group.combined ? ', 10 try' : '') + ')…');
      group.segments.forEach(function (seg) {
        var problems = N.validateSpoken(seg.text.replace(/<long pause>/g, ' '));
        if (problems.length) console.warn('NarrationGuard:', problems.join('; '), '—', seg.text);
      });
      return Gemini.synthesizeBatchSegments(
        group.segments.map(function (seg) { return seg.text; }), audioCtx,
        voiceSlotFor(topic, questions))
        .then(function (clips) {
          requestCount += clips.requestCount || 1;
          if (group.combined &&
              ((clips.errors && clips.errors.length) ||
               (clips.silentSegments && clips.silentSegments.length))) {
            var err = (clips.errors && clips.errors[0]) ||
              new Error('10-per-request batch adhoora aaya.');
            err._qprAttempts = 0; // requestCount oopar jud chuka hai
            throw err;
          }
          (clips.errors || []).forEach(function (e) { voiceErrors.push(e); });
          (clips.silentSegments || []).forEach(function (segIdx) {
            var seg = group.segments[segIdx];
            silentSegments.push(seg ? (seg.kind + ' Q' + (seg.qi + 1)) : segIdx);
          });
          try { assignClips(group, clips); }
          catch (splitErr) { splitErr._qprAttempts = 0; throw splitErr; }
        })
        .catch(function (err) {
          if (err && err._qprAttempts == null) requestCount += err.attempts || 1;
          if (group.combined && allowFallback && !isQuotaFailure(err) &&
              !(currentCancelFlag && currentCancelFlag.cancelled)) {
            // 10 try fail (split saaf nahi / batch fail): awaz
            // khamosh chhorne ke bajaye proven 5+5 route. Quota
            // fail par fallback nahi — wohi jawab phir milega.
            console.warn('10-per-request try failed for questions ' +
              (group.start + 1) + '–' + group.end + ', 5+5 fallback:', err);
            if (onStep) onStep(group.start, questions.length,
              '10 sawal ek request mein saaf nahi bane — 5+5 se dobara bana raha hoon…');
            var chain = Promise.resolve();
            for (var s = group.start; s < group.end; s += 5) {
              (function (subStart) {
                var subEnd = Math.min(subStart + 5, group.end);
                chain = chain.then(function () {
                  return runGroup({
                    start: subStart, end: subEnd, combined: false,
                    segments: batchSegments(questions, topic, subStart, subEnd)
                  }, false);
                });
              })(s);
            }
            return chain;
          }
          voiceErrors.push(err);
          console.warn('Voice batch failed for questions ' +
            (group.start + 1) + '–' + group.end + ':', err);
        });
    }

    var chain = Promise.resolve();
    planGroups().forEach(function (group) {
      chain = chain.then(function () { return runGroup(group, true); });
    });
    return chain.then(function () {
      return {
        intro: intro, outro: outro,
        perQuestion: perQuestion, requestCount: requestCount,
        errors: voiceErrors, silentSegments: silentSegments
      };
    });
  }

  function showResult(result, questions, voiceRequests, snapshot, voiceCharacters) {
    // Defensive guard (render.js already rejects empty blobs): never show
    // a player + download button for a 0-byte file.
    if (!result.blob || !result.blob.size) {
      setProgress(0, 'Render failed: the browser recorded an empty (0-byte) video file. Try Chrome on Android or desktop Chrome.');
      return;
    }
    var url = URL.createObjectURL(result.blob);
    var video = $('videoPreview');
    video.src = url;
    video.hidden = false;
    var dl = $('downloadBtn');
    dl.href = url;
    dl.download = 'one-studio-video-' + questions.length + 'q.' + (result.format || 'webm');
    dl.hidden = false;
    var mb = (result.blob.size / 1048576).toFixed(2);
    var voiceNote = ui.voiceProvider === 'elevenlabs'
      ? 'voice: ElevenLabs ' + ui.elevenModel + ' · ' + (ui.elevenVoiceName || ui.elevenVoiceId) +
        ' (' + (voiceRequests || 0) + ' requests, ' + (voiceCharacters || 0).toLocaleString() + ' characters lage)'
      : Gemini.hasVoice()
        ? 'voice: Gemini TTS (' + (voiceRequests || 0) + ' request' + (voiceRequests === 1 ? '' : 's') + ', up to ' + ui.questionsPerRequest + ' questions per request)'
        : 'voice: silent (no password set)';
    var diagLine = 'Recorder: ' + (result.recorderMimeType || result.mimeType) +
      ' · ' + (result.chunks || 0) + ' chunks' +
      (result.bytesPerSecond ? ' · ' + (result.bytesPerSecond / 1024).toFixed(0) + ' KB/s' : '') +
      ' · audio: ' + (result.audioTrack || 'silent') +
      ' · clock: ' + (result.clock || 'audio') +
      (result.finalizedBy && result.finalizedBy !== 'onstop' ? ' · finalized by ' + result.finalizedBy + ' (onstop did not fire)' : '');
    var dimsText = ui.aspect === '16:9' ? '1920×1080' : '1080×1920';
    $('renderMeta').textContent =
      'Format: ' + (result.format || 'webm').toUpperCase() + ' (' + result.mimeType + ') · ' + dimsText + ' · ' + questions.length + ' question' + (questions.length === 1 ? '' : 's') +
      '\nVideo length: ' + (result.durationMs / 1000).toFixed(1) + 's · rendered in ' + (result.renderMs / 1000).toFixed(1) + 's · file: ' + mb + ' MB' +
      '\n' + voiceNote + ' · template: ' + ui.template + ' · format: ' + ui.format +
      ' · think time: ' + ui.thinkTime + 's' +
      '\n' + diagLine +
      (result.format === 'mp4'
        ? '\nOffline render: voice and picture are locked to one timeline — no drift.'
        : '\nRealtime fallback render (this browser has no offline encoder).');
    setProgress(1, 'Done — play the preview, then download.');
    var resultMeta = setMetaFromQuestions(questions);
    var resultTopic = videoTopicFor(questions);
    var entry = Object.assign({}, snapshot || {}, {
      kind: 'quiz',
      title: resultTopic + ' — ' + questions.length + ' Questions',
      topic: resultTopic,
      count: questions.length,
      template: ui.template,
      design: JSON.parse(JSON.stringify(ui.design)),
      format: ui.format, aspect: ui.aspect, thinkTime: ui.thinkTime,
      questionsPerRequest: ui.questionsPerRequest,
      voiceProvider: ui.voiceProvider, elevenModel: ui.elevenModel,
      elevenVoiceId: ui.elevenVoiceId, elevenVoiceName: ui.elevenVoiceName,
      pickMode: ui.pickMode, includeDraft: ui.includeDraft, alpMode: ui.alpMode,
      classLevel: resultMeta.classLevel, subject: resultMeta.subject, chapter: resultMeta.chapter,
      channelName: channelForContent(questions, resultTopic), tagline: ui.tagline, lang: ui.lang,
      speakLetter: ui.speakLetter, speakNumber: ui.speakNumber,
      speakOptions: ui.speakOptions, top100Title: ui.top100Title,
      questions: JSON.parse(JSON.stringify(questions)),
      durationSec: result.durationMs / 1000,
      date: new Date().toLocaleDateString(),
      filename: dl.download, mime: result.mimeType, size: result.blob.size,
      voiceRequests: voiceRequests || 0,
      session: true, blobStored: false
    });
    entry.yt = youtubePackFor(entry);
    addVideoHistory(entry);
    lastSessionVideoId = entry.id;
    showYoutubePack(entry);
    putVideoBlob(entry.id, result.blob, entry.filename).then(function () {
      updateVideoHistory(entry.id, { blobStored: true });
    }).catch(function (err) {
      toast('Video My Videos mein save nahi hui (browser storage): ' + err.message +
        ' — abhi Download kar lein.');
    });
    return entry;
  }

  function runRender(questions, label) {
    if (renderRunning) { toast('Ek video pehle se ban rahi hai — khatam honay dein ya cancel karein.'); return Promise.resolve(null); }
    if (!questions.length) {
      toast('No questions — load the sample set or import a CSV first.');
      return Promise.resolve(null);
    }
    renderRunning = true;
    $('makeVideoBtn').disabled = true;
    $('previewBtn').disabled = true;
    if ($('cancelRenderBtn')) $('cancelRenderBtn').hidden = false;
    currentCancelFlag = { cancelled: false };
    $('downloadBtn').hidden = true;
    $('videoPreview').hidden = true;
    $('renderMeta').textContent = '';
    var audioCtx = null;
    var audio = null;
    var introAudio = null;
    var outroAudio = null;
    var voiceFailed = 0;
    var voiceRequests = 0;
    var voiceCharacters = 0;
    var silentSegments = [];
    var voiceErrors = [];
    var topic = videoTopicFor(questions);
    // Read the pick straight from Settings at render time, so the
    // countdown in the video can never differ from what is shown.
    ui.thinkTime = normalizeThinkTime($('thinkTime').value);
    $('thinkTime').value = ui.thinkTime;
    saveUI();
    setProgress(0, label + ' — preparing…');
    var prep = Promise.resolve();
    if (Gemini.hasVoice() || ui.voiceProvider === 'elevenlabs') {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      prep = makeAudio(questions, topic, audioCtx, function (qi, total, msg) {
        setProgress((qi / total) * 0.3, msg);
      }).then(function (a) {
        audio = a.perQuestion;
        introAudio = a.intro;
        outroAudio = a.outro;
        voiceRequests = a.requestCount || 0;
        voiceCharacters = a.characters || 0;
        silentSegments = a.silentSegments || [];
        voiceErrors = a.errors || [];
        voiceFailed = a.perQuestion.filter(function (x) {
          return !x.question && !x.options && !x.answer;
        }).length;
      });
    }
    return prep.then(function () {
      // Owner order 2026-12-24: awaz adhoori ho to video NAHI
      // banegi. Pehle khamosh segments ke sath video ban jati thi
      // (31 mein 15 khamosh). Ab chhoti batch retry ke baad bhi
      // jo hisa na bane, yahin ruk kar asal error dikhta hai.
      // Jo awaz ban chuki hai woh cache mein hai — dobara Make
      // Video par sirf khamosh hisse baneinge, quota zaya nahi.
      if ((Gemini.hasVoice() || ui.voiceProvider === 'elevenlabs') &&
          (silentSegments.length || voiceFailed)) {
        var firstErr = voiceErrors.length
          ? String(voiceErrors[0].message || voiceErrors[0])
          : 'awaz ke kuch hisse nahi bane';
        var err = new Error('Awaz adhoori hai — video nahi banai. ' +
          silentSegments.length + ' hisse khamosh reh gaye' +
          (silentSegments.length
            ? ' (' + silentSegments.slice(0, 8).join(', ') +
              (silentSegments.length > 8 ? '…' : '') + ')'
            : '') +
          '. Asal error: ' + firstErr +
          ' — jo awaz ban chuki hai woh yaad hai, dobara Make Video dabane par sirf khamosh hisse baneinge.');
        err.voiceIncomplete = true;
        throw err;
      }
      return Render.renderVideo(Object.assign(renderOptsBase(questions, topic), {
        questions: questions,
        topic: topic,
        introAudio: introAudio,
        outroAudio: outroAudio,
        introTagline: introTagline(topic, questions),
        tagline: (ui.tagline || '').trim() || introTagline(topic, questions),
        title: ui.top100Title,
        templateName: ui.template,
        design: ui.design,
        thinkTime: ui.thinkTime,
        narrationSettings: narrationSettings(),
        audio: audio,
        cancelFlag: currentCancelFlag,
        onProgress: function (frac, status) { setProgress(0.3 + frac * 0.7, status); }
      }));
    }).then(function (result) {
      if (!result || !result.blob || !result.blob.size) {
        showResult(result || {}, questions, voiceRequests);
        return result;
      }
      showResult(result, questions, voiceRequests, null, voiceCharacters);
      var voiceOk = !Gemini.hasVoice() || (!voiceFailed && !silentSegments.length);
      var marked = voiceOk && Bank.markUsed ? Bank.markUsed(questions) : 0;
      if (!voiceOk) toast('Voice adhoori hai — sawal Used mark NAHI hue, dobara video bana sakte hain.');
      if (marked) renderBank();
      if (silentSegments.length) {
        toast('Video ready — ' + silentSegments.length + ' voice segment(s) khamosh hain: ' +
          silentSegments.slice(0, 5).join(', '));
      } else if (voiceFailed) toast('Voice failed for ' + voiceFailed + ' question(s) — those parts are silent.');
      else toast('Video ready.');
      return result;
    }).catch(function (err) {
      if (err && (err.cancelled || /cancel/i.test(err.message || ''))) {
        setProgress(0, 'Render cancel ho gaya — koi video save nahi hui, sawal used bhi nahi hue.');
        toast('Render cancel ho gaya.');
      } else if (err && err.voiceIncomplete) {
        setProgress(0, err.message);
        toast('Awaz adhoori hai — video nahi banai. Error neeche likha hai.');
        console.error(err);
      } else {
        setProgress(0, 'Render failed: ' + err.message);
        console.error(err);
      }
      return null;
    }).finally(function () {
      renderRunning = false;
      $('makeVideoBtn').disabled = false;
      $('previewBtn').disabled = false;
      if ($('cancelRenderBtn')) $('cancelRenderBtn').hidden = true;
      currentCancelFlag = null;
      if (audioCtx) audioCtx.close().catch(function () { /* ignore */ });
    });
  }

  /* ---------- finance (Number Questions) ---------- */

  var Fin = window.OneStudioFinance;

  var finState = Fin.loadState();

  function finActiveItems() {
    var parsed = Fin.parseItems(finState.lang === 'en' ? finState.textEn : finState.textUr);
    return parsed;
  }

  function finSaveState() {
    finState.channel = $('finChannel').value;
    finState.textUr = $('finItemsUr').value;
    finState.textEn = $('finItemsEn').value;
    Fin.saveState(finState);
    if (!applyingCloudSettings) {
      touchSettingsStamp();
      scheduleCloudSync();
    }
  }

  function finUpdateCount() {
    var parsed = finActiveItems();
    var label = finState.lang === 'en' ? 'English set' : 'Urdu set';
    $('finCount').textContent = parsed.items.length + ' item' + (parsed.items.length === 1 ? '' : 's') +
      ' · ' + label +
      (parsed.items.length < Fin.MIN_ITEMS ? ' — a video needs ' + Fin.MIN_ITEMS + '–' + Fin.MAX_ITEMS + ' items' : '') +
      (parsed.errors.length ? ' · ' + parsed.errors[0] : '');
    updateFinPayload();
  }

  // Dispatch payload for the GitHub Actions voiced render: the exact
  // JSON the owner/Cooper pastes into the workflow_dispatch inputs.
  // The key is NEVER in here — the workflow reads GEMINI_API_KEY from
  // the repo secret at run time.
  function buildFinPayload() {
    var ur = Fin.parseItems(finState.textUr).items;
    var en = Fin.parseItems(finState.textEn).items;
    return {
      version: 1,
      channel: channelForContent(null, 'Finance', finState.channel),
      language: finState.lang,
      itemsUr: ur,
      itemsEn: en
    };
  }

  function updateFinPayload() {
    var el = $('finPayload');
    if (!el) return;
    var ur = Fin.parseItems(finState.textUr).items;
    var en = Fin.parseItems(finState.textEn).items;
    if (!ur.length && !en.length) { el.value = ''; return; }
    el.value = JSON.stringify(buildFinPayload());
  }

  // Synthesize finance voice for each item: question, then answer+reason.
  // Automation hook (GitHub Actions voiced render): when the page is
  // driven headlessly, window.__financeAudio holds pre-made WAVs
  // (base64) made with the repo secret — those are decoded instead of
  // calling Gemini from the browser, so no key ever enters the page.
  function makeFinanceAudio(items, lang, audioCtx, onStep) {
    var injected = window.__financeAudio;
    if (Array.isArray(injected) && injected.length) {
      var results = [];
      var chain = Promise.resolve();
      items.forEach(function (item, ii) {
        chain = chain.then(function () {
          if (!injected[ii]) { results.push({ question: null, answer: null }); return; }
          var decode = function (b64) {
            if (!b64) return Promise.resolve(null);
            var binary = atob(b64);
            var bytes = new Uint8Array(binary.length);
            for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            return audioCtx.decodeAudioData(bytes.buffer.slice(0));
          };
          return Promise.all([decode(injected[ii].question), decode(injected[ii].answer)])
            .then(function (bufs) { results.push({ question: bufs[0], answer: bufs[1] }); })
            .catch(function () { results.push({ question: null, answer: null }); });
        });
      });
      return chain.then(function () {
        return { results: results, requestCount: 0, errors: [], silentItems: [] };
      });
    }
    if (!Gemini.hasVoice()) {
      return Promise.resolve({
        results: items.map(function () { return { question: null, answer: null }; }),
        requestCount: 0, errors: [], silentItems: []
      });
    }
    if (onStep) onStep(0, items.length,
      'Finance voice batch ban rahi hai (' + items.length + ' items, batch requests)…');
    var finSlot = lang === 'ur'
      ? { slot: 'urdu', fallbackSlot: 'urdu' }
      : { slot: 'personal-finance', fallbackSlot: 'english' };
    return Gemini.financeVoiceBatch(items, lang, Object.assign({}, finSlot, {
      audioCtx: audioCtx,
      itemsPerRequest: ui.questionsPerRequest,
      speechFor: function (item, i) {
        return {
          question: Fin.questionSpeech(item, lang, i),
          answer: Fin.answerSpeech(item, lang)
        };
      }
    })).then(function (r) {
      return {
        results: r.results || [],
        requestCount: r.requestCount || 0,
        errors: r.errors || [],
        silentItems: r.silentItems || []
      };
    }).catch(function (err) {
      console.warn('Finance batch voice failed:', err);
      return {
        results: items.map(function () { return { question: null, answer: null }; }),
        requestCount: err.attempts || 0, errors: [err],
        silentItems: items.map(function (_, i) { return i; })
      };
    });
  }

  function finSetProgress(frac, text) {
    $('finRenderBox').hidden = false;
    var pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    $('finRenderBar').style.width = pct + '%';
    if ($('finRenderProgress')) $('finRenderProgress').setAttribute('aria-valuenow', String(pct));
    $('finRenderStatus').textContent = text;
  }

  function showFinanceResult(result, items, voiceRequests) {
    if (!result.blob || !result.blob.size) {
      finSetProgress(0, 'Render failed: the browser recorded an empty (0-byte) video file. Try Chrome on Android or desktop Chrome.');
      return;
    }
    var url = URL.createObjectURL(result.blob);
    var video = $('finVideoPreview');
    video.src = url;
    video.hidden = false;
    var dl = $('finDownloadBtn');
    dl.href = url;
    dl.download = 'finance-video-' + items.length + 'q.' + (result.format || 'webm');
    dl.hidden = false;
    var mb = (result.blob.size / 1048576).toFixed(2);
    var voiceNote = Gemini.hasVoice()
      ? 'voice: Gemini batch TTS (' + (voiceRequests || 0) + ' request' + (voiceRequests === 1 ? '' : 's') + ')'
      : 'voice: silent (no password set)';
    var diagLine = 'Recorder: ' + (result.recorderMimeType || result.mimeType) +
      ' · ' + (result.chunks || 0) + ' chunks' +
      (result.bytesPerSecond ? ' · ' + (result.bytesPerSecond / 1024).toFixed(0) + ' KB/s' : '') +
      ' · audio: ' + (result.audioTrack || 'silent') +
      ' · clock: ' + (result.clock || 'audio') +
      (result.finalizedBy && result.finalizedBy !== 'onstop' ? ' · finalized by ' + result.finalizedBy + ' (onstop did not fire)' : '');
    $('finRenderMeta').textContent =
      'Format: ' + (result.format || 'webm').toUpperCase() + ' (' + result.mimeType + ') · ' +
      (ui.finAspect === '16:9' ? '1920×1080' : '1080×1920') + ' · ' + ui.finFormat + ' · ' +
      items.length + ' number' + (items.length === 1 ? '' : 's') +
      ' · language: ' + (finState.lang === 'en' ? 'English' : 'Urdu') +
      '\nVideo length: ' + (result.durationMs / 1000).toFixed(1) + 's · rendered in ' + (result.renderMs / 1000).toFixed(1) + 's · file: ' + mb + ' MB' +
      '\n' + voiceNote + ' · template: Finance (navy #0a2346 / gold #f0b428)' +
      '\n' + diagLine;
    finSetProgress(1, 'Done — play the preview, then download.');
    var entry = {
      kind: 'finance',
      title: 'Finance Number Questions — ' + items.length,
      topic: 'Finance', count: items.length, template: 'Finance',
      items: JSON.parse(JSON.stringify(items)),
      lang: finState.lang,
      channel: channelForContent(null, 'Finance', finState.channel),
      channelName: channelForContent(null, 'Finance', finState.channel),
      tagline: ui.tagline, format: ui.finFormat, aspect: ui.finAspect,
      durationSec: result.durationMs / 1000,
      date: new Date().toLocaleDateString(),
      filename: dl.download, mime: result.mimeType, size: result.blob.size,
      voiceRequests: voiceRequests || 0,
      session: true, blobStored: false
    };
    entry.yt = youtubePackFor(entry);
    addVideoHistory(entry);
    showYoutubePack(entry);
    putVideoBlob(entry.id, result.blob, entry.filename).then(function () {
      updateVideoHistory(entry.id, { blobStored: true });
    }).catch(function (err) {
      toast('Finance video My Videos mein save nahi hui (browser storage): ' +
        err.message + ' — abhi Download kar lein.');
    });
    // Automation hook: the GitHub Actions voiced render reads the
    // finished blob from here instead of a download click.
    window.__financeBlob = result.blob;
    window.__financeRenderDone = {
      ok: true,
      items: items.length,
      lang: finState.lang,
      bytes: result.blob.size,
      durationMs: result.durationMs,
      finalizedBy: result.finalizedBy || 'onstop'
    };
  }

  function runFinanceRender(items, label) {
    if (renderRunning) { toast('Ek video pehle se ban rahi hai — khatam honay dein ya cancel karein.'); return Promise.resolve(null); }
    if (!items.length) {
      toast('No finance items — type 8–20 lines first.');
      return Promise.resolve(null);
    }
    renderRunning = true;
    $('finMakeBtn').disabled = true;
    $('finPreviewBtn').disabled = true;
    if ($('finCancelBtn')) $('finCancelBtn').hidden = false;
    currentCancelFlag = { cancelled: false };
    $('finDownloadBtn').hidden = true;
    $('finVideoPreview').hidden = true;
    $('finRenderMeta').textContent = '';
    window.__financeRenderDone = null;
    window.__financeBlob = null;
    var audioCtx = null;
    var audio = null;
    var voiceFailed = 0;
    var voiceRequests = 0;
    var silentItems = [];
    var finVoiceErrors = [];
    finSetProgress(0, label + ' — preparing…');
    var prep = Promise.resolve();
    if (Gemini.hasVoice() || Array.isArray(window.__financeAudio)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      prep = makeFinanceAudio(items, finState.lang, audioCtx, function (ii, total, msg) {
        finSetProgress((ii / total) * 0.3, msg);
      }).then(function (a) {
        audio = a.results || a;
        voiceRequests = a.requestCount || 0;
        silentItems = a.silentItems || [];
        finVoiceErrors = a.errors || [];
        voiceFailed = audio.filter(function (x) { return !x.question && !x.answer; }).length;
      });
    }
    return prep.then(function () {
      // Awaz adhoori ho to finance video bhi nahi banegi
      // (owner order 2026-12-24, quiz wali hi baat).
      if ((Gemini.hasVoice() || Array.isArray(window.__financeAudio)) &&
          (silentItems.length || voiceFailed)) {
        var firstErr = finVoiceErrors.length
          ? String(finVoiceErrors[0].message || finVoiceErrors[0])
          : 'awaz ke kuch hisse nahi bane';
        var err = new Error('Awaz adhoori hai — video nahi banai. Item ' +
          silentItems.map(function (i) { return i + 1; }).join(', ') +
          ' khamosh reh gaye. Asal error: ' + firstErr +
          ' — jo awaz ban chuki hai woh yaad hai, dobara dabane par sirf khamosh hisse baneinge.');
        err.voiceIncomplete = true;
        throw err;
      }
      return Render.renderFinanceVideo({
        items: items,
        lang: finState.lang,
        channel: channelForContent(null, 'Finance', finState.channel),
        channelName: channelForContent(null, 'Finance', finState.channel),
        tagline: ui.tagline || '',
        format: ui.finFormat,
        aspect: ui.finAspect,
        photoBg: ui.photoBg || '',
        optionStyle: ui.design.optStyle || '',
        timerStyle: ui.design.timerStyle || '',
        audio: audio,
        cancelFlag: currentCancelFlag,
        onProgress: function (frac, status) { finSetProgress(0.3 + frac * 0.7, status); }
      });
    }).then(function (result) {
      showFinanceResult(result, items, voiceRequests);
      if (silentItems.length) {
        toast('Finance video ready — item ' +
          silentItems.map(function (i) { return i + 1; }).join(', ') + ' khamosh hai.');
      } else if (voiceFailed) toast('Voice failed for ' + voiceFailed + ' item(s) — those parts are silent.');
      else toast('Finance video ready.');
      return result;
    }).catch(function (err) {
      if (err && (err.cancelled || /cancel/i.test(err.message || ''))) {
        finSetProgress(0, 'Render cancel ho gaya — koi video save nahi hui.');
        window.__financeRenderDone = { ok: false, error: 'cancelled' };
        toast('Render cancel ho gaya.');
      } else if (err && err.voiceIncomplete) {
        finSetProgress(0, err.message);
        toast('Awaz adhoori hai — video nahi banai. Error neeche likha hai.');
        window.__financeRenderDone = { ok: false, error: err.message };
        console.error(err);
      } else {
        finSetProgress(0, 'Render failed: ' + err.message);
        window.__financeRenderDone = { ok: false, error: err.message };
        console.error(err);
      }
      return null;
    }).finally(function () {
      renderRunning = false;
      $('finMakeBtn').disabled = false;
      $('finPreviewBtn').disabled = false;
      if ($('finCancelBtn')) $('finCancelBtn').hidden = true;
      currentCancelFlag = null;
      if (audioCtx) audioCtx.close().catch(function () { /* ignore */ });
    });
  }

  function initShell() {
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () { showView(b.getAttribute('data-nav')); });
    });
    $('moreBtn').addEventListener('click', function () {
      var sheet = $('moreSheet');
      var open = sheet.hidden;
      sheet.hidden = !open;
      $('sheetBackdrop').hidden = !open;
      $('moreBtn').setAttribute('aria-expanded', String(open));
    });
    $('sheetBackdrop').addEventListener('click', function () {
      if ($('subjectSheet')) $('subjectSheet').hidden = true;
      $('moreSheet').hidden = true;
      $('sheetBackdrop').hidden = true;
      $('moreBtn').setAttribute('aria-expanded', 'false');
    });
    document.querySelectorAll('#thinkSeg button, #thinkSeg2 button').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.thinkTime = normalizeThinkTime(b.getAttribute('data-think'));
        saveUI(); syncThinkSegs(); updateQuestionsRow();
      });
    });
    document.querySelectorAll('#countSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-count');
        if (v === 'custom') {
          closePickers('questionsPicker');
          $('questionsPicker').hidden = false;
          syncPickerExpanded();
          $('questionCount').focus();
          return;
        }
        ui.count = parseInt(v, 10);
        if (ui.aspect !== '16:9' && ui.count > 10) {
          ui.count = 10;
          toast('Shorts 9:16 mein zyada se zyada 10 sawal — count 10 kar diya. Zyada ke liye Long 16:9 chunein.');
        }
        $('questionCount').value = ui.count;
        exactQuestions = null;
        if (ui.pickMode === 'manual') ui.pickMode = 'auto';
        saveUI(); syncCountSeg(); syncPickSeg(); updateQuestionsRow(); renderQuestionList();
      });
    });
    document.querySelectorAll('#pickSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.pickMode = b.getAttribute('data-pick');
        if (ui.pickMode !== 'manual') exactQuestions = null;
        if (ui.pickMode === 'manual' && !manualQuestions().length) {
          toast('Manual pick khaali hai — pehle Bank mein sawal select karein.');
        }
        saveUI(); syncPickSeg(); updateQuestionsRow(); renderQuestionList();
      });
    });
    $('previewNextBtn').addEventListener('click', function () {
      previewIndex++;
      renderLivePreview();
    });
    $('previewPlayBtn').addEventListener('click', function () { $('previewBtn').click(); });
    // Design tabs / pager / custom colour (mock applied 2026-12-24)
    document.querySelectorAll('[data-design-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        designTab = b.getAttribute('data-design-tab');
        renderDesignStudio();
      });
    });
    $('designPrevPage').addEventListener('click', function () {
      if (designPage > 0) { designPage--; renderDesignStudio(); }
    });
    $('designNextPage').addEventListener('click', function () {
      designPage++; renderDesignStudio();
    });
    var customColourTimer = null;
    $('customColour').addEventListener('input', function (ev) {
      stopDesignPlay();
      ui.design.bg = ev.target.value;
      saveUI(); renderDesignMeta();
      clearTimeout(customColourTimer);
      customColourTimer = setTimeout(function () {
        renderDesignStudio(); renderLivePreview();
      }, 160);
    });
    // Play preview yahin Design Studio mein: countdown phir sahi
    // jawab green — har second sirf aik frame banta hai.
    $('designPlayBtn').addEventListener('click', function () {
      if (designPlayTimer) { stopDesignPlay(); renderLivePreview(); return; }
      var picked = pickedQuestions();
      var q = picked[previewIndex % Math.max(1, picked.length)] || Bank.all[0];
      if (!q) { toast('Pehle bank mein sawal dalen.'); return; }
      var topic = videoTopicFor(picked.length ? picked : (q ? [q] : []));
      var img = $('designPreview');
      var btn = $('designPlayBtn');
      var left = ui.thinkTime;
      function frame(phase, countdownLeft) {
        try {
          img.src = Render.previewFrameDataURL(q, ui.template, topic,
            ui.thinkTime, ui.design, phase, countdownLeft, renderOptsBase(picked, topic));
        } catch (e) { /* preview is best-effort */ }
      }
      btn.innerHTML = '■&nbsp; Stop';
      frame('countdown', left);
      designPlayTimer = setInterval(function () {
        left--;
        if (left > 0) { frame('countdown', left); return; }
        stopDesignPlay();
        frame('answer', 0);
        btn.innerHTML = '↻&nbsp; Play again';
        toast('Sahi jawab: ' + q.correct + ' ✓');
      }, 1000);
    });
    $('useInNewBtn').addEventListener('click', function () {
      showView('new');
      toast('Design New Video mein lag gaya: ' + ui.template);
    });
    $('saveLookBtn').addEventListener('click', function () {
      var name = $('lookName').value.trim();
      if (!name) { toast('Pehle look ka naam likhein.'); $('lookName').focus(); return; }
      var looks = loadJSON(LOOKS_KEY, []);
      if (looks.length >= 12) {
        toast('Zyada se zyada 12 looks — pehle aik delete karein.');
        return;
      }
      looks.unshift({
        name: name, template: ui.template,
        design: JSON.parse(JSON.stringify(ui.design)), thinkTime: ui.thinkTime
      });
      saveJSON(LOOKS_KEY, looks);
      $('lookName').value = '';
      renderDesignStudio();
      toast('Look save ho gaya: ' + name);
    });
    $('saveSettingsBtn').addEventListener('click', function () {
      saveUI();
      var pwNow = $('voicePassword').value.trim();
      if (pwNow) {
        Gemini.loginWithPassword(pwNow).then(function () {
          $('voicePassword').value = '';
          refreshKeyBoxes(); refreshElevenKeyBox(); loadCloudSettings(); Bank.syncFromCloud();
        }).catch(function (err) { toast('Password nahi laga: ' + err.message); });
      }
      Gemini.setKey($('geminiKey').value.trim());
      Gemini.setVoice($('voiceSelect').value);
      Gemini.setModel($('modelSelect').value);
      refreshKeyBoxes(); refreshElevenKeyBox();
      updateBackupKeyUI();
      scheduleCloudSync();
      Bank.syncFromCloud(); // password lagte hi bank Cloudflare se aata hai
      toast('Settings save ho gayin.');
    });
    var bankUpdatedTimer = null;
    window.addEventListener('one-studio-bank-updated', function () {
      // Hang fix: pehle har chhoti state tabdeeli (loading/saving/
      // cloud) par bank+dashboard+review+topics sab dobara bante
      // thay. Ab lagatar events ek ho jate hain aur sirf khuli
      // screen banti hai; baqi screens khulne par banti hain.
      autoPoolCache = null;
      clearTimeout(bankUpdatedTimer);
      bankUpdatedTimer = setTimeout(function () {
        updateNavCounts();
        if (currentView === 'bank') renderBank();
        else if (currentView === 'dashboard') renderDashboard();
        else if (currentView === 'review') renderReview();
        else if (currentView === 'new') { updateQuestionsRow(); }
      }, 60);
    });
    if ($('bankCloudRefreshBtn')) {
      $('bankCloudRefreshBtn').addEventListener('click', function () {
        Bank.syncFromCloud(false, true).then(function (ok) {
          toast(ok ? 'Bank Cloudflare se aa gaya — ' + Bank.count + ' sawal.'
                   : 'Cloudflare bank nahi aaya. ' + Bank.cloudStatusText());
        });
      });
    }
    // Bank toolbar / selection
    var bankSearchTimer = null;
    $('bankSearch').addEventListener('input', function () {
      clearTimeout(bankSearchTimer);
      bankSearchTimer = setTimeout(function () {
        bankSearchText = $('bankSearch').value;
        bankResetShown();
        renderBank();
      }, 300);
    });
    if ($('bankSubjectBtn')) $('bankSubjectBtn').addEventListener('click', openSubjectSheet);
    if ($('subjectSheetClose')) $('subjectSheetClose').addEventListener('click', closeSubjectSheet);
    document.querySelectorAll('#bankSourceSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        bankSource = b.getAttribute('data-source') || '';
        bankResetShown(); renderBank();
      });
    });
    document.querySelectorAll('#bankAlpSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        bankAlp = b.getAttribute('data-alp') || '';
        bankResetShown(); renderBank();
        toast(bankAlp === 'alp' ? 'Bank: sirf ALP sawal dikh rahe hain.'
          : bankAlp === 'non' ? 'Bank: sirf Non-ALP (deleted/outside syllabus) sawal dikh rahe hain.'
          : 'Bank: ALP + Non-ALP tamam sawal dikh rahe hain.');
      });
    });
    document.querySelectorAll('#alpSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.alpMode = b.getAttribute('data-alp') || 'alp';
        exactQuestions = null;
        saveUI(); syncPickSeg(); updateQuestionsRow(); renderQuestionList();
        toast(ui.alpMode === 'alp' ? 'ALP option: video mein sirf ALP sawal aayenge.'
          : ui.alpMode === 'non' ? 'ALP option: video mein sirf Non-ALP sawal aayenge.'
          : 'ALP option: video mein ALP + Non-ALP tamam sawal aa sakte hain.');
      });
    });
    if ($('bankUnusedFirst')) $('bankUnusedFirst').addEventListener('change', function () {
      bankUnusedFirst = $('bankUnusedFirst').checked;
      bankResetShown(); renderBank();
    });
    document.querySelectorAll('[data-quick-select]').forEach(function (b) {
      b.addEventListener('click', function () {
        quickSelectBank(parseInt(b.getAttribute('data-quick-select'), 10) || 10);
      });
    });
    if ($('bankShowMoreBtn')) $('bankShowMoreBtn').addEventListener('click', function () {
      bankShown += 50;
      renderBank();
    });
    if ($('reviewShowMoreBtn')) $('reviewShowMoreBtn').addEventListener('click', function () {
      reviewShown += 50;
      renderReview();
    });
    if ($('reviewCheckAllBtn')) $('reviewCheckAllBtn').addEventListener('click', function () {
      var queue = reviewQueue().slice(0, reviewShown);
      if (!queue.length) { toast('Review queue khaali hai.'); return; }
      if (!window.confirm(queue.length + ' sawal AI check honge — har sawal 1 Gemini request. Pakka?')) return;
      var btn = $('reviewCheckAllBtn');
      btn.disabled = true;
      var done = 0;
      var chain = Promise.resolve();
      queue.forEach(function (q) {
        chain = chain.then(function () {
          if ($('reviewCheckStatus')) {
            $('reviewCheckStatus').textContent = 'Check ho raha hai: ' + (done + 1) + ' / ' + queue.length;
          }
          return checkOneQuestion(q).then(function () { done++; });
        });
      });
      chain.then(function () {
        btn.disabled = false;
        if ($('reviewCheckStatus')) {
          $('reviewCheckStatus').textContent = done + ' sawal check ho gaye.';
        }
        toast(done + ' sawal check ho gaye.');
        renderReview();
      });
    });
    if ($('resetUsedBtn')) $('resetUsedBtn').addEventListener('click', function () {
      if (!window.confirm('Tamam sawalon ke used marks reset kar dein?')) return;
      var cleared = Bank.resetUsed ? Bank.resetUsed() : 0;
      renderBank();
      toast(cleared + ' sawal ke used marks reset ho gaye.');
    });
    document.querySelectorAll('[data-import-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        importMode = b.getAttribute('data-import-mode') === 'replace' ? 'replace' : 'merge';
        document.querySelectorAll('[data-import-mode]').forEach(function (x) {
          var on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-pressed', String(on));
        });
        toast(importMode === 'replace'
          ? 'Replace mode: import par purana bank badal jayega (confirm hoga).'
          : 'Merge mode: naye sawal purane bank mein judenge, duplicate skip honge.');
      });
    });
    document.querySelectorAll('#bankFilter button').forEach(function (b) {
      b.addEventListener('click', function () {
        bankFilter = b.getAttribute('data-filter');
        bankResetShown();
        document.querySelectorAll('#bankFilter button').forEach(function (x) {
          x.classList.toggle('active', x === b);
          x.setAttribute('aria-pressed', String(x === b));
        });
        renderBank();
      });
    });
    $('selectAllShown').addEventListener('change', function (ev) {
      exactQuestions = null;
      var keys = selectionSet();
      shownBankQuestions().slice(0, bankShown).forEach(function (row) {
        var key = questionKey(row.q);
        if (ev.target.checked && keys.indexOf(key) < 0) keys.push(key);
        if (!ev.target.checked) keys = keys.filter(function (k) { return k !== key; });
      });
      setSelection(keys);
      renderBank();
    });
    /* Unselect all (owner 2026-12-24): bottom pop + quick row + select-tools,
       teeno jagah ek hi kaam — tamam selection ek dabane se khatam. */
    ['clearSelectionBtn', 'clearSelectionBtn2', 'unselectAllBtn'].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener('click', function () {
        var had = selectionSet().length;
        exactQuestions = null;
        setSelection([]);
        renderBank();
        if (had) toast(had + ' sawal unselect ho gaye — ab 0 selected.');
      });
    });
    $('useSelectedBtn').addEventListener('click', function () {
      var selected = selectionSet().length;
      if (!selected) return;
      exactQuestions = null;
      ui.pickMode = 'manual';
      if (bankAlp) ui.alpMode = bankAlp;
      ui.count = selected;
      $('questionCount').value = selected;
      saveUI(); syncPickSeg(); syncCountSeg(); updateQuestionsRow();
      showView('new');
    });

    /* Video Sets (owner 2026-12-24): Bank pop se Save set, Sets
       tab se naya set / filter / refresh, card actions delegation. */
    if ($('saveSetBtn')) {
      $('saveSetBtn').addEventListener('click', function () {
        var questions = manualQuestions();
        var meta = setMetaFromQuestions(questions);
        var suggested = defaultSetName(meta, selectionSet().length);
        var name = window.prompt(
          'Set ka naam likhein (Cloudflare par save hoga):', suggested);
        if (name === null) return;
        if (createSetFromSelection(name)) showView('sets');
      });
    }
    if ($('createSetBtn')) {
      $('createSetBtn').addEventListener('click', function () {
        var name = $('setNameInput') ? $('setNameInput').value : '';
        if (createSetFromSelection(name) && $('setNameInput')) {
          $('setNameInput').value = '';
        }
      });
    }
    if ($('setsRefreshBtn')) {
      $('setsRefreshBtn').addEventListener('click', function () {
        setsStatus('☁ Sets Cloudflare se aa rahe hain…');
        refreshSetsFromCloud();
      });
    }
    document.querySelectorAll('#setsFilter button').forEach(function (b) {
      b.addEventListener('click', function () {
        setsFilter = b.getAttribute('data-sets-filter') || 'all';
        renderSets();
      });
    });
    if ($('setsList')) {
      $('setsList').addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('button') : null;
        if (!btn) return;
        var useId = btn.getAttribute('data-set-use');
        var toggleId = btn.getAttribute('data-set-toggle');
        var renameId = btn.getAttribute('data-set-rename');
        var deleteId = btn.getAttribute('data-set-delete');
        if (useId) { applySet(findSet(useId)); return; }
        if (toggleId) {
          var set = findSet(toggleId);
          if (!set) return;
          set.status = set.status === 'done' ? 'pending' : 'done';
          set.doneAt = set.status === 'done' ? new Date().toISOString() : '';
          set.updatedAt = new Date().toISOString();
          persistSets(false);
          renderSets();
          toast('Set "' + set.name + '" ab ' +
            (set.status === 'done' ? 'Done' : 'Pending') + ' hai.');
          return;
        }
        if (renameId) {
          var rset = findSet(renameId);
          if (!rset) return;
          var name = window.prompt('Set ka naya naam:', rset.name);
          if (name === null || !name.trim()) return;
          rset.name = name.trim().slice(0, 120);
          rset.updatedAt = new Date().toISOString();
          persistSets(false);
          renderSets();
          return;
        }
        if (deleteId) {
          var dset = findSet(deleteId);
          if (!dset) return;
          if (!window.confirm('Set "' + dset.name + '" delete kar dein? ' +
              'Sawal bank mein rahenge, sirf set khatam hoga.')) return;
          videoSets = loadSetsLocal().filter(function (x) {
            return x.id !== deleteId;
          });
          persistSets(videoSets.length === 0);
          renderSets();
          toast('Set delete ho gaya: "' + dset.name + '"');
        }
      });
    }
    $('exportSelectedBtn').addEventListener('click', function () {
      var selected = Bank.all.filter(isSelected);
      if (!selected.length) return;
      var blob = new Blob([Bank.questionsToCSV(selected)], { type: 'text/csv' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'one-studio-selected.csv';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    });
    $('addQuestionBtn').addEventListener('click', function () { openQuestionForm(-1); });
    $('aqCancelBtn').addEventListener('click', function () {
      $('addQuestionCard').hidden = true;
      editingIndex = -1;
      if (editReturnView) { var back = editReturnView; editReturnView = ''; showView(back); }
    });
    $('aqSaveBtn').addEventListener('click', function () {
      var old = editingIndex >= 0 ? Bank.all[editingIndex] : null;
      var q = Object.assign({}, old || {}, {
        certificate: $('aqCertificate').value.trim(),
        domain: $('aqTopic').value.trim() || 'General',
        objective: $('aqObjective').value.trim(),
        question: $('aqQuestion').value.trim(),
        options: [$('aqA').value.trim(), $('aqB').value.trim(), $('aqC').value.trim(), $('aqD').value.trim()],
        correct: $('aqCorrect').value,
        explanation: $('aqExplanation').value.trim(),
        source: $('aqSource').value.trim(),
        formulanames: $('aqFormula').value.trim(),
        formulanamesur: $('aqFormulaUr').value.trim(),
        notes: $('aqNotes').value.trim(),
        classLevel: $('aqClass').value,
        subject: $('aqSubject').value.trim(),
        chapter: $('aqChapter').value.trim(),
        usedCount: old ? (old.usedCount || 0) : 0,
        lastUsedAt: old ? (old.lastUsedAt || '') : ''
      });
      if (!q.question || q.options.some(function (o) { return !o; })) {
        toast('Sawal aur chaaron options likhen.');
        return;
      }
      if (editingIndex >= 0) Bank.replaceAt(editingIndex, q);
      else Bank.add(q);
      $('addQuestionCard').hidden = true;
      editingIndex = -1;
      renderBank();
      toast('Sawal save ho gaya.');
      if (editReturnView) { var back2 = editReturnView; editReturnView = ''; showView(back2); }
    });
  }


  /* ---------- Multi-tab sync (chhota bug fix 2026-12-24) ----------
     Doosri tab mein bank/settings/selection/review/history/finance
     badle to ye tab khud taza ho jati hai. Jo field is tab mein
     likha ja raha ho woh upar se nahi mit-ta. Render chalte hue
     bank/history nahi badalte taake bani hui video kharab na ho. */
  var multiTabTimer = null;
  var multiTabKeys = {};
  function watchMultiTab() {
    window.addEventListener('storage', function (ev) {
      if (!ev.key) return; // clear() — sab kuch dobara parhna parega
      multiTabKeys[ev.key] = true;
      clearTimeout(multiTabTimer);
      multiTabTimer = setTimeout(applyMultiTab, 150);
    });
  }
  function applyMultiTab() {
    var keys = multiTabKeys;
    multiTabKeys = {};
    var active = document.activeElement;
    var keepId = active && active.id && /INPUT|TEXTAREA|SELECT/.test(active.tagName)
      ? active.id : '';
    var keepValue = keepId ? active.value : null;
    var formOpen = $('addQuestionCard') && !$('addQuestionCard').hidden;
    var changed = false;

    if ((keys['one-studio-web-bank-v1'] || keys['one-studio-web-bank-meta-v1']) && !renderRunning && !formOpen) {
      Bank.reloadLocal();
      exactQuestions = null;
      changed = true;
    }
    if (keys[SELECTION_KEY]) { cachedSelection = null; cachedSelectionSet = null; changed = true; }
    if (keys[REVIEW_KEY]) { cachedReviewMap = null; changed = true; }
    if (keys[CHECKS_KEY]) { cachedAiMap = null; changed = true; }
    if (keys[SELECTION_KEY] || keys[REVIEW_KEY] || keys[CHECKS_KEY] ||
        keys['one-studio-web-bank-v1'] || keys['one-studio-web-bank-meta-v1']) {
      guardCache = {};
      statusVersion++;
      cachedSelectionSet = null;
      statusCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
    }
    if (keys[SETTINGS_KEY]) { loadUI(); changed = true; }
    if (keys['one-studio-web-finance-v1']) {
      finState = Fin.loadState();
      if ($('finChannel')) $('finChannel').value = finState.channel || '';
      if ($('finItemsUr')) $('finItemsUr').value = finState.textUr;
      if ($('finItemsEn')) $('finItemsEn').value = finState.textEn;
      document.querySelectorAll('[data-fin-lang]').forEach(function (b) {
        var on = b.getAttribute('data-fin-lang') === finState.lang;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      finUpdateCount();
      changed = true;
    }
    if (keys[KEY_TOPICS_STORAGE]) { renderKeyBoxes(); changed = true; }
    if (keys[SETS_KEY]) { videoSets = null; updateSetsBadge(); changed = true; }
    if (!changed && !keys[LOOKS_KEY] && !keys[VIDEOS_KEY]) return;

    syncAllControls();
    updateNavCounts();
    if (currentView === 'bank') renderBank();
    else if (currentView === 'dashboard') renderDashboard();
    else if (currentView === 'review') renderReview();
    else if (currentView === 'videos') renderVideos();
    else if (currentView === 'sets') renderSets();
    else if (currentView === 'new') {
      updateQuestionsRow(); renderLivePreview();
    } else if (currentView === 'design') {
      renderDesignStudio(); renderLivePreview();
    }

    if (keepId && $(keepId) && keepValue != null && $(keepId).value !== keepValue) {
      $(keepId).value = keepValue;
      $(keepId).focus();
    }
  }

  /* ---------- init ---------- */

  function init() {
    loadUI();
    Bank.load();
    var bankSeen = false;
    try { bankSeen = localStorage.getItem('one-studio-web-bank-seen') === '1'; } catch (e) { /* ignore */ }
    if (!Bank.count && !bankSeen) {
      Bank.loadSample(); // sirf pehli dafa
      try { localStorage.setItem('one-studio-web-bank-seen', '1'); } catch (e) { /* ignore */ }
    }
    if (Bank.count) {
      try { localStorage.setItem('one-studio-web-bank-seen', '1'); } catch (e) { /* ignore */ }
    }

    // New Video screen — restore UI state.
    $('top100Title').value = ui.top100Title;
    updateTop100TitleRow();
    $('templateValue').textContent = 'Template: ' + ui.template;
    $('questionCount').value = ui.count;
    $('shuffleQuestions').checked = ui.shuffle;
    $('thinkTime').value = ui.thinkTime;
    $('swSpeakLetter').setAttribute('aria-checked', String(ui.speakLetter));
    $('swSpeakNumber').setAttribute('aria-checked', String(ui.speakNumber));
    $('swSpeakOptions').setAttribute('aria-checked', String(ui.speakOptions));
    document.querySelectorAll('[data-format]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-format') === ui.format));
    });
    if ($('includeDraft')) $('includeDraft').checked = ui.includeDraft;
    document.querySelectorAll('[data-aspect]').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.aspect = b.getAttribute('data-aspect') === '16:9' ? '16:9' : '9:16';
        if (ui.aspect === '9:16' && ui.count > 10 && ui.pickMode !== 'manual') {
          ui.count = 10;
          $('questionCount').value = 10;
        }
        saveUI(); syncAllControls(); syncCountSeg(); updateQuestionsRow(); renderQuestionList();
        toast(ui.aspect === '16:9' ? 'Long 16:9 (1920×1080) set ho gaya.'
                                   : 'Shorts 9:16 (1080×1920) set ho gaya — zyada se zyada 10 sawal.');
      });
    });
    if ($('includeDraft')) $('includeDraft').addEventListener('change', function () {
      ui.includeDraft = $('includeDraft').checked;
      saveUI(); syncPickSeg(); updateQuestionsRow(); renderQuestionList();
      toast(ui.includeDraft ? 'Draft sawal bhi auto-pick mein shamil honge.'
                            : 'Auto-pick sirf verified sawal lega.');
    });
    if ($('cancelRenderBtn')) $('cancelRenderBtn').addEventListener('click', function () {
      if (currentCancelFlag) currentCancelFlag.cancelled = true;
      if (Render.cancelCurrent) Render.cancelCurrent();
      setProgress(0, 'Render cancel ho raha hai…');
    });
    if ($('finCancelBtn')) $('finCancelBtn').addEventListener('click', function () {
      if (currentCancelFlag) currentCancelFlag.cancelled = true;
      if (Render.cancelCurrent) Render.cancelCurrent();
      finSetProgress(0, 'Render cancel ho raha hai…');
    });
    [['ytCopyTitle', 'ytTitle', 'Title'], ['ytCopyDesc', 'ytDesc', 'Description'],
     ['ytCopyTags', 'ytTags', 'Tags'],
     ['finYtCopyTitle', 'finYtTitle', 'Title'],
     ['finYtCopyDesc', 'finYtDesc', 'Description'],
     ['finYtCopyTags', 'finYtTags', 'Tags']].forEach(function (row) {
      if ($(row[0])) $(row[0]).addEventListener('click', function () {
        copyText($(row[1]).value, row[2], $(row[1]));
      });
    });
    ['ytThumbBtn', 'finYtThumbBtn'].forEach(function (id) {
      if ($(id)) $(id).addEventListener('click', function () {
        var entry = lastYtEntry || videoHistory()[0];
        if (!entry) { toast('Pehle video banayen, phir thumbnail milega.', true); return; }
        downloadThumbnail(entry);
      });
    });

    $('questionsRow').addEventListener('click', function () {
      var p = $('questionsPicker');
      var willShow = p.hidden;
      closePickers();
      p.hidden = !willShow;
      syncPickerExpanded();
      if (willShow) renderQuestionList();
    });
    $('templateRow').addEventListener('click', function () {
      var p = $('templatePicker');
      var willShow = p.hidden;
      closePickers();
      p.hidden = !willShow;
      syncPickerExpanded();
      if (willShow) renderTemplateList();
    });

    $('questionCount').addEventListener('change', function () {
      ui.count = Math.max(1, Math.min(100, parseInt($('questionCount').value, 10) || 10));
      if (ui.aspect === '9:16' && ui.count > 10) {
        toast('Shorts 9:16 mein zyada se zyada 10 sawal — count 10 kar diya. Zyada ke liye Long 16:9 chunein.');
        ui.count = 10;
      }
      exactQuestions = null;
      $('questionCount').value = ui.count;
      saveUI(); syncCountSeg(); updateQuestionsRow(); renderQuestionList();
    });
    $('top100Title').addEventListener('input', function () {
      ui.top100Title = $('top100Title').value;
      saveUI();
    });
    $('shuffleQuestions').addEventListener('change', function () {
      ui.shuffle = $('shuffleQuestions').checked;
      saveUI(); renderQuestionList();
    });

    // New Video headings dropdown: ek waqt mein ek hi khula, haalat yaad rehti hai
    (function initDropHeads() {
      var heads = Array.prototype.slice.call(document.querySelectorAll('.drop-head'));
      function setOpen(key) {
        heads.forEach(function (h) {
          var open = h.getAttribute('data-drop') === key;
          h.setAttribute('aria-expanded', String(open));
          var body = $(h.getAttribute('aria-controls'));
          if (body) body.hidden = !open;
        });
        try { localStorage.setItem('os-drop-open', key || ''); } catch (e) {}
      }
      var saved = '';
      try { saved = localStorage.getItem('os-drop-open') || ''; } catch (e) {}
      setOpen(saved);
      heads.forEach(function (h) {
        h.addEventListener('click', function () {
          var isOpen = h.getAttribute('aria-expanded') === 'true';
          setOpen(isOpen ? '' : h.getAttribute('data-drop'));
        });
      });
    })();

    $('moreToggle').addEventListener('click', function () {
      var panel = $('morePanel');
      var open = !panel.classList.contains('open');
      panel.classList.toggle('open', open);
      $('moreToggle').setAttribute('aria-expanded', String(open));
    });

    document.querySelectorAll('[data-format]').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.format = b.getAttribute('data-format');
        saveUI(); syncAllControls();
        toast(ui.format === 'fast'
          ? 'Fast format: chhota intro, kam gap, music bed nahi.'
          : 'Classic format: lamba intro, music bed ke sath.');
      });
    });

    function bindSwitch(id, key) {
      $(id).addEventListener('click', function () {
        ui[key] = !ui[key];
        saveUI(); syncSwitches();
      });
    }
    bindSwitch('swSpeakLetter', 'speakLetter');
    bindSwitch('swSpeakNumber', 'speakNumber');
    bindSwitch('swSpeakOptions', 'speakOptions');
    bindSwitch('sw2SpeakLetter', 'speakLetter');
    bindSwitch('sw2SpeakNumber', 'speakNumber');
    bindSwitch('sw2SpeakOptions', 'speakOptions');

    $('thinkTime').addEventListener('change', function () {
      ui.thinkTime = normalizeThinkTime($('thinkTime').value);
      saveUI(); syncThinkSegs(); updateQuestionsRow();
    });

    document.querySelectorAll('#voiceProviderSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.voiceProvider = b.getAttribute('data-provider') === 'elevenlabs'
          ? 'elevenlabs' : 'gemini';
        saveUI(); syncVoiceProvider(); updateQuestionsRow();
        if (ui.voiceProvider === 'elevenlabs') {
          refreshElevenKeyBox();
          if (!elevenVoices.length) loadElevenVoices();
          toast('Awaz: ElevenLabs — key Settings ke ElevenLabs box mein lagayein, phir voice chunein.');
        } else {
          toast('Awaz: Gemini.');
        }
      });
    });
    if ($('elevenModelSelect')) $('elevenModelSelect').addEventListener('change', function () {
      ui.elevenModel = $('elevenModelSelect').value;
      saveUI();
    });
    if ($('elevenVoiceSelect')) $('elevenVoiceSelect').addEventListener('change', function () {
      ui.elevenVoiceId = $('elevenVoiceSelect').value;
      var found = elevenVoices.filter(function (v) {
        return v.voiceId === ui.elevenVoiceId;
      })[0];
      ui.elevenVoiceName = found ? found.name : ui.elevenVoiceName;
      saveUI(); syncDropSummaries();
    });
    if ($('elevenVoicesBtn')) $('elevenVoicesBtn').addEventListener('click', function () {
      loadElevenVoices();
    });

    $('voiceCheckBtn').addEventListener('click', function () {
      var out = $('voiceCheckResult');
      if (!Gemini.hasVoice()) { out.textContent = 'Unlock nahi hai — page refresh karke password likhein, phir voice check hoga.'; return; }
      if (ui.voiceProvider === 'elevenlabs') {
        if (!ui.elevenVoiceId) {
          out.textContent = 'Pehle ElevenLabs voice chunein — Voice list lao dabayein.';
          return;
        }
        out.textContent = 'ElevenLabs voice check ho raha hai (chand characters lageinge)…';
        var ctx = new (window.AudioContext || window.webkitAudioContext)();
        Gemini.synthesizeElevenSegments(
          ['Sawal 1. Sodium ki alamat kya hai? A, Na. B, So. Sahi jawab A hai: Na.'],
          ctx, { voiceId: ui.elevenVoiceId, modelId: ui.elevenModel })
          .then(function (clips) {
            if (clips.errors && clips.errors.length) throw clips.errors[0];
            var src = ctx.createBufferSource();
            src.buffer = clips[0];
            src.connect(ctx.destination);
            src.start();
            out.textContent = 'ElevenLabs voice OK — sample chal raha hai (' +
              clips.characters + ' characters lage).';
          })
          .catch(function (err) {
            out.textContent = 'ElevenLabs voice check fail: ' + err.message;
          });
        return;
      }
      out.textContent = 'Checking voice…';
      Gemini.synthesize('Question 1. What is the chemical symbol of sodium? A Na. B So. The correct answer is A: Na.')
        .then(function (blob) {
          var url = URL.createObjectURL(blob);
          var audio = new Audio(url);
          audio.play().catch(function () { /* autoplay blocked */ });
          out.textContent = 'Voice OK — playing a sample.';
        })
        .catch(function (err) { out.textContent = 'Voice check failed: ' + err.message; });
    });

    $('previewBtn').addEventListener('click', function () {
      var picked = pickedQuestions();
      if (!picked.length) {
        toast(pickProblem() || 'No questions — load the sample set or import a CSV first.');
        return;
      }
      // Light preview: ek frame, koi voice request/render nahi.
      var q = picked[previewIndex % picked.length];
      var topic = videoTopicFor(picked);
      try {
        var canvas = Render.previewFrame(document.createElement('canvas'), q,
          Object.assign(renderOptsBase(picked, topic), {
            templateName: ui.template, design: ui.design, topic: topic,
            title: ui.top100Title, thinkTime: ui.thinkTime, phase: 'question',
            index: previewIndex % picked.length, total: picked.length
          }));
        var img = $('livePreview');
        img.src = canvas.toDataURL('image/jpeg', 0.85);
        img.classList.toggle('wide', ui.aspect === '16:9');
        $('previewCaption').textContent = 'Light preview (no voice) — ' + ui.template +
          ' · ' + ui.aspect + ' · ' + ui.format + ' · sawal ' +
          ((previewIndex % picked.length) + 1) + '/' + picked.length;
        toast('Light preview tayyar hai — koi voice request nahi lagi.');
      } catch (err) {
        toast('Preview nahi bana: ' + err.message);
      }
    });

    $('makeVideoBtn').addEventListener('click', function () {
      var problem = pickProblem();
      if (problem) {
        if ($('pickWarning')) $('pickWarning').textContent = problem;
        toast(problem);
        return;
      }
      runRender(pickedQuestions(), 'Making video');
    });

    // Bank section.
    $('csvFile').addEventListener('change', function () {
      var file = $('csvFile').files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        if (importMode === 'replace' && !window.confirm(
          'Replace mode: maujooda ' + Bank.count + ' sawal hat kar sirf CSV wale reh jayenge ' +
          '(Cloudflare bank bhi badal jayega). Pakka?')) {
          toast('Import cancel ho gaya — bank waisa hi hai.');
          return;
        }
        var result = Bank.importCSVText(String(reader.result || ''), { mode: importMode });
        if (result.added || result.total) {
          toast((importMode === 'replace' ? 'Bank replace ho gaya: ' : 'Merge ho gaya: ') +
            result.added + ' naye sawal jude, ' + result.duplicates +
            ' duplicate skip hue, kul ' + result.total + ' sawal.' +
            (result.errors.length ? ' ' + result.errors.length + ' row(s) skipped.' : '') +
            (result.warning ? ' ' + result.warning : ''));
        } else {
          toast('Import failed: ' + (result.errors[0] || 'no questions found.'));
        }
        bankResetShown();
        renderBank();
      };
      reader.readAsText(file);
      $('csvFile').value = '';
    });
    $('loadSampleBtn').addEventListener('click', function () {
      if (!window.confirm('Sample set load karne se maujooda bank badal jayega — Cloudflare wala bank bhi. Pakka?')) return;
      Bank.loadSample();
      setSelection([]);
      renderBank();
      toast('Sample set loaded — 10 Class 9 Chemistry questions.');
    });
    $('clearBankBtn').addEventListener('click', function () {
      if (!window.confirm('Poora bank clear ho jayega — Cloudflare wala bank bhi. Pakka?')) return;
      Bank.clear();
      try { localStorage.setItem('one-studio-web-bank-seen', '1'); } catch (e) { /* ignore */ }
      setSelection([]);
      renderBank();
      toast('Bank cleared.');
    });
    $('exportBankBtn').addEventListener('click', function () {
      var blob = new Blob([Bank.questionsToCSV(Bank.all)], { type: 'text/csv' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'one-studio-bank.csv';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    });

    // Settings.
    fillSelects();
    $('voicePassword').value = '';
    if (Gemini.hasAuth()) $('voicePassword').placeholder = 'Password yaad hai is browser par — dobara likhne ki zaroorat nahi';
    $('voicePassword').addEventListener('change', function () {
      var pw = $('voicePassword').value.trim();
      if (!pw) return;
      Gemini.loginWithPassword(pw).then(function () {
        $('voicePassword').value = '';
        $('voicePassword').placeholder = 'Password yaad hai is browser par — dobara likhne ki zaroorat nahi';
        toast('Password lag gaya — is browser par ab dobara nahi mangegi.');
        refreshKeyBoxes(); refreshElevenKeyBox();
        loadCloudSettings();
        Bank.syncFromCloud();
      }).catch(function (err) {
        toast('Password nahi laga: ' + err.message);
      });
    });
    if ($('channelName')) $('channelName').addEventListener('input', function () {
      ui.channelName = $('channelName').value;
      saveUI(); renderLivePreview();
    });
    if ($('channelTagline')) $('channelTagline').addEventListener('input', function () {
      ui.tagline = $('channelTagline').value;
      saveUI(); renderLivePreview();
    });
    if ($('videoLang')) $('videoLang').addEventListener('change', function () {
      ui.lang = $('videoLang').value === 'ur' ? 'ur' : 'en';
      saveUI(); renderLivePreview();
      toast(ui.lang === 'ur' ? 'Video language Urdu set ho gayi.' : 'Video language English set ho gayi.');
    });
    if ($('photoBgFile')) $('photoBgFile').addEventListener('change', function () {
      var file = $('photoBgFile').files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        toast('Photo 2 MB se bari hai — chhoti photo chunein.');
        $('photoBgFile').value = '';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var scale = Math.min(1, 1280 / Math.max(img.width, img.height));
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          ui.photoBg = canvas.toDataURL('image/jpeg', 0.82);
          saveUI(); syncAllControls(); renderLivePreview();
          toast('Photo background lag gaya.');
        };
        img.onerror = function () { toast('Photo parhi nahi gayi.'); };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
      $('photoBgFile').value = '';
    });
    if ($('photoBgRemoveBtn')) $('photoBgRemoveBtn').addEventListener('click', function () {
      ui.photoBg = '';
      saveUI(); syncAllControls(); renderLivePreview();
      toast('Photo background hat gaya.');
    });
    if ($('removeBackupKeyBtn')) $('removeBackupKeyBtn').addEventListener('click', function () {
      if (!window.confirm('Backup Gemini key is browser se remove kar dein? Cloudflare wali keys mehfooz rahengi.')) return;
      if (Gemini.clearBackupKey) Gemini.clearBackupKey();
      else Gemini.setKey('');
      $('geminiKey').value = '';
      updateBackupKeyUI();
      toast('Backup key remove ho gayi.');
    });
    refreshKeyBoxes(); refreshElevenKeyBox();
    syncVoiceProvider();
    $('addTopicKeyBtn').addEventListener('click', function () {
      var name = $('newTopicKeyName').value.trim();
      var slot = Gemini.slugifySlot(name);
      if (!name || !slot) { keyBoxesResult('Topic ka naam likhen.'); return; }
      var exists = BUILTIN_KEY_BOXES.concat(loadCustomKeyTopics())
        .some(function (b) { return b.slot === slot; });
      if (exists) { keyBoxesResult(name + ' ka box pehle se hai.'); return; }
      var custom = loadCustomKeyTopics();
      custom.push({ name: name, slot: slot });
      saveCustomKeyTopics(custom);
      $('newTopicKeyName').value = '';
      keyBoxesResult(name + ' ka key box ban gaya — ab us mein key paste karke Save karen.');
      renderKeyBoxes();
    });
    $('geminiKey').value = Gemini.getKey();
    $('geminiKey').addEventListener('input', function () {
      Gemini.setKey($('geminiKey').value.trim());
      updateBackupKeyUI();
    });
    $('voiceSelect').addEventListener('change', function () {
      Gemini.setVoice($('voiceSelect').value);
      scheduleCloudSync();
    });
    $('modelSelect').addEventListener('change', function () {
      Gemini.setModel($('modelSelect').value);
      scheduleCloudSync();
    });
    $('testKeyBtn').addEventListener('click', function () {
      var out = $('testKeyResult');
      out.textContent = 'Testing voice…';
      Gemini.testKey().then(function (r) { out.textContent = r.message; });
    });

    // Finance (Number Questions).
    $('finChannel').value = finState.channel || '';
    $('finItemsUr').value = finState.textUr;
    $('finItemsEn').value = finState.textEn;
    document.querySelectorAll('[data-fin-lang]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-fin-lang') === finState.lang));
      b.classList.toggle('active', b.getAttribute('data-fin-lang') === finState.lang);
      b.addEventListener('click', function () {
        finState.lang = b.getAttribute('data-fin-lang');
        document.querySelectorAll('[data-fin-lang]').forEach(function (x) {
          x.setAttribute('aria-pressed', String(x === b));
          x.classList.toggle('active', x === b);
        });
        finSaveState(); finUpdateCount();
      });
    });
    ['finChannel', 'finItemsUr', 'finItemsEn'].forEach(function (id) {
      $(id).addEventListener('input', function () { finSaveState(); finUpdateCount(); });
    });
    document.querySelectorAll('[data-fin-aspect]').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.finAspect = b.getAttribute('data-fin-aspect') === '16:9' ? '16:9' : '9:16';
        saveUI(); syncAllControls();
      });
    });
    document.querySelectorAll('[data-fin-format]').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.finFormat = b.getAttribute('data-fin-format') === 'classic' ? 'classic' : 'fast';
        saveUI(); syncAllControls();
      });
    });
    $('finPreviewBtn').addEventListener('click', function () {
      var parsed = finActiveItems();
      if (!parsed.items.length) { toast('No finance items — type 8–20 lines first.'); return; }
      // Light preview: ek frame, koi voice request/render nahi.
      try {
        var img = $('finLightPreview');
        img.src = Render.previewFinanceFrameDataURL(parsed.items[0], finState.lang,
          channelForContent(null, 'Finance', finState.channel), 'question', {
            aspect: ui.finAspect, lang: finState.lang,
            channelName: channelForContent(null, 'Finance', finState.channel),
            tagline: ui.tagline, photoBg: ui.photoBg || ''
          });
        img.hidden = false;
        img.classList.toggle('wide', ui.finAspect === '16:9');
        $('finRenderBox').hidden = false;
        finSetProgress(0, 'Light preview (no voice) — ' + ui.finAspect + ' · ' + ui.finFormat);
        toast('Light preview tayyar hai — koi voice request nahi lagi.');
      } catch (err) {
        toast('Preview nahi bana: ' + err.message);
      }
    });
    $('finMakeBtn').addEventListener('click', function () {
      var parsed = finActiveItems();
      if (parsed.items.length < Fin.MIN_ITEMS) {
        toast('A finance video needs ' + Fin.MIN_ITEMS + '–' + Fin.MAX_ITEMS + ' items — ' +
          parsed.items.length + ' given. Add more lines first.');
        return;
      }
      runFinanceRender(parsed.items, 'Making finance video');
    });
    $('finCopyPayloadBtn').addEventListener('click', function () {
      var payload = $('finPayload').value;
      if (!payload) { toast('Nothing to copy yet — fill in the items first.'); return; }
      copyText(payload, 'Payload', $('finPayload'));
    });
    finUpdateCount();

    initShell();
    // Hang fix: app khulte hi bank/review/videos sab nahi bante —
    // sirf Dashboard. Baqi screens khulne par banti hain.
    syncAllControls();
    updateSetsBadge();
    watchMultiTab();
    watchUnlock();
    showView('dashboard');
    var info = Render.getRenderInfo();
    if (!info.mediaRecorder || !info.canvasCapture) {
      setProgress(0, 'This browser cannot record video (needs MediaRecorder + canvas capture). Try Chrome or Firefox.');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
