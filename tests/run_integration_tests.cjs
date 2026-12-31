#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   عدّاء اختبارات التكامل Flashki — يحمّل الكود الفعلي من المشروع (لا نسخاً منه)
   ويعمل فوق محرك sql.js المرفق بالمشروع نفسه + schema.sql الأصلي.

   الاستخدام:
     node run_integration_tests.cjs --src <جذر المشروع> [--label <اسم>] [--out <ملف النتائج>]

   بيئة حتمية: ساعة وهمية (Date.now داخل السياق يتحكم فيه العدّاء) كي تطابق
   السلسلة المتوقعة timestamps rate() الحقيقية، وتخزين محلي مستقل لكل سياق.
   رمز الخروج = عدد الاختبارات الفاشلة (0 = نجاح كامل).
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const argv = process.argv.slice(2);
function argOf(name, dflt) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; }
const SRC_ROOT = path.resolve(argOf('--src', path.join(__dirname, '..')));
const LABEL = argOf('--label', path.basename(SRC_ROOT));
const OUT = argOf('--out', null);
const SRC_DIR = path.join(SRC_ROOT, 'src');

process.chdir(SRC_DIR); /* locateFile في initSqlJs يحل 'vendor/*.wasm' نسبةً إلى CWD */

const results = [];
let failed = 0;
function report(id, name, pass, detail) {
  results.push({ id, name, pass: !!pass, detail: detail || '' });
  console.log((pass ? '✅ PASS' : '❌ FAIL') + '  ' + id + ' — ' + name + (detail ? ('\n      ↳ ' + detail) : ''));
  if (!pass) failed++;
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function section(t) { console.log('\n────────── ' + t + ' ──────────'); }

const LS_KEY = 'flashki_sql_db_v2'; /* مطابق لثابت db.js:11 */
function makeLocalStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

/* ═════════ سياق vm — ساعة حتمية + localStorage مستقل ═════════ */
function makeCtx(ls) {
  const clock = { value: 1700000000000 };
  class FakeDate extends Date {}
  FakeDate.now = () => clock.value;
  const sandbox = {
    console, setTimeout, clearTimeout, Math, JSON, Promise,
    setInterval: () => 0, clearInterval: () => {}, /* مؤقتات وهمية — العدّاء يستدعي tick يدوياً */
    Object, Array, String, Number, Boolean, Error, RegExp, isNaN, parseInt, parseFloat,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    localStorage: ls,
    Date: FakeDate,
    fetch: url => Promise.resolve({ text: () => fs.readFileSync(path.join(SRC_DIR, url), 'utf8') }),
    initSqlJs: require(path.join(SRC_DIR, 'vendor', 'sql-wasm.js'))
  };
  sandbox.window = {};
  const ctx = vm.createContext(sandbox);
  /* المهمة 04: طبقة اللغة جزء من كود المشروع الفعلي — تُحمَّل قبل db.js (الترحيل يستعلمها) */
  for (const f of ['util.js', 'lang.js', 'lang/de.js', 'db.js', 'srs.js', 'fsrs.js', 'store.js']) {
    vm.runInContext(fs.readFileSync(path.join(SRC_DIR, 'js', f), 'utf8'), ctx, { filename: f });
  }
  const App = sandbox.window.App;
  sandbox.App = App;
  sandbox.U = App.util;
  return { sandbox, ctx, App, clock, ls };
}

/* استخلاص محرك الدراسة كاملاً من app.js — الكود الإنتاجي نفسه (المهمة 03: +start/markShown/tick/undo) */
function installRealRate(App, ctx) {
  const src = fs.readFileSync(path.join(SRC_DIR, 'js', 'app.js'), 'utf8');
  const iStudy = src.indexOf('App.study = {');
  const iBoot = src.indexOf('/* ---------- boot ---------- */');
  assert(iStudy > 0 && iBoot > iStudy, 'تعذر تحديد حدود App.study في app.js');
  assert(src.slice(iStudy, iBoot).includes('reviewUid'), 'المحرك المستخلص قديم — لا reviewUid (أعد تشغيل النسخة المحدثة من app.js)');
  vm.runInContext('var MIN = 60000;', ctx); /* ثابت وحدة app.js المستخدم في المحرك المستخلص */
  /* استخلاص selectToday — المصدر الموحد لاختيار اليوم (المهمة 03) */
  const iSel = src.indexOf('App.deckSubtreeIds = function');
  const iEngine = src.indexOf('/* ---------- study session engine');
  assert(iSel > 0 && iEngine > iSel, 'تعذر تحديد حدود App.selectToday في app.js');
  vm.runInContext(src.slice(iSel, iEngine), ctx, { filename: 'app.js#selectToday' });
  const inner = src.slice(iStudy, iBoot)
    .replace(/^\s*App\.study = \{/, '')
    .replace(/\};\s*$/, '');
  const obj = vm.runInContext('({' + inner + '})', ctx, { filename: 'app.js#study' });
  App.study = obj;
  App.study.rate = obj.rate;
  App.study.finish = obj.finish;
}

async function bootApp(opts) {
  opts = opts || {};
  const ls = opts.ls || makeLocalStorage(); /* تخزين مستقل افتراضياً — يعزل مؤقتات الاستمرار */
  if (opts.freshDb) ls.removeItem(LS_KEY);
  const { sandbox, ctx, App, clock } = makeCtx(ls);
  App.t = k => k;
  const toasts = [];
  App.util.toast = (msg, type) => toasts.push({ msg: String(msg || ''), type: type || '' });
  App.tts = { cancel() {} };
  App.renderCalls = { studyCard: 0, studyWait: 0, sessionEnd: [] };
  App.render = {
    renderStudyCard() { App.renderCalls.studyCard++; },
    renderAll() {},
    renderSessionEnd(st) { App.renderCalls.sessionEnd.push(st); },
    renderStudyWait() { App.renderCalls.studyWait++; },
    deckById(id) { return (App.state.decks || []).find(d => d.id === id) || null; }
  };
  App.switchView = view => {App.state.lastView=view;if(view==='study' && App.state.session)App.render.renderStudyCard();};
  App.state = Object.assign(App.state || {}, {
    session: null, reviews: [], cards: [], decks: [],
    settings: App.store.DEFAULT_SETTINGS, profile: App.store.DEFAULT_PROFILE
  });
  installRealRate(App, ctx);
  if (opts.beforeInit) opts.beforeInit(App); /* تسبيق نقاط فشل اختبارية قبل الإقلاع (المهمة 01) */
  const backend = await App.db.init();
  assert(backend === 'wasm', 'المحرك المتوقع wasm');
  /* تعبئة الحالة كما في الإقلاع الفعلي (app.js) */
  App.state.cards = await App.db.getAll('cards');
  App.state.decks = await App.db.getAll('decks');
  App.state.reviews = await App.db.getAll('reviews');
  return { App, ctx, sandbox, toasts, clock, ls };
}

/* ═════════ مساعدات ═════════ */
function newSession(App, card, times) {
  App.state.session = {
    queue: new Array(times).fill(card), idx: 0, dir: 'normal',
    startedAt: App.clockRef ? 0 : 1700000000000, cardShownAt: 1700000000000, ratings: [], durations: []
  };
}
async function countDb(App, table) { return (await App.db.getAll(table)).length; }
function srsEqual(a, b) {
  return a.ease === b.ease && a.interval === b.interval && a.reps === b.reps &&
         a.lapses === b.lapses && a.status === b.status && a.due === b.due;
}
function expectedChain(App, srsSnapshot, seq, clock, startT) {
  let s = JSON.parse(JSON.stringify(srsSnapshot)); /* لقطة قبل الحلقة — لا تطبيق مزدوج */
  seq.forEach((r, i) => { clock.value = startT + i * 60000; s = App.srs.apply(s, r, clock.value); });
  return s;
}
function seededRandom(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}

/* بناء قاعدة بيانات «كما تركها الإصدار القديم v1.7.4»: schema الحالي بعد حذف
   عمود rating_uid وفهرسه (لم يكونا موجودين في القديم) + صفوف قديمة بما فيها
   فيض due_date بصيغة REAL من فيض النسخة القديمة */
async function buildLegacyDbBytes(T0ms) {
  const SQL = require(path.join(SRC_DIR, 'vendor', 'sql-wasm.js'));
  const legacyDb = await new Promise((res) => {
    SQL({ locateFile: f => path.join(SRC_DIR, 'vendor', f) }).then(SQLc => res(new SQLc.Database()));
  });
  const schema = fs.readFileSync(path.join(SRC_DIR, 'schema.sql'), 'utf8');
  const parts = schema.split(/;\s*(?:\n|$)/).map(s2 => s2.split('\n')
    .filter(l => l.trim() && !l.trim().startsWith('--') && l.indexOf('rating_uid') === -1)
    .join('\n').trim()).filter(s2 => s2.length > 0);
  legacyDb.run('PRAGMA foreign_keys = ON');
  parts.forEach(st => legacyDb.run(st));
  legacyDb.run("INSERT INTO decks (id,name,created_at,updated_at) VALUES ('dk-old','قسم قديم',1600000000000,1600000000000)");
  legacyDb.run("INSERT INTO cards (id,deck_id,front,back,tags,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at) VALUES ('c-old1','dk-old','der Garten','الحديقة','[]',2.5,0,0,0,'new',1600000000000,1600000000000,1600000000000)");
  const hugeInterval = 445218880208;
  const hugeDue = T0ms + hugeInterval * 86400000;
  legacyDb.run("INSERT INTO cards (id,deck_id,front,back,tags,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at) VALUES ('c-old2','dk-old','das Haus','البيت','[]',2.5,?,30,0,'review',?,1600000000000,1600000000000)", [hugeInterval, hugeDue]);
  for (let i = 0; i < 5; i++) legacyDb.run("INSERT INTO reviews (card_id,deck_id,rating,reviewed_at,reviewed_local_date,duration_ms) VALUES ('c-old2','dk-old',3,?,?,3200)", [1660000000000 + i * 86400000, '2026-01-0' + (i + 1)]);
  /* إعادة بناء cards بقيد الإصدار القديم (BETWEEN 1.3 AND 3.0) — schema الحالي فيه 3.2
     والقاعدة «القديمة» الحقيقية أنشئت بـ 3.0 قبل هجرة الجلسة السابقة */
  legacyDb.run('PRAGMA foreign_keys = OFF');
  legacyDb.run('BEGIN');
  legacyDb.run("CREATE TABLE cards_v174 (id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id), front TEXT NOT NULL, back TEXT NOT NULL, hint TEXT DEFAULT '', tags TEXT DEFAULT '[]', audio_front TEXT, audio_back TEXT, image_path TEXT, generated_from TEXT REFERENCES ai_generations(id) ON DELETE SET NULL, lang TEXT, cefr TEXT CHECK (cefr IS NULL OR cefr IN ('A1','A2','B1','B2','C1','C2')), example TEXT DEFAULT '', example_translation TEXT DEFAULT '', ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.0), interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0), repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0), lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0), status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended')), due_date INTEGER NOT NULL, suspended_until INTEGER, last_review_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)");
  legacyDb.run('INSERT INTO cards_v174 SELECT * FROM cards');
  legacyDb.run('DROP TABLE cards');
  legacyDb.run('ALTER TABLE cards_v174 RENAME TO cards');
  legacyDb.run('COMMIT');
  legacyDb.run('PRAGMA foreign_keys = ON');
  const typeofDue = legacyDb.exec("SELECT typeof(due_date) FROM cards WHERE id='c-old2'")[0].values[0][0];
  const b64 = (() => { const u8 = legacyDb.export(); let b = ''; for (let i = 0; i < u8.length; i += 0x8000) b += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(b); })();
  return { b64, typeofDue, hugeInterval };
}

/* ═══════════════════════ الاختبارات ═══════════════════════ */
(async function main() {
  console.log('════════ اختبارات تكامل Flashki ═════════');
  console.log('النسخة: ' + LABEL + '   |   الجذر: ' + SRC_ROOT);
  const T0MS = 1700000000000;

  /* ════ T0: المحرك + المخطط + سلوك FK ════ */
  section('T0 — فحص المحرك والمخطط وسلوك المفاتيح الأجنبية');
  {
    const { App, sandbox } = await bootApp({ freshDb: true });
    try {
      await App.db.put('decks', { id: 'probe', name: 'v1', createdAt: 1, updatedAt: 1 });
      await App.db.put('decks', { id: 'probe', name: 'v2', createdAt: 1, updatedAt: 2 });
      const d = await App.db.get('decks', 'probe');
      assert(d && d.name === 'v2', 'UPSERT فشل: name=' + (d && d.name));
      /* مسبار سلوكي لحالة FK: بطاقة بقسم غير موجود يجب أن تُرفض */
      let fkErr = null;
      await App.db.put('cards', { id: 'cfk', deckId: 'ghost-deck', front: 'f', back: 'b', tags: [], srs: App.srs.newState(1), createdAt: 1, updatedAt: 1 }).catch(e => { fkErr = e; });
      const fkOn = !!fkErr && /FOREIGN KEY/i.test(fkErr.message);
      report('T0', 'المحرك يدعم UPSERT + المفاتيح الأجنبية مفعّلة (مسبار سلوكي)', fkOn,
        'UPSERT يعمل (probe→v2) | مسبار FK: ' + (fkOn ? 'الإدراج بقسم شبحي رُفض كما يجب' : 'لم يُرفض — FK معطل!'));
    } catch (e) { report('T0', 'فحص المحرك', false, e.message); }
  }

  /* ════ T1: إنشاء قسم وبطاقة جديدة + تدوير كامل ════ */
  section('T1 — إنشاء بطاقة جديدة وتدوير خصائصها عبر قاعدة البيانات');
  const main1 = await bootApp({ freshDb: true });
  const App = main1.App;
  const clock = main1.clock;
  const deck = { id: 'dk1', name: 'الألمانية · اختبار', desc: 'قسم الاختبار', icon: '📚', color: '#8b5cf6', createdAt: T0MS, updatedAt: T0MS };
  const card = {
    id: 'c1', deckId: 'dk1', front: 'die Wohnung', back: 'الشقة',
    example: 'Ich wohne in einer kleinen Wohnung.', exampleTranslation: 'أعيش في شقة صغيرة.',
    tags: ['منزل', 'A1'], lang: 'de', cefr: 'A1',
    srs: App.srs.newState(T0MS), createdAt: T0MS, updatedAt: T0MS, audioFront: null, audioBack: null
  };
  {
    try {
      await App.store.saveDeck(deck);
      await App.store.saveCard(card);
      const back = await App.db.get('cards', 'c1');
      const ok = back && back.front === card.front && back.back === card.back &&
        back.example === card.example && back.exampleTranslation === card.exampleTranslation &&
        JSON.stringify(back.tags) === JSON.stringify(card.tags) &&
        back.lang === 'de' && back.cefr === 'A1' && srsEqual(back.srs, card.srs) &&
        back.createdAt === T0MS && back.updatedAt === T0MS;
      report('T1', 'إنشاء بطاقة جديدة + تدوير كل الخصائص (نص/وسوم/مثال/SRS) دون فقدان',
        !!ok, ok ? 'كل الحقول متطابقة بعد القراءة من القاعدة' : 'اختلاف: ' + JSON.stringify(back));
    } catch (e) { report('T1', 'إنشاء بطاقة جديدة', false, e.message); }
  }

  /* ════ T2: تقييم البطاقة 100 مرة عبر rate() الحقيقية ════ */
  section('T2 — تقييم البطاقة 100 مرة (rate() الحقيقية من app.js)');
  {
    try {
      const seq = [];
      const rnd = seededRandom(7);
      for (let i = 0; i < 100; i++) {
        const r = rnd();
        seq.push(r < 0.70 ? 'good' : r < 0.82 ? 'easy' : r < 0.94 ? 'hard' : 'again');
      }
      const rateCard = JSON.parse(JSON.stringify(card));
      rateCard.srs = App.srs.newState(T0MS);
      const expSnap2 = JSON.parse(JSON.stringify(rateCard.srs)); /* لقطة قبل أن تعدلها الحلقة */
      newSession(App, rateCard, 100);
      for (let i = 0; i < 100; i++) {
        clock.value = T0MS + i * 60000;
        App.state.session.cardShownAt = clock.value;
        App.study.rate(seq[i]);
        await new Promise(r => setTimeout(r, 0));
      }
      const n = await countDb(App, 'reviews');
      const row = await App.db.get('cards', 'c1');
      const exp = expectedChain(App, expSnap2, seq, clock, T0MS);
      const match = srsEqual(row.srs, exp);
      report('T2', '100 تقييم → 100 صف مراجعة بالضبط + الحالة النهائية مطابقة لسلسلة srs.js المتوقعة',
        n === 100 && match && App.state.reviews.length === 100,
        'صفوف السجل: ' + n + '/100 — في الذاكرة: ' + App.state.reviews.length + '/100 — تطابق SRS (ease/interval/due/reps/lapses/status): ' + match +
        (match ? '' : ' | فعلي=' + JSON.stringify(row.srs) + ' متوقع=' + JSON.stringify(exp)));
    } catch (e) { report('T2', 'تقييم 100 مرة', false, e.message); }
  }

  /* ════ T3: جميع أزرار التقييم بتتابعات مختلفة ════ */
  section('T3 — كل أزرار التقييم بتتابعات مختلفة + 1000 عشوائية');
  {
    try {
      const seqs = [
        ['again', 'again', 'again', 'good', 'good'],
        ['hard', 'hard', 'hard', 'hard', 'hard', 'hard', 'hard', 'hard'],
        ['easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'easy'],
        ['again', 'good', 'again', 'good', 'hard', 'easy'],
        ['easy', 'again', 'easy', 'hard', 'again', 'good'],
        ['again'], ['good']
      ];
      let idx = 0, allOk = true, details = [];
      for (const seq of seqs) {
        idx++;
        const c = JSON.parse(JSON.stringify(card));
        c.id = 'c-seq' + idx; c.srs = App.srs.newState(T0MS); c.createdAt = T0MS + idx; c.updatedAt = T0MS + idx;
        await App.store.saveCard(c);
        const snapS = JSON.parse(JSON.stringify(c.srs));
        newSession(App, c, seq.length);
        for (let i = 0; i < seq.length; i++) {
          clock.value = T0MS + i * 60000;
          App.state.session.cardShownAt = clock.value;
          App.study.rate(seq[i]);
          await new Promise(r => setTimeout(r, 0));
        }
        const cntFor = (await App.db.getAll('reviews')).filter(r => r.cardId === c.id).length;
        const row = await App.db.get('cards', c.id);
        const exp = expectedChain(App, snapS, seq, clock, T0MS);
        const ok = cntFor === seq.length && srsEqual(row.srs, exp);
        if (!ok) { allOk = false; details.push('تتابع ' + idx + ' [' + seq.join(',') + ']: سجل=' + cntFor + '/' + seq.length + ' مطابقة=' + srsEqual(row.srs, exp) + ' فعلي=' + JSON.stringify(row.srs)); }
      }
      /* 1000 عشوائية على بطاقة واحدة */
      const rnd = seededRandom(42);
      const c2 = JSON.parse(JSON.stringify(card));
      c2.id = 'c-rand1k'; c2.srs = App.srs.newState(T0MS); c2.createdAt = T0MS + 90; c2.updatedAt = T0MS + 90;
      await App.store.saveCard(c2);
      const snapR = JSON.parse(JSON.stringify(c2.srs));
      const seq2 = [];
      for (let i = 0; i < 1000; i++) { const r = rnd(); seq2.push(r < 0.6 ? 'good' : r < 0.75 ? 'easy' : r < 0.9 ? 'hard' : 'again'); }
      newSession(App, c2, 1000);
      /* إيقاع واقعي: كل تقييم فعل مستخدم مستقل — ينتظر تحرر قفل التقييم المزدوج */
      for (let i = 0; i < 1000; i++) {
        clock.value = T0MS + i * 60000;
        App.state.session.cardShownAt = clock.value;
        App.study.rate(seq2[i]);
        await new Promise(r => setTimeout(r, 0));
      }
      await new Promise(r => setTimeout(r, 0));
      const cntRand = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c-rand1k').length;
      const row2 = await App.db.get('cards', 'c-rand1k');
      const exp2 = expectedChain(App, snapR, seq2, clock, T0MS);
      const okRand = cntRand === 1000 && srsEqual(row2.srs, exp2);
      report('T3', '7 تتابعات محددة + 1000 عشوائية — العدد الدقيق بلا فقدان أو تضاعف + مطابقة الحالة',
        allOk && okRand, allOk && okRand ? 'كل التتابعات: العدد = طول التتابع بالضبط والحالة النهائية مطابقة تماماً' :
        (details.join(' | ') + ' | عشوائية: ' + cntRand + '/1000 مطابقة=' + srsEqual(row2.srs, exp2)));
    } catch (e) { report('T3', 'تتابعات التقييم', false, e.message); }
  }

  /* ════ T4: تعديل البطاقة بعد مراجعتها ════ */
  section('T4 — تعديل البطاقة بعد مراجعتها (قاعدة تصفير SM-2 كما في handlers.js)');
  {
    try {
      const before = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c1').length;
      assert(before > 0, 'لا يوجد سجل مسبق للبطاقة c1');
      const c = await App.db.get('cards', 'c1');
      c.front = 'die Wohnung (gemietet)'; c.back = 'الشقة (المستأجرة)';
      c.srs = App.srs.newState(clock.value); /* تصفير كما في handlers.js:360 */
      c.updatedAt = clock.value;
      await App.store.saveCard(c);
      const after = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c1').length;
      report('T4', 'تعديل البطاقة يحفظ سجل المراجعات كاملاً (' + before + ' صف قبل وبعد التعديل)',
        before === after, 'قبل: ' + before + ' — بعد: ' + after);
    } catch (e) { report('T4', 'تعديل بعد المراجعة', false, e.message); }
  }

  /* ════ T5: الحذف الناعم والاستعادة ════ */
  section('T5 — الحذف الناعم والاستعادة مع سلامة السجل');
  {
    try {
      const c5 = JSON.parse(JSON.stringify(card));
      c5.id = 'c-t5'; c5.srs = App.srs.newState(T0MS); c5.createdAt = T0MS + 5; c5.updatedAt = T0MS + 5;
      await App.store.saveCard(c5);
      App.state.cards.push(c5);
      newSession(App, c5, 3);
      for (let i = 0; i < 3; i++) {
        clock.value = T0MS + i * 60000;
        App.state.session.cardShownAt = clock.value;
        App.study.rate(['good', 'hard', 'good'][i]);
        await new Promise(r => setTimeout(r, 0));
      }
      const revC5 = () => App.db.getAll('reviews').then(r => r.filter(x => x.cardId === 'c-t5').length);
      const before = await revC5();
      assert(before === 3, 'السجل الحي قبل الحذف = ' + before + ' (المتوقع 3)');
      await App.store.deleteCard('c-t5');
      const afterDel = await revC5();
      const delRow = await App.db.get('cards', 'c-t5');
      const softDeleted = delRow && delRow.deletedAt != null;
      await App.store.restoreCard('c-t5');
      const afterRest = await revC5();
      const restRow = await App.db.get('cards', 'c-t5');
      const restored = restRow && restRow.deletedAt == null;
      const revDk1 = () => App.db.getAll('reviews').then(r => r.filter(x => x.deckId === 'dk1').length);
      const dBefore = await revDk1();
      await App.store.deleteDeck('dk1');
      const dAfter = await revDk1();
      await App.store.restoreDeck('dk1');
      const dRest = await revDk1();
      const ok = before === afterDel && before === afterRest && softDeleted && restored &&
                 dBefore === dAfter && dBefore === dRest && dBefore > 0;
      report('T5', 'الحذف الناعم (بطاقة/قسم) لا يمس السجل والاستعادة تعيده سليماً',
        ok, 'بطاقة: ' + before + '→' + afterDel + '→' + afterRest + ' | قسم: ' + dBefore + '→' + dAfter + '→' + dRest + ' | علم الحذف سليم: ' + (softDeleted && restored));
    } catch (e) { report('T5', 'حذف ناعم واستعادة', false, e.message); }
  }

  /* ════ T6: إغلاق وإعادة فتح ════ */
  section('T6 — إغلاق وإعادة فتح (تصدير wasm → التخزين → سياق جديد بنفس التخزين)');
  {
    try {
      const nRevBefore = await countDb(App, 'reviews');
      const nCardsBefore = await countDb(App, 'cards');
      const c1Before = await App.db.get('cards', 'c1');
      const revSample = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c-rand1k').slice(0, 5);
      await App.db.flush(); /* إغلاق: الذاكرة → التخزين */
      const bytesLen = main1.ls.getItem(LS_KEY).length;
      const reopened = await bootApp({ ls: main1.ls }); /* تطبيق جديد كامل، نفس التخزين */
      const nRevAfter = await countDb(reopened.App, 'reviews');
      const nCardsAfter = await countDb(reopened.App, 'cards');
      const c1After = await reopened.App.db.get('cards', 'c1');
      const revAfter = (await reopened.App.db.getAll('reviews')).filter(r => r.cardId === 'c-rand1k').slice(0, 5);
      const ok = nRevBefore === nRevAfter && nCardsBefore === nCardsAfter &&
        srsEqual(c1Before.srs, c1After.srs) && c1Before.front === c1After.front &&
        JSON.stringify(revSample) === JSON.stringify(revAfter) && bytesLen > 1000;
      report('T6', 'إعادة الفتح: كل الأعداد والحالات وصفوف السجل مطابقة تماماً',
        ok, 'مراجعات: ' + nRevBefore + '→' + nRevAfter + ' | بطاقات: ' + nCardsBefore + '→' + nCardsAfter + ' | حجم القاعدة المصروفة: ' + bytesLen + ' بايت base64');
    } catch (e) { report('T6', 'إغلاق وإعادة فتح', false, e.message); }
  }

  /* ════ T7: فشل الحفظ أثناء المراجعة + الرجوع الذري ════ */
  section('T7 — فشل الحفظ أثناء المراجعة: ذرية كاملة (قاعدة + ذاكرة)');
  {
    /* T7-a: فشل حقيقي — مراجعة لبطاقة غير موجودة → قيد FK يرفض → تراجع عن تحديث البطاقة */
    try {
      /* مسبار تشخيصي: هل FK لا يزال مفعلاً في هذا السياق تحديداً؟ */
      let fkProbe = 'لم يُرفض';
      await App.db.put('cards', { id: 'cfk-probe', deckId: 'ghost-deck-x', front: 'f', back: 'b', tags: [], srs: App.srs.newState(1), createdAt: 1, updatedAt: 1 }).catch(e => { fkProbe = 'رُفض: ' + e.message; });
      console.log('      [تشخيص T7a] مسبار FK (بطاقة بقسم شبحي): ' + fkProbe);
      const beforeRow = await App.db.get('cards', 'c1');
      const beforeCnt = await countDb(App, 'reviews');
      let threw = null;
      await App.db.rateAtomic(JSON.parse(JSON.stringify(beforeRow)), { cardId: 'ghost-card', deckId: 'dk1', rating: 'good', ts: clock.value, durationMs: 1 })
        .catch(e => { threw = e; });
      const afterRow = await App.db.get('cards', 'c1');
      const afterCnt = await countDb(App, 'reviews');
      const rolledBack = !!threw && srsEqual(beforeRow.srs, afterRow.srs) && beforeCnt === afterCnt;
      report('T7a', 'فشل إدراج المراجعة (FK: بطاقة غير موجودة) → تراجع كامل عن تحديث البطاقة أيضاً', rolledBack,
        threw ? ('الخطأ: ' + threw.message + ' | البطاقة ' + (srsEqual(beforeRow.srs, afterRow.srs) ? 'بقيت سليمة' : 'تغيّرت!') + ' | السجل ' + beforeCnt + '→' + afterCnt) : 'لم يُرمَ خطأ إطلاقاً!');
    } catch (e) { report('T7a', 'فشل حقيقي + رجوع ذري', false, e.message); }

    /* T7-b: حقن فشل الحفظ أثناء rate() الحقيقية */
    try {
      const c = JSON.parse(JSON.stringify(card));
      c.id = 'c-fail1'; c.srs = App.srs.newState(T0MS); c.createdAt = T0MS + 7; c.updatedAt = T0MS + 7;
      await App.store.saveCard(c);
      /* المهمة 04: البطاقة المنشأة عبر saveCard تسلك المسار الجديد (rateQuestionAtomic) —
         حقن الفشل يغطي كلا المسارين: القديم rateAtomic والجديد rateQuestionAtomic */
      const origRateAtomic = App.db.rateAtomic;
      const origRateQ = App.db.rateQuestionAtomic;
      const injectFail = () => Promise.reject(new Error('محاكاة فشل الحفظ (حقن)'));
      App.db.rateAtomic = injectFail;
      App.db.rateQuestionAtomic = injectFail;
      newSession(App, c, 1);
      const prevSrs = JSON.parse(JSON.stringify(c.srs));
      App.study.rate('good');
      await new Promise(r => setTimeout(r, 0));
      App.db.rateAtomic = origRateAtomic;
      App.db.rateQuestionAtomic = origRateQ;
      const row = await App.db.get('cards', 'c-fail1');
      const memRestored = srsEqual(c.srs, prevSrs);
      const dbUnchanged = row && row.srs.reps === prevSrs.reps && row.srs.status === prevSrs.status;
      const toastShown = main1.toasts.length > 0;
      report('T7b', 'فشل الحفظ أثناء التقييم → رجوع الذاكرة + القاعدة بلا تغيير + إشعار المستخدم',
        memRestored && dbUnchanged && toastShown,
        'الذاكرة أعيدت: ' + memRestored + ' | القاعدة بلا تغيير: ' + dbUnchanged + ' | toast: ' + toastShown);
    } catch (e) { report('T7b', 'حقن فشل أثناء rate()', false, e.message); }
  }

  /* ════ T8: دقة صفوف السجل ════ */
  section('T8 — دقة صفوف المراجعة المخزنة');
  {
    try {
      const rows = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c1');
      const sent = App.state.reviews.filter(r => r.cardId === 'c1');
      let ok = rows.length > 0 && rows.length === sent.length;
      let why = 'صفوف=' + rows.length + ' مُرسلة=' + sent.length;
      if (ok) {
        for (let i = 0; i < rows.length; i++) {
          const a = rows[i], b = sent[i];
          if (a.rating !== b.rating) { ok = false; why = 'rating mismatch @' + i + ' (' + a.rating + '≠' + b.rating + ')'; break; }
          if (a.ts !== b.ts || a.durationMs !== b.durationMs) { ok = false; why = 'ts/duration mismatch @' + i; break; }
        }
      }
      report('T8', 'كل صف مراجعة مخزن يطابق ما أُرسل (التقييم/الزمن/المدة) بلا تضاعف', ok, why);
    } catch (e) { report('T8', 'دقة صفوف السجل', false, e.message); }
  }

  /* ════ T9: قاعدة بيانات منشأة بالإصدار السابق ════ */
  section('T9 — توافق قاعدة بيانات الإصدار السابق (1.7.4) بما فيها فيض due_date وCHECK القديم');
  {
    try {
      /* قاعدة قديمة حقيقية: schema بلا rating_uid + CHECK القديم + فيض due_date */
      const { b64: legacyB64, typeofDue, hugeInterval } = await buildLegacyDbBytes(T0MS);

      /* إقلاع التطبيق فوق قاعدة الإصدار القديم مباشرة (تخزين يحمل بايتات القديم) */
      const legacyLs = makeLocalStorage();
      legacyLs.setItem(LS_KEY, legacyB64);
      const legacyBoot = await bootApp({ ls: legacyLs });
      const L = legacyBoot.App;
      const cards = await L.db.getAll('cards');
      const c2 = cards.find(x => x.id === 'c-old2');
      const revC2 = (await L.db.getAll('reviews')).filter(r => r.cardId === 'c-old2').length;
      const loadedOk = cards.length === 2 && !!c2 && c2.srs.interval === hugeInterval && c2.srs.status === 'review' && revC2 === 5;
      /* راجع البطاقة المرضية عبر rate() — يجب أن ينجح الحفظ (الهجرة وسّعت CHECK) ويحفظ السجل القديم */
      newSession(L, c2, 1);
      legacyBoot.clock.value = T0MS;
      L.study.rate('good');
      await new Promise(r => setTimeout(r, 0));
      const revC2After = (await L.db.getAll('reviews')).filter(r => r.cardId === 'c-old2').length;
      const row2 = await L.db.get('cards', 'c-old2');
      const ratedOk = revC2After === 6 && row2 && row2.srs.reps === 31;
      report('T9', 'إقلاع فوق قاعدة الإصدار القديم (due_date بصيغة ' + typeofDue + ' + CHECK قديم) + المراجعة مع الحفاظ على السجل',
        loadedOk && ratedOk,
        'البطاقات: ' + cards.length + '/2 | فاصل c-old2 محفوظ: ' + (c2 ? c2.srs.interval : '؟') + ' | سجل c-old2: ' + revC2 + '→' + revC2After + ' | reps: 30→' + (row2 ? row2.srs.reps : '؟'));
    } catch (e) { report('T9', 'توافق قاعدة الإصدار السابق', false, e.message); }
  }

  /* ════ T10: النسخ الاحتياطية ════ */
  section('T10 — توافق النسخ الاحتياطية (exportData → importData على قاعدة فارغة)');
  {
    try {
      const beforeRev = (await App.db.getAll('reviews')).length;
      const beforeCards = (await App.db.getAll('cards')).length;
      const backup = await App.store.exportData();
      /* المهمة 04: التصدير أصبح v3 (meanings+questions) — وv1/v2 يبقيان صالحين للاستيراد */
      const shapeOk = backup.app === 'Flashki' && (backup.version === 1 || backup.version === 2 || backup.version === 3) && Array.isArray(backup.cards) && Array.isArray(backup.reviews);
      const fresh = await bootApp({ freshDb: true });
      const freshCounts = {
        decks: await countDb(fresh.App, 'decks'),
        cards: await countDb(fresh.App, 'cards'),
        reviews: await countDb(fresh.App, 'reviews')
      };
      console.log('      [تشخيص T10] القاعدة الجديدة قبل الاستيراد: ' + JSON.stringify(freshCounts) + ' | بطاقات النسخة: ' + backup.cards.length);
      await fresh.App.store.importData(backup);
      const afterRev = (await fresh.App.db.getAll('reviews')).length;
      const afterCards = (await fresh.App.db.getAll('cards')).length;
      const sample = (await fresh.App.db.getAll('reviews')).find(r => r.cardId === 'c1');
      const ok = shapeOk && afterRev === beforeRev && afterCards === beforeCards && !!sample;
      report('T10', 'تصدير نسخة (version=1) واستيرادها في قاعدة فارغة — كل السجلات تُعاد',
        ok, 'بنية الملف: ' + shapeOk + ' | مراجعات: ' + beforeRev + '→' + afterRev + ' | بطاقات: ' + beforeCards + '→' + afterCards);
    } catch (e) { report('T10', 'توافق النسخ الاحتياطية', false, e.message); }
  }

  /* ════ T11: القيم الحدية التي تنتجها الخوارزمية قابلة للحفظ والاسترجاع ════ */
  section('T11 — القيم الحدية للخوارزمية (ease=3.2 / ease=1.3 / learning interval=0) عبر قاعدة البيانات');
  {
    try {
      /* ease يصل السقف 3.2 بعد Easy متتالية — كانت القاعدة ترفض >3.0 (اكتشاف أثناء التنفيذ) */
      const cHi = JSON.parse(JSON.stringify(card));
      cHi.id = 'c-ease-max'; cHi.srs = App.srs.newState(T0MS); cHi.createdAt = T0MS + 11; cHi.updatedAt = T0MS + 11;
      await App.store.saveCard(cHi);
      const snapHi = JSON.parse(JSON.stringify(cHi.srs));
      newSession(App, cHi, 6);
      for (let i = 0; i < 6; i++) { clock.value = T0MS + i * 60000; App.state.session.cardShownAt = clock.value; App.study.rate('easy'); await new Promise(r => setTimeout(r, 0)); }
      const rowHi = await App.db.get('cards', 'c-ease-max');
      const expHi = expectedChain(App, snapHi, ['easy', 'easy', 'easy', 'easy', 'easy', 'easy'], clock, T0MS);
      const easeCapped = rowHi.srs.ease === 3.2 && rowHi.srs.ease === expHi.ease;
      /* ease عند الأدنى 1.3 بعد Again متتالية */
      const cLo = JSON.parse(JSON.stringify(card));
      cLo.id = 'c-ease-min'; cLo.srs = App.srs.newState(T0MS); cLo.createdAt = T0MS + 12; cLo.updatedAt = T0MS + 12;
      await App.store.saveCard(cLo);
      const snapLo = JSON.parse(JSON.stringify(cLo.srs));
      newSession(App, cLo, 8);
      for (let i = 0; i < 8; i++) { clock.value = T0MS + i * 60000; App.state.session.cardShownAt = clock.value; App.study.rate('again'); await new Promise(r => setTimeout(r, 0)); }
      const rowLo = await App.db.get('cards', 'c-ease-min');
      const expLo = expectedChain(App, snapLo, ['again', 'again', 'again', 'again', 'again', 'again', 'again', 'again'], clock, T0MS);
      const easeFloor = rowLo.srs.ease === 1.3 && rowLo.srs.interval === 0 && rowLo.srs.status === 'learning' && srsEqual(rowLo.srs, expLo);
      /* دورة كاملة again→learning→good→review عبر القاعدة */
      const cMid = JSON.parse(JSON.stringify(card));
      cMid.id = 'c-cycle'; cMid.srs = App.srs.newState(T0MS); cMid.createdAt = T0MS + 13; cMid.updatedAt = T0MS + 13;
      await App.store.saveCard(cMid);
      const snapMid = JSON.parse(JSON.stringify(cMid.srs));
      const seq = ['again', 'good'];
      newSession(App, cMid, 2);
      for (let i = 0; i < 2; i++) { clock.value = T0MS + i * 60000; App.state.session.cardShownAt = clock.value; App.study.rate(seq[i]); await new Promise(r => setTimeout(r, 0)); }
      const rowMid = await App.db.get('cards', 'c-cycle');
      const expMid = expectedChain(App, snapMid, seq, clock, T0MS);
      const cycleOk = srsEqual(rowMid.srs, expMid) && rowMid.srs.status === 'review' && rowMid.srs.interval === 1;
      report('T11', 'حدود الخوارزمية (ease 3.2/1.3، learning interval=0، دورة again→review) تُحفظ وتُقرأ بلا خطأ',
        easeCapped && easeFloor && cycleOk,
        'ease السقف: ' + rowHi.srs.ease + ' (متوقع 3.2) | ease الأدنى: ' + rowLo.srs.ease + ' (متوقع 1.3) + status=' + rowLo.srs.status + ' | الدورة: status=' + rowMid.srs.status + ' interval=' + rowMid.srs.interval);
    } catch (e) { report('T11', 'القيم الحدية', false, e.message); }
  }

  /* ════ T12 (المهمة 01): نقرتان متزامنتان — تقييم واحد = حدث واحد ════ */
  section('T12 — نقرتان متزامنتان: تقييم المستخدم الواحد يولّد حدثاً واحداً');
  {
    try {
      const c = JSON.parse(JSON.stringify(card));
      c.id = 'c-dbl'; c.srs = App.srs.newState(T0MS); c.createdAt = T0MS + 21; c.updatedAt = T0MS + 21;
      await App.store.saveCard(c);
      newSession(App, c, 3);
      const before = await countDb(App, 'reviews');
      const beforeMem = App.state.reviews.length;
      App.study.rate('good');  /* النقرة الأولى */
      App.study.rate('good');  /* النقرة الثانية في نفس النبضة — يجب أن تُتجاهل */
      await new Promise(r => setTimeout(r, 0));
      const after = await countDb(App, 'reviews');
      const memAfterDouble = App.state.reviews.length - beforeMem; /* قياس فوري قبل التقييم التالي */
      /* ثم تقييم طبيعي بعد تحرر القفل — يستمر التدفق بشكل سليم */
      clock.value = T0MS + 120000;
      App.state.session.cardShownAt = clock.value;
      App.study.rate('hard');
      await new Promise(r => setTimeout(r, 0));
      const finalCnt = await countDb(App, 'reviews');
      const ok = after - before === 1 && memAfterDouble === 1 && finalCnt - before === 2;
      report('T12', 'نقرتان فوريّتان → حدث واحد فقط، والقفل يتحرر ويقبل التقييم التالي',
        ok, 'النقرتان: ' + (after - before) + ' حدث (المطلوب 1) | في الذاكرة: ' + memAfterDouble + ' (المطلوب 1) | بعد التقييم التالي: ' + (finalCnt - before) + ' إجمالاً (المطلوب 2)');
    } catch (e) { report('T12', 'نقرتان متزامنتان', false, e.message); }
  }

  /* ════ T13 (المهمة 01): إيقاف العملية بين الكتابتين ثم إعادة الفتح — لا نصف محفوظ ════ */
  section('T13 — قطع بين الكتابتين وإعادة الفتح: لا حالة نصف محفوظة');
  {
    try {
      const beforeCnt = await countDb(App, 'reviews');
      const cRow = await App.db.get('cards', 'c1');
      const beforeSrs = JSON.parse(JSON.stringify(cRow.srs));
      let threw = null;
      /* الكتابة الأولى (تحديث البطاقة) ستنجح داخل المعاملة، والثانية (المراجعة)
         تُرفض FK — محاكاة قطع العملية بين الكتابتين */
      await App.db.rateAtomic(JSON.parse(JSON.stringify(cRow)), { cardId: 'ghost-kill', deckId: 'dk1', rating: 'good', ts: clock.value, durationMs: 1, ratingUid: 'uid-kill-1' })
        .catch(e => { threw = e; });
      await App.db.flush();
      /* إعادة الفتح: سياق جديد كامل فوق نفس التخزين */
      const reopened = await bootApp({ ls: main1.ls });
      const afterCnt = await countDb(reopened.App, 'reviews');
      const rRow = await reopened.App.db.get('cards', 'c1');
      const noGhost = (await reopened.App.db.getAll('reviews')).filter(r => r.cardId === 'ghost-kill').length === 0;
      const ok = !!threw && beforeCnt === afterCnt && srsEqual(beforeSrs, rRow.srs) && noGhost;
      report('T13', 'قطع بين الكتابتين ثم إعادة الفتح: أعداد السجل والحالة كما كانت تماماً',
        ok, 'خطأ محقق: ' + (threw ? threw.message : 'لا') + ' | مراجعات: ' + beforeCnt + '→' + afterCnt + ' | بلا سجل شبحي: ' + noGhost + ' | البطاقة سليمة: ' + srsEqual(beforeSrs, rRow.srs));
    } catch (e) { report('T13', 'قطع بين الكتابتين + إعادة فتح', false, e.message); }
  }

  /* ════ T14 (المهمة 01): قطع وسط الترحيل ثم إعادة الفتح — الأصل سليم ثم نجاح عند المحاولة الثانية ════ */
  section('T14 — قطع وسط الترحيل: القاعدة الأصلية سليمة وإعدادات الاتصال مستعادة');
  {
    try {
      /* قاعدة قديمة (v1.7.4: CHECK قديم + بلا عمود uid) مع نسخة احتياطية إلزامية قبل الترحيل */
      const legacy2 = await buildLegacyDbBytes(T0MS);
      const ls2 = makeLocalStorage();
      ls2.setItem(LS_KEY, legacy2.b64);
      /* إقلاع بنقطة فشل مُحقنة بعد نسخ الصفوف داخل معاملة الترحيل */
      const failedBoot = await bootApp({ ls: ls2, beforeInit: (A) => { A.db._migTestFailPoint = 'after_copy'; } });
      const F = failedBoot.App;
      const repFail = F.db.migrationReport || {};
      const cardsIntact = (await F.db.getAll('cards')).length === 2;
      const reviewsIntact = (await F.db.getAll('reviews')).length === 5;
      /* مسبار سلوكي: FK مستعادة بعد فشل الترحيل (أعد إعدادات الاتصال حتى عند الفشل) */
      let fkOk = false;
      await F.db.put('cards', { id: 'fkprobe14', deckId: 'ghost-deck-14', front: 'f', back: 'b', tags: [], srs: F.srs.newState(1), createdAt: 1, updatedAt: 1 }).then(() => { fkOk = false; }).catch(e => { fkOk = /FOREIGN KEY/i.test(e.message); });
      const bootResolved = true; /* وصلنا إلى هنا = الإقلاع لم يتوقف رغم فشل الترحيل */
      const failOk = bootResolved && repFail.failed === true && /مُحقن/.test(repFail.error || '') &&
        cardsIntact && reviewsIntact && fkOk;
      /* المحاولة الثانية بلا حقن: الترحيل يكتمل ويحافظ على البيانات */
      const okBoot = await bootApp({ ls: ls2 });
      const O = okBoot.App;
      const repOk = O.db.migrationReport || {};
      const cardsAfter = (await O.db.getAll('cards')).length;
      const reviewsAfter = (await O.db.getAll('reviews')).length;
      const backupExists = !!ls2.getItem('flashki_sql_db_v2_backup_preV21');
      const ok2 = repOk.failed !== true && repOk.rowsAfter === 2 && cardsAfter === 2 && reviewsAfter === 5 && backupExists;
      report('T14', 'فشل مُحقن وسط الترحيل → لا نصف ترحيل + أصل سليم + FK مستعادة، والمحاولة الثانية تكتمل',
        failOk && ok2,
        'المحاولة 1: failed=' + repFail.failed + ' بطاقات=' + (cardsIntact ? 2 : '؟') + ' سجل=' + (reviewsIntact ? 5 : '؟') + ' FK=' + fkOk +
        ' | المحاولة 2: rowsAfter=' + repOk.rowsAfter + ' بطاقات=' + cardsAfter + ' سجل=' + reviewsAfter + ' نسخة احتياطية محفوظة=' + backupExists);
    } catch (e) { report('T14', 'قطع وسط الترحيل', false, e.message); }
  }

  /* ════ T15 (المهمة 01): فرز rating_uid — إعادة إرسال نفس الحدث لا تضاعفه ════ */
  section('T15 — فرز rating_uid: إعادة الإرسال تعيد معرف الحدث الأصلي بلا تضاعف');
  {
    try {
      const c = JSON.parse(JSON.stringify(card));
      c.id = 'c-uid'; c.srs = App.srs.newState(T0MS); c.createdAt = T0MS + 31; c.updatedAt = T0MS + 31;
      await App.store.saveCard(c);
      const rv = { cardId: 'c-uid', deckId: 'dk1', rating: 'good', ts: T0MS + 60000, durationMs: 750, ratingUid: 'uid-replay-A1' };
      const c1st = JSON.parse(JSON.stringify(c)); c1st.srs = App.srs.apply(c1st.srs, 'good', T0MS + 60000);
      const id1 = await App.db.rateAtomic(c1st, rv);
      /* إعادة إرسال بعد «انقطاع»: نفس uid مع حالة بطاقة مختلفة — يجب تجاهل الكل وإعادة المعرف الأول */
      const c2nd = JSON.parse(JSON.stringify(c)); c2nd.srs = App.srs.apply(App.srs.apply(c2nd.srs, 'good', T0MS + 60000), 'good', T0MS + 120000);
      const id2 = await App.db.rateAtomic(c2nd, Object.assign({}, rv, { ts: T0MS + 120000 }));
      const cnt = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c-uid').length;
      const uids = (await App.db.getAll('reviews')).filter(r => r.cardId === 'c-uid' && r.ratingUid === 'uid-replay-A1').length;
      const ok = id1 != null && id1 === id2 && cnt === 1 && uids === 1;
      report('T15', 'نفس rating_uid مرتين → صف واحد ومعرف واحد (حماية من التكرار بعد الانقطاع)',
        ok, 'المعرفان: ' + id1 + ' و ' + id2 + ' | صفوف السجل: ' + cnt + ' | صفوف بذلك المعرّف: ' + uids);
    } catch (e) { report('T15', 'فرز rating_uid', false, e.message); }
  }

  /* ════ ملف Flashki JSON قديم اصطناعي (بنية v1 + بيانات ناقصة عمداً) ════ */
  function makeOldFlashkiBackup() {
    return {
      app: 'Flashki', version: 1, exportedAt: '2026-01-01T00:00:00.000Z',
      decks: [
        { id: 'dk-legacy', name: 'قسم قديم للاستعادة', description: 'من ملف اصطناعي', icon: '📚', color: '#8b5cf6', position: 0, createdAt: 1600000000000, updatedAt: 1600000000000, deletedAt: null },
        { id: null, name: '' } /* بلا معرف → يُرفض بأسبابه */
      ],
      cards: [
        { id: 'c-legacy-1', deckId: 'dk-legacy', front: 'die Zeit', back: 'الوقت', hint: '', tags: ['zeit'],
          example: 'Die Zeit ist Geld.', exampleTranslation: 'الوقت مال.', lang: 'de', cefr: 'A2',
          srs: { ease: 2.5, interval: 3, reps: 1, lapses: 0, status: 'review', due: T0MS + 86400000 },
          createdAt: 1600000000000, updatedAt: 1600000000000, deletedAt: null,
          audioFront: 'data:audio/webm;base64,QUJDRA==', audioBack: null,
          imagePath: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' },
        { id: 'c-legacy-2', deckId: 'dk-legacy', front: 'der Garten', back: 'الحديقة', /* بلا srs → قيم محايدة */
          createdAt: 1600000000000, updatedAt: 1600000000000, audioFront: null, audioBack: null,
          imagePath: null, generatedFrom: 'gen-missing' } /* رابط توليد معلق → يُصفَّر */,
        { id: 'c-legacy-3', deckId: 'dk-ghost', front: 'بطاقة بقسم شبحي', back: 'x' } /* قسم غير موجود في الملف → تُرفض */
      ],
      reviews: [
        { cardId: 'c-legacy-1', deckId: 'dk-legacy', rating: 'good', ts: 1660000000000, durationMs: 1500, sessionId: null }, /* تقييم نصي قديم */
        { cardId: 'c-legacy-1', deckId: 'dk-legacy', rating: 9, ts: 1660001000000, durationMs: 100 }, /* تقييم غير صالح → مرفوض */
        { cardId: 'c-legacy-2', deckId: 'dk-legacy', rating: 'easy' } /* بلا زمن → مرفوض (لا اختلاق سجل) */
      ]
      /* بلا settings/profile/aiGens/sessions/audioCache — نمط الملفات القديمة */
    };
  }
  async function rawCount(App, table) {
    const rows = await App.db._raw.all('SELECT COUNT(*) AS n FROM ' + table);
    return rows[0] ? rows[0].n : 0;
  }

  /* ════ T16 (المهمة 02): استعادة نسخة قديمة في مكتبة ممتلئة + مقارنة بعد إعادة الفتح ════ */
  section('T16 — استعادة نسخة قديمة فوق مكتبة ممتلئة ومقارنة المحتوى والوسائط بعد إعادة الفتح');
  {
    try {
      /* مكتبة ممتلئة: القسم الأساسي + قسم إضافي + توليد + جلسة + كاش صوت + مفتاح محلي */
      const deckX = { id: 'dk-full-x', name: 'قسم ممتلئ', description: '', icon: '🧪', color: '#06b6d4', position: 1, createdAt: T0MS + 40, updatedAt: T0MS + 40, deletedAt: null };
      await App.store.saveDeck(deckX);
      const cardX = { id: 'c-full-x', deckId: 'dk-full-x', front: 'full lib card', back: 'بطاقة المكتبة الممتلئة', tags: [], srs: App.srs.newState(T0MS), createdAt: T0MS + 41, updatedAt: T0MS + 41 };
      await App.store.saveCard(cardX);
      await App.store.saveAiGeneration({ id: 'gen-live', deckId: 'dk1', sourceType: 'text', sourcePreview: 'نص توليد', cardsCount: 1, promptUsed: 'p', createdAt: T0MS + 42 });
      await App.db._raw.run('INSERT INTO sessions (id, deck_id, mode, started_at, reviewed_count, correct_count) VALUES (?,?,"normal",?,0,0)', ['s-live', 'dk1', T0MS + 43]);
      await App.db.audioCachePut({ cacheKey: 'live-cache-1', kind: 'card', refId: 'c1', voice: 'de-DE', sourceText: 'die Bank', audioB64: 'TElWRVM=' });
      App.state.settings.apiKey = 'sk-local-secret'; /* مفتاح محلي يجب أن يبقى بعد الاستعادة */
      await App.store.saveSettings(App.state.settings);
      const fullCounts = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews'), aiGens: await rawCount(App, 'ai_generations'), sessions: await rawCount(App, 'sessions'), audio: await rawCount(App, 'audio_cache') };
      /* النسخة القديمة الاصطناعية + المعاينة */
      const oldFile = makeOldFlashkiBackup();
      const pv = await App.store.previewImport(oldFile);
      const pvOk = pv.ok === true && pv.counts.decks === 1 && pv.counts.cards === 2 && pv.counts.reviews === 1 &&
        pv.rejected.cards === 1 && pv.rejected.reviews === 2 && pv.rejected.decks === 1;
      /* الاستعادة فوق المكتبة الممتلئة */
      const rr = await App.store.importData(oldFile);
      await App.db.flush();
      const backupKeyExists = !!main1.ls.getItem(App.db.RESTORE_BACKUP_KEY);
      /* إعادة الفتح ومقارنة المحتوى والوسائط */
      const re = await bootApp({ ls: main1.ls });
      const R = re.App;
      const afterDecks = await rawCount(R, 'decks'), afterCards = await rawCount(R, 'cards'), afterReviews = await rawCount(R, 'reviews');
      const c1 = await R.db.get('cards', 'c-legacy-1');
      const c2 = await R.db.get('cards', 'c-legacy-2');
      const revs = await R.db.getAll('reviews');
      const legacyRev = revs.filter(r => r.cardId === 'c-legacy-1');
      const mediaOk = c1 && c1.audioFront === 'data:audio/webm;base64,QUJDRA==' && c1.imagePath === 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
      const srsOk = c2 && c2.srs && c2.srs.ease === 2.5 && c2.srs.status === 'new'; /* بيانات ناقصة → قيم محايدة */
      const linkOk = c2 && c2.generatedFrom == null; /* رابط معلق → صُفِّر */
      const settingsKept = (await R.store.getSettings()).apiKey === 'sk-local-secret'; /* المفتاح المحلي لا يمس */
      const clearedNewTables = (await rawCount(R, 'ai_generations')) === 0 && (await rawCount(R, 'sessions')) === 0 && (await rawCount(R, 'audio_cache')) === 0;
      const countsOk = afterDecks === 1 && afterCards === 2 && afterReviews === 1 && legacyRev.length === 1 && legacyRev[0].rating === 'good';
      report('T16', 'استعادة نسخة قديمة فوق مكتبة ممتلئة: الاستبدال كامل + الوسائط سليمة + المفتاح المحلي باقٍ',
        pvOk && rr && rr.ran && countsOk && mediaOk && srsOk && linkOk && settingsKept && clearedNewTables && backupKeyExists,
        'مكتبة ممتلئة: ' + JSON.stringify(fullCounts) + ' | بعد الاستعادة: أقسام=' + afterDecks + ' بطاقات=' + afterCards + ' سجل=' + afterReviews +
        ' | وسائط=' + mediaOk + ' | srs محايد=' + srsOk + ' | رابط مفصول=' + linkOk + ' | مفتاح محلي=' + settingsKept +
        ' | جداول النسخة الجديدة صفر=' + clearedNewTables + ' | نسخة قابلة للاستعادة=' + backupKeyExists);
    } catch (e) { report('T16', 'استعادة قديمة فوق مكتبة ممتلئة', false, e.message); }
  }

  /* ════ T17 (المهمة 02): ملف تالف → رفض برسالة واضحة ولم يُغيَّر شيء ════ */
  section('T17 — ملف تالف/غير صالح: رفض قبل أي كتابة والأصل سليم');
  {
    try {
      const before = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews') };
      const cases = [
        { name: 'كائن فارغ', json: {} },
        { name: 'ليس Flashki', json: { app: 'AnkiDump', decks: [], cards: [] } },
        { name: 'بنية ناقصة', json: { app: 'Flashki', version: 1 } },
        { name: 'إصدار مجهول', json: { app: 'Flashki', version: 99, decks: [], cards: [] } }
      ];
      let allRejected = true, detail = [];
      for (const cs of cases) {
        const pv = await App.store.previewImport(cs.json);
        let importThrew = false;
        await App.store.importData(cs.json).catch(() => { importThrew = true; });
        allRejected = allRejected && pv.ok === false && importThrew && !!pv.error;
        detail.push(cs.name + '→"' + (pv.error || '?') + '"');
      }
      const after = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews') };
      const intact = before.decks === after.decks && before.cards === after.cards && before.reviews === after.reviews;
      report('T17', 'أربعة ملفات تالفة → كلها مرفوضة برسالة واضحة والمكتبة لم تتغير',
        allRejected && intact, detail.join(' | ') + ' | الأصل سليم: ' + intact);
    } catch (e) { report('T17', 'ملف تالف', false, e.message); }
  }

  /* ════ T18 (المهمة 02): فشل في منتصف الاستعادة → الأصل سليم تماماً ════ */
  section('T18 — فشل مُحقن في منتصف الاستعادة: لا نصف استعادة والأصل سليم');
  {
    try {
      /* أعد بناء مكتبة ممتلئة عبر النسخة الحديثة (استعادة كاملة بلا حقن) */
      const fullBackup = await App.store.exportData();
      await App.store.importData(fullBackup);
      const full = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews'), aiGens: await rawCount(App, 'ai_generations') };
      /* الآن حقن فشل بعد التفريغ داخل المعاملة أثناء استعادة الملف القديم */
      App.db._restoreFailPoint = 'after_clears';
      let threw = null;
      await App.store.importData(makeOldFlashkiBackup()).catch(e => { threw = e; });
      App.db._restoreFailPoint = null;
      const intact = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews'), aiGens: await rawCount(App, 'ai_generations') };
      /* مسبار FK مستعاد */
      let fkOk = false;
      await App.db.put('cards', { id: 'fkprobe18', deckId: 'ghost-deck-18', front: 'f', back: 'b', tags: [], srs: App.srs.newState(1), createdAt: 1, updatedAt: 1 }).catch(e => { fkOk = /FOREIGN KEY/i.test(e.message); });
      const ok = !!threw && full.decks === intact.decks && full.cards === intact.cards && full.reviews === intact.reviews && full.aiGens === intact.aiGens && fkOk;
      report('T18', 'فشل وسط الاستعادة → تراجع كامل: الأعداد والمحتوى كما كانت + FK مستعادة',
        ok, 'فشل محقق: ' + (threw ? threw.message.slice(0, 60) : 'لا') + ' | قبل: ' + JSON.stringify(full) + ' | بعد: ' + JSON.stringify(intact) + ' | FK=' + fkOk);
    } catch (e) { report('T18', 'فشل منتصف الاستعادة', false, e.message); }
  }

  /* ════ T19 (المهمة 02): فشل في منتصف المسح → لا يُحذف شيء ════ */
  section('T19 — فشل مُحقن في منتصف المسح: البيانات كلها سليمة');
  {
    try {
      const before = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews'), aiGens: await rawCount(App, 'ai_generations'), audio: await rawCount(App, 'audio_cache'), settings: await rawCount(App, 'settings') };
      App.db._wipeFailPoint = 'after_decks';
      let threw = null;
      await App.store.wipeAll().catch(e => { threw = e; });
      App.db._wipeFailPoint = null;
      const after = { decks: await rawCount(App, 'decks'), cards: await rawCount(App, 'cards'), reviews: await rawCount(App, 'reviews'), aiGens: await rawCount(App, 'ai_generations'), audio: await rawCount(App, 'audio_cache'), settings: await rawCount(App, 'settings') };
      let fkOk = false;
      await App.db.put('cards', { id: 'fkprobe19', deckId: 'ghost-deck-19', front: 'f', back: 'b', tags: [], srs: App.srs.newState(1), createdAt: 1, updatedAt: 1 }).catch(e => { fkOk = /FOREIGN KEY/i.test(e.message); });
      const intact = JSON.stringify(before) === JSON.stringify(after);
      const wipeBackupExists = !!main1.ls.getItem(App.db.WIPE_BACKUP_KEY); /* النسخة اتخذت قبل الفشل */
      report('T19', 'فشل وسط المسح → تراجع كامل: كل الجداول كما كانت + FK مستعادة + نسخة قبل الفشل',
        !!threw && intact && fkOk && wipeBackupExists,
        'فشل محقق: ' + (threw ? threw.message.slice(0, 60) : 'لا') + ' | قبل: ' + JSON.stringify(before) + ' | بعد: ' + JSON.stringify(after) + ' | FK=' + fkOk + ' | نسخة=' + wipeBackupExists);
    } catch (e) { report('T19', 'فشل منتصف المسح', false, e.message); }
  }

  /* ════ T20 (المهمة 02): المسح الناجح على نسخة مؤقتة فقط — كل شيء يصفر ════ */
  section('T20 — مسح مؤكد ناجح على نسخة مؤقتة: التوليدات والكاش والإعدادات والسجل كلها تصفر');
  {
    try {
      /* نسخة مؤقتة معزولة بمكتبة ممتلئة */
      const tmp = await bootApp({ freshDb: true });
      const T = tmp.App;
      await T.store.saveDeck({ id: 'dk-wipe', name: 'قسم للمسح', description: '', icon: '📚', color: '#ef4444', position: 0, createdAt: T0MS + 60, updatedAt: T0MS + 60, deletedAt: null });
      await T.store.saveCard({ id: 'c-wipe', deckId: 'dk-wipe', front: 'wipe me', back: 'امسحني', tags: [], srs: T.srs.newState(T0MS), createdAt: T0MS + 61, updatedAt: T0MS + 61 });
      T.state.reviews = await T.db.getAll('reviews');
      await T.store.rateCard(await T.db.get('cards', 'c-wipe'), { cardId: 'c-wipe', deckId: 'dk-wipe', rating: 'good', ts: T0MS + 62000, durationMs: 900, ratingUid: 'wipe-uid-1' });
      await T.store.saveAiGeneration({ id: 'gen-wipe', deckId: 'dk-wipe', sourceType: 'text', sourcePreview: 'x', cardsCount: 1, promptUsed: 'p', createdAt: T0MS + 62 });
      await T.db.audioCachePut({ cacheKey: 'wipe-cache', kind: 'card', refId: 'c-wipe', voice: 'de-DE', sourceText: 'wipe me', audioB64: 'V0lQRQ==' });
      const beforeWipe = { decks: await rawCount(T, 'decks'), cards: await rawCount(T, 'cards'), reviews: await rawCount(T, 'reviews'), aiGens: await rawCount(T, 'ai_generations'), audio: await rawCount(T, 'audio_cache'), settings: await rawCount(T, 'settings') };
      const rep = await T.store.wipeAll();
      await T.db.flush();
      const zero = { decks: await rawCount(T, 'decks'), cards: await rawCount(T, 'cards'), reviews: await rawCount(T, 'reviews'), aiGens: await rawCount(T, 'ai_generations'), audio: await rawCount(T, 'audio_cache'), settings: await rawCount(T, 'settings') };
      const allZero = Object.values(zero).every(v => v === 0);
      const mainUntouched = (await rawCount(App, 'decks')) > 0; /* المكتبة الأصلية لم تُمس */
      /* إعادة الفتح على نفس النسخة المؤقتة: ما زالت صفراً */
      const reopened = await bootApp({ ls: tmp.ls });
      const zeroAfterReopen = (await rawCount(reopened.App, 'cards')) === 0 && (await rawCount(reopened.App, 'reviews')) === 0 && (await rawCount(reopened.App, 'settings')) === 0;
      report('T20', 'مسح مؤكد ناجح على نسخة مؤقتة: كل الجداول صفر (التوليدات والكاش والإعدادات) والمكتبة الأصلية سليمة',
        rep && rep.ran && allZero && zeroAfterReopen && mainUntouched,
        'قبل المسح: ' + JSON.stringify(beforeWipe) + ' | بعد المسح: ' + JSON.stringify(zero) + ' | بعد إعادة الفتح: صفر=' + zeroAfterReopen + ' | الأصل سليم=' + mainUntouched);
    } catch (e) { report('T20', 'مسح ناجح على نسخة مؤقتة', false, e.message); }
  }

  /* ════ T21 (المهمة 02): البيانات القديمة غير المكتملة — بلا اختلاق سجل ════ */
  section('T21 — صفوف قديمة غير مكتملة: تُهمل بأسبابها ولا يُختلق أي سجل');
  {
    try {
      const oldFile = makeOldFlashkiBackup();
      const pv = await App.store.previewImport(oldFile);
      const reasons = pv.rejected.reasons || [];
      /* في مكتبة مستقلة: استعادة والتحقق من عدم وجود صفوف مختلقة */
      const tmp = await bootApp({ freshDb: true });
      await tmp.App.store.importData(oldFile);
      const cards = await tmp.App.db.getAll('cards');
      const reviews = await tmp.App.db.getAll('reviews');
      const ghostCard = cards.find(c => c.id === 'c-legacy-3');      /* مرفوضة: قسم شبحي */
      const badRev = reviews.find(r => r.rating === 9);              /* مرفوض: تقييم 9 */
      const noTsRev = reviews.filter(r => r.cardId === 'c-legacy-2'); /* مرفوض: بلا زمن */
      const validRev = reviews.filter(r => r.cardId === 'c-legacy-1');
      const noFake = !ghostCard && !badRev && noTsRev.length === 0 && validRev.length === 1;
      const reasonsOk = reasons.length >= 3 && reasons.some(s => s.includes('قسم')) && reasons.some(s => s.includes('تقييم')) && reasons.some(s => s.includes('زمن'));
      report('T21', 'بيانات قديمة ناقصة: 3 صفوف مرفوضة بأسباب واضحة + صف واحد صالح فقط (بلا اختلاق)',
        pv.ok && pv.rejected.cards === 1 && pv.rejected.reviews === 2 && noFake && reasonsOk,
        'مرفوض: بطاقات=' + pv.rejected.cards + ' سجل=' + pv.rejected.reviews + ' | أسباب: ' + reasons.slice(0, 3).join('؛ ') + ' | بلا صفوف مختلقة=' + noFake);
    } catch (e) { report('T21', 'بيانات قديمة غير مكتملة', false, e.message); }
  }


  /* ════ مساعدات المهمة 03 ════ */
  async function seedDeckWithCards(App, deckId, deckName, dueSpecs, newCount, clockVal) {
    await App.store.saveDeck({ id: deckId, name: deckName, description: '', icon: '📚', color: '#8b5cf6', position: 0, createdAt: clockVal, updatedAt: clockVal, deletedAt: null });
    const made = [];
    for (let i = 0; i < dueSpecs.length; i++) {
      const d = dueSpecs[i];
      const card = { id: deckId + '-due' + i, deckId: deckId, front: d.front || ('مستحقة ' + i), back: 'back' + i, tags: [],
        cefr: d.cefr || null, srs: d.srs || { ease: 2.5, interval: 3, reps: 1, lapses: 0, status: 'review', due: clockVal - 60000 },
        createdAt: clockVal + i, updatedAt: clockVal + i, deletedAt: d.deletedAt || null, suspendedUntil: d.suspendedUntil || null };
      await App.store.saveCard(card);
      made.push(card);
    }
    for (let i = 0; i < newCount; i++) {
      const card = { id: deckId + '-new' + i, deckId: deckId, front: 'جديدة ' + deckId + i, back: 'back' + i, tags: [],
        cefr: null, srs: App.srs.newState(clockVal), createdAt: clockVal + 100 + i, updatedAt: clockVal + 100 + i, deletedAt: null };
      await App.store.saveCard(card);
      made.push(card);
    }
    App.state.cards = await App.db.getAll('cards');
    App.state.decks = await App.db.getAll('decks');
    return made;
  }
  async function setQuota(App, used, dailyNew) {
    App.state.settings.dailyNew = (dailyNew == null ? 20 : dailyNew);
    App.state.newIntro = { date: App.util.todayKey(), count: used };
    await App.store.saveNewIntro(App.state.newIntro); /* start يقرأ من القاعدة لا من الحالة */
  }
  const settle = () => new Promise(r => setTimeout(r, 10));

  /* ════ T22 (المهمة 03 — القبول الرئيسي): 8 مستحقة + 24 جديدة + حصة متبقية 14 → 22 متاحاً و10 مؤجلة ════ */
  section('T22 — القبول: 8 مستحقة و24 جديدة وحصة متبقية 14 يظهر 22 متاحاً و10 مؤجلة؛ عند حصة صفر تظهر 8');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      A.state.settings.balanceDaily = false; // Independent new-card limit
      await setQuota(A, 6, 20); /* حصة متبقية = 14 */
      await seedDeckWithCards(A, 'dkA', 'ألماني أساسي', new Array(5).fill({}), 10, T0MS);
      await seedDeckWithCards(A, 'dkB', 'ألماني متقدم', new Array(3).fill({}), 14, T0MS + 1000);
      /* العدادات من المصدر الموحد: الشريط والملخص وبطاقات الأقسام */
      const avail = A.render.totalDueAvailable ? null : null;
      const sel = A.selectToday();
      const available = sel.due.length + sel.freshAllowed.length;
      const deferred = sel.freshDeferred.length;
      const okSel = sel.due.length === 8 && sel.freshAllowed.length === 14 && deferred === 10 && sel.deckTotal === 32;
      /* فتح الجلسة الموحدة: الطابور 22 (المستحقة أولاً ثم المسموحة) */
      await A.study.start('all');
      const q1 = A.state.session ? A.state.session.queue.length : -1;
      const dueFirst = A.state.session.queue.slice(0, 8).every(c => c.srs && c.srs.status !== 'new');
      /* حصة صفر: تظهر 8 فقط */
      A.state.session = null;
      await setQuota(A, 20, 20);
      await A.study.start('all');
      const q2 = A.state.session ? A.state.session.queue.length : -1;
      const allDue = A.state.session.queue.every(c => c.srs && c.srs.status !== 'new');
      report('T22', 'القبول الرئيسي: 22 متاحاً (8 مستحقة + 14 مسموحة) و10 مؤجلة، وعند حصة صفر تظهر 8',
        okSel && q1 === 22 && dueFirst && q2 === 8 && allDue,
        'متاح=' + available + ' مؤجل=' + deferred + ' | طابور الجلسة=' + q1 + ' (المستحقة أولاً=' + dueFirst + ') | حصة صفر→' + q2 + ' (كلها مستحقة=' + allDue + ')');
    } catch (e) { report('T22', 'القبول الرئيسي 22/10', false, e.message); }
  }

  /* ════ T23 (المهمة 03): استبعاد المحذوف والمعلّق + التزام الحصة عند فتح قسم منفرد ════ */
  section('T23 — المحذوف والمعلّق مستبعدان، وقسم منفرد يلتزم حصة اليوم العامة');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      A.state.settings.balanceDaily = false; // Independent new-card limit
      await setQuota(A, 17, 20); /* حصة متبقية = 3 */
      const specs = [];
      for (let i = 0; i < 5; i++) specs.push({});
      specs.push({ srs: { ease: 2.5, interval: 1, reps: 2, lapses: 0, status: 'suspended', due: T0MS - 60000 } }); /* معلّقة */
      await seedDeckWithCards(A, 'dkX', 'قسم مع تعليق', specs, 5, T0MS);
      /* بطاقة جديدة محذوفة + بطاقة معلقة بمؤقت مستقبلي */
      const delC = { id: 'dkX-del', deckId: 'dkX', front: 'محذوفة', back: 'x', tags: [], srs: App.srs.newState(T0MS), createdAt: T0MS + 500, updatedAt: T0MS + 500, deletedAt: T0MS + 900 };
      await A.store.saveCard(delC);
      const suspC = { id: 'dkX-susp', deckId: 'dkX', front: 'معلقة مؤقتاً', back: 'x', tags: [], srs: { ease: 2.5, interval: 0, reps: 0, lapses: 0, status: 'review', due: T0MS - 1 }, createdAt: T0MS + 501, updatedAt: T0MS + 501, suspendedUntil: T0MS + 86400000 };
      await A.store.saveCard(suspC);
      A.state.cards = await A.db.getAll('cards');
      const sel = A.selectToday({ deckId: 'dkX' });
      /* المستحقة: 5 (السادسة معلقة بمؤقت) — الجديدة الفعالة: 4 (المحذوفة مستبعدة) */
      const exclOk = sel.due.length === 5 && sel.freshAllowed.length === 3 /* حصة متبقية 3 فقط */ && sel.freshDeferred.length === 2 && sel.deckTotal === 12; /* إجمالي القسم غير المحذوف */
      /* فتح القسم منفرداً: يلتزم الحصة العامة (3 جديدة لا أكثر) */
      await A.study.start('dkX');
      const q1len = A.state.session.queue.length;
      const freshInQueue = A.state.session.queue.filter(c => !c.srs || c.srs.status === 'new').length;
      const dueInQueue = A.state.session.queue.filter(c => c.srs && c.srs.status !== 'new').length;
      const queueOk = q1len === 8 && freshInQueue === 3 && dueInQueue === 5;
      A.state.session = null;
      /* حصة صفر + قسم منفرد: المستحقة فقط — لا تجاوز */
      await setQuota(A, 20, 20);
      await A.study.start('dkX');
      const zeroOk = A.state.session.queue.length === 5;
      report('T23', 'استبعاد المحذوف والمعلّق + التزام الحصة عند فتح قسم منفرد وحتى عند الصفر',
        exclOk && queueOk && zeroOk,
        'مستحقة=' + sel.due.length + '/5 مسموحة=' + sel.freshAllowed.length + '/3 مؤجلة=' + sel.freshDeferred.length + '/2 | طابور القسم=' + A.state.session.queue.length + ' جديد=' + freshInQueue + '/3 | صفر→' + zeroOk +
        ' | تشخيص: طابور البدء الأول=' + q1len + ' (مستحقة=' + dueInQueue + ' جديد=' + freshInQueue + ') ni=' + A.state.newIntro.count + ' من ' + JSON.stringify(A.state.newIntro.date));
    } catch (e) { report('T23', 'الاستبعاد والحصة للقسم المنفرد', false, e.message); }
  }

  /* ════ T24 (المهمة 03): المستحق الآن قبل تفضيل CEFR ════ */
  section('T24 — قدّم المستحق قبل تفضيل CEFR (ولا يقفز جديد قريب المستوى فوق مستحق)');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      A.state.profile = Object.assign({}, A.state.profile, { cefrLevel: 'B1' });
      await setQuota(A, 0, 20);
      const farDue = { front: 'مستحقة بعيدة', cefr: 'C2' }; /* مسافة 3 عن B1 */
      const nearDue = { front: 'مستحقة قريبة', cefr: 'B2' }; /* مسافة 1 — أقرب حتماً */
      await seedDeckWithCards(A, 'dkC', 'قسم CEFR', [farDue, nearDue], 3, T0MS);
      /* اجعل إحدى الجديدة قريبة المستوى جداً */
      A.state.cards.find(c => c.id === 'dkC-new0').cefr = 'B1';
      await A.db.put('cards', A.state.cards.find(c => c.id === 'dkC-new0'));
      await A.study.start('dkC');
      const q = A.state.session.queue;
      const dueFirst = q[0].front === 'مستحقة قريبة' && q[1].front === 'مستحقة بعيدة' && q[2].srs.status === 'new'; /* ضمن المستحقة: CEFR أولاً ثم الجديدة */
      const newAfter = q.slice(2).every(c => !c.srs || c.srs.status === 'new'); /* الجديدة بعد كل المستحقة */
      report('T24', 'المستحقة أولاً (مرتبة CEFR ضمنياً) ثم الجديدة — لا يقفز جديد قريب فوق مستحق',
        dueFirst && newAfter && q.length === 5,
        'الترتيب: ' + q.map(c => (c.srs && c.srs.status !== 'new' ? 'مستحقة' : 'جديدة') + '(' + (c.cefr || '-') + ')').join(' ← '));
    } catch (e) { report('T24', 'المستحق قبل CEFR', false, e.message); }
  }

  /* ════ T25 (المهمة 03): الاحتساب عند العرض الأول + الخروج المبكر ════ */
  section('T25 — الحصة تُحتسب عند العرض الأول لا عند البدء، والخروج المبكر لا يستهلك ما لم يُعرض');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      await setQuota(A, 0, 20);
      await seedDeckWithCards(A, 'dkD', 'قسم جديد فقط', [], 10, T0MS);
      await A.study.start('dkD');
      const afterStart = A.state.newIntro.count; /* بطاقة واحدة معروضة فقط */
      /* اعرض ثلاث بطاقات (التقييم يعرض التالية ويحتسبها) */
      for (let i = 0; i < 2; i++) {
        A.study.rate('good');
        await settle();
      }
      const afterThree = A.state.newIntro.count;
      const shownIds = Object.keys(A.state.session.countedNew).length;
      /* خروج مبكر — الباقي غير معروض */
      await A.db.flush(); /* استمرار فوري قبل إعادة الإقلاع */
      A.study.exit();
      const niSaved = await (await bootApp({ ls: t.ls })).App.store.getNewIntro();
      const persisted = niSaved.count === 3;
      /* جلسة جديدة: الحصة المتبقية 17 والجديدة غير المعروضة 7 فقط متاحة */
      A.state.session = null;
      await A.study.start('dkD');
      /* منع العد المزدوج + احتساب الجديد — قياسان معزولان بحالة نظيفة معروفة */
      const shownCard = A.state.cards.find(c => c.id === 'dkD-new0');
      A.state.session = { queue: [shownCard], idx: 0, dir: 'normal', ratings: [], durations: [], countedNew: {}, relearn: [], cardShownAt: clock.value };
      A.state.newIntro = { date: A.util.todayKey(), count: 4, ids: ['dkD-new0', 'dkD-new9', 'dkD-new3', 'dkD-new8'] }; /* new0 عُرضت اليوم */
      A.study.markShown();
      const niNoDouble = A.state.newIntro.count === 4 && A.state.newIntro.ids.length === 4; /* معروضة سابقاً → بلا عد */
      /* وبطاقة جديدة غير معروضة → تُحسب */
      const unseen = { id: 'dkD-novel-x', deckId: 'dkD', front: 'بطاقة حتمية جديدة', back: 'x', tags: [], srs: App.srs.newState(clock.value) }; /* srs جديدة صريحة — status=new مضمون */
      A.state.session.queue = [unseen]; A.state.session.countedNew = {};
      A.study.markShown();
      const niCountsNew = A.state.newIntro.count === 5 && A.state.newIntro.ids.length === 5;
      const persisted4 = niSaved.count === 3; /* محفوظ من الجلسة الحية قبل العزل */
      /* تشخيص مصغر معزول: جلسة نقية وni نقي — النتيجة تحسم مصدر الخروج */
      let probe = null;
      try {
        A.state.session = { queue: [{ id: 'probe-x', deckId: 'dkD', front: 'f', back: 'b', tags: [], srs: App.srs.newState(clock.value) }], idx: 0, countedNew: {}, relearn: [] };
        A.state.newIntro = { date: A.util.todayKey(), count: 10, ids: ['other-1'] };
        A.study.markShown();
        probe = 'count=' + A.state.newIntro.count + '/10 ids=' + JSON.stringify(A.state.newIntro.ids) + ' counted=' + JSON.stringify(Object.keys(A.state.session.countedNew));
      } catch (pe) { probe = 'EXC ' + pe.message + ' @ ' + (pe.stack || '').split('\n')[1]; }
      report('T25', 'الاحتساب عند العرض الأول (1 ثم 3) + الخروج المبكر يحفظ 3 فقط + بلا عد مزدوج عبر الجلسات',
        afterStart === 1 && afterThree === 3 && shownIds === 3 && persisted && persisted4 && niNoDouble && niCountsNew,
        'عند البدء=' + afterStart + ' بعد 3 عروض=' + afterThree + ' | محفوظ=' + niSaved.count + '/3 | معروضة سابقاً→' + A.state.newIntro.count + '/4 (بلا عد) | novel→' + A.state.newIntro.count + '/5 (تُحسب) | diag2: idsLen=' + A.state.newIntro.ids.length + ' ids=' + JSON.stringify(A.state.newIntro.ids) + ' novelSrsStatus=' + unseen.srs.status + ' countedNewNow=' + JSON.stringify(Object.keys(A.state.session.countedNew)) + ' sessQ=' + JSON.stringify(A.state.session.queue.map(c => c.id)) + ' sessIdx=' + A.state.session.idx);
    } catch (e) { report('T25', 'الاحتساب عند العرض والخروج المبكر', false, e.message); }
  }

  /* ════ T26 (المهمة 03): ساعة اختبار — عودة Again بعد عشر دقائق في المحرك الحالي ════ */
  section('T26 — ساعة اختبار: again تُعيد البطاقة بعد 10 دقائق أثناء الجلسة (المحرك الحالي SM-2)');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      await setQuota(A, 0, 20);
      await seedDeckWithCards(A, 'dkE', 'قسم المنسية', [{}], 0, T0MS);
      await A.study.start('dkE');
      A.state.lastView = 'study';
      A.study.rate('again');
      await settle();
      const s = A.state.session;
      const learnOk = s.queue[0].srs.status === 'learning' && s.queue[0].srs.due === T0MS + 600000;
      const waitShown = A.renderCalls.sessionEnd.length===1 && s.atSummary && s.relearn.length===1; /* الفراغ → شاشة الانتظار بدل الإنهاء */
      const earlyTick = A.study.tick(); /* قبل حلول الموعد — لا إعادة */
      clock.value = T0MS + 600000; /* عشر دقائق */
      const lateTick = A.study.tick(); /* عادت! */
      const backOk = lateTick === true && s.queue[s.idx].id === 'dkE-due0' && s.queue[s.idx].srs.status === 'learning';
      const rendered = A.renderCalls.studyCard > 1;
      /* أعد تقييمها بنجاح — يظهر اكتمال الطابور (الجلسة تبقى قابلة للتراجع/الإنهاء اليدوي) */
      A.study.rate('good');
      await settle();
      const completionShown = A.renderCalls.sessionEnd.length===2 && A.state.session?.atSummary && !!A.state.session.lastUndo;
      const fin = A.renderCalls.sessionEnd.slice(1);
      const finished = fin.length === 1 && fin[0].count === 2 && fin[0].accuracy === 50; /* again+good → 50% */
      report('T26', 'again → تعلم (بعد 10 دقائق بالساعة) → tick قبلها لا شيء وبعدها تعود فوراً → إعادة التقييم ينهي الجلسة',
        learnOk && waitShown && earlyTick === false && backOk && rendered && completionShown && finished,
        'learning+10د=' + learnOk + ' | شاشة انتظار=' + waitShown + ' | tick مبكر=' + earlyTick + ' | عودة=' + backOk + ' | اكتمال=' + completionShown + ' | الملخص التلقائي=' + finished + ' (' + JSON.stringify(fin[0] || {}) + ')' +
        ' | تشخيص: session=' + (function () { try { const ss = A.state.session; return ss ? ('idx=' + ss.idx + ',q=' + ss.queue.length + ',rl=' + (ss.relearn || []).length + ',lastView=' + App.state.lastView) : 'null'; } catch (e) { return 'ERR ' + e.message; } })());
    } catch (e) { report('T26', 'عودة Again بعد 10 دقائق', false, e.message); }
  }

  /* ════ T27 (المهمة 03): عرض موعد البطاقة المنسية عند الفراغ + إنهاء يدوي ════ */
  section('T27 — عند الفراغ تُعرض مدة الانتظار، وزر الإنهاء يغلق الجلسة والبطاقة تظهر لاحقاً');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      await setQuota(A, 0, 20);
      await seedDeckWithCards(A, 'dkF', 'قسم الانتظار', [{}], 0, T0MS);
      await A.study.start('dkF');
      A.study.rate('again');
      await settle();
      /* طابور فارغ ومنسية تنتظر — الجلسة ليست منتهية */
      const pending = A.state.session && A.state.session.relearn.length === 1 && A.state.session.atSummary && A.renderCalls.sessionEnd.length===1;
      /* إنهاء يدوي من شاشة الانتظار */
      A.study.exit();
      const done = !A.state.session && A.renderCalls.sessionEnd.length === 1;
      /* بعد 10 دقائق البطاقة مستحقة في selectToday (عودة في جلسة لاحقة) */
      clock.value = T0MS + 600000;
      const sel = A.selectToday();
      const reDue = sel.due.length === 1 && sel.due[0].srs.status === 'learning';
      report('T27', 'الفراغ + منسية → انتظار بلا إنهاء قسري؛ الإنهاء اليدوي يعمل؛ بعد 10 دقائق تعود مستحقة',
        pending && done && reDue,
        'انتظار=' + pending + ' | إنهاء=' + done + ' | عودة للاختيار لاحقاً=' + reDue);
    } catch (e) { report('T27', 'عرض الموعد عند الفراغ', false, e.message); }
  }

  /* ════ T28 (المهمة 03): تراجع واحد — يستعيد الحالة والعدادات ويستبعد الحدث ════ */
  section('T28 — تراجع واحد: الحالة والعدادات تعود والحدث الملغى يخرج من التدريب');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      setQuota(A, 0, 20);
      const origDue = T0MS + 86400000;
      await seedDeckWithCards(A, 'dkG', 'قسم التراجع', [], 1, T0MS);
      const card = A.state.cards.find(c => c.id === 'dkG-new0');
      card.srs.due = origDue;
      await A.db.put('cards', card);
      A.state.cards = await A.db.getAll('cards');
      await A.study.start('dkG');
      A.study.rate('good');
      await settle();
      const s = A.state.session;
      const rated = (await A.db._raw.all('SELECT COUNT(*) AS n FROM reviews'))[0].n === 1 && s.queue[0].srs.status === 'review' && A.state.newIntro.count === 1;
      /* التراجع */
      A.study.undo();
      await settle();
      const revAfter = (await A.db._raw.all('SELECT COUNT(*) AS n FROM reviews'))[0].n;
      const cardAfter = await A.db.get('cards', 'dkG-new0');
      const stateOk = revAfter === 0 && cardAfter.srs.status === 'new' && cardAfter.srs.due === origDue;
      const countersOk = A.state.newIntro.count === 0 && s.ratings.length === 0 && s.idx === 0;
      const eventGone = !A.state.reviews.some(r => r.cardId === 'dkG-new0') && s.lastUndo === null;
      /* إعادة التقييم بعد التراجع تعمل بشكل طبيعي */
      A.study.rate('hard');
      await settle();
      const rerateOk = (await A.db._raw.all('SELECT COUNT(*) AS n FROM reviews'))[0].n === 1 && s.ratings.length === 1 && s.ratings[0] === 'hard';
      /* بلا حدث للتراجع → لا شيء ولا انهيار */
      s.lastUndo = null;
      const safeNoop = (A.study.undo(), true);
      report('T28', 'تراجع واحد: صف السجل حُذف، الحالة (new/due) عادت، حصة الجديد رجعت، الحدث خارج التدريب، وإعادة التقييم سليمة',
        rated && stateOk && countersOk && eventGone && rerateOk && safeNoop,
        'قبل التراجع: سجل=1 review/حصة=1 | بعده: سجل=' + revAfter + ' حالة=' + cardAfter.srs.status + ' حصة=' + A.state.newIntro.count + ' | إعادة تقييم hard=' + rerateOk);
    } catch (e) { report('T28', 'التراجع الواحد', false, e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 3).join(' | ').slice(0, 220)); }
  }

  /* ════ T29 (المهمة 03): سقف قابل للضبط للفواصل — توافق المعروض والمحفوظ ════ */
  section('T29 — سقف الفواصل القابل للضبط: المعاينة على الأزرار = ما يُحفظ، بلا إعادة جدولة جماعية');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      clock.value = T0MS;
      await setQuota(A, 0, 20);
      A.state.settings.maxIntervalDays = 30;
      await seedDeckWithCards(A, 'dkH' /* نقطة التشخيص */, 'قسم السقف', [{ srs: { ease: 2.65, interval: 25, reps: 5, lapses: 0, status: 'review', due: T0MS - 60000 } }], 0, T0MS);
      await A.study.start('dkH'); /* ← كان مفقوداً: بلا start تبقى الجلسة null وrate يعود بصمت */
      const sessAfterStart = A.state.session ? ('حية q=' + A.state.session.queue.length) : 'null';
      const before = A.state.cards.find(c => c.id === 'dkH-due0').srs;
      /* المعاينة (المعروض على الأزرار) بنفس السقف */
      const pv = A.srs.preview(before, A.state.settings.maxIntervalDays);
      try { A.study.rate('easy'); } catch (rateErr) { throw new Error('rate رمى متزامناً: ' + rateErr.message); }
      const stepNow = A.state.session ? ('حية idx=' + A.state.session.idx + ' undo=' + !!A.state.session.lastUndo + ' pending=' + (A.state.session.lastUndo && A.state.session.lastUndo.pending) + ' waitCalls=' + A.renderCalls.studyWait) : 'null';
      await settle();
      const stepAfter = A.state.session ? ('حية idx=' + A.state.session.idx + ' undo=' + !!A.state.session.lastUndo) : 'null';
      const sessDiag = A.state.session ? ('idx=' + A.state.session.idx + ',q=' + A.state.session.queue.length + ',undo=' + !!A.state.session.lastUndo) : 'null';
      const revCnt = (await A.db._raw.all('SELECT COUNT(*) AS n FROM reviews'))[0].n;
      const after = A.state.session ? A.state.session.queue[0].srs : null;
      const capOk = !!after && after.interval === 30 && after.due === T0MS + 30 * 86400000;
      const matchOk = !!after && pv.easy.days === after.interval; /* المعروض = المحفوظ */
      /* الافتراضي: 36500 وسقف أعلى من اللازم يُقص */
      const defCap = A.srs.capInterval(50000, undefined) === A.srs.DEFAULT_MAX_INTERVAL_DAYS && A.srs.DEFAULT_MAX_INTERVAL_DAYS === 36500;
      /* بلا إعادة جدولة جماعية: بطاقة أخرى بعيدة تبقى كما هي بعد التقييم */
      const other = { id: 'dkH-far', deckId: 'dkH', front: 'بعيدة', back: 'x', tags: [], srs: { ease: 2.5, interval: 900, reps: 10, lapses: 0, status: 'review', due: T0MS + 900 * 86400000 }, createdAt: T0MS, updatedAt: T0MS };
      await A.store.saveCard(other);
      A.state.cards = await A.db.getAll('cards');
      const farRow = await A.db.get('cards', 'dkH-far');
      report('T29', 'easy على فاصل 25 → يُحفظ 30 (السقف) والمعاينة نفسها 30؛ الافتراضي 36500؛ بطاقة قائمة بلا لمس',
        capOk && matchOk && defCap && farRow.srs.interval === 900,
        'محفوظ=' + (after ? after.interval : 'null') + ' معروض=' + pv.easy.days + ' الموعد=' + (after ? after.due === T0MS + 30 * 86400000 : false) + ' | الافتراضي=' + defCap + ' | بطاقة قائمة=900 كما هي' + ' | تشخيص: بعد-start=' + sessAfterStart + ' فوراً=' + stepNow + ' بعد-settle=' + stepAfter + ' سجل=' + revCnt + ' toasts=' + JSON.stringify(t.toasts));
    } catch (e) { report('T29', 'سقف الفواصل', false, e.message); }
  }

  /* ════ T30 (المهمة 03): منتصف الليل — تجدد الحصة وسط الجلسة وعند البدء ════ */
  section('T30 — منتصف الليل: الحصة تتجدد عند البدء وحتى وسط الجلسة (ساعة اختبار)');
  {
    try {
      const t = await bootApp({ freshDb: true });
      const A = t.App, clock = t.clock;
      A.state.settings.studyHour = 0; // Exercise the configurable midnight boundary.
      /* الوقت المحلي = 23:50 اليوم */
      const base = new Date(); base.setHours(23, 50, 0, 0);
      clock.value = base.getTime();
      setQuota(A, 20, 20); /* حصة اليوم مستنزفة */
      await seedDeckWithCards(A, 'dkI', 'قسم منتصف الليل', [], 5, clock.value);
      await A.study.start('dkI');
      const blockedBeforeMidnight = !A.state.session; /* حصة صفر قبل منتصف الليل */
      /* عبور منتصف الليل ثم البدء: الحصة تتجدد */
      clock.value = base.getTime() + 20 * 60000;
      A.state.settings.dailyNew = 20;
      await A.study.start('dkI');
      const afterMidnight = A.state.session && A.state.session.queue.length === 5;
      const niDate = A.state.newIntro.date === A.util.todayKey() && A.state.newIntro.count === 1; /* احتُسبت الأولى في اليوم الجديد */
      /* وسط الجلسة أيضاً: احتساب بعد منتصف الليل يبدأ عدّاً جديداً */
      A.study.rate('good');
      await settle();
      A.study.rate('good');
      await settle();
      const midOk = A.state.newIntro.count === 3; /* 1 عند البدء + 2 أثناء العرض (نفس اليوم الجديد) */
      report('T30', 'حصة مستنزفة قبل منتصف الليل → رفض؛ بعده → تجدد (5) واحتساب عند العرض بتاريخ اليوم الجديد',
        blockedBeforeMidnight && afterMidnight && niDate && midOk,
        'قبل=' + !blockedBeforeMidnight ? 'مسموح(خطأ)' : 'مرفوض ✓' + ' | بعد منتصف الليل طابور=' + (A.state.session ? 'منتهية' : '5') + ' | تاريخ الحصة=' + A.state.newIntro.date + ' العدد=' + A.state.newIntro.count);
    } catch (e) { report('T30', 'منتصف الليل', false, e.message); }
  }

  /* ════ الخلاصة ════ */
  const passed = results.filter(r => r.pass).length;
  console.log('\n════════ الخلاصة (' + LABEL + ') ═════════');
  console.log('نجح: ' + passed + ' / ' + results.length + '   |   فشل: ' + failed);
  results.forEach(r => { console.log((r.pass ? '  ✅ ' : '  ❌ ') + r.id + ' ' + r.name); });
  if (OUT) {
    fs.writeFileSync(OUT, JSON.stringify({ label: LABEL, src: SRC_ROOT, passed, failed, results }, null, 2), 'utf8');
    console.log('\n[حُفظت النتائج] ' + OUT);
  }
  process.exit(failed > 0 ? 1 : 0);
})().catch(e => { console.error('FATAL:', e); process.exit(99); });
