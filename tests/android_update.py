"""Android updater UI with deterministic DownloadManager bridge responses."""
import functools
import os
import threading

from update15 import ROOT, StaticFiles, ThreadingHTTPServer, sync_playwright


handler = functools.partial(StaticFiles, directory=str(ROOT / 'src'))
with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/'
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    page = browser.new_page(viewport={'width': 390, 'height': 850})
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.goto(url)
    page.wait_for_function('App.timing?.readyMs')
    page.add_style_tag(content='#onboarding{display:none!important}')
    page.evaluate("""() => {
      window.events = [];
      window.downloadState = {status:1,received:0,total:-1};
      window.clockOffset=0;
      const real=Date.now.bind(Date);
      Date.now=()=>real()+clockOffset;
      window.FlashkiAndroid = {
        getAppInfo:()=>JSON.stringify({version:'1.19.9'}),
        downloadReleaseApk:v=>{events.push(['desktop-feed',v]);return true},
        downloadAndroidReleaseApk:v=>{events.push(['android-feed',v]);return true},
        releaseApkProgress:()=>JSON.stringify(downloadState),
        cancelReleaseApk:()=>events.push(['cancel']),
        verifyReleaseApk:hash=>{events.push(['verify',hash]);return window.hashState||'ok'},
        openReleaseApk:hash=>{events.push(['open',hash]);return 'opened'},
        openReleaseInBrowser:(version,only)=>{events.push(['browser',version,only]);return true}
      };
      App.androidHttp={get:async url=>{
        events.push(['url',url]);
        if(url.endsWith('/android-update.json'))return {status:200,body:'{"version":"1.19.10"}'};
        if(url.endsWith('/latest.json'))return {status:200,body:'{"version":"1.19.9"}'};
        return {status:200,body:'a'.repeat(64)+'  flashki-android-v1.19.10.apk'};
      }};
      App.render.renderSettings();
      App.handlers._internal.checkAppUpdate(true);
    }""")
    page.wait_for_function("document.querySelector('#startupUpdate').open && !document.querySelector('#startupInstall').disabled")
    action = page.locator('#startupInstall')
    progress = page.locator('#updateTransfer')
    official = page.locator('#updateAndroidBrowser')
    assert official.get_attribute('href').endswith('/releases/tag/android-v1.19.10')
    official.click()
    assert page.evaluate("events.some(event=>event.join()==='browser,1.19.10,true')")
    assert page.evaluate("events.some(event=>event[1]?.endsWith('/download/android-v1.19.10/SHA256SUMS'))")
    action.click()
    page.evaluate("downloadState={status:2,received:1048576,total:2097152}")
    page.wait_for_function("updateTransfer.value===1048576 && startupUpdateStatus.textContent.includes('50%')")
    assert progress.is_visible()
    page.evaluate("downloadState={status:4,reason:2,received:1048576,total:2097152}")
    page.wait_for_function("startupUpdateStatus.textContent.includes(App.t('updateAndroidNetwork'))")
    page.evaluate("clockOffset+=46000")
    page.wait_for_function("startupUpdateStatus.textContent.includes(App.t('updateAndroidTimeout'))")
    assert action.inner_text() == page.evaluate("App.t('updateAndroidRetry')")
    assert page.evaluate("events.some(event=>event[0]==='cancel')")

    page.evaluate("downloadState={status:16,reason:1006}")
    action.click()
    page.wait_for_function("startupUpdateStatus.textContent.includes(App.t('updateAndroidSpace'))")

    page.evaluate("downloadState={status:8};window.hashState='checksum'")
    action.click()
    page.wait_for_function("startupUpdateStatus.textContent.includes(App.t('updateAndroidChecksum'))")
    assert not page.evaluate("events.some(event=>event[0]==='open')")

    page.evaluate("window.hashState='ok'")
    action.click()
    page.wait_for_function("startupInstall.textContent===App.t('updateOpenInstaller')")
    action.click()
    page.wait_for_function("events.some(event=>event[0]==='open')")
    assert page.evaluate("events.find(event=>event[0]==='open')[1]") == 'a' * 64
    assert page.evaluate("events.filter(event=>event[0]==='android-feed').length") == 4
    print('PASS Android feed, progress, paused reason, timeout, retry, disk error, browser link and SHA-256 gate')
    browser.close()
