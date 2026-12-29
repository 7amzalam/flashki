"""Measure isolated legacy APKG imports with media at 1k/5k/10k and reload/navigation."""
import io
import json
import sqlite3
import statistics
import subprocess
import sys
import struct
import zlib
import tempfile
import time
import wave
import zipfile
from pathlib import Path
from update15 import StaticFiles, ThreadingHTTPServer, threading, functools, ROOT, sync_playwright, os

def png(color):
    def chunk(tag, data):
        return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data))
    header = struct.pack('>IIBBBBB',16,16,8,2,0,0,0)
    row = bytes([0]+[color,100,140]*16)
    return bytes.fromhex('89504e470d0a1a0a')+chunk(b'IHDR',header)+chunk(b'IDAT',zlib.compress(row*16))+chunk(b'IEND',b'')

def package(folder, size):
    model = {'name':'Grammar benchmark','type':0,'flds':[{'name':name,'ord':i} for i,name in enumerate(['Front','Back','Example'])],
             'tmpls':[{'name':'Card','ord':0,'qfmt':'{{Front}}','afmt':'{{Back}}'}]}
    branches = {i+1:{'name':f'Sprache::Niveau {i//12}::Kapitel {i}'} for i in range(48)}
    now = int(time.time())
    raw_wav = io.BytesIO()
    with wave.open(raw_wav, 'wb') as sound:
        sound.setparams((1, 1, 8000, 0, 'NONE', 'not compressed'))
        sound.writeframes(bytes([128]) * 800)
    data = folder/f'{size}.db'
    with sqlite3.connect(data) as db:
        db.executescript('''CREATE TABLE col(crt,ver,conf,models,decks);
          CREATE TABLE notes(id,guid,mid,tags,flds);
          CREATE TABLE cards(id,nid,did,ord,type,queue,due,ivl,factor,reps,lapses);
          CREATE TABLE revlog(id INTEGER PRIMARY KEY);''')
        db.execute('INSERT INTO col VALUES (?,11,?,?,?)', (now,'{}',json.dumps({1:model}),json.dumps(branches)))
        db.executemany('INSERT INTO notes VALUES (?,?,1,?,?)',
            ((i, f'bench{i}', ' benchmark ', f'der Arbeitsvertrag {i}<img src="p{i%128}.png">[sound:a{i%128}.wav]\x1fcontract {i}\x1fIch habe den Arbeitsvertrag gelesen.')
             for i in range(1, size+1)))
        db.executemany('INSERT INTO cards VALUES (?,?,?,0,0,0,0,0,2500,0,0)',
            ((i,i,i%48+1) for i in range(1, size+1)))
    archive = folder/f'{size}.apkg'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as out:
        out.write(data, 'collection.anki2')
        media = {}
        for i in range(128):
            for key, name, payload in [(str(i*2),f'p{i}.png',png(i)), (str(i*2+1),f'a{i}.wav',raw_wav.getvalue())]:
                media[key]=name
                out.writestr(key,payload)
        out.writestr('media',json.dumps(media))
    return archive

def tree_rss():
    rows = [list(map(int,row.split())) for row in subprocess.check_output(['ps','-eo','pid=,ppid=,rss='], text=True).splitlines()]
    pids = {os.getpid()}
    for _ in range(10):
        pids.update(pid for pid,parent,_ in rows if parent in pids)
    return sum(rss for pid,_,rss in rows if pid in pids)/1024

def measure(browser, url, archive, size):
    errors = []
    page = browser.new_page()
    page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto(url)
    page.wait_for_function('window.App?.timing?.readyMs')
    empty_ready = page.evaluate('App.timing.readyMs')
    page.add_style_tag(content='#onboarding{display:none!important}')
    page.evaluate("""async()=>{
      await App.store.saveProfile({...App.state.profile,targetLang:'de',onboardingCompletedAt:1});
      App.state.settings.ttsPrecache=false;App.state.settings.autoTts=false;
      await App.store.saveSettings(App.state.settings);
      App._hScope.openApkgModal();
    }""")
    before = tree_rss()
    samples = [before]
    stop = threading.Event()
    exhausted = threading.Event()
    def sample():
        while not stop.wait(.25):
            samples.append(tree_rss())
            available = int(next(line.split()[1] for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith('MemAvailable:')))
            if available < 1024*1024:
                exhausted.set()
    sample_thread = threading.Thread(target=sample, daemon=True)
    sample_thread.start()
    def wait_phase(phase):
        limit = time.monotonic()+120
        while time.monotonic()<limit:
            if exhausted.is_set():
                raise RuntimeError('Stopped benchmark below 1 GiB available memory')
            actual = page.evaluate('App._hScope._apkg.phase')
            if actual==phase:return
            if actual=='error':raise RuntimeError(page.locator('#apkgStatus').text_content())
            page.wait_for_timeout(150)
        raise TimeoutError(phase)
    try:
        start = time.monotonic()
        page.locator('#apkgFileInput').set_input_files(str(archive))
        wait_phase('preview')
        checkpoint = time.monotonic()
        page.locator('#apkgCommitBtn').click()
        wait_phase('done')
        finish = time.monotonic()
    finally:
        stop.set()
        sample_thread.join()
    assert page.evaluate('App.state.cards.length') == size
    assert page.evaluate("App.state.cards.some(c=>c.imagePath && c.audioFront)")
    assert page.evaluate("App.state.decks.some(d=>d.parentId)")
    page.evaluate("async()=>{await App.db.flush();localStorage.setItem('flashki_last_view','home')}")
    page.reload()
    page.wait_for_function(f'window.App?.timing?.readyMs && App.state.cards.length==={size}')
    startup = page.evaluate('App.timing')
    nav = {}
    for view in ['decks','browse','search','stats','home']:
        nav[view] = page.evaluate("""async view=>{
          const times=[];
          for(let i=0;i<3;i++){
            const start=performance.now();App.switchView(view);
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            times.push(Math.round(performance.now()-start));
          }
          return times;
        }""",view)
    page.evaluate("App.switchView('browse')")
    page.wait_for_function("document.querySelectorAll('#browseList .browse-item').length>0")
    rendered = page.locator('#browseList .browse-item').count()
    assert rendered in (72,150), rendered
    page.wait_for_function("document.querySelector('#browseList img')?.naturalWidth>0")
    result = dict(cards=size, empty_ready_ms=empty_ready, loaded_ready_ms=startup['readyMs'],
                  load_ms=startup['loadMs'], scan_ms=round((checkpoint-start)*1000), save_ms=round((finish-checkpoint)*1000),
                  browse_nodes=rendered, rss_before_mib=round(before), rss_import_peak_mib=round(max(samples)), rss_after_reload_mib=round(tree_rss()),
                  navigation_ms={view:statistics.median(times) for view,times in nav.items()})
    assert not errors, errors
    page.close()
    return result

if __name__ == '__main__':
    source = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT
    sizes = [int(value) for value in sys.argv[2:]] or [1000,5000,10000]
    with tempfile.TemporaryDirectory(prefix='flashki-bench-') as tmp, ThreadingHTTPServer(('127.0.0.1',0),
            functools.partial(StaticFiles,directory=str(source/'src'))) as web, sync_playwright() as pw:
        threading.Thread(target=web.serve_forever,daemon=True).start()
        url=f'http://127.0.0.1:{web.server_port}/'
        for size in sizes:
            archive = package(Path(tmp),size)
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
            try:
                print(json.dumps(measure(browser,url,archive,size)), flush=True)
            finally:
                browser.close()
