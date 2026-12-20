import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture, request, startTestServer, users} from './helpers.js';

const teacher = users[0].token, teacher2 = users[1].token, reviewer = users[2].token;

async function upload(baseUrl, token, items, extra = {}) {
  return request(baseUrl, '/api/uploads', {method: 'POST', token,
    body: {items, rightsConfirmed: true, requestId: randomUUID(), ...extra}});
}

test('科目题库目录按「学段+学科」逐个给出，且只统计本人与共享题', async t => {
  const {baseUrl} = await startTestServer(t);
  const before = await request(baseUrl, '/api/banks', {token: teacher});
  assert.equal(before.status, 200);
  assert.ok(before.data.items.length > 20, '应覆盖全学科×学段组合');
  const juniorMath = before.data.items.find(bank => bank.subject === 'math' && bank.stage === 'junior');
  assert.ok(juniorMath, '应存在初中数学题库');
  assert.equal(juniorMath.name, '初中数学');
  assert.equal(juniorMath.mine, 0);
  assert.equal(juniorMath.shared, 0);
  assert.equal(juniorMath.total, undefined, '教师不应看到全库统计');

  const created = await upload(baseUrl, teacher, [fixture()]);
  assert.equal(created.status, 201);
  const after = await request(baseUrl, '/api/banks', {token: teacher});
  const mine = after.data.items.find(bank => bank.id === 'math|junior');
  assert.equal(mine.mine, 1);
  assert.equal(mine.shared, 0, '未复核通过前不算共享');

  const other = await request(baseUrl, '/api/banks', {token: teacher2});
  assert.equal(other.data.items.find(bank => bank.id === 'math|junior').mine, 0, '教师之间互相不可见');
});

test('复核员能看到每个题库的全库容量与状态分布', async t => {
  const {baseUrl} = await startTestServer(t);
  const created = await upload(baseUrl, teacher, [fixture()]);
  const questionId = created.data.questions[0].id;
  const approved = await request(baseUrl, `/api/reviews/${questionId}`, {method: 'POST', token: reviewer,
    body: {decision: 'approve', note: '复核通过'}});
  assert.equal(approved.status, 200);

  const banks = await request(baseUrl, '/api/banks', {token: reviewer});
  const bank = banks.data.items.find(item => item.id === 'math|junior');
  assert.equal(bank.total, 1);
  assert.equal(bank.byStatus.approved, 1);

  const teacherView = await request(baseUrl, '/api/banks', {token: teacher});
  const shared = teacherView.data.items.find(item => item.id === 'math|junior');
  assert.equal(shared.shared, 1, '复核通过且可见范围为教研室时计入共享');
});

test('未登录不能读取题库目录', async t => {
  const {baseUrl} = await startTestServer(t);
  assert.equal((await request(baseUrl, '/api/banks')).status, 401);
});

test('挂在子路径时接口与页面都可访问，根路径返回 404', async t => {
  const {baseUrl} = await startTestServer(t, {basePath: '/miniapp/question-bank'});
  const page = await fetch(baseUrl + '/miniapp/question-bank/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /科目题库/);

  const banks = await request(baseUrl, '/miniapp/question-bank/api/banks', {token: teacher});
  assert.equal(banks.status, 200);
  assert.equal((await request(baseUrl, '/api/banks', {token: teacher})).status, 404, '不带前缀必须拒绝');
  assert.equal((await request(baseUrl, '/miniapp/question-bank-other/api/banks', {token: teacher})).status, 404,
    '前缀必须按路径边界匹配');

  const redirect = await fetch(baseUrl + '/miniapp/question-bank', {redirect: 'manual'});
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/miniapp/question-bank/');
});
