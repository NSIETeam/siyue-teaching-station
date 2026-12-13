/* ============ 打标规则引擎（本地规则模拟 AI 打标） ============
   两类题都要有知识点：
   - 生成题（12 万道）本来就有模块知识点，不用这套规则；
   - 真题拆分题（1,448 道）来自老师讲义，平台只给学科/年级，没有知识点、没有难度，
     所以按「题干 + 讲次标题」里的关键词推断。OCR 题干里字符之间常被插了空格
     （「速 度」「s ﹣ t 图象」），匹配前先去掉所有空白。

   规则表按「先具体、后笼统」排：命中多条时按得分取前两条，得分相同取表里靠前的。
   同科命中加权，但跨科也保留——题干里的关键词比平台标注的学科更可信
   （未标注学科那 662 道里，物理题和小学题混在一起）。

   输出结构与真实模型一致：{knowledgePoints, confidence, needReview}。
   置信度低的（没命中任何规则，只能给「物理·综合」这类兜底）进人工复核队列。 */
window.TagRules = (function () {
  const RULES = [
    /* ---------- 物理 ---------- */
    { subj: '物理', re: /估测|刻度尺|长度和?时间|单位换算/, kps: ['长度和时间的测量'] },
    { subj: '物理', re: /速度|路程|匀速|平均速度|参照物|s\s*[-﹣－]\s*t/, kps: ['机械运动', '速度'] },
    { subj: '物理', re: /声|音调|响度|音色|超声波|回声|噪声/, kps: ['声现象'] },
    { subj: '物理', re: /反射|折射|平面镜|凸透镜|凹透镜|成像|光沿直线传播/, kps: ['光现象', '透镜及其应用'] },
    { subj: '物理', re: /温度计|熔化|凝固|汽化|液化|沸腾|升华|凝华/, kps: ['物态变化'] },
    { subj: '物理', re: /质量|密度|天平|量筒/, kps: ['质量与密度'] },
    { subj: '物理', re: /重力|摩擦力|弹力|二力平衡|牛顿|惯性/, kps: ['力', '运动和力'] },
    { subj: '物理', re: /压强|浮力|阿基米德|大气压|托里拆利|气压计|吸盘|吸管/, kps: ['压强', '浮力'] },
    { subj: '物理', re: /机械能|动能|势能|杠杆|滑轮|机械效率|做功/, kps: ['功和机械能', '简单机械'] },
    { subj: '物理', re: /电流|电压|电阻|欧姆|串联|并联|电路/, kps: ['电流和电路', '欧姆定律'] },
    { subj: '物理', re: /电功率|电能表|焦耳|电热/, kps: ['电功率'] },
    { subj: '物理', re: /磁场|电磁|螺线管|发电机|电动机/, kps: ['电与磁'] },
    { subj: '物理', re: /比热容|热量|内能|热值/, kps: ['内能'] },
    /* ---------- 数学：先具体 ---------- */
    { subj: '数学', re: /二次函数|抛物线|对称轴|顶点式/, kps: ['二次函数'] },
    { subj: '数学', re: /反比例/, kps: ['反比例函数'] },
    { subj: '数学', re: /一次函数|正比例函数/, kps: ['一次函数'] },
    { subj: '数学', re: /奇函数|偶函数|奇偶性|单调|定义域|值域|f\s*\(\s*[-x]/, kps: ['函数概念与性质'] },
    { subj: '数学', re: /对数|指数函数|幂函数|lg|ln/, kps: ['指数函数与对数函数'] },
    { subj: '数学', re: /等差|等比|数列/, kps: ['数列'] },
    { subj: '数学', re: /向量/, kps: ['平面向量'] },
    { subj: '数学', re: /导数|f\s*['′]\s*\(/, kps: ['导数及其应用'] },
    { subj: '数学', re: /集合|交集|并集|补集/, kps: ['集合与常用逻辑用语'] },
    { subj: '数学', re: /复数|虚数/, kps: ['复数'] },
    { subj: '数学', re: /椭圆|双曲线|准线/, kps: ['解析几何'] },
    { subj: '数学', re: /棱柱|棱锥|棱台|球的体积|立体几何/, kps: ['立体几何初步'] },
    { subj: '数学', re: /全等|SSS|SAS|ASA|AAS|HL/, kps: ['全等三角形'] },
    { subj: '数学', re: /相似|位似|比例线段/, kps: ['相似三角形'] },
    { subj: '数学', re: /圆|直径|弦|切线|圆周角|弧长|扇形/, kps: ['圆'] },
    { subj: '数学', re: /锐角三角|sin|cos|tan|仰角|俯角|坡度/, kps: ['锐角三角函数'] },
    { subj: '数学', re: /勾股/, kps: ['勾股定理'] },
    { subj: '数学', re: /平行四边形|矩形|菱形|正方形|梯形|多边形/, kps: ['四边形'] },
    { subj: '数学', re: /因式分解|分解因式|平方差|完全平方/, kps: ['因式分解'] },
    { subj: '数学', re: /分式|通分|约分/, kps: ['分式'] },
    { subj: '数学', re: /二次根式|根号|√|无理数|算术平方根/, kps: ['二次根式', '实数'] },
    { subj: '数学', re: /二元一次|方程组/, kps: ['二元一次方程组'] },
    { subj: '数学', re: /不等式|不等式组/, kps: ['不等式与不等式组'] },
    { subj: '数学', re: /一元一次方程|解方程/, kps: ['一元一次方程'] },
    { subj: '数学', re: /整式|单项式|多项式|合并同类项|去括号/, kps: ['整式'] },
    { subj: '数学', re: /轴对称|折叠|垂直平分线|对称图形/, kps: ['轴对称'] },
    { subj: '数学', re: /∠|角平分|余角|补角|方位角|度角/, kps: ['角'] },
    { subj: '数学', re: /平行线|同位角|内错角|同旁内角|相交线|对顶角|邻补角/, kps: ['相交线与平行线'] },
    { subj: '数学', re: /三角形|内角和|三边关系/, kps: ['三角形'] },
    { subj: '数学', re: /记作|零上|零下|高出|低于|收入|支出|向东|向西/, kps: ['正数和负数'] },
    { subj: '数学', re: /规律|数串|猜想/, kps: ['探索规律'] },
    { subj: '数学', re: /有理数|相反数|绝对值|数轴|正数和负数/, kps: ['有理数'] },
    { subj: '数学', re: /乘方|科学记数法|近似数/, kps: ['有理数的运算'] },
    { subj: '数学', re: /统计|平均数|中位数|众数|方差|频数|抽样|概率/, kps: ['统计与概率'] },
    { subj: '数学', re: /投影|三视图|展开图/, kps: ['投影与视图'] },
    /* ---------- 未标注：小学段（平台没有小学教材，只能按题型给） ---------- */
    { subj: '未标注', re: /整除|因数|倍数|质数|合数|公因数|公倍数|余数|奇数|偶数/, kps: ['因数与倍数'] },
    { subj: '未标注', re: /相向|相遇|追及|行完全程|千米|小时/, kps: ['行程问题'] },
    { subj: '未标注', re: /规律|数串|找规律/, kps: ['找规律'] },
    { subj: '未标注', re: /重量|代换|等于.*只|配比/, kps: ['等量代换'] },
    { subj: '未标注', re: /搭配|组合|排列|种不同|至少一种/, kps: ['搭配与组合'] },
    { subj: '未标注', re: /简便|速算|巧算|算式|计算/, kps: ['整数运算'] },
    { subj: '未标注', re: /分数|小数|百分数|比例|比的应用/, kps: ['分数与小数'] },
    { subj: '未标注', re: /面积|周长|体积|图形|三角形|正方形|长方形/, kps: ['图形与几何'] },
    { subj: '未标注', re: /应用题|工程|平均|和差|植树|年龄/, kps: ['应用题'] }
  ];

  const GENERIC = { '物理': '物理·综合', '数学': '数学·综合', '未标注': '综合' };
  const MAX_KP = 3;

  function clean(s) {
    return String(s || '').replace(/[\s\u00a0\u3000]+/g, '');
  }

  /* 一条题干 → {knowledgePoints, confidence, needReview, imageOnly}
     subject：'物理' / '数学' / '未标注'，只用来给同科规则加权。
     题干去掉空白后不足 8 个字：OCR 没识别出文字（原题只有一张图），
     规则无从下手，直接标成学科综合并进人工复核。 */
  function forStem(stem, subject, lecture) {
    const bare = clean(stem);
    const imageOnly = bare.length < 8;
    const text = bare + ' ' + clean(lecture);
    const hits = [];
    RULES.forEach(function (r, i) {
      const m = text.match(r.re);
      if (!m) return;
      /* 同科 + 关键词越长越可信；同等条件下按表序（先具体） */
      const score = 1 + (r.subj === subject ? 1.5 : 0) + Math.min(1.2, m[0].length / 6);
      hits.push({ i: i, score: score, kps: r.kps, subj: r.subj });
    });
    /* 未标注（小学段）规则只管学科没标的题：物理题里的「小时」不该被当成行程问题 */
    const strong = hits.some(function (h) { return h.subj === subject; });
    const pool = subject === '未标注' ? hits
      : hits.filter(function (h) { return !(strong && h.subj === '未标注'); });
    pool.sort(function (a, b) { return b.score - a.score || a.i - b.i; });

    const kps = [];
    pool.slice(0, 2).forEach(function (h) {
      h.kps.forEach(function (k) { if (kps.indexOf(k) < 0 && kps.length < MAX_KP) kps.push(k); });
    });

    if (!kps.length) {
      return { knowledgePoints: [GENERIC[subject] || '综合'],
               confidence: imageOnly ? 0.5 : 0.55, needReview: true, imageOnly: imageOnly };
    }
    /* 2 条规则互相印证 → 0.9；只有 1 条 → 0.83；超过 2 个知识点反而说明没聚焦 */
    const conf = pool.length >= 2 ? 0.9 : 0.83;
    return { knowledgePoints: kps.slice(0, MAX_KP), confidence: conf, needReview: conf < 0.7, imageOnly: imageOnly };
  }

  function forQuestion(q) {
    if (!q) return { knowledgePoints: ['综合'], confidence: 0.55, needReview: true, imageOnly: true };
    return forStem(q.stem, q.subject || q.stage || '未标注', q.lecture);
  }

  return { forStem: forStem, forQuestion: forQuestion, rules: RULES.length };
})();
