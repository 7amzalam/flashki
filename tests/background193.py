"""Offline recovery, priority and desktop update guard, with no external requests."""
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web,sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=b.new_page(viewport=dict(width=1170,height=780))
    p.set_default_timeout(12000)
    url='http://127.0.0.1:%s/'%web.server_port
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p.add_init_script('window.WebSocket=class {constructor(){throw Error("offline test")}}')
    errors=[]
    p.on('pageerror',lambda e: errors.append(str(e)))
    ev=p.evaluate
    def boot():
        p.goto(url)
        p.wait_for_function('window.App?.timing?.readyMs && App.state.settings')
        p.add_style_tag(content='#onboarding{display:none!important}')
        ev("""()=>{
          App.state.settings.autoTts=false;App.precache.enqueueStory=()=>{};
          window.calls=[];window.hold=false;window.delta=App.ai.storyDelta;
          App.ai.storyDelta=async(st,part)=>{
            calls.push([st.id,part.sentences.map(q=>q.id),part.words]);
            if(hold)await new Promise(r=>window.release=r);
            return {sentences:part.sentences.map(q=>({id:q.id,native:'ترجمة '+q.id})),
              wordTranslations:Object.fromEntries(part.words.map(k=>[k,'كلمة'])),questions:[],vocabulary:[]};
          };
          App.state.settings.apiKey='mock';
        }""")
    boot()
    ev("""()=>{App.switchView('stories');App.handlers.openStoryCreator();window.hold=true}""")
    text='\n\n'.join('Anna besucht das Haus Nummer '+str(i)+'.' for i in range(1,202))
    p.set_input_files('#readerImportFile',dict(name='Anna.txt',mimeType='text/plain',buffer=text.encode()))
    p.wait_for_function('calls.length===1 && !!window.release')
    ev("()=>{window.anna=App.state.lastStory.id;document.querySelector('[data-si=\"156\"]').scrollIntoView({block:'center'})}")
    p.wait_for_timeout(600)
    ev("()=>{hold=false;release()}")
    p.wait_for_function("App.state.lastStory.meta.work.state==='complete'")
    ids=ev("calls.map(c=>c[1])")
    print('batch starts', [x[0] for x in ids],flush=True)
    assert ids[0][0]==1 and 157 in ids[1] and sorted(sum(ids,[]))==list(range(1,202))
    ev("()=>{calls=[];Object.defineProperty(navigator,'onLine',{value:false,configurable:true})}")
    ev(r"""async()=>{
      await App.storyWork.importText('Ich wohne in Berlin.','Berlin','txt');
      window.first=App.state.lastStory.id;
      await App.storyWork.importText('# Urlaub\n\nEr **fährt** morgen.','Urlaub','md');
      window.second=App.state.lastStory.id;
      App.switchView('home');
    }""")
    p.wait_for_function("async()=> (await App.store.getStory(second)).meta.work.state==='waiting'")
    assert ev('!calls.length')
    ev("()=>{delete navigator.onLine;window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('online'))}")
    p.wait_for_function("async()=> (await App.store.getStory(first)).meta.work.state==='complete'&&(await App.store.getStory(second)).meta.work.state==='complete'")
    assert ev("calls.length===2 && App.state.lastView==='home'")
    print('PASS scrolling ahead, background TXT / Markdown, two queued stories offline, no duplicates',flush=True)
    ev(r"""async()=>{
      for(const [id,state] of [['paused','paused'],['cancelled','cancelled'],['broken','failed'],['crash','processing'],['stop','failed']]){
        const work={state,reason:'',recoveryTried:id==='stop'};
        const meta={workSource:'import',work,bundled:true,sentences:[{target:'Ein Buch.',native:'كتاب'},{target:'Ich lese.',native:''}],wordTranslations:{ein:'أداة',buch:'كتاب',ich:'أنا'}};
        await App.store.saveStory({id,title:id,content:'Ein Buch. Ich lese.',source:'import',meta});
      }
      await App.db.flush();
    }""")
    boot()
    p.wait_for_function("async()=> (await App.store.getStory('broken')).meta.work.state==='complete'&&(await App.store.getStory('crash')).meta.work.state==='complete'")
    ev("App.storyWork.recover()")
    assert ev("calls.length===2&&calls.every(c=>c[1].join(',')==='2'&&c[2].join(',')==='lese')")
    assert ev("async()=> (await App.store.getStory('broken')).meta.sentences[0].native==='كتاب'")
    print('PASS relaunch from home, previous failure, crash, skip paused/cancelled/exhausted, gaps only',flush=True)
    ev("""()=>{
      App.switchView('settings');
      window.apiLog=[];App.ai.storyDelta=delta;
      window.__TAURI__={core:{invoke:async(cmd,payload)=>{
        if(cmd==='plugin:updater|check')return window.noUpdate?null:{version:'9.0.0',rid:12};
        if(cmd==='gemini_generate'){
          apiLog.push(payload.model);
          if(apiLog.length===1)throw Error('HTTP 404: model not found');
          const q=JSON.parse(payload.prompt.split('INPUT_JSON').pop());
          return {text:JSON.stringify({requestId:q.requestId,sentences:q.sentences.map(x=>({id:x.id,native:'ترجمة'})),wordTranslations:Object.fromEntries(q.words.map(w=>[w,'كلمة']))})};
        }
        throw Error(cmd);
      }}};
      App.aiModels.candidatesFor=()=>({fromList:true,chain:['gemini-custom-pro','gemini-3.5-flash','gemini-3.1-flash-lite']});
      App.aiModels.onModelNotFound=()=>{};
      App.state.settings.model='gemini-custom-pro';
      App.state.settings.modelMode='manual';
    }""")
    ev(r"""async()=>{const r=await App.store.getStory('stop'); await App.storyWork.process({...r,...r.meta,story:r.content});}""")
    assert ev("apiLog")==['gemini-3.1-flash-lite','gemini-3.5-flash'],ev('apiLog')
    assert ev("App.state.settings.model==='gemini-custom-pro'&&App.state.settings.modelMode==='manual'")
    ev("""()=>{App.render.renderSettings();noUpdate=true;App.handlers._internal.checkAppUpdate(true)}""")
    p.wait_for_function("!document.querySelector('#checkUpdateBtn').disabled")
    assert not p.is_visible('#startupUpdate')
    ev("""()=>{noUpdate=false;App.handlers._internal.checkAppUpdate(true)}""")
    p.wait_for_selector('#startupUpdate[open]')
    assert '9.0.0' in p.inner_text('#startupUpdate')
    ev("""()=>{window.events=[];App.vault.before=async()=>{events.push('backup');throw Error('Storage')};}""")
    p.click('#startupInstall')
    p.wait_for_function("document.querySelector('#startupUpdateStatus').textContent==='Storage'")
    assert ev('events')==['backup']
    p.click('#startupLater')
    ev('App.handlers._internal.checkAppUpdate(true)')
    p.wait_for_function("!document.querySelector('#checkUpdateBtn').disabled")
    assert not p.is_visible('#startupUpdate')
    ev("""()=>{
      App.vault.before=async()=>events.push('backup');
      window.__TAURI__.core.Channel=class {};
      window.__TAURI__.core.invoke=async(cmd,p)=>{
        if(cmd==='plugin:updater|download_and_install')events.push('install');
        else if(cmd==='restart_app')events.push('restart');
      };
      document.querySelector('#installUpdateBtn').click();
    }""")
    p.wait_for_function("events.includes('restart')")
    assert ev("events.join(',')")=='backup,backup,install,restart'
    assert not errors,errors
    print('PASS dedicated model, fallback, no update, modal, backup failure, dismiss, single alert, settings install')
    for platform in ('deb','rpm','android'):
        p.reload()
        p.wait_for_function('window.App?.timing?.readyMs && App.state.settings')
        ev("""type=>{
          window.events=[];
          if(type==='android'){
            window.FlashkiAndroid={getAppInfo:()=>JSON.stringify({version:'1.19.9'})};
            App.androidHttp={get:async url=>({status:200,body:JSON.stringify({version:'1.19.10'})})};
          }else{
            window.__TAURI__={app:{getBundleType:async()=>type},core:{invoke:async(cmd,p)=>{
              if(cmd==='plugin:updater|check')return {version:'1.19.10'};
              events.push([cmd,p.url]);
            }}};
          }
          App.render.renderSettings();
          App.handlers._internal.checkAppUpdate(true)
        }""",platform)
        p.wait_for_selector('#startupUpdate[open]')
        assert ev("App.updateUI.manual() && document.querySelector('#startupInstall').textContent===App.t('downloadAppSub')")
        if platform!='android':
            p.click('#startupInstall')
            assert ev('events')==[['plugin:opener|open_url','https://github.com/7amzalam/flashki/releases/tag/v1.19.10']]
        p.click('#startupLater')
        if platform=='android':
            ev("""()=>{App.androidHttp.get=async()=>({status:200,body:'{"version":"1.19.8"}'});App.handlers._internal.checkAppUpdate(true)}""")
            p.wait_for_function("!document.querySelector('#checkUpdateBtn').disabled")
            assert not ev('App.updateUI.pending()')
    assert not errors,errors
    print('PASS package link DEB / RPM, Android newer-only notice')
    b.close()
