/* Persist the text first. Only gaps and changed sentences may enter a subsequent request. */
(function(A){
  'use strict';
  const $=id=>document.getElementById(id);
  const t=(ar,en)=>A.state.lang==='ar'?ar:en;
  const key=x=>String(x||'').trim().normalize('NFC').toLowerCase();
  const tokens=text=>(text.match(/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)||[]).map(key);
  const jobs=new Map(),notes=new Map(),drafts={};
  let serial=Promise.resolve(), cooldown=0;
  function fingerprint(text){
    let h=2166136261;
    for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);
    return (h>>>0).toString(36);
  }
  const backgroundSource=st=>['manual','import','edited'].includes(st.meta?.workSource);
  const canSend=()=>!!A.state.settings?.apiKey && navigator.onLine!==false;
  function checkpoint(st,state,extra={}){
    const work={...st.meta.work,...extra,state,version:fingerprint(st.story),
      autoResume:backgroundSource(st)&&['processing','waiting'].includes(state)};
    st.meta.work=work;
    for(const obj of [A.state.lastStory,A.state.recentStories?.find(x=>x.id===st.id)]){
      if(obj?.id===st.id&&obj.story===st.story&&obj.meta)obj.meta.work=work;
    }
    return A.store.saveStoryMeta(st.id,{work}, {expected:st.story,workOnly:true});
  }
  function stop(id){
    const job=jobs.get(id);
    jobs.delete(id);notes.delete(id);
    if(job?.request){
      job.request.aborted=true;
      for(const ctrl of Object.values(job.request.controllers))ctrl.abort();
    }
  }
  function prioritize(st,id){
    const job=jobs.get(st.id);
    if(job)job.priority=id+1;
    else resume(st);
  }
  function follow(st,index){
    const job=jobs.get(st?.id);
    if(job&&Number.isInteger(index)&&index>=0)job.visible=index+1;
  }
  function resume(st){
    if(!st||!canSend()||jobs.has(st.id))return;
    if(backgroundSource(st)&&!['paused','cancelled','failed'].includes(st.meta.work?.state))return process(st,false,true);
  }
  // Recover only interrupted, user-initiated translations. Never sweep the full
  // library into memory or start translating arbitrary untranslated stories.
  let recovering=false,again=false;
  async function recover(){
    if(!canSend()||!A.db?._raw?.all||Date.now()<cooldown)return;
    if(recovering){again=true;return;}
    recovering=true;
    try{
      const ids=await A.db._raw.all(`SELECT id FROM stories WHERE source IN ('manual','edited','import')
        AND (meta LIKE '%"autoResume":true%' OR meta LIKE '%"state":"processing"%' OR meta LIKE '%"state":"failed"%') ORDER BY updated_at DESC`);
      for(const {id} of ids){
        if(!canSend())break;
        if(jobs.has(id))continue;
        const row=await A.store.getStory(id),m=row?.meta,w=m?.work;
        if(!row||jobs.has(id)||!w||w.retryAt>Date.now())continue;
        // A pre-upgrade failure gets one bounded recovery pass, persisted before
        // sending. Do not retry permanent failures, pauses or explicit cancels.
        const legacy=w.state==='failed' && w.recoveryTried!==true &&
          !w.errorKind && !/quota|API|مفتاح|حصة|حصّة|مساحة|storage/i.test(w.reason||'');
        if(!legacy&&!(w.autoResume&&w.state==='waiting')&&w.state!=='processing')continue;
        if(w.version && w.version!==fingerprint(row.content))continue;
        const st={id,title:row.title,createdAt:row.createdAt,source:row.source,story:row.content,meta:m,
          sentences:m.sentences||[],wordTranslations:m.wordTranslations||{},wordDetails:m.wordDetails||{},
          vocabulary:m.vocabulary||[],phrases:m.phrases||{},bundled:true};
        if(!backgroundSource(st))continue;
        if(legacy)st.meta.work={...w,recoveryTried:true};
        await process(st,false,true);
        if(['quota','invalid','forbidden','network','busy','timeout'].includes(st.meta.work?.errorKind))break;
      }
    }catch(_){console.warn('Story queue recovery deferred');}
    finally{recovering=false;if(again){again=false;queueMicrotask(recover);}}
  }
  window.addEventListener('online',recover);
  let activeMode='idea';
  function mode(name){
    const text=$('storiesPromptInput'),manual=name==='manual';
    if(activeMode!==name){drafts[activeMode]=text.value;text.value=drafts[name]||'';}
    activeMode=name;
    $('manualFields').hidden=!manual;
    text.placeholder=manual?App.t('swpasteYourStory'):A.t(name==='paste'?'pastePh':'storiesPromptPh');
    text.dir='auto';text.rows=manual?9:4;
    $('storiesGenBtnLabel').textContent=manual?App.t('swsaveStory'):name==='paste'?App.t('swtranslateText'):A.t('storiesGenBtn');
    $('storiesGenError').style.display='none';
  }
  function prepare(st,text,proof){
    const old=new Map();
    for(const q of st.sentences||[]){
      const k=A.handlers.stripMdTokens(q.target);
      if(!old.has(k))old.set(k,[]);
      old.get(k).push(q);
    }
    const checks=[];
    const lines=A.md?.toPlainText?A.md.toPlainText(text):text;
    const pairs=A.render.splitIntoSentences(lines).map((raw,i)=>{
      const target=A.handlers.stripMdTokens(raw),prev=old.get(target)?.shift();
      if(proof&&!prev)checks.push(i+1);
      return {target,native:prev?.native||'',overrides:prev?.overrides};
    });
    st.story=text;st.translation='';st.sentences=pairs;st.bundled=true;st.audioEdited=false;
    st.meta={...st.meta,proofIds:checks,bundled:true,translation:'',audioEdited:false};
  }
  function sourceMeta(st){
    return {...st.meta,sentences:st.sentences,wordTranslations:st.wordTranslations||{},wordDetails:st.wordDetails||{},
      vocabulary:st.vocabulary||[],phrases:st.phrases||{},bundled:true,translation:'',audioEdited:false};
  }
  function sync(st){
    const current=A.state.lastStory;
    if(current!==st&&current?.id===st.id)Object.assign(current,st);
    const recent=A.state.recentStories||[];
    A.state.recentStories=[{...st,meta:{...st.meta}},...recent.filter(x=>x.id!==st.id)].slice(0,10);
    if(st.meta.work?.state==='processing')return;
    try{
      if(current?.id===st.id)localStorage.setItem('flashki_last_story',JSON.stringify(st));
      localStorage.setItem('flashki_recent_stories',JSON.stringify(A.state.recentStories));
    }catch(_){}
  }
  async function save(st,expected){
    const meta=sourceMeta(st);
    const fields={work:meta.work,sentences:st.sentences,wordTranslations:meta.wordTranslations,wordDetails:meta.wordDetails,
      vocabulary:meta.vocabulary,enriched:!!meta.enriched,proofIds:meta.proofIds||[],needTitle:!!meta.needTitle,bundled:true,
      translation:'',audioEdited:false,original:meta.original||'',workSource:meta.workSource};
    if(meta.questions&&!st._hadQuestions)fields.questions=meta.questions;
    const saved=await A.store.saveStoryMeta(st.id,fields,{expected,title:st.title,content:st.story,source:meta.workSource});
    st.meta=A.store.parseMeta(saved.meta);
    st.wordDetails=st.meta.wordDetails;
    sync(st);
  }
  function current(st){return A.state.lastStory?.id===st.id&&A.state.lastView==='stories'&&$('viewStoriesReader').style.display!=='none';}
  function refresh(st){
    if(!current(st)||$('storiesEditCard').style.display==='block')return;
    const y=$('content').scrollTop;
    A.render.renderStoriesView();$('content').scrollTop=y;
  }
  function status(st){
    hydrate(st);
    const box=$('swStatus'),note=$('rxGaps');
    const gap=A.reading.gaps(st),job=jobs.get(st.id),pending=gap.ids.length+gap.words.length;
    const message=job?.message||notes.get(st.id)||st.meta.work?.reason||(['paused','cancelled'].includes(st.meta.work?.state)?t('متوقف','Paused'):'');
    note.hidden=!!job||!A.reading.bundled(st)||(!pending&&!st.meta?.needTitle);
    note.disabled=!!job;
    note.textContent=App.tf('swcompleteMissing', { p1: gap.words.length, p2: gap.ids.length, p3: st.meta?.needTitle?(A.state.lang==='ar'?' وعنوان':', title'):'' });
    if(!job&&(pending||st.meta?.needTitle)&&!A.state.settings.apiKey){
      note.textContent=App.t('swsavedLocallyConfigureGemini');
      note.onclick=()=>A.switchView('settings');
    }else note.onclick=()=>process(st);
    box.replaceChildren();
    if(job){
      const info=document.createElement('details'),head=document.createElement('summary');
      info.open=!!job.expanded;info.ontoggle=()=>{if(info.isConnected)job.expanded=info.open;};
      head.textContent=message;
      const done=st.sentences.length-gap.ids.length;
      const meter=document.createElement('progress');
      meter.max=Math.max(1,st.sentences.length);meter.value=done;
      meter.setAttribute('aria-label',t('الجمل المترجمة','Translated sentences'));
      const label=document.createElement('span');
      label.textContent=t('الجمل المترجمة ','Translated sentences ')+done+' / '+st.sentences.length+
        t(' · كلمات متبقية ',' · Words left ')+gap.words.length;
      info.append(head,(job.request.model||'Gemini')+' · '+t('يمكنك متابعة القراءة أو الانتقال إلى قسم آخر. يُحفظ كل جزء تلقائيًا.','You can leave this view. Each part is saved automatically.'));
      box.append(info,meter,label);
      for(const [state,title] of [['paused',t('إيقاف مؤقت','Pause')],['cancelled',t('إلغاء','Cancel')]]){
        const button=document.createElement('button');button.textContent=title;
        button.onclick=async()=>{
          if(jobs.get(st.id)!==job)return;
          stop(st.id);
          notes.set(st.id,state==='paused'?t('الترجمة متوقفة مؤقتًا','Translation paused'):t('أُلغيت الترجمة. بقيت الأجزاء المحفوظة.','Stopped. Saved parts are kept.'));
          try{await checkpoint(st,state,{reason:'',errorKind:''});}catch(_){notes.set(st.id,App.t('swcouldNotSaveResults'));}
          if(current(st)){A.reading.patch?.(st);status(st);}
        };
        box.append(button);
      }
    }else if(message){const span=document.createElement('span');span.textContent=message;box.append(span);}
    if(st.meta?.original&&st.meta.original!==st.story){
      const details=document.createElement('details'),summary=document.createElement('summary'),p=document.createElement('p');
      summary.textContent=App.t('sworiginalBeforeProofreading');p.dir='auto';p.textContent=st.meta.original;
      details.append(summary,p);box.append(details);
    }
    box.hidden=!box.childElementCount;
  }
  function audio(st){
    A.speech?.getStoryMap?.(st.id,st.story);
    A.precache?.enqueueStory(st);
  }
  // The reader can reopen older files saved without a vocabulary or sentence map.
  function hydrate(st){
    st.meta=st.meta||{};
    const source=st.meta.workSource||st.meta.source||st.source;
    if(!['import','manual'].includes(source))return;
    st.meta.workSource=source;
    st.meta.targetLang ||= A.state.profile.targetLang;
    st.meta.nativeLang ||= A.state.profile.nativeLang;
    st.wordTranslations ||= st.meta.wordTranslations||{};
    if(!st.sentences?.length||!A.reading.bundled(st)){
      if(!st.sentences?.length)st.sentences=st.meta.sentences||A.render.pairStorySentences(st);
      prepare(st,st.story,false);
    }
    st.bundled=true;st.meta.bundled=true;
  }
  async function importText(text,title,fmt){
    title=String(title||'').trim();const needTitle=!title;title ||= text.slice(0,52).split('\n')[0];
    const profile=A.state.profile||{};
    const st={id:A.util.uid(),title,createdAt:Date.now(),meta:{needTitle,source:'import',workSource:'import',
      nativeLang:profile.nativeLang||'ar',targetLang:profile.targetLang||'de',cefr:profile.cefrLevel||'B1'},
      wordTranslations:{},vocabulary:[]};
    prepare(st,text,false);st.meta=sourceMeta(st);
    if(A.state.settings.apiKey)st.meta.work={state:'waiting',autoResume:true,version:fingerprint(text)};
    await A.store.saveStory({id:st.id,title,fmt,content:text,createdAt:st.createdAt,source:'import',meta:st.meta});
    A.state.lastStory=st;sync(st);
    if(A.state.lastView!=='stories')A.switchView('stories');else A.render.renderStoriesView();
    process(st,true);
  }
  async function manual(text){
    const btn=$('storiesDoGenerateBtn');if(btn.disabled)return;
    const title=$('manualTitle').value.trim(),proof=$('manualProof').checked;
    const st={id:A.util.uid(),title:title||text.slice(0,52).split('\n')[0],createdAt:Date.now(),meta:{
      nativeLang:A.state.profile.nativeLang,targetLang:A.state.profile.targetLang,cefr:$('storiesCefrSelect').value,
      workSource:'manual',needTitle:!title,original:proof?text:''},wordTranslations:{},vocabulary:[]};
    prepare(st,text,proof);st.meta=sourceMeta(st);
    if(A.state.settings.apiKey)st.meta.work={state:"waiting",autoResume:true,version:fingerprint(text)};
    btn.disabled=true;
    try{
      await A.store.saveStory({id:st.id,title:st.title,content:text,createdAt:st.createdAt,source:'manual',meta:st.meta});
      A.state.lastStory=st;sync(st);$('manualTitle').value='';$('storiesPromptInput').value='';drafts.manual='';
      mode('manual');A.render.renderStoriesView();
      process(st,true);
    }catch(e){A.util.toast(App.t('swsaveFailedDraftRetained'),'error');}
    finally{btn.disabled=false;}
  }
  async function edit(st,text,exit){
    const btn=$('storiesEditSaveBtn');if(btn.disabled)return;
    const title=$('editStoryTitle').value.trim();
    const before=st.story,changed=before.trim()!==text;
    if(!changed&&title===st.title){exit();A.render.renderStoriesView();return;}
    btn.disabled=true;
    try{
      stop(st.id);
      await A.reading.flush();
      const next={...st,title:title||text.slice(0,52).split('\n')[0],meta:{...st.meta,work:{state:'waiting',autoResume:!!A.state.settings.apiKey,version:fingerprint(text)},needTitle:!title,workSource:'edited'}};
      if(changed){
        const proof=$('editStoryProof').checked;
        prepare(next,text,proof);
        next.meta.original=proof?text:'';
        A.speech?.getStoryMap?.(st.id,text);
      }
      await save(next,before);
      exit();A.render.renderStoriesView();
      if(changed||!title)process(next,changed);
    }catch(e){A.util.toast(App.t('swcouldNotSaveYour'),'error');}
    finally{btn.disabled=false;}
  }
  // Estimate output size from missing items, not the length of the saved story.
  function plan(st,limit=4600){
    const {ids,words}=A.reading.gaps(st),parts=[],proof=new Set(st.meta?.proofIds||[]);
    let part,weight=0;
    function alloc(cost){
      if(!part||weight+cost>limit||part.count>=210||part.words.length>=200){part={count:0,sentences:[],words:[],context:[]};parts.push(part);weight=0;}
      weight+=cost;return part;
    }
    const missing=new Set(words);
    for(const id of ids){
      const q=st.sentences[id-1],wanted=tokens(q.target).filter(k=>missing.delete(k));
      const size=tokens(q.target).length;
      if(part && (part.words.length+wanted.length>200 || (part.count+size>220&&part.count)))part=null;
      const dst=alloc(q.target.length+wanted.length*14);
      dst.count+=size;
      dst.sentences.push({id,target:q.target,proof:proof.has(id)});dst.words.push(...wanted);
    }
    if(missing.size)for(const q of st.sentences){
      const wanted=tokens(q.target).filter(k=>missing.delete(k));
      if(!wanted.length)continue;
      if(part && part.words.length+wanted.length>200)part=null;
      const dst=alloc(wanted.length*15+Math.min(500,q.target.length));dst.words.push(...wanted);dst.context.push(q.target.slice(0,500));
    }
    if(st.meta?.needTitle){
      const first=parts[0]||alloc(1);first.needTitle=true;
      if(!first.sentences.length)first.context.push(st.story.slice(0,400));
    }
    if(parts.length&&st.meta?.workSource==='manual'&&!st.meta?.enriched){
      parts[0].vocab=true;parts[0].questions=parts.length===1&&ids.length===st.sentences.length;
    }
    const version=fingerprint(st.story);
    parts.forEach((p,i)=>{
      p.requestId=st.id+':'+version+':'+fingerprint(JSON.stringify(p));
      if(i&&p.sentences.length)p.context.push(st.sentences[p.sentences[0].id-2]?.target.slice(-250)||'');
    });
    return parts;
  }
  function apply(st,part,res){
    const wanted=new Set(part.words),remaining=new Set(st.meta.proofIds||[]);
    let offset=0,changed=false;
    const original=st.story,fixes=[];
    const byId=new Map(res.sentences.map(r=>[r.id,r]));
    const targets=new Set(part.sentences.map(q=>q.id));
    st.sentences=st.sentences.map((q,i)=>{
      const id=i+1,pos=original.indexOf(q.target,offset);
      if(pos>=0)offset=pos+q.target.length;
      const row=byId.get(id);
      if(!targets.has(id)||!row||q.native)return q;
      let target=q.target;
      const fix=row.corrected;
      if(remaining.has(id)&&fix&&fix!==target&&pos>=0&&fix.length<=target.length*1.6+10&&fix.length>=target.length*.65&&
        !/[\n<>]/.test(fix)&&String(fix.match(/\d+/g))===String(target.match(/\d+/g))){
        fixes.push({pos,end:offset,fix});target=fix;
        tokens(fix).forEach(w=>wanted.add(w));
      }
      remaining.delete(id);changed=true;
      return {target,native:row.native,overrides:{...q.overrides,...row.overrides}};
    });
    for(const f of fixes.reverse())st.story=st.story.slice(0,f.pos)+f.fix+st.story.slice(f.end);
    st.meta.proofIds=[...remaining];
    if(res.title&&st.meta.needTitle){st.title=res.title;st.meta.needTitle=false;changed=true;}
    const wt=Object.assign(Object.create(null),st.wordTranslations);
    for(const k of wanted)if(!wt[k]&&res.wordTranslations[k]){wt[k]=res.wordTranslations[k];changed=true;}
    st.wordTranslations=wt;
    if(part.vocab&&res.vocabulary.length&&!st.vocabulary?.length){st.vocabulary=res.vocabulary;changed=true;}
    if(part.questions&&!st.meta.questions&&res.questions.length){
      st.questions=A.ai.validateStoryQuestions(res.questions,st.story);
      if(st.questions.length){A.handlers.attachGeneratedQuestions(st,true);changed=true;}
    }
    if(changed)st.meta.enriched=true;
    return changed;
  }
  async function process(st,speak=false,recovered=false){
    hydrate(st);
    if(jobs.has(st.id))return jobs.get(st.id).promise;
    if(!plan(st).length){
      if(['waiting','processing'].includes(st.meta.work?.state)){
        notes.delete(st.id);
        try{await checkpoint(st,'complete',{reason:'',errorKind:''});}catch(_){notes.set(st.id,App.t('swcouldNotSaveResults'));}
      }
      if(speak)audio(st);if(current(st))status(st);return;
    }
    const until=Math.max(cooldown,st.meta.work?.retryAt||0);
    if(Date.now()<until){notes.set(st.id,t('الحصة محدودة. أعد المحاولة بعد ','Try again after ')+new Date(until).toLocaleTimeString());if(current(st))status(st);return;}
    if(!A.state.settings.apiKey||navigator.onLine===false){
      if(A.state.settings.apiKey){
        const reason=t('حُفظ النص. ستُستأنف الترجمة عند عودة الإنترنت.','Saved. Translation resumes when online.');
        notes.set(st.id,reason);
        try{await checkpoint(st,'waiting',{reason});}catch(_){notes.set(st.id,App.t('swcouldNotSaveResults'));}
      }else notes.set(st.id,App.t('swsavedLocallyConfigureGemini2'));
      if(current(st))status(st);if(speak)audio(st);return;
    }
    const initialText=st.story,job={request:{controllers:{},nativeIds:[],aborted:false,rejected:new Set()}};let limit=4600;jobs.set(st.id,job);notes.delete(st.id);
    const active=()=>jobs.get(st.id)===job;
    function progress(s){job.message=s;if(current(st))status(st);}
    job.request.onModel=()=>{if(active()&&current(st))status(st);};
    job.promise=(async()=>{
      let reason='',errorKind='',updated=false;
      try{
        for(let round=0;round<3&&active();round++){
          const parts=plan(st,limit);
          if(!parts.length)break;
          if(round){
            progress(App.t('swretryingMissingItemsOnly'));
            await new Promise(r=>setTimeout(r,round===1?1500:4000));
          }
          const total=parts.length;
          for(let i=0;parts.length;i++){
            let index=parts.findIndex(p=>p.sentences.some(q=>q.id===job.priority));
            if(index<0 && job.visible && current(st)){
              // The visible batch and one following batch, then return to earlier gaps.
              index=parts.findIndex(p=>p.sentences.some(q=>q.id===job.visible));
              if(index<0&&job.lookedAhead!==job.visible){
                index=parts.findIndex(p=>p.sentences.some(q=>q.id>job.visible));
                job.lookedAhead=job.visible;
              }
            }
            const part=parts.splice(Math.max(0,index),1)[0];job.priority=null;
            if(!active())return;
            progress(t('ترجمة في الخلفية · الجزء ','Translating in background · Part ')+(i+1)+' / '+total);
            const offline=()=>{reason=t('حُفظ التقدم. ستُستأنف الترجمة عند عودة الإنترنت.','Progress saved. Waiting for connection.');errorKind='offline';};
            if(!canSend()){if(navigator.onLine===false)offline();else reason=App.t('swcheckApiKeyModel');return;}
            const streak=st.meta.work?.part===part.requestId?(st.meta.work?.streak||0):0;
            if(recovered&&streak>=3){reason=App.t('swprogressSavedRetryRemaining');errorKind='retryLimit';return;}
            await checkpoint(st,'processing',{reason:'',errorKind:'',retryAt:0,part:part.requestId,streak:streak+1,attempts:(st.meta.work?.attempts||0)+1,ids:part.sentences.map(q=>q.id)});
            let result;
            try{
              const request=serial.then(async()=>{
                if(!active()||!canSend())return null;
                if(Date.now()<cooldown)throw Object.assign(Error('quota'),{aiKind:'quota',retryMs:cooldown-Date.now()});
                try{return await A.ai.storyDelta(st,part,job.request);}
                catch(err){
                  if(err?.aiKind==='quota')cooldown=Date.now()+(err.retryMs||60000);
                  throw err;
                }
              });
              serial=request.catch(()=>{});
              result=await request;
              if(!result){if(navigator.onLine===false)offline();else reason=App.t('swcheckApiKeyModel');return;}
            }catch(e){
              if(!active())return;
              if(navigator.onLine===false){offline();return;}
              const kind=e?.aiKind;
              errorKind=kind||'response';
              if(kind==='quota'&&e.retryMs)st.meta.work.retryAt=Date.now()+e.retryMs;
              if(['model','badrequest','busy'].includes(kind)&&job.request.model){
                job.request.rejected.add(job.request.model);
                if(kind!=='busy'&&A.state.settings.storyTranslationModel!=='general')break;
              }
              if(['invalid','forbidden','quota','badrequest','cancelled','model','geo'].includes(kind)){
                reason=kind==='quota'?App.t('swquotaExhaustedTryLater'):App.t('swcheckApiKeyModel');
                return;
              }
              if(e instanceof SyntaxError||kind==='truncated'||kind==='timeout')limit=Math.max(900,limit/2);
              // Stop at the missing part, then retry with a bounded delay instead
              // of sending every remaining part through a broken connection.
              break;
            }
            if(!active())return;
            if(!part.sentences.every(q=>st.sentences[q.id-1]?.target===q.target)){reason=App.t('swprogressSavedRetryRemaining');return;}
            const prev=st.story;
            const next={...st,meta:{...st.meta},_hadQuestions:!!st.meta?.questions};
            if(apply(next,part,result)){
              if(next.story!==prev)next.meta.work={...next.meta.work,version:fingerprint(next.story)};
              await save(next,prev);
              if(!active())return;
              Object.assign(st,next);updated=true;
              if(current(st)&&$('pageTitle'))$('pageTitle').textContent=st.title;
              if(current(st)){A.reading.patch?.(st);status(st);}
            }
          }
        }
        if(!A.state.settings.apiKey)notes.delete(st.id);
        if(plan(st).length)reason=App.t('swprogressSavedRetryRemaining');
        else errorKind='';
      }catch(e){errorKind='storage';reason=App.t('swcouldNotSaveResults');}
      finally{
        if(active()){
          await checkpoint(st,reason?(errorKind==='offline'?'waiting':'failed'):'complete',{reason,errorKind,recoveryTried:true}).catch(()=>{reason='Storage error';});
          if(!active())return;
          jobs.delete(st.id);if(updated)sync(st);if(reason)notes.set(st.id,reason);
          if(updated&&initialText!==st.story)refresh(st);
          if(current(st)){A.reading.patch?.(st);status(st);}
          if(speak||initialText!==st.story)audio(st);
          if(errorKind==='offline'&&canSend())queueMicrotask(recover);
        }
      }
    })();
    return job.promise;
  }
  async function generate(text){
    try{return await A.ai.generateStory(text);}
    catch(e){
      if(!['network','busy','timeout'].includes(e?.aiKind))throw e;
      await new Promise(resolve=>setTimeout(resolve,1800));
      return A.ai.generateStory(text);
    }
  }
  A.storyWork={recover,stop,follow,running:id=>jobs.has(id),plan,resume,prioritize,hydrate,importText,mode,manual,edit,status,process,generate,generated:st=>{if(A.reading.bundled(st))process(st);}};
})(window.App);
