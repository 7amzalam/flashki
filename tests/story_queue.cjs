const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const A={state:{settings:{apiKey:'mock'},profile:{}},t:k=>k,handlers:{stripMdTokens:x=>x},store:{
  parseMeta:x=>x,saveStoryMeta:async(id,patch)=>({meta:patch})
},ai:{}};
const context=vm.createContext({window:{App:A,addEventListener(){}},App:A,navigator:{onLine:true},setTimeout,console});
for(const f of ['reading','story-work'])vm.runInContext(fs.readFileSync('src/js/'+f+'.js','utf8'),context);
function fixture(n){
 const words='„Dr. Müller steht am 12.03.2025 auf“, sagt die Bank heute.'.split(' ');
 const sentences=Array.from({length:Math.ceil(n/10)},(_,i)=>({target:words.slice(0,Math.min(10,n-10*i)).join(' '),native:''}));
 return {id:'test'+n,meta:{workSource:'manual'},bundled:true,story:sentences.map(q=>q.target).join('\n'),sentences,wordTranslations:{}};
}
function result(p){
 return {sentences:p.sentences.map(({id})=>({id,native:'ترجمة '+id})),wordTranslations:Object.fromEntries(p.words.map(w=>[w,'كلمة'])),questions:[],vocabulary:[]};
}
(async()=>{
 for(const n of [50,150,300,500,1000,3000,5000,10000,20000]){
  let s=fixture(n),calls=0,last=0;
  let start=performance.now();
  A.ai.storyDelta=async(st,p)=>{
   assert.equal(p.sentences[0].id,last+1);
   if(last)assert.ok(st.sentences[last-1].native);
   last=p.sentences.at(-1).id;calls++;
   return result(p);
  };
  await A.storyWork.process(s);
  assert.equal(last,s.sentences.length);assert.equal(A.storyWork.plan(s).length,0);
  const count=calls;
  context.navigator.onLine=false;
  await A.storyWork.process(s);assert.equal(count,calls);
  context.navigator.onLine=true;
  console.log(n,count,Math.round(performance.now()-start));
 }
 let s=fixture(1000),order=[];
 A.ai.storyDelta=async(st,p)=>{
   order.push(p.sentences[0].id);
   if(order.length===1)for(let i=0;i<8;i++)A.storyWork.prioritize(st,99);
   return result(p);
 };
 await Promise.all([A.storyWork.process(s),A.storyWork.process(s)]);
 assert.deepEqual(order,[1,91,19,37,55,73]);
 console.log('priority',order);
 s=fixture(500);let first=true;
 A.ai.storyDelta=async(st,p)=>{
   if(!first){const err=Error();err.aiKind='quota';throw err;}
   first=false;return result(p);
 };
 await A.storyWork.process(s);
 assert.equal(s.meta.work.state,'failed');
 s=JSON.parse(JSON.stringify(s));
 const remaining=[];
 A.ai.storyDelta=async(st,p)=>{remaining.push(p.sentences[0].id);return result(p)};
 await A.storyWork.process(s);
 assert.deepEqual(remaining,[],'no immediate requests during quota backoff');
 vm.runInContext('const realNow=Date.now;Date.now=()=>realNow()+61000',context);
 await A.storyWork.process(s);
 assert.deepEqual(remaining,[19,37]);
 console.log('resume',remaining);
})().catch(e=>{console.error(e);process.exitCode=1});
