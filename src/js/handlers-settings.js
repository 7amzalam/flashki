/* Flashki — handlers-settings.js : الإعدادات: التحديثات والملف الشخصي ومفتاح Gemini ووضع النماذج والسمات وOnboarding وتدفق الذكاء الاصطناعي وتوليد الدفعات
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

var pendingUpdate = null;
 S.pendingUpdate = pendingUpdate;


  function updaterJsApi() {
    var T = window.__TAURI__;
    return (T && T.updater && typeof T.updater.check === 'function') ? T.updater : null;
  }
 S.updaterJsApi = updaterJsApi;


  let startupShown=false,installing=false,checking=false;
  const releases='https://github.com/7amzalam/flashki/releases/';
  const androidUpdates=()=>!!(window.FlashkiAndroid?.getAppInfo && App.androidHttp?.get);
  async function checkRelease(api){
    if(androidUpdates()){
      const current=JSON.parse(window.FlashkiAndroid.getAppInfo()).version;
      const response=await App.androidHttp.get(releases+'latest/download/latest.json',15000);
      if(!response||response.status!==200)throw Error('HTTP '+(response?.status||0));
      const version=JSON.parse(response.body).version;
      const valid=v=>typeof v==='string' && /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(v);
      if(!valid(version)||!valid(current))throw Error('Version');
      const now=current.split('.').map(Number);
      const delta=version.split('.').map((v,i)=>Number(v)-now[i]).find(n=>n!==0);
      return delta>0?{version,manual:true}:null;
    }
    const T=window.__TAURI__;
    const update=await (api?api.check({timeout:15000}):T.core.invoke('plugin:updater|check',{timeout:15000}));
    if(!update)return null;
    // The Linux updater asset is an AppImage. System packages are managed by the OS.
    let type='';
    try{type=String(await T.app?.getBundleType?.()).toLowerCase();}catch(_){}
    if(['deb','rpm'].includes(type)){
      if(typeof update.close==='function')await update.close().catch(()=>{});
      return {version:update.version,manual:true};
    }
    return update;
  }
  async function openRelease(update){
    if(!/^\d+\.\d+\.\d+$/.test(update.version))throw Error('Version');
    const url=releases+'tag/v'+update.version;
    if(androidUpdates())window.location.assign(url);
    else if(window.__TAURI__.opener?.openUrl)await window.__TAURI__.opener.openUrl(url);
    else await window.__TAURI__.core.invoke('plugin:opener|open_url',{url});
  }
  function showUpdateDialog(update){
    const box=getEl('startupUpdate');
    if(!box||box.open||startupShown||installing||!box.showModal)return;
    const later=getEl('startupLater'), install=getEl('startupInstall');
    getEl('startupUpdateVersion').textContent='Flashki   v'+update.version;
    getEl('startupUpdateStatus').textContent='';
    if(update.manual){
      install.textContent=App.t('downloadAppSub');
      getEl('startupUpdateText').textContent=App.t('downloadApp');
    }
    later.onclick=()=>box.close();
    install.onclick=()=>startUpdate();
    box.onkeydown=e=>e.stopPropagation();
    box.showModal();
    startupShown=true;
    later.focus({preventScroll:true});
  }
  async function startUpdate(){
    if(installing||!S.pendingUpdate)return;
    if(S.pendingUpdate.manual){
      try{await openRelease(S.pendingUpdate);}catch(_){U.toast(App.t('updateInstallFailed'),'error');}
      return;
    }
    if(!S.isTauri())return;
    const prompt=getEl('startupUpdateStatus'), st=getEl('updateStatus');
    const buttons=['startupInstall','installUpdateBtn','checkUpdateBtn'].map(getEl).filter(Boolean);
    installing=true;
    buttons.forEach(b=>b.disabled=true);
    try{
      if(prompt)prompt.textContent=App.t('updateBackupNow');
      if(st)st.textContent=App.t('updateBackupNow');
      if(App.vault)await App.vault.before('update');
      await S.installPendingUpdate();
    }catch(error){
      const message=String(error?.message||App.t('updateInstallFailed'));
      if(prompt)prompt.textContent=message;
      if(st)st.textContent=message;
      U.toast(message,'error');
    }finally{
      installing=false;
      buttons.forEach(b=>b.disabled=false);
    }
  }
  S.startUpdate=startUpdate;
  function checkAppUpdate(silent) {
    var btn = getEl('checkUpdateBtn'), st = getEl('updateStatus');
    if (!btn || btn.disabled || checking || installing) return;
    if (!S.isTauri() && !androidUpdates()) {
      U.toast(App.t('updateBrowserHint'), 'warn', 5000);
      return;
    }
    checking=true;
    var old = btn.textContent;
    btn.disabled = true;
    btn.textContent = App.t('updateChecking');
    if (st) st.textContent = App.t('updateChecking');
    var jsApi = S.updaterJsApi();
    var p = checkRelease(jsApi);
    p.then(function (update) {
      var ib = getEl('installUpdateBtn');
      if (update && update.version) {
        S.pendingUpdate = update;
        var msg = App.t('updateAvailable') + ' — v' + update.version;
        if (st) st.textContent = msg;
        if (ib) { ib.style.display = ''; ib.textContent=App.t(update.manual?'downloadAppSub':'updateInstallNow'); }
        if(silent)showUpdateDialog(update);else U.toast(msg, 'success', 7000);
        const notice=getEl('versionNotice');
        if(notice){notice.hidden=false;notice.textContent=msg;notice.onclick=()=>{
          App.switchView('settings');st?.scrollIntoView({block:'center'});ib?.focus();
        };}
      } else {
        S.pendingUpdate = null;
        if(getEl('versionNotice'))getEl('versionNotice').hidden=true;
        if (ib) ib.style.display = 'none';
        if (st) st.textContent = App.t('updateNoUpdates');
        if(!silent)U.toast(App.t('updateNoUpdates'), 'success');
      }
    }).catch(function (e) {
      var msg = (e && (e.message || e)) || '';
      var out = App.t('updateCheckFailed') + (msg ? ' — ' + msg : '');
      if (st) st.textContent = out;
      if(!silent)U.toast(out, 'error', 7000);
    }).then(function () {
      checking=false;
      btn.disabled = false;
      btn.textContent = old;
    });
  }
 S.checkAppUpdate = checkAppUpdate;


  /* التثبيت: قنوات تقدم (Started/Progress/Finished) ثم إعادة تشغيل عبر restart_app */
  function installPendingUpdate() {
    var st = getEl('updateStatus');
    var ib = getEl('installUpdateBtn'), cb = getEl('checkUpdateBtn');
    if (!S.pendingUpdate || S.pendingUpdate.manual || !ib || !S.isTauri()) return;
    ib.disabled = true;
    if (cb) cb.disabled = true;
    var setSt = function (s) { if (st) st.textContent = s; const prompt=getEl('startupUpdateStatus');if(prompt)prompt.textContent=s; };
    setSt(App.t('updateDownloading'));
    var dlTotal = 0, dlDone = 0;
    var onEvent = function (ev) {
      if (!ev || !ev.event) return;
      if (ev.event === 'Started') {
        dlTotal = (ev.data && ev.data.contentLength) || 0;
        dlDone = 0;
      } else if (ev.event === 'Progress') {
        dlDone += (ev.data && ev.data.chunkLength) || 0;
        if (dlTotal > 0) setSt(App.t('updateDownloading') + ' ' + Math.min(100, Math.round((dlDone * 100) / dlTotal)) + '%');
        else setSt(App.t('updateDownloading') + ' ' + (dlDone / 1048576).toFixed(1) + ' MB');
      } else if (ev.event === 'Finished') {
        setSt(App.t('updateInstalling'));
      }
    };
    var jsApi = S.updaterJsApi();
    var p;
    if (jsApi && typeof S.pendingUpdate.downloadAndInstall === 'function') {
      p = S.pendingUpdate.downloadAndInstall(onEvent);
    } else {
      var ch = new window.__TAURI__.core.Channel();
      ch.onmessage = onEvent;
      p = window.__TAURI__.core.invoke('plugin:updater|download_and_install', { rid:S.pendingUpdate.rid,onEvent: ch });
    }
    return p.then(function () {
      S.pendingUpdate = null;
      if(getEl('versionNotice'))getEl('versionNotice').hidden=true;
      getEl('startupInstall').hidden=true;
      ib.style.display = 'none';
      setSt(App.t('updateInstalled'));
      U.toast(App.t('updateInstalled'), 'success', 6000);
      return window.__TAURI__.core.invoke('restart_app').catch(()=>{
        getEl('startupUpdate')?.close();
        U.toast(App.state.lang==='ar'?'تم التثبيت. أعد فتح التطبيق يدويًا.':'Installed. Please restart Flashki manually.','success');
      });
    }).catch(function (e) {
      var msg = (e && (e.message || e)) || '';
      setSt(App.t('updateInstallFailed') + (msg ? ' — ' + msg : ''));
      U.toast(App.t('updateInstallFailed'), 'error', 7000);
      ib.disabled = false;
      if (cb) cb.disabled = false;
    });
  }
 S.installPendingUpdate = installPendingUpdate;
function aiTypeOf(text) {
    var manual = App.state.aiInputType || 'auto';
    if (manual && manual !== 'auto') return manual;
    return App.ai.detectInputType(text);
  }
 S.aiTypeOf = aiTypeOf;

  function aiTypeLabel(type) {
    var map = { word: 'aiTypeWord', phrase: 'aiTypePhrase', list: 'aiTypeList', text: 'aiTypeText', empty: 'aiTypeAuto' };
    return App.t(map[type] || 'aiTypeAuto');
  }
 S.aiTypeLabel = aiTypeLabel;

  function updateAiCount() {
    var t = getEl('aiText').value;
    var el = getEl('aiCharCount');
    if (!el) return;
    var html = '<span dir="ltr">' + U.fmtInt(t.length) + ' / ' + U.fmtInt(App.ai.SAFE_INPUT_CHARS) + '</span>';
    if (t.length > App.ai.SAFE_INPUT_CHARS) {
      var plan = App.ai.planGeneration(t, S.aiTypeOf(t), { count: App.state.aiOptions.count });
      html += ' <span class="ai-batches">· ' + App.t('aiCharBatches').replace('{n}', U.fmtInt(plan.batches.length)) + '</span>';
    }
    el.innerHTML = html;
    S.updateDetectedType();
  }
 S.updateAiCount = updateAiCount;

  function updateDetectedType() {
    var el = getEl('aiDetected');
    if (!el) return;
    var t = getEl('aiText').value.trim();
    if (!t) { el.textContent = ''; return; }
    var type = S.aiTypeOf(t);
    var label = S.aiTypeLabel(type);
    if (type === 'list') {
      var n = App.ai.splitInputLines(t).length;
      el.textContent = App.t('aiDetected').replace('{type}', label).replace('{n}', U.fmtInt(n));
    } else {
      el.textContent = App.t('aiDetectedSingle').replace('{type}', label);
    }
  }
 S.updateDetectedType = updateDetectedType;


  /* ═════════ وضع AI: بطاقات / قصة ═════════ */
  function setAiMode(mode) {
    App.state.aiMode = (mode === 'story') ? 'story' : 'cards';
    document.querySelectorAll('.ai-mode-opt').forEach(function (o) {
      o.classList.toggle('on', o.getAttribute('data-ai-mode') === App.state.aiMode);
    });
    S.updateAiModeUi();
  }
 S.setAiMode = setAiMode;


  function updateAiModeUi() {
    var story = App.state.aiMode === 'story';
    var opts = getEl('aiOptions');
    if (opts) opts.style.display = story ? 'none' : '';
    var ta = getEl('aiText');
    if (ta) {
      ta.setAttribute('placeholder', App.t(story ? 'storyPh' : 'aiPh'));
      var phKey = ta.getAttribute('data-i18n-placeholder');
      if (phKey) ta.setAttribute('data-i18n-placeholder', story ? 'storyPh' : 'aiPh');
    }
    var hint = getEl('aiHint');
    if (hint) hint.textContent = App.t(story ? 'storyHint' : 'aiHint');
    var label = getEl('generateBtnLabel');
    if (label) label.textContent = App.t(story ? 'generateStory' : 'generateCards');
  }
 S.updateAiModeUi = updateAiModeUi;


  /* ═══ المهمة 14: التوليد المجمَّع في تبويب الذكاء الاصطناعي ═══
     طلب منطقي واحد لكل نقرة (رمز الطلب يمنع الدفعة الثانية ويمكّن الإلغاء
     ويهمل الرد المتأخر — المهمة 11). نوع الإدخال بالاكتشاف أو بالاختيار
     اليدوي: كلمة/عبارة/قائمة أسطر/نص. القائمة: كل سطر وحدة بمعرّف ولا
     يُسقط أي عنصر؛ النص الطويل يُعالَج على دفعات بلا بتر صامت؛ وتجميع
     المهمة 12 مطبَّق (أقل عدد عملي من الطلبات والناقص يُعاد وحده).
     المسودة (نص الإدخال) لا تُمس عند الفشل ولا عند الإلغاء. */
  function generateAi(storyOrigin) {
    var text = getEl('aiText').value.trim();
    if (!text) { U.toast(App.t('aiNeedText'), 'error'); return; }
    if (!App.state.settings.apiKey) { U.toast(App.t('aiNoKey'), 'error'); S.switchView('settings'); return; }
    var manualType = App.state.aiInputType || 'auto';
    /* نوع يدوي كلمة/عبارة على مدخل متعدد الأسطر: يُولَّد من السطر الأول
       فقط — بنصٍّ واضح وبلا تعديل لمسودة المستخدم */
    var manualNote = null;
    if (manualType === 'word' || manualType === 'phrase') {
      var ls = App.ai.splitInputLines(text);
      if (ls.length > 1) {
        text = ls[0];
        manualNote = App.t('aiManualTypeNote').replace('{type}', App.t(manualType === 'word' ? 'aiTypeWord' : 'aiTypePhrase'));
      }
    }
    var req = App.ai.beginRequest('cards');
    if (!req) { U.toast(App.t('aiRequestActive'), 'warn', 3500); return; } /* النقر المكرر لا يرسل دفعتين */
    var count = App.state.aiOptions.count;
    var btn = getEl('generateBtn');
    btn.disabled = true;
    btn.style.opacity = '0.6';
    getEl('aiCost').textContent = App.t('aiGenerating');
    getEl('aiCost').classList.remove('ai-fail');
    S.setAiRunningUI(true);
    App.ai.generateSmart(text, {
      count: count,
      context: App.state.aiOptions.context !== false,
      request: req,
      type: manualType,
      onProgress: function (p) {
        var el = getEl('aiCost');
        if (el) el.textContent = App.t('aiBatchProgress')
          .replace('{i}', U.fmtInt(p.batch)).replace('{n}', U.fmtInt(p.batches))
          + (p.retry ? ' · ' + App.t('aiRetryFailedOnly') : '');
      }
    }).then(function (res) {
      if (!App.ai.isCurrentRequest(req)) return; /* رد متأخر بعد إلغاء — المسودة كما هي */
      /* نفس كائنات الصفوف تبقى في aiResults — تحمل بيانات إعادة الفاشل
         الداخلية (_chunk/_input) كي يعمل «إعادة الفاشل وحده» على كل نوع */
      App.state.aiResults = res.rows;
      res.rows.forEach(function (r) { r.checked = !r.error; }); /* السليم محدد افتراضياً — المكرر يُلغى في markDraftDuplicates */
      App.state.aiMeta = res.meta;
      App.state.aiGenInfo = { storyOrigin:storyOrigin===true, text: text, prompt: App.lastPrompt || '', count: count };
      S.markDraftDuplicates(); /* يضبط checked للسليم ويُلغيه للمكرر */
      S.renderAiResults();
      S.fillAiDeckModal();
      showModal('aiResultModal');
      S.clearAiFailureUI();
      if (manualNote) U.toast(manualNote, 'warn', 6000);
      if (res.meta.truncatedSalvaged) U.toast(App.t('aiTruncatedSalvaged'), 'warn', 8000);
    }).catch(function (e) {
      if (e && e.aiKind === 'cancelled') { U.toast(App.t('aiCancelled'), 'info', 5000); S.clearAiFailureUI(); return; }
      if (!App.ai.isCurrentRequest(req)) return; /* أُلغي أثناء الفشل */
      S.showAiFailure(e); /* المسودة باقية + السبب مفهوم + زر إعادة المحاولة */
    }).then(function () {
      App.ai.endRequest(req);
      var act = App.ai.activeRequest();
      if (!act || act.id === req.id) { /* لا يزال مالك الواجهة — صفّر الحالة */
        btn.disabled = false;
        btn.style.opacity = '';
        if (!getEl('aiCost').classList.contains('ai-fail')) {
          getEl('aiCost').textContent = '';
          S.setAiRunningUI(false); /* بلا فشل قائم — تُخفى الأزرار؛ عند الفشل يبقى زر إعادة المحاولة */
        }
      }
    });
  }
 S.generateAi = generateAi;


  /* شريط التشغيل: زر إلغاء ظاهر أثناء الطلب، وزر إعادة المحاولة ظاهر بعد الفشل */
  function setAiRunningUI(on) {
    var c = getEl('aiCancelBtn');
    if (c) c.style.display = on ? '' : 'none';
    if (!on) { var r = getEl('aiRetryBtn'); if (r) r.style.display = 'none'; }
  }
 S.setAiRunningUI = setAiRunningUI;

  function showAiFailure(e) {
    var area = getEl('aiCost');
    if (area) { area.textContent = S.aiFailMsg(e); area.classList.add('ai-fail'); }
    var c = getEl('aiCancelBtn');
    if (c) c.style.display = 'none'; /* انتهى الطلب — الإلغاء لا معنى له */
    var r = getEl('aiRetryBtn');
    if (r) r.style.display = ''; /* السبب مفهوم + إعادة المحاولة جاهزة والمسودة باقية */
  }
 S.showAiFailure = showAiFailure;

  function clearAiFailureUI() {
    var area = getEl('aiCost');
    if (area) { area.textContent = ''; area.classList.remove('ai-fail'); }
    var r = getEl('aiRetryBtn');
    if (r) r.style.display = 'none';
  }
 S.clearAiFailureUI = clearAiFailureUI;

  function onAiCancelClick() {
    if (App.ai.cancelActive('user')) U.toast(App.t('aiCancelling'), 'info', 2500);
  }
 S.onAiCancelClick = onAiCancelClick;

  function onAiRetryClick() {
    S.clearAiFailureUI();
    if (App.state.aiMode === 'story') S.generateStoryAi();
    else S.generateAi();
  }
 S.onAiRetryClick = onAiRetryClick;


  /* رسالة خطأ موحّدة: Tauri يعيد string خام بلا .message — كان يظهر "فشل التوليد" بلا تفاصيل */
  function aiErrMsg(e) {
    return (App.ai && App.ai.errMsg) ? App.ai.errMsg(e) : ((e && e.message) ? String(e.message) : String(e || ''));
  }
 S.aiErrMsg = aiErrMsg;

  function aiFailMsg(e) {
    var m = S.aiErrMsg(e);
    var M = String(m || '');
    /* النوع من السياسة الموحدة يتفوق على تخمين النص — يفرّق 429 عن 503 أصلاً */
    function kindOf(s) { return (App.ai && App.ai.classifyError) ? App.ai.classifyError(s) : ''; }
    /* فشل شبكة (fetch/CORS/DNS/مهلة): أشيعها على الهاتف — رسالة عربية مفهومة بدل "Failed to fetch" */
    if (/failed to fetch|networkerror|net::|err_inet|err_connection|err_name|err_network|timed? ?out|timeout|network error|socket/i.test(M))
      return App.t('aiNetFail');
    if (/API key not valid|API_KEY_INVALID|invalid API key/i.test(M))
      return App.t('aiBadKey');
    if (/location is not supported/i.test(M))
      return App.t('aiGeo');
    /* المهمة 11: نفاد الحصة يفصل عن ازدحام مؤقت — رسالة صريحة بلا إعادة إرسال خفي */
    if (kindOf(M) === 'quota')
      return App.t('aiQuotaMsg');
    if (kindOf(M) === 'forbidden')
      return App.t('aiForbiddenMsg');
    if (kindOf(M) === 'truncated')
      return App.t('aiTruncatedMsg');
    if (App.ai && App.ai.isBusyError && App.ai.isBusyError(M))
      return App.t('aiBusy');
    /* رفض الطلب 400 بعد استنفاد سلّم المحاولات (thinking/مخطط) */
    if (/invalid argument|INVALID_ARGUMENT|invalid JSON payload/i.test(M))
      return App.t('aiBadReq');
    if (/no longer available|is not found|not found for API version|not supported for generateContent/i.test(M))
      return App.t('aiModelGone');
    if (/empty response/i.test(M))
      return App.t('aiEmptyResp');
    return App.t('aiFailed') + (M ? ' — ' + M : '');
  }
 S.aiFailMsg = aiFailMsg;
function markDraftDuplicates() {
    var rows = App.state.aiResults || [];
    var seen = {};
    rows.forEach(function (r) {
      if (r.error) return;
      var key = S.normFrontKey(r.front);
      if (!key) return;
      var dup = null;
      if (seen[key]) dup = seen[key];
      var existing = S.findDuplicateCard(r.front);
      if (existing && (!dup || true)) {
        var dn = '';
        App.state.decks.forEach(function (d) { if (d.id === existing.deckId) dn = d.name; });
        dup = { word: existing.front, deck: dn };
      }
      if (dup) {
        r.dupOf = dup.word ? dup.word + (dup.deck ? ' · ' + dup.deck : '') : '';
        r.dupWord = dup.word;
        r.checked = false;
      } else {
        r.dupOf = null; r.dupWord = null;
        if (!seen[key]) seen[key] = { word: r.front };
      }
    });
  }
 S.markDraftDuplicates = markDraftDuplicates;


  function aiCounts() {
    var rows = App.state.aiResults || [];
    var ok = 0, dup = 0, failed = 0;
    rows.forEach(function (r) {
      if (r.error) failed++;
      else if (r.dupOf) dup++;
      else ok++;
    });
    return { ok: ok, dup: dup, failed: failed, total: rows.length };
  }
 S.aiCounts = aiCounts;


  function aiStBadge(r) {
    if (r.error) return '<span class="ai-st ai-st-fail" title="' + U.esc(r.error) + '">' + App.t('aiRowFailed') + '</span>';
    if (r.dupOf) return '<span class="ai-st ai-st-dup" title="' + U.esc(r.dupOf) + '">' + App.t('aiRowDup') + '</span>';
    return '<span class="ai-st ai-st-ok">' + App.t('aiRowOk') + '</span>';
  }
 S.aiStBadge = aiStBadge;


  function renderAiResults() {
    var list = getEl('aiResultsList');
    var rows = App.state.aiResults || [];
    var meta = App.state.aiMeta || {};
    var c = S.aiCounts();
    var sel = rows.filter(function (r) { return r.checked && !r.error; });
    var sub = App.t('aiCountsLine')
      .replace('{total}', U.fmtInt(c.total)).replace('{ok}', U.fmtInt(c.ok))
      .replace('{dup}', U.fmtInt(c.dup)).replace('{failed}', U.fmtInt(c.failed));
    if (meta.requests) sub += ' · ' + App.t('aiRequestsInfo').replace('{n}', U.fmtInt(meta.requests));
    if (meta.deckTitle) sub += ' — ' + meta.deckTitle;
    getEl('aiResultSub').textContent = sub;
    getEl('saveAiCardsBtn').textContent = App.t('saveSelected') + ' (' + U.fmtInt(sel.length) + ')';
    getEl('saveAiCardsBtn').disabled = !sel.length;
    var rf = getEl('aiRetryFailedBtn');
    if (rf) rf.style.display = c.failed ? '' : 'none';
    var sa = getEl('aiSelAll');
    if (sa) {
      var savable = rows.filter(function (r) { return !r.error; });
      sa.checked = savable.length > 0 && sel.length === savable.length;
      sa.disabled = !savable.length;
    }
    /* المستخدم أزال كل الصفوف — حالة فارغة واضحة */
    if (!rows.length) {
      list.innerHTML = '<div class="ai-results-empty">' + App.t('aiAllRemoved') + '</div>';
      return;
    }
    var head =
      '<table class="ai-drafts"><thead><tr>' +
      '<th class="ai-th-check"><input type="checkbox" id="aiSelAll"></th>' +
      '<th>#</th>' +
      '<th>' + App.t('aiTblFront') + '</th>' +
      '<th>' + App.t('aiTblMeaning') + '</th>' +
      '<th>' + App.t('aiTblExample') + '</th>' +
      '<th>' + App.t('aiSourceCol') + '</th>' +
      '<th>' + App.t('aiTblStatus') + '</th>' +
      '<th></th>' +
      '</tr></thead><tbody>';
    var body = rows.map(function (r, i) {
      var cls = 'ai-row' + (r.checked ? '' : ' unchecked') + (r.error ? ' failed' : '') + (r.dupOf && !r.error ? ' dup' : '');
      var chips = (r.grammar && r.grammar.length)
        ? ' <span class="ai-grammar-wrap">' + r.grammar.map(function (g) { return '<span class="ai-grammar-chip">' + U.esc(g) + '</span>'; }).join('') + '</span>' : '';
      var src = r.source || '';
      return '<tr class="' + cls + '" data-ai-index="' + i + '">' +
        '<td class="ai-th-check"><input type="checkbox" data-ai-check="' + i + '"' + (r.checked ? ' checked' : '') + (r.error ? ' disabled' : '') + '></td>' +
        '<td class="ai-num">' + (i + 1) + '</td>' +
        '<td class="ai-front-cell"><input class="ai-cell-input" data-ai-cell="front" data-ai-index="' + i + '" value="' + U.esc(r.front) + '"' + (r.error ? ' placeholder="—"' : '') + '>' + chips + '</td>' +
        '<td><input class="ai-cell-input" data-ai-cell="back" data-ai-index="' + i + '" value="' + U.esc(r.back) + '"></td>' +
        '<td class="ai-ex-cell"><input class="ai-cell-input" data-ai-cell="example" data-ai-index="' + i + '" value="' + U.esc(r.example) + '" placeholder="' + App.t('aiEditExampleLbl') + '">' +
        '<input class="ai-cell-input ai-ex-tr" data-ai-cell="exampleTranslation" data-ai-index="' + i + '" value="' + U.esc(r.exampleTranslation) + '" placeholder="' + App.t('aiTblExampleTr') + '"></td>' +
        '<td class="ai-src-cell" title="' + U.esc(src) + '">' + U.esc(src) + '</td>' +
        '<td class="ai-st-cell">' + S.aiStBadge(r) + (r.error ? '<div class="ai-fail-reason" title="' + U.esc(r.error) + '">' + U.esc(String(r.error).slice(0, 60)) + '</div>' : '') + '</td>' +
        '<td class="ai-acts-cell">' +
        (r.error ? '<button type="button" class="ai-act" data-ai-retry-row="' + i + '">↻ ' + App.t('aiRetryRow') + '</button>' : '') +
        '<button type="button" class="ai-act danger" data-ai-row-del="' + i + '">🗑</button>' +
        '</td></tr>';
    }).join('');
    list.innerHTML = head + body + '</tbody></table>';
    /* رأس الجدول يُعاد بناؤه كل مرة — أعد ربط حالة «تحديد الكل» */
    var sa2 = getEl('aiSelAll');
    if (sa2 && sa) sa2.checked = sa.checked;
  }
 S.renderAiResults = renderAiResults;


  /* تعديل خلية في جدول المسودات — يعلّم الصف «معدَّلاً يدوياً» ولا يُفقد عند وصول أي رد لاحق */
  function updateAiDraftCell(el) {
    var i = parseInt(el.getAttribute('data-ai-index'), 10);
    var field = el.getAttribute('data-ai-cell');
    var r = App.state.aiResults[i];
    if (!r || !field) return;
    r[field] = el.value.trim();
    r._edited = true;
  }
 S.updateAiDraftCell = updateAiDraftCell;


  /* إعادة الفاشل وحده — طلب واحد للعناصر الفاشلة فقط (أو لكل دفعة نصية
     فاشلة) ضمن سياسة المهمة 11؛ السليم والمعدَّل يدوياً لا يُلمَس */
  function retryFailedRows(onlyIdx) {
    var failed = App.state.aiResults.filter(function (r, i) {
      if (!r.error) return false;
      return (onlyIdx == null) || (i === onlyIdx);
    });
    if (!failed.length) { U.toast(App.t('aiNoneSelected'), 'info'); return; }
    if (!App.state.settings.apiKey) { U.toast(App.t('aiNoKey'), 'error'); S.switchView('settings'); return; }
    var req = App.ai.beginRequest('cards');
    if (!req) { U.toast(App.t('aiRequestActive'), 'warn', 3500); return; }
    var rf = getEl('aiRetryFailedBtn');
    if (rf) rf.disabled = true;
    getEl('aiCost').textContent = App.t('aiGenerating');
    getEl('aiCost').classList.remove('ai-fail');
    S.setAiRunningUI(true);
    return App.ai.retryRows(failed, {
      request: req,
      context: App.state.aiOptions.context !== false,
      onProgress: function () { var el = getEl('aiCost'); if (el) el.textContent = App.t('aiGenerating'); }
    }).then(function (res) {
      if (!App.ai.isCurrentRequest(req)) return;
      var fixed = 0;
      res.results.forEach(function (pair) {
        var r = pair.row, cd = pair.card;
        if (pair.card.front && pair.card.back) {
          r.front = cd.front; r.back = cd.back;
          r.example = cd.example; r.exampleTranslation = cd.exampleTranslation;
          r.article = cd.article; r.preposition = cd.preposition; r.kasus = cd.kasus; r.reflexive = cd.reflexive;
          r.grammar = cd.grammar || []; r.tags = cd.tags; r.cefr = cd.cefr;
          if (cd.source) r.source = cd.source;
          r.error = null; r._edited = false;
          fixed++;
        }
      });
      if (App.state.aiMeta) App.state.aiMeta.requests += res.meta.requests;
      S.markDraftDuplicates(); /* الجدد يدخلون فحص التكرار — السليم المعدَّل لا يُمسّ */
      S.renderAiResults();
      U.toast(App.t('aiRetryFailedDone')
        .replace('{ok}', U.fmtInt(fixed))
        .replace('{failed}', U.fmtInt(failed.length - fixed)), fixed ? 'success' : 'warn', 6000);
    }).catch(function (e) {
      if (e && e.aiKind === 'cancelled') { U.toast(App.t('aiCancelled'), 'info', 5000); return; }
      U.toast(App.t('aiFailed') + S.aiErrMsg(e), 'error', 6000); /* الصفوف الفاشلة تبقى كما هي في الجدول */
    }).then(function () {
      App.ai.endRequest(req);
      if (rf) rf.disabled = false;
      var act = App.ai.activeRequest();
      if (!act || act.id === req.id) {
        if (!getEl('aiCost').classList.contains('ai-fail')) { getEl('aiCost').textContent = ''; S.setAiRunningUI(false); }
      }
    });
  }
 S.retryFailedRows = retryFailedRows;


  /* حذف صف من المسودات (لم يُحفظ بعد — لا مساس بقاعدة البيانات) */
  function deleteAiResult(i) {
    var rows = App.state.aiResults;
    if (!rows || !rows[i]) return;
    rows.splice(i, 1);
    U.toast(App.t('aiCardDeleted'), 'warn');
    S.renderAiResults();
  }
 S.deleteAiResult = deleteAiResult;


  /* ═══ المهمة 14: التراجع عن الدفعة — يحذف بطاقات هذه الدفعة الجديدة فقط
     (generatedFrom = genId) ولا يمسّ أي شيء كان موجوداً قبل الحفظ.
     حارس أمان: بطاقة راجعها المستخدم بعد الحفظ تمنع التراجع الصامت. */
  function undoAiBatch() {
    var b = App.state.lastAiBatch;
    if (!b || !b.genId) { U.toast(App.t('aiNoUndoBatch'), 'error'); return; }
    var ids = (App.state.cards || [])
      .filter(function (c) { return c.generatedFrom === b.genId && !c.deletedAt; })
      .map(function (c) { return c.id; });
    if (!ids.length) {
      App.state.lastAiBatch = null;
      S.updateBatchStrip();
      U.toast(App.t('aiNoUndoBatch'), 'info');
      return;
    }
    App.db.getAll('reviews').then(function (reviews) {
      var rated = {};
      (reviews || []).forEach(function (rv) { if (ids.indexOf(rv.cardId) >= 0) rated[rv.cardId] = 1; });
      var n = Object.keys(rated).length;
      if (n) throw new Error(App.t('aiUndoReviewedBlock').replace('{n}', U.fmtInt(n)));
      var chain = Promise.resolve();
      ids.forEach(function (id) { chain = chain.then(function () { return App.store.purgeCard(id); }); });
      return chain.then(function () {
        App.state.cards = (App.state.cards || []).filter(function (c) { return ids.indexOf(c.id) < 0; });
        App.state.lastAiBatch = null;
        S.updateBatchStrip();
        U.toast(App.t('aiUndoBatchDone').replace('{n}', U.fmtInt(ids.length)), 'success', 6000);
        App.render.renderAll();
      });
    }).catch(function (e) {
      U.toast(App.t('undoBatchFailed') + (e && e.message ? ' — ' + e.message : ''), 'error', 7000);
    });
  }
 S.undoAiBatch = undoAiBatch;


  function updateBatchStrip() {
    var strip = getEl('aiBatchStrip');
    if (!strip) return;
    var b = App.state.lastAiBatch;
    if (!b) { strip.style.display = 'none'; return; }
    var txt = getEl('aiBatchStripText');
    if (txt) txt.textContent = App.t('aiBatchStrip')
      .replace('{n}', U.fmtInt(b.count || 0))
      .replace('{deck}', b.deckName || '—');
    strip.style.display = '';
  }
 S.updateBatchStrip = updateBatchStrip;


  /* ═════════ عنوان القسم الذكي (يختاره Gemini حسب النص — قابل للتعديل) ═════════ */
  function fillAiDeckModal() {
    var meta = App.state.aiMeta || App.aiResultMeta || {};
    var p = App.state.profile || { targetLang: 'en' };
    var suggested = meta.deckTitle
      ? U.langName(p.targetLang, App.state.lang) + ' · ' + meta.deckTitle
      : S.suggestedDeckName();
    var input = getEl('aiDeckTitleInput');
    if (input) input.value = suggested;
    var sel = getEl('aiDeckSelect');
    if (sel) sel.value = App.state.decks.some(d=>d.id===App.state.lessonDestination)?App.state.lessonDestination:'__new__';
    S.syncAiDeckTitle();
  }
 S.fillAiDeckModal = fillAiDeckModal;


  function syncAiDeckTitle() {
    var sel = getEl('aiDeckSelect');
    var field = getEl('aiDeckTitleField');
    if (sel && field) field.style.display = (sel.value === '__new__') ? '' : 'none';
  }
 S.syncAiDeckTitle = syncAiDeckTitle;


  /* إنشاء قسم جديد بالعنوان (المعدّل من المستخدم) عند الحفظ */
  function createAiDeck() {
    var name = (getEl('aiDeckTitleInput').value || '').trim() || S.suggestedDeckName();
    var colors = App.store.DECK_COLORS;
    var deck = { id: U.uid(), name: name, desc: '', icon: '📚', color: colors[App.state.decks.length % colors.length], createdAt: Date.now() };
    return App.store.saveDeck(deck).then(function () {
      App.state.decks.push(deck);
      U.toast(App.tf('autoDeckCreated', { name: deck.name }), 'success');
      return deck.id;
    });
  }
 S.createAiDeck = createAiDeck;


  function saveAiCards() {
    var deckSel = getEl('aiDeckSelect');
    var wantNew = deckSel.value === '__new__';
    var deckId = wantNew ? null : (deckSel.value || (App.state.decks[0] && App.state.decks[0].id));
    var sel = App.state.aiResults.filter(function (c) { return c.checked && !c.error; }); /* المهمة 14: الفاشل لا يُحفظ إطلاقاً */
    if (!sel.length) { U.toast(App.t('aiNoneSelected'), 'error'); return; }
    var now = Date.now();
    var genInfo = App.state.aiGenInfo || {};
    var genId = U.uid();
    (wantNew ? S.createAiDeck() : S.ensureDeck(deckId)).then(function (resolvedDeckId) {
      var created = [];
      var ops = sel.map(function (c, i) {
        var card = { id: U.uid(), deckId: resolvedDeckId, front: c.front, back: c.back, source:genInfo.storyOrigin?'story':'ai', tags: genInfo.storyOrigin ? ['story'].concat(c.tags||[]) : c.tags || [], cefr: c.cefr || null, example: c.example || '', exampleTranslation: c.exampleTranslation || '', generatedFrom: genId, srs: App.srs.newState(now), createdAt: now + i, updatedAt: now, audioFront: undefined, audioBack: undefined };
        created.push(card);
        App.state.cards.push(card);
        return App.store.saveCard(card);
      });
      /* سجل التوليد مع البرومبت الكامل (prompt_used) للرجوع إليه عند الدعم */
      ops.push(App.store.saveAiGeneration({
        id: genId, deckId: resolvedDeckId, sourceType: 'text',
        sourcePreview: (genInfo.text || '').slice(0, 200),
        cardsCount: sel.length, promptUsed: genInfo.prompt || '', createdAt: now
      }));
      return Promise.all(ops).then(function () {
        if (App.precache) created.forEach(function (cc) { App.precache.enqueueCard(cc); }); /* أصوات البطاقات الجديدة في الخلفية */
        /* المهمة 14: دفعة قابلة للتراجع — لا تمسّ شيئاً كان موجوداً (بطاقات هذه الدفعة فقط generatedFrom=genId) */
        App.state.lastAiBatch = { genId: genId, deckId: resolvedDeckId, deckName: S.deckNameOf(resolvedDeckId), count: created.length, at: Date.now() };
        S.updateBatchStrip();
        closeModal('aiResultModal');
        App.state.aiResults = [];
        getEl('aiText').value = '';
        S.clearAiDraft(); /* المهمة 13: الحفظ نجح — مسودة تبويب الذكاء الاصطناعي تُمسح */
        S.updateAiCount();
        U.toast(App.t('aiSavedBatchToast').replace('{n}', U.fmtInt(created.length)), 'success');
        App.render.renderAll();
      }, function (err) {
        /* تراجع عن الدفع من الذاكرة + إظهار الخطأ (لا فشل صامت بعد الآن) */
        App.state.cards = App.state.cards.filter(function (x) { return !x.generatedFrom || x.generatedFrom !== genId; });
        App.render.renderAll();
        U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
      });
    });
  }
 S.saveAiCards = saveAiCards;


  /* ═════════ تعديل الملف الشخصي — النقر على الاسم في الشريط الجانبي ═════════ */
  function openProfileModal() {
    var p = App.state.profile || {};
    var inp = getEl('profileNameInput');
    if (!inp) return;
    inp.value = (p.name || '').trim();
    showModal('profileModal');
    setTimeout(function () { try { inp.focus(); inp.select(); } catch (e2) {} }, 60);
  }
 S.openProfileModal = openProfileModal;


  function confirmProfileSave() {
    var inp = getEl('profileNameInput');
    if (!inp) return;
    var name = (inp.value || '').trim();
    var p = App.state.profile || (App.state.profile = {});
    p.name = name;
    App.store.saveProfile(p).then(function () {
      closeModal('profileModal');
      App.render.renderAll(); /* يحدّث الاسم والأفاتار والترحيب في كل الشاشات */
      U.toast(App.t('profileSaved'), 'success');
    }, function (err) {
      U.toast(App.t('saveFailed') + (err && err.message ? ' — ' + err.message : ''), 'error');
    });
  }
 S.confirmProfileSave = confirmProfileSave;


  /* ═════════ زر الترجمة التلقائية ═════════ */
  function doTranslate() {
    var front = getEl('frontInput').value.trim();
    var btn = getEl('translateBtn');
    if (!front) { U.toast(App.t('aiNeedText'), 'error'); return; }
    if (!App.state.settings.apiKey) { U.toast(App.t('translateErr'), 'error'); return; }
    var req = App.ai.beginRequest('translate');
    if (!req) { U.toast(App.t('aiRequestActive'), 'warn', 3500); return; } /* النقر المزدوج لا يرسل دفعتين */
    var span = btn ? btn.querySelector('span') : null;
    var backIn = getEl('backInput');
    /* عدّاد التعديل اليدوي: أي كتابة في الحقل أثناء انتظار الرد تمنع الكتابة فوقه */
    var seq0 = backIn ? (backIn._editSeq || 0) : 0;
    if (btn) { btn.disabled = true; btn.classList.add('loading'); if (span) span.textContent = App.t('translating'); }
    App.ai.translate(front, { request: req }).then(function (raw) {
      if (!App.ai.isCurrentRequest(req)) { U.toast(App.t('aiLateIgnored'), 'warn', 5000); return; } /* رد متأخر بعد إلغاء */
      var out = String(raw || '').trim().replace(/^"|"$/g, '');
      if (!out) throw new Error('empty');
      if (backIn && backIn._editSeq !== seq0) {
        /* المهمة 11: الرد المتأخر لا يكتب فوق تعديل يدوي حُدث أثناء الانتظار */
        U.toast(App.t('aiManualKept'), 'warn', 6000);
        if (span) span.textContent = '↻ ' + App.t('translateBtn');
        return;
      }
      if (backIn) {
        backIn.value = out;
        backIn.classList.add('flash-ok');
        setTimeout(function () { backIn.classList.remove('flash-ok'); }, 1200);
      }
      S.updatePreview();
      U.toast(App.t('translateOk'), 'success');
      if (span) span.textContent = '↻ ' + App.t('translateBtn');
    }).catch(function (e) {
      if (e && (e.aiKind === 'cancelled')) { U.toast(App.t('aiCancelled'), 'info', 4000); return; }
      if (!App.ai.isCurrentRequest(req)) return;
      /* سبب الفشل يظهر مفهوماً — والترجمة اليدوية تبقى متاحة كما كانت */
      var msg = S.aiFailMsg ? S.aiFailMsg(e) : App.t('translateErr');
      U.toast(msg, 'error', 6000);
    }).then(function () {
      App.ai.endRequest(req);
      var act = App.ai.activeRequest();
      if (!act || act.id === req.id) {
        if (btn) { btn.disabled = false; btn.classList.remove('loading'); if (span && span.textContent.indexOf('↻') < 0) span.textContent = App.t('translateBtn'); }
      }
    });
  }
 S.doTranslate = doTranslate;


  /* ═════════ مفتاح Gemini: حفظ فوري أولاً ثم تحقق في الخلفية (المهمة 10) ═════════
     التحقق الآن عبر ListModels بلا توليد — يفصل صحة الاعتماد عن توفر النماذج
     ويجلب القائمة في نفس الطلب. عند تغيّر المفتاح تُبطَل القائمة القديمة أولاً. */
  function setKeyBtnLoading(on) {
    var btn = getEl('saveKeyBtn');
    btn.disabled = on;
    btn.textContent = on ? App.t('keyChecking') : App.t('save');
  }
 S.setKeyBtnLoading = setKeyBtnLoading;


  function saveKeyWithValidation() {
    var key = getEl('apiKeyInput').value.trim();
    if (!key) { U.toast(App.t('keyEmpty'), 'error'); return; }
    /* 1) حفظ فوري في قاعدة البيانات — المفتاح لا يُفقد مهما حدث لاحقاً */
    if (App.aiModels && App.aiModels.onKeyChangedIfNeeded) App.aiModels.onKeyChangedIfNeeded(key);
    App.state.settings.apiKey = key;
    App.state.settings.keyStatus = 'checking';
    App.render.renderSettings(); /* شارة خضراء + تلميح "محفوظ — جارٍ التحقق" فوراً */
    S.persistSettings();
    U.toast(App.t('keySavedChecking'), 'success', 3500);
    /* 2) تحقق فعلي في الخلفية عبر قائمة النماذج — مهلة 15 ثانية كحد أقصى (لا دوران أبدياً) */
    S.setKeyBtnLoading(true);
    var timeout = new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, 15000); });
    Promise.race([App.ai.checkKey(key), timeout]).then(function (res) {
      res = res || {};
      var s = App.state.settings;
      if (s.apiKey !== key) return; /* تغيّر المفتاح أثناء التحقق — تجاهل النتيجة */
      if (res.ok) {
        s.keyStatus = 'ok';
        App.storyWork?.recover?.();
        U.toast(App.tf('keyVerifiedOkModels', { n: res.count || 0 }), 'success', 4500);
      } else if (res.kind === 'busy' || res.kind === 'geo') {
        /* المصادقة نجحت — ازدحام/حجب شبكي وليس مفتاحاً فاسداً → المفتاح يبقى محفوظاً */
        s.keyStatus = res.kind;
        U.toast(App.t(res.kind === 'busy' ? 'keySavedBusy' : 'keySavedGeo') + (res.message ? ' — ' + res.message : ''), 'warn', 7000);
      } else if (res.kind === 'invalid') {
        s.keyStatus = 'invalid';
        U.toast(App.t('keyInvalid') + (res.message ? ' — ' + res.message : ''), 'error', 6000);
      } else {
        /* شبكة/مهلة — المفتاح محفوظ ويُستخدم عند التوليد */
        s.keyStatus = 'unchecked';
        U.toast(App.t('keyHintNoConn'), 'warn', 6000);
      }
      return S.persistSettings();
    }).catch(function () {
      if (App.state.settings.apiKey === key) App.state.settings.keyStatus = 'unchecked';
      U.toast(App.t('keyHintNoConn'), 'warn', 6000);
      return S.persistSettings();
    }).then(function () {
      App.render.renderSettings();
      S.setKeyBtnLoading(false);
    });
  }
 S.saveKeyWithValidation = saveKeyWithValidation;


  /* ═════════ المهمة 10: وضع الاختيار + تحديث القائمة + الاختبار الصغير ═════════ */
  function setModelMode(mode) {
    App.state.settings.modelMode = (mode === 'manual') ? 'manual' : 'auto';
    S.persistSettings();
    App.render.renderSettings();
    U.toast(App.t('settingsSaved'), 'success');
  }
 S.setModelMode = setModelMode;


  function refreshModelsList(btn) {
    if (!btn) return;
    btn.disabled = true;
    App.aiModels.refreshInBackground().then(function (res) {
      btn.disabled = false;
      if (res && res.skipped) {
        U.toast(App.t(res.reason === 'nokey' ? 'aiNoKey' : 'aiModelsBusy'), 'warn');
        return;
      }
      if (res && res.ok) U.toast(App.tf('aiModelsRefreshed', { n: res.count || 0 }), 'success', 4500);
      else if (res && !res.ok) {
        U.toast(App.t(res.kind === 'invalid' ? 'keyInvalid' : 'keyHintNoConn') + (res.message ? ' — ' + res.message : ''), res.kind === 'invalid' ? 'error' : 'warn', 6000);
      }
      App.render.renderSettings();
    }).catch(function () {
      btn.disabled = false;
      U.toast(App.t('keyHintNoConn'), 'warn', 5000);
    });
  }
 S.refreshModelsList = refreshModelsList;


  /* الاختبار الصغير المصرَّح به: نقرتان — الأولى تسلّح الزر بتحذير واضح (طلب توليد
     حقيقي ~15 رمزاً قد يُحتسب من الحصة والأسعار غير معلومة من الواجهة البرمجية)،
     والثانية ترسل. بلا موافقة صريحة probeStructured يرفض الإرسال نهائياً. */
  var probeArmTimer = null;
 S.probeArmTimer = probeArmTimer;

  function onProbeClick(btn) {
    var model = btn.getAttribute('data-ai-probe');
    if (!model) return;
    if (btn.classList.contains('armed')) {
      clearTimeout(S.probeArmTimer);
      S.probeArmTimer = null;
      btn.classList.remove('armed');
      btn.disabled = true;
      btn.textContent = App.t('aiProbeRunning');
      App.aiModels.probeStructured(App.state.settings.apiKey, model, { authorized: true }).then(function (res) {
        btn.disabled = false;
        btn.textContent = App.t('aiProbeBtn');
        if (res.refused) {
          U.toast(App.t('aiProbeRefused') + (res.reason ? ' — ' + res.reason : ''), 'warn', 5000);
          return;
        }
        if (res.ok && res.jsonOk) U.toast(App.tf('aiProbeOkJson', { ms: res.latencyMs || 0 }), 'success', 5000);
        else if (res.ok) U.toast(App.tf('aiProbeOkTextOnly', { ms: res.latencyMs || 0 }), 'warn', 6000);
        else U.toast(App.t('aiProbeFail') + (res.message ? ' — ' + res.message : ''), 'error', 6500);
        App.render.renderSettings();
      });
    } else {
      /* تسليح: إزالة تسليح أي زر آخر + عودة تلقائية بعد 6 ثوانٍ */
      U.qsa('.aim-probe-btn.armed').forEach(function (b) {
        if (b !== btn) { b.classList.remove('armed'); b.textContent = App.t('aiProbeBtn'); }
      });
      clearTimeout(S.probeArmTimer);
      btn.classList.add('armed');
      btn.textContent = App.t('aiProbeConfirm');
      S.probeArmTimer = setTimeout(function () {
        btn.classList.remove('armed');
        btn.textContent = App.t('aiProbeBtn');
      }, 6000);
    }
  }
 S.onProbeClick = onProbeClick;
var THEMES = ['light', 'sand', 'dark','stone','sage'];
 S.THEMES = THEMES;

  function setTheme(theme) {
    if (S.THEMES.indexOf(theme) < 0) theme = 'light';
    App.state.settings.theme = theme;
    S.applyTheme();
    S.persistSettings();
    /* (+19) سمة القارئ تتبع سمة البرنامج (أبيض←عاجي، رملي←رملي، أسود←ليلي) للتماسك */
    try {
      var readerMap = { light: 'ivory', sand: 'sand', dark: 'night',stone:'stone',sage:'sage' };
      if (readerMap[theme] && S.readerCfg().theme !== readerMap[theme]) {
        S.readerCfg().theme = readerMap[theme];
        S.readerSave();
        S.applyReaderUi();
      }
    } catch (er) {}
    try { U.toast(App.t('themeSet' + theme.charAt(0).toUpperCase() + theme.slice(1)) || '', 'info', 1600); } catch (e0) {}
    /* إعادة رسم العرض الحالي كي يتخذ القوائم والشارات الألوان الجديدة */
    if (App.render && App.render.renderAll) { try { App.render.renderAll(); } catch (e1) {} }
  }
 S.setTheme = setTheme;

  function applyTheme() {
    var theme = App.state.settings.theme || 'light';
    if (S.THEMES.indexOf(theme) < 0) theme = 'light';
    document.body.classList.remove('light', 'dark', 'sand','stone','sage');
    document.body.classList.add(theme);
    /* حالة الأزرار الثلاثة في الشريط العلوي والإعدادات */
    Array.prototype.forEach.call(document.querySelectorAll('.theme-dot, .theme-chip'), function (el) {
      var val = el.getAttribute('data-set-theme');
      el.classList.toggle('active', val === theme);
    });
    document.body.classList.toggle('no-anim', !App.state.settings.animations);
    /* حجم الخط: --font-size-base بين 14px و 24px — مصدر الحقيقة settings.fontSize (px)،
       وكاش localStorage يجعل الإقلاع التالي بلا وميض (يقرؤه سكربت <body> المتزامن) */
    var fs = parseInt(App.state.settings.fontSize, 10);
    if (!fs || fs < 14 || fs > 24) fs = 16;
    document.body.style.setProperty('--font-size-base', fs + 'px');
    /* (+26) إعادة تكييف خط البطاقة المعروضة بعد تغيّر حجم الخط الأساسي (المعنى يتبع الأساس) */
    if (App.render && App.render.fitBackSides) requestAnimationFrame(App.render.fitBackSides);
    /* (+19ب) الخطوط المدمجة: عربي + لاتيني من الإعدادات */
    var ARMAP = { readex: "'Readex Pro'", plex: "'IBM Plex Sans Arabic'", naskh: "'Noto Naskh Arabic'", system: "'Tajawal',sans-serif" };
    var LAMAP = { inter: "'Inter'", lora: "'Lora'", system: "system-ui,-apple-system,sans-serif" };
    document.body.style.setProperty('--font-ar', ARMAP[App.state.settings.fontAr] || ARMAP.readex);
    document.body.style.setProperty('--font-latin', LAMAP[App.state.settings.fontLatin] || LAMAP.inter);
    try {
      localStorage.setItem('flashki.theme', theme);
      localStorage.setItem('flashki.fsz', String(fs));
      localStorage.setItem('flashki.fontar', App.state.settings.fontAr || 'readex');
      localStorage.setItem('flashki.fontlatin', App.state.settings.fontLatin || 'inter');
    } catch (e) {}
  }
 S.applyTheme = applyTheme;


  /* +/- حجم الخط: خطوة 2px ضمن [14,24] — فوري + محفوظ */
  function nudgeFontSize(delta) {
    var fs = parseInt(App.state.settings.fontSize, 10) || 16;
    if (fs < 14 || fs > 24) fs = 16;
    fs = Math.min(24, Math.max(14, fs + delta));
    App.state.settings.fontSize = fs;
    S.applyTheme();
    var v = getEl('fontSizeVal');
    if (v) v.textContent = fs + 'px';
    S.persistSettings();
  }
 S.nudgeFontSize = nudgeFontSize;


  function persistSettings() {
    return App.store.saveSettings(App.state.settings);
  }
 S.persistSettings = persistSettings;


  function switchView(view) { App.switchView(view); }
 S.switchView = switchView;


  /* ═════════ Onboarding: لغة الواجهة ← الاسم ← اللغتان ← CEFR ═════════ */
  var obStep = 1;
 S.obStep = obStep;

  var obData = { name: '', uiLang: 'ar', nativeLang: 'ar', targetLang: 'en', cefrLevel: 'B1' };
 S.obData = obData;


  function openOnboarding() {
    var p = App.state.profile || {};
    S.obData.name = p.name || '';
    S.obData.uiLang = App.state.lang || (App.state.settings && App.state.settings.lang) || 'ar';
    S.obData.nativeLang = p.nativeLang || 'ar';
    S.obData.targetLang = p.targetLang || 'en';
    S.obData.cefrLevel = p.cefrLevel || 'B1';
    S.obStep = 1;
    getEl('onboarding').style.display = 'flex';
    getEl('obName').value = S.obData.name;
    S.fillObLangSelects();
    S.paintObStep();
  }
 S.openOnboarding = openOnboarding;


  /* شبكة لغات الواجهة الثماني — النص بالاسم الأصلي لكل لغة (تصميمي) */
  function paintObUiLang() {
    var grid = getEl('obUiGrid');
    if (!grid) return;
    var html = '';
    U.UI_LANGS.forEach(function (L) {
      html += '<button type="button" class="ob-ui-btn' + (S.obData.uiLang === L.code ? ' selected' : '') + '" data-uilang="' + L.code + '">' + L.native + '</button>';
    });
    grid.innerHTML = html;
  }
 S.paintObUiLang = paintObUiLang;


  function fillObLangSelects() {
    var native = getEl('obNativeSelect'), target = getEl('obTargetSelect');
    [native, target].forEach(function (sel) {
      if (!sel) return;
      var html = '';
      Object.keys(U.LANGS).forEach(function (code) {
        var L = U.LANGS[code];
        html += '<option value="' + code + '">' + L.flag + ' ' + U.langName(code, App.state.lang) + '</option>';
      });
      sel.innerHTML = html;
    });
    if (native) native.value = S.obData.nativeLang;
    if (target) target.value = S.obData.targetLang;
  }
 S.fillObLangSelects = fillObLangSelects;


  function paintObStep() {
    U.qsa('.ob-step').forEach(function (s) { s.style.display = (Number(s.getAttribute('data-step')) === S.obStep) ? '' : 'none'; });
    U.qsa('.ob-dot').forEach(function (d) { d.classList.toggle('on', Number(d.getAttribute('data-dot')) === S.obStep); });
    var back = getEl('obBackBtn'), next = getEl('obNextBtn');
    back.style.visibility = S.obStep === 1 ? 'hidden' : '';
    next.innerHTML = S.obStep === 4 ? App.t('obStart') : App.t('obNext');
    var title = getEl('obStepTitle');
    if (S.obStep === 1) title.textContent = App.t('obTitleUi');
    else if (S.obStep === 2) title.textContent = App.t('obTitle1');
    else if (S.obStep === 3) title.textContent = App.t('obTitle2');
    else title.textContent = App.tf('obTitle3', { lang: U.langName(S.obData.targetLang, App.state.lang) });
    if (S.obStep === 1) S.paintObUiLang();
    if (S.obStep === 4) S.paintObCefr();
  }
 S.paintObStep = paintObStep;


  function paintObCefr() {
    var lv = { A1: 'cefrA1', A2: 'cefrA2', B1: 'cefrB1', B2: 'cefrB2', C1: 'cefrC1', C2: 'cefrC2' };
    var html = '';
    U.CEFR_ORDER.forEach(function (code) {
      html += '<button type="button" class="ob-cefr-btn' + (S.obData.cefrLevel === code ? ' selected' : '') + '" data-cefr="' + code + '">' +
        '<b>' + code + '</b><span>' + App.t(lv[code]) + '</span><i>' + App.t(lv[code] + 'd') + '</i></button>';
    });
    getEl('obCefrGrid').innerHTML = html;
  }
 S.paintObCefr = paintObCefr;


  function obNext() {
    if (S.obStep === 2) {
      S.obData.name = getEl('obName').value.trim();
    } else if (S.obStep === 3) {
      S.obData.nativeLang = getEl('obNativeSelect').value;
      S.obData.targetLang = getEl('obTargetSelect').value;
      if (S.obData.nativeLang === S.obData.targetLang) {
        U.toast(App.t('obSameLangs'), 'error');
        return;
      }
    } else if (S.obStep === 4) {
      S.finishOnboarding();
      return;
    }
    S.obStep++;
    S.paintObStep();
  }
 S.obNext = obNext;


  function finishOnboarding() {
    var p = Object.assign({}, App.state.profile, S.obData, {
      cefrLevel: S.obData.cefrLevel,
      onboardingCompletedAt: Date.now()
    });
    App.state.profile = p;
    /* لغة الواجهة المختارة تصبح الإعداد الدائم (وتُخزّن في localStorage عبر applyLang) */
    App.state.settings.lang = S.obData.uiLang;
    App.state.settings.cefrLevel = p.cefrLevel;
    App.i18n.applyLang(S.obData.uiLang);
    Promise.all([App.store.saveProfile(p), App.store.saveSettings(App.state.settings)]).then(function () {
      getEl('onboarding').style.display = 'none';
      App.render.renderAll();
      App.render.updateLangLabels();
      U.toast(App.tf('profileSaved', { name: p.name || '' }), 'success');
    });
  }
 S.finishOnboarding = finishOnboarding;
  window.App._hLoaded = window.App._hLoaded || [];
  window.App._hLoaded.push('settings');
})();
