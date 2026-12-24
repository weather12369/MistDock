import { createRequire } from 'node:module'
import { log } from '../logger'

/**
 * Global low-level input hook (uiohook-napi, MIT) used by the quick-collect
 * disc. Filee uses the same libuiohook hook (through SharpHook) because the
 * overlay window is never focused during an OS drag: while Explorer owns the
 * drag loop, Tab / the wheel / Space only reach a global hook, not the window.
 * The module is required lazily so a missing or incompatible native binary
 * disables the disc instead of crashing the main process.
 */

interface UiohookKeyboardEvent {
  keycode?: number
  shiftKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}

interface UiohookMouseEvent {
  x?: number
  y?: number
  button?: number
}

interface UiohookWheelEvent {
  x?: number
  y?: number
  rotation?: number
  direction?: number
  amount?: number
}

interface UiohookNapi {
  on(event: string, listener: (payload: unknown) => void): unknown
  start(): void
  stop(): void
}

interface HookModule {
  uIOhook: UiohookNapi
}

export interface InputHookHandlers {
  onSpaceDown(): void
  onSpaceUp(): void
  onLeftDown(x: number, y: number): void
  onLeftUp(x: number, y: number): void
  onMouseMove(x: number, y: number): void
  onTab(shift: boolean): void
  onEscape(): void
  onWheel(rotation: number): void
}

export interface InputHookStatus {
  started: boolean
  error: string | null
}

/** uiohook keycodes (see UiohookKey in uiohook-napi). */
const KEY_ESCAPE = 1
const KEY_TAB = 15
const KEY_SPACE = 57
/** uiohook mouse button number for the left button. */
const MOUSE_LEFT = 1

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function loadHookModule(): HookModule {
  // uiohook-napi is a CommonJS N-API package and stays external to the bundle.
  const nodeRequire = createRequire(__filename)
  return nodeRequire('uiohook-napi') as HookModule
}

export class InputHook {
  private readonly handlers: InputHookHandlers
  private hook: UiohookNapi | null = null
  private started = false
  private handlerErrorLogged = false

  constructor(handlers: InputHookHandlers) {
    this.handlers = handlers
  }

  isStarted(): boolean {
    return this.started
  }

  start(): InputHookStatus {
    if (this.started) return { started: true, error: null }
    try {
      const hook = loadHookModule().uIOhook
      hook.on('keydown', (payload) => this.handleKey('down', payload))
      hook.on('keyup', (payload) => this.handleKey('up', payload))
      hook.on('mousedown', (payload) => this.handleMouse('down', payload))
      hook.on('mouseup', (payload) => this.handleMouse('up', payload))
      hook.on('mousemove', (payload) => this.handleMove(payload))
      hook.on('wheel', (payload) => this.handleWheel(payload))
      hook.start()
      this.hook = hook
      this.started = true
      log.info('input-hook', 'global input hook started (uiohook-napi)')
      return { started: true, error: null }
    } catch (error) {
      log.error('input-hook', 'global input hook unavailable', error)
      this.hook = null
      this.started = false
      return { started: false, error: errorMessage(error) }
    }
  }

  stop(): void {
    const hook = this.hook
    if (hook) {
      // Ignore events still queued while the hook shuts down.
      this.started = false
      this.hook = null
      try {
        hook.stop()
        log.info('input-hook', 'global input hook stopped')
      } catch (error) {
        log.warn('input-hook', 'failed to stop global input hook', error)
      }
    }
  }

  /** Runs a handler without ever letting an exception escape into the hook's event loop. */
  private safe(run: () => void): void {
    try {
      run()
    } catch (error) {
      if (this.handlerErrorLogged) return
      this.handlerErrorLogged = true
      log.error('input-hook', 'input event handler failed', error)
    }
  }

  private handleKey(phase: 'down' | 'up', payload: unknown): void {
    if (!this.started) return
    const event = (payload ?? {}) as UiohookKeyboardEvent
    this.safe(() => {
      if (event.keycode === KEY_SPACE) {
        if (phase === 'down') this.handlers.onSpaceDown()
        else this.handlers.onSpaceUp()
      } else if (phase === 'down') {
        if (event.keycode === KEY_TAB) this.handlers.onTab(event.shiftKey === true)
        else if (event.keycode === KEY_ESCAPE) this.handlers.onEscape()
      }
    })
  }

  private handleMouse(phase: 'down' | 'up', payload: unknown): void {
    if (!this.started) return
    const event = (payload ?? {}) as UiohookMouseEvent
    if (event.button !== MOUSE_LEFT) return
    const x = Number(event.x)
    const y = Number(event.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    this.safe(() => {
      if (phase === 'down') this.handlers.onLeftDown(x, y)
      else this.handlers.onLeftUp(x, y)
    })
  }

  private handleMove(payload: unknown): void {
    if (!this.started) return
    const event = (payload ?? {}) as UiohookMouseEvent
    const x = Number(event.x)
    const y = Number(event.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    this.safe(() => this.handlers.onMouseMove(x, y))
  }

  private handleWheel(payload: unknown): void {
    if (!this.started) return
    const event = (payload ?? {}) as UiohookWheelEvent
    const rotation = Number(event.rotation)
    if (!Number.isFinite(rotation)) return
    this.safe(() => this.handlers.onWheel(rotation))
  }
}
