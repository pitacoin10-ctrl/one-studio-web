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
    thinkTime: 5
  };

  // Owner order 2026-12-24: think time is a pick of 3, 5 or
  // 10 seconds only — what Settings shows is exactly what the
  // video countdown uses (no hidden 10s default anywhere).
  function normalizeThinkTime(value) {
    var n = parseInt(value, 10);
    return (n === 3 || n === 5 || n === 10) ? n : 5;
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
      var card = document.createElement('div');
      card.className = 'key-box';
      var head = document.createElement('div');
      head.className = 'key-box-head';
      var name = document.createElement('span');
      name.className = 'key-box-name';
      name.textContent = box.name;
      var status = document.createElement('span');
      status.className = 'key-box-status' + (saved ? ' saved' : '');
      status.textContent = !Gemini.getPassword()
        ? 'Write voice password first'
        : (saved ? 'Saved on Cloudflare ••••' + saved.hint : 'Not saved');
      head.appendChild(name);
      head.appendChild(status);
      var row = document.createElement('div');
      row.className = 'key-box-row';
      var input = document.createElement('input');
      input.className = 'title-input';
      input.type = 'password';
      input.autocomplete = 'off';
      input.placeholder = saved ? 'Paste new key to replace' : 'Paste Gemini key';
      input.setAttribute('aria-label', box.name + ' Gemini key');
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn-ghost';
      saveBtn.textContent = 'Save';
      saveBtn.addEventListener('click', function () {
        var key = input.value.trim();
        if (!Gemini.getPassword()) {
          keyBoxesResult('Pehle oopar Voice password likhen, phir key Save karen.');
          return;
        }
        if (!key) { keyBoxesResult(box.name + ': pehle key paste karen.'); return; }
        saveBtn.disabled = true;
        keyBoxesResult(box.name + ' key Cloudflare par save ho rahi hai…');
        Gemini.saveKey(box.slot, key).then(function (r) {
          input.value = '';
          keyBoxStatus[box.slot] = { hint: r.hint || key.slice(-4) };
          keyBoxesResult(box.name + ' key save ho gayi (••••' +
            keyBoxStatus[box.slot].hint + '). Ab is topic ki video isi key se banegi.');
          renderKeyBoxes();
        }).catch(function (err) {
          keyBoxesResult(box.name + ' key save nahi hui: ' + err.message);
        }).then(function () { saveBtn.disabled = false; });
      });
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-ghost btn-danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () {
        if (!Gemini.getPassword()) {
          keyBoxesResult('Pehle oopar Voice password likhen, phir Delete karen.');
          return;
        }
        if (!window.confirm(box.name + ' ki key Cloudflare se delete kar dein?')) return;
        delBtn.disabled = true;
        Gemini.deleteKey(box.slot).then(function () {
          delete keyBoxStatus[box.slot];
          input.value = '';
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
      row.appendChild(input);
      row.appendChild(saveBtn);
      row.appendChild(delBtn);
      card.appendChild(head);
      card.appendChild(row);
      wrap.appendChild(card);
    });
  }

  function refreshKeyBoxes() {
    renderKeyBoxes();
    if (!Gemini.getPassword()) return;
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

  function loadUI() {
    try {
      var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      Object.keys(ui).forEach(function (k) { if (saved[k] !== undefined) ui[k] = saved[k]; });
    } catch (e) { /* ignore */ }
    ui.thinkTime = normalizeThinkTime(ui.thinkTime);
  }
  function saveUI() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(ui)); } catch (e) { /* ignore */ }
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function setProgress(frac, text) {
    $('renderBox').hidden = false;
    $('renderBar').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
    $('renderStatus').textContent = text;
  }

  /* ---------- pickers ---------- */

  function closePickers(except) {
    ['topicPicker', 'questionsPicker', 'templatePicker'].forEach(function (id) {
      if (id !== except) $(id).hidden = true;
    });
  }

  function renderTopicList() {
    var list = $('topicList');
    list.innerHTML = '';
    var topics = ['All topics'].concat(Bank.topics());
    topics.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'picker-item';
      b.textContent = t;
      b.setAttribute('aria-pressed', String(ui.topic === t));
      b.addEventListener('click', function () {
        ui.topic = t;
        $('topicValue').textContent = t;
        saveUI();
        renderTopicList();
        updateQuestionsRow();
        closePickers();
      });
      list.appendChild(b);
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

  function updateQuestionsRow() {
    var picked = Bank.pick(ui.count, ui.topic, false);
    $('questionsValue').textContent = picked.length + ' selected · ' + Bank.count + ' in bank';
  }

  function renderQuestionList() {
    var list = $('questionList');
    list.innerHTML = '';
    var picked = Bank.pick(ui.count, ui.topic, ui.shuffle);
    if (!picked.length) {
      list.innerHTML = '<p class="muted">No questions in the bank yet — load the sample set or import a CSV below.</p>';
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

  function renderBank() {
    $('bankSummary').textContent = Bank.count + ' question' + (Bank.count === 1 ? '' : 's') + ' in the bank.';
    var list = $('bankList');
    list.innerHTML = '';
    Bank.all.slice(0, 50).forEach(function (q, i) {
      var div = document.createElement('div');
      div.className = 'bank-item';
      var qEl = document.createElement('div');
      qEl.className = 'q';
      qEl.textContent = (i + 1) + '. ' + q.question;
      var mEl = document.createElement('div');
      mEl.className = 'meta';
      mEl.textContent = (q.domain || q.certificate || '') + ' · Answer: ' + q.correct;
      div.appendChild(qEl);
      div.appendChild(mEl);
      list.appendChild(div);
    });
    if (Bank.count > 50) {
      var more = document.createElement('p');
      more.className = 'muted';
      more.textContent = '…and ' + (Bank.count - 50) + ' more.';
      list.appendChild(more);
    }
    renderTopicList();
    updateQuestionsRow();
    renderQuestionList();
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
    return { speakNumber: ui.speakNumber, speakOptions: ui.speakOptions, speakLetter: ui.speakLetter };
  }

  // Synthesize app-style voice in batches of 5 questions per ONE
  // Gemini request (owner order 2026-12-23 — daily quota is about 20
  // requests, so 10 questions must cost 2 requests, not 32). Each
  // batch carries intro/outro when it is the first/last batch, and
  // every question keeps its three app clips (question / options /
  // answer) as separate turns split back on the long pauses.
  // A batch whose text is unusually long is shrunk below 5 questions
  // rather than risking a truncated generation. There is deliberately
  // NO per-clip fallback: that would spend the quota this saves.
  function introText(questions, topic) {
    var label = topic && topic !== 'All topics' ? topic.toLowerCase() + ' ' : '';
    return 'Welcome to Money Quiz! ' + questions.length + ' ' + label +
      'practice questions. Choose your answer before the timer ends. Let\'s begin.';
  }
  function outroText() {
    return 'That is the end of today\'s quiz. How many did you get right? ' +
      'Tell us your score in the comments, and subscribe for the next Money Quiz!';
  }
  function introTagline(topic) {
    if (topic && topic !== 'All topics') {
      return topic.toUpperCase() + ' \u2022 PRACTICE QUESTIONS';
    }
    return 'CREDIT SCORE \u2022 DEBT \u2022 BUDGETING';
  }

  var VOICE_BATCH_QUESTIONS = 5;
  var VOICE_BATCH_MAX_CHARS = 2100;

  function batchSegments(questions, topic, start, end) {
    var segments = [];
    if (start === 0) segments.push({ kind: 'intro', qi: -1, text: introText(questions, topic) });
    for (var qi = start; qi < end; qi++) {
      var settings = Object.assign({ index: qi }, narrationSettings());
      segments.push({ kind: 'question', qi: qi, text: N.buildQuestionLine(questions[qi], settings) });
      var options = N.buildOptionsLine(questions[qi], settings);
      if (options) segments.push({ kind: 'options', qi: qi, text: options });
      segments.push({ kind: 'answer', qi: qi, text: N.buildAnswerLine(questions[qi], settings) });
    }
    if (end === questions.length) segments.push({ kind: 'outro', qi: -1, text: outroText() });
    return segments;
  }

  function makeAudio(questions, topic, audioCtx, onStep) {
    var perQuestion = questions.map(function () {
      return { question: null, options: null, answer: null };
    });
    var intro = null;
    var outro = null;
    var requestCount = 0;
    if (!Gemini.hasVoice()) {
      return Promise.resolve({
        intro: intro, outro: outro, perQuestion: perQuestion, requestCount: 0
      });
    }
    var groups = [];
    var start = 0;
    while (start < questions.length) {
      var end = Math.min(start + VOICE_BATCH_QUESTIONS, questions.length);
      var segments = batchSegments(questions, topic, start, end);
      var chars = segments.reduce(function (sum, seg) { return sum + seg.text.length; }, 0);
      while (chars > VOICE_BATCH_MAX_CHARS && end - start > 1) {
        end--;
        segments = batchSegments(questions, topic, start, end);
        chars = segments.reduce(function (sum, seg) { return sum + seg.text.length; }, 0);
      }
      groups.push({ start: start, end: end, segments: segments });
      start = end;
    }
    var chain = Promise.resolve();
    groups.forEach(function (group) {
      chain = chain.then(function () {
        if (onStep) onStep(group.start, questions.length,
          'Making voice for questions ' + (group.start + 1) + '–' + group.end +
          ' of ' + questions.length + ' (1 Gemini request)…');
        group.segments.forEach(function (seg) {
          var problems = N.validateSpoken(seg.text);
          if (problems.length) console.warn('NarrationGuard:', problems.join('; '), '—', seg.text);
        });
        requestCount++;
        return Gemini.synthesizeBatchSegments(
          group.segments.map(function (seg) { return seg.text; }), audioCtx,
          voiceSlotFor(topic, questions))
          .then(function (clips) {
            clips.forEach(function (clip, i) {
              var seg = group.segments[i];
              if (seg.kind === 'intro') intro = clip;
              else if (seg.kind === 'outro') outro = clip;
              else perQuestion[seg.qi][seg.kind] = clip;
            });
          })
          .catch(function (err) {
            console.warn('Voice batch failed for questions ' +
              (group.start + 1) + '–' + group.end + ':', err);
          });
      });
    });
    return chain.then(function () {
      return {
        intro: intro, outro: outro,
        perQuestion: perQuestion, requestCount: requestCount
      };
    });
  }

  function showResult(result, questions, voiceRequests) {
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
    var voiceNote = Gemini.hasVoice()
      ? 'voice: Gemini TTS (' + (voiceRequests || 0) + ' request' + (voiceRequests === 1 ? '' : 's') + ', up to 5 questions per request)'
      : 'voice: silent (no password set)';
    var diagLine = 'Recorder: ' + (result.recorderMimeType || result.mimeType) +
      ' · ' + (result.chunks || 0) + ' chunks' +
      (result.bytesPerSecond ? ' · ' + (result.bytesPerSecond / 1024).toFixed(0) + ' KB/s' : '') +
      ' · audio: ' + (result.audioTrack || 'silent') +
      ' · clock: ' + (result.clock || 'audio') +
      (result.finalizedBy && result.finalizedBy !== 'onstop' ? ' · finalized by ' + result.finalizedBy + ' (onstop did not fire)' : '');
    $('renderMeta').textContent =
      'Format: ' + (result.format || 'webm').toUpperCase() + ' (' + result.mimeType + ') · 1080×1920 · ' + questions.length + ' question' + (questions.length === 1 ? '' : 's') +
      '\nVideo length: ' + (result.durationMs / 1000).toFixed(1) + 's · rendered in ' + (result.renderMs / 1000).toFixed(1) + 's · file: ' + mb + ' MB' +
      '\n' + voiceNote + ' · template: ' + ui.template + ' · format: ' + ui.format +
      ' · think time: ' + ui.thinkTime + 's' +
      '\n' + diagLine +
      (result.format === 'mp4'
        ? '\nOffline render: voice and picture are locked to one timeline — no drift.'
        : '\nRealtime fallback render (this browser has no offline encoder).');
    setProgress(1, 'Done — play the preview, then download.');
  }

  function runRender(questions, label) {
    if (!questions.length) {
      toast('No questions — load the sample set or import a CSV first.');
      return Promise.resolve(null);
    }
    $('makeVideoBtn').disabled = true;
    $('previewBtn').disabled = true;
    $('downloadBtn').hidden = true;
    $('videoPreview').hidden = true;
    $('renderMeta').textContent = '';
    var audioCtx = null;
    var audio = null;
    var introAudio = null;
    var outroAudio = null;
    var voiceFailed = 0;
    var voiceRequests = 0;
    var topic = $('videoTopic').value.trim() || ui.topic;
    // Read the pick straight from Settings at render time, so the
    // countdown in the video can never differ from what is shown.
    ui.thinkTime = normalizeThinkTime($('thinkTime').value);
    $('thinkTime').value = ui.thinkTime;
    saveUI();
    setProgress(0, label + ' — preparing…');
    var prep = Promise.resolve();
    if (Gemini.hasVoice()) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      prep = makeAudio(questions, topic, audioCtx, function (qi, total, msg) {
        setProgress((qi / total) * 0.3, msg);
      }).then(function (a) {
        audio = a.perQuestion;
        introAudio = a.intro;
        outroAudio = a.outro;
        voiceRequests = a.requestCount || 0;
        voiceFailed = a.perQuestion.filter(function (x) {
          return !x.question && !x.options && !x.answer;
        }).length;
      });
    }
    return prep.then(function () {
      return Render.renderVideo({
        questions: questions,
        topic: topic,
        introAudio: introAudio,
        outroAudio: outroAudio,
        introTagline: introTagline(topic),
        title: ui.top100Title,
        templateName: ui.template,
        format: ui.format,
        thinkTime: ui.thinkTime,
        narrationSettings: narrationSettings(),
        audio: audio,
        onProgress: function (frac, status) { setProgress(0.3 + frac * 0.7, status); }
      });
    }).then(function (result) {
      showResult(result, questions, voiceRequests);
      if (voiceFailed) toast('Voice failed for ' + voiceFailed + ' question(s) — those parts are silent.');
      else toast('Video ready.');
      return result;
    }).catch(function (err) {
      setProgress(0, 'Render failed: ' + err.message);
      console.error(err);
      return null;
    }).finally(function () {
      $('makeVideoBtn').disabled = false;
      $('previewBtn').disabled = false;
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
      channel: finState.channel || 'One Studio',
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
    var results = [];
    var injected = window.__financeAudio;
    var chain = Promise.resolve();
    items.forEach(function (item, ii) {
      chain = chain.then(function () {
        if (Array.isArray(injected) && injected[ii]) {
          var qB64 = injected[ii].question;
          var aB64 = injected[ii].answer;
          var decode = function (b64) {
            if (!b64) return Promise.resolve(null);
            var binary = atob(b64);
            var bytes = new Uint8Array(binary.length);
            for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            return audioCtx.decodeAudioData(bytes.buffer.slice(0));
          };
          return Promise.all([decode(qB64), decode(aB64)]).then(function (bufs) {
            results.push({ question: bufs[0], answer: bufs[1] });
          }).catch(function () { results.push({ question: null, answer: null }); });
        }
        if (!Gemini.hasVoice()) { results.push({ question: null, answer: null }); return; }
        var qText = Fin.questionSpeech(item, lang, ii);
        var aText = Fin.answerSpeech(item, lang);
        if (onStep) onStep(ii, items.length, 'Making voice for number ' + (ii + 1) + ' of ' + items.length + '…');
        var finSlot = lang === 'ur'
          ? { slot: 'urdu', fallbackSlot: 'urdu' }
          : { slot: 'personal-finance', fallbackSlot: 'english' };
        return Gemini.synthesize(qText, finSlot).then(function (blob) { return Gemini.decodeWav(blob, audioCtx); })
          .then(function (buf) {
            return Gemini.synthesize(aText, finSlot).then(function (blob2) { return Gemini.decodeWav(blob2, audioCtx); })
              .then(function (buf2) { results.push({ question: buf, answer: buf2 }); })
              .catch(function () { results.push({ question: buf, answer: null }); });
          })
          .catch(function (err) {
            console.warn('Voice failed for finance item ' + (ii + 1) + ':', err);
            results.push({ question: null, answer: null });
          });
      });
    });
    return chain.then(function () { return results; });
  }

  function finSetProgress(frac, text) {
    $('finRenderBox').hidden = false;
    $('finRenderBar').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
    $('finRenderStatus').textContent = text;
  }

  function showFinanceResult(result, items) {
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
    dl.download = 'finance-video-' + items.length + 'q.webm';
    dl.hidden = false;
    var mb = (result.blob.size / 1048576).toFixed(2);
    var voiceNote = Gemini.hasVoice() ? 'voice: Gemini TTS' : 'voice: silent (no password set)';
    var diagLine = 'Recorder: ' + (result.recorderMimeType || result.mimeType) +
      ' · ' + (result.chunks || 0) + ' chunks' +
      (result.bytesPerSecond ? ' · ' + (result.bytesPerSecond / 1024).toFixed(0) + ' KB/s' : '') +
      ' · audio: ' + (result.audioTrack || 'silent') +
      ' · clock: ' + (result.clock || 'audio') +
      (result.finalizedBy && result.finalizedBy !== 'onstop' ? ' · finalized by ' + result.finalizedBy + ' (onstop did not fire)' : '');
    $('finRenderMeta').textContent =
      'Format: WebM (' + result.mimeType + ') · 1080×1920 · ' + items.length + ' number' + (items.length === 1 ? '' : 's') +
      ' · language: ' + (finState.lang === 'en' ? 'English' : 'Urdu') +
      '\nVideo length: ' + (result.durationMs / 1000).toFixed(1) + 's · rendered in ' + (result.renderMs / 1000).toFixed(1) + 's · file: ' + mb + ' MB' +
      '\n' + voiceNote + ' · template: Finance (navy #0a2346 / gold #f0b428)' +
      '\n' + diagLine;
    finSetProgress(1, 'Done — play the preview, then download.');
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
    if (!items.length) {
      toast('No finance items — type 8–10 lines first.');
      return Promise.resolve(null);
    }
    $('finMakeBtn').disabled = true;
    $('finPreviewBtn').disabled = true;
    $('finDownloadBtn').hidden = true;
    $('finVideoPreview').hidden = true;
    $('finRenderMeta').textContent = '';
    window.__financeRenderDone = null;
    window.__financeBlob = null;
    var audioCtx = null;
    var audio = null;
    var voiceFailed = 0;
    finSetProgress(0, label + ' — preparing…');
    var prep = Promise.resolve();
    if (Gemini.hasVoice() || Array.isArray(window.__financeAudio)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      prep = makeFinanceAudio(items, finState.lang, audioCtx, function (ii, total, msg) {
        finSetProgress((ii / total) * 0.3, msg);
      }).then(function (a) {
        audio = a;
        voiceFailed = a.filter(function (x) { return !x.question && !x.answer; }).length;
      });
    }
    return prep.then(function () {
      return Render.renderFinanceVideo({
        items: items,
        lang: finState.lang,
        channel: finState.channel || 'One Studio',
        audio: audio,
        onProgress: function (frac, status) { finSetProgress(0.3 + frac * 0.7, status); }
      });
    }).then(function (result) {
      showFinanceResult(result, items);
      if (voiceFailed) toast('Voice failed for ' + voiceFailed + ' item(s) — those parts are silent.');
      else toast('Finance video ready.');
      return result;
    }).catch(function (err) {
      finSetProgress(0, 'Render failed: ' + err.message);
      window.__financeRenderDone = { ok: false, error: err.message };
      console.error(err);
      return null;
    }).finally(function () {
      $('finMakeBtn').disabled = false;
      $('finPreviewBtn').disabled = false;
      if (audioCtx) audioCtx.close().catch(function () { /* ignore */ });
    });
  }

  /* ---------- init ---------- */

  function init() {
    loadUI();
    Bank.load();
    if (!Bank.count) Bank.loadSample(); // first run: sample set so it works immediately

    // New Video screen — restore UI state.
    $('videoTopic').value = '';
    $('top100Title').value = ui.top100Title;
    updateTop100TitleRow();
    $('topicValue').textContent = ui.topic;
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

    $('topicRow').addEventListener('click', function () {
      var p = $('topicPicker');
      var willShow = p.hidden;
      closePickers();
      p.hidden = !willShow;
      if (willShow) renderTopicList();
    });
    $('questionsRow').addEventListener('click', function () {
      var p = $('questionsPicker');
      var willShow = p.hidden;
      closePickers();
      p.hidden = !willShow;
      if (willShow) renderQuestionList();
    });
    $('templateRow').addEventListener('click', function () {
      var p = $('templatePicker');
      var willShow = p.hidden;
      closePickers();
      p.hidden = !willShow;
      if (willShow) renderTemplateList();
    });

    $('questionCount').addEventListener('change', function () {
      ui.count = Math.max(1, Math.min(100, parseInt($('questionCount').value, 10) || 10));
      $('questionCount').value = ui.count;
      saveUI(); updateQuestionsRow(); renderQuestionList();
    });
    $('top100Title').addEventListener('input', function () {
      ui.top100Title = $('top100Title').value;
      saveUI();
    });
    $('shuffleQuestions').addEventListener('change', function () {
      ui.shuffle = $('shuffleQuestions').checked;
      saveUI(); renderQuestionList();
    });

    $('moreToggle').addEventListener('click', function () {
      var panel = $('morePanel');
      var open = !panel.classList.contains('open');
      panel.classList.toggle('open', open);
      $('moreToggle').setAttribute('aria-expanded', String(open));
    });

    document.querySelectorAll('[data-format]').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.format = b.getAttribute('data-format');
        document.querySelectorAll('[data-format]').forEach(function (x) {
          x.setAttribute('aria-pressed', String(x === b));
        });
        saveUI();
      });
    });

    function bindSwitch(id, key) {
      $(id).addEventListener('click', function () {
        ui[key] = !ui[key];
        $(id).setAttribute('aria-checked', String(ui[key]));
        saveUI();
      });
    }
    bindSwitch('swSpeakLetter', 'speakLetter');
    bindSwitch('swSpeakNumber', 'speakNumber');
    bindSwitch('swSpeakOptions', 'speakOptions');

    $('thinkTime').addEventListener('change', function () {
      ui.thinkTime = normalizeThinkTime($('thinkTime').value);
      $('thinkTime').value = ui.thinkTime;
      saveUI();
    });

    $('voiceCheckBtn').addEventListener('click', function () {
      var out = $('voiceCheckResult');
      if (!Gemini.hasVoice()) { out.textContent = 'No voice password set — add one in Settings to hear a voice check.'; return; }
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
      var picked = Bank.pick(1, ui.topic, ui.shuffle);
      if (!picked.length) { toast('No questions — load the sample set or import a CSV first.'); return; }
      runRender(picked, 'Preview');
    });

    $('makeVideoBtn').addEventListener('click', function () {
      var picked = Bank.pick(ui.count, ui.topic, ui.shuffle);
      runRender(picked, 'Making video');
    });

    // Bank section.
    $('csvFile').addEventListener('change', function () {
      var file = $('csvFile').files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var result = Bank.importCSVText(String(reader.result || ''));
        if (result.questions.length) {
          toast('Imported ' + result.questions.length + ' questions.' +
            (result.errors.length ? ' ' + result.errors.length + ' row(s) skipped.' : ''));
        } else {
          toast('Import failed: ' + (result.errors[0] || 'no questions found.'));
        }
        renderBank();
      };
      reader.readAsText(file);
      $('csvFile').value = '';
    });
    $('loadSampleBtn').addEventListener('click', function () {
      Bank.loadSample();
      renderBank();
      toast('Sample set loaded — 10 Class 9 Chemistry questions.');
    });
    $('clearBankBtn').addEventListener('click', function () {
      Bank.clear();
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
    $('voicePassword').value = Gemini.getPassword();
    $('voicePassword').addEventListener('input', function () { Gemini.setPassword($('voicePassword').value.trim()); });
    $('voicePassword').addEventListener('change', refreshKeyBoxes);
    refreshKeyBoxes();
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
    $('geminiKey').addEventListener('input', function () { Gemini.setKey($('geminiKey').value.trim()); });
    $('voiceSelect').addEventListener('change', function () { Gemini.setVoice($('voiceSelect').value); });
    $('modelSelect').addEventListener('change', function () { Gemini.setModel($('modelSelect').value); });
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
      b.addEventListener('click', function () {
        finState.lang = b.getAttribute('data-fin-lang');
        document.querySelectorAll('[data-fin-lang]').forEach(function (x) {
          x.setAttribute('aria-pressed', String(x === b));
        });
        finSaveState(); finUpdateCount();
      });
    });
    ['finChannel', 'finItemsUr', 'finItemsEn'].forEach(function (id) {
      $(id).addEventListener('input', function () { finSaveState(); finUpdateCount(); });
    });
    $('finPreviewBtn').addEventListener('click', function () {
      var parsed = finActiveItems();
      if (!parsed.items.length) { toast('No finance items — type 8–10 lines first.'); return; }
      runFinanceRender(parsed.items.slice(0, 1), 'Preview');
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
      var done = function () { toast('Payload copied — paste it into the workflow dispatch.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(payload).then(done, function () { toast('Copy failed — select the text manually.'); });
      } else {
        $('finPayload').select();
        try { document.execCommand('copy'); done(); } catch (e) { toast('Copy failed — select the text manually.'); }
      }
    });
    finUpdateCount();

    renderBank();
    renderTemplateList();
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
