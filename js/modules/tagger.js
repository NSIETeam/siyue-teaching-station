/* ============ AI 自动打标（本地规则全量打标 + 人工抽检复核） ============
   现状：校内 12 万道在建库时随模块带知识点；真题 1,448 道按 js/tag-rules.js
   的关键词规则补了知识点。两边都已全量打标，没有「待打标」队列。
   这一页因此改成「覆盖情况 + 抽检复核」：
   - 抽检优先抽规则置信度低的真题（0.55 的兜底标签最需要人看一眼）；
   - 余下的名额从校内题库里等距抽，避免每次都抽到同一批；
   - 通过 = 确认（真题写一份覆盖值，校内题本来就是模块知识点）；
   - 修正 = 直接改写知识点与难度，真题的覆盖值下次加载仍然生效。 */
(function(){
  let running=false, progress=0, results=[];
  const BATCH=8;              /* 一轮抽 8 道看，抽太多人也看不过来 */

  function splitReady(){ return !!(window.SplitBank && SplitBank.isLoaded()); }

  function render(root){
    const s=Store.get();
    const st=QBank.stats();
    const sp=splitReady() ? SplitBank.tagStats() : null;
    const cfg=s.settings;
    root.innerHTML=`
      <div class="page-head">
        <div class="page-desc">用教育大模型替代耗时的人工打标。通话确认：九章大模型基于教育云数据训练，对教研场景更友好；其解题/讲题 API 已上线百度千帆与微软 API 市场，打标能力与计费待官方核实。</div>
      </div>

      <div class="grid g2">
        <div class="card card-pad">
          <div class="card-title">模型接入配置</div>
          <div class="field mt16"><label class="label">模型</label><input class="input" value="${Utils.esc(cfg.aiProvider)}" disabled></div>
          <div class="field"><label class="label">计费状态</label><div><span class="tag tag-orange">${Utils.esc(cfg.aiStatus)}</span> <span class="small muted">接入前请核实单价与 SLA</span></div></div>
          <div class="notice notice-warn small"><span class="notice-ico">!</span><div>当前为<b>本地规则模拟</b>打标，不发起真实 API 调用；输出结构与真实模型一致，便于对接。</div></div>
        </div>
        <div class="card card-pad">
          <div class="card-title">打标覆盖</div>
          <div class="card-sub mt8">校内题库 <b style="color:var(--brand);font-size:20px">${st.tagged.toLocaleString()}</b> 道 · 已打标 100%</div>
          <div class="small muted mt6">真题库 ${sp ? (sp.total.toLocaleString() + ' 道 · 已打标 100%') : '加载中…'}${sp ? `（规则未命中 <b style="color:var(--brand)">${sp.textReview.toLocaleString()}</b> 条 · 图片题无可读题干 ${sp.imageOnly.toLocaleString()} 条）` : ''}</div>
          <div class="tag-progress mt16"><i id="bar" style="width:${progress}%"></i></div>
          <div class="small muted mt8" id="progText">${running ? '抽检生成中… ' + progress + '%' : '打标已全量完成，可随时抽检复核'}</div>
          <button class="btn btn-primary mt16" id="runBtn" ${running ? 'disabled' : ''}>抽检 ${BATCH} 道（低置信真题优先）</button>
          <div class="notice notice-ok small mt12"><span class="notice-ico">✓</span><div>校内 ${st.tagged.toLocaleString()} 道 + 真题 ${sp ? sp.total.toLocaleString() : '—'} 道均已标注知识点，无待打标队列；只有规则没把握的进人工复核</div></div>
        </div>
      </div>

      <div class="card mt20">
        <div class="card-head"><div><div class="card-title">抽检结果 · 人工复核</div><div class="card-sub">通过即确认标签；修正会写回题库与真题覆盖表，下次打开仍是你的版本</div></div>
          <span class="small muted" id="runHistory">${s.tagging.runs.length ? `历史 ${s.tagging.runs.length} 次` : ''}</span></div>
        <div style="padding:0 18px" id="tagResults">
          ${results.length ? resultsHtml() : '<div class="empty small"><div class="empty-ico">' + Icons.icon('tagger') + '</div>点击「抽检 ' + BATCH + ' 道」后，结果将在此显示供复核</div>'}
        </div>
      </div>
    `;
    root.querySelector('#runBtn').onclick = () => run(root);
    /* 真题统计要等 splitbank.js 加载完才有：先渲染，好了再补数字 */
    if (!splitReady()) {
      SplitBank.ensure().then(function () { if (App.current === 'tagger') render(root); }).catch(function () {});
    }
  }

  /* 取样：2 道规则没把握的真题（最需要人看）+ 2 道规则已判定的真题（看规则准不准）
     + 4 道校内题（按题号等距抽，避免每次都抽到同一批） */
  function pickSamples() {
    const out = [];
    const seed = Math.floor(Date.now() / 1000) % 99991;
    const push = function (q, src) {
      out.push({
        qid: q.id, stem: q.stem, from: src, source: src === 'split' ? '真题' : '校内',
        knowledgePoints: (q.knowledgePoints || []).slice(), difficulty: q.difficulty,
        confidence: (q.tagMeta && q.tagMeta.conf) || 0.97
      });
    };
    if (splitReady()) {
      SplitBank.reviewList(2).forEach(function (q) { push(q, 'split'); });
      const ok = SplitBank.all().filter(function (q) {
        return q.tagMeta && !q.tagMeta.needReview && q.tagMeta.src === 'rule';
      });
      if (ok.length) {
        for (let k = 0; k < 2; k++) push(ok[(seed * 7 + k * 337) % ok.length], 'split');
      }
    }
    const need = Math.max(0, BATCH - out.length);
    if (need) {
      QBank.sampleIds(need, seed).forEach(function (id) {
        const q = QBank.get(id);
        if (q) push(q, 'gen');
      });
    }
    return out;
  }

  async function run(root) {
    running = true; progress = 0; results = [];
    const btn = root.querySelector('#runBtn'); if (btn) btn.disabled = true;
    const bar = root.querySelector('#bar'), txt = root.querySelector('#progText');
    const batch = pickSamples();
    for (let i = 0; i < batch.length; i++) {
      results.push(batch[i]);
      progress = Math.round((i + 1) / Math.max(1, batch.length) * 100);
      if (bar) bar.style.width = progress + '%';
      if (txt) txt.textContent = `抽检中… ${progress}% · ${batch[i].qid}`;
      await Utils.sleep(160);
    }
    Store.addTaggingRun({at: Date.now(), count: batch.length, provider: '本地规则', mode: '抽检'});
    running = false;
    Utils.toast(`已抽取 ${batch.length} 道，请复核`, 'ok');
    render(root);
  }

  function resultsHtml() {
    return `<table class="table">
      <thead><tr><th style="width:40%">题目</th><th style="width:64px">来源</th><th>知识点</th><th style="width:74px">难度</th><th style="width:70px">置信度</th><th style="width:132px"></th></tr></thead>
      <tbody>${results.map(r => `<tr>
        <td class="q-stem">${Utils.esc(String(r.stem || '').slice(0, 110)) || '<span class="muted">（图片题：原题只有图，无可读题干）</span>'}</td>
        <td>${r.from === 'split' ? '<span class="tag tag-orange">真题</span>' : '<span class="tag tag-blue">校内</span>'}</td>
        <td>${r.knowledgePoints.map(k => `<span class="tag tag-purple">${Utils.esc(k)}</span>`).join(' ') || '<span class="muted">—</span>'}</td>
        <td>${Utils.diffTag(r.difficulty)}</td>
        <td class="muted">${r.confidence}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn btn-sm btn-primary" data-accept="${r.qid}">通过</button> <button class="btn btn-sm btn-ghost" data-edit="${r.qid}">修正</button></td>
      </tr>`).join('')}</tbody>
    </table>`;
  }

  /* 把一条复核结果写回：真题走 Store 覆盖表 + 重跑规范化，校内题直接改题 */
  function commit(r, kps, diff) {
    if (r.from === 'split') {
      Store.setSplitTag(r.qid, kps, diff);
      if (window.SplitBank && SplitBank.retag) SplitBank.retag();
    } else {
      Store.applyTags(r.qid, kps, diff);
      if (QBank.invalidateStats) QBank.invalidateStats();
    }
  }

  document.addEventListener('click', function (e) {
    const acc = e.target.closest('[data-accept]');
    if (acc) {
      const r = results.find(x => x.qid === acc.dataset.accept); if (!r) return;
      commit(r, r.knowledgePoints, r.difficulty);
      results = results.filter(x => x.qid !== r.qid);
      Utils.toast(r.from === 'split' ? '已确认并写入真题覆盖表' : '已通过并写回题库', 'ok');
      const content = document.getElementById('content');
      if (App.current === 'tagger') render(content);
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) {
      const r = results.find(x => x.qid === ed.dataset.edit); if (!r) return;
      Utils.modal(`<div class="modal-h">修正标签 · ${Utils.esc(r.qid)}</div>
        <div class="field"><label class="label">知识点（逗号分隔）</label><input class="input" id="edKp" value="${Utils.esc(r.knowledgePoints.join('，'))}"></div>
        <div class="field"><label class="label">难度</label><select class="select" id="edDiff">${[1, 2, 3, 4, 5].map(d => `<option value="${d}" ${d === r.difficulty ? 'selected' : ''}>${Utils.diffText(d)}</option>`).join('')}</select></div>
        <div class="row mt16"><button class="btn" onclick="Utils.closeModal()">取消</button><button class="btn btn-primary" id="edSave">保存</button></div>`);
      Utils.qs('#edSave').onclick = function () {
        const kps = Utils.qs('#edKp').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
        const d = +Utils.qs('#edDiff').value;
        commit(r, kps, d);
        results = results.filter(x => x.qid !== r.qid);
        Utils.closeModal(); Utils.toast('已修正', 'ok');
        const content = document.getElementById('content');
        if (App.current === 'tagger') render(content);
      };
    }
  });

  Modules.tagger = { render };
})();
