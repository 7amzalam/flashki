/* Flashki — dictation.js (المهمة 16: الكتابة المتقطعة داخل المراجعة)
   ─────────────────────────────────────────────────────────────────────────────
   تمرين كتابة قصير يُلحق ببطاقة مستحقة بعد تثبيت تقييمها — لا يغيّر الجدولة
   إطلاقاً ولا يسجل حدث مراجعة. القواعد (من برومبت المهمة 16 وملحقها):
     · خيار «اكتب أحياناً»: إيقاف أو 10% أو 20% أو 30% — الافتراضي 20% (بداية
       تجريبية بخُمس الفرص المؤهلة).
     · الانتقاء: موضع عشوائي واحد في كل مجموعة من 5 فرص مؤهلة عند 20%
       (10% ← موضع واحد في كل 10، و30% ← ثلاثة مواضع في كل 10)، ودون
       تمرينين متتاليين، وبلا تمرين إن غاب سؤال مناسب.
     · الفرصة المؤهلة: بطاقة مراجعة (ليست جديدة) بلفظ ومعنى، وليست مهارة
       استماع، ولم تُكتب في هذه الجلسة بعد.
     · العرض: المعنى (+ نص صريح إن طُلبت الأداة) مع سياق يحدد اللفظ المطلوب
       (الجملة بموضع اللفظ مقنّعاً) أو إملاء صوتي اختياري — ولا يُعرض الحل
       مسبقاً أبداً.
     · حقل ألماني وأزرار ä ö ü ß، وتعطيل اختصارات القلب والتقييم أثناء
       الكتابة (الحارس في handlers.js)، وEnter يقارن مرة واحدة، والتخطي بلا
       عقوبة.
     · المقارنة: تطبيع Unicode (NFC) والمسافات الزائدة وتجريد علامات الحواف
       عبر germanRules.tokenize — الحرف الكبير والأُملات أخطاء بشرح نصي،
       والأداة لا تُطالَب إلا إذا نصّ السؤال عليها، وحرف جر متطابق لا يُحمَّل.
     · البدائل المصرّح بها فقط: بطاقة تفصل بلا أداة عندما لا يُطالب بها
       (state صريح في نص السؤال) — لا تخمين ولا طيّ ß→ss تلقائياً.
     · غموض المرادف (نمط «معنى» في القاعدة) → مراجعة ذاتية، ولا يُسجَّل خطأ
       إملائياً تلقائياً.
     · السجل: المحاولة الأولى والتلميح والتصحيح منفصلة (kinds مختلفة)،
       وما بعد الكشف لا يُحتسب نجاحاً مستقلاً أبداً.
   التخزين: kv بنمط سجلات التدريب التكيفي — flashki_writing_log_v1 (سقف 2000)
   ينتقل ضمن النسخة الاحتياطية ويمسحه المسح الكامل تلقائياً (جدول settings). */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var LOG_KEY = 'flashki_writing_log_v1';
  var LOG_CAP = 2000;
  /* القيم المسموحة حصراً — 0 = إيقاف */
  var PCT_ALLOWED = [0, 10, 20, 30];

  /* ═════════ التطبيع والتحكيم ═════════ */

  /* تطبيع كامل: NFC + طيّ المسافات + تجريد علامات الحواف لكل كلمة (عبر tokenize)
     — نفس التطبيع الذي تحاور به القاعدة الألمانية كي لا يختلف الحكم عن الشرح */
  function canon(text) {
    var T = App.germanRules.tokenize(String(text || ''));
    return T.map(function (t) { return t.raw; }).join(' ');
  }

  var ARTICLE_HEAD_RE = /^(der|die|das|ein|eine|einen|einem|einen|einer|eines|dem|den|des)\s+/i;

  function hasArticle(text) { return ARTICLE_HEAD_RE.test(String(text || '').trim()); }
  function stripArticle(text) { return String(text || '').trim().replace(ARTICLE_HEAD_RE, ''); }

  /* هل نص السؤال يُطالب بالأداة؟ — تُطالَب فقط إذا اللفظ المخزّن يبدأ بأداة
     (نص السؤال يذكرها حينها صراحة: «مع أداته» — ملحق المهمة 16) */
  function requireArticleFor(card) { return hasArticle(card && card.front); }

  /* ═════════ الأهلية والانتقاء ═════════ */

  function eligible(card) {
    if (!card || card.deletedAt) return false;
    var st = card.srs;
    if (!st || st.status === 'new') return false; /* المستحقة فقط — الجديدة تعلّم لا كتابة */
    if (card.skill === 'listening') return false; /* إملاء الاستماع بلا معنى */
    if (!String(card.front || '').trim() || !String(card.back || '').trim()) return false;
    return true;
  }

  function pctValue() {
    var v = Number(App.state.settings && App.state.settings.dictationPct);
    if (PCT_ALLOWED.indexOf(v) < 0) v = 20; /* قيمة غير معلومة → البداية التجريبية */
    return v;
  }

  /* عشوائية قابلة للحقن للاختبار (App.dictation._rng) */
  function rng() {
    return (App.dictation && App.dictation._rng) ? App.dictation._rng() : Math.random();
  }

  /* حالة الانتقاء داخل الجلسة: عدّاد الفرص المؤهلة + نوافذ المواضع */
  function state(s) {
    s._dictState = s._dictState || { chance: 0, windowIdx: 0, spots: [], inWindow: 0, lastChance: -9, done: {} };
    return s._dictState;
  }

  /* مواضع نافذة جديدة: طولها وموضعها حسب النسبة (20% ← 1 من 5، 10% ← 1 من 10،
     30% ← 3 من 10) مع فجوة ≥2 بين المواضع داخل النافذة كي لا يتتالى تمارين */
  function newWindow(pct) {
    var len = (pct === 20) ? 5 : 10;
    var n = Math.round(len * pct / 100);
    var spots = [];
    var guard = 0;
    while (spots.length < n && guard++ < 200) {
      var p = 1 + Math.floor(rng() * len); /* 1..len */
      var ok = true;
      for (var i = 0; i < spots.length; i++) if (Math.abs(spots[i] - p) < 2) { ok = false; break; }
      if (ok) spots.push(p);
    }
    spots.sort(function (a, b) { return a - b; });
    return { len: len, spots: spots };
  }

  /* القرار بعد نجاح تثبيت التقييم وقبل التقدم للبطاقة التالية:
     يعيد كائن طور الكتابة أو null (بلا كتابة). الفرصة تُحتسب للمؤهلة فقط،
     والتمرين يُسقط لو كانت البطاقة كُتبت في الجلسة — لا إجبار إذا غاب سؤال مناسب */
  function decide(s, card) {
    var pct = pctValue();
    if (!pct || !App.germanRules) return null;
    if(card?.meaningId&&App.state.meanings?.length){
      const m=App.state.meanings?.find(v=>v.id===card.meaningId);
      if(/^(Basic \(type in the answer\)|Einfach \(Antwort eintippen\))$/i.test(m?.ankiModel||'')&&card.front&&card.back){
        const done=state(s).done;
        if(done[card.id])return null;
        done[card.id]=1;
        return phase({...card,front:card.back,back:card.front,audioFront:card.audioBack,audioBack:card.audioFront});
      }
    }
    if (!eligible(card)) return null;
    var D = state(s);
    if (D.done[card.id]) return null;
    D.chance++;
    D.inWindow++;
    if (D.inWindow === 1 || D.inWindow > (D.curLen || 5)) {
      var w = newWindow(pct);
      D.curLen = w.len; D.spots = w.spots; D.inWindow = 1;
    }
    var isSpot = D.spots.indexOf(D.inWindow) >= 0;
    /* دون تمرينين متتاليين — حتى عبر حد النافذة */
    if (isSpot && D.chance === D.lastChance + 1) isSpot = false;
    if (!isSpot) return null;
    D.lastChance = D.chance;
    D.done[card.id] = 1;
    return phase(card);
  }

  /* ═════════ طور الكتابة (كائن حالة الشاشة) ═════════ */

  function phase(card) {
    var reqArt = requireArticleFor(card);
    return {
      active: true,
      cardId: card.id,
      card: card,
      target: canon(card.front),
      targetRaw: String(card.front || '').trim(),
      requireArticle: reqArt,
      promptMode: 'meaning',   /* أو 'audio' — إملاء صوتي اختياري */
      submitted: false,        /* Enter يقارن مرة واحدة حتى يتغير الطور */
      hinted: false,
      revealed: false,
      attempts: 0,
      firstLogged: false,
      ambiguous: false
    };
  }

  /* ═════════ التحكيم + الشرح ═════════ */

  /* الحكم: مطابقة بعد التطبيع، أو قبول بطاقة تفصل الأداة عندما لا يُطالَب بها
     (نص السؤال هو الفيصل — لا طيّ ß ولا إهمال حالة الحروف أبداً) */
  function judge(d, typed) {
    var ct = canon(typed);
    if (!ct) return { ok: false, empty: true, patterns: [], ambiguous: false };
    if (ct === d.target) return { ok: true, patterns: [], ambiguous: false };
    if (!d.requireArticle && hasArticle(d.targetRaw) && ct === canon(stripArticle(d.targetRaw))) {
      /* البديل المصرَّح: نص السؤال لا يُطالب بالأداة — «Bäcker» يقبل عن «der Bäcker» */
      return { ok: true, articleWaived: true, patterns: [], ambiguous: false };
    }
    /* تحليل القاعدة المحلية — شرح نصي لكل نمط (حذف/زيادة/استبدال/حالة حروف) */
    var res = App.germanRules.analyzePair(d.targetRaw, typed, { requireArticle: d.requireArticle });
    var patterns = res.patterns || [];
    /* غموض المرادف: لفظ سليم مختلف جذرياً — مراجعة ذاتية لا خطأ إملائياً */
    var ambiguous = patterns.some(function (p) { return p.category === 'meaning'; });
    return { ok: false, patterns: patterns, ambiguous: ambiguous };
  }

  /* سطر «كتبت / الصواب» + شرح نصي (لا اعتماد على اللون وحده) */
  function feedbackHtml(d, typed, verdict) {
    var rows = '<div class="dict-row"><span class="dict-k">' + esc(App.t('dictWrote')) + '</span><span class="dict-v" dir="auto">' + esc(typed) + '</span></div>' +
      '<div class="dict-row"><span class="dict-k">' + esc(App.t('dictCorrect')) + '</span><span class="dict-v" dir="auto">' + esc(d.targetRaw) + '</span></div>';
    var lines = (verdict.patterns || []).slice(0, 6).map(function (p) {
      return '<li>' + esc(p.feedbackAr || '') + '</li>';
    }).join('');
    return rows + (lines ? '<ul class="dict-explain">' + lines + '</ul>' : '');
  }

  function esc(x) {
    return App.util.esc(String(x == null ? '' : x));
  }

  /* ═════════ السجل — المحاولة الأولى والتلميح والتصحيح منفصلة ═════════

     صف كتابة متسلسل: قراءة-تعديل-كتابة على kv يجب ألا تتساب — تلميح يليه
     Enter سريعاً (أو تصحيحان متتاليان) يقرآن الأساس نفسه وتكتب الأخيرة
     فوق الأولى فيفقد قيد. السلسلة تضمن ترتيباً حصراً لسجل الكتابة. */
  var _logQueue = Promise.resolve();

  function logEntry(d, kind, text, ok, extra) {
    var e = Object.assign({
      ts: Date.now(),
      localDate: App.util.todayKey ? App.util.todayKey() : '',
      cardId: d.cardId,
      deckId: d.card && d.card.deckId,
      kind: kind,          /* first | hint | correction | retry | reveal | self_ok | self_no */
      text: String(text || ''),
      ok: !!ok,
      revealed: !!d.revealed,
      hinted: !!d.hinted,
      prompt: d.promptMode,
      cats: ((extra && extra.patterns) || []).map(function (p) { return p.category; }),
      selfReview: !!(extra && extra.selfReview)
    }, extra || {});
    /* ما بعد الكشف لا يُحتسب نجاحاً مستقلاً — يُسجَّل دائماً ok=false */
    if (d.revealed && (kind === 'first' || kind === 'correction' || kind === 'retry')) { e.ok = false; e.afterReveal = true; }
    _logQueue = _logQueue.then(function () {
      return App.store.getWritingLog().then(function (log) {
        log.push(e);
        if (log.length > LOG_CAP) log = log.slice(-LOG_CAP);
        return App.store.saveWritingLog(log);
      });
    }).catch(function () { /* فشل السجل لا يقطع التمرين */ });
    return _logQueue;
  }

  /* ═════════ أفعال الطور ═════════ */

  function submit(d, typed) {
    if (d.submitted || d.revealed) return null; /* Enter يقارن مرة واحدة + لا تحكيم بعد الكشف */
    d.submitted = true;
    d.attempts++;
    var v = judge(d, typed);
    if (v.ok) {
      /* نجاح أول محاولة أو تصحيح بعد تغذية راجعة — يُسجَّلان منفصلين */
      var kind = d.firstLogged ? 'correction' : 'first';
      d.firstLogged = true;
      d.done = true;
      logEntry(d, kind, typed, true, {});
      return { verdict: v, done: true };
    }
    /* خطأ: أول محاولة تُسجَّل مرة واحدة حصراً — إعادة الكتابة تدريب إضافي */
    if (!d.firstLogged) {
      d.firstLogged = true;
      if (v.ambiguous) {
        d.ambiguous = true; /* مراجعة ذاتية — لا يُسجَّل خطأ إملائياً تلقائياً */
        return { verdict: v, selfReview: true };
      }
      logEntry(d, 'first', typed, false, { patterns: v.patterns });
    } else {
      logEntry(d, 'retry', typed, false, { patterns: v.patterns });
    }
    d.submitted = false; /* يُسمح بمحاولة تصحيح بعد عرض التغذية */
    return { verdict: v, done: false };
  }

  function hint(d) {
    if (d.revealed || d.done) return '';
    d.hinted = true;
    var first = (d.targetRaw.trim().charAt(0) || '');
    logEntry(d, 'hint', first, false, {});
    return first;
  }

  function reveal(d) {
    if (d.revealed) return;
    d.revealed = true;
    d.submitted = true; /* لا تحكيم بعد الكشف */
    logEntry(d, 'reveal', d.targetRaw, false, {});
  }

  /* حسم المراجعة الذاتية عند غموض المرادف */
  function selfReview(d, typed, accepts) {
    d.ambiguous = false;
    if (accepts) {
      d.done = true;
      d.firstLogged = true;
      logEntry(d, 'self_ok', typed, true, { selfReview: true });
      return { accepted: true };
    }
    /* رفض المتعلم: يبقى خطأ بلا تصنيف إملائي مختلق — النمط «معنى» فقط */
    logEntry(d, 'self_no', typed, false, { selfReview: true, patterns: [{ category: 'meaning', sub: 'mixup', feedbackAr: App.t('dictSelfRejected') }] });
    d.submitted = false;
    return { accepted: false };
  }

  /* تلميح الصوت: هل يتوفر إملاء صوتي اختياري لهذه البطاقة؟ */
  function audioAvailable(d) {
    var c = d.card;
    if (!c) return false;
    if (c.audioFront) return true;
    return !!(App.tts && App.tts.supported && App.tts.supported());
  }

  function playPromptAudio(d) {
    var c = d.card;
    if (!c) return;
    if (c.audioFront) { App.audio.playSource(c.audioFront); return; }
    if (App.tts && App.tts.supported()) App.tts.speak(c.targetRaw || c.front, 'front');
  }

  /* ═════════ سياق العرض: الجملة بموضع اللفظ مقنّعاً (لا يكشف الحل) ═════════ */

  function maskedContext(card) {
    var ex = String(card.example || '').trim();
    var term = String(card.front || '').trim();
    if (!ex || !term) return { mask: '', kind: '' };
    var bare = stripArticle(term).trim();
    var stem = (bare.split(/\s+/)[0] || '').toLowerCase();
    if (stem.length < 4) return { mask: '', kind: '' };
    /* اقناع أول موضع تطابق جذعه المطوي (يلتقط الصيغة المصرفة مثل überzeugendes) */
    var folded = App.germanRules.foldWord;
    var stemF = folded(stem);
    var masked = ex.replace(new RegExp('[\\u00C0-\\u024F\\u1E00-\\u1EFFA-Za-zßÄÖÜäöü]+', 'g'), function (w) {
      var wl = folded(w.toLowerCase());
      return (wl.indexOf(stemF) === 0) ? '＿＿＿＿' : w;
    });
    if (masked !== ex) return { mask: masked, kind: 'sentence' };
    return { mask: card.exampleTranslation || '', kind: 'translation' };
  }

  /* تصدير */
  App.dictation = {
    decide: decide, eligible: eligible, judge: judge, submit: submit, hint: hint,
    reveal: reveal, selfReview: selfReview, canon: canon, feedbackHtml: feedbackHtml,
    maskedContext: maskedContext, audioAvailable: audioAvailable, playPromptAudio: playPromptAudio,
    logEntry: logEntry, pctValue: pctValue,
    LOG_KEY: LOG_KEY,
    _rng: null /* حقن عشوائية الاختبار — null = Math.random */
  };
})();
