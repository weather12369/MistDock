# Changelog

本项目的主要变更记录在此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.1.0] - 2026-12-23

首个公开版本（Windows x64，未签名）。详细验收记录见 `docs/PHASE1.md`–`docs/PHASE5.md`，发布门禁审计见 `docs/PHASE6_AUDIT.md`。

### 新增

- **全局长按呼出**：默认 `Ctrl + Shift + Space`，按住超过长按阈值（默认 180 ms）显示，松开隐藏；可在设置中重新录制快捷键与调整阈值。
- **液态玻璃窗口**：默认 `backdrop-glass` 模式，实时采集并模糊面板背后的桌面，圆角 12–40 px、透明度 25%–100%、模糊 0–60 px 实时可调；采集不可用时回退为半透明面板。
- **收藏库**：拖入文件默认引用（不移动原文件），可切换复制模式；浏览器图片 / 远程图片自动下载（单张上限 60 MB）；按本地路径、URL、字节内容去重。
- **整理能力**：嵌套文件夹、面包屑、跨全库模糊搜索、6 种排序、单击 / Ctrl / Shift 多选、右键菜单、内联重命名（同名自动编号）、移动 / 复制、删除索引 / 彻底删除原文件（移入回收站）。
- **图片灯箱**：在面板内预览全分辨率原图，`←` / `→` 翻页。
- **拖出**：把收藏项拖进 Figma、AI 工具、浏览器或资源管理器文件夹；长按呼出期间直接拖出也生效。
- **设置面板**：快捷键、长按阈值、窗口尺寸与位置、圆角 / 透明度 / 模糊、Esc 与点击外部隐藏、开机启动、存储模式、收藏库迁移。
- **快速收藏圆盘**：在资源管理器 / 桌面先按住空格再拖动文件，光标处出现圆盘，拖到扇区松手即收藏到对应文件夹；支持子文件夹外圈、滚轮 / Tab 翻页与设置开关。
- **Windows 打包**：`npm run pack` 生成免安装目录，`npm run dist` 生成 NSIS 安装包（当前用户安装、中文向导）。

### 工程

- 主进程 Electron 45 + TypeScript 7，渲染进程 React 19 + Framer Motion + Tailwind 4，数据库使用 Node 内置 `node:sqlite`（schema v2，升级前自动备份）。
- 17 个 Vitest 测试文件、301 项单元测试；`npm run typecheck` / `npm run lint`（oxlint）/ `npm run build` 通过，`npm run verify` 串联四项检查。
- GitHub Actions CI（`.github/workflows/ci.yml`：typecheck、lint、test、build）与 Issue / PR 模板。
- 渲染进程 `contextIsolation` + `sandbox`、生产构建 CSP、IPC 发送者校验、`mistdock://` 协议按条目 ID 授权。
- 测试清理竞态修复：临时目录删除在失败时重试，避免偶发 `ENOTEMPTY`。

### 已知限制

- 仅支持 Windows 11 x64；安装包未签名；未接自动更新。
- 液态玻璃依赖屏幕采集：面板可见时不会出现在录屏 / 截图 / 屏幕共享中。
- 未实测：真实物理键盘长按自动重复、桌面图标拖拽、多显示器 / 混合 DPI、真实 Figma 拖出、安装向导全程点击与升级覆盖安装。完整列表见 `README.md`「当前限制与后续阶段」与 `RELEASE.md`。
