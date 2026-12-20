import {timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';

const PLACEHOLDER = /replace-with|your-token|changeme|示例令牌|占位/i;

function sameToken(left, right) {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function usersFromEnv(env = process.env) {
  const users = [];
  for (const [role, prefix] of [['teacher', 'QB_TEACHER'], ['reviewer', 'QB_REVIEWER'], ['agent', 'QB_AGENT']]) {
    const token = env[`${prefix}_TOKEN`];
    if (token) users.push({token, role, id: env[`${prefix}_ID`] || `${role}-1`, name: env[`${prefix}_NAME`] || role});
  }
  if (env.QB_TOKENS_JSON) {
    const extra = JSON.parse(env.QB_TOKENS_JSON);
    if (!Array.isArray(extra)) throw new Error('QB_TOKENS_JSON 必须是数组');
    for (const user of extra) users.push(user);
  }
  if (env.QB_TOKENS_FILE) {
    const extra = JSON.parse(readFileSync(env.QB_TOKENS_FILE, 'utf8'));
    if (!Array.isArray(extra)) throw new Error('QB_TOKENS_FILE 指向的文件必须是 JSON 数组');
    for (const user of extra) users.push(user);
  }
  for (const user of users) {
    if (!user.token || typeof user.token !== 'string' || user.token.length < 16 || !user.id || !['teacher', 'reviewer', 'agent'].includes(user.role)) {
      throw new Error('令牌至少16个字符，且必须配置 id、role=teacher/reviewer/agent');
    }
    if (PLACEHOLDER.test(user.token)) {
      throw new Error(`身份 ${user.id} 仍在使用 .env.example 的占位令牌；请改为管理员生成的随机令牌后重启服务。`);
    }
  }
  const ids = new Set();
  for (const user of users) {
    if (ids.has(user.id)) throw new Error(`身份 id 重复：${user.id}`);
    ids.add(user.id);
  }
  return users;
}

export function bearerUser(req, users) {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
  if (!match) return null;
  return users.find(user => sameToken(match[1], user.token)) ?? null;
}

export function publicUser(user) {
  return {id: user.id, name: user.name, role: user.role};
}
