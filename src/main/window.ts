import {
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  screen,
  session,
  type BrowserWindowConstructorOptions,
  type DesktopCapturerSource,
  type Display,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  APP_NAME,
  APP_VERSION,
  BLUR_GRACE_MS,
  CLOSE_ANIMATION_FALLBACK_MS,
  DEFAULT_PANEL_HEIGHT,
  DEFAULT_PANEL_WIDTH,
  IPC_CHANNELS,
  WINDOW_PADDING
} from '@shared/constants'
import { resolveGlassModeValue } from '@shared/glass'
import { RESIZE_DIRECTIONS } from '@shared/types'
import type { AppConfig, AppInfo, BackdropInfo, GlassMode, HideReason, ShowPayload, ShowReason, WindowStatePayload, ResizeDirection, Rect } from '@shared/types'
import { ConfigStore } from './config'
import type { HoldHotkeyController } from './hotkey'
import { log } from './logger'
import type { NativePolling } from './native/keys'
import { applyRoundWindowRegion } from './native/windowShape'
import { getNativeZOrder, readHwnd, type NativeZOrder } from './native/zorder'
import {
  centerPanelInWorkArea,
  clampPanelIntoWorkArea,
  clampPanelSize,
  computeResizeBounds,
  computeShowPanelBounds,
  expandPanelToWindow,
  insetWindowToPanel,
  intersectionSize
} from './windowPosition'

interface PendingShow {
  reason: ShowReason
  pinned: boolean
}

interface ResizeSession {
  direction: ResizeDirection
  startPanel: Rect
  startCursor: { x: number; y: number }
  workArea: Rect
  timer: ReturnType<typeof setInterval>
  startedAt: number
}

type DragBlockerKind = 'dragIn' | 'dragOut' | 'internalDrag'

const RESIZE_TICK_MS = 16
const RESIZE_TIMEOUT_MS = 60_000
const MOVE_PERSIST_DEBOUNCE_MS = 260
const MOVE_SUPPRESS_AFTER_PROGRAMMATIC_MS = 260
/** Whole-window opacity ramp so the native Acrylic backdrop fades instead of popping. */
const WINDOW_FADE_IN_MS = 140
const WINDOW_FADE_OUT_MS = 180
const WINDOW_FADE_TICK_MS = 16
const DRAG_GUARD_MAX_MS = 120_000
/** Cursor position push rate while the backdrop glass is visible (30 Hz). */
const CURSOR_TRACK_MS = 33

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3)
const easeInOutSine = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * t)

function resolvePadding(): number {
  const raw = Number(process.env.MISTDOCK_PADDING)
  if (Number.isFinite(raw) && raw >= 0 && raw <= 160) return Math.round(raw)
  // Modes that use native Acrylic clip the HWND to a rounded region instead of
  // leaving a transparent margin (Acrylic would paint over it). The default
  // backdrop-glass mode is a plain transparent window, so the CSS panel shadow
  // gets the full WINDOW_PADDING margin.
  if (resolveWindowRegion()) return 0
  return WINDOW_PADDING
}

function resolveWindowRegion(): boolean {
  if (process.env.MISTDOCK_WINDOW_REGION === '0') return false
  const mode = resolveGlassMode()
  return mode === 'transparent-acrylic' || mode === 'native-acrylic'
}

function rectsEqual(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export function resolveGlassMode(): GlassMode {
  return resolveGlassModeValue(process.env.MISTDOCK_GLASS_MODE)
}

export class WindowManager {
  private win: BrowserWindow | null = null
  private readonly configStore: ConfigStore
  private readonly hotkey: HoldHotkeyController
  private readonly nativePolling: NativePolling
  private glassMode: GlassMode
  private readonly padding: number
  private readonly useWindowRegion: boolean
  private readonly zorder: NativeZOrder
  /** True when the window is excluded from capture and can blur its backdrop. */
  private captureExcluded = false
  private displayMediaHandlerActive = false
  /**
   * Screen sources for getDisplayMedia, enumerated once up front:
   * desktopCapturer.getSources() takes ~1.2 s on Windows, and doing that inside
   * the request handler would delay every hotkey summon's backdrop by that
   * much. The list only changes when displays change.
   */
  private captureSources: DesktopCapturerSource[] | null = null
  private captureSourcesPromise: Promise<DesktopCapturerSource[]> | null = null
  private captureRefreshTimer: ReturnType<typeof setTimeout> | null = null

  private rendererReady = false
  private pendingShow: PendingShow | null = null

  private visible = false
  private closing = false
  private closeReason: HideReason | null = null
  private closeTimer: ReturnType<typeof setTimeout> | null = null
  private pendingHideReason: HideReason | null = null
  private pinned = false
  /**
   * True while the panel was summoned by holding the shortcut (hold mode).
   * Such a panel lives until the shortcut is released: blur / clicks in other
   * apps must not hide it (the user is dragging between apps while holding).
   */
  private holdSummoned = false
  /** Physical state of the hold chord, pushed to the renderer. */
  private hotkeyHeld = false
  private lastShownAt = 0
  private ignoreMouse = false
  private quitting = false

  private suppressMovePersistUntil = 0
  private movePersistTimer: ReturnType<typeof setTimeout> | null = null
  /** Short grace period after a successful drop so the user sees the result. */
  private autoHideTimer: ReturnType<typeof setTimeout> | null = null
  private autoHideDeferredUntil = 0

  private resizeSession: ResizeSession | null = null
  private opacityFadeTimer: ReturnType<typeof setInterval> | null = null
  private cursorTimer: ReturnType<typeof setInterval> | null = null
  private cursorWarmTimer: ReturnType<typeof setTimeout> | null = null

  private readonly blockers: Record<DragBlockerKind, boolean> = {
    dragIn: false,
    dragOut: false,
    internalDrag: false
  }

  private ipcCleanup: Array<() => void> = []
  private screenCleanup: Array<() => void> = []

  constructor(
    configStore: ConfigStore,
    hotkey: HoldHotkeyController,
    nativePolling: NativePolling
  ) {
    this.configStore = configStore
    this.hotkey = hotkey
    this.nativePolling = nativePolling
    this.glassMode = resolveGlassMode()
    this.useWindowRegion = resolveWindowRegion()
    this.padding = resolvePadding()
    this.zorder = getNativeZOrder()

    if (this.glassMode === 'backdrop-glass') this.registerDisplayMediaHandler()
    this.createWindow()
    if (this.glassMode === 'backdrop-glass') {
      // Warm the source list so the first hotkey summon has no enumeration delay.
      void this.getCaptureSources().catch((error: unknown) => {
        log.debug('window', 'capture source prewarm failed', error)
      })
    }
    this.registerIpc()
    this.registerScreenListeners()

    if (process.env.MISTDOCK_SHOW_ON_START === '1') {
      this.pendingShow = { reason: 'debug', pinned: true }
    }
  }

  // -------------------------------------------------------------------------
  // Public API used by main / tray / hotkey callbacks
  // -------------------------------------------------------------------------

  getAppInfo(): AppInfo {
    const config = this.configStore.get()
    const status = this.hotkey.getStatus()
    return {
      appName: APP_NAME,
      version: APP_VERSION,
      platform: 'win32',
      hotkey: config.hotkey,
      hotkeyLabel: status.label || config.hotkey,
      holdThresholdMs: config.holdThresholdMs,
      holdMode: status.holdMode,
      pollingAvailable: status.pollingAvailable,
      pollingError: status.pollingError,
      hotkeyRegistered: status.registered,
      hotkeyError: status.lastError,
      glassMode: this.glassMode,
      appearance: { ...config.appearance },
      padding: this.padding
    }
  }

  showFromHotkey(): void {
    this.showWindow('hotkey')
  }

  /**
   * Called by the hotkey controller whenever the hold chord is pressed or
   * released. The renderer ignores the chord's own modifier keys (Shift in
   * Shift+Z, Ctrl in Ctrl+Shift+Space, …) as click modifiers while held, so
   * pressing a card while holding the shortcut starts a drag instead of a
   * range selection or an additive toggle.
   */
  setHotkeyHeld(held: boolean): void {
    if (this.hotkeyHeld === held) return
    this.hotkeyHeld = held
    log.debug('window', `hotkey chord ${held ? 'held' : 'released'}`)
    if (this.visible && this.win && !this.win.webContents.isDestroyed()) {
      this.sendWindowState()
    }
  }

  /**
   * Temporarily hides the hold shortcut's modifier keys from OLE drop targets
   * for one native drag-out, and restores them when the drag loop returns.
   */
  maskHotkeyModifiersForDragOut(): void {
    try {
      this.hotkey.beginDragOutMask()
    } catch (error) {
      log.warn('window', 'failed to mask hotkey modifiers for drag-out', error)
    }
  }

  restoreHotkeyModifiersAfterDragOut(): void {
    try {
      this.hotkey.endDragOutMask()
    } catch (error) {
      log.warn('window', 'failed to restore hotkey modifiers after drag-out', error)
    }
  }

  showFromTray(): void {
    this.showWindow('tray', { pinned: true })
  }

  showFromSecondInstance(): void {
    this.showWindow('second-instance', { pinned: true })
  }

  requestHide(reason: HideReason): void {
    const win = this.win
    if (!win || this.quitting) return
    const behavior = this.configStore.get().behavior

    if (reason === 'esc' && !behavior.hideOnEscape) return
    if (reason === 'blur' && !behavior.hideOnClickOutside) return

    if (!this.visible) {
      if (this.pendingShow && reason === 'hotkey') {
        this.pendingShow = null
        log.debug('window', 'pending hotkey show cancelled before renderer became ready')
      }
      return
    }

    if (reason === 'blur') {
      // Dev-only escape hatch for visual QA captures and automation.
      if (process.env.MISTDOCK_DISABLE_BLUR_HIDE === '1') return
      if (this.holdSummoned && !this.pinned) {
        // Hold-to-show: the user is interacting with another app (dragging
        // content in or out). The panel hides when the shortcut is released.
        log.debug('window', 'blur ignored: hold-summoned panel stays until shortcut release')
        return
      }
      if (this.closing) return
      if (this.hasBlockers()) {
        // Remember the blur (e.g. focus moved to the drop target during a
        // Phase 2 drag) and replay it once every blocker has cleared.
        this.pendingHideReason = reason
        log.debug('window', 'blur deferred: drag blocker active')
        return
      }
      if (Date.now() - this.lastShownAt < BLUR_GRACE_MS) return
    }

    if (reason === 'hotkey') {
      if (this.pinned) return
      if (this.hasBlockers()) {
        this.pendingHideReason = reason
        log.debug('window', 'hotkey release deferred: drag blocker active')
        return
      }
      if (this.isAutoHideDeferred()) {
        this.pendingHideReason = reason
        log.debug('window', 'hotkey release deferred: drop grace active')
        return
      }
      if (this.closing) return
      this.beginClose(reason)
      return
    }

    if (reason === 'unpin') {
      if (this.pinned) return
      if (this.hasBlockers()) {
        this.pendingHideReason = reason
        return
      }
      if (this.closing) return
      this.beginClose(reason)
      return
    }

    // User-initiated hide: Esc, close button, clicking outside while pinned.
    if (this.hasBlockers()) {
      this.pendingHideReason = reason
      this.hotkey.suppressCurrentHold()
      log.debug('window', `hide (${reason}) deferred: drag blocker active`)
      return
    }
    if (this.closing) return
    this.pinned = false
    this.hotkey.suppressCurrentHold()
    this.beginClose(reason)
  }

  togglePin(): boolean {
    if (!this.win || !this.visible || this.closing) return this.pinned
    this.pinned = !this.pinned
    if (this.pinned) {
      this.pendingHideReason = null
    }
    this.sendWindowState()
    log.info('window', `pin toggled -> ${this.pinned}`)
    if (!this.pinned && !this.hotkey.isHolding()) {
      this.requestHide('unpin')
    }
    return this.pinned
  }

  startResize(direction: ResizeDirection): void {
    if (!this.win || !this.win.isVisible() || this.closing || this.quitting) return
    if (!RESIZE_DIRECTIONS.includes(direction)) return
    this.finishResize('restart', true)

    const startWindow = this.win.getBounds()
    const startPanel = insetWindowToPanel(startWindow, this.padding)
    const startCursor = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(startCursor)
    const workArea = display.workArea
    const session: ResizeSession = {
      direction,
      startPanel,
      startCursor,
      workArea,
      startedAt: Date.now(),
      timer: setInterval(() => this.resizeTick(), RESIZE_TICK_MS)
    }
    this.resizeSession = session
    log.info(
      'window',
      `resize start dir=${direction} panel=${JSON.stringify(startPanel)} polling=${this.nativePolling.available}`
    )
  }

  finishResize(trigger: string, silent = false): void {
    const session = this.resizeSession
    if (!session) return
    clearInterval(session.timer)
    this.resizeSession = null
    if (silent) return
    const bounds = this.win?.getBounds()
    if (bounds) {
      const panel = insetWindowToPanel(bounds, this.padding)
      this.persistPanelBounds(panel)
      log.info('window', `resize end (${trigger}) panel=${JSON.stringify(panel)}`)
    }
  }

  setIgnoreMouse(ignore: boolean): void {
    if (!this.win || !this.visible || this.closing) return
    this.applyIgnoreMouse(ignore)
  }

  markRendererReady(): void {
    if (this.rendererReady) return
    this.rendererReady = true
    log.info('window', 'renderer ready')
    const pending = this.pendingShow
    this.pendingShow = null
    if (pending) this.showWindow(pending.reason, { pinned: pending.pinned })
  }

  /**
   * Phase 2: external drop hover / native drag-out / internal drag all defer
   * auto-hide until they finish.
   */
  setDragBlocker(kind: DragBlockerKind, active: boolean): void {
    if (this.blockers[kind] === active) return
    this.blockers[kind] = active
    if (active) {
      if (this.closing) {
        this.cancelPendingClose()
      }
      log.debug('window', `blocker ${kind} active`)
      // A drag hovering over a fullscreen browser can demote the panel; put
      // it back on top for the duration of the drag.
      if (kind === 'dragIn') this.reapplyAlwaysOnTop()
      return
    }
    log.debug('window', `blocker ${kind} cleared`)
    this.flushPendingHide('drag-blocker-cleared')
  }

  /**
   * Keeps the panel on screen for `ms` after a successful drop. A hotkey
   * release during the grace period is remembered and replayed when it ends;
   * explicit hide requests (Esc, close button) still act immediately.
   */
  deferAutoHide(ms: number): void {
    if (!this.win || !this.visible || this.closing || this.quitting) return
    if (!Number.isFinite(ms) || ms <= 0) return
    this.clearAutoHideDefer()
    this.autoHideDeferredUntil = Date.now() + ms
    log.debug('window', `auto-hide deferred for ${Math.round(ms)}ms`)
    this.autoHideTimer = setTimeout(() => {
      this.autoHideTimer = null
      this.autoHideDeferredUntil = 0
      this.flushPendingHide('drop-grace-elapsed')
    }, ms)
  }

  getBrowserWindow(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null
  }

  /** True while the panel is on screen or queued to appear. */
  isPanelVisible(): boolean {
    return this.visible || this.pendingShow !== null
  }

  sendToRenderer(channel: string, payload: unknown): void {
    const win = this.getBrowserWindow()
    if (!win || win.webContents.isDestroyed()) return
    win.webContents.send(channel, payload)
  }

  /** Re-asserts the top of the z-order after a native drag-out returns. */
  reassertTopmost(): void {
    const win = this.win
    if (!win || win.isDestroyed() || !this.visible || this.quitting) return
    this.reapplyAlwaysOnTop()
  }

  resetPlacement(): void {
    const cursor = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursor)
    const panel = centerPanelInWorkArea(DEFAULT_PANEL_WIDTH, DEFAULT_PANEL_HEIGHT, display.workArea)
    this.configStore.update((draft) => {
      draft.window.width = panel.width
      draft.window.height = panel.height
      draft.window.lastPanelBounds = null
      draft.window.displayBounds = {}
    })
    if (this.win && this.visible) {
      const bounds = expandPanelToWindow(panel, this.padding)
      this.suppressMovePersistUntil = Date.now() + MOVE_SUPPRESS_AFTER_PROGRAMMATIC_MS
      this.win.setBounds(bounds, false)
      this.refreshWindowRegion()
      this.lastShownAt = Date.now()
      log.info('window', `placement reset while visible panel=${JSON.stringify(panel)}`)
    } else {
      log.info('window', 'placement reset')
    }
  }

  /**
   * Phase 3: applies a panel size chosen in the settings panel immediately.
   * The panel keeps its center (clamped into its display's work area) when it
   * is visible; the resolved rect is persisted together with any extra config
   * changes in `mutate`, so subscribers see one atomic update.
   */
  applyPanelSize(width: number, height: number, mutate?: (draft: AppConfig) => void): void {
    const win = this.win && !this.win.isDestroyed() ? this.win : null
    const visible = !!win && this.visible && !this.closing
    const cursor = screen.getCursorScreenPoint()
    const current = visible && win ? insetWindowToPanel(win.getBounds(), this.padding) : null
    const display =
      (current ? this.lastDisplayFor(current) : null) ??
      this.lastDisplayFor(this.configStore.get().window.lastPanelBounds) ??
      screen.getDisplayNearestPoint(cursor)
    const workArea = display.workArea
    const size = clampPanelSize(width, height, workArea)
    const panel = current
      ? clampPanelIntoWorkArea(
          {
            x: Math.round(current.x + (current.width - size.width) / 2),
            y: Math.round(current.y + (current.height - size.height) / 2),
            width: size.width,
            height: size.height
          },
          workArea
        )
      : centerPanelInWorkArea(size.width, size.height, workArea)
    const key = this.displayKeyFor(panel)
    this.configStore.update((draft) => {
      if (mutate) mutate(draft)
      draft.window.width = panel.width
      draft.window.height = panel.height
      draft.window.lastPanelBounds = panel
      if (key) draft.window.displayBounds[key] = panel
    })
    if (visible && win) {
      const windowBounds = expandPanelToWindow(panel, this.padding)
      this.suppressMovePersistUntil = Date.now() + MOVE_SUPPRESS_AFTER_PROGRAMMATIC_MS
      win.setBounds(windowBounds, false)
      this.refreshWindowRegion()
      log.info('window', `panel resized from settings panel=${JSON.stringify(panel)}`)
    } else {
      log.info('window', `panel size stored from settings panel=${JSON.stringify(panel)}`)
    }
  }

  /** Re-applies appearance settings that affect the native window shape. */
  refreshAppearance(): void {
    this.refreshWindowRegion()
  }

  beginQuit(): void {
    this.quitting = true
    this.finishResize('quit', true)
    this.clearMovePersistTimer()
    this.clearCloseTimer()
    this.clearAutoHideDefer()
    this.clearDragBlockers()
    this.clearTopmostGuard()
    this.stopOpacityFade()
    this.stopCursorTracking()
    this.teardownDisplayMediaHandler()
    if (this.captureRefreshTimer) {
      clearTimeout(this.captureRefreshTimer)
      this.captureRefreshTimer = null
    }
    this.captureSources = null
    for (const cleanup of this.screenCleanup) cleanup()
    this.screenCleanup = []
    for (const cleanup of this.ipcCleanup) cleanup()
    this.ipcCleanup = []
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy()
    }
    this.win = null
  }

  // -------------------------------------------------------------------------
  // Window creation & glass appearance
  // -------------------------------------------------------------------------

  private createWindow(): void {
    const initial = this.computeInitialBounds()
    const options = this.buildWindowOptions(initial)
    const win = new BrowserWindow(options)
    this.win = win

    if (this.glassMode === 'backdrop-glass') {
      // The capture stream must never contain MistDock itself (it would
      // recursively show the panel). Electron wraps
      // SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE); it is re-asserted in
      // showWindow() as well because the effective affinity is reset while the
      // window is still hidden. If Windows refuses, fall back to the plain
      // translucent panel.
      win.setContentProtection(true)
      if (win.isContentProtected()) {
        this.captureExcluded = true
      } else {
        log.warn('window', 'window could not be excluded from capture; falling back to css-fallback glass')
        this.glassMode = 'css-fallback'
        this.teardownDisplayMediaHandler()
      }
    }

    win.setAlwaysOnTop(true)

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event, url) => {
      const current = win.webContents.getURL()
      if (url !== current) {
        event.preventDefault()
        log.warn('window', `blocked navigation to ${url}`)
      }
    })

    win.on('blur', () => {
      log.debug('window', 'blur event')
      this.requestHide('blur')
    })
    win.on('moved', () => {
      this.refreshWindowRegion()
      if (Date.now() < this.suppressMovePersistUntil) return
      this.scheduleMovePersist()
    })
    win.on('close', (event) => {
      if (!this.quitting) {
        event.preventDefault()
        this.requestHide('close')
      }
    })
    win.on('closed', () => {
      this.win = null
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      log.error('window', `renderer gone: ${details.reason} (exit ${details.exitCode})`)
      this.handleRendererGone()
    })
    win.webContents.on('did-fail-load', (_event, code, description, url) => {
      log.error('window', `renderer failed to load (${code} ${description}) ${url}`)
    })

    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) {
      void win.loadURL(devUrl)
    } else {
      void win.loadFile(path.join(__dirname, '../renderer/index.html'))
    }

    log.info(
      'window',
      `created glassMode=${this.glassMode} transparent=${this.glassMode !== 'native-acrylic'} padding=${this.padding} region=${this.useWindowRegion} bounds=${JSON.stringify(initial)}`
    )
  }

  private buildWindowOptions(initial: Rect): BrowserWindowConstructorOptions {
    const useNativeAcrylic = this.glassMode === 'native-acrylic'
    const useAcrylic = this.glassMode === 'transparent-acrylic' || useNativeAcrylic
    const iconPath = path.join(__dirname, '../../resources/icon.png')

    const options: BrowserWindowConstructorOptions = {
      x: initial.x,
      y: initial.y,
      width: initial.width,
      height: initial.height,
      show: false,
      title: APP_NAME,
      frame: false,
      transparent: !useNativeAcrylic,
      backgroundColor: '#00000000',
      hasShadow: useNativeAcrylic,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      // DWM corner rounding only matters for the Acrylic modes; the backdrop
      // glass window is transparent and relies on CSS rounded corners.
      roundedCorners: useAcrylic,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        spellcheck: false,
        webSecurity: true
      }
    }

    if (existsSync(iconPath)) options.icon = iconPath
    if (useAcrylic) options.backgroundMaterial = 'acrylic'
    return options
  }

  /**
   * Backdrop-glass mode: lets the renderer's `getDisplayMedia()` call through
   * with the screen that currently holds the panel. The window is excluded
   * from capture, so the stream shows the desktop behind it.
   */
  private registerDisplayMediaHandler(): void {
    try {
      session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
        void this.pickCaptureSource()
          .then((source) => callback(source ? { video: source } : null))
          .catch((error: unknown) => {
            log.warn('window', 'display media request failed', error)
            callback(null)
          })
      })
      this.displayMediaHandlerActive = true
    } catch (error) {
      log.warn('window', 'could not register display media handler; using css-fallback glass', error)
      this.glassMode = 'css-fallback'
    }
  }

  private teardownDisplayMediaHandler(): void {
    if (!this.displayMediaHandlerActive) return
    this.displayMediaHandlerActive = false
    try {
      session.defaultSession.setDisplayMediaRequestHandler(null)
    } catch {
      // Session may already be shutting down.
    }
  }

  private async getCaptureSources(): Promise<DesktopCapturerSource[]> {
    if (this.captureSources) return this.captureSources
    if (this.captureSourcesPromise) return this.captureSourcesPromise
    const startedAt = Date.now()
    const pending = desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        this.captureSources = sources
        log.debug(
          'window',
          `capture sources=${sources.length} [${sources.map((s) => s.display_id).join(',')}] in ${Date.now() - startedAt}ms`
        )
        return sources
      })
      .finally(() => {
        if (this.captureSourcesPromise === pending) this.captureSourcesPromise = null
      })
    this.captureSourcesPromise = pending
    return pending
  }

  /** Re-enumerates screen sources after a display change (debounced). */
  private invalidateCaptureSources(): void {
    if (this.glassMode !== 'backdrop-glass') return
    this.captureSources = null
    if (this.captureRefreshTimer) clearTimeout(this.captureRefreshTimer)
    this.captureRefreshTimer = setTimeout(() => {
      this.captureRefreshTimer = null
      if (this.quitting) return
      void this.getCaptureSources().catch((error: unknown) => {
        log.debug('window', 'capture source refresh failed', error)
      })
    }, 400)
  }

  private async pickCaptureSource(): Promise<DesktopCapturerSource | null> {
    const win = this.win
    if (!win || win.isDestroyed()) return null
    const target = screen.getDisplayMatching(win.getBounds())
    const displays = screen.getAllDisplays()
    const sources = await this.getCaptureSources()
    const byDisplayId = sources.find(
      (source) => source.display_id && source.display_id === String(target.id)
    )
    if (byDisplayId) return byDisplayId
    const index = displays.findIndex((display) => display.id === target.id)
    if (index >= 0 && sources[index]) return sources[index]
    return sources.length === 1 ? sources[0] : null
  }

  private getBackdropInfo(): BackdropInfo | null {
    const win = this.win
    if (!win || win.isDestroyed()) return null
    const windowBounds = win.getBounds()
    const display = screen.getDisplayMatching(windowBounds)
    return {
      windowBounds,
      displayBounds: display.bounds,
      displayId: display.id,
      scaleFactor: display.scaleFactor,
      available: this.captureExcluded
    }
  }

  private sendBackdropInfo(): void {
    if (this.glassMode !== 'backdrop-glass') return
    const info = this.getBackdropInfo()
    if (info) this.sendToRenderer(IPC_CHANNELS.windowBackdropChanged, info)
  }

  /**
   * The OS screen capture always composites the mouse cursor into the frames
   * (Electron/Chromium offer no way to turn that off). While the cursor is
   * over the panel the renderer masks it with a small blurred lens, so it
   * needs the cursor position even when no DOM mouse events arrive (e.g.
   * right after showing under a resting cursor, or during an OLE file drag).
   */
  private startCursorTracking(): void {
    if (this.glassMode !== 'backdrop-glass') return
    this.stopCursorTracking()
    let lastX = Number.NaN
    let lastY = Number.NaN
    const push = (): void => {
      try {
        const point = screen.getCursorScreenPoint()
        // Push on change only: a resting cursor costs nothing.
        if (point.x === lastX && point.y === lastY) return
        lastX = point.x
        lastY = point.y
        this.sendToRenderer(IPC_CHANNELS.windowCursor, { x: point.x, y: point.y })
      } catch {
        // Cursor polling is best-effort.
      }
    }
    push()
    this.cursorTimer = setInterval(push, CURSOR_TRACK_MS)
    // The renderer subscribes to cursor pushes only after the panel mounts;
    // repeat the initial position once so a resting cursor is covered too.
    this.cursorWarmTimer = setTimeout(() => {
      this.cursorWarmTimer = null
      lastX = Number.NaN
      lastY = Number.NaN
      push()
    }, 140)
  }

  private stopCursorTracking(): void {
    if (this.cursorTimer) {
      clearInterval(this.cursorTimer)
      this.cursorTimer = null
    }
    if (this.cursorWarmTimer) {
      clearTimeout(this.cursorWarmTimer)
      this.cursorWarmTimer = null
    }
  }

  private reapplyAlwaysOnTop(): void {
    const win = this.win
    if (!win) return
    // Window shown while a fullscreen app holds the foreground: make sure
    // the native topmost bit is really set (a direct SetWindowPos without
    // activation). If the window is already topmost, leave it alone —
    // re-issuing the calls in that state can make Windows drop the flag.
    let hwnd: bigint | null = null
    try {
      hwnd = readHwnd(win.getNativeWindowHandle())
    } catch {
      hwnd = null
    }
    if (hwnd !== null && this.zorder.isTopmost(hwnd)) return
    // Never toggle `setAlwaysOnTop(false)` first: false → true on a window
    // that is shown inactively leaves it non-topmost on Windows 11.
    win.setAlwaysOnTop(true)
    win.moveTop()
    if (hwnd !== null) {
      const ok = this.zorder.raise(hwnd)
      log.debug(
        'window',
        `topmost reapplied hwnd=${hwnd.toString(16)} ok=${ok} topmost=${this.zorder.isTopmost(hwnd)} electron=${win.isAlwaysOnTop()}`
      )
    }
  }

  /**
   * Keeps the panel above fullscreen drop targets for the whole native
   * drag-out: `startDrag()` blocks the main thread in the OLE loop, so the
   * topmost flag is maintained from a worker thread until `endTopmostGuard()`.
   */
  beginTopmostGuard(): void {
    const win = this.win
    if (!win || win.isDestroyed() || this.quitting) return
    if (!this.visible || this.closing) return
    this.reapplyAlwaysOnTop()
    try {
      const started = this.zorder.startGuard(readHwnd(win.getNativeWindowHandle()), {
        intervalMs: 80,
        maxMs: DRAG_GUARD_MAX_MS
      })
      if (!started) log.debug('window', 'topmost guard unavailable; relying on reassert after drag')
    } catch (error) {
      log.debug('window', `topmost guard failed to start: ${String(error)}`)
    }
  }

  endTopmostGuard(): void {
    this.zorder.stopGuard()
  }

  // -------------------------------------------------------------------------
  // Show / hide state machine
  // -------------------------------------------------------------------------

  private showWindow(reason: ShowReason, options?: { pinned?: boolean }): void {
    const win = this.win
    if (!win || this.quitting) return

    const pinRequest =
      options?.pinned ?? (reason === 'tray' || reason === 'second-instance' || reason === 'debug')

    if (!this.rendererReady) {
      this.pendingShow = {
        reason,
        pinned: pinRequest || (this.pendingShow?.pinned ?? false)
      }
      log.debug('window', `renderer not ready; queued show (${reason})`)
      return
    }

    if (this.closing) {
      this.cancelPendingClose()
      if (this.visible && win.isVisible()) {
        if (pinRequest) this.setPinned(true)
        if (reason !== 'hotkey') this.focusWindow()
        log.info('window', `show (${reason}) cancelled pending close`)
        return
      }
    }

    if (this.visible && win.isVisible()) {
      if (pinRequest) this.setPinned(true)
      if (reason !== 'hotkey') this.focusWindow()
      return
    }

    const { windowBounds, panel } = this.resolveShowBounds()
    this.pinned = pinRequest
    this.pendingHideReason = null
    this.clearAutoHideDefer()
    this.applyIgnoreMouse(false)
    this.suppressMovePersistUntil = Date.now() + MOVE_SUPPRESS_AFTER_PROGRAMMATIC_MS
    win.setBounds(windowBounds, false)
    this.refreshWindowRegion()

    this.visible = true
    this.lastShownAt = Date.now()

    const status = this.hotkey.getStatus()
    this.holdSummoned = reason === 'hotkey' && status.holdMode === 'hold'
    const payload: ShowPayload = {
      pinned: this.pinned,
      reason,
      hotkeyLabel: status.label || this.configStore.get().hotkey,
      holdMode: status.holdMode,
      thresholdMs: this.configStore.get().holdThresholdMs,
      hotkeyHeld: this.hotkeyHeld
    }
    const fade = this.canFadeWindow()
    if (fade) {
      this.stopOpacityFade()
      try {
        win.setOpacity(0)
      } catch {
        // Treated as "no fade" below.
      }
    }

    // Hold-summoned panels are activated on show so Windows keeps them in the
    // topmost band above fullscreen apps; while the shortcut is held, blur no
    // longer hides them (see requestHide), so the first mousedown on the source
    // app does not dismiss the panel before a drag-in reaches it.
    if (this.configStore.get().behavior.activateOnShow) {
      win.show()
      win.focus()
    } else {
      win.showInactive()
    }
    if (this.glassMode === 'backdrop-glass') {
      // Re-assert after the window becomes visible: the capture exclusion must
      // be active before the renderer requests its backdrop stream below.
      win.setContentProtection(true)
    }
    this.reapplyAlwaysOnTop()
    this.refreshWindowRegion()
    // The panel only mounts (and starts its backdrop capture) once it is on
    // screen and excluded from capture, so the very first frames cannot
    // contain MistDock itself.
    win.webContents.send(IPC_CHANNELS.uiShow, payload)
    this.startCursorTracking()
    if (fade) {
      // While the window is fully transparent (opacity 0 → 1) Windows ignores
      // the topmost request over a foreground fullscreen app, so try again as
      // soon as it is fully opaque. No-op when it is already topmost.
      this.fadeWindow(0, 1, WINDOW_FADE_IN_MS, easeOutCubic, () => {
        if (!this.visible || this.closing || this.quitting) return
        this.reapplyAlwaysOnTop()
      })
    }

    log.info(
      'window',
      `shown reason=${reason} pinned=${this.pinned} panel=${JSON.stringify(panel)} window=${JSON.stringify(windowBounds)}`
    )
  }

  private beginClose(reason: HideReason): void {
    const win = this.win
    if (!win || !this.visible || this.closing) return
    // A hide that arrives mid-resize ends the gesture now and keeps whatever
    // size the user had dragged to instead of discarding it in finishClose.
    this.finishResize('hide')
    this.clearAutoHideDefer()
    this.closing = true
    this.closeReason = reason
    this.pendingHideReason = null
    win.webContents.send(IPC_CHANNELS.uiHide)
    this.fadeWindow(1, 0, WINDOW_FADE_OUT_MS, easeInOutSine)
    this.clearCloseTimer()
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null
      this.finishClose('timeout')
    }, CLOSE_ANIMATION_FALLBACK_MS)
    log.debug('window', `close requested (${reason})`)
  }

  private finishClose(via: 'renderer' | 'timeout'): void {
    const win = this.win
    if (!win || !this.closing) return
    const reason = this.closeReason ?? 'close'
    this.clearCloseTimer()
    this.clearAutoHideDefer()
    this.finishResize('hide', true)
    this.clearDragBlockers()
    this.clearTopmostGuard()
    this.closing = false
    this.closeReason = null
    this.visible = false
    this.pinned = false
    this.holdSummoned = false
    this.pendingHideReason = null
    this.applyIgnoreMouse(false)
    this.stopOpacityFade()
    this.stopCursorTracking()
    win.hide()
    try {
      win.setOpacity(1)
    } catch {
      // Opacity animation is best-effort; never block hiding.
    }
    this.hotkey.notifyWindowHidden()
    log.info('window', `hidden reason=${reason} via=${via}`)
  }

  private cancelPendingClose(): void {
    if (!this.closing) return
    this.clearCloseTimer()
    this.closing = false
    this.closeReason = null
    this.lastShownAt = Date.now()
    this.fadeWindowToOpaque()
    this.win?.webContents.send(IPC_CHANNELS.uiCancelHide)
    log.debug('window', 'pending close cancelled')
  }

  /**
   * The renderer crashed or was killed. A dead renderer cannot run the exit
   * animation, Esc handler, or close button, so hide the window immediately
   * and bring the renderer back; it re-announces itself via `window.ready`.
   */
  private handleRendererGone(): void {
    const win = this.win
    if (!win || win.isDestroyed() || this.quitting) return
    this.clearCloseTimer()
    this.clearMovePersistTimer()
    this.clearAutoHideDefer()
    this.clearDragBlockers()
    this.finishResize('crash', true)
    this.closing = false
    this.closeReason = null
    this.visible = false
    this.pinned = false
    this.holdSummoned = false
    this.pendingHideReason = null
    this.applyIgnoreMouse(false)
    this.stopOpacityFade()
    this.stopCursorTracking()
    try {
      win.hide()
      win.setOpacity(1)
    } catch {
      // Best effort; the window may already be tearing down.
    }
    this.hotkey.notifyWindowHidden()
    this.rendererReady = false
    log.warn('window', 'hidden after renderer crash; reloading renderer')
    setTimeout(() => {
      const current = this.win
      if (!current || current.isDestroyed() || this.quitting) return
      try {
        current.webContents.reload()
      } catch (error) {
        log.error('window', 'failed to reload renderer after crash', error)
      }
    }, 200)
  }

  /**
   * Transparent Windows windows are layered, so the whole HWND (including the
   * DWM Acrylic backdrop) can be faded. This keeps the native material from
   * popping in at full strength before the renderer's spring finishes.
   */
  private canFadeWindow(): boolean {
    if (this.glassMode === 'native-acrylic') return false
    return process.env.MISTDOCK_WINDOW_FADE !== '0'
  }

  private fadeWindow(
    from: number,
    to: number,
    durationMs: number,
    ease: (t: number) => number,
    onDone?: () => void
  ): void {
    this.stopOpacityFade()
    const win = this.win
    if (!win || win.isDestroyed() || !this.canFadeWindow()) {
      onDone?.()
      return
    }
    try {
      win.setOpacity(from)
    } catch (error) {
      log.debug('window', 'setOpacity unavailable', error)
      onDone?.()
      return
    }
    const startedAt = Date.now()
    this.opacityFadeTimer = setInterval(() => {
      const current = this.win
      if (!current || current.isDestroyed()) {
        this.stopOpacityFade()
        return
      }
      const progress = Math.min(1, (Date.now() - startedAt) / durationMs)
      try {
        current.setOpacity(from + (to - from) * ease(progress))
      } catch {
        this.stopOpacityFade()
        return
      }
      if (progress >= 1) {
        this.stopOpacityFade()
        onDone?.()
      }
    }, WINDOW_FADE_TICK_MS)
  }

  private fadeWindowToOpaque(): void {
    this.stopOpacityFade()
    const win = this.win
    if (!win || win.isDestroyed()) return
    try {
      win.setOpacity(1)
    } catch {
      // Best effort.
    }
  }

  private stopOpacityFade(): void {
    if (this.opacityFadeTimer) {
      clearInterval(this.opacityFadeTimer)
      this.opacityFadeTimer = null
    }
  }

  private clearCloseTimer(): void {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer)
      this.closeTimer = null
    }
  }

  private setPinned(value: boolean): void {
    if (this.pinned === value) return
    this.pinned = value
    if (value) this.pendingHideReason = null
    this.sendWindowState()
  }

  private sendWindowState(): void {
    const win = this.win
    if (!win || win.webContents.isDestroyed()) return
    const status = this.hotkey.getStatus()
    const state: WindowStatePayload = {
      pinned: this.pinned,
      holdMode: status.holdMode,
      hotkeyLabel: status.label || this.configStore.get().hotkey,
      hotkeyHeld: this.hotkeyHeld
    }
    win.webContents.send(IPC_CHANNELS.windowState, state)
  }

  private focusWindow(): void {
    const win = this.win
    if (!win) return
    win.show()
    win.focus()
    this.reapplyAlwaysOnTop()
    this.lastShownAt = Date.now()
  }

  private hasBlockers(): boolean {
    return this.blockers.dragIn || this.blockers.dragOut || this.blockers.internalDrag
  }

  private clearDragBlockers(): void {
    const had = this.hasBlockers()
    this.blockers.dragIn = false
    this.blockers.dragOut = false
    this.blockers.internalDrag = false
    if (had) log.debug('window', 'drag blockers cleared')
  }

  private clearTopmostGuard(): void {
    this.zorder.stopGuard()
  }

  private isAutoHideDeferred(): boolean {
    return this.autoHideTimer !== null && Date.now() < this.autoHideDeferredUntil
  }

  private clearAutoHideDefer(): void {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer)
      this.autoHideTimer = null
    }
    this.autoHideDeferredUntil = 0
  }

  private flushPendingHide(trigger: string): void {
    if (this.hasBlockers() || this.isAutoHideDeferred()) return
    if (!this.pendingHideReason || !this.visible || this.pinned || this.closing) return
    const reason = this.pendingHideReason
    this.pendingHideReason = null
    log.debug('window', `replaying deferred hide (${reason}) after ${trigger}`)
    this.beginClose(reason)
  }

  private applyIgnoreMouse(ignore: boolean): void {
    if (this.ignoreMouse === ignore) return
    this.ignoreMouse = ignore
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (ignore) {
      win.setIgnoreMouseEvents(true, { forward: true })
    } else {
      win.setIgnoreMouseEvents(false)
    }
    log.debug('window', `ignore mouse -> ${ignore}`)
  }

  // -------------------------------------------------------------------------
  // Geometry & persistence
  // -------------------------------------------------------------------------

  private computeInitialBounds(): Rect {
    const config = this.configStore.get().window
    let workArea: Rect
    try {
      const cursor = screen.getCursorScreenPoint()
      workArea = screen.getDisplayNearestPoint(cursor).workArea
    } catch {
      workArea = { x: 0, y: 0, width: 1280, height: 800 }
    }
    const panel = centerPanelInWorkArea(config.width, config.height, workArea)
    return expandPanelToWindow(panel, this.padding)
  }

  private lastDisplayFor(rect: Rect | null): Display | null {
    if (!rect) return null
    const center = {
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2)
    }
    try {
      return screen.getDisplayNearestPoint(center)
    } catch {
      return null
    }
  }

  private resolveShowBounds(): { panel: Rect; windowBounds: Rect } {
    const windowConfig = this.configStore.get().window
    const cursor = screen.getCursorScreenPoint()
    const cursorDisplay = screen.getDisplayNearestPoint(cursor)
    const lastDisplay = this.lastDisplayFor(windowConfig.lastPanelBounds)

    // "cursor" mode remembers a position per display; "last" mode always uses
    // the most recent position regardless of where the cursor is.
    const perDisplay =
      windowConfig.positionMode === 'cursor'
        ? windowConfig.displayBounds[String(cursorDisplay.id)] ?? null
        : null

    const panel = computeShowPanelBounds({
      width: windowConfig.width,
      height: windowConfig.height,
      positionMode: windowConfig.positionMode,
      lastPanelBounds: perDisplay ?? windowConfig.lastPanelBounds,
      cursorWorkArea: cursorDisplay.workArea,
      lastWorkArea: lastDisplay?.workArea ?? null
    })
    return { panel, windowBounds: expandPanelToWindow(panel, this.padding) }
  }

  /** Key of the display that contains the rect's center, or null if unknown. */
  private displayKeyFor(rect: Rect): string | null {
    const display = this.lastDisplayFor(rect)
    return display ? String(display.id) : null
  }

  private persistPanelBounds(panel: Rect): void {
    const saved: Rect = {
      x: Math.round(panel.x),
      y: Math.round(panel.y),
      width: Math.round(panel.width),
      height: Math.round(panel.height)
    }
    const key = this.displayKeyFor(saved)
    this.configStore.update((draft) => {
      draft.window.width = saved.width
      draft.window.height = saved.height
      draft.window.lastPanelBounds = saved
      if (key) draft.window.displayBounds[key] = saved
    })
  }

  private scheduleMovePersist(): void {
    this.clearMovePersistTimer()
    this.movePersistTimer = setTimeout(() => {
      this.movePersistTimer = null
      const win = this.win
      if (!win || this.quitting) return
      if (Date.now() < this.suppressMovePersistUntil) return
      const windowBounds = win.getBounds()
      const panel = insetWindowToPanel(windowBounds, this.padding)
      // A move never changes the intended size; the OS may round the window
      // rect by a physical pixel at fractional DPI scales, so keep the
      // persisted width/height and only update the position.
      const config = this.configStore.get().window
      const saved: Rect = {
        x: Math.round(panel.x),
        y: Math.round(panel.y),
        width: config.width,
        height: config.height
      }
      const key = this.displayKeyFor(saved)
      this.configStore.update((draft) => {
        draft.window.lastPanelBounds = saved
        if (key) draft.window.displayBounds[key] = saved
      })
      log.debug('window', `moved; saved panel=${JSON.stringify(saved)}`)
    }, MOVE_PERSIST_DEBOUNCE_MS)
  }

  private clearMovePersistTimer(): void {
    if (this.movePersistTimer) {
      clearTimeout(this.movePersistTimer)
      this.movePersistTimer = null
    }
  }

  private resizeTick(): void {
    const session = this.resizeSession
    const win = this.win
    if (!session || !win) return

    if (Date.now() - session.startedAt > RESIZE_TIMEOUT_MS) {
      this.finishResize('timeout')
      return
    }

    if (this.nativePolling.available) {
      let down = true
      try {
        down = this.nativePolling.isLeftMouseDown()
      } catch (error) {
        log.warn('window', 'mouse button polling failed during resize; relying on renderer pointerup', error)
      }
      if (!down) {
        this.finishResize('mouseup')
        return
      }
    }

    const cursor = screen.getCursorScreenPoint()
    const next = computeResizeBounds({
      startPanel: session.startPanel,
      startCursor: session.startCursor,
      currentCursor: cursor,
      direction: session.direction,
      workArea: session.workArea,
      padding: this.padding
    })
    if (rectsEqual(next, win.getBounds())) return
    this.suppressMovePersistUntil = Date.now() + 120
    win.setBounds(next, false)
    this.refreshWindowRegion()
  }

  private refreshWindowRegion(): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (this.useWindowRegion) {
      applyRoundWindowRegion(win, this.configStore.get().appearance.radius)
    }
    // The backdrop capture maps the display frame onto the panel; keep the
    // renderer's placement in sync after show / move / resize / DPI changes.
    this.sendBackdropInfo()
  }

  // -------------------------------------------------------------------------
  // IPC
  // -------------------------------------------------------------------------

  isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    return !!this.win && !this.win.isDestroyed() && event.sender === this.win.webContents
  }

  private onChannel(
    channel: string,
    listener: (event: IpcMainEvent, ...args: unknown[]) => void
  ): void {
    ipcMain.on(channel, listener)
    this.ipcCleanup.push(() => ipcMain.removeListener(channel, listener))
  }

  private handleChannel(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  ): void {
    ipcMain.handle(channel, handler)
    this.ipcCleanup.push(() => ipcMain.removeHandler(channel))
  }

  private registerIpc(): void {
    this.handleChannel(IPC_CHANNELS.appGetInfo, (event) => {
      if (!this.isTrustedSender(event)) return null
      return this.getAppInfo()
    })

    this.handleChannel(IPC_CHANNELS.windowTogglePin, (event) => {
      if (!this.isTrustedSender(event)) return this.pinned
      return this.togglePin()
    })

    this.onChannel(IPC_CHANNELS.windowReady, (event) => {
      if (!this.isTrustedSender(event)) return
      this.markRendererReady()
    })

    this.onChannel(IPC_CHANNELS.windowRequestHide, (event, reason) => {
      if (!this.isTrustedSender(event)) return
      if (reason === 'esc' || reason === 'close') {
        this.requestHide(reason)
      }
    })

    this.onChannel(IPC_CHANNELS.windowResizeStart, (event, direction) => {
      if (!this.isTrustedSender(event)) return
      if (typeof direction !== 'string') return
      if (!RESIZE_DIRECTIONS.includes(direction as ResizeDirection)) return
      this.startResize(direction as ResizeDirection)
    })

    this.onChannel(IPC_CHANNELS.windowResizeEnd, (event) => {
      if (!this.isTrustedSender(event)) return
      this.finishResize('renderer')
    })

    this.onChannel(IPC_CHANNELS.windowCloseComplete, (event) => {
      if (!this.isTrustedSender(event)) return
      this.finishClose('renderer')
    })

    this.onChannel(IPC_CHANNELS.windowSetIgnoreMouse, (event, ignore) => {
      if (!this.isTrustedSender(event)) return
      if (typeof ignore !== 'boolean') return
      this.setIgnoreMouse(ignore)
    })

    this.handleChannel(IPC_CHANNELS.windowBackdropInfo, (event) => {
      if (!this.isTrustedSender(event)) return null
      return this.getBackdropInfo()
    })

    this.onChannel(IPC_CHANNELS.rendererLog, (event, level, message) => {
      if (!this.isTrustedSender(event)) return
      if (typeof message !== 'string') return
      const text = message.slice(0, 2000)
      if (level === 'error') log.error('renderer', text)
      else if (level === 'warn') log.warn('renderer', text)
      else log.info('renderer', text)
    })
  }

  // -------------------------------------------------------------------------
  // Display changes
  // -------------------------------------------------------------------------

  private registerScreenListeners(): void {
    const handleDisplayChange = (): void => {
      this.invalidateCaptureSources()
      if (!this.win || !this.visible || this.quitting) return
      const bounds = this.win.getBounds()
      const onAnyDisplay = screen.getAllDisplays().some((display) => {
        const overlap = intersectionSize(bounds, display.workArea)
        return overlap.width >= 80 && overlap.height >= 80
      })
      if (onAnyDisplay) return
      const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const panel = centerPanelInWorkArea(
        this.configStore.get().window.width,
        this.configStore.get().window.height,
        cursorDisplay.workArea
      )
      const next = expandPanelToWindow(panel, this.padding)
      this.suppressMovePersistUntil = Date.now() + MOVE_SUPPRESS_AFTER_PROGRAMMATIC_MS
      this.win.setBounds(next, false)
      this.refreshWindowRegion()
      log.info('window', `display changed; recentered panel=${JSON.stringify(panel)}`)
    }

    screen.on('display-removed', handleDisplayChange)
    screen.on('display-metrics-changed', handleDisplayChange)
    // DPI / resolution changes invalidate the physical-pixel rounded region.
    const handleMetricsChanged = (): void => {
      if (!this.win || this.win.isDestroyed() || this.quitting) return
      this.refreshWindowRegion()
      this.invalidateCaptureSources()
    }
    screen.on('display-metrics-changed', handleMetricsChanged)
    this.screenCleanup.push(() => {
      screen.removeListener('display-removed', handleDisplayChange)
      screen.removeListener('display-metrics-changed', handleDisplayChange)
      screen.removeListener('display-metrics-changed', handleMetricsChanged)
    })
  }
}
