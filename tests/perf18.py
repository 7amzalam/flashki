import os,sys,statistics
from pathlib import Path
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright
base=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(base/'src'))) as web,sync_playwright() as pw:
 threading.Thread(target=web.serve_forever,daemon=True).start()
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
 p=b.new_page()
 url='http://127.0.0.1:%s/'%web.server_port
 p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p.add_init_script('window.WebSocket = class {constructor(){throw Error("offline")}}')
 p.on('pageerror',lambda e: print('ERROR',e))
 p.goto(url)
 p.wait_for_function("window.App?.timing?.readyMs && App.state.settings && App.state.profile && App.deckMedia")
 p.add_style_tag(content='#onboarding{display:none!important}')
 p.evaluate("""async ()=>{
 const s=App.state;s.settings.ttsPrecache=false;s.settings.autoTts=false;
 s.decks=Array.from({length:48},(_,i)=>({id:'d'+i,name:'Kapitel '+i,parentId:i?'d0':null}));
 s.cards=Array.from({length:4667},(_,i)=>({front:'die Arbeit '+i,back:'العمل '+i,id:'c'+i,deckId:'d'+(i%48),meaningId:'m'+i,lang:'de',source:'apkg',tags:[],createdAt:Date.now(),srs:App.srs.newState()}));
 s.meanings=s.cards.map(c=>({id:c.meaningId,lemma:c.front,translation:c.back,source:c.source}));
 s.reviews=Array.from({length:4000},(_,i)=>({id:i+1,cardId:'c'+(i%2000),ts:Date.now()-1e8+i*10000,rating:'good'}));
 const up=(t,x)=>App.db.buildUpsert(t,App.db.buildRow(t,x));
 s.cards[0].front='Ärztin Ö Ü Straße';
 s.cards[77].deletedAt=Date.now();
 await App.db.runAtomic([...s.decks.map(x=>up('decks',x)),...s.cards.slice(0,78).map(x=>up('cards',x))]);
 if((await App.db.browsePage({})).total!==77)throw Error('soft delete');
 for(const query of ['ärztin','Ärztin','ö','ü','STRASSE','ß'])if((await App.db.browsePage({query})).total!==1)throw Error(query);
 await App.db.runAtomic(s.cards.slice(78).map(x=>up('cards',x)));
 if((await App.db.browsePage({})).total!==4666)throw Error('count');
 App.switchView('home')
 }""")
 for mode in ['sm2','fsrs']:
  for action in ['refresh','search','home']:
   r=p.evaluate("""async ([mode,key])=>{
    const s=App.state;s.settings.algo=mode;
    let times=[];
    for(let i=0;i<4;i++){const t=performance.now();
     if(key==='refresh')App.render.renderAll();else App.switchView(key);
     if(key==='search')await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     document.body.offsetHeight;times.push(Math.round(performance.now()-t));}
    return [times,document.querySelectorAll('#searchList .browse-item').length]
   }""",[mode,action])
   print(mode,action,'median_ms',statistics.median(r[0]),r)
   if base==ROOT and action=='search':
    assert r[1]==72
    p.click('#searchList [data-page-next]')
    p.wait_for_function("document.querySelector('#searchList .browse-q-front')?.textContent.includes('72')")
    assert '72'  in p.locator('#searchList .browse-q-front').first.inner_text()
    p.click('#searchList [data-page-prev]')
 b.close()
