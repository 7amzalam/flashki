"""Upgrade a large legacy SQLite database in the Android WASM path without clearing storage."""
import functools
import os
import sqlite3
import tempfile
import threading
from pathlib import Path

from update15 import ROOT, StaticFiles, ThreadingHTTPServer, sync_playwright


with tempfile.TemporaryDirectory() as temp:
    fixture = Path(temp) / 'legacy.sqlite'
    schema = '\n'.join(line for line in (ROOT / 'src/schema.sql').read_text().splitlines()
                       if 'rating_uid' not in line).replace('BETWEEN 1.3 AND 3.2', 'BETWEEN 1.3 AND 3.0')
    with sqlite3.connect(fixture) as sql:
        sql.executescript(schema)
        sql.execute("INSERT INTO decks(id,name,created_at,updated_at) VALUES ('old','Legacy',1,1)")
        sql.execute("""INSERT INTO cards(id,deck_id,front,back,lang,status,due_date,created_at,updated_at)
                       VALUES ('card','old','der Garten','حديقة','de','review',1,1,1)""")
        sql.execute("""INSERT INTO reviews(id,card_id,deck_id,rating,reviewed_at,reviewed_local_date)
                       VALUES (10,'card','old',3,1,'1970-01-01')""")
        for idx in range(10):
            sql.execute("INSERT INTO audio_cache(cache_key,audio_b64,bytes,created_at) VALUES (?,?,?,1)",
                        (f'audio-{idx}', 'A' * 650000, 650000))
        sql.execute("INSERT INTO settings(key,value) VALUES ('settings',?)",
                    ('{"algo":"sm2","autoTts":false,"ttsPrecache":false}',))
    legacy_bytes = fixture.read_bytes()
assert len(legacy_bytes) > 6_000_000

handler = functools.partial(StaticFiles, directory=str(ROOT / 'src'))
with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/'
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    context = browser.new_context(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 820})
    page = context.new_page()
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.route(url + 'legacy.sqlite', lambda route: route.fulfill(body=legacy_bytes))
    page.route(url + 'seed', lambda route: route.fulfill(content_type='text/html', body='<!doctype html>'))
    context.add_init_script("""(() => {
      window.FlashkiAndroid = {};
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (key === 'flashki_sql_db_v2_backup_preV21' && location.search === '?rejectBackup') {
          throw new DOMException('Injected backup quota failure', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
    })()""")
    page.goto(url + 'seed')
    assert page.evaluate("""async () => {
      const bytes = new Uint8Array(await (await fetch('legacy.sqlite')).arrayBuffer());
      const open = indexedDB.open('flashki-snapshots', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('snapshots');
      const db = await new Promise((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const tx = db.transaction('snapshots', 'readwrite');
      tx.objectStore('snapshots').put(bytes, 'flashki_sql_db_v2');
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
      localStorage.setItem('flashki_sql_db_v2', 'idb:flashki-snapshots:1');
      try {
        localStorage.setItem('flashki_sql_db_v2_backup_preV21', 'A'.repeat(Math.ceil(bytes.length / 3) * 4));
      } catch (error) {
        return error.name === 'QuotaExceededError';
      }
      return false;
    }""")
    page.goto(url + '?rejectBackup')
    page.wait_for_function('App.timing?.readyMs')
    assert page.evaluate("""async () => {
      const cols = await App.db._raw.all('PRAGMA table_info(reviews)');
      return App.db.migrationReport.failed && !App.db.migrationReport.ran &&
        !cols.some(column => column.name === 'rating_uid') &&
        (await App.db.getAll('reviews')).length === 1;
    }""")
    page.goto(url)
    page.wait_for_function('App.timing?.readyMs')
    report = page.evaluate('App.db.migrationReport')
    assert report['backupStorage'] == 'indexedDB' and report['backupVerified'], report
    assert report['committed'] and report['uidColumnAdded'] and not report['failed'], report
    assert page.evaluate("""async () => {
      const bytes = await App.db._readSnapshot(undefined, 'flashki_sql_db_v2_backup_preV21');
      const SQL = await initSqlJs({locateFile: filename => 'vendor/' + filename});
      const saved = new SQL.Database(bytes);
      try {
        const get = statement => saved.exec(statement)[0].values[0][0];
        return bytes.length > 6_000_000 &&
          get('PRAGMA integrity_check') === 'ok' &&
          get('SELECT COUNT(*) FROM reviews') === 1 &&
          get("SELECT front FROM cards WHERE id='card'") === 'der Garten' &&
          get('SELECT SUM(bytes) FROM audio_cache') === 6500000 &&
          !saved.exec('PRAGMA table_info(reviews)')[0].values.some(column => column[1] === 'rating_uid');
      } finally {
        saved.close();
      }
    }""")
    page.add_style_tag(content='#onboarding {display:none!important}')
    page.evaluate("App.study.start('old')")
    page.locator('#flipBtn').click()
    page.locator('[data-rate=good]').click()
    page.wait_for_function("""async () =>
      (await App.db._raw.all('SELECT rating_uid FROM reviews WHERE id > 10')).some(row => !!row.rating_uid)
    """)
    page.evaluate('App.db.flush()')
    page.reload()
    page.wait_for_function('App.timing?.readyMs')
    assert page.evaluate("""async () => {
      const reviews = await App.db._raw.all('SELECT id,rating_uid FROM reviews ORDER BY id');
      return reviews.length === 2 && reviews[0].id === 10 && !!reviews[1].rating_uid &&
        (await App.db.get('cards', 'card')).front === 'der Garten' &&
        (await App.db._raw.all('SELECT SUM(bytes) AS total FROM audio_cache'))[0].total === 6500000 &&
        !(await App.db._raw.all('PRAGMA foreign_key_check')).length &&
        !App.db.migrationReport.ran;
    }""")
    print('PASS Android WASM large upgrade, forced backup failure, retry, review and restart')
    browser.close()
