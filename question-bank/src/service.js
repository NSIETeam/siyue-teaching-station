import {createHash, randomUUID} from 'node:crypto';
import {QuestionStore} from './store.js';
import {normalizeQuestion, publishIssues} from './validation.js';
import {stages, subjects} from './catalog.js';
import {canReviewSubject} from './auth.js';

export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

const sha256 = value => createHash('sha256').update(value).digest('hex');
const normalizeText = value => String(value ?? '').normalize('NFKC')
  .replace(/^\s*(?:第\s*\d+\s*题|\d{1,3}\s*[.、)）])\s*/, '')
  .replace(/\s+/g, ' ').trim();

/** 键序稳定的序列化：同一内容的不同键顺序必须得到相同结果。 */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

const canonical = q => JSON.stringify({
  subject: q.subject, stage: q.stage, grade: q.grade, questionType: q.questionType,
  stem: normalizeText(q.stem),
  options: (q.options ?? []).map(option => ({key: option.key, text: normalizeText(option.text)})),
  answer: normalizeText(q.answer), analysis: normalizeText(q.analysis),
  material: normalizeText(q.material?.text),
  source: `${q.source?.title ?? ''}|${q.source?.exam ?? ''}|${q.source?.questionNo ?? ''}`,
  assets: (q.assets ?? []).map(asset => asset.sha256).sort()
});
const merge = (defaults, item) => ({
  ...defaults, ...item,
  difficulty: {...defaults?.difficulty, ...item?.difficulty},
  material: {...defaults?.material, ...item?.material},
  source: {...defaults?.source, ...item?.source},
  subjectExtensions: {...defaults?.subjectExtensions, ...item?.subjectExtensions}
});
const batchView = row => row && ({
  id: row.id, requestId: row.request_id, uploaderId: row.uploader_id, uploaderName: row.uploader_name,
  channel: row.channel, fileName: row.file_name, status: row.status, total: row.total,
  accepted: row.accepted, duplicates: row.duplicates, createdAt: row.created_at,
  ...(row.questions ? {questions: row.questions.map(q => ({id: q.id, subject: q.subject, stage: q.stage,
    grade: q.grade, stem: q.stem, status: q.status, reviewNote: q.review_note}))} : {})
});
const questionView = row => row && ({
  id: row.id, batchId: row.batch_id, ownerId: row.owner_id, status: row.status,
  question: row.question, createdAt: row.created_at, updatedAt: row.updated_at,
  reviewedBy: row.reviewed_by, reviewNote: row.review_note, reviewedAt: row.reviewed_at
});

export class QuestionBankService {
  constructor({dataDir}) { this.store = new QuestionStore(dataDir); }
  close() { this.store.close(); }

  prepare({items, defaults = {}, rightsConfirmed}, uploaderId = null) {
    const errors = [], warnings = [];
    if (rightsConfirmed !== true) errors.push({index: -1, path: 'rightsConfirmed', message: '必须确认拥有上传与教研室教研使用权限，且已移除学生个人信息'});
    if (!Array.isArray(items) || items.length < 1 || items.length > 200) {
      errors.push({index: -1, path: 'items', message: '每批必须包含1至200道题'});
      return {errors, warnings, entries: [], duplicates: []};
    }
    const seen = new Map(), duplicates = [], entries = [];
    items.forEach((raw, index) => {
      const normalized = normalizeQuestion(merge(defaults, raw));
      const row = raw?._row;
      const prefix = issue => ({index, ...(row ? {row} : {}), ...issue});
      errors.push(...normalized.errors.map(prefix));
      warnings.push(...normalized.warnings.map(prefix));
      if (!normalized.question) return;
      const fingerprint = sha256(canonical(normalized.question));
      const existing = seen.get(fingerprint) ?? this.store.duplicate(fingerprint);
      if (existing) {
        const inBatch = seen.has(fingerprint);
        const mine = !inBatch && uploaderId && existing.owner_id === uploaderId;
        duplicates.push({index, ...(row ? {row} : {}),
          ...(mine ? {existingQuestionId: existing.id} : {}),
          reason: inBatch ? '本批次内容重复' : (mine ? '你已上传过相同题目' : '题库已有相同题目')});
        return;
      }
      seen.set(fingerprint, {id: null});
      const completeness = publishIssues(normalized.question);
      entries.push({index, question: normalized.question, assets: normalized.assets, fingerprint,
        status: completeness.length ? 'needs_completion' : 'pending_review', completeness, warnings: normalized.warnings});
    });
    return {errors, warnings, entries, duplicates};
  }

  validate(input, user = null) {
    const result = this.prepare(input, user?.id ?? null);
    return {
      valid: result.errors.length === 0, total: Array.isArray(input.items) ? input.items.length : 0,
      accepted: result.entries.length, duplicates: result.duplicates, errors: result.errors, warnings: result.warnings,
      items: result.entries.map(entry => ({index: entry.index, status: entry.status, completeness: entry.completeness,
        question: entry.question}))
    };
  }

  upload(user, input, channel) {
    if (!['teacher', 'agent'].includes(user.role)) throw new HttpError(403, '只有教师或 Agent 可以上传');
    const requestId = String(input.requestId ?? '');
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(requestId)) throw new HttpError(400, 'requestId 必须是8至128位字母、数字或 . _ : -，推荐 UUID');
    const requestHash = sha256(stableStringify({items: input.items, defaults: input.defaults ?? {}, rightsConfirmed: input.rightsConfirmed}));
    const previous = this.store.batchByRequest(user.id, requestId);
    if (previous) {
      if (previous.request_hash !== requestHash) throw new HttpError(409, '同一 requestId 已用于不同内容，请换用新 UUID');
      return {...batchView(this.store.batch(previous.id)), idempotent: true};
    }
    const prepared = this.prepare(input, user.id);
    if (prepared.errors.length) throw new HttpError(422, '校验失败，本批次未写入任何题目', {errors: prepared.errors, warnings: prepared.warnings});
    const createdAt = new Date().toISOString();
    const questions = prepared.entries.map(entry => {
      const id = randomUUID();
      const assets = entry.assets.map(asset => ({...asset.metadata, id: randomUUID(), data: asset.data}));
      entry.question.assets = entry.question.assets.map((metadata, index) => ({...metadata, assetId: assets[index].id, url: `/api/assets/${assets[index].id}`}));
      return {id, question: entry.question, assets, fingerprint: entry.fingerprint, status: entry.status, createdAt};
    });
    const batch = {id: randomUUID(), requestId, requestHash, uploaderId: user.id, uploaderName: user.name,
      channel, fileName: String(input.fileName || (channel === 'mcp' ? 'Agent 结构化上传' : '教师网页上传')).slice(0, 300),
      total: prepared.entries.length + prepared.duplicates.length, duplicates: prepared.duplicates.length, createdAt};
    try { this.store.insertUpload({batch, questions}); }
    catch (error) {
      if (String(error.message).includes('UNIQUE')) throw new HttpError(409, '检测到并发重复上传，请刷新批次状态后重试');
      throw error;
    }
    this.store.audit({actor: user, action: 'question.upload', targetId: batch.id,
      detail: {channel, fileName: batch.fileName, accepted: questions.length, duplicates: prepared.duplicates}});
    return {...batchView(this.store.batch(batch.id, user)), duplicateItems: prepared.duplicates, idempotent: false};
  }

  batch(user, id) {
    const row = this.store.batch(id, user);
    if (!row) throw new HttpError(404, '批次不存在');
    if (user.role !== 'reviewer' && row.uploader_id !== user.id) throw new HttpError(403, '不能查看其他上传者的批次');
    if (user.role === 'reviewer' && !row.questions.length) throw new HttpError(403, '该批次不在你的复核学科范围内');
    return batchView(row);
  }
  batches(user, query = {}) {
    const {rows, total} = this.store.listBatches(user, query);
    return {items: rows.map(batchView), total};
  }
  questions(user, query) {
    const {rows, total} = this.store.listQuestions(user, query);
    return {items: rows.map(questionView), total};
  }

  review(user, id, {decision, note = ''}) {
    if (user.role !== 'reviewer') throw new HttpError(403, '只有学科复核员可以审核；上传 Agent 不能直接发布');
    if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, 'decision 只能是 approve 或 reject');
    const row = this.store.question(id);
    if (!row) throw new HttpError(404, '题目不存在');
    if (!canReviewSubject(user, row.subject)) throw new HttpError(403, `${row.subject} 不在你的复核学科范围内`);
    if (!['needs_completion', 'pending_review'].includes(row.status)) throw new HttpError(409, '该题已完成审核，请先创建新版本');
    if (decision === 'approve') {
      const errors = publishIssues(row.question);
      if (errors.length) throw new HttpError(422, '题目尚未达到复核通过条件', {errors});
    }
    if (String(note).length > 2000) throw new HttpError(400, '审核意见不能超过2000字');
    const updated = this.store.review(id, user, decision, String(note).trim());
    this.store.audit({actor: user, action: decision === 'approve' ? 'question.approve' : 'question.reject',
      targetId: id, detail: {subject: row.subject, stage: row.stage, note: String(note).trim().slice(0, 500)}});
    return questionView(updated);
  }

  asset(user, id) {
    const asset = this.store.asset(id);
    if (!asset) throw new HttpError(404, '附件不存在');
    const question = this.store.question(asset.question_id);
    if (!question) throw new HttpError(404, '附件所属题目不存在');
    const shared = question.status === 'approved' && question.question.visibility === 'campus';
    const reviewer = user.role === 'reviewer' && canReviewSubject(user, question.subject);
    if (!reviewer && question.owner_id !== user.id && !shared) throw new HttpError(403, '无权访问该附件');
    return asset;
  }

  /** 细分科目题库目录：按「学科 × 学段」逐个题库给出容量与状态。 */
  banks(user) {
    const {own, shared, all} = this.store.bankCounts(user);
    const bucket = rows => {
      const map = new Map();
      for (const row of rows) {
        const key = `${row.subject}|${row.stage}`;
        const entry = map.get(key) ?? {total: 0, byStatus: {}};
        entry.total += row.count;
        entry.byStatus[row.status] = (entry.byStatus[row.status] ?? 0) + row.count;
        map.set(key, entry);
      }
      return map;
    };
    const ownMap = bucket(own), sharedMap = bucket(shared), allMap = all ? bucket(all) : null;
    const items = [];
    for (const subject of subjects) {
      if (user.role === 'reviewer' && !canReviewSubject(user, subject.code)) continue;
      for (const stageCode of subject.stages) {
        const stage = stages.find(item => item.code === stageCode);
        if (!stage) continue;
        const key = `${subject.code}|${stage.code}`;
        const mine = ownMap.get(key), sharedBank = sharedMap.get(key), whole = allMap?.get(key);
        items.push({
          id: key, subject: subject.code, subjectName: subject.name, stage: stage.code, stageName: stage.name,
          name: `${stage.name}${subject.name}`, materialLabel: subject.materialLabel, extensionFields: subject.extensionFields,
          mine: mine?.total ?? 0, shared: sharedBank?.total ?? 0,
          ...(whole ? {total: whole.total, byStatus: whole.byStatus} : {})
        });
      }
    }
    return {items};
  }

  stats(user) { return this.store.stats(user); }

  auditTrail(user, query = {}) {
    if (user.role !== 'reviewer') throw new HttpError(403, '只有复核员可以查看审计日志');
    const {rows, total} = this.store.auditTrail(query);
    return {items: rows.map(row => ({id: row.id, at: row.at, actorId: row.actor_id, actorName: row.actor_name,
      actorRole: row.actor_role, action: row.action, targetId: row.target_id, detail: JSON.parse(row.detail || '{}')})), total};
  }
}
