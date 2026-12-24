# MistDock

**简体中文** | [English](README.en.md)

**把灵感临时停靠在屏幕上的液态玻璃收藏夹。**

按住全局快捷键呼出面板，拖入图片与文件，用文件夹、搜索、排序、多选与右键菜单整理，再直接拖进 Figma、AI 工具、浏览器或资源管理器；松开快捷键即收起。另附「空格 + 拖拽」的快速收藏圆盘，在资源管理器里直接把文件放进收藏夹的某个文件夹。

> **English**: MistDock is a local-first, glassmorphic inspiration dock for Windows 11. Hold a global hotkey to summon a floating panel, drop in images and files, organize them with folders and search, then drag them out to any app. A radial "quick collect" disc lets you file Explorer/desktop files with Space + drag.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows 11 x64](https://img.shields.io/badge/Platform-Windows%2011%20x64-0078D4.svg)](#下载与安装)
[![Version: v0.1.0](https://img.shields.io/badge/Version-v0.1.0-6C63FF.svg)](CHANGELOG.md)
[![Status: unsigned preview](https://img.shields.io/badge/Status-unsigned%20preview-orange.svg)](#当前限制与后续阶段)

![MistDock 液态玻璃面板（亮色 · 65% 透明度）](docs/screenshots/phase4-glass-light-65.jpg)

## 这是什么

MistDock 是一个常驻系统托盘的 Windows 11 桌面工具，面向经常在浏览器、资源管理器与设计工具之间搬运参考图和素材的视觉创作者：

- **收得快**：按住全局快捷键（默认 `Ctrl + Shift + Space`）呼出液态玻璃面板，松开即收起；拖入即收藏；在资源管理器里「空格 + 拖拽」用圆盘直接归档。
- **找得到**：文件夹层级、全库模糊搜索、6 种排序、多选、内联重命名、移动 / 复制、灯箱预览。
- **用得上**：从面板把收藏项拖进其他应用或文件夹；引用模式不动原文件，复制模式保留库内副本。
- **不打扰**：无账号、无遥测、本地存储；面板隐藏后停止采集、轮询与重绘（空闲约 0% CPU）。

> 定位说明：v0.1.0 是本地收藏与整理工具，**尚未接入 AI 能力**（AI 相关能力在 [ROADMAP.md](ROADMAP.md) 的长期方向中）；仅支持 Windows 11 x64。

## 功能亮点

| 能力 | 说明 |
| --- | --- |
| **全局长按呼出** | 默认 `Ctrl + Shift + Space`，按住超过阈值（默认 180 ms）显示、松开隐藏；可在设置中重新录制快捷键、调整阈值。 |
| **液态玻璃窗口** | 默认 `backdrop-glass` 模式：实时采集并模糊面板背后的桌面；圆角 12–40 px、透明度 25%–100%、模糊 0–60 px 实时可调；采集不可用时自动回退为半透明面板。 |
| **收藏库** | 拖入文件默认**引用**（只记录路径），可切换**复制**（库内副本）；浏览器 / 远程图片自动下载（单张上限 60 MB）；按路径、URL、字节内容去重。 |
| **整理与检索** | 嵌套文件夹、面包屑、跨全库模糊搜索、6 种排序、单击 / `Ctrl` / `Shift` 多选、右键菜单、内联重命名（同名自动编号）、移动 / 复制、回收站彻底删除。 |
| **图片灯箱** | 在面板内预览全分辨率原图，`←` / `→` 翻页，`Esc` 关闭。 |
| **真实拖出** | 把卡片拖出面板即交接为系统文件拖拽，可拖进资源管理器、浏览器、Figma 等接受文件拖放的应用；长按呼出期间直接拖出也生效。 |
| **快速收藏圆盘** | 在资源管理器 / 桌面先按住空格再拖动文件，光标处弹出扇区圆盘，拖到扇区松手即入库；支持子文件夹外圈、滚轮 / `Tab` 翻页，可在设置中关闭。 |
| **Windows 打包** | `npm run pack` 生成免安装目录，`npm run dist` 生成 NSIS 安装包（中文向导、默认仅当前用户、可改目录）。 |

## 界面预览

| 收藏库（网格视图） | 图片灯箱 |
| --- | --- |
| ![收藏库](docs/screenshots/phase4-home.jpg) | ![灯箱](docs/screenshots/phase4-lightbox.jpg) |
| **拖动到文件夹（移动 / Ctrl 复制）** | **设置面板（快捷键、外观与行为）** |
| ![拖动移动](docs/screenshots/phase4-drag-move.jpg) | ![设置面板](docs/screenshots/phase4-settings.jpg) |
| **快速收藏圆盘：子文件夹外圈** | **圆盘暗色主题** |
| ![圆盘子环](docs/screenshots/phase5-5c-sub-hover.jpg) | ![暗色圆盘](docs/screenshots/phase5-5c-dark-sub-hover.jpg) |

> 截图来自隔离 profile 下的测试收藏库与合成测试素材，不含真实用户数据；更多阶段截图见 [docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE5.md](docs/PHASE5.md)。

## 下载与安装

**系统要求：Windows 11 x64**（仅支持 Windows）。

1. 打开 [Releases](../../releases/latest)，下载 `MistDock-0.1.0-Setup-x64.exe`（NSIS 安装包，中文向导，默认仅安装到当前用户）。
2. 运行安装包。当前版本**未签名**，Windows SmartScreen 可能提示「未知发布者」，选择「更多信息 → 仍要运行」即可。
3. 也可以从源码构建免安装目录：`npm run pack`，产物在 `release/win-unpacked/`（`release/`、`out/` 不提交进仓库）。

v0.1.0 产物大小与 SHA-256 见 [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md)；完整发布流程见 [RELEASE.md](RELEASE.md)。

## 快速开始（从源码运行）

环境：Windows 11、Node.js ≥ 22。

```powershell
npm install
npm run dev
```

- `npm install` 如未下载 Electron 二进制，`postinstall` 会通过 `ELECTRON_MIRROR`（默认 npmmirror）补下；也可单独执行 `npm run ensure:electron`。
- `npm run dev` 启动开发版（electron-vite，渲染进程热更新），MistDock 常驻托盘；长按快捷键或单击托盘图标呼出。
- 验收 / 调试请使用隔离 profile，避免触碰真实配置与收藏库：

```powershell
$env:MISTDOCK_USER_DATA = "$env:TEMP\mistdock-qa-profile"
```

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发版（electron-vite） |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | oxlint 静态检查 |
| `npm test` | Vitest 单元测试（17 个文件 / 301 项） |
| `npm run build` | 构建到 `out/` |
| `npm run verify` | typecheck → lint → test → build |
| `npm run pack` / `npm run dist` | 打包免安装目录 / NSIS 安装包到 `release/` |
| `npm run icons` | 重新生成 `resources/` 图标与 `build/icon.ico` |

> 首次打包需要下载 NSIS / 7zip 工具；访问 GitHub 超时时可设置镜像：
> `$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'`。

## 使用指南

### 呼出、窗口与外观

| 操作 | 行为 |
| --- | --- |
| 按住快捷键（默认 `Ctrl + Shift + Space`）≥ 长按阈值 | 显示面板（未固定），松开即隐藏；短于阈值不显示 |
| 图钉按钮 | 固定 / 取消固定；取消固定且未按住快捷键时立即收起 |
| `Esc` / 关闭按钮 / 点击窗口外部（失焦） | 按设置隐藏并取消固定（两项均可在设置中关闭） |
| 拖动标题栏 / 拖动 8 个边角 | 移动 / 缩放窗口并记忆；也可在设置中直接输入宽高 |
| 托盘菜单 | 显示收藏夹 / 重置窗口位置与大小 / 退出 |
| 标题栏按钮 | 切换网格 / 列表视图、打开设置面板 |

### 收藏库与整理

| 操作 | 行为 |
| --- | --- |
| 从资源管理器 / 浏览器拖文件或图片到面板空白处 | 收藏到**当前文件夹**（默认引用；可切复制模式；网页图片自动下载） |
| 把外部文件拖到文件夹卡片 / 面包屑上 | 直接收藏到该文件夹 / 面包屑位置 |
| 双击文件夹卡片 / 点击面包屑 | 进入文件夹 / 返回任意上级 |
| 搜索框输入 | 全库模糊搜索名称与扩展名（空格分词）；`Esc` 先清空搜索词，再按才隐藏面板 |
| 排序下拉 | 6 种排序；文件夹始终在前 |
| 单击 / `Ctrl + 单击` / `Shift + 单击` | 选中 / 切换选中 / 范围选择 |
| 双击图片 / 右键「预览图片」 | 打开灯箱，`←` / `→` 翻页，`Esc` 关闭 |
| `F2` / 右键「重命名」 | 内联重命名；引用项只改显示名，复制 / 下载项同步改库内文件；同名自动编号 |
| 按住卡片拖动 ≥ 6 px 到文件夹 / 面包屑 | 移动；按住 `Ctrl` 拖动为复制；拖动中 `Esc` 取消 |
| 把卡片拖出面板 | 交接为系统文件拖拽，可拖进 Figma、AI 工具、浏览器或资源管理器文件夹 |
| 右键「删除」/「彻底删除原文件…」 | 删除只移除收藏索引；「彻底删除原文件」仅引用项可用，确认后移入系统回收站 |

### 快速收藏圆盘

灵感来自开源项目 [Filee](https://github.com/KnifeLemon/Filee)（MIT），圆盘几何与指针交互规则移植为 TypeScript；第三方署名与许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

- **触发**：资源管理器或桌面在前台、面板不可见，**左键按下时空格已按住**，拖动超过 6 px 后在光标处进入等待，资源管理器拖入文件后显示 600×600 透明圆盘。
- **分页**：每页「收藏库（根）+ 7 个顶层文件夹」，按固定顺序排列；多于 1 页时滚轮向下 / `Tab` 下一页，滚轮向上 / `Shift + Tab` 上一页并循环。
- **子级外圈**：可展开的文件夹扇区外缘有小尖角标记；悬停 160 ms 或朝外移 ≥ 10 px 展开一层直接子文件夹。普通子扇区为浅色磨砂，悬停变为强调色；全部子级展开、不折叠成「+N」。
- **入库与结果**：在扇区松手后复用面板的拖入管线（引用 / 复制 / 去重），结果胶囊显示「已放入「X」/ N 项」「已在收藏中 / N 项」或失败提示；面板可见时同步刷新。
- **取消**：在内孔或圆环外松手取消；拖动中松开空格或按 `Esc` 立即隐藏圆盘，并让资源管理器继续 / 取消自己的拖拽。
- **设置开关**：设置 → 行为 →「空格拖动快速收藏」（默认开）；关闭时立即结束手势并停止全局输入钩子。

### 设置面板

| 设置 | 取值与生效方式 |
| --- | --- |
| 全局快捷键 | 「重新录制」后按「修饰键 + 普通键」；立即重新注册，冲突时保留原快捷键并提示 |
| 长按阈值 | 40–1000 ms（步进 10），松手即生效 |
| 窗口宽高 | 最小 640×440，步进 40 px 或输入数字后回车 |
| 显示位置 | 跟随光标（按屏幕记忆）/ 记住上次位置 |
| 圆角 / 透明度 / 模糊强度 | 12–40 px / 25%–100%（步进 5%）/ 0–60 px，实时生效 |
| 按 Esc 隐藏 / 点击面板外部时隐藏 | 开关，立即生效 |
| 开机启动 | 写 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 并回读校验；安装版指向 `MistDock.exe` |
| 空格拖动快速收藏 | 快速收藏圆盘总开关；关闭即停止全局输入钩子 |
| 存储模式 / 迁移收藏库… | 只影响之后的拖入；迁移会复制整库并校验后切换，旧目录保留，失败自动回滚 |

> 已知系统限制：长按 `Ctrl + Shift + Space` 期间再按 `Esc` 会触发 Windows 保留的 `Ctrl + Shift + Esc`（任务管理器），系统层面无法拦截；松手即可收起面板。窗口固定后 `Esc` 需要面板拥有焦点。

## 技术栈与架构

| 层 | 技术 |
| --- | --- |
| 桌面壳 | Electron 45（`contextIsolation` + `sandbox`，无 `nodeIntegration`） |
| 界面 | React 19、TypeScript 7、Tailwind CSS 4、Framer Motion 15、lucide-react |
| 构建与打包 | electron-vite 6、Vite 8、electron-builder 26（Windows x64 / NSIS） |
| 数据 | Node 内置 `node:sqlite`（WAL、schema v2、升级前备份 `library.db.bak-v1`） |
| 原生能力 | `koffi`（`GetAsyncKeyState` 长按松开轮询、`SetWindowPos` 置顶守卫等）、`uiohook-napi`（全局低层输入钩子） |
| 测试与检查 | Vitest 5、oxlint、GitHub Actions CI |

- **进程结构**：主进程负责窗口、快捷键、圆盘手势、收藏库、设置与托盘；preload 通过 `contextBridge` 暴露白名单 `window.mistdock`；渲染进程包含面板与快速收藏圆盘两个页面。
- **液态玻璃**：`setContentProtection(true)` 把面板自身排除出屏幕采集，主进程 `setDisplayMediaRequestHandler` 提供面板所在屏幕的采集源，渲染进程在面板内实时模糊；失败时回退为半透明面板。
- **收藏库**：引用 / 复制两种存储，懒生成三级回退缩略图，`mistdock://` 协议按条目授权，只读图片与缩略图。
- **安全基线**：生产 CSP、导航拦截、IPC 发送者校验、协议 origin 与条目 UUID 校验；详见 [SECURITY.md](SECURITY.md) 与 [DESIGN.md](DESIGN.md)。

## 项目结构

```text
src/
  shared/      主进程与渲染进程共享：常量、类型、快捷键、收藏库校验、拖入解析、IPC 契约
  main/        主进程：窗口与玻璃、长按与原生按键、圆盘手势、收藏库、设置、托盘、日志
  preload/     contextBridge 安全桥接（window.mistdock）
  renderer/    两个页面：面板（App）与快速收藏圆盘（disc）
tests/         Vitest 单元测试（17 个文件 / 301 项）
scripts/       图标生成、Electron 补下与真机验收辅助脚本
docs/          PHASE1–6 验收与审计记录、隐私说明、发布说明、截图
resources/     托盘图标与应用图标
build/         electron-builder 使用的 icon.ico（由 npm run icons 生成）
.github/       CI 工作流与 Issue / PR 模板
```

更完整的模块说明见 [DESIGN.md](DESIGN.md) 与旧版结构说明（[docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE5.md](docs/PHASE5.md)）。

## 文档

| 文档 | 内容 |
| --- | --- |
| [PRODUCT.md](PRODUCT.md) | 产品定位、目标用户、核心价值、原则与非目标 |
| [ROADMAP.md](ROADMAP.md) | 阶段编号约定、已完成 / 当前 / 后续 |
| [DESIGN.md](DESIGN.md) | 架构与关键设计决策索引 |
| [RESEARCH.md](RESEARCH.md) | 竞品与用户研究（含 2026-12-23 官网核实要点） |
| [TESTING.md](TESTING.md) | 自动化测试与真机验收方法、验证缺口 |
| [RELEASE.md](RELEASE.md) | 构建、校验、发布与回滚 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更 |
| [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md) | v0.1.0 发布说明、产物大小与 SHA-256 |
| [docs/RELEASE_NOTES_v0.1.0.en.md](docs/RELEASE_NOTES_v0.1.0.en.md) | v0.1.0 release notes (English) |
| [docs/PHASE1.md](docs/PHASE1.md) – [docs/PHASE5.md](docs/PHASE5.md) | 各阶段实现与验收记录（含截图） |
| [docs/PHASE6_AUDIT.md](docs/PHASE6_AUDIT.md) | 发布门禁审计与验证缺口 |
| [docs/PRIVACY.md](docs/PRIVACY.md) / [SECURITY.md](SECURITY.md) | 数据与隐私说明 / 安全策略 |
| [CONTRIBUTING.md](CONTRIBUTING.md) / [AGENTS.md](AGENTS.md) | 参与贡献 / 仓库协作约定 |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | 第三方组件与许可（含 LGPL 说明） |
| [docs/PUBLISHING.md](docs/PUBLISHING.md) | 首次发布到 GitHub 的检查清单与步骤 |

## 测试与验证

- **自动化基线**（2026-12-24 复跑）：`npm run verify` 通过 —— typecheck、oxlint（0 error）、**17 个测试文件 / 301 项单元测试全部通过**、生产构建通过。
- **CI**：`.github/workflows/ci.yml` 在 push / PR 时于 `windows-latest` 执行 typecheck → lint → test → build（首次推送到 GitHub 后才会实际运行）。
- **真机验收**：使用隔离 profile，通过真实键鼠注入与低层输入钩子验证长按呼出、拖入 / 拖出、设置、圆盘 5A–5D、静默安装 / 卸载等；记录见 [docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE5.md](docs/PHASE5.md)，发布门禁审计见 [docs/PHASE6_AUDIT.md](docs/PHASE6_AUDIT.md)。
- **未验证清单**：见下方「当前限制与后续阶段」与 [TESTING.md](TESTING.md) §3；发布说明中不得把这些项目写成已验证。

## 当前限制与后续阶段

- **仅支持 Windows 11 x64**；安装包**未签名**，可能触发 SmartScreen 提示；未接自动更新。
- **液态玻璃依赖屏幕采集**：面板自身通过 `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` 排除在采集之外，因此面板可见时**不会出现在录屏、截图或屏幕共享中**；采集不可用或中断时自动回退为半透明面板（状态栏显示「半透明回退」）。面板可见期间默认以 720p 级 / 15 fps 采集并实时模糊（本机可见空闲时主进程 + GPU + 渲染进程合计约占单核 13%）。
- **`Esc` 与长按快捷键**：长按 `Ctrl + Shift + Space` 期间按 `Esc` 属系统保留的 `Ctrl + Shift + Esc`；`Esc` 需要面板拥有焦点。
- **拖出验证范围**：已验证资源管理器文件夹、Electron DropLab 接收窗口与全屏 Chrome 测试页；**真实 Figma / AI 工具内操作未实测**。
- **浏览器 DOM 拖拽**：已加载的 `<img>` 与图片链接可以收藏；CSS `background-image` 等 DOM 元素无法采集（拖入后提示「没有可收藏的内容」）；不接受整个文件夹。
- **暂未实测**：真实物理键盘长按自动重复、桌面图标（`Progman` / `WorkerW`）拖拽、多显示器 / 混合 DPI、安装向导全程点击与「为所有用户安装」、升级覆盖安装、arm64、回收站还原、数万项规模库的搜索 / 滚动、迁移失败回滚（仅单测覆盖）。
- **动效降级**：`prefers-reduced-motion` 会把 CSS 过渡压到 0.01 ms，但 Framer Motion 弹簧仍会播放（已知限制）。
- **后续方向**：公开发布与社区维护、真实用户反馈的 UI/UX 打磨、大规模库性能、小批量用户测试；AI 能力（图片理解、自动打标、语义搜索等）为长期方向，不在 0.1.0 内。详见 [ROADMAP.md](ROADMAP.md)。

## 隐私与安全

- 本地优先：无账号、无遥测、无自动更新检查；数据保存在 `%APPDATA%\MistDock` 与收藏库目录；仅在用户拖入远程图片时联网下载（不带 cookies、单张上限 60 MB、超时 15 s）。
- 引用模式不移动 / 修改原文件；「彻底删除原文件」仅在用户确认后移入系统回收站；卸载默认保留用户数据。
- 安全设计（CSP、IPC 发送者校验、协议授权、沙箱）见 [SECURITY.md](SECURITY.md)；数据位置与删除方式见 [docs/PRIVACY.md](docs/PRIVACY.md)。
- 安全漏洞请勿公开披露：请通过本仓库 GitHub 的 Security →「Report a vulnerability」（Security Advisories）私密报告，或通过维护者 GitHub 主页公布的联系方式联系。

## 许可证与致谢

- 项目代码以 [MIT License](LICENSE) 开源。
- **Filee**（[KnifeLemon/Filee](https://github.com/KnifeLemon/Filee)，MIT）：快速收藏圆盘的几何、分组外环与指针交互规则参考并移植自该项目，边界见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- **`uiohook-napi`**：本身为 MIT，其内含的 `libuiohook` 原生库为 **LGPL-3.0-or-later**；安装包会在 `resources/THIRD_PARTY_NOTICES.md` 随附声明。对外分发前请确认 LGPL 义务（保留声明与许可文本、提供源码获取方式）。
- 其余依赖（Electron、React、Framer Motion、Tailwind CSS、koffi、lucide-react 等）与许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 开发方式与贡献

- 本项目的代码主要由维护者与 AI 编程助手协作完成；产品方向、交互规则、范围取舍与最终验收由维护者负责。每个阶段的实现过程、实测结果与未验证项都记录在 [docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE6_AUDIT.md](docs/PHASE6_AUDIT.md) 中。
- 欢迎提交 Issue 与 PR；参与前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[AGENTS.md](AGENTS.md) 与 [SECURITY.md](SECURITY.md)。
