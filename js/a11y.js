/* ============ 可访问性 / 语义修复层 ============
   为什么放在运行时：9 个页面是 build-pages.py 从 index.html 展开的，页内标题
   由各模块自己 html 字符串拼出来（<div class="page-title">、<div class="card-title">）。
   逐个模块改 HTML 既容易漏、又会被下一次构建覆盖，所以统一在这里补语义：

   1) 标题层级：.page-title → <h1>（每页仅 1 个）、.card-title → <h2>，模块重渲染后自动补
   2) 焦点管理：弹窗/抽屉/单题面板 打开即入焦、Tab 循环、Esc 关闭、关闭后焦点回到触发元素
   3) icon-only 按钮补 aria-label
   4) 表格 th 补 scope="col"
   5) 跳过导航 + toast 活区声明

   不改任何模块代码：靠事件委托 + MutationObserver 认领 .modal-mask / .drawer-mask / .qsheet-mask。
   对外 API：A11y.init() / A11y.refresh() / A11y.trapFocus(el) / A11y.releaseFocus() / A11y.syncAccount()
*/
window.A11y = (function () {
  var inited = false;
  var trap = null;          /* {root, mask, prev} */
  var scanning = false;
  var timer = null;

  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function inDialog(el) { return !!(el.closest && el.closest('.modal,.drawer,.qsheet')); }

  /* ---------------- 1. 标题层级 ---------------- */

  function promote(src, tag) {
    var el = document.createElement(tag);
    Array.prototype.forEach.call(src.attributes, function (a) {
      if (a.name === 'class' || a.name === 'id') return;
      el.setAttribute(a.name, a.value);
    });
    el.className = src.className;
    if (src.id) el.id = src.id;
    el.innerHTML = src.innerHTML;
    return el;
  }

  function pageName() {
    var c = document.getElementById('crumb-current');
    var t = c ? (c.textContent || '').trim() : '';
    if (t) return t;
    if (window.App && App.ROUTES && App.current && App.ROUTES[App.current]) return App.ROUTES[App.current].name;
    return '教研工作台';
  }

  function fixHeadings() {
    var content = document.getElementById('content');
    if (!content) return;

    /* 页面标题：第一个 .page-title 提成 h1，多出来的降为 h2 */
    var titles = qsa('.page-title', content).filter(function (el) { return !inDialog(el); });
    titles.forEach(function (el, i) {
      var want = i === 0 ? 'h1' : 'h2';
      if (el.tagName.toLowerCase() === want) return;
      var n = promote(el, want);
      if (el.parentNode) el.parentNode.replaceChild(n, el);
    });

    /* 卡片标题：.card-title → h2（.card-title 里可能还有 span，原样带着走） */
    qsa('.card-title', content).forEach(function (el) {
      if (el.tagName.toLowerCase() === 'h2') return;
      var n = promote(el, 'h2');
      if (el.parentNode) el.parentNode.replaceChild(n, el);
    });

    /* 保证每页有且仅有 1 个 h1：模块没给页面标题时，补一个屏幕阅读器可见的 h1 */
    var h1s = qsa('h1', content);
    if (!h1s.length) {
      var h = document.createElement('h1');
      h.className = 'sr-only sr-only-title';
      h.setAttribute('data-a11y-h1', '1');
      h.textContent = pageName();
      content.insertBefore(h, content.firstChild);
    } else if (h1s.length > 1) {
      h1s.slice(1).forEach(function (el) {
        var n = promote(el, 'h2');
        if (el.parentNode) el.parentNode.replaceChild(n, el);
      });
    } else if (h1s[0].hasAttribute('data-a11y-h1')) {
      /* 换了页（页内路由）时把兜底 h1 的文字跟上导航 */
      h1s[0].textContent = pageName();
    }
  }

  /* ---------------- 2. icon-only 按钮的标签 ---------------- */

  var ICON_LABEL = {
    menu: '打开导航', search: '搜索', cart: '候选篮', check: '确认',
    info: '说明', close: '关闭', plus: '新建', shelf: '讲义库',
    builder: '自动组讲义', editor: '讲义编辑', templates: '模板',
    upload: '上传', library: '题库', tagger: 'AI 打标',
    security: '水印与分发', spark: '模型', dashboard: '概览', empty: '操作'
  };

  function guessLabel(b) {
    /* a) 有 data-icon 的，按图标名给中文名 */
    var ic = b.querySelector('[data-icon]');
    if (ic && ic.dataset.icon && ICON_LABEL[ic.dataset.icon]) return ICON_LABEL[ic.dataset.icon];
    /* b) 关闭图标（两条对角线）→ 关闭 */
    var svg = b.querySelector('svg');
    if (svg) {
      var raw = svg.innerHTML || '';
      if (/M6\s*6\s*l\s*12\s*12/i.test(raw) || /M18\s*6\s*L\s*6\s*18/i.test(raw)) return '关闭';
      if (b.closest('.drawer-h,.modal-h,.qsheet-h,.sheet-h,.card-head,.panel-head')) return '关闭';
    }
    /* c) 表格行里的图标按钮：跟着行里第一列标题走 */
    var tr = b.closest('tr');
    if (tr && tr.cells && tr.cells.length) {
      var t = (tr.cells[0].textContent || '').replace(/\s+/g, ' ').trim();
      if (t) return '操作：' + t.slice(0, 24);
    }
    /* d) 兜底 */
    return '更多操作';
  }

  function labelIconButtons(root) {
    qsa('button', root).forEach(function (b) {
      if (b.getAttribute('aria-label') || b.getAttribute('title') || b.getAttribute('aria-labelledby')) return;
      if ((b.innerText || '').trim()) return;             /* 有可见文字就不用补 */
      b.setAttribute('aria-label', guessLabel(b));
    });
  }

  /* ---------------- 3. 表格语义 ---------------- */

  function fixTables(root) {
    qsa('table thead th', root).forEach(function (th) {
      if (!th.getAttribute('scope')) th.setAttribute('scope', 'col');
    });
  }

  /* ---------------- 4. toast 活区 ---------------- */

  function toastRegion() {
    var w = document.getElementById('toastWrap');
    if (!w) return;
    if (!w.getAttribute('role')) w.setAttribute('role', 'status');
    if (!w.getAttribute('aria-live')) w.setAttribute('aria-live', 'polite');
  }

  /* ---------------- 4.5 页面说明（给空 page-head 的页面补一句用途） ----------------
     页面头是模块拼的；有几个页面留了空的 .page-head，老师进来只看得到控件、
     看不到「这一页干什么」。文案集中放这里，将来的归属是各模块自己（js/modules/*.js）。 */
  var PAGE_INTRO = {
    upload: '导入的题默认进「我的个人空间」，不汇入公共库；同名题干自动去重，已改过的题不会被覆盖。字段没自动识别时，下一步可以手工映射到题面、答案、知识点。'
  };

  function ensurePageIntro() {
    var head = document.querySelector('#content .page-head');
    if (!head || head.children.length) return;
    var cur = (window.App && App.current) || '';
    var text = PAGE_INTRO[cur];
    if (!text) return;
    var d = document.createElement('div');
    d.className = 'page-desc';
    d.setAttribute('data-a11y-intro', '1');
    d.textContent = text;
    head.appendChild(d);
  }

  /* ---------------- 5. 跳过导航 ---------------- */
  function ensureSkipLink() {
    var content = document.getElementById('content');
    if (content && !content.hasAttribute('tabindex')) content.setAttribute('tabindex', '-1');
    /* 侧栏是 <nav>，给个名字，读屏跳「导航区域」时才有意义 */
    var nav = document.getElementById('nav');
    if (nav && !nav.getAttribute('aria-label')) nav.setAttribute('aria-label', '主导航');
    if (document.querySelector('.skip-link')) return;
    var a = document.createElement('a');
    a.className = 'skip-link';
    a.href = '#content';
    a.textContent = '跳到主要内容';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var c = document.getElementById('content');
      if (!c) return;
      c.setAttribute('tabindex', '-1');
      c.focus({ preventScroll: true });
      c.scrollIntoView({ block: 'start' });
    });
    if (document.body) document.body.insertBefore(a, document.body.firstChild);
  }

  /* ---------------- 6. 焦点陷阱 ---------------- */

  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

  function focusables(root) {
    return qsa(FOCUSABLE, root).filter(function (el) {
      if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
      var cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      return el.getClientRects().length > 0;
    });
  }

  function onKey(e) {
    if (!trap) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      var mask = trap.mask;
      /* 各模块自己认「点遮罩关闭」，这里代一次点击，不改它们的代码 */
      if (mask) {
        try {
          mask.dispatchEvent(new MouseEvent('click', { bubbles: false, cancelable: true }));
        } catch (err) {
          if (mask.id === 'modalMask' && window.Utils) Utils.closeModal();
        }
      }
      return;
    }
    if (e.key !== 'Tab') return;
    var list = focusables(trap.root);
    if (!list.length) { e.preventDefault(); try { trap.root.focus(); } catch (err) {} return; }
    var first = list[0], last = list[list.length - 1], act = document.activeElement;
    var inside = trap.root.contains(act);
    if (e.shiftKey && (act === first || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (act === last || !inside)) { e.preventDefault(); first.focus(); }
  }

  function trapFocus(root, mask) {
    if (!root) return;
    if (trap && trap.root === root) return;
    releaseFocus(true);
    trap = { root: root, mask: mask || null, prev: document.activeElement };
    if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
    var first = focusables(root)[0] || root;
    try { first.focus({ preventScroll: false }); } catch (e) { try { root.focus(); } catch (e2) {} }
    document.addEventListener('keydown', onKey, true);
  }

  function releaseFocus(silent) {
    if (!trap) return;
    var prev = trap.prev;
    document.removeEventListener('keydown', onKey, true);
    trap = null;
    if (silent) return;
    /* 关闭后焦点回到点开它的那个按钮 */
    if (prev && prev.isConnected && typeof prev.focus === 'function') {
      try { prev.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function isOpenMask(mask) {
    if (!mask || !mask.isConnected) return false;
    if (mask.id === 'modalMask') return !mask.hidden;
    if (mask.hasAttribute('hidden')) return false;
    var cs = window.getComputedStyle(mask);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  var DIALOGS = [
    ['.modal-mask', '.modal'],
    ['.drawer-mask', '.drawer'],
    ['.qsheet-mask', '.qsheet']
  ];

  function scanDialogs() {
    var open = null;
    DIALOGS.forEach(function (pair) {
      qsa(pair[0]).forEach(function (m) {
        if (isOpenMask(m)) open = { mask: m, dlg: m.querySelector(pair[1]) || m.querySelector('[role="dialog"]') || m };
      });
    });
    if (open) {
      if (!trap || trap.mask !== open.mask) trapFocus(open.dlg, open.mask);
      return;
    }
    if (trap) releaseFocus();   /* 面板被关掉（节点移除或 hidden）→ 交还焦点 */
  }

  /* ---------------- 7. 顶栏账号入口 ---------------- */

  function ensureAccountBtn() {
    var bar = document.querySelector('.topbar');
    if (!bar) return;
    var b = document.getElementById('acctBtn');
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      b.id = 'acctBtn';
      b.className = 'acct-btn';
      b.setAttribute('aria-haspopup', 'dialog');
      b.innerHTML = '<span class="acct-av" aria-hidden="true">登</span><span class="acct-name">登录</span>';
      bar.appendChild(b);
    }
    /* 模板里可能已经带了按钮，绑定只做一次 */
    if (b.dataset.a11yBound !== '1') {
      b.dataset.a11yBound = '1';
      b.addEventListener('click', function () {
        if (window.App && App.account) App.account();
        else if (window.Utils) Utils.toast('账号服务未接入', 'err');
      });
    }
  }

  function syncAccount() {
    var b = document.getElementById('acctBtn');
    if (!b) return;
    var u = null, logged = false;
    try {
      logged = !!(window.Real && Real.ready && Real.ready());
      u = window.Real && Real.user ? Real.user() : null;
    } catch (e) {}
    var av = b.querySelector('.acct-av'), nm = b.querySelector('.acct-name');
    var named = logged && u && u.name;
    b.classList.toggle('is-guest', !named);
    if (named) {
      if (av) av.textContent = u.name.slice(0, 1);
      if (nm) nm.textContent = u.name;
      b.setAttribute('aria-label', '当前账号 ' + u.name + '，点击查看或退出');
      b.title = '当前账号 ' + u.name;
    } else {
      if (av) av.textContent = '登';
      if (nm) nm.textContent = '登录';
      b.setAttribute('aria-label', '登录教研工作台');
      b.title = '登录教研工作台';
    }
  }

  /* ---------------- 8. 统一刷新 + 观察 ---------------- */

  function refresh() {
    var content = document.getElementById('content');
    if (!content) return;
    fixHeadings();
    labelIconButtons(content);
    fixTables(content);
    ensurePageIntro();
    toastRegion();
    ensureAccountBtn();
    syncAccount();
    var m = document.querySelector('.modal');
    if (m) { labelIconButtons(m); fixTables(m); }
    scanning = false;
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; refresh(); scanDialogs(); }, 90);
  }

  function observe() {
    if (!window.MutationObserver) return;
    var obs = new MutationObserver(function () {
      scanDialogs();
      schedule();
    });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  }

  function init() {
    if (inited) return;
    inited = true;
    ensureSkipLink();
    toastRegion();
    ensureAccountBtn();
    refresh();
    scanDialogs();
    observe();
    /* 模块重渲染（App.render / 局部 innerHTML）后补一次：refresh 内部已节流 */
    document.addEventListener('siyue:rendered', schedule);
  }

  return {
    init: init,
    refresh: refresh,
    trapFocus: trapFocus,
    releaseFocus: releaseFocus,
    syncAccount: syncAccount,
    ready: function () { return inited; }
  };
})();

/* 正常加载时（build 出来的 <script src="js/a11y.js">）在解析完成后启动；
   被 app.js 动态兜底注入时 readyState 已不是 loading，setTimeout 即可 */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { window.A11y.init(); });
} else {
  setTimeout(function () { window.A11y.init(); }, 0);
}
