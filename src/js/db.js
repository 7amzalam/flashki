/* Flashki — db.js : طبقة بيانات SQLite موحدة
   ─ تطبيق Tauri : tauri-plugin-sql → ملف flashki.db واحد (WAL + Foreign Keys)
   ─ معاينة المتصفح: sql.js WASM — نفس استعلامات SQL حرفياً، تُحفظ في localStorage
   ─ ترحيل تلقائي مرة واحدة من IndexedDB القديمة إن وُجدت بيانات
   كل عمليات store.js (getAll/put/kvGet…) تعمل فوق هذا بالواجهة نفسها */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;

  var LS_KEY = 'flashki_sql_db_v2';
  var backend = null;      /* 'tauri' | 'wasm' */
  var wasmDb = null;       /* sql.js instance */
  var tauriDb = null;      /* plugin-sql Database */
  var persistTimer = null;
  var readyPromise = null;

  /* ═════════ تحويل كائنات JS (شكل store.js) ↔ صفوف SQL (الـ Schema v2) ═════════ */
  var RATING_TO_INT = { again: 1, hard: 2, good: 3, easy: 4 };
  var INT_TO_RATING = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };

  function safeJson(s, fallback) { try { var v = JSON.parse(s); return v == null ? fallback : v; } catch (e) { return fallback; } }

  function deckToRow(d) {
    return { id: d.id, name: d.name, description: d.desc || '', icon: d.icon || '📚', color: d.color || '#8b5cf6',
      parent_id: d.parentId || null,
      position: d.position || 0, created_at: d.createdAt || Date.now(), updated_at: d.updatedAt || d.createdAt || Date.now(), deleted_at: d.deletedAt || null };
  }
  function rowToDeck(r) {
    return { id: r.id, name: r.name, desc: r.description || '', icon: r.icon || '📚', color: r.color || '#8b5cf6',
      parentId: r.parent_id || null,
      position: r.position || 0, createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at };
  }
  function cardToRow(c) {
    var s = c.srs || {};
    return { id: c.id, deck_id: c.deckId, front: c.front, back: c.back, hint: c.hint || '',
      tags: JSON.stringify(c.tags || []), audio_front: c.audioFront || null, audio_back: c.audioBack || null,
      image_path: c.imagePath || null, generated_from: c.generatedFrom || null,
      lang: c.lang || null, cefr: c.cefr || null, example: c.example || '', example_translation: c.exampleTranslation || '',
      ease_factor: (s.ease != null ? s.ease : 2.5), interval_days: s.interval || 0, repetitions: s.reps || 0, lapses: s.lapses || 0,
      status: s.status || 'new', due_date: s.due || Date.now(),
      suspended_until: c.suspendedUntil || null, last_review_at: c.lastReviewAt || null,
      created_at: c.createdAt || Date.now(), updated_at: c.updatedAt || c.createdAt || Date.now(), deleted_at: c.deletedAt || null };
  }
  function rowToCard(r) {
    return { id: r.id, deckId: r.deck_id, front: r.front, back: r.back, hint: r.hint || '',
      tags: safeJson(r.tags, []), audioFront: r.audio_front || undefined, audioBack: r.audio_back || undefined,
      imagePath: r.image_path, generatedFrom: r.generated_from,
      lang: r.lang, cefr: r.cefr, example: r.example || '', exampleTranslation: r.example_translation || '',
      srs: { ease: r.ease_factor, interval: r.interval_days, reps: r.repetitions, lapses: r.lapses, status: r.status, due: r.due_date },
      suspendedUntil: r.suspended_until, lastReviewAt: r.last_review_at,
      createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at };
  }
  function reviewToRow(rv) {
    var ts = rv.ts || Date.now();
    return { id: rv.id || null, card_id: rv.cardId, deck_id: rv.deckId, rating: RATING_TO_INT[rv.rating] || ([1,2,3,4].includes(rv.rating) ? rv.rating : 3),
      reviewed_at: ts, reviewed_local_date: U.todayKey(ts), duration_ms: rv.durationMs || 0, session_id: rv.sessionId || null,
      rating_uid: rv.ratingUid || null };
  }
  function rowToReview(r) {
    return { id: r.id, cardId: r.card_id, deckId: r.deck_id, rating: INT_TO_RATING[r.rating] || 'good',
      ts: r.reviewed_at, durationMs: r.duration_ms, sessionId: r.session_id, localDate: r.reviewed_local_date,
      ratingUid: r.rating_uid || null };
  }
  function genToRow(g) {
    return { id: g.id, deck_id: g.deckId || null, source_type: g.sourceType || 'text',
      source_preview: (g.sourcePreview || '').slice(0, 200), cards_count: g.cardsCount || 0,
      prompt_used: g.promptUsed || '', created_at: g.createdAt || Date.now() };
  }

  /* ═════════ المهمة 04: محولات سجل المعنى وسؤال المهارة ═════════ */
  function meaningToRow(m) {
    return { id: m.id, deck_id: m.deckId, language: m.language || 'en', lemma: m.lemma,
      original_form: m.originalForm || '', pos: m.pos || '', translation: m.translation || '',
      notes: m.notes || '', tags: JSON.stringify(m.tags || []), cefr: m.cefr || null,
      examples: JSON.stringify(m.examples || []), source: m.source || '',
      generated_from: m.generatedFrom || null,
      media: JSON.stringify(m.media || {}),
      anki_note_id: m.ankiNoteId || null, anki_guid: m.ankiGuid || null, anki_model: m.ankiModel || null,
      anki_fields: JSON.stringify(m.ankiFields || []),
      created_at: m.createdAt || Date.now(), updated_at: m.updatedAt || m.createdAt || Date.now(), deleted_at: m.deletedAt || null };
  }
  function rowToMeaning(r) {
    return { id: r.id, deckId: r.deck_id, language: r.language || 'en', lemma: r.lemma,
      originalForm: r.original_form || '', pos: r.pos || '', translation: r.translation || '',
      notes: r.notes || '', tags: safeJson(r.tags, []), cefr: r.cefr,
      examples: safeJson(r.examples, []), source: r.source || '',
      generatedFrom: r.generated_from || null,
      media: safeJson(r.media, {}),
      ankiNoteId: r.anki_note_id || null, ankiGuid: r.anki_guid || null, ankiModel: r.anki_model || null,
      ankiFields: safeJson(r.anki_fields, []),
      createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at };
  }
  function questionToRow(q) {
    var s = q.srs || {};
    return { id: q.id, meaning_id: q.meaningId, deck_id: q.deckId, skill: q.skill || 'comprehension',
      direction: q.direction || 't2n', prompt_lang: q.promptLang || 'en', answer_lang: q.answerLang || 'ar',
      ambiguous: q.ambiguous ? 1 : 0, hint: q.hint || '', hold_until: q.holdUntil || null,
      anki_card_id: q.ankiCardId || null, anki_deck_name: q.ankiDeckName || null,
      ease_factor: (s.ease != null ? s.ease : 2.5), interval_days: s.interval || 0, repetitions: s.reps || 0, lapses: s.lapses || 0,
      status: s.status || 'new', due_date: (s.due != null ? s.due : Date.now()),
      suspended_until: q.suspendedUntil || null, last_review_at: q.lastReviewAt || null,
      created_at: q.createdAt || Date.now(), updated_at: q.updatedAt || q.createdAt || Date.now(), deleted_at: q.deletedAt || null };
  }
  function rowToQuestion(r) {
    return { id: r.id, meaningId: r.meaning_id, deckId: r.deck_id, skill: r.skill || 'comprehension',
      direction: r.direction || 't2n', promptLang: r.prompt_lang || 'en', answerLang: r.answer_lang || 'ar',
      ambiguous: !!r.ambiguous, hint: r.hint || '', holdUntil: r.hold_until || null,
      ankiCardId: r.anki_card_id || null, ankiDeckName: r.anki_deck_name || null,
      srs: { ease: r.ease_factor, interval: r.interval_days, reps: r.repetitions, lapses: r.lapses, status: r.status, due: r.due_date },
      suspendedUntil: r.suspended_until, lastReviewAt: r.last_review_at,
      createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at };
  }

  /* (+19) محوّلا صفوف المكتبة الدائمة للقصص — snake_case في القاعدة، camelCase في الحالة */
  function storyToRow(st) {
    return {
      id: String(st.id), title: st.title || '', content: String(st.content || ''),
      fmt: (st.fmt === 'txt') ? 'txt' : 'md',
      created_at: st.createdAt || 0, updated_at: st.updatedAt || st.createdAt || 0,
      meta: (st.meta && typeof st.meta === 'object') ? JSON.stringify(st.meta) : (st.meta || '{}'),
      source: st.source || 'import'
    };
  }
  function storyFromRow(r) {
    var meta = {};
    try { meta = (typeof r.meta === 'string') ? (JSON.parse(r.meta) || {}) : (r.meta || {}); } catch (e) { meta = {}; }
    return { id: r.id, title: r.title || '', content: r.content || '', fmt: r.fmt || 'md',
      createdAt: r.created_at || 0, updatedAt: r.updated_at || 0, meta: meta, source: r.source || 'import' };
  }
  var TABLES = {
    stories: { name: 'stories', to: storyToRow, from: storyFromRow },
    decks:   { name: 'decks', to: deckToRow, from: rowToDeck },
    cards:   { name: 'cards', to: cardToRow, from: rowToCard },
    reviews: { name: 'reviews', to: reviewToRow, from: rowToReview },
    meanings: { name: 'meanings', to: meaningToRow, from: rowToMeaning },
    questions: { name: 'questions', to: questionToRow, from: rowToQuestion },
    aiGens:  { name: 'ai_generations', to: genToRow, from: function (r) { return { id: r.id, deckId: r.deck_id, sourceType: r.source_type, sourcePreview: r.source_preview, cardsCount: r.cards_count, promptUsed: r.prompt_used, createdAt: r.created_at }; } }
  };

  /* ═════════ محركات التنفيذ ═════════ */
  function sqlAll(sql, params) {
    if(bulkLock)return bulkLock.then(()=>sqlAll(sql, params));
    if (backend === 'tauri') return tauriDb.select(sql, params || []);
    return new Promise(function (resolve, reject) {
      try {
        var stmt = wasmDb.prepare(sql);
        if (params && params.length) stmt.bind(params);
        var rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        resolve(rows);
      } catch (e) { reject(e); }
    });
  }
  function sqlRun(sql, params) {
    if(bulkLock)return bulkLock.then(()=>sqlRun(sql, params));
    if (!sql || !sql.replace(/--[^\n]*/g, '').trim()) return Promise.resolve(null); /* تعليقات/فراغ فقط — sql.js: "Nothing to prepare" */
    if (backend === 'tauri') return tauriDb.execute(sql, params || []).then(function () { return null; });
    return new Promise(function (resolve, reject) {
      try { wasmDb.run(sql, params || []); resolve(null); }
      catch (e) { reject(e); }
    });
  }
  function lastId() {
    return sqlAll('SELECT last_insert_rowid() AS id').then(function (rows) { return rows[0] ? rows[0].id : null; });
  }
  /* ═════════ إصلاح اكتُشف أثناء التنفيذ: sql.js export() يكسر PRAGMA ═════════
     export() تنفّذ sqlite3_close ثم تقرأ الملف ثم sqlite3_open — الاتصال الجديد
     يعود لافتراضيات SQLite فيصبح foreign_keys = OFF صامتاً بعد كل تصدير مؤجل،
     فتفقد القيود والذرية حمايتها بعد أول 600ms من الخمول. أعِد التأكيد بعد كل تصدير. */
  function restoreConnectionFlags() {
    try { wasmDb.run('PRAGMA foreign_keys = ON'); } catch (e) { console.warn('db: restore foreign_keys failed', e); }
  }
  // The web/Android fallback keeps small SQLite snapshots compatible. Large
  // snapshots use IndexedDB. Only switch the pointer after a committed write.
  var DB_POINTER='idb:flashki-snapshots:1', writes=Promise.resolve();
  // Keep the manifest and all pages in ONE transaction. An aborted overwrite
  // (including quota errors) must leave the entire previous generation readable.
  const partSize=1024*1024;
  function snapshotBytes(value,key=LS_KEY){
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('flashki-snapshots',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('snapshots');
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result;
        let tx,result,failure;
        function stop(err){
          failure=err;
          try{tx.abort();}catch(_){db.close();reject(err);}
        }
        try{
          tx=db.transaction('snapshots',value?'readwrite':'readonly');
          const store=tx.objectStore('snapshots');
          tx.oncomplete=()=>{db.close();resolve(result);};
          tx.onerror=e=>{failure ||= e.target.error;};
          tx.onabort=()=>{db.close();reject(failure||tx.error||Error('Storage unavailable'));};
          if(value){
            store.delete(IDBKeyRange.bound([key,0],[key,Number.MAX_SAFE_INTEGER]));
            const count=Math.ceil(value.byteLength/partSize);
            for(let i=0;i<count;i++)store.put(value.slice(i*partSize,(i+1)*partSize),[key,i]);
            store.put({format:'flashki-parts-v2',size:value.byteLength,count},key);
            return;
          }
          const get=store.get(key);
          get.onsuccess=()=>{
            try{
              const meta=get.result;
              if(meta?.format!=='flashki-parts-v2'){result=meta;return;} // original Uint8Array
              if(!Number.isSafeInteger(meta.size)||meta.size<=0||meta.count!==Math.ceil(meta.size/partSize))
                throw Error('بيانات حجم المكتبة غير صالحة');
              result=new Uint8Array(meta.size);
              for(let i=0;i<meta.count;i++){
                const req=store.get([key,i]);
                req.onsuccess=()=>{
                  const part=req.result;
                  if(!(part instanceof Uint8Array)||part.length!==Math.min(partSize,meta.size-i*partSize))
                    return stop(Error('تعذر قراءة جزء من المكتبة المحفوظة'));
                  result.set(part,i*partSize);
                };
              }
            }catch(err){stop(err);}
          };
        }catch(err){stop(err);}
      };
    });
  }
  function storageMessage(err){
    const reason=String(err?.name||'')+' '+String(err?.message||err);
    if(/quota|not enough space|disk full|no space|storage full/i.test(reason))
      return 'مساحة التخزين المحلية غير كافية. حرّر مساحة على الجهاز دون مسح بيانات التطبيق، أو اختر الاستيراد دون وسائط.';
    if(/SecurityError|NotAllowedError|InvalidStateError/i.test(reason))
      return 'التخزين المحلي محظور. اسمح بحفظ بيانات التطبيق واستخدم نافذة عادية.';
    return String(err?.message||err);
  }
  async function persistSnapshot(data){
    if(App.disk?.active())return App.disk.publish(LS_KEY,data);
    try{await indexedSnapshot(data);}
    catch(err){
      if(!App.disk)throw err;
      App.disk.recover(err);
      return App.disk.publish(LS_KEY,data);
    }
  }
  function indexedSnapshot(data){
    var pointer=localStorage.getItem(LS_KEY)===DB_POINTER;
    var hasStorage=typeof indexedDB!=='undefined' && typeof indexedDB.open==='function';
    if(!pointer && (!hasStorage || data.length<2800000)){
      try{
        var bin='';
        for(var i=0;i<data.length;i+=32768)bin+=String.fromCharCode.apply(null,data.subarray(i,i+32768));
        localStorage.setItem(LS_KEY,btoa(bin));
        return;
      }catch(e){if(!hasStorage)throw e;}
    }
    return snapshotBytes(data).then(function(){
      if(!pointer)localStorage.setItem(LS_KEY,DB_POINTER);
    });
  }
  function persistWasm(){
    if(backend!=='wasm')return;
    if(persistTimer)clearTimeout(persistTimer);
    persistTimer=setTimeout(savePending,600);
  }
  function savePending(){
    if(persistTimer && backend==='wasm')flush().catch(function(e){console.warn('SQLite snapshot failed',e);});
  }
  if(typeof window.addEventListener==='function')window.addEventListener('pagehide',savePending);
  if(typeof document!=='undefined' && document.addEventListener)document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='hidden')savePending();
  });

  /* ═════════ الإقلاع ═════════ */
  function fetchSchema() {
    return fetch('schema.sql').then(function (r) { return r.text(); });
  }
  function execSchema(sqlText) {
    /* تقسيم على فواصل الأسطر؛ حذف أسطر التعليقات؛ تخطي الأجزاء الفارغة (sql.js: "Nothing to prepare") */
    var parts = sqlText.split(/;\s*(?:\n|$)/).map(function (s) {
      return s.split('\n').filter(function (l) {
        var t = l.trim();
        return t && t.indexOf('--') !== 0;
      }).join('\n').trim();
    }).filter(function (s) { return s.length > 0; });
    var chain = Promise.resolve();
    parts.forEach(function (stmt) {
      chain = chain.then(function () { return sqlRun(stmt); });
    });
    return chain;
  }

  var sqlFactory = null; /* مصنع sql.js — للتحقق من قابلية فتح النسخة الاحتياطية قبل الترحيل */
  function initWasm() {
    return new Promise(function (resolve, reject) {
      if (typeof initSqlJs !== 'function') { reject(new Error('sql.js not loaded')); return; }
      initSqlJs({ locateFile: function (f) { return 'vendor/' + f; } }).then(function (SQL) {
        sqlFactory = SQL;
        try {
          var raw = localStorage.getItem(LS_KEY);
          if(raw===DB_POINTER||raw?.startsWith('disk:v1:')){
            (raw===DB_POINTER?snapshotBytes():App.disk.read(raw)).then(function(bytes){
              if(!bytes || !bytes.byteLength)throw Error('Missing Flashki database snapshot');
              wasmDb=new SQL.Database(bytes);resolve();
            }).catch(reject);
            return;
          }
          if (raw) {
            var bin = atob(raw);
            var bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            wasmDb = new SQL.Database(bytes);
          } else wasmDb = new SQL.Database();
          resolve();
        } catch (e) { reject(e); }
      }).catch(reject);
    });
  }

  function tableCount(table) {
    return sqlAll('SELECT COUNT(*) AS n FROM ' + table).then(function (rows) { return rows[0] ? rows[0].n : 0; });
  }

  /* ═════════ المهمة 33: تجميعات SQL للواجهة — العدّادات بلا تحميل جدول المراجعات ═════════
     الصفحة الرئيسية والإحصاءات احتاجا سابقاً App.state.reviews كاملاً (آلاف الصفوف في
     الذاكرة) فقط لعرض عدّاد وسلسلة ورسم بياني. استعلامات COUNT/GROUP BY هنا تعطي
     نفس الأرقام من محرك SQLite مباشرة — reviews لا تُحمَّل إلا للعرض الذي يحتاج
     الصفوف فعلاً (الرسوم التفصيلية، دفتر الأخطاء، اشتقاق FSRS عند الدراسة). */
  function statsAggregates() {
    var todayKey = U.todayKey();
    var now = Date.now();
    return sqlAll(
      'SELECT ' +
      '(SELECT COUNT(*) FROM reviews) AS totalReviews, ' +
      '(SELECT COUNT(*) FROM reviews WHERE reviewed_local_date = ?1) AS todayCount, ' +
      "(SELECT SUM(CASE WHEN rating=1 THEN 1 ELSE 0 END) FROM reviews WHERE reviewed_local_date = ?1) AS todayAgain, " +
      "(SELECT SUM(CASE WHEN rating=2 THEN 1 ELSE 0 END) FROM reviews WHERE reviewed_local_date = ?1) AS todayHard, " +
      "(SELECT SUM(CASE WHEN rating=3 THEN 1 ELSE 0 END) FROM reviews WHERE reviewed_local_date = ?1) AS todayGood, " +
      "(SELECT SUM(CASE WHEN rating=4 THEN 1 ELSE 0 END) FROM reviews WHERE reviewed_local_date = ?1) AS todayEasy, " +
      "(SELECT COUNT(*) FROM cards WHERE deleted_at IS NULL AND status='new') AS newCards, " +
      "(SELECT COUNT(*) FROM cards WHERE deleted_at IS NULL AND status IN ('learning','review') AND due_date <= ?2) AS dueCards, " +
      "(SELECT COUNT(*) FROM cards WHERE deleted_at IS NULL AND status='learning' AND due_date <= ?2) AS learningDue",
      [todayKey, now]
    ).then(function (rows) {
      var a = rows[0] || {};
      ['todayAgain', 'todayHard', 'todayGood', 'todayEasy', 'totalReviews', 'todayCount', 'newCards', 'dueCards', 'learningDue']
        .forEach(function (k) { if (a[k] == null) a[k] = 0; });
      return sqlAll('SELECT DISTINCT reviewed_local_date AS d FROM reviews ORDER BY d').then(function (dates) {
        a.activeDates = (dates || []).map(function (r) { return r.d; });
        return sqlAll('SELECT reviewed_local_date AS d, COUNT(*) AS n FROM reviews WHERE reviewed_at >= ? GROUP BY reviewed_local_date', [now - 90 * 86400000]);
      }).then(function (daily) {
        a.dailyCounts = {};
        (daily || []).forEach(function (r) { a.dailyCounts[r.d] = r.n; });
        /* (تاريخ × تقييم × مدة) لأحدث 90 يوماً — يغطي بطاقات الإحصاءات والخريطة
           والرسم البياني قبل أي تحميل لصفوف المراجعات */
        return sqlAll('SELECT reviewed_local_date AS d, rating, COUNT(*) AS n, SUM(duration_ms) AS ms FROM reviews WHERE reviewed_at >= ? GROUP BY d, rating', [now - 90 * 86400000]);
      }).then(function (dr) {
        a.dailyRatings = {};
        (dr || []).forEach(function (r) {
          var day = a.dailyRatings[r.d] || (a.dailyRatings[r.d] = { c1: 0, c2: 0, c3: 0, c4: 0, n: 0, ms: 0 });
          day['c' + r.rating] = (day['c' + r.rating] || 0) + r.n;
          day.n += r.n;
          day.ms += r.ms || 0;
        });
        return a;
      });
    });
  }

  /* ═════════ المهمة 34: ترقيم SQL للبحث/التصفح — LIMIT/OFFSET/WHERE في المحرك ═════════
     بدل تصفية آلاف كائنات JS في الذاكرة لكل ضغطة مفتاح: المحرك يرشّح ويرقّم،
     والواجهة ترسم صفحة واحدة (72 عنصراً كما كان). */
  function browsePage(opts) {
    opts = opts || {};
    var pageSize = Math.max(1, Math.min(200, Number(opts.pageSize) || 72));
    var page = Math.max(0, Number(opts.page) || 0);
    var where = [opts.excludeDeleted!==false ? 'deleted_at IS NULL' : '1=1'];
    var params = [];
    if (Array.isArray(opts.deckIds)) {
      if (!opts.deckIds.length) return Promise.resolve({ rows: [], total: 0 });
      where.push('deck_id IN (' + opts.deckIds.map(function () { return '?'; }).join(',') + ')');
      params = params.concat(opts.deckIds);
    }
    var q = String(opts.query || '').trim().normalize('NFC').toLowerCase().replace(/ß/g,'ss');
    if (q) {
      const fields=['front','back','tags'].map(field=>{
        let sql='lower('+field+')';
        for(const [a,b] of [['ä','ä'],['ö','ö'],['ü','ü'],['Ä','ä'],['Ö','ö'],['Ü','ü'],['ẞ','ss'],['ß','ss']])
          sql="replace("+sql+",'"+a+"','"+b+"')";
        return sql+" LIKE ? ESCAPE '\\'";
      });
      where.push('('+fields.join(' OR ')+')');
      var like = '%' + q.replace(/([%_\\])/g, '\\$1') + '%';
      params.push(like, like, like);
    }
    var whereSql = where.join(' AND ');
    return sqlAll('SELECT COUNT(*) AS n FROM cards WHERE ' + whereSql, params).then(function (rows) {
      var total = rows[0] ? rows[0].n : 0;
      var pageParams = params.slice();
      return sqlAll('SELECT * FROM cards WHERE ' + whereSql + ' ORDER BY rowid LIMIT ' + pageSize + ' OFFSET ' + (page * pageSize), pageParams)
        .then(function (rows2) { return { rows: rows2.map(TABLES.cards.from), total: total }; });
    });
  }


  function migrateFromIndexedDB() {
    return tableCount('cards').then(function (n) {
      if (n > 0) return; /* يوجد بيانات SQL — لا ترحيل */
      return new Promise(function (resolve) {
        try {
          var req = indexedDB.open('flashki', 1);
          req.onsuccess = function () {
            var oldDb = req.result;
            if (!oldDb.objectStoreNames.contains('cards')) { oldDb.close(); resolve(); return; }
            var tx = oldDb.transaction(['decks', 'cards', 'reviews', 'kv'], 'readonly');
            var read = function (store) {
              return new Promise(function (res) {
                var r = tx.objectStore(store).getAll();
                r.onsuccess = function () { res(r.result || []); };
                r.onerror = function () { res([]); };
              });
            };
            Promise.all([read('decks'), read('cards'), read('reviews'), read('kv')]).then(function (res) {
              oldDb.close();
              var decks = res[0] || [], cards = res[1] || [], reviews = res[2] || [], kvs = res[3] || [];
              if (!decks.length && !cards.length) { resolve(); return; }
              console.log('db: migrating from IndexedDB →', decks.length, 'decks,', cards.length, 'cards');
              var chain = Promise.resolve();
              decks.forEach(function (d) { chain = chain.then(function () { return put('decks', d); }); });
              cards.forEach(function (c) { chain = chain.then(function () { return put('cards', c); }); });
              reviews.forEach(function (rv) { chain = chain.then(function () { return add('reviews', rv); }); });
              chain.then(resolve).catch(function (e) { console.warn('migrate insert failed', e); resolve(); });
            });
          };
          req.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  /* Tauri 2 withGlobalTauri does not expose window.__TAURI__.sql without a JS bundler.
     Fall back to plugin:sql|* IPC commands directly so desktop builds use native SQLite
     on disk instead of loading the entire database into sql.js WASM RAM. */
  function createTauriSqlBridge(invoke) {
    return {
      load: function (dbPath) {
        return invoke('plugin:sql|load', { db: dbPath }).then(function (loadedDb) {
          return {
            select: function (query, values) {
              return invoke('plugin:sql|select', { db: loadedDb, query: query, values: values || [] });
            },
            execute: function (query, values) {
              return invoke('plugin:sql|execute', { db: loadedDb, query: query, values: values || [] });
            },
            close: function () {
              return invoke('plugin:sql|close', { db: loadedDb });
            }
          };
        });
      }
    };
  }

  function hasLegacyWasmData() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      return !!(raw && (raw === DB_POINTER || raw.indexOf('disk:v1:') === 0 || raw.length > 100));
    } catch (e) { return false; }
  }

  function init() {
    if (readyPromise) return readyPromise;
    readyPromise = new Promise(function (resolve, reject) {
      var invoke = tauriInvoke();
      var sqlApi = (window.__TAURI__ && window.__TAURI__.sql && window.__TAURI__.sql.Database)
        ? window.__TAURI__.sql.Database
        : ((invoke && !window.FlashkiAndroid) ? createTauriSqlBridge(invoke) : null);
      if(!sqlApi && !window.FlashkiAndroid && (window.__TAURI_INTERNALS__ || window.location?.protocol==='tauri:' || window.location?.hostname==='tauri.localhost')){
        reject(Error('Desktop SQLite bridge unavailable. Restart Flashki.'));return;
      }
      var isTauri = !!sqlApi;
      var start;
      if (isTauri) {
        backend = 'tauri';
        if (hasLegacyWasmData()) {
          console.warn('[Flashki] Detected legacy WASM/disk snapshot in webview storage; keeping it untouched on disk. Native SQLite (flashki.db) is now active.');
        }
        start = sqlApi.load('sqlite:flashki.db').then(function (db) {
          tauriDb = db;
          return sqlRun('PRAGMA journal_mode = WAL');
        }).then(function () { return sqlRun('PRAGMA foreign_keys = ON'); });
      } else {
        backend = 'wasm';
        start = initWasm().then(function () {
          return sqlRun('PRAGMA foreign_keys = ON');
        });
      }
      start.then(fetchSchema).then(execSchema)
        .then(migrateDecksParent)
        .then(migrateEaseCheck)
        .then(migrateFromIndexedDB)
        .then(migrateModel)
        .then(function () { resolve(backend); })
        .catch(function (e) { readyPromise = null; reject(e); });
    });
    return readyPromise;
  }

  /* ═════════ هجرة مخطط: توسيع CHECK ease_factor إلى 3.2 ═════════
     القواعد القديمة أنشئت بـ CHECK (ease_factor BETWEEN 1.3 AND 3.0) بينما srs.js
     ينتج حتى 3.2 — أي حفظ بطاقة ease>3.0 كان يُرفض. CREATE IF NOT EXISTS لا يعدل
     جدولاً موجوداً، لذا نعيد بناء cards مرة واحدة عند اكتشاف القيد القديم.
     الأمان: تعطيل FK خارج المعاملة (كي لا يطلق CASCADE على reviews عند DROP)،
     إعادة البناء داخل معاملة (wasm)، ثم foreign_key_check قبل الالتزام. */
  var CARDS_MIG_DDL =
    "CREATE TABLE cards_mig (" +
    "id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id), front TEXT NOT NULL, back TEXT NOT NULL," +
    "hint TEXT DEFAULT '', tags TEXT DEFAULT '[]', audio_front TEXT, audio_back TEXT, image_path TEXT," +
    "generated_from TEXT REFERENCES ai_generations(id) ON DELETE SET NULL," +
    "lang TEXT, cefr TEXT CHECK (cefr IS NULL OR cefr IN ('A1','A2','B1','B2','C1','C2'))," +
    "example TEXT DEFAULT '', example_translation TEXT DEFAULT ''," +
    "ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.2)," +
    "interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0)," +
    "repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0)," +
    "lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0)," +
    "status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended'))," +
    "due_date INTEGER NOT NULL, suspended_until INTEGER, last_review_at INTEGER," +
    "created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)";
  var CARDS_MIG_INDEXES = [
    'CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(due_date, status) WHERE deleted_at IS NULL',
    'CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck_id) WHERE deleted_at IS NULL',
    'CREATE INDEX IF NOT EXISTS idx_cards_cefr ON cards(cefr) WHERE deleted_at IS NULL AND cefr IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_cards_generated ON cards(generated_from) WHERE generated_from IS NOT NULL'
  ];
  /* ═════════ الترحيل (المهمة 01): نسخة احتياطية قابلة للفتح ← معاملة واحدة ← تحقق ← اعتماد ═════════
     1) ترحيل مخطط cards: توسيع CHECK ease_factor إلى 3.2 (كان 3.0 ويرفض قيماً تنتجها الخوارزمية)
     2) إضافة عمود reviews.rating_uid (معرّف حدث التقييم — يمنع التكرار)
     القواعد القديمة أنشئت بـ CREATE IF NOT EXISTS الذي لا يعدل جدولاً موجوداً.
     الأمان: نسخة احتياطية متسقة تُفتَح وتُستعلام قبل البدء — إن تعذرت يُلغى الترحيل والقاعدة كما هي؛
     تعطيل FK خارج المعاملة (كي لا يطلق CASCADE على reviews عند DROP)، إعادة البناء داخل معاملة
     واحدة، تحقق أعداد الصفوف والفهارس والعلاقات قبل الاعتماد، واستعادة إعدادات الاتصال حتى عند الفشل.
     فشل الترحيل غير قاتل: يُسجَّل ويُكمل التطبيق بالمخطط القديم (بيانات سليمة). */
  var MIG_BACKUP_KEY = 'flashki_sql_db_v2_backup_preV21';
  /* (+15) أعمدة النسخ المسمّاة — مرجع الفحص المسبق والنسخ والتحقق في ترحيل wasm */
  var CARDS_MIG_COLS = ['id', 'deck_id', 'front', 'back', 'hint', 'tags', 'audio_front', 'audio_back', 'image_path', 'generated_from', 'lang', 'cefr', 'example', 'example_translation', 'ease_factor', 'interval_days', 'repetitions', 'lapses', 'status', 'due_date', 'suspended_until', 'last_review_at', 'created_at', 'updated_at', 'deleted_at'];
  function hasRatingUidColumn() {
    return sqlAll('PRAGMA table_info(reviews)').then(function (cols) {
      return cols.some(function (c) { return c.name === 'rating_uid'; });
    }).catch(function () { return false; });
  }
  function makeWasmBackup(report) {
    /* نسخة احتياطية متسقة قابلة للفتح: تصدير البايتات ← حفظ ← التحقق بفتحها في قاعدة مستقلة
       والاستعلام عنها ومطابقة أعدادها مع القاعدة الحية قبل أي تعديل */
    try {
      var data = wasmDb.export();
      var bin = ''; var chunk = 0x8000;
      for (var i = 0; i < data.length; i += chunk) bin += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
      localStorage.setItem(MIG_BACKUP_KEY, btoa(bin));
      restoreConnectionFlags(); /* export() أغلق الاتصال وأعاد فتحه — أعد PRAGMA */
      /* تحقق قابلية الفتح: قاعدة مستقلة من البايتات + integrity + أعداد مطابقة للقاعدة الحية */
      if (!sqlFactory || !sqlFactory.Database) return Promise.resolve(false);
      var db = null;
      try {
        db = new sqlFactory.Database(data);
        var ic = db.exec('PRAGMA integrity_check');
        if (!ic || !ic.length || !ic[0].values.length || ic[0].values[0][0] !== 'ok') return Promise.resolve(false);
        var nc = db.exec('SELECT COUNT(*) FROM cards')[0].values[0][0];
        var nr = db.exec('SELECT COUNT(*) FROM reviews')[0].values[0][0];
        var ncLive = wasmDb.exec('SELECT COUNT(*) FROM cards')[0].values[0][0];
        if (nc !== ncLive) return Promise.resolve(false);
        report.rowsBefore = nc; report.reviewsBefore = nr;
        report.backupVerified = true;
        return Promise.resolve(true);
      } catch (e) { return Promise.resolve(false); }
      finally { try { if (db) db.close(); } catch (e2) {} }
    } catch (e) { console.warn('db: backup failed', e); return Promise.resolve(false); }
  }
  function runWasmMigrationTx(needsCardsRebuild, addUid, report) {
    return new Promise(function (resolve, reject) {
      try {
        /* (+15) فهارس cards قبل البدء بالاسم — تُعاد من SQL الأصلي إن سقطت مع الجدول،
           والتحقق بعد الترحيل يكون بالاسم لا بعدّها فقط */
        var legacyIdx = [];
        try {
          var idxRows = wasmDb.exec("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='cards' AND sql IS NOT NULL");
          if (idxRows && idxRows.length) legacyIdx = idxRows[0].values.map(function (v) { return { name: v[0], sql: v[1] }; });
        } catch (e0) {}
        report.indexesBefore = legacyIdx.map(function (ix) { return ix.name; });
        /* (+15) لقطات المحتوى قبل البدء — للتحقق داخل المعاملة بعد النسخ بأعمدة مسمّاة */
        var preRows = null;
        if (needsCardsRebuild) {
          preRows = wasmDb.exec('SELECT ' + CARDS_MIG_COLS.join(',') + ' FROM cards ORDER BY id')[0].values;
        }
        wasmDb.run('PRAGMA foreign_keys = OFF'); /* خارج المعاملة */
        wasmDb.run('BEGIN IMMEDIATE');
        try {
          if (needsCardsRebuild) {
            wasmDb.run(CARDS_MIG_DDL);
            /* (+15) نسخ بأعمدة مسمّاة لا بالمواضع: قواعد المستخدم بأعمدة إضافية لا تكسر النسخ */
            wasmDb.run('INSERT INTO cards_mig (' + CARDS_MIG_COLS.join(',') + ') SELECT ' + CARDS_MIG_COLS.join(',') + ' FROM cards');
            /* نقطة اختبار للتشخيص فقط — لا تُستخدم في الإنتاج (تُضبط من الاختبارات) */
            if (App.db._migTestFailPoint === 'after_copy') throw new Error('اختبار: فشل مُحقن بعد نسخ الصفوف');
            wasmDb.run('DROP TABLE cards'); /* FK معطل — لا CASCADE على reviews */
            wasmDb.run('ALTER TABLE cards_mig RENAME TO cards');
            CARDS_MIG_INDEXES.forEach(function (st) { wasmDb.run(st); });
            /* (+15) فهارس المستخدم القديمة على cards تُعاد من SQL الأصلي بعد إعادة البناء */
            var stdIdx = ['idx_cards_due', 'idx_cards_deck', 'idx_cards_cefr', 'idx_cards_generated'];
            legacyIdx.forEach(function (ix) {
              if (stdIdx.indexOf(ix.name) >= 0 || !ix.sql) return;
              try { wasmDb.run(ix.sql); } catch (e2) {
                /* فهرس قديم لا يصلح للبنية الجديدة — يُسجَّل ولا يفشل به الترحيل */
                (report.droppedCardIndexes = report.droppedCardIndexes || []).push(ix.name);
              }
            });
            var cntAfter = wasmDb.exec('SELECT COUNT(*) FROM cards')[0].values[0][0];
            if (report.rowsBefore != null && cntAfter !== report.rowsBefore) throw new Error('عدد البطاقات تغير بعد الترحيل: ' + report.rowsBefore + ' → ' + cntAfter);
            report.rowsAfter = cntAfter;
            /* (+15) تحقق المحتوى: كل صف بقيمه قبل وبعد بنفس ترتيب الأعمدة المسمّاة */
            var postRows = wasmDb.exec('SELECT ' + CARDS_MIG_COLS.join(',') + ' FROM cards ORDER BY id')[0].values;
            if (preRows.length !== postRows.length) throw new Error('عدد صفوف المحتوى مختلف بعد النسخ');
            for (var ci = 0; ci < preRows.length; ci++) {
              if (JSON.stringify(preRows[ci]) !== JSON.stringify(postRows[ci])) throw new Error('محتوى البطاقة تغيّر في النسخ: ' + preRows[ci][0]);
            }
            report.contentVerified = true;
          }
          if (addUid) {
            wasmDb.run('ALTER TABLE reviews ADD COLUMN rating_uid TEXT');
            wasmDb.run('CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(rating_uid) WHERE rating_uid IS NOT NULL');
            report.uidColumnAdded = true;
          }
          /* (+15) تحقق الفهارس بالاسم: كل فهرس كان قبل الترحيل يبقى بعده */
          var namesAfter = wasmDb.exec("SELECT name FROM sqlite_master WHERE type='index'")[0].values.map(function (v) { return v[0]; });
          for (var li = 0; li < legacyIdx.length; li++) {
            if (namesAfter.indexOf(legacyIdx[li].name) < 0) throw new Error('فهرس مفقود بعد الترحيل: ' + legacyIdx[li].name);
          }
          if (addUid && namesAfter.indexOf('idx_reviews_uid') < 0) throw new Error('فهرس rating_uid لم يُنشأ');
          var idxCount = namesAfter.filter(function (n) { return /^idx_/.test(n); }).length;
          if (idxCount < 7) throw new Error('عدد الفهارس بعد الترحيل غير مكتمل: ' + idxCount);
          var chk = wasmDb.exec('PRAGMA foreign_key_check');
          if (chk && chk.length && chk[0].values && chk[0].values.length) throw new Error('foreign_key_check فشل بعد الترحيل');
          wasmDb.run('COMMIT');
        } catch (e) {
          try { wasmDb.run('ROLLBACK'); } catch (e2) {}
          wasmDb.run('PRAGMA foreign_keys = ON'); /* استعادة إعدادات الاتصال حتى عند الفشل */
          reject(e); return;
        }
        wasmDb.run('PRAGMA foreign_keys = ON');
        resolve();
      } catch (e) { reject(e); }
    });
  }
  function ensureUidIndex() {
    /* فهرس uid يضمنه الكود لا schema.sql (القواعد القديمة بلا العمود قبل الترحيل) */
    return sqlRun('CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(rating_uid) WHERE rating_uid IS NOT NULL').catch(function (e) {
      console.warn('db: idx_reviews_uid skipped', e);
    });
  }
  function wasmMigration(needsCardsRebuild) {
    var report = App.db.migrationReport = { backend: 'wasm', ran: false, failed: false };
    return hasRatingUidColumn().then(function (hasUid) {
      if (!needsCardsRebuild && hasUid) return ensureUidIndex(); /* محدثة — الفهرس فقط (أول إقلاع على المخطط الجديد) */
      /* (+15) فحص مسبق بلا أي تعديل: أعمدة cards يجب أن تطابق الأعمدة المسمّاة للنسخ
         — أي عمود غير متوقع يرفض الترحيل حمايةً للبيانات (كما في مسار Tauri) */
      return sqlAll('PRAGMA table_info(cards)').then(function (cols) {
        var names = cols.map(function (c) { return c.name; }).sort().join(',');
        var expected = CARDS_MIG_COLS.slice().sort().join(',');
        if (names !== expected) {
          report.failed = true;
          report.error = 'أعمدة cards غير متوقعة — رُفض الترحيل حمايةً للبيانات والقاعدة كما هي';
          console.warn('db:', report.error, names);
          return null;
        }
        return makeWasmBackup(report).then(function (ok) {
          if (!ok) {
            report.failed = true;
            report.error = 'تعذر إنشاء/التحقق من نسخة احتياطية قابلة للفتح — أُلغي الترحيل والقاعدة كما هي';
            console.warn('db:', report.error);
            return null;
          }
          report.ran = true;
          return runWasmMigrationTx(needsCardsRebuild, !hasUid, report).then(ensureUidIndex);
        });
      });
    }).catch(function (e) {
      report.failed = true; report.error = String((e && e.message) || e);
      console.warn('db: migration failed — القاعدة كما هي ويستمر التطبيق بالمخطط القديم', e);
      return null;
    }).then(function () { persistWasm(); });
  }
  /* (+31) ترحيل التسلسل الهرمي للأقسام: عمود parent_id للقواعد القديمة.
     ALTER بسيط عبر الجسر نفسه (tauri/wasm) — غير مدمج في migrate_database Rust
     كي يبقى الترحيل محصوراً في عمود إضافي بلا إعادة بناء جداول.
     الفهرس idx_decks_parent يُضمن هنا حصراً لا في schema.sql — القاعدة القديمة
     بلا العمود قبل هذا الترحيل (نفس قاعدة idx_reviews_uid الموثقة أعلاه). */
  function migrateDecksParent() {
    return sqlAll('PRAGMA table_info(decks)').then(function (cols) {
      var has = (cols || []).some(function (c) { return c.name === 'parent_id'; });
      var ensured = has ? Promise.resolve() : sqlRun('ALTER TABLE decks ADD COLUMN parent_id TEXT').then(function () {
        console.log('db: decks.parent_id column added (+31)');
      });
      return ensured.then(function () {
        return sqlRun('CREATE INDEX IF NOT EXISTS idx_decks_parent ON decks(parent_id) WHERE parent_id IS NOT NULL');
      });
    }).catch(function (e) {
      console.warn('db: decks parent migration skipped —', e && e.message);
      return null; /* غير قاتل: القاعدة القديمة تعمل مسطّحة كما كانت */
    });
  }

  function migrateEaseCheck() {
    return sqlAll("SELECT sql FROM sqlite_master WHERE type='table' AND name='cards'").then(function (rows) {
      var needsCardsRebuild = !!(rows.length && rows[0].sql && rows[0].sql.indexOf('BETWEEN 1.3 AND 3.0') >= 0);
      if (backend === 'tauri') {
        var invoke = tauriInvoke();
        if (!invoke) {
          /* لا جسر = لا ترحيل: القاعدة كما هي (المخطط القديم يبقى يعمل) */
          App.db.migrationReport = { backend: 'tauri', ran: false, failed: true, error: 'جسر Tauri غير متاح — تعذر تنفيذ الترحيل الذري، القاعدة كما هي' };
          return null;
        }
        /* المهمة 01: الترحيل في أمر Rust داخل معاملة واحدة على اتصال ثابت، بعد نسخة احتياطية
           موثقة، مع التحقق من الأعداد والفهارس والعلاقات والمحتوى قبل الاعتماد.
           لا ترحيل متسلسل بديل عبر الجسر: فشل الأمر يترك القاعدة كما هي تماماً. */
        return invoke('migrate_database', {}).then(function (rep) {
          App.db.migrationReport = Object.assign({ backend: 'tauri' }, rep || {});
          console.log('db: migration report', App.db.migrationReport);
        }, function (e) {
          App.db.migrationReport = { backend: 'tauri', failed: true, error: String((e && e.message) || e) };
          console.warn('db: migration failed — القاعدة كما هي ويستمر التطبيق بالمخطط القديم', e);
        });
      }
      return wasmMigration(needsCardsRebuild);
    });
  }

  /* ═════════ المهمة 04 (+15): معاملة عامة متعددة العبارات ═════════
     حفظ بطاقة = (معنى + سؤال + مرآة anchor) في عملية واحدة. wasm: BEGIN IMMEDIATE
     مع foreign_key_check قبل الاعتماد. tauri (+15): أمر Rust «run_atomic_statements»
     ينفّذ القائمة كلها في معاملة واحدة على الاتصال الثابت مع فحص المفاتيح الأجنبية
     قبل الاعتماد — حُذف المسار المتسلسل عبر الجسر الذي كان يترك نصف حفظ عند فشل
     منتصف الطريق: أي عبارة فاشلة تعني أن شيئاً لم يُحفظ إطلاقاً. */
  // Yield between bounded batches while keeping a single transaction. Other
  // SQL and visibility-triggered snapshot exports wait until it has ended.
  var bulkLock=null;
  async function bulkWrite(rows,onRows){
    const compiled=new Map();
    wasmDb.run('BEGIN IMMEDIATE');
    try{
      try{
        for(let i=0;i<rows.length;){
          const end=Math.min(i+100,rows.length);
          for(;i<end;i++){
            const st=rows[i];
            if(!compiled.has(st.sql))compiled.set(st.sql,wasmDb.prepare(st.sql));
            compiled.get(st.sql).run(st.params||[]);
          }
          await onRows(i,rows.length);
          await new Promise(resolve=>setTimeout(resolve,0));
        }
      }finally{compiled.forEach(stmt=>stmt.free());}
      await onRows(rows.length,rows.length,true);
      if(wasmDb.exec('PRAGMA foreign_key_check')[0]?.values?.length)throw Error('foreign_key_check');
      wasmDb.run('COMMIT');
    }catch(err){wasmDb.run('ROLLBACK');throw err;}
  }
  // SQL.js COMMIT alone is not durable. Block competing reads and writes until
  // the snapshot commits too. Roll back the in-memory file if storage rejects it.
  async function durableBatch(statements,onRows,compact){
    await writes.catch(()=>{});
    const pending=!!persistTimer;
    clearTimeout(persistTimer);persistTimer=null;
    let before,committed=false;
    try{
      try{before=wasmDb.export();}finally{restoreConnectionFlags();}
      await bulkWrite(statements,onRows);
      committed=true;
      if(compact)wasmDb.run('VACUUM');
      let data;
      try{data=wasmDb.export();}finally{restoreConnectionFlags();}
      await persistSnapshot(data);
    }catch(error){
      if(committed){
        wasmDb.close();
        wasmDb=new sqlFactory.Database(before);
        restoreConnectionFlags();
      }
      if(pending)persistWasm();
      throw error;
    }
  }
  function runAtomic(statements,onRows,compact) {
    if(bulkLock)return bulkLock.then(()=>runAtomic(statements,onRows,compact));
    if(backend==='wasm'&&onRows){
      const job=durableBatch(statements,onRows,compact);
      bulkLock=job.catch(()=>{}).then(()=>{bulkLock=null;});
      return job;
    }
    if (backend === 'wasm') {
      return new Promise(function (resolve, reject) {
        try {
          wasmDb.run('BEGIN IMMEDIATE');
          try {
            statements.forEach(function (st) { wasmDb.run(st.sql, st.params || []); });
            var chk = wasmDb.exec('PRAGMA foreign_key_check');
            if (chk && chk.length && chk[0].values && chk[0].values.length) throw new Error('foreign_key_check فشل داخل المعاملة');
            wasmDb.run('COMMIT');
          } catch (e) {
            try { wasmDb.run('ROLLBACK'); } catch (e2) {}
            reject(e); return;
          }
          resolve();
        } catch (e) { reject(e); }
      }).then(persistWasm);
    }
    var invoke = tauriInvoke();
    if (!invoke) return Promise.reject(new Error('run_atomic_statements: جسر Tauri غير متاح — لم يُحفظ شيء'));
    return invoke('run_atomic_statements', { payload: JSON.stringify({ statements: statements }) })
      .then(function (rep) {
        if (!rep || !(rep.ran || rep.changed)) throw new Error('run_atomic_statements: لم تُنفَّذ العبارات');
        return;
      }, function (e) {
        throw new Error('فشل حفظ البطاقة على سطح المكتب — لم يتغير شيء: ' + String((e && e.message) || e));
      })
      .then(persistWasm);
  }

  /* ═════════ المهمة 04: ترحيل البطاقات القديمة إلى (معنى + سؤال فهم) ═════════
     قواعد الترحيل الثابتة:
     1) معرف السؤال = معرف البطاقة القديمة حرفياً → سجل المراجعات reviews.card_id
        يبقى صحيحاً بلا أي تعديل على السجل (الحفاظ على السجل والمواعيد).
     2) معرف المعنى m_<cardId> حتمي → إعادة التشغيل أو إعادة الاستيراد لا تضاعف شيئاً.
     3) لا دمج بتطابق النص: كل بطاقة قديمة تحصل على معناها الخاص — die Bank (المصرف)
        و die Bank (المقعد) يظلان سجلين ولو تطابق نص الوجه.
     4) الاتجاه يُشتق من نظام كتابة الوجهين (t2n/n2t — لغة-محايد عبر App.lang)،
        واللغة من cards.lang وإلا لغة الهدف في ملف المستخدم.
     5) جدول cards يبقى كما هو مرآة/ارتكاز FK — لا يُعدَّل ولا يُحذف.
     6) الحالة الزمنية تُنسخ كما هي — موعد المستحق لا يتغير بعد الترحيل.
     idempotent، موثّق بإصدار meta.schema_version، وفشله غير قاتل (القاعدة كما هي). */
  var MODEL_VERSION = '3.0';
  function migrateModel() {
    /* فاحص الاكتمال لا الموثّق فقط: بعد استيراد v2 فوق قاعدة مختومة يبقى على
       ترحيل البطاقات الوافدة — فنقارن أعداد cards/questions ونرحّل الناقص حصراً */
    return sqlAll('SELECT (SELECT COUNT(*) FROM cards) AS nc, (SELECT COUNT(*) FROM questions) AS nq').then(function (r) {
      var needStamp = null;
      if (r[0].nq >= r[0].nc) {
        /* مكتمل أو لا بطاقات — اعتمد الإصدار إن غاب عن meta */
        return sqlAll("SELECT value FROM meta WHERE key = 'schema_version'").then(function (rows) {
          if (rows.length && rows[0].value === MODEL_VERSION) return null;
          return sqlRun("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", [MODEL_VERSION]).then(persistWasm);
        });
      }
      return sqlAll('SELECT * FROM cards WHERE id NOT IN (SELECT id FROM questions)').then(function (cards) {
        if (!cards.length) {
          return sqlRun("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", [MODEL_VERSION]).then(persistWasm);
        }
        return sqlAll("SELECT value FROM settings WHERE key = 'user_profile'").then(function (prows) {
          var profile = safeJson(prows.length ? prows[0].value : null, {}) || {};
          var nativeLang = profile.nativeLang || 'ar';
          var targetDefault = profile.targetLang || 'en';
          var statements = [];
          cards.forEach(function (r2) {
            var mid = 'm_' + r2.id;
            var dir = (App.lang && App.lang.directionFromSides)
              ? App.lang.directionFromSides(r2.front, r2.back) : 't2n';
            var lang = r2.lang || targetDefault;
            var lemma = dir === 't2n' ? r2.front : r2.back;
            var translation = dir === 't2n' ? r2.back : r2.front;
            var audioTerm = dir === 't2n' ? r2.audio_front : r2.audio_back;
            var audioNative = dir === 't2n' ? r2.audio_back : r2.audio_front;
            var langs = (App.lang && App.lang.fieldsFor) ? App.lang.fieldsFor(lang, nativeLang) : { promptLang: lang, answerLang: nativeLang };
            /* لغة الموجّه والإجابة تتبع الاتجاه: t2n يسأل بلغة الهدف، n2t يسأل بلغة الأم */
            var promptLang = dir === 'n2t' ? langs.answerLang : langs.promptLang;
            var answerLang = dir === 'n2t' ? langs.promptLang : langs.answerLang;
            var examples = r2.example
              ? JSON.stringify([{ id: 'ex_' + r2.id + '_0', lang: lang, text: r2.example, translation: r2.example_translation || '', source: 'legacy-card' }])
              : '[]';
            statements.push({ sql: 'INSERT OR IGNORE INTO meanings (id, deck_id, language, lemma, original_form, translation, tags, cefr, examples, source, generated_from, media, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
              params: [mid, r2.deck_id, lang, lemma, lemma, translation, r2.tags || '[]', r2.cefr, examples, r2.generated_from ? 'ai' : 'legacy-card',
                r2.generated_from || null,
                JSON.stringify({ audioTerm: audioTerm || null, audioNative: audioNative || null, image: r2.image_path || null }),
                r2.created_at, r2.updated_at || r2.created_at, r2.deleted_at] });
              statements.push({ sql: 'INSERT OR IGNORE INTO questions (id, meaning_id, deck_id, skill, direction, prompt_lang, answer_lang, ambiguous, hint, hold_until, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                params: [r2.id, mid, r2.deck_id, 'comprehension', dir, promptLang, answerLang, 0, r2.hint || '', null,
                  r2.ease_factor, r2.interval_days, r2.repetitions, r2.lapses, r2.status, r2.due_date, r2.suspended_until, r2.last_review_at,
                  r2.created_at, r2.updated_at || r2.created_at, r2.deleted_at] });
          });
          statements.push({ sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", params: [MODEL_VERSION] });
          return runAtomic(statements).then(function () {
            console.log('db: تم ترحيل ' + cards.length + ' بطاقة قديمة إلى (معنى + سؤال) — المعرفات والمواعيد والسجل محفوظة');
          });
        });
      });
    }).catch(function (e) {
      console.warn('db: migrateModel failed — القاعدة كما هي ويستمر التطبيق بمرآة cards', e);
    });
  }

  /* ═════════ المهمة 04: ذرية مراجعة السؤال ═════════
     حالة السؤال + مرآة anchor (أعمدة الحالة فقط) + سجل المراجعة + تأخير الأسئلة الشقيقة —
     كلها في معاملة واحدة. siblingOps: [{id, due_date, hold_until, updated_at}] لأسئلة
     المعنى نفسه الأخرى كي لا يكشف تقييمُ سؤالٍ إجابةَ سؤالٍ شقيق في اليوم نفسه.
     يعيد معرف حدث المراجعة + نتيجة الشقيقة (لتطبيقها في الذاكرة). */
  function rateQuestionAtomic(qRow, review, siblingOps) {
    siblingOps = siblingOps || [];
    var rv = reviewToRow(review);
    var qUp = buildUpsert('questions', qRow);
    var anchorUpd = { sql: 'UPDATE cards SET ease_factor=?, interval_days=?, repetitions=?, lapses=?, status=?, due_date=?, suspended_until=?, last_review_at=?, updated_at=? WHERE id=?',
      params: [qRow.ease_factor, qRow.interval_days, qRow.repetitions, qRow.lapses, qRow.status, qRow.due_date, qRow.suspended_until || null, rv.reviewed_at, rv.reviewed_at, qRow.id] };
    var sibSt = siblingOps.map(function (s) {
      return { sql: 'UPDATE questions SET due_date=?, hold_until=?, updated_at=? WHERE id=?', params: [s.due_date, s.hold_until || null, s.updated_at, s.id] };
    });
    var sibAnchorSt = siblingOps.map(function (s) {
      return { sql: 'UPDATE cards SET due_date=?, updated_at=? WHERE id=?', params: [s.due_date, s.updated_at, s.id] };
    });
    function sibResult() {
      return siblingOps.map(function (s) { return { id: s.id, due: s.due_date, holdUntil: s.hold_until || null, updatedAt: s.updated_at }; });
    }
    if (backend === 'wasm') {
      return new Promise(function (resolve, reject) {
        try {
          wasmDb.run('BEGIN IMMEDIATE');
          try {
            if (rv.rating_uid) {
              var stmtDup = wasmDb.prepare('SELECT id FROM reviews WHERE rating_uid = ? LIMIT 1');
              stmtDup.bind([rv.rating_uid]);
              var dupId = stmtDup.step() ? stmtDup.get()[0] : null;
              stmtDup.free();
              if (dupId != null) { wasmDb.run('COMMIT'); resolve({ reviewId: dupId, siblings: [], duplicate: true }); return; }
            }
            wasmDb.run(qUp.sql, qUp.params);
            wasmDb.run(anchorUpd.sql, anchorUpd.params);
            sibSt.forEach(function (st) { wasmDb.run(st.sql, st.params); });
            sibAnchorSt.forEach(function (st) { wasmDb.run(st.sql, st.params); });
            wasmDb.run(INSERT_REVIEW_SQL, [rv.card_id, rv.deck_id, rv.rating, rv.reviewed_at, rv.reviewed_local_date, rv.duration_ms, rv.session_id, rv.rating_uid]);
            wasmDb.run('COMMIT');
          } catch (e) { try { wasmDb.run('ROLLBACK'); } catch (e2) {} reject(e); return; }
          var id = null;
          try { id = wasmDb.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]; } catch (e3) {}
          resolve({ reviewId: id, siblings: sibResult() });
        } catch (e) { reject(e); }
      }).then(function (res) { persistWasm(); return res; });
    }
    /* المهمة 01: tauri — أمر Rust «rate_question_atomic»: معاملة SQLite حقيقية واحدة
       على الاتصال الثابت (BEGIN IMMEDIATE … COMMIT) تُنفِّذ العبارات نفسها بالترتيب
       نفسه، مع فرز rating_uid داخلها. لا مسار متسلسل عبر الجسر: فشل الأمر يعني
       أن شيئاً لم يتغير (لا حالة نصف محفوظة). */
    var invoke = tauriInvoke();
    if (!invoke) return Promise.reject(new Error('rate_question_atomic: جسر Tauri غير متاح'));
    var anchor = { ease_factor: qRow.ease_factor, interval_days: qRow.interval_days, repetitions: qRow.repetitions, lapses: qRow.lapses,
      status: qRow.status, due_date: qRow.due_date, suspended_until: qRow.suspended_until || null, last_review_at: rv.reviewed_at, updated_at: rv.reviewed_at, id: qRow.id };
    return invoke('rate_question_atomic', { payload: JSON.stringify({ question: qRow, anchor: anchor, siblings: siblingOps, review: rv }) })
      .then(function (res) {
        if (!res || res.id == null) throw new Error('rate_question_atomic: استجابة بلا معرف');
        return { reviewId: res.id, siblings: res.deduplicated ? [] : sibResult(), duplicate: !!res.deduplicated };
      });
  }

  /* ═════════ الواجهة العامة (نفس واجهة IndexedDB القديمة — store.js لا يتغير) ═════════ */
  /* ═════════ إصلاح P0-1: UPSERT بدل INSERT OR REPLACE ═════════
     INSERT OR REPLACE ينفّذ حذفاً ضمنياً للصف المتعارض قبل الإدراج، والحذف يطلق
     ON DELETE CASCADE فيُمسح سجل مراجعات البطاقة كاملاً (reviews.card_id → cards.id).
     ON CONFLICT(id) DO UPDATE يحدّث الصف مكانه بلا حذف — نفس البنية، بلا فقدان سجل.
     متطلب SQLite ≥ 3.24 (المضمّن في sql.js وفي rusqlite). */
  function buildUpsert(table, row) {
    var cols = Object.keys(row).filter(function (k) { return row[k] !== undefined; });
    var params = cols.map(function (k) { return row[k]; });
    var ph = cols.map(function () { return '?'; }).join(',');
    var sets = cols.map(function (k) { return k + '=excluded.' + k; }).join(',');
    return { sql: 'INSERT INTO ' + table + ' (' + cols.join(',') + ') VALUES (' + ph + ') ON CONFLICT(id) DO UPDATE SET ' + sets, params: params };
  }

  function put(storeName, obj) {
    var T = TABLES[storeName];
    var stmt = buildUpsert(T.name, T.to(obj));
    return sqlRun(stmt.sql, stmt.params).then(persistWasm);
  }
  function add(storeName, obj) {
    if (storeName !== 'reviews') return put(storeName, obj);
    var row = reviewToRow(obj);
    var out = Object.assign({}, obj);
    return sqlRun('INSERT INTO reviews (card_id, deck_id, rating, reviewed_at, reviewed_local_date, duration_ms, session_id, rating_uid) VALUES (?,?,?,?,?,?,?,?)',
      [row.card_id, row.deck_id, row.rating, row.reviewed_at, row.reviewed_local_date, row.duration_ms, row.session_id, row.rating_uid])
      .then(lastId).then(function (id) { out.id = id; persistWasm(); return out; });
  }
  /* ═════════ المراجعة الذرية: حالة البطاقة + سجل المراجعة معاً (المهمة 01) ═════════
     tauri: أمر Rust «rate_card_atomic» — معاملة SQLite حقيقية (BEGIN IMMEDIATE … COMMIT)
     على اتصال واحد ثابت، مع فرز rating_uid يمنع تكرار الحدث عند إعادة الإرسال.
     لا رجوع تعويضي ولا مسار متسلسل عبر الجسر: إذا تعذر الأمر (جسر غائب، قاعدة غير
     جاهزة، خطأ في SQLite) فشل التقييم كله ولا تتغير أي بيانات.
     wasm: BEGIN IMMEDIATE … COMMIT على نفس الاتصال + فرز rating_uid داخل المعاملة. */
  var INSERT_REVIEW_SQL = 'INSERT INTO reviews (card_id, deck_id, rating, reviewed_at, reviewed_local_date, duration_ms, session_id, rating_uid) VALUES (?,?,?,?,?,?,?,?)';
  function tauriInvoke() {
    return (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') ? window.__TAURI__.core.invoke : null;
  }
  function rateAtomic(card, review) {
    var up = buildUpsert('cards', cardToRow(card));
    var rv = reviewToRow(review);
    if (backend === 'tauri') {
      var invoke = tauriInvoke();
      if (!invoke) return Promise.reject(new Error('rate_card_atomic: جسر Tauri غير متاح'));
      return invoke('rate_card_atomic', { cardRow: JSON.stringify(cardToRow(card)), reviewRow: JSON.stringify(rv) })
        .then(function (res) {
          if (res && res.id != null) return res.id;
          throw new Error('rate_card_atomic: استجابة بلا معرف');
        }, function (e) {
          throw new Error('rate_card_atomic: ' + String((e && e.message) || e));
        });
    }
    /* wasm — معاملة حقيقية على نفس الاتصال + فرز rating_uid داخل المعاملة */
    var insParams = [rv.card_id, rv.deck_id, rv.rating, rv.reviewed_at, rv.reviewed_local_date, rv.duration_ms, rv.session_id, rv.rating_uid];
    return new Promise(function (resolve, reject) {
      try {
        wasmDb.run('BEGIN IMMEDIATE');
        try {
          /* فرز التكرار: نفس rating_uid → الحدث موجود، لا تُكرَّر المراجعة */
          if (rv.rating_uid) {
            var stmtDup = wasmDb.prepare('SELECT id FROM reviews WHERE rating_uid = ? LIMIT 1');
            stmtDup.bind([rv.rating_uid]);
            var dupId = stmtDup.step() ? stmtDup.get()[0] : null;
            stmtDup.free();
            if (dupId != null) {
              wasmDb.run('COMMIT');
              resolve(dupId);
              return;
            }
          }
          wasmDb.run(up.sql, up.params);
          wasmDb.run(INSERT_REVIEW_SQL, insParams);
          wasmDb.run('COMMIT');
        } catch (e) {
          try { wasmDb.run('ROLLBACK'); } catch (e2) {}
          reject(e); return;
        }
        var id = null;
        try { id = wasmDb.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]; } catch (e3) {}
        resolve(id);
      } catch (e) { reject(e); }
    }).then(function (id) { persistWasm(); return id; });
  }

  // Limit each WebKit IPC reply including for previously imported inline media.
  async function pagedRows(T){
    const result=[];
    let cursor=null;
    let size=backend==='tauri'?80:400;
    for(;;){
      const rows=await sqlAll('SELECT rowid AS _cursor,* FROM '+T.name+(cursor===null?'':' WHERE rowid>?')+' ORDER BY rowid LIMIT '+size,cursor===null?[]:[cursor]);
      for(const row of rows)result.push(T.from(row));
      if(rows.length<size)return result;
      cursor=rows[rows.length-1]._cursor;
      // Target ~400 KiB per IPC response and keep a small ceiling for legacy inline media.
      if(backend==='tauri'){
        const chars=rows.reduce((n,r)=>n+Object.values(r).reduce((a,v)=>a+(typeof v==='string'?v.length:12),0),0);
        size=Math.max(8,Math.min(480,Math.floor(400000*rows.length/Math.max(1,chars))));
      }
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  // The study UI needs only these question columns. Avoid a second full question array.
  async function activeCards(){
    const cards=[];
    let cursor=null;
    const size=backend==='tauri'?80:400;
    for(;;){
      const rows=await sqlAll('SELECT c.rowid AS _cursor,c.*,q.meaning_id,q.skill,q.direction,q.ambiguous,q.hold_until,q.prompt_lang,q.answer_lang,q.hint AS q_hint FROM cards c LEFT JOIN questions q ON q.id=c.id WHERE c.deleted_at IS NULL'+(cursor===null?'':' AND c.rowid>?')+' ORDER BY c.rowid LIMIT '+size,cursor===null?[]:[cursor]);
      for(const row of rows){
        const c=rowToCard(row);
        if(row.meaning_id!=null)Object.assign(c,{meaningId:row.meaning_id,skill:row.skill||'comprehension',direction:row.direction||'t2n',
          ambiguous:!!row.ambiguous,holdUntil:row.hold_until||null,promptLang:row.prompt_lang||'en',answerLang:row.answer_lang||'ar',hint:row.q_hint||c.hint});
        cards.push(c);
      }
      if(rows.length<size)return cards.sort((a,b)=>a.createdAt-b.createdAt);
      cursor=rows[rows.length-1]._cursor;
      if(typeof window.requestAnimationFrame==='function')await new Promise(r=>setTimeout(r,0));
    }
  }
  function getAll(storeName) {
    var T = TABLES[storeName];
    if((['meanings','questions','cards'].includes(storeName)||(backend==='tauri'&&storeName==='reviews'))&&typeof window.requestAnimationFrame==='function'){
      return pagedRows(T);
    }
    return sqlAll('SELECT * FROM ' + T.name).then(function (rows) { return rows.map(T.from); });
  }
  function get(storeName, id) {
    var T = TABLES[storeName];
    return sqlAll('SELECT * FROM ' + T.name + ' WHERE id = ?', [id]).then(function (rows) { return rows.length ? T.from(rows[0]) : null; });
  }
  function del(storeName, id) {
    var T = TABLES[storeName];
    return sqlRun('DELETE FROM ' + T.name + ' WHERE id = ?', [id]).then(persistWasm);
  }
  function clear(storeName) {
    /* 'kv' ليس جدولاً مستقلاً — القيم (settings/user_profile/newIntro) في جدول settings */
    var table = (storeName === 'kv') ? 'settings' : TABLES[storeName].name;
    return sqlRun('DELETE FROM ' + table).then(persistWasm);
  }
  function flush() {
    if(bulkLock)return bulkLock.then(()=>flush());
    /* حفظ فوري لقاعدة wasm — تُستدعى قبل إعادة تحميل الصفحة (المسح النهائي) كي لا يُفقد أثر الحذف */
    if (backend !== 'wasm' || !wasmDb) return Promise.resolve();
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    var data;
    try{data=wasmDb.export();}
    catch(e){return Promise.reject(e);}
    finally{restoreConnectionFlags();}
    writes=writes.catch(function(){}).then(function(){return persistSnapshot(data);});
    return writes.catch(function(e){
      if(App.util && App.util.toast) App.util.toast('تعذّر حفظ المكتبة محلياً. صدّر نسخة قبل إغلاق التطبيق. '+storageMessage(e),'error',10000);
      throw e;
    });
  }
  /* kv → جدول settings (قيم JSON) */
  function kvGet(key) {
    return sqlAll('SELECT value FROM settings WHERE key = ?', [key]).then(function (rows) {
      return rows.length ? safeJson(rows[0].value, null) : null;
    });
  }
  function kvSet(key, value) {
    return sqlRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]).then(persistWasm);
  }

  /* ═════════ كاش الصوت المولد مسبقاً (جدول audio_cache) ═════════
     الصف: { cacheKey, kind, refId, voice, rate, sourceText, audioB64, bytes, createdAt }
     حد الحجم يحمي تخزين المعاينة (localStorage) — Tauri يسمح بأكبر (قصة طويلة كاملة) */
  var AUDIO_ROW_LIMIT = 700;
  function audioSizeCap() { return backend === 'tauri' ? 4000000 : 900000; }

  function audioCacheGet(cacheKey) {
    return sqlAll('SELECT * FROM audio_cache WHERE cache_key = ?', [cacheKey]).then(function (rows) {
      return rows.length ? rows[0] : null;
    });
  }
  function audioCachePut(info) {
    var b64 = String(info.audioB64 || '');
    if (!info.cacheKey || !b64) return Promise.resolve(false);
    if (b64.length > audioSizeCap()) return Promise.resolve(false); /* كبير جداً — يُولَّد عند الطلب */
    return sqlRun('INSERT OR REPLACE INTO audio_cache (cache_key, kind, ref_id, voice, rate, source_text, audio_b64, bytes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [info.cacheKey, info.kind || 'card', info.refId || null, info.voice || null, info.rate || null,
       String(info.sourceText || '').slice(0, 4000), b64, info.bytes || Math.round(b64.length * 0.75), info.createdAt || Date.now()])
      .then(function () {
        /* تقليم: أبقِ أحدث الصفوف فقط (يحمي حصة التخزين في المعاينة) */
        return sqlRun('DELETE FROM audio_cache WHERE id NOT IN (SELECT id FROM audio_cache ORDER BY created_at DESC, id DESC LIMIT ' + AUDIO_ROW_LIMIT + ')');
      })
      .then(persistWasm).then(function () { return true; })
      .catch(function (e) { console.warn('db: audioCachePut failed', e); return false; });
  }
  function audioCacheClear() {
    return sqlRun('DELETE FROM audio_cache').then(persistWasm);
  }

  /* ═════════ المهمة 02: الاستعادة الذرية والمسح الآمن والنسخة القابلة للاستعادة ═════════
     قواعد ثابتة في كل المسارات:
     1) نسخة قابلة للاستعادة قبل أي استبدال أو مسح — إن تعذرت لم يبدأ أي شيء.
     2) حذف التابع قبل الأصل، وإدراج الأصل قبل التابع.
     3) العملية كلها معاملة واحدة (BEGIN IMMEDIATE … COMMIT) مع تحقق الأعداد
        وforeign_key_check قبل الاعتماد، واستعادة إعدادات الاتصال حتى عند الفشل.
     4) لا يُحذف أي ملف مستخدم قبل نجاح تغيير القاعدة (الحذف بعدها فقط). */
  var RESTORE_BACKUP_KEY = 'flashki_db_backup_pre_restore';
  var WIPE_BACKUP_KEY = 'flashki_db_backup_pre_wipe';

  function exportAndVerifyDb() {
    /* تصدير بايتات القاعدة كاملة + التحقق بفتحها في قاعدة مستقلة (integrity_check) */
    try {
      var data = wasmDb.export();
      var bin = '';
      var chunk = 0x8000;
      for (var i = 0; i < data.length; i += chunk) bin += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
      restoreConnectionFlags(); /* export() أغلق الاتصال وأعاد فتحه — أعد PRAGMA */
      if (!sqlFactory || !sqlFactory.Database) return { data: data, b64: btoa(bin), ok: false };
      var db = null;
      try {
        db = new sqlFactory.Database(data);
        var ic = db.exec('PRAGMA integrity_check');
        var ok = !!(ic && ic.length && ic[0].values.length && ic[0].values[0][0] === 'ok');
        return { data: data, b64: btoa(bin), ok: ok };
      } catch (e) { return { data: data, b64: btoa(bin), ok: false }; }
      finally { try { if (db) db.close(); } catch (e2) {} }
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }

  function snapshotBackup(key) {
    /* نسخة قابلة للاستعادة: wasm → بايتات القاعدة كاملة في التخزين المحلي؛
       Tauri → أمر Rust backup_database (VACUUM INTO بجانب flashki.db) */
    if (backend !== 'wasm') {
      var invoke = tauriInvoke();
      if (invoke) return invoke('backup_database', {}).then(function (rep) {
        return { ok: !!(rep && rep.ok), key: key, path: rep && rep.path, error: rep && rep.error };
      }, function (e) { return { ok: false, key: key, error: String((e && e.message) || e) }; });
      return Promise.resolve({ ok: false, key: key, error: 'لا جسر Tauri متاح' });
    }
    try {
      var snap = exportAndVerifyDb();
      if (!snap.ok) return Promise.resolve({ ok: false, key: key, error: snap.error || 'النسخة لا تُفتح — أُلغي الإجراء والقاعدة كما هي' });
      try { localStorage.setItem(key, snap.b64); }
      catch (quota) {
        if(typeof indexedDB==='undefined')throw quota;
        return snapshotBytes(snap.data, key).then(function(){
          return {ok:true,key:key,bytes:snap.data.length,storage:'indexedDB'};
        });
      }
      return Promise.resolve({ ok: true, key: key, bytes: snap.data.length });
    } catch (e) { return Promise.resolve({ ok: false, key: key, error: String((e && e.message) || e) }); }
  }

  /* حذف التابع قبل الأصل — الترتيب نفسه للحذف في الاستعادة والمسح (wasm وRust)
     المهمة 04: questions/meanings توابع decks → تُمسح أولاً */
  var WIPE_DELETE_ORDER = ['questions', 'meanings', 'reviews', 'cards', 'decks', 'ai_generations', 'sessions', 'audio_cache'];
  var WIPE_TABLES_SQL = { stories:'stories', questions: 'questions', meanings: 'meanings', reviews: 'reviews', cards: 'cards', decks: 'decks', ai_generations: 'ai_generations', sessions: 'sessions', audio_cache: 'audio_cache', settings: 'settings' };
  function wipeCounts() {
    var names = ['stories', 'questions', 'meanings', 'reviews', 'cards', 'decks', 'ai_generations', 'sessions', 'audio_cache', 'settings'];
    var out = {}, i;
    for (i = 0; i < names.length; i++) {
      try { out[names[i]] = wasmDb.exec('SELECT COUNT(*) FROM ' + WIPE_TABLES_SQL[names[i]])[0].values[0][0]; }
      catch (e) { out[names[i]] = null; }
    }
    return out;
  }

  function restoreAtomic(plan) {
    /* الاستعادة الشاملة: استبدال المكتبة كاملة بمحتوى النسخة داخل معاملة واحدة */
    var report = App.db.restoreReport = { backend: backend, ran: false, failed: false };
    if (backend === 'tauri') {
      var invoke = tauriInvoke();
      /* Native restore includes meanings, questions and the story library in one transaction. */
      if (invoke) {
        return invoke('restore_data', { payload: JSON.stringify(plan) }).then(function (rep) {
          Object.assign(report, rep || {}, { backend: 'tauri', ran: true });
          return report;
        }, function (e) {
          report.failed = true; report.error = String((e && e.message) || e);
          throw new Error('فشل الاستعادة على سطح المكتب — المكتبة كما هي ونسخة احتياطية اتخذت قبل البدء: ' + report.error);
        });
      }
      if (!invoke) {
        return restoreSequential(plan, report).then(function (rep) {
          /* المهمة 04: بعد الاستعادة مباشرة — وحدّات المعنى/السؤال مطابقة للمرايا المستوردة */
          return migrateModel().then(function () { return rep; });
        });
      }
    }
    return new Promise(function (resolve, reject) {
      try {
        var cleared = wipeCounts();
        wasmDb.run('PRAGMA foreign_keys = OFF'); /* خارج المعاملة */
        wasmDb.run('BEGIN IMMEDIATE');
        try {
          WIPE_DELETE_ORDER.forEach(function (t) { wasmDb.run('DELETE FROM ' + WIPE_TABLES_SQL[t]); });
          if (plan.settings !== null && plan.settings !== undefined) wasmDb.run('DELETE FROM settings'); /* يُعاد بناؤه من النسخة */
          report.cleared = cleared;
          /* نقطة اختبار للتشخيص فقط (تُضبط من الاختبارات): فشل بعد التفريغ قبل الإدراج */
          if (App.db._restoreFailPoint === 'after_clears') throw new Error('اختبار: فشل مُحقن بعد التفريغ');
          (plan.aiGens || []).forEach(function (g) {
            wasmDb.run('INSERT OR REPLACE INTO ai_generations (id, deck_id, source_type, source_preview, cards_count, prompt_used, created_at) VALUES (?,?,?,?,?,?,?)',
              [g.id, g.deck_id, g.source_type, g.source_preview, g.cards_count, g.prompt_used, g.created_at]);
          });
          if (plan.stories) {
            wasmDb.run('DELETE FROM stories');
            plan.stories.forEach(function(st){ var up=buildUpsert('stories',st); wasmDb.run(up.sql,up.params); });
          }
          plan.decks.forEach(function (d) { var up = buildUpsert('decks', d); wasmDb.run(up.sql, up.params); });
          /* المهمة 04: الأصل قبل التابع — meanings قبل questions قبل cards(المرآة) قبل reviews */
          (plan.meanings || []).forEach(function (m) { var up = buildUpsert('meanings', m); wasmDb.run(up.sql, up.params); });
          (plan.questions || []).forEach(function (q) { var up = buildUpsert('questions', q); wasmDb.run(up.sql, up.params); });
          plan.cards.forEach(function (c) { var up = buildUpsert('cards', c); wasmDb.run(up.sql, up.params); });
          var insertedReviews = 0;
          for (var ri = 0; ri < plan.reviews.length; ri++) {
            var rvRow = plan.reviews[ri];
            wasmDb.run(INSERT_REVIEW_SQL, [rvRow.card_id, rvRow.deck_id, rvRow.rating, rvRow.reviewed_at, rvRow.reviewed_local_date, rvRow.duration_ms, rvRow.session_id, rvRow.rating_uid]);
            insertedReviews++;
            if (App.db._restoreFailPoint === 'mid_inserts' && insertedReviews === 1) throw new Error('اختبار: فشل مُحقن وسط الإدراج');
          }
          (plan.sessions || []).forEach(function (s) {
            wasmDb.run('INSERT OR REPLACE INTO sessions (id, deck_id, mode, started_at, ended_at, reviewed_count, correct_count) VALUES (?,?,?,?,?,?,?)',
              [s.id, s.deck_id, s.mode, s.started_at, s.ended_at, s.reviewed_count, s.correct_count]);
          });
          (plan.audioCache || []).forEach(function (a) {
            wasmDb.run('INSERT OR REPLACE INTO audio_cache (cache_key, kind, ref_id, voice, rate, source_text, audio_b64, bytes, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
              [a.cache_key, a.kind, a.ref_id, a.voice, a.rate, a.source_text, a.audio_b64, a.bytes, a.created_at]);
          });
          (plan.kv || []).forEach(function (k) {
            wasmDb.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [k.key, k.value]);
          });
          if (plan.settings !== null && plan.settings !== undefined) {
            wasmDb.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', ['settings', JSON.stringify(plan.settings)]);
          }
          if (plan.profile !== null && plan.profile !== undefined) {
            wasmDb.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', ['user_profile', JSON.stringify(plan.profile)]);
          }
          /* تحقق الأعداد والعلاقات قبل الاعتماد — أي اختلاف يتراجع كلياً */
          var exp = plan.expected || {};
          var actual = wipeCounts();
          ['stories', 'meanings', 'questions', 'decks', 'cards', 'reviews', 'ai_generations', 'sessions', 'audio_cache'].forEach(function (t) {
            if (exp[t] != null && actual[t] !== exp[t]) throw new Error('عدد ' + t + ' بعد الاستعادة ' + actual[t] + ' ≠ المتوقع ' + exp[t]);
          });
          var chk = wasmDb.exec('PRAGMA foreign_key_check');
          if (chk && chk.length && chk[0].values && chk[0].values.length) {
            /* رسالة تشخيصية بالانتهاكات نفسها (الجدول، رقم الصف، الأصل المفقود) */
            var det = chk[0].columns.join('|') + ' → ' + chk[0].values.slice(0, 5).map(function (v) { return JSON.stringify(v); }).join(' ; ');
            throw new Error('foreign_key_check فشل بعد الاستعادة: ' + det);
          }
          wasmDb.run('COMMIT');
          report.ran = true;
          report.imported = { meanings: actual.meanings, questions: actual.questions, decks: actual.decks, cards: actual.cards, reviews: actual.reviews, ai_generations: actual.ai_generations, sessions: actual.sessions, audio_cache: actual.audio_cache, kv: (plan.kv || []).length };
        } catch (e) {
          try { wasmDb.run('ROLLBACK'); } catch (e2) {}
          wasmDb.run('PRAGMA foreign_keys = ON'); /* استعادة إعدادات الاتصال حتى عند الفشل */
          reject(new Error('فشل الاستعادة — لم يُغيَّر شيء ونسخة قابلة للاستعادة محفوظة: ' + ((e && e.message) || e)));
          return;
        }
        wasmDb.run('PRAGMA foreign_keys = ON');
        resolve(report);
      } catch (e) { reject(e); }
    }).then(function (rep) { persistWasm(); return rep; });
  }

  function restoreSequential(plan, report) {
    /* طوارئ موثق (بلا أمر Rust): خطوات متتالية FK-مرتبة — بلا معاملة حقيقية
       المهمة 04: meanings قبل questions قبل cards(المرآة) قبل reviews */
    var chain = Promise.resolve();
    WIPE_DELETE_ORDER.forEach(function (t) { chain = chain.then(function () { return sqlRun('DELETE FROM ' + WIPE_TABLES_SQL[t]); }); });
    (plan.aiGens || []).forEach(function (g) { chain = chain.then(function () { return sqlRun('INSERT OR REPLACE INTO ai_generations (id, deck_id, source_type, source_preview, cards_count, prompt_used, created_at) VALUES (?,?,?,?,?,?,?)', [g.id, g.deck_id, g.source_type, g.source_preview, g.cards_count, g.prompt_used, g.created_at]); }); });
    if (plan.stories) {
      chain=chain.then(function(){return sqlRun('DELETE FROM stories');});
      plan.stories.forEach(function(st){chain=chain.then(function(){var up=buildUpsert('stories',st);return sqlRun(up.sql,up.params);});});
    }
    plan.decks.forEach(function (d) { chain = chain.then(function () { var up = buildUpsert('decks', d); return sqlRun(up.sql, up.params); }); });
    (plan.meanings || []).forEach(function (m) { chain = chain.then(function () { var up = buildUpsert('meanings', m); return sqlRun(up.sql, up.params); }); });
    (plan.questions || []).forEach(function (q) { chain = chain.then(function () { var up = buildUpsert('questions', q); return sqlRun(up.sql, up.params); }); });
    plan.cards.forEach(function (c) { chain = chain.then(function () { var up = buildUpsert('cards', c); return sqlRun(up.sql, up.params); }); });
    plan.reviews.forEach(function (rvRow) { chain = chain.then(function () { return sqlRun(INSERT_REVIEW_SQL, [rvRow.card_id, rvRow.deck_id, rvRow.rating, rvRow.reviewed_at, rvRow.reviewed_local_date, rvRow.duration_ms, rvRow.session_id, rvRow.rating_uid]); }); });
    (plan.kv || []).forEach(function (k) { chain = chain.then(function () { return sqlRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', [k.key, k.value]); }); });
    if (plan.settings !== null && plan.settings !== undefined) chain = chain.then(function () { return sqlRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', ['settings', JSON.stringify(plan.settings)]); });
    if (plan.profile !== null && plan.profile !== undefined) chain = chain.then(function () { return sqlRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)', ['user_profile', JSON.stringify(plan.profile)]); });
    return chain.then(function () { report.ran = true; return report; })
      .catch(function (e) { report.failed = true; report.error = String((e && e.message) || e); throw new Error('فشل الاستعادة (وضع الطوارئ المتسلسل): ' + ((e && e.message) || e)); });
  }

  function wipeAtomic() {
    /* المسح الكامل: كل جداول البيانات في معاملة واحدة + تحقق الصفر قبل الاعتماد */
    var report = App.db.wipeReport = { backend: backend, ran: false, failed: false };
    if (backend === 'tauri') {
      var invoke = tauriInvoke();
      if (invoke) {
        return invoke('wipe_all_data', {}).then(function (rep) {
          Object.assign(report, rep || {}, { backend: 'tauri', ran: true });
          /* المهمة 04: أمر Rust القديم يمسح الجداول القديمة فقط — الجداول الجديدة تُمسح JS-side */
          return sqlRun('DELETE FROM questions')
            .then(function () { return sqlRun('DELETE FROM meanings'); })
            .then(function () { return sqlRun("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", [MODEL_VERSION]); })
            .then(function () { return rep; });
        }, function (e) {
          report.failed = true; report.error = String((e && e.message) || e);
          throw new Error('فشل المسح — البيانات كما هي ونسخة احتياطية اتخذت قبل البدء: ' + report.error);
        });
      }
      /* طوارئ موثق: بلا جسر — متسلسل */
      var chain = Promise.resolve();
      WIPE_DELETE_ORDER.forEach(function (t) { chain = chain.then(function () { return sqlRun('DELETE FROM ' + WIPE_TABLES_SQL[t]); }); });
      return chain.then(function () { return sqlRun('DELETE FROM settings'); }).then(function () { report.ran = true; return report; })
        .catch(function (e) { report.failed = true; report.error = String((e && e.message) || e); throw new Error('فشل المسح (وضع الطوارئ): ' + ((e && e.message) || e)); });
    }
    return new Promise(function (resolve, reject) {
      try {
        report.removed = wipeCounts(); /* أعداد ما سيُمسح — للتقرير قبل الحذف */
        wasmDb.run('PRAGMA foreign_keys = OFF');
        wasmDb.run('BEGIN IMMEDIATE');
        try {
          WIPE_DELETE_ORDER.forEach(function (t) { wasmDb.run('DELETE FROM ' + WIPE_TABLES_SQL[t]); });
          wasmDb.run('DELETE FROM settings'); /* الإعدادات والملف الشخصي والكاش الصوتي — مسح كامل مؤكد */
          /* نقطة اختبار للتشخيص فقط (تُضبط من الاختبارات): فشل وسط المسح */
          if (App.db._wipeFailPoint === 'after_decks') throw new Error('اختبار: فشل مُحقن وسط المسح');
          var left = wipeCounts();
          ['reviews', 'cards', 'decks', 'ai_generations', 'sessions', 'audio_cache', 'settings'].forEach(function (t) {
            if (left[t] !== 0) throw new Error('بقي ' + left[t] + ' صفاً في ' + t + ' بعد المسح');
          });
          var chk = wasmDb.exec('PRAGMA foreign_key_check');
          if (chk && chk.length && chk[0].values && chk[0].values.length) throw new Error('foreign_key_check فشل بعد المسح');
          wasmDb.run('COMMIT');
          report.ran = true;
        } catch (e) {
          try { wasmDb.run('ROLLBACK'); } catch (e2) {}
          wasmDb.run('PRAGMA foreign_keys = ON'); /* استعادة إعدادات الاتصال حتى عند الفشل */
          reject(new Error('فشل المسح — لم يُحذف شيء ونسخة قابلة للاستعادة محفوظة: ' + ((e && e.message) || e)));
          return;
        }
        wasmDb.run('PRAGMA foreign_keys = ON');
        resolve(report);
      } catch (e) { reject(e); }
    }).then(function (rep) { persistWasm(); return rep; });
  }

  /* ═════════ المهمة 03 (+15): تراجع واحد عن آخر تقييم ═════════
     حذف حدث المراجعة الملغى + استعادة الحالة السابقة في معاملة واحدة —
     الحدث الملغى يخرج من التدريب كلياً (لا صف في السجل ولا أثر في العدادات).
     op = {reviewUid,
       questionRow: صف السؤال بحالته السابقة (من store — يُبنى من لقطة compat)،
       cardRow: صف المرآة الكامل السابق (قديم/كامل)،
       siblings: [{id, due_date, hold_until, updated_at}] حالة الشقيقة قبل التقييم}
     tauri (+15): أمر Rust «undo_last_review» يتلقى الكل في payload واحد وينفّذه في
     معاملة واحدة على الاتصال الثابت (finish_tx — فشل COMMIT يتراجع كلياً).
     حُذف المسار المتسلسل عبر الجسر: فشل الأمر يعني أن شيئاً لم يتغير. wasm: معاملة. */
  function undoAtomic(op) {
    var report = App.db.undoReport = { backend: backend, ran: false, failed: false };
    if (backend === 'tauri') {
      var invoke = tauriInvoke();
      if (!invoke) return Promise.reject(new Error('undo_last_review: جسر Tauri غير متاح — لم يُغيَّر شيء'));
      return invoke('undo_last_review', { payload: JSON.stringify({
        reviewUid: op.reviewUid,
        cardRow: op.cardRow || null,
        questionRow: op.questionRow || null,
        siblings: op.siblings || []
      }) }).then(function (rep) {
        Object.assign(report, rep || {}, { backend: 'tauri', ran: true });
        return report;
      }, function (e) {
        report.failed = true; report.error = String((e && e.message) || e);
        throw new Error('فشل التراجع على سطح المكتب — لم يُغيَّر شيء: ' + report.error);
      });
    }
    return new Promise(function (resolve, reject) {
      try {
        wasmDb.run('BEGIN IMMEDIATE');
        try {
          wasmDb.run('DELETE FROM reviews WHERE rating_uid = ?', [op.reviewUid]);
          if (op.questionRow) { var qu = buildUpsert('questions', op.questionRow); wasmDb.run(qu.sql, qu.params); }
          if (op.cardRow) { var up = buildUpsert('cards', op.cardRow); wasmDb.run(up.sql, up.params); }
          (op.siblings || []).forEach(function (s) {
            wasmDb.run('UPDATE questions SET due_date=?, hold_until=?, updated_at=? WHERE id=?', [s.due_date, s.hold_until || null, s.updated_at, s.id]);
            wasmDb.run('UPDATE cards SET due_date=?, updated_at=? WHERE id=?', [s.due_date, s.updated_at, s.id]);
          });
          wasmDb.run('COMMIT');
          report.ran = true;
        } catch (e) {
          try { wasmDb.run('ROLLBACK'); } catch (e2) {}
          reject(new Error('فشل التراجع — لم يُغيَّر شيء: ' + ((e && e.message) || e)));
          return;
        }
        resolve(report);
      } catch (e) { reject(e); }
    }).then(function (rep) { persistWasm(); return rep; });
  }

  /* تحويل كائن التطبيق إلى صف قاعدة — يستهلكه store.js لبناء خطة الاستعادة */
  function buildRow(storeName, obj) { return TABLES[storeName].to(obj); }

  App.db = { storageMessage, init: init, open: init, backend: function () { return backend; },
    activeCards,
    audioRows:()=>pagedRows({name:'audio_cache',from:row=>row}),
    async reviewsFor(ids){
      const rows=[];
      for(let i=0;i<ids.length;i+=400){
        const group=ids.slice(i,i+400);
        const result=await sqlAll('SELECT * FROM reviews WHERE card_id IN ('+group.map(()=>'?').join(',')+') ORDER BY id',group);
        for(const row of result)rows.push(TABLES.reviews.from(row));
      }
      return rows;
    },
    reviewSample:()=>sqlAll('SELECT * FROM reviews ORDER BY id DESC LIMIT 512').then(rows=>rows.reverse().map(TABLES.reviews.from)),
    recentStories:()=>sqlAll('SELECT * FROM stories ORDER BY updated_at DESC LIMIT 10').then(rows=>rows.map(TABLES.stories.from)),
    getAll: getAll, get: get, put: put, add: add, del: del, clear: clear, flush: flush,
    rateAtomic: rateAtomic,
    /* المهمة 04: نموذج المعنى والسؤال */
    runAtomic: runAtomic, migrateModel: migrateModel, rateQuestionAtomic: rateQuestionAtomic,
    MODEL_VERSION: MODEL_VERSION, buildUpsert: buildUpsert,
    kvGet: kvGet, kvSet: kvSet,
    audioCacheGet: audioCacheGet, audioCachePut: audioCachePut, audioCacheClear: audioCacheClear,
    /* المهمة 02: الاستعادة الذرية والمسح الآمن */
    snapshotBackup: snapshotBackup, restoreAtomic: restoreAtomic, wipeAtomic: wipeAtomic,
    /* المهمة 03: التراجع الذري عن آخر تقييم */
    undoAtomic: undoAtomic,
    /* المهمة 33/34: تجميعات العدّادات + ترقيم SQL للبحث (بلا تحميل جدول المراجعات) */
    statsAggregates: statsAggregates, browsePage: browsePage,
    buildRow: buildRow,
    RESTORE_BACKUP_KEY: RESTORE_BACKUP_KEY, WIPE_BACKUP_KEY: WIPE_BACKUP_KEY,
    _raw: { all: sqlAll, run: sqlRun } /* للفحص والاختبار فقط */,
    /* قارئ لقطة IndexedDB القديمة — يستهلكه migrate-legacy.js (ترحيل بيانات WASM القديمة) */
    _readSnapshot: snapshotBytes };
})();
