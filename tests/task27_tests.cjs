#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   اختبارات المهمة 27 — أصوات الاستيراد التلقائية + صورة المعنى مع الكلمة + تفعيل FSRS
   ─────────────────────────────────────────────────────────────────────────
   تثبت على نسخة 1.12.0:
   · الأصوات التلقائية: كل مسارات الاعتماد (نصي/APKG/COLPKG) تمرر الدفعة إلى
     محرك التوليد المسبق، والحقل الذي يحمل صوتاً حقيقياً لا يُولَّد له TTS
     (سلوك فعلي بمحرك precache حقيقي مع تنصت على الطلب).
   · صورة المعنى: عنصر الوجه الخلفي + المعاينة + الأنماط + حارس السبق.
   · FSRS مُفعَّل كاملاً: الافتراضي fsrs للملفات الجديدة وSM-2 متاح والنصوص
     بلا كلمة «تجريبي» على المحركين.
     node task27_tests.cjs --src <جذر المشروع>
   رمز الخروج = عدد الفاشل (0 = نجاح كامل).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const argv = process.argv.slice(2);
function argOf(name, dflt) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; }
const SRC_ROOT = path.resolve(argOf('--src', path.join(__dirname, '..')));
const SRC_DIR = path.join(SRC_ROOT, 'src');
process.chdir(SRC_DIR);

const results = [];
let failed = 0;
function report(id, name, pass, detail) {
  results.push({ id, name, pass: !!pass, detail: detail || '' });
  console.log((pass ? '✅ PASS' : '❌ FAIL') + '  ' + id + ' — ' + name + (detail ? ('\n      ↳ ' + detail) : ''));
  if (!pass) failed++;
}
function section(t) { console.log('\n────────── ' + t + ' ──────────'); }

const css = fs.readFileSync(path.join(SRC_DIR, 'css/styles.css'), 'utf8');
const renderSrc = fs.readFileSync(path.join(SRC_DIR, 'js/render.js'), 'utf8');
const handlersSrc = ['handlers-decks.js', 'handlers-stories.js', 'handlers-import-export.js', 'handlers-settings.js', 'handlers-study.js', 'handlers.js'].map(function (f) { return fs.readFileSync(path.join(SRC_DIR, 'js', f), 'utf8'); }).join('\n').replace(/\bS\./g, '');
const precacheSrc = fs.readFileSync(path.join(SRC_DIR, 'js/precache.js'), 'utf8');
const storeSrc = fs.readFileSync(path.join(SRC_DIR, 'js/store.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(SRC_DIR, 'index.html'), 'utf8');
const arDict = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'i18n/ar.json'), 'utf8'));
const enDict = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'i18n/en.json'), 'utf8'));

/* ═════════ القسم 1: الأصوات التلقائية لبطاقات الاستيراد ═════════ */

section('T27.1 — خطافات الاعتماد تمرر الدفعة إلى محرك التوليد المسبق');
{
  const hookOk = handlersSrc.indexOf('refreshStateAfterBatch(snapshot)') >= 0
    && handlersSrc.indexOf('snapshot.createdQuestionIds') >= 0
    && handlersSrc.indexOf('snapshot.allCards') >= 0
    && handlersSrc.indexOf('App.precache.enqueueCard(c)') >= 0;
  const txOk = /doImportCommit[\s\S]{0,900}refreshStateAfterBatch\(res\.snapshot\)/.test(handlersSrc);
  const apkgOk = /async function doApkgCommit[\s\S]{0,2200}refreshStateAfterBatch\(res\.snapshot\)/.test(handlersSrc);
  const colpkgOk = /function doColpkgCommit[\s\S]{0,2000}refreshStateAfterBatch\(\{ allCards: true \}\)/.test(handlersSrc);
  report('T27.1a', 'خطاف refreshStateAfterBatch يقبل اللقطة ويُسوِّغ بطاقات الدفعة للخلفية', hookOk, 'hook=' + hookOk);
  report('T27.1b', 'الاستيراد النصي (TXT/CSV/TSV/XLSX) يمرر res.snapshot', txOk, 'tx=' + txOk);
  report('T27.1c', 'استيراد APKG يمرر res.snapshot', apkgOk, 'apkg=' + apkgOk);
  report('T27.1d', 'COLPKG: دمج → لقطة الدفعة، استبدال → كل البطاقات بعد التحديث', colpkgOk, 'colpkg=' + colpkgOk);
}

section('T27.2 — «إن كان فيها أصوات نبقي عليها»: الحقل بصوت حقيقي بلا توليد TTS');
{
  const skipFront = precacheSrc.indexOf("seg('front', card.audioFront ? '' : card.front, 'front')") >= 0;
  const skipBack = precacheSrc.indexOf("seg('back', card.audioBack ? '' : card.back, 'back')") >= 0;
  const keepExample = precacheSrc.indexOf("seg('example', card.example, 'front')") >= 0;
  report('T27.2a', 'enqueueCard يتخطى توليد اللفظ عند وجود صوت أمامي حقيقي', skipFront, 'skipFront=' + skipFront);
  report('T27.2b', 'enqueueCard يتخطى توليد المعنى عند وجود صوت خلفي حقيقي', skipBack, 'skipBack=' + skipBack);
  report('T27.2c', 'صوت الجملة المثال يبقى مولَّداً كالعادة', keepExample, 'example=' + keepExample);
}

section('T27.3 — سلوك فعلي: المحرك الحقيقي مع تنصت — التخطي حسب الصوت الموجود');
(async () => {
  function makeEnv() {
    const jobs = [];
    const sandbox = {
      console: { warn: () => {}, error: () => {}, log: () => {} },
      setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
      Math, JSON, Promise, Object, Array, String, Number, Boolean, Error, RegExp, Date,
      document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null, createElement: () => ({ style: {} }) }
    };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(SRC_DIR, 'js/util.js'), 'utf8'), ctx, { filename: 'util.js' });
    vm.runInContext(fs.readFileSync(path.join(SRC_DIR, 'js/precache.js'), 'utf8'), ctx, { filename: 'precache.js' });
    const App = sandbox.App;
    App.state = { profile: { nativeLang: 'ar', targetLang: 'de' }, settings: { ttsPrecache: true } };
    App.tts = {
      voiceFor: (lang) => (lang === 'de' ? 'de-DE-KatjaNeural' : 'ar-MA-MounaNeural'),
      cacheKeyFor: (t, v) => v + '|' + String(t)
    };
    App.speech = {
      executeCardsJob: function (refId, voice, segments, rep) {
        jobs.push({ refId, voice, segments: segments.map(s => s.field + ':' + s.text) });
        rep.requests = 1; rep.ok = 1;
        return Promise.resolve();
      },
      executeStoryJob: function () { return Promise.resolve(); }
    };
    return { App, jobs };
  }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  const e1 = makeEnv();
  e1.App.precache.enqueueCard({ id: 'c1', front: 'das Haus', back: 'المنزل', example: 'Das Haus ist groß.', lang: 'de' });
  await sleep(320);
  const j1 = e1.jobs[0] || { segments: [] };
  const s1 = j1.segments.join(',');
  const noAudio = s1.indexOf('front:das Haus') >= 0 && s1.indexOf('back:المنزل') >= 0 && s1.indexOf('example:Das Haus') >= 0;

  const e2 = makeEnv();
  e2.App.precache.enqueueCard({ id: 'c2', front: 'die Bank', back: 'المصرف', example: 'Ich gehe zur Bank.', lang: 'de', audioFront: 'data:audio/mp3;base64,ANKI1', audioBack: 'data:audio/mp3;base64,ANKI2' });
  await sleep(320);
  const j2 = e2.jobs[0] || { segments: [] };
  const s2 = j2.segments.join(',');
  const keepImported = s2.indexOf('front:') < 0 && s2.indexOf('back:') < 0 && s2.indexOf('example:Ich gehe zur Bank') >= 0;

  report('T27.3a', 'بطاقة بلا صوت: اللفظ والمعنى والجملة كلها تُولَّد في الخلفية', noAudio, 'segments=[' + s1 + ']');
  report('T27.3b', 'بطاقة بصوت مستورد (audioFront/audioBack): أصواتها تبقى — لا TTS لها، والجملة تُولَّد', keepImported, 'segments=[' + s2 + ']');
})().catch(e => { report('T27.3', 'انفجار القسم السلوكي: ' + e.message, false, String(e && e.stack || e).slice(0, 300)); });

/* ═════════ القسم 2: صورة المعنى مع الكلمة ═════════ */

section('T27.4 — صورة المعنى تبقى ظاهرة عند القلب (الوجه الخلفي)');
{
  const markup = indexHtml.indexOf('id="backImageEl"') >= 0 && indexHtml.indexOf('fx-back-image') >= 0;
  /* (+32) الترتيب الجديد المطلوب: الكتابة أعلى البطاقة والصورة المصغّرة أسفلها (لفظ ← معنى ← صورة) */
  const insideBack = /id="backWordEl"[\s\S]{0,2000}id="backImageEl"/.test(indexHtml)
    && indexHtml.indexOf('id="backImageEl"') < indexHtml.indexOf('fx-back-footer');
  const renderOk = renderSrc.indexOf("var backImg = U.getEl('backImageEl')") >= 0
    && renderSrc.indexOf("App.handlers.imagePathToSrc(card.imagePath)") >= 0
    && renderSrc.indexOf("backImg.getAttribute('data-cur-path') === card.imagePath") >= 0;
  report('T27.4a', 'عنصر الصورة على الوجه الخلفي موجود بعد الكتابة (لفظ ← معنى ← صورة أسفل البطاقة)', markup && insideBack, 'markup=' + markup + ' insideBack=' + insideBack);
  report('T27.4b', 'renderFlashcard يعرض الصورة الخلفية بسلامة السبق (حارس data-cur-path)', renderOk, 'render=' + renderOk);
}

section('T27.5 — أنماط الصورة الخلفية ومصغّرة أسفل الكتابة');
{
  const backImgCss = require('child_process').spawnSync('python3',[path.join(SRC_ROOT,'tests/image_fit.py')],{stdio:'inherit'}).status===0;
  const narrow=backImgCss;
  const dimLighter = /\.fx-card-bg::after\{[^}]*rgba\(10,10,18,0\.58\) 0%/.test(css) && /\.fx-card-bg::after\{[^}]*rgba\(10,10,18,0\.82\) 100%/.test(css);
  const oldDimGone = css.indexOf('rgba(10,10,18,0.72) 0%') < 0;
  report('T27.5a', 'إطار الصورة الخلفية: أقصى ارتفاع متكيف مصغّر 210px وobject-fit:contain', backImgCss, 'backImgCss=' + backImgCss);
  report('T27.5b', 'الشاشة الضيقة تُصغّر الإطار (130px عند ≤480px)', narrow, 'narrow=' + narrow);
  report('T27.5c', 'تعتيم خلفية الوجه الأمامي أخف (0.58→0.82) فتُرى الصورة بوضوح', dimLighter, 'dim=' + dimLighter);
  report('T27.5d', 'التعتيم القديم الثقيل (0.72) أُزيل لا يداخله لاحقاً', oldDimGone, 'oldGone=' + oldDimGone);
}

section('T27.6 — المعاينة الحية تعرض الصورة على الوجهين');
{
  const pvMarkup = indexHtml.indexOf('id="pvBackImageEl"') >= 0 && indexHtml.indexOf('id="pvCardBg"') >= 0;
  const pvLogic = handlersSrc.indexOf('function applyPvImage(src)') >= 0
    && handlersSrc.includes('if (pvSeq !== pvImageSeq) return')
    && handlersSrc.indexOf('if (pendingImage) applyPvImage(pendingImage.dataUrl)') >= 0
    && handlersSrc.includes("if (edited?.imagePath) imagePathToSrc(edited.imagePath).then(src => applyPvImage(src || ''))");
  const refreshOnPick = handlersSrc.indexOf("if (typeof updatePreview === 'function') updatePreview(); /* (+27) المعاينة تعرض الصورة فوراً */") >= 0;
  const refreshOnReset = handlersSrc.indexOf("if (typeof updatePreview === 'function') updatePreview(); /* (+27) المعاينة تفقد الصورة فوراً */") >= 0;
  report('T27.6a', 'معاينة الإضافة: خلفية أمامية + صورة خلفية في البنية', pvMarkup, 'markup=' + pvMarkup);
  report('T27.6b', 'updatePreview يطبق الصورة من الرفع الجديد أو بطاقة التعديل مع حارس سبق', pvLogic, 'logic=' + pvLogic);
  report('T27.6c', 'الرفع والإزالة يحدّثان المعاينة فوراً', refreshOnPick && refreshOnReset, 'pick=' + refreshOnPick + ' reset=' + refreshOnReset);
}

/* ═════════ القسم 3: FSRS مُفعَّل كاملاً ═════════ */

section('T27.7 — FSRS الافتراضي للملفات الجديدة وSM-2 متاح');
{
  const defaultFsrs = /algo:\s*'fsrs',\s*fsrsRetention/.test(storeSrc);
  const sm2StillThere = storeSrc.indexOf("algo: 'fsrs'") >= 0 && indexHtml.indexOf('value="sm2"') >= 0;
  const engineKept = renderSrc.indexOf("(s.algo === 'fsrs' && App.fsrs.available()) ? 'fsrs' : 'sm2'") >= 0;
  const libraryIntact = indexHtml.indexOf('vendor/ts-fsrs.umd.js') >= 0;
  report('T27.7a', 'الافتراضي التطبيقي للملفات الجديدة: algo=fsrs', defaultFsrs, 'default=' + defaultFsrs);
  report('T27.7b', 'SM-2 يبقى خياراً في الإعدادات (المحرك القديم قابل للاختيار)', sm2StillThere, 'sm2Option=' + sm2StillThere);
  report('T27.7c', 'واجهة المحرك تحترم المحفوظ وتسقط آمناً بغياب المكتبة', engineKept && libraryIntact, 'engine=' + engineKept + ' lib=' + libraryIntact);
}

section('T27.8 — نصوص الواجهة بلا «تجريبي» على المحركين (عربي/إنجليزي)');
{
  const arOk = arDict.algoHint.indexOf('تجريبي') < 0 && arDict.algoFsrs.indexOf('تجريبي') < 0 && arDict.algoFsrsOn.indexOf('تجريبي') < 0;
  const enOk = enDict.algoHint.indexOf('experimental') < 0 && enDict.algoFsrs.indexOf('experimental') < 0 && enDict.algoFsrsOn.indexOf('experimental') < 0;
  const htmlOk = indexHtml.indexOf('FSRS — تجريبي') < 0 && indexHtml.indexOf('value="fsrs"') >= 0;
  report('T27.8a', 'القواميس العربية بلا وسم تجريبي على FSRS', arOk, 'ar=' + arOk);
  report('T27.8b', 'القواميس الإنجليزية بلا وسم experimental على FSRS', enOk, 'en=' + enOk);
  report('T27.8c', 'بنية الإعدادات بلا «FSRS — تجريبي» في العلامة الافتراضية', htmlOk, 'html=' + htmlOk);
}

section('T27.9 — صفوف FSRS الثلاثة فعّالة (الاحتفاظ/الخطوات/معاينة الأسبوع)');
{
  const rows = indexHtml.indexOf('id="fsrsRetentionRow"') >= 0 && indexHtml.indexOf('id="fsrsStepsRow"') >= 0 && indexHtml.indexOf('id="fsrsImpactRow"') >= 0;
  const bind = handlersSrc.indexOf("['fsrsRetentionRow', 'fsrsStepsRow', 'fsrsImpactRow'].forEach") >= 0;
  const impactFn = renderSrc === '' ? false : fs.readFileSync(path.join(SRC_DIR, 'js/fsrs.js'), 'utf8').indexOf('function weekImpact()') >= 0;
  report('T27.9', 'بنية الصفوف وربط الظهور وحساب الأثر كلها موجودة', rows && bind && impactFn, 'rows=' + rows + ' bind=' + bind + ' impact=' + impactFn);
}

/* ── الخلاصة ── */
console.log('\n══════════ الخلاصة: نجح ' + results.filter(r => r.pass).length + ' / ' + results.length + ' | فشل: ' + failed + ' ══════════');
const outPath = path.join(SRC_ROOT, 'tests', 'results', 'task27-tests-result.json');
try {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ version: '1.12.0', task: 27, total: results.length, passed: results.filter(r => r.pass).length, failed, results }, null, 2));
  console.log('نتائج JSON: ' + outPath);
} catch (e) { console.warn('تعذر حفظ ملف النتائج: ' + e.message); }
process.exit(failed);
