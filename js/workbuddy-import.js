/* Pure preview parser. Returned strings are untrusted text/Markdown, not HTML.
 * Render only the supported inline image syntax using the returned image map;
 * disable raw HTML, other image syntax and automatic remote media in the UI.
 */
(function (root) {
  'use strict';

  const format = 'mathbank.exam-bundle';
  const limits = Object.freeze({
    jsonBytes: 12 * 1024 * 1024, questions: 300, images: 200,
    imageBytes: 2 * 1024 * 1024, totalImageBytes: 8 * 1024 * 1024,
    dimension: 8192, pixels: 16 * 1024 * 1024, refsPerQuestion: 24,
    markdownChars: 32000, fieldChars: 512
  });
  const types = new Set(['single_choice', 'multi_choice', 'fill_in_blank',
    'detailed_answer', 'drawing', 'experiment']);
  const difficulties = new Map([
    ['normal', 'normal'], ['easy_error', 'easy_error'], ['challenge', 'challenge'],
    ['qiangji', 'qiangji'], ['easy', 'easy_error'], ['hard', 'challenge'],
    ['difficult', 'challenge'], ['medium', 'normal'], ['basic', 'normal']
  ]);
  const rootKeys = new Set(['type', 'format', 'schema', 'version', 'questions',
    'data', 'images', 'title', 'source', 'metadata', 'created_at', 'exported_at']);
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const hasStem = q => record(q) && typeof q.content === 'string' && q.content.trim() !== '';
  const imageName = name => typeof name === 'string' && name.length <= 128 &&
    /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.(?:png|jpe?g)$/iu.test(name) && !name.includes('..');

  function byteLength(s) {
    let n = 0;
    for (const c of s) {
      const v = c.codePointAt(0);
      n += v < 128 ? 1 : v < 2048 ? 2 : v < 65536 ? 3 : 4;
      if (n > limits.jsonBytes) break;
    }
    return n;
  }

  function dimensionOK(w, h) {
    return w > 0 && h > 0 && w <= limits.dimension && h <= limits.dimension &&
      w * h <= limits.pixels;
  }

  // Lightweight container/header checks, not a raster decoder.
  function rasterOK(bytes, mime) {
    const n = bytes.length;
    const u16 = i => bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1);
    const u32 = i => u16(i) * 65536 + u16(i + 2);
    if (mime === 'png') {
      if (n < 57 || !bytes.startsWith('\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR') ||
          !dimensionOK(u32(16), u32(20))) return false;
      let idat = false;
      for (let i = 8; i + 12 <= n;) {
        const size = u32(i), tag = bytes.slice(i + 4, i + 8);
        if (size > n - i - 12 || !/^[a-zA-Z]{4}$/.test(tag) ||
            (i !== 8 && tag === 'IHDR') || ['acTL', 'fcTL', 'fdAT'].includes(tag)) return false;
        if (tag === 'IDAT' && size) idat = true;
        if (tag === 'IEND') return idat && size === 0 && i + 12 === n;
        i += size + 12;
      }
      return false;
    }
    if (n < 12 || !bytes.startsWith('\xff\xd8') || !bytes.endsWith('\xff\xd9')) return false;
    let dimensions = false;
    for (let i = 2; i + 4 <= n;) {
      if (bytes.charCodeAt(i++) !== 255) return false;
      while (bytes.charCodeAt(i) === 255) i++;
      const marker = bytes.charCodeAt(i++);
      const size = u16(i);
      if (!(size >= 2 && i + size <= n - 2)) return false;
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (dimensions || size < 11 || !dimensionOK(u16(i + 5), u16(i + 3))) return false;
        dimensions = true;
      }
      if (marker === 0xda) return dimensions && size >= 8 && i + size < n - 2;
      i += size;
    }
    return false;
  }

  function parse(text) {
    const result = { ok: false, questions: [], images: Object.create(null), errors: [] };
    function issue(scope, code, message, index) {
      result.errors.push(index === undefined ? { scope, code, message } : { scope, code, message, index });
      return result;
    }
    const fail = (code, msg) => issue('bundle', code, msg);
    if (typeof text !== 'string') return fail('INPUT_TYPE', '需要 UTF-8 JSON 文本');
    if (text.length > limits.jsonBytes || byteLength(text) > limits.jsonBytes) {
      return fail('INPUT_LIMIT', 'JSON 文件超过大小上限');
    }
    let bundle;
    try { bundle = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch (_) { return fail('INVALID_JSON', '不是严格 JSON，不能包含代码围栏或未转义字符'); }
    if (!record(bundle) || Object.keys(bundle).some(k => !rootKeys.has(k))) {
      return fail('BUNDLE_SCHEMA', '不是支持的拆题包（不接受备份或分享包）');
    }
    const markers = ['type', 'format', 'schema'].filter(k => own(bundle, k));
    if (markers.some(k => bundle[k] !== format) || (own(bundle, 'version') && bundle.version !== 1)) {
      return fail('BUNDLE_FORMAT', '拆题包标识或版本不受支持');
    }
    const usingData = own(bundle, 'data');
    if (usingData && (own(bundle, 'questions') || !markers.length)) {
      return fail('BUNDLE_SCHEMA', 'data 需要明确的拆题包标识，且不能与 questions 同时存在');
    }
    const rows = usingData ? bundle.data : bundle.questions;
    if (!Array.isArray(rows) || !rows.length) return fail('QUESTIONS_REQUIRED', '需要非空的题目数组');
    if (rows.length > limits.questions) return fail('QUESTION_LIMIT', '题数超过上限');
    if (usingData && !rows.some(hasStem)) return fail('QUESTIONS_REQUIRED', 'data 中至少需要一道含题干的题目');
    const files = own(bundle, 'images') ? bundle.images : [];
    if (!Array.isArray(files)) return fail('IMAGE_SCHEMA', 'images 必须为数组（不接受图库备份）');
    if (files.length > limits.images) return fail('IMAGE_LIMIT', '图片数超过上限');

    const counts = new Map();
    const available = Object.create(null);
    let total = 0;
    for (const file of files) {
      if (record(file) && imageName(file.name)) counts.set(file.name, (counts.get(file.name) || 0) + 1);
    }
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const bad = (code, msg) => issue('image', code, msg, i + 1);
      if (!record(file) || !imageName(file.name) || typeof file.data !== 'string') {
        bad('IMAGE_SCHEMA', '图项需要安全的 PNG/JPEG 文件名与内嵌数据'); continue;
      }
      if (counts.get(file.name) !== 1) { bad('IMAGE_DUPLICATE', '拆题包内图名重复'); continue; }
      if (file.data.length > Math.ceil(limits.imageBytes / 3) * 4 + 32) {
        bad('IMAGE_SIZE', '单图超过大小上限'); continue;
      }
      const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(file.data);
      if (!m || m[0] !== file.data || m[2].length % 4 !== 0 ||
          (m[1] === 'png') !== /\.png$/i.test(file.name)) {
        bad('IMAGE_DATA', '仅接受与扩展名匹配的 PNG/JPEG Base64 data URI'); continue;
      }
      const pad = m[2].endsWith('==') ? 2 : m[2].endsWith('=') ? 1 : 0;
      const size = m[2].length / 4 * 3 - pad;
      if (size > limits.imageBytes) { bad('IMAGE_SIZE', '单图超过大小上限'); continue; }
      total += size;
      if (total > limits.totalImageBytes) return fail('IMAGE_TOTAL_LIMIT', '嵌入图片总大小超过上限');
      try {
        const bytes = atob(m[2]);
        if (btoa(bytes) !== m[2] || !rasterOK(bytes, m[1])) throw new Error();
        available[file.name] = file.data;
      } catch (_) { bad('IMAGE_RASTER', '图片编码、容器或尺寸不受支持'); }
    }

    result.ok = true;
    for (let i = 0; i < rows.length; i++) {
      const q = rows[i];
      try {
        if (!hasStem(q)) throw ['STEM_REQUIRED', '需要非空文本题干 content'];
        const row = { index: i + 1 };
        for (const key of ['content', 'answer_markdown', 'question_type', 'difficulty',
          'category_compulsory', 'category_chapter', 'category_knowledge', 'subject', 'source', 'grade', 'edition']) {
          const markdown = key === 'content' || key === 'answer_markdown';
          const value = q[key] == null ? '' : q[key];
          if (typeof value !== 'string' || value.length > (markdown ? limits.markdownChars : limits.fieldChars) ||
              /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
            throw ['FIELD_VALUE', key + ' 必须是限长文本'];
          }
          row[key] = markdown ? value : value.trim();
        }
        row.question_type ||= 'detailed_answer';
        if (!types.has(row.question_type)) throw ['QUESTION_TYPE', '题型不受支持'];
        row.difficulty = difficulties.get(row.difficulty || 'normal');
        if (!row.difficulty) throw ['DIFFICULTY', '难度不受支持'];

        function requireImage(name) {
          if (!imageName(name)) throw ['IMAGE_REFERENCE', '图引用必须是本包的 PNG/JPEG 文件名'];
          if (!own(available, name)) throw ['IMAGE_MISSING', '引用图不存在或未通过校验'];
          return name;
        }
        function scan(markdown) {
          if (/<(?:\/?[a-z][a-z0-9:-]*(?=[\s/>])[^<>]*>|[!?])/i.test(markdown)) {
            throw ['MARKDOWN_HTML', '题干和解析不接受原始 HTML'];
          }
          const refs = new Set();
          const token = /!\[([^\[\]\\\r\n]*)\]\(([^()\s]+)\)/y;
          let start = markdown.indexOf('![');
          while (start !== -1) {
            token.lastIndex = start;
            const match = token.exec(markdown);
            if (!match || markdown[start - 1] === '\\') {
              throw ['IMAGE_SYNTAX', '仅支持 ![说明](本包图片名) 的内联图引用'];
            }
            refs.add(requireImage(match[2]));
            if (refs.size > limits.refsPerQuestion) throw ['IMAGE_REF_LIMIT', '单题图片数超过上限'];
            start = markdown.indexOf('![', token.lastIndex);
          }
          return [...refs];
        }
        const stem = scan(row.content), answer = scan(row.answer_markdown);
        const inline = new Set([...stem, ...answer]), extra = new Set();
        for (const key of ['referenced_images', 'image_paths']) {
          if (!own(q, key)) continue;
          if (!Array.isArray(q[key])) throw ['IMAGE_REFERENCE', key + ' 必须是文件名数组'];
          if (q[key].length > limits.refsPerQuestion) throw ['IMAGE_REF_LIMIT', '单题图片引用超过上限'];
          for (const name of q[key]) {
            requireImage(name);
            if (!inline.has(name)) extra.add(name);
          }
        }
        const all = [...inline, ...extra];
        if (all.length > limits.refsPerQuestion) throw ['IMAGE_REF_LIMIT', '单题图片数超过上限'];
        row.imageRefs = { stem, answer, extra: [...extra] };
        row.referenced_images = all;
        for (const name of all) result.images[name] = available[name];
        result.questions.push(row);
      } catch (err) {
        if (!Array.isArray(err)) throw err;
        issue('question', err[0], err[1], i + 1);
      }
    }
    return result;
  }

  const api = Object.freeze({ parse, limits });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WorkBuddyImport = api;
})(globalThis);
