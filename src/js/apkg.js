/* Flashki — apkg.js : استيراد رزم Anki المحلية (.apkg) — المهمة 06
   ═══ عبر مركز النقل (الطبقة المشتركة مع txio) ═══
   • قارئ ZIP أصلي مكتوب هنا: جدول مركزي + إدخالات مخزنة أو deflate-raw عبر
     DecompressionStream الأصلي في المتصفح — بلا أي مكتبة خارجية أو رخصة طرف ثالث.
   • collection.anki21 (الأحدث) تُفضَّل على collection.anki2 — كلاهما سكيمة 11.
     أما collection.anki21b (zstd+protobuf — صيغة أحدث) فتُرفض بتحذير واضح حتى يتوفر دعمها.
   • الأمان: رفض مسارات ../ أو المطلقة، حد أقصى لعدد الملفات وحجم الفك، رفض المضغوط تشفيراً.
   • التعقيم: إزالة السكربتات ومقابلات الأحداث والموارد الخارجية — لا تنفيذ ولا تحميل.
   • الفصل الكامل: ملاحظة ↔ معنى، بطاقة/قالب ↔ سؤال فهم، أقسام فرعية بـ ::، وسوم، GUID، حقول أصلية محفوظة.
   • الأنواع: Basic وBasic+معكوس (اتجاهان) وCloze (فراغات كبطاقات فهم نصية) — والأصل يُحفظ
     في anki_model/anki_fields عند كل تحويل غير دقيق، والخسائر تُعرض قبل الاعتماد.
   • الوسائط: خريطة media (رقم→اسم)، صور وأصوات تتحول dataURL داخل المعنى، تعارض الأسماء
     يأخذ أول ملف، الملف الناقص يُبقي مرجعه ويُسجل خسارة — لا تُضمن الملفات في أي نص.
   • التقدم: اختياري (معطل افتراضياً) للمعلومات القابلة للتحويل الموثقة فقط
     (due/ivl/factor/reps/lapses/status من SM-2) — لا تعادل حالات FSRS بـ SM-2 قسراً.
   • المحتوى الموجود يطابق بـ GUID ثم المعنى (نفس طبقة المهمة 05)، والتحديث لا يستبدل التقدم المحلي.
   • الالتزام معاملة ذرية واحدة — الانقطاع أثناء الحفظ يعني تراجعاً كاملاً بلا حالة جزئية. */
(function () {
  'use strict';
  var App = window.App = window.App || {};

  var DAY = 86400000;
  var LIMITS = { maxTotalUncompressed: 512 * 1024 * 1024, maxFile: 100 * 1024 * 1024 };

  /* ═════════ قراءة ZIP — جدول مركزي، مخزن أو deflate-raw، حدود آمنة ═════════ */
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function asciiName(b, o, len) {
    var s = '';
    for (var i = 0; i < len; i++) s += String.fromCharCode(b[o + i]);
    return s;
  }

  function parseZip(u8, base=0) {
    var n = u8.length;
    if (n < 22 || u32(u8, 0) !== 0x04034b50 && u32(u8, 0) !== 0x08074b50) {
      /* البحث عن EOCD من النهاية */
    }
    var eocd = -1;
    var scanFrom = Math.max(0, n - 65557);
    for (var i = n - 22; i >= scanFrom; i--) {
      if (u32(u8, i) === 0x06054b50 && i+22+u16(u8,i+20)===n) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ليست حزمة ZIP صالحة (.apkg ملف zip) — أو تعذر إيجاد نهاية الأرشيف');
    var totalEntries = u16(u8, eocd + 10);
    var cdSize = u32(u8, eocd + 12);
    var cdOfs = u32(u8, eocd + 16);
    // File count follows the actual central directory, including single-disk ZIP64.
    function u64(o,end) {
      if(o<0||o+8>end)throw Error('جدول ZIP64 ناقص');
      var value=u32(u8,o)+4294967296*u32(u8,o+4);
      if(!Number.isSafeInteger(value))throw Error('حجم الأرشيف يتجاوز سعة الجهاز');
      return value;
    }
    var end=eocd;
    if(u16(u8,eocd+4)||u16(u8,eocd+6))throw Error('حزمة ZIP متعددة الأجزاء');
    if(eocd>=20 && u32(u8,eocd-20)===0x07064b50){
      var at=u64(eocd-12,eocd)-base;
      if(at<0)throw Error("Invalid ZIP64 offset");
      if(at+56>eocd-20||u32(u8,at)!==0x06064b50||u32(u8,at+16)||u32(u8,at+20))throw Error('ترويسة ZIP64 غير صالحة');
      totalEntries=u64(at+32,eocd);cdSize=u64(at+40,eocd);cdOfs=u64(at+48,eocd);end=at;
    }
    if(cdOfs<base||cdOfs+cdSize>end+base||totalEntries>Math.floor(cdSize/46))throw Error('جدول ZIP المركزي غير مكتمل');
    var entries = [];
    var total = 0;
    var p = cdOfs-base;
    for (var e = 0; e < totalEntries; e++) {
      if (p + 46 > cdOfs+cdSize-base || u32(u8, p) !== 0x02014b50) throw new Error('جدول ZIP المركزي تالف');
      var flags = u16(u8, p + 8);
      var method = u16(u8, p + 10);
      var compSize = u32(u8, p + 20);
      var uncompSize = u32(u8, p + 24);
      var nameLen = u16(u8, p + 28);
      var extraLen = u16(u8, p + 30);
      var cmtLen = u16(u8, p + 32);
      var localOfs = u32(u8, p + 42);
      var extraAt=p+46+nameLen,extraEnd=extraAt+extraLen;
      if(extraEnd+cmtLen>cdOfs+cdSize-base)throw Error('بيانات ZIP غير مكتملة');
      if([uncompSize,compSize,localOfs].includes(0xffffffff)){
        var z=extraAt;
        while(z+4<=extraEnd && u16(u8,z)!==1)z+=4+u16(u8,z+2);
        if(z+4>extraEnd||z+4+u16(u8,z+2)>extraEnd)throw Error('حقل ZIP64 ناقص');
        var lim=z+4+u16(u8,z+2);z+=4;
        if(uncompSize===0xffffffff){uncompSize=u64(z,lim);z+=8;}
        if(compSize===0xffffffff){compSize=u64(z,lim);z+=8;}
        if(localOfs===0xffffffff)localOfs=u64(z,lim);
      }
      if(localOfs+30+compSize>cdOfs)throw Error('موضع الملف خارج بيانات الحزمة');
      var name = asciiName(u8, p + 46, nameLen);
      p += 46 + nameLen + extraLen + cmtLen;
      if (flags & 1) throw new Error('أرشيف مشفَّر — غير مدعوم ولا آمن للفك');
      /* مسارات غير آمنة: مطلقة، صاعدة (../)، مائلة معاكسة، مجلدات فارغة تُتخطى */
      if (name.charAt(0) === '/' || name.indexOf('\\') >= 0 || /(^|\/)\.\.(\/|$)/.test(name)) {
        throw new Error('مسار غير آمن داخل الأرشيف: ' + name + ' — رُفض فوراً');
      }
      if (uncompSize > LIMITS.maxFile) throw new Error('ملف داخل الأرشيف يتجاوز حد الحجم (' + LIMITS.maxFile + ' بايت): ' + name);
      if (name.charAt(name.length - 1) === '/') continue; /* مجلد */
      entries.push({ name: name, crc:u32(u8,p-46-nameLen-extraLen-cmtLen+16), method: method, compSize: compSize, uncompSize: uncompSize, localOfs: localOfs });
      total += uncompSize;
      if (total > LIMITS.maxTotalUncompressed) throw new Error('حجم الفك الكلي يتجاوز الحد (' + LIMITS.maxTotalUncompressed + ' بايت)');
    }
    return { entries: entries, totalUncompressed: total };
  }

  var _inflate = null; /* يُحقن للاختبارات (Node zlib) — الافتراضي DecompressionStream الأصلي */
  function setInflate(fn) { _inflate = fn; }

  function inflateRaw(u8, limit) {
    if (_inflate) return Promise.resolve(_inflate(u8));
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('بيئة بلا DecompressionStream — تعذر فك الإدخالات المضغوطة'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([u8]).stream().pipeThrough(ds);
    var reader=stream.getReader(), chunks=[], total=0;
    function consume(){return reader.read().then(function(r){
      if(r.done){
        var out=new Uint8Array(total), pos=0;
        chunks.forEach(function(c){out.set(c,pos);pos+=c.length;});
        return out;
      }
      total+=r.value.length;
      if(total>limit){reader.cancel();throw Error('ZIP entry exceeds declared size');}
      chunks.push(r.value);return consume();
    });}
    return consume();
  }

  // Read only the ZIP index and requested ranges, even for a very large APKG.
  async function openFile(file,collectionName){
    const base=Math.max(0,file.size-65577);
    const tail=new Uint8Array(await file.slice(base).arrayBuffer());
    let pos=tail.length-22;
    while(pos>=0 && !(u32(tail,pos)===0x06054b50 && pos+22+u16(tail,pos+20)===tail.length))pos--;
    if(pos<0)throw Error('ملف Anki تالف أو غير مكتمل');
    let offset=u32(tail,pos+16);
    if(pos>=20 && u32(tail,pos-20)===0x07064b50){
      const at=u32(tail,pos-12)+4294967296*u32(tail,pos-8);
      const header=new Uint8Array(await file.slice(at,at+56).arrayBuffer());
      if(header.length!==56||u32(header,0)!==0x06064b50)throw Error('Invalid ZIP64 header');
      offset=u32(header,48)+4294967296*u32(header,52);
    }
    if(offset>base+pos||!Number.isSafeInteger(offset))throw Error('Invalid central directory');
    const index=new Uint8Array(await file.slice(offset).arrayBuffer());
    const directory=parseZip(index,offset);
    return collectionName?App.colpkg.openColpkg(file,collectionName,directory):openPackage(file,{directory});
  }
  async function readRange(file,entry){
    const start=entry.localOfs;
    const header=new Uint8Array(await file.slice(start,start+30).arrayBuffer());
    if(header.length!==30)throw Error('Invalid header');
    const end=start+30+u16(header,26)+u16(header,28)+entry.compSize;
    const range=new Uint8Array(await file.slice(start,end).arrayBuffer());
    return readEntry(range,{...entry,localOfs:0});
  }
  function readEntry(u8, entry) {
    if(typeof Blob!=='undefined' && u8 instanceof Blob)return readRange(u8,entry);
    var o = entry.localOfs;
    if (u32(u8, o) !== 0x04034b50) throw new Error('ترويسة محلية تالفة للإدخال: ' + entry.name);
    var nameLen = u16(u8, o + 26);
    var extraLen = u16(u8, o + 28);
    var dataOfs = o + 30 + nameLen + extraLen;
    var raw = u8.subarray(dataOfs, dataOfs + entry.compSize);
    if(raw.length!==entry.compSize || (entry.method===0 && raw.length!==entry.uncompSize))return Promise.reject(Error('Invalid ZIP entry size'));
    if (entry.method === 0) return Promise.resolve(raw.slice());
    if (entry.method === 8) return inflateRaw(raw,entry.uncompSize).then(function (out) {
      if (out.length !== entry.uncompSize) throw new Error('حجم الفك غير مطابق للإدخال: ' + entry.name);
      return out;
    });
    return Promise.reject(new Error('طريقة ضغط غير مدعومة (' + entry.method + ') في: ' + entry.name));
  }

  /* ═════════ التعقيم — بلا سكربتات، بلا مقابلات أحداث، بلا موارد خارجية ═════════ */
  function sanitizeHtml(html) {
    var removed = { scripts: 0, handlers: 0, external: 0 };
    var out = String(html == null ? '' : html)
      .replace(/<script[\s\S]*?<\/script\s*>/gi, function () { removed.scripts++; return ''; })
      .replace(/<(iframe|object|embed|link|meta)\b[^>]*>[\s\S]*?(<\/\1\s*>|$)/gi, function () { removed.scripts++; return ''; })
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, function () { removed.handlers++; return ''; })
      .replace(/(src|href|poster)\s*=\s*(\"|\')?\s*(https?:)?\/\/[^\"'\s>]+(\2)?/gi, function () { removed.external++; return ' '; })
      .replace(/javascript\s*:/gi, function () { removed.external++; return ''; });
    return { html: out, removed: removed };
  }
  function normalizeImages(html) {
    return String(html||'').replace(/(<img\b[^>]*?\s)src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,function(_,prefix,a,b,c){
      return prefix+'src="'+(a||b||c).replace(/&amp;/gi,'&').replace(/"/g,'&quot;')+'"';
    });
  }
  function stripTags(html) {
    return String(html == null ? '' : html)
      .replace(/\[sound:[^\]]+\]/gi,'')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li)>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /* ═════════ فتح الحزمة — بنية ونسخة ووسائط ═════════ */
  function openPackage(u8, opts) {
    opts = opts || {};
    var zip = opts.directory||parseZip(u8); /* يرمي الأمان/الحدود */
    var byName = Object.create(null);
    zip.entries.forEach(function (e) { byName[e.name] = e; });
    if (byName['collection.anki21b'] && App.colpkg) return App.colpkg.openColpkg(u8,'deck.apkg',zip);
    /* خريطة الوسائط: JSON {رقم: اسم} — قديمة وحديثة سواء */
    var mediaMap = null;
    if (byName['media']) {
      return readEntry(u8, byName['media']).then(function (b) {
        try { mediaMap = JSON.parse(new TextDecoder('utf-8').decode(b)); }
        catch (e2) { throw new Error('خريطة الوسائط (media) تالفة: ' + e2.message); }
        return openCollection(u8, byName, mediaMap, zip);
      });
    }
    return openCollection(u8, byName, mediaMap, zip);
  }

  function openCollection(u8, byName, mediaMap, zip) {
    /* التفضيل: collection.anki21 الأحدث ثم collection.anki2 — وanki21b ترفض بتحذير */
    if (byName['collection.anki21b']) {
      throw new Error('الحزمة بصيغة المجموعة الأحدث (collection.anki21b — zstd+protobuf) وهي غير مدعومة بعد — '
        + 'أعد التصدير من Anki بخيار «متوافق مع Anki 2.1» أو «All Apkg (legacy)» ثم أعد المحاولة');
    }
    var dbName = byName['collection.anki21'] ? 'collection.anki21' : (byName['collection.anki2'] ? 'collection.anki2' : null);
    if (!dbName) throw new Error('لا توجد مجموعة داخل الحزمة (collection.anki21 أو collection.anki2 مفقودة) — ليست حزمة Anki كاملة');
    var fmt = dbName === 'collection.anki21' ? 'anki21' : 'anki2';
    var entry = byName[dbName];
    if (entry.uncompSize > LIMITS.maxFile) throw new Error('قاعدة المجموعة داخل الحزمة أكبر من الحد المسموح');
    return readEntry(u8, entry).then(function (dbBytes) {
      /* نسخة sql.js مستقلة عن قاعدة المستخدم — نفس ملف wasm المحلي */
      var initFn = (typeof initSqlJs === 'function') ? initSqlJs : null;
      if (!initFn) return Promise.reject(new Error('sql.js غير محمل'));
      return initFn({ locateFile: function (f) { return 'vendor/' + f; } }).then(function (SQL) {
        var pdb = new SQL.Database(dbBytes);
        var q = function (sql, params) {
          var stmt = pdb.prepare(sql);
          if (params) stmt.bind(params);
          var rows = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          stmt.free();
          return rows;
        };
        var col = q('SELECT crt, ver, conf, models, decks FROM col')[0];
        if (!col) throw new Error('جدول col مفقود من المجموعة — حزمة غير سليمة');
        if (col.ver > 11) throw new Error('نسخة المجموعة (' + col.ver + ') أحدث من المدعوم (11) — أوقف بتحذير حتى يتوفر الدعم');
        var conf = {};
        try { conf = JSON.parse(col.conf || '{}'); } catch (e) {}
        var fsrs = !!(conf && (conf.fsrsWeights != null || conf.fsrs != null || conf['fsrsParams'] != null));
        var models = safeParse(col.models, {});
        var decks = safeParse(col.decks, {});
        var notes = q('SELECT id, guid, mid, tags, flds FROM notes ORDER BY id');
        var cards = q('SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY id');
        return { format: fmt, collectionVer: col.ver, colCrt: col.crt, fsrs: fsrs, models: models, decks: decks, notes: notes, cards: cards, mediaMap: mediaMap, zip: zip, zipBytes: u8, db: pdb };
      });
    });
  }
  function safeParse(s, dflt) { try { var v = JSON.parse(s); return v && typeof v === 'object' ? v : dflt; } catch (e) { return dflt; } }

  /* ═════════ ربط حقول نوع الملاحظة — مرادفات ألمانية وعربية وإنجليزية، أول هدف حر ═════════ */
  var FIELD_SYNONYMS = {
    front: ['frage','vokabel','begriff','ausdruck','vokabeln','lemma','headword','source','german word','السؤال','العبارة','german','expression','phrase','question','text','vocabulary','الوجه الأمامي','deutsch', 'wort', 'front', 'vorderseite', 'term', 'word', 'الأمام', 'الوجه', 'الكلمة', 'المصطلح'],
    back: ['bedeutung','antwort','definition ar','arabische übersetzung','arabisch (ar)','arabic translation','word translation','الجواب','ترجمة الكلمة','answer','definition','الوجه الخلفي','arabisch', 'arabic', 'übersetzung', 'uebersetzung', 'translation', 'back', 'rückseite', 'meaning', 'الظهر', 'الخلف', 'المعنى', 'الترجمة', 'العربية'],
    image: ['bild', 'bildchen', 'image', 'picture', 'الصورة', 'صورة', 'صور'],
    example: ['example sentence','examplesentence','german sentence','beispiel', 'beispielsatz', 'example', 'satz', 'sentence', 'مثال', 'السياق', 'context'],
    exampleTranslation: ['sentence translation','sentencetranslation','exampletranslation','arabic sentence','ترجمة الجملة','beispielübersetzung', 'beispiel uebersetzung', 'example translation', 'uebersetzung', 'übersetzung', 'ترجمة المثال', 'ترجمة السياق'],
    notes: ['hinweis', 'notiz', 'notes', 'note', 'hint', 'ملاحظات', 'ملاحظة', 'تلميح']
  };
  var TARGET_ORDER = ['front', 'back', 'image', 'example', 'exampleTranslation', 'notes'];

  function planModel(model) {
    var flds = (model && model.flds) || [];
    var mapping = {}; /* ord → target|null */
    var taken = {};
    /* المهمة 08 — مخطط 18: أسماء الحقول غير مقروءة → ربط موضعي معلن:
       الحقل الأول وجه والثاني ظهر (متسق مع أنماط Anki القياسية)، والبقية بلا ربط. */
    if (model && model._positional) {
      if (flds.length >= 2) { mapping[0] = 'front'; mapping[1] = 'back'; }
      else if (flds.length === 1) mapping[0] = 'front';
      return { model: model, isCloze: model.type === 1, mapping: mapping, fieldNames: flds.map(function (f) { return f.name; }) };
    }
    const explicitBack=flds.some(f=>/^(arabisch|arabic|meaning|back|bedeutung|العربية|المعنى|translation)$/i.test(String(f.name).trim()));
    flds.forEach(function (f) {
      var lname = String(f.name || '').toLowerCase().trim();
      var hit = null;
      for (var i = 0; i < TARGET_ORDER.length; i++) {
        var t = TARGET_ORDER[i];
        if (taken[t]||(explicitBack&&t==='back'&&/^(übersetzung|uebersetzung)$/.test(lname))) continue;
        if (FIELD_SYNONYMS[t].indexOf(lname) >= 0) { hit = t; break; }
      }
      mapping[f.ord != null ? f.ord : flds.indexOf(f)] = hit;
      if (hit) taken[hit] = true;
    });
    if(!taken.front && taken.back){
      var sentence=Object.keys(mapping).find(function(o){return mapping[o]==='example';});
      if(sentence!=null){mapping[sentence]='front';taken.front=true;}
    }
    if(model && model.type!==1 && flds.length>=2 && (!taken.front || !taken.back)){
      var candidates=Object.keys(mapping).filter(function(k){
        return !mapping[k]&&!/^(?:sound|audio|id|tags|level|bild|picture|image|ipa|artikel|article|plural|pronunciation|example|beispiel|satz|übersetzung|uebersetzung|صورة|صوت)\b/i.test(flds[k]?.name||'');
      });
      if(!taken.front && candidates.length)mapping[candidates.shift()]='front';
      if(!taken.back && candidates.length)mapping[candidates.shift()]='back';
      model._guessed=true;
    }
    return { model: model, isCloze: model && model.type === 1, mapping: mapping, fieldNames: flds.map(function (f) { return f.name; }) };
  }

  /* المهمة 08: وسم الدفعة — معرفات حتمية لكل حزمة مستوردة كي لا تتصادم دفعتان
     (colpkg وapkg معاً في المكتبة نفسها)، وافتراضي 'apkg' يحفظ سلوك المهمة 06. */
  function idTagOf(opts) { return String((opts && opts.idTag) || 'apkg').replace(/[^a-z0-9-]/gi, '-'); }
  function fldOf(mapping, ord) {
    for (var k in mapping) if (mapping[k] === ord) return Number(k);
    return null;
  }

  /* ═════════ الوسائط — الخريطة، تعارض الأسماء، الناقص، dataURL ═════════ */
  var MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', mp3: 'audio/mpeg', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/mp4', flac: 'audio/flac' };
  function mimeFor(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? (MIME_BY_EXT[m[1].toLowerCase()] || 'application/octet-stream') : 'application/octet-stream';
  }

  function buildMediaResolver(pkg, losses) {
    var actualBytes=0;
    var cache = Object.create(null); /* name → dataURL|null */
    var indexByName = Object.create(null);
    Object.keys(pkg.mediaMap || {}).forEach(function (idx) {
      var nm = pkg.mediaMap[idx];
      if (!(nm in indexByName)) indexByName[nm] = idx; /* تعارض الاسم: أول إدخال يفوز */
      else if (pkg.mediaMap[indexByName[nm]] !== pkg.mediaMap[idx]) losses.push('تعارض أسماء وسائط: «' + nm + '» يحتله إدخالان (' + indexByName[nm] + ' و ' + idx + ') — استُخدم الأول');
    });
    var entryByIndex = {};
    pkg.zip.entries.forEach(function (e) {
      if (/^\d+$/.test(e.name)) entryByIndex[e.name] = e;
    });
    function resolve(name) {
      if (name in cache) return cache[name];
      var idx = indexByName[name];
      if (idx == null) { cache[name] = null; losses.push('وسائط مفقودة من الحزمة: «' + name + '» — بقي مرجعها النصي كما هو'); return null; }
      var entry = entryByIndex[String(idx)];
      if (!entry) { cache[name] = null; losses.push('ملف وسائط معلن ومفقود من الأرشيف: «' + name + '» (رقم ' + idx + ') — بقي مرجعها النصي'); return null; }
      /* متزامن عبر كاش — القراءة غير المتزامنة تُسبق الالتزام (تُقرأ كل الوسائط في المعاينة) */
      throw { __mediaPending: name };
    }
    /* قراءة مسبقة غير متزامنة لكل الأسماء المطلوبة ثم متزامنة من الكاش */
    function preload(names) {
      var chain = Promise.resolve();
      var processed=0;
      names.forEach(function (nm) {
        if(++processed%100===0 && typeof window.requestAnimationFrame==='function'){
          chain=chain.then(function(){return new Promise(function(resolve){setTimeout(resolve,0);});});
        }
        chain = chain.then(function () {
          if (nm in cache) return;
          var idx = indexByName[nm];
          var entry = idx != null ? entryByIndex[String(idx)] : null;
          if (!entry) {
            cache[nm] = null;
            losses.push(idx == null ? 'وسائط مفقودة من الحزمة: «' + nm + '» — بقي مرجعها النصي كما هو' : 'ملف وسائط معلن ومفقود من الأرشيف: «' + nm + '» (رقم ' + idx + ')');
            return;
          }
          if(pkg.pending){
            const key='pending:'+idx;
            pkg.pending.set(key,{size:entry.uncompSize,offset:entry.localOfs,end:entry.localOfs+entry.compSize,crc:entry.crc,read:async function(region){
              let bytes=region?await readEntry(region.bytes,{...entry,localOfs:entry.localOfs-region.start}):await readEntry(pkg.zipBytes,entry);
              if(pkg.mediaZstd) bytes=await App.colpkg.mediaEntryMaybeZstd(bytes,pkg.format);
              return {bytes:bytes.slice(),type:mimeFor(nm)};
            }});
            cache[nm]=key;return;
          }
          return readEntry(pkg.zipBytes, entry).then(function (b) {
            /* المهمة 08: وسائط الحزم الحديثة إطارات zstd — تُفك عند القراءة إن توفر الدعم */
            var chain = (pkg.mediaZstd && App.colpkg && App.colpkg.mediaEntryMaybeZstd)
              ? App.colpkg.mediaEntryMaybeZstd(b, pkg.format)
              : Promise.resolve(b);
            return chain.then(function (out) {
              actualBytes+=out.length;
              if(out.length>LIMITS.maxFile || actualBytes>LIMITS.maxTotalUncompressed)throw Error('Media size limit');
              var bin = '';
              for (var i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
              cache[nm] = 'data:' + mimeFor(nm) + ';base64,' + btoa(bin);
            });
          }).catch(function (e2) {
            cache[nm] = null;
            losses.push('تعذر فك ملف الوسائط «' + nm + '»: ' + e2.message);
          });
        });
      });
      return chain;
    }
    return { resolve: resolve, preload: preload, indexByName: indexByName, cache: cache };
  }

  /* ═════════ تحويل الملاحظة → معنى + أسئلة ═════════ */
  // Multiple examples are stored separately and remain aligned by field number.
  function numberedExamples(names,fields,meaning){
    const pairs=new Map();
    names.forEach((name,i)=>{
      const normalized=String(name).toLowerCase().replace(/[\s._#-]+/g,'');
      const match=/^(example|sentence|beispiel|beispielsatz|satz|مثال|جملة|übersetzung|uebersetzung|translation|ترجمةالمثال|ترجمةالجملة)(\d+)(translation|übersetzung|uebersetzung|arabic|ar)?$/.exec(normalized);
      const alt=/^(?:example|sentence|satz|beispiel)(?:translation|übersetzung|uebersetzung)(\d+)$/.exec(normalized);
      if(!match&&!alt)return;
      const number=Number(alt?alt[1]:match[2]);
      const row=pairs.get(number)||{text:'',translation:''};
      const isTranslation=alt||match[3]||/übersetzung|uebersetzung|translation|ترجمة/.test(match[1]);
      row[isTranslation?'translation':'text']=stripTags(fields[i]);pairs.set(number,row);
    });
    for(const [number,row] of [...pairs].sort((a,b)=>a[0]-b[0])){
      if(!row.text||meaning.examples.some(e=>e.text===row.text))continue;
      meaning.examples.push({...row,id:meaning.id+'-ex-'+number,lang:meaning.language,source:meaning.source});
    }
  }

  function parseClozeDeletions(text) {
    var out = {};
    String(text || '').replace(/\{\{c(\d+)\s*::\s*([^}]*)\}\}/gi, function (_, n, inner) {
      var idx = parseInt(n, 10);
      if(out[idx])out[idx].text+=' · '+inner.split('::')[0];
      else { var parts = inner.split('::'); out[idx] = { text: parts[0], hint: (parts[1] || '').trim() }; }
      return '';
    });
    return out;
  }
  function maskCloze(text, idx, revealOthers) {
    return String(text || '').replace(/\{\{c(\d+)\s*::\s*([^}]*)\}\}/gi, function (_, n, inner) {
      var i = parseInt(n, 10);
      if (i === idx) return '{{…}}';
      return revealOthers ? inner.split('::')[0] : '{{…}}';
    });
  }

  function textCloze(text){
    const d=parseClozeDeletions(text);
    return Object.keys(d).map(Number).filter(i=>i>0).sort((a,b)=>a-b).map(i=>({
      front:maskCloze(text,i,true),back:d[i].text,hint:d[i].hint
    }));
  }
  // Coordinates from native Anki IO, expressed as fractions of the original image.
  // Never run imported template code or show an unmasked question on a parse error.
  function imageFaces(text,header,extra){
    const groups=new Map();
    for(const [,n,shape,attributes] of text.matchAll(/\{\{c(\d+)::image-occlusion:([^:}]+):([^}]*)\}\}/gi)){
      if(!Number(n))continue;
      if(shape!=='rect'&&shape!=='ellipse')return [];
      const kv=Object.fromEntries(attributes.split(':').map(part=>part.split('=')));
      const x=Number(kv.left),y=Number(kv.top),w=Number(kv.width??Number(kv.rx)*2),h=Number(kv.height??Number(kv.ry)*2);
      if(![x,y,w,h].every(z=>z>=0&&z<=1.001)||!w||!h||Number(kv.angle))return [];
      if(!groups.has(+n))groups.set(+n,[]);
      groups.get(+n).push({x,y,w,h,shape,others:kv.oi==='1'});
    }
    return [...groups.keys()].sort((a,b)=>a-b).map(i=>({
      ord:i-1,front:header||'ما الجزء المخفي؟',back:extra||'الصورة الكاملة',
      masks:[...groups].flatMap(([k,g])=>k===i?g.map(v=>({...v,target:true})):g.filter(v=>v.others))
    }));
  }
  function convertPackage(pkg, opts, lib, losses, warnings) {
    opts = opts || {};
    var now = Date.now();
    /* المهمة 08: وسم الدفعة — معرفات حتمية لكل حزمة (افتراضي 'apkg' = سلوك المهمة 06) */
    var idTag = idTagOf(opts);
    var sourceTag = String(opts.sourceTag || 'apkg');
    /* المهمة 08 — مخطط 18: ربط موضعي معلن بلا ادعاء قراءة أسماء غير المقروءة */
    Object.keys(pkg.models || {}).forEach(function (mid) {
      if (pkg.models[mid]._positional) {
        losses.push('الصيغة الحديثة (مخطط 18): أسماء حقول نمط «' + pkg.models[mid].name + '» غير مقروءة في هذه البيئة — استُخدم الربط الموضعي (الحقل الأول وجه والثاني ظهر)، والأصل كامل محفوظ في الحقول المصدرية');
      }
    });
    var profile = (App.state && App.state.profile) || {};
    var lang = opts.language || profile.targetLang || 'en';
    var nativeLang = profile.nativeLang || 'ar';
    var transfer = !!opts.transferProgress && !pkg.fsrs;
    if (opts.transferProgress && pkg.fsrs) {
      warnings.push('المجموعة مصممة بجدولة FSRS — لا تُعادل حالاتها بـ SM-2 قسراً؛ نقل التقدم معطل وسيُستورد المحتوى جديداً');
    }
    var plans = {};
    Object.keys(pkg.models).forEach(function (mid) {
      var m=pkg.models[mid]; plans[mid] = planModel(m);
      if(m._guessed && !plans[mid].isCloze && pkg.notes.some(function(n){return n.mid===Number(mid);}))
        warnings.push('راجع معاينة '+m.name+'، استُخدم الربط الموضعي لبعض الحقول.');
    });

    /* الأقسام: مسار Anki الكامل (بـ ::) → أقسام Flashki، إعادة استخدام القسم المحلي بنفس الاسم */
    var deckByDid = {}, knownDecks = [];
    let destination;
    const matchesDestination = new Set(), children = new Map();
    const key = name => name.trim().normalize('NFC').replace(/\s+/g,' ').toLowerCase();
    const childKey = (parent,name) => JSON.stringify([parent,key(name)]);
    var deckIdByPath = Object.create(null); /* تفريق بالمسار الكامل — الأب المشترك لا يُنشأ مرتين */
    var deckPlan = [];
    var deckPathToPlan = Object.create(null);
    var deckColors = App.store.DECK_COLORS || ['#6366f1'];
    function deckFor(did, path) {
      var pathStr = path || ((pkg.decks[did] && pkg.decks[did].name) || 'استيراد');
      if (deckIdByPath[pathStr] != null) {
        if (did != null) deckByDid[did] = deckIdByPath[pathStr];
        return Promise.resolve(deckIdByPath[pathStr]);
      }
      // Resolve before assigning note and question IDs, including cards on the root itself.
      if (destination && matchesDestination.has(key(pathStr))) {
        deckIdByPath[pathStr] = destination.id;
        if (did != null) deckByDid[did] = destination.id;
        return Promise.resolve(destination.id);
      }
      /* المهمة 08 — المكتبة المنفصلة بأسماء المسار الكامل: قسم واحد لكل مسار Anki
       (بلا سلسلة آباء وبلا أوراق قد تتشابه مع أقسام المستخدم)، والاسم يبدأ بجذر
       المكتبة المستوردة فيظهر التجميع بوضوح في القائمة المسطحة.
       (+31) الربط الهرمي يُطبَّق لاحقاً على الخطة كاملة — بلا إنشاء أقسام وسيطة
       غير مستخدمة كي لا تتضخم قائمة المكتبة بحزم جوفاء (اختبارات 08 حرفية). */
      if (opts.isolateDecks && opts.fullPathNames) {
        var fid = 'dk-' + idTagOf(opts) + '-' + (did != null ? String(did) : 'p-'+encodeURIComponent(pathStr)) + '-' + (pathStr.length % 97);
        deckIdByPath[pathStr] = fid;
        if (did != null) deckByDid[did] = fid;
        deckPlan.push({ ankiPath: pathStr, flashkiId: fid, flashkiName: pathStr, parentId: null, action: 'new', desc: 'مسار Anki: ' + pathStr });
        return Promise.resolve(fid);
      }
      var parts = pathStr.split('::');
      var chain;
      if (parts.length > 1) {
        chain = deckFor(null, parts.slice(0, parts.length - 1).join('::')); /* الأب أولاً — نفس المسار يعيد نفس القسم */
      } else chain = Promise.resolve();
      var leaf = parts[parts.length - 1];
      return chain.then(function () {
        /* (+31) معرف الأب المباشر — الأب يُنشأ دائماً في المسار العادي (سلوك 06/08 الأصلي) */
        var parentId = (parts.length > 1) ? (deckIdByPath[parts.slice(0, parts.length - 1).join('::')] || null) : (destination?.id || null);
        /* المهمة 08 — عزل المكتبة المنفصلة: لا مطابقة أقسام المجموعة بأقسام المكتبة الحالية */
        var lookup = destination ? Promise.resolve(children.get(childKey(parentId,leaf))) : opts.isolateDecks
          ? Promise.resolve(null)
          : Promise.resolve(knownDecks).then(function (decks) {
              var existing = null;
              decks.forEach(function (d) { if (!existing && d.name.trim() === leaf.trim() && ((d.parentId||null)===parentId || (!d.parentId && d.desc==='مسار Anki: '+pathStr))) existing = d; });
              return existing;
            });
        return lookup.then(function (existing) {
          if (existing) {
            deckIdByPath[pathStr] = existing.id;
            if (did != null) deckByDid[did] = existing.id;
            /* قسم مستخدم معاد استخدامه: لا نلمس parent_id الخاص به…
               (+31) إلا لو أُعيد استيراد حزمة قديمة سبق استيرادها بلا تسلسل —
               حينها يُرفع قسم المطابقة إلى أبيه المحسوم (ترقية بيانات قديمة بلا مضاعفة) */
            var entry = { ankiPath: pathStr, flashkiId: existing.id, flashkiName: existing.name, parentId, action: 'reuse' };
            if (parentId && existing.parentId !== parentId) {
              entry.reparentTo = parentId;
              entry.deckRow = existing;
            }
            deckPlan.push(entry);
            return existing.id;
          }
          var id = 'dk-' + idTagOf(opts) + '-' + (did != null ? String(did) : 'p-'+encodeURIComponent(pathStr));
          deckIdByPath[pathStr] = id;
          if (did != null) deckByDid[did] = id;
          deckPlan.push({ ankiPath: pathStr, flashkiId: id, flashkiName: leaf, parentId: parentId, action: 'new', desc: 'مسار Anki: ' + pathStr });
          return id;
        });
      });
    }

    /* فهرس المطابقة من طبقة المهمة 05 — GUID ثم المعنى */
    var rep = { idTag:idTag, counts: { notes: pkg.notes.length, ankiCards: pkg.cards.length, 'new': 0, update: 0, duplicate: 0, rejected: 0, questions: 0, decksNew: 0, decksReused: 0 }, notetypes: [], samples: [], rejectedReasons: [], notes: [], losses: losses, warnings: warnings, transfer: transfer, lang: lang };
    var seenGuids = Object.create(null); /* تكرار GUID داخل الحزمة */
    var seenStd = Object.create(null);   /* تكرار الصيغة والمعنى داخل الحزمة (الملاحظات القياسية) */
    pkg.cards.forEach(function (c) {
      if (!deckByDid[c.did]) { /* سجل خطة القسم لكل قسم مستخدم */
        var dname = (pkg.decks[c.did] && pkg.decks[c.did].name) || '';
        if (dname && !deckPathToPlan[dname]) deckPathToPlan[dname] = true;
      }
    });
    if(opts.lazyMedia)pkg.pending=new Map();
    var mediaResolver = buildMediaResolver(pkg, losses);
    /* اجمع أسماء الوسائط المطلوبة من كل الحقول ثم اقرأها كلها مسبقاً */
    var wanted = Object.create(null);
    pkg.notes.forEach(function (n) {
      var fields = n.flds.split('\x1f');
      fields.forEach(function (f) {
        normalizeImages(f).replace(/<img[^>]*src\s*=\s*"([^"]+)"/gi, function (_, s) { wanted[s] = true; return ''; });
        String(f).replace(/\[sound:([^\]]+)\]/gi, function (_, s) { wanted[s] = true; return ''; });
      });
    });
    return App.store.getDecks().then(function (existingDecks) {
      knownDecks=existingDecks;
      if (opts.parentDeckId) {
        destination = knownDecks.find(d=>d.id===opts.parentDeckId && !d.deletedAt);
        if (!destination || !opts.isolateDecks) throw Error(App.t('importParentUnavailable'));
        rep.parentDeckId = destination.id;
        const path = App.fullDeckPaths(knownDecks).find(d=>d.id===destination.id).name.split('::');
        // A branch export can start at the selected branch or include its ancestors.
        for (let i=0;i<path.length;i++) matchesDestination.add(key(path.slice(i).join('::')));
        for (const deck of knownDecks) {
          if (!deck.parentId || deck.deletedAt) continue;
          const k=childKey(deck.parentId,deck.name);
          // Never merge into an ambiguous sibling.
          children.set(k,children.has(k) ? null : deck);
        }
      }
      var chain = Promise.resolve();
      Object.keys(deckPathToPlan).forEach(function (p) {
        chain = chain.then(function () { return deckFor(didOfPath(pkg, p), p); });
      });
      return chain.then(function () {
        /* (+31) المكتبة المنفصلة (colpkg): بعد حسم كل الأقسام، اربط كل قسم بأقرب أب
           مُستخدم فعلاً في خطة الدفعة نفسها — بلا إنشاء أقسام وسيطة، فتظهر الدفعة
           شجرية تحت جذرها دون تغيير أعداد الأقسام المتوقعة حرفياً في الاختبارات */
        if (opts.isolateDecks && opts.fullPathNames) {
          deckPlan.forEach(function (d) {
            var ps = String(d.ankiPath || '').split('::');
            if (ps.length < 2) { d.parentId = null; return; }
            ps.pop();
            while (ps.length > 1 && !deckPathToPlan[ps.join('::')]) ps.pop();
            d.parentId = deckPathToPlan[ps.join('::')] ? (deckIdByPath[ps.join('::')] || null) : null;
          });
        }
        return opts.skipMedia ? undefined : mediaResolver.preload(Object.keys(wanted));
      }).then(async function () {
        rep.deckByDid=deckByDid;
        var cardsByNote = {};
        const noteTypeCounts = new Map();
        pkg.cards.forEach(function (c) { (cardsByNote[c.nid] || (cardsByNote[c.nid] = [])).push(c); });
        var externalRemoved = { scripts: 0, handlers: 0, external: 0 };
        for(let base=0;base<pkg.notes.length;base+=100){
          if(opts.progress){await opts.progress(base,pkg.notes.length);await new Promise(r=>setTimeout(r,0));}
          pkg.notes.slice(base,base+100).forEach(function (n) {
          try {
            noteTypeCounts.set(String(n.mid), (noteTypeCounts.get(String(n.mid)) || 0)+1);
            var model = pkg.models[n.mid];
            if (!model) { rep.counts.rejected++; rep.rejectedReasons.push('ملاحظة ' + n.guid + ': نوع ملاحظة مفقود من المجموعة'); return; }
            var plan = plans[n.mid] || planModel(model);
            var rawFields = n.flds.split('\x1f');
            var cleanFields = rawFields.map(function (f) { var s = sanitizeHtml(normalizeImages(f)); externalRemoved.scripts += s.removed.scripts; externalRemoved.handlers += s.removed.handlers; externalRemoved.external += s.removed.external; return s.html; });
            var tags = String(n.tags || '').split(/\s+/).filter(Boolean);
            var ankiFields = rawFields.map(function (v, i) { return { name: plan.fieldNames[i] || ('حقل ' + (i + 1)), value: String(v) }; });
            var noteRep = { guid: n.guid, kind: '', meaning: null, questions: [], cardsAnki: (cardsByNote[n.id] || []).length };
            const io=cleanFields.find(t=>/\{\{c\d+::image-occlusion:/i.test(t));
            if(io){
              const src=/<img[^>]*src\s*=\s*"([^"]+)"/i.exec(cleanFields.join(' '));
              const image=src&&mediaResolver.cache[src[1]];
              const faces=imageFaces(io,stripTags(cleanFields[2]),stripTags(cleanFields[3]));
              if(!faces.length||!image){
                rep.counts.rejected++;
                rep.rejectedReasons.push('إخفاء صورة '+n.guid+' — صورة مفقودة أو شكل غير مدعوم. أعد الفحص مع الوسائط واستخدم مستطيلات أو أشكالاً بيضاوية.');
                return;
              }
              ankiFields[0].flashkiFaces=faces;
              noteRep.kind='image-occlusion';
              noteRep.meaning={id:'m-'+idTag+'-'+n.id,deckId:deckByDid[deckDidForNote(pkg,cardsByNote,n)]||null,
                language:lang,lemma:faces[0].front,originalForm:faces[0].front,translation:faces[0].back,notes:stripTags(cleanFields[4]),
                tags,cefr:null,examples:[],source:sourceTag,generatedFrom:null,media:{image},
                ankiNoteId:String(n.id),ankiGuid:n.guid,ankiModel:model.name,ankiFields,createdAt:now,updatedAt:now};
              noteRep.questions=faces.map((f,i)=>({ord:i,front:f.front,back:f.back,hint:'',direction:'t2n',
                ankiCard:(cardsByNote[n.id]||[]).find(c=>c.ord===f.ord)||null,ankiOrd:f.ord}));
            }else if (plan.isCloze) {
              /* Cloze — لا فراغات تفاعلية في Flashki: بطاقات فهم نصية + حفظ الأصل كاملاً */
              var clozeFieldOrd = Math.max(0,cleanFields.findIndex(f=>/\{\{c\d+\s*::/i.test(f)));
              var clozeText = rawFields[clozeFieldOrd] || '';
              var dels = parseClozeDeletions(cleanFields[clozeFieldOrd]);
              var idxs = Object.keys(dels).map(Number).sort(function (a, b) { return a - b; });
              if (!idxs.length) { rep.counts.rejected++; rep.rejectedReasons.push('ملاحظة Cloze ' + n.guid + ': بلا فراغات {{c…}}'); return; }
              var revealed = stripTags(maskCloze(cleanFields[clozeFieldOrd], -1, true));
              var meaning = {
                id: 'm-' + idTag + '-' + n.id, deckId: deckByDid[deckDidForNote(pkg, cardsByNote, n)] || null, language: lang,
                lemma: revealed, originalForm: revealed, translation: '',
                notes: '', tags: tags, cefr: null, examples: [],
                source: sourceTag, generatedFrom: null, media: {},
                ankiNoteId: String(n.id), ankiGuid: n.guid, ankiModel: model.name, ankiFields: ankiFields,
                createdAt: now, updatedAt: now
              };
              meaning.notes=cleanFields.filter((_,i)=>i!==clozeFieldOrd).map(stripTags).filter(Boolean).join('\n');
              var clozeMedia=cleanFields.join(' ');
              var ciMatch=/<img[^>]*src\s*=\s*"([^"]+)"/i.exec(clozeMedia);
              var caMatch=/\[sound:([^\]]+)\]/i.exec(clozeMedia);
              if(ciMatch && mediaResolver.cache[ciMatch[1]]) meaning.media.image=mediaResolver.cache[ciMatch[1]];
              if(caMatch && mediaResolver.cache[caMatch[1]]) meaning.media.audioTerm=mediaResolver.cache[caMatch[1]];
              noteRep.kind = 'cloze';
              noteRep.meaning = meaning;
              idxs.forEach(function (ci, k) {
                var d = dels[ci];
                var front = maskCloze(cleanFields[clozeFieldOrd], ci, true); /* الفراغ الهدف {{…}} والبقية منكشفة */
                var q = { ord: k, front: stripTags(front), back: stripTags(d.text), hint: stripTags(d.hint) || '', direction: 't2n', ankiCard: (cardsByNote[n.id] || []).find(c=>c.ord===ci-1) || null, ankiOrd: ci-1 };
                noteRep.questions.push(q);
              });
              ankiFields[0].flashkiFaces=noteRep.questions.map(({front,back})=>({front,back}));
              losses.push('ملاحظة Cloze «' + model.name + '» (' + idxs.length + ' فراغاً): تتحول إلى بطاقات فهم نصية (فراغ ← إجابة) — النص الأصلي بفراغاته محفوظ في حقول المصدر');
            } else {
              var frontOrd = fldOf(plan.mapping, 'front');
              var backOrd = fldOf(plan.mapping, 'back');
              var imageOrd = fldOf(plan.mapping, 'image');
              var exampleOrd = fldOf(plan.mapping, 'example');
              var exTrOrd = fldOf(plan.mapping, 'exampleTranslation');
              var notesOrd = fldOf(plan.mapping, 'notes');
              if (frontOrd == null || backOrd == null) {
                /* بلا ربط وجه/ظهر: أصل محفوظ — معنى بلمحة نصية من أول حقل بلا بطاقات */
                var first = cleanFields.map(stripTags).find(Boolean)||'';
                if (!first) { rep.counts.rejected++; rep.rejectedReasons.push('ملاحظة ' + n.guid + ': نوع «' + model.name + '» بلا حقل وجه/ظهر قابل للربط وبلا محتوى'); return; }
                losses.push('نوع ملاحظة «' + model.name + '»: بلا حقول وجه/ظهر مفهومة — حُفظت الملاحظة كأصل كامل في حقول المصدر بلا بطاقة دراسة');
                var meaningX = {
                  id: 'm-' + idTag + '-' + n.id, deckId: deckByDid[deckDidForNote(pkg, cardsByNote, n)] || null, language: lang,
                  lemma: first, originalForm: first, translation: '',
                  notes: notesOrd != null ? stripTags(cleanFields[notesOrd]) : '', tags: tags, cefr: null, examples: [],
                  source: sourceTag, generatedFrom: null, media: {},
                  ankiNoteId: String(n.id), ankiGuid: n.guid, ankiModel: model.name, ankiFields: ankiFields,
                  createdAt: now, updatedAt: now
                };
                noteRep.kind = 'original-only';
                noteRep.meaning = meaningX;
                noteRep.questions = [];
              } else {
                var term = stripTags(cleanFields[frontOrd]);
                var tr = stripTags(cleanFields[backOrd]);
                if(!term && /<img\b/i.test(cleanFields[frontOrd]))term='🖼';
                if(!term && /\[sound:/i.test(cleanFields[frontOrd]))term='🔊';
                if (!term) { rep.counts.rejected++; rep.rejectedReasons.push('ملاحظة ' + n.guid + ': وجه فارغ'); return; }
                var meaning2 = {
                  id: 'm-' + idTag + '-' + n.id, deckId: deckByDid[deckDidForNote(pkg, cardsByNote, n)] || null, language: lang,
                  lemma: term, originalForm: term, translation: tr,
                  notes: notesOrd != null ? stripTags(cleanFields[notesOrd]) : '', tags: tags, cefr: null,
                  examples: exampleOrd != null && stripTags(cleanFields[exampleOrd]) ? [{ id: 'ex-' + idTag + '-' + n.id + '-0', lang: lang, text: stripTags(cleanFields[exampleOrd]), translation: exTrOrd != null ? stripTags(cleanFields[exTrOrd]) : '', source: sourceTag }] : [],
                  source: sourceTag, generatedFrom: null, media: {},
                  ankiNoteId: String(n.id), ankiGuid: n.guid, ankiModel: model.name, ankiFields: ankiFields,
                  createdAt: now, updatedAt: now
                };
                /* وسائط: صورة من حقل الصورة (أو أي حقل)، صوت من حقل الوجه/الظهر */
                numberedExamples(plan.fieldNames,cleanFields,meaning2);
                if(meaning2.examples.length && !meaning2.examples[0].translation && lang==='de'){
                  const ex=meaning2.examples[0],lines=ex.text.split(/\n+/),ar=lines.findIndex(x=>/^[^a-zA-Z]*[ء-ي]/.test(x));
                  if(ar>0){ex.text=lines.slice(0,ar).join(' ');ex.translation=lines.slice(ar).join(' ');}
                }
                var imgHtml = (imageOrd != null ? cleanFields[imageOrd] : '') + ' ' + cleanFields.join(' ');
                var mImg = /<img[^>]*src\s*=\s*"([^"]+)"/i.exec(imgHtml);
                if (mImg) {
                  var data = mediaResolver.cache[mImg[1]];
                  if (data) meaning2.media.image = data;
                }
                var soundRe = /\[sound:([^\]]+)\]/gi;
                var sm;
                if (frontOrd != null) { soundRe.lastIndex = 0; while ((sm = soundRe.exec(cleanFields[frontOrd]))) { var a = mediaResolver.cache[sm[1]]; if (a) { meaning2.media.audioTerm = a; break; } } }
                if (backOrd != null) { soundRe.lastIndex = 0; while ((sm = soundRe.exec(cleanFields[backOrd]))) { var a2 = mediaResolver.cache[sm[1]]; if (a2) { meaning2.media.audioNative = a2; break; } } }
                cleanFields.forEach(function(field,i){
                  if(i===frontOrd || i===backOrd)return;
                  var match=/\[sound:([^\]]+)\]/i.exec(field);
                  if(!match || !mediaResolver.cache[match[1]])return;
                  var side=i===exampleOrd||/example|beispiel|satz|sentence/i.test(plan.fieldNames[i])?'audioExample':i===backOrd||/back|native|arabic|عربي/i.test(plan.fieldNames[i])?'audioNative':/plural/i.test(plan.fieldNames[i])?'audioPlural':'audioTerm';
                  if(!meaning2.media[side])meaning2.media[side]=mediaResolver.cache[match[1]];
                  if(side==='audioTerm'){
                    const files=[...field.matchAll(/\[sound:([^\]]+)\]/gi)].map(x=>x[1]);
                    if(files.length===3&&/silence/i.test(files[1])&&mediaResolver.cache[files[2]]){
                      meaning2.media.audioPlural=mediaResolver.cache[files[2]];
                      if(mediaResolver.cache[files[1]])meaning2.media.audioPause=mediaResolver.cache[files[1]];
                    }
                  }
                });
                noteRep.kind = (cardsByNote[n.id] || []).length > 1 ? 'reversed' : 'basic';
                noteRep.meaning = meaning2;
                var ankiCards = (cardsByNote[n.id] || []).slice().sort((a,b)=>a.ord-b.ord);
                const reverseSource=lang!=='ar' && nativeLang==='ar' && App.lang.directionFromSides(term,tr)==='n2t';
                if(reverseSource){
                  [term,tr]=[tr,term];
                  meaning2.lemma=meaning2.originalForm=term;meaning2.translation=tr;
                  const media=meaning2.media;
                  if(media.audioTerm||media.audioNative){
                    const a=media.audioTerm,b=media.audioNative;
                    delete media.audioTerm;delete media.audioNative;
                    if(a)media.audioNative=a;if(b)media.audioTerm=b;
                  }
                }
                var tmpls = model.tmpls || [];
                ankiCards.forEach(function (ac, k) {
                  var dir;
                  dir = (k===0)!==reverseSource ? 't2n':'n2t';
                  if (k > 1) {
                    losses.push('ملاحظة «' + term + '»: قالب إضافي فوق الثاني (قالب ' + (k + 1) + ' — ' + (tmpls[k] ? tmpls[k].name : '?') + ') لن يُنشأ — Flashki يغطي اتجاهين لكل معنى');
                    return;
                  }
                  noteRep.questions.push({ ord: k, front: term, back: tr, hint: '', direction: dir, ankiCard: ac, ankiOrd: ac.ord });
                });
              }
            }
            /* المطابقة: GUID ثم المعنى — نفس قواعد المهمة 05، مع تراجع مكررات الحزمة نفسها */
            var m = noteRep.meaning;
            if (m) {
              var ex0 = (m.examples && m.examples[0]) ? m.examples[0] : null;
              if (m.ankiGuid && seenGuids[m.ankiGuid]) {
                rep.counts.duplicate++;
                m._action = 'duplicate';
                m._dupReason = 'تكرار داخل الحزمة نفسها (GUID ' + m.ankiGuid + ' ظهر في ملاحظة سابقة)';
              } else if (!m.ankiGuid && m.lemma && seenStd[m.language.toLowerCase() + '|' + m.lemma + '\x1f' + m.translation]) {
                rep.counts.duplicate++;
                m._action = 'duplicate';
                m._dupReason = 'تكرار داخل الحزمة نفسها (الصيغة والمعنى كما في ملاحظة سابقة)';
              } else {
                if (m.ankiGuid) seenGuids[m.ankiGuid] = true;
                if (m.lemma) seenStd[m.language.toLowerCase() + '|' + m.lemma + '\x1f' + m.translation] = true;
                var exist = lib.byGuid[n.guid];
                if(pkg.pending && Object.keys(m.media||{}).length){
                  m.media.sourceFiles=Object.entries(m.media).map(([field,k])=>field+'-'+pkg.pending.get(k)?.crc+'-'+pkg.pending.get(k)?.size).join('|');
                }
                if (exist) {
                  m.id = exist.id;
                  var same = App.txio.normalizeTerm(exist.lemma) === App.txio.normalizeTerm(m.lemma) &&
                    App.txio.normalizeTerm(exist.translation) === App.txio.normalizeTerm(m.translation) &&
                    JSON.stringify(exist.tags || []) === JSON.stringify(m.tags || []) &&
                    (!m.examples.length || m.examples.every((x,j)=>exist.examples?.[j]?.text===x.text && exist.examples?.[j]?.translation===x.translation)) &&
                    (m.media?.sourceFiles
                      ? m.media.sourceFiles===exist.media?.sourceFiles && JSON.stringify(m.ankiFields)===JSON.stringify(exist.ankiFields)
                      : Object.keys(m.media||{}).every(function(k){return (exist.media||{})[k]===m.media[k];}));
                  if (same) { rep.counts.duplicate++; m._action = 'duplicate'; }
                  else if (opts.updateMode === 'update') { rep.counts.update++; m._action = 'update'; }
                  else { rep.counts.duplicate++; m._action = 'duplicate'; m._differs = true; }
                } else {
                  rep.counts['new']++; m._action = 'new';
                }
              }
            }
            rep.notes.push(noteRep);
            rep.counts.questions += noteRep.questions.length;
          } catch (e) {
            rep.counts.rejected++;
            rep.rejectedReasons.push('ملاحظة ' + n.guid + ': ' + e.message);
          }
        });
        }
        if (externalRemoved.scripts || externalRemoved.handlers || externalRemoved.external) {
          losses.push('تعقيم أمان: أزيلت ' + externalRemoved.scripts + ' سكربت/عنصر خطِر و' + externalRemoved.handlers + ' مقابِل أحداث و' + externalRemoved.external + ' مرجع خارجي — لا تنفيذ ولا تحميل خارجي');
        }
        /* خطة الأقسام النهائية */
        deckPlan.forEach(function (d) { if (d.action === 'new') rep.counts.decksNew++; else rep.counts.decksReused++; });
        rep.decksPlan = deckPlan;
        rep.notetypes = Object.keys(pkg.models).map(function (mid) {
          var mo = pkg.models[mid];
          var cnt = noteTypeCounts.get(mid) || 0;
          const plan = plans[mid] || planModel(mo);
          return { name: mo.name, isCloze: mo.type === 1, fields: plan.mapping, fieldNames: plan.fieldNames, notes: cnt };
        });
        /* عينات للعرض */
        var deckNameByFlashkiId = {};
        if(destination) deckNameByFlashkiId[destination.id]=destination.name;
        deckPlan.forEach(function (d) { deckNameByFlashkiId[d.flashkiId] = d.ankiPath; });
        rep.samples = rep.notes.slice(0, 8).map(function (nr) {
          var m2 = nr.meaning || {};
          return { term: m2.lemma || '', translation: m2.translation || '', kind: nr.kind, questions: nr.questions.length, cardsAnki: nr.cardsAnki, deck: deckNameByFlashkiId[m2.deckId] || '' };
        });
        if(opts.fileName && opts.isolateDecks){
          const roots=deckPlan.filter(d=>d.action==="new" && !d.parentId);
          if(roots.length>1){
            const id='dk-'+idTag+'-package',name=opts.fileName.replace(/\.apkg$/i,'');
            roots.forEach(d=>d.parentId=id);
            deckPlan.unshift({flashkiId:id,flashkiName:name,ankiPath:name,action:'new',parentId:null,desc:'Anki · '+opts.fileName});
            rep.counts.decksNew++;
          }else if(roots.length)roots[0].desc='Anki · '+opts.fileName;
          if(!rep.counts.new){deckPlan.length=0;rep.counts.decksNew=rep.counts.decksReused=0;}
        }
        rep.ok = true;
        return rep;
      });
    });
  }
  function didOfPath(pkg, path) {
    for (var did in pkg.decks) if (pkg.decks[did].name === path) return did;
    return 'x:' + path;
  }
  function deckDidForNote(pkg, cardsByNote, noteLike) {
    /* معرف القسم من بطاقات الملاحظة */
    var nid = noteLike.ankiNoteId != null ? Number(noteLike.ankiNoteId) : noteLike.id;
    if(cardsByNote[nid] && cardsByNote[nid].length)return cardsByNote[nid][0].did;
    return null;
  }

  /* ═════════ نقل التقدم — حقول SM-2 الموثقة فقط، اختياري، FSRS يرفض ═════════ */
  function suspensionUntil(card, colCrt, now) {
    /* المهمة 08: موعد استمرار التعليق من بطاقة Anki المعلقة — أيام منذ إنشاء المجموعة
     للمراجعة، ثوانٍ يونكس للتعلم، وإلا يوم واحد من الآن. لا سحر: موعد محفوظ كما هو. */
    if (!card) return now + DAY;
    if (card.type === 2 || card.type === 3) return colCrt * 1000 + (card.due || 0) * DAY;
    if (card.type === 1) return Math.max(now, (card.due || 0) * 1000);
    return now + DAY;
  }
  function mapSrs(ankiCard, colCrt, now, warnings, mapSuspension) {
    var s = App.srs.newState(now);
    if (!ankiCard) return s;
    var t = ankiCard.type, q = ankiCard.queue;
    /* المهمة 08: مع mapSuspension، التعليق يُنقل كـ suspendedUntil على مستوى السؤال —
     فلا تحذير "لا يُنقل" هنا، والحالة الزمنية تبقى جديدة حتى انتهاء التعليق. */
    if (q === -1 || q === -2) {
      if (!mapSuspension) warnings.push('بطاقة معلقة/مدفونة في المصدر تُستورد جديدة (التعليق لا يُنقل)');
      return s;
    }
    if (t === 0) return s; /* جديدة */
    var due = now;
    if (t === 2 || t === 3) due = colCrt * 1000 + (ankiCard.due || 0) * DAY; /* أيام منذ إنشاء المجموعة */
    else if (t === 1) due = (ankiCard.due || 0) * 1000; /* تعلم: ثوانٍ يونكس */
    return {
      ease: Math.min(3.5, Math.max(1.3, ((ankiCard.factor || 2500) / 1000))),
      interval: Math.max(0, ankiCard.ivl || 0),
      due: due, reps: ankiCard.reps || 0, lapses: ankiCard.lapses || 0,
      status: (t === 2 || t === 3) ? 'review' : 'learning'
    };
  }

  /* ═════════ الالتزام — معاملة ذرية واحدة + لقطة تراجع ═════════ */
  function upStmt(table, obj) {
    var b = App.db.buildUpsert(table, App.db.buildRow(table, obj));
    return { sql: b.sql, params: b.params };
  }

  /* المهمة 08: بناء عمليات الاستيراد — بلا أي كتابة. يستعمله الالتزام المنفصل
     والالتزام العادي سواء، ويُعيد العبارات واللقطة وتحذيرات الجدولة. */
  function buildImportOps(pkg, rep, opts) {
    opts = opts || {};
    var now = Date.now();
    var qTag = rep.idTag || idTagOf(opts);
    var deckColors = App.store.DECK_COLORS || ['#6366f1'];
    var snapshot = { createdMeanings: [], createdQuestionIds: [], updatedSnaps: [] };
    var statements = [];
    /* الأقسام أولاً */
    (rep.decksPlan || []).filter(function (d) { return d.action === 'new'; }).forEach(function (d) {
      statements.push(upStmt('decks', {
        id: d.flashkiId, name: d.flashkiName, desc: d.desc || 'مسار Anki: ' + d.ankiPath,
        icon: '📦', color: deckColors[(d.ankiPath.length) % deckColors.length],
        parentId: d.parentId || null,
        position: (rep.decksPlan.indexOf(d)) * 10, createdAt: now, updatedAt: now
      }));
    });
    /* (+31) ترقية أقسام مطابقة من استيراد قديم مسطّح: ربطها بأبيها المحسوم —
       صف كامل من القسم الموجود نفسه (لا يستبدل الاسم/الوصف/المظهر بإعدادات افتراضية) */
    (rep.decksPlan || []).filter(function (d) { return d.action === 'reuse' && d.reparentTo; }).forEach(function (d) {
      var row = Object.assign({}, d.deckRow || { id: d.flashkiId }, { id: d.flashkiId, parentId: d.reparentTo, updatedAt: now });
      statements.push(upStmt('decks', row));
    });
    var nativeLang = ((App.state && App.state.profile) || {}).nativeLang || 'ar';
    var warnings = [];
    var prep = Promise.resolve(); /* بناء عبارات التحديث تزامنياً قبل المعاملة — بلا كتابة خارج الذرية */
    const previous=new Map(),questionsByMeaning=new Map();
    if(rep.counts?.update){
      prep=Promise.all([App.db.getAll('meanings'),App.db.getAll('questions')]).then(([ms,qs])=>{
        ms.forEach(m=>previous.set(m.id,m));
        qs.forEach(q=>{if(!questionsByMeaning.has(q.meaningId))questionsByMeaning.set(q.meaningId,[]);questionsByMeaning.get(q.meaningId).push(q);});
      });
    }
    rep.notes.forEach(function (nr, noteIdx) {
      var m = nr.meaning;
      if (!m) return;
      var action = m._action;
      if (action === 'duplicate') return; /* تخطٍ آمن */
      if (action === 'new') {
        snapshot.createdMeanings.push(m.id);
        statements.push(upStmt('meanings', m));
        nr.questions.forEach(function (q, qi) {
          var qid = 'q-' + qTag + '-' + (m.ankiNoteId || m.id) + '-' + (q.ord != null ? q.ord : qi);
          var srs = rep.transfer ? mapSrs(q.ankiCard, pkg.colCrt, now, warnings, opts.mapSuspension) : App.srs.newState(now);
          /* المهمة 08: نقل التعليق — queue=-1 (معلقة) → suspendedUntil بموعد Anki المحفوظ.
           خيار خاص بالمسار المستقل (mapSuspension) — مسار apkg العادي لا يفعّله (سلوك 06 كما هو). */
          var suspendedUntil = null;
          if (opts.mapSuspension && q.ankiCard && q.ankiCard.queue === -1) {
            suspendedUntil = suspensionUntil(q.ankiCard, pkg.colCrt, now);
          }
          var dir = q.direction || 't2n';
          var langs = App.lang.fieldsFor(m.language, nativeLang);
          var promptLang = dir === 'n2t' ? langs.answerLang : langs.promptLang;
          var answerLang = dir === 'n2t' ? langs.promptLang : langs.answerLang;
          var qObj = {
            id: qid, meaningId: m.id, deckId: (q.ankiCard && rep.deckByDid && rep.deckByDid[q.ankiCard.did]) || m.deckId, skill: 'comprehension', direction: dir,
            promptLang: promptLang, answerLang: answerLang,
            ambiguous: false, hint: q.hint || '', holdUntil: null,
            suspendedUntil: suspendedUntil,
            ankiCardId: q.ankiCard ? String(q.ankiCard.id) : null,
            ankiDeckName: q.ankiCard && pkg.decks[q.ankiCard.did] ? pkg.decks[q.ankiCard.did].name : null,
            srs: srs, createdAt: now, updatedAt: now
          };
          snapshot.createdQuestionIds.push(qid);
          statements.push(upStmt('questions', qObj));
          var mirror = App.store.synthesizeCard(m, qObj);
          mirror.front = dir === 'n2t' ? (q.back != null ? q.back : m.translation) : (q.front != null ? q.front : m.lemma);
          mirror.back = dir === 'n2t' ? mirror.back : (q.back != null ? q.back : m.translation);
          statements.push(upStmt('cards', mirror));
        });
      } else if (action === 'update') {
        prep = prep.then(function () {
          return Promise.resolve(previous.get(m.id)).then(function (m0) {
            snapshot.updatedSnaps.push({ row: JSON.parse(JSON.stringify(m0)) });
            /* تحديث محتوى فقط — لا يستبدل التقدم المحلي ولا مواعيد الأسئلة */
            var mm = Object.assign({}, m0);
            mm.lemma = m.lemma; mm.originalForm = m.originalForm; mm.translation = m.translation;
            mm.notes = m.notes || mm.notes; mm.tags = m.tags && m.tags.length ? m.tags : mm.tags;
            mm.examples = m.examples && m.examples.length ? m.examples : mm.examples;
            mm.media = Object.assign({},mm.media||{},m.media||{});
            mm.ankiFields = m.ankiFields || mm.ankiFields;
            mm.ankiModel = m.ankiModel || mm.ankiModel;
            mm.updatedAt = now;
            statements.push(upStmt('meanings', mm));
            /* إعادة مواءمة المرايا للمحتوى الجديد بلا لمس الحالة الزمنية */
            return Promise.resolve(questionsByMeaning.get(m.id)).then(function (allQ) {
              (allQ || []).forEach(function (sq) {
                if (sq.meaningId !== mm.id || sq.deletedAt) return;
                statements.push(upStmt('cards', App.store.synthesizeCard(mm, sq)));
              });
            });
          });
        });
      }
    });
    if (warnings.length) rep.warnings = (rep.warnings || []).concat(warnings);
    return prep.then(async function () {
      if (rep.parentDeckId) {
        const active = new Map((await App.store.getDecks()).map(d=>[d.id,d]));
        if (!active.has(rep.parentDeckId) || rep.decksPlan.some(d=>d.action==='reuse' &&
            active.get(d.flashkiId)?.parentId !== d.parentId)) throw Error(App.t('importParentUnavailable'));
      }
      return { statements: statements, snapshot: snapshot };
    });
  }

  function commitPackage(pkg, rep, opts) {
    opts = opts || {};
    if(pkg.pending&&!opts.scoped&&App.deckMedia.scoped)
      return App.deckMedia.scoped(created=>commitPackage(pkg,rep,{...opts,scoped:true,created}));
    const media=pkg.pending?App.deckMedia.stage(pkg,rep,opts.onMedia,opts.created):Promise.resolve();
    return media.then(async()=>{await opts.onWrite?.();return buildImportOps(pkg,rep,opts);}).then(async function (built) {
      await opts.beforeCommit?.();
      if(opts.ops?.length)built.statements=opts.ops.concat(built.statements);
      var snapshot = built.snapshot;
      /* الالتزام ذري: أي خطأ (أو انقطاع محاكى للاختبار عبر _breakAt) يعني ROLLBACK كاملاً */
      return commitStatements(built.statements, opts).then(function (ran) {
        snapshot.createdDeckIds = (rep.decksPlan || []).filter(function (d) { return d.action === 'new'; }).map(function (d) { return d.flashkiId; });
        return { snapshot: snapshot, statements: built.statements.length, ran: ran };
      });
    });
  }

  /* تنفيذ العبارات ذرياً — نقطة حقن المسح المسبق للاستبدال الشامل (المهمة 08) */
  function commitStatements(statements, opts) {
    if (opts._breakAt != null) statements.splice(opts._breakAt, 0, { sql: 'APKG_BREAK_TEST', params: [] });
    return App.db.runAtomic(statements,opts.onRows,!!opts.ops?.length);
  }

  /* ═════════ الواجهة العامة ═════════ */
  App.apkg = {
    textCloze, LIMITS: LIMITS,
    openFile:openFile,openPackage: openPackage,
    convertPackage: convertPackage,
    commitPackage: commitPackage,
    buildImportOps: buildImportOps,
    commitStatements: commitStatements,
    sanitizeHtml: sanitizeHtml, stripTags: stripTags,
    setInflate: setInflate, parseZip: parseZip, readEntry: readEntry,
    mapSrs: mapSrs, suspensionUntil: suspensionUntil, FIELD_SYNONYMS: FIELD_SYNONYMS, planModel: planModel,
    idTagOf: idTagOf
  };
})();
