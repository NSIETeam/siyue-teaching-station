/* 题干里的公式：$…$ 行内、$$…$$ / \[…\] 独占一行、\(…\) 行内。
   和题库页那份 splitMath 同源，但这份给讲义编辑与导出共用：
   导出要按同一套切分结果决定哪几段转成图，预览和成品必须一致。 */
(function () {
  var loading = null;

  function load() {
    if (window.katex) return Promise.resolve(window.katex);
    if (loading) return loading;
    loading = new Promise(function (res, rej) {
      var css = document.querySelector('link[data-mathcss]');
      if (!css) {
        css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = 'css/katex.min.css';
        css.setAttribute('data-mathcss', '1');
        document.head.appendChild(css);
      }
      var s = document.createElement('script');
      s.src = 'js/vendor/katex.min.js';
      s.onload = function () { res(window.katex); };
      s.onerror = rej;
      document.head.appendChild(s);
    });
    return loading;
  }

  function looksLikeMath(body) {
    if (!body || !body.trim()) return false;
    if (body.length > 400) return false;
    if (/\s{2,}/.test(body)) return false;
    if (/^ | $/.test(body)) return false;
    return true;
  }

  function looksDisplay(body, force) {
    if (force) return true;
    if (/\\begin\{|\\\\/.test(body)) return true;
    return body.length > 80;
  }

  /* \$ 是字面美元符，跳过被反斜杠转义的 $ */
  function findClose(s, from, display) {
    for (var k = from; k < s.length; k++) {
      if (s[k] !== '$') continue;
      var b = 0, j = k - 1;
      while (j >= 0 && s[j] === '\\') { b++; j--; }
      if (b % 2) continue;
      if (display && s[k + 1] !== '$') continue;
      return k;
    }
    return -1;
  }

  function split(s) {
    var out = [], buf = '', i = 0;
    function pushText() {
      if (!buf) return;
      var clean = buf.replace(/\$\$/g, '').replace(/\$/g, '');
      if (clean) out.push({ t: 'text', s: clean });
      buf = '';
    }
    function pushMath(raw, forceDisplay) {
      var body = raw.trim();
      if (!body) return false;
      pushText();
      out.push({ t: 'math', s: body, d: looksDisplay(body, forceDisplay) });
      return true;
    }
    s = String(s || '');
    while (i < s.length) {
      var c = s[i];
      if (c === '\\' && s[i + 1] === '$') { buf += '$'; i += 2; continue; }
      if (c === '\\' && s[i + 1] === '[') {
        var j = s.indexOf('\\]', i + 2);
        if (j > i && looksLikeMath(s.slice(i + 2, j).trim())) {
          pushMath(s.slice(i + 2, j), true); i = j + 2; continue;
        }
      }
      if (c === '\\' && s[i + 1] === '(') {
        var j2 = s.indexOf('\\)', i + 2);
        if (j2 > i && looksLikeMath(s.slice(i + 2, j2).trim())) {
          pushMath(s.slice(i + 2, j2), false); i = j2 + 2; continue;
        }
      }
      if (c === '$') {
        var disp = s[i + 1] === '$';
        var start = disp ? i + 2 : i + 1;
        var je = disp ? findClose(s, start, true) : findClose(s, start, false);
        if (je > start && looksLikeMath(s.slice(start, je).trim())) {
          pushMath(s.slice(start, je), false); i = je + (disp ? 2 : 1); continue;
        }
        buf += disp ? '$$' : '$'; i += disp ? 2 : 1; continue;
      }
      buf += c; i++;
    }
    pushText();
    return out;
  }

  function has(s) {
    return split(s).some(function (p) { return p.t === 'math'; });
  }

  /* 把一个 DOM 节点里的文字排成公式；纯文字不动，免得把 $60 这种货币误伤 */
  function render(el, text, opt) {
    opt = opt || {};
    if (!el) return Promise.resolve();
    var parts = split(text);
    var plain = parts.every(function (p) { return p.t === 'text'; });
    if (plain) { el.textContent = String(text || ''); return Promise.resolve(); }
    return load().then(function (katex) {
      if (!el.isConnected) return;
      el.textContent = '';
      parts.forEach(function (p) {
        if (p.t === 'text') { el.appendChild(document.createTextNode(p.s)); return; }
        var span = document.createElement('span');
        span.className = p.d ? 'math-display' : 'math-inline';
        try {
          katex.render(p.s, span, { displayMode: p.d, throwOnError: false, strict: false, trust: false });
        } catch (e) {
          span.textContent = (p.d ? '$$' : '$') + p.s + (p.d ? '$$' : '$');
        }
        el.appendChild(span);
      });
      if (opt.onDone) opt.onDone();
    }).catch(function () {
      el.textContent = String(text || '');
    });
  }

  window.MathText = { load: load, split: split, has: has, render: render };
})();
