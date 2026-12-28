/* Flashki — txio.js : مركز الاستيراد والتصدير النصي TXT/CSV/TSV — المهمة 05
   ═══ المسار المشترك (يُعاد استعماله لكل الصيغ) ═══
     قراءة (parseText) → ربط الحقول (autoMap/يدوي) → معاينة وتحقق (previewBatch)
     → التزام (commitBatch) → تراجع عن الدفعة وحدها (undoBatch)
   ═══ القواعد الثابتة ═══
   • UTF-8 بBOM أو بدونه؛ فاصل جدولة/فاصلة/منقوطة؛ اقتباسات وأسطر متعددة كما في Anki.
   • ترويسات Anki: #separator #html #columns #deck #notetype #tags column #guid column.
   • المعاينة بلا أي كتابة؛ التخطي هو البديل الآمن؛ التحديث اختياري ولا يلمس المواعيد.
   • المطابقة: معرف المصدر (GUID) أولاً، وعند غيابه مطابقة المعنى (اللغة+الصيغة المعجمية،
     والترجمة فضاضة عند تعدد المرشحين) — لا دمج سجلات أبداً.
   • اللغة لا تُستنتج من لغة الواجهة ولا من نظام الكتابة — من عمود مخصص أو إعداد صريح
     أو لغة التعلم في ملف المستخدم.
   • الأعمدة غير المعروفة تُحفظ في meanings.anki_fields (حقول المصدر كاملة للنقل).
   • المكتبة لا تُحذف أبداً في هذا المسار — الاستيراد يضيف/يحدث فقط.
   • مراجع الوسائط النصية (مثل [sound:x.mp3] أو <img src="y.jpg">) تُصدَّر كنص فقط —
     لا تُضمّن ملفات الوسائط نفسها في TXT/CSV/TSV. */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;

  /* ═════════ الفواصل والترويسات ═════════ */
  var SEP_CHARS = { space:' ', tab: '\t', comma: ',', semicolon: ';', pipe: '|', colon: ':' };
  var SEP_ALIASES = { space:'space',' ':'space', tab: 'tab', '\t': 'tab', comma: 'comma', ',': 'comma', semicolon: 'semicolon', ';': 'semicolon', pipe: 'pipe', '|': 'pipe', colon: 'colon', ':': 'colon' };

  var TARGETS = ['ignore', 'front', 'back', 'tags', 'guid', 'deck', 'lang', 'example', 'exampleTranslation', 'notes', 'notetype','reverse'];

  /* أسماء أعمدة مفهومة للاختيار الآلي (عربي+إنجليزي كما تكتبها Anki والتطبيقات الأخرى) */
  var HEADER_SYNONYMS = {
    notetype: ['notetype','note type','نوع الملاحظة','notiztyp'],
    reverse: ['add reverse','add reversed','عكس','umkehrkarte hinzufügen'],
    guid: ['guid', 'معرف المصدر', 'المعرف', 'معرف'],
    deck: ['deck', 'deck name', 'القسم', 'رزمة'],
    tags: ['tags', 'الوسوم', 'وسوم', 'tag'],
    front: ['front', 'frontside', 'term', 'word', 'الوجه', 'الأمام', 'الكلمة', 'المصطلح', 'الواجهة'],
    back: ['back', 'backside', 'translation', 'meaning', 'الظهر', 'الخلف', 'المعنى', 'الترجمة'],
    lang: ['lang', 'language', 'اللغة'],
    example: ['example', 'مثال', 'السياق', 'context'],
    exampleTranslation: ['example translation', 'ترجمة المثال', 'ترجمة السياق'],
    notes: ['notes', 'ملاحظات', 'note']
  };

  /* ═════════ القارئ — UTF-8/BOM، فاصل، اقتباسات، أسطر متعددة، ترويسات ═════════ */
  function parseText(text, opts) {
    opts = opts || {};
    var rep = { ok: false, bom: false, meta: {}, comments: 0, rows: [], columns: [], hasHeader: false, sep: null, sepName: null, errors: [], headerFrom: '' };
    if (typeof text !== 'string' || !text.length) { rep.errors.push('الملف فارغ أو غير نصي'); return rep; }
    if (text.charCodeAt(0) === 0xFEFF) { text = text.slice(1); rep.bom = true; } /* BOM يُزال بلا أثر */
    text = text.replace(/\r\n?/g, '\n'); /* CRLF وCR → LF */

    /* ترويسات Anki: أسطر # في رأس الملف (و# في أي موضع تعليق يُتخطى لاحقاً — سلوك Anki) */
    var HEADER_RE = /^#\s*([a-zA-Z ]+?)\s*:\s*(.*)$/;
    var rest = text.split('\n');
    var bodyStart = 0;
    for (var i = 0; i < rest.length; i++) {
      var line = rest[i];
      var t = line.trim();
      if (!t) { bodyStart = i + 1; continue; }
      if (t.charAt(0) !== '#') break;
      var m = HEADER_RE.exec(t);
      if (m) {
        var key = m[1].toLowerCase().trim();
        rep.meta[key] = m[2].trim();
        rep.comments++;
        if (key === 'separator' || key === 'fields separator') {
          var sv = m[2].trim().toLowerCase();
          if (!sv && /:[ \t]+$/.test(line)) sv = line.endsWith('\t')?'tab':'space';
          rep.sepName = SEP_ALIASES[sv] || null;
          if (!rep.sepName && sv.length === 1) rep.sepChar = sv;
        }
      } else {
        rep.comments++;
      }
      bodyStart = i + 1;
    }

    /* الفاصل: طلب صريح ← ترويسة ← كشف آلي من الجسم (خارج الاقتباسات) */
    var sepName = opts.separator || rep.sepName || null;
    var sepChar = SEP_CHARS[opts.separator] || rep.sepChar || null;
    if (!sepChar) {
      if (sepName && SEP_CHARS[sepName]) sepChar = SEP_CHARS[sepName];
      else sepChar = detectSep(rest.slice(bodyStart).join('\n'));
    }
    rep.sepName = SEP_ALIASES[sepChar] || rep.sepName || 'auto';
    rep.sep = sepChar;

    var rows = splitRows(rest.slice(bodyStart).join('\n'), sepChar, rep);
    if (!rows.length) { rep.errors.push('لا صفوف بيانات في الملف'); return rep; }

    /* صف العناوين: من #columns أو أول صف غير بيانات (كل خلاياه غير فارغة وبلا تطابق نصي واضح) */
    var headerRow = null;
    if (rep.meta['columns']) {
      headerRow = splitRows(rep.meta['columns'], sepChar, { comments: 0 })[0] || null;
      rep.headerFrom = 'columns';
    }
    if (!headerRow && opts.hasHeader) { headerRow = rows[0]; rows = rows.slice(1); rep.headerFrom = 'first-row'; }
    rep.hasHeader = !!headerRow;
    if (headerRow) rep.columns = headerRow.map(function (h) { return String(h).trim(); });
    else rep.columns = rows[0].map(function (_, i) { return 'عمود ' + (i + 1); });
    /* المهمة 09: فك حماية الصيغ تناظرياً (ملفات CSV المصدّرة منا) — مع إحصاء الفك لبيانه */
    if (opts.unguardSep && App.xlsxio) {
      var unguarded = 0;
      rows = rows.map(function (r) {
        return r.map(function (cell) {
          var u = App.xlsxio.unguardCell(cell);
          if (u.untransformed) unguarded++;
          return u.text;
        });
      });
      if (headerRow) headerRow = headerRow.map(function (c) { return App.xlsxio.unguardCell(c).text; });
      rep.unguarded = unguarded;
    }
    rep.rows = rows;
    rep.ok = rows.length > 0;
    return rep;
  }

  /* كشف الفاصل آلياً: الأكثر تكراراً خارج الاقتباسات في أول 40 سطراً — الجدولة لها الأولوية */
  function detectSep(body) {
    var counts = { '\t': 0, ',': 0, ';': 0, '|': 0 };
    var inQ = false, lines = 0;
    for (var i = 0; i < body.length && lines < 40; i++) {
      var ch = body[i];
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === '\n' && !inQ) { lines++; inQ = false; continue; }
      if (!inQ && counts[ch] != null) counts[ch]++;
    }
    if (counts['\t'] > 0) return '\t';
    var best = ',', bestN = counts[','];
    if (counts[';'] > bestN) { best = ';'; bestN = counts[';']; }
    if (counts['|'] > bestN) { best = '|'; bestN = counts['|']; }
    return best;
  }

  /* آلة حالات صغيرة: اقتباسات "" هروباً، أسطر متعددة داخل اقتباس، تعليقات # بداية الصف */
  function splitRows(body, sepChar, rep) {
    var rows = [], row = [], field = '', inQ = false, atRowStart = true, i = 0, n = body.length;
    while (i < n) {
      var ch = body[i];
      if (atRowStart) {
        /* تخطى المسافات بداية الصف فقط — حرف الفاصل نفسه (مثل \t بداية سطر TSV)
           يعني خلية أولى فارغة ولا يُتخطى */
        if (ch === ' ' && sepChar !== ' ') { i++; continue; }
        if (ch === '#') { /* تعليق Anki — يُتخطى حتى نهاية السطر (خارج اقتباس) */
          while (i < n && body[i] !== '\n') i++;
          if (rep && rep.comments != null) rep.comments++;
          row = []; field = ''; i++; /* atRowStart يبقى صحيحاً */
          continue;
        }
        atRowStart = false;
      }
      if (inQ) {
        if (ch === '"') {
          if (body[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === '') { inQ = true; i++; continue; }
      if (ch === sepChar) { row.push(field.trim()); field = ''; i++; continue; }
      if (ch === '\n') {
        row.push(field.trim()); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = []; atRowStart = true; i++; continue;
      }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field.trim()); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
  }

  /* ═════════ ربط الحقول — آلي ثم يدوي قابل للحفظ ═════════ */
  function autoMap(parsed) {
    var map = {}, used = {};
    var cols = parsed.columns || [];
    /* موضع عمود Anki (1-based) أو اسمه — `#guid column:1` = العمود الأول */
    function posOrName(v) {
      var sv = String(v == null ? '' : v).trim();
      var n = parseInt(sv, 10);
      if (!isNaN(n) && n >= 1 && String(n) === sv) return (n - 1 < cols.length) ? n - 1 : -1;
      return colIndex(cols, sv);
    }
    var guidCol = parsed.meta && parsed.meta['guid column'] ? parsed.meta['guid column'].trim() : null;
    var tagsCol = parsed.meta && parsed.meta['tags column'] ? parsed.meta['tags column'].trim() : null;
    var deckCol = parsed.meta && parsed.meta['deck column'] ? parsed.meta['deck column'].trim() : null;
    /* مواقع أعمدة Anki (موضع أو اسم) من الترويسات */
    if (parsed.meta && parsed.meta['notetype column']) {
      var ni=posOrName(parsed.meta['notetype column']);
      if(ni>=0){map[ni]='notetype';used[ni]=true;}
    }
    if (guidCol) { var gi = posOrName(guidCol); if (gi >= 0) { map[gi] = 'guid'; used[gi] = true; } }
    if (tagsCol) { var ti = posOrName(tagsCol); if (ti >= 0) { map[ti] = 'tags'; used[ti] = true; } }
    if (deckCol) { var di = posOrName(deckCol); if (di >= 0) { map[di] = 'deck'; used[di] = true; } }
    cols.forEach(function (name, idx) {
      if (used[idx]) return;
      var lname = String(name || '').toLowerCase().trim();
      for (var target in HEADER_SYNONYMS) {
        if (SYN_USED(target, map)) continue;
        if (HEADER_SYNONYMS[target].indexOf(lname) >= 0) {
          map[idx] = target; used[idx] = true;
          /* المهمة 09: عمود اللغة الصريح يعمل فعلاً — resolveLanguage يقرأ map.lang */
          if (target === 'lang') map.lang = idx;
          return;
        }
      }
    });
    /* بلا عناوين مفهومة: الافتراضي على نمط Anki — أول أعمدة غير المرتبطة:
       الأول وجه، الثاني ظهر، الثالث وسوم — مع احترام أعمدة GUID/القسم/الوسوم من الترويسات */
    var order = ['front','back'];
    if(!parsed.hasHeader && (parsed.meta?.['notetype column'] || /optional reversed/i.test(parsed.meta?.notetype||'')))order.push('reverse');
    else if(!parsed.meta?.notetype)order.push('tags');
    for (var oi = 0; oi < order.length; oi++) {
      if (SYN_USED(order[oi], map)) continue;
      for (var ci = 0; ci < cols.length; ci++) {
        if (map[ci] == null) { map[ci] = order[oi]; break; }
      }
    }
    return map; /* {colIndex: target} */
  }
  function SYN_USED(target, map) {
    for (var k in map) if (map[k] === target) return true;
    return false;
  }
  function colIndex(cols, name) {
    var l = String(name || '').toLowerCase().trim();
    for (var i = 0; i < cols.length; i++) if (String(cols[i]).toLowerCase().trim() === l) return i;
    return -1;
  }

  /* ═════════ لغة المحتوى — لا استنتاج من لغة الواجهة ولا من نظام الكتابة ═════════
     المهمة 09: عمود اللغة الصريح أصبح يعمل فعلاً (map.lang خاصية مسمّاة تضبطها autoMap
     وربط الواجهة) — والترتيب: العمود الصريح ← إعداد المستخدم ← لغة التعلم لا لغة الواجهة. ═════════
     الترتيب: عمود lang مخصص ← إعداد صريح من المستخدم في نافذة الاستيراد ← لغة التعلم
     في ملف المستخدم (targetLang — لغة التعلم لا لغة الواجهة) ← 'en' تحوطياً. */
  function resolveLanguage(parsed, map, row, settings) {
    if (map && map.lang != null) {
      var v = String(row[map.lang] || '').trim();
      if (v) return v;
    }
    if (parsed.meta && parsed.meta['notetype']) { /* لا لغة من النوع — التعليق توثيقي فقط */ }
    if (settings && settings.language) return settings.language;
    var profile = (App.state && App.state.profile) || {};
    return profile.targetLang || 'en';
  }

  /* ═════════ المطابقة — GUID أولاً ثم المعنى ═════════ */
  function guidFor(meaningId) {
    /* GUID ثابت لكل معنى بلا معرف مصدر — يبقى مستقراً عبر التصدير/الاستيراد */
    var h = 5381, s = String(meaningId || '');
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return 'fk' + h.toString(36) + (s.length % 36).toString(36);
  }

  function normalizeTerm(s) { return String(s || '').trim().replace(/\s+/g, ' '); }

  function findMatches(parsed, map, row, lang, lib, dir) {
    /* lib: {byGuid: {}, byLemma: {lang+lemma: [meaning,...]}} من يجهّزه getLibraryIndex */
    var guidCol = null, k;
    for (k in map) if (map[k] === 'guid') guidCol = k;
    if (guidCol != null) {
      var g = normalizeTerm(row[guidCol]);
      if (g) {
        if (lib.byGuid[g]) return { by: 'guid', meaning: lib.byGuid[g], byGuidUsed: true };
        return { by: 'guid', meaning: null, byGuidUsed: true }; /* GUID مذكور وغير موجود → جديد ويعتمد معرفه */
      }
    }
    var frontCol = colOf(map, 'front');
    var backCol = colOf(map, 'back');
    var lemmaText = dir === 'n2t' ? (backCol != null ? row[backCol] : row[frontCol]) : (frontCol != null ? row[frontCol] : row[backCol]);
    lemmaText = normalizeTerm(displayCell(lemmaText,parsed.meta));
    if (!lemmaText) return { by: 'none', meaning: null };
    var cands = lib.byLemma[lang.toLowerCase() + '|' + lemmaText] || [];
    if (!cands.length) return { by: 'none', meaning: null };
    if (cands.length === 1) return { by: 'meaning', meaning: cands[0], ambiguous: false };
    /* تعدد مرشحين: فضِّض بمطابقة الترجمة إن أمكن وإلا ارفض الأمان */
    var tr = normalizeTerm(dir === 'n2t' ? row[frontCol] : row[backCol]);
    var exact = cands.filter(function (m) { return normalizeTerm(m.translation) === tr; });
    if (exact.length === 1) return { by: 'meaning', meaning: exact[0], ambiguous: false };
    return { by: 'meaning', meaning: null, ambiguous: true, candidates: cands.length };
  }
  function colOf(map, target) {
    for (var k in map) if (map[k] === target) return Number(k);
    return null;
  }

  function getLibraryIndex() {
    return Promise.all([App.store.getMeanings(), App.db.getAll('questions')]).then(function (r) {
      var byGuid = {}, byLemma = {};
      (r[0] || []).forEach(function (m) {
        if (m.ankiGuid) byGuid[String(m.ankiGuid)] = m;
        var key = String(m.language || '').toLowerCase() + '|' + normalizeTerm(m.lemma);
        if (!byLemma[key]) byLemma[key] = [];
        byLemma[key].push(m);
      });
      return { meanings: r[0] || [], questions: r[1] || [], byGuid: byGuid, byLemma: byLemma };
    });
  }

  /* ═════════ المعاينة والتحقق — بلا أي كتابة ═════════
     يصنف كل صف: new | update | duplicate | rejected+سبب. الأعمدة غير المرتبطة
     تُجمع كحقول مصدر غير معروفة (extras) تُحفظ مع المعنى. */
  // Plain text only. Never mount imported markup or request URLs from it.
  function displayCell(value, meta) {
    const raw=String(value??'').trim();
    if(!/^true$/i.test(meta?.html||''))return raw;
    return raw.replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
      .replace(/<br\s*\/?>|<\/(p|div|li)>/gi,'\n').replace(/<[^>]*>/g,'')
      .replace(/&(amp|quot|apos|nbsp|lt|gt|#\d+|#x[\da-f]+);/gi,(m,k)=>{
        if(k[0]!=='#')return {amp:'&',lt:'<',gt:'>',nbsp:' ',quot:'"',apos:"'"}[k.toLowerCase()];
        const cp=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):Number(k.slice(1));
        return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):m;
      }).trim();
  }
  function previewBatch(parsed, map, settings, lib) {
    settings = settings || {};
    var rep = { counts: { 'new': 0, update: 0, duplicate: 0, rejected: 0 }, rows: [], rejectedReasons: [], language: resolveLanguage(parsed, map, [], settings), direction: settings.direction || 't2n', extrasNames: [] };
    var dir = rep.direction;
    var seenInBatch = settings._seen || Object.create(null); /* التكرار داخل الملف نفسه — التكرار ≠ تعدد المعاني */
    (parsed.rows || []).forEach(function (row, idx) {
      var item = { idx: idx, action: '', reason: '', term: '', translation: '', extras: [] };
      var empty = (row || []).every(function (c) { return !String(c || '').trim(); });
      if (empty) { item.action = 'rejected'; item.reason = 'صف فارغ'; rep.counts.rejected++; rep.rejectedReasons.push('صف ' + (idx + 1) + ': صف فارغ'); rep.rows.push(item); return; }
      var frontCol = colOf(map, 'front'), backCol = colOf(map, 'back');
      if (frontCol == null && backCol == null) { item.action = 'rejected'; item.reason = 'لا ربط لعمود الصيغة — اربط عموداً بـ«الوجه»'; rep.counts.rejected++; rep.rejectedReasons.push('صف ' + (idx + 1) + ': لا ربط لعمود الصيغة'); rep.rows.push(item); return; }
      var front = frontCol != null ? displayCell(row[frontCol],parsed.meta) : '';
      var back = backCol != null ? displayCell(row[backCol],parsed.meta) : '';
      var lemma = dir === 'n2t' ? (back || front) : (front || back);
      var tr = dir === 'n2t' ? front : back;
      if (!lemma) { item.action = 'rejected'; item.reason = dir === 'n2t' ? 'لا صيغة في عمود الظهر' : 'لا صيغة في عمود الوجه'; rep.counts.rejected++; rep.rejectedReasons.push('صف ' + (idx + 1) + ': ' + item.reason); rep.rows.push(item); return; }
      item.term = lemma; item.translation = tr;
      const nt=colOf(map,'notetype'),rev=colOf(map,'reverse');
      item.model=String((nt!=null&&row[nt])||parsed.meta?.notetype||'').trim();
      item.reverse=!!(front&&back&&(/^(?:Basic \(and reversed card\)|Einfach \(beide Richtungen\))$/i.test(item.model)||
        (/optional reversed|optional.*umkehr/i.test(item.model)&&rev!=null&&String(row[rev]||'').trim())));
      if(/\{\{c\d+::/i.test(front)&&App.apkg?.textCloze)item.faces=App.apkg.textCloze(front);
      if(item.faces?.length||rev!=null||(/^true$/i.test(parsed.meta?.html||'')&&row.some(t=>/<[a-z]/i.test(t))&&!parsed.columns.includes('Anki · Source'))){
        item.extras.push({name:'Anki · Source',value:JSON.stringify(row),flashkiFaces:item.faces});
      }
      var lang = resolveLanguage(parsed, map, row, settings);
      item.language = lang;
      /* المثال من عموده المخصص — يدخل في كشف التطابق وليس في الحقول غير المعروفة */
      var exCol2 = colOf(map, 'example'), exTrCol2 = colOf(map, 'exampleTranslation');
      item.example = exCol2 != null ? normalizeTerm(row[exCol2]) : '';
      item.exampleTranslation = exTrCol2 != null ? normalizeTerm(row[exTrCol2]) : '';
      /* الأعمدة غير المرتبطة (أو المرتبطة صراحة بـ«تجاهل») → حقول مصدر غير معروفة تُحفظ */
      (row || []).forEach(function (val, ci) {
        var target = map[ci] || 'ignore';
        if (target !== 'ignore') return; /* كل هدف معنوي غير «تجاهل» له مساره الخاص */
        var name = (parsed.columns && parsed.columns[ci]) || ('عمود ' + (ci + 1));
        item.extras.push({ name: name, value: String(val == null ? '' : val) });
      });
      item.extras.forEach(function (e) { if (rep.extrasNames.indexOf(e.name) < 0) rep.extrasNames.push(e.name); });
      var match = findMatches(parsed, map, row, lang, lib, dir);
      if (match.ambiguous) { item.action = 'rejected'; item.reason = 'تطابق معنوي متعدد (' + match.candidates + ' مرشحين) — أضف GUID أو وحّد الصيغة'; rep.counts.rejected++; rep.rejectedReasons.push('صف ' + (idx + 1) + ': ' + item.reason); rep.rows.push(item); return; }
      if (match.meaning) {
        var m = match.meaning;
        item.matchBy = match.by; item.meaningId = m.id;
        var ex0m = (m.examples && m.examples[0]) ? m.examples[0] : null;
        var same = normalizeTerm(m.translation) === normalizeTerm(item.translation) &&
          normalizeTerm(ex0m ? ex0m.text : '') === normalizeTerm(item.example || '') &&
          JSON.stringify(m.tags || []) === JSON.stringify(parseTags(row, map, parsed));
        if (same) { item.action = 'duplicate'; item.reason = 'موجود ومطابق — تخطٍ آمن'; rep.counts.duplicate++; }
        else if (settings.updateMode === 'update') {
          item.action = 'update'; item.reason = 'تحديث محتوى المعنى — المواعيد كما هي'; rep.counts.update++;
          /* المهمة 09: تقرير الفروق — تفصيل ما سيتغير في كل حقل قبل الالتزام */
          var ex0After = item.example || '';
          var frontBefore = m.originalForm || m.lemma || '';
          var frontAfter = item.term || '';
          var tagsAfter = parseTags(row, map, parsed) || [];
          var changes = [];
          if (normalizeTerm(frontBefore) !== normalizeTerm(frontAfter)) changes.push({ field: 'الوجه', before: frontBefore, after: frontAfter });
          if (normalizeTerm(m.translation) !== normalizeTerm(item.translation)) changes.push({ field: 'المعنى', before: m.translation || '', after: item.translation || '' });
          if (normalizeTerm(ex0m ? ex0m.text : '') !== normalizeTerm(ex0After)) changes.push({ field: 'المثال', before: ex0m ? ex0m.text : '', after: ex0After });
          if (JSON.stringify(m.tags || []) !== JSON.stringify(tagsAfter)) changes.push({ field: 'الوسوم', before: (m.tags || []).join(', '), after: tagsAfter.join(', ') });
          item.changes = changes;
        }
        else { item.action = 'duplicate'; item.reason = 'موجود وباختلاف محتوى — تخطٍ آمن (وضع التخطي)'; rep.counts.duplicate++; item.differs = true; }
        rep.rows.push(item); return;
      }
      /* التكرار داخل الملف نفسه: الصيغة نفسها بلا GUID ظهرت في صفٍّ سابق من هذه الدفعة */
      var gid=colOf(map,'guid'),hasGuid=gid!=null&&normalizeTerm(row[gid]);
      var batchKey = hasGuid?'guid:'+normalizeTerm(row[gid]):lang.toLowerCase() + '|' + normalizeTerm(item.term);
      if (seenInBatch[batchKey] != null) {
        item.action = 'duplicate'; item.reason = 'تكرار داخل الملف نفسه (صف ' + (seenInBatch[batchKey] + 1) + ') — التكرار ≠ تعدد المعاني';
        rep.counts.duplicate++; rep.rows.push(item); return;
      }
      seenInBatch[batchKey] = (settings._offset||0)+idx;
      item.action = 'new'; item.reason = 'جديد';
      rep.counts['new']++;
      rep.rows.push(item);
    });
    rep.ok = true;
    return rep;
  }
  function parseTags(row, map, parsed) {
    var tc = colOf(map, 'tags');
    const all=[parsed?.meta?.tags,tc==null?'':row[tc]].filter(Boolean).join(' ');
    return [...new Set(all.split(/[,\s]+/).filter(Boolean))];
  }

  /* ═════════ الالتزام — يضيف ويحدث فقط، لا يحذف المكتبة أبداً ═════════ */
  function deckIdFor(name, createIfMissing) {
    var want = normalizeTerm(name) || 'استيراد';
    return App.store.getDecks().then(function (decks) {
      var names=want.split('::').map(function(x){return x.trim();}).filter(Boolean);
      if(!names.length)names=['استيراد'];
      var full=App.fullDeckPaths(decks);
      var id=null, path='', ops=[];
      names.forEach(function(piece){
        path+=(path?'::':'')+piece;
        var found=full.find(function(d){return d.name===path;});
        if(found){id=found.id;return;}
        if(!createIfMissing){id=null;return;}
        var now=Date.now();
        var deck={id:'dk-imp-'+now+'-'+Math.floor(Math.random()*1e8),parentId:id,name:piece,desc:'',icon:'📥',
          color:App.store.DECK_COLORS[piece.length%App.store.DECK_COLORS.length],position:decks.length+ops.length,createdAt:now,updatedAt:now};
        ops.push(upStmt('decks',deck));id=deck.id;
      });
      return ops.length?App.db.runAtomic(ops).then(function(){return id;}):id;
    });
  }

  function upStmt(table, obj) {
    var b = App.db.buildUpsert(table, App.db.buildRow(table, obj));
    return { sql: b.sql, params: b.params };
  }

  function commitBatch(parsed, map, settings, previewRep, lib) {
    settings = settings || {};
    var now = Date.now();
    var dir = settings.direction || 't2n';
    var nativeLang = ((App.state && App.state.profile) || {}).nativeLang || 'ar';
    /* المهمة 09 — إصلاح اكتُشف بالاختبار: الأقسام المنشأة تُسجَّل في لقطة التراجع
       (قبل الالتزام نأخذ أقسام المكتبة — الجديد بعد الالتزام يُحذف عند تراجع الدفعة إن فارغ) */
    var decksBefore = {};
    var decksBeforeReady = App.store.getDecks().then(function (ds) {
      (ds || []).forEach(function (d) { decksBefore[d.id] = true; });
    });
    var frontCol = colOf(map, 'front'), backCol = colOf(map, 'back');
    var tagsCol = colOf(map, 'tags'), exCol = colOf(map, 'example'), exTrCol = colOf(map, 'exampleTranslation'), notesCol = colOf(map, 'notes');
    var snapshot = { createdMeanings: [], createdQuestionIds: [], updatedSnaps: [], settings: { direction: dir, language: previewRep.language } };
    var deckCache = Object.create(null);
    let pending=[],chars=0,pendingMeanings=[],pendingQuestions=[];
    async function flushNew(){
      if(!pending.length)return;
      const ops=pending;
      pending=[];chars=0;
      await App.db.runAtomic(ops);
      snapshot.createdMeanings.push(...pendingMeanings);
      snapshot.createdQuestionIds.push(...pendingQuestions);
      pendingMeanings=[];pendingQuestions=[];
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    var chain=decksBeforeReady;
    previewRep.rows.forEach(function (item) {
      if (item.action !== 'new' && item.action !== 'update') return;
      var row = parsed.rows[item.idx];
      chain = chain.then(function () {
        var deckName = null, deckCol = colOf(map, 'deck');
        if (deckCol != null) deckName = normalizeTerm(row[deckCol]);
        if (!deckName && parsed.meta && parsed.meta['deck']) deckName = parsed.meta['deck'];
        if (!deckName) deckName = 'استيراد';
        if (!deckCache[deckName]) deckCache[deckName] = deckIdFor(deckName, true);
        return deckCache[deckName].then(function (deckId) {
          var lang = item.language || previewRep.language;
          var lemma = item.term; /* محسوبة حسب الاتجاه في المعاينة */
          var tr = item.translation;
          var guidCol = colOf(map, 'guid');
          var guid = guidCol != null ? normalizeTerm(row[guidCol]) : '';
          var tags = parseTags(row, map, parsed);
          var exText = exCol != null ? displayCell(row[exCol],parsed.meta) : '';
          var exTr = exTrCol != null ? displayCell(row[exTrCol],parsed.meta) : '';
          var notes = notesCol != null ? displayCell(row[notesCol],parsed.meta) : '';
          if (item.action === 'new') {
            var mid = 'm-imp-' + now + '-' + item.idx;
            var meaning = {
              id: mid, deckId: deckId, language: lang,
              lemma: lemma, originalForm: lemma, translation: tr, notes: notes,
              tags: tags, cefr: null,
              examples: exText ? [{ id: 'ex-' + mid + '-0', lang: lang, text: exText, translation: exTr, source: 'import' }] : [],
              source: 'import', generatedFrom: null, media: {},
              ankiNoteId: null, ankiGuid: guid || null, ankiModel: item.model || null,
              ankiFields: item.extras || [],
              createdAt: now, updatedAt: now
            };
            pendingMeanings.push(mid);
            /* سؤال فهم واحد باتجاه الاستيراد الصريح — لا توليد بقية المهارات (قاعدة المهمة 04) */
            var langs = App.lang.fieldsFor(lang, nativeLang);
            var promptLang = dir === 'n2t' ? langs.answerLang : langs.promptLang;
            var answerLang = dir === 'n2t' ? langs.promptLang : langs.answerLang;
            var qid = 'q-imp-' + now + '-' + item.idx;
            var qObj = {
              id: qid, meaningId: mid, deckId: deckId, skill: 'comprehension', direction: dir,
              promptLang: promptLang, answerLang: answerLang,
              ambiguous: false, hint: '', holdUntil: null,
              srs: App.srs.newState(now), createdAt: now, updatedAt: now
            };
            const ops=[upStmt('meanings',meaning)];
            const count=item.faces?.length || (item.reverse?2:1);
            for(let k=0;k<count;k++){
              const rev=k>0&&item.reverse&&!item.faces?.length;
              const q={...qObj,id:item.faces?.length?qid+'-gap-'+k:k?qid+'-reverse':qid,
                direction:rev?(dir==='t2n'?'n2t':'t2n'):dir,
                hint:item.faces?.[k]?.hint||'',promptLang:rev?answerLang:promptLang,answerLang:rev?promptLang:answerLang};
              pendingQuestions.push(q.id);
              ops.push(upStmt('questions',q),upStmt('cards',App.store.synthesizeCard(meaning,q)));
            }
            for(const op of ops){
              pending.push(op);
              for(const v of op.params||[])chars+=typeof v==='string'?v.length:8;
            }
            if(pending.length>=96||chars>=200000)return flushNew();
            return;
          }
          /* update — محتوى المعنى فقط: المواعيد وحالة الأسئلة لا تُلمس (حفظ المواعيد).
             قاعدة عادلة: الحقل يُغيَّر فقط إن وفره الملف بعمود مرتبط فعلاً —
             العمود غير المرتبط لا يمسح تعديل المستخدم المحلي (ملحق بلا عمود ترجمة
             لا يمحو الترجمة المضافة يدوياً)، وعمود مرتبط وخلية فارغة = مسح (كأنكي) */
          return flushNew().then(()=>App.db.get('meanings', item.meaningId)).then(function (m0) {
            snapshot.updatedSnaps.push({ row: JSON.parse(JSON.stringify(m0)) });
            var m = Object.assign({}, m0);
            var lemmaCol = (dir === 'n2t') ? backCol : frontCol;
            var trCol = (dir === 'n2t') ? frontCol : backCol;
            if (lemmaCol != null) { m.lemma = lemma; m.originalForm = lemma; }
            if (trCol != null) m.translation = tr;
            if (notesCol != null) m.notes = notes;
            if (tagsCol != null || parsed.meta?.tags) m.tags = tags;
            if (exCol != null) {
              var exs = m.examples || [];
              if (exs.length) { exs[0].text = exText; exs[0].translation = exTr; exs[0].lang = exs[0].lang || lang; }
              else m.examples = [{ id: 'ex-' + m.id + '-0', lang: lang, text: exText, translation: exTr, source: 'import' }];
            }
            /* اعتماد معرف المصدر إن غاب عن المعنى — ومزج الحقول غير المعروفة بلا فقد */
            if (guid && !m.ankiGuid) m.ankiGuid = guid;
            var oldExtras = m.ankiFields || [];
            (item.extras || []).forEach(function (e) {
              var found = false;
              oldExtras = oldExtras.map(function (o) { if (o.name === e.name) { found = true; return {...e}; } return o; });
              if (!found) oldExtras.push({ name: e.name, value: e.value });
            });
            m.ankiFields = oldExtras;
            m.updatedAt = now;
            return App.store.saveMeaning(m); /* يعيد مواءمة المرايا بلا لمس الحالة الزمنية */
          });
        });
      });
    });
    return chain.then(flushNew).then(function () {
      /* الأقسام المستعملة في الدفعة وغير الموجودة قبلها = منشأة الآن */
      var createdDeckIds = [];
      return App.store.getDecks().then(function (ds) {
        (ds || []).forEach(function (d) {
          if (!decksBefore[d.id]) createdDeckIds.push(d.id);
        });
        snapshot.createdDeckIds = createdDeckIds;
        return { snapshot: snapshot, madeNew: previewRep.counts['new'], madeUpdate: previewRep.counts.update };
      });
    }).catch(function (e) {
      /* المهمة 09: فشل وسط الدفعة الكبيرة — اللقطة الجزئية تُرفق بالخطأ (بأقسامها المنشأة)
         كي يمسح تراجع الدفعة كل ما كُتب قبل الفشل (لا حفظ جزئي يبقى) */
      return App.store.getDecks().then(function (ds) {
        var created = [];
        (ds || []).forEach(function (d) { if (!decksBefore[d.id]) created.push(d.id); });
        snapshot.createdDeckIds = created;
        e.snapshot = snapshot;
        throw e;
      });
    });
  }

  /* ═════════ تراجع عن الدفعة وحدها — بلا مساس بما قبله أو بعده ═════════ */
  // The APKG dialog stays modal until undo completes. Delete only the
  // imported IDs and remove empty decks from leaves to roots.
  async function undoPackage(snapshot,onRows){
    const ops=[],ids=new Set(snapshot.createdQuestionIds||[]);
    if((await App.db.getAll('reviews')).some(r=>ids.has(r.cardId)))throw Error('توجد مراجعات محفوظة لهذه الدفعة');
    const old=new Map((snapshot.updatedSnaps||[]).map(s=>[s.row.id,s.row]));
    for(const m of old.values())ops.push(upStmt('meanings',m));
    if(old.size)for(const q of await App.db.getAll('questions')){
      if(!q.deletedAt&&old.has(q.meaningId))ops.push(upStmt('cards',App.store.synthesizeCard(old.get(q.meaningId),q)));
    }
    function remove(table,keys){
      for(let i=0;i<keys.length;i+=200){
        const params=keys.slice(i,i+200);
        ops.push({sql:'DELETE FROM '+table+' WHERE id IN ('+params.map(()=>'?').join(',')+')',params});
      }
    }
    remove('questions',[...ids]);remove('cards',[...ids]);remove('meanings',snapshot.createdMeanings||[]);
    for(const id of [...(snapshot.createdDeckIds||[])].reverse()){
      ops.push({sql:'DELETE FROM decks WHERE id=? AND NOT EXISTS(SELECT 1 FROM meanings WHERE deck_id=?) AND NOT EXISTS(SELECT 1 FROM cards WHERE deck_id=?) AND NOT EXISTS(SELECT 1 FROM decks WHERE parent_id=?)',params:[id,id,id,id]});
    }
    if(ops.length)await App.db.runAtomic(ops,onRows);
  }
  function undoBatch(snapshot) {
    if (!snapshot) return Promise.reject(new Error('لا توجد دفعة للتراجع'));
    /* حارس: إن راجع المستخدم أسئلة الدفعة بعد الالتزام فالحذف يمسح سجلها — نرفض الأمان */
    return App.db.getAll('reviews').then(function (reviews) {
      var rated = {};
      (reviews || []).forEach(function (rv) { if (snapshot.createdQuestionIds.indexOf(rv.cardId) >= 0) rated[rv.cardId] = true; });
      var ratedIds = Object.keys(rated);
      if (ratedIds.length) {
        throw new Error('راجعتَ ' + ratedIds.length + ' بطاقة من هذه الدفعة — تراجع الدفعة سيحذف سجل مراجعتها. استخدم التحرير اليدوي بدلاً منه.');
      }
      /* استعادة المحديثات: صف المعنى السابق ثم إعادة مواءمة المرايا (المحتوى فقط) */
      var chain = Promise.resolve();
      (snapshot.updatedSnaps || []).forEach(function (s) {
        chain = chain.then(function () { return App.db.put('meanings', s.row); });
        chain = chain.then(function () {
          return App.db.getAll('questions').then(function (allQ) {
            return App.db.get('meanings', s.row.id).then(function (mNow) {
              var ops = [];
              (allQ || []).forEach(function (sq) {
                if (sq.meaningId !== s.row.id || sq.deletedAt) return;
                var syn = App.store.synthesizeCard(mNow, sq);
                syn.updatedAt = Date.now();
                ops.push(App.db.put('cards', syn));
              });
              return Promise.all(ops);
            });
          });
        });
      });
      /* حذف الجدد فعلياً: سؤال ثم مرآة ثم معنى (التابع قبل الأصل) */
      (snapshot.createdQuestionIds || []).forEach(function (qid) {
        chain = chain.then(function () { return App.db.del('questions', qid); });
        chain = chain.then(function () { return App.db.del('cards', qid); });
      });
      (snapshot.createdMeanings || []).forEach(function (mid) {
        chain = chain.then(function () { return App.db.del('meanings', mid); });
      });
      /* أقسام الدفعة المنشأة: تُحذف فقط إن صارت فارغة تماماً بعد حذف المحتوى (الملخص 06) */
      (snapshot.createdDeckIds || []).forEach(function (dkId) {
        chain = chain.then(function () {
          return App.db._raw.all('SELECT COUNT(*) AS n FROM meanings WHERE deck_id = ?', [dkId]).then(function (r) {
            if (!r[0].n) return App.db.del('decks', dkId);
          });
        });
      });
      return chain.then(function () { return { undoneUpdates: (snapshot.updatedSnaps || []).length, undoneCreated: (snapshot.createdMeanings || []).length, undoneDecks: (snapshot.createdDeckIds || []).length }; });
    });
  }

  /* ═════════ التصدير — المحدد/القسم/الكل — ملاحظات أو وجهين ═════════
     ملاحظة ثابتة: مراجع الوسائط النصية تخرج كنص ([sound:…]، <img src="…">)
     ولا تُضمّن ملفات الوسائط نفسها في ملفات TXT/CSV/TSV. */
  function buildExport(opts) {
    opts = opts || {};
    var sep = SEP_CHARS[opts.separator] || '\t';
    var htmlSafe = !!opts.htmlSafe;
    return App.store.getMeanings().then(function (meanings) {
      var pool = meanings || [];

      if (opts.scope === 'selected' && opts.ids) {
        var keep = {}; (opts.ids || []).forEach(function (id) { keep[id] = true; });
        pool = pool.filter(function (m) { return keep[m.id]; });
      }
      var deckNames = {};
      return App.store.getDecks().then(function (decks) {
        App.fullDeckPaths(decks || []).forEach(function (d) { deckNames[d.id] = d.name; });
        if(opts.scope==='deck' && opts.deckId) pool=pool.filter(function(m){
          return m.deckId===opts.deckId || (deckNames[m.deckId]||'').startsWith(deckNames[opts.deckId]+'::');
        });
        var twoSided = opts.mode === 'twosided';
        /* الحقول غير المعروفة (حقول المصدر) تخرج كأعمدة إضافية بأسمائها —
           فتُعاد عند إعادة الاستيراد بالترتيب نفسه (دائرة نقل مغلقة مع Anki) */
        var extrasNames = [];
        pool.forEach(function (m) {
          (m.ankiFields || []).forEach(function (e) {
            if (e && e.name && extrasNames.indexOf(e.name) < 0) extrasNames.push(e.name);
          });
        });
        var colNames = twoSided
          ? ['guid', 'deck', 'tags', 'front', 'back']
          : ['guid', 'deck', 'tags', 'term', 'translation', 'example', 'example translation'];
        colNames = colNames.concat(extrasNames);
        var sepName = opts.separator || 'tab';
        var out = [];
        if (opts.ankiHeaders !== false) {
          out.push('#separator:' + sepName);
          out.push('#html:' + (htmlSafe ? 'false' : 'true'));
          if (opts.scope === 'deck' && opts.deckId && pool.every(function(m){return m.deckId===opts.deckId;})) out.push('#deck:' + (deckNames[opts.deckId] || ''));
          else out.push('#deck column:2'); /* القسم عمود في الملف عند الكل/المحدد */
          out.push('#tags column:3');
          out.push('#guid column:1');
          out.push('#columns:' + colNames.join(sep === '\t' ? '\t' : sep));
        }
        var isXlsx = opts.format === 'xlsx';
        var rowsOut = [];
        pool.forEach(function (m) {
          var term = m.originalForm || m.lemma || '';
          var tr = m.translation || '';
          var ex0 = (m.examples && m.examples[0]) ? m.examples[0] : null;
          var guid = m.ankiGuid || guidFor(m.id);
          var deckName = deckNames[m.deckId] || '';
          var tags = (m.tags || []).join(' ');
          var fields = twoSided
            ? [guid, deckName, tags, term, tr]
            : [guid, deckName, tags, term, tr, ex0 ? ex0.text : '', ex0 ? (ex0.translation || '') : ''];
          extrasNames.forEach(function (name) {
            var found = null;
            (m.ankiFields || []).forEach(function (e) { if (e && e.name === name) found = e.value; });
            fields.push(found == null ? '' : String(found));
          });
          if (htmlSafe && !isXlsx) fields = fields.map(function (f) { return String(f).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); });
          if (isXlsx) { rowsOut.push(fields.map(function (f) { return String(f == null ? '' : f); })); return; }
          var line = fields.map(function (f) { return quoteIfNeeded(String(f == null ? '' : f), sep); }).join(sep);
          out.push(line);
        });
        var fmtExt = { tsv: '.tsv', csv: '.csv', txt: '.txt' }[opts.format || 'txt'] || '.txt';
        var name = 'flashki-' + (opts.scope === 'deck' ? 'deck' : opts.scope === 'selected' ? 'selected' : 'all') + '-' + todayStamp() + fmtExt;
        /* المهمة 09: وضع XLSX — أعمدة وصفوف خام لكاتب الجداول (بلا ترويسات Anki) */
        if (isXlsx) {
          return { columns: colNames, rows: rowsOut, name: name.replace(/\.txt$/, '.xlsx'), count: pool.length, format: 'xlsx' };
        }
        var result = { text: out.join('\n') + '\n', name: name, count: pool.length, mediaNote: true, guardTransformed: 0 };
        /* المهمة 09: حماية الصيغ لملفات CSV (تفتح عادة في Excel) — بيان التحويلات.
           TXT/TSV بلا حماية عمداً: مسار Anki والهروب سيغيّر محتوى البطاقات (موثق). */
        if (opts.format === 'csv' && opts.safeFormulas !== false) {
          /* الفاصل الفعلي من opts.separator (قد يغيّره المستخدم) — الحارس عليه */
          var g = App.xlsxio ? App.xlsxio.guardDelimited(result.text, sep) : { text: result.text, transformed: 0 };
          result.text = g.text + (result.text.charAt(result.text.length - 1) === '\n' ? '' : '\n');
          result.guardTransformed = g.transformed;
        }
        return result;
      });
    });
  }

  function quoteIfNeeded(f, sep) {
    if (f.indexOf('"') < 0 && f.indexOf(sep) < 0 && f.indexOf('\n') < 0) return f;
    return '"' + f.replace(/"/g, '""') + '"';
  }
  function todayStamp() {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  }

  /* ═════════ حفظ الإعدادات وإعادة استخدامها ═════════ */
  var _settings = null;
  function loadSettings() {
    return App.db.kvGet('txioSettings').then(function (v) {
      _settings = v || { separator: 'auto', hasHeader: false, updateMode: 'skip', htmlSafe: false, language: '', direction: 't2n', ankiHeaders: true };
      return _settings;
    });
  }
  function saveSettings(s) {
    _settings = Object.assign({}, _settings || {}, s || {});
    return App.db.kvSet('txioSettings', _settings).then(function () { return _settings; });
  }


  /* ═════════ المهمة 09: JSON تبادل البطاقات — بصمة موثقة منفصلة عن النسخة الاحتياطية ═════════
     exportCardsJson → {format:'flashki-cards-json', version:1, cards:[…]}
     planCardsJson   → تمييز ثلاثي: تبادل بطاقات / نسخة احتياطية Flashki / JSON عشوائي
     الوسائط داخلها dataURL موثقة، واللغة صريحة لكل بطاقة (لا تُستنتج من واجهة التطبيق). */
  var CARDS_JSON_FORMAT = 'flashki-cards-json';
  function exportCardsJson(opts) {
    opts = opts || {};
    return App.store.getMeanings().then(function (meanings) {
      var pool = meanings || [];

      if (opts.scope === 'selected' && opts.ids) {
        var keep = {}; (opts.ids || []).forEach(function (id) { keep[id] = true; });
        pool = pool.filter(function (m) { return keep[m.id]; });
      }
      return App.store.getDecks().then(function (decks) {
        var deckNames = {};
        App.fullDeckPaths(decks || []).forEach(function (d) { deckNames[d.id] = d.name; });
        if(opts.scope==='deck' && opts.deckId) pool=pool.filter(function(m){
          return m.deckId===opts.deckId || (deckNames[m.deckId]||'').startsWith(deckNames[opts.deckId]+'::');
        });
        var cards = pool.map(function (m) {
          var ex0 = (m.examples && m.examples[0]) ? m.examples[0] : null;
          var card = {
            guid: m.ankiGuid || guidFor(m.id),
            deck: deckNames[m.deckId] || '',
            lang: m.language || '',
            front: m.originalForm || m.lemma || '',
            back: m.translation || '',
            example: ex0 ? (ex0.text || '') : '',
            exampleTranslation: ex0 ? (ex0.translation || '') : '',
            notes: m.notes || '',
            tags: (m.tags || []).slice(),
            ankiModel: m.ankiModel || null,
            ankiFields: m.ankiFields || []
          };
          if (m.media && Object.keys(m.media).length) card.media = m.media; /* dataURL — موثقة */
          return card;
        });
        var doc = {
          format: CARDS_JSON_FORMAT,
          version: 1,
          generated: new Date().toISOString(),
          count: cards.length,
          note: 'صيغة تبادل بطاقات Flashki — ليست نسخة احتياطية؛ لا تستعيد بها مكتبة كاملة',
          cards: cards
        };
        var d = new Date();
        function p2(x) { return ('0' + x).slice(-2); }
        var name = 'flashki-cards-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.json';
        return { json: doc, text: JSON.stringify(doc, null, 2), name: name, count: cards.length };
      });
    });
  }
  function classifyJson(obj) {
    /* تمييز صارم بلا تخمين: تبادل بطاقات / نسخة احتياطية / غير معروف */
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      if (obj.format === CARDS_JSON_FORMAT && Array.isArray(obj.cards)) return 'cards';
      /* شكل النسخة الاحتياطية: مصفوفات decks/cards/meanings كما يعرفها previewImport */
      if (Array.isArray(obj.decks) && Array.isArray(obj.cards)) return 'backup';
    }
    return 'unknown';
  }
  function planCardsJson(obj) {
    var kind = classifyJson(obj);
    if (kind === 'backup') {
      return { ok: false, kind: kind, error: 'هذا الملف نسخة احتياطية Flashki كاملة — استخدم الإعدادات ← البيانات ← استيراد البطاقات للاستعادة الشاملة. لن يُستورد هنا كتبادل بطاقات.' };
    }
    if (kind !== 'cards') {
      return { ok: false, kind: kind, error: 'JSON غير معروف — لا بصمة تبادل بطاقات (' + CARDS_JSON_FORMAT + ') ولا شكل نسخة احتياطية. لم يُغيَّر شيء.' };
    }
    var cards = obj.cards.filter(function (c) { return c && typeof c === 'object'; });
    if (!cards.length) return { ok: false, kind: 'cards', error: 'لا بطاقات داخل الملف' };
    /* بناء صفوف على شكل مركز النقل: عمود لكل حقل + عمود لغة صريح — الربط الثابت */
    var columns = ['guid', 'deck', 'lang', 'front', 'back', 'tags', 'example', 'example translation', 'notes'];
    var rows = cards.map(function (c) {
      return [String(c.guid || ''), String(c.deck || ''), String(c.lang || ''),
        String(c.front || ''), String(c.back || ''),
        Array.isArray(c.tags) ? c.tags.join(', ') : String(c.tags || ''),
        String(c.example || ''), String(c.exampleTranslation || ''), String(c.notes || '')];
    });
    var map = [1, 3, 4, 5, 6, 7, 8].map(function (i) { return columns[i]; });
    /* خريطة ثابتة: guid←0, deck←1, lang←2, front←3, back←4, tags←5, example←6, exTr←7, notes←8 */
    var fixedMap = { 0: 'guid', 1: 'deck', 2: 'lang', 3: 'front', 4: 'back', 5: 'tags', 6: 'example', 7: 'exampleTranslation', 8: 'notes', lang: 2 };
    return { ok: true, kind: 'cards', parsed: { ok: true, rows: rows, columns: columns, hasHeader: false, source: 'json-cards', errors: [] }, map: fixedMap, count: cards.length, mediaNote: 'وسائط البطاقات داخل الملف (dataURL) تُدمج من محتوى الملف الأصلي عند الالتزام — انظر بطاقات المصدر' };
  }


  /* المهمة 09: دمج وسائط JSON تبادل البطاقات بعد الالتزام — حسب GUID الموثق.
     تُدمج بمحتواها dataURL فوق معاني الدفعة (بلا مساس بمعاني أخرى) وتُعلن الأعداد. */
  function applyCardsJsonMedia(obj) {
    if (!obj || classifyJson(obj) !== 'cards') return Promise.resolve({ merged: 0, missing: 0 });
    var cards = obj.cards.filter(function (c) { return c && c.media && Object.keys(c.media).length; });
    return App.db.getAll('meanings').then(function (all) {
      var byGuid = {};
      (all || []).forEach(function (m) { if (m.ankiGuid) byGuid[String(m.ankiGuid)] = m; });
      var merged = 0, missing = 0;
      var chain = Promise.resolve();
      cards.forEach(function (c) {
        chain = chain.then(function () {
          var m = byGuid[String(c.guid || '')];
          if (!m) { missing++; return; }
          var media = Object.assign({}, m.media || {}, c.media);
          m.media = media;
          m.updatedAt = Date.now();
          merged++;
          return App.db.put('meanings', m);
        });
      });
      return chain.then(function () { return { merged: merged, missing: missing }; });
    });
  }

  /* ═════════ المهمة 09: معاينة مقسمة بق_progress وإلغاء — بلا أي كتابة ═════════
     تجزئ previewBatch لدفاتر كبيرة: كل chunk نتيجة جزئية للعرض فقط، والإلغاء يعيد
     cancelled=true وقد كُتب صفر. الالتزام نفسه معاملة ذرية واحدة — لا حفظ جزئي أبداً. */
  function previewBatchChunked(parsed, map, settings, lib, opts) {
    opts = opts || {};
    var chunkSize = Math.max(50, opts.chunkSize || 200);
    var onProgress = opts.onProgress || function () {};
    var shouldCancel = opts.shouldCancel || function () { return false; };
    return new Promise(function (resolve, reject) {
      var allRows = parsed.rows || [], seen=Object.create(null);
      var acc = { counts: { 'new': 0, update: 0, duplicate: 0, rejected: 0 }, rows: [], rejectedReasons: [], language: '', direction: '', extrasNames: [] };
      var i = 0;
      function step() {
        if (shouldCancel()) { resolve({ cancelled: true, written: false }); return; }
        var end = Math.min(i + chunkSize, allRows.length);
        var part = { rows: allRows.slice(i, end) };
        var sub = previewBatch(Object.assign({}, parsed, { rows: part.rows }), map, {...settings,_seen:seen,_offset:i}, lib);
        /* المهمة 09 — إصلاح اكتُشف بالاختبار: item.idx نسبي للشريحة، والالتزام يقرأ
           parsed.rows[item.idx] على الملف الكامل — يُزاح الفهرس إلى المدى العالمي */
        sub.rows.forEach(function (r) { r.idx = (r.idx || 0) + i; });
        acc.counts['new'] += sub.counts['new']; acc.counts.update += sub.counts.update;
        acc.counts.duplicate += sub.counts.duplicate; acc.counts.rejected += sub.counts.rejected;
        for(const row of sub.rows)acc.rows.push(row);
        acc.rejectedReasons.push(...sub.rejectedReasons.slice(0, 10));
        acc.language = sub.language; acc.direction = sub.direction;
        acc.extrasNames = sub.extrasNames;
        i = end;
        onProgress({ done: i, total: allRows.length, pct: Math.round(i * 100 / Math.max(1, allRows.length)) });
        if (i >= allRows.length) { resolve({ cancelled: false, report: acc }); return; }
        setTimeout(step, 0); /* يعيد نفس النفس للواجهة — بلا تجميد */
      }
      step();
    });
  }

  App.fullDeckPaths = function(decks){
    var byId=new Map(decks.map(function(d){return [d.id,d];}));
    return decks.map(function(d){
      var name=d.name, parent=byId.get(d.parentId), seen=new Set([d.id]);
      while(parent && !seen.has(parent.id)){
        seen.add(parent.id);
        if(!name.startsWith(parent.name+'::'))name=parent.name+'::'+name;
        parent=byId.get(parent.parentId);
      }
      return Object.assign({},d,{name:name});
    });
  };
  App.txio = {
    TARGETS: TARGETS, SEP_CHARS: SEP_CHARS,
    parseText: parseText, autoMap: autoMap,
    previewBatch: previewBatch, commitBatch: commitBatch, undoPackage:undoPackage, undoBatch: undoBatch,
    getLibraryIndex: getLibraryIndex, buildExport: buildExport,
    /* المهمة 09: JSON تبادل البطاقات + معاينة مقسمة + تصنيف JSON الصارم */
    exportCardsJson: exportCardsJson, planCardsJson: planCardsJson, classifyJson: classifyJson,
    applyCardsJsonMedia: applyCardsJsonMedia,
    previewBatchChunked: previewBatchChunked, CARDS_JSON_FORMAT: CARDS_JSON_FORMAT,
    guidFor: guidFor, loadSettings: loadSettings, saveSettings: saveSettings,
    normalizeTerm: normalizeTerm
  };
})();
