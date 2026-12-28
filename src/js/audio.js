/* Flashki — audio.js : real microphone recording via MediaRecorder */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var U = App.util;

  var REC_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', ''];

  function pickMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    for (var i = 0; i < REC_MIME_CANDIDATES.length; i++) {
      var m = REC_MIME_CANDIDATES[i];
      if (!m) return '';
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {}
    }
    return '';
  }

  function supported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== 'undefined');
  }

  /* أندرويد: إذن RECORD_AUDIO يُطلب من النظام عبر الجسر الأصلي أولاً —
     بدونه يرفض الويب فيو getUserMedia دائماً (التنفيذ في platform-android.js) */
  function ensureMicPermission() {
    if (App.androidPerms && App.androidPerms.mic) return App.androidPerms.mic();
    return Promise.resolve(true);
  }

  /* container = .voice-recorder element */
  function toggle(container) {
    if (container._recState === 'recording') { stop(container); return; }
    if (container._blob) { play(container); return; }
    if (container._recState === 'starting') return;
    if (!supported()) { U.toast(App.t('recDenied'), 'error'); return; }

    container._recState = 'starting';
    var startRecording = function () {
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        var opts = {};
        var mime = pickMime();
        if (mime) opts.mimeType = mime;
        var rec;
        try { rec = new MediaRecorder(stream, opts); }
        catch (e) { rec = new MediaRecorder(stream); }
        var chunks = [];
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
          var type = rec.mimeType || mime || 'audio/webm';
          var blob = new Blob(chunks, { type: type });
          container._blob = blob;
          container._recState = 'idle';
          if (blob.size < 800) { U.toast(App.t('recTooShort'), 'error'); container._blob = null; paintIdle(container); return; }
          container.classList.remove('recording');
          container.classList.add('has-audio');
          var timeEl = container.querySelector('.rec-time');
          if (timeEl) timeEl.textContent = fmtSecs(container._seconds || 0);
          U.toast(App.t('recSaved'), 'success');
        };
        container._recorder = rec;
        container._chunks = chunks;
        container._seconds = 0;
        container._recState = 'recording';
        container.classList.add('recording');
        container.classList.remove('has-audio');
        var timeEl = container.querySelector('.rec-time');
        if (timeEl) timeEl.textContent = '0:00';
        rec.start(250);
        if (container._interval) clearInterval(container._interval);
        container._interval = setInterval(function () {
          container._seconds++;
          if (timeEl) timeEl.textContent = fmtSecs(container._seconds);
        }, 1000);
      }).catch(function () {
        container._recState = 'idle';
        U.toast(App.t('recDenied'), 'error');
      });
    };

    ensureMicPermission().then(function (granted) {
      if (granted) startRecording();
      else {
        container._recState = 'idle';
        U.toast(App.t('recDenied'), 'error');
      }
    });
  }

  function stop(container) {
    if (container._interval) { clearInterval(container._interval); container._interval = null; }
    try { if (container._recorder && container._recorder.state !== 'inactive') container._recorder.stop(); } catch (e) {}
  }

  function play(container) {
    if (!container._blob) return;
    try {
      if (container._audio) { try { container._audio.pause(); } catch (e) {} }
      if (typeof container._blob === 'string') {
        var aStr = new Audio(container._blob);
        container._audio = aStr;
        aStr.play().catch(function (e) { console.warn('Audio play failed', e); });
        return;
      }
      var url = URL.createObjectURL(container._blob);
      var a = new Audio(url);
      container._audio = a;
      a.onended = function () { URL.revokeObjectURL(url); };
      a.play().catch(function (e) { console.warn('Audio play failed', e); });
    } catch (e) { U.toast(App.t('recDenied'), 'error'); }
  }

  function clear(container) {
    stop(container);
    container._blob = null;
    container._seconds = 0;
    paintIdle(container);
  }

  function paintIdle(container) {
    container.classList.remove('recording', 'has-audio');
    var timeEl = container.querySelector('.rec-time');
    if (timeEl) timeEl.textContent = '0:00';
  }

  /* attach a saved blob into a recorder container (edit mode) */
  function attach(container, blob) {
    container._blob = blob || null;
    container._seconds = 0;
    if (blob) {
      container.classList.add('has-audio');
      var timeEl = container.querySelector('.rec-time');
      if (timeEl) timeEl.textContent = '—';
    } else paintIdle(container);
  }

  function fmtSecs(s) {
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /* (+15) صوت واحد في كل لحظة: playSource يتتبع العنصر الحالي، وstop يوقفه —
     تُستدعى عند القلب والانتقال بين البطاقات كي لا يتداخل صوت قديم مع جديد */
  var _currentSrc = null;
  let mediaRequest=0;
  function stopSource() {
    mediaRequest++;
    if (!_currentSrc) return;
    try {
      _currentSrc.pause();
      try { _currentSrc.currentTime = 0; } catch (e2) {}
    } catch (e) {}
    _currentSrc = null;
  }

  function playSource(source) {
    if (!source) return;
    try {
      stopSource(); /* التشغيل الجديد يوقف القديم */
      if(App.deckMedia?.ref(source)){
        const request=mediaRequest;
        return App.deckMedia.load(source).then(url=>{if(request===mediaRequest)playSource(url);}).catch(e=>App.util.toast(e.message,'error'));
      }
      if (typeof source === 'string') {
        var a = new Audio(source);
        _currentSrc = a;
        a.play().catch(function (e) { console.warn('Audio play failed', e); });
      } else if (source instanceof Blob) {
        var url = URL.createObjectURL(source);
        var a2 = new Audio(url);
        a2.onended = function () { URL.revokeObjectURL(url); if (_currentSrc === a2) _currentSrc = null; };
        _currentSrc = a2;
        a2.play().catch(function (e) { console.warn('Audio play failed', e); });
      }
    } catch (e) {
      console.warn('playSource error', e);
    }
  }

  App.audio = { supported: supported, toggle: toggle, play: play, clear: clear, attach: attach, playSource: playSource, stop: stopSource };
})();
