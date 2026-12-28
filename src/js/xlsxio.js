/* Flashki — xlsxio.js : XLSX للتبادل العام وJSON تبادل البطاقات — المهمة 09
   ═══ مسار مستقل عن استعادة نسخة Flashki وعن رزم Anki ═══
   • XLSX = ZIP من XML — يُقرأ ويُكتب أصلياً عبر مبدّئات ZIP الموثقة في apkg/apkg-export
     (بلا أي مكتبة خارجية أو رخصة، وبلا تنفيذ صيغ).
   • القراءة: workbook.xml (أوراق) + rels + sharedStrings + worksheets — الخلية دائماً
     نص: t="s" سلسلة مشتركة، t="inlineStr" نص مضمّن، t="str" ناتج مخزن، t="n"/رقم
     قيمة مخزنة كنص، t="b" TRUE/FALSE، t="e" نص الخطأ. وسم <f> (الصيغة) يُتجاهل
     كلياً ولا يُنفَّذ أبداً — يُعدّ ويُعلن فقط.
   • الأمان: رفض DOCTYPE/ENTITY (لا كيانات خارجية)، حدود حجم apkg نفسها، تعقيم XML.
   • الكتابة: حزمة صغيرة صحيحة ([Content_Types] + rels + workbook + styles + sheet)
     بخلايا inlineStr — تُفتح في Excel/LibreOffice/openpyxl.
   • حارس الصيغ (CSV Injection — OWASP): خلية تبدأ بـ = + - @ أو جدولة/CR تُسبق بـ '
     عند التصدير للجداول (XLSX/CSV) مع إحصاء التحويلات وبيانها، والاستيراد يفك الهروب
     نفسه تناظرياً. ملفات Anki النصية (TSV/TXT) بلا حماية عمداً — الهروب سيغيّر محتوى
     البطاقات داخل Anki (موثق في المصفوفة).
   • JSON تبادل البطاقات: بصمة format:'flashki-cards-json' — لا يُعتبر نسخة احتياطية
     ولا تُعتبر النسخة الاحتياطية تبادلَ بطاقات (رفض متبادل بإرشاد)، والملف العشوائي
     مرفوض بلا كتابة.
   • المصفوفة: الصيغ المدعومة فعلياً لكل اتجاه وكل منصة — مصدر واحد للحق تستهلكه
     الواجهة والتقرير، ولا يُعلن اتجاه لم يُختبر. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  /* ═════════ أدوات XML — تعقيم وفك ═════════ */
  function xmlEscape(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '') /* محارف تحكم غير مشروعة في XML */
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function xmlUnescape(s) {
    return String(s == null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#([0-9]+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  function assertNoEntities(name, xml) {
    /* لا DOCTYPE ولا ENTITY — لا كيانات خارجية ولا توسيع متسلسل */
    if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) {
      throw new Error(name + ': تعريف كيانات XML (DOCTYPE/ENTITY) مرفوض — لا موارد خارجية');
    }
  }

  /* ═════════ حارس الصيغ — OWASP CSV Injection ═════════ */
  var DANGEROUS_FIRST = ['=', '+', '-', '@', '\t', '\r'];
  function isFormulaLike(text) {
    var s = String(text == null ? '' : text);
    if (!s.length) return false;
    return DANGEROUS_FIRST.indexOf(s.charAt(0)) >= 0;
  }
  function guardCell(text) {
    var s = String(text == null ? '' : text);
    if (isFormulaLike(s)) return { text: "'" + s, transformed: true };
    return { text: s, transformed: false };
  }
  function unguardCell(text) {
    var s = String(text == null ? '' : text);
    if (s.charAt(0) === "'" && DANGEROUS_FIRST.indexOf(s.charAt(1)) >= 0) return { text: s.slice(1), untransformed: true };
    return { text: s, untransformed: false };
  }
  /* فاصل سطر CSV واعٍ بالاقتباس ("" هروباً) — الحارس يرى الخلية الحقيقية لا شظاياها */
  function splitQuotedLine(line, sep) {
    var cells = [], cur = '', inQ = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (inQ) {
        if (ch === '"') { if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else {
        if (ch === '"') inQ = true;
        else if (ch === sep) { cells.push(cur); cur = ''; }
        else cur += ch;
      }
    }
    cells.push(cur);
    return cells;
  }
  function needsQuote(text, sep) {
    return text.indexOf('"') >= 0 || text.indexOf(sep) >= 0 || text.indexOf('\n') >= 0;
  }
  function wrapQuote(text) { return '"' + text.replace(/"/g, '""') + '"'; }
  /* حارس دفعي للجداول النصية (TSV/CSV) — يعيد النص + عدد التحويلات */
  function guardDelimited(text, sep) {
    var rows = String(text || '').split('\n');
    var transformed = 0;
    var out = rows.map(function (line) {
      if (line.charAt(0) === '#' || !line) return line; /* ترويسات Anki وأسطر فارغة بلا لمس */
      var cells = splitQuotedLine(line, sep);
      for (var i = 0; i < cells.length; i++) {
        var g = guardCell(cells[i]);
        if (g.transformed) { cells[i] = g.text; transformed++; }
      }
      return cells.map(function (c) { return needsQuote(c, sep) ? wrapQuote(c) : c; }).join(sep);
    });
    return { text: out.join('\n'), transformed: transformed };
  }
  function unguardDelimited(text, sep) {
    var rows = String(text || '').split('\n');
    var untransformed = 0;
    var out = rows.map(function (line) {
      if (line.charAt(0) === '#' || !line) return line;
      var cells = splitQuotedLine(line, sep);
      for (var i = 0; i < cells.length; i++) {
        var u = unguardCell(cells[i]);
        if (u.untransformed) { cells[i] = u.text; untransformed++; }
      }
      return cells.map(function (c) { return needsQuote(c, sep) ? wrapQuote(c) : c; }).join(sep);
    });
    return { text: out.join('\n'), untransformed: untransformed };
  }

  /* ═════════ قراءة XLSX ═════════ */
  function colLetterToIndex(ref) {
    var m = /^([A-Z]+)(\d+)$/.exec(String(ref || '').trim().toUpperCase());
    if (!m) return null;
    var col = 0, letters = m[1];
    for (var i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
    return { col: col - 1, row: parseInt(m[2], 10) - 1 };
  }
  function readSharedStrings(xml) {
    var out = [];
    assertNoEntities('sharedStrings.xml', xml);
    /* كل <si> — نص مباشر أو تجميع <r><t> */
    var siRe = /<si[\s>]([\s\S]*?)<\/si>/g, m;
    while ((m = siRe.exec(xml))) {
      var body = m[1];
      var text = '';
      var tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g, t;
      while ((t = tRe.exec(body))) text += t[1] != null ? t[1] : '';
      out.push(xmlUnescape(text));
    }
    return out;
  }
  function readWorkbook(xml) {
    assertNoEntities('workbook.xml', xml);
    var sheets = [];
    var re = /<sheet\s[^>]*\/>/g, m;
    while ((m = re.exec(xml))) {
      var tag = m[0];
      var name = /name="([^"]*)"/.exec(tag);
      var rid = /r:id="([^"]*)"/.exec(tag);
      if (name && rid) sheets.push({ name: xmlUnescape(name[1]), rid: rid[1] });
    }
    return sheets;
  }
  function readRels(xml) {
    assertNoEntities('workbook.xml.rels', xml);
    var map = {};
    var re = /<Relationship\s[^>]*\/>/g, m;
    while ((m = re.exec(xml))) {
      var id = /Id="([^"]*)"/.exec(m[0]);
      var target = /Target="([^"]*)"/.exec(m[0]);
      if (id && target) map[id[1]] = target[1];
    }
    return map;
  }
  /* قراءة ورقة — الخلايا نصوص دائماً، الصيغ لا تُنفَّذ */
  function readSheetXml(xml, shared) {
    assertNoEntities('worksheet.xml', xml);
    var stats = { formulas: 0, cells: 0, emptyCells: 0 };
    var rowsOut = [];
    var rowRe = /<row\s[^>]*>([\s\S]*?)<\/row>/g, rm;
    var maxCol = 0;
    while ((rm = rowRe.exec(xml))) {
      var body = rm[1];
      var cells = [];
      var cRe = /<c\s([^>]*)>([\s\S]*?)<\/c>|<c\s([^>]*)\/>/g, cm;
      var placed = {};
      while ((cm = cRe.exec(body))) {
        var attrs = cm[1] != null ? cm[1] : cm[3];
        var inner = cm[2] != null ? cm[2] : '';
        var refM = /r="([A-Z]+\d+)"/i.exec(attrs);
        var typeM = /t="([A-Za-z]+)"/.exec(attrs);
        var type = typeM ? typeM[1] : 'n';
        var idx = refM ? colLetterToIndex(refM[1]) : null;
        if (idx == null) idx = { col: cells.length, row: rowsOut.length };
        var value = '';
        if (/<f[\s>]/.test(inner)) stats.formulas++; /* الصيغة موجودة — تُعد ولا تُنفَّذ */
        var vM = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        if (type === 'inlineStr') {
          var isM = /<is[\s>]([\s\S]*?)<\/is>/.exec(inner);
          if (isM) {
            var tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, tm, acc = '';
            while ((tm = tRe.exec(isM[1]))) acc += tm[1];
            value = xmlUnescape(acc);
          }
        } else if (vM) {
          if (type === 's') value = shared[parseInt(vM[1], 10)] != null ? shared[parseInt(vM[1], 10)] : '';
          else if (type === 'str') value = xmlUnescape(vM[1]); /* ناتج صيغة مخزن — كنص فقط */
          else if (type === 'b') value = (vM[1] === '1' || vM[1] === 'true') ? 'TRUE' : 'FALSE';
          else if (type === 'e') value = xmlUnescape(vM[1]);
          else value = String(vM[1]); /* أرقام وتواريخ: القيمة المخزنة كنص حرفي — بلا تفسير تنسيق (موثق) */
        }
        if (String(value) === '') stats.emptyCells++;
        stats.cells++;
        placed[idx.col] = String(value);
        if (idx.col + 1 > maxCol) maxCol = idx.col + 1;
      }
      for (var c = 0; c < maxCol; c++) cells[c] = placed[c] != null ? placed[c] : '';
      rowsOut.push(cells);
    }
    return { rows: rowsOut, stats: stats, maxCol: maxCol };
  }
  function readXlsx(bytes) {
    if (!App.apkg) return Promise.reject(new Error('apkg (ZIP) غير محمل'));
    var zip = App.apkg.parseZip(bytes);
    var byName = {};
    zip.entries.forEach(function (e) { byName[e.name] = e; });
    function entry(name) {
      if (!byName[name]) return Promise.resolve(null);
      return App.apkg.readEntry(bytes, byName[name]);
    }
    return entry('xl/workbook.xml').then(function (wb) {
      if (!wb) throw new Error('XLSX بلا xl/workbook.xml — ملف جدول غير صالح');
      var wbText = new TextDecoder('utf-8').decode(wb);
      var sheets = readWorkbook(wbText);
      if (!sheets.length) throw new Error('لا أوراق عمل داخل XLSX');
      return entry('xl/_rels/workbook.xml.rels').then(function (rels) {
        var relMap = rels ? readRels(new TextDecoder('utf-8').decode(rels)) : {};
        return entry('xl/sharedStrings.xml').then(function (ss) {
          var shared = ss ? readSharedStrings(new TextDecoder('utf-8').decode(ss)) : [];
          function readSheetByIndex(i) {
            if (i >= sheets.length) return Promise.resolve(null);
            var target = (relMap[sheets[i].rid] || '').replace(/^\//, '');
            var path = target.indexOf('xl/') === 0 ? target : 'xl/' + target;
            return entry(path).then(function (sh) {
              var parsed = sh ? readSheetXml(new TextDecoder('utf-8').decode(sh), shared) : null;
              sheets[i].data = parsed;
              return readSheetByIndex(i + 1);
            });
          }
          return readSheetByIndex(0).then(function () {
            return {
              ok: true, sheets: sheets.map(function (s) { return { name: s.name, rows: s.data ? s.data.rows.length : 0 }; }),
              stats: { totalFormulas: sheets.reduce(function (a, s) { return a + (s.data ? s.data.stats.formulas : 0); }, 0) },
              sheetByName: function (name) {
                for (var i = 0; i < sheets.length; i++) if (sheets[i].name === name) return sheets[i].data;
                return null;
              }
            };
          });
        });
      });
    });
  }
  /* تحويل ورقة إلى شكل مركز النقل: أعمدة من أول صف + صفوف نصية.
     unguard: فك هروب حماية الصيغ تناظرياً (ملفاتنا المصدّرة) — مع إحصاء الفك لبيانه. */
  function sheetToParsed(sheet, opts) {
    opts = opts || {};
    var rows = (sheet.rows || []).map(function (r) { return (r || []).slice(); });
    if (!rows.length) return { ok: false, errors: ['ورقة العمل فارغة'], rows: [], columns: [], hasHeader: false };
    var headerRow = null;
    if (opts.hasHeader) { headerRow = rows[0]; rows = rows.slice(1); }
    var unguarded = 0;
    if (opts.unguard !== false) {
      rows = rows.map(function (r) {
        return r.map(function (cell) {
          var u = unguardCell(cell);
          if (u.untransformed) unguarded++;
          return u.text;
        });
      });
    }
    return {
      ok: rows.length > 0, rows: rows,
      columns: headerRow ? headerRow.map(function (h) { return String(h).trim(); }) : rows[0].map(function (_, i) { return 'عمود ' + (i + 1); }),
      hasHeader: !!headerRow, headerFrom: headerRow ? 'first-row' : '',
      source: 'xlsx', unguarded: unguarded, errors: []
    };
  }

  /* ═════════ كتابة XLSX — حزمة صغيرة صحيحة بخلايا inlineStr ═════════ */
  function colIndexToLetter(i) {
    var s = '';
    i = i + 1;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  var CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';
  var ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  var STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    '</styleSheet>';
  function buildSheetXml(columns, rows, guardStats) {
    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
    var all = [columns].concat(rows);
    for (var r = 0; r < all.length; r++) {
      xml += '<row r="' + (r + 1) + '">';
      var line = all[r] || [];
      for (var c = 0; c < line.length; c++) {
        var raw = String(line[c] == null ? '' : line[c]);
        var g = guardCell(raw);
        if (g.transformed) guardStats.transformed++;
        /* الخلية دائماً inlineStr — نص حرفي، لا صيغ ولا أرقام مفسرة */
        xml += '<c r="' + colIndexToLetter(c) + (r + 1) + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(g.text) + '</t></is></c>';
      }
      xml += '</row>';
    }
    xml += '</sheetData></worksheet>';
    return xml;
  }
  function writeXlsx(sheetName, columns, rows) {
    if (!App.apkgExport || !App.apkgExport.zipWriteEntries) return Promise.reject(new Error('كاتب ZIP غير متاح'));
    if (!columns || !columns.length) return Promise.reject(new Error('لا أعمدة للتصدير'));
    var guardStats = { transformed: 0 }; /* بيان التحويلات: الخلايا المحمية من التنفيذ كصيغ */
    var sheetXml = buildSheetXml(columns, rows, guardStats);
    var safeName = String(sheetName || 'Flashki').replace(/[\[\]\*\?\/\\:]/g, ' ').slice(0, 31) || 'Flashki';
    var workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="' + xmlEscape(safeName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>';
    var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';
    var entries = [
      { name: '[Content_Types].xml', data: new TextEncoder().encode(CONTENT_TYPES) },
      { name: '_rels/.rels', data: new TextEncoder().encode(ROOT_RELS) },
      { name: 'xl/workbook.xml', data: new TextEncoder().encode(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', data: new TextEncoder().encode(wbRels) },
      { name: 'xl/styles.xml', data: new TextEncoder().encode(STYLES) },
      { name: 'xl/worksheets/sheet1.xml', data: new TextEncoder().encode(sheetXml) }
    ];
    return App.apkgExport.zipWriteEntries(entries).then(function (bytes) {
      var d = new Date();
      function p2(x) { return ('0' + x).slice(-2); }
      var name = 'flashki-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.xlsx';
      return { bytes: bytes, name: name, guardTransformed: guardStats.transformed, rows: rows.length, columns: columns.length };
    });
  }

  /* ═════════ تقرير الفروق بعد الذهاب والإياب ═════════ */
  /* sourceRows/targetRows: مصفوفات صفوف (نصية) — keyFn يميز الصف (افتراضي: عمود 0) */
  function roundTripDiff(sourceRows, targetRows, keyFn) {
    keyFn = keyFn || function (r) { return String(r && r[0] != null ? r[0] : ''); };
    function norm(v) { return String(v == null ? '' : v); }
    function normRow(r) { return (r || []).map(norm); }
    var src = {}, tgt = {}, order = [];
    normRow(0) && 0;
    (sourceRows || []).forEach(function (r, i) {
      var k = keyFn(r) || ('#' + i);
      if (k in src) k = k + '#' + i;
      src[k] = normRow(r); order.push(k);
    });
    (targetRows || []).forEach(function (r, i) {
      var k = keyFn(r) || ('#' + i);
      if (k in tgt) k = k + '#' + i;
      tgt[k] = normRow(r);
    });
    var added = [], removed = [], changed = [], identical = 0;
    Object.keys(src).forEach(function (k) {
      if (!(k in tgt)) { removed.push({ key: k, row: src[k] }); return; }
      var a = src[k], b = tgt[k];
      var diffs = [];
      var n = Math.max(a.length, b.length);
      for (var i = 0; i < n; i++) {
        if (norm(a[i]) !== norm(b[i])) diffs.push({ col: i, before: norm(a[i]), after: norm(b[i]) });
      }
      if (!diffs.length) identical++;
      else changed.push({ key: k, diffs: diffs.slice(0, 6), total: diffs.length });
    });
    Object.keys(tgt).forEach(function (k) {
      if (!(k in src)) added.push({ key: k, row: tgt[k] });
    });
    return {
      countIn: (sourceRows || []).length, countOut: (targetRows || []).length,
      identical: identical, added: added.length, removed: removed.length, changed: changed.length,
      samples: { added: added.slice(0, 3), removed: removed.slice(0, 3), changed: changed.slice(0, 6) },
      ok: !added.length && !removed.length && !changed.length
    };
  }

  /* ═════════ مصفوفة الصيغ — مصدر واحد للحق ═════════
     platforms: web = المتصفح وغلاف الويب (wasm) · desktop = Tauri · android = أندرويد.
     tested: ما أُختبِر فعلاً في هذه النسخة — لا يُعلن اتجاه بلا اختبار.
     محرك الواجهة واحد (JS + sql.js) على المنصات الثلاث، لكن الأقخة الأصلية للحفظ
     تختلف، وغير المختبر يُعلن بصراحة كـ same-code-untested. */
  var FORMATS = [
    {
      id: 'txt', label: 'TXT / TSV / CSV (ترويسات Anki)',
      'import': { web: true, desktop: 'same-code', android: 'same-code' },
      'export': { web: true, desktop: true, android: true },
      tested: { 'import': ['web'], 'export': ['web', 'desktop-bridge', 'android-bridge'] },
      notes: 'مهمة 05 — مختبر الاتجاهين + فتح في Anki. حماية الصيغ معطلة عمداً هنا (الهروب يغيّر محتوى البطاقات داخل Anki).'
    },
    {
      id: 'xlsx', label: 'XLSX (جداول عامة)',
      'import': { web: true, desktop: 'same-code', android: 'same-code' },
      'export': { web: true, desktop: 'same-code', android: 'same-code' },
      tested: { 'import': ['web', 'openpyxl-files'], 'export': ['web', 'openpyxl-verify'] },
      notes: 'مهمة 09 — الخلايا نصوص، الصيغ لا تُنفَّذ (تُعد وتُعلن)، حماية الصيغ مفعّلة مع بيان التحويلات. التواريخ تُقرأ كنص مخزن حرفي بلا تفسير تنسيق.'
    },
    {
      id: 'json-cards', label: 'JSON تبادل البطاقات (flashki-cards-json)',
      'import': { web: true, desktop: 'same-code', android: 'same-code' },
      'export': { web: true, desktop: 'same-code', android: 'same-code' },
      tested: { 'import': ['web'], 'export': ['web'] },
      notes: 'مهمة 09 — بصمة format=flashki-cards-json موثقة، منفصلة تماماً عن نسخة Flashki الاحتياطية (رفض متبادل بإرشاد). JSON عشوائي مرفوض بلا كتابة.'
    },
    {
      id: 'apkg', label: 'APKG (رزم Anki)',
      'import': { web: true, desktop: 'same-code', android: 'same-code' },
      'export': { web: true, desktop: 'same-code', android: 'same-code' },
      tested: { 'import': ['web'], 'export': ['web', 'anki-26.11'] },
      notes: 'مهام 06–07 — محتوى بلا تقدم؛ تحقق فعلي داخل Anki 26.11.'
    },
    {
      id: 'colpkg', label: 'COLPKG (مجموعة Anki كاملة)',
      'import': { web: true, desktop: 'same-code', android: 'same-code' },
      'export': { web: true, desktop: 'same-code', android: 'same-code' },
      tested: { 'import': ['web', 'anki-26.11-fixtures'], 'export': ['web', 'anki-26.11-import'] },
      notes: 'مهمة 08 — مكتبة منفصلة افتراضياً؛ الاستيراد في Anki يستبدل المجموعة؛ revlog لا يُنقل.'
    },
    {
      id: 'flashki-backup', label: 'نسخة Flashki الاحتياطية (JSON)',
      'import': { web: true, desktop: true, android: true },
      'export': { web: true, desktop: true, android: true },
      tested: { 'import': ['web'], 'export': ['web', 'desktop-bridge', 'android-bridge'] },
      notes: 'مهمة 02 — استعادة شاملة بعد معاينة وتأكيد؛ ليست صيغة تبادل مع برامج أخرى.'
    }
  ];
  function formatMatrix(platforms) {
    return FORMATS.map(function (f) {
      function cell(dir) {
        var v = f[dir][platforms] || f[dir].web;
        var isTested = f.tested[dir] && f.tested[dir].indexOf(platforms) >= 0;
        if (v === true) return { supported: true, tested: isTested, label: isTested ? 'مدعوم — مختبر' : 'مدعوم (نفس المسار البرمجي — غير مختبر على هذه المنصة)' };
        if (v === 'same-code') return { supported: true, tested: false, label: 'نفس المسار البرمجي — غير مختبر فعلياً على هذه المنصة' };
        return { supported: false, tested: false, label: 'غير مدعوم' };
      }
      return { id: f.id, label: f.label, 'import': cell('import'), 'export': cell('export'), notes: f.notes };
    });
  }

  /* ═════════ الواجهة العامة ═════════ */
  App.xlsxio = {
    readXlsx: readXlsx,
    sheetToParsed: sheetToParsed,
    writeXlsx: writeXlsx,
    guardCell: guardCell,
    unguardCell: unguardCell,
    guardDelimited: guardDelimited,
    unguardDelimited: unguardDelimited,
    isFormulaLike: isFormulaLike,
    roundTripDiff: roundTripDiff,
    FORMATS: FORMATS,
    formatMatrix: formatMatrix
  };
})();
