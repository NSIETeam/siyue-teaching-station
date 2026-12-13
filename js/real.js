/* ============ 真实接口接入 ============
   与旧工作台共用一套凭据：token 存在同域 sessionStorage 的 siyue_web_token，
   所以老师在旧站登录过，这里直接就是登录态，不用再登一次。
   数据只读：讲义库、题库、统计都走线上，编辑与导出仍用本地稿件。
*/
(function () {
  const API = '/miniapp/api';
  const TOKEN_KEY = 'siyue_web_token';
  const USER_KEY = 'siyue_web_user';
  const USER_TOKEN_KEY = 'siyue_web_user_token';

  const CHANGE_KEY = 'siyue_web_session_change';
  const OWNER_KEY = 'tr_draft_owner';
  const STORE_KEY = 'teach_research_proto_v3';
  const META_KEYS = [STORE_KEY, 'tr_draft_rev', 'tr_draft_dirty', 'tr_local_at'];
  let generation = 0;
  let restoring = null;
  // 旧版本写入的持久凭据不再使用，也不迁移到新账号。
  try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) {}
  function token() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function user() {
    try { return token() && sessionStorage.getItem(USER_TOKEN_KEY) === token() ? JSON.parse(sessionStorage.getItem(USER_KEY) || 'null') : null; } catch (e) { return null; }
  }
  function setSession(t, u) {
    generation++;
    sessionStorage.setItem(TOKEN_KEY, t);
    if (u) { sessionStorage.setItem(USER_KEY, JSON.stringify(u)); sessionStorage.setItem(USER_TOKEN_KEY, t); }
    else { sessionStorage.removeItem(USER_KEY); sessionStorage.removeItem(USER_TOKEN_KEY); }
  }
  function clear() {
    generation++;
    try { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(USER_KEY); sessionStorage.removeItem(USER_TOKEN_KEY); } catch (e) {}
  }
  function announce(kind) {
    try { localStorage.setItem(CHANGE_KEY, kind + ':' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random())); } catch (e) {}
    window.dispatchEvent(new Event('siyue:session-change'));
  }
  function owner() {
    const u = user();
    return token() && u && u.id ? String(u.id) : '';
  }
  // 在覆盖共享 Store 槽之前完整保存原槽及同步元数据；未知归属单独封存。
  function prepareWorkspace() {
    if (!window.Store || !window.Seed) return true;
    const next = owner() || 'anonymous';
    const previous = localStorage.getItem(OWNER_KEY) || '';
    if (previous === next) return true;
    const before = {};
    META_KEYS.forEach(k => { before[k] = localStorage.getItem(k); });
    const hasPrevious = META_KEYS.some(k => before[k] !== null);
    if (hasPrevious) {
      const key = 'tr_workspace_snapshot:' + (previous || 'unclaimed');
      // 先保留已有不同快照，避免跨标签页切换时丢失较早的未同步稿。
      const prior = localStorage.getItem(key), current = JSON.stringify(before);
      if (prior && prior !== current) {
        localStorage.setItem(key + ':' + Date.now() + ':' + Math.random().toString(36).slice(2), prior);
      }
      localStorage.setItem(key, current);
    }
    const saved = JSON.parse(localStorage.getItem('tr_workspace_snapshot:' + next) || 'null');
    const fresh = {questions: JSON.parse(JSON.stringify(Seed.questions)), handouts: JSON.parse(JSON.stringify(Seed.handouts)),
      settings: JSON.parse(JSON.stringify(Seed.config)), tagging: {runs: [], lastRun: null, doneIds: []}};
    const state = saved && saved[STORE_KEY] ? JSON.parse(saved[STORE_KEY]) : fresh;
    // 预先确认可持久化，失败时绝不删除原稿。
    const replacement = JSON.stringify(state);
    try {
      META_KEYS.forEach(k => {
        const value = k === STORE_KEY ? replacement : saved && saved[k];
        if (value != null) localStorage.setItem(k, value); else localStorage.removeItem(k);
      });
      localStorage.setItem(OWNER_KEY, next);
    } catch (e) {
      META_KEYS.forEach(k => { try { if (before[k] === null) localStorage.removeItem(k); else localStorage.setItem(k, before[k]); } catch (_) {} });
      throw e;
    }
    const target = Store.get();
    Object.keys(target).forEach(k => delete target[k]);
    Object.assign(target, state);
    return true;
  }
  async function browserRequest(path, t) {
    const ctl = new AbortController();
    const timeout = setTimeout(() => ctl.abort(), 8000);
    try {
      return await fetch(API + '/auth/' + path, {method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: Object.assign({'X-Siyue-Web-Session': '1'}, t ? {Authorization: 'Bearer ' + t} : {}), signal: ctl.signal});
    } finally { clearTimeout(timeout); }
  }
  function restore() {
    if (restoring) return restoring;
    const previous = token(), version = generation;
    restoring = (async () => {
      try {
        const res = await browserRequest('browser-session', previous);
        if (generation !== version) return;
        if (res.ok) {
          const data = await res.json();
          if (generation !== version) return;
          if (data && data.token) {
            if (data.token !== previous) setSession(data.token, null);
            const profile = await call('/me');
            if (token() === data.token && profile && profile.id) { sessionStorage.setItem(USER_KEY, JSON.stringify(profile)); sessionStorage.setItem(USER_TOKEN_KEY, data.token); }
          }
        } else if (res.status === 401) clear();
      } catch (e) { /* 暂时离线时保留本标签已有会话。 */ }
    })().finally(() => { restoring = null; });
    return restoring;
  }

  class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }

  async function call(path, options) {
    const opt = options || {};
    const headers = Object.assign({ Accept: 'application/json' }, opt.headers || {});
    const t = token();
    if (t) headers.Authorization = 'Bearer ' + t;
    if (opt.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(API + path, {
      method: opt.method || 'GET',
      headers,
      body: opt.body ? JSON.stringify(opt.body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 401) { if (token() === t) clear(); throw new ApiError('登录已过期，请重新登录', 401); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
    if (!res.ok) throw new ApiError((data && (data.message || data.error)) || ('接口错误 ' + res.status), res.status);
    return data;
  }

  async function login(account, password) {
    const res = await fetch(API + '/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Siyue-Web-Session': '1' },
      body: JSON.stringify({ account, password }),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.token) {
      throw new ApiError((data && (data.message || data.error)) || '账号或密码不正确', res.status);
    }
    setSession(data.token, data.user);
    announce('in');
    return data.user;
  }

  async function me() {
    if (!token()) return null;
    try { return await call('/me'); } catch (e) { if (e.status === 401) return null; throw e; }
  }

  async function logout() {
    const current = token();
    const res = await browserRequest('browser-logout', current);
    if (!res.ok) throw new ApiError('暂时无法退出，请重试', res.status);
    if (token() === current) clear();
    announce('out');
  }

  window.addEventListener('storage', function (e) {
    if (e.key === OWNER_KEY && e.newValue && e.newValue !== (owner() || 'anonymous')) { location.reload(); return; }
    if (e.key !== CHANGE_KEY || !e.newValue) return;
    if (e.newValue.indexOf('out:') === 0) clear();
    // 重新载入前不让旧身份继续发送草稿。
    generation++;
    location.reload();
  });
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });

  /* 讲义库：277 份上传讲义，按老师/班级/状态筛 */
  function handoutLibrary(params) {
    const p = params || {};
    const qs = new URLSearchParams();
    qs.set('page', p.page || 1);
    qs.set('pageSize', p.pageSize || 20);
    if (p.keyword) qs.set('keyword', p.keyword);
    if (p.status) qs.set('status', p.status);
    if (p.staffName) qs.set('staffName', p.staffName);
    return call('/handout-library?' + qs.toString());
  }

  /* 题库：公共题与上传题，带知识点标签 */
  function questionBank(params) {
    const p = params || {};
    const qs = new URLSearchParams();
    qs.set('page', p.page || 1);
    qs.set('pageSize', p.pageSize || 20);
    if (p.keyword) qs.set('keyword', p.keyword);
    if (p.grade) qs.set('grade', p.grade);
    if (p.tag) qs.set('tag', p.tag);
    return call('/material-question-bank?' + qs.toString());
  }

  /* 原稿库（拆讲来源） */
  function moduleLibrary(params) {
    const p = params || {};
    const qs = new URLSearchParams();
    qs.set('page', p.page || 1);
    qs.set('pageSize', p.pageSize || 24);
    if (p.keyword) qs.set('keyword', p.keyword);
    return call('/module-library/books?' + qs.toString());
  }

  function publicBank(filters) {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value != null && value !== ''));
    return call('/teaching-bank?' + params);
  }

  function teachingBankReady() {
    return location.pathname.startsWith('/miniapp/workbench-next/') && ready();
  }

  function moduleQuestions(module, page = 1) {
    if (!module) return Promise.resolve({ items: [], total: 0 });
    return publicBank({ module, page, size: 100, source: 'teaching-template' });
  }

  async function handoutCandidates(keywords, grade, size = 40) {
    const knownGrade = grade?.replace(/^初([一二三])$/, (_, n) => ({ 一: '七', 二: '八', 三: '九' })[n] + '年级');
    for (const keyword of new Set(keywords.filter(Boolean))) {
      const { items } = await publicBank({ q: keyword.slice(0, 180), size, source: 'teaching-handout' });
      const matches = items.filter(q => (q.subject === '数学' || q.subject === '未标注') &&
        (!knownGrade || !q.grade || q.grade === '未标注' || q.grade === knownGrade));
      if (matches.length) return matches;
    }
    return [];
  }

  function reviewedBank(filters) {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value != null && value !== ''));
    return call('/teaching-bank/materials?' + params);
  }

  function reviewedQuestion(id) {
    return call('/teaching-bank/materials/question?' + new URLSearchParams({ id }));
  }

  function publishQuestion(question) {
    return call('/teaching-bank/share', { method: 'POST', body: question });
  }

  function ready() { return !!token(); }

  window.Real = {
    ready, token, user, owner, restore, prepareWorkspace, me, login, logout, call,
    handoutLibrary, questionBank, moduleLibrary, publicBank, reviewedBank, reviewedQuestion, publishQuestion,
    teachingBankReady, moduleQuestions, handoutCandidates,
    ApiError,
    /* 顶栏用户信息：登录后显示真实姓名与角色，未登录显示「未登录」 */
    label: function () {
      const u = user();
      if (u && u.name) return u.name + ' · ' + (u.role === 'admin' ? '管理员' : '教研');
      return token() ? '已登录' : '未登录';
    },
  };
})();
