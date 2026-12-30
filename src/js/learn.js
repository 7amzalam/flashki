/* Local study tools. Practice is separate from the graded review queue. */
(function(A){
  'use strict';
  const $=id=>document.getElementById(id), esc=x=>A.util.esc(String(x??''));
  const t=(ar,en)=>A.state.lang==='ar'?ar:en;
  const btn=(id,label,primary=false)=>'<button type="button" data-lr="'+id+'" class="'+(primary?'lr-main':'')+'">'+label+'</button>';
  const norm=x=>String(x||'').normalize('NFC').trim().replace(/\s+/g,' '), key=x=>norm(x).toLowerCase();
  const bare=x=>key(x).replace(/^(der|die|das) /,'');
  const term=c=>norm(c.direction==='n2t'?c.back:c.front);
  const meaning=c=>norm(c.direction==='n2t'?c.front:c.back);
  const cards=()=>A.state.cards.filter(c=>!c.deletedAt && c.srs?.status!=='suspended' && term(c));
  const langCards=()=>cards().filter(c=>!c.lang||c.lang===A.state.profile.targetLang);
  const german=()=>A.state.profile.targetLang==='de';
  const idKey='flashki_learn_v1';
  const today=(n=0)=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()+n);return +d;};
  let chain=Promise.resolve();
  async function load(){
    const x=await A.db.kvGet(idKey)||{};
    return {log:Array.isArray(x.log)?x.log:[],notes:x.notes||{},reads:x.reads||{}};
  }
  function change(fn){
    chain=chain.catch(()=>{}).then(async()=>{
      const data=await load();fn(data);
      data.log=data.log.slice(-3000);
      data.notes=Object.fromEntries(Object.entries(data.notes).slice(-2000));
      await A.db.kvSet(idKey,data);
    });
    chain.catch(()=>A.util.toast(t('تعذر حفظ سجل التدريب','Could not save practice log'),'error'));
    return chain;
  }
  function dialog(title,full=false){
    const d=document.createElement('dialog');
    d.className='lr-dialog'+(full?' lr-full':'');
    d.setAttribute('aria-label',title);
    d.innerHTML='<header><strong>'+esc(title)+'</strong>'+btn('close','×')+'</header><section></section>';
    d.querySelector('button').ariaLabel=A.t('close');
    d.querySelector('button').onclick=()=>d.close();
    d.onkeydown=e=>e.stopPropagation();
    d.onclose=()=>d.remove();
    document.body.append(d);d.showModal();
    return {d,box:d.querySelector('section')};
  }
  function lookup(host,id,fn){
    const node=host.querySelector('[data-lr="'+id+'"]');
    if(node)node.onclick=fn;
    return node;
  }
  function history(){
    const map=new Map(),cutoff=today(-29),now=Date.now();
    for(const r of A.state.reviews){
      let h=map.get(r.cardId);
      if(!h)map.set(r.cardId,h={last:0,wrong:0,ok:0,weight:0});
      const fail=r.rating==='again',hard=r.rating==='hard';
      if(r.ts>=h.last){h.last=r.ts;h.fail=fail;h.hard=hard;}
      if(!fail&&!hard)h.ok++;
      if(r.ts>=cutoff){
        if(fail)h.wrong++;
        h.weight+=(fail?3:hard?1:0)/(1+Math.max(0,now-r.ts)/604800000);
      }
    }
    return map;
  }
  function weak(){
    const h=history(), seen=new Set();
    return langCards().filter(c=>term(c).length<=80&&h.get(c.id)?.weight>0)
      .sort((a,b)=>h.get(b.id).weight-h.get(a.id).weight)
      .filter(c=>{const k=key(term(c));if(seen.has(k))return false;seen.add(k);return true;}).slice(0,15);
  }
  async function useWeak(){
    /* المهمة 33: الكلمات الصعبة تُشتق من السجل — يُحمَّل قبل الاختيار */
    await A.store.ensureReviews();
    const items=weak();
    if(!items.length){A.util.toast(t('ستظهر هنا كلمات قيّمتها بصعب أو نسيت خلال 30 يوماً','No difficult reviews in the last 30 days'));return;}
    const field=$('storiesPromptInput');
    if(field.value.trim()&&!confirm(t('استبدال موضوع القصة الحالي؟','Replace the current story topic?')))return;
    if(A.state.lastView!=='stories'){A.switchView('stories');A.handlers.openStoryCreator();}
    document.querySelector('.creator-mode-tab[data-mode=idea]')?.click();
    field.value=t('اكتب قصة يومية مترابطة وظّف فيها هذه الكلمات والتعبيرات في سياق طبيعي مع التصريف المناسب','Write a coherent everyday story using these terms naturally with appropriate inflections')+'\n'+items.map(term).join(' · ');
    field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();
  }
  let sample;
  function todayStrip(selection){
    const el=$('lrToday'),sel=selection||A.selectToday({});
    /* المهمة 33: تقدير الزمن من متوسط المهارة — يعاد الحساب بعد تحميل المراجعات الكسولة */
    if(A.state.reviewsLoaded!=='full'&&!sample&&A.db.reviewSample){
      sample=[];
      A.db.reviewSample().then(rows=>{sample=rows;if(A.state.lastView==='home')todayStrip();}).catch(()=>{});
    }
    const avg=A.adaptive.avgMsBySkill(A.state.reviewsLoaded==='full'?A.state.reviews:sample||[],Object.fromEntries(cards().map(c=>[c.id,c])));
    const list=sel.due.concat(sel.freshAllowed).filter(c=>c.skill!=='listening'||c.audioFront);
    const time=Math.ceil(list.reduce((ms,c)=>ms+(avg[c.skill]||avg.other),0)/60000);
    el.innerHTML='<strong>'+(time?t('وقت المراجعة المتوقع · ','Estimated review · ')+time+t(' د',' min'):t('لا بطاقات جاهزة الآن','No cards ready'))+'</strong>'+
      (time?'<div class="lr-tools">'+[3,5,10,25].map(n=>btn('s'+n,n+t(' د',' min'),n===5)).join('')+'</div>':'')+btn('week',t('تقرير الأسبوع','This week'));
    for(const n of [3,5,10,25])lookup(el,'s'+n,()=>A.study.start('all',{budgetMin:n}));
    lookup(el,'week',()=>A.switchView('stats'));
  }

  // Word coverage is a conservative exact-match estimate, not a comprehension score.
  function knowledge(root){
    const h=history(), map=new Map();
    for(const c of langCards()){
      const x=h.get(c.id), s=c.srs||{}, k=german()?bare(term(c)):key(term(c));
      if(!k||k.includes(' '))continue;
      let rank=0;
      if(x?.fail||x?.wrong>=2)rank=3;
      else if(!x?.hard&&(x?.ok>=3||(!x&&s.reps>=3&&s.status==='review')))rank=1;
      else if(x||s.reps||s.status==='learning')rank=2;
      if(rank)map.set(k,Math.max(map.get(k)||0,rank));
    }
    const counts=[0,0,0,0];
    for(const tok of root.querySelectorAll('.rx-token')){
      const rank=map.get(key(tok.textContent))||0;
      tok.dataset.know=rank;counts[rank]++;
    }
    return counts;
  }
  let selectionTimer;
  function reader(root,st,list){
    const map=$('lrMap'),foot=$('lrRetell');
    root.classList.remove('lr-on');
    map.innerHTML=btn('map',t('خريطة الكلمات','Word map'))+'<small>'+t('حدّد عبارة لحفظها','Select a phrase to save it')+'</small><div class="lr-legend" hidden></div>';
    const legend=map.querySelector('.lr-legend');
    const toggle=lookup(map,'map',()=>{
      const on=root.classList.toggle('lr-on');
      toggle.setAttribute('aria-pressed',String(on));legend.hidden=!on;
      if(!on)return;
      const counts=knowledge(root),total=counts.reduce((a,b)=>a+b,0);
      legend.innerHTML='<strong>'+Math.round(counts[1]*100/Math.max(1,total))+'% '+t('مألوف حسب مراجعاتك','familiar by review history')+'</strong>'+
        [t('غير مصنّف','Unclassified'),t('مألوف','Familiar'),t('قيد التعلم','Learning'),t('متعثّر','Difficult')].map((x,i)=>'<span data-know="'+i+'">'+x+' · '+counts[i]+'</span>').join('')+
        '<small>'+t('تقدير حسب تكرارات الألفاظ المطابقة في بطاقاتك. قد تبقى التصريفات غير مصنّفة.','Counts exact word occurrences. Inflections may be unclassified.')+'</small>';
    });
    toggle.setAttribute('aria-pressed','false');
    foot.innerHTML=btn('retell',t('أعد سرد القصة','Retell the story'),true)+btn('finish',t('أنهيت القراءة','Mark as read'));
    lookup(foot,'retell',()=>retell(st));
    const done=lookup(foot,'finish',async()=>{
      await change(x=>{x.reads['story-'+st.id]=Date.now();});done.textContent=t('تم تسجيل القراءة ✓','Marked as read ✓');
    });
    load().then(x=>{if(x.reads['story-'+st.id]>=today())done.textContent=t('تم تسجيل القراءة ✓','Marked as read ✓');});
    root.onpointerup=()=>{clearTimeout(selectionTimer);selectionTimer=setTimeout(()=>selection(root,st,list),220);};
    root.onkeyup=e=>{if(e.shiftKey)selection(root,st,list);};
    root._phrase=()=>selection(root,st,list);
  }
  document.addEventListener('selectionchange',()=>{
    const root=$('storiesViewText');
    if(!root?._phrase||!root.contains(getSelection()?.anchorNode))return;
    clearTimeout(selectionTimer);selectionTimer=setTimeout(()=>root._phrase(),600);
  });
  function selection(root,st,list){
    const s=getSelection(),phrase=norm(s);
    if(!s?.rangeCount||s.isCollapsed||!root.contains(s.anchorNode)||!root.contains(s.focusNode)||!phrase.includes(' ')||phrase.length>250||st!==A.state.lastStory||A.state.lastView!=='stories')return;
    const range=s.getRangeAt(0);
    if(range.cloneContents().querySelector('.rx-inline'))return;
    const el=(range.startContainer.parentElement?.closest('.story-sentence')||s.anchorNode.parentElement?.closest('.story-sentence'));
    if(!el||el.closest('.rx-inline'))return;
    const part=list[+el.dataset.si];
    if(!part)return;
    const pop=$('storyWordPopover');
    if(pop.style.display==='block'&&el.dataset.phrase===phrase)return;
    el.dataset.phrase=phrase;
    el._selectionContext={si:part.id,para:[...new Set(list.map(p=>p.block))].indexOf(part.block),cleanSentence:part.target};
    A.handlers.openPhrasePopover(el);
  }
  function retell(st){
    A.handlers.stopSequential();A.handlers.stopStoryAudio();
    const {d,box}=dialog(t('أعد سرد القصة من ذاكرتك','Retell from memory'),true);
    const words=(st.vocabulary||[]).map(x=>x.word).filter(Boolean);
    const keys=[...new Set([...words,...(st.story.match(/[\p{L}]{5,}/gu)||[])])].slice(0,5);
    box.innerHTML='<h2 dir="auto">'+esc(st.title)+'</h2><p>'+t('استخدم الكلمات المفتاحية واكتب بأسلوبك أو سجّل صوتك.','Use the cues to write or speak in your own words.')+'</p><div class="lr-tools" dir="auto">'+keys.map(w=>'<bdi>'+esc(w)+'</bdi>').join('')+'</div>'+
      '<textarea dir="auto" rows="7" maxlength="8000" spellcheck="false"></textarea><div class="lr-tools">'+btn('save',t('حفظ النص','Save text'),true)+btn('mic',t('تسجيل صوتي مؤقت','Temporary recording'))+btn('show',t('راجع الأصل','Check original'))+'</div><audio controls hidden></audio><p role="status"></p><article dir="auto" hidden></article>';
    const field=box.querySelector('textarea'),status=box.querySelector('[role=status]'),article=box.querySelector('article'),audio=box.querySelector('audio');
    field.value=st.meta?.retelling?.text||'';field.focus();
    lookup(box,'save',async()=>{
      const text=field.value.trim();if(!text)return;
      const ts=Date.now();if(st.meta?.retelling?.text===text)return;
      if(!await A.reading.persist(st,{retelling:{text,ts}})){status.textContent=t('تعذّر الحفظ','Could not save');return;}
      await change(x=>{x.log.push({ts,mode:'retell',story:st.id});x.reads['story-'+st.id]=ts;});
      status.textContent=t('حُفظ النص مع القصة','Saved with the story');
    });
    lookup(box,'show',()=>{article.textContent=st.story;article.hidden=!article.hidden;});
    let rec,stream,url,timer;
    const stop=()=>{clearTimeout(timer);if(rec?.state==='recording')rec.stop();stream?.getTracks().forEach(x=>x.stop());};
    const mic=lookup(box,'mic',async()=>{
      if(rec?.state==='recording'){stop();return;}
      mic.disabled=true;
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:true});
        if(!d.open){stop();return;}
        rec=new MediaRecorder(stream);const chunks=[];
        rec.ondataavailable=e=>chunks.push(e.data);
        rec.onstop=()=>{
          stream.getTracks().forEach(x=>x.stop());
          if(!d.open)return;
          if(url)URL.revokeObjectURL(url);
          url=URL.createObjectURL(new Blob(chunks,{type:rec.mimeType}));audio.src=url;audio.hidden=false;
          mic.textContent=t('تسجيل جديد','Record again');
        };
        audio.pause();rec.start();timer=setTimeout(stop,180000);
        mic.textContent=t('إيقاف التسجيل','Stop recording');status.textContent=t('حتى 3 دقائق. يُحذف الصوت عند الإغلاق.','Up to 3 minutes. Discarded on close.');
      }catch(e){stop();status.textContent=t('تعذّر فتح الميكروفون','Microphone unavailable');}
      finally{mic.disabled=false;}
    });
    d.addEventListener('close',()=>{stop();audio.pause();if(url)URL.revokeObjectURL(url);});
  }
  // Distinct local exercises per card, never duplicate the card or change its due date.
  const prep=/^(auf|für|mit|über|um|von|an|in|vor|aus|nach|zu|bei|gegen|unter|ohne|durch|zwischen|am|im|zum|zur)$/i;
  const refl=/^(sich|mich|dich|uns|euch)$/i;
  const categories=()=>[t('تذكّر المعنى','Recall'),t('الكتابة','Spelling'),t('أداة التعريف','Article'),t('حرف الجر','Preposition'),t('الضمير الانعكاسي','Reflexive'),t('كلمة مشابهة','Confusion'),t('سياق الجملة','Context'),t('الاستماع','Listening')];
  function classify(text,answer){
    if(!german())return 1;
    const tokens=key(text).split(' '),expected=key(answer).split(' ');
    if(/^(der|die|das)$/.test(expected[0])&&expected[0]!==tokens[0])return 2;
    if(expected.some(x=>prep.test(x)&&!tokens.includes(x)))return 3;
    if(expected.some(x=>refl.test(x)&&!tokens.includes(x)))return 4;
    return 1;
  }
  function tasks(c){
    const w=term(c),m=meaning(c),out=[];
    if(m){
      out.push({mode:0,prompt:w,answer:m,self:true});
      out.push({mode:1,prompt:m,answer:w});
    }
    const ex=norm(c.example);
    if(ex){
      const needle=(german()?bare(w):key(w)).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const re=new RegExp('(?<![\\p{L}\\p{N}])'+needle+'(?![\\p{L}\\p{N}])','iu');
      const hit=ex.match(re);
      if(needle&&hit)out.push({mode:6,prompt:ex.replace(re,'____'),answer:hit[0],hint:m});
    }
    if(german()){
      for(const [mode,re] of [[2,/^(der|die|das)$/i],[3,prep],[4,refl]]){
        for(const str of mode===2?[w]:[w,ex]){
          const parts=str.split(/([^\p{L}]+)/u),i=parts.findIndex(x=>re.test(x));
          if(i<0||!str.includes(' ')||(mode===2&&i!==0))continue;
          const answer=parts[i];parts[i]='____';
          out.push({mode,prompt:parts.join(''),answer,hint:m});break;
        }
      }
    }
    if((c.direction!=='n2t'&&c.audioFront)||A.tts?.supported?.())out.push({mode:7,prompt:'',answer:w});
    return out;
  }
  function inline(host, title, back) {
    const panel=document.createElement('section');
    panel.className='lr-inline-panel';
    const heading=document.createElement('header');
    const label=document.createElement('h2');
    label.textContent=title;
    heading.append(label);
    const box=document.createElement('div');
    box.textContent=A.t('statsLoading');
    if(back){
      const button=document.createElement('button');
      button.type='button';
      button.className='btn-ghost btn-sm';
      button.textContent=A.t('statsGoBack');
      button.onclick=back;
      heading.append(button);
    }
    panel.append(heading,box);
    host.replaceChildren(panel);
    return box;
  }
  function practice(host,back,items,preferred,custom){
    const q=custom||items.flatMap(c=>tasks(c).map(task=>({...task,c})));
    if(!q.length){A.util.toast(t('أضف بطاقة بمعنى أولاً','Add a card with a meaning'));return;}
    if(preferred!=null)q.sort((a,b)=>Number(b.mode===preferred)-Number(a.mode===preferred));
    const previous=host.firstElementChild;
    const returnToList=()=>previous?host.replaceChildren(previous):back();
    const box=inline(host,t('تدريب حر','Practice'),returnToList);
    let index=0,correct=0;
    const labels=categories();
    function draw(){
      if(index===q.length){
        box.innerHTML='<h2>'+t('انتهى التدريب','Finished')+'</h2><p>'+correct+' / '+q.length+' '+t('إجابات صحيحة','correct')+'</p>'+btn('end',t('تم','Done'),true);
        lookup(box,'end',returnToList);return;
      }
      const a=q[index],self=a.self;
      box.innerHTML='<div class="lr-tools"><strong>'+labels[a.mode]+'</strong><small>'+(index+1)+' / '+q.length+'</small></div><progress max="'+q.length+'" value="'+index+'"></progress>'+
        (a.mode===7?btn('listen',t('استمع ثم اكتب','Listen and type')):'<h2 dir="auto">'+esc(a.prompt)+'</h2>')+
        (a.hint?'<p dir="auto">'+esc(a.hint)+'</p>':'')+
        (a.choices?'<div class="lr-tools">'+a.choices.map((x,i)=>btn('pick'+i,esc(x))).join('')+'</div>':self?'':'<input dir="auto" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="'+labels[a.mode]+'" placeholder="'+t('اكتب إجابتك','Type your answer')+'">')+
        '<div role="status"></div><footer class="lr-tools">'+(a.choices?'':btn('check',self?t('كشف المعنى','Reveal'):t('تحقق','Check'),true))+(self?'':btn('skip',t('لا أتذكر','Reveal answer')))+'</footer>';
      const input=box.querySelector('input'),status=box.querySelector('[role=status]'),foot=box.querySelector('footer');
      let finished=false;
      function submit(ok,text=''){
        if(finished)return;finished=true;
        if(ok)correct++;
        for(const b of box.querySelectorAll('input,[data-lr^=pick]'))b.disabled=true;
        const row={ts:Date.now(),cardId:a.c?.id,mode:a.mode,answer:a.answer,text:text.slice(0,600),ok,example:a.prompt};
        change(x=>x.log.push(row));
        status.innerHTML='<strong class="'+(ok?'lr-good':'lr-fail')+'">'+(ok?t('صحيح','Correct'):t('الإجابة المرجعية','Reference answer'))+'</strong><p dir="auto">'+esc(a.answer)+'</p>'+(a.explain?'<p>'+esc(a.explain)+'</p>':'');
        foot.innerHTML=btn('next',t('التالي','Next'),true);
        lookup(foot,'next',()=>{index++;draw();}).focus();
      }
      function check(){
        if(self){
          status.innerHTML='<p dir="auto">'+esc(a.answer)+'</p>';
          foot.innerHTML=btn('ok',t('تذكّرت','Recalled'),true)+btn('no',t('نسيت','Forgot'));
          lookup(foot,'ok',()=>submit(true));lookup(foot,'no',()=>submit(false));
        }else if(norm(input.value))submit(norm(input.value)===norm(a.answer),input.value);
      }
      lookup(box,'listen',()=>{
        if(a.c.direction!=='n2t'&&a.c.audioFront)A.audio.playSource(a.c.audioFront);
        else A.tts.speak(term(a.c),'front');
      });
      lookup(box,'check',check);lookup(box,'skip',()=>submit(false,input?.value));
      a.choices?.forEach((choice,i)=>lookup(box,'pick'+i,()=>submit(choice===a.answer,choice)));
      if(input){input.focus({preventScroll:true});input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)check();};}
    }
    draw();
  }
  async function picker(host,mode){
    const box=inline(host,A.t(mode==null?'statsPracticeCard':'statsWriting'));
    const items=langCards().filter(c=>meaning(c)),data=await load(),score=new Map();
    for(const a of data.log)if(a.cardId){
      if(!score.has(a.cardId))score.set(a.cardId,new Map());
      const modes=score.get(a.cardId),s=modes.get(a.mode)||[0,0];s[1]++;if(a.ok)s[0]++;modes.set(a.mode,s);
    }
    box.innerHTML='<input type="search" dir="auto" placeholder="'+t('ابحث عن كلمة أو معنى','Search words or meanings')+'"><div class="lr-list"></div>';
    const input=box.firstChild,list=box.lastChild;
    function draw(){
      const found=items.filter(c=>key(term(c)+' '+meaning(c)).includes(key(input.value))).slice(0,50);
      list.classList.add('lr-choices');
      list.innerHTML=found.map((c,i)=>{
        const stats=[...(score.get(c.id)||[])].filter(([id])=>mode==null||mode===id)
          .map(([id,s])=>categories()[id]+' '+s.join('/')).join(' · ');
        return btn('p'+i,'<bdi>'+esc(term(c))+'</bdi><small dir="auto">'+esc(meaning(c))+'</small>'+
          (stats?'<small>'+esc(stats)+'</small>':''));
      }).join('')||'<p>'+t('لا بطاقات مطابقة للغة التعلّم','No matching cards in the study language')+'</p>';
      found.forEach((c,i)=>lookup(list,'p'+i,()=>mode==null?practice(host,()=>picker(host,mode),[c]):practice(host,()=>picker(host,mode),[],null,tasks(c).filter(task=>task.mode===mode).map(task=>({...task,c})))));
    }
    input.oninput=draw;draw();
  }
  async function errors(){
    await chain.catch(()=>{});
    /* المهمة 33: دفتر الأخطاء يقرأ كل تقييمات again — يضمن تحميل المراجعات أولاً */
    await A.store.ensureReviews();
    const [data,writes]=await Promise.all([load(),A.store.getWritingLog()]);
    const index=new Map(cards().map(c=>[c.id,c]));
    const all=[...A.state.reviews.filter(r=>r.rating==='again').map(r=>({...r,mode:0,origin:'r'})),
      ...writes.filter(r=>r.kind==='first'&&!r.ok&&!r.afterReveal).map(r=>({...r,mode:1,origin:'w'})),
      ...data.log.filter(r=>!r.ok&&r.mode!=='retell').map(r=>({...r,origin:'p'}))];
    return all.sort((a,b)=>b.ts-a.ts).flatMap(r=>{
      const c=index.get(r.cardId);
      if(!c&&r.mode!==5)return [];
      const uid=[r.origin,r.cardId,r.ts,r.mode].join('-');
      const answer=r.answer||(r.origin==='r'?c.back:term(c));
      const cat=data.notes[uid]??(r.mode===1?classify(r.text,answer):r.mode);
      return [{...r,uid,cat,c,answer}];
    });
  }
  async function notebook(host){
    const box=inline(host,A.t('statsMistakes'));

    const rows=await errors(),labels=categories();
    if(!rows.length){box.textContent=t('ستجد هنا البطاقات المنسيّة وأخطاء الكتابة والتدريب.','Forgotten cards and practice mistakes will appear here.');return;}
    box.innerHTML='<div class="lr-tools"><select aria-label="'+t('تصفية','Filter')+'"><option value="">'+t('كل الأخطاء','All mistakes')+'</option>'+labels.map((l,i)=>'<option value="'+i+'">'+l+'</option>').join('')+'</select>'+btn('drill',t('تدرّب على الأخطاء','Practice mistakes'),true)+'</div><div class="lr-list"></div>';
    const list=box.lastChild,filter=box.querySelector('select');
    let shown=50;
    function draw(){
      const filtered=rows.filter(r=>!filter.value||String(r.cat)===filter.value),chunk=filtered.slice(0,shown);
      list.innerHTML=chunk.map((r,i)=>'<div><strong dir="auto">'+esc(r.origin==='r'?r.c.front:r.example||r.c?.back)+'</strong><small>'+new Date(r.ts).toLocaleDateString(A.state.lang)+'</small><p dir="auto">'+(r.text?'<del>'+esc(r.text)+'</del> · ':'')+'<bdi>'+esc(r.answer)+'</bdi></p><div class="lr-tools"><select aria-label="'+t('نوع الخطأ','Category')+'">'+labels.map((l,j)=>'<option value="'+j+'" '+(r.cat===j?'selected':'')+'>'+l+'</option>').join('')+'</select>'+btn('r'+i,t('تدريب','Practice'))+'</div></div>').join('')+(filtered.length>shown?btn('more',t('المزيد','More')):'');
      chunk.forEach((r,i)=>{
        const select=list.children[i].querySelector('select');
        select.onchange=()=>{r.cat=+select.value;change(x=>x.notes[r.uid]=r.cat);draw();};
        lookup(list,'r'+i,()=>r.c?practice(host,()=>notebook(host),[r.c],r.cat):pairs(host));
      });
      lookup(list,'more',()=>{shown+=50;draw();});
      lookup(box,'drill',()=>{
        const set=[...new Set(filtered.map(r=>r.c).filter(Boolean))].slice(0,10);
        if(set.length)practice(host,()=>notebook(host),set,filter.value===''?null:+filter.value);else if(filtered.length)pairs(host);
      }).disabled=!filtered.length;
    }
    filter.onchange=draw;draw();
  }
  const contrasts=[
    ['kennen','wissen','Ich möchte deine Freunde besser _____.','Wir möchten _____, wann der Zug kommt.','kennen للأشخاص والأماكن، وwissen للمعلومات.'],
    ['wenn','als','Immer _____ er kommt, bringt er Blumen mit.','Damals, _____ ich klein war, lebten wir in Bonn.','wenn للتكرار أو الشرط، وals لحدث واحد في الماضي.'],
    ['bekommen','werden','Morgen werde ich ein Paket _____.','Mein Bruder will Arzt _____.','bekommen يتلقّى، وwerden يصبح.'],
    ['seit','vor','Ich lerne _____ einem Jahr Deutsch.','Ich habe _____ einem Jahr angefangen.','seit لمدة مستمرة، وvor لوقت سابق.'],
    ['ob','wenn','Ich weiß nicht, _____ er kommt.','Ich rufe dich an, _____ ich zu Hause bin.','ob للسؤال غير المباشر، وwenn للشرط أو الوقت.'],
    ['aufhören','aufgeben','Kannst du bitte mit dem Lärm _____?','Trotz der Schwierigkeiten will ich meinen Traum nicht _____.','aufhören يتوقف، وaufgeben يتخلى عن شيء.'],
    ['lernen','lehren','Ich möchte Spanisch _____.','Die Professorin wird an der Universität _____.','lernen يتعلّم، وlehren يدرّس.']
  ];
  async function pairs(host){
    const box=inline(host,A.t('statsSimilar'));
    const rows=await errors();
    const seen=new Set(rows.flatMap(r=>[key(r.text),key(r.answer),r.c?bare(term(r.c)):'']));

    box.innerHTML='<p>'+t('تظهر أولاً الأزواج المرتبطة بأخطائك.','Pairs found in your mistakes appear first.')+'</p><div class="lr-list"></div>';
    const vocab=new Map(langCards().filter(c=>meaning(c)).map(c=>[bare(term(c)),c])),auto=new Set();
    for(const row of rows){
      const other=vocab.get(bare(row.text)),c=row.c;
      if(!other||!c||other===c||!meaning(c)||key(meaning(c))===key(meaning(other)))continue;
      const pair=[term(c),term(other)],uid=pair.slice().sort().join('|');
      if(auto.has(uid)||auto.size>=8)continue;
      auto.add(uid);
      const b=document.createElement('button');b.dir='auto';b.textContent=pair.join(' / ')+t(' · من أخطائك',' · Your mistakes');
      b.onclick=()=>practice(host,()=>pairs(host),[],null,A.util.shuffle([c,other]).map(item=>({mode:5,prompt:meaning(item),answer:term(item),choices:A.util.shuffle(pair),c:item})));
      box.lastChild.append(b);
    }
    contrasts.slice().sort((a,b)=>Number(b.slice(0,2).some(k=>seen.has(k)))-Number(a.slice(0,2).some(k=>seen.has(k)))).forEach(pair=>{
      const b=document.createElement('button');b.dir='ltr';b.textContent=pair.slice(0,2).join('  /  ')+(pair.slice(0,2).some(x=>seen.has(x))?' •':'');
      b.onclick=()=>practice(host,()=>pairs(host),[],null,A.util.shuffle([0,1]).map(i=>({mode:5,prompt:pair[i+2],answer:pair[i],choices:A.util.shuffle(pair.slice(0,2)),explain:t(pair[4],'')})));
      box.lastChild.append(b);
    });
  }
  async function risks(host){
    const box=inline(host,A.t('statsAtRisk'));
    /* المهمة 33: تقدير FSRS يقرأ السجل الكامل — يُحمَّل قبل الحساب */
    await A.store.ensureReviews();

    box.innerHTML='<p>'+t('تقدير FSRS من المراجعات المسجّلة فقط. لا يغيّر مواعيدك.','FSRS estimates from logged reviews only. Scheduling unchanged.')+'</p><div class="lr-list"></div>';
    const list=box.lastChild,h=history(),now=Date.now();
    const limit=Number(A.state.settings.fsrsRetention)||0.90;
    const entries=A.fsrs.recallMany(langCards().filter(c=>h.has(c.id)&&!(c.suspendedUntil>now||c.holdUntil>now)),now)
      .filter(x=>x.p!==null&&x.p<=limit).sort((a,b)=>a.p-b.p).slice(0,30);
    if(entries.length){
      box.insertAdjacentHTML('beforeend','<div class="lr-tools">'+btn('drill',esc(A.t('statsPracticeAtRisk')),true)+'</div>');
      lookup(box,'drill',()=>practice(host,()=>risks(host),entries.slice(0,10).map(({c})=>c)));
    }
    list.innerHTML=entries.map(({c,p},i)=>btn('f'+i,'<bdi>'+esc(term(c))+'</bdi> · '+Math.round(p*100)+'%')).join('')||'<p>'+t('لا توجد كلمات بسجل كافٍ تحت حد التذكّر المحدد حالياً.','No reviewed words below the current retention target.')+'</p>';
    entries.forEach(({c},i)=>lookup(list,'f'+i,()=>practice(host,()=>risks(host),[c])));
  }
  async function report(){
    const el=$('lrReport'),start=today(-6);
    const [data,writes,reviews]=await Promise.all([load(),A.store.getWritingLog(),A.db.weeklyReviewTotals(start)]);
    if(A.state.lastView!=='stats'||$('stats-panel-overview').hidden)return;
    const attempts=[...writes.filter(r=>r.kind==='first'&&!r.hinted&&!r.afterReveal),...data.log.filter(r=>[1,2,3,4,6,7].includes(r.mode))].filter(r=>r.ts>=start);
    const reads=Object.values(data.reads).filter(ts=>ts>=start).length;
    const stats=[[reviews.total,'statsWeeklyReviews'],[reviews.cards,'statsDistinctCards'],[reads,'statsStoriesRead'],
      [data.log.filter(r=>r.mode==='retell'&&r.ts>=start).length,'statsRetellings'],
      [attempts.length?Math.round(attempts.filter(r=>r.ok).length*100/attempts.length)+'%':'—','statsWritingAccuracy']];
    el.innerHTML='<strong>'+esc(A.t('statsLastWeek'))+'</strong><div class="lr-totals">'+stats.map(([n,x])=>'<span><b>'+n+'</b>'+esc(A.t(x))+'</span>').join('')+'</div>';
  }

  async function difficult(host){
    const box=inline(host,A.t('statsDifficult'));

    await A.store.ensureReviews();
    const entries=weak();
    if(!entries.length){box.textContent=A.t('statsNoDifficult');return;}
    box.innerHTML=btn('drill',esc(A.t('statsPracticeDifficult')),true)+'<div class="lr-list">'+
      entries.map((c,i)=>btn('d'+i,'<bdi>'+esc(term(c))+'</bdi>')).join('')+'</div>';
    lookup(box,'drill',()=>practice(host,()=>difficult(host),entries));
    entries.forEach((c,i)=>lookup(box,'d'+i,()=>practice(host,()=>difficult(host),[c])));
  }

  const toolIcons={
    errors:'M5 4h14v16H5z M9 4v16 M12 9h4m-4 4h3',
    risks:'M12 3a9 9 0 1 1-9 9M3 5v4h4M12 7v5l3 2',
    difficult:'M2 19l7-13 4 7 3-5 6 11zM7 10l2 2 2-2',
    pairs:'M9 8H7a4 4 0 0 0 0 8h2M15 8h2a4 4 0 0 1 0 8h-2M8 12h8',
    pick:'M3 5h18v14H3zM7 10h10M7 14h6',
    write:'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4'
  };
  function tools(el, entries){
    const host=$(el.id+'Content');
    el.innerHTML='<div class="lr-tools">'+entries.map(([id,label])=>btn(id,
      '<svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+toolIcons[id.replace('practice-','')]+'"/></svg>'+esc(A.t(label)))).join('')+'</div>';
    for(const [id,,action] of entries){
      const button=lookup(el,id,()=>{
        for(const candidate of el.querySelectorAll('button')){
          const selected=candidate===button;
          candidate.setAttribute('aria-pressed',String(selected));
          candidate.classList.toggle('lr-main',selected);
        }
        Promise.resolve(action(host)).catch(()=>A.util.toast(A.t('statsUnavailable'),'error'));
      });
      button.setAttribute('aria-controls',host.id);
      button.setAttribute('aria-pressed','false');
    }
    el.querySelector('button')?.click();
  }

  function statsTab(tab){
    for(const button of document.querySelectorAll('[data-stats-tab]')){
      const active=button.dataset.statsTab===tab;
      button.setAttribute('aria-selected',String(active));
      button.tabIndex=active?0:-1;
      button.classList.toggle('active',active);
      $(button.getAttribute('aria-controls')).hidden=!active;
    }
    if(tab==='overview'){
      A.render.renderStats();
      report().catch(()=>{$('lrReport').textContent=A.t('statsUnavailable');});
    }
    if(tab==='weakness'){
      tools($('lrWeakness'),[
        ['errors','statsMistakes',notebook,true],['risks','statsAtRisk',risks],['difficult','statsDifficult',difficult],
        ...(german()?[['pairs','statsSimilar',pairs]]:[])
      ]);
      A.handlers.renderDiagnostics();
    }
    if(tab==='training'){
      tools($('lrTraining'),[
        ['pick','statsPracticeCard',picker,true],
        ['write','statsWriting',host=>picker(host,1)],
        ['practice-difficult','statsPracticeDifficult',difficult],
        ...(german()?[['practice-pairs','statsSimilar',pairs]]:[])
      ]);
    }
  }

  function view(name){
    if(name==='stats')statsTab('overview');
    if(name==='settings')A.vault.render();
    if(name==='stories'){
      const el=$('lrWeak');el.innerHTML=btn('weak',t('استخدم كلماتي الصعبة','Use my difficult words'));
      lookup(el,'weak',useWeak);
    }
  }

  document.addEventListener('DOMContentLoaded',()=>{
    const tabs=[...document.querySelectorAll('[data-stats-tab]')];
    tabs.forEach((button,i)=>{
      button.onclick=()=>statsTab(button.dataset.statsTab);
      button.onkeydown=e=>{
        const rtl=document.documentElement.dir==='rtl';
        const offset={ArrowLeft:rtl?1:-1,ArrowRight:rtl?-1:1}[e.key];
        const target=e.key==='Home'?0:e.key==='End'?tabs.length-1:
          offset?(i+offset+tabs.length)%tabs.length:-1;
        if(target<0)return;
        e.preventDefault();
        tabs[target].focus();
        tabs[target].click();
      };
    });
  });
  A.learn={view,todayStrip,reader,selection,weak,tasks,errors,dialog,flush:()=>chain};
})(window.App);
