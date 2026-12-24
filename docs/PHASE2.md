# 阶段 2 验收记录：拖入拖出、收藏库与缩略图

> 日期：2026-12-21 · 版本：0.1.0 · 平台：Windows 11（26300）

阶段 2 的目标是把 MistDock 从"玻璃外壳"变成可用的收藏夹：从资源管理器与浏览器拖入文件 / 图片，落地到本地收藏库（SQLite 索引 + 文件目录），以虚拟化网格 / 列表展示并按需生成缩略图，再把收藏项作为真实 OS 文件拖出到 Figma、AI 工具或浏览器页面；整个拖入 / 拖出过程面板始终保持可见，并处理去重、文件夹跳过、缺失原文件与浏览器图片自动下载等边界。

按确认的默认策略实现：**A.** 浏览器图片自动下载入库（引用模式的例外，单张上限 60 MB）；**B.** 放下成功后若快捷键已松开，面板多停留约 1.2 s 展示提示再收起；**C.** 按原始路径 / URL / 内容 sha256 去重并提示"已在收藏中"；**D.** 暂时跳过文件夹并给出提示；**E.** 阶段 2 不做单项移除（阶段 3 的删除功能）。

## 1. 验收环境

| 项目 | 值 |
| --- | --- |
| 系统 | Windows 11 家庭中文版 10.0.26300，单屏 2560×1600，150% 缩放 |
| Electron | 45.8.2（Chromium 156.0.8078.159，内置 Node 24.24.0） |
| 宿主工具链 | Node 26.15.1 / npm，无 Rust / MSVC |
| 原生模块 | koffi 3.5.1（`user32!SetWindowPos` / `GetWindowLongPtrW` 等） |
| 浏览器 | Chrome（独立测试 profile，`--app --start-fullscreen` 加载本地 QA 页面 `qa-page.html`） |
| 文件来源 | Windows 资源管理器（本机文件夹：截图 / SVG / PDF / 文本 / 压缩包 / 透明 PNG 等 10 个样本 + 验收用副本文件夹） |

所有实机用例均基于 `npm run build` 的 `out/` 产物启动（`MISTDOCK_DEBUG=1 electron .`），输入由 DPI 感知的 `keybd_event` / `mouse_event` 绝对坐标注入，结论以主进程日志、SQLite 内容与整屏截图互相印证。QA 脚本为临时脚本，验收后已清理。

## 2. 交付内容对照

| 模块 | 内容 | 位置 |
| --- | --- | --- |
| 共享模型与工具 | 类型、限额、文件名清洗、格式化、URL 规范化、MIME / 扩展名与图片签名嗅探、`parseDropEntries` 校验 | `src/shared/library.ts`、`src/shared/constants.ts`、`src/shared/api.ts` |
| 拖入解析 | `DataTransfer` → 路径 / 字节 / URL 条目与跳过原因（URI 列表、`<img src>`、CSS `url()`、`data:` 图片） | `src/shared/drop.ts` |
| 收藏库存储 | 目录布局、SQLite WAL 打开与迁移、旧版本拒绝、同步盘回退 DELETE 日志、仓库 CRUD | `src/main/library/layout.ts`、`db.ts`、`repository.ts` |
| 导入器 | 引用 / 复制两种本地模式、字节图片、URL 图片下载（`net.fetch` + 候选回退）、去重、文件名清洗、临时目录原子落盘 | `src/main/library/importer.ts`、`webImage.ts` |
| 缩略图 | 按需懒生成：系统缩略图提供者 → 直接解码 → 系统文件图标；透明图输出 PNG，其余 JPEG；并发 2 | `src/main/library/thumbnails.ts` |
| 服务与协议 | `LibraryService`（IPC、事件广播、拖入 / 拖出、隐藏延迟、协议注册）、`mistdock://thumb/...` 只允许应用自身 origin | `src/main/library/service.ts`、`protocol.ts` |
| 原生置顶 | Win32 `SetWindowPos(HWND_TOPMOST)` 提升 + 拖出期间 worker 线程守卫 | `src/main/native/zorder.ts`、`window.ts` |
| 窗口状态机扩展 | 长按呼出保持（忽略失焦）、拖拽 blocker、放下后延时隐藏、兜底恢复隐藏 | `src/main/window.ts` |
| 渲染界面 | 虚拟化网格 / 列表、卡片、拖入悬浮层、提示 Toast、空状态；鼠标手势拖出；缩略图防抖请求 | `src/renderer/src/components/{LibraryView,ItemCard,DropOverlay,Toast,EmptyLibrary}.tsx`、`hooks/{useExternalDrop,useLibrary}.ts`、`lib/virtual.ts` |
| 文档 | 本文、README、12 张阶段 2 实机截图 | `docs/PHASE2.md`、`README.md`、`docs/screenshots/phase2-*.png` |

## 3. 功能说明

### 3.1 拖入（外部 → 面板）

窗口级 `dragenter / dragover / drop` 监听，任何非"面板自身卡片"的拖拽都进入悬停态：面板显示"松开以 复制"悬浮层，同时通过 `librarySetDragIn` 通知主进程开启 `dragIn` blocker（悬停 / 导入 / 下载期间不会因失焦或松开快捷键而隐藏；30 s 无事件兜底解除）。

放下时按以下顺序采集：

| 拖拽来源 | 浏览器给出的载荷（实测） | 采集结果 |
| --- | --- | --- |
| 资源管理器文件（详情视图 / 大图标视图） | `types=["Files"]`（大图标视图带 `text/plain`、`text/uri-list`、`text/html`） | `webUtils.getPathForFile` 得到真实路径 → **path 条目**，默认以引用方式入库 |
| 浏览器中已加载的远程 / 本地 `<img>` | `types=["text/plain","text/uri-list","text/html","Files"]`，`files=1`（无磁盘路径） | 读取字节 → **bytes 条目**，按 sha256 去重后写入 `files/<id>/`（A 策略） |
| 浏览器中的图片链接（`<a href=图片>` 或图片地址文本） | 无文件，`uri-list` / `html` 含 URL | **url 条目** → `net.fetch` 下载（校验响应为图片且 ≤ 60 MB） |
| 浏览器中未加载完成的 `<img>`、DOM 元素（如 CSS `background-image` 的 div）、纯文本 | 拖入时为 `types=[]`，放下时无文件、无可解析 URL | 跳过，Toast「没有可收藏的内容」，并申请 1.2 s 停留宽限（见 §4.4） |
| 一次拖入多个文件 / 文件夹混合 | `files=N` | 文件逐个入库；文件夹（D 策略）报「暂不支持直接拖入文件夹」，不中断其余条目 |
| 单次超过 64 项 | — | 仅处理前 64 项并提示 |

导入完成后按结果组合 Toast：`已收藏 N 项` / `N 项已在收藏中` / `首个失败项未收藏：原因`（多于 1 项时带"等 N 项"）/ `跳过：…`。全为新增或重复时绿色，全失败时警告色，混合时信息色。

### 3.2 收藏库

```text
<libraryPath>/                    默认 ~/MistDock/library（配置 storage.libraryPath）
  library.db (+ -wal / -shm)      SQLite，user_version=1，WAL
  files/<itemId>/<name>           复制模式与浏览器下载项（fetched）的实体文件
  thumbs/<itemId>.jpg|.png        缩略图缓存（512 px 上限）
  tmp/                            落盘临时区（启动时清理残留）
```

- **引用模式（默认）**：本地文件只记录原路径，不复制、不占用额外空间；原文件被移动 / 删除后卡片显示「原文件缺失」角标，无法拖出（主进程同样会拒绝并给出原因）。
- **复制模式**（`storage.mode: "copy"`，每次导入时读取，改配置无需重启）：把文件复制进 `files/<id>/`，之后原文件被删除也不影响预览与拖出（单文件上限 2 GB）。
- **浏览器图片（fetched）**：`source: "web", storage: "fetched"`，字节 / URL 下载一律写入收藏库，记录 `sourceUrl`，卡片 / 列表显示来源域名（如 `httpbin.org`）。
- **去重（C 策略）**：`source_key` 唯一索引 —— 本地 `local:<小写规范路径>`（Windows 大小写不敏感）、网页下载 `web:<规范化 URL>`（去 hash）、字节图片 `bytes:<sha256>`。重复项不新建条目，只计入「已在收藏中」。
- **数据安全**：只接受校验后的条目（`parseDropEntries`）；相对路径解析拒绝逃出收藏库目录；写库文件先落到 `tmp/*.part` 再 `rename` 进 `files/<id>/`；插入失败会清理已复制的目录。数据库只允许应用自身 `origin` 通过 `mistdock://thumb/` 读取缩略图（UUID 校验 + `initiatorOrigin` 白名单）。

### 3.3 展示与缩略图

- **虚拟化**：网格（按容器宽度自动 3–8 列）与列表（固定行高）两种视图，仅渲染可视行 + 上下各 2 行 overscan；切换按钮在标题栏，视图选择保存在渲染进程 `localStorage`。
- **懒加载缩略图**：渲染进程只为"进入视口的 `pending` 项"发送 `libraryRequestThumbs`，并在滚动停止 140 ms 后才请求（避免快速拖动滚动条时把途经行全部排队生成）。主进程按并发 2 生成并逐项广播 `library:item-updated`，卡片即时替换占位图。
- **生成策略**（`ThumbnailService`）：① `nativeImage.createThumbnailFromPath`（系统缩略图提供者）→ ② `nativeImage.createFromPath` 直接解码 → ③ `app.getFileIcon` 系统文件图标兜底；检测透明像素时输出 PNG，否则 JPEG（质量 82），最长边 512 px。无可用来源（如 .zip）标记 `failed`，界面保留类型图标。
- 卡片信息：文件名、类型 / 来源域名、大小；网页来源带右上角小地球角标；缺失原文件带红色「原文件缺失」角标与副标题前缀。

### 3.4 拖出（面板 → 其他应用）

- 在卡片上按住左键并移动 ≥ 6 CSS px 触发拖出（原因见 §4.1）；鼠标按下时**不**使用 HTML5 `draggable`。
- 渲染进程调用 `library.dragOut(ids)` → 主进程校验文件存在 → 主进程 `webContents.startDrag({ file, files, icon })` 发起真实 OLE 拖拽：Figma、AI 工具、浏览器页面、资源管理器等任何接受 `CF_HDROP` 的位置都可接收。网页下载 / 复制模式条目拖出的是收藏库内实体文件，引用模式拖出的是原文件。
- 拖出期间 `dragOut` blocker 生效，面板不因失焦 / 松键隐藏；worker 线程每 80 ms 检查一次 `WS_EX_TOPMOST`，被其他窗口压下去时立即重新置顶（最长 120 s），保证拖拽全程可见；结束后清除 blocker、再次置顶并恢复。
- 缺失原文件的卡片不发起拖拽（`!item.missing` 才进入手势）；主进程 `handleDragOut` 仍有兜底校验（文件在拖出瞬间消失 / 非法 id / 并发拖出均返回中文错误）。

### 3.5 显示 / 隐藏与 A、B 策略

- **长按呼出保持**：长按快捷键呼出的面板在按住期间忽略失焦 / 点击外部（方便去别的窗口抓取内容），直到快捷键松开。固定（图钉）与切换降级模式仍按阶段 1 规则失焦隐藏。
- **拖拽 blocker**：`dragIn`（外部悬停至放下 / 离开，失败兜底 30 s）与 `dragOut`（`startDrag` 返回前）期间，松键（`hotkey`）、失焦（`blur`）、Esc / 关闭等隐藏请求一律记入 `pendingHideReason`，blocker 全部解除后按原请求原因继续收起。松键发生在拖拽中途时，放下后按 B 策略停留 1.2 s 再收起。
- **放下后宽限（B 策略）**：`addDropped` 产生新增或重复结果时，以及"放下但无可收藏内容"（`libraryDropSkipped`）时，主进程 `deferAutoHide(1200)`；快捷键已松开则 1.2 s 后回放挂起的隐藏，快捷键仍按住则正常等松键。提示 Toast 的显示时间长于 1.2 s（如警告 5.2 s），松开后的面板会在宽限结束时收起。
- **全屏浏览器之上保持可见**：见 §4.2、§4.3。

## 4. 关键技术决策与踩坑记录

### 4.1 Shift 按住时 Chromium 不触发 `dragstart` → 改用鼠标手势拖出

实测在按住 `Ctrl + Shift + Space` 期间对 `draggable` 卡片按下鼠标，`mousedown` 正常触发但 `dragstart` 永远不触发（只按 Ctrl 或只按 Space 正常；Windows 上 Shift + 拖拽具有"强制移动"等语义，Chromium 在修饰键为 Shift 时抑制 HTML5 拖拽启动）。而长按呼出的拖出场景恰恰要求整个拖拽期间快捷键保持按住，HTML5 拖拽从根上不可用。

最终方案：卡片不再 `draggable`；`LibraryView` 在卡片上记录 `mousedown` 起点（`screenX/screenY`，仅主键），窗口级 `mousemove` 检测到位移 ≥ 6 px 且左键仍按下时调用 `library.dragOut([id])` 进入主进程 OLE 拖拽；`mouseup` / `blur` 取消待触发状态。`library.dragOut` 在主进程同步阻塞于 OLE 循环期间，由 worker 线程维持置顶。阶段 2 一次手势拖出一张卡片（主进程 `startDrag({ file, files })` 已支持多文件）。

### 4.2 全屏 Chrome 之上保持可见：激活显示 + 原生置顶 + 渐入完成后补报

实测（Electron 45 + Windows 11）：

1. 全屏 Chrome 持有前台时，`win.setAlwaysOnTop(true)`（Electron 缓存标志已为 true 时直接跳过 Win32 调用）与 `showInactive()` 都压不住全屏窗口。
2. 原生 `SetWindowPos(hwnd, HWND_TOPMOST, …, SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE)` 在窗口**不透明度仍为 0**（渐入第一帧）时调用返回成功但 `WS_EX_TOPMOST` 未真正生效；渐入结束（不透明）后同一调用才可靠生效。因此显示流程为：`reapplyAlwaysOnTop()`（若已 topmost 直接返回，**不再**先 `setAlwaysOnTop(false)` 再 `true`——对非激活窗口这样做反而会丢失 topmost）→ 渐入 140 ms 完成回调里再补报一次（已是 topmost 则空操作）。日志可见 `topmost reapplied … topmost=false electron=false` → 淡入完成 `… topmost=true electron=true`。
3. 长按呼出改为激活显示（`win.show()` + `win.focus()`）并配合 §3.5 的"长按期间忽略失焦"；`activateOnShow: false` 时仍用 `showInactive()`，在全屏窗口之上可能被压住（见限制）。
4. 拖出期间主进程阻塞在 `startDrag`，定时器无法运行：`native/zorder.ts` 使用 `worker_threads`（`eval: true`，koffi 通过 `require.resolve` 传入）循环检查 `GetWindowLongPtrW(GWL_EXSTYLE) & WS_EX_TOPMOST`，缺失即 `SetWindowPos` 提升；`SharedArrayBuffer + Atomics.wait` 控制停止。

### 4.3 `getPathForFile` 与拖入载荷的实测差异

- 资源管理器拖拽（详情视图与本次大图标视图）中 `webUtils.getPathForFile(file)` 返回真实路径 → path 条目；此前个别日志中出现的 `kinds=bytes` 条目实际来自浏览器侧拖拽（Chrome 渲染出的图片没有磁盘路径），按 sha256 命中已有条目并计入"已在收藏中"属预期行为。`LibraryImporter` 为此保留了一条 debug 日志（`bytes duplicate: name=… key=… existing=…`），仅在 `MISTDOCK_DEBUG=1` 时输出。
- 浏览器拖拽 DOM 元素（QA 页 ④ CSS 背景图）在 `dragenter/dragover` 阶段 `dataTransfer.types` 为 `[]`，`drop` 时同样无文件、无可解析 URL：Chromium 不暴露该元素的背景图地址，应用无法凭空取得。因此拖入悬停判断改为"非内部拖拽即接受"，到放下时再判断可采集性，避免悬停层闪烁或误拒；结果为警告 Toast「没有可收藏的内容」+ 1.2 s 宽限。
- 合成输入（`mouse_event`）在面板刚激活抢走焦点后，第一次按在非前台资源管理器窗口上的"按下即拖"有时只起到激活窗口 / 选中项的作用而不产生 OLE 拖拽；先单击一次目标文件再拖即可稳定触发（真实鼠标操作通常一次完成）。这属于测试注入方式的现象，不是应用逻辑分支。

### 4.4 放下但无内容可收藏时的提示停留

`collectDropEntries` 得到空结果时渲染进程调用 `library.dropSkipped()`（新 IPC，经 `isTrustedSender` 校验）→ 主进程 `deferAutoHide(DROP_GRACE_MS)`。若快捷键已在拖拽中松开，面板在 1.2 s 后回放 `hotkey` 隐藏；若仍按住则等松键。这样"没有可收藏的内容"提示至少停留 1.2 s。

### 4.5 缩略图懒加载：只生成真正停留过的视口

首次实现中，快速拖动滚动条经过的每一行都会触发 `libraryRequestThumbs`：在 520 项测试库里一次 0.7 s 的滚动条拖动让 372 张待生成图片中的 334 张被排队生成。现改为滚动停止 140 ms 后才请求当前视口的待生成项：同样操作后只生成视口曾停留位置对应的 72 张（初始视口 22 + 途中停留 26 + 最终视口 24），其中 300 张仍保持 `pending`，滚动到相应位置时才生成。初始打开时的 140 ms 延迟用户无感（占位图标同时淡入）。

### 4.6 其它取舍

- 图片签名嗅探（PNG / JPEG / GIF / WebP / BMP / ICO / TIFF / SVG / AVIF 等）决定扩展名与 MIME，不信任拖入载荷声称的类型；URL 下载校验 `content-type` 与实际字节嗅探，非图片响应（即使 HTTP 200）拒绝并可按 `html` 中的候选 URL 回退。
- 粘贴板 / 拖拽里的 `data:` 图片按 base64 / 百分号解码后作为 bytes 入库（单张同样受 60 MB 限制）。
- 拖出图标取首项的 256 px 缩略图（`nativeImage.createFromPath`），无缩略图时取系统文件图标。

## 5. 实机验收清单

### 5.1 拖入（资源管理器 / 浏览器）

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 资源管理器详情视图一次拖入 10 个文件（png / jpg / svg / pdf / txt / md / zip） | 全部以引用模式入库，顺序与拖入一致，图片 / PDF 生成缩略图 | 通过 | 日志 `drop received: entries=10 kinds=path,…` → `drop done: added=10 duplicates=0 failed=0`；DB 10 条 `storage=reference`、`thumb_state=ready` |
| 大图标视图拖入新文件（验收 A.png） | path 条目，缩略图就绪，列表首位 | 通过 | `drop received types=["Files"] files=1` → `entries=1 kinds=path` → `added=1`；[phase2-grid.jpg](screenshots/phase2-grid.jpg) 第 2 张卡片 |
| 浏览器拖入已加载的远程图片（`https://httpbin.org/image/webp`） | 自动下载入库（fetched），记录来源域名，去重 | 通过 | `kinds=bytes` → `added=1`；DB `webp.webp` `source=web storage=fetched source_url=… size=10568`；[phase2-browser-drag-in.jpg](screenshots/phase2-browser-drag-in.jpg)（Toast「已收藏 1 项」） |
| 浏览器拖入图片链接（只有 URL） | `net.fetch` 下载为 `jpeg.jpg` | 通过 | DB `jpeg.jpg source=web storage=fetched source_url=https://httpbin.org/image/jpeg size=35588` |
| 浏览器拖入本页图片（本地 QA 页 `<img>`） | 按字节入库，透明图缩略图保持透明底 | 通过 | DB `日落 渐变.png (web, fetched, bytes:f1a3eb…)`，卡片带地球角标 |
| 重复拖入同一文件 / 同一图片 | 不新增，Toast「已在收藏中」 | 通过 | 大图标视图再次拖入 A.png + B.txt：`added=1 duplicates=1`；浏览器侧重复字节命中 `bytes:` key（debug 日志确认） |
| 拖入文件夹 | 跳过并提示，不影响同批其它文件 | 通过（单测 + Toast 逻辑） | `tests/libraryStore.test.ts > reports missing files, directories and special files as failures`；提示「暂不支持直接拖入文件夹」 |
| 拖入 CSS 背景图元素（Chrome 不提供载荷） | 悬停层正常出现，放下后提示无可收藏内容并停留 1.2 s | 通过 | [phase2-skip-toast.jpg](screenshots/phase2-skip-toast.jpg)；日志 `drop skipped: []` → `drop-skipped` → `auto-hide deferred for 1200ms` |
| 拖入跨过面板底部 / 快速移出 | 悬停态正确结束，不残留 | 通过 | 拖拽离开后 `blocker dragIn cleared` |
| 缺失原文件的引用项 | 显示「原文件缺失」角标与副标题前缀，缓存缩略图仍显示；不可拖出 | 通过 | 移走 `最终验收 A.png` 后重新呼出：[phase2-missing-original.jpg](screenshots/phase2-missing-original.jpg)；恢复文件名后角标消失 |
| 复制模式（`storage.mode=copy`）拖入 | 复制到 `files/<id>/`，`storage=copy`；原文件删除后仍可预览、可拖出 | 通过 | DB `最终验收 B.txt storage=copy rel_path=files/054e2d48…/最终验收 B.txt`；删除原文件后的全新呼出无缺失角标（[phase2-hold-over-chrome.jpg](screenshots/phase2-hold-over-chrome.jpg)），拖出到 Chrome 成功（§5.2） |

### 5.2 拖出（面板 → 全屏 Chrome / 其它应用）

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 长按呼出（全屏 Chrome QA 页在后方） | 面板显示在全屏 Chrome 之上 | 通过 | 日志 shown → `topmost reapplied … topmost=true electron=true`；[phase2-hold-over-chrome.jpg](screenshots/phase2-hold-over-chrome.jpg) |
| 按住快捷键期间从卡片拖出（jpeg.jpg）到全屏 Chrome 页面 | 拖拽启动；面板全程可见；Chrome 收到真实文件 | 通过 | 日志 `blocker dragOut active` → `drag out start items=1 file=…jpeg.jpg` → `drag out ended after …ms` → `blocker dragOut cleared`；拖拽中截图 [phase2-dragout-mid.jpg](screenshots/phase2-dragout-mid.jpg)（面板在顶 + 文件拖影），松手后 QA 页显示「第 5 次收到 1 个文件：jpeg.jpg — 35,588 字节 (image/jpeg)」[phase2-dragout-result.jpg](screenshots/phase2-dragout-result.jpg) |
| 拖拽中途松开快捷键 | 不隐藏，拖拽结束（放下）后停留 1.2 s 再收起 | 通过 | `hotkey release deferred: drag blocker active` → 放下 → `auto-hide deferred for 1200ms` → `replaying deferred hide (hotkey) after drop-grace-elapsed` → `hidden reason=hotkey` |
| 复制模式条目（原文件已删除）拖出 | 从收藏库副本拖出成功 | 通过 | `drag out start items=1 file=…library\files\054e2d48…\最终验收 B.txt`；QA 页「第 6 次收到 1 个文件：最终验收 B.txt — 28 字节 (text/plain)」 |
| 缺失原文件的卡片按住拖动 | 不发起拖拽（不报错、不隐藏） | 通过 | 缺失卡片不移交手势；主进程兜底：`tests/libraryService.test.ts > refuses to drag out missing originals…` |
| 拖出到资源管理器 / 其它 OLE 目标 | 与 Chrome 同为 `CF_HDROP` 接收方 | 未逐一实机验证（同一 OS 拖拽通道） | 主进程以 `startDrag` 提供真实文件路径 |
| 切换模式下拖出 | 切换模式（非长按）下拖拽，面板保持可见，可正常放到全屏 Chrome | 通过 | 临时截图显示切换模式拖出 webp.webp 途中面板在顶、拖影位于右侧 QA 页上（该次未归档，主进程日志与长按模式同为 `dragOut` blocker 路径）；固定模式下的拖出未单独实测 |

### 5.3 大规模库：虚拟化与缩略图懒加载

用临时脚本向全新收藏库写入 **520 项**（372 张图片 `pending` + 148 个非图片 `none`，引用同一组真实样本文件）实测：

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 首次呼出 520 项网格 | 只渲染可视行；只为可见图片生成缩略图 | 通过 | 呼出前 DB `pending=372`，停留约 3 s 后 `ready=22, pending=350`；[phase2-many-grid.jpg](screenshots/phase2-many-grid.jpg) |
| 标题计数与滚动条 | 显示「520 项」，滚动条与总高度匹配 | 通过 | 同上截图 |
| 拖动滚动条到中段 | 只为停留过的视口生成（140 ms 防抖生效） | 通过 | 修复前 0.7 s 拖动触发 334 张；修复后 `ready=72, pending=300`（初始视口 + 途中停留 + 最终视口）；[phase2-many-scrolled.jpg](screenshots/phase2-many-scrolled.jpg) |
| 列表视图 520 项 | 固定行高虚拟滚动，缩略图正常 | 通过 | [phase2-many-list.jpg](screenshots/phase2-many-list.jpg) |
| 非图片 / 无缩略图来源 | 保留类型图标，不反复请求 | 通过 | 148 项 `thumb_state=none` 未被请求；`tests/thumbnails.test.ts > marks an item failed when nothing can produce an image` |

### 5.4 阶段 1 回归

| 用例 | 预期 | 实测结果 | 证据 |
| --- | --- | --- | --- |
| 长按呼出 / 松开隐藏 | 不变 | 通过 | 多次 `shown reason=hotkey` → `chord released; requesting hide` → `hidden reason=hotkey via=renderer` |
| 长按呼出期间点击其它窗口（失焦） | 不隐藏（新规则），松开后隐藏 | 通过 | `blur ignored: hold-summoned panel stays until shortcut release` |
| 长按期间点击图钉固定 | 松开后仍显示；再点图钉取消固定并收起 | 通过 | `pin toggled -> true` → 松键后无 hidden；`pin toggled -> false` → `close requested (unpin)` → `hidden reason=unpin via=renderer` |
| 切换模式（`MISTDOCK_FORCE_TOGGLE=1`） | 轻点显示并保持，再点隐藏 | 通过 | `toggle mode: showing window after 180ms` → 第二次 `second press; requesting hide` → `hidden reason=hotkey` |
| 切换模式下按 Esc | 隐藏 | 通过 | `close requested (esc)` → `hidden reason=esc via=renderer` |
| 网格 / 列表切换 | 即时切换并记住 | 通过 | [phase2-grid.jpg](screenshots/phase2-grid.jpg) / [phase2-list.jpg](screenshots/phase2-list.jpg)；重启后保持上次视图 |
| 拖拽缩放 / 移动 | 不变 | 通过 | 滚动测试中误触右边缘缩放手柄：`resize start dir=e …` → `resize end (renderer)`，面板几何恢复 960×640 |
| `Esc` 在按住 `Ctrl+Shift+Space` 期间 | 系统会打开任务管理器（阶段 1 已记录，任何应用无法拦截） | 复现（误触） | 注入 Esc 时弹出了任务管理器（已关闭）；松开后再按 Esc 正常（上一条切换模式用例同一路径） |

### 5.5 工程检查

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过（0 错误） |
| `npm test` | 通过：11 个文件，**169 项**（阶段 1 原为 4 文件 93 项，移除 macOS 专属用例后为 90 项；本阶段 7 个文件 79 项） |
| `npm run build` | 通过，产物 `out/` |
| 以 `out/` 产物启动 | 上述全部实机用例均基于构建产物 |
| 截图归档 | `docs/screenshots/phase2-*.png` 共 12 张，拍自阶段 2 收尾阶段的构建：`phase2-list.jpg` 来自最终构建，其余来自同一界面、稍早的构建（后续改动仅为拖出改为鼠标手势、原生置顶守卫、缩略图请求防抖与调试日志，均不改变这些画面所展示的界面与结果） |

## 6. 自动化测试（169 项）

| 文件 | 数量 | 覆盖点 |
| --- | --- | --- |
| `tests/shortcut.test.ts` | 19 | 阶段 1：快捷键解析 / 校验 / Windows 虚拟键码表（已移除 macOS 专属用例） |
| `tests/windowPosition.test.ts` | 31 | 阶段 1：居中、夹取、缩放几何、多屏定位 |
| `tests/config.test.ts` | 15 | 阶段 1：配置清洗与持久化 |
| `tests/hotkey.test.ts` | 25 | 阶段 1：长按阈值、松开轮询、切换降级 |
| `tests/library.test.ts` | 15 | 文件名清洗与截断（保留扩展名）、大小格式化、类型 / MIME 映射、URL 规范化与来源主机、缩略图 URL 版本、图片签名嗅探（PNG/JPEG/GIF/WebP/BMP/ICO/TIFF/SVG/AVIF）、`parseDropEntries` 校验与限额 |
| `tests/drop.test.ts` | 16 | HTML 实体解码、`uri-list` / `<img src>` / CSS `url()` / 纯文本 URL 提取与去重、`data:` 图片解码；`collectDropEntries`：磁盘文件 → path、浏览器图片 → bytes、非图片虚拟文件跳过、混合拖入、单 URL 回退、多 URL 拆分、空 / 抛错载荷容错 |
| `tests/libraryStore.test.ts` | 17 | 收藏库目录创建与残留清理、路径越界拒绝、Windows 大小写不敏感 source key、同步盘 / UNC 检测、WAL 与迁移、同步盘回退 DELETE、拒绝更新版本数据库、事务回滚；仓库插入 / 排序 / 去重查找 / 缩略图更新；导入器：引用 / 复制模式、缺失 / 目录 / 特殊文件失败、复制模式独立性、字节图片清洗与去重、URL 下载回退与失败缓存、非图片响应拒绝、拖入顺序保持、模式即时读取 |
| `tests/libraryService.test.ts` | 9 | 服务装配与协议注册、空库列表；拖入入库 → 广播 → 1.2 s 宽限 → 懒生成缩略图；重复 / 非法载荷 / 字节图片来源；`startDrag` 参数与 blocker 释放；`dragIn` blocker 与跳过放下的宽限；缺失原文件 / 非法 id 拒绝拖出；复制模式即时生效；`mistdock://` 缩略图协议仅限应用 origin 与已知 id；初始化失败时返回不可用而非抛错 |
| `tests/thumbnails.test.ts` | 11 | 等比缩放、透明像素检测；JPEG / PNG 输出与仓库更新、系统缩略图失败回退直接解码、再回退文件图标、全部失败标记、缺源不调用 OS、非 pending 忽略与重复请求去重、并发上限、关闭后停止 |
| `tests/virtual.test.ts` | 9 | 网格列数 / 卡片尺寸 / 总高度随容器宽度变化、最小 1 列与列数上限、空列表；列表行高；可视行窗口（overscan、夹取、非法输入、负偏移）；行分块 |
| `tests/zorder.test.ts` | 2 | 64 / 32 位窗口句柄解码；加载 user32，无效句柄 `isTopmost=false` / `raise=false` |

## 7. 未验证项与已知限制

| 项目 | 状态 / 说明 |
| --- | --- |
| macOS | **不在范围内，相关代码已移除**：按 2026-12-21 的范围决定不再支持 macOS；Vibrancy、`type: 'panel'`、CoreGraphics 轮询、`trayTemplate` 模板图标、非 Windows 路径键 / 同步盘检测等分支及对应测试与资源均已删除，仅支持 Windows 11 |
| 多显示器 / 混合 DPI | **未实机验证**（单屏）。 |
| 真实 Figma / AI 工具 | **未验证**（无账号）。拖放接收方以全屏 Chrome 中的 QA 页面（HTML5 `drop` + `dataTransfer.files`）和资源管理器验证；Figma / 多数 AI 工具同为接收 `CF_HDROP` 的 OLE 目标，但仍建议在真实账号里试一次 |
| 浏览器 CSS `background-image` 等 DOM 元素拖拽 | **不可采集**：Chromium 在 `dragstart/drop` 中不暴露背景图 URL（`types=[]`、无文件）。表现为警告 Toast「没有可收藏的内容」+ 1.2 s 宽限；已加载的 `<img>` 与图片链接正常 |
| 浏览器中未加载完成的 `<img>` | 拖出时 `types=[]`、`files=0`，视为不可采集（同上提示） |
| 以管理员身份运行的源窗口（资源管理器等） | Windows UIPI 限制：普通权限进程默认无法向高完整性级别进程拖放（未实测，属系统限制） |
| 一次拖出多项 | 主进程 `startDrag` 传 `files[]` 已支持（上限 64），但渲染层拖出手势一次只拖一张卡片；多选与批量拖出属阶段 3 |
| 拖出时快捷键已松开 | 拖拽本身仍受 blocker 保护；松手后**没有** 1.2 s 停留宽限（面板立即收起），B 策略目前只覆盖"放下成功 / 无可收藏内容"两种拖入结果 |
| 长按呼出的面板会抢占焦点 | 为压住全屏窗口并在长按期间保持显示，呼出时激活并聚焦面板，且在快捷键松开前忽略失焦；若需不抢焦点（`activateOnShow: false`），`showInactive` 在全屏窗口之上可能被压住 |
| 按住 `Ctrl+Shift+Space` 时按 `Esc` | Windows 保留的 `Ctrl+Shift+Esc`（任务管理器），系统层面无法拦截；松开后按 Esc 或再点一次（切换模式）可收起 |
| 文件夹拖入 / 收藏库内文件夹 / 搜索 / 排序 / 多选 / 重命名 / 删除 / 单项移除 | 阶段 3（按 E 约定，阶段 2 不提供单项移除） |
| 设置面板 | 阶段 3。当前通过 `config.json` 修改 `storage.mode`、`storage.libraryPath`、`behavior.activateOnShow` 等后重启生效（存储模式即时生效） |
| 超大收藏库性能 | 已实测 520 项；更大规模（数万项）未实测，列表查询按 `created_at DESC, id DESC` 索引 |
| 打包 / 登录启动 / 自动更新 | 阶段 4（`launchAtLogin` 仅持久化） |

## 8. 复现验收的命令

```powershell
# 1. 静态检查、单测与构建
npm run typecheck
npm test
npm run build

# 2. 以构建产物启动（保持终端运行）
$env:MISTDOCK_DEBUG = '1'; .\node_modules\.bin\electron .

# 3. 另开一个 PowerShell：按住 3 秒呼出；面板显示后在浏览器中拖入图片 / 文件，
#    或从资源管理器拖文件到面板上松手；面板内按住卡片拖到目标应用松手
powershell -ExecutionPolicy Bypass -File scripts\simulate-hold.ps1 -HoldMs 3000

# 4. 切换模式下的轻点开关与 Esc
$env:MISTDOCK_FORCE_TOGGLE = '1'; .\node_modules\.bin\electron .
```

收藏库默认位于 `~/MistDock/library`（可在 `%APPDATA%\MistDock\config.json` 的 `storage.libraryPath` 修改）；日志位于 `%APPDATA%\MistDock\logs\main.log`。

## 9. 截图索引

| 截图 | 内容 |
| --- | --- |
| [phase2-hold-over-chrome.jpg](screenshots/phase2-hold-over-chrome.jpg) | 长按呼出：面板位于全屏 Chrome 之上（15 项，含 3 个网页来源项；后方可见拖出接收结果） |
| [phase2-grid.jpg](screenshots/phase2-grid.jpg) | 网格视图（面板区域） |
| [phase2-list.jpg](screenshots/phase2-list.jpg) | 列表视图（含网页来源域名与大小） |
| [phase2-drop-overlay.jpg](screenshots/phase2-drop-overlay.jpg) | 拖入悬停：「松开以 复制」悬浮层与文件拖影 |
| [phase2-browser-drag-in.jpg](screenshots/phase2-browser-drag-in.jpg) | 浏览器图片拖入完成：Toast「已收藏 1 项」，网页来源项带地球角标 |
| [phase2-skip-toast.jpg](screenshots/phase2-skip-toast.jpg) | 不可采集内容放下后的警告 Toast「没有可收藏的内容」 |
| [phase2-missing-original.jpg](screenshots/phase2-missing-original.jpg) | 引用模式原文件被移走：「原文件缺失」角标与副标题前缀 |
| [phase2-dragout-mid.jpg](screenshots/phase2-dragout-mid.jpg) | 拖出进行中：按住快捷键，面板与文件拖影位于全屏 Chrome 之上 |
| [phase2-dragout-result.jpg](screenshots/phase2-dragout-result.jpg) | 拖出结果：QA 页面显示「收到 1 个文件：jpeg.jpg」 |
| [phase2-many-grid.jpg](screenshots/phase2-many-grid.jpg) | 520 项网格：仅可视行生成缩略图（22 / 372） |
| [phase2-many-scrolled.jpg](screenshots/phase2-many-scrolled.jpg) | 520 项滚动到中段：新进入视口的行按需补齐缩略图 |
| [phase2-many-list.jpg](screenshots/phase2-many-list.jpg) | 520 项列表视图 |
