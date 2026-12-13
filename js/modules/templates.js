/* ============ 教研室模板 ============
   这里放的是教研室在用的讲义模板：每份都按「思跃版式」画出来
   封面（只写书名）→ 机构简介整页 → 目录 → 讲次页
   （模块对照三线表 + 【模块一】+【例1】【练1】+【知识梳理】+ 课后巩固提升）。
   讲义正文只留编号与题干，题目之间留作答空隙；推荐用的标签不进讲义。
   预览用的是和导出同一个体例（js/export/style.mjs），所以看到什么样，导出就是什么样。

   数据来源：Seed.templateFiles（老师们以前用过的稿子，解析出的讲次与题号）。
*/
(function () {
  /* 标准模板（线上可直接下载）：给还没有历史讲义的老师一个起点 */
  const STD = { word: '思跃标准讲义模板.docx', pdf: '思跃标准讲义示例.pdf' };

  function list() { return Seed.templateFiles; }
  function find(id) { return list().find(x => x.id === id) || null; }
  /* 讲次模板：新组讲义默认沿用哪一份 */
  function defFile() { const s = Store.settings(); return s.templateFile || (Seed.templateFiles[0] && Seed.templateFiles[0].id) || ''; }

  function pageQs(f) {
    let qs = (f.qids || []).map(id => Store.question(id)).filter(Boolean);
    if (qs.length < 4 && f.module) {
      const more = Store.questions({ module: f.module }).filter(q => !qs.some(x => x.id === q.id));
      qs = qs.concat(more).slice(0, 4);
    }
    return qs.slice(0, 4).sort(Store.compareQuestionDifficulty);
  }

  /* 模块名：Seed.modules 里按 id 取，取不到就用「本讲重点」 */
  function modName(f) {
    const m = Seed.modules.find(x => x.id === f.module);
    return m ? m.name : '本讲重点';
  }
  function modCount(f) {
    const m = Seed.modules.find(x => x.id === f.module);
    return m || null;
  }

  const LABELS = ['例1', '练1', '例2', '练2', '例3', '练3', '例4'];

  /* ---------------- 思跃版式的四页 ----------------
     1 封面（书名）｜2 机构简介｜3 目录｜4 讲次页
     讲义本身是 A4，这里按比例缩成卡片里的样子；放大后在弹窗里按整页排。

     页眉照原稿：左上「思跃培优」标识，右上「学期 · 年级 · 广州教研室 编」，
     下面一条细横线；封面只写书名，简介独占下一整页按原稿六段排。 */
  const LOGO = 'js/export/vendor/siyue-logo.png';

  function termOf(f) {
    const s = Store.settings && Store.settings();
    return (s && s.term) || '2026 秋季';
  }
  function regionOf(f) {
    const r = f.region || '广州';
    return r + '教研室 编';
  }
  function headHTML(f) {
    const grade = f.grade || '七年级';
    return `<div class="sy-head">
        <img class="sy-logo" src="${LOGO}" alt="思跃培优">
        <div class="sy-head-r">${Utils.esc(termOf(f))} · ${Utils.esc(grade)} · ${Utils.esc(regionOf(f))}</div>
      </div>
      <div class="sy-rule"></div>`;
  }

  /* ---------------- 套用参数（只写导出端真读的键） ----------------
     导出链路的真实入口是 js/export/bridge.js 的 HandoutExport.saveSettings(id, {...})，
     存 localStorage tr_export_<id>，再由 js/export/index.mjs 的 buildModel 拼成 draft.layout：
       paper / questionGap(6..40pt) / headerLine1 / headerLine2 / intro / toc / knowledge / ansGapRatio
     导出端**没有** fontSize / lineHeight / 分栏 / 答案开关这些参数，所以这里不造键，
     字号和行距由导出体例固定。 */
  function layoutPreset(f) {
    const two = f.layout === 'two';
    return {
      paper: 'A4',                       /* 导出端从 PaperSpecs 取页面尺寸 */
      questionGap: two ? 14 : 18,        /* 题目间隔，pt（导出端 clamp 6..40） */
      ansGapRatio: two ? 1.5 : 2,        /* 每题作答区 = 题干高度 × 倍数，编辑/导出共用 */
      intro: true,                       /* 首页思跃简介 */
      toc: true,                         /* 自动目录（真实页码） */
      knowledge: true,                   /* 每模块知识梳理 */
      headerLine1: [termOf(f), f.grade || '七年级'].filter(Boolean).join(' · '),
      headerLine2: regionOf(f)
    };
  }
  function introHTML() {
    const I = window.SIYUE_INTRO;
    return `<div class="sy-cover-h">${Utils.esc(I.title)}</div>` +
      I.paragraphs.map(p => `<p>${Utils.esc(p)}</p>`).join('');
  }

  /* 封面单独一页：只写讲义书名，不放机构简介 */
  function coverPage(f, big) {
    const grade = f.grade || '七年级';
    /* 兜底不要写成「讲义」——那样每份未解析的稿子封面都一样，看不出是哪个文件 */
    const book = (f.bookTitle || f.lecture || f.fileName || '未命名模板');
    return `<div class="sy sy-cover-only${big ? ' sy-lg' : ''}"><div class="sy-content">
      ${headHTML(f)}
      <div class="sy-cover-brand">思跃培优 · 教研出品</div>
      <div class="sy-cover-title">${Utils.esc(book)}</div>
      <div class="sy-cover-meta">${Utils.esc(termOf(f))} · ${Utils.esc(grade)} · 数学 · 教师用讲义</div>
    </div></div>`;
  }

  /* 机构介绍独占下一整页 */
  function introPage(f, big) {
    return `<div class="sy sy-intro-only${big ? ' sy-lg' : ''}"><div class="sy-content">
      ${headHTML(f)}
      <div class="sy-cover-intro sy-intro-full">
        ${introHTML()}
      </div>
    </div></div>`;
  }

  function tocPage(f, big) {
    const mod = modName(f);
    const qs = pageQs(f);
    return `<div class="sy${big ? ' sy-lg' : ''}"><div class="sy-content">
      ${headHTML(f)}
      <div class="sy-toc-h">目　录</div>
      <div class="sy-toc-row lv1"><span>第一讲　${Utils.esc((f.lecture || '').replace(/^第\d+讲\s*/, ''))}</span><i></i><b>3</b></div>
      <div class="sy-toc-row lv2"><span>模块一　${Utils.esc(mod)}</span><i></i><b>3</b></div>
      <div class="sy-toc-row lv2"><span>知识梳理</span><i></i><b>4</b></div>
      <div class="sy-toc-row lv1"><span>第二讲　随堂检测</span><i></i><b>${3 + Math.max(1, Math.ceil(qs.length / 3))}</b></div>
    </div></div>`;
  }

  function lecturePage(f, big) {
    const qs = pageQs(f);
    const mod = modName(f);
    const m = modCount(f);
    const body = qs.map((q, i) => {
      const label = LABELS[i] || ('例' + (i + 1));
      // 讲义正文只留编号与题干；题目之间留作答空隙，不排推荐标签
      return `<div class="sy-q"><b>【${label}】</b>${Utils.esc(q.stem)}</div>` +
        (i === qs.length - 1 ? '' : '<div class="sy-gap sy-ans"></div>');
    }).join('');
    // 课后巩固提升：从本讲例题/练习里按知识点再抽一组，留作答空隙（原型用同讲题目演示）
    const consol = qs.slice(-2).map((q, i) =>
      `<div class="sy-q"><b>【巩固${i + 1}】</b>${Utils.esc(q.stem)}</div>` +
      (i === Math.min(1, qs.length - 1) ? '' : '<div class="sy-gap sy-ans"></div>')
    ).join('');
    const kps = [];
    qs.forEach(q => (q.knowledgePoints || []).forEach(k => { if (!kps.includes(k)) kps.push(k); }));
    const note = '【知识梳理】' + mod + '：' + (kps.length ? kps.slice(0, 6).join('、') + '。先明确定义与判定，再按例题归纳通法与易错点。'
      : '先明确本模块的定义与判定方法，再按例题归纳通法与易错点。');
    return `<div class="sy${big ? ' sy-lg' : ''}"><div class="sy-content">
      ${headHTML(f)}
      <div class="sy-title">第${zh(lectureNo(f))}讲　${Utils.esc((f.lecture || '').replace(/^\s*第\d+讲\s*/, ''))}</div>
      <table class="sy-tbl">
        <thead><tr><th>模块</th><th>方法</th><th>例题范围</th></tr></thead>
        <tbody>
          <tr><td>模块一</td><td>${Utils.esc(mod)}</td><td>${qs.length ? '例1-' + (qs.length > 1 ? '例' + Math.ceil(qs.length / 2) : '例1') : '—'}</td></tr>
          <tr><td>知识梳理</td><td>${Utils.esc(m ? (m.chapterName || '') : '')}</td><td>—</td></tr>
        </tbody>
      </table>
      <div class="sy-frame">
        <div class="sy-sec">【模块一】${Utils.esc(mod)}</div>
        ${body || '<div class="sy-q">（这份模板还没有解析出题目）</div>'}
        <div class="sy-note">${Utils.esc(note)}</div>
      </div>
      ${qs.length ? `<div class="sy-consol">
        <div class="sy-consol-h">课后巩固提升 <span>根据本讲例题与练习自动组卷</span></div>
        ${consol}
      </div>` : ''}
    </div></div>`;
  }

  function zh(n) { return ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][n] || String(n); }
  /* 讲次号取文件标题里的「第N讲」，别把每份模板都写成「第一讲」 */
  function lectureNo(f) {
    const m = /第\s*(\d+)\s*讲/.exec(String(f.lecture || ''));
    return m ? Number(m[1]) : 1;
  }

  /* 这份稿子自己拆出来的东西：讲次、模块、题量。
     以前这几个字段缺了就一路落到全局默认值（2026 秋季 / 七年级 / 第N讲 / 广州教研室），
     六份模板全画成同一讲同一页，看着当然「没啥区别」。现在缺就是缺，不拿默认值充数。 */
  function parsed(f) {
    return {
      lecture: String(f.lecture || '').trim(),
      module: f.module ? modName(f) : '',
      moduleId: f.module || '',
      questions: (f.qids || []).length
    };
  }
  function isParsed(f) {
    const p = parsed(f);
    return !!(p.lecture || p.moduleId || p.questions);
  }
  /* 讲次+模块+题量+年级一致 = 预览必然一样，用来提示重复上传 */
  function signature(f) {
    const p = parsed(f);
    return [p.lecture, p.moduleId, p.questions, f.grade || ''].join('|');
  }

  /* 卡片缩略图：有拆出东西就按思跃版式画封面 + 机构简介 + 讲次页；
     没拆出来就画「未解析」页，别拿同一张假页面冒充六份不同的模板 */
  function thumbHTML(f) {
    if (!isParsed(f)) return blankPage(f);
    return `<div class="sy-stack">${coverPage(f, false)}${introPage(f, false)}${lecturePage(f, false)}</div>`;
  }

  function blankPage(f) {
    /* 放进 .sy-stack 的三列网格里，占第一列，卡片高度和别的模板一致 */
    return `<div class="sy-stack"><div class="sy"><div class="sy-content">
      ${headHTML(f)}
      <div class="sy-cover-brand">待解析</div>
      <div class="sy-cover-title">${Utils.esc(f.fileName || '未命名模板')}</div>
      <div class="sy-blank-note">还没拆出讲次与题目，还原不出正文</div>
    </div></div></div>`;
  }

  function factsHTML(f) {
    const p = parsed(f);
    const tag = (txt, on) => `<span class="tpl-fact${on ? '' : ' is-empty'}">${Utils.esc(txt)}</span>`;
    return `<div class="tpl-facts">
      ${tag(p.lecture || '讲次未拆出', !!p.lecture)}
      ${tag(p.module || '模块未拆出', !!p.module)}
      ${tag(p.questions + ' 题', p.questions > 0)}
    </div>`;
  }

  /* 某份讲义当前沿用哪份文件：显式指定优先，其次按讲次标题匹配，都没有就留空（走讲次模板） */
  function fileFor(h) {
    if (h.templateFile) return find(h.templateFile);
    const t = (h.title || '').replace(/^[^·]*·/, '');
    return list().find(f => f.lecture && (t.indexOf(f.lecture.replace(/^第\d+讲\s*/, '')) >= 0)) || null;
  }

  function render(root) {
    const files = list(), cur = defFile(), hs = Store.handouts();

    /* 拆出来的讲次/模块/题量完全一样的稿子，预览必然一模一样——先把这件事说出来 */
    const groups = new Map();
    files.forEach(f => {
      const key = signature(f);
      groups.set(key, (groups.get(key) || 0) + 1);
    });
    const dupKeys = Array.from(groups.entries()).filter(([, n]) => n > 1);
    const dupCount = dupKeys.reduce((sum, [, n]) => sum + n, 0);
    const dupHint = dupCount ?
      `<div class="tpl-dup-note">有 ${dupCount} 份模板拆出来的讲次 / 模块 / 题量完全相同，预览自然一样（${dupKeys.map(([k]) => {
        const p = k.split('|');
        return Utils.esc((p[0] || '讲次空缺') + ' · ' + (p[1] ? modName({ module: p[1] }) : '模块空缺') + ' · ' + p[2] + ' 题');
      }).join('；')}）。要么删掉重复的，要么把原文件首页接进预览。</div>` : '';

    root.innerHTML = `
      <div class="card mb16">
        <div class="card-head">
          <div>        <div class="card-title">思跃标准模板</div>
            <div class="card-sub">封面只写书名 · 机构简介整页 · 目录 · 每讲新起一页、模块三线表、例练交替编号、题间留作答空隙、讲末课后巩固提升</div></div>
          <div class="row" style="gap:8px;flex:none">
            <button class="btn btn-sm" data-dl="word">下载 Word 模板</button>
            <button class="btn btn-sm" data-dl="pdf">下载 PDF 示例</button>
          </div>
        </div>
      </div>

      <div class="row spread" style="margin-bottom:10px">
        <div class="card-title">教研室模板 <span class="muted small" style="font-weight:400">· 共 ${files.length} 份，按思跃版式预览</span></div>
      </div>
      ${dupHint}

      <div class="tpl-grid">
        ${files.map(f => `<div class="tpl-card${f.id === cur ? ' is-def' : ''}">
          <div class="tpl-thumb">
            <div aria-hidden="true">${thumbHTML(f)}</div>
            <button type="button" data-big="${f.id}" aria-label="预览 ${Utils.esc(f.fileName)}" aria-haspopup="dialog"></button>
          </div>
          <div class="tpl-body">
            ${factsHTML(f)}
            <div class="tpl-name">${Utils.esc(f.fileName)}</div>
            <div class="tpl-meta">${Utils.esc(f.teacher || '—')} · ${Utils.esc(f.grade || '')} · ${f.pages || '?'} 页 · v${(f.versions && f.versions[0] ? f.versions[0].v : 1)}${f.id === cur ? '<span class="tag tag-green" style="margin-left:6px">讲次模板</span>' : ''}</div>
            <div class="tpl-notes">${Utils.esc(f.note || '')}</div>
            <div class="tpl-acts">
              <button class="btn btn-sm" data-use="${f.id}">设为模板</button>
              <button class="btn btn-sm" data-apply="${f.id}">套用</button>
              <button class="btn btn-sm" data-ver="${f.id}">历史版本</button>
            </div>
          </div>
        </div>`).join('')}
      </div>

      <div class="card mt20">
        <div class="card-head"><div class="card-title">当前讲义沿用的模板</div></div>
        <table class="table">
          <thead><tr><th>讲义</th><th style="width:12%">年级</th><th style="width:34%">沿用的文件</th><th style="width:12%">版本</th><th style="width:14%"></th></tr></thead>
          <tbody>
            ${hs.map(h => {
              const f = fileFor(h) || find(cur);
              const own = !!fileFor(h);
              return `<tr>
                <td class="strong">${Utils.esc(h.title)}</td>
                <td class="small muted">${Utils.esc(h.grade)}</td>
                <td class="small">${own ? Utils.esc(f.fileName) : '<span class="muted">未单独指定 · 沿用讲次模板 ' + Utils.esc(f ? f.fileName : '') + '</span>'}</td>
                <td class="small muted">${f && f.versions && f.versions[0] ? 'v' + f.versions[0].v : '—'}</td>
                <td style="text-align:right"><button class="btn btn-sm" data-apply="${f ? f.id : cur}" data-handout="${h.id}">改套</button></td>
              </tr>`;
            }).join('') || '<tr><td colspan="5" class="center muted">还没有讲义，先去「自动组讲义」生成</td></tr>'}
          </tbody>
        </table>
      </div>
    `;

    Utils.on(root, 'click', '[data-dl]', function (e, n) {
      Utils.toast('线上直接下载：' + (n.dataset.dl === 'pdf' ? STD.pdf : STD.word));
    });

    Utils.on(root, 'click', '[data-use]', function (e, n) {
      Store.updateSettings({ templateFile: n.dataset.use });
      const f = find(n.dataset.use);
      Utils.toast('已设为讲次模板：' + (f ? f.fileName : ''), 'ok');
      render(root);
    });

    Utils.on(root, 'click', '[data-ver]', function (e, n) { openVersions(find(n.dataset.ver)); });
    Utils.on(root, 'click', '[data-big]', function (e, n) { openBig(find(n.dataset.big)); });
    Utils.on(root, 'click', '[data-apply]', function (e, n) { apply(root, n.dataset.apply, n.dataset.handout); });
  }

  /* ---------------- 放大看整本 ---------------- */
  function openBig(f) {
    if (!f) return;
    const v = (f.versions && f.versions[0]) || {};
    Utils.modal(`<div class="modal-h">${Utils.esc(f.fileName)}</div>
      <div class="small muted mb12">${Utils.esc(f.teacher || '')} 上传 · ${Utils.esc(f.grade || '')} · ${f.pages || '?'} 页 · v${v.v || 1} · ${Utils.esc(f.kind === 'pdf' ? 'PDF' : 'Word')} ${Utils.esc(f.size || '')}</div>
      <div class="small muted mb8">共 4 页：封面（书名）· 机构简介 · 目录 · 讲次页（往下滚）</div>
      <div class="sy-book">
        ${coverPage(f, true)}
        ${introPage(f, true)}
        ${tocPage(f, true)}
        ${lecturePage(f, true)}
      </div>
      <div class="small muted mt12">${Utils.esc(f.note || '')}</div>
      <div class="row mt16" style="justify-content:flex-end">
        <button class="btn" onclick="Utils.closeModal()">关闭</button>
        <button class="btn btn-primary" id="bigUse">设为讲次模板</button>
      </div>`);
    Utils.qs('#bigUse').onclick = function () {
      Utils.closeModal();
      Store.updateSettings({ templateFile: f.id });
      Utils.toast('已设为讲次模板：' + f.fileName, 'ok');
      render(document.getElementById('content'));
    };
  }

  /* ---------------- 套用到讲义 ---------------- */
  function apply(root, fileId, handoutId) {
    const f = find(fileId);
    if (!f) return;
    if (handoutId) { doApply(root, f, handoutId); return; }
    const hs = Store.handouts();
    if (!hs.length) { Utils.toast('还没有讲义，先去组一份', 'err'); return; }
    Utils.modal(`<div class="modal-h">套用这份模板</div>
      <div class="small muted" style="margin-bottom:12px">${Utils.esc(f.fileName)}<br>会写进这份讲义的导出版式：纸张 ${layoutPreset(f).paper} · 题目间隔 ${layoutPreset(f).questionGap}pt · 页眉「${Utils.esc(layoutPreset(f).headerLine1)}」 · 目录/首页简介/知识梳理 开。不动讲次与题目。</div>
      <select class="select" id="pickHandout">${hs.map(h => `<option value="${h.id}">${Utils.esc(h.title)}</option>`).join('')}</select>
      <div class="row mt20" style="justify-content:flex-end"><button class="btn" onclick="Utils.closeModal()">取消</button>
      <button class="btn btn-primary" id="doApply">套用</button></div>`);
    Utils.qs('#doApply').onclick = function () {
      const id = Utils.qs('#pickHandout').value;
      Utils.closeModal(); doApply(root, f, id);
    };
  }
  function doApply(root, f, handoutId) {
    const layout = layoutPreset(f);
    const h = Store.handout(handoutId);
    if (!h) { Utils.toast('找不到这份讲义', 'err'); return; }
    let synced = false;
    if (window.HandoutExport && HandoutExport.saveSettings) {
      try { HandoutExport.saveSettings(handoutId, layout); synced = true; } catch (e) { synced = false; }
    }
    /* 讲义上也留一份（可选字段，导出端不读；用来在讲义库里看出这份稿套过哪个模板） */
    Store.updateHandout(handoutId, {
      templateFile: f.id,
      layout: Object.assign({}, layout, { templateFile: f.id, appliedAt: Date.now() })
    });
    Utils.toast(
      '已套用「' + f.fileName + '」：' + (synced ? '导出设置已同步（' : '导出组件未加载，只记在讲义上（') +
      layout.paper + ' · 题距 ' + layout.questionGap + 'pt）' + (synced ? '，去编辑器看效果' : '，刷新后再套一次'),
      synced ? 'ok' : 'err'
    );
    render(root);
  }

  /* ---------------- 历史版本 ---------------- */
  function openVersions(f) {
    if (!f) return;
    const vs = f.versions || [];
    Utils.modal(`<div class="modal-h">历史版本 · ${Utils.esc(f.fileName)}</div>
      <div class="small muted" style="margin-bottom:10px">同一位老师传过的旧稿都留着，需要时可以整份沿用当时的排法。</div>
      ${vs.map(v => `<div class="pick" style="padding:10px 12px">
        <div class="row spread"><div class="pick-stem">v${v.v} · ${Utils.esc(v.by || '')} 上传</div>
          <span class="tag${v.state === '当前使用' ? ' tag-green' : ''}">${Utils.esc(v.state || '')}</span></div>
        <div class="pick-src" style="margin:5px 0 0">${Utils.esc(v.at || '')} · ${v.pages || '?'} 页</div>
        <div class="pick-acts"><button class="btn btn-sm" data-usev="${v.v}">用这一版当模板</button></div>
      </div>`).join('') || '<div class="empty small">只有当前一版</div>'}
      <div class="row mt16" style="justify-content:flex-end"><button class="btn" onclick="Utils.closeModal()">关闭</button></div>`);
    Utils.on(Utils.qs('#modal'), 'click', '[data-usev]', function (e, n) {
      Store.updateSettings({ templateFile: f.id });
      Utils.closeModal(); Utils.toast('已按 v' + n.dataset.usev + ' 的排法设为模板', 'ok');
      render(document.getElementById('content'));
    });
  }

  Modules.templates = { render };
})();
