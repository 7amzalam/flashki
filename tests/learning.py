"""Flashki 1.14.0 regression checks. Requires Python Playwright and Chromium.
Run from project root with CHROMIUM set to an executable or install the Playwright browser.
Uses temporary browser storage, a local HTTP server and no external network requests.
"""
import base64
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import threading
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class StaticFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def run(browser, url):
    page = browser.new_page(viewport=dict(width=1220, height=800))
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.add_init_script("window.WebSocket = class { constructor(){throw Error('offline test')} }")
    page.set_default_timeout(25000)
    page.on("console",lambda msg: print(msg.text[:160]) if msg.type=="error" else None)
    page.goto(url)
    evaluate = page.evaluate

    def boot():
        page.wait_for_function("window.App?.timing?.readyMs && App.state.settings && App.state.lastView && document.querySelector('#deckPicker.fk-library')")
        page.add_style_tag(content="#onboarding{display:none!important}")
        evaluate("""() => {
            App.state.settings.autoTts=false; App.state.settings.ttsPrecache=false;
            App.state.profile={targetLang:'de',nativeLang:'ar',cefrLevel:'B1',name:'Test'};
            App.tts.speak=(text,side,cb)=>{if(cb)cb('end')};
            App.precache.enqueueStory=()=>{};
        }""")

    boot()
    evaluate("""async()=>{
      const now=Date.now();
      await App.store.saveProfile(App.state.profile);
      for(const d of [{id:'d',name:'B1'},{id:'jobs',name:'Arbeit',parentId:'d'}])await App.store.saveDeck({...d,createdAt:now});
      for (const [id,front,back,example] of [['1','der Beruf','المهنة','Der Beruf ist wichtig.'],['2','sich freuen auf','يتطلع إلى','Ich freue mich auf die Arbeit.'],['3','die Arbeit','العمل','Die Arbeit ist wichtig.']]){
        const card=await App.store.saveCard({id,deckId:'jobs',front,back,example,lang:'de',srs:App.srs.newState(now)});
        if(id==='3')continue;
        const rating=id==='1'?'again':'hard';
        const ts=now-14*86400000;
        await App.store.rateCard({...card,srs:App.engine.apply(card,rating,ts)},{ts,cardId:id,deckId:'jobs',durationMs:11000,rating,ratingUid:App.util.uid()});
      }
      await App.store.saveStory({id:'s',title:'Arbeit',content:'Ich freue mich auf die Arbeit. Der Beruf ist wichtig.',meta:{vocabulary:[{word:'Arbeit',meaning:'العمل'}]}});
      await App.db.flush();
    }""")
    page.reload()
    boot()
    def view(name):evaluate("name=>App.switchView(name)",name)
    def click(name):page.click('[data-lr="'+name+'"]:visible')
    def close():page.locator('dialog[open] [data-lr=close]').last.click()
    view('home')
    click('s5')
    page.wait_for_function('App.state.session?.budgetMin===5')
    evaluate("App.state.session=null;App.study._stopTimer?.()")
    view('stats')
    page.click('#stats-tab-training')
    click('pick')
    click('p1')
    click('check')
    click('no')
    click('next')
    page.fill('#lrTrainingContent input:not([type=search])','falsch')
    click('check')
    assert 'sich freuen auf' in page.inner_text('#lrTrainingContent [role=status]')
    page.locator(".lr-inline-panel header button:visible").click()
    assert evaluate('App.state.reviews.length')==2
    assert {0,1,3,4}.issubset(evaluate('App.learn.tasks(App.state.cards.find(c=>c.id==="2")).map(a=>a.mode)'))
    assert {0,1,2,6}.issubset(evaluate('App.learn.tasks(App.state.cards.find(c=>c.id==="1")).map(a=>a.mode)'))
    page.click('#stats-tab-weakness')
    click('errors')
    page.wait_for_selector('#lrWeaknessContent .lr-list select')
    page.locator('#lrWeaknessContent .lr-list select').first.select_option('5')
    assert not page.locator('dialog[open]').count()
    click('pairs')
    page.locator('#lrWeaknessContent .lr-list button').first.click()
    click('pick0')
    click('next')
    page.locator('.lr-inline-panel header button:visible').click()
    click('risks')
    page.wait_for_selector('#lrWeaknessContent .lr-list button')
    assert not page.locator('dialog[open]').count()
    print('PASS quick session, exercises, mistake tags, pair quiz, FSRS estimates')
    view('stories')
    evaluate('App.handlers.openStoryCreator()')
    click('weak')
    assert 'der Beruf' in page.input_value('#storiesPromptInput')
    evaluate("App.handlers.openRecentStory('s')")
    page.wait_for_selector('.rx-token')
    click('map')
    assert page.locator('.rx-token[data-know="3"]').count()==1
    evaluate("""()=>{
      const r=document.createRange(),tokens=document.querySelectorAll('.rx-token');
      r.setStartBefore(tokens[1].firstChild);r.setEndAfter(tokens[3].firstChild);
      getSelection().removeAllRanges();getSelection().addRange(r);
    }""")
    page.fill('#lrPhraseMeaning','أتطلع إلى')
    page.click('#savePhraseCardBtn')
    page.wait_for_function("App.state.cards.some(c=>c.front==='freue mich auf'&&c.back==='أتطلع إلى')")
    evaluate("getSelection().removeAllRanges();document.querySelector('#storyWordPopover').style.display='none'")
    click('retell')
    page.fill('dialog textarea','Heute ist mein erster Arbeitstag.')
    click('save')
    page.wait_for_function("document.querySelector('dialog [role=status]').textContent.length>0")
    if os.getenv('TEST_MIC'):
        click('mic')
        page.wait_for_function("document.querySelector('[data-lr=mic]').textContent.includes('إيقاف')")
        page.wait_for_timeout(600)
        click('mic')
        page.wait_for_function("document.querySelector('dialog audio').readyState>=2")
        print('PASS temporary microphone (simulated audio input)')
    click('show')
    assert 'Beruf' in page.inner_text('dialog article')
    close()
    view('stats')
    page.wait_for_selector('.lr-totals')
    assert '1' in page.inner_text('.lr-totals')
    for w in [360,768,1280]:
        page.set_viewport_size(dict(width=w,height=810))
        for v in ['home','cards','stats','stories','settings']:
            view(v)
            assert evaluate("content.scrollWidth<=content.clientWidth+1"),(v,w)
    print('PASS weak story prompt, map, phrase, retelling, report, responsive layout')
    evaluate("App.vault.before('auto')")
    evaluate("App.vault.before('auto')")
    assert evaluate("App.vault.read().then(r=>r.filter(x=>['daily','weekly'].includes(x.kind)).length)") == 2
    evaluate("App.vault.before('manual')")
    assert evaluate("App.vault.read().then(async r=>!(await App.vault.read(r[0].id)).settings.apiKey)")
    evaluate("""async()=>{
      await App.store.saveStory({id:'extra',content:'Neu.'});
      await App.store.saveDeck({id:'extra',name:'Extra'});
    }""")
    view('settings')
    page.click('#lrVault button:nth-of-type(2)')
    page.on('dialog',lambda msg:msg.accept())
    with page.expect_navigation(timeout=25000):
        page.locator('.lr-dialog .lr-list > div').first.locator('button').last.click()
    boot()
    assert evaluate("App.state.decks.find(d=>d.id==='jobs').parentId")=='d'
    evaluate("App.store.ensureReviews()")
    assert evaluate("App.state.reviews.map(r=>r.rating).sort()")==['again','hard']
    assert evaluate("App.store.listStories().then(x=>x.map(s=>s.id))")==['s']
    assert evaluate("App.store.getStory('s').then(s=>s.meta.retelling.text)")=='Heute ist mein erster Arbeitstag.'
    assert evaluate("App.learn.errors().then(rows=>rows.some(r=>r.cat===5))")
    assert evaluate("App.vault.read().then(rs=>rs.some(r=>r.kind==='restore'))")
    evaluate("""async()=>{
        for(let i=0;i<4;i++)await App.vault.before('manual');
        for(let i=0;i<3;i++)await App.vault.before('import');
        await App.vault.before('update');
    }""")
    assert evaluate("App.vault.read().then(r=>r.filter(x=>x.kind==='manual').length)") == 3
    assert evaluate("App.vault.read().then(r=>r.filter(x=>x.kind==='import').length)") == 2
    assert evaluate("App.vault.read().then(r=>r.filter(x=>x.kind==='update').length)") == 1
    assert evaluate("""async()=>{
      const v=await App.store.exportData();
      v.stories[0].content='Wrong story';
      App.db._restoreFailPoint='mid_inserts';
      try{await App.store.importData(v);return false;}catch(e){
        return (await App.store.getStory('s')).content.includes('Beruf')&&(await App.store.getReviews()).length===2;
      }finally{App.db._restoreFailPoint=null;}
    }""")
    print('PASS backup retention, pre-import, pre-update and rollback after interrupted restore')
    assert not errors,errors
    print('PASS daily/weekly dedupe, safety snapshot and restore of ratings, decks, stories, notes')
if __name__ == "__main__":
    handler = functools.partial(StaticFiles, directory=str(ROOT/'src'))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        try:
            run(browser,'http://127.0.0.1:%s/' % server.server_port)
        finally:
            browser.close()
            server.shutdown()
