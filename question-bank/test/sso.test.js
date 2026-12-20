import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture, request, startTestServer, users} from './helpers.js';
import {grantsFromEnv, normalizeSubjects, ssoUser} from '../src/auth.js';

const teacher = users[0].token, reviewerToken = users[2].token, agent = users[3].token;

/** 假的身份源：按令牌返回主站 /api/me 的形状。 */
const fakeSso = profiles => ({
  async verify(token) {
    const profile = profiles[token];
    if (!profile) return null;
    return {id: profile.id, name: profile.name, role: profile.role ?? 'teacher', mustChangePassword: profile.mustChangePassword === true};
  }
});

const upload = (baseUrl, token, items, extra = {}) => request(baseUrl, '/api/uploads', {method: 'POST', token,
  body: {items, rightsConfirmed: true, requestId: randomUUID(), ...extra}});

test('授权表解析：学科范围与角色校验', () => {
  assert.equal(normalizeSubjects('*'), '*');
  assert.deepEqual(normalizeSubjects('math, physics ,math'), ['math', 'physics']);
  const grants = grantsFromEnv({QB_GRANTS_JSON: JSON.stringify({
    'staff-1': {role: 'reviewer', subjects: ['math']},
    'staff-2': {role: 'teacher'}
  })});
  assert.equal(grants.size, 2);
  assert.deepEqual(ssoUser({id: 'staff-1', name: '张老师'}, grants).subjects, ['math']);
  assert.equal(ssoUser({id: 'staff-9', name: '新老师'}, grants).role, 'teacher', '未授权默认只能上传');
  assert.throws(() => grantsFromEnv({QB_GRANTS_JSON: '{"a":{"role":"agent"}}'}), /role 只能是/);
});

test('统一登录：主站账号默认可上传，未授权不能复核', async t => {
  const sso = fakeSso({'session-a': {id: 'staff-a', name: '李老师'}});
  const {baseUrl} = await startTestServer(t, {sso, grants: new Map()});

  const me = await request(baseUrl, '/api/me', {token: 'session-a'});
  assert.equal(me.status, 200);
  assert.equal(me.data.role, 'teacher');
  assert.equal(me.data.source, 'sso');

  const created = await upload(baseUrl, 'session-a', [fixture({stem: '统一登录上传题'})]);
  assert.equal(created.status, 201);
  assert.equal((await request(baseUrl, '/api/stats', {token: 'session-a'})).status, 403);
  assert.equal((await request(baseUrl, '/api/questions?scope=review', {token: 'session-a'})).data.items.length, 0);
  assert.equal((await request(baseUrl, '/api/me', {token: 'unknown-session'})).status, 401);
});

test('统一登录：必须先改初始密码', async t => {
  const sso = fakeSso({'session-p': {id: 'staff-p', name: '待改密', mustChangePassword: true}});
  const {baseUrl} = await startTestServer(t, {sso, grants: new Map()});
  const denied = await request(baseUrl, '/api/me', {token: 'session-p'});
  assert.equal(denied.status, 403);
  assert.match(denied.data.message, /修改初始密码/);
});

test('复核员按学科授权：只看到本学科题目，跨学科审核被拒', async t => {
  const sso = fakeSso({'session-m': {id: 'staff-m', name: '数学复核'}});
  const grants = new Map([['staff-m', {role: 'reviewer', subjects: ['math']}]]);
  const {baseUrl} = await startTestServer(t, {sso, grants});

  const math = await upload(baseUrl, teacher, [fixture({stem: '数学题', subject: 'math'})]);
  const physics = await upload(baseUrl, teacher, [fixture({stem: '物理题', subject: 'physics', stage: 'junior'})]);
  assert.equal(math.status, 201, JSON.stringify(math.data));
  assert.equal(physics.status, 201, JSON.stringify(physics.data));

  const queue = await request(baseUrl, '/api/questions?scope=review', {token: 'session-m'});
  assert.equal(queue.data.items.length, 1, '只应看到授权学科');
  assert.equal(queue.data.items[0].question.subject, 'math');

  const crossSubject = await request(baseUrl, `/api/reviews/${physics.data.questions[0].id}`,
    {method: 'POST', token: 'session-m', body: {decision: 'approve', note: '越权'}});
  assert.equal(crossSubject.status, 403);
  assert.match(crossSubject.data.message, /不在你的复核学科范围内/);

  const own = await request(baseUrl, `/api/reviews/${math.data.questions[0].id}`,
    {method: 'POST', token: 'session-m', body: {decision: 'approve', note: '本学科通过'}});
  assert.equal(own.status, 200);

  const banks = await request(baseUrl, '/api/banks', {token: 'session-m'});
  assert.ok(banks.data.items.every(bank => bank.subject === 'math'), '题库目录只列授权学科');
  const stats = await request(baseUrl, '/api/stats', {token: 'session-m'});
  assert.equal(stats.data.approved, 1);
});

test('复核员按学科授权：附件与批次同样受学科限制', async t => {
  const sso = fakeSso({'session-m': {id: 'staff-m', name: '数学复核'}});
  const grants = new Map([['staff-m', {role: 'reviewer', subjects: ['math']}]]);
  const {baseUrl} = await startTestServer(t, {sso, grants});
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const physics = await upload(baseUrl, teacher, [fixture({stem: '物理图题', subject: 'physics',
    assets: [{id: 'figure-1', kind: 'image', mediaType: 'image/png', dataBase64: png, altText: '图'}]})]);
  assert.equal(physics.status, 201, JSON.stringify(physics.data));

  const batch = await request(baseUrl, '/api/batches/' + physics.data.id, {token: 'session-m'});
  assert.equal(batch.status, 403, '不含授权学科的批次不可见');
  const list = await request(baseUrl, '/api/batches', {token: 'session-m'});
  assert.equal(list.data.items.length, 0);

  const mine = await request(baseUrl, '/api/questions?scope=mine', {token: teacher});
  const assetId = mine.data.items[0].question.assets[0].assetId;
  assert.equal((await request(baseUrl, '/api/assets/' + assetId, {token: 'session-m'})).status, 403);
});

test('MCP 只接受静态 Agent 令牌，主站会话不能调用', async t => {
  const sso = fakeSso({'session-a': {id: 'staff-a', name: '李老师'}});
  const {baseUrl} = await startTestServer(t, {sso, grants: new Map()});
  const mcpHeaders = {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream'};
  const body = {jsonrpc: '2.0', id: 1, method: 'tools/list'};
  assert.equal((await request(baseUrl, '/mcp', {method: 'POST', token: 'session-a', headers: mcpHeaders, body})).status, 403);
  assert.equal((await request(baseUrl, '/mcp', {method: 'POST', token: agent, headers: mcpHeaders, body})).status, 200);
});

test('审计日志记录上传与复核，仅复核员可读', async t => {
  const {baseUrl} = await startTestServer(t);
  const created = await upload(baseUrl, teacher, [fixture({stem: '审计测试题'})]);
  const questionId = created.data.questions[0].id;
  await request(baseUrl, `/api/reviews/${questionId}`, {method: 'POST', token: reviewerToken, body: {decision: 'approve', note: '通过'}});

  assert.equal((await request(baseUrl, '/api/audit', {token: teacher})).status, 403);
  const audit = await request(baseUrl, '/api/audit', {token: reviewerToken});
  assert.equal(audit.status, 200);
  const actions = audit.data.items.map(row => row.action);
  assert.ok(actions.includes('question.upload'));
  assert.ok(actions.includes('question.approve'));
  const approve = audit.data.items.find(row => row.action === 'question.approve');
  assert.equal(approve.targetId, questionId);
  assert.equal(approve.actorRole, 'reviewer');
});
