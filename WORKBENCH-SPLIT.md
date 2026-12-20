# 工作台外壳（原 siyue-print-workbench 拆分）

本目录来自原独立仓库 `siyue-print-workbench`（提交 `47fe14f`）的拆分。
拆分时间：2026-12-20。

## 原仓库是什么

`siyue-print-workbench` 名为"打印工作台前端"，实际是**思跃工作台的统一外壳**——
同一套代码按 URL 路径切换两套导航，同时服务错题打印站和教研室：

| 模式 | 路径 | 导航项 |
|---|---|---|
| 错题打印 | `/miniapp/workbench/` | 错题打印、我的讲义、WorkBuddy 接入 |
| 教研室 | `/miniapp/workbench-next/` | 返回教研室、讲义库、共享讲义目录、原题与知识点组题、讲义审核 |

页面顶部品牌区随之切换显示"思跃工作台"或"教研室"。

## 为什么拆分

按站点归属管理代码，让「错题打印站」与「教研室」各自成为完整仓库，
不再依赖一个跨站的外壳仓库。

## 拆分规则

原仓库 83 个文件中，4 个为仓库元文件（`.gitignore`、`LICENSE`、`README.md`、`BASELINE.json`），
其余 **79 个业务文件全部落地，无遗漏**：

| 归属 | 文件数 | 内容 |
|---|---|---|
| 共用骨架 | 17 | `app.js`、`core.mjs`、`context.mjs`、`platform-shell.mjs`、`workspace-routes.mjs`、`index.html`、`style.css`、`regions.mjs`、`download.mjs`、`platform-auth.mjs`、`platform-inbox.mjs`、`platform-clients/`、`js/annotate.js` 等 |
| 通用工具 | 25 | `ml-*.mjs`（PDF/DOCX/图片导出）、`draft-preview`、`export-styles`、`review-desk`、`usage-posters`、`workbuddy.*` 等 |
| **错题打印站独有** | 12 | `bookshelf.*`、`book-reader.*`、`book-page-split.*`、`print-drop.mjs`、`printers.mjs`、`queue-estimate.mjs`、`shelf-preview.mjs`、`printing-theme.css` |
| **教研室独有** | 25 | `handout-*`、`material-*`、`module-*`、`course-*`、`central-*`、`lecture-preview.*`、`library-workspace.*` |

拆分后校验：121 份拷贝逐文件比对内容**全部一致**。

## ⚠️ 重要：这是两份独立副本

拆分采用**复制**而非移动，因此错题打印站与教研室各有一份共用骨架和通用工具。

- 修改共用代码时，**两站需要各自改一次**，不会自动同步
- 建议后续将共用部分抽为独立 npm 包或共享子模块，避免双份维护
- 原 `siyue-print-workbench` 仓库已保留，可作为拆分前的完整参考

## 目录位置

| 站 | 目录 |
|---|---|
| 错题打印站 | `web/`（在 `siyue-wrong-print` 仓库内） |
| 教研室 | `web/`（在 `siyue-teaching-workbench` 仓库内） |
