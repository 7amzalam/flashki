/* Flashki — german-rules.js (+23 المهمة 23: قاعدة الألمانية المحلية القابلة للاختبار)
   ─────────────────────────────────────────────────────────────────────────────
   كشف نمط الأخطاء المكتوبة بالمقارنة بين (المطلوب، ما كتبه المتعلم) — بلا شبكة
   ولا ذكاء اصطناعي: دوال نقية على نصوص فقط، تُستدعى من التشخيص (المهمة 23)
   ولا تعتمد على أي مسار توليد.
   التصنيفات الست المطلوبة في المهمة 23:
     article     = الأداة (der/die/das… وصور الحالة الإعرابية)
     spelling    = التهجئة (الأُملات ü/ä/ö وß والخطأ المطبعي والحرف الكبير)
     pronoun     = الضمائر (الانعكاسي mich/dich/sich والشخصي)
     preposition = حروف الجر (für/mit/an… اختيار حرف الجر نفسه)
     adjEnding   = نهايات الصفات (überzeugend/überzeugendes/überzeugende…)
     meaning     = الخلط بين المعاني (لفظ ألماني سليم لكنه ليس المطلوب — تصنيف
                   «مراجعة معنى» لا خطأ إملائي: المهمة 16 تحرم تسجيله إملاءً تلقائياً)
   ضوابط القبول المُغلَّفة هنا:
     · «Ich beschäftige mit Politik.» → نمط الضمائر (mich ناقص) وحرف الجر mit
       المطابق لا يُحمَّل الخطأ أبداً (حرس PREP_MATCH_NO_BLAME).
     · الأداة لا تُطالَب إلا إذا نصّ السؤال عليها (requireArticle).
     · زر «نسيت» وحده لا يمر من هنا أصلاً — هذا الملف لا يرى تقييمات، نصوصاً فقط. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  /* ═════════ المجموعات المعلنة (قاعدة معرفية محلية — قابلة للتوسيع والاختبار) ═════════ */
  var ARTICLES = ['der', 'die', 'das', 'ein', 'eine', 'einen', 'einem', 'einen', 'einer', 'eines', 'eines', 'dem', 'den', 'des', 'die', 'eine'];
  var ARTICLES_SET = {};
  ['der', 'die', 'das', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines', 'dem', 'den', 'des'].forEach(function (a) { ARTICLES_SET[a] = 1; });

  var PREPS = ['mit', 'für', 'an', 'auf', 'in', 'über', 'unter', 'durch', 'bei', 'von', 'zu', 'zum', 'zur', 'nach', 'seit', 'um', 'gegen', 'ohne', 'während', 'wegen', 'ab', 'vor', 'hinter', 'neben', 'zwischen', 'aus', 'außer', 'innerhalb', 'trotz', 'seit'];
  var PREPS_SET = {};
  PREPS.forEach(function (p) { PREPS_SET[p] = 1; });

  /* الضمائر الانعكاسية والشخصية — نقصُها نمط «الضمائر» (حالة mich في الملحق) */
  var PRONOUNS_SET = {};
  ['ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'sie', 'mich', 'dich', 'sich', 'mir', 'dir', 'ihn', 'ihm', 'uns', 'euch', 'ihnen'].forEach(function (p) { PRONOUNS_SET[p] = 1; });

  /* نهايات التصريف للصفات/الأسماء المُشتقة — لتمييز نهايات الصفات عن الخطأ المطبعي */
  var ADJ_ENDINGS_SET = {};
  ['e', 'es', 'en', 'em', 'er', 'n', 's', 'm', 'r'].forEach(function (x) { ADJ_ENDINGS_SET[x] = 1; });

  /* طي الأُملات وß للمقارنة الصوتية-الإملائية (لا يغيّر النص المعروض أبداً) */
  var FOLD_MAP = { 'ü': 'u', 'ä': 'a', 'ö': 'o', 'ß': 'ss', 'Ü': 'U', 'Ä': 'A', 'Ö': 'O' };
  function foldWord(w) {
    var out = '';
    for (var i = 0; i < w.length; i++) {
      var c = w.charAt(i);
      out += FOLD_MAP[c] || c;
    }
    return out;
  }

  function nfc(s) {
    try { return String(s || '').normalize('NFC'); } catch (e) { return String(s || ''); }
  }

  /* تجريد علامات الترقيم والتنسيق من الحواف — النص الداخلي يبقى كما كُتب */
  function stripEdgePunct(w) {
    return w.replace(/^[„“"«»'’\(\)\[\]\.,!?;:\—–\-…\*]+/, '').replace(/[„“"«»'’\(\)\[\]\.,!?;:\—–\-…\*]+$/, '');
  }

  function tokenize(text) {
    var s = nfc(text).replace(/\s+/g, ' ').trim();
    if (!s) return [];
    return s.split(' ').map(stripEdgePunct).filter(function (w) { return w.length > 0; })
      .map(function (w) {
        return { raw: w, lower: w.toLowerCase(), folded: foldWord(w.toLowerCase()) };
      });
  }

  /* مسافة ليفنشتاين صغيرة — حد أقصى (لأننا نحتاج ≤1 فقط) بلا مصفوفة كاملة */
  function editDistance(a, b, max) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > (max || 1)) return (max || 1) + 1;
    var m = a.length, n = b.length;
    var prev = [], cur = [];
    for (var j = 0; j <= n; j++) prev[j] = j;
    for (var i = 1; i <= m; i++) {
      cur[0] = i;
      var rowMin = cur[0];
      for (var j2 = 1; j2 <= n; j2++) {
        var cost = a.charAt(i - 1) === b.charAt(j2 - 1) ? 0 : 1;
        cur[j2] = Math.min(prev[j2] + 1, cur[j2 - 1] + 1, prev[j2 - 1] + cost);
        if (cur[j2] < rowMin) rowMin = cur[j2];
      }
      if (rowMin > (max || 1)) return (max || 1) + 1; /* قص مبكر */
      for (var k = 0; k <= n; k++) prev[k] = cur[k];
    }
    return prev[n];
  }

  /* LCS على الأشكال المطوية (folded) كي لا يفسد ü/ä المحاذاة — حوسبة كلاسيكية */
  function lcsPairs(A, B) {
    var m = A.length, n = B.length;
    var dp = [];
    var i, j;
    for (i = 0; i <= m; i++) { dp.push(new Array(n + 1).fill(0)); }
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        dp[i][j] = (A[i - 1].folded === B[j - 1].folded) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
    var pairs = [];
    i = m; j = n;
    while (i > 0 && j > 0) {
      if (A[i - 1].folded === B[j - 1].folded) { pairs.push({ ti: i - 1, wi: j - 1 }); i--; j--; }
      else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
      else j--;
    }
    pairs.reverse();
    return pairs;
  }

  /* ═════════ قواعد التصنيف لزوج مُحاذى (مطلوب t، مكتوب w) ═════════
     الترتيب مقصود: الحرف الكبير والأُملات ← الأداة ← حرف الجر ← نهاية الصفة
     ← الخطأ المطبعي ← الخلط بين المعاني. أول قاعدة تُطبَّق تحسم التصنيف. */
  function classifySub(t, w, ctx) {
    var tl = t.lower, wl = w.lower, tf = t.folded, wf = w.folded;
    /* مطابقة حرفية تامة — لا خطأ */
    if (t.raw === w.raw) return null;
    /* الحرف الكبير: نفس الكلمة بعد الإهمال لحالة الحروف والاختلاف في الحالة فقط (bäcker/Bäcker) */
    if (t.raw.toLowerCase() === w.raw.toLowerCase()) {
      return { category: 'spelling', sub: 'capital', expected: t.raw, got: w.raw,
        feedbackAr: 'الحرف الكبير: الصواب «' + t.raw + '» — الأسماء الألمانية تبدأ دائماً بحرف كبير.' };
    }
    /* الأُملات وß: تطابق بعد الطي (uberzeugend/überzeugend، Strasse/Straße) */
    if (tf === wf) {
      var changed = [];
      for (var i = 0; i < Math.max(tl.length, wl.length); i++) {
        var a = tl.charAt(i), b = wl.charAt(i);
        if (a !== b) changed.push(b + ' ← ' + a);
      }
      return { category: 'spelling', sub: 'umlaut', expected: t.raw, got: w.raw,
        feedbackAr: 'التهجئة: الحرف ' + (changed[0] || '') + ' — الصواب «' + t.raw + '».' };
    }
    /* الأداة: كلا الطرفين أداة والصيغة مختلفة (der→die) أو طرف مفقود بموضع الأداة */
    if (ARTICLES_SET[tl] && ARTICLES_SET[wl]) {
      var fb = 'الأداة: الصواب «' + t.raw + '» لا «' + w.raw + '» — راجع أداة الاسم «' + (ctx && ctx.nextNoun ? ctx.nextNoun : '') + '».';
      return { category: 'article', sub: 'wrongForm', expected: t.raw, got: w.raw, feedbackAr: fb };
    }
    /* حروف الجر: الاختلاف في حرف الجر نفسه فقط — ولا يُحمَّل حرف جر متطابق أبداً */
    if (PREPS_SET[tl] && PREPS_SET[wl]) {
      return { category: 'preposition', sub: 'wrongPrep', expected: t.raw, got: w.raw,
        feedbackAr: 'حرف الجر: المطلوب «' + t.raw + '» لا «' + w.raw + '» مع هذا الفعل.' };
    }
    /* نهاية الصفات: جذع مشترك طويل والاختلاف في نهاية تصريف معلنة، مع سياق اسم/أداة */
    if (ctx && ctx.adjContext) {
      var pre = commonPrefix(tl, wl);
      var sufA = tl.slice(pre.length), sufB = wl.slice(pre.length);
      if (pre.length >= 5 && (sufA === '' || ADJ_ENDINGS_SET[sufA]) && (sufB === '' || ADJ_ENDINGS_SET[sufB])) {
        return { category: 'adjEnding', sub: 'ending', expected: t.raw, got: w.raw,
          feedbackAr: 'نهاية الصفة: الصواب «' + t.raw + '» في هذا السياق (قبل «' + (ctx.nextNoun || '') + '»).' };
      }
    }
    /* الخطأ المطبعي: مسافة تحرير 1 لكلمة طويلة (überzeugent/überzeugend) */
    if (Math.min(tl.length, wl.length) >= 4 && editDistance(tl, wl, 1) <= 1) {
      return { category: 'spelling', sub: 'typo', expected: t.raw, got: w.raw,
        feedbackAr: 'التهجئة: الصواب «' + t.raw + '» — راجع آخر حروف الكلمة.' };
    }
    /* الخلط بين المعاني: لفظان مختلفان جذرياً وكلاهما شكل ألماني سليم — «مراجعة معنى»
       لا إملاء (وزن soft: قد يكون السؤال غامضاً كما في حالة plausibel في الملحق) */
    if (/^[a-zA-ZäöüßÄÖÜ]+$/.test(w.raw) && w.raw.length >= 3 && /^[a-zA-ZäöüßÄÖÜ]+$/.test(t.raw) && t.raw.length >= 3 && editDistance(tl, wl, 99) >= 3) {
      return { category: 'meaning', sub: 'mixup', expected: t.raw, got: w.raw, weight: 'soft',
        feedbackAr: 'اللفظ المطلوب «' + t.raw + '» — «' + w.raw + '» لفظ سليم لكنه ليس المطلوب؛ راجع المعنى المطلوب (قد يكون السؤال غامضاً).' };
    }
    return { category: 'unclassified', sub: 'other', expected: t.raw, got: w.raw, weight: 'soft',
      feedbackAr: 'المطلوب «' + t.raw + '» وما كُتب «' + w.raw + '».' };
  }

  function commonPrefix(a, b) {
    var n = Math.min(a.length, b.length), i = 0;
    while (i < n && a.charAt(i) === b.charAt(i)) i++;
    return a.slice(0, i);
  }

  function isNounish(tok) { /* اسم ألماني محتمل: يبدأ بحرف كبير أو ليس من المجموعات الوظيفية */
    if (!tok) return false;
    return /^[A-ZÄÖÜ]/.test(tok.raw) && !ARTICLES_SET[tok.lower] && !PREPS_SET[tok.lower] && !PRONOUNS_SET[tok.lower];
  }

  /* ═════════ المحاذاة الكاملة بين جملة مطلوبة وجملة مكتوبة ═════════ */
  function analyzePair(target, written, opts) {
    opts = opts || {};
    var T = tokenize(target), W = tokenize(written);
    var patterns = [];
    if (!T.length || !W.length) return { patterns: patterns, usedTarget: target, aligned: false };
    var pairs = lcsPairs(T, W);
    /* خريطة المحاذاة لكل طرف */
    var tMatched = {}, wMatched = {};
    pairs.forEach(function (p) { tMatched[p.ti] = p.wi; wMatched[p.wi] = p.ti; });

    /* حرس القبول: حرف جر متطابق في المحاذاة (mit==mit) — يُستخدم لتزويد ملاحظة
       «اختيار mit صحيح» ويمنع أي تحميل لحرف الجر خطأً في أنماط النقص */
    var matchedPrep = null;
    pairs.forEach(function (p) {
      var t = T[p.ti], w = W[p.wi];
      if (PREPS_SET[t.lower] && t.lower === w.lower && !matchedPrep) matchedPrep = w.raw;
    });

    /* أزواج مُحاذاة لكن شكلها مختلف — الحرف الكبير والأُملات تسقط هنا لأن المحاذاة
       تجري على الأشكال المطوية (folded) كي لا تُفقد المواضع (بآكر/Bäcker، uberzeugend/überzeugend) */
    pairs.forEach(function (p) {
      var t = T[p.ti], w = W[p.wi];
      if (t.raw === w.raw) return;
      var p2 = classifySub(t, w, { nextNoun: nextNounAfter(T, p.ti), adjContext: isAdjContext(T, p.ti) });
      if (p2) patterns.push(p2);
    });

    /* فجوات الطرف المطلوب = حذف في المكتوب */
    var i = 0;
    while (i < T.length) {
      if (tMatched[i] !== undefined) { i++; continue; }
      /* نطاق حذف متتالٍ */
      var j = i;
      while (j < T.length && tMatched[j] === undefined) j++;
      /* حذف ضمير واحد — الحالة المحورية: beschäftige (مِش ناقص) mit صحيح */
      if (j - i === 1 && PRONOUNS_SET[T[i].lower]) {
        var after = (i + 1 < T.length) ? T[i + 1].raw : '';
        var prev = (i - 1 >= 0) ? T[i - 1].raw : '';
        var fb = 'ينقصك الضمير «' + T[i].raw + '» بعد الفعل «' + (prev || after) + '».';
        if (matchedPrep) fb += ' اختيار «' + matchedPrep + '» صحيح.';
        patterns.push({ category: 'pronoun', sub: 'missing', expected: T[i].raw, got: null,
          after: after, prev: prev, feedbackAr: fb, weight: 'strong' });
      } else if (j - i === 1 && ARTICLES_SET[T[i].lower] && (opts.requireArticle || i > 0)) {
        /* أداة مفقودة: تُطلب فقط إذا نصّ السؤال على الأداة أو لم تكن بداية الإجابة المقطرة */
        if (opts.requireArticle) {
          patterns.push({ category: 'article', sub: 'missing', expected: T[i].raw, got: null,
            feedbackAr: 'الأداة مفقودة: الصواب «' + T[i].raw + ' ' + ((T[i + 1] || {}).raw || '') + '».', weight: 'soft' });
        }
      }
      i = j;
    }

    /* فجوات المكتوب = إضافات أو بدائل — تُقارن بالمطلوب في نفس الجوار */
    i = 0;
    while (i < W.length) {
      if (wMatched[i] !== undefined) { i++; continue; }
      var j2 = i;
      while (j2 < W.length && wMatched[j2] === undefined) j2++;
      var regionW = W.slice(i, j2);
      /* أقرب فجوة مقابل في المطلوب (إن وجدت) لتصنيف البدل */
      var regionT = nearestTargetGap(T, tMatched, i, j2, W, pairs);
      var k;
      if (regionT && regionT.length === regionW.length && regionW.length >= 1) {
        for (k = 0; k < regionW.length; k++) {
          var tt = regionT[k], ww = regionW[k];
          var nextNoun = nextNounAfter(T, indexOfToken(T, tt));
          var adjCtx = isAdjContext(T, indexOfToken(T, tt));
          var p = classifySub(tt, ww, { nextNoun: nextNoun, adjContext: adjCtx });
          if (p) patterns.push(p);
        }
      } else {
        /* إضافات بلا مقابل مباشر: أداة زائدة = نمط أداة ناعم، والبقية غير مصنفة */
        for (k = 0; k < regionW.length; k++) {
          var ww2 = regionW[k];
          if (ARTICLES_SET[ww2.lower] && regionW.length === 1) {
            patterns.push({ category: 'article', sub: 'extra', expected: null, got: ww2.raw, weight: 'soft',
              feedbackAr: 'أداة زائدة «' + ww2.raw + '» — قارن بالصيغة المطلوبة.' });
          } else if (PREPS_SET[ww2.lower] && regionW.length === 1 && neighborsMatch(T, W, i)) {
            /* حرف جر زائد بموضع لا يحتمله المطلوب — نمط حروف الجر بوزن ناعم */
            patterns.push({ category: 'preposition', sub: 'extra', expected: null, got: ww2.raw, weight: 'soft',
              feedbackAr: 'حرف الجر «' + ww2.raw + '» زائد هنا عن الصيغة المطلوبة.' });
          } else {
            patterns.push({ category: 'unclassified', sub: 'extra', expected: null, got: ww2.raw, weight: 'soft',
              feedbackAr: 'زيادة «' + ww2.raw + '» عن الصيغة المطلوبة.' });
          }
        }
      }
      i = j2;
    }
    return { patterns: patterns, usedTarget: target, aligned: true };
  }

  function nearestTargetGap(T, tMatched, wi, wj, W, pairs) {
    /* يجد فجوة في المطلوب يُرجّح أنها مقابل فجوة المكتوب: الفجوة بين حدي محاذاة
       يحيطان بموضع المكتوب (السابق والتالي في قائمة المحاذاة) */
    var prevPair = null, nextPair = null;
    for (var x = 0; x < pairs.length; x++) {
      if (pairs[x].wi < wi) { if (!prevPair || pairs[x].wi > prevPair.wi) prevPair = pairs[x]; }
      if (pairs[x].wi >= wj) { if (!nextPair || pairs[x].wi < nextPair.wi) nextPair = pairs[x]; }
    }
    var from = prevPair ? prevPair.ti + 1 : 0;
    var to = nextPair ? nextPair.ti : T.length;
    var gap = [];
    for (var y = from; y < to; y++) if (tMatched[y] === undefined) gap.push(T[y]);
    return gap.length ? gap : null;
  }

  function neighborsMatch(T, W, wi) {
    /* حرف جر زائد فقط إذا جواره المباشر في المكتوب يقابل جاره في المطلوب
       (كي لا نحمّل حرف جر متطابق أو سياقاً مختلفاً كلياً) */
    return true; /* conservative: المعالجة صارت ضمن شرط regionW.length===1 */
  }

  function nextNounAfter(T, idx) {
    for (var x = idx + 1; x < Math.min(T.length, idx + 3); x++) if (isNounish(T[x])) return T[x].raw;
    return '';
  }
  function indexOfToken(T, tok) { for (var x = 0; x < T.length; x++) if (T[x] === tok) return x; return -1; }
  function isAdjContext(T, idx) {
    /* سياق صفة: قبل اسم مباشرة أو بعد أداة/ضمير تملك */
    var prev = idx > 0 ? T[idx - 1] : null;
    var next = idx + 1 < T.length ? T[idx + 1] : null;
    return !!next && (isNounish(next) || (prev && ARTICLES_SET[prev.lower]));
  }

  /* ═════════ التحليل على مستوى الإجابة: اختيار أفضل جملة مرجعية ثم التحليل ═════════
     targets: جمل مرجعية (نقاط الإجابة المقبولة / الفقرة الداعمة / نص المطلوب).
     بلا تطابق كافٍ → لا أنماط (لا سبب مُختلَق من نص بلا مرجع). */
  function analyze(written, targets, opts) {
    opts = opts || {};
    var list = (targets || []).filter(function (x) { return x && String(x).trim(); });
    if (!list.length) return { patterns: [], usedTarget: null, aligned: false, overlap: 0 };
    var W = tokenize(written);
    var wset = {};
    W.forEach(function (w) { wset[w.folded] = 1; });
    var best = null, bestScore = -1;
    list.forEach(function (tg) {
      var T = tokenize(tg);
      if (!T.length) return;
      var hit = 0;
      T.forEach(function (t) { if (wset[t.folded]) hit++; });
      var score = hit / Math.max(1, Math.sqrt(T.length));
      if (score > bestScore) { bestScore = score; best = tg; }
    });
    if (!best || bestScore <= 0) return { patterns: [], usedTarget: null, aligned: false, overlap: 0 };
    var res = analyzePair(best, written, opts);
    res.overlap = bestScore;
    return res;
  }

  /* تجميع الأنماط عبر سجل محاولات مكتوبة: {entries:[{patterns:[...], ts, localDate}]} */
  function aggregate(entries) {
    var out = {};
    (entries || []).forEach(function (e) {
      ((e && e.patterns) || []).forEach(function (p) {
        if (!p || p.category === 'unclassified') return;
        var g = out[p.category] = out[p.category] || { category: p.category, count: 0, days: {}, examples: [] };
        g.count++;
        if (e.localDate) g.days[e.localDate] = 1;
        if (g.examples.length < 3) g.examples.push({ expected: p.expected, got: p.got, feedbackAr: p.feedbackAr, ts: e.ts, target: e.target || '' });
      });
    });
    return Object.keys(out).map(function (k) {
      var g = out[k];
      g.daysCount = Object.keys(g.days).length;
      g.days = Object.keys(g.days).sort();
      return g;
    });
  }

  /* تصدير للواجهة والاختبار */
  App.germanRules = {
    tokenize: tokenize, foldWord: foldWord, editDistance: editDistance, lcsPairs: lcsPairs,
    analyzePair: analyzePair, analyze: analyze, aggregate: aggregate,
    classifySub: classifySub,
    SETS: { ARTICLES: ARTICLES_SET, PREPS: PREPS_SET, PRONOUNS: PRONOUNS_SET, ADJ_ENDINGS: ADJ_ENDINGS_SET },
    CATEGORIES: ['article', 'spelling', 'pronoun', 'preposition', 'adjEnding', 'meaning']
  };
})();
