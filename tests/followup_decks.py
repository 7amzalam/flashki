"""A due leaf wakes in place, and APKG import can append inside an existing tree."""
from pathlib import Path
from tempfile import TemporaryDirectory
from perf194 import package
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os

with TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web, sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=browser.new_page()
    url=f'http://127.0.0.1:{web.server_port}/'
    p.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
    p.goto(url)
    p.wait_for_function('window.App?.timing?.readyMs')
    p.add_style_tag(content='#onboarding{display:none!important}')
    p.evaluate("""async()=>{
      const s=App.state;
      s.settings.algo='sm2';s.settings.autoTts=false;s.settings.ttsPrecache=false;
      for(const d of [{id:'series',name:'Nicos Weg'},{id:'completed',name:'Folge 01',parentId:'series'},{id:'standalone',name:'Standalone'}])
        await App.store.saveDeck(d);
      s.decks=await App.store.getDecks();
      const now=Date.now();
      s.cards=[
        {id:'c',deckId:'completed',front:'Hallo',back:'مرحبًا',srs:{status:'review',due:now+3500}},
        {id:'s',deckId:'standalone',front:'Tschüss',back:'وداعًا',srs:{status:'review',due:now+3600000}}
      ];
      App.switchView('decks');
      document.querySelector('.personal-trees details').open=true;
    }""")
    parent=p.locator('.personal-trees summary .fk-play')
    leaf=p.locator('.personal-trees .fk-leaf [data-deck=completed]')
    assert parent.is_enabled()
    assert leaf.is_enabled()
    assert leaf.locator('xpath=../..').evaluate("el=>el.classList.contains('fk-review-waiting')")
    assert p.locator('[data-deck=standalone].fk-play').is_enabled()
    p.wait_for_function("!document.querySelector('.personal-trees .fk-leaf [data-deck=completed]').closest('.fk-row').classList.contains('fk-review-waiting')")
    assert p.locator('.personal-trees details').first.get_attribute('open') is not None
    p.evaluate('App._hScope.openApkgModal()')
    p.click('#apkgParentButton')
    p.click('#apkgParentTree [data-destination="series"]')
    p.locator('#apkgFileInput').set_input_files(str(package(Path(tmp),12)))
    p.wait_for_function("App._hScope._apkg.phase==='preview'")
    assert p.evaluate("App._hScope._apkg.rep.decksPlan.some(d=>d.parentId==='series')")
    p.click('#apkgCommitBtn')
    p.wait_for_function("App._hScope._apkg.phase==='done'")
    assert p.evaluate("App.state.decks.some(d=>d.id!=='completed'&&d.parentId==='series')")
    assert p.evaluate("App.state.decks.some(d=>d.id==='completed'&&d.parentId==='series')")
    p.evaluate("App._hScope.apkgCancel();App._hScope.openColpkgModal()")
    p.click('#colpkgParentButton')
    p.click('#colpkgParentTree [data-destination="series"]')
    archive=package(Path(tmp),10)
    p.locator('#colpkgFileInput').set_input_files(dict(name='Folge 02.colpkg',
        mimeType='application/zip',buffer=archive.read_bytes()))
    p.click('#colpkgInspectBtn')
    p.wait_for_function("App._hScope._colpkg.crep?.parentDeckId==='series'")
    assert p.evaluate("App._hScope._colpkg.crep.decksPlan.some(d=>d.parentId==='series')")
    p.click('#colpkgParentButton')
    p.click('#colpkgParentTree [data-destination=""]')
    assert not p.locator('#colpkgCommitBtn').is_visible()
    p.click('#colpkgParentButton')
    p.click('#colpkgParentTree [data-destination="series"]')
    p.click('#colpkgInspectBtn')
    p.wait_for_function("App._hScope._colpkg.crep?.parentDeckId==='series'")
    p.click('#colpkgCommitBtn')
    p.wait_for_function("!App._hScope._colpkg.saving && !!App._hScope._colpkg.snapshot")
    # This second archive contains the same ten paths as the first.
    assert p.evaluate("""()=>{
      const snapshot=App._hScope._colpkg.snapshot;
      const branch=App.store.deckBranch(App.state.decks,'series');
      return !snapshot.createdDeckIds.length && snapshot.createdQuestionIds.length===10 &&
        snapshot.createdQuestionIds.every(id=>App.state.cards.some(c=>c.id===id&&branch.has(c.deckId))) &&
        App.state.decks.filter(d=>d.name==='Sprache' && d.parentId==='series').length===1;
    }""")
    print('PASS due leaf, enabled parent, automatic unlock, and APKG/COLPKG placement')
    browser.close()
