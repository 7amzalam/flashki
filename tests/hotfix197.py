"""Queue boundaries, shared quota, random scopes and saving German verbs from manual stories."""
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web,sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=b.new_page(viewport=dict(width=1170,height=780))
    p.set_default_timeout(6000)
    url='http://127.0.0.1:%s/'%web.server_port
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    errors=[]
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_function('window.App?.timing?.readyMs && App.state.settings')
    p.add_style_tag(content='#onboarding{display:none!important}')
    ev=p.evaluate
    ev("""async()=>{
      const now=new Date().setHours(12,0,0,0);
      Date.now=()=>now;
      Object.assign(App.state.settings,{autoTts:false,ttsPrecache:false,dictationPct:0,algo:'sm2',dailyNew:4});
      Object.assign(App.state.profile,{targetLang:'de',nativeLang:'ar',onboardingCompletedAt:1});
      await App.store.saveProfile(App.state.profile);
      for(const [id,parentId] of [['root'],['a','root'],['b','root'],['other']]){
        await App.store.saveDeck({id,name:id,parentId,createdAt:now});
        if(id==='root')continue;
        for(let i=0;i<6;i++){
          const srs=App.srs.newState(now);
          if(i===0&&id!=='b')Object.assign(srs,{status:'review',reps:3,due:now-60000});
          await App.store.saveCard({id:id+i,deckId:id,front:id+i,back:'مرادف',lang:'de',srs});
        }
      }
      App.state.decks=await App.store.getDecks();
      App.state.cards=await App.store.getCards();
    }""")
    assert ev("""()=>{
      const select=deckId=>App.selectToday({deckId,randomize:true});
      const all=select('all'),root=select('root'),branch=select('b');
      return all.due.length===2 && all.remaining===2 && all.freshAllowed.length===2 &&
        all.freshAllowed.filter(c=>c.deckId==='other').length===1 &&
        root.due.length===1 && root.due[0].id==='a0' &&
        root.freshAllowed.map(c=>c.deckId).sort().join()==='a,b' &&
        branch.due.length===0 && branch.freshAllowed.every(c=>c.deckId==='b');
    }""")
    assert ev("""()=>{
      App.state.settings.dailyNew=1;
      const tooMany=App.selectToday();
      App.state.settings.dailyNew=4;
      return tooMany.due.length===2 && tooMany.freshAllowed.length===0;
    }""")
    ev("App.study.start('all')")
    assert ev("App.state.session.queue.slice(0,2).every(c=>c.srs.status==='review')")
    p.click('#flipBtn')
    p.click('[data-rate=again]')
    p.wait_for_function('App.state.session.idx===1 && !App.state.session.rateBusy')
    assert ev("App.selectToday().remaining===2")
    p.click('#flipBtn')
    before=p.inner_text('#wordEl')
    assert ev("""()=>{
      const s=App.state.session;
      s.relearn[0].dueAt=Date.now()-1;
      window.originalRate=App.store.rateCard;
      App.store.rateCard=async()=>{throw Error('test failure')};
      return !App.study.tick() && s.idx===1 && s.relearn.length===1;
    }""")
    p.click('[data-rate=good]')
    p.wait_for_function('!App.state.session.rateBusy')
    assert p.inner_text('#wordEl')==before
    assert ev("App.state.session.idx===1 && !App.study.tick()")
    ev("()=>{App.store.rateCard=originalRate}")
    p.click('[data-rate=good]')
    p.wait_for_function("App.state.session.idx===2 && !App.state.session.rateBusy")
    assert ev("App.state.session.queue[2].id===App.state.session.queue[0].id && App.selectToday().remaining===2")
    p.click('#flipBtn')
    p.click('[data-rate=easy]')
    p.wait_for_function("App.state.session.idx===3 && !App.state.session.rateBusy")
    assert ev("App.state.newIntro.count===1 && App.selectToday().remaining===1")
    ev("""async()=>{
      App.study._stopTimer();App.state.session=null;
      App.state.settings.algo='fsrs';
      await App.study.start('b');
    }""")
    p.click('#flipBtn')
    p.click('[data-rate=hard]')
    p.wait_for_function("!App.state.session.rateBusy && App.state.session.ratings.length===1")
    assert ev("App.state.session.relearn.length===1")
    ev("""async()=>{
      App.study._stopTimer();App.state.session=null;
      const story={id:'manual',title:'Morgen',content:'Ich stand früh auf. Ich ging zur Schule. Ich las ein Buch.',
        meta:{workSource:'manual',targetLang:'de',nativeLang:'ar',wordTranslations:{stand:'ينهض',ging:'يذهب',las:'يقرأ'}}};
      await App.store.saveStory(story);
      App.handlers.openRecentStory(story.id,{...story,story:story.content});
    }""")
    p.wait_for_selector('.rx-token')
    p.click('#readerCommentsBtn')
    assert p.is_visible('#readerCommentsPanel .reader-key') and not p.is_visible('#readerCommentInput')
    p.click('#readerGearBtn')
    p.select_option('#readerGrammarMode','learning')
    assert ev("App.state.settings.grammarMode==='learning'")
    p.click('#readerGearBtn')
    p.locator('.rx-token [data-de-verb="aufstehen"]').click()
    p.click('#deVerbTranslate')
    assert p.inner_text('.rx-dialog header strong')=='aufstehen'
    p.click('[data-rx=save]')
    p.wait_for_function("App.state.cards.some(c=>c.front==='aufstehen'&&c.example.includes('stand'))")
    p.click('[data-rx=close]')
    p.click('#storySuggest')
    assert p.locator('#storiesViewVocab strong').all_text_contents().count('gehen')==1
    p.locator('.story-vocab-card').filter(has_text='Buch').locator('input:not([type=checkbox])').fill('كتاب')
    p.click('#storiesExtractAllCardsBtn')
    p.wait_for_function("App.state.cards.some(c=>c.front==='Buch')")
    assert ev("""async()=>{
      const words=(await App.store.getCards()).filter(c=>App.library.source(c)==='story').map(c=>c.front);
      return ['aufstehen','gehen','lesen','Buch'].every(w=>words.filter(s=>s===w).length===1)
        && !words.includes('ging');
    }""")
    ev("App.switchView('stats')")
    p.click('#stats-tab-training')
    p.wait_for_selector('.lr-choices button')
    if os.getenv('QA_CAPTURE'):
        p.screenshot(path='/tmp/f197-stats.png')
    p.set_viewport_size(dict(width=375,height=750))
    for tab in ['weakness','training']:
        p.click('#stats-tab-'+tab)
        assert ev("document.documentElement.scrollWidth<=innerWidth")
    ev("App.db.flush()")
    p.add_init_script('window.__TAURI__={}')
    p.reload()
    p.wait_for_selector('#whatsNew[open]')
    assert p.locator('#whatsNew li').count()==4
    p.click('#whatsNew button')
    p.reload()
    p.wait_for_function('window.App?.timing?.readyMs')
    assert not p.is_visible('#whatsNew')
    assert not errors,errors
    print('PASS mid-answer stability, failed write, FSRS hard step, daily load, tree scope, manual stories and small screens')
    b.close()
