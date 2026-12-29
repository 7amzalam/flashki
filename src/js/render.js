/* Flashki — render.js : all view rendering + statistics computations */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;
  var DAY = 86400000;

  function deckById(id) {
    var list = App.state.decks;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function cardsOf(deckId) {
    /* (+31) قسم بأبناء → بطاقات شجرته الفرعية كلها (الملف الأم وأقسامه) */
    if (deckId === 'all') return App.state.cards;
    var sub = App.deckSubtreeIds(deckId);
    return App.state.cards.filter(function (c) { return sub.indexOf(c.deckId) >= 0; });
  }

  /* ---------- (+31) تصنيف المصدر: ملفات خارجية / ذكاء اصطناعي / قصص / يدوي ----------
     مصدر القسم من meanings.source (استيراد apkg/import/colpkg)، وبطاقة التوليد من
     generatedFrom (الذكاء الاصطناعي)، والباقي يدوي. مصدر «القصص» محفوظ للمعنى
     الموسوم story مستقبلاً حتى لا يُخلط مع توليد الذكاء الاصطناعي العام. */
  var SRC_ORDER = ['import', 'ai', 'story', 'manual'];
  function srcCategoryOf(meaningSource) {
    var s = String(meaningSource || '').toLowerCase();
    if (s === 'apkg' || s === 'import' || s === 'colpkg') return 'import';
    if (s === 'story') return 'story';
    if (s === 'ai') return 'ai';
    return 'manual';
  }
  function deckSrcMap() {
    var map = {};
    (App.state.meanings || []).forEach(function (m) {
      if (m.deletedAt) return;
      var cat = srcCategoryOf(m.source);
      if (cat !== 'manual' || map[m.deckId] == null) map[m.deckId] = cat; /* أول مصدر معلوم يفوز */
    });
    return map;
  }
  function cardSourceOf(c, dmap) {
    if (App.library) return App.library.source(c);
    if (c.generatedFrom) return 'ai';
    return (dmap && dmap[c.deckId] != null) ? dmap[c.deckId] : 'manual';
  }

  function dueCardsOf(deckId, now) {
    now = now || Date.now();
    return cardsOf(deckId).filter(function (c) { return c.srs && c.srs.status !== 'new' && c.srs.due <= now; });
  }

  function newCardsOf(deckId) {
    return cardsOf(deckId).filter(function (c) { return !c.srs || c.srs.status === 'new'; });
  }

  function deckLearnedPct(deckId) {
    var ids = new Set(App.deckSubtreeIds ? App.deckSubtreeIds(deckId) : [deckId]);
    var all = App.state.cards.filter(function(c){return !c.deletedAt && ids.has(c.deckId);});
    if (!all.length) return 0;
    var learned = all.filter(function (c) { var state=App.engine?.effectiveSrs ? App.engine.effectiveSrs(c) : c.srs; return state && state.status==='review' && (state.interval ?? state.stability ?? 0)>=21; }).length;
    return Math.round(learned / all.length * 100);
  }

  function accuracyFromReviews(reviews) {
    if (!reviews.length) return null;
    /* المهمة 03: Hard نجاح بصعوبة — يُحتسب في الدقة */
    var good = reviews.filter(function (r) { return r.rating === 'good' || r.rating === 'easy' || r.rating === 'hard'; }).length;
    return Math.round(good / reviews.length * 100);
  }

  /* المهمة 33: شريط تقدم اليوم من الصفوف إن حُمّلت، وإلا من تجميعات SQL (نفس الصيغة) */
  function updateTodayProgressLine(tp) {
    var reviewed, accT, streak;
    if (App.state.reviewsLoaded === 'full') {
      var today0 = new Date(); today0.setHours(0, 0, 0, 0);
      var tRev = (App.state.reviews || []).filter(function (r) { return r.ts >= today0.getTime(); });
      reviewed = tRev.length; accT = accuracyFromReviews(tRev); streak = streakDays();
    } else {
      var a = App.store.lastAggregates();
      if (!a) {
        tp.innerHTML = App.tf('todayProgressLine', { reviewed: U.fmtInt(0), acc: '—', streak: U.fmtInt(0) });
        return; /* الاستدعاء الخارجي يعيد الرسم عند وصول التجميعات */
      }
      reviewed = a.todayCount;
      var total = a.todayAgain + a.todayHard + a.todayGood + a.todayEasy;
      accT = total ? Math.round((a.todayGood + a.todayHard + a.todayEasy) / total * 100) : null;
      streak = streakFromDates(a.activeDates);
    }
    tp.innerHTML = App.tf('todayProgressLine', { reviewed: U.fmtInt(reviewed), acc: accT == null ? '—' : accT + '%', streak: U.fmtInt(streak) });
  }

  function reviewsInDays(days) {
    var from=new Date();from.setHours(0,0,0,0);from.setDate(from.getDate() - days + 1);
    var now=Date.now();
    return (App.state.reviews||[]).filter(function(r){return r.ts>=from.getTime() && r.ts<=now;});
  }

  /* المهمة 33: قبل تحميل المراجعات تُقرأ السلاسل من تجميعات SQL (تواريخ النشاط) */
  function streakFromDates(dates) {
    var set = {};
    (dates || []).forEach(function (k) { set[k] = 1; });
    var streak = 0;
    var cursor = U.todayKey();
    if (!set[cursor]) {
      cursor = U.todayKey(Date.now() - DAY);
      if (!set[cursor]) return 0;
    }
    while (set[cursor]) {
      streak++;
      cursor = U.todayKey(new Date(cursor + 'T12:00:00').getTime() - DAY);
    }
    return streak;
  }
  function aggregatesReady() {
    return App.state.reviewsLoaded !== 'full' && App.store && App.store.lastAggregates();
  }

  function streakDays() {
    if (aggregatesReady()) return streakFromDates(App.store.lastAggregates().activeDates);
    var set = {};
    (App.state.reviews||[]).forEach(function (r) { set[U.todayKey(r.ts)] = 1; });
    var streak = 0;
    var cursor = U.todayKey();
    if (!set[cursor]) {
      cursor = U.todayKey(Date.now() - DAY);
      if (!set[cursor]) return 0;
    }
    while (set[cursor]) {
      streak++;
      cursor = U.todayKey(new Date(cursor + 'T12:00:00').getTime() - DAY);
    }
    return streak;
  }

  function longestStreak() {
    var days = [];
    var set = {};
    if (aggregatesReady()) {
      (App.store.lastAggregates().activeDates || []).forEach(function (k) { if (!set[k]) { set[k] = 1; days.push(k); } });
    } else {
      (App.state.reviews||[]).forEach(function (r) {
        var k = U.todayKey(r.ts);
        if (!set[k]) { set[k] = 1; days.push(k); }
      });
    }
    days.sort();
    var best = 0, run = 0, prev = null;
    days.forEach(function (d) {
      run = (prev && U.dayDiff(prev, d) === 1) ? run + 1 : 1;
      if (run > best) best = run;
      prev = d;
    });
    return best;
  }

  function totalDueAvailable(selection) {
    /* المهمة 03: من المصدر الموحد App.selectToday — نفس حساب الجلسة والشريط والأقسام */
    var sel = selection || App.selectToday();
    return { due: sel.due.length, fresh: sel.freshAllowed.length, deferred: sel.freshDeferred.length };
  }

  /* ---------- HOME ---------- */
  function renderHome(selection) {
    var now = Date.now();
    const selHome=selection?.due?selection:App.selectToday({});
    App.learn?.todayStrip(selHome);
    var avail = totalDueAvailable(selHome);
    var dueTotal = avail.due + avail.fresh;
    var heroEl = U.getEl('dueHeroCount');
    if (heroEl) heroEl.textContent = U.fmtInt(dueTotal);
    /* ترحيب شخصي — {name} من الملف الشخصي، والنص من ملف لغة الواجهة */
    var welcomeEl = U.getEl('homeWelcome');
    if (welcomeEl) {
      var nm = ((App.state.profile || {}).name || '').trim();
      welcomeEl.textContent = nm ? App.tf('welcomeName', { name: nm }) : App.t('welcomeAnon');
    }
    /* (+18) عدادات «اليوم» بتسميات المهمة 03 — من selectToday مصدر واحد */

    var statEls = U.qsa('.view[data-view="home"] .stat .stat-value');
    var vals = [U.fmtInt(selHome.due.length), U.fmtInt(selHome.freshAllowed.length), U.fmtInt(selHome.freshDeferred.length), U.fmtInt(App.state.cards.length)];
    statEls.forEach(function (el, i) { el.textContent = vals[i] || '0'; });
    var trend = U.qsa('.view[data-view="home"] .stat .stat-trend');
    trend.forEach(function (el) { el.style.display = 'none'; });
    /* شارة المستحق على زر «اليوم» في الشريطين */
    ['navDueBadge', 'navDueBadgeM'].forEach(function (bid) {
      var bd = U.getEl(bid);
      if (bd) { bd.textContent = U.fmtInt(selHome.due.length); bd.style.display = selHome.due.length ? '' : 'none'; }
    });
    /* شريط التقدم المصغر (مدمج من الإحصائيات) + رابط التقدم الكامل */
    var tp = U.getEl('todayProgressLine');
    if (tp) updateTodayProgressLine(tp);
    /* المهمة 33: التجميعات تصل غير متزامنة — تعيد رسم الشريط والسلسلة من SQL */
    App.store.statsAggregates().then(function () {
      var tp2 = U.getEl('todayProgressLine');
      if (tp2) updateTodayProgressLine(tp2);
    }).catch(function () {});
    /* متابعة آخر قصة — نفس آلية قائمة القصص الأخيرة (data-action) فتعمل بلا كود جديد */
    var tls = U.getEl('todayLastStory');
    if (tls) {
      var rsList = App.state.recentStories || [];
      if (!rsList.length) { tls.style.display = 'none'; tls.innerHTML = ''; }
      else {
        var st = rsList.find(function(x){return x.id===App.state.lastStory?.id;}) || rsList[0];
        var wc = (st.story || '').split(/\s+/).filter(Boolean).length;
        tls.style.display = '';
        tls.innerHTML = '<div class="tls-head"><span class="tls-label">' + U.esc(App.t('todayLastStory')) + '</span>' +
          '<button type="button" class="btn-ghost btn-sm" data-view="stories" data-i18n-ignore>' + U.esc(App.t('navRead')) + '</button></div>' +
          '<div class="recent-story-item" data-action="open-recent-story" data-id="' + U.esc(st.id) + '">' +
          '<div class="recent-story-main"><div class="recent-story-title" dir="auto">' + U.esc(st.title || App.t('storiesEmptyTitle')) + '</div>' +
          '<div class="recent-story-meta">' + U.fmtInt(wc) + ' ' + App.t('wordsUnit') +
          (st.createdAt ? ' · ' + fmtRecentDate(st.createdAt) : '') + '</div>' + (App.polish?.bar(st)||'') + '</div></div>';
      }
    }

    var html = '';
    var roots=new Set(App.state.decks.map(function(d){return d.id;}));
    var homeParents=new Set(App.state.decks.map(function(d){return d.parentId;}));
    App.state.decks.filter(function(d){return !roots.has(d.parentId);}).slice(0,6).forEach(function (d) {
      var selD = App.selectToday({ deckId: d.id });
      var total = selD.deckTotal;
      var due = selD.due.length + selD.freshAllowed.length;
      var deferred = selD.freshDeferred.length;
      var pct = deckLearnedPct(d.id);
      var meta = '<span>' + U.fmtInt(total) + ' ' + App.t('cardUnit') + '</span><span>·</span>';
      meta += due > 0
        ? '<span class="deck-due">' + U.fmtInt(due) + ' ' + App.t('dueCountNow') + '</span>'
        : '<span class="fk-complete">' + (deferred ? App.t('deferredNew') : total ? App.t('complete') : '—') + '</span>';
      if (due>0 && deferred > 0) meta += '<span>·</span><span>' + U.fmtInt(deferred) + ' ' + App.t('deferredNew') + '</span>';
      html += '<article class="deck-card" style="--accent:' + (d.color || '#8b5cf6') + '" data-deck="' + d.id + '" '+(homeParents.has(d.id)?'data-open-group':'data-open-session')+'>' +
        '<div class="deck-head"><div class="deck-ring">' + U.ringSvg(pct, d.color || '#8b5cf6') + '</div>' +
        '<button class="picker-edit-btn" data-action="edit-deck" data-id="' + d.id + '" title="' + App.t('editDeckTitle') + '"><svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button></div>' +
        '<div class="deck-title">' + (d.icon ? d.icon + ' ' : '') + U.esc(d.name) + '</div>' +
        '<div class="deck-meta">' + meta + '</div>' +
        '<div class="deck-progress"><div class="deck-progress-bar" style="width:' + pct + '%;background:' + (d.color || '#8b5cf6') + '"></div></div>' +
        '</article>';
    });
    /* حالة فارغة أنيقة — زر بارز لإنشاء أول قسم */
    if (!App.state.decks.length) {
      html = '<div class="empty-state"><div class="empty-icon">🗂️</div>' +
        '<div class="empty-title">' + App.t('noCardsYet') + '</div>' +
        '<div class="empty-sub">' + App.t('homeEmptySub') + '</div>' +
        '<button class="btn-primary" data-action="new-deck"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>' + App.t('ctaFirstDeck') + '</span></button></div>';
    }
    U.getEl('homeDecks').innerHTML = html;
  }

  /* ---------- DECKS ---------- */
  function reviewsOfSubtree(deckId) {
    var sub = App.deckSubtreeIds(deckId);
    return (App.state.reviews||[]).filter(function (r) { return sub.indexOf(r.deckId) >= 0; });
  }
  /* (+32) حالة طيّ أقسام الملف الأم: معرّف القسم → موسّع؟ يبقى عبر إعادة الرسم */
  var kidsExpanded = {};
  function toggleDeckKids(deckId) {
    kidsExpanded[deckId] = !kidsExpanded[deckId];
    renderDecks();
  }
  function deckStatsHtml(d, selD) {
    var ready = selD.due.length + selD.freshAllowed.length;
    var dueColor = ready > 0 ? 'color:' + (d.color || '#a78bfa') : 'color:#6ee7b7';
    return '<div class="picker-stats">' +
      '<div class="picker-stat"><div class="picker-stat-val">' + U.fmtInt(selD.deckTotal) + '</div><div class="picker-stat-lbl">' + App.t('cardUnit') + '</div></div>' +
      '<div class="picker-stat"><div class="picker-stat-val" style="' + dueColor + '">' + U.fmtInt(selD.due.length) + '</div><div class="picker-stat-lbl">' + App.t('dueCountNow') + '</div></div>' +
      '<div class="picker-stat"><div class="picker-stat-val" style="' + dueColor + '">' + U.fmtInt(selD.freshAllowed.length) + '</div><div class="picker-stat-lbl">' + App.t('freshAllowed') + '</div></div>' +
      '<div class="picker-stat"><div class="picker-stat-val" style="color:var(--text-3)">' + U.fmtInt(selD.freshDeferred.length) + '</div><div class="picker-stat-lbl">' + App.t('deferredNew') + '</div></div>' +
      '<div class="picker-stat"><div class="picker-stat-val">' + (selD.acc == null ? '—' : selD.acc + '%') + '</div><div class="picker-stat-lbl">' + App.t('accuracy') + '</div></div>' +
      '</div>';
  }
  function renderDecks() {
    if(App.library) return App.library.render();
    /* المهمة 33: دقة الأقسام من سجل المراجعات — يُحمل بالخلفية ثم يُعاد الرسم */
    if (App.state.reviewsLoaded !== 'full') {
      App.store.ensureReviews().then(function () {
        if (App.state.lastView === 'decks') renderDecks();
      }).catch(function () {});
    }
    var avail = totalDueAvailable();
    var ready = avail.due + avail.fresh; /* المستحق الآن + الجديد المسموح = المتاح */
    var decksWitDue = {};
    App.state.decks.forEach(function (d) {
      var selD = App.selectToday({ deckId: d.id });
      if (selD.due.length + selD.freshAllowed.length > 0) decksWitDue[d.id] = 1;
    });
    /* (+24) حالة زر جلسة الميزانية الزمنية */
    var chip = U.getEl('budgetChip');
    if (chip) chip.classList.toggle('on', !!App.state.budgetSessionOn);

    var readyEl = U.getEl('todayReady'), decksEl = U.getEl('todayDecks');
    if (readyEl) readyEl.textContent = U.fmtInt(ready);
    if (decksEl) decksEl.textContent = U.fmtInt(Object.keys(decksWitDue).length);

    /* (+31) بناء الشجرة: الملف الأم (بلا parentId) تحته أقسامه — ورقائق تصنيف المصدر */
    var dmap = deckSrcMap();
    var srcSel = App.state.deckSrcFilter || 'all';
    var srcEl = U.getEl('deckSrcFilters');
    if (srcEl) {
      var sChips = chipHtml(App.t('allDecksShort'), 'all', srcSel === 'all', 'dsrc');
      SRC_ORDER.forEach(function (s) { sChips += chipHtml(App.t('src_' + s), s, srcSel === s, 'dsrc'); });
      srcEl.innerHTML = sChips;
    }
    var matchDecks = null;
    if (srcSel !== 'all') {
      matchDecks = {};
      App.state.cards.forEach(function (c) {
        if (!c.deletedAt && cardSourceOf(c, dmap) === srcSel) matchDecks[c.deckId] = 1;
      });
    }
    function deckPasses(d) {
      if (!matchDecks) return true;
      var sub = App.deckSubtreeIds(d.id);
      for (var i = 0; i < sub.length; i++) if (matchDecks[sub[i]]) return true;
      return false;
    }
    var kids = {}, roots = [];
    App.state.decks.forEach(function (d) {
      if (d.deletedAt) return;
      var pd = d.parentId ? deckById(d.parentId) : null;
      if (pd && !pd.deletedAt) (kids[d.parentId] || (kids[d.parentId] = [])).push(d);
      else roots.push(d);
    });

    /* صف قسم فرعي داخل بطاقة الملف الأم: النقر يبدأ جلسة القسم وحده، والقلم للتعديل */
    function childRowHtml(cd) {
      var s = App.selectToday({ deckId: cd.id });
      var readyC = s.due.length + s.freshAllowed.length;
      return '<div class="deck-kid" data-deck="' + cd.id + '" data-open-session style="--accent:' + (cd.color || '#8b5cf6') + '">' +
        '<div class="deck-kid-info"><div class="deck-kid-name">' + (cd.icon ? cd.icon + ' ' : '') + U.esc(cd.name) + '</div>' +
        '<div class="deck-kid-sub">' + U.fmtInt(s.deckTotal) + ' ' + App.t('cardUnit') +
        (readyC > 0 ? ' · <b style="color:' + (cd.color || '#a78bfa') + '">' + U.fmtInt(readyC) + ' ' + App.t('readyNowShort') + '</b>' : '') + '</div></div>' +
        '<button class="deck-kid-manage" data-action="manage-deck-cards" data-id="' + cd.id + '" title="' + App.t('editDeckWords') + '">' +
        '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>' +
        '</div>';
    }

    /* (+32) أقسام الملف الأم: قائمة قابلة للطي — 41 جزيرة لا تبني برجاً يدفع بقية
       الأقسام خارج الشاشة. المطوي يعرض أول 5 مع زر «+N المزيد»، والموسّع شبكة بعمودين
       داخل حد أقصى يتمرر داخلياً. الحالة تُحفظ عبر إعادة الرسم */
    var KIDS_PREVIEW = 5;
    function kidsBlockHtml(d, children) {
      var expanded = !!kidsExpanded[d.id];
      var shown = expanded ? children : children.slice(0, KIDS_PREVIEW);
      var html = '<div class="deck-kids-head">' +
        '<span class="deck-kids-count">🗂 ' + App.tf('deckKidsCount', { n: children.length }) + '</span>' +
        (expanded && children.length > KIDS_PREVIEW
          ? '<button class="deck-kids-toggle" data-action="toggle-kids" data-id="' + d.id + '">' + App.t('deckKidsCollapse') + '</button>'
          : '') +
        '</div>';
      html += '<div class="deck-kids' + (expanded ? ' expanded' : '') + '">' + shown.map(childRowHtml).join('') + '</div>';
      if (!expanded && children.length > KIDS_PREVIEW) {
        html += '<button type="button" class="deck-kids-more" data-action="toggle-kids" data-id="' + d.id + '">' +
          '<span>＋ ' + App.tf('deckKidsMore', { n: children.length - KIDS_PREVIEW }) + '</span></button>';
      }
      return html;
    }

    var html = '';
    /* حالة فارغة: لا توجد أقسام بعد */
    if (!roots.length) {
      html += '<div class="empty-state"><div class="empty-icon">📭</div>' +
        '<div class="empty-title">' + App.t('noDecksYet') + '</div>' +
        '<div class="empty-sub">' + App.t('newDeckBtnSub') + '</div></div>';
    }
    roots.forEach(function (d) {
      if (!deckPasses(d)) return;
      var selD = App.selectToday({ deckId: d.id });
      selD.acc = accuracyFromReviews(reviewsOfSubtree(d.id));
      var pct = deckLearnedPct(d.id);
      var children = (kids[d.id] || []).filter(deckPasses);
      /* (+32) بطاقة الملف الأم (فيها أقسام): النقر يفتح نافذة اختيار طريقة التعلم
         (كل الأقسام عشوائياً أم قسماً قسماً) بدل بدء الجلسة مباشرة */
      html += '<article class="picker-card' + (children.length ? ' deck-group' : '') + '" style="--accent:' + (d.color || '#8b5cf6') + '" data-deck="' + d.id + '"' + (children.length ? ' data-open-group' : ' data-open-session') + '>' +
        '<div class="picker-head"><div><div class="picker-title">' + (d.icon ? d.icon + ' ' : '') + U.esc(d.name) + '</div><div class="picker-sub">' + U.esc(d.desc || '') + '</div></div>' +
        '<div class="picker-head-actions"><button class="picker-edit-btn" data-action="edit-deck" data-id="' + d.id + '" title="' + App.t('editDeckTitle') + '"><svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>' +
        '<div class="deck-ring" style="--accent:' + (d.color || '#8b5cf6') + '">' + U.ringSvg(pct, d.color || '#8b5cf6') + '</div></div></div>' +
        deckStatsHtml(d, selD);
      if (children.length) {
        html += '<div class="deck-group-hint">' + App.t('deckGroupHint') + '</div>' + kidsBlockHtml(d, children);
      } else {
        html += '<div class="picker-footer">' +
          '<button type="button" class="picker-manage-btn" data-action="manage-deck-cards" data-id="' + d.id + '" title="' + App.t('deckWordsTitle') + '">' +
          '<svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>' +
          '<span>' + App.t('editDeckWords') + ' (' + U.fmtInt(selD.deckTotal) + ')</span>' +
          '</button>' +
          '</div>';
      }
      html += '</article>';
    });
    html += '<button class="picker-card picker-new" data-action="new-deck"><div class="picker-new-icon"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></div><div>' + App.t('newDeck') + '</div><div style="font-size:11.5px;color:var(--text-3);font-weight:400">' + App.t('newDeckBtnSub') + '</div></button>';
    U.getEl('deckPicker').innerHTML = html;
  }

  /* ---------- BROWSE ---------- */
  function cefrBadge(level) {
    if (!level) return '';
    return '<span class="cefr-badge cefr-' + U.esc(level) + '">' + U.esc(level) + '</span>';
  }

  function cardFaceHtml(card, side) {
    const target = (side === 'front') !== (card.direction === 'n2t');
    const lang = (side === 'front' ? card.promptLang : card.answerLang) || (target ? card.lang : '');
    return App.germanColors.html(card[side], lang, {headword:true, tags:card.tags});
  }

  function browseItemHtml(c) {
    var d = deckById(c.deckId);
    var hasAudio = !!(c.audioFront || c.audioBack);
    return '<div class="browse-item">' +
      (c.imagePath ? '<img class="browse-thumb" data-img-path="' + U.esc(c.imagePath) + '" alt="" />' : '') +
      '<button class="browse-tts" data-tts="' + U.esc(c.front) + '" data-tts-side="front"><svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></button>' +
      '<div class="browse-q" data-action="edit-card" data-id="' + U.esc(c.id) + '"><div class="browse-q-front">' + cardFaceHtml(c, 'front') + '</div><div class="browse-q-back">' + cardFaceHtml(c, 'back') + '</div></div>' +
      (hasAudio ? '<span class="browse-audio-badge"><svg viewBox="0 0 24 24"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8"/></svg> ' + App.t('yourRec') + '</span>' : '') +
      cefrBadge(c.cefr) +
      (d ? '<span class="browse-tag" style="border-color:' + (d.color || 'var(--border)') + '55">' + U.esc(d.name) + '</span>' : '') +
      '<div class="browse-actions"><button title="' + App.t('edit') + '" data-action="edit-card" data-id="' + U.esc(c.id) + '"><svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>' +
      '<button class="del" title="' + App.t('delete') + '" data-action="del-card" data-id="' + U.esc(c.id) + '"><svg viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></div>';
  }

  function chipHtml(label, value, active, scope) {
    return '<button class="filter-chip' + (active ? ' active' : '') + '" data-action="filter-' + U.esc(scope) + '" data-val="' + U.esc(value) + '">' + U.esc(label) + '</button>';
  }

  function deckDropdownHtml(selectedVal, scope, allLabel) {
    var decks = (App.state && App.state.decks) || [];
    var cards = (App.state && App.state.cards) || [];
    var counts = {};
    cards.forEach(function (c) { counts[c.deckId] = (counts[c.deckId] || 0) + 1; });
    var byId = {}, kids = {};
    decks.forEach(function (d) { byId[d.id] = d; });
    decks.forEach(function (d) {
      if (d.parentId && byId[d.parentId]) {
        (kids[d.parentId] || (kids[d.parentId] = [])).push(d);
      }
    });
    function treeCount(id) {
      var sum = counts[id] || 0;
      (kids[id] || []).forEach(function (k) { sum += treeCount(k.id); });
      return sum;
    }
    var opts = '<option value="all"' + (selectedVal === 'all' ? ' selected' : '') + '>' + U.esc(allLabel) + ' (' + U.fmtInt(cards.length) + ')</option>';
    function addBranch(d, depth) {
      var prefix = depth > 0 ? '　'.repeat(Math.min(depth-1,8))+'↳ ' : '';
      opts += '<option value="' + U.esc(d.id) + '"' + (selectedVal === d.id ? ' selected' : '') + '>' +
        prefix + U.esc(d.name) + ' (' + U.fmtInt(treeCount(d.id)) + ')</option>';
      (kids[d.id] || []).forEach(function (k) { addBranch(k, depth + 1); });
    }
    decks.forEach(function (d) {
      if (!d.parentId || !byId[d.parentId]) addBranch(d, 0);
    });
    return '<select class="deck-filter-select" data-action="filter-' + scope + '-select" aria-label="' + U.esc(allLabel) + '">' + opts + '</select>';
  }

  function renderBrowse(page = App.state.browsePage || 0) {
    var trashBtn = U.getEl('trashToggle');
    if (App.state.showTrash) {
      if (trashBtn) trashBtn.textContent = App.t('backToBrowse');
      renderTrash();
      return;
    }
    if (trashBtn) trashBtn.textContent = App.t('trash');
    var f = App.state.browseFilter;
    var renameBtn = U.getEl('renameDeckBtn');
    if (renameBtn) renameBtn.style.display = (f && f !== 'all' && !App.state.showTrash) ? '' : 'none';
    /* (+31) رقائق تصنيف المصدر فقط (الكل/ملفات خارجية/ذكاء اصطناعي/قصص/يدوي) + قائمة منسدلة للأقسام */
    var dmap = deckSrcMap();
    var srcSel = App.state.browseSrcFilter || 'all';
    var chips = chipHtml(App.t('allDecksShort'), 'all', srcSel === 'all', 'src');
    SRC_ORDER.forEach(function (s) { chips += chipHtml(App.t('src_' + s), s, srcSel === s, 'src'); });
    chips += '<span class="filter-sep" aria-hidden="true"></span>';
    chips += deckDropdownHtml(f || 'all', 'browse', App.t('allDecksShort'));
    U.getEl('browseFilters').innerHTML = chips;

    var browseSub = (f && f !== 'all' && App.deckSubtreeIds) ? App.deckSubtreeIds(f) : null;
    var list = (f === 'all' || !f) ? App.state.cards : App.state.cards.filter(function (c) {
      return browseSub ? browseSub.indexOf(c.deckId) >= 0 : c.deckId === f;
    });
    if (srcSel !== 'all') list = list.filter(function (c) { return cardSourceOf(c, dmap) === srcSel; });
    const range = pageRange(list.length, page);
    App.state.browsePage = range.index;
    var html = list.slice(range.start, range.end).map(browseItemHtml).join('');
    if (!list.length) html = '<div class="empty-state"><div class="empty-icon">🗂️</div><div class="empty-title">' + App.t('noCardsYet') + '</div><div class="empty-sub">' + App.t('homeEmptySub') + '</div><button class="btn-primary" data-action="new-deck"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>' + App.t('ctaFirstDeck') + '</span></button></div>';
    const host = U.getEl('browseList');
    host.innerHTML = html;
    pageControls(host, range, renderBrowse);
    loadThumbs(host);
  }

  // Observe only the current page; release detached images on the next render.
  const thumbObservers = new WeakMap();
  function loadThumbs(host) {
    if (!host) return;
    thumbObservers.get(host)?.disconnect();
    const images = host.querySelectorAll('img[data-img-path]');
    function load(img) {
      if (!img.isConnected) return;
      App.handlers.imagePathToSrc(img.dataset.imgPath).then(src => {
        if (src && img.isConnected) img.src = src;
      });
    }
    if (typeof IntersectionObserver !== 'function') { images.forEach(load); return; }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        load(entry.target);
      }
    }, {rootMargin:'160px'});
    thumbObservers.set(host, observer);
    images.forEach(image => observer.observe(image));
  }

  /* ---------- TRASH (السلة) ---------- */
  function renderTrash() {
    var decks = App.state.trashDecks || [], cards = App.state.trashCards || [];
    U.getEl('browseFilters').innerHTML = '';
    var html = '<div class="trash-note">' + App.t('trashView') + '</div>';
    if (!decks.length && !cards.length) html += '<div class="empty-note">' + App.t('trashEmpty') + '</div>';
    decks.forEach(function (d) {
      html += '<div class="browse-item trash-item"><div class="browse-q"><div class="browse-q-front">📁 ' + U.esc(d.name) + '</div><div class="browse-q-back">' + U.esc(d.desc || '') + '</div></div>' +
        '<div class="browse-actions"><button class="ok" data-action="restore-deck" data-id="' + d.id + '">↩ ' + App.t('restore') + '</button>' +
        '<button class="del" data-action="purge-deck" data-id="' + d.id + '">' + App.t('deleteForever') + '</button></div></div>';
    });
    cards.forEach(function (c) {
      var d = deckById(c.deckId);
      html += '<div class="browse-item trash-item"><div class="browse-q"><div class="browse-q-front">' + U.esc(c.front) + '</div><div class="browse-q-back">' + U.esc(c.back) + '</div></div>' +
        (d ? '<span class="browse-tag" style="border-color:' + (d.color || 'var(--border)') + '55">' + U.esc(d.name) + '</span>' : '') +
        '<div class="browse-actions"><button class="ok" data-action="restore-card" data-id="' + c.id + '">↩ ' + App.t('restore') + '</button>' +
        '<button class="del" data-action="purge-card" data-id="' + c.id + '">' + App.t('deleteForever') + '</button></div></div>';
    });
    U.getEl('browseList').innerHTML = html;
  }

  /* ---------- SEARCH ---------- */
  function highlight(text, q) {
    var safe = U.esc(text);
    if (!q) return safe;
    try {
      var re = new RegExp('(' + U.escRe(U.esc(q)) + ')', 'gi');
      return safe.replace(re, '<mark>$1</mark>');
    } catch (e) { return safe; }
  }

  const pageSize=72;
  function pageRange(n,page){
    const count=Math.ceil(n/pageSize);
    const index=Math.max(0,Math.min(count-1,Number(page)||0));
    return {start:index*pageSize,end:(index+1)*pageSize,count,index};
  }
  function pageControls(host,page,change){
    if(page.count<2)return;
    const controls=document.createElement('nav'),ar=App.state.lang==='ar';
    controls.className='page-controls';
    function button(text,step,key){
      const b=document.createElement('button');b.type='button';b.className='btn-ghost';
      b.textContent=text;b.setAttribute(key,'');b.disabled=page.index+step<0||page.index+step>=page.count;
      b.onclick=()=>{change(page.index+step);host.scrollTop=0;host.firstElementChild?.scrollIntoView({block:'nearest'});};
      return b;
    }
    const info=document.createElement('bdi');info.textContent=(page.index+1)+' / '+page.count;
    controls.append(button(ar?'السابق':'Previous',-1,'data-page-prev'),info,button(ar?'التالي':'Next',1,'data-page-next'));
    host.append(controls);
  }
  let searchGeneration=0;
  function renderSearch(page) {
    const generation=++searchGeneration;
    var q = (App.state.searchQuery || '').trim();
    var f = App.state.searchFilter;
    U.getEl('searchFilters').innerHTML = deckDropdownHtml(f || 'all', 'search', App.t('allDecksShort'));

    var searchSub = (f && f !== 'all' && App.deckSubtreeIds) ? App.deckSubtreeIds(f) : null;
    /* المهمة 34: الترشيح والترقيم في SQLite (LIMIT/OFFSET/WHERE) — المحرك يرشّح
       آلاف البطاقات والواجهة ترسم صفحة واحدة فقط. فشل الاستعلام يعيد المسار القديم. */
    if (App.db && App.db.browsePage) {
      var deckIds = (f === 'all' || !f) ? null : (searchSub || [f]);
      var page0 = Math.max(0, Number(page) || 0);
      App.db.browsePage({ deckIds: deckIds, query: q, page: page0, pageSize: pageSize })
        .then(function (res) {
          if(generation!==searchGeneration)return;
          var countEl = U.getEl('searchCount');
          if (countEl) countEl.textContent = U.fmtInt(res.total);
          var range = { index: page0, count: Math.max(1, Math.ceil(res.total / pageSize)) };
          var html = res.rows.map(function (c) {
            var d = deckById(c.deckId);
            return '<div class="browse-item">' +
              '<button class="browse-tts" data-tts="' + U.esc(c.front) + '" data-tts-side="front"><svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></button>' +
              '<div class="browse-q" data-action="edit-card" data-id="' + U.esc(c.id) + '"><div class="browse-q-front">' + highlight(c.front, q) + '</div><div class="browse-q-back">' + highlight(c.back, q) + '</div></div>' +
              cefrBadge(c.cefr) +
              (d ? '<span class="browse-tag">' + U.esc(d.name) + '</span>' : '') + '</div>';
          }).join('');
          if (!res.total) {
            html = '<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-title">' +
              (q ? App.t('noResults') : App.t('noCardsYet')) + '</div>' +
              (q ? '' : '<div class="empty-sub">' + App.t('homeEmptySub') + '</div>') + '</div>';
          }
          U.getEl('searchList').innerHTML = html;
          pageControls(U.getEl('searchList'), range, renderSearch);
        })
        .catch(function (e) { if(generation!==searchGeneration)return; console.warn('search SQL failed — JS fallback', e); renderSearchJs(page); });
      return;
    }
    renderSearchJs(page);
  }

  /* المسار الاحتياطي (الكود السابق حرفياً) — فلترة JS فوق App.state.cards */
  function renderSearchJs(page) {
    var q = (App.state.searchQuery || '').trim();
    var f = App.state.searchFilter;
    var searchSub = (f && f !== 'all' && App.deckSubtreeIds) ? App.deckSubtreeIds(f) : null;
    var pool = (f === 'all' || !f) ? App.state.cards : App.state.cards.filter(function (c) {
      return searchSub ? searchSub.indexOf(c.deckId) >= 0 : c.deckId === f;
    });
    pool=pool.filter(c=>!c.deletedAt);
    const fold=x=>String(x||'').normalize('NFC').toLowerCase().replace(/ß/g,'ss');
    var results = pool;
    if(q){
      const needle=fold(q);
      results=pool.filter(c=>[c.front,c.back,(c.tags||[]).join(' ')].some(v=>fold(v).includes(needle)));
    }
    var countEl = U.getEl('searchCount');
    if (countEl) countEl.textContent = U.fmtInt(results.length);
    const range=pageRange(results.length,page);
    var html = results.slice(range.start,range.end).map(function (c) {
      var d = deckById(c.deckId);
      return '<div class="browse-item">' +
        '<button class="browse-tts" data-tts="' + U.esc(c.front) + '" data-tts-side="front"><svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></button>' +
        '<div class="browse-q" data-action="edit-card" data-id="' + U.esc(c.id) + '"><div class="browse-q-front">' + highlight(c.front, q) + '</div><div class="browse-q-back">' + highlight(c.back, q) + '</div></div>' +
        cefrBadge(c.cefr) +
        (d ? '<span class="browse-tag">' + U.esc(d.name) + '</span>' : '') + '</div>';
    }).join('');
    if (!results.length) {
      html = '<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-title">' +
        (q ? App.t('noResults') : App.t('noCardsYet')) + '</div>' +
        (q ? '' : '<div class="empty-sub">' + App.t('homeEmptySub') + '</div>') + '</div>';
    }
    U.getEl('searchList').innerHTML = html;
    pageControls(U.getEl('searchList'),range,renderSearch);
  }

  /* ---------- STATS ---------- */
  function renderStats(rangeOnly) {
    if (U.getEl('stats-panel-overview')?.hidden) return;
    if (!rangeOnly) {
      const libraryStats = () => { renderDeckStats(); App.polish?.stats(); };
      if (App.engine.name()==='fsrs' && App.state.reviewsLoaded!=='full') {
        U.getEl('statsCardsSummary').textContent = '';
        U.getEl('deckStatsList').textContent = '';
        U.getEl('rxForecast').hidden = true;
        App.store.ensureReviews().then(() => {
          if (App.state.lastView==='stats' && !U.getEl('stats-panel-overview')?.hidden) libraryStats();
        }).catch(() => { U.getEl('statsCardsSummary').textContent = App.t('statsUnavailable'); });
      } else libraryStats();
    }
    if (App.state.reviewsLoaded !== 'full') {
      App.store.statsAggregates().then(function (a) {
        if (App.state.lastView !== 'stats' || U.getEl('stats-panel-overview')?.hidden) return;
        if (App.state.reviewsLoaded === 'full') { renderStats(true); return; }
        if (!a.totalReviews) {
          U.getEl('statsOverview').innerHTML = '<div class="empty-state"><div class="empty-icon">📊</div>' +
            '<div class="empty-title">' + App.t('statsEmpty') + '</div>' +
            '<div class="empty-sub">' + App.t('newDeckBtnSub') + '</div></div>';
          U.getEl('barChart').innerHTML = '';
          U.getEl('heatmap').innerHTML = '';
          return;
        }
        var agg = { counts: a.dailyCounts, ratings: a.dailyRatings };
        var period=App.state.chartRange||30;
        var rangeLabel=period===365?App.t('chartYear'):App.t('chart'+period);
        var win = aggregateWindow(a, period);
        var acc = win.n ? Math.round(win.good / win.n * 100) : null;
        var totalMinutes=Math.round(win.ms/60000), h=Math.floor(totalMinutes/60), m=totalMinutes%60;
        var timeStr = h > 0 ? h + ' ' + App.t('hoursShort') + ' ' + m + App.t('minutesShort') : m + ' ' + App.t('minutesShort');
        var cards2 = [
          [App.t('statReviewed'), U.fmtInt(win.n), '', rangeLabel],
          [App.t('statAccuracy'), acc == null ? '—' : acc + '%', '', rangeLabel],
          [App.t('statLongest'), U.fmtInt(streakFromDates(a.activeDates)) + (App.state.lang==='ar'?'':' '+App.t('days')), '', App.t('currentPrefix') + streakDays() + (App.state.lang==='ar'?'':' '+App.t('days'))],
          [App.t('statTime'), timeStr, '', rangeLabel]
        ];
        U.getEl('statsOverview').innerHTML = cards2.map(function (c) {
          return '<div class="stats-overview-card"><div class="lbl">' + c[0] + '</div><div class="val" style="' + c[2] + '">' + c[1] + '</div><div class="sub">' + c[3] + '</div></div>';
        }).join('');
        renderBarChart(agg);
        renderHeatmap(agg);
      }).catch(function (e) { console.warn('stats aggregates failed', e); });
      return;
    }
    /* لا مراجعات بعد → حالة فارغة نظيفة بدل أصفار متناثرة */
    if (!App.state.reviews.length) {
      U.getEl('statsOverview').innerHTML = '<div class="empty-state"><div class="empty-icon">📊</div>' +
        '<div class="empty-title">' + App.t('statsEmpty') + '</div>' +
        '<div class="empty-sub">' + App.t('newDeckBtnSub') + '</div></div>';
      U.getEl('barChart').innerHTML = '';
      U.getEl('heatmap').innerHTML = '';
      return;
    }
    var period=App.state.chartRange||30;
    var rangeLabel=period===365?App.t('chartYear'):App.t('chart'+period);
    const first = new Date();
    first.setDate(first.getDate() - (period - 1));
    const from = U.todayKey(+first);
    var r30 = App.state.reviews.filter(r => (r.localDate || U.todayKey(r.ts)) >= from);
    var acc = accuracyFromReviews(r30);
    var ms30 = r30.reduce(function (s, r) { return s + (r.durationMs || 0); }, 0);
    var totalMinutes=Math.round(ms30/60000), h=Math.floor(totalMinutes/60), m=totalMinutes%60;
    var timeStr = h > 0 ? h + ' ' + App.t('hoursShort') + ' ' + m + App.t('minutesShort') : m + ' ' + App.t('minutesShort');
    var cards = [
      [App.t('statReviewed'), U.fmtInt(r30.length), '', rangeLabel],
      [App.t('statAccuracy'), acc == null ? '—' : acc + '%', '', rangeLabel],
      [App.t('statLongest'), U.fmtInt(longestStreak()) + (App.state.lang==='ar'?'':' '+App.t('days')), '', App.t('currentPrefix') + streakDays() + (App.state.lang==='ar'?'':' '+App.t('days'))],
      [App.t('statTime'), timeStr, '', rangeLabel]
    ];
    U.getEl('statsOverview').innerHTML = cards.map(function (c) {
      return '<div class="stats-overview-card"><div class="lbl">' + c[0] + '</div><div class="val" style="' + c[2] + '">' + c[1] + '</div><div class="sub">' + c[3] + '</div></div>';
    }).join('');

    renderBarChart();
    renderHeatmap();
  }

  /* نافذة الإحصاءات من التجميعات — يعيد (عدد، ناجح، زمن) لآخر N يوم كما تحسبها الصفوف */
  function aggregateWindow(a, periodDays) {
    const first = new Date();
    first.setDate(first.getDate() - (periodDays - 1));
    var fromKey = U.todayKey(+first);
    var n = 0, good = 0, ms = 0;
    Object.keys(a.dailyRatings || {}).forEach(function (d) {
      if (d < fromKey) return;
      var day = a.dailyRatings[d];
      n += day.n; good += day.c2 + day.c3 + day.c4; ms += day.ms;
    });
    return { n: n, good: good, ms: ms };
  }

  function renderBarChart(agg) {
    var range = App.state.chartRange || 30;
    var from = Date.now() - range * DAY;
    var counts = {};
    if (agg && agg.counts) {
      Object.keys(agg.counts).forEach(function (k) { counts[k] = agg.counts[k]; });
    } else {
      (App.state.reviews||[]).forEach(function (r) { if (r.ts >= from) { var k = U.todayKey(r.ts); counts[k] = (counts[k] || 0) + 1; } });
    }
    var days = [];
    for (var i=range-1; i>=0; i--){var date=new Date(); date.setDate(date.getDate()-i);days.push(U.todayKey(date.getTime()));}
    var max = 1;
    days.forEach(function (d) { if (counts[d] > max) max = counts[d]; });
    var html = '';
    days.forEach(function (d, idx) {
      var v = counts[d] || 0;
      var h = Math.max(4, Math.round(v / max * 100));
      var cls = 'bar' + (idx === days.length - 1 ? ' today' : '') + (v === 0 ? ' dim' : '');
      html += '<div title="'+d+' · '+v+'" class="' + cls + '" style="height:' + h + '%"><span class="bar-tooltip">' + U.fmtInt(v) + '</span></div>';
    });
    var chart = U.getEl('barChart');
    chart.innerHTML = html;
    chart.dataset.range = range;
  }

  function renderDeckStats() {
    var html = '';
    const decks = App.state.decks;
    const parents = new Map(decks.map(deck => [deck.id, deck.parentId]));
    const counts = new Map(decks.map(deck => [deck.id, {total:0, learned:0}]));
    const summary = {new:0, learned:0, due:0};
    const now = Date.now();
    for (const card of App.state.cards) {
      if (card.deletedAt) continue;
      const state = App.engine.effectiveSrs(card);
      const learned = state?.status === 'review' && (state.interval ?? state.stability ?? 0) >= 21;
      if (learned) summary.learned++;
      if (!state || state.status === 'new') summary.new++;
      else if (state.status !== 'suspended' && Math.max(state.due || 0, card.suspendedUntil || 0, card.holdUntil || 0) <= now) summary.due++;
      const seen = new Set();
      for (let id=card.deckId; counts.has(id) && !seen.has(id); id=parents.get(id)) {
        seen.add(id);
        const count = counts.get(id);
        count.total++;
        if (learned) count.learned++;
      }
    }
    const summaryEl = U.getEl('statsCardsSummary');
    if (summaryEl) summaryEl.innerHTML = [['newTag',summary.new],['statsLearnedCards',summary.learned],['cntDueNow',summary.due]]
      .map(([label,count]) => '<div class="stats-overview-card"><div class="lbl">' + U.esc(App.t(label)) +
        '</div><div class="val">' + U.fmtInt(count) + '</div></div>').join('');
    var paths=App.fullDeckPaths?App.fullDeckPaths(decks):decks;
    paths.forEach(function (d) {
      const count = counts.get(d.id);
      const pct = count?.total ? Math.round(count.learned / count.total * 100) : 0;
      html += '<div class="deck-stat-row"><div class="deck-stat-color" style="background:' + (d.color || '#8b5cf6') + '"></div>' +
        '<div class="deck-stat-info"><div class="deck-stat-name" dir="auto">' + U.esc(d.name) + '</div>' +
        '<div class="deck-stat-bar"><div class="deck-stat-bar-fill" style="width:' + pct + '%;background:' + (d.color || '#8b5cf6') + '"></div></div></div>' +
        '<div class="deck-stat-nums"><b>' + pct + '%</b></div></div>';
    });
    if (!App.state.decks.length) html = '<div class="empty-note">' + App.t('noCardsYet') + '</div>';
    U.getEl('deckStatsList').innerHTML = html;
  }
  function renderHeatmap(agg) {
    var counts = {};
    if (agg && agg.counts) {
      Object.keys(agg.counts).forEach(function (k) { counts[k] = agg.counts[k]; });
    } else {
      (App.state.reviews||[]).forEach(function (r) { var k = U.todayKey(r.ts); counts[k] = (counts[k] || 0) + 1; });
    }
    var days = [];
    for (var i = 90; i >= 0; i--) days.push(U.todayKey(Date.now() - i * DAY));
    var html = '';
    for (var w = 0; w < 13; w++) {
      html += '<div class="heat-week">';
      for (var d2 = 0; d2 < 7; d2++) {
        var idx = w * 7 + d2;
        var day = days[idx];
        if (!day) { html += '<div class="heat-cell" style="opacity:0"></div>'; continue; }
        var v = counts[day] || 0;
        var lvl = v === 0 ? '' : (v <= 4 ? '1' : (v <= 9 ? '2' : (v <= 19 ? '3' : '4')));
        html += '<div class="heat-cell"' + (lvl ? ' data-level="' + lvl + '"' : '') + ' title="' + day + ' · ' + v + '"></div>';
      }
      html += '</div>';
    }
    U.getEl('heatmap').innerHTML = html;
  }

  /* ---------- STUDY CARD (تصميم v21 الزجاجي ثلاثي الأبعاد) ---------- */
  /* ألوان أدوات التعريف الألمانية — من التصميم الجديد؛ للغات الأخرى لون محايد.
     (+T25) كل لفظ يحمل مفتاح key: القيم الحرفية تبقى أساس النموذج (pvModel)،
     والنص المرسوم يستخدم متغيرات السمة (--fx-der/die/das) كي تتباين الألوان
     مع خلفية البطاقة في السمات الثلاث (داكن/أبيض/رملي) — modelOk للقيم الحرفية سليم. */
  var FX_COLORS = {
    der: { key: 'der', text: '#2563eb', soft: '#bfdbfe', glow: 'rgba(37,99,235,.20)' },
    die: { key: 'die', text: '#db2777', soft: '#fbcfe8', glow: 'rgba(219,39,119,.18)' },
    das: { key: 'das', text: '#059669', soft: '#a7f3d0', glow: 'rgba(5,150,105,.18)' }
  };
  var FX_NEUTRAL = { key: 'art-neutral', text: '#a78bfa', soft: 'rgba(139,92,246,.45)', glow: 'rgba(139,92,246,.22)' };
  var AR_RE = /[\u0600-\u06FF]/;

  /* (+T25) لون متوافق مع السمة الحالية: var() يُحسم في الواجهة حسب السمة على body —
     السمات الداكنة أفتح درجة والأبيض/الرملي أعمق — والقيم في styles.css */
  function fxCol(col) { return 'var(--fx-' + ((col && col.key) || 'art-neutral') + ')'; }
  function fxSoft(col) { return 'var(--fx-' + ((col && col.key) || 'art-neutral') + '-soft)'; }
  function fxGlow(col) { return 'var(--fx-' + ((col && col.key) || 'art-neutral') + '-glow)'; }

  /* المهمة 13: نموذج وجه المعاينة — نفس منطق renderStudyCard (أداة التعريف الملونة + الاتجاه)
     معزول هنا كي تستخدمه معاينة الإضافة دون نسخ المنطق أو إنشاء مسار موازٍ */
  function pvModel(front) {
    var m = /^(der|die|das)\s+(.+)$/i.exec((front || '').trim());
    var col = m ? (FX_COLORS[m[1].toLowerCase()] || FX_NEUTRAL) : FX_NEUTRAL;
    return {
      article: m ? m[1] : null,
      word: m ? m[2] : (front || '').trim(),
      col: col,
      dir: AR_RE.test((front || '').charAt(0)) ? 'rtl' : 'ltr'
    };
  }

  function intervalLabel(days, minutes) {
    if (minutes) {
      if (minutes >= 60 && !days) {
        var h = Math.round(minutes / 60);
        return h + ' ' + (App.state && App.state.lang === 'ar' ? (h === 1 ? 'ساعة' : (h === 2 ? 'ساعتين' : (h <= 10 ? 'ساعات' : 'ساعة'))) : 'h');
      }
      return minutes + ' ' + App.t('minutesShort');
    }
    if (days === 1) return '1 ' + App.t('day');
    if (days < 30) return days + ' ' + App.t('days');
    if (days < 365) return Math.round(days / 30) + ' ' + App.t('month');
    return Math.round(days / 365) + ' ' + App.t('year');
  }

  /* (+15) الموعد الفعلي المتوقع على زر التقييم: وقت اليوم للمنسية (بعد 10 دقائق)،
     وتاريخ قصير للفواصل الأطول — بجانب طول الفاصل على الزر نفسه */
  function dueDateLabel(days, minutes) {
    var target = Date.now() + (minutes ? minutes * 60000 : days * 86400000);
    var d = new Date(target);
    var lang = (App.state.profile && App.state.profile.uiLang) ||
               (App.state.settings && App.state.settings.uiLang) ||
               (document.documentElement && document.documentElement.lang) || 'ar';
    try {
      return new Intl.DateTimeFormat(lang, minutes ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' }).format(d);
    } catch (e) {
      return minutes ? (d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0')) : (d.getDate() + '/' + (d.getMonth() + 1));
    }
  }

  /* (+15) ترتيب أزرار التقييم: كلاسيكي (سهل أولاً — الاختصارات القديمة 1=سهل … 4=صعب
     جداً) أو Anki (النسيان أولاً 1=نسيت … 4=سهل). يعيد خريطة المفاتيح للترتيب المعروض
     نفسه كي تطابق لوحة المفاتيح الأزرار في الحالتين، ويحفظها على App.study.keyMap */
  var keyIndexByRate = {};
  function applyRatingOrder() {
    var anki = App.state.settings && App.state.settings.ratingOrder === 'anki';
    var order = anki ? ['again', 'hard', 'good', 'easy'] : ['easy', 'good', 'hard', 'again'];
    var bar = U.qs('.fx-srs-bar');
    if (bar) {
      var btns = bar.querySelectorAll('.srs-btn');
      Array.prototype.forEach.call(btns, function (b) {
        var rate = b.getAttribute('data-rate');
        /* موضع التقييم في الترتيب المعروض لا موضعه في DOM — الأزرار نفسها تُرتب CSS */
        var pos = order.indexOf(rate) + 1;
        b.style.order = String(pos || 1);
        var k = b.querySelector('.srs-key');
        if (k) k.textContent = String(pos || 1);
        if (rate) keyIndexByRate[rate] = pos - 1;
      });
    }
    if (App.study) App.study.keyMap = order;
    return order;
  }

  /* تمييز الكلمة داخل الجملة بلونها — على نص مُهرَّب.
     (+15) الصيغة المصرفة تظهر كاملة: نبرز لفظ الجملة كاملاً (überzeugendes) حين
     يبدأ بصيغة اللفظ (überzeugend) لا المقطع المطابق فقط، ومطابقة حدود الكلمة
     على النص الخام ثم تهريب كل قطعة على حدة */
  function highlightExample(sentence, word, color) {
    if (!word) return U.esc(sentence);
    var m = null;
    try {
      var re = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\s.,;:!؟?"\'()\\[\\]]*', 'i');
      m = re.exec(String(sentence));
    } catch (e) { m = null; }
    if (!m || m[0] === undefined) return U.esc(sentence);
    var i = m.index, token = m[0];
    return U.esc(String(sentence).slice(0, i)) +
      '<span style="color:' + color + '; font-weight:900;">' + U.esc(token) + '</span>' +
      U.esc(String(sentence).slice(i + token.length));
  }

  /* (+26) سقف حجم الخط حسب طول كل جملة — حدود معلنة: كلمة قصيرة تكبر، جملة طويلة تصغر،
     والقيم كلها أقل من الحد الأقصى القديم (الخط الضخم 72px أُزيل بطلب صاحب المشروع) */
  function sentenceFontCap(text) {
    var len = (text || '').trim().length;
    if (len <= 12) return 40;
    if (len <= 20) return 34;
    if (len <= 34) return 28;
    if (len <= 55) return 23;
    if (len <= 80) return 20;
    return 17;
  }

  /* (+26) النص المعروض فعلياً للوجه الأمامي: أداة التعريف + مسافة + اللفظ —
     لأن span الأداة لا يحمل مسافة نصية بينما العرض البصري يحملها */
  function frontDisplayText() {
    var articleEl = U.getEl('articleEl'), wordEl = U.getEl('wordEl');
    if (!wordEl) return '';
    var a = (articleEl && articleEl.style.display !== 'none') ? articleEl.textContent + ' ' : '';
    return (a + wordEl.textContent).replace(/\s+/g, ' ').trim();
  }

  /* ملاءمة حجم الكلمة الأمامية تلقائياً مع مساحة البطاقة (من التصميم الجديد)
     (+26) التكييف الآن بمرحلتين: سقف حسب طول الجملة قبل أي فيض، ثم حلقة التصغير
     للحماية من الفيض (MIN_SIZE=14 كما هو) */
  function fitFrontWord() {
    var wordArea = U.getEl('wordArea'), wordH2 = U.getEl('wordH2');
    if (!wordArea || !wordH2) return;
    wordH2.style.fontSize = '';
    var maxH = wordArea.clientHeight;
    var maxW = wordArea.clientWidth;
    if (!maxH || !maxW) return;
    var fontSize = parseFloat(getComputedStyle(wordH2).fontSize) || 48;
    /* (+26) المرحلة 1: سقف الطول — كل جملة تحصل على حجمها المناسب ضمن الحدود */
    var cap = sentenceFontCap(frontDisplayText());
    if (fontSize > cap) { fontSize = cap; wordH2.style.fontSize = fontSize + 'px'; }
    if (App.layout) { App.layout.fitFront(wordArea,wordH2,cap);return; }
    var guard = 0;
    var MIN_SIZE = 14;
    while ((wordH2.scrollHeight > maxH + 1 || wordH2.scrollWidth > maxW + 1) && fontSize > MIN_SIZE && guard < 180) {
      fontSize -= 1;
      wordH2.style.fontSize = fontSize + 'px';
      guard++;
    }
  }

  /* (+26) تكييف خط الوجه الخلفي حسب طول كل جملة: اللفظ الألماني والمعنى العربي —
     نفس السقوف المعلنة، مع حارس قياس آمن لبيئات الاختبار المعزولة */
  function fitBackSides() {
    var els = [U.getEl('backWordEl'), U.getEl('translationEl')];
    if(App.layout){App.layout.fitBack(els,sentenceFontCap);return;}
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el) continue;
      el.style.fontSize = '';
      var cap = sentenceFontCap((el.textContent || '').replace(/\s+/g, ' ').trim());
      var cur = NaN;
      try { cur = parseFloat(getComputedStyle(el).fontSize); } catch (e) { cur = NaN; }
      if (!cur) continue; /* بلا قياس (شيم اختبار) — يبقى سقف CSS وحده */
      if (cur > cap) el.style.fontSize = cap + 'px';
      var guard = 0;
      while ((el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && cur > 14 && guard < 180) {
        cur -= 1;
        el.style.fontSize = cur + 'px';
        guard++;
      }
    }
  }

  /* ═════════ المهمة 16: لوحة «اكتب أحياناً» — تمرين كتابة قصير بعد تثبيت التقييم ═════════
     تحل محل البطاقة وشريط التقييم كلياً حتى إنهاء التمرين (نجاحاً أو كشفاً أو تخطياً).
     لا تعرض الحل مسبقاً: المعنى + نص طلب الأداة + سياق مقنّع، أو إملاء صوتي اختياري. */
  function hideDictation() {
    var panel = U.getEl('dictationPanel');
    if (panel) panel.style.display = 'none';
    var fc = U.getEl('flashCard');
    if (fc) fc.style.visibility = '';
    var fwHide = U.getEl('flipWrap');
    if (fwHide) fwHide.style.display = '';
  }

  function renderDictation() {
    var s = App.state.session;
    var panel = U.getEl('dictationPanel');
    var d = s && s.dictation;
    if (!panel) return;
    if (!d || !d.active) { hideDictation(); return; }
    var card = d.card;
    /* إخفاء البطاقة وشريط التقييم وشاشة الانتظار — التمرين يحل محلها */
    var fc = U.getEl('flashCard');
    if (fc) fc.style.visibility = 'hidden';
    var rr = U.getEl('rateRow');
    if (rr) rr.classList.remove('show');
    var fwDict = U.getEl('flipWrap');
    if (fwDict) fwDict.style.display = 'none';
    var waitEl = U.getEl('relearnWait');
    if (waitEl) waitEl.style.display = 'none';
    App.tts.cancel();
    updateUndoBtn();

    /* التقدم يثبت على موضع البطاقة الحالية حتى إنهاء التمرين */
    U.getEl('progressText').textContent = U.fmtInt(s.idx + 1) + ' / ' + U.fmtInt(s.queue.length);
    U.getEl('progressBar').style.width = ((s.idx + 1) / s.queue.length * 100) + '%';

    /* المطلوب: المعنى + نص صريح لطلب الأداة (تُطالَب فقط إذا نصّ السؤال عليها — الملحق) */
    var artNote = d.requireArticle ? App.t('dictWithArticle') : App.t('dictNoArticle');
    U.getEl('dictPrompt').innerHTML =
      '<span class="dict-req">' + U.esc(artNote) + '</span>' +
      '<span class="dict-meaning" dir="auto">' + U.esc(card.back || '') + '</span>';

    /* السياق: الجملة بموضع اللفظ مقنّعاً (يحدد الصيغة المطلوبة دون كشف الحل) أو الترجمة */
    var ctxEl = U.getEl('dictContext');
    if (d.promptMode === 'audio') {
      ctxEl.style.display = 'none';
      U.getEl('dictPrompt').style.display = 'none'; /* الإملاء الصوتي: بلا نص كاشف */
    } else {
      U.getEl('dictPrompt').style.display = '';
      var ctx = App.dictation.maskedContext(card);
      if (ctx.mask) {
        ctxEl.textContent = ctx.mask;
        ctxEl.setAttribute('dir', AR_RE.test(String(ctx.mask).charAt(0)) ? 'rtl' : 'ltr');
        ctxEl.style.display = '';
      } else ctxEl.style.display = 'none';
    }

    /* زر الإملاء الصوتي الاختياري — يظهر فقط عند توفر صوت فعلي */
    var ab = U.getEl('dictAudioBtn');
    if (ab) ab.style.display = App.dictation.audioAvailable(d) ? '' : 'none';

    /* أول عرض: تفريغ الحقل والتغذية (إعادة العرض لاحقاً تحفظ حالة الحقل) */
    if (!d._rendered) {
      d._rendered = true;
      var inp = U.getEl('dictInput');
      inp.value = '';
      inp.disabled = false;
      inp.readOnly = false;
      U.getEl('dictFeedback').style.display = 'none';
      U.getEl('dictFeedback').innerHTML = '';
      var selfEl = U.getEl('dictSelf');
      if (selfEl) selfEl.style.display = 'none';
      U.getEl('dictNext').style.display = 'none';
      U.getEl('dictReveal').style.display = '';
      U.getEl('dictHint').style.display = '';
      U.getEl('dictSubmit').style.display = '';
      var sk = U.getEl('dictSkip');
      sk.textContent = App.t('dictSkip');
      sk.style.display = '';
      setTimeout(function () { try { inp.focus(); } catch (e0) {} }, 60);
    }

    panel.style.display = '';
  }

  /* بعد النجاح أو الكشف: تعطيل الحقل وإظهار زر «التالي» — ما بعد الكشف تدريب إضافي
     بلا احتساب نجاح مستقل (السجل يعلّمه ok=false حصراً) */
  function renderDictationDone(d) {
    var inp = U.getEl('dictInput');
    if (inp) { inp.disabled = true; }
    U.getEl('dictSubmit').style.display = 'none';
    U.getEl('dictHint').style.display = 'none';
    U.getEl('dictReveal').style.display = 'none';
    U.getEl('dictSkip').style.display = 'none';
    U.getEl('dictNext').style.display = '';
    if (d.revealed) {
      var note = U.getEl('dictNote');
      if (note) { note.textContent = App.t('dictRevealedNote'); note.style.display = ''; }
    }
  }

  async function maskedImage(src,masks){
    const im=new Image();im.src=src;await im.decode();
    const scale=Math.min(1,1800/Math.max(im.naturalWidth,im.naturalHeight));
    const canvas=document.createElement('canvas');
    const w=canvas.width=Math.max(1,Math.round(im.naturalWidth*scale));
    const h=canvas.height=Math.max(1,Math.round(im.naturalHeight*scale));
    const c=canvas.getContext('2d');c.drawImage(im,0,0,w,h);
    for(const v of masks){
      c.fillStyle=v.target?'#d85649':'#e5c972';c.beginPath();
      if(v.shape==='ellipse')c.ellipse((v.x+v.w/2)*w,(v.y+v.h/2)*h,v.w*w/2,v.h*h/2,0,0,Math.PI*2);
      else c.rect(v.x*w,v.y*h,v.w*w,v.h*h);
      c.fill();
    }
    return canvas.toDataURL();
  }
  function renderStudyCard() {
    var s = App.state.session;
    /* (+25) حرس: لا بطاقة عند الموضع الحالي (الجلسة انتهت/الطابور مرّ) — خروج صامت
       بدل انفجار مؤقت الميزانية أو tick على جلسة مكتملة (موروث 1.9.0) */
    if (!s || !s.queue.length || s.idx >= s.queue.length || !s.queue[s.idx]) return;

    /* المهمة 16: تمرين كتابة نشط — اللوحة تحل محل البطاقة وشريط التقييم كلياً */
    if (s.dictation && s.dictation.active) { App.render.renderDictation(); return; }

    hideDictation(); /* عودة طبيعية للبطاقة: اللوحة تخفى والبطاقة تعود ظاهرة */

    /* إرجاع البطاقة فوراً للوجه الأمامي بدون أنيميشن لمنع رؤية إجابة البطاقة التالية */
    var f = U.getEl('flashCard');
    if (f) {
      f.style.visibility = ''; /* خرجنا من شاشة الانتظار إن كانت ظاهرة */
      f.style.transition = 'none';
      f.classList.remove('flipped');
      void f.offsetHeight; /* فرض تطبيق التغيير فوراً */
      f.style.transition = '';
    }
    var rateRow = U.getEl('rateRow');
    if (rateRow) rateRow.classList.remove('show');
    var fwReset = U.getEl('flipWrap');
    if (fwReset) fwReset.style.display = '';
    App.tts.cancel();
    /* المهمة 03: إخفاء شاشة الانتظار + زر التراجع يظهر فقط لآخر حدث قابل للرجوع */
    var waitEl = U.getEl('relearnWait');
    if (waitEl) waitEl.style.display = 'none';
    updateUndoBtn();

    var card = s.queue[s.idx];
    var front = s.dir === 'reverse' ? card.back : card.front;
    var back = s.dir === 'reverse' ? card.front : card.back;

    /* التقدم — بنمط التصميم "1 / 6" */
    U.getEl('progressText').textContent = U.fmtInt(s.idx + 1) + ' / ' + U.fmtInt(s.queue.length);
    U.getEl('progressBar').style.width = ((s.idx + 1) / s.queue.length * 100) + '%';

    /* (+24) سطر الميزانية الزمنية — يظهر فقط في الجلسة الميزَّنة */
    var bl = U.getEl('studyBudgetLine');
    if (bl) {
      if (s.budgeted) {
        var remainMin = Math.max(0, Math.ceil((s.budgetMs - (Date.now() - s.startedAt)) / 60000));
        bl.textContent = s.budgetUp
          ? (App.t('budgetUpLine') || 'انتهت الميزانية — الجلسة تنتهي بعد البطاقة الحالية')
          : (App.t('budgetLine').replace('{n}', U.fmtInt(remainMin)).replace('{p}', String(Math.round(s.plannedMs / 60000))));
        bl.style.display = 'inline-flex';
      } else {
        bl.style.display = 'none';
      }
    }

    const grammar = App.germanColors;
    grammar.studyHints(card);
    const meaningRecord = App.state.meanings?.find(v => v.id === card.meaningId);
    const nounFields = grammar.nounFields(meaningRecord);
    const headword = {headword:true, noun:nounFields, tags:card.tags, interactive:true};
    const targetLang = card.lang || meaningRecord?.language;
    const targetOnPrompt = (card.direction !== 'n2t') !== !!card.displaySwapped;
    const promptLang = card.promptLang || (targetOnPrompt ? targetLang : '');
    const answerLang = card.answerLang || (targetOnPrompt ? '' : targetLang);
    const frontLang = s.dir === 'reverse' ? answerLang : promptLang;
    const backLang = s.dir === 'reverse' ? promptLang : answerLang;
    const isGerman = [targetLang, frontLang, backLang].includes('de');
    U.getEl('deToggle').hidden = !isGerman;
    U.getEl('articleEl').style.display = 'none';
    U.getEl('wordEl').innerHTML = grammar.html(front, frontLang, headword);
    U.getEl('wordH2').setAttribute('dir', AR_RE.test((front || '').charAt(0)) ? 'rtl' : 'ltr');
    U.getEl('frontGlow').style.setProperty('--glow', fxGlow(FX_NEUTRAL));
    U.getEl('ttsBtn').style.color = fxCol(FX_NEUTRAL);
    U.getEl('ttsBtn').style.borderColor = fxSoft(FX_NEUTRAL);

    /* الشارات: مستوى CEFR + أول وسم */
    var lv = U.getEl('levelBadge');
    if (card.cefr) {
      var g = card.cefr.charAt(0).toUpperCase();
      lv.className = 'fx-badge lv-' + (g === 'A' ? 'A' : (g === 'C' ? 'C' : 'B'));
      lv.textContent = card.cefr;
      lv.style.display = '';
    } else lv.style.display = 'none';
    var tp = U.getEl('typeBadge');
    var tg = (card.tags || [])[0];
    if (tg) { tp.textContent = tg; tp.style.display = ''; }
    else tp.style.display = 'none';

    var deck = deckById(card.deckId);
    U.getEl('studyDeckName').textContent = deck ? deck.name : (s.deckLabel || '');
    var cefrEl = U.getEl('studyCefr');
    if (cefrEl) {
      if (card.cefr) { cefrEl.textContent = card.cefr; cefrEl.style.display = ''; cefrEl.className = 'cefr-badge cefr-' + card.cefr; }
      else cefrEl.style.display = 'none';
    }

    /* الوجه الخلفي (+15): اللفظ أعلى المعنى — اللفظ جهة لغة الهدف والمعنى جهة المستخدم */
    const showPromptAsTerm = targetOnPrompt !== (s.dir === 'reverse');
    const term = showPromptAsTerm ? front : back;
    const meaning = showPromptAsTerm ? back : front;
    const termLang = showPromptAsTerm ? frontLang : backLang;
    const meaningLang = showPromptAsTerm ? backLang : frontLang;
    const translationEl = U.getEl('translationEl');
    translationEl.innerHTML = grammar.html(meaning, meaningLang, headword);
    translationEl.setAttribute('dir', AR_RE.test((meaning || '').charAt(0)) ? 'rtl' : 'ltr');
    const bw = U.getEl('backWordEl');
    bw.innerHTML = grammar.html(term, termLang, headword);
    bw.setAttribute('dir', AR_RE.test((term || '').charAt(0)) ? 'rtl' : 'ltr');
    const caseLabels = termLang === 'de' ? grammar.analyze(term, headword).cases : [];
    if (card.example && targetLang === 'de') caseLabels.push(...grammar.analyze(card.example).cases);
    U.getEl('deCases').innerHTML = grammar.badges(caseLabels);
    var exBlock = U.getEl('exampleBlock');
    var exTrToggle = U.getEl('exTrToggle');
    var exTr = U.getEl('exampleTranslation');
    const extra=U.getEl('moreExamples');
    if(extra?.firstElementChild&&extra.lastElementChild){
      extra.open=false;
      const m=meaningRecord;
      const rows=(m?.examples||[]).slice(1).filter(x=>x.text&&x.text!==card.example);
      extra.hidden=!rows.length;
      extra.firstElementChild.textContent=m?.examples?.[0]?.source==='story-ai'?'الجملة الأصلية من القصة':'أمثلة إضافية · '+rows.length;
      extra.lastElementChild.innerHTML=rows.map(x=>'<p dir="auto">'+grammar.html(x.text, x.lang || targetLang,{interactive:true})+'</p>'+(x.translation?'<small dir="auto">'+U.esc(x.translation)+'</small>':'')).join('');
    }
    if (card.example) {
      U.getEl('exampleEl').innerHTML = grammar.html(card.example, targetLang,{interactive:true});
      if (card.exampleTranslation) {
        exTr.textContent = card.exampleTranslation;
        exTr.style.display = 'none'; /* ترجمة المثال قابلة للإخفاء — تُكشف بضغطة */
        if (exTrToggle) { exTrToggle.style.display = ''; exTrToggle.textContent = App.t('showTranslation'); }
      } else {
        exTr.style.display = 'none';
        if (exTrToggle) exTrToggle.style.display = 'none';
      }
      exBlock.style.display = '';
    } else {
      exBlock.style.display = 'none';
      if (exTrToggle) exTrToggle.style.display = 'none';
    }

    var st = card.srs;
    var statusKey = st && st.status === 'new' ? 'newTag' : (st && st.status === 'learning' ? 'learningTag' : 'reviewTag');
    U.getEl('repInfoEl').textContent = (st && st.reps)
      ? App.tf('repInfo', { n: U.fmtInt(st.reps) }) + ' · ' + App.t(statusKey)
      : App.t('newTag');

    /* تسجيل صوتي للمستخدم على الوجه الخلفي */
    var audio = U.getEl('audioBadge');
    if (audio) audio.style.display = 'none';

    /* (+32) صورة البطاقة على الوجه الأمامي: عنصر img مصغّر أسفل الكلمة —
       لم تعد خلفية مموّهة لكامل البطاقة فوقها الكتابة. تُخفى في الاتجاه الإنتاجي
       (reverse) كي لا تُظهر صورة المعنى قبل قلب البطاقة */
    var bgEl = U.getEl('flashCardBg');
    var fxFront = U.qs('.fx-front');
    var imgEl = U.getEl('flashImage');
    if (bgEl) {
      bgEl.style.display = 'none';
      bgEl.style.backgroundImage = '';
      bgEl.setAttribute('data-cur-path', '');
    }
    if (fxFront) fxFront.classList.remove('has-bg-image');
    if (imgEl) {
      imgEl.style.display = 'none';
      imgEl.removeAttribute('src');
      imgEl.setAttribute('data-cur-path', '');
      if (card.imagePath && s.dir !== 'reverse') {
        var wantPath = card.imagePath;
        imgEl.setAttribute('data-cur-path', wantPath);
        const masks=App.importedFace?.(meaningRecord,card.id)?.masks;
        imgEl.dataset.question=card.id;
        App.handlers.imagePathToSrc(wantPath).then(async function (src) {
          if(src&&masks?.length)src=await maskedImage(src,masks);
          if (src && imgEl.dataset.question===card.id && imgEl.getAttribute('data-cur-path') === wantPath) {
            imgEl.src = src;
            imgEl.style.display = '';
          }
        }).catch(()=>{if(imgEl.dataset.question===card.id)U.toast('تعذّر عرض الصورة','error');});
      }
    }

    /* (+27) صورة المعنى تبقى ظاهرة عند القلب على الوجه الخلفي:
       صورة ← اللفظ بلغة التعلم ← المعنى ← الجملة — في الاتجاهين */
    const noun=U.getEl('packNoun');
    if(noun){
      noun.textContent='';noun.hidden=true;
      const m=meaningRecord;
      if(m?.language==='de'&&Array.isArray(m.ankiFields)){
        const {article, plural} = nounFields;
        if(article&&/^(der|die|das)$/.test(article)){
          noun.hidden=false;noun.innerHTML=grammar.html(article+' '+(nounFields.noun || m.lemma), 'de', headword);
          if(plural){
            noun.append('  ·  ');
            const el=document.createElement(m.media?.audioPlural?'button':'span');el.innerHTML=grammar.html(/^\p{Lu}/u.test(plural) ? 'die '+plural : plural, 'de', headword);
            if(m.media?.audioPlural){el.type='button';el.append('  ▷');el.title='نطق الجمع';el.onclick=e=>{e.stopPropagation();App.audio.playSource(m.media.audioPlural);};}
            noun.append(el);
          }
        }
      }
    }
    var backImg = U.getEl('backImageEl');
    if (backImg) {
      if (card.imagePath) {
        backImg.style.display='none';
        backImg.removeAttribute('src');
        backImg.setAttribute('data-cur-path', card.imagePath);
        App.handlers.imagePathToSrc(card.imagePath).then(function (src) {
          var currentImage = backImg.getAttribute('data-cur-path') === card.imagePath;
          if (!currentImage) return;
          if (src) {
            backImg.src = src;
            backImg.style.display = '';
          } else {
            backImg.style.display = 'none';
            backImg.removeAttribute('src');
          }
        });
      } else {
        backImg.style.display = 'none';
        backImg.removeAttribute('src');
        backImg.setAttribute('data-cur-path', '');
      }
    }

    /* فترات التكرار المتوقعة + الموعد الفعلي المتوقع على أزرار التقييم (+15، +17 عبر المحرك المختار) */
    var area=U.getEl('wordArea');if(area)area.scrollTop=0;
    var backScroll=document.querySelector('#flashCard .fx-back-scroll');if(backScroll)backScroll.scrollTop=0;
    var prev = App.engine.preview(card);
    ['again','hard','good','easy'].forEach(function(rating){
      var timing=prev[rating]||{};
      var days=timing.days||0, minutes=timing.minutes||0;
      if(!days && !minutes && rating==='again') minutes=10;
      U.getEl('int'+rating.charAt(0).toUpperCase()+rating.slice(1)).textContent =
        intervalLabel(days, minutes);
    });
    applyRatingOrder();

    s.cardShownAt = Date.now();
    requestAnimationFrame(fitFrontWord);
    requestAnimationFrame(fitBackSides); /* (+26) تكييف خط الوجه الخلفي حسب كل جملة */
    /* (+15) صوت الكلمة تلقائياً في الفهم فقط: الوجه الأمامي بلغة الهدف، وبصوت جديد
       لهذه البطاقة في هذه الجلسة (لا إعادة عند التراجع أو إعادة العرض نفسها).
       الاتجاه الإنتاجي (reverse) بلا صوت تلقائي — لا يُكشف الحل بالصوت */
    var shownKey = card.id + ':' + s.idx + ':' + (s.startedAt || 0);
    if (App.state.settings.autoTts && s.dir !== 'reverse' && App.study && App.study._shownAudioKey !== shownKey) {
      App.study._shownAudioKey = shownKey;
      App.study.playWordAudio(card);
    }
  }

  /* المهمة 03: زر التراجع — يظهر فقط حين يتوفر حدث واحد قابل للرجوع (آخر تقييم) */
  function undoAvailable() {
    var s = App.state.session;
    if (!s || !s.lastUndo) return false;
    return s.lastUndo.idx >= 0 && s.idx === s.lastUndo.idx + 1 && !s.rateBusy;
  }
  function updateUndoBtn() {
    var b = U.getEl('undoRateBtn');
    if (b) b.style.display = undoAvailable() ? '' : 'none';
  }
  /* شاشة الانتظار: الطابور فارغ وبطاقة منسية تنتظر عودتها — اعرض موعدها */
  function renderStudyWait() {
    var s = App.state.session;
    if (!s || !s.relearn || !s.relearn.length) return;
    hideDictation(); /* المهمة 16: اللوحة تخفى على شاشة الانتظار */
    var now = Date.now();
    var next = null;
    for (var i = 0; i < s.relearn.length; i++) {
      if (!next || s.relearn[i].dueAt < next.dueAt) next = s.relearn[i];
    }
    var waitEl = U.getEl('relearnWait'), subEl = U.getEl('relearnWaitSub');
    var cardWrap = U.getEl('flashCard');
    if (waitEl) waitEl.style.display = '';
    if (cardWrap) cardWrap.style.visibility = 'hidden';
    var rateRow = U.getEl('rateRow');
    if (rateRow) rateRow.classList.remove('show');
    if (subEl) {
      if (next) {
        var mins = Math.max(0, Math.ceil((next.dueAt - now) / 60000));
        subEl.textContent = mins > 0
          ? (App.tf('relearnWaitSub', { n: U.fmtInt(mins) }) || 'تعود البطاقة المنسية بعد ~' + mins + ' دقيقة — يمكنك إنهاء الجلسة والعودة لاحقاً')
          : 'حلّ موعد البطاقة الآن — ابدأ للمتابعة';
      } else {
        /* اكتمال الطابور مع إمكانية تراجع عن آخر تقييم */
        subEl.textContent = App.t('queueDoneSub') || 'أنهيت كل بطاقات الطابور — يمكنك التراجع عن آخر تقييم أو إنهاء الجلسة';
      }
    }
  }

  function updateRelearnSummary(session){
    const note=U.getEl('endReturn'), pending=session?.relearn||[];
    if(!note)return;
    note.hidden=!pending.length;
    if(pending.length){
      const next=pending.reduce((earliest,r)=>Math.min(earliest,r.dueAt),Infinity);
      const mins=Math.max(1,Math.ceil((next-Date.now())/60000));
      note.textContent=App.state.lang==='ar'
        ? 'بطاقات ستعود للتعلّم: '+pending.length+' · التالية خلال '+mins+' د. يمكنك الانتظار هنا أو العودة لاحقًا.'
        : pending.length+' to relearn · next in '+mins+' min. Wait here or come back later.';
    }
  }
  function renderSessionEnd(stats) {
    hideDictation();
    const ar=App.state.lang==='ar';
    U.getEl('endDeck').textContent=stats.label;
    const complete=!stats.ready && !App.state.session?.relearn?.length;
    U.getEl('endTitle').textContent=ar
      ? (complete?(stats.scoped?'أنهيت مراجعة هذا القسم حاليًا':'أنهيت كل ما هو مستحق الآن'):'أحسنت، انتهت الجولة')
      : (complete?(stats.scoped?'All caught up in this deck':'All caught up for now'):'Session complete');
    const parts=[ar?'عدد التقييمات: '+stats.count:stats.count+' ratings',ar?'نسيت: '+stats.forgotten:stats.forgotten+' forgotten'];
    if(stats.ready)parts.push(ar?'متبقية الآن: '+stats.ready:stats.ready+' still due');
    if(stats.deferred)parts.push(ar?'جديدة مؤجّلة بسبب حد اليوم: '+stats.deferred:stats.deferred+' beyond today’s new card limit');
    U.getEl('endDetails').textContent=parts.join(' · ');
    U.getEl('endUndo').hidden=!stats.canUndo;
    updateRelearnSummary(App.state.session);
    U.getEl('endCards').textContent = U.fmtInt(stats.unique);
    U.getEl('endAccuracy').textContent = stats.accuracy + '%';
    U.getEl('endTime').textContent = U.fmtTime(stats.ms);
    /* (+24) متبقي الميزانية الزمنية — يظهر فقط لجلسة ميزانية، والمؤجّل لم يُسجّل نجاحاً */
    var rem = U.getEl('sessionRemainder');
    if (rem) {
      if (stats.budgeted) {
        var mins = Math.max(1, Math.round((stats.budgetMs || 0) / 60000));
        var usedMins = Math.max(0, Math.round((stats.usedMs || 0) / 60000));
        rem.innerHTML = '<div class="session-remainder-title">' + U.esc(App.t('sessionRemainderTitle').replace('{n}', String(mins))) + '</div>' +
          '<div class="session-remainder-row"><span>' + U.esc(App.t('sessionRemainderDue').replace('{n}', U.fmtInt(stats.remainDue || 0))) + '</span>' +
          '<span>' + U.esc(App.t('sessionRemainderNew').replace('{n}', U.fmtInt(stats.remainNew || 0))) + '</span></div>' +
          '<div class="session-remainder-note">' + U.esc(App.t('sessionRemainderNote')) + '</div>';
        rem.style.display = 'block';
      } else {
        rem.style.display = 'none';
        rem.innerHTML = '';
      }
    }
  }

  /* ---------- FORMS / SELECTS ---------- */
  function deckOptions(selectedId, includeAll, includeNew) {
    var html = '';
    if (includeNew) {
      html += '<option value="__new__">➕ ' + (App.t('newDeck') || 'إنشاء قسم جديد...') + '</option>';
    }
    if (includeAll) {
      html += '<option value="all">' + App.t('allDecks') + '</option>';
    }
    (App.fullDeckPaths ? App.fullDeckPaths(App.state.decks) : App.state.decks).forEach(function (d) {
      html += '<option value="' + d.id + '"' + (selectedId === d.id ? ' selected' : '') + '>' + U.esc(d.name) + '</option>';
    });
    return html;
  }

  function renderDeckSelects() {
    var first = App.state.decks.length ? App.state.decks[0].id : '';
    var ds = U.getEl('deckSelect');
    if (ds) {
      var curVal = ds.value;
      /* المهمة 13: تذكّر آخر قسم — عند غياب اختيار سابق نستعيد آخر قسم استعمله المستخدم */
      var lastDeck = (App.state.settings && App.state.settings.addLastDeckId) || '';
      var lastOk = lastDeck && App.state.decks.some(function (d) { return d.id === lastDeck; });
      ds.innerHTML = deckOptions(curVal || (lastOk ? lastDeck : first), false, true);
      if (curVal && curVal !== '__new__') ds.value = curVal;
      else if (lastOk) ds.value = lastDeck;
      else if (first) ds.value = first;
    }
    /* في نافذة حفظ بطاقات AI: الخيار الأول دائماً "قسم جديد بالعنوان المقترح" */
    var ads = U.getEl('aiDeckSelect');
    if (ads) {
      ads.innerHTML = '<option value="__new__">' + App.t('newDeckOpt') + '</option>' + deckOptions(first, false, false);
    }
  }

  function renderColorRow(selected, containerId) {
    var html = '';
    App.store.DECK_COLORS.forEach(function (c) {
      html += '<button type="button" class="color-swatch' + (c === selected ? ' selected' : '') + '" data-color="' + c + '" style="background:' + c + '"></button>';
    });
    U.getEl(containerId || 'colorRow').innerHTML = html;
  }

  function renderEmojiRow(selected, containerId) {
    var html = '';
    App.store.DECK_EMOJIS.forEach(function (e) {
      html += '<button type="button" class="emoji-opt' + (e === selected ? ' selected' : '') + '" data-emoji="' + e + '">' + e + '</button>';
    });
    U.getEl(containerId || 'emojiRow').innerHTML = html;
  }

  /* ── تسمية حقول الإضافة بلغتي الملف: السؤال (target) / الإجابة (native) ── */
  function updateLangLabels() {
    var p = App.state.profile || { targetLang: 'en', nativeLang: 'ar' };
    var ui = App.state.lang;
    var f = U.getEl('frontLabel');
    var b = U.getEl('backLabel');
    if (f) f.textContent = App.tf('lblFrontLang', { lang: U.langName(p.targetLang, ui) });
    if (b) b.textContent = App.tf('lblBackLang', { lang: U.langName(p.nativeLang, ui) });
    fillLangSelect(U.getEl('aiTargetLangSelect'), p.targetLang || 'de');
    renderStoriesCefrSelect();
  }

  /* ═══ المهمة 10: لوحة حالة نماذج Gemini — حالة مفهومة بدل شارة اتصال واحدة ═══
     «المفتاح صالح، لم يُختبر توليد البطاقات» — صحة الاعتماد ≠ توفر النموذج ≠
     صلاحيته للمهمة. الأسباب المحلية + رقاقات الأدلة + قائمة النماذج المكتشفة. */
  function fmtWhen(ts) {
    if (!ts) return '';
    try {
      var d = new Date(ts);
      if (U.todayKey(Date.now()) === U.todayKey(ts))
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    } catch (e) { return ''; }
  }

  function reasonText(r) {
    if (!r) return '';
    var p = r.params || {};
    if (r.key === 'selReasonJsonOk') return App.tf('selReasonJsonOk', { t: fmtWhen(p.t) });
    if (r.key === 'selReasonOutputOk') return App.tf('selReasonOutputOk', { n: U.fmtInt(p.n) });
    if (r.key === 'selReasonOutputShort') return App.tf('selReasonOutputShort', { n: U.fmtInt(p.n), need: U.fmtInt(p.need) });
    if (r.key === 'selReasonLastOk') return App.tf('selReasonLastOk', { t: fmtWhen(p.t), ms: p.ms || 0 });
    if (r.key === 'selReasonSuccessRate') return App.tf('selReasonSuccessRate', { pct: p.pct, ok: p.ok, fail: p.fail });
    if (r.key === 'selReasonFastest') return App.tf('selReasonFastest', { ms: p.ms });
    return App.t(r.key);
  }

  function evidenceChip(jsonOk) {
    if (jsonOk === true) return '<span class="aim-chip">' + U.esc(App.t('aiChipJsonTested')) + '</span>';
    if (jsonOk === false) return '<span class="aim-chip err">' + U.esc(App.t('aiChipTextOnly')) + '</span>';
    return '<span class="aim-chip mut">' + U.esc(App.t('aiChipUntested')) + '</span>';
  }

  function syncModelModeUi(s) {
    var box = U.getEl('aimMode');
    if (!box) return;
    box.querySelectorAll('.aim-opt').forEach(function (o) {
      o.classList.toggle('on', o.getAttribute('data-aim-mode') === (s.modelMode === 'manual' ? 'manual' : 'auto'));
    });
  }

  function renderAiModels() {
    var reg = App.aiModels;
    var headEl = U.getEl('aiModelsHeadline');
    var box = U.getEl('aiModelsStatus');
    var listEl = U.getEl('aiModelsList');
    var listSub = U.getEl('aiModelsListSub');
    if (!headEl || !box) return;
    var st = reg ? reg.statusSummary() : null;

    /* العنوان المفهوم — مثال الوثيقة: «المفتاح صالح، لم يُختبر توليد البطاقات» */
    var headline;
    if (!st.hasKey) headline = App.t('aiHeadlineNoKey');
    else if (st.keyStatus === 'checking') headline = App.t('aiHeadlineChecking');
    else if (st.keyStatus === 'invalid' || st.keyInvalidAt) headline = App.t('aiHeadlineKeyInvalid');
    else {
      var cards = st.tasks.cards || {};
      if (cards.jsonOk === true) headline = App.t('aiHeadlineOkTested');
      else if (cards.jsonOk === false) headline = App.t('aiHeadlineOkTextOnly');
      else headline = App.t('aiHeadlineOkUntested');
    }
    headEl.textContent = headline;

    /* صندوق الحالة: سطر الاعتماد + سطر القائمة + سطر لكل مهمة */
    var html = '';
    if (st.hasKey) {
      var keyDot = (st.keyStatus === 'invalid' || st.keyInvalidAt) ? 'err' : ((st.keyStatus === 'ok') ? '' : 'warn');
      var keyText;
      if (st.keyStatus === 'invalid' || st.keyInvalidAt) keyText = App.t('aiKeyLineInvalid');
      else if (st.keyStatus === 'checking') keyText = App.t('aiKeyLineChecking');
      else if (st.fetchedAt) keyText = App.tf('aiKeyLineOk', { n: U.fmtInt(st.modelCount), t: fmtWhen(st.fetchedAt) });
      else keyText = App.t('aiKeyLineNoList');
      html += '<div class="aim-line"><span class="aim-dot ' + keyDot + '"></span><span>' + U.esc(keyText) + '</span></div>';
      if (st.fetchedAt && st.stale) html += '<div class="aim-line"><span class="aim-dot mut"></span><span>' + U.esc(App.t('aiListStale')) + '</span></div>';

      var taskOrder = ['cards', 'translate', 'story'];
      var taskKeys = { cards: 'aiTaskCards', translate: 'aiTaskTranslate', story: 'aiTaskStory' };
      taskOrder.forEach(function (task) {
        var ti = st.tasks[task] || {};
        var modelTxt = ti.model ? '<span class="mono" style="direction:ltr;unicode-bidi:embed">' + U.esc(ti.model) + '</span>' : U.esc(App.t('aiNoModelYet'));
        var reasons = (ti.reasons || []).slice(0, 2).map(reasonText).filter(Boolean).join(' · ');
        html += '<div class="aim-taskline"><span class="aim-task-name">' + U.esc(App.t(taskKeys[task])) + ':</span>' + modelTxt +
          evidenceChip(ti.jsonOk) +
          (ti.mode === 'manual' ? '<span class="aim-chip mut">' + U.esc(App.t('aiChipManual')) + '</span>' : '') +
          (ti.removed ? '<span class="aim-chip err">' + U.esc(App.t('aiChipGone')) + '</span>' : '') +
          (reasons ? '<span class="aim-reason">' + U.esc(reasons) + '</span>' : '') +
          '</div>';
      });
    }
    box.innerHTML = html;
    box.style.display = html ? '' : 'none';

    /* قائمة النماذج المكتشفة (أول 8) — مع زر الاختبار الصغير المصرَّح به وصفحة الوثائق */
    if (!listEl) return;
    var list = (reg && reg.modelOptions) ? reg.modelOptions(App.state.settings) : [];
    if (listSub) {
      listSub.textContent = st.fetchedAt
        ? App.tf('aiModelsListSub', { n: U.fmtInt(st.modelCount), t: fmtWhen(st.fetchedAt) })
        : App.t('aiModelsListSubNone');
    }
    if (!st.fromList || !list.length) {
      listEl.style.display = 'none';
      return;
    }
    listEl.style.display = '';
    var max = 8;
    var mhtml = '';
    var raw = (reg && reg.rawModels) ? reg.rawModels() : [];
    list.slice(0, max).forEach(function (name) {
      var meta = raw.filter(function (m) { return m.name === name; })[0] || { name: name, displayName: name, methods: ['generateContent'] };
      var ev = reg.evidenceOf ? reg.evidenceOf(name) : null;
      var jsonOk = ev ? ev.jsonOk : null;
      mhtml += '<div class="aim-model"><b>' + U.esc(meta.displayName || name) + '</b>' +
        '<span class="mono">' + U.esc(name) + '</span>' +
        (meta.outputTokenLimit ? '<span class="aim-chip mut">' + U.esc(App.tf('aiChipOutLimit', { n: U.fmtInt(meta.outputTokenLimit) })) + '</span>' : '') +
        (meta.thinking ? '<span class="aim-chip mut">' + U.esc(App.t('aiChipThinking')) + '</span>' : '') +
        evidenceChip(jsonOk) +
        '<a href="' + (meta.docsUrl || App.aiModels.DOCS_URL) + '" target="_blank" rel="noopener noreferrer">' + U.esc(App.t('aiDocsLink')) + '</a>' +
        '<button type="button" class="aim-probe-btn" data-ai-probe="' + U.esc(name) + '" title="' + U.esc(App.t('aiProbeWarn')) + '">' + U.esc(App.t('aiProbeBtn')) + '</button>' +
        '</div>';
    });
    if (list.length > max) mhtml += '<div class="aim-more">' + U.esc(App.tf('aiModelsMore', { n: U.fmtInt(list.length - max) })) + '</div>';
    listEl.innerHTML = mhtml;
  }

  function renderSettings() {
    App.germanColors?.sync();
    var s = App.state.settings;
    var p = App.state.profile || {};
    var keyInput = U.getEl('apiKeyInput');
    keyInput.value = s.apiKey || '';
    /* placeholder ديناميكي: مفتاح موجود أو "لم يتم تكوين مفتاح" */
    keyInput.placeholder = s.apiKey ? 'AIza...' : App.t('keyPhEmpty');
    var connected = !!s.apiKey && s.keyStatus !== 'invalid';
    U.getEl('aiStatus').style.display = connected ? '' : 'none';
    var offBadge = U.getEl('aiStatusOff');
    offBadge.style.display = connected ? 'none' : '';
    U.getEl('aiStatusText').textContent = App.t('aiConnected');
    var badge = U.getEl('aiBadge');
    if(badge.classList)badge.classList.toggle('fk-off',!connected);
    badge.style.background = connected ? '' : 'rgba(239,68,68,0.14)';
    badge.style.borderColor = connected ? '' : 'rgba(239,68,68,0.3)';
    U.getEl('aiBadgeText').textContent = connected ? App.t('aiConnected') : App.t('aiBadgeOff');
    /* تلميح دائم تحت المفتاح — يوضح حالة الحفظ/التحقق (لا يختفي كالتوست) */
    var hint = U.getEl('keyHint');
    if (hint) {
      if (!s.apiKey) {
        hint.style.display = 'none';
      } else {
        var map = { checking: 'keyHintChecking', ok: 'keyHintOk', busy: 'keyHintBusy', geo: 'keyHintGeo', invalid: 'keyHintInvalid' };
        var hk = map[s.keyStatus] || 'keyHintSaved';
        var hcls = s.keyStatus === 'invalid' ? 'err' : ((s.keyStatus === 'busy' || s.keyStatus === 'geo') ? 'warn' : 'ok');
        hint.className = 'key-hint ' + hcls;
        hint.style.display = '';
        hint.textContent = App.t(hk);
      }
    }
    /* قائمة النماذج — النموذج الثابت للوضع اليدوي (المهمة 10: القائمة الحية من سجل النماذج) */
    var ms = U.getEl('modelSelect');
    if (ms) {
      var models = App.ai.modelList();
      var curModel = (s.model && !(App.ai.isDeadModel && App.ai.isDeadModel(s.model))) ? s.model : (models[0] || 'gemini-3.6-flash');
      var mopts = '';
      models.forEach(function (m) { mopts += '<option value="' + m + '"' + (m === curModel ? ' selected' : '') + '>' + U.esc(m) + '</option>'; });
      if (s.model && models.indexOf(s.model) < 0 && !(App.ai.isDeadModel && App.ai.isDeadModel(s.model))) mopts += '<option value="' + s.model + '" selected>' + U.esc(s.model) + '</option>';
      ms.innerHTML = mopts;
    }
    /* المهمة 10: لوحة الحالة + مفاتيح الوضع + قائمة النماذج المكتشفة */
    syncModelModeUi(s);
    const picker=U.getEl('storyTranslationModel');
    if(picker){
      const ar=App.state.lang==='ar', pref=s.storyTranslationModel||'fast';
      const options=[[ar?'سريع تلقائي · Flash-Lite':'Fast auto · Flash-Lite','fast'],[ar?'اتّبع النموذج العام':'Use general model','general']];
      const choice=App.aiModels?.candidatesFor?.('translateStory',{...s,modelMode:'auto'});
      if(choice?.fromList)for(const name of choice.chain){
        if(/^gemini-(?:[0-9.]+-)?flash(?:-lite)?(?:-latest|-\d{3})?$/.test(name)&&!App.ai.isDeadModel(name)){
          const m=App.aiModels.rawModels().find(m=>m.name===name);
          if(!m?.outputTokenLimit||m.outputTokenLimit>=12288)options.push([name,name]);
        }
      }
      U.getEl('storyModelLabel').textContent=ar?'ترجمة القصص في الخلفية':'Background story translation';
      U.getEl('storyModelHint').textContent=ar?'يفضّل Flash-Lite ثم Flash عند توفرهما. لا يتغيّر نموذج إنشاء القصص أو البطاقات.':'Prefers Flash-Lite, then Flash when available. Other tasks keep their model.';
      picker.replaceChildren(...options.map(([label,value])=>new Option(label,value)));
      picker.value=options.some(o=>o[1]===pref)?pref:'fast';
      picker.onchange=async()=>{
        const settings=App.state.settings,previous=settings.storyTranslationModel;
        settings.storyTranslationModel=picker.value;
        try{await App.store.saveSettings(settings);}
        catch(_){settings.storyTranslationModel=previous;picker.value=previous||'fast';U.toast(ar?'تعذّر حفظ الاختيار':'Could not save preference','error');}
      };
    }
    renderAiModels();
    updateKeyButtons();
    /* (+19) السمات الثلاث: حالة أزرار الشريط والإعدادات (themeToggle أُزيل لصالحها) */
    Array.prototype.forEach.call(document.querySelectorAll('.theme-dot, .theme-chip'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-set-theme') === s.theme);
    });
    /* (+19ب) الخطوط المختارة */
    var fas = U.getEl('fontArSelect'); if (fas) fas.value = s.fontAr || 'readex';
    var fls = U.getEl('fontLatinSelect'); if (fls) fls.value = s.fontLatin || 'inter';
    U.getEl('autoTtsToggle').classList.toggle('on', !!s.autoTts);
    U.getEl('animationsToggle').classList.toggle('on', !!s.animations);
    U.getEl('autoTwoSidedToggle').classList.toggle('on', !!s.autoTwoSided);
    var pcT = U.getEl('ttsPrecacheToggle');
    if (pcT) pcT.classList.toggle('on', s.ttsPrecache !== false); /* مفعّل افتراضياً */
    var ntT = U.getEl('notificationsToggle');
    /* المهمة 36: زر الإشعارات ميت على سطح المكتب (لا plugin-notification مثبت) —
       يُخفى مع بقاءه عاملاً على أندرويد حيث تنفذه WebView فعلاً */
    if (ntT) {
      var notifRow = ntT.closest && ntT.closest('.settings-row');
      var notifDead = !window.FlashkiAndroid;
      if (notifRow) notifRow.style.display = notifDead ? 'none' : '';
      ntT.classList.toggle('on', s.notifications !== false);
    } /* مفعّل افتراضياً */
    /* محرك النطق: على أندرويد قائمة فعلية + تشخيص؛ على سطح المكتب صف المحرك فقط يُخفى.
       ⚠️ إصلاح: كان الكود القديم يخفي «البلوك كاملاً» عبر parentElement.parentElement —
       فتختفي سرعتا النطق وقوائم الأصوات من الإعدادات كلياً (إعدادات «محذوفة بالخطأ») */
    var isAndroidShell = !!(window.FlashkiAndroid && window.FlashkiAndroid.ttsSynthesize);
    var engRow = U.getEl('ttsEngineRow');
    var engSel = U.getEl('ttsEngineSelect');
    if (engRow) {
      engRow.style.display = isAndroidShell ? '' : 'none';
      if (engSel) engSel.value = (s.ttsEngine === 'phone' || s.ttsEngine === 'edge') ? s.ttsEngine : 'auto';
    }
    U.getEl('dailyNewInput').value = s.dailyNew;
    /* (+24) الوضع التكيفي وميزانية الجلسة */
    var adpT = U.getEl('adaptiveModeToggle');
    if (adpT) adpT.classList.toggle('on', !!s.adaptiveMode);
    /* (+25) التجارب المحلية الاختيارية — مطفأة افتراضياً */
    var expT = U.getEl('expModeToggle');
    if (expT) expT.classList.toggle('on', !!s.expMode);
    var expBlk = U.getEl('expSettingsBlock');
    if (expBlk) expBlk.style.display = s.expMode ? '' : 'none';
    var expPan = U.getEl('expPanel');
    if (expPan) expPan.style.display = s.expMode ? '' : 'none';
    var bIn = U.getEl('sessionBudgetInput');
    if (bIn) bIn.value = (parseInt(s.sessionBudgetMin, 10) || 20);
    var miEl = U.getEl('maxIntervalDaysInput');
    if (miEl) miEl.value = (Number(s.maxIntervalDays) > 0 ? Number(s.maxIntervalDays) : App.srs.DEFAULT_MAX_INTERVAL_DAYS);
    /* (+15) ترتيب أزرار التقييم */
    var roSel = U.getEl('ratingOrderSelect');
    if (roSel) roSel.value = (s.ratingOrder === 'anki') ? 'anki' : 'classic';
    /* المهمة 16: نسبة «اكتب أحياناً» — القيم المعلومة فقط (20 افتراضياً) */
    var dpSel = U.getEl('dictationPctSelect');
    if (dpSel) {
      var dpV = Number(s.dictationPct);
      if ([0, 10, 20, 30].indexOf(dpV) < 0) dpV = 20;
      dpSel.value = String(dpV);
    }
    /* (+17، مُحدّث في 27) محرك الجدولة وصفوف FSRS — تظهر فقط عند اختيار FSRS */
    var algoSel = U.getEl('algoSelect');
    if (algoSel) algoSel.value = (s.algo === 'fsrs' && App.fsrs.available()) ? 'fsrs' : 'sm2';
    var showFsrs = algoSel && algoSel.value === 'fsrs';
    ['fsrsRetentionRow', 'fsrsStepsRow', 'fsrsImpactRow'].forEach(function (id) {
      var el = U.getEl(id);
      if (el) el.style.display = showFsrs ? '' : 'none';
    });
    var retEl = U.getEl('fsrsRetention');
    if (retEl) retEl.value = (Number(s.fsrsRetention) > 0 ? Number(s.fsrsRetention) : 0.9);
    var lsEl = U.getEl('fsrsLearningSteps');
    if (lsEl) lsEl.value = s.fsrsLearningSteps || '1m,10m';
    var rsEl = U.getEl('fsrsRelearningSteps');
    if (rsEl) rsEl.value = s.fsrsRelearningSteps || '10m';
    var impOut = U.getEl('fsrsImpactOut');
    if (impOut) { impOut.style.display = 'none'; impOut.innerHTML = ''; }
    /* حجم الخط: stepper — القيمة الحالية px */
    var fsz = parseInt(s.fontSize, 10);
    if (!fsz || fsz < 14 || fsz > 24) fsz = 16;
    var fsv = U.getEl('fontSizeVal');
    if (fsv) fsv.textContent = fsz + 'px';
    /* فحص التحديثات: في المتصفح معطّل + tooltip؛ في Tauri مفعّل */
    var ub = U.getEl('checkUpdateBtn');
    if (ub) {
      var isBrowserMode = !(window.FlashkiAndroid?.getAppInfo && App.androidHttp?.get) && !(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke);
      ub.disabled = isBrowserMode;
      ub.title = isBrowserMode ? App.t('updateBrowserHint') : '';
      ub.style.opacity = isBrowserMode ? '0.5' : '';
    }
    /* تشخيص نطق الهاتف (أندرويد فقط) */
    if (App.handlers && App.handlers.updateTtsDiagnostics) App.handlers.updateTtsDiagnostics();
    /* استعادة حالة التحديث: إن وُجد تحديث بانتظار التثبيت أظهر الزر وحالة النص */
    var upPending = !!(App.updateUI && App.updateUI.pending());
    var us = U.getEl('updateStatus');
    if (us) us.textContent = upPending ? (App.t('updateAvailable') + ' — v' + App.updateUI.version()) : App.t('updateSub');
    var iub = U.getEl('installUpdateBtn');
    if (iub) {
      iub.style.display = upPending ? '' : 'none';
      if(upPending)iub.textContent=App.t('updateAvailable');
    }
    /* اللغات والمستوى */
    fillLangSelect(U.getEl('nativeLangSelect'), p.nativeLang || 'ar');
    fillLangSelect(U.getEl('targetLangSelect'), p.targetLang || 'en');
    fillUiLangSelect(U.getEl('langSelect'), s.lang || 'ar');
    U.getEl('cefrSelect').value = p.cefrLevel || 'B1';
    /* أصوات TTS لكل لغة */
    fillVoiceSelect(U.getEl('voiceTargetSelect'), p.targetLang || 'en', s['tts_voice_' + (p.targetLang || 'en')]);
    fillVoiceSelect(U.getEl('voiceNativeSelect'), p.nativeLang || 'ar', s['tts_voice_' + (p.nativeLang || 'ar')]);
    /* سرعتا النطق — ttsRate للغة الهدف (البطاقات والقصص) و ttsRateNative للغة الأم (الترجمات) */
    var rr = U.getEl('ttsRate');
    if (rr) {
      var r0 = Number(s.ttsRate);
      if (!r0 || r0 < 0.5 || r0 > 2) r0 = 1;
      rr.value = r0;
      var rv = rr.parentElement.querySelector('.range-value');
      if (rv) rv.textContent = r0 + 'x';
    }
    var rrN = U.getEl('ttsRateNative');
    if (rrN) {
      var rN = Number(s.ttsRateNative);
      if (!rN || rN < 0.5 || rN > 2) rN = 1;
      rrN.value = rN;
      var rvN = rrN.parentElement.querySelector('.range-value');
      if (rvN) rvN.textContent = rN + 'x';
    }
    /* الملف الشخصي في الشريط الجانبي — الاسم الحقيقي، لا "أحمد" الثابتة */
    var pn = U.qs('.profile-name');
    if (pn) pn.textContent = (p.name || '').trim() || App.t('profileGuest');
    const sideName=U.qs('#sideName');
    if(sideName){
      sideName.textContent=(p.name||'').trim()||App.t('profileGuest');
      U.qs('#sideLetter').textContent=Array.from(sideName.textContent)[0]?.toUpperCase()||'•';
      U.qs('#sideProfile').title=sideName.textContent+' · '+App.t('profileEdit');
    }
    var av = U.qs('.profile .avatar');
    if (av) {
      var letter = ((p.name || '').trim() || '?').charAt(0).toUpperCase();
      av.textContent = letter;
    }
    /* زر الترجمة */
    var tt = U.getEl('translateToggle');
    if (tt) tt.classList.toggle('on', s.translationAutoEnabled !== false);
    updateTranslateBtnVisibility();
    updateLangLabels();
    /* ترحيل البيانات القديمة — بطاقة الإعدادات (migrate-legacy.js يملؤها عند توفره) */
    if (App.migrateLegacy && App.migrateLegacy.syncSettingsCard) App.migrateLegacy.syncSettingsCard();
  }

  /* زر حذف المفتاح: معطّل عندما لا يوجد مفتاح محفوظ والحقل فارغ */
  function updateKeyButtons() {
    var delBtn = U.getEl('deleteKeyBtn');
    if (!delBtn) return;
    var hasStored = !!(App.state.settings.apiKey);
    var hasTyped = !!U.getEl('apiKeyInput').value.trim();
    delBtn.disabled = !(hasStored || hasTyped);
  }

  /* قائمة لغة الواجهة — الثماني كاملة بأسمائها الأصلية */
  function fillUiLangSelect(sel, val) {
    if (!sel) return;
    var html = '';
    App.util.UI_LANGS.forEach(function (L) {
      html += '<option value="' + L.code + '">' + L.native + '</option>';
    });
    sel.innerHTML = html;
    sel.value = val;
  }

  function fillLangSelect(sel, val) {
    if (!sel) return;
    var html = '';
    Object.keys(U.LANGS).forEach(function (code) {
      var L = U.LANGS[code];
      html += '<option value="' + code + '">' + L.flag + ' ' + U.langName(code, App.state.lang) + '</option>';
    });
    sel.innerHTML = html;
    sel.value = val;
  }

  function fillVoiceSelect(sel, langCode, current) {
    if (!sel) return;
    var list = App.tts.EDGE_VOICES[langCode] || App.tts.EDGE_VOICES.en;
    var html = '';
    list.forEach(function (v) {
      html += '<option value="' + v + '">' + v.replace('Neural', '') + '</option>';
    });
    sel.innerHTML = html;
    sel.value = (list.indexOf(current) >= 0) ? current : list[0];
  }

  function updateTranslateBtnVisibility() {
    var btn = U.getEl('translateBtn');
    if (btn) btn.style.display = (App.state.settings.translationAutoEnabled === false) ? 'none' : '';
  }

  /* ═════════ عرض واجهة القصص المستقلة (Stories View) ═════════ */
  function splitIntoSentences(text) {
    if (!text) return [];
    var raw = String(text).replace(/\r\n/g,'\n').split(/\n+|(?<!\bDr\.)(?<!\bz\.B\.)(?<!\bbzw\.)(?<!\busw\.)(?<!\bd\.h\.)(?<!\bu\.a\.)(?<=[.!?؟])[^\S\n]+/i)
      .flatMap(line=>line.length<=1800?[line]:line.match(/.{1,1800}(?:\s|$)|.{1,1800}/gu));
    // A long block without punctuation (e.g. a transcript) must also fit a batch.
    return raw.flatMap(line=>line.match(/(?:\S+\s*){1,160}/gu)||[])
      .map(s=>s.trim()).filter(Boolean);
  }

  function pairStorySentences(story) {
    if (!story) return [];
    if (Array.isArray(story.sentences) && story.sentences.length) {
      return story.sentences;
    }
    var tArr = splitIntoSentences(story.story || '');
    var nArr = splitIntoSentences(story.translation || '');
    var pairs = [];
    for (var i = 0; i < tArr.length; i++) {
      var n = (i < nArr.length) ? nArr[i] : (i === tArr.length - 1 ? nArr.slice(i).join(' ') : '');
      pairs.push({ target: tArr[i], native: n });
    }
    return pairs;
  }

  /* ═════════ CEFR select for Stories creator ═════════ */
  function renderStoriesCefrSelect() {
    var sel = U.getEl('storiesCefrSelect');
    if (!sel) return;
    var levels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
    var cur = (App.state.profile && App.state.profile.cefrLevel) || 'B1';
    sel.innerHTML = levels.map(function (lv) {
      var label = App.t('cefr' + lv) || lv;
      return '<option value="' + lv + '"' + (lv === cur ? ' selected' : '') + '>' + lv + ' - ' + label + '</option>';
    }).join('');
  }

  function renderStoriesView() {
    var p = App.state.profile || { nativeLang: 'ar', targetLang: 'de', cefrLevel: 'B1' };
    var targetName = U.langName(p.targetLang, App.state.lang);
    var nativeName = U.langName(p.nativeLang, App.state.lang);

    var targetBadge = U.getEl('storiesTargetLangBadge');
    if (targetBadge) targetBadge.textContent = targetName;
    var targetLabel = U.getEl('storiesTargetLangLabel');
    if (targetLabel) targetLabel.textContent = (App.t('storyResultTitle') || 'القصة') + ' (' + targetName + ')';
    var nativeLabel = U.getEl('storiesNativeLangLabel');
    if (nativeLabel) nativeLabel.textContent = (App.t('translationLbl') || 'الترجمة') + ' (' + nativeName + ')';

    renderStoriesCefrSelect();

    var story = App.state.lastStory;
    var readerEl = U.getEl('viewStoriesReader');
    var creatorEl = U.getEl('viewStoriesCreator');
    var emptyEl = U.getEl('viewStoriesEmpty');
    var newBtn = U.getEl('viewStoriesNewBtn');

    if (!story || !story.story) {
      if (readerEl) readerEl.style.display = 'none';
      if (creatorEl) creatorEl.style.display = 'block';
      if (emptyEl) emptyEl.style.display = 'none';
      if (newBtn) newBtn.style.display = 'none';
      var pt0 = U.getEl('pageTitle');
      if (pt0) pt0.textContent = App.t('navStories');
      renderRecentStories();
      return;
    }

    /* إعادة ضبط وضع التعديل إن كان مفتوحاً من عرض سابق (شريط الأدوات وبطاقات القراءة تعود دائماً) */
    if (App.handlers && App.handlers.exitStoryEditMode) App.handlers.exitStoryEditMode();

    if (creatorEl) creatorEl.style.display = 'none';
    if (emptyEl) emptyEl.style.display = 'none';
    if (readerEl) {
      readerEl.style.display = 'block';
      if (App.handlers && App.handlers.applyReaderUi) App.handlers.applyReaderUi(); /* (+19) السمة والطباعة */
    }
    if (newBtn) newBtn.style.display = 'inline-flex';

    /* بطاقة نص القصة (لغة التعلم) تعود دائماً مع القارئ — وضع التعديل كان يخفيها
       ولا يعيدها أحد فتختفي القصة الهدف من القراءة ويظهر فقط الترجمة والمفردات */
    var targetCard = U.getEl('storiesTargetCard');
    if (targetCard) targetCard.style.display = '';

    var wc = (story.story || '').split(/\s+/).filter(Boolean).length;
    /* العنوان يظهر مرة واحدة فقط — في الشريط العلوي للتطبيق (بلا تكرار داخل القارئ) */
    var pageTitle = U.getEl('pageTitle');
    if (pageTitle) pageTitle.textContent = story.title || App.t('navStories');
    var subEl = U.getEl('storiesViewSub');
    if (subEl) subEl.textContent = targetName + ' · ' + U.fmtInt(wc) + ' ' + App.t('wordsUnit') + ' · ' + (p.cefrLevel || 'B1');

    var isInterlinear = (App.handlers && App.handlers.transMode) ? (App.handlers.transMode() === 'below') : !!App.state.interlinearStoryMode;
    var toggleBtn = U.getEl('storiesToggleInterlinearBtn');
    var toggleLabel = U.getEl('interlinearBtnLabel');
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', isInterlinear);
      if (toggleLabel) toggleLabel.textContent = isInterlinear ? App.t('interlinearHide') : App.t('interlinearToggle');
    }

    var nativeWrap = U.getEl('storiesNativeWrapper');
    if (nativeWrap) {
      nativeWrap.style.display = 'none';
    }

    if (App.handlers.syncZen) App.handlers.syncZen();
    /* (+20) سجل فتح القصة — خارج أحداث الاسترجاع */
    if (App.handlers.logRead && story && story.id && App.reading?.current?.()!==story) App.handlers.logRead('open');
    var textEl = U.getEl('storiesViewText');
    if (textEl) {
      var isTargetRtl = (p.targetLang === 'ar' || p.targetLang === 'ur' || p.targetLang === 'fa');
      textEl.setAttribute('dir', isTargetRtl ? 'rtl' : 'ltr');
      textEl.style.direction = isTargetRtl ? 'rtl' : 'ltr';
      textEl.style.textAlign = isTargetRtl ? 'right' : 'left';

      textEl.classList.add('reader-md-active');
      textEl.innerHTML = App.md.render(story.story || '');
      textEl.removeAttribute('data-t20');
      if (App.reading) App.reading.mount(textEl, story);
      else if (App.handlers.annotateReaderDom) App.handlers.annotateReaderDom(textEl, story);
      if (App.handlers.initReaderSurface) App.handlers.initReaderSurface(textEl, story.id || null);
    }

    var vocabSection = U.getEl('storiesVocabSection');
    var vocabContainer = U.getEl('storiesViewVocab');
    if (story.vocabulary && story.vocabulary.length) {
      if (vocabSection) vocabSection.style.display = 'block';
      if (vocabContainer) {
        var isTargetRtlVocab = (p.targetLang === 'ar' || p.targetLang === 'ur' || p.targetLang === 'fa');
        var isNativeRtlVocab = (p.nativeLang === 'ar' || p.nativeLang === 'ur' || p.nativeLang === 'fa');
        vocabContainer.innerHTML = story.vocabulary.map(function (w) {
          return '<div class="story-vocab-card">' +
            '<div class="vocab-word-target" dir="' + (isTargetRtlVocab ? 'rtl' : 'ltr') + '"><strong>' + U.esc(w.word) + '</strong></div>' +
            '<div class="vocab-word-meaning" dir="' + (isNativeRtlVocab ? 'rtl' : 'ltr') + '">' + U.esc(w.meaning || '') + '</div>' +
          '</div>';
        }).join('');
      }
    } else {
      if (vocabSection) vocabSection.style.display = 'none';
    }

    if (App.handlers && App.handlers.applyStoriesViewFontSize) {
      App.handlers.applyStoriesViewFontSize();
    }

    /* (+21) قسم أسئلة الفهم وإعادة السرد — بعد آخر فقرة، مطوّى افتراضياً
       ولا يقاطع القراءة أو النطق (خارج نص القصة وقائمة الجمل الصوتية) */
    if (App.handlers && App.handlers.renderStoryQuestions) {
      try { App.handlers.renderStoryQuestions(story); } catch (eQ) { console.warn('story questions render failed', eQ); }
    }

    /* (+24) اللوحة التكيفية — وضع اختياري يظهر فقط عند تفعيله من الإعدادات */
    if (App.handlers && App.handlers.renderAdaptive) {
      try { App.handlers.renderAdaptive(); } catch (eA) { console.warn('adaptive render failed', eA); }
    }

    renderRecentStories();
  }

  /* ═════════ آخر 3 قصص مولّدة — قائمة تُفتح من زر ☰ في عرض القصص فقط
     (نُقلت من القسم السفلي لطلب المستخدم؛ تُصيَّر في كل مرة يُفتح فيها القسم) */
  function fmtRecentDate(ts) {
    try {
      var loc = (App.state.lang === 'ar') ? 'ar' : (App.state.lang || 'en');
      var d = new Date(ts);
      return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' }) + ' · ' +
        d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function renderRecentStories() {
    /* تُصيَّر في مكانين: القائمة المنسدلة (زر ☰ على الهاتف/الشاشات الضيقة)
       واللوحة الثابتة يسار عرض القصص (سطح المكتب >1100px) */
    var host = U.getEl('recentStoriesMenuList');
    var aside = U.getEl('recentStoriesAsideList');
    var list = App.state.recentStories || [];
    var html;
    if (!list.length) {
      html = '<div class="recent-stories-empty">' + (App.t('recentStoriesEmpty') || 'لا قصص حديثة بعد — أنشئ قصتك الأولى') + '</div>';
    } else {
      var curId = (App.state.lastStory && App.state.lastStory.id) || null;
      html = list.map(function (s) {
        var wc = (s.story || '').split(/\s+/).filter(Boolean).length;
        return '<div class="recent-story-item' + (curId && s.id === curId ? ' active' : '') + '"' +
          ' data-action="open-recent-story" data-id="' + U.esc(s.id) + '" title="' + App.t('openRecentStory') + '">' +
          '<div class="recent-story-main">' +
            '<div class="recent-story-title" dir="auto">' + U.esc(s.title || App.t('storiesEmptyTitle')) + '</div>' +
            '<div class="recent-story-meta">' + U.fmtInt(wc) + ' ' + App.t('wordsUnit') +
              (s.createdAt ? ' · ' + fmtRecentDate(s.createdAt) : '') + '</div>' + (App.polish?.bar(s)||'') +
          '</div>' +
          '<button type="button" class="recent-story-del" data-action="remove-recent-story" data-id="' + U.esc(s.id) +
            '" title="' + App.t('removeFromRecent') + '">×</button>' +
        '</div>';
      }).join('');
    }
    if (host) host.innerHTML = html;
    if (aside) aside.innerHTML = html;
  }

  /* ═════════ عرض وتعديل كلمات القسم المختار (Deck Cards Modal) ═════════ */
  function renderDeckCardsList(deckId, search,page) {
    var listEl = U.getEl('deckCardsList');
    if (!listEl) return;
    var d = deckById(deckId);
    if (!d) return;

    var modalTitle = U.getEl('deckCardsModalTitle');
    var modalSub = U.getEl('deckCardsModalSub');
    var allCards = cardsOf(deckId).filter(function (c) { return !c.deletedAt; });
    var query = (search || '').trim().toLowerCase();

    var filtered = query ? allCards.filter(function (c) {
      return (c.front || '').toLowerCase().indexOf(query) >= 0 ||
             (c.back || '').toLowerCase().indexOf(query) >= 0 ||
             (c.example || '').toLowerCase().indexOf(query) >= 0 ||
             (c.exampleTranslation || '').toLowerCase().indexOf(query) >= 0;
    }) : allCards;

    if (modalTitle) modalTitle.textContent = (App.t('deckWordsTitle') || 'تعديل كلمات القسم') + ': ' + (d.icon ? d.icon + ' ' : '') + d.name;
    if (modalSub) {
      var totalText = (App.t('totalWords') || 'إجمالي الكلمات') + ': ' + U.fmtInt(allCards.length);
      var matchText = query ? ' (' + (App.t('matchingWords') || 'المطابقة') + ': ' + filtered.length + ')' : '';
      modalSub.textContent = totalText + matchText;
    }

    if (!filtered.length) {
      listEl.innerHTML = '<div class="empty-state" style="padding:24px 0;"><div class="empty-icon">🔍</div><div class="empty-title">' +
        (query ? (App.t('noResults') || 'لا نتائج') : (App.t('noCardsYet') || 'لا توجد بطاقات بعد')) +
        '</div></div>';
      return;
    }

    var html = '';
    const range=pageRange(filtered.length,page);
    filtered.slice(range.start,range.end).forEach(function (c) {
      var thumbHtml = c.imagePath
        ? '<div class="deck-card-thumb-wrap"><img class="deck-card-thumb" data-img-path="' + U.esc(c.imagePath) + '" alt="" /></div>'
        : '';
      html += '<div class="deck-card-item" id="deckCardItem_' + c.id + '" data-card-id="' + c.id + '">' +
        '<div class="deck-card-row">' +
          thumbHtml +
          '<div class="deck-card-info">' +
            '<div class="deck-card-front">' + cardFaceHtml(c, 'front') + '</div>' +
            '<div class="deck-card-back">' + cardFaceHtml(c, 'back') + '</div>' +
            (c.example ? '<div class="deck-card-ex" dir="ltr">💬 ' + App.germanColors.html(c.example, c.lang) + (c.exampleTranslation ? '<div class="deck-card-ex-tr" dir="rtl">' + U.esc(c.exampleTranslation) + '</div>' : '') + '</div>' : '') +
          '</div>' +
          '<div class="deck-card-actions">' +
            '<button type="button" class="deck-card-btn" data-action="edit-inline-card" data-id="' + c.id + '" title="' + App.t('edit') + '">' +
              '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>' +
              '<span>' + App.t('edit') + '</span>' +
            '</button>' +
            '<button type="button" class="deck-card-btn del" data-action="del-deck-card" data-id="' + c.id + '" title="' + App.t('delete') + '">' +
              '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>' +
            '</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    });

    listEl.innerHTML = html;
    pageControls(listEl,range,i=>renderDeckCardsList(deckId,search,i));
    loadDeckCardsThumbs();
  }

  function loadDeckCardsThumbs() { loadThumbs(U.getEl('deckCardsList')); }

  function renderAll(boot) {
    // Views refresh on entry. Never materialize hidden card lists.
    const view=App.state.lastView;
    const selection=App.selectToday();
    if(boot===true){
      U.getEl('deckPicker')?.classList.add('fk-library');
    }else{
      if(view==='home')renderHome(selection);
      if(view==='decks')renderDecks();
      if(view==='browse')renderBrowse();
      if(view==='search')renderSearch();
      if(view==='stats')renderStats();
      if(view==='stories')renderStoriesView();
    }
    renderDeckSelects();
    if(boot===true||view==='settings')renderSettings();
    var avail = totalDueAvailable(selection);
    var due = avail.due + avail.fresh;
    U.qsa('.nav-badge').forEach(function (b) { b.textContent = U.fmtInt(due); b.style.display = due > 0 ? '' : 'none'; });
    var st = U.qs('.streak-num');
    var sd = streakDays();
    if (st) st.textContent = U.fmtInt(sd) + ' ' + (sd === 1 ? App.t('day') : App.t('days'));
  }

  App.render = {
    renderAll: renderAll, renderHome: renderHome, renderDecks: renderDecks, renderBrowse: renderBrowse,
    renderSearch: renderSearch, renderStats: renderStats, renderBarChart: renderBarChart,
    renderStudyCard: renderStudyCard, renderSessionEnd: renderSessionEnd, renderDeckSelects: renderDeckSelects,
    renderDictation: renderDictation, hideDictation: hideDictation, renderDictationDone: renderDictationDone, /* المهمة 16 */
    renderStoriesView: renderStoriesView, renderDeckCardsList: renderDeckCardsList, renderRecentStories: renderRecentStories,
    fitFrontWord: fitFrontWord,
    fitBackSides: fitBackSides, /* (+26) تكييف خط الوجه الخلفي حسب كل جملة */
    toggleDeckKids: toggleDeckKids, /* (+32) طيّ/توسيع قائمة أقسام الملف الأم */
    renderColorRow: renderColorRow, renderEmojiRow: renderEmojiRow, renderSettings: renderSettings,
    renderAiModels: renderAiModels, syncModelModeUi: syncModelModeUi,
    updateLangLabels: updateLangLabels, updateTranslateBtnVisibility: updateTranslateBtnVisibility, fillVoiceSelect: fillVoiceSelect,
    updateKeyButtons: updateKeyButtons, fillUiLangSelect: fillUiLangSelect,
    deckById: deckById, cardsOf: cardsOf, dueCardsOf: dueCardsOf, newCardsOf: newCardsOf,
    updateRelearnSummary:updateRelearnSummary, renderStudyWait: renderStudyWait, updateUndoBtn: updateUndoBtn, applyRatingOrder: applyRatingOrder,
    streakDays: streakDays, totalDueAvailable: totalDueAvailable, intervalLabel: intervalLabel,
    pairStorySentences: pairStorySentences,
    splitIntoSentences: splitIntoSentences,
    pvModel: pvModel, pvHighlight: highlightExample, /* المهمة 13: المعاينة الحقيقية */
    /* (+T25) ألوان متوافقة مع السمة — تستعملها معاينة الإضافة في handlers */
    fxCol: fxCol, fxSoft: fxSoft, fxGlow: fxGlow
  };
})();
