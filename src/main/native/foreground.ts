import { createRequire } from 'node:module'
import { log } from '../logger'

/**
 * Window class of the foreground window, via user32 (koffi). The quick-collect
 * disc only arms while Explorer or the desktop is in front, so panning a
 * canvas with Space + drag in Figma / Photoshop never pops the disc.
 */

interface KoffiFunction {
  (...args: unknown[]): unknown
}

interface KoffiLibrary {
  func(signature: string): KoffiFunction
}

interface KoffiModule {
  load(path: string): KoffiLibrary
}

/** Explorer file windows and the desktop shell (Progman on Win10, WorkerW on Win11). */
const SHELL_WINDOW_CLASSES: ReadonlySet<string> = new Set([
  'CabinetWClass',
  'ExploreWClass',
  'Progman',
  'WorkerW'
])

export interface ForegroundProbe {
  available: boolean
  error: string | null
  /** Class name of the foreground window ('' when unavailable). */
  foregroundClass(): string
  isShellForeground(): boolean
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createForegroundProbe(): ForegroundProbe {
  let getForegroundWindow: KoffiFunction | null = null
  let getClassNameW: KoffiFunction | null = null
  let error: string | null = null
  try {
    const nodeRequire = createRequire(__filename)
    const koffi = nodeRequire('koffi') as KoffiModule
    const user32 = koffi.load('user32.dll')
    getForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()')
    getClassNameW = user32.func('int __stdcall GetClassNameW(void* hWnd, uint16_t* buffer, int nMaxCount)')
  } catch (probeError) {
    error = errorMessage(probeError)
    log.warn('foreground', 'foreground window probe unavailable', probeError)
  }

  const foregroundClass = (): string => {
    if (!getForegroundWindow || !getClassNameW) return ''
    try {
      const hwnd = getForegroundWindow()
      if (!hwnd) return ''
      const buffer = new Uint16Array(256)
      const length = Number(getClassNameW(hwnd, buffer, buffer.length))
      if (!Number.isFinite(length) || length <= 0) return ''
      const count = Math.min(length, buffer.length)
      return Buffer.from(buffer.buffer, 0, count * 2).toString('utf16le')
    } catch {
      return ''
    }
  }

  return {
    available: error === null,
    error,
    foregroundClass,
    isShellForeground(): boolean {
      return SHELL_WINDOW_CLASSES.has(foregroundClass())
    }
  }
}
