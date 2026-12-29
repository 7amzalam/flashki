from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os
import json

def run(browser,url):
    p=browser.new_page()
    p.set_default_timeout(25000)
    errors=[];calls=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p.add_init_script("window.WebSocket = class { constructor(){throw Error('offline test')} }")
    def mock(route):
        plan=json.loads(route.request.post_data_json['contents'][0]['parts'][0]['text'].split('INPUT_JSON')[-1])
        calls.append(plan)
        obj=dict(sentences=[dict(id=s['id'],native='ترجمة') for s in plan['sentences']],wordTranslations={w:'كلمة' for w in plan['words']})
        route.fulfill(json={'candidates':[{'content':{'parts':[{'text':json.dumps(obj)}]},'finishReason':'STOP'}]})
    p.route('**/*:generateContent*',mock)
    p.goto(url)
    p.wait_for_function("window.App?.timing?.readyMs && App.state.settings && App.state.lastView")
    ev=p.evaluate
    ev("""()=>{App.state.profile={targetLang:'de',nativeLang:'ar',cefrLevel:'B1',name:'Test'};
    App.state.settings.apiKey='';window.sounds=[];App.precache.enqueueStory=st=>sounds.push(st.story);App.switchView('stories');App.handlers.openStoryCreator();}""")
    p.set_input_files('#readerImportFile',dict(name='test.txt',mimeType='text/plain',buffer=b'Ich lese.'))
    p.wait_for_function("App.state.lastStory?.title==='test' && sounds.length")
    assert p.is_visible('#rxGaps')
    assert not calls
    ev("async()=>{App.state.settings.apiKey='mock';await App.storyWork.process(App.state.lastStory)}")
    assert ev("App.state.lastStory.wordTranslations.lese")=='كلمة'
    p.set_input_files('#readerImportFile',dict(name='file.md',mimeType='text/markdown',buffer=b'# Urlaub\n\nIch **fahre** heute. Er liest.'))
    p.wait_for_function("App.state.lastStory?.wordTranslations?.fahre && sounds.length>1")
    assert ev("App.state.lastStory.title")=='Urlaub'
    assert ev("App.state.lastStory.sentences.every(s=>s.native==='ترجمة')")
    assert ev("async()=>!!(await App.store.getStory(App.state.lastStory.id)).meta.wordTranslations.fahre")
    ev("async()=>await App.storyWork.process(App.state.lastStory)")
    assert len(calls)==2,calls
    print('PASS TXT without key, resume, Markdown translation, saved vocabulary, no duplicate requests, audio queue')
    current = json.loads((ROOT / "package.json").read_text())["version"].split(".")
    current[-1] = str(int(current[-1]) + 1)
    next_version = ".".join(current)
    ev("""async(nextVersion)=>{
      const st={id:'legacy18',story:'Das ist ein Buch.',title:'Altes Buch',source:'import',meta:{source:'import'},createdAt:Date.now()};
      await App.store.saveStory({id:st.id,title:st.title,content:st.story,fmt:'txt',source:'import',meta:st.meta,createdAt:st.createdAt});
      window.bridgeCalls=0;
      window.__TAURI__={core:{invoke:async(cmd,args)=>{
        if(cmd==='plugin:updater|check')return {version:nextVersion,rid:12};
        if(cmd==='gemini_generate'){
          bridgeCalls++;
          const plan=JSON.parse(args.prompt.split('INPUT_JSON').pop());
          return {text:JSON.stringify({sentences:plan.sentences.map(s=>({id:s.id,native:'هذا كتاب.'})),
             wordTranslations:Object.fromEntries(plan.words.map(k=>[k,'كلمة']))})};
        }
        throw Error(cmd);
      }}};
      App.state.lastStory=st;App.render.renderStoriesView();
    }""", next_version)
    assert p.is_visible('#swStatus') or ev("!!App.state.lastStory.wordTranslations.buch")
    ev("document.querySelector('#rxGaps').click()")
    p.wait_for_function("App.state.lastStory?.wordTranslations?.buch")
    assert ev("bridgeCalls")==1
    print('PASS old untranslated story, reader resume control, mocked Tauri Gemini response')
    ev("()=>{App.render.renderSettings();App.handlers._internal.checkAppUpdate(true)}")
    p.wait_for_function("version => document.querySelector('#versionNotice').textContent.includes(version)", arg=next_version)
    assert not errors,errors
    print('PASS update notification with mocked Tauri bridge')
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
