"""Offline DOM, SQLite WASM, settings persistence and review invariants."""
from update15 import StaticFiles, ThreadingHTTPServer, threading, functools, ROOT, sync_playwright, os

with ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(StaticFiles, directory=str(ROOT/'src'))) as web, sync_playwright() as pw:
    threading.Thread(target=web.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    page = browser.new_page(viewport={'width': 1280, 'height': 850})
    url = f'http://127.0.0.1:{web.server_port}/'
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url)
    page.wait_for_function('window.App?.timing?.readyMs')
    page.add_style_tag(content='#onboarding {display:none!important}')
    page.evaluate("""async()=>{
      await App.store.saveProfile({...App.state.profile,targetLang:'de',nativeLang:'ar',onboardingCompletedAt:1});
      App.state.settings.autoTts=false;
      App.state.settings.ttsPrecache=false;
      await App.store.saveDeck({id:'grammar',name:'Deutsch'});
      const card=await App.store.saveCard({id:'grammar-card',deckId:'grammar',lang:'de',
        front:'sich interessieren für',back:'يهتم بـ',example:'Ich interessiere mich für Technik.',
        exampleTranslation:'أنا مهتم بالتقنية',srs:App.srs.newState()});
      App.state.cards=await App.store.getCards();
      App.state.decks=await App.store.getDecks();
      App.state.meanings=await App.db.getAll('meanings');
      App.state.meanings.find(m=>m.id===card.meaningId).examples.push({
        text:'Ich rufe meinen Freund an.',translation:'أتصل بصديقي',lang:'de'
      });
      window.cancelCount=0;
      App.tts.cancel=()=>cancelCount++;
      await App.study.start('grammar');
    }""")
    page.wait_for_selector('#deToggle')
    assert page.locator('#wordEl .de-reflexive').text_content() == 'sich'
    assert page.locator('#wordEl .de-preposition').text_content() == 'für'
    page.evaluate("document.getElementById('flashCard').classList.add('flipped')")
    page.locator('#exTrToggle').click()
    assert page.locator('#exampleTranslation').is_visible()
    assert page.locator('#exampleEl .de-reflexive').text_content() == 'mich'
    assert page.locator('#exampleEl .de-preposition').text_content() == 'für'
    assert page.locator('#moreExamples .de-prefix').text_content() == 'an'
    assert 'für + Akkusativ' in page.locator('#deCases').text_content()
    retained = page.evaluate("[App.state.session.idx,App.state.session.cardShownAt,cancelCount]")
    page.locator('#deToggle').click()
    assert page.locator('#deToggle').get_attribute('aria-pressed') == 'false'
    assert page.locator('#flashCard').evaluate("e => e.classList.contains('flipped')")
    assert page.locator('#exampleTranslation').is_visible()
    assert retained == page.evaluate("[App.state.session.idx,App.state.session.cardShownAt,cancelCount]")
    assert page.locator('#exampleEl .de-reflexive').evaluate("e => getComputedStyle(e).color===getComputedStyle(e.parentElement).color")
    assert page.locator('#deCases').evaluate("e => getComputedStyle(e).visibility==='hidden'")
    page.evaluate("App.db.flush()")
    page.reload()
    page.wait_for_function('window.App?.timing?.readyMs')
    page.locator('.nav-item[data-view=settings]').click()
    assert not page.locator('#germanColors').is_checked()
    page.locator('#germanColors').check()
    page.wait_for_function("!document.body.classList.contains('de-colors-off')")
    page.locator('.nav-item[data-view=stats]').click()
    page.wait_for_selector('#statsOverview .empty-state')
    assert page.locator('.nav-item.active').get_attribute('data-view') == 'stats'
    page.locator('#stats-tab-weakness').click()
    assert page.locator('#lrWeakness [data-lr=errors]').is_visible()
    page.locator('#stats-tab-training').click()
    assert page.locator('#lrTraining [data-lr=write]').is_visible()
    page.locator('#stats-tab-training').press('Home')
    assert page.locator('#stats-tab-overview').get_attribute('aria-selected') == 'true'
    for lang in ['ar','en','de','es','fa','fr','tr','ur']:
        page.evaluate("lang=>App.i18n.applyLang(lang)", lang)
        assert page.locator('#stats-tab-training').text_content() != 'statsTrainingTab'
    for width in [360, 768, 1280]:
        page.set_viewport_size({'width':width,'height':850})
        assert page.locator('#content').evaluate('e=>e.scrollWidth<=e.clientWidth+1'), width
    page.evaluate("""async()=>{
      await App.study.start('grammar');
      App.state.session.dir='reverse';App.render.renderStudyCard();
    }""")
    assert page.locator('#wordEl').text_content() == 'يهتم بـ'
    assert not page.locator('#wordEl .de-hint').count()
    assert page.locator('#backWordEl .de-reflexive').text_content() == 'sich'
    assert page.evaluate("App.state.cards.find(c=>c.id==='grammar-card').front") == 'sich interessieren für'
    assert not errors, errors
    print('PASS German review, extra examples, reverse, flip/translation/audio invariants, persisted toggle, stats tabs, locales and responsive layout')
    browser.close()
