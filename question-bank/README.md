# 思跃多学科题库上传框架

这是 [HF-11 全学科讲义工作室](../issues/HF-11.md) 第 4 阶段“题目入库”的可运行参考实现。它不替换现有 `.NET API/Worker`，也不会随 GitHub 合并自动发布正式站。目的是先统一教师与 Agent 的数据口径，再由发布门禁接入教研室正式账号、存储和审核体系。

## 1. 框架边界

```text
教师：CSV / JSON / 单题与图音附件 ─┐
                                  ├─ 同一校验器 → 完全重复检查 → SQLite 批次/题目/附件
Agent：MCP（stdio 或 HTTP）───────┘                    │
                                                     ├─ needs_completion 待补全
                                                     └─ pending_review 待复核
                                                            │ 仅 reviewer
                                                            ├─ approved
                                                            └─ rejected（保留原因）
```

- **全学科核心统一**：题干、选项、答案及来源、解析、知识点、年级、教材版本、出处许可、可见范围。
- **双轨难度**：`difficulty.knowledge` 与 `difficulty.task` 分别为 A/S/S+，不得互相推导；复核通过前必须写定级依据。
- **完整材料单位**：`material.groupId` 将阅读、听力、实验、史料和综合实践的小问关联起来，共用材料只存一份语义，不拆走必要条件。
- **学科扩展独立**：`subjectExtensions` 容纳语篇、听力脚本、实验、单位、史料出处、地图比例尺、运行环境、测试集、艺术作品与体育安全等字段。目录在 `config/subjects.json`。
- **不直接发布**：教师和 Agent 只能上传；只有 `reviewer` 可审核。MCP 没有审核工具。
- **保留证据**：来源类型、来源名称、页码、原题号、许可、署名和 URL 可追踪；AI 辅助答案必须经教师确认，不能冒称原答案。

## 2. 本地启动

要求 Node.js 22.13+（使用内置 `node:sqlite`，无需另装数据库）。

```powershell
cd question-bank
Copy-Item .env.example .env
# 编辑 .env：把三类 replace-with-* 全部改为管理员生成的随机令牌
npm install
npm start
```

生成随机令牌（PowerShell，输出 44 字符）：

```powershell
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
```

**占位令牌会直接拒绝启动**：`replace-with-*` 等示例值不再被接受，服务会打印中文原因并退出，避免带着全网公开的令牌上线。

**多位教师必须各配独立身份**：共用一个 `QB_TEACHER_TOKEN` 时所有教师都是同一 `teacher-demo`，批次归属与"教师隔离"都不成立。用 `QB_TOKENS_JSON` 为每位教师配置独立 `token/id/name/role`，或把身份放进独立文件并用管理员工具追加：

```bash
node tools/add-user.mjs /opt/siyue-question-bank/tokens.json teacher teacher-zhang 张老师
```

工具会生成 43 位随机令牌并写入 `QB_TOKENS_FILE` 指向的文件；令牌只在终端输出一次，追加后重启服务生效。

默认地址：

- 教师上传页：`http://127.0.0.1:8787/`
- 健康检查：`http://127.0.0.1:8787/api/health`
- 远程 MCP：`http://127.0.0.1:8787/mcp`

数据写入 `question-bank/.data/`，已被 `.gitignore` 排除。真实 `.env`、令牌、题库数据库和附件不会提交 GitHub。

**其他机器访问必须走 HTTPS**：`QB_HOST=0.0.0.0` 只是让服务监听全部网卡，明文 HTTP 不能直接给教师用；请由教研室网关终止 HTTPS 后反向代理。浏览器在非安全上下文下部分能力受限，页面已对 `crypto.randomUUID` 做降级，但仍建议 HTTPS。

**挂在子路径时**设置 `QB_BASE_PATH=/miniapp/question-bank`，网关把该前缀原样转发到本服务即可；页面、接口与 `/mcp` 都会按前缀解析，不带前缀的请求返回 404。

### 教师使用

1. **先选题库**：进入「科目题库」，按学段与学科筛选，点开要上传的题库（如「初中物理」）。选题库后，批量与单题上传的学科、学段会被锁定，避免串库。
2. **批量**：下载空白 CSV，按中文表头填写；或上传符合 Schema 的 JSON。Excel 请先另存为 **UTF-8 CSV**；非 UTF-8 文件会直接提示重新另存。
3. 填本批年级、来源与许可，勾选授权和匿名化确认。
4. 先"预检文件"。任何字段错误都会使整批不写入；完全重复题单独列出并跳过。
5. 确认上传后，完整题进入 `pending_review`；缺答案、知识点或难度依据的题进入 `needs_completion`。
6. **单题**：可录入文字和最多 8 个图/音/视频/PDF 附件，每个不超过 5MB、每题合计不超过 20MB。每批最多 200 题，请求体上限 32MB。
7. 复核员登录后进入"学科复核"，可直接查看题目附件，通过或填写原因退回。列表按 20 题分页，超过 50 题也能翻完。
8. 报错行号与 Excel 左侧行号一致（含空行与引号内换行）。当前框架不提供网页补题编辑器，缺项应由上传者修正后生成新批次。

### 科目题库目录

题库按「学段 + 学科」划分，每个组合是一个独立题库，目录由 `config/subjects.json` 推导（例如初中物理、高中化学、小学科学）。学科未开放的学段不会出现在目录里。

- 教师看到的是「我上传 N 题 · 教研室共享 M 题」，不会看到其他教师的私有题。
- 复核员看到的是全库容量与状态分布（待复核、待补全、已通过）。
- 共享数只统计「已通过复核且可见范围为教研室」的题目。

## 3. 核心 API

所有业务接口使用 `Authorization: Bearer <token>`；教师、复核员、Agent 使用不同令牌。

| 方法 | 路径 | 角色 | 用途 |
|---|---|---|---|
| GET | `/api/catalog` | 公开目录 | 学科、学段、难度和限制 |
| GET | `/api/schema` | 公开目录 | JSON Schema |
| GET | `/api/banks` | 任意已登录身份 | 细分科目题库目录与各自容量 |
| POST | `/api/uploads/validate` | teacher/agent | 只预检，不写入 |
| POST | `/api/uploads` | teacher/agent | 上传批次，支持幂等 `requestId` |
| GET | `/api/batches`、`/api/batches/:id` | 本人/reviewer | 批次与审核状态，`limit`/`offset` 分页 |
| GET | `/api/questions?scope=mine|shared|review` | 按角色 | 我的、教研室内已审、待复核题目，`limit`/`offset` 分页 |
| POST | `/api/reviews/:id` | reviewer | `approve` 或 `reject` |
| GET | `/api/stats` | reviewer | 授权学科内各状态计数 |
| GET | `/api/audit` | reviewer | 审计日志，`limit`/`offset` 分页 |
| GET | `/api/assets/:id` | 本人/reviewer/共享可见者 | 受权读取附件 |

`requestId` 推荐 UUID。同一上传者用相同编号和相同内容重试会返回原批次（键顺序不同也视为相同内容）；同编号不同内容返回 409。

**限流**：单 IP 每分钟 240 次请求、认证失败每分钟 20 次、单身份每分钟 30 次上传，上传并发最多 3 个；超限返回 429。


## 4. Agent MCP 连接

### 工具清单

| 工具 | 作用 |
|---|---|
| `question_bank_catalog` | 读取学科、双轨难度、来源和上传限制 |
| `question_bank_schema` | 读取 JSON Schema、CSV 表头和安全规则 |
| `question_bank_banks` | 读取细分科目题库目录与当前 Agent 已上传题量 |
| `question_bank_validate` | 预检，不入库 |
| `question_bank_upload` | 上传到待补全/待复核，携带唯一 `requestId` |
| `question_bank_batch_status` | 查询当前 Agent 自己的批次 |

### 方式 A：WorkBuddy 本地 stdio

先启动本题库服务。打开 WorkBuddy **插件 → MCP 服务器 → 配置 MCP**，将 `examples/mcp.stdio.json` 的 `mcpServers` 内容合并到配置：

```json
{
  "mcpServers": {
    "siyue-question-bank": {
      "command": "node",
      "args": ["C:/实际路径/siyue-teaching-station/question-bank/src/mcp-stdio.js"],
      "env": {
        "QB_BASE_URL": "http://127.0.0.1:8787",
        "QB_AGENT_TOKEN": "替换为实际Agent令牌"
      }
    }
  }
}
```

用户级配置为 `~/.workbuddy/mcp.json`，项目级为 `<项目目录>/.workbuddy/mcp.json`。保存后按界面提示信任/启用，绿色状态表示连接成功。stdio 模式仍需要题库 HTTP 服务运行，因为身份、校验和数据都留在教研室服务端。

### 方式 B：教研室 HTTPS 远程 MCP

由管理员把 `/mcp` 反向代理到教研室 HTTPS 域名，并在 `.env` 配置：

```ini
QB_MCP_ALLOWED_HOSTS=question-bank.teaching.example
QB_MCP_ALLOWED_ORIGINS=https://question-bank.teaching.example
```

带非默认端口时 Host 也要写全（如 `question-bank.teaching.example:8443`）。**未配置 `QB_MCP_ALLOWED_HOSTS` 时 `/mcp` 只接受本机 Host**；任何跨站 `Origin` 一律拒绝。不要将裸 HTTP 直接暴露到公网。

```json
{
  "mcpServers": {
    "siyue-question-bank": {
      "url": "https://实际教研室域名/mcp",
      "headers": {
        "Authorization": "Bearer 替换为实际Agent令牌"
      }
    }
  }
}
```

完整占位示例见 `examples/mcp.http.json`。示例域名不是已上线地址。不要把真实令牌写进仓库、Issue 或聊天。

### 推荐 Agent 调用顺序

```text
question_bank_catalog
→ question_bank_banks（确认目标题库的 subject 与 stage）
→ question_bank_schema
→ 将原题转换为 Schema，保留材料组/出处/附件
→ question_bank_validate（rightsConfirmed=true）
→ question_bank_upload（生成 UUID 作为 requestId）
→ question_bank_batch_status
```

建议指令：“把这批初中物理原题按思跃题库 Schema 整理，先调用预检；不要猜答案或教材位置，缺项保留待补；确认无学生个人信息后上传，并返回批次号。”

## 5. 测试

```powershell
npm test
```

34 项测试覆盖：统一登录与初始密码拦截、复核员学科授权、审计日志、MCP 仅静态令牌、科目题库目录与隔离、子路径部署、目录/双轨校验、CSV 引号与真实行号、非 UTF-8 提示、整批失败不写入、幂等（含键顺序无关）、重复题不泄露他人题目 ID、角色越权矩阵、分页、附件授权、审核门禁、占位令牌拒绝启动、MCP Host/Origin 白名单、超大请求预拒，以及 MCP stdio/HTTP 实际调用。

## 6. 统一登录、学科授权、审计与备份

### 统一登录

配置 `QB_SSO_UPSTREAM=http://127.0.0.1:5082/api/me` 后，题库把主站会话令牌交给主站身份源确认（结果按令牌哈希缓存 60 秒），教师不再需要逐人发令牌：

- 网关（nginx）负责把主站会话 Cookie 换成 `Authorization: Bearer <会话令牌>`，前端不带令牌也能进。
- **未列入授权表的账号一律是普通教师**，只能上传，不能复核。
- `mustChangePassword` 为真的账号被拒绝，必须先在主站改密。
- **MCP 只接受静态 Agent 令牌**，主站会话不能调用 `/mcp`。

### 复核员按学科授权

授权表 `QB_GRANTS_FILE` 形如 `{ "<主站Staff.Id>": {"role": "reviewer", "subjects": ["math","physics"]} }`，用工具维护：

```bash
node tools/grant.mjs /opt/siyue-question-bank/grants.json <staffId> reviewer math,physics
```

授权学科同时约束：待复核列表、审核动作、题库目录与统计、批次可见性、附件读取。跨学科审核返回 403。

### 审计与备份

- 上传与复核写入 `audit_log` 表；`GET /api/audit?limit=&offset=` 仅复核员可读。
- 备份用 `node tools/backup.mjs <数据目录> <备份目录> [保留天数]`，内部 `VACUUM INTO` 生成一致性快照并清理过期文件，配 systemd timer 每日执行。

## 7. 仍需接入

- 将 SQLite 适配为正式数据库/对象存储，增加版本修订、补题编辑与审核签名。
- Word/PDF/扫描件 OCR 与公式识别不在本框架内；识别结果必须对照原件复核。
- 近似重复目前只预留 `dedupeGroup`，自动查重仅做规范化后的完全重复（已纳入年级、题型、解析与出处），不声称能识别所有同构题。
- 学科目录是结构框架，不代表已内置各版本教材、最新考纲或全学科内容专家审校。

## 8. 独立审核记录

发布前经独立只读审核，发现并修复 7 项阻断级问题：MCP Host/Origin 校验未生效、占位令牌可启动、无限流与并发上限、单题重复提交前端异常、CSV 行号偏移、复核页看不到附件且只显示 50 题、非安全上下文下 `crypto.randomUUID` 缺失。审核还确认无路径穿越、SQL/命令注入、XSS 与硬编码密钥，Agent 无发布权限。
