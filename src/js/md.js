/* ═══════════════════════════════════════════════════════════════════════════
   المهمة 19 — محلّل Markdown مبسّط لقراءة القصص (بحسب طلب صاحب المشروع)
   النطاق: قراءة فقط — عناوين وعناوين مصغرة وفقرات واقتباسات (متداخلة) وتوكيد
   بسيط وقوائم عادية وفواصل — بلا جداول ولا رياضيات ولا مفردات ولا هوامش ولا
   روابط قابلة للنقر.
   المبادئ الصارمة:
   1) لا تنفيذ للمحتوى المضمن: كل HTML خام يُهرَّب نصاً.
   2) لا تحميل موارد خارجية ولا روابط: الصور والروابط تظهر نصاً بديلاً فقط.
   3) الاتجاه لكل كتلة: أول حرف قوي يحدد dir (عربي rtl / لاتيني ltr).
   4) الترقيم والفراغات محفوظة: تهريب أولًا — لا تحويلات ذكية ولا تقليم.
   5) دوال نقية (نص ← HTML) بلا أي وصول DOM.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var App = window.App;

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  /* أول حرف قوي الاتجاه في النص — عبري أو عربي → RTL، وإلا LTR */
  var RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
  function baseDir(text) { return RTL_RE.test(text) ? 'rtl' : 'ltr'; }
  function dirOf(text) { return baseDir(text); }
  function wrap(tag, cls, innerHtml, raw) {
    var d = dirOf(raw || innerHtml.replace(/<[^>]+>/g, ''));
    return '<' + tag + ' class="md-' + cls + '" dir="' + d + '">' + innerHtml + '</' + tag + '>';
  }

  /* توكيد سطري بسيط: عريض/مائل/شطب/شفرة — على نص مُهرَّب */
  function inline(text) {
    var codes = [];
    text = text.replace(/`([^`\n]+)`/g, function (_, c) {
      codes.push('<code class="md-code">' + c + '</code>');
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong class="md-strong">$1</strong>');
    text = text.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em class="md-em">$2</em>');
    text = text.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em class="md-em">$2</em>');
    text = text.replace(/~~([^~\n]+)~~/g, '<del class="md-del">$1</del>');
    text = text.replace(new RegExp('\u0000(\\d+)\u0000', 'g'), function (_, i) { return codes[+i]; });
    return text;
  }

  /* الكتل: عناوين، فقرات، اقتباسات متداخلة، قوائم عادية، فاصل */
  function renderBlocks(lines) {
    var out = [];
    var i = 0;
    var n = lines.length;
    while (i < n) {
      var line = lines[i];

      if (/^\s*$/.test(line)) { i++; continue; }

      /* عنوان من مستوى إلى ستة — عناوين القصة وعناوينها المصغرة */
      var h = /^(#{1,6})\s+(.*?)(?:\s+#+\s*)?$/.exec(line);
      if (h) {
        var lvl = h[1].length;
        out.push('<h' + lvl + ' class="md-h" dir="' + dirOf(h[2]) + '">' + inline(h[2]) + '</h' + lvl + '>');
        i++; continue;
      }

      /* فاصل أفقي */
      if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(line)) { out.push('<hr class="md-hr" />'); i++; continue; }

      /* اقتباس > متداخل (حوار القصة) */
      if (/^\s*&gt;/.test(line) || /^\s*>/.test(line)) {
        var qb = [];
        while (i < n && (/^\s*&gt;/.test(lines[i]) || /^\s*>/.test(lines[i]))) {
          qb.push(lines[i].replace(/^\s*(&gt;|>)\s?/, ''));
          i++;
        }
        out.push(wrap('blockquote', 'quote', renderBlocks(qb), qb.join(' ')));
        continue;
      }

      /* قوائم عادية (نقطية/مرقمة) متداخلة بالمحاذاة — بلا صناديق مهام */
      var lm = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (lm) {
        var ordered = /\d/.test(lm[2][0]);
        var items = [];
        while (i < n) {
          var mi = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
          if (mi && /\d/.test(mi[2][0]) === ordered) {
            items.push({ indent: mi[1].length, html: inline(mi[3]), raw: mi[3] });
            i++;
            while (i < n && /^\s+\S/.test(lines[i]) && !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i])) {
              items[items.length - 1].html += '<br>' + inline(lines[i].trim());
              i++;
            }
          } else break;
        }
        var stack = [];
        items.forEach(function (it) {
          var level = Math.floor(it.indent / 2);
          while (stack.length > level + 1) stack.pop();
          while (stack.length < level + 1) {
            stack.push({ open: ordered ? '<ol class="md-list">' : '<ul class="md-list">', close: ordered ? '</ol>' : '</ul>', parts: [] });
          }
          stack[level].parts.push(wrap('li', 'item', it.html, it.raw));
        });
        stack.forEach(function (cont) { out.push(cont.open + cont.parts.join('') + cont.close); });
        continue;
      }

      /* فقرة — تجميع حتى سطر فارغ أو بداية كتلة معروفة، الأسطر الداخلية كسر صلب */
      var para = [line];
      i++;
      while (i < n && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|\s*>|\s*&gt;|\s*([-*+]|\d+[.)])\s+)/.test(lines[i])) {
        para.push(lines[i]); i++;
      }
      var rawP = para.join('\n');
      var htmlP = para.map(function (l) { return inline(l); }).join('<br>\n');
      out.push(wrap('p', 'para', htmlP, rawP));
    }
    return out.join('\n');
  }

  App.md = {
    /* نص Markdown ← HTML آمن لقراءة القصص. opts: {plain:true} بلا غلاف */
    render: function (mdText, opts) {
      var lines = esc(String(mdText || '')).replace(/\r\n?/g, '\n').split('\n');
      var body = renderBlocks(lines);
      return (opts && opts.plain) ? body : '<div class="md-body">' + body + '</div>';
    },
    /* نص خالص بلا علامات التوكيد — للتصدير النصي (الترقيم والفراغات كما هي) */
    toPlainText: function (mdText) {
      var s = String(mdText || '').replace(/\r\n?/g, '\n');
      s = s.replace(/^#{1,6}\s+/gm, '');
      s = s.replace(/^\s*([-*_])\s*(?:\1\s*){2,}$/gm, '');
      s = s.replace(/^\s*&gt;|^\s*>\s?/gm, '');
      s = s.replace(/^\s*[-*+]\s+/gm, '');
      s = s.replace(/^\s*\d+[.)]\s+/gm, '');
      s = s.replace(/`([^`\n]+)`/g, '$1');
      s = s.replace(/\*\*([^*\n]+)\*\*/g, '$1');
      s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1$2');
      s = s.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1$2');
      s = s.replace(/~~([^~\n]+)~~/g, '$1');
      return s;
    },
    _esc: esc, _dirOf: dirOf, _inline: inline
  };
})();
