/* Flashki — app.js : state, boot, view switching, study session engine */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;
  var MIN = 60000;

  /* ---------- global state ---------- */
  App.state = {
    lang: 'ar',
    lastView: 'home',
    pendingDeck: 'all',
    editingCardId: null,
    editingDeckId: null,
    showTrash: false,
    trashDecks: [],
    trashCards: [],
    browseFilter: 'all',
    browseSrcFilter: 'all', /* (+31) فلتر تصنيف المصدر في التصفح */
    browsePage: 0,
    deckSrcFilter: 'all',   /* (+31) فلتر تصنيف المصدر في تبويب الأقسام */
    searchFilter: 'all',
    searchQuery: '',
    chartRange: 30,
    aiOptions: { count: 'auto', twosided: false, context: true },
    aiMode: 'cards',
    aiInputType: 'auto', /* المهمة 14: نوع الإدخال — اكتشاف تلقائي أو اختيار يدوي */
    aiMeta: null,        /* المهمة 14: بيانات التوليد المجمّع (الدفعات والطلبات) */
    lastAiBatch: null,   /* المهمة 14: آخر دفعة محفوظة — للتراجع دون مساس بما كان موجوداً */
    lastStory: null,
    recentStories: [],
    storiesSidebarHidden: false, /* حالة إخفاء الشريط الجانبي في عرض القصص (سطح المكتب) */
    aiResults: [],
    session: null,
    settings: {},
    decks: [],
    cards: [],
    reviews: [],
    newIntro: { date: U.studyKey(), count: 0 }
  };

  App.debouncedSearch = U.debounce(function () {
    App.state.searchQuery = U.getEl('searchInput').value;
    App.render.renderSearch();
  }, 200);

  /* ---------- view switching ---------- */
  /* (+18) وضع التركيز: يخفي شريطي التنقل والعلوي لشاشة الدراسة الصافية —
     F للتبديل، Esc للخروج (خارج الدراسة)، وزر عائم ظاهر أثناء التركيز.
     الحالة تُستعاد عند إقلاع التطبيق كي لا يفقد المستخدم تفضيله */
  App.setFocus = function (on) {
    var app = U.getEl('app');
    if (!app || !app.classList) return;
    var want = (on === undefined) ? !app.classList.contains('focus-mode') : !!on;
    app.classList.toggle('focus-mode', want);
    var b = U.getEl('focusToggleBtn');
    if (b && b.classList) b.classList.toggle('active', want);
    try { localStorage.setItem('flashki_focus', want ? '1' : ''); } catch (e) {}
    if (want && App.state.lastView !== 'study' && U.toast) U.toast(App.t('focusModeOn'));
  };

  App.switchView = function (view) {
    /* (+18) «البطاقات» عرض حاوي: يفتح شجرة الأقسام —
       الأقسام والتصفح والبحث تبقى عروضاً حقيقية فتعمل كل الروابط الداخلية القديمة،
       والإحصائيات تُضاء عبر مجموعة «اليوم» كي يبقى شريط التنقل مختصراً وسليماً */
    var CARDS_GROUP = { decks: 1, browse: 1, search: 1 };
    if (view === 'cards') view = 'decks';
    if (App.state.lastView === 'study' && view !== 'study') App.study.cancelAllAudio();
    if (App.state.session?.atSummary && view!=='session-end'){
      App.study._stopTimer();
      App.state.session=null;
    }
    if (CARDS_GROUP[view]) App.state.cardsTab = view;
    if(view!=='add')App.state.lessonDestination=null;
    App.germanColors?.closePopover?.();
    App.state.lastView = view;
    if(view!=='decks')App.library?.stopRefresh?.();
    try {
      if (['study', 'session-end'].indexOf(view) < 0) {
        localStorage.setItem('flashki_last_view', view);
      }
    } catch (e) {}
    U.qsa('.view').forEach(function (v) {
      if (v.getAttribute('data-view') === view) v.classList.add('active');
      else v.classList.remove('active');
    });
    /* (+19ب) مغادرة القارئ تلغي الانغماس فوراً */
    if (App.handlers && App.handlers.syncZen) { try { App.handlers.syncZen(); } catch (eZ) {} }
    var navMap = { decks: 'cards', browse: 'cards', search: 'cards' };
    var navKey = navMap[view] || view;
    U.qsa('.nav-item, .bottom-nav-item').forEach(function (b) {
      if (b.getAttribute('data-view') === navKey) b.classList.add('active');
      else b.classList.remove('active');
    });
    /* تبويبات «البطاقات» الداخلية تُضاء بالعرض الفعلي (باستثناء رابط بحث القصص) */
    U.qsa('.cards-tab').forEach(function (b) {
      if (!b.classList.contains('cards-tab-stories') && b.getAttribute('data-view') === view) b.classList.add('active');
      else b.classList.remove('active');
    });
    var isStudy = (view === 'study' || view === 'session-end');
    var app = U.getEl('app');
    if (isStudy) app.classList.add('studying');
    else app.classList.remove('studying');
    /* نافذة معنى الكلمة position:fixed — تخفى عند مغادرة عرض القصص كي لا تبقى عائمة فوق عرض آخر */
    if (view !== 'stories') {
      if(app) app.classList.remove('show-reader-nav');
      if(App.reading) App.reading.leave();
      var wp = document.getElementById('storyWordPopover');
      if (wp) wp.style.display = 'none';
      var rm = document.getElementById('recentStoriesMenu');
      if (rm) rm.style.display = 'none';
    }
    /* زر القائمة (☰) يظهر فقط في عرض القصص — فيه قائمة آخر القصص (طلب المستخدم) */
    var topbar = document.querySelector('.topbar');
    if (topbar) topbar.classList.toggle('stories-mode', view === 'stories');
    /* في عرض القصص على الشاشات العريضة: الزر يظهر/يخفي الشريط الجانبي — الحالة تُستعاد عند العودة
       وتُلغى في بقية الأقسام كي لا يبقى الشريط مخفياً بلا زر لإظهاره */
    if (app) {
      if (view === 'stories') app.classList.toggle('sidebar-hidden', !!App.state.storiesSidebarHidden);
      else app.classList.remove('sidebar-hidden');
    }
    if (App.handlers && App.handlers.updateStoriesToggleUi) App.handlers.updateStoriesToggleUi();
    App.i18n.updateTitle(view);
    App.polish?.view(view);
    App.learn?.view(view);

    var quickAddBtn = U.getEl('quickAddBtn');
    if (quickAddBtn) {
      if (view === 'stories') {
        quickAddBtn.setAttribute('data-action', 'open-story-creator');
        quickAddBtn.removeAttribute('data-view');
        var lbl = quickAddBtn.querySelector('span');
        if (lbl) {
          lbl.setAttribute('data-i18n', 'newStoryBtn');
          lbl.textContent = App.t('newStoryBtn');
        }
      } else {
        quickAddBtn.setAttribute('data-view', 'add');
        quickAddBtn.removeAttribute('data-action');
        var lbl2 = quickAddBtn.querySelector('span');
        if (lbl2) {
          lbl2.setAttribute('data-i18n', 'newCard');
          lbl2.textContent = App.t('newCard');
        }
      }
    }

    var content = U.getEl('content');
    if (content) content.scrollTop = 0;

    if (view === 'study') { if (App.state.session) App.render.renderStudyCard(); }
    else if (view === 'settings') App.render.renderSettings();
    else if (view === 'decks') App.render.renderDecks();
    else if (view === 'home') {
      App.render.renderHome();
      if(App.engine.name()==='fsrs' && App.state.reviewsLoaded===false && App.state.cards.length){
        App.store.ensureReviews().then(()=>{
          if(App.state.lastView==='home')App.render.renderHome();
        }).catch(()=>{});
      }
    }
    else if (view === 'browse') App.render.renderBrowse(0);
    else if (view === 'search') App.render.renderSearch();
    else if (view === 'add') App.render.renderDeckSelects();
    else if (view === 'stories') App.render.renderStoriesView();
  };

  /* (+31) أقسام الشجرة الفرعية: القسم نفسه + كل أبنائه (وأبناء أبنائهم) — للملف الأم
     المستورد الذي تحته أقسام. تُبنى من App.state.decks الحالية (بلا المحذوف)،
     وتستهلكها selectToday وrender كي يُجمَّع العدّاد والجلسة على كل الأقسام الفرعية. */
  App.deckSubtreeIds = function (deckId) {
    var decks = (App.state && App.state.decks) || [];
    var kids = {};
    decks.forEach(function (d) {
      if (d.deletedAt || !d.parentId) return;
      (kids[d.parentId] || (kids[d.parentId] = [])).push(d.id);
    });
    var out = [deckId], seen = {}, i = 0;
    while (i < out.length) {
      var cur = out[i++];
      if (seen[cur]) continue;
      seen[cur] = 1;
      (kids[cur] || []).forEach(function (k) { if (!seen[k]) out.push(k); });
    }
    return out;
  };

  /* ---------- المهمة 03: اختيار بطاقات اليوم — مصدر واحد لكل العدادات والجلسات ----------
     يستهلكه app.js (الجلسة) وrender.js (الشريط والملخص وبطاقات الأقسام) معاً كي لا يظهر
     عداد مختلف في كل مكان (اختلاف 22/8/14/18 السابق). يعيد أربعة أعداد مفصولة:
     المستحق الآن، الجديد المسموح ضمن الحصة، الجديد المؤجل، وإجمالي القسم. */
  App.selectToday = function (opts) {
    opts = opts || {};
    var now = Date.now();
    var deckId = opts.deckId;
    /* (+31) قسم بأبناء → الشجرة الفرعية كلها (الملف الأم يتعلم أقسامه معاً) */
    var pool, subtree = null;
    if (Array.isArray(opts.ids)) {
      subtree=opts.ids;
      var scoped = new Set(opts.ids);
      pool = App.state.cards.filter(function(c){return scoped.has(c.deckId);});
    } else if (deckId && deckId !== 'all') {
      subtree = App.deckSubtreeIds(deckId);
      const scope=new Set(subtree);
      pool = App.state.cards.filter(c=>scope.has(c.deckId));
    } else {
      pool = App.state.cards.slice();
    }
    pool = pool.filter(function (c) { return !c.deletedAt && (!opts.source || opts.source === 'all' || App.library.source(c) === opts.source); }); /* استبعاد المحذوف */
    const eligible = c => !c.deletedAt && c.srs?.status !== 'suspended' &&
      !(c.suspendedUntil > now) && !(c.holdUntil > now);
    const active = pool.filter(eligible);
    const due = [], freshAll = [], resumed = [];
    const ni = App.state.newIntro?.date === U.studyKey(now) ? App.state.newIntro : {count:0};
    const introduced = new Set(ni.ids || []);
    const rawQuota = Number(App.state.settings.dailyNew);
    const quota = Number.isFinite(rawQuota) && rawQuota >= 0 ? Math.floor(rawQuota) : 20;
    const balanced = App.state.settings.balanceDaily !== false;
    const startOfDay = U.studyStart(now);
    const limits = App.state.settings.deckLimits || {};
    const hasLimits = Object.keys(limits).length>0;
    const parents = new Map((App.state.decks||[]).map(d=>[d.id,d.parentId]));
    const paths = new Map(), used = new Map();
    function cappedPath(id) {
      if(paths.has(id))return paths.get(id);
      const path=[], seen=new Set();
      for(let d=id;d && !seen.has(d);d=parents.get(d)){
        seen.add(d);
        if(Number.isInteger(limits[d]) && limits[d]>=0)path.push(d);
      }
      paths.set(id,path);
      return path;
    }
    // Count each introduction once in its branch and its ancestors, from every entry point.
    if(hasLimits && introduced.size)for(const card of App.state.cards){
      if(introduced.has(card.id))for(const id of cappedPath(card.deckId))used.set(id,(used.get(id)||0)+1);
    }
    const ahead=[], pending=[], practice=[];
    const horizon=now+Math.max(0,Number(App.state.settings.learnAhead??20))*60000;
    let nextDue=Infinity;
    let reserved = 0, listeningDeferred = 0;
    // Count each previously learned card once, even after grading or switching trees.
    if (balanced) {
      for (const card of App.state.cards) {
        if (card.deletedAt || introduced.has(card.id)) continue;
        if (card.lastReviewAt >= startOfDay && card.lastReviewAt <= now) {
          reserved++;
        } else if (eligible(card) && (card.skill !== 'listening' || card.audioFront)) {
          const state = App.engine.effectiveSrs(card);
          if (state.status !== 'new' && state.due <= now) reserved++;
        }
      }
    }
    const globalRemaining = Math.max(0, quota - (ni.count || 0) - reserved);
    // Opening a configured tree directly uses its own new-card allowance.
    const capFor=id=>Math.max(0,limits[id]-(used.get(id)||0));
    const remainingFor=id=>{
      const path=hasLimits?cappedPath(id):[];
      return path.length?Math.min(...path.map(capFor)):globalRemaining;
    };
    const remaining=remainingFor(deckId);
    const extra=Number.isSafeInteger(opts.extra)&&opts.extra>0 ? opts.extra : 0;
    for (const c of active) {
      const effective=App.engine.effectiveSrs(c);
      if (c.skill === 'listening' && !c.audioFront) {
        if (effective.status === 'new' || effective.due <= now) listeningDeferred++;
        continue;
      }
      if(opts.practice)practice.push(c);
      if (effective.status === 'new') {
        if (introduced.has(c.id)) resumed.push(c);
        else freshAll.push(c);
      } else if (effective.due <= now) due.push(c);
      else {
        nextDue=Math.min(nextDue,effective.due);
        if(effective.status==='learning'){
          if(effective.due<=horizon)ahead.push(c);
          if(opts.randomize && effective.due-now<86400000)pending.push({card:c,dueAt:effective.due});
        }
      }
    }
    // Draw across roots first, then across branches, before truncating to today's budget.
    function distribute(items, groupBy) {
      const groups = new Map();
      for (const item of items) {
        const key = groupBy(item);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }
      let buckets = U.shuffle([...groups.values()]);
      const result = [];
      while (buckets.length) {
        for (const bucket of buckets) result.push(bucket.pop());
        buckets = buckets.filter(bucket => bucket.length);
      }
      return result;
    }
    let orderedFresh = freshAll;
    if (opts.randomize && (remaining || extra) && freshAll.length && App.state.settings.mixNew!==false) {
      const roots = new Map();
      function rootOf(card) {
        let id = card.deckId;
        if (roots.has(id)) return roots.get(id);
        const seen = new Set();
        while (parents.get(id) && !seen.has(id)) {
          seen.add(id);
          id = parents.get(id);
        }
        roots.set(card.deckId,id);
        return id;
      }
      const mixed = distribute(U.shuffle(freshAll), card=>card.deckId);
      orderedFresh = subtree ? mixed : distribute(mixed,rootOf);
    }
    const selected=[], deferred=[], allocated=new Map();
    for(const card of orderedFresh){
      const path=hasLimits?cappedPath(card.deckId):[];
      if(selected.length >= (extra||remaining) || (!extra && path.some(id=>(allocated.get(id)||0)>=capFor(id)))){
        deferred.push(card);
      }else{
        selected.push(card);
        for(const id of path)allocated.set(id,(allocated.get(id)||0)+1);
      }
    }
    const freshAllowed=resumed.concat(selected);
    return {
      due: due,
      freshAllowed: freshAllowed,
      freshDeferred: deferred, nextDue, ahead, pending, practice, freshCount:freshAll.length, resumed,
      introduced:ni.count||0, reserved, remainingFor,
      remaining: remaining,
      quota: quota,
      deckTotal: pool.length,
      listeningDeferred,
      activeTotal: active.length
    };
  };

  /* ---------- study session engine ---------- */
  /* سياسة v1.1: لا نافذة إعداد — عند اختيار أي قسم تدخل الجلسة فوراً.
     سياسة المهمة 03: المستحقة الآن أولاً ثم الجديدة المسموح بها (ضمن حصة اليوم)،
     وترتيب CEFR ضمن كل مجموعة فقط — لا يسبق جديدٌ مستحقاً. الحصة تُحتسب عند
     عرض البطاقة لأول مرة لا عند بدء الجلسة، والمنسية تعود عند حلول موعدها. */
  App.study = {
    /* (+24) opts.budgetMin: جلسة بميزانية زمنية (اختيارية — دونها السلوك القديم حرفياً).
       الحزم: المستحق أولاً بالترتيب القائم، ثم الجديد في المتبقي فقط — وعند الضيق
       يُخفَّض الجديد أولاً قبل أي مستحق، والمؤجَّل لا يُسجَّل نجاحاً (لا حدث مراجعة له)
       والمتبقي يُعرض في شاشة النهاية. التقدير من متوسط زمن نوع السؤال في سجل المستخدم
       نفسه (App.adaptive) — لا ذكاء خارجي يقرر المواعيد إطلاقاً. */
    start: function (deckId, opts) {
      opts = opts || {};
      /* (+25) إصلاح عاجل لموروث 1.9.0: budgetMin=0 الصريح (نقر القسم العادي بلا زر
         الميزانية) كان يتحول إلى ميزانية دقيقة واحدة عبر Math.max(1,…) — فتقُصّ
         الجلسة الافتراضية وتنتهي عند 60 ثانية. الصفر/الناقص = بلا ميزانية حصراً،
         والقيم الموجبة فقط تُقيد بين 1 و240. */
      var budgetMin = (Number(opts.budgetMin) > 0) ? Math.max(1, Math.min(240, Math.round(Number(opts.budgetMin)))) : 0;
      var now = Date.now();
      var sel = App.selectToday({ deckId: deckId, source:opts.source, ids:opts.ids });
      var exists = (deckId === 'all') || App.render.deckById(deckId);
      if (!exists) { U.toast(App.t('noCardsYet')); return Promise.resolve(); }
      if (!sel.deckTotal) { U.toast(App.t('noCardsYet')); return Promise.resolve(); }

      // FSRS and budget planning both need the full history across decks.
      const scoped=!opts.practice&&!opts.extra&&!opts.early&&App.engine.name()!=='fsrs' && App.state.reviewsLoaded===false&&!budgetMin&&App.db.reviewsFor;
      const history=scoped?App.db.reviewsFor(sel.due.concat(sel.freshAllowed).map(c=>c.id)).then(rows=>{
        if(App.state.reviewsLoaded===false)App.state.reviews=rows;
      }):App.store.ensureReviews();
      return history.then(function () {
        return App.store.getNewIntro().then(function (ni) {
        App.state.newIntro = ni; /* تحديث حصة يوم التعلّم */
        sel = App.selectToday({ deckId: deckId, source:opts.source, ids:opts.ids, randomize:true, extra:opts.extra, practice:opts.practice });

        var userCefr = (App.state.profile && App.state.profile.cefrLevel) || (App.state.settings.cefrLevel) || 'B1';
        function cefrOrder(list) {
          return list.slice().sort(function (a, b) {
            return U.cefrDistance(a.cefr, userCefr) - U.cefrDistance(b.cefr, userCefr);
          });
        }
        /* المستحق الآن أولاً — ثم الجديد المسموح فقط (الحصة تُحترم حتى عند فتح قسم منفرد) */
        const scope={deckId,source:opts.source,ids:opts.ids};
        const learning=c=>App.engine.effectiveSrs(c).status==='learning';
        var due = U.shuffle(sel.due);
        var fresh = sel.freshAllowed;
        if(opts.early && !due.length && !fresh.length)due=sel.ahead;
        if(opts.practice){
          const since=U.studyStart();
          const missed=new Set(App.state.reviews.filter(r=>r.ts>=since && r.rating==='again').map(r=>r.cardId));
          const candidates=opts.practice==='mistakes'?sel.practice.filter(c=>missed.has(c.id)):sel.practice;
          due=[];fresh=U.shuffle(candidates).slice(0,opts.count||20);
          if(!fresh.length){U.toast(App.t('noPractice'),'info');return;}
        }
        /* (+15) بطاقات الاستماع بلا صوت جاهز تُؤجّل ولا تُدخل الجلسة — بلا إخفاق:
           اختبار الاستماع يحتاج صوتاً فعلياً (تسجيل/صوت مُجهّز)؛ إن غاب فالبطاقة
           تنتظر حصة أخرى بدل كسر الجلسة أو عرضها صامتة */
        const listeningDeferred=sel.listeningDeferred;
        const dueOk=due, freshOk=fresh;
        /* (+24) الميزانية الزمنية (اختيارية): تقدير لكل بطاقة من متوسط زمن نوع السؤال
           في سجل المستخدم نفسه، ثم حزم أول-وافق: المستحق أولاً بالترتيب القائم، ثم
           الجديد في المتبقي فقط — وعند الضيق يُخفّض الجديد أولاً قبل أي مستحق.
           دون budgetMin: السلوك القديم حرفياً (نفس الترتيب نفسه). */
        var plan = null;
        if (budgetMin > 0) {
          var cardsById24 = {};
          (App.state.cards || []).forEach(function (c) { cardsById24[c.id] = c; });
          var est24 = App.adaptive.avgMsBySkill(App.state.reviews || [], cardsById24);
          plan = App.adaptive.planSession({ due: cefrOrder(dueOk), fresh: freshOk, budgetMs: budgetMin * 60000, est: est24 });
        }
        var queue = plan ? plan.queue.slice() : cefrOrder(dueOk).sort((a,b)=>Number(learning(b))-Number(learning(a))).concat(freshOk);
        /* المهمة 04 — الاتجاه الملتبس: كلمة بمعنيين (مثل die Bank) تُعرض تارة من الهدف
           وتارة من الأم — بالتناوب على زوجية التكرارات (حتمي وقابل للاختبار)؛
           قلب العرض فقط لا يغير حالة السؤال ولا اتجاهه المحفوظ */
        queue = queue.map(function (c) {
          return (c.ambiguous && c.srs && (c.srs.reps % 2 === 1)) ? App.lang.swapCardSides(c) : c;
        });
        if (!queue.length) {
          if(App.studyOptions)return App.studyOptions.open(scope);
          else U.toast(App.t('noDue'),'info');
          return;
        }
        /* (+15) بقاء بطاقات استماع مؤجّلة مع استمرار الجلسة — إشعار واحد صريح */
        if (listeningDeferred > 0) U.toast(App.tf('listeningDeferred', { n: listeningDeferred }), 'info');

        App.study._stopTimer();
        App.state.session = {
          practice:opts.practice||'',
          queue: queue, idx: 0, dir: 'normal',
          startedAt: now, cardShownAt: now,
          ratings: [], durations: [],
          countedNew: {},        /* البطاقات الجديدة المحتسبة عند أول عرض */
          relearn: opts.practice ? [] : sel.pending.filter(item=>!opts.early || !due.includes(item.card)),           /* المنسية (again) تعود عند حلول موعدها أثناء الجلسة */
          lastUndo: null,        /* تراجع واحد — آخر حدث فقط */
          deferredNew: sel.freshDeferred.length,
          deferredListening: listeningDeferred,
          deckLabel: (deckId === 'all') ? App.t('allDecks') : (App.render.deckById(deckId) || {}).name || '',
          deckId: deckId, source:opts.source, ids:opts.ids,
          budgeted: budgetMin > 0, budgetMin: budgetMin,
          budgetMs: plan ? plan.budgetMs : 0, plannedMs: plan ? plan.plannedMs : 0,
          budgetUp: false,
          deferredBudgetDue: plan ? plan.deferredDue.length : 0,
          deferredBudgetFresh: plan ? plan.deferredFresh.length : 0
        };
        App.study._startTimer();
        App.study.markShown(); /* احتسب البطاقة عند عرضها الأول */
        App.switchView('study');
        });
      });
    },

    /* احتساب الحصة عند العرض الأول — لا عند بدء الجلسة (الخروج المبكر لا يستهلك حصة) */
    markShown: function (knownNew = false) {
      var s = App.state.session;
      if (!s || s.practice) return;
      var card = s.queue[s.idx];
      if (!card) return;
      if (!knownNew && App.engine.effectiveSrs(card).status !== 'new') return; /* الحصة للجديدة فقط */
      s.countedNew = s.countedNew || {};
      if (s.countedNew[card.id]) return;
      var ni = App.state.newIntro || { date: U.studyKey(), count: 0 };
      if (ni.date !== U.studyKey()) ni = { date: U.studyKey(), count: 0, ids: [] }; /* بداية يوم تعلّم جديد وسط الجلسة */
      ni.ids = ni.ids || [];
      if (ni.ids.indexOf(card.id) >= 0) { s.countedNew[card.id] = 1; return; } /* عُرضت سابقاً اليوم — بلا عد مزدوج */
      ni.ids.push(card.id);
      (ni.shown ||= []).push([card.id,Date.now()]);
      ni.dayStart=U.studyStart();
      ni.count = (ni.count || 0) + 1;
      App.state.newIntro = ni;
      s.countedNew[card.id] = 1;
      App.store.saveNewIntro(ni);
    },

    /* إعادة إدراج البطاقة المنسية عند حلول موعدها أثناء الجلسة (ساعة الاختبار تعمل معها) */
    tick: function (betweenCards = false) {
      var s = App.state.session;
      if (!s) return false;
      if (!betweenCards && s.queue[s.idx]) return false;
      if (s.rateBusy) return false; /* تقييم قيد الكتابة: شكل الطابور لا يتغير حتى تنجح أو تفشل الكتابة */
      /* المهمة 16: تمرين كتابة نشط — لا تغيير في الطابور حتى إنهائه (المنسية تنتظر) */
      if (s.dictation && s.dictation.active) return false;
      s.relearn = s.relearn || [];
      var now = Date.now();
      var readyAt = -1;
      for (var i = 0; i < s.relearn.length; i++) {
        if (s.relearn[i].dueAt <= now) { readyAt = i; break; }
      }
      if (readyAt < 0) return false;
      var item = s.relearn.splice(readyAt, 1)[0];
      s.lastUndo = null; /* تغيّر شكل الطابور — التراجع يقتصر على آخر حدث في الشكل الحالي */
      s.queue.splice(s.idx, 0, item.card); /* التالية فوراً */
      if(s.atSummary){
        s.atSummary=false;
        App.study.markShown();
        App.switchView('study');
      }
      return true;
    },

    /* مؤقت انتظار عودة المنسية — يتوقف مع إنهاء/خروج الجلسة */
    _startTimer: function () {
      if (App.study._timer) clearInterval(App.study._timer);
      App.study._timer = setInterval(function () {
        var s = App.state.session;
        if (!s) { clearInterval(App.study._timer); App.study._timer = null; return; }
        /* (+24) نفاد الميزانية: تُعلّم الجلسة وتنهى عند حد البطاقة التالية — لا قصّ بطاقة معروضة */
        if (s.budgeted && !s.budgetUp && (Date.now() - s.startedAt) >= s.budgetMs) {
          s.budgetUp = true;
          U.toast(App.t('budgetUpToast') || 'انتهت الميزانية الزمنية — تنهي الجلسة بعد البطاقة الحالية', 'info');
          return;
        }
        if(s.atSummary){
          if(App.studyOptions?.editing())return;
          if(s.budgetUp){App.study._stopTimer();return;}
          if(!App.study.tick())App.render.updateRelearnSummary?.(s);
          return;
        }
        var had = s.queue.length > s.idx;
        if (App.study.tick() && !had) { /* عادت المنسية عند الفراغ — خرجنا من شاشة الانتظار */
          if (App.render.renderStudyCard) App.render.renderStudyCard();
        } else if (!had && s.relearn.length) {
          if (App.render.renderStudyWait) App.render.renderStudyWait(); /* حدّث العدّاد التنازلي */
        }
      }, 5000);
    },
    _stopTimer: function () {
      if (App.study._timer) { clearInterval(App.study._timer); App.study._timer = null; }
    },

    /* ═══════ (+15) الصوت في جلسة المراجعة ═══════
       زر للكلمة وزر مستقل للمثال. الافتراضي: الكلمة تُنطق في الفهم (الوجه الأمامي بلغة الهدف)،
       والمثال الألماني مرة واحدة عند الكشف — بصوت المهمة 12 المُجهَّز عند توفره.
       لا نطق تلقائي للمعنى/العربية أبداً، وفي الاتجاه الإنتاجي (n2t) لا صوت تلقائي
       على الوجه الأمامي كي لا يُكشف الحل. كل انتقال (قلب للسؤال، تقييم، بطاقة
       تالية، خروج) يوقف الصوت القديم أولاً. */
    cancelAllAudio: function () {
      try { App.tts.cancel(); } catch (e) {}
      try { App.audio.stop(); } catch (e2) {}
    },
    playWordAudio: function (card, back = false, side = 'front') {
      if (!card) return;
      const source = back ? card.audioBack : card.audioFront;
      const text = back ? card.back : card.front;
      const speak = () => { if (text && App.tts.supported()) App.tts.speak(text, side); };
      if (source) App.audio.playSource(source, speak);
      else speak();
    },
    playExampleAudio: function (card) {
      const speak = () => {
        if (card?.example && App.tts.supported()) App.tts.speak(card.example, 'front');
        else App.study.playWordAudio(card, (card.direction === 'n2t') !== !!card.displaySwapped);
      };
      if (!App.deckMedia?.example(card, speak)) speak();
    },
    flip: function () {
      var f = U.getEl('flashCard');
      var s = App.state.session;
      if (!f || !s || s.rateBusy || s.dictation?.active || s.atSummary || !s.queue[s.idx]) return;
      App.study.cancelAllAudio();
      /* قلب غير محدود في الاتجاهين: الوجه الخلفي ← الأمامي ← الخلفي... */
      if (f.classList.contains('flipped')) {
        f.classList.remove('flipped');
        U.getEl('rateRow').classList.remove('show');
        var fwBack = U.getEl('flipWrap'); if (fwBack) fwBack.style.display = '';
        requestAnimationFrame(App.render.fitFrontWord);
        return;
      }
      f.classList.add('flipped');
      U.getEl('rateRow').classList.add('show');
      var fwShow = U.getEl('flipWrap'); if (fwShow) fwShow.style.display = 'none';
      var card = s.queue[s.idx];
      if (App.state.settings.autoTts) App.study.playExampleAudio(card);
    },

    rate: function (rating) {
      var s = App.state.session;
      if (!s) return;
      /* المهمة 01 — إيقاف التقييم المزدوج: تقييم واحد قيد المعالجة فقط؛ النقر المتزامن
         الثاني يُتجاهل، ومع rating_uid يمنع قاعدة البيانات تكرار الحدث نفسه إطلاقاً */
      if (s.rateBusy || s.atSummary) return;
      App.study.cancelAllAudio(); /* (+15) أوقف الصوت القديم عند الانتقال للبطاقة التالية */
      var card = s.queue[s.idx];
      if (!card) return;
      var now = Date.now();
      if(s.practice){
        // No scheduling, undo log, quota, streak or dictation writes in practice.
        s.ratings.push(rating);
        s.durations.push(now-(s.cardShownAt||now));
        s.idx++;
        App.study.advanceAfterRate(s);
        return;
      }
      var ratingUid = U.uid();
      s.rateBusy = true;
      var prevSrs = card.srs;
      var prevUpdatedAt = card.updatedAt;
      const isNew = App.engine.effectiveSrs(card).status === 'new';
      var wasNewIntro = isNew && !!s.countedNew?.[card.id];
      var dur = now - (s.cardShownAt || now);
      /* تراجع واحد — يُلتقط متزامناً كي يظل متاحاً حتى لو اكتمل الطابور الآن؛
         pending تُرفع بعد نجاح الكتابة وتُلغى عند فشلها (حدث فاشل لا يُتراجَع عنه) */
      s.lastUndo = {
        idx: s.idx, cardId: card.id, reviewUid: ratingUid, rating: rating, dur: dur,
        prevSrs: prevSrs, prevUpdatedAt: prevUpdatedAt,
        wasNewIntro: wasNewIntro, pending: true,
        cardSnap: Object.assign({}, card, { srs: prevSrs, updatedAt: prevUpdatedAt })
      };
      /* ذرية المراجعة (المهمة 01): الحالة الجديدة تُحسب على نسخة وتُكتب مع سجل المراجعة
         في معاملة واحدة. ما يراه المستخدم — حالة البطاقة، العدادات، الطابور، عودة
         المنسية، البطاقة التالية — لا يتغير إلا بعد نجاح الكتابة؛ فعند الفشل لا يبقى
         في الواجهة ولا في الجلسة أي أثر للتقييم الفاشل، وتبقى البطاقة معروضة بحالتها
         السابقة ليتمكن المستخدم من التقييم مجدداً. */
      /* (+17) الجدولة عبر واجهة المحرك الموحدة: SM-2 يحسب كالسابق، وFSRS يشتق
         حالته من السجل ويُجمّد أعمدة SM-2 — المعاينة والحفظ بنفس الحساب */
      var nextSrs = App.engine.apply(card, rating, now);
      var next = Object.assign({}, card, { srs: nextSrs, updatedAt: now });
      App.store.rateCard(next, { cardId: card.id, deckId: card.deckId, rating: rating, ts: now, durationMs: dur, ratingUid: ratingUid })
        .then(function (r) {
          App.state.reviews.push(r);
          /* المهمة 04 — الشقيقة: لقطات ما قبل التقييم للتراجع، وتطبيق التأخير في الذاكرة */
          if (s.lastUndo && s.lastUndo.reviewUid === ratingUid) {
            s.lastUndo.pending = false;
            s.lastUndo.siblingSnaps = r.siblingSnaps || [];
          }
          (r.siblings || []).forEach(function (sb) {
            App.state.cards.forEach(function (c2) {
              if (c2.id !== sb.id) return;
              c2.srs = Object.assign({}, c2.srs, { due: sb.due });
              if (sb.holdUntil) c2.holdUntil = sb.holdUntil;
              c2.updatedAt = sb.updatedAt || now;
            });
          });
          if (App.state.session !== s) return; /* خُرج من الجلسة أثناء الكتابة: التقييم محفوظ، ولا تُحدَّث جلسة مغلقة */
          if(isNew&&!wasNewIntro){
            App.study.markShown(true);
            if(s.lastUndo)s.lastUndo.wasNewIntro=!!s.countedNew[card.id];
          }
          card.srs = nextSrs;
          card.updatedAt = now;
          card.lastReviewAt = now;
          const original = App.state.cards.find(c=>c.id===card.id);
          if (original && original !== card) Object.assign(original,{srs:nextSrs,updatedAt:now,lastReviewAt:now});
          App.fsrs.invalidate(card.id); /* (+17) الحالة تُشتق من السجل بعد نجاح الكتابة */
          s.ratings.push(rating);
          s.durations.push(dur);
          /* المنسية تعود عند حلول موعدها أثناء الجلسة — التأخير من المحرك المختار (+17) */
          const scheduled = App.engine.effectiveSrs(card);
          if (scheduled.status === 'learning' && scheduled.due - now < 86400000) {
            s.relearn = s.relearn || [];
            s.relearn.push({ card, dueAt: scheduled.due });
          }
          /* المهمة 16 — قرار «اكتب أحياناً»: بعد تثبيت التقييم بنجاح (التقييم قبل
             جدولة سؤال الكتابة حصراً) وقبل التقدم للبطاقة التالية. التمرين يبقى على
             البطاقة نفسها — التقدم يتحرك عبر _finishDictation عند إنهائه أو تخطيه،
             والتمرين لا يضيف حدث مراجعة ولا يغيّر المواعيد إطلاقاً. */
          var dict = (App.dictation && App.dictation.decide) ? App.dictation.decide(s, card) : null;
          if (dict) {
            s.dictation = dict;
            s.rateBusy = false;
            if (App.render.renderDictation) App.render.renderDictation();
            return;
          }
          s.idx++;
          s.rateBusy = false; /* تحرير القفل قبل متابعة الجلسة (tick يتجاهل النداء أثناء الكتابة) */
          App.study.advanceAfterRate(s);
        }).catch(function (e) {
          /* فشلت الكتابة: القاعدة كما هي (معاملة واحدة) — ولا شيء تغيّر في الواجهة
             أو الجلسة: لا رجوع مطلوب لأن الحالة المرئية لم تُمسّ أصلاً */
          if (s.lastUndo && s.lastUndo.reviewUid === ratingUid) s.lastUndo = null; /* حدث فاشل — بلا تراجع */
          /* (+15) رسالة ودية بلا نص خطأ خام — التفاصيل في سجل المطوّر */
          if(s.ratings.length>s.idx||s.atSummary){
            console.error('Review saved, display failed',e);
            U.toast(App.state.lang==='ar'?'حُفظ التقييم. تعذر تحديث العرض.':'Rating saved. Display refresh failed.','warn');
            return;
          }
          console.error('rate failed', e);
          U.toast(App.t('reviewLogFailed'), 'error');
        }).then(function () {
          s.rateBusy = false; /* تحرير القفل في النجاح والفشل معاً */
        });
    },

    /* المهمة 16 — إنهاء تمرين الكتابة (نجاحاً أو كشفاً أو تخطياً): التقييم مثبَّت
       مسبقاً، والتمرين بلا أثر في المواعيد — نكمل مسار التقدم الطبيعي */
    _finishDictation: function () {
      var s = App.state.session;
      if (!s || !s.dictation) return;
      s.dictation = null;
      App.study.cancelAllAudio();
      if (App.render.hideDictation) App.render.hideDictation();
      s.idx++;
      App.study.advanceAfterRate(s);
    },

    /* (+24/16) التقدم بعد تثبيت تقييم ناجح أو بعد إنهاء تمرين الكتابة */
    advanceAfterRate: function (s) {
      /* (+24) الميزانية الزمنية: الانتهاء عند حد البطاقة المنجزة — ما بعدها يبقى
         موعده كما هو بلا أي حدث مراجعة (المؤجّل لا يُسجَّل نجاحاً) */
      if (s.budgeted && s.idx < s.queue.length && (s.budgetUp || (Date.now() - s.startedAt) >= s.budgetMs)) {
        App.study.finish();
        return;
      }
      if (!s.budgetUp) App.study.tick(true);
      if (s.idx >= s.queue.length) {
        // The last undo record is not a pending card. Close the study face now.
        App.study.finish(true);
      } else {
        App.study.markShown(); /* احتسب البطاقة المعروضة الآن إن كانت جديدة */
        App.render.renderStudyCard();
      }
    },

    /* المهمة 03 — تراجع واحد: يستعيد حالة البطاقة والعدادات ويستبعد حدث المراجعة
       الملغى من التدريب (يُحذف من القاعدة ومن قائمة الأحداث) */
    undo: function () {
      var s = App.state.session;
      if (!s || !s.lastUndo || s.rateBusy) return;
      if (s.dictation && s.dictation.active) return; /* المهمة 16: التمرين يمنع التراجع حتى إنهائه */
      var u = s.lastUndo;
      if (u.pending) return; /* الكتابة لم تكتمل بعد */
      if (u.idx < 0 || s.idx !== u.idx + 1) return; /* آخر حدث فقط وبطابور لم يتغير */
      App.study.cancelAllAudio();
      s.rateBusy = true;
      App.store.undoLastReview(u).then(function () {
        /* العدادات: الحدث الملغى يخرج من التدريب */
        s.ratings.pop(); s.durations.pop();
        if (u.wasNewIntro && App.state.newIntro?.date===U.studyKey()) {
          var ni = App.state.newIntro || { date: U.studyKey(), count: 0 };
          ni.count = Math.max(0, (ni.count || 0) - 1);
          if(ni.ids)ni.ids=ni.ids.filter(id=>id!==u.cardId);
          if(ni.shown)ni.shown=ni.shown.filter(([id])=>id!==u.cardId);
          App.state.newIntro = ni;
          App.store.saveNewIntro(ni);
          delete s.countedNew[u.cardId];
        }
        if (s.relearn && s.relearn.length) {
          s.relearn = s.relearn.filter(function (x) { return x.card.id !== u.cardId; });
        }
        /* الحالة: البطاقة تعود بموضعها وحالتها السابقة */
        s.idx = u.idx;
        var card = s.queue[s.idx];
        if (card) {
          const restored = {srs:u.prevSrs, updatedAt:u.prevUpdatedAt, lastReviewAt:u.cardSnap.lastReviewAt};
          Object.assign(card,restored);
          const original = App.state.cards.find(c=>c.id===card.id);
          if (original && original !== card) Object.assign(original,restored);
        }
        /* المهمة 04 — الشقيقة تعود بمواعيدها وحبسها السابق: لا أثر للتأخير بعد التراجع */
        (u.siblingSnaps || []).forEach(function (sb) {
          App.state.cards.forEach(function (c2) {
            if (c2.id !== sb.id) return;
            c2.srs = Object.assign({}, c2.srs, { due: sb.due });
            c2.holdUntil = sb.holdUntil;
            c2.updatedAt = sb.updatedAt;
          });
        });
        App.state.reviews = (App.state.reviews || []).filter(function (r) { return r.ratingUid !== u.reviewUid; });
        App.fsrs.invalidate(u.cardId); /* (+17) الحالة تُشتق من السجل بعد حذف الحدث — تراجع طبيعي */
        s.lastUndo = null;
        if(App.state.session!==s)return;
        if(s.atSummary){
          s.atSummary=false;
          App.study._startTimer();
          s.cardShownAt=Date.now();
          App.switchView('study');
        }else if (App.render.renderStudyCard) App.render.renderStudyCard();
      }).catch(function (e) {
        /* (+15) رسالة ودية بلا نص خطأ خام — التفاصيل في سجل المطوّر */
        console.error('undo failed', e);
        U.toast('تعذر التراجع — لم يُغيَّر شيء', 'error', 6000);
      }).then(function () { s.rateBusy = false; });
    },

    finish: function (automatic) {
      var s = App.state.session;
      App.study._stopTimer();
      if (!s) { App.switchView('decks'); return; }
      var count = s.ratings.length;
      /* المهمة 03: Hard نجاح بصعوبة — يُحتسب في الدقة (فقط again فشل) */
      var good = s.ratings.filter(function (r) { return r === 'good' || r === 'easy' || r === 'hard'; }).length;
      var stats = {
        count: count,
        accuracy: count ? Math.round(good / count * 100) : 0,
        ms: s.durations.reduce(function (a, b) { return a + b; }, 0)
      };
      /* (+24) متبقي الميزانية: العد الحقيقي لحظة النهاية — المؤجّل بلا أي حدث مراجعة
         (لم يُسجّل نجاحاً) ويبقى موعده كما هو في قائمة المستحق */
      if (s.budgeted) {
        var selNow = App.selectToday({ deckId: s.deckId || 'all', source:s.source, ids:s.ids });
        stats.budgeted = true;
        stats.budgetMin = s.budgetMin;
        stats.budgetMs = s.budgetMs;
        stats.plannedMs = s.plannedMs;
        stats.usedMs = Date.now() - s.startedAt;
        stats.remainDue = selNow.due.length;
        stats.remainNew = selNow.freshAllowed.length;
        stats.deferredBudgetDue = s.deferredBudgetDue;
        stats.deferredBudgetFresh = s.deferredBudgetFresh;
      }
      const scope=App.selectToday({deckId:s.deckId||'all',source:s.source,ids:s.ids});
      stats.practice=s.practice;
      stats.scope={deckId:s.deckId||'all',source:s.source,ids:s.ids};
      stats.label=s.deckLabel||App.t('allDecks');
      stats.scoped=!!(s.deckId&&s.deckId!=='all'||s.source&&s.source!=='all'||s.ids);
      stats.unique=new Set(s.queue.slice(0,s.idx).map(c=>c.id)).size;
      stats.ready=scope.due.length+scope.freshAllowed.length;
      stats.deferred=scope.freshDeferred.length;
      stats.forgotten=count-good;
      stats.canUndo=!!(automatic&&s.lastUndo&&!s.lastUndo.pending);
      s.atSummary=!!automatic;
      if(!automatic)App.state.session=null;
      App.study.cancelAllAudio();
      App.switchView('session-end');
      App.render.renderSessionEnd(stats);
      App.studyOptions?.summary(stats);
      if(count)App.studyOptions?.chime('complete');
      if(automatic && s.relearn?.length && !s.budgetUp)App.study._startTimer();
      App.render.renderAll();
      /* الجلسة غيّرت أوقات الاستحقاق — حدّث منبه المراجعة القادم */
      if (!s.practice && App.syncReminders) setTimeout(function () { App.syncReminders(true); }, 400);
    },

    exit: function () {
      /* خروج مبكر: المحروض محفوظ، والجديدة غير المعروضة لم تستهلك شيئاً من الحصة */
      App.study._stopTimer();
      App.state.session = null;
      App.study.cancelAllAudio();
      if (App.render.hideDictation) App.render.hideDictation(); /* المهمة 16: إخفاء لوحة الكتابة إن كانت ظاهرة */
      App.switchView('decks');
      App.studyOptions?.refresh();
      App.syncReminders?.(true);
    }
  };

  /* ---------- boot ---------- */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && App.state.lastView === 'study') App.study.cancelAllAudio();
  });

  /* بذور العرض التجريبي: تُحمَّل ديناميكياً فقط عند ?demo=1 — الإنتاج يبدأ فارغاً 100% */
  function maybeSeedDemo() {
    if (location.search.indexOf('demo=1') < 0) return Promise.resolve();
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = 'js/seed-demo.js';
      s.onload = function () {
        (App.store.seedDemo ? App.store.seedDemo() : Promise.resolve()).then(resolve, resolve);
      };
      s.onerror = function () { console.warn('demo seed failed to load'); resolve(); };
      document.head.appendChild(s);
    });
  }

  // Boot never deletes user decks based on names or vocabulary.
  const perf=window.performance;
  App.timing={};
  function boot() {
    const start=perf?.now?.()||0;
    App.i18n.ready.then(function () {
      /* تطبيق فوري من كاش localStorage قبل فتح قاعدة البيانات — لغة المستخدم تظهر مباشرة بلا وميض عربي */
      var cached = null;
      try { cached = localStorage.getItem('flashki.ui'); } catch (e) {}
      if (cached && App.util.uiLangInfo(cached).code === cached && cached !== 'ar') App.i18n.applyLang(cached);
      return App.db.open();
    })
      .then(function () { return maybeSeedDemo(); })
      .then(function () { return App.store.getSettings(); })
      .then(function (settings) {
        App.state.settings = settings;
        /* شفاء النماذج المتوقفة (حسابات جديدة 2026): 2.5/2.0 ترجع 404 */
        if (settings.model && App.ai.isDeadModel && App.ai.isDeadModel(settings.model)) {
          settings.model = '';
          App.store.saveSettings(settings);
        }
        /* المهمة 10: تحميل سجل النماذج (القائمة + الأدلة + آخر نجاح لكل مهمة) —
           لا يجلب شيئاً من الشبكة هنا؛ التحديث عند تغيّر المفتاح أو يدوياً أو عند اختفاء نموذج */
        if (App.aiModels && App.aiModels.load) return App.aiModels.load();
      })
      .then(function () { return App.store.getProfile(); })
      .then(function (profile) {
        App.state.profile = profile;
        App.state.settings.cefrLevel = profile.cefrLevel || App.state.settings.cefrLevel || 'B1';
      })
      .then(function () {
        /* المهمة 33: reviews لا تُحمَّل عند الإقلاع — كسولة عبر App.store.ensureReviews.
           العدّادات والسلاسل والرسوم تقرأ تجميعات SQL، والدراسة تضمن التحميل قبل البناء. */
        return Promise.all([App.store.getDecks(), App.store.getCards(), Promise.resolve([]), App.store.getNewIntro(), App.store.getMeanings()]);
      })
      .then(function (r) {
        App.timing.loadMs=Math.round((perf?.now?.()||0)-start);
        App.state.decks = r[0];
        App.state.cards = r[1];
        App.state.reviews = r[2];
        App.state.reviewsLoaded = false;
        App.state.newIntro = r[3];
        App.state.meanings = r[4]; /* (+31) مصادر التصنيف (ملفات خارجية/ذكاء اصطناعي/قصص/يدوي) */
      })
      .then(async function () {
        /* الافتراضي الآن الوضع الفاتح — ترحيل لمرة واحدة: من كان لديه داكن محفوظ
           (افتراضي قديم وليس اختياراً واعياً) ينتقل للفاتح، واختياره اللاحق يبقى محفوظاً */
        try {
          if (!localStorage.getItem('flashki_theme_default_v2')) {
            localStorage.setItem('flashki_theme_default_v2', '1');
            /* (+19ب) لا نكتم سمة اختارها المستخدم (موجودة متزامنة في localStorage) */
            var _lt = null;
            try { _lt = localStorage.getItem('flashki.theme'); } catch (_e) {}
            if (_lt !== 'light' && _lt !== 'dark' && _lt !== 'sand' && _lt !== 'stone' && _lt !== 'sage') {
              App.state.settings.theme = 'sand'; /* (+20) الرملي سمة التثبيت الأول الافتراضية */
              App.store.saveSettings(App.state.settings);
            }
          }
        } catch (e) {}
        App.handlers.applyTheme();
        App.i18n.applyLang(App.state.settings.lang || 'ar');
        if (App.state.settings.aiCount) App.state.aiOptions.count = App.state.settings.aiCount;
        if (App.state.settings.aiInputType) App.state.aiInputType = App.state.settings.aiInputType; /* المهمة 14 */
        App.render.renderAll(true);
        App.handlers.init();
        App.vault?.boot();
        App.tts.loadVoices();
        if (App.precache) App.precache.boot(); /* التوليد المسبق للأصوات — يبدأ بعد مهلة قصيرة في الخلفية */
        if (App.precache && App.precache.bindUi) App.precache.bindUi(); /* نقرة سطر الحالة = استئناف (المهمة 12) */

        /* استعادة القصة المحفوظة إن وجدت */
        try {
          var ls = localStorage.getItem('flashki_last_story');
          if (ls) {
            const cached=JSON.parse(ls);
            App.state.lastStory=cached;
            if(cached?.id&&cached.meta?.workSource){
              const stored=await App.store.getStory(cached.id);
              if(stored?.meta?.work){
                const m=stored.meta;
                App.state.lastStory={...cached,story:stored.content,title:stored.title,meta:m,
                  sentences:m.sentences||[],wordTranslations:m.wordTranslations||{},wordDetails:m.wordDetails||{},
                  vocabulary:m.vocabulary||[],phrases:m.phrases||{}};
              }
            }
          }
        } catch (e) {}

        /* آخر 3 قصص مولّدة (القائمة الجانبية في عرض القصص) */
        try {
          var rs = localStorage.getItem('flashki_recent_stories');
          if (rs) App.state.recentStories = JSON.parse(rs); /* احتياط قديم قبل الترحيل */
          try { if (localStorage.getItem('flashki_focus') === '1') App.setFocus(true); } catch (e) {} /* (+18) استعادة التركيز */
          /* (+19) الترحيل الأحادي: القصص من localStorage إلى المكتبة الدائمة — بلا حذف عند الفشل وبلا تضاعف */
          App.store.migrateRecentStories()
            .then(function () { return App.store.recentFromLibrary(); })
            .then(function (recent) {
              if (recent && recent.length) {
                App.state.recentStories = recent;
                if (App.render && App.render.renderRecentStories) App.render.renderRecentStories();
                if (App.render && App.state.lastView === 'home' && App.render.renderHome) App.render.renderHome();
              }
            })
            .catch(function (e) { console.warn('stories migration skipped', e); });
        } catch (e) {}

        /* استعادة الواجهة الأخيرة عند إعادة التحديث */
        var savedView = 'home';
        try {
          var v = localStorage.getItem('flashki_last_view');
          if (v && ['study', 'session-end'].indexOf(v) < 0) savedView = v;
        } catch (e) {}
        App.switchView(savedView);
        setTimeout(()=>App.storyWork?.recover?.(),1200);
        /* ترحيل لقطة WASM القديمة إلى القاعدة الأصلية — بانر على سطح المكتب فقط (migrate-legacy.js) */
        if(App.migrateLegacy)App.migrateLegacy.startupCheck();
        setTimeout(()=>App.studyOptions?.refresh(),1200);
        App.timing.readyMs=Math.round((perf?.now?.()||0)-start);
        App.timing.storage=App.db.backend();
        App.timing.cards=App.state.cards.length;
        console.info('[Flashki] startup',JSON.stringify(App.timing));
        if(window.__TAURI__?.core?.invoke&&!window.FlashkiAndroid){
          window.__TAURI__.core.invoke('startup_metrics',{
            loadMs:App.timing.loadMs,readyMs:App.timing.readyMs,cards:App.timing.cards,
            nativeSql:App.timing.storage==='tauri'
          }).catch(()=>{});
        }
        if((window.__TAURI__?.core?.invoke && !window.FlashkiAndroid) || (window.FlashkiAndroid?.getAppInfo && App.androidHttp?.get)){
          // One non-blocking check per launch, or when connectivity first returns.
          const check=()=>{
            const news=document.getElementById('whatsNew');
            if(news?.open)news.addEventListener('close',()=>App.handlers._internal.checkAppUpdate(true),{once:true});
            else App.handlers._internal.checkAppUpdate(true);
          };
          if(navigator.onLine===false)window.addEventListener('online',check,{once:true});
          else setTimeout(check,650);
        }
        /* مزامنة منبه المراجعة بعد اكتمال تحميل البطاقات */
        if (App.syncReminders) setTimeout(function () { App.syncReminders(true); }, 1500);

        // The previous client did not render release notes. Show them once after upgrading.
        try {
          const key='flashki.whatsNew.1.19.9';
          const box=document.getElementById('whatsNew');
          if (!localStorage.getItem(key) && (window.__TAURI__ || window.FlashkiAndroid)) {
            if (App.state.profile.onboardingCompletedAt && box?.showModal && !document.querySelector('dialog[open]')) {
              box.onkeydown=e=>e.stopPropagation();
              box.showModal();
            }
            localStorage.setItem(key,'1');
          }
        } catch (_) { /* Optional, including when local storage is unavailable. */ }
        /* Onboarding أول مرة فقط */
        if (!App.state.profile.onboardingCompletedAt) {
          setTimeout(function () { App.handlers.openOnboarding(); }, 350);
        }
      })
      .catch(function (e) {
        console.error('boot failed', e);
        var b = document.getElementById('jsErrorBanner');
        if (b) { b.style.display = 'block'; b.textContent = 'Boot error: ' + (e && e.message ? e.message : e); }
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
