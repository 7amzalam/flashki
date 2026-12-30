/* Flashki — colpkg.js : نقل مجموعة Anki الكاملة (.colpkg) في الاتجاهين — المهمة 08
   ═══ مسار مستقل عن استيراد الرزم العادية (apkg) وعن استعادة نسخة Flashki ═══
   • بنية الحزم الحقيقية (متحقَّق منها بمكتبة Anki الرسمية 26.11):
     - COLPKG القديم/التوافقي (meta ver=2): collection.anki21 (البيانات الكاملة، سكيمة 11
       في عمود col.ver) + collection.anki2 (خفض إصدار شبه فارغ — لا يُعتمد أبداً إذا وجد
       ملف أحدث) + media JSON {رقم: اسم} + ملفات مرقمة.
     - COLPKG الحديث (meta ver=3): collection.anki21b (SQLite مضغوط zstd) + media
       بروتوكل مضغوط zstd (MediaEntries: fname=1، size=2، sha1=3) + collection.anki2
       خفض فارغ — الاستيراد يتطلب دعم zstd في البيئة وإلا رُفض بتحذير واضح بلا استيراد
       صامت لقاعدة فارغة.
     - collection.apkg القديم (Anki ≤ 2.1.x): نفس بنية COLPKG القديم بلا ملف meta —
       يُتعرَّف عليه بالاسم، ولا يُعامل كرزمة أقسام عادية.
   • meta ملف بروتوكل ثنائي (0x08 0x0N → ver=N) وليس JSON.
   • الاستيراد الافتراضي في «مكتبة منفصلة»: كل الأقسام تحت جذر معزول بالاسم والتاريخ،
     ولا مطابقة لمحتوى المكتبة الحالية (كل شيء جديد داخل الدفعة)، وسجل الدفعات في meta
     يتيح الإزالة الكاملة لاحقاً. الاستبدال الشامل خيار صريح يتطلب نسخة قابلة للاستعادة
     (snapshotBackup الإلزامي من المهمة 02) وتأكيداً واضحاً.
   • التقدم/الجدولة: اختياري معطل افتراضياً — الحقول القابلة للتحويل الموثقة فقط
     (due/ivl/factor/reps/lapses من SM-2) + التعليق (queue=-1 → suspendedUntil)،
     ولا تعادل حالات FSRS بـ SM-2 قسراً ولا تُنقل.
   • سجل المراجعات (revlog): لا يُنقل في أي اتجاه — لا نقل كامل للتاريخ، ويُعلن ذلك
     دائماً في المعاينة والتقرير.
   • التصدير: COLPKG توافقي (legacy) حقيقي — collection.anki2 سكيمة 11 + media JSON +
     meta ver=2 — مع تحذير صريح أن استيراده في Anki يستبدل المجموعة الحالية.
     إذا تعذّر ضمان إخراج متوافق يُعطل التصدير المتأثر مع بيان القيود. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var DAY = 86400000;
  var ZSTD_MAGIC = [0x28, 0xB5, 0x2F, 0xFD];

  /* ═════════ zstd — دعم البيئة وقت التنفيذ فقط، بلا ادعاء ═════════ */
  var _zstd = null; /* يُحقن للاختبارات (Node zlib.zstdDecompressSync) */
  function setZstdDecompress(fn) { _zstd = fn; }
  function isZstdFrame(u8) {
    return u8 && u8.length > 4 && u8[0] === ZSTD_MAGIC[0] && u8[1] === ZSTD_MAGIC[1] && u8[2] === ZSTD_MAGIC[2] && u8[3] === ZSTD_MAGIC[3];
  }
  function zstdDecompress(u8) {
    if (_zstd) return Promise.resolve(_zstd(u8));
    if (window.fzstd) return Promise.resolve().then(function () {
      var chunks=[], length=0;
      var stream=new window.fzstd.Decompress(function(chunk){
        length+=chunk.length;
        if(length>512*1024*1024)throw Error('Zstandard size limit');
        chunks.push(chunk.slice());
      });
      stream.push(u8,true);
      var out=new Uint8Array(length), start=0;
      chunks.forEach(function(c){out.set(c,start); start+=c.length;});
      return out;
    });
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('no-decompressionstream'));
    }
    var ds;
    try { ds = new DecompressionStream('zstd'); }
    catch (e) { return Promise.reject(new Error('no-zstd-format')); }
    try {
      var stream = new Blob([u8]).stream().pipeThrough(ds);
      return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); }, function () {
        throw new Error('zstd-failed');
      });
    } catch (e) { return Promise.reject(new Error('zstd-failed')); }
  }
  /* وسائط الحزم الحديثة: ملفات مرقمة محتواها إطار zstd — تُفك عند القراءة إن وُجد الدعم */
  function mediaEntryMaybeZstd(u8, kind) {
    if (!isZstdFrame(u8)) return Promise.resolve(u8);
    return zstdDecompress(u8);
  }
  function zstdSupported() {
    if (_zstd || window.fzstd) return Promise.resolve(true);
    if (typeof DecompressionStream !== 'function') return Promise.resolve(false);
    try { new DecompressionStream('zstd'); return Promise.resolve(true); }
    catch (e) { return Promise.resolve(false); }
  }

  /* ═════════ بروتوكل صغير — meta وبيان الوسائط الحديث ═════════ */
  function readMetaVer(bytes) {
    /* CollectionPkgMeta { ver = 1 (varint) } — 0x08 0x0N */
    if (!bytes || bytes.length < 2 || bytes[0] !== 0x08) return null;
    return bytes[1] & 0x7f; /* varint بايت واحد يكفي (2 أو 3) */
  }
  /* MediaEntries { repeated MediaEntry entries = 1 }
     MediaEntry { fname = 1 (str) · size = 2 (varint) · sha1 = 3 (bytes) } */
  function parseMediaManifest(bytes) {
    var map = {}; /* index → fname */
    var p = 0;
    function varint() {
      var r = 0, s = 0;
      while (true) {
        if(p>=bytes.length) throw Error('Truncated Anki media metadata');
        var b = bytes[p++];
        r += (b & 0x7f) * Math.pow(2, s);
        if (!(b & 0x80)) break;
        s += 7;
        if (s > 42) throw new Error('بيان وسائط تالف (varint)');
      }
      return r;
    }
    function lenStr() {
      var n=varint();
      if(p+n>end) throw Error('Invalid Anki media filename');
      var value=new TextDecoder('utf-8').decode(bytes.subarray(p,p+n));
      p+=n;return value;
    }
    while (p < bytes.length) {
      var tag = varint();
      if ((tag >> 3) !== 1 || (tag & 7) !== 2) throw new Error('بيان وسائط تالف (tag)');
      var n = varint();
      var end = p + n;
      if (end > bytes.length) throw new Error('بيان وسائط تالف (طول)');
      var idx = map.__count || 0;
      while (p < end) {
        var t2 = varint();
        var f = t2 >> 3, w = t2 & 7;
        if (f === 1 && w === 2) {
          var nm = lenStr();
          if (!(idx in map)) map[idx] = nm;
        } else if (w === 2) { var l = varint(); p += l; }
        else if (w === 0) varint();
        else throw new Error('بيان وسائط تالف (حقل ' + f + ')');
      }
      if(p!==end)throw Error('Invalid Anki media record');
      map.__count = idx + 1;
      p = end;
    }
    delete map.__count;
    return map;
  }

  /* ═════════ التصنيف والفتح — بلا استيراد صامت لقاعدة فارغة ═════════ */
  function classifyName(fileName) {
    var n = String(fileName || '').toLowerCase();
    if (/\.colpkg$/.test(n)) return 'colpkg';
    if (/(^|\/)collection\.apkg$/.test(n)) return 'collection-apkg';
    return null;
  }

  function openColpkg(u8, fileName, directory) {
    var zip = directory||App.apkg.parseZip(u8); /* يرمي: أرشيف تالف/غير آمن/حدود حجم */
    var byName = Object.create(null);
    zip.entries.forEach(function (e) { byName[e.name] = e; });
    var metaVer = null;
    if (byName['meta']) {
      return App.apkg.readEntry(u8, byName['meta']).then(function (b) {
        metaVer = readMetaVer(b);
        if (metaVer == null) throw new Error('ملف meta داخل المجموعة تالف — ليست حزمة مجموعة سليمة');
        return openCollectionFile(u8, byName, metaVer, zip, fileName);
      });
    }
    /* بلا meta: تعرَّف على collection.apkg القديم بالاسم (ولا تعامله كرزمة عادية) */
    var named = classifyName(fileName);
    if (!named && !byName['collection.anki21b'] && !byName['collection.anki21'] && !byName['collection.anki2']) {
      throw new Error('لا توجد مجموعة داخل الملف (collection.anki21/anki2 مفقودة) — ليست حزمة مجموعة');
    }
    return openCollectionFile(u8, byName, null, zip, fileName);
  }

  function openCollectionFile(u8, byName, metaVer, zip, fileName) {
    var modern = metaVer >= 3 || !!byName['collection.anki21b'];
    /* التسمية القديمة collection.apkg تعني مجموعة كاملة (Anki ≤ 2.1.x) — تُدعى كما هي مهما كان المحتوى */
    var kind = classifyName(fileName) === 'collection-apkg' ? 'collection-apkg'
      : (modern ? 'colpkg-modern' : 'colpkg-legacy');
    /* الوسائط: JSON قديم أو بروتوكل حديث مضغوط zstd */
    var mediaPromise;
    if (byName['media']) {
      mediaPromise = App.apkg.readEntry(u8, byName['media']).then(function (b) {
        if (b.length && b[0] === 0x7b /* '{' */) {
          try { return JSON.parse(new TextDecoder('utf-8').decode(b)); }
          catch (e) { throw new Error('خريطة الوسائط (media) تالفة: ' + e.message); }
        }
        /* حديث: zstd + بروتوكل */
        return zstdDecompress(b).then(function (pb) {
          try { return parseMediaManifest(pb); }
          catch (e2) { throw new Error('بيان وسائط المجموعة الحديث تالف: ' + e2.message); }
        }, function () {
          throw new Error('COLPKG_MODERN_ZSTD_REQUIRED');
        });
      });
    } else mediaPromise = Promise.resolve(null);

    return mediaPromise.then(function (mediaMap) {
      /* قاعدة المجموعة: الحديث anki21b (zstd) — التوافقي anki21 ثم anki2.
         خفض الإصدار collection.anki2 في الحزم الحديثة/القديمة الجديدة شبه فارغ
         ولا يُعتمد أبداً إذا وُجد ملف بيانات حقيقي. */
      if (modern) {
        if (!byName['collection.anki21b']) throw new Error('مجموعة حديثة (meta ver=3) بلا collection.anki21b — حزمة غير سليمة');
        return App.apkg.readEntry(u8, byName['collection.anki21b']).then(function (zb) {
          return zstdDecompress(zb).then(function (dbBytes) {
            return openDbBytes(dbBytes, 'colpkg-modern', metaVer, mediaMap, zip, u8, fileName);
          }, function (e) {
            throw new Error('مجموعة Anki بصيغة حديثة (zstd) وبيئتك لا تدعم فكها — رُفض الاستيراد ولن تُستورد قاعدة فارغة. '
              + 'أعد التصدير من Anki مع خيار التوافق مع الإصدارات الأقدم أو استخدم Anki لإعادة تصدير COLPKG قديم.');
          });
        });
      }
      if (byName['collection.anki21']) {
        return App.apkg.readEntry(u8, byName['collection.anki21']).then(function (dbBytes) {
          return openDbBytes(dbBytes, kind, metaVer, mediaMap, zip, u8, fileName);
        });
      }
      if (byName['collection.anki2']) {
        return App.apkg.readEntry(u8, byName['collection.anki2']).then(function (dbBytes) {
          return openDbBytes(dbBytes, kind, metaVer, mediaMap, zip, u8, fileName);
        });
      }
      throw new Error('لا توجد قاعدة مجموعة داخل الحزمة (collection.anki21b/anki21/anki2 مفقودة)');
    });
  }

  function openDbBytes(dbBytes, kind, metaVer, mediaMap, zip, u8, fileName) {
    var initFn = (typeof initSqlJs === 'function') ? initSqlJs : null;
    if (!initFn) return Promise.reject(new Error('sql.js غير محمل'));
    return initFn({ locateFile: function (f) { return 'vendor/' + f; } }).then(function (SQL) {
      var pdb = new SQL.Database(dbBytes);
      var q = function (sql, params) {
        var stmt = pdb.prepare(sql);
        if (params) stmt.bind(params);
        var rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        return rows;
      };
      var col = q('SELECT crt, ver, conf, models, decks FROM col')[0];
      if (!col) throw new Error('جدول col مفقود من المجموعة — حزمة غير سليمة');
      if (col.ver > 18) throw new Error('نسخة مخطط المجموعة (' + col.ver + ') أحدث من المدعوم (18) — أوقف بتحذير حتى يتوفر الدعم');
      var conf = {};
      try { conf = JSON.parse(col.conf || '{}'); } catch (e) {}
      var fsrs = !!(conf && (conf.fsrsWeights != null || conf.fsrs != null || conf['fsrsParams'] != null));
      var models = {}, decks = {};
      if (col.ver > 11) {
        /* مخطط 18 (Anki حديث): models/decks في جداول منفصلة وأعمدة col فارغة.
         الجداول المقروءة: decks وnotes وcards وnotetypes (الاسم فقط) — أسماء حقول
         الأنماط غير مقروءة (فهارس unicase غير مسجلة في sql.js) → ربط موضعي معلن. */
        q('SELECT id, name FROM decks ORDER BY id').forEach(function (d) {
          decks[d.id] = { id: d.id, name: String(d.name || '').replace(/\x1f/g, '::'), _schema18: true };
        });
        var notes18 = q('SELECT id, guid, mid, tags, flds FROM notes ORDER BY id');
        var cards18 = q('SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY id');
        var byMid = {}, fieldNames={};
        // This is the disposable sql.js import database, never the Flashki database.
        // Anki's custom collation is unavailable in sql.js. Read ordinals via the
        // primary key only, with a temporary schema change reverted before use.
        function readFields(){
          q('SELECT ntid,ord,name FROM fields NOT INDEXED').forEach(function(f){
            (fieldNames[f.ntid] || (fieldNames[f.ntid]=[]))[f.ord]=f.name;
          });
        }
        try { readFields(); }
        catch (_) {
          try {
            pdb.run('BEGIN');
            pdb.run('PRAGMA writable_schema=ON');
            pdb.run("UPDATE sqlite_master SET sql=replace(sql,'COLLATE unicase','COLLATE NOCASE') WHERE type='table' AND name='fields'");
            pdb.run('PRAGMA writable_schema=RESET');
            readFields();
          } catch(_) { fieldNames={}; }
          finally {
            pdb.run('PRAGMA writable_schema=OFF');
            pdb.run('ROLLBACK');
            pdb.run('PRAGMA writable_schema=RESET');
          }
        }
        notes18.forEach(function (n) {
          var parts = String(n.flds || '').split('\x1f');
          var b = byMid[n.mid] || (byMid[n.mid] = { maxFields: 0, cloze: false });
          if (parts.length > b.maxFields) b.maxFields = parts.length;
          if (/\{\{c\d+\s*::/.test(parts[0] || '')) b.cloze = true;
        });
        q('SELECT id, name FROM notetypes ORDER BY id').forEach(function (mt) {
          var b = byMid[mt.id] || { maxFields: 1, cloze: false };
          var flds = [];
          for (var i = 0; i < Math.max(b.maxFields, 1); i++) flds.push({ ord: i, name: (fieldNames[mt.id]||[])[i] || 'الحقل ' + (i + 1) });
          models[mt.id] = { id: mt.id, name: mt.name, type: b.cloze ? 1 : 0, flds: flds, tmpls: [], _modern:true, _positional: !fieldNames[mt.id] };
        });
        var revlog18 = q('SELECT COUNT(*) AS n FROM revlog');
        var modNew18 = q("SELECT COUNT(*) AS n FROM cards WHERE type = 0 AND queue >= 0");
        var cntByDeck18 = {};
        cards18.forEach(function (c) { cntByDeck18[c.did] = (cntByDeck18[c.did] || 0) + 1; });
        return {
          kind: kind, metaVer: metaVer, format: kind, collectionVer: col.ver, colCrt: col.crt,
          fsrs: fsrs, models: models, decks: decks, notes: notes18, cards: cards18,
          revlogCount: revlog18.length ? revlog18[0].n : 0, newCardsCount: modNew18.length ? modNew18[0].n : 0,
          cntByDeck: cntByDeck18, mediaMap: mediaMap, zip: zip, zipBytes: u8, db: pdb, fileName: fileName || '',
          schema18: true, positionalFields: !Object.keys(fieldNames).length, mediaZstd: true
        };
      }
      try { models = JSON.parse(col.models || '{}') || {}; } catch (e) { throw new Error('أنماط الملاحظات داخل المجموعة تالفة'); }
      try { decks = JSON.parse(col.decks || '{}') || {}; } catch (e) { throw new Error('الأقسام داخل المجموعة تالفة'); }
      var notes = q('SELECT id, guid, mid, tags, flds FROM notes ORDER BY id');
      var cards = q('SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY id');
      var revlog = q('SELECT COUNT(*) AS n FROM revlog');
      var modNew = q("SELECT COUNT(*) AS n FROM cards WHERE type = 0 AND queue >= 0");
      var cntByDeck = {};
      cards.forEach(function (c) { cntByDeck[c.did] = (cntByDeck[c.did] || 0) + 1; });
      return {
        kind: kind, metaVer: metaVer, format: kind, collectionVer: col.ver, colCrt: col.crt,
        fsrs: fsrs, models: models, decks: decks, notes: notes, cards: cards,
        revlogCount: revlog.length ? revlog[0].n : 0, newCardsCount: modNew.length ? modNew[0].n : 0,
        cntByDeck: cntByDeck, mediaMap: mediaMap, zip: zip, zipBytes: u8, db: pdb, fileName: fileName || ''
      };
    });
  }

  /* ═════════ فحص المجموعة — معاينة الأقسام والملاحظات والوسائط والمراجعات والجدولة ═════════ */
  function inspectColpkg(u8, fileName) {
    return openColpkg(u8, fileName).then(function (pkg) {
      var mediaCount = 0, mediaNames = [];
      Object.keys(pkg.mediaMap || {}).forEach(function (k) {
        mediaCount++;
        if (mediaNames.length < 12) mediaNames.push(pkg.mediaMap[k]);
      });
      var deckList = Object.keys(pkg.decks).map(function (did) {
        return { name: pkg.decks[did].name, cards: pkg.cntByDeck[did] || 0, id: pkg.decks[did].id };
      }).filter(function (d) { return d.name !== 'Default' || d.cards > 0; });
      /* إعدادات الجدولة القابلة للتحويل — من dconf الافتراضي للتوثيق */
      var convertible = ['الموعد (due)', 'الفاصل (ivl)', 'معامل السهولة (factor)', 'عدد المراجعات (reps)', 'التعثر (lapses)', 'التعليق (suspended)'];
      var constraints = [
        'سجل المراجعات الكامل (revlog: ' + pkg.revlogCount + ' سجلاً) لا يُنقل — لا نقل كامل لتاريخ الدراسة',
        pkg.fsrs ? 'المجموعة بجدولة FSRS — حالاتها لا تُعادل بـ SM-2 قسراً ولا يُنقل تقدمها'
                 : 'حالات التعلم قصيرة المدى تُحوَّل تقريبياً (ثوانٍ التعلم → موعد قريب)'
      ];
      return {
        ok: true, pkg: pkg, kind: pkg.kind, metaVer: pkg.metaVer, collectionVer: pkg.collectionVer,
        colCrt: pkg.colCrt, fsrs: pkg.fsrs, fileName: pkg.fileName,
        counts: {
          notes: pkg.notes.length, cards: pkg.cards.length, revlog: pkg.revlogCount,
          media: mediaCount, decks: deckList.length, newCards: pkg.newCardsCount
        },
        deckList: deckList, mediaNames: mediaNames,
        convertible: convertible, constraints: constraints,
        zstdRequired: pkg.kind === 'colpkg-modern'
      };
    });
  }

  /* ═════════ خطة الاستيراد — مكتبة منفصلة افتراضياً / استبدال صريح ═════════
     الإزالة العزلية: بادئة جذر بأسماء الأقسام + بلا مطابقة بالمكتبة الحالية. */
  function batchRootName(fileName, now) {
    var base = String(fileName || 'مجموعة').replace(/\.(colpkg|apkg)$/i, '').replace(/[_\-]+/g, ' ').trim();
    if (!base) base = 'مجموعة';
    var d = new Date(now || Date.now());
    function p2(x) { return ('0' + x).slice(-2); }
    return 'مكتبة مستوردة — ' + base + ' (' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ')';
  }

  function planImport(u8, fileName, opts, losses, warnings) {
    opts = opts || {};
    losses = losses || []; warnings = warnings || [];
    var mode = opts.mode === 'replace' ? 'replace' : 'separate';
    return Promise.all([
      typeof Blob!=='undefined'&&u8 instanceof Blob?App.apkg.openFile(u8,fileName):openColpkg(u8,fileName),
      listImports()
    ]).then(function (r) {
      var pkg = r[0], batches = r[1];
      /* العزل دائماً في المسار المستقل — مكتبة منفصلة أو استبدال (الاستبدال يمسح الكل على أي حال):
         بادئة الجذر على مسارات Anki كاملة + بلا مطابقة بأقسام/ملاحظات المكتبة الحالية */
      const targeted = mode==='separate' && opts.parentDeckId;
      var root = targeted ? null : batchRootName(fileName);
      Object.keys(pkg.decks).forEach(function (did) {
        var orig = pkg.decks[did].name;
        if (!targeted) pkg.decks[did].name = orig === 'Default' ? root : (root + '::' + orig);
        pkg.decks[did]._origName = orig;
      });
      var rep = { mode: mode, rootName: mode === 'separate' ? root : null, fileName: fileName, idTag: 'colpkg-' + Date.now().toString(36) };
      /* التنبيه عند إعادة استيراد الملف نفسه — دفعة جديدة معزولة، لا دمج */
      var prev = batches.find(function (b) { return b.fileName === fileName; });
      if (prev) {
        warnings.push(targeted ? App.t('repeatCollection') : 'هذا الملف استُورد سابقاً بتاريخ ' + new Date(prev.ts).toLocaleDateString() + ' — سيُنشأ جذر مستقل جديد ولا يُدمج مع الدفعة السابقة (يمكنك إزالة الدفعة السابقة من قائمة الدفعات)');
        rep.reimportOf = prev.id;
      }
      return { pkg: pkg, rep: rep };
    });
  }

  /* ═════════ التحويل — إعادة استخدام طبقة المهام 05/06 نفسها بمعرفات الدفعة ═════════
     المكتبة المنفصلة: فهرس فارغ (بلا مطابقة GUID بالمكتبة الحالية) — كل شيء جديد داخل الدفعة. */
  function convertPackage(pkg, rep, opts, lib, losses, warnings) {
    opts = opts || {};
    var cOpts = {
      language: opts.language || '',
      transferProgress: !!opts.transferProgress,
      updateMode: 'skip', /* المسار المستقل لا يحدّث محتوى المكتبة الحالية */
      idTag: rep.idTag,
      parentDeckId: rep.mode === 'separate' ? opts.parentDeckId : '',
      sourceTag: 'colpkg',lazyMedia:!!opts.lazyMedia,progress:opts.progress,
      isolateDecks: true, /* عزل دائماً — مكتبة منفصلة أو استبدال */
      fullPathNames: rep.mode === 'separate' && !opts.parentDeckId /* أسماء المسار الكامل تحت الجذر في المكتبة المنفصلة */
    };
    return App.apkg.convertPackage(pkg, cOpts, EMPTY_INDEX, losses, warnings).then(function (crep) {
      crep.colpkg = rep;
      if (pkg.revlogCount > 0) {
        losses.push('سجل المراجعات (' + pkg.revlogCount + ' سجلاً) لا يُنقل — الموعد والفاصل وعدد المراجعات ينتقل عبر حقول الجدولة الموثقة عند تفعيل نقل التقدم');
      }
      if (opts.transferProgress && pkg.fsrs) warnings.push('جدولة FSRS: لا تعادل قسراً بـ SM-2 — نقل التقدم معطل وسيُستورد المحتوى جديداً');
      return crep;
    });
  }

  /* فهرس فارغ دائم: مسار المجموعة المستقل لا يطابق محتوى المكتبة الحالية أبداً —
   الاستيراد في مكتبة منفصلة أو استبدال شامل، والتكرار يُنبه في المعاينة ولا يُدمج */
  var EMPTY_INDEX = { meanings: [], questions: [], byGuid: {}, byLemma: {} };

  /* ═════════ الالتزام ═════════
     منفصل: معاملة ذرية + سجل الدفعة في meta.
     استبدال: نسخة قابلة للاستعادة إلزامية أولاً (إن تعذرت أُلغي الاستبدال قبل أي كتابة)،
     ثم معاملة واحدة تمسح بيانات المكتبة وتكتب محتوى المجموعة — الإعدادات والملف الشخصي
     والمفتاح المحلي تبقى كما هي.
     ملاحظة أمان: لا تُكتب ملفات Anki الحية مباشرة أبداً — ملف الحزمة للقراءة فقط. */
  var WIPE_FIRST = [
    'DELETE FROM reviews', 'DELETE FROM questions', 'DELETE FROM cards',
    'DELETE FROM meanings', 'DELETE FROM decks', 'DELETE FROM ai_generations',
    'DELETE FROM sessions', 'DELETE FROM audio_cache'
  ];
  function commitImport(pkg, crep, rep, opts) {
    opts = opts || {};
    if(pkg.pending&&!opts.staged){
      return App.deckMedia.scoped(async created=>{
        await App.deckMedia.stage(pkg,crep,opts.onMedia,created);
        return commitImport(pkg,crep,rep,{...opts,staged:true,created});
      });
    }
    const write=async rows=>{
      await App.apkg.commitStatements(rows,opts.onRows?{onRows:opts.onRows}:{});
      if(opts.created)opts.created.length=0;
    };
    var commitOpts = { idTag: rep.idTag, mapSuspension: !!opts.transferProgress };
    if (rep.mode === 'replace') {
      /* الاستبدال الشامل: نسخة قابلة للاستعادة إلزامية — إن تعذرت أُلغي كل شيء قبل الكتابة */
      return App.db.snapshotBackup(App.db.RESTORE_BACKUP_KEY).then(function (bk) {
        if (!bk || !bk.ok) throw new Error('تعذر اتخاذ نسخة قابلة للاستعادة قبل الاستبدال — أُلغي الاستبدال والمكتبة كما هي');
        return App.apkg.buildImportOps(pkg, crep, commitOpts).then(function (built) {
          var statements = WIPE_FIRST.map(function (sql) { return { sql: sql, params: [] }; }).concat(built.statements);
          return write(statements).then(function () {
            return App.db.migrateModel().then(function () {
              return verifyAfterReplace(crep).then(function (chk) {
                var batch = {
                  id: 'colpkg-import-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36),
                  ts: Date.now(), fileName: rep.fileName, mode: 'replace', rootName: null,
                  snapshot: null, backup: bk, statements: statements.length, verify: chk,
                  counts: crep.counts
                };
                return App.db.kvSet('colpkg_import_' + batch.id, batch).then(function () {
                  return { batch: batch, snapshot: null, backup: bk, verify: chk };
                });
              });
            });
          });
        });
      });
    }
    return App.apkg.buildImportOps(pkg, crep, commitOpts).then(function (built) {
      return write(built.statements).then(function () {
        built.snapshot.createdDeckIds = (crep.decksPlan || []).filter(function (d) { return d.action === 'new'; }).map(function (d) { return d.flashkiId; });
        var batch = {
          id: 'colpkg-import-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36),
          ts: Date.now(), fileName: rep.fileName, mode: 'separate', rootName: rep.rootName,
          snapshot: built.snapshot, statements: built.statements.length, counts: crep.counts
        };
        return App.db.kvSet('colpkg_import_' + batch.id, batch).then(function () {
          return { batch: batch, snapshot: built.snapshot };
        });
      });
    });
  }

  function verifyAfterReplace(crep) {
    /* تحقق أعداد بعد الاستبدال — أي اختلاف يُعلن صراحة (المعاملة نفسها تحقق العلاقات) */
    return App.db._raw.all('SELECT (SELECT COUNT(*) FROM meanings) a, (SELECT COUNT(*) FROM questions) b, (SELECT COUNT(*) FROM decks) c, (SELECT COUNT(*) FROM cards) d, (SELECT COUNT(*) FROM reviews) e').then(function (rows) {
      var row = rows[0];
      var chk = { meanings: row.a, questions: row.b, decks: row.c, cards: row.d, reviews: row.e };
      var exp = { meanings: crep.counts['new'], decks: (crep.decksPlan || []).filter(function (d) { return d.action === 'new'; }).length, reviews: 0 };
      var mism = [];
      Object.keys(exp).forEach(function (k) { if (chk[k] !== exp[k]) mism.push(k + ': ' + chk[k] + ' ≠ ' + exp[k]); });
      return { ok: mism.length === 0, mismatch: mism, actual: chk, expected: exp };
    });
  }

  function listImports() {
    /* سجل الدفعات في settings (kv) — قراءة مباشرة بالبادئة */
    return App.db._raw.all("SELECT key, value FROM settings WHERE key LIKE 'colpkg_import_%'").then(function (rows) {
      var out = [];
      (rows || []).forEach(function (r) {
        try { var v = JSON.parse(r.value); if (v && v.id) out.push(v); } catch (e) {}
      });
      return out.sort(function (a, b) { return b.ts - a.ts; });
    });
  }

  function undoImport(batch) {
    if (!batch || !batch.snapshot) return Promise.reject(new Error('لا توجد لقطة تراجع لهذه الدفعة (الاستبدال يتراجع بنسخة الاستعادة من المهمة 02)'));
    return App.txio.undoBatch(batch.snapshot).then(function (r) {
      return App.db._raw.run('DELETE FROM settings WHERE key = ?', ['colpkg_import_' + batch.id]).then(function () { return r; });
    });
  }

  /* ═════════ التصدير — COLPKG توافقي حقيقي عبر مُنشئ المهمة 07 الموثق ═════════
     مع تحذير صريح: الاستيراد في Anki يستبدل المجموعة الحالية بالكامل.
     الجدولة اختيارية (معطلة افتراضياً) وrevlog لا يُصدَّر أبداً — معلن في التقرير. */
  function buildColpkgExport(opts) {
    opts = opts || {};
    return App.apkgExport.buildExport('all', {
      includeMedia: opts.includeMedia !== false,
      skillsOption: 'exclude',
      format: 'colpkg',
      scheduling: !!opts.includeScheduling
    }).then(function (res) {
      res.report.colpkgConstraints = [
        'استيراد هذا الملف في Anki يستبدل المجموعة الحالية بالكامل — استخدم ملفاً تجريبياً فارغاً أولاً',
        'سجل المراجعات (revlog) غير مضمَّن — لا يُدّعى نقل كامل للتاريخ. للمحتوى فقط يمكنك تصدير APKG العادي',
        opts.includeScheduling ? 'الجدولة المنقولة: الحقول الموثقة (due/ivl/factor/reps/lapses + التعليق) — حالات FSRS لا تُعادل قسراً'
                               : 'الجدولة غير مضمَّنة (البطاقات ستُستورد جديدة في Anki) — فعّل «نقل الجدولة» إن أردت الحقول الموثقة'
      ];
      return res;
    });
  }

  /* ═════════ الواجهة العامة ═════════ */
  App.colpkg = {
    openColpkg: openColpkg,
    inspectColpkg: inspectColpkg,
    planImport: planImport,
    convertPackage: convertPackage,
    commitImport: commitImport,
    listImports: listImports,
    undoImport: undoImport,
    buildColpkgExport: buildColpkgExport,
    parseMediaManifest: parseMediaManifest,
    readMetaVer: readMetaVer,
    classifyName: classifyName,
    batchRootName: batchRootName,
    setZstdDecompress: setZstdDecompress,
    zstdSupported: zstdSupported,
    zstdDecompress: zstdDecompress,
    mediaEntryMaybeZstd: mediaEntryMaybeZstd,
    isZstdFrame: isZstdFrame
  };
})();
