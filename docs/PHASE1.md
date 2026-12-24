# 阶段 1 验收记录：桌面壳

> 日期：2026-12-20 · 版本：0.1.0 · 平台：Windows 11（26300）
>
> 注（2026-12-21）：项目随后决定仅支持 Windows、不再支持 macOS，相关代码、测试与资源已在后续清理中移除（因此当前测试数量少于本文记录）。本文中 macOS 相关条目仅作阶段 1 的历史记录。

阶段 1 的目标是把"按住快捷键 → 液态玻璃窗口出现 → 松开/失焦/Esc 隐藏"的桌面壳做扎实，并验证后续阶段依赖的底层能力（原生按键状态轮询、原生背景模糊、自定义缩放、位置持久化）。文件拖入 / 拖出、缩略图、收藏库均在阶段 2 起实现，不在本次范围内。

## 1. 验收环境

| 项目 | 值 |
| --- | --- |
| 系统 | Windows 11 家庭中文版 10.0.26300 |
| 显示 | 单屏 2560×1600 物理，150% 缩放（1707×1067 DIP 工作区） |
| Electron | 45.8.2（Chromium 156.0.8078.159，内置 Node 24.24.0） |
| 宿主工具链 | Node 26.13.0 / npm 11.20.0，无 Rust / MSVC |
| 原生模块 | koffi 3.5.1（预编译二进制，随包加载 `user32.dll` / `gdi32.dll`） |
| 浏览器 | Chrome 159.0.8154.108（独立测试 profile，全屏 `--app` 模式） |
| 配置文件 | `%APPDATA%\MistDock\config.json`（本机为 MSIX 重定向目录，见 §4.3） |

## 2. 交付内容对照

| 计划项 | 结果 | 位置 |
| --- | --- | --- |
| 1. 安装依赖并验证 Electron、koffi 与 `node:sqlite` | 完成 | `scripts/ensure-electron.mjs`；`node:sqlite` 在 Electron 45 内置 Node 中实测可用（SQLite 3.54.1） |
| 2. 主进程、预加载与渲染骨架 | 完成 | `src/main`、`src/preload`、`src/renderer` |
| 3. 全局长按与显示/隐藏状态机 | 完成 | `src/main/hotkey.ts`、`src/main/window.ts`、`src/main/native/keys.ts` |
| 4. 玻璃窗口、动效、托盘与多屏定位 | 完成（多屏逻辑仅单测） | `src/main/window.ts`、`native/windowShape.ts`、`tray.ts`、`GlassPanel.tsx` |
| 5. 自定义缩放移动与配置持久化 | 完成 | `src/main/windowPosition.ts`、`config.ts`、`ResizeHandles.tsx` |
| 6. 实机验证阶段 1 验收项并修复 | 完成 | 本文 §3–§5 |
| 7. 阶段 1 说明与验收记录 | 完成 | `README.md`、本文 |

## 3. 实机验收清单

验收通过脚本注入真实输入（`keybd_event` / `mouse_event` / `SetCursorPos`，均为 DPI 感知）并对照主进程日志与截图完成。

### 3.1 全局长按快捷键

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 注册默认快捷键 | `Control+Shift+Space` 注册成功，原生轮询可用，进入 hold 模式 | 通过 | 日志 `registered Control+Shift+Space (Ctrl + Shift + Space); threshold=180ms; mode=hold` |
| 短按（88 ms） | 不显示 | 通过 | `trigger received; waiting for hold threshold` → `released before hold threshold; no show`，无 `shown` 日志 |
| 按住 ≥ 180 ms | 到阈值后显示 | 通过 | `hold threshold 180ms reached; showing window`（trigger 后 187 ms）→ `shown reason=hotkey pinned=false`（+15 ms） |
| 松开 | 隐藏 | 通过 | `chord released; requesting hide`（keyup 后约 60 ms，含 2 次采样防抖）→ `hidden reason=hotkey via=renderer`（退出动画 180 ms，实际 223 ms / 197 ms） |
| 按住自动重复触发 | 不重复弹出 | 通过 | 代码在 `keyDown` 时忽略重复 trigger；单测覆盖 |
| 60 s 卡键保护 | 状态复位，可再次呼出 | 通过（单测） | `tests/hotkey.test.ts` |
| 强制切换降级 `MISTDOCK_FORCE_TOGGLE=1` | 按一次显示并保持，再按一次隐藏 | 通过 | `native polling available; mode=toggle` → `toggle mode: showing window after 180ms` → 松手后不隐藏；第二次按键 `second press; requesting hide` → `hidden reason=hotkey` |

### 3.2 玻璃窗口与主题

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| Windows 11 原生 Acrylic 模糊 | 背景透出并模糊 | 通过 | [phase1-light.jpg](screenshots/phase1-light.jpg)、[phase1-fullscreen-chrome.jpg](screenshots/phase1-fullscreen-chrome.jpg)（面板内可见背景渐变色被模糊混合） |
| 24 px 圆角 | 四角圆润，无亚克力光晕 | 通过 | 亮 / 暗截图；缩放后角部放大检查仍为圆角。评审阶段发现圆角区域此前实际未生效（见 §4.3），修复后重新截取了全部截图并放大检查了四角 |
| 亮 / 暗主题跟随系统 | 亮色乳白玻璃、暗色烟灰玻璃 | 通过 | [phase1-light.jpg](screenshots/phase1-light.jpg)、[phase1-dark.jpg](screenshots/phase1-dark.jpg)（`MISTDOCK_THEME=dark` 验证） |
| 入场动画 | 淡入 + 轻微模糊 + `scale 0.92→1` | 通过（连拍帧检查） | [phase1-animation.jpg](screenshots/phase1-animation.jpg)（16 帧连拍拼图，最终参数）：整窗 `setOpacity` 0→1（140 ms `easeOutCubic`）让原生 Acrylic 随内容一起淡入，不再"空白玻璃先弹出"；内容层 Framer Motion spring（`stiffness 820 / damping 48 / mass 0.6`，opacity 0→1、blur 10→0）。轨迹显示：按键后约 244 ms 面板开始可见，约 430–490 ms 内容完全清晰 |
| 退场动画 | 180 ms 内缩小、模糊、淡出 | 通过 | 连拍帧：内容缩小变淡（180 ms）的同时整窗透明度 1→0（180 ms `easeInOutSine`），约 190 ms 后隐藏 |
| 降低动态效果 | 尊重 `prefers-reduced-motion` | 已实现 | `GlassPanel.tsx` 切换为 0.01 s 过渡 |

### 3.3 显示 / 隐藏状态机

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 固定模式（二次启动 / 托盘） | 以固定模式显示 | 通过 | `second instance launched; showing window` → `shown reason=second-instance pinned=true` |
| 固定时按住再松开快捷键 | 松开后不隐藏 | 通过 | `chord released; requesting hide` 之后无 `close requested` / `hidden` |
| 固定时按 Esc | 取消固定并隐藏 | 通过 | `close requested (esc)` → `hidden reason=esc via=renderer` |
| 固定时点击外部 | 失焦隐藏 | 通过 | 真实点击桌面 → `blur event` → `close requested (blur)` → `hidden reason=blur via=renderer` |
| 点击图钉取消固定（未按住快捷键） | 取消固定并隐藏 | 通过 | `pin toggled -> false` → `close requested (unpin)` → `hidden reason=unpin via=renderer` |
| 显示后 220 ms 宽限内的失焦 | 不隐藏 | 已实现（单测无关，逻辑见 `window.ts`） | `BLUR_GRACE_MS = 220` |
| 隐藏后快捷键仍被按住（Esc/失焦收起） | 松开时不重复触发 | 通过 | `suppressCurrentHold`；实测失焦收起后日志 `chord released after suppression; ready for next press` |
| 拖拽期间延迟隐藏（阶段 2 预留） | blocker 解除后再隐藏 | 已实现，单测待阶段 2 | `setDragBlocker` + `pendingHideReason`；失焦请求在 blocker 生效时也会记为待处理 |
| 渲染进程崩溃 | 窗口隐藏，渲染进程自动重载，之后可再次呼出 | 通过 | 结束渲染进程 PID → `render process gone; hiding window` → 200 ms 后 `reload()` → `renderer ready`；再次长按 `shown reason=hotkey` 正常显示 |
| 长按期间原生轮询失效 | 已显示的窗口立即隐藏，并降级为切换模式 | 通过（单测） | `tests/hotkey.test.ts > hides a hold-shown window when native polling fails mid-hold, then behaves as toggle` |

> 说明 1：`Ctrl+Shift+Space` 按住期间再按 `Esc` 会被 Windows 识别为保留快捷键 `Ctrl+Shift+Esc`（任务管理器），任何应用都无法拦截；因此 Esc 收起只在窗口已固定 / 非长按修饰键状态下有意义。验收时注入 Esc 测试一度真的打开了任务管理器（已确认属系统行为）。
>
> 说明 2：`Esc` 收起依赖窗口拥有键盘焦点（渲染进程的 `keydown` 监听）。默认 `activateOnShow: true` 时窗口显示即调用 `win.show()` + `win.focus()`，因此单独按 Esc 可收起；若把 `activateOnShow` 设为 `false`（不抢焦点、避免打断 Figma / 浏览器输入），Esc 需要先点击面板才会生效，此时收起靠松开快捷键 / 点击外部。当前没有全局 Esc 钩子，如需要可在阶段 2/3 增加原生键盘钩子。

### 3.4 拖动、缩放与持久化

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 拖动东南角放大 | 左上角固定，宽高按光标位移变化 | 通过 | `resize start dir=se panel={374,190,960,640}` → `resize end (renderer) panel={374,190,1060,700}`（+100 / +60 DIP，与拖动量一致） |
| 拖动东北角放大 | 下边固定，向上 / 向右扩展 | 通过 | `resize start dir=ne …` → `panel={312,171,1100,752}`（见下方 ±1 DIP 说明） |
| 缩到低于最小值 | 夹取到 640×440 | 通过 | 拖到 460×300 → `resize end … panel={374,190,640,440}`，配置写入一致 |
| 超出工作区放大 | 不越过工作区边距 | 通过（单测） | `tests/windowPosition.test.ts > stops at the work area edge margin when growing` 等 |
| 拖动标题栏移动 | 位置更新并写入配置 | 通过 | 拖动 (-100,+50) 物理像素 → `moved; saved panel={312,221,1060,700}`，宽高保持 1060×700 不被 OS 取整污染 |
| 重启后恢复 | 尺寸与位置恢复 | 通过 | 先缩放并移动到 1140×743 @ (312, 221)，退出后重新启动再长按：`shown reason=hotkey pinned=false panel={"x":312,"y":221,"width":1140,"height":743}`（[phase1-restored.jpg](screenshots/phase1-restored.jpg)），`config.json` 中 `lastPanelBounds` 与 `displayBounds["817490178"]` 一致 |
| 缩放后圆角区域 | 圆角随新尺寸重新裁剪 | 通过 | 缩放后角部放大截图，圆角完整 |
| 跨屏 / 跨显示器的面板缩放 | 拉伸某条边时锚定对边，不把跨屏面板整体吸到单个屏幕 | 已修复（单测） | 评审发现 `computeResizeBounds` 末尾对整体再做了一次夹取，会导致跨屏面板跳动；已移除整体夹取，仅约束被拖动的边（`straddles two displays` 等 3 个用例） |
| 缩放中途收起 / 失焦 / 崩溃 | 正在进行的缩放结果仍写入配置 | 已修复（代码路径） | `beginClose` / `handleRendererGone` 先以 `hide` / `crash` 结束缩放并持久化；未单独自动化验证 |
| 位置模式 `cursor`（默认） | 当前屏首次居中；同屏记住上次位置；换屏重新居中 | 通过（单测 + 实机） | 同屏恢复见上；每个屏幕的位置分别存放在 `window.displayBounds[displayId]`；跨屏 / 换屏逻辑见 `tests/windowPosition.test.ts > computeShowPanelBounds` |
| 位置模式 `last` | 跨屏仍回到上次位置，屏幕不存在时回退居中 | 通过（单测） | 同上 |
| 屏幕分辨率 / DPI 变化 | 重新计算圆角区域；窗口不可见时回到光标屏 | 已实现 | `window.ts > registerScreenListeners`；多屏与混合 DPI 无实机条件 |

> ±1 DIP 说明：在 150% 缩放下，Windows 对窗口物理像素取整会让 DIP 尺寸出现 ±1 px 的抖动（例如记忆为 700 的高度在显示后测得 701，再从 701 起算缩放得到 752）。这是分数缩放下的正常取整误差；移动窗口时已固定保留配置宽高，不再受其影响。

### 3.5 全屏浏览器覆盖（核心场景）

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| Chrome 全屏（`--app --start-fullscreen`）下长按呼出 | 玻璃窗口显示在全屏网页之上，松开隐藏 | 通过 | [phase1-fullscreen-chrome.jpg](screenshots/phase1-fullscreen-chrome.jpg)、[phase1-light.jpg](screenshots/phase1-light.jpg)；该图是**全新启动后的第一次**呼出，日志 `shown reason=hotkey pinned=false` → `chord released; requesting hide` → `hidden reason=hotkey via=renderer` |
| 全新启动后第一次呼出不被全屏窗口压住 | 首次显示即在全屏 Chrome 之上 | 已修复并实测 | 初测时首次呼出窗口不可见（前台进程已是 MistDock，但 `WindowFromPoint(面板中心)` 仍返回 Chrome 渲染窗口）；修复见 §4.7，修复后用诊断脚本复查面板中心属于 Electron 渲染窗口，并重新截取了全部实机截图 |

### 3.6 工程与入口

| 用例 | 结果 | 证据 |
| --- | --- | --- |
| `npm run typecheck` | 通过（0 错误） | `tsc --noEmit` |
| `npm run build` | 通过 | electron-vite 产物输出至 `out/` |
| `npm test` | 通过（4 个文件，93 项） | Vitest 5.1.2 |
| `npm run dev` | 通过 | Vite 开发服务器 `http://localhost:5173/`，Electron 加载 dev URL，渲染正常并恢复上次几何 |
| 以构建产物启动（`electron .`） | 通过 | 上述全部实机用例均基于 `out/` |
| 单实例锁 | 通过 | 二次启动不产生新实例，改为通知已有实例显示窗口 |
| `node:sqlite`（阶段 2 存储依赖） | 通过 | Electron 内置 Node 24.24.0：`node:sqlite OK rows=[{"a":42}]`，SQLite 3.54.1 |

## 4. 关键技术决策与踩坑记录

### 4.1 Electron 45 而不是 Tauri 2

- Tauri 的 `dragDropEnabled: true` 会禁用 Windows 上的 HTML5 拖放，导致"浏览器页面内图片拖入 + 本地文件路径读取"无法共存；拖出仅社区插件且能力有限。
- Electron 45 的 `webContents.startDrag({ files, icon })` 可直接给出真实 OS 文件拖拽，满足阶段 2 拖到 Figma / AI / 浏览器的硬需求。
- 本机没有 Rust / MSVC 工具链，验证 Electron 路径成本最低。

### 4.2 松开检测：koffi 轮询 + 诚实降级

Electron `globalShortcut` 只有 keydown，没有 keyup。`HoldHotkeyController` 在收到 trigger 后每 16 ms 轮询一次物理按键状态：

- Windows：`user32!GetAsyncKeyState`（修饰键 `VK_CONTROL(0x11)` / `VK_SHIFT(0x10)` / `VK_ALT(0x12)` / `VK_LWIN·RWIN`，普通键查表得到 VK）。
- macOS：`CoreGraphics!CGEventSourceKeyState` + `CGEventSourceFlagsState`。
- 连续 2 次采样为"已松开"才判定松开，避免偶发丢帧。
- 轮询库加载失败或运行时抛错 → 自动切换为切换模式（状态栏 / 托盘文案如实提示，不伪装成长按）。
- 60 s 兜底定时器防止按键状态卡死。

### 4.3 Windows 玻璃：Acrylic + 圆角区域 + 整窗淡入

实测踩坑与最终方案：

1. **透明窗口 + `backgroundMaterial: 'acrylic'` + 40 px 透明边距（用于 CSS 外阴影）**：DWM 会把 Acrylic 铺满整个 HWND，包括透明边距，形成一圈明显的磨砂光晕（见已删除的实验截图）。不可用。
2. **不透明原生 Acrylic（`transparent: false`）**：Electron 45 下窗口是直角且没有外阴影（electron/electron#43075）。不可用。
3. **最终方案**：`transparent: true` + `backgroundMaterial: 'acrylic'` + `padding = 0`（Windows 默认）+ `SetWindowRgn`（`gdi32!CreateRoundRectRgn`，半径按 `GetDpiForWindow` 换算为物理像素）裁出 24 px 圆角；缩放 / 移动 / DPI 变化后重新应用区域。
4. **圆角区域实际未生效的隐藏 bug（代码评审发现并修复）**：`win.getNativeWindowHandle()` 返回的是装着 HWND 的 Node `Buffer`；koffi 把 Buffer 传给 `void *` 参数时传进去的是 **Buffer 自身的内存地址**，而不是 HWND 值。`SetWindowRgn` 因此拿到无效句柄返回 0（`GetLastError = 1400 ERROR_INVALID_WINDOW_HANDLE`），圆角区域从未真正应用，之前截图里的"圆角"只是 DWM 对透明窗口边缘的观感。修复：`native/windowShape.ts` 增加 `decodeHwnd = (buf) => koffi.decode(buf, 'void *')`，并在 `CreateRoundRectRgn` 返回空、`SetWindowRgn` 返回 0 或抛异常时记录警告日志、返回布尔值。独立脚本实测：`SetWindowRgn(原始 Buffer) = 0 err 1400`，`SetWindowRgn(koffi.decode 后的 HWND) = 1`；修复后放大四角截图确认真实圆角（此前实验截图均已作废，`docs/screenshots/` 中所有截图均为修复后重拍）。
5. **动画穿帮**：原生 Acrylic 背景不随 CSS `transform` 缩放，连拍发现窗口出现后的前 100–150 ms 是一块全尺寸空白磨砂板。解决办法：显示时先 `setOpacity(0)`，`win.show()` 后 140 ms `easeOutCubic` 升到 1；隐藏时 180 ms `easeInOutSine` 渐隐到 0。Windows 透明窗口是分层窗口，实测 `setOpacity` 对 Acrylic 生效；内容层继续用 Framer Motion（入场 spring `stiffness 820 / damping 48 / mass 0.6`，scale 0.92→1、opacity、blur 10→0；退场 180 ms `[0.32, 0, 0.67, 1]`）。最终连拍见 [phase1-animation.jpg](screenshots/phase1-animation.jpg)。
6. **代价**：Windows 下没有外阴影（圆角区域裁剪掉了窗口外的一切）。面板通过 1 px 镜面高光描边、顶部 sheen 与底部内阴影保持轮廓感。后续可评估独立阴影层窗口或改用 DWM 原生圆角（但只有约 8 px 且不可配置）。

macOS 仍走 `vibrancy: 'under-window'` + `type: 'panel'` + 40 px 透明边距 + CSS 外阴影 + 透明边距点击穿透（`setIgnoreMouseEvents(true, { forward: true })`）。

### 4.4 位置记忆

- 计划确认的默认模式为 `cursor`（跟随光标所在屏幕）。为了同时满足"记住位置"的验收要求，实现为：**每个屏幕首次居中，之后记住该屏幕上的位置**；把光标移到另一块屏幕时在新屏幕居中。`last` 模式则忽略光标位置，始终回到上次位置（原屏幕不可用时回退居中）。
- 初始实现只有一个全局 `lastPanelBounds`，"cursor + 每屏记忆"在换屏后再回到原屏时会丢失原屏位置（评审发现）。现在 `window.displayBounds` 以显示器 id 为键分别记录每个屏幕的面板矩形，`lastPanelBounds` 作为回退；`cursor` 模式显示时优先取光标所在屏幕的条目（且仅当矩形中心仍在该屏工作区内），`last` 模式仍用 `lastPanelBounds`。`config.ts` 会清洗该映射（合法矩形、键长 1–128、最多保留最近 16 个屏幕）。
- 存储用下限与运行用下限分离：配置里的宽高下限是 320×240、上限 8192，使小屏幕（工作区小于 640×440）记住的面板不会被清洗成非法值；显示与缩放时再按 `min(最小面板, 工作区)` 夹取。
- 移动窗口只更新坐标、不更新宽高（避免分数缩放下的 ±1 抖动污染尺寸）；缩放时同时保存尺寸与位置。
- 托盘"重置窗口位置与大小"清空 `lastPanelBounds` 与 `displayBounds` 并回到 960×640。

### 4.5 自定义缩放

`BrowserWindow` 保持 `resizable: false`（避免 Windows 原生粗边框与透明圆角冲突），由渲染进程 8 个手柄发起 `resizeStart(direction)`；主进程每 16 ms 读取光标位置与 `GetAsyncKeyState(VK_LBUTTON)`，用纯函数 `computeResizeBounds` 计算新的面板矩形并 `setBounds`，同时刷新圆角区域；松开鼠标（原生轮询或渲染层 `pointerup` 兜底）后写入配置。

评审加固：`ResizeHandles.tsx` 只响应鼠标主键、按 `pointerId` 过滤事件、同一时间只允许一个手势，`setPointerCapture` 包在 try/catch 中，组件卸载 / `pointercancel` / 窗口 `blur` / 60 s 超时都会清理监听并结束手势；主进程在隐藏、关闭、渲染进程崩溃时先结束进行中的缩放并保存尺寸。`computeResizeBounds` 不再对结果做整体工作区夹取（只约束被拖动的边），修复了跨屏面板缩放时整体跳动的问题。

### 4.6 配置保存的 EXDEV 回退

本机 `%APPDATA%\MistDock` 位于 MSIX 重定向目录（`C:\WpSystem\...\LocalCache\Roaming\MistDock`，带 EFS 属性），同目录 `renameSync(temp, config.json)` 也会返回 `EXDEV`，导致首次缩放后配置丢失。`ConfigStore.save()` 现在在 `EXDEV / EPERM / EACCES` 时回退为"复制临时文件覆盖 + 删除临时文件"，普通目录仍优先原子重命名。

评审补充：`ConfigStore.get()` / `update()` 返回 `structuredClone` 副本，防止调用方绕过 `update()` 的清洗与持久化直接改动内存配置；`load()` 区分"读取失败"（文件暂时不可读：记录警告、使用默认值，但**不**隔离原文件）与"JSON 损坏"（先备份为 `config.json.corrupt-<ts>.json` 再回退默认值）；若本次启动读取失败后又被保存，会先把无法读取的原始文件复制为 `config.json.recovered-<ts>.json` 再覆盖，避免静默丢数据。

### 4.7 全屏覆盖与置顶重申报

验收中发现：**全新启动后的第一次**长按呼出，窗口虽已是前台且 `alwaysOnTop: true`，却仍被全屏 Chrome 盖住（诊断脚本显示前台进程是 MistDock，但面板中心点的 `WindowFromPoint` 属于 Chrome 渲染窗口）；第二次以后正常。原因是 Electron 在缓存的置顶标志已为 `true` 时会跳过 Win32 的 `SetWindowPos`，以 `alwaysOnTop: true` 创建的窗口从未真正被提到全屏窗口之上。

修复：`reapplyAlwaysOnTop()` 在 Windows 上每次显示后先 `setAlwaysOnTop(false)` 再 `setAlwaysOnTop(true)`，并调用 `win.moveTop()` 显式提到 z-order 顶部。修复后诊断脚本复查面板中心已属于 Electron 渲染窗口，并重拍了全部实机截图（包括全新启动后第一次呼出的 [phase1-light.jpg](screenshots/phase1-light.jpg)）。

### 4.8 代码评审与修复清单

阶段 1 收尾时做了一轮对抗式代码评审（主进程 / 渲染进程 / 快捷键 / 配置 / 窗口几何多维度审查 + 逐条反驳验证），共 16 条发现：1 条被证伪（渲染层 `setPointerCapture` 的竞态实际已处理），其余全部修复或在文档中如实记录。主要修复：

| 问题 | 修复 |
| --- | --- |
| 圆角区域因 Buffer 误当 HWND 从未生效 | `koffi.decode(..., 'void *')` + 失败日志（§4.3） |
| 全新启动首次呼出被全屏 Chrome 压住 | 置顶标志重新申报 + `moveTop()`（§4.7） |
| `cursor` 模式只有一个全局记忆位置 | `window.displayBounds` 按显示器记忆（§4.4） |
| 隐藏时检测鼠标是否在面板内依赖动画中的 `elementFromPoint` | 改为静止矩形数学判断 + rAF 节流 |
| 缩放进行中收起 / 崩溃丢失尺寸 | `beginClose` / `handleRendererGone` 先结束缩放并持久化 |
| 跨屏面板缩放时整体跳动 | `computeResizeBounds` 只约束被拖动的边 |
| 缩放手柄事件竞态 | `pointerId` 过滤、单手势、`pointercancel`/`blur`/超时/卸载清理（§4.5） |
| 快捷键 token 用到原型链成员（`toString` 等） | token 表改为无原型对象 + `Object.hasOwn` |
| macOS 上 `parseShortcut` 接受轮询器无法观测的 F21–F24 | 解析阶段按平台拒绝 |
| 小屏幕上面板尺寸被配置清洗成非法值 | 存储下限 320×240 与运行下限分离（§4.4） |
| 配置文件读取失败被当成损坏文件隔离 | 区分读取失败与 JSON 损坏，覆盖前保留备份（§4.6） |
| `ConfigStore.get()` 暴露内部对象 | 返回 `structuredClone` 副本 |
| 切换模式下收起动画期间的新按键被旧窗口的 `notifyWindowHidden` 清掉 | toggle 模式下 `showTimer` 存在时直接返回；hold 模式清显示定时器 |
| 长按显示后原生轮询中途抛错，窗口留在屏幕上 | 先通知 `onRelease` 隐藏再降级为切换模式 |
| 渲染进程崩溃后窗口残留 / 无法再呼出 | `handleRendererGone`：隐藏、复位状态、200 ms 后自动 `reload()` |
| 拖拽 blocker 生效期间的失焦请求可能丢失 | 记录 `pendingHideReason = 'blur'`，blocker 解除后收起 |

## 5. 自动化测试

`npm test`（Vitest 5.1.2，Node 环境）共 93 项，全部通过：

| 文件 | 覆盖点 |
| --- | --- |
| `tests/shortcut.test.ts`（22） | 别名 / 大小写 / 修饰键排序 / `CommandOrControl` 跨平台映射、格式错误输入、Windows 与 macOS 标签、`Esc` 禁用、原型链 token 拒绝（`toString` / `__proto__` 等）、macOS 上拒绝轮询器无法观测的 F21–F24、VK 与 macOS keycode 表 |
| `tests/windowPosition.test.ts`（31） | 尺寸夹取（含极小屏幕）、居中（含负坐标 / 非零原点 / 顶部任务栏）、交集与可用性、`rectCenterInWorkArea`、`cursor` 模式同屏记忆 / 换屏居中 / 越界回收、`last` 模式恢复与回退、8 方向缩放几何（锚定对边、最小尺寸、工作区边距、padding=0 恒等、跨屏面板原地缩放不跳动）、方向校验 |
| `tests/config.test.ts`（15） | 默认值（含 `displayBounds: {}`）、未知字段丢弃、数值夹取、非法类型与枚举回退、`lastPanelBounds` 校验、小屏幕的存储下限、超大矩形夹取与 `displayBounds` 清洗 / 容量上限、临时目录读写往返、副本隔离（`get()` 与 `update()`）、写盘前清洗、损坏 JSON 备份后回退、读取失败不隔离原文件 |
| `tests/hotkey.test.ts`（25） | 注册 / 注销 / 重注册、非法快捷键与注册冲突、阈值边界、自动重复忽略、2 次采样松开防抖、单次噪点抖动、短按取消、阈值瞬间已松开、`suppressCurrentHold`、60 s 兜底、轮询抛错降级、长按中途轮询失败立即隐藏、显示前失败不误触发隐藏、切换模式开关与重复保护、`notifyWindowHidden`、外部隐藏（Esc / 托盘）复位切换状态、收起动画期间的新按键不被旧窗口关闭清掉 |

## 6. 未验证项与已知限制

| 项目 | 状态 / 说明 |
| --- | --- |
| macOS 实机 | **未验证**（无 Mac）。Vibrancy、`type: 'panel'`、`setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })`、`CGEventSourceKeyState` / `CGEventSourceButtonState`、`trayTemplate.png` 模板图标均已按文档实现，但需要在 Mac 上补测 |
| 多显示器 / 混合 DPI | **未实机验证**（本机单屏）。定位、回退与夹取由纯函数单测覆盖；显示器热插拔回调无法在本机触发 |
| 托盘菜单点击 | 托盘创建成功有日志，二次启动与快捷键路径已实测；托盘菜单项（显示 / 重置位置 / 退出）与左键单击未做自动化点击，建议手动点一遍 |
| Windows 外阴影 | 缺失（原因见 §4.3），阶段 4 打磨时再评估 |
| `Ctrl+Shift+Esc` | 长按默认快捷键时再按 Esc 会打开任务管理器，系统保留，无法规避；松开 Ctrl+Shift 后再按 Esc 可正常收起 |
| `Esc` 与焦点 | `Esc` 由渲染进程 `keydown` 处理，需要窗口拥有焦点。默认 `activateOnShow: true` 显示时会聚焦；设为 `false` 后需先点击面板；没有全局 Esc 钩子 |
| 原生轮询实时失效 | 运行中轮询库抛错的降级路径（先隐藏已显示的窗口，再切到切换模式）由单测覆盖；实机以 `MISTDOCK_FORCE_TOGGLE=1` 验证了启动即降级 |
| 窗口被其他置顶工具抢占 | 使用 `alwaysOnTop(true)` 普通层级 + 每次显示重新申报；极端情况下（如其他程序也使用更高置顶层级）未做穷尽测试 |
| 8 个缩放手柄 | 实机拖动验证了 `se`、`ne` 两个角；其余方向由单测覆盖几何计算，同一代码路径 |
| `minimize` / 最大化 / 全屏按钮 | 阶段 1 不提供（面板式窗口，`skipTaskbar` + `alwaysOnTop`） |
| 设置面板 | 阶段 3。当前可通过 `config.json` 或环境变量验证 `theme`、`positionMode`、`hideOnEscape`、`hideOnClickOutside`、`activateOnShow` |
| 登录启动 / 打包 | 阶段 4；`launchAtLogin` 字段已持久化但开发环境不生效 |
| 自动更新 / Linux | 不在范围内 |

## 7. 复现验收的命令

```powershell
# 1. 静态检查与单测
npm run typecheck
npm test

# 2. 构建并以产物启动（保持终端运行，应用常驻托盘）
npm run build
$env:MISTDOCK_DEBUG = '1'; .\node_modules\.bin\electron .

# 3. 另开一个 PowerShell：模拟按住 3 秒后松开
powershell -ExecutionPolicy Bypass -File scripts\simulate-hold.ps1 -HoldMs 3000

# 4. 二次启动 → 固定显示；点击外部或按 Esc 隐藏
.\node_modules\.bin\electron .
powershell -ExecutionPolicy Bypass -File scripts\simulate-drag.ps1 -FromX 2300 -FromY 950 -ToX 2300 -ToY 950
```

日志位于 `%APPDATA%\MistDock\logs\main.log`（或启动终端的标准输出）。

## 8. 阶段 2 预告

- 拖入：窗口内 `dragover/drop` 接收 `File` 与浏览器图片 URL；拖拽悬停期间通过 `setDragBlocker('dragIn', true)` 阻止失焦 / 松键隐藏，放下或拖离后解除。
- 拖出：`webContents.startDrag({ files, icon })` 输出真实 OS 文件；拖拽期间 `setDragBlocker('dragOut', true)`。
- 存储：`node:sqlite`（已在 Electron 45 验证可用）索引 + `~/MistDock/library` 内容目录，引用模式（默认，不复制原文件）与复制模式。
- 缩略图：`nativeImage.createThumbnailFromPath` / `app.getFileIcon`，异步懒加载 + 缓存。
