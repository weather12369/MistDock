/**
 * Quick-collect disc: shared constants, Filee-style donut geometry, ring targets
 * and drop-result summaries.
 *
 * Geometry (angles, hit testing, rounded wedge outlines, group fan-out) is a
 * TypeScript port of Filee's `src/Filee.App/Controls/DonutGeometry.cs`
 * (Copyright (c) 2026 Myeonggu Kim (KnifeLemon) and Filee contributors, MIT).
 * See THIRD_PARTY_NOTICES.md. Angles are measured clockwise from 12 o'clock in
 * radians; slice i is centred on i·span, so the first slice sits at the top
 * and the rest follow clockwise.
 */
import type { AddDroppedResult, LibraryFolder } from './library'

// ---------------------------------------------------------------------------
// Window / interaction constants (DIP)
// ---------------------------------------------------------------------------

export const DISC_WINDOW_SIZE = 600
export const DISC_CENTER_X = DISC_WINDOW_SIZE / 2
export const DISC_CENTER_Y = DISC_WINDOW_SIZE / 2
/** Outer radius of the main ring. */
export const DISC_OUTER_RADIUS = 172
/** Radius of the hole in the middle. */
export const DISC_HOLE_RADIUS = 78
/** Gap kept between neighbouring slices. */
export const DISC_SLICE_GAP = 5
export const DISC_SLICE_CORNER_RADIUS = 14

/** Root slice plus this many top-level folders fill one page. */
export const DISC_FOLDER_SLOTS = 7
export const DISC_PAGE_SIZE = DISC_FOLDER_SLOTS + 1

/** Cursor travel (physical px) after the mouse-down before the waiting window appears. */
export const DISC_DRAG_THRESHOLD_PX = 6
/** While waiting for DragEnter the window follows the cursor after this much travel. */
export const DISC_FOLLOW_THRESHOLD_PX = 20

/** One wheel turn (however many notches) flips once. */
export const DISC_WHEEL_QUIET_MS = 300
/** After the mouse button is released over the ring, how long a late `drop` is awaited. */
export const DISC_MOUSEUP_GRACE_MS = 600
/** A waiting window that never sees a file drag is dropped after this long. */
export const DISC_WAITING_TIMEOUT_MS = 8_000
/** The renderer must report the result within this time after a drop. */
export const DISC_DROPPED_TIMEOUT_MS = 15_000
/** Hard upper bound for one gesture. */
export const DISC_SESSION_MAX_MS = 60_000

export const DISC_ROOT_LABEL = '收藏库'
export const DISC_ROOT_KEY = 'root'

// ---------------------------------------------------------------------------
// Sub-ring: child folders of an expandable folder, fanned outside the main ring
// (Filee's group ring; radius band, delay and thresholds ported from DonutMenu)
// ---------------------------------------------------------------------------

/** A hovered/active slice pops out along its mid line by this much; hit testing adds the same slack. */
export const DISC_POP_OUT = 7
/** Gap between the main ring (including the pop-out) and a sub-ring. */
export const DISC_SUB_GAP = 7
/** Thickness of the sub-ring band. */
export const DISC_SUB_BAND = 52
export const DISC_SUB_INNER_RADIUS = DISC_OUTER_RADIUS + DISC_POP_OUT + DISC_SUB_GAP
export const DISC_SUB_OUTER_RADIUS = DISC_SUB_INNER_RADIUS + DISC_SUB_BAND
export const DISC_SUB_MID_RADIUS = (DISC_SUB_INNER_RADIUS + DISC_SUB_OUTER_RADIUS) / 2
/** Narrowest a sub-ring slice gets at its mid radius (Filee scales 44 px by ring size). */
export const DISC_SUB_MIN_WIDTH = 44 * (DISC_OUTER_RADIUS / 150)
export const DISC_SUB_CORNER_RADIUS = 12
export const DISC_SUB_SLICE_GAP = 4
/** How long the pointer rests on an expandable folder before its ring grows out (Filee ExpandDelay). */
export const DISC_EXPAND_DELAY_MS = 160
/** Moving this far outward while on an expandable folder opens its ring at once (Filee OutwardPixels). */
export const DISC_EXPAND_OUTWARD_PX = 10
/** How far past the sub-ring's outer edge still counts as heading for it (Filee BackdropMargin). */
export const DISC_SUB_REACH_MARGIN = 8

// ---------------------------------------------------------------------------
// Donut geometry (ported from Filee DonutGeometry.cs)
// ---------------------------------------------------------------------------

export interface Point {
  x: number
  y: number
}

export type DiscHitKind = 'outside' | 'center' | 'segment' | 'empty-ring'

export interface DiscHit {
  kind: DiscHitKind
  /** Slice index for `segment` hits; -1 otherwise. */
  index: number
}

/** One step of a slice outline: a straight line, or (arcRadius > 0) an arc. */
export interface OutlineStep {
  to: Point
  arcRadius: number
  largeArc: boolean
  clockwise: boolean
}

export interface WedgeOutline {
  start: Point
  steps: OutlineStep[]
  cornerRadius: number
}

const TAU = Math.PI * 2

/** IEEE 754 remainder (C# Math.IEEERemainder): x - n·y with n the nearest integer, ties to even. */
export function ieeeRemainder(x: number, y: number): number {
  const q = x / y
  if (!Number.isFinite(q)) return Number.NaN
  const floor = Math.floor(q)
  const diff = q - floor
  let n: number
  if (diff < 0.5) n = floor
  else if (diff > 0.5) n = floor + 1
  else n = floor % 2 === 0 ? floor : floor + 1
  return x - n * y
}

/** Angle covered by one of `count` slices. */
export function sliceSpan(count: number): number {
  return count <= 0 ? TAU : TAU / count
}

/** Centre angle of slice `index`. */
export function midAngle(index: number, count: number): number {
  return index * sliceSpan(count)
}

/** Converts a clockwise-from-top angle and radius into a point relative to `center`. */
export function pointAt(center: Point, radius: number, angle: number): Point {
  return { x: center.x + radius * Math.sin(angle), y: center.y - radius * Math.cos(angle) }
}

/** Clockwise-from-top angle (0..2π) of `p` around `center`. */
export function angleOf(center: Point, p: Point): number {
  const a = Math.atan2(p.x - center.x, center.y - p.y)
  return a < 0 ? a + TAU : a
}

/** Index of the slice containing the given angle. */
export function indexAt(angle: number, count: number): number {
  if (count <= 0) return -1
  const s = sliceSpan(count)
  return ((Math.floor((angle + s / 2) / s) % count) + count) % count
}

/** Classifies a point against the ring. `slack` extends the outer radius. */
export function hitTest(
  center: Point,
  p: Point,
  innerRadius: number,
  outerRadius: number,
  count: number,
  slack = 0
): DiscHit {
  const distance = Math.hypot(p.x - center.x, p.y - center.y)
  if (distance < innerRadius) return { kind: 'center', index: -1 }
  if (distance > outerRadius + slack) return { kind: 'outside', index: -1 }
  if (count === 0) return { kind: 'empty-ring', index: -1 }
  return { kind: 'segment', index: indexAt(angleOf(center, p), count) }
}

// --- Group fan-out (used when a folder slice opens its sub-ring) -------------

/** How far a group's fan reaches into each neighbouring slice, as a share of a slice. */
export const SUB_OVERHANG = 0.25
/** Narrowest a slice of a group's ring gets along its middle. */
export const MIN_SUB_WIDTH = 44
/** Slices sharing a group's fan at its narrowest. */
export const SUB_REFERENCE_COUNT = 3

export function subSpan(
  parentSpan: number,
  count: number,
  midRadius = 0,
  spread = 1,
  minWidth = MIN_SUB_WIDTH
): number {
  if (count <= 0) return 0
  let s = (parentSpan * (1 + 2 * SUB_OVERHANG)) / SUB_REFERENCE_COUNT
  if (midRadius > 0) s = Math.max(s, minWidth / midRadius)
  return Math.min(s * spread, TAU / count)
}

/** Centre angle of slice `sub` of a fan of `count`, centred on `parentMid`. */
export function subMidAngle(parentMid: number, sub: number, count: number, subSliceSpan: number): number {
  return parentMid + (sub - (count - 1) / 2) * subSliceSpan
}

/** Which slice of a group's fan (between innerRadius and outerRadius) holds `p`, or -1. */
export function subIndexAt(
  center: Point,
  p: Point,
  innerRadius: number,
  outerRadius: number,
  parentMid: number,
  count: number,
  subSliceSpan: number
): number {
  const distance = Math.hypot(p.x - center.x, p.y - center.y)
  if (count <= 0 || distance < innerRadius || distance > outerRadius) return -1
  const delta = ieeeRemainder(angleOf(center, p) - parentMid, TAU)
  const sub = Math.floor(delta / subSliceSpan + count / 2)
  return sub >= 0 && sub < count ? sub : -1
}

/**
 * Width of each slice of a group's sub-ring of `childCount` children on a
 * `mainCount`-slice ring. Up to three children (Filee's reference fan) they
 * spread around the parent slice's direction, reaching into its neighbours and
 * at least DISC_SUB_MIN_WIDTH wide. More children than that fill the whole ring
 * evenly so every child gets its own slice (labels shrink by density in the UI).
 */
export function discSubSpan(mainCount: number, childCount: number): number {
  if (mainCount <= 0 || childCount <= 0) return 0
  if (childCount > SUB_REFERENCE_COUNT) return TAU / childCount
  return subSpan(sliceSpan(mainCount), childCount, DISC_SUB_MID_RADIUS, 1, DISC_SUB_MIN_WIDTH)
}

export interface DiscSubRingLayout {
  /** Main-ring index of the folder whose children are fanned out. */
  parentIndex: number
  /** Centre angle of the parent slice (the fan is centred on it). */
  parentMid: number
  count: number
  /** Angular width of each sub slice. */
  span: number
  inner: number
  outer: number
  mid: number
}

/** Geometry of the sub-ring fanned out for `parentIndex`, or null when it cannot open. */
export function subRingLayout(mainCount: number, parentIndex: number, childCount: number): DiscSubRingLayout | null {
  if (mainCount <= 0 || parentIndex < 0 || parentIndex >= mainCount || childCount <= 0) return null
  return {
    parentIndex,
    parentMid: midAngle(parentIndex, mainCount),
    count: childCount,
    span: discSubSpan(mainCount, childCount),
    inner: DISC_SUB_INNER_RADIUS,
    outer: DISC_SUB_OUTER_RADIUS,
    mid: DISC_SUB_MID_RADIUS
  }
}

/** True when `p` lies inside the angular fan `count` slices of `fanSpan` sweep around `parentMid` (any distance). */
export function inFan(center: Point, p: Point, parentMid: number, count: number, fanSpan: number): boolean {
  if (count <= 0 || fanSpan <= 0) return false
  const delta = ieeeRemainder(angleOf(center, p) - parentMid, TAU)
  const sub = Math.floor(delta / fanSpan + count / 2)
  return sub >= 0 && sub < count
}

/** What sits under a point of the overlay: the main ring, an open folder's sub-ring, the hole or nothing. */
export type DiscSurfaceHit =
  | { kind: 'center' }
  | { kind: 'segment'; index: number }
  /** A slice of the expanded folder's sub-ring: parent main index and child index. */
  | { kind: 'sub'; index: number; sub: number }
  | { kind: 'outside' }

/**
 * Hit-tests the open sub-ring first, then the main ring (with `slack` for the
 * hover pop-out; Filee passes PopOut as the slack). The gap between the main
 * ring and an open sub-ring still counts as the expanded folder while the
 * pointer is inside its fan, so crossing it never folds the ring (Filee HitTest).
 */
export function hitTestDisc(
  center: Point,
  p: Point,
  mainCount: number,
  sub: DiscSubRingLayout | null,
  slack = DISC_POP_OUT
): DiscSurfaceHit {
  const mainHit = hitTest(center, p, DISC_HOLE_RADIUS, DISC_OUTER_RADIUS, mainCount, slack)
  if (sub) {
    const subIndex = subIndexAt(center, p, sub.inner, sub.outer, sub.parentMid, sub.count, sub.span)
    if (subIndex >= 0) return { kind: 'sub', index: sub.parentIndex, sub: subIndex }
    const distance = Math.hypot(p.x - center.x, p.y - center.y)
    if (mainHit.kind === 'outside' && distance < sub.inner && inFan(center, p, sub.parentMid, sub.count, sub.span)) {
      return { kind: 'segment', index: sub.parentIndex }
    }
  }
  if (mainHit.kind === 'segment') return { kind: 'segment', index: mainHit.index }
  if (mainHit.kind === 'center') return { kind: 'center' }
  return { kind: 'outside' }
}

/** Looks up the direct children (sub-ring slices) of the main-ring target at `index`. */
export type DiscChildrenLookup = (index: number) => readonly DiscTarget[]

export interface DiscSubTrackerSnapshot {
  expandedKey: string | null
  subHover: number
}

export type DiscSubAction =
  | { type: 'none' }
  /** Resting on `key`: the caller starts (or restarts) the DISC_EXPAND_DELAY_MS timer. */
  | { type: 'schedule'; key: string }
  /** Nothing is pending any more: the caller clears the timer. */
  | { type: 'clear' }
  /** The folder opened now (moved outward / flicked into the fan); the caller clears the timer. */
  | { type: 'open'; key: string }

/**
 * Pure pointer rules for sub-rings, ported from Filee's DonutMenu.Groups
 * TrackGroups (without the held-group, keyboard and see-through-seam cases
 * MistDock does not have):
 *
 *  - resting on an expandable folder starts a timer (`schedule`); the caller
 *    calls expandPending() after DISC_EXPAND_DELAY_MS
 *  - moving DISC_EXPAND_OUTWARD_PX outward on it, or flicking straight into
 *    the direction of its fan, opens it at once (`open`)
 *  - while open, the pointer may cross the gap to the ring and the outer half
 *    of a neighbour in the fan's direction without folding it
 *  - another slice, the hole, or going round the outside away from the fan
 *    folds it; another expandable slice folds it and waits on that one
 */
export class DiscSubRingTracker {
  private expanded: string | null = null
  private pending: string | null = null
  private pendingDistance = 0
  private subHoverIndex = -1

  get expandedKey(): string | null {
    return this.expanded
  }

  get pendingKey(): string | null {
    return this.pending
  }

  get subHover(): number {
    return this.subHoverIndex
  }

  snapshot(): DiscSubTrackerSnapshot {
    return { expandedKey: this.expanded, subHover: this.subHoverIndex }
  }

  /** Folds everything (page flip, gesture end, pointer left the overlay). */
  reset(): void {
    this.expanded = null
    this.pending = null
    this.pendingDistance = 0
    this.subHoverIndex = -1
  }

  /** Main index of the expanded group on the given page, or -1. */
  expandedIndex(targets: readonly DiscTarget[]): number {
    return this.expanded === null ? -1 : targets.findIndex((target) => target.key === this.expanded)
  }

  /** Layout of the expanded group's fan, or null when nothing is expanded. */
  layoutFor(targets: readonly DiscTarget[], childrenOf: DiscChildrenLookup): DiscSubRingLayout | null {
    const index = this.expandedIndex(targets)
    if (index < 0) return null
    return subRingLayout(targets.length, index, childrenOf(index).length)
  }

  /** Opens the pending folder (rest timer elapsed). Returns true when a ring opened. */
  expandPending(targets: readonly DiscTarget[], childrenOf: DiscChildrenLookup): boolean {
    if (this.pending === null) return false
    const index = targets.findIndex((target) => target.key === this.pending)
    if (index < 0 || childrenOf(index).length === 0) {
      this.pending = null
      return false
    }
    this.open(index, targets)
    return true
  }

  /** Feeds one pointer position (a dragover or the drop's coordinates). */
  pointer(hit: DiscSurfaceHit, p: Point, targets: readonly DiscTarget[], childrenOf: DiscChildrenLookup): DiscSubAction {
    const count = targets.length
    const distance = Math.hypot(p.x - CENTER_POINT.x, p.y - CENTER_POINT.y)
    const expandedIndex = this.expandedIndex(targets)
    switch (hit.kind) {
      case 'sub': {
        this.subHoverIndex = hit.sub
        return { type: 'none' }
      }
      case 'segment': {
        this.subHoverIndex = -1
        if (expandedIndex >= 0 && hit.index === expandedIndex) return { type: 'none' }
        if (expandedIndex >= 0 && this.onWayToRing(p, targets, childrenOf, expandedIndex)) {
          // A neighbour's outer half under the open ring, crossed on the way to its outer slices.
          return { type: 'none' }
        }
        const target = targets[hit.index]
        if (!target || childrenOf(hit.index).length === 0) {
          const had = this.expanded !== null || this.pending !== null
          this.expanded = null
          this.pending = null
          return had ? { type: 'clear' } : { type: 'none' }
        }
        if (this.pending !== target.key) {
          // Another expandable slice: the old ring folds, this one waits the full delay.
          this.expanded = null
          this.pending = target.key
          this.pendingDistance = distance
          return { type: 'schedule', key: target.key }
        }
        if (distance - this.pendingDistance >= DISC_EXPAND_OUTWARD_PX) {
          this.open(hit.index, targets)
          return { type: 'open', key: target.key }
        }
        this.pendingDistance = Math.min(this.pendingDistance, distance)
        return { type: 'none' }
      }
      case 'outside': {
        this.subHoverIndex = -1
        if (this.pending !== null) {
          const pendingIndex = targets.findIndex((target) => target.key === this.pending)
          const layout =
            pendingIndex >= 0 ? subRingLayout(count, pendingIndex, childrenOf(pendingIndex).length) : null
          if (
            layout &&
            distance <= layout.outer + DISC_SUB_REACH_MARGIN &&
            inFan(CENTER_POINT, p, layout.parentMid, layout.count, layout.span)
          ) {
            // Flicked straight out to where the ring opens: no need to wait.
            this.open(pendingIndex, targets)
            return { type: 'open', key: targets[pendingIndex].key }
          }
        }
        let action: DiscSubAction = { type: 'none' }
        if (this.pending !== null) {
          this.pending = null
          action = { type: 'clear' }
        }
        if (expandedIndex >= 0) {
          const layout = subRingLayout(count, expandedIndex, childrenOf(expandedIndex).length)
          if (layout && !inFan(CENTER_POINT, p, layout.parentMid, layout.count, layout.span)) {
            this.expanded = null // went round the outside, away from the ring
          }
        }
        return action
      }
      default: {
        // The hole.
        const had = this.expanded !== null || this.pending !== null || this.subHoverIndex !== -1
        this.expanded = null
        this.pending = null
        this.subHoverIndex = -1
        return had ? { type: 'clear' } : { type: 'none' }
      }
    }
  }

  private open(index: number, targets: readonly DiscTarget[]): void {
    this.expanded = targets[index].key
    this.pending = null
    this.subHoverIndex = -1
  }

  private onWayToRing(p: Point, targets: readonly DiscTarget[], childrenOf: DiscChildrenLookup, expandedIndex: number): boolean {
    const layout = subRingLayout(targets.length, expandedIndex, childrenOf(expandedIndex).length)
    if (!layout) return false
    const distance = Math.hypot(p.x - CENTER_POINT.x, p.y - CENTER_POINT.y)
    return distance > (DISC_HOLE_RADIUS + DISC_OUTER_RADIUS) / 2 && inFan(CENTER_POINT, p, layout.parentMid, layout.count, layout.span)
  }
}

// --- Wedge outlines ----------------------------------------------------------

/** Rounding below this (in pixels) is not visible: the slice stays sharp. */
export const MIN_CORNER_RADIUS = 0.25

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** Signed angle of `p` from `mid`, -π..π (negative before it). */
function offset(center: Point, p: Point, mid: number): number {
  return ieeeRemainder(angleOf(center, p) - mid, TAU)
}

interface CornerSolution {
  center: Point
  onArc: Point
  onLine: Point
  along: number
}

/**
 * The rounded corner where the slice's start side (outerSide → innerSide) meets
 * the circle of radius `circle`: arc centre, tangent points and how far along
 * the side (from outerSide) it touches.
 */
function corner(
  center: Point,
  outerSide: Point,
  innerSide: Point,
  circle: number,
  radius: number,
  outer: boolean
): CornerSolution | null {
  const length = distance(outerSide, innerSide)
  if (length <= 0) return null
  const u = { x: (innerSide.x - outerSide.x) / length, y: (innerSide.y - outerSide.y) / length }
  const tangent = { x: Math.cos(angleOf(center, outerSide)), y: Math.sin(angleOf(center, outerSide)) }
  let n = { x: -u.y, y: u.x }
  if (n.x * tangent.x + n.y * tangent.y < 0) n = { x: -n.x, y: -n.y }

  const dist = outer ? circle - radius : circle + radius
  const w = { x: outerSide.x + n.x * radius - center.x, y: outerSide.y + n.y * radius - center.y }
  const b = w.x * u.x + w.y * u.y
  const disc = b * b - (w.x * w.x + w.y * w.y - dist * dist)
  if (disc < 0) return null
  const t = -b - Math.sqrt(disc)
  if (t < 0 || t > length) return null
  const c = { x: outerSide.x + n.x * radius + u.x * t, y: outerSide.y + n.y * radius + u.y * t }
  const toCenter = { x: c.x - center.x, y: c.y - center.y }
  const toCenterLength = Math.hypot(toCenter.x, toCenter.y) || 1
  const onArc = {
    x: center.x + (toCenter.x / toCenterLength) * circle,
    y: center.y + (toCenter.y / toCenterLength) * circle
  }
  return { center: c, onArc, onLine: { x: outerSide.x + u.x * t, y: outerSide.y + u.y * t }, along: t }
}

/** The slice with corners of `radius`, or null when they don't fit. */
function roundedWedge(
  center: Point,
  innerRadius: number,
  outerRadius: number,
  mid: number,
  outerHalf: number,
  innerHalf: number,
  radius: number
): WedgeOutline | null {
  const outerSide = pointAt(center, outerRadius, mid - outerHalf)
  const innerSide = pointAt(center, innerRadius, mid - innerHalf)
  const o = corner(center, outerSide, innerSide, outerRadius, radius, true)
  const i = corner(center, outerSide, innerSide, innerRadius, radius, false)
  if (!o || !i) return null
  if (o.along >= i.along || offset(center, o.center, mid) >= 0 || offset(center, i.center, mid) >= 0) return null

  const mirror = (p: Point): Point => pointAt(center, distance(center, p), 2 * mid - angleOf(center, p))
  const outerArc = -offset(center, o.center, mid)
  const innerArc = -offset(center, i.center, mid)
  return {
    start: o.onArc,
    steps: [
      { to: mirror(o.onArc), arcRadius: outerRadius, largeArc: outerArc > Math.PI / 2, clockwise: true },
      { to: mirror(o.onLine), arcRadius: radius, largeArc: false, clockwise: true },
      { to: mirror(i.onLine), arcRadius: 0, largeArc: false, clockwise: true },
      { to: mirror(i.onArc), arcRadius: radius, largeArc: false, clockwise: true },
      { to: i.onArc, arcRadius: innerRadius, largeArc: innerArc > Math.PI / 2, clockwise: false },
      { to: i.onLine, arcRadius: radius, largeArc: false, clockwise: true },
      { to: o.onLine, arcRadius: 0, largeArc: false, clockwise: true },
      { to: o.onArc, arcRadius: radius, largeArc: false, clockwise: true }
    ],
    cornerRadius: radius
  }
}

/**
 * Outline of a slice of `sliceSpan` radians centred on `mid`, between
 * `innerRadius` and `outerRadius`, with a constant `gap` to its neighbours.
 * `cornerRadius` rounds its four corners and shrinks to what fits a thin or
 * short slice; 0 gives the sharp slice. Hit testing keeps the sharp sector.
 */
export function wedge(
  center: Point,
  innerRadius: number,
  outerRadius: number,
  mid: number,
  sliceSpanRadians: number,
  gap: number,
  cornerRadius = 0
): WedgeOutline {
  const outerHalf = Math.max(0.001, sliceSpanRadians / 2 - gap / 2 / outerRadius)
  const innerHalf = Math.max(0.001, sliceSpanRadians / 2 - gap / 2 / innerRadius)
  const outerStart = pointAt(center, outerRadius, mid - outerHalf)
  const innerStart = pointAt(center, innerRadius, mid - innerHalf)

  const radius = Math.min(cornerRadius, (outerRadius - innerRadius) / 2)
  if (radius > MIN_CORNER_RADIUS) {
    const rounded = roundedWedge(center, innerRadius, outerRadius, mid, outerHalf, innerHalf, radius)
    if (rounded) return rounded
    // Too thin or short for it: the largest rounding that fits, found by halving.
    let best: WedgeOutline | null = null
    let low = 0
    let high = radius
    for (let step = 0; step < 14; step++) {
      const r = (low + high) / 2
      const fits = roundedWedge(center, innerRadius, outerRadius, mid, outerHalf, innerHalf, r)
      if (fits) {
        best = fits
        low = r
      } else {
        high = r
      }
    }
    if (best && low > MIN_CORNER_RADIUS) return best
  }

  return {
    start: outerStart,
    steps: [
      {
        to: pointAt(center, outerRadius, mid + outerHalf),
        arcRadius: outerRadius,
        largeArc: outerHalf * 2 > Math.PI,
        clockwise: true
      },
      { to: pointAt(center, innerRadius, mid + innerHalf), arcRadius: 0, largeArc: false, clockwise: true },
      { to: innerStart, arcRadius: innerRadius, largeArc: innerHalf * 2 > Math.PI, clockwise: false }
    ],
    cornerRadius: 0
  }
}

function fmt(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

/** SVG path data of a wedge outline (arcs map to the SVG `A` command). */
export function wedgePath(outline: WedgeOutline): string {
  const parts = [`M ${fmt(outline.start.x)} ${fmt(outline.start.y)}`]
  for (const step of outline.steps) {
    if (step.arcRadius > 0) {
      parts.push(
        `A ${fmt(step.arcRadius)} ${fmt(step.arcRadius)} 0 ${step.largeArc ? 1 : 0} ${step.clockwise ? 1 : 0} ${fmt(step.to.x)} ${fmt(step.to.y)}`
      )
    } else {
      parts.push(`L ${fmt(step.to.x)} ${fmt(step.to.y)}`)
    }
  }
  parts.push('Z')
  return parts.join(' ')
}

// ---------------------------------------------------------------------------
// Ring targets, paging and summaries
// ---------------------------------------------------------------------------

export type DiscTargetKind = 'root' | 'folder'

export interface DiscTarget {
  /** `'root'` or the folder id. */
  key: string
  /** null = library root. */
  folderId: string | null
  name: string
  kind: DiscTargetKind
}

export interface DiscPage {
  /** Zero-based page actually shown (wrapped into 0..pageCount-1). */
  page: number
  pageCount: number
  /** Root first, then the page's top-level folders. */
  targets: DiscTarget[]
  /** Total number of top-level folders. */
  folderCount: number
}

/** State pushed to the disc window when a gesture starts (and on demand). */
export interface DiscStatePayload {
  folders: LibraryFolder[]
  error: string | null
}

/** Toggle sent when Tab or the wheel flips the ring to another page. */
export interface DiscFlipPayload {
  delta: number
}

export type DiscSummaryTone = 'ok' | 'info' | 'warn' | 'error'

export interface DiscSummary {
  tone: DiscSummaryTone
  title: string
  detail: string | null
}

const folderCollator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })

/** Same ordering as the panel's folder list (zh-Hans-CN, numeric, then code-unit order). */
export function compareDiscFolderNames(a: string, b: string): number {
  const result = folderCollator.compare(a, b)
  if (result !== 0) return result
  return a < b ? -1 : a > b ? 1 : 0
}

const CENTER_POINT: Point = { x: DISC_CENTER_X, y: DISC_CENTER_Y }

function compareFolderIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Direct child folders of `folderId` (null = the library root holds the top-level folders). */
export function childrenOfFolder(folders: readonly LibraryFolder[], folderId: string | null): DiscTarget[] {
  if (!folderId) return []
  return folders
    .filter((folder) => folder.parentId === folderId)
    .slice()
    .sort((a, b) => compareDiscFolderNames(a.name, b.name) || compareFolderIds(a.id, b.id))
    .map((folder) => ({ key: folder.id, folderId: folder.id, name: folder.name, kind: 'folder' as const }))
}

/** Root target followed by the top-level folders in panel order. */
export function buildDiscTargets(folders: readonly LibraryFolder[]): { root: DiscTarget; folders: DiscTarget[] } {
  const root: DiscTarget = { key: DISC_ROOT_KEY, folderId: null, name: DISC_ROOT_LABEL, kind: 'root' }
  const top = folders
    .filter((folder) => folder.parentId === null)
    .slice()
    .sort((a, b) => compareDiscFolderNames(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    root,
    folders: top.map((folder) => ({ key: folder.id, folderId: folder.id, name: folder.name, kind: 'folder' as const }))
  }
}

/** One page of the main ring: the root slice is always first, then up to seven folders. */
export function getDiscPage(
  built: { root: DiscTarget; folders: readonly DiscTarget[] },
  pageIndex: number
): DiscPage {
  const folderCount = built.folders.length
  const pageCount = Math.max(1, Math.ceil(folderCount / DISC_FOLDER_SLOTS))
  const raw = Number.isFinite(pageIndex) ? Math.trunc(pageIndex) : 0
  const page = ((raw % pageCount) + pageCount) % pageCount
  const start = page * DISC_FOLDER_SLOTS
  const slice = built.folders.slice(start, start + DISC_FOLDER_SLOTS)
  return {
    page,
    pageCount,
    targets: [built.root, ...slice],
    folderCount
  }
}

/**
 * Result summary shown on the disc after `addDropped` settles. Duplicates are
 * matched against the whole library (the same source the panel already has),
 * so a duplicate is reported as "already collected" rather than claiming it
 * sits in the folder that was just targeted.
 */
export function summarizeDropResult(result: AddDroppedResult, targetName: string): DiscSummary {
  const added = result.added.length
  const duplicates = result.duplicates.length
  const failed = result.failed.length

  if (added > 0) {
    const parts = [`${added} 项`]
    if (duplicates > 0) parts.push(`${duplicates} 项已在收藏中`)
    if (failed > 0) parts.push(`${failed} 项失败：${result.failed[0].reason}`)
    return {
      tone: duplicates === 0 && failed === 0 ? 'ok' : 'info',
      title: `已放入「${targetName}」`,
      detail: parts.join(' · ')
    }
  }
  if (duplicates > 0 && failed === 0) {
    return { tone: 'info', title: '已在收藏中', detail: `${duplicates} 项` }
  }
  if (duplicates > 0) {
    return {
      tone: 'warn',
      title: `部分未放入「${targetName}」`,
      detail: `${duplicates} 项已在收藏中 · ${failed} 项失败：${result.failed[0].reason}`
    }
  }
  if (failed > 0) {
    return { tone: 'warn', title: `未能放入「${targetName}」`, detail: `${failed} 项失败：${result.failed[0].reason}` }
  }
  return { tone: 'warn', title: '没有可收藏的内容', detail: null }
}

/** Summary when the drop carried nothing collectable. */
export function summarizeSkipped(skipped: readonly string[]): DiscSummary {
  return { tone: 'warn', title: '没有可收藏的内容', detail: skipped[0] ?? null }
}
