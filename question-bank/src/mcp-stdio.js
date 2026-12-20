import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {createMcpServer} from './mcp.js';

const baseUrl = (process.env.QB_BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const token = process.env.QB_AGENT_TOKEN;
if (!token) {
  console.error('请在 MCP env 中配置 QB_AGENT_TOKEN；不要把真实令牌提交到仓库。');
  process.exit(1);
}
async function api(path, method = 'GET', payload) {
  const response = await fetch(baseUrl + path, {
    method,
    headers: {Authorization: `Bearer ${token}`, ...(payload ? {'Content-Type': 'application/json'} : {})},
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(60_000)
  }).catch(error => {
    if (error.name === 'TimeoutError') throw new Error('题库服务在60秒内没有响应，请检查服务是否运行');
    throw new Error(`无法连接题库服务：${error.message}`);
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.details ? `${data.message}: ${JSON.stringify(data.details)}` : (data.message || `HTTP ${response.status}`));
    error.status = response.status;
    throw error;
  }
  return data;
}
const server = createMcpServer({
  catalog: () => api('/api/catalog'),
  schema: () => api('/api/schema'),
  banks: () => api('/api/banks'),
  validate: input => api('/api/uploads/validate', 'POST', input),
  upload: input => api('/api/uploads', 'POST', input),
  batch: id => api('/api/batches/' + id)
});
await server.connect(new StdioServerTransport());
