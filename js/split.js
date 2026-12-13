/* ============ 讲义拆分题（老师从上传讲义里逐题拆出来的真题源） ============
   数据在 js/splitbank.js（约 1MB，按需加载），本文件只放检索逻辑：
   - 题量不大（1,600 多道），全部在内存里，检索用「双字切分 + IDF」算相似度；
   - 每道题都带一张原题裁图（错题打印平台按页裁的），题干是 OCR 文本，
     排版时以图为准、文本只用来搜索与做摘要；
   - 这些题不对应我们自己的知识模块（平台没有模块字段），
     所以它是独立题源：按学科 / 年级 / 题型 / 讲次筛，或按题干相似度找。
*/
window.SplitBank = (function () {
  const META = window.SPLIT_META || null;
  let ROWS = null;            // 规范化后的题目
  let loading = null;
  let index = null;           // 双字 → [题号]
  let idf = null;

  /* 裁图在 assets/splitq/<hash>.png：平台给的直链十几分钟就过期，
     所以构建时已经抓下来存进站点（灰度 PNG-8，一张 20KB 上下） */
  const IMG_PREFIX = 'assets/splitq/';

  function loadScript(src) {
    return new Promise(function (res, rej) {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { res(); };
      s.onerror = function () { rej(new Error('加载失败 ' + src)); };
      document.head.appendChild(s);
    });
  }

  function ensure() {
    if (ROWS) return Promise.resolve(ROWS);
    if (loading) return loading;
    const stamp = (META && META.stamp) || '20261203';
    loading = (window.SPLIT_ROWS ? Promise.resolve() : loadScript('js/splitbank.js?v=' + stamp))
      /* 去号清单是纯 hash 数组，很小；缺了也不碍事，按「全用原图」降级 */
      .then(function () {
        if (window.SPLIT_CLEAN) return null;
        return loadScript('js/splitq-clean.js?v=' + stamp).catch(function () { return null; });
      })
      .then(function () { normalize(); return ROWS; });
    return loading;
  }

  /* 去号版裁图清单：由 build-splitq-clean.py 生成（window.SPLIT_CLEAN = [hash...]）。
     清单里有的图，题号已经涂白，讲义就用我们去号版 + 自己的【例N】编号；
     没有的继续用原图（图里带旧号），保持老样子，不至于开天窗。 */
  const CLEAN_PREFIX = 'assets/splitq2/';

  /* 统一成和题库一样的题目对象，编辑器/导出都按同一套字段读 */
  function normalize() {
    const meta = window.SPLIT_META || { subjects: [], grades: [], sources: [] };
    const rows = window.SPLIT_ROWS || [];
    const clean = window.SPLIT_CLEAN ? new Set(window.SPLIT_CLEAN) : null;
    ROWS = rows.map(function (r, i) {
      const type = r[2] || '解答题';
      const hash = r[5] || '';
      const hasClean = !!(hash && clean && clean.has(hash));
      const id = 's' + (i + 1);
      const subject = meta.subjects[r[3]] || '未标注';
      /* 平台只给学科/年级，没有知识点：按题干 + 讲次标题的关键词推断。
         人工在打标页确认过的（Store.splitTag）优先，规则标签只做初稿。 */
      const ov = (window.Store && Store.splitTag) ? Store.splitTag(id) : null;
      const tg = (window.TagRules ? TagRules.forStem(r[1] || '', subject, r[7] || '')
                                  : { knowledgePoints: ['综合'], confidence: 0.55, needReview: true });
      return {
        id: id,
        label: r[0] || '',
        stem: r[1] || '',
        type: type,
        subject: subject,
        grade: meta.grades[r[4]] || '未标注',
        img: hash ? (IMG_PREFIX + hash + '.png') : '',
        /* 去号版优先：图里不再印原讲义题号，编号只由本讲义生成 */
        imgClean: hasClean ? (CLEAN_PREFIX + hash + '.png') : '',
        imgSrc: hash ? ((hasClean ? CLEAN_PREFIX : IMG_PREFIX) + hash + '.png') : '',
        source: meta.sources[r[6]] || '',
        lecture: r[7] || '',
        /* 平台没有难度字段：解答题默认中等偏上，选择/填空中等 */
        difficulty: ov && ov.difficulty ? ov.difficulty : (type === '解答题' ? 3 : 2),
        knowledgePoints: ov && ov.kps && ov.kps.length ? ov.kps.slice() : tg.knowledgePoints.slice(),
        /* 真题现在也全部有标签：规则初稿即视为已打标，
           低置信度的只是进「人工复核」队列，不再显示成「未打标」 */
        tagged: true,
        tagMeta: ov
          ? { conf: 1, needReview: false, src: 'manual', at: ov.at || 0 }
          : { conf: tg.confidence, needReview: !!tg.needReview, src: 'rule', imageOnly: !!tg.imageOnly },
        module: '',
        owner: 'public',
        src: 'split'
      };
    });
  }

  /* ---------- 双字索引 ---------- */
  function grams(text) {
    const t = String(text || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
    const out = [];
    for (let i = 0; i < t.length - 1; i++) out.push(t.substr(i, 2));
    return out;
  }

  function buildIndex() {
    if (index) return;
    index = Object.create(null);
    ROWS.forEach(function (q, i) {
      const seen = Object.create(null);
      grams(q.stem + ' ' + q.lecture).forEach(function (g) {
        if (seen[g]) return;
        seen[g] = 1;
        (index[g] || (index[g] = [])).push(i);
      });
    });
    const N = ROWS.length || 1;
    idf = Object.create(null);
    Object.keys(index).forEach(function (g) {
      idf[g] = Math.log(1 + N / index[g].length);
    });
  }

  /* 题干相似度：命中双字的 IDF 加权，再按长度归一，避免长题永远赢 */
  function similar(text, opt) {
    opt = opt || {};
    if (!ROWS) return [];
    buildIndex();
    const want = opt.n || 8;
    const exclude = opt.exclude || null;
    const gs = grams(text);
    if (!gs.length) return [];
    const score = Object.create(null);
    gs.forEach(function (g) {
      const list = index[g];
      if (!list || list.length > ROWS.length * 0.25) return;   // 太常见的双字不当特征
      const w = idf[g] || 1;
      list.forEach(function (i) { score[i] = (score[i] || 0) + w; });
    });
    const keys = Object.keys(score);
    if (!keys.length) return [];
    return keys
      .filter(function (k) { return ROWS[k].id !== exclude; })
      .map(function (k) {
        const q = ROWS[k];
        const len = Math.sqrt(Math.max(4, grams(q.stem).length));
        return { q: q, s: score[k] / len };
      })
      .sort(function (a, b) { return b.s - a.s; })
      .slice(0, want)
      .map(function (x) { return x.q; });
  }

  /* ---------- 检索 ---------- */
  function query(opt) {
    opt = opt || {};
    if (!ROWS) return { list: [], total: 0, page: 1, pages: 1, size: opt.size || 12 };
    const kw = String(opt.kw || '').trim();
    const size = opt.size || 12;
    const page = Math.max(1, opt.page || 1);
    let list = ROWS;
    if (opt.type) list = list.filter(function (q) { return q.type === opt.type; });
    if (opt.subject) list = list.filter(function (q) { return q.subject === opt.subject; });
    if (opt.grade) list = list.filter(function (q) { return q.grade === opt.grade; });
    if (opt.source) list = list.filter(function (q) { return q.source === opt.source; });
    if (kw) {
      const k = kw.toLowerCase();
      list = list.filter(function (q) {
        return (q.stem + ' ' + q.source + ' ' + q.lecture + ' ' + q.label).toLowerCase().indexOf(k) >= 0;
      });
    }
    const total = list.length;
    const start = (page - 1) * size;
    return { list: list.slice(start, start + size), total: total, page: page, pages: Math.max(1, Math.ceil(total / size)), size: size };
  }

  function stats() {
    const s = { total: ROWS ? ROWS.length : (window.SPLIT_ROWS ? window.SPLIT_ROWS.length : 0), byType: {}, byGrade: {}, sources: 0 };
    (ROWS || []).forEach(function (q) {
      s.byType[q.type] = (s.byType[q.type] || 0) + 1;
      s.byGrade[q.grade] = (s.byGrade[q.grade] || 0) + 1;
    });
    s.sources = (window.SPLIT_META && window.SPLIT_META.sources || []).length;
    return s;
  }

  function get(id) {
    if (!ROWS || !/^s\d+$/.test(id)) return null;
    return ROWS[+id.slice(1) - 1] || null;
  }

  function isLoaded() { return !!ROWS; }
  function all() { return ROWS || []; }

  /* 人工确认/修正标签后重跑一遍规范化：规则初稿会被 Store 里的覆盖值顶掉 */
  function retag() {
    if (!ROWS || !window.SPLIT_ROWS) return false;
    normalize();
    index = null;
    return true;
  }

  /* 人工复核队列：规则没把握的（needReview）。
     有题干的排前面（人一看就能判断），图片题（OCR 没出字）排后面，同组内置信度低的优先。 */
  function reviewList(n) {
    if (!ROWS) return [];
    return ROWS.filter(function (q) { return q.tagMeta && q.tagMeta.needReview; })
      .sort(function (a, b) {
        const ai = a.tagMeta.imageOnly ? 1 : 0, bi = b.tagMeta.imageOnly ? 1 : 0;
        if (ai !== bi) return ai - bi;
        return a.tagMeta.conf - b.tagMeta.conf;
      })
      .slice(0, n || 8);
  }

  /* 打标覆盖统计：规则初稿 / 人工确认 / 待复核（其中有题干、图片题分开计） */
  function tagStats() {
    const s = { total: 0, manual: 0, review: 0, imageOnly: 0, textReview: 0, bySubject: {} };
    (ROWS || []).forEach(function (q) {
      s.total++;
      if (q.tagMeta && q.tagMeta.src === 'manual') s.manual++;
      if (q.tagMeta && q.tagMeta.needReview) {
        s.review++;
        if (q.tagMeta.imageOnly) s.imageOnly++; else s.textReview++;
      }
      const sub = q.subject || '未标注';
      s.bySubject[sub] = (s.bySubject[sub] || 0) + 1;
    });
    return s;
  }

  return { ensure: ensure, isLoaded: isLoaded, all: all, get: get, query: query, similar: similar,
           stats: stats, retag: retag, reviewList: reviewList, tagStats: tagStats };
})();
