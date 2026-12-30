/* Flashki — handlers-import-export.js : الاستيراد والتصدير: مركز النقل JSON/TXT/CSV/XLSX ومصفوفة الصيغ وAPKG وCOLPKG والمسح الآمن
   (المهمة 35: مستخرج حرفياً من handlers.js الأصلي عبر أداة AST —
    المراجع العابرة للمجالات مُعاد توجيهها إلى النطاق المشترك S؛ لا bundler:
    تُحمَّل في index.html قبل handlers.js — المجمِّع — بالترتيب نفسه.) */
window.App = window.App || {};
window.App._hScope = window.App._hScope || {};
(function () {
  'use strict';
  var App = window.App, U = App.util, D = App.db;
  var S = window.App._hScope;
  function getEl(id) { return U.getEl(id); }
  function showModal(id) { getEl(id).classList.add('show'); }
  function closeModal(el) {
    if (typeof el === 'string') el = getEl(el);
    if (el && el.classList) {
      el.classList.remove('show');
      if (el.id === 'storyResultModal') {
        if (App.tts && App.tts.cancel) App.tts.cancel();
        if (typeof S.hideStoryWordPopover === 'function') S.hideStoryWordPopover();
      }
      if (el.id === 'createDeckModal') {
        var ds = getEl('deckSelect');
        if (ds && ds.value === '__new__') {
          ds.value = App.state.decks.length ? App.state.decks[0].id : '';
        }
      }
    }
  }

function exportLibraryJson() {
    App.store.exportData().then(function (data) {
      return App.store.exportWithAudio(data).then(App.deckMedia.portable);
    }).then(function (data) {
      var json = JSON.stringify(data, null, 2);
      var name = 'flashki-backup-' + U.todayKey() + '.json';
      /* داخل التطبيق: حفظ مباشر في مجلد التنزيلات — وسم <a download> لا يعمل في webview تورّي */
      if (S.isTauri()) {
        return window.__TAURI__.core.invoke('save_export_file', { fileName: name, contents: json }).then(function (p) {
          U.toast(App.t('exportedOkFile') + ' — ' + p, 'success', 9000);
        });
      }
      /* أندرويد: حفظ عبر الجسر الأصلي في Download/Flashki (MediaStore — بلا أذونات) */
      if (window.FlashkiAndroid && typeof window.FlashkiAndroid.saveExportFile === 'function') {
        var b64 = btoa(unescape(encodeURIComponent(json)));
        var savedPath = window.FlashkiAndroid.saveExportFile(name, b64);
        if (savedPath) {
          U.toast(App.t('exportedOkFile') + ' — ' + savedPath, 'success', 9000);
          return;
        }
        U.toast(App.t('importFailed') || 'فشل حفظ الملف', 'error');
        return;
      }
      var blob = new Blob([json], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      U.toast(App.t('exportedOk'), 'success');
    }).catch(function (err) {
      console.error('Export error:', err);
      U.toast(App.t('importFailed') || 'فشل التصدير', 'error');
    });
  }
 S.exportLibraryJson = exportLibraryJson;


  function doImport(file) {
    /* المهمة 02: معاينة وتحقق قبل أي كتابة — ملف تالف أو غير صالح → رسالة واضحة
       ولم يُغيَّر شيء؛ الاستعادة الكاملة بديلة للمكتبة (مسار مستقل عن إضافة بطاقات) */
    var reader = new FileReader();
    reader.onload = function () {
      var json;
      try { json = JSON.parse(reader.result); }
      catch (e) { U.toast('الملف تالف — ليس JSON صالحاً ولم يُغيَّر شيء في مكتبتك', 'error', 8000); return; }
      /* المهمة 09: JSON تبادل البطاقات ليس نسخة احتياطية — توجيه واضح بلا أي كتابة */
      if (App.txio.classifyJson(json) === 'cards') {
        U.toast(App.t('jsonRoutingCards'), 'info', 9000);
        return;
      }
      App.store.previewImport(json).then(function (rep) {
        if (!rep.ok) {
          var why = (rep.rejected && rep.rejected.reasons && rep.rejected.reasons.slice(0, 3).join('؛ ')) || '';
          U.toast('استعادة مرفوضة — ' + (rep.error || App.t('restoreInvalidFile')) + (why ? ' — ' + why : ''), 'error', 9000);
          return;
        }
        var summary = 'استعادة نسخة كاملة؟ ستُستبدل المكتبة الحالية بالكامل بمحتوى الملف:\n' +
          App.t('restoreDecksLbl') + rep.counts.decks + App.t('restoreCardsLbl') + rep.counts.cards + ' · سجل مراجعات: ' + rep.counts.reviews +
          (rep.counts.aiGens ? App.t('restoreGenLbl') + rep.counts.aiGens : '') +
          (rep.counts.audioCache ? App.t('restoreAudioLbl') + rep.counts.audioCache : '') +
          ((rep.rejected.cards + rep.rejected.reviews + rep.rejected.decks) ? '\nصفوف غير صالحة ستُهمل (بلا اختلاق): ' + (rep.rejected.cards + rep.rejected.reviews + rep.rejected.decks) : '') +
          (rep.warnings.length ? App.t('restoreWarnLbl') + rep.warnings.slice(0, 3).join('؛ ') : '');
        if (!confirm(summary)) return;
        (App.vault ? App.vault.before('restore').then(function(){return App.store.importData(json);}) : App.store.importData(json)).then(function (rr) {
          return Promise.all([App.store.getDecks(), App.store.getCards(), App.store.getReviews(), App.store.getSettings(), App.store.getProfile()]);
        }).then(function (r) {
          App.state.decks = r[0]; App.state.cards = r[1]; App.state.reviews = r[2];
          App.state.reviewsLoaded = 'full'; /* (+33) الاستعادة تعيد بناء الحالة من الجداول كاملة */
          App.state.settings = r[3];
          if (r[4]) App.state.profile = r[4];
          S.applyTheme();
          App.i18n.applyLang(App.state.settings.lang || 'ar');
          App.render.renderAll();
          if (App.render.updateLangLabels) App.render.updateLangLabels();
          if (App.precache) App.precache.scanAndQueue(); /* البطاقات المستوردة تحتاج أصواتها */
          if (Array.isArray(json.stories)) {
            if(App.vault) return App.vault.reloaded();
            return App.store.recentFromLibrary().then(function(recent){App.state.recentStories=recent;});
          }
          U.toast('تمت الاستعادة', 'success');
        }).catch(function (err) {
          console.error('Import error:', err);
          U.toast('فشل الاستعادة — مكتبتك كما هي ونسخة قابلة للاستعادة محفوظة: ' + ((err && err.message) || ''), 'error', 10000);
        });
      }).catch(function (err) {
        console.error('Preview error:', err);
        U.toast(App.t('restoreCheckFail') + ((err && err.message) || ''), 'error', 8000);
      });
    };
    reader.readAsText(file);
  }
 S.doImport = doImport;


  let wiping=false;
  function doWipe() {
    if(wiping)return;
    /* المهمة 02: مسح كامل مؤكد — نسخة قابلة للاستعادة أولاً، معاملة واحدة،
       وحذف ملفات المستخدم (الصور) فقط بعد نجاح تغيير القاعدة — لا قبلها */
    if (!confirm(App.t('wipeConfirm1'))) return;
    if (!confirm(App.t('wipeConfirm2'))) return;
    wiping=true;
    App.store.wipeAll().then(function (rep) {
      if (App.db.flush) return App.db.flush(); /* حفظ فوري — الإعادة قبل مؤقت الاستمرار تفقد أثر الحذف */
      return null;
    }).then(function () {
      // Prevent the old recent-story cache from silently filling the cleared database.
      try{
        localStorage.removeItem('flashki_recent_stories');
        localStorage.removeItem('flashki_last_story');
        if(S.isTauri() && App.migrateLegacy?.activeDetection())App.migrateLegacy.keepCurrent();
      }catch(_){}
      var cleaned = S.isTauri()
        ? window.__TAURI__.core.invoke('purge_user_files').catch(function (e) { console.warn('purge images failed', e); })
        : Promise.resolve();
      return cleaned.then(function () { location.reload(); });
    }).catch(function (err) {
      console.error('Wipe error:', err);
      wiping=false;
      U.toast('لم يكتمل المسح · '+String(err?.message||err||''), 'error', 10000);
    });
  }
 S.doWipe = doWipe;
var _imp = { parsed: null, map: null, settings: null, preview: null, lib: null, batchSnapshot: null };
 S._imp = _imp;


  function setSelVal(id, v) { var el = getEl(id); if (el) el.value = v; }
 S.setSelVal = setSelVal;


  function openImportModal() {
    if (!App.txio) return;
    App.txio.loadSettings().then(function (s) {
      S.setSelVal('importSep', (s && s.separator) || 'auto');
      getEl('importHeaderChk').checked = !!(s && s.hasHeader);
      S.setSelVal('importDir', (s && s.direction) || 't2n');
      S.setSelVal('importMode', (s && s.updateMode) || 'skip');
      /* لغة التعلم من الملف الشخصي — لا من لغة الواجهة */
      S.setSelVal('importLang', (App.state.profile || {}).targetLang || 'de');
      getEl('importPasteArea').value = '';
      getEl('importFileInput').value = '';
      getEl('importFileName').textContent = '';
      getEl('importMapSection').style.display = 'none';
      getEl('importResultSection').style.display = 'none';
      getEl('importCommitBtn').style.display = 'none';
      getEl('importUndoBtn').style.display = 'none';
      getEl('importPreviewBtn').style.display = '';
      /* المهمة 09: تصفير حالة XLSX/JSON والتقدم والفروق عند كل فتح */
      getEl('importSheetRow').style.display = 'none';
      getEl('importXlsxNote').style.display = 'none';
      getEl('importProgressRow').style.display = 'none';
      getEl('importDiffSection').innerHTML = '';
      S._imp.xlsxWorkbook = null;
      showModal('importModal');
    });
  }
 S.openImportModal = openImportModal;


  function readImportText() {
    return new Promise(function (resolve) {
      var f = getEl('importFileInput').files && getEl('importFileInput').files[0];
      if (f) {
        if (f.size > 15 * 1024 * 1024) {
          U.toast('الملف النصي كبير جداً (>15MB). لملفات Anki أو الوسائط استخدم نافذة استيراد Anki المخصصة.', 'error', 7000);
          resolve(''); return;
        }
        var hr = new FileReader();
        hr.onload = function () {
          if (S.isBinaryBuffer(new Uint8Array(hr.result || []))) {
            U.toast('تم إيقاف القراءة: هذا ملف ثنائي وليس ملفاً نصياً — استخدم نافذة استيراد Anki أو Excel.', 'error', 7000);
            resolve(''); return;
          }
          var r = new FileReader();
          r.onload = function () { resolve(String(r.result || '')); };
          r.onerror = function () { resolve(''); };
          r.readAsText(f, 'utf-8');
        };
        hr.onerror = function () { resolve(''); };
        hr.readAsArrayBuffer(f.slice(0, 4096));
        return;
      }
      resolve(getEl('importPasteArea').value || '');
    });
  }
 S.readImportText = readImportText;


  /* (+33) حارس الملفات الثنائية: يمنع قراءة .apkg/.colpkg/zip كملف نصي (سبب تجمّد الجهاز) */
  function isBinaryBuffer(u8) {
    if (!u8 || !u8.length) return false;
    var n = Math.min(u8.length, 4096);
    if (n >= 4 && u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04) return 'zip';
    if (n >= 4 && u8[0] === 0x28 && u8[1] === 0xB5 && u8[2] === 0x2F && u8[3] === 0xFD) return 'zstd';
    if (n >= 15 && u8[0] === 0x53 && u8[1] === 0x51 && u8[2] === 0x4C && u8[3] === 0x69 && u8[4] === 0x74 && u8[5] === 0x65) return 'sqlite';
    for (var i = 0; i < n; i++) { if (u8[i] === 0) return 'binary'; }
    return false;
  }
 S.isBinaryBuffer = isBinaryBuffer;


  function routeIfAnkiOrBinary(impFile) {
    if (!impFile) return Promise.resolve(false);
    var name = String(impFile.name || '');
    if (/\.apkg$/i.test(name)) {
      closeModal('importModal');
      S.openApkgModal();
      S._apkg.pendingFile = impFile;S.doApkgInspect();
      if (getEl('apkgFileName')) getEl('apkgFileName').textContent = name;
      U.toast('تم اكتشاف حزمة Anki (.apkg) — تم تحويلك إلى نافذة استيراد Anki تلقائياً', 'info', 5000);
      return Promise.resolve(true);
    }
    if (/\.colpkg$/i.test(name)) {
      closeModal('importModal');
      S.openColpkgModal();
      S._colpkg.pendingFile = impFile;
      if (getEl('colpkgFileName')) getEl('colpkgFileName').textContent = name;
      U.toast('تم اكتشاف مجموعة Anki (.colpkg) — تم تحويلك إلى نافذة استيراد المجموعة تلقائياً', 'info', 5000);
      return Promise.resolve(true);
    }
    if (/\.(xlsx|json|txt|csv|tsv)$/i.test(name)) return Promise.resolve(false);
    return new Promise(function (resolve) {
      var head = impFile.slice(0, 4096);
      var r = new FileReader();
      r.onload = function () {
        var kind = S.isBinaryBuffer(new Uint8Array(r.result || []));
        if (kind) {
          U.toast('هذا ملف ثنائي (' + kind + ') وليس ملفاً نصياً — استخدم زر استيراد Anki أو Excel المناسب لمنع تجمّد التطبيق.', 'error', 7000);
          resolve(true);
        } else {
          resolve(false);
        }
      };
      r.onerror = function () { resolve(false); };
      r.readAsArrayBuffer(head);
    });
  }
 S.routeIfAnkiOrBinary = routeIfAnkiOrBinary;


  /* المهمة 09: مصدر المعاينة — نص عادي أو XLSX (بعد اختيار ورقة العمل) */
  function doImportPreview() {
    var impFile = getEl('importFileInput').files && getEl('importFileInput').files[0];
    if (impFile && /\.(apkg|colpkg)$/i.test(impFile.name || '')) { S.routeIfAnkiOrBinary(impFile); return; }
    var isJson = impFile && /\.json$/i.test(impFile.name || '');
    if (isJson) {
      /* المهمة 09: JSON — تمييز صارم: تبادل بطاقات موثق / نسخة احتياطية / عشوائي مرفوض */
      var rj = new FileReader();
      rj.onload = function () {
        var obj = null;
        try { obj = JSON.parse(String(rj.result || '')); }
        catch (e) { U.toast(App.t('jsonUnknownFile') + ' — ليس JSON صالحاً', 'error'); return; }
        var plan = App.txio.planCardsJson(obj);
        if (!plan.ok) {
          U.toast(plan.error, plan.kind === 'backup' ? 'info' : 'error', 9000);
          return;
        }
        getEl('importSheetRow').style.display = 'none';
        getEl('importXlsxNote').style.display = '';
        getEl('importXlsxNote').textContent = App.t('jsonCardsNote');
        var settings = {
          hasHeader: false,
          language: getEl('importLang').value || '',
          direction: getEl('importDir').value,
          updateMode: getEl('importMode').value
        };
        /* الربط الثابت الموثق: lang صريح لكل بطاقة — اللغة لا تُستنتج من واجهة التطبيق */
        S.startPreview(plan.parsed, Object.assign({}, settings, { language: '', fixedMap: plan.map }), 0);
      };
      rj.readAsText(impFile, 'utf-8');
      return;
    }
    var isXlsx = impFile && /\.xlsx$/i.test(impFile.name || '');
    if (isXlsx) {
      /* XLSX: قراءة أصلياً (بلا تنفيذ صيغ) ← اختيار ورقة ← فك حارس الصيغ تناظرياً */
      var r = new FileReader();
      r.onload = function () {
        App.xlsxio.readXlsx(new Uint8Array(r.result)).then(function (wb) {
          S._imp.xlsxWorkbook = wb;
          S._imp.xlsxBytes = null;
          var sel = getEl('importSheetSelect');
          sel.innerHTML = '';
          wb.sheets.forEach(function (sh) {
            var o = document.createElement('option');
            o.value = sh.name;
            o.textContent = sh.name + ' (' + sh.rows + ')';
            sel.appendChild(o);
          });
          getEl('importSheetRow').style.display = wb.sheets.length > 1 ? '' : '';
          getEl('importXlsxNote').style.display = '';
          getEl('importXlsxNote').textContent = App.t('xlsxFormulaNote').replace('{n}', wb.stats.totalFormulas);
          S.previewFromSheet(sel.value || (wb.sheets[0] && wb.sheets[0].name));
        }).catch(function (e) {
          U.toast(App.t('importParseFailed') + ' — ' + e.message, 'error');
        });
      };
      r.readAsArrayBuffer(impFile);
      return;
    }
    S.readImportText().then(function (text) {
      if (!text || !text.trim()) { U.toast(App.t('importNoText'), 'error'); return; }
      var settings = {
        separator: getEl('importSep').value === 'auto' ? null : getEl('importSep').value,
        hasHeader: getEl('importHeaderChk').checked,
        language: getEl('importLang').value || '',
        direction: getEl('importDir').value,
        updateMode: getEl('importMode').value
      };
      /* المهمة 09: ملفات CSV المصدَّرة منا تحمل هروب حماية الصيغ — يُفك تناظرياً مع بيان العدد */
      var csvFile = impFile && /\.csv$/i.test(impFile.name || '');
      var parsed = App.txio.parseText(text, { separator: settings.separator, hasHeader: settings.hasHeader, unguardSep: csvFile ? ',' : null });
      if (!parsed.ok) { U.toast(App.t('importParseFailed') + ' — ' + (parsed.errors[0] || ''), 'error'); return; }
      S.startPreview(parsed, settings, parsed.unguarded || 0);
    });
  }
 S.doImportPreview = doImportPreview;


  function previewFromSheet(sheetName) {
    var wb = S._imp.xlsxWorkbook;
    if (!wb) return;
    var sheet = wb.sheetByName(sheetName);
    if (!sheet) { U.toast(App.t('importParseFailed') + ' — ورقة العمل غير موجودة', 'error'); return; }
    var settings = {
      hasHeader: getEl('importHeaderChk').checked,
      language: getEl('importLang').value || '',
      direction: getEl('importDir').value,
      updateMode: getEl('importMode').value
    };
    var parsed = App.xlsxio.sheetToParsed(sheet, { hasHeader: settings.hasHeader });
    if (!parsed.ok) { U.toast(App.t('importParseFailed') + ' — ' + (parsed.errors[0] || App.t('sheetEmpty')), 'error'); return; }
    S.startPreview(parsed, settings, parsed.unguarded || 0);
  }
 S.previewFromSheet = previewFromSheet;


  /* المعاينة المقسمة: تقدم % وإلغاء — بلا أي كتابة، والالتزام لاحقاً معاملة ذرية واحدة */
  function startPreview(parsed, settings, unguardedCount) {
    S._imp.settings = settings;
    S._imp.map = (settings && settings.fixedMap) ? settings.fixedMap : App.txio.autoMap(parsed);
    var progRow = getEl('importProgressRow'), bar = getEl('importProgressBar'), pctEl = getEl('importProgressPct');
    progRow.style.display = '';
    getEl('importCancelPreviewBtn').style.display = '';
    getEl('importCommitBtn').style.display = 'none';
    var cancelled = false;
    S._imp.cancelPreview = function () { cancelled = true; };
    App.txio.getLibraryIndex().then(function (lib) {
      return App.txio.previewBatchChunked(parsed, S._imp.map, settings, lib, {
        chunkSize: 200,
        onProgress: function (p) {
          bar.style.width = p.pct + '%';
          pctEl.textContent = p.done + ' / ' + p.total + ' (' + p.pct + '%)';
        },
        shouldCancel: function () { return cancelled; }
      }).then(function (res) {
        S._imp.cancelPreview = null;
        progRow.style.display = 'none';
        if (res.cancelled) {
          /* الإلغاء أثناء المعاينة: كُتب صفر — رسالة صريحة */
          S._imp.parsed = null; S._imp.preview = null;
          getEl('importResultSection').style.display = 'none';
          U.toast(App.t('importCancelledNoWrite'), 'info');
          return;
        }
        S._imp.preview = res.report;
        if (parsed.source === 'xlsx' && unguardedCount) {
          S._imp.preview.unguardNote = App.t('xlsxUnguardNote').replace('{n}', unguardedCount);
        }
        S._imp.parsed = parsed;
        S._imp.lib = lib;
        S.renderImportMap(parsed);
        S.refreshImportPreview();
        getEl('importMapSection').style.display = '';
        getEl('importResultSection').style.display = '';
        getEl('importCommitBtn').style.display = '';
        getEl('importUndoBtn').style.display = 'none';
      });
    }).catch(function (e) {
      S._imp.cancelPreview = null;
      progRow.style.display = 'none';
      U.toast(App.t('importParseFailed') + ' — ' + (e && e.message || ''), 'error');
    });
  }
 S.startPreview = startPreview;


  /* ═══ المهمة 09: مصفوفة الصيغ المدعومة فعلياً — من App.xlsxio.FORMATS (مصدر الحق) ═══ */
  function renderFormatMatrix() {
    var body = getEl('formatMatrixBody');
    if (!body || !App.xlsxio) return;
    var platforms = [['web', 'المتصفح / الويب'], ['desktop', 'سطح المكتب (Tauri)'], ['android', 'أندرويد']];
    var html = '<div style="overflow-x:auto"><table style="width:100%;font-size:12.5px;border-collapse:collapse">' +
      '<tr style="color:var(--text-3)"><th style="text-align:start;padding:6px">الصيغة</th>';
    platforms.forEach(function (p) { html += '<th style="padding:6px">' + p[1] + '</th>'; });
    html += '<th style="text-align:start;padding:6px">القيود</th></tr>';
    App.xlsxio.FORMATS.forEach(function (f) {
      html += '<tr style="border-top:1px solid var(--border)"><td style="padding:6px;font-weight:600">' + U.esc(f.label) + '</td>';
      platforms.forEach(function (p) {
        var m = App.xlsxio.formatMatrix(p[0]).filter(function (x) { return x.id === f.id; })[0];
        function cell(dir) {
          var c = m[dir];
          var color = !c.supported ? 'var(--text-3)' : (c.tested ? '#10b981' : '#f59e0b');
          var mark = !c.supported ? '—' : (c.tested ? '✓' : '≈');
          return '<span title="' + U.esc(c.label) + '" style="color:' + color + ';font-weight:700">' + mark + '</span>' +
            '<div style="font-size:10.5px;color:var(--text-3)">' + App.t('matrix' + (dir === 'import' ? 'Imp' : 'Exp')) + '</div>';
        }
        html += '<td style="padding:6px;text-align:center">' + cell('import') + ' ' + cell('export') + '</td>';
      });
      html += '<td style="padding:6px;color:var(--text-3);font-size:11.5px">' + U.esc(f.notes) + '</td></tr>';
    });
    html += '</table><div style="font-size:11px;color:var(--text-3);margin-top:6px">' + App.t('matrixLegend') + '</div></div>';
    body.innerHTML = html;
  }
 S.renderFormatMatrix = renderFormatMatrix;


  function doImportCancelPreview() {
    if (S._imp.cancelPreview) S._imp.cancelPreview();
  }
 S.doImportCancelPreview = doImportCancelPreview;


  var TARGET_LABELS = {
    ignore: 'txTarget_ignore', front: 'txTarget_front', back: 'txTarget_back', tags: 'txTarget_tags',
    guid: 'txTarget_guid', deck: 'txTarget_deck', lang: 'txTarget_lang',
    example: 'txTarget_example', exampleTranslation: 'txTarget_exampleTranslation', notes: 'txTarget_notes'
  };
 S.TARGET_LABELS = TARGET_LABELS;

  function renderImportMap(parsed) {
    var grid = getEl('importMapGrid');
    var opts = App.txio.TARGETS.map(function (t) {
      return '<option value="' + t + '">' + U.esc(t==='notetype'?'نوع الملاحظة':t==='reverse'?'إضافة بطاقة عكسية':App.t(S.TARGET_LABELS[t])) + '</option>';
    }).join('');
    var html = parsed.columns.map(function (name, i) {
      var cur = (S._imp.map && S._imp.map[i] != null) ? S._imp.map[i] : 'ignore';
      var samples = (parsed.rows.slice(0, 2) || []).map(function (r) { return String(r[i] == null ? '' : r[i]).slice(0, 18); }).join(' · ');
      return '<div class="import-map-col"><label>' + U.esc(name) + (samples ? ' <span class="import-sample">' + U.esc(samples) + '</span>' : '') + '</label>' +
        '<select data-map-col="' + i + '">' + opts + '</select></div>';
    }).join('');
    grid.innerHTML = html;
    grid.querySelectorAll('select[data-map-col]').forEach(function (sel) {
      sel.value = (S._imp.map[Number(sel.getAttribute('data-map-col'))]) || 'ignore';
      sel.addEventListener('change', function () {
        var idx = Number(sel.getAttribute('data-map-col'));
        var prev = S._imp.map[idx];
        S._imp.map[idx] = sel.value;
        /* المهمة 09: خاصية اللغة المسماة تتبع الربط الفعلي — العمود الصريح يفوز دائماً */
        if (sel.value === 'lang') S._imp.map.lang = idx;
        else if (prev === 'lang' && S._imp.map.lang === idx) delete S._imp.map.lang;
        S.refreshImportPreview();
      });
    });
  }
 S.renderImportMap = renderImportMap;


  function refreshImportPreview() {
    if (!S._imp.parsed) return;
    S._imp.preview = App.txio.previewBatch(S._imp.parsed, S._imp.map, S._imp.settings, S._imp.lib);
    var c = S._imp.preview.counts;
    getEl('importCounts').innerHTML =
      '<span class="imp-chip imp-new">' + App.t('countNew') + ': ' + c['new'] + '</span>' +
      '<span class="imp-chip imp-upd">' + App.t('countUpdate') + ': ' + c.update + '</span>' +
      '<span class="imp-chip imp-dup">' + App.t('countDuplicate') + ': ' + c.duplicate + '</span>' +
      '<span class="imp-chip imp-rej">' + App.t('countRejected') + ': ' + c.rejected + '</span>' +
      '<span class="imp-chip imp-lang">' + App.t('importLangChip') + ': ' + U.esc(S._imp.preview.language) + ' · ' + (S._imp.preview.direction === 'n2t' ? App.t('dirN2T') : App.t('dirT2N')) + '</span>';
    /* المهمة 09: تقرير الفروق المباشر — عينات تغيّر الحقول في الصفوف المحدّثة */
    var changedSamples = (S._imp.preview.rows || []).filter(function (r) { return r.action === 'update'; }).slice(0, 5);
    var diffHtml = changedSamples.length ? ('<details><summary>' + App.t('diffReportTitle') + ' (' + changedSamples.length + '+)</summary><ul>' +
      changedSamples.map(function (r) {
        var ch = (r.changes || []).map(function (c) { return U.esc(c.field + ': «' + c.before + '» ← «' + c.after + '»'); }).join(' · ');
        return '<li><b>' + U.esc(r.term || '') + '</b> — ' + (ch || U.esc(r.reason || '')) + '</li>';
      }).join('') + '</ul></details>') : '';
    getEl('importDiffSection').innerHTML = diffHtml;
    var rowsHtml = S._imp.preview.rows.slice(0, 50).map(function (r) {
      var cls = { 'new': 'imp-new', update: 'imp-upd', duplicate: 'imp-dup', rejected: 'imp-rej' }[r.action] || '';
      return '<div class="imp-row ' + cls + '"><b>' + U.esc(r.term || '—') + '</b> <span>' + U.esc(r.translation || '') + '</span> <em>' + U.esc(r.reason) + '</em></div>';
    }).join('');
    getEl('importPreviewRows').innerHTML = rowsHtml || '<div class="imp-row">' + App.t('importNoRows') + '</div>';
    getEl('importRejects').innerHTML = c.rejected
      ? ('<details><summary>' + App.t('rejectReasonsTitle') + ' (' + c.rejected + ')</summary><ul>' +
         S._imp.preview.rejectedReasons.slice(0, 15).map(function (s) { return '<li>' + U.esc(s) + '</li>'; }).join('') + '</ul></details>')
      : '';
    getEl('importCommitBtn').style.display = '';
  }
 S.refreshImportPreview = refreshImportPreview;


  function refreshStateAfterBatch(snapshot) {
    /* (+31) تحديث كامل للحالة بعد كل دفعة استيراد/حذف: كانت البطاقات فقط تُعاد
       قراءتها فتبقى قائمة الأقسام وإحصاءاتها قديمة — 41 قسماً مستورداً لا يظهرون
       والأصفار تعلو الأقسام القديمة رغم نجاح الالتزام الذري فعلاً في القاعدة. */
    return Promise.all([
      App.store.getDecks(),
      App.store.getCards(),
      App.store.getReviews(),
      App.store.getNewIntro(),
      App.store.getMeanings(),
      !(snapshot && snapshot.durable) && App.db && App.db.flush ? App.db.flush() : null
    ]).then(function (r) {
      App.state.decks = r[0];
      App.state.cards = r[1];
      App.state.reviews = r[2];
      App.state.reviewsLoaded = 'full'; /* (+33) تحميل كامل بعد الدفعة — لا إعادة تحميل لاحقة */
      App.state.newIntro = r[3];
      App.state.meanings = r[4];
      if (App.render.renderDecks) App.render.renderDecks();
      if (App.state.lastView==='browse' && App.render.renderBrowse) App.render.renderBrowse();
      if (App.state.lastView==='home' && App.render.renderHome) App.render.renderHome();
      /* (+27) الأصوات التلقائية: بطاقات الاستيراد بلا أصوات تُولَّد أصواتها في الخلفية
         فور الاعتماد (Edge TTS — مجاني). بطاقة لها صوت مستورد تبقى أصواته كما هي
         (enqueueCard يتخطى الحقل الذي يحمل صوتاً حقيقياً).
         allCards=true في وضع الاستبدال الكامل (COLPKG) — كل البطاقات بعد التحديث */
      if (snapshot && App.precache) {
        var ids = snapshot.createdQuestionIds;
        if (snapshot.allCards || (ids && ids.length && ids.length<=150)) {
          r[1].filter(function (c) { return snapshot.allCards || ids.indexOf(c.id) >= 0; })
            .forEach(function (c) { App.precache.enqueueCard(c); });
        }
      }
      return null;
    });
  }
 S.refreshStateAfterBatch = refreshStateAfterBatch;


  function doImportCommit() {
    if (!S._imp.preview || !S._imp.parsed) return;
    var btn = getEl('importCommitBtn');
    btn.disabled = true;
    (App.vault ? App.vault.before('import').then(function(){return App.txio.commitBatch(S._imp.parsed, S._imp.map, S._imp.settings, S._imp.preview, S._imp.lib);}) : App.txio.commitBatch(S._imp.parsed, S._imp.map, S._imp.settings, S._imp.preview, S._imp.lib)).then(function (res) {
      S._imp.batchSnapshot = res.snapshot;
      S._imp.preview = null;
      getEl('importUndoBtn').style.display = '';
      getEl('importCommitBtn').style.display = 'none';
      U.toast(App.t('importDone').replace('{new}', res.madeNew).replace('{update}', res.madeUpdate), 'success');
      return S.refreshStateAfterBatch(res.snapshot); /* (+27) أصوات البطاقات المستوردة في الخلفية */
    }).catch(function (e) {
      U.toast(App.t('importFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    }).then(function () { btn.disabled = false; });
  }
 S.doImportCommit = doImportCommit;


  function doImportUndo() {
    if (!S._imp.batchSnapshot) { U.toast(App.t('noBatchToUndo'), 'error'); return; }
    App.txio.undoBatch(S._imp.batchSnapshot).then(function (r) {
      S._imp.batchSnapshot = null;
      getEl('importUndoBtn').style.display = 'none';
      U.toast(App.t('batchUndone').replace('{created}', r.undoneCreated).replace('{updated}', r.undoneUpdates), 'success');
      return S.refreshStateAfterBatch();
    }).catch(function (e) {
      U.toast(App.t('undoBatchFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    });
  }
 S.doImportUndo = doImportUndo;


  function importCancel() {
    /* إلغاء المعاينة: لم يُكتب شيء أصلاً — تُمسح الحالة المحلية فقط */
    S._imp.parsed = null; S._imp.preview = null; S._imp.batchSnapshot = null;
    closeModal('importModal');
    U.toast(App.t('importCancelled'), 'info');
  }
 S.importCancel = importCancel;


  function saveImportSettings() {
    App.txio.saveSettings({
      separator: getEl('importSep').value,
      hasHeader: getEl('importHeaderChk').checked,
      language: getEl('importLang').value,
      direction: getEl('importDir').value,
      updateMode: getEl('importMode').value
    }).then(function () { U.toast(App.t('settingsSaved'), 'success'); });
  }
 S.saveImportSettings = saveImportSettings;


  function openExportModal() {
    var decks = App.state.decks || [];
    var sel = getEl('exportDeckSelect');
    sel.innerHTML = decks.map(function (d) { return '<option value="' + d.id + '">' + U.esc(d.name) + '</option>'; }).join('');
    getEl('exportSelectedCount').textContent = String((App.state.cards || []).length);
    showModal('exportModal');
  }
 S.openExportModal = openExportModal;


  function doExport() {
    var scopeEl = document.querySelector('#exportModal input[name=exportScope]:checked');
    var styleEl = document.querySelector('#exportModal input[name=exportStyle]:checked');
    var fmtEl = document.querySelector('#exportModal input[name=exportFormat]:checked');
    var scope = scopeEl ? scopeEl.value : 'all';
    var fmt = fmtEl ? fmtEl.value : 'tsv';
    var opts = {
      scope: scope,
      deckId: scope === 'deck' ? getEl('exportDeckSelect').value : null,
      ids: scope === 'selected' ? (App.state.cards || []).map(function (c) { return c.meaningId || null; }).filter(Boolean) : null,
      format: fmt,
      separator: fmt === 'csv' ? 'comma' : 'tab', /* TSV/TXT=جدولة CSV=فاصلة */
      mode: styleEl ? styleEl.value : 'notes',
      htmlSafe: getEl('exportHtmlSafe').checked,
      ankiHeaders: getEl('exportAnkiHeaders').checked
    };
    /* المهمة 09: XLSX — الجداول تُصدَّر بلا ترويسات Anki، حماية الصيغ مفعّلة مع بيان التحويلات */
    if (fmt === 'xlsx') {
      App.txio.buildExport(opts).then(function (out) {
        return App.xlsxio.writeXlsx(App.t('xlsxSheetName'), out.columns, out.rows).then(function (x) {
          S.downloadBytes(x.name, x.bytes);
          U.toast(App.t('xlsxExportDone').replace('{count}', x.rows).replace('{name}', x.name) + ' — ' + App.t('xlsxGuardNote').replace('{n}', x.guardTransformed), 'success', 8000);
          closeModal('exportModal');
        });
      }).catch(function (e) {
        U.toast(App.t('exportFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
      });
      return;
    }
    /* المهمة 09: JSON تبادل البطاقات — بصمة موثقة منفصلة عن النسخة الاحتياطية */
    if (fmt === 'json') {
      App.txio.exportCardsJson({ scope: scope, deckId: opts.deckId, ids: opts.ids }).then(function (out) {
        U.downloadFile(out.name, out.text, 'application/json;charset=utf-8');
        U.toast(App.t('jsonExportDone').replace('{count}', out.count).replace('{name}', out.name), 'success');
        closeModal('exportModal');
      }).catch(function (e) {
        U.toast(App.t('exportFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
      });
      return;
    }
    App.txio.buildExport(opts).then(function (out) {
      U.downloadFile(out.name, out.text, 'text/plain;charset=utf-8');
      var note = out.guardTransformed ? (' — ' + App.t('csvGuardNote').replace('{n}', out.guardTransformed)) : '';
      U.toast(App.t('exportDone').replace('{count}', out.count).replace('{name}', out.name) + note, 'success');
      closeModal('exportModal');
    }).catch(function (e) {
      U.toast(App.t('exportFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    });
  }
 S.doExport = doExport;


  /* تنزيل بايتات (XLSX) — نفس آلية حزمة APKG: Blob + رابط مؤقت */
  function downloadBytes(name, bytes) {
    var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
 S.downloadBytes = downloadBytes;


  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.id === 'importFileInput') {
      var f = t.files && t.files[0];
      if (f) {
        if (/\.(apkg|colpkg)$/i.test(f.name || '')) { S.routeIfAnkiOrBinary(f); t.value = ''; return; }
        getEl('importFileName').textContent = f.name;
      }
    }
    if (t && t.id === 'importSheetSelect') {
      /* المهمة 09: تغيير ورقة العمل يعيد اشتقاق المعاينة */
      if (S._imp.xlsxWorkbook) S.previewFromSheet(t.value);
    }
  });


  /* ═════════ المهمة 06: استيراد حزمة Anki (.apkg) عبر مركز النقل ═════════
     فحص فعلي للبنية والنسخة → معاينة وخسائر تنسيق → اعتماد ذري → تراجع دفعة.
     نقل التقدم اختياري (معطل افتراضياً) وFSRS يُرفض نقله بلا تكافؤ قسري. */
  // Each inspection owns its file, progress and cancellation token.
  var _apkg={phase:'closed'};
 S._apkg = _apkg;

  function releasePackage(job){
    try{job.pkg?.db?.close();}catch(_){}
    job.pkg=null;job.rep=null;
  }
 S.releasePackage = releasePackage;

  async function checkpoint(job){
    if(job!==S._apkg||job.cancelled)throw Error('cancel');
    if(job.paused){
      getEl('apkgStatus').textContent='متوقف مؤقتًا · '+job.message;
      await new Promise(resolve=>job.wake=resolve);
      job.wake=null;
      return S.checkpoint(job);
    }
  }
 S.checkpoint = checkpoint;

  function togglePause(){
    const job=S._apkg;
    if(!['saving','scan'].includes(job.phase)||job.final||job.cancelled)return;
    job.paused=!job.paused;
    getEl('apkgPauseBtn').textContent=job.paused?'استئناف':'إيقاف مؤقت';
    getEl('apkgStatus').textContent=job.paused?'جارٍ التوقف عند نهاية الدفعة الحالية…':job.message;
    if(!job.paused)job.wake?.();
  }
 S.togglePause = togglePause;

  function importPhase(phase,message,percent){
    const modal=getEl('apkgModal'),busy=['saving','undo'].includes(phase);
    S._apkg.phase=phase; modal.dataset.phase=phase;
    S._apkg.message=message;
    const running=busy||phase==='scan',stop=running&&(S._apkg.final||phase==='undo'||S._apkg.cancelled);
    const pause=getEl('apkgPauseBtn');
    pause.hidden=!running||!!stop;
    pause.textContent=S._apkg.paused?'استئناف':'إيقاف مؤقت';
    getEl('apkgStatus').textContent=message||'';
    const meter=getEl('apkgMeter');
    meter.hidden=percent==null;
    if(percent!=null)meter.value=Math.round(percent);
    getEl('apkgSummarySection').style.display=phase==='preview'?'':'none';
    getEl('apkgCommitBtn').style.display=phase==='preview'?'':'none';
    getEl('apkgUndoBtn').style.display=phase==='done'&&S._apkg.snapshot?'':'none';
    getEl('apkgCancelBtn').textContent=running?'إلغاء الاستيراد':'إغلاق';
    getEl('apkgCancelBtn').disabled=!!stop;
    getEl('apkgExit').disabled=busy;
    for(const id of ['apkgFileInput','apkgLang','apkgMode','apkgTransferChk','apkgMedia','apkgParent'])getEl(id).disabled=running;
    getEl('apkgParentButton').parentElement.disabled=running;
    getEl('apkgParent').parentElement.hidden=busy||phase==='done'||phase==='reverted';
    getEl('apkgInspectBtn').style.display=phase==='error'?'':'none';
    getEl('apkgOpenLibrary').hidden=phase!=='done';
    if(busy)getEl('apkgExit').title='انتظر اكتمال الحفظ';else getEl('apkgExit').title='إغلاق';
    getEl('apkgSetup').hidden=busy||phase==='done'||phase==='reverted';
    getEl('apkgFeedback').hidden=!message;
  }
 S.importPhase = importPhase;

  function fillImportParents(id, selected='') {
    const select=getEl(id), toggle=getEl(id+'Button'), list=getEl(id+'Tree');
    const decks=App.state.decks.filter(d=>!d.deletedAt);
    const nodes=new Map(decks.map(d=>[d.id,{id:d.id,name:d.name.split('::').pop(),kids:[]}]));
    const paths=App.fullDeckPaths(decks);
    const byId=new Map(paths.map(d=>[d.id,d])), roots=[], groups=new Map();
    const seen=new Set(), esc=U.esc;
    select.replaceChildren(new Option(App.t('importIndependent'),''));
    for (const deck of paths) {
      select.add(new Option(deck.name.replaceAll('::',' › '),deck.id));
      const parent=byId.get(deck.parentId);
      let siblings=nodes.get(parent?.id)?.kids || roots;
      // Older collection imports stored some ancestor names only in the Anki path.
      const relative=parent && deck.name.startsWith(parent.name+'::') ? deck.name.slice(parent.name.length+2) : deck.name;
      for(const name of relative.split('::').slice(0,-1)){
        if(!groups.has(siblings))groups.set(siblings,new Map());
        const level=groups.get(siblings);
        if(!level.has(name)){
          const group={name,kids:[]};
          level.set(name,group);
          siblings.push(group);
        }
        siblings=level.get(name).kids;
      }
      siblings.push(nodes.get(deck.id));
    }
    function row(node) {
      if(seen.has(node))return '';
      seen.add(node);
      const name=esc(node.name), kids=node.kids.length;
      const arrow=kids?'<button type="button" class="dest-arrow" aria-expanded="false" aria-label="'+name+'">'+
        (node.id==null?'<bdi>'+name+'</bdi>':'')+'</button>':'';
      const pick=node.id==null?'':'<button type="button" data-destination="'+esc(node.id)+'"><bdi>'+name+'</bdi></button>';
      return '<div class="dest-row">'+arrow+pick+'</div>'+
        (kids?'<div class="dest-children" hidden>'+node.kids.map(row).join('')+'</div>':'');
    }
    list.innerHTML=row({id:'',name:App.t('importIndependent'),kids:[]})+
      roots.map(row).join('')+Array.from(nodes.values(),row).join('');
    function show(open) {
      list.hidden=!open;
      toggle.setAttribute('aria-expanded',String(open));
      if(open) {
        const active=list.querySelector('[aria-pressed=true]');
        for(let el=active?.parentElement.parentElement;el && el!==list;el=el.parentElement){
          el.hidden=false;
          el.previousElementSibling.querySelector('.dest-arrow').setAttribute('aria-expanded','true');
        }
        active?.scrollIntoView({block:'nearest'});
      }
    }
    function sync(){
      toggle.innerHTML='<bdi>'+esc(select.selectedOptions[0].textContent)+'</bdi>';
      for(const btn of list.querySelectorAll('[data-destination]'))
        btn.setAttribute('aria-pressed',String(btn.dataset.destination===select.value));
      show(false);
    }
    toggle.onclick=()=>show(list.hidden);
    list.onclick=e=>{
      const btn=e.target.closest('button');
      if (!btn || select.disabled) return;
      if (btn.classList.contains('dest-arrow')) {
        const sub=btn.parentElement.nextElementSibling;
        sub.hidden=!sub.hidden;
        btn.setAttribute('aria-expanded',String(!sub.hidden));
        return;
      }
      if(select.value===btn.dataset.destination) show(false);
      else {
        select.value=btn.dataset.destination;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      }
      toggle.focus();
    };
    select.onchange=sync;
    select.value=selected;
    sync();
  }

  function openApkgModal(parentId=''){
    if(['saving','scan','undo'].includes(S._apkg.phase))return;
    if(parentId && !App.state.decks.some(d=>d.id===parentId && !d.deletedAt))return U.toast(App.t('importParentUnavailable'),'error');
    fillImportParents('apkgParent',parentId);
    S.releasePackage(S._apkg);S._apkg={};
    getEl('apkgFileInput').value='';
    getEl('apkgFileName').textContent='اختر ملف ‎.apkg أو ‎.colpkg';
    S.setSelVal('apkgLang',App.state.profile?.targetLang||'de');
    S.setSelVal('apkgMode','skip');
    getEl('apkgTransferChk').checked=false;getEl('apkgMedia').checked=true;getEl('apkgMedia').disabled=false;
    getEl('apkgAdvanced').open=false;
    document.querySelector('#apkgModal .pack-scroll').scrollTop=0;
    document.querySelectorAll('.fk-transfer[open]').forEach(x=>x.open=false);
    S.importPhase('pick');showModal('apkgModal');
    getEl('apkgPick').focus();
    if(parentId){
      const input=getEl('apkgFileInput');
      input.oncancel=()=>{if(S._apkg.phase==='pick') S.apkgCancel();};
      input.click();
    }else getEl('apkgFileInput').oncancel=null;
  }
 S.openApkgModal = openApkgModal;

  function apkgCancel(){
    if(S._apkg.phase==='undo')return;
    if(['saving','scan'].includes(S._apkg.phase)){
      if(S._apkg.final)return;
      S._apkg.cancelled=true;S._apkg.paused=false;S._apkg.wake?.();
      S.importPhase(S._apkg.phase,'جارٍ إلغاء الاستيراد واستعادة الحالة السابقة…');
      return;
    }
    S.releasePackage(S._apkg);S._apkg={phase:'closed'};
    getEl('apkgFileInput').value='';
    closeModal('apkgModal');
  }
 S.apkgCancel = apkgCancel;

  async function doApkgInspect(){
    if(['saving','scan','undo','done','reverted'].includes(S._apkg.phase))return;
    const file=getEl('apkgFileInput').files[0]||S._apkg.pendingFile;
    if(!file)return;
    if(/^(?:collection\.apkg|.*\.colpkg)$/i.test(file.name)){
      const parent=getEl('apkgParent').value;
      S.apkgCancel();S.openColpkgModal(parent);S._colpkg.pendingFile=file;
      getEl('colpkgFileName').textContent=file.name;
      return S.doColpkgInspect();
    }
    S.releasePackage(S._apkg);
    const job=S._apkg={pendingFile:file,skipMedia:!getEl('apkgMedia').checked},check=()=>S.checkpoint(job);
    getEl('apkgFileName').textContent=file.name+' · '+(file.size/1048576).toFixed(1)+' MB';
    S.importPhase('scan','جارٍ فحص الحزمة على جهازك…',5);
    try{
      const pkg=await App.apkg.openFile(file);
      pkg.db?.close();pkg.db=null;
      await check();job.pkg=pkg;
      const lib=await App.txio.getLibraryIndex();await check();
      const rep=await App.apkg.convertPackage(pkg,{
        fileName:file.name,isolateDecks:true,parentDeckId:getEl('apkgParent').value,lazyMedia:true,skipMedia:job.skipMedia,idTag:'apkg-'+U.uid(),
        language:getEl('apkgLang').value,transferProgress:getEl('apkgTransferChk').checked,
        updateMode:getEl('apkgMode').value,
        progress:async(i,n)=>{await check();S.importPhase('scan','فحص البطاقات · '+i+' / '+n,15+84*i/n);}
      },lib,[],[]);
      await check();S._apkg.rep = rep;
      S.renderApkgSummary(S._apkg.pkg, rep);
      const n=rep.counts.new+rep.counts.update;
      S.importPhase('preview',n?(job.skipMedia?'نص فقط · لن تُضاف الصور والأصوات.':'المعاينة جاهزة. لم يُحفظ شيء بعد.'):rep.counts.rejected?'لا توجد إضافات صالحة. راجع التفاصيل.':'هذه البطاقات موجودة في مكتبتك بالفعل.');
      getEl('apkgCommitBtn').disabled=!n;
      getEl('apkgCommitBtn').textContent=n?'حفظ في المكتبة · '+n:'لا تغييرات';
      if(!n)S.releasePackage(job);
    }catch(e){
      if(S._apkg!==job)return;
      S.releasePackage(job);S.importPhase('error',job.cancelled?'أُلغي الفحص. لم تُضف أي بطاقات.':'تعذّر فحص الحزمة. '+e.message);
    }
  }
 S.doApkgInspect = doApkgInspect;

  function renderApkgSummary(pkg,rep){
    const c=rep.counts,esc=U.esc;
    getEl('apkgSummary').innerHTML=[[c.ankiCards,'بطاقة'],[c.decksNew,'قسم للإضافة'],[S._apkg.skipMedia?0:Object.keys(pkg.mediaMap||{}).length,'ملف وسائط']].map(([n,name])=>'<div><strong>'+n+'</strong>'+name+'</div>').join('');
    if(rep.parentDeckId){
      const name=getEl('apkgParent').selectedOptions[0]?.textContent;
      if(name)getEl('apkgSummary').insertAdjacentHTML('beforeend','<div class="dest-preview"><bdi>'+esc(name)+'</bdi></div>');
    }
    getEl('apkgCounts').textContent='ملاحظات جديدة '+c.new+'   ·   تحديث '+c.update+'   ·   مكرّرة '+c.duplicate+'   ·   مستبعدة '+c.rejected;
    getEl('apkgSamples').innerHTML=rep.samples.map(s=>'<div><b dir="auto">'+esc(s.term.slice(0,200))+'</b><span dir="auto">'+esc(s.translation.slice(0,230))+'</span></div>').join('');
    const list=(id,name,items)=>getEl(id).innerHTML=items.length?'<details><summary>'+name+' ('+items.length+')</summary><ul>'+items.slice(0,120).map(x=>'<li dir="auto">'+esc(x)+'</li>').join('')+(items.length>120?'<li>عرض أول 120 فقط</li>':'')+'</ul></details>':'';
    list('apkgDecksPlan','الأقسام',rep.decksPlan.map(d=>d.ankiPath));
    list('apkgNotetypes','حقول البطاقات',rep.notetypes.map(n=>n.name+' · '+n.fieldNames.join(' / ')));
    list('apkgLosses','تنبيهات الاستيراد',[...rep.losses,...rep.warnings,...rep.rejectedReasons]);
  }
 S.renderApkgSummary = renderApkgSummary;

  async function doApkgCommit(){
    const job=S._apkg;
    if(job.phase!=='preview'||!job.rep)return;
    const c=job.rep.counts;
    S.importPhase('saving','تجهيز نسخة أمان…',2);
    document.querySelector('#apkgModal .pack-scroll').scrollTop=0;
    try{
      const ops=[],check=()=>S.checkpoint(job);
      const finalize=()=>{job.final=true;S.importPhase('saving','تثبيت الحفظ النهائي… لا تغلق التطبيق.',96);};
      const progress=async(message,value)=>{await check();S.importPhase('saving',message,value);};
      const wasm=App.db.backend()==='wasm';
      if(App.vault)await App.vault.before('import',{ops:wasm?ops:null,checkpoint:check});
      await check();
      const res=await App.apkg.commitPackage(job.pkg,job.rep,{
        ops,
        onMedia:(i,n)=>progress('حفظ الصور والصوت · '+i+' / '+n,6+60*i/n),
        onWrite:()=>progress('تجهيز البطاقات للحفظ…',68),
        beforeCommit:async()=>{await check();if(!wasm)finalize();},
        onRows:async(i,n,end)=>{
          if(end){await check();finalize();return;}
          await progress('كتابة المكتبة · '+Math.round(i/n*100)+'٪',70+25*i/n);
        }
      });
      job.snapshot=res.snapshot;
      S.releasePackage(job);
      S.importPhase('saving','التحقق من الحفظ وتحديث المكتبة…',97);
      res.snapshot.durable=true;await S.refreshStateAfterBatch(res.snapshot);
      S.importPhase('done',(App.disk?.active()?'تم الحفظ على قرص الجهاز.':'تم الحفظ في المكتبة.')+' أضيفت '+res.snapshot.createdQuestionIds.length+' بطاقة.'+(c.update?' تم تحديث '+c.update+' ملاحظة.':'')+(c.duplicate?' تم تخطّي '+c.duplicate+' تكرار.':''));
    }catch(e){
      S.releasePackage(job);
      if(job.snapshot)S.importPhase('done','نُفّذت الكتابة وتعذّر تأكيد الحفظ النهائي. تحقق من المكتبة قبل إعادة الاستيراد. '+e.message);
      else S.importPhase('error',job.cancelled?'أُلغي الاستيراد. لم تتغيّر البطاقات.':'لم يكتمل الاستيراد. '+App.db.storageMessage(e));
    }
  }
 S.doApkgCommit = doApkgCommit;

  async function doApkgUndo(){
    if(!S._apkg.snapshot||S._apkg.phase!=='done')return;
    S.importPhase('undo','جارٍ التراجع عن هذه الدفعة…',40);
    try{
      await App.txio.undoPackage(S._apkg.snapshot,(i,n)=>S.importPhase('undo','جارٍ التراجع…',i/n*100));S._apkg.snapshot=null;
      await S.refreshStateAfterBatch();S.importPhase('reverted','تم التراجع عن الاستيراد.');
    }catch(e){S.importPhase('done','تعذر تأكيد التراجع. '+e.message);}
  }
 S.doApkgUndo = doApkgUndo;

  document.addEventListener('change',e=>{
    if(['apkgFileInput','apkgMode','apkgLang','apkgTransferChk','apkgMedia','apkgParent'].includes(e.target.id)&&getEl('apkgModal').classList.contains('show'))S.doApkgInspect();
  });

  document.addEventListener('click',e=>{
    if(e.target.closest('#apkgPauseBtn')){S.togglePause();return;}
    if(e.target.closest('#apkgOpenLibrary')){
      const parent=getEl('apkgParent').value;
      S.apkgCancel();App.state.deckSrcFilter='import';getEl('libQuery').value='';App.switchView('decks');
      if(parent)App.library.reveal(parent);
    }else if(e.target.id==='apkgModal'||e.target.closest('#apkgExit')){e.stopPropagation();if(S._apkg.phase!=='saving')S.apkgCancel();}
  },true);

  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&getEl('apkgModal')?.classList.contains('show')){e.stopImmediatePropagation();if(S._apkg.phase!=='saving')S.apkgCancel();}
  },true);


  /* ═════════ المهمة 07: تصدير حزمة Anki حقيقية (.apkg) ═════════
     نطاق (الكل/قسم وأفرعه/بطاقات محددة) + تضمين وسائط + خيار المهارات بقرار صريح.
     المحتوى دون تقدم — والجدولة معلنة معطلة. لا كشف بيانات مستخدم في الحزمة. */
  var _apkgExp = { result: null, sel: {}, filter: '' };
 S._apkgExp = _apkgExp;


  function openApkgExportModal() {
    if (!App.apkgExport) return;
    S._apkgExp.result = null; S._apkgExp.sel = {}; S._apkgExp.filter = '';
    getEl('apkgExpScope').value = 'all';
    getEl('apkgExpMedia').checked = true;
    getEl('apkgExpSkills').value = 'exclude';
    getEl('apkgExpFilter').value = '';
    getEl('apkgExpPreview').style.display = 'none';
    getEl('apkgExpDownloadBtn').style.display = 'none';
    var deckSel = getEl('apkgExpDeck');
    deckSel.innerHTML = '';
    App.store.getDecks().then(function (decks) {
      (decks || []).filter(function (d) { return !d.deletedAt; }).forEach(function (d) {
        var o = document.createElement('option');
        o.value = d.id;
        o.textContent = d.name;
        deckSel.appendChild(o);
      });
    });
    S.applyExpScopeUi();
    showModal('apkgExportModal');
  }
 S.openApkgExportModal = openApkgExportModal;


  function applyExpScopeUi() {
    var scope = getEl('apkgExpScope').value;
    getEl('apkgExpDeckWrap').style.display = scope === 'deck' ? '' : 'none';
    getEl('apkgExpPicker').style.display = scope === 'cards' ? '' : 'none';
    if (scope === 'cards') S.rebuildExpList();
  }
 S.applyExpScopeUi = applyExpScopeUi;


  function rebuildExpList() {
    var listEl = getEl('apkgExpList');
    listEl.innerHTML = '';
    Promise.all([App.store.getMeanings(), App.store.getDecks()]).then(function (r) {
      var meanings = (r[0] || []).filter(function (m) { return !m.deletedAt; });
      var deckName = {};
      (r[1] || []).forEach(function (d) { deckName[d.id] = d.name; });
      var f = S._apkgExp.filter.trim().toLowerCase();
      var rows = meanings.filter(function (m) {
        if (f && (String(m.lemma || '') + ' ' + String(m.translation || '')).toLowerCase().indexOf(f) < 0) return false;
        return true;
      }).slice(0, 300);
      rows.forEach(function (m) {
        var row = document.createElement('label');
        row.className = 'apkg-exp-row';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.style.width = 'auto'; cb.style.minWidth = '0';
        cb.checked = !!S._apkgExp.sel[m.id];
        cb.addEventListener('change', function () {
          if (cb.checked) S._apkgExp.sel[m.id] = true; else delete S._apkgExp.sel[m.id];
          S.updateExpSelectedCount();
        });
        var span = document.createElement('span');
        span.textContent = (m.lemma || '') + ' — ' + (m.translation || '') + '  (' + (deckName[m.deckId] || App.t('noDeckLbl')) + ')';
        row.appendChild(cb);
        row.appendChild(span);
        listEl.appendChild(row);
      });
      if (!rows.length) listEl.innerHTML = '<div class="import-file-name">' + App.t('apkgExpNoMatches') + '</div>';
      S.updateExpSelectedCount();
    });
  }
 S.rebuildExpList = rebuildExpList;


  function updateExpSelectedCount() {
    getEl('apkgExpSelected').textContent = App.t('apkgExpSelected').replace('{n}', Object.keys(S._apkgExp.sel).length);
  }
 S.updateExpSelectedCount = updateExpSelectedCount;


  function doApkgExpPreview() {
    var scope = getEl('apkgExpScope').value;
    var opts = {
      includeMedia: getEl('apkgExpMedia').checked,
      skillsOption: getEl('apkgExpSkills').value,
      deckId: getEl('apkgExpDeck').value || null,
      meaningIds: Object.keys(S._apkgExp.sel)
    };
    App.apkgExport.buildExport(scope, opts).then(function (res) {
      S._apkgExp.result = res;
      S.renderExpPreview(res.report);
      getEl('apkgExpPreview').style.display = '';
      getEl('apkgExpDownloadBtn').style.display = '';
    }).catch(function (e) {
      U.toast(App.t('apkgExpFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    });
  }
 S.doApkgExpPreview = doApkgExpPreview;


  function renderExpPreview(rep) {
    var c = rep.counts;
    var html = '<div class="import-counts">' +
      '<span class="imp-chip imp-new">' + App.t('apkgExpNotesChip') + ': ' + c.notes + '</span>' +
      '<span class="imp-chip imp-lang">' + App.t('apkgCardsLbl') + ': ' + c.cards + '</span>' +
      '<span class="imp-chip imp-upd">' + App.t('apkgExpClozeChip') + ': ' + c.clozeNotes + '</span>' +
      '<span class="imp-chip imp-lang">' + App.t('apkgMediaLbl') + ': ' + c.mediaFiles + '</span>' +
      '<span class="imp-chip imp-dup">' + App.t('apkgDecksLbl') + ': ' + c.decks + '</span>' +
      (c.excludedQuestions ? '<span class="imp-chip imp-rej">' + App.t('apkgExpExcludedChip') + ': ' + c.excludedQuestions + '</span>' : '') +
      (c.trainingNotes ? '<span class="imp-chip imp-upd">' + App.t('apkgExpTrainingChip') + ': ' + c.trainingNotes + '</span>' : '') +
      '<span class="imp-chip imp-new">' + App.t('apkgExpSchedChip') + '</span>' +
      '</div>';
    html += '<div class="apkg-kv"><b>' + App.t('apkgExpFileLbl') + ':</b> ' + U.esc(rep.fileName) + ' — ' + Math.ceil(rep.sizeBytes / 1024) + ' KB</div>';
    if (rep.notetypes.length) {
      html += '<div class="import-rejects"><details open><summary>' + App.t('apkgExpModelsTitle') + '</summary><ul>' +
        rep.notetypes.map(function (t) { return '<li>' + U.esc(t.name) + ' — ' + t.notes + '</li>'; }).join('') + '</ul></details></div>';
    }
    var allLoss = (rep.warnings || []).concat(rep.losses || []);
    html += allLoss.length
      ? ('<div class="import-rejects"><details open><summary>' + App.t('apkgLossesTitle') + ' (' + allLoss.length + ')</summary><ul>' +
         allLoss.slice(0, 15).map(function (s) { return '<li>' + U.esc(s) + '</li>'; }).join('') + '</ul></details></div>')
      : '<div class="import-file-name">' + App.t('apkgNoLosses') + '</div>';
    getEl('apkgExpPreview').innerHTML = html;
  }
 S.renderExpPreview = renderExpPreview;


  function doApkgExpDownload() {
    if (!S._apkgExp.result) { S.doApkgExpPreview(); return; }
    try {
      var res = S._apkgExp.result;
      var blob = new Blob([res.bytes], { type: 'application/zip' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = res.report.fileName; /* flashki-…apkg — لا collection.apkg إطلاقاً */
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      U.toast(App.t('apkgExpDone').replace('{n}', res.report.counts.notes).replace('{f}', res.report.fileName), 'success');
    } catch (e) {
      U.toast(App.t('apkgExpFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    }
  }
 S.doApkgExpDownload = doApkgExpDownload;


  function apkgExpCancel() {
    S._apkgExp.result = null; S._apkgExp.sel = {};
    closeModal('apkgExportModal');
  }
 S.apkgExpCancel = apkgExpCancel;


  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.id === 'apkgExpScope') { S.applyExpScopeUi(); return; }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.id === 'apkgExpFilter') { S._apkgExp.filter = t.value || ''; S.rebuildExpList(); return; }
  });


  /* ═════════ المهمة 08: نقل المجموعة الكاملة COLPKG في الاتجاهين ═════════
     مسار مستقل عن الرزم العادية: استيراد في مكتبة منفصلة افتراضياً (عزلة + إزالة لاحقة)
     أو استبدال شامل بنسخة قابلة للاستعادة وتأكيد صريح، والتعرف على collection.apkg القديم.
     التصدير: حزمة توافقية مع تحذير أن الاستيراد في Anki يستبدل المجموعة الحالية. */
  var _colpkg = { bytes: null, name: '', pkg: null, rep: null, crep: null, batch: null, snapshot: null };
 S._colpkg = _colpkg;

  var _colpkgExp = { result: null };
 S._colpkgExp = _colpkgExp;


  function openColpkgModal(parentId='') {
    if (!App.colpkg||S._colpkg.saving) return;
    S._colpkg.pendingFile=null;
    S._colpkg.bytes = null; S._colpkg.name = ''; S._colpkg.pkg = null; S._colpkg.rep = null; S._colpkg.crep = null; S._colpkg.batch = null; S._colpkg.snapshot = null;
    getEl('colpkgFileInput').value = '';
    getEl('colpkgFileName').textContent = '';
    S.setSelVal('colpkgMode', 'separate');
    fillImportParents('colpkgParent',parentId);
    getEl('colpkgParentButton').parentElement.disabled=false;
    getEl('colpkgParent').disabled=false;
    S.setSelVal('colpkgLang', (App.state.profile || {}).targetLang || 'de');
    getEl('colpkgTransferChk').checked = false;
    getEl('colpkgSummarySection').style.display = 'none';
    getEl('colpkgCommitBtn').style.display = 'none';
    getEl('colpkgUndoBtn').style.display = 'none';
    getEl('colpkgInspectBtn').style.display = '';
    showModal('colpkgModal');
  }
 S.openColpkgModal = openColpkgModal;


  function readColpkgFile() {
    return new Promise(function (resolve, reject) {
      var f = (getEl('colpkgFileInput').files && getEl('colpkgFileInput').files[0]) || (S._colpkg && S._colpkg.pendingFile);
      if (!f) { resolve(null); return; }
      resolve({name:f.name,bytes:f});
    });
  }
 S.readColpkgFile = readColpkgFile;


  function colpkgOptsFromUi() {
    return {
      mode: getEl('colpkgMode').value || 'separate',
      parentDeckId: getEl('colpkgParent')?.value || '',
      lazyMedia:true,
      progress:()=>{},
      onRows:(i,n)=>{getEl('colpkgCommitBtn').textContent='حفظ البطاقات · '+Math.round(100*i/n)+'٪';},
      onMedia:(i,n)=>{getEl('colpkgCommitBtn').textContent='حفظ الوسائط · '+Math.round(100*i/n)+'٪';},
      language: getEl('colpkgLang').value || '',
      transferProgress: getEl('colpkgTransferChk').checked
    };
  }
 S.colpkgOptsFromUi = colpkgOptsFromUi;


  let colpkgInspectToken=0;
  function doColpkgInspect() {
    const token=++colpkgInspectToken;
    S.readColpkgFile().then(function (f) {
      if (!f) { U.toast(App.t('apkgNoFile'), 'error'); return; }
      S._colpkg.bytes = f.bytes; S._colpkg.name = f.name;
      var opts = S.colpkgOptsFromUi();
      var losses = [], warnings = [];
      /* مسار المجموعة المستقل لا يطابق المكتبة الحالية أبداً — بلا فهرس مطابقة */
      App.colpkg.planImport(f.bytes, f.name, opts, losses, warnings).then(function (pr) {
        pr.pkg.db?.close();pr.pkg.db=null;
        return App.colpkg.convertPackage(pr.pkg, pr.rep, opts, null, losses, warnings)
          .then(crep=>({pr,crep}));
      }).then(function ({pr,crep}) {
        const active=colpkgOptsFromUi();
        if (token!==colpkgInspectToken || opts.mode!==active.mode || (opts.mode!=='replace' && opts.parentDeckId!==active.parentDeckId)) return;
        S._colpkg.pkg=pr.pkg; S._colpkg.rep=pr.rep; S._colpkg.crep = crep;
        S.renderColpkgSummary(S._colpkg.pkg, S._colpkg.rep, crep, losses, warnings);
        getEl('colpkgSummarySection').style.display = '';
        getEl('colpkgCommitBtn').style.display = '';
        getEl('colpkgUndoBtn').style.display = 'none';
      }).catch(function (e) {
        /* رفض واضح: صيغة أحدث بلا zstd، أرشيف تالف، حدود حجم — بلا استيراد صامت */
        var msg = (e && e.message === 'COLPKG_MODERN_ZSTD_REQUIRED')
          ? App.t('colpkgZstdRequired')
          : App.t('colpkgInspectFailed') + (e && e.message ? ' — ' + e.message : '');
        U.toast(msg, 'error', 9000);
        getEl('colpkgSummarySection').style.display = 'none';
        getEl('colpkgCommitBtn').style.display = 'none';
      });
    }).catch(function (e2) {
      U.toast(App.t('colpkgInspectFailed') + (e2 && e2.message ? ' — ' + e2.message : ''), 'error');
    });
  }
 S.doColpkgInspect = doColpkgInspect;


  function renderColpkgSummary(pkg, rep, crep, losses, warnings) {
    var c = crep.counts;
    var kindLabel = pkg.kind === 'colpkg-modern' ? 'COLPKG حديث (zstd)' : (pkg.kind === 'collection-apkg' ? 'collection.apkg القديم (مجموعة كاملة)' : 'COLPKG توافقي');
    const parent=crep.parentDeckId && getEl('colpkgParent')?.selectedOptions?.[0]?.textContent;
    const destination=parent || (rep.mode==='replace' ? App.t('colpkgModeRep') : App.t('colpkgModeSep')+' — «'+rep.rootName+'»');
    var summary =
      '<div class="apkg-kv"><b>' + App.t('colpkgKindLbl') + ':</b> ' + U.esc(kindLabel) +
      (pkg.fsrs ? ' — <span style="color:#ef4444">' + App.t('apkgFsrsWarn') + '</span>' : '') + '</div>' +
      '<div class="apkg-kv"><b>' + App.t('colpkgDestLbl') + ':</b> ' + '<bdi>' + U.esc(destination) + '</bdi>' + '</div>' +
      '<div class="apkg-kv"><b>' + App.t('apkgNotesLbl') + ':</b> ' + c.notes + ' · <b>' + App.t('apkgCardsLbl') + ':</b> ' + c.ankiCards +
      ' · <b>' + App.t('colpkgRevlogLbl') + ':</b> ' + (pkg.revlogCount || 0) + ' (' + App.t('colpkgRevlogNote') + ')' +
      ' · <b>' + App.t('apkgMediaLbl') + ':</b> ' + Object.keys(pkg.mediaMap || {}).length + '</div>';
    getEl('colpkgSummary').innerHTML = summary;
    getEl('colpkgCounts').innerHTML =
      '<span class="imp-chip imp-new">' + App.t('countNew') + ': ' + c['new'] + '</span>' +
      '<span class="imp-chip imp-dup">' + App.t('countDuplicate') + ': ' + c.duplicate + '</span>' +
      '<span class="imp-chip imp-rej">' + App.t('countRejected') + ': ' + c.rejected + '</span>' +
      '<span class="imp-chip imp-lang">' + App.t('importLangChip') + ': ' + U.esc(crep.lang) + ' · ' + App.t('apkgCardsLbl') + '→' + c.questions + '</span>' +
      (crep.transfer ? '<span class="imp-chip imp-upd">' + App.t('colpkgSchedOn') + '</span>' : '');
    getEl('colpkgDecksList').innerHTML = (crep.decksPlan || []).length
      ? ('<details open><summary>' + App.t('apkgDecksPlanTitle') + ' (' + crep.decksPlan.length + ')</summary><ul>' +
         crep.decksPlan.map(function (d) { return '<li>' + App.t('apkgDeckNew') + ' — ' + U.esc(d.ankiPath) + (d.action !== 'new' ? ' (' + App.t('apkgDeckReuse') + ')' : '') + '</li>'; }).join('') + '</ul></details>')
      : '';
    getEl('colpkgSamples').innerHTML = (crep.samples || []).length
      ? ('<details><summary>' + App.t('colpkgSamplesTitle') + ' (' + crep.samples.length + ')</summary><ul>' +
         crep.samples.map(function (s) { return '<li><b>' + U.esc(s.term || '—') + '</b> — ' + U.esc(s.translation || '') + '</li>'; }).join('') + '</ul></details>')
      : '';
    var allLoss = (losses || []).concat(warnings || []).concat(crep.losses || []).concat(crep.warnings || []);
    getEl('colpkgLosses').innerHTML = allLoss.length
      ? ('<details open><summary>' + App.t('apkgLossesTitle') + ' (' + allLoss.length + ')</summary><ul>' +
         allLoss.slice(0, 25).map(function (s) { return '<li>' + U.esc(s) + '</li>'; }).join('') + '</ul></details>')
      : ('<div class="import-file-name">' + App.t('apkgNoLosses') + '</div>');
  }
 S.renderColpkgSummary = renderColpkgSummary;


  function doColpkgCommit() {
    if (!S._colpkg.pkg || !S._colpkg.crep || !S._colpkg.rep) return;
    var opts = S.colpkgOptsFromUi();
    var mode = S._colpkg.rep.mode;
    if (mode === 'replace') {
      /* تأكيد صريح للبديل الشامل + التزام الوثيقة: نسخة قابلة للاستعادة إلزامية */
      var summary = App.t('colpkgReplaceConfirm')
        .replace('{notes}', String(S._colpkg.crep.counts.notes || 0))
        .replace('{cards}', String(S._colpkg.crep.counts.questions || 0));
      if (!confirm(summary)) return;
    }
    var btn = getEl('colpkgCommitBtn');
    if(btn.disabled)return;
    const caption=btn.textContent;
    S._colpkg.saving=true;
    getEl('colpkgParentButton').parentElement.disabled=getEl('colpkgMode').disabled=true;
    getEl('colpkgCancelBtn').disabled=true;
    btn.disabled = true;
    getEl('colpkgInspectBtn').disabled=true;
    (App.vault ? App.vault.before('import').then(function(){return App.colpkg.commitImport(S._colpkg.pkg, S._colpkg.crep, S._colpkg.rep, opts);}) : App.colpkg.commitImport(S._colpkg.pkg, S._colpkg.crep, S._colpkg.rep, opts)).then(function (res) {
      S._colpkg.batch = res.batch; S._colpkg.snapshot = res.snapshot;
      getEl('colpkgUndoBtn').style.display = res.snapshot ? '' : 'none';
      getEl('colpkgCommitBtn').style.display = 'none';
      if (res.batch.mode === 'replace') {
        var chk = res.verify || {};
        U.toast(App.t('colpkgReplaceDone')
          .replace('{n}', String(S._colpkg.crep.counts['new'] || 0))
          .replace('{b}', chk.ok ? '✓' : '✗ ' + (chk.mismatch || []).join('؛ ')), chk.ok ? 'success' : 'error', 9000);
      } else {
        U.toast(App.t('apkgDone').replace('{n}', S._colpkg.crep.counts.notes), 'success');
      }
      /* (+27) الأصوات في الخلفية: دمج → بطاقات الدفعة الجديدة؛ استبدال → كل البطاقات */
      if (res.snapshot) return S.refreshStateAfterBatch(res.snapshot);
      return S.refreshStateAfterBatch({ allCards: true });
    }).catch(function (e) {
      /* انقطاع أثناء الحفظ = تراجع ذري كامل أو إلغاء قبل الكتابة — لا حالة جزئية */
      S._colpkg.crep=null;
      getEl('colpkgCommitBtn').style.display='none';
      U.toast(App.t('colpkgCommitFailed')+' · '+App.db.storageMessage(e)+' أعِد فحص الملف.', 'error', 9000);
    }).then(function () { S._colpkg.saving=false;getEl('colpkgMode').disabled=false;getEl('colpkgParentButton').parentElement.disabled=mode==='replace';getEl('colpkgCancelBtn').disabled=false;btn.disabled = false;btn.textContent=caption;getEl('colpkgInspectBtn').disabled=false; });
  }
 S.doColpkgCommit = doColpkgCommit;


  function doColpkgUndo() {
    if (!S._colpkg.batch) { U.toast(App.t('noBatchToUndo'), 'error'); return; }
    App.colpkg.undoImport(S._colpkg.batch).then(function (r) {
      S._colpkg.batch = null; S._colpkg.snapshot = null;
      getEl('colpkgUndoBtn').style.display = 'none';
      U.toast(App.t('batchUndone').replace('{created}', r.undoneCreated).replace('{updated}', r.undoneUpdates), 'success');
      return S.refreshStateAfterBatch();
    }).catch(function (e) {
      U.toast(App.t('undoBatchFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    });
  }
 S.doColpkgUndo = doColpkgUndo;


  function showColpkgImportsList() {
    App.colpkg.listImports().then(function (batches) {
      if (!batches.length) { U.toast(App.t('colpkgNoImports'), 'info'); return; }
      var lines = batches.slice(0, 10).map(function (b) {
        var d = new Date(b.ts);
        return '• ' + (b.fileName || '?') + ' — ' + d.toLocaleDateString() + ' (' + (b.mode === 'replace' ? App.t('colpkgModeRep') : App.t('colpkgModeSep')) + ')';
      }).join('\n');
      alert(App.t('colpkgImportsList') + '\n' + lines);
    });
  }
 S.showColpkgImportsList = showColpkgImportsList;


  function colpkgCancel() {
    if(S._colpkg.saving)return;
    /* إلغاء الفحص/المعاينة: لم يُكتب شيء أصلاً */
    S._colpkg.bytes = null; S._colpkg.pkg = null; S._colpkg.rep = null; S._colpkg.crep = null; S._colpkg.batch = null; S._colpkg.snapshot = null;
    closeModal('colpkgModal');
    U.toast(App.t('importCancelled'), 'info');
  }
 S.colpkgCancel = colpkgCancel;


  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && ['colpkgMode','colpkgParent'].includes(t.id)) {
      colpkgInspectToken++;
      getEl('colpkgParentButton').parentElement.disabled = getEl('colpkgParent').disabled = getEl('colpkgMode').value === 'replace';
      S._colpkg.crep=null;
      getEl('colpkgCommitBtn').style.display='none';
      getEl('colpkgSummarySection').style.display='none';
    }
    if (t && t.id === 'colpkgFileInput') {
      var f = t.files && t.files[0];
      if (f) getEl('colpkgFileName').textContent = f.name;
    }
  });


  function openColpkgExportModal() {
    if (!App.colpkg) return;
    S._colpkgExp.result = null;
    getEl('colpkgExpMedia').checked = true;
    getEl('colpkgExpSched').checked = false;
    getEl('colpkgExpPreview').style.display = 'none';
    getEl('colpkgExpDownloadBtn').style.display = 'none';
    showModal('colpkgExportModal');
  }
 S.openColpkgExportModal = openColpkgExportModal;


  function doColpkgExpPreview() {
    App.colpkg.buildColpkgExport({
      includeMedia: getEl('colpkgExpMedia').checked,
      includeScheduling: getEl('colpkgExpSched').checked
    }).then(function (res) {
      S._colpkgExp.result = res;
      var c = res.report.counts;
      var html = '<div class="import-counts">' +
        '<span class="imp-chip imp-new">' + App.t('apkgNotesLbl') + ': ' + c.notes + '</span>' +
        '<span class="imp-chip imp-lang">' + App.t('apkgCardsLbl') + ': ' + c.cards + '</span>' +
        '<span class="imp-chip imp-lang">' + App.t('apkgMediaLbl') + ': ' + c.mediaFiles + '</span>' +
        '<span class="imp-chip imp-dup">' + App.t('apkgDecksLbl') + ': ' + c.decks + '</span>' +
        (res.report.scheduling ? '<span class="imp-chip imp-upd">' + App.t('colpkgSchedOn') + '</span>' : '<span class="imp-chip imp-dup">' + App.t('colpkgSchedOff') + '</span>') +
        '</div>';
      html += '<div class="apkg-kv"><b>' + App.t('apkgExpFileLbl') + ':</b> ' + U.esc(res.report.fileName) + ' — ' + Math.ceil(res.report.sizeBytes / 1024) + ' KB</div>';
      html += '<div class="export-media-note">' + (res.report.colpkgConstraints || []).map(function (s) { return '⚠ ' + U.esc(s); }).join('<br>') + '</div>';
      getEl('colpkgExpPreview').innerHTML = html;
      getEl('colpkgExpPreview').style.display = '';
      getEl('colpkgExpDownloadBtn').style.display = '';
    }).catch(function (e) {
      U.toast(App.t('colpkgExpFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    });
  }
 S.doColpkgExpPreview = doColpkgExpPreview;


  function doColpkgExpDownload() {
    if (!S._colpkgExp.result) { S.doColpkgExpPreview(); return; }
    try {
      var res = S._colpkgExp.result;
      var blob = new Blob([res.bytes], { type: 'application/zip' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = res.report.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      U.toast(App.t('colpkgExpDone').replace('{f}', res.report.fileName), 'success');
    } catch (e) {
      U.toast(App.t('colpkgExpFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
    }
  }
 S.doColpkgExpDownload = doColpkgExpDownload;


  function colpkgExpCancel() {
    S._colpkgExp.result = null;
    closeModal('colpkgExportModal');
  }
 S.colpkgExpCancel = colpkgExpCancel;


  /* المهمة 08 + ربط الواجهة: أزرار النقل في واجهة الأقسام والإعدادات —
     كل زر يفتح مركز النقل نفسه (مراجع واحد لكل مسار) */
  function bindTransferButtons() {
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-open-colpkg-import]')) { e.preventDefault(); S.openColpkgModal(); return; }
      if (t.closest('[data-open-colpkg-export]')) { e.preventDefault(); S.openColpkgExportModal(); return; }
      if (t.closest('[data-open-apkg-import]')) { e.preventDefault(); S.openApkgModal(); return; }
      if (t.closest('[data-open-apkg-export]')) { e.preventDefault(); S.openApkgExportModal(); return; }
      if (t.closest('[data-open-import-txt]')) { e.preventDefault(); S.openImportModal(); return; }
      if (t.closest('[data-open-export-txt]')) { e.preventDefault(); S.openExportModal(); return; }
    });
  }
 S.bindTransferButtons = bindTransferButtons;
  window.App._hLoaded = window.App._hLoaded || [];
  window.App._hLoaded.push('import-export');
})();
