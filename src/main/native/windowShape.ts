import { createRequire } from 'node:module'
import type { BrowserWindow } from 'electron'
import { log } from '../logger'

type NativeFn = (...args: unknown[]) => unknown

interface NativeLib {
  func(signature: string): NativeFn
}

interface KoffiLike {
  load(path: string): NativeLib
  /** Reinterprets the bytes of a Buffer as a native value (`void *` -> pointer). */
  decode(buffer: Buffer, type: string): unknown
}

interface Win32RegionApi {
  decodeHwnd: (handleBuffer: Buffer) => unknown
  createRoundRectRgn: NativeFn
  setWindowRgn: NativeFn
  getDpiForWindow: NativeFn
  deleteObject: NativeFn
}

let cachedApi: Win32RegionApi | null = null
let loadFailed = false

function loadWin32RegionApi(): Win32RegionApi | null {
  if (cachedApi) return cachedApi
  if (loadFailed) return null
  try {
    const nodeRequire = createRequire(__filename)
    const koffi = nodeRequire('koffi') as KoffiLike
    const user32 = koffi.load('user32.dll')
    const gdi32 = koffi.load('gdi32.dll')
    cachedApi = {
      // getNativeWindowHandle() returns the HWND as raw bytes in a Buffer.
      // koffi would pass the Buffer's own address for a `void *` parameter, so
      // the bytes must be decoded into the real handle value first.
      decodeHwnd: (handleBuffer) => koffi.decode(handleBuffer, 'void *'),
      createRoundRectRgn: gdi32.func(
        'void * __stdcall CreateRoundRectRgn(int x1, int y1, int x2, int y2, int w, int h)'
      ),
      setWindowRgn: user32.func('int __stdcall SetWindowRgn(void *hWnd, void *hRgn, bool bRedraw)'),
      getDpiForWindow: user32.func('uint __stdcall GetDpiForWindow(void *hWnd)'),
      deleteObject: gdi32.func('int __stdcall DeleteObject(void *hObject)')
    }
    return cachedApi
  } catch (error) {
    loadFailed = true
    log.warn('window-shape', 'could not load Win32 region APIs', error)
    return null
  }
}

/**
 * Windows 11 Acrylic is drawn by DWM for the whole HWND and ignores CSS
 * border-radius (electron/electron#43075). Clipping the native window with a
 * rounded region restores the 24px panel silhouette. Coordinates are physical
 * pixels, so the radius is scaled by the window's current DPI.
 */
export function applyRoundWindowRegion(win: BrowserWindow, radiusDip: number): boolean {
  if (win.isDestroyed()) return false
  const api = loadWin32RegionApi()
  if (!api) return false
  try {
    const hwnd = api.decodeHwnd(win.getNativeWindowHandle())
    const bounds = win.getBounds()
    const dpiRaw = Number(api.getDpiForWindow(hwnd))
    const dpi = Number.isFinite(dpiRaw) && dpiRaw > 0 ? dpiRaw : 96
    const scale = dpi / 96
    const width = Math.max(1, Math.round(bounds.width * scale))
    const height = Math.max(1, Math.round(bounds.height * scale))
    const diameter = Math.max(0, Math.min(width, height, Math.round(radiusDip * 2 * scale)))
    const region = api.createRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter)
    if (!region) {
      log.warn('window-shape', 'CreateRoundRectRgn returned null')
      return false
    }
    const result = Number(api.setWindowRgn(hwnd, region, true))
    if (result === 0) {
      // On success the system owns the region; on failure we still own it.
      api.deleteObject(region)
      log.warn('window-shape', 'SetWindowRgn failed; window keeps its square silhouette')
      return false
    }
    return true
  } catch (error) {
    log.warn('window-shape', 'rounded region failed', error)
    return false
  }
}
