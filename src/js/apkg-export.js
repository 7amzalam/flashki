/* Flashki — apkg-export.js : تصدير رزم Anki حقيقية (.apkg) — المهمة 07
   ═══ حزمة APKG صحيحة: ZIP + collection.anki2 (سكيمة 11) + خريطة وسائط + ملفات مرقمة ═══
   • فصل نمط الملاحظة عن وجه البطاقة: أنماط Flashki بحقول وقوالب — المحتوى في الحقول والوجه من القالب.
   • معرّفات مستقرة: معرفات الملاحظة/البطاقة/GUID/القسم مشتقة حتمياً من معرفات Flashki —
     إعادة التصدير تعطي نفس GUIDs فحدّث الرزمة في Anki بلا مضاعفة.
   • الاتجاهان: معكوس بنمطين (t2n+n2t)، أو نمط واحد حسب الاتجاهات الموجودة؛ والقوالب محمولة (qfmt/afmt قياسية).
   • Cloze: الملاحظة المستوردة أصلاً من Anki تُصدَّر بنصها الأصلي {{c1::}} ونمط Cloze — تعمل الفراغات في Anki.
   • الوسائط: تضمين اختياري (افتراضياً) — dataURL → ملفات حسب المحتوى (hash) بأسماء مستقرة وخريطة media.
   • المهارات: الفهم يُصدَّر دوماً؛ مهارات الكتابة/التعبير/الاستماع تُستبعد افتراضياً (خيار آمن) أو
     تتحول بقرار المستخدم الصريح إلى ملاحظات تدريب أساسية — والتحويل الضائع معلن قبل التصدير.
   • المحتوى دون تقدم: لا سجل ولا جدولة — بطاقات جديدة فقط، وتصدير الجدولة معطل بوضوح
     (يتطلب تحويل موثق واختباراً مستقلاً قبل تمكينه).
   • بلا كشف بيانات: conf/dconf بحدود الافتراضات القياسية — لا ملف شخصي ولا إعدادات ولا مفاتيح.
   • الاسم: flashki-<نطاق>-<تاريخ>.apkg — ولا يُستخدم collection.apkg للرزم العادية إطلاقاً. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var DAY = 86400000;
  var FS = '\x1f'; /* فاصل حقول Anki */

  /* ═════════ أدوات حتمية: hash وsha1 ═════════ */
  function hash64(s) { /* FNV-1a مزدوج — حتمي ومستقر */
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = ((h1 ^ c) * 16777619) >>> 0;
      h2 = ((h2 + c) * 2654435761) >>> 0;
    }
    return ((h1 >>> 0) * 4294967296 + (h2 >>> 0)) % 9007199254740991;
  }
  function base36(n, len) {
    var out = '', digits = '0123456789abcdefghijklmnopqrstuvwxyz';
    while (n > 0) { out = digits[n % 36] + out; n = Math.floor(n / 36); }
    while (out.length < (len || 1)) out = '0' + out;
    return out || '0';
  }
  /* SHA-1 متزامن صغير — لحساب csum بطريقة Anki (أول 8 خانات سدس عشرية) */
  function sha1Hex(str) {
    function rl(v, n) { return (v << n) | (v >>> (32 - n)); }
    var msg = unescape(encodeURIComponent(str));
    var ml = msg.length;
    var words = [];
    for (var i = 0; i < ml; i++) words[i >> 2] = (words[i >> 2] || 0) | (msg.charCodeAt(i) << (24 - (i % 4) * 8));
    words[ml >> 2] = (words[ml >> 2] || 0) | (0x80 << (24 - (ml % 4) * 8));
    var nWords = (((ml + 8) >> 6) + 1) * 16;
    for (var w = words.length; w < nWords; w++) words[w] = 0;
    words[nWords - 1] = ml * 8;
    var H = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    for (var b = 0; b < nWords; b += 16) {
      var W = words.slice(b, b + 16);
      for (var t = 16; t < 80; t++) W[t] = rl(W[t - 3] ^ W[t - 8] ^ W[t - 14] ^ W[t - 16], 1);
      var a = H[0], bb = H[1], c = H[2], d = H[3], e = H[4], f, k;
      for (var t2 = 0; t2 < 80; t2++) {
        if (t2 < 20) { f = (bb & c) | (~bb & d); k = 0x5A827999; }
        else if (t2 < 40) { f = bb ^ c ^ d; k = 0x6ED9EBA1; }
        else if (t2 < 60) { f = (bb & c) | (bb & d) | (c & d); k = 0x8F1BBCDC; }
        else { f = bb ^ c ^ d; k = 0xCA62C1D6; }
        var tmp = (rl(a, 5) + f + e + k + W[t2]) >>> 0;
        e = d; d = c; c = rl(bb, 30) >>> 0; bb = a; a = tmp;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + bb) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0; H[4] = (H[4] + e) >>> 0;
    }
    return H.map(function (x) { return ('00000000' + x.toString(16)).slice(-8); }).join('');
  }
  function ankiCsum(sfld) {
    return parseInt(sha1Hex(String(sfld || '').trim()).slice(0, 8), 16);
  }

  /* ═════════ كاتب ZIP — مخزن أو deflate-raw، جدول مركزي كامل ═════════ */
  var _deflate = null; /* يُحقن للاختبارات (Node zlib) — الافتراضي CompressionStream الأصلي */
  function setDeflate(fn) { _deflate = fn; }
  var CRC_TABLE = null;
  function crc32(buf) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); CRC_TABLE[n] = c; }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function deflateRaw(u8) {
    if (_deflate) return Promise.resolve(_deflate(u8));
    if (typeof CompressionStream !== 'function') return Promise.resolve(u8); /* بلا ضغط: مخزن — صحيح ومقبول */
    var cs = new CompressionStream('deflate-raw');
    var stream = new Blob([u8]).stream().pipeThrough(cs);
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }
  function zipWriteEntries(entries) { /* [{name, data:Uint8Array}] → Promise<Uint8Array> */
    var parts = [], central = [], offset = 0;
    var chain = Promise.resolve();
    entries.forEach(function (e) {
      chain = chain.then(function () {
        return deflateRaw(e.data).then(function (comp) {
          var useComp = comp.length < e.data.length;
          var method = useComp ? 8 : 0;
          var data = useComp ? comp : e.data;
          var crc = crc32(e.data);
          var nameB = new TextEncoder().encode(e.name);
          var lh = new Uint8Array(30);
          var dv = new DataView(lh.buffer);
          dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true);
          dv.setUint16(8, method, true); dv.setUint32(10, 0, true); dv.setUint32(14, crc, true);
          dv.setUint32(18, data.length, true); dv.setUint32(22, e.data.length, true);
          dv.setUint16(26, nameB.length, true); dv.setUint16(28, 0, true);
          parts.push(lh, nameB, data);
          var ch = new Uint8Array(46);
          var cv = new DataView(ch.buffer);
          cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
          cv.setUint16(8, 0, true); cv.setUint16(10, method, true); cv.setUint32(12, 0, true);
          cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, e.data.length, true);
          cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
          central.push(ch, nameB);
          offset += 30 + nameB.length + data.length;
        });
      });
    });
    return chain.then(function () {
      var cdSize = central.reduce(function (s, p) { return s + p.length; }, 0);
      var eocd = new Uint8Array(22);
      var ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
      ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
      var all = parts.concat(central, [eocd]);
      var total = all.reduce(function (s, p) { return s + p.length; }, 0);
      var out = new Uint8Array(total), pos = 0;
      all.forEach(function (p) { out.set(p, pos); pos += p.length; });
      return out;
    });
  }

  /* ═════════ الأنماط — فصل نمط الملاحظة عن وجه البطاقة ═════════ */
  var CARD_CSS = '.card{font-family:Arial;font-size:20px;text-align:center;color:#000;background:#fff}hr#answer{border:none;border-top:2px dotted #ccc;width:60%}';
  var LATEX_PRE = '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n';
  var MODEL_FIELDS = [
    { name: 'Term', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
    { name: 'Translation', sticky: false, rtl: true, font: 'Arial', size: 20, media: [] },
    { name: 'Example', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
    { name: 'ExampleTranslation', sticky: false, rtl: true, font: 'Arial', size: 20, media: [] },
    { name: 'Notes', sticky: false, rtl: true, font: 'Arial', size: 20, media: [] },
    { name: 'Image', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
    { name: 'Audio', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] }
  ];
  function makeModel(id, name, type, tmpls, sortf, req) {
    return { id: id, name: name, type: type, mod: Math.floor(id / 1000), usn: -1, sortf: sortf, did: null,
      tmpls: tmpls, flds: MODEL_FIELDS, css: CARD_CSS, latexPre: LATEX_PRE, latexPost: '\\end{document}',
      req: req, tags: [], vers: [] };
  }
  /* النماذج الأربعة: اتجاه واحد →، اتجاه واحد ←، معكوس ↔، وCloze — ونمط التدريب للمهارات إن اختير */
  function buildModels(extraTraining) {
    var models = {};
    var m1 = 1760000000001, m2 = 1760000000002, m3 = 1760000000003, m4 = 1760000000004, m5 = 1760000000005;
    models[m1] = makeModel(m1, 'Flashki — Basic → (term first)', 0, [
      { name: '→', ord: 0, qfmt: '{{Term}}<br>{{Image}}<br>{{Audio}}', afmt: '{{FrontSide}}<hr id=answer>{{Translation}}<br><span class=ex>{{Example}}<br>{{ExampleTranslation}}</span><br><span class=note>{{Notes}}</span>', bqfmt: '', bafmt: '', did: null, bflg: 0 }
    ], 0, [[0, 'any', [0]]]);
    models[m2] = makeModel(m2, 'Flashki — Basic ← (translation first)', 0, [
      { name: '←', ord: 0, qfmt: '{{Translation}}', afmt: '{{FrontSide}}<hr id=answer>{{Term}}<br>{{Image}}<br>{{Audio}}<br><span class=ex>{{ExampleTranslation}}</span>', bqfmt: '', bafmt: '', did: null, bflg: 0 }
    ], 0, [[0, 'any', [1]]]);
    models[m3] = makeModel(m3, 'Flashki — Basic ↔ (reversed)', 0, [
      { name: '→', ord: 0, qfmt: '{{Term}}<br>{{Image}}<br>{{Audio}}', afmt: '{{FrontSide}}<hr id=answer>{{Translation}}<br><span class=ex>{{Example}}<br>{{ExampleTranslation}}</span><br><span class=note>{{Notes}}</span>', bqfmt: '', bafmt: '', did: null, bflg: 0 },
      { name: '←', ord: 1, qfmt: '{{Translation}}', afmt: '{{FrontSide}}<hr id=answer>{{Term}}<br>{{Image}}<br>{{Audio}}<br><span class=ex>{{ExampleTranslation}}</span>', bqfmt: '', bafmt: '', did: null, bflg: 0 }
    ], 0, [[0, 'any', [0]], [1, 'any', [1]]]);
    /* Cloze: حقله الأصلي — النمط يولد الفراغات في Anki */
    var clozeModel = makeModel(m4, 'Flashki — Cloze', 1, [
      { name: 'Cloze', ord: 0, qfmt: '{{cloze:Text}}', afmt: '{{cloze:Text}}<br>{{Back Extra}}', bqfmt: '', bafmt: '', did: null, bflg: 0 }
    ], 0, []);
    clozeModel.flds = [
      { name: 'Text', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
      { name: 'Back Extra', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] }
    ];
    models[m4] = clozeModel;
    if (extraTraining) {
      models[m5] = makeModel(m5, 'Flashki — Training (skills)', 0, [
        { name: 'تدريب', ord: 0, qfmt: '{{Prompt}}<br><small class=skill>{{Skill}}</small>', afmt: '{{FrontSide}}<hr id=answer>{{Answer}}', bqfmt: '', bafmt: '', did: null, bflg: 0 }
      ], 0, [[0, 'any', [0]]]);
      models[m5].flds = [
        { name: 'Prompt', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] },
        { name: 'Answer', sticky: false, rtl: true, font: 'Arial', size: 20, media: [] },
        { name: 'Skill', sticky: false, rtl: false, font: 'Arial', size: 20, media: [] }
      ];
    }
    return models;
  }

  /* ═════════ الوسائط — dataURL → ملفات بأسماء محتوى مستقرة ═════════ */
  var EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/flac': 'flac' };
  function parseDataUrl(d) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(d || '');
    if (!m) return null;
    var bin = atob(m[2]);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: m[1], bytes: bytes, ext: EXT_BY_MIME[m[1]] || 'bin' };
  }
  function mediaName(dataUrl) {
    var p = parseDataUrl(dataUrl);
    if (!p) return null;
    return 'flashki-' + base36(hash64(dataUrl.split(',').slice(1).join(',')), 12) + '.' + p.ext;
  }

  /* ═════════ جمع النطاق — الكل / قسم وأفرعه / بطاقات محددة ═════════ */
  function collectScope(scope, opts) {
    return App.store.getMeanings().then(function (meanings) {
      var all = (meanings || []).filter(function (m) { return !m.deletedAt; });
      var chosen;
      if (scope === 'all') chosen = all;
      else if (scope === 'deck') {
        return App.store.getDecks().then(function (decks) {
          if(App.fullDeckPaths) decks=App.fullDeckPaths(decks);
          var d = null;
          decks.forEach(function (x) { if (x.id === opts.deckId) d = x; });
          if (!d) throw new Error('القسم المطلوب غير موجود');
          var subtree = {};
          subtree[d.id] = true;
          decks.forEach(function (x) { if (x.name.indexOf(d.name + '::') === 0) subtree[x.id] = true; });
          chosen = all.filter(function (m) { return subtree[m.deckId]; });
          return { meanings: chosen, deckLabel: d.name, decks: decks };
        });
      } else if (scope === 'cards') {
        var ids = {};
        (opts.meaningIds || []).forEach(function (id) { ids[id] = true; });
        chosen = all.filter(function (m) { return ids[m.id]; });
        if (!chosen.length) throw new Error('لم تُحدَّد أي بطاقة');
      } else throw new Error('نطاق غير معروف: ' + scope);
      return Promise.resolve({ meanings: chosen, deckLabel: scope === 'all' ? 'الكل' : '', decks: null });
    });
  }

  /* ═════════ بناء الرزمة — المعاينة ثم الاعتماد ═════════
     المهمة 08: format='colpkg' → حزمة مجموعة توافقية (meta ver=2 + جدولة اختيارية)
     مع تحذير صريح أن الاستيراد في Anki يستبدل المجموعة الحالية. سجل المراجعات (revlog)
     لا يُصدَّر أبداً — معلن في التقرير ولا يُدّعى نقل كامل للتاريخ. */
  function buildExport(scope, opts) {
    opts = opts || {};
    var includeMedia = opts.includeMedia !== false;
    var skillsOption = opts.skillsOption || 'exclude'; /* exclude آمن | basic بقرار صريح */
    var isColpkg = opts.format === 'colpkg';
    var withSched = !!(isColpkg && opts.scheduling);
    var schedClozeWarned = false;
    var colCrtSec = Math.floor(Date.now() / DAY) * DAY / 1000; /* نفس crt المستخدم في colRow */
    var now = Date.now();
    return collectScope(scope, opts).then(async function (sc) {
      if(includeMedia && App.deckMedia)sc.meanings=await App.deckMedia.expand(sc.meanings);
      return App.db.getAll('questions').then(function (questions) {
        var meanings = sc.meanings;
        var losses = [], warnings = [];
        var decksSet = {};
        meanings.forEach(function (m) { if (m.deckId) decksSet[m.deckId] = true; });
        return App.store.getDecks().then(function (decks) {
          if(App.fullDeckPaths) decks=App.fullDeckPaths(decks);
          var usedDecks = (decks || []).filter(function (d) { return decksSet[d.id] && !d.deletedAt; });
          /* أقسام الأجداد الافتراضية؟ لا — أقسام Flashki مسطحة بأسمائها كما هي */
          /* تجميع: لكل معنى نوع الملاحظة والحقول والبطاقات */
          var qByMeaning = {};
          questions.forEach(function (q) { if (!q.deletedAt) (qByMeaning[q.meaningId] || (qByMeaning[q.meaningId] = [])).push(q); });
          var SKILL_NAMES = { writing: 'writing', production: 'production', listening: 'listening' };
          var counts = { meanings: meanings.length, notes: 0, cards: 0, clozeNotes: 0, noStudyCards: 0, trainingNotes: 0, excludedQuestions: 0, mediaFiles: 0, decks: usedDecks.length };
          var notesArr = [], cardsArr = [];
          var mediaFiles = {}; /* filename → bytes */
          var mediaOrder = []; /* filename list → خريطة مرقمة */
          var notetypeStats = {};
          var trainingStats = {};
          var nextPos = 1;
          /* أقسام Anki: معرفات حتمية من الاسم */
          var ankiDecks = {}; var deckDidByFk = {};
          var didBase = 1780000000000;
          usedDecks.forEach(function (d, i) {
            var did = didBase + (hash64('flashki-deck:' + d.name) % 1000000000);
            deckDidByFk[d.id] = did;
            ankiDecks[did] = { id: did, name: d.name, mod: Math.floor(did / 1000), usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], mixed: 0, collapsed: false, browserCollapsed: false, desc: 'استورد من Flashki', dyn: 0, conf: 1, extendNew: 10, extendRev: 50 };
          });
          function noteIdFor(meaningId) { return 1800000000000 + (hash64('flashki-note:' + meaningId) % 100000000000); }
          function guidFor(meaningId) { return base36(hash64('flashki-guid:' + meaningId), 11); }
          function cardIdFor(qid) { return 1810000000000 + (hash64('flashki-card:' + qid) % 100000000000); }

          meanings.forEach(function (m) {
            var qs = (qByMeaning[m.id] || []).filter(function (q) { return q.skill === 'comprehension'; });
            var extras = (qByMeaning[m.id] || []).filter(function (q) { return q.skill !== 'comprehension'; });
            /* وسائط المعنى → ملفات حسب المحتوى */
            var imgRef = '', audioRefs = [];
            if (m.media) {
              if (m.media.image) {
                var nm = mediaName(m.media.image);
                if (nm) {
                  if (!(nm in mediaFiles)) { var p = parseDataUrl(m.media.image); mediaFiles[nm] = p.bytes; mediaOrder.push(nm); }
                  imgRef = '<img src="' + nm + '">';
                }
              }
              ['audioTerm','audioPause','audioPlural','audioNative','audioExample'].forEach(function (k) {
                if (m.media[k]) {
                  var nm2 = mediaName(m.media[k]);
                  if (nm2) {
                    if (!(nm2 in mediaFiles)) { var p2 = parseDataUrl(m.media[k]); mediaFiles[nm2] = p2.bytes; mediaOrder.push(nm2); }
                    audioRefs.push('[sound:' + nm2 + ']');
                  }
                }
              });
            }
          var isCloze = m.ankiModel && /cloze/i.test(m.ankiModel) && m.ankiFields && m.ankiFields.length &&
              /\{\{c\d+\s*::/.test(m.ankiFields[0].value || '');
            var noteId = noteIdFor(m.id);
            var guid = guidFor(m.id);
            var flds, modelKey, cardOrds;
            /* المهمة 08: خريطة الأسئلة للاتجاهات لنقل الجدولة الموثق */
            var qT = null, qN = null;
            qs.forEach(function (q) { if ((q.direction || 't2n') === 't2n' && !qT) qT = q; if ((q.direction || 't2n') === 'n2t' && !qN) qN = q; });
            function schedRowFor(q, ord) {
              /* الحقول الموثقة فقط — بلا اختلاق: الجديدة تبقى جديدة، والتعلم تقريبي بثوانٍ يونكس،
                 والمراجعة بأيام منذ crt، والمعلقة queue=-1 بموعدها المحفوظ. FSRS لا يُعادل قسراً. */
              var s = q && q.srs ? q.srs : null;
              if (!withSched || !q) return { type: 0, queue: 0, due: nextPos++, ivl: 0, factor: 0, reps: 0, lapses: 0, left: 0 };
              if (q.suspendedUntil && q.suspendedUntil > now) {
                return { type: 2, queue: -1, due: Math.max(0, Math.ceil((q.suspendedUntil - colCrtSec * 1000) / DAY)), ivl: s ? s.interval || 0 : 0, factor: s ? Math.round((s.ease || 2.5) * 1000) : 0, reps: s ? s.reps || 0 : 0, lapses: s ? s.lapses || 0 : 0, left: 0 };
              }
              if (!s || s.status === 'new' || !s.reps) return { type: 0, queue: 0, due: nextPos++, ivl: 0, factor: 0, reps: 0, lapses: 0, left: 0 };
              if (s.status === 'learning') {
                return { type: 1, queue: 1, due: Math.max(now, s.due || 0) / 1000 | 0, ivl: 0, factor: 0, reps: s.reps || 0, lapses: s.lapses || 0, left: 0 };
              }
              var dueDays = Math.ceil(((s.due || now) - colCrtSec * 1000) / DAY);
              return { type: 2, queue: 2, due: dueDays, ivl: Math.max(1, s.interval || 1), factor: Math.round(Math.min(3.5, Math.max(1.3, s.ease || 2.5)) * 1000), reps: s.reps || 0, lapses: s.lapses || 0, left: 0 };
            }
            if (isCloze) {
              /* Cloze — النص الأصلي بفراغاته؛ بطاقات Anki تتولد لكل رقم فراغ */
              var textVal = m.ankiFields[0].value || '';
              var extraVal = m.ankiFields[1] ? m.ankiFields[1].value : '';
              /* مراجع الوسائط الأصلية داخل نص Cloze → ملفاتنا المستقرة حسب خزانات المعنى، بترتيب معلن */
              if (includeMedia) {
                var imgReplaced = false, sndT = false, sndN = false;
                textVal = textVal
                  .replace(/<img[^>]*src\s*=\s*"[^"]*"[^>]*>/gi, function () {
                    if (!imgReplaced && m.media && m.media.image) {
                      var nmI = mediaName(m.media.image);
                      if (nmI) {
                        if (!(nmI in mediaFiles)) { mediaFiles[nmI] = parseDataUrl(m.media.image).bytes; mediaOrder.push(nmI); }
                        imgReplaced = true;
                        return '<img src="' + nmI + '">';
                      }
                    }
                    losses.push('نص Cloze «' + (m.lemma || '') + '»: مرجع صورة بلا خزانة مطابقة — أزيل من النص (الأصل باقٍ في الحقول الأصلية بالمكتبة)');
                    return '';
                  })
                  .replace(/\[sound:([^\]]+)\]/gi, function () {
                    var slot = !sndT && m.media && m.media.audioTerm ? 'audioTerm' : (!sndN && m.media && m.media.audioNative ? 'audioNative' : null);
                    if (slot) {
                      var nmS = mediaName(m.media[slot]);
                      if (nmS) {
                        if (!(nmS in mediaFiles)) { mediaFiles[nmS] = parseDataUrl(m.media[slot]).bytes; mediaOrder.push(nmS); }
                        if (slot === 'audioTerm') sndT = true; else sndN = true;
                        return '[sound:' + nmS + ']';
                      }
                    }
                    losses.push('نص Cloze «' + (m.lemma || '') + '»: مرجع صوت بلا خزانة مطابقة — أزيل (الأصل باقٍ في حقول المصدر)');
                    return '';
                  });
              } else {
                textVal = textVal.replace(/<img[^>]*>/gi, '').replace(/\[sound:[^\]]*\]/gi, '');
              }
              flds = [textVal, extraVal];
              modelKey = 1760000000004;
              var clozeNums = {};
              String(textVal).replace(/\{\{c(\d+)\s*::/gi, function (_, n) { clozeNums[n] = true; return ''; });
              cardOrds = Object.keys(clozeNums).sort(function (a, b) { return a - b; }).map(function (n, i) { return i; });
              counts.clozeNotes++;
              notetypeStats['Flashki — Cloze'] = (notetypeStats['Flashki — Cloze'] || 0) + 1;
            } else {
              /* نمط أساسي حسب الاتجاهات المتاحة */
              var dirs = {};
              qs.forEach(function (q) { dirs[q.direction || 't2n'] = true; });
              var hasT = dirs.t2n, hasN = dirs.n2t;
              if (hasT && hasN) { modelKey = 1760000000003; cardOrds = [0, 1]; notetypeStats['Flashki — Basic ↔'] = (notetypeStats['Flashki — Basic ↔'] || 0) + 1; }
              else if (hasT) { modelKey = 1760000000001; cardOrds = [0]; notetypeStats['Flashki — Basic →'] = (notetypeStats['Flashki — Basic →'] || 0) + 1; }
              else if (hasN) { modelKey = 1760000000002; cardOrds = [0]; notetypeStats['Flashki — Basic ←'] = (notetypeStats['Flashki — Basic ←'] || 0) + 1; }
              else { modelKey = 1760000000001; cardOrds = [0]; notetypeStats['Flashki — Basic →'] = (notetypeStats['Flashki — Basic →'] || 0) + 1; if (!m.translation) { counts.noStudyCards++; warnings.push('معنى بلا سؤال فهم وبلا ترجمة («' + (m.lemma || '') + '») صُدِّر كبطاقة أمامية فقط'); } }
              var ex0 = (m.examples && m.examples[0]) || null;
              var imageField = includeMedia ? imgRef : '';
              var audioField = includeMedia ? audioRefs.join('<br>') : '';
              if (!includeMedia && (imgRef || audioRefs.length)) losses.push('وسائط «' + (m.lemma || '') + '» بلا تضمين — أزيلت مراجعها من الحقول');
              flds = [m.lemma || '', m.translation || '', ex0 ? ex0.text : '', ex0 ? (ex0.translation || '') : '', m.notes || '', imageField, audioField];
            }
            var sfld = flds[0];
            var mod = Math.floor(noteId / 1000);
            notesArr.push({
              id: noteId, guid: guid, mid: modelKey, mod: mod, usn: -1,
              tags: (m.tags || []).join(' '), flds: flds.join(FS), sfld: sfld, csum: ankiCsum(sfld), flags: 0, data: ''
            });
            cardOrds.forEach(function (ord) {
              /* المهمة 08: جدولة colpkg الموثقة — بالاتجاه للبطاقات الأساسية؛ Cloze تبقى جديدة (رَبط كل فراغ بسؤاله غير موثق) */
              var qForOrd = null;
              if (withSched && !isCloze) qForOrd = (modelKey === 1760000000002) ? qN : (ord === 0 ? (qT || qN) : qN);
              if (withSched && isCloze && !schedClozeWarned) { losses.push('جدولة بطاقات Cloze لا تُصدَّر — ربط كل فراغ بسؤاله غير موثق؛ تُصدَّر الفرق الجديدة'); schedClozeWarned = true; }
              var sr = schedRowFor(qForOrd, ord);
              cardsArr.push({
                id: cardIdFor(m.id + '#' + ord), nid: noteId, did: deckDidByFk[m.deckId] || null, ord: ord,
                mod: mod, usn: -1, type: sr.type, queue: sr.queue, due: sr.due, ivl: sr.ivl, factor: sr.factor, reps: sr.reps, lapses: sr.lapses, left: 0, odue: 0, odid: 0, flags: 0, data: ''
              });
            });
            /* مهارات خاصة: استبعاد أو تحويل بقرار صريح */
            extras.forEach(function (q) {
              if (skillsOption === 'exclude') { counts.excludedQuestions++; return; }
              /* التحويل لملاحظة تدريب أساسية — فقدان معلن: الاستماع يفقد الصوت المرتبط بالسؤال */
              if (q.skill === 'listening') warnings.push('تحويل سؤال استماع («' + (q.front || '') + '») إلى نص — الصوت الخاص بالسؤال لا يُحفظ (الوسائط المرتبطة بالمعنى تبقى)');
              var tid = noteIdFor(m.id + ':tr:' + q.id);
              var tflds = [q.front || '', q.back || '', q.skill || SKILL_NAMES[q.skill] || q.skill];
              notesArr.push({ id: tid, guid: base36(hash64('flashki-guid:' + m.id + ':tr:' + q.id), 11), mid: 1760000000005, mod: Math.floor(tid / 1000), usn: -1, tags: (m.tags || []).join(' '), flds: tflds.join(FS), sfld: tflds[0], csum: ankiCsum(tflds[0]), flags: 0, data: '' });
              cardsArr.push({ id: cardIdFor(q.id + ':tr'), nid: tid, did: deckDidByFk[m.deckId] || null, ord: 0, mod: Math.floor(tid / 1000), usn: -1, type: 0, queue: 0, due: nextPos++, ivl: 0, factor: 0, reps: 0, lapses: 0, left: 0, odue: 0, odid: 0, flags: 0, data: '' });
              counts.trainingNotes++;
              trainingStats[q.skill] = (trainingStats[q.skill] || 0) + 1;
            });
          });
          /* بلا بطاقات في قسم؟ أضف الأقسام المستخدمة فقط — وبطاقات دون قسم إلى القسم الافتراضي */
          cardsArr.forEach(function (c) { if (c.did == null) c.did = 1780000000000; });
          if (!ankiDecks[1780000000000] && cardsArr.some(function (c) { return c.did === 1780000000000; })) {
            ankiDecks[1780000000000] = { id: 1780000000000, name: 'Flashki', mod: 1780000000, usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], mixed: 0, collapsed: false, browserCollapsed: false, desc: 'استورد من Flashki', dyn: 0, conf: 1, extendNew: 10, extendRev: 50 };
          }
          var models = buildModels(skillsOption === 'basic' && counts.trainingNotes > 0);
          counts.notes = notesArr.length;
          counts.cards = cardsArr.length;
          counts.mediaFiles = includeMedia ? mediaOrder.length : 0;
          /* ═══ collection.anki2 — سكيمة 11 ═══ */
          var conf = { nextPos: nextPos, activeDecks: [1], sortType: 'note', sortBackwards: false, addToCur: true, curDeck: 1, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, roulette: false, autosave: true, dayLearn: false, curModel: 1760000000001, nextModel: 1760000000006 };
          /* dconf الكلاسيكي الموثق (شكل Anki 2.1) — تقبله الإصدارات الحديثة، وبلا إعدادات مستخدم */
          var dconf = { '1': { id: 1, name: 'Default', mod: 0, usn: -1, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false, desc: '',
            new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true },
            rev: { bury: true, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, ease4: 1.3, perDay: 200, minSpace: 1 },
            lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 } } };
          var colModels = {}; Object.keys(models).forEach(function (k) { colModels[k] = models[k]; });
          var colDecks = {}; Object.keys(ankiDecks).forEach(function (k) { colDecks[k] = ankiDecks[k]; });
          /* زيادة معرف القسم الافتراضي 1؟ Anki يحتاج قسماً بمعرف 1 افتراضياً عند الاستيراد؟ — الاستيراد يدمج؛ نضيفه احتياطاً */
          if (!colDecks['1']) colDecks['1'] = { id: 1, name: 'Default', mod: 0, usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], mixed: 0, collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 10, extendRev: 50 };
          var colRow = {
            crt: colCrtSec, mod: Math.floor(now / 1000), scm: Math.floor(now / 1000),
            ver: 11, dty: 0, usn: 0, ls: 0,
            conf: JSON.stringify(conf), models: JSON.stringify(colModels), decks: JSON.stringify(colDecks), dconf: JSON.stringify(dconf), tags: JSON.stringify({})
          };
          var dbBytes = buildCollectionBytes2(colRow, notesArr, cardsArr);
          /* ═══ ملفات الرزمة ═══
             apkg: collection.anki2 (مسار الرزم العادي).
             colpkg (المهمة 08): collection.anki21 + collection.anki2 (نفس سكيمة 11 —
             مثل تخطيط Anki التوافقي؛ المستورد الرسمي يقرأ anki21 ولا يقبل غيابها —
             مُتحقَّق منه فعلياً بمكتبة Anki 26.11) + meta بروتوكل ver=2. */
          var entries;
          if (isColpkg) {
            entries = [
              { name: 'collection.anki21', data: dbBytes },
              { name: 'collection.anki2', data: dbBytes.slice(0) },
              { name: 'meta', data: new Uint8Array([0x08, 0x02]) }
            ];
          } else {
            entries = [{ name: 'collection.anki2', data: dbBytes }];
          }
          var mediaMap = {};
          if (includeMedia) {
            mediaOrder.forEach(function (nm, i) { mediaMap[String(i)] = nm; });
            mediaOrder.forEach(function (nm, i) { entries.push({ name: String(i), data: mediaFiles[nm] }); });
          }
          entries.push({ name: 'media', data: new TextEncoder().encode(JSON.stringify(mediaMap)) });
          return zipWriteEntries(entries).then(function (zipBytes) {
            if (withSched) warnings.push('الاستيراد في Anki يستبدل المجموعة الحالية بالكامل — استخدم ملفاً تجريبياً فارغاً أولاً');
            if (withSched) warnings.push('سجل المراجعات (revlog) غير مضمَّن — لا نقل كامل لتاريخ الدراسة');
            var report = {
              ok: true, fileName: isColpkg ? buildCollectionFileName(now) : buildFileName(scope, sc.deckLabel, now),
              format: isColpkg ? 'colpkg' : 'apkg',
              counts: counts,
              notetypes: Object.keys(notetypeStats).map(function (k) { return { name: k, notes: notetypeStats[k] }; }),
              training: trainingStats,
              decks: usedDecks.map(function (d) { return d.name; }),
              mediaFiles: includeMedia ? mediaOrder.slice() : [],
              losses: losses, warnings: warnings,
              scheduling: withSched, sizeBytes: zipBytes.length
            };
            return { bytes: zipBytes, report: report };
          });
        });
      });
    });
  }

  /* بناء collection.anki2 عبر sql.js — سكيمة Anki 11 الموثقة */
  var _readySQL = null;
  function setReadySQL(SQL) { _readySQL = SQL; }
  function ensureSQL() {
    if (_readySQL) return Promise.resolve(_readySQL);
    if (typeof initSqlJs !== 'function') return Promise.reject(new Error('sql.js غير محمل'));
    return initSqlJs({ locateFile: function (f) { return 'vendor/' + f; } }).then(function (SQL) { _readySQL = SQL; return SQL; });
  }
  function buildCollectionBytes2(colRow, notesArr, cardsArr) {
    if (!_readySQL) throw new Error('مصنع sql.js غير مجهز');
    var db = new _readySQL.Database();
    db.run('CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);');
    db.run('CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);');
    db.run('CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);');
    db.run('CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);');
    db.run('CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);');
    db.run('INSERT INTO col VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [1, colRow.crt, colRow.mod, colRow.scm, colRow.ver, colRow.dty, colRow.usn, colRow.ls, colRow.conf, colRow.models, colRow.decks, colRow.dconf, colRow.tags]);
    notesArr.forEach(function (n) {
      db.run('INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?,?)', [n.id, n.guid, n.mid, n.mod, n.usn, n.tags, n.flds, n.sfld, n.csum, n.flags, n.data]);
    });
    cardsArr.forEach(function (c) {
      db.run('INSERT INTO cards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [c.id, c.nid, c.did, c.ord, c.mod, c.usn, c.type, c.queue, c.due, c.ivl, c.factor, c.reps, c.lapses, c.left, c.odue, c.odid, c.flags, c.data]);
    });
    var bin = db.export();
    db.close();
    return new Uint8Array(bin);
  }
  function buildFileName(scope, deckLabel, now) {
    var d = new Date(now);
    function p2(x) { return ('0' + x).slice(-2); }
    var stamp = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
    var slug = scope === 'all' ? 'all' : scope === 'cards' ? 'cards' : 'deck-' + String(deckLabel || 'deck').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase();
    /* الاسم لا يكون collection.apkg إطلاقاً */
    return 'flashki-' + slug + '-' + stamp + '.apkg';
  }
  /* المهمة 08: اسم حزمة المجموعة — collection.colpkg اسم Anki القياسي؛ نتجنبه أيضاً
     لمنع الخلط مع ملفات المستخدم، والامتداد .colpkg وحده كافٍ للتمييز */
  function buildCollectionFileName(now) {
    var d = new Date(now);
    function p2(x) { return ('0' + x).slice(-2); }
    var stamp = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
    return 'flashki-collection-' + stamp + '.colpkg';
  }

  /* ═════════ الواجهة العامة ═════════ */
  App.apkgExport = {
    buildExport: function (scope, opts) {
      /* تجهيز مصنع sql.js ثم البناء — كله محلي */
      return ensureSQL().then(function () { return buildExport(scope, opts); });
    },
    setReadySQL: setReadySQL, buildCollectionBytes2: buildCollectionBytes2,
    setDeflate: setDeflate,
    /* المهمة 09: كاتب ZIP العام — يستهلكه xlsxio لدفاتر الجداول (بلا رخص خارجية) */
    zipWriteEntries: zipWriteEntries,
    buildFileName: buildFileName, buildCollectionFileName: buildCollectionFileName, mediaName: mediaName,
    hash64: hash64, guidFor: function (mid) { return base36(hash64('flashki-guid:' + mid), 11); }
  };
})();
