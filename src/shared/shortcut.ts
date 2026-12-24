export type Modifier = 'control' | 'alt' | 'shift' | 'meta'

export interface ParsedShortcut {
  /** Electron accelerator in canonical form, e.g. "Control+Shift+Space". */
  accelerator: string
  modifiers: Modifier[]
  key: string
}

/**
 * Native key identity: a Win32 virtual-key code (as a number). Kept separate
 * from Electron's accelerator strings so the same parsed shortcut drives both
 * globalShortcut and physical polling.
 */
export type KeyId = string

export class ShortcutParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShortcutParseError'
  }
}

const MODIFIER_ORDER: Modifier[] = ['control', 'alt', 'shift', 'meta']

// Null-prototype maps so tokens such as "constructor" or "__proto__" are
// rejected as unsupported instead of resolving to Object.prototype members.
const MODIFIER_TOKENS: Record<string, Modifier> = Object.assign(
  Object.create(null) as Record<string, Modifier>,
  {
    control: 'control',
    ctrl: 'control',
    shift: 'shift',
    alt: 'alt',
    option: 'alt',
    opt: 'alt',
    meta: 'meta',
    super: 'meta',
    win: 'meta',
    windows: 'meta',
    commandorcontrol: 'control',
    cmdorctrl: 'control',
    cmdorcontrol: 'control'
  }
)

/** Maps lower-cased key aliases to canonical key ids. */
const KEY_ALIASES: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  // Whitespace / editing
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  esc: 'Escape',
  escape: 'Escape',
  // Navigation
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  // Punctuation
  '-': 'Minus',
  minus: 'Minus',
  '=': 'Equal',
  equal: 'Equal',
  '[': 'BracketLeft',
  bracketleft: 'BracketLeft',
  ']': 'BracketRight',
  bracketright: 'BracketRight',
  '\\': 'Backslash',
  backslash: 'Backslash',
  ';': 'Semicolon',
  semicolon: 'Semicolon',
  "'": 'Quote',
  quote: 'Quote',
  ',': 'Comma',
  comma: 'Comma',
  '.': 'Period',
  period: 'Period',
  '/': 'Slash',
  slash: 'Slash',
  '`': 'Backquote',
  backquote: 'Backquote'
})

for (let code = 65; code <= 90; code++) {
  const letter = String.fromCharCode(code)
  KEY_ALIASES[letter.toLowerCase()] = letter
}
for (let digit = 0; digit <= 9; digit++) {
  KEY_ALIASES[String(digit)] = String(digit)
}
for (let n = 1; n <= 24; n++) {
  KEY_ALIASES[`f${n}`] = `F${n}`
}

function resolveModifier(token: string): Modifier | null {
  return MODIFIER_TOKENS[token.toLowerCase()] ?? null
}

function resolveKey(token: string): string | null {
  const lower = token.toLowerCase()
  return KEY_ALIASES[lower] ?? null
}

const ACCELERATOR_KEY_NAMES: Record<string, string> = {
  Escape: 'Esc',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`'
}

const KEY_LABELS: Record<string, string> = {
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Escape: 'Esc',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`'
}

export function getKeyLabel(key: string): string {
  return Object.hasOwn(KEY_LABELS, key) ? KEY_LABELS[key] : key
}

/**
 * Parse an Electron-style accelerator ("Control+Shift+Space").
 * Throws ShortcutParseError for malformed input.
 */
export function parseShortcut(input: string): ParsedShortcut {
  const trimmed = input.trim()
  if (!trimmed) throw new ShortcutParseError('快捷键不能为空')

  const rawTokens = trimmed.split('+').map((token) => token.trim())
  if (rawTokens.some((token) => token.length === 0)) {
    throw new ShortcutParseError('快捷键格式不正确')
  }

  const modifiers = new Set<Modifier>()
  let key: string | null = null

  for (const token of rawTokens) {
    const modifier = resolveModifier(token)
    if (modifier) {
      modifiers.add(modifier)
      continue
    }
    const resolvedKey = resolveKey(token)
    if (!resolvedKey) throw new ShortcutParseError(`不支持的按键：${token}`)
    if (key) throw new ShortcutParseError('快捷键只能包含一个普通按键')
    key = resolvedKey
  }

  if (!key) throw new ShortcutParseError('快捷键缺少普通按键')
  if (modifiers.size === 0) throw new ShortcutParseError('快捷键至少需要一个修饰键')

  const orderedModifiers = MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier))
  const modNames: Record<Modifier, string> = {
    control: 'Control',
    alt: 'Alt',
    shift: 'Shift',
    meta: 'Super'
  }
  const keyAccel = ACCELERATOR_KEY_NAMES[key] ?? key
  const accelerator = [...orderedModifiers.map((modifier) => modNames[modifier]), keyAccel].join('+')

  return { accelerator, modifiers: orderedModifiers, key }
}

/** Windows-friendly label, e.g. "Ctrl + Shift + Space". */
export function formatShortcutLabel(spec: Pick<ParsedShortcut, 'modifiers' | 'key'>): string {
  const keyLabel = getKeyLabel(spec.key)
  const names: Record<Modifier, string> = {
    control: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
    meta: 'Win'
  }
  return [...spec.modifiers.map((modifier) => names[modifier]), keyLabel].join(' + ')
}

/**
 * Hold-to-show requires a real key plus at least one modifier, otherwise the
 * registered global hotkey would swallow normal typing.
 */
export function validateHoldShortcut(spec: ParsedShortcut): string | null {
  if (spec.modifiers.length === 0) return '长按呼出至少需要一个修饰键（Ctrl / Alt / Shift / Win）'
  if (spec.key === 'Escape') return 'Esc 保留给关闭窗口，请换一个按键'
  return null
}

// ---------------------------------------------------------------------------
// Native key tables (used by koffi polling)
// ---------------------------------------------------------------------------

export const WINDOWS_MODIFIER_VK: Record<Modifier, number> = {
  control: 0x11,
  alt: 0x12,
  shift: 0x10,
  meta: 0x5b
}

const WINDOWS_VK: Record<string, number> = {
  Space: 0x20,
  Tab: 0x09,
  Enter: 0x0d,
  Backspace: 0x08,
  Delete: 0x2e,
  Insert: 0x2d,
  Escape: 0x1b,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
  Up: 0x26,
  Down: 0x28,
  Left: 0x25,
  Right: 0x27,
  Minus: 0xbd,
  Equal: 0xbb,
  BracketLeft: 0xdb,
  BracketRight: 0xdd,
  Backslash: 0xdc,
  Semicolon: 0xba,
  Quote: 0xde,
  Comma: 0xbc,
  Period: 0xbe,
  Slash: 0xbf,
  Backquote: 0xc0
}
for (let code = 65; code <= 90; code++) WINDOWS_VK[String.fromCharCode(code)] = code
for (let digit = 0; digit <= 9; digit++) WINDOWS_VK[String(digit)] = 0x30 + digit
for (let n = 1; n <= 24; n++) WINDOWS_VK[`F${n}`] = 0x6f + n

export function windowsVirtualKey(key: string): number | undefined {
  return WINDOWS_VK[key]
}
