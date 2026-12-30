/* Reader interactions share the displayed text, audio index and cached translations. */
(function (A) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = x => A.util.esc(String(x || ''));
  const icon = path => '<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
  const sound = icon('M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14');
  const label = (ar,en) => A.state.lang==='ar'?ar:en;
  const clean = s => A.handlers.stripMdTokens(s||'').replace(/\s+/g,' ').trim();
  const key = s => clean(s).toLowerCase().normalize('NFC');
  const inbound = new Map();
  let active, lastStory, jobs = Promise.resolve();
  function persist(st,patch) {
    Object.assign(st,patch);st.meta=Object.assign({},st.meta,patch);
    if(A.state.lastStory===st) {
      try { localStorage.setItem('flashki_last_story',JSON.stringify(st)); } catch(_) {}
    }
    const recent=(A.state.recentStories||[]).find(x=>x.id===st.id);
    if(recent && st.id) {
      Object.assign(recent,patch,{meta:Object.assign({},recent.meta,patch)});
      try{localStorage.setItem('flashki_recent_stories',JSON.stringify(A.state.recentStories));}catch(_){}
    }
    if(!st.id)return Promise.resolve(false);
    jobs=jobs.then(()=>A.store.saveStoryMeta(st.id,patch)).then(()=>true).catch(()=>{
      A.util.toast(App.t('readcouldNotSaveStory'),'error');return false;
    });
    return jobs;
  }
  function stop(){
    A.handlers.stopSequential();
    A.handlers.stopStoryAudio();
  }
  function leave(){
    if(lastStory) stop();
    if($('storiesViewText'))$('storiesViewText')._restored=null;
    lastStory=null;
    for(const id of ['readerPanel','readerCommentsPanel','recentStoriesMenu']) if($(id)) $(id).style.display='none';
    if(active) active.close();
  }
  const bundled=st=>!!(st?.bundled || st?.meta?.bundled);
  const tokens=/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu;
  function gaps(st){
    const words=new Set(),ids=[];
    (st.sentences||[]).forEach((q,i)=>{
      if(!q.native)ids.push(i+1);
      let position=0;
      for(const token of q.target.match(tokens)||[]){
        const k=key(token);position++;
        if(!q.overrides?.[k+'@'+position]?.trim?.()&&!q.overrides?.[k]?.trim?.() && !st.wordTranslations?.[k]?.trim?.()) words.add(k);
      }
    });
    return {words:[...words],ids};
  }
  function showGaps(st){
    if(A.storyWork)return A.storyWork.status(st);
    const note=$('rxGaps');
    if(!note)return;
    const {words,ids}=gaps(st);
    note.hidden=!bundled(st)||(!words.length&&!ids.length);
    note.textContent=App.tf('readmissingTranslations', { p1: words.length, p2: ids.length });
    note.onclick=()=>repair(st);
  }
  async function repair(st){
    if(A.storyWork)return A.storyWork.process(st);
    const {words,ids}=gaps(st);
    if(!words.length&&!ids.length){A.util.toast(App.t('readallTranslationsSaved'),'info');return;}
    const btn=$('translateMissingBtn'),note=$('rxGaps'),text=st.story;
    if(btn.disabled)return;
    if(!A.state.settings.apiKey){A.util.toast(A.t('aiNoKey'),'error');return;}
    btn.disabled=note.disabled=true;
    try{
      const patch=await A.ai.repairBundle(st,ids,words);
      if(st!==A.state.lastStory||st.story!==text)return;
      persist(st,patch);
      if(lastStory===st)A.render.renderStoriesView();
      const left=gaps(st);
      if(left.words.length||left.ids.length)A.util.toast(App.t('readsomeTranslationsAreStill'),'warn');
    }catch(_){A.util.toast(App.t('readcouldNotCompleteTranslations'),'error');}
    finally{btn.disabled=note.disabled=false;}
  }
  // Prefer verbatim provider boundaries for abbreviations, quotes and numbers.
  function segmented(full,pairs,cursor){
    const matched=[];
    let pos=0;
    while(pos<full.length){
      while(pos<full.length && /\s/.test(full[pos]))pos++;
      if(pos===full.length)break;
      const t=clean(pairs[cursor+matched.length]?.target);
      if(!t || !full.startsWith(t,pos))return A.render.splitIntoSentences(full);
      matched.push(t);pos+=t.length;
    }
    return matched;
  }
  function mount(root,st) {
    if(lastStory && lastStory !== st) stop();
    lastStory=st;
    const mode=A.handlers.transMode();
    A.storyWork?.hydrate(st);
    const pairs=A.render.pairStorySentences(st);
    const byText=new Map();
    for(let i=0;i<pairs.length;i++){
      const target=clean(pairs[i].target);
      if(!byText.has(target))byText.set(target,{ids:[],i:0});
      byText.get(target).ids.push(i);
    }
    const blocks=[...root.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6')];
    const nativeDir=/^(ar|ur|fa|he)/.test(st.meta?.nativeLang||A.state.profile.nativeLang)?'rtl':'ltr';
    const list=[];
    const german=(st.meta?.targetLang||st.targetLang||A.state.profile.targetLang)==='de';
    let cursor=0;
    for(const block of blocks){
      const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
      const nodes=[];
      let full='',node;
      while((node=walker.nextNode())){
        if(node.parentElement.closest('li,p,h1,h2,h3,h4,h5,h6')!==block)continue;
        if(node.nodeType===1){if(node.tagName==='BR') full+='\n'; continue;}
        nodes.push({node,start:full.length});full+=node.data;
      }
      let pos=0;
      const parts=segmented(full,pairs,cursor).map(text=>{
        const start=full.indexOf(text,pos);pos=start+text.length;
        const t=clean(text);
        let hit=-1;
        const row=byText.get(t);
        if(row){
          while(row.i<row.ids.length&&row.ids[row.i]<cursor)row.i++;
          hit=row.ids[row.i]??-1;
        }
        const part={start,end:pos,target:text,overrides:pairs[hit]?.overrides,native:hit<0?'':pairs[hit].native||'',id:list.length,block};
        if(german && A.germanColors)part.grammar=A.germanColors.presentation(text);
        if(hit>=0)cursor=hit+1;
        list.push(part);return part;
      });
      block._parts=parts;
      for(const row of nodes){
        const frag=document.createDocumentFragment(),raw=row.node.data;
        let prev=0;
        for(const part of parts){
          const l=Math.max(0,part.start-row.start), r=Math.min(raw.length,part.end-row.start);
          if(r<=l)continue;
          frag.append(raw.slice(prev,l));prev=r;
          const span=document.createElement('span');span.className='story-sentence';span.dataset.si=part.id;
          const text=raw.slice(l,r);
          let offset=0;
          for(const match of text.matchAll(/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)){
            span.append(text.slice(offset,match.index));
            const token=document.createElement('span');token.className='rx-token';
            if(part.grammar)token.innerHTML=A.germanColors.tokenMarkup(match[0],row.start+l+match.index-part.start,part.grammar,true,true);
            else token.textContent=match[0];
            part.position=(part.position||0)+1;
            token.dataset.position=part.position;
            span.append(token);offset=match.index+match[0].length;
          }
          span.append(text.slice(offset));frag.append(span);part.last=span;
        }
        frag.append(raw.slice(prev));row.node.replaceWith(frag);
      }
    }
    // Preserve translations on unchanged sentences, even when Markdown spans split a sentence.
    if(list.length) st.sentences=list.map(x=>({target:x.target,native:x.native,overrides:x.overrides}));
    A.reading.patch=source=>{
      if(source.id!==st.id||source.story!==st.story)return;
      list.forEach((x,i)=>{const q=source.sentences[i];if(q?.target===x.target){x.native=q.native;x.overrides=q.overrides;}});
      root.querySelectorAll('.rx-inline').forEach(el=>el.redraw?.());
      active?.updateGloss?.();
    };
    showGaps(st);
    queueMicrotask(()=>{if(lastStory===st)A.storyWork?.resume(st);});
    A.polish?.reader(st,mode);
    A.learn?.reader(root,st,list);
    root.dataset.mode=mode;
    function reveal(group,anchor,auto){
      if(!anchor || !group.length)return;
      if(anchor._tr && anchor._tr.isConnected){anchor._tr.remove();return;}
      const tr=document.createElement('span');tr.className='rx-inline';tr.dir=nativeDir;
      tr.setAttribute('role','status');
      anchor._tr=tr;
      if(anchor===group[0].block)anchor.append(tr);else anchor.after(tr);
      const draw=()=>{
        tr.textContent=group.map(x=>x.native).filter(Boolean).join(' ');
        if(bundled(st)&&group.some(x=>!x.native))tr.append(' '+pendingLabel(st));
      };
      tr.redraw=draw;
      const missing=group.filter(x=>!x.native);
      if(!missing.length){draw();return;}
      if(!auto&&bundled(st))A.storyWork?.prioritize(st,missing[0].id);
      if(bundled(st)||auto || !A.state.settings.apiKey){
        draw();if(!bundled(st))tr.append(' '+App.t('readtranslationUnavailableUseTranslate'));return;
      }
      tr.textContent=App.t('readtranslating');
      const rev=st.story, sig=JSON.stringify([st.id,rev,missing.map(x=>x.id)]);
      if(!inbound.has(sig)) inbound.set(sig,A.ai.translateSentencesOnly(missing.map(x=>x.target)).finally(()=>inbound.delete(sig)));
      inbound.get(sig).then(arr=>{
        if(st.story!==rev || A.state.lastStory!==st)return;
        missing.forEach((x,i)=>{if(arr[i] && st.sentences[x.id]?.target===x.target) x.native=st.sentences[x.id].native=arr[i];});
        persist(st,{sentences:st.sentences});draw();
        if(missing.some(x=>!x.native)) tr.append(' '+App.t('readincompleteRetry'));
      }).catch(()=>{tr.textContent=App.t('readtranslationFailedRetry');});
    }
    if(mode==='below') list.forEach(x=>reveal([x],x.last,true));
    root.onclick=e=>{
      e.stopPropagation();
      for(const id of ['readerPanel','readerCommentsPanel','recentStoriesMenu']) $(id).style.display='none';
      if(e.target.closest('.rx-inline'))return;
      const span=e.target.closest('.story-sentence'),part=span && list[+span.dataset.si];
      if(!part)return;
      const sel=window.getSelection();
      if(sel && !sel.isCollapsed && root.contains(sel.anchorNode)){
        if(sel.toString().trim() && root.contains(sel.focusNode)){
          const phrase=sel.toString().trim();
          if(/\s/.test(phrase) && A.learn){A.learn.selection(root,st,list);}
          else if(/\s/.test(phrase) && A.handlers.openPhrasePopover){
            span.dataset.phrase=phrase;
            A.handlers.openPhrasePopover(span);
          }else if(mode==='word')word(st,phrase,part);
        }
        return;
      }
      const token=e.target.closest('.rx-token');
      if(e.altKey&&token)word(st,token.textContent,part,token.dataset.position);
      else if(mode==='click')reveal([part],part.last);
      else if(mode==='paragraph')reveal(part.block._parts,part.block);
      else if(e.target.closest('.rx-token')) word(st,e.target.closest('.rx-token').textContent,part,e.target.closest('.rx-token').dataset.position);
    };
  }
  function storyVerb(st,raw,sentence,position,analysis){
    if(!st||(st.meta?.targetLang||st.targetLang||A.state.profile.targetLang)!=='de')return;
    return A.germanColors.readerVerb(raw,sentence,position,analysis);
  }

  function suggestions(st){
    const found=new Map();
    const german=(st.meta?.targetLang||A.state.profile.targetLang)==='de';
    const arabic=(st.meta?.nativeLang||A.state.profile.nativeLang)==='ar';
    const stopWords=new Set('der die das den dem des ein eine einer einen einem eines ich mich mir du dich dir sie wir uns er ihr sich und oder aber auch ist sind hat war auf mit von für aus bei zum zur nach als noch wie nicht nur dass'.split(' '));
    for(const pair of A.render.pairStorySentences(st)){
      const sentence=pair.target||'';
      const grammar=german?A.germanColors.presentation(sentence):null;
      let position=0;
      const tokens=[...sentence.matchAll(/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)];
      if(grammar)grammar.readerTokens=tokens;
      for(const token of tokens){
        position++;
        const raw=token[0], k=key(raw);
        if(k.length<3||/\d/u.test(raw)||(german&&stopWords.has(k)))continue;
        const verb=grammar&&storyVerb(st,raw,sentence,position,grammar);
        const word=verb?.front||raw;
        const candidate=pair.overrides?.[k+'@'+position]||pair.overrides?.[k]||st.wordTranslations?.[k]||
          st.wordTranslations?.[raw]||(arabic&&verb?.gloss)||'';
        const meaning=typeof candidate==='string'?candidate.trim():'';
        const id=key(word);
        if(!found.has(id)||(!found.get(id).meaning&&meaning)){
          found.set(id,{word,meaning,example:sentence,native:pair.native||''});
        }
      }
    }
    return [...found.values()].sort((a,b)=>Number(!!b.meaning)-Number(!!a.meaning));
  }

  function renderVocabulary(st){
    const section=$('storiesVocabSection'), grid=$('storiesViewVocab');
    const manual=st.meta?.workSource==='manual'||st.source==='manual'||!st.vocabulary?.length;
    // A background translation may re-render this same story while a learner is editing.
    if(grid.story===st && grid.storyText===st.story && grid.dirty)return;
    grid.story=st;
    grid.storyText=st.story;
    grid.dirty=false;
    grid.oninput=()=>{grid.dirty=true;};
    const suggest=$('storySuggest');
    section.style.display='block';
    suggest.hidden=!manual;
    const show=(items,editable)=>{
      grid.replaceChildren();
      for(const item of items){
        if(!item?.word)continue;
        const row=document.createElement('div');
        row.className='story-vocab-card';
        const check=document.createElement('input');
        check.type='checkbox';
        check.setAttribute('aria-label',item.word);
        check.checked=!!item.meaning;
        check.disabled=!item.meaning;
        const front=document.createElement('strong');
        front.dir='auto';front.textContent=item.word;
        const back=document.createElement(editable?'input':'span');
        back.dir='auto';
        if(editable){
          back.value=item.meaning||'';
          back.placeholder=A.t('readtranslation');
          back.setAttribute('aria-label',item.word+' · '+back.placeholder);
          back.oninput=()=>{check.disabled=!back.value.trim();check.checked=!check.disabled;};
        }else back.textContent=item.meaning||'';
        front.onclick=()=>check.click();
        row.append(check,front,back);
        row.item=item;
        grid.append(row);
      }
    };
    show(st.vocabulary||[],manual);
    suggest.onclick=()=>{
      const rows=suggestions(st);
      if(!rows.length){A.util.toast(A.t('selectVocabulary'),'info');return;}
      show(rows,true);
      suggest.hidden=true;
    };
    A.reading.selectedVocabulary=story=>{
      if(st!==story||!grid.children.length)return null;
      return [...grid.children].filter(row=>row.firstChild.checked).map(row=>({
        ...row.item,meaning:(row.lastChild.value??row.lastChild.textContent).trim()
      })).filter(row=>row.meaning);
    };
  }
  function pendingLabel(st){
    if(A.storyWork?.running?.(st.id))return label('جارٍ ترجمة هذا الجزء…','Translating this part…');
    if(!A.state.settings.apiKey)return App.t('readnoSavedTranslationConfigure');
    if(navigator.onLine===false)return label('بانتظار الاتصال','Waiting for connection');
    return label('استأنف الترجمة من أعلى القصة.','Resume translation above the story.');
  }
  function word(st,raw,part,position){
    stop();
    if(active)active.close();
    const pop=document.createElement('dialog');active=pop;pop.className='rx-dialog';pop.dir=document.documentElement.dir;
    document.body.append(pop);
    pop.onclose=()=>{if(active===pop)active=null;pop.remove();};
    const verb=part.grammar && A.germanColors.readerVerb(raw,part.target,position,part.grammar);
    const vocab=(st.vocabulary||[]).find(v=>key(v.word)===key(raw)||key(v.word).replace(/^(der|die|das) /,'')===key(raw));
    const positionKey=key(raw)+'@'+position;
    const gloss=()=>part.overrides?.[positionKey]||part.overrides?.[key(raw)]||st.wordTranslations?.[key(raw)]||st.wordTranslations?.[raw];
    const cached=gloss();
    const meaning=typeof cached==='string'?cached:'';
    const cacheKey=JSON.stringify(part.overrides?.[positionKey]?[part.target,raw,position]:[part.target,raw]);
    let data=st.wordDetails?.[cacheKey]||{front:vocab?.word||raw,back:meaning||vocab?.meaning||'',grammar:part.overrides?.[key(raw)]?'':vocab?.grammar||'',example:part.target,exampleTranslation:part.native};
    if(verb) data={...data,front:verb.front,back:data.back||((st.meta?.nativeLang||A.state.profile.nativeLang)==='ar'?verb.gloss:'')||''};
    const bookmark=icon('M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z');
    const btn=(act,title,pic)=>'<button type="button" class="fk-icon" data-rx="'+act+'" title="'+title+'" aria-label="'+title+'">'+pic+'</button>';
    let saving=false;
    function show(){
      const article=/^(der|die|das)\s+(.+)$/i.exec(data.front);
      pop.innerHTML='<header dir="ltr"><strong dir="auto">'+(article?'<b>'+esc(article[1])+'</b> '+esc(article[2]):esc(data.front))+'</strong>'+
        btn('speak',App.t('readlisten'),sound)+btn('save',App.t('readsaveCard'),bookmark)+btn('close',App.t('readclose'),icon('M6 6l12 12M18 6 6 18'))+'</header>'+
        '<small dir="auto">'+esc(data.cefr||A.state.profile.cefrLevel)+'</small>'+
        '<div class="rx-meaning"><small>'+App.t('readtranslation')+'</small><div dir="auto">'+esc(data.back)+'</div></div>'+
        (data.grammar?'<section><b>'+App.t('readgrammar')+'</b><p dir="auto">'+esc(data.grammar)+'</p></section>':'')+
        '<small>'+App.t('readfromStory')+'</small><div class="rx-example" dir="auto"><span>'+esc(part.target)+'</span>'+btn('example',App.t('readplaySentence'),sound)+'</div>'+
        '<div dir="auto">'+esc(part.native || data.exampleTranslation)+'</div>'+
        '<div class="rx-status" role="status"></div><footer>'+['again','hard','good','easy'].map((k,i)=>'<button data-rx="'+k+'">'+App.t(['readRatingAgain','readRatingHard','readRatingGood','readRatingEasy'][i])+'</button>').join('')+'</footer>';
      status(App.t('readbookmarkChooseInitialDifficulty'));
      if(data.back && !data.grammar && A.state.settings.apiKey)pop.querySelector('.rx-status').insertAdjacentHTML('beforeend',' <button data-rx="retry">'+App.t('readgrammarHelp')+'</button>');
      pop.querySelectorAll('footer button,[data-rx=save]').forEach(btn=>btn.disabled=!data.back||saving);
    }
    function status(text){pop.querySelector('.rx-status').textContent=text;}
    async function lookup(){
      if(!A.state.settings.apiKey){
        status(App.t('readnoSavedTranslationConfigure'));return;
      }
      const text=st.story;
      status(App.t('readlookingUp'));
      try{
        const sig=JSON.stringify(['word',st.id,cacheKey]);
        if(!inbound.has(sig)) inbound.set(sig,A.ai.createCardFromWord(raw,part.target).finally(()=>inbound.delete(sig)));
        const result=await inbound.get(sig);
        if(!result.back || st.story!==text || st!==A.state.lastStory)throw Error();
        data={...result,front:verb?.front||result.front,back:data.back||result.back};
        st.wordDetails=st.wordDetails||{};st.wordDetails[cacheKey]=data;
        st.wordTranslations=st.wordTranslations||{};
        var rawKey=key(raw);
        if(data.back && !st.wordTranslations[rawKey])st.wordTranslations[rawKey]=data.back;
        persist(st,{wordDetails:st.wordDetails,wordTranslations:st.wordTranslations});if(pop.open)show();
      }catch(_){
        if(!pop.open)return;
        status(App.t('readtranslationFailed'));
        pop.querySelector('.rx-status').insertAdjacentHTML('beforeend','<button data-rx="retry">'+App.t('readretry')+'</button>');
      }
    }
    pop.onclick=async e=>{
      e.stopPropagation();
      const action=e.target.closest('button')?.dataset.rx;
      if(action==='close'||(e.target===pop && (e.offsetX<0||e.offsetY<0||e.offsetX>pop.offsetWidth||e.offsetY>pop.offsetHeight))){pop.close();return;}
      if(!action)return;
      if(action==='speak'||action==='example'){
        const term=action==='speak'?data.front:part.target;
        let played=false;
        if(st.id && !st.audioEdited && A.speech)try{
          played=action==='example'?await A.speech.playStorySentence(st.id,{tx:part.target}):
            (data.front===raw && await A.speech.playStoryWord(st.id,raw,{stx:part.target}));
        }catch(_){}
        if(!played && pop.open)A.tts.speak(term,'front');
        return;
      }
      if(action==='retry'){e.target.remove();lookup();return;}
      if(saving||!data.back)return;
      saving=true;
      pop.querySelectorAll('footer button,[data-rx=save]').forEach(btn=>btn.disabled=true);
      try{
        const id=await A.handlers.ensureStoryDeck(st.title || A.t('storyPicksDeck'));
        if(A.state.cards.some(c=>c.deckId===id && key(c.front)===key(data.front)&&key(c.back)===key(data.back))){
          status(App.t('readalreadySaved'));return;
        }
        const now=Date.now(),card={id:A.util.uid(),deckId:id,front:data.front,back:data.back,lang:st.meta?.targetLang||A.state.profile.targetLang,source:'story',tags:['story',String(st.id||'')],example:part.target,exampleTranslation:part.native||data.exampleTranslation,cefr:data.cefr||A.state.profile.cefrLevel,createdAt:now,updatedAt:now,srs:A.srs.newState(now)};
        const saved=await A.store.saveCard(card)||card;
        A.state.cards.push(saved);
        if(action!=='save'){
          try{
            const next={...saved,srs:A.engine.apply(saved,action,now)};
            const review=await A.store.rateCard(next,{cardId:saved.id,deckId:id,rating:action,ts:now,durationMs:0,ratingUid:A.util.uid()});
            A.state.reviews.push(review);Object.assign(saved,next,{lastReviewAt:now});
          }catch(_){status(App.t('readsavedWithoutRating'));return;}
        }
        status(App.t('readsavedStoryCards'));
        A.render.renderDecks();
      }catch(_){saving=false;show();status(App.t('readcouldNotSave'));}
    };
    show();pop.showModal();
    if(!data.back){
      if(!A.state.settings.apiKey){
        const field=document.createElement('input');
        field.placeholder=A.t('readtranslation');
        field.setAttribute('aria-label',field.placeholder);
        field.dir='auto';
        field.oninput=()=>{
          data={...data,back:field.value.trim()};
          pop.querySelectorAll('footer button,[data-rx=save]').forEach(btn=>btn.disabled=!data.back||saving);
        };
        pop.querySelector('.rx-meaning').append(field);
        return;
      }
      if(!bundled(st)){lookup();return;}
      status(pendingLabel(st));
      pop.updateGloss=()=>{
        const value=gloss();
        if(value&&pop.open){data.back=value;show();}else if(pop.open&&!data.back)status(pendingLabel(st));
      };
      A.storyWork?.prioritize(st,part.id);
    }
  }
  A.reading={storyVerb,renderVocabulary,flush:()=>jobs,mount,leave,persist,repair,bundled,gaps,current:()=>lastStory};
})(window.App);
