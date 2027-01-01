"""Check static discovery, translated pages and the live-download fallback."""
import os
import xml.etree.ElementTree as ET

from landing18 import StaticFiles, ROOT, ThreadingHTTPServer, functools, listing, sync_playwright, threading

BASE = 'https://7amzalam.github.io/flashki/'
PATHS = {'ar': '', 'en': 'en/', 'de': 'de/'}
API = 'https://api.github.com/repos/7amzalam/flashki/releases/latest'
ASSETS = ['Flashki_1.20.0_x64_en-US.msi', 'Flashki_1.20.0_x64-setup.exe',
          'flashki-android-v1.20.0.apk', 'Flashki_1.20.0_universal_preview.dmg',
          'Flashki_1.20.0_amd64.AppImage', 'Flashki_1.20.0_amd64.deb', 'Flashki-1.20.0-1.x86_64.rpm']

if __name__ == '__main__':
    sitemap = ET.parse(ROOT / 'sitemap.xml')
    assert set(el.text for el in sitemap.findall('.//{*}loc')) == {BASE + p for p in PATHS.values()}
    handler = functools.partial(StaticFiles, directory=str(ROOT))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/'
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        static = browser.new_page(java_script_enabled=False)
        page = browser.new_page(reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route(API, lambda route: route.fulfill(json=listing('1.20.0', ASSETS)))
        for lang, path in PATHS.items():
            assert static.goto(url + path).ok
            assert static.locator('h1').count() == 1
            assert static.locator('html').get_attribute('lang') == lang
            assert static.locator('link[rel=canonical]').get_attribute('href') == BASE + path
            for other, other_path in PATHS.items():
                assert static.locator(f'link[hreflang={other}]').get_attribute('href') == BASE + other_path
            assert static.locator('#downloads a').is_visible()
            assert page.goto(url + path).ok
            page.wait_for_function('releaseMeta.textContent === "v1.20.0"')
            for platform, expected in [('windows', 2), ('linux', 3), ('macos', 1), ('android', 1)]:
                page.click(f'[data-platform={platform}]')
                assert page.locator('#downloadAssets a').count() == expected
            for width in (320, 390, 768, 1440):
                page.set_viewport_size(dict(width=width, height=920))
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (lang, width)
            assert page.locator('.hero img').evaluate('img => img.complete && img.naturalWidth > 0')
            if os.getenv('QA_CAPTURE') and lang == 'ar':
                page.evaluate('window.scrollTo(0,0)')
                page.screenshot(path='/tmp/flashki-landing-ar.png')
        page.unroute(API)
        page.route(API, lambda route: route.fulfill(status=403, json={}))
        page.goto(url)
        page.locator('#retryRelease').wait_for()
        assert page.locator('#downloads a').get_attribute('href').endswith('/releases/latest')
        page.unroute(API)
        page.route(API, lambda route: route.fulfill(json=listing('1.19.9', ['Flashki_1.19.9_x64-setup.exe'])))
        page.route(url + 'android-update.json', lambda route: route.fulfill(json={'version': '1.19.10'}))
        page.goto(url)
        page.click('[data-platform=android]')
        page.wait_for_selector('#downloadAssets a[href*="/android-v1.19.10/"]')
        page.click('[data-platform=windows]')
        page.wait_for_selector('#downloadAssets a[href*="/v1.19.9/"]')
        assert not errors, errors
        print('PASS 3 static languages, canonicals, sitemap, responsive layout, 7 downloads and fallback')
        browser.close()
