/* ============ 讲义导出（思跃版式） ============
   版式引擎是 ES module，本文件是经典脚本，用动态 import 桥接。
   导出结果与旧工作台同源：首页简介、自动目录（真实页码）、模块对照表、
   每模块题量、知识梳理，PDF 是可选中的真文字，Word 是手写 OOXML。

   水印身份统一在这里生成（stamp + 接收人哈希 + 日期），三条渠道用同一份 payload：
     · PDF：元数据 Subject/Keywords + 每页 3 Tr 不可见文本 + 每页浅灰页脚
     · Word：core.xml + 页脚可见行 + 正文末尾 w:vanish 隐藏行
     · Markdown：YAML front matter 明文 + 文末零宽字符
*/
(function () {
  const HERE = new URL('.', document.currentScript.src);
  const QUERY = new URL(document.currentScript.src).search;
  let engine = null;

  function load() {
    if (!engine) engine = import(HERE.href + 'index.mjs' + QUERY);
    return engine;
  }

  /* 每份讲义单独记住老师调过的导出设置 */
  const SET_KEY = id => 'tr_export_' + id;
  function settings(id) {
    const draft = window.Store?.draft?.(id);
    if (draft) return draft.editorLayout || {};
    try { return JSON.parse(localStorage.getItem(SET_KEY(id)) || '{}'); } catch (e) { return {}; }
  }
  function saveSettings(id, patch) {
    const next = {...settings(id), ...patch};
    const draft = window.Store?.draft?.(id);
    if (draft) {
      draft.editorLayout = next;
      Store.saveHandout(draft);
      return next;
    }
    try { localStorage.setItem(SET_KEY(id), JSON.stringify(next)); } catch (e) {}
    return next;
  }

  function safeName(text) {
    return String(text || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
  }
  /** 文件名：<讲义标题>[-<接收人>].<ext> */
  function filename(handout, ext, recipient) {
    const base = safeName(handout.title || '讲义') || '讲义';
    const who = safeName(recipient || '');
    return base + (who ? '-' + who : '') + '.' + ext;
  }

  /* 导出 API 根：批注脚本按自身 <script src> 推断，这里同样从 bridge.js 的位置推。
     正式站静态资源和 /api 同域，本地 8766 则回落到 annotate 服务的 8799。 */
  var API_ROOT = null;
  function apiRoot() {
    if (API_ROOT) return API_ROOT;
    try {
      var src = document.currentScript && document.currentScript.src;
      var here = new URL('.', src || location.href).href.replace(/js\/export\/$/, '');
      API_ROOT = here.replace(/\/$/, '') + '/api';
    } catch (e) { API_ROOT = '/api'; }
    return API_ROOT;
  }

  /* ---------- 水印身份 ---------- */
  const pad = (n, w) => String(n).padStart(w || 2, '0');
  function dateKey(d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); }
  function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /** 当天第 N 号分发编号：DIST-20261205-0001（序号取自本机分发记录，同一天递增）
   *  另外带一个会话内计数器：编辑页连续导出几次（不进 distRecords）也不会撞号。 */
  let seqKey = '', seqToday = 0;
  function nextStamp(date) {
    const d = date || new Date();
    const key = dateKey(d);
    if (key !== seqKey) { seqKey = key; seqToday = 0; }
    let recs = [];
    try { recs = (window.Store && Store.settings().distRecords) || []; } catch (e) { recs = []; }
    const used = recs.filter(r => String(r.stamp || '').indexOf('DIST-' + key + '-') === 0).length;
    seqToday = Math.max(seqToday, used) + 1;
    return 'DIST-' + key + '-' + pad(seqToday, 4);
  }

  /** 接收人 → 12 位十六进制：中文写不进 PDF 的 ASCII 文本层，用哈希保证可写、可比对。
   *  crypto.subtle 只在安全上下文可用，取不到时退回 FNV-1a 双寄存器（仍是确定的 12 位）。 */
  async function hashRecipient(text) {
    const s = String(text || '');
    try {
      if (window.crypto && crypto.subtle && typeof crypto.subtle.digest === 'function') {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
      }
    } catch (e) { /* 退到本地哈希 */ }
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 + c + i, 0x85ebca6b) >>> 0;
    }
    return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12);
  }

  /** 生成这次导出的水印身份。payload 形如 DIST-20261205-0001|u8f3a2c9d1e4b|2026-12-05 */
  async function watermarkOf(handout, kind, opts) {
    const o = opts || {};
    const at = new Date();
    const stamp = String(o.stamp || '').trim() || nextStamp(at);
    const recipient = String(o.recipient || '').trim();
    const hash = await hashRecipient(recipient || ('handout:' + (handout && handout.id)));
    const payload = String(o.payload || '').trim() || [stamp, 'u' + hash, dateStr(at)].join('|');
    return {
      stamp, recipient, hash, payload, kind: kind || '',
      date: dateStr(at), at: at.toISOString(),
      visible: '思跃教研 · ' + stamp + (recipient ? ' · 仅限 ' + recipient + ' 使用' : ''),
    };
  }

  /* ---------- 阶段进度（轻量：顶部细条 + 右下角状态，不依赖额外样式表） ---------- */
  const STEPS = 4;
  function progressBar(button) {
    let btn = button || null;
    let btnText = null;
    if (!btn) { try { btn = document.querySelector('#exportBtn'); } catch (e) { btn = null; } }
    const wrap = document.createElement('div');
    wrap.setAttribute('id', 'expProgress');
    wrap.style.cssText = 'position:fixed;left:0;right:0;top:0;height:3px;background:rgba(60,38,16,.10);z-index:2147483000;pointer-events:none';
    const bar = document.createElement('div');
    bar.style.cssText = 'height:100%;width:0%;background:#f97316;transition:width .18s ease';
    wrap.appendChild(bar);
    const tip = document.createElement('div');
    tip.setAttribute('role', 'status');
    tip.style.cssText = 'position:fixed;top:10px;right:12px;z-index:2147483001;background:rgba(42,27,14,.90);color:#fff;'
      + 'font:600 12px/1.4 -apple-system,"PingFang SC",sans-serif;padding:5px 10px;border-radius:999px;pointer-events:none;'
      + 'box-shadow:0 4px 14px rgba(60,38,16,.18)';
    tip.textContent = '导出中 0/' + STEPS;
    document.body.appendChild(wrap);
    document.body.appendChild(tip);
    const cleanup = delay => setTimeout(() => { wrap.remove(); tip.remove(); }, delay);
    return {
      async step(i, label) {
        const n = Math.max(1, Math.min(STEPS, Number(i) || 1));
        bar.style.width = Math.round(n / STEPS * 100) + '%';
        tip.textContent = '导出中 ' + n + '/' + STEPS + (label ? ' · ' + label : '');
        if (btn) {
          if (btnText === null) btnText = btn.textContent;
          btn.textContent = '导出中 ' + n + '/' + STEPS;
        }
        // 让浏览器有机会先把这一帧画出来，再做后面的同步计算
        await new Promise(r => setTimeout(r, 16));
      },
      done() {
        bar.style.width = '100%';
        tip.textContent = '导出完成';
        if (btn && btnText !== null) btn.textContent = btnText;
        cleanup(420);
      },
      fail(err) {
        bar.style.background = '#dc2626';
        bar.style.width = '100%';
        tip.textContent = '导出失败：' + ((err && err.message) || err);
        if (btn && btnText !== null) btn.textContent = btnText;
        cleanup(1800);
      },
    };
  }

  /* ---------- 服务端留痕 ---------- */
  /** POST /api/exports。返回 {ok, item} / {ok:false, error}，从不抛异常，
   *  这样「入库失败」也能在界面上说清楚，而不是把整次导出搞挂。 */
  /* 服务端记录接口要登录态：与 js/real.js 用同一份 token，读不到就按匿名处理 */
  function authHeaders(extra) {
    var h = Object.assign({}, extra || {});
    try {
      var t = sessionStorage.getItem('siyue_web_token') || '';
      if (t) h.Authorization = 'Bearer ' + t;
    } catch (e) { /* 隐私模式下读不到，按匿名走 */ }
    return h;
  }

  async function sendRecord(body) {
    try {
      const res = await fetch(apiRoot() + '/exports', {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body || {}), keepalive: true,
      });
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      const data = await res.json().catch(() => null);
      return { ok: true, item: data && data.item };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  }

  /** 读服务端导出记录（跨设备溯源用）；不可达时返回 null，由界面标「未入库」 */
  async function serverRecords() {
    try {
      const res = await fetch(apiRoot() + '/exports', { headers: authHeaders({ Accept: 'application/json' }) });
      if (!res.ok) return null;
      const data = await res.json();
      return Array.isArray(data && data.items) ? data.items : null;
    } catch (e) { return null; }
  }

  function logExport(handout, kind, wm, stats, opts) {
    const o = opts || {};
    return sendRecord({
      handoutId: handout.id,
      title: handout.title,
      // 分发包用 dist 标记，便于服务端把「发出去的那一份」和普通导出区分开
      kind: o.dist ? 'dist' : kind,
      format: kind,
      payload: wm.payload,
      questions: stats && stats.questions,
      modules: stats && stats.modules,
      paper: (settings(handout.id).paper || 'A4'),
      stamp: wm.stamp,
      recipient: wm.recipient,
      recipientHash: wm.hash,
    });
  }

  /* ---------- Markdown ---------- */
  function plain(html) {
    return String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div)>/gi, '\n').replace(/<[^>]+>/g, '').trim();
  }
  function ptOf(handout, key, fallback) {
    var v = handout.pageTexts && handout.pageTexts[key];
    return v ? plain(v) : fallback;
  }
  /** YAML 标量：统一用双引号 + JSON 转义，中文和特殊符号都不会把 front matter 弄坏 */
  const yq = v => JSON.stringify(String(v == null ? '' : v));

  function markdownOf(handout, payload, wm) {
    var s = [];
    // front matter：水印信息写成明文，grep watermark: 就能找到，不需要解码零宽字符
    if (wm) {
      s.push('---');
      s.push('title: ' + yq(ptOf(handout, 'cover.title', handout.title || '讲义')));
      s.push('grade: ' + yq(handout.grade || ''));
      s.push('watermark:');
      s.push('  stamp: ' + yq(wm.stamp || ''));
      s.push('  recipient: ' + yq(wm.recipient || ''));
      s.push('  at: ' + yq(wm.at || ''));
      s.push('  payload: ' + yq(wm.payload || ''));
      s.push('---');
      s.push('');
    }
    s.push('# ' + ptOf(handout, 'cover.title', handout.title || '讲义'));
    var intro = ptOf(handout, 'intro', '');
    if (intro) { s.push(''); s.push(intro); }
    s.push('');
    s.push('> ' + (handout.year || new Date().getFullYear()) + ' ' + (/下/.test(handout.term || '') ? '春季' : '秋季') +
      ' · ' + (handout.grade || '') + ' · 数学 · 教师用讲义');
    s.push('');
    var CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    (handout.lectures || []).forEach(function (L, li) {
      var m = /^第\s*(\d+)\s*讲\s*[·:：-]?\s*/.exec(String(L.title || ''));
      var n = m ? Number(m[1]) : li + 1;
      var lecTitle = ptOf(handout, 'lec.' + L.id + '.title', String(L.title || '').replace(/^第\s*\d+\s*讲\s*[·:：-]?\s*/, ''));
      s.push('## 第' + (CN[n] || n) + '讲　' + lecTitle);
      s.push('');
      (L.blocks || []).forEach(function (B, bi) {
        /* 题量按大纲里定的来：block.show 之外的不印 */
        var keep = (window.Store && Store.blockCount) ? Store.blockCount(B) : (B.qids || []).length;
        var qs = Store.questionsInOrder((B.qids || []).slice(0, keep));
        if (!qs.length) return;
        var sec = ptOf(handout, 'lec.' + L.id + '.blk.' + bi + '.head', B.sec ? String(B.sec) : (function () {
          var mo = (Seed.modules || []).find(function (x) { return x.id === B.module; });
          return mo ? mo.name : B.module;
        })());
        s.push('### ' + sec);
        s.push('');
        qs.forEach(function (q, qi) {
          var label = (B.labels && B.labels[qi]) || ((qi % 2 ? '练' : '例') + (Math.floor(qi / 2) + 1));
          var own = (B.texts && B.texts[q.id]) || '';
          var text = own || (q.src === 'split' ? '（原题见讲义裁图）' : (q.stem || ''));
          s.push('**【' + label + '】** ' + text);
          s.push('');
          s.push(''); // 作答空隙
        });
        var noteOv = ptOf(handout, 'lec.' + L.id + '.blk.' + bi + '.note', '');
        if (noteOv) { s.push('> ' + noteOv); s.push(''); }
      });
      s.push('### 课后巩固提升');
      s.push('');
    });
    var text = s.join('\n');
    // 隐形水印藏在文末一行零宽字符里，不影响正文阅读与再次编辑
    if (window.WM && payload) text += '\n\n' + WM.carriers(payload) + '\n';
    return text;
  }

  function countOf(handout) {
    return (handout.lectures || []).reduce(function (n, l) {
      return n + (l.blocks || []).reduce(function (m, b) {
        return m + ((window.Store && Store.blockCount) ? Store.blockCount(b) : (b.qids || []).length);
      }, 0);
    }, 0);
  }

  async function md(handoutId, opts) {
    const o = opts || {};
    const handout = window.Store && Store.handout(handoutId);
    if (!handout) throw new Error('找不到这份讲义');
    const bar = progressBar(o.button);
    try {
      await bar.step(1, '准备内容');
      const wm = await watermarkOf(handout, 'md', o);
      await bar.step(2, '排版');
      const text = markdownOf(handout, wm.payload, wm);
      if (!text) throw new Error('这份讲义还没有题目');
      await bar.step(3, '渲染 Markdown');
      mod0save(text, filename(handout, 'md', wm.recipient), 'text/markdown;charset=utf-8');
      await bar.step(4, '打包');
      const stats = {
        questions: countOf(handout),
        modules: (handout.lectures || []).reduce(function (n, l) { return n + (l.blocks || []).length; }, 0),
        watermark: wm.payload, stamp: wm.stamp, recipient: wm.recipient,
        filename: filename(handout, 'md', wm.recipient),
      };
      stats.record = await logExport(handout, 'md', wm, stats, o);
      bar.done();
      return stats;
    } catch (err) {
      bar.fail(err);
      try { console.error('[export:md]', err); } catch (e) {}
      throw err;
    }
  }
  function mod0save(text, name, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const MIME = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };

  /**
   * kind: 'pdf' | 'docx'
   * opts: { recipient, stamp, dist, button, onProgress }
   *   分发给某位老师时传 recipient（文件名和可见水印都用它），dist:true 让服务端记 kind:'dist'。
   */
  async function run(kind, handoutId, opts) {
    const o = opts || {};
    const handout = window.Store && Store.handout(handoutId);
    if (!handout) throw new Error('找不到这份讲义');
    const bar = o.onProgress ? null : progressBar(o.button);
    try {
      const step = bar ? (i, label) => bar.step(i, label) : (i, label) => (o.onProgress ? o.onProgress(i, label) : Promise.resolve());
      await step(1, '准备内容');
      const mod = await load();
      const set = settings(handoutId);
      const paperKey = set.paper || 'A4';
      const paper = (window.PaperSpecs && PaperSpecs.get(paperKey)) || { key: 'A4', pt: [595.28, 841.89], twip: [11906, 16838] };
      const wm = await watermarkOf(handout, kind, o);
      const engineOpts = {
        modules: (window.Seed && Seed.modules) || [],
        resolveQuestion: id => Store.question(id),
        questionsInOrder: Store.questionsInOrder,
        consolidationQuestions: Store.consolidationQuestions,
        settings: set,
        paper: paper,
        watermark: wm,
        onProgress: step,
      };
      const result = kind === 'pdf' ? await mod.exportPdf(handout, engineOpts) : await mod.exportDocx(handout, engineOpts);
      if (!result.stats.questions) throw new Error('这份讲义还没有题目，先到「自动组讲义」组一份');
      const name = filename(handout, kind, wm.recipient);
      mod.saveAs(result.bytes, name, result.mime || MIME[kind]);
      const stats = Object.assign({}, result.stats, {
        pages: result.pages,
        verify: result.verify,
        watermark: wm.payload,
        stamp: wm.stamp,
        recipient: wm.recipient,
        recipientHash: wm.hash,
        filename: name,
      });
      stats.record = await logExport(handout, kind, wm, stats, o);
      bar && bar.done();
      return stats;
    } catch (err) {
      bar && bar.fail(err);
      // 真实原因和堆栈都留一份，别让「导出失败」四个字吞掉细节
      try { console.error('[export:' + kind + ']', err && err.stack || err); } catch (e) {}
      throw err;
    }
  }

  window.HandoutExport = {
    pdf: (id, opts) => run('pdf', id, opts),
    docx: (id, opts) => run('docx', id, opts),
    md: (id, opts) => md(id, opts),
    settings,
    saveSettings,
    preload: load,
    apiRoot,
    /* 水印身份与分发记录：security.js 用同一套 stamp / payload，三端才能对上 */
    nextStamp,
    watermark: watermarkOf,
    hashRecipient,
    sendRecord,
    serverRecords,
    progressBar,
  };
  // 语义别名：外部按 window.Export 调用也成立
  window.Export = window.HandoutExport;
})();
