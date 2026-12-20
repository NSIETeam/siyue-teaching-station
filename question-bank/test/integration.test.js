import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture, request, startTestServer, users} from './helpers.js';

const teacher = users[0].token, otherTeacher = users[1].token, reviewer = users[2].token, agent = users[3].token;

test('教师上传、幂等、整批校验、隔离、附件与审核全链路', async t => {
  const {baseUrl} = await startTestServer(t);
  assert.equal((await request(baseUrl, '/api/health')).data.status, 'ok');
  assert.equal((await request(baseUrl, '/api/batches', {token: teacher})).status, 200);
  assert.equal((await request(baseUrl, '/api/batches', {token: 'invalid'})).status, 401);

  const requestId = randomUUID();
  const payload = {items: [fixture()], rightsConfirmed: true, requestId, fileName: '测试批次'};
  const checked = await request(baseUrl, '/api/uploads/validate', {method: 'POST', token: teacher, body: payload});
  assert.equal(checked.status, 200); assert.equal(checked.data.valid, true); assert.equal(checked.data.items[0].status, 'pending_review');
  const uploaded = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: payload});
  assert.equal(uploaded.status, 201); assert.equal(uploaded.data.accepted, 1); assert.equal(uploaded.data.questions[0].status, 'pending_review');
  const questionId = uploaded.data.questions[0].id, batchId = uploaded.data.id;

  const retry = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: payload});
  assert.equal(retry.data.idempotent, true); assert.equal(retry.data.id, batchId);
  const changed = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: {...payload, items: [fixture({stem: '不同内容'})]}});
  assert.equal(changed.status, 409);
  const duplicate = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: {...payload, requestId: randomUUID()}});
  assert.equal(duplicate.data.accepted, 0); assert.equal(duplicate.data.duplicates, 1);
  assert.deepEqual(duplicate.data.questions, [], '全重复批次不返回题目');
  assert.equal(duplicate.data.duplicateItems.length, 1);

  const badBatch = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher,
    body: {items: [fixture({stem: '另一道有效题'}), fixture({stem: ''})], rightsConfirmed: true, requestId: randomUUID()}});
  assert.equal(badBatch.status, 422);
  const mine = await request(baseUrl, '/api/questions?scope=mine', {token: teacher});
  assert.equal(mine.data.items.length, 1, '有错误时整批不能写入半截数据');
  assert.equal((await request(baseUrl, '/api/batches/' + batchId, {token: otherTeacher})).status, 403);
  assert.equal((await request(baseUrl, '/api/reviews/' + questionId, {method: 'POST', token: agent, body: {decision: 'approve'}})).status, 403);

  const approved = await request(baseUrl, '/api/reviews/' + questionId, {method: 'POST', token: reviewer, body: {decision: 'approve', note: '测试复核'}});
  assert.equal(approved.status, 200); assert.equal(approved.data.status, 'approved');
  const shared = await request(baseUrl, '/api/questions?scope=shared', {token: otherTeacher});
  assert.equal(shared.data.items.length, 1);
});

test('待补全题目不能审核通过，退回原因对上传者可见', async t => {
  const {baseUrl} = await startTestServer(t);
  const incomplete = fixture({stem: '待补全题', answer: '', answerOrigin: 'unanswered', knowledgePoints: []});
  const uploaded = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher,
    body: {items: [incomplete], rightsConfirmed: true, requestId: randomUUID()}});
  const id = uploaded.data.questions[0].id;
  assert.equal(uploaded.data.questions[0].status, 'needs_completion');
  const denied = await request(baseUrl, '/api/reviews/' + id, {method: 'POST', token: reviewer, body: {decision: 'approve'}});
  assert.equal(denied.status, 422);
  const rejected = await request(baseUrl, '/api/reviews/' + id, {method: 'POST', token: reviewer, body: {decision: 'reject', note: '请补答案和知识点'}});
  assert.equal(rejected.data.status, 'rejected');
  const batch = await request(baseUrl, '/api/batches/' + uploaded.data.id, {token: teacher});
  assert.equal(batch.data.questions[0].reviewNote, '请补答案和知识点');
});

test('附件入库后按所有权与共享审核状态授权读取', async t => {
  const {baseUrl} = await startTestServer(t);
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const item = fixture({stem: '带图题', assets: [{id: 'figure-1', kind: 'image', mediaType: 'image/png', dataBase64: png, altText: '示意图'}],
    material: {groupId: 'figure-group', text: '见图', assetIds: ['figure-1']}});
  const uploaded = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: {items: [item], rightsConfirmed: true, requestId: randomUUID()}});
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const questionId = uploaded.data.questions[0].id;
  const mine = await request(baseUrl, '/api/questions?scope=mine', {token: teacher});
  const assetId = mine.data.items[0].question.assets[0].assetId;
  const ownerRead = await request(baseUrl, '/api/assets/' + assetId, {token: teacher});
  assert.equal(ownerRead.status, 200); assert.equal(ownerRead.data.toString('hex'), '89504e470d0a1a0a');
  assert.equal((await request(baseUrl, '/api/assets/' + assetId, {token: otherTeacher})).status, 403);
  await request(baseUrl, '/api/reviews/' + questionId, {method: 'POST', token: reviewer, body: {decision: 'approve'}});
  assert.equal((await request(baseUrl, '/api/assets/' + assetId, {token: otherTeacher})).status, 200);
});

test('CSV 上传使用同一预检和入库接口', async t => {
  const {baseUrl} = await startTestServer(t);
  const content = '题干,学科,学段,年级,题型,答案,答案来源,知识点,知识难度,题型难度,难度依据,来源类型,来源名称,授权说明\n"计算2+3。",数学,小学,一年级,计算题,5,teacher,加法,A,A,直接计算,original,测试原创,原创';
  const result = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher,
    body: {format: 'csv', content, rightsConfirmed: true, requestId: randomUUID(), fileName: '小学数学.csv'}});
  assert.equal(result.status, 201, JSON.stringify(result.data)); assert.equal(result.data.accepted, 1);
});

test('越权矩阵：教师不能审核，复核员不能上传，非复核员看不到待复核队列', async t => {
  const {baseUrl} = await startTestServer(t);
  const uploaded = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher,
    body: {items: [fixture({stem: '越权测试题'})], rightsConfirmed: true, requestId: randomUUID()}});
  const questionId = uploaded.data.questions[0].id;
  assert.equal((await request(baseUrl, '/api/reviews/' + questionId, {method: 'POST', token: teacher, body: {decision: 'approve'}})).status, 403);
  assert.equal((await request(baseUrl, '/api/uploads', {method: 'POST', token: reviewer,
    body: {items: [fixture({stem: '复核员上传'})], rightsConfirmed: true, requestId: randomUUID()}})).status, 403);
  assert.deepEqual((await request(baseUrl, '/api/questions?scope=review', {token: teacher})).data.items, []);
  assert.equal((await request(baseUrl, '/api/questions?scope=review', {token: reviewer})).data.items.length, 1);
  assert.equal((await request(baseUrl, '/api/stats', {token: teacher})).status, 403);
  assert.equal((await request(baseUrl, '/api/stats', {token: reviewer})).status, 200);
});

test('重复题不泄露其他教师的题目 ID，幂等哈希与键顺序无关', async t => {
  const {baseUrl} = await startTestServer(t);
  const mine = fixture({stem: '跨教师重复题'});
  await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: {items: [mine], rightsConfirmed: true, requestId: randomUUID()}});
  const other = await request(baseUrl, '/api/uploads', {method: 'POST', token: otherTeacher,
    body: {items: [mine], rightsConfirmed: true, requestId: randomUUID()}});
  assert.equal(other.data.accepted, 0);
  assert.equal(other.data.duplicateItems[0].existingQuestionId, undefined, '不应暴露他人题目 ID');
  const again = await request(baseUrl, '/api/uploads', {method: 'POST', token: otherTeacher,
    body: {items: [mine], rightsConfirmed: true, requestId: randomUUID()}});
  assert.equal(again.data.duplicateItems[0].reason, '题库已有相同题目');

  const requestId = randomUUID();
  const a = {rightsConfirmed: true, requestId, items: [fixture({stem: '键顺序测试题'})], defaults: {grade: '八年级', stage: 'junior'}};
  const first = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: a});
  assert.equal(first.status, 201);
  const reordered = {defaults: {stage: 'junior', grade: '八年级'}, items: [fixture({stem: '键顺序测试题'})], requestId, rightsConfirmed: true};
  const second = await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: reordered});
  assert.equal(second.data.idempotent, true, '键顺序不同但内容相同应视为同一请求');
});

test('分页参数生效并返回总数', async t => {
  const {baseUrl} = await startTestServer(t);
  const items = Array.from({length: 5}, (_, index) => fixture({stem: `分页测试题 ${index}`}));
  await request(baseUrl, '/api/uploads', {method: 'POST', token: teacher, body: {items, rightsConfirmed: true, requestId: randomUUID()}});
  const page1 = await request(baseUrl, '/api/questions?scope=review&limit=2&offset=0', {token: reviewer});
  assert.equal(page1.data.items.length, 2); assert.equal(page1.data.total, 5);
  const page3 = await request(baseUrl, '/api/questions?scope=review&limit=2&offset=4', {token: reviewer});
  assert.equal(page3.data.items.length, 1);
});
