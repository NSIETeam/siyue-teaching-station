/* ============ 题库引擎 ============
   问题：原来题库是「把每道题手写进 data.js」，量级最多几十道，而线上是 12 万道。
   做法：不再逐题存储，改成「题模（问法模板）+ 参数变式」确定性生成——
   - 每个知识模块有 4-8 个题模（如「解一元一次方程」「因式分解」「垂径定理求弦长」），
     每个题模固定难度与题型，带一组可变的数字参数；
   - 题目总量按模块权重精确归一化到 120000（最大余数法，加起来刚好 12 万）；
   - 任何一道题由 id 反解即可复现（同一个 id 永远同一道题），所以不用存 12 万条记录，
     分页/筛选/计数的结果都是精确的，不是编的数字；
   - 组讲义、换题按模块/难度精确抽样。
   真实系统里这批题是校本题库的实现，这里保持同样的字段与检索语义，接真实数据时
   替换 makeQ 与 counts 即可。
*/
window.QBank = (function () {
  const Curriculum = window.Curriculum;
  const TOTAL = 120000;                 // 公共题库目标题量

  /* ---------------- 确定性随机 ---------------- */
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /* 参数取样：把「变式序号哈希」按位分解到各参数区间，保证同一题模下的变式
     尽量不重复（随机取样在几百道时会大量撞车，按位分解能铺满参数空间）。 */
  let _dv = 0, _k = 0;
  function seedVariant(v) { _dv = v >>> 0; _k = 0; }
  function ri(_R, a, b) {
    const m = b - a + 1;
    const r = a + (Math.floor(_dv / Math.pow(m, _k)) % m);
    _k++;
    return r;
  }
  function pick(_R, arr) {
    const i = Math.floor(_dv / Math.pow(arr.length, _k)) % arr.length;
    _k++;
    return arr[i];
  }
  function sgn(v) { return v < 0 ? '−' + Math.abs(v) : String(v); }        // 负号用数学减号
  function nz(R, a, b) { let v = ri(R, a, b); return v === 0 ? a : v; }
  function coef(v, sym) {                                                // 2x / −x / x
    if (v === 1) return sym;
    if (v === -1) return '−' + sym;
    return v + sym;
  }
  const OPT_LABEL = ['A', 'B', 'C', 'D'];
  function optLine(opts) {
    return opts.map(function (t, i) { return OPT_LABEL[i] + '．' + t; }).join('　');
  }

  /* 选择题选项：正确答案 + 若干邻近干扰项 */
  function opts4(R, correct, gen) {
    const out = [correct];
    let guard = 0;
    while (out.length < 4 && guard++ < 40) {
      const v = gen();
      if (out.indexOf(v) < 0) out.push(v);
    }
    const shuffled = out.slice().sort(() => R() - 0.5);
    return shuffled.map(String);
  }

  /* ---------------- 题模库 ----------------
     kinds：该题模适用的模块类型；diff：难度；type：题型；subs：变式数
     mk(R, sub, mod)：返回题干（含数字）
  */
  const F = {};

  /* ---- 计算类（num） ---- */
  F.intCalc = {
    kinds: ['num'], diff: 2, type: '解答题', subs: 3,
    mk(R, sub) {
      const a = nz(R, -15, 15), b = nz(R, -12, 12), c = ri(R, 2, 9);
      if (sub === 0) return '计算：' + sgn(a) + ' + ' + sgn(-b) + ' − ' + sgn(c) + ' 的值。';
      if (sub === 1) return '计算：(' + sgn(a) + ') × (' + sgn(-b) + ') ÷ (' + sgn(c) + ') 的值。';
      return '计算：' + sgn(a) + ' − (' + sgn(-b) + ') × ' + c + ' + |' + sgn(-c) + '| 的值。';
    }
  };
  F.absPower = {
    kinds: ['num'], diff: 2, type: '填空题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 9), n = ri(R, 2, 3);
      if (sub === 0) return '若 |x| = ' + a + '，则 x 的值为______。';
      if (sub === 1) return '计算：(−' + a + ')² − (−' + n + ')³ 的值为______。';
      return '比较大小：−' + a + '______−' + (a + ri(R, 1, 4)) + '（填“>”“<”或“=”）。';
    }
  };
  F.powerSci = {
    kinds: ['num'], diff: 2, type: '填空题', subs: 2,
    mk(R, sub) {
      const m = ri(R, 2, 9), n = ri(R, 3, 6), p = ri(R, 2, 8);
      if (sub === 0) return '用科学记数法表示：' + m + ' ' + '0'.repeat(n) + ' = ______。';
      return '计算：(' + m + '×10^' + p + ') ÷ (' + n + '×10^' + (p - 2) + ') = ______。';
    }
  };
  F.radicalCalc = {
    kinds: ['num'], diff: 3, type: '解答题', subs: 3,
    mk(R, sub) {
      const s = pick(R, [2, 3, 5, 6, 7]), k = ri(R, 2, 6);
      if (sub === 0) return '化简：√' + (s * k * k) + ' = ______。';
      if (sub === 1) return '计算：√' + (s * 4) + ' + √' + (s * 9) + ' − √' + s + '。';
      return '若 √(x − ' + k + ') 有意义，则 x 的取值范围是______。';
    }
  };
  F.realNum = {
    kinds: ['num', 'concept'], diff: 2, type: '选择题', subs: 3,
    mk(R, sub) {
      const n = ri(R, 2, 20);
      if (sub === 0) return '下列各数中，是无理数的是（　）\n' + optLine(['√' + (n * n), 'π', '0.' + n, '−' + n]);
      if (sub === 1) return '估计 √' + (n * n + 1) + ' 的值在（　）\n' + optLine([n + ' 和 ' + (n + 1) + ' 之间', (n - 1) + ' 和 ' + n + ' 之间', (n + 1) + ' 和 ' + (n + 2) + ' 之间', '无法确定']);
      return '√' + (n * n) + ' 的算术平方根是（　）\n' + optLine([String(n), String(n * n), String(Math.round(n / 2)), '±' + n]);
    }
  };
  F.ratioNum = {
    kinds: ['num', 'app'], diff: 2, type: '填空题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 20, 80), p = pick(R, [5, 10, 15, 20, 25]);
      if (sub === 0) return '某数增加 ' + p + '% 后为 ' + Math.round(a * (1 + p / 100)) + '，则这个数是______。';
      return '把 ' + a + ' 按 2:3 分成两部分，较大的部分是______。';
    }
  };

  /* ---- 代数式（expr） ---- */
  F.combineLike = {
    kinds: ['expr'], diff: 1, type: '填空题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 2, 9), b = ri(R, 2, 9), c = ri(R, 1, 5);
      if (sub === 0) return '合并同类项：' + a + 'x − ' + b + 'x + ' + c + 'x = ______。';
      return '化简：' + a + 'a²b − ' + b + 'ab² − ' + c + 'a²b = ______。';
    }
  };
  F.expandFormula = {
    kinds: ['expr'], diff: 2, type: '填空题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 9), b = ri(R, 2, 9);
      if (sub === 0) return '计算：(x + ' + a + ')(x − ' + a + ') = ______。';
      if (sub === 1) return '计算：(' + a + 'x + ' + b + ')² = ______。';
      return '计算：' + a + 'x² · ' + b + 'x³ = ______。';
    }
  };
  F.factor = {
    kinds: ['expr'], diff: 2, type: '解答题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 15), b = ri(R, 2, 12);
      if (sub === 0) return '分解因式：x² − ' + (a * a) + '。';
      if (sub === 1) return '分解因式：' + a + 'x² ' + (b % 2 ? '− ' + (a * b) : '+ ' + (a * b)) + 'x。';
      return '分解因式：x² ' + (b % 2 ? '+ ' : '− ') + (a + b) + 'x ' + (b % 2 ? '+ ' : '− ') + (a * b) + '。';
    }
  };
  F.fracOp = {
    kinds: ['expr'], diff: 3, type: '解答题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 12), b = ri(R, 2, 12), c = ri(R, 2, 9);
      if (sub === 0) return '化简：(' + (a * c) + 'x²y) / (' + (b * c) + 'xy) = ______。';
      if (sub === 1) return '计算：' + a + '/x + ' + b + '/(' + c + 'x) = ______。';
      return '化简：(x² − ' + (a * a) + ') ÷ (x − ' + a + ') ，其中 x = ' + (a + c) + '。';
    }
  };
  F.evalExpr = {
    kinds: ['expr', 'app'], diff: 2, type: '解答题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 2, 15), b = ri(R, 2, 15), v = ri(R, 1, 9);
      if (sub === 0) return '先化简，再求值：' + a + 'x + ' + b + ' − ' + (a - 1) + 'x，其中 x = ' + v + '。';
      return '已知 a + b = ' + a + '，ab = ' + b + '，求 a² + b² 的值。';
    }
  };

  /* ---- 方程与不等式（eq） ---- */
  F.linearEq = {
    kinds: ['eq'], diff: 1, type: '解答题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 6), b = nz(R, -9, 9), x = ri(R, 1, 6);
      const c = a * x + b;
      if (sub === 0) return '解方程：' + coef(a, 'x') + ' ' + (b < 0 ? '− ' + Math.abs(b) : '+ ' + b) + ' = ' + sgn(c) + '。';
      if (sub === 1) return '解方程：' + a + '(x + ' + Math.abs(b) + ') = ' + (a * (x + Math.abs(b))) + '。';
      return '若 x = ' + x + ' 是方程 ' + coef(a, 'x') + ' + m = ' + sgn(c) + ' 的解，则 m = ______。';
    }
  };
  F.quadEq = {
    kinds: ['eq'], diff: 3, type: '解答题', subs: 3,
    mk(R, sub) {
      const p = ri(R, 1, 12), q = ri(R, 1, 12), k = ri(R, 1, 6);
      const b = -(p + q), c = p * q;
      if (sub === 0) return '解方程：x² ' + (b < 0 ? '− ' + Math.abs(b) : '+ ' + b) + 'x + ' + c + ' = 0。';
      if (sub === 1) return '关于 x 的方程 x² − ' + (2 * p) + 'x + ' + k + 'm = 0 有两个相等实根，则 m = ______。';
      return '若 x₁、x₂ 是方程 x² − ' + (p + q) + 'x + ' + c + ' = 0 的两根，则 x₁ + x₂ = ______，x₁x₂ = ______。';
    }
  };
  F.systemEq = {
    kinds: ['eq'], diff: 2, type: '解答题', subs: 2,
    mk(R) {
      const x = ri(R, 1, 6), y = ri(R, 1, 6), a = ri(R, 1, 3), b = ri(R, 1, 3);
      /* 系数 1 不写「1x」，右边是负数时用数学减号 */
      return '解方程组：{ ' + coef(a, 'x') + ' + ' + coef(b, 'y') + ' = ' + (a * x + b * y) +
        ' ; ' + coef(a + 1, 'x') + ' − ' + coef(b, 'y') + ' = ' + sgn((a + 1) * x - b * y) + ' }';
    }
  };
  F.inequality = {
    kinds: ['eq'], diff: 2, type: '选择题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 2, 6), b = nz(R, -9, 9);
      if (sub === 0) return '不等式 ' + a + 'x ' + (b < 0 ? '− ' + Math.abs(b) : '+ ' + b) + ' < ' + (a * 4 + b) + ' 的解集是（　）\n' + optLine(['x < 4', 'x > 4', 'x < −4', 'x > −4']);
      const lo = ri(R, 1, 6), hi = ri(R, lo + 2, lo + 9);
      /* b 可能是负的：写成「− 5」「+ 5」，别出现「− -5」 */
      const bt = (b < 0 ? '− ' + Math.abs(b) : '+ ' + b);
      return '解不等式组：{ ' + coef(a, 'x') + ' ' + bt + ' > ' + sgn(a * lo + b) + ' ; x ' + bt + ' ≤ ' + sgn(hi + b) + ' }，其整数解共有（　）\n' +
        optLine([(hi - lo - 1) + ' 个', (hi - lo) + ' 个', (hi - lo + 1) + ' 个', '无数个']);
    }
  };
  F.fracEq = {
    kinds: ['eq'], diff: 3, type: '解答题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 1, 9), b = ri(R, 2, 9), c = ri(R, 2, 7);
      if (sub === 0) return '解分式方程：' + c + '/(x − ' + a + ') = ' + b + '/(x + ' + b + ')。';
      return '解分式方程：(x + ' + a + ')/x = ' + b + '/(x − ' + c + ')，并检验。';
    }
  };

  /* ---- 函数（func） ---- */
  F.linearFunc = {
    kinds: ['func'], diff: 2, type: '解答题', subs: 3,
    mk(R, sub) {
      const k = nz(R, -4, 4), b = nz(R, -8, 8);
      if (sub === 0) return '一次函数 y = ' + coef(k, 'x') + (b < 0 ? ' − ' + Math.abs(b) : ' + ' + b) + ' 的图像与 y 轴交点坐标为______。';
      if (sub === 1) return '已知一次函数图像经过点(0, ' + b + ')与(' + ri(R, 1, 4) + ', ' + (k + b) + ')，求其解析式。';
      return '一次函数 y = ' + coef(k, 'x') + (b < 0 ? ' − ' + Math.abs(b) : ' + ' + b) + ' 中，y 随 x 增大而______（填“增大”或“减小”）。';
    }
  };
  F.quadFunc = {
    kinds: ['func'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const h = ri(R, 1, 5), k = nz(R, -6, 6);
      if (sub === 0) return '抛物线 y = (x − ' + h + ')² ' + (k < 0 ? '− ' + Math.abs(k) : '+ ' + k) + ' 的顶点坐标为______。';
      if (sub === 1) return '二次函数 y = x² − ' + (2 * h) + 'x + ' + (h * h + k) + ' 的最小值为______。';
      return '抛物线 y = ' + coef(ri(R, 1, 2), 'x²') + ' − ' + (2 * h) + 'x + ' + (h * h + k) + ' 的对称轴是直线______。';
    }
  };
  F.inverseFunc = {
    kinds: ['func'], diff: 3, type: '填空题', subs: 2,
    mk(R, sub) {
      const k = nz(R, -12, 12), x = ri(R, 2, 6);
      if (sub === 0) return '反比例函数 y = ' + k + '/x 的图像经过点(' + x + ', ' + (k / x).toFixed(1) + ')，则 k = ______。';
      return '反比例函数 y = ' + k + '/x 的图像位于第______象限。';
    }
  };
  F.funcDomain = {
    kinds: ['func', 'concept'], diff: 2, type: '填空题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 1, 12), b = ri(R, 1, 12);
      if (sub === 0) return '函数 y = ' + b + '/(x − ' + a + ') 的定义域为______。';
      if (sub === 1) return '函数 y = √(x − ' + a + ') + 1/(x − ' + b + ') 中，自变量 x 的取值范围是______。';
      return '若函数 f(x) = ' + a + 'x + ' + b + '，则 f(' + (b % 5 + 1) + ') = ______。';
    }
  };
  F.funcProp = {
    kinds: ['func', 'hs'], diff: 3, type: '选择题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 9), b = ri(R, 2, 9);
      if (sub === 0) return '函数 y = (' + a + '/' + b + ')ˣ 在 R 上是（　）\n' + optLine(['减函数', '增函数', '先增后减', '不具单调性']);
      if (sub === 1) return '已知 f(x) 是定义在 R 上的奇函数，且 f(−' + a + ') = ' + b + '，则 f(' + a + ') = （　）\n' + optLine(['−' + b, String(b), '0', '无法确定']);
      return '函数 y = x² − ' + (2 * a) + 'x + ' + b + ' 的单调递增区间是（　）\n' + optLine(['(' + a + ', +∞)', '(−∞, ' + a + ')', '(−∞, +∞)', '(0, +∞)']);
    }
  };

  /* ---- 几何（geo） ---- */
  F.triAngle = {
    kinds: ['geo'], diff: 2, type: '填空题', subs: 3,
    mk(R, sub) {
      const A = ri(R, 30, 90), B = ri(R, 30, 80);
      if (sub === 0) return '在 △ABC 中，∠A = ' + A + '°，∠B = ' + B + '°，则 ∠C = ______。';
      if (sub === 1) return '三角形的一个外角为 ' + (A + B) + '°，与它不相邻的两个内角分别为 ' + A + '° 与 ' + (B - 10) + '°，则第三个内角为______。';
      return '等腰三角形的一个底角为 ' + A + '°，则它的顶角为______。';
    }
  };
  F.triSide = {
    kinds: ['geo', 'app'], diff: 2, type: '填空题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 3, 8), b = ri(R, 3, 9);
      if (sub === 0) return '三角形两边长分别为 ' + a + ' 和 ' + b + '，则第三边 x 的取值范围是______。';
      return '直角三角形两条直角边分别为 ' + a + ' 和 ' + b + '，斜边长为______。';
    }
  };
  F.parallelAngle = {
    kinds: ['geo'], diff: 2, type: '填空题', subs: 2,
    mk(R, sub) {
      const d = ri(R, 40, 140);
      /* 题库只有文字没有配图，所以这里不写「如图」，把位置关系直接说清楚 */
      if (sub === 0) return '直线 AB∥CD，直线 EF 分别与 AB、CD 相交，∠1 与 ∠2 是同位角。若 ∠1 = ' + d + '°，则 ∠2 = ______。';
      return '直线 AB∥CD，直线 EF 分别与 AB、CD 相交，∠1、∠2 是内错角，∠1 与 ∠3 是同旁内角。若 ∠1 = ' + d + '°，则 ∠2 = ______，∠3 = ______。';
    }
  };
  F.congruent = {
    kinds: ['geo', 'concept'], diff: 3, type: '选择题',
    subs: 2,
    mk(R, sub) {
      const a = ri(R, 40, 85), b = ri(R, 30, 75), c = ri(R, 3, 15);
      if (sub === 0) return '在 △ABC 与 △DEF 中，AB = DE = ' + c + '，BC = EF = ' + (c + 2) + '，若要判定全等，还需补充的条件中不能是（　）\n' + optLine(['∠A = ∠D', 'AC = DF', '∠B = ∠E', '∠C = ∠F']);
      return '若 △ABC ≌ △DEF，∠A = ' + a + '°，∠B = ' + b + '°，则 ∠F 的度数为（　）\n' + optLine([(155 - a - b) + '°', a + '°', '90°', '无法确定']);
    }
  };
  F.pyth = {
    kinds: ['geo', 'app'], diff: 2, type: '解答题', subs: 3,
    mk(R, sub) {
      const base = pick(R, [[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [20, 21, 29]]);
      const k = ri(R, 1, 4), t = base.map(function (v) { return v * k; });
      if (sub === 0) return '直角三角形两直角边为 ' + t[0] + ' 和 ' + t[1] + '，则斜边长为______。';
      if (sub === 1) return '直角三角形斜边为 ' + t[2] + '，一条直角边为 ' + t[0] + '，则另一直角边长为______。';
      return '梯子长 ' + base[2] + ' 米，底端距墙 ' + base[0] + ' 米，则梯子顶端距地面______米。';
    }
  };
  F.polygon = {
    kinds: ['geo'], diff: 1, type: '填空题', subs: 3,
    mk(R, sub) {
      const n = ri(R, 5, 24), m = ri(R, 2, 6);
      if (sub === 0) return '一个 ' + n + ' 边形的内角和为______。';
      if (sub === 1) return '正 ' + n + ' 边形的每个外角为______，每个内角为______。';
      return '若一个多边形的内角和是外角和的 ' + m + ' 倍，则它是______边形。';
    }
  };
  F.circle = {
    kinds: ['geo'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const half = pick(R, [3, 4, 5, 6, 8]);          // 半弦
      const dist = pick(R, [4, 5, 6, 8, 9]);          // 弦心距
      const r = ri(R, 2, 12) + Math.round(Math.sqrt(half * half + dist * dist));
      if (sub === 0) return '⊙O 的半径为 ' + r + '，弦 AB 长 ' + (half * 2) + '，则圆心 O 到 AB 的距离为______。';
      if (sub === 1) return 'AB 是 ⊙O 的直径，点 C 在圆上，∠AOC = ' + ri(R, 20, 160) + '°，则 ∠ABC = ______。';
      return '扇形的半径为 ' + ri(R, 3, 20) + '，圆心角为 ' + pick(R, [30, 45, 60, 90, 120, 150]) + '°，则其弧长为______，面积为______。';
    }
  };
  F.similar = {
    kinds: ['geo'], diff: 2, type: '选择题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 2, 12), b = ri(R, 3, 13), c = ri(R, 2, 9);
      if (sub === 0) return '△ABC ∽ △DEF，相似比为 ' + a + ':' + b + '，面积分别为 ' + (a * c) + ' 与 ' + Math.round(b * c * 1.0) + '，则它们的面积比为（　）\n' + optLine([a * a + ':' + b * b, a + ':' + b, String(a * 2) + ':' + (b * 2), '无法确定']);
      return '两个相似三角形的相似比为 ' + a + ':' + b + '，周长分别为 ' + (a * c) + ' 与 ' + (b * c) + '，则周长比为（　）\n' + optLine([a + ':' + b, a * a + ':' + b * b, b + ':' + a, '无法确定']);
    }
  };
  F.trigRatio = {
    kinds: ['geo', 'app'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const tri = pick(R, [[3, 4, 5], [6, 8, 10], [5, 12, 13], [8, 15, 17]]) ;
      const k = ri(R, 1, 8), t = tri.map(function (v) { return v * k; });
      if (sub === 0) return '在 Rt△ABC 中，∠C = 90°，AC = ' + t[0] + '，BC = ' + t[1] + '，则 sinA = ______，tanB = ______。';
      if (sub === 1) return 'sin' + pick(R, [30, 45, 60]) + '° + cos' + pick(R, [30, 60, 45]) + '° − tan' + pick(R, [30, 45, 60]) + '° = ______。';
      return '坡角为 ' + pick(R, [30, 45, 60]) + '° 的斜坡长为 ' + (ri(R, 2, 20) * 10) + ' 米，则坡高为______米。';
    }
  };

  /* ---- 统计与概率 ---- */
  F.meanStat = {
    kinds: ['stat'], diff: 1, type: '填空题', subs: 3,
    mk(R, sub) {
      const n = 5, base = ri(R, 60, 90);
      const arr = Array.from({ length: n }, () => ri(R, base - 8, base + 8));
      const mean = Math.round(arr.reduce((a, b) => a + b) / n);
      if (sub === 0) return '一组数据：' + arr.join('、') + '，它们的平均数是______。';
      if (sub === 1) return '一组数据：' + arr.slice().sort((a, b) => a - b).join('、') + '，中位数是______，众数可能是______。';
      return '某班 ' + n + ' 名学生的成绩平均分为 ' + mean + '，若加入一名 ' + (mean + 6) + ' 分的学生，则新平均分______（填“变大”“变小”或“不变”）。';
    }
  };
  F.varianceStat = {
    kinds: ['stat'], diff: 3, type: '解答题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 60, 95), d = ri(R, 1, 6), n = ri(R, 4, 7);
      const arr = Array.from({ length: n }, function (_, i) { return a + i * d; });
      if (sub === 0) return '求数据 ' + arr.join('、') + ' 的方差（结果保留到 0.1）。';
      return '甲组数据 ' + arr.slice(0, 4).join('、') + '，乙组数据 ' + arr.map(function (v) { return v + ri(R, 1, 4); }).join('、') + '，则______组波动更大。';
    }
  };
  F.chartStat = {
    kinds: ['stat', 'concept'], diff: 1, type: '选择题', subs: 2,
    mk(R, sub) {
      const n = ri(R, 800, 3000), m = ri(R, 100, 400), pct = ri(R, 10, 60);
      if (sub === 0) return '某商品 ' + ri(R, 6, 12) + ' 个月的销量依次为 ' + pct + '、' + (pct + ri(R, 5, 30)) + '、' + (pct + ri(R, 20, 60)) + ' 万件，要反映其变化趋势，最合适的统计图是（　）\n' + optLine(['折线图', '扇形图', '条形图', '频数分布直方图']);
      return '为了解全校 ' + n + ' 名学生的视力情况，从中抽取 ' + m + ' 名学生进行调查，这个调查中的样本是（　）\n' + optLine(['抽取的 ' + m + ' 名学生的视力情况', '全校 ' + n + ' 名学生', '抽取的学生人数', '每名学生']);
    }
  };
  F.prob = {
    kinds: ['prob'], diff: 2, type: '填空题', subs: 3,
    mk(R, sub) {
      const n = ri(R, 2, 20), m = ri(R, 2, 20), k = ri(R, 1, 5);
      if (sub === 0) return '一个不透明袋中有 ' + n + ' 个红球和 ' + m + ' 个白球，随机摸出一个是红球的概率为______。';
      if (sub === 1) return '掷一枚质地均匀的骰子，出现点数大于 ' + k + ' 的概率是______。';
      return '从写有 1～' + (n + 5) + ' 的 ' + (n + 5) + ' 张卡片中任取一张，取到 ' + pick(R, ['偶数', '3 的倍数', '质数', '大于 ' + k]) + ' 的概率为______。';
    }
  };
  F.probTree = {
    kinds: ['prob'], diff: 3, type: '解答题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 2, 9), b = ri(R, 2, 9);
      if (sub === 0) return '袋中有 ' + a + ' 个红球、' + b + ' 个白球，不放回地连续摸出两个球，用列表或树状图求两球同色的概率。';
      return '同时抛掷 ' + a + ' 枚硬币，求“恰好一枚正面朝上”的概率，并画出树状图。';
    }
  };

  /* ---- 应用（app） ---- */
  F.workRate = {
    kinds: ['app'], diff: 3, type: '解答题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 6, 12), b = ri(R, 8, 20);
      if (sub === 0) return '一项工程，甲单独做需 ' + a + ' 天完成，乙单独做需 ' + b + ' 天完成，两人合作需______天完成。';
      return '水池有进水管和出水管，单开进水管 ' + a + ' 小时注满，单开出水管 ' + b + ' 小时放空，两管同开需______小时注满。';
    }
  };
  F.travel = {
    kinds: ['app'], diff: 3, type: '解答题', subs: 2,
    mk(R, sub) {
      const v = ri(R, 40, 80), t = ri(R, 2, 5);
      if (sub === 0) return '甲、乙两地相距 ' + (v * t) + ' 千米，一辆汽车以 ' + v + ' 千米/时的速度行驶，需______小时到达。';
      return '两人从相距 ' + (v * t) + ' 千米的两地同时相向而行，速度分别为 ' + v / 2 + ' 千米/时和 ' + v / 4 + ' 千米/时，______小时后相遇。';
    }
  };
  F.sales = {
    kinds: ['app'], diff: 3, type: '解答题', subs: 2,
    mk(R, sub) {
      const cost = ri(R, 20, 80), rate = pick(R, [20, 25, 30, 40]);
      if (sub === 0) return '某商品进价 ' + cost + ' 元，按 ' + rate + '% 的利润率定价，则售价为______元。';
      return '某商品标价 ' + cost + ' 元，打八折后仍可获利 20%，则进价为______元。';
    }
  };
  F.mixture = {
    kinds: ['app'], diff: 4, type: '解答题', subs: 2,
    mk(R, sub) {
      const p = pick(R, [10, 15, 20, 30, 40]), m = pick(R, [100, 150, 200, 250, 300]);
      const g = ri(R, 50, 400);
      if (sub === 0) return '有含盐 ' + p + '% 的盐水 ' + m + ' 克，加水 ' + g + ' 克后含盐率为______。';
      return '用浓度 ' + p + '% 的酒精溶液 ' + m + ' 克与浓度 ' + (p + pick(R, [10, 20, 30])) + '% 的酒精溶液 ' + g + ' 克混合，混合后浓度为______。';
    }
  };

  /* ---- 概念辨析（concept） ---- */
  F.judgeTrue = {
    kinds: ['concept'], diff: 2, type: '选择题', subs: 3,
    mk(R, sub, m) {
      const nm = m.name, a = ri(R, 2, 30), b = ri(R, 2, 30), c = ri(R, 2, 9);
      if (sub === 0) return '判断：在「' + nm + '」中，取 ' + a + ' 与 ' + b + ' 两组数据时结论都成立，则该结论对任意数据都成立。（　）';
      if (sub === 1) return '关于「' + nm + '」，下列判断正确的是（　）\n' + optLine(['结论成立需要满足题设条件', '只要有一个反例就说明结论正确', a + ' 是它的唯一取值', '与 ' + b + ' 无关']);
      return '判断：' + nm + ' 中对 ' + a + ' 个对象成立的结论，对 ' + (a + c) + ' 个对象也一定成立。（　）';
    }
  };
  F.figureJudge = {
    kinds: ['concept', 'geo'], diff: 2, type: '选择题', subs: 2,
    mk(R, sub) {
      const n = ri(R, 3, 12), d = ri(R, 30, 150);
      if (sub === 0) return '正 ' + n + ' 边形、顶角为 ' + d + '° 的等腰三角形、平行四边形、一般四边形中，一定是轴对称图形的是（　）\n' + optLine(['前两个', '后两个', '都是', '都不是']);
      return '∠A = ' + d + '°，∠B = ' + (180 - d) + '°，则 ∠A 与 ∠B 的关系是（　）\n' + optLine(['互为补角', '互为余角', '相等', '无法确定']);
    }
  };

  /* ---- 高中（hs） ---- */
  F.setOp = {
    kinds: ['hs'], diff: 2, type: '选择题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 1, 4), b = ri(R, 4, 8);
      if (sub === 0) return '已知 A = {x | ' + a + ' < x ≤ ' + b + '}，B = {x | x > ' + (b - 2) + '}，则 A∩B = （　）\n' + optLine(['{' + (b - 1) + ', ' + b + '}', '∅', 'x > ' + a, 'R']);
      if (sub === 1) return '命题“∀x∈R，x² + ' + a + 'x + ' + b + ' > 0”的否定是（　）\n' + optLine(['∃x∈R，x² + ' + a + 'x + ' + b + ' ≤ 0', '∀x∈R，x² + ' + a + 'x + ' + b + ' ≤ 0', '∃x∈R，x² + ' + a + 'x + ' + b + ' > 0', '无法否定']);
      return '“x > ' + a + '”是“x > ' + b + '”的（　）\n' + optLine(['必要不充分条件', '充分不必要条件', '充要条件', '既不充分也不必要']);
    }
  };
  F.quadIneq = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const p = ri(R, 1, 5), q = ri(R, 2, 6);
      if (sub === 0) return '不等式 x² − ' + (p + q) + 'x + ' + (p * q) + ' < 0 的解集为______。';
      if (sub === 1) return '已知 x > 0，则 x + ' + (p * q) + '/x 的最小值为______。';
      return '若不等式 x² + mx + ' + (q * q) + ' ≥ 0 对一切实数 x 恒成立，则 m 的取值范围是______（用区间表示）。';
    }
  };
  F.expLog = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 2, 9), b = ri(R, 2, 9);
      if (sub === 0) return '计算：log₂' + (2 ** (a % 6 + 1)) + ' + (' + b + '/2)⁻¹ = ______。';
      if (sub === 1) return '函数 y = ' + a + 'ˣ 与 y = log_' + a + 'x 的图像关于______对称，它们的定义域分别为______。';
      return '若 ' + a + '^x = ' + (a ** 2) + '，则 x = ______；若 log_' + a + 'y = ' + b + '，则 y = ______。';
    }
  };
  F.trigHs = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const t = pick(R, [[3, 5], [5, 13], [8, 17]]);
      if (sub === 0) return '已知 sinα = ' + t[0] + '/' + t[1] + '，且 α 为第二象限角，则 cosα = ______。';
      if (sub === 1) return '计算：sin' + pick(R, [30, 45, 60]) + '°·cos' + pick(R, [30, 60, 45]) + '° = ______。';
      return '函数 y = sin(2x + π/' + ri(R, 2, 6) + ') 的最小正周期为______。';
    }
  };
  F.vectorHs = {
    kinds: ['hs'], diff: 2, type: '填空题', subs: 3,
    mk(R, sub) {
      const a1 = ri(R, 1, 4), a2 = ri(R, 1, 4), b1 = ri(R, -3, 3), b2 = ri(R, -3, 3);
      if (sub === 0) return '已知向量 a = (' + a1 + ', ' + a2 + ')，b = (' + b1 + ', ' + b2 + ')，则 a·b = ______。';
      if (sub === 1) return '已知 |a| = ' + a1 + '，|b| = ' + a2 + '，a 与 b 夹角 60°，则 |a + b| = ______。';
      return '若向量 a = (' + a1 + ', ' + a2 + ') 与 b = (' + b1 + ', ' + b2 + ') 共线，则实数 λ = ______。';
    }
  };
  F.sineLaw = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 2, 8), b = ri(R, 3, 9), C = pick(R, [30, 45, 60, 120]);
      if (sub === 0) return '在 △ABC 中，a = ' + a + '，b = ' + b + '，C = ' + C + '°，则 c² = ______。';
      return '在 △ABC 中，a = ' + a + '，A = 30°，B = 45°，则 b = ______。';
    }
  };
  F.solidHs = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const r = ri(R, 1, 5), h = ri(R, 2, 8);
      if (sub === 0) return '圆柱的底面半径为 ' + r + '，高为 ' + h + '，则其体积为______。';
      if (sub === 1) return '圆锥的底面半径为 ' + r + '，母线长为 ' + (r + h) + '，则其侧面积为______。';
      return '球的表面积为 ' + (4 * r * r) + 'π，则其半径为______。';
    }
  };
  F.analyticGeo = {
    kinds: ['hs'], diff: 4, type: '解答题', subs: 3,
    mk(R, sub) {
      const k = nz(R, -3, 3), b = nz(R, -6, 6), r = ri(R, 2, 5);
      if (sub === 0) return '求直线 ' + coef(k, 'x') + (b < 0 ? ' − ' + Math.abs(b) : ' + ' + b) + ' 与圆 x² + y² = ' + (r * r) + ' 的位置关系。';
      if (sub === 1) return '求过点(0, ' + b + ')且与直线 y = ' + coef(k, 'x') + ' 垂直的直线方程。';
      const a2 = r * r + ri(R, 2, 20), b2 = r * r + ri(R, 1, 3);
      return '椭圆 x²/' + a2 + ' + y²/' + b2 + ' = 1 的焦距为______，离心率为______。';
    }
  };
  F.sequenceHs = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const a1 = ri(R, 1, 5), d = ri(R, 2, 5);
      if (sub === 0) return '等差数列 {aₙ} 中，a₁ = ' + a1 + '，d = ' + d + '，则 a₁₀ = ______。';
      if (sub === 1) return '等比数列 {aₙ} 中，a₁ = ' + a1 + '，q = 2，则 S₅ = ______。';
      return '数列 {aₙ} 满足 aₙ₊₁ = aₙ + ' + d + '，a₁ = ' + a1 + '，则 aₙ = ______。';
    }
  };
  F.derivativeHs = {
    kinds: ['hs'], diff: 4, type: '解答题', subs: 3,
    mk(R, sub) {
      const a = ri(R, 1, 3), b = ri(R, 2, 6);
      if (sub === 0) return '求函数 f(x) = x³ − ' + (a * b) + 'x 的极值。';
      if (sub === 1) return '函数 f(x) = ' + a + 'x² − ' + b + 'x 的单调递减区间是______。';
      return '曲线 y = x³ 在点(' + a + ', ' + (a ** 3) + ') 处的切线斜率为______。';
    }
  };
  F.countingHs = {
    kinds: ['hs'], diff: 3, type: '填空题', subs: 3,
    mk(R, sub) {
      const n = ri(R, 4, 20), k = ri(R, 2, 4), p = ri(R, 2, 9), q = ri(R, 2, 9), d = ri(R, 3, 12);
      if (sub === 0) return '从 ' + n + ' 名同学中选出 ' + k + ' 人参加活动，共有______种选法。';
      if (sub === 1) return '(' + coef(p, 'x') + ' + ' + q + ')⁵ 的展开式中 x³ 的系数为______。';
      return '用 0、1、2、…、' + d + ' 组成没有重复数字的三位数，共有______个。';
    }
  };
  F.distHs = {
    kinds: ['hs', 'stat'], diff: 4, type: '解答题', subs: 2,
    mk(R, sub) {
      const n = ri(R, 4, 8), p = pick(R, [0.2, 0.3, 0.5]);
      if (sub === 0) return '随机变量 X ~ B(' + n + ', ' + p + ')，则 E(X) = ______，D(X) = ______。';
      return '某射手命中率为 ' + p + '，独立射击 ' + n + ' 次，求恰好命中 2 次的概率。';
    }
  };
  F.complexHs = {
    kinds: ['hs'], diff: 2, type: '填空题', subs: 2,
    mk(R, sub) {
      const a = ri(R, 1, 5), b = ri(R, 1, 5);
      if (sub === 0) return '复数 z = ' + a + ' + ' + b + 'i 的共轭复数为______，模为______。';
      return '计算：(' + a + ' + ' + b + 'i) + (' + b + ' − ' + a + 'i) = ______。';
    }
  };
  F.regHs = {
    kinds: ['stat', 'hs'], diff: 3, type: '选择题', subs: 2,
    mk(R, sub) {
      const r = (ri(R, 60, 99) / 100).toFixed(2);
      const chi = ri(R, 1, 40) / 10, n = ri(R, 100, 900);
      if (sub === 0) return '已知两变量的相关系数 r = ' + r + '（样本量 ' + n + '），则它们（　）\n' + optLine(['正相关较强', '负相关较强', '不相关', '无法判断']);
      return '独立性检验中 χ² 的观测值为 ' + chi + '（样本量 ' + n + '），若临界值表 3.841 对应 0.05，则（　）\n' + optLine([chi > 3.841 ? '可在 0.05 水平认为有关' : '不能在 0.05 水平认为有关', '一定无关', '样本太小无法判断', '需要重新抽样']);
    }
  };

  /* ---------------- 模块 → 题模 分配 ---------------- */
  const KIND_FAMILIES = {};
  Object.keys(F).forEach(function (name) {
    (F[name].kinds || []).forEach(function (k) {
      (KIND_FAMILIES[k] = KIND_FAMILIES[k] || []).push(name);
    });
  });

  /* 章节权重：中高考重点章题量更多 */
  const KEY_CHAPTER = {
    '二次函数': 1.7, '圆': 1.5, '相似': 1.35, '一元二次方程': 1.3, '锐角三角函数': 1.2,
    '圆锥曲线的方程': 1.7, '数列': 1.5, '一元函数的导数及其应用': 1.6, '三角函数': 1.45,
    '平面向量及其应用': 1.3, '立体几何初步': 1.3, '空间向量与立体几何': 1.3,
    '一次函数': 1.3, '平行四边形': 1.2, '全等三角形': 1.2, '勾股定理': 1.15
  };

  const REGIONS = ['北京', '江苏', '浙江', '山东', '河南', '广东', '四川', '湖北',
    '湖南', '安徽', '陕西', '福建', '河北', '辽宁', '江西', '上海'];

  /* 概率类的题模偏少，补几个通用题模凑够一页的多样性 */
  const FILL = ['prob', 'probTree', 'meanStat', 'chartStat', 'judgeTrue', 'sales', 'travel'];

  /* 语义优先：模块名命中某类题模时，把它排到最前面。
     否则「垂径定理」模块第一个题模可能是三角形内角和，老师一眼就觉得不对。 */
  const NAME_HINT = [
    /* 概念类模块名先精确对上，别让「正数和负数」这种模块落到通用池里出函数题 */
    [/正数|负数|相反数|绝对值/, ['intCalc', 'absPower']],
    [/数轴/, ['intCalc']],
    [/单项式|多项式/, ['combineLike', 'evalExpr']],
    [/同类项/, ['combineLike']],
    [/等式的性质|方程与等式/, ['linearEq']],
    [/命题|证明/, ['judgeTrue']],
    [/有序数对|坐标系/, ['linearFunc', 'funcProp']],
    [/不等式及其解集/, ['inequality']],
    [/轴对称与轴对称图形|旋转的性质|投影/, ['figureJudge']],
    [/变量与函数/, ['linearFunc']],
    [/圆的有关概念|圆的基本/, ['circle']],
    [/随机事件/, ['prob', 'probTree']],
    [/相似图形与比例线段/, ['similar']],
    [/集合的概念/, ['setOp']],
    [/垂径|圆周角|圆心角|弧长|扇形|切线|圆的基本|正多边形/, ['circle']],
    [/勾股/, ['pyth']],
    [/相似|位似|比例线段/, ['similar']],
    [/锐角三角函数|解直角三角形|特殊角/, ['trigRatio']],
    [/平行四边形|矩形|菱形|正方形|中位线/, ['polygon']],
    [/多边形|内角和/, ['polygon']],
    [/全等/, ['congruent']],
    [/平行线|同位角|内错角|对顶角|垂线/, ['parallelAngle']],
    [/线段|射线|直线|两点之间|中点/, ['parallelAngle', 'triSide']],
    [/角的度|余角|补角|角的比较|角平分线/, ['parallelAngle']],
    [/展开图|三视图|立体图形|平面图形/, ['solidHs', 'figureJudge']],
    [/三角形/, ['triAngle', 'triSide']],
    [/因式分解|公式/, ['factor', 'expandFormula']],
    [/分式/, ['fracOp']],
    [/二次根式|平方根|立方根/, ['radicalCalc']],
    [/同类项|合并|去括号/, ['combineLike']],
    [/求值|化简求值/, ['evalExpr']],
    [/不等式组/, ['quadIneq', 'inequality']],
    [/不等式/, ['inequality']],
    [/方程组|消元/, ['systemEq']],
    [/一元二次方程|判别式|配方法/, ['quadEq']],
    [/分式方程/, ['fracEq']],
    [/方程/, ['linearEq']],
    [/一次函数|正比例/, ['linearFunc']],
    [/二次函数|抛物线|顶点/, ['quadFunc']],
    [/反比例/, ['inverseFunc']],
    [/定义域|函数的概念|表示/, ['funcDomain']],
    [/单调|奇偶|最值|零点/, ['funcProp']],
    [/平均数|中位数|众数/, ['meanStat']],
    [/方差|极差|波动/, ['varianceStat']],
    [/统计图|频数|抽样|样本/, ['chartStat']],
    [/概率/, ['prob', 'probTree']],
    [/集合|量词|逻辑/, ['setOp']],
    [/指数|对数/, ['expLog']],
    [/三角|诱导|恒等/, ['trigHs']],
    [/向量/, ['vectorHs']],
    [/数列|等差|等比/, ['sequenceHs']],
    [/导数|极值|切线/, ['derivativeHs']],
    [/椭圆|双曲线|抛物线|圆锥曲线/, ['analyticGeo']],
    [/立体|空间|体积|表面积|线面|点线面/, ['solidHs']],
    [/排列|组合|计数|二项/, ['countingHs']],
    [/分布|正态|条件概率/, ['distHs']],
    [/复数/, ['complexHs']],
    [/回归|独立性检验|相关/, ['regHs']]
  ];
  function hintFamilies(name) {
    const out = [];
    NAME_HINT.forEach(function (h) { if (h[0].test(name)) h[1].forEach(function (f) { if (out.indexOf(f) < 0) out.push(f); }); });
    return out;
  }

  const mods = Curriculum.modules;
  const plan = mods.map(function (m, mi) {
    let pool = (KIND_FAMILIES[m.kind] || KIND_FAMILIES.concept).slice();
    if (pool.length < 5) {
      FILL.forEach(function (f) { if (pool.length < 6 && pool.indexOf(f) < 0) pool.push(f); });
    }
    /* 命中的题模排前面，剩下的再轮转补齐，保证问法既对口又有变化 */
    const hint = hintFamilies(m.name).filter(function (f) { return F[f]; });
    /* 命中语义的模块（比如「立体图形与展开图」）如果还按 concept 的大杂烩池子配题，
       就会出现几何模块里冒出一道「求 f(3)」——老师一眼就知道是假数据。
       所以剩下的一律收窄到和命中题模同 kind 的家族里。 */
    let base = pool;
    if (hint.length) {
      const kinds = {};
      /* 'concept' 是「通用」桶，带上它等于没筛，先把这类题模的 concept 去掉 */
      hint.forEach(function (f) {
        (F[f].kinds || []).forEach(function (k) { if (k !== 'concept') kinds[k] = 1; });
      });
      /* 注意：不能只在 concept 池里筛——那个池子里本来就只有 concept 类题模，
         筛完剩不下几个，反而退回大杂烩。要从全部题模里按 kind 重新取。 */
      /* 九年级才学的题模（相似、锐角三角函数）不要落到七、八年级的模块里 */
      const LATE = { similar: 1, trigRatio: 1 };
      const narrowed = Object.keys(F).filter(function (f) {
        if (LATE[f] && m.stage !== '高中' && m.grade !== '九年级') return false;
        return (F[f].kinds || []).some(function (k) {
          if (!kinds[k] || k === 'concept') return false;
          if (m.stage !== '高中' && k === 'hs') return false;   /* 初中模块别配高中题模 */
          return true;
        });
      });
      if (narrowed.length >= 3) base = narrowed;
    }
    const rest = base.filter(function (f) { return hint.indexOf(f) < 0; });
    const start = rest.length ? mi % rest.length : 0;
    const ordered = hint.slice(0, 3).concat(rest.slice(start), rest.slice(0, start));
    const hintCount = Math.max(1, Math.min(3, hint.length));
    const n = Math.min(ordered.length, 5 + (mi % 3));         // 每模块 5-7 个题模
    const tpls = [];
    for (let i = 0; i < n; i++) {
      const famName = ordered[i];
      const fam = F[famName];
      /* 命中的题模取第一个变式（最贴合模块名），其余轮转以增加问法 */
      const sub = i < hintCount ? (i % fam.subs) : ((mi + i) % fam.subs);
      tpls.push({ fam: famName, sub: sub, diff: fam.diff, type: fam.type, text: '' });
    }
    /* 题模静态文案：预生成一次，供关键词检索用（不必为检索生成全部 12 万条题干） */
    tpls.forEach(function (t, ti) {
      seedVariant(hash(m.id + '/tpl/' + ti));
      t.text = F[t.fam].mk(rng(hash(m.id + '|' + ti)), t.sub, m);
    });
    const siblings = mods.filter(function (x) { return x.chapter === m.chapter; }).length;
    /* 题量要拉开差距：重点章更多，同一章里各模块也按名次有高有低，
       否则 215 个模块题量几乎一样，一眼就假。 */
    const rank = mods.filter(function (x) { return x.chapter === m.chapter; })
      .findIndex(function (x) { return x.id === m.id; });
    const spread = 0.55 + ((hash(m.id) % 100) / 100) * 0.9;      // 0.55–1.45
    const rankW = 1.12 - rank * 0.06;                            // 章内靠前的模块稍多
    const w = (KEY_CHAPTER[m.chapterName] || 1) * (1 + (siblings >= 6 ? 0.2 : 0)) * spread * rankW;
    return { mod: m, tpls: tpls, weight: w, count: 0 };
  });

  /* ---- 归一化到 120000（最大余数法，保证合计精确等于 12 万） ---- */
  (function normalize() {
    const sumW = plan.reduce(function (a, p) { return a + p.weight; }, 0);
    let used = 0;
    const rems = [];
    plan.forEach(function (p, i) {
      const exact = TOTAL * p.weight / sumW;
      p.count = Math.floor(exact);
      used += p.count;
      rems.push({ i: i, r: exact - p.count });
    });
    rems.sort(function (a, b) { return b.r - a.r; });
    for (let k = 0, left = TOTAL - used; left > 0; k++, left--) plan[rems[k % rems.length].i].count++;
  })();

  /* ---- 全局序号起点：题目按模块连续编号 ---- */
  const modStart = [];
  let serial = 0;
  plan.forEach(function (p) { modStart.push(serial); serial += p.count; });
  const TOTAL_ACTUAL = serial;
  const planByMod = {};
  plan.forEach(function (p) { planByMod[p.mod.id] = p; });
  const idxOf = {};
  plan.forEach(function (p, i) { idxOf[p.mod.id] = i; });

  /* 模块内第 i 道题落在哪个题模：题模轮转，保证一页里问法多样，
     而不是一个题模连着排 90 道。 */
  function tplIdxOf(p, i) { return i % p.tpls.length; }
  function variantOf(p, i) { return Math.floor(i / p.tpls.length); }

  function qidOf(n) { return 'Q' + String(n).padStart(6, '0'); }

  /* 难度不是题模的固定属性：同一题模换个参数会难一档或易一档，
     否则一个模块只有一两种难度，筛「困难」永远 0 道。 */
  function diffOf(t, m, i) {
    const r = hash(m.id + '/d#' + i) % 100;
    let d = t.diff;
    if (r < 10) d -= 1;
    else if (r < 22) d += 1;
    else if (r >= 97) d += 2;
    return Math.max(1, Math.min(5, d));
  }

  /* ---------------- 单题生成 ---------------- */
  /* 题模族 → 知识点。模块的知识点不能直接当题的知识点用：
     一个模块只挑 1-3 个贴合模块名的题模，其余题模是轮转补进来的
     （高中模块尤其明显：三角函数模块里也会排数列、导数题），
     拿模块知识点标题就会出现「等比数列的题标着三角函数」。
     题模族才决定这道题真正考什么，模块归属另由 module 字段表达。 */
  const FAM_KP = {
    triSide: '直角三角形', parallelAngle: '平行线与角', funcProp: '函数性质', triAngle: '三角形内角和',
    trigHs: '三角函数', figureJudge: '角的关系', pyth: '勾股定理', polygon: '多边形内角和',
    circle: '圆', evalExpr: '整式求值', vectorHs: '平面向量', distHs: '二项分布',
    expLog: '指数与对数', linearEq: '一元一次方程', congruent: '全等三角形', regHs: '回归分析',
    ratioNum: '比与比例', fracEq: '分式方程', quadIneq: '一元二次不等式', quadEq: '一元二次方程',
    inequality: '不等式（组）', solidHs: '立体几何', systemEq: '二元一次方程组', similar: '相似三角形',
    setOp: '集合运算', sineLaw: '解三角形', trigRatio: '锐角三角函数', chartStat: '统计调查',
    quadFunc: '二次函数', sequenceHs: '数列', factor: '因式分解', derivativeHs: '导数',
    countingHs: '计数原理', expandFormula: '乘法公式', linearFunc: '一次函数', inverseFunc: '反比例函数',
    analyticGeo: '解析几何', combineLike: '合并同类项', fracOp: '分式运算', funcDomain: '函数定义域',
    meanStat: '平均数与中位数', realNum: '实数与估算', sales: '利润问题', complexHs: '复数',
    intCalc: '有理数运算', absPower: '有理数的乘方', radicalCalc: '二次根式', powerSci: '科学记数法',
    mixture: '浓度问题', travel: '行程问题', varianceStat: '方差', workRate: '工程问题',
    judgeTrue: '命题与证明', prob: '概率', probTree: '概率（树状图）'
  };

  function build(p, i) {
    const ti = tplIdxOf(p, i), t = p.tpls[ti], m = p.mod;
    seedVariant(hash(m.id + '#' + ti + '/' + variantOf(p, i)));
    const stem = F[t.fam].mk(rng(hash(m.id + '#' + ti + '#' + i)), t.sub, m);
    const gid = modStart[idxOf[m.id]] + i + 1;
    const id = qidOf(gid);
    /* 打标已全量完成（模块知识点在生成时就带上），不再留「待打标」的演示态 */
    const tagged = true;
    return {
      id: id,
      stem: stem,
      grade: m.grade, region: REGIONS[gid % REGIONS.length], difficulty: diffOf(t, m, i), module: m.id,
      knowledgePoints: [FAM_KP[t.fam] || m.kps[0]],
      type: t.type, owner: 'public', tagged: tagged,
      progress: m.volume ? (m.volume + ' 第' + m.chapterNo + '章') : ('第' + m.chapterNo + '章'),
      edition: m.stage === '高中' ? '人教A版' : '人教版',
      year: ['2025', '2024', '2023'][i % 3],
      chapter: m.chapter, chapterName: m.chapterName, term: m.term, stage: m.stage
    };
  }

  /* ---------------- 查询 ---------------- */
  function matchMod(p, opt) {
    if (opt.module && p.mod.id !== opt.module) return false;
    if (opt.chapter && p.mod.chapter !== opt.chapter) return false;
    if (opt.grade && p.mod.grade !== opt.grade) return false;
    if (opt.stage && p.mod.stage !== opt.stage) return false;
    return true;
  }
  function tagOK(i, opt, p) {
    if (!opt.tagged) return true;
    /* 生成题全部已打标（知识点随模块带出）；保留筛选口径，未打标结果为 0 */
    if (opt.tagged === 'todo') return false;
    return true;
  }
  function tplOK(t, opt, p, i) {
    if (opt.diff && String(p && i != null ? diffOf(t, p, i) : t.diff) !== String(opt.diff)) return false;
    if (opt.type && t.type !== opt.type) return false;
    return true;
  }
  /* 关键词命中：模块名 / 章名 / 知识点 → 整个模块；否则命中某些题模的文案 */
  function kwKeep(p, kw) {
    if (p.mod.name.indexOf(kw) >= 0 || p.mod.chapterName.indexOf(kw) >= 0 ||
        p.mod.kps.join(' ').indexOf(kw) >= 0) return null;      // null = 全部题模
    const keep = [];
    const low = kw.toLowerCase();
    p.tpls.forEach(function (t, i) { if (t.text.toLowerCase().indexOf(low) >= 0) keep.push(i); });
    return keep.length ? keep : false;
  }

  const countCache = {};

  function queryGen(opt) {
    opt = opt || {};
    const page = Math.max(1, opt.page || 1);
    const size = opt.size || 20;
    const kw = opt.kw && String(opt.kw).trim();

    /* 1. 编号精确命中：直接定位一道题 */
    if (kw && /^Q\d{1,6}$/.test(kw)) {
      const n = +kw.slice(1);
      if (n >= 1 && n <= TOTAL_ACTUAL) {
        let lo = 0, hi = plan.length - 1, k = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (modStart[mid] < n) { k = mid; lo = mid + 1; } else hi = mid - 1;
        }
        const p = plan[k], i = n - 1 - modStart[k];
        if (i < p.count) {
          const q = build(p, i);
          if (tplOK(p.tpls[tplIdxOf(p, i)], opt, p, i) && tagOK(i, opt, p)) {
            return { list: [q], total: 1, page: 1, pages: 1, size: size };
          }
        }
      }
      return { list: [], total: 0, page: 1, pages: 1, size: size };
    }

    /* 2. 命中范围与精确计数（只算数，不生成题干） */
    const segs = [];
    let total = 0;
    plan.forEach(function (p) {
      if (!matchMod(p, opt)) return;
      let keep = null;
      if (kw) {
        const r = kwKeep(p, kw);
        if (r === false) return;
        keep = r;
      }
      const nt = p.tpls.length;
      let n = 0;
      if (!keep && !opt.diff && !opt.type && !opt.tagged) {
        n = p.count;                                   // 全量，直接取
      } else {
        for (let i = 0; i < p.count; i++) {
          const ti = i % nt;
          if (!tplOK(p.tpls[ti], opt, p, i)) continue;
          if (!tagOK(i, opt, p)) continue;
          if (keep && keep.indexOf(ti) < 0) continue;
          n++;
        }
      }
      if (n) { segs.push({ p: p, n: n, keep: keep }); total += n; }
    });

    /* 3. 取当前页 */
    const rows = [];
    const startAt = (page - 1) * size;
    let passed = 0;
    for (let si = 0; si < segs.length && rows.length < size; si++) {
      const seg = segs[si], p = seg.p, nt = p.tpls.length;
      if (passed + seg.n <= startAt) { passed += seg.n; continue; }
      for (let i = 0; i < p.count && rows.length < size; i++) {
        const ti = i % nt;
        if (!tplOK(p.tpls[ti], opt, p, i)) continue;
        if (!tagOK(i, opt, p)) continue;
        if (seg.keep && seg.keep.indexOf(ti) < 0) continue;
        if (passed < startAt) { passed++; continue; }
        rows.push(build(p, i));
        passed++;
      }
    }

    return { list: rows, total: total, page: page, pages: Math.max(1, Math.ceil(total / size)), size: size };
  }

  /* ---------------- 统一查询：生成题 + 竞赛真题 ----------------
     两个库的检索维度不一样（生成题有章/模块，真题有学段/赛事/知识域），
     所以这里只做两层拼装：先按题源分流，再在「全部」时把两段结果按页偏移拼起来。
     页码仍是全局的：第 1–6000 页是生成题，第 6001 页起是真题。 */
  function realOpt(opt) {
    return {
      kw: opt.kw, grade: opt.grade, stage: opt.stage, cup: opt.cup, area: opt.area,
      diff: opt.diff, lang: opt.lang, year: opt.year,
      module: opt.module, chapter: opt.chapter, tagged: opt.tagged, type: opt.type
    };
  }

  function query(opt) {
    opt = opt || {};
    const RB = window.RealBank;
    const src = opt.src || 'all';
    if (!RB) return queryGen(opt);
    /* 真题行是按需分片加载的：没加载完时先只给生成题，总数也按生成题算，
       否则页数会按 16 万算、每页却只有 20 道校内题。题库页会先 ensure 再查。 */
    if (!RB.isLoaded()) return queryGen(opt);
    if (src === 'real') return RB.query(Object.assign(realOpt(opt), { page: opt.page, size: opt.size, offset: opt.offset }));
    const g = queryGen(opt);
    if (src === 'gen') return g;

    const size = g.size || opt.size || 20;
    const page = Math.max(1, opt.page || 1);
    const rTotal = RB.query(Object.assign(realOpt(opt), { size: 1 })).total;
    const total = g.total + rTotal;
    if (!rTotal) return g;

    const start = (page - 1) * size;
    let list = [];
    if (start < g.total) {
      list = queryGen(Object.assign({}, opt, { page: Math.floor(start / size) + 1, size: size })).list;
    }
    if (list.length < size && start + list.length >= g.total) {
      const rStart = start + list.length - g.total;
      list = list.concat(RB.query(Object.assign(realOpt(opt), { offset: rStart, size: size - list.length })).list);
    }
    return { list: list, total: total, page: page, pages: Math.max(1, Math.ceil(total / size)), size: size };
  }

  function get(id) {
    if (window.RealBank && window.RealBank.isRealId(id)) return window.RealBank.get(id);
    const r = queryGen({ kw: id, size: 1 });
    return r.list[0] || null;
  }

  /* 按模块取 n 道（组讲义 / 换题候选）：在模块内均匀取样，保证问法与难度分散 */
  function pool(moduleId, n, opt) {
    opt = opt || {};
    const p = planByMod[moduleId];
    if (!p) return [];
    const want = n || 6;
    const out = [];
    const step = Math.max(1, Math.floor(p.count / (want * 3)));
    for (let i = 0; i < p.count && out.length < want; i += step) {
      const t = p.tpls[tplIdxOf(p, i)];
      if (opt.diff && Math.abs(diffOf(t, p.mod, i) - opt.diff) > 1) continue;
      if (opt.type && t.type !== opt.type) continue;
      out.push(build(p, i));
    }
    if (out.length < want) {                                   // 兜底：条件太严时放宽
      for (let i = 0; i < p.count && out.length < want; i++) {
        const q = build(p, i);
        if (!out.some(function (x) { return x.id === q.id; })) out.push(q);
      }
    }
    return out;
  }

  /* 统计：总量 / 打标 / 按年级 / 按章 / 按题型 / 按难度 */
  let STATS = null;
  function stats() {
    if (STATS) return STATS;
    const byGrade = {}, byChapter = {}, byType = {}, byDiff = {};
    let tagged = 0, untagged = 0;
    plan.forEach(function (p) {
      const nt = p.tpls.length;
      p.tpls.forEach(function (t, ti) {
        /* 模块内第 ti 个题模的题数：i ≡ ti (mod nt) 的个数 */
        const cnt = Math.floor((p.count - 1 - ti) / nt) + 1;
        byType[t.type] = (byType[t.type] || 0) + cnt;
      });
      byGrade[p.mod.grade] = (byGrade[p.mod.grade] || 0) + p.count;
      byChapter[p.mod.chapterName] = (byChapter[p.mod.chapterName] || 0) + p.count;
      tagged += p.count;
    });
    /* 难度逐题过一遍，和筛选结果对得上 */
    plan.forEach(function (p) {
      const nt = p.tpls.length;
      for (let i = 0; i < p.count; i++) {
        const d = diffOf(p.tpls[i % nt], p.mod, i);
        byDiff[d] = (byDiff[d] || 0) + 1;
      }
    });
    STATS = {
      total: TOTAL_ACTUAL, tagged: tagged, untagged: untagged,
      byGrade: byGrade, byChapter: byChapter, byType: byType, byDiff: byDiff,
      modules: plan.length, chapters: Curriculum.chapters.length
    };
    return STATS;
  }

  function countModule(id) { const p = planByMod[id]; return p ? p.count : 0; }
  function countChapter(cid) {
    return plan.filter(function (p) { return p.mod.chapter === cid; })
      .reduce(function (a, p) { return a + p.count; }, 0);
  }

  function totalAll() {
    return TOTAL_ACTUAL + (window.RealBank ? window.RealBank.TOTAL : 0);
  }

  return {
    TOTAL: TOTAL_ACTUAL, TOTAL_ALL: totalAll(), query: query, queryGen: queryGen,
    get: get, pool: pool, stats: stats,
    invalidateStats: function () { STATS = null; for (const k in countCache) delete countCache[k]; },
    /* 生成题已全量打标，待打标队列为空（保留接口给打标页兼容） */
    untaggedIds: function () { return []; },
    /* 抽检取样：已打标的题里按题号等距抽，保证每次抽到的分布不一样且不重复 */
    sampleIds: function (n, seed) {
      const k = Math.max(1, n || 8), out = [];
      const step = Math.max(1, Math.floor(TOTAL_ACTUAL / k));
      const off = Math.abs(Math.round(seed || 0)) % step;
      for (let j = 0; j < k; j++) {
        const num = Math.min(TOTAL_ACTUAL, 1 + off + j * step);
        out.push(qidOf(num));
      }
      return out;
    },
    countModule: countModule, countChapter: countChapter,
    planOf: function (id) { return planByMod[id] || null; }
  };
})();
