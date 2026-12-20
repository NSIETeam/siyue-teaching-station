# 教研工作台前端

这是思跃该模块的维护仓库。初始提交为 **2026-12-13 对照正式站版本 `20261212-231829-unified-v1-writer` 导出的可公开源码基线**，不是整台服务器备份。

- 源码公开，仅限非商业用途；禁止未经许可商用，见 [LICENSE](LICENSE)。第三方许可继续有效。
- 生产配置、凭据、挂载、题库和题图数据包、学生数据、数据库快照、安装包及其他私有制品不放 GitHub。部署时由可信发布侧保留并校验对应版本。
- GitHub push、合并和仓库中的脚本都不会直接发布正式站。管理员显式指定模块和提交 SHA，再走审查、构建和发布门禁。
- 独立仓库是代码所有权边界，不表示当前共享 .NET API/Worker、数据库或前端依赖可以独立重启或随意跨版本搭配。

## 四季数学讲义试点

[课程证据链说明](curriculum/README.md) · [实施 Issue](issues/课程证据链.md)。本仓维护 `seasonal/` 静态页面和公开证据包；目录、历史裁片、教师大纲和生产配置继续由受信任的运行环境管理。

## 讲义工厂 v0.2 试点

[Issue 看板](issues/讲义工厂.md)。流程与六步口径见 [HF-01](issues/HF-01.md)；首轮以沪科版八年级全一册「运动的世界」试跑，教材版次与题目许可按实际资料复核。

## 全学科讲义工作室（外部贡献）

[HF-11](issues/HF-11.md)。`skills/k12-handout-studio/` 收录 [@ads4349](https://github.com/ads4349) 提供的讲义制作技能包：一个主 Skill、五份规则、四个自动化工具，覆盖小学至高中各科的建库、双轨选材、课程编排、师生双版制作与讲义复核。教师任务单、开课表单与手册在 `docs/handout-studio/`；济南五科（1914 条）与初中物理（367 条）考点清单在 `curriculum/exam-points/`。

技能包按 Codex 格式制作，**WorkBuddy 直接导入兼容性尚未验证**；四个脚本在 Windows 下的实跑未验证；未内置全学科全版本教材知识库，学科内容正确性仍需结合原件复核。收录不代表上线或教研签核。

## 多学科题库教师 / Agent 上传框架

[`question-bank/`](question-bank/) 提供独立运行的参考实现：统一全学科题目 Schema，沿用知识/题型双轨难度、共用材料组、教材出处与授权规则；教师可用 CSV、JSON 或单题表单上传，Agent 可通过 MCP stdio 或 Streamable HTTP 上传。两条通道共用校验、完全重复检查、幂等批次和“待补全 → 待复核 → 已通过/已退回”状态，Agent 无直接发布权限。

题库按「学段 + 学科」逐个建立（`GET /api/banks`），教师先选题库再上传，学科与学段随即锁定，避免串库。站点入口页为 [`question-banks.html`](question-banks.html)，协作者资料下载页为 [`teaching-resources.html`](teaching-resources.html)。

运行、教师操作、WorkBuddy MCP 配置和安全边界见 [题库框架说明](question-bank/README.md)。该目录是待接入正式账号与存储的框架，不代表教研室正式站已上线。
