/* Local, immutable binary attachments. SQLite and the automatic local snapshots
   keep small references. Portable exports include each referenced asset once. */
(function(A){
  'use strict';
  let opening;
  const ref=x=>typeof x==='string' && /^fkm:[0-9a-f]{64}$/.test(x);
  function open(){
    if(!opening)opening=new Promise((resolve,reject)=>{
      const req=indexedDB.open('flashki-import-media-v1',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('files');
      req.onerror=()=>{opening=null;reject(req.error);};
      req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=null;};resolve(db);};
    });
    return opening;
  }
  async function access(keys,items,created){
    if(A.disk?.active()){
      const results=await A.disk.media(keys,items,created);
      if(items||results.every(Boolean))return results;
      const old=await accessIDB(keys);
      return results.map((item,i)=>item||old[i]);
    }
    try{return await accessIDB(keys,items,created);}
    catch(err){
      if(!items||!A.disk)throw err;
      A.disk.recover(err);
      return A.disk.media(keys,items,created);
    }
  }
  async function accessIDB(keys,items,created){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('files',items?'readwrite':'readonly'),store=tx.objectStore('files'),out=[];
      const added=[];
      tx.oncomplete=()=>{if(created)created.push(...added);resolve(out);};
      let failure;
      tx.onerror=e=>{failure ||= e.target.error;};
      tx.onabort=()=>reject(failure||tx.error||Error('تعذّر الوصول إلى ملفات الوسائط'));
      keys.forEach((key,i)=>{
        if(items&&created){
          const lookup=store.getKey(key);
          lookup.onsuccess=()=>{
            if(lookup.result===undefined){store.put(items[i],key);added.push(key);}
          };
        }else if(items)store.put(items[i],key);
        else {const r=store.get(key);r.onsuccess=()=>{out[i]=r.result;};}
      });
    });
  }
  async function address(asset){
    const sum=await crypto.subtle.digest('SHA-256',asset.bytes);
    return 'fkm:'+Array.from(new Uint8Array(sum),n=>n.toString(16).padStart(2,'0')).join('');
  }
  const toData=asset=>A.util.blobToDataURL(new Blob([asset.bytes],{type:asset.type}));
  async function load(key){
    const [item]=await access([key]);
    if(!item)throw Error('ملف وسائط غير متاح على هذا الجهاز');
    return toData(item);
  }
  // Exclusive across tabs. Only remove files first inserted by this import.
  // Without Web Locks keep immutable, reusable entries rather than risk shared data.
  async function scoped(work){
    if(!navigator.locks?.request)return work();
    return navigator.locks.request('flashki-deck-media-write',async()=>{
      const created=[];
      try{return await work(created);}
      catch(error){
        if(created.length){
          try{
            const disk=created.filter(k=>k.startsWith('disk/')).map(k=>k.slice(5));
            for(let i=0;i<disk.length;i+=64)await A.disk.remove(disk.slice(i,i+64));
            const db=await open();
            await new Promise((resolve,reject)=>{
              const tx=db.transaction('files','readwrite'),store=tx.objectStore('files');
              tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
              for(const key of created)if(ref(key))store.delete(key);
            });
          }catch(cleanup){console.warn('media cleanup',cleanup);}
        }
        throw error;
      }
    });
  }
  // Old Anki decks duplicated inline images in meanings and card mirrors.
  // Work on a private backup object. Live replacements are part of the same
  // durable transaction as the import, with guarded updates for existing cards.
  async function compact(data,options){
    const assets=new Map(),byId=new Map();
    for(const m of data.meanings){
      const image=m.media?.image;
      if(!(m.ankiGuid||m.ankiNoteId)||!/^data:image\/[a-z0-9.+-]+;base64,/i.test(image||''))continue;
      if(!assets.has(image))assets.set(image,[]);
      assets.get(image).push(m);
    }
    const keys=[...assets.keys()];
    if(!keys.length)return;
    for(let i=0;i<keys.length;i+=24){
      await options?.checkpoint?.();
      const batch=keys.slice(i,i+24);
      const items=batch.map(s=>{
        const bin=atob(s.slice(s.indexOf(',')+1)),bytes=new Uint8Array(bin.length);
        for(let j=0;j<bin.length;j++)bytes[j]=bin.charCodeAt(j);
        return {bytes,type:s.slice(5,s.indexOf(';'))};
      });
      const ids=await Promise.all(items.map(address));
      await access(ids,items,[]);
      batch.forEach((s,j)=>{
        for(const m of assets.get(s)){
          const old=JSON.stringify(m.media);
          m.media={...m.media,image:ids[j]};
          byId.set(m.id,[s,ids[j]]);
          options?.ops?.push({sql:'UPDATE meanings SET media=? WHERE id=? AND media=?',params:[JSON.stringify(m.media),m.id,old]});
        }
      });
    }
    for(const card of data.cards){
      const pair=byId.get(card.meaningId);
      if(!pair||card.imagePath!==pair[0])continue;
      card.imagePath=pair[1];
      options?.ops?.push({sql:'UPDATE cards SET image_path=? WHERE id=? AND image_path=?',params:[pair[1],card.id,pair[0]]});
    }
  }
  async function stage(pkg,rep,progress,created){
    if(!pkg.pending)return;
    const refs=new Map();
    for(const n of rep.notes){
      const m=n.meaning;
      if(!m||m._action==='duplicate')continue;
      for(const [field,k] of Object.entries(m.media||{})){
        if(!pkg.pending.has(k))continue;
        if(!refs.has(k))refs.set(k,[]);
        refs.get(k).push([m.media,field]);
      }
    }
    const keys=Array.from(refs.keys()).sort((a,b)=>pkg.pending.get(a).offset-pkg.pending.get(b).offset);
    let total=0;
    for(let i=0;i<keys.length;){
      const batch=[],start=pkg.pending.get(keys[i]).offset;let size=0;
      do{
        const key=keys[i++]; batch.push(key);size+=pkg.pending.get(key).size;
      }while(i<keys.length && batch.length<64 && size<2097152 && pkg.pending.get(keys[i]).end-start<4194304);
      const end=Math.max(...batch.map(k=>pkg.pending.get(k).end))+131100;
      const region=pkg.zipBytes instanceof Blob?{start,bytes:new Uint8Array(await pkg.zipBytes.slice(start,end).arrayBuffer())}:null;
      const items=await Promise.all(batch.map(k=>pkg.pending.get(k).read(region)));
      for(const x of items){
        total+=x.bytes.byteLength;
        if(total>A.apkg.LIMITS.maxTotalUncompressed||x.bytes.byteLength>A.apkg.LIMITS.maxFile)throw Error('حجم الوسائط بعد الفك كبير جداً');
      }
      const ids=await Promise.all(items.map(address));
      await access(ids,items,created);
      batch.forEach((k,j)=>{for(const [media,field] of refs.get(k))media[field]=ids[j];});
      await progress?.(i,keys.length);
    }
  }
  function references(data){
    const keys=new Set();
    const add=v=>{if(ref(v))keys.add(v);};
    for(const m of data.meanings||[])Object.values(m.media||{}).forEach(add);
    for(const c of data.cards||[])[c.imagePath,c.audioFront,c.audioBack].forEach(add);
    return [...keys];
  }
  async function portable(data){
    const keys=references(data);
    if(!keys.length)return data;
    const files={};
    for(let i=0;i<keys.length;i+=40){
      const group=keys.slice(i,i+40),items=await access(group);
      await Promise.all(items.map(async (asset,j)=>{
        if(!asset)throw Error('تعذر العثور على الوسائط لإكمال النسخة');
        files[group[j]]=await toData(asset);
      }));
    }
    return {...data,deckFiles:files};
  }
  async function restore(data){
    const keys=references(data);
    for(let i=0;i<keys.length;i+=40){
      const group=keys.slice(i,i+40),local=await access(group),put=[],items=[];
      for(const [j,key] of group.entries()){
        if(local[j])continue;
        const s=data.deckFiles?.[key],type=/^data:((?:audio|image)\/[a-z0-9.+-]+|application\/octet-stream);base64,/i.exec(s||'');
        if(!type)throw Error('ملف وسائط مفقود من النسخة الاحتياطية');
        const bytes=Uint8Array.from(atob(s.slice(type[0].length)),c=>c.charCodeAt(0));
        const asset={bytes,type:type[1]};
        if(await address(asset)!==key)throw Error('ملف وسائط تالف في النسخة');
        put.push(key);items.push(asset);
      }
      if(put.length)await access(put,items);
    }
  }
  async function expand(meanings){
    const data=await portable({meanings});
    return meanings.map(m=>{
      const media={...m.media};
      for(const [field,k] of Object.entries(media))if(ref(k))media[field]=data.deckFiles[k];
      return {...m,media};
    });
  }
  function example(card, fallback){
    const m=A.state.meanings?.find(v=>v.id===card?.meaningId);
    if(!m?.media?.audioExample)return false;
    A.audio.playSource(m.media.audioExample, fallback);return true;
  }
  A.deckMedia={stage,ref,load,portable,restore:data=>scoped(()=>restore(data)),expand,example,scoped,compact};
})(window.App);
