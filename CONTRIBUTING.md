# 参与贡献

感谢关注 MistDock！本项目当前仅支持 Windows 11 x64。

## 开发环境

- Node.js ≥ 22（开发使用 Node 24 / 26）
- Windows 11
- 首次 `npm install` 若 Electron 二进制未下载，`postinstall` 会通过 `ELECTRON_MIRROR`（默认 npmmirror）补下；若安装脚本被拦截，可单独运行 `npm run ensure:electron`。

```powershell
npm install
npm run dev
```

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发版（electron-vite，渲染进程热更新） |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | oxlint 静态检查 |
| `npm test` | Vitest 单元测试 |
| `npm run verify` | typecheck + lint + test + build |
| `npm run build` | 构建到 `out/` |
| `npm run pack` / `npm run dist` | 打包免安装目录 / NSIS 安装包 |

## 改动前

- 先阅读 `PRODUCT.md`、`DESIGN.md` 与 `AGENTS.md`，了解产品边界与工程约定。
- 影响界面 / 交互的改动请附上截图或文字说明；涉及数据层请注明 schema 与迁移影响。
- 不要在真实用户数据上做验收：使用 `MISTDOCK_USER_DATA=<临时目录>` 隔离 profile。

## 提交与 PR

- 一个 PR 聚焦一件事，说明「现象 / 原因 / 修复 / 验证」。
- 提交前确保 `npm run typecheck`、`npm test`、`npm run build` 通过。
- 新增 / 修复逻辑请补充对应单元测试（纯函数优先放在 `src/shared` 或 `src/renderer/src/lib`）。
- 提交信息建议使用简短祈使句（中文或英文均可，仓库历史以中文说明为主）。
- 文档与验收记录放在 `docs/`，变更摘要写入 `CHANGELOG.md`。
- 不要提交 `release/`、`out/`、`node_modules/` 或用户数据。

## 许可

提交贡献即表示同意以 [MIT License](LICENSE) 授权你的贡献。涉及第三方代码 / 素材请先在 `THIRD_PARTY_NOTICES.md` 中补充来源与许可。
