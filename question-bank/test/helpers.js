import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createQuestionBankServer} from '../src/app.js';

export const users = [
  {token: 'teacher-token-1234567890', id: 'teacher-1', name: '教师一', role: 'teacher'},
  {token: 'teacher-token-0987654321', id: 'teacher-2', name: '教师二', role: 'teacher'},
  {token: 'reviewer-token-123456789', id: 'reviewer-1', name: '复核员', role: 'reviewer'},
  {token: 'agent-token-123456789012', id: 'agent-1', name: '上传Agent', role: 'agent'}
];
export function fixture(overrides = {}) {
  return {
    schemaVersion: '1.0', subject: 'math', stage: 'junior', grade: '八年级', questionType: '解答题',
    stem: '已知直角三角形两条直角边长分别为3和4，求斜边长。',
    answer: '5', answerOrigin: 'teacher', analysis: '由勾股定理计算。',
    knowledgePoints: [{id: 'math.gougu', name: '勾股定理', textbookVersion: '测试版本'}],
    difficulty: {knowledge: 'A', task: 'A', rationale: '已学单一概念的直接应用。'},
    material: {groupId: '', text: '', assetIds: []},
    source: {kind: 'original', title: '自动化测试原创题', license: '测试原创'},
    subjectExtensions: {}, assets: [], visibility: 'campus', ...overrides
  };
}
export async function startTestServer(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'siyue-qb-'));
  const {server, service} = createQuestionBankServer({dataDir: directory, users, ...options});
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', resolve);});
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    service.close();
    await rm(directory, {recursive: true, force: true});
  });
  return {baseUrl, service};
}
export async function request(baseUrl, path, {method = 'GET', token, body, headers = {}} = {}) {
  const response = await fetch(baseUrl + path, {method, headers: {...(token ? {Authorization: `Bearer ${token}`} : {}),
    ...(body ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body ? JSON.stringify(body) : undefined});
  const type = response.headers.get('content-type') || '';
  const data = type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  return {status: response.status, data, response};
}
