import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {bearerToken, bearerUser, publicUser, ssoUser} from './auth.js';
import {catalog, questionSchema} from './catalog.js';
import {csvTemplate, csvToQuestions} from './csv.js';
import {HttpError, QuestionBankService} from './service.js';
import {createMcpServer} from './mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const MAX_BODY = 32 * 1024 * 1024;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']]
]);
const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store'});
  res.end(body);
};

/** 滑动窗口限流：按 key 统计 windowMs 内的请求数。 */
function rateLimiter(windowMs, max) {
  const hits = new Map();
  return {
    take(key) {
      const now = Date.now();
      const list = (hits.get(key) ?? []).filter(time => now - time < windowMs);
      if (list.length >= max) { hits.set(key, list); return false; }
      list.push(now); hits.set(key, list);
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(k);
      return true;
    }
  };
}

/** 并发闸门：同一时刻最多允许 limit 个上传请求进入。 */
function semaphore(limit) {
  let active = 0;
  return {
    acquire() { if (active >= limit) return false; active++; return true; },
    release() { active = Math.max(0, active - 1); }
  };
}

const intParam = (value, fallback, min, max) => {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

/** 按声明的 Content-Length 预拒超大请求，避免先读满 32MB 再判断。 */
export function checkContentLength(headers, max = MAX_BODY) {
  const declared = Number.parseInt(headers['content-length'] ?? '', 10);
  if (Number.isInteger(declared) && declared > max) throw new HttpError(413, '请求超过32MB上限');
}

async function body(req) {
  checkContentLength(req.headers);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, '请求超过32MB上限');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, '请求体必须是 JSON'); }
}
function parseUpload(input) {
  if (Array.isArray(input.items)) return {items: input.items, defaults: input.defaults ?? {}, parseErrors: [], parseWarnings: []};
  if (!['csv', 'json'].includes(input.format)) throw new HttpError(400, '请提供 items，或 format=csv/json 与 content');
  if (typeof input.content !== 'string') throw new HttpError(400, '文件内容必须是文本；二进制附件放题目 assets');
  if (input.format === 'csv') {
    const parsed = csvToQuestions(input.content);
    return {items: parsed.items, defaults: input.defaults ?? {}, parseErrors: parsed.errors, parseWarnings: parsed.warnings};
  }
  try {
    const parsed = JSON.parse(input.content);
    const items = Array.isArray(parsed) ? parsed : parsed.items;
    if (!Array.isArray(items)) throw new Error('missing items');
    return {items, defaults: {...(parsed.defaults ?? {}), ...(input.defaults ?? {})}, parseErrors: [], parseWarnings: []};
  } catch { throw new HttpError(400, 'JSON 文件必须是题目数组，或包含 items 数组的对象'); }
}
function uploadInput(input) {
  const parsed = parseUpload(input);
  return {...parsed, rightsConfirmed: input.rightsConfirmed, requestId: input.requestId, fileName: input.fileName};
}
function requireRole(user, roles) {
  if (!roles.includes(user.role)) throw new HttpError(403, '当前角色无权执行此操作');
}

async function mcp(req, res, service, user, parsedBody, mcpGuard) {
  requireRole(user, ['agent']);
  if (!mcpGuard(req)) throw new HttpError(403, 'MCP 请求的 Host 或 Origin 不在白名单内');
  const server = createMcpServer({
    catalog: () => catalog(), schema: () => questionSchema, banks: () => service.banks(user),
    validate: input => service.validate(input, user),
    upload: input => service.upload(user, input, 'mcp'),
    batch: id => service.batch(user, id)
  });
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true});
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
}

export function createQuestionBankServer({dataDir, users, mcpAllowedHosts = [], mcpAllowedOrigins = [], basePath = '', sso = null, grants = new Map(), trustProxy = false}) {
  const service = new QuestionBankService({dataDir});
  const general = rateLimiter(60_000, 240);
  const authFailures = rateLimiter(60_000, 20);
  const uploads = rateLimiter(60_000, 30);
  const uploadGate = semaphore(3);
  const localHosts = ['127.0.0.1', 'localhost', '[::1]', '::1'];
  const prefix = basePath && basePath !== '/' ? basePath.replace(/\/+$/, '') : '';
  const mcpGuard = req => {
    const host = String(req.headers.host ?? '').toLowerCase();
    const hostname = host.replace(/:\d+$/, '');
    const origin = String(req.headers.origin ?? '').toLowerCase();
    // 未配置白名单时只接受本机访问，避免裸 HTTP 直接暴露 /mcp。
    if (!mcpAllowedHosts.length && !localHosts.includes(hostname)) return false;
    if (mcpAllowedHosts.length && !mcpAllowedHosts.some(allowed => allowed.toLowerCase() === host)) return false;
    if (origin && mcpAllowedOrigins.length && !mcpAllowedOrigins.some(allowed => allowed.toLowerCase() === origin)) return false;
    if (origin && !mcpAllowedOrigins.length) {
      try { if (new URL(origin).host.toLowerCase() !== host) return false; } catch { return false; }
    }
    return true;
  };
  /** 身份解析：静态令牌优先（Agent/应急），否则交给主站统一登录确认。 */
  const resolveUser = async req => {
    const token = bearerToken(req);
    if (!token) return null;
    const staticUser = bearerUser(req, users);
    if (staticUser) return staticUser;
    if (!sso) return null;
    const profile = await sso.verify(token);
    return profile ? ssoUser(profile, grants) : null;
  };
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      // 反向代理后 socket 永远是本机地址；只有明确信任网关时才按 X-Forwarded-For 区分客户端。
      // 取最后一段：nginx 用 $proxy_add_x_forwarded_for 把真实来源追加在末尾，前面的可能是客户端伪造。
      const forwarded = trustProxy
        ? String(req.headers['x-forwarded-for'] ?? '').split(',').map(item => item.trim()).filter(Boolean).pop() ?? ''
        : '';
      const client = forwarded || req.socket.remoteAddress || 'unknown';
      if (!general.take(client)) throw new HttpError(429, '请求过于频繁，请稍后再试');
      const url = new URL(req.url, 'http://localhost');
      // 反向代理挂在子路径时，先剥掉前缀；不匹配前缀的请求一律 404。
      if (prefix) {
        if (url.pathname === prefix) { res.writeHead(308, {Location: prefix + '/' + url.search}); res.end(); return; }
        if (!url.pathname.startsWith(prefix + '/')) throw new HttpError(404, '接口不存在');
        url.pathname = url.pathname.slice(prefix.length);
      }
      if (staticFiles.has(url.pathname) && req.method === 'GET') {
        const [name, type] = staticFiles.get(url.pathname);
        const data = await readFile(new URL('../public/' + name, import.meta.url));
        res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-cache'}); res.end(data); return;
      }
      if (url.pathname === '/api/health' && req.method === 'GET') { json(res, 200, {status: 'ok', schemaVersion: '1.0'}); return; }
      if (url.pathname === '/api/catalog' && req.method === 'GET') { json(res, 200, catalog()); return; }
      if (url.pathname === '/api/schema' && req.method === 'GET') { json(res, 200, questionSchema); return; }
      if (url.pathname === '/api/templates/questions.csv' && req.method === 'GET') {
        res.writeHead(200, {'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': "attachment; filename*=UTF-8''questions-template.csv"}); res.end(csvTemplate()); return;
      }
      const user = await resolveUser(req);
      if (!user) {
        if (!authFailures.take(client)) throw new HttpError(429, '认证失败次数过多，请一分钟后再试');
        throw new HttpError(401, '请提供有效的 Bearer 令牌');
      }
      if (user.mustChangePassword) throw new HttpError(403, '请先在主站修改初始密码后再使用题库');
      if (url.pathname === '/mcp') {
        if (!['POST', 'GET', 'DELETE'].includes(req.method)) throw new HttpError(405, 'MCP 方法不支持');
        // MCP 只认静态 Agent 令牌；主站会话不能调用 MCP。
        const agentUser = bearerUser(req, users);
        if (!agentUser || agentUser.role !== 'agent') throw new HttpError(403, '只有 Agent 令牌可以调用 MCP');
        const parsedBody = req.method === 'POST' ? await body(req) : undefined;
        await mcp(req, res, service, agentUser, parsedBody, mcpGuard); return;
      }
      if (url.pathname === '/api/me' && req.method === 'GET') { json(res, 200, publicUser(user)); return; }
      if (url.pathname === '/api/banks' && req.method === 'GET') { json(res, 200, service.banks(user)); return; }
      if (url.pathname === '/api/stats' && req.method === 'GET') {
        requireRole(user, ['reviewer']); json(res, 200, service.stats(user)); return;
      }
      if (url.pathname === '/api/audit' && req.method === 'GET') {
        requireRole(user, ['reviewer']);
        json(res, 200, service.auditTrail(user, {limit: intParam(url.searchParams.get('limit'), 50, 1, 200),
          offset: intParam(url.searchParams.get('offset'), 0, 0, 100000)})); return;
      }
      if (url.pathname === '/api/uploads/validate' && req.method === 'POST') {
        requireRole(user, ['teacher', 'agent']);
        const input = uploadInput(await body(req));
        const result = service.validate(input, user);
        result.errors.unshift(...input.parseErrors); result.warnings.unshift(...input.parseWarnings);
        result.valid = result.errors.length === 0; json(res, 200, result); return;
      }
      if (url.pathname === '/api/uploads' && req.method === 'POST') {
        requireRole(user, ['teacher', 'agent']);
        if (!uploads.take(user.id)) throw new HttpError(429, '上传过于频繁，请稍后再试');
        if (!uploadGate.acquire()) throw new HttpError(429, '服务器正在处理其他上传，请稍后再试');
        try {
          const input = uploadInput(await body(req));
          if (input.parseErrors.length) throw new HttpError(422, '文件解析失败，本批次未写入', {errors: input.parseErrors});
          json(res, 201, service.upload(user, input, user.role === 'agent' ? 'mcp' : 'teacher')); return;
        } finally { uploadGate.release(); }
      }
      if (url.pathname === '/api/batches' && req.method === 'GET') {
        json(res, 200, service.batches(user, {limit: intParam(url.searchParams.get('limit'), 30, 1, 100),
          offset: intParam(url.searchParams.get('offset'), 0, 0, 100000)})); return;
      }
      const batch = /^\/api\/batches\/([a-f0-9-]{36})$/.exec(url.pathname);
      if (batch && req.method === 'GET') { json(res, 200, service.batch(user, batch[1])); return; }
      if (url.pathname === '/api/questions' && req.method === 'GET') {
        json(res, 200, service.questions(user, {scope: url.searchParams.get('scope') ?? 'mine',
          subject: url.searchParams.get('subject') ?? undefined, stage: url.searchParams.get('stage') ?? undefined,
          status: url.searchParams.get('status') ?? undefined,
          limit: intParam(url.searchParams.get('limit'), 50, 1, 100),
          offset: intParam(url.searchParams.get('offset'), 0, 0, 100000)})); return;
      }
      const review = /^\/api\/reviews\/([a-f0-9-]{36})$/.exec(url.pathname);
      if (review && req.method === 'POST') { json(res, 200, service.review(user, review[1], await body(req))); return; }
      const asset = /^\/api\/assets\/([a-f0-9-]{36})$/.exec(url.pathname);
      if (asset && req.method === 'GET') {
        const file = service.asset(user, asset[1]);
        res.writeHead(200, {'Content-Type': file.media_type, 'Content-Length': file.data.length, 'Cache-Control': 'private, no-store'}); res.end(file.data); return;
      }
      throw new HttpError(404, '接口不存在');
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      const status = error instanceof HttpError ? error.status : 500;
      json(res, status, {message: error instanceof HttpError ? error.message : '服务暂时不可用', ...(error.details ?? {})});
      if (status === 500) console.error('request failed:', error.message);
    }
  });
  return {server, service};
}
