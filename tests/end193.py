"""Last rating, failed write, undo and relearning on a disposable web origin."""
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
      const now=Date.now();
      App.state.settings.autoTts=false;App.state.settings.dictationPct=0;
      App.state.settings.dailyNew=10; App.precache.enqueueStory=()=>{};
      App.state.profile={targetLang:'de',nativeLang:'ar',cefrLevel:'B1',name:'Test'};
      await App.store.saveDeck({id:'deck',name:'Goethe B1',createdAt:now});
      for(let i=0;i<11;i++)await App.store.saveCard({id:'card'+i,deckId:'deck',front:'E-Bike '+i,back:'دراجة كهربائية',example:'Ich fahre mit dem E-Bike zur Arbeit.',lang:'de',srs:App.srs.newState(now)});
      App.state.decks=await App.store.getDecks();App.state.cards=await App.store.getCards();
      await App.study.start('deck');
    }""")
    for i in range(10):
        p.wait_for_function("i=>App.state.session?.idx===i&&!App.state.session.rateBusy",arg=i)
        p.click('#flipBtn')
        if i==9:
            ev("()=>{window.original=App.store.rateCard;App.store.rateCard=async()=>{throw Error('test')}}")
            p.click('[data-rate=easy]')
            p.wait_for_function('!App.state.session.rateBusy')
            assert ev("App.state.lastView==='study' && App.state.session.ratings.length===9")
            ev("()=>{App.store.rateCard=original}")
        p.click('[data-rate=easy]')
    p.wait_for_selector('.view.active[data-view="session-end"]')
    assert not p.is_visible('#flashCard')
    assert p.inner_text('#endDeck')=='Goethe B1'
    assert ev("App.state.session.ratings.length===10") and '100%' in p.inner_text('#endAccuracy')
    assert ev("async()=> (await App.db._raw.all('SELECT COUNT(*) AS n FROM reviews'))[0].n===10")
    if os.getenv('END_SHOT'):p.screenshot(path=os.environ['END_SHOT'])
    p.click('#endUndo')
    p.wait_for_selector('#flipBtn')
    p.click('#flipBtn')
    p.click('[data-rate=again]')
    p.wait_for_selector('#endReturn:visible')
    assert ev("App.state.session.relearn.length===1 && App.state.newIntro.count===10")
    ev("()=>{App.state.session.relearn[0].dueAt=Date.now()-1;App.study.tick()}")
    p.click('#flipBtn')
    p.click('[data-rate=easy]')
    p.wait_for_selector('.view.active[data-view="session-end"]')
    assert not p.is_visible('#endReturn')
    assert ev("App.state.session.ratings.length===11 && App.state.newIntro.count===10")
    p.set_viewport_size(dict(width=360,height=560))
    p.click('.session-actions [data-view=home]')
    assert ev("!App.state.session && App.state.lastView==='home'")
    assert not errors,errors
    print('PASS 10/10, failure before commit, stats, undo, waiting, reappearance, daily limit and exit')
    b.close()
