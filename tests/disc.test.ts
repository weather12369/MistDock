import { describe, expect, it } from 'vitest'
import {
  DISC_CENTER_X,
  DISC_CENTER_Y,
  DISC_EXPAND_OUTWARD_PX,
  DISC_FOLDER_SLOTS,
  DISC_HOLE_RADIUS,
  DISC_OUTER_RADIUS,
  DISC_POP_OUT,
  DISC_ROOT_KEY,
  DISC_ROOT_LABEL,
  DISC_SUB_INNER_RADIUS,
  DISC_SUB_MID_RADIUS,
  DISC_SUB_MIN_WIDTH,
  DISC_SUB_OUTER_RADIUS,
  DISC_SUB_REACH_MARGIN,
  DISC_WINDOW_SIZE,
  DiscSubRingTracker,
  angleOf,
  buildDiscTargets,
  childrenOfFolder,
  compareDiscFolderNames,
  discSubSpan,
  getDiscPage,
  hitTest,
  hitTestDisc,
  ieeeRemainder,
  inFan,
  indexAt,
  midAngle,
  pointAt,
  sliceSpan,
  subIndexAt,
  subMidAngle,
  subRingLayout,
  subSpan,
  summarizeDropResult,
  summarizeSkipped,
  wedge,
  wedgePath,
  type DiscTarget,
  type Point,
  type WedgeOutline
} from '@shared/disc'
import type { AddDroppedResult, LibraryFolder, LibraryItem } from '@shared/library'

const CENTER: Point = { x: DISC_CENTER_X, y: DISC_CENTER_Y }

function folder(id: string, name: string, parentId: string | null = null): LibraryFolder {
  return { id, name, parentId, createdAt: 1, updatedAt: 1 }
}

function item(id: string): LibraryItem {
  return {
    id,
    name: `${id}.png`,
    ext: 'png',
    kind: 'image',
    mime: 'image/png',
    source: 'local',
    storage: 'reference',
    size: 1,
    createdAt: 1,
    updatedAt: 1,
    thumbState: 'none',
    thumbVersion: 0,
    thumbUrl: null,
    missing: false,
    sourceHost: null,
    folderId: null
  }
}

function dropResult(overrides: Partial<AddDroppedResult>): AddDroppedResult {
  return { added: [], duplicates: [], failed: [], ...overrides }
}

describe('disc geometry primitives', () => {
  it('round-trips points and angles clockwise from 12 o\'clock', () => {
    expect(pointAt(CENTER, 100, 0)).toEqual({ x: 300, y: 200 })
    const east = pointAt(CENTER, 100, Math.PI / 2)
    expect(east.x).toBeCloseTo(400, 9)
    expect(east.y).toBeCloseTo(300, 9)
    const south = pointAt(CENTER, 100, Math.PI)
    expect(south.x).toBeCloseTo(300, 9)
    expect(south.y).toBeCloseTo(400, 9)
    for (const angle of [0, 0.3, Math.PI / 2, 2.4, Math.PI, 5.1]) {
      expect(angleOf(CENTER, pointAt(CENTER, 80, angle))).toBeCloseTo(angle, 9)
    }
  })

  it('maps angles to the slice centred on them', () => {
    expect(indexAt(0, 8)).toBe(0)
    // Slightly before 12 o'clock still belongs to slice 0 (which wraps around the top).
    expect(indexAt(Math.PI * 2 - 0.01, 8)).toBe(0)
    expect(indexAt(Math.PI, 8)).toBe(4)
    expect(indexAt(Math.PI / 2, 4)).toBe(1)
    expect(indexAt(Math.PI, 2)).toBe(1)
    expect(indexAt(1, 0)).toBe(-1)
  })

  it('hit-tests centre, ring slices and outside', () => {
    expect(hitTest(CENTER, { x: 300, y: 300 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 8)).toEqual({
      kind: 'center',
      index: -1
    })
    // Just inside the hole edge is still the centre.
    expect(hitTest(CENTER, { x: 300, y: 300 - DISC_HOLE_RADIUS + 1 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 8).kind).toBe(
      'center'
    )
    // Top of the ring: slice 0. Right of the ring with 4 slices: slice 1.
    expect(hitTest(CENTER, { x: 300, y: 300 - 125 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 8)).toEqual({
      kind: 'segment',
      index: 0
    })
    expect(hitTest(CENTER, { x: 425, y: 300 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 4)).toEqual({
      kind: 'segment',
      index: 1
    })
    // Bottom-right at 135° with 8 slices: slice 3.
    const diagonal = pointAt(CENTER, 125, (3 * Math.PI) / 4)
    expect(hitTest(CENTER, diagonal, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 8)).toEqual({
      kind: 'segment',
      index: 3
    })
    expect(hitTest(CENTER, { x: 300, y: 300 - 200 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 8).kind).toBe('outside')
    expect(hitTest(CENTER, { x: 300, y: 300 - 180 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 8, 10).kind).toBe('segment')
    expect(hitTest(CENTER, { x: 300, y: 300 - 125 }, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 0).kind).toBe('empty-ring')
  })

  it('implements IEEE 754 remainder with ties to even', () => {
    expect(ieeeRemainder(1.5, 1)).toBeCloseTo(-0.5, 12)
    expect(ieeeRemainder(2.5, 1)).toBeCloseTo(0.5, 12)
    expect(ieeeRemainder(0.5, 1)).toBeCloseTo(0.5, 12)
    expect(ieeeRemainder(-0.5, 1)).toBeCloseTo(-0.5, 12)
    expect(ieeeRemainder(7, Math.PI * 2)).toBeCloseTo(7 - Math.PI * 2, 12)
    expect(Number.isNaN(ieeeRemainder(Number.NaN, 1))).toBe(true)
  })
})

describe('wedge outlines', () => {
  function radiusOf(p: Point): number {
    return Math.hypot(p.x - CENTER.x, p.y - CENTER.y)
  }

  function checkOutline(outline: WedgeOutline, label: string): void {
    const points: Point[] = [outline.start, ...outline.steps.map((step) => step.to)]
    for (const p of points) {
      expect(Number.isFinite(p.x), `${label} x finite`).toBe(true)
      expect(Number.isFinite(p.y), `${label} y finite`).toBe(true)
      const r = radiusOf(p)
      expect(r, `${label} inside outer`).toBeGreaterThanOrEqual(DISC_HOLE_RADIUS - 1e-6)
      expect(r, `${label} inside hole`).toBeLessThanOrEqual(DISC_OUTER_RADIUS + 1e-6)
    }
    // Closed outline: rounded outlines return to the start point; sharp ones
    // rely on SVG's `Z`, whose closing edge runs from the last point (inner
    // side) back to the start (outer side) and must stay inside the ring.
    const end = points[points.length - 1]
    const gap = Math.hypot(end.x - outline.start.x, end.y - outline.start.y)
    if (outline.steps.length === 8) {
      expect(gap, `${label} closed`).toBeLessThan(1e-6)
    } else {
      for (let t = 0; t <= 1; t += 0.05) {
        const p = { x: end.x + (outline.start.x - end.x) * t, y: end.y + (outline.start.y - end.y) * t }
        expect(radiusOf(p), `${label} closing edge`).toBeGreaterThanOrEqual(DISC_HOLE_RADIUS - 1e-6)
        expect(radiusOf(p), `${label} closing edge`).toBeLessThanOrEqual(DISC_OUTER_RADIUS + 1e-6)
      }
    }
    for (const step of outline.steps) {
      if (step.arcRadius > 0) expect(step.arcRadius, `${label} arc radius`).toBeGreaterThan(0)
      else expect(step.arcRadius, `${label} line step`).toBe(0)
    }
  }

  it('produces closed, finite rounded slices for every count from 2 to 8', () => {
    for (let count = 2; count <= 8; count++) {
      for (let index = 0; index < count; index++) {
        const outline = wedge(CENTER, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, midAngle(index, count), sliceSpan(count), 5, 14)
        const label = `n=${count} i=${index}`
        checkOutline(outline, label)
        // Rounded slices have the four corner arcs; degenerate ones fall back to 3 steps.
        expect([3, 8]).toContain(outline.steps.length)
        expect(outline.cornerRadius, label).toBeGreaterThanOrEqual(0)
        expect(outline.cornerRadius, label).toBeLessThanOrEqual(14)
        if (outline.steps.length === 8) expect(outline.cornerRadius).toBeGreaterThan(0.25)
        // The start point always sits on the outer circle.
        expect(radiusOf(outline.start), `${label} start on outer`).toBeCloseTo(DISC_OUTER_RADIUS, 6)
      }
    }
  })

  it('keeps each slice within its own angular sector (gap aside)', () => {
    const count = 8
    const span = sliceSpan(count)
    for (let index = 0; index < count; index++) {
      const mid = midAngle(index, count)
      const outline = wedge(CENTER, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mid, span, 5, 14)
      for (const p of [outline.start, ...outline.steps.map((step) => step.to)]) {
        const delta = Math.abs(ieeeRemainder(angleOf(CENTER, p) - mid, Math.PI * 2))
        expect(delta).toBeLessThanOrEqual(span / 2 + 1e-9)
      }
    }
  })

  it('gives a sharp three-step wedge when cornerRadius is 0 or the slice is too thin', () => {
    const sharp = wedge(CENTER, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, 0, sliceSpan(8), 5, 0)
    expect(sharp.steps.length).toBe(3)
    expect(sharp.cornerRadius).toBe(0)
    checkOutline(sharp, 'sharp')
    // An extremely narrow ring cannot fit visible corners: it degrades gracefully.
    const thin = wedge(CENTER, 168, 172, 0.3, sliceSpan(3), 1, 14)
    checkOutline(thin, 'thin')
    expect(thin.cornerRadius).toBeLessThan(14)
  })

  it('renders wedgePath as a finite SVG path with arcs for rounded slices', () => {
    const outline = wedge(CENTER, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, midAngle(1, 6), sliceSpan(6), 5, 14)
    const d = wedgePath(outline)
    expect(d.startsWith('M ')).toBe(true)
    expect(d.endsWith(' Z')).toBe(true)
    expect(d).not.toMatch(/NaN|Infinity/)
    const arcCount = (d.match(/ A /g) ?? []).length
    const lineCount = (d.match(/ L /g) ?? []).length
    expect(arcCount + lineCount).toBe(outline.steps.length)
    expect(arcCount).toBeGreaterThan(0)
    // Every number in the path is finite and compactly formatted.
    for (const token of d.replace(/[MLAZ]/g, ' ').trim().split(/\s+/)) {
      expect(Number.isFinite(Number(token))).toBe(true)
      expect(token).not.toMatch(/\.\d{3,}/)
    }
  })

  it('the single-slice circle helper matches the window constants', () => {
    expect(DISC_WINDOW_SIZE).toBe(DISC_CENTER_X * 2)
    expect(DISC_WINDOW_SIZE).toBe(DISC_CENTER_Y * 2)
    expect(DISC_OUTER_RADIUS).toBeLessThan(DISC_CENTER_X)
  })
})

describe('sub-ring helpers (for nested folders in 5C)', () => {
  it('spreads a fan around the parent mid angle and clamps to a full circle', () => {
    const parentSpan = sliceSpan(8)
    const s = subSpan(parentSpan, 3, 0, 1)
    expect(s).toBeCloseTo((parentSpan * 1.5) / 3, 12)
    expect(subSpan(parentSpan, 3, 140, 1)).toBeCloseTo(Math.max((parentSpan * 1.5) / 3, 44 / 140), 12)
    // Clamped so the fan never exceeds a full circle.
    expect(subSpan(parentSpan, 2, 0, 100, 0)).toBeLessThanOrEqual(Math.PI)
    expect(subSpan(parentSpan, 0, 0, 1)).toBe(0)

    const mid = 1.2
    const span = 0.4
    expect(subMidAngle(mid, 0, 3, span)).toBeCloseTo(mid - span, 12)
    expect(subMidAngle(mid, 1, 3, span)).toBeCloseTo(mid, 12)
    expect(subMidAngle(mid, 2, 3, span)).toBeCloseTo(mid + span, 12)

    const p0 = pointAt(CENTER, 125, mid - span)
    const p2 = pointAt(CENTER, 125, mid + span)
    expect(subIndexAt(CENTER, p0, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mid, 3, span)).toBe(0)
    expect(subIndexAt(CENTER, p2, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mid, 3, span)).toBe(2)
    // Outside the ring, inside the hole, or beyond the fan: no sub target.
    expect(subIndexAt(CENTER, pointAt(CENTER, 40, mid), DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mid, 3, span)).toBe(-1)
    expect(subIndexAt(CENTER, pointAt(CENTER, 200, mid), DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mid, 3, span)).toBe(-1)
    expect(subIndexAt(CENTER, pointAt(CENTER, 125, mid + Math.PI), DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mid, 3, span)).toBe(-1)
  })
})

describe('sub-ring layout (5C)', () => {
  it('lists direct children only, sorted like the panel, and nothing for the root', () => {
    const folders = [
      folder('fa', 'A'),
      folder('a-2', '项目10', 'fa'),
      folder('a-1', '项目2', 'fa'),
      folder('a-3', 'alpha', 'fa'),
      folder('a-4', 'Alpha', 'fa'),
      folder('grand', '孙级', 'a-1'),
      folder('b-1', 'B1', 'fb')
    ]
    expect(childrenOfFolder(folders, null)).toEqual([])
    expect(childrenOfFolder(folders, 'missing')).toEqual([])
    const children = childrenOfFolder(folders, 'fa')
    // zh-Hans-CN collation puts Han before Latin; id breaks case-only ties.
    expect(children.map((target) => target.name)).toEqual(['项目2', '项目10', 'Alpha', 'alpha'])
    expect(children.map((target) => target.key)).toEqual(['a-1', 'a-2', 'a-4', 'a-3'])
    expect(children.every((target) => target.kind === 'folder' && target.folderId === target.key)).toBe(true)
    expect(childrenOfFolder(folders, 'a-1').map((target) => target.name)).toEqual(['孙级'])
  })

  it('sizes the fan so every child gets at least the minimum width, clamped to a full circle', () => {
    // Root + 7 folders: one slice is 45°; a 3-slice fan reaches into its neighbours (Filee overhang).
    const eight = discSubSpan(8, 3)
    expect(eight).toBeCloseTo((sliceSpan(8) * 1.5) / 3, 12)
    expect(eight * DISC_SUB_MID_RADIUS).toBeGreaterThan(DISC_SUB_MIN_WIDTH)
    // Many children: they spread evenly over the whole ring instead of squeezing into the parent's direction.
    expect(discSubSpan(8, 12)).toBeCloseTo((Math.PI * 2) / 12, 12)
    expect(discSubSpan(8, 12) * 12).toBeCloseTo(Math.PI * 2, 9)
    expect(discSubSpan(8, 5)).toBeCloseTo((Math.PI * 2) / 5, 12)
    expect(discSubSpan(8, 30)).toBeCloseTo((Math.PI * 2) / 30, 12)
    // Root + 1 folder (two 180° slices): 3 children spread to 90° each (270° total), 4 fill the circle.
    expect(discSubSpan(2, 3)).toBeCloseTo(Math.PI / 2, 12)
    expect(discSubSpan(2, 3) * 3).toBeCloseTo(Math.PI * 1.5, 9)
    expect(discSubSpan(2, 4) * 4).toBeCloseTo(Math.PI * 2, 9)
    // The minimum-width floor applies to a small fan on a big ring (16 slices: 22.5° each).
    expect(discSubSpan(16, 3) * 3).toBeGreaterThan(sliceSpan(16) * 1.5 - 1e-9)
    expect(discSubSpan(16, 3)).toBeCloseTo(DISC_SUB_MIN_WIDTH / DISC_SUB_MID_RADIUS, 12)
    // Never wider than a full circle in total.
    for (let main = 1; main <= 16; main++) {
      for (let child = 1; child <= 30; child++) {
        expect(discSubSpan(main, child) * child).toBeLessThanOrEqual(Math.PI * 2 + 1e-9)
      }
    }
  })

  it('builds a layout centred on the parent slice, with radii outside the main ring', () => {
    expect(DISC_SUB_INNER_RADIUS).toBe(DISC_OUTER_RADIUS + DISC_POP_OUT + 7)
    expect(DISC_SUB_OUTER_RADIUS).toBe(DISC_SUB_INNER_RADIUS + 52)
    expect(DISC_SUB_MID_RADIUS).toBe((DISC_SUB_INNER_RADIUS + DISC_SUB_OUTER_RADIUS) / 2)
    expect(DISC_SUB_INNER_RADIUS).toBeGreaterThan(DISC_OUTER_RADIUS + DISC_POP_OUT)
    expect(DISC_SUB_OUTER_RADIUS).toBeLessThan(DISC_CENTER_X)

    const layout = subRingLayout(8, 1, 3)
    expect(layout).not.toBeNull()
    expect(layout).toMatchObject({
      parentIndex: 1,
      count: 3,
      inner: DISC_SUB_INNER_RADIUS,
      outer: DISC_SUB_OUTER_RADIUS,
      mid: DISC_SUB_MID_RADIUS
    })
    expect(layout?.parentMid).toBeCloseTo(Math.PI / 4, 12)
    expect(layout?.span).toBeCloseTo(discSubSpan(8, 3), 12)
    expect(subRingLayout(8, -1, 3)).toBeNull()
    expect(subRingLayout(8, 8, 3)).toBeNull()
    expect(subRingLayout(8, 1, 0)).toBeNull()
    expect(subRingLayout(0, 0, 3)).toBeNull()
  })

  it('inFan covers the fan around the parent, wrapping across 12 o\'clock', () => {
    const mid = Math.PI * 2 - 0.2 // 348.5°, fan ±0.45 rad crosses 0
    const span = 0.3
    expect(inFan(CENTER, pointAt(CENTER, 100, mid), mid, 3, span)).toBe(true)
    expect(inFan(CENTER, pointAt(CENTER, 100, mid - 1.49 * span), mid, 3, span)).toBe(true)
    expect(inFan(CENTER, pointAt(CENTER, 100, mid + 1.49 * span), mid, 3, span)).toBe(true)
    expect(inFan(CENTER, pointAt(CENTER, 100, mid + 1.6 * span), mid, 3, span)).toBe(false)
    expect(inFan(CENTER, pointAt(CENTER, 100, mid - 1.6 * span), mid, 3, span)).toBe(false)
    expect(inFan(CENTER, pointAt(CENTER, 100, 0.05), mid, 3, span)).toBe(true)
    expect(inFan(CENTER, pointAt(CENTER, 100, 0.6), mid, 3, span)).toBe(false)
    expect(inFan(CENTER, pointAt(CENTER, 100, mid), mid, 0, span)).toBe(false)
    expect(inFan(CENTER, pointAt(CENTER, 100, mid), mid, 3, 0)).toBe(false)
  })
})

describe('hitTestDisc', () => {
  const layout = subRingLayout(8, 1, 3)
  if (!layout) throw new Error('expected a layout')
  const mid = layout.parentMid // 45°
  const span = layout.span

  it('behaves like hitTest (with pop-out slack) when no sub-ring is open', () => {
    expect(hitTestDisc(CENTER, { x: 300, y: 300 }, 8, null)).toEqual({ kind: 'center' })
    expect(hitTestDisc(CENTER, pointAt(CENTER, 125, mid), 8, null)).toEqual({ kind: 'segment', index: 1 })
    // The popped-out slice is still hit up to the outer radius plus the pop-out slack (172 + 7).
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_OUTER_RADIUS + DISC_POP_OUT - 1, mid), 8, null)).toEqual({
      kind: 'segment',
      index: 1
    })
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_OUTER_RADIUS + DISC_POP_OUT + 1, mid), 8, null)).toEqual({
      kind: 'outside'
    })
    // Without the slack the popped-out slice's tip would already be outside.
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_OUTER_RADIUS + DISC_POP_OUT - 1, mid), 8, null, 0)).toEqual({
      kind: 'outside'
    })
  })

  it('hits sub-ring slices first, keeping the parent index', () => {
    for (let sub = 0; sub < layout.count; sub++) {
      const angle = subMidAngle(mid, sub, layout.count, span)
      expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_SUB_INNER_RADIUS + 4, angle), 8, layout)).toEqual({
        kind: 'sub',
        index: 1,
        sub
      })
      expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_SUB_OUTER_RADIUS - 4, angle), 8, layout)).toEqual({
        kind: 'sub',
        index: 1,
        sub
      })
    }
    // Just inside the inner radius (the gap) and just outside the outer radius are not sub hits.
    const angle = subMidAngle(mid, 1, layout.count, span)
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_SUB_INNER_RADIUS - 1, angle), 8, layout).kind).toBe('segment')
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_SUB_OUTER_RADIUS + 1, angle), 8, layout).kind).toBe('outside')
    // Off the sides of the fan at sub-ring radii there is no sub hit and no main hit either.
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_SUB_MID_RADIUS, mid + Math.PI / 2), 8, layout)).toEqual({
      kind: 'outside'
    })
  })

  it('treats the gap between the main ring and the open sub-ring as the parent while inside its fan', () => {
    const gapRadius = DISC_OUTER_RADIUS + DISC_POP_OUT + 2 // 181: past the slack, before the sub-ring
    expect(gapRadius).toBeLessThan(DISC_SUB_INNER_RADIUS)
    expect(hitTestDisc(CENTER, pointAt(CENTER, gapRadius, mid), 8, layout)).toEqual({ kind: 'segment', index: 1 })
    // Edge of the fan still belongs to the parent.
    expect(hitTestDisc(CENTER, pointAt(CENTER, gapRadius, mid + 1.4 * span), 8, layout)).toEqual({
      kind: 'segment',
      index: 1
    })
    // Outside the fan the gap is just empty space.
    expect(hitTestDisc(CENTER, pointAt(CENTER, gapRadius, mid + Math.PI), 8, layout)).toEqual({ kind: 'outside' })
    // Inside the hole is still the centre.
    expect(hitTestDisc(CENTER, pointAt(CENTER, DISC_HOLE_RADIUS - 1, mid), 8, layout)).toEqual({ kind: 'center' })
  })

  it('keeps normal main-ring hits for other slices, including their popped-out slack', () => {
    const other = pointAt(CENTER, 125, Math.PI) // slice 4
    expect(hitTestDisc(CENTER, other, 8, layout)).toEqual({ kind: 'segment', index: 4 })
    // Outer part of a neighbour slice overlapping the fan's side is still that neighbour.
    const neighbourAngle = mid + 0.6 * sliceSpan(8) // 72°, inside the fan but in neighbour slice 2
    expect(hitTestDisc(CENTER, pointAt(CENTER, 150, neighbourAngle), 8, layout)).toEqual({ kind: 'segment', index: 2 })
  })
})

describe('DiscSubRingTracker', () => {
  const FOLDERS: LibraryFolder[] = [
    folder('fa', 'A'),
    folder('fb', 'B'),
    folder('fc', 'C'),
    folder('fd', 'D'),
    folder('fe', 'E'),
    folder('ff', 'F'),
    folder('fg', 'G'),
    folder('a1', 'A1', 'fa'),
    folder('a2', 'A2', 'fa'),
    folder('a3', 'A3', 'fa'),
    folder('b1', 'B1', 'fb'),
    folder('b2', 'B2', 'fb'),
    folder('a1x', 'A1x', 'a1')
  ]
  // Page 0: root(0), A/fa(1), B/fb(2), C(3), D(4), E(5), F(6), G(7).
  const page = getDiscPage(buildDiscTargets(FOLDERS), 0)
  const targets: readonly DiscTarget[] = page.targets
  expect(targets.map((target) => target.name)).toEqual(['收藏库', 'A', 'B', 'C', 'D', 'E', 'F', 'G'])
  const childrenOf = (index: number): readonly DiscTarget[] =>
    childrenOfFolder(FOLDERS, targets[index]?.folderId ?? null)

  function at(index: number, radius: number, degreesOffset = 0): Point {
    const angle = midAngle(index, targets.length) + (degreesOffset * Math.PI) / 180
    return pointAt(CENTER, radius, angle)
  }

  function move(tracker: DiscSubRingTracker, p: Point) {
    const layout = tracker.layoutFor(targets, childrenOf)
    const hit = hitTestDisc(CENTER, p, targets.length, layout)
    return { hit, action: tracker.pointer(hit, p, targets, childrenOf) }
  }

  it('starts empty and reports layout only for an expanded folder', () => {
    const tracker = new DiscSubRingTracker()
    expect(tracker.snapshot()).toEqual({ expandedKey: null, subHover: -1 })
    expect(tracker.expandedIndex(targets)).toBe(-1)
    expect(tracker.layoutFor(targets, childrenOf)).toBeNull()
    expect(tracker.expandPending(targets, childrenOf)).toBe(false)

    const { hit, action } = move(tracker, at(1, 125, 3)) // slight offset, still deep inside slice 1
    expect(hit).toEqual({ kind: 'segment', index: 1 })
    expect(action).toEqual({ type: 'schedule', key: 'fa' })
    expect(tracker.pendingKey).toBe('fa')
    expect(tracker.expandedKey).toBeNull()
    // Debounce: resting again on the same slice keeps waiting and does not restart.
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'none' })
    expect(tracker.expandPending(targets, childrenOf)).toBe(true)
    expect(tracker.expandedKey).toBe('fa')
    expect(tracker.pendingKey).toBeNull()
    expect(tracker.expandedIndex(targets)).toBe(1)
    expect(tracker.layoutFor(targets, childrenOf)).toEqual(subRingLayout(8, 1, 3))
    // The timer firing again does nothing.
    expect(tracker.expandPending(targets, childrenOf)).toBe(false)
  })

  it('opens at once after moving DISC_EXPAND_OUTWARD_PX outward from the closest point', () => {
    const tracker = new DiscSubRingTracker()
    // Enter the slice from its outer edge, moving inward: the closest point is the first one.
    expect(move(tracker, at(1, 160)).action).toEqual({ type: 'schedule', key: 'fa' })
    expect(move(tracker, at(1, 140)).action).toEqual({ type: 'none' })
    expect(move(tracker, at(1, 147)).action).toEqual({ type: 'none' })
    expect(move(tracker, at(1, 149.5)).action).toEqual({ type: 'none' })
    expect(move(tracker, at(1, 150)).action).toEqual({ type: 'open', key: 'fa' })
    expect(tracker.expandedKey).toBe('fa')
    expect(tracker.pendingKey).toBeNull()

    // The threshold is measured from the minimum reached, not from the original entry point.
    const second = new DiscSubRingTracker()
    expect(move(second, at(1, 125)).action).toEqual({ type: 'schedule', key: 'fa' })
    expect(move(second, at(1, 125 - DISC_EXPAND_OUTWARD_PX + 0.5)).action).toEqual({ type: 'none' })
    expect(move(second, at(1, 125)).action).toEqual({ type: 'none' })
    expect(move(second, at(1, 125)).action).toEqual({ type: 'none' })
    expect(second.expandedKey).toBeNull()
    // Moving inward past the threshold again then back out: from the new minimum.
    expect(move(second, at(1, 100)).action).toEqual({ type: 'none' })
    expect(move(second, at(1, 100 + DISC_EXPAND_OUTWARD_PX - 0.5)).action).toEqual({ type: 'none' })
    expect(move(second, at(1, 100 + DISC_EXPAND_OUTWARD_PX)).action).toEqual({ type: 'open', key: 'fa' })
  })

  it('opens from pending when flicked straight out into the fan direction', () => {
    const tracker = new DiscSubRingTracker()
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'schedule', key: 'fa' })
    const layout = subRingLayout(8, 1, 3)
    if (!layout) throw new Error('expected layout')
    // Beyond the sub-ring but still within the reach margin and the fan: opens.
    const reach = layout.outer + DISC_SUB_REACH_MARGIN
    const p = pointAt(CENTER, reach, layout.parentMid + layout.span)
    expect(hitTestDisc(CENTER, p, 8, null)).toEqual({ kind: 'outside' })
    expect(move(tracker, p).action).toEqual({ type: 'open', key: 'fa' })
    expect(tracker.expandedKey).toBe('fa')

    // Past the reach margin the pending folder is dropped instead.
    const far = new DiscSubRingTracker()
    move(far, at(1, 125))
    expect(move(far, pointAt(CENTER, reach + 1, layout.parentMid)).action).toEqual({ type: 'clear' })
    expect(far.pendingKey).toBeNull()
    expect(far.expandedKey).toBeNull()

    // Outside the fan the flick does not open either.
    const side = new DiscSubRingTracker()
    move(side, at(1, 125))
    expect(move(side, pointAt(CENTER, 212, layout.parentMid + Math.PI / 2)).action).toEqual({ type: 'clear' })
    expect(side.pendingKey).toBeNull()
    expect(side.expandedKey).toBeNull()
  })

  it('keeps the open ring while crossing the gap, hovering sub slices, and passing over a neighbour on the way out', () => {
    const tracker = new DiscSubRingTracker()
    move(tracker, at(1, 125))
    tracker.expandPending(targets, childrenOf)
    const layout = subRingLayout(8, 1, 3)
    if (!layout) throw new Error('expected layout')

    // On the parent slice itself.
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'none' })
    expect(tracker.expandedKey).toBe('fa')
    // The gap between the main ring and the sub-ring counts as the parent.
    const gap = move(tracker, pointAt(CENTER, DISC_SUB_INNER_RADIUS - 3, layout.parentMid))
    expect(gap.hit).toEqual({ kind: 'segment', index: 1 })
    expect(gap.action).toEqual({ type: 'none' })
    expect(tracker.expandedKey).toBe('fa')
    expect(tracker.subHover).toBe(-1)

    // Sub slices highlight individually.
    const child = pointAt(CENTER, layout.mid, subMidAngle(layout.parentMid, 2, layout.count, layout.span))
    const onChild = move(tracker, child)
    expect(onChild.hit).toEqual({ kind: 'sub', index: 1, sub: 2 })
    expect(onChild.action).toEqual({ type: 'none' })
    expect(tracker.subHover).toBe(2)
    expect(tracker.expandedKey).toBe('fa')
    expect(tracker.snapshot()).toEqual({ expandedKey: 'fa', subHover: 2 })

    // Edge of the neighbour slice inside the fan (angle 72°, slice 2, outer half): stays open.
    const onWay = move(tracker, at(2, 150, -18))
    expect(onWay.hit).toEqual({ kind: 'segment', index: 2 })
    expect(onWay.action).toEqual({ type: 'none' })
    expect(tracker.expandedKey).toBe('fa')
    expect(tracker.subHover).toBe(-1)

    // Beyond the sub-ring straight out in the fan direction: still open, nothing highlighted.
    const beyond = move(tracker, pointAt(CENTER, layout.outer + 30, layout.parentMid))
    expect(beyond.hit).toEqual({ kind: 'outside' })
    expect(beyond.action).toEqual({ type: 'none' })
    expect(tracker.expandedKey).toBe('fa')
  })

  it('folds when moving to a non-expandable slice, the hole, or round the outside away from the fan', () => {
    const fresh = (): DiscSubRingTracker => {
      const tracker = new DiscSubRingTracker()
      move(tracker, at(1, 125))
      tracker.expandPending(targets, childrenOf)
      expect(tracker.expandedKey).toBe('fa')
      return tracker
    }

    // A folder without children (C, slice 3).
    const toPlain = fresh()
    expect(move(toPlain, at(3, 125)).action).toEqual({ type: 'clear' })
    expect(toPlain.expandedKey).toBeNull()
    expect(toPlain.snapshot()).toEqual({ expandedKey: null, subHover: -1 })

    // Root slice is never expandable either.
    const toRoot = fresh()
    expect(move(toRoot, at(0, 125)).action).toEqual({ type: 'clear' })
    expect(toRoot.expandedKey).toBeNull()

    // The hole folds the ring and clears any sub highlight.
    const toHole = fresh()
    move(toHole, at(1, 125))
    move(toHole, pointAt(CENTER, DISC_SUB_MID_RADIUS, subRingLayout(8, 1, 3)!.parentMid))
    expect(toHole.subHover).toBe(1)
    expect(move(toHole, pointAt(CENTER, DISC_HOLE_RADIUS - 5, midAngle(1, 8))).action).toEqual({ type: 'clear' })
    expect(toHole.snapshot()).toEqual({ expandedKey: null, subHover: -1 })

    // Going round the outside, opposite the fan: folds.
    const around = fresh()
    const p = pointAt(CENTER, 200, Math.PI)
    expect(move(around, p)).toEqual({ hit: { kind: 'outside' }, action: { type: 'none' } })
    expect(around.expandedKey).toBeNull()

    // Already folded: nothing more to clear.
    expect(move(around, p).action).toEqual({ type: 'none' })
  })

  it('switches between expandable folders: the old ring folds and the new one waits the full delay', () => {
    const tracker = new DiscSubRingTracker()
    // Pending on A, then move to B before the timer fires: timer restarts for B.
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'schedule', key: 'fa' })
    expect(move(tracker, at(2, 125)).action).toEqual({ type: 'schedule', key: 'fb' })
    expect(tracker.pendingKey).toBe('fb')
    expect(tracker.expandedKey).toBeNull()
    // The old key's timer firing is harmless (pending moved on).
    expect(tracker.expandPending(targets, childrenOf)).toBe(true)
    expect(tracker.expandedKey).toBe('fb')
    expect(tracker.layoutFor(targets, childrenOf)).toEqual(subRingLayout(8, 2, 2))

    // From B straight into A's inner half (not on the way to B's ring): B folds, A starts waiting.
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'schedule', key: 'fa' })
    expect(tracker.expandedKey).toBeNull()
    expect(tracker.pendingKey).toBe('fa')
    // Slightly different direction/radius on A: the pending distance baseline was reset on entry.
    expect(move(tracker, at(1, 126)).action).toEqual({ type: 'none' })
    expect(move(tracker, at(1, 130)).action).toEqual({ type: 'none' })
    expect(tracker.expandedKey).toBeNull()
  })

  it('never opens a pending key that has no children, and reset() clears everything', () => {
    const tracker = new DiscSubRingTracker()
    // A pending key that vanished (e.g. folders changed) does not open.
    const noKids = (): readonly DiscTarget[] => []
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'schedule', key: 'fa' })
    expect(tracker.expandPending(targets, noKids)).toBe(false)
    expect(tracker.pendingKey).toBeNull()
    expect(tracker.expandedKey).toBeNull()

    move(tracker, at(1, 125))
    tracker.expandPending(targets, childrenOf)
    move(tracker, pointAt(CENTER, DISC_SUB_MID_RADIUS, subRingLayout(8, 1, 3)!.parentMid))
    expect(tracker.snapshot()).toEqual({ expandedKey: 'fa', subHover: 1 })
    tracker.reset()
    expect(tracker.snapshot()).toEqual({ expandedKey: null, subHover: -1 })
    expect(tracker.pendingKey).toBeNull()
    // After a reset (page flip) the same coordinates start from scratch.
    expect(move(tracker, at(1, 125)).action).toEqual({ type: 'schedule', key: 'fa' })
  })

  it('folds and forgets the group when the page flips to targets that do not contain it', () => {
    const many = [
      ...FOLDERS,
      ...Array.from({ length: 6 }, (_, index) => folder(`extra-${index}`, `H${index}`))
    ]
    const built = buildDiscTargets(many)
    const first = getDiscPage(built, 0)
    const second = getDiscPage(built, 1)
    expect(second.pageCount).toBe(2)
    const firstKids = (index: number): readonly DiscTarget[] =>
      childrenOfFolder(many, first.targets[index]?.folderId ?? null)
    const tracker = new DiscSubRingTracker()
    const enter = hitTestDisc(CENTER, at(1, 125), first.targets.length, null)
    expect(tracker.pointer(enter, at(1, 125), first.targets, firstKids)).toEqual({ type: 'schedule', key: 'fa' })
    expect(tracker.expandPending(first.targets, firstKids)).toBe(true)
    expect(tracker.expandedKey).toBe('fa')

    tracker.reset() // page flip
    expect(tracker.layoutFor(second.targets, () => [])).toBeNull()
    expect(tracker.expandedIndex(second.targets)).toBe(-1)
  })

  it('handles a ring with only the root and one folder, and many children filling the whole circle', () => {
    const twoFolders = [folder('only', 'Only'), ...Array.from({ length: 10 }, (_, i) => folder(`c${i}`, `子${i}`, 'only'))]
    const two = getDiscPage(buildDiscTargets(twoFolders), 0)
    expect(two.targets.map((target) => target.name)).toEqual(['收藏库', 'Only'])
    const kids = (index: number): readonly DiscTarget[] => childrenOfFolder(twoFolders, two.targets[index]?.folderId ?? null)
    const tracker = new DiscSubRingTracker()
    // Slice 1 is the whole right half (90°..270°), mid 180°: pointing straight right-hand side.
    const east = pointAt(CENTER, 125, Math.PI)
    expect(hitTestDisc(CENTER, east, two.targets.length, null)).toEqual({ kind: 'segment', index: 1 })
    expect(tracker.pointer(hitTestDisc(CENTER, east, 2, null), east, two.targets, kids)).toEqual({
      type: 'schedule',
      key: 'only'
    })
    expect(tracker.expandPending(two.targets, kids)).toBe(true)
    const layout = tracker.layoutFor(two.targets, kids)
    expect(layout).toEqual(subRingLayout(2, 1, 10))
    expect(layout?.span).toBeCloseTo((Math.PI * 2) / 10, 12)
    // The whole circle is sub slices: every angle at the mid radius hits some child.
    for (let sub = 0; sub < 10; sub++) {
      const p = pointAt(CENTER, DISC_SUB_MID_RADIUS, subMidAngle(Math.PI, sub, 10, layout!.span))
      const hit = hitTestDisc(CENTER, p, 2, layout)
      expect(hit).toEqual({ kind: 'sub', index: 1, sub })
      if (hit.kind !== 'sub') throw new Error('expected a sub hit')
      expect(tracker.pointer(hit, p, two.targets, kids)).toEqual({ type: 'none' })
      expect(tracker.subHover).toBe(sub)
      // Dropping here picks the right child folder.
      expect(kids(hit.index)[hit.sub].name).toBe(`子${sub}`)
    }
  })
})

describe('disc targets and paging', () => {
  it('orders top-level folders like the panel (zh-Hans-CN, numeric) and skips nested ones', () => {
    expect(compareDiscFolderNames('项目2', '项目10')).toBeLessThan(0)
    const folders = [
      folder('f-10', '项目10'),
      folder('f-2', '项目2'),
      folder('child', '子文件夹', 'f-10'),
      folder('b', 'beta'),
      folder('a', 'Alpha'),
      folder('a2', 'alpha')
    ]
    const built = buildDiscTargets(folders)
    expect(built.root).toEqual({ key: DISC_ROOT_KEY, folderId: null, name: DISC_ROOT_LABEL, kind: 'root' })
    // zh-Hans-CN collation puts Han characters before Latin; case-only ties
    // fall back to folder id so the ring is deterministic (panel order).
    expect(built.folders.map((target) => target.name)).toEqual(['项目2', '项目10', 'Alpha', 'alpha', 'beta'])
    expect(built.folders.map((target) => target.folderId)).toEqual(['f-2', 'f-10', 'a', 'a2', 'b'])
    expect(built.folders.every((target) => target.kind === 'folder')).toBe(true)
  })

  it('returns one root-only page for an empty library', () => {
    const built = buildDiscTargets([])
    const page = getDiscPage(built, 0)
    expect(page.pageCount).toBe(1)
    expect(page.page).toBe(0)
    expect(page.folderCount).toBe(0)
    expect(page.targets).toHaveLength(1)
    expect(page.targets[0].kind).toBe('root')
  })

  it('fits the root plus seven folders on a page and wraps page indices', () => {
    expect(DISC_FOLDER_SLOTS).toBe(7)
    const folders = Array.from({ length: 8 }, (_, index) => folder(`id-${index}`, `文件夹${String(index + 1).padStart(2, '0')}`))
    const built = buildDiscTargets(folders)
    expect(built.folders).toHaveLength(8)

    const first = getDiscPage(built, 0)
    expect(first.pageCount).toBe(2)
    expect(first.folderCount).toBe(8)
    expect(first.page).toBe(0)
    expect(first.targets).toHaveLength(8)
    expect(first.targets[0].kind).toBe('root')
    expect(first.targets.slice(1).map((target) => target.name)).toEqual([
      '文件夹01',
      '文件夹02',
      '文件夹03',
      '文件夹04',
      '文件夹05',
      '文件夹06',
      '文件夹07'
    ])

    const second = getDiscPage(built, 1)
    expect(second.page).toBe(1)
    expect(second.targets).toHaveLength(2)
    expect(second.targets[0].kind).toBe('root')
    expect(second.targets[1].name).toBe('文件夹08')

    // Wrapping in both directions.
    expect(getDiscPage(built, 2).page).toBe(0)
    expect(getDiscPage(built, -1).page).toBe(1)
    expect(getDiscPage(built, -1).targets[1].name).toBe('文件夹08')
    expect(getDiscPage(built, Number.NaN).page).toBe(0)
    expect(getDiscPage(built, 1.9).page).toBe(1)
  })

  it('root is always on every page even when a page is full', () => {
    const folders = Array.from({ length: 15 }, (_, index) => folder(`id-${index}`, `d${String(index).padStart(2, '0')}`))
    const built = buildDiscTargets(folders)
    const third = getDiscPage(built, 2)
    expect(third.pageCount).toBe(3)
    expect(third.targets.map((target) => target.name)).toEqual(['收藏库', 'd14'])
  })
})

describe('drop result summaries', () => {
  it('reports a clean add', () => {
    const summary = summarizeDropResult(dropResult({ added: [item('1'), item('2')] }), '灵感')
    expect(summary).toEqual({ tone: 'ok', title: '已放入「灵感」', detail: '2 项' })
  })

  it('reports duplicates and partial outcomes', () => {
    expect(
      summarizeDropResult(dropResult({ duplicates: [{ name: 'a.png', itemId: 'x' }] }), '灵感')
    ).toEqual({
      tone: 'info',
      title: '已在收藏中',
      detail: '1 项'
    })
    expect(
      summarizeDropResult(
        dropResult({ added: [item('1')], duplicates: [{ name: 'b.png', itemId: 'y' }] }),
        '灵感'
      )
    ).toEqual({ tone: 'info', title: '已放入「灵感」', detail: '1 项 · 1 项已在收藏中' })
    expect(
      summarizeDropResult(
        dropResult({
          duplicates: [{ name: 'b.png', itemId: 'y' }],
          failed: [{ name: 'c.png', reason: '文件不存在' }]
        }),
        '灵感'
      )
    ).toEqual({
      tone: 'warn',
      title: '部分未放入「灵感」',
      detail: '1 项已在收藏中 · 1 项失败：文件不存在'
    })
  })

  it('reports failures and empty drops', () => {
    expect(
      summarizeDropResult(dropResult({ failed: [{ name: 'c.png', reason: '文件不存在' }] }), '收藏库')
    ).toEqual({ tone: 'warn', title: '未能放入「收藏库」', detail: '1 项失败：文件不存在' })
    expect(summarizeDropResult(dropResult({ added: [item('1')], failed: [{ name: 'c', reason: 'x' }] }), 'A')).toEqual({
      tone: 'info',
      title: '已放入「A」',
      detail: '1 项 · 1 项失败：x'
    })
    expect(summarizeDropResult(dropResult({}), 'A')).toEqual({
      tone: 'warn',
      title: '没有可收藏的内容',
      detail: null
    })
  })

  it('summarizes skipped payloads', () => {
    expect(summarizeSkipped(['纯文本'])).toEqual({ tone: 'warn', title: '没有可收藏的内容', detail: '纯文本' })
    expect(summarizeSkipped([])).toEqual({ tone: 'warn', title: '没有可收藏的内容', detail: null })
  })
})
