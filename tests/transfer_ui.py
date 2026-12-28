from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os
import sqlite3,base64
source=sqlite3.connect(':memory:')
source.executescript("create table cards(id text primary key,front text);insert into cards values ('1','Ärztin'),('2',hex(zeroblob(190000)));")
data=source.serialize()
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web,sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=b.new_page()
    url='http://127.0.0.1:%s/'%web.server_port
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p.goto(url)
    p.wait_for_function('window.App?.timing?.readyMs && App.state.settings')
    p.add_style_tag(content='#onboarding{display:none!important}')
    p.evaluate("""async raw=>{
      App.switchView('settings');
      await App.db.flush();
      localStorage.setItem('flashki_sql_db_v2',raw);
      // The simulated native target still has a live WASM autosave timer. Keep its writes separate from the legacy source.
      const save=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){return save.call(this,k==='flashki_sql_db_v2'?'test.target':k,v);};
      App.db.backend=()=>'tauri';
      App.db._raw.all=async sql=>sql.includes('database_list')?[{name:'main',file:'target'}]:[{n:2}];
      window.chunks=[];window.backups=0;
      window.__TAURI__={core:{invoke:async(cmd,p)=>{
        if(cmd==='backup_database'){backups++;return {ok:backups>1,db_path:'target'};}
        if(cmd!=='legacy_chunk')throw Error(cmd);
        if(backups===2&&p.offset)throw Error('space');
        if(backups===3&&p.finish)throw Error('conflict:cards');
        if(backups===4)chunks.push(p.bytes);
      }}};
      App.migrateLegacy.syncSettingsCard();
    }""",base64.b64encode(data).decode())
    btn=p.locator('#legacyMigrateBtn')
    p.click('#legacyKeepCurrent')
    assert not btn.is_visible()
    assert p.evaluate("backups===0 && localStorage['flashki.keepNativeLibrary']==='1'")
    assert p.evaluate("localStorage['flashki_sql_db_v2']")==base64.b64encode(data).decode()
    p.click('#legacyKeepCurrent')
    btn.click()
    p.wait_for_function("localStorage['flashki.transfer']==='failed'")
    btn.click()
    p.wait_for_function("backups===2&&localStorage['flashki.transfer']==='failed'")
    btn.click()
    p.wait_for_function("backups===3&&localStorage['flashki.transfer']==='failed'")
    assert '(cards)' in p.inner_text('#legacyMigrateStatus')
    p.evaluate("()=>{legacyMigrateBtn.click();legacyMigrateBtn.click()}")
    p.wait_for_function("localStorage['flashki.transfer']==='complete'")
    assert p.evaluate('backups')==4
    assert p.evaluate('chunks.flat().length')==len(data),p.evaluate('chunks.map(c=>c.length)')
    assert p.evaluate("chunks.map(a=>{let s='';for(let i=0;i<a.length;i+=4096)s+=String.fromCharCode(...a.slice(i,i+4096));return s}).join('')===atob(localStorage['flashki_sql_db_v2'])")
    assert p.evaluate("localStorage['flashki_sql_db_v2'].length")==len(base64.b64encode(data))
    print('PASS dismiss, redisplay, conflict, settings button, existing target, backup failure, disk failure, retry, double click, byte count')
    b.close()
