/* 教研室题库与个人空间。 */
(function () {
  let owner = 'public';
  let src = 'all';               // all | gen | real
  let kw = '';
  let filters = { grade: '', chapter: '', module: '', diff: '', type: '', tagged: '', stage: '', area: '', cup: '' };
  let page = 1;
  const SIZE = 20;
  const production = location.pathname.startsWith('/miniapp/workbench-next/');
  let requestVersion = 0;
  let keywordTimer;
  let centerRows = new Map();
  let materialMode = false;

  function fltKeys() {
    return src === 'real'
      ? ['stage', 'grade', 'cup', 'area', 'diff']
      : ['grade', 'chapter', 'module', 'diff', 'type', 'tagged'];
  }
  function fltCount() { return fltKeys().filter(k => filters[k]).length; }
  function resetPage() { page = 1; }

  function render(root) {
    const c = App.getContext();
    if (c && c.kw) {
      if (kw !== c.kw) filters = { grade:'', chapter:'', module:'', diff:'', type:'', tagged:'', stage:'', area:'', cup:'' };
      kw = c.kw;
      owner = c.owner === 'personal' ? 'personal' : 'public';
      materialMode = false;
      resetPage();
    }
    if (c && c.kg) { kgFocus = c.kg; }
    const linkedId = new URLSearchParams(location.search).get('question');
    if (linkedId && !root.dataset.sharedLink) {
      kw = linkedId;
      root.dataset.sharedLink = '1';
    }
    const st = QBank.stats();
    const rs = RealBank.stats();
    const per = Store.get().questions.filter(q => q.owner === 'personal').length;
    const totalAll = st.total + rs.total;

    root.innerHTML = `
      <div class="page-head between" style="align-items:flex-end">
        <div><div class="page-desc">左边初中、右边高中，点一章就展开它的知识模块，点模块下面直接出这个知识点的题。教师上传的题默认进个人空间，<b>不强制汇入公共库</b>。</div></div>
        <div class="row" style="gap:8px;flex:none">
          <button class="btn" id="onlineBtn">${materialMode ? '返回公共题库' : '已校对讲义 / 教材'}</button>
          <button class="btn btn-primary" id="addBtn">+ 上传题目</button>
        </div>
      </div>

      <div class="card mb16">
        <div class="card-head">
          <div><div class="card-title">知识图谱</div>
            <div class="card-sub">虚线是章与章之间的承接关系。图上选中的范围会直接落到下面的题目表<span class="mob-only">；图比屏幕宽，左右滑动看全部章节</span></div></div>
          <div class="row" style="gap:8px;flex:none;align-items:center">
            <span class="kgm-sel" id="kgmSel"></span>
            <button class="btn btn-sm" id="kgmReset" hidden>看全部</button>
          </div>
        </div>
        <div class="kgm-wrap" id="kgmBox"></div>
      </div>

      <div class="grid g3">
        <div class="stat" data-owner="public" style="cursor:pointer;${owner === 'public' ? 'background:#f6f7f9;border-color:#c9ccd2' : ''}">
          <div class="stat-top"><span class="stat-label${owner === 'public' ? ' strong' : ''}">公共题库${owner === 'public' ? ' · 当前' : ''}</span></div>
          <div class="stat-val" id="sharedBankTotal">${production ? "—" : totalAll.toLocaleString()}</div>
          <div class="stat-foot">校内题、真题、讲义题和平台练习</div></div>
        <div class="stat" data-owner="personal" style="cursor:pointer;${owner === 'personal' ? 'background:#f6f7f9;border-color:#c9ccd2' : ''}">
          <div class="stat-top"><span class="stat-label${owner === 'personal' ? ' strong' : ''}">我的个人空间${owner === 'personal' ? ' · 当前' : ''}</span></div>
          <div class="stat-val">${per}</div><div class="stat-foot">默认私有 · 不强制共享</div></div>
        <div class="stat">
          <div class="stat-top"><span class="stat-label">知识模块</span></div>
          <div class="stat-val">${st.modules.toLocaleString()}</div>
          <div class="stat-foot">按教研室课程大纲组织</div></div>
      </div>

      <div class="card mt16">
        <div class="card-head">
          <div><div class="card-title" id="listTitle">${owner === 'personal' ? '我的个人空间' : materialMode ? '已校对讲义 / 教材' : '题目'}</div></div>
          <div class="kw-wrap">
            <input class="input" id="kw" style="width:240px" placeholder="搜索题干 / 知识点 / 编号（Q…或 T…）" value="${Utils.esc(kw)}">
            <button class="flt-btn" id="fltBtn" title="筛选" aria-label="筛选" ${materialMode ? 'hidden' : ''}>${Icons.icon('filter')}<span class="flt-dot" id="fltDot" hidden></span></button>
            <div class="flt-pop" id="fltPop" hidden>
              <div class="flt-h">筛选题目</div>
              ${genFields()}
              <div class="flt-foot">
                <button class="btn btn-sm" id="fltReset">重置</button>
                <button class="btn btn-sm btn-primary" id="fltApply">应用</button>
              </div>
            </div>
          </div>
        </div>
        <div style="padding:0 18px" id="tableBox"></div>
        <div class="pager" id="pager"></div>
      </div>
    `;
    Utils.on(root, 'click', '[data-owner]', function (e, n) {
      owner = n.dataset.owner; materialMode = false; resetPage(); render(root);
    });
    const kwEl = root.querySelector('#kw');
    kwEl.addEventListener('input', e => {
      kw = e.target.value;
      resetPage();
      clearTimeout(keywordTimer);
      requestVersion++;
      keywordTimer = setTimeout(() => {
        if (root.querySelector('#kw') === kwEl) renderTable(root);
      }, 200);
    });
    root.querySelector('#addBtn').onclick = () => openAdd(root);
    bindFilter(root);
    bindGraph(root);
    bindRowClicks(root);
    renderTable(root);
    mountOnline(root);
  }

  /* ---------------- 知识图谱：点章展开模块，点模块筛题 ---------------- */
  let kgFocus = '';

  function bindGraph(root) {
    const box = root.querySelector('#kgmBox');
    if (!box || !window.KGMap) return;
    KGMap.mount(box, { onPick: function (sel) { applyKg(sel); } });

    root.querySelector('#kgmReset').onclick = function () {
      KGMap.reset();
      filters.chapter = ''; filters.module = '';
      resetPage(); render(root);
    };

    if (kgFocus) {
      const id = kgFocus; kgFocus = '';
      if (Curriculum.module(id)) KGMap.focusModule(id);
    }
    syncKgLabel(root);
  }

  function applyKg(sel) {
    const root = document.getElementById('content');
    filters.chapter = sel.chapter || '';
    filters.module = sel.module || '';
    resetPage();
    renderTable(root);
    syncKgLabel(root);
    /* 点章只筛不出声；点到具体模块才把题目表滚进视野 */
    if (sel.module) {
      const card = root.querySelector('#tableBox');
      if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function syncKgLabel(root) {
    const el = root.querySelector('#kgmSel');
    const reset = root.querySelector('#kgmReset');
    const mod = filters.module ? Curriculum.module(filters.module) : null;
    const ch = filters.chapter ? Curriculum.chapter(filters.chapter) : null;
    if (el) {
      if (mod) el.innerHTML = '<b>' + Utils.esc(mod.name) + '</b>' + (ch ? ' · ' + Utils.esc(ch.grade + ' 第' + ch.no + '章') : '');
      else if (ch) el.innerHTML = '<b>' + Utils.esc(ch.name) + '</b> · ' + Utils.esc(ch.grade) + ' 第' + ch.no + '章';
      else el.textContent = '';
    }
    if (reset) reset.hidden = !(filters.chapter || filters.module);
  }

  /* ---------------- 线上题库（siyuejn 真实题目，只读） ---------------- */
  function mountOnline(root) {
    root.querySelector('#onlineBtn').onclick = function () {
      owner = 'public';
      materialMode = !materialMode;
      filters = { grade: '', chapter: '', module: '', diff: '', type: '', tagged: '', stage: '', area: '', cup: '' };
      resetPage();
      render(root);
    };
  }

  /* ---------------- 筛选器（两套字段） ---------------- */
  function genFields() {
    return `<div class="field"><label class="label">年级</label>
        <select class="select select-sm" id="fGrade">
          <option value="">不限</option>
          ${[...new Set(Seed.textbooks.map(t => t.grade))].map(g => `<option value="${Utils.esc(g)}" ${filters.grade === g ? 'selected' : ''}>${Utils.esc(g)}</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">章（按教材目录）</label>
        <select class="select select-sm" id="fChap"><option value="">不限</option>${chapterOptions()}</select></div>
      <div class="field"><label class="label">知识模块</label>
        <select class="select select-sm" id="fMod"><option value="">不限</option>${moduleOptions()}</select></div>
      <div class="field"><label class="label">难度</label>
        <select class="select select-sm" id="fDiff"><option value="">不限</option>
          ${[1, 2, 3, 4, 5].map(d => `<option value="${d}" ${String(filters.diff) === String(d) ? 'selected' : ''}>${Utils.diffText(d)}</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">题型</label>
        <select class="select select-sm" id="fType"><option value="">不限</option>
          ${['选择题', '填空题', '解答题'].map(t => `<option value="${t}" ${filters.type === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">打标状态</label>
        <select class="select select-sm" id="fTag"><option value="">不限</option>
          <option value="done" ${filters.tagged === 'done' ? 'selected' : ''}>已打标</option>
          <option value="todo" ${filters.tagged === 'todo' ? 'selected' : ''}>未打标</option>
        </select></div>`;
  }

  function realFields() {
    const rs = RealBank.stats();
    const grades = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三', '高一', '高二', '高三'];
    return `<div class="field"><label class="label">学段</label>
        <select class="select select-sm" id="rStage"><option value="">不限</option>
          ${['小学', '初中', '高中', '未标注'].map(g => `<option value="${g}" ${filters.stage === g ? 'selected' : ''}>${g}${g === '未标注' ? `（${rs.byStage[g] || 0}）` : ''}</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">年级</label>
        <select class="select select-sm" id="rGrade"><option value="">不限</option>
          ${grades.map(g => `<option value="${g}" ${filters.grade === g ? 'selected' : ''}>${g}</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">知识域</label>
        <select class="select select-sm" id="rArea"><option value="">不限</option>
          ${rs.areas.slice().sort((a, b) => (rs.byArea[b] || 0) - (rs.byArea[a] || 0)).map(a => `<option value="${Utils.esc(a)}" ${filters.area === a ? 'selected' : ''}>${Utils.esc(a)}（${rs.byArea[a]}）</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">来源</label>
        <select class="select select-sm" id="rCup"><option value="">不限</option>
          ${rs.cups.slice().sort((a, b) => (rs.byCup[b] || 0) - (rs.byCup[a] || 0)).map(c => `<option value="${Utils.esc(c)}" ${filters.cup === c ? 'selected' : ''}>${Utils.esc(c)}（${rs.byCup[c]}）</option>`).join('')}
        </select></div>
      <div class="field"><label class="label">难度</label>
        <select class="select select-sm" id="fDiff"><option value="">不限</option>
          ${[1, 2, 3, 4, 5].map(d => `<option value="${d}" ${String(filters.diff) === String(d) ? 'selected' : ''}>${Utils.diffText(d)}</option>`).join('')}
        </select></div>
      <div class="tip-line">「公开习题」是 MATH / NCERT / 小学应用题等公开题集，其余为竞赛真题；选择题带选项与答案，解答题只有答案与解析。不并入课时统计（组讲义只从校内题取题）。</div>`;
  }

  /* 章下拉：按学段分组，标出年级 */
  function chapterOptions() {
    const groups = [['初中', '人教版初中'], ['高中', '人教A版高中']];
    return groups.map(g => {
      const list = Curriculum.chapters.filter(c => c.stage === g[0]);
      return `<optgroup label="${g[1]}">` + list.map(c =>
        `<option value="${c.id}" ${filters.chapter === c.id ? 'selected' : ''}>${Utils.esc(c.grade + ' ' + chapterLabel(c))}</option>`
      ).join('') + '</optgroup>';
    }).join('');
  }
  function chapterLabel(c) {
    return c.stage === '高中' ? (c.volume.replace('选择性必修', '选必').replace('必修第', '必修') + ' 第' + c.no + '章 ' + c.name)
      : ('第' + c.no + '章 ' + c.name);
  }
  function moduleOptions() {
    if (filters.chapter) {
      const c = Curriculum.chapter(filters.chapter);
      return (c ? Curriculum.modulesOf(c.id) : []).map(m =>
        `<option value="${m.id}" ${filters.module === m.id ? 'selected' : ''}>${Utils.esc(m.name)}</option>`).join('');
    }
    return Curriculum.chapters.map(c => {
      const mods = Curriculum.modulesOf(c.id);
      return `<optgroup label="${Utils.esc(c.grade + ' ' + c.name)}">` +
        mods.map(m => `<option value="${m.id}" ${filters.module === m.id ? 'selected' : ''}>${Utils.esc(m.name)}</option>`).join('') +
        '</optgroup>';
    }).join('');
  }

  function bindFilter(root) {
    const btn = root.querySelector('#fltBtn'), pop = root.querySelector('#fltPop'), dot = root.querySelector('#fltDot');
    dot.hidden = fltCount() === 0;
    btn.classList.toggle('on', fltCount() > 0);
    btn.onclick = function (e) {
      e.stopPropagation();
      const open = !pop.hidden;
      pop.hidden = open;
      btn.classList.toggle('open', !open);
    };
    pop.onclick = function (e) { e.stopPropagation(); };
    const chap = pop.querySelector('#fChap');
    if (chap) chap.onchange = function () {
      filters.chapter = this.value; filters.module = '';
      pop.querySelector('#fMod').innerHTML = '<option value="">不限</option>' + moduleOptions();
    };
    pop.querySelector('#fltApply').onclick = function () {
      if (src === 'real') {
        filters = {
          grade: pop.querySelector('#rGrade').value, stage: pop.querySelector('#rStage').value,
          area: pop.querySelector('#rArea').value, cup: pop.querySelector('#rCup').value,
          diff: pop.querySelector('#fDiff').value, chapter: '', module: '', type: '', tagged: ''
        };
      } else {
        filters = {
          grade: pop.querySelector('#fGrade').value, chapter: pop.querySelector('#fChap').value,
          module: pop.querySelector('#fMod').value, diff: pop.querySelector('#fDiff').value,
          type: pop.querySelector('#fType').value, tagged: pop.querySelector('#fTag').value,
          stage: '', area: '', cup: ''
        };
      }
      pop.hidden = true; btn.classList.remove('open');
      resetPage(); render(root);
    };
    pop.querySelector('#fltReset').onclick = function () {
      filters = { grade: '', chapter: '', module: '', diff: '', type: '', tagged: '', stage: '', area: '', cup: '' };
      pop.hidden = true; btn.classList.remove('open');
      resetPage(); render(root);
    };
    document.addEventListener('click', function close() { pop.hidden = true; btn.classList.remove('open'); document.removeEventListener('click', close); });
  }

  function renderTable(root) {
    requestVersion++;
    const box = root.querySelector('#tableBox'), pager = root.querySelector('#pager');
    if (owner === 'personal') return renderPersonal(root, box, pager);
    if (production) return renderShared(root, box, pager, requestVersion);

    /* 真实题库的题目行是分片加载的：第一次进来先把片子拉齐，再查 */
    if (src !== 'gen' && window.RealBank && !RealBank.isLoaded()) {
      return loadReal(root, box, pager);
    }

    const q = { kw, page, size: SIZE, src };
    ['grade', 'chapter', 'module', 'diff', 'type', 'tagged', 'stage', 'area', 'cup'].forEach(k => { if (filters[k]) q[k] = filters[k]; });

    const res = QBank.query(q);

    renderRows(root, box, pager, res);
  }

  async function renderShared(root, box, pager, version) {
    pager.replaceChildren();
    const current = () => version === requestVersion && box.isConnected;
    if (!Real.ready()) {
      box.innerHTML = '<div class="empty"><div class="empty-title">登录后查看教研室公共题库</div>'
        + '<button class="btn btn-sm btn-primary" id="bankLogin">登录</button></div>';
      box.querySelector('#bankLogin').onclick = () => App.account();
      return;
    }
    const params = { q: kw.trim().slice(0, 180), page, size: SIZE };
    ['grade', 'chapter', 'module', 'type', 'tagged', 'stage'].forEach(key => {
      if (filters[key]) params[key] = filters[key];
    });
    if (filters.diff) params.difficulty = filters.diff;
    box.setAttribute('aria-busy', 'true');
    try {
      const data = materialMode ? await Real.reviewedBank({ q: params.q.slice(0, 120), grade: params.grade, page }) : await Real.publicBank(params);
      if (!current()) return;
      if (materialMode) return renderMaterials(root, box, pager, data);
      centerRows = new Map(data.items.map(q => [q.id, q]));
      const total = root.querySelector('#sharedBankTotal');
      if (total) total.textContent = Number(data.catalogTotal).toLocaleString();
      renderRows(root, box, pager, {
        list: data.items, total: data.total, page, pages: Math.max(1, Math.ceil(data.total / SIZE))
      });
    } catch (error) {
      if (!current()) return;
      box.innerHTML = '<div class="empty"><div class="empty-title">'
        + Utils.esc(error.message || '题库暂时无法读取')
        + '</div><button class="btn btn-sm" id="bankRetry">重试</button></div>';
      box.querySelector('#bankRetry').onclick = () => renderTable(root);
    } finally {
      if (current()) box.removeAttribute('aria-busy');
    }
  }

  function renderMaterials(root, box, pager, data) {
    const size = data.pageSize || 24;
    box.innerHTML = `<div class="row mt12"><a class="btn btn-sm" href="/miniapp/workbench/#question-bank">组卷与打印</a></div>
      <div class="table-scroll"><table class="table"><thead><tr><th>题干</th><th>来源</th><th>学科 / 年级</th></tr></thead>
      <tbody>${data.items.map(q => `<tr><td class="q-stem"><button class="link-btn" data-material-details="${Utils.esc(q.id)}">${Utils.esc(q.label || '查看原题')}</button>
          <div class="stem-multi">${Utils.esc(q.text)}</div></td><td>${Utils.esc(q.sourceTitle)}<div class="tiny muted">${Utils.esc(q.lecture)}</div></td>
          <td>${Utils.esc(q.subject)} / ${Utils.esc(q.grade)}</td></tr>`).join('') || '<tr><td colspan="3" class="center muted">没有符合条件的题目</td></tr>'}
      </tbody></table></div>`;
    renderPager(pager, { total: data.total, page, pages: Math.max(1, Math.ceil(data.total / size)) }, root);
    box.querySelectorAll('[data-material-details]').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          const item = await Real.reviewedQuestion(button.dataset.materialDetails);
          if (!button.isConnected) return;
          const images = (item.images || []).map(path => new URL(path, location.origin))
            .filter(url => url.origin === location.origin && /^\/(?:miniapp\/)?files\//.test(url.pathname));
          Utils.modal(`<div class="modal-h">${Utils.esc(item.question.label || '题目')}</div>
            ${images.map(url => `<img src="${Utils.esc(url.href)}" alt="题目原图" style="max-width:100%">`).join('')}
            <div class="det-stem">${Utils.esc(item.question.text)}</div>
            <div class="row mt16"><button class="btn" onclick="Utils.closeModal()">关闭</button></div>`);
        } catch (error) {
          Utils.toast(error.message || '暂时无法查看题目', 'err');
        } finally {
          button.disabled = false;
        }
      };
    });
  }

  function renderRows(root, box, pager, res) {
    box.innerHTML = `<div class="table-scroll">
      <table class="table"><thead><tr><th style="width:74px">编号</th><th>题干</th><th style="width:132px">年级 / 来源</th><th style="width:86px">难度</th><th style="width:150px">知识点</th><th style="width:78px">打标</th></tr></thead>
      <tbody>${res.list.map(qq => rowHtml(qq)).join('') || '<tr><td colspan="6" class="center muted">没有符合条件的题目</td></tr>'}</tbody></table></div>`;
    renderPager(pager, res, root);
    bindRowClicks(root);
    if (res.list.length) typesetAll([box]);
  }

  /* 行内点击：答案按钮只展开答案，不打开详情；整行其余位置才进详情。
     只绑一次（#content 是同一个节点，renderTable 会多次调用，重复绑会开两次弹窗）。 */
  function bindRowClicks(root) {
    if (root.dataset.libClick) return;
    root.dataset.libClick = '1';
    Utils.on(root, 'click', '[data-ans]', function (e, n) {
      e.stopPropagation();
      const box = n.parentElement && n.parentElement.querySelector('.q-ans');
      if (!box) return;
      const open = box.hidden;
      box.hidden = !open;
      n.textContent = open ? '收起答案' : '显示答案';
      n.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    Utils.on(root, 'click', '[data-qid]', function (e, el) {
      if (e.target.closest('[data-ans],.q-ans')) return;
      openDetail(el.dataset.qid);
    });
  }

  /* 分片加载：显示进度、失败可重试，加载完再走正常渲染 */
  function loadReal(root, box, pager) {
    const meta = window.REAL_META || { chunks: [], total: 0 };
    const need = (meta.chunks || []).length;
    pager.innerHTML = '';
    box.innerHTML = `<div class="bank-load">
      <div class="bank-load-t">正在载入真实题库</div>
      <div class="bank-load-d">共 ${(meta.total || 0).toLocaleString()} 道题 · ${need} 个分片 · 首次进入需要几秒，之后走浏览器缓存</div>
      <div class="bank-bar"><i id="bankBar" style="width:0%"></i></div>
      <div class="tiny muted" id="bankPct">0 / ${need} 片</div>
    </div>`;
    const bar = box.querySelector('#bankBar'), pct = box.querySelector('#bankPct');
    const timer = setInterval(function () {
      const done = Object.keys(window.REAL_CHUNKS || {}).length;
      const w = Math.round(done / Math.max(1, need) * 100);
      if (bar) bar.style.width = w + '%';
      if (pct) pct.textContent = done + ' / ' + need + ' 片';
    }, 120);
    RealBank.ensure().then(function () {
      clearInterval(timer);
      renderTable(root);
    }).catch(function (e) {
      clearInterval(timer);
      box.innerHTML = `<div class="empty"><div class="empty-title">题库分片没加载下来</div>
        <div class="empty-desc">${Utils.esc(e && e.message || '网络异常')}，检查网络后重试。</div>
        <div class="row mt16" style="justify-content:center"><button class="btn btn-sm btn-primary" id="bankRetry">重试</button></div></div>`;
      box.querySelector('#bankRetry').onclick = function () { renderTable(root); };
    });
  }

  /* 题干里提到「如图」，但这批题只存了文字、没存原图（真题来自公开题库的纯文本，
     生成题本来就是文字题模）。标出来，老师知道是数据里没有图，而不是页面画丢了。 */
  function needsFigure(text) {
    return /如图|下图|右图|上图|图中|见图/.test(String(text || ''));
  }
  /* ---- 答案 / 来源 / 年份 / 授权：有就显示，没有就如实写「未标注」 ---- */
  function answerOf(q) {
    const v = q.answer != null && String(q.answer).trim() !== '' ? String(q.answer) : (q.answerText != null ? String(q.answerText) : '');
    return v && v.trim() ? v.trim() : '';
  }
  function sourceOf(q) {
    if (q.source) return String(q.source);
    if (q.src === 'real') return q.cup || q.region || '公开题库';
    if (q.src === 'split') return q.source || '讲义拆分题';
    if (q.source) return q.source;
    return q.edition || '校内生成题';
  }
  function yearOf(q) { return q.year ? String(q.year) : '未标注'; }
  function licenseOf(q) {
    const v = q.license || q.licence || q.copyright || q.authorize || q.authorization;
    return v ? String(v) : '未标注';
  }
  /* 列表里的答案默认折叠：按钮 + 隐藏块，点开才看 */
  function ansToggle(q) {
    const a = answerOf(q);
    return `<button class="link-btn tiny q-ans-btn" type="button" data-ans="${Utils.esc(q.id)}" aria-expanded="false" style="margin-left:6px">显示答案</button>` +
      `<div class="q-ans" data-ansbox="${Utils.esc(q.id)}" hidden style="margin-top:5px;padding:6px 8px;border-left:2px solid var(--line-strong);line-height:1.7">` +
        `<div class="tiny"><b>答案</b>：${a ? Utils.esc(a.slice(0, 200)) : '<span class="muted">未标注</span>'}</div>` +
        `<div class="tiny muted">来源：${Utils.esc(sourceOf(q))} · 年份：${Utils.esc(yearOf(q))} · 授权：${Utils.esc(licenseOf(q))}</div>` +
      `</div>`;
  }
  function figTag(text) {
    return needsFigure(text)
      ? '<span class="tag tag-gray fig-tag" title="原题带图，题库里只有文字，没有图">含图</span>'
      : '';
  }

  function rowHtml(q) {
    if (q.src === 'real') {
      return `<tr data-qid="${Utils.esc(q.id)}">
        <td class="small muted mono">${Utils.esc(q.id)}<div class="tiny"><span class="tag ${q.kind === '真题' ? 'tag-purple' : 'tag-blue'}" style="padding:0 4px;font-size:10px">${q.kind}</span></div></td>
        <td class="q-stem stem-multi">${Utils.esc(q.stemFull)}${figTag(q.stemFull)}${ansToggle(q)}</td>
        <td class="small">${Utils.esc(q.grade)}<div class="tiny muted">${Utils.esc(q.region)}${q.year ? ' · ' + Utils.esc(q.year) : ''}</div></td>
        <td>${Utils.diffTag(q.difficulty)}<div class="tiny muted">${Utils.esc(q.type)}</div></td>
        <td class="small">${Utils.esc(q.area)}<div class="tiny muted">${Utils.esc(q.knowledgePoints.slice(0, 1).join(''))}</div></td>
        <td><span class="tag tag-green">已打标</span></td>
      </tr>`;
    }
    return `<tr data-qid="${Utils.esc(q.id)}">
      <td class="small muted mono">${Utils.esc(q.id)}</td>
      <td class="q-stem stem-multi">${Utils.esc(q.stemFull || q.stem)}${figTag(q.stem)}${ansToggle(q)}</td>
      <td class="small">${Utils.esc(q.grade)} / ${Utils.esc(q.region)}<div class="tiny muted">${Utils.esc(q.progress)}</div></td>
      <td>${Utils.diffTag(q.difficulty)}<div class="tiny muted">${Utils.esc(q.type)}</div></td>
      <td class="small">${Utils.esc(moduleName(q.module) || q.knowledgePoints?.join('、') || '')}</td>
      <td>${q.tagged ? '<span class="tag tag-green">已打标</span>' : '<span class="tag tag-orange">未打标</span>'}</td>
    </tr>`;
  }

  function moduleName(id) { const m = Curriculum.module(id); return m ? m.name : id; }

  /* 点行看详情：真实题库有选项 / 答案 / 解析，生成题给「进编辑器换题」的入口 */
  const FIG_NOTE = '<div class="fig-note">这道题原题带图。题库里存的是纯文字（真题来自公开题库的文本版，生成题也是文字题模），' +
    '图形本身没有随数据一起进来，所以这里只有文字。</div>';

  function metaLine(q) {
    return '<div class="tiny muted" style="margin-top:8px">来源：' + Utils.esc(sourceOf(q)) +
      ' · 年份：' + Utils.esc(yearOf(q)) +
      ' · 授权：' + Utils.esc(licenseOf(q)) + '</div>';
  }
  function answerPanel(q) {
    const a = answerOf(q);
    const lines = [];
    lines.push('<div><b>答案</b>：' + (a ? Utils.esc(a) : '<span class="muted">未标注</span>') + '</div>');
    if (q.opts && q.opts.length) {
      lines.push('<div class="det-opts" style="margin-top:6px">' + q.opts.map(function (o, i) {
        return '<div class="' + ('ABCDEFGH'[i] === q.answer ? 'right' : '') + '">' + Utils.esc(o) + ('ABCDEFGH'[i] === q.answer ? ' ✓' : '') + '</div>';
      }).join('') + '</div>');
    }
    if (q.analysis) lines.push('<div class="det-ana" style="margin-top:6px"><b>解析</b><div>' + Utils.esc(q.analysis) + '</div></div>');
    return '<div id="detAnsBox" hidden>' + lines.join('') + '</div>';
  }
  function bindDetAns() {
    const b = document.getElementById('detAnsBtn'), box = document.getElementById('detAnsBox');
    if (!b || !box) return;
    b.onclick = function () {
      const open = box.hidden;
      box.hidden = !open;
      b.textContent = open ? '收起答案' : '显示答案';
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
  }

  function questionImage(q) {
    const path = q.imgSrc || q.img || '';
    return /^assets\/splitq2?\/[0-9a-f]+\.png$/.test(path)
      ? '<img src="' + Utils.esc(path) + '" alt="题目原图" style="max-width:100%">'
      : '';
  }

  function openDetail(id) {
    const q = centerRows.get(id) || QBank.get(id);
    if (!q) return;
    if (q.src === 'real') {
      Utils.modal(`
        <div class="modal-h">${Utils.esc(q.id)} <span class="tag ${q.kind === '真题' ? 'tag-purple' : 'tag-blue'}" style="vertical-align:2px">${q.kind}</span></div>
        <div class="small muted" style="margin-bottom:10px">${Utils.esc(q.progress)} · ${Utils.esc(q.grade || q.stage)} · ${Utils.esc(q.area)} · ${Utils.diffText(q.difficulty)} · ${Utils.esc(q.type)}</div>
        <div class="det-stem">${Utils.esc(q.stem)}</div>
        ${questionImage(q) || (needsFigure(q.stem) ? FIG_NOTE : '')}
        ${metaLine(q)}
        <div class="row mt12"><button class="btn btn-sm" id="detAnsBtn" aria-expanded="false">显示答案</button></div>
        ${answerPanel(q)}
        <div class="tiny muted" style="margin-top:10px">知识点链：${Utils.esc(q.knowledgePoints.join(' → ') || '—')}</div>
        <div class="row mt16"><button class="btn" onclick="Utils.closeModal()">关闭</button></div>
      `);
      bindDetAns();
      typesetAll([document.getElementById('modal')]);
      return;
    }
    Utils.modal(`
      <div class="modal-h">${Utils.esc(q.id)}</div>
      <div class="small muted" style="margin-bottom:10px">${Utils.esc(q.chapterName || '')} · ${Utils.esc(moduleName(q.module))} · ${Utils.diffText(q.difficulty)} · ${Utils.esc(q.type)}</div>
      <div class="det-stem">${Utils.esc(q.stem)}</div>
      ${questionImage(q) || (needsFigure(q.stem) ? FIG_NOTE : '')}
      ${metaLine(q)}
      <div class="row mt12"><button class="btn btn-sm" id="detAnsBtn" aria-expanded="false">显示答案</button></div>
      ${answerPanel(q)}
      <div class="tiny muted" style="margin-top:10px">知识点：${Utils.esc((q.knowledgePoints || []).join('、') || '未标注')}</div>
      <div class="row mt16"><button class="btn" onclick="Utils.closeModal()">关闭</button></div>
    `);
    bindDetAns();
    typesetAll([document.getElementById('modal')]);
  }

  /* 个人空间：本地存储，量小，直接列表 */
  function renderPersonal(root, box, pager) {
    let list = Store.questions({ owner: 'personal' });
    if (filters.grade) list = list.filter(q => q.grade === filters.grade);
    if (filters.module) list = list.filter(q => q.module === filters.module);
    if (filters.diff) list = list.filter(q => String(q.difficulty) === String(filters.diff));
    if (filters.type) list = list.filter(q => q.type === filters.type);
    if (filters.tagged === 'done') list = list.filter(q => q.tagged);
    if (filters.tagged === 'todo') list = list.filter(q => !q.tagged);
    if (kw) {
      const k = kw.toLowerCase();
      list = list.filter(q => q.stem.toLowerCase().includes(k) || q.id.toLowerCase().includes(k));
    }
    box.innerHTML = `<div class="table-scroll">
      <table class="table"><thead><tr><th style="width:74px">编号</th><th>题干</th><th style="width:120px">年级</th><th style="width:86px">难度</th><th style="width:120px">知识模块</th><th style="width:140px">操作</th></tr></thead>
      <tbody>${list.map(q => `<tr>
        <td class="small muted mono">${Utils.esc(q.id)}</td>
        <td class="q-stem stem-multi">${Utils.esc(q.stem)}${figTag(q.stem)}${ansToggle(q)}</td>
        <td class="small">${Utils.esc(q.grade)}</td>
        <td>${Utils.diffTag(q.difficulty)}<div class="tiny muted">${Utils.esc(q.type)}</div></td>
        <td class="small">${Utils.esc(moduleName(q.module))}</td>
        <td><button class="btn btn-sm" data-share="${Utils.esc(q.id)}">共享到公共库</button></td>
      </tr>`).join('') || '<tr><td colspan="6" class="center muted">个人空间还没有题目，点右上角上传</td></tr>'}</tbody></table></div>`;
    pager.innerHTML = '';
    box.querySelectorAll('[data-share]').forEach(button => {
      button.onclick = async function () {
        const question = Store.question(button.dataset.share);
        if (!question || question.owner !== 'personal') return;
        if (!Real.ready()) { App.account(); return; }
        button.disabled = true;
        try {
          const shareId = question.sharedRequestId || crypto.randomUUID();
          if (!question.sharedRequestId) Store.updateQuestion(question.id, { sharedRequestId: shareId });
          const shared = await Real.publishQuestion({
            id: shareId, stem: question.stem, grade: question.grade, module: question.module,
            type: question.type, difficulty: question.difficulty, knowledgePoints: question.knowledgePoints,
            answer: question.answer || question.answerText, analysis: question.analysis,
            options: (question.opts || []).map(option => option.replace(/^[A-H][．.、]\s*/, ''))
          });
          Store.updateQuestion(question.id, { owner: 'public', sharedId: shared.id });
          Utils.toast('已共享到公共题库', 'ok');
          if (box.isConnected) render(root);
        } catch (error) {
          Utils.toast(error.message || '共享失败，请重试', 'err');
        } finally {
          button.disabled = false;
        }
      };
    });
  }

  /* 分页条：首页/上一页/页码/下一页/末页 + 跳页 */
  function renderPager(pager, res) {
    if (!res || res.pages <= 1) { pager.innerHTML = ''; return; }
    const cur = res.page, last = res.pages;
    const nums = [];
    const push = v => { if (v >= 1 && v <= last && nums.indexOf(v) < 0) nums.push(v); };
    push(1); push(cur - 1); push(cur); push(cur + 1); push(last);
    nums.sort((a, b) => a - b);
    let html = `<button class="pg-btn" data-pg="${cur - 1}" ${cur === 1 ? 'disabled' : ''}>上一页</button>`;
    let prev = 0;
    nums.forEach(v => {
      if (prev && v - prev > 1) html += '<span class="pg-gap">…</span>';
      html += `<button class="pg-btn ${v === cur ? 'on' : ''}" data-pg="${v}">${v}</button>`;
      prev = v;
    });
    html += `<button class="pg-btn" data-pg="${cur + 1}" ${cur === last ? 'disabled' : ''}>下一页</button>`;
    html += `<span class="pg-jump">跳至 <input class="input input-mini" id="pgInput" type="text" inputmode="numeric" placeholder="${cur}"> / ${last.toLocaleString()} 页</span>`;
    pager.innerHTML = html;
    const root = document.getElementById('content');
    pager.querySelectorAll('[data-pg]').forEach(b => {
      b.onclick = () => { const p = +b.dataset.pg; if (p >= 1 && p <= last) { page = p; renderTable(root); window.scrollTo({ top: 120, behavior: 'smooth' }); } };
    });
    const inp = pager.querySelector('#pgInput');
    if (inp) inp.onkeydown = e => {
      if (e.key !== 'Enter') return;
      const p = Math.min(last, Math.max(1, parseInt(inp.value, 10) || 1));
      page = p; renderTable(root); window.scrollTo({ top: 120, behavior: 'smooth' });
    };
  }

  function openAdd(root) {
    const chapOpts = Curriculum.chapters.map(c =>
      `<optgroup label="${Utils.esc(c.grade + ' ' + c.name)}">` +
      Curriculum.modulesOf(c.id).map(m => `<option value="${m.id}">${Utils.esc(m.name)}</option>`).join('') +
      '</optgroup>').join('');
    Utils.modal(`
      <div class="modal-h">上传题目</div>
      <div class="small muted" style="margin-bottom:14px">默认存入<b>个人空间</b>，不会自动进入公共题库。</div>
      <div class="field"><label class="label">题干 <span class="req">*</span></label><textarea class="textarea" id="nStem" placeholder="输入题目内容…"></textarea></div>
      <div class="grid g2">
        <div class="field"><label class="label">年级</label><select class="select" id="nGrade">${[...new Set(Seed.textbooks.map(t => t.grade))].map(g => `<option>${g}</option>`).join('')}</select></div>
        <div class="field"><label class="label">地区</label><input class="input" id="nRegion" value="北京"></div>
      </div>
      <div class="grid g2">
        <div class="field"><label class="label">题型</label><select class="select" id="nType">${['选择题', '填空题', '解答题'].map(t => `<option>${t}</option>`).join('')}</select></div>
        <div class="field"><label class="label">难度</label><select class="select" id="nDiff">${[1, 2, 3, 4, 5].map(d => `<option value="${d}">${Utils.diffText(d)}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label class="label">知识模块 <span class="req">*</span></label><select class="select" id="nMod">${chapOpts}</select></div>
      <div class="row mt16"><button class="btn" onclick="Utils.closeModal()">取消</button><button class="btn btn-primary" id="saveQ">保存到个人空间</button></div>
    `);
    Utils.qs('#saveQ').onclick = function () {
      const stem = Utils.qs('#nStem').value.trim();
      if (!stem) { Utils.toast('请填写题干', 'err'); return; }
      const mod = Utils.qs('#nMod').value;
      const m = Seed.modules.find(x => x.id === mod);
      /* 手动新建的题也没填知识点：按模块 + 题干规则自动打标，不让它带着「未打标」进库 */
      const kps = (m && m.kps || []).slice(0, 2);
      if (!kps.length && window.TagRules) kps.push.apply(kps, TagRules.forStem(stem, '数学').knowledgePoints);
      Store.addQuestion({
        stem, grade: Utils.qs('#nGrade').value, region: Utils.qs('#nRegion').value.trim() || '未标注',
        difficulty: +Utils.qs('#nDiff').value, module: mod,
        type: Utils.qs('#nType').value, knowledgePoints: kps, owner: 'personal', tagged: true
      });
      Utils.closeModal(); Utils.toast('已存入个人空间', 'ok'); owner = 'personal'; resetPage(); render(root);
    };
  }

  /* ---------------- 公式排版 ----------------
     真实题库里大半题是 LaTeX（$...$ / $$...$$ / \[...\]）。KaTeX 按需加载，只挂在题库页。

     为什么不用 KaTeX 自带的 auto-render：它把最近的两个 $ 无条件配对，而 NCERT、CMATH
     这批题里 $ 是货币（"earns $60. For each day that he does not work, $30 ..."），
     一配对就把整句英文搬进公式里，句子顺序全乱。所以这里自己切分：
     只在「最近的一对 $ 之间看起来确实像公式」时才排，不像就按原文显示。 */
  let mathReady = null;
  function loadMath() {
    if (window.katex) return Promise.resolve();
    if (mathReady) return mathReady;
    mathReady = new Promise(function (res, rej) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'css/katex.min.css';
      document.head.appendChild(link);
      const s = document.createElement('script');
      s.src = 'js/vendor/katex.min.js';
      s.onload = res;
      s.onerror = rej;
      document.head.appendChild(s);
    });
    return mathReady;
  }

  /* 一段夹在定界符里的文字，是不是公式？宽松一点，但挡住“配错”的典型形态 */
  function looksLikeMath(body) {
    if (!body || !body.trim()) return false;
    if (body.length > 300) return false;
    if (/\s{2,}/.test(body)) return false;
    if (/^ | $/.test(body)) return false;                  /* $ 60 $ 这种是排版错误 */
    return true;
  }

  /* 该不该独占一行：题库里 $$…$$ 用得极滥（每个数字都套一层），
     只有真正的多行/长公式才按块排，否则一行算式能占掉半屏 */
  function looksDisplay(body, force) {
    if (force) return true;
    if (/\\begin\{|\\\\/.test(body)) return true;
    return body.length > 80;
  }

  /* 找收尾定界符：跳过被反斜杠转义的 $（\$ 是字面美元符，不是公式边界） */
  function findClose(s, from, display) {
    for (let k = from; k < s.length; k++) {
      if (s[k] !== '$') continue;
      let b = 0, j = k - 1;
      while (j >= 0 && s[j] === '\\') { b++; j--; }
      if (b % 2) continue;
      if (display && s[k + 1] !== '$') continue;
      return k;
    }
    return -1;
  }

  /* 把一个文本串切成 [{t:'text'|'math', s, d}] */
  function splitMath(s) {
    const out = [];
    let buf = '', i = 0;
    const pushText = function () {
      if (!buf) return;
      /* 兜底：中文题干里剩下的 $ 都是没配对的定界符，留着只会出现在页面上 */
      const clean = buf.replace(/\$\$/g, '').replace(/\$/g, '');
      if (clean) out.push({ t: 'text', s: clean });
      buf = '';
    };
    const pushMath = function (raw, forceDisplay) {
      const body = raw.trim();
      if (!body) return false;
      pushText();
      out.push({ t: 'math', s: body, d: looksDisplay(body, forceDisplay) });
      return true;
    };
    while (i < s.length) {
      const c = s[i];
      if (c === '\\' && s[i + 1] === '$') { buf += '$'; i += 2; continue; }
      /* \[ … \] 是明确的块公式 */
      if (c === '\\' && s[i + 1] === '[') {
        const j = s.indexOf('\\]', i + 2);
        if (j > i && looksLikeMath(s.slice(i + 2, j).trim())) {
          pushMath(s.slice(i + 2, j), true);
          i = j + 2;
          continue;
        }
      }
      if (c === '\\' && s[i + 1] === '(') {
        const j = s.indexOf('\\)', i + 2);
        if (j > i && looksLikeMath(s.slice(i + 2, j).trim())) {
          pushMath(s.slice(i + 2, j), false);
          i = j + 2;
          continue;
        }
      }
      if (c === '$') {
        const disp = s[i + 1] === '$';
        const start = disp ? i + 2 : i + 1;
        const j = disp ? findClose(s, start, true) : findClose(s, start, false);
        if (j > start && looksLikeMath(s.slice(start, j).trim())) {
          pushMath(s.slice(start, j), false);
          i = j + (disp ? 2 : 1);
          continue;
        }
        /* 配不上就当普通字符，继续往后找 */
        buf += disp ? '$$' : '$';
        i += disp ? 2 : 1;
        continue;
      }
      buf += c;
      i++;
    }
    pushText();
    return out;
  }

  function typeset(el) {
    if (!window.katex || !el) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      const text = node.nodeValue;
      if (text.indexOf('$') < 0 && text.indexOf('\\(') < 0 && text.indexOf('\\[') < 0) return;
      const parts = splitMath(text);
      if (parts.length < 2) return;                        /* 全是纯文本，别动 */
      const frag = document.createDocumentFragment();
      parts.forEach(function (p) {
        if (p.t === 'text') { frag.appendChild(document.createTextNode(p.s)); return; }
        const span = document.createElement('span');
        try {
          window.katex.render(p.s, span, { displayMode: p.d, throwOnError: false, strict: false });
        } catch (e) {
          span.textContent = (p.d ? '$$' : '$') + p.s + (p.d ? '$$' : '$');
        }
        frag.appendChild(span);
      });
      node.parentNode.replaceChild(frag, node);
    });
  }

  function typesetAll(nodes) {
    loadMath().then(function () {
      nodes.forEach(function (n) { if (n) typeset(n); });
    }).catch(function () { });
  }

  Modules.library = { render, _splitMath: splitMath };   /* _splitMath 供自检脚本用 */
})();
