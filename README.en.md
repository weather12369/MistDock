# MistDock

**English** | [简体中文](README.md)

**A glassmorphic inspiration dock that stays out of your way on Windows 11.**

Hold a global hotkey to summon a floating glass panel, drop in images and files, organize them with folders, search, sorting, multi-select and context menus, then drag them straight into Figma, AI tools, your browser, or File Explorer. Release the hotkey and the panel hides. A "Space + drag" Quick Collect disc lets you file files from File Explorer directly into a folder in your library.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows 11 x64](https://img.shields.io/badge/Platform-Windows%2011%20x64-0078D4.svg)](#download--installation)
[![Version: v0.1.0](https://img.shields.io/badge/Version-v0.1.0-6C63FF.svg)](CHANGELOG.md)
[![Status: unsigned preview](https://img.shields.io/badge/Status-unsigned%20preview-orange.svg)](#current-limitations--roadmap)

![MistDock liquid glass panel (light · 65% opacity)](docs/screenshots/phase4-glass-light-65.jpg)

> Most detailed project documents (design notes, test plans, phase reports) are currently written in Chinese. This English README is a complete overview; links in the Documentation section point to the original Chinese documents.

## What is MistDock

MistDock is a Windows 11 desktop utility that lives in the system tray, built for visual creators who constantly move reference images and assets between browsers, File Explorer, and design tools:

- **Fast to collect**: hold the global hotkey (default `Ctrl + Shift + Space`) to summon the liquid glass panel and release to hide it; drop files in to collect them; use Space + drag in File Explorer to file files with the radial disc.
- **Easy to find**: nested folders, library-wide fuzzy search, 6 sort orders, multi-select, inline rename, move / copy, and an image lightbox.
- **Ready to use**: drag items from the panel into other apps or folders; reference mode never touches original files, while copy mode keeps a copy inside the library.
- **Unobtrusive**: no account, no telemetry, local storage; when the panel is hidden, capture, polling, and repainting stop (about 0% idle CPU).

> Scope note: v0.1.0 is a local collection and organization tool with **no AI features yet** (AI capabilities are a long-term direction in [ROADMAP.md](ROADMAP.md)); Windows 11 x64 only.

## Features

| Feature | Description |
| --- | --- |
| **Global hold-to-summon hotkey** | Default `Ctrl + Shift + Space`; hold past the threshold (default 180 ms) to show the panel, release to hide it. Re-record the hotkey and adjust the threshold in Settings. |
| **Liquid glass window** | Default `backdrop-glass` mode samples and blurs the desktop behind the panel in real time; corner radius 12–40 px, opacity 25%–100%, and blur 0–60 px are adjustable live; falls back to a translucent panel if capture is unavailable. |
| **Library** | Files are **referenced** by default (path only), with an optional **copy** mode (stored inside the library); browser / remote images are downloaded automatically (60 MB per image limit); duplicates are detected by path, URL, and content bytes. |
| **Organize & search** | Nested folders, breadcrumbs, library-wide fuzzy search, 6 sort orders, click / `Ctrl` / `Shift` multi-select, context menu, inline rename (auto-numbered on conflict), move / copy, and move-to-Recycle-Bin delete. |
| **Image lightbox** | Full-resolution preview inside the panel, `←` / `→` to navigate, `Esc` to close. |
| **Real drag-out** | Drag a card out of the panel to hand it to the OS file drag-and-drop and drop it into File Explorer, browsers, Figma, and other apps that accept dropped files; dragging out while holding the summon hotkey also works. |
| **Quick Collect disc** | Hold Space, then drag files in File Explorer or on the desktop: a radial disc appears at the cursor, and dropping on a slice files the items into that folder. Supports an outer child-folder ring, wheel / `Tab` paging, and can be disabled in Settings. |
| **Windows packaging** | `npm run pack` builds a portable directory; `npm run dist` builds an NSIS installer (Chinese wizard, current-user install by default, custom directory supported). |

## Screenshots

| Library (grid view) | Image lightbox |
| --- | --- |
| ![Library](docs/screenshots/phase4-home.jpg) | ![Lightbox](docs/screenshots/phase4-lightbox.jpg) |
| **Drag to a folder (move / Ctrl-copy)** | **Settings (hotkey, appearance, behavior)** |
| ![Drag move](docs/screenshots/phase4-drag-move.jpg) | ![Settings](docs/screenshots/phase4-settings.jpg) |
| **Quick Collect disc: child-folder ring** | **Dark theme disc** |
| ![Disc sub-ring](docs/screenshots/phase5-5c-sub-hover.jpg) | ![Dark disc](docs/screenshots/phase5-5c-dark-sub-hover.jpg) |

> Screenshots use an isolated test profile, a test library, and synthetic sample assets — no real user data. More per-phase screenshots are in [docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE5.md](docs/PHASE5.md) (Chinese).

## Download & Installation

**Requirement: Windows 11 x64** (Windows only).

1. Open [Releases](../../releases/latest) and download `MistDock-0.1.0-Setup-x64.exe` (NSIS installer, Chinese wizard, current-user install by default).
2. Run the installer. This version is **unsigned**, so SmartScreen may warn about an unknown publisher; choose "More info → Run anyway".
3. You can also build a portable folder from source with `npm run pack`; output goes to `release/win-unpacked/` (`release/` and `out/` are not committed).

See [docs/RELEASE_NOTES_v0.1.0.en.md](docs/RELEASE_NOTES_v0.1.0.en.md) for artifact sizes and SHA-256 checksums, and [RELEASE.md](RELEASE.md) (Chinese) for the full release process.

## Quick Start (from source)

Requirements: Windows 11, Node.js ≥ 22.

```powershell
npm install
npm run dev
```

- If the Electron binary is not downloaded during `npm install`, `postinstall` fetches it via `ELECTRON_MIRROR` (defaults to npmmirror); you can also run `npm run ensure:electron` separately.
- `npm run dev` starts the dev build (electron-vite, renderer hot reload) and puts MistDock in the system tray; hold the hotkey or click the tray icon to show it.
- Use an isolated profile for QA / debugging so real settings and library data are never touched:

```powershell
$env:MISTDOCK_USER_DATA = "$env:TEMP\mistdock-qa-profile"
```

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev build (electron-vite) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | oxlint static checks |
| `npm test` | Vitest unit tests (17 files / 301 tests) |
| `npm run build` | Build to `out/` |
| `npm run verify` | typecheck → lint → test → build |
| `npm run pack` / `npm run dist` | Build the portable folder / NSIS installer into `release/` |
| `npm run icons` | Regenerate icons in `resources/` and `build/icon.ico` |

> The first packaging run downloads NSIS / 7zip tools. If GitHub is slow, set a mirror:
> `$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'`.

## Usage

### Summon, Window & Appearance

| Action | Behavior |
| --- | --- |
| Hold the hotkey (default `Ctrl + Shift + Space`) ≥ threshold | Shows the panel (unpinned); releasing hides it. Shorter presses do nothing. |
| Pin button | Pin / unpin; unpinning while the hotkey is not held hides the panel immediately. |
| `Esc` / close button / click outside (focus lost) | Hides and unpins according to Settings (both can be disabled). |
| Drag the title bar / drag any of the 8 corners | Move / resize the window with remembered size and position; exact width and height can also be typed in Settings. |
| Tray menu | Show library / reset window position and size / quit. |
| Title bar buttons | Toggle grid / list view; open Settings. |

### Library & Organizing

| Action | Behavior |
| --- | --- |
| Drop files or images from File Explorer / a browser onto empty panel space | Collects into the **current folder** (reference mode by default; copy mode available; web images are downloaded automatically) |
| Drop external files onto a folder card / breadcrumb | Collects directly into that folder / breadcrumb location |
| Double-click a folder card / click a breadcrumb | Enter the folder / jump back to any parent |
| Type in the search box | Library-wide fuzzy search over names and extensions (space-separated terms); `Esc` clears the query first, then hides the panel |
| Sort menu | 6 sort orders; folders always come first |
| Click / `Ctrl + click` / `Shift + click` | Select / toggle selection / range select |
| Double-click an image / right-click "Preview image" | Opens the lightbox; `←` / `→` navigate, `Esc` closes |
| `F2` / right-click "Rename" | Inline rename; reference items rename the display name only, copy / downloaded items rename the library copy too; conflicts are auto-numbered |
| Hold and drag a card ≥ 6 px onto a folder / breadcrumb | Move; hold `Ctrl` while dragging to copy; `Esc` cancels |
| Drag a card out of the panel | Hands off to the OS file drag, so it can be dropped into Figma, AI tools, browsers, or File Explorer folders |
| Right-click "Delete" / "Delete original file…" | Delete removes the library entry only; "Delete original file" is available for reference items and moves the original to the Recycle Bin after confirmation |

### Quick Collect Disc

Inspired by the open-source project [Filee](https://github.com/KnifeLemon/Filee) (MIT); the disc geometry and pointer interaction rules are ported to TypeScript. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for attribution and licensing.

- **Trigger**: File Explorer or the desktop is in the foreground, the panel is hidden, Space is already held when the left mouse button goes down, and the drag exceeds 6 px. The app waits at the cursor and shows a 600×600 transparent disc once File Explorer's file drag enters.
- **Paging**: each page holds "Library (root) + 7 top-level folders" in a fixed order. With more than one page, wheel down / `Tab` goes next; wheel up / `Shift + Tab` goes previous; paging wraps around.
- **Child-folder ring**: expandable folder slices show a small chevron mark; hover for 160 ms or move ≥ 10 px outward to expand one level of direct child folders. Normal child slices use a light frosted style and highlight with the accent color on hover; all children are laid out without collapsing into "+N".
- **Drop & result**: dropping on a slice reuses the panel's import pipeline (reference / copy / dedupe). A result pill shows "Added to “X” / N items", "Already in library / N items", or an error; a visible panel refreshes immediately.
- **Cancel**: release inside the hole or outside the ring to cancel; releasing Space or pressing `Esc` during a drag hides the disc immediately and lets File Explorer continue or cancel its own drag.
- **Setting**: Settings → Behavior → "Space + drag Quick Collect" (on by default); turning it off ends the gesture and stops the global input hook immediately.

### Settings

| Setting | Values & behavior |
| --- | --- |
| Global hotkey | Click "Re-record" and press a modifier + regular key; re-registered immediately; on conflict the previous hotkey is kept with a message |
| Hold threshold | 40–1000 ms in 10 ms steps; applies on release |
| Window width / height | Minimum 640×440; 40 px steps or type a number and press Enter |
| Display position | Follow cursor (remembered per monitor) / remember last position |
| Corner radius / opacity / blur | 12–40 px / 25%–100% (5% steps) / 0–60 px; applied live |
| Hide on Esc / hide on click outside | Toggles; applied immediately |
| Launch at login | Writes `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` and verifies by reading back; the installer points to `MistDock.exe` |
| Space + drag Quick Collect | Master switch for the Quick Collect disc; turning it off stops the global input hook |
| Storage mode / Move library… | Storage mode affects future drops only; migration copies the whole library, verifies it, then switches, leaving the old folder intact and rolling back on failure |

> Known OS limitation: pressing `Esc` while holding `Ctrl + Shift + Space` triggers Windows' reserved `Ctrl + Shift + Esc` (Task Manager), which cannot be intercepted; release the hotkey to hide the panel. When the panel is pinned, `Esc` requires the panel to have focus.

## Tech Stack & Architecture

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 45 (`contextIsolation` + `sandbox`, no `nodeIntegration`) |
| UI | React 19, TypeScript 7, Tailwind CSS 4, Framer Motion 15, lucide-react |
| Build & packaging | electron-vite 6, Vite 8, electron-builder 26 (Windows x64 / NSIS) |
| Data | Node built-in `node:sqlite` (WAL, schema v2, backs up to `library.db.bak-v1` before upgrades) |
| Native | `koffi` (`GetAsyncKeyState` hold/release polling, `SetWindowPos` topmost guard, etc.), `uiohook-napi` (global low-level input hook) |
| Tests & lint | Vitest 5, oxlint, GitHub Actions CI |

- **Process structure**: the main process owns windows, hotkeys, the disc gesture, the library, settings, and the tray; the preload exposes a whitelisted `window.mistdock` via `contextBridge`; the renderer contains two pages: the panel and the Quick Collect disc.
- **Liquid glass**: `setContentProtection(true)` excludes the panel from screen capture, the main process provides the panel's display as the capture source via `setDisplayMediaRequestHandler`, and the renderer blurs it live inside the panel; falls back to a translucent panel on failure.
- **Library**: reference / copy storage, lazy thumbnails with a three-level fallback, and a `mistdock://` protocol that authorizes images and thumbnails per item.
- **Security baseline**: production CSP, navigation blocking, IPC sender validation, protocol origin and per-item UUID checks; see [SECURITY.md](SECURITY.md) and [DESIGN.md](DESIGN.md) (Chinese).

## Project Structure

```text
src/
  shared/      Shared between main and renderer: constants, types, hotkeys, library validation, drop parsing, IPC contract
  main/        Main process: window & glass, hold hotkey & native keys, disc gesture, library, settings, tray, logging
  preload/     contextBridge bridge (window.mistdock)
  renderer/    Two pages: panel (App) and Quick Collect disc (disc)
tests/         Vitest unit tests (17 files / 301 tests)
scripts/       Icon generation, Electron binary fetch, real-input QA helper scripts
docs/          PHASE1–6 reports, privacy, release notes, screenshots
resources/     Tray and application icons
build/         icon.ico used by electron-builder (generated by npm run icons)
.github/       CI workflow and issue / PR templates
```

For a fuller module walkthrough, see [DESIGN.md](DESIGN.md) and the phase reports ([docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE5.md](docs/PHASE5.md)) (Chinese).

## Documentation

| Document | Contents |
| --- | --- |
| [PRODUCT.md](PRODUCT.md) | Positioning, target users, core value, principles, non-goals (Chinese) |
| [ROADMAP.md](ROADMAP.md) | Phase numbering, completed / current / next (Chinese) |
| [DESIGN.md](DESIGN.md) | Architecture and key design decisions (Chinese) |
| [RESEARCH.md](RESEARCH.md) | Competitor and user research, including official-site verification notes (Chinese) |
| [TESTING.md](TESTING.md) | Automated tests, manual QA method, verification gaps (Chinese) |
| [RELEASE.md](RELEASE.md) | Build, verify, release, and rollback (Chinese) |
| [CHANGELOG.md](CHANGELOG.md) | Version history (Chinese) |
| [docs/RELEASE_NOTES_v0.1.0.en.md](docs/RELEASE_NOTES_v0.1.0.en.md) | v0.1.0 release notes, artifact sizes and SHA-256 (English) |
| [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md) | v0.1.0 release notes (Chinese) |
| [docs/PHASE1.md](docs/PHASE1.md) – [docs/PHASE5.md](docs/PHASE5.md) | Per-phase implementation and acceptance records with screenshots (Chinese) |
| [docs/PHASE6_AUDIT.md](docs/PHASE6_AUDIT.md) | Release-gate audit and verification gaps (Chinese) |
| [docs/PRIVACY.md](docs/PRIVACY.md) / [SECURITY.md](SECURITY.md) | Data & privacy / security policy |
| [CONTRIBUTING.md](CONTRIBUTING.md) / [AGENTS.md](AGENTS.md) | Contributing / repository collaboration conventions (Chinese) |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Third-party components and licenses, including LGPL notes |
| [docs/PUBLISHING.md](docs/PUBLISHING.md) | First-time GitHub publishing checklist and steps (Chinese) |

## Testing & Verification

- **Automated baseline** (re-run on 2026-12-24): `npm run verify` passes — typecheck, oxlint (0 errors), **17 test files / 301 unit tests all passing**, and production build.
- **CI**: `.github/workflows/ci.yml` runs typecheck → lint → test → build on `windows-latest` for pushes and pull requests.
- **On-device QA**: isolated profiles with real keyboard / mouse injection and the low-level input hook verified hold-to-summon, drag-in / drag-out, settings, Quick Collect discs 5A–5D, silent install / uninstall, and more. Records: [docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE5.md](docs/PHASE5.md); release-gate audit: [docs/PHASE6_AUDIT.md](docs/PHASE6_AUDIT.md) (Chinese).
- **Unverified items**: see "Current limitations & roadmap" below and [TESTING.md](TESTING.md) §3. Release notes must not present them as verified.

## Current Limitations & Roadmap

- **Windows 11 x64 only**; the installer is **unsigned** and may trigger SmartScreen; no auto-update yet.
- **Liquid glass relies on screen capture**: the panel excludes itself via `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`, so while visible the panel **does not appear in screen recordings, screenshots, or screen sharing**; if capture is unavailable or interrupted, the panel falls back to a translucent surface ("半透明回退" in the status bar). While visible, capture defaults to 720p-class / 15 fps with live blur (on the test machine, the main process + GPU + renderer idle at about 13% of one core while visible).
- **`Esc` and the hold hotkey**: pressing `Esc` while holding `Ctrl + Shift + Space` is Windows' reserved `Ctrl + Shift + Esc`; `Esc` requires the panel to have focus.
- **Drag-out verification scope**: verified against File Explorer folders, an Electron DropLab receiver window, and a full-screen Chrome test page; **not yet tested in a real Figma / AI tool**.
- **Browser DOM drags**: loaded `<img>` elements and image links can be collected; CSS `background-image` and similar DOM elements cannot (dropping them shows "Nothing to collect"); dropping whole folders is not supported.
- **Not yet verified**: physical keyboard auto-repeat for the hold hotkey, desktop icon (`Progman` / `WorkerW`) drag, multi-monitor / mixed DPI, **the full installer wizard** and "install for all users", in-place upgrades, arm64, Recycle Bin restore, search / scrolling with tens of thousands of items, and migration failure rollback (unit-tested only).
- **Reduced motion**: `prefers-reduced-motion` compresses CSS transitions to 0.01 ms, but Framer Motion springs still play (known limitation).
- **Next steps**: public release and community maintenance, UI / UX polish based on real user feedback, large-library performance, small-batch user testing; AI capabilities (image understanding, auto-tagging, semantic search, etc.) are a long-term direction and not part of 0.1.0. See [ROADMAP.md](ROADMAP.md).

## Privacy & Security

- Local-first: no account, no telemetry, no update check; data lives in `%APPDATA%\MistDock` and the library folder; the app only goes online to download remote images that the user drops in (no cookies, 60 MB per image, 15 s timeout).
- Reference mode never moves or modifies original files; "Delete original file" moves the original to the Recycle Bin only after user confirmation; uninstalling keeps user data by default.
- Security design (CSP, IPC sender checks, protocol authorization, sandbox) is described in [SECURITY.md](SECURITY.md); data locations and removal are in [docs/PRIVACY.md](docs/PRIVACY.md).
- Please do not disclose security vulnerabilities publicly: report them privately via this repository's **Security → Report a vulnerability** (GitHub Security Advisories), or through the contact method published on the maintainer's GitHub profile.

## License & Credits

- Project code is open source under the [MIT License](LICENSE).
- **Filee** ([KnifeLemon/Filee](https://github.com/KnifeLemon/Filee), MIT): the Quick Collect disc's geometry, grouped outer ring, and pointer interaction rules are based on and ported from this project; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the boundary.
- **`uiohook-napi`**: MIT itself, but it bundles **LGPL-3.0-or-later** `libuiohook`; the installer includes `resources/THIRD_PARTY_NOTICES.md`. Confirm LGPL obligations before redistributing (keep the notices and license text, provide a way to obtain the source).
- Other dependencies (Electron, React, Framer Motion, Tailwind CSS, koffi, lucide-react, etc.) and licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## How It's Built & Contributing

- The code is developed mainly by the maintainer in collaboration with an AI coding assistant; product direction, interaction rules, scope decisions, and final acceptance are owned by the maintainer. Implementation logs, test results, and unverified items for every phase are documented in [docs/PHASE1.md](docs/PHASE1.md)–[docs/PHASE6_AUDIT.md](docs/PHASE6_AUDIT.md) (Chinese).
- Issues and PRs are welcome; please read [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and [SECURITY.md](SECURITY.md) first (project docs are primarily in Chinese).
