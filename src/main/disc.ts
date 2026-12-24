import { BrowserWindow, ipcMain, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { IPC_CHANNELS } from '@shared/constants'
import {
  DISC_WINDOW_SIZE,
  type DiscFlipPayload,
  type DiscStatePayload
} from '@shared/disc'
import type { AddDroppedResult } from '@shared/library'
import type { RendererLogLevel } from '@shared/api'
import { DiscGesture, type DiscEndReason } from './discGesture'
import { log } from './logger'
import { createForegroundProbe } from './native/foreground'
import { InputHook } from './native/inputHook'
import type { ConfigStore } from './config'
import type { LibraryService } from './library/service'
import type { WindowManager } from './window'

/** Deadline polling interval while a gesture is active. */
const TICK_MS = 100

export interface DiscControllerDeps {
  configStore: ConfigStore
  windowManager: WindowManager
  library: LibraryService
}

/**
 * Owns the quick-collect overlay: a transparent, never-focused 600×600 window
 * parked at the cursor during a Space + drag in Explorer, plus the global
 * input hook that turns Space / wheel / Tab / Esc into gesture events.
 *
 * Security: the overlay is a separate webContents from the main panel, so its
 * IPC channels are guarded by `isFromDisc` instead of `windowManager.isTrustedSender`.
 */
export class DiscController {
  private readonly windowManager: WindowManager
  private readonly library: LibraryService
  private readonly gesture: DiscGesture
  private readonly inputHook: InputHook
  private readonly foreground = createForegroundProbe()

  private win: BrowserWindow | null = null
  private loaded = false
  private hookStarted = false
  /** `behavior.quickCollect`: while false the input hook is not running and nothing arms. */
  private enabled = false
  private disposed = false
  private unsubscribeConfig: (() => void) | null = null
  /** State payload to deliver once the renderer has finished loading. */
  private pendingReset: DiscStatePayload | null = null
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private ipcCleanup: Array<() => void> = []

  constructor(deps: DiscControllerDeps) {
    this.windowManager = deps.windowManager
    this.library = deps.library
    this.enabled = deps.configStore.get().behavior.quickCollect !== false
    this.gesture = new DiscGesture(
      {
        onArm: (x, y) => this.handleArm(x, y),
        onFollow: (x, y) => this.handleFollow(x, y),
        onEnd: (reason) => this.handleEnd(reason),
        onFlip: (delta) => this.handleFlip(delta)
      },
      { canArm: () => this.canArm() }
    )
    this.inputHook = new InputHook({
      onSpaceDown: () =>
        this.onInput(() => {
          log.debug('disc', 'input space down')
          this.gesture.keySpaceDown()
        }),
      onSpaceUp: () =>
        this.onInput(() => {
          log.debug('disc', 'input space up')
          this.gesture.keySpaceUp()
        }),
      onLeftDown: (x, y) => this.onInput(() => this.gesture.mouseDown(x, y)),
      onLeftUp: (x, y) => this.onInput(() => this.gesture.mouseUp(x, y)),
      onMouseMove: (x, y) => this.onInput(() => this.gesture.mouseMove(x, y)),
      onTab: (shift) =>
        this.onInput(() => {
          log.debug('disc', `input tab shift=${shift}`)
          this.gesture.tabKey(shift)
        }),
      onEscape: () =>
        this.onInput(() => {
          log.debug('disc', 'input escape')
          this.gesture.escape()
        }),
      onWheel: (rotation) =>
        this.onInput(() => {
          log.debug('disc', `input wheel rotation=${rotation}`)
          this.gesture.wheel(rotation)
        })
    })

    this.createWindow()
    this.registerIpc()
    if (this.enabled) this.startHook()
    else log.info('disc', 'quick-collect is disabled in the settings; global input hook not started')
    this.unsubscribeConfig = deps.configStore.subscribe((config) => {
      this.setEnabled(config.behavior.quickCollect !== false)
    })
  }

  /**
   * Applies `behavior.quickCollect` at runtime. Disabling cancels a gesture in
   * flight, hides the overlay and stops the global hook (no keyboard / mouse
   * listening while the feature is off); enabling starts the hook again.
   */
  setEnabled(enabled: boolean): void {
    if (this.disposed || enabled === this.enabled) return
    this.enabled = enabled
    if (!enabled) {
      if (this.gesture.isActive()) {
        this.gesture.reset()
        this.handleEnd('disabled')
      } else {
        this.stopTicker()
      }
      this.inputHook.stop()
      this.hookStarted = false
      log.info('disc', 'quick-collect disabled: global input hook stopped')
      return
    }
    log.info('disc', 'quick-collect enabled')
    this.startHook()
  }

  private startHook(): void {
    if (this.disposed || this.hookStarted) return
    const status = this.inputHook.start()
    this.hookStarted = status.started
    if (status.started) {
      log.info('disc', `quick-collect ready (foreground probe ${this.foreground.available ? 'ok' : 'unavailable'})`)
    } else {
      log.warn('disc', `quick-collect unavailable: ${status.error ?? 'input hook failed to start'}`)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeConfig?.()
    this.unsubscribeConfig = null
    this.stopTicker()
    this.gesture.reset()
    this.inputHook.stop()
    for (const cleanup of this.ipcCleanup) cleanup()
    this.ipcCleanup = []
    const win = this.win
    this.win = null
    this.loaded = false
    this.pendingReset = null
    if (win && !win.isDestroyed()) {
      try {
        win.destroy()
      } catch {
        // Already gone.
      }
    }
    log.info('disc', 'disposed')
  }

  // ---------------------------------------------------------------------------
  // Gesture wiring
  // ---------------------------------------------------------------------------

  private canArm(): boolean {
    if (this.disposed || !this.enabled || !this.hookStarted) return false
    if (this.windowManager.isPanelVisible()) return false
    return this.foreground.isShellForeground()
  }

  private onInput(action: () => void): void {
    if (this.disposed) return
    try {
      action()
    } catch (error) {
      log.error('disc', 'gesture handler failed', error)
    }
    this.syncTicker()
  }

  /** Polls the gesture's deadlines while it is active; stops when idle. */
  private syncTicker(): void {
    if (this.disposed) return
    this.gesture.tick()
    if (this.gesture.isActive()) this.ensureTicker()
    else this.stopTicker()
  }

  private ensureTicker(): void {
    if (this.tickTimer) return
    this.tickTimer = setInterval(() => {
      if (this.disposed) return
      try {
        this.gesture.tick()
      } catch (error) {
        log.error('disc', 'gesture tick failed', error)
      }
      if (!this.gesture.isActive()) this.stopTicker()
    }, TICK_MS)
  }

  private stopTicker(): void {
    if (!this.tickTimer) return
    clearInterval(this.tickTimer)
    this.tickTimer = null
  }

  private handleArm(px: number, py: number): void {
    if (this.disposed) return
    if (!this.win || this.win.isDestroyed()) this.createWindow()
    const win = this.win
    if (!win) return
    const dip = screen.screenToDipPoint({ x: Math.round(px), y: Math.round(py) })
    const bounds = this.centeredBounds(dip.x, dip.y)
    win.setBounds(bounds)
    win.setAlwaysOnTop(true, 'screen-saver')
    const state = this.safeState()
    this.pendingReset = state
    // Clear the previous gesture's visuals before the window appears.
    if (this.loaded) this.flushReset()
    win.showInactive()
    log.info(
      'disc',
      `arm phys=${Math.round(px)},${Math.round(py)} dip=${dip.x.toFixed(0)},${dip.y.toFixed(0)} win=${bounds.x},${bounds.y} folders=${state.folders.length} error=${state.error ?? '-'} fg=${this.foreground.foregroundClass() || '-'}`
    )
  }

  private handleFollow(px: number, py: number): void {
    if (this.disposed) return
    const win = this.win
    if (!win || win.isDestroyed() || !win.isVisible()) return
    const dip = screen.screenToDipPoint({ x: Math.round(px), y: Math.round(py) })
    win.setBounds(this.centeredBounds(dip.x, dip.y))
  }

  private handleFlip(delta: number): void {
    const win = this.win
    if (!win || win.isDestroyed() || !win.isVisible() || !this.loaded) return
    const payload: DiscFlipPayload = { delta }
    try {
      win.webContents.send(IPC_CHANNELS.discFlip, payload)
    } catch (error) {
      log.warn('disc', 'failed to forward flip', error)
    }
  }

  private handleEnd(reason: DiscEndReason): void {
    this.stopTicker()
    const win = this.win
    log.info('disc', `end reason=${reason}`)
    if (!win || win.isDestroyed()) return
    this.pendingReset = null
    if (this.loaded) {
      // Reset the ring/result before hiding so nothing stale is painted next time.
      try {
        win.webContents.send(IPC_CHANNELS.discReset, this.safeState())
      } catch {
        // Renderer is going away; the next arm re-sends the state anyway.
      }
    }
    if (win.isVisible()) win.hide()
  }

  // ---------------------------------------------------------------------------
  // Overlay window
  // ---------------------------------------------------------------------------

  private centeredBounds(dipX: number, dipY: number): Electron.Rectangle {
    const size = DISC_WINDOW_SIZE
    const display = screen.getDisplayNearestPoint({ x: Math.round(dipX), y: Math.round(dipY) })
    const area = display.workArea
    const x = Math.max(area.x, Math.min(area.x + area.width - size, Math.round(dipX - size / 2)))
    const y = Math.max(area.y, Math.min(area.y + area.height - size, Math.round(dipY - size / 2)))
    return { x, y, width: size, height: size }
  }

  private createWindow(): void {
    const size = DISC_WINDOW_SIZE
    const win = new BrowserWindow({
      x: 0,
      y: 0,
      width: size,
      height: size,
      show: false,
      title: 'MistDock 快速收藏',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      roundedCorners: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        spellcheck: false,
        webSecurity: true
      }
    })
    this.win = win
    this.loaded = false
    win.setAlwaysOnTop(true, 'screen-saver')
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== win.webContents.getURL()) {
        event.preventDefault()
        log.warn('disc', `blocked navigation to ${url}`)
      }
    })
    win.webContents.on('did-finish-load', () => {
      if (this.win !== win) return
      this.loaded = true
      log.info('disc', 'overlay renderer loaded')
      this.flushReset()
    })
    win.webContents.on('did-fail-load', (_event, code, description, url) => {
      log.error('disc', `overlay renderer failed to load (${code} ${description}) ${url}`)
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      log.error('disc', `overlay renderer gone: ${details.reason} (exit ${details.exitCode})`)
      if (this.win === win) {
        this.win = null
        this.loaded = false
        this.pendingReset = null
      }
      if (this.gesture.isActive()) this.gesture.reset()
      this.stopTicker()
      try {
        if (!win.isDestroyed()) win.destroy()
      } catch {
        // Already gone.
      }
    })
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null
        this.loaded = false
      }
    })

    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) {
      void win.loadURL(`${devUrl.replace(/\/+$/, '')}/disc.html`)
    } else {
      void win.loadFile(path.join(__dirname, '../renderer/disc.html'))
    }
    log.info('disc', `overlay window created (${size}x${size})`)
  }

  private flushReset(): void {
    const payload = this.pendingReset
    const win = this.win
    if (!payload || !win || win.isDestroyed() || !this.loaded || win.webContents.isDestroyed()) return
    this.pendingReset = null
    win.webContents.send(IPC_CHANNELS.discReset, payload)
  }

  private safeState(): DiscStatePayload {
    try {
      return this.library.getDiscState()
    } catch (error) {
      log.error('disc', 'failed to read disc state', error)
      return { folders: [], error: '读取收藏库失败' }
    }
  }

  // ---------------------------------------------------------------------------
  // IPC (disc window only)
  // ---------------------------------------------------------------------------

  private isFromDisc(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    return !!this.win && !this.win.isDestroyed() && event.sender === this.win.webContents
  }

  private handleChannel(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  ): void {
    ipcMain.handle(channel, listener)
    this.ipcCleanup.push(() => ipcMain.removeHandler(channel))
  }

  private onChannel(
    channel: string,
    listener: (event: IpcMainEvent, ...args: unknown[]) => void
  ): void {
    ipcMain.on(channel, listener)
    this.ipcCleanup.push(() => ipcMain.removeListener(channel, listener))
  }

  private registerIpc(): void {
    this.handleChannel(IPC_CHANNELS.discGetState, (event) => {
      if (!this.isFromDisc(event)) return { folders: [], error: '未授权的请求' } satisfies DiscStatePayload
      return this.safeState()
    })

    this.handleChannel(IPC_CHANNELS.discAddDropped, async (event, raw: unknown, rawFolderId?: unknown) => {
      if (!this.isFromDisc(event)) return null
      if (!this.gesture.dropAccepted()) {
        // Space was released or the gesture timed out before the drop landed.
        log.info('disc', 'drop ignored: gesture was already cancelled')
        this.syncTicker()
        return null
      }
      this.syncTicker()
      const folderLabel = typeof rawFolderId === 'string' && rawFolderId ? rawFolderId : 'root'
      log.info('disc', `drop received folder=${folderLabel}`)
      const result: AddDroppedResult = await this.library.addDropped(raw, rawFolderId)
      log.info(
        'disc',
        `drop done: added=${result.added.length} duplicates=${result.duplicates.length} failed=${result.failed.length}`
      )
      return result
    })

    this.onChannel(IPC_CHANNELS.discDragEntered, (event, payload: unknown) => {
      if (!this.isFromDisc(event)) return
      const hasFiles =
        !!payload && typeof payload === 'object' && (payload as { hasFiles?: unknown }).hasFiles === true
      const bounds = this.win && !this.win.isDestroyed() ? this.win.getBounds() : null
      log.info(
        'disc',
        `drag entered files=${hasFiles} state=${this.gesture.getState()}${bounds ? ` win=${bounds.x},${bounds.y}` : ''}`
      )
      this.gesture.dragEntered(hasFiles)
      this.syncTicker()
    })

    this.onChannel(IPC_CHANNELS.discDone, (event) => {
      if (!this.isFromDisc(event)) return
      if (this.gesture.isActive()) log.info('disc', `renderer done state=${this.gesture.getState()}`)
      this.gesture.sessionDone()
      this.syncTicker()
    })

    this.onChannel(IPC_CHANNELS.discLog, (event, level: unknown, message: unknown) => {
      if (!this.isFromDisc(event)) return
      if (typeof message !== 'string') return
      const text = message.slice(0, 2000)
      const kind = typeof level === 'string' ? (level as RendererLogLevel) : 'info'
      if (kind === 'error') log.error('disc-renderer', text)
      else if (kind === 'warn') log.warn('disc-renderer', text)
      else log.info('disc-renderer', text)
    })
  }
}
