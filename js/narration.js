/* One Studio Web v1 — narration rules, ported from the Android app
   (FormulaBox / NarrationGuard).
   Rules:
   - Speak the question, then each option by name, then the answer.
   - Formula names are spoken, never raw formulas (H2O -> "water").
   - Bond options are spoken as names: C-C -> carbon-carbon,
     Cl-Cl -> chlorine-chlorine, O-O -> oxygen-oxygen, F-F -> fluorine-fluorine
     (owner-caught bug 2026-12-09).
   - A question's own `formulanames` CSV field wins over the built-in map.
   - NarrationGuard check: flags any raw formula / bond token that survives
     the rewrite, so it can go to a review list instead of being spoken raw. */

(function () {
  'use strict';

  var FORMULA_NAMES = {
    'H2O': 'water', 'CO2': 'carbon dioxide', 'NaCl': 'sodium chloride',
    'HCl': 'hydrogen chloride', 'NH3': 'ammonia', 'CH4': 'methane',
    'H2SO4': 'sulfuric acid', 'H2O2': 'hydrogen peroxide',
    'NaOH': 'sodium hydroxide', 'CaCO3': 'calcium carbonate',
    'O2': 'oxygen', 'N2': 'nitrogen', 'H2': 'hydrogen',
    'Cl2': 'chlorine', 'F2': 'fluorine', 'O3': 'ozone',
    'HNO3': 'nitric acid', 'KOH': 'potassium hydroxide',
    'CaO': 'calcium oxide', 'MgO': 'magnesium oxide',
    'CO': 'carbon monoxide', 'SO2': 'sulfur dioxide'
  };

  var BOND_NAMES = {
    'C-C': 'carbon-carbon', 'Cl-Cl': 'chlorine-chlorine',
    'O-O': 'oxygen-oxygen', 'F-F': 'fluorine-fluorine',
    'H-H': 'hydrogen-hydrogen', 'N-N': 'nitrogen-nitrogen',
    'C=C': 'carbon-carbon double bond', 'O=O': 'oxygen-oxygen double bond',
    'N=N': 'nitrogen-nitrogen double bond',
    'C≡C': 'carbon-carbon triple bond', 'N≡N': 'nitrogen-nitrogen triple bond',
    'C-H': 'carbon-hydrogen', 'O-H': 'oxygen-hydrogen',
    'C-O': 'carbon-oxygen', 'C-Cl': 'carbon-chlorine', 'H-Cl': 'hydrogen-chlorine'
  };

  var DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five',
    'six', 'seven', 'eight', 'nine'];

  var LETTERS = ['A', 'B', 'C', 'D'];

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Replace bond tokens first (they contain '-' so they must win over
  // the plain-formula pass), then known formulas, then any leftover
  // formula-like token (letters + digits) digit-by-digit.
  function speakable(text, formulaName) {
    if (!text) return '';
    var out = String(text);

    Object.keys(BOND_NAMES).forEach(function (bond) {
      out = out.split(bond).join(BOND_NAMES[bond]);
    });

    if (formulaName) {
      // The CSV's own formula name applies to the question's formula.
      // We do not know which token it names, so it is applied by the
      // caller via `question.formulanames` only when the raw token is
      // present — handled in speakQuestionText below. Here it is a no-op
      // unless the caller passed the token as part of the text.
    }

    Object.keys(FORMULA_NAMES).forEach(function (formula) {
      var re = new RegExp('(?<![A-Za-z])' + escapeRegExp(formula) + '(?![A-Za-z0-9])', 'g');
      out = out.replace(re, FORMULA_NAMES[formula]);
    });

    // Leftover formula-like tokens, e.g. "C6H12O6": read digits as words.
    out = out.replace(/\b([A-Z][a-z]?(?:[0-9]+[A-Z]?[a-z]?)+)\b/g, function (tok) {
      return tok.replace(/[0-9]/g, function (d) { return ' ' + DIGIT_WORDS[+d]; }).replace(/\s+/g, ' ').trim();
    });

    return out;
  }

  // A question's formulanames field names the formula that appears in
  // that question. Apply it before the generic pass.
  function speakQuestionText(question) {
    var text = question.question;
    var name = (question.formulanames || '').trim();
    if (name) {
      // Find the formula token in the text that is NOT a known name yet:
      // any token with a digit in it. Replace the first such token.
      text = text.replace(/\b[A-Z][A-Za-z]*[0-9][A-Za-z0-9]*\b/, name);
      question.options.forEach(function () { /* options keep generic pass */ });
    }
    var spokenQ = speakable(text);
    var spokenOptions = question.options.map(function (opt) {
      return speakable(opt);
    });
    return { question: spokenQ, options: spokenOptions };
  }

  // App-style spoken script (Quiz Studio, owner order 2026-12-23:
  // awaz app ki tarah same). Three separate clips per question so the
  // timeline can put a gap between them, exactly like the app:
  //   question: "Question 7. <question>"
  //   options:  "A <x>. B <y>. C <z>. D <w>."
  //   answer:   "The correct answer is B: <y>. <explanation>"
  // settings: { speakNumber, speakOptions, speakLetter, index (0-based) }
  function buildQuestionLine(question, settings) {
    settings = settings || {};
    var parts = speakQuestionText(question);
    var lines = [];
    if (settings.speakNumber !== false) lines.push('Question ' + ((settings.index || 0) + 1) + '.');
    lines.push(parts.question);
    return lines.join(' ');
  }

  function buildOptionsLine(question, settings) {
    settings = settings || {};
    if (settings.speakOptions === false) return '';
    var parts = speakQuestionText(question);
    return parts.options.map(function (opt, i) {
      return LETTERS[i] + ' ' + opt + '.';
    }).join(' ');
  }

  // Full spoken script for one question (question + options in one
  // clip — kept for callers that still want a single clip).
  function buildNarration(question, settings) {
    settings = settings || {};
    var lines = [buildQuestionLine(question, settings)];
    var opts = buildOptionsLine(question, settings);
    if (opts) lines.push(opts);
    return lines.join(' ');
  }

  function buildAnswerLine(question, settings) {
    settings = settings || {};
    var idx = LETTERS.indexOf(question.correct);
    var spoken = speakQuestionText(question).options[idx];
    var line;
    if (settings.speakLetter !== false) {
      line = 'The correct answer is ' + question.correct + ': ' + spoken + '.';
    } else {
      line = 'The correct answer is ' + spoken + '.';
    }
    var why = speakable(String(question.explanation || '').trim());
    if (why) line += ' ' + why;
    return line;
  }

  // NarrationGuard: find raw tokens that would still be spoken raw.
  function validateSpoken(text) {
    var problems = [];
    var bondRe = /\b[A-Z][a-z]?[-=≡][A-Z][a-z]?\b/g;
    var m;
    while ((m = bondRe.exec(text)) !== null) {
      if (!BOND_NAMES[m[0]]) problems.push('Unmapped bond: ' + m[0]);
    }
    var formulaRe = /\b[A-Z][A-Za-z]*[0-9][A-Za-z0-9]*\b/g;
    while ((m = formulaRe.exec(text)) !== null) {
      if (!FORMULA_NAMES[m[0]]) problems.push('Unmapped formula: ' + m[0]);
    }
    return problems;
  }

  window.OneStudioNarration = {
    FORMULA_NAMES: FORMULA_NAMES,
    BOND_NAMES: BOND_NAMES,
    speakable: speakable,
    speakQuestionText: speakQuestionText,
    buildQuestionLine: buildQuestionLine,
    buildOptionsLine: buildOptionsLine,
    buildNarration: buildNarration,
    buildAnswerLine: buildAnswerLine,
    validateSpoken: validateSpoken
  };
})();
