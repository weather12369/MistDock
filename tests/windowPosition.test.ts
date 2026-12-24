import { describe, expect, it } from 'vitest'
import {
  MIN_PANEL_HEIGHT,
  MIN_PANEL_WIDTH,
  SCREEN_EDGE_MARGIN
} from '@shared/constants'
import type { Rect } from '@shared/types'
import {
  centerPanelInWorkArea,
  clampPanelIntoWorkArea,
  clampPanelSize,
  computeResizeBounds,
  computeShowPanelBounds,
  expandPanelToWindow,
  insetWindowToPanel,
  intersectionSize,
  isRectUsableOnDisplay,
  isResizeDirection,
  rectCenterInWorkArea
} from '../src/main/windowPosition'

const work: Rect = { x: 0, y: 0, width: 1920, height: 1040 }
const workRight: Rect = { x: 1920, y: 0, width: 1920, height: 1040 }
const workLeftNegative: Rect = { x: -1920, y: -200, width: 1920, height: 1040 }

describe('panel size helpers', () => {
  it('keeps sizes that fit inside the work area', () => {
    expect(clampPanelSize(960, 640, work)).toEqual({ width: 960, height: 640 })
  })

  it('clamps sizes to the minimum and to the work area minus margins', () => {
    expect(clampPanelSize(100, 100, work)).toEqual({
      width: MIN_PANEL_WIDTH,
      height: MIN_PANEL_HEIGHT
    })
    expect(clampPanelSize(5000, 5000, work)).toEqual({
      width: work.width - SCREEN_EDGE_MARGIN * 2,
      height: work.height - SCREEN_EDGE_MARGIN * 2
    })
  })

  it('allows panels smaller than the default when the display itself is tiny', () => {
    const tiny: Rect = { x: 0, y: 0, width: 500, height: 360 }
    expect(clampPanelSize(960, 640, tiny, 10)).toEqual({ width: 480, height: 340 })
  })

  it('centers the panel inside the work area, including offset displays', () => {
    expect(centerPanelInWorkArea(960, 640, work)).toEqual({
      x: 480,
      y: 200,
      width: 960,
      height: 640
    })
    expect(centerPanelInWorkArea(960, 640, workRight)).toEqual({
      x: 2400,
      y: 200,
      width: 960,
      height: 640
    })
    // Work area with a top taskbar reservation on a display above the primary.
    expect(centerPanelInWorkArea(960, 640, { x: -1920, y: -1080, width: 1920, height: 1032 })).toEqual({
      x: -1440,
      y: -884,
      width: 960,
      height: 640
    })
  })
})

describe('display hit testing', () => {
  it('measures rectangle intersection', () => {
    expect(intersectionSize({ x: 0, y: 0, width: 100, height: 100 }, work)).toEqual({
      width: 100,
      height: 100
    })
    expect(
      intersectionSize({ x: -50, y: 50, width: 100, height: 100 }, work)
    ).toEqual({ width: 50, height: 100 })
    // Disjoint horizontally, overlapping vertically: zero width, full height overlap.
    expect(intersectionSize({ x: 2000, y: 0, width: 100, height: 100 }, work)).toEqual({
      width: 0,
      height: 100
    })
    // Completely outside on both axes.
    expect(intersectionSize({ x: 2000, y: 2000, width: 100, height: 100 }, work)).toEqual({
      width: 0,
      height: 0
    })
  })

  it('treats a rect as usable only when enough of it overlaps the display', () => {
    expect(isRectUsableOnDisplay({ x: 1800, y: 100, width: 600, height: 400 }, work)).toBe(true)
    expect(isRectUsableOnDisplay({ x: 1860, y: 100, width: 600, height: 400 }, work)).toBe(false)
    // A tiny rect is usable as soon as all of it is visible.
    expect(isRectUsableOnDisplay({ x: 10, y: 10, width: 40, height: 40 }, work)).toBe(true)
  })

  it('checks whether a rect center is inside the work area', () => {
    expect(rectCenterInWorkArea({ x: 100, y: 100, width: 400, height: 300 }, work)).toBe(true)
    expect(rectCenterInWorkArea({ x: 1800, y: 100, width: 400, height: 300 }, work)).toBe(false)
    expect(rectCenterInWorkArea({ x: 100, y: 100, width: 400, height: 300 }, workRight)).toBe(false)
    expect(rectCenterInWorkArea({ x: 2000, y: 100, width: 400, height: 300 }, workRight)).toBe(true)
  })

  it('clamps a panel into the work area with the edge margin', () => {
    expect(clampPanelIntoWorkArea({ x: -500, y: -80, width: 960, height: 640 }, work)).toEqual({
      x: SCREEN_EDGE_MARGIN,
      y: SCREEN_EDGE_MARGIN,
      width: 960,
      height: 640
    })
    expect(clampPanelIntoWorkArea({ x: 5000, y: 5000, width: 960, height: 640 }, work)).toEqual({
      x: work.width - SCREEN_EDGE_MARGIN - 960,
      y: work.height - SCREEN_EDGE_MARGIN - 640,
      width: 960,
      height: 640
    })
  })

  it('handles negative-coordinate displays', () => {
    expect(clampPanelIntoWorkArea({ x: -5000, y: -5000, width: 960, height: 640 }, workLeftNegative)).toEqual({
      x: workLeftNegative.x + SCREEN_EDGE_MARGIN,
      y: workLeftNegative.y + SCREEN_EDGE_MARGIN,
      width: 960,
      height: 640
    })
    const centered = centerPanelInWorkArea(960, 640, workLeftNegative)
    expect(rectCenterInWorkArea(centered, workLeftNegative)).toBe(true)
    expect(clampPanelIntoWorkArea(centered, workLeftNegative)).toEqual(centered)
  })
})

describe('padding conversion', () => {
  it('expands and insets symmetrically', () => {
    const panel: Rect = { x: 374, y: 190, width: 960, height: 640 }
    const win = expandPanelToWindow(panel, 40)
    expect(win).toEqual({ x: 334, y: 150, width: 1040, height: 720 })
    expect(insetWindowToPanel(win, 40)).toEqual(panel)
  })

  it('is an identity when padding is zero (Windows rounded-region mode)', () => {
    const panel: Rect = { x: 312, y: 221, width: 1060, height: 700 }
    expect(expandPanelToWindow(panel, 0)).toEqual(panel)
    expect(insetWindowToPanel(panel, 0)).toEqual(panel)
  })

  it('never returns negative panel dimensions for undersized windows', () => {
    expect(insetWindowToPanel({ x: 0, y: 0, width: 20, height: 20 }, 40)).toEqual({
      x: 40,
      y: 40,
      width: 0,
      height: 0
    })
  })
})

describe('computeShowPanelBounds', () => {
  const saved: Rect = { x: 300, y: 210, width: 1060, height: 700 }

  it('centers on the cursor display when nothing has been saved yet', () => {
    const panel = computeShowPanelBounds({
      width: 960,
      height: 640,
      positionMode: 'cursor',
      lastPanelBounds: null,
      cursorWorkArea: work,
      lastWorkArea: null
    })
    expect(panel).toEqual({ x: 480, y: 200, width: 960, height: 640 })
  })

  it('cursor mode remembers the position on the same display', () => {
    const panel = computeShowPanelBounds({
      width: 1060,
      height: 700,
      positionMode: 'cursor',
      lastPanelBounds: saved,
      cursorWorkArea: work,
      lastWorkArea: work
    })
    expect(panel).toEqual(saved)
  })

  it('cursor mode centers on a different display instead of reusing another screen position', () => {
    const panel = computeShowPanelBounds({
      width: 1060,
      height: 700,
      positionMode: 'cursor',
      lastPanelBounds: saved,
      cursorWorkArea: workRight,
      lastWorkArea: work
    })
    expect(panel).toEqual({ x: 2350, y: 170, width: 1060, height: 700 })
  })

  it('cursor mode clamps a remembered position that no longer fits after the work area shrank', () => {
    const panel = computeShowPanelBounds({
      width: 1060,
      height: 700,
      positionMode: 'cursor',
      lastPanelBounds: { x: 950, y: 450, width: 1060, height: 700 },
      cursorWorkArea: work,
      lastWorkArea: work
    })
    expect(panel).toEqual({
      x: work.width - SCREEN_EDGE_MARGIN - 1060,
      y: work.height - SCREEN_EDGE_MARGIN - 700,
      width: 1060,
      height: 700
    })
  })

  it('last mode restores the saved position even when the cursor is on another display', () => {
    const panel = computeShowPanelBounds({
      width: 1060,
      height: 700,
      positionMode: 'last',
      lastPanelBounds: saved,
      cursorWorkArea: workRight,
      lastWorkArea: work
    })
    expect(panel).toEqual(saved)
  })

  it('last mode falls back to cursor centering when the saved display is gone', () => {
    const panel = computeShowPanelBounds({
      width: 1060,
      height: 700,
      positionMode: 'last',
      lastPanelBounds: { x: 2300, y: 220, width: 1060, height: 700 },
      cursorWorkArea: work,
      lastWorkArea: null
    })
    expect(panel).toEqual({ x: 430, y: 170, width: 1060, height: 700 })
  })

  it('last mode falls back when the saved rect is no longer on its display', () => {
    const panel = computeShowPanelBounds({
      width: 1060,
      height: 700,
      positionMode: 'last',
      lastPanelBounds: { x: 5000, y: 5000, width: 1060, height: 700 },
      cursorWorkArea: work,
      lastWorkArea: work
    })
    expect(panel).toEqual({ x: 430, y: 170, width: 1060, height: 700 })
  })
})

describe('computeResizeBounds', () => {
  const startPanel: Rect = { x: 400, y: 240, width: 800, height: 560 }
  const base = {
    startPanel,
    startCursor: { x: 1200, y: 800 },
    workArea: work,
    padding: 0
  }

  it('drags the south-east corner and keeps the north-west corner anchored', () => {
    const bounds = computeResizeBounds({
      ...base,
      direction: 'se',
      currentCursor: { x: 1320, y: 870 }
    })
    expect(bounds).toEqual({ x: 400, y: 240, width: 920, height: 630 })
  })

  it('drags the north-west corner and keeps the south-east corner anchored', () => {
    const bounds = computeResizeBounds({
      ...base,
      direction: 'nw',
      currentCursor: { x: 1150, y: 765 }
    })
    expect(bounds).toEqual({ x: 350, y: 205, width: 850, height: 595 })
  })

  it('resizes single edges without touching the other axis', () => {
    expect(
      computeResizeBounds({ ...base, direction: 'e', currentCursor: { x: 1260, y: 50 } })
    ).toEqual({ x: 400, y: 240, width: 860, height: 560 })
    // Dragging the west edge right by 60 shrinks the panel and keeps the east edge fixed.
    expect(
      computeResizeBounds({ ...base, direction: 'w', currentCursor: { x: 1260, y: 50 } })
    ).toEqual({ x: 460, y: 240, width: 740, height: 560 })
  })

  it('resizes top and bottom edges', () => {
    expect(
      computeResizeBounds({ ...base, direction: 'n', currentCursor: { x: 0, y: 760 } })
    ).toEqual({ x: 400, y: 200, width: 800, height: 600 })
    expect(
      computeResizeBounds({ ...base, direction: 's', currentCursor: { x: 0, y: 850 } })
    ).toEqual({ x: 400, y: 240, width: 800, height: 610 })
  })

  it('enforces minimum size when shrinking past it', () => {
    const bounds = computeResizeBounds({
      ...base,
      direction: 'se',
      currentCursor: { x: 0, y: 0 }
    })
    expect(bounds).toEqual({
      x: 400,
      y: 240,
      width: MIN_PANEL_WIDTH,
      height: MIN_PANEL_HEIGHT
    })

    const fromNw = computeResizeBounds({
      ...base,
      direction: 'nw',
      currentCursor: { x: 5000, y: 5000 }
    })
    expect(fromNw).toEqual({
      x: startPanel.x + startPanel.width - MIN_PANEL_WIDTH,
      y: startPanel.y + startPanel.height - MIN_PANEL_HEIGHT,
      width: MIN_PANEL_WIDTH,
      height: MIN_PANEL_HEIGHT
    })
  })

  it('stops at the work area edge margin when growing', () => {
    const bounds = computeResizeBounds({
      ...base,
      direction: 'se',
      currentCursor: { x: 9000, y: 9000 }
    })
    expect(bounds.x).toBe(400)
    expect(bounds.y).toBe(240)
    expect(bounds.x + bounds.width).toBe(work.width - SCREEN_EDGE_MARGIN)
    expect(bounds.y + bounds.height).toBe(work.height - SCREEN_EDGE_MARGIN)
  })

  it('does not let the west or north edge cross the work area margin', () => {
    const bounds = computeResizeBounds({
      ...base,
      direction: 'nw',
      currentCursor: { x: -9000, y: -9000 }
    })
    expect(bounds.x).toBe(work.x + SCREEN_EDGE_MARGIN)
    expect(bounds.y).toBe(work.y + SCREEN_EDGE_MARGIN)
    expect(bounds.x + bounds.width).toBe(startPanel.x + startPanel.width)
    expect(bounds.y + bounds.height).toBe(startPanel.y + startPanel.height)
  })

  it('adds padding back when the window has a transparent shadow margin', () => {
    const padded = computeResizeBounds({
      ...base,
      direction: 'se',
      currentCursor: { x: 1320, y: 870 },
      padding: 40
    })
    expect(padded).toEqual({ x: 360, y: 200, width: 1000, height: 710 })
  })

  it('keeps expanded windows inside the work area margins', () => {
    const bounds = computeResizeBounds({
      ...base,
      direction: 'se',
      currentCursor: { x: 9000, y: 9000 },
      padding: 40
    })
    const panel = insetWindowToPanel(bounds, 40)
    expect(panel.x + panel.width).toBe(work.width - SCREEN_EDGE_MARGIN)
    expect(panel.y + panel.height).toBe(work.height - SCREEN_EDGE_MARGIN)
  })

  it('resizes a panel straddling two displays in place instead of snapping it to one display', () => {
    // Panel x 1500..2340 spans display A (0..1920) and display B (1920..3840);
    // the east handle sits on display B, which is the work area passed in.
    const straddling: Rect = { x: 1500, y: 100, width: 840, height: 600 }
    const workB: Rect = { x: 1920, y: 0, width: 1920, height: 1040 }
    const east = computeResizeBounds({
      startPanel: straddling,
      startCursor: { x: 2340, y: 400 },
      currentCursor: { x: 2350, y: 400 },
      direction: 'e',
      workArea: workB,
      padding: 0
    })
    expect(east).toEqual({ x: 1500, y: 100, width: 850, height: 600 })

    const west = computeResizeBounds({
      startPanel: straddling,
      startCursor: { x: 1500, y: 400 },
      currentCursor: { x: 1490, y: 400 },
      direction: 'w',
      workArea: work,
      padding: 0
    })
    expect(west).toEqual({ x: 1490, y: 100, width: 850, height: 600 })

    // Growing east stops at display B's right margin without moving the west edge.
    const wide = computeResizeBounds({
      startPanel: straddling,
      startCursor: { x: 2340, y: 400 },
      currentCursor: { x: 9999, y: 400 },
      direction: 'e',
      workArea: workB,
      padding: 0
    })
    expect(wide.x).toBe(1500)
    expect(wide.x + wide.width).toBe(workB.x + workB.width - SCREEN_EDGE_MARGIN)
  })

  it('shrinks a straddling panel from the west without moving the east edge', () => {
    const straddling: Rect = { x: 1500, y: 100, width: 840, height: 600 }
    const bounds = computeResizeBounds({
      startPanel: straddling,
      startCursor: { x: 1500, y: 400 },
      currentCursor: { x: 1600, y: 400 },
      direction: 'w',
      workArea: work,
      padding: 0
    })
    expect(bounds).toEqual({ x: 1600, y: 100, width: 740, height: 600 })
  })
})

describe('isResizeDirection', () => {
  it('accepts the eight handles and rejects anything else', () => {
    for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
      expect(isResizeDirection(dir)).toBe(true)
    }
    expect(isResizeDirection('center')).toBe(false)
    expect(isResizeDirection(null)).toBe(false)
    expect(isResizeDirection(3)).toBe(false)
  })
})
