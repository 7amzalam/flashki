/* Rolling local snapshots in a database separate from the live SQLite store.
   Index and payload changes share one transaction, including retention. */
(function(A){
  'use strict';
  const t=(ar,en)=>A.state.lang==='ar'?ar:en;
  const labels=()=>({daily:App.t('vaultdaily'),weekly:App.t('vaultweekly'),manual:App.t('vaultmanual'),restore:App.t('vaultbeforeRestore'),import:App.t('vaultbeforeImport'),update:App.t('vaultbeforeUpdate')});
  let db,chain=Promise.resolve(),failure='',started=false;
  async function connect(){
    if(db)return db;
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('flashki-vault-1',1);
      req.onupgradeneeded=()=>{req.result.createObjectStore('index');req.result.createObjectStore('data');};
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{db=req.result;db.onversionchange=()=>{db.close();db=null;};resolve(db);};
    });
  }
  async function read(id){
    if(!A.disk?.active())return readIDB(id);
    const rows=await A.disk.index();
    if(!id)return rows.concat(await readIDB()).sort((a,b)=>b.ts-a.ts);
    const row=rows.find(r=>r.id===id);
    return row?JSON.parse(new TextDecoder().decode(await A.disk.read(row.disk))):readIDB(id);
  }
  async function readIDB(id){
    const c=await connect();
    return new Promise((resolve,reject)=>{
      const tx=c.transaction(['index','data']);
      const req=id?tx.objectStore('index').get(id):tx.objectStore('index').getAll();
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        if(!id)return resolve(req.result.sort((a,b)=>b.ts-a.ts));
        const get=tx.objectStore('data').get(req.result?.payloadId||id);
        get.onerror=()=>reject(get.error);get.onsuccess=()=>resolve(get.result);
      };
    });
  }
  const limits={daily:7,weekly:4,manual:3,restore:2,import:2,update:1};
  async function save(rows,data){
    if(!A.disk?.active()){
      try{return await saveIDB(rows,data);}
      catch(error){if(!A.disk)throw error;A.disk.recover(error);}
    }
    return A.disk.backup(rows,data,limits);
  }
  async function saveIDB(rows,data){
    const c=await connect();
    return new Promise((resolve,reject)=>{
      const tx=c.transaction(['data','index'],'readwrite'),meta=tx.objectStore('index'),payload=tx.objectStore('data');
      let failure;tx.onerror=e=>{failure ||= e.target.error;};
      tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('Snapshot failed'));
      try{
        const payloadId=rows[0].id;
        payload.put(data,payloadId);
        for(const row of rows)meta.put({...row,payloadId},row.id);
      }
      catch(e){failure=e;tx.abort();return;}
      const req=meta.getAll();
      req.onsuccess=()=>{
        const counts={},keep=new Set(),obsolete=new Set();
        for(const row of req.result.sort((a,b)=>b.ts-a.ts)){
          counts[row.kind]=(counts[row.kind]||0)+1;
          if(counts[row.kind]>limits[row.kind]){meta.delete(row.id);obsolete.add(row.payloadId||row.id);}
          else keep.add(row.payloadId||row.id);
        }
        for(const key of obsolete)if(!keep.has(key))payload.delete(key);
      };
    });
  }
  function period(now){
    const mon=new Date(now);mon.setHours(0,0,0,0);mon.setDate(mon.getDate()-(mon.getDay()+6)%7);
    return [A.util.todayKey(now),A.util.todayKey(+mon)];
  }
  function verify(json){
    return A.store.previewImport(json).then(rep=>{
      if(!rep.ok||rep.rejected.reasons.length||rep.media.missingImages||rep.warnings.length)throw Error(rep.error||rep.rejected.reasons[0]||rep.warnings[0]||App.t('vaultmissingImage'));
    });
  }
  async function snapshot(kind,options){
    const now=Date.now(),[day,week]=period(now);
    const old=await read(),ids=[];
    if(kind==='auto'){
      if(localStorage.getItem('flashki.autoBackup')==='off')return;
      if(!old.some(x=>x.id==='d'+day))ids.push(['d'+day,'daily']);
      if(!old.some(x=>x.id==='w'+week))ids.push(['w'+week,'weekly']);
      if(!ids.length)return;
    }else ids.push([kind+'-'+now,kind]);
    await A.learn.flush();await A.reading.flush();
    const data=await A.store.exportWithAudio(await A.store.exportData());
    if(!data.cards.length&&!data.stories.length&&!data.decks.length&&!data.reviews.length){
      if(kind==='manual')throw Error(App.t('vaultnoDataYet'));
      return;
    }
    if(A.deckMedia?.compact)await A.deckMedia.scoped(()=>A.deckMedia.compact(data,options));
    await verify(data);
    const rows=ids.map(([id,k])=>({id,ts:now,kind:k,cards:data.cards.length,stories:data.stories.length,reviews:data.reviews.length}));
    await save(rows,data);failure='';
  }
  function before(kind,options){
    chain=chain.catch(()=>{}).then(()=>snapshot(kind,options)).catch(e=>{
      failure=App.t('vaultlocalBackupFailed')+e.message;
      throw Object.assign(Error(failure),{name:e.name});
    });
    return chain;
  }
  function boot(){
    if(started)return;started=true;
    const run=()=>{if(document.hidden||localStorage.getItem('flashki.autoBackup')==='off')return;
      before('auto').catch(e=>A.util.toast(e.message,'error')).finally(()=>{if(A.state.lastView==='settings')render();});};
    setTimeout(run,45000);setInterval(run,30*60*1000);
    document.addEventListener('visibilitychange',run);
  }
  async function reloaded(){
    await A.db.flush();
    for(const k of ['flashki_last_story','flashki_recent_stories','flashki.theme','flashki.fontar','flashki.fontlatin'])localStorage.removeItem(k);
    location.reload();
  }
  async function restore(id){
    const data=await read(id);await verify(data);
    await before('restore');
    await A.store.importData(data);await reloaded();
  }
  async function render(){
    const el=document.getElementById('lrVault');
    if(!el)return;
    const enabled=localStorage.getItem('flashki.autoBackup')!=='off';
    el.innerHTML='<label><input type="checkbox" '+(enabled?'checked':'')+'> '+App.t('vaultautomaticLocalBackups')+'</label><button type="button">'+App.t('vaultbackUpNow')+'</button><button type="button">'+App.t('vaultbackupsRestore')+'</button><small role="status"></small>';
    const [create,browse]=el.querySelectorAll('button'),status=el.querySelector('small');
    el.querySelector('input').onchange=async e=>{
      localStorage.setItem('flashki.autoBackup',e.target.checked?'on':'off');
      if(e.target.checked)await before('auto').catch(()=>{});render();
    };
    create.onclick=async()=>{create.disabled=true;await before('manual').catch(()=>{});render();};
    browse.onclick=manager;
    try{
      const latest=(await read())[0];
      status.textContent=failure||(latest?App.t('vaultlatest')+new Date(latest.ts).toLocaleString(A.state.lang):App.t('vaultnoSavedBackupsYet'));
    }catch(e){status.textContent=App.t('vaultlocalStorageUnavailableExport');}
  }
  async function manager(){
    const {box}=A.learn.dialog(App.t('vaultbackupsRestore2'));
    box.innerHTML='<p>'+App.t('vaultkeepsDailyWeeklyManual')+'</p><div class="lr-list"></div><p role="status"></p>';
    const list=box.querySelector('div'),status=box.lastChild;
    try{
      const rows=await read();
      if(!rows.length)status.textContent=App.t('vaultnoBackups');
      for(const row of rows){
        const node=document.createElement('div');list.append(node);
        node.innerHTML='<strong>'+labels()[row.kind]+' · '+new Date(row.ts).toLocaleString(A.state.lang)+'</strong><small>'+row.cards+App.t('vaultcards')+row.stories+App.t('vaultstories')+row.reviews+App.t('vaultreviews')+'</small><div class="lr-tools"><button>'+App.t('vaultdownload')+'</button><button>'+App.t('vaultrestore')+'</button></div>';
        const [get,apply]=node.querySelectorAll('button');
        get.onclick=async()=>{const data=await A.deckMedia.portable(await read(row.id));if(data)A.util.downloadFile('flashki-'+row.id+'.json',JSON.stringify(data),'application/json');};
        apply.onclick=async()=>{
          if(!confirm(App.t('vaultreplaceCardsStoriesProgress')))return;
          list.inert=true;status.textContent=App.t('vaultverifyingRestoring');
          try{await restore(row.id);}catch(e){list.inert=false;status.textContent=e.message;}
        };
      }
    }catch(e){status.textContent=e.message;}
  }
  A.vault={boot,before,read,render,reloaded,manager};
})(window.App);
