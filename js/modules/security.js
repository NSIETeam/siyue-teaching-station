/* ============ 水印与分发（多通道水印 + 跨设备溯源） ============
   分发三步：
     1) 生成分发包：算出 DIST 编号 + 接收人哈希，把载荷真实写进预览正文（A/B 通道），
        同时 POST /api/exports 入库；服务端不可达就退回本机记录并明确标注「未入库」。
     2) 导出分发包：走 js/export 引擎产出按接收人定制的 PDF（默认），
        水印写进 PDF 每页的不可见文本层（3 Tr）+ 浅灰页脚 + 元数据，三通道同一个载荷。
     3) 校验：导出后回读文件，确认水印层真的在（不是"设置了就算写了"）。
*/
(function () {
  let hid = null;
  let state = { generated: null, server: null };   // {stamp, payload, recipient, at, wm}

  /* export.css 由本页自动挂载：index.html 不动也能生效，页面里另外再挂一次也无害 */
  function ensureStyles() {
    if (document.getElementById('exportCss')) return;
    const l = document.createElement('link');
    l.id = 'exportCss';
    l.rel = 'stylesheet';
    l.href = 'css/export.css?v=6b12bd89';
    document.head.appendChild(l);
  }

  function render(root) {
    ensureStyles();
    const ctx = App.getContext();
    const hs = Store.handouts();
    hid = (ctx.handoutId && Store.handout(ctx.handoutId)) ? ctx.handoutId : (hid && Store.handout(hid) ? hid : (hs[0] && hs[0].id));
    const h = hid ? Store.handout(hid) : null;
    const cfg = Store.settings();
    state.generated = null;

    if (!h) {
      root.innerHTML = `<div class="empty"><div class="empty-ico">${Icons.icon('security')}</div><div class="empty-title">暂无讲义</div><div class="empty-desc">先创建讲义再分发</div><button class="btn btn-primary mt16" id="goB">去组讲义</button></div>`;
      const gb = root.querySelector('#goB'); if (gb) gb.onclick = () => App.navigate('builder');
      return;
    }

    root.innerHTML = `
      <div class="card card-pad dist-status" id="distStatus">
        <div class="row spread wrap" style="align-items:center;gap:10px">
          <div class="small" id="distCounts">服务端记录 <b id="srvCount">—</b> 条 / 本机 <b id="locCount">0</b> 条</div>
          <button class="btn btn-sm" id="syncBtn" hidden>同步</button>
        </div>
        <div class="small muted mt8" id="distStatusNote">分发记录同时写服务端，换设备或清缓存后仍能按编号溯源。</div>
      </div>

      <div class="builder-grid mt16">
        <div class="card card-pad">
          <div class="row spread" style="margin-bottom:14px">
            <div class="card-title">分发设置</div>
            <button class="hint-btn" id="srcBtn" title="方案来源与取舍" aria-label="方案来源与取舍">${Icons.icon('info')}</button>
          </div>
          <div class="form">
            <div class="field"><label class="label">选择讲义</label>
              <select class="select" id="hSel">${hs.map(x => `<option value="${x.id}" ${x.id === hid ? 'selected' : ''}>${Utils.esc(x.title)}</option>`).join('')}</select></div>
            <div class="field"><label class="label">分发对象</label><input class="input" id="recipient" value="王老师" placeholder="教师姓名 / 工号"></div>
            <div class="field"><label class="label">水印文案（可见层）</label><input class="input" id="wmText" value="${Utils.esc(cfg.watermarkDefault.text)}"></div>
          </div>

          <div class="label" style="margin:16px 0 8px">嵌入通道</div>
          <label class="ckrow"><input type="checkbox" id="ckA" checked><span class="ck-t">零宽隐写层</span><span class="ck-s">变体选择符 · 4bit/字符</span></label>
          <label class="ckrow"><input type="checkbox" id="ckB" checked><span class="ck-t">数字指纹层</span><span class="ck-s">全角数字 · 6bit</span></label>
          <label class="ckrow"><input type="checkbox" id="ckC" checked><span class="ck-t">可见低对比度层</span><span class="ck-s">威慑 / 拍照溯源</span></label>

          <div class="mt16 dist-tools" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">
            <button class="btn btn-primary" id="genBtn">生成分发包</button>
            <button class="btn" id="extractBtn">提取水印</button>
            <button class="btn" id="testBtn">算法自检</button>
          </div>
          <div class="notice notice-info small mt12"><div>生成后正文会真实写入不可见码点，点「提取水印」是从当前页面的实际文本里解码出来的。</div></div>
        </div>

        <div>
          <div class="card">
            <div class="card-head"><div><div class="card-title">效果预览</div></div></div>
            <div class="card-pad">
              <div class="wm-preview" id="wmPreview">
                <div class="wm-layer" id="wmLayer"></div>
                <div class="wm-content" id="wmContent"></div>
              </div>
            </div>
          </div>
          <div id="distResult" class="mt16"></div>
        </div>
      </div>
    `;

    /* 预览正文 */
    const content = root.querySelector('#wmContent');
    content.innerHTML = `
      <div class="center" style="font-size:16px;font-weight:700;border-bottom:2px solid #1e293b;padding-bottom:10px">${Utils.esc(h.title)}</div>
      <div class="center small muted mt8">${Utils.esc(h.grade)} · 数学 · 教师用讲义</div>
      ${h.lectures.slice(0, 2).map(L => `<div class="mt16"><div class="strong">${Utils.esc(L.title)}</div>
        ${L.blocks.flatMap(b => b.qids).slice(0, 2).map((qid, i) => { const q = Store.question(qid); return q ? `<div class="small mt8">${i + 1}. ${Utils.esc(q.stem)}</div>` : ''; }).join('')}</div>`).join('')}
      <div class="small muted mt16 center">… 共 ${h.lectures.length} 讲</div>`;

    root.querySelector('#hSel').addEventListener('change', e => { hid = e.target.value; App.setContext({ handoutId: hid }); render(root); });

    const wmL = root.querySelector('#wmLayer');
    function updateLayer() {
      const text = root.querySelector('#wmText').value || '教研内部资料';
      const recipient = root.querySelector('#recipient').value || '未知';
      const on = root.querySelector('#ckC').checked;
      const color = on ? 'rgba(42,27,14,.06)' : 'transparent';
      let marks = '';
      for (let y = 30; y < 360; y += 84) for (let x = 10; x < 560; x += 170) {
        marks += `<div class="wm-mark" style="left:${x}px;top:${y}px;color:${color}">${Utils.esc(text)} · ${Utils.esc(recipient)}</div>`;
      }
      wmL.innerHTML = marks;
    }
    ['#wmText', '#recipient', '#ckC'].forEach(s => { root.querySelector(s).addEventListener('input', updateLayer); root.querySelector(s).addEventListener('change', updateLayer); });
    updateLayer();

    root.querySelector('#srcBtn').onclick = showSources;
    root.querySelector('#genBtn').onclick = function () { generate(root, h); };
    root.querySelector('#extractBtn').onclick = function () { extract(root, h); };
    root.querySelector('#testBtn').onclick = function () { selfTest(); };
    refreshCounts(root);
  }

  /* ---------- 服务端 / 本机记录计数与同步 ---------- */
  function localRecords() {
    return Store.settings().distRecords || [];
  }

  /** 一条记录的分发编号。服务端只存 kind/payload 这类固定字段（多余字段会被丢掉），
   *  所以编号优先取 stamp，取不到就从 payload 前缀里读 —— payload 本来就以 stamp 开头。 */
  function recStamp(rec) {
    if (!rec) return '';
    const s = String(rec.stamp || '').trim();
    if (s) return s;
    return String(rec.payload || '').split('|')[0].trim();
  }
  /** 同一份分发在服务端会有两条（生成一条、导出 PDF 一条），按编号去重后才是「几份」。 */
  function uniqueStamps(list) {
    const set = new Set();
    list.forEach(r => { const s = recStamp(r); if (s) set.add(s); });
    return set;
  }

  async function refreshCounts(root) {
    const locEl = root.querySelector('#locCount');
    const srvEl = root.querySelector('#srvCount');
    const btn = root.querySelector('#syncBtn');
    const note = root.querySelector('#distStatusNote');
    if (!locEl || !srvEl) return;
    const local = localRecords().length;
    locEl.textContent = String(local);
    let items = null;
    if (window.HandoutExport && HandoutExport.serverRecords) items = await HandoutExport.serverRecords();
    state.server = items;
    if (!items) {
      srvEl.textContent = '—';
      note.textContent = '服务端暂时不可达（离线或未部署 /api），新记录只写在本机。';
      if (btn) btn.hidden = true;
      return;
    }
    const srv = uniqueStamps(items.filter(x => String(x.kind || '') === 'dist')).size;
    srvEl.textContent = String(srv);
    const same = srv === local;
    if (btn) btn.hidden = same;
    note.textContent = same
      ? `两处一致，共 ${local} 份分发记录，可跨设备按编号检索。`
      : `两处不一致（服务端 ${srv} / 本机 ${local}），点「同步」把本机缺的记录补传到服务端。`;
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = '1';
      btn.onclick = () => syncRecords(root, btn);
    }
  }

  async function syncRecords(root, btn) {
    if (!window.HandoutExport) { Utils.toast('导出组件未加载，无法同步', 'err'); return; }
    const recs = localRecords();
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = '同步中…';
    try {
      const items = await HandoutExport.serverRecords();
      if (!items) throw new Error('服务端不可达');
      const seen = uniqueStamps(items);
      const miss = recs.filter(r => !seen.has(recStamp(r)));
      let ok = 0, failed = 0, lastErr = '';
      for (const r of miss) {
        const res = await HandoutExport.sendRecord({
          handoutId: r.handoutId, title: r.title, kind: 'dist', format: 'pdf',
          payload: r.payload, stamp: recStamp(r), recipient: r.recipient,
          recipientHash: r.hash, questions: r.questions, modules: r.modules,
          paper: r.paper || 'A4',
        });
        if (res.ok) ok++; else { failed++; lastErr = res.error || ''; }
      }
      await refreshCounts(root);
      if (failed) Utils.toast(`已补传 ${ok} 条，${failed} 条失败：${lastErr}`, 'err');
      else Utils.toast(miss.length ? `已补传 ${ok} 条，服务端与本机一致` : '两处记录本来就一致', 'ok');
    } catch (err) {
      Utils.toast('同步失败：' + (err.message || err), 'err');
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  }

  /* 方案来源与取舍：收进标题旁的感叹号里，不占版面 */
  function showSources() {
    Utils.modal(`<div class="modal-h">方案来源与取舍</div>
      <div class="card-sub" style="margin-bottom:12px">调研的开源实现，以及本原型为什么这么选</div>
      <table class="table">
        <thead><tr><th style="width:180px">开源方案</th><th>原理</th><th style="width:130px">本原型</th></tr></thead>
        <tbody>
          <tr><td class="strong">text_blind_watermark<br><span class="small muted">guofei9987 · MIT</span></td>
              <td class="small">零宽字符（U+2060 / U+FEFF）表示 0/1，整块插入正文；提取时扫描零宽字符还原比特。</td>
              <td class="small">沿用思路，换载体（见下）</td></tr>
          <tr><td class="strong">变体选择符隐写<br><span class="small muted">U+FE00–FE0F</span></td>
              <td class="small">每个码点携带 4 bit，规范要求渲染器忽略孤立选择符，不参与断行、连写、emoji 合成，比 BOM / WJ 干净。</td>
              <td class="small"><span class="tag tag-green">已实现</span> A 通道</td></tr>
          <tr><td class="strong">blind_watermark<br><span class="small muted">guofei9987 · 14.8k star</span></td>
              <td class="small">DWT-DCT-SVD 频域盲水印，抗裁剪 / 旋转 / JPEG，用于图片被截图外传后的溯源。</td>
              <td class="small"><span class="tag tag-blue">建议后续</span> 截图层</td></tr>
          <tr style="border-bottom:none"><td class="strong">PDF invisible text（Tr 3）<br><span class="small muted">pdf-lib 内容流操作符</span></td>
              <td class="small">文本渲染模式 3，文字进入内容流但不绘制；复制、检索、抽取都能取到，是 PDF 溯源的标准做法。</td>
              <td class="small"><span class="tag tag-green">已实现</span> PDF 每页</td></tr>
        </tbody>
      </table>
      <div class="card-sub" style="margin-top:12px;line-height:1.85">
        A 通道怕"清洗不可见字符"，B 通道怕"NFKC 归一化"，两者失效条件不重叠；PDF 导出再把同一载荷写进 Tr 3 不可见文本层和浅灰页脚，那条通道怕"整页转成图片"。多通道并行，才能在一次外泄里至少留下一个可判定证据。
      </div>
      <div class="row mt20" style="justify-content:flex-end"><button class="btn btn-primary" onclick="Utils.closeModal()">关闭</button></div>`);
  }

  /* 把载荷分散写进正文每个文本节点（真实嵌入，不是假效果） */
  function collectNodes(container) {
    const nodes = [];
    const w = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    while (w.nextNode()) { if (w.currentNode.nodeValue.trim()) nodes.push(w.currentNode); }
    return nodes;
  }

  function embedIntoNodes(container, payload) {
    const nodes = collectNodes(container);
    if (!nodes.length) return 0;
    const carrier = WM.carriers(payload);
    const total = nodes.reduce((a, n) => a + n.nodeValue.length, 0);
    let k = 0;
    nodes.forEach((n, i) => {
      const share = (i === nodes.length - 1) ? carrier.length - k : Math.round(carrier.length * n.nodeValue.length / total);
      n.nodeValue = n.nodeValue + carrier.slice(k, k + share);
      k += share;
    });
    return WM.carrierCount(carrier);
  }

  /* B 通道：只把已有数字改写成全角，不插入任何字符 */
  function fpBitsOf(payload) {
    const c = WM.crc16(new TextEncoder().encode(payload));
    return Array.from({ length: 6 }, (_, i) => (c >> i) & 1);
  }
  function embedFingerprintNodes(container, payload) {
    const bits = fpBitsOf(payload);
    let k = 0, marked = 0;
    collectNodes(container).forEach(n => {
      let changed = false;
      const out = Array.from(n.nodeValue).map(ch => {
        if (!(ch >= '0' && ch <= '9') || k >= bits.length) return ch;
        const b = bits[k]; k++;
        if (!b) return ch;
        marked++; changed = true;
        return String.fromCharCode(ch.charCodeAt(0) + 0xFEE0);
      });
      if (changed) n.nodeValue = out.join('');
    });
    return marked;
  }

  function stripNodes(container) {
    const w = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    const list = [];
    while (w.nextNode()) list.push(w.currentNode);
    list.forEach(n => { n.nodeValue = WM.strip(n.nodeValue); });
  }

  function countQuestions(h) {
    if (window.Store && Store.handoutCount) return Store.handoutCount(h);
    return (h.lectures || []).reduce((n, l) => n + (l.blocks || []).reduce((m, b) => m + (b.qids || []).length, 0), 0);
  }
  function countModules(h) {
    return (h.lectures || []).reduce((n, l) => n + (l.blocks || []).filter(b => !Store.blockCount || Store.blockCount(b) > 0).length, 0);
  }

  async function generate(root, h) {
    const recipient = root.querySelector('#recipient').value.trim();
    if (!recipient) { Utils.toast('请填写分发对象', 'err'); return; }
    const genBtn = root.querySelector('#genBtn');
    if (!window.HandoutExport || !HandoutExport.watermark) { Utils.toast('导出组件未加载，请刷新页面', 'err'); return; }

    const content = root.querySelector('#wmContent');
    const useA = root.querySelector('#ckA').checked;
    const useB = root.querySelector('#ckB').checked;

    if (genBtn.disabled) return;
    const label = genBtn.textContent;
    genBtn.disabled = true; genBtn.textContent = '生成中…';
    try {
      // 编号与载荷统一由 bridge 生成：导出时传同一份 stamp/payload，三端才对得上
      const stamp = HandoutExport.nextStamp();
      const wm = await HandoutExport.watermark(h, 'dist', { recipient: recipient, stamp: stamp });

      /* 每次生成前先剥离旧载体，避免重复叠加 */
      stripNodes(content);

      const cap = WM.capacity(content.textContent);
      if (useA && cap < new Blob([wm.payload]).size) throw new Error('正文太短，零宽层容量不足');

      const carrierCount = useA ? embedIntoNodes(content, wm.payload) : 0;
      const fpMarked = useB ? embedFingerprintNodes(content, wm.payload) : 0;

      state.generated = {
        stamp, payload: wm.payload, recipient, at: Date.now(), wm,
        channels: { A: carrierCount, B: fpMarked, C: root.querySelector('#ckC').checked },
      };

      const rec = {
        stamp, handoutId: h.id, title: h.title, recipient, payload: wm.payload,
        hash: wm.hash, at: Date.now(),
        questions: countQuestions(h), modules: countModules(h),
        paper: (HandoutExport.settings(h.id).paper || 'A4'),
      };
      const dist = localRecords();
      dist.unshift(rec);
      Store.updateSettings({ distRecords: dist });

      // 入库：失败不影响「已生成」，但界面上必须说清楚是「未入库（离线）」
      const saved = await HandoutExport.sendRecord({
        handoutId: rec.handoutId, title: rec.title, kind: 'dist', format: 'pdf',
        payload: rec.payload, stamp: rec.stamp, recipient: rec.recipient,
        recipientHash: rec.hash, questions: rec.questions, modules: rec.modules, paper: rec.paper,
      });
      state.generated.server = saved;

      drawResult(root, h, { carrierCount, fpMarked, saved });
      Utils.toast(saved.ok ? '分发包已生成，已入库' : '分发包已生成（未入库，仅存本机）', saved.ok ? 'ok' : 'err');
      refreshCounts(root);
    } catch (err) {
      Utils.toast('生成失败：' + (err.message || err), 'err');
      try { console.error('[dist:generate]', err && err.stack || err); } catch (e) {}
    } finally {
      genBtn.disabled = false; genBtn.textContent = label;
    }
  }

  /** 生成结果卡片：编号 / 接收人 / 入库状态 / 页数 / 水印层校验 / 两个下载入口 */
  function drawResult(root, h, info) {
    const g = state.generated;
    const saved = info.saved || g.server || { ok: false, error: 'unknown' };
    const box = root.querySelector('#distResult');
    box.innerHTML = `
      <div class="card card-pad dist-result">
        <div class="card-title" style="margin-bottom:10px">分发包已生成</div>
        <table class="table"><tbody>
          <tr><td class="small muted" style="width:96px">分发编号</td><td class="strong mono">${Utils.esc(g.stamp)}</td></tr>
          <tr><td class="small muted">接收人</td><td class="small">${Utils.esc(g.recipient)} <span class="muted mono">u${Utils.esc(g.wm.hash)}</span></td></tr>
          <tr><td class="small muted">载荷</td><td class="small mono">${Utils.esc(g.payload)}</td></tr>
          <tr><td class="small muted">零宽层</td><td class="small">${info.carrierCount ? `已写入 ${info.carrierCount} 个变体选择符` : '未启用'}</td></tr>
          <tr><td class="small muted">指纹层</td><td class="small">${info.fpMarked != null ? (info.fpMarked ? `已改写 ${info.fpMarked} 个数字为全角` : '未启用') : '—'}</td></tr>
          <tr><td class="small muted">服务端记录</td><td class="small" id="srvRow">${saved.ok
            ? '<span class="tag tag-green">已入库</span> 可跨设备溯源'
            : `<span class="tag tag-orange">未入库</span> ${Utils.esc(srvMsg(saved.error))}`}</td></tr>
          <tr id="pagesRow" hidden><td class="small muted">页数</td><td class="small" id="pagesVal">—</td></tr>
          <tr id="wmRow" hidden><td class="small muted">水印层校验</td><td class="small" id="wmVal">—</td></tr>
        </tbody></table>
        <div class="notice notice-info small mt12" id="exportNotice" hidden></div>
        <div class="dist-actions">
          <button class="btn btn-primary" id="pdfBtn">导出分发包（PDF）</button>
          <button class="btn" id="htmlBtn" title="网页版仅供内部预览，不具备 PDF 的不可见水印层">HTML（网页版，仅内部预览）</button>
          <button class="btn" id="atkBtn">模拟清洗攻击</button>
        </div>
      </div>`;

    root.querySelector('#pdfBtn').onclick = function () { exportDistPdf(root, h); };
    root.querySelector('#htmlBtn').onclick = function () { exportDistHtml(root, h); };
    root.querySelector('#atkBtn').onclick = function () { simulateAttack(root, h); };
  }

  /* 401 不是「离线」：没登录时服务端不收匿名记录，别让老师以为网络坏了 */
  function srvMsg(err) {
    const e = String(err || '');
    if (/401/.test(e)) return '未登录，记录只在本机';
    if (/403/.test(e)) return '无权限，记录只在本机';
    return e ? '记录只在本机（' + e + '）' : '记录只在本机';
  }

  function notice(root, text, kind) {
    const el = root.querySelector('#exportNotice');
    if (!el) return;
    el.hidden = false;
    el.className = 'notice small mt12 ' + (kind === 'err' ? 'notice-warn' : 'notice-info');
    el.innerHTML = text;
  }

  /** 导出分发包（PDF，默认路径）：页数、水印层校验都来自真实回读结果 */
  async function exportDistPdf(root, h) {
    const g = state.generated;
    if (!g) { Utils.toast('先生成分发包', 'err'); return; }
    const btn = root.querySelector('#pdfBtn');
    if (!btn || btn.disabled) return;
    if (!window.HandoutExport || !HandoutExport.pdf) {
      notice(root, '导出引擎不可用（js/export 未加载）。可先用下面的 <b>HTML（网页版，仅内部预览）</b>，或刷新页面重试。', 'err');
      Utils.toast('导出引擎不可用：js/export/bridge.js 未加载', 'err');
      return;
    }
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = '导出中…';
    try {
      // dist:true → 服务端记 kind:'dist'；stamp/payload 复用生成时的，三处编号一致
      const stats = await HandoutExport.pdf(h.id, {
        recipient: g.recipient, stamp: g.stamp, payload: g.payload, dist: true, button: btn,
      });
      btn.disabled = false; btn.textContent = label;

      const pagesRow = root.querySelector('#pagesRow');
      const pagesVal = root.querySelector('#pagesVal');
      if (pagesRow) { pagesRow.hidden = false; pagesVal.textContent = (stats.pages || '—') + ' 页 · ' + Utils.esc(stats.filename || ''); }

      const v = stats.verify || {};
      const okAll = !!v.ok;
      const detail = okAll
        ? `通过：${v.pages} 页均有 3 Tr 不可见层、浅灰可见层与元数据一致`
        : `未通过（页数 ${v.pages || 0}，3 Tr ${v.tr3 || 0} 处，灰度层 ${v.gray || 0} 页，元数据 ${v.subjectOk ? '一致' : '不一致'}${v.error ? '，' + v.error : ''}）`;
      const wmRow = root.querySelector('#wmRow');
      if (wmRow) {
        wmRow.hidden = false;
        root.querySelector('#wmVal').innerHTML = `<span class="tag ${okAll ? 'tag-green' : 'tag-orange'}">${okAll ? '已写入' : '需复查'}</span> ${Utils.esc(detail)}`;
      }

      const rec = stats.record || {};
      const srvRow = root.querySelector('#srvRow');
      if (srvRow && rec.ok) srvRow.innerHTML = '<span class="tag tag-green">已入库</span> 可跨设备溯源';
      else if (srvRow) srvRow.innerHTML = `<span class="tag tag-orange">未入库</span> ${Utils.esc(srvMsg(rec.error))}`;

      notice(root, `已导出 <b>${Utils.esc(stats.filename || '')}</b>，${stats.pages || 0} 页，${stats.questions} 题。水印：页脚可见行「思跃教研 · ${Utils.esc(g.stamp)} · 仅限 ${Utils.esc(g.recipient)} 使用」+ 每页不可见文本层。`, 'ok');
      Utils.toast(`已导出 PDF · ${stats.pages || 0} 页 · 水印${okAll ? '校验通过' : '待复查'}`, okAll ? 'ok' : 'err');
      refreshCounts(root);
    } catch (err) {
      btn.disabled = false; btn.textContent = label;
      // 真实原因原样给出，不吞异常；HTML 备选同时亮出来
      notice(root, `PDF 导出失败：<b>${Utils.esc(err.message || String(err))}</b><br>可以先下载 <b>HTML（网页版，仅内部预览）</b>应急；控制台里有完整堆栈。`, 'err');
      Utils.toast('导出失败：' + (err.message || err), 'err');
    }
  }

  /** HTML 备选：明确是「网页版、仅内部预览」，不是分发包 */
  function exportDistHtml(root, h) {
    const g = state.generated;
    if (!g) { Utils.toast('先生成分发包', 'err'); return; }
    const html = `<!doctype html><meta charset="utf-8"><title>${Utils.esc(h.title)}</title>`
      + `<div style="max-width:720px;margin:24px auto;font:12px/1.6 -apple-system,'PingFang SC',sans-serif;color:#8a8f98">`
      + `网页版 · 仅供内部预览 · ${Utils.esc(g.stamp)} · 仅限 ${Utils.esc(g.recipient)} 使用（不含 PDF 不可见水印层）</div>`
      + `<div style="font:16px/1.9 -apple-system,'PingFang SC',sans-serif;max-width:720px;margin:16px auto 40px">${root.querySelector('#wmContent').innerHTML}</div>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const base = String(h.title || '讲义').replace(/[\\/:*?"<>|\s]+/g, '_');
    a.download = `${base}-${String(g.recipient || '').replace(/[\\/:*?"<>|\s]+/g, '_')}.html`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    Utils.toast('已下载网页版（仅内部预览，不是分发包）', 'ok');
  }

  function simulateAttack(root, h) {
    const content = root.querySelector('#wmContent');
    stripNodes(content);
    root.querySelector('#distResult').innerHTML = `
      <div class="card card-pad">
        <div class="card-title" style="margin-bottom:10px">模拟清洗攻击</div>
        <div class="small muted" style="line-height:1.9">已删除全部零宽码点（模拟编辑器净化 / 网关过滤）。<br>
        零宽层提取：<b>失败</b>（预期，这是 A 通道统一的失效条件）<br>
        数字指纹：点「提取水印」看是否仍能判定副本<br>
        PDF 文件里的 3 Tr 文本层与页脚可见层不受此攻击影响（它们不走零宽字符）。</div>
        <div class="row mt16"><button class="btn" id="ex2">提取水印</button></div>
      </div>`;
    root.querySelector('#ex2').onclick = () => extract(root, h);
  }

  function extract(root, h) {
    const content = root.querySelector('#wmContent');
    const text = content.textContent;
    const a = WM.extract(text);
    const recs = Store.settings().distRecords || [];
    const rec = state.generated ? recs.find(r => r.stamp === state.generated.stamp) : recs[0];
    const b = rec ? WM.readFingerprint(text, rec.payload) : { ok: false, reason: 'no-record' };

    const aRow = a.ok
      ? `<tr><td class="small muted" style="width:96px">零宽层</td><td class="small"><span class="tag tag-green">命中</span> 解出载荷 <span class="mono">${Utils.esc(a.payload)}</span>，CRC16 校验通过（${a.carriers} 个码点）</td></tr>`
      : `<tr><td class="small muted">零宽层</td><td class="small"><span class="tag tag-orange">未命中</span> ${a.reason === 'crc' ? 'CRC 校验失败，内容被改动' : a.reason === 'truncated' ? '载荷被截断' : '正文中不存在水印码点'}</td></tr>`;
    const bRow = !b.ok
      ? `<tr><td class="small muted">指纹层</td><td class="small"><span class="tag">不可判定</span> 数字数量不足或无分发记录</td></tr>`
      : `<tr><td class="small muted">指纹层</td><td class="small">${b.match ? '<span class="tag tag-green">指纹匹配</span> 可判定为已分发副本' : '<span class="tag tag-red">指纹不符</span> 可能被拼接或非本副本'}（读到 ${b.width} 个数字，取前 ${b.bits.length} 位）</td></tr>`;

    const subject = a.ok ? a.payload : rec ? rec.payload : '—';
    Utils.modal(`<div class="modal-h">水印提取结果</div>
      <table class="table"><tbody>
        ${aRow}${bRow}
        <tr><td class="small muted">载荷明文</td><td class="small mono">${Utils.esc(subject)}</td></tr>
        <tr style="border-bottom:none"><td class="small muted">结论</td><td class="small">${a.ok ? '副本来源可确定为该分发记录' : '零宽层已失效，' + (b.match ? '但指纹仍指向该分发记录' : '指纹无法匹配')}</td></tr>
      </tbody></table>
      <div class="card-sub mt12">本机共 ${recs.length} 条分发记录；服务端记录数见页面顶部。导出的 PDF 里同一份载荷还写在每页不可见文本层，可被复制/检索。</div>
      <table class="table mt12"><thead><tr><th>编号</th><th>讲义</th><th>对象</th><th>时间</th></tr></thead><tbody>
        ${recs.slice(0, 6).map(r => `<tr><td class="small mono">${r.stamp}</td><td class="small">${Utils.esc(r.title)}</td><td class="small">${Utils.esc(r.recipient)}</td><td class="small muted">${Utils.fmtDate(r.at)}</td></tr>`).join('') || '<tr><td colspan="4" class="center muted">暂无记录</td></tr>'}
      </tbody></table>
      <div class="row mt20" style="justify-content:flex-end"><button class="btn btn-primary" onclick="Utils.closeModal()">关闭</button></div>`);
  }

  function selfTest() {
    const r = WM.selfTest();
    const rows = [
      ['嵌入 → 提取', r.ok ? '<span class="tag tag-green">往返一致</span>' : '<span class="tag tag-red">失败</span>', `原文字符 ${r.plainLen}，新增 ${r.carriers} 个变体选择符`],
      ['载荷还原', r.extract.ok ? `<span class="mono small">${Utils.esc(r.extract.payload)}</span>` : '—', '魔数 + 版本 + 长度 + CRC16 全通过'],
      ['数字指纹', r.fpRead.ok && r.fpRead.match ? '<span class="tag tag-green">匹配</span>' : '<span class="tag tag-red">不匹配</span>', `改写 ${r.fpMarked} 个数字为全角`],
      ['模拟清洗零宽码点', r.stripExtract.ok ? '<span class="tag tag-red">仍可提取（异常）</span>' : '<span class="tag tag-blue">零宽层失效</span>', '符合预期：A 通道统一的失效条件'],
      ['清洗后读指纹', r.stripFpRead.ok && r.stripFpRead.match ? '<span class="tag tag-green">仍匹配</span>' : '<span class="tag tag-orange">不可判定</span>', '两条通道失效条件不重叠，清洗后仍能判定副本']
    ];
    Utils.modal(`<div class="modal-h">算法自检</div>
      <div class="card-sub" style="margin-bottom:12px">对固定样例做一次完整的嵌入 / 提取 / 攻击测试</div>
      <table class="table"><tbody>
        ${rows.map((x, i) => `<tr${i === rows.length - 1 ? ' style="border-bottom:none"' : ''}><td class="small" style="width:130px">${x[0]}</td><td class="small" style="width:120px">${x[1]}</td><td class="small muted">${x[2]}</td></tr>`).join('')}
      </tbody></table>
      <div class="row mt20" style="justify-content:flex-end"><button class="btn btn-primary" onclick="Utils.closeModal()">关闭</button></div>`);
  }

  Modules.security = { render };
})();
