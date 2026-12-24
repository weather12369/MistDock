# 阶段 5：快速收藏圆盘（已完成）

> 状态（2026-12-22）：**5A 技术验证、5B 主圈与入库、5C 子级外圈与设置开关/主题动效打磨、5D 打包验证与安装包重建全部完成并验收**。`release/` 下的免安装目录与安装包已重建为包含快速收藏圆盘的版本（见 §4），并在修复长按呼出期间滚轮滚动后再次重建（见 §5）。本文件按阶段记录。

需求：拖动文件时按住空格，在光标处弹出 Filee 风格的圆盘，拖到某个扇区松手即把文件放入对应文件夹（快速收藏）；收藏夹面板的长按快捷键保持不变，只用于浏览与拖出。交互取向已在方案阶段确认：仅资源管理器 / 桌面触发、顶层文件夹加悬停展开子级、固定顺序翻页、轻量磨砂材质、复用 `DonutGeometry.cs` 等 Filee（MIT）纯逻辑并保留署名。

## 1. 5A 技术验证（2026-12-22）

### 1.1 目标与环境

- 目标：确认真实资源管理器拖拽期间弹出的窗口能否收到 `DragEnter` / `DragOver` / `Drop`；`uiohook-napi` 能否在 Electron 45 下工作；拖拽中 Tab / 滚轮是否可达；以及空格作为触发键的真实行为。
- 环境：Windows 11 单屏 2560×1600 @150%（DIP 1707×1067）；Electron 45.8.2 / Chromium 156 / Node 24.24；`uiohook-napi@1.5.5`（MIT，`prebuilds/win32-x64/uiohook-napi.node`，N-API）；`koffi@3.5.1` 轮询作为对照。
- 方法：临时验证程序（`.scratch/qa5`，验证后已删除，未改动项目代码与依赖）：一个 520×520 DIP 的透明窗口（`transparent`、`focusable:false`、`skipTaskbar`、`alwaysOnTop('screen-saver')`、`showInactive()`），等待阶段整窗铺 `rgba(0,0,0,0.004)` 命中底色并隐藏圆盘（Filee 的 `HitBackground = #01000000` 做法），收到 `DragEnter` 后显示圆环。资源管理器打开临时文件夹（大图标视图，两件样本），用 `SendInput` 级别的绝对鼠标移动（`mouse_event` 的 `MOVE|ABSOLUTE`）与 `keybd_event` 注入真实低层输入；另用 uiohook 的 `mousemove` 事件确认注入生效。
- 重要教训：最初用 `SetCursorPos` 驱动的合成拖拽，拖影会跟随光标，但连资源管理器 → 资源管理器文件夹的移动都不触发（目标收不到 drop），无法用于验证 OLE 目标；换成 `SendInput` 绝对移动后，资源管理器之间可正常移动文件，验证结果才可信。

### 1.2 结果

| 项目 | 结果 |
| --- | --- |
| `uiohook-napi` 在 Electron 45 加载 / 启动 | 通过。`prebuilds/win32-x64` 预编译二进制直接加载，无需编译；`uIOhook.start()` 后收到 `keydown` / `keyup`（Space=57、Tab=15、Esc=1）、`mousedown` / `mouseup`（左键 `button=1`）、`mousemove`（物理像素坐标，与注入坐标一致）、`wheel`（`direction=3`、`rotation=±1`、`amount=3`）。npm 11 默认未运行其 `install` 脚本（`node-gyp-build`），但 require 时按 `prebuilds/` 解析成功 |
| 等待窗口收到 `DragEnter`（钩子模式） | 通过，4 次成功。空格先按下 → 在文件上按下左键 → 光标移动超过 6 px 时显示等待窗口（跟随光标）→ `DragEnter` 在窗口显示后 **14–40 ms** 到达（日志 `sinceArm` 18–44 ms），`types=["Files"]`；`DragOver` 为 `items=1`、接受 `dropEffect=copy` |
| 圆环显示与拖影 | 截图确认：`DragEnter` 后圆环立即可见，资源管理器的拖影（缩略图 + 「+ 复制」）绘制在圆环之上；资源管理器保持前台（`CabinetWClass`），窗口 `focused=false`，未抢焦点 |
| 圆环扇区松手 `drop` | 通过。`drop` 事件收到 `样例图片.png`（`image/png`，1,372,585 B，`webUtils.getPathForFile` 返回完整路径 `…\.scratch\qa5\files\样例图片.png`）；文件未被资源管理器移走 |
| 内孔（透明区域）松手 | `drop` 仍送达窗口（客户端坐标 (265,261) DIP，内孔中心 (260,260)），资源管理器没有收到这次放下、原文件未动。Electron 透明窗口的整个矩形都可被 OLE 命中并在应用层决定接受或吞掉 |
| 松空格取消 | 按住空格 → 拖到圆环 → 松开空格：窗口立即隐藏并收到 `dragleave`，**拖拽继续**；随后拖到另一资源管理器窗口松手，文件正常移动到目标文件夹 |
| **先拖后按空格** | **按下空格（或任意新键，测试了 A）会让资源管理器立即取消正在进行的拖拽**：拖影消失、文件不移动，即使没有任何 MistDock 窗口参与也一样。因此实现必须是「**先按住空格，再开始拖动**」；拖动已开始后的空格按下不进入待命（否则只会干扰资源管理器） |
| 按住空格不干扰拖拽 | 先按住空格再开始拖动（含拖拽期间合成的空格重复 `keydown`），拖到目标文件夹松手正常移动文件。选中文件后单独按住空格 5 s：资源管理器无预览窗格等可见变化 |
| 钩子 `mouseup` 与渲染进程 `drop` 的先后 | 钩子 `mouseup` 比渲染进程 `drop` 早 3–4 ms 到达。收到过 `DragEnter` 后不能因 `mouseup` 立即收起，必须等 `drop`（或 `dragleave`） |
| 拖拽中的滚轮 | 全局钩子收到 `wheel … DURING-DRAG`；光标下圆盘窗口的渲染进程也收到 `wheel`（`deltaY: -100` 两次）。两处都可用，计划以钩子为准（与 Filee 一致，不依赖命中） |
| 拖拽中的 Tab / Esc | 钩子收到 `keydown Tab … DURING-DRAG`（窗口未聚焦，渲染进程收不到键盘）；Esc 钩子可见，资源管理器自身也会以 Esc 取消拖拽 |
| 降级：koffi 轮询 | 用 `GetAsyncKeyState`（空格、左键）+ `screen.getCursorScreenPoint` / `dipToScreenPoint` 实现同一流程，第 2 次尝试成功（窗口显示后 36 ms 收到 `DragEnter`，`drop` 正常）；第 1 次因时间窗更紧未收到。只适合作为钩子不可用时的降级，且滚轮 / Tab 需另用轮询 |
| 屏幕边缘夹取 | 窗口按工作区夹取后圆环中心会偏离光标：光标 (661,334) 物理像素（222.7 DIP）时窗口被夹到 y=0，圆环中心落在 (661,390) 物理像素，偏 37 DIP。5B 需确定放置规则（建议圆环尽量以光标为圆心、整环夹入工作区） |
| 其它 | 拖拽期间若先松鼠标：钩子 `mouseup` 后 3–4 ms 仍会收到 `drop`；`drop` 之后松空格不影响结果态。验证中资源管理器与 Electron 进程完整性级别相同（High），未测 UIPI 不一致的情形 |

### 1.3 对 5B 的结论

1. **触发顺序**：仅当左键按下时空格已经按住，才进入待命；光标位移超过阈值（约 6 物理像素）后立即在光标处显示等待窗口并跟随光标，直到收到 `DragEnter`。
2. **窗口**：`transparent` + `focusable:false` + `skipTaskbar` + `alwaysOnTop('screen-saver')` + `showInactive()`；等待阶段整窗铺近透明命中底色（`rgba(0,0,0,0.004)`）并隐藏圆盘内容，收到带文件的 `DragEnter` 后再显示圆盘；整窗矩形吞掉 `drop`，内孔与圆环外松手都按取消处理。
3. **输入**：采用 `uiohook-napi@1.5.5`（MIT）作为全局钩子读取鼠标按下 / 移动 / 松开、空格、Tab、Esc、滚轮；钩子不可用时降级为 koffi 轮询（只有空格 / 左键 / Tab，无滚轮）。
4. **收起规则**：松空格（未放下时）立即隐藏，让拖拽回到原应用；`drop` 后进入结果态，`mouseup` 与松空格都不提前收起；`DragEnter` 之后、`drop` 之前的 `mouseup` 等待 `drop` / `dragleave`（约 600 ms 兜底）。
5. **圆盘几何与翻页**：移植 Filee `DonutGeometry.cs` 的扇区、命中与分组外圈算法；悬停展开延迟 160 ms、朝外移动立即展开、滚轮 300 ms 内只翻一次；Tab / 滚轮由钩子转发给圆盘渲染进程。

### 1.4 5A 遗留风险（5B–5D 处理）

- 打包后原生预编译二进制的加载（electron-builder 对 `uiohook-napi` 的 `prebuilds` 解包）需在 5D 验证。
- 真实物理键盘按住空格时系统自动重复事件（合成重复已通过）与真人节奏需在 5D 用真实按键复核。
- 桌面图标拖拽（前台为 `Progman` / `WorkerW`）未单独测试，5A 只测了资源管理器窗口（`CabinetWClass`）。
- 多显示器与混合 DPI、单次拖多个文件（`drop` 中 `files>1`）未测。
- 资源管理器以更高完整性级别运行时的 UIPI 限制未测（与现有拖入相同）。

### 1.5 清理

`.scratch/qa5`（验证程序、临时输入脚本、隔离测试文件夹、截图与日志）、下载到临时目录的 Filee 源码参考文件均已删除；验证中启动的 Electron 进程已结束，打开的两个资源管理器窗口已关闭；未改动项目代码、依赖与 `release/`，未触碰用户数据。验证期间屏幕上有用户自己的 MistDock 进程在运行，未操作它。

## 2. 5B 主圈与入库（2026-12-22）

### 2.1 实现概览

| 模块 | 内容 |
| --- | --- |
| `src/shared/disc.ts` | 圆盘常量（窗口 600 DIP、外径 172、内孔 78、间隙 5、圆角 14、每页 `收藏库 + 7` 个顶层文件夹）；从 Filee `DonutGeometry.cs` 移植的几何：顺时针从 12 点起算的角度、`hitTest`、圆角扇形 `wedge`（含二分求最大可用圆角）、`wedgePath`、子级外圈辅助函数 `subSpan / subMidAngle / subIndexAt`（5C 用）；目标构建与分页 `buildDiscTargets / getDiscPage`（排序与面板一致：`zh-Hans-CN` collator + id 兜底）；结果摘要 `summarizeDropResult / summarizeSkipped`（`ok / info / warn / error` 四种语气） |
| `src/main/discGesture.ts` | 纯手势状态机 `idle → pending → waiting → visible → settling → dropped`；只有左键按下时空格已按住且 `canArm()` 为真才进入 `pending`，位移超过 6 px 才 `arm`（再次检查 `canArm()`）；等待窗口跟随光标（20 px 阈值）；`dragEntered(hasFiles)` → `visible`；`mouseUp` 在 `visible` 进入 `settling`（600 ms 宽限等 `drop`）；`dropAccepted()` 只接受 `visible / settling`；Tab / Shift+Tab / 滚轮（300 ms 静默、`rotation=0` 忽略）翻页；松空格 / Esc / 超时结束。所有期限由 `tick(now)` 逻辑时钟检查，可注入时钟测试 |
| `src/main/native/inputHook.ts` | `uiohook-napi@1.5.5`（懒加载 `createRequire(__filename)`，缺失或加载失败只禁用圆盘不崩溃）：Space(57)、Tab(15, Shift 组合)、Esc(1)、左键按下 / 松开 / 移动、滚轮；回调异常不逃逸进钩子事件循环 |
| `src/main/native/foreground.ts` | koffi 调 `user32!GetForegroundWindow / GetClassNameW`，仅当：`CabinetWClass`（资源管理器窗口）、`ExploreWClass`、`Progman / WorkerW`（桌面，Win10 / Win11）时允许待命；探测不可用时 `canArm()` 为假 |
| `src/main/disc.ts` | `DiscController`：创建 600×600 DIP 透明、置顶（`screen-saver` 级）、`focusable:false`、`skipTaskbar`、`showInactive()` 的独立窗口（独立 `disc.html` 入口，同一 preload）；`arm` 时按光标（物理→DIP）居中并按最近显示器工作区夹取；`waiting` 阶段随钩子 `mousemove` 重新居中；`dragEntered` 后固定；结束时先发 `disc:reset` 清视觉再 `hide()`；100 ms 期限轮询仅在手势活跃时运行；渲染进程崩溃后销毁并重建 |
| `LibraryService` | 新增 `getDiscState()`（全部文件夹 + 错误文案）与公开 `addDropped()`（面板拖入 IPC 与圆盘共用同一实现）；入库后 `broadcastChanged()`，面板若可见同步刷新 |
| `WindowManager` | 新增 `isPanelVisible()`（可见或排队显示中）——长按面板打开期间不触发圆盘 |
| `src/preload/index.ts`、`src/shared/api.ts`、`src/shared/constants.ts` | `window.mistdock.disc`：`getState / addDropped / dragEntered / done / log / getPathForFile / onReset / onFlip`；新增 `disc:get-state / disc:reset / disc:flip / disc:drag-entered / disc:add-dropped / disc:done / disc:log` 通道 |
| `src/renderer/disc.html`、`src/renderer/src/disc/*` | `DiscApp`（DOM 拖放生命周期、命中与悬停、翻页、入库与结果态）、`DiscRing`（SVG 圆角扇形 + HTML 标签 + 中心 hub + 分页提示；仅 1 个目标时用圆环描边特判）、`disc.css`（亮 / 暗主题变量、8 色文件夹调色板与强调色根扇区、轻量磨砂质感 hub / 胶囊） |
| `electron.vite.config.ts` | 渲染进程多入口 `index` + `disc`；生产 CSP 注入两个 HTML（`disc.html` 已核对） |
| `electron-builder.yml`、`package.json` | `uiohook-napi@1.5.5` 加入依赖；`asarUnpack` 增加 `node_modules/uiohook-napi/**` 与 `node_modules/node-gyp-build/**`（打包验证留待 5D） |

交互规则（5B 定稿）：

- **触发**：仅资源管理器 / 桌面在前台、面板不可见时；先按住空格再按下左键拖动（拖动后再按空格不会触发，5A 已证 Explorer 会因此取消拖拽）。
- **等待 → 圆盘**：拖动超过 6 px 在光标处显示近透明命中窗口并跟随光标；Explorer 的 OLE `DragEnter` 带 `Files` 后显示圆盘并固定；非文件拖拽立即取消。
- **目标与翻页**：圆盘恒含「收藏库」（根）扇区 + 当前页最多 7 个顶层文件夹（子文件夹不进入主圈，留待 5C）；页数 > 1 时底部显示 `1 / 2 · 滚轮或 Tab 翻页`；滚轮向下 / Tab 下一页、滚轮向上 / Shift+Tab 上一页，循环翻页；翻页后按当前指针位置重新计算悬停。
- **悬停与松手**：悬停扇区放大高亮、hub 显示「松开放入 + 文件夹名」；未悬停显示「快速收藏 / 拖到目标文件夹」。松手命中扇区进入处理态（`正在收藏…`），调用 `collectDropEntries` + `library.addDropped(entries, folderId)`：成功 `已放入「X」/ N 项`（1.3 s），重复 `已在收藏中 / N 项`（整库去重，2.2 s），混合 / 失败 / 空拖入各有对应 `info / warn` 胶囊（2.2 s），随后 `done()` 收起。
- **取消**：内孔 / 圆环外 / 库不可用时松手直接 `done()` 不入库、文件留在原处；松空格、Esc 立即隐藏并允许拖拽继续；鼠标松开后 600 ms 无 `drop` 自动结束；等待 8 s、结果 15 s、单次手势 60 s 兜底。
- **安全**：圆盘窗口是独立 `webContents`，其 IPC 只接受圆盘窗口发送者（`isFromDisc`），不放宽面板的 `isTrustedSender`；禁止新窗口与导航；`sandbox: true`、`contextIsolation: true`。

### 2.2 类型检查、构建与单元测试

- `npm run typecheck` 通过（无错误）。
- `npm run build` 通过：`out/main/index.js`、`out/preload/index.js`、`out/renderer/index.html` + `disc.html`（带生产 CSP 与 `./assets/disc-*.js|css`）。
- `npx vitest run`：**16 个文件、277 项全部通过**（此前 236 项；5B 新增 41 项）：
  - `tests/disc.test.ts`（18 项）：角度 / 命中 / IEEE remainder、2–8 扇区圆角轮廓闭合与角度范围、退化细扇区、`wedgePath` 输出、子级外圈辅助函数、目标排序（`zh-Hans-CN` 把汉字排在拉丁字母前；不区分大小写平手按 id）、分页与循环（空库 / 8 个 / 15 个文件夹）、各类结果摘要。
  - `tests/discGesture.test.ts`（23 项）：先按空格、阈值、`canArm` 二次检查、空格重复、等待超时、跟随、非文件拖入、松空格 / Esc / 鼠标松开 / 宽限、滚轮静默与方向、Tab / Shift+Tab、`dropAccepted` 幂等与 15 s 超时、结果后松空格不影响、`reset`、`tick` 空转。

### 2.3 真机联调（开发构建 + 真实 OLE 拖拽 + 全局钩子）

- 环境：Windows 11 单屏 2560×1600 @150%；`MISTDOCK_USER_DATA` 指向 `.scratch/qa5/profile*` 隔离 profile（库为 `.scratch/qa5/library*`，引用模式）；`--remote-debugging-port=9333` 用 CDP 读取圆盘 DOM 状态与透明窗口截图，GDI 截屏核对真实屏幕合成；输入用 `keybd_event` + `mouse_event(MOVE|ABSOLUTE)` 注入真实低层输入（PowerShell 脚本，DPI 感知）。长按面板打开场景的配置把 `behavior.activateOnShow` 与 `hideOnClickOutside` 设为 `false`，这样面板可见时前台仍是资源管理器。
- 库：当前实例共 9 个文件夹（8 个顶层：待读 / 海报 / 灵感 / 稍后看 / 设计素材 / 视频 / 项目2 / 项目10；灵感下 1 个子级「灵感-子级」）。排序后第 1 页：收藏库、待读、海报、灵感、稍后看、设计素材、视频、项目2；第 2 页：收藏库、项目10。

| 场景 | 结果 |
| --- | --- |
| 启动 | 日志 `overlay window created (600x600)`、`global input hook started (uiohook-napi)`、`quick-collect ready (foreground probe ok)`、`overlay renderer loaded`；圆盘窗口初始 `phase=waiting`、无内容；主进程与用户自己的 MistDock 进程互不影响 |
| A 主流程：空格 + 拖「灵感-1.png」悬停「灵感」松手 | `arm phys=820,323 dip=547,215 win=247,0 folders=9 fg=CabinetWClass` → `drag entered files=true state=waiting win=247,0`（69 ms 后）→ 圆盘可见；悬停扇区随指针更新（收藏库 → 待读 → 灵感），hub「松开放入 / 灵感」，扇区放大高亮；松手 `disc drop target=… name=灵感 at=388,388` → `drop done: added=1` → 1.3 s 后 `renderer done state=dropped` → `end reason=done`；库中新增 `灵感-1.png`（folderId=灵感），原文件仍在 |
| B 翻页 + 第 2 页入库：拖「海报-2.png」 | 滚轮 `wheel +120` → 钩子 `rotation=-1` → `disc flip delta=-1 page=2/2 hover=收藏库`（第 1 页向上循环到第 2 页）；`wheel -120` → `delta=+1 page=1/2`；`Tab` → `delta=1 page=2/2`；`Shift+Tab` → `delta=-1 page=1/2`；Tab 不取消 Explorer 拖拽（仍 `visible`）；第 2 页渲染为两个半环（收藏库 / 项目10），底部 `2 / 2 · 滚轮或 Tab 翻页`；悬停「项目10」松手 → `added=1`、胶囊「已放入「项目10」/ 1 项」、库中 `海报-2.png` 归入项目10。滚轮向下 = 下一页、向上 = 上一页 |
| C / L 重复项与多文件 | 多选 2 个文件（`Ctrl+单击`）拖到「灵感」：`added=2`、胶囊「已放入「灵感」/ 2 项」，两项均入库到灵感；再次拖同一组 2 个文件到「灵感」：`added=0 duplicates=2`、胶囊「已在收藏中 / 2 项」（info，2.2 s 后 `end reason=done`）。重复判定按整库来源去重，因此不再声称「已在『目标文件夹』中」（见 2.4 修正①） |
| D 内孔松手 | 指针移到 hub 中心：无悬停高亮，hub 显示「快速收藏 / 拖到目标文件夹」；松手 → `disc drop cancelled (no target)` → `end reason=cancelled`，窗口隐藏；库条目数不变，原文件未动 |
| E 松空格后拖拽继续 | 拖到圆盘可见时松开空格：`end reason=space-up`、圆盘立即隐藏；拖影继续，移到另一个资源管理器窗口（target 文件夹）松手 → 文件被 Explorer 移动（源目录剩 2 项、target 出现 `笔记-3.txt`），期间没有任何 `disc drop` 日志 |
| F 拖拽中按 Esc | 钩子 `input escape` → `end reason=escape`，圆盘卸载隐藏；Explorer 自身取消拖拽，文件未动，前台仍是资源管理器 |
| G 面板打开时不触发 | 注入按住 `Ctrl+Shift+Space` 超过阈值：`shown reason=hotkey pinned=false`（`activateOnShow=false`，前台保持 `CabinetWClass`）；保持按键按住、在资源管理器里按下左键拖动超过阈值：只有 `input space down`，**没有 `arm`**，圆盘保持未挂载；松开按键后 `hidden reason=hotkey`。注：玻璃面板被 `WDA_EXCLUDEFROMCAPTURE` 排除，GDI 截屏看不到面板属预期 |
| I 空白区域空格 + 拖选（无 OLE 拖拽） | 按住空格在资源管理器空白处拖选：`arm …` 显示命中窗口但不会收到 `DragEnter`（不出现圆环）；松开左键 → `end reason=left-up` 立即隐藏，没有残留窗口 |
| J 空库（新 profile，0 文件夹）+ 拖入根目录 | 圆盘为单个强调色整环（`singleCircle=true`、无分页提示、hub「松开放入 / 收藏库」）；松手 `target=root name=收藏库 at=300,175` → `drop received folder=root`、`added=1`、胶囊「已放入「收藏库」/ 1 项」，条目 `folderId=null` |
| M 库不可用（`libraryPath` 指向一个文件使打开失败） | 圆盘只有一个「收藏库」整环，hub 显示警告图标、「收藏库不可用」与两行省略的错误详情；悬停不产生高亮；松手 → `disc drop cancelled (library unavailable)` → `end reason=cancelled`，原文件未动，没有创建任何库目录 |
| 网络 / 主题 | 亮色系统主题（`prefers-color-scheme: light`）下截图核对全部元素；暗色主题的 CSS 变量已写好，**未实机截图验证**（留给 5C 的主题打磨） |

关键日志摘录（场景 A，`main.log`）：

```
[disc] arm phys=820,323 dip=547,215 win=247,0 folders=9 error=- fg=CabinetWClass
[disc] drag entered files=true state=waiting win=247,0
[disc-renderer] disc drop target=70bb3356-… name=灵感 at=388,388
[disc] drop received folder=70bb3356-…
[disc] drop done: added=1 duplicates=0 failed=0
[disc] renderer done state=dropped
[disc] end reason=done
```

### 2.4 联调中发现并修复的问题

1. **重复项文案不准确**：原摘要对「全部重复」显示 `已在「目标文件夹」中`，但去重按整库来源判定，文件实际可能在别的文件夹（实测把已在「项目10」的文件再拖到另一个扇区，胶囊却显示在目标文件夹中）。改为标题「已在收藏中」+ 数量，混合场景用「N 项已在收藏中」；`summarizeDropResult` 与单测同步更新，并在场景 L 中复测截图。
2. **错误态 hub 文本溢出**：`.disc-hub-error` 漏了 `overflow: hidden`，`-webkit-line-clamp: 2` 不生效，长错误信息（含路径）溢出圆形 hub；补上 `overflow: hidden` 与 `max-height: 2.7em`，并去掉与标题重复的「收藏库不可用：」前缀，重新触发验证（截图 `phase5-disc-library-unavailable.jpg`）。
3. **透明窗口初始内容尺寸 602×602**：窗口首次 `showInactive` 之前 `innerWidth/innerHeight` 比 600 多 2 px（显示并 `setBounds` 后恢复 600）。hub、分页提示、结果胶囊改为按圆环圆心（300, 300）定位而不是 `50%` / `inset: 0`，避免 1 px 偏移。
4. **空白区域空格拖选**：会短暂显示不可见的命中窗口，松手由 `mouseup → left-up` 立即收起（最坏 8 s 兜底），不会入库或拦截后续点击（场景 I）。
5. **窗口夹取偏移（5A 遗留的预期行为）**：光标距工作区顶边不足 300 DIP 时等待窗口被夹到 `y=0`，圆环中心比光标低（本次 85 DIP，如场景 A 的 `dip=547,215 win=247,0`）；等待阶段跟随光标，`DragEnter` 后固定，此时指针已在圆盘内、可正常拖到所有扇区。是否在 5C 调整放置策略（例如允许圆环部分出界或缩小窗口）待定。

### 2.5 5B 截图（`docs/screenshots/phase5-*.jpg`，原始 9 张 / 公开版 4 张）

| 截图 | 内容 |
| --- | --- |
| （未附图） | 真实屏幕合成：资源管理器 + 拖影（「+ 复制」）+ 圆盘，悬停「灵感」扇区放大、hub「松开放入 / 灵感」（原图含本机个人目录，未随公开仓库提供） |
| `phase5-disc-ring-page1.jpg` | 圆盘窗口原始透明截图（第 1 页 8 个扇区：收藏库 + 7 个文件夹，悬停「待读」） |
| `phase5-disc-ring-page2.jpg` | 第 2 页（收藏库 / 项目10 两个半环，悬停项目10，底部 `2 / 2 · 滚轮或 Tab 翻页`） |
| （未附图） | 指针在内孔：无高亮，hub 显示「快速收藏 / 拖到目标文件夹」（部分被系统拖影遮挡；原图含本机个人目录，未随公开仓库提供） |
| （未附图） | 真实屏幕：结果胶囊「已放入「项目10」/ 1 项」（原图含本机个人目录，未随公开仓库提供） |
| （未附图） | 真实屏幕：重复项胶囊「已在收藏中 / 2 项」（info）（原图含本机个人目录，未随公开仓库提供） |
| `phase5-disc-empty-library.jpg` | 空库：单个强调色整环「收藏库」 |
| `phase5-disc-library-unavailable.jpg` | 库不可用：警告图标 +「收藏库不可用」+ 两行省略详情 |
| （未附图） | 松空格后圆盘消失，Explorer 拖影继续移到另一个窗口（「移动到 target」）（原图含本机个人目录，未随公开仓库提供） |

### 2.6 5B 遗留与未验证项

- 桌面图标拖拽（前台 `Progman` / `WorkerW`）未实测；多显示器 / 混合 DPI 未测；物理键盘长按产生系统自动重复 `keydown` 未用真实硬件复测（合成重复已在 5A 验证，状态机也忽略重复）。
- 拖拽期间系统拖影绘制在圆盘之上，会临时盖住 hub 与部分扇区标签（与 Filee 相同，属 OS 行为）。
- 暗色主题圆盘未实机截图；子文件夹不进入主圈（5C 悬停展开外圈）；设置里尚无快速收藏开关（5C）。
- `uiohook-napi` 打包进安装包后的原生模块加载（`asarUnpack`）未验证——5D 的打包验收项。**许可提示**：`uiohook-napi` 本身为 MIT，但其内含的 `libuiohook` 原生库为 LGPL-3.0-or-later（原生预编译二进制随应用分发）；对外分发前请阅读 `THIRD_PARTY_NOTICES.md` 并确认 LGPL 义务。
- 面板自身的拖入 / 拖出逻辑未改动（仅把 `addDropped` 的 IPC 处理改为调用公开方法，行为一致）；回归只由既有 236 项单测覆盖，未再跑真实拖入 / 拖出。

### 2.7 清理

本次 5B 联调使用 `.scratch/qa5`（脚本 `realinput.ps1 / shot.ps1 / explorer.ps1 / win.ps1 / start.ps1`、`kit.mjs`、3 个隔离 profile、测试库 `library / library2`、样本目录、截图与日志），保留 9 张截图，其中 5 张真实桌面合成图含本机个人目录，未随公开仓库提供（公开版保留 4 张透明窗口截图）；联调结束后 `.scratch` 已整体删除（含 `qa5` 与其中创建的测试样本文件），本次启动的 3 个 Electron 进程树（PID 26924 / 32992 / 39024）已按 PID 结束，打开的 4 个资源管理器窗口已关闭，注入的按键 / 鼠标状态已全部抬起。用户自己的 `MistDock.exe`（PID 38432 等）未被操作，真实 `%APPDATA%\MistDock` 与 `C:\Users\<用户>\MistDock\library` 未被写入或修改；`release/` 中的安装包仍是阶段 4 后的构建，5D 再重建。

## 3. 5C 子级外圈、设置开关与打磨（2026-12-22）

### 3.1 已确认的设计选择

- **子级层级**：只展开一层——直接子文件夹；孙级及其以下不进入子环。
- **子环样式**：浅色磨砂 + 悬停强调色。普通子扇区在亮色下是半透明白、暗色下是深灰蓝的磨砂块，深 / 浅文字；悬停的子扇区改为与主圈根扇区相同的强调色渐变、白字。
- **主圈悬停动效**：从 5B 的整体放大改为 Filee 式沿扇区中线外弹 7 DIP（`DISC_POP_OUT`），命中范围同步外扩 7 DIP；可展开扇区外缘画小 chevron（Filee `GroupMark`）。
- **多子级**：全部展开、不出现「+N 更多」；超过 3 个子级时均匀铺满整圈，标签字号与宽度按扇区弧长分三档自适应（正常 / dense / very dense）。

### 3.2 实现概览

| 模块 | 内容 |
| --- | --- |
| `src/shared/disc.ts` | 子环常量（`DISC_POP_OUT=7`、`DISC_SUB_GAP=7`、`DISC_SUB_BAND=52`、内径 186 / 外径 238 / 中线 212、`DISC_SUB_MIN_WIDTH = 44×172/150 ≈ 50.45`、圆角 12、子扇区间隙 4、展开延迟 160 ms、朝外 10 px、甩出余量 8）；`childrenOfFolder`（仅直接子级，按面板同样的 `zh-Hans-CN` collator + id 排序）；`discSubSpan`（≤3 个子级用 Filee 公式并按最小宽度托底，>3 个子级铺满整圈 `2π/count`）；`subRingLayout`、`inFan`；`hitTestDisc`（先子环、缝隙在 fan 方向内归父、主圈命中带 7 DIP slack）；`DiscSubRingTracker`（纯指针状态机，规则见 3.3） |
| `src/shared/types.ts`、`src/main/config.ts`、`src/main/settings.ts` | `BehaviorConfig.quickCollect`（默认 `true`）；`sanitizeConfig` 与设置 IPC 校验只接受布尔值 |
| `src/main/disc.ts`、`src/main/discGesture.ts`、`src/main/index.ts` | `DiscController` 注入 `configStore` 并订阅：关闭时取消进行中的手势（结束原因 `'disabled'`）、停止 `uiohook` 钩子（不再监听键鼠）并拒绝待命；重新开启时重新启动钩子并记录 `quick-collect ready`；构造时关闭则不启动钩子；`dispose()` 退订 |
| `src/renderer/src/components/SettingsPanel.tsx`、`GlassPanel.tsx` | 设置 → 行为分区顶部新增「空格拖动快速收藏」开关（说明悬停子级与关闭后不运行全局输入钩子），切换 toast；设置页脚与面板品牌徽标更新为「阶段 5」 |
| `src/renderer/src/disc/DiscApp.tsx` | `DiscSubRingTracker` 接入：`trackPointer` 统一处理 dragover / 翻页后的指针（命中 → tracker → 160 ms 定时器 / 立即展开 / 清除 → 主扇区高亮 → 仅在快照变化时发布子环状态）；子环日志 `disc sub-ring opened … via=flick|delay` / `disc sub-ring folded … hit=segment|center|outside`；`onDrop` 用同一命中逻辑取得主扇区或子扇区目标（`via=main|sub`），入库到子文件夹 id，处理态 hub 显示子文件夹名；翻页 / `dragleave(null)` / `reset` / 取消 / 结果均收起子环并清定时器 |
| `src/renderer/src/disc/DiscRing.tsx`、`disc.css` | 主扇区外弹（`--pop-x/--pop-y` 按中线计算）；可展开扇区外缘 chevron（随扇区外弹）；子环层 `AnimatePresence` + `motion.div`（以父扇区中线内径点为 `transform-origin`，spring 320/24，0.8→1 淡入，退出 0.86 淡出 0.12 s）；子扇区圆角楔形与 HTML 标签；三档密度（弧长 <52 very-dense：8.5 px、56 px 宽、隐藏图标；<92 dense：9.5 px、68 px；否则 10.5 px、78 px、12 px 图标）；hub 子状态（悬停子扇区：松开放入 / 子文件夹名 / `在「父文件夹」中`；悬停已展开的父扇区：`外圈可选子文件夹`；处理态：子文件夹名）；子环展开时隐藏分页提示；亮 / 暗主题补齐 `--sub-*` 变量；`reduced-motion` 下关闭过渡 |

### 3.3 子环交互规则（`DiscSubRingTracker`，移植 Filee `TrackGroups`）

- **展开**：指针停在可展开扇区上 160 ms（`via=delay`）自动展开；在扇区上相对「进入后到达的最内侧距离」向外移动 ≥10 px 立即展开（`via=flick`）；等待期间直接甩到子环方向上、距离 ≤ 子环外径 + 8 px 的范围也立即展开。
- **保持**：已展开时，指针在父扇区、主圈与子环之间的缝隙（fan 方向内）、子环各扇区（逐个高亮）、子环外侧仍在 fan 方向内、以及为了绕到子环外侧而经过的邻扇区外半区（距圆心 > 主圈中线 125 且在 fan 方向内）都保持展开。
- **折叠**：移到不可展开的扇区 / 根扇区、内孔、fan 方向之外的空白，或拖出圆盘窗口（`dragleave`）即折叠；移到另一个可展开扇区会折叠旧环并从头计时新的 160 ms。
- **松手目标**：子扇区 → 该子文件夹；父扇区、缝隙或「在途中」的邻扇区外半区 → 按 `hitTestDisc` 的命中（父 / 邻的主圈扇区）入库；内孔 / 空白 → 取消。
- **翻页 / 结束**：Tab / 滚轮翻页、松空格、Esc、取消与结果都会收起子环；翻页后按当前指针在新页重新计算悬停与展开。

### 3.4 类型检查、构建与单元测试

- `npm run typecheck`、`npm run build` 通过。
- `npx vitest run`：**16 个文件、295 项全部通过**（5B 时 277 项，5C 新增 18 项）：
  - `tests/disc.test.ts`（18 → 35 项）：`childrenOfFolder`（仅直接子级、排序、孙级排除）、`discSubSpan`（3 子级 Filee 公式、2 扇区 270°/整圈、多子级铺满整圈、最小宽度托底、总数不超过 2π）、`subRingLayout`、`inFan`（含跨 12 点回绕）、`hitTestDisc`（子环优先、缝隙归父、邻扇区外半区、主圈 slack）、`DiscSubRingTracker` 9 项（停留待展开与防抖、朝外 10 px 从最低点起算、甩出展开 / 超出余量或偏离 fan 清除、缝隙 / 子扇区 / 途中邻扇区保持、不可展开 / 根 / 内孔 / 圆外折叠、两个可展开扇区切换、无子级 pending 不展开与 `reset`、翻页后失效、2 扇区 10 子级铺满整圈并逐一命中）。
  - `tests/settings.test.ts`：新增 quickCollect 开关 IPC 测试（关闭 / 非法值拒绝 / 开启，且不触碰开机启动）；`tests/config.test.ts`：默认值、清洗与非法值回退补上 `quickCollect`。

### 3.5 真机联调（开发构建 + 真实 OLE 拖拽 + 全局钩子）

- 环境同 5B（Windows 11 单屏 2560×1600 @150%；`.scratch/qa5/profileA|profileB|profileDark` 隔离 profile；`--remote-debugging-port=9333` 读圆盘 DOM / 截图；`keybd_event` + `mouse_event` 绝对移动注入真实输入）。脚本由 5B 的 `kit.mjs` 扩展而来（新增子环状态、`setting`、`seed5c`、`seedone`），已于收尾时删除。
- profileA 库（`libraryA`，25 个文件夹）：8 个顶层（待读 / 海报 / 灵感 / 稍后看 / 设计素材 / 视频 / 项目2 / 项目10）；灵感下 3 个子级（海报灵感 / 灵感-子级 / 排版参考，另有孙级「孙级不应出现」），项目2 下 12 个（子01–子12），待读下 1 个超长名称子级，海报无子级。profileB 只有 1 个顶层「唯一分类」+ 3 个子级。profileDark 用 `libraryC` 同 profileA 结构、`theme=dark`。

| 场景 | 结果 |
| --- | --- |
| 主流程：拖入「灵感」→ 悬停子级 → 松手 | `disc sub-ring opened … name=灵感 via=flick`；子环 3 个子扇区（海报灵感 / 灵感-子级 / 排版参考），主圈「灵感」外弹且保持高亮；悬停「灵感-子级」→ 子扇区变强调色渐变白字、hub「松开放入 / 灵感-子级 / 在「灵感」中」；松手 `disc drop target=sub:… name=灵感-子级 via=sub` → `added=1` → 胶囊「已放入「灵感-子级」/ 1 项」，库中条目 `folderId` 为该子级 |
| 16 个子级扇区铺满整圈 + 标签分档 | 悬停「项目2」（12 子级）→ 12 个子扇区各 30° 铺满整圈（含底部），标签 10.5 px / 78 px 正常档；悬停「子07」`at=194,116` → hub 显示 `在「项目2」中`；松手 `via=sub` 进入子07（重复项 → 胶囊「已在收藏中 / 1 项」） |
| 单子级 + 长名称 | 待读（1 个子级「待读-一个很长很长的子文件夹名称用于测试换行」）→ 单个 22.5° 子扇区，标签两行省略（dense 档 9.5 px / 68 px 不再贴边），hub 两行省略 + `在「待读」中` |
| 只有 2 个主扇区（收藏库 + 唯一分类） | 悬停「唯一分类」→ 3 个子级各 90°（共 270°）从右侧经底部到左侧展开（`phase5-5c-sub-two-slices.jpg`）；悬停右侧「插画」→ `via=sub` 入库 `added=1`，库中 `folderId=插画` |
| 多文件 + 拖入子级 | `Ctrl+单击` 多选父级-1.png / 父级-2.png → 拖入「灵感」→「海报灵感」→ `via=sub`、`added=2`，两文件均 `folderId=海报灵感`；真实屏幕截图为「已放入「海报灵感」/ 2 项」 |
| 停留延迟展开（`via=delay`） | Tab 翻到第 2 页再 Shift+Tab 返回，指针停回「灵感」后 ~167 ms 记录 `disc sub-ring opened key=… name=灵感 via=delay`；随后在父扇区松手 → `drop received folder=<灵感>`（归父文件夹） |
| 折叠：移到不可展开扇区 / 内孔 / 圆外 / 拖出窗口 | 展开「灵感」后移到「海报」：`folded … hit=segment`；回到「灵感」：`via=delay` 再次展开；移到子级「海报灵感」→ hub `在「灵感」中`；再移到「海报」外半区（途中）→ 子环保持、主圈高亮「海报」、hub「松开放入 / 海报」；移到「海报」内半区 → `folded … hit=segment`。移到内孔 → `folded … hit=center` 且松手 `drop cancelled (no target)`。拖到窗口外 → `hit=outside` / hover 清空、子环收起，拖回后仍为 `visible` 可继续操作 |
| 展开中翻页 | 展开「灵感」后 `Tab`：`disc flip delta=1 page=2/2 hover=项目10`，子环收起（`sub=null`），指针在「项目10」上；`Shift+Tab` 返回 `page=1/2 hover=灵感`，随后停留 160 ms 以 `via=delay` 重新展开 |
| 展开中松空格 / Esc | 子环展开时 `keyup Space` → `end reason=space-up`、`keyup Esc` → `end reason=escape`，窗口隐藏、`sub=null`、无残留定时器或高亮 |
| 设置开关（运行时） | `settings.update({behavior:{quickCollect:false}})` → 日志 `[input-hook] global input hook stopped`、`quick-collect disabled: global input hook stopped`；随后空格 + 拖动**没有 `arm`**、圆盘保持 `waiting`（不再监听键鼠）；重新开启 → `quick-collect enabled`、`global input hook started`、`quick-collect ready`，再次空格拖动正常 `arm` / `drag entered` / 入库。设置面板打开时 DOM 含 `role=switch`「空格拖动快速收藏」且 `aria-checked=true`，页脚显示「阶段 5」 |
| 暗色主题 | `theme=dark`（`prefers-color-scheme: dark`）下实机截图：hub 与分页、结果胶囊为深色玻璃；子环普通扇区深灰蓝磨砂 + 浅色文字，悬停子扇区强调色渐变白字；真实屏幕合成截图与 CDP 透明截图一致（`phase5-5c-dark-*.png`） |

关键日志摘录（场景 1 + 延迟展开）：

```
[disc-renderer] disc sub-ring opened key=424959eb-… name=灵感 via=flick
[disc-renderer] disc drop target=sub:4198fee0-… name=灵感-子级 via=sub at=449,450
[disc] drop received folder=4198fee0-…
[disc] drop done: added=1 duplicates=0 failed=0
[disc-renderer] disc flip delta=-1 page=1/2 hover=灵感
[disc-renderer] disc sub-ring opened key=424959eb-… name=灵感 via=delay
[disc-renderer] disc sub-ring folded key=424959eb-… name=灵感 hit=segment
```

### 3.6 联调中发现并修复的问题

1. **分页提示与子环重叠**：子环展开在圆环下方时，底部 `1 / 2 · 滚轮或 Tab 翻页` 胶囊盖住子扇区与标签（灵感 3 子级、项目2 12 子级均复现）。子环展开期间隐藏分页提示（翻页本身仍可用，且翻页会收起子环）；修复后重拍截图。
2. **子级扇区铺满整圈**：初版 `discSubSpan` 直接沿用 Filee `spread = 1`，12 个子级只占约 163°，与已确认的「全部展开铺满整圈」不符；改为超过 3 个子级时 `2π/count` 均分，单测同步覆盖。
3. **长名称标签贴边**：单个子级的扇区中线弧长约 83 px，10.5 px / 78 px 标签的两行文字略微越出扇区边缘；dense 阈值由 66 调到 92 px（68 px 宽、9.5 px），长名称两行完整落在扇区内。
4. **子环悬停扇区的渐变引用**：初版在 CSS 中让子环悬停扇区跨 SVG 引用主圈 `<defs>` 的 `url(#disc-tone-root)` 并叠加 `brightness()`；改为子环 SVG 自带 `disc-tone-sub` 渐变并去掉滤镜（排查时看到的 hub 内竖线经放大核对为半透明 hub（0.9）后方 Explorer 选中框透出，并非渲染缺陷）。
5. **品牌徽标仍为「阶段 4」**：面板标题栏徽标与设置页脚统一为「阶段 5」（QA 打开设置面板时发现）。

### 3.7 5C 截图（`docs/screenshots/phase5-5c-*.jpg`，原始 8 张 / 公开版 5 张）

| 截图 | 内容 |
| --- | --- |
| `phase5-5c-sub-hover.jpg` | 亮色：悬停「灵感」展开 3 个子级，悬停「灵感-子级」强调色高亮，hub「在「灵感」中」，分页提示已隐藏 |
| （未附图） | 真实屏幕合成：Explorer + 拖影 + 子环（拖影会遮住悬停的子扇区，与 5B 相同属 OS 行为；原图含本机个人目录，未随公开仓库提供） |
| `phase5-5c-sub-dense.jpg` | 亮色：「项目2」12 个子级铺满整圈，悬停「子07」 |
| `phase5-5c-sub-long-name.jpg` | 亮色：「待读」单个长名称子级（dense 档两行省略） |
| `phase5-5c-sub-two-slices.jpg` | 亮色：仅 2 个主扇区（收藏库 / 唯一分类），3 个子级 270° 展开，悬停「插画」 |
| （未附图） | 真实屏幕：多文件拖入「海报灵感」后的胶囊「已放入「海报灵感」/ 2 项」（原图含本机个人目录，未随公开仓库提供） |
| `phase5-5c-dark-sub-hover.jpg` | 暗色：展开「灵感」并悬停「灵感-子级」（深色磨砂普通子扇区 + 强调色悬停） |
| （未附图） | 暗色真实屏幕合成（原图含本机个人目录，未随公开仓库提供） |

### 3.8 5C 遗留与未验证项

- 真机联调走通的是「朝外移动立即展开（flick）」「停留 160 ms 展开（delay）」「悬停子级 / 父扇区、途中邻扇区保持、三类折叠、翻页、取消」；**pending 甩出展开**、**pending / 已展开状态直接切换到另一个可展开扇区**（8 扇区布局里两个相邻可展开扇区不会同时出现，真机上未构造）以及**展开中滚轮翻页**（与 Tab 共用同一 `handleFlip` 路径，Tab / Shift+Tab 已实测）只有单元测试覆盖。
- 设置面板里的开关只核对了 DOM 存在与 `aria-checked`，运行时切换走的是设置 IPC；**在面板保持打开时用鼠标实点该开关**未单独录制（面板随松键关闭，CDP 点击未赶在窗口内）。
- 半透明 hub（0.9）会隐约透出正后方 Explorer 的选中框 / 文字（暗色下较明显），与 5B 材质一致，未改。
- `prefers-reduced-motion` 只关闭 CSS 过渡；Framer Motion 的弹簧动画（圆盘入场、子环生长 / 收起）未接入 `MotionConfig reducedMotion="user"`，仍会播放。
- 桌面图标拖拽（`Progman` / `WorkerW`）、多显示器 / 混合 DPI、真实物理键盘自动重复仍未实测（同 5B）。
- 5D 已完成（见 §4）：`uiohook-napi` 打包进安装包后的加载（`asarUnpack`）验证、静默安装 / 卸载测试、`release/` 安装包重建；**许可提示**同 2.6（`uiohook-napi` 内含 LGPL-3.0-or-later 的 `libuiohook`）。

### 3.9 清理

5C 联调复用并扩展了 `.scratch/qa5`（`kit.mjs` 增加子环状态 / `setting` / `seed5c` / `seedone`，3 个隔离 profile 与 `libraryA/B/C`、样本目录、截图与日志），保留 8 张截图，其中 3 张真实桌面合成图含本机个人目录，未随公开仓库提供（公开版保留 5 张透明窗口截图）。收尾时 `.scratch` 整体删除，下载到 `/tmp` 的 Filee 源码参考（`filee-src`、`filee-tree.json`）已删除；本次启动的 8 个 Electron 主进程树（PID 42956 / 43232 / 7940 / 26472 / 39392 / 46028 / 40988 / 45460）均按 PID 结束并确认无残留，打开的 1 个资源管理器窗口（HWND 593762）已关闭，注入的按键 / 鼠标状态已全部抬起。用户自己的 MistDock 进程、真实 `%APPDATA%\MistDock` 与 `C:\Users\<用户>\MistDock\library` 未被操作；`release/` 仍是阶段 4 后的构建，5D 再重建。

## 4. 5D 打包验证与安装包重建（2026-12-22）

### 4.1 配置变更

- `electron-builder.yml`：新增 `extraResources: [THIRD_PARTY_NOTICES.md]`，第三方声明随包放在 `resources/THIRD_PARTY_NOTICES.md`（`uiohook-napi` 内含 LGPL 的 `libuiohook`，声明与许可文本随安装包分发）。`asarUnpack` 沿用 5B 已加入的 `node_modules/uiohook-napi/**`、`node_modules/node-gyp-build/**`（连同既有 `koffi`、`@koromix`、`resources/**`）。
- 未改动应用代码；版本保持 `0.1.0`；未签名（构建日志 `no code signing certificate configured, signing is skipped`）。
- 构建命令：`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ npm run dist`（= `npm run build` + `electron-builder --win nsis`，同时刷新 `release/win-unpacked/`）。构建前把旧产物备份到 `.scratch/release-backup`，确认新产物无误后随 `.scratch` 删除。

### 4.2 产物（`release/`，5D 首次重建）

> 长按呼出期间滚轮滚动修复后已再次重建，最新尺寸与哈希见 §5.5。

| 文件 | 大小 | 说明 |
| --- | --- | --- |
| `MistDock-0.1.0-Setup-x64.exe` | 123,046,279 B（约 117.3 MiB） | NSIS 辅助向导；SHA-256 `7c49b6f6e6d527baedbc782a978c204bc266daed39006dc7ce1d02bd9b546860`；未签名 |
| `MistDock-0.1.0-Setup-x64.exe.blockmap` | 130,331 B | 块映射（未启用自动更新，仅随构建产出） |
| `win-unpacked/` | 364 MB | 免安装目录：`MistDock.exe` 250,925,568 B；`resources/app.asar` 1,868,857 B（SHA-256 `3af18ed131d0521416891cf86929ee9b815bffaecff97a13321f5abae1970b30`，182 个条目，含 `out/main/index.js`、`out/renderer/disc.html`、`disc-*.js/css`）；`resources/THIRD_PARTY_NOTICES.md` 7,432 B |
| `win-unpacked/resources/app.asar.unpacked/node_modules/` | — | `uiohook-napi/prebuilds/win32-x64/uiohook-napi.node` 173,056 B（SHA-256 `ee68f046628d2e4406d8aa85c6489ad06578b64a0e19ed64822bd22e7c473b85`，与 `node_modules` 中一致）、`uiohook-napi/dist/index.js`、`libuiohook/`、其余平台 prebuild、`node-gyp-build/`（8 个文件）、`koffi/`、`@koromix/koffi-win32-x64/win32_x64/koffi.node` |

与阶段 4 构建（122,694,020 B / `app.asar` 1,759,897 B）相比：安装包 +352,259 B，`app.asar` +108,960 B（新增 `uiohook-napi`、`node-gyp-build` 与 `THIRD_PARTY_NOTICES.md`，以及 5B–5C 的圆盘主进程/渲染代码）。构建日志中另有 `skipped dependencies rebuild reason=npmRebuild is set to false` 与既有的 `duplicate dependency references dependencies=["react-dom@19.3.1"]` 提示，不影响产物。

### 4.3 免安装版实机验证

`release/win-unpacked/MistDock.exe`，`MISTDOCK_USER_DATA=.scratch/qa5/profileP`，`--remote-debugging-port=9333`，测试库 `libraryP`（`seed5c`：8 个顶层文件夹，灵感 3 个子级、项目2 12 个子级、待读长名称子级）。

- **启动日志**：`userData=…\profileP`、`config loaded … theme=light`、`registered Control+Shift+Space (Ctrl + Shift + Space)`、`overlay window created (600x600)`、`[input-hook] global input hook started (uiohook-napi)`、`[disc] quick-collect ready (foreground probe ok)`、`overlay renderer loaded`（+4 ms）、`window renderer ready`；**没有** `global input hook unavailable` / `quick-collect unavailable`——`uiohook-napi` 的预编译二进制在打包后从 `app.asar.unpacked` 正常加载并启动钩子。
- **设置快照**（`settings.get()`）：`packaged=true`、`version=0.1.0`、`behavior.quickCollect=true`、`loginItem.note=null`（无开发模式说明）、`migrating=false`。
- **CDP 页面**：`disc.html`、`index.html` 来自 `release/win-unpacked/resources/app.asar/out/renderer/`。

| 场景（真实低层输入：`keybd_event` + `mouse_event` 绝对移动，资源管理器真实 OLE 拖拽） | 结果 |
| --- | --- |
| 「甲-1.png」空格 + 拖 → 圆盘 → 外移展开「灵感」→ 悬停子级 → 松手 | `arm phys=441,411 dip=294,274 win=0,0 folders=25` → `drag entered files=true` → `disc sub-ring opened … name=灵感 via=flick`；悬停子级时 hub `松开放入 / 灵感-子级 / 在「灵感」中`、分页提示隐藏、子扇区强调色高亮；松手 `disc drop target=sub:<灵感-子级 id> name=灵感-子级 via=sub at=450,450` → `drop done: added=1 duplicates=0 failed=0` → 库中 `甲-1.png` 的 `folderId` = 灵感-子级 id；真实屏幕截图 `phase5-5d-packaged-sub-real-screen.png`（含本机个人目录，未随公开仓库提供） |
| 「甲-2.png」→ 展开「灵感」→ `Tab` 翻页 → 直接松手 | 翻页前 `hub=松开放入 \| 灵感 \| 外圈可选子文件夹`；`Tab` 后 `disc flip delta=1 page=2/2 hover=项目10`、子环收起（`sub=null`）、`pager=2 / 2 · 滚轮或 Tab 翻页`；松手 `target=<项目10 id> name=项目10 via=main at=388,388` → `added=1`，库中 `甲-2.png` `folderId` = 项目10 id |
| 设置关闭 `quickCollect` 后空格 + 拖动 | `settings.update` 返回 `ok:true`；日志 `[input-hook] global input hook stopped`、`[disc] quick-collect disabled: global input hook stopped`；空格 + 拖动期间**没有新的 `arm` / `drag entered`**，圆盘保持 `waiting`、未挂载（资源管理器按原生拖拽处理）。注：本次释放点在资源管理器左侧导航窗格（本地磁盘 D:），原生拖拽把测试样本「乙-1.png」移到了 `D:\`，已移回测试目录——这是关闭圆盘后「不拦截、交给资源管理器」的预期行为，脚本释放位置应选在原文件夹内容区或取消 |
| 重新开启 `quickCollect` 后拖到「收藏库」 | 日志 `[disc] quick-collect enabled`、`[input-hook] global input hook started (uiohook-napi)`、`[disc] quick-collect ready (foreground probe ok)`；再拖「乙-1.png」→ `drop target=root name=收藏库 via=main at=300,174` → `added=1`、库中 `folderId=null` |

### 4.4 NSIS 安装、已安装运行与卸载

用户本机已有一份自己的 MistDock 安装副本（`C:\Users\<用户>\AppData\Local\Programs\MistDock`，4 个进程运行中，开始菜单快捷方式指向它，当前无 Uninstall 注册表项）。验收前**备份了该开始菜单快捷方式**并记录状态；全程未停止或修改该副本及其数据。

- **静默安装**：`release/MistDock-0.1.0-Setup-x64.exe /S /D=<仓库目录>\.scratch\qa5\install-target`，退出码 0。
- **安装目录**：含 `MistDock.exe`（250,925,568 B，版本资源 `ProductName=MistDock`、`FileDescription=MistDock`、`ProductVersion=0.1.0.0`、`CompanyName=MistDock`）、`Uninstall MistDock.exe`（197,455 B）、`resources/app.asar`（1,868,857 B）、`resources/THIRD_PARTY_NOTICES.md`（7,432 B）、`resources/app.asar.unpacked/node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node`（173,056 B）、`node-gyp-build/`、`koffi` 等。
- **快捷方式与注册表**：桌面 `MistDock.lnk` 与开始菜单 `MistDock.lnk` 均指向 `install-target\MistDock.exe`（工作目录与图标 `…\install-target\MistDock.exe,0`）；`HKCU\…\Uninstall\52199ef1-b4ea-5534-9b0b-97cc3e72dc95` 存在（`DisplayName=MistDock`、`DisplayVersion=0.1.0`、`Publisher=MistDock`、`UninstallString="…\install-target\Uninstall MistDock.exe" /currentuser`）；`Run` 值 `com.mistdock.app` 不存在。
- **已安装版运行**（`install-target\MistDock.exe`，`MISTDOCK_USER_DATA=.scratch/qa5/profileI`，`--remote-debugging-port=9333`，测试库 `libraryI`）：日志 `global input hook started (uiohook-napi)`、`quick-collect ready (foreground probe ok)`、`overlay renderer loaded`；CDP 页面来自 `install-target\resources\app.asar\out\renderer\`；`settings.get()`：`packaged=true`、`version=0.1.0`、`quickCollect=true`、`loginItem.note=null`。真实拖拽「乙-2.png」→ 外移展开「灵感」→ 悬停「灵感-子级」→ 松手：`disc sub-ring opened … via=flick`、`drop target=sub:<灵感-子级 id> name=灵感-子级 via=sub at=449,449`、`added=1`，库中 `folderId` 与该子级一致；CDP 截图 `phase5-5d-installed-sub-hover.jpg`。
- **静默卸载**：`"install-target\Uninstall MistDock.exe" /S`，退出码 0；等待后安装目录已移除、桌面与开始菜单 `MistDock.lnk` 已删除、`Uninstall\52199ef1-…` 注册表项已删除、`Run` 值仍不存在、无来自 `install-target` 的残留进程。
- **恢复**：把备份的开始菜单 `MistDock.lnk` 复制回 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\`，回读目标 `C:\Users\<用户>\AppData\Local\Programs\MistDock\MistDock.exe`、工作目录与图标与原快捷方式一致；桌面快捷方式不存在（与验收前一致）；用户的 4 个 MistDock 进程仍在运行、安装目录与 `%APPDATA%\MistDock`、`C:\Users\<用户>\MistDock\library` 未被写入或修改（只读核对存在）。

### 4.5 问题与修复

- **产品代码 / 打包配置**：5D 未发现需要修复的缺陷。`uiohook-napi` 在免安装版与已安装版中均一次加载成功（`app.asar.unpacked` + `node-gyp-build` 解析预编译 `.node`），无需调整 `asarUnpack` 或 `inputHook.ts`。
- **QA 过程记录（非产品问题）**：① 关闭开关后的原生拖拽释放点落在资源管理器导航窗格上，把测试样本「乙-1.png」移动到了 `D:\`，已移回并随 `.scratch` 删除；以后此类验证应在原文件夹内容区释放或按 Esc 取消。② 资源管理器列表在文件刷新后列宽 / 行距会重排，每轮拖拽前用实时截图校准图标坐标。③ 与 5C 相同，偶发首次 OLE 拖拽未在窗口内触发 `DragEnter`，追加一次小幅移动即可，与打包无关（开发版同样出现）。

### 4.6 回归与遗留

- `npm run typecheck` 通过；`npx vitest run`：16 个文件 295 项全部通过（无新增单测，5D 未改代码逻辑）。
- 未在打包版重复做 5C 的全部 UI 场景：焦点为「原生钩子加载 + 真实子级入库拖拽 + 翻页 + 设置开关 + 安装 / 卸载」；面板热键呼出、设置界面外观与灯箱等沿用阶段 4 打包验收与 5C 开发版验收结果（同一份 `out/` 构建产物）。
- 仍未实测：真实物理键盘长按的自动重复、桌面图标（`Progman` / `WorkerW`）拖拽、多显示器 / 混合 DPI；安装向导图形界面全程点击与升级覆盖安装（仍只做静默安装 / 卸载）；产物未签名。
- 许可：`THIRD_PARTY_NOTICES.md` 已随安装包放在 `resources/`；对外分发前仍需自行确认 `uiohook-napi` 所含 LGPL-3.0-or-later `libuiohook` 的合规义务（见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)）。

### 4.7 5D 截图（公开版 1 张 / 原始 2 张）

| 截图 | 内容 |
| --- | --- |
| （未附图） | 真实屏幕：打包免安装版圆盘 + 展开的「灵感」子环 + 悬停「灵感-子级」（系统拖影遮住部分子扇区；原图含本机个人目录，未随公开仓库提供） |
| `phase5-5d-installed-sub-hover.jpg` | 静默安装版（CDP 透明截图）：第 1 页 8 扇区 + 「灵感」3 个子级外圈，悬停「灵感-子级」 |

### 4.8 清理

- `.scratch` 整体删除（内含旧产物备份 `release-backup`、`qa5` 的隔离 profile `profileP / profileI`、测试库 `libraryP / libraryI`、样本目录、脚本、截图与日志；`install-target` 已随静默卸载移除）。被原生拖拽移到 `D:\乙-1.png` 的测试样本已移回测试目录后一并删除，`D:\` 根目录无本次残留。
- 本次启动的进程均按 PID 结束并确认无残留：免安装版主进程 44680、安装版主进程 35596（子进程随进程树退出）；打开的资源管理器窗口（HWND 855760）已关闭；静默卸载无残留；注入的键鼠状态已全部抬起。
- 系统项：测试产生的桌面 / 开始菜单快捷方式、`Uninstall\52199ef1-…` 与 `Run` 值均已清除；用户原有的开始菜单 `MistDock.lnk` 已从备份恢复并回读核对。用户自己的 4 个 `MistDock.exe`（PID 38432 / 40220 / 39612 / 36716，`%LOCALAPPDATA%\Programs\MistDock`）全程未被操作；`%APPDATA%\MistDock` 与 `C:\Users\<用户>\MistDock\library` 未被写入或修改。
- `release/` 下本次重建的 `win-unpacked/`、`MistDock-0.1.0-Setup-x64.exe`、`.blockmap`、`builder-debug.yml` 作为交付产物保留。

## 5. 阶段 5 后修复：长按呼出期间滚轮滚动（2026-12-22）

### 5.1 现象与原因

- **现象**：长按快捷键呼出面板后（快捷键仍按住期间），滚轮滚不动收藏库列表与设置面板；点图钉固定、松开快捷键后滚轮正常。
- **复现与定位**（Windows 11 单屏 2560×1600 @150%，隔离 profile 副本库，`keybd_event` + `mouse_event` 注入真实输入，开发版 + CDP 读取 DOM）：
  - 长按呼出期间快捷键的修饰键一直处于按下状态。Chromium 在 Windows 上把 `Shift + 滚轮` 当作横向滚动：`Shift+X` 长按（对应用户的 `Shift+Z`）时，命中 `.library-scroll` 的 wheel 事件为 `shift=true, deltaX=0, deltaY=100`，`scrollTop` 两次测试都保持 0、`scrollLeft` 也为 0；同条件下一个可横向滚动的探针容器 4 格滚轮后 `scrollLeft=400`、`scrollTop=0`。
  - `.library-scroll` / `.settings-scroll` 都是 `overflow-x: hidden; overflow-y: auto`，横向滚动没有可见效果。
  - 默认 `Ctrl + Shift + Space` 同理：`Ctrl + 滚轮` 留给 Chromium 缩放，实测 `ctrlKey=true` 的 wheel 不产生纵向滚动，打包版里页面也没有缩放（`innerWidth 722`、`dpr 1.5` 不变）。
  - 对照：固定面板并松开快捷键后，同样 5 格滚轮 `scrollTop 0→500→0`，原生滚动正常。与圆盘 / 全局钩子无关（钩子 wheel 只在圆盘 `visible` 时翻页，不拦截事件；面板代码没有 `onWheel`）。

### 5.2 修复

- 新增 `src/renderer/src/lib/hotkeyWheel.ts`：`normalizeWheelDeltaY`（像素 / 行 / 页模式换算，行模式 16 px/行，水平倾斜滚轮与非有限值返回 0）、`isVerticalScroller`（`overflow-y` 为 auto / scroll / overlay 且 `scrollHeight > clientHeight`）、`findVerticalScroller`（沿事件路径找最近的可纵向滚动祖先）、`scrollWithHotkeyWheel`（取 `deltaY` 换算后累加 `scrollTop`）。
- `src/renderer/src/App.tsx`：在 `open && lifecycle.hotkeyHeld` 时于 `window` 捕获阶段注册 `wheel` 监听（`passive: false`），`preventDefault()` 后忽略快捷键自带的 Ctrl / Shift 修饰键并调用 `scrollWithHotkeyWheel`；没有可滚动祖先时只阻止默认行为（避免 Ctrl+滚轮缩放）。`hotkeyHeld` 为假（固定后松开快捷键 / 切换模式）时移除监听，原生滚动不变。
- 未改主进程、快捷键状态机、全局钩子与圆盘。

### 5.3 类型检查、单元测试与构建

- `npm run typecheck`、`npm run build` 通过。
- `npx vitest run`：**17 个文件、301 项全部通过**（5C 时 16 个文件 295 项）。新增 `tests/hotkeyWheel.test.ts`（6 项）：像素 / 行 / 页模式换算与页面高度下限、水平倾斜及非有限 delta 忽略、`isVerticalScroller` 的 overflow-y 与溢出判定。

### 5.4 真机验证

环境：隔离 profile（复制自用户库的只读副本并补种到 80 项 / 2 个文件夹，引用模式，快捷键 `Shift+X` 或默认 `Control+Shift+Space`，阈值 40 ms，窗口 641×492）；真实输入注入 + CDP（`--remote-debugging-port=9340`）。

| 场景 | 结果 |
| --- | --- |
| `Shift+X` 长按 → 滚轮向下 5 格 / 再 5 格 / 向上 3 格 | wheel 事件 `shift=true, defaultPrevented=true`；`.library-scroll` `scrollTop` 0 → 500 → 700 → 400；虚拟列表 `.library-rows` 的 `translate3d` 与首行内容随滚动更新（行数 4 → 7 → 6），无空白 |
| `Shift+X` 长按 → 打开设置 → 设置面板滚轮 4 格 / 向上 2 格 | `.settings-scroll` `scrollTop` 0 → 400 → 200（`scrollHeight 1374 / clientHeight 394`） |
| `Shift+X` 长按 → 指针移到非滚动表头 → 滚轮 2 格 | wheel `defaultPrevented=true`，`scrollTop` 保持 400，无报错 |
| 长按中松开快捷键 | `chord released; requesting hide` → `hidden reason=hotkey via=renderer` |
| 固定面板后松开快捷键 → 普通滚轮 2 格 | 原生滚动（`defaultPrevented=false`），`scrollTop 0→200` |
| 固定后（未按快捷键）`Shift+滚轮` 2 格 | `defaultPrevented=false`、`scrollTop` 保持 200，原生横向语义不变 |
| 默认 `Control+Shift+Space` 长按 → 滚轮 4 格 | wheel `ctrlKey=true, shiftKey=true, defaultPrevented=true`；`scrollTop` 0 → 400；`innerWidth 722`、`dpr 1.5` 不变（页面未缩放） |
| 打包版 `release/win-unpacked/MistDock.exe`（同一 profile）`Control+Shift+Space` 长按 → 滚轮 3 格 | `scrollTop` 0 → 300，`defaultPrevented=true`；asar 内含修复代码 |

已知细节 / 限制：JS 直接修改 `scrollTop` 没有 Chromium 原生滚轮的平滑滚动动画（一格位移仍为 100 px，与原生一致）；仅在 `hotkeyHeld` 期间生效；行模式按 16 px/行换算（Windows 鼠标一般为像素模式）；水平倾斜滚轮忽略；真实物理滚轮手感未由人手评估（使用低层注入，与原生对照方式相同）。

### 5.5 产物重建（`release/`，长按滚轮修复版）

> 之后图片预览关闭修复再次重建了 `release/`，最新尺寸与哈希见 [docs/PHASE3.md](PHASE3.md) §11.4。

- 构建命令：`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ npm run dist`（退出码 0；`skipped dependencies rebuild reason=npmRebuild is set to false`，未签名）。
- `MistDock-0.1.0-Setup-x64.exe`：123,046,805 B（SHA-256 `26f460f970e5d987a061990b734d25465b4ca0a286d8c68fc7a1f2e3aeeeef9a`）。
- `MistDock-0.1.0-Setup-x64.exe.blockmap`：130,100 B（SHA-256 `d2af080d881a08bb3208fa718cccf1daa58f62b1c296bd5ba8c58fdb583d9a68`）。
- `win-unpacked/MistDock.exe`：250,925,568 B（与 5D 相同）；`win-unpacked/resources/app.asar`：1,870,667 B（SHA-256 `f42b801856767ea4738192bf4edcce7d7fe61a22b63133219101d8d2c00ac2fc`，含 `composedPath` 修复片段；较 5D 的 1,868,857 B 增加 1,810 B）；`resources/THIRD_PARTY_NOTICES.md` 与仓库文件逐字节一致；`uiohook-napi` 解包文件沿用 5D。

### 5.6 清理与遗留

- 隔离 profile、种子库、脚本与日志位于 `.scratch/scroll`，收尾时整体删除；本次启动的开发版主进程与打包版主进程均按 PID 结束并确认无残留；注入的 Shift / Ctrl / X / Space 键均已抬起（`GetAsyncKeyState` 全为 0）。
- 用户自己的已安装副本（`%LOCALAPPDATA%\Programs\MistDock`，安装文件为 18:25 的 5D 产物）与真实 `%APPDATA%\MistDock`、`C:\Users\<用户>\MistDock\library` 全程未修改；新修复需重新运行新的安装包安装后才会在用户副本生效（安装向导与升级覆盖安装仍未实测）。
