import {
  MIN_PANEL_HEIGHT,
  MIN_PANEL_WIDTH,
  SCREEN_EDGE_MARGIN,
  WINDOW_PADDING
} from '@shared/constants'
import type { PositionMode, Rect, ResizeDirection } from '@shared/types'

export interface Point {
  x: number
  y: number
}

export interface PlacementInput {
  width: number
  height: number
  positionMode: PositionMode
  lastPanelBounds: Rect | null
  /** Work area (DIP) of the display that currently contains the mouse cursor. */
  cursorWorkArea: Rect
  /** Work area (DIP) of the display nearest to the saved last position. */
  lastWorkArea: Rect | null
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

/** Clamp a desired panel size so it fits inside a display work area. */
export function clampPanelSize(
  width: number,
  height: number,
  workArea: Rect,
  margin: number = SCREEN_EDGE_MARGIN
): { width: number; height: number } {
  const availableWidth = Math.max(1, workArea.width - margin * 2)
  const availableHeight = Math.max(1, workArea.height - margin * 2)
  const minWidth = Math.min(MIN_PANEL_WIDTH, availableWidth)
  const minHeight = Math.min(MIN_PANEL_HEIGHT, availableHeight)
  return {
    width: Math.round(clamp(width, minWidth, availableWidth)),
    height: Math.round(clamp(height, minHeight, availableHeight))
  }
}

export function centerPanelInWorkArea(width: number, height: number, workArea: Rect): Rect {
  const size = clampPanelSize(width, height, workArea)
  return {
    x: Math.round(workArea.x + (workArea.width - size.width) / 2),
    y: Math.round(workArea.y + (workArea.height - size.height) / 2),
    width: size.width,
    height: size.height
  }
}

export function intersectionSize(a: Rect, b: Rect): { width: number; height: number } {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return { width, height }
}

/** True if enough of the saved rect is still on that display to be usable. */
export function isRectUsableOnDisplay(rect: Rect, workArea: Rect, minVisible = 80): boolean {
  const overlap = intersectionSize(rect, workArea)
  return overlap.width >= Math.min(minVisible, rect.width) && overlap.height >= Math.min(minVisible, rect.height)
}

export function clampPanelIntoWorkArea(
  panel: Rect,
  workArea: Rect,
  margin: number = SCREEN_EDGE_MARGIN
): Rect {
  const size = clampPanelSize(panel.width, panel.height, workArea, margin)
  const minX = workArea.x + margin
  const minY = workArea.y + margin
  const maxX = workArea.x + workArea.width - margin - size.width
  const maxY = workArea.y + workArea.height - margin - size.height
  return {
    x: Math.round(clamp(panel.x, minX, Math.max(minX, maxX))),
    y: Math.round(clamp(panel.y, minY, Math.max(minY, maxY))),
    width: size.width,
    height: size.height
  }
}

/**
 * Decide where the panel appears:
 * - "cursor": follow the display under the mouse cursor. The first show on a
 *   display centers the panel; afterwards the position remembered on that same
 *   display is reused. Moving the cursor to another display centers it there.
 * - "last": reuse the last known position on any connected display,
 *   otherwise fall back to centering on the cursor's display.
 */
export function computeShowPanelBounds(input: PlacementInput): Rect {
  const { width, height, positionMode, lastPanelBounds, cursorWorkArea, lastWorkArea } = input
  if (lastPanelBounds) {
    if (
      positionMode === 'last' &&
      lastWorkArea &&
      isRectUsableOnDisplay(lastPanelBounds, lastWorkArea)
    ) {
      return clampPanelIntoWorkArea(
        {
          x: lastPanelBounds.x,
          y: lastPanelBounds.y,
          width: lastPanelBounds.width,
          height: lastPanelBounds.height
        },
        lastWorkArea
      )
    }
    if (positionMode === 'cursor' && rectCenterInWorkArea(lastPanelBounds, cursorWorkArea)) {
      return clampPanelIntoWorkArea(lastPanelBounds, cursorWorkArea)
    }
  }
  return centerPanelInWorkArea(width, height, cursorWorkArea)
}

/** True when the rect's center lies inside the work area (i.e. it lives on that display). */
export function rectCenterInWorkArea(rect: Rect, workArea: Rect): boolean {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  return (
    cx >= workArea.x &&
    cx < workArea.x + workArea.width &&
    cy >= workArea.y &&
    cy < workArea.y + workArea.height
  )
}

export function expandPanelToWindow(panel: Rect, padding: number = WINDOW_PADDING): Rect {
  return {
    x: Math.round(panel.x - padding),
    y: Math.round(panel.y - padding),
    width: Math.round(panel.width + padding * 2),
    height: Math.round(panel.height + padding * 2)
  }
}

export function insetWindowToPanel(windowBounds: Rect, padding: number = WINDOW_PADDING): Rect {
  return {
    x: Math.round(windowBounds.x + padding),
    y: Math.round(windowBounds.y + padding),
    width: Math.max(0, Math.round(windowBounds.width - padding * 2)),
    height: Math.max(0, Math.round(windowBounds.height - padding * 2))
  }
}

export interface ResizeInput {
  startPanel: Rect
  startCursor: Point
  currentCursor: Point
  direction: ResizeDirection
  workArea: Rect
  padding?: number
  minPanelWidth?: number
  minPanelHeight?: number
  margin?: number
}

/**
 * Pure resize math for the custom (main-process driven) resize gesture.
 * Keeps the opposite edge anchored and clamps only the edges being dragged to
 * the work area and minimum size. The resulting rect is deliberately not
 * re-centered into the work area: a panel straddling two displays must resize
 * in place instead of jumping onto the display under the grabbed edge.
 */
export function computeResizeBounds(input: ResizeInput): Rect {
  const {
    startPanel,
    startCursor,
    currentCursor,
    direction,
    workArea,
    padding = WINDOW_PADDING,
    minPanelWidth = MIN_PANEL_WIDTH,
    minPanelHeight = MIN_PANEL_HEIGHT,
    margin = SCREEN_EDGE_MARGIN
  } = input

  const dx = currentCursor.x - startCursor.x
  const dy = currentCursor.y - startCursor.y
  const availableWidth = Math.max(1, workArea.width - margin * 2)
  const availableHeight = Math.max(1, workArea.height - margin * 2)
  const minWidth = Math.min(minPanelWidth, availableWidth)
  const minHeight = Math.min(minPanelHeight, availableHeight)

  let left = startPanel.x
  let top = startPanel.y
  let right = startPanel.x + startPanel.width
  let bottom = startPanel.y + startPanel.height

  const leftLimit = workArea.x + margin
  const rightLimit = workArea.x + workArea.width - margin
  const topLimit = workArea.y + margin
  const bottomLimit = workArea.y + workArea.height - margin

  if (direction.includes('e')) {
    right = clamp(right + dx, left + minWidth, Math.max(left + minWidth, rightLimit))
  }
  if (direction.includes('w')) {
    left = clamp(left + dx, leftLimit, Math.max(leftLimit, right - minWidth))
  }
  if (direction.includes('s')) {
    bottom = clamp(bottom + dy, top + minHeight, Math.max(top + minHeight, bottomLimit))
  }
  if (direction.includes('n')) {
    top = clamp(top + dy, topLimit, Math.max(topLimit, bottom - minHeight))
  }

  return expandPanelToWindow({ x: left, y: top, width: right - left, height: bottom - top }, padding)
}

export function isResizeDirection(value: unknown): value is ResizeDirection {
  return (
    value === 'n' ||
    value === 's' ||
    value === 'e' ||
    value === 'w' ||
    value === 'ne' ||
    value === 'nw' ||
    value === 'se' ||
    value === 'sw'
  )
}
