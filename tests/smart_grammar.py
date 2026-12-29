"""Verify local grammar rendering, settings and review history in the browser."""
from update15 import StaticFiles, ThreadingHTTPServer, threading, functools, ROOT, sync_playwright, os


FRONT = 'sich interessieren für'
PASSAGE = 'Weil ich mich für Musik interessiere, muss ich heute lernen. Ich habe gestern gearbeitet. Ich stehe um sieben auf.'
INHERITS_COLOR = 'e => getComputedStyle(e).color === getComputedStyle(e.parentElement).color'

with ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(StaticFiles, directory=str(ROOT / 'src'))) as web, sync_playwright() as pw:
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
    page.evaluate("""async ({front, passage}) => {
      await App.store.saveProfile({...App.state.profile,targetLang:'de',nativeLang:'ar',onboardingCompletedAt:1});
      App.state.settings.autoTts=false;
      App.state.settings.ttsPrecache=false;
      await App.store.saveDeck({id:'grammar',name:'Deutsch'});
      await App.store.saveCard({id:'grammar-card',deckId:'grammar',lang:'de',front,back:'يهتم بـ',
        example:passage,srs:App.srs.newState()});
      await App.store.saveStory({id:'grammar-story',title:'Musik',content:passage,meta:{targetLang:'de'}});
      App.state.cards=await App.store.getCards();
      App.state.decks=await App.store.getDecks();
      App.state.meanings=await App.db.getAll('meanings');
      await App.study.start('grammar');
    }""", {'front': FRONT, 'passage': PASSAGE})
    word = page.locator('#wordEl')
    assert word.text_content() == FRONT
    verb = word.locator('[data-de-verb="interessieren"]')
    assert verb.evaluate("e => getComputedStyle(e, '::after').content.includes('Akkusativ')")
    verb.press('Enter')
    details = page.locator('#deVerbInfo')
    assert details.is_visible()
    fields = details.locator('dd').all_text_contents()
    assert {'interessiert sich', 'interessierte sich', 'interessiert', 'haben', 'für + Akkusativ', 'wofür', 'dafür', 'يهتمّ'} <= set(fields), fields
    assert not page.locator('#flashCard').evaluate("e => e.classList.contains('flipped')")
    page.keyboard.press('Escape')
    assert not details.is_visible()

    def set_mode(mode):
        page.evaluate("App.switchView('settings')")
        page.locator('#grammarMode').select_option(mode)

    set_mode('normal')
    page.evaluate("""() => {
      const sample=document.createElement('p');
      sample.id='grammar-sample';
      sample.innerHTML=App.germanColors.html('Der Mann kann lesen.','de');
      document.querySelector('.view[data-view=settings]').append(sample);
    }""")
    sample = page.locator('#grammar-sample')
    assert not sample.locator('.de-der').evaluate(INHERITS_COLOR)
    assert sample.locator('.de-modal').evaluate(INHERITS_COLOR)
    page.locator('#grammarMode').select_option('test')
    assert sample.locator('.de-der').evaluate(INHERITS_COLOR)
    page.locator('#grammarMode').select_option('learning')
    assert not sample.locator('.de-modal').evaluate(INHERITS_COLOR)
    page.locator('.grammar-feature-options summary').click()
    page.locator('[data-de-setting=modal]').uncheck()
    assert sample.locator('.de-modal').evaluate(INHERITS_COLOR)
    assert not sample.locator('.de-der').evaluate(INHERITS_COLOR)
    page.locator('[data-de-setting=modal]').check()

    page.locator('#grammarMode').select_option('progressive')
    page.evaluate("App.study.start('grammar')")
    card = page.locator('#flashCard')

    def expect_stage(stage):
        page.wait_for_function("stage => document.getElementById('flashCard').dataset.deStage === stage", arg=stage)

    def record(*ratings):
        page.evaluate("""async ratings => {
          window.grammarReviewTime ||= Date.now() - 60_000;
          for(const rating of ratings) await App.db.add('reviews', {
            cardId:'grammar-card',deckId:'grammar',rating,ts:++window.grammarReviewTime
          });
          App.render.renderStudyCard();
        }""", ratings)

    expect_stage('1')
    record('good', 'easy', 'good')
    expect_stage('2')
    assert verb.get_attribute('role') is None
    assert not word.locator('.de-reflexive').evaluate(INHERITS_COLOR)
    record('good', 'easy')
    expect_stage('3')
    assert word.locator('.de-reflexive').evaluate(INHERITS_COLOR)
    record('again')
    expect_stage('1')
    assert verb.get_attribute('role') == 'button'
    assert page.evaluate("App.state.cards.find(c=>c.id==='grammar-card').front") == FRONT

    page.evaluate("""async () => {
      const story=await App.store.getStory('grammar-story');
      App.handlers.openRecentStory(story.id,{...story,story:story.content});
    }""")
    page.wait_for_selector('.rx-token')
    source = page.locator('.story-sentence').all_text_contents()
    assert ' '.join(source) == PASSAGE, source
    underlined = page.locator('.rx-token .de-link-subordinate')
    assert underlined.all_text_contents() == ['Weil', 'interessiere']
    assert underlined.evaluate_all("nodes => nodes.every(e => getComputedStyle(e).textDecorationLine === 'underline')")
    assert page.locator('.rx-token .de-auxiliary').text_content() == 'habe'
    assert page.locator('.rx-token .de-prefix').text_content() == 'auf'
    page.locator('.rx-token [data-de-verb="interessieren"]').click()
    assert details.is_visible()
    assert page.locator('#deVerbTranslate').is_visible()
    assert not errors, errors
    print('PASS smart grammar, verb popover, independent controls, progressive review history, and local reader')
    browser.close()
