from update15 import StaticFiles,ThreadingHTTPServer,threading,functools,ROOT,sync_playwright,os

def run(browser,url):
    page=browser.new_page(viewport=dict(width=1360,height=820))
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    tags=['v1.18.0','v1.20.0',None,'v1.20.0']
    def api(route):
        tag=tags.pop(0)
        preview=not tags
        if not tag:
            route.fulfill(status=403,json={})
            return
        names=['app_arm64.deb','app_x64.exe','app_amd64.deb','app_x64.AppImage','app_x64.exe.sig','broken.msi']
        if tag=='v1.20.0':names+=['app.msi','Flashki_1.20.0_universal.dmg']+['app.apk','app.rpm','Flashki_1.19.2_universal.dmg','Flashki.app.tar.gz','Flashki_1.19.2_x64.dmg','Flashki_1.18.0_universal.dmg']
        if preview:names=[n.replace('_universal.dmg','_universal_preview.dmg') for n in names]
        assets=[dict(name=n,size=67890,state='uploaded',browser_download_url=('https://example.com' if n=='broken.msi' else 'https://github.com/7amzalam/flashki/releases/download/'+tag+'/'+n)) for n in names]
        route.fulfill(json=dict(tag_name=tag,assets=assets))
    page.route('https://api.github.com/**',api)
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.fallback() if 'api.github.com' in r.request.url else r.abort())
    page.goto(url)
    page.wait_for_function('fkRelVersion.textContent==="v1.18.0"')
    assert page.locator('.brand-icon').count()==2
    assert page.locator('a[id^=dl][title]').count()==3
    for id in ['dlWinMsi','dlMacDmg','dlAndApk','dlLinRpm']:
        assert page.locator('#'+id).get_attribute('href').endswith('/latest')
    page.click('#flipBtn')
    assert page.inner_text('#fcTranslation')=='الشقة'
    page.select_option('#langSelect','de')
    assert page.inner_text('#fcTranslation')=='Die Wohnung'
    page.locator('.rate-btn').first.click()
    page.wait_for_function('fcFrontWord.textContent.includes("Apfel")')
    page.click('#fkRelRetry')
    page.wait_for_function('fkRelVersion.textContent==="v1.20.0"')
    assert page.locator('#dlMacDmg').get_attribute('href').endswith('Flashki_1.20.0_universal.dmg')
    assert page.locator('a[id^=dl][href*="/v1.20.0/"]').count()==7
    for lang in ['ar','en','de','fr','es','tr','fa','ur']:
        page.select_option('#langSelect',lang)
        assert '1.19.2' not in page.inner_text('body')
        for w in [320,360,390,768,1024,1280,1920]:
            page.set_viewport_size(dict(width=w,height=810))
            for theme in ['cream','sage','dark','slate','sand']:
                page.evaluate('t=>document.querySelector("[data-set-theme="+t+"]").click()',theme)
                assert page.evaluate("""()=>document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('.nav-actions a,.nav-actions select,.theme-dot')].every(e=>{let b=e.getBoundingClientRect();return b.left>=-1&&b.right<=innerWidth+1&&b.width>0})"""),(lang,w,theme,page.evaluate("""()=>[document.documentElement.scrollWidth,...[...document.querySelectorAll('.nav-actions *,main *,section *,footer *')].filter(e=>{let b=e.getBoundingClientRect();return b.left < -1 || b.right>innerWidth+1}).slice(0,10).map(e=>[e.className,e.getBoundingClientRect().left,e.getBoundingClientRect().right])]"""))
            if lang=='ar' and w in [390,1280] and os.getenv('PREVIEW'):page.screenshot(path='/tmp/site'+str(w)+'.png')
    page.select_option('#langSelect','en')
    page.click('#fkRelRetry')
    page.wait_for_function('fkRelMsg.textContent.includes("Could not")')
    assert page.locator('a[id^=dl][href$="/latest"]:not([title])').count()==7
    page.click('#fkRelRetry')
    page.wait_for_function('fkRelVersion.textContent==="v1.20.0"')
    assert page.locator('#dlMacDmg').get_attribute('href').endswith('Flashki_1.20.0_universal_preview.dmg')
    page.select_option('#langSelect','ar')
    page.set_viewport_size(dict(width=320,height=810))
    page.add_style_tag(content='html{font-size:20px}')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'Large Arabic type at 320px'
    assert not errors,errors
    print('PASS 280 layouts, card, versions, URLs, failure and retry')
if __name__ == "__main__":
    handler = functools.partial(StaticFiles, directory=str(ROOT))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        try:
            run(browser,'http://127.0.0.1:%s/' % server.server_port)
        finally:
            browser.close()
            server.shutdown()
