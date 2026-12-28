/* Flashki — srs.js : SM-2 spaced repetition algorithm (Anki-style, 4 ratings) */
(function () {
  'use strict';
  var App = window.App = window.App || {};
  var MIN = 60000, DAY = 86400000;

  /* المهمة 03 — سقف قابل للضبط للفواصل الجديدة منعاً لتجاوز نطاق التواريخ:
     يُطبَّق عند توليد فاصل جديد (التقييم) وفي المعاينة المعروضة على الأزرار معاً
     كي يتطابق الموعد المعروض مع المحفوظ — ولا يعيد جدولة أي بطاقة قائمة */
  var DEFAULT_MAX_INTERVAL_DAYS = 36500; /* 100 سنة — مثل Anki */

  function maxIntervalCap(maxDays) {
    var cap = Number(maxDays);
    if (!(cap > 0)) cap = DEFAULT_MAX_INTERVAL_DAYS;
    return Math.min(cap, DEFAULT_MAX_INTERVAL_DAYS);
  }
  function capInterval(days, maxDays) {
    return Math.min(Math.max(0, days), maxIntervalCap(maxDays));
  }

  function newState(now) {
    return { ease: 2.5, interval: 0, due: now || Date.now(), reps: 0, lapses: 0, status: 'new' };
  }

  /* rating: 'again' | 'hard' | 'good' | 'easy' — returns a NEW srs state
     (hard = نجاح بصعوبة: الفاصل يكبر ×1.2 مع خفض ease) */
  function apply(srs, rating, now, maxDays) {
    now = now || Date.now();
    var s = {
      ease: (srs && srs.ease) || 2.5,
      interval: (srs && srs.interval) || 0,
      due: (srs && srs.due) || now,
      reps: ((srs && srs.reps) || 0) + 1,
      lapses: (srs && srs.lapses) || 0,
      status: (srs && srs.status) || 'new'
    };
    if (rating === 'again') {
      s.lapses++;
      s.ease = Math.max(1.3, s.ease - 0.20);
      s.interval = 0;
      s.due = now + 10 * MIN;
      s.status = 'learning';
    } else if (rating === 'hard') {
      s.ease = Math.max(1.3, s.ease - 0.15);
      s.interval = s.interval > 0 ? Math.max(1, Math.round(s.interval * 1.2)) : 1;
      s.interval = capInterval(s.interval, maxDays);
      s.due = now + s.interval * DAY;
      s.status = 'review';
    } else if (rating === 'good') {
      s.interval = s.interval > 0 ? Math.round(s.interval * s.ease) : 1;
      s.interval = capInterval(s.interval, maxDays);
      s.due = now + s.interval * DAY;
      s.status = 'review';
    } else if (rating === 'easy') {
      s.ease = Math.min(3.2, s.ease + 0.15);
      s.interval = s.interval > 0 ? Math.max(2, Math.round(s.interval * s.ease * 1.25)) : 4;
      s.interval = capInterval(s.interval, maxDays);
      s.due = now + s.interval * DAY;
      s.status = 'review';
    } else {
      throw new RangeError('Invalid SRS rating: ' + String(rating));
    }
    return s;
  }

  /* projected next intervals (in days; again = minutes) for the rate buttons —
     بنفس السقف كي يتطابق المعروض مع ما سيُحفظ فعلاً عند التقييم */
  function preview(srs, maxDays) {
    var now = Date.now();
    var p = {};
    ['again', 'hard', 'good', 'easy'].forEach(function (r) {
      var s = apply(srs, r, now, maxDays);
      if (r === 'again') p[r] = { minutes: 10, days: 0 };
      else p[r] = { minutes: 0, days: s.interval };
    });
    return p;
  }

  App.srs = { newState: newState, apply: apply, preview: preview, capInterval: capInterval, maxIntervalCap: maxIntervalCap, DEFAULT_MAX_INTERVAL_DAYS: DEFAULT_MAX_INTERVAL_DAYS };
})();
