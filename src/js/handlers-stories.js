/* Flashki — handlers-stories.js : القصص: التوليد والقاموس والعرض والتعديل والقارئ والمفردات وأسئلة الفهم والتشخيص والتجارب والتكيف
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

function generateStoryAi() {
    var text = getEl('aiText').value.trim();
    if (!text) { U.toast(App.t('aiNeedText'), 'error'); return; }
    if (!App.state.settings.apiKey) { U.toast(App.t('aiNoKey'), 'error'); S.switchView('settings'); return; }
    if (text.length > 10000) text = text.slice(0, 10000);
    var req = App.ai.beginRequest('story');
    if (!req) { U.toast(App.t('aiRequestActive'), 'warn', 3500); return; } /* النقر المزدوج لا يرسل دفعتين */
    var btn = getEl('generateBtn');
    btn.disabled = true;
    btn.style.opacity = '0.6';
    getEl('aiCost').textContent = App.t('storyGenerating');
    getEl('aiCost').classList.remove('ai-fail');
    S.setAiRunningUI(true);
    App.ai.generateStory(text, { request: req }).then(function (story) {
      if (!App.ai.isCurrentRequest(req)) return; /* رد متأخر بعد إلغاء */
      if (story && story.truncated) U.toast(App.t('aiStoryTruncated'), 'warn', 8000);
      App.state.lastStory = story;
      S.attachGeneratedQuestions(story,true);
      S.addToRecentStories(story);
      S.renderStoryResult(story);
      showModal('storyResultModal');
      if (App.precache) App.precache.enqueueStory(story); /* صوت القصة ثم كلماتها المهمة — في الخلفية فوراً */
      S.clearAiFailureUI();
    }).catch(function (e) {
      if (e && e.aiKind === 'cancelled') { U.toast(App.t('aiCancelled'), 'info', 5000); S.clearAiFailureUI(); return; }
      if (!App.ai.isCurrentRequest(req)) return;
      S.showAiFailure(e); /* المسودة باقية + السبب مفهوم + زر إعادة المحاولة */
    }).then(function () {
      App.ai.endRequest(req);
      var act = App.ai.activeRequest();
      if (!act || act.id === req.id) {
        btn.disabled = false;
        btn.style.opacity = '';
        if (!getEl('aiCost').classList.contains('ai-fail')) {
          getEl('aiCost').textContent = '';
          S.setAiRunningUI(false);
        }
      }
    });
  }
 S.generateStoryAi = generateStoryAi;


  var storyFontSizePct = 100;
 S.storyFontSizePct = storyFontSizePct;

  var isStoryPlaying = false;
 S.isStoryPlaying = isStoryPlaying;

  var currentSelectedWord = '';
 S.currentSelectedWord = currentSelectedWord;

  var currentSelectedSentence = '';
 S.currentSelectedSentence = currentSelectedSentence;

  var currentWordElement = null;
 S.currentWordElement = currentWordElement;


  function formatStoryWithWords(storyText, opts) {
    if (!storyText) return '';
    opts = opts || {};
    var paragraphs = String(storyText).split(/\n+/);
    var p = App.state.profile;
    var isTargetRtl = (p && (p.targetLang === 'ar' || p.targetLang === 'ur' || p.targetLang === 'fa'));
    var dir = isTargetRtl ? 'rtl' : 'ltr';
    /* المهمة 12: موضع الكلمة كما وردت في جملتها (data-si) — تُشغَّل من خريطة
       القصة المجمّعة بنطق الجملة نفسها لا صيغتها المعجمية. الترقيم يطابق
       App.speech.splitSentences (ترقيم عام عبر الفقرات) — التكرار في مواضع
       مختلفة يعتمد على هذا التطابق. */
    var siCounter = 0;
    function wrapWords(text, si) {
      return text.replace(/([\p{L}\p{N}_-]+)/gu, function (match) {
        var siAttr = (si != null) ? (' data-si="' + si + '"') : '';
        return '<span class="story-word" data-word="' + U.esc(match) + '"' + siAttr + '>' + U.esc(match) + '</span>';
      });
    }
    return paragraphs.map(function (item) {
      var clean = item.trim();
      if (!clean) return '';
      var html;
      if (opts.singleSi != null) {
        /* وضع الترجمة بالجمل (interlinear): كل استدعاء = جملة واحدة بموضعها المعروض */
        html = wrapWords(clean, opts.singleSi);
      } else if (opts.noSi) {
        /* عناصر interlinear: الترقيم يأتي من سجل القصة بالنص لا بالفهرس */
        html = wrapWords(clean, null);
      } else {
        html = clean.split(/(?<=[.!?؟…])\s+/).map(function (sn) {
          var st = sn.trim();
          if (!st) return '';
          return wrapWords(st, siCounter++);
        }).filter(Boolean).join(' ');
      }
      return '<p class="story-para" dir="' + dir + '">' + html + '</p>';
    }).join('');
  }
 S.formatStoryWithWords = formatStoryWithWords;


  function applyStoryFontSize() {
    var sz = (19 * S.storyFontSizePct / 100);
    var modalText = getEl('storyText');
    if (modalText) {
      modalText.style.fontSize = sz + 'px';
      modalText.style.lineHeight = (2.0 * Math.max(0.9, S.storyFontSizePct / 100));
    }
    document.querySelectorAll('.story-sentence-target').forEach(function (el) {
      el.style.fontSize = sz + 'px';
    });
    document.querySelectorAll('.story-sentence-native').forEach(function (el) {
      el.style.fontSize = (sz * 0.84) + 'px';
    });

    var valEl = getEl('storyFontVal');
    if (valEl) valEl.textContent = S.storyFontSizePct + '%';
    var valEl2 = getEl('storiesFontPercent');
    if (valEl2) valEl2.textContent = S.storyFontSizePct + '%';
  }
 S.applyStoryFontSize = applyStoryFontSize;


  function changeStoryFontSize(delta) {
    S.storyFontSizePct = Math.min(160, Math.max(80, S.storyFontSizePct + delta));
    S.readerSet('size',S.storyFontSizePct);
    S.applyStoryFontSize();
  }
 S.changeStoryFontSize = changeStoryFontSize;


  function updateStoryTtsBtnState(state) {
    var btns = [getEl('storyTtsBtn'), getEl('storiesTtsBtn')];
    var labels = [getEl('storyTtsBtnText'), getEl('storiesTtsBtnText')];
    btns.forEach(function (btn) {
      if (!btn) return;
      btn.classList.remove('loading', 'speaking');
      if (state === 'loading') btn.classList.add('loading');
      else if (state === 'speaking') btn.classList.add('speaking');
    });
    if (state === 'loading') {
      labels.forEach(function (l) { if (l) l.textContent = App.t('ttsLoading') || 'جاري التحميل...'; });
    } else if (state === 'speaking') {
      labels.forEach(function (l) { if (l) l.textContent = App.t('ttsStop') || 'إيقاف'; });
    } else {
      S.isStoryPlaying = false;
      labels.forEach(function (l) { if (l) l.textContent = App.t('listen') || 'استمع'; });
    }
  }
 S.updateStoryTtsBtnState = updateStoryTtsBtnState;


  function stopStoryAudio() {
    S.storySession++; /* يُبطل أي أحداث صوت قديمة قيد الطريق */
    S.isStoryPlaying = false;
    if (App.tts && App.tts.cancel) App.tts.cancel();
    S.updateStoryTtsBtnState('idle');
  }
 S.stopStoryAudio = stopStoryAudio;


  /* كاش صوت القصة الحالية: إعادة الاستماع فورية من الذاكرة بلا طلب Edge TTS جديد */
  var storyAudioCache = { text: '', blob: null };
 S.storyAudioCache = storyAudioCache;

  var storySession = 0;
 S.storySession = storySession;


  function toggleStoryAudio() {
    if(S.seqStory.playing) S.stopSequential();
    var st = App.state.lastStory;
    if (!st || !st.story) return;

    var fullText = S.stripMdTokens(String(st.story)).trim();
    if (!fullText) return;

    /* التبديل يعتمد على حالة القصة فقط — isSpeaking العام قد يعلق true في
       WebKitGTK (speechSynthesis.speaking) وكان يحجب إعادة الاستماع نهائياً.
       speak()/playAudioBlob() توقف أي صوت آخر تلقائياً قبل البدء */
    if (S.isStoryPlaying) { S.stopStoryAudio(); return; }

    S.storySession++;
    var mySession = S.storySession;
    S.isStoryPlaying = true;
    S.updateStoryTtsBtnState('loading');

    function onEv(ev) {
      if (mySession !== S.storySession) return; /* حدث من جلسة أُوقفت — تجاهل */
      if (ev === 'play') {
        S.updateStoryTtsBtnState('speaking');
      } else if (ev === 'end' || ev === 'error') {
        S.stopStoryAudio();
      }
    }

    /* إعادة استماع: نفس القصة نصياً → شغّل النسخة المخبأة مباشرة */
    if (S.storyAudioCache.blob && S.storyAudioCache.text === fullText) {
      App.tts.playAudioBlob(S.storyAudioCache.blob, onEv);
      return;
    }

    /* المهمة 12: التشغيل من التسجيل المجمّع للقصة (طلب نطق واحد مع خريطة
       التوقيت) إن وُجد — بلا أي اتصال جديد، ومنه تُشغَّل الجمل والكلمات أيضاً */
    var stRef = (st && st.id) || 'last';
    if (!st.audioEdited && App.speech && App.speech.playStoryFull) {
      App.speech.playStoryFull(stRef, onEv).then(function (played) {
        if (played) return;
        App.tts.speak(fullText, 'front', onEv, function (blob) {
          if (blob && mySession === S.storySession) S.storyAudioCache = { text: fullText, blob: blob };
        });
      });
      return;
    }

    App.tts.speak(fullText, 'front', onEv, function (blob) {
      if (blob && mySession === S.storySession) S.storyAudioCache = { text: fullText, blob: blob };
    });
  }
 S.toggleStoryAudio = toggleStoryAudio;


  function findBestSentencePair(vocabWord, pairs) {
    if (!pairs || !pairs.length || !vocabWord) return null;

    var clean = vocabWord.replace(/^(die|der|das|den|dem|des|ein|eine|einen|einem|einer|the|a|an|le|la|les|un|une|el|los|las)\s+/i, '').trim();
    var stems = new Set([clean]);
    var tokens = clean.split(/[\s\-_/]+/);
    tokens.forEach(function (tok) {
      if (!tok) return;
      stems.add(tok);
      if (tok.length >= 4) {
        stems.add(tok.slice(0, -1));
        stems.add(tok.slice(0, -2));
        stems.add(tok.slice(0, -3));
        var m = tok.match(/^(aus|auf|ab|an|bei|ein|mit|vor|zu|ent|ver|zer|be)(.+)$/i);
        if (m && m[2].length >= 3) {
          var root = m[2];
          stems.add(root);
          stems.add(root.slice(0, -1));
          stems.add(root.slice(0, -2));
          stems.add(m[1] + 'ge' + root.slice(0, -2));
        }
      }
    });

    var stemList = Array.from(stems).filter(function (s) { return s.length >= 3; });
    stemList.sort(function (a, b) { return b.length - a.length; });

    for (var j = 0; j < stemList.length; j++) {
      var stm = stemList[j].toLowerCase();
      for (var i = 0; i < pairs.length; i++) {
        var p = pairs[i];
        if (p && p.target && p.target.toLowerCase().indexOf(stm) >= 0) {
          return p;
        }
      }
    }

    return null;
  }
 S.findBestSentencePair = findBestSentencePair;


  function findSentenceForWord(storyText, word) {
    if (!storyText || !word) return '';
    var sentences = storyText.split(/(?<=[.!?])\s+/);
    for (var i = 0; i < sentences.length; i++) {
      if (sentences[i].indexOf(word) >= 0) return sentences[i].trim();
    }
    return '';
  }
 S.findSentenceForWord = findSentenceForWord;


  function hideStoryWordPopover() {
    var pop = getEl('storyWordPopover');
    if (pop) pop.style.display = 'none';
    S.currentWordElement = null;
  }
 S.hideStoryWordPopover = hideStoryWordPopover;


  /* ═════════ قاموس كلمات القصة المترجم مسبقاً (نقر = فوري بلا أي استدعاء AI) ═════════
     القصة تُولَّد بترجمة كل كلماتها في نفس الطلب (wordTranslations) — النقر يبحث هنا
     أولاً. الكلمة الناقصة فقط تُترجم بالذكاء الاصطناعي ثم تُخزَّن في القاموس فلا تُطلب مرة أخرى أبداً */
  function normStoryWord(w) {
    return String(w || '').toLowerCase().replace(/[^\p{L}\p{N}'’-]/gu, '');
  }
 S.normStoryWord = normStoryWord;

  function lookupWordTranslation(st, word) {
    if (!st || !st.wordTranslations || !word) return '';
    var w = S.normStoryWord(word);
    if (!w) return '';
    var dict = st.wordTranslations;
    if (dict[w]) return dict[w];
    /* صيغة الظهور قد تختلف عن مفتاح القاموس (لواحق تصريف شائعة) — اقتطاع حذر */
    var stems = [];
    ['es', 'en', 'er', 'n', 's', 'e'].forEach(function (suf) {
      if (w.length - suf.length >= 3 && w.slice(-suf.length) === suf) stems.push(w.slice(0, -suf.length));
    });
    for (var i = 0; i < stems.length; i++) if (dict[stems[i]]) return dict[stems[i]];
    return '';
  }
 S.lookupWordTranslation = lookupWordTranslation;

  function cacheWordTranslation(word, meaning) {
    var st = App.state.lastStory;
    if (!st || !word || !meaning) return;
    if (!st.wordTranslations) st.wordTranslations = {};
    var w = S.normStoryWord(word);
    if (w && !st.wordTranslations[w]) {
      st.wordTranslations[w] = String(meaning);
      try { localStorage.setItem('flashki_last_story', JSON.stringify(st)); } catch (err) {}
    }
  }
 S.cacheWordTranslation = cacheWordTranslation;


  function openStoryWordPopover(wordEl) {
    var word = (wordEl.getAttribute('data-word') || wordEl.textContent || '').trim();
    if (!word || word.length < 2) return;
    S.currentSelectedWord = word;
    S.currentWordElement = wordEl;
    var st = App.state.lastStory;
    S.currentSelectedSentence = st ? S.findSentenceForWord(st.story, word) : '';

    var pop = getEl('storyWordPopover');
    if (!pop) return;

    var exists = App.state.cards.some(function (c) {
      return (c.front || '').toLowerCase().indexOf(word.toLowerCase()) >= 0;
    });

    /* الترجمة الفورية: قاموس القصة المولّد مع الطلب أولاً، ثم مفردات القصة،
       وأخيراً فقط (كلمة ناقصة) استدعاء AI واحد يُخزَّن فلا يتكرر */
    var knownMeaning = S.lookupWordTranslation(st, word);
    if (!knownMeaning && st && st.vocabulary) {
      var match = st.vocabulary.filter(function (v) {
        var vw = (v.word || '').toLowerCase();
        var w = word.toLowerCase();
        return vw === w || w.indexOf(vw) >= 0 || vw.indexOf(w) >= 0;
      })[0];
      if (match) knownMeaning = match.meaning;
    }

    pop.innerHTML =
      '<div class="story-pop-head">' +
        '<span class="story-pop-word">' + U.esc(word) + '</span>' +
        '<span class="story-pop-head-actions">' +
          '<button type="button" class="story-pop-speak" id="storyPopSpeakBtn" title="' + (App.t('storyPopListen') || 'استمع إلى الكلمة') + '" aria-label="' + (App.t('storyPopListen') || 'استمع إلى الكلمة') + '">' +
            '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>' +
          '</button>' +
          '<button type="button" class="story-pop-close" id="closeStoryPopBtn">×</button>' +
        '</span>' +
      '</div>' +
      '<div id="storyPopBody">' +
        (knownMeaning
          ? '<div class="story-pop-meaning">' +
              '<span class="story-pop-meaning-label">💡 ' + (App.t('translationLbl') || 'الترجمة') + '</span>' +
              '<span class="story-pop-meaning-val" dir="auto">' + U.esc(knownMeaning) + '</span>' +
            '</div>'
          : '<div id="storyPopAiTranslate" class="story-pop-loading"><span class="spin"></span> <span>' + (App.t('extractingTranslation') || 'جاري استخراج الترجمة...') + '</span></div>') +
        (exists ? '<div class="story-pop-success">✓ ' + (App.t('cardAlreadyExists') || 'موجودة مسبقاً في بطاقاتك') + '</div>' : '') +
        '<button type="button" class="story-pop-btn" id="createWordCardBtn">' +
          '<svg viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>' +
          '<span>' + (App.t('convertWordToCardBtn') || 'تحويل إلى بطاقة بالذكاء الاصطناعي') + '</span>' +
        '</button>' +
      '</div>';

    pop.style.display = 'block';

    /* تحديد الموضع بقياس النافذة الفعلية (وليس تقديراً) — وإعادة التموضع بعد وصول الترجمة */
    function positionPop() {
      var rect = wordEl.getBoundingClientRect();
      var popWidth = pop.offsetWidth || 380;
      var popHeight = pop.offsetHeight || 200;

      var top = rect.bottom + 8;
      var left = rect.left;

      if (left + popWidth > window.innerWidth - 16) {
        left = Math.max(16, window.innerWidth - popWidth - 16);
      }
      if (left < 16) left = 16;

      if (top + popHeight > window.innerHeight - 16) {
        top = Math.max(16, rect.top - popHeight - 8);
      }

      pop.style.top = top + 'px';
      pop.style.left = left + 'px';
    }
    positionPop();

    /* الاستماع الفوري للكلمة — المهمة 12: من تسجيل القصة المجمّع أولاً
       (نطق الكلمة كما وردت في جملتها من نفس الملف، بلا أي اتصال)،
       والناقص فقط يُطلَب عند الضغط من الكاش العادي أو الشبكة */
    var stRef2 = (st && st.id) || 'last';
    var siHint = null;
    if (wordEl.getAttribute) {
      var rawSi = wordEl.getAttribute('data-si');
      if (rawSi != null && !isNaN(parseInt(rawSi, 10))) siHint = parseInt(rawSi, 10);
    }
    if (App.speech && App.speech.playStoryWord) {
      App.speech.playStoryWord(stRef2, word, siHint != null ? { si: siHint } : null).then(function (played) {
        if (!played) App.tts.speak(word, 'front');
      });
    } else {
      App.tts.speak(word, 'front');
    }

    if (!knownMeaning && App.ai && App.ai.translate && App.state.settings.apiKey) {
      var askedWord = word; /* لعزل السباق: ترجمة كلمة قديمة لا تغلب الكلمة المعروضة حالياً */
      App.ai.translate(word).then(function (trans) {
        if (askedWord !== S.currentSelectedWord || !trans) return;
        S.cacheWordTranslation(askedWord, trans); /* تُخزَّن في قاموس القصة — النقرات القادمة فورية */
        var el = getEl('storyPopAiTranslate');
        if (el) {
          el.outerHTML = '<div class="story-pop-meaning">' +
            '<span class="story-pop-meaning-label">💡 ' + (App.t('translationLbl') || 'الترجمة') + '</span>' +
            '<span class="story-pop-meaning-val" dir="auto">' + U.esc(trans) + '</span></div>';
        }
        if (typeof positionPop === 'function') positionPop(); /* النافذة طالت — أعد تموضعها إن اقتربت من الحافة */
      }).catch(function () {
        if (askedWord !== S.currentSelectedWord) return;
        var el2 = getEl('storyPopAiTranslate');
        if (el2) {
          el2.outerHTML = '<div class="story-pop-meaning" style="color:#f59e0b;">⚠ ' +
            (App.t('popTranslateFailed') || 'تعذر الحصول على الترجمة — أعد النقر على الكلمة') + '</div>';
        }
      });
    }
  }
 S.openStoryWordPopover = openStoryWordPopover;


  /* بعد تحويل كلمة إلى بطاقة: علّم كل مواضعها في نص القصة (العرض يعيد بناءه renderAll) */
  function markStoryWordSaved(word) {
    if (!word || word.length < 2) return;
    var w = word.toLowerCase();
    document.querySelectorAll('.story-word').forEach(function (el) {
      if ((el.getAttribute('data-word') || '').toLowerCase() === w) el.classList.add('saved-card');
    });
  }
 S.markStoryWordSaved = markStoryWordSaved;


  function ensureStoryDeck(storyTitle) {
    var title = (storyTitle || '').trim() || (App.t('storiesTitle') || 'قصة تفاعلية');
    var existing = App.state.decks.filter(function (d) {
      return !d.parentId && !d.deletedAt && (d.name || '').trim().toLowerCase() === title.toLowerCase();
    })[0];
    if (existing) return Promise.resolve(existing.id);

    var newDeck = {
      id: U.uid(),
      name: title,
      desc: title,
      icon: '📖',
      color: '#8b5cf6',
      createdAt: Date.now()
    };
    return App.store.saveDeck(newDeck).then(function () {
      App.state.decks.push(newDeck);
      App.render.renderDecks();
      return newDeck.id;
    });
  }
 S.ensureStoryDeck = ensureStoryDeck;


  function convertWordToCard() {
    var word = S.currentSelectedWord;
    var sentence = S.currentSelectedSentence;
    var body = getEl('storyPopBody');
    if (!body || !word) return;

    body.innerHTML = '<div class="story-pop-loading"><span class="spin"></span> <span>' + (App.t('creatingAndTranslating') || 'جاري الإنشاء والترجمة...') + '</span></div>';

    var st = App.state.lastStory;
    var storyTitle = (st && st.title) ? st.title.trim() : (App.t('storiesTitle') || 'قصة تفاعلية');

    var pairs = (st && st.sentences && st.sentences.length) ? st.sentences : (App.render && App.render.pairStorySentences && st ? App.render.pairStorySentences(st) : []);
    var matchPair = S.findBestSentencePair(word, pairs);
    var fallbackSentence = matchPair ? matchPair.target : sentence;
    var fallbackTrans = matchPair ? matchPair.native : '';

    App.ai.createCardFromWord(word, sentence).then(function (res) {
      var now = Date.now();
      return S.ensureStoryDeck(storyTitle).then(function (resolvedDeckId) {
        var card = {
          id: U.uid(),
          deckId: resolvedDeckId,
          front: App.reading?.storyVerb(st,word,sentence||fallbackSentence)?.front || res.front || word,
          back: res.back || '',
          example: res.example || fallbackSentence || sentence || '',
          exampleTranslation: res.exampleTranslation || fallbackTrans || '',
          source:'story', tags: ['story', storyTitle],
          cefr: res.cefr || (App.state.profile && App.state.profile.cefrLevel) || 'B1',
          srs: App.srs.newState(now),
          createdAt: now,
          updatedAt: now
        };

        App.state.cards.push(card);
        return App.store.saveCard(card).then(function () {
          if (App.precache) App.precache.enqueueCard(card); /* صوت بطاقة الكلمة يُولَّد في الخلفية */
          if (S.currentWordElement) S.currentWordElement.classList.add('saved-card');
          body.innerHTML =
            '<div class="story-pop-success">✓ ' + (App.t('cardAddedOk') || 'تمت إضافة البطاقة بنجاح!') + '</div>' +
            '<div class="story-pop-res">' +
              '<div><b>' + U.esc(card.front) + '</b></div>' +
              '<div class="story-pop-res-back">' + U.esc(card.back) + '</div>' +
              '<div style="font-size:11.5px;color:var(--text-3);margin-top:4px;">' + (App.t('inDeck') || 'في قسم:') + ' <b>' + U.esc(storyTitle) + '</b></div>' +
            '</div>';
          U.toast((App.t('cardAddedOk') || 'تمت إضافة البطاقة بنجاح!') + ': ' + card.front + ' ' + (App.t('inDeck') || 'في قسم:') + ' "' + storyTitle + '"', 'success');
          App.render.renderAll();
          /* renderAll يعيد بناء نص القصة — أعد تعليم الكلمة كمحفوظة */
          S.markStoryWordSaved(card.front);
          S.markStoryWordSaved(word);
        });
      });
    }).catch(function (err) {
      body.innerHTML =
        '<div style="color:#ef4444;font-size:12px;margin-bottom:8px;">' + (App.t('aiFailed') || 'فشل التوليد: ') + U.esc(err && err.message ? err.message : 'خطأ') + '</div>' +
        '<button type="button" class="story-pop-btn" id="createWordCardBtn"><span>' + (App.t('retry') || 'إعادة المحاولة') + '</span></button>';
    });
  }
 S.convertWordToCard = convertWordToCard;


  function renderStoryResult(story) {
    var p = App.state.profile || { nativeLang: 'ar', targetLang: 'en', cefrLevel: 'B1' };
    var sel = getEl('aiTargetLangSelect');
    if (sel && sel.value) p.targetLang = sel.value;

    getEl('storyTitleText').textContent = story.title || App.t('storyResultTitle');
    var wc = (story.story || '').split(/\s+/).filter(Boolean).length;
    getEl('storySub').textContent = U.langName(p.targetLang, App.state.lang) + ' · ' + U.fmtInt(wc) + ' ' + App.t('wordsUnit') + ' · ' + (p.cefrLevel || 'B1');
    getEl('storyTargetLabel').textContent = U.langName(p.targetLang, App.state.lang);
    getEl('storyNativeLabel').textContent = U.langName(p.nativeLang, App.state.lang);

    var storyTextEl = getEl('storyText');
    /* ضبط اتجاه لغة القصة: الألمانية/الإنجليزية = LTR من اليسار لليمين */
    var isTargetRtl = (p.targetLang === 'ar' || p.targetLang === 'ur' || p.targetLang === 'fa');
    storyTextEl.setAttribute('dir', isTargetRtl ? 'rtl' : 'ltr');
    storyTextEl.style.direction = isTargetRtl ? 'rtl' : 'ltr';
    storyTextEl.style.textAlign = isTargetRtl ? 'right' : 'left';
    storyTextEl.innerHTML = S.formatStoryWithWords(story.story || '');

    /* تكبير وتصغير الخط */
    S.applyStoryFontSize();

    var tr = getEl('storyTranslation');
    tr.textContent = story.translation || '';
    tr.parentElement.style.display = story.translation ? '' : 'none';
    var isNativeRtl = (p.nativeLang === 'ar' || p.nativeLang === 'ur' || p.nativeLang === 'fa');
    tr.setAttribute('dir', isNativeRtl ? 'rtl' : 'ltr');
    tr.style.direction = isNativeRtl ? 'rtl' : 'ltr';
    tr.style.textAlign = isNativeRtl ? 'right' : 'left';

    var wrap = getEl('storyVocabWrap');
    var v = getEl('storyVocab');
    if (story.vocabulary && story.vocabulary.length) {
      wrap.style.display = '';
      v.innerHTML = story.vocabulary.map(function (w) {
        return '<span class="story-vocab-chip"><b>' + U.esc(w.word) + '</b>' + (w.meaning ? ' — ' + U.esc(w.meaning) : '') + '</span>';
      }).join('');
    } else { wrap.style.display = 'none'; v.innerHTML = ''; }

    /* إعادة تعيين زر الاستماع وحالة النافذة المنبثقة */
    S.updateStoryTtsBtnState('idle');
    S.hideStoryWordPopover();
  }
 S.renderStoryResult = renderStoryResult;


  /* تحويل مفردات القصة إلى بطاقات تحت عنوان القصة مباشرة */
  function storyToCards() {
    var story = App.state.lastStory;
    if (!story || !story.story) { U.toast(App.t('aiNeedText'), 'error'); return; }

    var p = App.state.profile || {};
    var storyTitle = (story.title || '').trim() || (App.t('storiesTitle') || 'قصة تفاعلية');

    const selected=App.reading?.selectedVocabulary?.(story);
    if(selected && !selected.length){U.toast(App.t('selectVocabulary'),'info');return;}
    const vocabulary=selected||story.vocabulary;
    if (vocabulary?.length) {
      var btn = getEl('storiesExtractAllCardsBtn');
      var oldHtml = btn ? btn.innerHTML : '';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spin"></span> <span>' + (App.t('creatingAndTranslating') || 'جاري الإنشاء...') + '</span>';
      }

      S.ensureStoryDeck(storyTitle).then(function (resolvedDeckId) {
        var now = Date.now();
        var existingFronts = Object.create(null);
        App.state.cards.forEach(function (c) {
          if (c.deckId === resolvedDeckId && !c.deletedAt) {
            existingFronts[(c.front || '').toLowerCase().trim()] = true;
          }
        });

        // Get sentence pairs from story.sentences or split them
        var pairs = (story.sentences && story.sentences.length) ? story.sentences : (App.render && App.render.pairStorySentences ? App.render.pairStorySentences(story) : []);

        var newCards = [];
        vocabulary.forEach(function (v) {
          if (!v || !v.word) return;
          var cleanWord = v.word.trim();
          var matchPair = v.example ? {target:v.example,native:v.native} : S.findBestSentencePair(cleanWord, pairs);
          cleanWord=App.reading?.storyVerb(story,cleanWord,matchPair?.target)?.front||cleanWord;
          if (!v.meaning?.trim() || existingFronts[cleanWord.toLowerCase()]) return;

          var card = {
            id: U.uid(),
            deckId: resolvedDeckId,
            front: cleanWord,
            back: (v.meaning || '').trim(),
            example: matchPair ? (matchPair.target || '').trim() : '',
            exampleTranslation: matchPair ? (matchPair.native || '').trim() : '',
            source:'story', tags: ['story', storyTitle],
            lang: story.meta?.targetLang || p.targetLang || 'de',
            cefr: p.cefrLevel || 'B1',
            srs: App.srs.newState(now),
            createdAt: now,
            updatedAt: now
          };
          newCards.push(card);
          existingFronts[cleanWord.toLowerCase()] = true;
        });

        if (!newCards.length) {
          U.toast(App.t('cardAlreadyExists'), 'info');
          if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
          return;
        }

        return App.store.saveStoryCards(newCards).then(function (saved) {
          App.state.cards.push(...saved);
          if (App.precache) newCards.forEach(function (nc) { App.precache.enqueueCard(nc); });
          App.render.renderAll();
          closeModal('storyResultModal');
          U.toast(App.tf('storyVocabConverted', { count: newCards.length, deck: storyTitle }), 'success', 5000);
          if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
        });
      }).catch(function (err) {
        U.toast(App.t('saveFailed') + ': ' + (err && err.message ? err.message : ''), 'error');
        if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
      });
      return;
    }

    getEl('storySuggest')?.click();
    getEl('storiesVocabSection')?.scrollIntoView({block:'start'});
    U.toast(App.t('selectVocabulary'),'info');
  }
 S.storyToCards = storyToCards;


  /* ═════════ واجهة القصص المستقلة (Stories View Handlers) ═════════ */
  /* صندوق الخطأ داخل صندوق الإنشاء: يبقى ظاهراً (بعكس التوست) حتى يقرأ المستخدم السبب */
  function showStoriesGenError(msg) {
    var box = getEl('storiesGenError');
    if (!box) return;
    box.textContent = msg;
    box.style.display = 'block';
  }
 S.showStoriesGenError = showStoriesGenError;

  function hideStoriesGenError() {
    var box = getEl('storiesGenError');
    if (box) box.style.display = 'none';
  }
 S.hideStoriesGenError = hideStoriesGenError;


  /* شريط تقدم التوليد: مرحلة نصية + نسبة شريط + عداد ثوانٍ حي.
     النسب تقديرية (المولد لا يعطي تقدماً حقيقياً) — الغرض أن يرى المستخدم أن
     العمل جارٍ فعلاً وليس تجميداً، مع مرحلة أخيرة قبل ظهور القصة. */
  var storiesGenTicker = null;
 S.storiesGenTicker = storiesGenTicker;

  function setStoriesGenProgress(stageKey, pct) {
    var wrap = getEl('storiesGenProgress');
    if (!wrap) return;
    wrap.style.display = 'flex';
    var st = getEl('storiesGenStage');
    if (st && stageKey) st.textContent = App.t(stageKey);
    var fill = getEl('storiesGenBarFill');
    if (fill && pct != null) {
      fill.style.width = pct + '%';
      fill.classList.add('active');
    }
  }
 S.setStoriesGenProgress = setStoriesGenProgress;

  function startStoriesGenTimer() {
    S.stopStoriesGenTimer();
    var el = getEl('storiesGenElapsed');
    if (!el) return;
    var t0 = Date.now();
    var tick = function () {
      var sec = Math.round((Date.now() - t0) / 1000);
      el.textContent = (sec >= 60)
        ? Math.floor(sec / 60) + ' د ' + (sec % 60) + ' ث'
        : sec + ' ث';
    };
    tick();
    S.storiesGenTicker = setInterval(tick, 1000);
  }
 S.startStoriesGenTimer = startStoriesGenTimer;

  function stopStoriesGenTimer() {
    if (S.storiesGenTicker) { clearInterval(S.storiesGenTicker); S.storiesGenTicker = null; }
  }
 S.stopStoriesGenTimer = stopStoriesGenTimer;

  function hideStoriesGenProgress() {
    var wrap = getEl('storiesGenProgress');
    if (wrap) wrap.style.display = 'none';
    var fill = getEl('storiesGenBarFill');
    if (fill) { fill.classList.remove('active'); fill.style.width = '0%'; }
    S.stopStoriesGenTimer();
  }
 S.hideStoriesGenProgress = hideStoriesGenProgress;


  /* ═════════ آخر 10 قصص مولّدة: تُحفظ تلقائياً في الذاكرة المحلية،
     كل قصة جديدة تُضاف في المقدمة وتُحذف الأقدم إذا تجاوزت 10 ═════════ */
  var RECENT_STORIES_KEY = 'flashki_recent_stories';
 S.RECENT_STORIES_KEY = RECENT_STORIES_KEY;

  var RECENT_STORIES_MAX = 10;
 S.RECENT_STORIES_MAX = RECENT_STORIES_MAX;


  function addToRecentStories(story) {
    if (!story || !story.story) return;
    if (!story.id) story.id = U.uid();
    if (!story.createdAt) story.createdAt = Date.now();
    var list = (App.state.recentStories || []).filter(function (s) { return s.id !== story.id; });
    list.unshift(JSON.parse(JSON.stringify(story)));
    list = list.slice(0, S.RECENT_STORIES_MAX);
    App.state.recentStories = list;
    try { localStorage.setItem(S.RECENT_STORIES_KEY, JSON.stringify(list)); } catch (err) {}
    /* المهمة 19: كل قصة جديدة/محدّثة تُحفظ في المكتبة الدائمة (upsert بالمعرّف — بلا تضاعف) */
    if (App.store && App.store.saveStory) {
      return App.store.saveStory({ id: story.id, title: story.title || '', content: story.story, fmt: 'md',
        createdAt: story.createdAt, updatedAt: Date.now(), meta: Object.assign({},story.meta||{},{source:'generated',sentences:story.sentences||[],wordTranslations:story.wordTranslations||{},vocabulary:story.vocabulary||[],phrases:story.phrases||{}}), source: 'generated' })
        .catch(function (e) { console.warn('story library save failed', e); });
    }
  }
 S.addToRecentStories = addToRecentStories;


  /* المهمة 19: فتح قصة — المكتبة الدائمة أولاً (موضع القراءة من meta) ثم احتياط السجل المحلي */
  function openRecentStory(id, libraryEntry) {
    var s = libraryEntry || (App.state.recentStories || []).filter(function (x) { return x.id === id; })[0];
    if (!s || !s.story) return;
    S.stopSequential(); S.stopStoryAudio();
    S.hideStoryWordPopover();
    var m = getEl('recentStoriesMenu');
    if (m) m.style.display = 'none';
    if(libraryEntry)App.state.recentStories=[s].concat((App.state.recentStories||[]).filter(function(x){return x.id!==s.id;})).slice(0,10);
    App.state.lastStory = JSON.parse(JSON.stringify(s));
    /* (+20) ترطيب الجمل والقاموس والترجمة من meta المكتبة وفق 12 —
       القصص المحفوظة تعود بجملها المترجمة دون أي طلب شبكة */
    try {
      var _m = s.meta || {};
      ['vocabulary','phrases','readLog','audioEdited'].forEach(function(k){if(_m[k]!=null) App.state.lastStory[k]=_m[k];});
      App.state.lastStory.wordDetails = s.wordDetails || _m.wordDetails || {};
      if (!(App.state.lastStory.sentences && App.state.lastStory.sentences.length)) {
        App.state.lastStory.sentences = _m.sentences || [];
      }
      if (!(App.state.lastStory.wordTranslations && Object.keys(App.state.lastStory.wordTranslations).length)) {
        App.state.lastStory.wordTranslations = _m.wordTranslations || {};
      }
      if (!App.state.lastStory.translation && _m.translation) App.state.lastStory.translation = _m.translation;
      /* (+21) أسئلة الفهم ومحاولات المتعلم تُرطّب من meta المكتبة — العرض دون شبكة
         ولا طلب مكرر عند كل فتح: الأسئلة المحفوظة حسب معرّف القصة وإصدار النص */
      if (!App.state.lastStory.meta || typeof App.state.lastStory.meta !== 'object') App.state.lastStory.meta = {};
      if (_m.questions) App.state.lastStory.meta.questions = _m.questions;
      if (_m.qAttempts) App.state.lastStory.meta.qAttempts = _m.qAttempts;
    } catch (err2) {}
    try { localStorage.setItem('flashki_last_story', JSON.stringify(App.state.lastStory)); } catch (err) {}
    /* (+19): الفتح من «اليوم» أو أي عرض آخر ينقل إلى القراءة أولاً —
       renderStoriesView وحده يصيّر دون تفعيل العرض فتبقى القصة مخفية */
    if (App.state.lastView !== 'stories' && typeof App.switchView === 'function') App.switchView('stories');
    else App.render.renderStoriesView();
    if (App.precache && !App.state.lastStory.audioEdited) App.precache.enqueueStory(App.state.lastStory); /* صوت القصة المعاد فتحها يجهز في الخلفية */
  }
 S.openRecentStory = openRecentStory;


  function removeRecentStory(id) {
    App.state.recentStories = (App.state.recentStories || []).filter(function (x) { return x.id !== id; });
    try { localStorage.setItem(S.RECENT_STORIES_KEY, JSON.stringify(App.state.recentStories)); } catch (err) {}
    /* المهمة 19: الإزالة من القائمة تحذف من المكتبة الدائمة أيضاً (فعل مستخدم صريح) */
    if (App.store && App.store.deleteStory) App.store.deleteStory(id).catch(function (e) { console.warn('story library delete failed', e); });
    App.render.renderStoriesView();
  }
 S.removeRecentStory = removeRecentStory;


  function generateStoriesViewAi() {
    var input = getEl('storiesPromptInput');
    var text = input ? input.value.trim() : '';
    if (!text) { U.toast(App.t('aiNeedText') || 'يرجى كتابة موضوع للقصة', 'error'); return; }
    if(App.storyWork && document.querySelector('.creator-mode-tab.active')?.dataset.mode==='manual')return App.storyWork.manual(text);
    if (!App.state.settings.apiKey) { U.toast(App.t('aiNoKey'), 'error'); S.switchView('settings'); return; }

    S.hideStoriesGenError();
    var btn = getEl('storiesDoGenerateBtn');
    var lbl = getEl('storiesGenBtnLabel');
    if (btn) { btn.disabled = true; btn.classList.add('loading'); }
    if (lbl) lbl.textContent = App.t('storyStage2');

    var cefrSel = getEl('storiesCefrSelect');
    if (cefrSel && App.state.profile) {
      App.state.profile.cefrLevel = cefrSel.value;
      App.store.saveProfile(App.state.profile);
    }

    S.setStoriesGenProgress('storyStage1', 12);
    S.startStoriesGenTimer();
    /* النموذج يستغرق عادة عشرات الثواني للقصة الكاملة — إن تجاوزت 8 ثوانٍ
       انتقل نصياً لمرحلة الكتابة ليطابق الواقع */
    var stage2Timer = setTimeout(function () { S.setStoriesGenProgress('storyStage2', 55); }, 8000);

    function acceptStory(story, okToast) {
      S.setStoriesGenProgress('storyStage3', 88);
      App.state.lastStory = story;
      /* (+21) أسئلة نهاية القصة من حقلها المنفصل تُسجّل في meta القصة بإصدار نصها —
         قبل إضافة القصة للسجل المحلي كي يشمل حفظها في المكتبة والسجل معاً؛
         فشل هذا الحفظ لا يمس القصة المحفوظة، وزر «أنشئ أسئلة» يبقى بديلاً */
      try { S.attachGeneratedQuestions(story,true); } catch (eQ) { console.warn('attach generated questions failed', eQ); }
      var stored = S.addToRecentStories(story); /* يعيّن id + createdAt ويقصّ القائمة لآخر 3 قصص */
      try { localStorage.setItem('flashki_last_story', JSON.stringify(story)); } catch (err) {}
      App.render.renderStoriesView();
      if(App.storyWork && !story.truncated) Promise.resolve(stored).then(function(){App.storyWork.generated(story);});
      if(story.truncated) U.toast(App.t('aiStoryTruncated'),'warn',8000);
      else U.toast(okToast, 'success');
      if (App.precache) App.precache.enqueueStory(story); /* طلب نطق واحد مع خريطة التوقيت — في الخلفية */
      var creator = getEl('viewStoriesCreator');
      if (creator) creator.style.display = 'none';
      if (input) input.value = '';
    }

    /* المهمة 12: لصق قصة موجودة (نص طويل متعدد الجمل) = ترجمة النص الكامل
       في طلب واحد مع معرّفات الجمل ومعاني الكلمات في سياقها — بلا إعادة
       كتابة الأصل ولا نسخة ثانية منه. النص القصير يبقى موضوع توليد قصة جديدة. */
    var _creatorTab = document.querySelector('.creator-mode-tab.active');
    var _pasteMode = _creatorTab && _creatorTab.getAttribute('data-mode') === 'paste';
    /* (+20) مسار منفصل للصق نص كما هو: بلا تلخيص ولا إعادة كتابة — ترجمة وحفظ */
    if (_pasteMode || (App.ai.looksLikeExistingStory && App.ai.looksLikeExistingStory(text))) {
      App.ai.translateExistingStory(text).then(function (story) {
        acceptStory(story, '✓ تمت ترجمة القصة الملصوقة!');
      }).catch(function (e) {
        var msg = S.aiFailMsg(e);
        U.toast(msg, 'error', 8000);
        S.showStoriesGenError(msg);
      }).then(function () {
        clearTimeout(stage2Timer);
        S.hideStoriesGenProgress();
        if (btn) { btn.disabled = false; btn.classList.remove('loading'); }
        if (lbl) lbl.textContent = App.t('storiesGenBtn');
      });
      return;
    }

    (App.storyWork ? App.storyWork.generate(text) : App.ai.generateStory(text)).then(function (story) {
      acceptStory(story, '✓ تم توليد القصة بنجاح!');
    }).catch(function (e) {
      var msg = S.aiFailMsg(e);
      U.toast(msg, 'error', 8000);
      S.showStoriesGenError(msg);
    }).then(function () {
      clearTimeout(stage2Timer);
      S.hideStoriesGenProgress();
      if (btn) { btn.disabled = false; btn.classList.remove('loading'); }
      if (lbl) lbl.textContent = App.t('storiesGenBtn');
    });
  }
 S.generateStoriesViewAi = generateStoriesViewAi;


  function openStoryCreator() {
    if(App.reading)App.reading.leave();
    S.hideStoriesGenError();
    var pt = getEl('pageTitle');
    if (pt) pt.textContent = App.t('navStories');
    var creator = getEl('viewStoriesCreator');
    var reader = getEl('viewStoriesReader');
    var empty = getEl('viewStoriesEmpty');
    if (creator) {
      creator.style.display = 'block';
      var sInp = getEl('storiesPromptInput');
      if (sInp) { sInp.focus(); sInp.select(); }
    }
    if (reader) reader.style.display = 'none';
    if (empty) empty.style.display = 'none';
    S.syncZen();
  }
 S.openStoryCreator = openStoryCreator;


  /* ═════════ تعديل القصة الحالية (Stories View) ═════════
     زر بجانب "ترجمة بالجمل" و"استمع": يحوّل نص القصة إلى textarea عادي —
     المستخدم يحذف/يضيف ما يريد ثم "حفظ" فيُعرض التعديل ويكمل مع القصة كالسابق
     (جمل الترجمة السطرية تُعاد محلياً حسب النص الجديد عبر pairStorySentences) */
  function enterStoryEditMode() {
    var st = App.state.lastStory;
    if (!st || !st.story) { U.toast(App.t('aiNeedText'), 'error'); return; }
    S.stopSequential(); S.stopStoryAudio();
    S.hideStoryWordPopover();
    var ta = getEl('storiesEditTextarea');
    if (ta) {
      ta.value = st.story || '';
      if(getEl('editStoryTitle'))getEl('editStoryTitle').value=st.title||'';
      /* اتجاه التحرير يتبع لغة القصة */
      var pr = App.state.profile || {};
      var isTargetRtl = (pr.targetLang === 'ar' || pr.targetLang === 'ur' || pr.targetLang === 'fa');
      ta.setAttribute('dir', isTargetRtl ? 'rtl' : 'ltr');
      ta.style.textAlign = isTargetRtl ? 'right' : 'left';
    }
    ['storiesTargetCard', 'storiesNativeWrapper', 'storiesVocabSection'].forEach(function (id) {
      var el = getEl(id);
      if (el) el.style.display = 'none';
    });
    var bottom = document.querySelector('#viewStoriesReader .stories-bottom-actions');
    if (bottom) bottom.style.display = 'none';
    var tools = document.querySelector('#viewStoriesReader .stories-toolbar-tools');
    if (tools) tools.style.display = 'none';
    var card = getEl('storiesEditCard');
    if (card) card.style.display = 'block';
    var eb = getEl('storiesEditStoryBtn');
    if (eb) eb.classList.add('active');
    if (ta) { ta.focus(); }
  }
 S.enterStoryEditMode = enterStoryEditMode;


  function exitStoryEditMode() {
    var card = getEl('storiesEditCard');
    if (card) card.style.display = 'none';
    /* إعادة بطاقات القراءة التي أخفاها enterStoryEditMode — من دون هذا تبقى
       بطاقة نص القصة (لغة التعلم) مخفية بعد أول حفظ/إلغاء */
    ['storiesTargetCard', 'storiesNativeWrapper', 'storiesVocabSection'].forEach(function (id) {
      var el = getEl(id);
      if (el) el.style.display = '';
    });
    var tools = document.querySelector('#viewStoriesReader .stories-toolbar-tools');
    if (tools) tools.style.display = '';
    var bottom = document.querySelector('#viewStoriesReader .stories-bottom-actions');
    if (bottom) bottom.style.display = '';
    var eb = getEl('storiesEditStoryBtn');
    if (eb) eb.classList.remove('active');
  }
 S.exitStoryEditMode = exitStoryEditMode;


  function saveStoryEdit() {
    var st = App.state.lastStory;
    var ta = getEl('storiesEditTextarea');
    if (!st || !ta) return;
    var newText = ta.value.trim();
    if (!newText) { U.toast(App.t('aiNeedText'), 'error'); return; }
    if(App.storyWork) return App.storyWork.edit(st,newText,S.exitStoryEditMode);
    S.exitStoryEditMode();
    if (newText !== String(st.story || '').trim()) {
      var _oldPairs = st.sentences;
      st.story = newText;
      st.translation='';st.audioEdited=true;
      st.wordDetails={};st.phrases={};
      var rec=(App.state.recentStories||[]).find(function(item){return item.id===st.id;});
      /* (+20) الترجمات المحفوظة وفق 12 تبقى للجمل غير المتغيرة — المتغير فقط يُعاد ترجمته عند الطلب */
      st.sentences = S.mergeSavedSentences(_oldPairs, newText);
      if(rec){
        Object.assign(rec,st);
        rec.meta=Object.assign({},rec.meta,{sentences:st.sentences,translation:'',audioEdited:true,wordDetails:{},phrases:{}});
        try{localStorage.setItem(S.RECENT_STORIES_KEY,JSON.stringify(App.state.recentStories));}catch(_){}
      }
      try { localStorage.setItem('flashki_last_story', JSON.stringify(st)); } catch (err) {}
      /* (+19) التعديل يصل إلى المكتبة الدائمة بمعرّف القصة الثابت (upsert — بلا تضاعف).
         (+21) إصلاح دمج الوصفة: كانت الكتابة تستبدل meta بالكامل ({source:'edited'}) فتمحو
         سجل أسئلة الفهم ومحاولات المتعلم والتعليقات والترجمات — الآن تُقرأ meta الصف
         الحالية وتُدمج في كتابة واحدة (بلا سباق كتابة مزدوجة)، فتبقى الأسئلة بأجوبتها
         وتُعلَّم تلقائياً «نسخة قديمة» لأن بصمة النص تغيّرت */
      if (st.id && App.store && App.store.saveStory) {
        var _saveEdited = function (baseMeta) {
          var mergedMeta = Object.assign({}, baseMeta || {}, { source: 'edited', sentences: st.sentences, translation:'', audioEdited:true, wordDetails:{}, phrases:{} });
          return App.store.saveStory({ id: st.id, title: st.title || '', content: newText, fmt: 'md',
            createdAt: st.createdAt || Date.now(), updatedAt: Date.now(), meta: mergedMeta, source: 'edited' });
        };
        if (App.store.getStory) {
          App.store.getStory(st.id).then(function (row) {
            return _saveEdited((row && row.meta && typeof row.meta === 'object') ? row.meta : (st.meta || {}));
          }).catch(function (e2) {
            console.warn('story library edit save failed', e2);
            return _saveEdited(st.meta || {});
          });
        } else {
          _saveEdited(st.meta || {}).catch(function (e2) { console.warn('story library edit save failed', e2); });
        }
      }
      U.toast(App.t('storyEditSaved') || 'تم حفظ تعديلات القصة ✓', 'success');
    }
    App.render.renderStoriesView();
  }
 S.saveStoryEdit = saveStoryEdit;
var READER_KEY = 'flashki_reader_v1';
 S.READER_KEY = READER_KEY;

  var READER_DEF = { theme: 'ivory', font: 'sans', zoom: 100, spacing: 160, width: 'medium', mdMode: true, focus: false, hideHistory: false, transMode: 'word', size: 100 };
 S.READER_DEF = READER_DEF;

  var _readerCfg = null;
 S._readerCfg = _readerCfg;

  var _readerPosTimer = null;
 S._readerPosTimer = _readerPosTimer;

  function readerCfg() {
    if (!S._readerCfg) {
      try { S._readerCfg = Object.assign({}, S.READER_DEF, JSON.parse(localStorage.getItem(S.READER_KEY) || '{}')); }
      catch (e) { S._readerCfg = Object.assign({}, S.READER_DEF); }
    }
    if (S._readerCfg.transMode === 'full') S._readerCfg.transMode = 'word';
    return S._readerCfg;
  }
 S.readerCfg = readerCfg;

  function readerSave() { try { localStorage.setItem(S.READER_KEY, JSON.stringify(S.readerCfg())); } catch (e) {} }
 S.readerSave = readerSave;

  /* (+19ب) القصص تُقرأ دائماً بالوضع المنسق (Markdown) — يحفظ العناوين والعناوين المصغرة والاقتباسات */
  function readerIsMdMode() { return true; }
 S.readerIsMdMode = readerIsMdMode;

  var WIDTH_ORDER = ['narrow', 'medium', 'wide', 'full'];
 S.WIDTH_ORDER = WIDTH_ORDER;

  function stepReaderWidth(dir) {
    var i = S.WIDTH_ORDER.indexOf(S.readerCfg().width);
    if (i < 0) i = 1;
    i = Math.min(S.WIDTH_ORDER.length - 1, Math.max(0, i + dir));
    S.readerSet('width', S.WIDTH_ORDER[i]);
  }
 S.stepReaderWidth = stepReaderWidth;

  function toggleReaderMd() {
    /* الزر أُزيل من الواجهة — الاستدعاء يثبّت الوضع المنسق فقط */
    S.readerCfg().mdMode = true;
    S.readerSave();
    try { U.toast(App.t('readerMdAlways'), 'info', 2200); } catch (e0) {}
  }
 S.toggleReaderMd = toggleReaderMd;

  function readerSet(key, val, reRender) {
    S.readerCfg()[key] = val;
    S.readerSave();
    S.applyReaderUi();
    if (reRender) App.render.renderStoriesView();
  }
 S.readerSet = readerSet;

  /* (+19ب) وضع الانغماس: يتفعل تلقائياً حين يظهر القارئ — لا شرائط جانبية ولا سجل */
  function syncZen() {
    var rd = getEl('viewStoriesReader');
    var sec = rd && rd.closest ? rd.closest('section.view') : null;
    /* الانغماس فقط حين يكون القارئ ظاهراً داخل قسم القصص النشط */
    var open = !!(rd && sec && sec.classList.contains('active') && rd.style.display !== 'none');
    document.body.classList.toggle('reading-zen', open);
    if (!open) document.body.classList.remove('tb-hidden');
  }
 S.syncZen = syncZen;

  function panelToggle(id) {
    var el = getEl(id);
    if (!el) return;
    var show = el.style.display === 'none' || !el.style.display;
    el.style.display = show ? 'block' : 'none';
    var other = getEl(id === 'readerPanel' ? 'readerCommentsPanel' : 'readerPanel');
    if (other && show) other.style.display = 'none';
    if (show && id === 'readerPanel') S.refreshReaderComments();
  }
 S.panelToggle = panelToggle;

  function applyReaderUi() {
    var c = S.readerCfg();
    /* (+19ب) سمة القارئ تتبع سمة البرنامج دائماً: أبيض←عاجي، رملي←رملي، أسود←ليلي */
    var mapped = ({ light: 'ivory', sand: 'sand', dark: 'night',stone:'stone',sage:'sage' })[App.state.settings.theme || 'light'] || 'ivory';
    c.theme = mapped;
    var host = getEl('viewStoriesReader');
    if (host) {
      host.classList.remove('reader-theme-ivory', 'reader-theme-sand', 'reader-theme-night','reader-theme-stone','reader-theme-sage');
      host.classList.add('reader-theme-' + mapped);
      host.classList.toggle('reader-focus', !!c.focus);
      host.classList.toggle('reader-hide-history', !!c.hideHistory);
      host.classList.remove('reader-width-narrow', 'reader-width-medium', 'reader-width-wide', 'reader-width-full', 'reader-font-sans', 'reader-font-serif', 'reader-font-mono', 'reader-font-readex');
      host.classList.add('reader-width-' + c.width, 'reader-font-' + c.font);
      host.style.setProperty('--rd-zoom', String(c.zoom / 100));
      host.style.setProperty('--rd-lh', String(c.spacing / 100));
    }
    S.storyFontSizePct = c.size || 100;
    if(host) { host.style.setProperty('--rd-size', String(S.storyFontSizePct / 100)); host.style.setProperty('--rx-gap',(c.gap||1.05)+'em'); }
    var gap=getEl('rxGap');if(gap)gap.value=c.gap||1.05;
    var font = getEl('readerTypeface'); if(font) font.value=c.font;
    var pct=getEl('storiesFontPercent'); if(pct) pct.textContent=S.storyFontSizePct+'%';
    var zv = getEl('readerZoomVal'); if (zv) zv.textContent = c.zoom + '%';
    var sv = getEl('readerSpacingVal'); if (sv) sv.textContent = (c.spacing / 100).toFixed(1);
    var zr = getEl('readerZoomRange'); if (zr && document.activeElement !== zr) zr.value = String(c.zoom);
    var sr = getEl('readerSpacingRange'); if (sr && document.activeElement !== sr) sr.value = String(c.spacing);
    var wl = getEl('readerWidthLabel');
    if (wl) wl.textContent = App.t('readerWidth' + String(c.width).charAt(0).toUpperCase() + String(c.width).slice(1)) || c.width;
    var tm = getEl('transModeSelect');
    if (tm && document.activeElement !== tm) tm.value = c.transMode || 'hidden';
  }
 S.applyReaderUi = applyReaderUi;

  function firstSentence(text) {
    var m = /[^.!?؟\n]+[.!?؟]?/.exec(String(text || '').trim());
    return m ? m[0].trim() : null;
  }
 S.firstSentence = firstSentence;

  /* (+19) عنصر التمرير الفعلي: حاوية النص غالباً بارتفاع صفر — التمرير يجري على
     الأب القابل للتمرير (#content) كي يعمل موضع القراءة والتركيز كما ينبغي */
  function findScroller(textEl) {
    var sc = textEl;
    try {
      var viewport=textEl.closest?.("#content");
      if(viewport && viewport.clientHeight && document.body.classList.contains("reading-zen"))return viewport;
      while (sc && sc.scrollHeight <= sc.clientHeight + 4 && sc.parentElement) sc = sc.parentElement;
      if (!sc || sc === document.body || !(sc.scrollHeight > sc.clientHeight + 4)) {
        var content = U.getEl('content');
        if (content && content.scrollHeight > content.clientHeight + 4) return content;
        return textEl;
      }
      return sc;
    } catch (e0) { return textEl; }
  }
 S.findScroller = findScroller;

  /* استعادة الموضع + متابعة التمرير: الفقرة الحالية للتركيز وحفظ الموضع مؤجل */
  function initReaderSurface(textEl, storyId) {
    if (!textEl) return;
    var c = S.readerCfg();
    textEl.style.removeProperty?.('--rd-zoom');
    textEl.style.removeProperty?.('--rd-lh');
    var scroller = S.findScroller(textEl);
    if (storyId && textEl._restored!==storyId && App.store && App.store.getStory) {
      scroller.scrollTop=0;
      textEl._restored=storyId;
      App.store.getStory(storyId).then(function (st) {
        if (!st || !st.meta || App.state.lastStory?.id!==storyId) return;
        if (st.meta.pos) {
          var blocks = textEl.querySelectorAll('.md-para, .md-h, .md-quote, .md-vocab, .md-dl');
          var idx = Math.min(st.meta.pos.para || 0, Math.max(blocks.length - 1, 0));
          /* التوسيط بحساب مباشر — scrollIntoView لا يحرك حاوية التمرير في بعض أغلفة WebView */
          if (blocks[idx]) {
            try {
              var sb = scroller.getBoundingClientRect();
              var bb = blocks[idx].getBoundingClientRect();
              scroller.scrollTop = Math.max(0, bb.top - sb.top + scroller.scrollTop - (scroller.clientHeight - bb.height) / 2);
            } catch (e1) { try { scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * (st.meta.pos.ratio || 0); } catch (e2) {} }
          } else if (st.meta.pos.ratio) { try { scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * st.meta.pos.ratio; } catch (e2) {} }
        }
        if (st.meta.comments && st.meta.comments.length) S.renderReaderComments(st.meta.comments);
      }).catch(function () {});
    }
    if(textEl._readerScrollBound===scroller)return;
    if(textEl._readerScrollBound && textEl._scrollHandler)textEl._readerScrollBound.removeEventListener('scroll',textEl._scrollHandler);
    textEl._readerScrollBound = scroller;
    scroller.addEventListener('scroll', textEl._scrollHandler=function () {
      if(App.state.lastView!=='stories'||!textEl.offsetWidth)return;
      App.polish?.meter(scroller);
      // Defer layout reads until scrolling settles. Locate the reading line by
      // binary search instead of measuring every paragraph on every scroll event.
      if (S._readerPosTimer) clearTimeout(S._readerPosTimer);
      var readingNow=App.state.lastStory;
      S._readerPosTimer = setTimeout(function () {
        if(App.state.lastStory!==readingNow||!textEl.offsetWidth||App.state.lastView!=='stories')return;
        const bounds=scroller.getBoundingClientRect();
        const mid=Math.max(0,bounds.top)+Math.min(scroller.clientHeight,window.innerHeight)*0.4;
        const spans=textEl.querySelectorAll('.story-sentence[data-si]');
        let lo=0,hi=spans.length;
        while(lo<hi){
          const k=(lo+hi)>>1;
          if(spans[k].getBoundingClientRect().bottom<mid)lo=k+1;else hi=k;
        }
        const span=spans[Math.min(lo,spans.length-1)];
        textEl.querySelector('.md-para.reading')?.classList.remove('reading');
        span?.closest('.md-para')?.classList.add('reading');
        if(span)App.storyWork?.follow(readingNow,Number(span.dataset.si));
        S.saveReaderPos(textEl);
      }, 350);
    }, { passive: true });
  }
 S.initReaderSurface = initReaderSurface;

  function saveReaderPos(textEl) {
    var st = App.state.lastStory;
    if (!st || !st.id || !App.store || !App.store.saveStoryMeta) return;
    var scroller = S.findScroller(textEl);
    var ratio = scroller.scrollHeight > scroller.clientHeight ? scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight) : 0;
    /* نفس قائمة كتل القراءة المستخدمة في الاستعادة — توحيد فضاء الفهرس بين الحفظ والفتح */
    var paras = Array.prototype.slice.call(textEl.querySelectorAll('.md-para, .md-h, .md-quote, .md-vocab, .md-dl'));
    var cur = textEl.querySelector('.md-para.reading');
    var idx = cur ? paras.indexOf(cur) : 0;
    var patch = { pos: { para: idx, ratio: Math.round(ratio * 100) / 100, at: Date.now() } };
    if(App.polish)App.polish.position(st,patch.pos);
    /* الجملة الصوتية المرتبطة بالموضع: أول جملة من الفقرة الحالية */
    if (cur) {
      var sen = S.firstSentence(cur.textContent);
      if (sen) patch.sentence = { text: sen, para: idx, at: Date.now() };
    }
    App.store.saveStoryMeta(st.id, patch).catch(function (e) { console.warn('reader pos save failed', e); });
  }
 S.saveReaderPos = saveReaderPos;

  /* التعليقات — تُخزن في meta.comments بالفهرس الزمني */
  function renderReaderComments(list) {
    var box = getEl('readerCommentsList');
    if (!box) return;
    if (!list || !list.length) { box.innerHTML = '<div class="reader-comments-empty">' + App.t('readerNoComments') + '</div>'; return; }
    box.innerHTML = list.map(function (cm, i) {
      return '<div class="reader-comment-item"><div class="reader-comment-text" dir="auto">' + U.esc(cm.text) + '</div>' +
        '<div class="reader-comment-meta">' + (cm.para >= 0 ? '#' + (cm.para + 1) + ' · ' : '') + (cm.ts ? new Date(cm.ts).toISOString().slice(0, 10) : '') + '</div>' +
        '<button type="button" class="reader-comment-del" data-cm-idx="' + i + '">×</button></div>';
    }).join('');
  }
 S.renderReaderComments = renderReaderComments;

  function refreshReaderComments() {
    var st = App.state.lastStory;
    if (!st || !st.id || !App.store || !App.store.getStory) { S.renderReaderComments([]); return; }
    App.store.getStory(st.id).then(function (s) { S.renderReaderComments((s && s.meta && s.meta.comments) || []); }).catch(function () { S.renderReaderComments([]); });
  }
 S.refreshReaderComments = refreshReaderComments;

  function addReaderComment() {
    var st = App.state.lastStory;
    var ta = getEl('readerCommentInput');
    if (!st || !st.id) { U.toast(App.t('readerNoStory'), 'error'); return; }
    var txt = ta ? (ta.value || '').trim() : '';
    if (!txt) return;
    var paras = document.querySelectorAll('#storiesViewText .md-para');
    var cur = document.querySelector('#storiesViewText .md-para.reading');
    var para = cur ? Array.prototype.indexOf.call(paras, cur) : 0;
    App.store.getStory(st.id).then(function (s) {
      var meta = (s && s.meta) || {};
      var comments = meta.comments || [];
      comments.push({ ts: Date.now(), text: txt, para: para });
      return App.store.saveStoryMeta(st.id, { comments: comments });
    }).then(function () {
      if (ta) ta.value = '';
      S.refreshReaderComments();
      U.toast(App.t('commentAdded'), 'success', 2500);
    }).catch(function (e) { U.toast(String((e && e.message) || e), 'error'); });
  }
 S.addReaderComment = addReaderComment;

  function deleteReaderComment(idx) {
    var st = App.state.lastStory;
    if (!st || !st.id) return;
    App.store.getStory(st.id).then(function (s) {
      var comments = ((s && s.meta && s.meta.comments) || []).slice();
      comments.splice(idx, 1);
      return App.store.saveStoryMeta(st.id, { comments: comments });
    }).then(S.refreshReaderComments).catch(function (e) { U.toast(String((e && e.message) || e), 'error'); });
  }
 S.deleteReaderComment = deleteReaderComment;

  /* التصدير: Markdown الخام أو نص خالص (الترقيم والفراغات محفوظة عبر toPlainText) */
  function exportStoryFile(kind) {
    var st = App.state.lastStory;
    if (!st || !st.story) { U.toast(App.t('aiNeedText'), 'error'); return; }
    var content = kind === 'txt' ? App.md.toPlainText(st.story) : String(st.story);
    var base = (st.title || 'story').replace(/[\\/:*?"<>|]+/g, '').trim() || 'story';
    var name = base + (kind === 'txt' ? '.txt' : '.md');
    if (S.isTauri()) {
      return window.__TAURI__.core.invoke('save_export_file', { fileName: name, contents: content }).then(function (p) {
        U.toast(App.t('exportedOkFile') + ' — ' + p, 'success', 9000);
      }).catch(function (e2) { U.toast(String((e2 && e2.message) || e2), 'error'); });
    }
    if (window.FlashkiAndroid && typeof window.FlashkiAndroid.saveExportFile === 'function') {
      var b64 = btoa(unescape(encodeURIComponent(content)));
      var saved = window.FlashkiAndroid.saveExportFile(name, b64);
      U.toast(saved ? (App.t('exportedOkFile') + ' — ' + saved) : (App.t('importFailed') || 'فشل الحفظ'), saved ? 'success' : 'error');
      return;
    }
    var blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    U.toast(App.t('exportedOk'), 'success');
  }
 S.exportStoryFile = exportStoryFile;

  /* الاستيراد: ملف md/txt → قصة جديدة في المكتبة الدائمة ثم فتحها */
  function importStoryFile(file) {
    var reader = new FileReader();
    reader.onerror=()=>U.toast('تعذّرت قراءة الملف. جرّب ملف TXT أو Markdown بترميز UTF-8.','error');
    reader.onload = function () {
      var text = String(reader.result || '').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
      if(text.includes('\0')){U.toast('اختر ملف TXT أو Markdown بترميز UTF-8.','error');return;}
      if (!text.trim()) { U.toast(App.t('importFailed') || 'الملف فارغ', 'error'); return; }
      var fmt = /\.(md|markdown)$/i.test(file.name || '') ? 'md' : 'txt';
      var title = (file.name || '').replace(/\.(md|markdown|txt)$/i, '') || App.t('importedStory');
      var h = /^#{1,6}\s+(.+)$/m.exec(text);
      if (h) title = h[1].trim();
      if(App.storyWork?.importText){
        App.storyWork.importText(text,title,fmt).catch(()=>U.toast('تعذّر استيراد الملف. تحقق من الترميز ومساحة التخزين.','error'));
        return;
      }
      var id = U.uid();
      App.store.saveStory({ id: id, title: title, content: text, fmt: fmt, createdAt: Date.now(), updatedAt: Date.now(), meta: { source: 'import' }, source: 'import' })
        .then(function () { return App.store.recentFromLibrary(); })
        .then(function (recent) {
          App.state.recentStories = recent;
          if (App.render.renderRecentStories) App.render.renderRecentStories();
          S.openRecentStory(id);
          U.toast(App.t('importedOk'), 'success', 4000);
        })
        .catch(function (e) { U.toast('فشل استيراد القصة: ' + String((e && e.message) || e), 'error', 6000); });
    };
    reader.readAsText(file);
  }
 S.importStoryFile = importStoryFile;


  /* (+19ب) التمرير في وضع القراءة: الشريط العلوي يختفي نزولاً ويظهر صعوداً */
  (function () {
    var lastY = 0;
    function bindScroll() {
      var el = document.getElementById('content');
      if (!el || el._zenScrollBound) return;
      el._zenScrollBound = true;
      el.addEventListener('scroll', function () {
        var b = document.body;
        if (!b.classList.contains('reading-zen')) {
          if (b.classList.contains('tb-hidden')) b.classList.remove('tb-hidden');
          lastY = el.scrollTop;
          return;
        }
        var y = el.scrollTop;
        if (y > lastY + 6 && y > 90) b.classList.remove('tb-hidden');
        else if (y < lastY - 6 || y <= 90) b.classList.remove('tb-hidden');
        lastY = y;
      }, { passive: true });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindScroll);
    else bindScroll();
  })();


  /* (+19ب) ربط قائمتَي الخطوط في الإعدادات */
  (function () {
    function bindFonts() {
      ['fontArSelect', 'fontLatinSelect'].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el || el._fontBound) return;
        el._fontBound = true;
        el.addEventListener('change', function () {
          var a = document.getElementById('fontArSelect');
          var l = document.getElementById('fontLatinSelect');
          App.state.settings.fontAr = (a && a.value) || 'readex';
          App.state.settings.fontLatin = (l && l.value) || 'inter';
          S.applyTheme();
          S.persistSettings();
        });
      });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindFonts);
    else bindFonts();
  })();


  /* (+20) ربط قائمة وضع الترجمة */
  (function () {
    function bindTm() {
      var el = document.getElementById('transModeSelect');
      if (!el || el._tmBound) return;
      el._tmBound = true;
      var gap=getEl('rxGap');if(gap)gap.oninput=function(){S.readerSet('gap',+gap.value);};
      el.addEventListener('change', function () { S.setTransMode(el.value); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindTm);
    else bindTm();
  })();


  /* ═════════ المهمة 20: ربط القارئ بالمفردات والصوت والتوليد ═════════ */

  /* (+20) تجريد رموز التنسيق قبل النطق أو المطابقة — النص الأصلي يبقى كما هو */
  function stripMdTokens(s) {
    return String(s || '')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*(?:>\s?)+/gm, '')
      .replace(/(\*\*|__|~~|==|`)/g, '')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1$2')
      .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1$2')
      .trim();
  }
 S.stripMdTokens = stripMdTokens;


  /* (+20) موقع عبارة في النص: رقم الفقرة + فهرس الجملة + نص الجملة.
     فهرس الجملة يتبع قائمة جمل القصة المحفوظة وفق 12 (pairs) حين تتوفر
     كي يتطابق مع الترجمة والنطق المجمّع — والعنوان/القوائم لا يزيحه */
  function locateInStory(storyText, phrase, skip, pairs) {
    var raw = String(storyText || '');
    if (!raw || !phrase) return null;
    var found = -1, from = 0;
    var n = Math.max(0, parseInt(skip, 10) || 0);
    for (var k = 0; k <= n; k++) {
      found = raw.indexOf(phrase, from);
      if (found < 0) break;
      from = found + phrase.length;
    }
    if (found < 0) found = raw.indexOf(phrase);
    if (found < 0) return null;
    var para = raw.slice(0, found).split(/\n+/).length - 1;
    var si = 0, sen = '';
    if (pairs && pairs.length) {
      for (var i = 0; i < pairs.length; i++) {
        var clean = S.stripMdTokens((pairs[i] && pairs[i].target) || '');
        if (clean && clean.indexOf(phrase) >= 0) { si = i; sen = pairs[i].target || ''; break; }
      }
    }
    if (!sen) {
      var sents = (App.render && App.render.splitIntoSentences) ? App.render.splitIntoSentences(raw) : raw.split(/(?<=[.!?؟…])\s+/);
      var acc = 0;
      for (var j = 0; j < sents.length; j++) {
        if (acc + sents[j].length >= found) { sen = sents[j]; break; }
        acc += sents[j].length + 1;
      }
    }
    sen = (sen || '').trim() || phrase;
    return { para: para, si: si, sentence: sen, cleanSentence: S.stripMdTokens(sen) };
  }
 S.locateInStory = locateInStory;


  /* (+20) سجل القراءة والتلميحات — خارج أحداث الاسترجاع تماماً:
     يُكتب في meta القصة (readLog) ولا يمس جدول المراجعات ولا مواعيد البطاقات */
  function logRead(type, data) {
    var st = App.state.lastStory;
    if (!st || !st.id || !App.store || !App.store.saveStoryMeta) return;
    try {
      var entry = { t: Date.now(), type: String(type) };
      if (data && typeof data === 'object') entry.d = data;
      var log = (Array.isArray(st.readLog) ? st.readLog : []).slice(-199);
      log.push(entry);
      st.readLog = log;
      App.store.saveStoryMeta(st.id, { readLog: log }).catch(function (e0) { console.warn('read log failed', e0); });
    } catch (e0) {}
  }
 S.logRead = logRead;


  /* (+20) ترجمة العبارة من ترجمات القصة المحفوظة وفق 12 — بلا قاموس عام:
     مطابقة مباشرة في قاموس القصة ← كلمة بكلمة من القاموس نفسه ← مفردات القصة */
  function phraseSavedMeaning(st, phrase) {
    if (!st || !phrase) return '';
    var raw = String(phrase).trim();
    var low = raw.toLowerCase();
    if (st.wordTranslations && st.wordTranslations[low]) return st.wordTranslations[low];
    var exact=(st.vocabulary||[]).find(function(v){return (v.word||'').toLowerCase()===low;});
    if(exact && exact.meaning)return exact.meaning;
    var words = raw.split(/\s+/);
    if (words.length > 1) {
      var parts = words.map(function (w) { return S.lookupWordTranslation(st, w) || ''; });
      if (parts.length && parts.every(function (x) { return x; })) return parts.join(' ');
    } else {
      var one = S.lookupWordTranslation(st, raw);
      if (one) return one;
    }
    if (st.vocabulary && st.vocabulary.length) {
      var m = st.vocabulary.filter(function (v) {
        var vw = (v.word || '').toLowerCase();
        return vw && (low.indexOf(vw) >= 0 || vw.indexOf(low) >= 0);
      })[0];
      if (m && m.meaning) return m.meaning;
    }
    return '';
  }
 S.phraseSavedMeaning = phraseSavedMeaning;


  function storySentencePairs(st) {
    return (st && st.sentences && st.sentences.length) ? st.sentences : (App.render && App.render.pairStorySentences && st ? App.render.pairStorySentences(st) : []);
  }
 S.storySentencePairs = storySentencePairs;


  /* (+20) نافذة العبارة المحددة بـ Markdown (غامق/مائل): الجملة والمعنى والموضع */
  function openPhrasePopover(el) {
    var phrase = (el.getAttribute('data-phrase') || el.textContent || '').trim();
    if (!phrase || phrase.length < 2) return;
    var st = App.state.lastStory;
    var occ = parseInt(el.getAttribute('data-occ'), 10) || 0;
    var pairs = S.storySentencePairs(st);
    var loc = (el && el._selectionContext) || S.locateInStory(st ? st.story : '', phrase, occ, pairs) || { para: 0, si: 0, sentence: phrase, cleanSentence: S.stripMdTokens(phrase) };
    S.currentSelectedWord = phrase;
    S.currentWordElement = el;
    S.currentSelectedSentence = loc.cleanSentence;
    var native = pairs[loc.si] ? (pairs[loc.si].native || '') : '';
    var meaning = S.phraseSavedMeaning(st, phrase);
    var norm = S.normStoryWord(phrase);
    var existing = (norm && norm.length >= 2) ? App.state.cards.filter(function (c) {
      return S.normStoryWord(c.front || '') === norm;
    })[0] || null : null;

    var pop = getEl('storyWordPopover');
    if (!pop) return;
    var deckOpts = ['<option value="picks">' + U.esc(App.t('storyPicksDeck') || 'المختار من القصص') + '</option>']
      .concat((App.state.decks || []).filter(function (d) { return d && d.id && !d.deletedAt; }).map(function (d) {
        return '<option value="' + U.esc(d.id) + '">' + U.esc(d.name || '') + '</option>';
      }));
    pop.innerHTML =
      '<div class="story-pop-head">' +
        '<span class="story-pop-word" dir="auto">' + U.esc(phrase) + '</span>' +
        '<span class="story-pop-head-actions">' +
          '<button type="button" class="story-pop-speak" id="phraseSpeakBtn" title="' + (App.t('storyPopListen') || 'استمع إلى الجملة') + '" aria-label="' + (App.t('storyPopListen') || 'استمع إلى الجملة') + '">' +
            '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>' +
          '</button>' +
          '<button type="button" class="story-pop-close" id="closeStoryPopBtn">×</button>' +
        '</span>' +
      '</div>' +
      '<div id="storyPopBody">' +
        (meaning
          ? '<div class="story-pop-meaning"><span class="story-pop-meaning-label">💡 ' + (App.t('translationLbl') || 'الترجمة') + '</span><span class="story-pop-meaning-val" dir="auto">' + U.esc(meaning) + '</span></div>'
          : '<div class="story-pop-meaning story-pop-none">' + (App.t('phraseNoMeaning') || 'لا توجد ترجمة محفوظة لهذه العبارة — يمكن ترك المعنى فارغاً أو استخدام الترجمة بالذكاء الاصطناعي') + '</div>') +
        '<div class="story-pop-context">' +
          '<div class="story-pop-ctx-label">' + (App.t('sentenceLbl') || 'الجملة') + ' · ' + (App.t('paraLbl') || 'الفقرة') + ' ' + (loc.para + 1) + '</div>' +
          '<div class="story-pop-ctx-text" dir="auto">' + U.esc(loc.cleanSentence || phrase) + '</div>' +
          (native ? '<div class="story-pop-ctx-native" dir="auto">💬 ' + U.esc(native) + '</div>' : '') +
        '</div>' +
        '<input dir="auto" class="select-style" id="lrPhraseMeaning" aria-label="معنى العبارة" placeholder="معنى العبارة" value="'+U.esc(meaning)+'">' +
        '<button type="button" class="story-pop-btn" id="lrCopy">نسخ الجملة</button>' +
        '<select class="select-style" id="phraseDeckSelect" style="width:100%;margin-bottom:8px">' + deckOpts.join('') + '</select>' +
        '<button type="button" class="story-pop-btn" id="savePhraseCardBtn">' +
          '<svg viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>' +
          '<span>' + (App.t('phraseSave') || 'حفظ العبارة كبطاقة') + '</span></button>' +
        (existing ? '<button type="button" class="story-pop-btn story-pop-btn2" id="addPhraseExampleBtn"><span>' + (App.t('phraseAddExample') || 'أضف مثالاً من القصة للمعنى الموجود') + '</span></button>' : '') +
        ((App.state.settings && App.state.settings.apiKey) ? '<button type="button" class="story-pop-btn story-pop-btn2" id="phraseAiBtn"><span>' + (App.t('phraseAiTranslate') || 'ترجمة العبارة بالذكاء الاصطناعي') + '</span></button>' : '') +
      '</div>';
    pop.style.display = 'block';

    var copy = getEl('lrCopy');
    if(copy)copy.onclick=function(){
      if(navigator.clipboard)navigator.clipboard.writeText(loc.cleanSentence||phrase).then(function(){copy.textContent='تم النسخ ✓';}).catch(function(){copy.textContent='تعذّر النسخ';});
    };
    /* تحديد الموضع بقياس فعلي */
    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0, bottom: 0, left: 0 };
    var popWidth = pop.offsetWidth || 380, popHeight = pop.offsetHeight || 200;
    var top = rect.bottom + 8, left = rect.left;
    if (left + popWidth > window.innerWidth - 16) left = Math.max(16, window.innerWidth - popWidth - 16);
    if (left < 16) left = 16;
    if (top + popHeight > window.innerHeight - 16) top = Math.max(16, rect.top - popHeight - 8);
    pop.style.top = top + 'px';
    pop.style.left = left + 'px';
    S.logRead('phrase-open', { phrase: phrase, para: loc.para + 1, si: loc.si + 1 });
  }
 S.openPhrasePopover = openPhrasePopover;


  /* (+20) حفظ العبارة بنقرة واحدة — بلا أي استدعاء ذكاء اصطناعي:
     العبارة كما هي بلا فصل كلمات، والجملة الأصلية مثالاً، والمعنى من المحفوظ وفق 12،
     والموضع في الوسوم — بطاقة جديدة بلا مساس بمواعيد البطاقات الأخرى */
  function savePhraseCard() {
    var phrase = S.currentSelectedWord;
    var st = App.state.lastStory;
    if (!phrase || !st) return Promise.resolve();
    var el = S.currentWordElement;
    var occ = el && el.getAttribute ? (parseInt(el.getAttribute('data-occ'), 10) || 0) : 0;
    var pairs = S.storySentencePairs(st);
    var loc = (S.currentWordElement && S.currentWordElement._selectionContext) || S.locateInStory(st.story || '', phrase, occ, pairs) || { para: 0, si: 0, cleanSentence: S.stripMdTokens(phrase) };
    var native = pairs[loc.si] ? (pairs[loc.si].native || '') : '';
    var meaning = S.phraseSavedMeaning(st, phrase);
    var now = Date.now();
    var edited=getEl('lrPhraseMeaning');
    if(edited && edited.value.trim())meaning=edited.value.trim();
    var deckSel = getEl('phraseDeckSelect');
    var wanted = deckSel && deckSel.value && deckSel.value !== 'picks' ? deckSel.value : null;
    var deckReady = wanted
      ? Promise.resolve(wanted)
      : S.ensureStoryDeck(App.t('storyPicksDeck') || 'المختار من القصص');
    return deckReady.then(function (deckId) {
      var card = {
        id: U.uid(),
        deckId: deckId,
        front: phrase,              /* العبارة كاملة كما حددها المستخدم */
        back: meaning,
        example: loc.cleanSentence, /* الجملة الأصلية التي وردت فيها */
        exampleTranslation: native,
        source: 'story', tags: ['story', 'picks', String(st.id || ''), 'p' + (loc.para + 1) + '-s' + (loc.si + 1)],
        cefr: (App.state.profile && App.state.profile.cefrLevel) || 'B1',
        srs: App.srs.newState(now), /* بطاقة جديدة — لا تمس أي موعد قائم */
        createdAt: now,
        updatedAt: now
      };
      App.state.cards.push(card);
      return App.store.saveCard(card).then(function () {
        if (el && el.classList) el.classList.add('saved-card');
        S.logRead('phrase-save', { phrase: phrase, para: loc.para + 1, si: loc.si + 1, cardId: card.id });
        if (App.precache && App.precache.enqueueCard) App.precache.enqueueCard(card);
        var body = getEl('storyPopBody');
        if (body) body.innerHTML = '<div class="story-pop-success">✓ ' + (App.t('phraseSavedOk') || 'حُفظت العبارة كبطاقة') + '</div>';
        U.toast(App.t('phraseSavedOk') || 'حُفظت العبارة كبطاقة', 'success');
      });
    });
  }
 S.savePhraseCard = savePhraseCard;


  /* (+20) إضافة مثال (جملة القصة) لمعنى موجود — دون فصل الكلمات ولا تعديل موعد المراجعة */
  function addPhraseExampleToCard() {
    var phrase = S.currentSelectedWord;
    var st = App.state.lastStory;
    if (!phrase || !st) return Promise.resolve();
    var norm = S.normStoryWord(phrase);
    var card = (norm && norm.length >= 2) ? App.state.cards.filter(function (c) {
      return S.normStoryWord(c.front || '') === norm;
    })[0] : null;
    if (!card) return Promise.resolve();
    var occ = S.currentWordElement && S.currentWordElement.getAttribute ? (parseInt(S.currentWordElement.getAttribute('data-occ'), 10) || 0) : 0;
    var pairs = S.storySentencePairs(st);
    var loc = (S.currentWordElement && S.currentWordElement._selectionContext) || S.locateInStory(st.story || '', phrase, occ, pairs) || { para: 0, si: 0, cleanSentence: S.stripMdTokens(phrase) };
    var sen = loc.cleanSentence;
    var ex = String(card.example || '');
    if (sen && ex.indexOf(sen) >= 0) { U.toast(App.t('exampleAlready') || 'الجملة موجودة مسبقاً كمثال لهذه البطاقة', 'info'); return Promise.resolve(); }
    var native = pairs[loc.si] ? (pairs[loc.si].native || '') : '';
    card.example = ex ? (ex + '\n' + sen) : sen;
    if (native) {
      var tr = String(card.exampleTranslation || '');
      if (tr.indexOf(native) < 0) card.exampleTranslation = tr ? (tr + '\n' + native) : native;
    }
    card.updatedAt = Date.now(); /* srs وموعد المراجعة كما هما تماماً */
    return App.store.saveCard(card).then(function () {
      S.logRead('example-add', { cardId: card.id, phrase: phrase });
      U.toast(App.t('exampleAddedOk') || 'أُضيف مثال الجملة دون تغيير موعد المراجعة', 'success');
      var body = getEl('storyPopBody');
      if (body) body.innerHTML = '<div class="story-pop-success">✓ ' + (App.t('exampleAddedOk') || 'أُضيف المثال') + '</div>';
    });
  }
 S.addPhraseExampleToCard = addPhraseExampleToCard;


  /* (+20) ترجمة عبارة بالذكاء الاصطناعي عند الطلب فقط — الفشل لا يقطع القراءة المحلية */
  function phraseAiTranslate() {
    var phrase = S.currentSelectedWord;
    if (!phrase) return;
    if (!App.ai || !App.ai.translateSentencesOnly) { U.toast(App.t('aiFailLocal') || 'تعذر الاتصال — القراءة تعمل محلياً', 'error'); return; }
    var originalStory=App.state.lastStory;
    App.ai.translateSentencesOnly([phrase]).then(function (arr) {
      if(originalStory!==App.state.lastStory||S.currentSelectedWord!==phrase)return;
      var meaning = (arr && arr[0]) || '';
      if (!meaning) throw new Error('empty');
      var st = App.state.lastStory;
      if (st) {
        if (!st.wordTranslations) st.wordTranslations = {};
        st.wordTranslations[String(phrase).toLowerCase()] = meaning;
        try { localStorage.setItem('flashki_last_story', JSON.stringify(st)); } catch (e0) {}
        if (st.id && App.store && App.store.saveStoryMeta) {
          App.store.saveStoryMeta(st.id, { wordTranslations: st.wordTranslations }).catch(function (e0) {});
        }
      }
      if (S.currentWordElement) S.openPhrasePopover(S.currentWordElement);
    }).catch(function () {
      U.toast(App.t('aiFailLocal') || 'تعذر الاتصال — القراءة تعمل محلياً كما هي', 'error', 5000);
    });
  }
 S.phraseAiTranslate = phraseAiTranslate;


  /* (+20) تمييز الجمل داخل العرض المنسق: تغليف مقاطع الجمل + تعليم العبارات المميزة */
  function annotateReaderDom(container, story) {
    try {
      if (!container || !story || !container.querySelectorAll) return;
      var raw = String(story.story || '');
      /* العبارات: strong/em هي آلية التحديد بـ Markdown */
      var occ = {};
      Array.prototype.forEach.call(container.querySelectorAll('.md-strong, .md-em'), function (el) {
        var phrase = (el.textContent || '').trim();
        if (!phrase || phrase.length < 2) return;
        occ[phrase] = occ[phrase] || 0;
        var o = occ[phrase];
        occ[phrase]++;
        var loc = S.locateInStory(raw, phrase, o);
        if (!loc) return;
        el.classList.add('story-phrase');
        el.setAttribute('data-phrase', phrase);
        el.setAttribute('data-occ', String(o));
        el.setAttribute('data-si', String(loc.si));
        el.setAttribute('data-para', String(loc.para));
      });
      /* الجمل: أغلفة بفهرس قائمة الجمل المحفوظة — العناوين والجمل غير المحفوظة بلا غلاف */
      if (container.getAttribute && container.getAttribute('data-t20') === '1') return;
      if (container.setAttribute) container.setAttribute('data-t20', '1');
      var pairs = S.storySentencePairs(story);
      var cursor = 0;
      Array.prototype.forEach.call(container.querySelectorAll('.md-para, .md-h, .md-quote, .md-li, .md-vocab, .md-dl'), function (block) {
        if (block.querySelector('.story-sentence')) return;
        cursor = annotateBlockSentences(block, cursor, pairs);
      });
    } catch (e0) { console.warn('annotate failed', e0); }

    function annotateBlockSentences(block, cursor, pairs) {
      var full = block.textContent || '';
      if (!full.trim()) return cursor;
      var textNodes = [];
      (function walk(n) {
        for (var i = 0; i < n.childNodes.length; i++) {
          var c = n.childNodes[i];
          if (c.nodeType === 3) textNodes.push(c);
          else if (c.nodeType === 1) walk(c);
        }
      })(block);
      if (!textNodes.length) return 0;
      var offsets = [], acc = 0;
      textNodes.forEach(function (tn) { offsets.push(acc); acc += (tn.nodeValue || '').length; });
      var parts = (App.render && App.render.splitIntoSentences ? App.render.splitIntoSentences(full) : full.split(/(?<=[.!?؟…])\s+/))
        .filter(function (x) { return String(x).trim(); });
      if (!parts.length) return cursor;
      var bounds = [], cur = 0;
      parts.forEach(function (pt) {
        var idx = full.indexOf(pt, cur);
        if (idx < 0) idx = cur;
        bounds.push({ start: idx, end: idx + pt.length });
        cur = idx + pt.length;
      });
      /* مطابقة كل جملة الكتلة مع قائمة الجمل المحفوظة (بعد تجريد التنسيق) */
      var siByPart = [];
      parts.forEach(function (pt, pi) {
        var clean = S.stripMdTokens(pt);
        var hit = -1;
        for (var i = cursor; i < (pairs || []).length; i++) {
          var pClean = S.stripMdTokens((pairs[i] && pairs[i].target) || '');
          if (!pClean) continue;
          if (pClean === clean || (clean.length > 12 && pClean.indexOf(clean) >= 0)) { hit = i; break; }
        }
        siByPart.push(hit);
        if (hit >= 0) cursor = hit + 1;
      });
      textNodes.forEach(function (tn, ti) {
        var v = tn.nodeValue || '';
        if (!v.trim()) return;
        var nStart = offsets[ti], nEnd = nStart + v.length;
        var pieces = [];
        bounds.forEach(function (b, bi) {
          var s0 = Math.max(nStart, b.start), e0 = Math.min(nEnd, b.end);
          if (e0 <= s0) return;
          pieces.push({ text: v.slice(s0 - nStart, e0 - nStart), si: siByPart[bi] });
        });
        if (!pieces.length) return;
        var fr = document.createDocumentFragment();
        var last = 0;
        var anyWrapped = false;
        pieces.forEach(function (pc) {
          var seg = v.indexOf(pc.text, last);
          if (seg < 0) seg = last;
          if (seg > last) fr.appendChild(document.createTextNode(v.slice(last, seg)));
          if (pc.si >= 0) {
            var sp = document.createElement('span');
            sp.className = 'story-sentence';
            sp.setAttribute('data-si', String(pc.si));
            sp.textContent = pc.text;
            fr.appendChild(sp);
            anyWrapped = true;
          } else {
            fr.appendChild(document.createTextNode(pc.text));
          }
          last = seg + pc.text.length;
        });
        if (last < v.length) fr.appendChild(document.createTextNode(v.slice(last)));
        if (anyWrapped) tn.parentNode.replaceChild(fr, tn);
      });
      return cursor;
    }
  }
 S.annotateReaderDom = annotateReaderDom;


  /* (+20) الاستماع المتسلسل: جملة بعد جملة بتمييز الجملة الحالية — رموز التنسيق تُجرد قبل النطق */
  var seqStory = { playing: false, token: 0, idx: -1 };
 S.seqStory = seqStory;

  function clearSentenceHighlight() {
    try {
      Array.prototype.forEach.call(document.querySelectorAll('.sentence-playing'), function (el) { el.classList.remove('sentence-playing'); });
    } catch (e0) {}
  }
 S.clearSentenceHighlight = clearSentenceHighlight;

  function highlightSentenceSi(si) {
    S.clearSentenceHighlight();
    try {
      var els = document.querySelectorAll('.story-sentence[data-si="' + si + '"]');
      Array.prototype.forEach.call(els, function (el) {
        el.classList.add('sentence-playing');
        if (el.scrollIntoView) { try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e1) {} }
      });
    } catch (e0) {}
  }
 S.highlightSentenceSi = highlightSentenceSi;

  function stopSequential() {
    S.seqStory.playing = false;
    S.seqStory.token++;
    S.seqStory.idx = -1;
    try { App.tts.cancel(); } catch (e0) {}
    S.clearSentenceHighlight();
    var btn = getEl('sequentialTtsBtn');
    if (btn) btn.classList.remove('active');
    var lbl = getEl('sequentialTtsLabel');
    if (lbl) lbl.textContent = App.t('seqListen') || 'استماع متسلسل';
  }
 S.stopSequential = stopSequential;

  function playSequentialStory() {
    var st = App.state.lastStory;
    if (!st) return;
    if (S.seqStory.playing) { S.stopSequential(); return; }
    S.stopStoryAudio();
    var pairs = S.storySentencePairs(st);
    var targets = pairs.map(function (p) { return S.stripMdTokens(p.target || ''); }).filter(function (x) { return x; });
    if (!targets.length) { U.toast(App.t('aiNeedText') || 'لا يوجد نص', 'error'); return; }
    S.seqStory.playing = true;
    var my = ++S.seqStory.token;
    var btn = getEl('sequentialTtsBtn');
    if (btn) btn.classList.add('active');
    var lbl = getEl('sequentialTtsLabel');
    if (lbl) lbl.textContent = App.t('seqStop') || 'إيقاف الاستماع';
    S.logRead('listen-seq', { count: targets.length });
    function next(i) {
      if (!S.seqStory.playing || S.seqStory.token !== my) return;
      if (i >= targets.length) {
        S.stopSequential();
        U.toast(App.t('seqDone') || 'انتهى الاستماع المتسلسل ✓', 'info');
        return;
      }
      S.seqStory.idx = i;
      S.highlightSentenceSi(i);
      function onSegment(ev) {
        if (!S.seqStory.playing || S.seqStory.token !== my) return;
        if (ev === 'error') { S.stopSequential(); U.toast(App.t('ttsFailed') || 'تعذر النطق','error'); return; }
        if (ev === 'end') setTimeout(function () { next(i + 1); }, 250);
      }
      function fallback(){if(S.seqStory.playing && S.seqStory.token===my)App.tts.speak(targets[i],'front',onSegment);}
      if(st.id && !st.audioEdited && App.speech?.playStorySentence){
        App.speech.playStorySentence(st.id,{tx:targets[i]},onSegment).then(function(ok){if(!ok)fallback();},fallback);
      }else fallback();
    }
    next(0);
  }
 S.playSequentialStory = playSequentialStory;


  /* (+20) أوضاع الترجمة: مخفية / عند الضغط / أسفل الجملة / كاملة */
  function transMode() { return S.readerCfg().transMode || 'hidden'; }
 S.transMode = transMode;

  function setTransMode(m) {
    if (m === 'below' && S.transMode() !== 'below') S.readerCfg().lastTap = S.transMode();
    S.readerSet('transMode', m === 'full' ? 'word' : m);
    App.state.interlinearStoryMode = (m === 'below');
    App.render.renderStoriesView();
  }
 S.setTransMode = setTransMode;


  /* (+20) الترجمة عند الضغط: كشف ترجمة الجملة المحفوظة وفق 12 — بلا شبكة */
  function toggleClickNative(si, el) {
    if (S.transMode() !== 'click') return false;
    var st = App.state.lastStory;
    var pairs = S.storySentencePairs(st);
    var native = pairs[si] ? (pairs[si].native || '') : '';
    if (!native) return false;
    var blk = (el && el.closest) ? el.closest('.md-para, .md-h, .md-quote, .md-li, .md-vocab, .md-dl') : null;
    if (!blk) return true;
    var ex = blk.querySelector ? blk.querySelector('.story-click-native') : null;
    if (ex) { if (ex.remove) ex.remove(); return true; } /* الضغط مجدداً يخفيها */
    var d = document.createElement('div');
    d.className = 'story-click-native';
    var pr = App.state.profile || {};
    d.setAttribute('dir', (pr.nativeLang === 'ar' || pr.nativeLang === 'ur' || pr.nativeLang === 'fa') ? 'rtl' : 'ltr');
    d.textContent = '💬 ' + native;
    blk.appendChild(d);
    S.logRead('hint', { si: si + 1 });
    return true;
  }
 S.toggleClickNative = toggleClickNative;


  /* (+20) الجمل المتبقية بلا ترجمة محفوظة — تُطلب كلها بطلب واحد لا يعيد ما هو محفوظ */
  function missingSentenceCount() {
    var st = App.state.lastStory;
    if (!st) return 0;
    return S.storySentencePairs(st).filter(function (p) { return p.target && !(p.native || '').trim(); }).length;
  }
 S.missingSentenceCount = missingSentenceCount;

  function translateMissingSentences() {
    var st = App.state.lastStory;
    if(st && App.reading?.bundled(st)) return App.reading.repair(st);
    if (!st) return;
    var pairs = S.storySentencePairs(st).map(function (p) { return { target: p.target, native: p.native || '' }; });
    var missing = [];
    pairs.forEach(function (p) {
      var t = S.stripMdTokens(p.target || '');
      if (t && !(p.native || '').trim() && missing.indexOf(t) < 0) missing.push(t);
    });
    if (!missing.length) { U.toast(App.t('translateMissingNone') || 'كل جمل القصة مترجمة محفوظاً', 'info'); return; }
    if (!App.ai || !App.ai.translateSentencesOnly) { U.toast(App.t('aiFailLocal') || 'تعذر الاتصال — القراءة تعمل محلياً', 'error'); return; }
    U.toast((App.t('translatingN') || 'جاري ترجمة {n} جملة…').replace('{n}', String(missing.length)), 'info');
    var revision = st.story;
    var actionBtn=getEl('translateMissingBtn');
    if(actionBtn) actionBtn.disabled=true;
    return App.ai.translateSentencesOnly(missing).then(function (arr) {
      if(st !== App.state.lastStory || revision !== st.story)return;
      (arr || []).forEach(function (tr, i) {
        var t = missing[i];
        if (!tr) return;
        pairs.forEach(function (p) {
          if (!(p.native || '').trim() && S.stripMdTokens(p.target || '') === t) p.native = tr;
        });
      });
      if(App.reading) App.reading.persist(st,{sentences:pairs});
      else st.sentences=pairs;
      if(App.state.lastView==='stories' && getEl('viewStoriesReader')?.style.display!=='none' && getEl('storiesEditCard')?.style.display!=='block'){
        if(S.transMode()!=='below')S.setTransMode('below');
        else App.render.renderStoriesView();
      }
    }).catch(function () {
      U.toast(App.t('aiFailLocal') || 'تعذر الاتصال — القراءة تعمل محلياً كما هي', 'error', 5000);
    }).finally(function(){ if(actionBtn) actionBtn.disabled=false; });
  }
 S.translateMissingSentences = translateMissingSentences;


  /* (+20) عند تعديل نص القصة: الترجمات المحفوظة تبقى للجمل غير المتغيرة — المتغير فقط يُعاد */
  function mergeSavedSentences(oldPairs, newText) {
    var dict = Object.create(null);
    (oldPairs || []).forEach(function (p) {
      var t = S.stripMdTokens(p.target || '');
      if (t && (p.native || '').trim()) dict[t] = p;
    });
    var sents = (App.render && App.render.splitIntoSentences) ? App.render.splitIntoSentences(String(newText || '')) : String(newText || '').split(/(?<=[.!?؟…])\s+/);
    return sents.map(function (s0) {
      var t = String(s0 || '').trim();
      if (!t) return null;
      var prev=dict[S.stripMdTokens(t)];return { target:t, native:prev?.native||'', overrides:prev?.overrides };
    }).filter(Boolean);
  }
 S.mergeSavedSentences = mergeSavedSentences;


  /* ═════════ (+21) أسئلة الفهم وإعادة السرد في نهاية كل قصة ═════════
     · قسماً قابلاً للطي «هل فهمت القصة؟» بعد آخر فقرة — مطوّى افتراضياً، لا يقاطع
       القراءة ولا نطق القصة (خارج نص القصة وقائمة الجمل الصوتية كلياً).
     · التوليد بطلب واحد مجمع (تجميع 12): أسئلة قصة جديدة تعود في حقل questions
       المنفصل عن Markdown، والقصص القديمة/المستوردة بطلب عند الضغط بعد إذن إرسال النص.
     · التخزين محلي في meta القصة (المكتبة الدائمة → النسخ الاحتياطي والاستعادة) حسب
       معرّف القصة وإصدار النص — لا طلب مكرر عند كل فتح، والقصة تُحفظ حتى عند فشل الأسئلة.
     · نص القصة مادة قراءة فقط: لا أحداث استرجاع ولا لمس لمواعيد البطاقات إطلاقاً. ═════════ */

  /* بصمة إصدار النص — دjb2 محلي حتمي: التعديل يغيّر البصمة فيُعلَّم الأسئلة قديمة */
  function storyTextVersion(text) {
    var t = String(text || '').replace(/\r\n/g, '\n').trim();
    var h = 5381;
    for (var i = 0; i < t.length; i++) { h = ((Math.imul(h, 33) + t.charCodeAt(i)) >>> 0); }
    return 'v' + h.toString(36) + '-' + t.length.toString(36);
  }
 S.storyTextVersion = storyTextVersion;


  var SQ_KIND_LABEL = { idea: 'sqKindIdea', detail: 'sqKindDetail', retell: 'sqKindRetell', inference: 'sqKindInference' };
 S.SQ_KIND_LABEL = SQ_KIND_LABEL;

  var SQ_DRAFT_MS = 700;
 S.SQ_DRAFT_MS = SQ_DRAFT_MS;

  var sqUi = { open: false, hideText: false, storyId: null, generating: false };
 S.sqUi = sqUi;


  /* سجل أسئلة القصة: meta.questions (جاهز/فاشل + أرشيف النسخ القديمة بإجاباتها) */
  function sqRecordOf(st) {
    if (!st) return null;
    var m = st.meta || {};
    if (m.questions && typeof m.questions === 'object') return m.questions;
    /* قصة مولّدة الآن: أسئلة حقل questions لم تُحفظ في meta بعد */
    if (Array.isArray(st.questions) && st.questions.length && st.story) {
      return { textVersion: S.storyTextVersion(st.story), status: 'ready', questions: st.questions, createdAt: st.createdAt || Date.now(), archived: [] };
    }
    return null;
  }
 S.sqRecordOf = sqRecordOf;

  function sqAttemptsOf(st) {
    if (!st) return {};
    var m = st.meta || {};
    return (m.qAttempts && typeof m.qAttempts === 'object') ? m.qAttempts : {};
  }
 S.sqAttemptsOf = sqAttemptsOf;

  function sqEnsureRuntimeMeta(st) {
    if (!st) return null;
    if (!st.meta || typeof st.meta !== 'object') st.meta = {};
    return st.meta;
  }
 S.sqEnsureRuntimeMeta = sqEnsureRuntimeMeta;

  /* كتابة meta واحدة مدموجة — بلا سباق كتابتين متتاليتين على نفس الصف */
  function sqPersistMeta(st, patch) {
    if (!st || !st.id || !App.store || !App.store.saveStoryMeta) return;
    var m = S.sqEnsureRuntimeMeta(st);
    Object.keys(patch || {}).forEach(function (k) { m[k] = patch[k]; });
    App.store.saveStoryMeta(st.id, patch).catch(function (e) { console.warn('story questions meta save failed', e); });
  }
 S.sqPersistMeta = sqPersistMeta;


  /* فقرات القصة (لعرض الفقرة الداعمة عند الكشف) */
  function sqStoryParas(storyText) {
    return String(storyText || '').replace(/\r\n/g, '\n').split(/\n\s*\n+/)
      .map(function (x) { return x.trim(); }).filter(Boolean);
  }
 S.sqStoryParas = sqStoryParas;


  function sqAnsweredCount(questions, attempts) {
    var n = 0;
    (questions || []).forEach(function (q) {
      var a = attempts[q.id];
      if (a && (a.understood === true || a.type === 'skip' || a.revealed)) n++;
    });
    return n;
  }
 S.sqAnsweredCount = sqAnsweredCount;


  /* إعادة بناء قائمة الأسئلة داخل القسم — كل الحالات من السجل المحلي بلا شبكة */
  function sqRenderList(st, record, attempts) {
    var host = getEl('storyQuestionsList');
    if (!host) return;
    var isStale = record && record.textVersion !== S.storyTextVersion(st.story);
    var qs = (record && Array.isArray(record.questions)) ? record.questions : [];
    if (!qs.length) { host.innerHTML = ''; return; }
    var paras = S.sqStoryParas(st.story);
    var isTargetRtl = ((App.state.profile || {}).targetLang === 'ar');
    var qDir = isTargetRtl ? 'rtl' : 'ltr';
    var nDir = !isTargetRtl ? 'rtl' : 'ltr';
    host.innerHTML = qs.map(function (q, qi) {
      var a = attempts[q.id] || {};
      var kindLabel = App.t(S.SQ_KIND_LABEL[q.kind] || 'sqKindDetail');
      var staleMark = isStale ? '<span class="story-q-stale-mark">' + U.esc(App.t('sqOldVersion')) + '</span>' : '';
      var acceptHtml = (q.accept || []).map(function (p0) { return '<li>' + U.esc(p0) + '</li>'; }).join('');
      var evPara = parseInt(q.evidencePara, 10);
      var evText = (!isNaN(evPara) && evPara >= 1 && paras[evPara - 1]) ? paras[evPara - 1] : '';
      var oralOpen = a.type === 'oral' && a.understood == null && !a.revealed;
      var oralNote = '';
      if (a.understood === true) oralNote = '<div class="story-q-state story-q-ok">' + U.esc(App.t('sqUnderstoodSaved')) + '</div>';
      else if (a.understood === false) oralNote = '<div class="story-q-state story-q-no">' + U.esc(App.t('sqNotUnderstoodSaved')) + '</div>';
      else if (a.type === 'skip') oralNote = '<div class="story-q-state">' + U.esc(App.t('sqSkipSaved')) + '</div>';
      var hideStoryBtn = q.kind === 'retell'
        ? '<button type="button" class="story-q-btn" data-sq-action="hide-story">' + U.esc(App.t(S.sqUi.hideText ? 'sqShowStory' : 'sqHideStory')) + '</button>' : '';
      var oralBtnLabel = a.type === 'oral' ? App.t('sqSelfAssess') : App.t('sqOral');
      return '<div class="story-q" data-qid="' + U.esc(q.id) + '">' +
        '<div class="story-q-head">' +
          '<span class="story-q-kind story-q-kind-' + U.esc(q.kind) + '">' + U.esc(kindLabel) + '</span>' +
          (q.goal ? '<span class="story-q-goal" title="' + U.esc(q.goal) + '">' + U.esc(App.t('sqGoalBadge')) + '</span>' : '') +
          staleMark +
        '</div>' +
        '<div class="story-q-text" dir="' + qDir + '">' + U.esc(q.q) + '</div>' +
        (q.native ? '<button type="button" class="story-q-native-toggle' + (a.nativeShown ? ' open' : '') + '" data-sq-action="native">' +
          U.esc(App.t(a.nativeShown ? 'sqNativeHide' : 'sqNativeShow')) + '</button>' +
          (a.nativeShown ? '<div class="story-q-native" dir="' + nDir + '">' + U.esc(q.native) + '</div>' : '') : '') +
        '<div class="story-q-answer">' +
          (a.type === 'skip'
            ? ''
            : '<textarea class="story-q-input" rows="3" dir="' + qDir + '" placeholder="' + U.esc(App.t('sqAnswerPh')) + '">' + U.esc(a.text || '') + '</textarea>') +
          '<div class="story-q-actions">' +
            '<button type="button" class="story-q-btn" data-sq-action="oral">' + U.esc(oralBtnLabel) + '</button>' +
            '<button type="button" class="story-q-btn" data-sq-action="skip">' + U.esc(App.t('sqSkip')) + '</button>' +
            '<button type="button" class="story-q-btn" data-sq-action="reveal">' + U.esc(App.t('sqReveal')) + '</button>' +
            hideStoryBtn +
          '</div>' +
          (a.type === 'oral'
            ? '<div class="story-q-oral-panel"><span>' + U.esc(App.t('sqOralHint')) + '</span>' +
              '<button type="button" class="story-q-btn story-q-understood" data-sq-action="understood">' + U.esc(App.t('sqUnderstood')) + '</button>' +
              '<button type="button" class="story-q-btn story-q-notunderstood" data-sq-action="notunderstood">' + U.esc(App.t('sqNotUnderstood')) + '</button></div>'
            : '') +
          oralNote +
          (a.revealed
            ? '<div class="story-q-solution">' +
              '<div class="story-q-solution-title">' + U.esc(App.t('sqSolution')) + '</div>' +
              (q.goal ? '<div class="story-q-goal-text">' + U.esc(q.goal) + '</div>' : '') +
              (acceptHtml ? '<ul class="story-q-accept">' + acceptHtml + '</ul>' : '') +
              (evText ? '<div class="story-q-evidence"><span class="story-q-evidence-label">' + U.esc(App.t('sqEvidence').replace('{n}', String(evPara))) + '</span>' +
                '<span class="story-q-evidence-text" dir="' + qDir + '">' + U.esc(evText) + '</span></div>' : '') +
              (q.linguisticNote ? '<div class="story-q-note"><span class="story-q-note-label">' + U.esc(App.t('sqNote')) + '</span>' +
                '<span dir="' + qDir + '">' + U.esc(q.linguisticNote) + '</span></div>' : '') +
              '<div class="story-q-self-hint">' + U.esc(App.t('sqSelfHint')) + '</div>' +
              '<div class="story-q-self-actions">' +
                '<button type="button" class="story-q-btn story-q-understood" data-sq-action="understood">' + U.esc(App.t('sqUnderstood')) + '</button>' +
                '<button type="button" class="story-q-btn story-q-notunderstood" data-sq-action="notunderstood">' + U.esc(App.t('sqNotUnderstood')) + '</button>' +
              '</div>' +
            '</div>'
            : '') +
        '</div>' +
      '</div>';
    }).join('');
  }
 S.sqRenderList = sqRenderList;


  /* تصيير القسم كله: مطوّى افتراضياً — الحالات من السجل المحلي حسب إصدار النص */
  function renderStoryQuestions(story) {
    var sec = getEl('storyQuestionsSection');
    if (!sec) return;
    var st = story || App.state.lastStory;
    if (!st || !st.story) { sec.style.display = 'none'; return; }
    /* حالة الواجهة تُعاد عند تغيّر القصة — لا تقاطع للقراءة ولا للنطق */
    if (S.sqUi.storyId !== st.id) {
      S.sqUi.storyId = st.id || null;
      S.sqUi.open = false;
      S.sqUi.hideText = false;
      S.applyStoryTextHidden();
    }
    var record = S.sqRecordOf(st);
    var attempts = S.sqAttemptsOf(st);
    sec.style.display = 'block';
    var toggle = getEl('storyQuestionsToggle');
    if (toggle) toggle.setAttribute('aria-expanded', S.sqUi.open ? 'true' : 'false');
    var body = getEl('storyQuestionsBody');
    if (body) body.style.display = S.sqUi.open ? 'block' : 'none';
    var staleEl = getEl('storyQuestionsStale');
    if (staleEl) staleEl.style.display = (record && record.status === 'ready' && record.textVersion !== S.storyTextVersion(st.story)) ? 'flex' : 'none';
    var hiddenNote = getEl('storyQuestionsHiddenNote');
    if (hiddenNote) hiddenNote.style.display = S.sqUi.hideText ? 'flex' : 'none';
    var emptyEl = getEl('storyQuestionsEmpty');
    var failMsg = getEl('storyQuestionsFailMsg');
    var createBtn = getEl('storyQuestionsCreateBtn');
    var retryBtn = getEl('storyQuestionsRetryBtn');
    var hasQs = record && record.status === 'ready' && Array.isArray(record.questions) && record.questions.length;
    if (emptyEl) emptyEl.style.display = (!hasQs && !S.sqUi.generating) ? 'block' : 'none';
    if (failMsg) failMsg.style.display = (record && record.status === 'failed') ? 'block' : 'none';
    if (createBtn) createBtn.style.display = (!record || record.status === 'ready') ? 'inline-flex' : 'none';
    if (retryBtn) retryBtn.style.display = (record && record.status === 'failed') ? 'inline-flex' : 'none';
    if (createBtn) {
      createBtn.disabled = !!S.sqUi.generating;
      var span = null;
      try { span = createBtn.querySelector('span'); } catch (e0) {}
      if (span) span.textContent = App.t(S.sqUi.generating ? 'sqGenerating' : 'sqCreate');
    }
    /* شارة التقدم: كم سؤالاً أُجيب/كُشف */
    var badge = getEl('storyQuestionsBadge');
    if (badge) {
      if (hasQs) {
        var done = S.sqAnsweredCount(record.questions, attempts);
        badge.textContent = done + '/' + record.questions.length;
        badge.style.display = 'inline-flex';
      } else {
        badge.textContent = '';
        badge.style.display = 'none';
      }
    }
    S.sqRenderList(st, hasQs ? record : null, attempts);
  }
 S.renderStoryQuestions = renderStoryQuestions;


  /* إخفاء نص القصة اختيارياً لإعادة السرد من الذاكرة — قرار المستخدم، لا يمس الأسئلة */
  function applyStoryTextHidden() {
    var el = getEl('storiesViewText');
    if (el) el.style.display = S.sqUi.hideText ? 'none' : '';
    var tr = getEl('storiesNativeWrapper');
    if (tr) tr.style.display = 'none';
  }
 S.applyStoryTextHidden = applyStoryTextHidden;

  function storyQuestionsHideStory(hide) {
    S.sqUi.hideText = !!hide;
    S.applyStoryTextHidden();
    var note = getEl('storyQuestionsHiddenNote');
    if (note) note.style.display = S.sqUi.hideText ? 'flex' : 'none';
    /* زر القسم داخل سؤال إعادة السرد يتبدل نصه عبر إعادة تصيير القائمة */
    var st = App.state.lastStory;
    if (st) S.sqRenderList(st, S.sqRecordOf(st), S.sqAttemptsOf(st));
  }
 S.storyQuestionsHideStory = storyQuestionsHideStory;


  /* طي/فتح القسم — لا تمرير ولا تغيير موضع القراءة ولا إيقاف للصوت */
  function storyQuestionsToggle() {
    S.sqUi.open = !S.sqUi.open;
    S.renderStoryQuestions(App.state.lastStory);
    if (S.sqUi.open && App.handlers.logRead) App.handlers.logRead('questions');
  }
 S.storyQuestionsToggle = storyQuestionsToggle;


  /* محاولة كتابة الإجابة — حفظ محلي متأخر بلا أي شبكة */
  var sqDraftTimer = null;
 S.sqDraftTimer = sqDraftTimer;

  function storyQuestionsDraft(ta) {
    var item = ta.closest ? ta.closest('.story-q') : null;
    var qid = item ? item.getAttribute('data-qid') : null;
    if (!qid) return;
    if (S.sqDraftTimer) clearTimeout(S.sqDraftTimer);
    S.sqDraftTimer = setTimeout(function () {
      S.sqDraftTimer = null;
      S.sqSetAttempt(qid, function (a) {
        a.type = 'write';
        a.text = ta.value;
      });
      /* (+23) المحاولة المكتوبة تُسجَّل في سجل التشخيص وتُحلَّل محلياً — لا شبكة،
         ولا أي أثر على المواعيد أو البطاقات (قراءة+كتابة kv فقط) */
      if (App.handlers._diag && App.state.lastStory) {
        App.handlers._diag.logWrittenAttempt(App.state.lastStory, qid, ta.value);
      }
    }, S.SQ_DRAFT_MS);
  }
 S.storyQuestionsDraft = storyQuestionsDraft;


  /* تحديث محاولة سؤال وحفظها محلياً — محاولات المتعلم حسب معرّف القصة وإصدار النص */
  function sqSetAttempt(qid, mutator) {
    var st = App.state.lastStory;
    if (!st || !qid) return;
    var attempts = S.sqAttemptsOf(st);
    var a = attempts[qid] || (attempts[qid] = {});
    mutator(a);
    a.ts = Date.now();
    S.sqPersistMeta(st, { qAttempts: attempts });
    S.renderStoryQuestions(st);
  }
 S.sqSetAttempt = sqSetAttempt;


  function storyQuestionsReveal(qid) { S.sqSetAttempt(qid, function (a) { a.revealed = true; }); }
 S.storyQuestionsReveal = storyQuestionsReveal;

  function storyQuestionsSkip(qid) {
    S.sqSetAttempt(qid, function (a) { a.type = 'skip'; a.understood = null; });
    if (App.handlers.logRead) App.handlers.logRead('questions-skip');
  }
 S.storyQuestionsSkip = storyQuestionsSkip;

  function storyQuestionsOral(qid) {
    S.sqSetAttempt(qid, function (a) { if (a.type !== 'oral') a.type = 'oral'; });
  }
 S.storyQuestionsOral = storyQuestionsOral;

  function storyQuestionsUnderstood(qid, val) {
    S.sqSetAttempt(qid, function (a) { a.understood = !!val; });
    if (App.handlers.logRead) App.handlers.logRead('questions-self-assess');
  }
 S.storyQuestionsUnderstood = storyQuestionsUnderstood;

  function storyQuestionsToggleNative(qid) {
    S.sqSetAttempt(qid, function (a) { a.nativeShown = !a.nativeShown; });
  }
 S.storyQuestionsToggleNative = storyQuestionsToggleNative;


  /* توليد الأسئلة: قصة جديدة تصل بأسئلتها من الحقل المنفصل، والقديمة/المستوردة
     بطلب مجمع واحد عند الضغط بعد إذن إرسال النص. الفشل لا يمس القصة المحفوظة. */
  function storyQuestionsCreate(isRenew) {
    var st = App.state.lastStory;
    if (!st || !st.story) { U.toast(App.t('aiNeedText'), 'error'); return; }
    if (S.sqUi.generating) return;
    if (!App.state.settings.apiKey) { U.toast(App.t('aiNoKey'), 'error'); S.switchView('settings'); return; }
    if (!confirm(App.t(isRenew ? 'sqConfirmRenew' : 'sqConfirmSend'))) return;
    S.sqUi.generating = true;
    S.renderStoryQuestions(st);
    var oldRecord = S.sqRecordOf(st);
    App.ai.generateStoryQuestions(st.story).then(function (qs) {
      S.sqUi.generating = false;
      var record = {
        textVersion: S.storyTextVersion(st.story),
        status: 'ready',
        questions: qs || [],
        createdAt: Date.now(),
        archived: []
      };
      /* تجديد بعد تعديل النص: الأسئلة والإجابات القديمة تُؤرشف ولا تضيع */
      if (isRenew && oldRecord && oldRecord.status === 'ready') {
        record.archived = (oldRecord.archived || []).concat([{
          textVersion: oldRecord.textVersion, status: 'ready',
          questions: oldRecord.questions, qAttempts: S.sqAttemptsOf(st),
          createdAt: oldRecord.createdAt, archivedAt: Date.now()
        }]);
      }
      S.sqUi.open = true;
      /* كتابة واحدة: الأسئلة الجديدة + إفراغ محاولات التجديد — بلا سباق */
      S.sqPersistMeta(st, isRenew ? { questions: record, qAttempts: {} } : { questions: record });
      S.renderStoryQuestions(st);
      U.toast(qs && qs.length ? App.t('sqSaved') : App.t('sqNoneValid'), qs && qs.length ? 'success' : 'error');
    }).catch(function (e) {
      S.sqUi.generating = false;
      /* القصة محفوظة كما هي — سجل فاشل يسمح بإعادة محاولة الأسئلة وحدها */
      var failRecord = {
        textVersion: S.storyTextVersion(st.story),
        status: 'failed',
        questions: [],
        createdAt: Date.now(),
        archived: (oldRecord && oldRecord.status === 'ready') ? oldRecord.archived || [] : [],
        error: String((e && e.message) || e || '').slice(0, 140)
      };
      S.sqPersistMeta(st, (oldRecord && oldRecord.status === 'ready') ? { qAttempts: S.sqAttemptsOf(st) } : { questions: failRecord });
      S.renderStoryQuestions(st);
      U.toast(App.t('sqGenFail'), 'error', 6000);
    });
  }
 S.storyQuestionsCreate = storyQuestionsCreate;


  /* (+21) ربط أسئلة القصة المولّدة (حقل questions المنفصل) بسجل meta عند القبول */
  function attachGeneratedQuestions(story,initial) {
    if(initial && story && !story.id)story.id=U.uid();
    if (!story || !story.id || !Array.isArray(story.questions) || !story.questions.length || !story.story) return;
    var record = {
      textVersion: S.storyTextVersion(story.story),
      status: 'ready',
      questions: story.questions,
      createdAt: Date.now(),
      archived: []
    };
    var m = S.sqEnsureRuntimeMeta(story);
    if (!m.qAttempts) m.qAttempts = {};
    if(initial) m.questions=record;
    else S.sqPersistMeta(story, { questions: record });
  }
 S.attachGeneratedQuestions = attachGeneratedQuestions;


  /* (+21) حفظ مسودة الإجابة الكتابية محلياً (متأخر) — لا شبكة ولا أحداث استرجاع */
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.closest && t.classList && t.classList.contains('story-q-input')) S.storyQuestionsDraft(t);
  });


  /* ═════════ (+23) المهمة 23: تشخيص مواطن الضعف وإصلاح البطاقات ═════════
     كل شيء محلي: kv (settings) + المراجعات + القصص — بلا شبكة ولا مفتاح ولا نشر.
     · الأداء لكل مهارة من المحاولات الأولى المستقلة (diagnostics.js — دوال نقية مُختبرة)
     · الأخطاء المكتوبة من إجابات القصص تُحلَّل بقاعدة الألمانية المحلية (german-rules.js)
     · مقترح واحد قابل للتنفيذ لكل ضعف متكرر: مثال/صورة/تقسيم سؤال/تعليق بطاقة
     · الرفض يوقف إعادة التوليد، والتراجع يسترجع الصياغة السابقة حرفياً من لقطة «قبل»
     · زر «نسيت» وحده لا يُنتج سبباً (cause:'unknown')، وخطة التعديل تحرم حقول
       المعنى المحمية — لا استبدال معنى مع الاحتفاظ بتاريخ معنى آخر */
  var DIAG_LOG_KEY = 'flashki_diag_written_v1';
 S.DIAG_LOG_KEY = DIAG_LOG_KEY;

  var DIAG_SUG_KEY = 'flashki_diag_suggestions_v1';
 S.DIAG_SUG_KEY = DIAG_SUG_KEY;

  var DIAG_SKILL_LABEL = { comprehension: 'skillComprehension', writing: 'skillWriting', production: 'skillProduction', listening: 'skillListening', other: 'diagSkillOther' };
 S.DIAG_SKILL_LABEL = DIAG_SKILL_LABEL;

  var DIAG_CAT_LABEL = { article: 'diagCatArticle', spelling: 'diagCatSpelling', pronoun: 'diagCatPronoun', preposition: 'diagCatPreposition', adjEnding: 'diagCatAdjEnding', meaning: 'diagCatMeaning' };
 S.DIAG_CAT_LABEL = DIAG_CAT_LABEL;

  var DIAG_TYPE_LABEL = { example: 'diagSugExample', image: 'diagSugImage', split: 'diagSugSplit', comment: 'diagSugComment' };
 S.DIAG_TYPE_LABEL = DIAG_TYPE_LABEL;

  var DIAG_STATUS_LABEL = { applied: 'diagStatusApplied', rejected: 'diagStatusRejected', rolledBack: 'diagStatusRolledBack' };
 S.DIAG_STATUS_LABEL = DIAG_STATUS_LABEL;


  function diagKvGet(key, fallback) {
    return App.db.kvGet(key).then(function (v) {
      if (v == null) return fallback;
      if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return fallback; } }
      return v;
    });
  }
 S.diagKvGet = diagKvGet;

  function diagKvSet(key, v) { return App.db.kvSet(key, JSON.stringify(v == null ? null : v)); }
 S.diagKvSet = diagKvSet;

  function diagWrittenLog() { return S.diagKvGet(S.DIAG_LOG_KEY, []); }
 S.diagWrittenLog = diagWrittenLog;

  function diagSuggestions() { return S.diagKvGet(S.DIAG_SUG_KEY, []); }
 S.diagSuggestions = diagSuggestions;


  /* ═════════ (+25) التجارب المحلية الاختيارية — وضع الظل ═════════
     قراءة من السجلات + كتابة في مفتاح kv التجارب حصراً — صفر مراجعات،
     صفر مساس بالموعد أو srs أو الإعدادات، صفر شبكة وذكاء خارجي.
     المحاكاة (بيانات اصطناعية موسومة) منفصلة عن التشغيل على بيانات المستخدم. */
  function expSyncPanel() {
    var on = !!App.state.settings.expMode;
    var blk = getEl('expSettingsBlock');
    if (blk) blk.style.display = on ? '' : 'none';
    var pan = getEl('expPanel');
    if (pan) pan.style.display = on ? '' : 'none';
  }
 S.expSyncPanel = expSyncPanel;


  function expRunShadow(synthetic) {
    if (!App.experiments) return Promise.resolve(null);
    var params;
    if (synthetic) {
      var data = App.experiments.syntheticDataset(20251225);
      params = {
        reviews: data.reviews, cards: data.cards, attempts: data.attempts, exposures: data.exposures,
        writtenEntries: data.writtenEntries, settings: data.settings,
        synthetic: true, source: 'synthetic', now: Date.now()
      };
      return Promise.resolve(applyRun(params));
    }
    params = {
      reviews: App.state.reviews || [], cards: App.state.cards || [],
      settings: App.state.settings, synthetic: false, source: 'local', now: Date.now()
    };
    /* المهمة 33: التشغيل على بيانات المستخدم يحتاج السجل الكامل — تحميل كسول أولاً */
    return App.store.ensureReviews().catch(function () {}).then(function () {
      params.reviews = App.state.reviews || [];
      return Promise.all([S.adaptiveAttempts(), S.adaptiveExposures(), S.diagWrittenLog()]).then(function (r) {
        params.attempts = r[0] || [];
        params.exposures = r[1] || [];
        params.writtenEntries = r[2] || [];
        return applyRun(params);
      });
    });
    function applyRun(p) {
      var out = App.experiments.runShadow(p);
      /* الكتابة الوحيدة في هذا المسار: مفتاح kv التجارب حصراً */
      return App.db.kvSet(App.experiments.KEYS.SHADOW, out.report).then(function () {
        S.expRenderReport(out.report);
        return out.report;
      });
    }
  }
 S.expRunShadow = expRunShadow;


  function expNum(v, d) {
    if (v == null || isNaN(v)) return '—';
    d = d || 1000;
    return String(Math.round(v * d) / d);
  }
 S.expNum = expNum;


  function expMetricRows(ev) {
    if (!ev) return '';
    var wil = (ev.wilson && ev.wilson.rate != null)
      ? (Math.round(ev.wilson.rate * 100) + '% [' + Math.round(ev.wilson.lo * 100) + '\u2013' + Math.round(ev.wilson.hi * 100) + '%]')
      : '\u2014';
    return '<tr><td>n</td><td>' + U.fmtInt(ev.n || 0) + '</td></tr>' +
      '<tr><td>Log Loss</td><td>' + S.expNum(ev.logLoss, 10000) + '</td></tr>' +
      '<tr><td>Brier</td><td>' + S.expNum(ev.brier, 10000) + '</td></tr>' +
      '<tr><td>AUC</td><td>' + S.expNum(ev.auc, 1000) + '</td></tr>' +
      '<tr><td>' + U.esc(App.t('expWilson')) + '</td><td>' + wil + '</td></tr>';
  }
 S.expMetricRows = expMetricRows;


  function expCalRows(ev) {
    if (!ev || !ev.bins) return '';
    return ev.bins.filter(function (b) { return b.n > 0; }).map(function (b) {
      return '<tr><td>' + Math.round(b.lo * 100) + '\u2013' + Math.round(b.hi * 100) + '%</td><td>' + U.fmtInt(b.n) + '</td><td>' + S.expNum(b.predMean, 1000) + '</td><td>' + S.expNum(b.obsRate, 1000) + '</td></tr>';
    }).join('');
  }
 S.expCalRows = expCalRows;


  function expRenderReport(report) {
    var box = getEl('expResults');
    if (!box || !report) return;
    box.style.display = '';
    var t = App.t;
    var html = '<div class="exp-head">';
    if (report.synthetic) html += '<span class="exp-badge exp-badge-syn">' + U.esc(t('expSyntheticBadge')) + '</span>';
    html += '<span class="exp-badge">' + U.esc(t('expShadowBadge')) + '</span></div>';
    if (report.insufficient) html += '<div class="exp-insufficient">' + U.esc(t('expInsufficient')) + '</div>';
    var ss = report.sampleSize;
    if (ss) {
      html += '<div class="exp-n">' + U.esc(t('expSampleSize')) + ': ' + U.esc(t('expTrain')) +
        ' (' + U.esc(t('expAttemptsN')).replace('{n}', U.fmtInt(ss.train.productionAttempts)) + ' · ' +
        U.esc(t('expReviewsN')).replace('{n}', U.fmtInt(ss.train.independentReviews)) + ') — ' + U.esc(t('expTest')) +
        ' (' + U.esc(t('expAttemptsN')).replace('{n}', U.fmtInt(ss.test.productionAttempts)) + ' · ' +
        U.esc(t('expReviewsN')).replace('{n}', U.fmtInt(ss.test.independentReviews)) + ')</div>';
    }
    var m = report.models || {};
    if (m.prodErr) {
      html += '<h4 class="exp-sub">' + U.esc(t('expModelProd')) + '</h4>' +
        '<table class="exp-table"><tbody>' + S.expMetricRows(m.prodErr) + '</tbody></table>';
      var cal1 = S.expCalRows(m.prodErr);
      if (cal1) html += '<table class="exp-table exp-cal"><thead><tr><th>' + U.esc(t('expBin')) + '</th><th>n</th><th>' + U.esc(t('expPredMean')) + '</th><th>' + U.esc(t('expObsRate')) + '</th></tr></thead><tbody>' + cal1 + '</tbody></table>';
    }
    if (m.fsrs) {
      html += '<h4 class="exp-sub">' + U.esc(t('expModelFsrs')) + '</h4>' +
        '<table class="exp-table"><tbody>' + S.expMetricRows(m.fsrs) + '</tbody></table>';
      var cal2 = S.expCalRows(m.fsrs);
      if (cal2) html += '<table class="exp-table exp-cal"><thead><tr><th>' + U.esc(t('expBin')) + '</th><th>n</th><th>' + U.esc(t('expPredMean')) + '</th><th>' + U.esc(t('expObsRate')) + '</th></tr></thead><tbody>' + cal2 + '</tbody></table>';
    }
    if (m.common) {
      html += '<h4 class="exp-sub">' + U.esc(t('expCommonTitle')) + '</h4>';
      if (m.common.insufficient) {
        html += '<div class="exp-insufficient">' + U.esc(t('expInsufficient')) + '</div>';
      } else {
        var d = m.common.deltaLogLoss;
        html += '<div class="exp-n">' + U.esc(t('expCommonDelta')) + ': ' + S.expNum(d && d.delta, 10000) +
          ' [' + S.expNum(d && d.lo, 10000) + ' \u2014 ' + S.expNum(d && d.hi, 10000) + ']</div>' +
          '<table class="exp-table"><tbody>' + S.expMetricRows(m.common.prodErr) + S.expMetricRows(m.common.fsrsAsErrorProb) + '</tbody></table>';
      }
    }
    html += '<div class="exp-note">' + U.esc(t('expUncertaintyNote')) + '</div>';
    html += '<div class="exp-note exp-note-sep">' + U.esc(t('expTimeSavingNote')) + '</div>';
    (report.disclaimers || []).forEach(function (k) {
      html += '<div class="exp-disclaimer">' + U.esc(t(k)) + '</div>';
    });
    box.innerHTML = html;
  }
 S.expRenderReport = expRenderReport;


  function expRenderDesign(design) {
    var box = getEl('expDesigns');
    if (!box || !design) return;
    box.style.display = '';
    if (design.error || design.insufficient) {
      box.innerHTML = '<div class="exp-insufficient">' + U.esc(App.t('expInsufficient')) + '</div>';
      return;
    }
    var t = App.t;
    var html = '<div class="exp-head">';
    if (design.synthetic) html += '<span class="exp-badge exp-badge-syn">' + U.esc(t('expSyntheticBadge')) + '</span>';
    html += '<span class="exp-badge">' + U.esc(design.kind === 'close-meanings' ? t('expCloseBadge') : t('expStoryBadge')) + '</span></div>';
    if (design.fixed) {
      html += '<div class="exp-n">' + U.esc(t('expFixed')) + ': ' + U.esc(t('expTotalMinutes')).replace('{n}', U.fmtInt(design.fixed.totalMinutes));
      if (design.fixed.engine) html += ' · ' + U.esc(t('expEngineFixed')).replace('{e}', String(design.fixed.engine));
      if (design.fixed.contentHash) html += ' · ' + U.esc(t('expContentHash')) + ' ' + U.esc(design.fixed.contentHash);
      html += '</div>';
    }
    if (design.groups) {
      var aMean = design.groups.A.meaningIds ? design.groups.A.meaningIds.length : (design.groups.A.storyIds ? design.groups.A.storyIds.length : 0);
      var bMean = design.groups.B.meaningIds ? design.groups.B.meaningIds.length : (design.groups.B.storyIds ? design.groups.B.storyIds.length : 0);
      var unitLbl = design.kind === 'close-meanings' ? t('expMeaningsCount') : t('expStoriesCount');
      html += '<table class="exp-table"><thead><tr><th></th><th>A</th><th>B</th></tr></thead><tbody>' +
        '<tr><td>' + U.esc(unitLbl) + '</td><td>' + U.fmtInt(aMean) + '</td><td>' + U.fmtInt(bMean) + '</td></tr>' +
        '<tr><td>' + U.esc(t('expQuestionsCount')) + '</td><td>' + U.fmtInt((design.groups.A.questionIds || []).length) + '</td><td>' + U.fmtInt((design.groups.B.questionIds || []).length) + '</td></tr>' +
        '</tbody></table>';
    }
    if (design.probes) {
      html += '<div class="exp-n">' + U.esc(t('expProbes')) + ': ' + design.probes.map(function (p) { return '+' + p.atDays + 'd'; }).join(' · ') + '</div>';
    }
    if (design.answerSeparation) {
      html += '<div class="exp-note">' + U.esc(t('expSepNoHelp')) + ' — ' + U.esc(t('expSepPostReveal')) + '</div>';
    }
    if (design.metric === 'minutesPerRecalled') {
      html += '<div class="exp-note">' + U.esc(t('expMinutesMetric')) + '</div>';
    }
    (design.protocol || []).forEach(function (k) {
      html += '<div class="exp-note">' + U.esc(t(k)) + '</div>';
    });
    (design.disclaimers || []).forEach(function (k) {
      html += '<div class="exp-disclaimer">' + U.esc(t(k)) + '</div>';
    });
    box.innerHTML = html;
  }
 S.expRenderDesign = expRenderDesign;


  /* المعاني المتقاربة محلياً: أنماط «خلط معانٍ» من سجل الأخطاء المكتوبة (23)،
     أو أسئلة موسومة ambiguous — وكل معنى أسئلته في المجموعة نفسها حصراً */
  function expBuildClose() {
    return Promise.all([S.diagWrittenLog(), App.db.getAll('questions'), App.db.getAll('meanings')]).then(function (r) {
      var written = r[0] || [], questions = r[1] || [], meanings = r[2] || [];
      var meaningById = {};
      meanings.forEach(function (m) { if (m && !m.deletedAt) meaningById[m.id] = m; });
      var cardMeaning = {};
      (App.state.cards || []).forEach(function (c) { if (c && c.meaningId) cardMeaning[c.id] = c.meaningId; });
      var closeSet = {};
      written.forEach(function (e) {
        (e.patterns || []).forEach(function (p) {
          if (p && p.category === 'meaning') {
            var mid = e.meaningId || cardMeaning[e.cardId];
            if (mid) closeSet[mid] = 1;
          }
        });
      });
      questions.forEach(function (q) { if (q && !q.deletedAt && q.ambiguous && q.meaningId) closeSet[q.meaningId] = 1; });
      var mids = Object.keys(closeSet).filter(function (mid) { return meaningById[mid]; });
      var qList = questions.filter(function (q) { return q && !q.deletedAt && q.meaningId && closeSet[q.meaningId]; })
        .map(function (q) { return { questionId: q.id, meaningId: q.meaningId }; });
      var design = App.experiments.buildCloseMeaningsExperiment({
        meanings: mids.map(function (mid) {
          return { meaningId: mid, closeGroupId: mid, front: meaningById[mid].lemma || '', back: meaningById[mid].translation || '' };
        }),
        questions: qList, seed: 25,
        totalMinutes: parseInt(App.state.settings.sessionBudgetMin, 10) || 20,
        now: Date.now(), synthetic: false
      });
      return App.db.kvSet(App.experiments.KEYS.CLOSE, design.error ? null : design).then(function () {
        S.expRenderDesign(design);
        return design;
      });
    });
  }
 S.expBuildClose = expBuildClose;


  /* أسئلة نهاية القصة من المهمة 21 كما هي — والاختبار الجديد الموحّد من خارج
     مجموعات أسئلة القصص (فهم + إنتاج في سياق جديد) بعدد موحّد بين المجموعتين */
  function expBuildStory() {
    var stories = (App.state.recentStories || []);
    return App.db.getAll('questions').then(function (questions) {
      var qById = {};
      (questions || []).forEach(function (q) { if (q && !q.deletedAt) qById[q.id] = q; });
      var rows = [];
      stories.forEach(function (st) {
        var rec = S.sqRecordOf(st);
        if (rec && rec.status === 'ready' && Array.isArray(rec.questions)) {
          /* أسئلة نهاية القصة (21) كائنات في meta القصة نفسها — هويتها هنا،
             وجدول الأسئلة يُستعمل فقط للاختبار الجديد الموحّد من خارجها */
          var ids = rec.questions.map(function (q) { return q && q.id; }).filter(Boolean);
          if (ids.length) rows.push({ storyId: st.id, questionIds: ids, cefr: st.cefr || (st.meta && st.meta.cefr) || null });
        }
      });
      var storyQ = {};
      rows.forEach(function (r) { r.questionIds.forEach(function (id) { storyQ[id] = 1; }); });
      var poolComp = [], poolProd = [];
      (questions || []).forEach(function (q) {
        if (!q || q.deletedAt || storyQ[q.id] || !q.meaningId) return;
        if (q.skill === 'comprehension') poolComp.push(q.id);
        else if (q.skill === 'production' && q.direction === 'n2t') poolProd.push(q.id);
      });
      function pick(arr, n, seed) {
        var rng = App.experiments.mulberry32(seed);
        var a = arr.slice();
        for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var tmp = a[i]; a[i] = a[j]; a[j] = tmp; }
        return a.slice(0, Math.min(n, a.length));
      }
      var testItems = {
        comprehension: pick(poolComp, 10, 25),
        productionNewContext: pick(poolProd, 10, 25),
        note: 'expUnifiedTestNote'
      };
      var design = App.experiments.buildStoryQuestionsExperiment({
        stories: rows, testItems: testItems, seed: 25,
        totalMinutes: parseInt(App.state.settings.sessionBudgetMin, 10) || 20,
        now: Date.now(), synthetic: false
      });
      return App.db.kvSet(App.experiments.KEYS.STORY, design.error ? null : design).then(function () {
        S.expRenderDesign(design);
        return design;
      });
    });
  }
 S.expBuildStory = expBuildStory;


  /* تسجيل محاولة مكتوبة من أسئلة القصة + تحليلها محلياً ضد المرجع (سؤال/نقاط/فقرة)
     — المرجع من بيانات القصة نفسها، فلا سبب يُختلق من نص بلا مرجع */
  function diagLogWrittenAttempt(story, qid, text) {
    if (!App.germanRules || !App.diagnostics || !story) return Promise.resolve();
    var txt = String(text || '');
    if (App.germanRules.tokenize(txt).length < 3) return Promise.resolve(); /* عابرة — بلا تحليل */
    var record = S.sqRecordOf(story);
    var q = (record && Array.isArray(record.questions)) ? record.questions.filter(function (x) { return x && x.id === qid; })[0] : null;
    if (!q) return Promise.resolve();
    var targets = [q.q].concat(Array.isArray(q.accept) ? q.accept : []);
    var paras = S.sqStoryParas(story.story);
    var evPara = parseInt(q.evidencePara, 10);
    if (!isNaN(evPara) && evPara >= 1 && paras[evPara - 1]) targets.push(paras[evPara - 1]);
    var res = App.germanRules.analyze(txt, targets);
    var now = Date.now();
    var entry = {
      ts: now, localDate: App.diagnostics.dayKey(now),
      storyId: story.id || null, qid: qid || null,
      text: txt.slice(0, 300),
      target: res.usedTarget || '',
      patterns: (res.patterns || []).slice(0, 8)
    };
    return S.diagWrittenLog().then(function (log) {
      log.push(entry);
      return S.diagKvSet(S.DIAG_LOG_KEY, App.diagnostics.capLog(log));
    }).catch(function (e) { console.warn('diag log failed', e); });
  }
 S.diagLogWrittenAttempt = diagLogWrittenAttempt;


  function diagCardsById() {
    var map = {};
    (App.state.cards || []).forEach(function (c) { map[c.id] = c; });
    return map;
  }
 S.diagCardsById = diagCardsById;


  /* أحداث التعرّض من سجل القراءة ومحاولات الأسئلة — طبقة منفصلة لا تدخل النسب */
  function diagExposureEvents(stories) {
    var out = [];
    (stories || []).forEach(function (st) {
      var meta = (st && st.meta) || {};
      ((meta.readLog) || []).forEach(function (e) { if (e && e.t) out.push({ ts: e.t, kind: e.type || 'view' }); });
      var qa = meta.qAttempts || {};
      Object.keys(qa).forEach(function (qid) {
        var a = qa[qid];
        if (!a || !a.ts) return;
        if (a.revealed) out.push({ ts: a.ts, kind: 'reveal' });
        if (a.type === 'skip') out.push({ ts: a.ts, kind: 'skip' });
        if (a.type === 'oral') out.push({ ts: a.ts, kind: 'oral-self' });
      });
    });
    return out;
  }
 S.diagExposureEvents = diagExposureEvents;


  function diagFmtDate(ts) {
    try { return U.todayKey(ts); } catch (e) { return ''; }
  }
 S.diagFmtDate = diagFmtDate;


  function diagPerfHtml(perf) {
    if (!(App.state.reviews || []).length) {
      return '<div class="diag-empty">' + U.esc(App.t('diagNoAttempts')) + '</div>';
    }
    var head = '<div class="diag-table-head">' +
      '<span>' + U.esc(App.t('diagColSkill')) + '</span><span>' + U.esc(App.t('diagColSamples')) + '</span>' +
      '<span>' + U.esc(App.t('diagColPeriod')) + '</span><span>' + U.esc(App.t('diagColConfident')) + '</span>' +
      '<span>' + U.esc(App.t('diagColDifficult')) + '</span><span>' + U.esc(App.t('diagColForget')) + '</span></div>';
    var rows = (perf.skills || []).map(function (s) {
      var label = U.esc(App.t(S.DIAG_SKILL_LABEL[s.skill] || 'diagSkillOther'));
      var period = U.esc(S.diagFmtDate(s.period.from) + ' ← ' + S.diagFmtDate(s.period.to));
      var state;
      if (s.sufficient) {
        state = '<span class="diag-rate">' + s.rates.confident + '%</span>' +
          '<span class="diag-rate">' + s.rates.difficult + '%</span>' +
          '<span class="diag-rate">' + s.rates.forget + '%</span>';
      } else {
        /* بيانات غير كافية — لا نسبة تُعرض من عينة ضئيلة ولا من مهارة أخرى */
        state = '<span class="diag-badge diag-badge-warn" colspan="3">' + U.esc(App.t('diagInsufficient')) + '</span>';
      }
      var nCell = '<b>' + U.fmtInt(s.independent) + '</b>' + (s.attempts !== s.independent ? ' <i class="diag-dim">/' + U.fmtInt(s.attempts) + '</i>' : '');
      return '<div class="diag-table-row' + (s.sufficient ? '' : ' diag-row-insufficient') + '">' +
        '<span class="diag-skill">' + label + '</span><span class="diag-n">' + nCell + '</span>' +
        '<span class="diag-period">' + period + '</span>' + state + '</div>';
    }).join('');
    var line = '<div class="diag-exposure" title="' + U.esc(App.t('diagExposureHint')) + '">' +
      U.esc(App.tf('diagExposureLine', { n: U.fmtInt(perf.exposureCount), a: U.fmtInt(perf.assessmentCount), i: U.fmtInt(perf.independentCount) })) + '</div>';
    return '<div class="diag-table">' + head + rows + '</div>' + line;
  }
 S.diagPerfHtml = diagPerfHtml;


  function diagWeakHtml(suggestions, cardsById) {
    if (!(suggestions || []).length) {
      return '<div class="diag-empty">' + U.esc(App.t('diagEmptyWeak')) + '</div>';
    }
    return (suggestions || []).map(function (s) {
      var card = s.idPart && cardsById[s.idPart] ? cardsById[s.idPart] : null;
      /* نمط القصة يرتبط ببطاقة كلمة محفوظة من القصة نفسها (وسوم المهمة 20) */
      if (!card && s.kind === 'pattern' && s.storyId) {
        var meaningId = S.diagMeaningIdOf(s, cardsById);
        if (meaningId) {
          var ids = Object.keys(cardsById);
          for (var ci = 0; ci < ids.length; ci++) {
            if (cardsById[ids[ci]] && cardsById[ids[ci]].meaningId === meaningId) { card = cardsById[ids[ci]]; break; }
          }
        }
      }
      var title = card ? (card.front || card.back || '') : '';
      var unbound = s.kind === 'pattern' && !card; /* نمط من قصة بلا بطاقة محفوظة */
      var cause = (s.evidence && s.evidence.cause === 'written')
        ? App.t('diagCauseWritten') + (s.category && S.DIAG_CAT_LABEL[s.category] ? ' — ' + App.t(S.DIAG_CAT_LABEL[s.category]) : '')
        : App.t('diagCauseUnknown');
      var days = App.tf('diagEvidenceDays', { n: (s.evidence && s.evidence.daysCount) || 0, c: (s.evidence && s.evidence.count) || 0 });
      var status = (s.status !== 'draft') ? '<span class="diag-badge diag-badge-' + U.esc(s.status) + '">' + U.esc(App.t(S.DIAG_STATUS_LABEL[s.status] || s.status)) + '</span>' : '';
      var sample = (s.evidence && s.evidence.sample) ? '<div class="diag-sample" dir="auto">' + U.esc(s.evidence.sample) + '</div>' : '';
      var draftText = (s.draft && s.draft.text) ? '<div class="diag-draft" dir="auto">' + U.esc(s.draft.text) + '</div>' : '';
      var rejectBtn = '<button type="button" class="diag-btn diag-btn-ghost" data-diag-action="reject" data-diag-id="' + U.esc(s.id) + '">' + U.esc(App.t('diagReject')) + '</button>';
      var btns = '';
      if (s.status === 'draft' && !unbound) {
        btns = (s.type === 'image')
          ? '<button type="button" class="diag-btn" data-diag-action="image" data-diag-id="' + U.esc(s.id) + '">' + U.esc(App.t('diagApply')) + '</button>' + rejectBtn
          : '<button type="button" class="diag-btn" data-diag-action="apply" data-diag-id="' + U.esc(s.id) + '">' + U.esc(App.t('diagApply')) + '</button>' + rejectBtn;
      } else if (s.status === 'applied') {
        btns = '<button type="button" class="diag-btn diag-btn-ghost" data-diag-action="rollback" data-diag-id="' + U.esc(s.id) + '">' + U.esc(App.t('diagRollback')) + '</button>';
      }
      var unboundNote = unbound ? '<div class="diag-unbound">' + U.esc(App.t('diagNoTarget')) + '</div>' : '';
      return '<div class="diag-sug' + (unbound ? ' diag-sug-unbound' : '') + '" data-diag-sug="' + U.esc(s.id) + '">' +
        '<div class="diag-sug-head"><span class="diag-sug-type">' + U.esc(App.t(S.DIAG_TYPE_LABEL[s.type] || '')) + '</span>' + status +
        '<span class="diag-sug-cause">' + U.esc(cause) + '</span></div>' +
        (title ? '<div class="diag-sug-card" dir="auto">' + U.esc(title) + '</div>' : '') +
        '<div class="diag-evidence">' + U.esc(days) + '</div>' + sample + draftText + unboundNote +
        (btns ? '<div class="diag-actions">' + btns + '</div>' : '') + '</div>';
    }).join('');
  }
 S.diagWeakHtml = diagWeakHtml;


  var diagBusy = false;
 S.diagBusy = diagBusy;

  /* عرض التشخيص — قراءات محلية فقط (kv + القصص + الحالة الحالية)، صفر طلب شبكة */
  function renderDiagnostics() {
    var perfHost = getEl('diagPerf'), weakHost = getEl('diagWeak');
    if (!perfHost || !weakHost || S.diagBusy) return Promise.resolve();
    S.diagBusy = true;
    var cardsById = S.diagCardsById();
    /* المهمة 33: أداء المهارات يقرأ سجل المراجعات — يضمن تحميله قبل الحساب */
    return Promise.all([
      App.store.ensureReviews().catch(function () { return []; }),
      (App.store.listStories ? App.store.listStories() : Promise.resolve([])).catch(function () { return []; }),
      S.diagWrittenLog(), S.diagSuggestions()
    ]).then(function (r) {
      /* r[0]=نتيجة ضمان التحميل (+33) — القصص والسجل والمقترحات انزاحت مؤشراً */
      var stories = r[1] || [], writtenLog = r[2] || [], suggestions = r[3] || [];
      var exposures = S.diagExposureEvents(stories);
      var perf = App.diagnostics.computeSkillPerformance(App.state.reviews || [], cardsById, exposures);
      /* المسودات الجديدة فقط تُضاف — المرفوض والمطبَّق يحجبَان إعادة توليد نفس الضعف */
      var built = App.diagnostics.buildSuggestions({
        reviews: App.state.reviews || [], cardsById: cardsById,
        writtenEntries: writtenLog, existingSuggestions: suggestions
      });
      var merged = suggestions.slice();
      (built.suggestions || []).forEach(function (ns) { merged.push(ns); });
      perfHost.innerHTML = S.diagPerfHtml(perf);
      weakHost.innerHTML = S.diagWeakHtml(merged, cardsById);
      if (built.suggestions && built.suggestions.length) return S.diagKvSet(S.DIAG_SUG_KEY, merged);
    }).then(function () { S.diagBusy = false; })
      .catch(function (e) { S.diagBusy = false; console.warn('diagnostics render failed', e); });
  }
 S.renderDiagnostics = renderDiagnostics;


  function diagFindSug(list, id) {
    return (list || []).filter(function (s) { return s && s.id === id; })[0] || null;
  }
 S.diagFindSug = diagFindSug;


  /* معرّف المعنى المرتبط بالمقترح:
     · بطاقة/معنى مربوط مباشرة
     · نمط من قصة: كلمات محفوظة من القصة نفسها (وسوم المهمة 20 تحمل معرّف القصة) */
  function diagMeaningIdOf(sug, cardsById) {
    if (!sug) return null;
    if (sug.meaningId) return sug.meaningId;
    var card = cardsById[sug.idPart];
    if (card && card.meaningId) return card.meaningId;
    if (sug.kind === 'pattern' && sug.storyId) {
      var ids = Object.keys(cardsById);
      for (var i = 0; i < ids.length; i++) {
        var c = cardsById[ids[i]];
        if (c && Array.isArray(c.tags) && c.tags.indexOf(sug.storyId) >= 0 && c.meaningId) return c.meaningId;
      }
    }
    return null;
  }
 S.diagMeaningIdOf = diagMeaningIdOf;


  function diagReloadCards() {
    return App.store.getCards().then(function (cs) { App.state.cards = cs; });
  }
 S.diagReloadCards = diagReloadCards;


  /* تطبيق المقترح عبر خطة نقية محروسة — لا كتابة بلا لقطة «قبل» */
  function diagApply(id) {
    if (!id) return Promise.resolve();
    var cardsById = S.diagCardsById();
    return S.diagSuggestions().then(function (list) {
      var sug = S.diagFindSug(list, id);
      if (!sug || sug.status === 'rejected') return;
      var meaningId = S.diagMeaningIdOf(sug, cardsById);
      if (!meaningId) { U.toast(App.t('diagNoMeaning'), 'error'); return; }
      return App.store.getMeanings().then(function (ms) {
        var meaning = (ms || []).filter(function (m) { return m && m.id === meaningId && !m.deletedAt; })[0];
        if (!meaning) { U.toast(App.t('diagNoMeaning'), 'error'); return; }
        var plan;
        try { plan = App.diagnostics.planApply(sug, meaning); }
        catch (e) { U.toast(String(e.message || e), 'error'); return; }
        if (plan.op === 'meaningFields') {
          try { App.diagnostics.validateMeaningEdit(plan, meaning); }
          catch (e) { U.toast(String(e.message || e), 'error'); return; }
          var before = App.diagnostics.snapshotBefore(sug.type, meaning);
          return App.store.saveMeaning(Object.assign({}, meaning, plan.fields)).then(function () {
            sug.status = 'applied'; sug.meaningId = meaningId; sug.before = before; sug.appliedAt = Date.now();
            return S.diagKvSet(S.DIAG_SUG_KEY, list);
          }).then(function () { return S.diagReloadCards(); }).then(function () {
            U.toast(App.t('diagAppliedToast'), 'success');
            App.render.renderAll();
            return S.renderDiagnostics();
          });
        }
        if (plan.op === 'createQuestion') {
          /* التقسيم ينشئ سؤالاً جديداً بنمو جديد — المعنى الأصلي وتاريخه بلا أي لمس */
          return App.store.createQuestion(meaningId, plan.question).then(function (card) {
            sug.status = 'applied'; sug.meaningId = meaningId; sug.createdQuestionId = card.id; sug.before = null; sug.appliedAt = Date.now();
            return S.diagKvSet(S.DIAG_SUG_KEY, list);
          }).then(function () { return S.diagReloadCards(); }).then(function () {
            U.toast(App.t('diagAppliedToast'), 'success');
            App.render.renderAll();
            return S.renderDiagnostics();
          });
        }
        U.toast(String(App.t('diagNoMeaning')), 'error');
      });
    }).catch(function (e) { console.warn('diag apply failed', e); U.toast(String((e && e.message) || e), 'error'); });
  }
 S.diagApply = diagApply;


  /* رفض المقترح — يبقى محفوظاً ويمنع إعادة توليد نفس الاقتراح تلقائياً */
  function diagReject(id) {
    if (!id) return Promise.resolve();
    return S.diagSuggestions().then(function (list) {
      var sug = S.diagFindSug(list, id);
      if (!sug) return;
      sug.status = 'rejected';
      sug.rejectedAt = Date.now();
      return S.diagKvSet(S.DIAG_SUG_KEY, list).then(function () {
        U.toast(App.t('diagRejectedToast'), 'info');
        return S.renderDiagnostics();
      });
    });
  }
 S.diagReject = diagReject;


  /* التراجع: الصياغة السابقة تُسترجع حرفياً من لقطة «قبل» — أو يُحذف السؤال المنشأ */
  function diagRollback(id) {
    if (!id) return Promise.resolve();
    var cardsById = S.diagCardsById();
    return S.diagSuggestions().then(function (list) {
      var sug = S.diagFindSug(list, id);
      if (!sug || sug.status !== 'applied') return;
      var plan;
      try { plan = App.diagnostics.planRollback(sug); }
      catch (e) { U.toast(String(e.message || e), 'error'); return; }
      if (plan.op === 'meaningFields') {
        var meaningId = S.diagMeaningIdOf(sug, cardsById);
        return App.store.getMeanings().then(function (ms) {
          var meaning = (ms || []).filter(function (m) { return m && m.id === meaningId; })[0];
          if (!meaning) { U.toast(App.t('diagNoMeaning'), 'error'); return; }
          try { App.diagnostics.validateMeaningEdit(plan, meaning); }
          catch (e) { U.toast(String(e.message || e), 'error'); return; }
          return App.store.saveMeaning(Object.assign({}, meaning, plan.fields)).then(function () {
            sug.status = 'rolledBack';
            sug.rolledBackAt = Date.now();
            return S.diagKvSet(S.DIAG_SUG_KEY, list);
          }).then(function () { return S.diagReloadCards(); }).then(function () {
            U.toast(App.t('diagRollbackToast'), 'success');
            App.render.renderAll();
            return S.renderDiagnostics();
          });
        });
      }
      if (plan.op === 'deleteQuestion') {
        return App.store.deleteQuestion(plan.questionId).then(function () {
          sug.status = 'rolledBack';
          sug.rolledBackAt = Date.now();
          return S.diagKvSet(S.DIAG_SUG_KEY, list);
        }).then(function () { return S.diagReloadCards(); }).then(function () {
          U.toast(App.t('diagRollbackToast'), 'success');
          App.render.renderAll();
          return S.renderDiagnostics();
        });
      }
    }).catch(function (e) { console.warn('diag rollback failed', e); U.toast(String((e && e.message) || e), 'error'); });
  }
 S.diagRollback = diagRollback;


  /* صورة المقترح: اختيار ملف محلي من الجهاز — بلا خدمة مدفوعة وبلا رفع لأي خادم */
  function diagPickImage(id) {
    if (!id) return;
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.style.display = 'none';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        var dataUrl = String(fr.result || '');
        if (!dataUrl) { U.toast(App.t('diagImageNeeded'), 'error'); return; }
        var cardsById = S.diagCardsById();
        S.diagSuggestions().then(function (list) {
          var sug = S.diagFindSug(list, id);
          if (!sug) return;
          var meaningId = S.diagMeaningIdOf(sug, cardsById);
          if (!meaningId) { U.toast(App.t('diagNoMeaning'), 'error'); return; }
          return App.handlers.saveImageFile(meaningId, dataUrl).then(function (path) {
            sug.draft = sug.draft || {};
            sug.draft.imagePath = path || dataUrl;
            return S.diagKvSet(S.DIAG_SUG_KEY, list);
          }).then(function () { return S.diagApply(id); });
        });
      };
      fr.readAsDataURL(f);
    });
    document.body.appendChild(inp);
    inp.click();
    setTimeout(function () { try { document.body.removeChild(inp); } catch (e) {} }, 10000);
  }
 S.diagPickImage = diagPickImage;


  /* ربط أزرار التشخيص — مفوض واحد بلا تداخل مع قلب البطاقات أو التقييم */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-diag-action]') : null;
    if (!t) return;
    e.preventDefault();
    var act = t.getAttribute('data-diag-action');
    var id = t.getAttribute('data-diag-id');
    if (act === 'apply') S.diagApply(id);
    else if (act === 'reject') S.diagReject(id);
    else if (act === 'rollback') S.diagRollback(id);
    else if (act === 'image') S.diagPickImage(id);
  });


  /* ═════════ (+24) المهمة 24: قصص تكيفية وتدريب الإنتاج وميزانية الوقت ═════════
     وضع اختياري (settings.adaptiveMode — مطفأ افتراضياً):
     · يقترح 3–5 تعبيرات ضعيفة متجانسة مع موضوع القصة من تعريفات الضعف في المهمة 23.
     · استبعاد ما سيُختبر فوراً (طابور الجلسة الجارية)، وتسجيل «تعرّض قريب» لما يُعرض
       في اللوحة يمنع اعتبار المحاولات التالية له خلال النافذة استرجاعاً مستقلاً.
     · أسئلة نهاية القصة من المهمة 21 تُستعمل كما هي — صفر توليد مكرر (لا كتابة meta).
     · تدريب فراغات في سياق جديد عند الحاجة + فرق صحة التواصل عن استعمال اللفظ المطلوب.
     · الكتابة والتقييم الذاتي بدل الخدمة الصوتية — صفر صوت وصفر شبكة في هذا المسار،
       وصفر حدث مراجعة: الكشف لا يرفع درجة الذاكرة، والمرادف لا يُسجَّل استرجاعاً تلقائياً. */
  var ADAPTIVE_EXP_KEY = 'flashki_adaptive_exposures_v1';
 S.ADAPTIVE_EXP_KEY = ADAPTIVE_EXP_KEY;

  var ADAPTIVE_ATT_KEY = 'flashki_adaptive_attempts_v1';
 S.ADAPTIVE_ATT_KEY = ADAPTIVE_ATT_KEY;

  var adaptiveUi = { open: false, storyId: null, loading: false, data: null, selected: {}, training: {}, results: {}, answers: {} };
 S.adaptiveUi = adaptiveUi;


  function adaptiveExposures() { return S.diagKvGet(S.ADAPTIVE_EXP_KEY, []); }
 S.adaptiveExposures = adaptiveExposures;

  function adaptiveAttempts() { return S.diagKvGet(S.ADAPTIVE_ATT_KEY, []); }
 S.adaptiveAttempts = adaptiveAttempts;


  /* تسجيل تعرّض قريب لما يُعرض في اللوحة — أساس حرس الاستقلالية في diagnostics (+24) */
  function adaptiveLogExposures(picks, story) {
    if (!App.adaptive || !story) return Promise.resolve();
    var now = Date.now();
    return S.adaptiveExposures().then(function (list) {
      var events = (picks || []).map(function (p) {
        return { ts: now, kind: 'adaptive-show', cardId: p.cardId, meaningId: p.meaningId, storyId: story.id || null };
      }).concat(list || []);
      return S.diagKvSet(S.ADAPTIVE_EXP_KEY, App.adaptive.dedupeExposures(events));
    }).catch(function (e) { console.warn('adaptive exposure log failed', e); });
  }
 S.adaptiveLogExposures = adaptiveLogExposures;


  function adaptiveReasonLabel(item) {
    var parts = [];
    (item.reasons || []).forEach(function (r) {
      if (r === 'repeat-fail') parts.push(App.t('adpReasonFail'));
      else if (r === 'written-pattern') parts.push(App.t('adpReasonPattern'));
    });
    if (item.tagged) parts.push(App.t('adpReasonTagged'));
    else if (item.inStory) parts.push(App.t('adpReasonInStory'));
    return parts.join(' · ');
  }
 S.adaptiveReasonLabel = adaptiveReasonLabel;


  function adaptiveBodyHtml(st) {
    var d = S.adaptiveUi.data;
    if (S.adaptiveUi.loading || !d) return '<div class="adp-loading">' + U.esc(App.t('adpLoading')) + '</div>';
    var picks = d.picks || [];
    var html = '';
    /* ملاحظة التعرّض القريب — مكتوبة للتعلم قبل أي تدريب */
    html += '<div class="adp-note">' + U.esc(App.t('adpExposureNote')) + '</div>';
    /* أسئلة نهاية القصة من المهمة 21 — تُستعمل كما هي بلا توليد مكرر */
    var record = S.sqRecordOf(st);
    if (record && record.status === 'ready' && Array.isArray(record.questions) && record.questions.length) {
      html += '<div class="adp-qs-line"><span>' + U.esc(App.tf('adpQsReady', { n: U.fmtInt(record.questions.length) })) + '</span>' +
        '<button type="button" class="adp-btn adp-btn-ghost" data-adaptive-action="open-questions">' + U.esc(App.t('adpOpenQuestions')) + '</button></div>';
    } else {
      html += '<div class="adp-qs-line adp-qs-none"><span>' + U.esc(App.t('adpQsNone')) + '</span></div>';
    }
    if (!picks.length) {
      html += '<div class="adp-empty">' + U.esc(App.t('adpEmptyWeak')) + '</div>';
    } else {
      if (picks.length < App.adaptive.MIN_PICKS_TARGET) {
        html += '<div class="adp-note adp-note-warn">' + U.esc(App.t('adpFewWeak')) + '</div>';
      }
      html += '<div class="adp-picks-title">' + U.esc(App.t('adpPicksTitle')) + '</div>';
      html += picks.map(function (p) {
        var checked = S.adaptiveUi.selected[p.cardId] !== false; /* مختارة افتراضياً — قابلة للتعديل */
        return '<label class="adp-pick"><input type="checkbox" class="adp-pick-check" data-card-id="' + U.esc(p.cardId) + '"' + (checked ? ' checked' : '') + ' />' +
          '<span class="adp-pick-front" dir="auto">' + U.esc(p.front) + '</span>' +
          '<span class="adp-pick-back" dir="rtl">' + U.esc(p.back || '') + '</span>' +
          '<span class="adp-badges">' + U.esc(S.adaptiveReasonLabel(p)) + '</span></label>' +
          '<div class="adp-training" data-training="' + U.esc(p.cardId) + '">' + S.adaptiveTrainingHtml(p) + '</div>';
      }).join('');
    }
    if ((d.excluded || []).length) {
      html += '<div class="adp-excluded-title">' + U.esc(App.t('adpExcludedTitle')) + '</div>';
      html += d.excluded.map(function (p) {
        return '<div class="adp-pick adp-pick-excluded"><span class="adp-pick-front" dir="auto">' + U.esc(p.front) + '</span>' +
          '<span class="adp-badge adp-badge-excluded">' + U.esc(App.t('adpExcludedSession')) + '</span></div>';
      }).join('');
    }
    return html;
  }
 S.adaptiveBodyHtml = adaptiveBodyHtml;


  /* منطقة التدريب لكل تعبير مختار: فراغات في سياق جديد — تُبنى عند الطلب فقط */
  function adaptiveTrainingHtml(p) {
    var t = S.adaptiveUi.training[p.cardId];
    if (!t) {
      return '<button type="button" class="adp-btn" data-adaptive-action="start-training" data-card-id="' + U.esc(p.cardId) + '">' +
        U.esc(App.t('adpStartTraining')) + '</button>';
    }
    if (t.none || !t.cloze) {
      /* لا سياق جديد متاح محلياً — حالة صادقة بلا اختلاق جمل */
      return '<div class="adp-hint adp-hint-warn">' + U.esc(App.t('adpNoContext')) + '</div>';
    }
    var inner = '<div class="adp-cloze-src">' + U.esc(App.t(t.cloze.source === 'example' ? 'adpCtxExample' : 'adpCtxStory')) + '</div>' +
      '<div class="adp-cloze-mask" dir="ltr">' + U.esc(t.cloze.mask) + '</div>';
    if (t.done) {
      var r = t.result;
      var resCls = r.targetUsed ? 'adp-res-ok' : (r.feedbackAr === 'mixup' ? 'adp-res-warn' : 'adp-res-bad');
      var resText = r.targetUsed ? App.t('adpResTarget')
        : (r.feedbackAr === 'mixup' ? App.t('adpResMixup')
          : (r.feedbackAr === 'empty' ? App.t('adpResEmpty') : App.t('adpResMismatch')));
      inner += '<div class="adp-result ' + resCls + '">' + U.esc(resText) + '</div>';
      if (r.patterns && r.patterns.length) {
        inner += '<div class="adp-patterns">' + r.patterns.map(function (pt) { return '<div>' + U.esc(pt.feedbackAr || '') + '</div>'; }).join('') + '</div>';
      }
      /* لا حدث مراجعة إطلاقاً: الكشف لا يرفع درجة الذاكرة، والتقييم الذاتي سجلّ تدريب فقط */
      inner += '<div class="adp-self-row"><span>' + U.esc(App.t('adpSelfTitle')) + '</span>' +
        '<button type="button" class="adp-btn adp-btn-ghost" data-adaptive-action="self" data-self="comm" data-card-id="' + U.esc(p.cardId) + '">' + U.esc(App.t('adpSelfComm')) + '</button>' +
        '<button type="button" class="adp-btn adp-btn-ghost" data-adaptive-action="self" data-self="none" data-card-id="' + U.esc(p.cardId) + '">' + U.esc(App.t('adpSelfNone')) + '</button></div>';
      if (t.revealed) {
        inner += '<div class="adp-reveal-note">' + U.esc(App.t('adpRevealNote')) + '</div>';
      } else {
        inner += '<button type="button" class="adp-btn adp-btn-ghost" data-adaptive-action="reveal" data-card-id="' + U.esc(p.cardId) + '">' + U.esc(App.t('adpReveal')) + '</button>';
      }
      if (t.selfSaved) inner += '<div class="adp-saved">' + U.esc(App.t('adpSelfSaved')) + '</div>';
    } else {
      inner += '<div class="adp-answer-row"><input type="text" class="adp-answer-input" dir="ltr" placeholder="' + U.esc(App.t('adpAnswerPh')) + '" data-card-id="' + U.esc(p.cardId) + '" />' +
        '<button type="button" class="adp-btn" data-adaptive-action="check" data-card-id="' + U.esc(p.cardId) + '">' + U.esc(App.t('adpCheck')) + '</button>' +
        '<button type="button" class="adp-btn adp-btn-ghost" data-adaptive-action="reveal" data-card-id="' + U.esc(p.cardId) + '">' + U.esc(App.t('adpReveal')) + '</button></div>' +
        '<div class="adp-hint">' + U.esc(App.t('adpNoAudioNote')) + '</div>';
    }
    return inner;
  }
 S.adaptiveTrainingHtml = adaptiveTrainingHtml;


  function renderAdaptiveBody(st) {
    var host = getEl('adaptiveBody');
    if (!host) return;
    host.innerHTML = S.adaptiveBodyHtml(st);
  }
 S.renderAdaptiveBody = renderAdaptiveBody;


  /* طي/فتح اللوحة التكيفية — الفتح هو ما يبدأ الحساب والتسجيل (وضع اختياري حقيقي) */
  function adaptiveTogglePanel() {
    S.adaptiveUi.open = !S.adaptiveUi.open;
    S.renderAdaptive();
  }
 S.adaptiveTogglePanel = adaptiveTogglePanel;


  /* العرض الرئيسي — القراءة فقط من kv والقصص والبطاقات: صفر شبكة وصفر صوت */
  function renderAdaptive() {
    var sec = getEl('adaptiveSection');
    if (!sec) return Promise.resolve();
    var st = App.state.lastStory;
    if (!App.state.settings.adaptiveMode || !st || !st.story) { sec.style.display = 'none'; return Promise.resolve(); }
    sec.style.display = 'block';
    if (S.adaptiveUi.storyId !== st.id) {
      S.adaptiveUi.storyId = st.id || null;
      S.adaptiveUi.open = false;
      S.adaptiveUi.selected = {};
      S.adaptiveUi.training = {};
      S.adaptiveUi.results = {};
      S.adaptiveUi.data = null;
      S.adaptiveUi.loading = false;
    }
    var toggle = getEl('adaptiveToggle');
    if (toggle) toggle.setAttribute('aria-expanded', S.adaptiveUi.open ? 'true' : 'false');
    var body = getEl('adaptiveBody');
    if (body) body.style.display = S.adaptiveUi.open ? 'block' : 'none';
    if (!S.adaptiveUi.open) return Promise.resolve();
    if (S.adaptiveUi.data) { S.renderAdaptiveBody(st); return Promise.resolve(); }
    if (S.adaptiveUi.loading) return Promise.resolve();
    S.adaptiveUi.loading = true;
    S.renderAdaptiveBody(st);
    /* المهمة 33: اختيار الضعف يقرأ سجل المراجعات — يضمن تحميله أولاً بلا تغيير الفهارس */
    return App.store.ensureReviews().catch(function () {}).then(function () {
    return Promise.all([
      App.store.getMeanings().catch(function () { return []; }),
      (App.store.listStories ? App.store.listStories() : Promise.resolve([])).catch(function () { return []; }),
      S.adaptiveExposures(),
      S.adaptiveAttempts(),
      S.diagWrittenLog()
    ]).then(function (r) {
      var meaningsById = {};
      (r[0] || []).forEach(function (m) { if (m && !m.deletedAt) meaningsById[m.id] = m; });
      var s = App.state.session;
      /* البطاقات القادمة في الجلسة الجارية = ستُختبر فوراً → مستبعدة من الاقتراح */
      var sessionIds = s ? (s.queue || []).slice(s.idx || 0).map(function (c) { return c.id; }) : [];
      /* سجل الأخطاء المكتوبة (المهمة 23) هو مصدر نمط الضعف المكتوب */
      var picks = App.adaptive.pickWeakForStory({
        story: st, cards: App.state.cards || [], reviews: App.state.reviews || [],
        writtenEntries: r[4] || [], sessionQueueIds: sessionIds, meaningsById: meaningsById
      });
      S.adaptiveUi.data = {
        picks: picks.picks, excluded: picks.excluded, insufficient: picks.insufficient,
        meaningsById: meaningsById, stories: r[1] || [], attempts: r[3] || []
      };
      S.adaptiveUi.loading = false;
      /* العرض نفسه تعرّض قريب — يُسجّل مرة واحدة لكل بطاقة داخل النافذة */
      return S.adaptiveLogExposures(picks.picks, st).then(function () {
        S.renderAdaptiveBody(st);
      });
    }).catch(function (e) {
      S.adaptiveUi.loading = false;
      console.warn('adaptive render failed', e);
    });
    });
  }
 S.renderAdaptive = renderAdaptive;


  /* بدء التدريب: سياق جديد (أمثلة أخرى/قصص أخرى) — جملة التعرّض مستبعدة حصراً */
  function adaptiveStartTraining(cardId) {
    var d = S.adaptiveUi.data;
    var st = App.state.lastStory;
    if (!d || !st) return;
    var p = (d.picks || []).filter(function (x) { return x.cardId === cardId; })[0];
    if (!p) return;
    var meaning = d.meaningsById[p.meaningId] || {};
    /* المستبعد من السياق: نص القصة + جملة مثال مقترح المهمة 23 إن وجد (جمل التعرّض حصراً) */
    var exclude = [st.story];
    S.diagSuggestions().then(function (sugs) {
      (sugs || []).forEach(function (s) {
        if (s.type === 'example' && s.draft && s.draft.text && (s.meaningId === p.meaningId)) exclude.push(s.draft.text);
      });
      var ctxs = App.adaptive.newContexts({
        meaning: meaning, story: st, stories: d.stories || [],
        target: p.front, pos: meaning.pos, excludeTexts: exclude
      });
      if (!ctxs.length) {
        S.adaptiveUi.training[cardId] = { none: true };
        S.renderAdaptiveBody(st);
        return;
      }
      var cloze = App.adaptive.buildCloze(ctxs[0]);
      S.adaptiveUi.training[cardId] = { ctx: ctxs[0], cloze: cloze, done: false, revealed: false };
      S.renderAdaptiveBody(st);
    }).catch(function (e) { console.warn('adaptive training start failed', e); });
  }
 S.adaptiveStartTraining = adaptiveStartTraining;


  /* حفظ محاولة التدريب: سجل التكيف + سجل الأخطاء المكتوبة (المهمة 23) — صفر مراجعات */
  function adaptiveSaveAttempt(p, t, extra) {
    var st = App.state.lastStory;
    var now = Date.now();
    var attempt = {
      ts: now, localDate: App.diagnostics.dayKey(now),
      storyId: st ? (st.id || null) : null,
      cardId: p.cardId, meaningId: p.meaningId,
      kind: 'cloze', source: t.cloze ? t.cloze.source : null,
      answer: String((t.answer || '')).slice(0, 200),
      expected: t.cloze ? t.cloze.answer : '',
      targetUsed: !!extra.targetUsed,
      communicationOk: (extra.communicationOk === true) ? true : ((extra.communicationOk === false) ? false : null),
      revealed: !!t.revealed, self: extra.self || null
    };
    return S.adaptiveAttempts().then(function (list) {
      list.push(attempt);
      if (list.length > App.adaptive.LOG_CAP) list = list.slice(list.length - App.adaptive.LOG_CAP);
      return S.diagKvSet(S.ADAPTIVE_ATT_KEY, list);
    }).then(function () {
      /* التكامل مع المهمة 23: المحاولة المكتوبة تدخل سجل الأخطاء بأنماطها المحلية */
      var entry = {
        ts: now, localDate: attempt.localDate,
        storyId: attempt.storyId, cardId: p.cardId, meaningId: p.meaningId,
        text: attempt.answer, target: attempt.expected,
        patterns: (extra.patterns || []).slice(0, 8)
      };
      return S.diagWrittenLog().then(function (log) {
        log.push(entry);
        return S.diagKvSet(S.DIAG_LOG_KEY, App.diagnostics.capLog(log));
      });
    }).catch(function (e) { console.warn('adaptive attempt save failed', e); });
  }
 S.adaptiveSaveAttempt = adaptiveSaveAttempt;


  function adaptiveCheck(cardId) {
    var d = S.adaptiveUi.data;
    var st = App.state.lastStory;
    if (!d || !st) return;
    var p = (d.picks || []).filter(function (x) { return x.cardId === cardId; })[0];
    var t = S.adaptiveUi.training[cardId];
    if (!p || !t || !t.cloze) return;
    /* الإجابة من مخزن الكتابة الحي (مستمع الإدخال) — والعنصر بديل عند توفره */
    var input = getEl('adaptiveBody') ? getEl('adaptiveBody').querySelector('.adp-answer-input[data-card-id="' + cardId + '"]') : null;
    var answer = (S.adaptiveUi.answers && S.adaptiveUi.answers[cardId] != null) ? S.adaptiveUi.answers[cardId] : (input ? input.value : '');
    t.answer = answer;
    var meaning = d.meaningsById[p.meaningId] || {};
    var res = App.adaptive.gradeCloze(answer, t.cloze.answer, { pos: meaning.pos });
    t.result = res;
    t.done = true;
    S.adaptiveUi.results[cardId] = res;
    S.renderAdaptiveBody(st);
    S.adaptiveSaveAttempt(p, t, { targetUsed: res.targetUsed, communicationOk: null, patterns: res.patterns, self: null });
  }
 S.adaptiveCheck = adaptiveCheck;


  function adaptiveReveal(cardId) {
    var st = App.state.lastStory;
    var d = S.adaptiveUi.data;
    var t = S.adaptiveUi.training[cardId];
    if (!t || !t.cloze || !st) return;
    t.revealed = true;
    if (!t.done) { t.done = true; t.answer = ''; t.result = App.adaptive.gradeCloze('', t.cloze.answer, {}); }
    S.renderAdaptiveBody(st);
    /* الكشف = تعرّض قريب إضافي — لا تقييم ولا حدث مراجعة (درجة الذاكرة كما هي) */
    S.adaptiveExposures().then(function (list) {
      var p = (d.picks || []).filter(function (x) { return x.cardId === cardId; })[0];
      if (!p) return;
      var events = [{ ts: Date.now(), kind: 'adaptive-reveal', cardId: p.cardId, meaningId: p.meaningId, storyId: st.id || null }].concat(list || []);
      return S.diagKvSet(S.ADAPTIVE_EXP_KEY, App.adaptive.dedupeExposures(events));
    }).catch(function (e) { console.warn('adaptive reveal log failed', e); });
    if (t.done && t.result) {
      var p2 = (d.picks || []).filter(function (x) { return x.cardId === cardId; })[0];
      if (p2) S.adaptiveSaveAttempt(p2, t, { targetUsed: t.result.targetUsed, communicationOk: null, patterns: t.result.patterns, self: null });
    }
  }
 S.adaptiveReveal = adaptiveReveal;


  function adaptiveSelf(cardId, selfKind) {
    var st = App.state.lastStory;
    var d = S.adaptiveUi.data;
    if (!d || !st) return;
    var p = (d.picks || []).filter(function (x) { return x.cardId === cardId; })[0];
    var t = S.adaptiveUi.training[cardId];
    if (!p || !t) return;
    t.selfSaved = selfKind;
    /* التقييم الذاتي حسم صحة التواصل — بلا أي حدث مراجعة على البطاقة إطلاقاً */
    S.adaptiveSaveAttempt(p, t, {
      targetUsed: t.result ? t.result.targetUsed : false,
      communicationOk: selfKind === 'comm' ? true : false,
      patterns: t.result ? t.result.patterns : [], self: selfKind
    });
    S.renderAdaptiveBody(st);
  }
 S.adaptiveSelf = adaptiveSelf;


  /* ربط أزرار الوضع التكيفي — مفوَّض واحد بلا صوت ولا شبكة */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-adaptive-action]') : null;
    if (!t) return;
    e.preventDefault();
    var act = t.getAttribute('data-adaptive-action');
    var id = t.getAttribute('data-card-id');
    if (act === 'start-training') S.adaptiveStartTraining(id);
    else if (act === 'check') S.adaptiveCheck(id);
    else if (act === 'reveal') S.adaptiveReveal(id);
    else if (act === 'self') S.adaptiveSelf(id, t.getAttribute('data-self'));
    else if (act === 'open-questions') S.storyQuestionsToggle();
  });

  /* تعديل الاختيارات — أزرار الاختيار تُحدَّث فوراً، والإجابات تُلتقط حياً أثناء الكتابة */
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('adp-answer-input')) return;
    var cardId = t.getAttribute('data-card-id');
    if (cardId) S.adaptiveUi.answers[cardId] = t.value;
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('adp-pick-check')) return;
    var cardId = t.getAttribute('data-card-id');
    if (!cardId) return;
    S.adaptiveUi.selected[cardId] = t.checked;
    var st = App.state.lastStory;
    if (st && S.adaptiveUi.data) S.renderAdaptiveBody(st);
  });
  window.App._hLoaded = window.App._hLoaded || [];
  window.App._hLoaded.push('stories');
})();
