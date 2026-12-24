import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const login = { on: false, throwOnSet: false, ignoreSet: false }
  return {
    handlers,
    login,
    ipcMain: {
      handle: vi.fn((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, fn)
      }),
      removeHandler: vi.fn((channel: string) => {
        handlers.delete(channel)
      })
    },
    app: {
      isPackaged: false,
      getAppPath: vi.fn(() => 'D:\\Projects\\MistDock'),
      getLoginItemSettings: vi.fn(() => ({ openAtLogin: login.on })),
      setLoginItemSettings: vi.fn((options: { openAtLogin?: boolean }) => {
        if (login.throwOnSet) throw new Error('registry denied')
        if (!login.ignoreSet) login.on = options.openAtLogin === true
      })
    }
  }
})

vi.mock('electron', () => ({
  app: mocks.app,
  ipcMain: mocks.ipcMain
}))

vi.mock('../src/main/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

import { IPC_CHANNELS } from '@shared/constants'
import type { HotkeyState, SettingsSnapshot } from '@shared/types'
import { ConfigStore } from '../src/main/config'
import type { HotkeyRebindResult, HotkeyStatus } from '../src/main/hotkey'
import {
  SettingsService,
  type LibraryStatusSource,
  type SettingsHotkey,
  type SettingsWindowManager
} from '../src/main/settings'

let tmpRoot = ''
let configStore: ConfigStore
let service: SettingsService | null = null
let trusted = true

interface Harness {
  service: SettingsService
  configStore: ConfigStore
  sent: Array<{ channel: string; payload: unknown }>
  hotkey: {
    status: HotkeyStatus
    rebind: ReturnType<typeof vi.fn>
    setThresholdMs: ReturnType<typeof vi.fn>
  }
  windowManager: {
    applyPanelSize: ReturnType<typeof vi.fn>
    refreshAppearance: ReturnType<typeof vi.fn>
  }
  library: { getStatus: ReturnType<typeof vi.fn>; isMigrating: ReturnType<typeof vi.fn> }
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  snapshot: () => SettingsSnapshot
}

function makeHotkeyStatus(overrides: Partial<HotkeyStatus> = {}): HotkeyStatus {
  return {
    accelerator: 'Control+Shift+Space',
    label: 'Ctrl + Shift + Space',
    registered: true,
    holdMode: 'hold',
    pollingAvailable: true,
    pollingError: null,
    lastError: null,
    ...overrides
  }
}

function createHarness(): Harness {
  mocks.handlers.clear()
  mocks.ipcMain.handle.mockClear()
  mocks.ipcMain.removeHandler.mockClear()
  mocks.app.setLoginItemSettings.mockClear()
  mocks.app.getLoginItemSettings.mockClear()
  mocks.login.on = false
  mocks.login.throwOnSet = false
  mocks.login.ignoreSet = false
  trusted = true

  const sent: Harness['sent'] = []
  const hotkey = {
    status: makeHotkeyStatus(),
    getStatus: () => hotkey.status,
    rebind: vi.fn((accelerator: string): HotkeyRebindResult => {
      const labelMap: Record<string, string> = {
        'Control+Alt+K': 'Ctrl + Alt + K',
        'Control+Shift+Space': 'Ctrl + Shift + Space'
      }
      const label = labelMap[accelerator] ?? accelerator
      hotkey.status = makeHotkeyStatus({ accelerator, label, lastError: null })
      return { ok: true, error: null, status: hotkey.status }
    }),
    setThresholdMs: vi.fn()
  }
  const windowManager = {
    isTrustedSender: () => trusted,
    sendToRenderer: (channel: string, payload: unknown) => {
      sent.push({ channel, payload })
    },
    applyPanelSize: vi.fn((width: number, height: number, mutate?: (draft: never) => void) => {
      configStore.update((draft) => {
        if (mutate) mutate(draft as never)
        draft.window.width = width
        draft.window.height = height
      })
    }),
    refreshAppearance: vi.fn()
  }
  const library = {
    getStatus: vi.fn(() => ({ path: 'C:\\Users\\me\\MistDock\\library', available: true, error: null })),
    isMigrating: vi.fn(() => false)
  }

  configStore = new ConfigStore(path.join(tmpRoot, 'userData'))
  const created = new SettingsService({
    configStore,
    windowManager: windowManager as unknown as SettingsWindowManager,
    hotkey: hotkey as unknown as SettingsHotkey,
    library: library as unknown as LibraryStatusSource
  })
  created.init()
  service = created
  return {
    service: created,
    configStore,
    sent,
    hotkey,
    windowManager,
    library,
    invoke: (channel, ...args) => {
      const handler = mocks.handlers.get(channel)
      if (!handler) throw new Error(`no handler for ${channel}`)
      return Promise.resolve(handler({ sender: {} }, ...args)) as Promise<unknown>
    },
    snapshot: () => created.snapshot()
  }
}

function hotkeyOf(snapshot: SettingsSnapshot): HotkeyState {
  return snapshot.hotkey
}

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'mistdock-settings-'))
})

afterEach(() => {
  service?.dispose()
  service = null
  rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('SettingsService', () => {
  it('returns a snapshot with config, hotkey, library and login item state', async () => {
    const h = createHarness()
    const snapshot = (await h.invoke(IPC_CHANNELS.settingsGet)) as SettingsSnapshot
    expect(snapshot).toEqual(h.snapshot())
    expect(snapshot.config.hotkey).toBe('Control+Shift+Space')
    expect(snapshot.config.holdThresholdMs).toBe(180)
    expect(snapshot.config.storage.mode).toBe('reference')
    expect(hotkeyOf(snapshot)).toEqual({
      hotkey: 'Control+Shift+Space',
      label: 'Ctrl + Shift + Space',
      registered: true,
      error: null,
      holdMode: 'hold',
      pollingAvailable: true
    })
    expect(snapshot.library).toEqual({
      path: 'C:\\Users\\me\\MistDock\\library',
      available: true,
      error: null
    })
    expect(snapshot.loginItem.enabled).toBe(false)
    expect(snapshot.loginItem.supported).toBe(true)
    expect(snapshot.loginItem.note).toContain('开发模式')
    expect(snapshot.version).toBe('0.1.0')
    expect(snapshot.packaged).toBe(false)
    expect(snapshot.migrating).toBe(false)
  })

  it('clamps numeric settings and applies the hold threshold live', async () => {
    const h = createHarness()
    const low = (await h.invoke(IPC_CHANNELS.settingsUpdate, { holdThresholdMs: 5 })) as {
      ok: boolean
      snapshot: SettingsSnapshot
    }
    expect(low.ok).toBe(true)
    expect(low.snapshot.config.holdThresholdMs).toBe(40)
    expect(h.hotkey.setThresholdMs).toHaveBeenLastCalledWith(40)

    const high = (await h.invoke(IPC_CHANNELS.settingsUpdate, { holdThresholdMs: 99999 })) as {
      ok: boolean
      snapshot: SettingsSnapshot
    }
    expect(high.snapshot.config.holdThresholdMs).toBe(1000)

    const middle = (await h.invoke(IPC_CHANNELS.settingsUpdate, { holdThresholdMs: 240.6 })) as {
      snapshot: SettingsSnapshot
    }
    expect(middle.snapshot.config.holdThresholdMs).toBe(241)
    // Persisted to disk.
    const saved = JSON.parse(readFileSync(configStore.filePath, 'utf8')) as { holdThresholdMs: number }
    expect(saved.holdThresholdMs).toBe(241)
  })

  it('clamps appearance values, refreshes the native window shape and broadcasts changes', async () => {
    const h = createHarness()
    h.sent.length = 0
    const result = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      appearance: { radius: 5, opacity: 2, blurStrength: 999 }
    })) as { ok: boolean; snapshot: SettingsSnapshot }
    expect(result.ok).toBe(true)
    expect(result.snapshot.config.appearance).toEqual({ radius: 12, opacity: 1, blurStrength: 60 })
    expect(h.windowManager.refreshAppearance).toHaveBeenCalledTimes(1)
    // One broadcast from the config subscription + one from the update handler.
    const broadcasts = h.sent.filter((entry) => entry.channel === IPC_CHANNELS.settingsChanged)
    expect(broadcasts.length).toBeGreaterThanOrEqual(1)
    expect((broadcasts.at(-1)!.payload as SettingsSnapshot).config.appearance.blurStrength).toBe(60)

    const other = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      appearance: { radius: 30, opacity: 0.1, blurStrength: 12 }
    })) as { snapshot: SettingsSnapshot }
    expect(other.snapshot.config.appearance).toEqual({ radius: 30, opacity: 0.25, blurStrength: 12 })
    expect(h.windowManager.refreshAppearance).toHaveBeenCalledTimes(2)
  })

  it('rebinds the hotkey and stores the canonical accelerator', async () => {
    const h = createHarness()
    const result = (await h.invoke(IPC_CHANNELS.settingsUpdate, { hotkey: 'ctrl+alt+k' })) as {
      ok: boolean
      snapshot: SettingsSnapshot
    }
    expect(result.ok).toBe(true)
    expect(h.hotkey.rebind).toHaveBeenCalledWith('Control+Alt+K')
    expect(result.snapshot.config.hotkey).toBe('Control+Alt+K')
    expect(result.snapshot.hotkey.label).toBe('Ctrl + Alt + K')
    expect(configStore.get().hotkey).toBe('Control+Alt+K')
  })

  it('keeps the previous config when the new hotkey conflicts or is invalid', async () => {
    const h = createHarness()
    h.hotkey.rebind.mockImplementationOnce(() => ({
      ok: false,
      error: '快捷键 Ctrl + Alt + K 已被其他应用占用，无法注册，已保留原快捷键 Ctrl + Shift + Space',
      status: makeHotkeyStatus()
    }))
    const conflict = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      hotkey: 'Control+Alt+K',
      holdThresholdMs: 500
    })) as { ok: boolean; error?: string; snapshot: SettingsSnapshot }
    expect(conflict.ok).toBe(false)
    expect(conflict.error).toContain('已被其他应用占用')
    expect(conflict.snapshot.config.hotkey).toBe('Control+Shift+Space')
    // Nothing else from the rejected patch was applied either.
    expect(conflict.snapshot.config.holdThresholdMs).toBe(180)

    h.hotkey.rebind.mockClear()
    const invalid = (await h.invoke(IPC_CHANNELS.settingsUpdate, { hotkey: 'Space' })) as {
      ok: boolean
      error?: string
    }
    expect(invalid.ok).toBe(false)
    expect(invalid.error).toContain('修饰键')
    expect(h.hotkey.rebind).not.toHaveBeenCalled()

    const escape = (await h.invoke(IPC_CHANNELS.settingsUpdate, { hotkey: 'Control+Escape' })) as {
      ok: boolean
      error?: string
    }
    expect(escape.ok).toBe(false)
    expect(escape.error).toContain('Esc')
    expect(h.hotkey.rebind).not.toHaveBeenCalled()
  })

  it('toggles the quick-collect switch and rejects non-boolean values', async () => {
    const h = createHarness()
    expect(h.configStore.get().behavior.quickCollect).toBe(true)
    const off = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { quickCollect: false }
    })) as { ok: boolean; snapshot: SettingsSnapshot }
    expect(off.ok).toBe(true)
    expect(off.snapshot.config.behavior.quickCollect).toBe(false)
    expect(h.configStore.get().behavior.quickCollect).toBe(false)

    const bad = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { quickCollect: 'off' }
    })) as { ok: boolean; error?: string; snapshot: SettingsSnapshot }
    expect(bad.ok).toBe(false)
    expect(bad.snapshot.config.behavior.quickCollect).toBe(false)

    const on = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { quickCollect: true }
    })) as { ok: boolean; snapshot: SettingsSnapshot }
    expect(on.ok).toBe(true)
    expect(on.snapshot.config.behavior.quickCollect).toBe(true)
    // The Windows login item is untouched by the quick-collect switch.
    expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('toggles behavior flags and the Windows login item', async () => {
    const h = createHarness()
    const result = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { hideOnEscape: false, hideOnClickOutside: false, launchAtLogin: true }
    })) as { ok: boolean; snapshot: SettingsSnapshot }
    expect(result.ok).toBe(true)
    expect(result.snapshot.config.behavior).toMatchObject({
      hideOnEscape: false,
      hideOnClickOutside: false,
      launchAtLogin: true
    })
    expect(mocks.app.setLoginItemSettings).toHaveBeenCalledTimes(1)
    const options = mocks.app.setLoginItemSettings.mock.calls[0][0] as {
      openAtLogin: boolean
      path: string
      args: string[]
    }
    expect(options.openAtLogin).toBe(true)
    expect(options.path).toBe(process.execPath)
    expect(options.args).toEqual(['D:\\Projects\\MistDock'])
    expect(result.snapshot.loginItem.enabled).toBe(true)

    // Turning it off again calls the OS with openAtLogin: false.
    const off = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { launchAtLogin: false }
    })) as { ok: boolean; snapshot: SettingsSnapshot }
    expect(off.ok).toBe(true)
    expect(off.snapshot.config.behavior.launchAtLogin).toBe(false)
    expect(off.snapshot.loginItem.enabled).toBe(false)
    expect((mocks.app.setLoginItemSettings.mock.calls[1][0] as { openAtLogin: boolean }).openAtLogin).toBe(false)

    // An unchanged value does not touch the OS again.
    mocks.app.setLoginItemSettings.mockClear()
    const same = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { launchAtLogin: false }
    })) as { ok: boolean }
    expect(same.ok).toBe(true)
    expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('rejects the login item change and rolls back the hotkey when the OS refuses', async () => {
    const h = createHarness()
    mocks.login.throwOnSet = true
    const thrown = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      hotkey: 'Control+Alt+K',
      behavior: { launchAtLogin: true }
    })) as { ok: boolean; error?: string; snapshot: SettingsSnapshot }
    expect(thrown.ok).toBe(false)
    expect(thrown.error).toContain('设置开机启动失败')
    expect(thrown.snapshot.config.behavior.launchAtLogin).toBe(false)
    expect(thrown.snapshot.config.hotkey).toBe('Control+Shift+Space')
    // The hotkey was restored after the login item failed.
    expect(h.hotkey.rebind.mock.calls.map(([accelerator]) => accelerator)).toEqual([
      'Control+Alt+K',
      'Control+Shift+Space'
    ])

    mocks.login.throwOnSet = false
    mocks.login.ignoreSet = true
    const ignored = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { launchAtLogin: true }
    })) as { ok: boolean; error?: string }
    expect(ignored.ok).toBe(false)
    expect(ignored.error).toContain('未能启用开机启动')

    mocks.login.ignoreSet = false
    mocks.login.on = true
    mocks.login.ignoreSet = true
    const stuck = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      behavior: { launchAtLogin: false }
    })) as { ok: boolean; error?: string }
    expect(stuck.ok).toBe(false)
    expect(stuck.error).toContain('未能关闭开机启动')
  })

  it('applies window size, position mode and storage mode together', async () => {
    const h = createHarness()
    const sized = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      window: { width: 1200, height: 800, positionMode: 'last' },
      storage: { mode: 'copy' }
    })) as { ok: boolean; snapshot: SettingsSnapshot }
    expect(sized.ok).toBe(true)
    expect(h.windowManager.applyPanelSize).toHaveBeenCalledTimes(1)
    expect(h.windowManager.applyPanelSize.mock.calls[0][0]).toBe(1200)
    expect(h.windowManager.applyPanelSize.mock.calls[0][1]).toBe(800)
    expect(sized.snapshot.config.window).toMatchObject({ width: 1200, height: 800, positionMode: 'last' })
    expect(sized.snapshot.config.storage.mode).toBe('copy')

    // Only one dimension given: the other one keeps its current value.
    await h.invoke(IPC_CHANNELS.settingsUpdate, { window: { width: 1000 } })
    expect(h.windowManager.applyPanelSize.mock.calls[1][0]).toBe(1000)
    expect(h.windowManager.applyPanelSize.mock.calls[1][1]).toBe(800)

    // Without a size change the window manager is left alone.
    const moved = (await h.invoke(IPC_CHANNELS.settingsUpdate, {
      window: { positionMode: 'cursor' },
      storage: { mode: 'reference' }
    })) as { snapshot: SettingsSnapshot }
    expect(h.windowManager.applyPanelSize).toHaveBeenCalledTimes(2)
    expect(moved.snapshot.config.window.positionMode).toBe('cursor')
    expect(moved.snapshot.config.storage.mode).toBe('reference')
  })

  it('rejects malformed patches without writing anything', async () => {
    const h = createHarness()
    const cases: unknown[] = [
      null,
      'nope',
      [],
      { holdThresholdMs: 'fast' },
      { holdThresholdMs: Number.NaN },
      { appearance: 'dark' },
      { appearance: { radius: 'big' } },
      { appearance: { opacity: null } },
      { appearance: { blurStrength: Infinity } },
      { behavior: { hideOnEscape: 'yes' } },
      { storage: { mode: 'drop' } },
      { storage: 'copy' },
      { window: { width: 'wide' } },
      { window: { positionMode: 'center' } },
      { hotkey: 42 }
    ]
    for (const patch of cases) {
      const result = (await h.invoke(IPC_CHANNELS.settingsUpdate, patch)) as { ok: boolean; error?: string }
      expect(result.ok, JSON.stringify(patch)).toBe(false)
      expect(result.error).toBeTruthy()
    }
    expect(configStore.get()).toEqual(createHarnessDefaults())
    expect(h.windowManager.applyPanelSize).not.toHaveBeenCalled()
    expect(h.hotkey.rebind).not.toHaveBeenCalled()
    expect(mocks.app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('broadcasts whenever the config changes elsewhere and ignores untrusted senders', async () => {
    const h = createHarness()
    h.sent.length = 0
    configStore.update((draft) => {
      draft.window.width = 1111
    })
    expect(h.sent.filter((entry) => entry.channel === IPC_CHANNELS.settingsChanged)).toHaveLength(1)
    expect((h.sent[0].payload as SettingsSnapshot).config.window.width).toBe(1111)

    trusted = false
    expect(await h.invoke(IPC_CHANNELS.settingsGet)).toBeNull()
    const denied = (await h.invoke(IPC_CHANNELS.settingsUpdate, { holdThresholdMs: 300 })) as {
      ok: boolean
      error?: string
    }
    expect(denied.ok).toBe(false)
    expect(denied.error).toBe('未授权的请求')
    expect(configStore.get().holdThresholdMs).toBe(180)
  })

  it('stops broadcasting and removes its handlers after dispose', () => {
    const h = createHarness()
    expect(mocks.handlers.has(IPC_CHANNELS.settingsGet)).toBe(true)
    h.service.dispose()
    expect(mocks.handlers.has(IPC_CHANNELS.settingsGet)).toBe(false)
    expect(mocks.handlers.has(IPC_CHANNELS.settingsUpdate)).toBe(false)
    h.sent.length = 0
    configStore.update((draft) => {
      draft.holdThresholdMs = 300
    })
    expect(h.sent).toHaveLength(0)
  })
})

function createHarnessDefaults(): unknown {
  return new ConfigStore(path.join(tmpRoot, 'userData-defaults')).get()
}
