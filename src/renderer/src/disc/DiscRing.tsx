import { AlertTriangle, Folder, Library, LoaderCircle, MousePointer2 } from 'lucide-react'
import { useMemo, type CSSProperties, type JSX } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  DISC_CENTER_X,
  DISC_CENTER_Y,
  DISC_FOLDER_SLOTS,
  DISC_HOLE_RADIUS,
  DISC_OUTER_RADIUS,
  DISC_POP_OUT,
  DISC_SLICE_CORNER_RADIUS,
  DISC_SLICE_GAP,
  DISC_SUB_CORNER_RADIUS,
  DISC_SUB_MID_RADIUS,
  DISC_SUB_SLICE_GAP,
  DISC_WINDOW_SIZE,
  midAngle,
  pointAt,
  sliceSpan,
  subMidAngle,
  subRingLayout,
  wedge,
  wedgePath,
  type DiscTarget,
  type Point
} from '@shared/disc'

export type DiscPhase = 'idle' | 'waiting' | 'visible' | 'processing' | 'result'

/** Folder slice colours (top-light → base), shared by light and dark themes. */
const TONE_PALETTE: ReadonlyArray<{ light: string; base: string }> = [
  { light: '#7a98ff', base: '#4c74ff' },
  { light: '#9d85ff', base: '#7a5cff' },
  { light: '#ef7ebb', base: '#d94f9b' },
  { light: '#ff9176', base: '#ef6a4c' },
  { light: '#eab04a', base: '#cf8a12' },
  { light: '#5ac88e', base: '#2fa56a' },
  { light: '#4bc3c8', base: '#1c9fa6' },
  { light: '#8493d4', base: '#5a6bb0' }
]

const ROOT_TONE = { light: '#7d97ff', base: '#4568f5' }

const CENTER: Point = { x: DISC_CENTER_X, y: DISC_CENTER_Y }
/** Radius (from the ring centre) at which the main slice labels sit. */
const LABEL_RADIUS = (DISC_HOLE_RADIUS + DISC_OUTER_RADIUS) / 2
const SINGLE_RING_RADIUS = (DISC_HOLE_RADIUS + DISC_OUTER_RADIUS) / 2
const SINGLE_RING_WIDTH = DISC_OUTER_RADIUS - DISC_HOLE_RADIUS

/** Group chevron by the outer edge of an expandable slice (Filee group mark). */
const CHEVRON_INSET = 7
const CHEVRON_DEPTH = 4.5
const CHEVRON_HALF_WIDTH = 5

/** Arc length (px at the sub-ring's mid radius) below which sub labels shrink.
 *  A 3-child fan on an 8-slice ring is ~83 px: labels drop to the dense size there. */
const SUB_DENSE_ARC = 92
const SUB_VERY_DENSE_ARC = 52

export interface DiscSubRingView {
  parentIndex: number
  parentKey: string
  parentName: string
  children: readonly DiscTarget[]
  hoverIndex: number
}

export interface DiscRingProps {
  phase: DiscPhase
  /** Root first, then the current page's folders (from getDiscPage). */
  targets: DiscTarget[]
  /** Zero-based current page; keeps folder colours stable across pages. */
  page: number
  pageCount: number
  hoverKey: string | null
  selectedKey: string | null
  /** Name shown in the hub while processing (the child folder for a sub-ring drop). */
  selectedName: string | null
  /** Library error shown in the hub instead of the drag hint. */
  error: string | null
  /** Keys of the main slices that have direct child folders (drawn with a group chevron). */
  expandableKeys: ReadonlySet<string>
  /** Open sub-ring (child folders of an expandable slice), or null. */
  subRing: DiscSubRingView | null
}

interface SliceModel {
  target: DiscTarget
  index: number
  /** SVG path data (empty for the single-target ring drawn as a circle). */
  path: string
  toneId: string
  label: Point
  pop: CSSProperties
}

function popStyle(angle: number): CSSProperties {
  const x = Math.round(Math.sin(angle) * DISC_POP_OUT * 100) / 100
  const y = Math.round(-Math.cos(angle) * DISC_POP_OUT * 100) / 100
  return { '--pop-x': `${x}px`, '--pop-y': `${y}px` } as CSSProperties
}

function fmt(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

function chevronPath(mid: number): string {
  const tip = pointAt(CENTER, DISC_OUTER_RADIUS - CHEVRON_INSET, mid)
  const back = DISC_OUTER_RADIUS - CHEVRON_INSET - CHEVRON_DEPTH
  const turn = CHEVRON_HALF_WIDTH / back
  const a = pointAt(CENTER, back, mid - turn)
  const b = pointAt(CENTER, back, mid + turn)
  return `M ${fmt(a.x)} ${fmt(a.y)} L ${fmt(tip.x)} ${fmt(tip.y)} L ${fmt(b.x)} ${fmt(b.y)}`
}

function buildSlices(targets: readonly DiscTarget[], page: number): SliceModel[] {
  const count = targets.length
  return targets.map((target, index) => {
    const mid = midAngle(index, count)
    return {
      target,
      index,
      path:
        count <= 1
          ? ''
          : wedgePath(
              wedge(
                CENTER,
                DISC_HOLE_RADIUS,
                DISC_OUTER_RADIUS,
                mid,
                sliceSpan(count),
                DISC_SLICE_GAP,
                DISC_SLICE_CORNER_RADIUS
              )
            ),
      toneId:
        target.kind === 'root'
          ? 'root'
          : String((page * DISC_FOLDER_SLOTS + index - 1) % TONE_PALETTE.length),
      label: pointAt(CENTER, LABEL_RADIUS, mid),
      pop: popStyle(mid)
    }
  })
}

interface SubSliceModel {
  target: DiscTarget
  index: number
  path: string
  label: Point
}

/**
 * The ring drawn inside the 600×600 overlay: rounded wedge slices (Filee's
 * DonutGeometry), their labels and group chevrons, the sub-ring fanned out
 * for an expandable folder, the centre hub and the page indicator. Purely
 * presentational — hit testing lives in DiscApp using the same geometry.
 */
export function DiscRing({
  phase,
  targets,
  page,
  pageCount,
  hoverKey,
  selectedKey,
  selectedName,
  error,
  expandableKeys,
  subRing
}: DiscRingProps): JSX.Element {
  const slices = useMemo(() => buildSlices(targets, page), [targets, page])
  const processing = phase === 'processing'
  const hovered = targets.find((target) => target.key === hoverKey) ?? null
  const selected = processing ? (targets.find((target) => target.key === selectedKey) ?? null) : null
  // While a sub-ring is open the expanded folder stays the active main slice.
  const activeKey = processing ? (selected?.key ?? null) : (hovered?.key ?? null)
  const single = slices.length === 1

  const subLayout = useMemo(
    () => (subRing ? subRingLayout(targets.length, subRing.parentIndex, subRing.children.length) : null),
    [subRing, targets.length]
  )
  const subSlices = useMemo<SubSliceModel[]>(() => {
    if (!subRing || !subLayout) return []
    return subRing.children.map((target, index) => {
      const mid = subMidAngle(subLayout.parentMid, index, subLayout.count, subLayout.span)
      return {
        target,
        index,
        path: wedgePath(
          wedge(CENTER, subLayout.inner, subLayout.outer, mid, subLayout.span, DISC_SUB_SLICE_GAP, DISC_SUB_CORNER_RADIUS)
        ),
        label: pointAt(CENTER, DISC_SUB_MID_RADIUS, mid)
      }
    })
  }, [subRing, subLayout])

  const subDensity = useMemo(() => {
    if (!subLayout) return ''
    const arc = subLayout.span * DISC_SUB_MID_RADIUS
    if (arc < SUB_VERY_DENSE_ARC) return ' is-very-dense'
    if (arc < SUB_DENSE_ARC) return ' is-dense'
    return ''
  }, [subLayout])

  // Paint the active slice last so its popped-out body overlaps its neighbours.
  const ordered = useMemo(() => {
    if (!activeKey) return slices
    return [
      ...slices.filter((slice) => slice.target.key !== activeKey),
      ...slices.filter((slice) => slice.target.key === activeKey)
    ]
  }, [slices, activeKey])

  const sliceClass = (target: DiscTarget): string => {
    const classes = ['disc-slice']
    if (target.key === activeKey) classes.push('is-active')
    if (processing && target.key !== selected?.key) classes.push('is-dim')
    return classes.join(' ')
  }

  const chevronClass = (target: DiscTarget): string => {
    const classes = ['disc-chevron']
    if (target.key === activeKey) classes.push('is-active')
    if (processing && target.key !== selected?.key) classes.push('is-dim')
    return classes.join(' ')
  }

  const subHovered =
    subRing && subRing.hoverIndex >= 0 ? (subRing.children[subRing.hoverIndex] ?? null) : null
  const expandedHovered =
    subRing != null && hovered != null && hovered.key === subRing.parentKey && !subHovered

  const anchor = subLayout ? pointAt(CENTER, subLayout.inner, subLayout.parentMid) : null

  return (
    <div className="disc-ring" data-processing={processing ? 'true' : 'false'}>
      <svg
        className="disc-svg"
        viewBox={`0 0 ${DISC_WINDOW_SIZE} ${DISC_WINDOW_SIZE}`}
        width={DISC_WINDOW_SIZE}
        height={DISC_WINDOW_SIZE}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="disc-tone-root" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={ROOT_TONE.light} />
            <stop offset="100%" stopColor={ROOT_TONE.base} />
          </linearGradient>
          {TONE_PALETTE.map((tone, index) => (
            <linearGradient key={index} id={`disc-tone-${index}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={tone.light} />
              <stop offset="100%" stopColor={tone.base} />
            </linearGradient>
          ))}
        </defs>
        {single ? (
          <circle
            className={sliceClass(slices[0].target)}
            style={slices[0].pop}
            cx={DISC_CENTER_X}
            cy={DISC_CENTER_Y}
            r={SINGLE_RING_RADIUS}
            fill="none"
            stroke="url(#disc-tone-root)"
            strokeWidth={SINGLE_RING_WIDTH}
          />
        ) : (
          ordered.map((slice) => (
            <path
              key={slice.target.key}
              className={sliceClass(slice.target)}
              style={slice.pop}
              d={slice.path}
              fill={`url(#disc-tone-${slice.toneId})`}
              stroke="rgb(255 255 255 / 0.22)"
              strokeWidth={1}
            />
          ))
        )}
        {slices.map((slice) =>
          slice.target.kind === 'folder' && expandableKeys.has(slice.target.key) ? (
            <path
              key={`chevron-${slice.target.key}`}
              className={chevronClass(slice.target)}
              style={slice.pop}
              d={chevronPath(midAngle(slice.index, slices.length))}
              fill="none"
              stroke="rgb(255 255 255 / 0.86)"
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null
        )}
      </svg>

      <div className="disc-labels" aria-hidden="true">
        {slices.map((slice) => {
          const isActive = slice.target.key === activeKey
          const isDim = processing && slice.target.key !== selected?.key
          return (
            <div
              key={slice.target.key}
              className={`disc-label${isActive ? ' is-active' : ''}${isDim ? ' is-dim' : ''}`}
              style={{ left: slice.label.x, top: slice.label.y }}
            >
              {slice.target.kind === 'root' ? (
                <Library size={15} strokeWidth={2.2} />
              ) : (
                <Folder size={15} strokeWidth={2.2} />
              )}
              <span className="disc-label-name">{slice.target.name}</span>
            </div>
          )
        })}
      </div>

      <AnimatePresence>
        {subRing && subLayout && anchor ? (
          <motion.div
            key={subRing.parentKey}
            className={`disc-sub-layer${subDensity}`}
            style={{ transformOrigin: `${anchor.x}px ${anchor.y}px` }}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.86, transition: { duration: 0.12, ease: 'easeOut' } }}
            transition={{ type: 'spring', stiffness: 320, damping: 24, mass: 0.7 }}
          >
            <svg
              className="disc-sub-svg"
              viewBox={`0 0 ${DISC_WINDOW_SIZE} ${DISC_WINDOW_SIZE}`}
              width={DISC_WINDOW_SIZE}
              height={DISC_WINDOW_SIZE}
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="disc-tone-sub" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={ROOT_TONE.light} />
                  <stop offset="100%" stopColor={ROOT_TONE.base} />
                </linearGradient>
              </defs>
              {subSlices.map((slice) => (
                <path
                  key={slice.target.key}
                  className={`disc-sub-slice${slice.index === subRing.hoverIndex ? ' is-hover' : ''}`}
                  d={slice.path}
                />
              ))}
            </svg>
            <div className="disc-sub-labels" aria-hidden="true">
              {subSlices.map((slice) => (
                <div
                  key={slice.target.key}
                  className={`disc-sub-label${slice.index === subRing.hoverIndex ? ' is-hover' : ''}`}
                  style={{ left: slice.label.x, top: slice.label.y }}
                >
                  <Folder size={12} strokeWidth={2.2} />
                  <span className="disc-sub-label-name">{slice.target.name}</span>
                </div>
              ))}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="disc-hub" aria-hidden="true">
        {processing ? (
          <>
            <LoaderCircle className="disc-spin" size={18} strokeWidth={2.4} />
            <div className="disc-hub-title">正在收藏…</div>
            {selectedName ? <div className="disc-hub-sub">{selectedName}</div> : null}
          </>
        ) : subHovered && subRing ? (
          <>
            <div className="disc-hub-kicker">松开放入</div>
            <div className="disc-hub-title disc-hub-target">{subHovered.name}</div>
            <div className="disc-hub-sub">在「{subRing.parentName}」中</div>
          </>
        ) : hovered ? (
          <>
            <div className="disc-hub-kicker">松开放入</div>
            <div className="disc-hub-title disc-hub-target">{hovered.name}</div>
            {expandedHovered ? <div className="disc-hub-sub">外圈可选子文件夹</div> : null}
          </>
        ) : error ? (
          <>
            <AlertTriangle className="disc-hub-warn" size={18} strokeWidth={2.2} />
            <div className="disc-hub-title">收藏库不可用</div>
            <div className="disc-hub-error">{error.replace(/^收藏库不可用：/, '')}</div>
          </>
        ) : (
          <>
            <MousePointer2 className="disc-hub-icon" size={16} strokeWidth={2.2} />
            <div className="disc-hub-title">快速收藏</div>
            <div className="disc-hub-sub">拖到目标文件夹</div>
          </>
        )}
      </div>

      {pageCount > 1 && !processing && !subRing ? (
        <div className="disc-pager" aria-hidden="true">
          <span className="disc-pager-count">
            {page + 1} / {pageCount}
          </span>
          <span className="disc-pager-sep">·</span>
          <span>滚轮或 Tab 翻页</span>
        </div>
      ) : null}
    </div>
  )
}
