/* Flashki — handlers-study.js : الدراسة: البطاقة اليدوية والصور والمسودات والمعاينة وربط الأحداث (الدراسة/التقييم/التراجع/الصوت/لوحة المفاتيح) والإملاء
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

function parseTags(v) {
    return String(v || '').split(/[,،]/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 4);
  }
 S.parseTags = parseTags;


  /* ═════════ صور البطاقات (v20): رفع → معاينة → حفظ → عرض ═════════
     Desktop: حفظ في {app_data}/images/{card_id}.{ext} عبر أمر Rust، والمسار في عمود image_path.
     المتصفح (معاينة wasm): dataURL في imagePath مباشرة. */
  var pendingImage = null;
 S.pendingImage = pendingImage;
   /* {dataUrl, b64, ext} — الصورة المختارة قبل الحفظ */
  var imageRemoved = false;
 S.imageRemoved = imageRemoved;
  /* وضع التعديل: أزال المستخدم الصورة الموجودة */
  var pvImageSeq = 0;
 S.pvImageSeq = pvImageSeq;
        /* (+27) تسلسل معاينة الصورة — يمنع سبق نتيجة قديمة */
  const imageCache = new Map(), pendingImages = new Map();
  const imageCacheLimit = 8 * 1024 * 1024;
  let cachedImageSize = 0;


  function isTauri() { return !!(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke); }
 S.isTauri = isTauri;


  function showImagePreview(src) {
    var prev = getEl('cardImagePreview'), img = getEl('cardImageImg'), zone = getEl('cardUploadZone'), up = getEl('imageUploadBtn');
    if (!prev || !img) return;
    img.src = src;
    prev.style.display = 'inline-flex';
    if (zone) zone.style.display = 'none';
    if (up) up.style.display = 'none';
  }
 S.showImagePreview = showImagePreview;


  function resetImageUI() {
    S.pendingImage = null; S.imageRemoved = false;
    var prev = getEl('cardImagePreview'); if (prev) prev.style.display = 'none';
    var img = getEl('cardImageImg'); if (img) img.src = '';
    var zone = getEl('cardUploadZone'); if (zone) zone.style.display = '';
    var up = getEl('imageUploadBtn'); if (up) up.style.display = '';
    var inp = getEl('imageFileInput'); if (inp) inp.value = '';
    if (typeof S.updatePreview === 'function') S.updatePreview(); /* (+27) المعاينة تفقد الصورة فوراً */
  }
 S.resetImageUI = resetImageUI;


  function pickCardImage(file) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif|bmp)$/i.test(file.type)) { U.toast(App.t('imageBadType'), 'error'); return; }
    U.compressImage(file, 1080, 0.82).then(function (res) {
      S.pendingImage = res;
      S.imageRemoved = false;
      S.showImagePreview(res.dataUrl);
      if (typeof S.updatePreview === 'function') S.updatePreview(); /* (+27) المعاينة تعرض الصورة فوراً */
      var kb = Math.round((res.approxBytes || 0) / 1024);
      U.toast(App.t('imgCompressedOk') + kb + ' KB)', 'success');
    }).catch(function (err) {
      U.toast(App.t('imgProcessFail') + (err && err.message ? err.message : ''), 'error');
    });
  }
 S.pickCardImage = pickCardImage;


  /* يعيد {path} عند الحفظ، {cleared} عند الإزالة، null عند لا تغيير */
  function persistCardImage(cardId) {
    if (S.pendingImage) {
      if (!S.isTauri()) return Promise.resolve({ path: S.pendingImage.dataUrl }); /* معاينة المتصفح */
      return window.__TAURI__.core.invoke('save_card_image', { cardId: cardId, dataBase64: S.pendingImage.dataUrl })
        .then(function (rel) { return { path: rel }; })
        .catch(function (e) {
          U.toast(App.t('imageSaveFailed') + (e && e.message ? ' — ' + e.message : ''), 'error', 6000);
          return null; /* البطاقة تُحفظ بلا صورة بدل فشل الحفظ كاملاً */
        });
    }
    if (S.imageRemoved) return Promise.resolve({ cleared: true });
    return Promise.resolve(null);
  }
 S.persistCardImage = persistCardImage;


  function imagePathToSrc(path) {
    if(App.deckMedia?.ref(path))return App.deckMedia.load(path).catch(()=>'');
    if (!path) return Promise.resolve('');
    if (path.indexOf('data:') === 0) return Promise.resolve(path);
    if (imageCache.has(path)) {
      const src = imageCache.get(path);
      imageCache.delete(path);
      imageCache.set(path, src);
      return Promise.resolve(src);
    }
    if (pendingImages.has(path)) return pendingImages.get(path);
    if (!S.isTauri()) return Promise.resolve('');
    const request = window.__TAURI__.core.invoke('load_card_image', { path }).then(src => {
      // Count UTF-16 bytes conservatively, including engines that store Latin-1.
      const bytes = 2 * (src?.length || 0);
      if (bytes && bytes <= imageCacheLimit) {
        while (cachedImageSize + bytes > imageCacheLimit) {
          const key = imageCache.keys().next().value;
          cachedImageSize -= 2 * imageCache.get(key).length;
          imageCache.delete(key);
        }
        imageCache.set(path, src);
        cachedImageSize += bytes;
      }
      return src;
    }).catch(() => '').finally(() => pendingImages.delete(path));
    pendingImages.set(path, request);
    return request;
  }
 S.imagePathToSrc = imagePathToSrc;


  /* المهمة 02 — تجهيز صور الاستعادة في مساحة الملفات قبل أي تغيير قاعدة:
     تُكتب كملفات مرجعية (images/{id}.ext) قبل معاملة الاستعادة؛ فشلها يلغي
     الاستعادة قبل الكتابة، ولا يُحذف أي ملف قديم قبل نجاح تغيير القاعدة */
  function saveImageFile(cardId, dataUrl) {
    if (!S.isTauri()) return Promise.resolve(dataUrl); /* المعاينة: data URL كما هو */
    return window.__TAURI__.core.invoke('save_card_image', { cardId: cardId, dataBase64: dataUrl })
      .then(function (rel) { return rel; });
  }
 S.saveImageFile = saveImageFile;
var _manualSaving = false;
 S._manualSaving = _manualSaving;

  var _dupCtx = null;
 S._dupCtx = _dupCtx;


  function deckNameOf(id) {
    var d = null;
    App.state.decks.forEach(function (x) { if (x.id === id) d = x; });
    return d ? d.name : '';
  }
 S.deckNameOf = deckNameOf;


  /* مفتاح تطبيع للمقارنة: مسافات + حروف صغيرة + تطبيع اللغة الهدف إن وفرته طبقة اللغة
     (الألمانية: ß↔ss وأُمّهات ä ö ü — من lang/de.js دون معرفة النواة بأي لغة بعينها) */
  function normFrontKey(s) {
    var v = String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
    var def = App.lang && App.lang.get ? App.lang.get((App.state.profile || {}).targetLang) : null;
    if (def && typeof def.normalize === 'function') {
      try { v = def.normalize(v); } catch (e) { /* بلا طباعة لغة → تطبيع عام فقط */ }
    }
    return v;
  }
 S.normFrontKey = normFrontKey;

  function stripArticleKey(s) {
    return String(s || '').trim().replace(/^(der|die|das|ein|eine)\s+/i, '');
  }
 S.stripArticleKey = stripArticleKey;

  /* البحث عن تكرار: نفس اللفظ بين البطاقات غير المحذوفة — بأداة التعريف أو بدونها
     من الجانبين (die Bank ↔ Bank) وبتطبيع طبقة اللغة (Straße ↔ Strasse) */
  function findDuplicateCard(front, excludeId) {
    var key = S.normFrontKey(front);
    if (!key) return null;
    var keyNoArt = S.normFrontKey(S.stripArticleKey(front));
    var match = null;
    App.state.cards.forEach(function (c) {
      if (match || (c.deletedAt)) return;
      if (excludeId && c.id === excludeId) return;
      var fk = S.normFrontKey(c.front);
      if (!fk) return;
      var fkNoArt = S.normFrontKey(S.stripArticleKey(c.front));
      if (fk === key || (keyNoArt && fk === keyNoArt) || (fkNoArt && fkNoArt === key) || (keyNoArt && fkNoArt === keyNoArt)) match = c;
    });
    return match;
  }
 S.findDuplicateCard = findDuplicateCard;


  function rememberAddDefaults(deckId, cardLang) {
    var p = App.state.profile || {};
    App.state.settings.addLastDeckId = deckId || null;
    App.state.settings.addLastLangPair = { front: cardLang || p.targetLang || 'en', back: p.nativeLang || 'ar' };
    S.persistSettings();
  }
 S.rememberAddDefaults = rememberAddDefaults;


  function clearManualForm() {
    getEl('frontInput').value = ''; getEl('backInput').value = ''; getEl('tagsInput').value = '';
    if (getEl('exampleInput')) getEl('exampleInput').value = '';
    if (getEl('exampleTranslationInput')) getEl('exampleTranslationInput').value = '';
    var recF = document.querySelector('.voice-recorder[data-recorder="front"]');
    if (recF) App.audio.clear(recF);
    S.resetImageUI();
    S.clearManualDraft();
    S.updatePreview();
  }
 S.clearManualForm = clearManualForm;


  function openDupModal(ctx) {
    S._dupCtx = ctx;
    var body = getEl('dupBodyFront');
    if (body) body.textContent = App.tf('dupBodyFront', { word: ctx.front, deck: S.deckNameOf(ctx.match.deckId) || '—' });
    var ex = getEl('dupExistingMeaning');
    if (ex) ex.textContent = App.tf('dupExistingMeaning', { meaning: ctx.match.back || '' });
    var exBtn = getEl('dupExampleBtn');
    if (exBtn) exBtn.style.display = (ctx.example || ctx.exampleTranslation) ? '' : 'none';
    showModal('dupCardModal');
  }
 S.openDupModal = openDupModal;


  /* الخيار 1: إضافة المثال (وترجمته) إلى البطاقة الموجودة — لا بطاقة جديدة */
  function dupAddExample() {
    if (!S._dupCtx) { closeModal('dupCardModal'); return; }
    var c = S._dupCtx.match;
    if (S._dupCtx.example) c.example = c.example ? (c.example + '\n' + S._dupCtx.example) : S._dupCtx.example;
    if (S._dupCtx.exampleTranslation) c.exampleTranslation = c.exampleTranslation ? (c.exampleTranslation + '\n' + S._dupCtx.exampleTranslation) : S._dupCtx.exampleTranslation;
    c.updatedAt = Date.now();
    App.store.saveCard(c).then(function () {
      S._dupCtx = null;
      closeModal('dupCardModal');
      U.toast(App.t('dupMerged'), 'success');
      S.clearManualForm();
      App.render.renderAll();
    }, function (err) {
      U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
    });
  }
 S.dupAddExample = dupAddExample;


  /* الخيار 2: حفظ كمعنى جديد — بطاقة ثانية للفظ موجود (معنى حقيقي جديد للمستخدم) */
  function dupNewMeaning() {
    if (!S._dupCtx) { closeModal('dupCardModal'); return; }
    var ctx = S._dupCtx;
    S._dupCtx = null;
    closeModal('dupCardModal');
    S.createManualCard(ctx);
  }
 S.dupNewMeaning = dupNewMeaning;


  function saveManualCard() {
    if (S._manualSaving) return; /* المهمة 13: الضغط المتكرر أثناء الحفظ = محاولة واحدة فقط */
    var front = getEl('frontInput').value.trim();
    var back = getEl('backInput').value.trim();
    var example = (getEl('exampleInput') ? getEl('exampleInput').value.trim() : '');
    var exampleTranslation = (getEl('exampleTranslationInput') ? getEl('exampleTranslationInput').value.trim() : '');
    if (!front || !back) { U.toast(App.t('needFrontBack'), 'error'); return; }

    var ds = getEl('deckSelect');
    var rawDeckVal = ds ? ds.value : '';
    if (rawDeckVal === '__new__') {
      S.openCreateDeck();
      U.toast(App.t('pickDeckFirst'), 'info');
      return;
    }
    var deckId = rawDeckVal || (App.state.decks[0] && App.state.decks[0].id);
    var tags = S.parseTags(getEl('tagsInput').value);
    var cardLang = (App.state.profile && App.state.profile.targetLang) || 'de';
    var cardCefr = (App.state.profile && App.state.profile.cefrLevel) || 'B1';
    var now = Date.now();

    var recF = document.querySelector('.voice-recorder[data-recorder="front"]');
    var getAudioFront = (recF && recF._blob)
      ? (typeof recF._blob === 'string' ? Promise.resolve(recF._blob) : U.blobToDataURL(recF._blob))
      : Promise.resolve(null);

    /* ── وضع التعديل: نفس النموذج + قاعدة تصفير SM-2 ── */
    if (App.state.editingCardId) {
      S._manualSaving = true;
      var c = null;
      App.state.cards.forEach(function (x) { if (x.id === App.state.editingCardId) c = x; });
      if (!c) { S._manualSaving = false; S.exitEditMode(); return; }
      var contentChanged = (c.front !== front) || (c.back !== back);
      S.ensureDeck(deckId).then(function (resolvedDeckId) {
        return getAudioFront.then(function (audioDataUrl) {
          c.front = front; c.back = back; c.tags = tags; c.deckId = resolvedDeckId;
          c.example = example; c.exampleTranslation = exampleTranslation;
          c.lang = cardLang; c.cefr = cardCefr;
          c.updatedAt = now;
          if (contentChanged) c.srs = App.srs.newState(now); /* تعديل front/back = تصفير؛ الوسوم/الصوت فقط = لا تصفير */
          if (S.imageRemoved) c.imagePath = null; /* أزال المستخدم الصورة */
          if (recF && recF._blob) {
            c.audioFront = audioDataUrl;
          } else if (recF && !recF._blob && recF.classList.contains('del-clicked')) {
            c.audioFront = null;
          }
          return S.persistCardImage(c.id).then(function (res) {
            if (res && res.path) c.imagePath = res.path;
            return App.store.saveCard(c);
          }).then(function () {
            S.rememberAddDefaults(resolvedDeckId, cardLang);
            U.toast(contentChanged ? App.t('srsReset') : App.t('savedOk'), 'success');
            S._manualSaving = false;
            S.exitEditMode();
            App.render.renderAll();
          }, function (err) {
            S._manualSaving = false;
            U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
          });
        });
      });
      return;
    }

    /* بطاقة جديدة: تحذير التكرار أولاً — القرار للمستخدم (مثال / معنى جديد / إلغاء) */
    var dup = S.findDuplicateCard(front, null);
    if (dup) {
      S.openDupModal({ front: front, back: back, example: example, exampleTranslation: exampleTranslation, tags: tags, deckId: deckId, match: dup });
      return;
    }
    S.createManualCard({ front: front, back: back, example: example, exampleTranslation: exampleTranslation, tags: tags, deckId: deckId, cefr: cardCefr });
  }
 S.saveManualCard = saveManualCard;


  /* الإنشاء الفعلي — منقوط من saveManualCard القديم دون تغيير سلوك التخزين والصوت */
  function createManualCard(ctx) {
    var now = Date.now();
    var cardLang = (App.state.profile && App.state.profile.targetLang) || 'de';
    S._manualSaving = true;
    S.ensureDeck(ctx.deckId).then(function (resolvedDeckId) {
      var recF = document.querySelector('.voice-recorder[data-recorder="front"]');
      var getAudioFront = (recF && recF._blob)
        ? (typeof recF._blob === 'string' ? Promise.resolve(recF._blob) : U.blobToDataURL(recF._blob))
        : Promise.resolve(null);
      return getAudioFront.then(function (audioDataUrl) {
        var card = {
          id: U.uid(),
          deckId: resolvedDeckId,
          front: ctx.front,
          back: ctx.back,
          example: ctx.example || '',
          exampleTranslation: ctx.exampleTranslation || '',
          tags: ctx.tags || [],
          lang: cardLang,
          cefr: ctx.cefr || S.cardCefrOf(),
          srs: App.srs.newState(now),
          createdAt: now,
          updatedAt: now,
          audioFront: audioDataUrl || null,
          audioBack: null
        };
        return S.persistCardImage(card.id).then(function (res) {
          if (res && res.path) card.imagePath = res.path;
          App.state.cards.push(card);
          return App.store.saveCard(card);
        }).then(function () {
          if (App.precache) App.precache.enqueueCard(card); /* صوت البطاقة يُولَّد الآن في الخلفية (تجميع 12) */
          S.rememberAddDefaults(resolvedDeckId, cardLang);
          U.toast(App.t('savedOk'), 'success');
          S._manualSaving = false;
          S.clearManualForm(); /* حفظ ومتابعة: النموذج يفرغ والتركيز يعود للفظ — المسودة حُذفت لأنها حُفظت */
          setTimeout(function () { var fi = getEl('frontInput'); if (fi && fi.focus) fi.focus(); }, 60);
          App.render.renderAll();
        }, function (err) {
          S._manualSaving = false;
          App.state.cards = App.state.cards.filter(function (x) { return x.id !== card.id; });
          App.render.renderAll();
          U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
        });
      });
    }, function (err) {
      S._manualSaving = false;
      U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
    });
  }
 S.createManualCard = createManualCard;

  function cardCefrOf() { return (App.state.profile && App.state.profile.cefrLevel) || 'B1'; }
 S.cardCefrOf = cardCefrOf;


  /* ---------- المهمة 13: مسودات مستقلة لكل تبويب (localStorage — تعمل دون اتصال) ---------- */
  var DRAFT_MANUAL = 'flashki_draft_addManual_v1';
 S.DRAFT_MANUAL = DRAFT_MANUAL;

  var DRAFT_AI = 'flashki_draft_addAi_v1';
 S.DRAFT_AI = DRAFT_AI;


  var saveManualDraft = U.debounce(function () {
    if(!['frontInput','backInput','exampleInput','exampleTranslationInput','tagsInput'].some(id=>getEl(id)?.value?.trim())){S.clearManualDraft();return;}
    try {
      var ds = getEl('deckSelect');
      localStorage.setItem(S.DRAFT_MANUAL, JSON.stringify({
        front: getEl('frontInput').value,
        back: getEl('backInput').value,
        example: getEl('exampleInput') ? getEl('exampleInput').value : '',
        exampleTranslation: getEl('exampleTranslationInput') ? getEl('exampleTranslationInput').value : '',
        tags: getEl('tagsInput') ? getEl('tagsInput').value : '',
        deckId: ds ? (ds.value === '__new__' ? '' : ds.value) : '', /* المهمة 13: الخيار الوهمي «قسم جديد» لا يُخزَّن في المسودة */
        detailsOpen: !!(getEl('addDetails') && getEl('addDetails').open),
        ts: Date.now()
      }));
    } catch (e) { /* بلا تخزين → المسودة تبقى في نموذج الصفحة على أي حال */ }
  }, 250);
 S.saveManualDraft = saveManualDraft;


  function clearManualDraft() {
    try { localStorage.removeItem(S.DRAFT_MANUAL); } catch (e) {}
  }
 S.clearManualDraft = clearManualDraft;


  function restoreManualDraft() {
    try {
      var raw = localStorage.getItem(S.DRAFT_MANUAL);
      if (!raw || App.state.editingCardId) return false;
      var d = JSON.parse(raw);
      if (!d || (!d.front && !d.back && !d.example)) return false;
      getEl('frontInput').value = d.front || '';
      getEl('backInput').value = d.back || '';
      if (getEl('exampleInput')) getEl('exampleInput').value = d.example || '';
      if (getEl('exampleTranslationInput')) getEl('exampleTranslationInput').value = d.exampleTranslation || '';
      if (getEl('tagsInput')) getEl('tagsInput').value = d.tags || '';
      if (d.deckId) {
        var ds = getEl('deckSelect');
        if (ds) {
          /* نعيد الاختيار إن كان القسم موجوداً — وإلا يبقى الاختيار الافتراضي */
          var exists = (d.deckId === '__new__') || App.state.decks.some(function (x) { return x.id === d.deckId; });
          if (exists) ds.value = d.deckId;
        }
      }
      var det = getEl('addDetails');
      if (det && d.detailsOpen) det.open = true;
      return true;
    } catch (e) { return false; }
  }
 S.restoreManualDraft = restoreManualDraft;


  var saveAiDraft = U.debounce(function () {
    try {
      localStorage.setItem(S.DRAFT_AI, JSON.stringify({ text: getEl('aiText').value, ts: Date.now() }));
    } catch (e) {}
  }, 250);
 S.saveAiDraft = saveAiDraft;


  function clearAiDraft() {
    try { localStorage.removeItem(S.DRAFT_AI); } catch (e) {}
  }
 S.clearAiDraft = clearAiDraft;


  function restoreAiDraft() {
    try {
      if (!getEl('aiText').value) {
        var raw = localStorage.getItem(S.DRAFT_AI);
        if (!raw) return false;
        var d = JSON.parse(raw);
        if (d && d.text) { getEl('aiText').value = d.text; S.updateAiCount(); return true; }
      }
    } catch (e) {}
    return false;
  }
 S.restoreAiDraft = restoreAiDraft;


  /* ---------- المعاينة الحقيقية (المهمة 13): وجهَا بطاقة الدراسة الفعليان ----------
     نفس بنية #flashCard في الجلسة (fx-face/fx-front/fx-back) وألوان أدوات التعريف
     واتجاه كل نص حسب حرفه الأول — بلا أي اتصال خارجي. */
  function pvShowFace(which) {
    var el = getEl('pvCard');
    if (!el) return;
    var flipped = which === 'back';
    el.classList.toggle('flipped', flipped);
    var row = getEl('pvSideRow');
    if (row && row.querySelectorAll) {
      row.querySelectorAll('.pv-side').forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-pv') === (flipped ? 'back' : 'front'));
      });
    }
  }
 S.pvShowFace = pvShowFace;

  function flipPreview() {
    var el = getEl('pvCard');
    if (el) S.pvShowFace(el.classList.contains('flipped') ? 'front' : 'back');
  }
 S.flipPreview = flipPreview;


  function updatePreview() {
    var front = getEl('frontInput').value.trim();
    var back = getEl('backInput').value.trim();
    var example = (getEl('exampleInput') ? getEl('exampleInput').value.trim() : '');
    var exTr = (getEl('exampleTranslationInput') ? getEl('exampleTranslationInput').value.trim() : '');
    var m = App.render.pvModel(front);
    const grammar = App.germanColors;
    const edited = App.state.editingCardId
      ? App.state.cards.find(card => card.id === App.state.editingCardId) : null;
    const lang = edited?.lang || App.state.profile?.targetLang;
    const reversed = edited?.direction
      ? edited.direction === 'n2t' : App.lang.directionFromSides(front, back) === 'n2t';
    const frontLang = edited?.promptLang || (reversed ? '' : lang);
    const backLang = edited?.answerLang || (reversed ? lang : '');
    const opts = {headword:true, interactive:true, tags:S.parseTags(getEl('tagsInput')?.value || '')};
    getEl('pvArticleEl').style.display = 'none';
    getEl('pvWordEl').innerHTML = grammar.html(front || App.t('qPreview'), frontLang, opts);
    getEl('pvWordH2').setAttribute('dir', m.dir);
    var tr = getEl('pvTranslationEl');
    if (tr) {
      tr.innerHTML = grammar.html(back || App.t('aPreview'), backLang, opts);
      tr.setAttribute('dir', App.lang.isArabicScript((back || App.t('aPreview')).charAt(0)) ? 'rtl' : 'ltr');
    }
    var exBlock = getEl('pvExampleBlock');
    if (exBlock) {
      if (example) {
        getEl('pvExampleEl').innerHTML = grammar.html(example, lang,{interactive:true});
        var trEl = getEl('pvExampleTr');
        if (trEl) { if (exTr) { trEl.textContent = exTr; trEl.style.display = ''; } else trEl.style.display = 'none'; }
        exBlock.style.display = '';
      } else exBlock.style.display = 'none';
    }
    var fw = getEl('pvFullWordEl');
    if (fw) fw.innerHTML = grammar.html(front || '—', frontLang, opts);
    getEl('pvDeCases').innerHTML = lang === 'de'
      ? grammar.badges([...grammar.analyze(reversed ? back : front, opts).cases, ...grammar.analyze(example).cases]) : '';
    var dk = getEl('pvDeckEl');
    if (dk) dk.textContent = S.deckNameOf(getEl('deckSelect') ? getEl('deckSelect').value : '') || '';
    var tb = getEl('pvTagBadge');
    var tg = S.parseTags(getEl('tagsInput') ? getEl('tagsInput').value : '')[0];
    if (tb) { if (tg) { tb.textContent = tg; tb.style.display = ''; } else tb.style.display = 'none'; }

    /* (+27، معدّل في 32) معاينة الصورة على وجهَي المعاينة: أمام = عنصر img مصغّر تحت
       الكلمة (لم تعد خلفية مموّهة)، خلف = إطار تحت الكتابة.
       مصدرها الصورة المرفوعة الآن (pendingImage) أو صورة البطاقة قيد التعديل */
    var pvSeq = ++S.pvImageSeq;
    var pvFrontImg = getEl('pvFrontImageEl');
    var pvBackImg = getEl('pvBackImageEl');
    function applyPvImage(src) {
      if (pvSeq !== S.pvImageSeq) return; /* تغيّر المصدر أثناء الحل — تُهمَل النتيجة القديمة */
      if (pvFrontImg) {
        if (src) { pvFrontImg.src = src; pvFrontImg.style.display = ''; }
        else { pvFrontImg.style.display = 'none'; pvFrontImg.removeAttribute('src'); }
      }
      if (pvBackImg) {
        if (src) { pvBackImg.src = src; pvBackImg.style.display = ''; }
        else { pvBackImg.style.display = 'none'; pvBackImg.removeAttribute('src'); }
      }
    }
    if (S.pendingImage) applyPvImage(S.pendingImage.dataUrl);
    else if (edited?.imagePath) S.imagePathToSrc(edited.imagePath).then(src => applyPvImage(src || ''));
    else applyPvImage('');
  }
 S.updatePreview = updatePreview;


  /* ---------- edit card via the add form (v1.1) ---------- */
  function enterEditMode(card) {
    App.state.editingCardId = card.id;
    App.switchView('add');
    var manualTab = document.querySelector('.add-tab[data-tab="manual"]');
    if (manualTab && !manualTab.classList.contains('active')) manualTab.click();
    getEl('frontInput').value = card.front;
    getEl('backInput').value = card.back;
    if (getEl('exampleInput')) getEl('exampleInput').value = card.example || '';
    if (getEl('exampleTranslationInput')) getEl('exampleTranslationInput').value = card.exampleTranslation || '';
    getEl('tagsInput').value = (card.tags || []).join('، ');
    getEl('deckSelect').value = card.deckId;
    var langSel = getEl('cardLangSelect');
    var cefrSel = getEl('cardCefrSelect');
    if (langSel) langSel.value = card.lang || 'auto';
    if (cefrSel) cefrSel.value = card.cefr || 'auto';
    var recF = document.querySelector('.voice-recorder[data-recorder="front"]');
    var recB = document.querySelector('.voice-recorder[data-recorder="back"]');
    if (recF) App.audio.clear(recF);
    if (recB) App.audio.clear(recB);
    var tsrE = getEl('twoSidedRow'); if (tsrE) tsrE.style.display = 'none'; /* الصف حُذف من الواجهة سابقاً — حراسة ضد null */
    getEl('cancelEditCardBtn').style.display = '';
    var lbl = getEl('saveCardBtn').querySelector('span');
    if (lbl) lbl.textContent = App.t('saveChanges');
    S.clearManualDraft(); /* المهمة 13: وضع التعديل يلغي مسودة الإضافة كي لا تُستعاد فوق بيانات البطاقة */
    var detE = getEl('addDetails'); if (detE && card.example) detE.open = true;
    /* الصورة الحالية (إن وجدت) — تظهر في المعاينة ويمكن إزالتها أو استبدالها */
    S.resetImageUI();
    if (card.imagePath) {
      S.imagePathToSrc(card.imagePath).then(function (src) { if (src) S.showImagePreview(src); });
    }
    S.updatePreview();
    setTimeout(function () { getEl('frontInput').focus(); }, 160);
  }
 S.enterEditMode = enterEditMode;


  function exitEditMode() {
    App.state.editingCardId = null;
    getEl('frontInput').value = ''; getEl('backInput').value = ''; getEl('tagsInput').value = '';
    if (getEl('exampleInput')) getEl('exampleInput').value = '';
    if (getEl('exampleTranslationInput')) getEl('exampleTranslationInput').value = '';
    S.clearManualDraft(); /* المهمة 13 */
    var tsrX = getEl('twoSidedRow'); if (tsrX) tsrX.style.display = ''; /* حراسة ضد null */
    getEl('cancelEditCardBtn').style.display = 'none';
    var lbl = getEl('saveCardBtn').querySelector('span');
    if (lbl) lbl.textContent = App.t('saveCard');
    var recF = document.querySelector('.voice-recorder[data-recorder="front"]');
    var recB = document.querySelector('.voice-recorder[data-recorder="back"]');
    if (recF) App.audio.clear(recF);
    if (recB) App.audio.clear(recB);
    S.resetImageUI();
    S.updatePreview();
  }
 S.exitEditMode = exitEditMode;


  function openEditCard(id) {
    var c = null;
    App.state.cards.forEach(function (x) { if (x.id === id) c = x; });
    if (!c) return;
    S.enterEditMode(c);
  }
 S.openEditCard = openEditCard;
function updateStoriesToggleUi() {
    var btn = getEl('sidebarToggleBtn');
    if (!btn) return;
    var narrow = window.matchMedia('(max-width: 1100px)').matches;
    var title = App.t('toggleSidebar');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  }
 S.updateStoriesToggleUi = updateStoriesToggleUi;


  function init() {
    /* المهمة 08 + ربط الواجهة: أزرار النقل (COLPKG/APKG/نصي) في الأقسام والإعدادات */
    S.bindTransferButtons();
    /* المهمة 09: مصفوفة الصيغ المدعومة فعلياً */
    S.renderFormatMatrix();
    /* زر ☰ في عرض القصص: تبديل الأيقونة/العنوان عند تغيير حجم النافذة
       + إغلاق قائمة آخر القصص المنسدلة إن انتقلت للعرض العريض (فيه اللوحة اليسرى) */
    window.addEventListener('resize', U.debounce(function () {
      S.updateStoriesToggleUi();
      var m = getEl('recentStoriesMenu');
      if (m && !window.matchMedia('(max-width: 1100px)').matches && m.style.display !== 'none') {
        m.style.display = 'none';
      }
    }, 120));

    /* رابط Google AI Studio + زر تحميل التطبيق: في Tauri يفتحان بالمتصفح الخارجي */
    ['aiStudioLink', 'downloadAppBtn'].forEach(function (id) {
      var el = getEl(id);
      if (el) {
        el.addEventListener('click', function (e) {
          try {
            var T = window.__TAURI__;
            var opener = T && (T.opener || T.shell);
            if (opener && (opener.openUrl || opener.open)) {
              e.preventDefault();
              var url = el.getAttribute('href');
              if (opener.openUrl) opener.openUrl(url); else opener.open(url);
            }
          } catch (err) { /* المتصفح: سلوك الرابط الطبيعي */ }
        });
      }
    });

    getEl('sideDownload')?.addEventListener('click',async ()=>{
      const url='https://7amzalam.github.io/flashki/';
      if(navigator.share){
        try{await navigator.share({title:'Flashki',text:App.t('shareFlashkiMessage'),url});return;}
        catch(error){if(error.name==='AbortError')return;}
      }
      try{
        await navigator.clipboard.writeText(url);
        U.toast(App.t('shareFlashkiCopied'),'success');
      }catch(_){
        const field=document.createElement('textarea');
        field.value=url;
        field.style.cssText='position:fixed;inset:0 auto auto 0;opacity:0';
        field.readOnly=true;
        document.body.append(field);
        field.select();
        let copied=false;
        try{copied=document.execCommand('copy');}catch(_){}
        field.remove();
        getEl('sideDownload').focus();
        if(copied)U.toast(App.t('shareFlashkiCopied'),'success');
        else{
          const link=document.createElement('a');
          link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.click();
        }
      }
    });

    /* سحب وإفلات الصور في منطقة رفع الصور */
    var uploadZone = getEl('cardUploadZone');
    if (uploadZone) {
      ['dragenter', 'dragover'].forEach(function (evt) {
        uploadZone.addEventListener(evt, function (e) {
          e.preventDefault(); e.stopPropagation();
          uploadZone.classList.add('drag-over');
        });
      });
      ['dragleave', 'drop'].forEach(function (evt) {
        uploadZone.addEventListener(evt, function (e) {
          e.preventDefault(); e.stopPropagation();
          uploadZone.classList.remove('drag-over');
        });
      });
      uploadZone.addEventListener('drop', function (e) {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          S.pickCardImage(e.dataTransfer.files[0]);
        }
      });
    }
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      /* close modal on overlay click */
      if (t.classList && t.classList.contains('modal-overlay')) { t.classList.remove('show'); return; }

      /* 1) session opener — دخول مباشر للجلسة (بدون نافذة إعداد)
         ⚠️ استثناء الأزرار ذات data-action (مثل زر تعديل القسم داخل بطاقة القسم) */
      var opener = t.closest('[data-open-session]');
      if (opener?.disabled) return;
      if (opener && !t.closest('[data-action]')) {
        e.preventDefault();
        /* (+32) بدء الجلسة من داخل نافذة (اختيار قسم تحت الملف الأم) يغلق النافذة أولاً */
        var ovOpener = opener.closest('.modal-overlay');
        if (ovOpener) ovOpener.classList.remove('show');
        /* (+24) جلسة بميزانية زمنية اختيارية — زر «جلسة بميزانية» في الأقسام يفعّلها */
        var budgetMin24 = App.state.budgetSessionOn ? (parseInt(App.state.settings.sessionBudgetMin, 10) || 20) : 0;
        App.study.start(opener.getAttribute('data-deck') || 'all', { budgetMin: budgetMin24, source: opener.dataset.source || 'all', ids: opener.dataset.ids ? JSON.parse(opener.dataset.ids) : null });
        return;
      }

      /* (+32) بطاقة الملف الأم (فيها أقسام): فتح نافذة اختيار طريقة التعلم —
         كل الأقسام عشوائياً أم قسماً قسماً — بدل بدء الجلسة مباشرة */
      var groupOpener = t.closest('[data-open-group]');
      if (groupOpener && !t.closest('[data-action]')) {
        e.preventDefault();
        S.openDeckGroupModal(groupOpener.getAttribute('data-deck'));
        return;
      }
      if (t.closest('#deckGroupLearnAll')) {
        e.preventDefault();
        var ovAll = getEl('deckGroupModal'); if (ovAll) ovAll.classList.remove('show');
        var gid = S._groupDeckId;
        S._groupDeckId = null;
        if (gid) {
          var budgetG = App.state.budgetSessionOn ? (parseInt(App.state.settings.sessionBudgetMin, 10) || 20) : 0;
          App.study.start(gid, { budgetMin: budgetG });
        }
        return;
      }
      if (t.closest('#deckGroupPickSection')) {
        e.preventDefault();
        var secEl = getEl('deckGroupSections');
        if (secEl) secEl.style.display = (secEl.style.display === 'none') ? '' : 'none';
        return;
      }

      var closer = t.closest('[data-close-modal]');
      if (closer) { var ov = closer.closest('.modal-overlay'); if (ov) ov.classList.remove('show'); if (ov && ov.id === 'aiResultModal') S.aiEditIdx = -1; return; }

      /* تعديل الملف الشخصي — النقر على الاسم في الشريط الجانبي يفتح نافذة التعديل */
      var prof = t.closest('.profile,#sideProfile');
      if (prof) { e.preventDefault(); S.openProfileModal(); return; }
      if (t.closest('#profileSaveBtn')) { e.preventDefault(); S.confirmProfileSave(); return; }

      /* 4) study controls */
      if (t.closest('#exitStudy')) { e.preventDefault(); App.study.exit(); return; }
      /* المهمة 16: أزرار لوحة «اكتب أحياناً» — تعالج داخل اللوحة ولا تُمرَّر للبطاقة */
      var dpanelClick = t.closest('#dictationPanel');
      if (dpanelClick) {
        var sD16 = App.state.session;
        var d16 = sD16 && sD16.dictation;
        if (!d16) return;
        var keyBtn = t.closest('.dict-key');
        if (keyBtn) {
          var ch16 = keyBtn.getAttribute('data-ch') || '';
          var inp16 = getEl('dictInput');
          if (inp16 && !inp16.disabled) {
            var st16 = inp16.selectionStart || inp16.value.length;
            var en16 = inp16.selectionEnd || st16;
            inp16.value = inp16.value.slice(0, st16) + ch16 + inp16.value.slice(en16);
            var pos16 = st16 + ch16.length;
            try { inp16.setSelectionRange(pos16, pos16); } catch (e16a) {}
            inp16.focus();
          }
          return;
        }
        if (t.closest('#dictSubmit')) { e.preventDefault(); App.handlers.dictationSubmit(); return; }
        if (t.closest('#dictHint')) { e.preventDefault(); App.handlers.dictationHint(); return; }
        if (t.closest('#dictReveal')) { e.preventDefault(); App.handlers.dictationReveal(); return; }
        if (t.closest('#dictSkip')) { e.preventDefault(); App.handlers.dictationSkip(); return; }
        if (t.closest('#dictNext')) { e.preventDefault(); App.study._finishDictation(); return; }
        if (t.closest('#dictAudioBtn')) {
          e.preventDefault();
          d16.promptMode = (d16.promptMode === 'audio') ? 'meaning' : 'audio';
          App.render.renderDictation();
          if (d16.promptMode === 'audio') App.dictation.playPromptAudio(d16);
          return;
        }
        if (t.closest('#dictSelfYes')) { e.preventDefault(); App.handlers.dictationSelf(true); return; }
        if (t.closest('#dictSelfNo')) { e.preventDefault(); App.handlers.dictationSelf(false); return; }
        return; /* أي نقرة أخرى داخل اللوحة لا تقلب بطاقة ولا تقيّم */
      }
      var rateBtn = t.closest('.rate-btn, .srs-btn');
      if (rateBtn) { e.preventDefault(); App.study.rate(rateBtn.getAttribute('data-rate')); return; }
      if (t.closest('#flipBtn') || (t.closest('#flashCard') && !t.closest('.fx-audio-btn') && !t.closest('.fx-example-audio') && !t.closest('.fx-extr-toggle'))) {
        /* النقر على البطاقة (أو زر القلب) يقلب في الاتجاهين دائماً (أمامي ← خلفي ← أمامي...)
           (+15) أزرار الصوت وتبديل ترجمة المثال مستثناة — الضغطة لا تقلب البطاقة */
        App.study.flip();
        return;
      }
      if (t.closest('#audioBadge')) {
        e.preventDefault(); e.stopPropagation();
        var s = App.state.session;
        if (s && s.queue[s.idx]) {
          var card = s.queue[s.idx];
          var blob = card.audioBack || card.audioFront;
          if (blob) App.audio.playSource(blob);
        }
        return;
      }

      /* (+17) معاينة أثر التحويل على الأسبوع — قراءة فقط بلا أي كتابة */
      if (t.closest('#fsrsImpactBtn')) {
        e.preventDefault();
        var impOut = getEl('fsrsImpactOut');
        if (impOut) {
          if (!App.fsrs.available()) {
            impOut.textContent = App.t('fsrsUnavailable');
          } else {
            var imp = App.fsrs.weekImpact();
            var lang = (App.state.profile && App.state.profile.uiLang) || App.state.settings.lang || 'ar';
            var dayLabel = function (ms) {
              try { return new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms)); }
              catch (e2) { var dd = new Date(ms); return dd.getDate() + '/' + (dd.getMonth() + 1); }
            };
            var rows = imp.days.map(function (d) {
              return '<tr><td>' + U.esc(dayLabel(d.start)) + '</td><td>' + d.sm2 + '</td><td>' + d.fsrs + '</td></tr>';
            }).join('');
            impOut.innerHTML = '<table class="fsrs-impact"><thead><tr><th>' + U.esc(App.t('fsrsImpactDay')) + '</th><th>' +
              U.esc(App.t('algoSm2')) + '</th><th>FSRS</th></tr></thead><tbody>' + rows + '</tbody></table>' +
              '<div class="fsrs-impact-sum">' + U.esc(App.tf('fsrsImpactSummary', {
                sm2: imp.totals.sm2, fsrs: imp.totals.fsrs, uncertain: imp.uncertain, logs: imp.withLogs
              })) + '</div>';
          }
          impOut.style.display = '';
        }
        return;
      }

      /* (+25) التجارب المحلية الاختيارية — أزرار لوحة وضع الظل (قراءة + kv التجارب حصراً) */
      if (t.closest('#expRunBtn')) {
        e.preventDefault();
        S.expRunShadow(false);
        return;
      }
      if (t.closest('#expSyntheticBtn')) {
        e.preventDefault();
        S.expRunShadow(true);
        return;
      }
      if (t.closest('#expCloseBtn')) {
        e.preventDefault();
        S.expBuildClose();
        return;
      }
      if (t.closest('#expStoryBtn')) {
        e.preventDefault();
        S.expBuildStory();
        return;
      }

      /* 5) TTS — النطق بالكشف التلقائي للغة */
      var ttsMini = t.closest('.tts-mini');
      if (ttsMini) {
        e.preventDefault();
        var whichTts = ttsMini.getAttribute('data-tts');
        if (whichTts === 'Question') App.tts.speak(getEl('frontInput').value, 'front');
        else if (whichTts === 'Example') App.tts.speak(getEl('exampleInput') ? getEl('exampleInput').value : '', 'front');
        else App.tts.speak(getEl('backInput').value, 'back');
        return;
      }
      var ttsBtn = t.closest('[data-tts]');
      if (ttsBtn) { e.preventDefault(); App.tts.speak(ttsBtn.getAttribute('data-tts'), ttsBtn.getAttribute('data-tts-side') || 'front'); return; }
      if (t.closest('#ttsBtn')) {
        /* (+15) زر الوجه الأمامي ينطق ما هو معروض فقط: الكلمة في الفهم، ومعنى الأم
           في الاتجاه الإنتاجي — لا يكشف الحل بصوت في الإنتاج */
        e.preventDefault();
        var ss = App.state.session;
        if (ss && ss.queue[ss.idx]) {
          var cur = ss.queue[ss.idx];
          const reverse = ss.dir === 'reverse';
          const targetOnPrompt = (cur.direction !== 'n2t') !== !!cur.displaySwapped;
          App.study.playWordAudio(cur, reverse, targetOnPrompt !== reverse ? 'front' : 'back');
        }
        return;
      }
      /* الاستماع إلى الكلمة على ظهر البطاقة */
      if (t.closest('#backWordAudioBtn')) {
        e.preventDefault();
        var sw = App.state.session;
        const termCard = sw?.queue[sw.idx];
        if (termCard) App.study.playWordAudio(termCard, (termCard.direction === 'n2t') !== !!termCard.displaySwapped);
        return;
      }
      /* (+15) إظهار/إخفاء ترجمة المثال */
      if (t.closest('#exTrToggle')) {
        e.preventDefault();
        var trE = getEl('exampleTranslation'), tb = t.closest('#exTrToggle');
        if (trE && tb) {
          var showTr = trE.style.display === 'none';
          trE.style.display = showTr ? '' : 'none';
          tb.textContent = App.t(showTr ? 'hideTranslation' : 'showTranslation');
        }
        return;
      }
      /* نطق جملة المثال على الوجه الخلفي */
      if (t.closest('#exampleAudioBtn')) {
        e.preventDefault();
        var sx = App.state.session;
        if (sx && sx.queue[sx.idx] && sx.queue[sx.idx].example) {
          App.study.playExampleAudio(sx.queue[sx.idx]);
        }
        return;
      }
      /* زر الترجمة */
      if (t.closest('#translateBtn')) { e.preventDefault(); S.doTranslate(); return; }

      /* رفع صورة البطاقة + إزالتها */
      if (t.closest('#cardUploadZone') || t.closest('#imageUploadBtn')) {
        e.preventDefault();
        var inp = getEl('imageFileInput');
        if (inp) inp.click();
        return;
      }
      if (t.closest('#cardImageRemove')) {
        e.preventDefault();
        var hadImage = false;
        if (App.state.editingCardId) {
          App.state.cards.forEach(function (x) { if (x.id === App.state.editingCardId && x.imagePath) hadImage = true; });
        }
        S.resetImageUI();
        S.imageRemoved = hadImage; /* في التعديل: إزالة فعلية تُحفظ؛ في الإضافة: تصفير فقط */
        return;
      }

      if (t.closest('#sidebarToggleBtn')) {
        e.preventDefault();
        var narrowScreen = window.matchMedia('(max-width:768px)').matches;
        var appShell = getEl('app');
        if (narrowScreen) appShell.classList.toggle('show-reader-nav');
        else App.state.storiesSidebarHidden = appShell.classList.toggle('sidebar-hidden');
        return;
      }
      if (t.closest('#rxShelf')) { App.polish?.shelf(); return; }
      if (t.closest('#storyHistory')) {
        var menu = getEl('recentStoriesMenu');
        App.render.renderRecentStories();
        menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
        return;
      }
      /* فحص التحديثات + تثبيتها */
      if (t.closest('#checkUpdateBtn')) { e.preventDefault(); S.checkAppUpdate(); return; }
      if (t.closest('#installUpdateBtn')) { e.preventDefault(); S.startUpdate(); return; }

      /* حجم الخط +/- */
      if (t.closest('#fontSizeMinus')) { e.preventDefault(); S.nudgeFontSize(-2); return; }
      if (t.closest('#fontSizePlus')) { e.preventDefault(); S.nudgeFontSize(2); return; }

      /* وضع AI: بطاقات / قصة */
      var aiModeOpt = t.closest('.ai-mode-opt');
      if (aiModeOpt) { e.preventDefault(); S.setAiMode(aiModeOpt.getAttribute('data-ai-mode')); return; }
      if (t.closest('#storyTtsBtn') || t.closest('#storiesTtsBtn')) { e.preventDefault(); S.toggleStoryAudio(); return; }
      if (t.closest('#storyToCardsBtn') || t.closest('#storiesExtractAllCardsBtn')) { e.preventDefault(); S.storyToCards(); return; }
      if (t.closest('#storyFontInc') || t.closest('#storiesFontInc')) { e.preventDefault(); S.changeStoryFontSize(10); return; }
      if (t.closest('#storyFontDec') || t.closest('#storiesFontDec')) { e.preventDefault(); S.changeStoryFontSize(-10); return; }
      if (t.closest('#storiesToggleInterlinearBtn')) {
        e.preventDefault();
        S.setTransMode(S.transMode() === 'below' ? (S.readerCfg().lastTap || 'word') : 'below');
        return;
      }
      /* (+19ب) أدوات القارئ: زر واحد (الترس) يجمع الإعدادات — القراءة دائماً MD */
      if (t.closest('#readerGearBtn')) { e.preventDefault(); S.panelToggle('readerPanel'); return; }
      if (t.closest('#readerCommentsBtn')) { e.preventDefault(); S.panelToggle('readerCommentsPanel'); return; }
      if (t.closest('#readerWidthDec')) { e.preventDefault(); S.stepReaderWidth(-1); return; }
      if (t.closest('#readerWidthInc')) { e.preventDefault(); S.stepReaderWidth(1); return; }
      if (t.closest('#readerImportBtn,#creatorImportBtn')) { e.preventDefault(); getEl('readerPanel').style.display='none'; var rf = getEl('readerImportFile'); if (rf) rf.click(); return; }
      if (t.closest('#readerExportBtn')) { e.preventDefault(); getEl('readerPanel').style.display='none'; S.exportStoryFile('md'); return; }
      /* (+20) العبارات المحددة بـ Markdown والجمل وأدوات القارئ الجديدة */
      var _ph = t.closest('.story-phrase');
      if (_ph) { e.preventDefault(); S.openPhrasePopover(_ph); return; }
      var _ss = t.closest('.story-sentence');
      if (_ss && !_ss.closest('.story-phrase')) {
        if (S.toggleClickNative(parseInt(_ss.getAttribute('data-si'), 10) || 0, _ss)) { e.preventDefault(); return; }
      }
      if (t.closest('#savePhraseCardBtn')) { e.preventDefault(); S.savePhraseCard(); return; }
      if (t.closest('#addPhraseExampleBtn')) { e.preventDefault(); S.addPhraseExampleToCard(); return; }
      if (t.closest('#phraseAiBtn')) { e.preventDefault(); S.phraseAiTranslate(); return; }
      if (t.closest('#phraseSpeakBtn')) { e.preventDefault(); if (S.currentSelectedSentence) App.tts.speak(S.stripMdTokens(S.currentSelectedWord || S.currentSelectedSentence), 'front'); return; }
      if (t.closest('#sequentialTtsBtn')) { e.preventDefault(); S.playSequentialStory(); return; }
      if (t.closest('#translateMissingBtn')) { e.preventDefault(); S.translateMissingSentences(); return; }
      /* (+21) أسئلة الفهم وإعادة السرد — القسم القابل للطي وأزرار الأسئلة */
      if (t.closest('#storyQuestionsToggle')) { e.preventDefault(); S.storyQuestionsToggle(); return; }
      /* (+24) اللوحة التكيفية — الطي والفتح يحسب التعرّض عند أول عرض للقائمة */
      if (t.closest('#adaptiveToggle')) { e.preventDefault(); S.adaptiveTogglePanel(); return; }
      if (t.closest('#storyQuestionsCreateBtn')) { e.preventDefault(); S.storyQuestionsCreate(false); return; }
      if (t.closest('#storyQuestionsRetryBtn')) { e.preventDefault(); S.storyQuestionsCreate(false); return; }
      if (t.closest('#storyQuestionsRenewBtn')) { e.preventDefault(); S.storyQuestionsCreate(true); return; }
      if (t.closest('#storyQuestionsShowStoryBtn')) { e.preventDefault(); S.storyQuestionsHideStory(false); return; }
      var _sqBtn = t.closest('[data-sq-action]');
      if (_sqBtn) {
        e.preventDefault();
        var _sqItem = _sqBtn.closest('.story-q');
        var _sqQid = _sqItem ? _sqItem.getAttribute('data-qid') : '';
        var _sqAct = _sqBtn.getAttribute('data-sq-action');
        if (_sqAct === 'reveal') S.storyQuestionsReveal(_sqQid);
        else if (_sqAct === 'skip') S.storyQuestionsSkip(_sqQid);
        else if (_sqAct === 'oral') S.storyQuestionsOral(_sqQid);
        else if (_sqAct === 'native') S.storyQuestionsToggleNative(_sqQid);
        else if (_sqAct === 'understood') S.storyQuestionsUnderstood(_sqQid, true);
        else if (_sqAct === 'notunderstood') S.storyQuestionsUnderstood(_sqQid, false);
        else if (_sqAct === 'hide-story') S.storyQuestionsHideStory(!S.sqUi.hideText); /* التبديل: إخفاء/أظهر حسب الحالة */
        return;
      }
      var _cmt = t.closest('.creator-mode-tab');
      if (_cmt) {
        e.preventDefault();
        document.querySelectorAll('.creator-mode-tab').forEach(function (x) { x.classList.remove('active'); });
        _cmt.classList.add('active');
        if(App.storyWork)App.storyWork.mode(_cmt.dataset.mode);
        var ta2 = getEl('storiesPromptInput');
        if (ta2) ta2.setAttribute('data-i18n-placeholder', _cmt.getAttribute('data-mode') === 'paste' ? 'pastePh' : 'storiesPromptPh');
        return;
      }
      if (t.closest('#readerCommentAddBtn')) { e.preventDefault(); S.addReaderComment(); return; }
      var _cmDel = t.closest('.reader-comment-del');
      if (_cmDel) { e.preventDefault(); S.deleteReaderComment(parseInt(_cmDel.getAttribute('data-cm-idx'), 10) || 0); return; }
      var _chip = t.closest('.reader-chip');
      if (_chip && _chip.closest('#readerPanel')) {
        e.preventDefault();
        if (_chip.getAttribute('data-theme')) S.readerSet('theme', _chip.getAttribute('data-theme'));
        else if (_chip.getAttribute('data-font')) S.readerSet('font', _chip.getAttribute('data-font'));
        else if (_chip.getAttribute('data-width')) S.readerSet('width', _chip.getAttribute('data-width'));
        return;
      }
      if (t.closest('#storiesEditStoryBtn')) { e.preventDefault(); S.enterStoryEditMode(); return; }
      if (t.closest('#storiesEditSaveBtn')) { e.preventDefault(); S.saveStoryEdit(); return; }
      if (t.closest('#storiesEditCancelBtn')) {
        e.preventDefault();
        S.exitStoryEditMode();
        App.render.renderStoriesView();
        return;
      }
      if (t.closest('#viewStoriesNewBtn') || t.closest('#storiesEmptyNewBtn') || t.closest('#storiesSwitchToNewBtn') || t.closest('#storiesBottomNewBtn')) {
        e.preventDefault();
        S.openStoryCreator();
        return;
      }
      if (t.closest('#storiesDoGenerateBtn')) {
        e.preventDefault();
        S.generateStoriesViewAi();
        return;
      }
      if (t.closest('#deckCardsAddBtn')) {
        e.preventDefault();
        S.addEmptyDeckCard();
        return;
      }
      if (t.closest('#createWordCardBtn')) { e.preventDefault(); S.convertWordToCard(); return; }
      if (t.closest('#storyPopSpeakBtn')) { e.preventDefault(); if (S.currentSelectedWord) App.tts.speak(S.currentSelectedWord, 'front'); return; }
      if (t.closest('#closeStoryPopBtn')) { e.preventDefault(); S.hideStoryWordPopover(); return; }
      /* المهمة 12: تشغيل الجملة من تسجيل القصة المجمّع عند الضغط — بلا اتصال جديد.
         فحص الكلمة أولاً: كلمة داخل جملة interlinear تفتح نافذتها ولا تُشغّل الجملة */
      var storyWordEl = t.closest('.story-word');
      if (storyWordEl) { e.preventDefault(); e.stopPropagation(); S.openStoryWordPopover(storyWordEl); return; }
      var sentEl = t.closest('.story-sentence-target');
      if (sentEl) {
        e.preventDefault();
        var stNow = App.state.lastStory;
        var refNow = (stNow && stNow.id) || 'last';
        var txNow = sentEl.getAttribute('data-stext') || sentEl.textContent || '';
        if (App.speech && App.speech.playStorySentence) {
          App.speech.playStorySentence(refNow, { tx: App.speech.tokenize(txNow).join(' ') }).then(function (played) {
            if (!played) App.tts.speak(txNow.trim(), 'front');
          });
        } else {
          App.tts.speak(txNow.trim(), 'front');
        }
        return;
      }
      if (!t.closest('#storyWordPopover') && !t.closest('.story-word')) {
        S.hideStoryWordPopover();
      }
      /* إغلاق قائمة آخر القصص عند الضغط خارجها */
      if (!t.closest('#recentStoriesMenu') && !t.closest('#sidebarToggleBtn')) {
        var rsm = getEl('recentStoriesMenu');
        if (rsm && rsm.style.display !== 'none') rsm.style.display = 'none';
      }
      /* (+19ب) إغلاق لوحتي القارئ عند الضغط خارجهما */
      if (!t.closest('#readerPanel') && !t.closest('#readerCommentsPanel') && !t.closest('#readerGearBtn') && !t.closest('#readerCommentsBtn')) {
        var rp = getEl('readerPanel');
        if (rp && rp.style.display !== 'none') rp.style.display = 'none';
        var rc = getEl('readerCommentsPanel');
        if (rc && rc.style.display !== 'none') rc.style.display = 'none';
      }

      /* 6) add tabs */
      var addTab = t.closest('.add-tab');
      if (addTab) {
        addTab.parentElement.querySelectorAll('.add-tab').forEach(function (x) { x.classList.remove('active'); });
        addTab.classList.add('active');
        var tabName = addTab.getAttribute('data-tab');
        document.querySelectorAll('.add-panel').forEach(function (p) {
          p.style.display = (p.getAttribute('data-panel') === tabName) ? '' : 'none';
        });
        return;
      }

      /* 7) AI options — عدد البطاقات (5/10/تلقائي) + المفاتيح */
      var aiCountOpt = t.closest('.ai-count-opt');
      if (aiCountOpt) {
        document.querySelectorAll('.ai-count-opt').forEach(function (o) { o.classList.remove('on'); });
        aiCountOpt.classList.add('on');
        var cv = aiCountOpt.getAttribute('data-count');
        App.state.aiOptions.count = (cv === 'auto') ? 'auto' : parseInt(cv, 10) || 5;
        App.state.settings.aiCount = App.state.aiOptions.count;
        S.persistSettings();
        return;
      }
      var aiOpt = t.closest('.ai-option');
      if (aiOpt) {
        aiOpt.classList.toggle('on');
        var opt = aiOpt.getAttribute('data-opt') || '';
        App.state.aiOptions[opt] = aiOpt.classList.contains('on');
        return;
      }

      /* 8) السمات الثلاث: أبيض عاجي / رملي / أسود ليلي — من الشريط العلوي أو الإعدادات */
      var themeBtn = t.closest('[data-set-theme]');
      if (themeBtn) {
        S.setTheme(themeBtn.getAttribute('data-set-theme'));
        return;
      }
      var toggle = t.closest('.toggle');
      if (toggle) {
        var id = toggle.id;
        if (id === 'autoTtsToggle' || id === 'animationsToggle' || id === 'autoTwoSidedToggle' || id === 'translateToggle' || id === 'ttsPrecacheToggle' || id === 'adaptiveModeToggle' || id === 'expModeToggle') {
          toggle.classList.toggle('on');
          var key = id === 'autoTtsToggle' ? 'autoTts' : (id === 'animationsToggle' ? 'animations' : (id === 'translateToggle' ? 'translationAutoEnabled' : (id === 'ttsPrecacheToggle' ? 'ttsPrecache' : (id === 'expModeToggle' ? 'expMode' : (id === 'adaptiveModeToggle' ? 'adaptiveMode' : 'autoTwoSided')))));
          App.state.settings[key] = toggle.classList.contains('on');
          if (key === 'animations') S.applyTheme();
          if (key === 'translationAutoEnabled') App.render.updateTranslateBtnVisibility();
          if (key === 'adaptiveMode') {
            /* (+24) تفعيل الوضع التكيفي يظهر/يخفي اللوحة في القصص فوراً */
            S.adaptiveUi.data = null; S.adaptiveUi.loading = false;
            if (App.render.renderStoriesView) App.render.renderStoriesView();
          }
          if (key === 'expMode') {
            /* (+25) تفعيل وضع الظل يظهر/يخفي كتلة التجارب فوراً */
            S.expSyncPanel();
          }
          if (key === 'ttsPrecache') {
            if (App.precache) {
              if (App.state.settings.ttsPrecache === false) App.precache.reset();
              else App.precache.scanAndQueue(); /* أُعيد تشغيله — امسح ما ينقص فوراً */
            }
          }
          S.persistSettings();
          return;
        }
        /* إشعارات المراجعة: تعطيل/تفعيل منبهات النظام عبر الطبقة الأصلية */
        if (id === 'notificationsToggle') {
          toggle.classList.toggle('on');
          var wantOn = toggle.classList.contains('on');
          var applyNotif = function () {
            if (App.setNotificationsEnabled) App.setNotificationsEnabled(wantOn);
            else if (App.store && App.store.saveSettings) { App.state.settings.notifications = wantOn; App.store.saveSettings(App.state.settings); }
          };
          if (wantOn && App.androidPerms && App.androidPerms.notif) {
            App.androidPerms.notif().then(applyNotif);
          } else applyNotif();
          return;
        }
      }

      /* 9) voice recorders */
      var recBtn = t.closest('[data-rec]');
      if (recBtn) { e.preventDefault(); var rec = recBtn.closest('.voice-recorder'); if (rec) App.audio.toggle(rec); return; }
      var recAction = t.closest('.rec-action');
      if (recAction) {
        e.preventDefault();
        var rc = recAction.closest('.voice-recorder');
        if (rc) {
          if (recAction.classList.contains('del')) {
            App.audio.clear(rc);
            rc.classList.add('del-clicked');
          } else App.audio.play(rc);
        }
        return;
      }

      /* 10) action attributes */
      var act = t.closest('[data-action]');
      if (act) {
        var action = act.getAttribute('data-action');
        if (action === 'open-story-creator') {
          e.preventDefault();
          if (App.state.lastView !== 'stories') App.switchView('stories');
          S.openStoryCreator();
          return;
        }
        if (action === 'open-recent-story') {
          e.preventDefault(); e.stopPropagation();
          S.openRecentStory(act.getAttribute('data-id'));
          return;
        }
        if (action === 'remove-recent-story') {
          e.preventDefault(); e.stopPropagation();
          S.removeRecentStory(act.getAttribute('data-id'));
          return;
        }
        if (action === 'manage-deck-cards') {
          e.preventDefault(); e.stopPropagation();
          S.openDeckCardsModal(act.getAttribute('data-id'));
          return;
        }
        /* (+32) طيّ/توسيع قائمة أقسام الملف الأم داخل بطاقته */
        if (action === 'toggle-kids') {
          e.preventDefault(); e.stopPropagation();
          if (App.render && App.render.toggleDeckKids) App.render.toggleDeckKids(act.getAttribute('data-id'));
          return;
        }
        if (action === 'edit-inline-card') {
          e.preventDefault(); e.stopPropagation();
          S.enterInlineCardEdit(act.getAttribute('data-id'));
          return;
        }
        if (action === 'save-inline-card') {
          e.preventDefault(); e.stopPropagation();
          S.saveInlineCard(act.getAttribute('data-id'));
          return;
        }
        if (action === 'cancel-inline-card') {
          e.preventDefault(); e.stopPropagation();
          var s = (getEl('deckCardsSearchInput') || {}).value || '';
          App.render.renderDeckCardsList(App.state.managingDeckId, s);
          return;
        }
        if (action === 'del-deck-card') {
          e.preventDefault(); e.stopPropagation();
          S.deleteDeckCard(act.getAttribute('data-id'));
          return;
        }
        if (action === 'new-deck') { e.preventDefault(); S.openCreateDeck(act.dataset.parent); return; }
        if (action === 'add-here') {
          e.preventDefault();
          if(App.state.editingCardId){U.toast('أكمل تعديل البطاقة أولًا','info');return;}
          const id=act.dataset.id;
          App.switchView('add');
          document.querySelector('.add-tab[data-tab="manual"]').click();
          getEl('deckSelect').value=id;S.updatePreview();
          App.state.lessonDestination=id;
          getEl('frontInput').focus();return;
        }
        if (action === 'edit-deck' || action === 'deck-menu') { e.preventDefault(); S.openEditDeck(act.getAttribute('data-id')); return; }
        if (action === 'edit-card') { e.preventDefault(); S.openEditCard(act.getAttribute('data-id')); return; }
        if (action === 'toggle-trash') {
          e.preventDefault();
          App.state.showTrash = !App.state.showTrash;
          if (App.state.showTrash) {
            App.store.loadTrash().then(function (r) {
              App.state.trashDecks = r[0]; App.state.trashCards = r[1];
              App.render.renderBrowse();
            });
          } else App.render.renderBrowse();
          return;
        }
        if (action === 'restore-card') {
          e.preventDefault();
          App.store.restoreCard(act.getAttribute('data-id')).then(function () {
            return App.store.loadTrash();
          }).then(function (r) {
            App.state.trashDecks = r[0]; App.state.trashCards = r[1];
            return App.store.getCards();
          }).then(function (cards) {
            App.state.cards = cards;
            U.toast(App.t('restoredOk'), 'success');
            App.render.renderAll();
          });
          return;
        }
        if (action === 'purge-card') {
          e.preventDefault();
          if (!confirm(App.t('confirmPurge'))) return;
          App.store.purgeCard(act.getAttribute('data-id')).then(function () {
            return App.store.loadTrash();
          }).then(function (r) {
            App.state.trashDecks = r[0]; App.state.trashCards = r[1];
            App.state.reviews = App.state.reviews.filter(function (x) { return x.cardId !== act.getAttribute('data-id'); });
            U.toast(App.t('purgedOk'), 'success');
            App.render.renderBrowse();
          });
          return;
        }
        if (action === 'restore-deck') {
          e.preventDefault();
          App.store.restoreDeck(act.getAttribute('data-id')).then(function () {
            return Promise.all([App.store.loadTrash(), App.store.getDecks(), App.store.getCards(),App.store.getMeanings()]);
          }).then(function (r) {
            App.state.trashDecks = r[0][0]; App.state.trashCards = r[0][1];
            App.state.decks = r[1]; App.state.cards = r[2]; App.state.meanings = r[3];
            U.toast(App.t('restoredOk'), 'success');
            App.render.renderAll();
          }).catch(err=>U.toast(err.message,'error',8000));
          return;
        }
        if (action === 'purge-deck') {
          e.preventDefault();
          const target=App.state.trashDecks.find(d=>d.id===act.getAttribute('data-id'));
          if (!target || !confirm((App.state.lang==='ar'?'حذف نهائي للقسم وفروعه وكل بطاقاته وسجلها، بما فيها المحذوفة سابقًا؟ ':'Permanently remove this tree, all its cards, including previously deleted cards, and their reviews? ')+target.name)) return;
          App.store.purgeDeck(act.getAttribute('data-id')).then(function () {
            return App.store.loadTrash();
          }).then(function (r) {
            App.state.trashDecks = r[0]; App.state.trashCards = r[1];
            U.toast(App.t('purgedOk'), 'success');
            App.render.renderBrowse();
          }).catch(err=>U.toast(err.message,'error',8000));
          return;
        }
        if (action === 'del-card') {
          e.preventDefault();
          var id2 = act.getAttribute('data-id');
          if (confirm(App.t('confirmDeleteCard'))) {
            App.store.deleteCard(id2).then(function () {
              App.state.cards = App.state.cards.filter(function (x) { return x.id !== id2; });
              U.toast(App.t('cardTrashed'), 'success');
              App.render.renderAll();
            });
          }
          return;
        }
        if (action === 'filter-browse') {
          App.state.browseFilter = act.getAttribute('data-val');
          App.state.browsePage = 0;
          App.render.renderBrowse();
          return;
        }
        /* (+31) رقائق تصنيف المصدر: في التصفح وفي تبويب الأقسام */
        if (action === 'filter-src') {
          App.state.browseSrcFilter = act.getAttribute('data-val');
          App.state.browsePage = 0;
          App.render.renderBrowse();
          return;
        }
        if (action === 'filter-dsrc') {
          App.state.deckSrcFilter = act.getAttribute('data-val');
          App.render.renderDecks();
          return;
        }
        if (action === 'filter-search') {
          App.state.searchFilter = act.getAttribute('data-val');
          App.render.renderSearch();
          return;
        }
      }

      /* 11) color + emoji swatches (generic — any container) */
      var sw = t.closest('.color-swatch');
      if (sw) {
        sw.parentElement.querySelectorAll('.color-swatch').forEach(function (x) { x.classList.remove('selected'); });
        sw.classList.add('selected');
        return;
      }
      var em = t.closest('.emoji-opt');
      if (em) {
        em.parentElement.querySelectorAll('.emoji-opt').forEach(function (x) { x.classList.remove('selected'); });
        em.classList.add('selected');
        return;
      }

      /* 12) create deck / save card / others */
      if (t.closest('#createDeckConfirm')) { S.confirmCreateDeck(); return; }
      if (t.closest('#saveDeckBtn')) { S.confirmSaveDeck(); return; }
      if (t.closest('#deleteDeckBtn')) { S.confirmDeleteDeck(); return; }
      if (t.closest('#trashToggle')) { e.preventDefault(); App.state.showTrash = !App.state.showTrash; if (App.state.showTrash) { App.store.loadTrash().then(function (r) { App.state.trashDecks = r[0]; App.state.trashCards = r[1]; App.render.renderBrowse(); }); } else App.render.renderBrowse(); return; }
      /* ═══ المهمة 05: الاستيراد والتصدير النصي داخل البطاقات ═══ */
      if (t.closest('#importOpenBtn')) { e.preventDefault(); S.openImportModal(); return; }
      if (t.closest('#exportOpenBtn')) { e.preventDefault(); S.openExportModal(); return; }
      if (t.closest('#importPreviewBtn')) { e.preventDefault(); S.doImportPreview(); return; }
      if (t.closest('#importCommitBtn')) { e.preventDefault(); S.doImportCommit(); return; }
      if (t.closest('#importUndoBtn')) { e.preventDefault(); S.doImportUndo(); return; }
      if (t.closest('#importCancelBtn')) { e.preventDefault(); S.importCancel(); return; }
      if (t.closest('#importCancelPreviewBtn')) { e.preventDefault(); S.doImportCancelPreview(); return; }
      if (t.closest('#importSaveSettingsBtn')) { e.preventDefault(); S.saveImportSettings(); return; }
      if (t.closest('#exportDoBtn')) { e.preventDefault(); S.doExport(); return; }
      if (t.closest('#exportCancelBtn')) { e.preventDefault(); closeModal('exportModal'); return; }
      /* ═══ المهمة 06: استيراد حزمة Anki (.apkg) ═══ */
      if (t.closest('#apkgOpenBtn')) { e.preventDefault(); S.openApkgModal(); return; }
      if (t.closest('#apkgInspectBtn')) { e.preventDefault(); S.doApkgInspect(); return; }
      if (t.closest('#apkgCommitBtn')) { e.preventDefault(); S.doApkgCommit(); return; }
      if (t.closest('#apkgUndoBtn')) { e.preventDefault(); S.doApkgUndo(); return; }
      if (t.closest('#apkgCancelBtn')) { e.preventDefault(); S.apkgCancel(); return; }
      /* ═══ المهمة 07: تصدير حزمة Anki ═══ */
      if (t.closest('#apkgExportOpenBtn')) { e.preventDefault(); S.openApkgExportModal(); return; }
      if (t.closest('#apkgExpPreviewBtn')) { e.preventDefault(); S.doApkgExpPreview(); return; }
      if (t.closest('#apkgExpDownloadBtn')) { e.preventDefault(); S.doApkgExpDownload(); return; }
      if (t.closest('#apkgExpCancelBtn')) { e.preventDefault(); S.apkgExpCancel(); return; }
      /* ═══ المهمة 08: نقل المجموعة الكاملة COLPKG في الاتجاهين ═══ */
      if (t.closest('#colpkgOpenBtn')) { e.preventDefault(); S.openColpkgModal(); return; }
      if (t.closest('#colpkgInspectBtn')) { e.preventDefault(); S.doColpkgInspect(); return; }
      if (t.closest('#colpkgCommitBtn')) { e.preventDefault(); S.doColpkgCommit(); return; }
      if (t.closest('#colpkgUndoBtn')) { e.preventDefault(); S.doColpkgUndo(); return; }
      if (t.closest('#colpkgImportsListBtn')) { e.preventDefault(); S.showColpkgImportsList(); return; }
      if (t.closest('#colpkgCancelBtn')) { e.preventDefault(); S.colpkgCancel(); return; }
      if (t.closest('#colpkgExportOpenBtn')) { e.preventDefault(); S.openColpkgExportModal(); return; }
      if (t.closest('#colpkgExpPreviewBtn')) { e.preventDefault(); S.doColpkgExpPreview(); return; }
      if (t.closest('#colpkgExpDownloadBtn')) { e.preventDefault(); S.doColpkgExpDownload(); return; }
      if (t.closest('#colpkgExpCancelBtn')) { e.preventDefault(); S.colpkgExpCancel(); return; }
      if (t.closest('#cancelEditCardBtn')) { e.preventDefault(); S.exitEditMode(); return; }
      if (t.closest('#saveCardBtn')) { e.preventDefault(); S.saveManualCard(); return; }
      if (t.closest('#saveContinueBtn')) { e.preventDefault(); S.saveManualCard(); return; } /* المهمة 13: حفظ ومتابعة */
      /* المهمة 13: أزرار المعاينة الحقيقية — قلب/نطق/وجه صريح (النطق عند الضغط فقط، لا تلقائياً) */
      if (t.closest('#pvFlipBtn')) { e.preventDefault(); S.flipPreview(); return; }
      if (t.closest('#pvSpeakBtn')) { e.preventDefault(); App.tts.speak(getEl('frontInput').value, 'front'); return; }
      var pvSide = t.closest('.pv-side');
      if (pvSide) { e.preventDefault(); S.pvShowFace(pvSide.getAttribute('data-pv')); return; }
      if (t.closest('#deckInlineAdd')) { e.preventDefault(); S.openCreateDeck(); return; } /* المهمة 13: إنشاء قسم داخل النموذج */
      if (t.closest('#dupExampleBtn')) { e.preventDefault(); S.dupAddExample(); return; }
      if (t.closest('#dupMeaningBtn')) { e.preventDefault(); S.dupNewMeaning(); return; }
      if (t.closest('#generateBtn')) { e.preventDefault(); if (App.state.aiMode === 'story') S.generateStoryAi(); else S.generateAi(); return; }
      if (t.closest('#aiCancelBtn')) { e.preventDefault(); S.onAiCancelClick(); return; } /* المهمة 11: إلغاء الطلب الجاري */
      if (t.closest('#aiRetryBtn')) { e.preventDefault(); S.onAiRetryClick(); return; } /* إعادة المحاولة — المسودة باقية */
      /* ═══ نتائج AI — جدول المسودات (المهمة 14): حذف صف وإعادة صف فاشل ═══ */
      var aiRowRetry = t.closest('[data-ai-retry-row]');
      if (aiRowRetry) {
        e.preventDefault(); e.stopPropagation();
        S.retryFailedRows(parseInt(aiRowRetry.getAttribute('data-ai-retry-row'), 10));
        return;
      }
      var aiRowDel = t.closest('[data-ai-row-del]');
      if (aiRowDel) {
        e.preventDefault(); e.stopPropagation();
        S.deleteAiResult(parseInt(aiRowDel.getAttribute('data-ai-row-del'), 10));
        return;
      }
      if (t.closest('#aiRetryFailedBtn')) { e.preventDefault(); S.retryFailedRows(); return; } /* المهمة 14: إعادة الفاشل وحده */
      if (t.closest('#aiUndoBatchBtn')) { e.preventDefault(); S.undoAiBatch(); return; } /* المهمة 14: التراجع عن الدفعة دون مساس بما كان موجوداً */
      if (t.closest('#saveAiCardsBtn')) { S.saveAiCards(); return; }
      if (t.closest('#renameDeckBtn')) { e.preventDefault(); S.openRenameDeck(); return; }
      if (t.closest('#renameDeckSaveBtn')) { e.preventDefault(); S.confirmRenameDeck(); return; }
      /* Onboarding */
      if (t.closest('#obNextBtn')) { e.preventDefault(); S.obNext(); return; }
      if (t.closest('#obBackBtn')) { e.preventDefault(); if (S.obStep > 1) { S.obStep--; S.paintObStep(); } return; }
      var obCefr = t.closest('.ob-cefr-btn');
      if (obCefr) {
        S.obData.cefrLevel = obCefr.getAttribute('data-cefr');
        U.qsa('.ob-cefr-btn').forEach(function (b2) { b2.classList.remove('selected'); });
        obCefr.classList.add('selected');
        return;
      }
      /* اختيار لغة الواجهة في Onboarding — تطبيق فوري حي على كامل التطبيق */
      var obUi = t.closest('.ob-ui-btn');
      if (obUi) {
        var code = obUi.getAttribute('data-uilang');
        if (code) {
          S.obData.uiLang = code;
          if (App.state.lang !== code) {
            App.i18n.applyLang(code); /* يخزّن localStorage أيضاً */
            S.fillObLangSelects();      /* أسماء اللغات باللغة الجديدة */
          }
          S.paintObStep();              /* العنوان والشبكة تُعاد باللغة الجديدة */
        }
        return;
      }
      if (t.closest('#saveKeyBtn')) {
        S.saveKeyWithValidation();
        return;
      }
      /* المهمة 10: مفاتيح وضع الاختيار (تلقائي/يدوي) */
      var aimOpt = t.closest('.aim-opt[data-aim-mode]');
      if (aimOpt) {
        e.preventDefault();
        S.setModelMode(aimOpt.getAttribute('data-aim-mode'));
        return;
      }
      /* المهمة 10: تحديث قائمة النماذج يدوياً */
      if (t.closest('#aiRefreshModelsBtn')) {
        e.preventDefault();
        S.refreshModelsList(t.closest('#aiRefreshModelsBtn'));
        return;
      }
      /* المهمة 10: الاختبار الصغير المصرَّح به — نقرتان مع تحذير التكلفة
         (الأسعار غير معلومة من الواجهة البرمجية لذا لا طلب إلا بموافقة صريحة) */
      var probeBtn = t.closest('.aim-probe-btn[data-ai-probe]');
      if (probeBtn) {
        e.preventDefault();
        S.onProbeClick(probeBtn);
        return;
      }
      /* زر إظهار/إخفاء مفتاح API — تبديل نوع الحقل مع تغيير الأيقونة والعنوان */
      if (t.closest('#apiKeyEyeBtn')) {
        e.preventDefault();
        var keyInput = getEl('apiKeyInput');
        var eyeBtn = getEl('apiKeyEyeBtn');
        if (keyInput && eyeBtn) {
          var reveal = keyInput.type === 'password';
          keyInput.type = reveal ? 'text' : 'password';
          eyeBtn.classList.toggle('revealed', reveal);
          var eyeTitle = reveal ? App.t('keyHide') : App.t('keyShow');
          eyeBtn.title = eyeTitle;
          eyeBtn.setAttribute('aria-label', eyeTitle);
        }
        return;
      }
      if (t.closest('#deleteKeyBtn')) {
        var delBtn = getEl('deleteKeyBtn');
        if (delBtn && !delBtn.disabled) showModal('deleteKeyModal');
        return;
      }
      if (t.closest('#deleteKeyConfirm')) {
        /* حذف نهائي: من الإعدادات + من الذاكرة + من الحقل + تصفير حالة التحقق.
           المهمة 10: السجل (القائمة والأدلة والبصمة) يُمسح بالكامل — كان مرتبطاً بمفتاح محذوف */
        App.state.settings.apiKey = '';
        App.state.settings.keyStatus = 'unchecked';
        if (App.aiModels && App.aiModels.clearAll) App.aiModels.clearAll();
        getEl('apiKeyInput').value = '';
        S.persistSettings().then(function () {
          closeModal('deleteKeyModal');
          App.render.renderSettings();
          U.toast(App.t('keyDeleted'), 'success');
        });
        return;
      }
      if (t.closest('#exportBtn')) { S.exportLibraryJson(); return; }
      if (t.closest('#importBtn')) { e.preventDefault(); getEl('importFile').click(); return; }
      if (t.closest('#wipeBtn')) { S.doWipe(); return; }
      /* المهمة 03: تراجع واحد عن آخر تقييم + إنهاء الجلسة من شاشة الانتظار */
      if (t.closest('[data-action="undo-rate"]')) { App.study.undo(); return; }
      if (t.closest('[data-action="session-finish"]')) { App.study.finish(); return; }
      /* (+24) زر جلسة بميزانية زمنية — تبديل الوضع قبل بدء الجلسة من أي قسم */
      if (t.closest('#budgetChip')) {
        App.state.budgetSessionOn = !App.state.budgetSessionOn;
        t.closest('#budgetChip').classList.toggle('on', !!App.state.budgetSessionOn);
        U.toast(App.t(App.state.budgetSessionOn ? 'budgetChipOn' : 'budgetChipOff'), 'info');
        return;
      }

      /* 13) chart tabs */
      var chartTab = t.closest('.chart-tab');
      if (chartTab && chartTab.getAttribute('data-range')) {
        chartTab.parentElement.querySelectorAll('.chart-tab').forEach(function (c2) { c2.classList.remove('active'); });
        chartTab.classList.add('active');
        App.state.chartRange = parseInt(chartTab.getAttribute('data-range'), 10) || 30;
        App.render.renderStats(true);
        return;
      }

      /* 14) generic navigation (LAST) */
      /* (+18) أزرار وضع التركيز */
      if (t.closest('#focusToggleBtn')) { e.preventDefault(); App.setFocus(); return; }
      if (t.closest('#focusExitBtn')) { e.preventDefault(); App.setFocus(false); return; }
      var navBtn = t.closest('button[data-view]');
      if (navBtn && !navBtn.hasAttribute('data-open-session') && !navBtn.closest('.deck-card') && !navBtn.closest('.picker-card')) {
        e.preventDefault();
        var targetView = navBtn.getAttribute('data-view');
        S.switchView(targetView);
        /* فتح البحث من أيقونة المكبر → تركّز الحقل فوراً جاهزاً للكتابة */
        if (targetView === 'search' && navBtn.id === 'searchToggleBtn') {
          setTimeout(function () {
            var si = getEl('searchInput');
            if (si) { si.focus(); si.select(); }
          }, 60);
        }
        return;
      }
    });

    /* change events */
    /* (+19) ربط نطاقات لوحة القراءة ومستمع ملف الاستيراد */
    (function bindReaderInputs() {
      var font = getEl('readerTypeface'); if(font) font.onchange=function(){S.readerSet('font',font.value);};
      var zr = document.getElementById('readerZoomRange');
      if (zr) zr.addEventListener('input', function () { S.readerSet('zoom', parseInt(zr.value, 10) || 100); });
      var sr = document.getElementById('readerSpacingRange');
      if (sr) sr.addEventListener('input', function () { S.readerSet('spacing', parseInt(sr.value, 10) || 160); });
      var fi = document.getElementById('readerImportFile');
      if (fi) fi.addEventListener('change', function () { if (fi.files && fi.files[0]) S.importStoryFile(fi.files[0]); fi.value = ''; });
    })();

    document.addEventListener('change', function (e) {
      var el = e.target;
      if (!el) return;
      /* المهمة 14: مربع اختيار صف في جدول المسودات */
      if (el.getAttribute && el.getAttribute('data-ai-check') != null) {
        var ri = parseInt(el.getAttribute('data-ai-check'), 10);
        var rr = (App.state.aiResults || [])[ri];
        if (rr && !rr.error) { rr.checked = !!el.checked; S.renderAiResults(); }
        return;
      }
      if (el.id === 'langSelect') {
        App.state.settings.lang = el.value;
        if (App.state.profile) { App.state.profile.uiLang = el.value; App.store.saveProfile(App.state.profile); }
        S.persistSettings();
        App.i18n.applyLang(el.value);
        App.render.renderAll();
      } else if (el.id === 'deckSelect') {
        if(App.state.lessonDestination)App.state.lessonDestination=el.value;
        if (el.value === '__new__') {
          S.openCreateDeck();
        }
        S.saveManualDraft(); S.updatePreview(); /* المهمة 13: القسم الأخير + اسم القسم في المعاينة */
      } else if (el.id === 'aiDeckSelect') {
        S.syncAiDeckTitle();
      } else if (el.id === 'aiTypeSelect') { /* المهمة 14: اختيار نوع الإدخال يدوياً (يغلب الاكتشاف) */
        App.state.aiInputType = el.value;
        App.state.settings.aiInputType = el.value;
        S.persistSettings();
        S.updateAiCount();
      } else if (el.id === 'aiSelAll') { /* المهمة 14: تحديد الكل — الفاشل مستثنى دوماً */
        var on = !!el.checked;
        (App.state.aiResults || []).forEach(function (r) { if (!r.error) r.checked = on; });
        S.renderAiResults();
      } else if (el.id === 'modelSelect') {
        App.state.settings.model = el.value;
        S.persistSettings();
        U.toast(App.t('settingsSaved'), 'success');
      } else if (el.id === 'ttsEngineSelect') {
        App.state.settings.ttsEngine = el.value;
        S.persistSettings();
        S.updateTtsDiagnostics();
        U.toast(App.t('settingsSaved'), 'success');
      } else if (el.id === 'aiTargetLangSelect') {
        if (!App.state.profile) App.state.profile = {};
        App.state.profile.targetLang = el.value;
        App.store.saveProfile(App.state.profile);
        App.render.renderSettings();
        App.render.updateLangLabels();
        U.toast(App.t('settingsSaved'), 'success');
      } else if (el.id === 'nativeLangSelect' || el.id === 'targetLangSelect') {
        if (!App.state.profile) return;
        App.state.profile[el.id === 'nativeLangSelect' ? 'nativeLang' : 'targetLang'] = el.value;
        App.store.saveProfile(App.state.profile);
        App.render.renderSettings();
        App.render.updateLangLabels();
        U.toast(App.t('settingsSaved'), 'success');
      } else if (el.id === 'cefrSelect') {
        var lv = el.value;
        App.state.settings.cefrLevel = lv;
        if (App.state.profile) { App.state.profile.cefrLevel = lv; App.store.saveProfile(App.state.profile); }
        S.persistSettings();
        U.toast(App.t('cefrWarn'), '');
      } else if (el.id === 'voiceTargetSelect' || el.id === 'voiceNativeSelect') {
        if (!App.state.profile) return;
        var key = 'tts_voice_' + (el.id === 'voiceTargetSelect' ? App.state.profile.targetLang : App.state.profile.nativeLang);
        App.state.settings[key] = el.value;
        S.persistSettings();
      } else if (el.id === 'ttsVoice') {
        App.state.settings.ttsVoiceURI = el.value;
        S.persistSettings();
      } else if (['studyHour','learnAhead','mixNew','notificationSound'].includes(el.id)) {
        if(!el.reportValidity() || (el.type==='number'&&!el.value))return App.studyOptions.settings();
        const value=el.type==='checkbox'?el.checked:Number(el.value);
        App.state.settings[el.id]=value;
        S.persistSettings().then(async()=>{
          if(el.id==='studyHour')App.state.newIntro=await App.store.getNewIntro();
          if(el.id==='notificationSound'&&value)App.studyOptions.chime('test');
          App.syncReminders?.(true);
          App.studyOptions.refresh();
        }).catch(()=>U.toast(App.t('saveFailed'),'error'));
      } else if (el.id === 'balanceDaily') {
        App.state.settings.balanceDaily = el.checked;
        S.persistSettings();
      } else if (el.id === 'dailyNewInput') {
        App.state.settings.dailyNew = Math.max(0, parseInt(el.value, 10) || 0);
        S.persistSettings();
      } else if (el.id === 'sessionBudgetInput') {
        /* (+24) ميزانية الجلسة الزمنية بالدقائق: 1–240 — غير الصالحة تعود للافتراضي */
        var bmin = parseInt(el.value, 10);
        if (!(bmin >= 1)) bmin = 20;
        bmin = Math.min(240, bmin);
        el.value = bmin;
        App.state.settings.sessionBudgetMin = bmin;
        S.persistSettings();
        U.toast(App.t('budgetSavedToast') || 'ميزانية الجلسة محفوظة', 'success');
      } else if (el.id === 'maxIntervalDaysInput') {
        /* المهمة 03: سقف قابل للضبط للفواصل الجديدة — قيمة غير صالحة تعود للافتراضي */
        var mi = parseInt(el.value, 10);
        if (!(mi > 0)) mi = App.srs.DEFAULT_MAX_INTERVAL_DAYS;
        mi = Math.min(mi, App.srs.DEFAULT_MAX_INTERVAL_DAYS);
        el.value = mi;
        App.state.settings.maxIntervalDays = mi;
        S.persistSettings();
        U.toast(App.t('maxIntervalSaved') || 'سقف الفواصل محفوظ — يطبَّق على التقييمات الجديدة دون إعادة جدولة', 'success');
      } else if (el.id === 'ratingOrderSelect') {
        /* (+15) ترتيب أزرار التقييم: classic يحفظ الاختصارات القديمة، anki مثل Anki */
        App.state.settings.ratingOrder = (el.value === 'anki') ? 'anki' : 'classic';
        S.persistSettings();
        if (App.render.applyRatingOrder) App.render.applyRatingOrder();
        if (App.state.lastView === 'study' && App.render.renderStudyCard) App.render.renderStudyCard();
      } else if (el.id === 'dictationPctSelect') {
        /* المهمة 16: نسبة «اكتب أحياناً» — 0 (إيقاف) أو 10/20/30 حصراً؛ غير المعلوم يعود للتجريبي 20 */
        var dp16 = parseInt(el.value, 10);
        if ([0, 10, 20, 30].indexOf(dp16) < 0) dp16 = 20;
        App.state.settings.dictationPct = dp16;
        S.persistSettings();
        U.toast(App.t('settingsSaved'), 'success');
      } else if (el.id === 'algoSelect') {
        /* (+17، مُحدّث في 27) اختيار محرك الجدولة: fsrs الافتراضي للملفات الجديدة وsm2 متاح بالاختيار —
           التبديل فوري ولا يمس أعمدة SM-2 (حالة FSRS تُشتق من السجل)، والعودة تحفظ الأحداث */
        var algo = (el.value === 'fsrs' && App.fsrs.available()) ? 'fsrs' : 'sm2';
        if (el.value === 'fsrs' && !App.fsrs.available()) {
          U.toast(App.t('fsrsUnavailable'), 'error');
        }
        App.state.settings.algo = algo;
        App.fsrs.invalidateAll();
        S.persistSettings();
        var showFsrs = algo === 'fsrs';
        ['fsrsRetentionRow', 'fsrsStepsRow', 'fsrsImpactRow'].forEach(function (idx2) {
          var elx = getEl(idx2);
          if (elx) elx.style.display = showFsrs ? '' : 'none';
        });
        U.toast(App.t(algo === 'fsrs' ? 'algoFsrsOn' : 'algoSm2On'), 'success');
        if (App.state.lastView === 'study' && App.render.renderStudyCard) App.render.renderStudyCard();
      } else if (el.id === 'fsrsRetention') {
        /* (+17) هدف الاحتفاظ: 0.70–0.99 — قيمة غير صالحة تعود للافتراضي */
        var ret = parseFloat(el.value);
        if (!(ret >= 0.7 && ret <= 0.99)) ret = 0.9;
        el.value = ret;
        App.state.settings.fsrsRetention = ret;
        App.fsrs.invalidateAll();
        S.persistSettings();
        U.toast(App.t('fsrsRetentionSaved'), 'success');
      } else if (el.id === 'fsrsLearningSteps' || el.id === 'fsrsRelearningSteps') {
        /* (+17) خطوات التعلم/إعادة التعلم — تُقيَّم وتُحفظ، غير الصالحة تعود للافتراضي */
        var parsed = App.fsrs.parseSteps(el.value, null);
        if (!parsed) {
          el.value = el.id === 'fsrsLearningSteps' ? '1m,10m' : '10m';
          U.toast(App.t('fsrsStepsInvalid'), 'error');
          return;
        }
        App.state.settings[el.id === 'fsrsLearningSteps' ? 'fsrsLearningSteps' : 'fsrsRelearningSteps'] = parsed.join(',');
        App.fsrs.invalidateAll();
        S.persistSettings();
        U.toast(App.t('fsrsStepsSaved'), 'success');
      } else if (el.id === 'fontSizeSelect') {
        /* legacy — استُبدل بالـ stepper؛ يبقى تجاهلاً آمناً */
      } else if (el.id === 'imageFileInput' && el.files && el.files[0]) {
        S.pickCardImage(el.files[0]);
        el.value = '';
      } else if (el.id === 'importFile' && el.files && el.files[0]) {
        S.doImport(el.files[0]);
        el.value = '';
      } else if (el.id === 'ttsRate' || el.id === 'ttsRateNative') {
        App.state.settings[el.id] = parseFloat(el.value) || 1;
        S.persistSettings();
      }
    });

    /* input events */
    document.addEventListener('input', function (e) {
      var el = e.target;
      if (!el) return;
      if (el.id === 'searchInput') { App.debouncedSearch(); }
      else if (el.id === 'deckCardsSearchInput') {
        if (App.state.managingDeckId && App.render.renderDeckCardsList) {
          App.render.renderDeckCardsList(App.state.managingDeckId, el.value);
        }
      }
      else if (el.id === 'aiText') { S.updateAiCount(); S.saveAiDraft(); } /* المهمة 13: مسودة تبويب الذكاء الاصطناعي — محلية فقط */
      else if (el.classList && el.classList.contains('ai-cell-input')) { S.updateAiDraftCell(el); } /* المهمة 14: تعديل مباشر في جدول المسودات — لا يُفقد عند وصول أي رد */
      else if (el.id === 'frontInput' || el.id === 'backInput') { S.updatePreview(); S.saveManualDraft(); if (el.id === 'backInput') el._editSeq = (el._editSeq || 0) + 1; } /* المهمة 11: عدّاد التعديل اليدوي — حرس الرد المتأخر · المهمة 13: مسودة الإدخال اليدوي */
      else if (el.id === 'exampleInput' || el.id === 'exampleTranslationInput' || el.id === 'tagsInput') { S.updatePreview(); S.saveManualDraft(); }
      else if (el.id === 'apiKeyInput') {
        /* زر حذف المفتاح يتبع حالة الحقل حياً */
        if (App.render.updateKeyButtons) App.render.updateKeyButtons();
      }
      else if (el.id === 'ttsRate' || el.id === 'ttsRateNative') {
        App.state.settings[el.id] = parseFloat(el.value) || 1;
      }
    });

    /* keyboard shortcuts in study mode */
    document.addEventListener('keydown', function (e) {
      /* المهمة 13: اختصار الحفظ والمتابعة — يعمل داخل حقول الإدخال اليدوي (قبل حارس الحقول) */
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'Enter' || e.code === 'Enter') && App.state.lastView === 'add') {
        var mp = document.querySelector('.add-panel[data-panel="manual"]');
        if (mp && mp.style.display !== 'none') { e.preventDefault(); S.saveManualCard(); return; }
      }
      if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return;
      /* (+18) وضع التركيز بلوحة المفاتيح — بعد حارس الحقول كي لا تُلتقط الكتابة:
       F للتبديل، Esc للخروج (خارج الدراسة — Esc في الدراسة يخرج من الجلسة أولاً كما اعتاد المستخدم) */
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); App.setFocus(); return; }
      if (e.key === 'Escape' && App.state.lastView !== 'study') {
        var appEl = getEl('app');
        if (appEl && appEl.classList.contains('focus-mode')) { App.setFocus(false); return; }
      }
      if (App.state.lastView === 'study') {
        /* المهمة 16: أثناء تمرين الكتابة تُعطَّل اختصارات القلب والتقييم والإكمال الكاشف —
           الكتابة تتم في حقلها حصراً (Enter داخل الحقل يقارن)، وEscape يخرج من الجلسة */
        var sDk = App.state.session;
        if (sDk && sDk.dictation && sDk.dictation.active) {
          if (e.key === 'Escape') { App.study.exit(); }
          return;
        }
        if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          App.study.flip(); /* Space يقلب في الاتجاهين */
          return;
        }
        if (e.key === 'Escape') { App.study.exit(); return; }
        if (['1', '2', '3', '4'].indexOf(e.key) !== -1) {
          var r = getEl('rateRow');
          if (r && r.classList.contains('show')) {
            e.preventDefault();
            /* (+15) المفاتيح 1–4 تتبع ترتيب الأزرار المعروض: الكلاسيكي يحفظ اختصارات
               المستخدم القديمة (1=سهل … 4=صعب جداً)، وترتيب Anki يجعل 1=نسيت … 4=سهل.
               الخريطة تُبنى مع ترتيب الأزرار في renderStudyCard (applyRatingOrder) */
            var km = (App.study && App.study.keyMap) || ['easy', 'good', 'hard', 'again'];
            App.study.rate(km[parseInt(e.key, 10) - 1]);
          }
        }
      } else if (App.state.lastView === 'search' && document.activeElement !== getEl('searchInput') && e.key === '/') {
        e.preventDefault();
        getEl('searchInput').focus();
      }
    });

    /* المهمة 13: استعادة المسودتين المستقلتين عند الإقلاع + تتبع حالة «التفاصيل» في مسودة الإدخال اليدوي */
    S.restoreManualDraft();
    S.restoreAiDraft();
    /* المهمة 16: Enter داخل حقل الكتابة يقارن مرة واحدة — بلا تمرير للأحداث العامة،
       وضغط مكتوم مكرر (e.repeat) لا يولّد مقارنة ثانية */
    var dictInp = getEl('dictInput');
    if (dictInp) dictInp.addEventListener('keydown', function (e) {
      if (e.repeat) return;
      if (e.key === 'Enter' || e.code === 'Enter') { e.preventDefault(); App.handlers.dictationSubmit(); }
    });
    var detEl = getEl('addDetails');
    if (detEl && detEl.addEventListener) detEl.addEventListener('toggle', S.saveManualDraft);
    /* المهمة 14: استعادة اختيار نوع الإدخال المحفوظ (تلقائي افتراضياً) + شريط الدفعة + العدّاد */
    App.state.aiInputType = (App.state.settings && App.state.settings.aiInputType) || 'auto';
    var typeSel = getEl('aiTypeSelect');
    if (typeSel) typeSel.value = App.state.aiInputType;
    S.updateBatchStrip();
    S.updateAiCount();
    S.updatePreview();
  }
 S.init = init;


  /* تشخيص نطق الهاتف: صف يظهر على أندرويد فقط — يعرض جاهزية المحرك،
     عدد الأصوات، واللغات المغطاة فعلياً كي يعرف المستخدم ما سيعمل أوفلاين */
  function updateTtsDiagnostics() {
    var row = getEl('ttsDiagRow');
    var txt = getEl('ttsDiagText');
    if (!row || !txt) return;
    var isAndroidShell = !!(window.FlashkiAndroid && typeof window.FlashkiAndroid.ttsSynthesize === 'function');
    if (!isAndroidShell) { row.style.display = 'none'; return; }
    row.style.display = '';
    txt.textContent = '…';
    var tries = 0;
    (function probe() {
      var info = App.tts && App.tts.nativeInfo ? App.tts.nativeInfo() : null;
      if (!info || info.ready === null) {
        if (tries++ < 10) { setTimeout(probe, 900); return; }
        txt.textContent = App.t('ttsDiagUnknown');
        return;
      }
      if (!info.ready) { txt.textContent = App.t('ttsDiagNoEngine'); return; }
      var langs = (info.langs || []);
      txt.textContent = App.t('ttsDiagOk')
        .replace('{voices}', String(info.voices || 0))
        .replace('{langs}', langs.length ? langs.join(' · ') : '—');
      App.tts.loadVoices(); /* تحديث الكشف إن كان المحرك جهز بعد الفحص الأول */
    })();
  }
 S.updateTtsDiagnostics = updateTtsDiagnostics;
function dictShowFeedback(html) {
    var fb = getEl('dictFeedback');
    fb.innerHTML = html;
    fb.style.display = html ? '' : 'none';
  }
 S.dictShowFeedback = dictShowFeedback;

  function dictSelfPanel(show, qText) {
    var selfEl = getEl('dictSelf');
    if (!selfEl) return;
    selfEl.style.display = show ? '' : 'none';
    if (show) {
      var q = getEl('dictSelfQ');
      if (q) q.textContent = qText || App.t('dictSelfQ');
    }
  }
 S.dictSelfPanel = dictSelfPanel;

  function dictationSubmit() {
    var s = App.state.session;
    var d = s && s.dictation;
    if (!d || d.done) return;
    var inp = getEl('dictInput');
    var typed = inp.value;
    if (!String(typed).trim()) { inp.focus(); return; }
    d.lastTyped = typed;
    var res = App.dictation.submit(d, typed);
    if (!res) return; /* Enter مزدوج أو بعد الكشف — لا مقارنة ثانية */
    var v = res.verdict;
    if (v.ok) {
      S.dictSelfPanel(false);
      S.dictShowFeedback('<div class="dict-ok">✓ ' + U.esc(App.t('dictMatch')) + (v.articleWaived ? ' <span class="dict-waive">(' + U.esc(App.t('dictWaived')) + ')</span>' : '') + '</div>');
      App.render.renderDictationDone(d);
      return;
    }
    if (res.selfReview) {
      /* غموض المرادف: مراجعة ذاتية — لا خطأ إملائياً تلقائياً (الملحق) */
      S.dictSelfPanel(true, App.t('dictSelfQ'));
      S.dictShowFeedback('');
      return;
    }
    /* خطأ: «كتبت/الصواب» + شرح نصي للحذف والزيادة والاستبدال (لا اعتماد على اللون) */
    S.dictShowFeedback(App.dictation.feedbackHtml(d, typed, v));
    inp.disabled = false;
    inp.focus();
    try { inp.select(); } catch (e0) {}
  }
 S.dictationSubmit = dictationSubmit;

  function dictationHint() {
    var s = App.state.session;
    var d = s && s.dictation;
    if (!d || d.done || d.revealed) return;
    var ch = App.dictation.hint(d);
    if (ch) {
      S.dictShowFeedback('<div class="dict-hint-line">💡 ' + U.esc(App.t('dictHintShown')) + ' <b dir="ltr">' + U.esc(ch) + '…</b></div>');
      getEl('dictInput').focus();
    }
  }
 S.dictationHint = dictationHint;

  function dictationReveal() {
    var s = App.state.session;
    var d = s && s.dictation;
    if (!d || d.done) return;
    App.dictation.reveal(d);
    S.dictSelfPanel(false);
    var typed = getEl('dictInput').value;
    var v = { patterns: (App.germanRules.analyzePair(d.targetRaw, typed, { requireArticle: d.requireArticle }).patterns || []) };
    S.dictShowFeedback(App.dictation.feedbackHtml(d, typed, v));
    App.render.renderDictationDone(d);
  }
 S.dictationReveal = dictationReveal;

  function dictationSkip() {
    /* تخطي بلا عقوبة: لا حدث مراجعة ولا تغيير مواعيد — ننتقل للبطاقة التالية */
    var s = App.state.session;
    if (!s || !s.dictation) return;
    App.study._finishDictation();
  }
 S.dictationSkip = dictationSkip;

  function dictationSelf(accepts) {
    var s = App.state.session;
    var d = s && s.dictation;
    if (!d) return;
    var r = App.dictation.selfReview(d, d.lastTyped || '', accepts);
    S.dictSelfPanel(false);
    if (r.accepted) {
      S.dictShowFeedback('<div class="dict-ok">✓ ' + U.esc(App.t('dictSelfAccepted')) + '</div>');
      App.render.renderDictationDone(d);
    } else {
      S.dictShowFeedback('<div class="dict-row"><span class="dict-k">' + U.esc(App.t('dictWrote')) + '</span><span class="dict-v" dir="auto">' + U.esc(d.lastTyped || '') + '</span></div>' +
        '<div class="dict-row"><span class="dict-k">' + U.esc(App.t('dictCorrect')) + '</span><span class="dict-v" dir="auto">' + U.esc(d.targetRaw) + '</span></div>' +
        '<ul class="dict-explain"><li>' + U.esc(App.t('dictSelfRejected')) + '</li></ul>');
      var inp = getEl('dictInput');
      inp.disabled = false;
      inp.focus();
    }
  }
 S.dictationSelf = dictationSelf;
  window.App._hLoaded = window.App._hLoaded || [];
  window.App._hLoaded.push('study');
})();
