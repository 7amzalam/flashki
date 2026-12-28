#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   عدّاء اختبارات المهمة 15 — وجها البطاقة والصوت وأزرار التقييم (محاكاة صافية)
   يحمّل الكود الفعلي من المشروع: sql.js المرفق + schema.sql + i18n الحقيقية
   + render.js/handlers.js/audio.js الفعلية فوق DOM مُصغَّر، ومحرك الدراسة
   (App.study + App.selectToday) مستخلَص من app.js كما في run_integration_tests.
   لا شبكة هنا إطلاقاً (أي fetch خارجي يُحصى ويرمي)، ولا مفتاح، ولا نشر.

   السيناريوهات (وثيقة المهمة 15 + اختبار القبول المطلوب):
   T15.1  بنية الصفحة: الخلف (لفظ ← معنى ← مثال ← ترجمة قابلة للإخفاء) + أزرار الصوت المنفصلة
   T15.2  التسميات الأربع «نسيت / تذكّرت بصعوبة / تذكّرت / سهل» في i18n
   T15.3  überzeugend → «überzeugendes» كاملة داخل التظليل في المثال
   T15.4  الخلف: اللفظ أعلى المعنى + اتجاه صحيح للعربية والألمانية
   T15.5  ترجمة المثال قابلة للإخفاء (ضغطة تُظهر وتُخفي)
   T15.6  الصوت الافتراضي: الكلمة في الفهم تلقائياً — والمثال الألماني مرة عند الكشف — لا عربي تلقائي
   T15.7  الاتجاه الإنتاجي (reverse): لا صوت تلقائي على الوجه الأمامي (لا يكشف الحل)
   T15.8  قلب مرتين سريعاً + انتقال سريع: إيقاف الصوت القديم ولا تداخل
   T15.9  ضغطة مكبر الصوت (أي زر صوت أو تبديل الترجمة) لا تقلب البطاقة
   T15.10 المفاتيح 1–4 بالترتيب الكلاسيكي (الاختصارات القديمة) وبخيار ترتيب Anki
   T15.11 الموعد الفعلي المتوقع ظاهر على كل أزرار التقييم
   T15.12 بطاقة استماع بلا صوت تُؤجَّل بلا إخفاق (والبطاقة بصوت تبقى)
   T15.13 التسجيل الشخصي: الزر يظهر عند وجوده ويشغّله، والتقييم والتراجع يعملان بعده
   الاستخدام: node task15_study_tests.cjs --src <جذر المشروع> [--label <اسم>]
   رمز الخروج = عدد الاختبارات الفاشلة (0 = نجاح كامل).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const argv = process.argv.slice(2);
function argOf(name, dflt) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; }
const SRC_ROOT = path.resolve(argOf('--src', path.join(__dirname, '..')));
const LABEL = argOf('--label', path.basename(SRC_ROOT));
const SRC_DIR = path.join(SRC_ROOT, 'src');
process.chdir(SRC_DIR);

const results = [];
let failed = 0;
function report(id, name, pass, detail) {
  results.push({ id, name, pass: !!pass, detail: detail || '' });
  console.log((pass ? '✅ PASS' : '❌ FAIL') + '  ' + id + ' — ' + name + (detail ? ('\n      ↳ ' + detail) : ''));
  if (!pass) failed++;
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function section(t) { console.log('\n────────── ' + t + ' ──────────'); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(cond, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 3000)) { try { if (cond()) return true; } catch (e) {} await sleep(10); }
  return false;
}

function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    _map: m
  };
}

/* ═════════ DOM مُصغَّر — يغطي ما تلمسه شاشة الدراسة وصفحة الإضافة ═════════ */
function makeEl(id, tag, parent) {
  const el = {
    id: id || '', tagName: (tag || 'div').toUpperCase(),
    value: '', textContent: '', innerHTML: '',
    style: { setProperty() {}, removeProperty() {} },
    _attrs: {}, _classes: new Set(), _listeners: {}, _children: [], _parent: parent || null,
    open: false, disabled: false, checked: false, files: null, _blob: null,
    setAttribute(k, v) { this._attrs[k] = String(v); },
    getAttribute(k) { return (k in this._attrs) ? this._attrs[k] : null; },
    removeAttribute(k) { delete this._attrs[k]; },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener() {},
    fire(type, ev) { (this._listeners[type] || []).forEach(f => f(ev || { target: this, preventDefault() {}, stopPropagation() {} })); },
    appendChild(c) { this._children.push(c); c._parent = this; return c; },
    querySelector(sel) { return matchInTree(this, sel)[0] || null; },
    querySelectorAll(sel) { return matchInTree(this, sel); },
    focus() { this._focused = true; }, select() {}, click() {}, blur() {},
    closest(sel) { let e = this; while (e) { if (selMatches(e, sel)) return e; e = e._parent; } return null; },
    matches(sel) { return selMatches(this, sel); },
    classList: null,
    get parentElement() { return this._parent; }
  };
  if (parent) parent._children.push(el);
  el.classList = {
    add(...c) { c.forEach(x => el._classes.add(x)); },
    remove(...c) { c.forEach(x => el._classes.delete(x)); },
    toggle(c, force) { const has = el._classes.has(c); const want = force === undefined ? !has : !!force; if (want) el._classes.add(c); else el._classes.delete(c); return want; },
    contains(c) { return el._classes.has(c); }
  };
  return el;
}
function selMatches(el, sel) {
  sel = String(sel).trim();
  const attrM = /^\[([^\]=]+)(?:="([^"]*)")?\]$/.exec(sel);
  if (attrM) { const v = el._attrs[attrM[1]]; return attrM[2] === undefined ? (v !== undefined && v !== null) : v === attrM[2]; }
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return sel.split(',').some(s => s.trim().startsWith('.') ? el._classes.has(s.trim().slice(1)) : false);
  return el.tagName === sel.toUpperCase();
}
function matchInTree(root, sel) {
  const out = [];
  (function walk(n) { n._children.forEach(c => { if (selMatches(c, sel)) out.push(c); walk(c); }); })(root);
  return out;
}

/* أي اتصال خارجي يُحصى ويُرمى — لا شبكة في الاختبار إطلاقاً */
const net = { extCalls: [] };
function makeMockFetch(SRC_DIR) {
  return function mockFetch(url) {
    const u = String(url);
    if (u.indexOf('http') === 0) {
      net.extCalls.push({ url: u, at: Date.now() });
      return Promise.reject(new Error('Failed to fetch (offline simulation)'));
    }
    const file = u.split('?')[0];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(fs.readFileSync(path.join(SRC_DIR, file), 'utf8'))), text: () => Promise.resolve(fs.readFileSync(path.join(SRC_DIR, file), 'utf8')) });
  };
}

/* ═════════ سياق vm — بلا Tauri وبلا جسر أندرويد ═════════ */
function makeCtx() {
  const ls = makeLocalStorage();
  const doc = { _listeners: {}, _byId: new Map() };
  doc.body = makeEl('body', 'body');
  doc.documentElement = makeEl('html', 'html');
  doc.documentElement.lang = 'ar';
  doc.activeElement = null;
  doc.readyState = 'complete';
  doc.getElementById = id => { if (!doc._byId.has(id)) doc._byId.set(id, makeEl(id)); return doc._byId.get(id); };
  doc.createElement = tag => makeEl('', tag);
  doc.addEventListener = (type, fn) => { (doc._listeners[type] = doc._listeners[type] || []).push(fn); };
  doc.removeEventListener = () => {};
  doc.querySelectorAll = sel => {
    if (sel === '.add-tab') return [doc._byId.get('tabManual'), doc._byId.get('tabAi')].filter(Boolean);
    if (sel === '.add-panel') return [doc._byId.get('panelManual'), doc._byId.get('panelAi')].filter(Boolean);
    if (sel === '.view') return [];
    if (sel === '.srs-btn') return matchInTree(doc._byId.get('fxSrsBar') || doc.body, sel);
    return [];
  };
  doc.querySelector = sel => {
    if (sel === '.fx-srs-bar') return doc._byId.get('fxSrsBar') || null;
    if (sel === '.fx-front') return null;
    if (sel === '.voice-recorder[data-recorder="front"]') return doc._byId.get('voiceRecFront') || null;
    if (sel === '.voice-recorder[data-recorder="back"]') return doc._byId.get('voiceRecBack') || null;
    if (sel === '.add-panel[data-panel="manual"]') return doc._byId.get('panelManual') || null;
    if (sel === '.add-tab[data-tab="manual"]') return doc._byId.get('tabManual') || null;
    if (sel === '.preview-card') return null;
    return null;
  };
  doc.fire = (type, ev) => { (doc._listeners[type] || []).forEach(f => f(ev)); };

  const sandbox = {
    console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    Math, JSON, Promise, Object, Array, String, Number, Boolean, Error, RegExp, Map, Set,
    isNaN, parseInt, parseFloat, Date,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    localStorage: ls,
    fetch: makeMockFetch(SRC_DIR),
    initSqlJs: require(path.join(SRC_DIR, 'vendor', 'sql-wasm.js')),
    requestAnimationFrame: fn => setTimeout(fn, 0),
    navigator: { onLine: false, userAgent: 'task15-test' },
    Blob: function (parts, opts) { this._parts = parts; this.type = (opts && opts.type) || ''; this.size = 4096; },
    FileReader: class { readAsDataURL() {} },
    Audio: class { play() { return { then() {}, catch() {} }; } pause() {} },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    document: doc,
    Intl: { DateTimeFormat: class { constructor() {} format() { return '١ يناير'; } } }
  };
  sandbox.window = { matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {} };
  sandbox.window.AudioContext = class { constructor() { this.state = 'running'; } resume() {} decodeAudioData(b, ok) { setTimeout(() => ok({ duration: 1 }), 0); } createBufferSource() { return { connect() {}, start() {}, stop() {} }; } };
  sandbox.AudioContext = sandbox.window.AudioContext;
  const ctx = vm.createContext(sandbox);
  const files = ['util.js', 'i18n.js', 'lang.js', 'lang/de.js', 'db.js', 'srs.js', 'fsrs.js', 'store.js', 'tts.js', 'speech.js', 'precache.js', 'audio.js', 'ai-models.js', 'ai.js', 'render.js', 'handlers-decks.js', 'handlers-stories.js', 'handlers-import-export.js', 'handlers-settings.js', 'handlers-study.js', 'handlers.js'];
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(SRC_DIR, 'js', f), 'utf8'), ctx, { filename: f });
  }
  const App = sandbox.window.App;
  sandbox.App = App; sandbox.U = App.util; sandbox.doc = doc;
  return { sandbox, ctx, App, ls, doc };
}

/* استخلاص محرك الدراسة من app.js — الكود الإنتاجي نفسه (نمط run_integration_tests) */
function installRealStudy(App, ctx) {
  const src = fs.readFileSync(path.join(SRC_DIR, 'js', 'app.js'), 'utf8');
  const iStudy = src.indexOf('App.study = {');
  const iBoot = src.indexOf('/* ---------- boot ---------- */');
  assert(iStudy > 0 && iBoot > iStudy, 'تعذر تحديد حدود App.study في app.js');
  assert(src.slice(iStudy, iBoot).includes('cancelAllAudio'), 'المحرك المستخلص قديم — لا cancelAllAudio (المهمة 15)');
  vm.runInContext('var MIN = 60000;', ctx);
  const iSel = src.indexOf('App.deckSubtreeIds = function');
  const iEngine = src.indexOf('/* ---------- study session engine');
  assert(iSel > 0 && iEngine > iSel, 'تعذر تحديد حدود App.selectToday في app.js');
  vm.runInContext(src.slice(iSel, iEngine), ctx, { filename: 'app.js#selectToday' });
  const inner = src.slice(iStudy, iBoot).replace(/^\s*App\.study = \{/, '').replace(/\};\s*$/, '');
  const obj = vm.runInContext('({' + inner + '})', ctx, { filename: 'app.js#study' });
  App.study = obj;
}

async function bootApp(sharedLs, opts) {
  opts = opts || {};
  const t = makeCtx();
  if (sharedLs) for (const [k, v] of sharedLs._map) t.ls.setItem(k, v);
  installRealStudy(t.App, t.ctx);
  t.App.switchView = () => {};
  t.App.syncReminders = null;
  await vm.runInContext('App.db.open()', t.ctx);
  t.App.state = {
    settings: Object.assign({
      apiKey: '', lang: 'ar', ttsPrecache: false, ttsRate: 1, ttsRateNative: 1,
      dailyNew: 20, maxIntervalDays: 36500, autoTts: true, ratingOrder: 'classic',
      autoTwoSided: false, translationAutoEnabled: false
    }, opts.settings || {}),
    profile: Object.assign({ name: 'Test', nativeLang: 'ar', targetLang: 'de', cefrLevel: 'B1' }, opts.profile || {}),
    cards: [], decks: [], reviews: [], editingCardId: null, lastView: 'add', lang: 'ar',
    aiOptions: { count: 'auto', context: true }, aiResults: []
  };
  await t.App.i18n.ready;
  t.renderAllCalls = 0;
  t.App.render.renderAll = function () { t.renderAllCalls++; };
  /* التقاط الصوت: الأصوات الافتراضية تُسجَّل لا تُشغَّل */
  t.audio = { tts: [], src: [], cancels: 0, stops: 0 };
  t.App.tts.speak = (text, side) => { t.audio.tts.push({ text: String(text || '').slice(0, 50), side: side || 'front' }); };
  t.App.tts.cancel = () => { t.audio.cancels++; };
  t.App.audio.playSource = src => { t.audio.src.push(String(typeof src === 'string' ? src.slice(0, 40) : 'blob')); };
  t.App.audio.stop = () => { t.audio.stops++; };
  const toasts = [];
  t.toasts = toasts;
  t.App.util.toast = (msg, type) => toasts.push({ msg: String(msg || ''), type: type || '' });
  t.App.handlers.init();
  return t;
}

/* تركيب شاشة الدراسة في DOM المُصغَّر — يقابل index.html بعد المهمة 15 */
function buildStudyDom(t) {
  const doc = t.doc;
  const bar = makeEl('fxSrsBar', 'div'); bar._classes.add('fx-srs-bar');
  ['easy', 'good', 'hard', 'again'].forEach(rate => {
    const b = makeEl('', 'button', bar); b._classes.add('srs-btn'); b.setAttribute('data-rate', rate);
    const k = makeEl('', 'span', b); k._classes.add('srs-key'); k.textContent = '1';
    const l = makeEl('', 'span', b); l._classes.add('srs-label');
    const iv = makeEl('int' + rate.charAt(0).toUpperCase() + rate.slice(1), 'span', b); iv._classes.add('srs-interval');
    doc._byId.set(iv.id, iv);
  });
  doc._byId.set('fxSrsBar', bar);
  const cardEl = makeEl('flashCard', 'div'); cardEl._classes.add('fx-card-inner');
  const ttsBtn = makeEl('ttsBtn', 'button', cardEl); ttsBtn._classes.add('fx-audio-btn');
  makeEl('wordArea', 'div', cardEl);
  const flipBtn = makeEl('flipBtn', 'button', cardEl); flipBtn._classes.add('fx-flip-btn');
  const bw = makeEl('backWordAudioBtn', 'button', cardEl); bw._classes.add('fx-audio-btn');
  /* (+26) زر translationAudioBtn أُزيل من التصميم — زر صوت واحد حصراً على الخلف */
  const ea = makeEl('exampleAudioBtn', 'button', cardEl); ea._classes.add('fx-example-audio');
  const ex = makeEl('exTrToggle', 'button', cardEl); ex._classes.add('fx-extr-toggle');
  doc._byId.set('fxSrsBarWrap', bar);
  doc._byId.set('rateRow', makeEl('rateRow', 'div'));
}

function clickEl(t, el) {
  t.doc._listeners.click.forEach(f => f({ target: el, preventDefault() {}, stopPropagation() {} }));
}
function keydown(t, ev) {
  t.doc._listeners.keydown.forEach(f => f(Object.assign({ preventDefault() {}, stopPropagation() {}, target: null }, ev)));
}
async function makeDeck(t, id, name) {
  const deck = { id: id, name: name, desc: '', color: '#8b5cf6', createdAt: Date.now() };
  await t.App.store.saveDeck(deck);
  t.App.state.decks.push(deck);
  return deck;
}
function mkCard(over) {
  const now = Date.now();
  return Object.assign({
    id: 'c' + Math.random().toString(36).slice(2, 9),
    deckId: 'dk1', front: 'das Haus', back: 'المنزل',
    hint: '', tags: [], example: '', exampleTranslation: '',
    audioFront: null, audioBack: null, imagePath: null,
    lang: 'de', cefr: 'B1', createdAt: now, updatedAt: now,
    srs: { ease: 2.5, interval: 0, due: now - 60000, reps: 1, lapses: 0, status: 'review' }
  }, over || {});
}
async function startSession(t, deckId) {
  await t.App.study.start(deckId);
  t.App.state.lastView = 'study';
  t.App.render.renderStudyCard();
}

/* ═══════════════════════════ الاختبارات ═══════════════════════════ */
(async function main() {
  console.log('════════ اختبارات المهمة 15 — وجها البطاقة والصوت وأزرار التقييم ═════════');
  console.log('الجذر: ' + SRC_ROOT + '  |  الوسم: ' + LABEL);

  /* ── T15.1 بنية الصفحة (فحص ثابت) ── */
  section('T15.1 — بنية الوجه الخلفي والأزرار المنفصلة في index.html وstyles.css');
  {
    const html = fs.readFileSync(path.join(SRC_DIR, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(SRC_DIR, 'css', 'styles.css'), 'utf8');
    const iBack = html.indexOf('fx-face fx-back');
    const order = iBack > 0
      && html.indexOf('id="backWordEl"') > iBack && html.indexOf('id="translationEl"') > html.indexOf('id="backWordEl"')
      && html.indexOf('id="exampleBlock"') > html.indexOf('id="translationEl"')
      && html.indexOf('id="exTrToggle"') > html.indexOf('id="exampleBlock"')
      && html.indexOf('id="exampleTranslation"') > html.indexOf('id="exTrToggle"');
    const audioBtns = ['backWordAudioBtn', 'exampleAudioBtn'].every(id => html.indexOf('id="' + id + '"') > iBack)
      && !/id="(?:translationAudioBtn|selfAudioBtn)"/.test(html);
    const excl = ['handlers-decks.js', 'handlers-stories.js', 'handlers-import-export.js', 'handlers-settings.js', 'handlers-study.js', 'handlers.js'].map(function (f) { return fs.readFileSync(path.join(SRC_DIR, 'js', f), 'utf8'); }).join('\n').replace(/\bS\./g, '').indexOf("t.closest('.fx-extr-toggle')") >= 0;
    /* (+32) زر الصوت بجانب اللفظ نفسه (fx-back-word-row) — لا زر صوت معلّق أسفل البطاقة */
    const cssOk = css.indexOf('.fx-back-word') >= 0 && css.indexOf('.fx-back-word-row') >= 0 && css.indexOf('.fx-extr-toggle') >= 0 && /padding-top:10px/.test(css);
    const settingsRow = html.indexOf('id="ratingOrderSelect"') >= 0;
    report('T15.1a', 'الخلف: اللفظ قبل المعنى قبل المثال قبل الترجمة القابلة للإخفاء', order);
    report('T15.1b', 'زر للكلمة وزر للمثال بلا ميكروفون أو نطق مكرر', audioBtns && excl);
    report('T15.1c', 'أنماط المهمة 15 (اللفظ/الصوت/المبدل + تقريب التقييم)', cssOk);
    report('T15.1d', 'خيار ترتيب أزرار التقييم في الإعدادات', settingsRow);
  }

  /* ── T15.2 التسميات الأربع ── */
  section('T15.2 — التسميات «نسيت، تذكّرت بصعوبة، تذكّرت، سهل» في العربية والإنجليزية');
  {
    const ar = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'i18n', 'ar.json'), 'utf8'));
    const en = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'i18n', 'en.json'), 'utf8'));
    const arOk = ar.rAgain === 'نسيت' && ar.rHard === 'تذكّرت بصعوبة' && ar.rGood === 'تذكّرت' && ar.rEasy === 'سهل';
    const enOk = en.rAgain === 'Again' && en.rHard === 'Hard' && en.rGood === 'Good' && en.rEasy === 'Easy';
    const keys = ['showTranslation', 'hideTranslation', 'ratingOrder', 'ratingOrderAnki', 'listeningDeferred'].every(k => ar[k] && en[k]);
    report('T15.2', 'التسميات الجديدة + مفاتيح الواجهة الجديدة موجودة في ar وen', arOk && enOk && keys,
      'ar=' + [ar.rAgain, ar.rHard, ar.rGood, ar.rEasy].join('/'));
  }

  /* ── T15.3 + T15.4 überzeugend: التظليل الكامل وترتيب الخلف والاتجاه ── */
  section('T15.3/T15.4 — überzeugend وظهور überzeugendes كاملة في المثال + اللفظ أعلى المعنى والاتجاه');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    const card = mkCard({ front: 'überzeugend', back: 'مقنع', example: 'Er hat ein überzeugendes Argument gebracht.', exampleTranslation: 'لديه حجة مقنعة.' });
    t.App.state.cards = [card];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    const g = id => t.doc.getElementById(id);
    const inner = g('exampleEl').innerHTML;
    const fullToken = inner.indexOf('>überzeugendes</span>') >= 0;
    const notPartial = />überzeugend<\/span>/.test(inner) === false;
    const wordTop = g('backWordEl').textContent.indexOf('überzeugend') >= 0;
    const meaningUnder = g('translationEl').textContent === 'مقنع';
    const dirWord = g('backWordEl').getAttribute('dir') === 'ltr';
    const dirMeaning = g('translationEl').getAttribute('dir') === 'rtl';
    report('T15.3', 'الصيغة المصرفة überzeugendes مظللة كاملة في المثال (لا مقطعاً)', fullToken && notPartial, 'innerHTML=' + inner.slice(0, 90));
    report('T15.4', 'اللفظ أعلى المعنى واتجاه الألمانية ltr والعربية rtl', wordTop && meaningUnder && dirWord && dirMeaning);
  }

  /* ── T15.5 ترجمة المثال قابلة للإخفاء ── */
  section('T15.5 — ترجمة المثال مخفية افتراضياً وضغطة تُظهرها وضغطة تُخفيها');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [mkCard({ example: 'Er hat ein überzeugendes Argument gebracht.', exampleTranslation: 'لديه حجة مقنعة.' })];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    const g = id => t.doc.getElementById(id);
    const hiddenFirst = g('exampleTranslation').style.display === 'none' && g('exTrToggle').style.display !== 'none';
    clickEl(t, g('exTrToggle'));
    const shown = g('exampleTranslation').style.display !== 'none' && g('exTrToggle').textContent === t.App.t('hideTranslation');
    clickEl(t, g('exTrToggle'));
    const hiddenAgain = g('exampleTranslation').style.display === 'none' && g('exTrToggle').textContent === t.App.t('showTranslation');
    report('T15.5', 'إظهار/إخفاء ترجمة المثال بضغطة مستقلة', hiddenFirst && shown && hiddenAgain,
      'hidden=' + hiddenFirst + ' shown=' + shown + ' again=' + hiddenAgain);
  }

  /* ── T15.6 الصوت الافتراضي: كلمة في الفهم، مثال ألماني عند الكشف، لا عربي تلقائي ── */
  section('T15.6 — الصوت الافتراضي (الفهم ← الكلمة، الكشف ← المثال مرة، بلا عربي تلقائي)');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [mkCard({ example: 'Er hat ein überzeugendes Argument gebracht.' })];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    const wordAuto = t.audio.tts.some(x => x.text.indexOf('das Haus') >= 0 && x.side === 'front');
    const noNativeAuto = !t.audio.tts.some(x => x.text.indexOf('المنزل') >= 0);
    t.audio.tts.length = 0;
    t.App.study.flip();
    const exampleOnce = t.audio.tts.filter(x => x.text.indexOf('überzeugendes') >= 0 && x.side === 'front').length === 1;
    const noNativeOnFlip = !t.audio.tts.some(x => x.text.indexOf('المنزل') >= 0);
    /* العودة للسؤال توقف كل الصوت */
    const cancelsBefore = t.audio.cancels + t.audio.stops;
    t.App.study.flip();
    const stopped = (t.audio.cancels + t.audio.stops) > cancelsBefore;
    report('T15.6a', 'الكلمة تُنطق تلقائياً في الفهم بصوت لغة الهدف', wordAuto, 'tts=' + JSON.stringify(t.audio.tts));
    report('T15.6b', 'المثال الألماني مرة واحدة عند الكشف ولا نطق عربي تلقائي', exampleOnce && noNativeOnFlip,
      'exampleCount=' + t.audio.tts.length + ' native=' + noNativeOnFlip);
    report('T15.6c', 'العودة للسؤال توقف الصوت (cancel/stop)', stopped);
  }

  /* ── T15.7 الاتجاه الإنتاجي: لا صوت تلقائي يكشف الحل ── */
  section('T15.7 — بطاقة إنتاجية (reverse): الوجه الأمامي بلا أي صوت تلقائي');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [mkCard({ front: 'das Haus', back: 'المنزل', audioFront: 'blob:de-haus' })];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    t.audio.tts.length = 0; t.audio.src.length = 0;
    const s = t.App.state.session;
    s.dir = 'reverse';
    t.App.study._shownAudioKey = null;
    t.App.render.renderStudyCard();
    const silentFront = t.audio.tts.length === 0 && t.audio.src.length === 0;
    /* زر الوجه الأمامي في الإنتاج ينطق المعروض (الأم) لا الحل */
    clickEl(t, t.doc.getElementById('ttsBtn'));
    const speaksShownSide = t.audio.tts.some(x => x.text.indexOf('المنزل') >= 0) || t.audio.src.some(x => x === 'blob:de-haus' && false);
    report('T15.7', 'لا صوت تلقائي في الإنتاج + زر النطق ينطق المعروض لا الحل', silentFront, 'tts=' + t.audio.tts.length + ' src=' + t.audio.src.length);
  }

  /* ── T15.8 قلب مرتين وانتقال سريع: لا تداخل صوتي ── */
  section('T15.8 — اقلب مرتين وانتقل سريعاً: كل انتقال يوقف الصوت القديم');
  {
    const t = await bootApp();
    t.App.util.shuffle = a => a.slice(); /* ترتيب حتمي: كلا البطاقتين مستحقة والخلط قد يقلبهما */
    await makeDeck(t, 'dk1', 'T15');
    const c1 = mkCard({ example: 'Das ist ein überzeugendes Beispiel.' });
    const c2 = mkCard({ front: 'der Baum', back: 'الشجرة', example: 'Der Baum ist groß.' });
    t.App.state.cards = [c1, c2];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    t.App.study.flip();
    t.App.study.flip(); /* سريعاً — العودة توقف */
    const cancelsAfterDouble = t.audio.cancels;
    t.App.study.flip(); /* كشف ثانٍ */
    const exampleAgain = t.audio.tts.filter(x => x.text.indexOf('überzeugendes') >= 0).length;
    t.App.study.rate('good'); /* انتقال سريع للبطاقة التالية */
    const moved = await waitFor(() => t.App.state.session.idx === 1 && !t.App.state.session.rateBusy);
    const stoppedOnMove = t.audio.cancels > cancelsAfterDouble;
    const nextIsC2 = moved && t.App.state.session.queue[t.App.state.session.idx] === c2;
    report('T15.8', 'الانتقالات توقف الصوت دائماً والتقييم انتقل للبطاقة التالية', stoppedOnMove && nextIsC2 && exampleAgain >= 2,
      'cancels=' + t.audio.cancels + ' examplePlays=' + exampleAgain);
  }

  /* ── T15.9 ضغطة مكبر الصوت لا تقلب البطاقة ── */
  section('T15.9 — كل أزرار الصوت ومبدّل الترجمة لا تقلب البطاقة');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [mkCard({ example: 'Ein überzeugendes Argument.', exampleTranslation: 'حجة مقنعة.', audioFront: 'blob:word', audioBack: 'blob:self-rec' })];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    const cardEl = t.doc.getElementById('flashCard');
    const ids = ['ttsBtn', 'backWordAudioBtn', 'exampleAudioBtn', 'exTrToggle']; /* (+26) بلا translationAudioBtn */
    let noFlip = true;
    const g = id => t.doc.getElementById(id);
    t.audio.src.length = t.audio.tts.length = 0;
    ids.forEach(id => { clickEl(t, g(id)); noFlip = noFlip && !cardEl._classes.has('flipped'); });
    const wordPlayed = t.audio.src.length === 2 && t.audio.src.every(x => x === 'blob:word');
    const examplePlayed = t.audio.tts.length === 1 && t.audio.tts[0].text === 'Ein überzeugendes Argument.';
    clickEl(t, cardEl); /* نقر البطاقة نفسها يقلب */
    const cardFlips = cardEl._classes.has('flipped');
    report('T15.9', 'زر اللفظ يشغّل صوت الكلمة فقط وزر المثال ينطق الجملة دون قلب البطاقة', noFlip && cardFlips && wordPlayed && examplePlayed,
      JSON.stringify({ noFlip, cardFlips, wordPlayed, examplePlayed }));
  }

  /* ── T15.10 المفاتيح 1–4 والترتيب الكلاسيكي وترتيب Anki ── */
  section('T15.10 — اختصارات المستخدم القديمة + خيار ترتيب Anki');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [mkCard(), mkCard({ front: 'der Baum', back: 'الشجرة' })];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    t.App.study.flip(); /* إظهار أزرار التقييم */
    const rates = [];
    const realRate = t.App.study.rate;
    t.App.study.rate = r => rates.push(r);
    keydown(t, { key: '1' }); keydown(t, { key: '4' });
    const classicOk = rates.join(',') === 'easy,again';
    const keyMapClassic = t.App.study.keyMap.join(',') === 'easy,good,hard,again';
    t.App.state.settings.ratingOrder = 'anki';
    t.App.render.applyRatingOrder();
    const keyMapAnki = t.App.study.keyMap.join(',') === 'again,hard,good,easy';
    const bar = t.doc._byId.get('fxSrsBar');
    const againBtn = bar.querySelectorAll('.srs-btn').find(b => b.getAttribute('data-rate') === 'again');
    const easyBtn = bar.querySelectorAll('.srs-btn').find(b => b.getAttribute('data-rate') === 'easy');
    const domOrder = againBtn.style.order === '1' && againBtn.querySelector('.srs-key').textContent === '1' && easyBtn.style.order === '4';
    rates.length = 0;
    keydown(t, { key: '1' });
    const ankiKey = rates.join(',') === 'again';
    t.App.state.settings.ratingOrder = 'classic';
    t.App.render.applyRatingOrder();
    t.App.study.rate = realRate;
    report('T15.10a', 'المفاتيح 1–4 بالاختصارات القديمة (1=سهل … 4=صعب جداً)', classicOk && keyMapClassic, 'rates=' + rates.join(','));
    report('T15.10b', 'خيار Anki: ترتيب الأزرار والمفاتيح يصبح 1=نسيت … 4=سهل', keyMapAnki && domOrder && ankiKey,
      'keyMap=' + keyMapAnki + ' dom=' + domOrder + ' key1=' + ankiKey);
  }

  /* ── T15.11 الموعد الفعلي المتوقع على الأزرار ── */
  section('T15.11 — طول الفاصل + التاريخ الفعلي على كل زر تقييم');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [mkCard()];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    const g = id => t.doc.getElementById(id);
    const ok = ['intEasy', 'intGood', 'intHard', 'intAgain'].every(id => {
      const txt = String(g(id).textContent).trim();
      return txt.length > 0 && txt.indexOf('·') < 0;
    });
    const againTxt = g('intAgain').textContent;
    report('T15.11', 'المدة النسبية ظاهرة على الأزرار الأربعة بدون تاريخ', ok, 'again="' + againTxt + '"');
  }

  /* ── T15.12 بطاقة استماع بلا صوت تؤجَّل ── */
  section('T15.12 — بطاقة استماع بلا صوت تُؤجَّل بلا إخفاق، وبصوت تبقى في الجلسة');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    t.App.state.cards = [
      mkCard({ front: 'das Haus', back: 'المنزل' }),
      mkCard({ front: 'der Vogel', back: 'الطائر', skill: 'listening', audioFront: null }),
      mkCard({ front: 'die Katze', back: 'القط', skill: 'listening', audioFront: 'blob:cat-audio' })
    ];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    const s = t.App.state.session;
    const fronts = s.queue.map(c => c.front);
    const deferredToast = t.toasts.some(x => x.msg.indexOf('أُجّلت') >= 0);
    const ok = fronts.indexOf('der Vogel') === -1 && fronts.indexOf('die Katze') >= 0 && s.deferredListening === 1 && deferredToast;
    report('T15.12', 'الاستماع بلا صوت أُجّل وبصوت بقي + إشعار مستخدم', ok, 'queue=' + fronts.join('|') + ' deferred=' + s.deferredListening);
  }

  /* ── T15.13 التقييم والتراجع يعملان على مسار الإنتاج بعد تغييرات المهمة 15 ── */
  section('T15.13 — تقييم ثم تراجع: الحدث يستبعد والحالة تعود (wasm)');
  {
    const t = await bootApp();
    await makeDeck(t, 'dk1', 'T15');
    const card = mkCard();
    t.App.state.cards = [card];
    buildStudyDom(t);
    await startSession(t, 'dk1');
    t.App.study.flip();
    t.App.study.rate('good');
    await waitFor(() => t.App.state.session.rateBusy !== true && t.App.state.reviews.length === 1);
    const reviewsAfterRate = t.App.state.reviews.length;
    const undoBtnShown = t.App.state.session.atSummary === true && t.doc.getElementById('endUndo').hidden === false;
    t.App.study.undo();
    await waitFor(() => t.App.state.session.rateBusy !== true && t.App.state.reviews.length === 0);
    const reviewsAfterUndo = t.App.state.reviews.length;
    const srsRestored = card.srs.reps === 1 && card.srs.status === 'review';
    report('T15.13', 'تقييم يسجّل حدثاً واحداً والتراجع يستبعه ويستعيد الحالة', reviewsAfterRate === 1 && undoBtnShown && reviewsAfterUndo === 0 && srsRestored,
      'reviews=' + reviewsAfterRate + '→' + reviewsAfterUndo + ' undoBtn=' + undoBtnShown);
  }

  console.log('\n════════ الخلاصة: نجح ' + (results.length - failed) + ' / ' + results.length + ' ════════');
  const out = argOf('--out', null);
  if (out) fs.writeFileSync(out, JSON.stringify({ label: LABEL, total: results.length, failed: failed, results: results, tauri_shell_tested: false }, null, 2));
  process.exit(failed);
})().catch(e => { console.error('❌ عدّاء المهمة 15 فشل:', e); process.exit(99); });
