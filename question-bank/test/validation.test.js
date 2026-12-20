import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../src/catalog.js';
import {csvToQuestions, parseCsv} from '../src/csv.js';
import {normalizeQuestion, publishIssues} from '../src/validation.js';
import {fixture} from './helpers.js';

test('目录覆盖全学科并使用知识/题型双轨', () => {
  const data = catalog();
  assert.ok(data.subjects.length >= 17);
  assert.ok(data.subjects.some(item => item.code === 'math'));
  assert.ok(data.subjects.some(item => item.code === 'english'));
  assert.ok(data.subjects.some(item => item.code === 'information_technology'));
  assert.deepEqual(data.difficulty.levels, ['A', 'S', 'S+']);
});

test('有效数学题规范化中文名称并保留知识点与来源', () => {
  const result = normalizeQuestion(fixture({subject: '数学', stage: '初中'}));
  assert.deepEqual(result.errors, []);
  assert.equal(result.question.subject, 'math');
  assert.equal(result.question.stage, 'junior');
  assert.deepEqual(publishIssues(result.question), []);
});

test('学段适配和双轨难度必须明确，不能默认猜测', () => {
  const result = normalizeQuestion(fixture({subject: 'physics', stage: 'primary', difficulty: {knowledge: 'A'}}));
  assert.ok(result.errors.some(error => error.path === 'stage'));
  assert.ok(result.errors.some(error => error.path === 'difficulty.task'));
});

test('缺答案与知识点可暂存，但复核门禁会拒绝', () => {
  const result = normalizeQuestion(fixture({answer: '', answerOrigin: 'unanswered', knowledgePoints: [], difficulty: {knowledge: 'A', task: 'A'}}));
  assert.deepEqual(result.errors, []);
  assert.ok(publishIssues(result.question).some(error => error.path === 'answer'));
  assert.ok(publishIssues(result.question).some(error => error.path === 'knowledgePoints'));
  assert.ok(publishIssues(result.question).some(error => error.path === 'difficulty.rationale'));
});

test('AI 辅助或未声明来源的答案不能作为已复核教师答案', () => {
  const ai = normalizeQuestion(fixture({answerOrigin: 'ai_assisted'}));
  assert.deepEqual(ai.errors, []);
  assert.ok(publishIssues(ai.question).some(error => error.path === 'answerOrigin'));
  const unknown = normalizeQuestion(fixture({answerOrigin: undefined}));
  assert.equal(unknown.question.answerOrigin, 'unanswered');
  assert.ok(publishIssues(unknown.question).some(error => error.path === 'answerOrigin'));
});

test('CSV 正确处理引号、换行、中文表头、共用材料和选项', () => {
  const rows = parseCsv('题干,答案,选项\r\n"阅读""材料""后回答",A,"A. 甲\nB. 乙"');
  assert.equal(rows[1][0], '阅读"材料"后回答');
  const parsed = csvToQuestions('题干,学科,学段,年级,题型,选项,答案,知识点,知识难度,题型难度,难度依据,来源名称,授权说明,共用材料组,共用材料\n"阅读后回答",英语,初中,八年级,阅读题,"A. 甲|B. 乙",A,细节定位,A,S,两步定位,测试原创,原创,reading-1,完整语篇');
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.items[0].subject, '英语');
  assert.equal(parsed.items[0].options.length, 2);
  assert.equal(parsed.items[0].material.groupId, 'reading-1');
  assert.equal(normalizeQuestion(parsed.items[0]).question.subject, 'english');
});

test('非法 Base64 和材料引用不存在的附件会被拒绝', () => {
  const result = normalizeQuestion(fixture({assets: [{id: 'a1', kind: 'image', mediaType: 'image/png', dataBase64: '***'}], material: {groupId: 'g1', text: '', assetIds: ['missing']}}));
  assert.ok(result.errors.some(error => error.path.endsWith('dataBase64')));
  assert.ok(result.errors.some(error => error.path === 'material.assetIds'));
});

test('学科扩展保持开放但给出非推荐字段提醒', () => {
  const result = normalizeQuestion(fixture({subject: 'english', subjectExtensions: {listeningScript: 'test', customUnknown: 1}}));
  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some(error => error.path === 'subjectExtensions.customUnknown'));
});
