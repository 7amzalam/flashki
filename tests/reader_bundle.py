"""Flashki 1.13.13 regression checks. Requires Python Playwright and Chromium.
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
    page.set_default_timeout(20000)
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
    import json
    from tempfile import gettempdir
    calls=[]
    first='Er sitzt auf der Bank.'
    second='Die Bank gibt ihm Geld.'
    third='Er trifft Dr. Müller.'
    pairs=[dict(id=1,target=first,native='يجلس على المقعد.'),
           dict(id=2,target=second,native='يعطيه المصرف مالاً.',overrides={'bank':'مصرف'}),
           dict(id=3,target=third,native='يقابل الدكتور مولر.')]
    story=dict(title="Ein wichtiger Tag im Büro",story=first+' '+second+'\n\n'+third,sentences=pairs,
      wordTranslations=dict(er='هو',sitzt='يجلس',auf='على',der='أداة تعريف',bank='مقعد',die='الـ',gibt='يعطي',ihm='له',geld='مال',trifft='يقابل',dr='دكتور',müller='مولر'),
      questions=[dict(kind='idea',q='Worum geht es in der Geschichte?',goal='الفكرة',accept=['الرجل'],evidencePara=1),
      dict(kind='detail',q='Wen trifft er?',goal='الشخص',accept=['مولر'],evidencePara=2)])
    def provider(route):
        calls.append(route.request.post_data_json['contents'][0]['parts'][0]['text'])
        response=story if len(calls)==1 else {'wordTranslations':{'geld':'مال'}}
        route.fulfill(json={'candidates':[{'content':{'parts':[{'text':json.dumps(response)}]},'finishReason':'STOP'}]})
    page.route('**/*:generateContent*',provider)
    evaluate("""() => {App.state.settings.apiKey='only-a-mock';App.switchView('stories');App.handlers.openStoryCreator?.();}""")
    if not page.is_visible('#storiesPromptInput'):page.click('#quickAddBtn')
    page.fill('#storiesPromptInput','Ein Tag in der Stadt')
    page.click('#storiesDoGenerateBtn')
    page.wait_for_selector('.rx-token')
    assert len(calls)==1 and 'overrides' in calls[0]
    assert not page.is_visible('#rxGaps')
    page.select_option('#rxMode','word')
    for idx,meaning in enumerate(['مقعد','مصرف']):
        page.locator('.rx-token:text-is("Bank")').nth(idx).click()
        assert meaning in page.inner_text('.rx-meaning')
        page.click('[data-rx=close]')
    page.select_option('#rxMode','click')
    page.locator('.rx-token:text-is("Müller")').click()
    assert page.inner_text('.rx-inline')==pairs[2]['native']
    page.select_option('#rxMode','paragraph')
    page.locator('.rx-token').first.click()
    assert page.inner_text('.rx-inline')=='يجلس على المقعد. يعطيه المصرف مالاً.'
    page.click('#rxFavorite')
    page.wait_for_timeout(250)
    evaluate('App.db.flush()')
    page.reload()
    boot()
    page.wait_for_function('App.state.recentStories.length > 0')
    evaluate("App.handlers.openRecentStory(App.state.recentStories[0].id)")
    page.select_option('#rxMode','word')
    page.locator('.rx-token:text-is("Bank")').last.click()
    assert 'مصرف' in page.inner_text('.rx-meaning')
    page.click('[data-rx=close]')
    assert page.get_attribute('#rxFavorite','aria-pressed')=='true'
    assert len(calls)==1
    assert evaluate('App.state.lastStory.meta.questions.questions.length')==2
    evaluate("""()=>{App.state.settings.apiKey='only-a-mock';delete App.state.lastStory.wordTranslations.geld;App.render.renderStoriesView()}""")
    page.locator('.rx-token:text-is("Geld")').first.click()
    page.click('[data-rx=close]')
    assert len(calls)==1 and page.is_visible('#rxGaps')
    page.click('#rxGaps')
    page.wait_for_function('App.state.lastStory.wordTranslations.geld')
    assert len(calls)==2
    page.click('#storyHistory')
    page.click('#rxShelf')
    page.click('[data-tab="1"]')
    page.click('.rx-shelf section button')
    page.keyboard.press('Control+k')
    page.fill('.rx-shelf input','Büro')
    page.click('.rx-shelf section button')
    for theme in ['stone','sage','light','dark','sand']:
        page.click('#readerGearBtn')
        page.click('#rxThemes [data-set-theme="'+theme+'"]')
        assert evaluate('document.body.classList.contains("'+theme+'")')
        if page.is_visible('#readerPanel'):page.click('#readerGearBtn')
    evaluate("""()=>{const s=App.state.lastStory;s.story=Array(20).fill(s.story).join('\\n\\n');s.sentences=Array(20).fill(s.sentences).flat();App.render.renderStoriesView();}""")
    print('checking screen widths')
    for w in [1366,390,360,768,1024,1920]:
        page.set_viewport_size(dict(width=w,height=810))
        evaluate("content.scrollTop=0")
        page.wait_for_timeout(200)
        rect=evaluate("""()=>{const t=document.querySelector('.topbar');return [t.scrollWidth,t.clientWidth,t.getBoundingClientRect().bottom,content.getBoundingClientRect().top,content.scrollWidth,content.clientWidth]}""")
        print(w,rect)
        if os.getenv('PREVIEW'):page.screenshot(path=gettempdir()+'/reader'+str(w)+'.png')
        assert rect[0]<=rect[1]+1 and rect[2]<=rect[3]+1 and rect[4]<=rect[5]+1
        evaluate('content.scrollTop=380')
        page.wait_for_timeout(100)
        assert evaluate('content.scrollTop>0 && document.querySelector(".fk-tools").getBoundingClientRect().bottom<=content.getBoundingClientRect().top')
    page.click('#storyHome')
    evaluate("App.switchView('add')")
    page.click('#rxGerman button:text-is("der")')
    page.click('#rxGerman button:text-is("Ü")')
    assert page.input_value('#frontInput')=='der Ü'
    assert not errors,errors
    print('PASS: story bundle, contextual words, questions, reopen, explicit repair, favorites, palette, tools, German keyboard')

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
