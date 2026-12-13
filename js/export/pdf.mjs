// ml-pdf.mjs —— 本地生成思跃风格 PDF
// 中文用随包携带的宋体子集（GB2312 全集），pdf-lib 按实际用到的字再子集化一次；
// 正文是真文字，可选中、可检索、可批注，不是整页图片。
// 目录页码要靠「先排一遍、再画一遍」得到：第一遍只算版面，第二遍才落笔。
import {
  PDFDocument, rgb,
  // 不可见文本层（Tr 3）要手写内容流操作符：drawText 只画可见文字，
  // 拿不到「渲染模式」这个参数。
  beginText, endText, setFontAndSize, moveText, showText,
  setTextRenderingMode, TextRenderingMode,
} from './vendor/pdf-lib/pdf-lib.mjs';
import fontkit from './vendor/fontkit.mjs';
import { kvGet, kvSet } from './cache.mjs';

// 资源按本模块所在位置解析，本地 8766 与线上 /miniapp/workbench-next/ 都能取到
const ASSET_BASE = new URL('./vendor/', import.meta.url).href;
const FONT_PATH = ASSET_BASE + 'fonts-siyue-song.otf';
const LOGO_PATH = ASSET_BASE + 'siyue-logo.png';
const FONT_KEY = 'ml:ml1:font:song:v2';
const LOGO_KEY = 'ml:ml1:logo:v2';
const A4 = [595.28, 841.89];
// 当前纸张：优先用 layout 里老师选的规格（A4/A5/B5/16开/Letter），回退 A4。
const pageOf = layout => {
  const p = layout && layout.paper;
  return Array.isArray(p && p.pt) && p.pt[0] > 0 && p.pt[1] > 0 ? p.pt : A4;
};
const MARGIN = 48;
const BOTTOM = 54;
const INK = rgb(0.13, 0.14, 0.14);
const SOFT = rgb(0.36, 0.38, 0.37);
const LINE = rgb(0.55, 0.57, 0.56);
// 可见水印：0.75 灰度（浅灰），字号 7.5pt，印在页脚
const WM_GRAY = rgb(0.75, 0.75, 0.75);
const WM_SIZE = 7.5;

/**
 * 水印身份归一化。bridge.js 传对象（stamp/recipient/payload），
 * 老调用方可能仍传字符串，两种都接受。
 */
function normWatermark(wm) {
  if (!wm) return null;
  if (typeof wm === 'string') {
    const text = wm.trim();
    return text ? { payload: text, stamp: '', recipient: '', date: '', visible: '思跃教研 · ' + text } : null;
  }
  const payload = String(wm.payload || '').trim();
  const stamp = String(wm.stamp || '').trim();
  const recipient = String(wm.recipient || '').trim();
  if (!payload && !stamp) return null;
  return {
    payload,
    stamp,
    recipient,
    date: String(wm.date || ''),
    visible: String(wm.visible || ('思跃教研' + (stamp ? ' · ' + stamp : '') + (recipient ? ' · 仅限 ' + recipient + ' 使用' : ''))),
  };
}

/** 页脚可见水印：超出可用宽度就按字符截断，别压到页码上 */
function fitText(text, size, maxWidth, measure) {
  const str = String(text || '');
  if (measure(str, size) <= maxWidth) return str;
  let cut = str;
  while (cut.length > 1 && measure(cut + '…', size) > maxWidth) cut = cut.slice(0, -1);
  return cut + '…';
}

/** 解 zlib 流：pdf-lib 的内容流是 deflate 压缩的，校验时要先解开 */
async function inflateZlib(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('no-inflate');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * 水印层校验：把刚生成的 PDF 重新解析一遍（本身就是「文件没坏」的证明），
 * 再逐页解开内容流，确认里面有 3 Tr（不可见层）、Tj（文字）、
 * 以及 0.75 灰度填充（可见低对比层）。
 */
export async function verifyPdfWatermark(bytes, expect = {}) {
  const out = { ok: false, pages: 0, subjectOk: false, tr3: 0, tj: 0, gray: 0, streamsDecoded: 0, error: '' };
  let doc;
  try {
    doc = await PDFDocument.load(bytes);
  } catch (e) {
    out.error = 'PDF 无法解析：' + ((e && e.message) || e);
    return out;
  }
  out.pages = doc.getPageCount();
  const subject = String(doc.getSubject() || '');
  out.subjectOk = !expect.payload || subject.indexOf(expect.payload) >= 0;
  const ctx = doc.context;
  const deref = v => (v && typeof v === 'object' && typeof v.objectNumber === 'number') ? ctx.lookup(v) : v;
  for (const page of doc.getPages()) {
    try {
      const contents = deref(page.node.Contents());
      const list = contents && typeof contents.asArray === 'function' ? contents.asArray().map(deref) : [contents];
      let text = '';
      for (const stream of list) {
        if (!stream || typeof stream.getContents !== 'function') continue;
        let raw = stream.getContents();
        if (!raw || !raw.length) continue;
        // 0x78 开头是 zlib 包装的 deflate；没有压缩就直接当文本读
        if (raw[0] === 0x78) raw = await inflateZlib(raw);
        text += new TextDecoder('latin1').decode(raw);
        out.streamsDecoded++;
      }
      if (!text) continue;
      out.tr3 += (text.match(/(^|\s)3\s+Tr(\s|$)/g) || []).length;
      out.tj += (text.match(/\sTj(\s|$)/g) || []).length;
      if (text.indexOf('0.75 0.75 0.75 rg') >= 0) out.gray++;
    } catch (e) { /* 单页解不开不影响别的页 */ }
  }
  out.ok = out.pages > 0 && out.subjectOk && out.tr3 >= out.pages && out.gray >= out.pages;
  return out;
}

async function asset(fetchResource, path, key) {
  const hit = await kvGet(key, 30 * 24 * 3600e3);
  if (hit?.value?.bytes) return new Uint8Array(hit.value.bytes);
  const blob = await fetchResource(path);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  void kvSet(key, { bytes: Array.from(bytes) });
  return bytes;
}

/** 把目录里的 anchor 填上真实页码（无理数页码时为 ''） */
function applyNumbers(layout, anchors) {
  for (const block of layout.blocks || []) {
    if (block.kind !== 'toc') continue;
    for (const group of block.groups || []) {
      group.page = anchors.get(group.anchor) || '';
      for (const row of group.modules || []) row.page = anchors.get(row.anchor) || '';
    }
  }
}

/**
 * 排一遍版面。draw=false 时只走几何、不落笔（用来先拿页码）。
 * 返回 anchor → 页码。
 */
async function renderPdf(layout, media, ctx = {}, { draw = true } = {}) {
  const fetchResource = ctx.fetchResource || globalThis.__mlFetchResource;
  if (typeof fetchResource !== 'function') throw Error('缺少资源读取能力，无法加载中文字体');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // 水印三通道：元数据（Subject/Keywords）+ 每页不可见文本（3 Tr）+ 每页可见浅灰页脚。
  // 元数据一改就没，所以正文里必须有能复制、能检索的同一份载荷。
  const wm = draw ? normWatermark(ctx && ctx.watermark) : null;
  if (wm) {
    try {
      if (wm.payload) { doc.setSubject(wm.payload); doc.setKeywords([wm.payload]); }
      doc.setProducer('Siyue Research Handout');
    } catch (e) {}
  }
  const [fontBytes, logoBytes] = await Promise.all([
    asset(fetchResource, FONT_PATH, FONT_KEY),
    draw ? asset(fetchResource, LOGO_PATH, LOGO_KEY).catch(() => null) : Promise.resolve(null),
  ]);
  // 字体已按讲义实际用字子集化；pdf-lib 的二次子集对 CFF 中文字体会丢字，这里直接嵌入。
  const font = await doc.embedFont(fontBytes, { subset: false });
  const logo = logoBytes ? await doc.embedPng(logoBytes).catch(() => null) : null;

  // 纸张尺寸贯穿整页排版：正文宽度、页眉右对齐、封面居中、页脚页码都用它。
  const PAGE = pageOf(layout);
  const width = PAGE[0] - MARGIN * 2;
  // 老师可调的题目间隔（pt），整块间距按同一比例放宽。
  const gap = Math.max(6, Math.min(40, Number(layout.spacing?.image) || 18));
  const blockGap = Math.max(8, Number(layout.spacing?.block) || 22);
  let page = null, y = 0, pageNo = 0;
  const anchors = new Map();
  // 锚点先记下，等这一块的 need() 定完页再写页码，否则会记到上一页
  let pendingAnchor = null;
  const newPage = () => {
    page = doc.addPage(PAGE);
    pageNo++;
    y = PAGE[1] - MARGIN;
    if (draw) {
      if (logo) {
        const h = 30, w = logo.width / logo.height * h;
        page.drawImage(logo, { x: MARGIN, y: y - h, width: w, height: h });
      }
      const lines = (layout.brand?.lines?.length ? layout.brand.lines : [layout.brand?.term, layout.brand?.grade, layout.brand?.region]).filter(Boolean);
      lines.forEach((line, i) => drawText(line, { x: PAGE[0] - MARGIN - measure(line, 9), y: y - 14 - i * 14, size: 9, color: SOFT }));
      page.drawLine({ start: { x: MARGIN, y: y - 44 }, end: { x: PAGE[0] - MARGIN, y: y - 44 }, thickness: 0.5, color: LINE });
    }
    y -= 62;
  };
  const measure = (text, size) => font.widthOfTextAtSize(String(text || ''), size);
  // 行内公式图：同名公式只 embed 一次，draw=false 的页码预排不 embed。
  const embeddedImgs = new Map();
  const embedMath = async name => {
    if (embeddedImgs.has(name)) return embeddedImgs.get(name);
    const bytes = media.get(name);
    let img = null;
    if (bytes) { try { img = await doc.embedPng(bytes); } catch (e) { img = null; } }
    embeddedImgs.set(name, img);
    return img;
  };
  const drawText = (text, { x, y: pos, size = 11, color = INK, align = 'left', boxWidth = width }) => {
    if (!page || !text) return;
    const px = align === 'center' ? x + (boxWidth - measure(text, size)) / 2 : align === 'right' ? x + boxWidth - measure(text, size) : x;
    page.drawText(String(text), { x: px, y: pos, size, font, color });
  };
  const need = px => {
    if (y - px < BOTTOM) newPage();
    if (pendingAnchor) { anchors.set(pendingAnchor, pageNo); pendingAnchor = null; }
  };
  let box = null;
  const closeBox = () => {
    if (!box || !box.page || !draw || box.top - box.bottom < 18) { box = null; return; }
    box.page.drawRectangle({ x: MARGIN - 6, y: box.bottom, width: width + 12, height: box.top - box.bottom,
      borderColor: LINE, borderWidth: 0.6, borderDashArray: [4, 3] });
    box = null;
  };
  const openBox = () => { if (!box) box = { page, top: y + 8, bottom: y }; else box.bottom = Math.min(box.bottom, y); };

  /** 折行：按字宽累加，中文一个字一格，英文数字按比例。 */
  const wrapText = (text, size, maxWidth) => {
    const lines = [];
    let current = '';
    for (const ch of String(text)) {
      const next = current + ch;
      if (current && measure(next, size) > maxWidth) {
        // 避头尾：逗号句号这类不能出现在行首，往回带一个字
        if (/[，。、；：？！）》」』】”’,.;:?!)]/.test(ch) && current.length > 1) {
          lines.push(current.slice(0, -1));
          current = current.slice(-1) + ch;
        } else {
          lines.push(current);
          current = ch;
        }
      } else current = next;
    }
    if (current) lines.push(current);
    return lines;
  };

  /**
   * 题干「文字 + 行内公式图」流式排版。
   * 把 runs 展开成 token：文字按字宽、公式图按「行高 × 宽高比」。
   * 逐 token 累加，超宽换行；返回行数组，每行是一串带 x 偏移的 token。
   */
  const layoutRuns = (runs, size, maxWidth) => {
    const imgH = size * 1.55;                       // 公式图视觉高度，略高于字
    const tokens = [];
    for (const r of runs || []) {
      if (r.t === 'img') {
        const ratio = (r.w || 100) / (r.h || 30);
        tokens.push({ t: 'img', name: r.name, w: imgH * ratio, h: imgH });
      } else {
        for (const ch of String(r.s || '')) tokens.push({ t: 'ch', s: ch, w: measure(ch, size) });
      }
    }
    const lines = [];
    let line = [], lineW = 0;
    for (const tk of tokens) {
      if (line.length && lineW + tk.w > maxWidth) { lines.push(line); line = []; lineW = 0; }
      line.push(tk); lineW += tk.w;
    }
    if (line.length) lines.push(line);
    // 给每个 token 算行内 x 偏移
    return lines.map(ln => {
      let x = 0;
      const withX = ln.map(tk => { const o = Object.assign({}, tk, { x }); x += tk.w; return o; });
      return { tokens: withX, w: x, h: Math.max(size * 1.62, imgH) };
    });
  };

  /** 图片按正文宽度铺开后的实际尺寸，供占位与「标题跟着图走」判断 */
  const imageBox = block => {
    const natural = { width: block.media.w || 600, height: block.media.h || 200 };
    const maxH = PAGE[1] - MARGIN - BOTTOM - 24;
    const wpct = Math.max(50, Math.min(100, Number(block.wpct) || 100)) / 100;
    // 裁图左侧留 38px（≈28pt）与正文缩进对齐，缩图后靠左不居中——
    // 页面预览是这么排的（.qfig margin-left:38px），导出跟着走，否则同一份讲义
    // 屏幕上左对齐、PDF 里居中，图里带文字的裁图看起来像错行。
    const indent = block.full ? 28 : 0;
    let scale = block.full ? ((width - indent) * wpct) / natural.width : Math.min(1, width / natural.width);
    if (natural.height * scale > maxH) scale = maxH / natural.height;
    return { w: natural.width * scale, h: natural.height * scale, indent };
  };

  /** 封面：只写书名 + 学期/年级，机构介绍放下一页。 */
  const drawCover = async block => {
    need(120);
    if (!draw) return;
    if (block.logo) {
      try {
        const bytes = media.get('__logo.png');
        if (bytes) {
          const img = await doc.embedPng(bytes);
          const w = Math.min(150, img.width), h = w * img.height / img.width;
          page.drawImage(img, { x: (PAGE[0] - w) / 2, y: PAGE[1] - 200, width: w, height: h });
        }
      } catch { /* 标识失败不影响书名 */ }
    }
    const mid = PAGE[1] * 0.52;
    drawText(block.title || '讲义', { x: MARGIN, y: mid, size: 26, align: 'center', boxWidth: width });
    if (block.line1) drawText(block.line1, { x: MARGIN, y: mid - 48, size: 13, align: 'center', color: SOFT, boxWidth: width });
    if (block.line2) drawText(block.line2, { x: MARGIN, y: mid - 74, size: 12, align: 'center', color: SOFT, boxWidth: width });
  };

  /** 首页简介：标题居中，正文两字缩进、行距放宽。 */
  const drawIntro = block => {
    const size = 10.5, lead = size * 1.95, indent = size * 2;
    need(80);
    y -= 26;
    if (draw) drawText(block.title || '思跃教育 简介', { x: MARGIN, y: y - 18, size: 18, align: 'center' });
    y -= 18 + 30;
    for (const paragraph of block.paragraphs || []) {
      const lines = wrapText(paragraph, size, width);
      for (const [i, line] of lines.entries()) {
        need(lead);
        if (draw) drawText(line, { x: MARGIN + (i === 0 ? indent : 0), y: y - size, size, color: INK });
        y -= lead;
      }
      y -= 8;
    }
  };

  /** 目录：每个讲次一个方框，讲次行 + 模块行，点线引导，右侧页码。 */
  const drawToc = block => {
    const groups = block.groups || [];
    const headSize = 15;
    need(60);
    if (draw) drawText(block.title || '目　录', { x: MARGIN, y: y - headSize, size: headSize, align: 'center' });
    y -= headSize + 18;
    const rowH = 20, subH = 16, padTop = 5, padBottom = 7;
    for (const group of groups) {
      const rows = group.modules || [];
      const height = padTop + rowH + rows.length * subH + padBottom;
      if (y - height < BOTTOM) newPage();
      const top = y;
      if (draw) {
        drawText(group.text, { x: MARGIN + 10, y: top - padTop - 14, size: 10.5 });
        const right = String(group.page || '');
        const rightX = PAGE[0] - MARGIN - 8;
        if (right) drawText(right, { x: rightX - measure(right, 9), y: top - padTop - 14, size: 9, color: SOFT });
        const from = MARGIN + 10 + measure(group.text, 10.5) + 5;
        const to = rightX - (right ? measure(right, 9) + 4 : 0);
        if (to > from + 8) page.drawLine({ start: { x: from, y: top - padTop - 11 }, end: { x: to, y: top - padTop - 11 }, thickness: 0.5, color: LINE, dashArray: [0.8, 2.4] });
      }
      rows.forEach((row, i) => {
        const rowY = top - padTop - rowH - i * subH;
        if (!draw) return;
        drawText(row.text, { x: MARGIN + 34, y: rowY - 12, size: 9.5, color: SOFT });
        const right = String(row.page || '');
        const rightX = PAGE[0] - MARGIN - 8;
        if (right) drawText(right, { x: rightX - measure(right, 9), y: rowY - 12, size: 9, color: SOFT });
        const from = MARGIN + 34 + measure(row.text, 9.5) + 5;
        const to = rightX - (right ? measure(right, 9) + 4 : 0);
        if (to > from + 8) page.drawLine({ start: { x: from, y: rowY - 13 }, end: { x: to, y: rowY - 13 }, thickness: 0.5, color: LINE, dashArray: [0.8, 2.4] });
      });
      if (draw) page.drawRectangle({ x: MARGIN - 2, y: top - height, width: width + 4, height, borderColor: LINE, borderWidth: 0.7 });
      y = top - height - 8;
    }
  };

  for (const [index, block] of (layout.blocks || []).entries()) {
    if (!page) newPage();
    if (!block.dashed && box) closeBox();
    if (block.kind === 'anchor') { pendingAnchor = pendingAnchor || block.id; continue; }
    if (block.kind === 'pagebreak') { closeBox(); newPage(); continue; }
    if (block.kind === 'cover') { await drawCover(block); continue; }
    if (block.kind === 'intro') { drawIntro(block); continue; }
    if (block.kind === 'toc') { drawToc(block); continue; }
    if (block.kind === 'table') {
      const rows = block.rows || [];
      const cols = Math.max(1, ...rows.map(r => r.length));
      const colW = width / cols;
      const rowH = 24;
      need(rows.length * rowH + 16);
      const top = y;
      if (draw) {
        page.drawLine({ start: { x: MARGIN, y: top }, end: { x: MARGIN + width, y: top }, thickness: 0.8, color: INK });
        rows.forEach((row, i) => {
          const rowY = top - (i + 1) * rowH;
          row.forEach((cell, j) => drawText(cell, { x: MARGIN + j * colW + 6, y: rowY + 8, size: 10, align: 'center', boxWidth: colW - 12 }));
          if (i === 0) page.drawLine({ start: { x: MARGIN, y: rowY }, end: { x: MARGIN + width, y: rowY }, thickness: 0.8, color: INK });
        });
        page.drawLine({ start: { x: MARGIN, y: top - rows.length * rowH }, end: { x: MARGIN + width, y: top - rows.length * rowH }, thickness: 0.8, color: INK });
      }
      y -= rows.length * rowH + 16;
      continue;
    }
    if (block.kind === 'image') {
      const bytes = media.get(block.media.name);
      if (!bytes) continue;
      let { w, h, indent } = imageBox(block);
      const after = block.note ? Math.round(gap * 0.8) : gap;
      // 模块标题已经排在本页时，图撑不下就按剩余高度收一档，别让标题孤零零留在页顶。
      const avail = y - BOTTOM - after;
      const fullH = PAGE[1] - MARGIN - BOTTOM;
      if (box && box.page === page && h > avail && avail > fullH * 0.5) {
        const shrink = avail / h;
        w *= shrink; h = avail;
      }
      need(h + after);
      if (box && box.page !== page) { closeBox(); box = { page, top: y + 8, bottom: y }; }
      if (draw) {
        let img = null;
        try { img = await doc.embedPng(bytes); } catch { img = null; }
        if (img) page.drawImage(img, { x: MARGIN + (indent || 0), y: y - h, width: w, height: h });
      }
      y -= h + after;
      if (box) box.bottom = y;
      continue;
    }
    if (block.kind === 'qlabel') {
      const size = 10.5;
      const before = Math.round(gap * 0.15);
      const after = Math.round(gap * 0.2);
      need(before + size * 1.9 + after);
      y -= before;
      if (draw) drawText(block.text || '', { x: MARGIN, y: y - size, size, color: INK, boxWidth: width });
      y -= size * 1.9 + after;
      if (box) box.bottom = y;
      continue;
    }
    if (block.kind === 'answer') {
      const lines = block.lines || 1;
      need(lines * 24);
      for (let i = 0; i < lines; i++) {
        if (draw) page.drawLine({ start: { x: MARGIN, y: y - 14 }, end: { x: MARGIN + width, y: y - 14 }, thickness: 0.5, color: LINE, dashArray: [2, 3] });
        y -= 24;
      }
      if (box) box.bottom = y;
      continue;
    }
    if (block.kind === 'rule') {
      need(16);
      if (draw) page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, thickness: 0.6, color: LINE });
      y -= 16;
      continue;
    }
    const size = block.kind === 'title' ? 18 : block.kind === 'section' ? 14 : block.kind === 'note' ? 11 : block.kind === 'subhead' ? 12 : 11;
    const before = block.kind === 'title' ? blockGap * 1.2 : block.kind === 'section' ? blockGap : block.kind === 'note' ? blockGap * 0.7 : gap * 0.6;
    const after = block.kind === 'note' ? gap * 0.8 : gap * 0.6;
    // 模块标题后面紧跟的图/文字至少要留出一点空间，别让标题单独留在页底、图跑到下一页。
    let keep = 0;
    if (block.kind === 'section') {
      // 往后看几块，把紧跟的小标题、说明文字都算进「标题应与内容同页」的高度
      for (let j = index + 1; j < Math.min(index + 5, (layout.blocks || []).length); j++) {
        const next = layout.blocks[j];
        if (next.kind === 'image') { keep += Math.min(imageBox(next).h, 200); break; }
        if (next.kind === 'note') { keep += 22; continue; }
        if (next.kind === 'text') { keep += 30; continue; }
        break;
      }
    }
    // 文字块自动折行：新版的题目是文本（没有原题裁图），题干常常跨两三行。
    const lineH = Math.round(size * 1.62);
    const indent = Number(block.indent) || 0;
    const isRuns = !!(block.runs && block.runs.length);
    const richLines = isRuns ? layoutRuns(block.runs, size, width - indent) : null;
    const lines = isRuns ? null : wrapText(block.text || '', size, width - indent);
    const bodyH = isRuns
      ? richLines.reduce((n, ln) => n + ln.h, 0)
      : Math.max(1, lines.length) * lineH;
    need(before + bodyH + after + keep);
    y -= before;
    if (block.dashed) openBox();
    if (draw) {
      if (isRuns) {
        // 行内公式：逐行逐 token 绘制，文字可选中，公式落在同一基线上。
        let cursorY = y;
        for (const ln of richLines) {
          for (const tk of ln.tokens) {
            if (tk.t === 'img') {
              const img = await embedMath(tk.name);
              if (img) {
                const ih = tk.h;
                const iw = img.width / img.height * ih;
                page.drawImage(img, {
                  x: MARGIN + indent + tk.x, y: cursorY - ih + size * 0.3,
                  width: iw, height: ih,
                });
              }
            } else if (tk.s) {
              drawText(tk.s, { x: MARGIN + indent + tk.x, y: cursorY - size, size, color: INK, boxWidth: width });
            }
          }
          cursorY -= ln.h;
        }
      } else {
        lines.forEach((line, i) => drawText(line, {
          x: MARGIN, y: y - size - i * lineH, size,
          align: block.kind === 'title' ? 'center' : 'left',
          color: block.kind === 'note' ? SOFT : INK,
          boxWidth: width,
        }));
      }
    }
    y -= bodyH + after;
    if (box) box.bottom = y;
  }
  closeBox();
  const wmDrawn = { invisible: 0, visible: 0, skipped: 0 };
  if (draw) {
    for (const [i, p] of doc.getPages().entries()) {
      const text = String(i + 1);
      p.drawText(text, { x: PAGE[0] - MARGIN - measure(text, 9), y: 28, size: 9, font, color: SOFT });
      if (!wm) continue;
      // 可见低对比层：给老师看的，也是拍照/二次检索的证据
      const line = fitText(wm.visible, WM_SIZE, width, measure);
      if (line) {
        p.drawText(line, { x: MARGIN, y: 40, size: WM_SIZE, font, color: WM_GRAY });
        wmDrawn.visible++;
      }
      // 不可见层：3 Tr = 不描边不填充，文字进了内容流但不绘制，可复制、可检索、可抽取。
      // 手写操作符是唯一能落到 3 Tr 的办法（drawText 只有可见文字）。
      if (wm.payload) {
        try {
          // drawText 内部也是先往页面的 /Font 资源里登记一次再 setFontAndSize，
          // 这里照做：拿到本页的字体资源名，才能手写 Tf。
          const fontKey = p.node.newFontDictionary(font.name, font.ref);
          p.pushOperators(
            beginText(),
            setFontAndSize(fontKey, WM_SIZE),
            setTextRenderingMode(TextRenderingMode.Invisible),
            moveText(MARGIN, 36),
            showText(font.encodeText(wm.payload)),
            setTextRenderingMode(TextRenderingMode.Fill),
            endText()
          );
          wmDrawn.invisible++;
        } catch (e) {
          wmDrawn.skipped++;
          wmDrawn.reason = (e && e.message) || String(e);
        }
      }
    }
    doc.setTitle(String(layout.title || '讲义'));
    doc.setProducer('思跃教研 · 本地导出');
  }
  return { doc, anchors, pages: pageNo, watermark: wmDrawn };
}

/** 只排页码，不产出文件：Word 的目录页码与 PDF 用同一套结果。 */
export async function pdfPageNumbers(layout, media, ctx = {}) {
  const { anchors } = await renderPdf(layout, media, ctx, { draw: false });
  applyNumbers(layout, anchors);
  return anchors;
}

/** 把版式块画成 PDF；版式与 Word 完全同源。 */
export async function pdfFromLayout(layout, media, ctx = {}) {
  const { anchors } = await renderPdf(layout, media, ctx, { draw: false });
  applyNumbers(layout, anchors);
  const { doc, watermark } = await renderPdf(layout, media, ctx, { draw: true, withWatermark: true });
  const bytes = await doc.save();
  return { bytes, pages: doc.getPageCount(), watermark };
}
