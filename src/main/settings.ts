import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  APP_VERSION,
  IPC_CHANNELS,
  MAX_BLUR_STRENGTH,
  MAX_GLASS_OPACITY,
  MAX_HOLD_THRESHOLD_MS,
  MAX_PANEL_RADIUS,
  MAX_STORED_PANEL_SIZE,
  MIN_BLUR_STRENGTH,
  MIN_GLASS_OPACITY,
  MIN_HOLD_THRESHOLD_MS,
  MIN_PANEL_RADIUS,
  MIN_STORED_PANEL_HEIGHT,
  MIN_STORED_PANEL_WIDTH
} from '@shared/constants'
import { formatShortcutLabel, parseShortcut, validateHoldShortcut } from '@shared/shortcut'
import type {
  AppearanceConfig,
  AppConfig,
  BehaviorConfig,
  LibraryStatus,
  PositionMode,
  SettingsPatch,
  SettingsSnapshot,
  SettingsUpdateResult
} from '@shared/types'
import type { ConfigStore } from './config'
import type { HoldHotkeyController, HotkeyStatus } from './hotkey'
import { log } from './logger'
import type { WindowManager } from './window'

/** Structural subset of LibraryService needed by the settings panel. */
export interface LibraryStatusSource {
  getStatus(): LibraryStatus
  isMigrating(): boolean
}

/** Structural subset of WindowManager used to apply settings. */
export type SettingsWindowManager = Pick<
  WindowManager,
  'isTrustedSender' | 'sendToRenderer' | 'applyPanelSize' | 'refreshAppearance'
>

export type SettingsHotkey = Pick<HoldHotkeyController, 'getStatus' | 'rebind' | 'setThresholdMs'>

export interface SettingsServiceDeps {
  configStore: ConfigStore
  windowManager: SettingsWindowManager
  hotkey: SettingsHotkey
  library: LibraryStatusSource
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Phase 3 settings: validates patches from the renderer, applies side effects
 * (re-registering the global shortcut, login item, live panel size / radius)
 * and broadcasts a fresh snapshot whenever the config changes.
 */
export class SettingsService {
  private readonly configStore: ConfigStore
  private readonly windowManager: SettingsWindowManager
  private readonly hotkey: SettingsHotkey
  private readonly library: LibraryStatusSource
  private unsubscribe: (() => void) | null = null
  private cleanedUp = false

  constructor(deps: SettingsServiceDeps) {
    this.configStore = deps.configStore
    this.windowManager = deps.windowManager
    this.hotkey = deps.hotkey
    this.library = deps.library
  }

  init(): void {
    this.unsubscribe = this.configStore.subscribe(() => this.emitChanged())
    ipcMain.handle(IPC_CHANNELS.settingsGet, (event: IpcMainInvokeEvent) => {
      if (!this.windowManager.isTrustedSender(event)) return null
      return this.buildSnapshot()
    })
    ipcMain.handle(IPC_CHANNELS.settingsUpdate, (event: IpcMainInvokeEvent, patch: unknown) => {
      if (!this.windowManager.isTrustedSender(event)) {
        return {
          ok: false,
          error: '未授权的请求',
          snapshot: this.buildSnapshot()
        } satisfies SettingsUpdateResult
      }
      try {
        return this.handleUpdate(patch)
      } catch (error) {
        log.error('settings', 'update failed unexpectedly', error)
        return {
          ok: false,
          error: `保存设置失败：${messageOf(error)}`,
          snapshot: this.buildSnapshot()
        } satisfies SettingsUpdateResult
      }
    })
  }

  dispose(): void {
    if (this.cleanedUp) return
    this.cleanedUp = true
    this.unsubscribe?.()
    this.unsubscribe = null
    ipcMain.removeHandler(IPC_CHANNELS.settingsGet)
    ipcMain.removeHandler(IPC_CHANNELS.settingsUpdate)
  }

  snapshot(): SettingsSnapshot {
    return this.buildSnapshot()
  }

  /** Broadcasts the current snapshot (also called when the library status changes). */
  emitChanged(): void {
    this.windowManager.sendToRenderer(IPC_CHANNELS.settingsChanged, this.buildSnapshot())
  }

  private loginArgs(): string[] {
    try {
      return app.isPackaged ? [] : [app.getAppPath()]
    } catch {
      return []
    }
  }

  private readLoginItemEnabled(): { enabled: boolean; supported: boolean } {
    try {
      const state = app.getLoginItemSettings({ path: process.execPath, args: this.loginArgs() })
      return { enabled: state.openAtLogin === true, supported: true }
    } catch (error) {
      log.warn('settings', 'getLoginItemSettings unavailable', error)
      return { enabled: false, supported: false }
    }
  }

  private applyLoginItem(enabled: boolean): void {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: this.loginArgs()
    })
  }

  private buildSnapshot(): SettingsSnapshot {
    const config = this.configStore.get()
    const status: HotkeyStatus = this.hotkey.getStatus()
    let label = status.label
    if (!label) {
      try {
        label = formatShortcutLabel(parseShortcut(config.hotkey))
      } catch {
        label = config.hotkey
      }
    }
    const login = this.readLoginItemEnabled()
    let packaged = false
    try {
      packaged = app.isPackaged === true
    } catch {
      packaged = false
    }
    return {
      config,
      hotkey: {
        hotkey: config.hotkey,
        label,
        registered: status.registered,
        error: status.lastError,
        holdMode: status.holdMode,
        pollingAvailable: status.pollingAvailable
      },
      library: this.library.getStatus(),
      loginItem: {
        enabled: login.supported ? login.enabled : config.behavior.launchAtLogin,
        supported: login.supported,
        note: packaged ? null : '开发模式下“开机启动”指向 Electron 可执行文件，安装打包版本后才会启动 MistDock'
      },
      version: APP_VERSION,
      packaged,
      migrating: this.library.isMigrating()
    }
  }

  private handleUpdate(rawPatch: unknown): SettingsUpdateResult {
    const fail = (error: string, snapshot?: SettingsSnapshot): SettingsUpdateResult => ({
      ok: false,
      error,
      snapshot: snapshot ?? this.buildSnapshot()
    })
    if (!isRecord(rawPatch)) return fail('设置内容无效')
    const patch = rawPatch as SettingsPatch
    const current = this.configStore.get()

    // ---- validate everything first (no side effects yet) ------------------
    let hotkeyValue: string | null = null
    if (patch.hotkey !== undefined) {
      if (typeof patch.hotkey !== 'string' || !patch.hotkey.trim()) return fail('快捷键格式无效')
      try {
        const spec = parseShortcut(patch.hotkey)
        const validationError = validateHoldShortcut(spec)
        if (validationError) return fail(validationError)
        hotkeyValue = spec.accelerator
      } catch (error) {
        return fail(messageOf(error))
      }
    }

    let threshold: number | null = null
    if (patch.holdThresholdMs !== undefined) {
      if (!isFiniteNumber(patch.holdThresholdMs)) return fail('长按阈值无效')
      threshold = Math.round(clamp(patch.holdThresholdMs, MIN_HOLD_THRESHOLD_MS, MAX_HOLD_THRESHOLD_MS))
    }

    const appearance: Partial<AppearanceConfig> = {}
    if (patch.appearance !== undefined) {
      if (!isRecord(patch.appearance)) return fail('外观设置无效')
      const a = patch.appearance
      if (a.radius !== undefined) {
        if (!isFiniteNumber(a.radius)) return fail('圆角数值无效')
        appearance.radius = Math.round(clamp(a.radius, MIN_PANEL_RADIUS, MAX_PANEL_RADIUS))
      }
      if (a.opacity !== undefined) {
        if (!isFiniteNumber(a.opacity)) return fail('透明度数值无效')
        appearance.opacity = Math.round(clamp(a.opacity, MIN_GLASS_OPACITY, MAX_GLASS_OPACITY) * 100) / 100
      }
      if (a.blurStrength !== undefined) {
        if (!isFiniteNumber(a.blurStrength)) return fail('模糊强度无效')
        appearance.blurStrength = Math.round(clamp(a.blurStrength, MIN_BLUR_STRENGTH, MAX_BLUR_STRENGTH))
      }
    }

    const behavior: Partial<BehaviorConfig> = {}
    if (patch.behavior !== undefined) {
      if (!isRecord(patch.behavior)) return fail('行为设置无效')
      const b = patch.behavior
      for (const key of ['hideOnEscape', 'hideOnClickOutside', 'activateOnShow', 'launchAtLogin', 'quickCollect'] as const) {
        const value = b[key]
        if (value === undefined) continue
        if (typeof value !== 'boolean') return fail('行为设置无效')
        behavior[key] = value
      }
    }

    let storageMode: 'reference' | 'copy' | null = null
    if (patch.storage !== undefined) {
      if (!isRecord(patch.storage)) return fail('存储设置无效')
      const mode = patch.storage.mode
      if (mode !== undefined) {
        if (mode !== 'reference' && mode !== 'copy') return fail('存储模式无效')
        storageMode = mode
      }
    }

    let width: number | null = null
    let height: number | null = null
    let positionMode: PositionMode | null = null
    if (patch.window !== undefined) {
      if (!isRecord(patch.window)) return fail('窗口设置无效')
      const w = patch.window
      if (w.width !== undefined) {
        if (!isFiniteNumber(w.width)) return fail('窗口宽度无效')
        width = Math.round(clamp(w.width, MIN_STORED_PANEL_WIDTH, MAX_STORED_PANEL_SIZE))
      }
      if (w.height !== undefined) {
        if (!isFiniteNumber(w.height)) return fail('窗口高度无效')
        height = Math.round(clamp(w.height, MIN_STORED_PANEL_HEIGHT, MAX_STORED_PANEL_SIZE))
      }
      if (w.positionMode !== undefined) {
        if (w.positionMode !== 'cursor' && w.positionMode !== 'last') return fail('显示位置无效')
        positionMode = w.positionMode
      }
    }

    // ---- side effect 1: rebind the global shortcut ------------------------
    const previousHotkey = current.hotkey
    let rebound = false
    if (hotkeyValue !== null) {
      const result = this.hotkey.rebind(hotkeyValue)
      if (!result.ok) return fail(result.error ?? '快捷键注册失败')
      rebound = true
    }
    const rollbackHotkey = (): void => {
      if (!rebound) return
      const restore = this.hotkey.rebind(previousHotkey)
      if (!restore.ok) {
        log.error('settings', `failed to restore previous hotkey ${previousHotkey}: ${restore.error}`)
      }
    }

    // ---- side effect 2: Windows login item --------------------------------
    if (behavior.launchAtLogin !== undefined) {
      const desired = behavior.launchAtLogin
      const before = this.readLoginItemEnabled()
      if (!before.supported) {
        rollbackHotkey()
        return fail('当前系统不支持读取开机启动状态，未做修改')
      }
      if (before.enabled !== desired) {
        try {
          this.applyLoginItem(desired)
        } catch (error) {
          rollbackHotkey()
          return fail(`设置开机启动失败：${messageOf(error)}`)
        }
        const after = this.readLoginItemEnabled()
        if (after.enabled !== desired) {
          rollbackHotkey()
          return fail(desired ? '系统未能启用开机启动，未做修改' : '系统未能关闭开机启动，未做修改')
        }
      }
    }

    // ---- apply the config (one update → one broadcast) --------------------
    const mutate = (draft: AppConfig): void => {
      if (hotkeyValue !== null) draft.hotkey = hotkeyValue
      if (threshold !== null) draft.holdThresholdMs = threshold
      Object.assign(draft.appearance, appearance)
      if (behavior.launchAtLogin !== undefined) draft.behavior.launchAtLogin = behavior.launchAtLogin
      if (behavior.hideOnEscape !== undefined) draft.behavior.hideOnEscape = behavior.hideOnEscape
      if (behavior.hideOnClickOutside !== undefined) draft.behavior.hideOnClickOutside = behavior.hideOnClickOutside
      if (behavior.activateOnShow !== undefined) draft.behavior.activateOnShow = behavior.activateOnShow
      if (behavior.quickCollect !== undefined) draft.behavior.quickCollect = behavior.quickCollect
      if (storageMode !== null) draft.storage.mode = storageMode
      if (positionMode !== null) draft.window.positionMode = positionMode
    }
    if (width !== null || height !== null) {
      this.windowManager.applyPanelSize(width ?? current.window.width, height ?? current.window.height, mutate)
    } else {
      this.configStore.update(mutate)
    }
    if (threshold !== null) this.hotkey.setThresholdMs(threshold)
    if (appearance.radius !== undefined) this.windowManager.refreshAppearance()

    const snapshot = this.buildSnapshot()
    log.info(
      'settings',
      `updated keys=${Object.keys(rawPatch).join(',') || '-'} hotkey=${snapshot.hotkey.hotkey} threshold=${snapshot.config.holdThresholdMs}ms size=${snapshot.config.window.width}x${snapshot.config.window.height}`
    )
    this.emitChanged()
    return { ok: true, snapshot }
  }
}
