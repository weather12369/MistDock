# 首次发布到 GitHub（PUBLISHING）

本文档记录把 MistDock v0.1.0 首次发布到 GitHub 的检查清单与步骤。日常发版流程仍以 [RELEASE.md](../RELEASE.md) 为准。

## 1. 发布前检查

在本地仓库根目录执行：

```powershell
npm run verify
git status --short
```

- `npm run verify` 必须全部通过（typecheck → lint → test → build）。
- 确认没有把以下内容提交进仓库：`out/`、`release/`、`node_modules/`、隔离 profile、日志、截图草稿、真实用户数据、个人路径或用户名、密钥 / 凭据。`.gitignore` 已忽略这些构建与本地目录，但提交前仍应检查 `git status`。
- 仓库中的截图应来自隔离 profile 下的测试收藏库；含本机路径或用户名的截图不随仓库提供，或已遮挡用户名。
- 若修改了 `package.json` 版本号，请同步更新 `CHANGELOG.md`、`docs/RELEASE_NOTES_<version>.md`，重新打包并记录产物大小与 SHA-256。

## 2. 创建 GitHub 仓库

在 GitHub 网页上新建仓库（建议名 `MistDock`，Public）：

- **不要**勾选「Add a README」「Add .gitignore」「Choose a license」——本地已有这些文件，避免首次推送冲突。
- 建好后复制仓库地址，例如 `https://github.com/<OWNER>/MistDock.git`。

可选：在仓库 **Settings → Security** 中启用 **Private vulnerability reporting**，与 [SECURITY.md](../SECURITY.md) 的说明保持一致。

## 3. 推送代码

```powershell
git remote add origin https://github.com/<OWNER>/MistDock.git
git push -u origin main
git push origin v0.1.0
```

- 首次推送后，`.github/workflows/ci.yml` 会在 GitHub Actions 上运行 typecheck → lint → test → build；请在 Actions 页确认通过。
- 如使用 SSH，把 remote 地址换成 `git@github.com:<OWNER>/MistDock.git`。

## 4. 创建 v0.1.0 Release 并上传安装包

`release/` 已被 `.gitignore` 忽略：安装包（约 117 MiB）超过 GitHub 普通 Git 文件的 100 MB 限制，应作为 **Release 资产**上传，而不是提交进仓库。

1. 打开仓库 **Releases → Draft a new release**。
2. 选择 tag `v0.1.0`（若无则新建），标题填 `MistDock v0.1.0`。
3. 正文粘贴 [docs/RELEASE_NOTES_v0.1.0.md](RELEASE_NOTES_v0.1.0.md) 的内容。
4. 上传资产 `release/MistDock-0.1.0-Setup-x64.exe`（如本地 `release/` 中产物已不存在，先执行 `npm run dist` 重新构建，并把新的大小与 SHA-256 更新到发布说明）。
5. 发布前核对发布说明中的大小与 SHA-256 与实际文件一致：

```powershell
Get-Item release\MistDock-0.1.0-Setup-x64.exe | Select-Object Length
Get-FileHash release\MistDock-0.1.0-Setup-x64.exe -Algorithm SHA256
```

6. 勾选 **Set as the latest release**，点击 **Publish release**。

> 说明：GitHub Release 单个资产上限为 2 GB，安装包可以直接上传；免安装目录 `release/win-unpacked/` 约 364 MB，默认不作为资产上传，需要便携版的用户可按 [RELEASE.md](../RELEASE.md) 本地执行 `npm run pack`。

## 5. 发布后核对

- [ ] 仓库首页 README 正常渲染（徽章、截图、相对链接、Releases 链接可跳转）。
- [ ] Actions 中 CI 全部通过。
- [ ] Release 页面包含安装包资产，大小与 SHA-256 与发布说明一致。
- [ ] 可选：在 `package.json` 补充 `repository` / `homepage` / `bugs` 字段（需仓库地址确定后手动添加）。
- [ ] 可选：在仓库 About 中填写简介与 Topics（如 `electron`、`windows`、`productivity`、`file-organizer`、`glassmorphism`）。

## 6. 后续版本

后续版本沿用 [RELEASE.md](../RELEASE.md)：更新版本号与 `CHANGELOG.md` → `npm run verify` → `npm run dist` → 打 `v<version>` tag → 推送 tag → 新建 Release 并上传安装包。不要覆盖已发布版本的安装包；修复后发布新的 patch 版本。
