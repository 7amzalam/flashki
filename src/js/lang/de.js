/* Flashki — lang/de.js : قواعد الألمانية — معزولة تماماً عن النواة (المهمة 04)
   ─ كل ما هو ألماني (الأداة، الأحرف الخاصة، التكبير) هنا فقط. النواة لا تعرف 'de'.
   ─ يشترك مع عينة اللغة في آخر دليل التطوير: der Bäcker / die Bank / sich freuen auf */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var SPECIAL_CHARS = ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'];

  /* الأداة من الصيغة المعجمية — die Bank → 'die'، مع شرط الكلمة المشتقة (der Erfolg إلخ) */
  var ARTICLES = ['der', 'die', 'das', 'ein', 'eine'];
  function genderFromLemma(lemma) {
    var first = String(lemma || '').trim().split(/\s+/)[0].toLowerCase();
    return ARTICLES.indexOf(first) >= 0 ? first : '';
  }

  /* اسم علم/مهنة ألمانية تبدأ بحرف صغير — من عينة الدليل: der bäcker يجب أن تُصحح */
  function nounCapitalIssue(lemma, word) {
    var g = genderFromLemma(lemma);
    if (g !== 'der' && g !== 'die' && g !== 'das') return false;
    var m = String(lemma || '').trim().split(/\s+/);
    var noun = m.slice(1).join(' ');
    if (!noun) return false;
    var w = String(word || '').trim().split(/\s+/);
    var wNoun = w.slice(1).join(' ');
    var first = (wNoun || wNoun === '') ? wNoun.charAt(0) : '';
    return !!first && first === first.toLowerCase() && first !== first.toUpperCase();
  }

  function hasUmlaut(s) { return SPECIAL_CHARS.some(function (c) { return String(s || '').indexOf(c) >= 0; }); }

  /* أساس للمقارنة المتسامحة: ss↔ß وسويسرا (عينة الدليل: Strasse/Straße — المعيار قابل للتفعيل) */
  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/ß/g, 'ss')
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');
  }

  App.lang.register('de', {
    label: 'Deutsch',
    specialChars: SPECIAL_CHARS,
    genderFromLemma: genderFromLemma,
    nounCapitalIssue: nounCapitalIssue,
    hasUmlaut: hasUmlaut,
    normalize: normalize
  });
})();
