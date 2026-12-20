export const CSV_HEADERS = [
  '题干', '学科', '学段', '年级', '题型', '选项', '答案', '答案来源', '解析',
  '知识点', '知识ID', '知识难度', '题型难度', '难度依据', '共用材料组', '共用材料',
  '来源类型', '来源名称', '地区', '年份', '试卷', '原页', '原题号', '授权说明', '署名', '来源URL',
  '学科扩展JSON', '可见范围', '去重组'
];

const columns = {
  '题干': 'stem', '题目': 'stem', '学科': 'subject', '科目': 'subject', '学段': 'stage', '年级': 'grade',
  '题型': 'questionType', '选项': 'options', '答案': 'answer', '参考答案': 'answer', '答案来源': 'answerOrigin',
  '解析': 'analysis', '知识点': 'knowledgePoints', '考点': 'knowledgePoints', '知识ID': 'knowledgeIds',
  '知识难度': 'knowledgeDifficulty', '题型难度': 'taskDifficulty', '任务难度': 'taskDifficulty', '难度依据': 'difficultyRationale',
  '共用材料组': 'materialGroupId', '材料组': 'materialGroupId', '共用材料': 'materialText', '材料正文': 'materialText',
  '来源类型': 'sourceKind', '来源名称': 'sourceTitle', '来源': 'sourceTitle', '地区': 'region', '年份': 'year',
  '试卷': 'exam', '原页': 'page', '原题号': 'questionNo', '授权说明': 'license', '许可': 'license',
  '署名': 'attribution', '来源URL': 'sourceUrl', '学科扩展JSON': 'subjectExtensions', '可见范围': 'visibility', '去重组': 'dedupeGroup'
};

/**
 * 解析 CSV，同时保留每一行在原文件中的真实起始行号（含空行、含引号内换行）。
 * 返回 [{cells, line}]；line 从 1 开始，与 Excel 左侧行号一致。
 */
export function parseCsvRows(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', quoted = false, line = 1, rowLine = 1;
  const isNewline = (char, next) => char === '\n' || (char === '\r' && next !== '\n');
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else { if (isNewline(char, source[i + 1])) line++; field += char; }
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(cell => cell.trim())) rows.push({cells: row, line: rowLine});
      row = [];
      line++;
      rowLine = line;
    } else field += char;
  }
  if (quoted) throw new Error('CSV 存在未闭合的引号');
  row.push(field);
  if (row.some(cell => cell.trim())) rows.push({cells: row, line: rowLine});
  return rows;
}

/** 兼容旧调用：只返回单元格数组。 */
export function parseCsv(text) {
  return parseCsvRows(text).map(row => row.cells);
}

function parseOptions(value, errors, row) {
  if (!value.trim()) return [];
  if (value.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* fall through to readable error */ }
    errors.push({row, path: 'options', message: '选项 JSON 无法解析'});
    return [];
  }
  return value.split(/\r?\n|\|/).map(part => part.trim()).filter(Boolean).map((part, index) => {
    const match = /^([A-Za-z]|\d{1,2})\s*[.、=:：]\s*([\s\S]+)$/.exec(part);
    return match ? {key: match[1].toUpperCase(), text: match[2]} : {key: String.fromCharCode(65 + index), text: part};
  });
}

export function csvToQuestions(text) {
  const source = String(text ?? '');
  const errors = [], warnings = [];
  if ((source.match(/\uFFFD/g) ?? []).length > 8) {
    errors.push({row: 1, path: '', message: '文件不是 UTF-8 编码（出现大量乱码）。请在 Excel 中“另存为 → CSV UTF-8（逗号分隔）”后重试。'});
    return {items: [], errors, warnings};
  }
  let rows;
  try { rows = parseCsvRows(source); }
  catch (error) { return {items: [], errors: [{row: 1, path: '', message: error.message}], warnings}; }
  if (!rows.length) return {items: [], errors: [{row: 1, path: '', message: 'CSV 没有表头'}], warnings};
  const headers = rows[0].cells.map(value => value.trim());
  const mapped = headers.map(header => columns[header] ?? null);
  headers.forEach((header, index) => { if (!mapped[index]) warnings.push({row: rows[0].line, path: header, message: '未识别列将忽略'}); });
  if (!mapped.includes('stem')) errors.push({row: rows[0].line, path: 'stem', message: '缺少“题干”列'});
  const items = [];
  for (let r = 1; r < rows.length; r++) {
    const {cells, line: row} = rows[r];
    const record = {};
    headers.forEach((_, index) => { if (mapped[index]) record[mapped[index]] = cells[index] ?? ''; });
    const knowledgeNames = String(record.knowledgePoints ?? '').split(/[;；、]/).map(v => v.trim()).filter(Boolean);
    const knowledgeIds = String(record.knowledgeIds ?? '').split(/[;；、]/).map(v => v.trim()).filter(Boolean);
    let extensions = {};
    if (String(record.subjectExtensions ?? '').trim()) {
      try {
        extensions = JSON.parse(record.subjectExtensions);
        if (!extensions || Array.isArray(extensions) || typeof extensions !== 'object') throw new Error('not object');
      } catch { errors.push({row, path: 'subjectExtensions', message: '学科扩展JSON 必须是对象'}); extensions = {}; }
    }
    items.push({
      schemaVersion: '1.0', subject: record.subject, stage: record.stage, grade: record.grade,
      questionType: record.questionType, stem: record.stem,
      options: parseOptions(String(record.options ?? ''), errors, row),
      answer: record.answer ?? '', answerOrigin: record.answerOrigin || 'unanswered', analysis: record.analysis ?? '',
      knowledgePoints: knowledgeNames.map((name, index) => ({name, ...(knowledgeIds[index] ? {id: knowledgeIds[index]} : {})})),
      difficulty: {knowledge: record.knowledgeDifficulty, task: record.taskDifficulty, rationale: record.difficultyRationale ?? ''},
      material: {groupId: record.materialGroupId ?? '', text: record.materialText ?? '', assetIds: []},
      source: {kind: record.sourceKind || 'teacher_provided', title: record.sourceTitle ?? '', region: record.region ?? '',
        ...(String(record.year ?? '').trim() ? {year: Number(record.year)} : {}), exam: record.exam ?? '', page: record.page ?? '',
        questionNo: record.questionNo ?? '', license: record.license ?? '', attribution: record.attribution ?? '', url: record.sourceUrl ?? ''},
      subjectExtensions: extensions, visibility: record.visibility || 'private', dedupeGroup: record.dedupeGroup ?? '',
      _row: row
    });
  }
  return {items, errors, warnings};
}

export function csvTemplate() {
  return '\uFEFF' + CSV_HEADERS.join(',') + '\r\n';
}
