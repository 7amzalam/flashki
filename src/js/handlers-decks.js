/* Flashki — handlers-decks.js : الأقسام: التحرير والإنشاء وإعادة التسمية ونافذة بطاقات القسم وملف المجموعة الأم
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

function parentChoices(exclude){
    const deckList=App.state.decks.filter(d=>!d.deletedAt);
    const lookup=new Map(deckList.map(d=>[d.id,d]));
    return App.fullDeckPaths(deckList).filter(d=>{
      let cur=d;
      const seen=new Set();
      while(cur){
        if(cur.id===exclude||seen.has(cur.id))return false;
        seen.add(cur.id);cur=lookup.get(cur.parentId);
      }
      return true;
    }).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  }
 S.parentChoices = parentChoices;

  function populateParents(mode,exclude,id){
    const el=getEl(mode+'DeckParent');
    const ar=App.state.lang==='ar';
    el.previousElementSibling.textContent=ar?'داخل القسم':'Parent deck';
    el.replaceChildren(new Option(ar?'قسم رئيسي مستقل':'Top level',''));
    for(const d of S.parentChoices(exclude))el.add(new Option(d.name.replaceAll('::','  ›  '),d.id));
    el.value=id||'';
  }
 S.populateParents = populateParents;

  function validPlacement(name,parent,id){
    if(parent&&!S.parentChoices(id).some(x=>x.id===parent)){
      U.toast('اختر قسمًا أبًا صالحًا','error');return false;
    }
    const key=x=>x.trim().normalize('NFC').toLowerCase();
    if(App.state.decks.some(d=>!d.deletedAt&&d.id!==id&&(d.parentId||null)===parent&&key(d.name)===key(name))){
      U.toast('يوجد قسم بهذا الاسم في المكان نفسه','error');return false;
    }
    if(name.includes('::')&&App.render.deckById(id)?.name!==name){
      U.toast('اختر القسم الأب من القائمة واكتب اسم الدرس وحده','error');return false;
    }
    return true;
  }
 S.validPlacement = validPlacement;

  function duplicateParent(decks,deck) {
    if(!deck?.parentId || !/^(?:Anki · |مسار Anki: )/.test(deck.desc||''))return;
    const key=d=>d.name.trim().normalize('NFC').replace(/\s+/g,' ').toLowerCase();
    const parent=decks.find(d=>d.id===deck.parentId && !d.deletedAt);
    if(!parent || key(parent)!==key(deck) || parent.id===deck.id)return;
    const children=decks.filter(d=>d.parentId===deck.id);
    if(!children.length || children.some(d=>d.deletedAt) || App.store.deckBranch(decks,deck.id).has(parent.id))return;
    const siblings=new Set(decks.filter(d=>d.parentId===parent.id && !d.deletedAt).map(key));
    if(!children.some(d=>siblings.has(key(d))))return parent;
  }

  async function flattenDuplicate(deck,button) {
    if(button.disabled || !confirm(App.t('flattenConfirm')))return;
    button.disabled=true;
    try {
      if(App.vault)await App.vault.before('import');
      const decks=await D.getAll('decks');
      const current=decks.find(d=>d.id===deck.id && !d.deletedAt);
      const parent=duplicateParent(decks,current);
      if(!parent || parent.id!==deck.parentId)throw Error(App.t('importParentUnavailable'));
      // Move only children. Keep every card, review and deck ID intact. Trash only an empty wrapper.
      const now=Date.now();
      await D.runAtomic([
        {sql:`UPDATE decks SET deleted_at=?,updated_at=? WHERE id=? AND parent_id=? AND deleted_at IS NULL
              AND NOT EXISTS(SELECT 1 FROM cards WHERE deck_id=?)
              AND NOT EXISTS(SELECT 1 FROM meanings WHERE deck_id=?)
              AND NOT EXISTS(SELECT 1 FROM questions WHERE deck_id=?)
              AND NOT EXISTS(SELECT 1 FROM decks WHERE parent_id=? AND deleted_at IS NOT NULL)`,
         params:[now,now,deck.id,parent.id,deck.id,deck.id,deck.id,deck.id]},
        {sql:'UPDATE decks SET parent_id=?,updated_at=? WHERE parent_id=? AND EXISTS(SELECT 1 FROM decks WHERE id=? AND deleted_at=?)',
         params:[parent.id,now,deck.id,deck.id,now]}
      ]);
      App.state.decks=await App.store.getDecks();
      if(App.state.decks.some(d=>d.id===deck.id))throw Error(App.t('saveFailed'));
      closeModal('editDeckModal');
      getEl('libQuery').value='';
      App.render.renderAll();
      App.library.reveal(parent.id);
      U.toast(App.t('deckSaved'),'success');
    }catch(error){U.toast(error.message,'error');}
    finally{button.disabled=false;}
  }

  function openEditDeck(id) {
    var d = App.render.deckById(id);
    if (!d) return;
    App.state.editingDeckId = id;
    getEl('deckLimit').value=App.state.settings.deckLimits?.[id]??'';
    const repair=getEl('flattenDuplicateDeck');
    repair.hidden=!duplicateParent(App.state.decks,d) || App.state.cards.some(c=>c.deckId===id);
    repair.onclick=()=>flattenDuplicate(d,repair);
    S.populateParents('edit',id,d.parentId);
    getEl('editDeckName').value = d.name;
    getEl('editDeckDesc').value = d.desc || '';
    App.render.renderEmojiRow(d.icon || '📚', 'emojiRow');
    App.render.renderColorRow(d.color || App.store.DECK_COLORS[0], 'colorRowEdit');
    showModal('editDeckModal');
  }
 S.openEditDeck = openEditDeck;


  function confirmSaveDeck() {
    var d = App.render.deckById(App.state.editingDeckId);
    if (!d) return;
    var name = getEl('editDeckName').value.trim();
    if (!name) { U.toast(App.t('deckNameRequired'), 'error'); return; }
    var emoji = getEl('emojiRow').querySelector('.emoji-opt.selected');
    var sel = getEl('colorRowEdit').querySelector('.color-swatch.selected');
    const parent=getEl('editDeckParent').value||null;
    if(!S.validPlacement(name,parent,d.id))return;
    const input=getEl('deckLimit');
    if(!input.reportValidity())return;
    const limits={...App.state.settings.deckLimits};
    if(input.value==='')delete limits[d.id];
    else limits[d.id]=input.valueAsNumber;
    const original=d;
    d={...d,parentId:parent};
    d.name = name;
    d.desc = getEl('editDeckDesc').value.trim();
    if (emoji) d.icon = emoji.getAttribute('data-emoji');
    if (sel) d.color = sel.getAttribute('data-color');
    d.updatedAt = Date.now();
    App.store.saveDeck(d,{...App.state.settings,deckLimits:limits}).then(function () {
      App.state.settings.deckLimits=limits;
      Object.assign(original,d);
      if(App.state.lastView==='decks')getEl('libQuery').value='';
      closeModal('editDeckModal');
      U.toast(App.t('deckSaved'), 'success');
      App.render.renderAll();
      App.library.reveal(d.id);
    }).catch(()=>U.toast('تعذّر حفظ القسم','error'));
  }
 S.confirmSaveDeck = confirmSaveDeck;


  async function confirmDeleteDeck() {
    const id=App.state.editingDeckId, btn=getEl('deleteDeckBtn');
    const deck=App.state.decks.find(d=>d.id===id);
    if(!id || !deck || btn.disabled)return;
    const branch=App.store.deckBranch(App.state.decks,id);
    const n=App.state.cards.filter(c=>branch.has(c.deckId)&&!c.deletedAt).length;
    const message=App.state.lang==='ar'
      ? 'نقل «'+deck.name+'» إلى السلة؟\nالأقسام الفرعية: '+(branch.size-1)+' · البطاقات: '+n+'\nيمكنك استعادة الشجرة من سلة المحذوفات.'
      : 'Move “'+deck.name+'” to trash with '+(branch.size-1)+' subdecks and '+n+' cards? You can restore the tree.';
    if(!confirm(message))return;
    btn.disabled=true;
    try{
      const ids=await App.store.deleteDeck(id,branch);
      App.state.decks=App.state.decks.filter(d=>!ids.has(d.id));
      App.state.cards=App.state.cards.filter(c=>!ids.has(c.deckId));
      App.state.meanings=(App.state.meanings||[]).filter(m=>!ids.has(m.deckId));
      closeModal('editDeckModal');
      U.toast(App.t('deckTrashed'),'success');
      App.render.renderAll();
    }catch(error){U.toast(error.message,'error',8000);}
    finally{btn.disabled=false;}
  }
 S.confirmDeleteDeck = confirmDeleteDeck;


  /* ---------- deck creation ---------- */
  /* اسم مقترح ديناميكي: "{لغة الهدف بلغة الواجهة} · {كلمة مفردات بلغة الواجهة}"
     مثال: target=de, ui=ar → "الألمانية · مفردات" / target=de, ui=en → "German · Vocabulary" */
  function suggestedDeckName() {
    var p = App.state.profile || { targetLang: 'en' };
    return App.tf('deckSuggestName', { lang: U.langName(p.targetLang, App.state.lang) });
  }
 S.suggestedDeckName = suggestedDeckName;


  /* ── حماية فقدان البيانات (خلل حرج): لو لم يوجد قسم ننشئه تلقائياً بالاسم المقترح.
     كانت البطاقات تُدفع للذاكرة بلا deckId وتفشل كتابة SQLite بصمت
     (NOT NULL cards.deck_id) → تظهر بالواجهة ثم تختفي بعد إعادة التشغيل ── */
  function ensureDeck(preferredId) {
    if (preferredId && preferredId !== '__new__') return Promise.resolve(preferredId);
    if (App.state.decks && App.state.decks.length) return Promise.resolve(App.state.decks[0].id);
    var deck = { id: U.uid(), name: S.suggestedDeckName(), desc: '', icon: '📚', color: App.store.DECK_COLORS[0], createdAt: Date.now() };
    return App.store.saveDeck(deck).then(function () {
      App.state.decks.push(deck);
      App.render.renderAll();
      U.toast(App.tf('autoDeckCreated', { name: deck.name }), 'success');
      return deck.id;
    });
  }
 S.ensureDeck = ensureDeck;


  function openCreateDeck(parentId) {
    S.populateParents('new',null,parentId);
    const name=getEl('newDeckName');
    name.value=parentId?'':S.suggestedDeckName();
    name.placeholder=App.state.lang==='ar'?(parentId?'مثال: 01 · التعارف':'مثال: Nicos Weg'):(parentId?'01 · Introductions':'Nicos Weg');
    getEl('newDeckDesc').value = '';
    App.render.renderColorRow(App.store.DECK_COLORS[0]);
    showModal('createDeckModal');
    setTimeout(function () { getEl('newDeckName').focus(); getEl('newDeckName').select(); }, 120);
  }
 S.openCreateDeck = openCreateDeck;


  function confirmCreateDeck() {
    var name = getEl('newDeckName').value.trim();
    if (!name) { U.toast(App.t('deckNameRequired'), 'error'); return; }
    const parentId=getEl('newDeckParent').value||null;
    const confirmButton=getEl('createDeckConfirm');
    if(confirmButton.disabled||!S.validPlacement(name,parentId,null))return;
    confirmButton.disabled=true;
    var sel = getEl('colorRow').querySelector('.color-swatch.selected');
    var deck = {
      parentId,
      id: U.uid(), name: name, desc: getEl('newDeckDesc').value.trim(),
      color: sel ? sel.getAttribute('data-color') : App.store.DECK_COLORS[0],
      createdAt: Date.now()
    };
    App.store.saveDeck(deck).then(function () {
      App.state.decks.push(deck);
      closeModal('createDeckModal');
      if(App.state.lastView==='decks'){
        App.state.deckSrcFilter='all';getEl('libQuery').value='';
      }
      U.toast(App.t('deckCreated'), 'success');
      App.render.renderAll();
      var ds = getEl('deckSelect');
      if (ds) ds.value = deck.id;
      if(App.state.lessonDestination)App.state.lessonDestination=deck.id;
      App.library.reveal(deck.id);
      S.rememberAddDefaults(deck.id, (App.state.profile || {}).targetLang); /* المهمة 13: القسم المنشأ حديثاً يصبح «آخر قسم» */
    }).catch(()=>U.toast('تعذّر إنشاء القسم','error')).finally(()=>{confirmButton.disabled=false;});
  }
 S.confirmCreateDeck = confirmCreateDeck;


  /* ═════════ إعادة تسمية القسم (من داخل التصفح) ═════════ */
  var renameDeckId = null;
 S.renameDeckId = renameDeckId;

  function openRenameDeck() {
    var f = App.state.browseFilter;
    var deck = null;
    App.state.decks.forEach(function (d) { if (d.id === f) deck = d; });
    if (!deck) return;
    S.renameDeckId = deck.id;
    getEl('renameDeckInput').value = deck.name;
    showModal('renameDeckModal');
    setTimeout(function () { getEl('renameDeckInput').focus(); getEl('renameDeckInput').select(); }, 120);
  }
 S.openRenameDeck = openRenameDeck;


  function confirmRenameDeck() {
    var name = (getEl('renameDeckInput').value || '').trim();
    if (!name) { U.toast(App.t('deckNameRequired'), 'error'); return; }
    var deck = null;
    App.state.decks.forEach(function (d) { if (d.id === S.renameDeckId) deck = d; });
    if (!deck || name === deck.name) { closeModal('renameDeckModal'); return; }
    deck.name = name;
    deck.updatedAt = Date.now();
    App.store.saveDeck(deck).then(function () {
      closeModal('renameDeckModal');
      U.toast(App.t('deckRenamed'), 'success');
      App.render.renderAll();
    }, function (err) {
      U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
    });
  }
 S.confirmRenameDeck = confirmRenameDeck;
var _groupDeckId = null;
 S._groupDeckId = _groupDeckId;

  function openDeckGroupModal(deckId) {
    var deck = null;
    (App.state.decks || []).forEach(function (d) { if (d.id === deckId && !d.deletedAt) deck = d; });
    if (!deck) return;
    S._groupDeckId = deckId;
    var kids = (App.state.decks || []).filter(function (d) { return !d.deletedAt && d.parentId === deckId; });
    getEl('deckGroupModalTitle').textContent = (deck.icon ? deck.icon + ' ' : '') + deck.name;
    var selD = App.selectToday({ deckId: deckId });
    var readyN = (selD.due ? selD.due.length : 0) + (selD.freshAllowed ? selD.freshAllowed.length : 0);
    var allSub = getEl('deckGroupAllSub');
    if (allSub) allSub.textContent = App.tf('groupLearnAllSub', { n: readyN });
    var secEl = getEl('deckGroupSections');
    if (secEl) secEl.style.display = 'none';
    var listEl = getEl('deckGroupSecList');
    if (listEl) {
      listEl.innerHTML = kids.length ? kids.map(function (cd) {
        var s = App.selectToday({ deckId: cd.id });
        var readyC = s.due.length + s.freshAllowed.length;
        return '<button class="deck-kid" data-open-session data-deck="' + cd.id + '" style="--accent:' + (cd.color || '#8b5cf6') + '">' +
          '<div class="deck-kid-info"><div class="deck-kid-name">' + (cd.icon ? cd.icon + ' ' : '') + U.esc(cd.name) + '</div>' +
          '<div class="deck-kid-sub">' + U.fmtInt(s.deckTotal) + ' ' + App.t('cardUnit') +
          (readyC > 0 ? ' · <b style="color:' + (cd.color || '#a78bfa') + '">' + U.fmtInt(readyC) + ' ' + App.t('readyNowShort') + '</b>' : '') + '</div></div>' +
          '<span class="deck-kid-go" aria-hidden="true">▶</span></button>';
      }).join('') : '<div class="import-file-name">' + App.t('groupNoSections') + '</div>';
    }
    showModal('deckGroupModal');
  }
 S.openDeckGroupModal = openDeckGroupModal;


  /* ═════════ إدارة وتعديل كلمات القسم المختار (Deck Cards Modal) ═════════ */
  function openDeckCardsModal(deckId) {
    if (!deckId) return;
    App.state.managingDeckId = deckId;
    var searchInput = getEl('deckCardsSearchInput');
    if (searchInput) searchInput.value = '';
    App.render.renderDeckCardsList(deckId, '');
    showModal('deckCardsModal');
  }
 S.openDeckCardsModal = openDeckCardsModal;


  var inlineCardImages = {};
 S.inlineCardImages = inlineCardImages;


  function enterInlineCardEdit(cardId) {
    var item = getEl('deckCardItem_' + cardId);
    if (!item) return;
    var c = App.state.cards.filter(function (x) { return x.id === cardId; })[0];
    if (!c) return;
    delete S.inlineCardImages[cardId];

    var p = App.state.profile || {};
    var targetName = U.langName(c.lang || p.targetLang || 'de', App.state.lang);
    var nativeName = U.langName(p.nativeLang || 'ar', App.state.lang);

    item.innerHTML =
      '<div class="deck-card-inline-edit">' +
        '<div class="deck-card-image-edit-row">' +
          '<div class="deck-card-thumb-wrap" id="inlineThumbWrap_' + c.id + '">' +
            (c.imagePath ? '<img class="deck-card-thumb" id="inlineImg_' + c.id + '" data-img-path="' + U.esc(c.imagePath) + '" alt="" />' : '<div class="deck-card-no-img">' + App.t('noImageYet') + '</div>') +
          '</div>' +
          '<div class="deck-card-image-edit-actions">' +
            '<label class="btn-ghost btn-sm" style="cursor:pointer;display:inline-flex;align-items:center;gap:6px">' +
              '<span>📷 ' + (c.imagePath ? App.t('changeImage') : App.t('addImage')) + '</span>' +
              '<input type="file" id="inlineImgInput_' + c.id + '" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" />' +
            '</label>' +
            (c.imagePath ? '<button type="button" class="btn-ghost btn-sm text-danger" id="inlineRemoveImg_' + c.id + '">' + App.t('removeImageBtn') + '</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="deck-card-edit-grid">' +
          '<div class="field">' +
            '<label>' + U.esc(App.tf('lblFrontLang', { lang: targetName })) + ':</label>' +
            '<input type="text" class="deck-edit-input" id="editFront_' + c.id + '" value="' + U.esc(c.front || '') + '" />' +
          '</div>' +
          '<div class="field">' +
            '<label>' + U.esc(App.tf('lblBackLang', { lang: nativeName })) + ':</label>' +
            '<input type="text" class="deck-edit-input" id="editBack_' + c.id + '" value="' + U.esc(c.back || '') + '" />' +
          '</div>' +
        '</div>' +
        /* المهمة 04 — علم الاتجاه الملتبس: كلمة بمعنيين (die Bank المصرف/المقعد) —
           يُعلَّم يدوياً ولا يُستنتج، والمراجعة تناوب عرض وجهيه */
        '<label class="field" style="flex-direction:row;align-items:center;gap:8px;justify-content:flex-start">' +
          '<input type="checkbox" id="editAmbig_' + c.id + '"' + (c.ambiguous ? ' checked' : '') + ' style="width:auto;min-width:0" />' +
          '<span style="font-size:13px">' + U.esc(App.t('ambiguousFlag')) + '</span>' +
        '</label>' +
        '<div class="deck-card-edit-grid">' +
          '<div class="field">' +
            '<label>' + U.esc(App.t('lblContextEx')) + ':</label>' +
            '<input type="text" class="deck-edit-input" id="editEx_' + c.id + '" value="' + U.esc(c.example || '') + '" placeholder="' + U.esc(App.t('examplePh')) + '" />' +
          '</div>' +
          '<div class="field">' +
            '<label>' + U.esc(App.t('lblContextExTr')) + ':</label>' +
            '<input type="text" class="deck-edit-input" id="editExTr_' + c.id + '" value="' + U.esc(c.exampleTranslation || '') + '" placeholder="' + U.esc(App.t('exampleTranslationPh')) + '" />' +
          '</div>' +
        '</div>' +
        '<div class="deck-card-edit-actions">' +
          '<button type="button" class="btn-primary btn-sm" data-action="save-inline-card" data-id="' + c.id + '">💾 ' + U.esc(App.t('saveChanges')) + '</button>' +
          '<button type="button" class="btn-ghost btn-sm" data-action="cancel-inline-card" data-id="' + c.id + '">' + U.esc(App.t('cancel')) + '</button>' +
        '</div>' +
      '</div>';

    if (c.imagePath) {
      var thumbImg = getEl('inlineImg_' + c.id);
      if (thumbImg) {
        if (c.imagePath.indexOf('data:') === 0) thumbImg.src = c.imagePath;
        else App.handlers.imagePathToSrc(c.imagePath).then(function (src) { if (src) thumbImg.src = src; });
      }
    }

    var inp = getEl('inlineImgInput_' + c.id);
    if (inp) {
      inp.addEventListener('change', function () {
        var file = this.files && this.files[0];
        if (!file) return;
        U.compressImage(file, 1080, 0.82).then(function (res) {
          S.inlineCardImages[cardId] = res;
          var wrap = getEl('inlineThumbWrap_' + cardId);
          if (wrap) wrap.innerHTML = '<img class="deck-card-thumb" src="' + res.dataUrl + '" alt="" />';
          U.toast('✓ تم ضغط وتحديث الصورة', 'success');
        });
      });
    }

    var remBtn = getEl('inlineRemoveImg_' + c.id);
    if (remBtn) {
      remBtn.addEventListener('click', function (e) {
        e.preventDefault();
        S.inlineCardImages[cardId] = 'removed';
        var wrap = getEl('inlineThumbWrap_' + cardId);
        if (wrap) wrap.innerHTML = '<div class="deck-card-no-img">' + App.t('noImageYet') + '</div>';
        this.style.display = 'none';
      });
    }

    var fInput = getEl('editFront_' + c.id);
    if (fInput) fInput.focus();
  }
 S.enterInlineCardEdit = enterInlineCardEdit;


  function saveInlineCard(cardId) {
    var c = App.state.cards.filter(function (x) { return x.id === cardId; })[0];
    if (!c) return;
    var frontVal = (getEl('editFront_' + c.id) || {}).value || '';
    var backVal = (getEl('editBack_' + c.id) || {}).value || '';
    var exVal = (getEl('editEx_' + c.id) || {}).value || '';
    var exTrVal = (getEl('editExTr_' + c.id) || {}).value || '';

    if (!frontVal.trim() || !backVal.trim()) {
      U.toast(App.t('needFrontBack') || 'يجب ملء الوجه الأول والوجه الثاني', 'error');
      return;
    }

    c.front = frontVal.trim();
    c.back = backVal.trim();
    c.example = exVal.trim();
    c.exampleTranslation = exTrVal.trim();
    /* المهمة 04 — علم الاتجاه الملتبس يُحفظ مع المعنى */
    c.ambiguous = !!((getEl('editAmbig_' + c.id) || {}).checked);
    c.updatedAt = Date.now();

    var imgAction = S.inlineCardImages[cardId];
    var imgPromise = Promise.resolve();
    if (imgAction === 'removed') {
      c.imagePath = null;
    } else if (imgAction && imgAction.dataUrl) {
      if (!S.isTauri()) {
        c.imagePath = imgAction.dataUrl;
      } else {
        imgPromise = window.__TAURI__.core.invoke('save_card_image', { cardId: c.id, dataBase64: imgAction.dataUrl })
          .then(function (rel) { c.imagePath = rel; })
          .catch(function (e) {
            U.toast(App.t('imageSaveFailed') + (e && e.message ? ' — ' + e.message : ''), 'error');
          });
      }
    }

    imgPromise.then(function () {
      delete S.inlineCardImages[cardId];
      return App.store.saveCard(c);
    }).then(function () {
      if (App.precache) App.precache.enqueueCard(c); /* النص تغيّر ربما — حدّث صوتها المخزن */
      U.toast(App.t('savedOk') || '✓ تم حفظ التعديل بنجاح', 'success');
      var search = (getEl('deckCardsSearchInput') || {}).value || '';
      App.render.renderDeckCardsList(App.state.managingDeckId, search);
      App.render.renderAll();
    }).catch(function (err) {
      U.toast(App.t('saveFailed') + ': ' + (err && err.message ? err.message : ''), 'error');
    });
  }
 S.saveInlineCard = saveInlineCard;


  function deleteDeckCard(cardId) {
    if (!cardId) return;
    App.store.deleteCard(cardId).then(function () {
      App.state.cards = App.state.cards.filter(function (c) { return c.id !== cardId; });
      U.toast('✓ تم حذف الكلمة من القسم', 'info');
      var search = (getEl('deckCardsSearchInput') || {}).value || '';
      App.render.renderDeckCardsList(App.state.managingDeckId, search);
      App.render.renderAll();
    });
  }
 S.deleteDeckCard = deleteDeckCard;


  function addEmptyDeckCard() {
    var deckId = App.state.managingDeckId;
    if (!deckId) return;
    var now = Date.now();
    var p = App.state.profile || {};
    var card = {
      id: U.uid(),
      deckId: deckId,
      front: '',
      back: '',
      example: '',
      exampleTranslation: '',
      tags: [],
      cefr: p.cefrLevel || 'B1',
      srs: App.srs.newState(now),
      createdAt: now,
      updatedAt: now
    };
    App.state.cards.unshift(card);
    var searchInput = getEl('deckCardsSearchInput');
    if (searchInput) searchInput.value = '';
    App.render.renderDeckCardsList(deckId, '');
    S.enterInlineCardEdit(card.id);
  }
 S.addEmptyDeckCard = addEmptyDeckCard;


  /* فهرس البطاقة قيد التعديل داخل نافذة النتائج (قبل الحفظ — لا علاقة له بقاعدة البيانات) */
  var aiEditIdx = -1;
 S.aiEditIdx = aiEditIdx;
  window.App._hLoaded = window.App._hLoaded || [];
  window.App._hLoaded.push('decks');
})();
