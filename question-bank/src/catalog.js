import {readFileSync} from 'node:fs';

const root = new URL('../', import.meta.url);
export const subjects = JSON.parse(readFileSync(new URL('config/subjects.json', root), 'utf8'));
export const questionSchema = JSON.parse(readFileSync(new URL('schema/question.schema.json', root), 'utf8'));

export const stages = [
  {code: 'primary', name: '小学'},
  {code: 'junior', name: '初中'},
  {code: 'senior', name: '高中'}
];
export const questionTypes = ['单选题', '多选题', '判断题', '填空题', '计算题', '解答题', '综合题', '实验题', '阅读题', '写作题', '听力题', '开放任务'];
export const sourceKinds = [
  {code: 'teacher_provided', name: '教师提供原题'},
  {code: 'original', name: '教师原创/明确改编'},
  {code: 'licensed', name: '已获授权资料'},
  {code: 'school_internal', name: '教研室内资料'}
];

const aliases = new Map([
  ['政治', 'politics'], ['道德与法治', 'politics'], ['思想政治', 'politics'],
  ['生物', 'biology'], ['信息科技', 'information_technology'], ['信息技术', 'information_technology'],
  ['综合实践', 'labor'], ['劳动', 'labor'], ['美术', 'art'], ['艺术', 'art'],
  ['体育', 'pe_health'], ['体育与健康', 'pe_health'], ['校本课程', 'other'], ['融合课程', 'other']
]);
for (const subject of subjects) {
  aliases.set(subject.code, subject.code);
  aliases.set(subject.name, subject.code);
}
for (const stage of stages) {
  aliases.set(stage.code, stage.code);
  aliases.set(stage.name, stage.code);
}

export function subjectOf(value) {
  const code = aliases.get(String(value ?? '').trim());
  return subjects.find(item => item.code === code);
}
export function stageOf(value) {
  const code = aliases.get(String(value ?? '').trim());
  return stages.find(item => item.code === code);
}
export function catalog() {
  return {
    schemaVersion: '1.0',
    subjects,
    stages,
    questionTypes,
    sourceKinds,
    difficulty: {
      levels: ['A', 'S', 'S+'],
      rule: '知识难度与题型/任务难度独立判断，不互相推导；A=常规，S=进阶，S+=挑战。'
    },
    workflow: ['needs_completion', 'pending_review', 'approved', 'rejected'],
    uploadLimits: {itemsPerBatch: 200, assetsPerQuestion: 8, bytesPerAsset: 5 * 1024 * 1024, bytesPerQuestionAssets: 20 * 1024 * 1024}
  };
}
