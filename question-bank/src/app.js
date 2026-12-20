import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {bearerUser, publicUser} from './auth.js';
import {catalog, questionSchema} from './catalog.js';
import {csvTemplate, csvToQuestions} from './csv.js';
import {HttpError, QuestionBankService} from './service.js';
import {createMcpServer} from './mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';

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
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32 * 1024 * 1024) throw new HttpError(413, '请求超过32MB上限');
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

async function mcp(req, res, service, user, parsedBody, allowedHosts) {
  requireRole(user, ['agent']);
  const server = createMcpServer({
    catalog: () => catalog(), schema: () => questionSchema,
    validate: input => service.validate(input),
    upload: input => service.upload(user, input, 'mcp'),
    batch: id => service.batch(user, id)
  });
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true, ...(allowedHosts?.length ? {allowedHosts} : {})});
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsedBody);
}

export function createQuestionBankServer({dataDir, users, mcpAllowedHosts}) {
  const service = new QuestionBankService({dataDir});
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://localhost');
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
      const user = bearerUser(req, users);
      if (!user) throw new HttpError(401, '请提供有效的 Bearer 令牌');
      if (url.pathname === '/mcp') {
        if (!['POST', 'GET', 'DELETE'].includes(req.method)) throw new HttpError(405, 'MCP 方法不支持');
        const parsedBody = req.method === 'POST' ? await body(req) : undefined;
        await mcp(req, res, service, user, parsedBody, mcpAllowedHosts); return;
      }
      if (url.pathname === '/api/me' && req.method === 'GET') { json(res, 200, publicUser(user)); return; }
      if (url.pathname === '/api/stats' && req.method === 'GET') { json(res, 200, service.stats()); return; }
      if (url.pathname === '/api/uploads/validate' && req.method === 'POST') {
        requireRole(user, ['teacher', 'agent']);
        const input = uploadInput(await body(req));
        const result = service.validate(input);
        result.errors.unshift(...input.parseErrors); result.warnings.unshift(...input.parseWarnings);
        result.valid = result.errors.length === 0; json(res, 200, result); return;
      }
      if (url.pathname === '/api/uploads' && req.method === 'POST') {
        const input = uploadInput(await body(req));
        if (input.parseErrors.length) throw new HttpError(422, '文件解析失败，本批次未写入', {errors: input.parseErrors});
        json(res, 201, service.upload(user, input, 'teacher')); return;
      }
      if (url.pathname === '/api/batches' && req.method === 'GET') { json(res, 200, service.batches(user)); return; }
      const batch = /^\/api\/batches\/([a-f0-9-]{36})$/.exec(url.pathname);
      if (batch && req.method === 'GET') { json(res, 200, service.batch(user, batch[1])); return; }
      if (url.pathname === '/api/questions' && req.method === 'GET') {
        json(res, 200, service.questions(user, {scope: url.searchParams.get('scope') ?? 'mine',
          subject: url.searchParams.get('subject') ?? undefined, stage: url.searchParams.get('stage') ?? undefined,
          status: url.searchParams.get('status') ?? undefined})); return;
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
