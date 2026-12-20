import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createQuestionBankServer} from './app.js';
import {grantsFromEnv, usersFromEnv} from './auth.js';
import {createSsoVerifier} from './sso.js';

const root = fileURLToPath(new URL('../', import.meta.url));
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));

let users;
try { users = usersFromEnv(); }
catch (error) { console.error(`启动失败：${error.message}`); process.exit(1); }
if (!users.length) {
  console.error('请先复制 .env.example 为 .env，并配置教师、复核员和 Agent 的随机令牌。');
  process.exit(1);
}

let grants;
try { grants = grantsFromEnv(); }
catch (error) { console.error(`启动失败：${error.message}`); process.exit(1); }

const splitList = value => (value ?? '').split(',').map(item => item.trim()).filter(Boolean);
const host = process.env.QB_HOST || '127.0.0.1';
const port = Number(process.env.QB_PORT || 8787);
const dataDir = resolve(root, process.env.QB_DATA_DIR || '.data');
const mcpAllowedHosts = splitList(process.env.QB_MCP_ALLOWED_HOSTS);
const mcpAllowedOrigins = splitList(process.env.QB_MCP_ALLOWED_ORIGINS);
const basePath = (process.env.QB_BASE_PATH || '').trim();
const ssoUpstream = (process.env.QB_SSO_UPSTREAM || '').trim();

if (basePath && !/^\/[A-Za-z0-9/_-]*$/.test(basePath)) {
  console.error('启动失败：QB_BASE_PATH 必须是以 / 开头的路径，例如 /miniapp/question-bank');
  process.exit(1);
}
if (ssoUpstream && !/^https?:\/\//.test(ssoUpstream)) {
  console.error('启动失败：QB_SSO_UPSTREAM 必须是 http(s) 地址，例如 http://127.0.0.1:5082/api/me');
  process.exit(1);
}
if (ssoUpstream && !grants.size) {
  console.warn('警告：已启用统一登录，但未配置 QB_GRANTS_FILE；所有主站账号都只能上传，不能复核。');
}

if (host !== '127.0.0.1' && host !== 'localhost' && !mcpAllowedHosts.length) {
  console.warn('警告：服务监听非本机地址，但未配置 QB_MCP_ALLOWED_HOSTS；/mcp 将只接受来自本机 Host 的请求。');
  console.warn('对外提供 MCP 时请在 HTTPS 反向代理后配置 QB_MCP_ALLOWED_HOSTS 与 QB_MCP_ALLOWED_ORIGINS。');
}
if (host !== '127.0.0.1' && host !== 'localhost') {
  console.warn('警告：当前为明文 HTTP。对外提供服务必须由教研室网关终止 HTTPS，不要把裸 HTTP 暴露到公网。');
}

const sso = ssoUpstream ? createSsoVerifier({upstream: ssoUpstream,
  timeoutMs: Number(process.env.QB_SSO_TIMEOUT_MS || 5000)}) : null;
const trustProxy = ['1', 'true', 'yes', 'on'].includes(String(process.env.QB_TRUST_PROXY ?? '').trim().toLowerCase());

const {server} = createQuestionBankServer({dataDir, users, mcpAllowedHosts, mcpAllowedOrigins, basePath, sso, grants, trustProxy});
server.listen(port, host, () => {
  const suffix = basePath ? basePath.replace(/\/+$/, '') : '';
  console.log(`思跃题库框架已启动：http://${host}:${port}${suffix}/`);
  console.log(`教师上传：http://${host}:${port}${suffix}/ ；远程 MCP：http://${host}:${port}${suffix}/mcp`);
  console.log(`统一登录：${sso ? `已启用（${ssoUpstream}），授权 ${grants.size} 个复核身份` : '未启用（仅静态令牌）'}`);
  console.log(`已配置静态身份：${users.map(user => `${user.id}(${user.role})`).join('、')}`);
});
