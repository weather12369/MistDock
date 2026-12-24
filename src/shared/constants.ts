export const APP_NAME = 'MistDock'
export const APP_VERSION = '0.1.0'

/** Transparent margin around the glass panel reserved for the CSS outer shadow. */
export const WINDOW_PADDING = 40

export const PANEL_RADIUS = 24
export const MIN_PANEL_RADIUS = 12
export const MAX_PANEL_RADIUS = 40
export const DEFAULT_GLASS_OPACITY = 0.65
export const MIN_GLASS_OPACITY = 0.25
export const MAX_GLASS_OPACITY = 1
export const DEFAULT_BLUR_STRENGTH = 30
export const MIN_BLUR_STRENGTH = 0
export const MAX_BLUR_STRENGTH = 60

export const DEFAULT_PANEL_WIDTH = 960
export const DEFAULT_PANEL_HEIGHT = 640
export const MIN_PANEL_WIDTH = 640
export const MIN_PANEL_HEIGHT = 440

/**
 * Absolute floor accepted when loading sizes from disk. The real minimum is
 * enforced against each display's work area (which can be smaller than
 * MIN_PANEL_WIDTH / MIN_PANEL_HEIGHT, e.g. a 1024×600 projector or handheld).
 */
export const MIN_STORED_PANEL_WIDTH = 320
export const MIN_STORED_PANEL_HEIGHT = 240
export const MAX_STORED_PANEL_SIZE = 8192
/** Upper bound on remembered per-display positions kept in the config. */
export const MAX_STORED_DISPLAY_BOUNDS = 16

/** Margin kept between the visible panel and the display work area. */
export const SCREEN_EDGE_MARGIN = 12

export const DEFAULT_HOTKEY = 'Control+Shift+Space'
export const DEFAULT_HOLD_THRESHOLD_MS = 180
export const MIN_HOLD_THRESHOLD_MS = 40
export const MAX_HOLD_THRESHOLD_MS = 1000

export const HOTKEY_POLL_INTERVAL_MS = 16
export const RELEASE_DEBOUNCE_SAMPLES = 2

/** If the renderer never acknowledges the exit animation, hide the window anyway. */
export const CLOSE_ANIMATION_FALLBACK_MS = 320

/** Ignore blur events immediately after show (focus hand-off can be racy on Windows). */
export const BLUR_GRACE_MS = 220

export const IPC_CHANNELS = {
  appGetInfo: 'app:get-info',
  windowReady: 'window:ready',
  windowRequestHide: 'window:request-hide',
  windowTogglePin: 'window:toggle-pin',
  windowResizeStart: 'window:resize-start',
  windowResizeEnd: 'window:resize-end',
  windowCloseComplete: 'window:close-complete',
  windowSetIgnoreMouse: 'window:set-ignore-mouse',
  windowBackdropInfo: 'window:backdrop-info',
  windowBackdropChanged: 'window:backdrop-changed',
  windowCursor: 'window:cursor',
  rendererLog: 'renderer:log',
  uiShow: 'ui:show',
  uiHide: 'ui:hide',
  uiCancelHide: 'ui:cancel-hide',
  windowState: 'window:state',
  libraryList: 'library:list',
  libraryAddDropped: 'library:add-dropped',
  libraryDragOut: 'library:drag-out',
  librarySetDragIn: 'library:set-drag-in',
  librarySetInternalDrag: 'library:set-internal-drag',
  libraryDropSkipped: 'library:drop-skipped',
  libraryRequestThumbs: 'library:request-thumbs',
  libraryChanged: 'library:changed',
  libraryItemUpdated: 'library:item-updated',
  libraryCreateFolder: 'library:create-folder',
  libraryRenameFolder: 'library:rename-folder',
  libraryDeleteFolder: 'library:delete-folder',
  libraryRenameItem: 'library:rename-item',
  libraryDeleteItems: 'library:delete-items',
  libraryMoveItems: 'library:move-items',
  libraryMoveFolder: 'library:move-folder',
  libraryCopyItems: 'library:copy-items',
  libraryOpenItem: 'library:open-item',
  libraryRevealItem: 'library:reveal-item',
  libraryCopyItemPath: 'library:copy-item-path',
  libraryMigrate: 'library:migrate',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsChanged: 'settings:changed',
  // Quick-collect disc (separate overlay window, see src/main/disc.ts).
  discGetState: 'disc:get-state',
  discReset: 'disc:reset',
  discFlip: 'disc:flip',
  discDragEntered: 'disc:drag-entered',
  discAddDropped: 'disc:add-dropped',
  discDone: 'disc:done',
  discLog: 'disc:log'
} as const
