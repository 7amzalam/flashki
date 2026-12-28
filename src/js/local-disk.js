/* Quota recovery for desktop editions. A random namespace belongs to this
   browser profile. Objects are staged in pages before publishing a pointer. */
(function(A){
  'use strict';
  const nsKey='flashki.disk.v1', prefix='disk:v1:', unit=768*1024;
  const native=window.__TAURI__?.core?.invoke;
  const local=document.querySelector('meta[name=flashki-local]')&&location.origin==='http://127.0.0.1:31467';
  const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),v=>v.toString(16).padStart(2,'0')).join('');
  const active=()=>!!localStorage.getItem(nsKey);
  function recover(error){
    if(!(native||local)||!/quota|not enough space|storage full|disk full/i.test(error?.name+' '+(error?.message||error)))throw error;
    if(!active())localStorage.setItem(nsKey,uid());
  }
  async function batch(keys,values,remove=false){
    const space=localStorage.getItem(nsKey);
    if(!space)throw Error('تعذّر فتح مخزن الجهاز');
    const req={space,keys,values:values||null,remove};
    if(native)return native('local_objects',{req});
    if(!local)throw Error('افتح المكتبة عبر مشغّل Flashki المحلي.');
    const res=await fetch('/local-objects',{method:'POST',headers:{'Content-Type':'application/json','X-Flashki':'1'},body:JSON.stringify(req)});
    if(!res.ok)throw Error('تعذّرت الكتابة أو القراءة على القرص. تحقّق من المساحة المتاحة.');
    return res.json();
  }
  function encode(bytes){
    let s='';
    for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return btoa(s);
  }
  function decode(s){
    const raw=atob(s),buf=new Uint8Array(raw.length);
    for(let j=0;j<raw.length;j++)buf[j]=raw.charCodeAt(j);
    return buf;
  }
  async function discard(id){
    if(!id?.startsWith(prefix))return;
    const [, ,key,n]=id.split(':');
    if(!/^\w{48}$/.test(key)||!(+n>0&&+n<=10000))return;
    for(let i=0;i<+n;i+=64)await batch(Array.from({length:Math.min(64,+n-i)},(_,k)=>key+'-'+(i+k)),null,true);
  }
  async function stage(bytes){
    let codec='';
    if(typeof CompressionStream==='function'&&typeof DecompressionStream==='function'){
      const input=new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
      bytes=new Uint8Array(await new Response(input).arrayBuffer());codec=':gz';
    }
    const key=uid(),n=Math.ceil(bytes.length/unit);
    const id=prefix+key+':'+n+':'+bytes.length+codec;
    try{
      for(let i=0;i<n;i++)await batch([key+'-'+i],[encode(bytes.subarray(i*unit,(i+1)*unit))]);
      return id;
    }catch(e){await discard(id).catch(()=>{});throw e;}
  }
  async function read(id){
    const [, ,key,n,size]=id.split(':');
    if(!/^\w{48}$/.test(key)||!(+n>0&&+n<=10000)||Math.ceil(+size/unit)!==+n)throw Error('فهرس محلي غير صالح');
    const data=new Uint8Array(+size);
    for(let i=0;i<+n;i++){
      const [part]=await batch([key+'-'+i]);
      if(!part)throw Error('ملف مكتبة غير مكتمل');
      const buf=decode(part);
      if(buf.length!==Math.min(unit,+size-i*unit))throw Error('ملف مكتبة تالف');
      data.set(buf,i*unit);
    }
    if(id.endsWith(':gz')){
      const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return data;
  }
  async function publish(k,data){
    const old=localStorage.getItem(k);
    const next=await stage(data);
    try{localStorage.setItem(k,next);}catch(e){await discard(next).catch(()=>{});throw e;}
    discard(old).catch(()=>{});
  }
  const index=async()=>!active()?[]:JSON.parse((await batch(['vault']))[0]||'[]');
  async function backup(rows,data,limits){
    const prior=await index(),counts={},id=await stage(new TextEncoder().encode(JSON.stringify(data)));
    const all=[...rows.map(r=>({...r,disk:id})),...prior].filter(r=>(counts[r.kind]=(counts[r.kind]||0)+1)<=limits[r.kind]);
    await batch(['vault'],[JSON.stringify(all)]);
    for(const k of new Set(prior.map(r=>r.disk)))if(!all.some(r=>r.disk===k))discard(k).catch(()=>{});
  }
  async function media(keys,items,created){
    if(!items)return (await batch(keys)).map(s=>{
      if(!s)return null;
      const split=s.indexOf(',');
      return {type:s.slice(0,split),bytes:decode(s.slice(split+1))};
    });
    const insert=await batch(keys,items.map(x=>x.type+','+encode(x.bytes)));
    if(created)insert.forEach((v,i)=>{if(v)created.push('disk/'+keys[i]);});
  }
  A.disk={active,recover,read,publish,backup,index,media,remove:keys=>batch(keys,null,true)};
})(window.App=window.App||{});
