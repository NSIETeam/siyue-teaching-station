import {createHash} from 'node:crypto';
import {catalog, questionSchema, stageOf, subjectOf} from './catalog.js';

const CORE_KEYS = new Set(Object.keys(questionSchema.properties));
const MEDIA_KIND = {
  'image/png': 'image', 'image/jpeg': 'image', 'image/webp': 'image',
  'audio/mpeg': 'audio', 'audio/wav': 'audio', 'video/mp4': 'video', 'application/pdf': 'attachment'
};
const limits = catalog().uploadLimits;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 40000) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const result = String(value).trim();
  return result.length <= max ? result : null;
};
/** 区分“缺失”与“超长”，让教师知道该补内容还是该删减。 */
const required = (input, key, max, label, errors) => {
  const value = text(input[key], max);
  if (value === null) issue(errors, key, `${label}超过${max}字，请删减`);
  else if (!value) issue(errors, key, `${label}必填`);
  return value;
};
function issue(list, path, message) { list.push({path, message}); }

function decodeAsset(asset, index, errors) {
  const path = `assets[${index}]`;
  if (!object(asset)) { issue(errors, path, '附件必须是对象'); return null; }
  const id = text(asset.id, 60), mediaType = text(asset.mediaType, 100), kind = text(asset.kind, 20);
  if (!id || !/^[A-Za-z0-9_-]{1,60}$/.test(id)) issue(errors, path + '.id', '附件 ID 只能含字母、数字、下划线和连字符');
  if (!MEDIA_KIND[mediaType] || MEDIA_KIND[mediaType] !== kind) issue(errors, path + '.mediaType', '附件类型与 kind 不匹配或不受支持');
  if (typeof asset.dataBase64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(asset.dataBase64) || asset.dataBase64.length % 4) {
    issue(errors, path + '.dataBase64', '附件必须是标准 Base64（不要带 data: 前缀）'); return null;
  }
  const data = Buffer.from(asset.dataBase64, 'base64');
  if (!data.length) issue(errors, path + '.dataBase64', '附件不能为空');
  if (data.length > limits.bytesPerAsset) issue(errors, path + '.dataBase64', '单个附件不能超过 5MB');
  const sha256 = createHash('sha256').update(data).digest('hex');
  return {
    metadata: {id, kind, mediaType, altText: text(asset.altText, 500) ?? '', sha256, size: data.length},
    data, sha256
  };
}

export function normalizeQuestion(input, {allowMissingRights = false} = {}) {
  const errors = [], warnings = [];
  if (!object(input)) return {question: null, assets: [], errors: [{path: '', message: '题目必须是 JSON 对象'}], warnings};
  for (const key of Object.keys(input)) {
    if (key !== '_row' && !CORE_KEYS.has(key)) issue(errors, key, '未定义的核心字段；学科专属信息放 subjectExtensions');
  }
  const schemaVersion = text(input.schemaVersion, 10);
  if (schemaVersion !== '1.0') issue(errors, 'schemaVersion', '必须是 1.0');
  const subject = subjectOf(input.subject), stage = stageOf(input.stage);
  if (!subject) issue(errors, 'subject', '学科不在目录中，请先读取题库目录');
  if (!stage) issue(errors, 'stage', '学段必须是 primary/junior/senior 或小学/初中/高中');
  if (subject && stage && !subject.stages.includes(stage.code)) issue(errors, 'stage', `${subject.name}暂未开放${stage.name}学段，可使用 other 并说明校本课程`);
  const grade = required(input, 'grade', 40, '年级', errors);
  const questionType = required(input, 'questionType', 40, '题型', errors);
  const stem = required(input, 'stem', 40000, '题干', errors);
  if (stem && /(?<!\d)1[3-9]\d{9}(?!\d)/.test(stem)) issue(warnings, 'stem', '疑似含完整手机号，请确认是题目情境而非学生/教师个人信息');

  const options = [];
  if (input.options !== undefined) {
    if (!Array.isArray(input.options) || input.options.length > 30) issue(errors, 'options', '选项必须是最多30项的数组');
    else input.options.forEach((option, index) => {
      if (!object(option)) { issue(errors, `options[${index}]`, '选项必须是 {key,text}'); return; }
      const key = text(option.key, 12), value = text(option.text, 10000);
      if (!key || !value) issue(errors, `options[${index}]`, '选项 key 和 text 必填');
      options.push({key: key ?? '', text: value ?? ''});
    });
  }
  if (/选择/.test(questionType ?? '') && options.length < 2) issue(warnings, 'options', '选择题建议保留完整选项，复核时必须核对');

  const knowledgePoints = [];
  if (input.knowledgePoints !== undefined) {
    if (!Array.isArray(input.knowledgePoints) || input.knowledgePoints.length > 30) issue(errors, 'knowledgePoints', '知识点必须是最多30项的数组');
    else input.knowledgePoints.forEach((point, index) => {
      if (!object(point)) { issue(errors, `knowledgePoints[${index}]`, '知识点必须是 {name,id?,path?,textbookVersion?}'); return; }
      const name = text(point.name, 200);
      if (!name) issue(errors, `knowledgePoints[${index}].name`, '知识点名称必填');
      knowledgePoints.push({name: name ?? '', ...(text(point.id, 120) ? {id: text(point.id, 120)} : {}),
        ...(text(point.path, 1000) ? {path: text(point.path, 1000)} : {}),
        ...(text(point.textbookVersion, 200) ? {textbookVersion: text(point.textbookVersion, 200)} : {})});
    });
  }
  if (!knowledgePoints.length) issue(warnings, 'knowledgePoints', '尚未定位知识点，可暂存待补全，但不能复核通过');

  const rawDifficulty = input.difficulty;
  const difficulty = {knowledge: text(rawDifficulty?.knowledge, 5), task: text(rawDifficulty?.task, 5), rationale: text(rawDifficulty?.rationale, 1000) ?? ''};
  if (!['A', 'S', 'S+'].includes(difficulty.knowledge)) issue(errors, 'difficulty.knowledge', '知识难度必须是 A、S 或 S+');
  if (!['A', 'S', 'S+'].includes(difficulty.task)) issue(errors, 'difficulty.task', '题型/任务难度必须是 A、S 或 S+');
  if (!difficulty.rationale) issue(warnings, 'difficulty.rationale', '建议写一句相对本学段和已学范围的定级依据');

  const rawMaterial = object(input.material) ? input.material : {};
  const material = {groupId: text(rawMaterial.groupId, 120) ?? '', text: text(rawMaterial.text, 40000) ?? '',
    assetIds: Array.isArray(rawMaterial.assetIds) ? rawMaterial.assetIds.filter(id => typeof id === 'string').slice(0, 8) : []};
  if (material.text && !material.groupId) issue(warnings, 'material.groupId', '共用材料建议设置稳定 groupId，同组小问共享材料');

  const source = object(input.source) ? input.source : {};
  const normalizedSource = {
    kind: text(source.kind, 40), title: text(source.title, 500), region: text(source.region, 100) ?? '',
    exam: text(source.exam, 300) ?? '', page: text(source.page, 80) ?? '', questionNo: text(source.questionNo, 80) ?? '',
    license: text(source.license, 500) ?? '', attribution: text(source.attribution, 500) ?? '', url: text(source.url, 2000) ?? ''
  };
  if (source.year !== undefined && source.year !== '') {
    const year = Number(source.year);
    if (!Number.isInteger(year) || year < 1900 || year > 2200) issue(errors, 'source.year', '年份必须是1900至2200之间的整数');
    else normalizedSource.year = year;
  }
  if (!['teacher_provided', 'original', 'licensed', 'school_internal'].includes(normalizedSource.kind)) issue(errors, 'source.kind', '来源类型不受支持');
  if (!normalizedSource.title) issue(errors, 'source.title', '来源名称必填；自编题也请标明教师原创');
  if (!allowMissingRights && !normalizedSource.license) issue(warnings, 'source.license', '建议注明教研室内使用、已获授权或原创等许可范围');
  if (normalizedSource.url && !/^https?:\/\//i.test(normalizedSource.url)) issue(errors, 'source.url', '来源 URL 仅允许 http/https');

  const extensions = object(input.subjectExtensions) ? structuredClone(input.subjectExtensions) : {};
  if (input.subjectExtensions !== undefined && !object(input.subjectExtensions)) issue(errors, 'subjectExtensions', '学科扩展必须是对象');
  if (subject) for (const key of Object.keys(extensions)) {
    if (!subject.extensionFields.includes(key)) issue(warnings, `subjectExtensions.${key}`, `该字段不在${subject.name}推荐扩展目录中，仍可暂存待教研确认`);
  }

  const assets = [], metadata = [], ids = new Set();
  if (input.assets !== undefined && (!Array.isArray(input.assets) || input.assets.length > limits.assetsPerQuestion)) issue(errors, 'assets', '每题最多8个附件');
  else (input.assets ?? []).forEach((asset, index) => {
    const decoded = decodeAsset(asset, index, errors);
    if (!decoded) return;
    if (ids.has(decoded.metadata.id)) issue(errors, `assets[${index}].id`, '同题附件 ID 不能重复');
    ids.add(decoded.metadata.id); assets.push(decoded); metadata.push(decoded.metadata);
  });
  if (assets.reduce((sum, asset) => sum + asset.data.length, 0) > limits.bytesPerQuestionAssets) issue(errors, 'assets', '每题附件合计不能超过20MB');
  for (const id of material.assetIds) if (!ids.has(id)) issue(errors, 'material.assetIds', `引用了不存在的附件 ${id}`);

  const answer = text(input.answer, 20000), analysis = text(input.analysis, 40000);
  if (answer === null || analysis === null) issue(errors, 'answer/analysis', '答案或解析超长或格式错误');
  const answerOrigin = text(input.answerOrigin, 30) || 'unanswered';
  if (!['source', 'teacher', 'ai_assisted', 'unanswered'].includes(answerOrigin)) issue(errors, 'answerOrigin', '答案来源不受支持');
  if (answerOrigin === 'ai_assisted') issue(warnings, 'answerOrigin', 'AI 辅助答案必须经教师复核，不能作为已核原答案');
  const visibility = text(input.visibility, 20) || 'private';
  if (!['private', 'campus'].includes(visibility)) issue(errors, 'visibility', '可见范围只能是 private 或 campus');

  const question = {
    schemaVersion: '1.0', subject: subject?.code ?? String(input.subject ?? ''), stage: stage?.code ?? String(input.stage ?? ''),
    grade: grade ?? '', questionType: questionType ?? '', stem: stem ?? '', options,
    answer: answer ?? '', answerOrigin, analysis: analysis ?? '', knowledgePoints, difficulty, material,
    source: normalizedSource, subjectExtensions: extensions, assets: metadata, visibility,
    dedupeGroup: text(input.dedupeGroup, 120) ?? ''
  };
  return {question, assets, errors, warnings};
}

export function publishIssues(question) {
  const errors = [];
  if (!question.answer?.trim()) issue(errors, 'answer', '缺参考答案，不能复核通过');
  if (question.answer?.trim() && question.answerOrigin === 'unanswered') issue(errors, 'answerOrigin', '请声明答案来源');
  if (!question.knowledgePoints?.length) issue(errors, 'knowledgePoints', '至少定位一个知识点后才能复核通过');
  if (!question.difficulty?.rationale?.trim()) issue(errors, 'difficulty.rationale', '复核通过前必须填写双轨难度依据');
  if (/选择/.test(question.questionType) && (question.options?.length ?? 0) < 2) issue(errors, 'options', '选择题至少保留两个完整选项');
  if (question.answerOrigin === 'ai_assisted') issue(errors, 'answerOrigin', 'AI 辅助答案须由教师确认后改为 teacher');
  return errors;
}
