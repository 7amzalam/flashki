"""Public GitHub Pages site. Exercise the real UI with isolated release fixtures."""
import functools
import threading
import os
from update15 import StaticFiles, ROOT, ThreadingHTTPServer, sync_playwright


def listing(v, names):
    tag = 'v' + v
    prefix = 'https://github.com/7amzalam/flashki/releases/download/' + tag + '/'
    return dict(tag_name=tag, prerelease=False, draft=False, published_at='2026-12-28T12:00:00Z',
                assets=[dict(name=n, size=12576890, state='uploaded', browser_download_url=prefix+n) for n in names])


def run(browser, url):
    names = {
        'windows': ['Flashki_1.20.0_x64_en-US.msi', 'Flashki_1.20.0_x64-setup.exe'],
        'android': ['flashki-android-v1.20.0.apk'],
        'macos': ['Flashki_1.20.0_universal_preview.dmg'],
        'linux': ['Flashki_1.20.0_amd64.AppImage', 'Flashki_1.20.0_amd64.deb', 'Flashki-1.20.0-1.x86_64.rpm'],
    }
    data = listing('1.20.0', sum(names.values(), []) +
                   ['wrong_arm64.deb','Flashki_1.18.0_universal.dmg','app.exe.sig','Flashki.app.tar.gz','Flashki_1.20.0_x64.dmg'])
    data['assets'].append(dict(name='fake.msi',state='uploaded',size=123,browser_download_url='https://example.com/a.msi'))
    old = listing('1.18.0',['Flashki_1.18.0_universal.dmg','Flashki_1.18.0_universal_preview.dmg'])
    responses = [old, data, None, dict(data,prerelease=True),dict(data,draft=True),data]
    page = browser.new_page(viewport=dict(width=390,height=844),reduced_motion='reduce',locale='ar-MA')
    errors = []
    page.set_default_timeout(12000)
    page.on('pageerror',lambda e: errors.append(str(e)))

    def route(r):
        if r.request.url.startswith(url.removesuffix('demo/')):
            r.continue_()
        elif r.request.url == 'https://api.github.com/repos/7amzalam/flashki/releases/latest':
            result = responses.pop(0)
            if result is None:
                r.fulfill(status=403,json={})
            else:
                r.fulfill(json=result)
        else:
            r.abort()

    page.route('**/*',route)
    page.goto(url)
    assert page.evaluate('[...document.images].every(x=>x.naturalWidth>0)')
    assert page.evaluate('[...document.querySelectorAll(\'a[href^="#"]\')].every(a=>document.getElementById(a.hash.slice(1)))')
    page.wait_for_function('releaseMeta.innerText.includes("v1.18.0")')
    page.click('[data-platform=macos]')
    assert page.locator('#downloadAssets a').first.get_attribute('href').endswith('_universal.dmg')
    page.click('#retryRelease')
    page.wait_for_function('releaseMeta.innerText.includes("v1.20.0")')
    for platform, expected in names.items():
        page.click(f'[data-platform={platform}]')
        links = page.locator('#downloadAssets a').evaluate_all('els=>els.map(e=>e.href)')
        assert links == ['https://github.com/7amzalam/flashki/releases/download/v1.20.0/'+n for n in expected], links
    for _ in range(3):
        page.click('#retryRelease')
        page.wait_for_function('!retryRelease.hidden && !document.querySelector(".asset-filename")')
        assert page.locator('#downloadAssets a').get_attribute('href').endswith('/releases/latest')
        page.click('#langToggle')
        assert page.locator('#downloadAssets a').get_attribute('href').endswith('/releases/latest')
        page.click('#langToggle')
    page.click('#retryRelease')
    page.wait_for_selector('.asset-filename')
    assert not responses
    page.click('#mobileMenuBtn')
    page.click('#navLinks a[href="#faq"]')
    assert page.locator('#mobileMenuBtn').get_attribute('aria-expanded')=='false'
    for word in ('angst','abteilung','vorstellen'):
        page.click('[data-stage=read]')
        page.locator('[data-word='+word+']').first.click()
        meaning=page.inner_text('#inspectorMeaning')
        page.click('[data-save-word]')
        page.click('#flipCardBtn')
        assert page.inner_text('#cardMeaning')==meaning
        page.click('#langToggle')
        assert page.inner_text('#cardMeaning')!=meaning
        page.click('#langToggle')
        page.click('.grade-good')
        page.click('#restartReviewBtn')
        page.click('[data-stage=review]')
        assert page.is_visible('#flipCardBtn') and not page.is_visible('#reviewFinished')
    for lang in ['ar','en']:
        if lang=='en':
            page.click('#langToggle')
        assert page.get_attribute('html','dir') == ('rtl' if lang=='ar' else 'ltr')
        for theme in ['light','dark']:
            if page.get_attribute('html','data-theme')!=theme:
                page.click('#themeToggle')
            assert page.get_attribute('html','data-theme')==theme
            for w in [320,360,390,768,910,1024,1130,1366,1920]:
                page.set_viewport_size(dict(width=w,height=810))
                for stage in ['read','inspect','review']:
                    page.evaluate("(s)=>document.querySelector('[data-stage='+s+']').click()",stage)
                    if stage=='review' and page.is_visible('#flipCardBtn'):
                        page.evaluate('flipCardBtn.click()')
                    checks=page.evaluate("""()=>[document.documentElement.scrollWidth,
                        ...[...document.querySelectorAll('.stage-tabs,.nav-inner,.stage-panel.active,.studio-stage,.reader-story,.review-wrap,.asset-row,.flashcard,.platform-tabs,.section-inner,.brand,.nav-actions,.feature-copy')]
                        .filter(el=>el.clientWidth && el.scrollWidth-el.clientWidth>3)
                        .map(e=>[e.className,e.scrollWidth,e.clientWidth])]""")
                    assert checks==[w],(lang,theme,w,stage,checks)
    assert not errors,errors
    page.close()
    print('PASS 108 views, word journey, languages, menu, all seven downloads, fallback and retry')


if __name__ == '__main__':
    handler=functools.partial(StaticFiles,directory=str(ROOT))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server,sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        try:
            run(browser,'http://127.0.0.1:%s/demo/' % server.server_port)
        finally:
            browser.close()
            server.shutdown()
