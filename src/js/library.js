/* One entry per source and full deck path. Mixed decks are filtered per question. */
(function(A){
  'use strict';
  const $=id=>document.getElementById(id);
  const esc=x=>A.util.esc(String(x||''));
  const sources=['import','story','ai','manual'];
  const states=new Map();
  let index=new Map(), indexed;
  function refresh(){
    indexed=A.state.meanings;
    index=new Map((indexed||[]).map(m=>[m.id,m]));
  }
  function source(card){
    if(indexed!==A.state.meanings)refresh();
    const m=index.get(card.meaningId)||index.get('m_'+card.id)||{};
    const origin=m.source||card.source;
    if(['apkg','colpkg','import','csv','xlsx','json'].includes(origin)||m.ankiGuid)return 'import';
    if(origin==='story')return 'story';
    if(origin==='ai')return 'ai';
    if((card.tags||[]).includes('story'))return 'story';
    if(origin==='ai'||card.generatedFrom||m.generatedFrom)return 'ai';
    return 'manual';
  }
  const glyph=path=>'<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
  const images={import:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',story:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',ai:'M10 3q0 8 8 9-8 1-8 9-1-8-8-9 7-1 8-9M19 2v6m-3-3h6',manual:'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4'};
  const edit=glyph(images.manual),play=glyph('M6 4v16l13-8z'),down=glyph('M6 9l6 6 6-6');
  let refreshTimer, schedulePending;
  function stopRefresh(){ clearTimeout(refreshTimer); }
  function render(){
    stopRefresh();
    const out=$('deckPicker');
    if(!out)return;
    refresh();
    const visible=A.state.decks.filter(d=>!d.deletedAt);
    const parents=new Map(visible.map(d=>[d.id,d]));
    const chosen=A.state.deckSrcFilter||'all',ar=A.state.lang==='ar';
    const query=$('libQuery'),q=query.value.trim().toLowerCase();
    query.placeholder=ar?'بحث في الأقسام والجزر…':'Find a deck or branch…';
    query.oninput=render;
    const preparing=A.engine.name()==='fsrs' && A.state.reviewsLoaded===false;
    if(preparing&&!schedulePending){
      schedulePending=A.store.ensureReviews().then(()=>{
        if(A.state.lastView==='decks'&&A.state.reviewsLoaded!==false)render();
      }).catch(()=>{}).finally(()=>{schedulePending=null;});
    }
    const all=A.selectToday({deckId:'all',source:chosen});
    const banner=document.querySelector('[data-view="decks"].view .today-banner');
    banner.querySelector('[data-open-session]').dataset.source=chosen;
    banner.querySelector('.today-title').textContent=chosen==='all'?A.t('todayTitle'):A.t('src_'+chosen);
    const hasKids=new Set(visible.map(d=>d.parentId));
    const ready=all.due.concat(all.freshAllowed);
    $('todayReady').textContent=ready.length;
    $('todayDecks').textContent=new Set(ready.map(c=>c.deckId)).size;
    $('budgetChip')?.classList.toggle('on',!!A.state.budgetSessionOn);

    const dueByOrigin={import:0,story:0,ai:0,manual:0};
    all.due.forEach(card=>dueByOrigin[source(card)]++);
    const totals={import:0,story:0,ai:0,manual:0};
    const byId=new Map();
    for(const c of A.state.cards){
      if(c.deletedAt)continue;
      const k=source(c);totals[k]++;
      if(!byId.has(c.deckId))byId.set(c.deckId,{});
      const stats=byId.get(c.deckId);
      stats[k]=(stats[k]||0)+1;
    }
    totals.all=sources.reduce((sum,k)=>sum+totals[k],0);
    $('deckSrcFilters').innerHTML=['all',...sources].map(k=>'<button data-fk-filter="'+k+'" aria-pressed="'+(k===chosen)+'">'+(k==='all'?glyph('M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'):glyph(images[k]))+'<span>'+esc(A.t(k==='all'?'allDecksShort':'src_'+k))+'</span><b>'+totals[k]+'</b></button>').join('');
    $('deckSrcFilters').onclick=e=>{
      const btn=e.target.closest('[data-fk-filter]');if(!btn)return;
      query.value="";A.state.deckSrcFilter=btn.dataset.fkFilter;render();
    };
    const now=Date.now();
    const rollover=A.util.studyStart(now,true);
    let next=rollover;
    const metrics=new Map(),resumed=new Set(all.resumed.map(c=>c.id));
    const metricKey=(id,origin)=>id+'\0'+origin;
    for(const card of A.state.cards){
      if(card.deletedAt || card.srs?.status==='suspended' || (card.skill==='listening'&&!card.audioFront)) continue;
      const state=A.engine.effectiveSrs(card);
      const unlock=Math.max(card.suspendedUntil||0,card.holdUntil||0);
      if(unlock>now){next=Math.min(next,unlock);continue;}
      const key=metricKey(card.deckId,source(card));
      if(!metrics.has(key))metrics.set(key,{fresh:0,learning:0,due:0,resume:0,next:Infinity});
      const m=metrics.get(key);
      if(state.status==='new'){
        if(resumed.has(card.id))m.resume++;else m.fresh++;
      }else{
        if(state.status==='learning')m.learning++;
        if(state.due<=now)m.due++;
        else {m.next=Math.min(m.next,state.due);next=Math.min(next,state.due);}
      }
    }
    function counts(node,origin){
      const total={fresh:0,learning:0,due:0,resume:0,next:Infinity};
      for(const id of node.ids)for(const k of origin==='all'?sources:[origin]){
        const m=metrics.get(metricKey(id,k));
        if(!m)continue;
        total.fresh+=m.fresh;total.learning+=m.learning;total.due+=m.due;total.resume+=m.resume;
        total.next=Math.min(total.next,m.next);
      }
      return total;
    }
    banner.querySelector('[data-open-session] span').textContent=A.t(ready.length?'startReview':'continueStudy');
    if(A.state.lastView==='decks'){
      refreshTimer=setTimeout(render,Math.max(50,next-Date.now()+30));
    }
    let html='';
    const rootOf=d=>{
      const seen=new Set();
      while(parents.has(d.parentId)&&!seen.has(d.id)){seen.add(d.id);d=parents.get(d.parentId);}
      return d;
    };
    // In All, show user-built trees once, even when lessons contain several sources.
    const treeRoots=new Set(visible.filter(d=>hasKids.has(d.id)&&!parents.has(d.parentId)&&
      !/^(?:Anki · |مسار Anki: )/.test(d.desc||'')).map(d=>d.id));
    for(const k of ['all',...sources]){
      if(k==='all'&&!treeRoots.size)continue;
      if(chosen!=='all' && chosen!==k)continue;
      const root={kids:new Map(),count:0};
      for(const d of visible){
        const isTree=treeRoots.has(rootOf(d).id);
        if(chosen==='all'&&isTree!==(k==='all'))continue;
        const counts=byId.get(d.id),count=k==='all'?Object.values(counts||{}).reduce((a,b)=>a+b,0):counts?.[k]||0;
        if(!count && k!=='all' && (counts||k!=='manual'||hasKids.has(d.id)))continue;
        let cur=d;
        const path=[],seen=new Set();
        while(cur && !seen.has(cur.id)){
          seen.add(cur.id);path.unshift(cur);cur=parents.get(cur.parentId);
        }
        if(q&&!path.some(x=>(x.name+' '+(x.desc||'')).toLowerCase().includes(q)))continue;
        let parent=root,prefix='';
        for(const entry of path){
          const full=entry.name||'—';
          const suffix=prefix && full.startsWith(prefix+'::')?full.slice(prefix.length+2):full;
          const levels=suffix.split('::').map(x=>x.trim()).filter(Boolean);
          for(const [i,name] of levels.entries()){
            prefix+=(prefix?'::':'')+name;
            const nodeKey=i===levels.length-1&&!full.includes('::')?entry.id:name;
            let node=parent.kids.get(nodeKey);
            if(!node){node={name,kids:new Map(),count:0,ids:new Set(),key:k+'::'+path[0].id+'::'+prefix};parent.kids.set(nodeKey,node);}
            if(i===levels.length-1){node.deck=entry;if(entry.id===d.id)node.direct=count;}
            node.count+=count;node.ids.add(d.id);parent=node;
          }
        }
      }
      if(!root.kids.size)continue;
      function row(n,depth){
        const d=n.deck,attr=d?' data-id="'+esc(d.id)+'"':'';
        const ids=esc(JSON.stringify([...n.ids]));
        const own=n.kids.size && n.direct?'<button class="fk-icon" data-own="'+esc(d.id)+'" title="'+esc(A.t('cardsTabBrowse'))+'">'+glyph('M3 4h18v16H3z M7 9h10M7 14h6')+'</button>':'';
        const subLabel=ar?'إضافة قسم فرعي':'Add subdeck',cardLabel=ar?'إضافة بطاقة هنا':'Add card here';
        const importLabel=d?esc(A.t('importHere')+' · '+d.name):'';
        const tools=d?'<button type="button" class="fk-icon fk-add-here" data-action="add-here"'+attr+' title="'+cardLabel+'" aria-label="'+cardLabel+'">'+glyph('M3 5h18v14H3z M9 12h6 M12 9v6')+'</button>'+
          '<button type="button" class="fk-icon fk-import-here" data-action="import-here"'+attr+' title="'+importLabel+'" aria-label="'+importLabel+'">'+glyph('M12 3v12 M7 10l5 5 5-5 M3 15v5h18v-5')+'</button>'+
          '<button type="button" class="fk-icon fk-child" data-action="new-deck" data-parent="'+esc(d.id)+'" title="'+subLabel+'" aria-label="'+subLabel+'">'+glyph('M2 6h7l2 3h11v11H2z M9 14h6m-3-3v6')+'</button>':'';
        const m=counts(n,k);
        const waiting=!preparing && n.count>0 && !m.due && !m.resume && !(m.fresh && all.remainingFor(d?.id));
        const startLabel=esc(A.t(m.due?'startReview':m.fresh||m.resume?'learnNow':'freeStudy'));
        const details=[[m.fresh,'newLeft'],[m.learning,'inLearning'],[m.due,'dueNow']]
          .filter(([count])=>count>0).map(([count,key])=>'<span>'+esc(A.t(key))+' <b>'+count+'</b></span>');
        if(waiting && Number.isFinite(m.next))details.push('<span>'+esc(A.t('nextDue'))+' <bdi>'+esc(A.studyOptions.time(m.next))+'</bdi></span>');
        const status=n.count&&!preparing?'<small class="study-counts">'+details.join('')+'</small>':'';
        const study=n.count?'<div class="study-launch"><button type="button" class="fk-play" data-source="'+k+'" data-ids="'+ids+'" data-deck="'+esc(d?.id||'all')+'" data-open-session aria-label="'+startLabel+' · '+esc(n.name)+'">'+play+startLabel+'</button>'+
          '<button type="button" data-study-more title="'+esc(A.t('customStudy'))+'" aria-label="'+esc(A.t('customStudy'))+' · '+esc(n.name)+'">'+glyph('M6 9l6 6 6-6')+'</button></div>':'';
        const action='<div class="fk-row'+(waiting?' fk-review-waiting':'')+'"><button data-browse-tree data-ids="'+ids+'" class="fk-name"><bdi>'+esc(n.name)+'</bdi>'+(k==='import'&&!depth?'<small dir="auto">'+esc(d?.desc?.startsWith('Anki · ')?d.desc.slice(7):'Anki')+(n.kids.size?' · '+n.kids.size+(ar?' قسم':' decks'):'')+'</small>':'')+status+'</button><span class="fk-count">'+n.count+'</span>'+own+tools+
          (d?'<button class="fk-icon" data-action="edit-deck"'+attr+' title="'+esc(A.t('editDeckTitle'))+'">'+edit+'</button>':'')+
          study+'</div>';
        if(!n.kids.size)return '<div class="fk-leaf">'+action+'</div>';
        const opened=!!q||states.get(n.key)===true;
        return '<details data-key="'+esc(n.key)+'" '+(opened?'open':'')+'><summary>'+down+action+'</summary><div class="fk-branches" tabindex="0">'+[...n.kids.values()].map(child=>row(child,depth+1)).join('')+'</div></details>';
      }
      if(k==='all'){
        html+='<div data-origin="all" class="pack-list personal-trees">'+[...root.kids.values()].map(n=>'<section class="fk-group group-manual"><div class="rx-deck-list">'+row(n,0)+'</div></section>').join('')+'</div>';
        continue;
      }
      if(k==='import'){
        html+='<div data-origin="import" class="pack-list">'+[...root.kids.values()].map(n=>'<section class="fk-group group-import"><div class="rx-deck-list">'+row(n,0)+'</div></section>').join('')+'</div>';
        continue;
      }
      const id='origin-'+k;
      const expanded=!!q||chosen===k||states.get(id)!==false;
      html+='<section class="fk-group group-'+k+'" data-origin="'+k+'"><details data-key="'+id+'" '+(expanded?'open':'')+'><summary class="rx-group">'+down+
        '<h3>'+glyph(images[k])+esc(A.t('src_'+k))+'</h3><span class="fk-count">'+totals[k]+'</span></summary>'+
        '<div class="rx-deck-list">'+[...root.kids.values()].map(x=>row(x,0)).join('')+'</div></details>'+
        '<small class="rx-dues">'+root.kids.size+(A.state.lang==='ar'?' أقسام · ':' decks · ')+dueByOrigin[k]+(A.state.lang==='ar'?' مستحقة':' due')+'</small></section>';
    }
    out.classList.add('fk-library');
    if(!html)html='<div class="lib-empty">'+(q?A.t('noResults'):ar?'لا توجد بطاقات في هذا المصدر بعد':'No cards in this source yet')+'</div>';
    out.innerHTML=html;
    out.querySelectorAll('details').forEach(el=>el.ontoggle=()=>{if(!q&&el.isConnected){
        states.set(el.dataset.key,el.open);
        if(el.open&&el.matches('.group-import .rx-deck-list>details')){
          out.querySelectorAll('.group-import .rx-deck-list>details[open]').forEach(x=>{if(x!==el)x.open=false;});
        }
      }});
    out.querySelectorAll('.fk-branches,.rx-deck-list').forEach(el=>{
      const key='scroll-'+el.parentElement.dataset.key;
      if(!q)el.scrollTop=states.get(key)||0;
      el.onscroll=()=>{if(!q&&el.isConnected)states.set(key,el.scrollTop);};
    });
    out.onclick=e=>{
      const target=e.target.closest('[data-action="import-here"]');
      if(target){
        e.stopPropagation();e.preventDefault();
        A._hScope.openApkgModal(target.dataset.id);
        return;
      }
      const own=e.target.closest('[data-own]');
      if(own){
        e.stopPropagation();e.preventDefault();
        A.state.browseFilter=own.dataset.own;A.state.browseSrcFilter=own.closest('[data-origin]').dataset.origin;
        A.state.showTrash=false;A.switchView('browse');return;
      }
      const btn=e.target.closest('[data-browse-tree]');
      if(!btn)return;
      e.stopPropagation();
      const group=btn.closest('summary');
      if(group){e.preventDefault();group.parentElement.open=!group.parentElement.open;return;}
      A.state.browseFilter=JSON.parse(btn.dataset.ids)[0];A.state.browseSrcFilter=btn.closest('[data-origin]').dataset.origin;
      A.state.showTrash=false;A.switchView('browse');
    };
  }
  function reveal(id){
    const target=[...$('deckPicker').querySelectorAll('[data-action="add-here"]')].find(el=>el.dataset.id===id);
    if(!target)return;
    for(let n=target.parentElement;n;n=n.parentElement)if(n.tagName==='DETAILS'){
      if(n.dataset.key)states.set(n.dataset.key,true);
      n.open=true;
    }
    target.scrollIntoView({block:'nearest'});
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&A.state?.lastView==='decks')render();
  });
  A.library={source,render,reveal,stopRefresh};
})(window.App);
