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
  let currentPlayer = null, mediaRequest = 0, ownedUrl = null;
  function stopSource() {
    mediaRequest++;
    const player = currentPlayer;
    currentPlayer = null;
    if (player) {
      player.onended = player.onerror = null;
      try { player.pause(); player.removeAttribute('src'); player.load(); } catch (_) {}
    }
    if (ownedUrl) { URL.revokeObjectURL(ownedUrl); ownedUrl = null; }
  }

  async function playSource(source, fallback) {
    if (!source) return;
    App.tts?.cancel?.();
    stopSource();
    const request = mediaRequest;
    function failed(error) {
      if (request !== mediaRequest) return;
      stopSource();
      if (fallback) fallback();
      else App.util.toast(error.message, 'error');
    }
    try {
      if (App.deckMedia?.ref(source)) source = await App.deckMedia.load(source);
      if (request !== mediaRequest) return;
      if (source instanceof Blob) source = ownedUrl = URL.createObjectURL(source);
      const player = currentPlayer = new Audio(source);
      player.onended = () => { if (request === mediaRequest) stopSource(); };
      player.onerror = () => failed(new Error(App.state.lang === 'ar' ? 'تعذّر تشغيل الصوت' : 'Audio unavailable'));
      await player.play();
    } catch (error) { failed(error); }
  }

  App.audio = { supported: supported, toggle: toggle, play: play, clear: clear, attach: attach, playSource: playSource, stop: stopSource };
})();
