/* ============ 自动组讲义（按教材进度组整册）============
   按「地区 · 年级 · 季节 · 班型」组织整册讲次大纲：左侧讲次、右侧编辑、
   底部预览并可直接打印。**替换原来「选教材版本 + 学期 → 逐讲配例题」的老形式**，
   改为先定整册讲次覆盖哪些知识点（可绑知识点卡、限定教材进度），再交给 MiMo 生成整册。

   数据：/miniapp/api/v1/seasonal-handouts（同一套 siyue_web_token 登录态）。
   写操作按 revision 做乐观锁，冲突时要求先导出再刷新，绝不静默覆盖。
*/
(function () {
  const API = '/miniapp/api/v1/seasonal-handouts';
  const ROLES = { knowledge: '知识点', example: '例题', exercise: '练习题', test: '限时训练' };
  const GRADES = { 7: '初一', 8: '初二', 9: '初三' };
  const REGIONS = ['济南', '广州', '通用'];
  /* 班型顺序：由高到低。接口会下发同样的顺序，这里只是兜底。 */
  const TIERS = ['S+', 'S', 'A', '超A', '超B', '自招', '推荐生', '推荐A', '推荐B', '推荐班', '双周班', '领航班', '勤思', '创新', '培优班'];
  let tierOrder = TIERS.slice();
  let slots = [];
  const PICKS = ['region', 'grade', 'season', 'tier'];
  const scopeOf = plan => (plan && plan.region ? plan.region + ' · ' : '');
  const SEASONS = { 春: '春季', 寒: '寒假', 秋: '秋季', 暑: '暑假' };

  let mounted = false;
  let root, $, state, curriculum;

  /* ---------------- 传输 ---------------- */
  function headers(body) {
    const h = { Accept: 'application/json' };
    const t = window.Real && Real.token();
    if (t) h.Authorization = 'Bearer ' + t;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    return h;
  }

  async function send(path, opt) {
    const o = opt || {};
    const res = await fetch(API + path, {
      method: o.method || 'GET',
      headers: headers(o.body),
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: o.signal
    });
    return res;
  }

  async function api(path, opt) {
    const res = await send(path, opt);
    if (!res.ok) {
      const info = await res.json().catch(() => null);
      const err = new Error((info && (info.message || info.error)) || ('请求失败（' + res.status + '）'));
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  /* ---------------- 小工具 ---------------- */
  function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }

  function say(message, error) {
    const status = $('status');
    status.textContent = message;
    status.classList.toggle('error', !!error);
  }

  const routeOf = key => '/outlines/' + encodeURIComponent(key);
  const currentLecture = () => state.plan && state.plan.lectures[state.at];
  const dirty = () => state.edits !== state.savedEdits;

  function button(label, fn, opt) {
    const o = opt || {};
    const b = node('button', label, o.primary ? 'btn btn-sm btn-primary' : 'btn btn-sm');
    b.type = 'button';
    b.disabled = o.disabled || state.busy;
    if (o.title) b.title = o.title;
    b.addEventListener('click', fn);
    return b;
  }

  function field(label, value, update, type, attrs) {
    const t = type || 'text';
    const control = node(t === 'textarea' ? 'textarea' : 'input');
    if (t !== 'textarea') control.type = t;
    control.className = 'input';
    control.value = value == null ? '' : value;
    Object.assign(control, attrs || {});
    control.disabled = state.busy;
    control.addEventListener('input', function () {
      update(t === 'number' ? control.valueAsNumber : control.value);
      changed();
    });
    const wrap = node('label', label, 'cv-field');
    wrap.append(control);
    return wrap;
  }

  function choice(label, value, choices, change, disabled) {
    const wrap = node('label', label, 'cv-field');
    const select = node('select');
    select.className = 'input';
    choices.forEach(function (pair) {
      const option = node('option', pair[1]);
      option.value = pair[0];
      select.append(option);
    });
    select.value = value == null ? '' : value;
    select.disabled = state.busy || !!disabled;
    select.addEventListener('change', function () {
      change(select.value);
      renderAll();
    });
    wrap.append(select);
    return wrap;
  }

  /* ---------------- 大纲控件 ---------------- */
  function slotsFor(region, grade, season) {
    return slots.filter(s => s.region === region && String(s.grade) === String(grade) && s.season === season);
  }

  /* 班型下拉只列这套「地区+年级+季节」库里真有的档，并直接标出这套课位有几讲 —— 讲次少的档一眼能看出来 */
  function fillTiers(region, grade, season, prefer) {
    const list = slotsFor(region, grade, season);
    const counts = new Map();
    list.forEach(function (s) {
      const n = s.lectures || 0;
      if (!counts.has(s.tier) || n > counts.get(s.tier)) counts.set(s.tier, n);
    });
    const tiers = Array.from(counts.keys())
      .sort((a, b) => tierOrder.indexOf(a) - tierOrder.indexOf(b));
    const select = $('pick-tier');
    select.replaceChildren.apply(select, tiers.map(function (tier) {
      const n = counts.get(tier);
      const option = node('option', tier + (n ? ' · ' + n + ' 讲' : ''));
      option.value = tier;
      return option;
    }));
    select.value = tiers.indexOf(prefer) >= 0 ? prefer : (tiers[0] || '');
    return select.value;
  }

  function syncSelectors() {
    if (!state.plan) return;
    const plan = state.plan;
    fillTiers(plan.region || '通用', plan.grade, plan.season, plan.tier);
    PICKS.forEach(function (id) {
      const control = $('pick-' + id);
      if (control) control.value = plan[id] || (id === 'region' ? '通用' : '');
    });
  }

  function renderControls() {
    const plan = state.plan;
    const busy = state.busy;
    PICKS.forEach(function (id) { $('pick-' + id).disabled = busy; });
    $('add').disabled = busy || !plan || plan.lectures.length >= 40;
    $('save').disabled = busy || !plan || !dirty();
    $('download').disabled = busy || !plan;
    $('book').disabled = !state.controller && (busy || !plan || !plan.lectures.some(l => l.modules.length));
    $('book').textContent = state.controller ? '停止生成' : 'MiMo 生成整册';
    $('print').disabled = busy || !Array.from(state.output.values()).some(l => l.modules.some(m => m.parts.length));
  }

  function renderLectures() {
    const rows = (state.plan && state.plan.lectures) || [];
    const drafts = rows.filter(l => l.sourceKind === 'draft').length;
    let note = rows.length ? rows.length + ' 讲 · ' + drafts + ' 讲待确认' : '暂无讲次';
    /* 后端在「本地区组不出带模块的讲次」时回退通用稿，并把取用的书带回来 */
    if (state.plan && state.plan.fallback) note += ' · 本地区暂无原稿，暂用通用稿';
    $('coverage').textContent = note;
    $('coverage').title = (state.plan && state.plan.sourceTitle) ? '取自《' + state.plan.sourceTitle + '》' : '';
    $('lectures').replaceChildren.apply($('lectures'), rows.map(function (lecture, index) {
      const b = node('button');
      b.type = 'button';
      b.className = 'cv-lecture';
      b.setAttribute('aria-current', String(index === state.at));
      b.append(node('span', '第 ' + (lecture.no || '…') + ' 讲', 'cv-lecture-no'),
        node('span', lecture.title || '无标题', 'cv-lecture-name'));
      if (lecture.sourceKind === 'draft') b.append(node('span', '待确认', 'cv-badge'));
      b.addEventListener('click', function () { state.at = index; renderAll(); });
      return b;
    }));
  }

  function evidenceFor(card, lecture) {
    const box = node('div', undefined, 'cv-origin');
    const units = curriculum.units.filter(u => u.editionId === state.plan.editionId);
    const path = curriculum.links.find(l => l.cardId === card.id && units.some(u => u.id === l.unitId));
    const unit = units.find(u => u.id === (path && path.unitId));
    const progress = units.find(u => u.id === lecture.progressUnitId);
    const page = p => '印刷第 ' + p.printedPage + ' 页' + (p.pdfPage ? ' / PDF 第 ' + p.pdfPage + ' 页' : (p.readerPage ? ' / 阅读器第 ' + p.readerPage + ' 页' : ''));
    const edition = curriculum.editions.find(e => e.id === state.plan.editionId);
    box.append(node('p', '掌握要求：' + card.mastery), node('p', '判断：' + card.judgment),
      node('p', '不收：' + card.exclusions.join('；')));
    if (card.prerequisites.length) box.append(node('p', '先修：' + card.prerequisites.map(p => p.title + '：' + p.reason).join('；')));
    if (!path) box.append(node('p', '所选教材没有此卡的证据路径。'));
    else {
      const source = curriculum.sources.find(s => s.id === path.standard.sourceId);
      const std = node('p', '课标' + (path.standardFit === 'direct' ? '直接对应' : '支撑关联') + '：' + path.standard.section + ' · ' + page(path.standard.page));
      if (source) {
        const a = node('a', '查阅课标原件');
        a.href = source.locator + (path.standard.page.pdfPage ? '#page=' + path.standard.page.pdfPage : '');
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        std.append(' · ', a);
      }
      const textbook = node('p', '教材：' + unit.label + ' · ' + (path.status === 'body-verified' ? page(path.page) : (path.status === 'directory-only' ? '仅目录线索' : '正文页待核')));
      const bookSource = curriculum.sources.find(s => s.id === (edition && edition.sourceId));
      if (bookSource) {
        const a = node('a', '出版社入口');
        a.href = bookSource.locator;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        textbook.append(' · ', a);
      }
      box.append(std, textbook);
      if (edition && edition.editionNote) box.append(node('p', edition.editionNote));
      if (path.auditNote) box.append(node('p', path.auditNote));
      if (progress && progress.order < unit.order) box.append(node('p', '此卡超出本讲选定进度。'));
    }
    if (card.status !== 'approved') box.append(node('p', '卡尚未教研确认，仅可保存绑定，不可据此生成。'));
    return box;
  }

  function editionControls(lecture) {
    const section = node('div', undefined, 'cv-fields');
    const plan = state.plan;
    const units = curriculum.units.filter(u => u.editionId === plan.editionId);
    const editionField = choice('当前大纲教材版本', plan.editionId, [['', '不绑定教材（使用原规则）']].concat(curriculum.editions.map(e => [e.id, e.label])), function (id) {
        if (!id && plan.lectures.some(l => l.modules.some(m => m.cardId)) &&
          !confirm('改为原规则会清除本大纲所有卡片绑定和进度，保留标题、备注。继续？')) return;
        plan.editionId = id || null;
        plan.lectures.forEach(function (row) {
          row.progressUnitId = null;
          if (!id) row.modules.forEach(m => { m.cardId = null; });
        });
        changed();
      });
    editionField.classList.add('cv-wide');
    const progressField = choice('本讲允许使用到的教材进度', lecture.progressUnitId, [['', '未设进度']].concat(units.map(u => [u.id, u.label])), function (id) {
      lecture.progressUnitId = id || null;
      changed();
    }, !plan.editionId);
    progressField.classList.add('cv-wide');
    section.append(editionField, progressField);
    return section;
  }

  function renderEditor() {
    const lecture = currentLecture();
    const editor = $('edit');
    editor.replaceChildren();
    if (!lecture) {
      if (!state.plan) editor.append(node('p', '请选择地区、年级、季节和班型。', 'cv-origin'));
      else if (!state.plan.lectures.length) {
        const tip = node('p', '本地区这套课位还没有原稿，左侧「＋ 新增」可自编讲次。', 'cv-origin');
        if (state.plan.region !== '通用') {
          tip.append(' ', button('切到通用看全部原稿', function () {
            $('pick-region').value = '通用';
            void load(['通用', state.plan.grade, state.plan.season, state.plan.tier].join('-'));
          }));
        }
        editor.append(tip);
      }
      else editor.append(node('p', '新增讲次后即可填写本讲要覆盖的知识点。', 'cv-origin'));
      return;
    }
    const top = node('div', undefined, 'cv-edit-head');
    const acts = node('div', undefined, 'cv-acts');
    acts.append(
      button('上移', () => moveLecture(-1), { disabled: state.at === 0, title: '上移讲次' }),
      button('下移', () => moveLecture(1), { disabled: state.at === state.plan.lectures.length - 1, title: '下移讲次' }),
      button('删除', function () {
        if (!confirm('删除「' + lecture.title + '」？')) return;
        state.plan.lectures.splice(state.at, 1);
        state.at = Math.max(0, Math.min(state.at, state.plan.lectures.length - 1));
        changed();
        renderAll();
      }, { title: '删除讲次' }),
      button('MiMo 生成本讲', () => generate([lecture.no]), { primary: true, disabled: !lecture.modules.length })
    );
    top.append(node('h2', '编辑本讲'), acts);

    const fields = node('div', undefined, 'cv-fields');
    fields.append(
      field('讲次序号', lecture.no, function (v) { lecture.no = v; renderLectures(); }, 'number', { min: 1, max: 99 }),
      field('讲次标题', lecture.title, function (v) { lecture.title = v; renderLectures(); }, 'text', { maxLength: 160 })
    );
    const origin = node('p', lecture.origin || '自编讲次', 'cv-origin');
    if (lecture.sourceKind === 'draft') {
      origin.append(' ', button('确认讲次', function () { lecture.sourceKind = 'edited'; changed(); renderAll(); }));
    }
    editor.append(top, fields, origin);
    if (curriculum) editor.append(editionControls(lecture));

    const head = node('div', undefined, 'cv-edit-head');
    head.append(node('h3', '知识点模块'), button('＋ 新增知识点', function () {
      lecture.modules.push({ title: '新知识点', note: '', preferredId: null });
      changed();
      renderAll();
    }, { disabled: lecture.modules.length >= 40 }));
    editor.append(head);
    if (!lecture.modules.length) editor.append(node('p', '添加要讲的知识点。MiMo 会复用原稿模块或按主题组装。', 'cv-origin'));

    const list = node('div', undefined, 'cv-modules');
    lecture.modules.forEach(function (module, index) {
      const card = node('article', undefined, 'cv-module');
      const mh = node('div', undefined, 'cv-edit-head');
      const ma = node('div', undefined, 'cv-acts');
      const swap = function (offset) {
        const tmp = lecture.modules[index];
        lecture.modules[index] = lecture.modules[index + offset];
        lecture.modules[index + offset] = tmp;
        changed();
        renderAll();
      };
      ma.append(
        button('上移', () => swap(-1), { disabled: !index, title: '上移模块' }),
        button('下移', () => swap(1), { disabled: index === lecture.modules.length - 1, title: '下移模块' }),
        button('删除', function () { lecture.modules.splice(index, 1); changed(); renderAll(); }, { title: '删除模块' })
      );
      mh.append(node('span', '模块 ' + (index + 1), 'cv-module-order'), ma);
      const binding = curriculum && curriculum.cards.find(c => c.id === module.cardId);
      card.append(mh,
        field('知识点', binding ? binding.title : module.title, function (v) { module.title = v; }, 'text', { maxLength: 160, readOnly: !!binding }),
        field('参考来源 / 选材要求', module.note, function (v) { module.note = v; }, 'textarea', { maxLength: 500 }));
      if (curriculum) {
        const choices = curriculum.cards.map(c => [c.id, c.title + (c.status === 'approved' ? '' : '（草稿）')]);
        if (module.cardId && !binding) choices.push([module.cardId, '卡已不在证据库，请解绑']);
        card.append(choice('知识点卡', module.cardId, [['', '不绑定（按本模块标题与备注选材）']].concat(choices), function (id) {
          module.cardId = id || null;
          if (id) {
            const selected = curriculum.cards.find(c => c.id === id);
            if (selected) { module.title = selected.title; module.preferredId = null; }
          }
          changed();
        }, !state.plan.editionId && !module.cardId));
        if (binding) card.append(evidenceFor(binding, lecture));
      }
      list.append(card);
    });
    editor.append(list);
  }

  function renderAll() {
    renderControls();
    renderLectures();
    renderEditor();
  }

  function moveLecture(step) {
    const lectures = state.plan.lectures;
    const source = state.at;
    const target = source + step;
    const firstNo = lectures[source].no;
    const secondNo = lectures[target].no;
    const tmp = lectures[source];
    lectures[source] = lectures[target];
    lectures[target] = tmp;
    lectures[source].no = firstNo;
    lectures[target].no = secondNo;
    state.at = target;
    changed();
    renderAll();
  }

  /* ---------------- 保存 ---------------- */
  function changed() {
    state.edits++;
    if (state.output.size) clearOutput();
    say('有未保存的修改');
    clearTimeout(state.timer);
    state.timer = setTimeout(() => void save(), 850);
    renderControls();
  }

  function validate() {
    const numbers = new Set();
    state.plan.lectures.forEach(function (lecture) {
      if (!Number.isInteger(lecture.no) || lecture.no < 1 || lecture.no > 99 || numbers.has(lecture.no)) {
        throw Error('讲次序号须在 1–99 之间且不能重复');
      }
      numbers.add(lecture.no);
      if (!lecture.title.trim()) throw Error('请补上第 ' + lecture.no + ' 讲的标题');
      lecture.modules.forEach(function (module) {
        if (!module.title.trim()) throw Error('请补上第 ' + lecture.no + ' 讲的模块主题');
      });
    });
  }

  async function save() {
    clearTimeout(state.timer);
    if (state.saving) return state.saving;
    if (!state.plan || !dirty()) return true;
    const stamp = state.edits;
    state.saving = (async function () {
      try {
        validate();
        const snapshot = await api(routeOf(state.plan.key), { method: 'PUT', body: { revision: state.revision, plan: structuredClone(state.plan) } });
        state.revision = snapshot.revision;
        state.savedEdits = stamp;
        say(dirty() ? '有未保存的修改' : '大纲已保存 · 版本 ' + state.revision);
        return true;
      } catch (error) {
        if (error.status === 401) say('登录已过期，请重新登录后再保存', true);
        else if (error.status === 409) say('其他窗口已保存新版本。请先导出本窗口大纲，再刷新合并。', true);
        else say(error.message, true);
        return false;
      }
    })();
    const ok = await state.saving;
    state.saving = null;
    if (ok && dirty()) state.timer = setTimeout(() => void save(), 300);
    renderControls();
    return ok;
  }

  async function flushEdits() {
    while (dirty()) { if (!await save()) return false; }
    return true;
  }

  async function load(key) {
    if (state.busy) return;
    state.busy = true;
    renderAll();
    try {
      if (!await flushEdits()) return;
      say('正在载入大纲…');
      const res = await api(routeOf(key));
      clearOutput();
      state.plan = res.plan;
      state.revision = res.revision;
      state.edits = state.savedEdits = 0;
      state.at = 0;
      const url = new URL(location.href);
      url.searchParams.set('plan', key);
      history.replaceState(null, '', url);
      say(res.revision ? '已保存 · 版本 ' + res.revision : '可直接修改历史大纲');
    } catch (error) {
      if (error.status === 401) say('请先登录教研工作台（右上角「登录」）', true);
      else say(error.message, true);
    } finally {
      state.busy = false;
      syncSelectors();
      renderAll();
    }
  }

  /* ---------------- 生成 ---------------- */
  async function generate(sequence) {
    if (state.busy) return;
    state.busy = true;
    renderAll();
    const errors = [];
    let assembled = 0;
    let done = 0;
    let generated = 0;
    try {
      if (!await flushEdits()) return;
      sequence.forEach(no => state.output.delete(no));
      $('result').hidden = true;
      state.controller = new AbortController();
      renderControls();
      const signal = state.controller.signal;
      for (const no of sequence) {
        if (signal.aborted) break;
        say('正在组题和复核 · ' + (done + 1) + '/' + sequence.length + ' · 第 ' + no + ' 讲');
        try {
          const lecture = await api(routeOf(state.plan.key) + '/lectures/' + no + '?revision=' + state.revision, { method: 'POST', signal: signal });
          state.output.set(no, lecture);
          generated++;
          assembled += lecture.modules.filter(m => m.mode === 'compose').length;
        } catch (error) {
          if (signal.aborted) break;
          errors.push('第 ' + no + ' 讲 · ' + error.message);
          if ([401, 409, 429, 503].indexOf(error.status) >= 0) break;
        }
        done++;
      }
      const result = await renderOutput();
      const prefix = signal.aborted ? '已停止' : '生成结束';
      const details = [prefix + ' · 已生成 ' + generated + '/' + sequence.length + ' 讲'];
      if (assembled) details.push('组装 ' + assembled + ' 个知识点');
      if (result.failed) details.push(result.failed + ' 张原页需重新加载');
      if (errors.length) details.push(errors.slice(0, 3).join('；'));
      say(details.join(' · '), !!(errors.length || result.failed));
      if (state.output.size) $('result').scrollIntoView({ block: 'start' });
    } finally {
      state.controller = null;
      state.busy = false;
      renderAll();
    }
  }

  function clearOutput() {
    const panel = $('result');
    if (!panel) return;
    panel.replaceChildren();
    panel.hidden = true;
    state.resources.forEach(url => URL.revokeObjectURL(url));
    state.resources = [];
    state.output.clear();
  }

  function renderPart(part, pending) {
    const role = ROLES[part.role] || part.role;
    if (part.text) {
      const draft = node('section', undefined, 'cv-fragment cv-authored');
      draft.append(node('h5', role + ' · MiMo 编写'), node('p', part.text));
      if (part.solution && part.role === 'example') {
        draft.append(node('h5', '解答'), node('p', part.solution));
      } else if (part.solution) {
        const details = node('details', undefined, 'cv-screen');
        details.append(node('summary', '核对答案'), node('p', part.solution));
        draft.append(details);
      }
      return draft;
    }
    const figure = node('figure', undefined, 'cv-fragment');
    const source = part.source ? ' · ' + part.source.book + ' · 原讲 ' + part.source.number : '';
    const pages = Array.from(new Set(part.images.map(image => image.page)));
    figure.append(node('figcaption', role + ' · ' + part.label + source + ' · 原稿第 ' + pages.join('、') + ' 页'));
    part.images.forEach(function (page) {
      const img = node('img');
      img.alt = role + '原稿第 ' + page.page + ' 页';
      figure.append(img);
      pending.push({ img: img, page: page });
    });
    return figure;
  }

  async function renderOutput() {
    const panel = $('result');
    panel.replaceChildren();
    state.resources.forEach(url => URL.revokeObjectURL(url));
    state.resources = [];
    panel.hidden = !state.output.size;
    if (panel.hidden) return { failed: 0 };
    const plan = state.plan;
    panel.append(node('h2', scopeOf(plan) + GRADES[plan.grade] + ' ' + SEASONS[plan.season] + ' ' + plan.tier + ' 班数学讲义', 'cv-result-title'));
    const pending = [];
    plan.lectures.forEach(function (entry) {
      const lecture = state.output.get(entry.no);
      if (!lecture) return;
      const section = node('article', undefined, 'cv-result-lecture');
      section.append(node('h3', '第 ' + lecture.no + ' 讲 · ' + lecture.title));
      if (lecture.model) section.append(node('p', 'MiMo · ' + lecture.model, 'cv-origin cv-screen'));
      lecture.modules.forEach(function (module) {
        section.append(node('h4', module.title));
        if (module.cardId) section.append(node('p', '选材边界：知识点卡 · ' + module.curriculumVersion, 'cv-origin cv-screen'));
        if (module.objective) section.append(node('p', '教学目标：' + module.objective, 'cv-origin cv-screen'));
        const source = module.source;
        const subtitle = source
          ? '整组原稿 · ' + (source.topic === module.title ? '' : source.topic + ' · ') + source.book + ' · 原讲 ' + source.number + ' · 第 ' + source.page + ' 页起'
          : 'MiMo 组装';
        section.append(node('p', subtitle, 'cv-origin'));
        module.parts.forEach(part => section.append(renderPart(part, pending)));
      });
      panel.append(section);
    });
    let cursor = 0;
    let failed = 0;
    const worker = async function () {
      while (cursor < pending.length) {
        const item = pending[cursor++];
        try {
          const res = await send('/images/' + encodeURIComponent(item.page.name));
          if (!res.ok) throw Error('image');
          const url = URL.createObjectURL(await res.blob());
          state.resources.push(url);
          item.img.src = url;
          await item.img.decode();
        } catch (e) { failed++; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, pending.length) }, worker));
    $('print').dataset.imagesReady = String(!failed);
    return { failed: failed };
  }

  /* ---------------- 骨架 ---------------- */
  function skeleton(container) {
    const wrap = node('div', undefined, 'se');

    const intro = node('div', undefined, 'cv-intro');
    const introLeft = node('div');
    introLeft.append(node('h1', '自动组讲义'), node('p', '正在读取历史讲义库…', 'cv-inventory'));
    intro.append(introLeft);
    wrap.append(intro);

    const bar = node('div', undefined, 'cv-bar');
    const picks = node('div', undefined, 'cv-picks');
    /* 地区与班型由接口下发：库里没有的班型不出现，避免选到空课位 */
    picks.append(
      pick('region', '地区', []),
      pick('grade', '年级', [['7', '初一'], ['8', '初二'], ['9', '初三']]),
      pick('season', '季节', [['春', '春季'], ['寒', '寒假'], ['秋', '秋季'], ['暑', '暑假']]),
      pick('tier', '班型', [])
    );
    const acts = node('div', undefined, 'cv-acts');
    acts.append(
      mini('download', '导出大纲'),
      mini('save', '保存大纲'),
      mini('book', 'MiMo 生成整册', true),
      mini('print', '打印 / 存为 PDF')
    );
    bar.append(picks, acts);

    const status = node('div', undefined, 'cv-status');
    status.id = 'cv-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const grid = node('div', undefined, 'cv-grid');
    const left = node('aside', undefined, 'cv-panel cv-list');
    const leftHead = node('div', undefined, 'cv-panel-head');
    const add = mini('add', '＋ 新增');
    leftHead.append(node('h2', '讲次'), add);
    const coverage = node('p', undefined, 'cv-coverage');
    coverage.id = 'cv-coverage';
    const lectures = node('nav', undefined, 'cv-lectures');
    lectures.id = 'cv-lectures';
    lectures.setAttribute('aria-label', '讲次列表');
    left.append(leftHead, coverage, lectures);
    const right = node('section', undefined, 'cv-panel cv-editor');
    right.setAttribute('aria-label', '编辑讲次');
    const edit = node('div');
    edit.id = 'cv-edit';
    right.append(edit);
    grid.append(left, right);

    const result = node('section', undefined, 'cv-result');
    result.id = 'cv-result';
    result.setAttribute('aria-label', '讲义预览');
    result.hidden = true;

    wrap.append(bar, status, grid, result);
    container.append(wrap);
    return wrap;
  }

  function pick(id, label, options) {
    const wrap = node('label', label, 'cv-field cv-field-inline');
    const select = node('select');
    select.className = 'input';
    select.id = 'cv-pick-' + id;
    options.forEach(function (pair) {
      const option = node('option', pair[1]);
      option.value = pair[0];
      select.append(option);
    });
    wrap.append(select);
    return wrap;
  }

  function mini(id, label, primary) {
    const b = node('button', label, primary ? 'btn btn-sm btn-primary' : 'btn btn-sm');
    b.type = 'button';
    b.id = 'cv-' + id;
    b.disabled = true;
    return b;
  }

  /* ---------------- 启动 ---------------- */
  async function boot() {
    $ = function (id) { return root.querySelector('#cv-' + id); };
    state = { plan: null, revision: 0, at: 0, edits: 0, savedEdits: 0, busy: false, saving: null, timer: null, controller: null, output: new Map(), resources: [] };

    const picks = PICKS.map(id => $('pick-' + id));
    picks.forEach(function (select) {
      select.addEventListener('change', function () {
        const region = $('pick-region').value, grade = $('pick-grade').value, season = $('pick-season').value;
        if (select.id !== 'cv-pick-tier') fillTiers(region, grade, season, $('pick-tier').value);
        const key = [region, grade, season, $('pick-tier').value].join('-');
        if (!slots.some(s => s.key === key)) { say('这套课位还没有原稿，可切换地区或班型', true); return; }
        void load(key);
      });
    });
    $('save').addEventListener('click', () => void save());
    $('add').addEventListener('click', function () {
      const used = new Set(state.plan.lectures.map(l => l.no));
      const top = Math.max(0, ...Array.from(used));
      const no = Array.from({ length: 99 }, (_, i) => i + 1).find(n => n > top)
        || Array.from({ length: 99 }, (_, i) => i + 1).find(n => !used.has(n));
      state.plan.lectures.push({ no: no, title: '新讲次', origin: '自编讲次', sourceKind: 'edited', bookId: null, modules: [] });
      state.at = state.plan.lectures.length - 1;
      changed();
      renderAll();
    });
    $('book').addEventListener('click', function () {
      if (state.controller) state.controller.abort();
      else void generate(state.plan.lectures.filter(l => l.modules.length).map(l => l.no));
    });
    $('print').addEventListener('click', function () {
      if (this.dataset.imagesReady !== 'true') { say('有原页未载入，请重新生成后再打印', true); return; }
      window.print();
    });
    $('download').addEventListener('click', function () {
      const blob = new Blob([JSON.stringify({ revision: state.revision, plan: state.plan }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = node('a');
      anchor.href = url;
      anchor.download = '讲义大纲-' + scopeOf(state.plan) + state.plan.key.replace(/^[^-]+-/, '') + '.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    try {
      const meta = await api('/');
      curriculum = meta.curriculum;
      root.querySelector('.cv-inventory').textContent = '历史讲义 ' + meta.counts.books + ' 份 · 已拆 ' + meta.counts.modules.toLocaleString('zh-CN') + ' 个知识点模块';
      slots = meta.plans || [];
      if (meta.tiers && meta.tiers.length) tierOrder = meta.tiers;
      const regionSelect = $('pick-region');
      regionSelect.replaceChildren.apply(regionSelect, (meta.regions && meta.regions.length ? meta.regions : REGIONS)
        .map(function (region) { const option = node('option', region); option.value = region; return option; }));
      const requested = new URL(location.href).searchParams.get('plan');
      const guess = slots.find(s => s.key === requested)
        || slots.find(s => s.key.indexOf('济南-7-春-') === 0)
        || slots.find(s => s.key.indexOf('通用-7-春-') === 0)
        || slots[0];
      if (!guess) throw Error('讲义库还没有可用课位');
      await load(guess.key);
    } catch (error) {
      if (error.status === 401) {
        say('请先登录教研工作台', true);
        const login = node('button', '去登录', 'btn btn-sm btn-primary');
        login.type = 'button';
        login.addEventListener('click', function () { if (window.App && App.account) App.account(); });
        $('status').append(' ', login);
      } else {
        say(error.message, true);
      }
    }
  }

  window.Modules = window.Modules || {};
  window.Modules.builder = {
    render: function (content) {
      if (mounted) return;
      mounted = true;
      root = skeleton(content);
      void boot();
    }
  };
})();
