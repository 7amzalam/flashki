#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   اختبارات أداة الترحيل الآمنة (migrate-legacy.js):
     T2.1  الكشف عن اللقطة القديمة بكل أشكالها (base64 / idb / disk / لا شيء)
     T2.2  المعاينة الجافة: أعداد صحيحة بلا أي كتابة في الهدف
     T2.3  استيراد موثق: نسخة احتياطية إلزامية + تطابق أعداد كل جدول + FK سليم
     T2.4  الإعادة الإلزامية (idempotent): استيراد مرتين = صفر صفوف مكررة
     T2.5  فشل النسخة الاحتياطية يلغي الاستيراد كلياً — الهدف يبقى فارغاً
     T2.6  لقطة قديمة بجداول ناقصة → تُتخطى ولا تفشل العملية
     T2.7  مخطط قديم أضيق (بلا rating_uid/parent_id/stories) → تقاطع الأعمدة
     T2.8  دفعات متعددة الصفوف تتجاوز سقف معاملات SQLite (900) بسلام
   يعمل على sql.js المرفق والمخطط الأصلي (schema.sql) — بلا أي محاكاة زائفة.
   رمز الخروج = عدد الفاشلات.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC_ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(SRC_ROOT, 'src');
const SQL_INIT = require(path.join(SRC_DIR, 'vendor', 'sql-wasm.js'));
const SCHEMA_SQL = fs.readFileSync(path.join(SRC_DIR, 'schema.sql'), 'utf8');

let SQLC = null;
async function sqlFactory() {
  if (!SQLC) SQLC = await new Promise(res => SQL_INIT({ locateFile: f => path.join(SRC_DIR, 'vendor', f) }).then(res));
  return SQLC;
}

let failed = 0;
function report(id, name, pass, detail) {
  console.log((pass ? '✅ PASS' : '❌ FAIL') + '  ' + id + ' — ' + name + (detail ? ('\n      ↳ ' + detail) : ''));
  if (!pass) failed++;
}
function section(t) { console.log('\n────────── ' + t + ' ──────────'); }

/* execSchema مصغّر — نفس منطق db.js لتقسيم المخطط (sql.js يرفض الفراغ) */
function execInto(db, sqlText) {
  sqlText.split(/;\s*(?:\n|$)/).map(function (s) {
    return s.split('\n').filter(function (l) {
      const t = l.trim();
      return t && t.indexOf('--') !== 0;
    }).join('\n').trim();
  }).filter(Boolean).forEach(function (st) { db.run(st); });
}
async function newDb() { const d = new (await sqlFactory()).Database(); execInto(d, SCHEMA_SQL); return d; }
/* مخطط «كما تركه الإصدار القديم»: بلا أعمدة/فهارس جديدة ولا جداول لاحقة — تصفية
   الأسطر نفسها (نمط عدّاء التكامل run_integration_tests) لا ALTER */
function oldSchemaStatements(omitTables) {
  const omit = omitTables || [];
  const parts = SCHEMA_SQL.split(/;\s*(?:\n|$)/).map(s => s.split('\n')
    .filter(l => {
      const t = l.trim();
      if (!t || t.startsWith('--')) return false;
      if (t.indexOf('rating_uid') >= 0 || t.indexOf('parent_id') >= 0) return false; /* أعمدة جديدة */
      return true;
    })
    .join('\n').trim() + ';').filter(Boolean)
    .filter(st => !omit.some(o => st.indexOf('CREATE TABLE IF NOT EXISTS ' + o) === 0 || (st.startsWith('CREATE INDEX') && st.includes(' ON ' + o + '('))));
  return parts;
}

/* سياق vm يحمل الكود الفعلي: util.js + db.js + migrate-legacy.js */
function makeCtx(ls) {
  const sandbox = {
    console, setTimeout, clearTimeout, Math, JSON, Promise, Object, Array, String, Number, Boolean, Error, RegExp,
    isNaN, parseInt, parseFloat,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    localStorage: ls, navigator: { language: 'ar' },
    fetch: () => Promise.reject(new Error('no fetch in tests'))
  };
  sandbox.window = {};
  const ctx = vm.createContext(sandbox);
  for (const f of ['js/util.js', 'js/db.js', 'js/migrate-legacy.js']) {
    vm.runInContext(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'), ctx, { filename: f });
  }
  const App = sandbox.window.App;
  return { sandbox, ctx, App, ls };
}

/* بانية لقطة قديمة حديثة المخطط — صفوف بنفس شكل تخزين الإصدارات القديمة */
async function seedLegacy(nCards) {
  const db = await newDb();
  const decks = [];
  for (let i = 1; i <= 3; i++) {
    db.run("INSERT INTO decks (id,name,description,icon,color,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ['dk' + i, 'قسم ' + i, '', '📚', '#8b5cf6', i, 1700000000000 + i, 1700000000000 + i]);
    decks.push('dk' + i);
  }
  for (let i = 1; i <= nCards; i++) {
    const dk = decks[i % 3];
    db.run(`INSERT INTO cards (id,deck_id,front,back,hint,tags,lang,cefr,example,example_translation,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ['c' + i, dk, 'Wort ' + i, 'كلمة ' + i, '', '[]', 'de', 'A1', '', '', 2.5, 0, 0, 0, 'new', 1700000000000 + i, 1700000000000 + i, 1700000000000 + i]);
    db.run(`INSERT INTO meanings (id,deck_id,language,lemma,original_form,translation,tags,examples,media,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['m_c' + i, dk, 'de', 'Wort ' + i, 'Wort ' + i, 'كلمة ' + i, '[]', '[]', '{}', 1700000000000 + i, 1700000000000 + i]);
    db.run(`INSERT INTO questions (id,meaning_id,deck_id,skill,direction,prompt_lang,answer_lang,ambiguous,hint,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ['c' + i, 'm_c' + i, dk, 'comprehension', 't2n', 'de', 'ar', 0, '', 2.5, 0, 0, 0, 'new', 1700000000000 + i, 1700000000000 + i, 1700000000000 + i]);
  }
  for (let i = 1; i <= Math.min(7, nCards); i++) {
    db.run('INSERT INTO reviews (card_id,deck_id,rating,reviewed_at,reviewed_local_date,duration_ms,session_id) VALUES (?,?,?,?,?,?,?)',
      ['c' + i, 'dk' + (i % 3 + 1), 3, 1700001000000 + i, '2026-01-0' + i, 4200, null]);
  }
  db.run("INSERT INTO stories (id,title,content,fmt,created_at,updated_at,meta,source) VALUES (?,?,?,?,?,?,?,?)",
    ['st1', 'قصة', 'نص', 'md', 1, 1, '{}', 'import']);
  db.run("INSERT INTO settings (key,value) VALUES ('user_profile','{\"name\":\"أحمد\"}')");
  return db;
}

function b64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return Buffer.from(bin, 'binary').toString('base64');
}
function count(db, t) { return db.exec('SELECT COUNT(*) FROM ' + t)[0].values[0][0]; }
function wrapNative(db) {
  return {
    all: (sql, p) => { const st = db.prepare(sql); try { if (p && p.length) st.bind(p); const rows = []; while (st.step()) rows.push(st.getAsObject()); return rows; } finally { st.free(); } },
    run: (sql, p) => db.run(sql, p || [])
  };
}

async function main() {
  /* ═════════ T2.1 الكشف ═════════ */
  section('T2.1 — الكشف عن اللقطة القديمة بكل أشكالها');
  const legacyDbFull = await seedLegacy(8);
  const cases = [
    ['base64', b64(legacyDbFull.export())],
    ['idb', 'idb:flashki-snapshots:1'],
    ['disk', 'disk:v1:abc123']
  ];
  for (const c of cases) {
    const ls = { getItem: k => (k === 'flashki_sql_db_v2' ? c[1] : null), setItem() {}, removeItem() {} };
    const { App } = makeCtx(ls);
    const d = App.migrateLegacy.detectLegacyStorage(ls);
    report('T2.1.' + c[0], 'كشف مصدر ' + c[0], !!(d && d.found && d.source === c[0]), JSON.stringify(d));
  }
  {
    const empty = { getItem: () => null, setItem() {}, removeItem() {} };
    const { App } = makeCtx(empty);
    report('T2.1.none', 'بلا لقطة → لا كشف', App.migrateLegacy.detectLegacyStorage(empty) === null, '');
    const short = { getItem: k => (k === 'flashki_sql_db_v2' ? 'short' : null), setItem() {}, removeItem() {} };
    report('T2.1.short', 'قيمة قصيرة (<100) لا تُعد لقطة', App.migrateLegacy.detectLegacyStorage(short) === null, '');
  }

  /* ═════════ T2.2 المعاينة الجافة ═════════ */
  section('T2.2 — المعاينة الجافة بلا أي كتابة');
  {
    const legacyDb = await seedLegacy(12);
    const { App } = makeCtx({ getItem: () => null, setItem() {}, removeItem() {} });
    const legacy = App.migrateLegacy.makeLegacyRunner(legacyDb);
    const prev = App.migrateLegacy.legacyPreview(legacy);
    report('T2.2.counts', 'أعداد المعاينة مطابقة',
      prev.tables.cards === 12 && prev.tables.decks === 3 && prev.tables.reviews === 7 &&
      prev.tables.meanings === 12 && prev.tables.questions === 12 && prev.tables.stories === 1,
      JSON.stringify(prev.tables));
    const target = await newDb();
    report('T2.2.dry', 'المعاينة لا تكتب في الهدف', count(target, 'cards') === 0 && count(target, 'reviews') === 0, 'cards=' + count(target, 'cards'));
    legacyDb.close(); target.close();
  }

  /* ═════════ T2.3 + T2.8 + T2.4 الاستيراد الموثق والإعادة الإلزامية ═════════ */
  section('T2.3/T2.8/T2.4 — استيراد موثق، دفعات فوق 900 معامل، ثم إعادة بلا تكرار');
  {
    const { App } = makeCtx({ getItem: () => null, setItem() {}, removeItem() {} });
    const legacyDb = await seedLegacy(40); /* 40 × 25 عموداً > 900 معامل → تفعّل الدفعات */
    const legacy = App.migrateLegacy.makeLegacyRunner(legacyDb);
    const nativeDb = await newDb();
    const w = wrapNative(nativeDb);
    const native = App.migrateLegacy.makeNativeRunner(w.all, w.run);
    let backups = 0;
    const rep = await App.migrateLegacy.importLegacyInto(legacy, native, {
      backupFn: () => { backups++; return Promise.resolve({ ok: true, path: '/tmp/fake-vacuum.db' }); }
    });
    const countsOk = count(nativeDb, 'cards') === 40 && count(nativeDb, 'reviews') === 7 &&
      count(nativeDb, 'decks') === 3 && count(nativeDb, 'questions') === 40 && count(nativeDb, 'meanings') === 40 &&
      count(nativeDb, 'stories') === 1 && count(nativeDb, 'settings') === 1;
    report('T2.3.import', 'الاستيراد ينقل كل الجداول بأعداد مطابقة', countsOk && rep.verified === true, JSON.stringify(rep.tables));
    report('T2.3.backup', 'النسخة الاحتياطية اتخذت مرة قبل البدء', backups === 1 && rep.backup && rep.backup.ok === true, 'path=' + (rep.backup && rep.backup.path));
    report('T2.3.fk', 'foreign_key_check سليم بعد الاستيراد', rep.fkViolations === 0, '');
    report('T2.8.batches', 'دفعات > 900 معامل عبرت بسلام (40 بطاقة × 25 عموداً)', count(nativeDb, 'cards') === 40, '');

    const rep2 = await App.migrateLegacy.importLegacyInto(legacy, native, {
      backupFn: () => Promise.resolve({ ok: true, path: '/tmp/fake-vacuum-2.db' })
    });
    const newInserted = Object.keys(rep2.tables).every(t => {
      const r = rep2.tables[t];
      return r.skipped || r.insertedNew === 0;
    });
    report('T2.4.idempotent', 'الاستيراد مرتين → صفر صفوف جديدة',
      count(nativeDb, 'cards') === 40 && count(nativeDb, 'reviews') === 7 && count(nativeDb, 'settings') === 1 && newInserted && rep2.verified === true,
      'cards=' + count(nativeDb, 'cards') + ' reviews=' + count(nativeDb, 'reviews'));
    legacyDb.close(); nativeDb.close();
  }

  /* ═════════ T2.5 فشل النسخة الاحتياطية يلغي كل شيء ═════════ */
  section('T2.5 — فشل النسخة الاحتياطية يلغي الاستيراد');
  {
    const { App } = makeCtx({ getItem: () => null, setItem() {}, removeItem() {} });
    const legacyDb = await seedLegacy(5);
    const legacy = App.migrateLegacy.makeLegacyRunner(legacyDb);
    const nativeDb = await newDb();
    const w = wrapNative(nativeDb);
    const native = App.migrateLegacy.makeNativeRunner(w.all, w.run);
    const rep = await App.migrateLegacy.importLegacyInto(legacy, native, { backupFn: () => Promise.resolve({ ok: false, error: 'disk full' }) });
    report('T2.5.abort', 'الفشل يلغي الاستيراد ويبلّغ السبب', rep.ran === false && rep.error && rep.error.indexOf('disk full') >= 0, rep.error);
    report('T2.5.untouched', 'الهدف بقي فارغاً تماماً', count(nativeDb, 'cards') === 0 && count(nativeDb, 'decks') === 0, 'cards=' + count(nativeDb, 'cards'));
    let r2err = null;
    try { await App.migrateLegacy.importLegacyInto(legacy, native, {}); } catch (e) { r2err = e; }
    report('T2.5.required', 'استدعاء بلا backupFn → رفض صريح قبل أي كتابة', !!r2err && count(nativeDb, 'cards') === 0, r2err && r2err.message);
    legacyDb.close(); nativeDb.close();
  }

  /* ═════════ T2.6 جداول قديمة ناقصة + T2.7 مخطط قديم أضيق ═════════ */
  section('T2.6/T2.7 — جداول ناقصة ومخطط أضيق');
  {
    const { App } = makeCtx({ getItem: () => null, setItem() {}, removeItem() {} });
    const legacyDb = new (await sqlFactory()).Database();
    execInto(legacyDb, oldSchemaStatements(['stories', 'audio_cache']).join('\n'));
    for (let i = 1; i <= 4; i++) {
      legacyDb.run("INSERT INTO decks (id,name,position,created_at,updated_at) VALUES (?,?,?,?,?)", ['dk' + i, 'D' + i, i, 1, 1]);
      legacyDb.run("INSERT INTO cards (id,deck_id,front,back,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        ['c' + i, 'dk' + i, 'W' + i, 'ك' + i, 2.5, 0, 0, 0, 'new', 1, 1, 1]);
      legacyDb.run("INSERT INTO reviews (card_id,deck_id,rating,reviewed_at,reviewed_local_date,duration_ms,session_id) VALUES (?,?,?,?,?,?,?)",
        ['c' + i, 'dk' + i, 3, 1, '2026-01-01', 100, null]);
    }
    const legacy = App.migrateLegacy.makeLegacyRunner(legacyDb);
    const nativeDb = await newDb();
    const w = wrapNative(nativeDb);
    const native = App.migrateLegacy.makeNativeRunner(w.all, w.run);
    const rep = await App.migrateLegacy.importLegacyInto(legacy, native, { backupFn: () => Promise.resolve({ ok: true }) });
    report('T2.6.missing', 'الجداول الناقصة تُتخطى بلا فشل',
      rep.tables.stories && rep.tables.stories.skipped === 'legacy-missing' && rep.tables.audio_cache.skipped === 'legacy-missing' && rep.verified === true,
      JSON.stringify(rep.tables.stories || {}));
    report('T2.7.subset', 'تقاطع الأعمدة ينقل المخطط الأضيق', count(nativeDb, 'cards') === 4 && count(nativeDb, 'reviews') === 4 && rep.verified === true, 'cards=' + count(nativeDb, 'cards'));
    const uidNull = nativeDb.exec("SELECT COUNT(*) FROM reviews WHERE rating_uid IS NULL")[0].values[0][0];
    report('T2.7.uid', 'rating_uid يبقى NULL في الهدف (عمود جديد)', uidNull === 4, '');
    nativeDb.run("INSERT INTO reviews (card_id,deck_id,rating,reviewed_at,reviewed_local_date,duration_ms) VALUES ('c1','dk1',3,2,'2026-01-02',1)");
    const maxId = nativeDb.exec('SELECT MAX(id) FROM reviews')[0].values[0][0];
    report('T2.7.seq', 'المعرّفات الجديدة لا تصطدم بالمستوردة', maxId === 5, 'max(id)=' + maxId);
    legacyDb.close(); nativeDb.close();
  }

  legacyDbFull.close();
  console.log('\n════════ الخلاصة: ' + (failed ? 'فشل ' + failed : 'نجحت كل الاختبارات') + ' ════════');
  process.exit(failed);
}

main().catch(e => { console.error('❌ FAIL  runner-crash\n      ↳ ' + (e.stack || e)); process.exit(1); });
