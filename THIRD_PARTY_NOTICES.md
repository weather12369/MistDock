# Third-Party Notices

MistDock 的阶段 5「快速收藏圆盘」移植 / 引入了以下第三方作品。MistDock 自身代码不包含下列项目的完整源码副本，除特别说明外均为重新实现或直接以 npm 依赖形式引用。

## 1. Filee（圆盘几何与交互思路，MIT）

- 项目：Filee — <https://github.com/KnifeLemon/Filee>
- 许可：MIT License
- 版权：Copyright (c) 2026 Myeonggu Kim (KnifeLemon) and Filee contributors
- 在 MistDock 中的使用（TypeScript 重新实现，未编译或运行 Filee 的 C# 代码）：
  - `src/shared/disc.ts`：圆盘角度 / 命中测试 / 圆角扇形轮廓与最大圆角二分、分组外圈展开辅助函数（`subSpan / subMidAngle / subIndexAt / inFan` 与子环命中 `hitTestDisc`），移植自 `src/Filee.App/Controls/DonutGeometry.cs` 与 `DonutMenu.Groups.cs` 的算法与常量含义；子环常量（外弹 7 DIP、间隙 7、厚度 52、展开延迟 160 ms、朝外 10 px、最小子扇区宽度 44 × 0.172/0.150 等）取自 `DonutMenu.cs` / `DonutMenu.Groups.cs`（`PopOut`、`SubGap`、`SubBand`、`ExpandDelay`、`OutwardPixels`、`BackdropMargin`、`MinSubWidth`、`GroupRingSpread = 1`）；`DiscSubRingTracker` 是 `TrackGroups` 指针规则的 TypeScript 重写（去掉 MistDock 没有的 held-group / 键盘 / 透明缝隙分支）；`discSubSpan` 对超过 3 个子级的扇区改为铺满整圈，属 MistDock 自身的取舍。
  - `src/main/discGesture.ts`：空格 + 拖拽手势状态机，参考 Filee `GestureDetector` 的按键顺序与期限处理思路。
  - `src/main/disc.ts`、`src/renderer/src/disc/*`：透明、不抢焦点的等待窗口 + 近透明命中底色（`rgba(0,0,0,0.004)`，对应 Filee 的 `#01000000`）、`DragEnter` 后才显示圆盘、拖拽中由全局钩子读取 Tab / 滚轮等流程，参考 Filee `RadialController` 与 `DonutMenu` 的做法；主扇区悬停沿中线外弹 7 DIP、可展开扇区外缘的小尖角标记、子环从父扇区中线内径处弹出的生长 / 折叠动画参考 `DonutMenu.Draw` / `DrawGroupRing` / `GroupMark`（MistDock 用 CSS + Framer Motion 重新实现，样式为自身的浅色磨砂 + 强调色，未复制 Filee 的绘制代码）。

```
MIT License

Copyright (c) 2026 Myeonggu Kim (KnifeLemon) and Filee contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. uiohook-napi（全局输入钩子，MIT；内含 LGPL-3.0 的 libuiohook）

- 包：`uiohook-napi@1.5.5` — <https://github.com/SnosMe/uiohook-napi>
- 作者：Alexander Drozdov
- 许可：MIT License（npm 包本身）
- 在 MistDock 中的使用：`src/main/native/inputHook.ts` 在运行时 `require('uiohook-napi')`，使用其预编译的 `prebuilds/win32-x64/uiohook-napi.node`（未修改）。`electron-builder.yml` 的 `asarUnpack` 将 `node_modules/uiohook-napi/**` 与 `node_modules/node-gyp-build/**` 解包到 `app.asar.unpacked`，使原生模块可以作为独立文件加载 / 替换。

```
MIT License

Copyright (c) 2020 Alexander Drozdov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 2.1 libuiohook（uiohook-napi 随附的本地库，LGPL-3.0-or-later）

- 项目：libUIOHook — <https://github.com/kwhat/libuiohook>（`uiohook-napi` 仓库内的 `libuiohook/` 目录）
- 版权：Copyright (C) 2006-2023 Alexander Barker. All Rights Reserved.
- 许可：GNU Lesser General Public License v3.0 or later（各源文件头部声明；全文见 <https://www.gnu.org/licenses/lgpl-3.0.html>）
- 说明：`uiohook-napi` 的预编译二进制静态包含 libuiohook，随 MistDock 安装包一起分发；MistDock 未修改 libuiohook 的源码或二进制。**如对外分发 MistDock，请自行确认 LGPL-3.0 的合规义务**（保留声明与许可文本、提供对应源码获取方式，并保持该原生模块可被替换——`asarUnpack` 已将其作为独立文件放在 `app.asar.unpacked` 中）。如不希望引入 LGPL 组件，可在后续阶段把全局钩子替换为纯 Win32 轮询降级方案或其它许可兼容的实现。

## 3. node-gyp-build（原生模块加载器，MIT）

- 包：`node-gyp-build` — <https://github.com/prebuild/node-gyp-build>
- 许可：MIT License，Copyright (c) 2017 Mathias Buus
- 使用方式：`uiohook-napi` 在 `require` 时用它解析 `prebuilds/` 中的预编译二进制；随 `asarUnpack` 一起解包，未修改。

```
The MIT License (MIT)

Copyright (c) 2017 Mathias Buus

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
