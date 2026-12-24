# 阶段 4 验收记录：动效打磨、性能优化与 Windows 打包

阶段 4 在不再询问的前提下按默认选择完成：动效以 CSS 为主（面板进出场保留 Framer Motion）、性能用真实大库基准测量后只保留有收益的改动（两项负收益尝试已回退并记录数据）、打包使用 electron-builder 26.18.0 产出 NSIS 安装包与免安装目录。

## 1. 验收环境与方法

- 系统与硬件同阶段 1–3：Windows 11（10.0.26300），单屏 2560×1600 @150%（逻辑 1707×1067，物理 = DIP × 1.5），Node 26.15.1，Electron 45.8.2（Chromium 156 / Node 24.24）。
- 功能验收：`npm run build` 产物用 `MISTDOCK_USER_DATA` 指向隔离 profile 启动（`--remote-debugging-port=9222`），用 CDP 驱动真实鼠标 / 键盘事件（脚本 `scenarioP4.mjs`）。
- 性能验收：新建隔离的 `perf-library`（见 §4.1），用 `perf-bench.mjs` 在同一构建上逐项测量。基线 = 阶段 3 的最终构建；优化后最终构建连续测量 3 次（`final1`–`final3`）。
- 打包验收：electron-builder 构建 `release/win-unpacked` 与 `release/MistDock-0.1.0-Setup-x64.exe`；分别直接运行免安装目录、静默安装到 `.scratch/qa/install-target` 后运行已安装版本，最后静默卸载并核对目录 / 快捷方式 / 注册表。打包应用的验收同样用 `MISTDOCK_USER_DATA` 指向隔离 profile，不触碰真实 `%APPDATA%\MistDock`（见 §11 清理说明）。

## 2. 采用的默认选择

| 项目 | 默认选择 |
| --- | --- |
| 动效技术 | 面板显隐继续用 Framer Motion 弹簧 / 退场；其余（卡片悬停、按压、拖放高亮、菜单、确认框、灯箱、设置面板、Toast、滚动回顶内容入场）全部用 CSS 动画 / 过渡，避免把高频交互放进 React 渲染 |
| 性能目标 | 以「1200 项 / 15 文件夹」的库为压力场景，优先降低拖拽与多选时的主线程 JS / 样式重算；包体不追求缩小（见 §3.4 懒加载回退） |
| 减弱动效 | 尊重系统 `prefers-reduced-motion: reduce`：CSS 动画 / 过渡统一压到 0.01 ms 且清除延迟；Framer Motion 走 `useReducedMotion()` 的既有逻辑 |
| 打包格式 | Windows x64；NSIS 辅助安装向导（`oneClick: false`、可改安装目录、中文界面 2052、仅当前用户、桌面 + 开始菜单快捷方式）；另提供 `release/win-unpacked` 免安装目录 |
| 应用标识 | `appId: com.mistdock.app`（与主进程 `setAppUserModelId` 及开机启动注册表值名一致）、`productName: MistDock`、版本沿用 `0.1.0`、可执行文件 `MistDock.exe` |
| 签名 / 更新 | 不做代码签名（无证书）、不做自动更新（不在范围内） |

## 3. 代码变更

### 3.1 动效打磨（`src/renderer/src/styles/index.css` 末尾「Phase 4」段）

- **内容入场**：切换文件夹 / 搜索词 / 排序时，网格 / 列表最上面的两行轻微上移 + 淡入（`mistdock-row-in` 220 ms，第二行延迟 35 ms）。只在滚动位置在最顶部（`data-at-top="true"`）时生效，滚动过程中新进入视口的行不会重播；列表容器（`.library-canvas`）以 `resetKey` 作为 React `key`，保证同一位置切换内容也会重播。第三行去掉的原因见 §4.4。
- **卡片**：悬停上浮 2 px（弹性缓动 200 ms），按下回弹 `scale(0.985)`，被拖动卡片缩到 0.96 并半透明，拖放目标上浮 + 放大 1.03 并显示描边呼吸环（伪元素透明度动画，非 `box-shadow` 动画）；文件夹图标悬停时轻微弹跳；「移动到此文件夹」提示气泡弹出。
- **面包屑拖放目标**：弹簧放大 1.05；拖影 `.drag-ghost` 改为轻微倾斜（`rotate(-1.5deg)`），悬停到有效目标时弹性放大到 1.07。
- **右键菜单**：原点固定在左上角，150 ms 弹出曲线上浮淡入；菜单项颜色 / 背景过渡。
- **确认框**：背景淡入 160 ms，卡片上移 10 px + 缩放弹出（230 ms，`mistdock-dialog-in`）。
- **灯箱**：整体淡入 180 ms，顶栏下滑入场；图片加载完成后由 `opacity 0 / scale 0.975` 过渡到正常（200 / 260 ms）；按钮与翻页圈按压缩放。
- **设置面板**：上移 10 px + 淡入入场 240 ms；开关轨道加开启光晕、滑块圆点弹簧位移（220 ms）；分段控件 / 单选卡片 / 尺寸步进按钮按下回弹。
- **空状态与 Toast**：空状态图标弹出，Toast 使用 220 ms 弹性缓动入场。
- 品牌角标由「阶段 3」更新为「阶段 4」，设置面板页脚文案同步为「MistDock 0.1.0 · 阶段 4（· 开发模式）」。

### 3.2 性能优化（`LibraryView.tsx` / `ItemCard.tsx` / `FolderCard.tsx`）

1. **卡片 `React.memo` + 稳定回调**：`ItemCard`、`FolderCard` 改为 `memo`；原来 `LibraryView` 每次渲染都新建的 `onRenameChange / onRenameCommit / onRenameCancel` 改为 `useCallback`（`commitRename` 通过 ref 取最新状态）。之前重命名任意一张卡片时，所有卡片都会收到变化的 `renameValue` 而重渲染；现在只在正在重命名的那张卡片上传入输入值（`isRenaming ? renaming.value : ''`）。选中 / 取消选中 / 重命名 / 拖拽状态变化时，未受影响的卡片不再重渲染。
2. **拖拽拖影不再逐帧触发 React 渲染**：`handleWindowMouseMove` 现在把最新坐标写入 `dragRef`，并直接更新拖影 DOM 的 `style.transform`；只有拖放目标（`overKey`）或移动 / 复制模式（`effect`）变化时才 `setDragState`。同时 React 渲染拖影时也从 `dragRef.current` 读取坐标，避免其它重渲染（如缩略图回推）把拖影拉回旧位置。
3. **`draggingItemIds` 稳定化**：按 id 内容字符串而不是 `dragState` 对象引用做 `useMemo`，拖拽中仅目标 / 模式变化时集合引用不变，配合 `memo` 跳过卡片重渲染。
4. **内容重置 key**：`VirtualCollection` 的 `.library-canvas` 以 `resetKey` 为 key，配合 §3.1 的入场动画；虚拟化行本身仍按行号复用，滚动时不会重建整张网格。

### 3.3 减弱动效

- `@media (prefers-reduced-motion: reduce)` 规则补齐 `animation-delay: 0ms` 与 `transition-delay: 0ms`（此前只有 duration 归零，带延迟的入场行会在延迟期间停在透明状态）。
- 用 CDP `Emulation.setEmulatedMedia` 模拟 `prefers-reduced-motion: reduce` 验证：`matchMedia` 命中，`.library-row` 的 `animation-duration` 与 `.item-card` 的 `transition-duration` 计算值均为 `1e-05s`。

### 3.4 尝试后回退 / 调整的方案（均有实测数据）

| 尝试 | 测量结果 | 结论 |
| --- | --- | --- |
| `React.lazy` 拆分 `SettingsPanel`（36.27 kB）与 `Lightbox`（6.99 kB），主包 1225.5 → 1189.1 kB | 首次打开设置 90 → **364.8 ms**，首次开灯箱 71 → **334.8 ms**（文件协议加载分包 + Suspense 的首次开销约 +250 ms；二次打开正常） | **回退**：本地 Electron 应用省 43 kB 换首次打开四分之一秒不划算 |
| 缩略图 / 文件夹图标悬停缩放（`scale` 过渡 280 ms） | 80 步拖拽期间 `LayoutDuration` 0.040 → 0.054–0.057 s，`LayoutCount` 31 → 42–43（`overflow: hidden` 圆角缩略图内的缩放引发主线程重绘 / 布局） | **移除**缩略图缩放；仅保留卡片上浮与阴影过渡 |
| 拖放目标 `box-shadow` 呼吸动画 | 拖拽 `LayoutDuration` 0.054–0.057 s、`LayoutCount` 42–43 | **改为**伪元素描边环的 `opacity` 动画（合成层友好），布局开销回落到 0.038–0.040 s / 30–32 次 |
| 卡片 `contain: layout style paint` | 拖拽布局次数没有下降 | **移除** |
| 内容入场动画 3 行 + 45 / 90 ms 延迟 | 进入 600 项文件夹时 `RecalcStyleCount` 50 → 99–108 | **减为 2 行**（0 / 35 ms）：`RecalcStyleCount` 81–85，`TaskDuration` 比基线高约 16 ms / 次切换，作为动效打磨的已知代价保留 |

### 3.5 打包配置

- `electron-builder.yml`（新增）：
  - `appId: com.mistdock.app`、`productName: MistDock`、输出目录 `release/`、资源目录 `build/`。
  - `files`：只收 `out/**`、`resources/**`、`package.json`，并**排除**渲染进程已打进 bundle 的 `react / react-dom / scheduler / framer-motion / motion-dom / motion-utils / lucide-react / @fontsource-variable/inter`，只保留主进程运行时真正 `require` 的 `koffi` 及其可选依赖 `@koromix/koffi-win32-x64`。`app.asar` 因此从 53.6 MB 降到 1.73 MB。
  - `asarUnpack`：`node_modules/@koromix/**`（含 `win32_x64/koffi.node`，1.52 MB）、`node_modules/koffi/**`、`resources/**`。
  - `electronDist: node_modules/electron/dist`：复用 npm 已安装的 Electron，不联网下载；`npmRebuild: false`（koffi 使用预编译二进制）。
  - `win.icon: build/icon.ico`、目标 `nsis` x64、`artifactName: MistDock-${version}-Setup-${arch}.${ext}`。
  - `nsis`：`oneClick: false`、`perMachine: false`、`allowToChangeInstallationDirectory: true`、桌面 / 开始菜单快捷方式、`shortcutName: MistDock`、`uninstallDisplayName: MistDock`、`deleteAppDataOnUninstall: false`、`language: "2052"`、`packElevateHelper: false`（原因见 §6.3）。
- `scripts/generate-icons.mjs`（扩展）：新增纯 Node 的 ICO 编码器，用同一套 4× 超采样图标绘制函数分别渲染 16 / 24 / 32 / 48 / 64 / 128 / 256 px 并以 PNG 压缩条目写入 `build/icon.ico`（而不是缩放 512 px 位图，小尺寸更清晰）。`resources/tray.png`、`tray@2x.png`、`icon.png` 重新生成内容不变。
- `package.json`：新增脚本 `"pack": "npm run build && electron-builder --dir"` 与 `"dist": "npm run build && electron-builder --win nsis"`；新增 devDependency `electron-builder@26.18.0`（`package-lock.json` 同步更新）。

## 4. 性能实测

### 4.1 测试库与基准脚本

- `perf-library`：15 个文件夹（根目录 8 个 + 子文件夹 7 个，其中「设计灵感」600 项、「海报收集」240 项、「品牌资产」120 项，其余 0–96 项不等），共 **1200 项**：960 张图片（引用 `.scratch/qa/samples` 中 10 张示例 PNG）、120 个 `.md`、120 个 `.zip`，全部为引用模式。
- 预热：打开「设计灵感」并滚过全部 600 项，让其中 473 张缩略图先落盘缓存（其余 7 张在基准中始终位于屏幕外，不参与请求），随后回到根目录开始测量。
- 窗口 1040×680（网格 7 列、可视 35 张卡片），透明 Acrylic 玻璃，与阶段 3 验收一致。
- 计时方式：
  - 交互时延：真实 CDP 鼠标 / 键盘事件；页面内 `requestAnimationFrame` 计时器在「DOM 条件满足并连续绘制 2 帧」后结算（含事件派发往返与等待下一帧，因此会随显示器 / DWM 帧节奏在约 16 ms 与约 33 ms 两档间波动）。
  - 主线程统计：`Performance.getMetrics()` 在每项前后取差（`TaskDuration / ScriptDuration / LayoutDuration / RecalcStyleDuration / LayoutCount / RecalcStyleCount`，均为渲染进程主线程累计值）；`longtask` 由 `PerformanceObserver` 统计。
  - 拖拽：按住卡片后 80 次 `Input.dispatchMouseEvent(mouseMoved, buttons=1)` 在网格上画椭圆轨迹，两次经过文件夹卡片「UI 界面」（触发拖放高亮），最后在普通卡片上松手取消；同时用页面内 rAF 循环记录帧间隔。
- 机器可复现噪声：同一构建多次运行的帧间隔呈两档（见下表 `avgFrameMs` / 选中位数的 18–19 与 30–39 两簇；无 Phase 4 CSS、仅 JS 优化的 `nocss` 构建也出现过拖拽平均 12.2 ms/帧），因此结论以主线程累计指标为主、时延与帧间隔给出区间。

### 4.2 基线 vs 最终构建（渲染进程主线程）

基线 = 阶段 3 最终构建（`perf-baseline.json`）；最终 = 3 次连续运行（`final1`–`final3`，表内为中位数，括号为范围）。

| 场景 | 指标 | 基线 | 最终（3 次中位 / 范围） |
| --- | --- | --- | --- |
| **内部拖拽 80 步**（最核心优化目标） | ScriptDuration | 76.6 ms | **33.0 ms**（32.9–33.6，约 −57%） |
| | TaskDuration | 297.3 ms | **243.6 ms**（239.0–245.6，约 −18%） |
| | LayoutDuration | 45.8 ms | 39.2 ms（38.2–39.5） |
| | RecalcStyleDuration | 18.4 ms | 25.0 ms（24.6–25.8，动效过渡引入） |
| | RecalcStyleCount | 221 | **183**（175–184，约 −17%） |
| | LayoutCount | 33 | 31（30–32） |
| | 帧间隔 p95 / 平均 | 13.5 / 10.2 ms | 13.5 / 9.2–10.8 ms（帧节奏主导，中位 10.1） |
| | 80 步墙钟 | 821 ms（另两次基线 617 / 619） | 812 ms（733–864） |
| 进入 600 项文件夹 | 时延 | 42.5 ms | 42.1 ms（39.7–60.1） |
| | TaskDuration / RecalcStyleCount | 67.5 ms / 50 | 83.8 ms（72.9–85.1）/ 83（81–85，入场动画代价） |
| 进入 240 项文件夹 | 时延 / TaskDuration | 44.1 ms / 51.7 ms | 50.8 ms（41.7–59.4）/ 47.5 ms（46.4–57.4） |
| 搜索输入「07」 | 时延 / TaskDuration | 15.9 ms / 41.8 ms | 17.6 ms（15.6–19.1）/ 42.3 ms（37.1–44.8） |
| 清空搜索 | 时延 / TaskDuration | 24.2 ms / 17.4 ms | 24.5 ms（24.3–24.8）/ 23.0 ms（18.1–24.4） |
| 切换排序 | 时延 / TaskDuration | 12.5 ms / 59.1 ms | 12.8 ms（12.6–26.0）/ 62.0 ms（52.6–72.1） |
| 单击选中 5 张卡片（中位） | 时延 / TaskDuration / LayoutCount | 27.6 ms / 53.7 ms / 9 | 19.0 ms（18.7–30.2）/ 49.1 ms（48.4–51.2）/ 5–6 |
| 滚轮滚动 12 次 | TaskDuration / LayoutDuration / p95 帧 | 223.9 / 49.5 ms / 26.7 ms | 226.4（215.9–245.4）/ 48.6（44.6–51.1）ms / 26.7 ms（26.5–26.8） |
| 打开设置（冷 / 热） | 时延 | 90 / 22.5 ms | 75.1 ms（69.6–75.9）/ 22.5 ms（22.2–22.5） |
| 打开灯箱（冷） | 时延 | 71 ms | 39.9 ms（3 次一致；含图像解码，原因未完全定位，不作为核心指标） |
| 基准结束时 JS 堆 | JSHeapUsedSize | 6.09 MB | 5.82 MB（5.31–5.82） |
| 全部场景 longtask | 次数 | 仅冷开设置为 1 次（52 ms） | 冷开设置 2/3 次为 1 次（51–52 ms），其余 0 |

### 4.3 启动与包体

| 项目 | 基线（阶段 3） | 最终 |
| --- | --- | --- |
| 启动到 `renderer ready`（日志时间戳，`MISTDOCK_DEBUG=1`） | 97–111 ms | 98–103 ms（3 次） |
| 启动到 `shown reason=debug` | 113–127 ms | 115–122 ms（3 次） |
| 渲染进程主包 JS | 1225.5 kB | 1226.9 kB（gzip 280.1 KiB） |
| 渲染进程 CSS | 65.86 kB | 70.20 kB（gzip 11.9 KiB） |
| 主进程 `out/main/index.js` | 184.95 kB | 约 185 kB（未改主进程逻辑） |
| 打包后 `app.asar` | — | 1.73 MB（`win-unpacked` 合计 363 MB，其中 Electron 运行时占绝大部分） |

### 4.4 结论与局限

- **确定的收益**：拖拽期间主线程 JS 耗时下降约 57%、总任务耗时约 18%、样式重算次数约 17%；卡片重渲染范围从「全部可见卡片」缩到「状态真正变化的卡片」；拖影坐标更新不再进入 React。包体与启动时间基本持平。
- **没有证明的收益**：逐事件墙钟耗时与帧间隔受显示器帧节奏影响呈双峰分布，基线与最终构建区间重叠（基线 617–821 ms vs 最终 733–864 ms；p95 帧间隔均为 13.5 ms），不能声称「拖拽更快多少毫秒」。滚轮滚动与搜索的指标也在噪声范围内。
- **动效的代价**：入场动画让每次内容切换多约 15 ms 样式重算 / 任务时间；悬停与拖放高亮引入了少量 `RecalcStyleDuration`。相对基线整体仍有富余。
- 冷开设置面板的约 45–50 ms 布局长任务仍在（263 个节点的面板首次布局），热开 22 ms；本轮未继续拆分面板。
- 基准只覆盖单屏 150%、1200 项参考库；更大规模（数千～数万项）与真实混合缩略图的大图解码未测。

## 5. 实机验收：动效与交互（开发构建，`scenarioP4.mjs`）

全部通过，渲染进程异常 0 条：

- 品牌角标显示「阶段 4」；根目录 35 张可见卡片正常渲染。
- 悬停卡片：计算样式 `transform` 为 `matrix(1, 0, 0, 1, 0, -2)`（上浮 2 px）；首行计算 `animation-name` 含 `mistdock-row-in`，`data-at-top="true"`。
- 进入「设计灵感」（600 项）正常；搜索「07」返回跨文件夹结果（35 张可见卡片），`Esc` 只清空搜索不收起面板。
- 排序切换到「名称 A → Z」顺序变化，列表视图可用；随后恢复「最新收藏」与网格视图。
- 右键菜单出现并带 `mistdock-menu-in` 动画；点「彻底删除原文件…」弹出确认框，`animation-name` 为 `mistdock-dialog-in`；`Esc` 取消，未触发回收站操作。
- 内部拖拽：拖影 `style.transform` 随指针从 `translate3d(829px, 427px, 0px) rotate(-1.5deg)` 直接更新为 `translate3d(907px, 421px, 0px) rotate(-1.5deg)`（与 CDP 派发坐标 +14 px 一致）；悬停文件夹卡片时出现 `folder-drop-hint`「移动到此文件夹」、`.is-drop-target` 及 `mistdock-drop-ring` 伪元素动画，拖影文字含「移动」；按住 `Ctrl` 拖影文字变「复制」、提示变「复制到此处」；`Esc` 取消后拖影消失且文件夹计数不变。
- 真实拖放移动：Toast「已移动 1 项到「UI 界面」」，文件夹计数 0 项 → 1 项（复制后 → 2 项），源卡片离开当前文件夹。`Ctrl` 拖放复制：Toast「已复制 1 项到「UI 界面」」，源卡片保留。
- `F2` 内联重命名：输入并回车后卡片名变为「阶段4 验证重命名」，Toast「已重命名为「阶段4 验证重命名」（仅修改显示名，原文件未改动）」（验证稳定的重命名回调仍正确提交）；再次 `F2` + `Esc` 取消不改名。
- 灯箱：图片加载完成，`transition-property` 含 `opacity` 与 `scale`；`Esc` 关闭。
- 设置面板：入场动画 `mistdock-settings-in`，页脚「MistDock 0.1.0 · 阶段 4 · 开发模式」，关闭正常。
- 模拟 `prefers-reduced-motion: reduce`：`matchMedia` 为真，`.library-row` 动画时长与 `.item-card` 过渡时长均为 `1e-05s`；之后恢复正常媒体设置。

## 6. 打包产物验收

产物（`release/`，已在 `.gitignore` 中忽略）：

| 文件 | 大小 | 说明 |
| --- | --- | --- |
| `MistDock-0.1.0-Setup-x64.exe` | 122,689,270 B（约 117 MiB） | NSIS 辅助安装向导，中文界面，仅当前用户；SHA-256 `5b68e0a6137fd704adc9319d34bdbd33ab2e7a6c6b5f671056bd9ce8c222704e`。**重建后产物**（含 §12 拖出修复；阶段 4 首次构建为 122,687,705 B，SHA-256 `cf6b5228…b98c8`） |
| `MistDock-0.1.0-Setup-x64.exe.blockmap` | 129,683 B | electron-builder 生成的块映射（未做自动更新，仅随构建产出） |
| `win-unpacked/` | 363 MB | 免安装目录：`MistDock.exe`（250,925,568 B）、`resources/app.asar`（1,738,424 B，重建前 1,730,863 B）、`resources/app.asar.unpacked/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node`（1,520,640 B）等 |

### 6.1 免安装目录 `release/win-unpacked/MistDock.exe`

以 `MISTDOCK_USER_DATA=.scratch/qa/packaged-profile` 启动（`--remote-debugging-port=9224`），`main.log`：

- `MistDock starting — electron=45.8.2 …`，`userData` 指向隔离目录；
- `native polling available; mode=hold`、`registered Control+Shift+Space … mode=hold`（koffi 从 `app.asar.unpacked` 正常加载，物理按键轮询可用）；
- `tray created (hotkey registered)`；`launchAtLogin=false`（不再出现开发模式说明）；
- `library opened … (journal=wal, items=1200, folders=15)`；`renderer ready` 于启动后 +118 ms，`shown reason=debug pinned=true` 于 +139 ms。

实机功能（`scenarioPackaged.mjs 9224 phase4-packaged login`，全部通过）：

- 状态栏「按住呼出 · 松开隐藏 · 物理按键轮询正常」，角标「阶段 4」，计数「1200 项」；
- 通过渲染进程桥接真实导入一个文件（`addDropped` 引用模式）：`added=1`，卡片出现，缩略图状态由 `pending` 变为 `ready`（打包后缩略图生成与 `mistdock://` 协议正常）；随后 `deleteItems` 移除，卡片消失；
- 设置页脚「MistDock 0.1.0 · 阶段 4」（不含「开发模式」），`settings.get()` 中 `packaged: true`，`loginItem = { enabled: false, supported: true, note: null }`；
- 开机启动开关：关闭 → 打开后注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 值 `com.mistdock.app` 为 `"<仓库目录>\release\win-unpacked\MistDock.exe"`；再关闭后值被删除（回读为 ABSENT）；
- 渲染进程异常 0 条。

真实全局快捷键（`scripts/simulate-hold.ps1 -HoldMs 1400`，不显示窗口启动）：日志记录 `trigger received; waiting for hold threshold` → `hold threshold 180ms reached; showing window` → `shown reason=hotkey pinned=false` → `chord released; requesting hide` → `hidden reason=hotkey via=renderer`。

### 6.2 NSIS 安装、已安装运行与卸载

- 安装向导（GUI 截图 `phase4-installer.jpg`）：中文界面「MistDock 安装 — 安装选项」，默认「仅为我安装」，可选所有用户 / 下一步 / 取消；仅验证了首屏展示，之后关闭窗口未继续点完向导（未改动系统）。
- 静默安装：`MistDock-0.1.0-Setup-x64.exe /S /D=<仓库目录>\.scratch\qa\install-target`，退出码 0；目录写入 363 MB 内容（含 `MistDock.exe` 与 `Uninstall MistDock.exe`）。
- 快捷方式：桌面 `MistDock.lnk`、开始菜单 `Programs\MistDock.lnk` 均指向 `install-target\MistDock.exe`，图标取自 exe 内嵌 `build/icon.ico`（`IconLocation: …,0`）。
- 卸载注册表项：`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\52199ef1-b4ea-5534-9b0b-97cc3e72dc95`，DisplayName `MistDock`，DisplayVersion `0.1.0`。
- 文件版本资源：`ProductName=MistDock`、`FileDescription=MistDock`、`ProductVersion=0.1.0.0`、`CompanyName=MistDock`。
- 已安装版本运行（`scenarioPackaged.mjs 9225 phase4-installed login`，全部通过）：状态栏原生轮询正常、计数 1200 项、导入 + 缩略图 + 删除正常、设置页脚无「开发模式」、`packaged=true`；开机启动打开后注册表值为 `"<仓库目录>\.scratch\qa\install-target\MistDock.exe"`（指向已安装 exe，无开发参数），关闭后删除。
- 静默卸载：`"install-target\Uninstall MistDock.exe" /S` 后：安装目录被移除、桌面与开始菜单快捷方式消失、Uninstall 注册表项消失、`Run` 值保持 ABSENT、无残留进程。`deleteAppDataOnUninstall: false`，因此用户数据目录（`%APPDATA%\MistDock` 或 `MISTDOCK_USER_DATA` 指定的目录）按设计保留。

### 6.3 构建过程中的实际处理

- **二进制下载**：本机访问 GitHub Releases 超时，设置 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/` 后下载 7zip / NSIS 3.0.4.1 / NSIS resources；`electronDist` 指向本地 `node_modules/electron/dist`，Electron 本体不重新下载。
- **`packElevateHelper: false`**：NSIS 目标默认会准备一份 `elevate.exe` 暂存副本（复制到 `%TEMP%\t-*/elevate-staging-1/resources/`），本机构建时该 `copyfile` 连续两次报 `UNKNOWN: unknown error`（缓存解压时的目录改名也多次重试后回退为复制），导致 `npm run dist` 失败；本项目为 per-user 安装（`perMachine: false`）不需要提权助手，关闭后安装包构建与安装 / 卸载均正常。若以后要出 per-machine 安装包，需要先排查该环境问题或显式开启。
- 未配置签名证书，日志中 `no code signing certificate configured, signing is skipped`，可执行文件与安装包均未签名。

## 7. 已知限制与未覆盖项

- **未签名**：`MistDock.exe` 与安装包没有 Authenticode 签名，复制到其它电脑（带 Mark-of-the-Web）后首次运行会触发 SmartScreen 提示；本机本地构建产物无 MOTW，未出现提示。本轮未测试 SmartScreen 弹窗行为。
- **安装 / 卸载验证方式**：流程用静默参数 `/S`、`/D=` 与 `/S` 卸载完成并检查了文件、快捷方式与注册表；安装向导只截图了首屏后取消，未逐页点击「下一步 / 安装 / 完成」验证图形向导全程，也未测试「为所有用户安装」（perMachine）、自定义开始菜单文件夹、升级覆盖安装（旧版本 → 新版本）。
- **仅 x64**：未构建 arm64 / ia32；Windows 10 未测试。
- **自动更新未实现**：`.blockmap` 只是构建副产物，没有更新服务器或 `electron-updater` 接线。
- **安装包体积**：约 117 MiB，主要由 Electron 运行时（`MistDock.exe` 250 MB 解包后）决定；`app.asar` 只有 1.73 MB。没有进一步做 Electron 裁剪或差分压缩。
- **打包应用验收用的数据**：在隔离 profile 中复用基准的 1200 项测试库副本；打包后的外部文件**拖出**（OLE）已针对重建后的免安装版与静默安装版用资源管理器文件夹和 DropLab 实测（见 §12）；打包后的外部文件拖入（OLE）沿用阶段 2 / 3 在相同代码路径上的验收结果；打包后的导入路径、缩略图、删除与协议已通过桥接实测。
- **性能基准局限**：见 §4.4（单屏、单库规模、帧节奏噪声、图像解码时延不可控）。
- **入口加载设置面板的首次布局长任务**（约 50 ms）仍在。
- **`%APPDATA%\MistDock` 旧缓存**：不在安装包 / 卸载器范围内；见 §11。

## 8. 复现命令

```powershell
# 1. 静态检查、单测与构建
npm run typecheck
npx vitest run
npm run build

# 2. 重新生成图标（含 build/icon.ico）
npm run icons

# 3. 打包（本机访问 GitHub 超时时设置镜像；官方二进制缓存位于 %LOCALAPPDATA%\electron-builder\Cache）
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
npm run pack     # -> release/win-unpacked/MistDock.exe
npm run dist     # -> release/MistDock-0.1.0-Setup-x64.exe

# 4. 以隔离 profile 运行免安装版（不触碰真实用户数据）
$env:MISTDOCK_USER_DATA = "$PWD\.scratch\qa\packaged-profile"
$env:MISTDOCK_DEBUG = '1'
.\release\win-unpacked\MistDock.exe --remote-debugging-port=9224

# 5. 静默安装 / 卸载到临时目录
Start-Process .\release\MistDock-0.1.0-Setup-x64.exe -ArgumentList '/S', "/D=$PWD\.scratch\qa\install-target" -Wait
Start-Process "$PWD\.scratch\qa\install-target\Uninstall MistDock.exe" -ArgumentList '/S'

# 6. 打包应用的真实长按呼出（窗口隐藏状态下）
powershell -ExecutionPolicy Bypass -File scripts\simulate-hold.ps1 -HoldMs 1400
# 然后查看 %MISTDOCK_USER_DATA%\logs\main.log 中的 "shown reason=hotkey" / "hidden reason=hotkey"
```

性能基准脚本（`perf-seed.mjs` / `perf-bench.mjs`）与场景脚本属于临时 QA 工具，验收完成后已随 `.scratch` 一起删除；其口径与数据见 §4。

## 9. 截图索引（15 张，`docs/screenshots/phase4-*.png`）

| 文件 | 内容 |
| --- | --- |
| `phase4-home.jpg` | 根目录：阶段 4 角标、文件夹与收藏卡片（1200 项压力库） |
| `phase4-folder-grid.jpg` | 进入 600 项文件夹后的网格（首两行入场动画结束时） |
| `phase4-search.jpg` | 跨文件夹搜索结果（搜索词「07」） |
| `phase4-list.jpg` | 列表视图 + 名称排序 + 悬停上浮 |
| `phase4-context-menu.jpg` | 卡片右键菜单（选中描边 + 菜单弹出） |
| `phase4-confirm-delete.jpg` | 「彻底删除原文件…」确认框（新入场动画） |
| `phase4-drag-move.jpg` | 内部拖动：倾斜拖影「移动」、文件夹卡片描边呼吸环与「移动到此文件夹」提示、源卡片变暗 |
| `phase4-drag-copy.jpg` | 按住 Ctrl 的复制拖动：拖影「复制」与「复制到此处」 |
| `phase4-lightbox.jpg` | 图片灯箱预览 |
| `phase4-settings.jpg` | 设置面板（入场后，页脚含「开发模式」） |
| `phase4-packaged-home.jpg` | 免安装打包版主界面（隔离 profile） |
| （未附图） | 免安装打包版设置页底部：页脚「MistDock 0.1.0 · 阶段 4」（原截图含本机收藏库路径，未随公开仓库提供） |
| `phase4-installed-home.jpg` | NSIS 安装版主界面（已安装 exe 启动） |
| （未附图） | 安装版设置页底部：页脚无「开发模式」，开机启动可用（原截图含本机用户路径，未随公开仓库提供） |
| `phase4-installer.jpg` | 安装向导首屏（中文，默认「仅为我安装」；公开版已遮挡本机用户名） |

> 注：`phase4-packaged-settings` 与 `phase4-installed-settings` 包含本机路径，未随公开仓库提供；对应结论已由日志与 `settings.get()` 快照佐证。

## 10. 阶段 4 文件变更清单

- 修改：
  - `src/renderer/src/components/ItemCard.tsx`、`FolderCard.tsx`：`memo` 包装。
  - `src/renderer/src/components/LibraryView.tsx`：稳定重命名回调、`renameValue` 只传给正在重命名的卡片、拖影坐标直接写 DOM、拖拽集合按内容 memo、列表容器 `key={resetKey}` 与 `data-at-top`、拖影倾斜、清理未使用的 `cancelRename`。
  - `src/renderer/src/styles/index.css`：`prefers-reduced-motion` 规则补充延迟归零；文件末尾新增「Phase 4」动效与渲染提示段。
  - `src/renderer/src/components/GlassPanel.tsx`、`SettingsPanel.tsx`：阶段角标 / 页脚改为「阶段 4」。
  - `scripts/generate-icons.mjs`：新增多尺寸 `build/icon.ico` 生成。
  - `package.json`、`package-lock.json`：`pack` / `dist` 脚本与 `electron-builder@26.18.0`。
  - `README.md`：阶段 4 说明、打包命令、目录与限制更新。
- 新增：
  - `electron-builder.yml`
  - `build/icon.ico`
  - `docs/PHASE4.md`、`docs/screenshots/phase4-*.png`（15 张）
- 未改主进程与数据层逻辑，单元测试仍为 13 个文件 217 项。

## 11. 清理说明

- 临时 QA 目录 `.scratch/`（驱动脚本、基准脚本、隔离 profile、测试库、截图原始文件、日志）已整体删除；`release/` 作为交付产物保留。
- 打包验收的静默安装已卸载：安装目录、桌面 / 开始菜单快捷方式、`Uninstall` 注册表项均移除；`HKCU\…\Run` 中 `com.mistdock.app` 已确认不存在。
- 阶段 1–2 早期开发时在真实 `%APPDATA%\MistDock` 留下过 Chromium 缓存（`Cache`、`Code Cache`、`GPUCache`、`Local Storage`、`Preferences` 等，核实其中没有 `config.json`、`logs` 或收藏库，只有 Chromium 自身缓存）。经确认后该目录已删除；阶段 3 起所有验收都使用 `MISTDOCK_USER_DATA`，打包版验收也没有触碰真实配置目录。
- electron-builder 下载的工具缓存（`%LOCALAPPDATA%\electron-builder\Cache`：7zip、nsis-3.0.4.1、nsis-resources-3.4.1）为通用构建缓存，予以保留以便离线重建安装包。
- 未执行任何 git 提交或推送（项目目录本身不是 git 仓库）。
- **阶段 4 后修复（§12）的清理**：临时的 `.scratch/`（`qa/` 驱动脚本、隔离 profile、测试库、样本、日志、安装目标目录）与根目录下两个临时文本文件 `.c2c-*.txt` 均已删除；验收全程使用 `MISTDOCK_USER_DATA` 隔离 profile，没有安装残留（静默卸载后安装目录、桌面 / 开始菜单快捷方式、`Uninstall` 注册表项与 `Run` 值均已核对清除），没有残留进程或按键状态。用户在阶段 4 之后自行运行应用产生的 `%APPDATA%\MistDock`（`config.json`、`logs/main.log`、Chromium 缓存）与默认收藏库 `C:\Users\<用户>\MistDock\library` 属于用户数据，仅读取日志用于定位问题，未修改也未删除。
- **阶段 4 后修复（§13）的清理**：临时的 `.scratch/`（`qa/` 下的驱动脚本、探针、隔离 profile、测试库、样本、测试背景窗口、DropLab 目标程序、日志与截图原始文件）已整体删除，测试背景窗口的 Electron 进程树（本次启动）已结束；验收全程使用 `MISTDOCK_USER_DATA` 隔离 profile，静默安装的目标目录已随静默卸载移除（目录、快捷方式、`Uninstall` 项与 `Run` 值均已核对），没有残留的 MistDock / 测试进程或按键状态。真实的 `%APPDATA%\MistDock` 与 `C:\Users\<用户>\MistDock\library` 本次未写入、未修改、未删除（验收前的探测只读）。`release/` 下的安装包与免安装目录为本次重建的最终交付产物，予以保留。

## 12. 阶段 4 后修复：长按快捷键时拖出（2026-12-21）

### 12.1 现象与定位

- 反馈：「可以把文件拖进去，但是不可以拖出来（比如拖进 Figma 等应用或其他文件夹）」。
- 排查用户的真实运行配置与日志（只读）：快捷键被改为 `Shift + Z`、长按阈值 40 ms、窗口 640×491、圆角 12、引用模式；`main.log` 中多次长按呼出期间**没有任何 `drag out start`**（`library.dragOut` 从未被调用），说明拖拽根本没有从渲染进程发起，而不是系统拖拽失败。
- 本地复现（隔离 profile 设为同样配置）：按住 `Shift+Z` 用真实鼠标拖卡片 → 无 `.drag-ghost`、无 `is-dragging`、无 `drag out start`，卡片只是被选中。渲染进程 `mousedown` 收到的 `shiftKey=true`：`LibraryView.handleCardPointerDown` 把 Shift 视为「范围选择」并直接 `return`，不设置 `pendingPressRef`，所以后续 `mousemove` 永远不会开始拖拽。
- 同时发现默认 `Ctrl+Shift+Space` 的隐患：按住快捷键时 `Ctrl` 先命中「加选」分支，点一项会加入已有选中集合，随后拖动会把已有选中项一并拖出（修复前实测按住快捷键先点一项再拖另一项：`drag out start items=2`）。
- 第一层修复后（见 12.2），`Shift+Z` 长按拖出已能到 Chromium 目标（DropLab），但拖到资源管理器文件夹仍被拒收。对照实验（真实鼠标 + `keybd_event` 按住不同修饰键，固定面板）：无按键或仅 `Ctrl` 按住 → 资源管理器复制接收；`Ctrl+Shift` 或 `Shift` 按住（用 `Shift+Z` 长按复现）→ 不接收。原因：Windows 外壳落点按全局键盘状态决定效果（`Shift`=移动、`Ctrl+Shift`/`Alt`=链接），而 Electron `webContents.startDrag` 的拖拽源只提供复制，资源管理器显示禁止光标并取消放下。

### 12.2 修复内容

- **按住状态下发**：`HoldHotkeyController` 新增 `onHoldChange(held)`（仅在长按物理状态真正翻转时触发），`main/index.ts` 接到 `WindowManager.setHotkeyHeld(held)`；`hotkeyHeld` 随 `ui:show` 与 `window:state` 载荷下发；`useWindowLifecycle` → `App` → `LibraryView` 传递。
- **渲染进程忽略快捷键自带修饰键**（`LibraryView.tsx`）：`hotkeyHeld` 为真时，`handleCardPointerDown` 不再把 `shiftKey` 当范围选择、不再把 `ctrlKey` 当加选切换，拖拽阈值与 `resolveDropTarget` 也不再把 `Ctrl` 当复制模式。快捷键未按住时（固定 / 第二实例 / 切换模式），`Shift+单击` 范围选择与 `Ctrl+单击` 切换保持原样。
- **拖出期间临时抬起修饰键**（`native/keys.ts`、`hotkey.ts`、`window.ts`、`library/service.ts`）：
  - `NativePolling` 新增 `isVirtualKeyDown`、`isModifierSideDown`、`sendModifierKey`；`sendModifierKey` 用 `keybd_event` 按左 / 右侧虚拟键 + 扫描码注入（右键 / Ctrl / Alt 带 `KEYEVENTF_EXTENDEDKEY`）。
  - `HoldHotkeyController.beginDragOutMask()`：仅当处于长按模式且快捷键已按下、快捷键包含 `Shift` 或 `Alt`（`Shift+Z`、`Ctrl+Shift+Space` 等；纯 `Ctrl+X` 不处理）时，记录实际按下的修饰键侧别，暂停松开轮询（避免把合成抬起误判为松开），逐侧发送抬起并同步等待 24 ms 让系统生效。`endDragOutMask()`：若主键（`Z` / `Space` 等）仍按下，则按**同一侧**恢复按下并重启轮询；若主键已松开则不恢复，轮询会立即走正常的松开隐藏流程。
  - 恢复的合成按下在正常松开（`handleHoldRelease`）、`stop()`、`rebind()`、60 s 失效保护 / 轮询失败复位时再次清理；`handlePollingFailure` 会先在真实 polling 对象上清理再替换为降级实现。
  - `LibraryService.handleDragOut` 在 `win.webContents.startDrag()` 外层 `try/finally` 中调用 `maskHotkeyModifiersForDragOut()` / `restoreHotkeyModifiersAfterDragOut()`，顺序与置顶守卫一致：`guard-start → mask → startDrag → restore → guard-end`（由 `libraryService.test.ts` 断言）。
- **测试**：`tests/hotkey.test.ts` 新增 10 项（`onHoldChange` 通知 5 项：按下即报 / 快速轻点 / rebind、失效保护、stop 复位 / 轮询失败降级 / 切换模式不报；拖出修饰键屏蔽 5 项：屏蔽与恢复、拖拽中松开不恢复、默认快捷键双侧屏蔽、仅 Ctrl 不处理与未按住为空操作、复位时清理）；`FakePolling` 补齐新接口。共 13 个文件 **227 项**全部通过，`npm run typecheck` 无错误；`npm run build` 主进程 192.17 kB（原 184.95 kB），渲染进程 `index-B_wQhQJX.js` 1,227.21 kB、`index-C4aCBUY5.css` 70.20 kB。

### 12.3 实机验证（真实鼠标 + 真实按键注入）

测试环境：Windows 11 单屏 2560×1600 @150%；隔离 profile 采用与用户相同的快捷键 / 尺寸 / 圆角 / 阈值（`Shift+Z`、40 ms、640×491、圆角 12，引用模式，样本 3 项）；真实鼠标轨迹 `scripts/simulate-drag.ps1`（物理像素），长按注入 `scripts/simulate-hold.ps1`（`Ctrl+Shift+Space`）与同款 `Shift+Z` 变体（`keybd_event`）；Chromium/OLE 接收方为 Electron DropLab（`#zone` 记录 `webUtils.getPathForFile` 路径与大小），原生外壳接收方为资源管理器打开的空文件夹 `drop-target`。

| 场景 | 结果 |
| --- | --- |
| 修复前：`Shift+Z` 长按拖出到 DropLab | 复现：`sawGhost=false`、无 `drag out start`，DropLab 未收到；仅卡片被选中 |
| 修复前：`Ctrl+Shift+Space` 长按先点 `说明文档.txt` 再拖 `拖出测试 02.png`（旧构建） | `drag out start items=2`（连带选中项） |
| 修复后：`Shift+Z` 长按 → DropLab（开发版 / 免安装打包版） | `sawGhost=true`，`drag out start items=1` → `drag-out: temporarily released left shift` → DropLab 收到 `拖出测试 01.png`（1,372,585 B，路径 `…\samples\拖出测试 01.png`）→ `restored chord modifiers; hold continues` |
| 修复后：`Shift+Z` 长按 → 资源管理器 `drop-target`（开发版 / 免安装打包版 / 静默安装版） | 收到 `说明文档.txt`（28 B，复制，样本原文件保留）；日志依次为 `drag out start` → `temporarily released left shift` → `restored chord modifiers; hold continues` → `drag out ended` |
| 修复后：`Ctrl+Shift+Space` 长按 → 资源管理器 | 收到 `拖出测试 01.png`（1,372,585 B，复制而非快捷方式）；`temporarily released left control, left shift` → 恢复 |
| 修复后：`Ctrl+Shift+Space` 长按 → DropLab（Chromium 目标） | DropLab 收到 `拖出测试 02.png`（1,414,297 B） |
| 修复后：`Ctrl+Shift+Space` 长按先点 `说明文档.txt` 再拖 `拖出测试 02.png` | `drag out start items=1`，DropLab 只收到 `拖出测试 02.png`，选中集合仅为按下的项 |
| 修复后：拖拽进行中松开快捷键（`HoldMs≈1.7 s`，主键在 OLE 循环中松开） | 资源管理器仍收到 `拖出测试 02.png`；日志 `drag-out: chord released during drag`，不恢复合成修饰键；拖拽结束后轮询看到松开 → `chord released; requesting hide` → `hidden reason=hotkey` |
| 修复后：拖出面板交接前松开快捷键（`HoldMs≈1.1 s`） | 资源管理器收到 `拖出测试 02.png`；`hotkey release deferred: drag blocker active` → `replaying deferred hide (hotkey) after drag-blocker-cleared` → 收起 |
| 修复后：正常松开长按（拖拽完成后继续按住） | `released synthetic chord modifiers` → `window hotkey chord released` → `close requested (hotkey)` → `hidden`；随后 `GetAsyncKeyState` 检查 Shift / Ctrl / Alt / Z / Space / 左键全部抬起 |
| 回归：固定 / 第二实例显示（快捷键未按住）拖出到 DropLab、资源管理器 | 正常；`Shift+单击` 范围选择仍选中 2 项且不触发拖拽；`Ctrl+单击` 切换不变（代码路径未改） |
| 回归：多选（`Shift+单击` 选中 `拖出测试 02.png` + `拖出测试 01.png`）后拖出到 DropLab | `drag out start items=2`，DropLab 收到两个文件（1,414,297 B 与 1,372,585 B） |
| 打包产物重建后的安装 / 卸载 | 静默安装 `MistDock-0.1.0-Setup-x64.exe /S /D=…\.scratch\qa\install-target` 成功（目录、桌面 / 开始菜单快捷方式、`Uninstall` 项存在，`Run` 值不存在）；安装版完成上表 `Shift+Z → 资源管理器` 验证；静默卸载后安装目录、两个快捷方式、`Uninstall` 注册表项均消失，`Run` 值保持不存在 |

### 12.4 边界与未覆盖

- **真实 Figma 未实测**：为不改动用户账号 / 草稿内容，没有在 Figma 里实际拖放；以 Electron DropLab（与 Figma 同为 Chromium/Electron 的 OLE 文件目标，`dragover` 显式声明 `copy`）验证。长按 `Shift+Z` 期间 Chromium 目标接收正常（见 12.3）；资源管理器等原生外壳目标靠 12.2 的修饰键临时抬起来实现「复制」（桌面、开始菜单等其它外壳落点未单独实测）。
- **修饰键左右侧**：真机注入只用了左侧 Ctrl / Shift；右侧（Extended 扫描码）由 `keybd_event` 映射实现并仅做了虚拟键状态级验证（注入抬起 / 按下后 `GetAsyncKeyState` 的 L/R 状态正确），未用真实右手按键跑完整拖放。
- **极端输入时序**：若用户在拖拽中先松开修饰键、拖放结束后才松开主键，恢复的合成按下会在主键松开时由 `handleHoldRelease` 清理；若用户一直按住主键，恢复的合成修饰键与物理同侧，会在物理松开时自然清除。未对「主键按住超过 60 s 失效保护」与拖拽叠加的组合做专门测试。
- **`Win` 键**：不参与修饰键屏蔽（`Super` 组合不在 Windows 外壳拖放效果判定内）。
- **测试环境注意**：验证中曾出现「资源管理器被其它窗口遮挡时放下落到前景窗口」导致误判为拒收；将资源管理器置前后复测通过，不属于产品逻辑问题。

## 13. 阶段 4 后修复：圆角、液态玻璃与透明度（2026-12-22）

### 13.1 现象与定位

- 反馈：「圆角没切好，液态玻璃质感也没了，透明度调了没有用」。
- 复现环境：Windows 11 单屏 2560×1600 @150%，开发版 + 隔离 profile（面板 1040×680、圆角 24、透明度 65%、模糊 30，引用模式）；真实桌面上是浅色浏览器窗口，背景改用一块铺满屏幕的彩色渐变卡片窗口（Electron 测试背景）便于观察玻璃。三个问题都能稳定重现：
  - **圆角**：查询 HWND 区域（`GetWindowRgn`）显示 `SetWindowRgn` 确实生效（区域类型 3，`PtInRegion(1,1)=0`、`PtInRegion(100,100)=1`），但像素采样显示窗口物理矩形四角（如 (501,255)）仍被亚克力覆盖（(91,243,238) 等背景混色）——DWM Acrylic（`DWMWA_SYSTEMBACKDROP_TYPE`）由 DWM 铺满整个 HWND，**不理会 `SetWindowRgn`**，CSS 圆角面板之外因此露出一圈方形亚克力，圆弧边缘也被 1-bit 区域裁得参差。试验 `DWMWA_WINDOW_CORNER_PREFERENCE=DWMWCP_ROUND`（移除区域后）确实能让 DWM 以抗锯齿方式裁切亚克力，但圆角半径固定为系统值（约 8 DIP），无法跟随 12–40 px 设置，放弃。
  - **透明度**：`settings.update({appearance:{opacity}})` 正确更新了 `--glass-opacity` 与 `.glass-tint` 的 alpha（0deg 处 0.15 / 0.39 / 0.6），但画面采样变化很小（(700,300)：253,180,142 → 253,191,158 → 253,200,172）；Acrylic 自带系统色调占主导，且 `.glass-sheen` 高光层 alpha 固定不随透明度变化。
  - **液态玻璃质感**：面板上的 `backdrop-filter: blur(30px)` 在透明桌面窗口上对桌面背景无效，模糊强度滑块只影响面板内嵌层；Acrylic 的大半径模糊 + 系统色调让面板显得灰白发平，失去了阶段 1 截图里那种通透的彩色折射感。

### 13.2 修复内容

默认玻璃实现改为 **`backdrop-glass`（实时背景采样液态玻璃）**：窗口是普通透明窗口，面板内部实时采集「面板背后的桌面」，由 CSS 模糊、调色并按设置裁切；Acrylic 降为 `MISTDOCK_GLASS_MODE` 可选的排障模式。

- **模式与窗口**（`src/shared/glass.ts` 新增、`src/shared/types.ts`、`src/main/window.ts`）：
  - `GlassMode` 新增 `'backdrop-glass'` 并设为默认；`MISTDOCK_GLASS_MODE` 仍接受 `transparent-acrylic` / `native-acrylic` / `css-fallback`。`resolveWindowRegion()` 只对两种 Acrylic 模式为真。
  - `backdrop-glass`：`transparent: true`、`backgroundColor: '#00000000'`、`hasShadow: false`、`roundedCorners: false`、不设置 `backgroundMaterial`；`padding = 40`（透明边距承载 CSS `box-shadow`），不设圆角窗口区域。圆角完全由面板的 `border-radius` + `overflow: hidden` 裁切，任意 12–40 px 都有抗锯齿；外阴影由 CSS 在透明边距中绘制。
  - 面板尺寸 / 缩放 / 移动 / 显示位置的 `padding` 换算沿用 `windowPosition.ts` 的既有实现（`expandPanelToWindow` / `insetWindowToPanel` / `computeResizeBounds`）。
- **把自身排除出屏幕采集**：`win.setContentProtection(true)`（Electron 封装 `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`）。最初用 koffi 直接调用 `SetWindowDisplayAffinity`，创建后虽返回成功，但窗口显示后探针读到有效 affinity 变为 0，采集帧里出现 MistDock 自身的递归画面与光标；改用 Electron API 并在 `showWindow()` 中**先显示窗口、再次 `setContentProtection(true)`，然后才向渲染进程发送 `ui:show`**，之后探针读到可见 / 隐藏时 affinity 均为 `0x11`，采集帧中不再出现 MistDock 自身。排除被系统拒绝（`isContentProtected()` 为假）时回退 `css-fallback`。
- **采集流与布局**（`src/main/window.ts`、`src/renderer/src/hooks/useBackdropCapture.ts` 新增、`src/renderer/src/lib/backdrop.ts` 新增、`src/shared/api.ts`、`src/preload/index.ts`）：
  - 主进程 `session.setDisplayMediaRequestHandler` 响应渲染进程的 `getDisplayMedia()`，按窗口所在显示器（`screen.getDisplayMatching`）返回对应屏幕源。`desktopCapturer.getSources()` 在本机首次需 1.2–2.7 s，最初放在请求处理函数中导致每次呼出玻璃要等 1.1–1.4 s；改为启动时预热并缓存屏幕源、显示器变化时（去抖 400 ms）重新枚举，之后 `getDisplayMedia()` 约 95 ms、首帧约 90 ms。
  - 新增 IPC：`window:backdrop-info`（invoke）、`window:backdrop-changed`（推送 `{windowBounds, displayBounds, displayId, scaleFactor, available}`，窗口移动 / 缩放 / 显示 / DPI 变化时发送）、`window:cursor`（光标透镜用）。
  - 采集档位：模糊强度 ≥ 6 px 时请求 `height ≤ 720`、15 fps（Chromium 保持 16:10 给出 1152×720）；模糊 0–5 px（界面上的「关闭」）时请求原生分辨率、24 fps，让关闭模糊时背后画面保持清晰；跨过 6 px 阈值会重建一次采集流（约 0.2 s 淡入）。采集流只在 `GlassPanel` 挂载（面板可见）期间运行，卸载即停止全部轨道；窗口移到其它显示器时按新 `displayId` 重新采集。
  - `computeBackdropVideoLayout()`：把整屏采集帧按 `displayBounds - windowBounds - padding` 定位在面板内（面板坐标原点在透明边距内侧），使采集帧中「面板背后的区域」与面板位置逐像素对齐；副屏（负虚拟桌面坐标）同样适用。
  - 光标：系统采集流总会把鼠标指针合成进帧（实测 `getDisplayMedia({video:{cursor:'never'}})` 与 legacy `getUserMedia` 的 `cursor` 约束均被忽略，轨道设置始终 `cursor: always`）。主进程在面板可见期间每 33 ms 读取 `screen.getCursorScreenPoint()`，**仅在位置变化时**推送，并在显示后 140 ms 补发一次初始位置（覆盖「光标静止且面板挂载晚于首次推送」的情况），隐藏 / 崩溃 / 退出时停止；渲染进程在 `requestAnimationFrame` 中直接写 DOM（不触发 React 重渲染），在真实光标下方放一枚 120 px 的模糊透镜（`backdrop-filter: blur(28px)` + 径向遮罩淡出，`computeCursorPadOrigin()` 计算位置），把采集到的指针副本化开；光标在面板外时透镜隐藏。
- **渲染与样式**（`src/renderer/src/components/GlassPanel.tsx`、`App.tsx`、`styles/index.css`、`SettingsPanel.tsx`、`hooks/useExternalDrop.ts`、`LibraryView.tsx`、`electron.vite.config.ts`）：
  - `GlassPanel` 在 `backdrop-glass` 模式下渲染 `<video class="glass-backdrop">`（捕获流、静音）与 `<div class="glass-cursor-pad">`；`.glass-backdrop` 由 `filter: blur(var(--glass-blur, 30px)) saturate(185%) brightness(1.04)` 实时模糊，首帧到达后 160 ms 淡入；`.glass-panel` 移除无效的 `backdrop-filter`，图层顺序改为 video(0) → 光标透镜(0) → 色调(1) → 噪点/高光(2) → 内容(3) → 镜面描边(6)。
  - `.glass-sheen` 的高光 alpha 改为随 `--glass-opacity` 缩放（亮色 `*0.62` / 蓝光 `*0.22`，暗色 `*0.26` / `*0.24`），`.glass-tint` 保持原系数；透明度滑块现在同时驱动色调与高光，低透明度通透、高透明度厚实。状态栏玻璃模式显示「液态玻璃」；`css-fallback` 或采集失败时面板加 `.is-fallback`（更不透明的底色，保证可读）并显示「半透明回退」。
  - 设置页说明文案更新为实时背景采样玻璃的语义；`index.css` 头部注释更新。
  - CSP 增加 `media-src 'self' blob: mistdock:`。
  - 透明边距的拖放：`useExternalDrop` 新增 `shadowPadding`，落在面板外 40 px 透明阴影边距内的 drop 不收藏并结束悬停；边距上的点击继续由 `App.tsx` 既有逻辑 `setIgnoreMouseEvents(true, {forward:true})` 穿透到下层窗口。
- **测试**：新增 `tests/backdrop.test.ts` 9 项（玻璃模式解析 2 项、`computeBackdropVideoLayout` 4 项、`computeCursorPadOrigin` 3 项）；共 **14 个文件、236 项**全部通过，`npm run typecheck` 无错误。构建产物：主进程 `out/main/index.js` 199,266 B，preload 5,748 B，渲染进程 `index-BvXZt-Ws.js` 1,235,918 B（原 1,227.21 kB）、`index-ukwlDSCW.css` 75,473 B（原 70.20 kB）。

### 13.3 验证（开发版 + 打包版）

说明：面板已排除在屏幕采集外，GDI 整屏截图只包含「面板背后的桌面」；「最终效果」截图 = 先抓面板背后的整屏截图，再把渲染进程的透明 CDP 截图按窗口物理位置叠加上去合成；圆角 / 透镜等细节用 CDP 截图放大核对。

| 场景 | 结果 |
| --- | --- |
| 圆角 12 / 24 / 40 px（亮色 + 暗色） | 面板四角均被平滑抗锯齿裁切，无方形亚克力残留；窗口矩形角点 alpha 为 0（CDP 截图像素 A=0），外阴影在透明边距内正常渐变（A=3 → 180 → 255 过渡）；镜面描边沿圆弧连续 |
| 透明度 25% / 65% / 100%（亮色，模糊 30，圆角 24） | 画面由通透彩色逐级变为厚实发白；(300,300) G 166 → 190 → 210，(840,600) G 46 → 75 → 101，(840,1000) R 23 → 60 → 93，逐级单调变化（完整采样见下表）；暗色 25% 通透、65% 沉稳，均正常可读 |
| 模糊 0 / 30 / 60 px（透明度 65%） | 0 px：采集流切到 2560×1600（24 fps 档），背后卡片与文字清晰可辨；30 px：1152×720 / 15 fps，柔和毛玻璃；60 px：1152×720，高度扩散；滑块切换后采集流自动重建并恢复 `is-live` |
| 实时更新 | 改变背后测试背景的颜色后，面板内模糊画面随之变化（无递归、无冻结）；面板隐藏时采集停止 |
| 窗口移动 | 用真实鼠标拖动标题栏：面板 / 窗口移到 (431,211) DIP，视频定位从 `left:-334; top:-170` 自动变为 `left:-471; top:-251`（= display − window − padding），背景映射保持对齐 |
| 拖边缩放 | 拖动右侧缩放手柄：面板宽 1040 → 1182，窗口 1121 → 1262，视频 `left/top` 不变（面板左上角未移动），`backdrop-changed` 同步；日志 `resize start dir=e` → `resize end (renderer)` |
| 光标透镜 | 模糊 0 时从采集帧可清楚看到烘焙的白色指针；启用透镜后同一位置指针消失、像素与周围平滑融合（CDP 截图看不出透镜边界）；光标 (1500,880) → (1700,1000) 物理像素时透镜 transform (469,275) → (602,355) 实时跟随；打包版光标静止在面板内，呼出后透镜 opacity=1、位置与光标 DIP 精确对齐（(1066,600) DIP） |
| 热键呼出 / 隐藏（开发版，`Ctrl+Shift+Space` 真实按键注入） | 按下 → 面板挂载 +188~294 ms（含 180 ms 阈值）；挂载 → `is-live` +220~254 ms；松开 → 隐藏 +129~155 ms |
| 热键呼出 / 隐藏（免安装打包版，真实按键） | 按下 +178 ms 显示，+417 ms 首帧就绪（冷启动首次采集）；松开 +157 ms 隐藏；状态栏「液态玻璃」，视频 1152×720 |
| 静默安装版 | `packaged=true`、`version=0.1.0`；真实热键呼出后 `is-live`、1152×720、透镜已定位、松开隐藏正常 |
| 打包版拖出回归 | 免安装版固定面板中把 `拖出测试.png` 从卡片拖到 Electron DropLab：`drag out start items=1` → `drag out ended after 785 ms`，DropLab 收到原路径文件（1,372,585 B，effect=copy），样本原文件保留 |
| `MISTDOCK_GLASS_MODE=css-fallback` | 无 `<video>`、面板带 `is-fallback`、状态栏「半透明回退」，界面可读 |
| 点击 / 设置 | 真实鼠标点击齿轮按钮打开设置页，控件与页面在玻璃上正常显示与交互 |
| CPU（可见、空闲，主进程 + GPU + 渲染进程） | 最终实现（720p 级 15 fps、模糊 30、光标静止）：0.359 + 0.250 + 0.063 = 0.672 s / 5 s（约单核 13%）；对比全分辨率 30 fps（2560×1600）：0.42 + 0.44 + 0.61 = 1.47 s / 4 s（约 37%）；隐藏后主进程 0.016 s / 4 s，其余为 0 |
| 静态检查 / 测试 | `npm run typecheck` 通过；`npx vitest run` 14 个文件 236 项全部通过 |

透明度像素采样（CDP 截图像素，物理 px）：

| 测点 | 25% | 65% | 100% |
| --- | --- | --- | --- |
| (300,300) | 254,166,40 | 254,190,99 | 255,210,145 |
| (840,300) | 21,176,197 | 56,188,206 | 86,198,212 |
| (840,600) | 254,46,220 | 253,75,223 | 254,101,228 |
| (840,1000) | 23,255,224 | 60,254,228 | 93,254,232 |
| (500,900) | 255,94,23 | 254,116,55 | 254,135,84 |

> (840,1000) 的 G 通道接近饱和，该点的 R 通道 23 → 60 → 93 更能代表变化。

### 13.4 打包产物与安装验证

| 项目 | 数值 |
| --- | --- |
| `release/MistDock-0.1.0-Setup-x64.exe` | 122,694,020 B（约 117.0 MiB），SHA256 `cdb29e130ce455c0196bd61df1530b51b9eb7fd70e638a3039d11acd53904aa2` |
| `release/MistDock-0.1.0-Setup-x64.exe.blockmap` | 129,862 B |
| `release/win-unpacked/resources/app.asar` | 1,759,897 B，SHA256 `ff85e44050dbb12022bee8ca804af359228bd76ebdba2558464ffb9ea7e1ad2b` |
| 构建命令 | `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ npm run dist`（含 build + pack + nsis；未签名，日志提示跳过签名） |
| 免安装版 | 以 `MISTDOCK_USER_DATA` 隔离 profile 启动：`packaged=true`、`created glassMode=backdrop-glass transparent=true padding=40 region=false`；真实热键呼出 / 隐藏、液态玻璃、透镜、状态栏、拖出到 DropLab 均通过（见 13.3） |
| 静默安装 | `MistDock-0.1.0-Setup-x64.exe /S /D=…\.scratch\qa\install-target` 退出码 0；安装目录含 `MistDock.exe` 与 `Uninstall MistDock.exe`，桌面与开始菜单 `MistDock.lnk` 存在，`Uninstall` 注册表项存在，`Run` 值不存在 |
| 已安装版运行 | 隔离 profile 启动：`packaged=true`；真实热键呼出后 `is-live`、1152×720、透镜位置与光标对齐、松开隐藏；日志 `shown reason=hotkey` / `hidden reason=hotkey` |
| 静默卸载 | `Uninstall MistDock.exe /S` 退出码 0；安装目录、桌面与开始菜单快捷方式、`Uninstall` 注册表项全部清除，`Run` 值保持不存在 |

### 13.5 截图索引（新增 4 张，`docs/screenshots/`）

- `phase4-glass-light-65.jpg`、`phase4-glass-light-25.jpg`、`phase4-glass-light-100.jpg`：亮色主题、模糊 30、圆角 24 下透明度 25% / 65% / 100% 的合成效果（彩色测试背景）。
- `phase4-glass-dark-65.jpg`：暗色主题、透明度 65% 的合成效果。

### 13.6 边界与未覆盖

- **屏幕采集的副作用**：面板通过 `WDA_EXCLUDEFROMCAPTURE` 排除在采集之外，因此面板可见时不会出现在录屏、截图工具或屏幕共享里（该区域显示面板背后的内容）；受硬件保护 / DRM 的内容在玻璃中可能呈黑色。这是实时背景采样方案的必要条件（否则会出现递归画面）。
- **采集源预热**：`desktopCapturer.getSources()` 冷启动在本机需 1.2–2.7 s，预热在后台进行；若启动后立即呼出且预热尚未完成，首次玻璃就绪会等待预热结束（面板先显示色调层）。
- **多显示器**：窗口跨屏时只采集窗口中心所在的那块屏，跨出部分只显示色调层；显示器增删 / DPI 变化会刷新采集源与背景映射，但本次只在单屏 150% 环境实测，多屏切换未实机验证。
- **光标透镜**：高速甩动鼠标时透镜可能短暂落后于轨迹；模糊关闭 + 最低透明度下最明显。真实光标本身由系统绘制在窗口之上，不受影响。
- **拖入回归**：本次只对「从面板拖出到 DropLab」做了真实鼠标回归（原生资源管理器目标与修饰键屏蔽逻辑未改动，未重跑）；设置页、缩放、移动、点击等用真实鼠标验证；外部拖入的阴影边距过滤仅由类型检查与逻辑覆盖，未再跑资源管理器拖入。
- **legacy Acrylic 模式**（`MISTDOCK_GLASS_MODE=transparent-acrylic|native-acrylic`）保留代码路径但本次未做视觉回归；`css-fallback` 已验证。
- **真实 Figma / 其它 AI 工具**：沿用阶段 4 的处理，不操作真实账号，拖出以 DropLab 作为同类 Chromium/OLE 目标。
- **CPU 数据**：为单机（Windows 11、2560×1600 @150%）空闲采样，随显卡、屏幕分辨率、背景内容变化；面板可见时持续有 15 fps 采集，隐藏后归零。
