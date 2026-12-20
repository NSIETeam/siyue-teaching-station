import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fixture, startTestServer, users} from './helpers.js';

const agentToken = users[3].token;
const client = () => new Client({name: 'siyue-framework-test', version: '1.0.0'});
async function call(mcp, name, args = {}) {
  const result = await mcp.callTool({name, arguments: args});
  assert.notEqual(result.isError, true, JSON.stringify(result));
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

test('远程 Streamable HTTP MCP 实际完成目录、预检、上传和批次查询', {timeout: 20000}, async t => {
  const {baseUrl} = await startTestServer(t);
  const mcp = client();
  const transport = new StreamableHTTPClientTransport(new URL(baseUrl + '/mcp'), {requestInit: {headers: {Authorization: `Bearer ${agentToken}`}}});
  await mcp.connect(transport);
  t.after(() => mcp.close());
  const tools = await mcp.listTools();
  assert.deepEqual(tools.tools.map(tool => tool.name).sort(), ['question_bank_banks', 'question_bank_batch_status', 'question_bank_catalog', 'question_bank_schema', 'question_bank_upload', 'question_bank_validate'].sort());
  const catalog = await call(mcp, 'question_bank_catalog');
  assert.ok(catalog.subjects.some(item => item.code === 'physics'));
  const banks = await call(mcp, 'question_bank_banks');
  assert.ok(banks.items.some(bank => bank.id === 'math|junior' && bank.name === '初中数学'));
  const schema = await call(mcp, 'question_bank_schema');
  assert.equal(schema.questionSchema.properties.schemaVersion.const, '1.0');
  const input = {items: [fixture({stem: 'MCP HTTP 上传测试题'})], rightsConfirmed: true};
  const checked = await call(mcp, 'question_bank_validate', input);
  assert.equal(checked.valid, true);
  const uploaded = await call(mcp, 'question_bank_upload', {...input, requestId: randomUUID(), fileName: 'MCP HTTP 测试'});
  assert.equal(uploaded.accepted, 1); assert.equal(uploaded.questions[0].status, 'pending_review');
  const batch = await call(mcp, 'question_bank_batch_status', {batchId: uploaded.id});
  assert.equal(batch.id, uploaded.id);
});

test('本地 stdio MCP 通过教研室题库服务完成上传，不能读取其他身份批次', {timeout: 20000}, async t => {
  const {baseUrl, service} = await startTestServer(t);
  const mcp = client();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/mcp-stdio.js', import.meta.url))],
    env: {...process.env, QB_BASE_URL: baseUrl, QB_AGENT_TOKEN: agentToken}
  });
  await mcp.connect(transport);
  t.after(() => mcp.close());
  const uploaded = await call(mcp, 'question_bank_upload', {
    items: [fixture({stem: 'MCP stdio 上传测试题'})], rightsConfirmed: true,
    requestId: randomUUID(), fileName: 'MCP stdio 测试'
  });
  assert.equal(uploaded.accepted, 1);
  assert.equal(service.store.batch(uploaded.id).uploader_id, 'agent-1');
  await assert.rejects(call(mcp, 'question_bank_batch_status', {batchId: randomUUID()}));
});
