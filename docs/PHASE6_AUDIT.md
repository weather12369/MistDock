# 阶段 6 审计报告：发布候选（发布门禁）

> 审计日期：2026-12-23 · 审计性质：**只读审计**（除本报告外未修改任何代码 / 配置 / 产物）
> 审计对象：`<仓库目录>` 当前工作区
> 结论摘要：**发布门禁未通过（NOT READY）**。产品功能与自动化检查本身健康（typecheck / build / 301 项单测通过，安装包哈希与 README 一致），但版本控制、许可证、发布与隐私治理文档、发布前验证缺口合计 4 类**阻断项**，需产品负责人逐项确认后才可以进入 RC。

---

## 0. 方法论

1. 只读检查仓库文件系统、`src/`、`tests/`、`docs/`、`release/`、根配置文件与打包产物。
2. 实际执行可自动验证的检查（结果见 §2），不引用文档里的历史数字替代当前实测。
3. 功能类结论只写「有记录」与「当前可复核」两类证据，**未复核的直接标注为未验证**，不作成功假设。
4. 交接文档描述的产品状态与仓库现状不一致的，以仓库与实测为准，并单列差异（§1）。

---

## 1. 交接文档描述 vs 仓库真实状态

| 项目 | 交接文档（图片）描述 | 仓库真实状态（2026-12-23 实测） | 判定 |
| --- | --- | --- | --- |
| 文档 | 无 README | `README.md` 存在（393 行），另有 `docs/PHASE1..5.md` 五份验收记录与 76 张截图 | 已领先 |
| 测试 | 14 个测试文件、30 项跳过、143 项单测 | **17 个文件 / 301 项全部通过，0 跳过**（`npx vitest run` 实测） | 已领先 |
| 版本 / 发布 | v0.1.0 alpha，无 Git，无发布包 | `package.json` 0.1.0；**仍无 `.git` 目录**；`release/` 已有 NSIS 安装包 123,046,460 B + `win-unpacked/` | 部分领先 |
| 功能 | 阶段 1 基础桌面壳 + 表单 | 已完成仓库自编号的阶段 1–5：全局长按呼出、液态玻璃（实时背景采集）、拖入拖出、收藏库 / 文件夹 / 搜索 / 排序 / 多选 / 右键菜单 / 灯箱、设置面板、库迁移、Windows 打包安装、快速收藏圆盘（空格+拖拽，含子级外环） | 已领先 |
| 技术栈 | Electron + React + TS + SQLite（待定 Drizzle） | Electron 45 + React 19 + TS 7 + **`node:sqlite`**（无 Drizzle）、`koffi`、`uiohook-napi`、Framer Motion、Tailwind 4 | 一致（SQLite 实现方式不同） |
| 阶段编号 | 阶段 0–10 计划 | 仓库 Phase 1–5 为功能实现阶段，与交接文档的阶段 0–10 不是同一套编号 | 需在 ROADMAP 中统一 |

**含义**：交接文档是一份更早期的状态快照；本报告按仓库当下状态评估「发布候选门禁」，不重复阶段 1–5 的验收工作。

---

## 2. 本次实测结果（2026-12-23）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck` | 通过（exit 0） |
| 单元测试 | `npx vitest run` | **17 文件 / 301 项全部通过**，0 跳过，约 2.05 s |
| 构建 | `npm run build` | 通过（1.84 s），产出 `out/main`、`out/preload`、`out/renderer`（`index.html` + `disc.html`，两页均注入 CSP meta） |
| 生产依赖漏洞 | `npm audit --omit=dev` | `found 0 vulnerabilities`（仅统计生产依赖，网络查询当时可用） |
| 安装包哈希 | `Get-FileHash release/MistDock-0.1.0-Setup-x64.exe` | `EB01A0C9…113851`，123,046,460 B —— 与 README §「图片预览关闭修复」记录一致 |
| app.asar 哈希 | `Get-FileHash release/win-unpacked/resources/app.asar` | `E17EB697…D686C`，1,871,057 B —— 与 README 记录一致 |
| 随包声明 | `release/win-unpacked/resources/THIRD_PARTY_NOTICES.md` | 存在，7,432 B（仓库同名文件同尺寸） |

> 说明：本次未重新执行 `npm run pack` / `npm run dist`，产物一致性以哈希比对 README 记录为依据；也未重新做真机键鼠注入验收，实机验收结论沿用 `docs/PHASE1..5.md` 的记录并标注其未覆盖项（§5）。

---

## 3. 发布门禁核对表

### 3.1 功能与代码质量

| 门禁项 | 状态 | 证据 / 说明 |
| --- | --- | --- |
| 核心功能实现完整（阶段 1–5） | ✅ | `docs/PHASE1..5.md` 验收记录；源码模块齐备（`src/main` 23 个文件、`src/renderer` 34 个文件、`src/shared` 8 个文件） |
| 类型检查通过 | ✅ | 本次实测 exit 0 |
| 单元测试全部通过、无跳过 | ✅ | 本次实测 301/301 |
| 生产构建通过 | ✅ | 本次实测 exit 0 |
| 存在 Lint / 格式检查门禁 | ❌ | 无 ESLint / Prettier / `.editorconfig` 配置，`package.json` 无 `lint` 脚本；交接文档范围包含「测试 / Lint 质量」 |
| 源码中无 TODO / FIXME / 调试残留 | ✅ | `src/`、`tests/` 扫描仅命中 `logger.ts` 一处正常 `console.log` 输出 |
| 无未使用的大文件 / 临时产物入库风险 | ⚠️ | 根目录有一张 8.59 MB 的交接图片（未纳入版本库）；`.cowork-temp/`（自带 gitignore）仍存在；`.scratch/` 已清理 |

### 3.2 版本控制与发布治理

| 门禁项 | 状态 | 说明 |
| --- | --- | --- |
| Git 仓库已初始化并有可追溯提交 | ❌ **阻断** | `Test-Path .git` 为 `False`；当前文件无版本历史，无法打 tag、生成 release 或回溯变更 |
| `LICENSE` 文件与开源许可确定 | ❌ **阻断** | 根目录无 `LICENSE`；`package.json` 为 `"license": "UNLICENSED"`；`README` 与交接计划目标为开源（MIT/Apache-2.0/BSD 三选一待负责人决定） |
| 第三方许可合规 | ⚠️ | `THIRD_PARTY_NOTICES.md` 已随包；其中 `uiohook-napi` 内含 **LGPL-3.0-or-later** 的 `libuiohook` 预编译二进制，对外分发前需负责人确认义务（提供许可文本与源码获取方式） |
| CHANGELOG | ❌ | 不存在；版本 0.1.0 无发布说明 |
| RELEASE / 发布流程文档 | ❌ | 不存在（构建、签名、产物校验、回滚） |
| PRIVACY 隐私说明 | ❌ | 不存在；产品会读取用户文件路径 / 原文件、保存收藏库索引与缩略图，并请求屏幕捕获用于液态玻璃，需要明确说明 |
| SECURITY 漏洞报告渠道 | ❌ | 不存在 |
| CONTRIBUTING / 行为准则 | ❌ | 不存在（阶段 10 开源前置） |
| 产品 / 路线 / 设计 / 研究文档 | ❌ | `PRODUCT.md`、`ROADMAP.md`、`DESIGN.md`、`RESEARCH.md`、`TESTING.md`、`AGENTS.md` 均不存在；现有信息分散在 README 与 5 份阶段记录中 |
| 版本号与产物一致 | ✅ | `package.json` 0.1.0 = 安装包文件名 `MistDock-0.1.0-Setup-x64.exe` = 运行期 `version` |
| `package.json` 元数据准确 | ⚠️ | `description` 仍为阶段 1 文案「A liquid-glass inspiration dock summoned by holding a global shortcut.」，未提收藏库与快速收藏圆盘；`author` 仅写「MistDock」，无 `repository` 字段 |

### 3.3 安全与隐私基线（代码审阅）

| 项目 | 状态 | 证据 |
| --- | --- | --- |
| 渲染进程隔离 | ✅ | 两个窗口（`window.ts:674`、`disc.ts:305`）均为 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true` |
| Preload 最小暴露面 | ✅ | `src/preload/index.ts` 仅通过 `contextBridge.exposeInMainWorld('mistdock', api)` 暴露白名单方法；`getPathForFile` 包在 try/catch 内 |
| 生产 CSP | ✅ | `electron.vite.config.ts` 为构建注入 `default-src 'self'`、`script-src 'self'`、`object-src 'none'`、`frame-src 'none'` 等；已确认 `out/renderer/index.html` 与 `disc.html` 均含 CSP meta（仅在 build 生效，dev 不注入，属已知取舍） |
| 导航与外链限制 | ✅ | 两窗口均 `setWindowOpenHandler(() => ({ action: 'deny' }))`，`will-navigate` 拦截非当前 URL |
| IPC 发送者校验 | ✅ | `library/service.ts` 所有 `ipcMain.handle/on` 均先校验 `windowManager.isTrustedSender(event)`；`settings.ts`、`window.ts` 同类校验（`event.sender === this.win.webContents`） |
| 自定义协议访问控制 | ✅ | `mistdock://` 仅服务 UUID 索引到的条目；仅图片类可读全图，其余 415；校验 `initiatorOrigin`；`resolveLibraryRelPath` 拒绝 `..` / 绝对路径 / 盘符逃逸 |
| 路径与文件边界 | ✅ | `layout.ts` 的 `isPathInside` / `resolveLibraryRelPath` 防目录穿越；引用项拖出 / 打开仅指向库内记录 |
| 网络请求范围 | ✅ | 源码中仅 `webImage.ts` 对 http(s) 图片地址发起 `net.fetch`（`credentials: 'omit'`、60 MB 上限、超时、类型校验）；无遥测 / 自动更新 / 统计上报代码 |
| 屏幕采集权限 | ⚠️ 残余 | `session.setDisplayMediaRequestHandler` 全局注册，返回面板所在屏幕采集源；仅本应用两窗口可调用且页面无远程内容，风险低，但未设置 `setPermissionRequestHandler` 统一拒绝其它权限请求 |
| 数据最小化 | ℹ️ | 配置在 `%APPDATA%\MistDock`；日志经 `MISTDOCK_USER_DATA` 可隔离；未发现日志中打印文件内容或密钥 |
| 签名 / 分发可信度 | ❌ 阻断（对外分发） | 安装包与 `MistDock.exe` 未签名；对外发布可能被 SmartScreen 拦截，需证书或明确告知用户 |

### 3.4 打包与产物

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 免安装目录 | ✅ | `release/win-unpacked/MistDock.exe` + `resources/app.asar`（1,871,057 B）+ `THIRD_PARTY_NOTICES.md` 存在 |
| NSIS 安装包 | ✅ | `MistDock-0.1.0-Setup-x64.exe` 123,046,460 B，哈希与 README 一致；`.blockmap` 为副产物 |
| 原生模块 | ✅（记录） | `uiohook-napi`、`koffi`、`node-gyp-build` 已配置 `asarUnpack`；PHASE5 §4 记录免安装版 / 安装版均加载成功 |
| 未签名 | ⚠️ | 已记录，`npm run dist` 日志提示跳过签名 |
| 自动更新 | ❌（范围外） | 未接 `electron-updater`，README 已明确 |
| 已安装副本与仓库产物版本 | ⚠️ | README / PHASE5 记录：用户本机 `%LOCALAPPDATA%\Programs\MistDock` 的已安装副本早于最新重建（图片预览修复版），需重装才会生效 |

---

## 4. 与交接文档范围逐项对照（发布前需补齐 / 决策）

| 交接文档要求 | 现状 | 缺口 |
| --- | --- | --- |
| 阶段 6：发布候选 / 发布门禁 | 本次完成只读审计 | 需负责人确认后进入 RC 准备 |
| 产出 `docs/PHASE6_AUDIT.md` | ✅ 本文件 | — |
| 建立文档：`PRODUCT.md`、`ROADMAP.md`、`DESIGN.md`、`RESEARCH.md`、`TESTING.md`、`PRIVACY.md`、`RELEASE.md`、`CHANGELOG.md` | ❌ 均未建立 | 8 份文档 |
| 更新 `AGENTS.md` | ❌ 不存在 | 1 份 |
| `LICENSE`（MIT / Apache-2.0 / BSD 待定） | ❌ 未定 | 需产品负责人选型并确认 LGPL 合规策略 |
| Git 初始化、首次提交、v0.1.0 tag | ❌ 未做 | 需负责人确认提交策略（`.gitignore` 需补 `.cowork-temp/` 等；`release/`、`out/` 已忽略） |
| 测试 / Lint 门禁 | 测试 ✅；Lint ❌ | 需决定是否引入 ESLint（交接文档范围含 Lint 质量） |

---

## 5. 验证缺口（已知未实测项，汇总自 PHASE1–5 记录）

以下均为**历史记录中明确未实测**的项目，不能在发布说明中宣称已验证：

1. 真实物理键盘长按的自动重复行为（现有验证均为 `keybd_event` / 低层注入）。
2. 桌面图标（`Progman` / `WorkerW`）拖拽触发圆盘。
3. 多显示器 / 混合 DPI 环境（本机单屏 150%）；跨屏背景采集切换。
4. 真实 Figma / AI 工具作为拖出目标（以 Electron DropLab 与资源管理器替代）。
5. 安装向导图形界面全程点击流程；「为所有用户安装」；**升级覆盖安装**；arm64。
6. 回收站还原（仅确认 `shell.trashItem` 使文件离开原目录）。
7. 大规模库（数万项）搜索 / 滚动性能；阶段 4 性能基准为 1200 项单屏环境。
8. `prefers-reduced-motion` 下 Framer Motion 弹簧仍播放（PHASE5 §3.8 记录）。
9. 迁移失败回滚（磁盘写满 / 权限不足）仅单测覆盖。
10. 面板可见时自身被排除在录屏 / 截图之外（`WDA_EXCLUDEFROMCAPTURE`），属设计后果，需在发布说明 / PRIVACY 中告知用户。

---

## 6. 文档一致性发现（低风险，可在 RC 前顺手修正）

| 位置 | 问题 |
| --- | --- |
| `README.md` 末行「开发模式 vs 打包版」 | 写「安装包 / 免安装目录中显示…「阶段 4」」，而源码 `GlassPanel.tsx:142`、`SettingsPanel.tsx:723` 实际为「阶段 5」 |
| `README.md` 阶段 5 段 | 5B 段写「Vitest 16 个文件 277 项」，为当时快照，现为 17 / 301；属历史记录，可在文首注明「以下各阶段数字为当时快照」 |
| `package.json` `description` | 仍为阶段 1 文案，未覆盖收藏库与快速收藏圆盘 |
| `docs/` 组织 | 图片预览关闭修复记录在 `docs/PHASE3.md` §11，而 README 放在「阶段 5 后修复」段下，索引分散 |
| 阶段编号 | 交接文档「阶段 0–10」与仓库 `PHASE1..5` 编号体系并存且含义不同，需在 `ROADMAP.md` 统一说明 |

---

## 7. 门禁结论与建议的下一步（等待负责人确认）

**结论：阶段 6 审计完成；发布门禁当前未通过（NOT READY）。产品代码与构建健康，阻断项集中在「治理与发布准备」，不是功能缺陷。**

阻断项（对外发布 / 开源 v0.1.0 前必须解决）：

1. **版本控制**：初始化 Git、整理 `.gitignore`、形成首个可追溯提交与 `v0.1.0` tag。
2. **许可证**：选定项目许可证（MIT / Apache-2.0 / BSD）；确认 `uiohook-napi` 内含 LGPL-3.0-or-later `libuiohook` 的分发义务（保留声明与许可文本、源码获取方式）。
3. **发布治理文档**：`CHANGELOG.md`、`RELEASE.md`、`PRIVACY.md`、`SECURITY.md`（及 `CONTRIBUTING.md`）；补齐 `PRODUCT.md`、`ROADMAP.md`、`DESIGN.md`、`RESEARCH.md`、`TESTING.md`、`AGENTS.md`。
4. **发布前验证补口**：至少完成真实物理键盘长按、升级覆盖安装、安装向导全程点击、多显示器一项；否则在 `RELEASE.md` 与发布说明中如实列为「未验证」。

建议但非阻断（可在 RC 阶段处理）：

- 引入 Lint（ESLint）并把 `typecheck + lint + test + build` 固化为发布前检查清单。
- 清理根目录交接图片、`.cowork-temp/`；修正 `package.json` 描述与 `README` 的「阶段 4」笔误。
- 对外分发前决定是否签名（无证书则明确告知 SmartScreen 风险）。

**按交接文档要求：本轮未修改任何代码，等待负责人对以下事项拍板后再进入阶段 6 实施：**

- [x] 是否同意本审计结论与阻断项清单 —— 负责人确认「交给你了」，授权按审计建议实施（2026-12-23）
- [x] 许可证选型：**MIT**（版权人 `MistDock Contributors`）；LGPL 依赖按 `THIRD_PARTY_NOTICES.md` 保留声明与许可文本、提供源码获取方式处理
- [x] 授权初始化 Git 并做首个提交 / `v0.1.0` tag
- [x] 下一步：先补齐治理文档与版本控制，真机验证缺口保持如实披露

---

## 8. 整改记录（2026-12-23，审计后执行）

本节记录审计结论落地情况；**未改动任何 `src/` 业务代码**（仅 `package.json` 元数据、`.gitignore`、文档与 Git 仓库）。

| 审计项 | 处理 | 状态 |
| --- | --- | --- |
| 无 Git 仓库 | `git init`，整理 `.gitignore`（补 `.cowork-temp/`、`tmp/`、`.env*` 等），交接图片不纳入版本库；首个提交 + `v0.1.0` tag | ✅ 已关闭 |
| 无 LICENSE / `UNLICENSED` | 新增 MIT `LICENSE`；`package.json` `license: MIT`、更新 `description`、`author: MistDock Contributors` | ✅ 已关闭 |
| 缺 CHANGELOG / RELEASE / PRIVACY / SECURITY | 新增 `CHANGELOG.md`、`RELEASE.md`、`docs/PRIVACY.md`、`SECURITY.md`（另加 `CONTRIBUTING.md`） | ✅ 已关闭 |
| 缺 PRODUCT / ROADMAP / DESIGN / RESEARCH / TESTING / AGENTS | 新增 `PRODUCT.md`、`ROADMAP.md`（统一两套阶段编号）、`DESIGN.md`、`RESEARCH.md`、`TESTING.md`、`AGENTS.md` | ✅ 已关闭 |
| README「阶段 4」笔误 | 修正为「阶段 5」；文首加入阶段 6 状态与文档索引；环境要求补充许可证说明 | ✅ 已关闭 |
| Lint 门禁缺失 | 引入 oxlint（`npm run lint`，correctness=error / suspicious=warn，0 error）；因 `typescript-eslint` 不支持 TypeScript 7 未采用 ESLint。新增 `npm run verify` 串联 typecheck + lint + test + build，并新增 GitHub Actions CI 与 Issue / PR 模板。顺带修复两处测试断言与临时目录清理竞态（`ENOTEMPTY` 偶发） | ✅ 已关闭 |
| 未签名 / 无自动更新 | 保持现状并在 `RELEASE.md`、`PRIVACY.md`、`SECURITY.md` 与 CHANGELOG 中如实披露 | ⚠️ 已披露，待决定 |
| 真机验证缺口（§5 十项） | 本轮未做真机验收；已在 `TESTING.md` §3、`RELEASE.md` §4 与 `CHANGELOG.md` 如实列出 | ⚠️ 待补 / 披露 |
| 根目录交接图片、`.cowork-temp/` | 不进入版本库（`.gitignore` 与本地排除规则） | ✅ 已关闭 |

**整改后门禁结论**：治理类阻断项已关闭；**发布门禁转为「有条件通过」**——可生成 RC 与 GitHub 预发布，但对外正式发布前仍需完成或披露真机验证缺口，并就签名 / 自动更新做出决定。
