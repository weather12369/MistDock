import { useEffect, useRef, useState } from 'react'
import { DRAG_IN_FAILSAFE_MS, type DropEntry } from '@shared/library'
import { collectDropEntries } from '@shared/drop'

export type DropPhase = 'idle' | 'hover' | 'processing'

export interface ExternalDropOptions {
  /**
   * Called on drop with harvested entries. `dropTargetKey` is the folder card
   * or breadcrumb under the cursor: null = none, '' = library root, otherwise
   * a folder id. The drag blocker stays active until the promise settles.
   */
  onDrop: (entries: DropEntry[], skipped: string[], dropTargetKey: string | null) => Promise<void> | void
  /** Called when the drop contained nothing collectable. */
  onSkipped: (skipped: string[]) => void
  /** True while one of our own cards is being dragged out (ignore those drag events). */
  isIgnored?: () => boolean
  /**
   * Transparent shadow margin around the glass panel (`--shadow-padding`).
   * Drops released in that ring are ignored so only the visible panel accepts
   * files.
   */
  shadowPadding?: number
}

function payloadTypes(dt: DataTransfer | null): string[] {
  if (!dt) return []
  try {
    return Array.from(dt.types ?? [])
  } catch {
    return []
  }
}

/**
 * Drop target key of the element under the cursor: '' = root breadcrumb,
 * folder id = folder card or breadcrumb, null = none. Mirrors dropKeyAt() in
 * LibraryView so internal drags and external drops accept the same targets.
 */
function dropTargetKeyOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  const folderEl = target.closest('[data-folder-id]') as HTMLElement | null
  if (folderEl?.dataset.folderId) return folderEl.dataset.folderId
  const crumbEl = target.closest('[data-drop-folder-id]') as HTMLElement | null
  if (!crumbEl) return null
  return crumbEl.dataset.dropFolderId ?? null
}

/**
 * Window-level drag-and-drop for external content. Keeps the main-process
 * `dragIn` blocker in sync so the panel never hides mid-drag, with a failsafe
 * in case the drag leaves without a final dragleave. Also tracks which folder
 * card / breadcrumb is hovered so drops can be filed straight into a folder.
 */
export function useExternalDrop(options: ExternalDropOptions): {
  phase: DropPhase
  hoverTargetKey: string | null
} {
  const [phase, setPhase] = useState<DropPhase>('idle')
  const [hoverTargetKey, setHoverTargetKey] = useState<string | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    const api = window.mistdock?.library
    if (!api) return

    let hovering = false
    let processing = false
    let failsafe: number | null = null
    let lastHoverKey: string | null = null
    let pendingKey: string | null = null

    const inShadowRing = (x: number, y: number): boolean => {
      const pad = optionsRef.current.shadowPadding ?? 0
      if (pad <= 0) return false
      return x < pad || y < pad || x > window.innerWidth - pad || y > window.innerHeight - pad
    }

    const setHoverKey = (key: string | null): void => {
      if (lastHoverKey === key) return
      lastHoverKey = key
      setHoverTargetKey(key)
    }

    const clearFailsafe = (): void => {
      if (failsafe !== null) {
        window.clearTimeout(failsafe)
        failsafe = null
      }
    }
    const armFailsafe = (): void => {
      clearFailsafe()
      failsafe = window.setTimeout(() => {
        failsafe = null
        if (hovering && !processing) endHover()
      }, DRAG_IN_FAILSAFE_MS)
    }
    const beginHover = (): void => {
      if (hovering || processing) return
      hovering = true
      setPhase('hover')
      api.setDragIn(true)
    }
    const endHover = (): void => {
      if (!hovering) return
      hovering = false
      clearFailsafe()
      setHoverKey(null)
      setPhase('idle')
      api.setDragIn(false)
    }

    // Any drag that is not one of our own cards is treated as external. The
    // payload types are not reliable during dragover: a DOM element dragged
    // out of Chrome reports `types=[]` until the drop, so inspecting types
    // here would silently reject it. Whether the drop contains anything
    // collectable is decided on drop by `collectDropEntries`.
    const onDragEnter = (event: DragEvent): void => {
      if (processing || optionsRef.current.isIgnored?.()) return
      const types = payloadTypes(event.dataTransfer)
      if (!hovering) {
        window.mistdock?.app.log('info', `dragenter types=${JSON.stringify(types)}`)
        event.preventDefault()
        beginHover()
      }
      setHoverKey(dropTargetKeyOf(event.target))
      armFailsafe()
    }

    const onDragOver = (event: DragEvent): void => {
      if (processing || optionsRef.current.isIgnored?.()) return
      event.preventDefault()
      if (event.dataTransfer) {
        try {
          event.dataTransfer.dropEffect = 'copy'
        } catch {
          // Some drag sources reject dropEffect changes during dragover.
        }
      }
      if (!hovering) beginHover()
      setHoverKey(dropTargetKeyOf(event.target))
      armFailsafe()
    }

    const onDragLeave = (event: DragEvent): void => {
      // Child-to-child moves also emit dragleave on the window; only a null
      // relatedTarget (or coordinates reset to 0,0) means the cursor really left.
      if (event.relatedTarget) return
      if (hovering && !processing) endHover()
    }

    const onDrop = (event: DragEvent): void => {
      if (processing || optionsRef.current.isIgnored?.()) return
      if (inShadowRing(event.clientX, event.clientY)) {
        // Released on the transparent shadow margin: not a drop on the panel.
        if (hovering) endHover()
        return
      }
      const dt = event.dataTransfer
      if (!dt) return
      event.preventDefault()
      pendingKey = dropTargetKeyOf(event.target)
      hovering = false
      clearFailsafe()
      processing = true
      setHoverKey(null)
      setPhase('processing')
      window.mistdock?.app.log(
        'info',
        `drop received types=${JSON.stringify(payloadTypes(dt))} files=${dt.files?.length ?? 0} target=${pendingKey === null ? '-' : pendingKey === '' ? 'root' : pendingKey}`
      )
      const targetKey = pendingKey
      // Keep the blocker active while entries are imported / downloaded.
      void collectDropEntries(dt, (file) => api.getPathForFile(file as File))
        .then(async ({ entries, skipped }) => {
          if (entries.length === 0) {
            window.mistdock?.app.log('info', `drop skipped: ${JSON.stringify(skipped)}`)
            optionsRef.current.onSkipped(skipped)
            return
          }
          await optionsRef.current.onDrop(entries, skipped, targetKey)
        })
        .catch((error: unknown) => {
          window.mistdock?.app.log('error', `drop handling failed: ${String(error)}`)
          optionsRef.current.onSkipped(['拖入内容处理失败'])
        })
        .finally(() => {
          processing = false
          pendingKey = null
          setPhase('idle')
          api.setDragIn(false)
        })
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      clearFailsafe()
      if (hovering || processing) {
        hovering = false
        processing = false
        api.setDragIn(false)
      }
    }
  }, [])

  return { phase, hoverTargetKey }
}
