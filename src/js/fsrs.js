/* Flashki — fsrs.js (المهمة 17، مُفعَّل كاملاً في المهمة 27): محرك FSRS + واجهة المحرك الموحدة
   ───────────────────────────────────────────────────────────────────────────
   الفصل عن الواجهة: كل ما يلمس الجدولة (حساب التقييم، معاينة الأزرار، انتقاء
   المستحق، تأخير المنسية) يمر عبر App.engine الذي يختار بين SM-2 الكلاسيكي وFSRS
   حسب الإعداد — العرض لا يعرف أيهما يعمل. المحركان كاملان وفعّالان: FSRS هو
   الافتراضي للملفات الجديدة، وSM-2 يبقى قابلاً للاختيار من الإعدادات.
   مصدر حالة FSRS هو سجل المراجعات نفسه (reviews): الحالة تُشتق بإعادة تشغيل
   السجلات المكتملة زمنياً حتماً — لذلك:
     • المعاينة والحفظ يستخدمان الحساب نفسه (نفس المكتبة، نفس الوسائط، نفس التوقيت).
     • التراجع طبيعي: حذف الحدث من السجل يعيد الحالة السابقة تلقائياً.
     • التحويل إلى FSRS ولا العودة منه يمسان أعمدة SM-2 إطلاقاً — الرجوع يحفظ
       الأحداث الجديدة كلها في السجل ولا يفقد شيئاً.
     • بطاقة بلا سجلات مكتملة (استيراد قديم) تُبذر من حالة SM-2 مع الحفاظ على
       موعدها كما هو وتعليمها بعدم اليقين.
   جدولة FSRS هنا فقط؛ تدريب المعاملات الشخصية غير منفَّذ عمداً (يحتاج بيانات
   كافية وأداة متوافقة وتحققاً زمنياً — موثق في تقرير المهمة).
   المكتبة: ts-fsrs v5.4.2 الموردة في vendor/ts-fsrs.umd.js (MIT، صفر تبعيات،
   دون شبكة). غيابها → سقوط آمن إلى SM-2 مع تحذير في السجل. */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;
  var DAY = 86400000, MIN = 60000;
  var FALLBACK_LEARN = ['1m', '10m'];
  var FALLBACK_RELEARN = ['10m'];
  var GRADE = { again: 1, hard: 2, good: 3, easy: 4 }; /* ترتيب Anki نفسه */

  var warned = false;
  function lib() {
    /* المتصفح: globalThis === window؛ بيئات الاختبار (vm): FSRS على العام العام */
    var L = null;
    try {
      L = (typeof globalThis !== 'undefined' && globalThis.FSRS && globalThis.FSRS.fsrs) ? globalThis.FSRS : null;
    } catch (e) { L = null; }
    if (!L && typeof window !== 'undefined' && window.FSRS && window.FSRS.fsrs) L = window.FSRS;
    if (!L && !warned) { warned = true; console.warn('fsrs: مكتبة ts-fsrs غير محمّلة — يبقى المحرك SM-2'); }
    return L;
  }
  function available() { return !!lib(); }

  function parseSteps(str, fallback) {
    var out = String(str || '').split(',').map(function (s) { return s.trim(); })
      .filter(function (s) { return /^\d+(m|h|d)$/.test(s); });
    return out.length ? out : fallback;
  }

  var _f = null, _fKey = null;
  function scheduler() {
    var L = lib();
    if (!L) return null;
    var s = App.state.settings;
    var ret = Math.min(0.99, Math.max(0.7, Number(s.fsrsRetention) || 0.9));
    var maxI = App.srs.maxIntervalCap(s.maxIntervalDays);
    var learn = parseSteps(s.fsrsLearningSteps, FALLBACK_LEARN);
    var relearn = parseSteps(s.fsrsRelearningSteps, FALLBACK_RELEARN);
    var key = ret + '|' + maxI + '|' + learn.join(',') + '|' + relearn.join(',');
    if (!_f || _fKey !== key) {
      _f = L.fsrs(L.generatorParameters({
        request_retention: ret,
        maximum_interval: maxI,
        enable_short_term: true,
        learning_steps: learn,
        relearning_steps: relearn
      }));
      _fKey = key;
    }
    return _f;
  }

  /* بذر بطاقة بلا سجلات من حالة SM-2 — نقص البيانات: الموعد يُحفظ ويُعلَّم عدم اليقين */
  function difficultyFromEase(ease) {
    var e = Math.min(3.2, Math.max(1.3, Number(ease) || 2.5));
    return Math.round(Math.min(10, Math.max(1, 10 - (e - 1.3) * 3)) * 10) / 10;
  }
  function stabilityFromInterval(days) {
    return Math.min(365, Math.max(0.1, Number(days) > 0 ? Number(days) : 0.1));
  }

  // The review log is append-only. Undo and restore replace the array.
  // Sort on demand once per touched card, including out-of-order imports.
  let log, offset=0, last, historyIndex=new Map();
  function reviewsOf(cardId) {
    const rows=App.state.reviews||[];
    if(log!==rows||offset>rows.length||(offset&&rows[offset-1]!==last)){
      log=rows;offset=0;historyIndex.clear();deriveCache.clear();
    }
    while(offset<rows.length){
      const r=rows[offset++];last=r;
      let list=historyIndex.get(r.cardId);
      if(!list)historyIndex.set(r.cardId,list=[]);
      if(list.length && (r.ts<list[list.length-1].ts || r.ts===list[list.length-1].ts))list.unsorted=true;
      list.push(r);
    }
    const a=historyIndex.get(cardId)||[];
    if(a.unsorted){a.sort((x,y)=>x.ts-y.ts||(x.id||0)-(y.id||0));delete a.unsorted;}
    return a;
  }

  const deriveCache = new Map();
  /* الاشتقاق الحتمي: إعادة تشغيل السجلات زمنياً (بطاقة بسجل)، أو بذر SM-2 (بلا سجل)، أو جديدة */
  function derive(card, historyRows) {
    var L = lib();
    if (!L) return null;
    var f = scheduler();
    var revs = historyRows || reviewsOf(card.id);
    var lastId = revs.length ? (revs[revs.length - 1].id || 0) : 0;
    var key = card.id + ':' + revs.length + ':' + lastId + ':' + _fKey+
      (revs.length?'':':'+[card.srs?.reps,card.srs?.interval,card.srs?.due,card.srs?.ease].join(':'));
    const cached = deriveCache.get(card.id);
    if (cached?.key === key) return cached.value;
    var out;
    if (revs.length) {
      var cur = L.createEmptyCard(new Date(revs[0].ts));
      for (var i = 0; i < revs.length; i++) {
        var gr = GRADE[revs[i].rating];
        if (!gr) return null; /* تقييم غير معروف — لا استنتاج صامت */
        cur = f.next(cur, new Date(revs[i].ts), gr).card;
      }
      out = { card: cur, uncertain: false, fromLogs: true, isNew: false };
    } else if (card.srs && card.srs.reps > 0) {
      var srs = card.srs;
      var interval = Math.max(0.1, Number(srs.interval) > 0 ? Number(srs.interval) : 0.1);
      var lastAt = Number(srs.lastReview) > 0 ? Number(srs.lastReview)
        : (Number(srs.due) || Date.now()) - Math.round(interval * DAY);
      out = {
        card: {
          due: new Date(Number(srs.due) || Date.now()),
          stability: stabilityFromInterval(interval),
          difficulty: difficultyFromEase(srs.ease),
          elapsed_days: 0,
          scheduled_days: interval,
          reps: Number(srs.reps) || 1,
          lapses: Number(srs.lapses) || 0,
          state: (srs.status === 'learning') ? L.State.Learning : L.State.Review,
          last_review: new Date(lastAt)
        },
        uncertain: true, fromLogs: false, isNew: false
      };
    } else {
      out = { card: null, uncertain: false, fromLogs: false, isNew: true };
    }
    deriveCache.set(card.id, {key, value:out});
    return out;
  }

  function invalidate(cardId) {
    deriveCache.delete(cardId);
  }
  function invalidateAll() {
    /* تغيير الوسائط (الاحتفاظ/الخطوات/السقف) يبطل كل المشتقات */
    log=null;historyIndex.clear();offset=0;last=null;
    deriveCache.clear();
    _f = null; _fKey = null;
  }

  /* التقييم — الحساب نفسه المستخدم في المعاينة. في وضع FSRS تُجمَّد أعمدة SM-2
     (المحفوظ الفعلي: حدث في السجل فقط؛ الحالة تعيش في الاشتقاق منه) */
  function apply(card, rating, now) {
    var L = lib(), f = scheduler();
    if (!L || !f) return card.srs;
    var d = derive(card);
    var cur = (d && !d.isNew) ? d.card : L.createEmptyCard(new Date(now));
    if (!GRADE[rating]) throw new Error('fsrs: تقييم غير معروف: ' + rating);
    f.next(cur, new Date(now), GRADE[rating]);
    return card.srs;
  }

  /* معاينة التقييمات الأربعة — نفس شكل srs.preview: {again:{minutes,days},…}
     (+17) تُحسب بنفس الدالة التي يحفظ بها التطبيق (f.next) حرفياً لكل تقييم —
     لا استخدام لمسار آخر (repeat) كي يظل «المعاينة = الحفظ» مساراً واحداً */
  function preview(card) {
    var now = Date.now();
    var L = lib(), f = scheduler();
    var empty = { again: { minutes: 10, days: 0 }, hard: { minutes: 0, days: 1 }, good: { minutes: 0, days: 1 }, easy: { minutes: 0, days: 4 } };
    if (!L || !f) return empty;
    var d = derive(card);
    var out = {};
    ['again', 'hard', 'good', 'easy'].forEach(function (r) {
      var cur = (d && !d.isNew) ? d.card : L.createEmptyCard(new Date(now));
      var due;
      try {
        due = f.next(cur, new Date(now), GRADE[r]).card.due.getTime();
      } catch (e) {
        due = now + DAY;
      }
      var delta = Math.max(0, due - now);
      out[r] = delta < DAY
        ? { minutes: Math.max(1, Math.round(delta / MIN)), days: 0 }
        : { minutes: 0, days: Math.max(1, Math.ceil(delta / DAY)) };
    });
    return out;
  }

  /* الحالة الفعالة للانتقاء والعرض — بديل card.srs في وضع FSRS */
  function effectiveSrs(card) {
    if(!(card.srs?.reps>0)&&!reviewsOf(card.id).length){
      return {status:'new',due:card.srs?.due||Date.now(),uncertain:false,stability:null,difficulty:null,state:0};
    }
    var d = derive(card);
    if (!d || d.isNew) {
      return {
        status: 'new', due: (card.srs && card.srs.due) || Date.now(),
        uncertain: false, stability: null, difficulty: null, state: 0
      };
    }
    var c = d.card;
    return {
      status: (c.state === 2) ? 'review' : 'learning',
      due: c.due.getTime(),
      uncertain: d.uncertain,
      stability: Math.round(c.stability * 100) / 100,
      difficulty: Math.round(c.difficulty * 100) / 100,
      state: c.state
    };
  }

  /* تأخير عودة المنسية في الجلسة (again) — من حساب المحرك نفسه */
  function againDelayMs(card, now) {
    var L = lib(), f = scheduler();
    if (!L || !f) return 10 * MIN;
    var d = derive(card);
    var cur = (d && !d.isNew) ? d.card : L.createEmptyCard(new Date(now));
    var due = f.next(cur, new Date(now), GRADE.again).card.due.getTime();
    return Math.max(MIN, due - now);
  }

  /* أثر التحويل على الأسبوع: عدّ المستحق لكل يوم — SM-2 الحالي مقابل FSRS بعد التحويل.
     معاينة صافية على الحالة في الذاكرة — لا تكتب شيئاً. */
  function weekImpact() {
    var now = Date.now();
    var start = new Date(now); start.setHours(0, 0, 0, 0);
    var s0 = start.getTime();
    var days = [];
    for (var i = 0; i < 7; i++) days.push({ index: i, start: s0 + i * DAY, end: s0 + (i + 1) * DAY, sm2: 0, fsrs: 0 });
    function bucket(ms, key) {
      for (var j = 0; j < 7; j++) {
        if (ms >= days[j].start && ms < days[j].end) { days[j][key]++; return; }
      }
    }
    var uncertain = 0, withLogs = 0, newCards = 0, total = 0;
    (App.state.cards || []).forEach(function (c) {
      if (c.deletedAt) return;
      total++;
      var d = derive(c);
      if (d && d.isNew) { newCards++; return; }
      if (d && d.uncertain) uncertain++;
      if (d && d.fromLogs) withLogs++;
      var fsrsDue = d && d.card ? d.card.due.getTime() : null;
      var sm2Due = (c.srs && c.srs.status !== 'new' && c.srs.status !== 'suspended') ? c.srs.due : null;
      if (sm2Due != null) bucket(sm2Due, 'sm2');
      if (fsrsDue != null) bucket(fsrsDue, 'fsrs');
    });
    return {
      days: days,
      totals: {
        sm2: days.reduce(function (a, b) { return a + b.sm2; }, 0),
        fsrs: days.reduce(function (a, b) { return a + b.fsrs; }, 0)
      },
      uncertain: uncertain, withLogs: withLogs, newCards: newCards, total: total
    };
  }

  App.fsrs = {
    recallMany: function(cards,now){
      var groups=new Map();
      for(var row of App.state.reviews){
        if(!groups.has(row.cardId))groups.set(row.cardId,[]);
        groups.get(row.cardId).push(row);
      }
      return cards.map(function(c){
        var rows=groups.get(c.id)||[];
        rows.sort(function(a,b){return a.ts-b.ts||(a.id||0)-(b.id||0);});
        return {c:c,p:App.fsrs.recall(c,now,rows)};
      });
    },
    recall: function(card, now, rows) {
      var d = derive(card,rows);
      if (!d || d.uncertain || d.isNew || !d.card.last_review) return null;
      var p = scheduler().get_retrievability(d.card, new Date(now || Date.now()), false);
      return Number.isFinite(p) && p >= 0 && p <= 1 ? p : null;
    },
    available: available, derive: derive, apply: apply, preview: preview,
    effectiveSrs: effectiveSrs, againDelayMs: againDelayMs, weekImpact: weekImpact,
    invalidate: invalidate, invalidateAll: invalidateAll,
    parseSteps: parseSteps, GRADE: GRADE
  };

  /* ═══════ واجهة المحرك الموحدة — كل ما يلمس الجدولة يمر من هنا ═══════ */
  App.engine = {
    name: function () {
      return ((App.state.settings && App.state.settings.algo === 'fsrs') && available()) ? 'fsrs' : 'sm2';
    },
    apply: function (card, rating, now) {
      if (this.name() === 'fsrs') return App.fsrs.apply(card, rating, now);
      return App.srs.apply(card.srs || App.srs.newState(now), rating, now, App.state.settings.maxIntervalDays);
    },
    preview: function (card) {
      if (this.name() === 'fsrs') return App.fsrs.preview(card);
      return App.srs.preview(card.srs || App.srs.newState(Date.now()), App.state.settings.maxIntervalDays);
    },
    effectiveSrs: function (card) {
      if (this.name() === 'fsrs') return App.fsrs.effectiveSrs(card);
      return card.srs || App.srs.newState(Date.now());
    },
    againDelayMs: function (card, now) {
      if (this.name() === 'fsrs') return App.fsrs.againDelayMs(card, now);
      return 10 * MIN;
    }
  };
})();
