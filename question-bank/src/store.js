import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';

const now = () => new Date().toISOString();

/** 复核员学科范围 → SQL 片段。'*' 或未设置表示全学科。 */
function subjectFilter(user, column = 'subject') {
  if (!user?.subjects || user.subjects === '*') return {clause: '', args: []};
  return {clause: ` AND ${column} IN (${user.subjects.map(() => '?').join(',')})`, args: [...user.subjects]};
}

export class QuestionStore {
  constructor(dataDir) {
    mkdirSync(dataDir, {recursive: true});
    this.db = new DatabaseSync(resolve(dataDir, 'question-bank.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS batches (
        id TEXT PRIMARY KEY, request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
        uploader_id TEXT NOT NULL, uploader_name TEXT NOT NULL, channel TEXT NOT NULL,
        file_name TEXT NOT NULL, status TEXT NOT NULL, total INTEGER NOT NULL,
        accepted INTEGER NOT NULL, duplicates INTEGER NOT NULL, created_at TEXT NOT NULL,
        UNIQUE(uploader_id, request_id)
      );
      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches(id), owner_id TEXT NOT NULL,
        subject TEXT NOT NULL, stage TEXT NOT NULL, grade TEXT NOT NULL, stem TEXT NOT NULL,
        fingerprint TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        reviewed_by TEXT, review_note TEXT, reviewed_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS question_fingerprint_active ON questions(fingerprint) WHERE status != 'rejected';
      CREATE INDEX IF NOT EXISTS question_owner ON questions(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS question_review ON questions(status, subject, stage);
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY, question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, media_type TEXT NOT NULL, alt_text TEXT NOT NULL,
        sha256 TEXT NOT NULL, data BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL, actor_role TEXT NOT NULL, action TEXT NOT NULL,
        target_id TEXT, detail TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at DESC);
    `);
  }

  close() { this.db.close(); }
  batchByRequest(ownerId, requestId) {
    return this.db.prepare('SELECT * FROM batches WHERE uploader_id=? AND request_id=?').get(ownerId, requestId);
  }
  duplicate(fingerprint) {
    return this.db.prepare("SELECT id,status,owner_id FROM questions WHERE fingerprint=? AND status!='rejected'").get(fingerprint);
  }
  insertUpload({batch, questions}) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`INSERT INTO batches
        (id,request_id,request_hash,uploader_id,uploader_name,channel,file_name,status,total,accepted,duplicates,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(batch.id, batch.requestId, batch.requestHash, batch.uploaderId, batch.uploaderName,
        batch.channel, batch.fileName, 'completed', batch.total, questions.length, batch.duplicates, batch.createdAt);
      const insertQuestion = this.db.prepare(`INSERT INTO questions
        (id,batch_id,owner_id,subject,stage,grade,stem,fingerprint,status,payload_json,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
      const insertAsset = this.db.prepare(`INSERT INTO assets
        (id,question_id,kind,media_type,alt_text,sha256,data) VALUES (?,?,?,?,?,?,?)`);
      for (const item of questions) {
        const q = item.question;
        insertQuestion.run(item.id, batch.id, batch.uploaderId, q.subject, q.stage, q.grade, q.stem,
          item.fingerprint, item.status, JSON.stringify(q), item.createdAt, item.createdAt);
        for (const asset of item.assets) {
          insertAsset.run(asset.id, item.id, asset.kind, asset.mediaType, asset.altText ?? '', asset.sha256, asset.data);
        }
      }
      this.db.exec('COMMIT');
      return batch.id;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  batch(id, user = null) {
    const batch = this.db.prepare('SELECT * FROM batches WHERE id=?').get(id);
    if (!batch) return null;
    const scope = user?.role === 'reviewer' ? subjectFilter(user) : {clause: '', args: []};
    const questions = this.db.prepare(`SELECT id,subject,stage,grade,stem,status,review_note FROM questions
      WHERE batch_id=?${scope.clause} ORDER BY created_at,id`).all(id, ...scope.args);
    return {...batch, questions};
  }
  listBatches(user, {limit = 30, offset = 0} = {}) {
    const reviewer = user.role === 'reviewer';
    const scope = reviewer ? subjectFilter(user, 'q.subject') : {clause: '', args: []};
    // 复核员只看得到含本人授权学科题目的批次；教师只看自己的批次。
    const where = reviewer
      ? `WHERE EXISTS (SELECT 1 FROM questions q WHERE q.batch_id=batches.id${scope.clause})`
      : 'WHERE uploader_id=?';
    const args = reviewer ? [...scope.args] : [user.id];
    const total = this.db.prepare(`SELECT COUNT(*) count FROM batches ${where}`).get(...args).count;
    const rows = this.db.prepare(`SELECT * FROM batches ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return {rows, total};
  }
  question(id) {
    const row = this.db.prepare('SELECT * FROM questions WHERE id=?').get(id);
    if (!row) return null;
    return {...row, question: JSON.parse(row.payload_json)};
  }
  listQuestions(user, {scope = 'mine', subject, stage, status, limit = 50, offset = 0} = {}) {
    const where = [], args = [];
    if (scope === 'mine') { where.push('owner_id=?'); args.push(user.id); }
    else if (scope === 'review' && user.role === 'reviewer') {
      where.push("status IN ('needs_completion','pending_review')");
      const scope_ = subjectFilter(user);
      if (scope_.clause) { where.push(`subject IN (${user.subjects.map(() => '?').join(',')})`); args.push(...scope_.args); }
    }
    else if (scope === 'shared') { where.push("status='approved' AND json_extract(payload_json,'$.visibility')='campus'"); }
    else return {rows: [], total: 0};
    if (subject) { where.push('subject=?'); args.push(subject); }
    if (stage) { where.push('stage=?'); args.push(stage); }
    if (status) { where.push('status=?'); args.push(status); }
    const clause = where.join(' AND ');
    const total = this.db.prepare(`SELECT COUNT(*) count FROM questions WHERE ${clause}`).get(...args).count;
    const rows = this.db.prepare(`SELECT * FROM questions WHERE ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return {rows: rows.map(row => ({...row, question: JSON.parse(row.payload_json)})), total};
  }
  review(id, reviewer, decision, note) {
    const timestamp = now();
    this.db.prepare(`UPDATE questions SET status=?,reviewed_by=?,review_note=?,reviewed_at=?,updated_at=? WHERE id=?`)
      .run(decision === 'approve' ? 'approved' : 'rejected', reviewer.id, note ?? '', timestamp, timestamp, id);
    return this.question(id);
  }
  asset(id) { return this.db.prepare('SELECT * FROM assets WHERE id=?').get(id); }
  /** 按「学科×学段」统计题库容量：本人上传、已共享、复核员可见全库（按授权学科）。 */
  bankCounts(user) {
    const group = 'SELECT subject,stage,status,COUNT(*) count FROM questions';
    const own = this.db.prepare(`${group} WHERE owner_id=? GROUP BY subject,stage,status`).all(user.id);
    const shared = this.db.prepare(`${group} WHERE status='approved' AND json_extract(payload_json,'$.visibility')='campus' GROUP BY subject,stage,status`).all();
    let all = null;
    if (user.role === 'reviewer') {
      const scope = subjectFilter(user);
      all = this.db.prepare(`${group} WHERE 1=1${scope.clause} GROUP BY subject,stage,status`).all(...scope.args);
    }
    return {own, shared, all};
  }
  stats(user) {
    const scope = subjectFilter(user);
    return Object.fromEntries(this.db.prepare(`SELECT status,COUNT(*) count FROM questions WHERE 1=1${scope.clause} GROUP BY status`)
      .all(...scope.args).map(row => [row.status, row.count]));
  }
  audit({actor, action, targetId = null, detail = {}}) {
    this.db.prepare(`INSERT INTO audit_log (at,actor_id,actor_name,actor_role,action,target_id,detail)
      VALUES (?,?,?,?,?,?,?)`).run(now(), actor.id, actor.name ?? '', actor.role ?? '', action, targetId,
      JSON.stringify(detail ?? {}).slice(0, 4000));
  }
  auditTrail({limit = 50, offset = 0} = {}) {
    const total = this.db.prepare('SELECT COUNT(*) count FROM audit_log').get().count;
    const rows = this.db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset);
    return {rows, total};
  }
}
