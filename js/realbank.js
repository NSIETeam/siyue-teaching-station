/* ============ 真实题库（竞赛真题 + 公开习题集） ============
   数据分成两层：
   - js/realbank.meta.js：索引与统计（总数、知识域、赛事、学段……），几 KB，所有页面都带；
   - js/realbank.p0..p2.js：题目行，每片约 2MB，进题库页后才并发拉取。
   为什么要分：8,660 道题连解析一共 5MB，单文件放在 <head> 里，
   连工作台首页都要先下完、再解析一遍才出得来。

   这批题和 12 万道生成题的差别：
   - 是真题目（希望杯 / 华杯赛 / 全国高中数学联赛 / 小学应用题），不是参数变式；
   - 只收中文题：同一批公开数据里还有 3.7 万道英文题（MATH / NCERT / MM_Math），
     界面是中文的，拿过来只会把筛选框和翻页撑满，所以不入库；
   - 但它们是**竞赛或教材大纲**组织的，不对应人教课时，所以没有「章 / 知识模块」，
     改用「学段 / 年级 / 来源 / 知识域 / 语种」五个维度检索；
   - 十有八九是单选题，自带答案与解析（部分填空题只有答案）。
   因此它在题库里作为独立题源存在：总数计入公共题库，但章级统计（图谱、组讲义按模块取题）
   只认生成题，避免把竞赛题硬塞进课时里。
*/
window.RealBank = (function () {
  const META = window.REAL_META || { total: 0, chunks: [], areas: [], cups: [], grades: [], stats: {} };
  const F = { id: 0, lang: 1, grade: 2, year: 3, cup: 4, area: 5, diff: 6, stem: 7, opts: 8, ans: 9, kp: 10, ana: 11, stage: 12 };
  const LABEL = 'ABCDEFGH';
  const NON_CUP = '公开习题';

  let ROWS = null;            // null = 还没拉；[] = 拉好了（可能是空库）
  let loading = null;

  /* ---------------- 分片加载 ---------------- */
  function loadOne(name) {
    return new Promise(function (res, rej) {
      const s = document.createElement('script');
      s.src = 'js/realbank.' + name + '.js?v=' + (META.stamp || '1');
      s.async = true;
      s.onload = function () { res(); };
      s.onerror = function () { rej(new Error('题库分片加载失败：' + name)); };
      document.head.appendChild(s);
    });
  }

  /* 进入题库页时调用；重复调用共用同一个 Promise，不会重复下载 */
  function ensure() {
    if (ROWS) return Promise.resolve(ROWS);
    if (loading) return loading;
    const names = META.chunks || [];
    if (!names.length) { ROWS = []; return Promise.resolve(ROWS); }
    loading = Promise.all(names.map(loadOne)).then(function () {
      const out = [];
      const box = window.REAL_CHUNKS || {};
      names.forEach(function (n) {
        const part = box[n] || [];
        for (let i = 0; i < part.length; i++) out.push(part[i]);
        box[n] = null;                                  /* 分片引用及时释放，别留两份 */
      });
      ROWS = out;
      return out;
    });
    return loading;
  }

  function isLoaded() { return !!ROWS; }

  function toQ(r) {
    const opts = r[F.opts].map(function (t, i) { return LABEL[i] + '．' + t; });
    const year = r[F.year];
    const cup = r[F.cup];
    return {
      id: r[F.id],
      src: 'real',
      lang: r[F.lang],
      stem: r[F.stem],
      opts: opts,
      stemFull: r[F.stem] + (opts.length ? '\n' + opts.join('　') : ''),
      answer: r[F.ans],
      answerText: r[F.ans],
      analysis: r[F.ana],
      grade: r[F.grade] || (r[F.stage] === '未标注' ? '未标注' : r[F.stage]),
      stage: r[F.stage],
      region: cup,
      cup: cup,
      kind: cup === NON_CUP ? '习题' : '真题',
      year: year ? String(year) : '',
      area: r[F.area],
      difficulty: r[F.diff],
      type: opts.length ? '选择题' : '解答题',
      owner: 'public',
      tagged: true,
      module: '',
      chapter: '',
      chapterName: '',
      knowledgePoints: r[F.kp].slice(),
      progress: (year ? year + ' 年 ' : '') + cup,
      edition: cup === NON_CUP ? '公开习题集' : '竞赛真题',
      term: ''
    };
  }

  const ID_RE = /^T\d{1,6}$/;

  function match(r, o) {
    if (o.grade && r[F.grade] !== o.grade) return false;
    if (o.stage && r[F.stage] !== o.stage) return false;
    if (o.cup && r[F.cup] !== o.cup) return false;
    if (o.area && r[F.area] !== o.area) return false;
    if (o.diff && String(r[F.diff]) !== String(o.diff)) return false;
    if (o.lang && r[F.lang] !== o.lang) return false;
    if (o.year && String(r[F.year]) !== String(o.year)) return false;
    /* 章 / 模块 / 题型这些维度真题没有对应值：一旦指定，就不该把竞赛题混进来 */
    if (o.module || o.chapter || o.tagged) return false;
    if (o.type === '选择题' && !r[F.opts].length) return false;
    if (o.type === '解答题' && r[F.opts].length) return false;
    if (o.kw) {
      const k = String(o.kw).toLowerCase();
      if (ID_RE.test(o.kw)) return r[F.id].toLowerCase() === k;
      const hay = (r[F.stem] + ' ' + r[F.opts].join(' ') + ' ' + r[F.kp].join(' ') + ' ' + r[F.area] + ' ' + r[F.cup]).toLowerCase();
      if (hay.indexOf(k) < 0) return false;
    }
    return true;
  }

  function query(opt) {
    opt = opt || {};
    const size = opt.size || 20;
    const startAt = opt.offset != null ? Math.max(0, opt.offset) : (Math.max(1, opt.page || 1) - 1) * size;
    if (!ROWS) {
      /* 还没加载：总数照给（页面要显示「共 N 道」），行留空 */
      return { list: [], total: META.total || 0, page: Math.max(1, opt.page || 1),
        pages: Math.max(1, Math.ceil((META.total || 0) / size)), size: size, pending: true };
    }
    const hits = [];
    for (let i = 0; i < ROWS.length; i++) if (match(ROWS[i], opt)) hits.push(i);
    const total = hits.length;
    const slice = hits.slice(startAt, startAt + size);
    return {
      list: slice.map(function (i) { return toQ(ROWS[i]); }),
      total: total,
      page: opt.offset != null ? Math.floor(startAt / size) + 1 : Math.max(1, opt.page || 1),
      pages: Math.max(1, Math.ceil(total / size)),
      size: size
    };
  }

  function get(id) {
    if (!ID_RE.test(id) || !ROWS) return null;
    const i = +String(id).slice(1) - 1;
    return ROWS[i] ? toQ(ROWS[i]) : null;
  }

  /* 按知识域 / 学段取题：给「真题专区」与相似题兜底 */
  function pool(o, n) {
    o = o || {};
    if (!ROWS) return [];
    return query({ area: o.area, stage: o.stage, cup: o.cup, diff: o.diff, size: n || 8 }).list;
  }

  /* 统计走 meta，不用等题目行 */
  function stats() {
    const s = META.stats || {};
    return {
      total: META.total || 0,
      areas: META.areas || [], cups: META.cups || [], grades: META.grades || [],
      byArea: s.byArea || {}, byCup: s.byCup || {}, byStage: s.byStage || {},
      byDiff: s.byDiff || {}, byLang: s.byLang || {}, byGrade: s.byGrade || {},
      byYear: s.byYear || {},
      withAnalysis: s.withAnalysis || 0, withOptions: s.withOptions || 0,
      competition: s.competition || 0, exercise: s.exercise || 0
    };
  }

  return {
    TOTAL: META.total || 0,
    NON_CUP: NON_CUP,
    ensure: ensure, isLoaded: isLoaded,
    query: query, get: get, pool: pool, stats: stats,
    isRealId: function (id) { return ID_RE.test(String(id || '')); },
    label: function (i) { return LABEL[i] || ''; }
  };
})();
