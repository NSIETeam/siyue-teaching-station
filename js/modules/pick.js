/* ============ 大纲 → 讲义：模型挑题（前端这一段）============
   分工：
     前端  把一讲的大纲（模块 + 每模块题量 + 候选池）整理成 payload，发到服务端代理；
     服务端 拼 prompt、调 MiMo、校验题号是否在池内、缺就给缺失模块补跑一次；
     前端  把结果映射成 blocks（模块块 + 讲末练习/巩固两块），失败就整讲回退规则结构。

   为什么前端也要校验一遍：服务端校验的是「题号在不在池里」，
   前端还要校验「题目标签序列对不对得上讲义版式」。两层都做，出错概率才压得下去。
*/
(function () {
  'use strict';

  const END_POINTS = { proxy: '/api/llm/chat', status: '/api/llm/status', job: '/api/llm/job' };

  /* 鉴权头：服务端按登录 token 认人（配额与作业都按人隔离）。
     老师用旧站登录过，token 就在 localStorage/sessionStorage 的 siyue_web_token 里，
     这里直接借用 Real.token()，不需要老师再登一次。
     Real 没加载（单页调试）时退到 X-Draft-Token，仍然同一套 token。 */
  function authHeaders(extra) {
    const h = Object.assign({}, extra || {});
    let tok = '';
    try { tok = (window.Real && Real.token && Real.token()) || ''; } catch (e) { tok = ''; }
    if (tok) h.Authorization = 'Bearer ' + tok;
    return h;
  }

  /* 所有请求都带超时：模型这一步再怎么慢，也不能把讲义页卡死。
     超时按「失败」处理，调用方照常回退规则挑题。 */
  function fetchT(url, opt, ms) {
    const ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    const o = Object.assign({}, opt || {});
    if (ctrl) o.signal = ctrl.signal;
    let timer = null;
    const to = new Promise(function (_, rej) {
      timer = setTimeout(function () {
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
        rej(new Error('请求超时（' + Math.round((ms || 15000) / 1000) + 's）'));
      }, ms || 15000);
    });
    return Promise.race([fetch(url, o), to]).finally(function () { clearTimeout(timer); });
  }

  /* 默认值跟模型配置页保持一致：没存过设置时「用模型挑题」视为开启。
     存过就按存的来——用户关掉开关不会被默认值顶回去。 */
  function settings() {
    const s = ((window.Store && Store.settings()) || {}).model || {};
    return Object.assign({ useModel: true }, s);
  }

  /* 模型挑题是否开启。
     密钥与模型名都在服务端，浏览器不需要再填，所以这里只看开关。
     服务端没配好（缺密钥/模块没装）时第一次调用会把 hardDown 打上，后续直接走规则。 */
  let hardDown = false;
  function enabled() {
    const s = settings();
    return !!(s.useModel && !hardDown && (window.PickModel_available !== false));
  }

  async function pick(payload) {
    if (hardDown) return { ok: false, down: true, reason: '服务端模型未就绪' };
    try {
      const res = await fetchT(END_POINTS.proxy, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({ task: 'pick_questions', payload: payload })
      }, 45000);
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        /* 服务端层面「根本没配好」，不是这一讲的问题：标记后本批全部回退规则，不再重复请求 */
        if (data.error === 'no_key' || data.error === 'model_unavailable') hardDown = true;
        return { ok: false, reason: data.message || data.detail || data.error || ('HTTP ' + res.status),
                 down: hardDown,
                 limited: data.error === 'limited', retryAfter: data.retryAfter || 0 };
      }
      return { ok: true, data: data.data, remaining: data.remaining, latencyMs: data.latencyMs };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || '网络错误（服务端没起？）' };
    }
  }

  function payload(opt) {
    const pools = opt.pools || {};
    const modules = (opt.plan.mods || []).map(function (m) {
      const cands = (pools[m.id] || []).slice(0, 40).map(function (x) {
        return {
          id: x.q.id,
          type: x.q.type || x.q.kind || 'fill',
          difficulty: Number(x.q.difficulty) || 3,
          stem: String(x.q.stem || x.q.title || '').slice(0, 110),
          _src: x.src
        };
      });
      return { id: m.id, name: opt.modName ? opt.modName(m.id) : m.id, ex: m.ex, lp: m.lp, candidates: cands };
    }).filter(function (m) { return m.candidates.length; });
    return {
      title: opt.title || '',
      grade: opt.grade || '',
      practice: opt.plan.practice || 0,
      consolidate: opt.plan.consolidate || 0,
      modules: modules
    };
  }

  /* 模型这道题到底做没做出来：它给了几组、覆盖了我们要求的几个模块。
     为什么要单独判一次——服务端会把模型漏掉的模块用「池内补位」补齐，
     甚至在没有模块结构时也能把讲末两组凑出来。这种「看起来成功」的结果
     题量比规则少一半、模块结构还是空的，必须由前端判成失败，宁可退回规则。 */
  function coverage(data, plan) {
    const want = (plan.mods || []).map(function (m) { return m.id; });
    const got = ((data && data.modules) || []).map(function (m) { return String(m.module || ''); });
    const hit = want.filter(function (id) { return got.indexOf(id) >= 0; }).length;
    return { want: want.length, hit: hit };
  }

  /* 结果 → 讲义 blocks。题号不在本模块池里的一律丢，宁可少一道也不让错题进讲义。 */
  function toBlocks(data, plan, pools) {
    const srcOf = {};
    Object.keys(pools || {}).forEach(function (mid) {
      (pools[mid] || []).forEach(function (x) { srcOf[x.q.id] = x.src || 'gen'; });
    });
    const used = new Set();
    const blocks = [];

    (data.modules || []).forEach(function (m) {
      const planMod = (plan.mods || []).find(function (x) { return x.id === m.module; });
      if (!planMod) return;
      const allow = new Set((pools[m.module] || []).map(function (x) { return x.q.id; }));
      const qids = [], labels = [], qsrc = {};
      let exNo = 0, lpNo = 0;
      (m.examples || []).forEach(function (ex) {
        if (!allow.has(ex.qid) || used.has(ex.qid)) return;
        used.add(ex.qid); qids.push(ex.qid); labels.push('例' + (++exNo)); qsrc[ex.qid] = srcOf[ex.qid] || 'gen';
        (ex.practice || []).forEach(function (pid) {
          if (!allow.has(pid) || used.has(pid)) return;
          used.add(pid); qids.push(pid); labels.push('练' + (++lpNo)); qsrc[pid] = srcOf[pid] || 'gen';
        });
      });
      if (qids.length) blocks.push({ module: m.module, qids: qids, labels: labels,
                                     src: srcOfBlock(qsrc, qids), qsrc: qsrc });
    });

    function endBlock(ids, module, sec, prefix) {
      const qids = [], qsrc = {}, labels = [];
      (ids || []).forEach(function (id) {
        if (used.has(id) || !srcOf[id]) return;
        used.add(id); qids.push(id); labels.push(prefix + qids.length); qsrc[id] = srcOf[id];
      });
      if (qids.length) blocks.push({ module: module, sec: sec, qids: qids, labels: labels,
                                     src: srcOfBlock(qsrc, qids), qsrc: qsrc });
    }
    endBlock(data.practice, '@practice', '练习题', '习题');
    endBlock(data.consolidate, '@consolidate', '巩固题', '巩固');
    return blocks;
  }

  function srcOfBlock(map, qids) {
    let s = 0, g = 0;
    qids.forEach(function (id) { if (map[id] === 'split') s++; else g++; });
    return s && g ? 'mix' : (s ? 'split' : 'gen');
  }

  /* 整册：一次把每讲 payload 交给服务端，之后随时关页面；进度用 jobStatus 取 */
  async function jobCreate(items) {
    if (hardDown) return { ok: false, down: true, reason: '服务端模型未就绪' };
    try {
      const res = await fetchT(END_POINTS.job, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({ task: 'pick_questions', items: items })
      }, 30000);
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        if (data.error === 'no_key' || data.error === 'model_unavailable') hardDown = true;
        return { ok: false, down: hardDown,
                 limited: data.error === 'limited', retryAfter: data.retryAfter || 0,
                 reason: data.message || data.detail || data.error || ('HTTP ' + res.status) };
      }
      return { ok: true, job: data.job };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || '网络错误（服务端没起？）' };
    }
  }

  async function jobStatus(id) {
    try {
      const res = await fetchT(END_POINTS.job + '?id=' + encodeURIComponent(id || ''),
                              { credentials: 'same-origin', cache: 'no-store', headers: authHeaders() }, 15000);
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) return { ok: false, reason: data.error || ('HTTP ' + res.status) };
      if (!data.job) return { ok: false, reason: '任务不存在或已过期' };
      return { ok: true, job: data.job };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || '连不上服务端' };
    }
  }

  /* 取消：排队中的立刻停；跑着的等当前这一讲结束就停，已出的讲次保留 */
  async function jobCancel(id) {
    if (!id) return { ok: false, reason: '没有作业 id' };
    try {
      const res = await fetchT(END_POINTS.job + '/cancel', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({ id: id })
      }, 15000);
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) return { ok: false, reason: data.message || data.error || ('HTTP ' + res.status) };
      return { ok: true, job: data.job };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || '连不上服务端' };
    }
  }

  /* 续跑：只把没跑成的讲次重新排队，已经出结果的讲次不再花钱 */
  async function jobResume(id) {
    if (!id) return { ok: false, reason: '没有作业 id' };
    try {
      const res = await fetchT(END_POINTS.job + '/resume', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({ id: id })
      }, 15000);
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) return { ok: false, reason: data.message || data.error || ('HTTP ' + res.status) };
      return { ok: true, job: data.job };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || '连不上服务端' };
    }
  }

  /* 服务端健康与今日配额：配置页与生成结果区都用它展示 */
  async function status() {
    try {
      const res = await fetchT(END_POINTS.status, { credentials: 'same-origin', cache: 'no-store', headers: authHeaders() }, 10000);
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      return await res.json();
    } catch (e) {
      return { ok: false, error: (e && e.message) || '连不上服务端' };
    }
  }

  window.PickModel = { enabled: enabled, pick: pick, payload: payload, toBlocks: toBlocks, coverage: coverage,
                       status: status, jobCreate: jobCreate, jobStatus: jobStatus, jobCancel: jobCancel,
                       jobResume: jobResume };
})();
