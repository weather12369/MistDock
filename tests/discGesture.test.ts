import { describe, expect, it, vi } from 'vitest'
import { DiscGesture, type DiscEndReason, type DiscGestureCallbacks } from '../src/main/discGesture'
import {
  DISC_DROPPED_TIMEOUT_MS,
  DISC_DRAG_THRESHOLD_PX,
  DISC_FOLLOW_THRESHOLD_PX,
  DISC_MOUSEUP_GRACE_MS,
  DISC_SESSION_MAX_MS,
  DISC_WAITING_TIMEOUT_MS,
  DISC_WHEEL_QUIET_MS
} from '@shared/disc'

interface Harness {
  gesture: DiscGesture
  onArm: ReturnType<typeof vi.fn>
  onFollow: ReturnType<typeof vi.fn>
  onEnd: ReturnType<typeof vi.fn>
  onFlip: ReturnType<typeof vi.fn>
  ends: () => DiscEndReason[]
  flips: () => number[]
  advance: (ms: number) => void
  tick: () => void
  setAllowed: (value: boolean) => void
}

function createHarness(options: { allowed?: boolean; start?: number } = {}): Harness {
  let now = options.start ?? 10_000
  let allowed = options.allowed ?? true
  const onArm = vi.fn()
  const onFollow = vi.fn()
  const onEnd = vi.fn()
  const onFlip = vi.fn()
  const callbacks: DiscGestureCallbacks = { onArm, onFollow, onEnd, onFlip }
  const gesture = new DiscGesture(callbacks, {
    canArm: () => allowed,
    now: () => now
  })
  return {
    gesture,
    onArm,
    onFollow,
    onEnd,
    onFlip,
    ends: () => onEnd.mock.calls.map((call) => call[0] as DiscEndReason),
    flips: () => onFlip.mock.calls.map((call) => call[0] as number),
    advance: (ms: number) => {
      now += ms
    },
    tick: () => gesture.tick(now),
    setAllowed: (value: boolean) => {
      allowed = value
    }
  }
}

/** Space held → mouse down at (100, 100) → drag past the threshold: waiting. */
function arm(h: Harness, x = 120, y = 100): void {
  h.gesture.keySpaceDown()
  h.gesture.mouseDown(100, 100)
  h.gesture.mouseMove(x, y)
}

/** All the way to the visible ring with a file drag hovering over it. */
function showRing(h: Harness): void {
  arm(h)
  h.gesture.dragEntered(true)
}

describe('DiscGesture arming', () => {
  it('needs Space pressed before the button goes down', () => {
    const h = createHarness()
    h.gesture.mouseDown(100, 100)
    h.gesture.mouseMove(200, 100)
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onArm).not.toHaveBeenCalled()

    // Pressing Space after the button is down never arms either.
    h.gesture.keySpaceDown()
    h.gesture.mouseMove(220, 100)
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onArm).not.toHaveBeenCalled()
  })

  it('arms only after the drag threshold and re-checks canArm', () => {
    const h = createHarness()
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(100, 100)
    expect(h.gesture.getState()).toBe('pending')
    expect(h.gesture.isActive()).toBe(true)

    // Within the threshold: still pending, window not shown yet.
    h.gesture.mouseMove(100 + DISC_DRAG_THRESHOLD_PX, 100)
    expect(h.gesture.getState()).toBe('pending')
    expect(h.onArm).not.toHaveBeenCalled()

    h.gesture.mouseMove(100 + DISC_DRAG_THRESHOLD_PX + 0.5, 100)
    expect(h.gesture.getState()).toBe('waiting')
    expect(h.onArm).toHaveBeenCalledTimes(1)
    expect(h.onArm).toHaveBeenCalledWith(100 + DISC_DRAG_THRESHOLD_PX + 0.5, 100)
  })

  it('never becomes pending when arming is not allowed at mouse-down', () => {
    const h = createHarness({ allowed: false })
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(100, 100)
    expect(h.gesture.getState()).toBe('idle')
    h.gesture.mouseMove(150, 100)
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onArm).not.toHaveBeenCalled()
    expect(h.onEnd).not.toHaveBeenCalled()
  })

  it('re-checks canArm at the moment of arming (panel may have opened mid-drag)', () => {
    const h = createHarness()
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(100, 100)
    h.setAllowed(false)
    h.gesture.mouseMove(150, 100)
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onArm).not.toHaveBeenCalled()
  })

  it('ignores auto-repeat key-downs and tracks the physical Space state', () => {
    const h = createHarness()
    h.gesture.keySpaceDown()
    h.gesture.keySpaceDown()
    h.gesture.keySpaceDown()
    expect(h.gesture.isSpaceDown()).toBe(true)
    h.gesture.keySpaceUp()
    expect(h.gesture.isSpaceDown()).toBe(false)
  })

  it('releasing Space while pending cancels silently; releasing with no button is harmless', () => {
    const h = createHarness()
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(100, 100)
    h.gesture.keySpaceUp()
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onEnd).not.toHaveBeenCalled()
    // A stray key-up without key-down is ignored.
    h.gesture.keySpaceUp()
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onEnd).not.toHaveBeenCalled()
  })

  it('a mouse-up in pending returns to idle without ending a session', () => {
    const h = createHarness()
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(100, 100)
    h.gesture.mouseUp(101, 100)
    expect(h.gesture.getState()).toBe('idle')
    expect(h.onEnd).not.toHaveBeenCalled()
    // Another click with Space still held can arm again.
    h.gesture.mouseDown(100, 100)
    h.gesture.mouseMove(140, 100)
    expect(h.gesture.getState()).toBe('waiting')
  })
})

describe('DiscGesture waiting window', () => {
  it('follows the cursor after the follow threshold', () => {
    const h = createHarness()
    arm(h, 120, 100)
    h.gesture.mouseMove(120 + DISC_FOLLOW_THRESHOLD_PX, 100)
    expect(h.onFollow).not.toHaveBeenCalled()
    h.gesture.mouseMove(120 + DISC_FOLLOW_THRESHOLD_PX + 1, 110)
    expect(h.onFollow).toHaveBeenCalledTimes(1)
    expect(h.onFollow).toHaveBeenLastCalledWith(120 + DISC_FOLLOW_THRESHOLD_PX + 1, 110)
    // Threshold is measured from the last placed point.
    h.gesture.mouseMove(120 + DISC_FOLLOW_THRESHOLD_PX + 5, 110)
    expect(h.onFollow).toHaveBeenCalledTimes(1)
    h.gesture.mouseMove(120 + DISC_FOLLOW_THRESHOLD_PX + 30, 110)
    expect(h.onFollow).toHaveBeenCalledTimes(2)
  })

  it('ends with no-files when a non-file drag enters, and stays waiting otherwise', () => {
    const h = createHarness()
    arm(h)
    h.gesture.dragEntered(false)
    expect(h.ends()).toEqual(['no-files'])
    expect(h.gesture.getState()).toBe('idle')
    // dragEntered is ignored outside the waiting state.
    h.gesture.dragEntered(true)
    expect(h.gesture.getState()).toBe('idle')
  })

  it('ends with left-up when the button is released before the drag is recognised', () => {
    const h = createHarness()
    arm(h)
    h.gesture.mouseUp(130, 100)
    expect(h.ends()).toEqual(['left-up'])
    expect(h.gesture.getState()).toBe('idle')
  })

  it('times out when no drag ever enters', () => {
    const h = createHarness()
    arm(h)
    h.advance(DISC_WAITING_TIMEOUT_MS - 1)
    h.tick()
    expect(h.onEnd).not.toHaveBeenCalled()
    h.advance(1)
    h.tick()
    expect(h.ends()).toEqual(['waiting-timeout'])
    expect(h.gesture.getState()).toBe('idle')
  })

  it('releasing Space cancels the waiting window immediately', () => {
    const h = createHarness()
    arm(h)
    h.gesture.keySpaceUp()
    expect(h.ends()).toEqual(['space-up'])
    expect(h.gesture.getState()).toBe('idle')
    // The OLE drag may still drop on the hidden window; that late drop is refused.
    expect(h.gesture.dropAccepted()).toBe(false)
  })

  it('Escape cancels the waiting window', () => {
    const h = createHarness()
    arm(h)
    h.gesture.escape()
    expect(h.ends()).toEqual(['escape'])
    expect(h.gesture.getState()).toBe('idle')
  })

  it('ignores drop/session reports while waiting', () => {
    const h = createHarness()
    arm(h)
    expect(h.gesture.dropAccepted()).toBe(false)
    h.gesture.sessionDone()
    expect(h.ends()).toEqual(['cancelled'])
  })
})

describe('DiscGesture visible ring', () => {
  it('becomes visible when a file drag enters and arms the session deadline', () => {
    const h = createHarness()
    arm(h)
    h.advance(500)
    h.gesture.dragEntered(true)
    expect(h.gesture.getState()).toBe('visible')
    expect(h.onEnd).not.toHaveBeenCalled()
    // Session deadline counts from arming.
    h.advance(DISC_SESSION_MAX_MS - 501)
    h.tick()
    expect(h.onEnd).not.toHaveBeenCalled()
    h.advance(1)
    h.tick()
    expect(h.ends()).toEqual(['session-timeout'])
  })

  it('flips pages with Tab and the wheel only while visible', () => {
    const h = createHarness()
    arm(h)
    h.gesture.tabKey(false)
    h.gesture.wheel(1)
    expect(h.flips()).toEqual([])

    h.gesture.dragEntered(true)
    h.gesture.tabKey(false)
    h.gesture.tabKey(true)
    expect(h.flips()).toEqual([1, -1])

    // Wheel: positive rotation (scroll down) turns forward, negative backward.
    h.gesture.wheel(1)
    h.gesture.wheel(-1)
    h.gesture.wheel(1)
    expect(h.flips()).toEqual([1, -1, 1])

    // Quiet period: one turn of several notches flips once.
    h.advance(DISC_WHEEL_QUIET_MS - 1)
    h.gesture.wheel(1)
    expect(h.flips()).toEqual([1, -1, 1])
    h.advance(1)
    h.gesture.wheel(-1)
    expect(h.flips()).toEqual([1, -1, 1, -1])

    // Horizontal tilt (rotation 0) never flips.
    h.advance(DISC_WHEEL_QUIET_MS)
    h.gesture.wheel(0)
    expect(h.flips()).toEqual([1, -1, 1, -1])
  })

  it('waits for the drop after the hook reports the button release (settling)', () => {
    const h = createHarness()
    showRing(h)
    h.gesture.mouseUp(140, 100)
    expect(h.gesture.getState()).toBe('settling')
    expect(h.onEnd).not.toHaveBeenCalled()
    // The renderer's drop arrives within the grace period.
    h.advance(4)
    expect(h.gesture.dropAccepted()).toBe(true)
    expect(h.gesture.getState()).toBe('dropped')
    expect(h.onEnd).not.toHaveBeenCalled()
    h.gesture.sessionDone()
    expect(h.ends()).toEqual(['done'])
  })

  it('ends the session when no drop follows the button release', () => {
    const h = createHarness()
    showRing(h)
    h.gesture.mouseUp(140, 100)
    h.advance(DISC_MOUSEUP_GRACE_MS - 1)
    h.tick()
    expect(h.onEnd).not.toHaveBeenCalled()
    h.advance(1)
    h.tick()
    expect(h.ends()).toEqual(['left-up-timeout'])
    expect(h.gesture.dropAccepted()).toBe(false)
  })

  it('releasing Space or pressing Escape hides the ring and refuses a late drop', () => {
    const space = createHarness()
    showRing(space)
    space.gesture.keySpaceUp()
    expect(space.ends()).toEqual(['space-up'])
    expect(space.gesture.dropAccepted()).toBe(false)

    const esc = createHarness()
    showRing(esc)
    esc.gesture.escape()
    expect(esc.ends()).toEqual(['escape'])
    expect(esc.gesture.dropAccepted()).toBe(false)
  })

  it('accepts a drop only once and times out a renderer that never finishes', () => {
    const h = createHarness()
    showRing(h)
    h.gesture.mouseUp(140, 100)
    expect(h.gesture.dropAccepted()).toBe(true)
    expect(h.gesture.dropAccepted()).toBe(false)
    // Space no longer cancels once the drop is being imported.
    h.gesture.keySpaceUp()
    expect(h.gesture.isSpaceDown()).toBe(false)
    expect(h.gesture.getState()).toBe('dropped')
    expect(h.onEnd).not.toHaveBeenCalled()

    h.advance(DISC_DROPPED_TIMEOUT_MS - 1)
    h.tick()
    expect(h.onEnd).not.toHaveBeenCalled()
    h.advance(1)
    h.tick()
    expect(h.ends()).toEqual(['drop-timeout'])
    expect(h.gesture.getState()).toBe('idle')
  })

  it('a cancelled session in the visible state reports cancelled', () => {
    const h = createHarness()
    showRing(h)
    h.gesture.sessionDone()
    expect(h.ends()).toEqual(['cancelled'])
  })
})

describe('DiscGesture reset', () => {
  it('abandons any active gesture without callbacks', () => {
    const h = createHarness()
    showRing(h)
    h.gesture.reset()
    expect(h.gesture.getState()).toBe('idle')
    expect(h.gesture.isSpaceDown()).toBe(false)
    expect(h.onEnd).not.toHaveBeenCalled()
    // Deadlines left behind must not fire later.
    h.advance(10 * 60_000)
    h.tick()
    expect(h.onEnd).not.toHaveBeenCalled()
    // The button is no longer considered held: a fresh mouse-down works.
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(10, 10)
    expect(h.gesture.getState()).toBe('pending')
  })

  it('tick() is a no-op while idle or pending', () => {
    const h = createHarness()
    h.advance(100_000)
    h.tick()
    h.gesture.keySpaceDown()
    h.gesture.mouseDown(10, 10)
    h.advance(100_000)
    h.tick()
    expect(h.onEnd).not.toHaveBeenCalled()
    expect(h.gesture.getState()).toBe('pending')
  })
})
