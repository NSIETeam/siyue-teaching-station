#!/usr/bin/env node
// 管理员工具：为老师、复核员或 Agent 追加一个独立身份，并输出随机令牌。
// 用法：node tools/add-user.mjs <身份文件> <角色> <id> [姓名]
//   角色：teacher | reviewer | agent
//   例：node tools/add-user.mjs /opt/siyue-question-bank/tokens.json teacher teacher-zhang 张老师
// 追加后需要重启题库服务才会生效。令牌只在本次终端输出，请当场发给本人。
import {randomBytes} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';

const [file, role, id, name] = process.argv.slice(2);
if (!file || !role || !id) {
  console.error('用法：node tools/add-user.mjs <身份文件> <teacher|reviewer|agent> <id> [姓名]');
  process.exit(1);
}
if (!['teacher', 'reviewer', 'agent'].includes(role)) {
  console.error('角色只能是 teacher、reviewer 或 agent');
  process.exit(1);
}
if (!/^[A-Za-z0-9._-]{2,60}$/.test(id)) {
  console.error('id 只能包含字母、数字、点、下划线和连字符');
  process.exit(1);
}

const users = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
if (!Array.isArray(users)) {
  console.error('身份文件必须是 JSON 数组');
  process.exit(1);
}
if (users.some(user => user.id === id)) {
  console.error(`身份 ${id} 已存在；如需重置令牌，请先从文件中删除该条目`);
  process.exit(1);
}

const token = randomBytes(32).toString('base64url');
users.push({token, id, name: name || id, role});
writeFileSync(file, JSON.stringify(users, null, 2) + '\n', {mode: 0o600});

console.log(`已追加身份：${id}（${role}）`);
console.log(`令牌：${token}`);
console.log('请把令牌单独发给本人，并提醒不要转发或提交到仓库。重启题库服务后生效。');
