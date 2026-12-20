import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {CSV_HEADERS} from './csv.js';

const itemsShape = z.array(z.record(z.string(), z.unknown())).min(1).max(200);
const defaultsShape = z.record(z.string(), z.unknown()).optional();

/** 统一返回：结构化内容为主，文本仅保留摘要，避免 200 题全文重复回传。 */
const reply = async (data, summarize) => {
  try {
    const result = await data;
    const text = summarize ? summarize(result) : JSON.stringify(result);
    return {content: [{type: 'text', text}], structuredContent: result};
  } catch (error) {
    const status = error?.status;
    const message = status && status < 500 ? error.message : '题库服务处理失败，请稍后重试或联系管理员';
    const details = status && status < 500 ? error.details : undefined;
    return {isError: true, content: [{type: 'text', text: details ? `${message}：${JSON.stringify(details)}` : message}]};
  }
};
const uploadSummary = result => JSON.stringify({
  id: result.id, accepted: result.accepted, duplicates: result.duplicates, idempotent: result.idempotent,
  duplicateItems: result.duplicateItems ?? [],
  questions: (result.questions ?? []).map(q => ({id: q.id, status: q.status, subject: q.subject, grade: q.grade}))
});
const validateSummary = result => JSON.stringify({
  valid: result.valid, total: result.total, accepted: result.accepted,
  duplicates: result.duplicates, errors: result.errors, warnings: result.warnings,
  items: (result.items ?? []).map(item => ({index: item.index, status: item.status, completeness: item.completeness}))
});

export function createMcpServer(actions) {
  const server = new McpServer({name: 'siyue-question-bank', version: '0.2.0'}, {
    instructions: '思跃多学科题库上传入口。先读目录与 Schema，再校验，最后携带唯一 requestId 上传。所有题目只进入待补全或待复核，MCP 不提供发布权限。'
  });
  server.registerTool('question_bank_catalog', {
    title: '读取多学科题库目录',
    description: '读取学科、学段、题型、A/S/S+ 双轨难度、来源类型、上传限制与审核状态。上传前必须阅读。',
    inputSchema: {}
  }, async () => reply(actions.catalog()));

  server.registerTool('question_bank_schema', {
    title: '读取题目 Schema 与 CSV 表头',
    description: '返回完整 JSON Schema、CSV 列名及关键规则。学科扩展放 subjectExtensions，共用材料放 material。',
    inputSchema: {}
  }, async () => reply({
    questionSchema: actions.schema(), csvHeaders: CSV_HEADERS,
    rules: ['schemaVersion=1.0', '知识难度与题型难度分别填写', '上传前移除学生姓名、学号、手机号等个人信息',
      'rightsConfirmed 必须为 true', '缺答案、知识点或难度依据时仅进入 needs_completion', 'Agent 不能审核或直接发布']
  }));

  server.registerTool('question_bank_banks', {
    title: '读取细分科目题库目录',
    description: '按「学段 + 学科」列出每个题库及当前 Agent 已上传的题量。上传前先确认目标题库的 subject 与 stage。',
    inputSchema: {}
  }, async () => reply(actions.banks(), result => JSON.stringify({
    banks: (result.items ?? []).map(bank => ({id: bank.id, name: bank.name, subject: bank.subject, stage: bank.stage, mine: bank.mine, shared: bank.shared}))
  })));

  server.registerTool('question_bank_validate', {
    title: '预检题目但不入库',
    description: '校验字段、学科适配、附件、隐私风险和完全重复题；不写入数据库。建议每批上传前先调用。',
    inputSchema: {items: itemsShape, defaults: defaultsShape, rightsConfirmed: z.literal(true)}
  }, async input => reply(actions.validate(input), validateSummary));

  server.registerTool('question_bank_upload', {
    title: '上传题目到待复核题库',
    description: '上传1至200道题。任何错误都会使整批不写入；完全重复题跳过。requestId 推荐 UUID，重试必须沿用同一编号和相同内容。',
    inputSchema: {
      items: itemsShape, defaults: defaultsShape, rightsConfirmed: z.literal(true),
      requestId: z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/), fileName: z.string().max(300).optional()
    }
  }, async input => reply(actions.upload(input), uploadSummary));

  server.registerTool('question_bank_batch_status', {
    title: '查询本人上传批次',
    description: '按 batchId 查询上传数量、重复数量和每题审核状态；只能查询当前 Agent 自己的批次。',
    inputSchema: {batchId: z.string().uuid()}
  }, async ({batchId}) => reply(actions.batch(batchId)));

  return server;
}
