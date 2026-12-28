"""Flashki 1.15.0 regression checks. Requires Python Playwright and Chromium.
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
    page.set_default_timeout(11000)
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

    import json,base64,io,zipfile
    boot()
    calls=[]
    def mock(route):
        pr=route.request.post_data_json['contents'][0]['parts'][0]['text']
        plan=json.loads(pr.split('INPUT_JSON')[-1])
        calls.append(plan)
        if len(calls)==1:
            obj=dict(title="Ein langer Tag",sentences=[dict(id=1,native='أنا أعمل اليوم.',corrected='Ich arbeite heute.')],wordTranslations=dict(ich='أنا',arbeite='أعمل',heute='اليوم',er='هو'))
        elif len(calls)==2:
            obj=dict(sentences=[dict(id=2,native='هو يقرأ.')],wordTranslations=dict(liest='يقرأ',heute='WRONG'))
        elif len(calls)==3:
            route.fulfill(status=503,json={'error':{'message':'unavailable'}});return
        elif len(calls)==4:
            obj=dict(sentences=[dict(id=2,native='هو يكتب.')],wordTranslations=dict(schreibt='يكتب',ich='WRONG'))
        else:
            route.fulfill(status=429,json={'error':{'message':'quota'}});return
        route.fulfill(json={'candidates':[{'content':{'parts':[{'text':json.dumps(obj)}]},'finishReason':'STOP'}]})
    page.route('**/*:generateContent*',mock)
    evaluate("""()=>{App.state.settings.apiKey='mock';window.sounds=[];App.precache.enqueueStory=st=>sounds.push(st.story);App.switchView('stories');App.handlers.openStoryCreator();}""")
    page.click('[data-mode=manual]')
    page.fill('#storiesPromptInput','Ich arbeite heut. Er liest.')
    page.click('#storiesDoGenerateBtn')
    page.wait_for_function('App.state.lastStory?.wordTranslations?.liest')
    assert len(calls)==2 and not calls[1].get('vocab'),calls
    assert calls[1]['words']==['liest'] and [s['id'] for s in calls[1]['sentences']]==[2]
    assert evaluate("App.state.lastStory.story")== 'Ich arbeite heute. Er liest.'
    assert evaluate("App.state.lastStory.title")=='Ein langer Tag'
    assert evaluate("App.state.lastStory.wordTranslations.heute")=='اليوم'
    evaluate("App.state.lastStory.wordDetails={'cached':{grammar:'Test'}}")
    page.click('#storiesEditStoryBtn')
    page.fill('#storiesEditTextarea','Ich arbeite heute. Er schreibt.')
    page.click('#storiesEditSaveBtn')
    page.wait_for_function("App.state.lastStory.wordTranslations.schreibt")
    assert len(calls)==4 and calls[2]==calls[3] and calls[2]['words']==['schreibt'],calls
    assert 'arbeite' not in str(calls[3])
    assert evaluate('App.state.lastStory.wordTranslations.ich')=='أنا'
    assert evaluate('App.state.lastStory.wordDetails.cached.grammar')=='Test'
    assert evaluate('sounds.length')==2
    assert evaluate('App.store.listStories().then(x=>x.length)')==1
    page.click('#storiesEditStoryBtn')
    page.fill('#editStoryTitle','Ein Tag')
    page.click('#storiesEditSaveBtn')
    page.wait_for_function("App.state.lastStory.title==='Ein Tag'")
    assert len(calls)==4
    page.click('#storiesEditStoryBtn')
    page.fill('#storiesEditTextarea','Ich arbeite heute. Er schläft.')
    page.click('#storiesEditSaveBtn')
    page.wait_for_selector('#rxGaps')
    page.wait_for_timeout(1750)
    assert len(calls)==5 and evaluate('App.state.lastStory.sentences[0].native')=='أنا أعمل اليوم.'
    assert evaluate('App.store.listStories().then(x=>x[0].content)')=='Ich arbeite heute. Er schläft.'
    assert evaluate('''async () => {
        const original=App.ai.generateStory;
        let requests=0;
        try {
            App.ai.generateStory=async text=>{if(++requests===1)throw {aiKind:'busy'};return text;};
            return await App.storyWork.generate('Test')==='Test' && requests===2;
        } finally {App.ai.generateStory=original;}
    }''')
    print('PASS manual story, proofreading, partial responses, delta edit, 503 retry, 429 stop, title, audio queue')
    b=io.BytesIO((ROOT/'tests/fixtures/hamsa-test-modern.colpkg').read_bytes())
    with zipfile.ZipFile(b,'a') as z:
        for i in range(6100):z.writestr(str(i+1000),b'aux')
    result=evaluate("""async str=>{
        const pkg=await App.apkg.openPackage(Uint8Array.from(atob(str),x=>x.charCodeAt(0)));
        const report=await App.apkg.convertPackage(pkg,{language:'de',idTag:'bulk'},await App.txio.getLibraryIndex(),[],[]);
        await App.apkg.commitPackage(pkg,report,{});
        return [pkg.zip.entries.length,report.counts.questions,(await App.store.getCards()).filter(c=>c.audioFront).length];
    }""",base64.b64encode(b.getvalue()).decode())
    assert result[0]>6100 and result[1:]==[8,1],result
    print('PASS large modern Anki archive',result)
    evaluate("""()=>{
      App.state.decks=[{id:'p',name:'Deutsch B1-B2 | Sprachinseln'}];App.state.cards=[];
      for(let i=1;i<=40;i++){
        App.state.decks.push({id:'i'+i,parentId:'p',name:'Insel '+i});
        App.state.cards.push({id:'c'+i,source:'apkg',deckId:'i'+i,front:'a',back:'b',srs:App.srs.newState()});
      }
      App.state.cards.push({id:'fromstory',source:'story',deckId:'i1',front:'Test',back:'Test',srs:App.srs.newState()});
      App.state.cards.push({id:'fromai',source:'ai',deckId:'i1',front:'Test',back:'Test',srs:App.srs.newState()});
      App.handlers.setTheme('sage');App.switchView('cards');
    }""")
    page.click('[data-fk-filter=import]')
    page.locator('[data-origin=import] .fk-name').first.click()
    assert page.locator('[data-origin=import] .fk-leaf').count()==40
    assert evaluate("document.querySelector('.fk-branches').scrollHeight>document.querySelector('.fk-branches').clientHeight*4")
    page.fill('#libQuery','Insel 40')
    assert page.locator('.fk-leaf').count()==1
    page.fill('#libQuery','')
    for s in ['ai','story','import']:
        page.click('[data-fk-filter='+s+']')
        assert page.locator('[data-origin]').count()==1
        assert evaluate("document.querySelector('.today-banner [data-open-session]').dataset.source")==s
    for w in [1280,360]:
        page.set_viewport_size(dict(width=w,height=850))
        for v in ['cards','add']:
            evaluate("v=>App.switchView(v)",v)
            if v=='add':
                page.click('.add-tab[data-tab=ai]')
                assert evaluate("getComputedStyle(aiTypeSelect).color!==getComputedStyle(aiTypeSelect).backgroundColor")
            page.wait_for_timeout(300)
            if os.getenv('PREVIEW'):page.screenshot(path='/tmp/u'+str(w)+v+'.png')
            assert evaluate("content.scrollWidth<=content.clientWidth+1"),(w,v)
    assert not errors,errors
    print('PASS source filtering, 40 scrollable branches, search and responsive card creation')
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
