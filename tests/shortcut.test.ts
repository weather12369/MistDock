import { describe, expect, it } from 'vitest'
import {
  formatShortcutLabel,
  getKeyLabel,
  parseShortcut,
  ShortcutParseError,
  validateHoldShortcut,
  windowsVirtualKey
} from '@shared/shortcut'

describe('parseShortcut', () => {
  it('parses the default shortcut into a canonical accelerator', () => {
    const spec = parseShortcut('Control+Shift+Space')
    expect(spec.accelerator).toBe('Control+Shift+Space')
    expect(spec.modifiers).toEqual(['control', 'shift'])
    expect(spec.key).toBe('Space')
  })

  it('accepts aliases, is case-insensitive, and orders modifiers canonically', () => {
    const spec = parseShortcut(' shift + ctrl + k ')
    expect(spec.accelerator).toBe('Control+Shift+K')
    expect(spec.key).toBe('K')
    expect(parseShortcut('alt+ctrl+1').accelerator).toBe('Control+Alt+1')
    expect(parseShortcut('Super+Shift+esc').accelerator).toBe('Shift+Super+Esc')
  })

  it('maps CommandOrControl to Control and Option to Alt', () => {
    const spec = parseShortcut('CommandOrControl+Option+Shift+Space')
    expect(spec.modifiers).toEqual(['control', 'alt', 'shift'])
    expect(spec.accelerator).toBe('Control+Alt+Shift+Space')
    expect(parseShortcut('CmdOrCtrl+Alt+D').accelerator).toBe('Control+Alt+D')
  })

  it('canonicalises function keys and punctuation', () => {
    expect(parseShortcut('Control+Shift+f12').accelerator).toBe('Control+Shift+F12')
    expect(parseShortcut('Control+Shift+`').accelerator).toBe('Control+Shift+`')
    expect(parseShortcut('Control+Shift+-').accelerator).toBe('Control+Shift+-')
  })

  it.each([
    ['', '快捷键不能为空'],
    ['   ', '快捷键不能为空'],
    ['Control+Shift+', '快捷键格式不正确'],
    ['Control++Space', '快捷键格式不正确'],
    ['Space', '快捷键至少需要一个修饰键'],
    ['Control+Shift', '快捷键缺少普通按键'],
    ['Control+Shift+UnknownKey', '不支持的按键：UnknownKey'],
    ['Control+Shift+A+B', '快捷键只能包含一个普通按键']
  ])('rejects malformed input %j', (input, message) => {
    expect(() => parseShortcut(input)).toThrow(ShortcutParseError)
    expect(() => parseShortcut(input)).toThrow(message)
  })

  it('does not resolve Object.prototype members as modifiers or keys', () => {
    for (const token of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(() => parseShortcut(`Control+${token}+Space`)).toThrow('不支持的按键')
      expect(() => parseShortcut(`Control+Shift+${token}`)).toThrow('不支持的按键')
      expect(() => parseShortcut(`${token}+Shift+Space`)).toThrow('不支持的按键')
    }
    expect(() => parseShortcut('Control+Shift+__proto__')).toThrow(ShortcutParseError)
  })

  it('accepts every function key, including F21–F24', () => {
    expect(parseShortcut('Control+F21').accelerator).toBe('Control+F21')
    expect(parseShortcut('Control+F24').accelerator).toBe('Control+F24')
  })
})

describe('formatShortcutLabel', () => {
  it('formats labels with readable Windows names', () => {
    expect(formatShortcutLabel(parseShortcut('Control+Shift+Space'))).toBe('Ctrl + Shift + Space')
    expect(formatShortcutLabel(parseShortcut('Alt+Super+Esc'))).toBe('Alt + Win + Esc')
    expect(formatShortcutLabel(parseShortcut('Control+Up'))).toBe('Ctrl + ↑')
  })

  it('exposes key labels for unknown keys unchanged without leaking prototype members', () => {
    expect(getKeyLabel('Space')).toBe('Space')
    expect(getKeyLabel('F5')).toBe('F5')
    expect(getKeyLabel('SomethingElse')).toBe('SomethingElse')
    expect(getKeyLabel('constructor')).toBe('constructor')
    expect(getKeyLabel('__proto__')).toBe('__proto__')
  })
})

describe('validateHoldShortcut', () => {
  it('accepts modifier + normal key', () => {
    expect(validateHoldShortcut(parseShortcut('Control+Shift+Space'))).toBeNull()
    expect(validateHoldShortcut(parseShortcut('Alt+D'))).toBeNull()
  })

  it('rejects Escape because it is reserved for closing the panel', () => {
    const spec = parseShortcut('Control+Shift+Escape')
    expect(validateHoldShortcut(spec)).toContain('Esc')
  })
})

describe('native key tables', () => {
  it('maps Windows virtual keys', () => {
    expect(windowsVirtualKey('Space')).toBe(0x20)
    expect(windowsVirtualKey('Escape')).toBe(0x1b)
    expect(windowsVirtualKey('A')).toBe(0x41)
    expect(windowsVirtualKey('9')).toBe(0x39)
    expect(windowsVirtualKey('F1')).toBe(0x70)
    expect(windowsVirtualKey('F24')).toBe(0x87)
    expect(windowsVirtualKey('Minus')).toBe(0xbd)
    expect(windowsVirtualKey('Unknown')).toBeUndefined()
  })
})
