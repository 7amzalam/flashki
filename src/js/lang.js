/* Flashki — lang.js : سجل اللغات وقواعد الحقول — النواة (المهمة 04)
   ─ قاعدة المهمة 04: قواعد اللغة الواحدة تعيش في ملفها (lang/<code>.js) ولا يدخل
     أي اسم لغة أو قاعدة خاصة بها في النواة (db/store/srs/questions).
   ─ النواة تسأل فقط: fieldsFor(targetLang, nativeLang) → لغة الموجّه ولغة الإجابة،
     وdirection ثنائي لغة-محايد: 't2n' (من الهدف إلى الأم) أو 'n2t' (العكس).
   ─ isArabicScript/isLatinScript أدوات كشف نصي عامة (بلا قواعد لغة معينة). */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var registry = {}; /* code → تعريف اللغة من lang/<code>.js */

  function register(code, def) {
    if (!code || !def) return;
    def.code = code;
    registry[code] = def;
  }

  function get(code) { return registry[code] || null; }

  function isRegistered(code) { return !!registry[code]; }

  /* لغة موجّه السؤال ولغة إجابته — عقد النواة الوحيد مع طبقة اللغة.
     الافتراض العام: موجّه بلغة الهدف وإجابة بلغة الأم — ويمكن لتعريف اللغة
     تجاوز الافتراض مستقبلاً (مثلاً قواعد ترتيب معين) دون لمس النواة. */
  function fieldsFor(targetLang, nativeLang) {
    var t = targetLang || 'en', n = nativeLang || 'ar';
    var def = registry[t];
    if (def && typeof def.promptAnswerLangs === 'function') {
      var ov = def.promptAnswerLangs(t, n);
      if (ov && ov.promptLang && ov.answerLang) return ov;
    }
    return { promptLang: t, answerLang: n };
  }

  /* كشف نظام الكتابة — عام لا يفترض لغة معينة */
  var ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  var LATIN_RE = /[A-Za-z\u00C0-\u024F]/;
  function isArabicScript(s) { return ARABIC_RE.test(String(s || '')); }
  function isLatinScript(s) { return LATIN_RE.test(String(s || '')); }

  /* اتجاه البطاقة من وجهيها — لغة-محايد:
     الوجه بالعربية (لغة الشرح) → السؤال من الأم إلى الهدف (n2t)؛ غير ذلك t2n */
  function directionFromSides(front, back) {
    return isArabicScript(front) && !isArabicScript(back) ? 'n2t' : 't2n';
  }

  /* قلب وجهي بطاقة (شكل compat) — يستخدم في العرض الملتبس فقط، لا يغير القاعدة */
  function swapCardSides(c) {
    return Object.assign({}, c, {
      front: c.back, back: c.front,
      promptLang: c.answerLang, answerLang: c.promptLang, displaySwapped: !c.displaySwapped,
      audioFront: c.audioBack, audioBack: c.audioFront
    });
  }

  App.lang = {
    register: register, get: get, isRegistered: isRegistered,
    fieldsFor: fieldsFor,
    directionFromSides: directionFromSides, swapCardSides: swapCardSides,
    isArabicScript: isArabicScript, isLatinScript: isLatinScript,
    _registry: registry
  };
})();
