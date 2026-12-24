import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_HOLD_THRESHOLD_MS,
  DEFAULT_HOTKEY,
  DEFAULT_PANEL_HEIGHT,
  DEFAULT_PANEL_WIDTH,
  MAX_HOLD_THRESHOLD_MS,
  MAX_STORED_DISPLAY_BOUNDS,
  MAX_STORED_PANEL_SIZE,
  MIN_HOLD_THRESHOLD_MS,
  MIN_STORED_PANEL_HEIGHT,
  MIN_STORED_PANEL_WIDTH,
  PANEL_RADIUS
} from '@shared/constants'
import { ConfigStore, createDefaultConfig, sanitizeConfig } from '../src/main/config'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mistdock-config-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('createDefaultConfig', () => {
  it('uses the accepted defaults', () => {
    const config = createDefaultConfig()
    expect(config.hotkey).toBe(DEFAULT_HOTKEY)
    expect(config.holdThresholdMs).toBe(180)
    expect(config.window).toEqual({
      width: DEFAULT_PANEL_WIDTH,
      height: DEFAULT_PANEL_HEIGHT,
      positionMode: 'cursor',
      lastPanelBounds: null,
      displayBounds: {}
    })
    expect(config.appearance).toEqual({ radius: PANEL_RADIUS, opacity: 0.65, blurStrength: 30 })
    expect(config.behavior).toEqual({
      hideOnEscape: true,
      hideOnClickOutside: true,
      activateOnShow: true,
      launchAtLogin: false,
      quickCollect: true
    })
    expect(config.storage.mode).toBe('reference')
    expect(config.storage.libraryPath.endsWith(path.join('MistDock', 'library'))).toBe(true)
    expect(config.theme).toBe('system')
  })
})

describe('sanitizeConfig', () => {
  it('falls back to defaults for non-object input', () => {
    expect(sanitizeConfig(null)).toEqual(createDefaultConfig())
    expect(sanitizeConfig('nope')).toEqual(createDefaultConfig())
    expect(sanitizeConfig([])).toEqual(createDefaultConfig())
  })

  it('keeps valid values and ignores unknown keys', () => {
    const config = sanitizeConfig({
      hotkey: ' Alt + D ',
      holdThresholdMs: 240,
      window: {
        width: 1100,
        height: 720,
        positionMode: 'last',
        lastPanelBounds: { x: 10.4, y: 20.6, width: 1100.2, height: 720.4 },
        extra: true
      },
      appearance: { radius: 30, opacity: 0.5, blurStrength: 42 },
      behavior: {
        hideOnEscape: false,
        hideOnClickOutside: false,
        activateOnShow: false,
        launchAtLogin: true,
        quickCollect: false
      },
      storage: { mode: 'copy', libraryPath: 'D:\\Library' },
      theme: 'dark',
      somethingElse: 123
    })
    expect(config.hotkey).toBe('Alt + D')
    expect(config.holdThresholdMs).toBe(240)
    expect(config.window).toEqual({
      width: 1100,
      height: 720,
      positionMode: 'last',
      lastPanelBounds: { x: 10, y: 21, width: 1100, height: 720 },
      displayBounds: {}
    })
    expect(config.appearance).toEqual({ radius: 30, opacity: 0.5, blurStrength: 42 })
    expect(config.behavior).toEqual({
      hideOnEscape: false,
      hideOnClickOutside: false,
      activateOnShow: false,
      launchAtLogin: true,
      quickCollect: false
    })
    expect(config.storage).toEqual({ mode: 'copy', libraryPath: 'D:\\Library' })
    expect(config.theme).toBe('dark')
    expect('somethingElse' in config).toBe(false)
  })

  it('clamps numbers into their supported ranges', () => {
    const low = sanitizeConfig({
      holdThresholdMs: 1,
      window: { width: 10, height: -20 },
      appearance: { radius: 0, opacity: -1, blurStrength: -5 }
    })
    expect(low.holdThresholdMs).toBe(MIN_HOLD_THRESHOLD_MS)
    expect(low.window.width).toBe(MIN_STORED_PANEL_WIDTH)
    expect(low.window.height).toBe(MIN_STORED_PANEL_HEIGHT)
    expect(low.appearance).toEqual({ radius: 12, opacity: 0.25, blurStrength: 0 })

    const high = sanitizeConfig({
      holdThresholdMs: 99999,
      window: { width: 999999, height: 999999 },
      appearance: { radius: 500, opacity: 9, blurStrength: 500 }
    })
    expect(high.holdThresholdMs).toBe(MAX_HOLD_THRESHOLD_MS)
    expect(high.window.width).toBe(MAX_STORED_PANEL_SIZE)
    expect(high.window.height).toBe(MAX_STORED_PANEL_SIZE)
    expect(high.appearance).toEqual({ radius: 40, opacity: 1, blurStrength: 60 })
  })

  it('replaces invalid scalar and enum values with defaults', () => {
    const defaults = createDefaultConfig()
    const config = sanitizeConfig({
      hotkey: '   ',
      holdThresholdMs: 'fast',
      window: { width: Number.NaN, height: Infinity, positionMode: 'everywhere' },
      appearance: { radius: null, opacity: '0.5', blurStrength: {} },
      behavior: { hideOnEscape: 'yes' },
      storage: { mode: 'delete', libraryPath: '   ' },
      theme: 'neon'
    })
    expect(config.hotkey).toBe(defaults.hotkey)
    expect(config.holdThresholdMs).toBe(DEFAULT_HOLD_THRESHOLD_MS)
    expect(config.window.width).toBe(defaults.window.width)
    expect(config.window.height).toBe(defaults.window.height)
    expect(config.window.positionMode).toBe('cursor')
    expect(config.appearance).toEqual(defaults.appearance)
    expect(config.behavior.hideOnEscape).toBe(true)
    expect(config.behavior.quickCollect).toBe(true)
    expect(sanitizeConfig({ behavior: { quickCollect: 'no' } }).behavior.quickCollect).toBe(true)
    expect(sanitizeConfig({ behavior: { quickCollect: false } }).behavior.quickCollect).toBe(false)
    expect(config.storage).toEqual(defaults.storage)
    expect(config.theme).toBe('system')
  })

  it('drops invalid lastPanelBounds (non-finite or too small)', () => {
    const defaults = createDefaultConfig()
    expect(sanitizeConfig({ window: { lastPanelBounds: 'x' } }).window.lastPanelBounds).toBeNull()
    expect(
      sanitizeConfig({ window: { lastPanelBounds: { x: 0, y: 0, width: 100, height: 100 } } }).window
        .lastPanelBounds
    ).toBeNull()
    expect(
      sanitizeConfig({
        window: { lastPanelBounds: { x: Infinity, y: 0, width: 800, height: 600 } }
      }).window.lastPanelBounds
    ).toBeNull()
    expect(defaults.window.lastPanelBounds).toBeNull()
  })

  it('keeps sizes that are below the normal minimum but valid on a tiny display', () => {
    // 800×480 display with a 40px taskbar: resize math allows 776×416.
    const saved = { x: 12, y: 12, width: 776, height: 416 }
    const config = sanitizeConfig({
      window: { width: 776, height: 416, lastPanelBounds: saved, displayBounds: { '42': saved } }
    })
    expect(config.window.width).toBe(776)
    expect(config.window.height).toBe(416)
    expect(config.window.lastPanelBounds).toEqual(saved)
    expect(config.window.displayBounds).toEqual({ '42': saved })
  })

  it('clamps oversized stored rects and sanitizes the per-display map', () => {
    const window = sanitizeConfig({
      window: {
        lastPanelBounds: { x: 0, y: 0, width: 99999, height: 99999 },
        displayBounds: {
          good: { x: 10.4, y: 20.6, width: 900.2, height: 600.7 },
          tooSmall: { x: 0, y: 0, width: 10, height: 10 },
          garbage: 'nope',
          '': { x: 0, y: 0, width: 800, height: 600 },
          '__proto__x': { x: 1, y: 2, width: 800, height: 600 }
        }
      }
    }).window
    expect(window.lastPanelBounds).toEqual({
      x: 0,
      y: 0,
      width: MAX_STORED_PANEL_SIZE,
      height: MAX_STORED_PANEL_SIZE
    })
    expect(window.displayBounds.good).toEqual({ x: 10, y: 21, width: 900, height: 601 })
    expect('tooSmall' in window.displayBounds).toBe(false)
    expect('garbage' in window.displayBounds).toBe(false)
    expect('' in window.displayBounds).toBe(false)
    expect(Object.keys(window.displayBounds)).toHaveLength(2)
  })

  it('bounds the number of remembered display positions, keeping the newest', () => {
    const raw: Record<string, unknown> = {}
    for (let i = 0; i < MAX_STORED_DISPLAY_BOUNDS + 4; i++) {
      raw[`display-${i}`] = { x: i * 10, y: 0, width: 800, height: 600 }
    }
    const bounds = sanitizeConfig({ window: { displayBounds: raw } }).window.displayBounds
    expect(Object.keys(bounds)).toHaveLength(MAX_STORED_DISPLAY_BOUNDS)
    expect(bounds['display-0']).toBeUndefined()
    expect(bounds[`display-${MAX_STORED_DISPLAY_BOUNDS + 3}`]).toEqual({
      x: (MAX_STORED_DISPLAY_BOUNDS + 3) * 10,
      y: 0,
      width: 800,
      height: 600
    })
  })
})

describe('ConfigStore', () => {
  it('creates the file on first save and reloads the persisted values', () => {
    const dir = makeTempDir()
    const store = new ConfigStore(dir)
    expect(store.filePath).toBe(path.join(dir, 'config.json'))
    expect(existsSync(store.filePath)).toBe(false)

    store.update((draft) => {
      draft.window.width = 1060
      draft.window.height = 700
      draft.window.lastPanelBounds = { x: 312, y: 221, width: 1060, height: 700 }
      draft.appearance.opacity = 0.5
    })

    expect(existsSync(store.filePath)).toBe(true)
    const written = JSON.parse(readFileSync(store.filePath, 'utf8'))
    expect(written.window.width).toBe(1060)
    expect(written.appearance.opacity).toBe(0.5)

    const reloaded = new ConfigStore(dir)
    expect(reloaded.get().window.lastPanelBounds).toEqual({
      x: 312,
      y: 221,
      width: 1060,
      height: 700
    })
    expect(reloaded.get().appearance.opacity).toBe(0.5)
  })

  it('does not let callers mutate the stored config through the draft', () => {
    const dir = makeTempDir()
    const store = new ConfigStore(dir)
    store.update((draft) => {
      draft.hotkey = 'Alt+D'
    })
    const snapshot = store.get()
    expect(snapshot.hotkey).toBe('Alt+D')
    snapshot.hotkey = 'Control+X'
    expect(store.get().hotkey).toBe('Alt+D')
  })

  it('sanitizes updates before they hit disk', () => {
    const dir = makeTempDir()
    const store = new ConfigStore(dir)
    store.update((draft) => {
      draft.holdThresholdMs = 5
      draft.appearance.radius = 999
    })
    expect(store.get().holdThresholdMs).toBe(MIN_HOLD_THRESHOLD_MS)
    expect(store.get().appearance.radius).toBe(40)
    const written = JSON.parse(readFileSync(path.join(dir, 'config.json'), 'utf8'))
    expect(written.holdThresholdMs).toBe(MIN_HOLD_THRESHOLD_MS)
  })

  it('falls back to defaults when the config file contains invalid JSON and keeps a backup', () => {
    const dir = makeTempDir()
    writeFileSync(path.join(dir, 'config.json'), '{ not json', 'utf8')
    const store = new ConfigStore(dir)
    expect(store.get()).toEqual(createDefaultConfig())
    const backups = readdirSync(dir).filter((name) => name.startsWith('config.json.corrupt-'))
    expect(backups).toHaveLength(1)
  })

  it('does not quarantine the file when it merely cannot be read', () => {
    const dir = makeTempDir()
    // A directory at the config path makes readFileSync fail with EISDIR,
    // which is a read error rather than corrupt JSON.
    mkdirSync(path.join(dir, 'config.json'))
    const store = new ConfigStore(dir)
    expect(store.get()).toEqual(createDefaultConfig())
    expect(statSync(path.join(dir, 'config.json')).isDirectory()).toBe(true)
    expect(readdirSync(dir).some((name) => name.includes('.corrupt-'))).toBe(false)
  })

  it('update() hands back a copy, not the internal config', () => {
    const dir = makeTempDir()
    const store = new ConfigStore(dir)
    const returned = store.update((draft) => {
      draft.hotkey = 'Alt+D'
    })
    returned.hotkey = 'Control+X'
    expect(store.get().hotkey).toBe('Alt+D')
  })
})
