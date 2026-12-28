#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   تحقق توافق الواجهة العامة (handlers*) — بلا git وبلا تبعيات:
   يقارن مفاتيح App.<ns> في المجمِّع src/js/handlers.js مقابل لقطة ملتزمة
   (handlers_surface_snapshot.json) وُلِّدت من الأصل المفرد قبل التفكيك
   (166 مفتاحاً عبر 7 مساحات أسماء). يعمل في أي نسخة مفكوكة وفي CI.
   الاستخدام:
     node tests/handlers_surface_tests.cjs [--src <جذر المشروع>] [--update]
   --update يعيد توليد اللقطة من الكود الحالي (بعد مراجعة الفرق يدوياً).
   رمز الخروج = عدد الفروقات الفادحة (مفاتيح مفقودة أو تغيّر الشكل).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');

/* ── الوسائط ── */
const argv = process.argv.slice(2);
function argOf(name, dflt) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; }
const HAS_FLAG = n => argv.indexOf(n) >= 0;
const SRC_ROOT = path.resolve(argOf('--src', path.join(__dirname, '..')));
const COMPOSER = path.join(SRC_ROOT, 'src', 'js', 'handlers.js');
const SNAPSHOT = path.join(__dirname, 'handlers_surface_snapshot.json');
const NAMESPACES = ['handlers', 'txioUi', 'colpkgUi', 'apkgUi', 'apkgExportUi', 'updateAiModeUi', 'updateUI'];

/* ═════════ ماسح مفاتيح كائنات حرفية — متانة كافية لملف مولَّد منظّم ═════════
   يتخطى: تعليقات سطرية/كتلية، نصوص ' ' و " " و ` ` (مع ${} متداخل)،
   ورموز /…/ بحسب السياق. يعيد قائمة {key, kind, children}. */
function extractObjectAt(src, openBraceIdx) {
  /* يعيد {keys, end} — end = موضع بعد `}` الإغلاق (كي يتقدّم مؤشر المستوى الحاكم) */
  const keys = [];
  let i = openBraceIdx + 1;
  const n = src.length;
  const done = () => ({ keys, end: i });
  function skipWsComments() {
    for (;;) {
      while (i < n && /\s/.test(src[i])) i++;
      if (i + 1 < n && src[i] === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (i + 1 < n && src[i] === '/' && src[i + 1] === '*') { i += 2; while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
      return;
    }
  }
  function skipString(q) {
    i++;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (q === '`' && c === '$' && src[i + 1] === '{') {
        let depth = 1; i += 2;
        while (i < n && depth > 0) {
          const d = src[i];
          if (d === '{') depth++;
          else if (d === '}') depth--;
          else if (d === '\'' || d === '"') { skipString(d); continue; }
          else if (d === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; }
          else if (d === '/' && src[i + 1] === '*') { i += 2; while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; }
          i++;
        }
        continue;
      }
      if (c === q) { i++; return; }
      i++;
    }
  }
  function skipRegex() {
    i++;
    let inClass = false;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { i++; while (i < n && /[a-z]/.test(src[i])) i++; return; }
      else if (c === '\n') return;
      i++;
    }
  }
  skipWsComments();
  if (src[i] === '}') { i++; return done(); }
  for (;;) {
    skipWsComments();
    if (i >= n) break;
    if (src[i] === '}') { i++; break; }
    let key = null, computed = false;
    if (src[i] === '[') {
      computed = true;
      let depth = 1; i++;
      while (i < n && depth > 0) {
        const c = src[i];
        if (c === '\'' || c === '"' || c === '`') skipString(c);
        else { if (c === '[') depth++; else if (c === ']') depth--; i++; }
      }
      key = '<computed>';
    } else if (src[i] === '\'' || src[i] === '"' || src[i] === '`') {
      const start = i; skipString(src[i]); key = src.slice(start + 1, i - 1);
    } else if (src.slice(i, i + 3) === '...') {
      i += 3; let depth = 0;
      while (i < n) {
        const c = src[i];
        if (c === '\'' || c === '"' || c === '`') { skipString(c); continue; }
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') { if (depth === 0) break; depth--; }
        else if (c === ',' && depth === 0) break;
        i++;
      }
      keys.push({ key: '<spread>', kind: 'spread', children: null });
      if (src[i] === ',') { i++; continue; }
      continue;
    } else {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i));
      if (!m) { i++; continue; }
      key = m[0]; i += key.length;
    }
    skipWsComments();
    /* accessor modifier: get/set قبل المفتاح الحقيقي (get state(){…}) */
    if ((key === 'get' || key === 'set') && /[A-Za-z_$]/.test(src[i] || '')) {
      const m2 = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i));
      if (m2) { key = m2[0]; i += key.length; skipWsComments(); }
    }
    /* method shorthand: state(){…} — امشِ التوقيع والجسد متوازناً بوسم function */
    if (src[i] === '(') {
      let depth = 0, sawBody = false;
      while (i < n) {
        const c = src[i];
        if (c === '\'' || c === '"' || c === '`') { skipString(c); continue; }
        if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
        if (c === '/' && src[i + 1] === '*') { i += 2; while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
        if (c === '(') depth++;
        else if (c === ')') depth--;
        else if (c === '{') { depth++; sawBody = true; }
        else if (c === '}') { depth--; if (depth === 0 && sawBody) { i++; break; } }
        i++;
      }
      keys.push({ key, kind: 'function', children: null });
      skipWsComments();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === '}') { i++; break; }
      continue;
    }
    let kind = 'other', children = null;
    if (src[i] === ':') {
      i++; skipWsComments();
      const c = src[i];
      if (c === '{') {
        const r = extractObjectAt(src, i);
        children = r.keys; i = r.end;
        kind = 'object';
      } else if (src.slice(i, i + 8) === 'function') {
        let depth = 0;
        while (i < n) {
          const c = src[i];
          if (c === '\'' || c === '"' || c === '`') { skipString(c); continue; }
          if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
          if (c === '(' || c === '[' || c === '{') depth++;
          else if (c === '}' ) { depth--; if (depth <= 0) { i++; break; } }
          else if (c === ')' || c === ']') depth--;
          i++;
        }
        kind = 'function';
      } else {
        /* امشِ قيمة الورقة حتى فاصلة أو إغلاق على مستوى الكائن */
        let depth = 0;
        while (i < n) {
          const c = src[i];
          if (c === '\'' || c === '"' || c === '`') { skipString(c); continue; }
          if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
          if (c === '/' && src[i + 1] === '*') { i += 2; while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
          if (c === '(' || c === '[' || c === '{') depth++;
          else if (c === ')' || c === ']' || c === '}') { if (depth === 0) break; depth--; }
          else if (c === ',' && depth === 0) break;
          i++;
        }
        kind = 'value';
      }
    } else {
      kind = 'value';
    }
    keys.push({ key: computed ? '<computed>' : key, kind, children });
    skipWsComments();
    if (src[i] === ',') { i++; continue; }
    if (src[i] === '}') { i++; break; }
  }
  return done();
}

/* يجد `App.<ns> = …` ويعيد شجرة المفاتيح، أو null.
   الوسوم المتعارفة (تطابق المستخرج المرجعي AST): 'function' | 'value' | شجرة متداخلة */
function extractNs(src, ns) {
  let m = new RegExp('App\\.' + ns + '\\s*=\\s*\\{').exec(src);
  if (m) {
    const idx = m.index + m[0].length - 1;
    const r = extractObjectAt(src, idx);
    const children = r.keys;
    const tree = {};
    children.forEach(k => { tree[k.key] = k.kind === 'object' ? treeFromChildren(k.children) : k.kind; });
    return tree;
  }
  /* تعيين غير كائني: App.<ns> = <معرّف/تعبير>; */
  m = new RegExp('App\\.' + ns + '\\s*=\\s*[^;\\{]+;').exec(src);
  if (m) return 'value';
  return null;
}
function treeFromChildren(children) {
  const tree = {};
  (children || []).forEach(k => { tree[k.key] = k.kind === 'object' ? treeFromChildren(k.children) : k.kind; });
  return tree;
}
function flatten(tree, prefix, out) {
  if (tree === null || tree === undefined) return;
  if (typeof tree === 'string') { out[prefix] = tree; return; }
  for (const k of Object.keys(tree)) flatten(tree[k], prefix ? prefix + '.' + k : k, out);
}
function extractAll() {
  const src = fs.readFileSync(COMPOSER, 'utf8');
  const out = {};
  NAMESPACES.forEach(ns => { out[ns] = extractNs(src, ns) || {}; });
  return out;
}

/* ── التنفيذ ── */
let failed = 0;
const actual = extractAll();
const flat = {};
NAMESPACES.forEach(ns => flatten(actual[ns], ns, flat));
const total = Object.keys(flat).length;

if (HAS_FLAG('--update')) {
  fs.writeFileSync(SNAPSHOT, JSON.stringify(actual, null, 1) + '\n');
  console.log('✅ snapshot regenerated:', SNAPSHOT, '—', total, 'مساراً مفاتيحاً عبر', NAMESPACES.length, 'مساحات');
  process.exit(0);
}

let expected = null;
try { expected = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')); }
catch (e) { console.error('❌ تعذر قراءة اللقطة:', SNAPSHOT, e.message); process.exit(1); }
const expFlat = {};
NAMESPACES.forEach(ns => flatten(expected[ns] || {}, ns, expFlat));

const missing = Object.keys(expFlat).filter(k => !(k in flat));
const added = Object.keys(flat).filter(k => !(k in expFlat));
const shapeChanged = Object.keys(expFlat).filter(k => k in flat && expFlat[k] !== flat[k]);

missing.forEach(k => { console.error('❌ MISSING  ' + k + ' (كان ' + expFlat[k] + ')'); failed++; });
shapeChanged.forEach(k => { console.error('❌ SHAPE    ' + k + ': ' + expFlat[k] + ' → ' + flat[k]); failed++; });
if (added.length) console.log('ℹ️  ADDED (لا يكسر التوافق — راجع ثم حدّث اللقطة بـ --update):', added.join(', '));
NAMESPACES.forEach(ns => {
  const cnt = Object.keys(expFlat).filter(k => k === ns || k.startsWith(ns + '.')).length;
  console.log('✅ ' + ns + ': ' + cnt + ' مفتاحاً مطابقاً');
});
console.log('الإجمالي: ' + Object.keys(expFlat).length + ' مساراً متوقعاً / ' + total + ' فعلياً');
console.log(failed ? '\n❌ فروقات فادحة: ' + failed : '\n✅ الواجهة العامة مطابقة للقطة الأساس الملتزمة (بلا git وبلا تبعيات)');
process.exit(failed);
