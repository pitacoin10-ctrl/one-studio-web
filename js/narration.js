/* One Studio Web v1 — narration rules, ported from the Android app
   (FormulaBox / NarrationGuard).
   Rules:
   - Speak the question, then each option by name, then the answer.
   - Formula names are spoken, never raw formulas (H2O -> "water").
   - Bond options are spoken as names: C-C -> carbon-carbon,
     Cl-Cl -> chlorine-chlorine, O-O -> oxygen-oxygen, F-F -> fluorine-fluorine
     (owner-caught bug 2026-12-09).
   - A question's own `formulanames` CSV field wins over the built-in map
     (`formulanamesur` when settings.lang is 'ur').
   - A whole option that is one element symbol is spoken as the element
     name (Na -> sodium); symbols inside a sentence are left alone.
   - Numbers: percent, decimals and fractions are spoken as words
     (50% -> fifty percent, 3.5 -> three point five, 1/2 -> one half).
   - Urdu (settings.lang 'ur'): سوال N۔, options الف ب ج د,
     صحیح جواب ہے … — English output is unchanged.
   - NarrationGuard check: flags any raw formula / bond / symbol /
     percent / decimal token that survives the rewrite, so it can go
     to a review list (guardProblems) instead of being spoken raw. */

(function () {
  'use strict';

  // Common school chemistry/physics formulas spoken as names.
  // Matching is case-sensitive and whole-token, longest formula first,
  // so CO (carbon monoxide) never eats CO2 and Co (cobalt, an element
  // symbol) is untouched. Single element symbols are deliberately NOT
  // here — He/As/At/In are English words; they are only expanded when
  // a whole option is the symbol (ELEMENT_NAMES below).
  var FORMULA_NAMES = {
    // gases and simple molecules
    'H2O': 'water', 'H2O2': 'hydrogen peroxide', 'O2': 'oxygen',
    'O3': 'ozone', 'N2': 'nitrogen', 'H2': 'hydrogen',
    'Cl2': 'chlorine', 'F2': 'fluorine', 'Br2': 'bromine',
    'I2': 'iodine', 'P4': 'phosphorus', 'S8': 'sulfur',
    'CO2': 'carbon dioxide', 'CO': 'carbon monoxide',
    'SO2': 'sulfur dioxide', 'SO3': 'sulfur trioxide',
    'NO2': 'nitrogen dioxide', 'NO': 'nitrogen monoxide',
    'N2O': 'nitrous oxide', 'N2O4': 'dinitrogen tetroxide',
    'N2O5': 'dinitrogen pentoxide', 'P2O5': 'phosphorus pentoxide',
    'SiO2': 'silicon dioxide', 'NH3': 'ammonia', 'H2S': 'hydrogen sulfide',
    // acids
    'HCl': 'hydrogen chloride', 'H2SO4': 'sulfuric acid',
    'HNO3': 'nitric acid', 'H3PO4': 'phosphoric acid',
    'H2CO3': 'carbonic acid', 'CH3COOH': 'acetic acid',
    'HBr': 'hydrogen bromide', 'HI': 'hydrogen iodide',
    'HF': 'hydrogen fluoride', 'HCN': 'hydrogen cyanide',
    // bases / hydroxides
    'NaOH': 'sodium hydroxide', 'KOH': 'potassium hydroxide',
    'Ca(OH)2': 'calcium hydroxide', 'Mg(OH)2': 'magnesium hydroxide',
    'NH4OH': 'ammonium hydroxide', 'Al(OH)3': 'aluminium hydroxide',
    'Zn(OH)2': 'zinc hydroxide', 'Cu(OH)2': 'copper hydroxide',
    'Fe(OH)2': 'ferrous hydroxide', 'Fe(OH)3': 'ferric hydroxide',
    'Ba(OH)2': 'barium hydroxide',
    // oxides
    'CaO': 'calcium oxide', 'MgO': 'magnesium oxide',
    'ZnO': 'zinc oxide', 'CuO': 'copper oxide',
    'Fe2O3': 'ferric oxide', 'Fe3O4': 'magnetite',
    'Al2O3': 'aluminium oxide', 'Na2O': 'sodium oxide',
    'K2O': 'potassium oxide', 'BaO': 'barium oxide',
    'PbO': 'lead oxide', 'MnO2': 'manganese dioxide',
    'Na2O2': 'sodium peroxide', 'Cu2O': 'cuprous oxide',
    // salts: chlorides, bromides, iodides, fluorides
    'NaCl': 'sodium chloride', 'KCl': 'potassium chloride',
    'CaCl2': 'calcium chloride', 'MgCl2': 'magnesium chloride',
    'ZnCl2': 'zinc chloride', 'FeCl2': 'ferrous chloride',
    'FeCl3': 'ferric chloride', 'CuCl2': 'copper chloride',
    'AlCl3': 'aluminium chloride', 'BaCl2': 'barium chloride',
    'AgCl': 'silver chloride', 'PbCl2': 'lead chloride',
    'NH4Cl': 'ammonium chloride', 'NaBr': 'sodium bromide',
    'KBr': 'potassium bromide', 'AgBr': 'silver bromide',
    'NaI': 'sodium iodide', 'KI': 'potassium iodide',
    'AgI': 'silver iodide', 'NaF': 'sodium fluoride',
    'KF': 'potassium fluoride', 'CaF2': 'calcium fluoride',
    // salts: sulfates, carbonates, nitrates, phosphates, sulfides
    'CuSO4': 'copper sulfate', 'ZnSO4': 'zinc sulfate',
    'FeSO4': 'ferrous sulfate', 'MgSO4': 'magnesium sulfate',
    'CaSO4': 'calcium sulfate', 'Na2SO4': 'sodium sulfate',
    'K2SO4': 'potassium sulfate', '(NH4)2SO4': 'ammonium sulfate',
    'Al2(SO4)3': 'aluminium sulfate', 'BaSO4': 'barium sulfate',
    'PbSO4': 'lead sulfate', 'Na2CO3': 'sodium carbonate',
    'K2CO3': 'potassium carbonate', 'CaCO3': 'calcium carbonate',
    'MgCO3': 'magnesium carbonate', 'ZnCO3': 'zinc carbonate',
    'CuCO3': 'copper carbonate', 'NaHCO3': 'sodium bicarbonate',
    'KHCO3': 'potassium bicarbonate', 'Ca(HCO3)2': 'calcium bicarbonate',
    'NaNO3': 'sodium nitrate', 'KNO3': 'potassium nitrate',
    'Ca(NO3)2': 'calcium nitrate', 'NH4NO3': 'ammonium nitrate',
    'AgNO3': 'silver nitrate', 'Pb(NO3)2': 'lead nitrate',
    'Cu(NO3)2': 'copper nitrate', 'Na3PO4': 'sodium phosphate',
    'Ca3(PO4)2': 'calcium phosphate', 'ZnS': 'zinc sulfide',
    'FeS': 'iron sulfide', 'CuS': 'copper sulfide',
    'PbS': 'lead sulfide', 'Na2S': 'sodium sulfide',
    'KMnO4': 'potassium permanganate', 'K2Cr2O7': 'potassium dichromate',
    'KClO3': 'potassium chlorate', 'Na2SiO3': 'sodium silicate',
    // organic / everyday
    'CH4': 'methane', 'C2H6': 'ethane', 'C3H8': 'propane',
    'C4H10': 'butane', 'C2H4': 'ethene', 'C2H2': 'ethyne',
    'C6H6': 'benzene', 'C6H12O6': 'glucose', 'C12H22O11': 'sucrose',
    'CH3OH': 'methanol', 'C2H5OH': 'ethanol', 'C3H7OH': 'propanol',
    // ions (written with a plain + or -; superscript forms are
    // normalised to this before matching)
    'Na+': 'sodium ion', 'K+': 'potassium ion', 'H+': 'hydrogen ion',
    'Ag+': 'silver ion', 'NH4+': 'ammonium ion',
    'Ca2+': 'calcium ion', 'Mg2+': 'magnesium ion',
    'Zn2+': 'zinc ion', 'Cu2+': 'copper ion',
    'Fe2+': 'ferrous ion', 'Fe3+': 'ferric ion',
    'Al3+': 'aluminium ion', 'Ba2+': 'barium ion',
    'Pb2+': 'lead ion', 'OH-': 'hydroxide ion',
    'Cl-': 'chloride ion', 'Br-': 'bromide ion',
    'I-': 'iodide ion', 'F-': 'fluoride ion',
    'O2-': 'oxide ion', 'S2-': 'sulfide ion',
    'SO42-': 'sulfate ion', 'CO32-': 'carbonate ion',
    'NO3-': 'nitrate ion', 'HCO3-': 'bicarbonate ion',
    'PO43-': 'phosphate ion', 'MnO4-': 'permanganate ion',
    'Cr2O72-': 'dichromate ion'
  };

  // Element symbols, expanded only when a whole option is the symbol.
  var ELEMENT_NAMES = {
    'H': 'hydrogen', 'He': 'helium', 'Li': 'lithium', 'Be': 'beryllium',
    'B': 'boron', 'C': 'carbon', 'N': 'nitrogen', 'O': 'oxygen',
    'F': 'fluorine', 'Ne': 'neon', 'Na': 'sodium', 'Mg': 'magnesium',
    'Al': 'aluminium', 'Si': 'silicon', 'P': 'phosphorus', 'S': 'sulfur',
    'Cl': 'chlorine', 'Ar': 'argon', 'K': 'potassium', 'Ca': 'calcium',
    'Sc': 'scandium', 'Ti': 'titanium', 'V': 'vanadium', 'Cr': 'chromium',
    'Mn': 'manganese', 'Fe': 'iron', 'Co': 'cobalt', 'Ni': 'nickel',
    'Cu': 'copper', 'Zn': 'zinc', 'Ga': 'gallium', 'Ge': 'germanium',
    'As': 'arsenic', 'Se': 'selenium', 'Br': 'bromine', 'Kr': 'krypton',
    'Rb': 'rubidium', 'Sr': 'strontium', 'Zr': 'zirconium',
    'Mo': 'molybdenum', 'Ag': 'silver', 'Cd': 'cadmium', 'In': 'indium',
    'Sn': 'tin', 'Sb': 'antimony', 'I': 'iodine', 'Xe': 'xenon',
    'Cs': 'caesium', 'Ba': 'barium', 'W': 'tungsten', 'Pt': 'platinum',
    'Au': 'gold', 'Hg': 'mercury', 'Pb': 'lead', 'Ra': 'radium',
    'Th': 'thorium', 'U': 'uranium'
  };

  // Urdu element names for the common school symbols (Urdu narration).
  var ELEMENT_NAMES_UR = {
    'H': 'ہائیڈروجن', 'He': 'ہیلیم', 'Li': 'لیتھیم', 'B': 'بوران',
    'C': 'کاربن', 'N': 'نائٹروجن', 'O': 'آکسیجن', 'F': 'فلورین',
    'Ne': 'نیون', 'Na': 'سوڈیم', 'Mg': 'میگنیشیم', 'Al': 'ایلومینیم',
    'Si': 'سلیکون', 'P': 'فاسفورس', 'S': 'سلفر', 'Cl': 'کلورین',
    'Ar': 'آرگن', 'K': 'پوٹاشیم', 'Ca': 'کیلشیم', 'Cr': 'کرومیم',
    'Mn': 'مینگنیز', 'Fe': 'لوہا', 'Co': 'کوبالٹ', 'Ni': 'نکل',
    'Cu': 'تانبا', 'Zn': 'جست', 'Br': 'برومین', 'Ag': 'چاندی',
    'Sn': 'ٹن', 'I': 'آیوڈین', 'Ba': 'بیریم', 'Pt': 'پلاٹینم',
    'Au': 'سونا', 'Hg': 'پارہ', 'Pb': 'سیسہ', 'U': 'یورینیم'
  };

  var LETTERS_UR = ['الف', 'ب', 'ج', 'د'];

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

  /* ---------- numbers as words (percent / decimal / fraction) ---------- */

  var ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six',
    'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
    'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  var TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty',
    'seventy', 'eighty', 'ninety'];

  function cardinalWords(n) {
    n = Math.floor(Math.abs(n));
    if (n < 20) return ONES[n];
    if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
    if (n < 1000) {
      return ONES[Math.floor(n / 100)] + ' hundred' +
        (n % 100 ? ' ' + cardinalWords(n % 100) : '');
    }
    var scales = [[1000000000, 'billion'], [1000000, 'million'], [1000, 'thousand']];
    for (var i = 0; i < scales.length; i++) {
      if (n >= scales[i][0]) {
        return cardinalWords(Math.floor(n / scales[i][0])) + ' ' + scales[i][1] +
          (n % scales[i][0] ? ' ' + cardinalWords(n % scales[i][0]) : '');
      }
    }
    return String(n);
  }

  function ordinalWords(n) {
    var special = {
      1: 'first', 2: 'second', 3: 'third', 4: 'quarter', 5: 'fifth',
      6: 'sixth', 7: 'seventh', 8: 'eighth', 9: 'ninth', 10: 'tenth',
      11: 'eleventh', 12: 'twelfth', 20: 'twentieth', 30: 'thirtieth',
      40: 'fortieth', 50: 'fiftieth', 60: 'sixtieth', 70: 'seventieth',
      80: 'eightieth', 90: 'ninetieth', 100: 'hundredth',
      1000: 'thousandth'
    };
    if (special[n]) return special[n];
    var card = cardinalWords(n);
    if (/y$/.test(card)) return card.replace(/y$/, 'ieth');
    return card + 'th';
  }

  // "3.5" -> "three point five"; digits after the point are read one
  // by one, the way a teacher reads a decimal aloud.
  function decimalWords(text) {
    var neg = text.charAt(0) === '-';
    var parts = text.replace(/^-/, '').replace(/,/g, '').split('.');
    var out = cardinalWords(parseInt(parts[0] || '0', 10));
    if (parts.length > 1 && parts[1] !== '') {
      out += ' point ' + parts[1].split('').map(function (d) {
        return DIGIT_WORDS[+d];
      }).join(' ');
    }
    return (neg ? 'minus ' : '') + out;
  }

  function fractionWords(numerator, denominator) {
    if (denominator === 0) return cardinalWords(numerator) + ' over zero';
    if (numerator === 1 && denominator === 2) return 'one half';
    if (numerator > denominator) {
      return cardinalWords(numerator) + ' over ' + cardinalWords(denominator);
    }
    var unit = ordinalWords(denominator);
    return cardinalWords(numerator) + ' ' + unit + (numerator === 1 ? '' : 's');
  }

  // Percent, decimals and fractions become words. Plain integers are
  // left as digits — the voice reads those correctly on its own.
  // Urdu: the digits stay (Urdu TTS reads them in Urdu) and only the
  // percent sign becomes فیصد.
  function speakNumbers(text, lang) {
    var out = text;
    if (lang === 'ur') {
      return out.replace(/(\d+(?:\.\d+)?)\s*%/g, '$1 فیصد');
    }
    // Mixed numbers first: "1 1/2" -> "one and one half".
    out = out.replace(/(^|[\s(=])(\d+)\s+(\d+)\/(\d+)(?![\d/])/g,
      function (m, pre, whole, num, den) {
        return pre + cardinalWords(+whole) + ' and ' + fractionWords(+num, +den);
      });
    out = out.replace(/(-?\d[\d,]*(?:\.\d+)?)\s*%/g, function (m, num) {
      return decimalWords(num) + ' percent';
    });
    out = out.replace(/(^|[\s(=])(-?\d+)\/(\d+)(?![\d/])/g,
      function (m, pre, num, den) {
        var neg = num.charAt(0) === '-';
        return pre + (neg ? 'minus ' : '') +
          fractionWords(Math.abs(+num), +den);
      });
    out = out.replace(/-?\d[\d,]*\.\d+/g, function (num) {
      return decimalWords(num);
    });
    return out;
  }

  // Subscript/superscript characters (H₂O, Ca²⁺, m/s²) become plain
  // characters so the formula/ion/unit matching below can see them.
  var SCRIPT_CHARS = {
    '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
    '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
    '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
    '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
    '⁺': '+', '⁻': '-', '₊': '+', '₋': '-'
  };

  function normalizeScriptChars(text) {
    return text.replace(/[₀-₉⁰¹²³⁴-⁹⁺⁻₊₋]/g, function (c) {
      return SCRIPT_CHARS[c] || c;
    });
  }

  var UNIT_NAMES = [
    [/\bkm\/h\b/g, 'kilometres per hour'],
    [/\bm\/s2\b/g, 'metres per second squared'],
    [/\bcm\/s2\b/g, 'centimetres per second squared'],
    [/\bm\/s\b/g, 'metres per second'],
    [/\bcm\/s\b/g, 'centimetres per second'],
    [/\bkg\/m3\b/g, 'kilograms per cubic metre'],
    [/\bg\/cm3\b/g, 'grams per cubic centimetre'],
    [/°C/g, ' degrees Celsius'],
    [/°F/g, ' degrees Fahrenheit']
  ];

  // Longest formula first so CO2 wins over CO, H2O2 over H2O,
  // NO3- over NO, Ca(OH)2 over CaO.
  var FORMULA_KEYS = Object.keys(FORMULA_NAMES).sort(function (a, b) {
    return b.length - a.length;
  });

  // Replace bond tokens first (they contain '-' so they must win over
  // the plain-formula pass), then known formulas/ions, then units,
  // then percent/decimal/fraction numbers, then any leftover
  // formula-like token (letters + digits) digit-by-digit.
  // `formulaName` is kept for signature compatibility; the CSV's own
  // formula name is applied by speakQuestionText. `lang` is 'ur' for
  // Urdu narration (percent sign only; see speakNumbers).
  function speakable(text, formulaName, lang) {
    if (!text) return '';
    var out = normalizeScriptChars(String(text));

    Object.keys(BOND_NAMES).forEach(function (bond) {
      var re = new RegExp('(?<![A-Za-z])' + escapeRegExp(bond) + '(?![A-Za-z])', 'g');
      out = out.replace(re, BOND_NAMES[bond]);
    });

    // Coefficient alag karo: 2H2O -> "2 water", 3NaCl -> "3 sodium chloride"
    out = out.replace(/(?<![A-Za-z0-9])(\d+)\s*(?=[A-Z])/g, '$1 ');
    FORMULA_KEYS.forEach(function (formula) {
      var re = new RegExp('(?<![A-Za-z])' + escapeRegExp(formula) + '(?![A-Za-z0-9])', 'g');
      out = out.replace(re, FORMULA_NAMES[formula]);
    });

    UNIT_NAMES.forEach(function (pair) {
      out = out.replace(pair[0], pair[1]);
    });

    out = out.replace(/(?<![\d.])\.(\d)/g, '0.$1');
    out = speakNumbers(out, lang);
    out = out
      .replace(/\$\s*(\d[\d,]*)/g, '$1 dollars')
      .replace(/(\d+)\s*:\s*(\d+)/g, '$1 to $2');

    // Raw math symbols become words.
    out = out
      .replace(/\s*(?:->|→|⟶)\s*/g, ' gives ')
      .replace(/\^\s*2\b/g, ' squared')
      .replace(/\^\s*3\b/g, ' cubed')
      .replace(/\^\s*/g, ' to the power ')
      .replace(/√\s*/g, 'square root of ')
      .replace(/\s*×\s*/g, ' times ')
      .replace(/\s*÷\s*/g, ' divided by ')
      .replace(/\s*≤\s*/g, ' less than or equal to ')
      .replace(/\s*≥\s*/g, ' greater than or equal to ')
      .replace(/\s*<\s*/g, ' less than ')
      .replace(/\s*>\s*/g, ' greater than ')
      .replace(/\s*=\s*/g, ' equals ')
      .replace(/\s\+\s/g, ' plus ')
      .replace(/(\d)\s*\+\s*(\d)/g, '$1 plus $2')
      .replace(/(\d)\s+-\s+(\d)/g, '$1 minus $2')
      .replace(/(\d)\s*\*\s*(\d)/g, '$1 times $2')
      .replace(/\s{2,}/g, ' ')
      .trim();

    // Leftover formula-like tokens, e.g. "C6H12O6" if unmapped:
    // read digits as words.
    out = out.replace(/\b([A-Z][a-z]?(?:[0-9]+[A-Z]?[a-z]?)+)\b/g, function (tok) {
      return tok.replace(/[0-9]/g, function (d) { return ' ' + DIGIT_WORDS[+d]; }).replace(/\s+/g, ' ').trim();
    });

    return out;
  }

  // One option: a whole option that is a single element symbol is
  // spoken as the element name (Na -> sodium, Urdu: سوڈیم). Anything
  // else goes through the normal speakable pass.
  function speakOption(option, lang) {
    var text = String(option == null ? '' : option).trim();
    if (lang === 'ur' && ELEMENT_NAMES_UR[text]) return ELEMENT_NAMES_UR[text];
    if (ELEMENT_NAMES[text]) return ELEMENT_NAMES[text];
    return speakable(text, null, lang);
  }

  // A question's formulanames field names the formula that appears in
  // that question. Apply it before the generic pass. Urdu narration
  // prefers formulanamesur when the CSV provides it.
  function speakQuestionText(question, settings) {
    var lang = settings && settings.lang === 'ur' ? 'ur' : 'en';
    var text = question.question;
    var name = (lang === 'ur'
      ? (question.formulanamesur || question.formulanames || '')
      : (question.formulanames || '')).trim();
    if (name) {
      // Find the formula token in the text: any token with a digit in
      // it. Replace the first such token with the CSV's own name.
      text = normalizeScriptChars(String(text || ''))
        .replace(/\b[A-Z][A-Za-z]*[0-9][A-Za-z0-9]*\b/, name);
    }
    var spokenQ = speakable(text, null, lang);
    var spokenOptions = (question.options || []).map(function (opt) {
      return speakOption(opt, lang);
    });
    return { question: spokenQ, options: spokenOptions };
  }

  // App-style spoken script (Quiz Studio, owner order 2026-12-23:
  // awaz app ki tarah same). Three separate clips per question so the
  // timeline can put a gap between them, exactly like the app:
  //   question: "Question 7. <question>"
  //   options:  "A <x>. B <y>. C <z>. D <w>."
  //   answer:   "The correct answer is B: <y>. <explanation>"
  // settings: { speakNumber, speakOptions, speakLetter, index (0-based),
  //             lang: 'en' | 'ur' }
  // Urdu: "سوال 7۔ <question>", options "الف <x>۔ ب <y>۔ ج <z>۔ د <w>۔",
  // answer "صحیح جواب ہے ب: <y>۔ <explanation>".
  function buildQuestionLine(question, settings) {
    settings = settings || {};
    var parts = speakQuestionText(question, settings);
    var lines = [];
    if (settings.speakNumber !== false) {
      lines.push(settings.lang === 'ur'
        ? 'سوال ' + ((settings.index || 0) + 1) + '۔'
        : 'Question ' + ((settings.index || 0) + 1) + '.');
    }
    lines.push(parts.question);
    return lines.join(' ');
  }

  function buildOptionsLine(question, settings) {
    settings = settings || {};
    if (settings.speakOptions === false) return '';
    var parts = speakQuestionText(question, settings);
    if (settings.lang === 'ur') {
      return parts.options.map(function (opt, i) {
        return LETTERS_UR[i] + ' ' + opt + '۔';
      }).join(' ');
    }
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
    var idx = LETTERS.indexOf(String(question.correct || '').trim().toUpperCase());
    if (idx < 0) idx = 0;
    var spoken = speakQuestionText(question, settings).options[idx];
    var line;
    if (settings.lang === 'ur') {
      line = settings.speakLetter !== false
        ? 'صحیح جواب ہے ' + LETTERS_UR[idx] + ': ' + spoken + '۔'
        : 'صحیح جواب ہے ' + spoken + '۔';
    } else if (settings.speakLetter !== false) {
      line = 'The correct answer is ' + question.correct + ': ' + spoken + '.';
    } else {
      line = 'The correct answer is ' + spoken + '.';
    }
    var why = speakable(String(question.explanation || '').trim(), null, settings.lang);
    if (why) line += ' ' + why;
    return line;
  }

  // Two-letter element symbols that are not also English words, so a
  // leftover one in spoken text is a real raw-symbol problem. (He, As,
  // At, Be, In, No, Am, Pa are words/names and are not flagged.)
  var FLAGGABLE_SYMBOLS = {
    'Na': 1, 'Mg': 1, 'Al': 1, 'Si': 1, 'Cl': 1, 'Ar': 1, 'Ca': 1,
    'Cr': 1, 'Mn': 1, 'Fe': 1, 'Co': 1, 'Ni': 1, 'Cu': 1, 'Zn': 1,
    'Br': 1, 'Kr': 1, 'Sr': 1, 'Ag': 1, 'Cd': 1, 'Sn': 1, 'Sb': 1,
    'Xe': 1, 'Ba': 1, 'Pt': 1, 'Au': 1, 'Hg': 1, 'Pb': 1, 'Ne': 1,
    'Li': 1, 'Ga': 1, 'Ge': 1, 'Se': 1, 'Rb': 1, 'Zr': 1, 'Mo': 1,
    'Cs': 1, 'Th': 1
  };

  // NarrationGuard: find raw tokens that would still be spoken raw —
  // unmapped bonds/formulas, raw element symbols and ions, and
  // percent/decimal/fraction/symbol leftovers the rewrite missed.
  function validateSpoken(text) {
    var problems = [];
    var seen = {};
    function flag(problem) {
      if (!seen[problem]) { seen[problem] = true; problems.push(problem); }
    }
    text = String(text == null ? '' : text);
    var m;
    var bondRe = /\b[A-Z][a-z]?[-=≡][A-Z][a-z]?\b/g;
    while ((m = bondRe.exec(text)) !== null) {
      if (!BOND_NAMES[m[0]]) flag('Unmapped bond: ' + m[0]);
    }
    var formulaRe = /\b[A-Z][A-Za-z]*[0-9][A-Za-z0-9]*\b/g;
    while ((m = formulaRe.exec(text)) !== null) {
      if (!FORMULA_NAMES[m[0]]) flag('Unmapped formula: ' + m[0]);
    }
    var ionRe = /\b[A-Z][a-z]?\d*[+-](?![A-Za-z0-9])/g;
    while ((m = ionRe.exec(text)) !== null) {
      if (!FORMULA_NAMES[m[0]]) flag('Raw ion: ' + m[0]);
    }
    var symbolRe = /\b[A-Z][a-z]\b/g;
    while ((m = symbolRe.exec(text)) !== null) {
      if (FLAGGABLE_SYMBOLS[m[0]]) flag('Raw element symbol: ' + m[0]);
    }
    var percentRe = /\d+(?:\.\d+)?\s*%/g;
    while ((m = percentRe.exec(text)) !== null) {
      flag('Raw percent: ' + m[0].replace(/\s+/g, ''));
    }
    if (text.indexOf('%') >= 0 && !problems.some(function (p) {
      return p.indexOf('Raw percent') === 0;
    })) flag('Raw symbol: %');
    var decimalRe = /\d+\.\d+/g;
    while ((m = decimalRe.exec(text)) !== null) {
      flag('Raw decimal: ' + m[0]);
    }
    var fractionRe = /\b\d+\/\d+\b/g;
    while ((m = fractionRe.exec(text)) !== null) {
      flag('Raw fraction: ' + m[0]);
    }
    var scriptRe = /[₀-₉⁰¹²³⁴-⁹⁺⁻₊₋]/g;
    while ((m = scriptRe.exec(text)) !== null) {
      flag('Raw subscript/superscript: ' + m[0]);
    }
    var symbolChars = text.match(/[=<>+×÷√≡≤≥°^_~|\\$#@*]/g) || [];
    symbolChars.forEach(function (c) { flag('Raw symbol: ' + c); });
    return problems;
  }

  // Review-queue guard for one question: structural problems plus
  // every raw token that would survive into the spoken question,
  // options, answer or explanation. Empty array = safe to narrate.
  function guardProblems(question, settings) {
    settings = settings || {};
    var problems = [];
    if (!question || !String(question.question || '').trim()) {
      problems.push('Missing question text');
      return problems;
    }
    if (!Array.isArray(question.options) || question.options.length !== 4) {
      problems.push('Needs exactly 4 options');
    } else {
      question.options.forEach(function (opt, i) {
        if (!String(opt == null ? '' : opt).trim()) {
          problems.push('Option ' + LETTERS[i] + ' is blank');
        }
      });
    }
    if (LETTERS.indexOf(question.correct) < 0) {
      problems.push('Correct answer is not A-D: ' + (question.correct || '(blank)'));
    }
    // Unmapped formulas/bonds in the raw text would be read
    // digit-by-digit by the fallback — flag them for review even
    // though the spoken form no longer contains digits.
    var rawFields = [['Question', question.question],
      ['Explanation', question.explanation || '']];
    (question.options || []).forEach(function (opt, i) {
      rawFields.push(['Option ' + LETTERS[i], opt]);
    });
    rawFields.forEach(function (field) {
      validateSpoken(normalizeScriptChars(String(field[1] || '')))
        .filter(function (p) { return p.indexOf('Unmapped') === 0; })
        .forEach(function (p) { problems.push(field[0] + ': ' + p); });
    });
    var parts = speakQuestionText(question, settings);
    validateSpoken(parts.question).forEach(function (p) {
      if (problems.indexOf('Question: ' + p) < 0) problems.push('Question: ' + p);
    });
    parts.options.forEach(function (opt, i) {
      validateSpoken(opt).forEach(function (p) {
        problems.push('Option ' + LETTERS[i] + ': ' + p);
      });
    });
    if (LETTERS.indexOf(question.correct) >= 0) {
      validateSpoken(buildAnswerLine(question, settings)).forEach(function (p) {
        // Answer line repeats the correct option/explanation; only
        // keep problems not already reported above.
        var already = problems.some(function (existing) {
          return existing.indexOf(': ' + p) > 0;
        });
        if (!already) problems.push('Answer: ' + p);
      });
    }
    return problems;
  }

  window.OneStudioNarration = {
    FORMULA_NAMES: FORMULA_NAMES,
    BOND_NAMES: BOND_NAMES,
    ELEMENT_NAMES: ELEMENT_NAMES,
    ELEMENT_NAMES_UR: ELEMENT_NAMES_UR,
    LETTERS_UR: LETTERS_UR,
    speakable: speakable,
    speakOption: speakOption,
    speakQuestionText: speakQuestionText,
    buildQuestionLine: buildQuestionLine,
    buildOptionsLine: buildOptionsLine,
    buildNarration: buildNarration,
    buildAnswerLine: buildAnswerLine,
    validateSpoken: validateSpoken,
    guardProblems: guardProblems
  };
})();
