import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createQuestionBankServer} from './app.js';
import {usersFromEnv} from './auth.js';

const root = fileURLToPath(new URL('../', import.meta.url));
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));
const users = usersFromEnv();
if (!users.length) {
  console.error('请先复制 .env.example 为 .env，并配置教师、复核员和 Agent 的随机令牌。');
  process.exit(1);
}
const host = process.env.QB_HOST || '127.0.0.1';
const port = Number(process.env.QB_PORT || 8787);
const dataDir = resolve(root, process.env.QB_DATA_DIR || '.data');
const {server} = createQuestionBankServer({dataDir, users, mcpAllowedHosts: process.env.QB_MCP_ALLOWED_HOSTS?.split(',').map(value => value.trim()).filter(Boolean)});
server.listen(port, host, () => {
  console.log(`思跃题库框架已启动：http://${host}:${port}`);
  console.log(`教师上传：http://${host}:${port}/ ；远程 MCP：http://${host}:${port}/mcp`);
});
