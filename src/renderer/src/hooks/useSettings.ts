import { useCallback, useEffect, useRef, useState } from 'react'
import type { SettingsPatch, SettingsSnapshot, SettingsUpdateResult } from '@shared/types'

export interface SettingsController {
  snapshot: SettingsSnapshot | null
  update: (patch: SettingsPatch) => Promise<SettingsUpdateResult>
}

/** Live settings snapshot pushed by the main process. */
export function useSettings(): SettingsController {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null)
  const snapshotRef = useRef<SettingsSnapshot | null>(null)
  snapshotRef.current = snapshot

  useEffect(() => {
    const api = window.mistdock?.settings
    if (!api) return
    let alive = true
    const off = api.onChanged((next) => {
      if (alive) setSnapshot(next)
    })
    api
      .get()
      .then((result) => {
        if (alive && result) setSnapshot(result)
      })
      .catch((error: unknown) => {
        window.mistdock?.app.log('error', `settings.get failed: ${String(error)}`)
      })
    return () => {
      alive = false
      off()
    }
  }, [])

  const update = useCallback(async (patch: SettingsPatch): Promise<SettingsUpdateResult> => {
    const api = window.mistdock?.settings
    if (!api) {
      return {
        ok: false,
        error: '窗口尚未就绪',
        snapshot: snapshotRef.current as SettingsSnapshot
      }
    }
    try {
      const result = await api.update(patch)
      setSnapshot(result.snapshot)
      return result
    } catch (error) {
      window.mistdock?.app.log('error', `settings.update failed: ${String(error)}`)
      return {
        ok: false,
        error: '保存设置失败',
        snapshot: snapshotRef.current as SettingsSnapshot
      }
    }
  }, [])

  return { snapshot, update }
}
