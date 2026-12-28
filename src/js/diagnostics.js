/* Flashki — diagnostics.js (+23 المهمة 23: تشخيص مواطن الضعف وإصلاح البطاقات)
   ─────────────────────────────────────────────────────────────────────────────
   طبقة تحليل نقية (بلا DOM ولا شبكة) على البيانات المحلية:
     · الأداء لكل مهارة من المحاولات الأولى المستقلة — بعدد العينات والفترة
       وحالة «بيانات غير كافية».
     · تمييز النجاح بصعوبة (hard) عن النسيان (again)، وتمييز التعرّض عن التقييم:
       التعرّض (عرض/استماع/كشف/تخطٍ) لا يدخل في أي نسبة إطلاقاً.
     · كشف مواطن الضعف: بطاقة تفشل (again مستقلة) في يومين متفرقين، ونمط مكتوب
       متكرر عبر سجل الأخطاء المكتوبة.
     · مقترح واحد قابل للتنفيذ لكل ضعف: مثال أو صورة أو تقسيم سؤال أو تعليق بطاقة.
   ضوابط القبول المغلَّفة هنا:
     · لا نسبة «كلام/تحدث» من بيانات إملاء: لا تُركَّب مهارة خارج الأربع المعروفة
       ولا تُخلط بيانات مهارة بأخرى (كل صف من محاولات مهارته حصراً).
     · سبب الخطأ لا يُستنتج من زر «نسيت» وحده: ضعف البطاقة بلا دليل مكتوب يبقى
       بلا تصنيف سبب (cause:'unknown') ولا يقترح تعليقاً قواعدياً مختلقاً.
     · لا استبدال معنى بلا احتفاظ بتاريخه: خطة التعديل تحرم حقول المعنى المحمية
       (lemma/translation/originalForm/language) — التقسيم ينشئ سؤالاً جديداً ولا
       يعدّل المعنى الأصلي إطلاقاً. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var DAY = 86400000;
  var SKILLS = ['comprehension', 'writing', 'production', 'listening'];

  /* عتبات معلنة وقابلة للاختبار */
  var MIN_SAMPLES = 5;               /* أقل عدد عينات لعرض نسبة — دونها «بيانات غير كافية» */
  var REPEAT_WINDOW_MS = 30 * 60000; /* تكرار إعادة التعلم خلال نصف ساعة بعد «نسيت» ليس محاولة مستقلة */
  var MIN_OCCURRENCES = 2;           /* أقل تكرار لنمط مكتوب ليُعد ضعفاً متكرراً */
  var MIN_DAYS = 2;                  /* أيام متفرقة مطلوبة — لا حكم من يوم واحد */
  var LOG_CAP = 400;                 /* سقف سجل الأخطاء المكتوبة المحلي */

  /* ═════════ 1) الأداء لكل مهارة ═════════
     reviews: [{cardId, rating:'again|hard|good|easy', ts, localDate, durationMs}]
     cardsById: {id → {skill, meaningId, front,...}}
     exposures: [{ts, kind}] أحداث تعرّض (عرض/استماع/كشف/تخطٍ) — خارج النسب حصراً؛
                (+24) يُسمح بحقل cardId اختياري لحرس التعرّض القريب */
  /* تعليم الاستقلالية (مشترك بين الأداء وضعف البطاقات): أول محاولة مستقلة دائماً،
     وأي محاولة بعد «نسيت» خلال نافذة إعادة التعلم تُعلَّم غير مستقلة (تدريب تصحيحي).
     (+24) التعرّض القريب المربوط ببطاقة (exposures بـ cardId — من الوضع التكيفي):
     محاولة تلي تعرضاً لنفس البطاقة خلال النافذة تُعلَّم غير مستقلة أيضاً (سجلّ تعرّض
     قريب يمنع اعتبارها استرجاعاً مستقلاً) — والتعرّض نفسه يبقى خارج النسب حصراً،
     والـ exposures بلا cardId (المهمة 23) تتصرف كما كانت تماماً. */
  function markIndependent(reviews, repeatWindow, exposures) {
    var lastAgain = {};
    var expByCard = {};
    (exposures || []).forEach(function (e) {
      if (e && e.cardId && (e.ts || 0) > 0) (expByCard[e.cardId] = expByCard[e.cardId] || []).push(e.ts);
    });
    Object.keys(expByCard).forEach(function (k) {
      expByCard[k].sort(function (a, b) { return a - b; });
    });
    function hadNearExposure(cardId, ts) {
      var list = expByCard[cardId];
      if (!list) return false;
      for (var i = list.length - 1; i >= 0; i--) {
        if (list[i] <= ts && (ts - list[i]) < repeatWindow) return true;
        if (list[i] < ts - repeatWindow) break;
      }
      return false;
    }
    return (reviews || []).slice().sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); })
      .map(function (r) {
        var ev = Object.assign({}, r);
        ev.independent = true;
        if (lastAgain[r.cardId] != null && ((ev.ts || 0) - lastAgain[r.cardId]) < repeatWindow) ev.independent = false;
        /* (+24) تعرّض قريب لنفس البطاقة خلال النافذة → المحاولة ليست استرجاعاً مستقلاً */
        if (ev.independent && hadNearExposure(r.cardId, ev.ts || 0)) { ev.independent = false; ev.nearExposure = true; }
        if (r.rating === 'again') lastAgain[r.cardId] = ev.ts || 0;
        return ev;
      });
  }

  function computeSkillPerformance(reviews, cardsById, exposures, opts) {
    opts = opts || {};
    var now = opts.now || Date.now();
    var bySkill = {};
    SKILLS.forEach(function (s) { bySkill[s] = []; });
    var other = [];
    var repeatWindow = opts.repeatWindowMs != null ? opts.repeatWindowMs : REPEAT_WINDOW_MS;

    /* ترتيب زمني ثم تعليم الاستقلالية على الصفوف المشتركة — (+24) مع التعرّض المربوط ببطاقة */
    var rows = markIndependent(reviews, repeatWindow, exposures);
    rows.forEach(function (r) {
      var card = cardsById && cardsById[r.cardId];
      var skill = card && card.skill;
      var ev = {
        cardId: r.cardId, rating: r.rating, ts: r.ts || 0,
        localDate: r.localDate || dayKey(r.ts || 0),
        independent: !!r.independent, skill: skill || 'other'
      };
      if (ev.skill === 'other') other.push(ev);
      else if (bySkill[ev.skill]) bySkill[ev.skill].push(ev);
    });

    var skills = SKILLS.filter(function (s) { return bySkill[s].length > 0; }).map(function (s) {
      return summarizeSkill(s, bySkill[s], now);
    });
    /* مهارات غير معروفة تُجمَّع كما هي — لا تُركَّب مهارة «كلام» من إملاء أبداً */
    if (other.length) skills.push(summarizeSkill('other', other, now));

    var exposureList = (exposures || []).filter(function (e) { return e && (e.ts || 0) > 0; });
    var assessments = rows.length;
    var independentTotal = 0;
    skills.forEach(function (s) { if (s.skill !== 'other') independentTotal += s.independent; });

    return {
      skills: skills,
      SKILLS: SKILLS,
      assessmentCount: assessments,        /* أحداث تقييم مقيَّمة */
      independentCount: independentTotal,  /* المحاولات الأولى المستقلة = عينة الأداء */
      exposureCount: exposureList.length,  /* تعرّض: خارج كل النسب */
      exposureKinds: exposureList.reduce(function (m, e) { m[e.kind || 'view'] = (m[e.kind || 'view'] || 0) + 1; return m; }, {}),
      minSamples: MIN_SAMPLES
    };
  }

  function summarizeSkill(skill, evs, now) {
    var indep = evs.filter(function (e) { return e.independent; });
    var hard = 0, again = 0, good = 0, easy = 0;
    indep.forEach(function (e) {
      if (e.rating === 'hard') hard++;
      else if (e.rating === 'again') again++;
      else if (e.rating === 'good') good++;
      else if (e.rating === 'easy') easy++;
    });
    var from = indep.length ? indep[0].ts : (evs.length ? evs[0].ts : now);
    var to = indep.length ? indep[indep.length - 1].ts : (evs.length ? evs[evs.length - 1].ts : now);
    var n = indep.length;
    var sufficient = n >= MIN_SAMPLES;
    return {
      skill: skill,
      attempts: evs.length,
      independent: n,
      hard: hard, again: again, good: good, easy: easy,
      /* نسب مستقلة لكل مهارة من عيناتها المستقلة وحدها — بلا خلط */
      rates: sufficient ? {
        confident: Math.round((good + easy) / n * 100),       /* نجاح واثق */
        difficult: Math.round(hard / n * 100),                 /* نجاح بصعوبة — ليس نسياناً ولا نجاحاً كاملاً */
        forget: Math.round(again / n * 100)                    /* نسيان */
      } : null,
      sufficient: sufficient,
      period: { from: from, to: to, days: Math.max(1, Math.round((to - from) / DAY)) }
    };
  }

  function dayKey(ts) {
    var d = new Date(ts);
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* ═════════ 2) مواطن الضعف من سجل الأخطاء المكتوبة + تكرار النسيان ═════════
     writtenEntries: [{ts, localDate, cardId?, meaningId?, storyId?, patterns:[...]}]
     تفشل البطاقة «في أيام متفرقة» = تقييم again مستقل في يومين مختلفين على الأقل. */
  function detectWeaknesses(params) {
    var reviews = params.reviews || [];
    var cardsById = params.cardsById || {};
    var writtenEntries = params.writtenEntries || [];
    var now = params.now || Date.now();

    /* (أ) أنماط مكتوبة متكررة — السبب من دليل مكتوب حقيقي فقط */
    var catStats = App.germanRules.aggregate(writtenEntries);
    var patterns = catStats.filter(function (g) { return g.count >= MIN_OCCURRENCES && g.daysCount >= MIN_DAYS; });

    /* (ب) بطاقات تفشل في أيام متفرقة (أيام مستقلة — التكرار التصحيحي لا يُحسب يوم جديداً) */
    var perCard = {};
    rowsOf(markIndependent(reviews, params.repeatWindowMs != null ? params.repeatWindowMs : REPEAT_WINDOW_MS)).forEach(function (r) {
      var card = cardsById[r.cardId];
      if (!card) return;
      if (r.rating !== 'again') return;
      if (!r.independent) return; /* تكرار إعادة التعلم لا دليل فيه */
      var g = perCard[r.cardId] = perCard[r.cardId] || { cardId: r.cardId, days: {}, count: 0 };
      g.days[r.localDate] = 1;
      g.count++;
    });
    var failingCards = Object.keys(perCard).map(function (cid) {
      var g = perCard[cid];
      return { cardId: cid, count: g.count, days: Object.keys(g.days).sort(), daysCount: Object.keys(g.days).length };
    }).filter(function (g) { return g.daysCount >= MIN_DAYS; });

    return { patternGroups: patterns, failingCards: failingCards, categoryStats: catStats, minOccurrences: MIN_OCCURRENCES, minDays: MIN_DAYS };
  }

  function rowsOf(reviews) {
    return (reviews || []).slice().sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); })
      .map(function (r) { return Object.assign({}, r, { localDate: r.localDate || dayKey(r.ts || 0) }); });
  }

  /* ═════════ 3) صياغة المقترح — واحد قابل للتنفيذ لكل ضعف متكرر ═════════
     خريطة النمط → نوع المقترح (حتمية ومعلنة):
       pronoun / preposition / adjEnding → مثال (الجملة الصحيحة التي فُقد فيها النمط)
       article / spelling                → تعليق بطاقة (ملاحظة عربية قصيرة)
       meaning (الخلط)                   → تقسيم سؤال (سؤال جديد مميَّز — المعنى الأصلي بلا لمس)
       ضعف بطاقة بلا دليل مكتوب          → صورة (مرساة بصرية — بلا ادعاء سبب) */
  var TYPE_BY_CATEGORY = { pronoun: 'example', preposition: 'example', adjEnding: 'example', article: 'comment', spelling: 'comment', meaning: 'split' };

  function buildSuggestions(params) {
    var diag = detectWeaknesses(params);
    var cardsById = params.cardsById || {};
    var existing = (params.existingSuggestions || []).slice();
    var out = [];
    var now = params.now || Date.now();

    function keyOf(kind, idPart, category) { return kind + ':' + (idPart || '') + ':' + (category || ''); }
    function hasSuggestion(kind, idPart, category) {
      return existing.some(function (s) { return s.kind === kind && s.idPart === (idPart || '') && (s.category || '') === (category || '') && s.status !== 'rolledBack'; });
    }

    /* مقترح لكل نمط مكتوب متكرر — نمط واحد منظم لكل بطاقة/معنى مرتبط به */
    diag.patternGroups.forEach(function (g) {
      var cat = g.category;
      var type = TYPE_BY_CATEGORY[cat] || 'comment';
      /* اربط النمط بالبطاقة إن كان الدليل مقيَّماً ببطاقة (من إجابة سؤال بطاقة)،
         وإلا فالنمط على مستوى المهارة بلا بطاقة محددة */
      var bound = boundCardForCategory(params.writtenEntries, cat, cardsById);
      var idPart = bound ? (bound.cardId || bound.meaningId || '') : ('pattern:' + cat);
      var kind = bound && bound.cardId ? 'card' : (bound && bound.meaningId ? 'meaning' : 'pattern');
      if (hasSuggestion(kind, idPart, cat)) return;
      var ev = (bound && bound.entry) ? bound.entry : (g.examples[0] || {});
      var storyId = bound ? null : storyIdForCategory(params.writtenEntries, cat);
      out.push({
        id: 'sug-' + cat + '-' + Math.floor(now / 1000) + '-' + out.length,
        kind: kind, idPart: idPart, category: cat, type: type, storyId: storyId || undefined,
        status: 'draft', createdAt: now,
        evidence: { count: g.count, daysCount: g.daysCount, days: g.days, expected: ev.expected, got: ev.got, sample: ev.feedbackAr, target: ev.target || '', cause: 'written' },
        draft: draftFor(type, cat, ev, bound, cardsById)
      });
    });

    /* مقترح لكل بطاقة فاشلة في يومين متفرقين بلا دليل مكتوب — سبب غير معلوم،
       ولا يُلصق بها تصنيف قواعدي: الصورة مرساة ذاكرة بلا ادعاء سبب */
    diag.failingCards.forEach(function (fc) {
      if (hasSuggestion('card', fc.cardId, '')) return;
      var boundPattern = params.writtenEntries.some(function (e) { return e.cardId === fc.cardId && (e.patterns || []).some(function (p) { return p && p.category !== 'unclassified'; }); });
      if (boundPattern) return; /* لها مسارها من الأنماط المكتوبة */
      var card = cardsById[fc.cardId] || {};
      out.push({
        id: 'sug-card-' + Math.floor(now / 1000) + '-' + out.length,
        kind: 'card', idPart: fc.cardId, category: null, type: 'image',
        status: 'draft', createdAt: now,
        evidence: { count: fc.count, daysCount: fc.daysCount, days: fc.days, cause: 'unknown' },
        draft: draftFor('image', null, null, { cardId: fc.cardId }, cardsById)
      });
    });
    return { suggestions: out, diagnostics: diag };
  }

  function boundCardForCategory(entries, cat, cardsById) {
    for (var i = entries.length - 1; i >= 0; i--) {
      var e = entries[i];
      if (!e || !e.patterns) continue;
      for (var j = 0; j < e.patterns.length; j++) {
        if (e.patterns[j] && e.patterns[j].category === cat && (e.cardId || e.meaningId)) {
          /* الجملة المرجعية الصحيحة تنتقل مع الدليل — مصدر مثال المقترح بلا اختلاق */
          return { cardId: e.cardId, meaningId: e.meaningId, entry: {
            expected: e.patterns[j].expected, got: e.patterns[j].got,
            feedbackAr: e.patterns[j].feedbackAr, ts: e.ts,
            target: e.target || '' } };
        }
      }
    }
    return null;
  }

  /* قصة النمط غير المربوط ببطاقة — تُعرض كضعف معلوماتي مع ملاحظة الربط */
  function storyIdForCategory(entries, cat) {
    for (var i = entries.length - 1; i >= 0; i--) {
      var e = entries[i];
      if (!e || !e.patterns) continue;
      for (var j = 0; j < e.patterns.length; j++) {
        if (e.patterns[j] && e.patterns[j].category === cat && e.storyId) return e.storyId;
      }
    }
    return null;
  }

  function draftFor(type, cat, ev, bound, cardsById) {
    var card = bound && bound.cardId ? (cardsById[bound.cardId] || {}) : {};
    if (type === 'example') {
      /* الجملة المرجعية الصحيحة نفسها مثالاً — من الدليل لا من اختلاق */
      return { text: (ev && ev.target) ? String(ev.target) : ((ev && ev.expected) || '') };
    }
    if (type === 'comment') {
      if (cat === 'article') return { text: 'انتبه للأداة: ' + (ev && ev.expected ? '«' + ev.expected + '»' : 'راجع أداة الاسم') + ' — ذاكرها مع الاسم دائماً.' };
      return { text: 'انتبه للتهجئة: ' + (ev && ev.expected ? 'الصواب «' + ev.expected + '»' : 'راجع الكلمة حرفاً حرفاً') + '.' };
    }
    if (type === 'image') {
      return { text: 'أضف صورة تربط المعنى — البطاقة فشلت في يومين متفرقين (السبب غير محدد: بلا دليل مكتوب).' };
    }
    if (type === 'split') {
      return { text: 'قسّم السؤال: أنشئ سؤالاً مستقلاً يميّز المعنى المطلوب عن «' + ((ev && ev.got) || 'اللفظ المخلط') + '» — معنى البطاقة وتاريخها كما هما بلا أي تغيير.' };
    }
    return { text: '' };
  }

  /* ═════════ 4) خطط التطبيق والتراجع — بلا استبدال معنى أبداً ═════════ */
  var GUARDED_MEANING_FIELDS = ['lemma', 'translation', 'originalForm', 'language', 'id', 'deckId'];

  /* خطة تنفيذ نقية: handlers.js ينفذها عبر App.store — الاختبار ينفذها مباشرة */
  function planApply(sug, meaning) {
    if (!sug || !sug.id) throw new Error('اقتراح بلا هوية');
    if (sug.status === 'rejected') throw new Error('اقتراح مرفوض لا يُطبَّق — أعده مسودة أولاً');
    if (sug.type === 'example') {
      var exText = (sug.draft && sug.draft.text) || '';
      if (!exText) throw new Error('مثال المقترح فارغ');
      var examples = Array.isArray(meaning.examples) ? meaning.examples.slice() : [];
      return { op: 'meaningFields', meaningId: meaning.id, fields: { examples: examples.concat([{ text: exText, source: 'suggestion', sugId: sug.id }]) }, guard: 'example' };
    }
    if (sug.type === 'comment') {
      var note = (sug.draft && sug.draft.text) || '';
      if (!note) throw new Error('تعليق المقترح فارغ');
      var notes = meaning.notes ? (meaning.notes + '\n' + note) : note;
      return { op: 'meaningFields', meaningId: meaning.id, fields: { notes: notes }, guard: 'comment' };
    }
    if (sug.type === 'image') {
      if (!sug.draft || !sug.draft.imagePath) throw new Error('اختر صورة أولاً — لا تُفرض صورة بلا ملف');
      var media = Object.assign({}, meaning.media || {}, { image: sug.draft.imagePath });
      return { op: 'meaningFields', meaningId: meaning.id, fields: { media: media }, guard: 'image' };
    }
    if (sug.type === 'split') {
      return { op: 'createQuestion', meaningId: meaning.id, question: { skill: 'production', direction: 'n2t', hint: (sug.draft && sug.draft.hint) || 'معنى مستقل بعد تقسيم السؤال — ميّز المعنى المطلوب' } };
    }
    throw new Error('نوع مقترح غير معروف: ' + sug.type);
  }

  /* الحرس المركزي: حقول المعنى المحمية لا تُمس — تاريخ المعنى يبقى بتاريخه */
  function validateMeaningEdit(plan, beforeMeaning) {
    if (!plan || plan.op !== 'meaningFields') return true;
    var after = plan.fields || {};
    for (var i = 0; i < GUARDED_MEANING_FIELDS.length; i++) {
      var f = GUARDED_MEANING_FIELDS[i];
      if (f in after) throw new Error('حقل محمي في خطة التعديل: ' + f + ' — استبدال المعنى ممنوع');
    }
    /* أي كتابة عبر هذه الخطة يجب أن تُبقي المحمية كما هي — فحص فعلي على النتيجة */
    var simulated = Object.assign({}, beforeMeaning, after);
    for (var j = 0; j < GUARDED_MEANING_FIELDS.length; j++) {
      var f2 = GUARDED_MEANING_FIELDS[j];
      if (String(simulated[f2]) !== String(beforeMeaning[f2])) {
        throw new Error('الخطة تغيّر حقلاً محمياً — رُفضت (لا تستبدل معنى مع الاحتفاظ بتاريخ معنى آخر)');
      }
    }
    return true;
  }

  /* خطة التراجع: تُبنى من لقطة «قبل» المحفوظة عند التطبيق — استرجاع الصياغة السابقة حرفياً.
     التقسيم استثناء مشروع: التراجع حذف السؤال المنشأ (createdQuestionId) بلا لقطة معنى. */
  function planRollback(sug) {
    if (sug.status !== 'applied') throw new Error('لا تراجع على اقتراح غير مُطبَّق');
    if (sug.type === 'split') {
      if (!sug.createdQuestionId) throw new Error('اقتراح تقسيم بلا سؤال منشأ — لا تراجع ممكن');
      return { op: 'deleteQuestion', questionId: sug.createdQuestionId };
    }
    if (!sug.before) throw new Error('لا تراجع على اقتراح غير مُطبَّق');
    if (sug.type === 'example' || sug.type === 'comment') {
      var fields = {};
      if ('examples' in sug.before) fields.examples = sug.before.examples;
      if ('notes' in sug.before) fields.notes = sug.before.notes;
      return { op: 'meaningFields', meaningId: sug.meaningId, fields: fields, guard: 'rollback' };
    }
    if (sug.type === 'image') {
      return { op: 'meaningFields', meaningId: sug.meaningId, fields: { media: sug.before.media }, guard: 'rollback' };
    }
    if (sug.type === 'split') {
      return { op: 'deleteQuestion', questionId: sug.createdQuestionId };
    }
    throw new Error('نوع مقترح غير معروف للتراجع: ' + sug.type);
  }

  /* لقطة «قبل» للحقول التي ستُلمس فقط — أساس استرجاع الصياغة السابقة */
  function snapshotBefore(type, meaning) {
    var snap = {};
    if (type === 'example') snap.examples = JSON.parse(JSON.stringify(Array.isArray(meaning.examples) ? meaning.examples : []));
    if (type === 'comment') snap.notes = meaning.notes || '';
    if (type === 'image') snap.media = JSON.parse(JSON.stringify(meaning.media || {}));
    return snap;
  }

  /* ═════════ 5) سجل الأخطاء المكتوبة — محلي فقط، ضمن النسخة الاحتياطية ═════════ */
  function capLog(entries) {
    var list = Array.isArray(entries) ? entries.slice() : [];
    if (list.length > LOG_CAP) list = list.slice(list.length - LOG_CAP);
    return list;
  }

  App.diagnostics = {
    SKILLS: SKILLS,
    MIN_SAMPLES: MIN_SAMPLES,
    REPEAT_WINDOW_MS: REPEAT_WINDOW_MS,
    MIN_OCCURRENCES: MIN_OCCURRENCES,
    MIN_DAYS: MIN_DAYS,
    LOG_CAP: LOG_CAP,
    TYPE_BY_CATEGORY: TYPE_BY_CATEGORY,
    GUARDED_MEANING_FIELDS: GUARDED_MEANING_FIELDS,
    dayKey: dayKey,
    computeSkillPerformance: computeSkillPerformance,
    detectWeaknesses: detectWeaknesses,
    buildSuggestions: buildSuggestions,
    planApply: planApply,
    planRollback: planRollback,
    validateMeaningEdit: validateMeaningEdit,
    snapshotBefore: snapshotBefore,
    capLog: capLog
  };
})();
