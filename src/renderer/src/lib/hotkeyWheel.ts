/**
 * Long-press (hold) summoning keeps the shortcut's modifiers physically down
 * for as long as the panel stays open. Chromium then treats the wheel as
 * horizontal scroll (Shift + wheel) or zoom (Ctrl + wheel), so vertical lists
 * never move. While `hotkeyHeld` is true the panel intercepts the wheel in the
 * capture phase and scrolls the nearest vertical scroller itself, ignoring the
 * chord's modifiers. Once the shortcut is released (pinned panel / toggle
 * mode) the listener is removed and native scrolling applies again.
 */

/** Pixels per line for line-mode wheel events (DOM_DELTA_LINE). */
export const WHEEL_LINE_PX = 16

const SCROLLABLE_OVERFLOW: ReadonlySet<string> = new Set(['auto', 'scroll', 'overlay'])

/** Converts a wheel event's vertical delta to pixels. */
export function normalizeWheelDeltaY(
  event: { deltaY: number; deltaMode: number },
  pageHeight: number
): number {
  if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return 0
  if (event.deltaMode === 1) return event.deltaY * WHEEL_LINE_PX
  if (event.deltaMode === 2) return event.deltaY * Math.max(1, pageHeight)
  return event.deltaY
}

/** True when an element can scroll vertically and actually has overflow. */
export function isVerticalScroller(
  size: { scrollHeight: number; clientHeight: number },
  overflowY: string
): boolean {
  return SCROLLABLE_OVERFLOW.has(overflowY) && size.scrollHeight > size.clientHeight
}

/** Nearest ancestor in the event path that can scroll vertically. */
export function findVerticalScroller(path: readonly EventTarget[]): HTMLElement | null {
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue
    const overflowY = window.getComputedStyle(node).overflowY
    if (isVerticalScroller(node, overflowY)) return node
  }
  return null
}

/**
 * Scrolls the nearest vertical scroller under the pointer by the wheel's
 * vertical delta. Horizontal tilt wheels (deltaY 0) are ignored. Returns true
 * when a scroller was moved.
 */
export function scrollWithHotkeyWheel(event: WheelEvent): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : []
  const scroller = findVerticalScroller(path)
  if (!scroller) return false
  const deltaY = normalizeWheelDeltaY(event, scroller.clientHeight)
  if (deltaY === 0) return false
  scroller.scrollTop += deltaY
  return true
}
