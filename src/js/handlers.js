/* Flashki — handlers.js : المجمِّع (المهمة 35)
   يُحمَّل بعد وحدات handlers-* في index.html ويجمعها في App.handlers/App.txioUi/App.colpkgUi/
   App.apkgUi/App.apkgExportUi بنفس الواجهة العامة الحرفياً — صفر تغيير لأي مستهلك.
   عدّاءات Node التي تحمّل handlers.js وحده: تجلب الوحدات من القرص بترتيب index.html. */
window.App = window.App || {};
window.App._hScope = window.App._hScope || {};
(function () {
  'use strict';
  var App = window.App, U = App.util, D = App.db;
  var S = window.App._hScope;
  var _hLoaded = window.App._hLoaded || (window.App._hLoaded = []);
  if (_hLoaded.length < 5 && typeof require === 'function' && typeof process !== 'undefined' && process.versions && process.versions.node) {
    try {
      var path = require('path'), vmx = require('vm'), fsx = require('fs');
      ["handlers-decks.js","handlers-stories.js","handlers-import-export.js","handlers-settings.js","handlers-study.js"].forEach(function (f) {
        var key = f.replace('handlers-', '').replace('.js', '');
        if (_hLoaded.indexOf(key) >= 0) return;
        vmx.runInThisContext(fsx.readFileSync(path.join(path.dirname(__filename), f), 'utf8'), { filename: f });
      });
    } catch (e) { console.warn('[Flashki] handlers modules autoload failed', e && e.message); }
  }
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
  var App = window.App = window.App || {};
  var U = App.util;
  var D = App.db;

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


App.updateUI = {
    manual: function () { return !!S.pendingUpdate?.manual; },
    pending: function () { return !!S.pendingUpdate; },
    version: function () { return S.pendingUpdate && S.pendingUpdate.version ? S.pendingUpdate.version : ''; }
  };
App.handlers = {
    init: S.init,
    dictationSubmit: S.dictationSubmit, dictationHint: S.dictationHint,
    dictationReveal: S.dictationReveal, dictationSkip: S.dictationSkip, dictationSelf: S.dictationSelf, /* المهمة 16 */
    applyTheme: S.applyTheme, setTheme: S.setTheme,
    switchView: S.switchView,
    exitEditMode: S.exitEditMode,
    updateAiCount: S.updateAiCount,
    openOnboarding: S.openOnboarding,
    openDeckGroupModal: S.openDeckGroupModal, /* (+32) نافذة اختيار طريقة تعلم الملف الأم */
    doTranslate: S.doTranslate,
    setAiMode: S.setAiMode,
    imagePathToSrc: S.imagePathToSrc,
    saveImageFile: S.saveImageFile,
    formatStoryWithWords: S.formatStoryWithWords,
    exitStoryEditMode: S.exitStoryEditMode,
    /* (+19) قارئ القراءة */
    readerIsMdMode: S.readerIsMdMode, toggleReaderMd: S.toggleReaderMd, readerSet: S.readerSet, ensureStoryDeck: S.ensureStoryDeck, stopStoryAudio: S.stopStoryAudio,
    applyReaderUi: S.applyReaderUi, initReaderSurface: S.initReaderSurface, saveReaderPos: S.saveReaderPos, syncZen: S.syncZen, stepReaderWidth: S.stepReaderWidth,
    stripMdTokens: S.stripMdTokens, locateInStory: S.locateInStory, logRead: S.logRead, phraseSavedMeaning: S.phraseSavedMeaning,
    openPhrasePopover: S.openPhrasePopover, savePhraseCard: S.savePhraseCard, addPhraseExampleToCard: S.addPhraseExampleToCard, phraseAiTranslate: S.phraseAiTranslate,
    annotateReaderDom: S.annotateReaderDom, playSequentialStory: S.playSequentialStory, stopSequential: S.stopSequential,
    toggleClickNative: S.toggleClickNative, transMode: S.transMode, setTransMode: S.setTransMode,
    translateMissingSentences: S.translateMissingSentences, missingSentenceCount: S.missingSentenceCount, mergeSavedSentences: S.mergeSavedSentences,
    refreshReaderComments: S.refreshReaderComments, exportStoryFile: S.exportStoryFile, importStoryFile: S.importStoryFile,
    addReaderComment: S.addReaderComment, deleteReaderComment: S.deleteReaderComment,
    applyStoriesViewFontSize: S.applyStoryFontSize,
    openStoryCreator: S.openStoryCreator,
    updateTtsDiagnostics: S.updateTtsDiagnostics,
    updateStoriesToggleUi: S.updateStoriesToggleUi,
    /* (+21) أسئلة الفهم وإعادة السرد — نقاط ربط الواجهة والاختبار */
    attachGeneratedQuestions: S.attachGeneratedQuestions, renderStoryQuestions: S.renderStoryQuestions, storyTextVersion: S.storyTextVersion,
    storyQuestionsToggle: S.storyQuestionsToggle, storyQuestionsCreate: S.storyQuestionsCreate,
    storyQuestionsReveal: S.storyQuestionsReveal, storyQuestionsSkip: S.storyQuestionsSkip,
    storyQuestionsOral: S.storyQuestionsOral, storyQuestionsUnderstood: S.storyQuestionsUnderstood,
    storyQuestionsToggleNative: S.storyQuestionsToggleNative, storyQuestionsHideStory: S.storyQuestionsHideStory,
    storyQuestionsDraft: S.storyQuestionsDraft,
    storyQuestionsRecordOf: S.sqRecordOf, storyQuestionsAttemptsOf: S.sqAttemptsOf,
    applyStoryTextHidden: S.applyStoryTextHidden,
    /* (+23) التشخيص — نقاط ربط الواجهة والاختبار (كلها محلية بلا شبكة) */
    renderDiagnostics: S.renderDiagnostics,
    _diag: {
      logWrittenAttempt: S.diagLogWrittenAttempt,
      writtenLog: S.diagWrittenLog, suggestions: S.diagSuggestions,
      apply: S.diagApply, reject: S.diagReject, rollback: S.diagRollback,
      KEYS: { LOG: S.DIAG_LOG_KEY, SUG: S.DIAG_SUG_KEY }
    },
    /* (+24) التكيف — نقاط ربط الواجهة والاختبار (كلها محلية بلا شبكة ولا صوت) */
    renderAdaptive: S.renderAdaptive,
    adaptiveTogglePanel: S.adaptiveTogglePanel,
    _adaptive: {
      render: S.renderAdaptive,
      ui: S.adaptiveUi,
      KEYS: { EXP: S.ADAPTIVE_EXP_KEY, ATT: S.ADAPTIVE_ATT_KEY },
      startTraining: S.adaptiveStartTraining, check: S.adaptiveCheck, reveal: S.adaptiveReveal, self: S.adaptiveSelf,
      exposures: S.adaptiveExposures, attempts: S.adaptiveAttempts
    },
    /* (+25) التجارب — نقاط ربط الواجهة والاختبار (كلها محلية بلا شبكة ولا جدولة) */
    expSyncPanel: S.expSyncPanel,
    _experiments: {
      sync: S.expSyncPanel, run: S.expRunShadow,
      renderReport: S.expRenderReport, renderDesign: S.expRenderDesign,
      buildClose: S.expBuildClose, buildStory: S.expBuildStory,
      KEYS: function () { return App.experiments ? App.experiments.KEYS : null; }
    },
    openEditCard:S.openEditCard,openRecentStory: S.openRecentStory, /* (+21) نقطة ربط اختبار الترطيب من المكتبة */
    _internal: { saveManualCard: S.saveManualCard, doExport: S.doExport, generateAi: S.generateAi, generateStoryAi: S.generateStoryAi, checkAppUpdate: S.checkAppUpdate, nudgeFontSize: S.nudgeFontSize, /* المهمة 13: نقاط ربط الاختبار */ findDuplicateCard: S.findDuplicateCard, normFrontKey: S.normFrontKey, restoreManualDraft: S.restoreManualDraft, clearManualDraft: S.clearManualDraft, saveManualDraftNow: function () { S.saveManualDraft(); }, flipPreview: S.flipPreview, updatePreview: S.updatePreview, openDupModal: S.openDupModal, dupAddExample: S.dupAddExample, dupNewMeaning: S.dupNewMeaning, restoreAiDraft: S.restoreAiDraft, clearAiDraft: S.clearAiDraft, rememberAddDefaults: S.rememberAddDefaults, /* المهمة 14: نقاط ربط الاختبار */ markDraftDuplicates: S.markDraftDuplicates, retryFailedRows: S.retryFailedRows, undoAiBatch: S.undoAiBatch, updateBatchStrip: S.updateBatchStrip, renderAiResults: S.renderAiResults, updateAiCount: S.updateAiCount, updateDetectedType: S.updateDetectedType, saveAiCards: S.saveAiCards, aiCounts: S.aiCounts }
  };

  App.updateAiModeUi = S.updateAiModeUi;

  /* المهمة 05: واجهة الاستيراد/التصدير — نقطة ربط للاختبارات الحية والاختبار اليدوي */
  App.txioUi = {
    openImportModal: S.openImportModal, doImportPreview: S.doImportPreview, doImportCommit: S.doImportCommit,
    doImportUndo: S.doImportUndo, importCancel: S.importCancel, saveImportSettings: S.saveImportSettings,
    openExportModal: S.openExportModal, doExport: S.doExport, refreshImportPreview: S.refreshImportPreview,
    state: S._imp
  };

  /* المهمة 06: واجهة حزمة Anki — نقطة ربط للاختبارات الحية */
  App.apkgUi = {
    openApkgModal: S.openApkgModal, doApkgInspect: S.doApkgInspect, doApkgCommit: S.doApkgCommit,
    doApkgUndo: S.doApkgUndo, apkgCancel: S.apkgCancel, renderApkgSummary: S.renderApkgSummary,
    get state(){return S._apkg;}
  };

  /* المهمة 07: واجهة تصدير حزمة Anki — نقطة ربط للاختبارات الحية */
  App.apkgExportUi = {
    openApkgExportModal: S.openApkgExportModal, doApkgExpPreview: S.doApkgExpPreview,
    doApkgExpDownload: S.doApkgExpDownload, apkgExpCancel: S.apkgExpCancel,
    state: S._apkgExp
  };

  /* المهمة 08: واجهة نقل المجموعة الكاملة — نقطة ربط للاختبارات الحية */
  App.colpkgUi = {
    openColpkgModal: S.openColpkgModal, doColpkgInspect: S.doColpkgInspect, doColpkgCommit: S.doColpkgCommit,
    doColpkgUndo: S.doColpkgUndo, colpkgCancel: S.colpkgCancel, showColpkgImportsList: S.showColpkgImportsList,
    openColpkgExportModal: S.openColpkgExportModal, doColpkgExpPreview: S.doColpkgExpPreview,
    doColpkgExpDownload: S.doColpkgExpDownload, colpkgExpCancel: S.colpkgExpCancel,
    bindTransferButtons: S.bindTransferButtons,
    state: S._colpkg
  };


  document.addEventListener('change', function (e) {
    var sel = e.target && e.target.closest && e.target.closest('.deck-filter-select');
    if (!sel) return;
    var act = sel.getAttribute('data-action');
    if (act === 'filter-browse-select') {
      App.state.browseFilter = sel.value || 'all';
      App.state.browseLimit = 150;
      App.render.renderBrowse();
    } else if (act === 'filter-search-select') {
      App.state.searchFilter = sel.value || 'all';
      App.render.renderSearch();
    }
  });

  if (_hLoaded.length < 5) console.error('[Flashki] handlers modules missing: ' + _hLoaded.join(',') + ' — تحقق من ترتيب السكربتات');
})();
