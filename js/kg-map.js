/* ============ 知识图谱（题库页内嵌版） ============
   初高中两大块：上面一条是初中（29 章），下面一条是高中（18 章）。
   节点按「章」排成一行行——一行排不下就换行，行内按文字宽度等距摆，
   所以名字再长也不会互相压住（这点照诊断页那张图的做法：分层 + 定距，不靠力导向）。

   交互：点一章 → 那一条就地换成它的 3–8 个知识模块；点模块 → 题库表按模块筛好。
   点章只展开不筛题，点模块才把下面的表滚进视野，免得看一半跳走。
*/
window.KGMap = (function () {
  const W = 1080;               /* viewBox 宽：实际宽度随卡片拉伸，比例不变 */
  const PAD = 20;               /* 左右留白 */
  const NODE_GAP = 12;          /* 行内节点间距 */
  const ROW_GAP = 12;           /* 行距 */
  const CH_H = 30, MOD_H = 26;  /* 章 / 模块的方块高度 */
  const HEAD_H = 30;            /* 每条学段的标题行高度 */
  const BAND_GAP = 14;          /* 两条学段之间的间距 */

  let box = null, onPick = null;
  let drill = null;             /* 正在展开的章 id；null = 只看章 */
  let sel = { chapter: '', module: '' };
  let cache = {};               /* 布局结果按 key 缓存，切来切去不会跳 */

  /* ---------------- 数据 ---------------- */
  function stageOf(ch) { return ch.stage === '高中' ? '高中' : '初中'; }

  function chapterNode(ch) {
    return {
      kind: 'ch', key: ch.id, id: ch.id, label: ch.name, stage: stageOf(ch),
      sub: (ch.grade || '') + ' · 第' + ch.no + '章',
      count: QBank.countChapter(ch.id), h: CH_H
    };
  }
  function moduleNode(m, chId, stage) {
    return {
      kind: 'mod', key: m.id, id: m.id, chapter: chId, label: m.name, stage: stage,
      sub: '', count: QBank.countModule(m.id), h: MOD_H
    };
  }

  /* ---------------- 度量 ---------------- */
  function estimateWidth(text, size) {
    let w = 0;
    for (const c of String(text)) w += /[\u4e00-\u9fa5]/.test(c) ? size : size * 0.55;
    return w;
  }
  function measure(n) {
    const fs = n.kind === 'ch' ? 12 : 11.5;
    n.fs = fs;
    n.w = Math.max(52, Math.round(estimateWidth(n.label, fs) + 22));
    return n;
  }

  /* ---------------- 布局：按行排，行满换行 ----------------
     不截断名字、不叠块：宽度是真算出来的，一行放不下就换下一行。 */
  function flowRows(nodes, avail) {
    const rows = [];
    let cur = [], used = 0;
    nodes.forEach(function (n) {
      const add = cur.length ? NODE_GAP + n.w : n.w;
      if (cur.length && used + add > avail) { rows.push(cur); cur = [n]; used = n.w; return; }
      cur.push(n); used += add;
    });
    if (cur.length) rows.push(cur);
    return rows;
  }

  function placeBand(nodes, top) {
    const avail = W - PAD * 2;
    const rows = flowRows(nodes, avail);
    let y = top + HEAD_H;
    rows.forEach(function (row) {
      const total = row.reduce(function (a, n) { return a + n.w; }, 0) + NODE_GAP * (row.length - 1);
      let x = (W - total) / 2;
      row.forEach(function (n) {
        n.x = Math.round(x + n.w / 2);
        n.y = Math.round(y + n.h / 2);
        x += n.w + NODE_GAP;
      });
      y += row[0].h + ROW_GAP;
    });
    return { top: top, bottom: y - ROW_GAP + 8, height: (y - top) + 4 };
  }

  /* ---------------- 构图 ---------------- */
  function build() {
    const key = drill || 'root';
    if (cache[key]) return cache[key];

    const byStage = { 初中: [], 高中: [] };
    const drillStage = drill ? stageOf(Curriculum.chapter(drill) || {}) : '';

    KG.chapters.forEach(function (ch) {
      const stage = stageOf(ch);
      if (drillStage && stage === drillStage) {
        if (ch.id !== drill) return;                 /* 只留这一章的模块，别的章先隐去 */
        Curriculum.modulesOf(ch.id).forEach(function (m) {
          byStage[stage].push(moduleNode(m, ch.id, stage));
        });
      } else {
        byStage[stage].push(chapterNode(ch));
      }
    });

    const edges = [];
    if (!drill) {
      /* 跨章的承接关系：章与章之间的语义，模块级不画（模块自己已经挤满了） */
      const byId = {};
      byStage.初中.concat(byStage.高中).forEach(function (n) { byId[n.id] = n; });
      const seen = {};
      (KG.edges || []).forEach(function (e) {
        const from = KG.nodes.find(function (n) { return n.name === e[0]; });
        const to = KG.nodes.find(function (n) { return n.name === e[1]; });
        if (!from || !to || from.ch === to.ch) return;
        if (!byId[from.ch] || !byId[to.ch]) return;
        const k = from.ch + '>' + to.ch;
        if (seen[k]) return;
        seen[k] = 1;
        edges.push({ a: byId[from.ch], b: byId[to.ch], type: e[2] });
      });
    }

    ['初中', '高中'].forEach(function (stage) {
      byStage[stage].forEach(measure);
    });

    /* 两条学段上下排：高度按实际行数算出来，卡片自己长高，不硬压成一张小图 */
    let top = PAD;
    const bands = {};
    ['初中', '高中'].forEach(function (stage) {
      const area = placeBand(byStage[stage], top);
      area.stage = stage;
      area.nodes = byStage[stage];
      bands[stage] = area;
      top = area.bottom + BAND_GAP;
    });
    const H = Math.round(top + PAD - BAND_GAP);

    const built = { bands: bands, edges: edges, height: H, drillStage: drillStage };
    cache[key] = built;
    return built;
  }

  /* ---------------- 渲染 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n) { return Number(n || 0).toLocaleString(); }

  function render() {
    if (!box) return;
    const g = build();

    /* 选中时把与之相连的线一起提亮：这是诊断页那张图的读法，一眼能看出承接去向 */
    const activeId = sel.module || sel.chapter || '';
    const linked = {};
    if (activeId) {
      g.edges.forEach(function (e) {
        if (e.a.id === activeId) linked[e.b.id] = 1;
        if (e.b.id === activeId) linked[e.a.id] = 1;
      });
    }

    const edgeSvg = g.edges.map(function (e) {
      const a = e.a, b = e.b;
      const hot = activeId && (a.id === activeId || b.id === activeId);
      const dy = b.y - a.y, dx = b.x - a.x;
      const c1 = 'M' + a.x + ',' + a.y + ' C' + a.x + ',' + (a.y + dy * 0.45) + ' ' + b.x + ',' + (b.y - dy * 0.45) + ' ' + b.x + ',' + b.y;
      const cls = 'kgm-edge' + (e.type === 'rel' ? ' rel' : '') + (hot ? ' hot' : (activeId ? ' fade' : ''));
      return '<path class="' + cls + '" d="' + c1 + '" marker-end="url(#kgArrow' + (e.type === 'rel' ? 'Rel' : '') + ')"></path>';
    }).join('');

    function bandSvg(band) {
      const done = g.drillStage === band.stage;
      const dim = !!g.drillStage && !done;
      const ch = done ? Curriculum.chapter(drill) : null;
      const subText = done
        ? (ch ? ch.grade + ' 第' + ch.no + '章 ' + ch.name + ' · ' : '') + band.nodes.length + ' 个知识模块 · 点一个看题'
        : band.nodes.length + ' 章 · 点一章展开模块';
      const head = '<text class="kgm-stage" x="' + PAD + '" y="' + (band.top + 16) + '">' + band.stage + '</text>' +
        '<text class="kgm-stage-sub" x="' + (PAD + 30) + '" y="' + (band.top + 16) + '">' + esc(subText) + '</text>';

      const body = band.nodes.map(function (n) {
        const isSel = sel.module ? sel.module === n.id : (n.kind === 'ch' ? sel.chapter === n.id : false);
        const nb = activeId && linked[n.id] ? ' nb' : '';
        const cls = 'kgm-node' + (isSel ? ' sel' : '') + (n.kind === 'mod' ? ' mod' : '') + (dim ? ' off' : '') + nb;
        return '<g class="' + cls + '" data-k="' + n.key + '" data-kind="' + n.kind + '" transform="translate(' + n.x + ',' + n.y + ')">' +
          '<title>' + esc(n.label + (n.sub ? '（' + n.sub + '）' : '') + ' · ' + fmt(n.count) + ' 题') + '</title>' +
          '<rect x="' + (-n.w / 2) + '" y="' + (-n.h / 2) + '" width="' + n.w + '" height="' + n.h + '" rx="6"></rect>' +
          '<text class="kgm-lbl" font-size="' + n.fs + '" y="' + (n.fs * 0.36) + '">' + esc(n.label) + '</text>' +
          '</g>';
      }).join('');

      return head + '<g' + (dim ? ' class="kgm-band dim"' : '') + '>' + body + '</g>';
    }

    const zones = ['初中', '高中'].map(function (stage) {
      const b = g.bands[stage];
      const dim = !!g.drillStage && g.drillStage !== stage;
      return '<rect class="kgm-zone' + (dim ? ' dim' : '') + '" x="' + (PAD - 8) + '" y="' + (b.top - 6) + '" width="' +
        (W - (PAD - 8) * 2) + '" height="' + (b.bottom - b.top + 10) + '" rx="10"></rect>';
    }).join('');

    box.innerHTML =
      '<svg class="kgm-svg" viewBox="0 0 ' + W + ' ' + g.height + '" preserveAspectRatio="xMidYMin meet" style="max-height:none">' +
      '<defs>' +
      '<marker id="kgArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">' +
      '<path d="M0,0 L8,4 L0,8 z" fill="#b9bec6"></path></marker>' +
      '<marker id="kgArrowRel" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">' +
      '<path d="M0,0 L8,4 L0,8 z" fill="#c9cdd4"></path></marker>' +
      '</defs>' +
      '<g class="kgm-zones">' + zones + '</g>' +
      '<g class="kgm-edges">' + edgeSvg + '</g>' +
      bandSvg(g.bands['初中']) + bandSvg(g.bands['高中']) +
      '</svg>';

    box.querySelectorAll('.kgm-node').forEach(function (el) {
      el.addEventListener('click', function () { pick(el.dataset.k, el.dataset.kind); });
    });
  }

  function pick(id, kind) {
    if (kind === 'ch') {
      /* 再点一次展开的章 = 收起；点别的章 = 换一章展开 */
      drill = (drill === id) ? null : id;
      sel = drill ? { chapter: drill, module: '' } : { chapter: '', module: '' };
    } else {
      const ch = Curriculum.chapter(drill);
      sel = { chapter: drill, module: id, stage: (ch && ch.stage === '高中') ? '高中' : '初中' };
    }
    render();
    if (onPick) onPick({ chapter: sel.chapter, module: sel.module, drill: drill });
  }

  function mount(el, opts) {
    box = el;
    onPick = (opts && opts.onPick) || null;
    sel = { chapter: '', module: '' };
    drill = null;
    render();
  }

  /* 从别处（搜索 / 讲义库）定位到某个模块：自动展开它所在的章 */
  function focusModule(modId) {
    const m = Curriculum.module(modId);
    if (!m) return false;
    drill = m.chapter;
    sel = { chapter: m.chapter, module: modId, stage: (Curriculum.chapter(m.chapter) || {}).stage };
    render();
    if (onPick) onPick({ chapter: sel.chapter, module: modId, drill: drill });
    return true;
  }

  function reset() {
    drill = null;
    sel = { chapter: '', module: '' };
    render();
  }

  return { mount: mount, reset: reset, focusModule: focusModule, get selection() { return sel; } };
})();
