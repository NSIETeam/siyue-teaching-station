/* ============ 教材目录：章 → 知识模块 ============
   为什么要分两级：原来只有 24 个"模块"，实际是章的量级（如「有理数与整式运算」把
   有理数、整式、方程全揉成一坨），选题时颗粒太粗，一个模块下几百道题性质完全不同。
   这里按教材真实章目建 47 章、200+ 知识模块，每一讲按模块编排。
   kind 决定用哪一类题模生成题目：num 计算 / expr 代数式 / eq 方程不等式 / func 函数 /
   geo 几何 / stat 统计 / prob 概率 / app 应用 / concept 概念 / hs 高中。
*/
window.Curriculum = (function () {

  /* 人教版初中：章号沿用教材（七上 1-4、七下 5-10、八上 11-15、八下 16-20、九上 21-25、九下 26-29） */
  const JUNIOR = [
    ['有理数', '七年级', '上学期', [
      ['正数和负数', 'concept'], ['数轴', 'concept'], ['相反数与绝对值', 'num'],
      ['有理数的加减法', 'num'], ['有理数的乘除法', 'num'], ['乘方与科学记数法', 'num'],
      ['有理数混合运算', 'num']
    ]],
    ['整式的加减', '七年级', '上学期', [
      ['单项式与多项式', 'concept'], ['同类项', 'concept'], ['合并同类项', 'expr'],
      ['去括号与整式加减', 'expr'], ['整式化简求值', 'expr']
    ]],
    ['一元一次方程', '七年级', '上学期', [
      ['方程与等式的性质', 'concept'], ['解一元一次方程', 'eq'], ['去括号解方程', 'eq'],
      ['去分母解方程', 'eq'], ['一元一次方程的应用', 'app']
    ]],
    ['几何图形初步', '七年级', '上学期', [
      ['立体图形与展开图', 'concept'], ['直线、射线、线段', 'concept'], ['线段的中点与计算', 'geo'],
      ['角的度量与比较', 'geo'], ['余角与补角', 'geo']
    ]],
    ['相交线与平行线', '七年级', '下学期', [
      ['相交线与对顶角', 'geo'], ['垂线与点到直线的距离', 'geo'], ['平行线的判定', 'geo'],
      ['平行线的性质', 'geo'], ['平移', 'geo'], ['命题与证明', 'concept']
    ]],
    ['实数', '七年级', '下学期', [
      ['算术平方根与平方根', 'num'], ['立方根', 'num'], ['无理数与实数', 'num'],
      ['实数的大小比较与运算', 'num']
    ]],
    ['平面直角坐标系', '七年级', '下学期', [
      ['有序数对与坐标系', 'concept'], ['点的坐标特征', 'geo'], ['坐标与平移', 'geo'],
      ['坐标与图形面积', 'geo']
    ]],
    ['二元一次方程组', '七年级', '下学期', [
      ['二元一次方程组的概念', 'concept'], ['代入消元法', 'eq'], ['加减消元法', 'eq'],
      ['三元一次方程组', 'eq'], ['方程组的实际应用', 'app']
    ]],
    ['不等式与不等式组', '七年级', '下学期', [
      ['不等式及其解集', 'concept'], ['一元一次不等式的解法', 'eq'], ['一元一次不等式组', 'eq'],
      ['不等式的实际应用', 'app']
    ]],
    ['数据的收集、整理与描述', '七年级', '下学期', [
      ['全面调查与抽样调查', 'stat'], ['统计图的选用', 'stat'], ['频数分布表与直方图', 'stat']
    ]],
    ['三角形', '八年级', '上学期', [
      ['三角形的边', 'geo'], ['三角形的高、中线与角平分线', 'geo'], ['三角形的内角和与外角', 'geo'],
      ['多边形及其内角和', 'geo']
    ]],
    ['全等三角形', '八年级', '上学期', [
      ['全等图形与全等三角形的性质', 'concept'], ['判定 SSS 与 SAS', 'geo'], ['判定 ASA 与 AAS', 'geo'],
      ['直角三角形判定 HL', 'geo'], ['角平分线的性质', 'geo']
    ]],
    ['轴对称', '八年级', '上学期', [
      ['轴对称与轴对称图形', 'concept'], ['线段的垂直平分线', 'geo'], ['等腰三角形', 'geo'],
      ['等边三角形', 'geo'], ['尺规作图', 'geo']
    ]],
    ['整式的乘法与因式分解', '八年级', '上学期', [
      ['同底数幂的乘法', 'expr'], ['幂的乘方与积的乘方', 'expr'], ['整式的乘法', 'expr'],
      ['平方差公式', 'expr'], ['完全平方公式', 'expr'], ['因式分解', 'expr']
    ]],
    ['分式', '八年级', '上学期', [
      ['分式的概念与基本性质', 'concept'], ['分式的乘除', 'expr'], ['分式的加减', 'expr'],
      ['整数指数幂', 'expr'], ['分式方程', 'eq']
    ]],
    ['二次根式', '八年级', '下学期', [
      ['二次根式的概念', 'concept'], ['二次根式的性质与化简', 'num'], ['二次根式的运算', 'num'],
      ['最简二次根式', 'num']
    ]],
    ['勾股定理', '八年级', '下学期', [
      ['勾股定理', 'geo'], ['勾股定理的逆定理', 'geo'], ['勾股定理的应用', 'app'],
      ['折叠与勾股综合', 'geo']
    ]],
    ['平行四边形', '八年级', '下学期', [
      ['平行四边形的性质', 'geo'], ['平行四边形的判定', 'geo'], ['三角形的中位线', 'geo'],
      ['矩形', 'geo'], ['菱形', 'geo'], ['正方形', 'geo']
    ]],
    ['一次函数', '八年级', '下学期', [
      ['变量与函数', 'concept'], ['正比例函数', 'func'], ['一次函数的图像与性质', 'func'],
      ['待定系数法求解析式', 'func'], ['一次函数与方程、不等式', 'func'], ['一次函数的实际应用', 'app']
    ]],
    ['数据的分析', '八年级', '下学期', [
      ['平均数', 'stat'], ['中位数与众数', 'stat'], ['方差与极差', 'stat']
    ]],
    ['一元二次方程', '九年级', '上学期', [
      ['一元二次方程的概念', 'concept'], ['直接开平方与配方法', 'eq'], ['公式法与根的判别式', 'eq'],
      ['因式分解法', 'eq'], ['一元二次方程的应用', 'app']
    ]],
    ['二次函数', '九年级', '上学期', [
      ['二次函数的概念', 'func'], ['二次函数的图像与性质', 'func'], ['顶点式与一般式互化', 'func'],
      ['二次函数与一元二次方程', 'func'], ['二次函数的实际应用', 'app']
    ]],
    ['旋转', '九年级', '上学期', [
      ['旋转的性质', 'concept'], ['中心对称与中心对称图形', 'geo'], ['图形变换与坐标', 'geo']
    ]],
    ['圆', '九年级', '上学期', [
      ['圆的有关概念', 'concept'], ['垂径定理', 'geo'], ['圆心角、弧、弦的关系', 'geo'],
      ['圆周角定理', 'geo'], ['点与圆、直线与圆的位置关系', 'geo'], ['切线的判定与性质', 'geo'],
      ['弧长与扇形面积', 'geo'], ['正多边形与圆', 'geo']
    ]],
    ['概率初步', '九年级', '上学期', [
      ['随机事件', 'concept'], ['概率的意义', 'prob'], ['列举法求概率', 'prob'],
      ['用频率估计概率', 'prob']
    ]],
    ['反比例函数', '九年级', '下学期', [
      ['反比例函数的概念', 'func'], ['反比例函数的图像与性质', 'func'], ['反比例函数的应用', 'app'],
      ['反比例函数与一次函数综合', 'func']
    ]],
    ['相似', '九年级', '下学期', [
      ['相似图形与比例线段', 'concept'], ['平行线分线段成比例', 'geo'], ['相似三角形的判定', 'geo'],
      ['相似三角形的性质', 'geo'], ['相似三角形的应用', 'app'], ['位似', 'geo']
    ]],
    ['锐角三角函数', '九年级', '下学期', [
      ['锐角三角函数的定义', 'geo'], ['特殊角的三角函数值', 'geo'], ['解直角三角形', 'geo'],
      ['三角函数的实际应用', 'app']
    ]],
    ['投影与视图', '九年级', '下学期', [
      ['投影', 'concept'], ['三视图', 'geo'], ['由三视图还原几何体', 'geo']
    ]]
  ];

  /* 人教A版高中：必修第一/二册、选择性必修第一/二/三册 */
  const SENIOR = [
    ['集合与常用逻辑用语', '高一', '上学期', [
      ['集合的概念与表示', 'concept'], ['集合间的基本关系', 'hs'], ['集合的基本运算', 'hs'],
      ['充分条件与必要条件', 'hs'], ['全称量词与存在量词', 'hs']
    ]],
    ['一元二次函数、方程和不等式', '高一', '上学期', [
      ['不等式的性质', 'hs'], ['基本不等式', 'hs'], ['一元二次不等式', 'hs'],
      ['二次函数与方程、不等式的关系', 'hs']
    ]],
    ['函数的概念与性质', '高一', '上学期', [
      ['函数的概念与表示', 'hs'], ['函数的单调性', 'hs'], ['函数的最值', 'hs'],
      ['函数的奇偶性', 'hs'], ['幂函数', 'hs']
    ]],
    ['指数函数与对数函数', '高一', '上学期', [
      ['指数与指数幂的运算', 'hs'], ['指数函数', 'hs'], ['对数与对数运算', 'hs'],
      ['对数函数', 'hs'], ['函数的零点与二分法', 'hs']
    ]],
    ['三角函数', '高一', '下学期', [
      ['任意角与弧度制', 'hs'], ['三角函数的定义', 'hs'], ['诱导公式', 'hs'],
      ['三角函数的图像与性质', 'hs'], ['函数 y=Asin(ωx+φ)', 'hs'], ['三角恒等变换', 'hs']
    ]],
    ['平面向量及其应用', '高一', '下学期', [
      ['向量的概念与线性运算', 'hs'], ['向量的数量积', 'hs'], ['向量的坐标运算', 'hs'],
      ['正弦定理与余弦定理', 'hs'], ['向量与解三角形综合', 'hs']
    ]],
    ['复数', '高一', '下学期', [
      ['复数的概念', 'hs'], ['复数的四则运算', 'hs'], ['复数的几何意义', 'hs']
    ]],
    ['立体几何初步', '高一', '下学期', [
      ['空间几何体与表面积、体积', 'hs'], ['点、直线、平面的位置关系', 'hs'], ['平行的判定与性质', 'hs'],
      ['垂直的判定与性质', 'hs'], ['空间角与距离', 'hs']
    ]],
    ['统计', '高一', '下学期', [
      ['随机抽样', 'stat'], ['用样本估计总体', 'stat'], ['统计图表与数字特征', 'stat']
    ]],
    ['概率', '高一', '下学期', [
      ['随机事件与概率', 'prob'], ['古典概型', 'prob'], ['事件的相互独立性', 'prob'],
      ['频率与概率', 'prob']
    ]],
    ['空间向量与立体几何', '高二', '上学期', [
      ['空间向量及其运算', 'hs'], ['空间向量基本定理', 'hs'], ['用空间向量求角', 'hs'],
      ['用空间向量求距离', 'hs']
    ]],
    ['直线和圆的方程', '高二', '上学期', [
      ['直线的倾斜角与斜率', 'hs'], ['直线方程的形式', 'hs'], ['两直线的位置关系', 'hs'],
      ['圆的方程', 'hs'], ['直线与圆的位置关系', 'hs']
    ]],
    ['圆锥曲线的方程', '高二', '上学期', [
      ['椭圆', 'hs'], ['双曲线', 'hs'], ['抛物线', 'hs'],
      ['直线与圆锥曲线', 'hs'], ['圆锥曲线综合', 'hs']
    ]],
    ['数列', '高二', '下学期', [
      ['数列的概念', 'hs'], ['等差数列', 'hs'], ['等比数列', 'hs'],
      ['数列求和', 'hs'], ['数列综合', 'hs']
    ]],
    ['一元函数的导数及其应用', '高二', '下学期', [
      ['导数的概念与运算', 'hs'], ['导数与单调性', 'hs'], ['极值与最值', 'hs'],
      ['导数的实际应用', 'app']
    ]],
    ['计数原理', '高二', '下学期', [
      ['分类加法与分步乘法', 'hs'], ['排列与组合', 'hs'], ['二项式定理', 'hs']
    ]],
    ['随机变量及其分布', '高二', '下学期', [
      ['条件概率', 'hs'], ['离散型随机变量的分布列', 'hs'], ['二项分布与超几何分布', 'hs'],
      ['正态分布', 'hs']
    ]],
    ['成对数据的统计分析', '高二', '下学期', [
      ['相关关系与回归直线', 'stat'], ['独立性检验', 'stat']
    ]]
  ];

  /* ---- 展开成 chapters / modules ---- */
  const chapters = [];
  const modules = [];

  function expand(list, stage, startNo, noStep) {
    let no = startNo;
    list.forEach(function (c) {
      const name = c[0], grade = c[1], term = c[2], mods = c[3];
      const chId = (stage === '初中' ? 'c' : 'h') + String(no).padStart(2, '0');
      chapters.push({
        id: chId, no: no, name: name, grade: grade, term: term,
        stage: stage, modules: mods.length
      });
      mods.forEach(function (m, i) {
        modules.push({
          id: chId + '-' + (i + 1),
          name: m[0], kind: m[1],
          chapter: chId, chapterName: name, chapterNo: no,
          grade: grade, term: term, stage: stage,
          /* 知识点 = 模块名 + 所属章，去掉重复的 */
          kps: m[0] === name ? [name] : [m[0], name]
        });
      });
      no += noStep;
    });
  }
  expand(JUNIOR, '初中', 1, 1);      // 人教初中 第1-29章
  expand(SENIOR, '高中', 1, 1);      // 人教A版 必修/选择性必修 第1-18章（章号按册内重排）

  /* 高中的章号册内重排：必修一 1-5、必修二 1-5、选必一 1-3、选必二 1-2、选必三 1-3 */
  const SENIOR_VOLUME = ['必修第一册', '必修第一册', '必修第一册', '必修第一册', '必修第二册',
    '必修第二册', '必修第二册', '必修第二册', '必修第二册', '必修第二册',
    '选择性必修第一册', '选择性必修第一册', '选择性必修第一册', '选择性必修第二册', '选择性必修第二册',
    '选择性必修第三册', '选择性必修第三册', '选择性必修第三册'];
  const SENIOR_NO = [1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1, 2, 3, 1, 2, 1, 2, 3];
  chapters.filter(function (c) { return c.stage === '高中'; }).forEach(function (c, i) {
    c.volume = SENIOR_VOLUME[i];
    c.no = SENIOR_NO[i];
    c.name = c.name;
    modules.filter(function (m) { return m.chapter === c.id; }).forEach(function (m) {
      m.chapterNo = c.no;
      m.volume = c.volume;
    });
  });

  const modById = {};
  modules.forEach(function (m) { modById[m.id] = m; });
  const chById = {};
  chapters.forEach(function (c) { chById[c.id] = c; });

  /* ---- 讲次表：按章把模块切成每讲 2-3 个模块，标题由模块名合成 ---- */
  function lectureTitle(mods) {
    const names = mods.map(function (m) { return m.name; });
    if (names.length === 1) return names[0];
    if (names.length === 2) return names[0] + '与' + names[1];
    return names[0] + '、' + names[1] + '及其应用';
  }

  function buildLectures(chapterIds, perLecture) {
    const out = [];
    chapterIds.forEach(function (cid) {
      const ch = chById[cid];
      const mods = modules.filter(function (m) { return m.chapter === cid; });
      for (let i = 0; i < mods.length; i += perLecture) {
        const group = mods.slice(i, i + perLecture);
        out.push({ title: lectureTitle(group), modules: group.map(function (m) { return m.id; }) });
      }
    });
    return out;
  }

  /* ---- 教材版本 → 年级/学期 → 讲次 ---- */
  function chIds(filter) {
    return chapters.filter(filter).map(function (c) { return c.id; });
  }

  const textbooks = [];

  // 人教版初中：按学期分册
  const RJ_WORDS = { '七年级上': ['七年级', '上学期'], '七年级下': ['七年级', '下学期'],
    '八年级上': ['八年级', '上学期'], '八年级下': ['八年级', '下学期'],
    '九年级上': ['九年级', '上学期'], '九年级下': ['九年级', '下学期'] };
  Object.keys(RJ_WORDS).forEach(function (k, idx) {
    const g = RJ_WORDS[k][0], t = RJ_WORDS[k][1];
    const ids = chIds(function (c) { return c.stage === '初中' && c.grade === g && c.term === t; });
    if (!ids.length) return;
    textbooks.push({
      id: 'tb-rj-' + idx, edition: '人教版', grade: g, term: t,
      year: '2025', subject: '数学', stage: '初中',
      lectures: buildLectures(ids, 2).map(function (l, i) { return { no: i + 1, title: l.title, modules: l.modules }; })
    });
  });

  // 人教A版高中：按学期分册（上下学期按章所属册归并）
  const RJA_WORDS = [['高一', '上学期', ['必修第一册']], ['高一', '下学期', ['必修第二册']],
    ['高二', '上学期', ['选择性必修第一册']], ['高二', '下学期', ['选择性必修第二册', '选择性必修第三册']]];
  RJA_WORDS.forEach(function (w, idx) {
    const g = w[0], t = w[1], vols = w[2];
    const ids = chIds(function (c) {
      return c.stage === '高中' && c.grade === g && c.term === t && vols.indexOf(c.volume) >= 0;
    });
    if (!ids.length) return;
    textbooks.push({
      id: 'tb-rja-' + idx, edition: '人教A版', grade: g, term: t,
      year: '2025', subject: '数学', stage: '高中',
      lectures: buildLectures(ids, 2).map(function (l, i) { return { no: i + 1, title: l.title, modules: l.modules }; })
    });
  });

  // 北师大版（八年级）：章节顺序与人教版不同，但知识模块重合，直接复用模块 id。
  // 这里按北师大自己的编排取用章节：八上先讲勾股、实数、坐标、一次函数；八下讲证明、
  // 不等式、变换、因式分解、分式、平行四边形（因此会跨到人教版七下/八上/九上的章）。
  const BSD = [
    ['八年级', '上学期', ['勾股定理', '实数', '平面直角坐标系', '一次函数', '二元一次方程组', '数据的分析', '相交线与平行线']],
    ['八年级', '下学期', ['不等式与不等式组', '旋转', '整式的乘法与因式分解', '分式', '平行四边形']]
  ];
  BSD.forEach(function (b, idx) {
    const wanted = b[2];
    const ids = chapters.filter(function (c) {
      return c.stage === '初中' && wanted.indexOf(c.name) >= 0;
    }).map(function (c) { return c.id; });
    if (!ids.length) return;
    textbooks.push({
      id: 'tb-bsd-' + idx, edition: '北师大版', grade: b[0], term: b[1],
      year: '2025', subject: '数学', stage: '初中',
      lectures: buildLectures(ids, 2).map(function (l, i) { return { no: i + 1, title: l.title, modules: l.modules }; })
    });
  });

  /* ---- 索引 ---- */
  const textbookIndex = {};
  textbooks.forEach(function (t) {
    textbookIndex[t.edition] = textbookIndex[t.edition] || {};
    textbookIndex[t.edition][t.grade] = textbookIndex[t.edition][t.grade] || [];
    if (textbookIndex[t.edition][t.grade].indexOf(t.term) < 0) {
      textbookIndex[t.edition][t.grade].push(t.term);
    }
  });

  function findTextbook(edition, grade, term) {
    return textbooks.find(function (t) {
      return t.edition === edition && t.grade === grade && t.term === term;
    }) || null;
  }
  function module(id) { return modById[id] || null; }
  function chapter(id) { return chById[id] || null; }
  function modulesOf(chapterId) { return modules.filter(function (m) { return m.chapter === chapterId; }); }
  function chaptersOfGrade(grade) { return chapters.filter(function (c) { return c.grade === grade; }); }

  return {
    chapters: chapters, modules: modules, textbooks: textbooks, textbookIndex: textbookIndex,
    findTextbook: findTextbook, module: module, chapter: chapter,
    modulesOf: modulesOf, chaptersOfGrade: chaptersOfGrade
  };
})();
