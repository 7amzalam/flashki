"""Live reader during a delayed mock response, followed by pause, reload and offline replay."""
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web,sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=b.new_page(viewport=dict(width=1280,height=820))
    url='http://127.0.0.1:%s/'%web.server_port
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p.add_init_script('window.WebSocket=class {constructor(){throw Error("offline")}}')
    p.goto(url)
    def boot():
        p.wait_for_function('window.App?.timing?.readyMs && App.state.settings')
        p.add_style_tag(content='#onboarding{display:none!important}')
        p.evaluate("""()=>{
          App.state.settings.autoTts=false;App.precache.enqueueStory=()=>{};
          window.calls=[];
          App.ai.storyDelta=async(st,part)=>{
            calls.push(part.sentences[0]?.id);
            if(window.delay&&calls.length===2)await new Promise(r=>window.release=r);
            return {sentences:part.sentences.map(q=>({id:q.id,native:'ترجمة '+q.id})),
              wordTranslations:Object.fromEntries(part.words.map(k=>[k,'كلمة'])),questions:[],vocabulary:[]};
          };
        }""")
    boot()
    p.evaluate("""()=>{App.state.settings.apiKey='mock';window.delay=true;App.switchView('stories');
      return App.storyWork.importText(Array.from({length:100},(_,i)=>'Heute liest Anna das Buch '+i+'.').join(' '),'Buch','txt')}""")
    p.wait_for_function('calls.length===2')
    assert p.evaluate("App.state.lastStory.sentences[0].native==='ترجمة 1' && !App.state.lastStory.sentences.at(-1).native")
    p.select_option('#rxMode','click')
    p.locator('.rx-token').first.click()
    assert p.inner_text('.rx-inline')=='ترجمة 1'
    p.locator('#swStatus summary').click()
    p.locator('#swStatus button').first.click()
    p.evaluate('release()')
    p.wait_for_function("async()=> (await App.store.getStory(App.state.lastStory.id)).meta.work.state==='paused'")
    first=p.evaluate('calls')
    p.evaluate('App.db.flush()')
    p.reload()
    boot()
    p.wait_for_function('App.state.recentStories.length>0')
    p.evaluate("""()=>{App.state.settings.apiKey='mock';App.switchView('stories');App.handlers.openRecentStory(App.state.lastStory.id)}""")
    p.wait_for_selector('#rxGaps')
    assert p.evaluate("calls.length===0 && App.state.lastStory.meta.work.state==='paused'")
    p.click('#rxGaps')
    p.wait_for_function("App.state.lastStory.meta.work.state==='complete'")
    rest=p.evaluate('calls')
    assert rest[0]==first[1] and 1 not in rest,(first,rest)
    p.context.set_offline(True)
    p.select_option('#rxMode','word')
    p.locator('.rx-token').last.click()
    assert 'كلمة' in p.inner_text('.rx-meaning')
    assert p.evaluate('calls')==rest
    p.click('[data-rx=close]')
    p.evaluate("""()=>{const st=App.state.lastStory;st.story='Bank und Bank.';
      st.sentences=[{target:st.story,native:'مصرف ومقعد',overrides:{'bank@1':'مصرف','bank@3':'مقعد'}}];
      App.render.renderStoriesView()}""")
    for pos,meaning in [(0,'مصرف'),(2,'مقعد')]:
        p.locator('.rx-token').nth(pos).click()
        assert meaning in p.inner_text('.rx-meaning')
        p.click('[data-rx=close]')
    assert p.evaluate('calls')==rest
    print('PASS first visible, pause, reopen, resume, offline last word',first,rest)
    b.close()
