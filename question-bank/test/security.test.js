import test from 'node:test';
import assert from 'node:assert/strict';
import {usersFromEnv} from '../src/auth.js';
import {csvToQuestions, parseCsvRows} from '../src/csv.js';
import {request, startTestServer, users} from './helpers.js';

const teacher = users[0].token, agent = users[3].token;

test('占位令牌与过短令牌必须拒绝启动', () => {
  assert.throws(() => usersFromEnv({QB_TEACHER_TOKEN: 'replace-with-teacher-token', QB_TEACHER_ID: 't1'}), /占位令牌/);
  assert.throws(() => usersFromEnv({QB_TEACHER_TOKEN: 'short', QB_TEACHER_ID: 't1'}), /至少16个字符/);
  assert.throws(() => usersFromEnv({QB_TEACHER_TOKEN: 'valid-token-1234567890', QB_TEACHER_ID: 't1', QB_AGENT_TOKEN: 'valid-token-1234567890', QB_AGENT_ID: 't1'}), /重复/);
  const ok = usersFromEnv({QB_TEACHER_TOKEN: 'valid-token-1234567890', QB_TEACHER_ID: 't1'});
  assert.equal(ok.length, 1);
});

test('未配置白名单时 /mcp 只接受本机 Host，配置后严格匹配', async t => {
  const local = await startTestServer(t);
  const mcpHeaders = {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream'};
  const ok = await request(local.baseUrl, '/mcp', {method: 'POST', token: agent, headers: mcpHeaders,
    body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}});
  assert.equal(ok.status, 200);

  const strict = await startTestServer(t, {mcpAllowedHosts: ['question-bank.teaching.example']});
  const denied = await request(strict.baseUrl, '/mcp', {method: 'POST', token: agent, headers: mcpHeaders,
    body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}});
  assert.equal(denied.status, 403, 'Host 不在白名单必须拒绝');
  const originDenied = await request(local.baseUrl, '/mcp', {method: 'POST', token: agent,
    headers: {...mcpHeaders, Origin: 'https://evil.example'},
    body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}});
  assert.equal(originDenied.status, 403, '跨站 Origin 必须拒绝');
  assert.equal((await request(local.baseUrl, '/mcp', {method: 'POST', token: teacher, headers: mcpHeaders,
    body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}})).status, 403, '教师令牌不能调用 MCP');
});

test('CSV 报错行号与文件真实行号一致', () => {
  const rows = parseCsvRows('题干,答案\nA题,1\n\nB题,2\n');
  assert.deepEqual(rows.map(row => row.line), [1, 2, 4]);
  const parsed = csvToQuestions('题干,学科,学段,年级,题型,知识难度,题型难度,来源名称\n"含\n换行的题干",数学,初中,八年级,解答题,A,A,测试\n,数学,初中,八年级,解答题,A,A,测试');
  assert.equal(parsed.items[0]._row, 2);
  assert.equal(parsed.items[1]._row, 4, '多行字段之后行号仍需准确');
});

test('非 UTF-8 乱码文件给出可读提示', () => {
  const garbled = '题干,学科\n' + '\uFFFD'.repeat(20) + ',数学';
  const parsed = csvToQuestions(garbled);
  assert.ok(parsed.errors.some(error => error.message.includes('UTF-8')));
});

test('超大请求体按 Content-Length 预拒', async t => {
  const {baseUrl} = await startTestServer(t);
  const {request: httpRequest} = await import('node:http');
  const url = new URL(baseUrl + '/api/uploads');
  const status = await new Promise((resolve, reject) => {
    const req = httpRequest({hostname: url.hostname, port: url.port, path: url.pathname, method: 'POST',
      headers: {Authorization: `Bearer ${teacher}`, 'Content-Type': 'application/json', 'Content-Length': String(64 * 1024 * 1024)}},
    response => {response.resume(); resolve(response.statusCode);});
    req.on('error', reject);
    req.flushHeaders();
    req.end();
  });
  assert.equal(status, 413);
});
