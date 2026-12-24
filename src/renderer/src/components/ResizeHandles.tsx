import { useEffect, useRef, type JSX, type PointerEvent as ReactPointerEvent } from 'react'
import type { ResizeDirection } from '@shared/types'

const HANDLES: ResizeDirection[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

interface ActiveGesture {
  pointerId: number
  finish: () => void
}

export function ResizeHandles(): JSX.Element {
  const active = useRef<ActiveGesture | null>(null)

  // If the panel unmounts mid-drag (Esc / blur while holding a handle), end
  // the gesture so its timer and listeners cannot leak into the next show.
  useEffect(
    () => () => {
      active.current?.finish()
    },
    []
  )

  const startResize = (direction: ResizeDirection) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    // One resize gesture at a time; ignore a second pointer (e.g. a second touch).
    if (active.current) return
    event.preventDefault()
    event.stopPropagation()
    const pointerId = event.pointerId

    // Keep receiving pointerup even when the cursor leaves the window while
    // dragging past its edge.
    try {
      event.currentTarget.setPointerCapture(pointerId)
    } catch {
      // Pointer capture is best-effort; native polling still ends the gesture.
    }

    window.mistdock.window.resizeStart(direction)
    document.body.classList.add('is-resizing')

    let finished = false
    const finish = (): void => {
      if (finished) return
      finished = true
      if (active.current?.pointerId === pointerId) active.current = null
      document.body.classList.remove('is-resizing')
      window.mistdock.window.resizeEnd()
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('blur', onWindowBlur)
      window.clearTimeout(timeout)
    }
    const onPointerUp = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId === pointerId) finish()
    }
    const onWindowBlur = (): void => finish()
    const timeout = window.setTimeout(finish, 60_000)
    active.current = { pointerId, finish }

    // The main process ends the gesture when the mouse button is released;
    // these listeners are a fallback in case native mouse polling misses the
    // button release.
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('blur', onWindowBlur)
  }

  return (
    <div className="resize-layer" aria-hidden="true">
      {HANDLES.map((direction) => (
        <div
          key={direction}
          className={`resize-handle resize-handle--${direction}`}
          onPointerDown={startResize(direction)}
        />
      ))}
    </div>
  )
}
