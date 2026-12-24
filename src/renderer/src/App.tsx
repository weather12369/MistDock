import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react'
import { AnimatePresence, useReducedMotion } from 'framer-motion'
import { DEFAULT_BLUR_STRENGTH, DEFAULT_GLASS_OPACITY, PANEL_RADIUS } from '@shared/constants'
import { GlassPanel } from './components/GlassPanel'
import type { LibraryViewMode } from './components/ItemCard'
import { LibraryView } from './components/LibraryView'
import { useLibrary } from './hooks/useLibrary'
import { useSettings } from './hooks/useSettings'
import { useWindowLifecycle } from './hooks/useWindowLifecycle'
import { parseSortMode, type LibrarySortMode } from './lib/libraryView'
import { scrollWithHotkeyWheel } from './lib/hotkeyWheel'

const VIEW_MODE_KEY = 'mistdock.library.view'
const SORT_MODE_KEY = 'mistdock.library.sort'

function readStoredViewMode(): LibraryViewMode {
  try {
    return window.localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

function readStoredSortMode(): LibrarySortMode {
  try {
    return parseSortMode(window.localStorage.getItem(SORT_MODE_KEY))
  } catch {
    return 'newest'
  }
}

export default function App(): JSX.Element {
  const lifecycle = useWindowLifecycle()
  const settings = useSettings()
  const reducedMotion = useReducedMotion() ?? false
  const { open, info } = lifecycle
  const library = useLibrary(open)
  const [viewMode, setViewMode] = useState<LibraryViewMode>(readStoredViewMode)
  const [sortMode, setSortMode] = useState<LibrarySortMode>(readStoredSortMode)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [externalDragActive, setExternalDragActive] = useState(false)
  const escRef = useRef<(() => boolean) | null>(null)

  const changeViewMode = useCallback((mode: LibraryViewMode): void => {
    setViewMode(mode)
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, mode)
    } catch {
      // Persisting the view preference is best-effort only.
    }
  }, [])

  const changeSortMode = useCallback((mode: LibrarySortMode): void => {
    setSortMode(mode)
    try {
      window.localStorage.setItem(SORT_MODE_KEY, mode)
    } catch {
      // Persisting the sort preference is best-effort only.
    }
  }, [])

  const setEscInterceptor = useCallback((handler: (() => boolean) | null): void => {
    escRef.current = handler
  }, [])

  useEffect(() => {
    if (!open) {
      setExternalDragActive(false)
      setSettingsOpen(false)
    }
  }, [open])

  const appearance = settings.snapshot?.config.appearance ?? info?.appearance

  const variables = useMemo(
    () =>
      ({
        '--panel-radius': `${appearance?.radius ?? PANEL_RADIUS}px`,
        '--shadow-padding': `${info?.padding ?? 0}px`,
        '--glass-opacity': String(appearance?.opacity ?? DEFAULT_GLASS_OPACITY),
        '--glass-blur': `${appearance?.blurStrength ?? DEFAULT_BLUR_STRENGTH}px`
      }) as CSSProperties,
    [appearance, info?.padding]
  )

  // Surface renderer failures in the main-process log file.
  useEffect(() => {
    const onError = (event: ErrorEvent): void => {
      window.mistdock?.app.log(
        'error',
        `window error: ${event.message} (${event.filename}:${event.lineno})`
      )
    }
    const onRejection = (event: PromiseRejectionEvent): void => {
      window.mistdock?.app.log('error', `unhandled rejection: ${String(event.reason)}`)
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  // Esc: first gives in-panel layers (settings, preview, dialogs, rename,
  // search…) a chance to handle it; otherwise hides the panel (the main
  // process owns the hideOnEscape setting). Elements marked data-esc-own
  // (e.g. the hotkey recorder) handle Esc themselves.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const target = event.target as HTMLElement | null
      if (target?.closest?.('[data-esc-own]')) return
      event.preventDefault()
      if (escRef.current?.()) {
        event.stopPropagation()
        return
      }
      window.mistdock.window.requestHide('esc')
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  // While the hold shortcut is physically down its modifiers would turn the
  // wheel into horizontal scroll (Shift) or zoom (Ctrl). Scroll the nearest
  // vertical list ourselves instead; after release native scrolling returns.
  useEffect(() => {
    if (!open || !lifecycle.hotkeyHeld) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      scrollWithHotkeyWheel(event)
    }
    window.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => window.removeEventListener('wheel', onWheel, { capture: true })
  }, [open, lifecycle.hotkeyHeld])

  // A transparent margin around the glass panel carries its CSS outer shadow
  // (the default backdrop-glass mode uses it) and the outer shadow alone must
  // let clicks fall through. Clicks on the panel itself are handled normally.
  // Hit-testing uses the panel's resting rectangle rather than
  // elementFromPoint: during the enter/exit scale animation the panel is
  // smaller than its final box, and a cursor resting near the rim would
  // otherwise be classified as "outside" and left click-through once the
  // panel finishes expanding underneath it.
  const padding = info?.padding ?? 0
  useEffect(() => {
    if (!open || padding <= 0) return
    let lastIgnore: boolean | null = null
    let raf = 0
    let lastMove: MouseEvent | null = null

    const apply = (): void => {
      raf = 0
      if (!lastMove) return
      const { clientX: x, clientY: y } = lastMove
      const inside =
        x >= padding &&
        x <= window.innerWidth - padding &&
        y >= padding &&
        y <= window.innerHeight - padding
      const ignore = !inside
      if (ignore === lastIgnore) return
      lastIgnore = ignore
      window.mistdock.window.setIgnoreMouse(ignore)
    }

    const onMove = (event: MouseEvent): void => {
      lastMove = event
      if (!raf) raf = requestAnimationFrame(apply)
    }

    window.addEventListener('mousemove', onMove, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onMove)
      if (raf) cancelAnimationFrame(raf)
      window.mistdock.window.setIgnoreMouse(false)
    }
  }, [open, padding])

  const effectiveHotkey = settings.snapshot?.hotkey
  const hotkeyLabel = effectiveHotkey?.label ?? (lifecycle.hotkeyLabel || info?.hotkeyLabel || '')
  const hotkeyRegistered = effectiveHotkey ? effectiveHotkey.registered : info?.hotkeyRegistered ?? true
  const hotkeyError = effectiveHotkey ? effectiveHotkey.error : info?.hotkeyError ?? null
  const thresholdMs = settings.snapshot?.config.holdThresholdMs ?? info?.holdThresholdMs ?? 180

  return (
    <div className="app-root" style={variables}>
      <AnimatePresence
        onExitComplete={() => {
          window.mistdock.window.closeComplete()
        }}
      >
        {open ? (
          <GlassPanel
            key="mistdock-panel"
            info={info}
            pinned={lifecycle.pinned}
            hotkeyLabel={hotkeyLabel}
            hotkeyRegistered={hotkeyRegistered}
            hotkeyError={hotkeyError}
            holdMode={lifecycle.holdMode}
            thresholdMs={thresholdMs}
            blurStrength={appearance?.blurStrength ?? DEFAULT_BLUR_STRENGTH}
            reducedMotion={reducedMotion}
            itemCount={library.items.length}
            viewMode={viewMode}
            settingsOpen={settingsOpen}
            externalDragActive={externalDragActive}
            onViewModeChange={changeViewMode}
            onToggleSettings={() => setSettingsOpen((value) => !value)}
            onTogglePin={() => {
              void lifecycle.togglePin()
            }}
            onClose={lifecycle.requestClose}
          >
            <LibraryView
              library={library}
              viewMode={viewMode}
              hotkeyLabel={hotkeyLabel}
              holdMode={lifecycle.holdMode}
              hotkeyHeld={lifecycle.hotkeyHeld}
              shadowPadding={padding}
              thresholdMs={thresholdMs}
              sortMode={sortMode}
              onSortModeChange={changeSortMode}
              settingsOpen={settingsOpen}
              onCloseSettings={() => setSettingsOpen(false)}
              settings={settings}
              setEscInterceptor={setEscInterceptor}
              onExternalDragChange={setExternalDragActive}
            />
          </GlassPanel>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
