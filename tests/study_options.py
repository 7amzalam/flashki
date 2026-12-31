"""Study day, scoped extensions, practice isolation and learning ahead."""
import os
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright

with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web,sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=b.new_page(viewport=dict(width=1320,height=850))
    p.set_default_timeout(5000)
    url=f'http://127.0.0.1:{web.server_port}/'
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    errors=[]
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_function('window.App?.timing?.readyMs')
    p.add_style_tag(content='#onboarding{display:none!important}')
    ev=p.evaluate
    ev("""async()=>{
      window.now=new Date(2026,11,30,23,55).getTime(); Date.now=()=>now;
      const s=App.state;
      Object.assign(s.settings,{algo:'fsrs',dailyNew:2,autoTts:false,ttsPrecache:false,dictationPct:0,theme:'sage'});
      document.body.className='sage';
      for(const [id,name,parentId] of [['root','Deutsch B1-B2 | Sprachinseln'],['a','01 - Alltag und Gewohnheiten','root'],['b','02 - Kochen und Küche','root'],['other','Nicos Weg B1']]){
        await App.store.saveDeck({id,name,parentId,createdAt:now});
        if(id==='root')continue;
        for(let i=0;i<12;i++)
          await App.store.saveCard({id:id+i,deckId:id,front:id+i,back:'مرادف',lang:'de',srs:App.srs.newState(now)});
      }
      s.cards=await App.store.getCards();s.decks=await App.store.getDecks();
      await App.store.ensureReviews();
      await App.study.start('other');
    }""")
    def grade(rating):
        p.click('#flipBtn')
        p.click('[data-rate='+rating+']')
        p.wait_for_function('!App.state.session?.rateBusy')
    grade('easy')
    ev("window.now+=30*60000")
    grade('easy')
    assert ev("App.util.studyKey()==='2026-12-30' && App.selectToday().remaining===0")
    assert ev("App.state.newIntro.count===2")
    ev("App.switchView('decks');App.library.reveal('a')")
    if os.getenv('QA_CAPTURE'):
        p.screenshot(animations='disabled',path='/tmp/more-tree.png')
    p.click('.fk-play[data-deck=a]')
    p.wait_for_selector('#moreStudy[open]')
    assert 'Alltag' in p.inner_text('#moreScope')
    if os.getenv('QA_CAPTURE'):
        p.screenshot(animations='disabled',path='/tmp/more-choice.png')
    p.click('#moreStudy [data-extra="5"]')
    assert ev("App.state.session.queue.length===5 && App.state.session.queue.every(c=>c.deckId==='a')")
    grade('again')
    for _ in range(4):grade('easy')
    p.wait_for_selector('#endOptions [data-more-mode=early]')
    assert ev("App.state.newIntro.count===7")
    if os.getenv('QA_CAPTURE'):
        p.screenshot(animations='disabled',path='/tmp/more-end.png')
    snapshot="""async()=>Promise.all([App.db.getAll('cards'),App.db.getAll('reviews'),App.db.getAll('questions'),App.db.kvGet('newIntro')])"""
    before=ev(snapshot)
    p.click('#endOptions [data-more-mode=mistakes]')
    assert ev("App.state.session.practice==='mistakes' && App.state.session.queue.length===1")
    grade('easy')
    assert before==ev(snapshot)
    p.click('#endOptions [data-more-mode=free]')
    assert ev("App.state.session.queue.length===12 && App.state.session.queue.every(c=>c.deckId==='a')")
    grade('again')
    ev('App.study.exit()')
    assert before==ev(snapshot)
    ev("App.library.reveal('a')")
    p.click('.fk-play[data-deck=a]')
    p.click('#moreStudy [data-more-mode=early]')
    assert ev("App.state.session.queue.length===1 && !App.state.session.practice")
    grade('good')
    ev("App.switchView('decks');App.library.reveal('b')")
    p.click('[data-id=b][data-action=edit-deck]')
    p.fill('#deckLimit','3')
    ev('App._hScope.confirmSaveDeck()')
    p.wait_for_function("App.state.settings.deckLimits?.b===3")
    assert ev("App.selectToday({deckId:'b'}).freshAllowed.length===3 && App.selectToday().remaining===0")
    p.click('[data-deck=b].fk-play')
    assert ev("App.state.session.queue.length===3")
    grade('easy')
    ev("App.study.exit();App.library.reveal('b')")
    assert ev("App.selectToday({deckId:'b'}).freshAllowed.length===2")
    p.set_viewport_size(dict(width=375,height=750))
    if os.getenv('QA_CAPTURE'):p.screenshot(animations='disabled',path='/tmp/more-mobile.png')
    assert ev("document.documentElement.scrollWidth<=innerWidth")
    p.click('.fk-row:has([data-deck=b]) [data-study-more]')
    p.fill('#moreStudy input','6')
    p.click('#moreStudy form button')
    assert ev("App.state.session.queue.filter(c=>c.deckId==='b').length===7")
    ev("App.study.exit();window.now=new Date(2026,11,31,3,59).getTime()")
    assert ev("App.selectToday().remaining===0")
    ev("window.now+=60000")
    assert ev("App.util.studyKey()==='2026-12-31' && App.selectToday({deckId:'b'}).freshAllowed.length===3")
    # A legacy midnight counter must not carry the late-night session past 04:00.
    assert ev("""async()=>{
      const saved=await App.db.kvGet('newIntro');
      const ids=[...new Set(App.state.reviews.filter(r=>r.ts>=new Date(2026,11,31).getTime()).map(r=>r.cardId))];
      await App.db.kvSet('newIntro',{date:App.util.todayKey(),count:ids.length,ids});
      const migrated=await App.store.getNewIntro();
      await App.db.kvSet('newIntro',saved);
      return ids.length>0 && migrated.count===0;
    }""")
    ev("App.switchView('settings')")
    if os.getenv('QA_CAPTURE'):p.screenshot(animations='disabled',path='/tmp/more-settings.png')
    p.click('#accountBlock .profile')
    p.fill('#profileNameInput','Natsu')
    p.click('#profileSaveBtn')
    p.wait_for_function("document.querySelector('#aboutProfileName').textContent==='Natsu'")
    p.select_option('#studyHour','2')
    ev("""()=>{
      const original=AudioContext.prototype.createOscillator;
      window.tones=0;
      AudioContext.prototype.createOscillator=function(){tones++;return original.call(this)};
      const s=App.state;
      s.settings.notifications=true;
      s.settings.algo='sm2';
      s.cards=[{...s.cards[0],srs:{status:'review',due:now+5000}}];
      App.studyOptions.refresh();
      window.now+=6000;
      App.studyOptions.refresh();
    }""")
    assert ev("document.querySelector('#toast').dataset.kind==='review' && tones===1")
    p.uncheck('#notificationSound')
    ev("window.now+=6000; App.util.toast('OK','success')")
    assert ev("tones===1")
    assert ev("App.state.settings.studyHour===2 && !App.state.settings.notificationSound")
    assert not errors,errors
    print('PASS rollover, custom count, scoped limits, FSRS, early reviews, practice isolation, profile and sound')
    b.close()
