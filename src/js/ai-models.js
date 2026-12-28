/* Flashki — ai-models.js : سجل نماذج Gemini واختيارها (المهمة 10).
   ═══ الفصل الثلاثي الذي تشترطه وثيقة التطوير ═══
   1) صحة الاعتماد (المفتاح): تُفحَص عبر ListModels — طلب بيانات وصفية GET
      بلا أي توليد، فيعطي 400 API_KEY_INVALID للمفتاح الفاسد دون استهلاك رموز.
   2) توفر النموذج: وجوده في القائمة الراجعة مع supportedGenerationMethods
      الذي يشمل generateContent، وبلا وسم removedAt (اختفى/404).
   3) صلاحيته للمهمة: أدلة مجرَّبة فقط — اختبار صغير مصرَّح به للمخرجات المنظمة
      (probe) + إحصاء آخر نجاح لكل مهمة. لا نستنتج القدرات من رقم الإصدار،
      ولا المجانية من ظهور الاسم.

   سياسة التكلفة: الواجهة البرمجية لا تعطي أسعاراً — لذا أي "اختبار صغير"
   يرسل طلب توليد حقيقي ولا يُرسَل إلا بموافقة صريحة (نقرتان متتاليتان مع
   تحذير). الاختيار التلقائي نفسه لا يرسل أي طلب مدفوع أبداً — يعتمد على
   البيانات الوصفية وعلى أدلة الاستخدام السابقة فقط.

   سجل التشخيص: { at, task, model, ok, latencyMs, errorKind } فقط —
   بلا مفتاح وبلا نص برومبت. المفتاح يُمثَّل ببصمة تجزئة FNV-1a غير عكوسة
   للمقارنة (هل تغيّر المفتاح؟) دون تخزينه.

   المسارات: Tauri → أمر gemini_list_models (Rust بلا CORS) · أندرويد → جسر
   httpGet الأصلي · المتصفح → fetch مباشر. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var REG_KV_KEY = 'ai_model_registry';
  var LIST_TTL_MS = 24 * 60 * 60 * 1000;   /* بعد يوم تعتبر القائمة قديمة (تنبيه لا حجب) */
  var RECENCY_HALF_LIFE_DAYS = 7;          /* نصف عمر نجاح سابق في الترتيب */
  var DIAG_MAX = 60;                       /* سقف سجل التشخيص (الأحدث يبقى) */
  var LIST_PAGES_MAX = 5;                  /* ترحّم صفحات ListModels (nextPageToken) */

  /* المهام الثلاث المستقلة. minOutputTokens = أقصى حجم رد يحتاجها المسار الحالي
     (القصة 12288 كما في ai.js — STORY_MAX_TOKENS).
     jsonWeight = وزن دليل المخرجات المنظمة لهذه المهمة: البطاقات والقصة مرتفع
     (البنية جوهر المخرجات)، والترجمة أخف — مسار تعليمات JSON في البرومبت
     مقبول فيها، فيتقدم فيها «آخر نجاح» على تفضيل البنية.
     outputBonus = مكافأة حد الإخراج الكافي (لا معنى لها في الترجمة القصيرة). */
  var TASKS = {
    cards:     { labelKey: 'aiTaskCards',     minOutputTokens: 4096,  jsonWeight: 3, outputBonus: 1 },
    translate: { labelKey: 'aiTaskTranslate', minOutputTokens: 1024,  jsonWeight: 2, outputBonus: 0 },
    /* المهمة 12: ترجمة قصة موجودة — مخرجات JSON كبيرة (جمل + قاموس كلمات) */
    translateStory: { labelKey: 'aiTaskTranslate', minOutputTokens: 8192, jsonWeight: 3, outputBonus: 1 },
    story:     { labelKey: 'aiTaskStory',     minOutputTokens: 12288, jsonWeight: 3, outputBonus: 1 }
  };

  /* ═════════ الحالة في الذاكرة — تُحمَّل من قاعدة البيانات عند الإقلاع ═════════ */
  var reg = {
    fetchedAt: 0,
    keyFingerprint: '',
    models: [],          /* [{name, displayName, description, version, inputTokenLimit, outputTokenLimit, methods[], thinking, docsUrl}] */
    evidence: {},        /* [model]: { jsonOk: true|false|null, probedAt, probeLatencyMs, probeErrorKind, lastUsedAt, removedAt, removedReason } */
    tasks: {},           /* [task][model]: { lastOkAt, lastLatencyMs, okCount, failCount, lastErrorKind, lastFailAt } */
    diag: [],            /* [{ at, task, model, ok, latencyMs, errorKind }] — بلا مفتاح أبداً */
    autoRefreshDone: false, /* تحديث واحد تلقائي عند اختفاء نموذج — ليس حلقة */
    lastChoice: {},      /* [task]: { model, mode, reasons[] } — سبب آخر اختيار (للعرض) */
    keyInvalidAt: 0
  };
  var ready = false;

  /* ═════════ بصمة المفتاح — تجزئة غير عكوسة (لا نحفظ المفتاح نفسه) ═════════ */
  function fingerprint(apiKey) {
    var s = String(apiKey || '');
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h * 0x01000193) >>> 0; /* FNV-1a 32bit */
    }
    var h2 = 0x811c9dc5;
    for (var j = s.length - 1; j >= 0; j--) { /* تجزئة ثانية معاكسة لتقليل التصادم */
      h2 ^= s.charCodeAt(j);
      h2 = (h2 * 0x01000193) >>> 0;
    }
    return ('fnv-' + h.toString(16) + '-' + h2.toString(16));
  }

  /* ═════════ تصنيف أخطاء ListModels — فصل صحة الاعتماد عمن سواها ═════════ */
  function classifyListError(e) {
    var msg = String((e && e.message) || e || '');
    if (/API key not valid|API_KEY_INVALID|invalid API key/i.test(msg)) return { kind: 'invalid', message: msg };
    if (/location is not supported/i.test(msg)) return { kind: 'geo', message: msg };      /* المصادقة نجحت */
    if (/RESOURCE_EXHAUSTED|exceeded your current quota|\b429\b|high demand|overloaded?|service unavailable|UNAVAILABLE|\b503\b/i.test(msg))
      return { kind: 'busy', message: msg };                                               /* المصادقة نجحت */
    return { kind: 'network', message: msg };
  }

  /* ═════════ جلب قائمة النماذج — المسار الأصلي ثم المتصفح ═════════ */
  var GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
  var DOCS_URL = 'https://ai.google.dev/gemini-api/docs/models'; /* صفحة النماذج الرسمية الوحيدة الموثوقة */

  function normalizeModel(m) {
    var name = String((m && m.name) || '').replace(/^models\//, '').trim();
    var methods = (m && (m.supportedGenerationMethods || m.supportedActions)) || [];
    return {
      name: name,
      displayName: (m && m.displayName) || name,
      description: String((m && m.description) || '').slice(0, 400),
      version: String((m && m.version) || ''),
      inputTokenLimit: Number((m && m.inputTokenLimit) || 0) || null,
      outputTokenLimit: Number((m && m.outputTokenLimit) || 0) || null,
      methods: Array.isArray(methods) ? methods.map(String) : [],
      thinking: !!(m && m.thinking),
      docsUrl: DOCS_URL
    };
  }

  /* المهمة 11: مهلة موحدة على مسارات القائمة — السياسة من App.ai.POLICY عند توفره */
  function listTimeoutMs() {
    return (App.ai && App.ai.POLICY && App.ai.POLICY.TIMEOUT && App.ai.POLICY.TIMEOUT.list) || 20000;
  }
  function tFetch(url, ms) {
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, ms);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined }).then(
      function (r) { clearTimeout(timer); return r; },
      function (e) {
        clearTimeout(timer);
        if (ctrl && e && (e.name === 'AbortError' || String(e && e.message || '').indexOf('abort') >= 0))
          throw new Error('timeout after ' + Math.round(ms / 1000) + 's (list)');
        throw e;
      });
  }

  function fetchListBrowser(apiKey) {
    function page(pageToken, acc) {
      var url = GEMINI_BASE + '?pageSize=1000' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '') +
        '&key=' + encodeURIComponent(apiKey);
      return tFetch(url, listTimeoutMs()).then(function (resp) {
        return resp.json().then(function (data) {
          if (!resp.ok) throw new Error((data && data.error && data.error.message) || ('HTTP ' + resp.status));
          (data.models || []).forEach(function (m) { acc.push(normalizeModel(m)); });
          if (data.nextPageToken && acc.length < 500 * LIST_PAGES_MAX) return page(data.nextPageToken, acc);
          return acc;
        });
      });
    }
    return page('', []);
  }

  /* حرس مهلة على استدعاء Tauri — إن تجمد الأمر خلف Rust ترفض الوعد بوضوح
     بدل تعليق الواجهة بلا نهاية (الرد المتأخر بعد الرفض يُهمل) */
  function withTimeout(p, ms, label) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('timeout after ' + Math.round(ms / 1000) + 's (' + (label || 'list') + ')'));
      }, ms);
      p.then(function (v) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(v);
      }, function (e) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  function listModels(apiKey) {
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
      return withTimeout(
        window.__TAURI__.core.invoke('gemini_list_models', { apiKey: String(apiKey || '') }),
        listTimeoutMs() + 15000, 'list-tauri'
      ).then(function (res) { return (res && res.models || []).map(normalizeModel); });
    }
    if (App.androidHttp && typeof App.androidHttp.get === 'function') {
      /* الجسر الأصلي قد يغيب في أغلفة أقدم من المهمة 10 (NA.httpGet غير موجود) —
         فيغيب get فعلياً ويُعاد null → مسار fetch المباشر */
      try {
        var viaBridge = App.androidHttp.get(GEMINI_BASE + '?pageSize=1000&key=' + encodeURIComponent(apiKey), listTimeoutMs());
        if (viaBridge && typeof viaBridge.then === 'function') {
          return viaBridge.then(function (r) {
            var data;
            try { data = JSON.parse(r.body); } catch (e) { throw new Error('HTTP ' + r.status + ' — ' + String(r.body || '').slice(0, 160)); }
            if (r.status >= 400) throw new Error((data && data.error && data.error.message) || ('HTTP ' + r.status));
            return (data.models || []).map(normalizeModel);
          });
        }
      } catch (e) { /* سقط للـ fetch أسفل */ }
    }
    return fetchListBrowser(apiKey);
  }

  /* ═════════ فحص المفتاح + جلب القائمة في اتصال واحد ═════════ */
  function checkKey(apiKey) {
    var key = String(apiKey || '').trim();
    if (!key) return Promise.resolve({ ok: false, kind: 'invalid', message: 'empty key' });
    return listModels(key).then(function (models) {
      var keyChanged = reg.keyFingerprint && reg.keyFingerprint !== fingerprint(key);
      reg.models = models;
      reg.fetchedAt = Date.now();
      reg.keyFingerprint = fingerprint(key);
      reg.keyInvalidAt = 0;
      reg.autoRefreshDone = false;
      if (keyChanged) reg.lastChoice = {};
      markListMissingRemoved(); /* لا شيء يُوسَم هنا عمداً — انظر فوق */
      persist();
      return { ok: true, models: models, count: models.length, keyChanged: !!keyChanged };
    }).catch(function (e) {
      var c = classifyListError(e);
      if (c.kind === 'invalid') { reg.keyInvalidAt = Date.now(); persist(); }
      return { ok: false, kind: c.kind, message: c.message };
    });
  }

  function markListMissingRemoved() { /* مقصود: لا وسم تلقائي من القائمة وحدها */ }

  /* ═════════ الاستمرارية (kv بلا أسرار) ═════════ */
  function persist() {
    try {
      if (!App.db || typeof App.db.kvSet !== 'function') return;
      App.db.kvSet(REG_KV_KEY, JSON.parse(JSON.stringify(reg)));
    } catch (e) { /* لا شيء حرج — السجل إرشادي */ }
  }
  function load() {
    if (!App.db || typeof App.db.kvGet !== 'function') return Promise.resolve();
    return App.db.kvGet(REG_KV_KEY).then(function (v) {
      if (v && typeof v === 'object') {
        reg.fetchedAt = Number(v.fetchedAt) || 0;
        reg.keyFingerprint = String(v.keyFingerprint || '');
        reg.models = Array.isArray(v.models) ? v.models : [];
        reg.evidence = (v.evidence && typeof v.evidence === 'object') ? v.evidence : {};
        reg.tasks = (v.tasks && typeof v.tasks === 'object') ? v.tasks : {};
        reg.diag = Array.isArray(v.diag) ? v.diag.slice(-DIAG_MAX) : [];
        reg.lastChoice = (v.lastChoice && typeof v.lastChoice === 'object') ? v.lastChoice : {};
        reg.keyInvalidAt = Number(v.keyInvalidAt) || 0;
      }
      ready = true;
    }).catch(function () { ready = true; });
  }

  /* ═════════ أدلة الاستخدام لكل مهمة ═════════ */
  function taskStats(task, model) {
    var t = reg.tasks[task];
    return (t && t[model]) || null;
  }
  function recordResult(task, model, ok, latencyMs, errorKind) {
    if (!TASKS[task] || !model) return;
    reg.tasks[task] = reg.tasks[task] || {};
    var st = reg.tasks[task][model] = reg.tasks[task][model] || { okCount: 0, failCount: 0 };
    var now = Date.now();
    if (ok) {
      st.okCount = (st.okCount || 0) + 1;
      st.lastOkAt = now;
      st.lastLatencyMs = Math.max(1, Math.round(Number(latencyMs) || 0));
    } else {
      st.failCount = (st.failCount || 0) + 1;
      st.lastFailAt = now;
      st.lastErrorKind = String(errorKind || 'unknown');
    }
    reg.evidence[model] = reg.evidence[model] || {};
    reg.evidence[model].lastUsedAt = now;
    reg.diag.push({ at: now, task: task, model: String(model), ok: !!ok, latencyMs: Math.round(Number(latencyMs) || 0), errorKind: ok ? null : String(errorKind || 'unknown') });
    if (reg.diag.length > DIAG_MAX) reg.diag = reg.diag.slice(-DIAG_MAX);
    persist();
  }

  /* ═════════ الاختبار الصغير المصرَّح به — فحص دعم المخرجات المنظمة ═════════
     يرسل طلب توليد حقيقي صغير (~15 رمزاً) — لا يُستدعى أبداً دون opts.authorized.
     الخطوات: كامل (JSON+مخطط) → JSON بلا مخطط → نص فقط (jsonOk=false إن نجح النص). */
  var _call = null; /* يُحقن من ai.js عند تحميله (تجميع المسارين Tauri/متصفح) */
  function setCallTransport(fn) { _call = fn; }

  var PROBE_SCHEMA = { type: 'OBJECT', properties: { ok: { type: 'STRING' } }, required: ['ok'] };
  var PROBE_PROMPT = 'Return exactly this JSON object and nothing else: {"ok":"yes"}';

  function probeStructured(apiKey, model, opts) {
    opts = opts || {};
    if (opts.authorized !== true) {
      /* حماية التكلفة: طلب توليد قد يُحتسب — ممنوع بلا موافقة صريحة */
      return Promise.resolve({ refused: true, reason: 'unauthorized', message: 'probe requires explicit authorization' });
    }
    if (!String(apiKey || '').trim()) return Promise.resolve({ refused: true, reason: 'nokey' });
    if (!model) return Promise.resolve({ refused: true, reason: 'nomodel' });
    var t0 = Date.now();
    function attempt(json, schema, noThinking) {
      var probeT = (App.ai && App.ai.POLICY && App.ai.POLICY.TIMEOUT && App.ai.POLICY.TIMEOUT.probe) || 30000;
      return _call(String(apiKey), String(model), PROBE_PROMPT, json, schema, noThinking, 64, { timeoutMs: probeT });
    }
    return attempt(true, PROBE_SCHEMA, true)
      .catch(function (e) {
        /* رفض 400 على thinkingConfig/المخطط → درجة أخف على نفس النموذج */
        var m = String((e && e.message) || e || '');
        if (/invalid argument|INVALID_ARGUMENT|thinking|schema|responseSchema/i.test(m)) return attempt(true, null, true);
        throw e;
      })
      .then(function (raw) {
        var s = String(raw || '').replace(/```(?:json)?/i, '').replace(/```$/, '').trim();
        var okJson = false;
        try {
          var o = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
          okJson = !!(o && o.ok);
        } catch (e) { okJson = false; }
        var lat = Date.now() - t0;
        reg.evidence[model] = reg.evidence[model] || {};
        reg.evidence[model].jsonOk = okJson;
        reg.evidence[model].probedAt = Date.now();
        reg.evidence[model].probeLatencyMs = lat;
        reg.evidence[model].probeErrorKind = null;
        reg.diag.push({ at: Date.now(), task: 'probe', model: String(model), ok: true, latencyMs: lat, errorKind: null });
        if (reg.diag.length > DIAG_MAX) reg.diag = reg.diag.slice(-DIAG_MAX);
        refreshLastChoices(); /* الأسباب المعروضة تُحدَّث فوراً بعد الدليل الجديد */
        persist();
        return { refused: false, ok: true, jsonOk: okJson, latencyMs: lat };
      })
      .catch(function (e) {
        var msg = String((e && e.message) || e || '');
        var c = classifyListError(e);
        var kind = /not found|no longer available|not supported/i.test(msg) ? 'model' : (c.kind === 'network' ? 'badrequest' : c.kind);
        reg.evidence[model] = reg.evidence[model] || {};
        reg.evidence[model].probedAt = Date.now();
        reg.evidence[model].probeErrorKind = kind;
        reg.diag.push({ at: Date.now(), task: 'probe', model: String(model), ok: false, latencyMs: Date.now() - t0, errorKind: kind });
        if (reg.diag.length > DIAG_MAX) reg.diag = reg.diag.slice(-DIAG_MAX);
        refreshLastChoices();
        persist();
        return { refused: false, ok: false, jsonOk: null, errorKind: kind, message: msg.slice(0, 200) };
      });
  }

  /* إعادة احتساب أسباب آخر اختيار لكل مهمة (محلي خالص — بلا شبكة) —
     تُستدعى بعد تغيّر الأدلة (اختبار/اختفاء) كي لا تعرض اللوحة أسباباً قديمة
     تناقض رقاقات الحالة الحالية */
  function refreshLastChoices() {
    try {
      var settings = (App.state && App.state.settings) || {};
      Object.keys(TASKS).forEach(function (t) { candidatesFor(t, settings); });
    } catch (e) { /* لا شيء حرج */ }
  }

  /* ═════════ توفر النموذج — من القائمة لا من الاسم ═════════ */
  /* (+34) استبعاد نماذج الصوت (TTS) والصور والفيديو والتضمين من مهام توليد النصوص وJSON */
  var NON_TEXT_MODEL_RE = /(-tts\b|tts-|-image\b|-image-generation|-image-preview|imagen-|veo-|lyria-|-embedding|embedding-|^aqa\b|-native-audio|-live\b|-transcribe|-robotics|deep-research-)/i;
  function isTextModel(m) {
    if (!m || !m.name) return false;
    return !NON_TEXT_MODEL_RE.test(String(m.name));
  }
  function supportsGenerate(m) { return m && Array.isArray(m.methods) && m.methods.indexOf('generateContent') >= 0 && isTextModel(m); }

  function liveModels() {
    if (!reg.models.length) return [];
    return reg.models.filter(function (m) {
      if (!m || !m.name) return false;
      var ev = reg.evidence[m.name];
      if (ev && ev.removedAt) return false;
      return supportsGenerate(m);
    });
  }

  /* ═════════ الترتيب — المهمة × القدرات × سياسة التكلفة × نجاحك الأخير ═════════ */
  function recencyScore(lastOkAt) {
    if (!lastOkAt) return 0;
    var ageDays = Math.max(0, (Date.now() - lastOkAt) / 86400000);
    return 2 * Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS); /* اليوم=2 · أسبوع=1 · أسبوعان=0.5 */
  }

  function scoreTask(task, model, candidates, costPolicy) {
    var spec = TASKS[task] || TASKS.translate; /* مهمة غير مسجلة → سلوك الترجمة المحافظ */
    var ev = reg.evidence[model] || {};
    var st = taskStats(task, model);
    var reasons = [];
    var score = 0;

    /* (أ) القدرة — من الأدلة فقط، لا من رقم الإصدار ولا من الاسم.
       الوزن خاص بالمهمة: البطاقات/القصة تطلب البنية، والترجمة تتسامح مع النص */
    var outLim = null;
    var known = (reg.models || []).filter(function (m) { return m.name === model; })[0];
    if (known) outLim = known.outputTokenLimit;
    if (ev.jsonOk === true) {
      score += spec.jsonWeight;
      reasons.push({ key: 'selReasonJsonOk', params: { t: ev.probedAt } });
      if (spec.outputBonus && outLim && outLim >= spec.minOutputTokens) {
        score += spec.outputBonus;
        reasons.push({ key: 'selReasonOutputOk', params: { n: outLim } });
      } else if (spec.outputBonus && outLim && outLim < spec.minOutputTokens) {
        reasons.push({ key: 'selReasonOutputShort', params: { n: outLim, need: spec.minOutputTokens } });
      }
    } else if (ev.jsonOk === false) {
      score += 0;
      reasons.push({ key: 'selReasonTextOnly' });
    } else {
      score += spec.jsonWeight / 2; /* بلا دليل — بين المختبر والنصي؛ الحالة تعرض "لم يُختبر" */
      reasons.push({ key: 'selReasonUntested' });
      if (costPolicy === 'cautious') { score -= 1; reasons.push({ key: 'selReasonCautious' }); }
    }

    /* (ب) جودة المخرجات التقريبية — نسبة نجاح مساراتك على هذه المهمة */
    if (st && (st.okCount + st.failCount) > 0) {
      var rate = st.okCount / (st.okCount + st.failCount);
      score += 2 * rate;
      reasons.push({ key: 'selReasonSuccessRate', params: { pct: Math.round(rate * 100), ok: st.okCount, fail: st.failCount } });
    }

    /* (ج) النجاح الأخير — الأحدث يفوز (نصف عمر أسبوع) */
    var rs = recencyScore(st && st.lastOkAt);
    score += rs;
    if (rs > 0) reasons.push({ key: 'selReasonLastOk', params: { t: st.lastOkAt, ms: st.lastLatencyMs } });

    /* (د) الزمن — الأسرع في استخداماتك الفعلية */
    var lats = [];
    candidates.forEach(function (c) {
      var s2 = taskStats(task, c);
      if (s2 && s2.lastLatencyMs) lats.push({ m: c, ms: s2.lastLatencyMs });
    });
    if (lats.length > 1) {
      var fastest = lats.reduce(function (a, b) { return (b.ms < a.ms ? b : a); });
      var slowest = lats.reduce(function (a, b) { return (b.ms > a.ms ? b : a); });
      if (slowest.ms > fastest.ms) {
        var v = 1 - ((st && st.lastLatencyMs ? st.lastLatencyMs : 0) - fastest.ms) / (slowest.ms - fastest.ms);
        score += Math.max(0, Math.min(1, v));
        if (model === fastest.m) reasons.push({ key: 'selReasonFastest', params: { ms: fastest.ms } });
      }
    }

    return { score: score, reasons: reasons };
  }

  /* ═════════ المرشحون لكل مهمة — سلسلة الاتصال الفعلية ═════════ */
  function candidatesFor(task, settings) {
    settings = settings || (App.state && App.state.settings) || {};
    var costPolicy = settings.costPolicy || 'any';
    var manual = settings.modelMode === 'manual';
    var manualModel = String(settings.model || '').trim();
    var isDead = App.ai && typeof App.ai.isDeadModel === 'function' ? App.ai.isDeadModel(manualModel) : false;

    var list = liveModels();
    var fromList = list.length > 0;
    if (!fromList) {
      /* لا قائمة بعد (لم تُجلَب) — سلسلة الإقلاع المدمجة تضمن استمرار العمل */
      list = (App.ai && App.ai.bootstrapChain ? App.ai.bootstrapChain() : []).map(function (n) {
        return { name: n, displayName: n, methods: ['generateContent'], outputTokenLimit: null };
      });
    }

    var names = [];
    list.forEach(function (m) { if (names.indexOf(m.name) < 0) names.push(m.name); });

    var scored = names.map(function (n) {
      var s = scoreTask(task, n, names, costPolicy);
      var ev = reg.evidence[n] || {};
      if (ev.removedAt) { s.score = -100; s.reasons.push({ key: 'selReasonGone' }); }
      else if (fromList) reasonsList(s, { key: 'selReasonInList', params: { t: reg.fetchedAt } });
      return { name: n, score: s.score, reasons: s.reasons, m: list.filter(function (x) { return x.name === n; })[0] };
    });
    scored.sort(function (a, b) { return b.score - a.score; });

    var chain, mode, firstReasons;
    if (manual && manualModel && !isDead) {
      /* الاختيار اليدوي ثابت — التلقائي لا يتجاوزه أبداً؛ يبقى الباقي احتياطاً عند العطل */
      chain = [manualModel].concat(scored.map(function (c) { return c.name; }).filter(function (n) { return n !== manualModel; }));
      mode = 'manual';
      var evM = reg.evidence[manualModel] || {};
      firstReasons = [{ key: 'selReasonManual' }];
      if (fromList && !reg.models.some(function (m) { return m.name === manualModel; }))
        firstReasons.push({ key: 'selReasonNotInList' });
      if (evM.jsonOk === false) firstReasons.push({ key: 'selReasonTextOnly' });
      if (evM.jsonOk === true) firstReasons.push({ key: 'selReasonJsonOk', params: { t: evM.probedAt } });
    } else if (manual && manualModel && isDead) {
      /* نموذج يدوي متوقف (DEAD) — نتجاهله مع إعلان السبب */
      chain = scored.map(function (c) { return c.name; });
      mode = 'auto';
      firstReasons = scored.length ? scored[0].reasons.concat([{ key: 'selReasonManualDead' }]) : [];
    } else {
      chain = scored.map(function (c) { return c.name; });
      mode = 'auto';
      firstReasons = scored.length ? scored[0].reasons : [];
    }
    if (!fromList && chain.length) firstReasons = firstReasons.concat([{ key: 'selReasonDefaultChain' }]);

    var choice = { task: task, mode: mode, model: chain[0] || '', chain: chain, reasons: firstReasons, chainSize: chain.length, fromList: fromList, at: Date.now() };
    reg.lastChoice[task] = { model: choice.model, mode: mode, reasons: firstReasons, at: choice.at };
    return choice;
  }
  function reasonsList(s, r) { s.reasons.push(r); }

  /* تفسير ترتيب نموذج بعينه في مهمة بعينها — للعرض والتشخيص */
  function explainFor(task, model) {
    var settings = (App.state && App.state.settings) || {};
    var names = liveModels().map(function (m) { return m.name; });
    if (!names.length) {
      names = (App.ai && App.ai.bootstrapChain ? App.ai.bootstrapChain() : []);
    }
    return scoreTask(task, String(model), names, settings.costPolicy || 'any');
  }

  /* ═════════ أحداث التحديث: تغيّر المفتاح / انتهاء الصلاحية / اختفاء نموذج ═════════ */
  function onKeyChangedIfNeeded(apiKey) {
    var fp = fingerprint(apiKey);
    if (reg.keyFingerprint && reg.keyFingerprint !== fp) {
      /* المفتاح تغيّر — القائمة المرتبطة بالمفتاح القديم تصبح موثوقة تاريخياً فقط */
      reg.fetchedAt = 0;
      reg.models = [];
      reg.autoRefreshDone = false;
      reg.lastChoice = {};
      persist();
      return true;
    }
    return false;
  }

  function onKeyInvalid() {
    reg.keyInvalidAt = Date.now();
    persist();
  }

  function markModelGone(model, reason) {
    if (!model) return false;
    var ev = reg.evidence[model] = reg.evidence[model] || {};
    var first = !ev.removedAt;
    ev.removedAt = Date.now();
    ev.removedReason = String(reason || 'not-found');
    persist();
    return first;
  }

  var _refreshing = false;
  function refreshInBackground() {
    if (_refreshing) return Promise.resolve({ skipped: true });
    var key = (App.state && App.state.settings && App.state.settings.apiKey) || '';
    if (!String(key).trim()) return Promise.resolve({ skipped: true, reason: 'nokey' });
    _refreshing = true;
    return checkKey(key).then(function (res) {
      _refreshing = false;
      return res;
    }).catch(function (e) {
      _refreshing = false;
      throw e;
    });
  }

  /* اختفاء نموذج أثناء التوليد (404) → وسم + تحديث القائمة مرة واحدة تلقائياً */
  function onModelNotFound(model) {
    var first = markModelGone(model, '404-during-call');
    if (first) {
      refreshLastChoices(); /* الأسباب تعكس الاختفاء فوراً */
      if (!reg.autoRefreshDone) {
        reg.autoRefreshDone = true;
        persist();
        refreshInBackground();
      }
    }
    return first;
  }

  /* ═════════ الحالة المقروءة للواجهة — «المفتاح صالح، لم يُختبر توليد البطاقات» ═════════ */
  function statusSummary() {
    var settings = (App.state && App.state.settings) || {};
    var hasKey = !!String(settings.apiKey || '').trim();
    var stale = reg.fetchedAt > 0 && (Date.now() - reg.fetchedAt) > LIST_TTL_MS;
    var tasks = {};
    Object.keys(TASKS).forEach(function (task) {
      var ch = reg.lastChoice[task] || {};
      var ev = ch.model ? (reg.evidence[ch.model] || {}) : {};
      var st = ch.model ? taskStats(task, ch.model) : null;
      tasks[task] = {
        model: ch.model || '',
        mode: ch.mode || '',
        reasons: ch.reasons || [],
        jsonOk: (ev.jsonOk === true) ? true : (ev.jsonOk === false ? false : null),
        probedAt: ev.probedAt || 0,
        lastOkAt: (st && st.lastOkAt) || 0,
        removed: !!(ch.model && reg.evidence[ch.model] && reg.evidence[ch.model].removedAt)
      };
    });
    return {
      hasKey: hasKey,
      keyStatus: settings.keyStatus || 'unchecked',
      keyInvalidAt: reg.keyInvalidAt,
      fetchedAt: reg.fetchedAt,
      stale: stale,
      modelCount: liveModels().length,
      fromList: reg.models.length > 0,
      tasks: tasks,
      diagCount: reg.diag.length
    };
  }

  /* خيارات القائمة المنسدلة — النماذج الحية أولاً ثم سلسلة الإقلاع */
  function modelOptions(settings) {
    settings = settings || {};
    var out = [];
    liveModels().forEach(function (m) { out.push(m.name); });
    (App.ai && App.ai.bootstrapChain ? App.ai.bootstrapChain() : []).forEach(function (n) {
      if (out.indexOf(n) < 0) out.push(n);
    });
    var manual = String(settings.model || '').trim();
    if (manual && settings.modelMode === 'manual' && out.indexOf(manual) < 0 && !(App.ai && App.ai.isDeadModel && App.ai.isDeadModel(manual))) out.unshift(manual);
    return out;
  }

  function clearAll() {
    reg.fetchedAt = 0; reg.keyFingerprint = ''; reg.models = []; reg.evidence = {};
    reg.tasks = {}; reg.diag = []; reg.lastChoice = {}; reg.autoRefreshDone = false; reg.keyInvalidAt = 0;
    persist();
  }

  App.aiModels = {
    TASKS: TASKS,
    load: load,
    checkKey: checkKey,
    listModels: listModels,
    refreshInBackground: refreshInBackground,
    onKeyChangedIfNeeded: onKeyChangedIfNeeded,
    onKeyInvalid: onKeyInvalid,
    onModelNotFound: onModelNotFound,
    markModelGone: markModelGone,
    recordResult: recordResult,
    probeStructured: probeStructured,
    setCallTransport: setCallTransport,
    candidatesFor: candidatesFor,
    explainFor: explainFor,
    statusSummary: statusSummary,
    modelOptions: modelOptions,
    taskStats: taskStats,
    evidenceOf: function (m) { return reg.evidence[m] || null; },
    rawModels: function () { return reg.models.slice(); },
    lastChoiceOf: function (task) { return reg.lastChoice[task] || null; },
    diagnose: function () { return reg.diag.slice(); },
    fingerprint: fingerprint,
    clearAll: clearAll,
    isStale: function () { return reg.fetchedAt > 0 && (Date.now() - reg.fetchedAt) > LIST_TTL_MS; },
    DOCS_URL: DOCS_URL
  };
})();
