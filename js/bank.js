/* One Studio Web v1 — question bank.
   CSV import (same header as the Android app CSVs), localStorage
   persistence, and a built-in sample set of 10 Class 9 Chemistry
   questions so the app works with no import. No dependencies. */

(function () {
  'use strict';

  var STORAGE_KEY = 'one-studio-web-bank-v1';

  // App CSV header, in order.
  var HEADER = [
    'certificate', 'domain', 'objective', 'question',
    'option_a', 'option_b', 'option_c', 'option_d',
    'correct', 'explanation', 'source',
    'formulanames', 'formulanamesur', 'notes'
  ];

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
      } else if (c === '"') {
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
    if (/[",\n\r]/.test(value)) return '"' + value.replace(/"/g, '""') + '"';
    return value;
  }

  function rowsToQuestions(rows) {
    if (!rows.length) return { questions: [], errors: ['Empty file.'] };
    var header = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var idx = {};
    HEADER.forEach(function (name) { idx[name] = header.indexOf(name); });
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
      var correct = get('correct').toUpperCase().replace(/[^A-D]/g, '').charAt(0);
      if (!correct) { errors.push('Row ' + (r + 1) + ': no valid correct letter (A–D), skipped.'); continue; }
      var options = [get('option_a'), get('option_b'), get('option_c'), get('option_d')];
      if (options.some(function (o) { return !o; })) {
        errors.push('Row ' + (r + 1) + ': missing option text, skipped.'); continue;
      }
      questions.push({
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
        notes: get('notes')
      });
    }
    return { questions: questions, errors: errors };
  }

  function questionsToCSV(questions) {
    var lines = [HEADER.join(',')];
    questions.forEach(function (q) {
      var vals = [
        q.certificate, q.domain, q.objective, q.question,
        q.options[0], q.options[1], q.options[2], q.options[3],
        q.correct, q.explanation, q.source,
        q.formulanames, q.formulanamesur, q.notes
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

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) bank = parsed.filter(function (q) {
          return q && q.question && Array.isArray(q.options) && q.options.length === 4 && q.correct;
        });
      }
    } catch (e) { bank = []; }
    return bank.slice();
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(bank)); } catch (e) { /* storage full/blocked */ }
  }

  function importCSVText(text) {
    var result = rowsToQuestions(parseCSV(text));
    if (result.questions.length) {
      bank = result.questions;
      save();
    }
    return result;
  }

  function loadSample() {
    bank = SAMPLE.map(function (q) { return JSON.parse(JSON.stringify(q)); });
    save();
    return bank.slice();
  }

  function clear() { bank = []; save(); }

  function add(q) { bank.push(q); save(); return bank.slice(); }

  function replaceAt(index, q) {
    if (index >= 0 && index < bank.length) { bank[index] = q; save(); }
    return bank.slice();
  }

  function topics() {
    var seen = {};
    bank.forEach(function (q) {
      var t = (q.domain || q.certificate || 'General').trim() || 'General';
      seen[t] = true;
    });
    return Object.keys(seen).sort();
  }

  function pick(count, topic, shuffle) {
    var pool = bank.filter(function (q) {
      return !topic || topic === 'All topics' ||
        (q.domain || q.certificate || 'General') === topic;
    });
    if (shuffle) {
      pool = pool.slice();
      for (var i = pool.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
    }
    return pool.slice(0, Math.max(1, count || 10));
  }

  window.OneStudioBank = {
    HEADER: HEADER,
    load: load,
    save: save,
    importCSVText: importCSVText,
    questionsToCSV: questionsToCSV,
    loadSample: loadSample,
    clear: clear,
    add: add,
    replaceAt: replaceAt,
    topics: topics,
    pick: pick,
    sampleCSV: function () { return questionsToCSV(SAMPLE); },
    get all() { return bank.slice(); },
    get count() { return bank.length; }
  };
})();
