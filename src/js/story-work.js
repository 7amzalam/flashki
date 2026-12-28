/* Persist the text first. Only gaps and changed sentences may enter a subsequent request. */
(function(A){
  'use strict';
  const $=id=>document.getElementById(id);
  const t=(ar,en)=>A.state.lang==='ar'?ar:en;
  const key=x=>String(x||'').trim().normalize('NFC').toLowerCase();
  const tokens=text=>(text.match(/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)||[]).map(key);
  const jobs=new Map(),notes=new Map(),drafts={};
  let serial=Promise.resolve();
  function fingerprint(text){
    let h=2166136261;
    for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);
    return (h>>>0).toString(36);
  }
  function checkpoint(st,state,extra={}){
    const work={...st.meta.work,...extra,state,version:st.meta.work?.version||fingerprint(st.story)};
    st.meta.work=work;
    const recent=A.state.recentStories?.find(x=>x.id===st.id);
    if(recent?.meta)recent.meta.work=work;
    return A.store.saveStoryMeta(st.id,{work});
  }
  function prioritize(st,id){
    const job=jobs.get(st.id);
    if(job)job.priority=id+1;
    else if(['manual','import','edited'].includes(st.meta?.workSource)&&!['paused','cancelled','failed'].includes(st.meta.work?.state))process(st);
  }
  function resume(st){
    if(!st||!A.state.settings.apiKey||navigator.onLine===false||jobs.has(st.id))return;
    if(['manual','import','edited'].includes(st.meta?.workSource)&&!['paused','cancelled','failed'].includes(st.meta.work?.state))process(st);
  }
  window.addEventListener('online',()=>resume(A.state.lastStory));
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
    const lines=st.meta?.workSource==='import'?A.md.toPlainText(text):text;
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
    if(!job&&pending&&!A.state.settings.apiKey){
      note.textContent=App.t('swsavedLocallyConfigureGemini');
      note.onclick=()=>A.switchView('settings');
    }else note.onclick=()=>process(st);
    box.replaceChildren();
    if(job){
      const info=document.createElement('details'),head=document.createElement('summary');
      head.textContent=message;
      info.append(head,(navigator.onLine?'Online':'Offline')+' · '+tokens(st.story).length+' '+App.t('swwords')+' · '+gap.ids.length+'/'+st.sentences.length+' '+App.t('swsentences'));
      for(const [state,title] of [['paused',t('إيقاف مؤقت','Pause')],['cancelled',t('إلغاء','Cancel')]]){
        const button=document.createElement('button');button.textContent=title;
        button.onclick=()=>{jobs.delete(st.id);notes.set(st.id,title);checkpoint(st,state).catch(()=>notes.set(st.id,'Storage error'));status(st);};
        info.append(button);
      }
      box.append(info);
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
      jobs.delete(st.id);notes.delete(st.id);
      await A.reading.flush();
      const next={...st,title:title||text.slice(0,52).split('\n')[0],meta:{...st.meta,work:{state:'waiting'},needTitle:!title,workSource:'edited'}};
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
      const dst=alloc(q.target.length+wanted.length*14);
      dst.count+=tokens(q.target).length;
      dst.sentences.push({id,target:q.target,proof:proof.has(id)});dst.words.push(...wanted);
    }
    if(missing.size)for(const q of st.sentences){
      const wanted=tokens(q.target).filter(k=>missing.delete(k));
      if(!wanted.length)continue;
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
      p.requestId=st.id+':'+version+':'+i;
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
  async function process(st,speak=false){
    hydrate(st);
    if(jobs.has(st.id))return jobs.get(st.id).promise;
    if(!plan(st).length){if(speak)audio(st);if(current(st))status(st);return;}
    if(Date.now()<(st.meta.work?.retryAt||0)){notes.set(st.id,'Retry-After · '+new Date(st.meta.work.retryAt).toLocaleTimeString());if(current(st))status(st);return;}
    if(!A.state.settings.apiKey||navigator.onLine===false){
      notes.set(st.id,navigator.onLine===false?t('دون اتصال','Offline'):App.t('swsavedLocallyConfigureGemini2'));
      if(current(st))status(st);if(speak)audio(st);return;
    }
    const initialText=st.story,job={};let limit=4600;jobs.set(st.id,job);notes.delete(st.id);
    const active=()=>jobs.get(st.id)===job;
    function progress(s){job.message=s;if(current(st))status(st);}
    job.promise=(async()=>{
      let reason='',updated=false;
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
            const index=parts.findIndex(p=>p.sentences.some(q=>q.id===job.priority));
            const part=parts.splice(Math.max(0,index),1)[0];job.priority=null;
            if(!active())return;
            progress(App.t('swsavedProcessing')+part.sentences.length+App.t('swsentences')+part.words.length+App.t('swwords')+(' · '+i+'/'+total+' · '+Math.floor(100*i/total)+'%'));
            let result;
            try{
              if(navigator.onLine===false){reason='Offline';return;}
              await checkpoint(st,'processing',{part:part.requestId,attempts:(st.meta.work?.attempts||0)+1,ids:part.sentences.map(q=>q.id)});
              const request=serial.then(()=>active()?A.ai.storyDelta(st,part):null);
              serial=request.catch(()=>{});
              result=await request;
            }
            catch(e){
              const kind=e?.aiKind;
              if(kind==='quota'&&e.retryMs)st.meta.work.retryAt=Date.now()+e.retryMs;
              if(e instanceof SyntaxError||kind==='truncated')limit=Math.max(900,limit/2);
              if(['invalid','forbidden','quota','badrequest','cancelled','model'].includes(kind)){
                reason=kind==='quota'?App.t('swquotaExhaustedTryLater'):App.t('swcheckApiKeyModel');
                return;
              }
              if(kind==='busy')break;
              continue;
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
      }catch(e){reason=App.t('swcouldNotSaveResults');}
      finally{
        if(active()){
          await checkpoint(st,reason?(navigator.onLine===false?'waiting':'failed'):'complete',{reason}).catch(()=>{reason='Storage error';});
          if(!active())return;
          jobs.delete(st.id);if(updated)sync(st);if(reason)notes.set(st.id,reason);
          if(updated&&initialText!==st.story)refresh(st);
          if(current(st))status(st);
          if(speak||initialText!==st.story)audio(st);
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
  A.storyWork={plan,resume,prioritize,hydrate,importText,mode,manual,edit,status,process,generate,generated:st=>{if(A.reading.bundled(st))process(st);}};
})(window.App);
