# 发布流程（Release）

本文档说明 MistDock 当前（v0.1.0）的构建、校验、发布与回滚方式。**发布前请先确认 `docs/PHASE6_AUDIT.md` 中的门禁项已关闭或在发布说明中如实披露。**

## 1. 发布前检查

```powershell
npm run verify   # typecheck -> lint -> test -> build
```

要求：四项全部通过（CI `.github/workflows/ci.yml` 在 push / PR 时执行同样的检查）。

## 2. 构建产物

```powershell
# 免安装目录 -> release/win-unpacked/
npm run pack

# NSIS 安装包 -> release/MistDock-<version>-Setup-x64.exe
npm run dist
```

- 首次打包需下载 NSIS / 7zip 工具；访问 GitHub 超时可设置镜像：
  `$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'`。
- 版本号来自 `package.json`；发版前同时更新 `package.json`、`CHANGELOG.md`，并打 `v<version>` tag。
- `release/`、`out/` 已被 `.gitignore` 忽略，构建产物不提交进仓库。

## 3. 产物校验

```powershell
Get-Item release\MistDock-0.1.0-Setup-x64.exe | Select-Object Length
Get-FileHash release\MistDock-0.1.0-Setup-x64.exe -Algorithm SHA256
Get-FileHash release\win-unpacked\resources\app.asar -Algorithm SHA256
Test-Path release\win-unpacked\resources\THIRD_PARTY_NOTICES.md
```

当前 v0.1.0 基准（2026-12-22 重建，与 `docs/RELEASE_NOTES_v0.1.0.md` 一致）：

| 产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `MistDock-0.1.0-Setup-x64.exe` | 123,046,460 B | `EB01A0C9D28A9F6CD5EEFB55F8C77044C61FAB65B4215703D5B79D00FE113851` |
| `win-unpacked/resources/app.asar` | 1,871,057 B | `E17EB697D7B98EB432D195C6624A5B49B86130B1C90F981D67487A44F2FD686C` |

> 重新构建后哈希会变化，以实际产物为准，并同步更新 README / CHANGELOG。

## 4. 发布前手工验证（隔离 profile）

始终用隔离的 `MISTDOCK_USER_DATA`，不要触碰真实 `%APPDATA%\MistDock` 与用户收藏库：

```powershell
$env:MISTDOCK_USER_DATA = "$env:TEMP\mistdock-qa-profile"
release\win-unpacked\MistDock.exe
```

至少验证：

1. 长按 `Ctrl + Shift + Space` 呼出、松开隐藏；固定 / Esc / 点击外部隐藏。
2. 从资源管理器拖入文件、生成缩略图、双击图片预览并关闭。
3. 拖出到资源管理器文件夹。
4. 空格 + 拖拽触发快速收藏圆盘并入库。
5. 设置面板修改（快捷键、圆角 / 透明度 / 模糊、开机启动开关）。
6. 静默安装 / 卸载到临时目录后的目录、快捷方式、注册表清理。

完整未验证清单见 `docs/PHASE6_AUDIT.md` §5 与 `README.md`「当前限制与后续阶段」。

## 5. 发布说明与合规

- 发布说明引用 `CHANGELOG.md` 对应版本段落。
- `THIRD_PARTY_NOTICES.md` 必须随包（`electron-builder.yml` 的 `extraResources` 已配置）；其中 `uiohook-napi` 内含 LGPL-3.0-or-later `libuiohook`，对外分发前确认义务（保留声明与许可文本、提供源码获取方式）。
- 安装包当前**未签名**：发布说明中明确告知用户可能触发 SmartScreen 提示。
- 隐私与数据行为见 `PRIVACY.md`。

## 6. 回滚

- 应用是本地单机工具，无服务端与自动更新；回滚即让用户安装上一个版本的安装包。
- 收藏库 schema 升级前会自动备份为 `library.db.bak-v1`（见 `src/main/library/db.ts`）；回滚到不识别新 schema 的版本前请先备份 `%APPDATA%\MistDock` 与收藏库目录。
- 若发布后发现问题：撤回 release 资产、在 `CHANGELOG.md` 标注、修复后发新 patch 版本（不要覆盖已发布版本的安装包）。
