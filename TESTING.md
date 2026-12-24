# 测试说明（TESTING）

## 1. 自动化检查

```powershell
npm run typecheck   # tsc --noEmit
npm run lint        # oxlint（correctness=error，suspicious=warn）
npm test            # vitest run
npm run build       # electron-vite build（含生产 CSP 注入）
npm run verify      # 依次执行以上四项
```

当前基线（2026-12-23 实测）：typecheck 通过；lint 通过（0 error）；**17 个测试文件 / 301 项全部通过、0 跳过**；build 通过。

### 测试文件与覆盖范围

| 文件 | 主要覆盖 |
| --- | --- |
| `tests/shortcut.test.ts` | 快捷键解析 / 校验 / 显示标签 / 原生键码 |
| `tests/windowPosition.test.ts` | 居中、夹取、定位与缩放手势几何 |
| `tests/config.test.ts` | 配置默认值、清洗、持久化、损坏隔离 |
| `tests/settings.test.ts` | 设置校验、键值应用、登录项 / 快捷键回滚 |
| `tests/hotkey.test.ts` | 长按阈值、松开轮询、切换降级、rebind、按下状态 |
| `tests/backdrop.test.ts` | 背景采集帧与光标透镜布局几何 |
| `tests/library.test.ts` | 收藏库类型、名称清洗、冲突编号、模糊搜索、MIME 嗅探、条目校验 |
| `tests/libraryStore.test.ts` | SQLite 存储、schema 迁移（v1→v2）与备份 |
| `tests/libraryService.test.ts` | 入库 / 去重、文件夹、移动复制、重命名、删除、迁移与回滚 |
| `tests/drop.test.ts` | DataTransfer 解析（路径 / 字节 / URL）与跳过原因 |
| `tests/thumbnails.test.ts` | 缩略图三级回退与限额逻辑 |
| `tests/virtual.test.ts` | 网格 / 列表虚拟化几何 |
| `tests/folderView.test.ts` | 排序 / 文件夹树 / 面包屑 / 搜索结果视图模型 |
| `tests/zorder.test.ts` | 置顶守卫参数 |
| `tests/disc.test.ts` | 圆盘几何、命中测试、子环与翻页 |
| `tests/discGesture.test.ts` | 空格 + 拖拽手势状态机 |
| `tests/hotkeyWheel.test.ts` | 长按期间滚轮纵向滚动换算与滚动器查找 |

未覆盖：Electron 窗口 / 原生模块 / 真实拖拽与安装流程只能靠真机验收（见 §2）。Lint 使用 oxlint（因为 `typescript-eslint` 目前不支持项目使用的 TypeScript 7）；CI 见 `.github/workflows/ci.yml`。

## 2. 手工 / 真机验收

- 使用隔离 profile，绝不触碰真实用户数据：

```powershell
$env:MISTDOCK_USER_DATA = "$env:TEMP\mistdock-qa-profile"
```

- 开发版：`npm run dev`（隔离 profile 下设置 `MISTDOCK_USER_DATA`）。
- 打包版：`release\win-unpacked\MistDock.exe` 或静默安装后运行。
- 真实输入注入脚本在 `scripts/`：`simulate-hold.ps1`（长按快捷键）、`simulate-drag.ps1`（真实鼠标拖拽）、`capture-screen.ps1` / `capture-burst.ps1`（截图 / 连拍）。
- 各阶段验收场景与结果见 `docs/PHASE1.md`–`docs/PHASE5.md`；发布前必做清单见 `RELEASE.md` §4。

## 3. 已知验证缺口

以下项目在历史记录中明确未实测，发布说明中不得宣称已验证：

1. 真实物理键盘长按的自动重复（现有验证为按键注入）。
2. 桌面图标（`Progman` / `WorkerW`）拖拽触发圆盘。
3. 多显示器 / 混合 DPI（本机单屏 150%）。
4. 真实 Figma / AI 工具作为拖出目标（以资源管理器与 Electron DropLab 替代）。
5. 安装向导图形界面全程点击、「为所有用户安装」、升级覆盖安装、arm64。
6. 回收站还原。
7. 数万项规模库的搜索 / 滚动性能。
8. `prefers-reduced-motion` 下 Framer Motion 弹簧。
9. 收藏库迁移失败回滚（磁盘写满 / 权限不足）仅单测覆盖。
10. 打包版未做 5C 全部 UI 场景的重复验收（复用同一份 `out/` 构建与阶段 4 / 5C 开发版结论）。

## 4. 测试编写约定

- 纯逻辑优先抽到 `src/shared/` 或 `src/renderer/src/lib/`，便于直接单测。
- 主进程模块测试使用临时目录（`os.tmpdir()`）与 `MISTDOCK_USER_DATA` 隔离，不读写真实 `%APPDATA%`。
- 不依赖真实网络、真实用户文件或屏幕；需要时 mock / 注入。
- 新增行为请同时补充通过路径与失败 / 边界路径的用例。
