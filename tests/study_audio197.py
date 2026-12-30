"""Delayed speech, cached clips and recorded examples must never outlive a card."""
import base64
import io
import wave
from update15 import StaticFiles, ThreadingHTTPServer, threading, functools, ROOT, sync_playwright, os

# Exercise real media elements with a silent WAV, without network or speakers.
sample = io.BytesIO()
with wave.open(sample, 'wb') as audio:
    audio.setparams((1, 1, 8000, 0, 'NONE', 'not compressed'))
    audio.writeframes(bytes([128]) * 80000)

with ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(StaticFiles, directory=str(ROOT / 'src'))) as web, sync_playwright() as pw:
    threading.Thread(target=web.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p = browser.new_page(viewport=dict(width=1170, height=780))
    p.set_default_timeout(10000)
    url = f'http://127.0.0.1:{web.server_port}/'
    p.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_function('window.App?.timing?.readyMs')
    p.add_style_tag(content='#onboarding{display:none!important}')
    ev = p.evaluate
    ev("""async data=>{
      Object.assign(App.state.settings,{autoTts:true,ttsPrecache:false,dictationPct:0,algo:'sm2'});
      Object.assign(App.state.profile,{targetLang:'de',nativeLang:'ar'});
      await App.store.saveDeck({id:'deck',name:'German'});
      for(let i=0;i<3;i++)await App.store.saveCard({id:'c'+i,deckId:'deck',front:'Wort '+i,
        back:'معنى '+i,example:'Dies ist Satz '+i+'.',lang:'de',srs:App.srs.newState()});
      App.state.decks=await App.store.getDecks();
      App.state.cards=await App.store.getCards();
      App.state.meanings=await App.db.getAll('meanings');
      window.wav='data:audio/wav;base64,'+data;
      window.sample=App.tts.b64ToBlob(data);
      window.players=[];
      const AudioConstructor=window.Audio;
      window.Audio=function(url){
        const player=new AudioConstructor(url);
        player.muted=true;
        players.push(player);
        return player;
      };
      window.pending=[];
      App.tts.edgeSpeak=text=>new Promise((resolve,reject)=>pending.push({text,resolve,reject}));
      App.db.audioCacheGet=async()=>null;
      App.db.audioCachePut=async()=>true;
      window.card=()=>App.state.session.queue[App.state.session.idx];
      window.active=()=>players.filter(player=>!player.paused&&!player.ended).length;
      await App.study.start('deck');
    }""", base64.b64encode(sample.getvalue()).decode())
    p.wait_for_function("pending.length===1 && pending[0].text===card().front")
    p.click('#flipBtn')
    p.wait_for_function("pending.length===2 && pending[1].text===card().example")
    ev("pending[1].resolve(sample)")
    p.wait_for_function("active()===1 && players[0].currentTime>0")
    ev("pending[0].resolve(sample)")
    p.wait_for_timeout(100)
    assert ev("players.length===1 && active()===1")
    p.click('#backWordAudioBtn')
    p.wait_for_function("players.length===2 && active()===1 && players[0].paused")
    p.click('#exampleAudioBtn')
    assert ev("players.length===3 && players[1].paused")
    p.click('[data-rate=easy]')
    p.wait_for_function("pending.length===3 && pending[2].text===card().front")
    assert ev("active()===0")
    # Simulate an imported recording arriving after the learner requests another sound.
    ev("""()=>{
      const m=App.state.meanings.find(m=>m.id===card().meaningId);
      m.media.audioExample='delayed';
      App.deckMedia.ref=s=>s==='delayed';
      App.deckMedia.load=()=>new Promise(resolve=>window.releaseMedia=resolve);
    }""")
    p.click('#flipBtn')
    ev("pending[2].reject(Error('late network failure'))")
    ev("()=>{card().audioFront=wav}")
    p.click('#backWordAudioBtn')
    p.wait_for_function("active()===1 && players.length===4")
    ev("releaseMedia(wav)")
    p.wait_for_timeout(100)
    assert ev("players.length===4 && active()===1")
    ev("()=>{App.state.meanings.find(m=>m.id===card().meaningId).media.audioExample=wav}")
    p.click('#exampleAudioBtn')
    p.wait_for_function("players.length===5 && active()===1 && players[3].paused")
    p.click('#exitStudy')
    assert ev("active()===0")
    # A cached clip must not interrupt a newer recording even if decoding finishes late.
    ev("""()=>{
      window.starts=0;
      window.stops=0;
      window.AudioContext=class {
        decodeAudioData(data,ok){window.finishDecode=()=>ok({duration:5});}
        createBufferSource(){return {connect(){},disconnect(){},start(){starts++},stop(){stops++}};}
      };
      App.speech.getSegmentClip=()=>({b:'batch',s:0,d:2});
      App.speech.getBatchBlob=async()=>sample;
      App.tts.speak('Alter Satz','front');
    }""")
    p.wait_for_function("!!window.finishDecode")
    ev("()=>{App.audio.playSource(wav);finishDecode()}")
    p.wait_for_function("active()===1")
    assert ev("starts===0 && players.length===6")
    ev("App.tts.speak('Neuer Satz','front')")
    p.wait_for_function("starts===1 && active()===0")
    ev("App.study.cancelAllAudio()")
    assert ev("stops===1")
    # Stop while the sentence is still being synthesized, before it creates an Audio.
    ev("""async()=>{
      App.speech.getSegmentClip=()=>null;
      App.state.settings.autoTts=false;
      await App.study.start('deck');
      App.state.settings.autoTts=true;
      card().example='Noch ein Satz.';
      App.state.meanings.find(m=>m.id===card().meaningId).media.audioExample=null;
    }""")
    p.click('#flipBtn')
    p.wait_for_function("pending.at(-1).text==='Noch ein Satz.'")
    ev("App.switchView('home')")
    ev("pending.at(-1).resolve(sample)")
    p.wait_for_timeout(150)
    assert ev("active()===0 && players.length===6 && starts===1")
    assert not errors, errors
    print('PASS delayed synthesis, real playback, Anki recordings, manual replay, rating, exit and Web Audio cancellation')
    browser.close()
