# 设计说明（DESIGN）

本文档是架构与关键设计决策的索引；实现细节与验收过程见 `docs/PHASE1.md`–`docs/PHASE5.md` 与对应源码。

## 1. 进程与入口

- **主进程** `src/main/index.ts`：单实例锁、`userData`（支持 `MISTDOCK_USER_DATA`）、装配各服务、`before-quit` 清理。
- **Preload** `src/preload/index.ts`：`contextBridge` 暴露 `window.mistdock`（`app / window / library / settings / disc`），契约见 `src/shared/api.ts`。
- **渲染进程** 两个页面（`electron.vite.config.ts` 多入口）：
  - 面板：`src/renderer/index.html` → `App.tsx`
  - 快速收藏圆盘：`src/renderer/disc.html` → `disc/main.tsx` → `DiscApp.tsx`
- **共享代码** `src/shared/`：常量、类型、快捷键解析、收藏库类型与校验、拖入载荷解析、IPC 契约（纯函数，主进程 / 渲染进程 / 单测共用）。
- **安全基线**：`contextIsolation + sandbox + 无 nodeIntegration`、生产 CSP、导航拦截、IPC 发送者校验、`mistdock://` 按条目授权（详见 `SECURITY.md`）。

## 2. 窗口与玻璃

- `WindowManager`（`src/main/window.ts`）管理显示 / 隐藏状态机、尺寸位置、置顶、拖放 blocker、`hotkeyHeld` 下发、拖出期间修饰键屏蔽。
- **玻璃模式**（`src/shared/glass.ts`，环境变量 `MISTDOCK_GLASS_MODE`）：
  - `backdrop-glass`（默认）：窗口 `setContentProtection(true)` 将自身排除出采集；主进程 `setDisplayMediaRequestHandler` 返回面板所在屏幕采集源；渲染进程把采集流画进面板内 `<video>` 并用 CSS `filter: blur()` 实时模糊。不可用时回退 `css-fallback`。
  - `transparent-acrylic` / `native-acrylic` / `css-fallback`：保留用于排障。
- 圆角由 CSS `overflow: hidden` 与 `border-radius` 裁切；40 px 透明边距承载外阴影，边距区域鼠标穿透。
- 浮层（灯箱）通过面板内 `#panel-overlay-root` 限制在圆角面板内。

## 3. 快捷键与圆盘

- `HoldHotkeyController`（`src/main/hotkey.ts`）：解析 / 注册快捷键、长按阈值、松开轮询（`src/main/native/keys.ts` 用 `koffi` 调 `GetAsyncKeyState`，不可用时降级切换模式）、运行时 rebind、拖出期间临时抬起 / 恢复修饰键。
- **快速收藏圆盘**（`src/main/disc.ts`、`discGesture.ts`、`src/shared/disc.ts`、`src/renderer/src/disc/*`）：
  - 仅当资源管理器 / 桌面在前台、面板不可见、左键按下时已按住空格才待命；`uiohook-napi` 全局低层钩子读取拖拽中的 Tab / 滚轮。
  - 圆盘几何为 Filee `DonutGeometry` 的 TypeScript 移植（圆角扇形、分组外环、命中测试）。
  - 松手后复用面板的入库管线（引用 / 复制 / 去重）；设置中可关闭（关闭即停止全局钩子）。

## 4. 收藏库

分层（`src/main/library/`）：

- `layout.ts`：目录布局与路径守卫（禁止逃逸收藏库根目录）。
- `db.ts`：`node:sqlite`、WAL、schema v1→v2 迁移（迁移前刷盘并备份 `library.db.bak-v1`）。
- `repository.ts`：条目与文件夹 CRUD。
- `importer.ts`：引用 / 复制 / 字节 / URL 下载、去重、限额（复制单文件 2 GB、网页图片 60 MB）。
- `thumbnails.ts`：懒生成缩略图（系统缩略图 → 直接解码 → 系统文件图标三级回退，最长边 512 px、并发 2）。
- `webImage.ts`：`net.fetch` 下载远程图片（不带 cookies、超时 15 s）。
- `protocol.ts`：`mistdock://item/<id>`（仅图片、全分辨率）与 `mistdock://thumb/<id>`（缩略图）。
- `service.ts`：IPC 入口与业务编排（文件夹、移动 / 复制、删除、迁移、拖出）。

**存储模式**：引用（只记路径）与复制（库内副本）。**删除语义**：默认只删索引（引用项原文件保留；复制 / 下载项同时删库内副本与缩略图）；「彻底删除原文件」仅对引用项可用，走系统回收站。

## 5. 渲染层

- `App.tsx`：根组件、CSS 变量、Esc 优先级链、设置开合、排序偏好。
- Hooks：`useWindowLifecycle` / `useLibrary` / `useExternalDrop` / `useSettings` / `useBackdropCapture`。
- 纯函数库（便于单测）：`lib/virtual.ts`（网格 / 列表虚拟化几何）、`lib/libraryView.ts`（排序 / 文件夹树 / 面包屑 / 搜索结果）、`lib/backdrop.ts`、`lib/hotkeyWheel.ts`。
- 组件：`GlassPanel`（含 `ResizeHandles` 与浮层根）、`LibraryView`（最大，含卡片网格 / 列表 / 拖拽）、`Toolbar`、`SettingsPanel`、`Lightbox`、`ContextMenu`、`ConfirmDialog`、`RenameInput`、`DropOverlay`、`Toast`、`EmptyLibrary`、`BrandMark`。
- 动效以 CSS 为主，Framer Motion 用于面板与内容入场；`prefers-reduced-motion` 下 CSS 过渡压到 0.01 ms（Framer Motion 弹簧仍会播放，属已知限制）。
- 长按快捷键按住期间：忽略快捷键自带 Ctrl / Shift 的点击语义，并由 `hotkeyWheel.ts` 接管纵向滚动（避免 `Shift/Ctrl + 滚轮` 被系统当作横向滚动 / 缩放）。

## 6. 配置与持久化

- `src/main/config.ts`：默认配置、清洗、JSON 持久化（`%APPDATA%\MistDock\config.json`），原子写入与损坏隔离。
- `src/main/settings.ts`：设置校验、即时应用与回滚（快捷键冲突、登录项写入失败）、广播。
- 渲染进程偏好（视图模式、排序）保存在 `localStorage`。

## 7. 打包

`electron-builder.yml`：Windows x64、NSIS（中文、仅当前用户、`packElevateHelper: false`）、`asarUnpack` 解包 `koffi` / `uiohook-napi` / `node-gyp-build` / `resources`，`extraResources` 附带 `THIRD_PARTY_NOTICES.md`。详见 `RELEASE.md`。
