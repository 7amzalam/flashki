/* Flashki — speech.js : التجميع الصوتي وخريطة التوقيت (المهمة 12)
   ─ المشكلة: التهيئة المسبقة كانت تطلق طلب نطق لكل مفردة (قصة = 1 + N كلمة،
     بطاقات = 3 طلبات لكل بطاقة) — سلسلة اتصالات خارجية تلقائية مكلفة.
   ─ الحل: طلب نطق واحد لكل صوت/لغة يُعيد التسجيل مع حدود زمنية دقيقة للكلمات
     (WordBoundary من محرك Edge TTS) — تُحفظ خريطة التوقيت وتُشغَّل القصة وكل
     جملة وكل كلمة من نفس الملف دون أي اتصال إضافي.
   ─ القواعد (وثيقة المهمة 12):
     · لا تخمين للتوقيت بعدد الحروف — التوقيت من بيانات المحرك الفعلية حصراً.
     · تقدير الحجم للقرار فقط (تقسيم الدفعات ومهلة النقل) وليس للتوقيت.
     · تجاوز الحد الآمن → تقسيم لأقل عدد عملي من الدفعات عند حدود الجمل،
       مع تقدير حجم الرد، والتحقق من التغطية والمعرّفات.
     · الصحيح يُحفظ والناقص يُعاد وحده بطلب فردي (ضمن سياسة المهمة 11).
     · بلا توقيتات موثوقة: يبقى السرد الكامل والنطق عند الضغط فقط — بلا
       سلسلة طلبات لكل مفردة، وما صار متاحاً يُوضَّح للمستخدم.
   ─ سجل الخرائط: localStorage (بيانات صغيرة مشتقة) بلا تعديل على مخطط DB —
     صوت الدفعات نفسه يبقى في audio_cache كما هو (تراجع أسهل، بلا ترحيل). */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;

  /* ═════════ حد الأمان: بايتات UTF-8 للنص داخل رسالة SSML واحدة ═════════
     حد المحرك العملي ≈ 8KB للرسالة؛ نترك هامشاً لرأس SSML والتهريب. */
  var SAFE_REQUEST_BYTES = 6000;
  var BYTES_PER_SECOND_AUDIO = 6144; /* الصوت 48 kbps ≈ 6KB/s — لتقدير حجم الرد فقط */
  var WORDS_PER_SECOND = 2.2;        /* لتقدير مدة الرد في مهلة النقل فقط */
  var PAD_START_S = 0.05;            /* حشوة تشغيل حول حدود معلومة — تشكيل إشارة لا تخمين */
  var PAD_END_S = 0.09;
  var MIN_COVER_RATIO = 0.6;         /* تغطية مقبولة لمقطع: 60% من توكيناته على الأقل */
  var MAP_LS_KEY = 'flashki_speech_map_v1';
  /* السعة: قصة واحدة + مقاطع دفعة بطاقات كاملة (60 مقطعاً ≈ 12KB) —
     الإدخالات صغيرة (بلا صوت) والصوت نفسه يبقى في audio_cache */
  var MAP_MAX_ENTRIES = 120;

  /* ═════════ تقدير البايتات والتوكين ═════════ */
  function utf8Bytes(str) {
    var s = String(str || ''), n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }
  /* توكين مطابقة حدود الكلمات: حروف/أرقام يونيكود فقط بحالة موحدة —
     يوازي normStoryWord في handlers.js كي يلتقي القاموس بالنطق */
  function normTok(w) {
    return String(w || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  }
  function tokenize(text) {
    var out = [], m, re = /[\p{L}\p{N}'’-]+/gu, s = String(text || '');
    while ((m = re.exec(s)) !== null) {
      var t = normTok(m[0]);
      if (t) out.push(t);
    }
    return out;
  }

  /* ═════════ تقسيم الجمل — نفس نمط العرض (حدود الجمل بلا فقد نص) ═════════ */
  function splitSentences(text) {
    var raw = String(text || '').replace(/\r\n/g, '\n').split(/(?<=[.!?؟…])\s+|\n+/);
    return raw.map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
  }

  /* ═════════ خطة الدفعات: أقل عدد عملي عند حدود الجمل ═════════
     الجملة الأطول من الحد تبقى كاملة في دفعة وحدها — لا قص داخل الجملة
     كي تبقى معرّفات الجمل صحيحة. كل دفعة تحمل جملها بمؤشراتها الأصلية. */
  function planBatches(text, maxBytes) {
    var limit = maxBytes || SAFE_REQUEST_BYTES;
    var sents = splitSentences(text);
    if (!sents.length) return [];
    var batches = [], cur = null, curBytes = 0;
    for (var i = 0; i < sents.length; i++) {
      var sb = utf8Bytes(sents[i]);
      var addBytes = cur ? curBytes + 1 + sb : sb;
      if (cur && addBytes > limit) { batches.push(cur); cur = null; curBytes = 0; }
      if (!cur) { cur = { text: '', sentences: [] }; curBytes = 0; }
      cur.sentences.push({ text: sents[i], index: i });
      cur.text = cur.text ? (cur.text + '\n' + sents[i]) : sents[i];
      curBytes += (cur.sentences.length > 1 ? 1 : 0) + sb;
      if (curBytes > limit) { batches.push(cur); cur = null; curBytes = 0; }
    }
    if (cur) batches.push(cur);
    return batches;
  }

  /* ═════════ ربط حدود الكلمات الواردة بمقاطع الدفعة (المعرفات) ═════════
     تمشي الحدود بالترتيب مقابل توكينات كل مقطع؛ إعادة مزامنة حتى 2 توكين،
     والحدود الشاردة تُهمل بلا انهيار (ترتيب المزود قد يختلف — الاختبار يفحصه).
     يعيد: { per: {id → {words,s,d,matched,expected}}, order, missingIds } */
  function mapBoundaries(segments, boundaries) {
    var per = {}, order = [];
    var segs = [];
    for (var i = 0; i < segments.length; i++) {
      var s = { id: segments[i].id, toks: tokenize(segments[i].text) };
      segs.push(s);
      order.push(s.id);
      per[s.id] = { id: s.id, words: [], s: -1, d: 0, matched: 0, expected: s.toks.length };
    }
    var si = 0, ti = 0;
    /* الترتيب الزمني للحدود هو الحقيقة (النطق متسلسل زمنياً) — ترتيب وصول
       الرسائل قد يختلف عن التسلسل الزمني، والفرز يضمن ربط كل نتيجة بمعرّفها */
    var sorted = (boundaries || []).slice().sort(function (a, b) {
      return (Number(a.offset) || 0) - (Number(b.offset) || 0);
    });
    for (var b = 0; b < sorted.length && si < segs.length; b++) {
      var bt = normTok(sorted[b].text);
      if (!bt) continue;
      var seg = segs[si];
      var hit = -1;
      for (var skip = 0; skip <= 2 && ti + skip < seg.toks.length; skip++) {
        if (seg.toks[ti + skip] === bt) { hit = skip; break; }
      }
      if (hit < 0) continue; /* حد شارد — يُهمل */
      ti += hit + 1;
      var st = Number(sorted[b].offset) / 1e7;  /* وحدات المحرك 100ns → ثوانٍ */
      var du = Number(sorted[b].duration) / 1e7;
      var rec = per[seg.id];
      rec.words.push({ w: bt, s: st, d: du });
      rec.matched++;
      if (rec.s < 0) rec.s = st;
      rec.d = st + du - rec.s;
      if (ti >= seg.toks.length) { si++; ti = 0; }
    }
    var missingIds = [];
    for (var k = 0; k < order.length; k++) {
      var r = per[order[k]];
      if (r.matched === 0 || (r.expected > 3 && r.matched < Math.ceil(r.expected * MIN_COVER_RATIO))) missingIds.push(r.id);
    }
    return { per: per, order: order, missingIds: missingIds };
  }

  /* ═════════ سجل خرائط التوقيت — localStorage بـ LRU صغير ═════════ */
  function loadMap() {
    try { return JSON.parse(localStorage.getItem(MAP_LS_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function saveMap(map) {
    try {
      var keys = Object.keys(map);
      while (keys.length > MAP_MAX_ENTRIES) {
        var oldest = null, oldestTs = Infinity;
        keys.forEach(function (k) {
          var ts = (map[k] && map[k].ts) || 0;
          if (ts < oldestTs) { oldestTs = ts; oldest = k; }
        });
        if (!oldest) break;
        delete map[oldest];
        keys = Object.keys(map);
      }
      localStorage.setItem(MAP_LS_KEY, JSON.stringify(map));
    } catch (e) { /* حصة ممتلئة — يبقى النطق عند الضغط فقط */ }
  }
  function mapPut(key, entry) {
    if (!key || !entry) return;
    var map = loadMap();
    entry.ts = Date.now();
    map[key] = entry;
    saveMap(map);
  }
  function mapGet(key) {
    if (!key) return null;
    var map = loadMap();
    var e = map[key];
    if (e) { e.ts = Date.now(); saveMap(map); }
    return e || null;
  }
  function mapDelete(key) {
    var map = loadMap();
    if (map[key]) { delete map[key]; saveMap(map); }
  }

  /* بصمة نص خفيفة — FNV-1a 32bit (اتساق كافٍ لكشف تعديل فقرة) */
  function textRev(text) {
    var h = 0x811c9dc5, s = String(text || '');
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return 'r' + h.toString(16);
  }

  /* ═════════ خريطة القصة: تحت مفتاح storyId ═════════
     entry = { v, ts, textRev, batches:[batchKey…], words:{norm→[{s,d,si,bi}]}, sents:[{s,d,si,bi}] } */
  function storyKeyOf(storyRef) { return 'story:' + (storyRef || 'last'); }
  function putStoryMap(storyRef, entry) { if (entry) mapPut(storyKeyOf(storyRef), entry); }
  function getStoryMap(storyRef, storyText) {
    var e = mapGet(storyKeyOf(storyRef));
    if (!e || !e.batches || !e.batches.length) return null;
    /* إبطال التوقيت الذي لم يعد مطابقاً للنص (تعديل فقرة = مراجعة جديدة) */
    if (storyText && e.textRev && e.textRev !== textRev(storyText)) { mapDelete(storyKeyOf(storyRef)); return null; }
    return e;
  }

  /* ═════════ خريطة مقاطع البطاقات: مفتاح مقطع → {b(batchKey), s, d} ═════════ */
  function putSegmentClip(segKey, batchKey, startSec, durSec) {
    if (!segKey || !batchKey) return;
    mapPut('seg:' + segKey, { b: batchKey, s: Math.max(0, startSec), d: durSec });
  }
  function getSegmentClip(segKey) {
    var e = mapGet('seg:' + segKey);
    return (e && e.b) ? e : null;
  }

  /* ═════════ ملفات الدفعات المخبأة ═════════ */
  function dbAudio(key) {
    return (App.db && App.db.audioCacheGet) ? App.db.audioCacheGet(key) : Promise.resolve(null);
  }
  var blobMem = new Map(); /* batchKey → Blob */
  function getBatchBlob(batchKey) {
    if (blobMem.has(batchKey)) return Promise.resolve(blobMem.get(batchKey));
    return dbAudio(batchKey).then(function (row) {
      if (row && row.audio_b64 && App.tts && App.tts.b64ToBlob) {
        var b = App.tts.b64ToBlob(row.audio_b64);
        if (b) { blobMem.set(batchKey, b); return b; }
      }
      return null;
    });
  }
  function setBatchBlob(batchKey, blob) { if (batchKey && blob) blobMem.set(batchKey, blob); }
  function saveBatchAudio(batchKey, kind, refId, voice, blob, fullText) {
    setBatchBlob(batchKey, blob);
    if (App.tts && App.tts.saveCacheRowPublic) {
      return App.tts.saveCacheRowPublic(batchKey, kind, refId || null, voice, blob, fullText);
    }
    return Promise.resolve(false);
  }

  /* ═════════ تشغيل مقطع زمني من ملف صوتي (Web Audio) ═════════
     يعيد true عند نجاح التشغيل، false عند غياب Web Audio/فشل الفك —
     والمستهلك يرجع حينها للنطق المستقل عند الضغط فقط (بلا طلبات تلقائية). */
  var audioCtx = null;
  var decodedCache = new Map(); /* batchKey → Promise<AudioBuffer> */
  var DECODED_CAP = 6;
  var activeSources = [];
  function getCtx() {
    if (audioCtx) return audioCtx;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (typeof AC !== 'function') return null;
      audioCtx = new AC();
    } catch (e) { audioCtx = null; }
    return audioCtx;
  }
  function decodeBatch(batchKey, blob) {
    if (decodedCache.has(batchKey)) return decodedCache.get(batchKey);
    var p = new Promise(function (resolve, reject) {
      var ctx = getCtx();
      if (!ctx || !blob) { reject(new Error('no web audio')); return; }
      var fr = new FileReader();
      fr.onload = function () {
        try {
          ctx.decodeAudioData(fr.result, function (buf) { resolve(buf); }, function () { reject(new Error('decode failed')); });
        } catch (e) { reject(e); }
      };
      fr.onerror = function () { reject(new Error('reader')); };
      fr.readAsArrayBuffer(blob);
    });
    decodedCache.set(batchKey, p);
    if (decodedCache.size > DECODED_CAP) decodedCache.delete(decodedCache.keys().next().value);
    return p;
  }
  let clipGeneration = 0;
  function stopClips() {
    clipGeneration++;
    for (const src of activeSources) {
      src.onended = null;
      try { src.stop(); } catch (_) {}
      try { src.disconnect(); } catch (_) {}
    }
    activeSources = [];
  }
  async function playClip(blob, batchKey, startSec, durSec, onStatus) {
    const generation = clipGeneration;
    try {
      const buf = await decodeBatch(batchKey, blob);
      // A cancelled request is handled. Returning false would launch fallback speech.
      if (generation !== clipGeneration) return true;
      const ctx = getCtx();
      if (!ctx || !buf) return false;
      if (ctx.state === 'suspended' && ctx.resume) await ctx.resume();
      if (generation !== clipGeneration) return true;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.onended = () => {
        activeSources = activeSources.filter(other => other !== src);
        src.disconnect();
        if (generation === clipGeneration && onStatus) { try { onStatus('end'); } catch (_) {} }
      };
      src.connect(ctx.destination);
      src.start(0, Math.max(0, startSec), Math.min(Math.max(0.15, durSec), Math.max(0.1, buf.duration - startSec)));
      activeSources.push(src);
      if (onStatus) { try { onStatus('play'); } catch (_) {} }
      return true;
    } catch (_) { return generation !== clipGeneration; }
  }

  function pickOccurrence(entry, normWord, hint) {
    if (!entry || !entry.words) return null;
    var occ = entry.words[normWord];
    if (!occ || !occ.length) return null;
    /* تفضيل الموضع كما ورد في الجملة (نطق السياق) — بمؤشر الجملة أو بنصها:
       التكرار في مواضع مختلفة يفحص صراحة في اختبارات القبول */
    if (hint && hint.si != null && hint.si >= 0) {
      for (var i = 0; i < occ.length; i++) if (occ[i].si === hint.si) return occ[i];
    }
    if (hint && hint.stx) {
      for (var j = 0; j < occ.length; j++) if (occ[j].stx === hint.stx) return occ[j];
    }
    return occ[0];
  }
  function playStoryWord(storyRef, word, hint, onStatus) {
    var entry = mapGet(storyKeyOf(storyRef));
    if (!entry || !entry.batches || !entry.batches.length) return Promise.resolve(false);
    var nw = normTok(word);
    if (!nw) return Promise.resolve(false);
    var occ = pickOccurrence(entry, nw, hint);
    if (!occ) return Promise.resolve(false);
    var batchKey = entry.batches[occ.bi || 0];
    if (!batchKey) return Promise.resolve(false);
    App.tts.cancel();
    const generation = clipGeneration;
    return getBatchBlob(batchKey).then(function (blob) {
      if (generation !== clipGeneration) return true;
      if (!blob) return false;
      return playClip(blob, batchKey, occ.s, occ.d, onStatus);
    });
  }
  function playStorySentence(storyRef, hint, onStatus) {
    var entry = mapGet(storyKeyOf(storyRef));
    if (!entry || !entry.sents) return Promise.resolve(false);
    var srec = null;
    for (var i = 0; i < entry.sents.length; i++) {
      var r = entry.sents[i];
      if (hint && hint.si != null && hint.si >= 0 && r.si === hint.si) { srec = r; break; }
      if (hint && hint.tx && r.tx === hint.tx) { srec = r; break; }
    }
    if (!srec) return Promise.resolve(false);
    var batchKey = entry.batches[srec.bi || 0];
    if (!batchKey) return Promise.resolve(false);
    App.tts.cancel();
    const generation = clipGeneration;
    return getBatchBlob(batchKey).then(function (blob) {
      if (generation !== clipGeneration) return true;
      if (!blob) return false;
      return playClip(blob, batchKey, srec.s, srec.d, onStatus);
    });
  }
  /* القصة كاملة: دفعة واحدة → تشغيل مباشر؛ عدة دفعات (نص ضخم) → تسلسل متصل.
     يوضح للمستخدم عبر onStatus('partial') أن التشغيل من دفعات متاحة فقط. */
  function playStoryFull(storyRef, onStatus) {
    var entry = mapGet(storyKeyOf(storyRef));
    if (!entry || !entry.batches || !entry.batches.length) return Promise.resolve(false);
    App.tts.cancel();
    const generation = clipGeneration;
    var keys = entry.batches.slice();
    if (keys.length === 1) {
      return getBatchBlob(keys[0]).then(function (blob) {
        if (generation !== clipGeneration) return true;
        if (!blob) return false;
        if (App.tts && App.tts.playAudioBlob) { App.tts.playAudioBlob(blob, onStatus); return true; }
        return false;
      });
    }
    var i = 0;
    if (onStatus) { try { onStatus('partial'); } catch (e0) {} }
    function next() {
      if (generation !== clipGeneration) return;
      if (i >= keys.length) { if (onStatus) { try { onStatus('end'); } catch (e) {} } return; }
      var idx = i++;
      getBatchBlob(keys[idx]).then(function (blob) {
        if (generation !== clipGeneration) return;
        if (!blob) { if (onStatus) { try { onStatus('error'); } catch (e2) {} } return; }
        playClip(blob, keys[idx], 0, 3600, function (ev) {
          if (ev === 'end') next();
          else if (ev === 'error') { if (onStatus) { try { onStatus('error'); } catch (e3) {} } }
        });
      });
    }
    next();
    return Promise.resolve(true);
  }

  /* ═════════ تنفيذ دفعة واحدة: طلب واحد → صوت + حدود → خريطة → تخزين ═════════
     يعيد { part, extraParts } أو null عند الفشل؛ part.siMap يربط معرّفات
     المقاطع بمؤشراتها، والناقص يُعاد وحده بطلب فردي (isRetry) ضمن سياسة 11. */
  function runBatch(job, text, segments, report, isRetry, batchKeyOverride) {
    var voice = job.voice;
    report.requests++;
    var transport = (App.tts && App.tts.edgeSpeakBatch) ? App.tts.edgeSpeakBatch : null;
    if (!transport) {
      report.errors.push('no batch transport');
      return Promise.resolve(null);
    }
    var keyOf = function (t) {
      if (batchKeyOverride && t === text) return batchKeyOverride;
      return (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(t, voice) : t;
    };
    return Promise.resolve()
      .then(function () { return transport.call(App.tts, text, voice, { bytes: utf8Bytes(text) }); })
      .then(function (res) {
        if (!res || !res.blob) throw new Error('empty audio');
        var bounds = (res && res.boundaries) || [];
        var mapped = mapBoundaries(segments, bounds);
        /* الناقص يُعاد وحده فقط حين أعاد المحرك حدوداً فعلاً — مزود بلا
           توقيتات لا يطلق أي سلسلة طلبات لكل مقطع (يبقى السرد الكامل) */
        if (mapped.missingIds.length && !isRetry && bounds.length > 0) {
          /* الناقص يُعاد وحده — طلب فردي لكل مقطع مفقود (وليس إعادة الدفعة) */
          var missingSegs = segments.filter(function (s) { return mapped.missingIds.indexOf(s.id) >= 0; });
          report.retried += missingSegs.length;
          var chain = Promise.resolve({ mapped: mapped, blob: res.blob, extraParts: [] });
          missingSegs.forEach(function (ms) {
            chain = chain.then(function (acc) {
              return runBatch(job, ms.text, [ms], report, true).then(function (res2) {
                if (!res2 || !res2.part) { return acc; /* الناقص يبقى — النطق عند الضغط فقط */ }
                var rec = res2.part.per[ms.id];
                if (rec && rec.words.length) {
                  acc.mapped.per[ms.id] = rec;
                  acc.mapped.missingIds = acc.mapped.missingIds.filter(function (x) { return x !== ms.id; });
                  acc.extraParts.push(res2.part);
                }
                return acc;
              });
            });
          });
          return chain.then(function (acc) { return { mapped: acc.mapped, blob: res.blob, extraParts: acc.extraParts }; });
        }
        return { mapped: mapped, blob: res.blob, extraParts: [] };
      })
      .then(function (acc) {
        var mapped = acc.mapped;
        var haveAny = mapped.order.some(function (id) { return mapped.per[id] && mapped.per[id].words.length > 0; });
        /* بلا توقيتات موثوقة: يبقى السرد الكامل (الصوت يُخزَّن للقصة كاملة)
           والنطق المستقل للجمل/الكلمات يُطلَب عند الضغط فقط — بلا خريطة مُختلقة */
        var part = { batchKey: keyOf(text), voice: voice, per: mapped.per, siMap: {}, txMap: {}, noTimings: !haveAny };
        if (!haveAny) report.errors.push('no timings — narration kept, word clips on click only');
        mapped.order.forEach(function (id, idx) {
          var src = segments[idx] || null;
          part.siMap[id] = src ? (src.si != null ? src.si : idx) : idx;
          part.txMap[id] = src ? tokenize(src.text).join(' ') : '';
        });
        return saveBatchAudio(part.batchKey, job.kind, job.refId, voice, acc.blob, text)
          .then(function () { return { part: part, extraParts: acc.extraParts }; });
      })
      .catch(function (e) {
        report.errors.push(String((e && e.message) || e));
        return null;
      });
  }

  /* مهمة القصة: خطة دفعات → طلب واحد لكل دفعة → خريطة موحّدة تحت storyId.
     تغطية سابقة كاملة (الصوت موجود في الكاش + الخريطة سليمة) → صفر طلبات.
     إبطال تلقائي: textRev = بصمة النص؛ تعديل فقرة يلغي الخريطة القديمة. */
  function storyCoverageOk(storyRef, voice, text) {
    var entry = getStoryMap(storyRef, text);
    if (!entry || !entry.batches || !entry.batches.length) return Promise.resolve(false);
    var batchKey = (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(text, voice) : text;
    return getBatchBlob(batchKey).then(function (b) { return !!b; });
  }
  function executeStoryJob(storyRef, voice, text, report) {
    report = report || { requests: 0, retried: 0, ok: 0, missing: [], errors: [] };
    /* لا تكرر طلب نتيجة محفوظة وصالحة (المهمة 12) */
    return storyCoverageOk(storyRef, voice, text).then(function (covered) {
      if (covered) { report.ok++; return report; }
      var plan = planBatches(text);
      if (!plan.length) return Promise.resolve(report);
      var parts = [];
      var chain = Promise.resolve();
      if (plan.length === 1) {
        /* دفعة واحدة: نص الطلب هو النص الأصلي كاملاً بفواصل فقراته —
           مفتاح الدفعة = مفتاح النص في tts.speak → تشغيل القصة كاملة
           من نفس الملف بلا أي طلب إضافي */
        var segs0 = plan[0].sentences.map(function (sn) {
          return { id: 'si' + sn.index, text: sn.text, si: sn.index };
        });
        var batchKey0 = (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(text, voice) : text;
        var job0 = { kind: 'story', refId: storyRef, voice: voice };
        chain = chain.then(function () {
          return runBatch(job0, text, segs0, report, false, batchKey0).then(function (res) {
            if (res && res.part) {
              res.extraParts.forEach(function (ep) { parts.push(ep); });
              parts.push(res.part);
            }
          });
        });
      } else {
      plan.forEach(function (batch) {
        chain = chain.then(function () {
          var segs = batch.sentences.map(function (sn) {
            return { id: 'si' + sn.index, text: sn.text, si: sn.index };
          });
          var batchKey = (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(batch.text, voice) : batch.text;
          var job = { kind: 'story', refId: storyRef, voice: voice };
          return runBatch(job, batch.text, segs, report, false, batchKey).then(function (res) {
            if (res && res.part) {
              res.extraParts.forEach(function (ep) { parts.push(ep); });
              parts.push(res.part);
            }
          });
        });
      });
      }
      return chain.then(function () {
        var batchesKeys = [], biOf = {};
        parts.forEach(function (p) {
          if (biOf[p.batchKey] == null) { biOf[p.batchKey] = batchesKeys.length; batchesKeys.push(p.batchKey); }
        });
        var words = {}, sents = [];
        parts.forEach(function (p) {
          var bi = biOf[p.batchKey] || 0;
          Object.keys(p.siMap).forEach(function (id) {
            var rec = p.per[id];
            if (!rec || !rec.words.length) return;
            var si = p.siMap[id];
            var tx = p.txMap[id] || '';
            sents.push({ s: Math.max(0, rec.s - PAD_START_S), d: rec.d + PAD_START_S + PAD_END_S, si: si, bi: bi, tx: tx });
            rec.words.forEach(function (w) {
              var arr = words[w.w] = words[w.w] || [];
              arr.push({ s: Math.max(0, w.s - PAD_START_S), d: w.d + PAD_START_S + PAD_END_S, si: si, bi: bi, stx: tx });
            });
          });
        });
        if (!batchesKeys.length) { report.errors.push('story map empty'); return report; }
        putStoryMap(storyRef, {
          v: 1, ts: Date.now(), textRev: textRev(text), batches: batchesKeys, words: words, sents: sents
        });
        report.ok++;
        report.missing = [];
        return report;
      });
    });
  }

  /* مهمة البطاقات: مقاطع بنفس الصوت تُجمَّع في دفعات حسب الحد الآمن —
     كل مقطع يبقى كاملاً داخل دفعته (معرّفه ثابت حتى لو تغيّر الترتيب)،
     ويُسجَّل في الخريطة تحت مفتاحه الفردي كي يجده tts.speak فوراً.
     التغطية السابقة تُستبعد أولاً — لا تكرار لطلب نتيجة محفوظة وصالحة. */
  function segmentCovered(seg, voice) {
    var segKey = (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(seg.text, voice) : seg.text;
    if (getSegmentClip(segKey)) return Promise.resolve(true);
    return dbAudio(segKey).then(function (row) { return !!(row && row.audio_b64); });
  }
  function executeCardsJob(refId, voice, segments, report) {
    report = report || { requests: 0, retried: 0, ok: 0, missing: [], errors: [] };
    if (!segments.length) return Promise.resolve(report);
    var todo = [];
    var chainCov = Promise.resolve();
    segments.forEach(function (s) {
      chainCov = chainCov.then(function () {
        return segmentCovered(s, voice).then(function (ok) { if (!ok) todo.push(s); });
      });
    });
    return chainCov.then(function () {
      if (!todo.length) { report.ok++; return report; }
      /* تجميع حتمي: كل مقطع كامل داخل دفعته؛ الحد الآمن يقسم القائمة فقط */
      var groups = [], cur = null, curBytes = 0;
      todo.forEach(function (s) {
        var sb = utf8Bytes(s.text);
        if (cur && curBytes + 1 + sb > SAFE_REQUEST_BYTES) { groups.push(cur); cur = null; curBytes = 0; }
        if (!cur) { cur = { segments: [], text: '', bytes: 0 }; }
        cur.segments.push(s);
        cur.text = cur.text ? (cur.text + '\n' + s.text) : s.text;
        curBytes += sb + (cur.segments.length > 1 ? 1 : 0);
      });
      if (cur) groups.push(cur);
      var chain = Promise.resolve();
      groups.forEach(function (group) {
        chain = chain.then(function () {
          var batchKey = (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(group.text, voice) : group.text;
          /* مفتاح كل مقطع في السجل = مفتاحه الصوتي (النص+الصوت) كي يجده
             tts.speak/playFromRegistry فوراً — المعرّف الداخلي للربط فقط */
          var idToKey = {};
          group.segments.forEach(function (s) {
            idToKey[s.id] = (App.tts && App.tts.cacheKeyFor) ? App.tts.cacheKeyFor(s.text, voice) : s.text;
          });
          var job = { kind: 'card', refId: refId, voice: voice };
          return runBatch(job, group.text, group.segments, report, false, batchKey).then(function (res) {
            if (!res || !res.part) return;
            var p = res.part;
            Object.keys(p.siMap).forEach(function (id) {
              var rec = p.per[id];
              if (!rec || !rec.words.length) return;
              var segKey = idToKey[id] || id;
              putSegmentClip(segKey, p.batchKey, Math.max(0, rec.s - PAD_START_S), rec.d + PAD_START_S + PAD_END_S);
            });
          });
        });
      });
      return chain.then(function () {
        report.ok++;
        return report;
      });
    });
  }

  /* ═════════ الواجهة العامة ═════════ */
  App.speech = {
    /* تخطيط وتنفيذ */
    planBatches: planBatches, runBatch: runBatch,
    executeStoryJob: executeStoryJob, executeCardsJob: executeCardsJob,
    mapBoundaries: mapBoundaries, tokenize: tokenize, normTok: normTok, utf8Bytes: utf8Bytes,
    splitSentences: splitSentences, textRev: textRev,
    /* السجل */
    getStoryMap: getStoryMap, putStoryMap: putStoryMap, storyKeyOf: storyKeyOf,
    getSegmentClip: getSegmentClip, putSegmentClip: putSegmentClip,
    getBatchBlob: getBatchBlob, setBatchBlob: setBatchBlob,
    /* التشغيل */
    playClip: playClip, stopClips: stopClips,
    playStoryWord: playStoryWord, playStorySentence: playStorySentence, playStoryFull: playStoryFull,
    /* الحدود المعلنة (للتقارير والاختبارات) */
    SAFE_REQUEST_BYTES: SAFE_REQUEST_BYTES
  };
})();
