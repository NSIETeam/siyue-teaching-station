import {timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';

const PLACEHOLDER = /replace-with|your-token|changeme|示例令牌|占位/i;
const ROLES = ['teacher', 'reviewer', 'agent'];

function sameToken(left, right) {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 学科范围：'*' 表示全部学科；数组表示限定学科。 */
export function normalizeSubjects(value) {
  if (value === undefined || value === null || value === '*') return '*';
  const list = (Array.isArray(value) ? value : String(value).split(','))
    .map(item => String(item).trim()).filter(Boolean);
  return list.length ? [...new Set(list)] : '*';
}

export function usersFromEnv(env = process.env) {
  const users = [];
  for (const [role, prefix] of [['teacher', 'QB_TEACHER'], ['reviewer', 'QB_REVIEWER'], ['agent', 'QB_AGENT']]) {
    const token = env[`${prefix}_TOKEN`];
    if (token) users.push({token, role, id: env[`${prefix}_ID`] || `${role}-1`, name: env[`${prefix}_NAME`] || role,
      ...(env[`${prefix}_SUBJECTS`] ? {subjects: normalizeSubjects(env[`${prefix}_SUBJECTS`])} : {})});
  }
  for (const key of ['QB_TOKENS_JSON', 'QB_TOKENS_FILE']) {
    if (!env[key]) continue;
    const extra = key === 'QB_TOKENS_FILE' ? JSON.parse(readFileSync(env[key], 'utf8')) : JSON.parse(env[key]);
    if (!Array.isArray(extra)) throw new Error(`${key} 必须是数组`);
    for (const user of extra) users.push(user);
  }
  for (const user of users) {
    if (!user.token || typeof user.token !== 'string' || user.token.length < 16 || !user.id || !ROLES.includes(user.role)) {
      throw new Error('令牌至少16个字符，且必须配置 id、role=teacher/reviewer/agent');
    }
    if (PLACEHOLDER.test(user.token)) {
      throw new Error(`身份 ${user.id} 仍在使用 .env.example 的占位令牌；请改为管理员生成的随机令牌后重启服务。`);
    }
    if (user.subjects !== undefined) user.subjects = normalizeSubjects(user.subjects);
  }
  const ids = new Set();
  for (const user of users) {
    if (ids.has(user.id)) throw new Error(`身份 id 重复：${user.id}`);
    ids.add(user.id);
  }
  return users;
}

/**
 * 统一登录授权表：主站 staffId → {role, subjects}。
 * 未列出的主站账号一律是普通教师（只能上传），不会自动获得复核权限。
 */
export function grantsFromEnv(env = process.env) {
  const raw = env.QB_GRANTS_FILE ? JSON.parse(readFileSync(env.QB_GRANTS_FILE, 'utf8'))
    : (env.QB_GRANTS_JSON ? JSON.parse(env.QB_GRANTS_JSON) : null);
  if (!raw) return new Map();
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('QB_GRANTS_FILE 必须是 {staffId: {role, subjects}} 对象');
  const grants = new Map();
  for (const [staffId, value] of Object.entries(raw)) {
    const role = value?.role ?? 'reviewer';
    if (!['teacher', 'reviewer'].includes(role)) throw new Error(`授权表 ${staffId} 的 role 只能是 teacher 或 reviewer`);
    grants.set(String(staffId), {role, subjects: normalizeSubjects(value?.subjects)});
  }
  return grants;
}

export function bearerToken(req) {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
  return match ? match[1].trim() : '';
}

export function bearerUser(req, users) {
  const token = bearerToken(req);
  if (!token) return null;
  return users.find(user => sameToken(token, user.token)) ?? null;
}

/** 主站会话身份 → 题库身份。授权表决定角色与可复核学科。 */
export function ssoUser(profile, grants) {
  const grant = grants.get(profile.id);
  const role = grant?.role ?? 'teacher';
  return {
    id: `staff:${profile.id}`,
    name: profile.name || profile.id,
    role,
    subjects: role === 'reviewer' ? (grant?.subjects ?? '*') : undefined,
    source: 'sso',
    mustChangePassword: profile.mustChangePassword === true
  };
}

export function canReviewSubject(user, subject) {
  if (user.role !== 'reviewer') return false;
  if (!user.subjects || user.subjects === '*') return true;
  return user.subjects.includes(subject);
}

export function publicUser(user) {
  return {id: user.id, name: user.name, role: user.role,
    ...(user.role === 'reviewer' ? {subjects: user.subjects ?? '*'} : {}),
    ...(user.source ? {source: user.source} : {})};
}
