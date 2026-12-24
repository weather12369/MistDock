import { useCallback, useEffect, useState } from 'react'
import type { AppInfo, HoldMode } from '@shared/types'

export interface WindowLifecycle {
  open: boolean
  pinned: boolean
  hotkeyLabel: string
  holdMode: HoldMode
  /** True while the hold shortcut's keys are physically down. */
  hotkeyHeld: boolean
  info: AppInfo | null
  togglePin: () => Promise<void>
  requestClose: () => void
}

export function useWindowLifecycle(): WindowLifecycle {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [hotkeyLabel, setHotkeyLabel] = useState('')
  const [holdMode, setHoldMode] = useState<HoldMode>('hold')
  const [hotkeyHeld, setHotkeyHeld] = useState(false)
  const [info, setInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    const api = window.mistdock
    if (!api) {
      console.error('[MistDock] preload API is missing')
      return
    }

    let alive = true
    const offShow = api.window.onShow((payload) => {
      setOpen(true)
      setPinned(payload.pinned)
      setHotkeyLabel(payload.hotkeyLabel)
      setHoldMode(payload.holdMode)
      setHotkeyHeld(payload.hotkeyHeld)
    })
    const offHide = api.window.onHide(() => {
      setOpen(false)
      setHotkeyHeld(false)
    })
    const offCancelHide = api.window.onCancelHide(() => setOpen(true))
    const offState = api.window.onState((state) => {
      setPinned(state.pinned)
      setHotkeyLabel(state.hotkeyLabel)
      setHoldMode(state.holdMode)
      setHotkeyHeld(state.hotkeyHeld)
    })

    api.app
      .getInfo()
      .then((result) => {
        if (!alive || !result) return
        setInfo(result)
        setHotkeyLabel(result.hotkeyLabel)
        setHoldMode(result.holdMode)
      })
      .catch((error: unknown) => {
        api.app.log('error', `getInfo failed: ${String(error)}`)
      })

    api.window.ready()

    return () => {
      alive = false
      offShow()
      offHide()
      offCancelHide()
      offState()
    }
  }, [])

  const togglePin = useCallback(async () => {
    try {
      const next = await window.mistdock.window.togglePin()
      setPinned(next)
    } catch (error) {
      window.mistdock.app.log('error', `togglePin failed: ${String(error)}`)
    }
  }, [])

  const requestClose = useCallback(() => {
    window.mistdock.window.requestHide('close')
  }, [])

  return { open, pinned, hotkeyLabel, holdMode, hotkeyHeld, info, togglePin, requestClose }
}
