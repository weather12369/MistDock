# 安全策略

## 支持的版本

| 版本 | 支持状态 |
| --- | --- |
| 0.1.x | 当前版本，接受安全报告 |

## 报告漏洞

请**不要**在公开 Issue 中披露未修复的安全问题。请优先通过本仓库 GitHub 页面 **Security → Report a vulnerability**（GitHub Security Advisories）私密报告；如果该入口不可用，请通过维护者 GitHub 主页公布的联系方式联系。报告请尽量包含：

- 影响版本与 Windows 版本
- 复现步骤或 PoC
- 影响评估（本地权限提升 / 任意文件读取 / 数据泄露等）

我们会在确认后尽快回复，并在修复发布后致谢（如报告者愿意）。

## 安全设计概要

- 渲染进程：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；禁用新窗口与导航。
- 生产构建注入严格 CSP（`default-src 'self'`、`script-src 'self'`、`object-src 'none'`、`frame-src 'none'` 等）；Dev 模式因 Vite 需要不注入 CSP。
- Preload 只通过 `contextBridge` 暴露白名单 API；所有 IPC 处理校验发送者窗口。
- `mistdock://` 自定义协议仅按条目 UUID 提供图片，校验发起方 origin，禁止目录穿越，非图片返回 415。
- 网页图片下载仅允许 `http(s)`，不带 cookies，单张上限 60 MB、请求超时 15 s（见 `src/shared/library.ts`）；复制模式单文件上限 2 GB。
- 日志不记录文件内容与凭据。
- 安装包未签名，属已知风险（见 `RELEASE.md`）。

## 不在范围内

- 需要攻击者已具备本机同等用户权限的问题（如直接读取 `%APPDATA%` 下的本地数据库）。
- 第三方依赖自身的漏洞（请同时向上游报告；本项目通过 `npm audit` 跟踪）。
- 未签名的安装包被 SmartScreen 提示（不是漏洞）。
