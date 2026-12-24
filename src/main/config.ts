import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_BLUR_STRENGTH,
  DEFAULT_GLASS_OPACITY,
  DEFAULT_HOLD_THRESHOLD_MS,
  DEFAULT_HOTKEY,
  DEFAULT_PANEL_HEIGHT,
  DEFAULT_PANEL_WIDTH,
  MAX_BLUR_STRENGTH,
  MAX_GLASS_OPACITY,
  MAX_HOLD_THRESHOLD_MS,
  MAX_PANEL_RADIUS,
  MAX_STORED_DISPLAY_BOUNDS,
  MAX_STORED_PANEL_SIZE,
  MIN_BLUR_STRENGTH,
  MIN_GLASS_OPACITY,
  MIN_HOLD_THRESHOLD_MS,
  MIN_PANEL_RADIUS,
  MIN_STORED_PANEL_HEIGHT,
  MIN_STORED_PANEL_WIDTH,
  PANEL_RADIUS
} from '@shared/constants'
import type { AppConfig, PositionMode, Rect } from '@shared/types'
import { log } from './logger'

export function defaultLibraryPath(): string {
  return path.join(os.homedir(), 'MistDock', 'library')
}

export function createDefaultConfig(): AppConfig {
  return {
    version: 1,
    hotkey: DEFAULT_HOTKEY,
    holdThresholdMs: DEFAULT_HOLD_THRESHOLD_MS,
    window: {
      width: DEFAULT_PANEL_WIDTH,
      height: DEFAULT_PANEL_HEIGHT,
      positionMode: 'cursor',
      lastPanelBounds: null,
      displayBounds: {}
    },
    appearance: {
      radius: PANEL_RADIUS,
      opacity: DEFAULT_GLASS_OPACITY,
      blurStrength: DEFAULT_BLUR_STRENGTH
    },
    behavior: {
      hideOnEscape: true,
      hideOnClickOutside: true,
      activateOnShow: true,
      launchAtLogin: false,
      quickCollect: true
    },
    storage: {
      mode: 'reference',
      libraryPath: defaultLibraryPath()
    },
    theme: 'system'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function boolValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function sanitizeRect(value: unknown): Rect | null {
  if (!isRecord(value)) return null
  const x = finiteNumber(value.x, NaN)
  const y = finiteNumber(value.y, NaN)
  const width = finiteNumber(value.width, NaN)
  const height = finiteNumber(value.height, NaN)
  if (![x, y, width, height].every(Number.isFinite)) return null
  if (width < MIN_STORED_PANEL_WIDTH || height < MIN_STORED_PANEL_HEIGHT) return null
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(clamp(width, MIN_STORED_PANEL_WIDTH, MAX_STORED_PANEL_SIZE)),
    height: Math.round(clamp(height, MIN_STORED_PANEL_HEIGHT, MAX_STORED_PANEL_SIZE))
  }
}

function sanitizeDisplayBounds(value: unknown): Record<string, Rect> {
  if (!isRecord(value)) return {}
  const entries: Array<[string, Rect]> = []
  for (const [key, rawRect] of Object.entries(value)) {
    if (!key || key.length > 128) continue
    const rect = sanitizeRect(rawRect)
    if (rect) entries.push([key, rect])
  }
  // Keep the most recently added entries if the map grew too large.
  // Object.fromEntries defines own properties, so "__proto__" stays data.
  return Object.fromEntries(entries.slice(-MAX_STORED_DISPLAY_BOUNDS))
}

/** Merge arbitrary JSON into a valid config; never throws. */
export function sanitizeConfig(raw: unknown): AppConfig {
  const defaults = createDefaultConfig()
  if (!isRecord(raw)) return defaults

  const rawWindow = isRecord(raw.window) ? raw.window : {}
  const rawAppearance = isRecord(raw.appearance) ? raw.appearance : {}
  const rawBehavior = isRecord(raw.behavior) ? raw.behavior : {}
  const rawStorage = isRecord(raw.storage) ? raw.storage : {}

  const positionMode: PositionMode =
    rawWindow.positionMode === 'last' ? 'last' : 'cursor'
  const storageMode = rawStorage.mode === 'copy' ? 'copy' : 'reference'
  const theme =
    raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system'
      ? raw.theme
      : 'system'
  const libraryPath =
    typeof rawStorage.libraryPath === 'string' && rawStorage.libraryPath.trim().length > 0
      ? rawStorage.libraryPath
      : defaults.storage.libraryPath

  return {
    version: 1,
    hotkey:
      typeof raw.hotkey === 'string' && raw.hotkey.trim().length > 0
        ? raw.hotkey.trim()
        : defaults.hotkey,
    holdThresholdMs: Math.round(
      clamp(
        finiteNumber(raw.holdThresholdMs, defaults.holdThresholdMs),
        MIN_HOLD_THRESHOLD_MS,
        MAX_HOLD_THRESHOLD_MS
      )
    ),
    window: {
      width: Math.round(
        clamp(
          finiteNumber(rawWindow.width, defaults.window.width),
          MIN_STORED_PANEL_WIDTH,
          MAX_STORED_PANEL_SIZE
        )
      ),
      height: Math.round(
        clamp(
          finiteNumber(rawWindow.height, defaults.window.height),
          MIN_STORED_PANEL_HEIGHT,
          MAX_STORED_PANEL_SIZE
        )
      ),
      positionMode,
      lastPanelBounds: sanitizeRect(rawWindow.lastPanelBounds),
      displayBounds: sanitizeDisplayBounds(rawWindow.displayBounds)
    },
    appearance: {
      radius: Math.round(
        clamp(
          finiteNumber(rawAppearance.radius, defaults.appearance.radius),
          MIN_PANEL_RADIUS,
          MAX_PANEL_RADIUS
        )
      ),
      opacity: clamp(
        finiteNumber(rawAppearance.opacity, defaults.appearance.opacity),
        MIN_GLASS_OPACITY,
        MAX_GLASS_OPACITY
      ),
      blurStrength: Math.round(
        clamp(
          finiteNumber(rawAppearance.blurStrength, defaults.appearance.blurStrength),
          MIN_BLUR_STRENGTH,
          MAX_BLUR_STRENGTH
        )
      )
    },
    behavior: {
      hideOnEscape: boolValue(rawBehavior.hideOnEscape, defaults.behavior.hideOnEscape),
      hideOnClickOutside: boolValue(
        rawBehavior.hideOnClickOutside,
        defaults.behavior.hideOnClickOutside
      ),
      activateOnShow: boolValue(rawBehavior.activateOnShow, defaults.behavior.activateOnShow),
      launchAtLogin: boolValue(rawBehavior.launchAtLogin, defaults.behavior.launchAtLogin),
      quickCollect: boolValue(rawBehavior.quickCollect, defaults.behavior.quickCollect)
    },
    storage: {
      mode: storageMode,
      libraryPath
    },
    theme
  }
}

export class ConfigStore {
  readonly filePath: string
  private config: AppConfig
  /** True when the last load could not read an existing file (not a JSON error). */
  private loadReadFailed = false
  private readonly listeners = new Set<(config: AppConfig) => void>()

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'config.json')
    this.config = this.load()
  }

  /** Subscribes to every persisted change (shape, appearance, bounds…). */
  subscribe(listener: (config: AppConfig) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get(): AppConfig {
    // Hand out a copy so callers cannot mutate the stored config without going
    // through update() (which sanitizes and persists).
    return structuredClone(this.config)
  }

  update(mutator: (draft: AppConfig) => void): AppConfig {
    const draft = structuredClone(this.config)
    mutator(draft)
    this.config = sanitizeConfig(draft)
    this.save()
    const snapshot = this.get()
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot)
      } catch (error) {
        log.warn('config', 'config change listener failed', error)
      }
    }
    return snapshot
  }

  save(): void {
    const payload = `${JSON.stringify(this.config, null, 2)}\n`
    const temp = `${this.filePath}.tmp`
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true })
      if (this.loadReadFailed) {
        // The previous config could not be read at startup; keep a copy of it
        // before the first write of this session replaces it.
        this.loadReadFailed = false
        if (existsSync(this.filePath)) {
          try {
            copyFileSync(this.filePath, `${this.filePath}.recovered-${Date.now()}.json`)
          } catch {
            // Best effort only.
          }
        }
      }
      writeFileSync(temp, payload, 'utf8')
      try {
        renameSync(temp, this.filePath)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        // Redirected / virtualized profile folders (MSIX, some sync or
        // encryption filter drivers) reject rename in the same directory.
        if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'EACCES') throw error
        copyFileSync(temp, this.filePath)
        try {
          unlinkSync(temp)
        } catch {
          // Leaving the temp file behind is harmless.
        }
        log.warn('config', `atomic rename unavailable (${code}); saved via copy fallback`)
      }
    } catch (error) {
      log.error('config', 'failed to save config', error)
    }
  }

  private load(): AppConfig {
    let text: string
    try {
      if (!existsSync(this.filePath)) return createDefaultConfig()
      text = readFileSync(this.filePath, 'utf8')
    } catch (error) {
      // A transient read failure (sharing violation, permissions) is not
      // corruption: keep the file untouched and remember to back it up before
      // the first save of this session overwrites it.
      this.loadReadFailed = true
      log.warn('config', 'config file could not be read; using defaults for this session', error)
      return createDefaultConfig()
    }

    try {
      return sanitizeConfig(JSON.parse(text))
    } catch (error) {
      log.warn('config', 'config file is not valid JSON; backing it up and using defaults', error)
      this.backupCorruptFile()
      return createDefaultConfig()
    }
  }

  private backupCorruptFile(): void {
    const backup = `${this.filePath}.corrupt-${Date.now()}.json`
    try {
      renameSync(this.filePath, backup)
      return
    } catch {
      // Redirected profile folders may reject rename; fall back to copying.
    }
    try {
      copyFileSync(this.filePath, backup)
    } catch {
      // Best effort only.
    }
  }
}
