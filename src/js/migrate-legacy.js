/* Flashki — migrate-legacy.js : أداة الترحيل الآمنة من لقطة WASM القديمة إلى SQLite الأصلية
   ─────────────────────────────────────────────────────────────────────────────────
   الخلفية: إصدارات سطح المكتب القديمة كانت تسقط صمتاً إلى sql.js (WASM) وتخزن
   المكتبة كاملة كلقطة في التخزين المحلي للواجهة (localStorage 'flashki_sql_db_v2'
   كـ base64، أو مؤشر 'idb:flashki-snapshots:1' إلى IndexedDB، أو 'disk:v1:…' إلى
   ملفات قرص المتصفح). جسر db.js الأصلي (plugin:sql|*) أوقف السقوط مستقبلاً، وهذه
   الأداة تنقل بيانات المستخدم القديمة إلى flashki.db الأصلية بأمان.

   القواعد الثابتة (غير قابلة للتفاوض):
   1) لا حذف لأي بيانات قديمة أبداً — تُقرأ فقط وتبقى في التخزين كما هي.
   2) نسخة احتياطية موثقة (أمر Rust backup_database — VACUUM INTO بجانب flashki.db)
      شرط لبدء الاستيراد؛ فشلها يُلغي الاستيراد قبل لمس أي صف.
   3) التنفيذ الأصلي في legacy.rs يتحقق من المحتوى والعلاقات قبل الاعتماد.
   4) إعدادات المصدر لها الأولوية. أي اختلاف آخر يوقف النقل.
   5) يبقى خيار النقل متاحاً في الإعدادات حتى مع وجود بطاقات. */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var LS_KEY = 'flashki_sql_db_v2';          /* مطابق لثابت db.js:11 */
  var DB_POINTER = 'idb:flashki-snapshots:1'; /* مطابق لثابت db.js:177 */
  var MIG_FLAG_KEY = 'flashki.legacyMigrated';
  var DISMISS_KEY = 'flashki.legacyMigrateDismissed';
  /* ترتيب يرضي المفاتيح الأجنبية: الأصل قبل التابع */
  var TABLE_ORDER = ['decks', 'ai_generations', 'stories', 'cards', 'meanings', 'questions', 'reviews', 'sessions', 'audio_cache', 'meta', 'settings'];
  var PK_COL = { decks: 'id', ai_generations: 'id', stories: 'id', cards: 'id', meanings: 'id', questions: 'id', reviews: 'id', sessions: 'id', audio_cache: 'id', meta: 'key', settings: 'key' };
  /* سقف معاملات SQLite المتحفظ (999 في sql.js/الإصدارات القديمة) — دفعات بأمان */
  var PARAM_CAP = 900;
  var sqlFactoryPromise = null;

  /* نص لغة بسيط بلا تبعية i18n (الوحدة تعمل أيضاً في عداء اختبارات Node) */
  function L(key, ar, en) {
    try { if (typeof App.t === 'function') { var v = App.t(key); if (v && v !== key) return v; } } catch (e) {}
    return ((App.state && App.state.lang === 'en') || (typeof navigator !== 'undefined' && /^en/i.test(navigator.language || '') && !App.state)) ? en : ar;
  }

  /* ═════════ 1) الكشف — قراءة فقط ═════════ */
  function detectLegacyStorage(ls) {
    var store = ls || (typeof localStorage !== 'undefined' ? localStorage : null);
    try {
      var raw = store ? store.getItem(LS_KEY) : null;
      if (!raw) return null;
      if (raw === DB_POINTER) return { found: true, source: 'idb', label: 'IndexedDB' };
      if (raw.indexOf('disk:v1:') === 0) return { found: true, source: 'disk', label: 'browser disk store', pointer: raw };
      if (raw.length > 100) return { found: true, source: 'base64', label: 'localStorage' };
    } catch (e) {}
    return null;
  }

  /* ═════════ 2) قراءة بايتات اللقطة القديمة (لا تُعدّل شيئاً) ═════════ */
  function readLegacyBytes(detection) {
    var store = typeof localStorage !== 'undefined' ? localStorage : null;
    var raw = store ? store.getItem(LS_KEY) : null;
    if (!raw) return Promise.reject(new Error('legacy snapshot disappeared'));
    if (raw === DB_POINTER) {
      if (!App.db || typeof App.db._readSnapshot !== 'function') return Promise.reject(new Error('snapshot reader unavailable'));
      return Promise.resolve(App.db._readSnapshot()).then(function (b) { return new Uint8Array(b); });
    }
    if (raw.indexOf('disk:v1:') === 0) {
      if (!App.disk || typeof App.disk.read !== 'function') return Promise.reject(new Error('disk reader unavailable'));
      return Promise.resolve(App.disk.read(raw)).then(function (b) { return new Uint8Array(b); });
    }
    var bin = atob(raw);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return Promise.resolve(bytes);
  }

  // Read only one persisted part at a time. Never hold an IDB transaction across IPC.
  async function* snapshotParts(det){
    if(det?.source==='idb'&&typeof indexedDB!=='undefined'){
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('flashki-snapshots',1);
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      });
      const get=key=>new Promise((resolve,reject)=>{
        const req=db.transaction('snapshots').objectStore('snapshots').get(key);
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      });
      try{
        const meta=await get(LS_KEY);
        if(meta?.format==='flashki-parts-v2'){
          const size=1048576;
          if(!Number.isSafeInteger(meta.size)||meta.size<=0||meta.count!==Math.ceil(meta.size/size))throw Error();
          for(let i=0;i<meta.count;i++){
            const data=await get([LS_KEY,i]);
            if(!(data instanceof Uint8Array)||data.length!==Math.min(size,meta.size-i*size))throw Error();
            yield {data,total:meta.size};
          }
        }else yield {data:new Uint8Array(meta),total:meta?.byteLength};
      }finally{db.close();}
    }else if(det?.source==='base64'){
      const raw=localStorage.getItem(LS_KEY),total=raw.length*3/4-(raw.endsWith('==')?2:raw.endsWith('=')?1:0);
      for(let pos=0;pos<raw.length;pos+=524288){
        const bin=atob(raw.slice(pos,pos+524288));
        yield {data:Uint8Array.from(bin,c=>c.charCodeAt(0)),total};
      }
    }else{
      const data=await readLegacyBytes(det);
      yield {data,total:data.length};
    }
  }

  function getSqlFactory() {
    if (!sqlFactoryPromise) {
      sqlFactoryPromise = (typeof initSqlJs === 'function')
        ? initSqlJs({ locateFile: function (f) { return 'vendor/' + f; } })
        : Promise.reject(new Error('sql.js not loaded'));
    }
    return sqlFactoryPromise;
  }

  /* ═════════ 3) عداء موحد فوق قاعدة sql.js مفتوحة (الجانب القديم) ═════════ */
  function makeLegacyRunner(db) {
    function all(sql, params) {
      var stmt = db.prepare(sql);
      try {
        if (params && params.length) stmt.bind(params);
        var rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally { stmt.free(); }
    }
    return {
      all: all,
      run: function (sql, params) { db.run(sql, params || []); },
      tableInfo: function (t) { return all('PRAGMA table_info(' + t + ')'); },
      hasTable: function (t) {
        var r = all("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [t]);
        return r.length > 0;
      },
      count: function (t) { return all('SELECT COUNT(*) AS n FROM ' + t)[0].n; },
      _db: db
    };
  }

  /* عداء الجانب الأصلي من واجهة موحدة {all, run} — في الإنتاج App.db._raw
     (يوجَّه تلقائياً إلى plugin:sql على سطح المكتب). الواجهة غير متزامنة دائماً:
     all/run يعيدان Promise حتى لو كان العداء الممرَّر متزامناً (sql.js في الاختبارات). */
  function makeNativeRunner(allFn, runFn) {
    function all(sql, params) { return Promise.resolve(allFn(sql, params)); }
    function run(sql, params) { return Promise.resolve(runFn(sql, params)); }
    function tableInfo(t) { return all('PRAGMA table_info(' + t + ')'); }
    return {
      all: all,
      run: run,
      tableInfo: tableInfo,
      count: function (t) { return all('SELECT COUNT(*) AS n FROM ' + t).then(function (r) { return r[0].n; }); }
    };
  }

  /* ═════════ 4) المعاينة الجافة (dry-run) — أعداد فقط، بلا كتابة ═════════ */
  function legacyPreview(legacy) {
    var out = { tables: {}, total: 0, missing: [] };
    TABLE_ORDER.forEach(function (t) {
      if (!legacy.hasTable(t)) { out.missing.push(t); return; }
      var n = legacy.count(t);
      out.tables[t] = n;
      if (t !== 'meta' && t !== 'settings' && t !== 'sessions' && t !== 'audio_cache') out.total += n;
    });
    out.present = Object.keys(out.tables).length > 0;
    return out;
  }

  /* ═════════ 5) محرك الاستيراد — القلب القابل للاختبار ═════════
     legacy: عداء sql.js للقطة القديمة. native: عداء القاعدة الهدف.
     opts.backupFn: دالة غير متزامنة تُعيد {ok, path?, error?} — إلزامية وفشلها يلغي كل شيء.
     opts.onProgress(done, total, table). تعيد تقريراً كاملاً ولا تحذف من القديم شيئاً. */
  function importLegacyInto(legacy, native, opts) {
    opts = opts || {};
    if (typeof opts.backupFn !== 'function') return Promise.reject(new Error('migration requires a verified backup step (backupFn)'));
    var report = { ran: false, verified: false, tables: {}, backup: null, fkViolations: [], error: null };
    return Promise.resolve().then(opts.backupFn).then(function (bk) {
      report.backup = { ok: !!(bk && bk.ok), path: bk && bk.path, error: bk && bk.error };
      if (!bk || !bk.ok) throw new Error((bk && bk.error) ? ('نسخة احتياطية فاشلة: ' + bk.error) : 'تعذر إنشاء نسخة احتياطية موثقة — أُلغي الاستيراد ولم يُنقل أي صف');
      report.ran = true;
      /* خطة النسخ مسبقاً (بلا كتابة): الأعمدة المشتركة من تقاطع المخططين */
      var plan = [];
      var planChain = Promise.resolve();
      TABLE_ORDER.forEach(function (t) {
        planChain = planChain.then(function () {
          if (!legacy.hasTable(t)) { report.tables[t] = { skipped: 'legacy-missing' }; return null; }
          var lCols = legacy.tableInfo(t).map(function (c) { return c.name; });
          return native.tableInfo(t).then(function (nRows) {
            var nCols = {};
            (nRows || []).forEach(function (c) { nCols[c.name] = true; });
            var common = lCols.filter(function (c) { return nCols[c]; });
            if (!common.length) { report.tables[t] = { skipped: 'no-common-columns' }; return null; }
            plan.push({ table: t, cols: common, legacyCount: legacy.count(t) });
            return null;
          });
        });
      });
      return planChain.then(function () {
        report.plan = plan.map(function (p) { return { table: p.table, count: p.legacyCount }; });
        var doneUnits = 0, totalUnits = plan.length;
        var chain = Promise.resolve();
        plan.forEach(function (p) {
          chain = chain.then(function () {
            return native.count(p.table).then(function (before) {
              return copyTable(legacy, native, p, function (inserted, est) {
                if (typeof opts.onProgress === 'function') opts.onProgress(doneUnits + Math.min(inserted, est), totalUnits * Math.max(1, est), p.table);
              }).then(function (attempted) {
                /* العدد الجديد فعلاً يُشتق من عدّادات الهدف لا من المُرسَل —
                   INSERT OR IGNORE يتجاهل الموجود فلا يظهر في الفرق */
                return native.count(p.table).then(function (after) {
                  var trueNew = after - before;
                  var ok = after >= p.legacyCount && attempted === p.legacyCount;
                  report.tables[p.table] = { legacy: p.legacyCount, nativeBefore: before, attempted: attempted, insertedNew: trueNew, nativeAfter: after, ok: ok };
                  doneUnits++;
                  if (typeof opts.onProgress === 'function') opts.onProgress(doneUnits, totalUnits, p.table);
                });
              });
            });
          });
        });
        return chain.then(function () {
          return native.all('PRAGMA foreign_key_check').then(function (viol) {
            report.fkViolations = (viol || []).length;
            if (report.fkViolations) throw new Error('foreign_key_check كشف ' + report.fkViolations + ' خرقاً بعد الاستيراد');
            report.verified = plan.every(function (p) { return report.tables[p.table] && report.tables[p.table].ok; });
            return report;
          });
        });
      });
    }).catch(function (e) {
      report.error = String((e && e.message) || e);
      return report;
    });
  }

  /* نسخ جدول واحد صفًّا صفًّا بدفعات متعددة الصفوف (سقف معاملات SQLite الآمن).
     قراءة القديم متزامنة (sql.js)، وكتابة الهدف بانتظار كل دفعة — تعمل مع
     عدّاء متزامن (sql.js في الاختبارات) وغير متزامن (plugin:sql على سطح المكتب). */
  function copyTable(legacy, native, plan, onBatch) {
    var cols = plan.cols;
    var ph = '(' + cols.map(function () { return '?'; }).join(',') + ')';
    var rowsPerBatch = Math.max(1, Math.floor(PARAM_CAP / cols.length));
    var inserted = 0, batch = [], cursor = null;
    var READ = Math.min(120, rowsPerBatch);
    function flushBatch() {
      if (!batch.length) return Promise.resolve();
      var tuples = batch.map(function () { return ph; }).join(',');
      var params = [];
      batch.forEach(function (r) { cols.forEach(function (c) { params.push(r[c] === undefined ? null : r[c]); }); });
      var expected=batch; var n = batch.length;
      batch = [];
      return native.run('INSERT OR IGNORE INTO ' + plan.table + ' (' + cols.join(',') + ') VALUES ' + tuples, params).then(function () {
        return Promise.all(expected.map(async row=>{
          const pk=PK_COL[plan.table];
          const [actual]=await native.all('SELECT * FROM '+plan.table+' WHERE '+pk+'=?',[row[pk]]);
          if(!actual||cols.some(c=>JSON.stringify(actual[c])!==JSON.stringify(row[c])))throw Error('content conflict: '+plan.table);
        })).then(()=>{
        inserted += n;
        if (onBatch) onBatch(inserted, plan.legacyCount); });
      });
    }
    return new Promise(function (resolve, reject) {
      function step() {
        try {
          var sql = 'SELECT rowid AS _c, ' + cols.join(',') + ' FROM ' + plan.table + (cursor === null ? '' : ' WHERE rowid > ?') + ' ORDER BY rowid LIMIT ' + READ;
          var rows = legacy.all(sql, cursor === null ? [] : [cursor]);
          rows.forEach(function (r) { var row = {...r}; delete row._c; batch.push(row); });
          var needFlush = batch.length >= rowsPerBatch;
          var done = rows.length < READ;
          if (cursor === null && rows.length) cursor = rows[rows.length - 1]._c;
          else if (rows.length) cursor = rows[rows.length - 1]._c;
          var run = needFlush || done ? flushBatch() : Promise.resolve();
          run.then(function () {
            if (done) { resolve(inserted); return; }
            setTimeout(step, 0); /* تفريغ حدثي كي لا تختنق الواجهة مع آلاف الصفوف */
          }).catch(reject);
        } catch (e) { reject(e); }
      }
      step();
    });
  }

  /* ═════════ 6) الواجهة الحية — كشف الإنتاج، البانر، وبطاقة الإعدادات ═════════ */
  function nativeEmpty() {
    return App.db._raw.all('SELECT COUNT(*) AS n FROM cards').then(function (r) { return !r[0] || !r[0].n; });
  }
  function migratedBefore() {
    try { return !!localStorage.getItem(MIG_FLAG_KEY); } catch (e) { return false; }
  }
  const KEEP_CURRENT='flashki.keepNativeLibrary';
  function keptCurrent(){
    try{return localStorage.getItem(KEEP_CURRENT)==='1';}catch(_){return false;}
  }
  function keepCurrent(){
    localStorage.setItem(KEEP_CURRENT,'1');
    document.getElementById('legacyMigrateBanner')?.remove();
    syncSettingsCard();
  }
  function activeDetection() {
    if (!App.db || App.db.backend() !== 'tauri') return null;      /* سطح المكتب الأصلي فقط */
    if (migratedBefore()) return null;                            /* تم سابقاً */
    var det = detectLegacyStorage();
    if (!det) return null;
    return det;
  }

  function buildBanner(detection) {
    var el = document.createElement('div');
    el.id = 'legacyMigrateBanner';
    el.setAttribute('role', 'alert');
    el.style.cssText = 'margin:0 0 10px;padding:12px 14px;border:1px solid rgba(234,158,55,.45);background:rgba(234,158,55,.10);border-radius:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap';
    var text = document.createElement('div');
    text.style.cssText = 'flex:1;min-width:200px;font-size:13.5px;line-height:1.6';
    text.innerHTML = '<b>' + L('legMigBannerTitle', 'وجدنا مكتبتك القديمة', 'We found your old library') + '</b><br><span style="opacity:.85">' +
      L('legMigBannerBody', 'بيانات إصدار سابق محفوظة داخل تخزين المتصفح (' + detection.label + '). انقلها إلى قاعدة التطبيق الأصلية لتظهر في مكتبتك — تبقى النسخة القديمة كما هي دون أي حذف.',
        'Data from an earlier version is still in webview storage (' + detection.label + '). Move it into the native app database so it shows up in your library — the old copy stays untouched.') + '</span>';
    el.appendChild(text);
    var btn = document.createElement('button');
    btn.id = 'legacyMigrateGo';
    btn.className = 'btn btn-primary';
    btn.style.cssText = 'padding:8px 14px;border-radius:10px;background:var(--accent,#096c55);color:#fff;border:0;cursor:pointer;font:inherit';
    btn.textContent = L('legMigBannerBtn', 'ترحيل البيانات', 'Migrate data');
    var later = document.createElement('button');
    later.className = 'btn';
    later.style.cssText = 'padding:8px 12px;border-radius:10px;border:1px solid var(--border,#dce4dd);background:transparent;color:inherit;cursor:pointer;font:inherit';
    later.textContent = L('legMigLater', 'لاحقاً', 'Later');
    later.addEventListener('click', function () {
      try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch (e) {}
      el.remove();
    });
    btn.addEventListener('click', function () { runMigration(el); });
    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;align-items:center';
    actions.appendChild(btn); actions.appendChild(later);
    el.appendChild(actions);
    return el;
  }

  function startupCheck() {
    var det = activeDetection();
    if (!det) { syncSettingsCard(); return; }
    nativeEmpty().then(function (empty) {
      syncSettingsCard(det, empty);
      if (!empty || keptCurrent()) return;                                   /* القاعدة فيها بيانات بالفعل — لا دفع */
      var dismissed = false;
      try { dismissed = !!sessionStorage.getItem(DISMISS_KEY); } catch (e) {}
      if (dismissed) return;
      var home = document.querySelector('section.view[data-view="home"]');
      if (!home || document.getElementById('legacyMigrateBanner')) return;
      home.insertBefore(buildBanner(det), home.firstChild);
    }).catch(function () {});
  }

  /* بطاقة الإعدادات — عناصرها الثابتة في index.html، والوحدة تملؤها */
  function syncSettingsCard(det, emptyNative) {
    var card = document.getElementById('legacyMigrateCard');
    if (!card) return;
    det = det || activeDetection();
    if (!det) { card.style.display = 'none'; return; }
    var st = document.getElementById('legacyMigrateStatus');
    var btn = document.getElementById('legacyMigrateBtn');
    const keep=document.getElementById('legacyKeepCurrent');
    const desc=card.querySelector('.settings-desc');
    const ar=App.state.lang!=='en';
    if(keep){
      keep.style.display='';
      keep.textContent=keptCurrent()?(ar?'إظهار خيار الترحيل':'Show migration options'):(ar?'استخدام المكتبة الحالية وإخفاء التذكير':'Use current library and dismiss');
      keep.onclick=function(){
        if(moving)return;
        if(!keptCurrent())return keepCurrent();
        localStorage.removeItem(KEEP_CURRENT);
        syncSettingsCard();
      };
    }
    if(desc)desc.hidden=keptCurrent();
    card.style.display = '';
    if(keptCurrent()){
      if(st){st.style.color='';st.textContent=ar?'المكتبة الحالية نشطة. بقيت النسخة القديمة محفوظة دون دمج.':'Using the current library. The old snapshot is still available.';}
      if(btn)btn.style.display='none';
      return;
    }
    if (migratedBefore()) {
      if (st) st.textContent = L('legMigMigratedAlready', 'تم الترحيل سابقاً — البيانات القديمة ما تزال محفوظة دون حذف.', 'Migrated before — the old copy is still kept untouched.');
      if (btn) btn.style.display = 'none';
      return;
    }
    nativeEmpty().then(function (empty) {
      if(keptCurrent() || moving)return;
      if(st)st.style.color='';
      if(st && !empty)st.textContent=ar?'مكتبتك الحالية فيها بطاقات. يمكنك استخدامها دون ترحيل. النقل يعتمد إعدادات النسخة القديمة ويتوقف عند تعارض المحتوى.':'This library already contains cards. Migration is optional. Old settings replace current settings. Conflicting records stop the transfer.';
      else if (st) st.textContent = L('legMigCardReady', 'مصدر البيانات القديمة: ' + det.label + '. سيُطلب تصدير نسخة موثقة قبل النقل، تُعتمد إعدادات المصدر، ويوقف أي تعارض آخر النقل.', 'Old data source: ' + det.label + '. A verified backup is taken before moving, source settings win. Other conflicts stop migration.');
      if (btn) { btn.style.display = ''; btn.onclick = function () { runMigration(card); }; }
    }).catch(function () { if (card) card.style.display = 'none'; });
  }

  /* مسار التنفيذ الحي: نسخة موثقة ← قراءة ← معاينة ← استيراد ← تحقق */
  let moving=false;
  function runMigration(container) {
    if(moving)return;
    var st = container?.id==='legacyMigrateBanner'?null:document.getElementById('legacyMigrateStatus');
    var bannerStatus = null;
    if (!st && container && container.parentNode) {
      bannerStatus = document.createElement('div');
      bannerStatus.style.cssText = 'width:100%;font-size:12.5px;opacity:.9;padding-top:6px';
      container.appendChild(bannerStatus);
    }
    function say(msg, err) {
      var host = st || bannerStatus;
      if (host) { host.textContent = msg; host.style.color = err ? '#b91c1c' : ''; }
      console.log('[Flashki][legacy-migrate]', msg);
    }
    if (!(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function')) { say('Tauri bridge missing', true); return; }
    var invoke = window.__TAURI__.core.invoke;
    say(L('legMigStatusBackup', '① إنشاء نسخة احتياطية موثقة (VACUUM INTO)…', '① Taking a verified backup (VACUUM INTO)…'));
    var det = activeDetection() || detectLegacyStorage();
    moving=true;
    function lock(value){
      ['legacyMigrateBtn','legacyMigrateGo','legacyKeepCurrent'].forEach(id=>{
        const el=document.getElementById(id);if(el)el.disabled=value;
      });
    }
    lock(true);
    let stage='backup';
    return Promise.resolve().then(async function(){
      localStorage.setItem('flashki.transfer','running');
      const bk=await invoke('backup_database',{});
      if(!bk?.ok)throw Error();
      const native=makeNativeRunner(App.db._raw.all,App.db._raw.run);
      const main=(await native.all('PRAGMA database_list')).find(x=>x.name==='main');
      if(!main || main.file!==bk.db_path){stage='SQLite path mismatch';throw Error();}
      stage='legacy snapshot';
      const token=Date.now(),size=131072;
      let offset=0,finish=false;
      for await(const {data,total} of snapshotParts(det)){
        for(let pos=0;pos<data.length;pos+=size){
          const chunk=data.subarray(pos,pos+size);
          finish=offset+chunk.length===total;
          stage=finish?'verify':'copy';
          say(Math.floor(offset*100/total)+'% · '+(App.state.lang==='en'?(finish?'Verifying data':'Copying source'):(finish?'التحقق من البيانات':'نسخ البيانات')));
          await invoke('legacy_chunk',{token,offset,bytes:Array.from(chunk),finish});
          offset+=chunk.length;
        }
      }
      if(!finish)throw Error();
      try{localStorage.setItem('flashki.transfer','complete');}catch(_){}
      return {verified:true,backup:bk};
    }).then(function (report) {
      if (report && report.verified) {
        try { localStorage.setItem(MIG_FLAG_KEY, JSON.stringify({ at: Date.now(), counts: report.tables })); } catch (e) {}
        say(L('legMigDone', '✔ تم الترحيل والتحقق — تحديث المكتبة…', '✔ Migrated and verified — refreshing…'));
        var banner = document.getElementById('legacyMigrateBanner');
        if (banner) banner.remove();
        setTimeout(function () { location.reload(); }, 1200);
      } else {
        say(L('legMigFailed', '✖ تعذر إتمام الترحيل: ' + ((report && report.error) || 'تحقق الأعداد فشل') + ' — لم يُحذف شيء، ويمكن إعادة المحاولة بأمان.',
          '✖ Migration did not complete: ' + ((report && report.error) || 'count verification failed') + ' — nothing was deleted; it is safe to retry.'), true);
      }
    }).catch(function (error) {
      moving=false;
      lock(false);
      const reason=String(error?.message||error||'');
      const [code,table]=reason.split(':');
      const name=TABLE_ORDER.includes(table)?' ('+table+')':'';
      const messages={
        conflict:['توجد سجلات بالمعرّف نفسه بمحتوى مختلف'+name+'. لم تُدمج المكتبتان. يمكنك إبقاء المكتبة الحالية.','Different records share an ID'+name+'. No merge. You can keep your current library.'],
        schema:['بنية جدول قديم غير متوافقة'+name,'Incompatible source table'+name],
        foreign_keys:['تعذّر ربط سجلات تابعة ببياناتها الأصلية.','Missing parent records.'],
        space:['مساحة القرص غير كافية.','Insufficient disk space.'],
        busy:['قاعدة البيانات مشغولة. أغلق أي نافذة أخرى وحاول مجددًا.','Database busy. Close other windows and retry.'],
        invalid:['تعذّر التحقق من ملف البيانات القديم.','Invalid source database.'],
        storage:['تعذرت القراءة أو الكتابة على القرص.','Disk read or write failed.'],
        constraint:['سجل قديم لا يطابق قيود القاعدة.','A record violates the database constraints.'],
        backup:['لم تكتمل النسخة الاحتياطية. تحقق من المساحة والصلاحيات.','Backup failed. Check space and permissions.'],
        'legacy snapshot':['تعذرت قراءة النسخة القديمة.','Cannot read the old snapshot.'],
        'SQLite path mismatch':['اختلف مسار قاعدة البيانات عن مسار النسخة الاحتياطية.','Database path mismatch.'],
        copy:['توقف نسخ البيانات القديمة. تحقق من مساحة التخزين.','Could not copy the source. Check disk space.'],
        verify:['تعذر التحقق من النقل.','Could not verify the transfer.']
      };
      const msg=Object.hasOwn(messages,code)?messages[code]:messages[stage]||messages.verify;
      say(App.state.lang==='en'?'Migration failed · '+msg[1]:'تعذر النقل · '+msg[0],true);
      try{localStorage.setItem('flashki.transfer','failed');}catch(_){}
    });
  }

  App.migrateLegacy = {
    detectLegacyStorage: detectLegacyStorage,
    readLegacyBytes: readLegacyBytes,
    makeLegacyRunner: makeLegacyRunner,
    makeNativeRunner: makeNativeRunner,
    legacyPreview: legacyPreview,
    importLegacyInto: importLegacyInto,
    startupCheck: startupCheck,
    syncSettingsCard: syncSettingsCard,
    activeDetection: activeDetection, keepCurrent: keepCurrent,
    TABLE_ORDER: TABLE_ORDER,
    _flagKey: MIG_FLAG_KEY
  };
})();
