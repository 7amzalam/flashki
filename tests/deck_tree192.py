"""Destructive operations are exercised only on a disposable web origin."""
from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(StaticFiles,directory=str(ROOT/'src'))) as web,sync_playwright() as pw:
    threading.Thread(target=web.serve_forever,daemon=True).start()
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    p=b.new_page()
    url='http://127.0.0.1:%s/'%web.server_port
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p.goto(url)
    def ready():
        p.wait_for_function('window.App?.timing?.readyMs && App.state.settings')
        p.add_style_tag(content='#onboarding{display:none!important}')
    ready()
    p.evaluate("""async()=>{
      const db=App.db;
      const sql=[
        "INSERT INTO decks(id,name,parent_id,created_at,updated_at) VALUES ('p','Sprachinseln',NULL,1,1),('s','B1','p',1,1),('t','Wort','s',1,1),('keep','Sprachinseln',NULL,1,1)",
        "INSERT INTO stories(id,content) VALUES ('s','Eine Geschichte')",
        "INSERT INTO cards(id,deck_id,front,back,due_date,created_at,updated_at) VALUES('c1','s','Haus','دار',1,1,1),('c2','t','Arbeit','عمل',1,1,1),('c3','keep','Buch','كتاب',1,1,1),('old','s','alt','قديم',1,1,1)",
        "INSERT INTO meanings(id,deck_id,lemma,created_at,updated_at) SELECT id,deck_id,front,1,1 FROM cards",
        "INSERT INTO questions(id,meaning_id,deck_id,due_date,created_at,updated_at) SELECT id,id,deck_id,1,1,1 FROM cards",
        "INSERT INTO reviews(card_id,deck_id,rating,reviewed_at,reviewed_local_date) VALUES ('c2','t',3,10,'2026-01-01')",
        ...['cards','questions','meanings'].map(t=>"UPDATE "+t+" SET deleted_at=123 WHERE id='old'")
      ];
      await db.runAtomic(sql.map(sql=>({sql})));await db.flush();
      App.state.decks=await App.store.getDecks(); App.state.cards=await App.store.getCards();
      App._hScope.openEditDeck('p');
    }""")
    messages=[]
    def on_confirm(d):
        messages.append(d.message)
        if len(messages)==1:d.dismiss()
        else:d.accept()
    p.on('dialog',on_confirm)
    p.click('#deleteDeckBtn')
    assert p.evaluate("App.state.decks.some(d=>d.id==='p')")
    p.click('#deleteDeckBtn')
    p.wait_for_function("!App.state.decks.some(d=>d.id==='p')",timeout=5000)
    assert len(messages)==2 and 'Sprachinseln' in messages[0] and '2' in messages[0]
    p.evaluate("App.db.flush()")
    p.reload()
    ready()
    assert p.evaluate("""async()=>{
      const [d,c]=await App.store.loadTrash();
      return d.some(x=>x.id==='p')&&!d.some(x=>x.id==='s'||x.id==='t')&&!c.some(x=>x.id==='c2') &&
       App.state.cards.some(x=>x.id==='c3')&&!App.state.cards.some(x=>x.id==='c1'||x.id==='c2')
    }""")
    assert p.evaluate("""async()=>{
      await App.store.restoreDeck('p');
      const [d,c]=await App.store.loadTrash();
      return c.some(x=>x.id==='old') && !c.some(x=>x.id==='c2') &&
       (await App.store.getCards()).filter(x=>['c1','c2','c3'].includes(x.id)).length===3 &&
       (await App.db.get('decks','t')).parentId==='s' &&
       (await App.db._raw.all("SELECT * FROM reviews WHERE card_id='c2'")).length===1
    }""")
    assert p.evaluate("""async()=>{
      const sql=App.db._raw;
      await sql.run("CREATE TRIGGER stop_delete BEFORE UPDATE ON decks WHEN new.id='t' BEGIN SELECT RAISE(ABORT,'test'); END");
      try {await App.store.deleteDeck('p'); return false;} catch(_){}
      await sql.run('DROP TRIGGER stop_delete');
      if((await App.db.get('cards','c1')).deletedAt)return false;
      await App.store.deleteDeck('p');await App.store.purgeDeck('p');
      return !(await sql.all('PRAGMA foreign_key_check')).length &&
       !(await sql.all("SELECT * FROM reviews WHERE card_id='c2'")).length &&
       (await App.db.get('cards','c3')).front==='Buch';
    }""")
    assert p.evaluate("""async()=>{
      await App.store.wipeAll();
      return !(await App.db._raw.all('SELECT * FROM stories')).length &&
       !(await App.db._raw.all('PRAGMA foreign_key_check')).length
    }""")
    print('PASS tree confirmation, cancel, reload, grouped trash, restore, older deleted card, rollback, purge, sibling, wipe')
    b.close()
