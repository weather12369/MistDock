# MistDock v0.1.0

The first public release (Windows 11 x64 · unsigned).

MistDock is a glassmorphic inspiration / asset dock that stays in the system tray: hold the global hotkey to bring the panel up above the current window, drop in images and files, organize them with folders, search, sorting, multi-select and context menus, then drag them straight into Figma, AI tools, or your browser; release the hotkey and the panel hides. It also includes a "Space + drag" Quick Collect disc for filing files directly into a folder in File Explorer.

## Highlights

- **Global hold-to-summon hotkey**: `Ctrl + Shift + Space` by default; hold past the threshold to show the panel and release to hide it. The hotkey and hold threshold are configurable in Settings.
- **Liquid glass panel**: samples and blurs the desktop behind the panel in real time; corner radius 12–40 px, opacity 25%–100%, and blur 0–60 px are adjustable live.
- **Library**: reference mode leaves original files in place; copy mode stores a copy inside the library. Browser / remote images are downloaded automatically; duplicates are detected by path, URL, and content. Folders, fuzzy search, 6 sort orders, batch move / copy, inline rename, and move-to-Recycle-Bin delete.
- **Image lightbox**: full-resolution preview inside the panel with `←` / `→` navigation.
- **Real drag-out**: drag items into File Explorer, Figma, AI tools, or browsers; dragging while holding the summon hotkey works too.
- **Quick Collect disc**: press and hold Space, then drag files in File Explorer or on the desktop. A radial disc appears at the cursor; drop on a slice to file the items into that folder. Supports an outer child-folder ring and wheel / `Tab` paging; can be disabled in Settings.
- **Local-first**: no account, no telemetry; the app only goes online when you drop in a remote image.

## Installation

1. Download and run `MistDock-0.1.0-Setup-x64.exe` (Windows x64 only; the installer is unsigned, so Windows may show an unknown-publisher warning).
2. By default the app installs for the current user only; you can choose the install directory and create desktop / Start Menu shortcuts.
3. A portable folder can also be built from source with `npm run pack` (`release/win-unpacked/MistDock.exe`).

Requirements: Windows 11 x64.

## Known limitations

- **Unsigned**: may trigger SmartScreen warnings; no auto-update yet.
- **Not visible in screen recordings / screenshots**: the liquid glass relies on screen capture, and the panel excludes itself from capture while visible.
- **Windows 11 only**; pressing `Esc` while holding `Ctrl + Shift + Space` triggers Windows' reserved `Ctrl + Shift + Esc`.
- Not yet verified on real hardware: physical keyboard auto-repeat for the hold hotkey, desktop icon drag, multi-monitor / mixed DPI, dragging into a real Figma document, the full installer wizard, and in-place upgrades. See [TESTING.md](https://github.com/weather12369/MistDock/blob/main/TESTING.md) §3 and [README.md](https://github.com/weather12369/MistDock#当前限制与后续阶段) for the full list.

## Checksums

- `MistDock-0.1.0-Setup-x64.exe`: 123,046,460 B, SHA-256 `EB01A0C9D28A9F6CD5EEFB55F8C77044C61FAB65B4215703D5B79D00FE113851`
- `win-unpacked/resources/app.asar`: 1,871,057 B, SHA-256 `E17EB697D7B98EB432D195C6624A5B49B86130B1C90F981D67487A44F2FD686C`

## License and third-party notices

- Project code: [MIT](https://github.com/weather12369/MistDock/blob/main/LICENSE)
- Third-party components and licenses: [THIRD_PARTY_NOTICES.md](https://github.com/weather12369/MistDock/blob/main/THIRD_PARTY_NOTICES.md) (`uiohook-napi` bundles LGPL-3.0-or-later `libuiohook`; the notice is included in the installer's `resources/`).
- Privacy: [docs/PRIVACY.md](https://github.com/weather12369/MistDock/blob/main/docs/PRIVACY.md)

完整变更记录：[CHANGELOG.md](https://github.com/weather12369/MistDock/blob/main/CHANGELOG.md) · 中文说明：[README.md](https://github.com/weather12369/MistDock/blob/main/README.md) · 仓库：[weather12369/MistDock](https://github.com/weather12369/MistDock)
