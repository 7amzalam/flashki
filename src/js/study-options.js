/* One set of choices for Home, a filtered branch and the end of a round. */
(function(A){
  'use strict';
  const U=A.util, $=U.getEl, t=key=>U.esc(A.t(key));
  const modal=$('moreStudy');
  let context, timer, lastCheck, summaryScope;

  function settings(){
    const s=A.state.settings;
    const hour=$('studyHour');
    if(!hour.options.length)for(let h=0;h<24;h++)hour.add(new Option(String(h).padStart(2,'0')+':00',h));
    hour.value=s.studyHour??4;
    $('learnAhead').value=s.learnAhead??20;
    $('mixNew').checked=s.mixNew!==false;
    $('notificationSound').checked=s.notificationSound!==false;
  }

  // A short, quiet signal, separate from the speech and card audio players.
  function unlock(){
    if(!A.state?.settings || A.state.settings.notificationSound===false)return;
    try{
      context??=new (window.AudioContext||window.webkitAudioContext)();
      if(context.state==='suspended')context.resume().catch(()=>{});
    }catch(_){}
  }
  document.addEventListener('pointerdown',unlock,{passive:true});
  document.addEventListener('keydown',unlock);
  let lastTone=0;
  function chime(kind){
    if(A.state?.lastView==='study'||A.state?.settings?.notificationSound===false)return;
    if(kind!=='test' && Date.now()-lastTone<1600)return;
    if(kind==='test')unlock();
    if(context?.state!=='running')return;
    const audio=context, now=audio.currentTime, osc=audio.createOscillator(), gain=audio.createGain();
    lastTone=Date.now();
    osc.frequency.value=kind==='error'?350:kind==='complete'?830:660;
    gain.gain.setValueAtTime(0,now);
    gain.gain.linearRampToValueAtTime(.055,now+.012);
    gain.gain.exponentialRampToValueAtTime(.0001,now+.26);
    osc.connect(gain);gain.connect(audio.destination);
    osc.start(now);osc.stop(now+.28);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }

  function time(ts){
    const same=U.todayKey(ts)===U.todayKey();
    return new Date(ts).toLocaleString(A.state.lang,{...(!same?{day:'numeric',month:'short'}:{}),hour:'2-digit',minute:'2-digit',hour12:false});
  }
  function panel(box,scope){
    const s=A.selectToday({...scope,practice:true});
    const ready=s.due.length+s.freshAllowed.length;
    const since=U.studyStart();
    const mistakes=new Set(A.state.reviews.filter(r=>r.ts>=since&&r.rating==='again').map(r=>r.cardId));
    const failed=s.practice.filter(c=>mistakes.has(c.id)).length;
    const current=box.querySelector('input')?.value;
    const info=[t('newLeft')+' <b>'+U.fmtInt(s.freshCount)+'</b>'];
    if(scope.deckId==='all'&&!scope.ids)info.push(t('dailyNew')+' <bdi dir="ltr">'+s.introduced+' / '+s.quota+'</bdi>');
    if(Number.isFinite(s.nextDue))info.push(t('nextDue')+' <bdi>'+U.esc(time(s.nextDue))+'</bdi>');
    const target=A.state.settings.deckLimits?.[scope.deckId];
    if(target!=null)info.push(t('deckLimit')+' '+target);
    const action=(key,title,count)=>'<button type="button" class="btn-ghost" data-more-mode="'+key+'">'+t(title)+' <bdi>'+U.fmtInt(count)+'</bdi></button>';
    box.innerHTML='<div class="more-info">'+info.map(x=>'<span>'+x+'</span>').join('')+'</div>'+
      (ready?action('regular','startReview',ready):s.ahead.length?action('early','learnEarly',s.ahead.length):'')+
      (s.freshCount?'<div class="more-new"><strong>'+t('extraToday')+'</strong><div class="more-amounts">'+
        [5,10,20].filter(n=>n<=s.freshCount).map(n=>'<button type="button" data-extra="'+n+'"><bdi dir="ltr">+ '+n+'</bdi></button>').join('')+
        '<form><input type="number" inputmode="numeric" min="1" max="'+s.freshCount+'" required aria-label="'+t('customCount')+'" placeholder="'+t('customCount')+'"><button class="btn-primary">'+t('learnNow')+'</button></form></div></div>':'')+
      (s.practice.length?'<div class="more-practice">'+action('free','freeStudy',Math.min(20,s.practice.length))+
        (failed?action('mistakes','myMistakes',failed):'')+'</div><small>'+t('practiceHint')+'</small>':
        '<p>'+U.esc(s.listeningDeferred?A.tf('listeningDeferred',{n:s.listeningDeferred}):A.t('noDue'))+'</p>');
    const input=box.querySelector('input');
    if(input)input.value=current||Math.min(5,s.freshCount);
    async function launch(opts){
      if(box.dataset.pending)return;
      box.dataset.pending='1';
      if(modal.open)modal.close();
      try{
        await A.study.start(scope.deckId,{...scope,...opts});
      }catch(e){U.toast(A.t('saveFailed'),'error');console.error(e);}
      finally{delete box.dataset.pending;}
    }
    box.onclick=e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      const mode=btn.dataset.moreMode;
      if(btn.dataset.extra)launch({extra:Number(btn.dataset.extra)});
      if(mode==='regular')launch({});
      if(mode==='early')launch({early:true});
      if(mode==='free'||mode==='mistakes')launch({practice:mode,count:mode==='free'?20:failed});
    };
    box.onsubmit=e=>{
      e.preventDefault();
      if(input.reportValidity())launch({extra:input.valueAsNumber});
    };
  }
  let modalScope;
  async function open(scope){
    await A.store.ensureReviews();
    modalScope=scope;
    $('moreScope').textContent=A.render.deckById(scope.deckId)?.name||A.t(scope.source&&scope.source!=='all'?'src_'+scope.source:'allDecks');
    panel($('moreContent'),scope);
    if(!modal.open)modal.showModal();
  }
  function summary(stats){
    summaryScope=stats.scope;
    panel($('endOptions'),summaryScope);
    refresh(true);
  }
  $('moreClose').onclick=()=>modal.close();
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-study-more]');
    if(!button)return;
    e.preventDefault();e.stopPropagation();
    const start=button.closest('.fk-row,.today-actions,.today-banner')?.querySelector('[data-open-session]');
    open({deckId:start?.dataset.deck||'all',source:start?.dataset.source||'all',ids:start?.dataset.ids?JSON.parse(start.dataset.ids):null});
  },true);

  // Re-check the actual engine deadline after sleep or a change to the review log.
  function editing(){return !!document.activeElement?.closest('#endOptions form');}
  function refresh(justRendered=false){
    clearTimeout(timer);
    if(!A.state?.settings||!A.state.cards?.length)return;
    if(A.engine.name()==='fsrs' && A.state.reviewsLoaded===false){
      A.store.ensureReviews().then(refresh).catch(()=>{});
      return;
    }
    const now=Date.now(), sel=A.selectToday();
    const previous=lastCheck;
    lastCheck=now;
    const view=A.state.lastView;
    if(previous && view!=='study'){
      const arrived=sel.due.filter(c=>A.engine.effectiveSrs(c).due>previous);
      if(arrived.length && A.state.settings.notifications!==false && !(document.hidden&&window.FlashkiAndroid)){
        U.toast(A.tf('notifDueTextCount',{n:U.fmtInt(sel.due.length)}),'review',5200);
      }
      if(view==='home'||view==='decks')A.render.renderAll();
      if(!justRendered&&view==='session-end'&&summaryScope&&!editing())panel($('endOptions'),summaryScope);
      if(modal.open&&!document.activeElement?.closest('#moreContent form'))panel($('moreContent'),modalScope);
    }
    timer=setTimeout(refresh,Math.max(100,Math.min(sel.nextDue,U.studyStart(now,true))-now+100));
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && A.timing?.readyMs)refresh();});
  A.studyOptions={settings,open,summary,refresh,chime,time,editing};
})(window.App);
