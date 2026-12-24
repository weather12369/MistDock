import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

/**
 * Win32 helpers for the panel's z-order.
 *
 * Electron's `setAlwaysOnTop(true)` does not stick for a window that is shown
 * inactively (`showInactive()`) while a fullscreen window keeps the foreground:
 * the panel ends up underneath the fullscreen browser. The native window also
 * gets demoted while `webContents.startDrag()` is running its modal OLE loop
 * over a fullscreen drop target, and the main thread is blocked for the whole
 * drag, so nothing on the JS main thread can counter it.
 *
 * `raise()` calls `SetWindowPos(HWND_TOPMOST)` directly, and `startGuard()`
 * runs a tiny worker thread that keeps the window in the topmost band until
 * the drag finishes (worker threads keep running while the main thread is
 * blocked).
 */

export interface NativeZOrder {
  available: boolean
  error: string | null
  /** True when the window currently has WS_EX_TOPMOST. */
  isTopmost(hwnd: bigint): boolean
  /** Puts the window in the topmost band without activating it. */
  raise(hwnd: bigint): boolean
  /** Keeps the window topmost from a background thread until `stopGuard()`. */
  startGuard(hwnd: bigint, options?: { intervalMs?: number; maxMs?: number }): boolean
  stopGuard(): void
}

const GWL_EXSTYLE = -20
const WS_EX_TOPMOST = 0x8
const HWND_TOPMOST = -1
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOACTIVATE = 0x0004
const SWP_FLAGS = SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
const DEFAULT_GUARD_INTERVAL_MS = 80
const DEFAULT_GUARD_MAX_MS = 120_000

interface KoffiFunction {
  (...args: Array<number | bigint | null>): number | boolean | bigint
}

interface KoffiLibrary {
  func(signature: string): KoffiFunction
}

interface KoffiModule {
  load(path: string): KoffiLibrary
}

const unavailable = (error: string): NativeZOrder => ({
  available: false,
  error,
  isTopmost: () => false,
  raise: () => false,
  startGuard: () => false,
  stopGuard: () => {}
})

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Worker source: plain CommonJS so it can run with `eval: true`. */
const GUARD_WORKER_SOURCE = `
'use strict'
const { workerData } = require('node:worker_threads')
const koffi = require(workerData.koffiPath)
const user32 = koffi.load('user32.dll')
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags)')
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(void* hWnd, int nIndex)')
const hwnd = workerData.hwnd
const control = new Int32Array(workerData.control) // [0] = stop flag, [1] = raises, [2] = errors
const sleeper = new Int32Array(new SharedArrayBuffer(4))
const flags = workerData.flags
const startedAt = Date.now()
while (Atomics.load(control, 0) === 0 && Date.now() - startedAt < workerData.maxMs) {
  try {
    const exStyle = Number(GetWindowLongPtrW(hwnd, -20))
    if ((exStyle & 0x8) === 0) {
      if (SetWindowPos(hwnd, -1, 0, 0, 0, 0, flags)) Atomics.add(control, 1, 1)
    }
  } catch (_error) {
    Atomics.add(control, 2, 1)
  }
  Atomics.wait(sleeper, 0, 0, workerData.intervalMs)
}
`

function createWindowsZOrder(koffi: KoffiModule): NativeZOrder {
  const user32 = koffi.load('user32.dll')
  const getWindowLongPtr = user32.func('intptr_t __stdcall GetWindowLongPtrW(void* hWnd, int nIndex)')
  const setWindowPos = user32.func(
    'bool __stdcall SetWindowPos(void* hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags)'
  )

  const isTopmost = (hwnd: bigint): boolean => {
    try {
      return (Number(getWindowLongPtr(hwnd, GWL_EXSTYLE)) & WS_EX_TOPMOST) !== 0
    } catch {
      return false
    }
  }

  const raise = (hwnd: bigint): boolean => {
    try {
      return Boolean(setWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_FLAGS))
    } catch {
      return false
    }
  }

  // Fail fast if the FFI binding is unusable.
  getWindowLongPtr(BigInt(0), GWL_EXSTYLE)

  let worker: Worker | null = null
  let control: Int32Array | null = null

  const stopGuard = (): void => {
    if (control) {
      Atomics.store(control, 0, 1)
      control = null
    }
    const current = worker
    worker = null
    if (current) {
      current.removeAllListeners()
      void current.terminate().catch(() => {})
    }
  }

  const startGuard = (
    hwnd: bigint,
    options?: { intervalMs?: number; maxMs?: number }
  ): boolean => {
    stopGuard()
    try {
      const nodeRequire = createRequire(__filename)
      const koffiPath = nodeRequire.resolve('koffi')
      const shared = new SharedArrayBuffer(12)
      control = new Int32Array(shared)
      const next = new Worker(GUARD_WORKER_SOURCE, {
        eval: true,
        workerData: {
          koffiPath,
          hwnd,
          control: shared,
          flags: SWP_FLAGS,
          intervalMs: options?.intervalMs ?? DEFAULT_GUARD_INTERVAL_MS,
          maxMs: options?.maxMs ?? DEFAULT_GUARD_MAX_MS
        }
      })
      next.on('error', () => {
        if (worker === next) stopGuard()
      })
      next.on('exit', () => {
        if (worker === next) worker = null
      })
      next.unref()
      worker = next
      return true
    } catch {
      stopGuard()
      return false
    }
  }

  return { available: true, error: null, isTopmost, raise, startGuard, stopGuard }
}

let cached: NativeZOrder | null = null

export function getNativeZOrder(): NativeZOrder {
  if (cached) return cached
  try {
    const nodeRequire = createRequire(__filename)
    const koffi = nodeRequire('koffi') as KoffiModule
    cached = createWindowsZOrder(koffi)
  } catch (error) {
    cached = unavailable(errorMessage(error))
  }
  return cached
}

/** Converts the Buffer returned by `BrowserWindow.getNativeWindowHandle()`. */
export function readHwnd(handle: Buffer): bigint {
  if (handle.length >= 8) return handle.readBigUInt64LE(0)
  return BigInt(handle.readUInt32LE(0))
}
