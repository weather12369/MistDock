import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'
import {
  DISC_CENTER_X,
  DISC_CENTER_Y,
  DISC_EXPAND_DELAY_MS,
  DISC_POP_OUT,
  DiscSubRingTracker,
  buildDiscTargets,
  childrenOfFolder,
  getDiscPage,
  hitTestDisc,
  summarizeDropResult,
  summarizeSkipped,
  type DiscStatePayload,
  type DiscSubTrackerSnapshot,
  type DiscSummary,
  type DiscTarget,
  type Point
} from '@shared/disc'
import { collectDropEntries } from '@shared/drop'
import type { AddDroppedResult, LibraryFolder } from '@shared/library'
import { DiscRing, type DiscPhase, type DiscSubRingView } from './DiscRing'

const CENTER: Point = { x: DISC_CENTER_X, y: DISC_CENTER_Y }
const NO_SUB: DiscSubTrackerSnapshot = { expandedKey: null, subHover: -1 }

/** Result pill display time: success stays briefly, anything else gets a bit longer. */
const OK_RESULT_MS = 1300
const OTHER_RESULT_MS = 2200

const TONE_ICONS = {
  ok: CheckCircle2,
  info: Info,
  warn: AlertTriangle,
  error: XCircle
} as const

function payloadHasFiles(dt: DataTransfer | null): boolean {
  if (!dt) return false
  try {
    return Array.from(dt.types ?? []).includes('Files')
  } catch {
    return false
  }
}

/**
 * Quick-collect overlay renderer (docs/PHASE5.md). The window is never focused:
 * while Explorer runs the drag loop it receives DOM drag events, and Tab / the
 * wheel arrive as `onFlip` pushes from the main process's global input hook.
 *
 * Phases: idle → waiting (hit-only window at the cursor) → visible (ring) →
 * processing (drop accepted, importing) → result (summary pill) → waiting/idle.
 *
 * Hovering an expandable folder slice fans out its direct child folders as a
 * sub-ring outside the main ring (Filee's group ring, see DiscSubRingTracker):
 * resting DISC_EXPAND_DELAY_MS opens it, moving outward or straight into the
 * fan opens it at once, and dropping on a child slice files the items there.
 */
export function DiscApp(): JSX.Element {
  const [folders, setFolders] = useState<LibraryFolder[]>([])
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<DiscPhase>('idle')
  const [page, setPage] = useState(0)
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const [subState, setSubState] = useState<DiscSubTrackerSnapshot>(NO_SUB)
  const [summary, setSummary] = useState<DiscSummary | null>(null)

  const built = useMemo(() => buildDiscTargets(folders), [folders])
  const pageData = useMemo(() => getDiscPage(built, page), [built, page])
  const targets = pageData.targets

  // Direct child folders per folder id (only folders that actually have children get an entry).
  const childrenMap = useMemo(() => {
    const parents = new Set<string>()
    for (const folder of folders) {
      if (folder.parentId) parents.add(folder.parentId)
    }
    const map = new Map<string, DiscTarget[]>()
    for (const id of parents) map.set(id, childrenOfFolder(folders, id))
    return map
  }, [folders])
  const expandableKeys = useMemo(() => new Set(childrenMap.keys()), [childrenMap])

  // Mirrors for the long-lived DOM listeners and IPC callbacks.
  const phaseRef = useRef<DiscPhase>('idle')
  const errorRef = useRef<string | null>(null)
  const builtRef = useRef(built)
  const targetsRef = useRef(targets)
  const pageRef = useRef(pageData.page)
  const childrenMapRef = useRef(childrenMap)
  const hoverRef = useRef<string | null>(null)
  const pointerRef = useRef<Point | null>(null)
  /** Bumped whenever the main process resets the session; stale async work is dropped. */
  const sessionRef = useRef(0)
  const resultTimerRef = useRef<number | null>(null)
  /** Sub-ring state machine and the hover timer that opens a pending folder. */
  const trackerRef = useRef<DiscSubRingTracker | null>(null)
  if (trackerRef.current === null) trackerRef.current = new DiscSubRingTracker()
  const subRef = useRef<DiscSubTrackerSnapshot>(NO_SUB)
  const expandTimerRef = useRef<number | null>(null)
  const expandTimerKeyRef = useRef<string | null>(null)

  builtRef.current = built
  targetsRef.current = targets
  pageRef.current = pageData.page
  childrenMapRef.current = childrenMap
  errorRef.current = error

  const childrenOf = useCallback((index: number): readonly DiscTarget[] => {
    const target = targetsRef.current[index]
    return target?.folderId ? (childrenMapRef.current.get(target.folderId) ?? []) : []
  }, [])

  const applyPhase = useCallback((next: DiscPhase): void => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const applyHover = useCallback((key: string | null): void => {
    if (hoverRef.current === key) return
    hoverRef.current = key
    setHoverKey(key)
  }, [])

  const clearResultTimer = useCallback((): void => {
    if (resultTimerRef.current === null) return
    window.clearTimeout(resultTimerRef.current)
    resultTimerRef.current = null
  }, [])

  const clearExpandTimer = useCallback((): void => {
    if (expandTimerRef.current !== null) {
      window.clearTimeout(expandTimerRef.current)
      expandTimerRef.current = null
    }
    expandTimerKeyRef.current = null
  }, [])

  /** Publishes the tracker's sub-ring state only when it actually changed. */
  const publishSub = useCallback((): void => {
    const tracker = trackerRef.current
    if (!tracker) return
    const next = tracker.snapshot()
    const prev = subRef.current
    if (prev.expandedKey === next.expandedKey && prev.subHover === next.subHover) return
    subRef.current = next
    setSubState(next)
  }, [])

  /** Folds any open / pending sub-ring (page flip, pointer left, drop, gesture reset). */
  const resetSub = useCallback((): void => {
    clearExpandTimer()
    trackerRef.current?.reset()
    publishSub()
  }, [clearExpandTimer, publishSub])

  const scheduleExpand = useCallback(
    (key: string): void => {
      if (expandTimerRef.current !== null && expandTimerKeyRef.current === key) return
      clearExpandTimer()
      expandTimerKeyRef.current = key
      expandTimerRef.current = window.setTimeout(() => {
        expandTimerRef.current = null
        expandTimerKeyRef.current = null
        if (phaseRef.current !== 'visible') return
        const tracker = trackerRef.current
        if (!tracker || tracker.expandedKey !== null) return
        const opened = tracker.expandPending(targetsRef.current, childrenOf)
        if (opened) {
          const target = targetsRef.current.find((item) => item.key === tracker.expandedKey)
          window.mistdock?.disc.log('info', `disc sub-ring opened key=${target?.key ?? '-'} name=${target?.name ?? '-'} via=delay`)
        }
        publishSub()
      }, DISC_EXPAND_DELAY_MS)
    },
    [childrenOf, clearExpandTimer, publishSub]
  )

  /**
   * Feeds one pointer position into the sub-ring tracker and updates the
   * hovered main slice. Returns the surface hit so a drop can pick the same
   * target the highlight shows.
   */
  const trackPointer = useCallback(
    (x: number, y: number) => {
      const tracker = trackerRef.current
      const current = targetsRef.current
      const p: Point = { x, y }
      if (!tracker || errorRef.current) {
        resetSub()
        applyHover(null)
        return { hit: hitTestDisc(CENTER, p, current.length, null, DISC_POP_OUT), current }
      }
      const layout = tracker.layoutFor(current, childrenOf)
      const hit = hitTestDisc(CENTER, p, current.length, layout, DISC_POP_OUT)
      const before = tracker.snapshot()
      const action = tracker.pointer(hit, p, current, childrenOf)
      if (action.type === 'schedule') {
        scheduleExpand(action.key)
      } else if (action.type === 'clear' || action.type === 'open') {
        clearExpandTimer()
      }
      if (action.type === 'open') {
        const target = current.find((item) => item.key === action.key)
        window.mistdock?.disc.log('info', `disc sub-ring opened key=${action.key} name=${target?.name ?? '-'} via=flick`)
      }
      // Keep the parent slice active while a sub-ring is open (including on the gap and the sub slices).
      let mainKey: string | null = null
      if (hit.kind === 'segment' || hit.kind === 'sub') mainKey = current[hit.index]?.key ?? null
      applyHover(mainKey)
      const after = tracker.snapshot()
      if (before.expandedKey !== after.expandedKey) {
        if (after.expandedKey === null && action.type !== 'open') {
          const target = current.find((item) => item.key === before.expandedKey)
          window.mistdock?.disc.log('info', `disc sub-ring folded key=${before.expandedKey ?? '-'} name=${target?.name ?? '-'} hit=${hit.kind}`)
        }
      }
      publishSub()
      return { hit, current, layout }
    },
    [applyHover, childrenOf, clearExpandTimer, publishSub, resetSub, scheduleExpand]
  )

  const applyState = useCallback(
    (payload: DiscStatePayload): void => {
      sessionRef.current += 1
      clearResultTimer()
      resetSub()
      pointerRef.current = null
      errorRef.current = payload.error
      setFolders(payload.folders)
      setError(payload.error)
      setSummary(null)
      setSelectedKey(null)
      setSelectedName(null)
      pageRef.current = 0
      setPage(0)
      applyHover(null)
      applyPhase('waiting')
    },
    [applyHover, applyPhase, clearResultTimer, resetSub]
  )

  const showResult = useCallback(
    (value: DiscSummary, token: number): void => {
      if (token !== sessionRef.current) return
      clearResultTimer()
      resetSub()
      setSummary(value)
      setSelectedKey(null)
      setSelectedName(null)
      applyHover(null)
      applyPhase('result')
      const ms = value.tone === 'ok' ? OK_RESULT_MS : OTHER_RESULT_MS
      resultTimerRef.current = window.setTimeout(() => {
        resultTimerRef.current = null
        if (token !== sessionRef.current) return
        window.mistdock?.disc.done()
      }, ms)
    },
    [applyHover, applyPhase, clearResultTimer, resetSub]
  )

  // Main-process pushes: state resets (gesture start/end) and page flips.
  useEffect(() => {
    const api = window.mistdock?.disc
    if (!api) return
    const offReset = api.onReset(applyState)
    const offFlip = api.onFlip((payload) => {
      if (phaseRef.current !== 'visible') return
      const delta = Number(payload?.delta)
      if (!Number.isFinite(delta) || delta === 0) return
      const next = getDiscPage(builtRef.current, pageRef.current + delta)
      pageRef.current = next.page
      targetsRef.current = next.targets
      setPage(next.page)
      resetSub()
      const pointer = pointerRef.current
      let hoveredName = '-'
      if (pointer) {
        const { hit, current } = trackPointer(pointer.x, pointer.y)
        if (hit.kind === 'segment' || hit.kind === 'sub') hoveredName = current[hit.index]?.name ?? '-'
      } else {
        applyHover(null)
      }
      api.log(
        'info',
        `disc flip delta=${delta} page=${next.page + 1}/${next.pageCount} hover=${hoveredName}`
      )
    })
    let cancelled = false
    void api
      .getState()
      .then((state) => {
        if (cancelled || !state) return
        if (phaseRef.current === 'idle') applyState(state)
      })
      .catch((cause: unknown) => {
        api.log('warn', `disc getState failed: ${String(cause)}`)
      })
    return () => {
      cancelled = true
      offReset()
      offFlip()
    }
  }, [applyHover, applyState, resetSub, trackPointer])

  // Window-level drag-and-drop from Explorer / the desktop.
  useEffect(() => {
    const api = window.mistdock?.disc
    if (!api) return

    const onDragEnter = (event: DragEvent): void => {
      const current = phaseRef.current
      if (current === 'processing' || current === 'result') return
      event.preventDefault()
      if (current === 'visible') return
      const hasFiles = payloadHasFiles(event.dataTransfer)
      api.dragEntered(hasFiles)
      if (hasFiles) applyPhase('visible')
    }

    const onDragOver = (event: DragEvent): void => {
      const current = phaseRef.current
      if (current === 'processing' || current === 'result') return
      event.preventDefault()
      if (event.dataTransfer) {
        try {
          event.dataTransfer.dropEffect = 'copy'
        } catch {
          // Some drag sources reject dropEffect changes during dragover.
        }
      }
      pointerRef.current = { x: event.clientX, y: event.clientY }
      if (current === 'idle' || current === 'waiting') {
        // Some drag sources only report the 'Files' type from the second event on.
        if (!payloadHasFiles(event.dataTransfer)) return
        api.dragEntered(true)
        applyPhase('visible')
      }
      trackPointer(event.clientX, event.clientY)
    }

    const onDragLeave = (event: DragEvent): void => {
      // Child-to-child moves also emit dragleave on the window; only a null
      // relatedTarget means the cursor really left the overlay.
      if (event.relatedTarget) return
      pointerRef.current = null
      resetSub()
      if (phaseRef.current === 'visible') applyHover(null)
    }

    const onDrop = (event: DragEvent): void => {
      const current = phaseRef.current
      if (current !== 'visible') {
        if (current === 'waiting') api.done()
        return
      }
      event.preventDefault()
      const dt = event.dataTransfer
      pointerRef.current = { x: event.clientX, y: event.clientY }
      const tracker = trackerRef.current
      const pool = targetsRef.current
      const surface = errorRef.current
        ? null
        : hitTestDisc(CENTER, { x: event.clientX, y: event.clientY }, pool.length, tracker ? tracker.layoutFor(pool, childrenOf) : null, DISC_POP_OUT)
      let target: DiscTarget | null = null
      /** Main-ring slice to keep highlighted while the item is imported. */
      let parentKey: string | null = null
      let via: 'main' | 'sub' = 'main'
      if (surface && dt) {
        if (surface.kind === 'segment') {
          target = pool[surface.index] ?? null
          parentKey = target?.key ?? null
        } else if (surface.kind === 'sub') {
          target = childrenOf(surface.index)[surface.sub] ?? null
          parentKey = pool[surface.index]?.key ?? null
          via = 'sub'
        }
      }
      if (!target || !dt) {
        // Released in the hole, outside the ring, or while the library is
        // unavailable: cancel without collecting so the file stays where it was.
        pointerRef.current = null
        resetSub()
        applyHover(null)
        api.log('info', `disc drop cancelled (${!dt ? 'no data' : errorRef.current ? 'library unavailable' : 'no target'})`)
        api.done()
        return
      }
      const token = sessionRef.current
      clearExpandTimer()
      tracker?.reset()
      publishSub()
      setSelectedKey(parentKey)
      setSelectedName(target.name)
      applyHover(parentKey)
      applyPhase('processing')
      api.log(
        'info',
        `disc drop target=${via === 'sub' ? `sub:${target.key}` : target.kind === 'root' ? 'root' : target.key} name=${target.name} via=${via} at=${Math.round(event.clientX)},${Math.round(event.clientY)}`
      )
      void collectDropEntries(dt, (file) => api.getPathForFile(file as File))
        .then(async ({ entries, skipped }) => {
          if (token !== sessionRef.current) return
          if (entries.length === 0) {
            api.log('info', `disc drop skipped: ${JSON.stringify(skipped)}`)
            showResult(summarizeSkipped(skipped), token)
            return
          }
          let result: AddDroppedResult | null = null
          try {
            result = await api.addDropped(entries, target.folderId)
          } catch (cause: unknown) {
            api.log('error', `disc addDropped failed: ${String(cause)}`)
            showResult({ tone: 'error', title: '收藏失败', detail: '请稍后重试' }, token)
            return
          }
          if (token !== sessionRef.current) return
          if (result === null) {
            // The gesture was cancelled in the main process (Space released /
            // timed out) before the drop landed; the window is already hiding.
            pointerRef.current = null
            resetSub()
            applyHover(null)
            setSelectedKey(null)
            setSelectedName(null)
            applyPhase('waiting')
            return
          }
          showResult(summarizeDropResult(result, target.name), token)
        })
        .catch((cause: unknown) => {
          api.log('error', `disc drop handling failed: ${String(cause)}`)
          showResult({ tone: 'error', title: '收藏失败', detail: '拖入内容处理失败' }, token)
        })
    }

    const prevent = (event: Event): void => {
      event.preventDefault()
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('contextmenu', prevent)
    window.addEventListener('selectstart', prevent)
    window.addEventListener('dragstart', prevent)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('contextmenu', prevent)
      window.removeEventListener('selectstart', prevent)
      window.removeEventListener('dragstart', prevent)
    }
  }, [applyHover, applyPhase, applyState, childrenOf, clearExpandTimer, publishSub, resetSub, showResult, trackPointer])

  // Clear pending timers if the page ever goes away.
  useEffect(
    () => () => {
      clearResultTimer()
      clearExpandTimer()
    },
    [clearExpandTimer, clearResultTimer]
  )

  const subRing = useMemo<DiscSubRingView | null>(() => {
    if (phase !== 'visible' || subState.expandedKey === null) return null
    const parentIndex = targets.findIndex((target) => target.key === subState.expandedKey)
    if (parentIndex < 0) return null
    const parent = targets[parentIndex]
    const children = parent.folderId ? (childrenMap.get(parent.folderId) ?? []) : []
    if (children.length === 0) return null
    return {
      parentIndex,
      parentKey: parent.key,
      parentName: parent.name,
      children,
      hoverIndex: subState.subHover
    }
  }, [phase, subState, targets, childrenMap])

  const ringVisible = phase === 'visible' || phase === 'processing'
  const showPill = phase === 'result' && summary !== null
  const SummaryIcon = summary ? TONE_ICONS[summary.tone] : null

  return (
    <div className="disc-root" data-phase={phase}>
      <AnimatePresence>
        {ringVisible ? (
          <motion.div
            key="ring"
            className="disc-ring-layer"
            initial={{ opacity: 0, scale: 0.86 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.12, ease: 'easeOut' } }}
            transition={{ type: 'spring', stiffness: 460, damping: 32, mass: 0.7 }}
          >
            <DiscRing
              phase={phase}
              targets={targets}
              page={pageData.page}
              pageCount={pageData.pageCount}
              hoverKey={hoverKey}
              selectedKey={selectedKey}
              selectedName={selectedName}
              error={error}
              expandableKeys={expandableKeys}
              subRing={subRing}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
      <div className="disc-result-layer">
        <AnimatePresence>
          {showPill && summary && SummaryIcon ? (
            <motion.div
              key="pill"
              className={`disc-pill is-${summary.tone}`}
              initial={{ opacity: 0, scale: 0.88, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.1, ease: 'easeOut' } }}
              transition={{ type: 'spring', stiffness: 480, damping: 34, mass: 0.7 }}
            >
              <span className="disc-pill-icon">
                <SummaryIcon size={20} strokeWidth={2.3} />
              </span>
              <div className="disc-pill-text">
                <div className="disc-pill-title">{summary.title}</div>
                {summary.detail ? <div className="disc-pill-detail">{summary.detail}</div> : null}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  )
}
