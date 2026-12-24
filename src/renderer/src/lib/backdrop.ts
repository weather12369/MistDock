import type { BackdropInfo } from '@shared/types'

export interface BackdropVideoLayout {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Places the full-display capture inside the glass panel so the part of the
 * display behind the panel lines up with the panel's own coordinates (CSS px).
 *
 * `padding` is the transparent shadow margin between the window edge and the
 * glass panel (`--shadow-padding`). The window's top-left corner is
 * `(panel.x - padding, panel.y - padding)`, and the captured video is anchored
 * to the panel's border box, so the display origin sits at
 * `display - window - padding` relative to the panel.
 */
export function computeBackdropVideoLayout(
  info: Pick<BackdropInfo, 'windowBounds' | 'displayBounds'>,
  padding: number
): BackdropVideoLayout {
  const pad = Number.isFinite(padding) ? padding : 0
  return {
    left: info.displayBounds.x - info.windowBounds.x - pad,
    top: info.displayBounds.y - info.windowBounds.y - pad,
    width: info.displayBounds.width,
    height: info.displayBounds.height
  }
}

export interface CursorPadGeometry {
  /** Panel top-left corner in screen DIP. */
  originX: number
  originY: number
  width: number
  height: number
}

/**
 * Top-left position (relative to the panel) of the cursor-masking lens, or
 * null while the cursor is outside the visible panel. `point` is the cursor
 * in screen DIP.
 */
export function computeCursorPadOrigin(
  point: { x: number; y: number },
  geometry: CursorPadGeometry,
  padSize: number
): { left: number; top: number } | null {
  const x = point.x - geometry.originX
  const y = point.y - geometry.originY
  if (x < 0 || y < 0 || x > geometry.width || y > geometry.height) return null
  const half = (Number.isFinite(padSize) ? padSize : 0) / 2
  return { left: x - half, top: y - half }
}
