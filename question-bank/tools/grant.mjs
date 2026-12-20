#!/usr/bin/env node
// 管理员工具：给主站账号授予题库复核权限（可限定学科）。
// 用法：node tools/grant.mjs <授权文件> <主站staffId> <teacher|reviewer> [学科代码,逗号分隔]
//   例：node tools/grant.mjs /opt/siyue-question-bank/grants.json 3f2a... reviewer math,physics
//   不填学科表示全学科。授权文件即 QB_GRANTS_FILE，修改后重启服务生效。
import {existsSync, readFileSync, writeFileSync} from 'node:fs';

const [file, staffId, role, subjectsRaw] = process.argv.slice(2);
if (!file || !staffId || !role) {
  console.error('用法：node tools/grant.mjs <授权文件> <主站staffId> <teacher|reviewer> [学科代码,逗号分隔]');
  process.exit(1);
}
if (!['teacher', 'reviewer'].includes(role)) {
  console.error('角色只能是 teacher 或 reviewer');
  process.exit(1);
}
if (!/^[0-9a-fA-F-]{8,64}$/.test(staffId)) {
  console.error('staffId 看起来不是主站 Staff.Id（UUID）');
  process.exit(1);
}

const grants = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
if (typeof grants !== 'object' || Array.isArray(grants)) {
  console.error('授权文件必须是 {staffId: {role, subjects}} 对象');
  process.exit(1);
}
const subjects = (subjectsRaw ?? '').split(',').map(item => item.trim()).filter(Boolean);
grants[staffId] = {role, subjects: subjects.length ? [...new Set(subjects)] : '*'};
writeFileSync(file, JSON.stringify(grants, null, 2) + '\n', {mode: 0o600});

console.log(`已授权：${staffId} → ${role}（学科：${grants[staffId].subjects === '*' ? '全部' : grants[staffId].subjects.join('、')}）`);
console.log('重启题库服务后生效。学科代码见 question-bank/config/subjects.json。');
