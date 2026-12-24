import { globalShortcut } from 'electron'
import {
  HOTKEY_POLL_INTERVAL_MS,
  RELEASE_DEBOUNCE_SAMPLES
} from '@shared/constants'
import {
  formatShortcutLabel,
  parseShortcut,
  validateHoldShortcut,
  windowsVirtualKey,
  type ParsedShortcut
} from '@shared/shortcut'
import type { HoldMode } from '@shared/types'
import { log } from './logger'
import {
  createNativePolling,
  type ModifierSide,
  type NativePolling,
  type SyntheticModifier
} from './native/keys'

export interface HotkeyStatus {
  accelerator: string
  label: string
  registered: boolean
  holdMode: HoldMode
  pollingAvailable: boolean
  pollingError: string | null
  lastError: string | null
}

export interface HotkeyCallbacks {
  /** The hold threshold elapsed and the chord is still down. */
  onShow: () => void
  /** The chord was released after a shown window (or a toggle press turned it off). */
  onRelease: () => void
  /**
   * Fires when the physical state of the hold chord changes in hold mode:
   * true once it is pressed, false once it is released (or tracking stops).
   * The renderer uses this to ignore the shortcut's own modifier keys as
   * click modifiers while the panel is being held open.
   */
  onHoldChange?: (held: boolean) => void
}

export interface HotkeyRebindResult {
  ok: boolean
  error: string | null
  status: HotkeyStatus
}

const TOGGLE_REPEAT_GUARD_MS = 350
const MAX_HOLD_FAILSAFE_MS = 60_000
/** Time for Windows to apply synthetic modifier key events before DoDragDrop. */
const DRAG_MASK_SETTLE_MS = 24

interface HeldModifierSide {
  modifier: SyntheticModifier
  side: ModifierSide
}

function isSyntheticModifier(modifier: string): modifier is SyntheticModifier {
  return modifier === 'control' || modifier === 'alt' || modifier === 'shift'
}

function waitSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    // Without a shared buffer the settle delay is skipped.
  }
}

/**
 * Owns the global shortcut and turns keydown / keyup into hold-to-show events.
 *
 * Electron's globalShortcut only fires on keydown, so release detection is done
 * by polling physical key state through koffi. When polling is unavailable the
 * controller degrades to toggle mode instead of pretending to support hold.
 */
export class HoldHotkeyController {
  private readonly callbacks: HotkeyCallbacks
  private thresholdMs: number
  private polling: NativePolling
  private mode: HoldMode

  private spec: ParsedShortcut | null = null
  private label = ''
  private registered = false
  private lastError: string | null = null

  // Hold-mode state
  private keyDown = false
  private suppressUntilRelease = false
  private shownByHotkey = false
  private upSamples = 0
  private showTimer: ReturnType<typeof setTimeout> | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private holdFailsafeTimer: ReturnType<typeof setTimeout> | null = null
  private lastHoldNotified = false
  // Modifiers synthetically released for a native drag-out (`dragMask`) and
  // re-pressed after it (`restoredModifiers`), both tracked per side.
  private dragMask: HeldModifierSide[] | null = null
  private restoredModifiers: HeldModifierSide[] = []

  // Toggle-mode state
  private toggleOn = false
  private lastToggleTriggerAt = 0

  constructor(thresholdMs: number, callbacks: HotkeyCallbacks, polling?: NativePolling) {
    this.thresholdMs = thresholdMs
    this.callbacks = callbacks
    this.polling = polling ?? createNativePolling()
    this.mode =
      this.polling.available && process.env.MISTDOCK_FORCE_TOGGLE !== '1' ? 'hold' : 'toggle'
    log.info(
      'hotkey',
      `native polling ${this.polling.available ? 'available' : 'unavailable'}; mode=${this.mode}` +
        (this.polling.error ? ` (${this.polling.error})` : '')
    )
  }

  getStatus(): HotkeyStatus {
    return {
      accelerator: this.spec?.accelerator ?? '',
      label: this.label,
      registered: this.registered,
      holdMode: this.mode,
      pollingAvailable: this.polling.available,
      pollingError: this.polling.error,
      lastError: this.lastError
    }
  }

  getLabel(): string {
    return this.label
  }

  /** True while the hold gesture (or toggle fallback) is currently "down". */
  isHolding(): boolean {
    return this.mode === 'hold' ? this.keyDown : this.toggleOn
  }

  /** Notifies the window layer only when the physical hold state really flips. */
  private notifyHoldChange(): void {
    const held = this.mode === 'hold' && this.keyDown
    if (held === this.lastHoldNotified) return
    this.lastHoldNotified = held
    try {
      this.callbacks.onHoldChange?.(held)
    } catch (error) {
      log.warn('hotkey', 'onHoldChange callback failed', error)
    }
  }

  /**
   * Called right before a native OS drag-out starts while the hold shortcut is
   * physically down. Windows shell drop targets read the global keyboard state:
   * Shift asks for "move" and Ctrl+Shift/Alt for "link", neither of which the
   * drag source (Electron) offers, so Explorer and the desktop cancel the drop.
   * Release the chord's modifiers synthetically for the duration of the OLE
   * drag loop so targets see a plain copy drag, and pause release polling so
   * the synthetic release is not mistaken for the user letting go.
   */
  beginDragOutMask(): void {
    if (this.mode !== 'hold' || !this.keyDown || !this.spec || this.dragMask) return
    const modifiers = this.spec.modifiers.filter(isSyntheticModifier)
    // Ctrl alone already maps to copy; only Shift/Alt (or Ctrl+Shift) break drops.
    if (!modifiers.some((modifier) => modifier === 'shift' || modifier === 'alt')) return

    const pressed: HeldModifierSide[] = []
    for (const modifier of modifiers) {
      for (const side of ['left', 'right'] as const) {
        try {
          if (this.polling.isModifierSideDown(modifier, side)) pressed.push({ modifier, side })
        } catch (error) {
          log.warn('hotkey', 'modifier side probe failed', error)
        }
      }
    }
    if (pressed.length === 0) return

    this.clearPollTimer()
    this.dragMask = pressed
    for (const held of pressed) {
      try {
        this.polling.sendModifierKey(held.modifier, held.side, false)
      } catch (error) {
        log.warn('hotkey', 'failed to mask modifier for drag-out', error)
      }
    }
    log.debug(
      'hotkey',
      `drag-out: temporarily released ${pressed.map((p) => `${p.side} ${p.modifier}`).join(', ')}`
    )
    waitSync(DRAG_MASK_SETTLE_MS)
  }

  /** Pairs with beginDragOutMask() once the blocking OLE drag loop has ended. */
  endDragOutMask(): void {
    const mask = this.dragMask
    if (!mask) return
    this.dragMask = null
    const spec = this.spec
    const primaryVk = spec ? windowsVirtualKey(spec.key) : undefined
    let primaryDown = false
    try {
      primaryDown = primaryVk !== undefined && this.polling.isVirtualKeyDown(primaryVk)
    } catch (error) {
      log.warn('hotkey', 'primary key probe failed', error)
    }
    if (this.mode === 'hold' && this.keyDown && primaryDown) {
      // Re-press the same physical side(s): when the user lets go of the
      // modifiers later, their own key-up clears the state again.
      for (const held of mask) {
        try {
          this.polling.sendModifierKey(held.modifier, held.side, true)
        } catch (error) {
          log.warn('hotkey', 'failed to restore modifier after drag-out', error)
        }
      }
      this.restoredModifiers = mask
      log.debug('hotkey', 'drag-out: restored chord modifiers; hold continues')
    } else {
      log.debug('hotkey', 'drag-out: chord released during drag')
    }
    if (this.mode === 'hold' && this.keyDown) this.startPolling()
  }

  /** Releases modifier keys this controller pressed synthetically. */
  private releaseRestoredModifiers(): void {
    if (this.restoredModifiers.length === 0) return
    const list = this.restoredModifiers
    this.restoredModifiers = []
    for (const held of list) {
      try {
        this.polling.sendModifierKey(held.modifier, held.side, false)
      } catch (error) {
        log.warn('hotkey', 'failed to release synthetic modifier', error)
      }
    }
    log.debug('hotkey', 'released synthetic chord modifiers')
  }

  private clearPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  setThresholdMs(value: number): void {
    this.thresholdMs = value
  }

  /** Register (or replace) the configured accelerator. Must run after app ready. */
  start(accelerator: string): HotkeyStatus {
    this.stop()

    let spec: ParsedShortcut
    try {
      spec = parseShortcut(accelerator)
      const validationError = validateHoldShortcut(spec)
      if (validationError) throw new Error(validationError)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      log.error('hotkey', `invalid shortcut "${accelerator}"`, error)
      return this.getStatus()
    }

    this.spec = spec
    this.label = formatShortcutLabel(spec)

    let ok = false
    try {
      ok = globalShortcut.register(spec.accelerator, () => this.handleTriggered())
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      log.error('hotkey', `register threw for ${spec.accelerator}`, error)
    }

    this.registered = ok
    if (!ok) {
      this.lastError = `快捷键 ${this.label} 注册失败，可能已被其他应用占用`
      log.warn('hotkey', this.lastError)
    } else {
      this.lastError = null
      log.info(
        'hotkey',
        `registered ${spec.accelerator} (${this.label}); threshold=${this.thresholdMs}ms; mode=${this.mode}`
      )
    }
    return this.getStatus()
  }

  stop(): void {
    this.clearTimers()
    if (this.registered && this.spec) {
      try {
        globalShortcut.unregister(this.spec.accelerator)
      } catch (error) {
        log.warn('hotkey', 'failed to unregister shortcut', error)
      }
    }
    this.registered = false
    this.keyDown = false
    this.suppressUntilRelease = false
    this.shownByHotkey = false
    this.toggleOn = false
    this.upSamples = 0
    this.dragMask = null
    this.releaseRestoredModifiers()
    this.notifyHoldChange()
  }

  /**
   * Phase 3: switches to a new accelerator at runtime. The new chord is
   * registered first (the old one is unregistered to free it); when Windows
   * refuses it (taken by another app), the previous chord is restored and the
   * failure is reported so the caller can keep the old config.
   */
  rebind(accelerator: string): HotkeyRebindResult {
    let spec: ParsedShortcut
    try {
      spec = parseShortcut(accelerator)
      const validationError = validateHoldShortcut(spec)
      if (validationError) throw new Error(validationError)
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        status: this.getStatus()
      }
    }
    const label = formatShortcutLabel(spec)
    if (this.registered && this.spec && this.spec.accelerator === spec.accelerator) {
      return { ok: true, error: null, status: this.getStatus() }
    }

    const wasShownByHold =
      this.mode === 'hold' && this.keyDown && this.shownByHotkey && !this.suppressUntilRelease
    const previous = this.spec
    const previousWasRegistered = this.registered
    this.clearTimers()
    this.keyDown = false
    this.suppressUntilRelease = false
    this.shownByHotkey = false
    this.upSamples = 0
    this.toggleOn = false
    this.dragMask = null
    this.releaseRestoredModifiers()
    this.notifyHoldChange()
    if (previousWasRegistered && previous) {
      try {
        globalShortcut.unregister(previous.accelerator)
      } catch (error) {
        log.warn('hotkey', 'failed to unregister previous shortcut', error)
      }
    }

    let ok = false
    let thrown: string | null = null
    try {
      ok = globalShortcut.register(spec.accelerator, () => this.handleTriggered())
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error)
      log.error('hotkey', `register threw for ${spec.accelerator}`, error)
    }

    if (!ok) {
      let restored = false
      if (previous) {
        try {
          restored = globalShortcut.register(previous.accelerator, () => this.handleTriggered())
        } catch (error) {
          log.error('hotkey', `failed to restore ${previous.accelerator}`, error)
        }
      }
      this.registered = restored
      const conflict = `快捷键 ${label} 已被其他应用占用，无法注册`
      const message = restored
        ? `${conflict}，已保留原快捷键 ${this.label}`
        : `${conflict}，原快捷键 ${this.label} 也未能恢复，请重新设置`
      this.lastError = message
      log.warn('hotkey', `${message}${thrown ? ` (${thrown})` : ''}`)
      if (wasShownByHold) this.callbacks.onRelease()
      return { ok: false, error: message, status: this.getStatus() }
    }

    this.spec = spec
    this.label = label
    this.registered = true
    this.lastError = null
    log.info(
      'hotkey',
      `rebound to ${spec.accelerator} (${label}); threshold=${this.thresholdMs}ms; mode=${this.mode}`
    )
    // A hold-summoned panel can no longer observe the release of the old chord.
    if (wasShownByHold) this.callbacks.onRelease()
    return { ok: true, error: null, status: this.getStatus() }
  }

  /**
   * Esc / close while the chord is still physically held: hide now, but do not
   * let auto-repeat or the eventual release re-open or double-trigger anything.
   */
  suppressCurrentHold(): void {
    if (this.mode !== 'hold' || !this.keyDown) return
    this.suppressUntilRelease = true
    this.clearShowTimer()
    this.shownByHotkey = false
  }

  /** Main window hid through another path (tray, pin toggle, etc.). */
  notifyWindowHidden(): void {
    if (this.mode === 'toggle') {
      // A press during the exit animation has already armed the next show
      // cycle; keeping it means that press is not swallowed when the old
      // window finishes closing.
      if (this.showTimer !== null) return
      this.toggleOn = false
      return
    }
    this.clearShowTimer()
  }

  private handleTriggered(): void {
    if (!this.registered || !this.spec) return
    if (this.mode === 'toggle') {
      this.handleToggleTriggered()
    } else {
      this.handleHoldTriggered()
    }
  }

  // -------------------------------------------------------------------------
  // Hold mode
  // -------------------------------------------------------------------------

  private handleHoldTriggered(): void {
    if (this.keyDown) {
      // OS auto-repeat while the chord is still held.
      log.debug('hotkey', 'ignoring repeated trigger while chord is held')
      return
    }
    if (!this.spec) return

    this.keyDown = true
    this.suppressUntilRelease = false
    this.shownByHotkey = false
    this.upSamples = 0
    this.notifyHoldChange()

    this.startPolling()
    this.holdFailsafeTimer = setTimeout(() => {
      log.warn('hotkey', 'hold failsafe fired; resetting stuck hold state')
      this.resetHoldState()
    }, MAX_HOLD_FAILSAFE_MS)

    this.clearShowTimer()
    this.showTimer = setTimeout(() => {
      this.showTimer = null
      if (!this.keyDown || this.suppressUntilRelease || !this.spec) return
      let down = false
      try {
        down = this.polling.isChordDown(this.spec)
      } catch (error) {
        this.handlePollingFailure(error)
        return
      }
      if (!down) {
        // The key was released between poll ticks; let the next tick debounce it.
        log.debug('hotkey', 'chord no longer down when threshold elapsed')
        return
      }
      this.shownByHotkey = true
      log.info('hotkey', `hold threshold ${this.thresholdMs}ms reached; showing window`)
      this.callbacks.onShow()
    }, this.thresholdMs)

    log.debug('hotkey', 'trigger received; waiting for hold threshold')
  }

  private startPolling(): void {
    if (this.pollTimer || !this.polling.available) return
    this.pollTimer = setInterval(() => this.pollTick(), HOTKEY_POLL_INTERVAL_MS)
  }

  private pollTick(): void {
    if (!this.keyDown || !this.spec) return
    let down = false
    try {
      down = this.polling.isChordDown(this.spec)
    } catch (error) {
      this.handlePollingFailure(error)
      return
    }
    if (down) {
      this.upSamples = 0
      return
    }
    this.upSamples += 1
    if (this.upSamples >= RELEASE_DEBOUNCE_SAMPLES) {
      this.handleHoldRelease()
    }
  }

  private handleHoldRelease(): void {
    const wasShown = this.shownByHotkey && !this.suppressUntilRelease
    const wasWaiting = this.showTimer !== null
    const wasSuppressed = this.suppressUntilRelease
    this.clearTimers()
    this.keyDown = false
    this.suppressUntilRelease = false
    this.shownByHotkey = false
    this.upSamples = 0
    this.releaseRestoredModifiers()
    this.notifyHoldChange()

    if (wasShown) {
      log.info('hotkey', 'chord released; requesting hide')
      this.callbacks.onRelease()
    } else if (wasSuppressed) {
      log.debug('hotkey', 'chord released after suppression; ready for next press')
    } else if (wasWaiting) {
      log.debug('hotkey', 'released before hold threshold; no show')
    }
  }

  private handlePollingFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    const wasShown = this.mode === 'hold' && this.keyDown && this.shownByHotkey && !this.suppressUntilRelease
    log.error('hotkey', 'native key polling failed; falling back to toggle mode', error)
    // Clean up through the real polling object before it is replaced.
    this.dragMask = null
    this.releaseRestoredModifiers()
    this.polling = {
      available: false,
      error: message,
      isChordDown: () => false,
      isLeftMouseDown: () => false,
      isVirtualKeyDown: () => false,
      isModifierSideDown: () => false,
      sendModifierKey: () => undefined
    }
    this.mode = 'toggle'
    this.resetHoldState()
    this.toggleOn = false
    if (wasShown) {
      // The window is visible because of a hold we can no longer track; hide
      // it now so the next press starts a clean toggle cycle. (If the window
      // is pinned, the main process ignores this release.)
      log.warn('hotkey', 'polling failed during a hold; releasing the visible window')
      this.callbacks.onRelease()
    }
  }

  private resetHoldState(): void {
    this.clearTimers()
    this.keyDown = false
    this.suppressUntilRelease = false
    this.shownByHotkey = false
    this.upSamples = 0
    this.dragMask = null
    this.releaseRestoredModifiers()
    this.notifyHoldChange()
  }

  // -------------------------------------------------------------------------
  // Toggle fallback mode
  // -------------------------------------------------------------------------

  private handleToggleTriggered(): void {
    const now = Date.now()
    const gap = now - this.lastToggleTriggerAt
    this.lastToggleTriggerAt = now

    if (!this.toggleOn) {
      this.toggleOn = true
      this.clearShowTimer()
      this.showTimer = setTimeout(() => {
        this.showTimer = null
        if (!this.toggleOn) return
        log.info('hotkey', `toggle mode: showing window after ${this.thresholdMs}ms`)
        this.callbacks.onShow()
      }, this.thresholdMs)
      return
    }

    // While the OS repeats the hotkey we see events every few dozen ms; a real
    // second press arrives after a gap. This is a fallback, not true keyup.
    if (gap < TOGGLE_REPEAT_GUARD_MS) {
      log.debug('hotkey', 'ignoring repeated toggle trigger')
      return
    }

    this.toggleOn = false
    this.clearShowTimer()
    log.info('hotkey', 'toggle mode: second press; requesting hide')
    this.callbacks.onRelease()
  }

  // -------------------------------------------------------------------------
  // Timers
  // -------------------------------------------------------------------------

  private clearShowTimer(): void {
    if (this.showTimer) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }
  }

  private clearTimers(): void {
    this.clearShowTimer()
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.holdFailsafeTimer) {
      clearTimeout(this.holdFailsafeTimer)
      this.holdFailsafeTimer = null
    }
  }
}
