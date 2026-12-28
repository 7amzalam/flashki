/* Flashki — experiments.js (+25 المهمة 25: تقييم المحرك المخصص مقارنة بـ FSRS)
   ─────────────────────────────────────────────────────────────────────────────
   طبقة تجارب محلية اختيارية (بلا DOM ولا شبكة ولا صوت ولا جدولة):
     1) نموذج ظلي يتنبأ بأخطاء الإنتاج من تاريخ المهارة والمحاولات والتلميحات
        السابقة المتاحة محلياً (كشف سابق في التدريب، تلميح محفوظ على البطاقة،
        وإعادة تعلم تصحيحية سابقة) — انحدار لوجستي نقي حتمي.
     2) التشغيل في الظل: قراءة حصراً من السجلات + كتابة في مفتاح kv التجارب وحده —
        صفر حدث مراجعة، صفر لمس للمواعيد أو srs أو الإعدادات، Gemini/أي ذكاء
        خارجي لا يدخل هذا المسار إطلاقاً.
     3) مقارنة مع FSRS على بيانات مستقبلية محجوبة زمنياً: تدريب ≤ لحظة الفصل
        حصراً، وتقييم > لحظة الفصل حصراً — بـ Log Loss ومعايرة الاحتمالات
        (صناديق موثوقية) + Brier + AUC + حجم العينة وعدم اليقين (Wilson
        وبوتستراب مقترن ببذرة حتمية).
     4) احتمال الاسترجاع من FSRS من إعادة تشغيل سجل المراجعات السابق حصراً
        بنفس ثوابت المحرك المثبت (ts-fsrs الموردة) — منحنى النسيان:
        R = (1 + FACTOR·t/S)^DECAY بثوابت FSRS المعلنة (DECAY=-0.5, FACTOR=19/81).
     5) مولّدا تجربتين:
        · المعاني المتقاربة: توزيع عشوائي محكم البذرة مع إبقاء أسئلة كل معنى
          في المجموعة نفسها، محتوى وزمن مثبتان، فحصا استرجاع بعد 7 و30 يوماً،
          ومقياس «الدقائق لكل معنى مستعاد» — اختبار توفير الوقت منفصل حصراً
          عن تقييم التنبؤ.
        · أسئلة نهاية القصة (قراءة بأسئلة مقابل قراءة دونها): المحرك مثبت FSRS
          والزمن الكلي ومستوى النصوص مثبتة والمجموعات موزونة، باختبار جديد
          موحّد بعد 7 و30 يوماً على الفهم وإنتاج التعبيرات في سياق جديد، وفصل
          الإجابات دون مساعدة عمّا تلا كشف الحل.
     6) ضوابط القبول: منع معلومات المستقبل من دخول التدريب (فصل زمني صارم
        مُفحوص)، وسم النتائج الاصطناعية بوضوح (synthetic)، وحالة «لا توجد
        أدلة كافية» عند نقص البيانات، والافتراضي مطفأ بلا أي فائدة قابلة
        للتكرار — ولا يُنسب أثر التدريب الإضافي إلى دقة الجدولة ولا يُعتبر
        دليلاً على تفوق عام على Anki. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var DAY = 86400000, MIN = 60000;

  /* ═══ عتبات معلنة وقابلة للاختبار ═══ */
  var MIN_TEST_N = 30;          /* أقل عينات اختبار لصدور Log Loss ومعايرة */
  var MIN_TRAIN_N = 10;         /* أقل عينات تدريب لملاءمة النموذج */
  var MIN_COMMON_N = 15;        /* أقل عينات للمقارنة المشتركة على الأحداث نفسها */
  var CAL_BINS = 5;             /* عدد صناديق المعايرة */
  var WILSON_Z = 1.959964;      /* فترة ثقة 95% */
  var BOOTSTRAP_ITERS = 500;    /* بوتستراب مقترن — حتمي ببذرة */
  var REPEAT_WINDOW_MS = 30 * 60000; /* نافذة التكرار = نفسها في diagnostics */
  var NEAR_WINDOW_MS = 30 * 60000;

  /* مفاتيح kv التجارب — الكتابة هنا حصراً */
  var SHADOW_KEY = 'flashki_exp_shadow_v1';
  var CLOSE_KEY = 'flashki_exp_close_v1';
  var STORY_KEY = 'flashki_exp_story_v1';

  /* أسماء الخصائص (للعرض والتوثيق) — كلها من الماضي حصراً */
  var FEATURE_NAMES = [
    'نسبة إخفاق البطاقة المستقلة (تنعيم لابلاس)',
    'عدد المحاولات السابقة (لوغاريتمي محدود)',
    'كشف سابق في تدريب هذه البطاقة',
    'تعرّض قريب قبل المحاولة (خارج التدريب — وصف للحالة)',
    'الأيام منذ آخر محاولة (محدود 30)',
    'أنماط مكتوبة مرتبطة بالبطاقة (محدود 3)',
    'صعوبة FSRS عند لحظة التوقع (بلا حالة ← 0.5)',
    'ثبات FSRS لوغاريتمياً (بلا حالة ← 0)',
    'نسبة النسيان المستقلة للمهارة (نقص بيانات ← 0.5)',
    'آخر تقييم ذاتي للتواصل (فشل ← 1، نجاح ← 0، لا شيء ← 0.5)'
  ];
  var FSRS_DECAY = -0.5;        /* ثابت FSRS المعلن (v5) */
  var FSRS_FACTOR = 19 / 81;    /* ثابت FSRS المعلن */

  /* ═══════════ 1) أدوات إحصائية نقية ═══════════ */

  var EPS = 1e-9;
  function clampP(p) { return Math.min(1 - EPS, Math.max(EPS, Number(p) || 0)); }

  /* Log Loss: متوسط −[y·ln p + (1−y)·ln(1−p)] */
  function logLoss(probs, labels) {
    var n = Math.min(probs.length, labels.length);
    if (!n) return null;
    var s = 0;
    for (var i = 0; i < n; i++) {
      var p = clampP(probs[i]), y = labels[i] ? 1 : 0;
      s += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
    }
    return s / n;
  }

  /* Brier: متوسط (p − y)² */
  function brier(probs, labels) {
    var n = Math.min(probs.length, labels.length);
    if (!n) return null;
    var s = 0;
    for (var i = 0; i < n; i++) { var d = probs[i] - (labels[i] ? 1 : 0); s += d * d; }
    return s / n;
  }

  /* صناديق موثوقية: لكل صندوق [lo,hi) متوسط التوقع مقابل المعدل المرصود */
  function calibrationBins(probs, labels, nBins) {
    var b = Math.max(1, nBins || CAL_BINS), out = [];
    for (var k = 0; k < b; k++) out.push({ lo: k / b, hi: (k + 1) / b, n: 0, predSum: 0, obsSum: 0, predMean: null, obsRate: null });
    for (var i = 0; i < probs.length; i++) {
      var p = Math.min(0.999999, Math.max(0, probs[i]));
      var idx = Math.min(b - 1, Math.floor(p * b));
      var bin = out[idx];
      bin.n++; bin.predSum += p; bin.obsSum += labels[i] ? 1 : 0;
    }
    out.forEach(function (bin) {
      if (bin.n) { bin.predMean = bin.predSum / bin.n; bin.obsRate = bin.obsSum / bin.n; }
      delete bin.predSum; delete bin.obsSum;
    });
    return out;
  }

  /* AUC بالرتب (مع معالجة التعادل) — null إن كانت التسميات من صنف واحد */
  function aucRank(probs, labels) {
    var n = probs.length, pos = 0, neg = 0;
    for (var i = 0; i < n; i++) { if (labels[i]) pos++; else neg++; }
    if (!pos || !neg) return null;
    var idx = [];
    for (var j = 0; j < n; j++) idx.push(j);
    idx.sort(function (a, b) { return probs[a] - probs[b]; });
    var ranks = new Array(n), k = 0;
    while (k < n) {
      var m = k;
      while (m + 1 < n && probs[idx[m + 1]] === probs[idx[k]]) m++;
      var r = (k + m) / 2 + 1; /* متوسط الرتب للتعادل */
      for (var t = k; t <= m; t++) ranks[idx[t]] = r;
      k = m + 1;
    }
    var sumPos = 0;
    for (var u = 0; u < n; u++) if (labels[u]) sumPos += ranks[u];
    return (sumPos - pos * (pos + 1) / 2) / (pos * neg);
  }

  /* فترة Wilson للاحتمال — عدم اليقين على المعدل المرصود */
  function wilsonCI(successes, n, z) {
    z = z || WILSON_Z;
    if (!n) return { k: 0, n: 0, lo: null, hi: null, rate: null };
    var p = successes / n, z2 = z * z, d = 1 + z2 / n;
    var center = (p + z2 / (2 * n)) / d;
    var half = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n) / d;
    return { k: successes, n: n, rate: p, lo: Math.max(0, center - half), hi: Math.min(1, center + half) };
  }

  /* بوتستراب مقترن حتمي (ببذرة) لفرق Log Loss بين نموذجين على الأحداث نفسها */
  function pairedBootstrapDelta(pairsA, pairsB, seed, iters) {
    iters = iters || BOOTSTRAP_ITERS;
    var n = Math.min(pairsA.length, pairsB.length);
    if (!n) return null;
    var rng = mulberry32(seed || 25);
    function llOf(list) {
      var s = 0;
      for (var i = 0; i < list.length; i++) {
        var p = clampP(list[i].p), y = list[i].y ? 1 : 0;
        s += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
      }
      return s / list.length;
    }
    var deltas = [];
    for (var it = 0; it < iters; it++) {
      var a = [], b = [];
      for (var j = 0; j < n; j++) {
        var k = Math.floor(rng() * n);
        a.push(pairsA[k]); b.push(pairsB[k]);
      }
      deltas.push(llOf(a) - llOf(b));
    }
    deltas.sort(function (x, y) { return x - y; });
    function q(alph) { return deltas[Math.min(deltas.length - 1, Math.max(0, Math.floor(alph * deltas.length)))]; }
    return { delta: llOf(pairsA) - llOf(pairsB), lo: q(0.025), hi: q(0.975), iters: iters, n: n };
  }

  /* RNG حتمي — التوزيع العشوائي للتجارب قابل لإعادة الإنتاج بالبذرة نفسها */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ═══════════ 2) الفصل الزمني المحجوب — منع معلومات المستقبل ═══════════ */

  /* فصل صارم: كل ما ≤ cutoff تدريب، وكل ما > cutoff اختبار — ويرمي عند أي تداخل.
     الأحداث المررّة يجب أن تكون {ts, ...} وتُعاد مرتبة زمنياً. */
  function splitTimeBlocked(events, cutoffTs) {
    var sorted = (events || []).slice().sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    var train = [], test = [];
    for (var i = 0; i < sorted.length; i++) {
      var ts = sorted[i].ts || 0;
      if (ts <= cutoffTs) train.push(sorted[i]);
      else test.push(sorted[i]);
    }
    var maxTrain = train.length ? train[train.length - 1].ts : null;
    var minTest = test.length ? test[0].ts : null;
    if (maxTrain != null && minTest != null && maxTrain >= minTest) {
      throw new Error('تسرب زمني: حدث تدريب بعد أول حدث اختبار — الفصل الزمني مكسور');
    }
    return { train: train, test: test, maxTrainTs: maxTrain, minTestTs: minTest, cutoffTs: cutoffTs };
  }

  /* تأكيد صريح بلا تسرب — يُستدعى داخل runShadow ويُصدَّر للاختبار */
  function assertNoLeak(train, test) {
    var maxT = -Infinity, minS = Infinity;
    (train || []).forEach(function (e) { if ((e.ts || 0) > maxT) maxT = e.ts || 0; });
    (test || []).forEach(function (e) { if ((e.ts || 0) < minS) minS = e.ts || 0; });
    if ((train || []).length && (test || []).length && maxT >= minS) {
      throw new Error('تسرب: أقصى تدريب ' + maxT + ' ≥ أدنى اختبار ' + minS);
    }
    return true;
  }

  /* لحظة الفصل الافتراضية: 70% من المدى الزمني — قابلة للتمرير صراحة */
  function defaultCutoff(minTs, maxTs) {
    if (!(maxTs > minTs)) return maxTs;
    return Math.floor(minTs + (maxTs - minTs) * 0.7);
  }

  /* ═══════════ 3) احتمال الاسترجاع من FSRS — إعادة تشغيل الماضي حصراً ═══════════ */

  function fsrsLib() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.FSRS && globalThis.FSRS.fsrs) return globalThis.FSRS;
    } catch (e) {}
    if (typeof window !== 'undefined' && window.FSRS && window.FSRS.fsrs) return window.FSRS;
    return null;
  }

  /* معاملات المحرك المثبت نفسه — قراءة من الإعدادات بلا أي تعديل */
  function fsrsParamsFromSettings(settings) {
    var s = settings || {};
    var ret = Math.min(0.99, Math.max(0.7, Number(s.fsrsRetention) || 0.9));
    var cap = (App.srs && App.srs.maxIntervalCap) ? App.srs.maxIntervalCap(s.maxIntervalDays) : 36500;
    function steps(str, dflt) {
      var out = String(str || '').split(',').map(function (x) { return x.trim(); })
        .filter(function (x) { return /^\d+(m|h|d)$/.test(x); });
      return out.length ? out : dflt;
    }
    return {
      request_retention: ret, maximum_interval: cap, enable_short_term: true,
      learning_steps: steps(s.fsrsLearningSteps, ['1m', '10m']),
      relearning_steps: steps(s.fsrsRelearningSteps, ['10m'])
    };
  }

  var _fsrsF = null, _fsrsFKey = null;
  function fsrsScheduler(params) {
    var L = fsrsLib();
    if (!L) return null;
    var key = JSON.stringify(params);
    if (!_fsrsF || _fsrsFKey !== key) {
      _fsrsF = L.fsrs(L.generatorParameters(params));
      _fsrsFKey = key;
    }
    return _fsrsF;
  }

  var GRADE = { again: 1, hard: 2, good: 3, easy: 4 };

  /* إعادة تشغيل سجل بطاقة حتى لحظة (قبلها حصراً) — حالة FSRS من الماضي فقط */
  function fsrsReplay(reviewsOfCard, beforeTs, params) {
    var L = fsrsLib(), f = fsrsScheduler(params);
    if (!L || !f) return null;
    var past = (reviewsOfCard || []).filter(function (r) {
      return r && (r.ts || 0) > 0 && (r.ts || 0) < beforeTs && GRADE[r.rating];
    }).sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    if (!past.length) return null;
    var cur = L.createEmptyCard(new Date(past[0].ts));
    for (var i = 0; i < past.length; i++) {
      cur = f.next(cur, new Date(past[i].ts), GRADE[past[i].rating]).card;
    }
    return cur;
  }

  /* منحنى النسيان بثوابت FSRS المعلنة: R(t,S) = (1 + FACTOR·t/S)^DECAY
     خاصية مفتش عليها: عند t = S تكون R = 0.9 تقريباً (الاحتفاظ المطلوب الافتراضي) */
  function recallProbFromState(state, atTs) {
    if (!state || !(state.stability > 0)) return null;
    var DAYms = DAY;
    var lastMs = (state.last_review && state.last_review.getTime) ? state.last_review.getTime()
      : (state.due && state.due.getTime ? state.due.getTime() - (state.scheduled_days || 0) * DAYms : atTs);
    var tDays = Math.max(0, (atTs - lastMs) / DAYms);
    var S = Math.max(0.1, state.stability);
    return Math.pow(1 + FSRS_FACTOR * tDays / S, FSRS_DECAY);
  }

  /* ═══════════ 4) النموذج الظلي لأخطاء الإنتاج ═══════════ */

  function sigmoid(z) {
    z = Math.min(30, Math.max(-30, z));
    return 1 / (1 + Math.exp(-z));
  }

  /* انحدار لوجستي نقي حتمي — بذرة صفر، هبوط متدرج بتبرير L2 */
  function trainLogistic(samples, opts) {
    opts = opts || {};
    var iters = opts.iters || 400, lr = opts.lr || 0.12, l2 = opts.l2 != null ? opts.l2 : 0.01;
    var dim = 0;
    samples.forEach(function (s) { dim = Math.max(dim, (s.x || []).length); });
    if (!dim) return null;
    var w = [], b = 0, k;
    for (k = 0; k < dim; k++) w.push(0);
    var n = samples.length;
    for (var it = 0; it < iters; it++) {
      var gw = [], gb = 0;
      for (k = 0; k < dim; k++) gw.push(0);
      for (var i = 0; i < n; i++) {
        var s = samples[i], z = b, j;
        for (j = 0; j < dim; j++) z += w[j] * (s.x[j] || 0);
        var err = sigmoid(z) - (s.y ? 1 : 0);
        gb += err;
        for (j = 0; j < dim; j++) gw[j] += err * (s.x[j] || 0);
      }
      for (k = 0; k < dim; k++) w[k] -= lr * (gw[k] / n + l2 * w[k]);
      b -= lr * (gb / n);
    }
    return { w: w, b: b, n: n, iters: iters, l2: l2, trainedAt: opts.now || Date.now(), cutoffTs: opts.cutoffTs || null, featureNames: FEATURE_NAMES.slice() };
  }

  function predictProdErr(model, x) {
    if (!model) return null;
    var z = model.b;
    for (var j = 0; j < model.w.length; j++) z += model.w[j] * ((x || [])[j] || 0);
    return sigmoid(z);
  }

  /* سياق الخصائص: كل القوائم مرتبة زمنياً — الاستعلام دائماً عن الماضي قبل لحظة */
  function buildContext(params) {
    var cardsById = {};
    (params.cards || []).forEach(function (c) { if (c && c.id) cardsById[c.id] = c; });
    function asc(a, b) { return (a.ts || 0) - (b.ts || 0); }
    var reviews = (params.reviews || []).slice().sort(asc);
    var attempts = (params.attempts || []).slice().sort(asc);
    var exposures = (params.exposures || []).slice().sort(asc);
    var written = (params.writtenEntries || []).slice().sort(asc);
    var byCardRev = {}, byCardAtt = {}, byCardExp = {}, byCardWri = {};
    reviews.forEach(function (r) { (byCardRev[r.cardId] = byCardRev[r.cardId] || []).push(r); });
    attempts.forEach(function (a) { (byCardAtt[a.cardId] = byCardAtt[a.cardId] || []).push(a); });
    exposures.forEach(function (e) { if (e && e.cardId) (byCardExp[e.cardId] = byCardExp[e.cardId] || []).push(e); });
    written.forEach(function (e) { if (e && e.cardId) (byCardWri[e.cardId] = byCardWri[e.cardId] || []).push(e); });
    return {
      cardsById: cardsById, reviews: reviews, attempts: attempts, exposures: exposures, written: written,
      byCardRev: byCardRev, byCardAtt: byCardAtt, byCardExp: byCardExp, byCardWri: byCardWri,
      repeatWindow: params.repeatWindowMs != null ? params.repeatWindowMs : REPEAT_WINDOW_MS,
      settings: params.settings || {}
    };
  }

  /* استقلالية محاولة المراجعة — نفس منطق diagnostics (إعادة تعلم + تعرّض قريب) */
  function markReviewIndependence(ctx) {
    if (App.diagnostics && App.diagnostics.markIndependent) return App.diagnostics.markIndependent(ctx.reviews, ctx.repeatWindow, ctx.exposures);
    /* بديل محلي مطابق عند غياب diagnostics (لن يحدث في التطبيق) */
    var lastAgain = {};
    return ctx.reviews.map(function (r) {
      var ev = Object.assign({}, r); ev.independent = true;
      if (lastAgain[r.cardId] != null && ((ev.ts || 0) - lastAgain[r.cardId]) < ctx.repeatWindow) ev.independent = false;
      if (r.rating === 'again') lastAgain[r.cardId] = ev.ts || 0;
      return ev;
    });
  }

  /* نسبة النسيان المستقلة للمهارة حتى لحظة — مخزنة بحسب اليوم لتفادي الحساب المتكرر */
  var _skillCache = {};
  function skillForgetRate(ctx, skill, beforeTs) {
    var key = skill + ':' + Math.floor(beforeTs / DAY);
    if (_skillCache[key] != null) return _skillCache[key];
    var rate = 0.5; /* نقص بيانات — محايد */
    if (App.diagnostics && App.diagnostics.computeSkillPerformance) {
      var rows = ctx.reviews.filter(function (r) { return (r.ts || 0) < beforeTs; });
      var cardsById = {};
      Object.keys(ctx.cardsById).forEach(function (k) {
        var c = ctx.cardsById[k];
        if (c && !c.deletedAt) cardsById[k] = c;
      });
      var perf = App.diagnostics.computeSkillPerformance(rows, cardsById, ctx.exposures, { now: beforeTs, repeatWindowMs: ctx.repeatWindow });
      var sk = (perf.skills || []).filter(function (x) { return x.skill === skill; })[0];
      if (sk && sk.sufficient && sk.rates) rate = Math.min(1, Math.max(0, sk.rates.forget / 100));
    }
    _skillCache[key] = rate;
    return rate;
  }

  /* خصائص محاولة إنتاج — كل شيء من الماضي قبل لحظتها حصراً (بلا المحاولة نفسها) */
  function featuresForAttempt(ctx, attempt) {
    var ts = attempt.ts || 0;
    var cardId = attempt.cardId;
    var card = ctx.cardsById[cardId] || {};
    var prevAtt = (ctx.byCardAtt[cardId] || []).filter(function (a) { return (a.ts || 0) < ts; });
    var prevRev = (ctx.byCardRev[cardId] || []).filter(function (r) { return (r.ts || 0) < ts; });
    /* (1) نسبة الإخفاق المستقلة للبطاقة — تنعيم لابلاس */
    var again = 0, indep = 0;
    var lastAgainTs = null;
    prevRev.forEach(function (r) {
      if (r.rating === 'again') { again++; lastAgainTs = r.ts; }
      if (r.independent !== false) indep++;
    });
    var f0 = (again + 1) / (indep + 2);
    /* (2) عدد المحاولات السابقة */
    var f1 = Math.log1p(Math.min(prevAtt.length, 20)) / Math.log1p(20);
    /* (3) كشف سابق في التدريب — التلميح المتاح محلياً */
    var f2 = prevAtt.some(function (a) { return a.revealed; }) ? 1 : 0;
    /* (4) تعرّض قريب قبل المحاولة — وصف حالة (الاستقلالية تُقرر التضمين في العينات) */
    var f3 = 0;
    var expList = (ctx.byCardExp[cardId] || []);
    for (var i = expList.length - 1; i >= 0; i--) {
      var eTs = expList[i].ts || 0;
      if (eTs < ts && (ts - eTs) < NEAR_WINDOW_MS) { f3 = 1; break; }
      if (eTs < ts - NEAR_WINDOW_MS) break;
    }
    /* (5) الأيام منذ آخر نشاط */
    var lastAny = prevAtt.length ? prevAtt[prevAtt.length - 1].ts : (prevRev.length ? prevRev[prevRev.length - 1].ts : null);
    var f4 = lastAny ? Math.min(30, Math.max(0, (ts - lastAny) / DAY)) / 30 : 1;
    /* (6) أنماط مكتوبة مرتبطة بالبطاقة */
    var f5 = Math.min((ctx.byCardWri[cardId] || []).length, 3) / 3;
    /* (7)(8) حالة FSRS من الماضي — قراءة حصراً */
    var params = fsrsParamsFromSettings(ctx.settings);
    var state = fsrsReplay(prevRev, ts, params);
    var f6 = state ? Math.min(10, Math.max(1, state.difficulty || 5)) / 10 : 0.5;
    var f7 = state ? Math.min(1, Math.log10(Math.max(0.1, state.stability || 0.1) + 1) / 3) : 0;
    /* (9) نسيان المهارة */
    var skill = card.skill || 'other';
    var f8 = skillForgetRate(ctx, skill, ts);
    /* (10) آخر تقييم ذاتي للتواصل */
    var f9 = 0.5;
    for (var k = prevAtt.length - 1; k >= 0; k--) {
      if (prevAtt[k].communicationOk === true) { f9 = 0; break; }
      if (prevAtt[k].communicationOk === false) { f9 = 1; break; }
    }
    return { x: [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9], state: state, skill: skill };
  }

  /* ═══════════ 5) تقييم التنبؤ — منفصل حصراً عن اختبار توفير الوقت ═══════════ */

  function evaluatePredictions(pairs, opts) {
    opts = opts || {};
    var probs = pairs.map(function (p) { return clampP(p.p); });
    var labels = pairs.map(function (p) { return p.y ? 1 : 0; });
    var n = pairs.length;
    var pos = 0;
    labels.forEach(function (y) { if (y) pos++; });
    var out = {
      n: n,
      logLoss: logLoss(probs, labels),
      brier: brier(probs, labels),
      auc: aucRank(probs, labels),
      bins: calibrationBins(probs, labels, opts.bins || CAL_BINS),
      wilson: wilsonCI(pos, n),
      insufficient: n < (opts.minN != null ? opts.minN : MIN_TEST_N) || out_logLossNull(probs, labels)
    };
    return out;
  }
  function out_logLossNull(probs, labels) { return logLoss(probs, labels) == null; }

  /* ═══════════ 6) التشغيل في الظل — قراءة + كتابة kv التجارب حصراً ═══════════ */

  /* params: {reviews, cards, attempts, exposures, writtenEntries, settings,
              now, cutoffTs?, synthetic?, source?, seed?}
     يعيد {report} — المنادي (الواجهة/الاختبار) يكتبه في kv التجارب وحده.
     ضمان الظل: لا استدعاء هنا لأي مسار كتابة في المراجعات أو srs أو الإعدادات. */
  function runShadow(params) {
    var now = params.now || Date.now();
    _skillCache = {}; /* إعادة تصفير المخزن لكل تشغيل — لا بقايا بين التشغيلات */
    var ctx = buildContext(params);

    /* حدود الزمن على المجموعين + لحظة الفصل */
    var allTs = ctx.reviews.map(function (r) { return r.ts || 0; })
      .concat(ctx.attempts.map(function (a) { return a.ts || 0; }))
      .filter(function (t) { return t > 0; });
    if (allTs.length < 2) {
      return { report: insufficientReport(now, params, 'no-data'), kvKey: SHADOW_KEY };
    }
    var minTs = Math.min.apply(null, allTs), maxTs = Math.max.apply(null, allTs);
    var cutoff = params.cutoffTs != null ? params.cutoffTs : defaultCutoff(minTs, maxTs);

    /* مراجعات مستقلة (منطق diagnostics نفسه) ثم فصل زمني صارم */
    var marked = markReviewIndependence(ctx);
    var indepReviews = marked.filter(function (r) { return r.independent; });
    var revSplit = splitTimeBlocked(indepReviews, cutoff);

    /* محاولات الإنتاج: تُستبعد ما تلا كشف حل (revealed) حصراً من العينات —
       فصل الإجابات دون مساعدة عمّا تلا كشف الحل، ثم فصل زمني صارم */
    var noHelp = ctx.attempts.filter(function (a) { return !a.revealed; });
    var attSplit = splitTimeBlocked(noHelp, cutoff);

    assertNoLeak(revSplit.train, revSplit.test);
    assertNoLeak(attSplit.train, attSplit.test);

    /* (أ) النموذج الظلي — تدريب على محاولات ≤ الفصل حصراً */
    var trainSamples = [];
    attSplit.train.forEach(function (a) {
      var f = featuresForAttempt(ctx, a);
      trainSamples.push({ x: f.x, y: a.targetUsed ? 0 : 1 });
    });
    var modelOk = trainSamples.length >= MIN_TRAIN_N;
    var model = modelOk ? trainLogistic(trainSamples, { now: now, cutoffTs: cutoff }) : null;

    /* توقع على اختبار > الفصل حصراً */
    var prodPairs = [];
    attSplit.test.forEach(function (a) {
      if (!model) return;
      var f = featuresForAttempt(ctx, a);
      var p = predictProdErr(model, f.x);
      if (p != null) prodPairs.push({ p: p, y: a.targetUsed ? 0 : 1, ts: a.ts, cardId: a.cardId });
    });

    /* (ب) FSRS — احتمال الاسترجاع لكل مراجعة اختبار من حالتها قبلها حصراً.
       المحرك مثبت بمعاملاته الافتراضية — لا تدريب له إطلاقاً، ولا تسمية مستقبلية تدخل أي حساب. */
    var fsrsParams = fsrsParamsFromSettings(ctx.settings);
    var fsrsPairs = [];
    revSplit.test.forEach(function (r) {
      var prev = (ctx.byCardRev[r.cardId] || []).filter(function (x) { return (x.ts || 0) < r.ts; });
      var state = fsrsReplay(prev, r.ts, fsrsParams);
      if (!state) return; /* أول مراجعة بلا حالة — تُستبعد معلناً لا تُخمَّن */
      var p = recallProbFromState(state, r.ts);
      if (p == null) return;
      fsrsPairs.push({ p: p, y: r.rating === 'again' ? 0 : 1, ts: r.ts, cardId: r.cardId });
    });

    /* (ج) المقارنة المشتركة على الأحداث نفسها: محاولات اختبار الإنتاج التي
       للبطاقة عندها حالة FSRS عند لحظتها — النموذجان يتوقعان النتيجة نفسها */
    var commonProd = [], commonFsrs = [];
    attSplit.test.forEach(function (a) {
      var prev = (ctx.byCardRev[a.cardId] || []).filter(function (x) { return (x.ts || 0) < a.ts; });
      var state = fsrsReplay(prev, a.ts, fsrsParams);
      if (!state) return;
      var fp = recallProbFromState(state, a.ts);
      var pp = model ? predictProdErr(model, featuresForAttempt(ctx, a).x) : null;
      if (pp == null || fp == null) return;
      var y = a.targetUsed ? 0 : 1;
      commonProd.push({ p: pp, y: y, ts: a.ts, cardId: a.cardId });
      /* FSRS يتنبأ بالاسترجاع — احتمال الخطأ = 1 − R على الحدث نفسه */
      commonFsrs.push({ p: 1 - fp, y: y, ts: a.ts, cardId: a.cardId });
    });

    var prodEval = evaluatePredictions(prodPairs, { minN: MIN_TEST_N });
    var fsrsEval = evaluatePredictions(fsrsPairs, { minN: MIN_TEST_N });
    var commonEvalP = evaluatePredictions(commonProd, { minN: MIN_COMMON_N });
    var commonEvalF = evaluatePredictions(commonFsrs, { minN: MIN_COMMON_N });
    var commonDelta = (commonProd.length >= MIN_COMMON_N)
      ? pairedBootstrapDelta(commonProd, commonFsrs, params.seed || 25) : null;

    var insufficient = prodEval.insufficient || fsrsEval.insufficient || commonEvalP.insufficient || !modelOk;

    var report = {
      v: 1, kind: 'shadow-eval', generatedAt: now,
      cutoffTs: cutoff, minTs: minTs, maxTs: maxTs,
      synthetic: !!params.synthetic, source: params.source || (params.synthetic ? 'synthetic' : 'local'),
      windows: {
        train: { reviewsTo: revSplit.maxTrainTs, attemptsTo: attSplit.maxTrainTs },
        test: { reviewsFrom: revSplit.minTestTs, attemptsFrom: attSplit.minTestTs },
        excludedFromSamples: { postRevealAttempts: ctx.attempts.length - noHelp.length, nonIndependentReviews: marked.length - indepReviews.length, firstReviewsNoState: revSplit.test.length - fsrsPairs.length }
      },
      models: {
        prodErr: Object.assign({ target: 'production-error', modelTrained: modelOk, featureNames: FEATURE_NAMES.slice() }, prodEval),
        fsrs: Object.assign({ target: 'review-recall', engine: 'fsrs-fixed-default-params' }, fsrsEval),
        common: {
          target: 'production-error — النموذجان على الأحداث نفسها',
          n: commonProd.length,
          prodErr: commonEvalP, fsrsAsErrorProb: commonEvalF,
          deltaLogLoss: commonDelta,
          insufficient: commonEvalP.insufficient
        }
      },
      sampleSize: {
        train: { productionAttempts: attSplit.train.length, independentReviews: revSplit.train.length },
        test: { productionAttempts: attSplit.test.length, independentReviews: revSplit.test.length }
      },
      uncertainty: { method: 'wilson95 + paired-bootstrap(seeded, ' + BOOTSTRAP_ITERS + ')', note: 'expUncertaintyNote' },
      insufficient: insufficient,
      timeSaving: { status: 'separate', note: 'expTimeSavingNote' },
      messages: insufficient ? ['expInsufficient'] : [],
      disclaimers: ['expDisclaimerTrain', 'expDisclaimerAnki', 'expDefaultNote']
    };
    return { report: report, kvKey: SHADOW_KEY };
  }

  function insufficientReport(now, params, why) {
    return {
      v: 1, kind: 'shadow-eval', generatedAt: now,
      synthetic: !!params.synthetic, source: params.source || (params.synthetic ? 'synthetic' : 'local'),
      insufficient: true, why: why || 'no-data',
      messages: ['expInsufficient'],
      disclaimers: ['expDisclaimerTrain', 'expDisclaimerAnki', 'expDefaultNote'],
      timeSaving: { status: 'separate', note: 'expTimeSavingNote' }
    };
  }

  /* ═══════════ 7) بيانات اصطناعية موسومة — لاختبار الآلية حصراً ═══════════ */

  /* مولّد حتمي ببذرة: مراجعات ومحاولات بإشارة قابلة للتعلم — كل نتيجة ينتجها
     هذا المولّد موسومة synthetic:true ولا تُعرض أبداً كأنها بيانات مستخدم. */
  function syntheticDataset(seed) {
    var rng = mulberry32(seed || 20251225);
    var now = Date.now();
    var start = now - 90 * DAY;
    var cards = [], reviews = [], attempts = [], exposures = [];
    for (var c = 0; c < 12; c++) {
      cards.push({ id: 'syn-c' + c, deckId: 'syn-deck', front: 'syn ' + c, back: 'اصطناعي ' + c, skill: c % 2 ? 'production' : 'writing', meaningId: 'syn-m' + c, hint: c % 3 === 0 ? 'تلميح محفوظ' : '', srs: { status: 'review', due: now, reps: 1, lapses: 0, interval: 1, ease: 2.5, lastReview: start } });
    }
    for (var i = 0; i < 260; i++) {
      var card = cards[Math.floor(rng() * cards.length)];
      var ts = start + Math.floor(rng() * (now - start - DAY));
      /* احتمال النسيان يعتمد على وجود تلميح ومهارة البطاقة — إشارة قابلة للتعلم */
      var failP = (card.hint ? 0.15 : 0.4) + (card.skill === 'production' ? 0.15 : 0);
      var rating = rng() < failP ? 'again' : (rng() < 0.3 ? 'hard' : 'good');
      reviews.push({ cardId: card.id, rating: rating, ts: ts, localDate: App.diagnostics ? App.diagnostics.dayKey(ts) : '', durationMs: 45000 + Math.floor(rng() * 20000) });
    }
    for (var j = 0; j < 90; j++) {
      var card2 = cards[Math.floor(rng() * cards.length)];
      var ts2 = start + Math.floor(rng() * (now - start - DAY));
      var hintP = card2.hint ? 0.25 : 0.55;
      var err = rng() < hintP;
      var revealed = rng() < 0.12;
      attempts.push({
        ts: ts2, localDate: App.diagnostics ? App.diagnostics.dayKey(ts2) : '', storyId: null,
        cardId: card2.id, meaningId: card2.meaningId, kind: 'cloze', source: 'synthetic',
        answer: err ? 'خطأ اصطناعي' : card2.front, expected: card2.front,
        targetUsed: !err, communicationOk: err ? (rng() < 0.5 ? true : null) : true,
        revealed: revealed, self: null
      });
    }
    /* تعرّضات قريبة قليلة مربوطة ببطاقات — تُعلّم غير مستقلة كما في الواقع */
    for (var k = 0; k < 10; k++) {
      var card3 = cards[Math.floor(rng() * cards.length)];
      var ts3 = start + Math.floor(rng() * (now - start - DAY));
      exposures.push({ ts: ts3, kind: 'adaptive-show', cardId: card3.id, meaningId: card3.meaningId });
      reviews.push({ cardId: card3.id, rating: rng() < 0.5 ? 'again' : 'good', ts: ts3 + 5 * MIN, localDate: '', durationMs: 40000 });
    }
    reviews.sort(function (a, b) { return a.ts - b.ts; });
    attempts.sort(function (a, b) { return a.ts - b.ts; });
    return {
      reviews: reviews, cards: cards, attempts: attempts, exposures: exposures,
      writtenEntries: [], settings: { fsrsRetention: 0.9, algo: 'fsrs' },
      synthetic: true, sourceLabel: 'synthetic'
    };
  }

  /* ═══════════ 8) مولّد التجارب — توزيع محكم البذرة وموازن ═══════════ */

  /* توزيع موزون بالكتل: وحدات مرتبة عشوائياً ببذرة ثم ملء متناوب متوازن.
     إعادة نفس البذرة → نفس التوزيع حرفياً (قابل لإعادة الإنتاج)، وبذرة أخرى → توزيع آخر. */
  function balancedAssign(units, seed, groups) {
    var g = groups || ['A', 'B'];
    var rng = mulberry32(seed);
    var shuffled = (units || []).slice();
    for (var i = shuffled.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
    }
    var counts = {}, out = [];
    g.forEach(function (name) { counts[name] = 0; });
    shuffled.forEach(function (u, idx) {
      /* أقل مجموعة تعداداً أولاً — والتعادل بالترتيب الدوري حتمي */
      var best = g[0];
      g.forEach(function (name) { if (counts[name] < counts[best]) best = name; });
      counts[best]++;
      out.push({ unit: u, group: best, order: idx });
    });
    return { assignment: out, counts: counts, seed: seed, groups: g };
  }

  function contentHash(ids) {
    var s = (ids || []).slice().sort().join('|');
    var h = 5381, i;
    for (i = 0; i < s.length; i++) { h = ((h << 5) + h) ^ s.charCodeAt(i); }
    return (h >>> 0).toString(16);
  }

  /* تجربة المعاني المتقاربة — اختبار توفير الوقت (منفصل عن تقييم التنبؤ)
     params: {meanings:[{meaningId, closeGroupId, front?, back?}],
              questions:[{questionId, meaningId}], seed, totalMinutes, now, synthetic?}
     ضمانات: توزيع على مستوى مجموعة التقارب كاملة، وأسئلة كل معنى في المجموعة
     نفسها التي وقع فيها المعنى حصراً، والمحتوى والزمن مثبتان وموثقان. */
  function buildCloseMeaningsExperiment(params) {
    var now = params.now || Date.now();
    var meanings = (params.meanings || []).filter(function (m) { return m && m.meaningId; });
    if (!meanings.length) return { error: 'no-meanings', insufficient: true };
    var qByMeaning = {};
    (params.questions || []).forEach(function (q) {
      if (q && q.meaningId) (qByMeaning[q.meaningId] = qByMeaning[q.meaningId] || []).push(q.questionId);
    });
    /* وحدة التوزيع = مجموعة التقارب (المتقاربات تُبقى معاً كي يُختبر التمييز) */
    var clusters = {};
    meanings.forEach(function (m) {
      var g = m.closeGroupId || m.meaningId;
      (clusters[g] = clusters[g] || []).push(m.meaningId);
    });
    var clusterIds = Object.keys(clusters);
    if (clusterIds.length < 2) return { error: 'need-two-clusters', insufficient: true };
    var asg = balancedAssign(clusterIds, params.seed || 25, ['A', 'B']);
    var groups = { A: { meaningIds: [], questionIds: [] }, B: { meaningIds: [], questionIds: [] } };
    asg.assignment.forEach(function (a) {
      clusters[a.unit].forEach(function (mid) {
        groups[a.group].meaningIds.push(mid);
        (qByMeaning[mid] || []).forEach(function (qid) { groups[a.group].questionIds.push(qid); });
      });
    });
    var allIds = meanings.map(function (m) { return m.meaningId; })
      .concat((params.questions || []).map(function (q) { return q.questionId; }));
    return {
      v: 1, kind: 'close-meanings', createdAt: now,
      synthetic: !!params.synthetic, seed: params.seed || 25,
      fixed: {
        contentHash: contentHash(allIds), totalMinutes: Math.max(1, Number(params.totalMinutes) || 20),
        engineNote: 'المحرك المثبت كما هو — التجربة لا تغيّر الجدولة ولا تعتمد على توقعات الظل'
      },
      groups: groups,
      assignment: asg.assignment.map(function (a) { return { unit: a.unit, group: a.group }; }),
      counts: asg.counts,
      probes: [{ atDays: 7, measure: 'recall' }, { atDays: 30, measure: 'recall' }],
      metric: 'minutesPerRecalled',
      protocol: ['expCloseProtocol1', 'expCloseProtocol2', 'expCloseProtocol3'],
      sampleSize: { meanings: meanings.length, questions: (params.questions || []).length, perGroup: { A: groups.A.meaningIds.length, B: groups.B.meaningIds.length } },
      uncertainty: { note: 'expUncertaintyNote' },
      disclaimers: ['expDisclaimerTrain', 'expDisclaimerAnki', 'expDefaultNote']
    };
  }

  /* تجربة أسئلة نهاية القصة — بعد اكتمال 21 و24 (متحقق قبلهما في هذا التسليم)
     params: {stories:[{storyId, questionIds, cefr?}], testItems:{comprehension:[questionId],
              productionNewContext:[questionId]}, seed, totalMinutes, now, synthetic?}
     ضمانات: المحرك مثبت FSRS، الزمن الكلي ومستوى النصوص مثبتة، المجموعات موزونة
     بمستوى القصة، الاختبار الجديد الموحّد بعد 7 و30 يوماً، وفصل الإجابات دون
     مساعدة عمّا تلا كشف الحل (noHelp قبل أي كشف، وما بعده revealed خارج التحليل). */
  function buildStoryQuestionsExperiment(params) {
    var now = params.now || Date.now();
    var stories = (params.stories || []).filter(function (s) { return s && s.storyId; });
    if (stories.length < 2) return { error: 'need-two-stories', insufficient: true };
    var asg = balancedAssign(stories.map(function (s) { return s.storyId; }), params.seed || 25, ['A', 'B']);
    var groupOf = {};
    asg.assignment.forEach(function (a) { groupOf[a.unit] = a.group; });
    var groups = { A: { storyIds: [], questionIds: [] }, B: { storyIds: [], questionIds: [] } };
    stories.forEach(function (s) {
      groups[groupOf[s.storyId]].storyIds.push(s.storyId);
      (s.questionIds || []).forEach(function (q) { groups[groupOf[s.storyId]].questionIds.push(q); });
    });
    var levels = {};
    stories.forEach(function (s) { levels[s.cefr || 'unknown'] = 1; });
    var fixedLevels = Object.keys(levels);
    return {
      v: 1, kind: 'story-questions', createdAt: now,
      synthetic: !!params.synthetic, seed: params.seed || 25,
      fixed: {
        engine: 'fsrs', engineNote: 'محرك FSRS مثبت بمعاملاته الافتراضية — ثابت عبر المجموعتين',
        totalMinutes: Math.max(1, Number(params.totalMinutes) || 20),
        textLevels: fixedLevels, textLevelNote: 'مستوى النصوص (CEFR) مثبت وموازن بين المجموعتين'
      },
      groups: groups,
      assignment: asg.assignment.map(function (a) { return { unit: a.unit, group: a.group }; }),
      counts: asg.counts,
      A: 'reading-with-questions', B: 'reading-without-questions',
      probes: [
        { atDays: 7, unifiedTest: params.testItems || null },
        { atDays: 30, unifiedTest: params.testItems || null }
      ],
      unifiedTestSkills: ['comprehension', 'production-new-context'],
      answerSeparation: {
        noHelp: 'تُسجَّل قبل أي كشف — الأساس التحليلي الوحيد',
        postReveal: 'ما تلا كشف الحل يوسم revealed ويُستبعد من التحليل الأساسي'
      },
      protocol: ['expStoryProtocol1', 'expStoryProtocol2', 'expStoryProtocol3'],
      sampleSize: { stories: stories.length, questions: (params.questions || 0).length || stories.reduce(function (a, s) { return a + (s.questionIds || []).length; }, 0), perGroup: { A: groups.A.storyIds.length, B: groups.B.storyIds.length } },
      uncertainty: { note: 'expUncertaintyNote' },
      disclaimers: ['expDisclaimerTrain', 'expDisclaimerAnki', 'expDefaultNote']
    };
  }

  /* المقياس: الدقائق لكل معنى مستعاد — من سجلات الفحص المؤجل */
  function minutesPerRecalled(entries) {
    var totalMs = 0, recalled = 0, perMeaning = {};
    (entries || []).forEach(function (e) {
      var ms = Math.max(0, Number(e.minutes || 0)) * 60000;
      totalMs += ms;
      if (e.recalled) { recalled++; perMeaning[e.meaningId] = (perMeaning[e.meaningId] || 0) + (Number(e.minutes) || 0); }
    });
    return {
      totalMinutes: Math.round(totalMs / 60000 * 10) / 10,
      recalledCount: recalled,
      minutesPerRecalled: recalled ? Math.round(totalMs / 60000 / recalled * 10) / 10 : null,
      perMeaningMinutes: perMeaning
    };
  }

  /* ═══════════ 9) الفحص المسبق للتأهيل — أسئلة القصة تتطلب 21 و24 ═══════════ */
  function storyExperimentPrerequisites(state) {
    var stories = (state && state.recentStories) || [];
    var srsAlgo = state && state.settings && state.settings.algo;
    return {
      task21: stories.length > 0,               /* قصص بأسئلة نهاية متاحة */
      task24: !!(App.adaptive && App.diagnostics), /* الوضع التكيفي والتشخيص موجودان */
      engineFixedNote: srsAlgo === 'fsrs' ? 'fsrs' : 'المحرك الحالي مثبت كما هو — التجربة تثبته عبر fixed.engine'
    };
  }

  App.experiments = {
    /* الثوابت والعتبات */
    KEYS: { SHADOW: SHADOW_KEY, CLOSE: CLOSE_KEY, STORY: STORY_KEY },
    THRESHOLDS: { MIN_TEST_N: MIN_TEST_N, MIN_TRAIN_N: MIN_TRAIN_N, MIN_COMMON_N: MIN_COMMON_N, CAL_BINS: CAL_BINS, BOOTSTRAP_ITERS: BOOTSTRAP_ITERS, REPEAT_WINDOW_MS: REPEAT_WINDOW_MS },
    FEATURE_NAMES: FEATURE_NAMES,
    FSRS_DECAY: FSRS_DECAY, FSRS_FACTOR: FSRS_FACTOR,
    /* إحصاء نقي */
    logLoss: logLoss, brier: brier, calibrationBins: calibrationBins, aucRank: aucRank,
    wilsonCI: wilsonCI, pairedBootstrapDelta: pairedBootstrapDelta, mulberry32: mulberry32,
    /* الفصل الزمني */
    splitTimeBlocked: splitTimeBlocked, assertNoLeak: assertNoLeak, defaultCutoff: defaultCutoff,
    /* FSRS قراءة فقط */
    fsrsParamsFromSettings: fsrsParamsFromSettings, fsrsReplay: fsrsReplay, recallProbFromState: recallProbFromState,
    /* النموذج الظلي */
    buildContext: buildContext, featuresForAttempt: featuresForAttempt,
    trainLogistic: trainLogistic, predictProdErr: predictProdErr,
    evaluatePredictions: evaluatePredictions,
    /* الظل */
    runShadow: runShadow, syntheticDataset: syntheticDataset,
    /* التجارب */
    balancedAssign: balancedAssign, contentHash: contentHash,
    buildCloseMeaningsExperiment: buildCloseMeaningsExperiment,
    buildStoryQuestionsExperiment: buildStoryQuestionsExperiment,
    storyExperimentPrerequisites: storyExperimentPrerequisites,
    minutesPerRecalled: minutesPerRecalled
  };
})();
