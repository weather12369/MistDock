import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { BackdropInfo, CursorPosition } from '@shared/types'
import { computeBackdropVideoLayout, computeCursorPadOrigin } from '../lib/backdrop'

/**
 * Capture profiles. With any meaningful blur the frames are soft anyway, so a
 * 720p-class, 15 fps stream is visually identical to a native-resolution,
 * 30 fps one while costing about a third of the CPU (measured: ~35% → ~11% of
 * one core while the panel is visible). "No blur" asks for a sharp backdrop
 * and switches back to a higher-resolution stream so the desktop behind the
 * glass stays crisp.
 */
const SHARP_BLUR_THRESHOLD_PX = 6
const BLURRED_CAPTURE_MAX_HEIGHT = 720
const BLURRED_CAPTURE_FRAME_RATE = 15
const SHARP_CAPTURE_FRAME_RATE = 24
/** Diameter (CSS px) of the blurred lens that masks the captured cursor. */
const CURSOR_PAD_SIZE = 120

interface PadGeometry {
  /** Panel top-left in screen DIP. */
  originX: number
  originY: number
  width: number
  height: number
}

export interface BackdropCapture {
  videoRef: RefObject<HTMLVideoElement | null>
  /** Blurred lens element placed under the real cursor to mask the captured one. */
  padRef: RefObject<HTMLDivElement | null>
  /** Absolute placement of the captured display frame inside the glass panel. */
  videoStyle: CSSProperties | undefined
  /** True once captured frames are actually on screen. */
  live: boolean
  /** True when capture is unavailable or failed; the panel falls back to CSS tint. */
  failed: boolean
}

interface UseBackdropCaptureOptions {
  enabled: boolean
  /** Transparent shadow margin (`--shadow-padding`) in CSS px. */
  padding: number
  /** Current blur-strength setting (px); picks the capture profile. */
  blurStrength: number
}

/**
 * Liquid-glass backdrop: captures the display behind the (capture-excluded)
 * panel window and feeds it to the `<video class="glass-backdrop">` element,
 * which the stylesheet blurs and clips to the panel's rounded corners.
 *
 * The stream only runs while the panel is mounted (visible) and is re-acquired
 * when the window moves to another display.
 */
export function useBackdropCapture({
  enabled,
  padding,
  blurStrength
}: UseBackdropCaptureOptions): BackdropCapture {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const padRef = useRef<HTMLDivElement | null>(null)
  const [info, setInfo] = useState<BackdropInfo | null>(null)
  const [live, setLive] = useState(false)
  const [failed, setFailed] = useState(false)

  // Placement updates (move / resize / DPI / display changes).
  useEffect(() => {
    if (!enabled) {
      setInfo(null)
      return
    }
    const api = window.mistdock?.window
    if (!api) return
    let alive = true
    const off = api.onBackdropChanged((next) => {
      if (alive) setInfo(next)
    })
    api
      .getBackdropInfo()
      .then((next) => {
        if (alive && next) setInfo(next)
      })
      .catch((error: unknown) => {
        window.mistdock?.app.log('warn', `backdrop info failed: ${String(error)}`)
      })
    return () => {
      alive = false
      off()
    }
  }, [enabled])

  useEffect(() => {
    if (enabled && info && !info.available) setFailed(true)
  }, [enabled, info])

  const available = enabled && !!info && info.available
  const displayId = info?.displayId ?? null
  const sharp = blurStrength < SHARP_BLUR_THRESHOLD_PX

  // Cursor pad: the desktop capture stream always contains the OS cursor.
  // While the real cursor is over the panel its captured copy sits directly
  // under it; a small masked backdrop-blur lens hides the copy (most visible
  // at low blur settings). Updated imperatively so 30 Hz cursor pushes never
  // re-render the React tree.
  // Positioned even before the first video frame arrives: the lens has no
  // fill of its own, so it stays invisible until the video fades in.
  const padGeometry: PadGeometry | null =
    enabled && info && info.available
      ? {
          originX: info.windowBounds.x + padding,
          originY: info.windowBounds.y + padding,
          width: Math.max(0, info.windowBounds.width - padding * 2),
          height: Math.max(0, info.windowBounds.height - padding * 2)
        }
      : null
  const padGeometryRef = useRef<PadGeometry | null>(padGeometry)
  padGeometryRef.current = padGeometry

  useEffect(() => {
    if (!enabled) return
    const api = window.mistdock?.window
    if (!api) return
    let raf = 0
    let latest: CursorPosition | null = null
    const apply = (): void => {
      raf = 0
      const el = padRef.current
      if (!el) return
      const geometry = padGeometryRef.current
      const point = latest
      if (!geometry || !point) {
        if (el.style.opacity !== '0') el.style.opacity = '0'
        return
      }
      const origin = computeCursorPadOrigin(point, geometry, CURSOR_PAD_SIZE)
      if (!origin) {
        if (el.style.opacity !== '0') el.style.opacity = '0'
        return
      }
      el.style.transform = `translate3d(${origin.left.toFixed(1)}px, ${origin.top.toFixed(1)}px, 0)`
      if (el.style.opacity !== '1') el.style.opacity = '1'
    }
    const off = api.onCursor((point) => {
      latest = point
      if (!raf) raf = requestAnimationFrame(apply)
    })
    return () => {
      off()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [enabled])

  // One screen-capture stream per display and capture profile. Stopped as soon
  // as the panel unmounts (hidden) or the window is captured from another
  // display.
  useEffect(() => {
    if (!available || displayId === null) return
    let cancelled = false
    let stream: MediaStream | null = null
    setLive(false)
    setFailed(false)

    const onFirstFrame = (): void => {
      if (!cancelled) setLive(true)
    }

    const attach = async (): Promise<void> => {
      try {
        const frameRate = sharp ? SHARP_CAPTURE_FRAME_RATE : BLURRED_CAPTURE_FRAME_RATE
        const video: MediaTrackConstraints = { frameRate: { ideal: frameRate, max: frameRate } }
        if (!sharp) video.height = { max: BLURRED_CAPTURE_MAX_HEIGHT }
        const captured = await navigator.mediaDevices.getDisplayMedia({ video, audio: false })
        if (cancelled) {
          for (const track of captured.getTracks()) track.stop()
          return
        }
        stream = captured
        const track = captured.getVideoTracks()[0]
        if (!track) throw new Error('screen capture returned no video track')
        track.addEventListener('ended', () => {
          if (cancelled) return
          setLive(false)
          setFailed(true)
          window.mistdock?.app.log('warn', 'backdrop capture stream ended unexpectedly')
        })
        const el = videoRef.current
        if (!el) {
          for (const item of captured.getTracks()) item.stop()
          return
        }
        el.addEventListener('loadeddata', onFirstFrame, { once: true })
        el.srcObject = captured
        await el.play().catch((error: unknown) => {
          if (!cancelled) {
            window.mistdock?.app.log('warn', `backdrop video play failed: ${String(error)}`)
          }
        })
      } catch (error) {
        if (cancelled) return
        setLive(false)
        setFailed(true)
        window.mistdock?.app.log('warn', `backdrop capture failed: ${String(error)}`)
      }
    }

    void attach()
    return () => {
      cancelled = true
      const el = videoRef.current
      if (el) {
        el.removeEventListener('loadeddata', onFirstFrame)
        if (el.srcObject === stream) el.srcObject = null
      }
      if (stream) {
        for (const track of stream.getTracks()) track.stop()
      }
      stream = null
    }
  }, [available, displayId, sharp])

  const videoStyle = useMemo<CSSProperties | undefined>(() => {
    if (!enabled || !info || !info.available) return undefined
    const layout = computeBackdropVideoLayout(info, padding)
    return {
      left: `${layout.left}px`,
      top: `${layout.top}px`,
      width: `${layout.width}px`,
      height: `${layout.height}px`
    }
  }, [enabled, info, padding])

  return { videoRef, padRef, videoStyle, live, failed }
}
