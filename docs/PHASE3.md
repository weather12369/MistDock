# 阶段 3 验收记录：文件夹、搜索排序、多选整理、设置面板与收藏库迁移

> 日期：2026-12-21 · 平台：Windows 11（仅 Windows）· 分辨率 2560×1600 @150%（逻辑 1707×1067）· Electron 45.8.2（Chromium 156 / Node 24.24）· 构建产物 `out/`（`npm run build`）

阶段 3 在阶段 2 的收藏库（引用 / 复制 / 下载、缩略图、拖入拖出）之上，加入了嵌套文件夹与面包屑、全库搜索、6 种排序、多选与批量整理、内联重命名、右键菜单、图片灯箱预览、删除（只删索引 / 彻底删除）、内部拖拽移动 / 复制（含拖出面板交给系统）、外部文件按文件夹卡片 / 面包屑定向入库，以及可实时生效的设置面板与收藏库迁移。

## 1. 验收环境与方法

| 项目 | 说明 |
| --- | --- |
| 应用启动 | `MISTDOCK_USER_DATA=<临时 profile> MISTDOCK_DEBUG=1 electron . --remote-debugging-port=9222`；所有验收都在隔离 profile 中运行，未触碰真实 `%APPDATA%\MistDock` 与 `~/MistDock`（已核对） |
| 界面驱动 | 渲染进程通过 Chromium DevTools Protocol 驱动（可信鼠标 / 键盘事件 + DOM 状态读取）；需要真实 OS 语义的环节用 Win32 级输入注入 |
| 真实系统输入 | `keybd_event` 按住 `Ctrl+Shift+Space`（`scripts/simulate-hold.ps1`）、`mouse_event`/`SetCursorPos` 真实拖拽（`scripts/simulate-drag.ps1`）与点击；迁移目录选择器用 Win32 定位原生对话框控件后真实鼠标点击 + `SendKeys` |
| 外部拖入 / 拖出接收方 | QA 辅助窗口 **DropLab**（独立的临时 Electron 窗口，置顶在屏幕右侧）：上半区用 `webContents.startDrag` 发起真实 OLE 文件拖拽，下半区作为 `drop` 接收区记录收到的文件名、大小、类型与 `webUtils.getPathForFile` 路径。验收后已随临时脚本一起清理 |
| 初始数据 | 用 `node:sqlite` 手工构造 **v1（阶段 2）收藏库**：`user_version=1`、无 `folders` 表、8 条引用项（6 张生成的示例图 + 2 个文档）；启动应用即走真实 v1→v2 升级 |
| 证据来源 | 主进程日志（`logs/main.log`）、SQLite 与磁盘文件检查、OS 剪贴板 / 注册表 / 可见窗口列表、整屏截图（DPI 感知裁剪到面板区域） |

QA 中创建的临时脚本、隔离 profile、示例文件与迁移目标目录均位于 `.scratch/qa/`（已 gitignore，交付前清理）。

## 2. 交付物

### 2.1 数据层（schema v2）

- `folders` 表：`id / name / parent_id(自引用, ON DELETE CASCADE) / created_at / updated_at`，唯一索引 `(COALESCE(parent_id,''), name COLLATE NOCASE)` 保证同一父级下名称不重复；`idx_folders_parent` 用于遍历。
- `items` 重建：取消 `source_key` 的 `UNIQUE` 约束（改为普通索引 `idx_items_source_key`），使「复制到…」可以让多条记录指向同一来源；新增 `folder_id REFERENCES folders(id) ON DELETE CASCADE`、`idx_items_folder_created (folder_id, created_at DESC, id DESC)`。
- 迁移：`openLibraryDatabase` 在升级前先 `PRAGMA wal_checkpoint(TRUNCATE)` 并把旧库复制为 `library.db.bak-v1`（若已存在则不覆盖；复制失败会中止升级并报中文错误）；整个 v1→v2 在事务内执行，失败回滚。
- 仓储：`LibraryRepository` 新增 `renameItem / setItemRelPath / moveItems / removeMany`，以及 `listFolders / getFolder / findChildFolder / insertFolder / renameFolder / moveFolder / removeFolderTree`（递归 CTE，按深度倒序删除；不存在时为空操作）。`findBySourceKey` 改为返回最早的一条，允许重复来源。

### 2.2 主进程服务与 IPC

| 能力 | 说明 |
| --- | --- |
| 文件夹 | 新建（默认名「新建文件夹」自动避让重名）、重命名（同名自动追加 ` (2)`…；仅大小写变化允许）、移动（禁止移动到自身或子孙：`不能把文件夹移动到它自己里面` / `不能把文件夹移动到它的子文件夹中`；目标处同名自动避让）、删除（整棵子树 + 收藏项；删除库内副本与缩略图，引用项原文件保留） |
| 收藏项 | 重命名（非法字符替换为 `_`、保留扩展名、冲突自动编号、新扩展名重新判定 MIME/kind；引用项只改显示名，复制 / 下载项同步重命名 `files/<id>/` 内文件，数据库失败时回滚文件系统操作）；移动到文件夹；复制到文件夹（新 UUID、`sourceKey = 原 key + "#copy:<newId>"`、复制库内文件与已就绪缩略图、`createdAt` 晚于来源以保持顺序）；`openItem / revealItem / copyItemPath`（文件缺失时给出中文错误，复制路径仍可用） |
| 删除 | 默认只删索引：引用项原文件不动；复制 / 下载项删除库内副本与缩略图。彻底删除（仅引用项有外部原文件）：`shell.trashItem` 移入回收站，失败则保留记录并在 `failed` 中逐项报告；导入进行中禁止删除 |
| 迁移收藏库 | 目标可为空目录 / 不存在（自动创建）/ 忽略 `desktop.ini`、`Thumbs.db`；拒绝：与当前相同（大小写不敏感）、位于当前库内部、不是文件夹、非空。流程：WAL checkpoint → 关闭缩略图与数据库 → 复制 `library.db`、`files/`、`thumbs/` → 重新打开校验条目与文件夹数量 → 写入 `config.storage.libraryPath` → 打开新库；任何一步失败回滚配置并重新打开旧库、清理目标里的残留；旧目录原样保留。迁移期间其它写操作返回「正在迁移收藏库，请稍候」 |
| 预览协议 | `mistdock://item/<id>?v=<updatedAt>`：仅允许应用自身来源；仅图片项（否则 415）；解析库内副本或引用原文件路径，经 `net.fetch(file://…)` 返回字节，`Cache-Control: no-cache`、`X-Content-Type-Options: nosniff`；缺失返回 404 |
| 内部拖拽 blocker | 新增 `library.setInternalDrag(active)`：把拖拽过程挂到主进程 blocker 上，拖拽 / 拖出交接期间窗口不会因失焦或松键而隐藏 |
| 拖入目标 | `addDropped(entries, folderId?)`：文件夹 id 不存在时回落到根目录；新增条目写入 `folder_id` |

### 2.3 设置服务（`src/main/settings.ts`）

`SettingsService` 订阅配置变更并向渲染进程广播 `settings:changed`；`settings:update` 先整体校验再应用副作用：

- **快捷键**：`HoldHotkeyController.rebind(accelerator)` —— 解析并校验（必须含修饰键、不能是 Esc 等）；与当前相同则空操作；先注销旧快捷键再注册新的，新快捷键被占用时自动恢复旧快捷键，错误信息为 `快捷键 Ctrl + Alt + J 已被其他应用占用，无法注册，已保留原快捷键 Ctrl + Alt + K`（两者都失败也会说明）；成功后更新显示标签与状态并释放正在长按的面板。
- **长按阈值** 40–1000 ms（步进 10）、**圆角** 12–40 px、**透明度** 0.25–1（保留两位小数）、**模糊强度** 0–60 px：范围夹取后写入配置；圆角 / 透明度 / 模糊通过 `refreshAppearance()` 立即重算窗口圆角区域并更新 CSS 变量。
- **窗口宽高**：`WindowManager.applyPanelSize(width, height, mutate)` 在保持面板可见区域中心不变的前提下夹取尺寸与位置，与其它字段合并为**一次**配置写入；窗口可见时立即 `setBounds` 并刷新圆角区域。
- **显示位置**：`cursor` / `last`。
- **行为**：`hideOnEscape`、`hideOnClickOutside`、`launchAtLogin`。开机启动通过 `app.setLoginItemSettings({ openAtLogin, path: process.execPath, args: 打包? [] : [app.getAppPath()] })` 写入，并立即回读校验；读回不一致时回滚（含快捷键）。应用启动时也会对齐一次配置与系统登录项状态。开发模式下界面会明确提示「开机启动指向 Electron 可执行文件」。
- **存储**：`storage.mode`（对之后的拖入生效）。

### 2.4 渲染层

- **工具条**：面包屑（根 → … → 当前，支持点击跳转与拖拽 / 外部拖入悬停）、搜索框（占位「搜索名称或扩展名…」、清除按钮、Esc 先清搜索）、排序下拉（6 种，`localStorage` 记住：`mistdock.library.sort`）、「新建文件夹」。
- **文件夹卡片**：统一的玻璃卡片样式（网格 / 列表），显示子文件夹数与收藏数；搜索结果中显示「位置：收藏库 / A / B」；悬停提示；可拖拽、可作为拖放目标、可内联重命名。
- **视图模型**（`src/renderer/src/lib/libraryView.ts`，纯函数）：`buildEntries`（浏览：子文件夹按拼音/数字排序在前、收藏项按所选排序在后；搜索：跨全库，文件夹与收藏项按模糊分排序，附位置标签；当前文件夹失效或链断裂时回落到根目录并标记 `folderMissing`）、`folderBreadcrumb`、`folderPathLabel`、`buildFolderTree`、`collectSubtreeIds`、`folderStats`、`parseSortMode`、`sortItems`（`zh-Hans-CN` 数字排序 collator）。
- **搜索**：多关键词（空格分隔，全部命中）；名称子序列模糊匹配 + 扩展名匹配（扩展名完全相等加分最高）。
- **多选**：单击选中并设锚点；`Ctrl+单击` 切换；`Shift+单击` 选择范围；多选后拖动整组；右键未选中项时切换为单项选择。
- **右键菜单**（门户渲染，自动夹取到面板内，点击外部 / 滚动 / 失焦 / Esc 关闭）：
  - 单项图片：预览图片（双击）、打开、在资源管理器中显示、复制路径、（分隔）、重命名（F2）、移动到…、复制到…、（分隔）、删除（不删除原文件）、彻底删除原文件…（原文件移入回收站）。
  - 单项非图片：无预览项；「打开」带双击提示。
  - 多项：「已选 N 项」+ 移动 N 项到…、复制 N 项到…、删除 N 项、彻底删除 N 项的原文件…（仅当包含引用项）。
  - 文件夹：打开、重命名、删除文件夹…。
  - 移动到… / 复制到…：二级目标选择（返回、收藏库（根目录）、按名称缩进的文件夹树；移动模式下当前所在目标禁用并提示「已在此处」）。
- **内联重命名**（`RenameInput`）：自动聚焦全选，Enter 提交、Esc 取消、失焦提交；引用项提交后 Toast 注明「仅修改显示名，原文件未改动」；冲突自动编号并提示。
- **确认对话框**：删除文件夹（始终确认，展示子树文件夹数与收藏数及原文件 / 库内副本的处理说明）、含复制 / 下载项的删除（说明库内副本一并删除）、彻底删除原文件（说明移入回收站）。危险操作默认聚焦「取消」，Esc / 点击遮罩取消。
- **灯箱预览**：`mistdock://item/<id>?v=<updatedAt>` 全分辨率解码；`←` / `→` 在当前视图的图片间循环翻页；计数与大小；加载中 / 失败 / 原文件缺失的兜底与「用默认应用打开」；点击遮罩或 Esc 关闭（不会收起面板）。
- **内部拖拽**：在卡片上按住移动 ≥ 6 px 开始拖动，浮动拖影显示名称与模式（移动 / 复制 / 拖到文件夹移动 · 拖出面板拖出文件）；目标为文件夹卡片（`data-folder-id`）或面包屑（`data-drop-folder-id`，根为 `''`）；文件夹拖到自身、自身子孙或原父级不视为有效目标；`Ctrl` 按住拖动收藏项为复制；**把收藏项拖出面板矩形**时交接给主进程 `dragOut` 发起真实 OS 文件拖拽（保持 blocker 直到拖拽结束，卡片保持拖拽高亮）；`Esc` 取消正在进行的内部拖拽而不隐藏面板。
- **外部拖入**：`dropTargetKeyOf` 同时识别文件夹卡片与面包屑——拖到文件夹卡片 / 面包屑直接入库到该文件夹，否则入库到当前文件夹；悬停时对应的卡片 / 面包屑高亮（「收藏到此文件夹」/「松开以收藏到这里」）。
- **设置面板**（从收藏库页覆盖进入，底部版本信息）：
  - 快捷键与呼出：当前快捷键胶囊、生效状态（绿 / 警示）、「重新录制」（录制时按钮脉冲并提示；只按修饰键 / 无修饰键 / 不允许的键给出内联错误；Esc 取消录制）、长按阈值滑块。
  - 窗口与外观：宽 / 高（±40 步进与直接输入，松焦或 Enter 提交）、显示位置分段按钮、圆角 / 透明度 / 模糊强度滑块（拖动或键盘方向键松手时提交）。
  - 行为：三个开关（Esc 隐藏、点击外部隐藏、开机启动）+ 开发模式说明。
  - 存储与收藏库：引用 / 复制模式单选卡片、收藏库路径、「迁移收藏库…」按钮（迁移中禁用并显示「正在迁移…」）。
- **Esc 优先级**（渲染进程拦截链，从高到低）：内部拖拽取消 → 确认框 → 灯箱 → 右键菜单 → 设置面板 → 重命名 → 清空搜索词 → 交给主进程按 `hideOnEscape` 隐藏面板。录制快捷键时 Esc 只用于取消录制。
- **F2**：单选状态（且未在输入 / 重命名 / 设置中）进入重命名。
- **Toast**：成功 / 信息 / 警告三种色调，持续 3.4 s（警告 5.2 s，迁移成功 5.2 s）。

## 3. 采用的默认约定（A–H）

| 项 | 采用方案 |
| --- | --- |
| A 数据结构 | 嵌套 `folders` 表 + `items.folder_id`，schema v2 原地升级；升级前自动备份 `library.db.bak-v1` |
| B 删除语义 | 默认只删索引（引用项原文件保留；复制 / 下载项连同库内副本与缩略图删除）；「彻底删除原文件」仅针对引用项且移入系统回收站 |
| C 冲突策略 | 文件夹、收藏项重命名 / 移动 / 复制同名时大小写不敏感地自动追加 ` (2)`、` (3)`…（`工作 (2)` 会续到 `工作 (3)`） |
| D 搜索与排序 | 客户端全库搜索，不分大小写、空格多词、子序列模糊 + 扩展名；6 种排序，文件夹始终在前且按名称排序；排序偏好本地记住 |
| E 拖拽交互 | 卡片拖到文件夹卡片 / 面包屑 = 移动，按住 `Ctrl` = 复制；拖出面板交给系统拖拽；外部文件可直接拖到文件夹卡片 / 面包屑入库；文件夹拖拽仅支持内部移动 |
| F 重命名 | 引用项只改显示名；复制 / 下载项同步重命名库内文件；扩展名变化重新判定类型 |
| G 设置生效 | 所有设置即改即存即生效；快捷键冲突回滚并说明；开机启动写注册表并回读验证；窗口尺寸即时调整且不跑出工作区 |
| H 迁移 | 只允许空的目标文件夹（或新建）；复制整库（数据库 + `files/` + `thumbs/`）并校验数量后切换，旧目录原样保留供用户自行删除 |

## 4. 实机验收清单

### 4.1 v1 收藏库升级（schema v2）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 用 v1 库（8 条引用项）启动 | 自动升级、生成备份、数据完好 | 通过 | 日志 `opened at …\qa\library (journal=wal, items=8, folders=0)`、`upgraded from an older schema; backup kept at …\library.db.bak-v1`；`library.db.bak-v1` 校验：`user_version=1`、8 条 items、无 `folders` 表；主库 `user_version=2`、8 条 items、`folder_id` 全为 NULL |

### 4.2 文件夹、面包屑、搜索与排序（场景 A）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 点击「新建文件夹」 | 立即出现卡片并进入内联重命名（默认名「新建文件夹」全选） | 通过 | 输入「设计灵感」「参考素材」后各自成为根目录文件夹；[phase3-root-folders.jpg](screenshots/phase3-root-folders.jpg) |
| 双击文件夹进入 | 面包屑变为 `收藏库 › 设计灵感`，列表显示其子内容 | 通过 | 在「设计灵感」内再建「海报」「品牌」；面包屑 `['收藏库','设计灵感*']`；根目录卡片显示 `2 个文件夹 · 0 项` / `0 项` |
| 面包屑返回根目录 | 回到根目录、清除选择 | 通过 | 点击「收藏库」后根目录 2 个文件夹 + 8 项 |
| 搜索「海报」（在「设计灵感」内输入） | 跨全库显示匹配的文件夹与收藏项，并标注位置 | 通过 | 文件夹「海报」副标题 `位置：收藏库 / 设计灵感`；`海报 02.png`、`海报 01.png` 副标题 `位置：收藏库`；[phase3-search.jpg](screenshots/phase3-search.jpg) |
| 搜索框内按 Esc | 只清除搜索词，停留在原文件夹，面板不收起 | 通过 | 清空后回到「设计灵感」的 `海报 / 品牌` 列表 |
| 排序：名称 A→Z | 文件夹与收藏项按 `zh-Hans-CN` 规则（中文在前、数字按数值）排序 | 通过 | 结果 `海报 01.png, 海报 02.png, 品牌 Logo.png, 需求文档.txt, 主视觉 封面.png, banner 2.png, banner 10.png, notes.md`（`banner 2` 在 `banner 10` 前）；`localStorage['mistdock.library.sort']='name-asc'` |
| 排序：大小 大→小 / 最早 / 最新 | 对应顺序正确 | 通过 | 大小：`主视觉 封面.png(187 KB)` 居首 … `notes.md(54 B)` 居末；最早首项 `品牌 Logo.png`；最新首项 `notes.md` |
| 模糊搜索 `bnr` | 命中 `banner 2.png`、`banner 10.png` | 通过 | 结果列表两项 |
| 文件夹右键菜单 | 打开 / 重命名 / 删除文件夹…；重命名为已有名称自动加后缀并提示 | 通过 | 「参考素材」重命名为「设计灵感」→ `设计灵感 (2)`，Toast `已有同名文件夹，已重命名为「设计灵感 (2)」`；再改回「参考素材」成功 |

### 4.3 多选、右键菜单、复制 / 移动、重命名、预览、复制路径、删除（场景 B）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 单击 / Ctrl+单击 / Shift+单击 | 1 项 → 加选 → 范围选择 | 通过 | 选中 `主视觉 封面.png`、`海报 01.png`（Ctrl）、`品牌 Logo.png`（Shift）→ 3 项选中 |
| 多选后右键 | 菜单标题「已选 3 项」，只含批量项 | 通过 | `移动 3 项到… / 复制 3 项到… / 删除 3 项 (不删除原文件) / 彻底删除 3 项的原文件… (原文件移入回收站)`；[phase3-context-menu.jpg](screenshots/phase3-context-menu.jpg) |
| 复制 3 项到… | 二级菜单列出根目录与缩进文件夹树；复制后 Toast 提示目标 | 通过 | 菜单项 `返回 / 收藏库（根目录） / 参考素材 / 设计灵感 / 海报(depth2) / 品牌(depth2)`；[phase3-menu-copy-target.jpg](screenshots/phase3-menu-copy-target.jpg)；Toast `已复制 3 项到「设计灵感」`；原位置 8 项不变，目标内出现 3 条副本（新 UUID、`source_key` 含 `#copy:`） |
| 同一文件夹内再次复制 | 同名副本自动编号 ` (2)`，原副本保留 | 通过 | 「设计灵感」内出现 `品牌 Logo (2).png` 与 `品牌 Logo.png` |
| 移动到… | 菜单中当前所在文件夹禁用并提示「已在此处」；移动后 Toast 与列表正确 | 通过 | `需求文档.txt` 移入「参考素材」：Toast `已移动 1 项到「参考素材」`；再打开移动到…时 `{参考素材: hint='已在此处', disabled=true, indent='24px'}` |
| Esc 关闭右键菜单 | 只关菜单，不收起面板 | 通过 | 菜单消失、面板仍在「参考素材」 |
| F2 重命名（引用项） | 输入框预填当前名；提交后只改显示名，原文件不变 | 通过 | 改为 `需求文档-终稿.txt`；Toast `已重命名为「需求文档-终稿.txt」（仅修改显示名，原文件未改动）`；磁盘上 `需求文档.txt` 仍存在、无 `需求文档-终稿.txt` |
| 重命名为已存在名称 | 自动编号并提示 | 通过 | 把副本 `需求文档-终稿 (2).txt` 重命名为 `需求文档-终稿.txt` → 保持 `需求文档-终稿 (2).txt`（正是冲突解析会选择的名称），Toast `已有同名项目，已重命名为「需求文档-终稿 (2).txt」（仅修改显示名，原文件未改动）`；单测另行覆盖 `(3)` 续号 |
| 双击图片打开灯箱 | `mistdock://item/<id>?v=…` 全分辨率加载；显示大小与页码 | 通过 | `src=mistdock://item/b0000000-…-0003?v=…`，解码尺寸 `760×1060`（原图），`160 KB · 4 / 6`；[phase3-lightbox.jpg](screenshots/phase3-lightbox.jpg) |
| 灯箱 ←/→ 翻页、Esc / 关闭按钮 | 循环翻页；Esc 只关灯箱面板不收起；关闭按钮可用 | 通过 | → `主视觉 封面.png 187 KB · 5 / 6`；←← `海报 02.png 149 KB · 3 / 6`；Esc 后灯箱消失、仍在根目录；再次打开 `banner 2.png 110 KB · 2 / 6` 用关闭按钮关闭 |
| 复制路径 | 系统剪贴板得到绝对路径 | 通过 | PowerShell `Get-Clipboard` 返回 `<仓库目录>\.scratch\qa\samples\banner 2.png`；Toast `已复制文件路径` |
| 删除引用项（默认） | 无需确认（引用项不含库内副本）；仅移除索引；原文件保留 | 通过 | `banner 10.png` 移除，Toast `已移除 1 项收藏`，无确认框；磁盘原文件仍存在 |
| 彻底删除原文件（引用项） | 弹出确认框；取消 / Esc 不生效；确认后原文件进回收站且卡片移除 | 通过 | 标题 `彻底删除 1 项的原文件？`、按钮 `取消 / 移入回收站并删除`；[phase3-confirm-permanent.jpg](screenshots/phase3-confirm-permanent.jpg)；取消与 Esc 均保留记录与文件；确认后 Toast `已彻底删除 1 项（原文件已移入回收站）`，样本文件 `待彻底删除.png` 从样本目录消失（进入系统回收站） |
| 复制模式收藏项的重命名与删除（场景 D3） | 重命名同步改库内文件；删除弹确认框说明库内副本一并删除；外部原件不动 | 通过 | 复制模式下导入 `复制模式样本.png`（`storage=copy`，库内 `files/<id>/复制模式样本.png`）→ F2 改名 `复制模式-重命名.png`，Toast `已重命名为「复制模式-重命名.png」`（无“仅显示名”后缀），目录内文件随之改名；右键「删除」提示「库内副本一并删除」；确认框 `删除 1 项收藏？` 正文「其中 1 项以复制/下载方式保存在收藏库中，其库内副本会被一并删除，无法恢复。」[phase3-confirm-copy-delete.jpg](screenshots/phase3-confirm-copy-delete.jpg)；取消保留；确认后 `files/<id>/` 与缩略图删除、外部样本仍存在 |

### 4.4 内部拖拽与外部拖入 / 拖出（场景 C）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 收藏项拖到文件夹卡片 | 拖影显示名称与「移动」，目标卡片高亮并提示「移动到此文件夹」；松手移动到该文件夹 | 通过 | `ghost='品牌 Logo.png移动'`、`folders=['参考素材:移动到此文件夹']`；[phase3-drag-move.jpg](screenshots/phase3-drag-move.jpg)；Toast `已移动 1 项到「参考素材」`；日志 `blocker internalDrag active → cleared → items moved count=1` |
| 在文件夹内把收藏项拖到根面包屑 | 面包屑高亮（title「松开以移动到这里」）；松手移回根目录 | 通过 | `crumbs=['收藏库:松开以移动到这里']`；[phase3-drag-crumb.jpg](screenshots/phase3-drag-crumb.jpg)；Toast `已移动 1 项到「收藏库」` |
| 按住 Ctrl 拖动收藏项到文件夹卡片 | 拖影显示「复制」，卡片提示「复制到此处」；松手复制，源保留 | 通过（修复后，见 §5） | `ghost='banner 2.png复制'`、`folders=['设计灵感:复制到此处']`；[phase3-drag-copy.jpg](screenshots/phase3-drag-copy.jpg)；Toast `已复制 1 项到「设计灵感」`，根目录仍 6 项 |
| 把文件夹拖到另一个文件夹 | 移动成功；Toast 显示目标路径 | 通过 | `ghost='参考素材'`、目标高亮；Toast `已将文件夹移动到「收藏库 / 设计灵感」`；「设计灵感」内出现 `参考素材 / 海报 / 品牌` 三个子文件夹及副本 `banner 2.png` |
| 把子文件夹拖回根面包屑 | 回到根目录 | 通过 | `crumbs=['收藏库:松开以移动到这里']`；[phase3-drag-folder-to-root.jpg](screenshots/phase3-drag-folder-to-root.jpg)；Toast `已将文件夹移动到「收藏库」`；根目录恢复 `参考素材、设计灵感` |
| 把文件夹拖到自身 / 拖到当前父级（根面包屑） | 不高亮、不产生移动、无 Toast | 通过 | 自拖：`ghostOver=false, folders=[], crumbs=[]`；拖到根面包屑：`ghostOver=false, crumbs=[]`；文件夹数与 Toast 均无变化 |
| 拖动中按 Esc | 取消拖拽，面板不收起，之后松手也不触发移动 | 通过 | 拖拽中 `ghost='海报 01.png移动'`、目标高亮；Esc 后 ghost 与高亮消失、仍在根目录、6 项未变；再松手无 Toast |
| 外部文件拖到「设计灵感」文件夹卡片（真实 OLE 拖拽，DropLab 发起） | 悬停时卡片高亮「收藏到此文件夹」+ 悬浮层；松手直接入库到该文件夹 | 通过 | 日志 `dragenter types=["Files"]` → `drop received types=["Files"] files=1 target=8e0f1b7e…` → `library… entries=1 kinds=path folder=8e0f1b7e… added=1`；Toast `已收藏 1 项到「设计灵感」`；根目录不出现该项；卡片计数 `2 个文件夹 · 7 项`；[phase3-external-drop-folder.jpg](screenshots/phase3-external-drop-folder.jpg) |
| 在「参考素材」内把外部文件拖到根面包屑 | 根面包屑高亮「松开以收藏到这里」；松手入库到根目录而非当前文件夹 | 通过 | `crumbs=['收藏库:松开以收藏到这里']`；[phase3-external-drop-crumb.jpg](screenshots/phase3-external-drop-crumb.jpg)；日志 `target=root … folder=root added=1`；Toast `已收藏 1 项到「收藏库」`；根目录出现 `banner 10.png` |
| 从面板把卡片拖出到其他窗口（DropLab 接收区） | 离开面板即交接为真实 OS 拖拽；面板保持可见；接收方收到真实文件（路径、大小） | 通过 | `OS drag in progress: {dragging:['海报 02.png'], ghost:false}`；[phase3-dragout-to-os.jpg](screenshots/phase3-dragout-to-os.jpg)；DropLab 记录 `#1 海报 02.png — 152964 B (image/png) path=D:\…\samples\海报 02.png`（原截图含本机路径，未随公开仓库提供）；拖拽结束后卡片高亮清除、面板仍在、卡片保留在收藏库 |

### 4.5 设置面板（场景 D）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 打开设置 | 顶部快捷键胶囊、生效状态、页脚版本 | 通过 | `已生效：长按 Ctrl + Shift + Space`、`MistDock 0.1.0 · 阶段 3 · 开发模式`；[phase3-settings-hotkey.jpg](screenshots/phase3-settings-hotkey.jpg) |
| 点击「重新录制」 | 按钮变为「请按下新快捷键…」并带录制脉冲；显示提示 | 通过 | `btn='请按下新快捷键…'`、class 含 `is-recording`、按钮带 `data-esc-own` |
| 录制时只按 `K` | 内联错误「请同时按下至少一个修饰键（Ctrl / Alt / Shift / Win）和一个普通按键」，继续等待录入 | 通过 | 状态区出现该警示；配置未变 |
| 录制时按 `Ctrl+Shift+Esc` | 内联错误「这个按键不能作为全局快捷键，请换一个」 | 通过 | 状态区出现该警示 |
| 录制时单按 Esc | 取消录制，设置面板保持打开 | 通过 | 按钮恢复「重新录制」，`settingsOpen=true` |
| 录制 `Ctrl+Alt+K` | 重新注册成功、配置保存、UI 与 Toast 更新 | 通过 | `config.hotkey='Control+Alt+K'`；状态 `已生效：长按 Ctrl + Alt + K`；快照 `{hotkey:'Control+Alt+K', label:'Ctrl + Alt + K', registered:true, error:null}`；Toast `快捷键已更新为 Ctrl + Alt + K` |
| 冲突：另一 Electron 进程（`globalShortcut.register('Control+Alt+J')`）占用后录制 `Ctrl+Alt+J` | 拒绝并保留原快捷键，配置与注册状态不变 | 通过 | 占用方日志 `HOG register Control+Alt+J ok=true isRegistered=true`；MistDock Toast `快捷键 Ctrl + Alt + J 已被其他应用占用，无法注册，已保留原快捷键 Ctrl + Alt + K`（警告色调）；配置仍为 `Control+Alt+K`，状态仍为 `已生效：长按 Ctrl + Alt + K` |
| 重新录制回 `Ctrl+Shift+Space` | 恢复默认快捷键 | 通过 | `config.hotkey='Control+Shift+Space'`，状态 `已生效：长按 Ctrl + Shift + Space` |
| 设置打开时按 Esc | 关闭设置回到收藏库，不收起面板 | 通过 | `settingsOpen: true → false`，仍在根目录 |
| 长按阈值滑块（键盘 →/←） | 松键即提交并显示新值 | 通过 | `180 → 190 ms → 180 ms`，配置与 `settings.get()` 同步 |
| 窗口宽度 +/− 40 | 窗口立即变宽 / 变窄，保持中心位置；配置与输入框更新 | 通过 | 1040→1080（窗口原点 334→314，重新居中），再回 1040（原点 334）；`config.window.width` 同步 |
| 窗口高度直接输入 `640` 回车 | 失焦提交，窗口立即变高；再 +40 恢复 | 通过 | 680→640（原点 170→190），再 →680（原点 170）；输入框与配置同步 |
| 圆角滑块 28→32→28 | CSS 变量 `--panel-radius` 与窗口圆角区域即时变化 | 通过 | `--panel-radius: 32px`，配置 `radius:32`；恢复后 `28px` |
| 透明度、模糊强度滑块 | CSS 变量与配置即时变化 | 通过 | 透明度：默认 72% 按两次 → 吸附到 `80%`（`--glass-opacity:0.8`），随后接口恢复 `0.72`；模糊 30→35→30（`--glass-blur:35px`）；[phase3-settings-appearance.jpg](screenshots/phase3-settings-appearance.jpg) |
| 显示位置切换 | `cursor` ↔ `last` 写入配置并切换选中态 | 通过 | `positionMode: 'last' → 'cursor'` |
| Esc 隐藏开关（界面 + 真实 Esc） | 关：Esc 不隐藏；开：Esc 隐藏面板（日志 `hidden reason=esc`） | 通过 | 关闭时按 Esc：OS 可见窗口仍含 MistDock、无隐藏日志；开启后按 Esc：`close requested (esc)` → `hidden reason=esc via=renderer`，窗口从可见列表消失 |
| 点击面板外部隐藏开关（界面 + 真实鼠标） | 关：聚焦面板后点击其他窗口只出现 blur、不隐藏；开：点击外部隐藏（`hidden reason=blur`） | 通过 | 关闭时：真实点击其他窗口 → 日志 `blur event`、面板保持可见；开启并让面板获得真实焦点后点击其他窗口 → `close requested (blur)` → `hidden reason=blur via=renderer` |
| 开机启动开关 | 开启后注册表出现 Run 项且回读为开；关闭后移除并回读为关 | 通过 | 开启：`HKCU\…\Run` 出现 `com.mistdock.app  REG_SZ  "D:\…\electron.exe" "<仓库目录>"`，快照 `loginItem.enabled=true`，Toast `已开启开机启动`；关闭：Run 项消失、`loginItem.enabled=false`、Toast `已关闭开机启动`；其它 Run 项未受影响；界面说明「开发模式下“开机启动”指向 Electron 可执行文件…」 |
| 存储模式切换 | 立即写入配置并对之后拖入生效 | 通过 | 参考 → 复制：Toast `已切换为复制模式（对之后的拖入生效）`；之后导入的 `复制模式样本.png` 为 `storage=copy`；再切回引用 |
| 关闭设置按钮 | 返回收藏库 | 通过 | `settingsOpen=false`（行为 + 存储与收藏库；原截图含本机路径，未随公开仓库提供） |

### 4.6 收藏库迁移（场景 E，经原生目录选择器）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 在设置中点击「迁移收藏库…」 | 弹出系统文件夹选择器（标题「选择新的收藏库位置」，按钮「迁移到这里」） | 通过 | 原生 `#32770` 对话框由 MistDock 进程创建；通过 Win32 定位「文件夹:」输入框与按钮并真实点击 / 输入空目录 `D:\…\.scratch\qa\migrated-library` |
| 确认后迁移 | 复制数据库、库内文件、缩略图；校验数量后切换；Toast 提示 | 通过 | 日志 `migration start …\qa\library -> …\qa\migrated-library` → `opened at …\migrated-library (journal=wal, items=18, folders=4)` → `migration done -> … files=17 items=18 folders=4`；`config.storage.libraryPath` 切换；设置快照 `library:{path:…\migrated-library, available:true}`、`migrating:false`（原截图含本机路径，未随公开仓库提供） |
| 迁移后索引可用 | 文件夹与收藏项数量和迁移前一致 | 通过 | `library.list()`：4 个文件夹、18 项、`error=null`；根目录 2 个文件夹 + 9 项，与迁移前一致 |
| 迁移后缩略图与预览可用 | `mistdock://thumb` 与 `mistdock://item` 从新目录读取 | 通过 | 可见卡片的缩略图 `<img>` 全部 `complete && naturalWidth>0`；灯箱打开 `主视觉 封面.png` 解码原图 `1200×760` |
| 迁移后新导入落在新目录 | 复制模式导入写入新目录 `files/`，旧目录不被改动 | 通过 | `迁移后导入.png` → `migrated-library\files\<新id>\迁移后导入.png` 存在；旧 `library\files\<新id>` 不存在 |
| 旧目录保留 | 旧库文件与 v1 备份原样保留 | 通过 | `library\library.db`、`library\library.db.bak-v1`、`files\`、`thumbs\` 仍在 |
| 拒绝非法目标 / 取消（单测覆盖） | 相同、内部目录、非空、文件、文件下的子路径、取消各有明确返回 | 通过（单测） | `tests/libraryService.test.ts` 迁移用例（含选择器取消与选择器成功两条路径） |

> 注：迁移完成时新库为 4 个文件夹、18 项；其后一次 QA 真实鼠标点击定位偏差（测试脚本未设 DPI 感知）在根目录误建了一个「新建文件夹」，不影响迁移结论，该隔离库在验收结束后整体清理。

### 4.7 真实全局快捷键与长按呼出（场景 F，最终构建）

| 用例 | 预期 | 结果 | 证据 |
| --- | --- | --- | --- |
| 面板隐藏时真实按住 `Ctrl+Shift+Space` 5 s | 超过 180 ms 阈值后显示（`pinned=false`），松开后隐藏 | 通过 | 日志 `trigger received; waiting for hold threshold` → `hold threshold 180ms reached; showing window` → `shown reason=hotkey pinned=false …`；按住期间 OS 可见窗口列表含 `Chrome_WidgetWin_1|MistDock`，面板内容（根目录 9 项）可读取；松开后 `chord released; requesting hide` → `close requested (hotkey)` → `hidden reason=hotkey via=renderer`，窗口从可见列表消失 |

## 5. 验收中发现并修复的问题

1. **`Ctrl` + 拖动复制无法发起**（实机场景 C3）：`Ctrl+按下` 被多选逻辑当作「切换选中」直接返回，没有准备拖拽。修复：`Ctrl+按下` 仍立即切换 / 预备选择并设置待拖拽状态；若随后移动超过 6 px 则拖拽整个结果选择集并以复制模式开始，若只是点击松手且原本已选中则移除该项（`toggleOffOnClick`）。起始帧即读取 `ctrlKey/metaKey` 设置 `effect`。
2. **外部文件拖到文件夹卡片不能定向入库**（实机场景 C2）：`useExternalDrop` 只识别面包屑上的 `data-drop-folder-id`，而文件夹卡片使用 `data-folder-id`，导致悬停不高亮、文件落进当前文件夹。修复：`dropTargetKeyOf` 与内部拖拽的 `dropKeyAt` 采用相同顺序（先文件夹卡片，再面包屑）。
3. **缩略图 worker 在关闭后写入已释放的语句**（单测新增用例触发的未处理拒绝）：后台生成在库关闭（退出 / 迁移）后仍可能调用 `markFailed/markReady`。修复：`generate / run / markReady / markFailed` 在 `closed` 时直接返回。迁移流程本身就会关闭旧库，此修复避免了迁移瞬间的竞态报错。

其它观察（非缺陷，记录备查）：

- 透明度滑块范围 0.25–1.0、步进 0.05，默认值 0.72 不在 5% 网格上：首次方向键会吸附到 0.75 / 0.80，随后按 5% 步进；界面显示的百分比始终与保存值一致。
- 文件夹卡片宽度有限时，搜索结果中的长位置标签（如 `位置：收藏库 / 设计灵感 / 海报`）以省略号截断，悬停 `title` 显示完整位置。

## 6. 自动化测试

`npm run typecheck` 通过；`npx vitest run`：**13 个文件、217 项全部通过**（阶段 2 收尾时为 177 项）。

| 文件 | 项数 | 阶段 3 新增/变更 |
| --- | --- | --- |
| `tests/shortcut.test.ts` | 19 | — |
| `tests/windowPosition.test.ts` | 31 | — |
| `tests/config.test.ts` | 15 | — |
| `tests/hotkey.test.ts` | 31 | +6：`rebind` 成功、同值空操作、冲突恢复旧快捷键且旧键仍可触发、新旧都失败、非法快捷键不触碰、释放正在长按的面板 |
| `tests/library.test.ts` | 18 | +3：文件夹 / 收藏项名称清洗、冲突编号续号、模糊搜索 |
| `tests/drop.test.ts` | 16 | — |
| `tests/libraryStore.test.ts` | 22 | 重写扩充：允许重复来源、重命名 / 改相对路径 / 批量移动 / 批量删除、文件夹 CRUD、同父级唯一约束（大小写不敏感）、外键级联、递归删除子树、v2 新库结构、v1→v2 升级 + 备份文件校验（备份存在时复用、重开不再迁移）、迁移失败回滚 |
| `tests/libraryService.test.ts` | 19 | +9：文件夹（创建 / 重命名 / 移动 / 循环与冲突 / 删除子树与文件清理 / 拖入指定文件夹）、收藏项（重命名引用与副本、默认与彻底删除及回收站失败、混合删除、移动、复制副本与文件、缺失文件、打开 / 显示 / 复制路径、`mistdock://item` 403/200/415/404）、迁移（成功复制数据库 / 文件 / 缩略图共 5 项并切换、二次迁移、旧库保留、新导入落新库、非法目标与取消、选择器路径） |
| `tests/thumbnails.test.ts` | 11 | 适配 `folderId` |
| `tests/settings.test.ts`（新） | 11 | `SettingsService`：快照、阈值夹取、外观夹取与广播 / 刷新、快捷键规范化、冲突与非法输入不改任何状态、行为开关与开机启动（含回读不一致时回滚快捷键）、窗口尺寸 / 位置 / 存储模式、畸形补丁列表、配置外部变更广播、不可信发送者、`dispose` |
| `tests/virtual.test.ts` | 9 | — |
| `tests/zorder.test.ts` | 2 | — |
| `tests/folderView.test.ts`（新） | 13 | 渲染层纯函数：排序模式解析、本地化 / 数字名称排序、各排序键与并列处理、面包屑（含缺失 / 断链 / 环）、文件夹树与缩进、子树收集与统计、`buildEntries` 浏览 / 缺失回落 / 搜索（位置标签、扩展名、多词、模糊、空结果） |

## 7. 已知限制与未覆盖项

- **真实 Figma / AI 工具**仍未实测：外部拖出的接收方是 QA 辅助 Electron 窗口（与 Figma / 浏览器同属 OLE `CF_HDROP` 目标）；外部拖入的发起方是该窗口的 `webContents.startDrag`（资源管理器式真实文件来源）。
- **彻底删除**调用了真实的 `shell.trashItem` 并确认文件从原目录消失，但未在验收中从回收站还原。
- **迁移失败回滚**（磁盘写满、权限不足等）只由单元测试覆盖；真机只验证了成功路径与各种拒绝条件。原生目录选择器由自动化驱动，未测人工取消（单测覆盖取消分支）。
- **透明度滑块吸附**与 **搜索结果位置标签截断**见 §5。
- **多选与拖拽**：拖出到系统时拖出所选的全部收藏项（每项一个文件）；外部拖入仍不接受文件夹（与阶段 2 相同）。
- **文件夹拖拽**只能拖到文件夹卡片或面包屑（含根面包屑），不能拖到空白区域；收藏项拖到当前所在文件夹 / 当前面包屑不构成移动，但按住 `Ctrl` 可以复制到当前文件夹。
- **搜索**在渲染进程对全量列表做匹配；当前规模（数十至数百项）瞬时完成，数万项未实测。
- **回收站 / 撤销**：不提供应用内撤销历史；删除确认框是唯一的误操作防护。
- **多显示器**与阶段 1/2 相同：本机单屏 150% 缩放，多屏逻辑仅由纯函数单元测试覆盖。

## 8. 复现验收的命令

```powershell
# 1. 静态检查、单测与构建
npm run typecheck
npm test
npm run build

# 2. 以隔离 profile 启动（不触碰真实配置 / 收藏库）
$env:MISTDOCK_USER_DATA = "$PWD\.scratch\qa\profile"
$env:MISTDOCK_DEBUG = '1'
.\node_modules\.bin\electron .

# 3. 另开 PowerShell：真实按住快捷键呼出（按住期间可拖入 / 拖出）
powershell -ExecutionPolicy Bypass -File scripts\simulate-hold.ps1 -HoldMs 3000

# 4. 查看数据与日志
#    %MISTDOCK_USER_DATA%\config.json、%MISTDOCK_USER_DATA%\logs\main.log、library.db（node:sqlite）
```

未设置 `MISTDOCK_USER_DATA` 时使用真实目录：配置与日志在 `%APPDATA%\MistDock\`，收藏库默认在 `~/MistDock/library`（可在设置面板中迁移）。

## 9. 截图索引（19 张，`docs/screenshots/phase3-*.png`）

| 截图 | 内容 |
| --- | --- |
| [phase3-root-folders.jpg](screenshots/phase3-root-folders.jpg) | 根目录：文件夹卡片（子文件夹 / 收藏计数）与收藏项网格、工具栏（面包屑、搜索、排序、新建文件夹） |
| [phase3-search.jpg](screenshots/phase3-search.jpg) | 在「设计灵感」内搜索「海报」：跨文件夹命中的文件夹与收藏项，副标题显示位置 |
| [phase3-context-menu.jpg](screenshots/phase3-context-menu.jpg) | 多选 3 项后的右键菜单（移动 / 复制 / 删除 / 彻底删除） |
| [phase3-menu-copy-target.jpg](screenshots/phase3-menu-copy-target.jpg) | 「复制 3 项到…」的二级文件夹树选择菜单 |
| [phase3-lightbox.jpg](screenshots/phase3-lightbox.jpg) | 图片灯箱预览（`160 KB · 4 / 6`、左右翻页与「默认应用打开」） |
| [phase3-confirm-permanent.jpg](screenshots/phase3-confirm-permanent.jpg) | 「彻底删除原文件」确认对话框（说明移入回收站，默认焦点在取消） |
| [phase3-confirm-copy-delete.jpg](screenshots/phase3-confirm-copy-delete.jpg) | 删除复制模式收藏项的确认对话框（说明库内副本一并删除） |
| [phase3-drag-move.jpg](screenshots/phase3-drag-move.jpg) | 内部拖拽移动：拖影「品牌 Logo.png 移动」、目标文件夹高亮「移动到此文件夹」 |
| [phase3-drag-copy.jpg](screenshots/phase3-drag-copy.jpg) | `Ctrl` + 拖动复制：拖影显示「复制」，目标提示「复制到此处」 |
| [phase3-drag-crumb.jpg](screenshots/phase3-drag-crumb.jpg) | 把收藏项拖到根面包屑（title「松开以移动到这里」） |
| [phase3-drag-folder-to-root.jpg](screenshots/phase3-drag-folder-to-root.jpg) | 把文件夹从「设计灵感」内拖回根面包屑 |
| [phase3-external-drop-folder.jpg](screenshots/phase3-external-drop-folder.jpg) | 外部文件（真实 OLE 拖拽）悬停在文件夹卡片上：「收藏到此文件夹」+「松开以收藏」悬浮层 |
| [phase3-external-drop-crumb.jpg](screenshots/phase3-external-drop-crumb.jpg) | 外部文件悬停在根面包屑上：「松开以收藏到这里」 |
| [phase3-dragout-to-os.jpg](screenshots/phase3-dragout-to-os.jpg) | 卡片拖出面板交接为系统拖拽：卡片保持拖拽高亮，面板保持可见 |
| [phase3-settings-hotkey.jpg](screenshots/phase3-settings-hotkey.jpg) | 设置面板顶部：快捷键状态 / 重新录制、长按阈值、窗口尺寸与显示位置 |
| [phase3-settings-appearance.jpg](screenshots/phase3-settings-appearance.jpg) | 设置面板「窗口与外观」：尺寸、显示位置、圆角 / 透明度 / 模糊强度 |

> 注：`phase3-dragout-received`、`phase3-settings-storage`、`phase3-migration-done` 三张截图包含本机路径，未随公开仓库提供；对应结论已由日志与接口快照佐证。
>
> 截图全部拍自最终界面。其中 `phase3-root-folders.jpg`、`phase3-search.jpg`、`phase3-context-menu.jpg`、`phase3-menu-copy-target.jpg`、`phase3-lightbox.jpg`、`phase3-confirm-permanent.jpg` 拍摄于同一界面稍早的构建；其后修复的两处拖拽逻辑与缩略图关闭保护不改变这些画面所展示的界面与结果，对应流程在最终构建上已重新验证。

## 10. 阶段 3 文件变更清单

**新增**

- `src/main/settings.ts` — 设置服务（校验、副作用、回滚、广播）
- `src/renderer/src/lib/libraryView.ts` — 排序 / 文件夹 / 搜索 / 面包屑 / 树 纯函数视图模型
- `src/renderer/src/hooks/useSettings.ts` — 设置快照订阅与更新
- `src/renderer/src/components/Toolbar.tsx`、`FolderCard.tsx`、`ContextMenu.tsx`、`ConfirmDialog.tsx`、`Lightbox.tsx`、`SettingsPanel.tsx`、`RenameInput.tsx`
- `tests/settings.test.ts`、`tests/folderView.test.ts`
- `docs/PHASE3.md`、`docs/screenshots/phase3-*.png`（19 张）

**修改**

- `src/main/library/db.ts`（schema v2、迁移前备份与 `backupPath`）
- `src/main/library/repository.ts`（文件夹、重命名 / 移动 / 批量删除、`folder_id`、`source_key` 重复）
- `src/main/library/importer.ts`（指定 `folderId`）
- `src/main/library/thumbnails.ts`（关闭后不再写库 / 删孤儿缩略图）
- `src/main/library/protocol.ts`（`mistdock://item` 全图预览）
- `src/main/library/service.ts`（文件夹、收藏项操作、复制、彻底删除、迁移）
- `src/main/hotkey.ts`（运行时 `rebind` 与回滚）
- `src/main/window.ts`（`applyPanelSize`、`refreshAppearance`）
- `src/main/config.ts`（`subscribe` 变更订阅）
- `src/main/index.ts`（装配 `SettingsService`、登录项启动对齐、`MISTDOCK_USER_DATA` 隔离 profile）
- `src/shared/library.ts`、`src/shared/types.ts`、`src/shared/constants.ts`、`src/shared/api.ts`、`src/preload/index.ts`
- `src/renderer/src/App.tsx`、`LibraryView.tsx`、`ItemCard.tsx`、`GlassPanel.tsx`、`hooks/useLibrary.ts`、`hooks/useExternalDrop.ts`、`styles/index.css`
- `tests/library.test.ts`、`tests/libraryStore.test.ts`、`tests/libraryService.test.ts`、`tests/hotkey.test.ts`、`tests/thumbnails.test.ts`
- `README.md`

## 11. 阶段 5 后修复：图片预览关闭（2026-12-22）

### 11.1 现象与复现

- 在面板中双击图片进入应用内预览后关不上：右上角关闭按钮点不到，点图片周围的暗色区域也不关闭；只有 `Esc` 能关（默认 `Ctrl+Shift+Space` 按住期间 `Esc` 还会触发系统保留的 `Ctrl+Shift+Esc` 任务管理器）。
- 环境：Windows 11 单屏 2560×1600 @150%，隔离 profile（面板 641×492，窗口 721×572，阴影边距 40 px，与用户配置一致），开发版 + `--remote-debugging-port=9340` + 真实鼠标注入（`SetCursorPos` + `mouse_event` 相对移动与点击）。
- 实测几何（CSS px，窗口 722×572，面板可交互区 `x 40..682, y 40..532`）：
  - `.lightbox` 矩形 `(0,0) 722×572`（`position: fixed; inset: 0` 且 portal 到 `document.body`）；
  - 关闭按钮 `(678,16) 30×30`，与面板可交互区仅重叠 `3×6 px`，且该角被按钮 10 px 圆角裁掉（`elementFromPoint(680,43)` 返回 `.lightbox-actions`）→ 完全点不到；真实鼠标移到按钮中心点击后预览保持打开；
  - 上一张 / 下一张按钮 `x 14..54` 与 `x 668..708`，各只有约 14 px 在面板内；
  - `.lightbox-stage` 覆盖标题栏以下全部区域并 `onMouseDown stopPropagation()`，外层 `.lightbox` 的 `target === currentTarget` 关闭判断永不命中；真实点击 `(60,480)`（`target=lightbox-stage`）预览不关；
  - 固定后松开快捷键按 `Esc`：第一次关预览、第二次收起面板（`hidden reason=esc`）。

### 11.2 修复

- `src/renderer/src/components/GlassPanel.tsx`：在 `ResizeHandles` 之后新增 `<div id="panel-overlay-root" className="panel-overlay-root" />`。
- `src/renderer/src/styles/index.css`：`.panel-overlay-root { position: absolute; inset: 0; z-index: 40; pointer-events: none; }`（高于缩放手柄 `.resize-layer` 的 30，空时透明且不挡事件）；`.lightbox` 由 `position: fixed` 改为 `position: absolute; inset: 0; overflow: hidden; pointer-events: auto`，由 `.glass-panel` 的 `overflow: hidden` 与圆角裁切。
- `src/renderer/src/components/Lightbox.tsx`：`createPortal` 目标由 `document.body` 改为 `document.getElementById('panel-overlay-root') ?? document.body`；`.lightbox-stage` 的 `onMouseDown` 改为仅在 `event.target === event.currentTarget` 时 `onClose()`（点图片 / 兜底卡片 / 翻页按钮不关闭）。
- 未改主进程、窗口尺寸、阴影边距点击穿透逻辑与数据。

### 11.3 验证

- `npm run typecheck`、`npm run build`、`npx vitest run`（17 个文件 301 项，无新增单测）、`npm run dist` 通过。
- 开发版（隔离 profile + 真实鼠标，641×492 面板）：

| 场景 | 结果 |
| --- | --- |
| 打开图片预览 | `.lightbox` 父节点为 `#panel-overlay-root`，矩形 `(40,40) 642×492` 与 `.glass-panel` 一致（原为整窗 `722×572`）；关闭按钮 `x 638..668, y 56..86`、上一张 `x 54..94`、下一张 `x 628..668`、图片 `(104,194) 514×227` 均在面板内；`elementFromPoint(653,71)` 命中「关闭预览」按钮 |
| 真实点击关闭按钮中心（物理 937,819） | 预览关闭，面板保持打开、卡片仍在 |
| 重新打开 → 点击图片中心 | `target=IMG.lightbox-image`，预览保持打开 |
| 重新打开 → 点击图片外暗色区 `(300,480)` | `target=DIV.lightbox-stage`，预览关闭 |
| 重新打开 → 点击下一张 / 上一张 | 元信息 `1 / 8 → 2 / 8 → 1 / 8`，预览保持 |
| 预览期间面板右缘 `(680,300)` | 命中 `.lightbox-stage`（缩放手柄被覆盖）；关闭后恢复为 `.resize-handle--e` |
| 长按 `Ctrl+Shift+Space` 期间滚轮 | 关闭预览后滚轮仍生效：`scrollTop 0 → 76`（8 项列表到底） |
| 固定并松开快捷键 → `Esc` ×2 | 第一次关预览（面板仍在），第二次收起面板（`hidden reason=esc`） |
| 打包版 `release/win-unpacked/MistDock.exe`（同一 profile） | 预览矩形 `(40,40) 642×492`；真实点击关闭按钮成功；asar 含 `panel-overlay-root`（4 处） |

截图：`docs/screenshots/phase3-fix-lightbox-in-panel.jpg`（CDP 透明截图：预览在圆角面板内，关闭 / 翻页 / 默认应用打开按钮完整可见，面板外无方形暗边）。

### 11.4 取舍与遗留

- 预览不再借用 40 px 阴影边距，最大显示区域宽度由 594 降为 514 px（641×492 面板、1:1 比例限制下）；小面板（640×440）下图片更紧凑，符合「预览属于面板」的定位。
- 暗色遮罩只覆盖圆角面板；面板外阴影边距保持透明穿透，点击面板外仍按原规则（置顶失焦 / 点击外部隐藏，按住快捷键期间忽略失焦）。
- 预览为模态时缩放手柄被覆盖、不可拖动边缘缩放（关闭后恢复）；Toast 仍位于预览层之下（与修复前一致）。
- 默认快捷键按住期间 `Ctrl+Shift+Esc` 为 Windows 保留快捷键、无法拦截；现在关闭按钮与点击暗色背景均可关闭，`Shift+Z` 下 `Esc` 照常可关。
- 修复后再次执行 `npm run dist` 重建 `release/`：`MistDock-0.1.0-Setup-x64.exe` 123,046,460 B（SHA-256 `eb01a0c9d28a9f6cd5eefb55f8c77044c61fab65b4215703d5b79d00fe113851`）、`.blockmap` 130,131 B（`8137a09a7b974d704ea5742d4c0421dccba49d5aa9816e4c28dcc30e2e6b3b42`）、`win-unpacked/resources/app.asar` 1,871,057 B（`e17eb697d7b98eb432d195c6624a5b49b86130b1c90f981d67487a44f2fd686c`）；未签名。用户本机已安装副本与真实数据未动，需重新运行新安装包生效。
- 清理：`.scratch/lightbox`（隔离 profile、测试库副本、脚本、日志）已删除；本次启动的开发版主进程与打包版主进程均按 PID 结束；注入的 Ctrl / Shift / Space / Esc 状态已复位；未改动用户自己的数据与安装目录。
