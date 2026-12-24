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
    pickMode: 'auto',
    design: { bg: '', optStyle: '', timerStyle: '' }
  };

  // Owner order 2026-12-24: think time is a pick of 3, 5 or
  // 10 seconds only — what Settings shows is exactly what the
  // video countdown uses (no hidden 10s default anywhere).
  function normalizeThinkTime(value) {
    var n = parseInt(value, 10);
    return (n === 3 || n === 5 || n === 10) ? n : 5;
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
  var currentView = 'dashboard';
  // Design Studio mock state (applied 2026-12-24): tab, category,
  // page — templates 12-12 ke pages mein, scrolling khatam.
  var designTab = 'template';
  var designCat = 'all';
  var designPage = 0;
  var designPlayTimer = null;
  var keyEditingSlot = '';

  function loadJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* blocked */ }
  }
  function questionKey(q) {
    return [(q.domain || q.certificate || ''), q.question, (q.options || []).join('|')].join('::');
  }
  function selectionSet() { return loadJSON(SELECTION_KEY, []); }
  function setSelection(list) { saveJSON(SELECTION_KEY, list); }
  function isSelected(q) { return selectionSet().indexOf(questionKey(q)) >= 0; }
  function reviewMap() { return loadJSON(REVIEW_KEY, {}); }
  function questionStatus(q) {
    var decided = reviewMap()[questionKey(q)];
    if (decided === 'verified' || decided === 'flagged') return decided;
    if (q.notes && /flag|doubt|check/i.test(q.notes)) return 'flagged';
    return (q.source && q.explanation) ? 'verified' : 'draft';
  }
  function setQuestionStatus(q, status) {
    var map = reviewMap();
    map[questionKey(q)] = status;
    saveJSON(REVIEW_KEY, map);
    Bank.save(); // review faisla bhi Cloudflare bank ke saath jata hai
  }
  function videoHistory() { return loadJSON(VIDEOS_KEY, []); }
  function addVideoHistory(entry) {
    var list = videoHistory();
    list.unshift(entry);
    saveJSON(VIDEOS_KEY, list.slice(0, 60));
    renderDashboard();
    renderVideos();
  }
  function esc(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function topicOf(q) { return (q.domain || q.certificate || 'General').trim() || 'General'; }

  // The questions a video will actually use, by pick mode.
  function pickedQuestions() {
    if (ui.pickMode === 'manual') {
      var keys = selectionSet();
      var manual = Bank.all.filter(function (q) { return keys.indexOf(questionKey(q)) >= 0; });
      if (manual.length) return manual;
    }
    var pool = Bank.pick(100000, ui.topic, ui.pickMode === 'shuffle' || ui.shuffle)
      .filter(function (q) { return questionStatus(q) !== 'flagged'; });
    return pool.slice(0, Math.max(1, ui.count || 10));
  }
  function voiceRequestsFor(count) { return Math.max(1, Math.ceil(count / 5)); }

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
      status.textContent = !Gemini.getPassword()
        ? 'Write voice password first'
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
          if (!Gemini.getPassword()) {
            keyBoxesResult('Pehle oopar Voice password likhen, phir Delete karen.');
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
          if (!Gemini.getPassword()) {
            keyBoxesResult('Pehle oopar Voice password likhen, phir key ' +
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
        if (!Gemini.getPassword()) return 'Pehle oopar Voice password likhen.';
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
        renderTopicChips();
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

  function updateQuestionsRow() {
    var picked = pickedQuestions();
    $('questionsValue').textContent = picked.length + ' selected · ' + Bank.count + ' in bank';
    var math = $('sceneMath');
    if (math) {
      math.innerHTML = '<b>' + picked.length + ' sawal</b> · think time <b>' + ui.thinkTime +
        ' sec</b> har sawal · countdown kul <b>' + (picked.length * ui.thinkTime) + ' sec</b>';
    }
    var batch = $('batchBox');
    if (batch) {
      batch.innerHTML = 'Awaz: <b>' + picked.length + ' sawal = ' + voiceRequestsFor(picked.length) +
        ' Gemini request' + (voiceRequestsFor(picked.length) === 1 ? '' : 's') +
        '</b> (5 sawal = 1 request, intro/outro shamil)';
    }
    renderLivePreview();
  }

  function renderQuestionList() {
    var list = $('questionList');
    list.innerHTML = '';
    var picked = pickedQuestions();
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

  function shownBankQuestions() {
    var text = bankSearchText.trim().toLowerCase();
    return Bank.all.map(function (q, i) { return { q: q, index: i }; }).filter(function (row) {
      if (bankTopic !== 'All topics' && topicOf(row.q) !== bankTopic) return false;
      if (bankFilter !== 'all' && questionStatus(row.q) !== bankFilter) return false;
      if (!text) return true;
      return (row.q.question + ' ' + topicOf(row.q) + ' ' + row.q.options.join(' '))
        .toLowerCase().indexOf(text) >= 0;
    });
  }

  // Owner order 2026-12-24: bank topic-wise. Topic chips on top
  // (All + har topic apni count ke sath), phir har topic ka apna
  // section — header mein count, selected count, Select/Clear topic
  // aur band/kholne ka chevron. Sawal ki line poori chauraai leti
  // hai; Use/Edit chhote pill button meta line ke daayein hain.
  function renderBankTopicChips() {
    var wrap = $('bankTopicChips');
    if (!wrap) return;
    var counts = {};
    Bank.all.forEach(function (q) { counts[topicOf(q)] = (counts[topicOf(q)] || 0) + 1; });
    var topics = Object.keys(counts).sort(function (a, b) { return a.localeCompare(b); });
    if (bankTopic !== 'All topics' && topics.indexOf(bankTopic) < 0) bankTopic = 'All topics';
    wrap.innerHTML = '';
    ['All topics'].concat(topics).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'topic-chip' + (bankTopic === t ? ' active' : '');
      b.setAttribute('aria-pressed', String(bankTopic === t));
      b.innerHTML = esc(t) + ' <span class="n">' + (t === 'All topics' ? Bank.count : counts[t]) + '</span>';
      b.addEventListener('click', function () { bankTopic = t; renderBank(); });
      wrap.appendChild(b);
    });
  }

  function bankQuestionRow(row, localNo) {
    var q = row.q;
    var status = questionStatus(q);
    var div = document.createElement('div');
    div.className = 'qrow' + (isSelected(q) ? ' selected' : '');
    div.innerHTML =
      '<input type="checkbox" class="tick" aria-label="Select question" ' + (isSelected(q) ? 'checked' : '') + ' />' +
      '<div class="body"><div class="q">' + localNo + '. ' + esc(q.question) + '</div>' +
      '<div class="opts"><span><b>A)</b> ' + esc(q.options[0]) + '</span><span><b>B)</b> ' + esc(q.options[1]) +
      '</span><span><b>C)</b> ' + esc(q.options[2]) + '</span><span><b>D)</b> ' + esc(q.options[3]) + '</span></div>' +
      '<div class="meta"><span class="badge ' + status + '">' + status + '</span>' +
      '<span class="badge ready">Answer: ' + esc(q.correct) + '</span>' +
      '<span class="acts"><button type="button" class="mini-btn use-one" title="Use in video">▶ Use</button>' +
      '<button type="button" class="mini-btn edit-one" title="Edit question">✎ Edit</button></span></div></div>';
    div.querySelector('input[type=checkbox]').addEventListener('change', function (ev) {
      var keys = selectionSet();
      var key = questionKey(q);
      if (ev.target.checked && keys.indexOf(key) < 0) keys.push(key);
      if (!ev.target.checked) keys = keys.filter(function (k) { return k !== key; });
      setSelection(keys);
      renderBank();
    });
    div.querySelector('.use-one').addEventListener('click', function () {
      var keys = selectionSet();
      if (keys.indexOf(questionKey(q)) < 0) keys.push(questionKey(q));
      setSelection(keys);
      ui.pickMode = 'manual';
      saveUI(); syncPickSeg(); renderBank();
      showView('new');
      toast('Sawal select ho gaya — Manual pick mein hai.');
    });
    div.querySelector('.edit-one').addEventListener('click', function () { openQuestionForm(row.index); });
    return div;
  }

  function renderBank() {
    renderBankTopicChips();
    var rows = shownBankQuestions();
    var topicCount = Bank.topics().length;
    $('bankSummary').textContent = Bank.count + ' question' + (Bank.count === 1 ? '' : 's') +
      ' · ' + topicCount + ' topic' + (topicCount === 1 ? '' : 's') +
      (rows.length !== Bank.count ? ' · showing ' + rows.length : '') + '.';
    if ($('bankCloudStatus')) $('bankCloudStatus').textContent = Bank.cloudStatusText();
    var list = $('bankRows');
    list.innerHTML = '';
    if (!rows.length) {
      list.innerHTML = '<p class="empty">Is topic/filter/search mein koi sawal nahi. Sample load karein ya CSV import karein.</p>';
    }
    // Group by topic, topics A–Z, sawal apne asal order mein.
    var groups = {};
    var order = [];
    rows.forEach(function (row) {
      var t = topicOf(row.q);
      if (!groups[t]) { groups[t] = []; order.push(t); }
      groups[t].push(row);
    });
    order.sort(function (a, b) { return a.localeCompare(b); });
    var shownTotal = 0;
    order.forEach(function (topic) {
      var groupRows = groups[topic];
      var selectedInTopic = groupRows.filter(function (r) { return isSelected(r.q); }).length;
      var section = document.createElement('div');
      section.className = 'topic-section';
      var collapsed = !!bankCollapsedTopics[topic];
      var head = document.createElement('div');
      head.className = 'topic-head';
      head.innerHTML =
        '<button type="button" class="topic-toggle" aria-expanded="' + String(!collapsed) + '">' +
        '<span class="topic-name">' + esc(topic) + '</span>' +
        '<span class="topic-count">' + groupRows.length + ' question' + (groupRows.length === 1 ? '' : 's') +
        (selectedInTopic ? ' · ' + selectedInTopic + ' selected' : '') + '</span>' +
        '<span class="chev">' + (collapsed ? '›' : '⌄') + '</span></button>' +
        '<button type="button" class="mini-btn topic-select">' +
        (selectedInTopic === groupRows.length ? 'Clear topic' : 'Select topic') + '</button>';
      head.querySelector('.topic-toggle').addEventListener('click', function () {
        bankCollapsedTopics[topic] = !bankCollapsedTopics[topic];
        renderBank();
      });
      head.querySelector('.topic-select').addEventListener('click', function () {
        var keys = selectionSet();
        var allOn = selectedInTopic === groupRows.length;
        groupRows.forEach(function (r) {
          var key = questionKey(r.q);
          if (allOn) keys = keys.filter(function (k) { return k !== key; });
          else if (keys.indexOf(key) < 0) keys.push(key);
        });
        setSelection(keys);
        renderBank();
      });
      section.appendChild(head);
      if (!collapsed) {
        groupRows.forEach(function (row, i) {
          if (shownTotal >= 200) return;
          shownTotal++;
          section.appendChild(bankQuestionRow(row, i + 1));
        });
      }
      list.appendChild(section);
    });
    if (rows.length > 200) {
      var more = document.createElement('p');
      more.className = 'muted';
      more.textContent = '…aur ' + (rows.length - 200) + ' sawal (topic ya search se kam karein).';
      list.appendChild(more);
    }
    var selected = selectionSet().length;
    $('selectedCount').textContent = selected + ' selected';
    $('bankSelectionBar').hidden = selected === 0;
    $('selectionBarText').textContent = selected + ' selected';
    var shownKeys = rows.map(function (r) { return questionKey(r.q); });
    var shownSelected = shownKeys.filter(function (k) { return selectionSet().indexOf(k) >= 0; }).length;
    var allBox = $('selectAllShown');
    allBox.checked = shownKeys.length > 0 && shownSelected === shownKeys.length;
    allBox.indeterminate = shownSelected > 0 && shownSelected < shownKeys.length;
    renderTopicList();
    renderTopicChips();
    updateQuestionsRow();
    renderQuestionList();
    renderReview();
    renderDashboard();
  }

  function openQuestionForm(index) {
    editingIndex = typeof index === 'number' ? index : -1;
    var q = editingIndex >= 0 ? Bank.all[editingIndex] : null;
    $('addQuestionTitle').textContent = q ? 'Edit question' : 'Add question';
    $('aqTopic').value = q ? topicOf(q) : (ui.topic === 'All topics' ? '' : ui.topic);
    $('aqQuestion').value = q ? q.question : '';
    $('aqA').value = q ? q.options[0] : '';
    $('aqB').value = q ? q.options[1] : '';
    $('aqC').value = q ? q.options[2] : '';
    $('aqD').value = q ? q.options[3] : '';
    $('aqCorrect').value = q ? q.correct : 'A';
    $('aqExplanation').value = q ? (q.explanation || '') : '';
    $('addQuestionCard').hidden = false;
    $('addQuestionCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderReview() {
    var wrap = $('reviewRows');
    if (!wrap) return;
    var queue = Bank.all.filter(function (q) { return questionStatus(q) !== 'verified'; });
    ['navReviewCount', 'sheetReviewCount'].forEach(function (id) {
      if ($(id)) $(id).textContent = queue.length;
    });
    if ($('navBankCount')) $('navBankCount').textContent = Bank.count;
    wrap.innerHTML = '';
    if (!queue.length) {
      wrap.innerHTML = '<p class="empty">Review queue khaali hai — tamam sawal verified hain. ✓</p>';
      return;
    }
    queue.slice(0, 100).forEach(function (q) {
      var status = questionStatus(q);
      var div = document.createElement('div');
      div.className = 'qrow';
      div.innerHTML = '<div class="body"><div class="q">' + esc(q.question) + '</div>' +
        '<div class="opts">A) ' + esc(q.options[0]) + ' · B) ' + esc(q.options[1]) +
        ' · C) ' + esc(q.options[2]) + ' · D) ' + esc(q.options[3]) + '</div>' +
        '<div class="meta"><span class="badge topic">' + esc(topicOf(q)) + '</span>' +
        '<span class="badge ' + status + '">' + status + '</span>' +
        '<span class="badge ready">Answer: ' + esc(q.correct) + '</span>' +
        (q.explanation ? '<span class="muted">' + esc(q.explanation) + '</span>' : '<span class="muted">Explanation nahi hai</span>') +
        '</div></div>' +
        '<div class="acts"><button type="button" class="btn small primary keep">Keep ✓</button>' +
        '<button type="button" class="btn small danger reject">Reject</button></div>';
      div.querySelector('.keep').addEventListener('click', function () {
        setQuestionStatus(q, 'verified');
        toast('Verified — ab video mein chalega.');
        renderBank();
      });
      div.querySelector('.reject').addEventListener('click', function () {
        setQuestionStatus(q, 'flagged');
        toast('Flagged — auto-pick se bahir, delete nahi hua.');
        renderBank();
      });
      wrap.appendChild(div);
    });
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
      card.innerHTML = '<div class="thumb">MONEY QUIZ<br/>' + esc(v.topic || 'Quiz') + '</div>' +
        '<b>' + esc(v.title || v.topic || 'Quiz video') + '</b>' +
        '<div class="meta">' + v.count + ' sawal · ' + esc(v.template || '') + ' · ' +
        (v.durationSec ? Math.round(v.durationSec) + ' sec · ' : '') + esc(v.date || '') + '</div>' +
        '<div class="acts"><button type="button" class="btn navy dl">Download</button>' +
        '<div class="row2"><button type="button" class="btn re">Re-render</button>' +
        '<button type="button" class="btn shorts">Shorts</button></div></div>';
      card.querySelector('.dl').addEventListener('click', function () {
        var dl = $('downloadBtn');
        if (v.session && dl && !dl.hidden && dl.href) { dl.click(); }
        else toast('Ye video purane session ki hai — file browser mein save nahi rehti. Re-render se dobara banayen.');
      });
      card.querySelector('.re').addEventListener('click', function () {
        if (v.topic) { $('videoTopic').value = v.topic; }
        if (v.count) { ui.count = v.count; $('questionCount').value = v.count; syncCountSeg(); }
        saveUI(); updateQuestionsRow(); showView('new');
        toast('Wahi settings New Video mein laga di hain — Make Video dabayen.');
      });
      card.querySelector('.shorts').addEventListener('click', function () {
        ui.count = Math.min(10, v.count || 10);
        $('questionCount').value = ui.count;
        syncCountSeg(); saveUI(); updateQuestionsRow(); showView('new');
        toast('Shorts ke liye ' + ui.count + ' sawal set kar diye (9:16 vertical).');
      });
      grid.appendChild(card);
    });
  }

  function renderDashboard() {
    var stats = $('dashStats');
    if (!stats) return;
    var verified = Bank.all.filter(function (q) { return questionStatus(q) === 'verified'; }).length;
    var queue = Bank.count - verified;
    var videos = videoHistory();
    var picked = pickedQuestions().length;
    stats.innerHTML =
      '<div class="stat"><div class="k">Question Bank</div><div class="v">' + Bank.count + '</div><div class="d">' + Bank.topics().length + ' topics</div></div>' +
      '<div class="stat"><div class="k">Verified</div><div class="v">' + verified + '</div><div class="d">' + queue + ' review mein</div></div>' +
      '<div class="stat"><div class="k">Videos bani</div><div class="v">' + videos.length + '</div><div class="d">is browser mein</div></div>' +
      '<div class="stat"><div class="k">Agli video</div><div class="v">' + picked + ' <small>sawal</small></div><div class="d">' + voiceRequestsFor(picked) + ' Gemini requests · think ' + ui.thinkTime + 's</div></div>';
    var quick = $('quickTopics');
    quick.innerHTML = '';
    ['Real Estate', 'Insurance', 'Personal Finance'].concat(Bank.topics()).filter(function (t, i, a) {
      return a.indexOf(t) === i;
    }).slice(0, 8).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (ui.topic === t ? ' active' : '');
      b.textContent = t;
      b.addEventListener('click', function () {
        ui.topic = Bank.topics().indexOf(t) >= 0 ? t : 'All topics';
        $('videoTopic').value = t;
        $('topicValue').textContent = ui.topic;
        saveUI(); renderTopicList(); renderTopicChips(); updateQuestionsRow(); renderDashboard();
        showView('new');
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

  function renderTopicChips() {
    var wrap = $('topicChips');
    if (!wrap) return;
    wrap.innerHTML = '';
    ['All topics'].concat(Bank.topics()).forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (ui.topic === t ? ' active' : '');
      b.textContent = t;
      b.addEventListener('click', function () {
        ui.topic = t;
        if (t !== 'All topics') $('videoTopic').value = t;
        $('topicValue').textContent = t;
        saveUI(); renderTopicList(); renderTopicChips(); updateQuestionsRow(); renderDashboard();
      });
      wrap.appendChild(b);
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
    var topic = ($('videoTopic') && $('videoTopic').value.trim()) || ui.topic;
    // Sirf jo screen khuli hai usi ka aik preview banta hai —
    // pehle dono (New + Design) har click par bante thay.
    var imgId = currentView === 'design' ? 'designPreview'
      : currentView === 'new' ? 'livePreview' : '';
    var img = imgId ? $(imgId) : null;
    if (img && q) {
      try { img.src = Render.previewFrameDataURL(q, ui.template, topic, ui.thinkTime, ui.design); }
      catch (e) { /* preview is best-effort */ }
    }
    var cap = $('previewCaption');
    if (cap && q) cap.textContent = 'Live preview — ' + ui.template + ' · sawal ' +
      ((previewIndex % Math.max(1, picked.length)) + 1) + '/' + picked.length + ' · think ' + ui.thinkTime + 's';
    renderDesignMeta();
  }

  var VIEW_TITLES = {
    dashboard: ['Dashboard', 'Money Quiz — Real Estate & Insurance practice questions'],
    new: ['New Video', 'Topic, sawal, think time, awaz — phir Make Video'],
    bank: ['Question Bank', 'Search, filter, multiple selection, import/export'],
    review: ['Review Queue', 'Draft/flagged sawal verify karein'],
    videos: ['My Videos', 'Is browser mein bani hui videos'],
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
      b.classList.toggle('active', b.getAttribute('data-nav') === name);
    });
    var titles = VIEW_TITLES[name] || [name, ''];
    $('pageTitle').textContent = titles[0];
    $('pageSub').textContent = titles[1];
    if ($('moreBtn')) $('moreBtn').classList.toggle('active',
      ['review', 'design', 'finance', 'settings'].indexOf(name) >= 0);
    $('moreSheet').hidden = true;
    $('sheetBackdrop').hidden = true;
    $('mainScroll').scrollTop = 0;
    if (name === 'dashboard') renderDashboard();
    if (name === 'bank') { renderBank(); Bank.syncIfStale(); }
    if (name === 'review') renderReview();
    if (name === 'videos') renderVideos();
    if (name === 'design') {
      // Design khulte hi Template tab, selected template wale page par.
      designTab = 'template';
      designCat = 'all';
      var meta = Render.templateMeta();
      var idx = meta.map(function (t) { return t.name; }).indexOf(ui.template);
      designPage = idx >= 0 ? Math.floor(idx / 12) : 0;
      renderDesignStudio(); renderLivePreview();
    }
    if (name === 'new') renderLivePreview();
  }

  function syncThinkSegs() {
    document.querySelectorAll('#thinkSeg button, #thinkSeg2 button').forEach(function (b) {
      var on = parseInt(b.getAttribute('data-think'), 10) === ui.thinkTime;
      b.classList.toggle('active', on);
      b.classList.toggle('gold-on', on);
    });
    if ($('thinkTime')) $('thinkTime').value = ui.thinkTime;
  }
  function syncCountSeg() {
    document.querySelectorAll('#countSeg button').forEach(function (b) {
      var v = b.getAttribute('data-count');
      b.classList.toggle('active', v !== 'custom' && parseInt(v, 10) === ui.count);
    });
  }
  function syncPickSeg() {
    document.querySelectorAll('#pickSeg button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-pick') === ui.pickMode);
    });
    var hint = $('pickHint');
    if (hint) hint.textContent = ui.pickMode === 'manual'
      ? 'Manual: Bank mein select kiye hue ' + selectionSet().length + ' sawal chalenge.'
      : ui.pickMode === 'shuffle'
        ? 'Shuffle: topic ke sawal ultay-seedhay order mein.'
        : 'Auto: bank se pehle sawal, flagged sawal shamil nahi.';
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
    // Saved looks (zyada se zyada 4 naye; purane zyada hon to woh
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
    addVideoHistory({
      title: ($('videoTopic').value.trim() || ui.topic) + ' — ' + questions.length + ' Questions',
      topic: $('videoTopic').value.trim() || ui.topic,
      count: questions.length,
      template: ui.template,
      durationSec: result.durationMs / 1000,
      date: new Date().toLocaleDateString(),
      session: true
    });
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
        design: ui.design,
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
    addVideoHistory({
      title: 'Finance Number Questions — ' + items.length,
      topic: 'Finance', count: items.length, template: 'Finance',
      durationSec: result.durationMs / 1000,
      date: new Date().toLocaleDateString(), session: false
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

  function initShell() {
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () { showView(b.getAttribute('data-nav')); });
    });
    $('moreBtn').addEventListener('click', function () {
      var sheet = $('moreSheet');
      var open = sheet.hidden;
      sheet.hidden = !open;
      $('sheetBackdrop').hidden = !open;
    });
    $('sheetBackdrop').addEventListener('click', function () {
      if ($('moreBtn')) $('moreBtn').classList.toggle('active',
      ['review', 'design', 'finance', 'settings'].indexOf(name) >= 0);
    $('moreSheet').hidden = true;
      $('sheetBackdrop').hidden = true;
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
          $('questionsPicker').hidden = false;
          $('questionCount').focus();
          return;
        }
        ui.count = parseInt(v, 10);
        $('questionCount').value = ui.count;
        if (ui.pickMode === 'manual') ui.pickMode = 'auto';
        saveUI(); syncCountSeg(); syncPickSeg(); updateQuestionsRow(); renderQuestionList();
      });
    });
    document.querySelectorAll('#pickSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.pickMode = b.getAttribute('data-pick');
        if (ui.pickMode === 'manual' && !selectionSet().length) {
          toast('Pehle Bank mein sawal select karein.');
          showView('bank');
        }
        saveUI(); syncPickSeg(); updateQuestionsRow(); renderQuestionList();
      });
    });
    $('videoTopic').addEventListener('input', renderLivePreview);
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
      var topic = ($('videoTopic') && $('videoTopic').value.trim()) || ui.topic;
      var img = $('designPreview');
      var btn = $('designPlayBtn');
      var left = ui.thinkTime;
      function frame(phase, countdownLeft) {
        try {
          img.src = Render.previewFrameDataURL(q, ui.template, topic,
            ui.thinkTime, ui.design, phase, countdownLeft);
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
      if (looks.length >= 4) {
        toast('Zyada se zyada 4 looks — pehle aik delete karein.');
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
      Gemini.setPassword($('voicePassword').value.trim());
      Gemini.setKey($('geminiKey').value.trim());
      Gemini.setVoice($('voiceSelect').value);
      Gemini.setModel($('modelSelect').value);
      refreshKeyBoxes();
      Bank.syncFromCloud(); // password lagte hi bank Cloudflare se aata hai
      toast('Settings save ho gayin.');
    });
    window.addEventListener('one-studio-bank-updated', function () {
      renderBank();
      renderDashboard();
      renderTopicList();
      updateQuestionsRow();
    });
    if ($('bankCloudRefreshBtn')) {
      $('bankCloudRefreshBtn').addEventListener('click', function () {
        Bank.syncFromCloud().then(function (ok) {
          toast(ok ? 'Bank Cloudflare se aa gaya — ' + Bank.count + ' sawal.'
                   : 'Cloudflare bank nahi aaya. ' + Bank.cloudStatusText());
        });
      });
    }
    // Bank toolbar / selection
    $('bankSearch').addEventListener('input', function () {
      bankSearchText = $('bankSearch').value;
      renderBank();
    });
    document.querySelectorAll('#bankFilter button').forEach(function (b) {
      b.addEventListener('click', function () {
        bankFilter = b.getAttribute('data-filter');
        document.querySelectorAll('#bankFilter button').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
        renderBank();
      });
    });
    $('selectAllShown').addEventListener('change', function (ev) {
      var keys = selectionSet();
      shownBankQuestions().forEach(function (row) {
        var key = questionKey(row.q);
        if (ev.target.checked && keys.indexOf(key) < 0) keys.push(key);
        if (!ev.target.checked) keys = keys.filter(function (k) { return k !== key; });
      });
      setSelection(keys);
      renderBank();
    });
    $('clearSelectionBtn').addEventListener('click', function () {
      setSelection([]);
      renderBank();
    });
    $('useSelectedBtn').addEventListener('click', function () {
      var selected = selectionSet().length;
      if (!selected) return;
      ui.pickMode = 'manual';
      ui.count = selected;
      $('questionCount').value = selected;
      var topics = {};
      Bank.all.forEach(function (q) {
        if (isSelected(q)) topics[topicOf(q)] = true;
      });
      var names = Object.keys(topics);
      if (names.length === 1) { ui.topic = names[0]; $('videoTopic').value = names[0]; }
      else if (names.length > 1) toast(selected + ' sawal select hain — topics mixed hain (' + names.join(', ') + ').');
      $('topicValue').textContent = ui.topic;
      saveUI(); syncPickSeg(); syncCountSeg(); renderTopicChips(); updateQuestionsRow();
      showView('new');
    });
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
    $('aqCancelBtn').addEventListener('click', function () { $('addQuestionCard').hidden = true; });
    $('aqSaveBtn').addEventListener('click', function () {
      var q = {
        certificate: '', domain: $('aqTopic').value.trim() || 'General', objective: '',
        question: $('aqQuestion').value.trim(),
        options: [$('aqA').value.trim(), $('aqB').value.trim(), $('aqC').value.trim(), $('aqD').value.trim()],
        correct: $('aqCorrect').value,
        explanation: $('aqExplanation').value.trim(),
        source: '', formulanames: '', formulanamesur: '', notes: ''
      };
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
      var picked = pickedQuestions().slice(0, 1);
      if (!picked.length) { toast('No questions — load the sample set or import a CSV first.'); return; }
      runRender(picked, 'Preview');
    });

    $('makeVideoBtn').addEventListener('click', function () {
      var picked = pickedQuestions();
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
      if (!window.confirm('Sample set load karne se maujooda bank badal jayega — Cloudflare wala bank bhi. Pakka?')) return;
      Bank.loadSample();
      renderBank();
      toast('Sample set loaded — 10 Class 9 Chemistry questions.');
    });
    $('clearBankBtn').addEventListener('click', function () {
      if (!window.confirm('Poora bank clear ho jayega — Cloudflare wala bank bhi. Pakka?')) return;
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

    initShell();
    renderBank();
    renderTemplateList();
    renderVideos();
    syncThinkSegs(); syncCountSeg(); syncPickSeg(); syncSwitches();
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
