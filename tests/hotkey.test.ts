import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn()
  }
}))

vi.mock('../src/main/logger', () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn()
  }
}))

import { globalShortcut } from 'electron'
import { HoldHotkeyController, type HotkeyCallbacks } from '../src/main/hotkey'
import type { NativePolling } from '../src/main/native/keys'

const registerMock = vi.mocked(globalShortcut.register)
const unregisterMock = vi.mocked(globalShortcut.unregister)

class FakePolling implements NativePolling {
  available = true
  error: string | null = null
  chordDown = false
  mouseDown = false
  fail = false
  /** Async state per physical key, e.g. 0x5a for Z. */
  keys = new Map<number, boolean>()
  /** Async state per modifier side, e.g. sides.shift.left. */
  sides: Record<'control' | 'alt' | 'shift', { left: boolean; right: boolean }> = {
    control: { left: false, right: false },
    alt: { left: false, right: false },
    shift: { left: false, right: false }
  }
  sent: Array<{ modifier: string; side: string; down: boolean }> = []

  isChordDown(): boolean {
    if (this.fail) throw new Error('polling exploded')
    return this.chordDown
  }

  isLeftMouseDown(): boolean {
    return this.mouseDown
  }

  isVirtualKeyDown(vk: number): boolean {
    return this.keys.get(vk) ?? false
  }

  isModifierSideDown(modifier: 'control' | 'alt' | 'shift', side: 'left' | 'right'): boolean {
    return this.sides[modifier][side]
  }

  sendModifierKey(modifier: 'control' | 'alt' | 'shift', side: 'left' | 'right', down: boolean): void {
    this.sent.push({ modifier, side, down })
    this.sides[modifier][side] = down
  }
}

interface Harness {
  controller: HoldHotkeyController
  polling: FakePolling
  onShow: ReturnType<typeof vi.fn>
  onRelease: ReturnType<typeof vi.fn>
  onHoldChange: ReturnType<typeof vi.fn>
  trigger: () => void
}

function createHarness(options?: { available?: boolean; thresholdMs?: number }): Harness {
  const polling = new FakePolling()
  if (options?.available === false) polling.available = false
  const onShow = vi.fn()
  const onRelease = vi.fn()
  const onHoldChange = vi.fn()
  const callbacks: HotkeyCallbacks = { onShow, onRelease, onHoldChange }
  const controller = new HoldHotkeyController(options?.thresholdMs ?? 180, callbacks, polling)
  registerMock.mockClear()
  const status = controller.start('Control+Shift+Space')
  expect(status.registered).toBe(true)
  const callback = registerMock.mock.calls.at(-1)?.[1] as (() => void) | undefined
  expect(callback).toBeTypeOf('function')
  return { controller, polling, onShow, onRelease, onHoldChange, trigger: () => callback?.() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  registerMock.mockReset()
  registerMock.mockImplementation(() => true)
  unregisterMock.mockReset()
  delete process.env.MISTDOCK_FORCE_TOGGLE
  delete process.env.MISTDOCK_DEBUG
})

afterEach(() => {
  vi.useRealTimers()
})

describe('HoldHotkeyController registration', () => {
  it('registers the parsed accelerator and reports the hold mode', () => {
    const h = createHarness()
    expect(registerMock).toHaveBeenCalledWith('Control+Shift+Space', expect.any(Function))
    expect(h.controller.getStatus()).toMatchObject({
      accelerator: 'Control+Shift+Space',
      label: 'Ctrl + Shift + Space',
      registered: true,
      holdMode: 'hold',
      pollingAvailable: true,
      pollingError: null,
      lastError: null
    })
    h.controller.stop()
    expect(unregisterMock).toHaveBeenCalledWith('Control+Shift+Space')
    expect(h.controller.getStatus().registered).toBe(false)
  })

  it('reports invalid shortcuts without registering', () => {
    const polling = new FakePolling()
    const controller = new HoldHotkeyController(180, { onShow: vi.fn(), onRelease: vi.fn() }, polling)
    registerMock.mockClear()

    const noModifier = controller.start('Space')
    expect(noModifier.registered).toBe(false)
    expect(noModifier.lastError).toContain('修饰键')
    expect(registerMock).not.toHaveBeenCalled()

    const escape = controller.start('Control+Shift+Escape')
    expect(escape.registered).toBe(false)
    expect(escape.lastError).toContain('Esc')
    expect(registerMock).not.toHaveBeenCalled()
  })

  it('reports a conflict when globalShortcut.register returns false', () => {
    registerMock.mockImplementationOnce(() => false)
    const controller = new HoldHotkeyController(180, { onShow: vi.fn(), onRelease: vi.fn() }, new FakePolling())
    const status = controller.start('Control+Shift+Space')
    expect(status.registered).toBe(false)
    expect(status.lastError).toContain('注册失败')
  })

  it('unregisters the previous accelerator when restarted', () => {
    const h = createHarness()
    h.controller.start('Alt+Space')
    expect(unregisterMock).toHaveBeenCalledWith('Control+Shift+Space')
    expect(registerMock).toHaveBeenLastCalledWith('Alt+Space', expect.any(Function))
    expect(h.controller.getStatus().accelerator).toBe('Alt+Space')
  })
})

describe('HoldHotkeyController hold mode', () => {
  it('does nothing before the threshold and shows exactly when it elapses', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()

    expect(h.controller.isHolding()).toBe(true)
    vi.advanceTimersByTime(179)
    expect(h.onShow).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    expect(h.onRelease).not.toHaveBeenCalled()
  })

  it('respects a custom threshold', () => {
    const h = createHarness({ thresholdMs: 400 })
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(399)
    expect(h.onShow).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('ignores auto-repeat triggers while the chord is held', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    h.trigger()
    vi.advanceTimersByTime(180)
    h.trigger()
    vi.advanceTimersByTime(200)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('requests hide once after two release samples', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    h.polling.chordDown = false
    vi.advanceTimersByTime(16)
    expect(h.onRelease).not.toHaveBeenCalled()
    vi.advanceTimersByTime(16)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
    expect(h.controller.isHolding()).toBe(false)

    vi.advanceTimersByTime(500)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
  })

  it('debounces a single noisy up-sample', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)

    h.polling.chordDown = false
    vi.advanceTimersByTime(16)
    h.polling.chordDown = true
    vi.advanceTimersByTime(64)
    expect(h.onRelease).not.toHaveBeenCalled()

    h.polling.chordDown = false
    vi.advanceTimersByTime(32)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
  })

  it('cancels a quick tap released before the threshold', () => {
    const h = createHarness({ thresholdMs: 180 })
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(60)
    h.polling.chordDown = false
    vi.advanceTimersByTime(64)

    expect(h.onShow).not.toHaveBeenCalled()
    expect(h.onRelease).not.toHaveBeenCalled()
    expect(h.controller.isHolding()).toBe(false)

    // The next real hold still works.
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('does not show when the chord is already up at the threshold boundary', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(170)
    h.polling.chordDown = false
    vi.advanceTimersByTime(64)

    expect(h.onShow).not.toHaveBeenCalled()
    expect(h.onRelease).not.toHaveBeenCalled()
  })

  it('suppresses the current hold after the window hid itself (Esc/close) until release', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    h.controller.suppressCurrentHold()
    // Auto-repeat while the key is somehow still held must not re-show.
    h.trigger()
    h.polling.chordDown = false
    vi.advanceTimersByTime(64)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    expect(h.onRelease).not.toHaveBeenCalled()
    expect(h.controller.isHolding()).toBe(false)

    // A fresh press afterwards is handled normally.
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(2)
  })

  it('suppressing before the threshold prevents showing', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(100)
    h.controller.suppressCurrentHold()
    vi.advanceTimersByTime(200)
    expect(h.onShow).not.toHaveBeenCalled()
    expect(h.onRelease).not.toHaveBeenCalled()
  })

  it('suppressCurrentHold is a no-op when nothing is held', () => {
    const h = createHarness()
    h.controller.suppressCurrentHold()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('resets a stuck hold after the 60s failsafe', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(60_000)
    expect(h.controller.isHolding()).toBe(false)
    expect(h.onRelease).not.toHaveBeenCalled()

    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(2)
  })

  it('falls back to toggle mode when native polling throws', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(100)
    h.polling.fail = true
    vi.advanceTimersByTime(16)

    const status = h.controller.getStatus()
    expect(status.holdMode).toBe('toggle')
    expect(status.pollingAvailable).toBe(false)
    expect(status.pollingError).toBe('polling exploded')
    expect(h.onShow).not.toHaveBeenCalled()
    expect(h.controller.isHolding()).toBe(false)

    h.polling.fail = false
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    expect(h.controller.isHolding()).toBe(true)
  })

  it('hides a hold-shown window when native polling fails mid-hold, then behaves as toggle', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    h.polling.fail = true
    vi.advanceTimersByTime(16)
    expect(h.controller.getStatus().holdMode).toBe('toggle')
    expect(h.onRelease).toHaveBeenCalledTimes(1)
    expect(h.controller.isHolding()).toBe(false)

    h.polling.fail = false
    // First press after the failure shows again...
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(2)
    expect(h.controller.isHolding()).toBe(true)
    // ...and a later press hides, like a normal toggle cycle.
    vi.advanceTimersByTime(400)
    h.trigger()
    expect(h.onRelease).toHaveBeenCalledTimes(2)
  })

  it('does not call onRelease when polling fails before the window was shown', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(100)
    h.polling.fail = true
    vi.advanceTimersByTime(16)
    expect(h.controller.getStatus().holdMode).toBe('toggle')
    expect(h.onShow).not.toHaveBeenCalled()
    expect(h.onRelease).not.toHaveBeenCalled()
  })
})

describe('HoldHotkeyController hold-state notifications', () => {
  it('reports the chord as held as soon as it is pressed and released after the release debounce', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    expect(h.onHoldChange.mock.calls).toEqual([[true]])

    // Auto-repeat while held must not re-notify.
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onHoldChange.mock.calls).toEqual([[true]])

    h.polling.chordDown = false
    vi.advanceTimersByTime(16)
    expect(h.onHoldChange.mock.calls).toEqual([[true]])
    vi.advanceTimersByTime(16)
    expect(h.onHoldChange.mock.calls).toEqual([[true], [false]])
  })

  it('does not report held for a quick tap released before the threshold', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    h.polling.chordDown = false
    vi.advanceTimersByTime(64)
    expect(h.onShow).not.toHaveBeenCalled()
    expect(h.onHoldChange.mock.calls).toEqual([[true], [false]])
  })

  it('reports released when a hold is rebound, reset by the failsafe or stopped', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    h.controller.rebind('Shift+Z')
    expect(h.onHoldChange.mock.calls).toEqual([[true], [false]])

    h.onHoldChange.mockClear()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(60_000)
    expect(h.onHoldChange.mock.calls).toEqual([[true], [false]])

    h.onHoldChange.mockClear()
    h.polling.chordDown = true
    h.trigger()
    h.controller.stop()
    expect(h.onHoldChange.mock.calls).toEqual([[true], [false]])
  })

  it('reports released when polling fails mid-hold and stays silent in toggle mode', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    h.polling.fail = true
    vi.advanceTimersByTime(16)
    expect(h.onHoldChange.mock.calls).toEqual([[true], [false]])

    // Toggle mode: a press shows the panel but the chord is not "held".
    h.onHoldChange.mockClear()
    h.polling.fail = false
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(2)
    expect(h.onHoldChange).not.toHaveBeenCalled()
  })

  it('never reports held at startup in toggle mode', () => {
    const h = createHarness({ available: false })
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    expect(h.onHoldChange).not.toHaveBeenCalled()
  })
})

describe('HoldHotkeyController drag-out modifier masking', () => {
  function shiftZHarness(): Harness {
    const h = createHarness({ thresholdMs: 40 })
    expect(h.controller.rebind('Shift+Z').ok).toBe(true)
    return h
  }
  const events = (h: Harness): string[] =>
    h.polling.sent.map((e) => `${e.modifier}.${e.side}:${e.down ? 'down' : 'up'}`)

  it('masks the chord modifiers during the drag and restores them while the trigger key is still down', () => {
    const h = shiftZHarness()
    h.polling.chordDown = true
    h.polling.keys.set(0x5a, true)
    h.polling.sides.shift.left = true
    h.trigger()
    vi.advanceTimersByTime(40)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    h.controller.beginDragOutMask()
    expect(events(h)).toEqual(['shift.left:up'])
    expect(h.polling.sides.shift.left).toBe(false)

    // Polling is paused: the synthetic release must not look like a key-up.
    vi.advanceTimersByTime(500)
    expect(h.onRelease).not.toHaveBeenCalled()

    h.controller.endDragOutMask()
    expect(events(h)).toEqual(['shift.left:up', 'shift.left:down'])
    expect(h.polling.sides.shift.left).toBe(true)

    // Letting go after the drag hides the panel and cleans the synthetic press.
    h.polling.chordDown = false
    vi.advanceTimersByTime(32)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
    expect(events(h)).toEqual(['shift.left:up', 'shift.left:down', 'shift.left:up'])
    expect(h.controller.isHolding()).toBe(false)
  })

  it('does not restore modifiers when the user already let go during the drag', () => {
    const h = shiftZHarness()
    h.polling.chordDown = true
    h.polling.keys.set(0x5a, true)
    h.polling.sides.shift.left = true
    h.trigger()
    vi.advanceTimersByTime(40)

    h.controller.beginDragOutMask()
    // The trigger key is released while the blocking OLE drag loop is running.
    h.polling.keys.set(0x5a, false)
    h.polling.chordDown = false
    h.controller.endDragOutMask()
    expect(events(h)).toEqual(['shift.left:up'])

    vi.advanceTimersByTime(32)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
  })

  it('masks every pressed side of Ctrl and Shift for the default chord', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.polling.sides.control.left = true
    h.polling.sides.shift.right = true
    h.polling.keys.set(0x20, true)
    h.trigger()
    vi.advanceTimersByTime(180)

    h.controller.beginDragOutMask()
    expect(events(h)).toEqual(['control.left:up', 'shift.right:up'])
    h.controller.endDragOutMask()
    expect(events(h)).toEqual([
      'control.left:up',
      'shift.right:up',
      'control.left:down',
      'shift.right:down'
    ])
  })

  it('leaves Ctrl-only chords untouched and is a no-op when nothing is held', () => {
    const h = createHarness()
    expect(h.controller.rebind('Control+K').ok).toBe(true)
    h.controller.beginDragOutMask()
    expect(h.polling.sent).toEqual([])

    h.polling.chordDown = true
    h.polling.sides.control.left = true
    h.trigger()
    vi.advanceTimersByTime(180)
    h.controller.beginDragOutMask()
    expect(h.polling.sent).toEqual([])
  })

  it('cleans up restored modifiers when the hold is stopped or reset', () => {
    const h = shiftZHarness()
    h.polling.chordDown = true
    h.polling.keys.set(0x5a, true)
    h.polling.sides.shift.left = true
    h.trigger()
    vi.advanceTimersByTime(40)
    h.controller.beginDragOutMask()
    h.controller.endDragOutMask()
    h.controller.stop()
    expect(events(h)).toEqual(['shift.left:up', 'shift.left:down', 'shift.left:up'])
    expect(h.polling.sides.shift.left).toBe(false)
  })
})

describe('HoldHotkeyController toggle fallback', () => {
  it('uses toggle mode when polling is unavailable at startup', () => {
    const h = createHarness({ available: false })
    expect(h.controller.getStatus().holdMode).toBe('toggle')
    expect(h.controller.getStatus().pollingAvailable).toBe(false)
  })

  it('forces toggle mode with MISTDOCK_FORCE_TOGGLE=1', () => {
    process.env.MISTDOCK_FORCE_TOGGLE = '1'
    const h = createHarness()
    expect(h.controller.getStatus().holdMode).toBe('toggle')
  })

  it('first press shows after the threshold, a later press hides', () => {
    const h = createHarness({ available: false })
    h.trigger()
    vi.advanceTimersByTime(179)
    expect(h.onShow).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    expect(h.controller.isHolding()).toBe(true)

    vi.advanceTimersByTime(400)
    h.trigger()
    expect(h.onRelease).toHaveBeenCalledTimes(1)
    expect(h.controller.isHolding()).toBe(false)
  })

  it('ignores OS auto-repeat triggers arriving faster than the repeat guard', () => {
    const h = createHarness({ available: false })
    h.trigger()
    vi.advanceTimersByTime(60)
    h.trigger()
    vi.advanceTimersByTime(60)
    h.trigger()
    vi.advanceTimersByTime(60)
    expect(h.onRelease).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('notifyWindowHidden resets toggle state so the next press shows again', () => {
    const h = createHarness({ available: false })
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    h.controller.notifyWindowHidden()
    expect(h.controller.isHolding()).toBe(false)

    vi.advanceTimersByTime(1000)
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(2)
    expect(h.onRelease).not.toHaveBeenCalled()
  })

  it('resets the toggle state when the window was hidden by another path (Esc / tray)', () => {
    const h = createHarness({ available: false, thresholdMs: 300 })
    h.trigger()
    vi.advanceTimersByTime(300)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    // Window becomes visible, then is dismissed externally while no new press is pending.
    h.controller.notifyWindowHidden()
    expect(h.controller.isHolding()).toBe(false)
    h.trigger()
    vi.advanceTimersByTime(300)
    expect(h.onShow).toHaveBeenCalledTimes(2)
  })

  it('keeps a toggle press made during the hide animation when the old window finishes closing', () => {
    const h = createHarness({ available: false })
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)

    // Second press requests hide; the main process starts the ~180ms exit.
    vi.advanceTimersByTime(400)
    h.trigger()
    expect(h.onRelease).toHaveBeenCalledTimes(1)

    // Third press arrives mid-exit and arms a fresh show cycle.
    vi.advanceTimersByTime(60)
    h.trigger()
    expect(h.controller.isHolding()).toBe(true)
    vi.advanceTimersByTime(60)

    // The old window finishes closing and notifies the controller.
    h.controller.notifyWindowHidden()
    expect(h.controller.isHolding()).toBe(true)

    vi.advanceTimersByTime(120)
    expect(h.onShow).toHaveBeenCalledTimes(2)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
  })
})

describe('HoldHotkeyController.rebind (settings)', () => {
  it('unregisters the old chord, registers the new one and reports the new label', () => {
    const h = createHarness()
    registerMock.mockClear()
    unregisterMock.mockClear()

    const result = h.controller.rebind('ctrl+alt+k')
    expect(result.ok).toBe(true)
    expect(result.error).toBeNull()
    expect(unregisterMock).toHaveBeenCalledWith('Control+Shift+Space')
    expect(registerMock).toHaveBeenCalledWith('Control+Alt+K', expect.any(Function))
    expect(result.status).toMatchObject({
      accelerator: 'Control+Alt+K',
      label: 'Ctrl + Alt + K',
      registered: true,
      lastError: null
    })

    // The new registration drives the hold gesture.
    const callback = registerMock.mock.calls.at(-1)?.[1] as () => void
    h.polling.chordDown = true
    callback()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('is a no-op when the new chord is the same as the current one', () => {
    const h = createHarness()
    registerMock.mockClear()
    unregisterMock.mockClear()
    const result = h.controller.rebind('ctrl+shift+space')
    expect(result.ok).toBe(true)
    expect(unregisterMock).not.toHaveBeenCalled()
    expect(registerMock).not.toHaveBeenCalled()
    expect(result.status.label).toBe('Ctrl + Shift + Space')
  })

  it('restores the previous chord when the new one is taken by another app', () => {
    const h = createHarness()
    registerMock.mockReset()
    registerMock.mockImplementationOnce(() => false).mockImplementationOnce(() => true)
    unregisterMock.mockClear()

    const result = h.controller.rebind('Control+Alt+K')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Ctrl + Alt + K')
    expect(result.error).toContain('已被其他应用占用')
    expect(result.error).toContain('已保留原快捷键')
    expect(unregisterMock).toHaveBeenCalledWith('Control+Shift+Space')
    expect(registerMock.mock.calls.map(([accelerator]) => accelerator)).toEqual([
      'Control+Alt+K',
      'Control+Shift+Space'
    ])
    expect(result.status).toMatchObject({
      accelerator: 'Control+Shift+Space',
      label: 'Ctrl + Shift + Space',
      registered: true
    })

    // The restored registration still triggers the hold gesture.
    const restoredCallback = registerMock.mock.calls.at(-1)?.[1] as () => void
    h.polling.chordDown = true
    restoredCallback()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
  })

  it('reports when neither the new nor the previous chord can be registered', () => {
    const h = createHarness()
    registerMock.mockReset()
    registerMock.mockImplementation(() => false)
    const result = h.controller.rebind('Control+Alt+K')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('未能恢复')
    expect(result.status.registered).toBe(false)
    expect(result.status.accelerator).toBe('Control+Shift+Space')
  })

  it('rejects invalid shortcuts without touching the current registration', () => {
    const h = createHarness()
    registerMock.mockClear()
    unregisterMock.mockClear()
    const noModifier = h.controller.rebind('k')
    expect(noModifier.ok).toBe(false)
    expect(noModifier.error).toContain('修饰键')
    const escape = h.controller.rebind('Control+Escape')
    expect(escape.ok).toBe(false)
    expect(escape.error).toContain('Esc')
    expect(unregisterMock).not.toHaveBeenCalled()
    expect(registerMock).not.toHaveBeenCalled()
    expect(h.controller.getStatus().registered).toBe(true)
  })

  it('releases a panel that was summoned by holding the old chord', () => {
    const h = createHarness()
    h.polling.chordDown = true
    h.trigger()
    vi.advanceTimersByTime(180)
    expect(h.onShow).toHaveBeenCalledTimes(1)
    expect(h.onRelease).not.toHaveBeenCalled()

    const result = h.controller.rebind('Control+Alt+K')
    expect(result.ok).toBe(true)
    expect(h.onRelease).toHaveBeenCalledTimes(1)
    expect(h.controller.isHolding()).toBe(false)
  })
})
