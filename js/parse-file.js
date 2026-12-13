/* ============ 题目文件解析（零依赖 · 纯浏览器端） ============
   给「题目批量上传」用：把老师手里的表格/文档在浏览器里拆成 {headers, rows}，
   不经过服务端，也不塞示例数据。支持：

   - .csv / .tsv / .txt  RFC4180：引号包裹、引号内逗号与换行、"" 转义、BOM、CRLF/LF；
                        分隔符按首行在 , \t ; 里自动判定。
   - .xlsx               自己读 zip（EOCD → central directory → local header），
                        deflate 用浏览器内置 DecompressionStream('deflate-raw')，
                        stored 直接取；读 workbook.xml / rels / 第一个 sheet / sharedStrings。
   - .docx               同一个 zip 读取器，读 word/document.xml：先看有没有表格，
                        没有就按 <w:p> 分段，按「题干：/答案：/解析：」或编号切题。
   - .xls                老二进制 BIFF，浏览器端不解析，明确让老师另存为 xlsx。

   对外只有 ParseFile.parse(file) → Promise<{headers, rows, sheet, warnings, meta}>，
   失败抛 Error（message 是给老师看的原话，不含堆栈）。
*/
window.ParseFile = (function () {
  const TD = new TextDecoder('utf-8');

  function fail(msg) { throw new Error(msg); }

  function kindOf(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  /* ---------------- 文本类：RFC4180 ---------------- */
  function stripBOM(t) { return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t; }

  /* 首行的分隔符判定：只在引号外面数，避免把「题干」里的逗号当成列分隔 */
  function pickDelimiter(text) {
    const count = { ',': 0, '\t': 0, ';': 0 };
    let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') { if (text[i + 1] === '"') i++; else inQ = false; }
        continue;
      }
      if (c === '"') { inQ = true; continue; }
      if (c === '\n' || c === '\r') break;
      if (Object.prototype.hasOwnProperty.call(count, c)) count[c]++;
    }
    let best = ',', n = -1;
    [',', '\t', ';'].forEach(function (d) {
      if (count[d] > n) { n = count[d]; best = d; }
    });
    return n > 0 ? best : ',';
  }

  function parseDelimited(raw, delim) {
    let text = stripBOM(String(raw == null ? '' : raw));
    text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const rows = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQ = false;
        } else field += c;
        continue;
      }
      if (c === '"') {
        /* 引号只在字段开头才有包裹语义（RFC4180） */
        if (field === '') inQ = true; else field += c;
        continue;
      }
      if (c === delim) { row.push(field); field = ''; continue; }
      if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
      field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    /* 整行都是空白的不算数据 */
    return rows.filter(function (r) { return r.some(function (v) { return String(v).trim() !== ''; }); });
  }

  function headerize(rows) {
    const head = rows[0].map(function (h) { return String(h).trim(); });
    let last = head.length - 1;
    while (last >= 0 && head[last] === '') last--;
    const headers = head.slice(0, last + 1).map(function (h, i) { return h || ('列' + (i + 1)); });
    const body = rows.slice(1).map(function (r) {
      const out = [];
      for (let i = 0; i < headers.length; i++) out.push(r[i] == null ? '' : String(r[i]).trim());
      return out;
    });
    return { headers: headers, rows: body };
  }

  function parseText(name, text) {
    const raw = stripBOM(String(text == null ? '' : text));
    if (!raw.trim()) fail('文件是空的：' + name);
    const delim = pickDelimiter(raw);
    const rows = parseDelimited(raw, delim);
    if (!rows.length) fail('没有解析出任何行：' + name);
    const warnings = [];
    const out = headerize(rows);
    const seen = {};
    out.headers.forEach(function (h) {
      if (h.indexOf('列') === 0 && /^列\d+$/.test(h)) warnings.push('第 ' + (Number(h.slice(1)) || 0) + ' 列没有列名');
      if (seen[h]) warnings.push('列名重复：' + h);
      seen[h] = 1;
    });
    return {
      headers: out.headers, rows: out.rows, sheet: name,
      warnings: warnings,
      meta: { format: kindOf(name) || 'txt', delimiter: delim === '\t' ? 'TAB' : delim, rawRows: rows.length }
    };
  }

  /* ---------------- zip 读取（xlsx / docx 共用） ---------------- */
  function zipOpen(buf) {
    const dv = new DataView(buf);
    const u16 = function (o) { return dv.getUint16(o, true); };
    const u32 = function (o) { return dv.getUint32(o, true); };
    const bytes = new Uint8Array(buf);

    let eocd = -1;
    const min = Math.max(0, dv.byteLength - 65558);
    for (let i = dv.byteLength - 22; i >= min; i--) {
      if (u32(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) fail('不是有效的 Office 文件：找不到 zip 目录（可能不是 xlsx/docx，或者文件被截断）');

    const count = u16(eocd + 10);
    const cdOff = u32(eocd + 16);
    if (cdOff === 0xffffffff) fail('这个文件用了 zip64，浏览器端暂不支持；请另存为标准 xlsx 再上传');

    const entries = {};
    let p = cdOff;
    for (let i = 0; i < count && p + 46 <= dv.byteLength; i++) {
      if (u32(p) !== 0x02014b50) break;
      const method = u16(p + 10);
      const compSize = u32(p + 20);
      const nameLen = u16(p + 28);
      const extraLen = u16(p + 30);
      const cmtLen = u16(p + 32);
      const localOff = u32(p + 42);
      if (compSize === 0xffffffff || localOff === 0xffffffff) fail('zip64 条目暂不支持：请另存为标准 xlsx');
      const name = TD.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      entries[name] = { name: name, method: method, compSize: compSize, localOff: localOff };
      p += 46 + nameLen + extraLen + cmtLen;
    }
    if (!Object.keys(entries).length) fail('不是有效的 Office 文件：zip 目录是空的');

    function rawOf(e) {
      const off = e.localOff;
      if (u32(off) !== 0x04034b50) fail('zip 条目损坏：' + e.name);
      const nl = u16(off + 26), el = u16(off + 28);
      const start = off + 30 + nl + el;
      if (start + e.compSize > bytes.length) fail('zip 条目越界：' + e.name);
      return bytes.subarray(start, start + e.compSize);
    }

    async function inflateRaw(chunk) {
      /* 复制成独立的 ArrayBuffer：Blob 拿 view 也行，但复制一份避免共享大 buffer */
      if (typeof DecompressionStream !== 'function') {
        fail('当前浏览器不支持 DecompressionStream，解不开 xlsx 的压缩包；请用新版 Chrome / Edge / Safari，或先把表格另存为 CSV 再上传');
      }
      const ab = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([ab]).stream().pipeThrough(ds);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    async function read(name) {
      const e = entries[name];
      if (!e) return null;
      const chunk = rawOf(e);
      if (e.method === 0) return chunk;
      if (e.method === 8) return await inflateRaw(chunk);
      fail('zip 压缩方式不支持（method ' + e.method + '）：' + name);
    }

    function has(name) { return !!entries[name]; }
    function names() { return Object.keys(entries); }

    return { read: read, has: has, names: names };
  }

  /* ---------------- 轻量 XML 读取 ---------------- */
  function unxml(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, function (m, k) {
      if (k[0] === '#') {
        const n = k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
        return isFinite(n) ? String.fromCodePoint(n) : m;
      }
      const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
      return map[k] != null ? map[k] : m;
    });
  }
  function attrsOf(s) {
    const out = {};
    String(s || '').replace(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, function (m, k, v1, v2) {
      out[k] = unxml(v1 != null ? v1 : v2);
      return m;
    });
    return out;
  }
  /* 只取一级子标签的文本（v / t），不跨标签 */
  function firstTag(xml, tag) {
    const re = new RegExp('<(?:[\\w.-]+:)?' + tag + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?' + tag + '>');
    const m = re.exec(String(xml || ''));
    return m ? unxml(m[1]) : '';
  }
  function allTag(xml, tag) {
    const re = new RegExp('<(?:[\\w.-]+:)?' + tag + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?' + tag + '>', 'g');
    const out = [];
    let m;
    while ((m = re.exec(String(xml || '')))) out.push(unxml(m[1]));
    return out;
  }
  /* rich text 的 <t> 全部拼接；<rPh>（拼音注音）不是正文，先去干净 */
  function joinTextRuns(inner) {
    const clean = String(inner || '').replace(/<(?:[\w.-]+:)?rPh\b[\s\S]*?<\/(?:[\w.-]+:)?rPh>/g, '');
    const re = /<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g;
    let out = '', m;
    while ((m = re.exec(clean))) out += unxml(m[1]);
    return out;
  }

  /* A..Z / AA.. 的 26 进制列号（不是 charCode-65 的糊弄版） */
  function lettersToIndex(letters) {
    let n = 0;
    for (let i = 0; i < letters.length; i++) {
      const c = letters.charCodeAt(i);
      let v;
      if (c >= 65 && c <= 90) v = c - 64;
      else if (c >= 97 && c <= 122) v = c - 96;
      else return -1;
      n = n * 26 + v;
    }
    return n - 1;
  }
  function colOfRef(ref) {
    const m = /^([A-Za-z]+)\d*$/.exec(String(ref || ''));
    return m ? lettersToIndex(m[1]) : -1;
  }

  /* ---------------- xlsx ---------------- */
  async function parseXLSX(name, buf) {
    const zip = zipOpen(buf);
    const warnings = [];

    const wbXml = zip.has('xl/workbook.xml') ? TD.decode(await zip.read('xl/workbook.xml')) : '';
    let sheetName = 'Sheet1', rid = '';
    if (wbXml) {
      const sm = /<(?:[\w.-]+:)?sheet\b([^>]*?)\/?>/.exec(wbXml);
      if (sm) {
        const a = attrsOf(sm[1]);
        sheetName = a.name || sheetName;
        rid = a['r:id'] || a.id || '';
      }
      const multi = (wbXml.match(/<(?:[\w.-]+:)?sheet\b/g) || []).length;
      if (multi > 1) warnings.push('工作簿有 ' + multi + ' 个工作表，本次只读第一个「' + sheetName + '」');
    }

    let target = '';
    if (zip.has('xl/_rels/workbook.xml.rels')) {
      const relXml = TD.decode(await zip.read('xl/_rels/workbook.xml.rels'));
      const re = /<(?:[\w.-]+:)?Relationship\b([^>]*?)\/?>/g;
      let m;
      while ((m = re.exec(relXml))) {
        const a = attrsOf(m[1]);
        if (rid && a.Id === rid) { target = a.Target || ''; break; }
      }
    }
    let sheetPath = '';
    if (target) {
      sheetPath = target.charAt(0) === '/' ? target.slice(1) : ('xl/' + target.replace(/^\.\//, ''));
      sheetPath = sheetPath.replace(/\/\.\//g, '/');
    }
    if (!sheetPath || !zip.has(sheetPath)) {
      sheetPath = 'xl/worksheets/sheet1.xml';
      if (target && !zip.has(sheetPath)) warnings.push('r:id 指向的 ' + target + ' 不存在，已回退到 xl/worksheets/sheet1.xml');
    }
    if (!zip.has(sheetPath)) fail('不是有效的 xlsx：缺 ' + sheetPath + '（读不到第一个工作表）');

    let sst = [];
    if (zip.has('xl/sharedStrings.xml')) {
      const ssXml = TD.decode(await zip.read('xl/sharedStrings.xml'));
      const re = /<(?:[\w.-]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?si>/g;
      let m;
      while ((m = re.exec(ssXml))) sst.push(joinTextRuns(m[1]));
    }

    const sheetXml = TD.decode(await zip.read(sheetPath));
    const byNo = [];
    const rowRe = /<(?:[\w.-]+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?row>)/g;
    const cellRe = /<(?:[\w.-]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?c>)/g;
    let rm, seqRow = 0;
    while ((rm = rowRe.exec(sheetXml))) {
      const ra = attrsOf(rm[1]);
      const rno = parseInt(ra.r, 10);
      const idx = isFinite(rno) ? rno - 1 : seqRow;
      seqRow = idx + 1;
      const inner = rm[2] || '';
      const cells = [];
      let cm, seqCol = 0;
      cellRe.lastIndex = 0;
      while ((cm = cellRe.exec(inner))) {
        const ca = attrsOf(cm[1]);
        const t = ca.t || '';
        const col = ca.r != null ? colOfRef(ca.r) : seqCol;
        seqCol = col + 1;
        if (col < 0) continue;
        const body = cm[2] || '';
        let val = '';
        if (t === 's') {
          const si = parseInt(firstTag(body, 'v'), 10);
          val = sst[si] != null ? sst[si] : '';
        } else if (t === 'inlineStr') {
          val = joinTextRuns(body);
        } else if (t === 'str') {
          val = firstTag(body, 'v');
        } else if (t === 'b') {
          val = firstTag(body, 'v') === '1' ? 'TRUE' : 'FALSE';
        } else if (t === 'e') {
          val = firstTag(body, 'v');
          if (val) warnings.push('第 ' + (idx + 1) + ' 行有公式错误值：' + val);
        } else {
          /* 默认数值：按 <v> 原样取字符串，大整数不会被科学计数法化 */
          val = firstTag(body, 'v');
        }
        cells[col] = val;
      }
      byNo[idx] = cells;
    }

    const matrix = [];
    byNo.forEach(function (cells, i) {
      const row = cells || [];
      const filled = row.some(function (v) { return String(v == null ? '' : v).trim() !== ''; });
      if (filled) matrix.push(row.map(function (v) { return v == null ? '' : String(v); }));
    });
    if (!matrix.length) fail('xlsx 里的第一个工作表「' + sheetName + '」没有数据');
    const out = headerize(matrix);
    if (!out.rows.length) warnings.push('只读到表头，没有数据行');
    return {
      headers: out.headers, rows: out.rows, sheet: sheetName, warnings: warnings,
      meta: { format: 'xlsx', sheetPath: sheetPath, sharedStrings: sst.length }
    };
  }

  /* ---------------- docx ---------------- */
  function docxTableRows(xml) {
    const tbls = xml.match(/<(?:[\w.-]+:)?tbl\b[\s\S]*?<\/(?:[\w.-]+:)?tbl>/g) || [];
    const out = [];
    tbls.forEach(function (tbl) {
      const trs = tbl.match(/<(?:[\w.-]+:)?tr\b[\s\S]*?<\/(?:[\w.-]+:)?tr>/g) || [];
      const rows = [];
      trs.forEach(function (tr) {
        const tcs = tr.match(/<(?:[\w.-]+:)?tc\b[\s\S]*?<\/(?:[\w.-]+:)?tc>/g) || [];
        const cells = tcs.map(function (tc) {
          const texts = tc.match(/<(?:[\w.-]+:)?t\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?t>/g) || [];
          return texts.map(unxml).join('').replace(/\s+/g, ' ').trim();
        });
        let last = cells.length - 1;
        while (last >= 0 && cells[last] === '') last--;
        if (last >= 0) rows.push(cells.slice(0, last + 1));
      });
      if (rows.length) out.push(rows);
    });
    return out;
  }

  function docxParagraphs(xml) {
    const out = [];
    const re = /<(?:[\w.-]+:)?p\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?p>)/g;
    let m;
    while ((m = re.exec(xml))) {
      const inner = String(m[1] || '')
        .replace(/<(?:[\w.-]+:)?tab\b[^>]*\/>/g, '\t')
        .replace(/<(?:[\w.-]+:)?br\b[^>]*\/>/g, '\n')
        .replace(/<(?:[\w.-]+:)?br\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?br>/g, '\n');
      const texts = inner.match(/<(?:[\w.-]+:)?t\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?t>/g) || [];
      out.push(texts.map(unxml).join('').trim());
    }
    return out;
  }

  const DOC_LABELS = [
    { key: 'stem', head: '题干', re: /^(?:题干|题目|试题|问题)\s*[:：]\s*/ },
    { key: 'answer', head: '答案', re: /^(?:参考答案|答案)\s*[:：]\s*/ },
    { key: 'analysis', head: '解析', re: /^(?:解析|解答|分析)\s*[:：]\s*/ },
    { key: 'type', head: '题型', re: /^题型\s*[:：]\s*/ },
    { key: 'difficulty', head: '难度', re: /^难度\s*[:：]\s*/ },
    { key: 'knowledgePoints', head: '知识点', re: /^(?:知识点|考点)\s*[:：]\s*/ },
    { key: 'grade', head: '年级', re: /^年级\s*[:：]\s*/ },
    { key: 'source', head: '来源', re: /^(?:来源|出处)\s*[:：]\s*/ }
  ];
  const DOC_NO = /^\s*(?:\d{1,3}\s*[.、．)）]|[（(]\s*\d{1,3}\s*[)）])/;

  function docxRecords(lines) {
    const recs = [];
    let cur = null, labeled = false;
    function flush() { if (cur && (cur.stem || '').trim()) recs.push(cur); cur = null; }
    lines.forEach(function (line) {
      const raw = String(line || '');
      const text = raw.trim();
      if (!text) { flush(); return; }
      let hit = null;
      for (let i = 0; i < DOC_LABELS.length; i++) {
        if (DOC_LABELS[i].re.test(text)) { hit = DOC_LABELS[i]; break; }
      }
      if (hit) {
        labeled = true;
        const body = text.replace(hit.re, '');
        if (hit.key === 'stem') {
          flush();
          cur = { stem: body };
        } else {
          if (!cur) {
            if (recs.length) { recs[recs.length - 1][hit.key] = body; return; }
            cur = { stem: '' };
          }
          cur[hit.key] = cur[hit.key] ? (cur[hit.key] + '\n' + body) : body;
        }
        return;
      }
      if (DOC_NO.test(text)) {
        flush();
        cur = { stem: text };
        return;
      }
      if (cur && cur.stem) cur.stem += '\n' + text;
      else if (cur) cur.stem = text;
      else cur = { stem: text };
    });
    flush();
    return { recs: recs, labeled: labeled };
  }

  function parseDOCX(name, buf) {
    return Promise.resolve().then(async function () {
      const zip = zipOpen(buf);
      if (!zip.has('word/document.xml')) fail('不是有效的 docx：缺 word/document.xml（可能是 .doc 老格式，请另存为 .docx）');
      const xml = TD.decode(await zip.read('word/document.xml'));
      const warnings = [];

      const tables = docxTableRows(xml);
      if (tables.length && tables[0].length >= 2 && tables[0][0].length >= 2) {
        const matrix = tables[0];
        const out = headerize(matrix);
        if (tables.length > 1) warnings.push('文档里有 ' + tables.length + ' 张表格，本次只读第一张');
        return {
          headers: out.headers, rows: out.rows, sheet: '正文表格', warnings: warnings,
          meta: { format: 'docx', via: 'table' }
        };
      }

      const lines = docxParagraphs(xml);
      if (!lines.some(function (l) { return l.trim(); })) fail('docx 的正文是空的：' + name);
      const r = docxRecords(lines);
      if (!r.recs.length) fail('docx 里没有找到可用的题目段落：' + name);
      if (!r.labeled) {
        warnings.push('没有识别到「题干：/答案：/解析：」这类标签，按空行切成 ' + r.recs.length +
          ' 段，每段作为 1 行题干；答案与解析列需要老师另填');
      }
      const heads = ['题干'];
      const keys = ['stem'];
      ['answer', 'analysis', 'type', 'difficulty', 'knowledgePoints', 'grade', 'source'].forEach(function (k) {
        if (r.recs.some(function (x) { return x[k] != null; })) {
          const h = DOC_LABELS.find(function (l) { return l.key === k; });
          heads.push(h.head); keys.push(k);
        }
      });
      const rows = r.recs.map(function (x) {
        return keys.map(function (k) { return String(x[k] == null ? '' : x[k]).replace(/\s*\n\s*/g, ' ').trim(); });
      });
      return {
        headers: heads, rows: rows, sheet: '正文段落', warnings: warnings,
        meta: { format: 'docx', via: 'paragraph', paragraphs: lines.filter(function (l) { return l.trim(); }).length }
      };
    });
  }

  /* ---------------- 对外入口 ---------------- */
  function readAsArrayBuffer(file) {
    return new Promise(function (res, rej) {
      const rd = new FileReader();
      rd.onload = function () { res(rd.result); };
      rd.onerror = function () { rej(new Error('文件读取失败：' + (file && file.name))); };
      rd.readAsArrayBuffer(file);
    });
  }
  function readAsText(file) {
    return new Promise(function (res, rej) {
      const rd = new FileReader();
      rd.onload = function () { res(String(rd.result == null ? '' : rd.result)); };
      rd.onerror = function () { rej(new Error('文件读取失败：' + (file && file.name))); };
      rd.readAsText(file, 'utf-8');
    });
  }

  async function parse(file) {
    if (!file) fail('没有选择文件');
    const name = file.name || '';
    const ext = kindOf(name);
    if (ext === 'xls') fail('.xls 是老版 Excel 的二进制格式，浏览器端不解析；请在 Excel 里「另存为 .xlsx」再上传');
    if (ext !== 'csv' && ext !== 'tsv' && ext !== 'txt' && ext !== 'xlsx' && ext !== 'docx') {
      fail('不支持的文件类型：' + (ext ? '.' + ext : name) + '；请上传 .xlsx / .csv / .tsv / .txt / .docx');
    }
    const size = file.size || 0;
    if (size > 30 * 1024 * 1024) fail('文件太大（' + (size / 1048576).toFixed(1) + ' MB），请拆成 30MB 以内再传');
    if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return parseText(name, await readAsText(file));
    const buf = await readAsArrayBuffer(file);
    if (!buf || buf.byteLength < 4) fail('文件是空的：' + name);
    if (ext === 'xlsx') return await parseXLSX(name, buf);
    return await parseDOCX(name, buf);
  }

  return {
    parse: parse,
    parseText: parseText,
    parseDelimited: parseDelimited,
    pickDelimiter: pickDelimiter,
    lettersToIndex: lettersToIndex,
    kindOf: kindOf
  };
})();
