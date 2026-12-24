import {
  DISC_DROPPED_TIMEOUT_MS,
  DISC_DRAG_THRESHOLD_PX,
  DISC_FOLLOW_THRESHOLD_PX,
  DISC_MOUSEUP_GRACE_MS,
  DISC_SESSION_MAX_MS,
  DISC_WAITING_TIMEOUT_MS,
  DISC_WHEEL_QUIET_MS,
  type Point
} from '@shared/disc'

/**
 * Pure state machine for the quick-collect gesture (Filee's GestureDetector
 * idea, with Space as the trigger key):
 *
 *   Space held → left button down (Explorer/desktop, panel hidden) → pending
 *   cursor moves past the threshold → waiting (invisible drop window at cursor)
 *   DragEnter with files → visible (ring) → drop on a slice → dropped (result)
 *
 * Explorer cancels a file drag as soon as a new key is pressed, so Space only
 * counts when it was already held at mouse-down. Releasing Space cancels a
 * waiting/visible ring; the OLE drag itself keeps going until the user drops.
 * Timers are logical deadlines checked by `tick(now)`; the controller drives
 * `tick` while a gesture is active, tests drive it with a fake clock.
 */

export type DiscGestureState = 'idle' | 'pending' | 'waiting' | 'visible' | 'settling' | 'dropped'

export type DiscEndReason =
  | 'space-up'
  | 'escape'
  | 'no-files'
  | 'left-up'
  | 'waiting-timeout'
  | 'left-up-timeout'
  | 'cancelled'
  | 'done'
  | 'drop-timeout'
  | 'session-timeout'
  /** Quick-collect was switched off in the settings while a gesture was active. */
  | 'disabled'

export interface DiscGestureCallbacks {
  /** Show the waiting window at (x, y): physical screen pixels. */
  onArm: (x: number, y: number) => void
  /** A waiting window follows the cursor (physical screen pixels). */
  onFollow: (x: number, y: number) => void
  /** The gesture is over; hide the window. */
  onEnd: (reason: DiscEndReason) => void
  /** Tab or wheel turned the visible ring to another page. */
  onFlip: (delta: number) => void
}

export interface DiscGestureOptions {
  /** True when the gesture may start here (shell foreground, panel hidden…). */
  canArm: () => boolean
  /** Clock in milliseconds (injectable for tests). */
  now?: () => number
  dragThresholdPx?: number
  followThresholdPx?: number
}

const ACTIVE_STATES: ReadonlySet<DiscGestureState> = new Set([
  'waiting',
  'visible',
  'settling',
  'dropped'
])

export class DiscGesture {
  private state: DiscGestureState = 'idle'
  private readonly callbacks: DiscGestureCallbacks
  private readonly options: DiscGestureOptions
  private readonly now: () => number
  private readonly dragThreshold: number
  private readonly followThreshold: number

  private spaceDown = false
  private leftDown = false
  private downPoint: Point | null = null
  private placedPoint: Point | null = null
  private startedAt = 0
  private deadline = 0
  private deadlineReason: DiscEndReason | null = null
  private lastWheelAt = Number.NEGATIVE_INFINITY

  constructor(callbacks: DiscGestureCallbacks, options: DiscGestureOptions) {
    this.callbacks = callbacks
    this.options = options
    this.now = options.now ?? (() => Date.now())
    this.dragThreshold = options.dragThresholdPx ?? DISC_DRAG_THRESHOLD_PX
    this.followThreshold = options.followThresholdPx ?? DISC_FOLLOW_THRESHOLD_PX
  }

  getState(): DiscGestureState {
    return this.state
  }

  /** True between arming and ending (the overlay window is in use). */
  isActive(): boolean {
    return this.state !== 'idle'
  }

  /** The physical state of the Space key (for diagnostics in tests). */
  isSpaceDown(): boolean {
    return this.spaceDown
  }

  // -------------------------------------------------------------------------
  // Physical input
  // -------------------------------------------------------------------------

  keySpaceDown(): void {
    // Auto-repeat while Space is held arrives as more key-down events.
    if (this.spaceDown) return
    this.spaceDown = true
    // A Space pressed after the button went down does not arm: Explorer would
    // cancel the drag on that key press anyway, and other apps use Space+drag
    // for panning.
  }

  keySpaceUp(): void {
    if (!this.spaceDown) return
    this.spaceDown = false
    if (this.state === 'pending') {
      this.toIdle()
    } else if (this.state === 'waiting' || this.state === 'visible' || this.state === 'settling') {
      this.finish('space-up')
    }
  }

  mouseDown(x: number, y: number): void {
    if (this.leftDown) return
    this.leftDown = true
    this.downPoint = { x, y }
    if (this.state === 'idle' && this.spaceDown && this.canArm()) {
      this.state = 'pending'
    }
  }

  mouseMove(x: number, y: number): void {
    if (this.state === 'pending') {
      const down = this.downPoint
      if (!this.spaceDown || !this.leftDown || !down) {
        this.toIdle()
        return
      }
      if (Math.hypot(x - down.x, y - down.y) <= this.dragThreshold) return
      if (!this.canArm()) {
        this.toIdle()
        return
      }
      this.arm(x, y)
      return
    }
    if (this.state === 'waiting') {
      const placed = this.placedPoint
      if (!placed) return
      if (Math.hypot(x - placed.x, y - placed.y) <= this.followThreshold) return
      this.placedPoint = { x, y }
      this.callbacks.onFollow(x, y)
    }
  }

  mouseUp(_x: number, _y: number): void {
    if (!this.leftDown) return
    this.leftDown = false
    switch (this.state) {
      case 'pending':
        this.toIdle()
        break
      case 'waiting':
        this.finish('left-up')
        break
      case 'visible':
        // The hook reports the release a few milliseconds before the renderer
        // receives `drop`; wait for the drop (or give up after the grace).
        this.state = 'settling'
        this.setDeadline(this.now() + DISC_MOUSEUP_GRACE_MS, 'left-up-timeout')
        break
      default:
        break
    }
  }

  wheel(rotation: number): void {
    if (this.state !== 'visible') return
    // rotation 0 is a horizontal tilt wheel; only the vertical wheel flips pages.
    if (rotation === 0) return
    const now = this.now()
    if (now - this.lastWheelAt < DISC_WHEEL_QUIET_MS) return
    this.lastWheelAt = now
    // Upward scroll (negative rotation) turns to the previous page.
    this.callbacks.onFlip(rotation > 0 ? 1 : -1)
  }

  tabKey(shift: boolean): void {
    if (this.state !== 'visible') return
    this.callbacks.onFlip(shift ? -1 : 1)
  }

  escape(): void {
    if (this.state === 'pending') {
      this.toIdle()
    } else if (this.state === 'waiting' || this.state === 'visible' || this.state === 'settling') {
      this.finish('escape')
    }
  }

  // -------------------------------------------------------------------------
  // Renderer-reported drag lifecycle
  // -------------------------------------------------------------------------

  /** The overlay's DOM received `dragenter`; `hasFiles` is false for text/selections. */
  dragEntered(hasFiles: boolean): void {
    if (this.state !== 'waiting') return
    if (hasFiles) {
      this.state = 'visible'
      this.setDeadline(this.startedAt + DISC_SESSION_MAX_MS, 'session-timeout')
    } else {
      this.finish('no-files')
    }
  }

  /**
   * The renderer dropped on a slice and asked to add the entries. Returns
   * false when the gesture was already cancelled (released Space, timeout):
   * the late drop must then be ignored.
   */
  dropAccepted(): boolean {
    if (this.state !== 'visible' && this.state !== 'settling') return false
    this.state = 'dropped'
    this.setDeadline(this.now() + DISC_DROPPED_TIMEOUT_MS, 'drop-timeout')
    return true
  }

  /** The renderer finished its result animation (or cancelled a drop in the hole). */
  sessionDone(): void {
    switch (this.state) {
      case 'waiting':
      case 'visible':
      case 'settling':
        this.finish('cancelled')
        break
      case 'dropped':
        this.finish('done')
        break
      case 'pending':
        this.toIdle()
        break
      default:
        break
    }
  }

  /** Advances deadlines. The controller calls this while the gesture is active. */
  tick(now = this.now()): void {
    if (!ACTIVE_STATES.has(this.state) || !this.deadlineReason) return
    if (now >= this.deadline) this.finish(this.deadlineReason)
  }

  /** Abandons any gesture without notifying (shutdown / hook failure). */
  reset(): void {
    this.spaceDown = false
    this.leftDown = false
    this.toIdle()
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private canArm(): boolean {
    try {
      return this.options.canArm()
    } catch {
      return false
    }
  }

  private arm(x: number, y: number): void {
    const now = this.now()
    this.state = 'waiting'
    this.placedPoint = { x, y }
    this.startedAt = now
    this.setDeadline(now + DISC_WAITING_TIMEOUT_MS, 'waiting-timeout')
    this.callbacks.onArm(x, y)
  }

  private setDeadline(at: number, reason: DiscEndReason): void {
    this.deadline = at
    this.deadlineReason = reason
  }

  private toIdle(): void {
    this.state = 'idle'
    this.downPoint = null
    this.placedPoint = null
    this.startedAt = 0
    this.deadline = 0
    this.deadlineReason = null
  }

  private finish(reason: DiscEndReason): void {
    const notify = ACTIVE_STATES.has(this.state)
    this.toIdle()
    this.deadline = 0
    this.deadlineReason = null
    if (notify) this.callbacks.onEnd(reason)
  }
}
