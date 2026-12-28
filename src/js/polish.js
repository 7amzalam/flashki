/* Native controls and local navigation. Does not use any AI or network service. */
(function(A){
  'use strict';
  const $=id=>document.getElementById(id);
  const esc=s=>A.util.esc(String(s||''));
  const label=(ar,en)=>A.state.lang==='ar'?ar:en;
  const pct=s=>Math.min(100,Math.max(0,Math.round((Number(s?.meta?.pos?.ratio)||0)*100)));
  function bar(st){
    const value=pct(st);
    return '<div class="rx-bar"><progress max="100" value="'+value+'"></progress><bdi>'+value+'%</bdi></div>';
  }
  function position(st,pos){
    st.meta=Object.assign({},st.meta,{pos});
    const rec=(A.state.recentStories||[]).find(x=>x.id===st.id);
    if(rec)rec.meta=Object.assign({},rec.meta,{pos});
  }
  function meter(scroller){
    const max=scroller.scrollHeight-scroller.clientHeight;
    const value=Math.max(0,Math.min(100,Math.round(max>1?scroller.scrollTop*100/max:0)));
    $('rxMeter').firstChild.style.width=value+'%';
    $('pageTitle').dataset.pct=value+'%';
  }
  function reader(st,mode){
    const fav=$('rxFavorite'), chooser=$('rxMode');
    $('rxThemes').innerHTML=$('themeChipGroup').innerHTML;
    chooser.innerHTML=$('transModeSelect').innerHTML;
    chooser.value=mode;
    chooser.title=chooser.getAttribute('aria-label')+ ' · '+chooser.selectedOptions[0]?.textContent;
    chooser.onchange=()=>A.handlers.setTransMode(chooser.value);
    fav.setAttribute('aria-pressed',String(!!st.meta?.favorite));
    fav.onclick=()=>{
      const favorite=!st.meta?.favorite;
      A.reading.persist(st,{favorite});
      fav.setAttribute('aria-pressed',String(favorite));
    };
    $('pageTitle').title=st.title||'';
    $('pageTitle').dataset.pct=pct(st)+'%';
    $('rxMeter').firstChild.style.width=pct(st)+'%';
    for(const b of document.querySelectorAll('.fk-tools button'))b.title=b.getAttribute('title')||b.getAttribute('aria-label');
  }
  let overlay;
  async function shelf(global=false){
    $('recentStoriesMenu').style.display='none';
    overlay?.close();
    const d=document.createElement('dialog');overlay=d;
    d.className='rx-shelf';
    const title=global?A.t('navSearch'):A.t('rxShelf');
    d.setAttribute('aria-label',title);
    d.innerHTML='<header><strong>'+esc(title)+'</strong><button class="fk-icon" aria-label="'+esc(A.t('close'))+'">×</button></header>'+
      '<input type="search" dir="auto" autofocus placeholder="'+esc(global?label('كلمات، قصص، أقسام أو إعدادات','Cards, stories, decks or settings'):label('ابحث في العنوان أو النص','Search title or text'))+'">'+
      (global?'':'<nav>'+[label('الكل','All'),label('المفضلة','Favorites'),label('قيد القراءة','Reading'),label('مكتملة','Finished')].map((x,i)=>'<button data-tab="'+i+'" aria-pressed="'+(i===0)+'">'+x+'</button>').join('')+'</nav>')+
      '<section></section>';
    d.onclose=()=>{d.remove();if(overlay===d)overlay=null;};
    document.body.appendChild(d);d.showModal();
    const input=d.querySelector('input'),out=d.querySelector('section');
    input.focus();
    d.querySelector('header button').onclick=()=>d.close();
    d.onclick=e=>{if(e.target===d){
      const r=d.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();
    }};
    let tab=0,stories=A.state.recentStories||[],items=[];
    function draw(){
      const q=input.value.trim().toLowerCase().normalize('NFC');
      const match=x=>String(x||'').toLowerCase().normalize('NFC').includes(q);
      items=[];
      function add(text,sub,go,extra=''){
        items.push({text,sub,go,extra});
      }
      if(global){
        for(const [id,k] of [['settings','navSettings'],['stats','navStats'],['cards','navCards'],['add','navAddShort'],['stories','navRead']]){
          if(match(A.t(k))||match(id)) add(A.t(k),'Flashki',()=>A.switchView(id));
        }
        for(const deck of A.state.decks){
          if(!deck.deletedAt && match(deck.name))add(deck.name,A.t('navCards'),()=>{
            A.state.browseFilter=deck.id;A.state.browseSrcFilter='all';A.state.showTrash=false;A.switchView('browse');
          });
        }
        if(q)for(const card of A.state.cards){
          if(!card.deletedAt && [card.front,card.back,card.example,...(card.tags||[])].some(match)){
            add(card.front,card.back,()=>A.handlers.openEditCard(card.id));
            if(items.length>70)break;
          }
        }
      }
      const matches=stories.filter(st=>(match(st.title)||match(st.story)) && (!tab || (tab===1?st.meta?.favorite:tab===2?pct(st)>0&&pct(st)<100:pct(st)===100)));
      for(const st of matches){
        add(st.title||st.story.slice(0,48),(st.meta?.favorite?'★ · ':'')+st.story.trim().split(/\s+/).length+' '+A.t('wordsUnit'),()=>A.handlers.openRecentStory(st.id,st),bar(st));
      }
      out.innerHTML=items.map((x,i)=>'<button data-i="'+i+'"><bdi>'+esc(x.text)+'</bdi><small dir="auto">'+esc(x.sub)+'</small>'+x.extra+'</button>').join('')||'<p>'+esc(A.t('noResults'))+'</p>';
    }
    out.onclick=e=>{const b=e.target.closest('[data-i]');if(!b)return;d.close();items[+b.dataset.i].go();};
    input.oninput=draw;
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)out.querySelector('button')?.click();};
    d.addEventListener('keydown',e=>e.stopPropagation());
    const nav=d.querySelector('nav');
    if(nav)nav.onclick=e=>{
      if(!e.target.hasAttribute('data-tab'))return;
      tab=+e.target.dataset.tab;
      for(const b of nav.children)b.setAttribute('aria-pressed',String(b===e.target));
      draw();
    };
    draw();
    try{
      const data=await A.store.listStories();
      if(d.open && data.length){
        stories=data.map(s=>({...s,story:s.content}));
        draw();
      }
    }catch(_){/* local recent stories remain available */}
  }
  function view(name){
    if(name!=='add')return;
    const row=$('rxGerman'),field=$('frontInput');
    row.hidden=A.state.profile.targetLang!=='de';
    row.innerHTML=['der','die','das','ä','ö','ü','ß','Ä','Ö','Ü'].map(k=>'<button type="button" dir="ltr">'+k+'</button>').join('');
    row.onmousedown=e=>e.preventDefault();
    row.onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      const t=b.textContent;
      if(t.length===3)field.value=t+' '+field.value.replace(/^(der|die|das)\s+/i,'');
      else field.setRangeText(t,field.selectionStart,field.selectionEnd,'end');
      field.focus();field.dispatchEvent(new Event('input',{bubbles:true}));
    };
  }
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.code==='KeyK'&&!e.altKey&&!e.shiftKey){
      if(document.querySelector('dialog[open],.modal-overlay.show')||['study','session-end'].includes(A.state.lastView))return;
      e.preventDefault();e.stopPropagation();shelf(true);
    }
  },true);
  function stats(reviews){
    const host=$('rxForecast');
    const cards=A.state.cards.filter(c=>!c.deletedAt);
    host.hidden=!cards.length;
    if(host.hidden)return;
    const week=Array.from({length:7},(_,i)=>{
      const date=new Date();date.setDate(date.getDate()+i);date.setHours(23,59,59,999);
      return {end:+date,name:i?date.toLocaleDateString(A.state.lang,{weekday:'short'}):label('اليوم','Today'),count:0};
    });
    const difficult=new Map(),index=new Map();
    for(const c of cards){
      index.set(c.id,c);
      const state=A.engine.effectiveSrs(c);
      if(!state||['new','suspended'].includes(state.status))continue;
      const d=week.find(x=>Math.max(state.due||0,c.suspendedUntil||0,c.holdUntil||0)<=x.end);
      if(d)d.count++;
    }
    for(const r of reviews){
      if(!index.has(r.cardId)||!['hard','again'].includes(r.rating))continue;
      difficult.set(r.cardId,(difficult.get(r.cardId)||0)+1);
    }
    const items=[...difficult.entries()].sort((a,b)=>b[1]-a[1]).slice(0,6);
    host.innerHTML='<h3>'+label('المراجعات المجدولة للأيام السبعة المقبلة','Scheduled reviews · next seven days')+'</h3>'+
      '<div class="rx-week">'+week.map(d=>'<div><small>'+esc(d.name)+'</small><strong>'+d.count+'</strong></div>').join('')+'</div>'+
      (items.length?'<h4>'+label('الأكثر صعوبة خلال الفترة المختارة','Most difficult during selected period')+'</h4><div class="rx-hard">'+
        items.map(([id,n],i)=>'<button data-hard="'+i+'"><bdi>'+esc(index.get(id).front)+'</bdi> × '+n+'</button>').join('')+'</div>':'');
    host.onclick=e=>{const b=e.target.closest('[data-hard]');if(b)A.handlers.openEditCard(items[+b.dataset.hard][0]);};
  }
  A.polish={stats,reader,view,position,meter,bar,shelf};
})(window.App);
