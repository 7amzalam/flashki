/* Flashki — adaptive.js (+24 المهمة 24: قصص تكيفية وتدريب الإنتاج وميزانية الوقت)
   ─────────────────────────────────────────────────────────────────────────────
   طبقة منطق نقية (بلا DOM ولا شبكة ولا صوت) تُغلّف ضوابط القبول:
     1) وضع اختياري يقترح 3–5 تعبيرات ضعيفة متجانسة مع موضوع القصة:
        · مصدر الضعف = تعريفات المهمة 23 نفسها (بطاقة تفشل في يومين متفرقين،
          ونمط مكتوب متكرر مرتبط ببطاقة أو بقصة عبر وسوم المهمة 20).
        · تجانس الموضوع: بطاقة محفوظة من هذه القصة (وسمها معرّف القصة)، أو لفظها
          موجود في نص القصة (مطابقة مطوية — ü=ue صغيرة بلا تشكيل).
        · لا حشو أبداً: أقل من 3 مرشحين → يظهر الموجود فقط مع حالة «غير كافٍ».
     2) استبعاد ما سيُختبر فوراً: بطاقة في طابور الجلسة الجارية لا تُقترح
        (ستُختبر فوراً هناك) — وتُعرض في قائمة «مستبعدة» بسبب معلن.
        وما يُعرض في اللوحة نفسها يُسجَّل «تعرّضاً قريباً» يمنع اعتبار أي محاولة
        تليه خلال نافذة التكرار استرجاعاً مستقلاً (حرس في diagnostics +24).
     3) أسئلة نهاية القصة من المهمة 21 تُستعمل كما هي — هذه الوحدة لا تولّد
        ولا تكرّر أي مجموعة أسئلة (لا تكتب في meta القصة إطلاقاً).
     4) تدريب فراغات في سياق جديد عند الحاجة: السياق الجديد من أمثلة المعنى
        الأخرى أو من قصص أخرى تحوي اللفظ — جملة التعرّض (القصة/الاقتراح) مستبعدة
        حصراً. لا سياق جديد متاحاً → حالة صادقة بلا اختلاق جمل.
     5) فرق صحة التواصل عن استعمال اللفظ المطلوب: التقييم الآلي يكتشف اللفظ
        المطلوب حصراً (مطابقة مطوية/تحرير ≤2 للأسماء، وجذر مشترك للأفعال المصرفة).
        لفظ سليم غير مطلوب = نمط «خلط معانٍ» من قاعدة الألمانية — لا يُسجَّل
        تلقائياً استرجاعاً للفظ المستهدف أبداً. حسم «صحة التواصل» بتقييم ذاتي
        صريح من المستخدم (التسجيل + التقييم الذاتي عند غياب خدمة صوتية).
     6) صفر صوت: لا تسجيل صوتي ولا إرسال صوت في هذا المسار — الكتابة والتقييم
        الذاتي فقط، ولا صوت بتفعيل صريح من المستخدم في أي مكان آخر.
     7) جلسة بميزانية زمنية: التقدير من متوسط زمن نوع السؤال في سجل المستخدم
        نفسه (durationMs لكل مهارة) بقيم افتراضية معلنة عند نقص البيانات.
        الحزم: المستحق أولاً ثم الجديد في المتبقي — وعند الضيق يُخفَّض الجديد
        أولاً قبل أي مستحق، والمؤجَّل لا يُسجَّل نجاحاً (لا حدث مراجعة له إطلاقاً)
        والمتبقي يُعرض. Gemini/أي ذكاء خارجي لا يقرر المواعيد — لا شبكة هنا. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  /* عتبات معلنة وقابلة للاختبار */
  var MAX_PICKS = 5;
  var MIN_PICKS_TARGET = 3;
  var NEAR_WINDOW_MS = 30 * 60000; /* نفس نافذة التكرار في diagnostics */
  var LOG_CAP = 400;

  /* تقديرات زمن افتراضية لكل نوع سؤال (ملّي ثانية) — تُستبدل بمتوسط المستخدم عند توفره */
  var EST_DEFAULTS = { comprehension: 20000, listening: 30000, writing: 45000, production: 45000, other: 30000 };
  var EST_MIN_MS = 3000, EST_MAX_MS = 300000, EST_SAMPLE_CAP = 100;

  /* ═════════ أدوات مطابقة اللفظ (على الأشكال المطوية من german-rules) ═════════ */

  /* توكين محتوى: ليس أداة ولا حرف جر ولا ضميراً — أساس تجانس الموضوع والقناع */
  function contentTokens(text) {
    var GR = App.germanRules;
    var toks = GR.tokenize(String(text || ''));
    var S = GR.SETS;
    return toks.filter(function (t) {
      return !S.ARTICLES[t.lower] && !S.PREPS[t.lower] && !S.PRONOUNS[t.lower];
    });
  }

  /* كلمة واحدة نفسها؟ مطوية متساوية، أو مسافة تحرير ≤2 للألفاظ ≥4 (أخطاء مطبعية)،
     وللأفعال والصفات المصرفة جذر مشترك ≥5 أحرف (beschäftigt/beschäftigen،
     überzeugend/überzeugendes) — قواعد معلنة. الأسماء صارمة (بلا جذر) كي لا
     يُقبل Bäckerei مكان Bäcker. */
  function isSameWord(a, b, opts) {
    var x = App.germanRules.foldWord(String(a || ''));
    var y = App.germanRules.foldWord(String(b || ''));
    if (!x || !y) return false;
    if (x === y) return true;
    if (x.length >= 4 && y.length >= 4 && App.germanRules.editDistance(x, y, 3) <= 2) return true;
    if (opts && (opts.pos === 'verb' || opts.pos === 'adj') && x.length >= 5 && y.length >= 5) {
      var n = Math.min(x.length, y.length);
      var stem = Math.max(5, Math.floor(Math.min(x.length, y.length) * 0.6));
      if (n >= stem && x.slice(0, stem) === y.slice(0, stem)) return true;
    }
    return false;
  }

  /* أول موضع للفظ المطلوب في سياق: مطابقة العبارة كاملة (مطوية) وإلا التوكين
     المحتوى الأول بمطابقة الجذر — يعيد {start, end, text} أو null */
  function findTargetSpan(context, target, opts) {
    var GR = App.germanRules;
    var toks = GR.tokenize(context);
    if (!toks.length) return null;
    var content = contentTokens(target);
    if (!content.length) return null;
    var folds = toks.map(function (t) { return t.folded; });
    /* 1) العبارة كاملة متتالية (لتعبيرات مثل sich beschäftigen بمطابقة الجذر) */
    if (content.length > 1) {
      for (var i = 0; i + content.length - 1 < toks.length; i++) {
        var hit = 0;
        for (var j = 0; j < content.length; j++) {
          var want = content[j].folded, got = folds[i + j];
          if (got === want || (want.length >= 5 && got.indexOf(want.slice(0, Math.max(5, Math.floor(want.length * 0.6)))) === 0)) hit++;
          else break;
        }
        if (hit === content.length) return { start: i, end: i + content.length - 1, text: toks.slice(i, i + content.length).map(function (t) { return t.raw; }).join(' ') };
      }
      /* للعبارات: يكفي الجذر المحتوى الأول الموجود — القناع على محتوى العبارة */
    }
    /* 2) توكين محتوى واحد: مطابقة مطوية تامة، أو جذر للفعل/الصفة المصرف */
    for (var k = 0; k < content.length; k++) {
      var want2 = content[k].folded;
      var inflected = opts && (opts.pos === 'verb' || opts.pos === 'adj');
      for (var m = 0; m < folds.length; m++) {
        if (folds[m] === want2) return { start: m, end: m, text: toks[m].raw };
        if (inflected && want2.length >= 5 && folds[m].indexOf(want2.slice(0, Math.max(5, Math.floor(want2.length * 0.6)))) === 0) {
          return { start: m, end: m, text: toks[m].raw };
        }
      }
    }
    return null;
  }

  /* ═════════ 1) مرشّحو الضعف المتجانسون مع موضوع القصة ═════════
     params: {story, cards, reviews, writtenEntries, sessionQueueIds, now} */
  function pickWeakForStory(params) {
    var story = params.story;
    if (!story || !story.story) return { picks: [], excluded: [], insufficient: true, maxPicks: MAX_PICKS };
    var now = params.now || Date.now();
    var GR = App.germanRules, D = App.diagnostics;
    var cardsById = {};
    (params.cards || []).forEach(function (c) { if (c && !c.deletedAt) cardsById[c.id] = c; });
    var sessionIds = {};
    (params.sessionQueueIds || []).forEach(function (id) { sessionIds[id] = 1; });

    /* تعريفات الضعف من محرك المهمة 23 نفسه — لا تعريف جديد مُختلق */
    var diag = D.detectWeaknesses({
      reviews: params.reviews || [], cardsById: cardsById,
      writtenEntries: params.writtenEntries || [], now: now
    });
    var weak = {}; /* cardId → {cardId, reasons:{}, lastTs, daysCount} */
    function markWeak(cardId, reason, ts, days) {
      var card = cardsById[cardId];
      if (!card || !card.meaningId) return; /* بلا معنى: لا يصلح لتدريب فراغات */
      if (card.srs && card.srs.status === 'suspended') return;
      var w = weak[cardId] = weak[cardId] || { cardId: cardId, reasons: {}, lastTs: 0, daysCount: 0 };
      w.reasons[reason] = 1;
      if ((ts || 0) > w.lastTs) w.lastTs = ts || 0;
      if ((days || 0) > w.daysCount) w.daysCount = days || 0;
    }
    (diag.failingCards || []).forEach(function (fc) { markWeak(fc.cardId, 'repeat-fail', 0, fc.daysCount); });
    (params.reviews || []).forEach(function (r) {
      /* آخر إخفاق للترتيب الزمني فقط — بلا سبب جديد */
      if (r && r.rating === 'again' && weak[r.cardId] && (r.ts || 0) > weak[r.cardId].lastTs) weak[r.cardId].lastTs = r.ts || 0;
    });
    /* أنماط مكتوبة متكررة مرتبطة ببطاقة، أو بقصة عبر وسوم كلمات القصة (المهمة 20) */
    var weakCats = {};
    (diag.patternGroups || []).forEach(function (g) { weakCats[g.category] = 1; });
    (params.writtenEntries || []).forEach(function (e) {
      if (!e || !e.patterns) return;
      e.patterns.forEach(function (p) {
        if (!p || !weakCats[p.category]) return;
        if (e.cardId && cardsById[e.cardId]) markWeak(e.cardId, 'written-pattern', e.ts, 0);
        else if (e.storyId) {
          /* نمط قصة بلا بطاقة: اربطه بكلمة محفوظة من القصة نفسها (وسم معرّف القصة) */
          Object.keys(cardsById).forEach(function (cid) {
            var c = cardsById[cid];
            if (Array.isArray(c.tags) && c.tags.indexOf(e.storyId) >= 0 && c.meaningId) markWeak(cid, 'written-pattern', e.ts, 0);
          });
        }
      });
    });

    /* تجانس الموضوع: وسم هذه القصة (محفوظة من القصة) = 3، لفظ في نص القصة = 2 */
    var storyFolds = {};
    GR.tokenize(story.story).forEach(function (t) { storyFolds[t.folded] = 1; });
    function inStory(card) {
      /* الجهة الألمانية حصراً: الوجه الأمامي ومعجم المعنى — الترجمة العربية ليست موضوعاً ألمانياً */
      var fronts = [card.front];
      var meaningLemma = (params.meaningsById && params.meaningsById[card.meaningId]) ? params.meaningsById[card.meaningId].lemma : '';
      if (meaningLemma) fronts.push(meaningLemma);
      var content = [];
      fronts.forEach(function (f) { content = content.concat(contentTokens(f)); });
      if (!content.length) return false;
      for (var i = 0; i < content.length; i++) {
        var want = content[i].folded;
        var hit = storyFolds[want];
        if (!hit && want.length >= 6) { /* مصرف فعل: جذر 60% */
          var stem = want.slice(0, Math.max(5, Math.floor(want.length * 0.6)));
          hit = Object.keys(storyFolds).some(function (f) { return f.indexOf(stem) === 0; });
        }
        if (!hit) return false;
      }
      return true;
    }

    var picks = [], excluded = [];
    Object.keys(weak).forEach(function (cid) {
      var w = weak[cid], card = cardsById[cid];
      var tagged = Array.isArray(card.tags) && story.id && card.tags.indexOf(story.id) >= 0;
      var inside = inStory(card);
      if (!tagged && !inside) return; /* غير متجانس مع موضوع القصة — لا يُقترح */
      var item = {
        cardId: cid, meaningId: card.meaningId,
        front: card.front || '', back: card.back || '',
        score: tagged ? 3 : 2, tagged: !!tagged, inStory: !!inside,
        reasons: Object.keys(w.reasons), lastTs: w.lastTs, daysCount: w.daysCount
      };
      if (sessionIds[cid]) { item.excluded = 'session'; excluded.push(item); return; }
      picks.push(item);
    });
    picks.sort(function (a, b) {
      return (b.score - a.score) || (b.lastTs - a.lastTs) || (a.cardId < b.cardId ? -1 : 1);
    });
    var top = picks.slice(0, MAX_PICKS);
    return {
      picks: top,
      excluded: excluded,
      insufficient: top.length < MIN_PICKS_TARGET,
      maxPicks: MAX_PICKS, minTarget: MIN_PICKS_TARGET,
      weakTotal: picks.length
    };
  }

  /* ═════════ 2) سياقات جديدة للتدريب بالفراغات ═════════
     excludeTexts: ما تعرّض له المتعلم للتو (نص القصة، جملة الاقتراح، السياقات المعروضة) */
  function newContexts(params) {
    var meaning = params.meaning || {};
    var story = params.story || {};
    var target = params.target || '';
    var exclude = {};
    (params.excludeTexts || []).forEach(function (t) { if (t) exclude[foldedKey(t)] = 1; });
    var out = [];
    function push(text, source, storyId) {
      if (!text || exclude[foldedKey(text)]) return;
      var span = findTargetSpan(text, target, { pos: params.pos });
      if (!span) return; /* لا قناع ممكن — لا سياق مُختلَق */
      out.push({ text: text, source: source, storyId: storyId || undefined, span: span, isNewContext: true });
    }
    /* (أ) أمثلة المعنى الأخرى — ليست الجملة المعروضة */
    (Array.isArray(meaning.examples) ? meaning.examples : []).forEach(function (ex) {
      if (ex && ex.text) push(ex.text, 'example');
    });
    /* (ب) فقرات قصص أخرى تحوي اللفظ — الأحدث أولاً */
    (params.stories || []).forEach(function (st) {
      if (!st || !st.story || (story.id && st.id === story.id)) return;
      var paras = String(st.story).replace(/\r\n/g, '\n').split(/\n\s*\n+/).map(function (x) { return x.trim(); }).filter(Boolean);
      for (var i = 0; i < paras.length; i++) push(paras[i], 'story', st.id);
    });
    return out;
  }
  function foldedKey(text) {
    return App.germanRules.tokenize(String(text || '')).map(function (t) { return t.folded; }).join('|');
  }

  /* ═════════ 3) بناء سؤال الفراغات من سياق جديد ═════════ */
  function buildCloze(ctx) {
    if (!ctx || !ctx.span) return null;
    var GR = App.germanRules;
    var toks = GR.tokenize(ctx.text);
    if (ctx.span.end >= toks.length) return null;
    var parts = [];
    var cursor = 0;
    var raw = String(ctx.text || '');
    /* القناع بالاستبدال على النص الخام: نستخدم مواضع التوكين تقريبية عبر البحث المطوي */
    var before = toks.slice(0, ctx.span.start).map(function (t) { return t.raw; }).join(' ');
    var after = toks.slice(ctx.span.end + 1).map(function (t) { return t.raw; }).join(' ');
    var sepBefore = raw.indexOf(before) === 0 ? '' : ' ';
    var maskedRaw = raw.slice(before.length + (sepBefore ? 1 : 0));
    var answer = ctx.span.text;
    var idx = maskedRaw.indexOf(answer);
    if (idx < 0) return null;
    var mask = raw.slice(0, before.length) + (sepBefore || '') + maskedRaw.slice(0, idx) + '____' + maskedRaw.slice(idx + answer.length);
    if (after) { /* بعد القناع قد تبقى علامات ترقيم ملصقة — نُبقيها كما هي من النص الخام */ }
    return { mask: mask, answer: answer, target: ctx.text, source: ctx.source, storyId: ctx.storyId, isNewContext: true };
  }

  /* ═════════ 4) تقييم إجابة الفراغ — اللفظ المطلوب حصراً، بلا نجاح تلقائي ═════════
     يعيد {targetUsed, patterns, feedbackAr, communicationOk} — communicationOk
     يُحسم لاحقاً بالتقييم الذاتي الصريح فقط، ولا يكتب أي حدث مراجعة هنا. */
  function gradeCloze(answer, expected, opts) {
    opts = opts || {};
    var GR = App.germanRules;
    var ans = String(answer || '').trim();
    var exp = String(expected || '').trim();
    var out = { targetUsed: false, patterns: [], feedbackAr: '', communicationOk: null, expected: exp };
    if (!ans) { out.feedbackAr = 'empty'; return out; }
    if (isSameWord(ans, exp, { pos: opts.pos })) {
      out.targetUsed = true;
      out.feedbackAr = 'target';
      return out;
    }
    /* لفظ مختلف: التصنيف من قاعدة الألمانية المحلية (خلط معانٍ/إملاء/أداة…) */
    var res = GR.analyzePair(exp, ans, { requireArticle: false });
    out.patterns = (res.patterns || []).slice(0, 4);
    var mixup = out.patterns.filter(function (p) { return p.category === 'meaning'; })[0];
    out.feedbackAr = mixup ? 'mixup' : 'mismatch';
    return out;
  }

  /* ═════════ 5) حرس التعرّض القريب ═════════ */
  function nearExposure(exposures, cardId, ts, windowMs) {
    var win = windowMs != null ? windowMs : NEAR_WINDOW_MS;
    for (var i = 0; i < (exposures || []).length; i++) {
      var e = exposures[i];
      if (e && e.cardId === cardId && (e.ts || 0) > 0 && (e.ts || 0) <= ts && (ts - e.ts) < win) return e;
    }
    return null;
  }
  /* إزالة التكرار عند التسجيل: نفس البطاقة وبنفس النوع داخل النافذة يُكتفى بواحد
     (واحد كافٍ لتفعيل الحرس) — أنواع مختلفة (عرض ثم كشف) تبقى كلها للسجل التدقيقي */
  function dedupeExposures(list) {
    var sorted = (list || []).slice().sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    var out = [];
    sorted.forEach(function (e) {
      if (!e || !e.cardId || !(e.ts > 0)) return;
      var dup = out.some(function (k) {
        return k.cardId === e.cardId && (k.kind || '') === (e.kind || '') && Math.abs((k.ts || 0) - (e.ts || 0)) < NEAR_WINDOW_MS;
      });
      if (!dup) out.push(e);
    });
    if (out.length > LOG_CAP) out = out.slice(out.length - LOG_CAP);
    return out;
  }

  /* ═════════ 6) جلسة بميزانية زمنية — تقدير وحزم، والجديد يُخفَّض أولاً ═════════ */
  function avgMsBySkill(reviews, cardsById, defaults) {
    var d = Object.assign({}, EST_DEFAULTS, defaults || {});
    var sums = {}, counts = {};
    var rows = (reviews || []).filter(function (r) { return r && r.durationMs > 0; }).slice(-EST_SAMPLE_CAP);
    rows.forEach(function (r) {
      var card = cardsById && cardsById[r.cardId];
      var skill = (card && card.skill) || 'other';
      if (!sums[skill]) { sums[skill] = 0; counts[skill] = 0; }
      sums[skill] += r.durationMs; counts[skill]++;
    });
    var out = {};
    Object.keys(d).forEach(function (k) {
      if (counts[k]) out[k] = Math.min(EST_MAX_MS, Math.max(EST_MIN_MS, Math.round(sums[k] / counts[k])));
      else out[k] = d[k];
    });
    out.other = counts.other ? out.other : (d.other || EST_DEFAULTS.other);
    out.defaults = Object.assign({}, EST_DEFAULTS, defaults || {});
    return out;
  }

  /* حزم أول-وافق بالترتيب المعطى: المستحق أولاً، ثم الجديد في المتبقي فقط —
     عند الضيق يظهر الجديد خارج الطابور أولاً (لا يُقص مستحق قبل جديد) */
  function planSession(params) {
    var budgetMs = Math.max(60000, Number(params.budgetMs) || 0);
    var est = params.est || EST_DEFAULTS;
    function estOf(card) {
      var v = est[card && card.skill] || est.other || EST_DEFAULTS.other;
      return Math.min(EST_MAX_MS, Math.max(EST_MIN_MS, Number(v) || EST_DEFAULTS.other));
    }
    var queue = [], estList = [], used = 0;
    var deferredDue = [], deferredFresh = [];
    (params.due || []).forEach(function (c) {
      var ms = estOf(c);
      if (used + ms <= budgetMs) { queue.push(c); estList.push({ cardId: c.id, skill: c.skill || 'other', ms: ms }); used += ms; }
      else deferredDue.push(c);
    });
    (params.fresh || []).forEach(function (c) {
      var ms = estOf(c);
      if (used + ms <= budgetMs) { queue.push(c); estList.push({ cardId: c.id, skill: c.skill || 'other', ms: ms }); used += ms; }
      else deferredFresh.push(c);
    });
    return {
      queue: queue, estList: estList, plannedMs: used, budgetMs: budgetMs,
      deferredDue: deferredDue, deferredFresh: deferredFresh,
      freshCutFirst: (params.fresh || []).length > 0 && deferredDue.length > 0
    };
  }

  App.adaptive = {
    MAX_PICKS: MAX_PICKS, MIN_PICKS_TARGET: MIN_PICKS_TARGET,
    NEAR_WINDOW_MS: NEAR_WINDOW_MS, LOG_CAP: LOG_CAP,
    EST_DEFAULTS: EST_DEFAULTS,
    contentTokens: contentTokens, isSameWord: isSameWord, findTargetSpan: findTargetSpan,
    pickWeakForStory: pickWeakForStory, newContexts: newContexts, buildCloze: buildCloze,
    gradeCloze: gradeCloze, nearExposure: nearExposure, dedupeExposures: dedupeExposures,
    avgMsBySkill: avgMsBySkill, planSession: planSession, foldedKey: foldedKey
  };
})();
