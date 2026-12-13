// 新版工作台 → 思跃版式 → PDF / Word
// 版式引擎（style/pdf/docx）沿用旧工作台，这里只做数据适配：
// 新版的讲义是「文字题」，旧版是「原题裁图」，所以题目块走 text 而不是 image。
import { siyueLayout, moduleLabel } from './style.mjs';
import { docxFromBlocks, verifyDocxWatermark } from './docx.mjs';
import { prepareRuns } from './math-image.mjs';

const LOGO_URL = new URL('./vendor/siyue-logo.png', import.meta.url).href;

/* 0 是合法值（老师要把「题与题之间」贴紧），不能用 `|| 默认值`——那会把 0 吞掉。 */
function numOr(v, d) {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? d : n;
}

/** 读取同源静态资源，供字体与标识使用 */
async function fetchResource(path) {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('资源读取失败：' + res.status);
  return await res.blob();
}

/** 学期：七年级上学期 → 2026 秋季 */
function termLine(grade, term, year) {
  const season = /下/.test(term || '') ? '春季' : '秋季';
  const y = year || new Date().getFullYear();
  return y + ' ' + season;
}

/** 题干里的换行会破坏折行，转成全角空格保持语义连贯 */
function flatten(text) {
  return String(text || '').replace(/\s*[\r\n]+\s*/g, '　').replace(/\s{2,}/g, ' ').trim();
}

/** 页面元素改写存的是 HTML 片段（Word 式排版），导出时取纯文本。
 *  富文本样式仅用于编辑页预览，PDF/Word 版式由思跃体例统一控制。 */
function plainOf(html) {
  return flatten(String(html || '').replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div)>/gi, ' ').replace(/<[^>]+>/g, ''));
}
/** 读讲义某个页面元素的改写文本 */
function pageText(handout, key) {
  const v = handout.pageTexts && handout.pageTexts[key];
  return v ? plainOf(v) : '';
}

/** PNG 头里读宽高（原题裁图都是 PNG，读 IHDR 前 24 字节就够） */
function pngSize(bytes) {
  if (!bytes || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, 24);
  return { w: view.getUint32(16), h: view.getUint32(20) };
}

/**
 * 讲义真题是「原题裁图」：导出前把图取回来放进 media，
 * 取不到的题退回文字（题干是 OCR 的，能用但不如图准）。
 * 只认 s 开头的题号，生成题不走这条路。
 */
async function preloadSplitImages(handout, resolveQuestion) {
  const media = new Map();
  const missing = new Set();
  const seen = new Set();
  const ids = [];
  for (const lecture of handout.lectures || []) {
    for (const block of lecture.blocks || []) {
      /* 被大纲砍掉的题不用取图——1448 张裁图全取一遍要好几秒 */
      for (const id of (block.qids || []).slice(0, blockShow(block))) {
        if (/^s\d+$/.test(String(id)) && !seen.has(id)) { seen.add(id); ids.push(id); }
      }
    }
  }
  await Promise.all(ids.map(async id => {
    const q = resolveQuestion(id);
    if (!q || !q.img) { missing.add(id); return; }
    try {
      /* 优先取「去号版」：图里的原讲义题号已经涂掉，编号由本讲义生成 */
      const res = await fetch(q.imgSrc || q.img, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(res.status);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const size = pngSize(bytes);
      if (!size) throw new Error('not png');
      media.set('split_' + id + '.png', bytes);
      media.set('size_' + id, size);
    } catch { missing.add(id); }
  }));
  return { media, missing };
}

/**
 * 这一块要排几道：大纲里的 −/+ 存在 block.show；没存、或存了非法值，
 * 就是题池全排。导出和页面用的是同一个口径（页面上由 Store.blockCount 读）。
 */
function blockShow(block) {
  const all = (block.qids || []).length;
  const raw = block.show;
  if (raw === null || raw === undefined || raw === '') return all;
  const n = Math.round(Number(raw));
  return isFinite(n) ? Math.max(0, Math.min(all, n)) : all;
}

/**
 * 把新版 handout 转换成版式模型。
 * opts.modules 课程目录（Seed.modules），opts.resolveQuestion(id) 取题，
 * opts.settings 老师可调项：intro/toc/knowledge/questionGap/limits/headerLine1/headerLine2
 */
export async function buildModel(handout, opts = {}) {
  const modules = opts.modules || [];
  const resolveQuestion = opts.resolveQuestion || (() => null);
  const compareDifficulty = (a, b) => (Number(a.difficulty) || 3) - (Number(b.difficulty) || 3);
  const questionsInOrder = opts.questionsInOrder ||
    (ids => ids.map(id => {
      const question = resolveQuestion(id);
      return question && { ...question, id };
    }).filter(Boolean).sort(compareDifficulty));
  const s = opts.settings || {};
  const limits = s.limits || {};
  const withKnowledge = s.knowledge !== false;
  const mediaIn = opts.media || new Map();          // 预取好的真题原图

  const consolidation = opts.consolidationQuestions ? opts.consolidationQuestions(handout) : {};
  const lectures = [];
  for (const lecture of handout.lectures || []) {
    const entry = { title: pageText(handout, 'lec.' + lecture.id + '.title') || lecture.title || '', modules: [] };
    let topicIndex = 0;
    for (const block of lecture.blocks || []) {
      // 大纲里给每块定的题量（block.show）先截一次；不写/超出题池都按「全排」算
      const shown = (block.qids || []).slice(0, blockShow(block));
      // 讲末的「练习题 / 巩固题」不是知识模块，标题直接用 block.sec
      const mod = modules.find(m => m.id === block.module)
        || { id: block.module, name: block.sec || block.module, end: !!block.sec };
      // 每个模块保留几题由老师定；不填就是全部
      const limit = Math.max(0, Number(limits[mod.id] ?? limits[block.module]) || 0);
      let qids = shown;
      if (limit) qids = qids.slice(0, limit);
      const bi = lecture.blocks.indexOf(block);
      const headOverride = pageText(handout, 'lec.' + lecture.id + '.blk.' + bi + '.head');
      const info = { title: headOverride || mod.name || mod.id, questions: [], notes: [], end: !!mod.end };

      const orderedQuestions = questionsInOrder(qids);
      for (let qi = 0; qi < orderedQuestions.length; qi++) {
        const q = orderedQuestions[qi];
        const qid = q.id;
        // 组讲义时按「例题 + 每例几道练习」排过序，labels 优先；老讲义仍按例练交替
        const mark = (block.labels && block.labels[qi])
          || ((qi % 2 ? '练' : '例') + (Math.floor(qi / 2) + 1));
        const size = mediaIn.get('size_' + qid);
        const hasImg = !!mediaIn.get('split_' + qid + '.png');
        // 老师在这一份讲义里改写过题干：以改写的为准（题库原题不动）
        const own = (block.texts && block.texts[qid]) || '';
        if (hasImg) {
          // 原题裁图里已经印着题目与图形，再排 OCR 文本只会重复且更不可读；
          // 只有老师改写过，才在图下面补一段新文字（改写里的公式走 runs）
          const text = own ? flatten(own) : '';
          const question = {
            label: mark,
            text: '',
            /* 去号版裁图里没有印刷题号了，编号得我们自己排一行；
               原号版（没处理成功的）图里还印着旧号，再排就重复，所以按 clean 区分 */
            numbered: !!q.imgClean,
            pictures: [{ name: 'split_' + qid + '.png', w: size ? size.w : 600, h: size ? size.h : 200 }],
          };
          if (text) {
            const prep = await prepareRuns(text, mediaIn);
            if (prep.hasMath) question.runs = prep.runs; else question.text = text;
          }
          info.questions.push(question);
        } else {
          const text = mark + '　' + flatten(own || q.stem || '（原题缺失）');
          const question = { label: mark, text: '', pictures: [] };
          const prep = await prepareRuns(text, mediaIn);
          if (prep.hasMath) question.runs = prep.runs; else question.text = text;
          info.questions.push(question);
        }
      }

      // 每个模块自带知识梳理：用本模块题目的知识点聚合，题目不够时退回模块名
      if (withKnowledge && !mod.end) {
        const kps = [];
        for (const qid of qids) {
          for (const k of resolveQuestion(qid)?.knowledgePoints || []) {
            if (k !== mod.name && !kps.includes(k)) kps.push(k);
          }
        }
        const bodyDefault = kps.length
          ? '【知识梳理】' + (mod.name || '') + '：' + kps.slice(0, 8).join('、') + '。'
          : '【知识梳理】' + (mod.name || '') + '：先明确本模块的定义与判定方法，再按例题归纳通法与易错点。';
        const noteOverride = pageText(handout, 'lec.' + lecture.id + '.blk.' + bi + '.note');
        info.notes.push({ slot: 0, caption: noteOverride || bodyDefault, pictures: [] });
      }

      if (info.questions.length || info.notes.length) entry.modules.push(info);
      topicIndex++;
    }
    const pool = consolidation[lecture.id] || [];
    if (pool.length) {
      const info = { title: '课后巩固提升', questions: [], notes: [], end: true };
      for (let qi = 0; qi < pool.length; qi++) {
        const q = pool[qi];
        const text = '巩固' + (qi + 1) + '　' + flatten(q.stem || '（原题缺失）');
        const prep = await prepareRuns(text, mediaIn);
        const question = { label: '巩固' + (qi + 1), text: '', pictures: [] };
        if (prep.hasMath) question.runs = prep.runs; else question.text = text;
        info.questions.push(question);
      }
      if (info.questions.length) entry.modules.push(info);
    }
    if (entry.modules.length) lectures.push(entry);
  }

  const grade = handout.grade || '';
  const firstMod = modules.find(m => (handout.lectures || []).some(l => (l.blocks || []).some(b => b.module === m.id)));
  const book = {
    title: pageText(handout, 'cover.title') || handout.title || '',
    grade,
    region: '',
    term: firstMod?.term || '',
  };

  const draft = {
    title: pageText(handout, 'cover.title') || handout.title || '讲义',
    purpose: '',
    layout: {
      intro: s.intro === false ? 'off' : 'on',
      toc: s.toc === false ? 'off' : 'on',
      questionGap: numOr(s.questionGap, 18),
      /* 图片题的两个旋钮必须跟着 draft 走：style.mjs 只读 draft.layout，
         漏了这两项时页面缩到 55%、导出永远 100%（2026-12-05 抓到的） */
      figGap: numOr(s.figGap, 6),
      figW: numOr(s.figW, 100),
      headerLine1: s.headerLine1 || [termLine(grade, book.term), grade].filter(Boolean).join(' · '),
      headerLine2: s.headerLine2 || '思跃培优 · 教研出品',
      introText: pageText(handout, 'intro'),
    },
  };

  const model = {
    template: {},
    books: [book],
    lectures,
    media: new Map(),
    missing: [],
    stats: {
      modules: lectures.reduce((n, l) => n + l.modules.length, 0),
      questions: lectures.reduce((n, l) => n + l.modules.reduce((m, x) => m + x.questions.length, 0), 0),
      notes: lectures.reduce((n, l) => n + l.modules.reduce((m, x) => m + x.notes.length, 0), 0),
    },
  };
  return { model, draft };
}

/** 标识先塞进 media，版式层就不会再去旧站路径取图 */
async function primeLogo(model) {
  if (model.media.has('__logo.png')) return;
  try {
    const blob = await fetchResource(LOGO_URL);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if (png) model.media.set('__logo.png', bytes);
  } catch { /* 没有标识就只出文字页眉 */ }
}

const ctxOf = () => ({ fetchResource });

/** 阶段进度：1/4 准备内容 → 2/4 排版 → 3/4 渲染 → 4/4 打包。
 *  回调由 bridge.js 提供（画顶部细进度条、改按钮文案）；没有回调也照常跑。 */
const stepper = opts => async (step, label) => {
  if (typeof opts.onProgress !== 'function') return;
  try { await opts.onProgress(step, label); } catch (e) { /* 进度条出错不影响导出 */ }
};

export async function exportPdf(handout, opts = {}) {
  const step = stepper(opts);
  await step(1, '准备内容');
  const pre = await preloadSplitImages(handout, opts.resolveQuestion || (() => null));
  const { model, draft } = await buildModel(handout, Object.assign({}, opts, { media: pre.media }));
  pre.media.forEach((v, k) => { if (!String(k).startsWith('size_')) model.media.set(k, v); });
  await primeLogo(model);
  const { pdfFromLayout, verifyPdfWatermark } = await import('./pdf.mjs');
  await step(2, '排版');
  const layout = await siyueLayout(ctxOf(), model, draft);
  // 纸张规格贯穿版式：PDF 渲染器从 layout.paper 取页面尺寸。
  layout.paper = opts.paper || null;
  // 水印身份（stamp / 接收人 / payload）透传给渲染器：
  // 元数据 + 每页不可见文本层 + 每页可见浅灰页脚，三条通道同一个载荷。
  const pdfCtx = Object.assign(ctxOf(), { watermark: opts.watermark || '' });
  await step(3, '渲染 PDF');
  const out = await pdfFromLayout(layout, model.media, pdfCtx);
  await step(4, '打包');
  // 真实校验：把生成的文件重新解析一遍，再解开内容流确认 3 Tr / 灰度层都在
  const wmObj = opts.watermark && typeof opts.watermark === 'object' ? opts.watermark : {};
  const verify = await verifyPdfWatermark(out.bytes, wmObj);
  return {
    bytes: out.bytes, layout, stats: model.stats,
    pages: out.pages, watermark: out.watermark, verify, mime: 'application/pdf',
  };
}

export async function exportDocx(handout, opts = {}) {
  const step = stepper(opts);
  await step(1, '准备内容');
  const pre = await preloadSplitImages(handout, opts.resolveQuestion || (() => null));
  const { model, draft } = await buildModel(handout, Object.assign({}, opts, { media: pre.media }));
  pre.media.forEach((v, k) => { if (!String(k).startsWith('size_')) model.media.set(k, v); });
  await primeLogo(model);
  await step(2, '排版');
  const layout = await siyueLayout(ctxOf(), model, draft);
  layout.paper = opts.paper || null;
  // 目录页码与 PDF 用同一套排版结果，Word 里仍是 PAGEREF 域，打开按 F9 可更新
  if (layout.blocks.some(b => b.kind === 'toc')) {
    try {
      const { pdfPageNumbers } = await import('./pdf.mjs');
      await pdfPageNumbers(layout, model.media, ctxOf());
    } catch { /* 算不出页码时目录留空 */ }
  }
  await step(3, '渲染 Word');
  const bytes = docxFromBlocks(layout.blocks, {
    brand: layout.brand,
    title: layout.title,
    fontSize: 22,
    marginMm: 18,
    media: model.media,
    page: opts.paper || 'A4',
    spacing: layout.spacing,
    watermark: opts.watermark || '',
  });
  await step(4, '打包');
  const wmObj = opts.watermark && typeof opts.watermark === 'object' ? opts.watermark : {};
  const verify = await verifyDocxWatermark(bytes, wmObj);
  return {
    bytes, layout, stats: model.stats, verify,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
}

/** 触发浏览器下载 */
export function saveAs(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export { moduleLabel };
