// 题干公式 → PNG：不依赖 foreignObject，绕开 WebKit 的画布污染限制。
//
// 过去的做法是把 KaTeX 渲染出的 HTML 塞进 SVG <foreignObject> 再画到 canvas，
// 由于 HTML 引用了外部字体/CSS，Safari(WebKit) 会把画布标记为 tainted，
// toDataURL/toBlob 直接抛 SecurityError。
//
// 这里改用 MathJax 的 SVG 输出：字形是 <defs> 里的 <path>，通过 <use> 引用，
// 整个 SVG 自包含、不引用任何外部字体。SVG → Blob → Image → canvas → PNG
// 是标准链路，WebKit / Blink 都稳定支持，不需要下载 Chromium 验证。
//
// 只有「含数学结构」的公式才转图；$$2020$$ 这类纯数字保留为可选中文字。

const MJ_SRC = new URL('../vendor/mathjax/tex-svg.js', import.meta.url).href;

let loadPromise = null;
function loadMathJax() {
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    if (window.MathJax && window.MathJax.startup && window.MathJax.startup.promise) {
      resolve(window.MathJax);
      return;
    }
    if (!window.MathJax) {
      window.MathJax = {
        tex: {
          inlineMath: [['$', '$'], ['\\(', '\\)']],
          displayMath: [['$$', '$$'], ['\\[', '\\]']],
          processEscapes: true,
        },
        // local：把字形 <defs> 内联进每个 SVG，导出成独立图片时 <use> 才能解析到字形。
        // global 模式字形放在页面共享的隐藏 SVG 里，一旦单独序列化就没了，只剩分数线黑条。
        svg: { fontCache: 'local' },
        startup: { typeset: false },
      };
    }
    const s = document.createElement('script');
    s.src = MJ_SRC;
    s.onload = () => {
      const MJ = window.MathJax;
      if (MJ && MJ.startup && MJ.startup.promise) MJ.startup.promise.then(() => resolve(MJ)).catch(reject);
      else resolve(MJ);
    };
    s.onerror = () => reject(new Error('公式渲染器加载失败'));
    document.head.appendChild(s);
  });
  return loadPromise;
}

/** 纯数字/年份/编号这类「伪公式」不值得转图，保留为文字更利于检索和选中 */
export function isPseudoMath(body) {
  const b = String(body || '').trim();
  if (!b) return true;
  // 含 LaTeX 命令、上下标、分式线、根号、希腊字母 → 真公式
  if (/[\\^_{}]/.test(b)) return false;
  // 含运算关系/运算符 → 真公式（= + - × ÷ ≠ ≈ ≤ ≥ ± 等）
  if (/[=+×÷≠≈≤≥±<>*/]/.test(b)) return false;
  // 纯数字、年份、题号、罗马数字、纯字母代号：保留文字
  if (/^[\d\s.,:：、\-—~～]+$/.test(b)) return true;      // 2020 / 3.14 / 1-1
  if (/^[A-Za-z0-9\s.]+$/.test(b)) return true;            // ABCD / 2020 五年级卷
  return false;
}

const pngCache = new Map();   // tex|display → { bytes, w, h }

/**
 * 把一个 TeX 公式渲染成 PNG。
 * 返回 { name, bytes:Uint8Array, w, h }（w/h 是 CSS 像素，导出器据此定尺寸）。
 */
export async function texToPng(tex, display) {
  const body = String(tex || '').trim();
  const key = (display ? 'D|' : 'I|') + body;
  if (pngCache.has(key)) return pngCache.get(key);

  const MJ = await loadMathJax();
  // tex2svg 返回 <mjx-container>，里面是自包含的 <svg>
  const node = MJ.tex2svg(body, { display: !!display });
  const svg = node && node.querySelector ? node.querySelector('svg') : null;
  if (!svg) throw new Error('公式解析结果为空');

  // 补命名空间。MathJax 的 viewBox 是千分单位（如 5664×1195），不能直接当像素；
  // 用 width/height 的 ex 值换算：1ex ≈ 8px（正文 16px 基准）。
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const exPx = 8;
  const parseEx = (v, fallback) => {
    const m = /^([\d.]+)ex$/.exec(String(v || '').trim());
    return m ? parseFloat(m[1]) * exPx : fallback;
  };
  const vb = (svg.getAttribute('viewBox') || '0 0 300 60').trim().split(/[\s,]+/).map(Number);
  let w = parseEx(svg.getAttribute('width'), (vb[2] || 3000) / 1000 * exPx);
  let h = parseEx(svg.getAttribute('height'), (vb[3] || 600) / 1000 * exPx);
  w = Math.max(8, Math.round(w));
  h = Math.max(8, Math.round(h));
  // 把 SVG 的显示尺寸钉成像素，canvas 才能按预期绘制
  svg.setAttribute('width', w);
  svg.setAttribute('height', h);
  // 3 倍分辨率，打印清晰
  const dpr = 3;
  const markup = new XMLSerializer().serializeToString(svg);

  const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('公式图片解码失败'));
      im.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w * dpr));
    canvas.height = Math.max(1, Math.ceil(h * dpr));
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    // 白底：讲义是白纸，避免透明 PNG 在某些阅读器里变黑块
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const pngBlob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    if (!pngBlob) throw new Error('公式 PNG 生成失败');
    const bytes = new Uint8Array(await pngBlob.arrayBuffer());
    const safe = String(Math.abs(hash(body))).slice(0, 10);
    const result = {
      name: 'math_' + (display ? 'd' : 'i') + '_' + safe + '.png',
      bytes, w: Math.round(w), h: Math.round(h),
    };
    pngCache.set(key, result);
    return result;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/**
 * 把一段题干切成「文字 / 公式图」段，并把公式图字节写进 media。
 * 依赖 window.MathText.split（js/math-util.js）做切分，保证预览和导出同源。
 * 返回 { runs:[{t:'text',s}|{t:'img',name,w,h}], hasMath:boolean }
 */
export async function prepareRuns(text, media) {
  const parts = (window.MathText && window.MathText.split)
    ? window.MathText.split(String(text || ''))
    : [{ t: 'text', s: String(text || '') }];
  const runs = [];
  let hasMath = false;
  for (const p of parts) {
    if (p.t === 'text') {
      if (p.s) runs.push({ t: 'text', s: p.s });
      continue;
    }
    if (isPseudoMath(p.s)) {
      // 伪公式：还原成裸文字，跟在同一个文字段里
      runs.push({ t: 'text', s: p.s });
      continue;
    }
    try {
      const img = await texToPng(p.s, p.d);
      media.set(img.name, img.bytes);
      runs.push({ t: 'img', name: img.name, w: img.w, h: img.h });
      hasMath = true;
    } catch (e) {
      // 单个公式失败不影响整份讲义：退回可读的源码文字
      runs.push({ t: 'text', s: (p.d ? '$$' : '$') + p.s + (p.d ? '$$' : '$') });
    }
  }
  return { runs, hasMath };
}

export const _loadMathJax = loadMathJax;
