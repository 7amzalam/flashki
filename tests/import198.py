"""Reproduce the repeated Nicos root, then import from the tree and from a row."""
import json
import sqlite3
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from perf194 import package
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os


def archive(folder, name, paths):
    folder=folder/Path(name).stem
    folder.mkdir()
    package(folder, len(paths))
    data = folder/f'{len(paths)}.db'
    with sqlite3.connect(data) as db:
        decks = {i:{'name':path} for i,path in enumerate(paths,1)}
        db.execute('UPDATE col SET decks=?', (json.dumps(decks),))
        db.execute('UPDATE cards SET did=id')
        db.execute("UPDATE notes SET guid=?||id, flds=?||id||char(31)||'translation '||id", (name,name))
    dest=folder/name
    with zipfile.ZipFile(dest,'w') as out:
        out.write(data, 'collection.anki2')
        out.writestr('media','{}')
    return str(dest)


with TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web, sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=browser.new_page()
    p.set_default_timeout(12000)
    errors=[]
    p.on('pageerror',lambda error:errors.append(str(error)))
    url=f'http://127.0.0.1:{web.server_port}/'
    p.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
    p.goto(url)
    p.wait_for_function('window.App?.timing?.readyMs')
    p.add_style_tag(content='#onboarding{display:none!important}')
    ev=p.evaluate
    ev("""async()=>{
      const s=App.state;
      s.settings.autoTts=false;s.settings.ttsPrecache=false;
      for(const d of [
        {id:'series',name:'Nicos Weg B1'},
        {id:'work',name:'Arbeit und Ausbildung',parentId:'series'},
        {id:'wrap',name:'Nicos Weg B1',desc:'Anki · Lesson.apkg',parentId:'series'},
        {id:'lang',name:'Meine Muttersprache',parentId:'wrap'},
        {id:'other',name:'Other'},
        {id:'otherLang',name:'Meine Muttersprache',parentId:'other'}])
        await App.store.saveDeck(d);
      for(let i=0;i<33;i++)
        await App.store.saveCard({id:'c'+i,deckId:i<17?'work':'lang',front:'Hallo '+i,back:'مرحبًا',srs:{status:'review',due:Date.now()+86400000}});
      await App.db.put('reviews',{cardId:'c20',deckId:'lang',rating:'good',reviewedAt:Date.now(),reviewedLocalDate:'2026-01-02'});
      s.decks=await App.store.getDecks();s.cards=await App.store.getCards();
      App.switchView('decks');App.library.reveal('wrap');
    }""")
    before=ev("Promise.all(['cards','questions','meanings','reviews'].map(t=>App.db.getAll(t)))")
    assert len(before[0])==33 and len(before[3])==1
    p.click('[data-action=edit-deck][data-id=wrap]')
    p.once('dialog',lambda dialog:dialog.dismiss())
    p.click('#flattenDuplicateDeck')
    assert ev("App.state.decks.some(d=>d.id==='wrap')")
    p.once('dialog',lambda dialog:dialog.accept())
    p.click('#flattenDuplicateDeck')
    p.wait_for_function("App.state.decks.find(d=>d.id==='lang').parentId==='series'")
    assert ev("!App.state.decks.some(d=>d.id==='wrap') && App.state.decks.find(d=>d.id==='work').parentId==='series'")
    assert before==ev("Promise.all(['cards','questions','meanings','reviews'].map(t=>App.db.getAll(t)))")
    ev("App._hScope.openApkgModal()")
    p.click('#apkgParentButton')
    tree=p.locator('#apkgParentTree')
    assert tree.locator('[data-destination=series]').is_visible()
    assert not tree.locator('[data-destination=lang]').is_visible()
    tree.locator('.dest-row:has([data-destination=series]) .dest-arrow').click()
    assert tree.locator('[data-destination=lang]').is_visible()
    assert not tree.locator('[data-destination=otherLang]').is_visible()
    assert p.input_value('#apkgParent')==''
    p.set_viewport_size(dict(width=375,height=750))
    assert ev("document.querySelector('.dest-list').scrollWidth<=document.querySelector('.dest-list').clientWidth")
    if os.getenv('QA_CAPTURE'):
        p.locator('#apkgModal .modal').screenshot(path='/tmp/f198-tree.png')
    tree.locator('[data-destination=lang]').click()
    assert p.input_value('#apkgParent')=='lang'
    p.click('#apkgParentButton')
    tree.locator('[data-destination=series]').click()
    assert p.input_value('#apkgParent')=='series'
    root='Nicos Weg B1'
    file=archive(Path(tmp),'episodes.apkg',[root,root+'::Meine Muttersprache',root+'::Folge 03'])
    p.locator('#apkgFileInput').set_input_files(file)
    p.wait_for_function("App._hScope._apkg.phase==='preview'")
    assert ev("""()=>{
        const r=App._hScope._apkg.rep;
        return r.counts.decksNew===1 && r.deckByDid[1]==='series' && r.deckByDid[2]==='lang' &&
            r.decksPlan.some(d=>d.flashkiName==='Folge 03'&&d.parentId==='series');
    }""")
    p.click('#apkgCommitBtn')
    p.wait_for_function("App._hScope._apkg.phase==='done'")
    assert ev("App.state.cards.filter(c=>c.deckId==='lang').length===17 && App.state.cards.filter(c=>c.deckId==='series').length===1")
    p.click('#apkgUndoBtn')
    p.wait_for_function("App._hScope._apkg.phase==='reverted'")
    assert ev("App.state.decks.some(d=>d.id==='series') && !App.state.decks.some(d=>d.name==='Folge 03')")
    assert before==ev("Promise.all(['cards','questions','meanings','reviews'].map(t=>App.db.getAll(t)))")
    ev("App._hScope.apkgCancel();App.library.reveal('work')")
    with p.expect_file_chooser() as picker:
        p.click('[data-action=import-here][data-id=work]')
    picker.value.set_files(archive(Path(tmp),'another.apkg',[root+'::Arbeit und Ausbildung::Berufe']))
    p.wait_for_function("App._hScope._apkg.phase==='preview'")
    assert ev("App._hScope._apkg.rep.parentDeckId==='work' && App._hScope._apkg.rep.decksPlan.length===1")
    p.click('#apkgCommitBtn')
    p.wait_for_function("App._hScope._apkg.phase==='done'")
    assert ev("App.state.decks.some(d=>d.name==='Berufe' && d.parentId==='work')")
    p.click('#apkgOpenLibrary')
    p.set_viewport_size(dict(width=1280,height=850))
    with p.expect_file_chooser() as picker:
        p.click('[data-action=import-here][data-id=series]')
    picker.value.set_files(archive(Path(tmp),'collection.colpkg',[root+'::Folge 04']))
    p.wait_for_function("App._hScope._colpkg.crep?.parentDeckId==='series'")
    assert ev("App._hScope._colpkg.crep.decksPlan.length===1")
    p.click('#colpkgCommitBtn')
    p.wait_for_function("!App._hScope._colpkg.saving && !!App._hScope._colpkg.snapshot")
    assert ev("App.state.decks.some(d=>d.name==='Folge 04' && d.parentId==='series') && App.state.decks.filter(d=>d.name==='Nicos Weg B1').length===1")
    assert not errors,errors
    print('PASS 33-card repair, history, picker, direct APKG/COLPKG, child reuse, undo, nested destination')
    browser.close()
