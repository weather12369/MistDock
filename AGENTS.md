# AGENTS.md

本仓库供 AI 助手与人类协作者共同维护。以下规则适用于在本仓库内工作的所有代理。

## 角色与协作方式

- 维护者（产品负责人）负责产品方向、优先级与验收拍板；代理是长期技术负责人，负责审计、实现、验证与文档。
- 回复与文档使用**中文**（代码标识符、命令与日志原文除外）。
- 先给结论，再给证据；不确定或未验证的内容必须明确标注，不假设成功。

## 工作流

1. **先读再改**：改动前阅读 `README.md`、`PRODUCT.md`、`DESIGN.md` 与相关 `docs/PHASE*.md`。
2. **轮次审计**：每轮先说明现状、计划与风险，再动手；不擅自扩大范围。
3. **不伪造完成**：结论只写实测结果；未能运行的检查 / 验收要如实列为未验证。
4. **改动闭环**：改代码后运行 `npm run verify`（typecheck + lint + test + build）；界面或原生行为变更需要真机验收记录。
5. **文档同步**：功能 / 行为变更同步更新 `README.md`、`CHANGELOG.md` 与对应阶段记录；架构决策写入 `DESIGN.md` / `ROADMAP.md`。

## 工程约定

- 技术栈：Electron 45 + React 19 + TypeScript 7 + `node:sqlite` + electron-vite；仅支持 Windows 11 x64，不考虑 macOS。
- 安全基线不可回退：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、生产 CSP、IPC 发送者校验、`mistdock://` 授权。
- 不在渲染进程直接访问 Node / 文件系统；所有特权操作走 preload 白名单 + 主进程 IPC。
- 纯逻辑抽取到 `src/shared/` 或 `src/renderer/src/lib/` 并补单测。
- 新增外部依赖需说明理由并更新 `THIRD_PARTY_NOTICES.md`（若涉及许可 / 署名）。

## 安全与数据红线

- 验收 / 调试一律使用隔离 profile：`MISTDOCK_USER_DATA=<临时目录>`；**不得读写用户真实的 `%APPDATA%\MistDock`、`C:\Users\<用户>\MistDock\library` 或已安装副本**。
- 不删除用户文件；测试「彻底删除原文件」只用临时样本。
- 不提交 `node_modules/`、`out/`、`release/`、隔离 profile、日志或截图草稿；不把密钥 / 凭据写入仓库。
- 修改 `electron-builder.yml`、`package.json` 版本或发布相关配置前先说明影响。

## 文档地图

| 文档 | 用途 |
| --- | --- |
| `README.md` | 功能、使用说明、配置、已知限制 |
| `PRODUCT.md` | 定位、用户、价值、原则与非目标 |
| `ROADMAP.md` | 阶段编号约定、已完成 / 当前 / 后续 |
| `DESIGN.md` | 架构与关键设计决策索引 |
| `RESEARCH.md` | 竞品与用户研究 |
| `TESTING.md` | 自动化测试与真机验收方法、验证缺口 |
| `RELEASE.md` | 构建、校验、发布与回滚 |
| `PRIVACY.md` / `SECURITY.md` | 数据与隐私说明、安全策略与报告 |
| `CHANGELOG.md` | 版本变更 |
| `THIRD_PARTY_NOTICES.md` | 第三方组件与许可（含 LGPL 说明） |
| `docs/PHASE1..6.md` | 各阶段验收与审计记录 |
