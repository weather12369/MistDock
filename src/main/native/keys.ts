import { createRequire } from 'node:module'
import { windowsVirtualKey, type Modifier, type ParsedShortcut } from '@shared/shortcut'
import { log } from '../logger'

interface KoffiFunction {
  (...args: number[]): number | boolean | bigint | void
}

interface KoffiLibrary {
  func(signature: string): KoffiFunction
}

interface KoffiModule {
  load(path: string): KoffiLibrary
}

/** Modifiers the hold shortcut can require and that drag-and-drop reacts to. */
export type SyntheticModifier = 'control' | 'alt' | 'shift'
export type ModifierSide = 'left' | 'right'

export interface NativePolling {
  available: boolean
  error: string | null
  /** True while every required modifier AND the trigger key is physically down. */
  isChordDown(spec: ParsedShortcut): boolean
  /** Used to detect the end of the main-driven custom resize gesture. */
  isLeftMouseDown(): boolean
  /** True while the given virtual key is down. */
  isVirtualKeyDown(vk: number): boolean
  /** True when that specific side of a modifier is down (left Shift only, …). */
  isModifierSideDown(modifier: SyntheticModifier, side: ModifierSide): boolean
  /**
   * Synthesizes a key down/up event for one side of a modifier
   * (user32!keybd_event). Used to briefly mask the hold shortcut's modifiers
   * from OLE drop targets during an OS drag-out.
   */
  sendModifierKey(modifier: SyntheticModifier, side: ModifierSide, down: boolean): void
}

const VK_LBUTTON = 0x01
const VK_LWIN = 0x5b
const VK_RWIN = 0x5c

const KEYEVENTF_EXTENDEDKEY = 0x0001
const KEYEVENTF_KEYUP = 0x0002

interface SideKey {
  vk: number
  scan: number
  extended: boolean
}

/** Side-specific virtual keys + scan codes for synthetic key events. */
const MODIFIER_SIDE_KEYS: Record<SyntheticModifier, Record<ModifierSide, SideKey>> = {
  control: {
    left: { vk: 0xa2, scan: 0x1d, extended: false },
    right: { vk: 0xa3, scan: 0x1d, extended: true }
  },
  alt: {
    left: { vk: 0xa4, scan: 0x38, extended: false },
    right: { vk: 0xa5, scan: 0x38, extended: true }
  },
  shift: {
    left: { vk: 0xa0, scan: 0x2a, extended: false },
    right: { vk: 0xa1, scan: 0x36, extended: false }
  }
}

const unavailable = (error: string): NativePolling => ({
  available: false,
  error,
  isChordDown: () => false,
  isLeftMouseDown: () => false,
  isVirtualKeyDown: () => false,
  isModifierSideDown: () => false,
  sendModifierKey: () => undefined
})

function loadKoffi(): KoffiModule {
  // koffi is a CommonJS N-API package that must stay external to the bundle.
  const nodeRequire = createRequire(__filename)
  return nodeRequire('koffi') as KoffiModule
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function createWindowsPolling(koffi: KoffiModule): NativePolling {
  const user32 = koffi.load('user32.dll')
  let getAsyncKeyState: KoffiFunction
  try {
    getAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int vKey)')
  } catch {
    // Older koffi builds may only know C aliases such as `short`.
    getAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vKey)')
  }

  const isDown = (vk: number): boolean => (Number(getAsyncKeyState(vk)) & 0x8000) !== 0

  const isModifierDown = (modifier: Modifier): boolean => {
    if (modifier === 'meta') return isDown(VK_LWIN) || isDown(VK_RWIN)
    const table: Record<Exclude<Modifier, 'meta'>, number> = {
      control: 0x11,
      alt: 0x12,
      shift: 0x10
    }
    return isDown(table[modifier])
  }

  // Fail fast if the FFI binding is unusable.
  getAsyncKeyState(0)

  // Synthetic key injection is optional: polling still works without it.
  let keybdEvent: KoffiFunction | null = null
  try {
    keybdEvent = user32.func('void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)')
  } catch (error) {
    log.warn('native-keys', 'synthetic key injection unavailable', error)
  }

  return {
    available: true,
    error: null,
    isChordDown(spec: ParsedShortcut): boolean {
      const vk = windowsVirtualKey(spec.key)
      if (vk === undefined) return false
      for (const modifier of spec.modifiers) {
        if (!isModifierDown(modifier)) return false
      }
      return isDown(vk)
    },
    isLeftMouseDown(): boolean {
      return isDown(VK_LBUTTON)
    },
    isVirtualKeyDown(vk: number): boolean {
      return isDown(vk)
    },
    isModifierSideDown(modifier: SyntheticModifier, side: ModifierSide): boolean {
      return isDown(MODIFIER_SIDE_KEYS[modifier][side].vk)
    },
    sendModifierKey(modifier: SyntheticModifier, side: ModifierSide, down: boolean): void {
      if (!keybdEvent) return
      const key = MODIFIER_SIDE_KEYS[modifier][side]
      let flags = 0
      if (key.extended) flags |= KEYEVENTF_EXTENDEDKEY
      if (!down) flags |= KEYEVENTF_KEYUP
      keybdEvent(key.vk, key.scan, flags, 0)
    }
  }
}

/**
 * Physical key-state polling (user32!GetAsyncKeyState) used to detect key
 * release for the hold-to-show gesture (Electron's globalShortcut only reports
 * keydown). If the native layer is unavailable, callers fall back to toggle mode.
 */
export function createNativePolling(): NativePolling {
  try {
    return createWindowsPolling(loadKoffi())
  } catch (error) {
    const message = errorMessage(error)
    log.error('native-keys', 'key state polling unavailable', error)
    return unavailable(message)
  }
}
