/* Flashki — precache.js : التوليد المسبق للأصوات في الخلفية (المهمة 12)
   ─ قبل المهمة 12: كل نص كان طلب نطق مستقلاً — قصة = طلب كامل + طلب لكل مفردة
     (سلسلة اتصالات خارجية تلقائية)، وكل بطاقة = 3 طلبات.
   ─ بعد المهمة 12: طلب نطق واحد لكل صوت/لغة متوافقين، مع حدود زمنية دقيقة
     للكلمات والجمل (WordBoundary) — خريطة التوقيت تُشغّل القصة وكل جملة وكل
     كلمة من نفس الملف دون اتصالات إضافية (التفاصيل في speech.js).
   ─ تجميع البطاقات: حقول الدفعة بنفس الصوت تُلحق في طلب واحد عندما تتسع،
     وكل نتيجة مرتبطة بمعرّف مقطعها حتى لو تغيّر الترتيب.
   ─ الطلبات متتالية مع مهلة لطيفة بينها، والفاشل يُعاد وحده ضمن سياسة 11،
     وعند التوقف (حصة/شبكة) يظهر الاستئناف دون ضياع النتائج المحفوظة. */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;

  var queue = [];        /* مهام مجمّعة: {type:'story'|'cards', key, ...} */
  var queued = {};       /* key → true — منع التكرار داخل القائمة */
  var failed = [];       /* مهام فشلت مرتين — تنتظر الاستئناف (لا تضيع النتائج المحفوظة) */
  var pendingGroups = {}; /* voice → {refIds, segments[]} — نافذة تجميع البطاقات */
  var flushTimer = null;
  var running = false;
  var nDone = 0, nFail = 0, nFresh = 0, nRequests = 0;
  var delayTimer = null;
  var bootDone = false;

  function enabled() {
    return !!(App.state && App.state.settings && App.state.settings.ttsPrecache !== false);
  }

  /* لغة النص: lang على البطاقة يفوز ← كشف Unicode ← لغة الوجه (أمامي=هدف، خلفي=أم) */
  function langFor(text, side, card) {
    if (card && card.lang) return card.lang;
    var d = U.detectTextLang ? U.detectTextLang(text) : null;
    if (d) return d;
    var p = App.state.profile || {};
    if (side === 'back') return p.nativeLang || 'ar';
    return p.targetLang || 'en';
  }

  function mkKey(parts) { return parts.join('|'); }

  /* ═════════ نافذة تجميع البطاقات (200ms): حقول بنفس الصوت → طلب واحد ═════════
     (+27) البطاقة المستوردة لها صوت حقيقي (Anki/تسجيل) تبقى أصواتها كما هي:
     الحقل الذي يحمل صوتاً حقيقياً لا يُولَّد له TTS — الصوت الأصلي هو الذي يُشغَّل */
  function enqueueCard(card, prio, scanning) {
    if (!card || !App.tts || !App.speech) return;
    var segs = [];
    function seg(field, text, side) {
      var t = String(text || '').trim();
      if (!t || t.length > 10000) return;
      var voice = App.tts.voiceFor(langFor(t, side, card));
      segs.push({ id: mkKey([card.id, field]), text: t, voice: voice, field: field });
    }
    seg('front', card.audioFront ? '' : card.front, 'front');
    seg('back', card.audioBack ? '' : card.back, 'back');
    seg('example', card.example, 'front');
    segs.forEach(function (s) {
      var g = pendingGroups[s.voice] = pendingGroups[s.voice] || { segments: [], refIds: {}, ids:new Set() };
      if (g.ids.has(s.id)) return;
      g.ids.add(s.id);
      g.segments.push({ id: s.id, text: s.text, refId: card.id });
      g.refIds[card.id] = 1;
    });
    if (!scanning) scheduleFlush();
  }

  function scheduleFlush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(flushCardGroups, 200);
  }

  /* تحويل مجموعات البطاقات المعلقة إلى مهام مجمّعة (دفعات عند حدود الحجم الآمن) */
  function flushCardGroups() {
    flushTimer = null;
    var voices = Object.keys(pendingGroups);
    voices.forEach(function (voice) {
      var g = pendingGroups[voice];
      delete pendingGroups[voice];
      if (!g || !g.segments.length) return;
      var refIds = Object.keys(g.refIds).join(',');
      var key = mkKey(['cards', voice, refIds, g.segments.map(function (s) { return s.id; }).join(',')]);
      if (queued[key]) return;
      queued[key] = true;
      queue.push({ type: 'cards', key: key, voice: voice, refId: refIds, segments: g.segments, tries: 0 });
    });
    pump();
  }

  /* ═════════ القصة: طلب نطق واحد مع خريطة التوقيت — بلا سلسلة طلبات للمفردات ═════════
     كلمات المفردات تُشغَّل من حدود الكلمات داخل التسجيل نفسه؛ المفردة غير الموجودة
     في النص تُطلب عند الضغط فقط (إن لزمت) — لا طلبات تلقائية لكل مفردة. */
  function enqueueStory(story, prio) {
    if (!story || !App.tts || !App.speech) return;
    var text = String(story.story || '').trim();
    if (!text) return;
    var sid = story.id || 'last';
    var voice = App.tts.voiceFor(langFor(text, 'front', null));
    var key = mkKey(['story', sid, App.tts.cacheKeyFor(text, voice)]);
    if (queued[key]) return;
    queued[key] = true;
    var job = { type: 'story', key: key, refId: sid, voice: voice, text: text, tries: 0 };
    if (prio !== false) queue.unshift(job); else queue.push(job);
    pump();
  }

  function pump() {
    if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
    if (running || !queue.length || !enabled()) { notifyUi(); return; }
    running = true;
    var job = queue.shift();
    var rep = { requests: 0, retried: 0, ok: 0, missing: [], errors: [] };
    var run;
    if (job.type === 'story') {
      run = App.speech.executeStoryJob(job.refId, job.voice, job.text, rep);
    } else {
      run = App.speech.executeCardsJob(job.refId, job.voice, job.segments, rep);
    }
    run.then(function () {
      nRequests += rep.requests || 0;
      var fatal = rep.errors && rep.errors.length && !rep.ok;
      if (!fatal) {
        nDone++;
        if (rep.requests > 0) nFresh++;
      } else {
        /* الفاشل يعاد ضمن السقف ثم ينتظر الاستئناف — النتائج المحفوظة لا تضيع */
        job.tries = (job.tries || 0) + 1;
        if (job.tries <= 2) {
          queued[job.key] = true;
          queue.push(job);
        } else {
          nFail++;
          failed.push(job);
        }
      }
    }).catch(function () {
      nFail++;
      failed.push(job);
    }).then(function () {
      delete queued[job.key];
      running = false;
      notifyUi();
      if (queue.length && enabled()) delayTimer = setTimeout(pump, 350);
    });
  }

  /* الاستئناف بعد توقف (شبكة/حصة): إعادة المهام الفاشلة للقائمة — الاستئناف
     عند الضغط فقط، والنتائج المحفوظة سابقاً تبقى كما هي */
  function resume() {
    while (failed.length) {
      var job = failed.shift();
      job.tries = 0;
      queued[job.key] = true;
      queue.push(job);
    }
    nFail = 0;
    pump();
  }

  function stat() {
    return { pending: queue.length + Object.keys(pendingGroups).length, done: nDone, fresh: nFresh, failed: nFail, running: running, booted: bootDone, requests: nRequests, parked: failed.length };
  }

  /* سطر الحالة في الإعدادات — إن كان العنصر ظاهراً (الضغط عليه = استئناف عند التوقف) */
  function notifyUi() {
    var el = document.getElementById('precacheStatusText');
    if (!el) return;
    var s = stat();
    if (s.failed > 0 && s.pending === 0) {
      el.textContent = '⚠ ' + (App.tf ? App.tf('precacheFailed', { n: U.fmtInt ? U.fmtInt(s.failed) : s.failed }) : ('تعذر توليد بعض الأصوات: ' + s.failed));
      el.title = App.t ? App.t('precacheResume') : 'اضغط للمتابعة';
      el.style.cursor = 'pointer';
    } else if (s.pending > 0) {
      el.textContent = '⏳ ' + (App.tf ? App.tf('precacheWorking', { n: U.fmtInt ? U.fmtInt(s.pending) : s.pending }) : ('جاري التوليد المسبق: ' + s.pending));
    } else if (s.done > 0) {
      el.textContent = '✓ ' + (App.tf ? App.tf('precacheReady', { n: U.fmtInt ? U.fmtInt(s.done) : s.done }) : ('الأصوات جاهزة: ' + s.done));
    } else {
      el.textContent = '';
    }
  }

  /* مسح شامل: كل البطاقات غير المحذوفة + القصة الأخيرة — يملأ ما ينقصه في الخلف.
     بطاقات القسم تمر جميعاً عبر نافذة التجميع نفسها فتُجمَّع دفعات قليلة بلا تكرار. */
  var scanVersion=0;
  function scanAndQueue() {
    if (!App.state) return;
    var cards = (App.state.cards || []).filter(function (c) { return !c.deletedAt; });
    const version=++scanVersion;
    let pos=0;
    function slice(){
      if(version!==scanVersion||!enabled())return;
      const end=Math.min(cards.length,pos+96);
      for(;pos<end;pos++){
        const c=cards[pos];
        if(!c.deletedAt&&(cards.length<=150||!/^q-apkg-/.test(c.id)))enqueueCard(c,false,true);
      }
      if(pos<cards.length){setTimeout(slice,8);return;}
      scheduleFlush();
      bootDone=true;
      notifyUi();
    }
    slice();
    try {
      var st = JSON.parse(localStorage.getItem('flashki_last_story') || 'null');
      if (st && st.story) enqueueStory(st, false);
    } catch (e) {}
  }

  function boot() {
    /* مهلة 4 ثوانٍ بعد الإقلاع: لا تنافس تحميل الواجهة ولا جلسة الدراسة الأولى */
    setTimeout(function () {
      if (enabled()) scanAndQueue();
      else bootDone = true;
    }, 4000);
  }

  /* بعد المسح النهائي أو تغيير الإعداد — تفريغ فوري */
  function reset() {
    scanVersion++;
    if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    queue = [];
    queued = {};
    failed = [];
    pendingGroups = {};
    running = false;
    nDone = 0; nFail = 0; nFresh = 0; nRequests = 0;
    notifyUi();
  }

  /* نقرة سطر الحالة = استئناف (عند التوقف فقط) */
  function bindUi() {
    try {
      var el = document.getElementById('precacheStatusText');
      if (el) el.addEventListener('click', function () { var s = stat(); if (s.failed > 0 || s.parked > 0) resume(); });
    } catch (e) {}
  }

  App.precache = {
    boot: boot, scanAndQueue: scanAndQueue, reset: reset,
    enqueueCard: enqueueCard, enqueueStory: enqueueStory, stat: stat, notifyUi: notifyUi,
    resume: resume, bindUi: bindUi
  };
})();
