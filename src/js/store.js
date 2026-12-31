/* Flashki — store.js : high-level data operations (all local).
   ⚠️ لا بذور إنتاجية: التطبيق يبدأ فارغاً 100% بعد Onboarding.
   بذور العرض التجريبي فقط في js/seed-demo.js — تُحمَّل ديناميكياً عند ?demo=1 في URL فقط.

   ═══ المهمة 04: فصل المفردة عن بطاقات المهارات ═══
   المعنى سجل واحد (meanings: اللغة، الصيغة المعجمية، الأصلية، الأمثلة، المصدر، الوسائط،
   معرفات Anki) والسؤال مهارة مستقلة (questions: فهم/كتابة/إنتاج/استماع) بحالة تكرار
   متباعدة خاصة به. جدول cards يبقى مرآة/ارتكازاً: صف لكل سؤال بنفس المعرف — يحفظ
   FK سجل المراجعات ومسار استيراد النسخ القديمة، وواجهة compat القديمة تعمل كما هي.
   قواعد اللغة خارج النواة (js/lang.js + js/lang/de.js) — لا اسم لغة هنا إلا عبر
   App.lang وملف المستخدم. المعانى لا تُدمج بتطابق النص أبداً — الهوية بالمعرف فقط. */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;
  var MIN = 60000;

  var DEFAULT_SETTINGS = {
    lang: 'ar', theme: 'sand', fontSize: 0, animations: true, germanColors: true, grammarMode: 'learning', grammarFeatures: {},
    fontAr: 'readex', fontLatin: 'inter',
    apiKey: '', model: 'gemini-3.6-flash', keyStatus: 'unchecked',
    /* المهمة 10: اختيار النموذج — auto: ترشيح وترتيب لكل مهمة من سجل النماذج؛
       manual: نموذج ثابت (settings.model) لا يتجاوزه التلقائي.
       costPolicy: 'any' (الافتراضي) أو 'cautious' — يفضّل النماذج ذات الأدلة.
       لا تُستنتج المجانية من الاسم ولا القدرات من رقم الإصدار أبداً. */
    modelMode: 'auto', costPolicy: 'any',
    ttsRate: 1, ttsRateNative: 1, autoTts: true,
    /* (+15) ترتيب أزرار التقييم: classic = الاختصارات القديمة (1=سهل … 4=صعب جداً)،
       anki = ترتيب Anki (1=نسيت … 4=سهل) */
    ratingOrder: 'classic',
    /* (+17، مُفعَّل كاملاً في 27) محرك الجدولة: FSRS هو الافتراضي للملفات الجديدة
       عبر ts-fsrs الموردة، وSM-2 الكلاسيكي يبقى قابلاً للاختيار من الإعدادات —
       الملفات القديمة تحفظ اختيارها كما هو (المصدر: blob الإعدادات المحفوظ).
       الهدف قابل للتغيير (0.70–0.99) وخطوات التعلم/إعادة التعلم نصية مثل Anki */
    algo: 'fsrs', fsrsRetention: 0.9, fsrsLearningSteps: '1m,10m', fsrsRelearningSteps: '10m',
    autoTwoSided: true, dailyNew: 20, studyHour: 4, learnAhead: 20, mixNew: true, notificationSound: true, aiCount: 'auto',
    /* المهمة 03: سقف قابل للضبط للفواصل الجديدة (يوم) — منعاً لتجاوز نطاق التواريخ */
    maxIntervalDays: 36500,
    cefrLevel: 'B1', translationAutoEnabled: true,
    /* المهمة 04: لا توليد تلقائي لجميع المهارات — مهارة الفهم فقط عند إضافة بطاقة،
       والبقية تُنشأ بطلب صريح (createQuestion) لا تلقائياً */
    autoGenerateSkills: false,
    /* صوت افتراضي لكل لغة (Edge TTS — تحقق حي) */
    tts_voice_ar: 'ar-MA-MounaNeural', tts_voice_en: 'en-US-JennyNeural',
    tts_voice_fr: 'fr-FR-DeniseNeural', tts_voice_es: 'es-ES-ElviraNeural',
    tts_voice_de: 'de-DE-KatjaNeural', tts_voice_tr: 'tr-TR-EmelNeural',
    tts_voice_ru: 'ru-RU-SvetlanaNeural', tts_voice_zh: 'zh-CN-XiaoxiaoNeural',
    tts_voice_ja: 'ja-JP-NanamiNeural', tts_voice_it: 'it-IT-ElsaNeural',
    tts_voice_pt: 'pt-PT-FernandaNeural',
    /* المهمة 16: «اكتب أحياناً» — تمرين كتابة متقطع داخل جلسة المراجعة.
       الافتراضي 20% بدايةً تجريبية بخُمس الفرص المؤهلة؛ القيم: 0 (إيقاف) / 10 / 20 / 30.
       التمرين لا يغيّر الجدولة ولا يسجل حدث مراجعة — تقييم البطاقة يثبت قبله. */
    dictationPct: 20
  };

  /* ملف المستخدم — يبنيه الـ Onboarding ويُعدَّل من الإعدادات */
  var DEFAULT_PROFILE = {
    name: '', nativeLang: 'ar', targetLang: 'en', uiLang: 'ar',
    cefrLevel: 'B1', onboardingCompletedAt: null
  };

  var SKILLS = ['comprehension', 'writing', 'production', 'listening'];
  var RATING_NAMES = { again: 1, hard: 2, good: 3, easy: 4 };

  function getProfile() {
    return App.db.kvGet('user_profile').then(function (v) {
      var p = Object.assign({}, DEFAULT_PROFILE, v || {});
      p.cefrLevel = p.cefrLevel || 'B1';
      return p;
    });
  }
  function saveProfile(p) { return App.db.kvSet('user_profile', p); }

  function saveAiGeneration(gen) {
    var rec = {
      id: gen.id || U.uid(), deckId: gen.deckId || null, sourceType: gen.sourceType || 'text',
      sourcePreview: gen.sourcePreview || '', cardsCount: gen.cardsCount || 0,
      promptUsed: gen.promptUsed || '', createdAt: gen.createdAt || Date.now()
    };
    return App.db.put('aiGens', rec).then(function () { return rec; });
  }

  var DECK_COLORS = ['#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#6366f1', '#ec4899', '#84cc16'];
  var DECK_EMOJIS = ['📚', '🧠', '💬', '🌍', '🧪', '🎨', '📐', '⚗️', '🎵', '🏛️', '💻', '⚡'];

  function getSettings() {
    return App.db.kvGet('settings').then(function (v) {
      var s = Object.assign({}, DEFAULT_SETTINGS, v || {});
      /* ترحيل fontSize القديم (0/1/2) → بكسلات (16/18/20) — النظام الجديد: px بين 14-24 */
      var fz = Number(s.fontSize);
      if (fz === 0 || fz === 1 || fz === 2) s.fontSize = [16, 18, 20][fz];
      if (!s.fontSize || s.fontSize < 14 || s.fontSize > 24) s.fontSize = 16;
      /* (+19ب) السمة والخطوط تُكتب متزامناً في localStorage عند كل تغيير — هي مصدر الحقيقة
         (حفظ kv غير متزامن وقد يسبقه تحديث الصفحة فيفقد الاختيار الأخير) */
      try {
        var lt = localStorage.getItem('flashki.theme');
        if (lt === 'light' || lt === 'dark' || lt === 'sand' || lt === 'stone' || lt === 'sage') s.theme = lt;
        var fa = localStorage.getItem('flashki.fontar'); if (fa && fa.length < 16) s.fontAr = fa;
        var fl = localStorage.getItem('flashki.fontlatin'); if (fl && fl.length < 16) s.fontLatin = fl;
      } catch (e0) {}
      return s;
    });
  }
  function saveSettings(s) { return App.db.kvSet('settings', s); }

  function getDecks() {
    return App.db.getAll('decks').then(function (d) { return (d || []).filter(function (x) { return !x.deletedAt; }).sort(function (a, b) { return a.createdAt - b.createdAt; }); });
  }
  function getReviews() {
    return App.db.getAll('reviews').then(function (r) { return r || []; });
  }

  /* ═════════ المهمة 33: المراجعات كسولة — لا تُحمل عند الإقلاع إلا عند الحاجة ═════════
     جدول reviews هو الأسرع نمواً (تاريخ كامل للمكتبة). الإقلاع لا يحمله بعد الآن:
     العدّادات والسلاسل والرسوم تقرأ تجميعات SQL (statsAggregates)، ومن يحتاج الصفوف
     فعلاً (الدراسة/الإحصاءات التفصيلية/دفتر الأخطاء) يستدعي ensureReviews — تحميل
     مرة واحدة مع كاش وعد. الكود القائم يعمل كما هو بعد التحميل (App.state.reviews). */
  var ensureReviewsPromise = null;
  var lastExternalRef = null;
  function ensureReviews() {
    if (App.state.reviewsLoaded === 'full') return Promise.resolve(App.state.reviews);
    /* (+33) الملء الخارجي مرجع: من عيّن App.state.reviews مباشرة بلا علم تحميل
       (مسارات الاختبارات وأدوات vm) تُعدّ مجموعته هي المعتمدة — لا استبدال من القاعدة.
       إن استُبدلت المصفوفة لاحقاً بمرجع جديد يُعاد التقييم (فارغة → تحميل من القاعدة). */
    if (App.state.reviewsLoaded === 'external') {
      if (App.state.reviews === lastExternalRef && (App.state.reviews || []).length > 0) {
        return Promise.resolve(App.state.reviews);
      }
      App.state.reviewsLoaded = undefined;
    }
    if (App.state.reviewsLoaded === undefined && (App.state.reviews || []).length > 0) {
      App.state.reviewsLoaded = 'external';
      lastExternalRef = App.state.reviews;
      return Promise.resolve(App.state.reviews);
    }
    if (ensureReviewsPromise) return ensureReviewsPromise;
    ensureReviewsPromise = App.db.getAll('reviews').then(function (rows) {
      App.state.reviews = rows || [];
      App.state.reviewsLoaded = 'full';
      ensureReviewsPromise = null;
      return App.state.reviews;
    }).catch(function (e) { ensureReviewsPromise = null; throw e; });
    return ensureReviewsPromise;
  }

  var aggCache = null, aggAt = 0, aggPending = null;
  var AGG_TTL = 30000;
  function statsAggregates(force) {
    if (!force && aggCache && Date.now() - aggAt < AGG_TTL) return Promise.resolve(aggCache);
    if (!force && aggPending) return aggPending;
    const pending = App.db.statsAggregates().then(function (a) {
      if (aggPending === pending) { aggCache = a; aggAt = Date.now(); }
      return a;
    }).finally(function () { if (aggPending === pending) aggPending = null; });
    aggPending = pending;
    return pending;
  }
  function lastAggregates() { return aggCache; }


  /* ═════════ المهمة 04: طبقة compat — واجهة البطاقة فوق (معنى + سؤال) ═════════ */

  /* إثراء صف المرآة بحقول السؤال — بلا سؤال تبقى البطاقة كما هي (قبل الترحيل/استيراد قديم) */
  function enrichCard(c, q) {
    if (!q) return c;
    c.skill = q.skill; c.direction = q.direction; c.ambiguous = !!q.ambiguous;
    c.holdUntil = q.holdUntil || null; c.meaningId = q.meaningId;
    c.promptLang = q.promptLang; c.answerLang = q.answerLang;
    if (q.hint) c.hint = q.hint; /* السؤال مصدر التلميح بعد الترحيل */
    return c;
  }

  function getCards() {
    return App.db.activeCards?App.db.activeCards():readCards(App.db.getAll('questions'));
  }
  function readCards(questions) {
    return Promise.all([App.db.getAll('cards'), questions]).then(function (r) {
      var qmap = {};
      (r[1] || []).forEach(function (q) { qmap[q.id] = q; });
      return (r[0] || []).filter(function (c) { return !c.deletedAt; })
        .map(function (c) { return enrichCard(c, qmap[c.id]); })
        .sort(function (a, b) { return a.createdAt - b.createdAt; });
    });
  }
  function getMeanings() {
    return App.db.getAll('meanings').then(function (m) {
      return (m || []).filter(function (x) { return !x.deletedAt; }).sort(function (a, b) { return a.createdAt - b.createdAt; });
    });
  }

  /* تركيب بطاقة compat من (معنى + سؤال) — مرجع واحد لعرض المحتوى حسب الاتجاه.
     اللغات من المعنى والسؤال، لا افتراضات ألمانية هنا. */
  function importedFace(m,id){
    const faces=m?.ankiFields?.[0]?.flashkiFaces;
    if(!Array.isArray(faces))return;
    const index=/-(\d+)$/.exec(id);
    return index?faces[Number(index[1])]:undefined;
  }
  App.importedFace=importedFace;
  function synthesizeCard(meaning, q) {
    var t2n = (q.direction || 't2n') !== 'n2t';
    var term = meaning.originalForm || meaning.lemma || '';
    var tr = meaning.translation || '';
    var ex0 = (meaning.examples && meaning.examples.length) ? meaning.examples[0] : null;
    var media = meaning.media || {};
    const face=importedFace(meaning,q.id);
    return {
      id: q.id, deckId: q.deckId || meaning.deckId,
      front: face?.front ?? (t2n ? term : tr),
      back: face?.back ?? (t2n ? tr : term),
      hint: q.hint || '',
      tags: meaning.tags || [],
      audioFront: t2n ? (media.audioTerm || undefined) : (media.audioNative || undefined),
      audioBack: t2n ? (media.audioNative || undefined) : (media.audioTerm || undefined),
      imagePath: media.image || null,
      generatedFrom: meaning.generatedFrom || null,
      lang: meaning.language, cefr: meaning.cefr || null,
      example: ex0 ? ex0.text : '',
      exampleTranslation: ex0 ? (ex0.translation || '') : '',
      srs: q.srs || App.srs.newState(),
      suspendedUntil: q.suspendedUntil, lastReviewAt: q.lastReviewAt,
      createdAt: q.createdAt, updatedAt: q.updatedAt, deletedAt: q.deletedAt || null,
      /* حقول المهمة 04 */
      meaningId: meaning.id, skill: q.skill || 'comprehension', direction: q.direction || 't2n',
      ambiguous: !!q.ambiguous, holdUntil: q.holdUntil || null,
      promptLang: q.promptLang, answerLang: q.answerLang,
      source: meaning.source || ''
    };
  }

  /* ═════════ المهمة 19: المكتبة الدائمة للقصص (جدول stories بمعرّفات ثابتة) ═════════
     الإدراج INSERT OR REPLACE — إعادة الترحيل أو الاستيراد لا تضاعف القصص أبداً.
     meta JSON يحمل موضع القراءة والجملة الصوتية والتعليقات والترجمات. */
  function storyRow(obj) {
    return {
      id: String(obj.id), title: obj.title || '', content: String(obj.content || ''),
      fmt: (obj.fmt === 'txt') ? 'txt' : 'md',
      createdAt: obj.createdAt || Date.now(), updatedAt: obj.updatedAt || obj.createdAt || Date.now(),
      meta: (obj.meta && typeof obj.meta === 'object') ? JSON.stringify(obj.meta) : (obj.meta || '{}'),
      source: obj.source || 'import'
    };
  }
  function listStories() {
    return App.db.getAll('stories').then(function (r) {
      return (r || []).map(function (s) { s.meta = parseMeta(s.meta); return s; })
        .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    });
  }
  function parseMeta(m) { try { return typeof m === 'string' ? (JSON.parse(m) || {}) : (m || {}); } catch (e) { return {}; } }
  function getStory(id) {
    return App.db.get('stories', id).then(function (s) { if (s) s.meta = parseMeta(s.meta); return s || null; });
  }
  function saveStory(story) {
    return App.db.runAtomic([stmtOf('stories', storyRow(story))]).then(function () { return story; });
  }
  function deleteStory(id) {
    App.storyWork?.stop?.(id);
    const pending=metaWrites.get(id)||Promise.resolve();
    return pending.catch(()=>{}).then(()=>App.db.runAtomic([{ sql: 'DELETE FROM stories WHERE id = ?', params: [String(id)] }]));
  }
  // A scroll, a translation and a comprehension result can finish together.
  // Read the latest row only after earlier patches for that story have settled.
  var metaWrites=new Map();
  function saveStoryMeta(id, patch, revision) {
    var pending=metaWrites.get(id)||Promise.resolve();
    var next=pending.catch(function(){}).then(function(){return getStory(id);}).then(function (s) {
      if (!s) throw new Error('story not found: ' + id);
      if(revision && s.content!==revision.expected)throw Error('Story changed during processing');
      if(revision && !revision.workOnly){
        s.title=revision.title;s.content=revision.content;s.source=revision.source||s.source;
        patch=Object.assign({},patch,{wordDetails:Object.assign({},s.meta.wordDetails,patch.wordDetails)});
      }
      s.meta = Object.assign({}, s.meta, patch);
      s.updatedAt = Date.now();
      return saveStory(s);
    });
    metaWrites.set(id,next);
    function done(){if(metaWrites.get(id)===next)metaWrites.delete(id);}
    next.then(done,done);
    return next;
  }
  /* عرض «القصص الأخيرة» من المكتبة (أول 10 بالتحديث الأحدث) بنفس شكل السجل القديم */
  function recentFromLibrary() {
    return (App.db.recentStories ? App.db.recentStories().then(rows=>rows.map(s=>({...s,meta:parseMeta(s.meta)}))) : listStories()).then(function (lib) {
      return lib.slice(0, 10).map(function (s) {
        return { id: s.id, title: s.title, story: s.content, createdAt: s.createdAt || s.updatedAt, source:s.source,meta: s.meta };
      });
    });
  }
  /* الترحيل الأحادي من localStorage: فشل قصة يترك أصلها كما هو ولا يمنع البقية،
     ونجاح الكل يعلّم المفتاح كي لا يعاد الفحص؛ المطابقة بالمعرّف تمنع التضاعف */
  var STORIES_MIG_KEY = 'flashki_stories_migrated_v1';
  function migrateRecentStories() {
    var legacy = [];
    try { legacy = JSON.parse(localStorage.getItem('flashki_recent_stories') || '[]') || []; } catch (e) { legacy = []; }
    try {
      var last = JSON.parse(localStorage.getItem('flashki_last_story') || 'null');
      if (last && last.story) legacy = [last].concat(legacy.filter(function (s) { return s && s.id !== last.id; }));
    } catch (e) {}
    if (!legacy.length) { try { localStorage.setItem(STORIES_MIG_KEY, '1'); } catch (e) {} return Promise.resolve({ migrated: 0, failed: 0, nothing: true }); }
    return App.db.getAll('stories').then(function (existing) {
      var have = {};
      (existing || []).forEach(function (s) { have[s.id] = 1; });
      var pending = legacy.filter(function (s) { return s && s.story && s.id && !have[s.id]; });
      if (!pending.length) { try { localStorage.setItem(STORIES_MIG_KEY, '1'); } catch (e) {} return Promise.resolve({ migrated: 0, failed: 0, nothing: true }); }
      var migrated = 0, failed = 0, failures = [];
      return pending.reduce(function (chain, s) {
        return chain.then(function () {
          /* (+21) الأسئلة ومحاولات المتعلم المحفوظة في meta السجل القديم تنتقل مع القصة —
             لا ضياع عند الترحيل إلى المكتبة الدائمة */
          var migMeta = Object.assign({},s.meta||{},{source:'recent',sentences:s.sentences||[],wordTranslations:s.wordTranslations||{},vocabulary:s.vocabulary||[],wordDetails:s.wordDetails||{},phrases:s.phrases||{}});
          if (s.meta && typeof s.meta === 'object') {
            if (s.meta.questions) migMeta.questions = s.meta.questions;
            if (s.meta.qAttempts) migMeta.qAttempts = s.meta.qAttempts;
          }
          return saveStory({ id: s.id, title: s.title || '', content: s.story, fmt: 'md', createdAt: s.createdAt || Date.now(), updatedAt: s.createdAt || Date.now(), meta: migMeta, source: 'recent' })
            .then(function () { migrated++; })
            .catch(function (e) { failed++; failures.push({ id: s.id, error: String((e && e.message) || e) }); /* الأصل بقي */ });
        });
      }, Promise.resolve()).then(function () {
        if (failed === 0) { try { localStorage.setItem(STORIES_MIG_KEY, '1'); } catch (e) {} }
        return { migrated: migrated, failed: failed, failures: failures };
      });
    });
  }

  function upStmt(table, row) {
    var b = App.db.buildUpsert(table, row);
    return { sql: b.sql, params: b.params };
  }
  function stmtOf(table, obj) { return upStmt(table, App.db.buildRow(table, obj)); }

  /* لغة الموجّه والإجابة حسب الاتجاه: t2n يسأل بلغة الهدف، n2t يسأل بلغة الأم */
  function langsForDir(targetLang, nativeLang, dir) {
    var langs = App.lang.fieldsFor(targetLang, nativeLang);
    return dir === 'n2t'
      ? { promptLang: langs.answerLang, answerLang: langs.promptLang }
      : { promptLang: langs.promptLang, answerLang: langs.answerLang };
  }

  /* ── إنشاء بطاقة جديدة = معنى واحد + سؤال فهم واحد + مرآة (لا توليد بقية المهارات) ── */
  function newCardRows(card, now) {
    var profile = (App.state && App.state.profile) || {};
    var lang = card.lang || profile.targetLang || 'en';
    var native = profile.nativeLang || 'ar';
    var dir = card.direction || (App.lang.directionFromSides(card.front, card.back) || 't2n');
    var t2n = dir !== 'n2t';
    var term = t2n ? card.front : card.back;   /* الصيغة كما أدخلها المستخدم */
    var tr = t2n ? card.back : card.front;
    var langs = langsForDir(lang, native, dir);
    var mid = 'm_' + card.id;
    var meaning = {
      id: mid, deckId: card.deckId, language: lang,
      lemma: term, originalForm: term, translation: tr,
      notes: card.notes || '', tags: card.tags || [], cefr: card.cefr || null,
      examples: card.example ? [{ id: 'ex_' + card.id + '_0', lang: lang, text: card.example, translation: card.exampleTranslation || '', source: 'manual' }] : [],
      source: card.source || 'manual', generatedFrom: card.generatedFrom || null,
      media: {
        audioTerm: t2n ? (card.audioFront || null) : (card.audioBack || null),
        audioNative: t2n ? (card.audioBack || null) : (card.audioFront || null),
        image: card.imagePath || null
      },
      ankiNoteId: card.ankiNoteId || null, ankiGuid: card.ankiGuid || null,
      ankiModel: card.ankiModel || null, ankiFields: card.ankiFields || [],
      createdAt: card.createdAt || now, updatedAt: now, deletedAt: card.deletedAt || null
    };
    var qObj = {
      id: card.id, meaningId: mid, deckId: card.deckId,
      skill: card.skill || 'comprehension',   /* مهارة واحدة فقط عند الإنشاء — المهمة 04 */
      direction: dir, promptLang: langs.promptLang, answerLang: langs.answerLang,
      ambiguous: !!card.ambiguous, hint: card.hint || '', holdUntil: card.holdUntil || null,
      ankiCardId: card.ankiCardId || null, ankiDeckName: card.ankiDeckName || null,
      srs: card.srs || App.srs.newState(card.createdAt || now),
      suspendedUntil: card.suspendedUntil || null, lastReviewAt: card.lastReviewAt || null,
      createdAt: card.createdAt || now, updatedAt: now, deletedAt: card.deletedAt || null
    };
    var mirror = synthesizeCard(meaning, qObj);
    return {mirror,meaning,native,statements:[stmtOf('meanings',meaning),stmtOf('questions',qObj),stmtOf('cards',mirror)]};
  }

  function saveStoryCards(cards){
    const now=Date.now();
    const rows=cards.map(card=>newCardRows(card,now));
    return App.db.runAtomic(rows.flatMap(row=>row.statements)).then(()=>{
      for(const row of rows)App.ai?.queueExample?.(row.mirror,row.meaning,row.native);
      return rows.map(row=>row.mirror);
    });
  }

  function createFromCard(card,now){
    const {mirror,meaning,native,statements}=newCardRows(card,now);
    return App.db.runAtomic(statements).then(()=>{
      if(card.source==='story')App.ai?.queueExample?.(mirror,meaning,native);
      return mirror;
    });
  }

  /* ── تعديل بطاقة قائمة: المحتوى يذهب للمعنى (المشترك) والمواعيد لا تُلمس ──
     تعديل المثال ينتشر لكل أسئلة المعنى المرتبطة دون تغيير أي موعد (اختبار القبول 2) */
  function updateFromCard(card, q, now) {
    return App.db.get('meanings', q.meaningId).then(function (meaning) {
      if (!meaning) return createFromCard(card, now); /* أمان — سؤال بلا معنى */
      var t2n = q.direction !== 'n2t';
      if (card.front != null || card.back != null) {
        meaning.lemma = t2n ? card.front : card.back;
        meaning.originalForm = t2n ? card.front : card.back;
        meaning.translation = t2n ? card.back : card.front;
      }
      if (card.tags != null) meaning.tags = card.tags;
      if (card.cefr !== undefined) meaning.cefr = card.cefr;
      /* المثال: أول عنصر يُحدَّث في مكانه — معرف المثال ثابت، لا مواعيد تتغير */
      var exs = meaning.examples || [];
      if (card.example != null) {
        if (exs.length) {
          exs[0].text = card.example;
          exs[0].translation = card.exampleTranslation || '';
          exs[0].lang = exs[0].lang || meaning.language;
        } else if (card.example) {
          exs.push({ id: 'ex_' + q.id + '_0', lang: meaning.language, text: card.example, translation: card.exampleTranslation || '', source: 'manual' });
        }
      }
      var media = meaning.media || {};
      if (card.audioFront !== undefined) { if (t2n) media.audioTerm = card.audioFront; else media.audioNative = card.audioFront; }
      if (card.audioBack !== undefined) { if (t2n) media.audioNative = card.audioBack; else media.audioTerm = card.audioBack; }
      if (card.imagePath !== undefined) media.image = card.imagePath;
      meaning.media = media;
      meaning.updatedAt = now;

      var qObj = {
        id: q.id, meaningId: q.meaningId, deckId: card.deckId || q.deckId, skill: q.skill,
        direction: q.direction, promptLang: q.promptLang, answerLang: q.answerLang,
        ambiguous: (card.ambiguous !== undefined) ? !!card.ambiguous : q.ambiguous,
        hint: (card.hint != null) ? card.hint : q.hint,
        holdUntil: (card.holdUntil !== undefined) ? card.holdUntil : q.holdUntil,
        ankiCardId: card.ankiCardId || q.ankiCardId, ankiDeckName: card.ankiDeckName || q.ankiDeckName,
        srs: card.srs || q.srs,  /* المواعيد تُعدَّل يدوياً فقط إن قُدمت صراحة */
        suspendedUntil: (card.suspendedUntil !== undefined) ? card.suspendedUntil : q.suspendedUntil,
        lastReviewAt: q.lastReviewAt,
        createdAt: q.createdAt, updatedAt: now
      };
      /* إعادة مواءمة محتوى مرايا كل أسئلة المعنى من المعنى المعدَّل — الحالة الزمنية للشقيقة بلا تغيير */
      return App.db.getAll('questions').then(function (allQ) {
        var statements = [stmtOf('meanings', meaning), stmtOf('questions', qObj)];
        (allQ || []).forEach(function (sq) {
          if (sq.meaningId !== q.meaningId || sq.deletedAt) return;
          var mrow = (sq.id === q.id) ? qObj : sq;
          var syn = synthesizeCard(meaning, mrow);
          syn.updatedAt = now;
          statements.push(stmtOf('cards', syn));
        });
        return App.db.runAtomic(statements).then(function () { return synthesizeCard(meaning, qObj); });
      });
    });
  }

  function saveCard(card) {
    var now = Date.now();
    return App.db.get('questions', card.id).then(function (q) {
      if (!q) return createFromCard(card, now);
      return updateFromCard(card, q, now);
    });
  }

  function saveMeaning(m) {
    /* حفظ معنى مباشر — بلا دمج بتطابق النص: الهوية بالمعرف حصراً (المهمة 04) */
    var now = Date.now();
    var rec = Object.assign({}, m, { updatedAt: now });
    return App.db.put('meanings', rec).then(function () {
      /* مواءمة مرايا أسئلة هذا المعنى مع المحتوى الجديد — بلا لمس الحالة الزمنية */
      return App.db.getAll('questions').then(function (allQ) {
        var statements = [];
        (allQ || []).forEach(function (sq) {
          if (sq.meaningId !== rec.id || sq.deletedAt) return;
          var syn = synthesizeCard(rec, sq);
          syn.updatedAt = now;
          statements.push(stmtOf('cards', syn));
        });
        if (!statements.length) return rec;
        return App.db.runAtomic(statements).then(function () { return rec; });
      });
    });
  }

  /* إنشاء سؤال مهارة جديد على معنى قائم — بطلب صريح فقط (لا توليد تلقائي: المهمة 04) */
  function createQuestion(meaningId, opts) {
    opts = opts || {};
    return App.db.get('meanings', meaningId).then(function (meaning) {
      if (!meaning || meaning.deletedAt) throw new Error('المعنى غير موجود: ' + meaningId);
      if (!opts.skill || SKILLS.indexOf(opts.skill) < 0) throw new Error('مهارة غير معروفة: ' + opts.skill);
      var now = Date.now();
      var qid = opts.id || U.uid();
      var dir = opts.direction || 't2n';
      var langs = langsForDir(meaning.language, ((App.state && App.state.profile) || {}).nativeLang || 'ar', dir);
      var qObj = {
        id: qid, meaningId: meaningId, deckId: meaning.deckId, skill: opts.skill,
        direction: dir, promptLang: langs.promptLang, answerLang: langs.answerLang,
        ambiguous: !!opts.ambiguous, hint: opts.hint || '', holdUntil: opts.holdUntil || null,
        ankiCardId: opts.ankiCardId || null, ankiDeckName: opts.ankiDeckName || null,
        srs: App.srs.newState(now), createdAt: now, updatedAt: now
      };
      var mirror = synthesizeCard(meaning, qObj);
      return App.db.runAtomic([stmtOf('questions', qObj), stmtOf('cards', mirror)])
        .then(function () { return synthesizeCard(meaning, qObj); });
    });
  }

  function deleteQuestion(id) {
    /* حذف ناعم لسؤال واحد — المعنى يبقى (المفردة لا تضيع بموت سؤال) */
    var now = Date.now();
    return App.db.get('questions', id).then(function (q) {
      if (!q) return;
      q.deletedAt = now; q.updatedAt = now;
      return App.db.get('cards', id).then(function (mirror) {
        var st = [stmtOf('questions', q)];
        if (mirror) { mirror.deletedAt = now; mirror.updatedAt = now; st.push(stmtOf('cards', mirror)); }
        return App.db.runAtomic(st);
      });
    });
  }

  /* ═════════ السلة (حذف ناعم) — الأقسام والبطاقات والمعانى والأسئلة معاً ═════════ */
  // Group one trash operation under its root. Read only the fields displayed in the bin.
  async function loadTrash() {
    const decks = await App.db.getAll('decks');
    const hidden = new Set(decks.filter(d=>d.deletedAt).map(d=>d.id));
    const roots = decks.filter(d=>d.deletedAt && !hidden.has(d.parentId));
    const cards = await App.db._raw.all(
      'SELECT c.id,c.deck_id AS deckId,c.front,c.back,c.deleted_at AS deletedAt FROM cards c JOIN decks d ON d.id=c.deck_id WHERE c.deleted_at IS NOT NULL AND d.deleted_at IS NULL');
    return [roots,cards];
  }
  function saveDeck(deck, settings) {
    if(!settings)return App.db.put('decks',deck);
    return App.db.runAtomic([stmtOf('decks',deck),{
      sql:'INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)',params:['settings',JSON.stringify(settings)]
    }]);
  }

  function deckBranch(decks, id, stamp=null) {
    const kids=new Map(), ids=new Set(), queue=[id];
    for(const d of decks){
      if((d.deletedAt||null)!==stamp) continue;
      if(!kids.has(d.parentId))kids.set(d.parentId,[]);
      kids.get(d.parentId).push(d.id);
    }
    for(let i=0;i<queue.length;i++){
      const next=queue[i];
      if(ids.has(next))continue;
      ids.add(next);
      for(const child of (kids.get(next)||[]))queue.push(child);
    }
    return ids;
  }
  async function changeDeckTree(id, action, expected) {
    const decks=await App.db.getAll('decks');
    const root=decks.find(d=>d.id===id);
    const ar=App.state.lang==='ar';
    const stale=ar?'تغيّرت الأقسام. أعد فتح المكتبة وحاول مرة أخرى.':'Decks changed. Refresh and retry.';
    if(!root || (action==='trash' ? root.deletedAt : !root.deletedAt))throw Error(stale);
    const stamp=root.deletedAt||null;
    const ids=deckBranch(decks,id,stamp);
    if(expected && (expected.size!==ids.size || [...ids].some(k=>!expected.has(k))))throw Error(stale);
    if(stamp && decks.some(d=>d.id===root.parentId && d.deletedAt))throw Error(stale);
    if(action==='purge' && decks.some(d=>ids.has(d.parentId) && !ids.has(d.id)))
      throw Error(ar?'استعد الشجرة أولًا ثم أفرغ الأقسام المحذوفة سابقًا بشكل منفصل.':'Restore the tree before removing previously trashed subdecks separately.');
    const keys=[...ids], statements=[];
    let now=Date.now();
    const used=new Set(decks.map(d=>d.deletedAt));
    while(used.has(now))now++;
    // One transaction across all chunks. Do not rewrite images, settings or scheduling fields.
    for(let i=0;i<keys.length;i+=300) {
      const part=keys.slice(i,i+300);
      const list='('+part.map(()=>'?').join(',')+')';
      if(action==='purge') {
        statements.push({sql:'DELETE FROM reviews WHERE card_id IN (SELECT id FROM cards WHERE deck_id IN '+list+')',params:part});
      }
      for(const table of ['questions','meanings','cards','decks']){
        const where=(table==='decks'?'id':'deck_id')+' IN '+list;
        if(action==='purge'){
          statements.push({sql:'DELETE FROM '+table+' WHERE '+where,params:part});
        }else if(action==='trash'){
          statements.push({sql:'UPDATE '+table+' SET deleted_at=? WHERE deleted_at IS NULL AND '+where,params:[now,...part]});
        }else{
          statements.push({sql:'UPDATE '+table+' SET deleted_at=NULL WHERE deleted_at=? AND '+where,params:[stamp,...part]});
        }
      }
    }
    await App.db.runAtomic(statements);
    return ids;
  }
  function deleteDeck(id,expected){return changeDeckTree(id,'trash',expected);}
  function restoreDeck(id){return changeDeckTree(id,'restore');}
  function purgeDeck(id){return changeDeckTree(id,'purge');}

  function deleteCard(id) {
    /* حذف ناعم للمعنى وكل أسئلته ومراياها — الصوتيات تبقى حتى الحذف الفعلي */
    var now = Date.now();
    return App.db.get('questions', id).then(function (q) {
      if (!q) {
        var card = null;
        (App.state.cards || []).forEach(function (c) { if (c.id === id) card = c; });
        if (card) { card.deletedAt = now; return App.db.put('cards', card); }
        return null;
      }
      return Promise.all([App.db.getAll('questions'), App.db.getAll('cards')]).then(function (r) {
        var ops = [];
        var qIds = {};
        r[0].forEach(function (sq) {
          if (sq.meaningId === q.meaningId && !sq.deletedAt) { sq.deletedAt = now; sq.updatedAt = now; ops.push(App.db.put('questions', sq)); qIds[sq.id] = 1; }
        });
        r[1].forEach(function (c) {
          if (qIds[c.id] && !c.deletedAt) { c.deletedAt = now; c.updatedAt = now; ops.push(App.db.put('cards', c)); }
        });
        return App.db.get('meanings', q.meaningId).then(function (m) {
          if (m) { m.deletedAt = now; m.updatedAt = now; ops.push(App.db.put('meanings', m)); }
          return Promise.all(ops);
        });
      });
    });
  }
  function restoreCard(id) {
    return App.db.get('questions', id).then(function (q) {
      if (!q) {
        return App.db.get('cards', id).then(function (card) {
          if (!card) return;
          card.deletedAt = null;
          return App.db.put('cards', card);
        });
      }
      var trashedAt = q.deletedAt;
      return Promise.all([App.db.getAll('questions'), App.db.getAll('cards')]).then(function (r) {
        var ops = [];
        var qIds = {};
        r[0].forEach(function (sq) {
          if (sq.meaningId === q.meaningId && sq.deletedAt === trashedAt) { sq.deletedAt = null; ops.push(App.db.put('questions', sq)); qIds[sq.id] = 1; }
        });
        r[1].forEach(function (c) { if (qIds[c.id]) { c.deletedAt = null; ops.push(App.db.put('cards', c)); } });
        return App.db.get('meanings', q.meaningId).then(function (m) {
          if (m && m.deletedAt === trashedAt) { m.deletedAt = null; ops.push(App.db.put('meanings', m)); }
          return Promise.all(ops);
        });
      });
    });
  }
  function purgeCard(id) {
    return App.db.get('questions', id).then(function (q) {
      var ops = [App.db.del('cards', id)];
      (App.state.reviews || []).forEach(function (r) { if (r.cardId === id) ops.push(App.db.del('reviews', r.id)); });
      if (q) {
        return App.db.getAll('questions').then(function (allQ) {
          var qIds = {};
          allQ.forEach(function (sq) { if (sq.meaningId === q.meaningId) { qIds[sq.id] = 1; ops.push(App.db.del('questions', sq.id)); } });
          (App.state.reviews || []).forEach(function (r) { if (qIds[r.cardId]) ops.push(App.db.del('reviews', r.id)); });
          ops.push(App.db.del('meanings', q.meaningId));
          return Promise.all(ops);
        });
      }
      return Promise.all(ops);
    });
  }

  function logReview(cardId, deckId, rating, durationMs) {
    var r = { cardId: cardId, deckId: deckId, rating: rating, ts: Date.now(), durationMs: durationMs || 0 };
    return App.db.add('reviews', r).then(function (id) { r.id = id; return r; });
  }

  /* ═════════ ذرية المراجعة (المهمة 04): حالة السؤال + مرآته + السجل + أخّر الشقيقة ═════════
     card هنا بطاقة compat — srs فيها محسوبة أصلاً في app.js. بطاقة بلا سؤال (لم تُرحَّل)
     تسلك المسار الذري القديم. الأسئلة الشقيقة (نفس المعنى) المستحقة اليوم تؤجل لغد،
     والجديدة تُحبس من الإدخال اليوم — كي لا يكشف تقييم سؤال إجابة شقيقه اليوم. */
  function rateCard(card, review) {
    var now = Date.now();
    return App.db.get('questions', card.id).then(function (q) {
      if (!q) {
        /* مسار قديم — بطاقة بلا صف سؤال (استيراد قديم لم يُرحَّل بعد أو اختبارات سابقة) */
        return App.db.rateAtomic(card, review).then(function (id) {
          return Object.assign({}, review, { id: id, siblings: [], siblingSnaps: [] });
        });
      }
      var tomorrow = U.studyStart(now,true);
      var todayEnd = tomorrow - 1;
      return App.db.getAll('questions').then(function (allQ) {
        var sibSnaps = [], sibOps = [];
        (allQ || []).forEach(function (s) {
          if (s.meaningId !== q.meaningId || s.id === q.id || s.deletedAt) return;
          var srs = s.srs || {};
          if (srs.status === 'new') {
            if (s.holdUntil && s.holdUntil > now) return; /* محبوسة من سابق — بلا تغيير ولا لقطة */
            sibSnaps.push({ id: s.id, due: srs.due, holdUntil: s.holdUntil || null, updatedAt: s.updatedAt });
            sibOps.push({ id: s.id, due_date: srs.due, hold_until: tomorrow, updated_at: now });
          } else if (srs.status !== 'suspended' && !(s.suspendedUntil > now)) {
            if (srs.due > todayEnd || srs.due >= tomorrow) return; /* موعدها ليس اليوم أصلاً */
            sibSnaps.push({ id: s.id, due: srs.due, holdUntil: s.holdUntil || null, updatedAt: s.updatedAt });
            /* (+17) في وضع FSRS الموعد يديره المحرك من السجل — تُحفظ مواعيد الشقيقة
               كما هي ويُكتفى بحبسها اليوم منعاً لتسريب الإجابة (لا كتابة موعد SM-2) */
            var keepDue = App.engine && App.engine.name() === 'fsrs';
            sibOps.push({ id: s.id, due_date: keepDue ? srs.due : tomorrow, hold_until: keepDue ? tomorrow : (s.holdUntil || null), updated_at: now });
          }
        });
        var qRow = App.db.buildRow('questions', {
          id: q.id, meaningId: q.meaningId, deckId: card.deckId || q.deckId, skill: q.skill,
          direction: q.direction, promptLang: q.promptLang, answerLang: q.answerLang,
          ambiguous: (card.ambiguous !== undefined) ? card.ambiguous : q.ambiguous,
          hint: q.hint, holdUntil: q.holdUntil,
          ankiCardId: q.ankiCardId, ankiDeckName: q.ankiDeckName,
          srs: card.srs,
          suspendedUntil: (card.suspendedUntil !== undefined) ? card.suspendedUntil : q.suspendedUntil,
          lastReviewAt: now, createdAt: q.createdAt, updatedAt: now
        });
        return App.db.rateQuestionAtomic(qRow, review, sibOps).then(function (res) {
          var r = Object.assign({}, review, { id: res.reviewId });
          r.siblings = res.siblings || [];       /* الشقيقة بعد التعديل — لتطبيق الذاكرة */
          r.siblingSnaps = sibSnaps;             /* الشقيقة قبل التعديل — للتراجع */
          r.duplicate = !!res.duplicate;
          return r;
        });
      });
    });
  }

  /* المهمة 03+04 — تراجع واحد: حذف حدث المراجعة الملغى + استعادة حالة السؤال ومرآته
     + استعادة مواعيد الشقيقة كما كانت قبل التقييم — لا أثر إطلاقاً للحدث الملغى.
     هوية المسار تُقرأ من صف السؤال الفعلي في القاعدة (لا من حقول اللقطة المعروضة —
     قد تكون لقطة عرض معكوسة للملتبس بلا حقول النموذج) */
  function undoLastReview(u) {
    if (!u || !u.reviewUid || !u.cardSnap) return Promise.reject(new Error('لا يوجد حدث للتراجع'));
    var snap = u.cardSnap;
    return App.db.get('questions', snap.id).then(function (qRow) {
      if (qRow) {
        /* مسار النموذج الجديد — الحالة الزمنية من اللقطة (قبل التقييم) وبقية الحقول من صف السؤال */
        var qObj = {
          id: qRow.id, meaningId: qRow.meaningId, deckId: snap.deckId || qRow.deckId, skill: qRow.skill,
          direction: qRow.direction, promptLang: qRow.promptLang, answerLang: qRow.answerLang,
          ambiguous: (snap.ambiguous !== undefined) ? !!snap.ambiguous : qRow.ambiguous,
          hint: (snap.hint != null) ? snap.hint : qRow.hint,
          holdUntil: (snap.holdUntil !== undefined) ? snap.holdUntil : qRow.holdUntil,
          ankiCardId: qRow.ankiCardId, ankiDeckName: qRow.ankiDeckName,
          srs: snap.srs || qRow.srs,
          suspendedUntil: (snap.suspendedUntil != null) ? snap.suspendedUntil : qRow.suspendedUntil,
          lastReviewAt: snap.lastReviewAt || null,
          createdAt: qRow.createdAt, updatedAt: snap.updatedAt || Date.now()
        };
        return App.db.get('meanings', qRow.meaningId).then(function (meaning) {
          /* المرآة تُعاد من (المعنى + السؤال) — لا من نص اللقطة المعروضة (قد تكون قلب عرض ملتبس) */
          var cRow = null;
          if (meaning) {
            cRow = App.db.buildRow('cards', synthesizeCard(meaning, qObj));
          }
          return App.db.undoAtomic({
            reviewUid: u.reviewUid, questionRow: App.db.buildRow('questions', qObj), cardRow: cRow,
            siblings: (u.siblingSnaps || []).map(function (s) {
              return { id: s.id, due_date: s.due, hold_until: s.holdUntil, updated_at: s.updatedAt };
            })
          });
        });
      }
      /* مسار قديم (بطاقات بلا صف سؤال — اختبارات المهام 01-03) */
      return App.db.undoAtomic({ reviewUid: u.reviewUid, cardRow: App.db.buildRow('cards', snap) });
    });
  }

  async function getNewIntro() {
    const v=await App.db.kvGet('newIntro');
    const date=U.studyKey(), start=U.studyStart();
    if(!v || (v.date!==date && v.date!==U.todayKey()))return {date,count:0};
    if(!v.ids?.length)return v.date===date?v:{date,count:0};
    if(v.dayStart===start && v.date===date)return v;
    // Old counters started at midnight. Exclude an ID only if its first rating
    // proves it was introduced before the configured study day.
    const times=new Map(v.shown||[]);
    if(v.dayStart==null){
      for(let i=0;i<v.ids.length;i+=400){
        const ids=v.ids.slice(i,i+400);
        const first=await App.db._raw.all('SELECT card_id,MIN(reviewed_at) AS ts FROM reviews WHERE card_id IN ('+
          ids.map(()=>'?').join(',')+') GROUP BY card_id',ids);
        for(const row of first)times.set(row.card_id,row.ts);
      }
    }
    const ids=v.ids.filter(id=>(times.get(id)??start)>=start);
    return {date,dayStart:start,ids,count:Math.max(0,v.count-v.ids.length+ids.length),
      shown:ids.map(id=>[id,times.get(id)??start])};
  }
  function saveNewIntro(v) { return App.db.kvSet('newIntro', {...v,dayStart:U.studyStart()}); }

  /* ═════════ المهمة 16: سجل الكتابة المتقطعة — kv بنمط سجلات التدريب التكيفي ═════════
     المحاولة الأولى (first) والتلميح (hint) والتصحيح (correction) وأنواع أخرى منفصلة
     بنوع كل قيد؛ يسافر ضمن النسخة الاحتياطية (exportData kv) ويمسحه المسح الكامل. */
  function getWritingLog() { return App.db.kvGet('flashki_writing_log_v1').then(function (v) { return v || []; }); }
  function saveWritingLog(log) { return App.db.kvSet('flashki_writing_log_v1', log || []); }

  /* ═════════ المهمة 02/04: النسخ الاحتياطي الكامل (v3) والاستعادة الذرية والمسح الآمن ═════════
     v3 = meanings + questions + المرايا + كل ما في v2. استيراد v1/v2 يبقى مدعوماً:
     يُعاد بناء الجداول الجديدة بعد الاستعادة بالترحيل الحتمي (m_<cardId>) فيُستورد
     نفس الملف القديم مرتين دون أي مضاعفة. */
  function exportData() {
    var raws = App.db._raw;
    const questions=App.db.getAll('questions');
    return Promise.all([
      getDecks(), readCards(questions), getReviews(), App.db.kvGet('settings'), getProfile(),
      raws.all('SELECT * FROM ai_generations'),
      raws.all('SELECT * FROM sessions'),
      App.db.audioRows?App.db.audioRows():raws.all('SELECT * FROM audio_cache'),
      App.db.kvGet('newIntro'),
      App.db.getAll('meanings'), questions, listStories(),
      /* (+23) سجل الأخطاء المكتوبة وحالة المقترحات داخل النسخة الاحتياطية */
      App.db.kvGet('flashki_diag_written_v1'), App.db.kvGet('flashki_diag_suggestions_v1'),
      /* (+24) سجلا التعرّض القريب ومحاولات التدريب التكيفي داخل النسخة الاحتياطية */
      App.db.kvGet('flashki_adaptive_exposures_v1'), App.db.kvGet('flashki_adaptive_attempts_v1'),
      /* (+25) سجلات التجارب المحلية (تقييم الظل وتصميما التجربتين) داخل النسخة الاحتياطية */
      App.db.kvGet('flashki_exp_shadow_v1'), App.db.kvGet('flashki_exp_close_v1'), App.db.kvGet('flashki_exp_story_v1'),
      /* (+16) سجل الكتابة المتقطعة (المحاولة الأولى والتلميح والتصحيح) داخل النسخة الاحتياطية */
      App.db.kvGet('flashki_writing_log_v1'), App.db.kvGet('flashki_learn_v1')
    ]).then(function (r) {
      var settings = Object.assign({}, r[3] || {});
      delete settings.apiKey; /* never export the API key */
      var profile = Object.assign({}, r[4] || {});
      var kv = {};
      if (r[8]) kv.newIntro = r[8];
      /* (+23) مفاتيح التشخيص تنتقل ضمن kv — مسار الاستعادة العام يكتبها كما هي */
      if (r[12]) kv.flashki_diag_written_v1 = r[12];
      if (r[13]) kv.flashki_diag_suggestions_v1 = r[13];
      /* (+24) مفاتيح التكيف تنتقل ضمن kv بالمسار العام نفسه */
      if (r[14]) kv.flashki_adaptive_exposures_v1 = r[14];
      if (r[15]) kv.flashki_adaptive_attempts_v1 = r[15];
      /* (+25) مفاتيح التجارب تنتقل ضمن kv بالمسار العام نفسه */
      if (r[16]) kv.flashki_exp_shadow_v1 = r[16];
      if (r[17]) kv.flashki_exp_close_v1 = r[17];
      if (r[18]) kv.flashki_exp_story_v1 = r[18];
      /* (+16) سجل الكتابة المتقطعة ينتقل ضمن kv بالمسار العام نفسه */
      if (r[19]) kv.flashki_writing_log_v1 = r[19];
      if (r[20]) kv.flashki_learn_v1 = r[20];
      var activeIds = new Set(r[1].map(function(c){return c.id;}));
      return {
        app: 'Flashki', version: 3, exportedAt: new Date().toISOString(),
        /* المهمة 04: سجلات المعنى والأسئلة — المحذوف ناعماً يبقى محلياً فقط (سياسة v2 نفسها
           للبطاقات): صف الأسئلة المصدَّر يجب أن تكون مرايا صفوفه موجودة وإلا انكسر FK
           السجل (reviews.card_id → cards.id) عند الاستعادة في قاعدة نظيفة */
        meanings: r[9].filter(function (m) { return !m.deletedAt; }),
        questions: r[10].filter(function (q) { return !q.deletedAt; }),
        decks: r[0], cards: r[1], reviews: r[2].filter(function(rv){return activeIds.has(rv.cardId);}),
        /* المهمة 19: المكتبة الدائمة للقصص ضمن النسخة الاحتياطية — ميتا فيها موضع القراءة والتعليقات */
        stories: (r[11] || []).map(function (st) { return App.store.storyRow(st); }),
        aiGens: r[5], sessions: r[6], audioCache: r[7], kv: kv,
        settings: settings, profile: profile
      };
    });
  }

  async function exportWithAudio(data) {
    /* cards may hold Blob audio or relative path images — convert to base64 for JSON export */
    function convert(c) {
      var out = Object.assign({}, c), p1 = Promise.resolve(), p2 = Promise.resolve(), p3 = Promise.resolve();
      if (c.audioFront instanceof Blob) p1 = U.blobToDataURL(c.audioFront).then(function (d) { out.audioFront = d; });
      if (c.audioBack instanceof Blob) p2 = U.blobToDataURL(c.audioBack).then(function (d) { out.audioBack = d; });
      if (c.imagePath && !App.deckMedia?.ref(c.imagePath) && c.imagePath.indexOf('data:') !== 0 && App.handlers && App.handlers.imagePathToSrc) {
        p3 = App.handlers.imagePathToSrc(c.imagePath).then(function (src) {
          if (src) out.imagePath = src;
        }).catch(function () {});
      }
      return Promise.all([p1, p2, p3]).then(function () { return out; });
    }
    const cards=data.cards;
    for(let i=0;i<cards.length;i+=32){
      const batch=await Promise.all(cards.slice(i,i+32).map(convert));
      batch.forEach((card,j)=>{cards[i+j]=card;});
      if(i%512===0&&i)await new Promise(resolve=>setTimeout(resolve,0));
    }
      var images=new Map(cards.filter(c=>c.meaningId && c.imagePath).map(c=>[c.meaningId,c.imagePath]));
      (data.meanings||[]).forEach(function(m){
        if(images.has(m.id))m.media=Object.assign({},m.media,{image:images.get(m.id)});
      });
    return data;
  }

  /* ── المعاينة: تحقق بلا كتابة — بنية الملف والسجلات والوسائط والروابط ── */
  function validRating(v) { return v === 1 || v === 2 || v === 3 || v === 4 || RATING_NAMES[v] != null; }
  function normRating(v) { return typeof v === 'number' ? v : (RATING_NAMES[v] || 3); }
  function validDataUrl(v) { return App.deckMedia?.ref(v) || typeof v === 'string' && /^data:[a-z]+\/[a-z0-9.+-]+;base64,/.test(v); }

  function previewImport(json) {
    var rep = {
      ok: false, error: '', version: 0,
      counts: { decks: 0, cards: 0, reviews: 0, meanings: 0, questions: 0, aiGens: 0, sessions: 0, audioCache: 0, kv: 0 },
      rejected: { cards: 0, reviews: 0, decks: 0, meanings: 0, questions: 0, reasons: [] },
      warnings: [], media: { audioFront: 0, audioBack: 0, images: 0, missingImages: 0 },
      hasSettings: false, hasProfile: false
    };
    if (!json || typeof json !== 'object') { rep.error = 'الملف ليس كائن JSON صالحاً'; return Promise.resolve(rep); }
    if (json.app !== 'Flashki') { rep.error = 'الملف ليس نسخة Flashki احتياطية (حقل app مفقود)'; return Promise.resolve(rep); }
    if (json.version !== 1 && json.version !== 2 && json.version !== 3) { rep.error = 'إصدار النسخة غير مدعوم: ' + JSON.stringify(json.version); return Promise.resolve(rep); }
    if (!Array.isArray(json.decks) || !Array.isArray(json.cards)) { rep.error = 'بنية الملف غير مكتملة (decks/cards مفقودة)'; return Promise.resolve(rep); }
    rep.version = json.version;
    if (json.stories != null) {
      if (!Array.isArray(json.stories) || json.stories.some(st => !st || !st.id || typeof st.content !== 'string') ||
          new Set(json.stories.map(st=>String(st.id))).size !== json.stories.length) {
        rep.error = 'بيانات القصص غير صالحة'; return Promise.resolve(rep);
      }
      rep.counts.stories = json.stories.length;
    }

    /* الأقسام أولاً — مرجعية بطاقات وسجل */
    var deckIds = {}, validDecks = [];
    json.decks.forEach(function (d, i) {
      var id = d && (d.id || d.deckId);
      if (!id) { rep.rejected.decks++; rep.rejected.reasons.push('قسم ' + i + ' بلا معرف — أُهمل'); return; }
      if (!d.name && !d.Name) { rep.rejected.decks++; rep.rejected.reasons.push('قسم ' + id + ' بلا اسم — أُهمل'); return; }
      var deck = Object.assign({}, d, { id: id, name: d.name || d.Name });
      deckIds[id] = true;
      validDecks.push(deck);
    });

    /* المهمة 04: سجلات المعنى — القسم والصيغة المعجمية إلزاميان، ومعرفاتها حرة
       (لا فحص تطابق نصي إطلاقاً — die Bank المصرف والمقعد يدخلان كما هما سجلين) */
    var validMeanings = [], meaningIds = {};
    (json.meanings || []).forEach(function (m, i) {
      var id = m && (m.id || m.meaningId);
      var deckId = m && (m.deckId || m.deck_id);
      var lemma = m && (m.lemma != null ? m.lemma : m.originalForm);
      if (!id) { rep.rejected.meanings++; rep.rejected.reasons.push('معنى ' + i + ' بلا معرف — أُهمل'); return; }
      if (!deckId || !deckIds[deckId]) { rep.rejected.meanings++; rep.rejected.reasons.push('معنى ' + id + ' بقسم غير موجود في الملف — أُهمل'); return; }
      if (!lemma) { rep.rejected.meanings++; rep.rejected.reasons.push('معنى ' + id + ' بلا صيغة معجمية — أُهمل'); return; }
      meaningIds[id] = true;
      validMeanings.push(Object.assign({}, m, { id: id, deckId: deckId, lemma: lemma }));
    });

    /* أسئلة المهارات — مرجعها معنى موجود في الملف ومهارة معروفة */
    var validQuestions = [], questionIds = {};
    (json.questions || []).forEach(function (q, i) {
      var id = q && (q.id || q.questionId);
      var mid = q && (q.meaningId || q.meaning_id);
      var deckId = q && (q.deckId || q.deck_id);
      var skill = q && (q.skill || 'comprehension');
      if (!id) { rep.rejected.questions++; rep.rejected.reasons.push('سؤال ' + i + ' بلا معرف — أُهمل'); return; }
      if (!mid || !meaningIds[mid]) { rep.rejected.questions++; rep.rejected.reasons.push('سؤال ' + id + ' بمعنى غير موجود في الملف — أُهمل'); return; }
      if (!deckId || !deckIds[deckId]) { rep.rejected.questions++; rep.rejected.reasons.push('سؤال ' + id + ' بقسم غير موجود في الملف — أُهمل'); return; }
      if (SKILLS.indexOf(skill) < 0) { rep.rejected.questions++; rep.rejected.reasons.push('سؤال ' + id + ' بمهارة غير معروفة: ' + skill + ' — أُهمل'); return; }
      questionIds[id] = true;
      validQuestions.push(Object.assign({}, q, { id: id, meaningId: mid, deckId: deckId, skill: skill }));
    });

    /* البطاقات: هوية وقسم ونص، ووسائط بتحقق قبل الكتابة، وروابط توليد معلقة تُصفَّر */
    var cardIds = {}, validCards = [];
    json.cards.forEach(function (c, i) {
      var id = c && (c.id || c.cardId);
      var deckId = c && (c.deckId || c.deck_id);
      if (!id) { rep.rejected.cards++; rep.rejected.reasons.push('بطاقة ' + i + ' بلا معرف — أُهملت'); return; }
      if (!deckId || !deckIds[deckId]) { rep.rejected.cards++; rep.rejected.reasons.push('بطاقة ' + id + ' بقسم غير موجود في الملف — أُهملت'); return; }
      if (!c.front && !c.Front) { rep.rejected.cards++; rep.rejected.reasons.push('بطاقة ' + id + ' بلا وجه — أُهملت'); return; }
      var card = Object.assign({}, c, { id: id, deckId: deckId, front: c.front || c.Front, back: c.back || c.Back || '' });
      /* بيانات قديمة غير مكتملة: قيم SRS محايدة — بلا اختلاق سجل مراجعات */
      if (!card.srs) card.srs = { ease: 2.5, interval: 0, reps: 0, lapses: 0, status: 'new', due: Date.now() };
      /* وسائط: تحقق من صيغة data URL قبل الكتابة — التالف يُسقَط مع تحذير والبطاقة تبقى */
      if (card.audioFront != null && !validDataUrl(card.audioFront) && !(card.audioFront instanceof Blob)) { rep.warnings.push('صوت الوجه للبطاقة ' + id + ' بيانات غير صالحة — أُسقِط'); card.audioFront = undefined; }
      if (card.audioBack != null && !validDataUrl(card.audioBack) && !(card.audioBack instanceof Blob)) { rep.warnings.push('صوت الظهر للبطاقة ' + id + ' بيانات غير صالحة — أُسقِط'); card.audioBack = undefined; }
      if (validDataUrl(card.audioFront)) rep.media.audioFront++;
      if (validDataUrl(card.audioBack)) rep.media.audioBack++;
      if (card.imagePath != null && typeof card.imagePath === 'string' && card.imagePath.indexOf('data:') === 0) {
        if (!validDataUrl(card.imagePath)) { rep.warnings.push('صورة البطاقة ' + id + ' بيانات غير صالحة — أُسقِطت'); card.imagePath = null; }
        else rep.media.images++;
      } else if (App.deckMedia?.ref(card.imagePath)) {rep.media.images++;} else if (card.imagePath) {
        rep.media.images++; rep.media.missingImages++; /* مرجع ملف — يتحقق وجوده عند التشغيل الفعلي */
      }
      /* روابط التوليد: تُقبل فقط إن وُجد المصدر في الملف — وإلا تُصفَّر (لا مخالفة FK) */
      if (card.generatedFrom != null && !(json.aiGens || []).some(function (g) { return g && g.id === card.generatedFrom; })) {
        rep.warnings.push('بطاقة ' + id + ' مرتبطة بتوليد غير موجود في الملف — فُصل الرابط');
        card.generatedFrom = null;
      }
      cardIds[id] = true;
      validCards.push(card);
    });

    /* السجل: لا اختلاق — الصفوف الناقصة تُرفض بأسبابها ولا تُعوَّض ببيانات مُختلقة.
       المرجع في كل الإصدارات: معرفات البطاقات/المرايا الموجودة في الملف — مطابق
       لقيد القاعدة reviews.card_id → cards.id (درس T10: مرجع بلا مرآة = FK منكسر) */
    var validReviews = [], reviewCards = new Map(validCards.map(c=>[c.id,c]));
    var reviewRefIds = cardIds;
    (json.reviews || []).forEach(function (r, i) {
      var cardId = r && (r.cardId || r.card_id);
      var ts = r && (r.ts || r.reviewed_at);
      var rating = r && r.rating;
      if (!cardId || !reviewRefIds[cardId]) { rep.rejected.reviews++; rep.rejected.reasons.push('سجل ' + i + ' بعنصر غير موجود في الملف — أُهمل'); return; }
      if (!validRating(rating)) { rep.rejected.reviews++; rep.rejected.reasons.push('سجل ' + i + ' بتقييم غير صالح — أُهمل'); return; }
      if (typeof ts !== 'number' || !(ts > 0)) { rep.rejected.reviews++; rep.rejected.reasons.push('سجل ' + i + ' بلا زمن صالح — أُهمل'); return; }
      var card = reviewCards.get(cardId);
      validReviews.push({
        cardId: cardId, deckId: (r.deckId || r.deck_id) || (card && card.deckId) || 'unknown',
        rating: normRating(rating), ts: ts,
        durationMs: (typeof r.durationMs === 'number' ? r.durationMs : (typeof r.duration_ms === 'number' ? r.duration_ms : 0)) || 0,
        sessionId: r.sessionId || r.session_id || null, ratingUid: r.ratingUid || r.rating_uid || null
      });
    });

    (json.aiGens || []).forEach(function (g) { if (g && g.id) rep.counts.aiGens++; });
    (json.sessions || []).forEach(function (s) { if (s && s.id) rep.counts.sessions++; });
    (json.audioCache || []).forEach(function (a) { if (a && a.cache_key) rep.counts.audioCache++; });
    rep.counts.kv = json.kv && typeof json.kv === 'object' ? Object.keys(json.kv).length : 0;
    rep.counts.decks = validDecks.length; rep.counts.cards = validCards.length; rep.counts.reviews = validReviews.length;
    rep.counts.meanings = validMeanings.length; rep.counts.questions = validQuestions.length;
    rep.hasSettings = !!(json.settings && typeof json.settings === 'object');
    rep.hasProfile = !!(json.profile && typeof json.profile === 'object');
    if (json.settings && json.settings.apiKey) rep.warnings.push('الملف يحوي مفتاح API — لن يُستورد أبداً (استُبعد)'); /* never import secrets */
    rep.ok = !!rep.counts.stories || validDecks.length > 0 || validCards.length > 0 || validReviews.length > 0 || rep.counts.kv > 0;
    if (!rep.ok && !rep.error) rep.error = 'الملف لا يحوي بيانات قابلة للاستعادة';
    rep._valid = { decks: validDecks, cards: validCards, reviews: validReviews, meanings: validMeanings, questions: validQuestions };
    return Promise.resolve(rep);
  }

  function importData(json) {
    /* استعادة النسخة الكاملة (مسار مستقل عن إضافة بطاقات): معاينة ← نسخة قابلة للاستعادة
       ← معاملة واحدة (حذف التابع قبل الأصل، إدراج الأصل قبل التابع، تحقق أعداد وعلاقات)
       ← المهمة 04: ترحيل حتمي بعد الاستعادة — استيراد نسخة قديمة مرتين لا يضاعف شيئاً */
    var restoreReport = null;
    return previewImport(json).then(async function (rep) {
      if (!rep.ok) { var err = new Error(rep.error || 'ملف غير صالح'); err.preview = rep; throw err; }
      if(App.deckMedia)await App.deckMedia.restore(json);
      var v = rep._valid;
      var isTauri = App.db.backend() === 'tauri';
      /* صور البطاقات على سطح المكتب: ملفات مرجعية — تُجهَّز كاملة قبل أي تغيير قاعدة؛
         فشل تجهيز أي صورة يلغي الاستعادة قبل الكتابة (ولا يُحذف شيء من القديم أبداً) */
      var imageJobs = isTauri
        ? v.cards.map(function (c) {
            if (c.imagePath && typeof c.imagePath === 'string' && c.imagePath.indexOf('data:image') === 0 && App.handlers && App.handlers.saveImageFile) {
              return App.handlers.saveImageFile(c.id, c.imagePath).then(function (p) {
                if (p) c.imagePath = p; else c.imagePath = null;
              }).catch(function (e) {
                throw new Error('تعذر تجهيز صورة البطاقة ' + c.id + ' — أُلغيت الاستعادة قبل أي كتابة: ' + ((e && e.message) || e));
              });
            }
            return Promise.resolve();
          })
        : [Promise.resolve()];
      return Promise.all(imageJobs).then(function () {
        /* نسخة قابلة للاستعادة قبل الاستبدال — إن تعذرت أُلغي كل شيء */
        return App.db.snapshotBackup(App.db.RESTORE_BACKUP_KEY).then(function (bk) {
          if (!bk.ok) { var e2 = new Error('تعذر اتخاذ نسخة قابلة للاستعادة قبل الاستبدال — أُلغيت الاستعادة والمكتبة كما هي'); e2.preview = rep; throw e2; }
          restoreReport = { backup: bk };
          /* الإعدادات: تُدمج مع الحالية ويبقى مفتاح API المحلي — المفتاح لا يُستورد أبداً */
          var settingsPlan = null;
          if (rep.hasSettings) settingsPlan = Object.assign({}, json.settings, { apiKey: ((App.state && App.state.settings) || {}).apiKey || '' });
          var kvRows = [];
          if (json.kv && typeof json.kv === 'object') {
            Object.keys(json.kv).forEach(function (k) { if (k !== 'settings' && k !== 'user_profile') kvRows.push({ key: k, value: JSON.stringify(json.kv[k]) }); });
          }
          var plan = {
            stories: Array.isArray(json.stories) ? json.stories.map(st => App.db.buildRow('stories', storyRow(st))) : null,
            decks: v.decks.map(function (d) { return App.db.buildRow('decks', d); }),
            meanings: v.meanings.map(function (m) { return App.db.buildRow('meanings', m); }),
            questions: v.questions.map(function (q) { return App.db.buildRow('questions', q); }),
            cards: v.cards.map(function (c) { return App.db.buildRow('cards', c); }),
            reviews: v.reviews.map(function (r) { return App.db.buildRow('reviews', r); }),
            aiGens: json.aiGens || [], sessions: json.sessions || [], audioCache: json.audioCache || [],
            kv: kvRows, settings: settingsPlan, profile: rep.hasProfile ? json.profile : null,
            expected: { stories: rep.counts.stories, meanings: v.meanings.length, questions: v.questions.length, decks: v.decks.length, cards: v.cards.length, reviews: v.reviews.length, ai_generations: rep.counts.aiGens, sessions: rep.counts.sessions, audio_cache: rep.counts.audioCache }
          };
          return App.db.restoreAtomic(plan).then(function (rr) {
            restoreReport.imported = rr.imported || null;
            restoreReport.ran = rr.ran;
            /* المهمة 04: بعد الاستعادة مباشرة — بناء النموذج الحتمي لمن يفتقره (v1/v2)
               والاعتماد على ids الموجودة (v3) — إعادة الاستيراد لا تضاعف شيئاً */
            return App.db.migrateModel().then(function () {
              return restoreReport;
            });
          });
        });
      });
    });
  }

  function wipeAll() {
    /* المسح الكامل المؤكد: نسخة قابلة للاستعادة إلزامية أولاً (إن تعذرت أُلغي المسح) ثم
       معاملة واحدة تمسح كل جداول البيانات: الأسئلة والمعانى والسجل والبطاقات والأقسام
       والتوليدات والجلسات وكاش الصوت والإعدادات والملف الشخصي — بلا استثناءات ولا نصف مسح */
    // The native command already verifies a full snapshot before any deletion.
    if(App.db.backend()==='tauri')return App.db.wipeAtomic();
    return App.db.snapshotBackup(App.db.WIPE_BACKUP_KEY).then(function (bk) {
      if (!bk.ok) throw new Error('تعذر اتخاذ نسخة قابلة للاستعادة قبل المسح — أُلغي المسح والبيانات كما هي');
      return App.db.wipeAtomic().then(function (rep) { rep.backup = bk; return rep; });
    });
  }

  /* ⚠️ حُذفت بذور التشغيل الأول نهائياً (كانت 4 أقسام + 20 بطاقة وهمية).
     أول تشغيل = قاعدة بيانات فارغة تماماً — المستخدم ينشئ أول قسم بنفسه.
     وضع التجربة ?demo=1 يحمّل js/seed-demo.js ديناميكياً من app.js (خارج الإنتاج). */

  App.store = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS, DEFAULT_PROFILE: DEFAULT_PROFILE, DECK_COLORS: DECK_COLORS, DECK_EMOJIS: DECK_EMOJIS,
    SKILLS: SKILLS,
    getSettings: getSettings, saveSettings: saveSettings,
    getProfile: getProfile, saveProfile: saveProfile, saveAiGeneration: saveAiGeneration,
    getDecks: getDecks, getCards: getCards, getReviews: getReviews, getMeanings: getMeanings,
    /* المهمة 33: تحميل المراجعات عند الطلب + تجميعات SQL (كاش 30 ثانية) */
    ensureReviews: ensureReviews, statsAggregates: statsAggregates, lastAggregates: lastAggregates,
    deckBranch: deckBranch, saveDeck: saveDeck, deleteDeck: deleteDeck, restoreDeck: restoreDeck, purgeDeck: purgeDeck,
    saveStoryCards, saveCard: saveCard, deleteCard: deleteCard, restoreCard: restoreCard, purgeCard: purgeCard,
    saveMeaning: saveMeaning, createQuestion: createQuestion, deleteQuestion: deleteQuestion,
    synthesizeCard: synthesizeCard,
    loadTrash: loadTrash, logReview: logReview, rateCard: rateCard, undoLastReview: undoLastReview,
    getNewIntro: getNewIntro, saveNewIntro: saveNewIntro,
    getWritingLog: getWritingLog, saveWritingLog: saveWritingLog,
    exportData: exportData, exportWithAudio: exportWithAudio, importData: importData, previewImport: previewImport,
    wipeAll: wipeAll,
    listStories: listStories, getStory: getStory, saveStory: saveStory, deleteStory: deleteStory,
    saveStoryMeta: saveStoryMeta, recentFromLibrary: recentFromLibrary, migrateRecentStories: migrateRecentStories,
    storyRow: storyRow, parseMeta: parseMeta
  };
})();
