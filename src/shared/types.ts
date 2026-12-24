/** MistDock targets Windows only. */
export type AppPlatform = 'win32'

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export const RESIZE_DIRECTIONS: readonly ResizeDirection[] = [
  'n',
  's',
  'e',
  'w',
  'ne',
  'nw',
  'se',
  'sw'
]

export type HoldMode = 'hold' | 'toggle'

export type GlassMode =
  | 'backdrop-glass'
  | 'transparent-acrylic'
  | 'native-acrylic'
  | 'css-fallback'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type PositionMode = 'cursor' | 'last'

export interface WindowConfig {
  width: number
  height: number
  positionMode: PositionMode
  lastPanelBounds: Rect | null
  /** Remembered panel rectangle per display id, used by the "cursor" mode. */
  displayBounds: Record<string, Rect>
}

export interface BehaviorConfig {
  hideOnEscape: boolean
  hideOnClickOutside: boolean
  activateOnShow: boolean
  launchAtLogin: boolean
  /** Space + drag quick-collect disc in Explorer / on the desktop (phase 5). */
  quickCollect: boolean
}

export interface StorageConfig {
  mode: 'reference' | 'copy'
  libraryPath: string
}

export interface AppearanceConfig {
  radius: number
  opacity: number
  blurStrength: number
}

export interface AppConfig {
  version: 1
  hotkey: string
  holdThresholdMs: number
  window: WindowConfig
  appearance: AppearanceConfig
  behavior: BehaviorConfig
  storage: StorageConfig
  theme: 'system' | 'light' | 'dark'
}

export type HideReason = 'hotkey' | 'esc' | 'close' | 'blur' | 'tray' | 'unpin' | 'reset'

export type ShowReason = 'hotkey' | 'tray' | 'second-instance' | 'debug'

export interface ShowPayload {
  pinned: boolean
  reason: ShowReason
  hotkeyLabel: string
  holdMode: HoldMode
  thresholdMs: number
  /** True while the hold shortcut's keys are physically down. */
  hotkeyHeld: boolean
}

export interface AppInfo {
  appName: string
  version: string
  platform: AppPlatform
  hotkey: string
  hotkeyLabel: string
  holdThresholdMs: number
  holdMode: HoldMode
  pollingAvailable: boolean
  pollingError: string | null
  hotkeyRegistered: boolean
  hotkeyError: string | null
  glassMode: GlassMode
  appearance: AppearanceConfig
  padding: number
}

export interface CursorPosition {
  /** Cursor position in screen DIP (same space as BackdropInfo rects). */
  x: number
  y: number
}

export interface WindowStatePayload {
  pinned: boolean
  holdMode: HoldMode
  hotkeyLabel: string
  /**
   * True while the hold shortcut (e.g. Shift+Z or Ctrl+Shift+Space) is
   * physically down. Its modifier keys must not be treated as click
   * modifiers by the panel while this is true.
   */
  hotkeyHeld: boolean
}

/**
 * Placement of the panel window used by the "backdrop-glass" mode to map a
 * captured display frame behind the panel. All rects are in DIP (CSS px).
 */
export interface BackdropInfo {
  /** Screen rect of the panel window's content area. */
  windowBounds: Rect
  /** Bounds of the display whose screen capture is used as the backdrop. */
  displayBounds: Rect
  displayId: number
  scaleFactor: number
  /** False when the window could not be excluded from capture; skip capture. */
  available: boolean
}

// ---------------------------------------------------------------------------
// Phase 3 — settings
// ---------------------------------------------------------------------------

/**
 * Partial update sent from the settings panel. Every field is optional and
 * validated again in the main process; unknown fields are ignored.
 */
export interface SettingsPatch {
  hotkey?: string
  holdThresholdMs?: number
  window?: {
    width?: number
    height?: number
    positionMode?: PositionMode
  }
  appearance?: Partial<AppearanceConfig>
  behavior?: Partial<BehaviorConfig>
  storage?: {
    mode?: 'reference' | 'copy'
  }
}

export interface HotkeyState {
  /** Accelerator stored in config (or the last valid one). */
  hotkey: string
  label: string
  registered: boolean
  /** Last registration error (e.g. chord taken by another app), if any. */
  error: string | null
  holdMode: HoldMode
  pollingAvailable: boolean
}

export interface LibraryStatus {
  path: string
  available: boolean
  error: string | null
}

export interface LoginItemState {
  enabled: boolean
  /** False when the OS refused the change or the platform cannot report it. */
  supported: boolean
  note: string | null
}

export interface SettingsSnapshot {
  config: AppConfig
  hotkey: HotkeyState
  library: LibraryStatus
  loginItem: LoginItemState
  version: string
  packaged: boolean
  /** True while a library migration is copying files. */
  migrating: boolean
}

export interface SettingsUpdateResult {
  ok: boolean
  error?: string
  snapshot: SettingsSnapshot
}
